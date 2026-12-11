/**
 * Hook script injected into the target browser page context (main world).
 * Intercepts fetch, XMLHttpRequest, crypto.subtle, btoa/atob, document.cookie
 * and a few third-party crypto libraries.
 *
 * Stealth rules (the hooks themselves must not be a detection signal):
 *  - Patch on the prototype where the browser defines the member; never add own
 *    properties to instances (no `_arMethod`, no `_arHooked`, no instance-level
 *    subtle.sign, no non-configurable window.fetch / document.cookie).
 *  - Replace functions with Proxies and register them with the shared
 *    Function.prototype.toString mask so `fn.toString()` stays native.
 *  - Per-instance state lives in WeakMap / WeakSet.
 *  - Data leaves through a DOM event named by the per-launch random key (__ARK,
 *    passed in by the injecting wrapper), never window.postMessage.
 */
// @ts-ignore __ARK is provided by the wrapper function that injects this script
const ARK: string = __ARK

;(function () {
  const win = window as any
  const reg = win[Symbol.for(ARK)] as { mask(p: unknown, o: unknown): void } | undefined

  // Capture natives up front so later page tampering cannot break or reveal us.
  const dispatch = EventTarget.prototype.dispatchEvent
  const DetailEvent = CustomEvent
  const stringify = JSON.stringify
  const reflectApply = Reflect.apply

  function sendHookData(hookType: string, functionName: string, args: unknown, result: unknown, callStack: string | null): void {
    try {
      const msg = stringify({
        type: 'ar-hook',
        hookType,
        functionName,
        arguments: stringify(args),
        result: result != null ? stringify(result) : null,
        callStack,
        timestamp: Date.now(),
      })
      reflectApply(dispatch, window, [new DetailEvent(ARK, { detail: msg })])
    } catch { /* ignore serialization errors */ }
  }

  function getCallStack(): string {
    return new Error().stack?.split('\n').slice(2).join('\n') || ''
  }

  function arrayBufferToHex(buffer: ArrayBuffer): string {
    return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('')
  }

  function truncateArg(val: unknown): string {
    let s: string | undefined
    try { s = typeof val === 'string' ? val : stringify(val) } catch { s = String(val) }
    return s && s.length > 500 ? s.substring(0, 500) + '...' : (s || '')
  }

  /** Replace a prototype/own data method with a native-looking Proxy. */
  function patchMethod(obj: any, name: string, handler: (orig: Function, self: unknown, args: any[]) => unknown): void {
    try {
      const d = Object.getOwnPropertyDescriptor(obj, name)
      if (!d || typeof d.value !== 'function') return
      const orig = d.value as Function
      const proxy = new Proxy(orig, { apply: (_t, self, args) => handler(orig, self, args) })
      reg?.mask(proxy, orig)
      Object.defineProperty(obj, name, { value: proxy, writable: d.writable, configurable: d.configurable, enumerable: d.enumerable })
    } catch { /* locked down */ }
  }

  // Hook: fetch (return the original promise untouched; observe on the side)
  patchMethod(window, 'fetch', (orig, self, args) => {
    const input = args[0] as RequestInfo | URL
    const init = args[1] as RequestInit | undefined
    const stack = getCallStack()
    let url = ''
    let method = 'GET'
    try {
      url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      method = init?.method || (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
    } catch { /* odd input */ }
    sendHookData('fetch', 'window.fetch', { url, method, body: init?.body?.toString() }, null, stack)
    const ret = reflectApply(orig, self, args) as Promise<Response>
    try {
      ret.then(
        (response) => { sendHookData('fetch', 'window.fetch.response', { url, method }, { status: response.status, statusText: response.statusText }, null) },
        () => { /* page handles the rejection itself */ },
      )
    } catch { /* not a promise */ }
    return ret
  })

  // Hook: XMLHttpRequest (per-instance state in a WeakMap, not on the instance)
  const xhrMeta = new WeakMap<object, { method: string; url: string; headers: Record<string, string> }>()
  const XHRProto = XMLHttpRequest.prototype

  patchMethod(XHRProto, 'open', (orig, self, args) => {
    try {
      const url = args[1]
      xhrMeta.set(self as object, {
        method: String(args[0]),
        url: typeof url === 'string' ? url : (url as URL)?.href ?? String(url),
        headers: {},
      })
    } catch { /* ignore */ }
    return reflectApply(orig, self, args)
  })

  patchMethod(XHRProto, 'setRequestHeader', (orig, self, args) => {
    const meta = xhrMeta.get(self as object)
    if (meta) meta.headers[String(args[0])] = String(args[1])
    return reflectApply(orig, self, args)
  })

  patchMethod(XHRProto, 'send', (orig, self, args) => {
    const meta = xhrMeta.get(self as object)
    const body = args[0] as { toString(): string } | null | undefined
    if (meta) {
      const stack = getCallStack()
      sendHookData('xhr', 'XMLHttpRequest.send', { method: meta.method, url: meta.url, headers: meta.headers, body: body?.toString() || null }, null, stack)
      try {
        const xhr = self as XMLHttpRequest
        xhr.addEventListener('load', () => {
          sendHookData('xhr', 'XMLHttpRequest.response', { method: meta.method, url: meta.url }, { status: xhr.status, statusText: xhr.statusText }, null)
        })
      } catch { /* ignore */ }
    }
    return reflectApply(orig, self, args)
  })

  // Hook: crypto.subtle (on SubtleCrypto.prototype, exactly where the browser defines it)
  if (typeof SubtleCrypto !== 'undefined') {
    for (const methodName of ['sign', 'digest', 'encrypt', 'decrypt']) {
      patchMethod(SubtleCrypto.prototype, methodName, (orig, self, args) => {
        const stack = getCallStack()
        const serializedArgs = args.map(arg => {
          if (arg instanceof ArrayBuffer) return arrayBufferToHex(arg)
          if (ArrayBuffer.isView(arg)) return arrayBufferToHex(arg.buffer as ArrayBuffer)
          return arg
        })
        sendHookData('crypto', `crypto.subtle.${methodName}`, serializedArgs, null, stack)
        const ret = reflectApply(orig, self, args) as Promise<unknown>
        try {
          ret.then(
            (result) => { sendHookData('crypto', `crypto.subtle.${methodName}.result`, serializedArgs, result instanceof ArrayBuffer ? arrayBufferToHex(result) : result, null) },
            () => { /* page handles the rejection itself */ },
          )
        } catch { /* not a promise */ }
        return ret
      })
    }
  }

  // ---- Third-party crypto library hooks ----

  const hooked = new WeakSet<object>()

  /** Wrap obj[name] (a page library function) with a Proxy that reports calls. */
  function wrapProp(obj: any, name: string, label: string): void {
    let original: any
    try { original = obj[name] } catch { return }
    if (typeof original !== 'function') return
    const proxy = new Proxy(original, {
      apply(target, self, args) {
        const stack = getCallStack()
        const truncatedArgs = args.map(a => truncateArg(a))
        sendHookData('crypto_lib', `${label}.${name}`, truncatedArgs, null, stack)
        const result = reflectApply(target, self, args)
        try {
          if (result && typeof result === 'object' && typeof (result as any).toString === 'function') {
            sendHookData('crypto_lib', `${label}.${name}.result`, truncatedArgs, truncateArg((result as any).toString()), null)
          }
        } catch { /* ignore */ }
        return result
      },
    })
    reg?.mask(proxy, original)
    try { obj[name] = proxy } catch { /* frozen */ }
  }

  function markHooked(lib: any): boolean {
    if (!lib || (typeof lib !== 'object' && typeof lib !== 'function')) return false
    if (hooked.has(lib)) return false
    hooked.add(lib)
    return true
  }

  function hookCryptoJS(CryptoJS: any): void {
    if (!markHooked(CryptoJS)) return
    for (const cipher of ['AES', 'DES', 'TripleDES', 'Rabbit', 'RC4']) {
      if (CryptoJS[cipher]) {
        wrapProp(CryptoJS[cipher], 'encrypt', `CryptoJS.${cipher}`)
        wrapProp(CryptoJS[cipher], 'decrypt', `CryptoJS.${cipher}`)
      }
    }
    for (const fn of ['MD5', 'SHA1', 'SHA256', 'SHA512', 'SHA3', 'RIPEMD160',
      'HmacSHA1', 'HmacSHA256', 'HmacSHA512', 'HmacMD5', 'PBKDF2']) {
      wrapProp(CryptoJS, fn, 'CryptoJS')
    }
    if (CryptoJS.enc) {
      for (const enc of ['Base64', 'Hex', 'Utf8', 'Latin1']) {
        if (CryptoJS.enc[enc]) {
          wrapProp(CryptoJS.enc[enc], 'stringify', `CryptoJS.enc.${enc}`)
          wrapProp(CryptoJS.enc[enc], 'parse', `CryptoJS.enc.${enc}`)
        }
      }
    }
  }

  function hookJSEncrypt(JSEncryptClass: any): void {
    if (!markHooked(JSEncryptClass)) return
    const proto = JSEncryptClass.prototype
    if (proto) {
      for (const method of ['encrypt', 'decrypt', 'sign', 'verify', 'setPublicKey', 'setPrivateKey']) {
        wrapProp(proto, method, 'JSEncrypt')
      }
    }
  }

  function hookForge(forge: any): void {
    if (!markHooked(forge)) return
    if (forge.pki) {
      wrapProp(forge.pki, 'publicKeyFromPem', 'forge.pki')
      wrapProp(forge.pki, 'privateKeyFromPem', 'forge.pki')
      wrapProp(forge.pki, 'certificateFromPem', 'forge.pki')
    }
    if (forge.cipher) {
      wrapProp(forge.cipher, 'createCipher', 'forge.cipher')
      wrapProp(forge.cipher, 'createDecipher', 'forge.cipher')
    }
    if (forge.md) {
      for (const alg of ['sha256', 'sha1', 'sha512', 'md5']) {
        if (forge.md[alg]) wrapProp(forge.md[alg], 'create', `forge.md.${alg}`)
      }
    }
    if (forge.util) {
      wrapProp(forge.util, 'encode64', 'forge.util')
      wrapProp(forge.util, 'decode64', 'forge.util')
    }
    if (forge.hmac) {
      wrapProp(forge.hmac, 'create', 'forge.hmac')
    }
  }

  function hookSmCrypto(name: string, obj: any): void {
    if (!markHooked(obj)) return
    for (const method of ['doEncrypt', 'doDecrypt', 'doSignature', 'doVerifySignature', 'encrypt', 'decrypt']) {
      wrapProp(obj, method, name)
    }
  }

  // Trap library globals so they are hooked when the page assigns them. The trap is
  // non-enumerable (no extra key in Object.keys(window)) and, once the page assigns
  // the library, is replaced by an ordinary data property.
  function trapGlobal(name: string, hookFn: (lib: any) => void): void {
    if (win[name]) {
      try { hookFn(win[name]) } catch { /* ignore */ }
      return
    }
    try {
      Object.defineProperty(window, name, {
        get() { return undefined },
        set(v) {
          try {
            Object.defineProperty(window, name, { value: v, writable: true, configurable: true, enumerable: true })
          } catch { /* ignore */ }
          if (v) { try { hookFn(v) } catch { /* ignore */ } }
        },
        configurable: true,
        enumerable: false,
      })
    } catch { /* CSP or frozen global */ }
  }

  trapGlobal('CryptoJS', hookCryptoJS)
  trapGlobal('JSEncrypt', hookJSEncrypt)
  trapGlobal('forge', hookForge)
  trapGlobal('sm2', (obj) => hookSmCrypto('sm2', obj))
  trapGlobal('sm3', (obj) => hookSmCrypto('sm3', obj))
  trapGlobal('sm4', (obj) => hookSmCrypto('sm4', obj))

  // Hook native btoa/atob
  patchMethod(window, 'btoa', (orig, self, args) => {
    sendHookData('crypto_lib', 'btoa', { data: truncateArg(args[0]) }, null, getCallStack())
    return reflectApply(orig, self, args)
  })
  patchMethod(window, 'atob', (orig, self, args) => {
    sendHookData('crypto_lib', 'atob', { data: truncateArg(args[0]) }, null, getCallStack())
    return reflectApply(orig, self, args)
  })

  // Hook: document.cookie setter - on Document.prototype (where Chrome defines it),
  // not an own non-configurable property of `document`.
  try {
    const d = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')
    if (d && typeof d.set === 'function') {
      const origSet = d.set
      const proxySet = new Proxy(origSet, {
        apply(target, self, args) {
          sendHookData('cookie_set', 'document.cookie.set', { value: args[0] }, null, getCallStack())
          return reflectApply(target, self, args)
        },
      })
      reg?.mask(proxySet, origSet)
      Object.defineProperty(Document.prototype, 'cookie', {
        get: d.get, set: proxySet, configurable: d.configurable, enumerable: d.enumerable,
      })
    }
  } catch { /* CSP or already locked */ }
})()
