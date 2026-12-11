/**
 * Minimal preload for target browser tabs.
 *
 * 1. Runs the identity script in the page's MAIN world synchronously, before any
 *    page script (WAF / risk-control challenges execute at document start, so a
 *    patch applied after did-navigate is too late). With nodeIntegrationInSubFrames
 *    this runs in every frame, so iframes get the same environment as the top page.
 * 2. Receives hook/interaction data from the main world through a DOM event whose
 *    name is a per-launch random key (see main/capture/bridge-key.ts) and forwards
 *    it to the main process over IPC (main frame only). No window.postMessage, so
 *    the page cannot observe or forge the channel.
 * 3. Relays recording on/off from the main process to the main world the same way.
 *
 * Does NOT expose any electronAPI to the page - keeps the target tab sandboxed.
 */
import { ipcRenderer, webFrame } from "electron";

try {
  const script = ipcRenderer.sendSync("fingerprint:get-script") as string | null;
  if (script) {
    void webFrame.executeJavaScript(script).catch(() => { /* frame gone */ });
  }
} catch { /* main process not ready - page simply runs unpatched */ }

if (process.isMainFrame) {
  let key = "";
  try {
    key = ipcRenderer.sendSync("ar:bridge-key") as string;
  } catch { /* main process not ready */ }

  if (key) {
    window.addEventListener(key, (event) => {
      try {
        const detail = (event as CustomEvent).detail;
        if (typeof detail !== "string") return;
        const data = JSON.parse(detail);
        if (data?.type === "ar-hook" || data?.type === "ar-interaction") {
          ipcRenderer.send("capture:hook-data", data);
        }
      } catch { /* malformed */ }
    });

    ipcRenderer.on("ar:interaction-control", (_event, recording: boolean) => {
      try {
        window.dispatchEvent(new CustomEvent(key + "c", { detail: recording ? "1" : "0" }));
      } catch { /* window closing */ }
    });
  }
}
