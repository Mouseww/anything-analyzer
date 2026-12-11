/**
 * Stealth Script - injected into the page's MAIN world before any page script.
 *
 * Design rules (so the patches themselves are not a detection signal):
 *  1. Only touch a value when it really differs from the native one. A profile
 *     generated from the real host therefore changes almost nothing.
 *  2. Patch accessors on the prototype (as the browser does), never as own
 *     properties of the instance.
 *  3. Replace functions with Proxies (keeps name/length/prototype behaviour) and
 *     mask them through ONE patched Function.prototype.toString, so
 *     fn.toString.toString() also looks native.
 *  4. No random per-call behaviour: noise is deterministic per profile and never
 *     mutates the page's own canvas.
 *  5. No synthetic APIs that real pages do not have (e.g. chrome.runtime.connect)
 *     and no removed APIs that real Chrome has (e.g. RTCPeerConnection).
 *
 * Timezone is intentionally NOT patched in JS: a partial override (Intl only, or
 * getTimezoneOffset only) disagrees with Date#toString and is trivially detected.
 * The real system timezone is used.
 */

export function buildStealthScript(profileJson: string, key: string): string {
  const safeJson = profileJson
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(/<\/script/gi, '<\\/script');
  return `(function () {
  'use strict';
  var K = Symbol.for(${JSON.stringify(key)});
  var reg = window[K];
  if (!reg) { reg = { done: {} }; try { Object.defineProperty(window, K, { value: reg }); } catch (e) {} }
  if (reg.done.stealth) return;
  reg.done.stealth = true;


  var profile = ${safeJson};

  // ---- native-looking function masking (single toString patch) ----
  var nativeSrc = new WeakMap();
  var origFnToString = Function.prototype.toString;
  var fnToString = new Proxy(origFnToString, {
    apply: function (t, self, args) {
      var s = nativeSrc.get(self);
      return s !== undefined ? s : Reflect.apply(t, self, args);
    }
  });
  nativeSrc.set(fnToString, origFnToString.call(origFnToString));
  Object.defineProperty(Function.prototype, 'toString', {
    value: fnToString, writable: true, configurable: true, enumerable: false
  });

  function hookMethod(proto, name, wrap) {
    try {
      var d = Object.getOwnPropertyDescriptor(proto, name);
      if (!d || typeof d.value !== 'function') return;
      var orig = d.value;
      var p = new Proxy(orig, { apply: function (t, self, args) { return wrap(orig, self, args); } });
      nativeSrc.set(p, origFnToString.call(orig));
      Object.defineProperty(proto, name, {
        value: p, writable: d.writable, configurable: d.configurable, enumerable: d.enumerable
      });
    } catch (e) {}
  }

  function hookGetter(obj, name, getValue) {
    try {
      var d = Object.getOwnPropertyDescriptor(obj, name);
      if (!d || typeof d.get !== 'function') return;
      var orig = d.get;
      var p = new Proxy(orig, { apply: function (t, self) { return getValue(orig, self); } });
      nativeSrc.set(p, origFnToString.call(orig));
      Object.defineProperty(obj, name, {
        get: p, set: d.set, configurable: d.configurable, enumerable: d.enumerable
      });
    } catch (e) {}
  }

  function overrideIfDiffers(obj, name, want, current) {
    if (want === undefined || want === null || want === '' || want === 0) return;
    if (current === want) return;
    hookGetter(obj, name, function () { return want; });
  }

  // ---- navigator ----
  try {
    // Only if automation really leaks it; real Chrome returns false from the prototype getter.
    if (navigator.webdriver) {
      hookGetter(Navigator.prototype, 'webdriver', function () { return false; });
    }
    overrideIfDiffers(Navigator.prototype, 'platform', profile.platform, navigator.platform);
    overrideIfDiffers(Navigator.prototype, 'hardwareConcurrency', profile.hardwareConcurrency, navigator.hardwareConcurrency);
    overrideIfDiffers(Navigator.prototype, 'deviceMemory', profile.deviceMemory, navigator.deviceMemory);
    if (profile.languages && profile.languages.length > 0 &&
        profile.languages.join(',') !== Array.prototype.join.call(navigator.languages, ',')) {
      var langs = Object.freeze(profile.languages.slice());
      hookGetter(Navigator.prototype, 'languages', function () { return langs; });
      hookGetter(Navigator.prototype, 'language', function () { return langs[0]; });
    }
  } catch (e) {}

  // ---- screen / dpr: only when the user explicitly edited them ----
  try {
    if (profile.screenWidth && profile.screenHeight &&
        (screen.width !== profile.screenWidth || screen.height !== profile.screenHeight)) {
      var padH = screen.height - screen.availHeight;
      var padW = screen.width - screen.availWidth;
      hookGetter(Screen.prototype, 'width', function () { return profile.screenWidth; });
      hookGetter(Screen.prototype, 'height', function () { return profile.screenHeight; });
      hookGetter(Screen.prototype, 'availWidth', function () { return profile.screenWidth - padW; });
      hookGetter(Screen.prototype, 'availHeight', function () { return profile.screenHeight - padH; });
    }
    if (profile.colorDepth && screen.colorDepth !== profile.colorDepth) {
      hookGetter(Screen.prototype, 'colorDepth', function () { return profile.colorDepth; });
      hookGetter(Screen.prototype, 'pixelDepth', function () { return profile.colorDepth; });
    }
    if (profile.devicePixelRatio && window.devicePixelRatio !== profile.devicePixelRatio) {
      hookGetter(window, 'devicePixelRatio', function () { return profile.devicePixelRatio; });
    }
  } catch (e) {}

  // ---- window.chrome: Electron pages lack it, real Chrome pages have it ----
  try {
    if (!window.chrome) {
      var mk = function (name, fn) {
        nativeSrc.set(fn, 'function ' + name + '() { [native code] }');
        return fn;
      };
      var t0 = Date.now();
      var chromeObj = {
        app: {
          isInstalled: false,
          InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
          RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
          getDetails: mk('getDetails', function () { return null; }),
          getIsInstalled: mk('getIsInstalled', function () { return false; }),
          runningState: mk('runningState', function () { return 'cannot_run'; })
        },
        csi: mk('csi', function () {
          return { onloadT: Date.now(), pageT: Date.now() - t0, startE: t0, tran: 15 };
        }),
        loadTimes: mk('loadTimes', function () {
          var n = Date.now() / 1000;
          return {
            requestTime: t0 / 1000, startLoadTime: t0 / 1000, commitLoadTime: n, finishDocumentLoadTime: n,
            finishLoadTime: n, firstPaintTime: n, firstPaintAfterLoadTime: 0, navigationType: 'Other',
            wasFetchedViaSpdy: true, wasNpnNegotiated: true, npnNegotiatedProtocol: 'h2',
            wasAlternateProtocolAvailable: false, connectionInfo: 'h2'
          };
        })
      };
      window.chrome = chromeObj;
    }
  } catch (e) {}

  // ---- WebGL strings: only when the user explicitly set them ----
  try {
    if (profile.webglVendor || profile.webglRenderer) {
      [window.WebGLRenderingContext, window.WebGL2RenderingContext].forEach(function (C) {
        if (!C) return;
        hookMethod(C.prototype, 'getParameter', function (orig, self, args) {
          var p = args[0];
          if (p === 0x9245 && profile.webglVendor) return profile.webglVendor;
          if (p === 0x9246 && profile.webglRenderer) return profile.webglRenderer;
          return Reflect.apply(orig, self, args);
        });
      });
    }
  } catch (e) {}

  // ---- Canvas noise: opt-in, deterministic, never mutates the source canvas ----
  try {
    if (profile.canvasNoise) {
      var seed = profile.canvasNoise >>> 0;
      var applyNoise = function (data) {
        for (var i = 0; i < data.length; i += 4) {
          if (data[i + 3] === 0) continue;
          var h = (Math.imul(i + 1, 2654435761) ^ seed) >>> 0;
          var delta = (h % 3) - 1;
          var v = data[i] + delta;
          data[i] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      };
      var ctxProto = CanvasRenderingContext2D.prototype;
      var origGetImageData = ctxProto.getImageData;
      var noisyCopy = function (canvas) {
        try {
          var w = canvas.width, h2 = canvas.height;
          if (!w || !h2) return null;
          var c = document.createElement('canvas');
          c.width = w; c.height = h2;
          var cx = c.getContext('2d');
          cx.drawImage(canvas, 0, 0);
          var id = origGetImageData.call(cx, 0, 0, w, h2);
          applyNoise(id.data);
          cx.putImageData(id, 0, 0);
          return c;
        } catch (e) { return null; }
      };
      hookMethod(HTMLCanvasElement.prototype, 'toDataURL', function (orig, self, args) {
        return Reflect.apply(orig, noisyCopy(self) || self, args);
      });
      hookMethod(HTMLCanvasElement.prototype, 'toBlob', function (orig, self, args) {
        return Reflect.apply(orig, noisyCopy(self) || self, args);
      });
      hookMethod(ctxProto, 'getImageData', function (orig, self, args) {
        var res = Reflect.apply(orig, self, args);
        try { applyNoise(res.data); } catch (e) {}
        return res;
      });
    }
  } catch (e) {}

  // ---- Audio noise: opt-in, applied once per buffer ----
  try {
    if (profile.audioNoise && window.AudioBuffer) {
      var aseed = profile.audioNoise >>> 0;
      var done = new WeakSet();
      hookMethod(AudioBuffer.prototype, 'getChannelData', function (orig, self, args) {
        var data = Reflect.apply(orig, self, args);
        if (!done.has(data)) {
          done.add(data);
          for (var i = 0; i < data.length; i += 100) {
            var h = (Math.imul(i + 1, 2246822519) ^ aseed) >>> 0;
            data[i] += ((h % 1000) / 1000 - 0.5) * 1e-7;
          }
        }
        return data;
      });
    }
  } catch (e) {}
})();`;
}
