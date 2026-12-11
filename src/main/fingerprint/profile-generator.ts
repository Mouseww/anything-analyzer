import { cpus } from 'node:os';
import * as electron from 'electron';
import type { FingerprintProfile } from '@shared/types';
import { buildChromeUserAgent, buildNavigatorPlatform, chromeMajor } from './user-agent';

/**
 * The generated profile mirrors the REAL host instead of inventing a random device.
 *
 * A fabricated device (random GPU, cores, OS, Chrome version) can never be fully
 * consistent with what the engine really does (WebGL limits/extensions, fonts,
 * userAgentData, timing, ...), and that mismatch is exactly what risk control
 * engines look for. So:
 *   - identity (UA / platform) = the real OS + the real bundled Chrome major
 *   - hardware / screen / timezone = the real values
 *   - 0 or '' = "leave the native value untouched"
 *   - noise seeds default to 0 = no canvas/audio noise
 */

function realScreen(): { width: number; height: number; dpr: number } {
  try {
    const display = electron.screen?.getPrimaryDisplay();
    if (display) {
      return {
        width: display.size.width,
        height: display.size.height,
        dpr: display.scaleFactor || 1,
      };
    }
  } catch { /* screen module is unavailable before app ready */ }
  return { width: 1920, height: 1080, dpr: 1 };
}

function realTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'Asia/Shanghai';
  }
}

export function generateProfile(sessionId: string): FingerprintProfile {
  const ua = buildChromeUserAgent();
  const scr = realScreen();
  return {
    sessionId,
    userAgent: ua,
    platform: buildNavigatorPlatform(),
    oscpu: '',
    appVersion: ua.replace('Mozilla/', ''),
    screenWidth: scr.width,
    screenHeight: scr.height,
    colorDepth: 24,
    devicePixelRatio: scr.dpr,
    hardwareConcurrency: Math.max(cpus().length, 1),
    deviceMemory: 0, // 0 = keep native
    webglVendor: '', // '' = keep native GPU strings
    webglRenderer: '',
    canvasNoise: 0, // 0 = no noise
    audioNoise: 0,
    languages: [], // [] = keep native languages / Accept-Language
    timezone: realTimezone(),
    timezoneOffset: new Date().getTimezoneOffset(),
    webrtcPolicy: 'real',
  };
}

/**
 * True when a stored profile was produced by the old random generator (or is
 * otherwise inconsistent with this machine/engine) and should be rebuilt.
 */
export function isStaleProfile(profile: FingerprintProfile): boolean {
  if (/Electron\//i.test(profile.userAgent)) return true;
  if (profile.platform !== buildNavigatorPlatform()) return true;
  const m = profile.userAgent.match(/Chrome\/(\d+)/);
  if (!m || m[1] !== chromeMajor()) return true;
  return false;
}

/**
 * Validate a FingerprintProfile for internal consistency.
 * Returns an array of error messages (empty = valid).
 */
export function validateProfile(profile: FingerprintProfile): string[] {
  const errors: string[] = [];
  if (profile.platform === 'MacIntel' && !profile.userAgent.includes('Macintosh')) {
    errors.push('macOS platform but UA does not contain Macintosh');
  }
  if (profile.platform === 'Win32' && !profile.userAgent.includes('Windows')) {
    errors.push('Windows platform but UA does not contain Windows');
  }
  if (profile.platform.startsWith('Linux') && !profile.userAgent.includes('Linux')) {
    errors.push('Linux platform but UA does not contain Linux');
  }
  if (/Electron\//i.test(profile.userAgent)) {
    errors.push('UA exposes the Electron token');
  }
  const m = profile.userAgent.match(/Chrome\/(\d+)/);
  if (m && m[1] !== chromeMajor()) {
    errors.push('UA Chrome/' + m[1] + ' does not match the bundled engine (' + chromeMajor() + ')');
  }
  return errors;
}
