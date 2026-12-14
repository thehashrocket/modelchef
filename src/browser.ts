// The one Chromium the runner launches. It runs code nobody reviewed (the
// dishes), so it starts with no secrets and no way off the machine.
import { chromium, type Browser, type LaunchOptions } from 'playwright';

/**
 * The only environment variables the browser process gets. Chromium inherits
 * whatever it is given, and the runner's environment holds the API keys.
 * An allowlist, not a denylist: a key with an unexpected name stays out too.
 */
const BROWSER_ENV = [
  'PATH',
  'HOME',
  'USER',
  'TMPDIR',
  'TMP',
  'TEMP',
  'LANG',
  'LANGUAGE',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XDG_RUNTIME_DIR',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'FONTCONFIG_PATH',
  'FONTCONFIG_FILE',
  // Windows needs these to start at all.
  'SystemRoot',
  'WINDIR',
  'LOCALAPPDATA',
  'APPDATA',
  'USERPROFILE',
];

export function browserEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of BROWSER_ENV) {
    const value = env[name];
    if (value !== undefined) out[name] = value;
  }
  return out;
}

/**
 * Nothing listens on port 9 (discard). Every request that gets past the
 * in-page routes (they cannot see WebSockets, WebRTC or DNS prefetch) is sent
 * to this proxy and fails.
 */
export const DEAD_PROXY = 'http://127.0.0.1:9';

export const OFFLINE_ARGS = [
  // No hostname resolves, so DNS lookups (prefetch included) leak nothing.
  '--host-resolver-rules=MAP * ~NOTFOUND',
  // WebRTC may only use the (dead) proxy: no direct UDP or TCP to STUN/TURN.
  // (Not --force-webrtc-ip-handling-policy: Chrome ignores that one.)
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
];

export function launchOptions(env: NodeJS.ProcessEnv = process.env): LaunchOptions {
  return {
    // Set CHROME_PATH to use an installed Chrome instead of Playwright's download.
    // Otherwise the full Chromium build, not the default headless shell: the
    // shell ignores the WebRTC switch below, and STUN packets get out.
    ...(env.CHROME_PATH ? { executablePath: env.CHROME_PATH } : { channel: 'chromium' }),
    env: browserEnv(env),
    // <-loopback> takes back Chromium's built-in exemption for localhost.
    proxy: { server: DEAD_PROXY, bypass: '<-loopback>' },
    args: OFFLINE_ARGS,
  };
}

export function launchBrowser(): Promise<Browser> {
  return chromium.launch(launchOptions());
}
