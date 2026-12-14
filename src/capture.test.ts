import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Browser } from 'playwright';
import { browserEnv, launchBrowser } from './browser';
import { capture } from './capture';

describe('browserEnv', () => {
  it('keeps what Chromium needs and drops everything else', () => {
    const env = browserEnv({
      PATH: '/usr/bin',
      HOME: '/home/chef',
      LANG: 'en_US.UTF-8',
      GEMINI_API_KEY: 'g',
      OPENROUTER_API_KEY: 'o',
      GITHUB_TOKEN: 't',
      SOMETHING_UNEXPECTED: 'x',
    });
    assert.deepEqual(env, { PATH: '/usr/bin', HOME: '/home/chef', LANG: 'en_US.UTF-8' });
  });
});

// Needs Chromium. Skipped where it is not installed (the Verify workflow);
// the Runner smoke workflow sets REQUIRE_CHROMIUM=1 so it always runs there.
describe('capture keeps a dish off the network', () => {
  let browser: Browser | null = null;
  let dir = '';
  const tcpHits: string[] = [];
  const udpHits: string[] = [];
  const tcp = createServer((sock) => {
    tcpHits.push(`${sock.remoteAddress}`);
    sock.destroy();
  });
  const udp = createSocket('udp4');
  udp.on('message', (_msg, from) => udpHits.push(`${from.address}:${from.port}`));

  before(async () => {
    try {
      browser = await launchBrowser();
    } catch (err) {
      if (process.env.REQUIRE_CHROMIUM) throw err;
    }
    await new Promise<void>((res) => tcp.listen(0, '127.0.0.1', res));
    await new Promise<void>((res) => udp.bind(0, '127.0.0.1', res));
    dir = mkdtempSync(join(tmpdir(), 'modelchef-capture-'));
  });
  after(async () => {
    await browser?.close();
    tcp.close();
    udp.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('blocks and records fetch, WebSocket and WebRTC, and nothing reaches a local server', async (t) => {
    if (!browser) return t.skip('Chromium is not installed');
    const tcpPort = (tcp.address() as AddressInfo).port;
    const udpPort = udp.address().port;
    const html = join(dir, 'dish.html');
    writeFileSync(
      html,
      `<!doctype html><html><head><title>t</title><link rel="dns-prefetch" href="//leak.example.com"></head><body>
<h1>Leaky dish</h1><p>Tries every way out.</p>
<script>
fetch('http://127.0.0.1:${tcpPort}/fetch').catch(() => {});
fetch('https://leak.example.com/fetch').catch(() => {});
try { new WebSocket('ws://127.0.0.1:${tcpPort}/ws'); } catch {}
try { new WebSocket('wss://leak.example.com/ws'); } catch {}
try { new EventSource('http://127.0.0.1:${tcpPort}/sse'); } catch {}
try {
  const pc = new RTCPeerConnection({ iceServers: [
    { urls: 'stun:127.0.0.1:${udpPort}' },
    { urls: 'turn:127.0.0.1:${tcpPort}?transport=tcp', username: 'u', credential: 'c' },
  ] });
  pc.createDataChannel('x');
  pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(() => {});
} catch {}
</script></body></html>`,
    );

    const { mech } = await capture(browser, html, join(dir, 'shot'), { hasTitle: true, hasDescription: true });
    // Let anything still in flight land before looking.
    await new Promise((r) => setTimeout(r, 1000));

    assert.deepEqual(tcpHits, [], 'a TCP connection reached the local server');
    assert.deepEqual(udpHits, [], 'a UDP packet reached the local server');
    const tried = mech.networkAttempts.join(' ');
    for (const url of [`127.0.0.1:${tcpPort}/fetch`, 'leak.example.com/fetch', `ws://127.0.0.1:${tcpPort}/ws`, 'wss://leak.example.com/ws', '/sse']) {
      assert.ok(tried.includes(url), `${url} was not recorded as a network attempt: ${tried}`);
    }
  });
});
