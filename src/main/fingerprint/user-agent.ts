/**
 * Helpers that make the embedded browser present itself exactly like the stock
 * Google Chrome that matches the bundled Chromium engine.
 *
 * Real Chrome uses the "reduced" UA format: the minor/build/patch parts are
 * frozen to 0.0.0 and the OS token is frozen per platform.
 */

/** Major version of the Chromium engine bundled with this Electron build. */
export function chromeMajor(): string {
  return (process.versions.chrome || '134.0.0.0').split('.')[0];
}

/** The UA a real Chrome of the same engine version would send on this OS. */
export function buildChromeUserAgent(platform: string = process.platform): string {
  const os =
    platform === 'darwin'
      ? 'Macintosh; Intel Mac OS X 10_15_7'
      : platform === 'linux'
        ? 'X11; Linux x86_64'
        : 'Windows NT 10.0; Win64; x64';
  return (
    'Mozilla/5.0 (' + os + ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' +
    chromeMajor() + '.0.0.0 Safari/537.36'
  );
}

/** navigator.platform as reported by Chrome on this OS. */
export function buildNavigatorPlatform(platform: string = process.platform): string {
  if (platform === 'darwin') return 'MacIntel';
  if (platform === 'linux') return 'Linux x86_64';
  return 'Win32';
}

/** Strip app/Electron tokens from any UA string so it looks like plain Chrome. */
export function stripEmbedderTokens(ua: string): string {
  return ua
    .split(' ')
    .filter((part) => !/^Electron\//i.test(part) && !/^anything[-_a-z]*\//i.test(part))
    .join(' ');
}

/** Accept-Language header the way Chrome formats it (q decreases by 0.1). */
export function buildAcceptLanguage(languages: string[]): string {
  return languages
    .map((lang, i) => (i === 0 ? lang : lang + ';q=' + Math.max(1 - i * 0.1, 0.1).toFixed(1)))
    .join(',');
}
