import type { Session as ElectronSession } from 'electron';
import type { FingerprintProfile } from '@shared/types';
import { buildAcceptLanguage, stripEmbedderTokens } from './user-agent';

/**
 * Apply HTTP-level identity to an Electron session.
 *
 * We deliberately do NOT rewrite request headers with webRequest anymore:
 * Chromium already emits Sec-CH-UA*, Sec-Fetch-*, Accept-* in the exact order and
 * casing of a real browser, and a hand-written Sec-CH-UA diverged from
 * navigator.userAgentData (header says one thing, JS says another).
 * Setting the UA through the session keeps header, JS, Workers and
 * ServiceWorkers consistent.
 */
export function applyHttpSpoofing(
  electronSession: ElectronSession,
  profile: FingerprintProfile,
): void {
  const ua = stripEmbedderTokens(profile.userAgent);
  if (profile.languages && profile.languages.length > 0) {
    electronSession.setUserAgent(ua, buildAcceptLanguage(profile.languages));
  } else {
    electronSession.setUserAgent(ua);
  }
}

/**
 * Kept for API compatibility. The UA is intentionally left in its real-Chrome
 * form after capture stops, so there is nothing to roll back and no webRequest
 * listener is installed that could clobber other listeners.
 */
export function removeHttpSpoofing(_electronSession: ElectronSession): void {
  /* no-op */
}
