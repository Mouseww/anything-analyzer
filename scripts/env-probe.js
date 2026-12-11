/**
 * Environment probe for the embedded browser.
 *
 * Paste into the DevTools console of a TARGET tab (browser:toggleDevTools), or run it
 * on https://example.com. It prints a table of checks and a list of SUSPECT items
 * that differ from what a stock Google Chrome on the same machine shows, and copies
 * the JSON result to the clipboard (copy()).
 *
 * Notes:
 *  - Open DevTools UNDOCKED: docked DevTools changes outerWidth/innerWidth and would
 *    itself look suspicious.
 *  - Read-only: it never changes the page.
 */
(async () => {
  const R = {};
  const S = []; // suspects
  const put = (k, v, bad, why) => { R[k] = v; if (bad) S.push(k + ': ' + (why || JSON.stringify(v))); };
  const safe = async (f, d = null) => { try { return await f(); } catch (e) { return d; } };
  const nativeLike = (fn) => /\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(fn));

  // ---- identity ----
  const ua = navigator.userAgent;
  put('userAgent', ua, /Electron|anything/i.test(ua), 'UA contains embedder token');
  const uad = navigator.userAgentData;
  const brands = uad ? uad.brands.map(b => b.brand + '/' + b.version) : null;
  put('uaData.brands', brands, !brands || !brands.some(b => /Google Chrome/.test(b)) || brands.some(b => /Electron/i.test(b)), 'no "Google Chrome" brand / has Electron');
  const he = uad && await safe(() => uad.getHighEntropyValues(['platformVersion', 'architecture', 'bitness', 'fullVersionList', 'model', 'uaFullVersion']));
  put('uaData.highEntropy', he, !he);
  put('uaData.vs.UA', ua.match(/Chrome\/(\d+)/)?.[1] + ' vs ' + uad?.brands?.find(b => b.brand === 'Chromium')?.version,
      ua.match(/Chrome\/(\d+)/)?.[1] !== uad?.brands?.find(b => b.brand === 'Chromium')?.version, 'UA major != brand major');
  put('webdriver', navigator.webdriver, navigator.webdriver !== false);
  put('platform', navigator.platform, false);
  put('languages', navigator.languages.join(','), navigator.language !== navigator.languages[0], 'language != languages[0]');
  put('hardwareConcurrency', navigator.hardwareConcurrency, !navigator.hardwareConcurrency);
  put('deviceMemory', navigator.deviceMemory, navigator.deviceMemory === undefined);
  put('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone + ' / offset ' + new Date().getTimezoneOffset(), false);

  // ---- window geometry (embedded view vs real browser window) ----
  const geo = { inner: [innerWidth, innerHeight], outer: [outerWidth, outerHeight], screen: [screen.width, screen.height], avail: [screen.availWidth, screen.availHeight], screenXY: [screenX, screenY], dpr: devicePixelRatio };
  put('geometry', geo, outerWidth === innerWidth && outerHeight === innerHeight, 'outer == inner (no browser chrome): classic embedded/headless tell');
  put('screenXY', geo.screenXY, screenX === 0 && screenY === 0 && outerWidth === screen.width, 'window at 0,0 full size');
  put('visibility', { state: document.visibilityState, focus: document.hasFocus() }, document.visibilityState !== 'visible' || !document.hasFocus(), 'tab hidden / unfocused');

  // ---- Chrome-only surfaces ----
  put('window.chrome', typeof window.chrome, typeof window.chrome !== 'object');
  put('chrome.runtime', typeof window.chrome?.runtime, window.chrome?.runtime !== undefined, 'chrome.runtime exists on a normal page (real Chrome: undefined unless extension-connectable)');
  put('plugins', Array.from(navigator.plugins).map(p => p.name), navigator.plugins.length === 0, 'no plugins (real Chrome lists PDF viewers)');
  put('mimeTypes', navigator.mimeTypes.length, navigator.mimeTypes.length === 0);
  put('pdfViewerEnabled', navigator.pdfViewerEnabled, navigator.pdfViewerEnabled !== true);
  const leaks = ['process', 'require', 'Buffer', 'electron', 'module', '__dirname', 'ipcRenderer'].filter(k => k in window);
  put('nodeLeaks', leaks, leaks.length > 0);
  const arKeys = Object.keys(window).filter(k => /^__?ar|anything|^x[0-9a-f]{18}/i.test(k));
  put('windowKeys(ours)', arKeys, arKeys.length > 0);
  const syms = Object.getOwnPropertySymbols(window).map(String);
  put('windowSymbols', syms, syms.length > 1, 'more than one extra symbol on window (real Chrome: none)');
  put('cookie.ownDesc', !!Object.getOwnPropertyDescriptor(document, 'cookie'), !!Object.getOwnPropertyDescriptor(document, 'cookie'), 'document.cookie is an own property');
  put('fetch.ownDesc', Object.getOwnPropertyDescriptor(window, 'fetch')?.configurable, Object.getOwnPropertyDescriptor(window, 'fetch')?.configurable === false, 'fetch non-configurable');
  put('xhr.ownProps', Object.getOwnPropertyNames(new XMLHttpRequest()), Object.getOwnPropertyNames(new XMLHttpRequest()).length > 0);
  put('subtle.ownProps', Object.getOwnPropertyNames(crypto.subtle), Object.getOwnPropertyNames(crypto.subtle).length > 0);
  const nonNative = ['fetch', 'btoa', 'atob', 'close'].filter(k => !nativeLike(window[k]));
  put('nonNativeToString', nonNative, nonNative.length > 0);
  put('toString.toString', Function.prototype.toString.toString(), !nativeLike(Function.prototype.toString));
  const errStack = new Error().stack || '';
  put('stack.leaks', /electron|anything|node:|app\.asar/i.test(errStack), /electron|anything|node:|app\.asar/i.test(errStack));

  // ---- permissions / notifications consistency ----
  const perm = await safe(() => navigator.permissions.query({ name: 'notifications' }).then(p => p.state));
  put('notifications', { Notification: typeof Notification !== 'undefined' ? Notification.permission : null, permissions: perm },
      typeof Notification !== 'undefined' && Notification.permission === 'denied' && perm === 'prompt', 'Notification.permission=denied but permissions.query=prompt (headless tell)');

  // ---- rendering ----
  const gl = await safe(() => {
    const c = document.createElement('canvas');
    const g = c.getContext('webgl');
    const e = g.getExtension('WEBGL_debug_renderer_info');
    return { vendor: g.getParameter(e.UNMASKED_VENDOR_WEBGL), renderer: g.getParameter(e.UNMASKED_RENDERER_WEBGL) };
  });
  put('webgl', gl, !gl || /SwiftShader|llvmpipe|Mesa OffScreen/i.test(gl.renderer || ''), 'software renderer');
  const voices = await safe(() => new Promise(r => { const v = speechSynthesis.getVoices(); if (v.length) return r(v.length); speechSynthesis.onvoiceschanged = () => r(speechSynthesis.getVoices().length); setTimeout(() => r(0), 1500); }), 0);
  put('speechVoices', voices, voices === 0, 'no speech voices (real desktop Chrome has some)');
  const devs = await safe(() => navigator.mediaDevices.enumerateDevices().then(d => d.length), -1);
  put('mediaDevices', devs, devs === 0 || devs === -1);
  put('connection', navigator.connection && { rtt: navigator.connection.rtt, type: navigator.connection.effectiveType }, !navigator.connection);
  put('prefersColorScheme', matchMedia('(prefers-color-scheme: dark)').matches, false);

  // ---- other realms must match the top window ----
  const frame = await safe(() => new Promise(res => {
    const f = document.createElement('iframe'); f.style.display = 'none';
    f.onload = () => { const w = f.contentWindow; const o = { ua: w.navigator.userAgent, hc: w.navigator.hardwareConcurrency, wd: w.navigator.webdriver, chrome: typeof w.chrome, langs: w.navigator.languages.join(',') }; f.remove(); res(o); };
    f.srcdoc = '<!doctype html>'; document.body.appendChild(f);
  }));
  put('iframe', frame, !frame || frame.ua !== ua || frame.hc !== navigator.hardwareConcurrency || frame.wd !== navigator.webdriver || frame.chrome !== typeof window.chrome || frame.langs !== navigator.languages.join(','), 'iframe realm differs from top window');
  const worker = await safe(() => new Promise(res => {
    const url = URL.createObjectURL(new Blob(['postMessage({ua:navigator.userAgent,hc:navigator.hardwareConcurrency,wd:navigator.webdriver,langs:navigator.languages.join(","),brands:navigator.userAgentData&&navigator.userAgentData.brands.map(b=>b.brand)})'], { type: 'text/javascript' }));
    const w = new Worker(url); w.onmessage = e => { res(e.data); w.terminate(); }; w.onerror = () => res(null); setTimeout(() => res(null), 2000);
  }));
  put('worker', worker, !worker || worker.ua !== ua || worker.hc !== navigator.hardwareConcurrency || worker.wd !== navigator.webdriver || worker.langs !== navigator.languages.join(',') || (worker.brands && worker.brands.some(b => /Electron/i.test(b))), 'Worker realm differs (UA / hardwareConcurrency / languages / brands)');

  console.table(R);
  console.log('%cSUSPECT (' + S.length + ')', 'font-weight:bold;color:' + (S.length ? '#e33' : '#2a2'), '\n' + (S.join('\n') || 'none'));
  try { copy(JSON.stringify({ result: R, suspects: S }, null, 2)); console.log('result copied to clipboard'); } catch (e) {}
  return { suspects: S, result: R };
})();
