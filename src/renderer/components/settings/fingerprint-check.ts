import type { FingerprintProfile } from '@shared/types'

/**
 * Consistency check between a fingerprint profile and the REAL machine/engine.
 * Every difference is something a risk-control engine can cross-check (UA vs
 * WebGL vs fonts vs userAgentData ...), so it is reported to the user.
 */

export type FingerprintIssueCode =
  | 'uaElectron'
  | 'uaPlatform'
  | 'uaVersion'
  | 'osDiffers'
  | 'cores'
  | 'webgl'
  | 'noise'
  | 'language'
  | 'screen'
  | 'timezone'

export interface FingerprintIssue {
  code: FingerprintIssueCode
  severity: 'error' | 'warn'
  detail?: string
}

export interface HostEnv {
  /** navigator.userAgent of this app's own renderer (same Chromium engine as the tabs) */
  userAgent: string
  language: string
  hardwareConcurrency: number
  screenWidth: number
  screenHeight: number
  timezone: string
}

export function readHostEnv(): HostEnv {
  return {
    userAgent: navigator.userAgent,
    language: navigator.language,
    hardwareConcurrency: navigator.hardwareConcurrency,
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }
}

type Os = 'Windows' | 'macOS' | 'Linux' | null

function osOfUa(ua: string): Os {
  if (/Windows/.test(ua)) return 'Windows'
  if (/Macintosh/.test(ua)) return 'macOS'
  if (/Linux|X11/.test(ua)) return 'Linux'
  return null
}

function osOfPlatform(platform: string): Os {
  if (platform === 'Win32') return 'Windows'
  if (platform === 'MacIntel') return 'macOS'
  if (platform.startsWith('Linux')) return 'Linux'
  return null
}

function chromeMajorOf(ua: string): string | null {
  const m = ua.match(/Chrome\/(\d+)/)
  return m ? m[1] : null
}

export function checkFingerprint(p: FingerprintProfile, host: HostEnv = readHostEnv()): FingerprintIssue[] {
  const issues: FingerprintIssue[] = []

  if (/Electron\//i.test(p.userAgent)) {
    issues.push({ code: 'uaElectron', severity: 'error' })
  }

  const uaOs = osOfUa(p.userAgent)
  const platformOs = osOfPlatform(p.platform)
  if (uaOs && platformOs && uaOs !== platformOs) {
    issues.push({ code: 'uaPlatform', severity: 'error', detail: uaOs + ' / ' + p.platform })
  }

  const uaMajor = chromeMajorOf(p.userAgent)
  const engineMajor = chromeMajorOf(host.userAgent)
  if (uaMajor && engineMajor && uaMajor !== engineMajor) {
    issues.push({ code: 'uaVersion', severity: 'error', detail: 'Chrome/' + uaMajor + ' ≠ Chrome/' + engineMajor })
  }

  const hostOs = osOfUa(host.userAgent)
  if (hostOs && platformOs && hostOs !== platformOs) {
    issues.push({ code: 'osDiffers', severity: 'warn', detail: platformOs + ' ≠ ' + hostOs })
  }

  if (p.hardwareConcurrency > 0 && p.hardwareConcurrency !== host.hardwareConcurrency) {
    issues.push({ code: 'cores', severity: 'warn', detail: p.hardwareConcurrency + ' ≠ ' + host.hardwareConcurrency })
  }

  if (p.webglVendor || p.webglRenderer) {
    issues.push({ code: 'webgl', severity: 'warn' })
  }

  if (p.canvasNoise || p.audioNoise) {
    issues.push({ code: 'noise', severity: 'warn' })
  }

  if (p.languages.length > 0 && p.languages[0].toLowerCase() !== host.language.toLowerCase()) {
    issues.push({ code: 'language', severity: 'warn', detail: p.languages[0] + ' ≠ ' + host.language })
  }

  if (p.screenWidth > 0 && (p.screenWidth !== host.screenWidth || p.screenHeight !== host.screenHeight)) {
    issues.push({
      code: 'screen',
      severity: 'warn',
      detail: p.screenWidth + 'x' + p.screenHeight + ' ≠ ' + host.screenWidth + 'x' + host.screenHeight,
    })
  }

  if (p.timezone && p.timezone !== host.timezone) {
    issues.push({ code: 'timezone', severity: 'warn', detail: p.timezone + ' ≠ ' + host.timezone })
  }

  return issues
}
