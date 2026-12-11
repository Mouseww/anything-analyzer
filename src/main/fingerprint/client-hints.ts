import { arch, release } from 'node:os';
import type { WebContents } from 'electron';
import type { FingerprintProfile } from '@shared/types';
import { buildAcceptLanguage, chromeMajor, stripEmbedderTokens } from './user-agent';

/**
 * Client Hints (Sec-CH-UA*, navigator.userAgentData) for the embedded browser.
 *
 * Electron's Chromium only advertises the "Chromium" brand. Real Google Chrome
 * advertises ["Chromium", GREASE brand, "Google Chrome"]. The only way to change the
 * brand list for BOTH the request headers and navigator.userAgentData (so they can
 * never disagree) is the CDP command Emulation.setUserAgentOverride.
 *
 * That override lives on the debugger session and disappears when it detaches, so the
 * debugger is shared with the capture CdpManager:
 *   - whoever attaches first owns it; this module remembers the ones it attached itself
 *   - CdpManager reuses an owned debugger instead of detach + re-attach (see isClientHintsOwned)
 *   - only Emulation.setUserAgentOverride is sent here; Runtime.enable is never called
 */

interface Brand {
  brand: string;
  version: string;
}

type Slot = 'chromium' | 'grease' | 'chrome';

/**
 * GREASE brand and brand order that real Chrome emits, per major version.
 * Chrome derives them from the major with an internal algorithm, so they are listed
 * explicitly. MUST be extended whenever the bundled Electron moves to a new Chromium
 * major (a unit test fails until it is).
 */
const GREASE: Record<string, { brand: string; version: string; order: Slot[] }> = {
  '134': { brand: 'Not:A-Brand', version: '24', order: ['chromium', 'grease', 'chrome'] },
};

const GREASE_FALLBACK = { brand: 'Not.A/Brand', version: '8', order: ['chromium', 'grease', 'chrome'] as Slot[] };

export function hasGreaseFor(major: string): boolean {
  return major in GREASE;
}

function fullVersion(): string {
  return process.versions.chrome || '134.0.0.0';
}

export function buildBrands(full: boolean): Brand[] {
  const major = chromeMajor();
  const g = GREASE[major] ?? GREASE_FALLBACK;
  const v = full ? fullVersion() : major;
  const entries: Record<Slot, Brand> = {
    chromium: { brand: 'Chromium', version: v },
    chrome: { brand: 'Google Chrome', version: v },
    grease: { brand: g.brand, version: full ? g.version + '.0.0.0' : g.version },
  };
  return g.order.map((slot) => entries[slot]);
}

function osName(platform: string = process.platform): string {
  if (platform === 'darwin') return 'macOS';
  if (platform === 'linux') return 'Linux';
  return 'Windows';
}

/** Approximation of what Chrome reports as platformVersion on this OS. */
function osPlatformVersion(platform: string = process.platform): string {
  const rel = release();
  if (platform === 'win32') {
    const build = Number(rel.split('.')[2] || 0);
    return build >= 22000 ? '15.0.0' : '10.0.0';
  }
  if (platform === 'darwin') {
    const darwin = Number(rel.split('.')[0] || 0);
    return darwin >= 20 ? darwin - 9 + '.0.0' : '10.15.7';
  }
  return '';
}

export function buildUserAgentOverride(profile: FingerprintProfile): Record<string, unknown> {
  const override: Record<string, unknown> = {
    userAgent: stripEmbedderTokens(profile.userAgent),
    platform: profile.platform,
    userAgentMetadata: {
      brands: buildBrands(false),
      fullVersionList: buildBrands(true),
      fullVersion: fullVersion(),
      platform: osName(),
      platformVersion: osPlatformVersion(),
      architecture: arch() === 'arm64' ? 'arm' : 'x86',
      model: '',
      mobile: false,
      bitness: '64',
      wow64: false,
    },
  };
  if (profile.languages && profile.languages.length > 0) {
    override.acceptLanguage = buildAcceptLanguage(profile.languages);
  }
  return override;
}

/** WebContents whose debugger was attached by this module. */
const owned = new WeakSet<WebContents>();

export function isClientHintsOwned(wc: WebContents): boolean {
  return owned.has(wc);
}

/**
 * Apply the Chrome-accurate UA + Client Hints to a tab. Attaches the debugger when
 * nobody has, otherwise piggybacks on the existing attachment (capture mode).
 */
export async function enableClientHints(wc: WebContents, profile: FingerprintProfile): Promise<void> {
  if (wc.isDestroyed()) return;
  if (!wc.debugger.isAttached()) {
    wc.debugger.attach('1.3');
    owned.add(wc);
  }
  await wc.debugger.sendCommand('Emulation.setUserAgentOverride', buildUserAgentOverride(profile));
}

/** Release the debugger if this module attached it. A capture-owned debugger is left alone. */
export function disableClientHints(wc: WebContents): void {
  if (!owned.has(wc)) return;
  owned.delete(wc);
  if (wc.isDestroyed()) return;
  try { wc.debugger.detach(); } catch { /* already detached */ }
}
