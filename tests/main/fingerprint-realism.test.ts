import { describe, it, expect, vi } from 'vitest';
import vm from 'node:vm';

vi.mock('electron', () => ({ screen: undefined, app: {} }));

import {
  buildChromeUserAgent,
  stripEmbedderTokens,
  buildAcceptLanguage,
} from '../../src/main/fingerprint/user-agent';
import {
  generateProfile,
  isStaleProfile,
  validateProfile,
} from '../../src/main/fingerprint/profile-generator';
import { buildStealthScript } from '../../src/preload/stealth-script';
import { buildTabBaseScript } from '../../src/preload/tab-base-script';

describe('user-agent', () => {
  it('strips Electron and app tokens', () => {
    const ua =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) anything-analyzer/3.7.0 Chrome/134.0.6998.205 Electron/35.7.5 Safari/537.36';
    const out = stripEmbedderTokens(ua);
    expect(out).not.toMatch(/Electron|anything/i);
    expect(out).toContain('Chrome/134.0.6998.205 Safari/537.36');
  });

  it('builds a reduced-format Chrome UA', () => {
    expect(buildChromeUserAgent('win32')).toMatch(/^Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64\).*Chrome\/\d+\.0\.0\.0 Safari\/537\.36$/);
    expect(buildChromeUserAgent('darwin')).toContain('Macintosh; Intel Mac OS X 10_15_7');
  });

  it('formats Accept-Language like Chrome', () => {
    expect(buildAcceptLanguage(['zh-CN', 'zh', 'en'])).toBe('zh-CN,zh;q=0.9,en;q=0.8');
  });
});

describe('profile generator', () => {
  it('mirrors the real host and is internally valid', () => {
    const p = generateProfile('s1');
    expect(validateProfile(p)).toEqual([]);
    expect(isStaleProfile(p)).toBe(false);
    expect(p.canvasNoise).toBe(0);
    expect(p.webglRenderer).toBe('');
    expect(p.webrtcPolicy).toBe('real');
  });

  it('flags legacy random profiles as stale', () => {
    const p = generateProfile('s1');
    expect(isStaleProfile({ ...p, userAgent: p.userAgent.replace(/Chrome\/\d+/, 'Chrome/127') })).toBe(true);
    expect(isStaleProfile({ ...p, platform: p.platform === 'Win32' ? 'MacIntel' : 'Win32' })).toBe(true);
    expect(isStaleProfile({ ...p, userAgent: p.userAgent + ' Electron/35.0.0' })).toBe(true);
  });
});

describe('injected scripts', () => {
  it('compile', () => {
    const profile = JSON.stringify(generateProfile('s1'));
    expect(() => new vm.Script(buildStealthScript(profile))).not.toThrow();
    expect(() => new vm.Script(buildTabBaseScript())).not.toThrow();
  });

  it('leave a native-equal environment untouched and mask patched functions', () => {
    class Navigator {
      get platform() { return 'Win32'; }
      get webdriver() { return true; }
    }
    const navigator = new Navigator();
    const sandbox: Record<string, unknown> = { Navigator, navigator, Symbol, Proxy, Reflect, WeakMap, WeakSet, Object, Function, Array, Date, Math };
    sandbox.window = sandbox;
    sandbox.screen = {};
    sandbox.Screen = class {};
    const ctx = vm.createContext(sandbox);

    const getterSrc = () =>
      vm.runInContext(
        "Function.prototype.toString.call(Object.getOwnPropertyDescriptor(Navigator.prototype, 'webdriver').get)",
        ctx,
      ) as string;
    const srcBefore = getterSrc();

    const profile = { ...generateProfile('s1'), platform: 'Win32', hardwareConcurrency: 0 };
    vm.runInContext(buildStealthScript(JSON.stringify(profile)), ctx);

    // webdriver leak is fixed on the prototype, not as an own property of the instance
    expect(vm.runInContext('navigator.webdriver', ctx)).toBe(false);
    expect(vm.runInContext("Object.prototype.hasOwnProperty.call(navigator, 'webdriver')", ctx)).toBe(false);

    // the patched getter reports the ORIGINAL source (in Chromium: '[native code]'), never our wrapper
    expect(getterSrc()).toBe(srcBefore);
    expect(getterSrc()).not.toContain('return false');

    // the toString patch is itself masked
    expect(vm.runInContext('Function.prototype.toString.toString()', ctx)).toContain('[native code]');

    // untouched getters stay untouched (platform already equals the profile)
    expect(vm.runInContext('navigator.platform', ctx)).toBe('Win32');
    // idempotent: second injection is a no-op
    expect(() => vm.runInContext(buildStealthScript(JSON.stringify(profile)), ctx)).not.toThrow();
  });
});
