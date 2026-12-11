import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ screen: undefined, app: {} }));

import { buildBrands, buildUserAgentOverride, hasGreaseFor } from '../../src/main/fingerprint/client-hints';
import { generateProfile } from '../../src/main/fingerprint/profile-generator';
import { chromeMajor } from '../../src/main/fingerprint/user-agent';

describe('client hints', () => {
  it('has an explicit GREASE entry for the bundled Chromium major', () => {
    // Fails on an Electron upgrade until client-hints.ts gets the new major's GREASE brand.
    expect(hasGreaseFor(chromeMajor())).toBe(true);
  });

  it('advertises Google Chrome next to Chromium, never Electron', () => {
    const names = buildBrands(false).map((b) => b.brand);
    expect(names).toContain('Google Chrome');
    expect(names).toContain('Chromium');
    expect(names.join(',')).not.toMatch(/Electron/i);
    expect(new Set(names).size).toBe(3);
  });

  it('uses the major in brands and the full version in fullVersionList', () => {
    const major = chromeMajor();
    const chrome = buildBrands(false).find((b) => b.brand === 'Google Chrome');
    expect(chrome?.version).toBe(major);
    const full = buildBrands(true).find((b) => b.brand === 'Google Chrome');
    expect(full?.version.split('.')[0]).toBe(major);
    expect(full?.version.split('.').length).toBe(4);
  });

  it('builds an override consistent with the profile', () => {
    const profile = { ...generateProfile('s1'), languages: ['zh-CN', 'zh', 'en'] };
    const o = buildUserAgentOverride(profile) as Record<string, any>;
    expect(o.userAgent).not.toMatch(/Electron/i);
    expect(o.platform).toBe(profile.platform);
    expect(o.acceptLanguage).toBe('zh-CN,zh;q=0.9,en;q=0.8');
    expect(o.userAgentMetadata.mobile).toBe(false);
    expect(['Windows', 'macOS', 'Linux']).toContain(o.userAgentMetadata.platform);
  });

  it('does not override Accept-Language when the profile keeps native languages', () => {
    const o = buildUserAgentOverride({ ...generateProfile('s1'), languages: [] });
    expect('acceptLanguage' in o).toBe(false);
  });
});
