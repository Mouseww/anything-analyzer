import { randomBytes } from "crypto";

/**
 * Per-launch random key shared by the main process and the tab preload.
 *
 * It names the (otherwise meaningless) DOM event used to carry hook data from
 * the page's main world to the preload's isolated world, and it keys the hidden
 * registry symbol used by the injected scripts. A page cannot know it, so it can
 * neither observe nor forge the channel (unlike the old fixed `ar-hook` /
 * `ar-interaction` window.postMessage types).
 */
export const BRIDGE_KEY = "x" + randomBytes(9).toString("hex");

/** Wrap a hook script so it receives the key as `__ARK` without any global. */
export function wrapHookScript(src: string): string {
  return `(function (__ARK) {\n${src}\n})(${JSON.stringify(BRIDGE_KEY)});`;
}
