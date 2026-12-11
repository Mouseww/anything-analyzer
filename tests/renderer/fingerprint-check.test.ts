import { describe, it, expect } from 'vitest'
import type { FingerprintProfile } from '@shared/types'
import { checkFingerprint, type HostEnv } from '../../src/renderer/components/settings/fingerprint-check'

const host: HostEnv = {
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
  language: 'zh-CN',
  hardwareConcurrency: 16,
  screenWidth: 2560,
  screenHeight: 1440,
  timezone: 'Asia/Shanghai',
}

const real: FingerprintProfile = {
  sessionId: 's1',
  userAgent: host.userAgent,
  platform: 'Win32',
  oscpu: '',
  appVersion: '',
  screenWidth: 2560,
  screenHeight: 1440,
  colorDepth: 24,
  devicePixelRatio: 1,
  hardwareConcurrency: 16,
  deviceMemory: 0,
  webglVendor: '',
  webglRenderer: '',
  canvasNoise: 0,
  audioNoise: 0,
  languages: [],
  timezone: 'Asia/Shanghai',
  timezoneOffset: -480,
  webrtcPolicy: 'real',
}

const codes = (p: FingerprintProfile) => checkFingerprint(p, host).map((i) => i.code)

describe('checkFingerprint', () => {
  it('reports nothing for a profile that mirrors the host', () => {
    expect(codes(real)).toEqual([])
  })

  it('treats 0 / empty values as native, not as a mismatch', () => {
    expect(codes({ ...real, hardwareConcurrency: 0, languages: [], webglRenderer: '' })).toEqual([])
  })

  it('flags the Electron token and a UA/platform contradiction as errors', () => {
    const issues = checkFingerprint({ ...real, userAgent: real.userAgent + ' Electron/35.0.0', platform: 'MacIntel' }, host)
    expect(issues.filter((i) => i.severity === 'error').map((i) => i.code)).toEqual(['uaElectron', 'uaPlatform'])
  })

  it('flags a Chrome version that differs from the engine', () => {
    expect(codes({ ...real, userAgent: real.userAgent.replace('Chrome/134', 'Chrome/127') })).toContain('uaVersion')
  })

  it('warns when the spoofed OS or hardware differs from the host', () => {
    const mac = {
      ...real,
      platform: 'MacIntel',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      hardwareConcurrency: 8,
    }
    expect(codes(mac)).toEqual(['osDiffers', 'cores'])
  })

  it('warns about WebGL overrides, noise, language, screen and timezone', () => {
    const c = codes({
      ...real,
      webglRenderer: 'ANGLE (NVIDIA)',
      canvasNoise: 3,
      languages: ['en-US'],
      screenWidth: 1920,
      screenHeight: 1080,
      timezone: 'America/New_York',
    })
    expect(c).toEqual(['webgl', 'noise', 'language', 'screen', 'timezone'])
  })
})
