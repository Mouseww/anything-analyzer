/**
 * Always-on, minimal main-world script for embedded tabs (independent of the
 * fingerprint switch).
 *
 * - Patches Function.prototype.toString ONCE (Proxy) so every patched function
 *   in any later script can look native. Later scripts register their proxies
 *   through the hidden registry below.
 * - Keeps window.close a silent no-op (a page script must not close the tab).
 *
 * The registry lives under a random per-launch symbol (not a fixed, guessable
 * `Symbol.for('__ar_base__')`), so enumerating window symbols reveals nothing
 * recognisable.
 */
export function buildTabBaseScript(key: string): string {
  return `(function () {
  'use strict';
  var K = Symbol.for(${JSON.stringify(key)});
  if (window[K]) return;
  try {
    var origToString = Function.prototype.toString;
    var masked = new WeakMap();
    var reg = {
      done: {},
      mask: function (proxy, orig) { try { masked.set(proxy, origToString.call(orig)); } catch (e) {} },
      maskAs: function (proxy, src) { masked.set(proxy, src); }
    };
    Object.defineProperty(window, K, { value: reg });

    var patchedToString = new Proxy(origToString, {
      apply: function (t, self, args) {
        var s = masked.get(self);
        return s !== undefined ? s : Reflect.apply(t, self, args);
      }
    });
    masked.set(patchedToString, origToString.call(origToString));
    Object.defineProperty(Function.prototype, 'toString', {
      value: patchedToString, writable: true, configurable: true, enumerable: false
    });

    // A page script must never close the embedded tab: keep window.close a silent no-op.
    var d = Object.getOwnPropertyDescriptor(window, 'close');
    if (d && typeof d.value === 'function') {
      var origClose = d.value;
      var closeProxy = new Proxy(origClose, { apply: function () { return undefined; } });
      reg.mask(closeProxy, origClose);
      Object.defineProperty(window, 'close', {
        value: closeProxy, writable: d.writable, configurable: d.configurable, enumerable: d.enumerable
      });
    }
  } catch (e) {}
})();`;
}
