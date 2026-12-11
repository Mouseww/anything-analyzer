import { BRIDGE_KEY } from "./capture/bridge-key";
import { app, BrowserWindow, crashReporter, ipcMain } from "electron";
import { initLogger } from "./logger";
import { getDatabase, closeDatabase } from "./db/database";
import { runMigrations } from "./db/migrations";
import {
  SessionsRepo,
  RequestsRepo,
  JsHooksRepo,
  StorageSnapshotsRepo,
  AnalysisReportsRepo,
  FingerprintProfilesRepo,
  ChatMessagesRepo,
  AiRequestLogRepo,
  InteractionEventsRepo,
} from "./db/repositories";
import { CaptureEngine } from "./capture/capture-engine";
import { SessionManager } from "./session/session-manager";
import { AiAnalyzer } from "./ai/ai-analyzer";
import { WindowManager } from "./window";
import {
  ensureTokenCalibrationLoaded,
  flushTokenCalibration,
} from "./ai/token-calibration-store";
import { registerIpcHandlers, loadProxyConfig, applyProxy, loadMCPServerConfig } from "./ipc";
import { Updater } from "./updater";
import { MCPClientManager } from "./mcp/mcp-manager";
import { initMCPServer, stopMCPServer } from "./mcp/mcp-server";
import { CaManager } from "./proxy/ca-manager";
import { MitmProxyServer } from "./proxy/mitm-proxy-server";
import { loadMitmProxyConfig, saveMitmProxyConfig } from "./proxy/mitm-proxy-config";
import { SystemProxy } from "./proxy/system-proxy";
import { ProfileStore } from "./fingerprint/profile-store";
import { buildChromeUserAgent } from "./fingerprint/user-agent";
import { join } from "path";

const windowManager = new WindowManager();
const mcpManager = new MCPClientManager();
let sessionManagerRef: SessionManager | null = null;
let quitInProgress = false;

// Prevent unhandled promise rejections from crashing the main process.
// Common source: executeJavaScript on crashed/destroyed WebContents.
process.on("unhandledRejection", (reason) => {
  console.warn("[Main] Unhandled rejection:", reason);
});

// MITM Proxy — initialized lazily inside whenReady (app.getPath requires ready state)
let caManager: CaManager;
let mitmProxy: MitmProxyServer;

// Every request/worker/service-worker that is not covered by a per-session UA
// (main window, first navigation, workers) must not leak the Electron/app tokens.
app.userAgentFallback = buildChromeUserAgent();

app.whenReady().then(async () => {
  ensureTokenCalibrationLoaded();
  // Initialize structured logging (replaces console.log/warn/error globally)
  initLogger();

  // Enable native crash reporter — dumps go to userData/Crashpad/
  crashReporter.start({ uploadToServer: false });

  // Initialize MITM CA & proxy (requires app.getPath)
  caManager = new CaManager(join(app.getPath("userData"), "mitm-ca"));
  mitmProxy = new MitmProxyServer(caManager);
  // Initialize database
  const db = getDatabase();
  runMigrations(db);

  // Initialize repositories
  const sessionsRepo = new SessionsRepo(db);
  const requestsRepo = new RequestsRepo(db);
  const jsHooksRepo = new JsHooksRepo(db);
  const storageSnapshotsRepo = new StorageSnapshotsRepo(db);
  const reportsRepo = new AnalysisReportsRepo(db);
  const chatMessagesRepo = new ChatMessagesRepo(db);
  const fingerprintRepo = new FingerprintProfilesRepo(db);
  const aiRequestLogRepo = new AiRequestLogRepo(db);
  const interactionEventsRepo = new InteractionEventsRepo(db);
  const profileStore = new ProfileStore(fingerprintRepo);

  // Initialize capture engine
  const captureEngine = new CaptureEngine(
    requestsRepo,
    jsHooksRepo,
    storageSnapshotsRepo,
  );

  // Initialize session manager
  const sessionManager = new SessionManager(sessionsRepo, captureEngine, profileStore, interactionEventsRepo);

  // Tab preload asks for the early (document-start) identity script synchronously.
  ipcMain.on("fingerprint:get-script", (event) => {
    try {
      event.returnValue = sessionManager.getEarlyScriptFor(event.sender);
    } catch {
      event.returnValue = null;
    }
  });
  // Tab preload asks for the per-launch random key naming the hook data channel.
  ipcMain.on("ar:bridge-key", (event) => {
    event.returnValue = BRIDGE_KEY;
  });
  sessionManagerRef = sessionManager;
  windowManager.setTabPreparer((wc) => sessionManager.prepareTab(wc));

  // Recover from potential crash
  sessionManager.recoverFromCrash();

  // Initialize AI analyzer
  const aiAnalyzer = new AiAnalyzer(
    sessionsRepo,
    requestsRepo,
    jsHooksRepo,
    storageSnapshotsRepo,
    reportsRepo,
    aiRequestLogRepo,
    interactionEventsRepo,
  );

  // Create main window
  windowManager.createMainWindow();

  // Initialize tab manager with first tab
  windowManager.initTabs();

  // Apply proxy config from saved settings (before IPC handlers)
  const proxyConfig = loadProxyConfig();
  if (proxyConfig && proxyConfig.type !== "none") {
    applyProxy(proxyConfig).catch((err) =>
      console.error("Failed to apply proxy config:", err),
    );
  }

  // Handle proxy authentication challenges globally.
  // Chromium proxyRules cannot carry credentials, so we respond to 407 via this event.
  app.on("login", (event, _webContents, _request, authInfo, callback) => {
    if (authInfo.isProxy) {
      const cfg = loadProxyConfig();
      if (cfg && cfg.username && cfg.password) {
        event.preventDefault();
        callback(cfg.username, cfg.password);
        return;
      }
    }
    // Non-proxy auth or no credentials — let default behavior proceed
    callback();
  });

  // Initialize auto-updater
  const updater = new Updater();
  const mainWin = windowManager.getMainWindow();
  if (mainWin) updater.setMainWindow(mainWin);

  // Inject MCP client manager into AI analyzer
  aiAnalyzer.setMCPManager(mcpManager);

  // Register IPC handlers
  registerIpcHandlers({
    sessionManager,
    aiAnalyzer,
    windowManager,
    updater,
    mcpManager,
    mitmProxy,
    caManager,
    sessionsRepo,
    requestsRepo,
    jsHooksRepo,
    storageSnapshotsRepo,
    reportsRepo,
    chatMessagesRepo,
    profileStore,
    aiRequestLogRepo,
    interactionEventsRepo,
  });

  // Check for updates on startup (non-blocking, delayed 3s)
  setTimeout(() => updater.checkForUpdates(), 3000);

  // Start MCP Server if enabled
  const mcpServerConfig = loadMCPServerConfig();
  if (mcpServerConfig.enabled) {
    initMCPServer(
      { sessionManager, aiAnalyzer, windowManager, requestsRepo, jsHooksRepo, storageSnapshotsRepo, reportsRepo, interactionEventsRepo },
      mcpServerConfig.port,
      mcpServerConfig.authEnabled,
      mcpServerConfig.authToken,
      mcpServerConfig.host,
    ).catch((err) => console.error("Failed to start MCP Server:", err));
  }

  // Initialize MITM Proxy
  const mitmConfig = loadMitmProxyConfig();

  // Apply upstream proxy config to MITM proxy so outbound traffic routes correctly
  if (proxyConfig && proxyConfig.type !== "none") {
    mitmProxy.setUpstreamProxy(proxyConfig);
  }

  // Wire proxy captured events → CaptureEngine (same data shape as CDP)
  mitmProxy.on("response-captured", (data) => {
    captureEngine.handleResponseCaptured({ ...data, source: "proxy" });
  });

  if (mitmConfig.enabled) {
    caManager
      .init()
      .then(() => mitmProxy.start(mitmConfig.port))
      .then(() => {
        console.log("[Main] MITM proxy auto-started on port", mitmConfig.port);
        if (mitmConfig.systemProxy) {
          SystemProxy.enable(mitmConfig.port).catch((err) =>
            console.error("[Main] Failed to enable system proxy:", err),
          );
        }
      })
      .catch((err) => console.error("[Main] Failed to auto-start MITM proxy:", err));
  }

  // Trust certificates issued by our MITM CA inside Electron.
  // Without this, HTTPS requests through the MITM proxy fail with SSL errors
  // that can crash Chromium's network stack (0xC0000005).
  app.on("certificate-error", (event, _webContents, _url, _error, certificate, callback) => {
    if (mitmProxy.isRunning() && certificate.issuerName === "Anything Analyzer CA") {
      event.preventDefault();
      callback(true);
    } else {
      callback(false);
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      windowManager.createMainWindow();
      windowManager.initTabs();
      const win = windowManager.getMainWindow();
      if (win) updater.setMainWindow(win);
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", (event) => {
  if (quitInProgress) return;

  // Block immediate quit and perform ordered async cleanup first.
  event.preventDefault();
  quitInProgress = true;
  flushTokenCalibration();

  (async () => {
    try {
      // Mark shutdown state early so tab destroy handlers don't recreate tabs.
      windowManager.setShuttingDown(true);

      // 1) Stop capture pipelines first, so no new DB writes are produced.
      const currentSessionId = sessionManagerRef?.getCurrentSessionId();
      if (sessionManagerRef && currentSessionId) {
        await sessionManagerRef.stopCapture(currentSessionId);
      }

      // 2) Disable system proxy and persist state.
      await SystemProxy.disable().catch(() => {});
      const config = loadMitmProxyConfig();
      if (config.systemProxy) {
        saveMitmProxyConfig({ ...config, systemProxy: false });
      }

      // 3) Stop async services.
      await mitmProxy.stop().catch(() => {});
      await stopMCPServer().catch(() => {});
      await mcpManager.disconnectAll().catch(() => {});
    } finally {
      // 4) Close DB last, then let Electron finish normal quit flow.
      closeDatabase();
      app.quit();
    }
  })().catch(() => {
    // Ignore and still force-exit via finally block above.
  });
});
