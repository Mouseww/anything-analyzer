# Anything Analyzer v3.7.2

## 修复

- **内嵌浏览器更接近真实 Chrome，降低触发网站风控的概率**
  - UA 与 Client Hints（`Sec-CH-UA`、`navigator.userAgentData`）统一为真实 Google Chrome 的品牌列表，去除 Electron / 应用标记。
  - 身份信息（UA、`Accept-Language`、Client Hints）在标签页发出首个请求之前就位，弹窗和带 URL 的新标签同样适用，不再出现首个请求带原始 Electron 品牌的情况。
  - 反检测脚本改为只在 preload 中、于每个 frame 文档开始时执行一次；移除 CDP 注入和 `executeJavaScript` 的重复注入路径，页面可见的痕迹更少。
  - 交互录制的开关改走 IPC，不再通过页面可见的 `window.postMessage` 传递。

## 新增

- **环境自检脚本** `scripts/env-probe.js`：在内嵌浏览器目标标签的 DevTools 控制台运行，列出与真实 Chrome 不一致的检测项（UA / 品牌、窗口几何、插件、WebGL、iframe 与 Worker 一致性等）。
- **代理配置指南**：`docs/proxy-setup-guide.md` / `docs/proxy-setup-guide.en.md`。

## 构建

- `postinstall` 改用 `electron-rebuild`（新增开发依赖 `@electron/rebuild`）。

## 下载

| 平台 | 文件 |
|------|------|
| Windows | Anything-Analyzer-Setup-3.7.2.exe |
| macOS (Apple Silicon) | Anything-Analyzer-3.7.2-arm64.dmg |
| macOS (Intel) | Anything-Analyzer-3.7.2-x64.dmg |
| Linux | Anything-Analyzer-3.7.2.AppImage |
