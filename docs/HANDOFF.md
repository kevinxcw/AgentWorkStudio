# Handoff — DSH 平铺式工作台 0.11.0

更新：2026-12-20。先读 [STATUS.md](STATUS.md) 与 [ARCHITECTURE.md](ARCHITECTURE.md)，目标和边界见 [PROJECT_GOAL.md](PROJECT_GOAL.md)、[README.md](../README.md)。0.10.0 及更早的浏览器实现保留为下文历史；当前浏览器实现与边界以本文「0.11.0 关键实现」和 STATUS 为准。

## 当前状态

- 包 `@local/agent-work-studio`，版本 **0.11.0**，纯 DSH Host + Client 插件。自动测试 **17 文件 158/158**；最终构建已重新装入当前 Desktop profile。
- 当前用户 state 为 **schema 9**：3 个工作区、7 apps、1 个文档。0.11.0 真实验证只在临时「工作区 4」里进行，结束后关闭该工作区、切回原任务工作区，并把测试创建的历史/Cookie/密码在 UI 中清除，再停插件删除这次新产生的 `~/.dsh/agent-work-studio/browser/` 测试数据目录；测试 HTTP 服务、夹具与临时文件均已停止/删除。当前浏览器目录不存在是预期的干净状态。用户继续操作会正常改变 activePage/state hash，不要用旧备份覆盖。
- 真实 DSH 验证（macOS 0.3.0-rc.4，Edge 159.0.4402.55）：本地测试站点经独立 Edge 无头进程真实渲染到工作台 canvas；CUA 点击/键入提交登录表单，服务端收到 alice / 测试密码并收到 HttpOnly Cookie，页面显示已登录。历史、密码读取/保存/填入、Cookie 列表与全部清除、清除后重载退出登录均已真实操作。禁用再启用插件使 Host 重启、旧 Edge 退出后，新 Host 在专用 profile 上恢复登录 Cookie，密码条目仍可读取并填入。详见 STATUS。
- **Edge 边界**：0.11.0 使用独立无头 Edge 引擎和它自己的专用 `browser/profile`；不读取或导入日常 Microsoft Edge profile 的账号、Cookie、历史或密码库。密码库改为工作台自己的 AES-256-GCM 文件，OS 保护的主密钥在 macOS 登录 Keychain。原来的「在 Edge 打开」交接仍是只挑校验后 URL 的普通外部打开，无人点击的真实 `open -a` 端到端验证仍未在本轮执行；不要为了「用 Edge 密码」把日常 Edge profile/Login Data/Keychain 条目接入。
- 本机已安装 `/Applications/LibreOffice.app`（26.8.3.1，Homebrew cask）。DOCX/PPTX 只读预览依赖它；不是 npm 依赖。macOS Fontconfig 配置必须保留，否则 DOCX/PPTX 中文为空白。
- 提交状态：0.11.0 代码/文档统一在本轮交付提交中；提交号见最终交付。

## 0.11.0 关键实现

1. **不再请求 DSH guest lease**：`BrowserPane` 删除了 `window.dshDesktop.browser`/WebView；`RemoteBrowserManager` 是 Host 私有引擎。它用 spawn 启动 Edge（`--headless=new --remote-debugging-port=0 --remote-debugging-address=127.0.0.1 --user-data-dir=<stateDir>/browser/profile`，禁首启/同步/后台更新；正常不传 `--no-sandbox`，只有测试环境变量 `AWS_BROWSER_NO_SANDBOX=1` 才传），从 stderr 取得 loopback CDP endpoint，用 Node WebSocket 连上。真实 DSH Host 启动的 Edge 没有 no-sandbox flag。`Browser.getVersion` 显示引擎标签，`Browser.setDownloadBehavior({behavior:'deny'})` 拒绝下载。
2. **帧流与输入**：每个 pane 的 page target 执行 `Page.enable`、`Target.attachToTarget(flatten)`、`Page.getFrameTree`、设初始 viewport、`Page.startScreencast(format:'jpeg',quality:68)`。`Page.screencastFrameAck` 要回传事件里的 numeric frame `sessionId`；若按字符串判断会不 ack，只能收到第一帧（本轮真实 bug，已修）。Host 把 state/frame/popup 作为 NDJSON 写到 owner-only `POST /agent-work-studio/api/browser/stream`；frame 是 base64，慢客户端时丢新帧。`streamBrowser` 用 fetch stream 解析。`BrowserSurface` 用 createImageBitmap 画 canvas；pointer/wheel/keydown/up/composition 分批 POST `browser/input`（最多 500 条），Host 调 CDP Input domain；`ResizeObserver` → `Emulation.setDeviceMetricsOverride`。不要把输入改成直接改远端 DOM 或 leaking keyboard to DSH 页面。
3. **状态/生命周期**：Host 从 `Page.frameNavigated`/`navigatedWithinDocument`、`Target.targetInfoChanged`、Page history 更新 url/title/loading/canGoBack/canGoForward/error/dialog；初始关于空白的历史通过 `Page.resetNavigationHistory` 清掉。`Target.targetCreated` 且有 opener 时把 HTTP(S) URL 作为 popup 发给来源 pane 并关闭原 target，Client 新 window + Host 打开新 target。JS 对话框映射到 `dialog` + `browser/dialog`。`BrowserPane` 的 epoch 重连/重开会 abort 旧 `streamBrowser` 并 `browser/open` 重建已失败 target；控制器 `commit` 在 browser pane/app 被删或替换时调用 `browser/close`；Host dispose 中止旧流、Browser.close、必要时 SIGTERM/SIGKILL，再 flush store。重连/重挂载不要误把整个专用 profile 删掉。
4. **本地历史**：`BrowserProfileStore` 文件 `browser/history.json`，只记顶层 HTTP(S) 已提交导航标题/URL/时间和最多 5000 条，1.5 秒重复合并；查询/删除/清空经 Host `browser/history/*`。当前页规整 URL 仍只在 `browserUrl`（schema 9 不变）；历史/密码/Cookie 不进 `workbench-state.json`、Session 或模型上下文。历史标题更新用导航 revision 防竞态。
5. **密码库**：`browser/credentials.gcm.json` 是 AES-256-GCM（随机 nonce + AAD）、0600；主密钥由 `MacKeychainVaultKeyProvider` 用 `security find-generic-password / add-generic-password -w` 存 macOS 登录 Keychain，创建时通过 stdin 提示输入，不把密钥放到 argv；`BrowserProfileStore` 以 OS 密钥解密并在内存保留表，测试可注入内存 key provider。错误密钥/损坏密文必须 fail closed 且不覆盖文件。`BrowserDataDialog` 可新增/编辑（表单）、显式读取当前页面登录（Host 5 分钟内一次性 token；renderer 只拿 origin/username/token）、确认保存、删除，逐条显式显示/复制。`fillCredential` 只信任 Host 当前顶层 URL 的 `browserCredentialOrigin`，精确 origin 匹配后才用 CDP eval + native value setter 填用户名/密码并触发 input/change；不自动提交，不把密码交给 renderer 当填表通道。
6. **Cookie/站点数据**：`Storage.getCookies` 读当前 profile，单条删除用 **`Network.deleteCookies`**（Edge 159 没有 `Storage.deleteCookies`；本轮实测），全部清空 `Storage.clearCookies`，站点 storage 清除用 `Storage.clearDataForOrigin` 的 storageTypes 子树且不含 cookies（实测 localStorage 清掉、cookie 保留），缓存 `Network.clearBrowserCache`。页面需手动 reload 后才体现 cookie 清掉（不是管理操作强刷）。不要另存一份 Cookie 库；不要读日常 Edge profile。
7. **UI 与复制**：`NewWindowDialog` browser hint、输入 `BrowserPane` 数据按钮、`BrowserDataDialog` 三类 tab、`BrowserSurface` 的 canvas/隐藏 textarea sink 和 `.browser-*` 样式均为 0.11.0 内容；原状态栏改成 engine+「本地配置」，外链按钮仍是「在 Edge 打开」。旧的 0.10.0 UI 文本「DSH 隔离会话」已不应出现。管理页里的 `window.confirm` 是 DSH renderer 的原生确认 sheet，CUA 验证时需在 app 级 AX tree 里点 OK。
8. **测试**：`tests/remoteBrowser.test.ts`（origin、历史、加密写盘/重开/错误密钥、engine 查找）+ `tests/viewContracts.test.ts` 重写为独立 engine/canvas 契约；原有 browser state/schema 9 测试保留。自动 17 文件 158/158。真实 DSH 运行说详见 STATUS；canvas 仍无原生无障碍语义、IME 组合与复杂站点/权限未全测，不要把它们写成已完成。

## 0.10.0 关键实现（历史）

> 0.11.0 已移除 `BrowserPane` 对 DSH WebView lease 的依赖。本节是 0.10.0 的历史实现说明；其中「DSH guest bridge」「隔离 WebView」不是当前维护入口。

1. **DSH guest bridge，而不是自建浏览器容器**：`BrowserPane.tsx` 读取 `window.dshDesktop.browser`（只接受 `protocolVersion===1`），`acquire('cwd:'+state.workspaceRoot)` 得到 `{lease, partition}`，创建 `<webview name=lease partition=… src="about:blank#<lease>" allowpopups>`。DSH 主进程 `DesktopBrowserGuests` 验证 owner/lease/partition 后重写隔离偏好（nodeIntegration false、contextIsolation、sandbox、webSecurity 等），并执行 HTTP(S) 导航、权限与下载拒绝。**不要**直接设置 partition、开启 Node、navigation 到任意协议、或把该 preload bridge 当稳定公开 SDK；升级 DSH 需复验。分区是 DSH 主进程按 cwd 共享的进程内 Map。
2. **生命周期**：每次 mount/`epoch` 异步 acquire，卸载/异步 acquire 返回时 release；`dom-ready` 后加载 `pendingUrlRef`；`did-navigate`/`did-navigate-in-page`（main frame）观察到真实 URL 后 `safeBrowserUrl` 规范化并 dispatch `setBrowserUrl`；`page-title-updated` 仅界面状态。`onOpenRequested` 的已批准 http(s) URL 通过 reducer `createWindow({kind:'browser',url})` 新开窗口。`did-fail-load`/`render-process-gone`/`destroyed` 显示重试和 Edge 交接；组件卸载后 cleanup 必须取消监听/订阅。不要用 webview 的 `src` 直接加载用户 URL（初始 src 固定 about:blank#lease）。
3. **URL 策略**：`src/shared/browserAddress.ts` 的 `parseBrowserAddress(input, applicationOrigin?)` 复刻 DSH：裸域名补 https；明确协议才用原协议；拒绝 >16K、空、非 http/https、username/password、与 `window.location.origin` 相同 origin。`isSafeBrowserUrl` 要求已规范化 URL 精确相等；`safeBrowserUrl` 用于 guest 返回 URL（规范化或忽略）。Host `browser/open-external` 再用 `isSafeBrowserUrl` 与 target `default|edge` 白名单，避免成为通用启动器。
4. **Edge handoff**：`src/host/openUrl.ts` 的 `browserHandoffCommand` 只接受规范化 http/https；macOS default=`/usr/bin/open <url>`，edge=`/usr/bin/open -a "Microsoft Edge" <url>`；argv 无 shell。`openBrowserHandoff` spawn detached，`error` 给出可回退默认浏览器的错误。`workbenchApi.openBrowserUrl(url,target)` 调用 host route；不传 cookie/密码。`tests/browser.test.ts` 用 mock launch 验证。
5. **UI**：`NewWindowDialog` 新类别 browser/URL 输入（空 URL 允许）；`PaneView` 映射浏览器图标/面板；`windowPresentation` 标题 `浏览器 · hostname`；`paneDirectory` 不返回浏览器目录。`BrowserPane` 工具栏后退/前进/刷新/地址输入/在 Edge 打开，开始页/错误页与「DSH 隔离会话 · 不共享 Edge 登录」提示。CSS 在 `styles.css` 的 `.browser-*`（container query 隐藏窄宽按钮文本）。状态 `browserUrl?` 只存最后规范化 URL，不存 history/forms/cookies；重载恢复到该地址，remount 重建 guest 历史。
6. **schema 9**：`SCHEMA_VERSION=9`、`LEGACY_SCHEMA_VERSIONS=[1..8]`；`AppKind`/`APP_KINDS` 增 `'browser'`，`NewWindowSpec` 增 browser，`AppInstance.browserUrl?`；validator 仅接受规范 http(s) URL，browser 分支不要求 directory。reducer `appFromSpec`、`setBrowserUrl`（非法/相同返回原 state）、`appSpecIsWellFormed`；迁移 7/8 只升版本过当前 validator，6/4/5/1–3 原补 paneUi/settings/绝对路径链升到 9。标题/图标/新建弹窗同步。`sidebarRightBridge.routeTab` 处理 browser kind（安全 initial URL；无/非法则空白起始页），保持 sidebarRight fallback 与 dsh-terminal 逻辑不变。
7. **测试**：新增 `tests/browser.test.ts`（9）和 sidebarBridge/viewContracts 各 +1；原 schema 8 断言改 9。总计 16 文件 153。构建 Client 约 5.57 MB（gzip 1.77MB）。

## 0.9.0 历史关键实现

1. **sidebarRight 通用桥**：`src/client/sidebarRightBridge.ts` 的 `installSidebarRightBridge` 在 `index.tsx` 与 `controller.start()` 同 effect 安装，包装实例的 `openResource/openResourceIn/openTab/openTabIn/openContent/openTabFromTarget`。工作台模式关闭时完全透传原方法；dispose 恢复原方法（不是 bound wrapper）、停 `webTerminals.watch`、恢复 `retainTabs` 原 wrapper 并释放自己 tabs。
2. **资源路由**：`file` 地址解码复制 DSH 规则（session/absolute，逐段 decode），用 Session summary cwd 解析相对路径；stat 后目录→files 窗口、图片/只读 document→现有 viewer、其余先 `readFile` 验证文本→`openLinkedFile`（工作台新分屏/复用）。stat/read/未知文件的失败在 `openFileResource` catch 后走 fallback；绝不自动 external。`subagentchat` 地址解析 child/parent/mode，`openSessionWindow` 写 `sessionParentId/sessionMode`，`syncSessionReferences` 用 `{parentSessionId,childSessionId,mode}` target 调 `sessions.retain`。`controller` 的 `sourceSessionId/anchorPaneForSession` 从聚焦 pane / 当前页解析。
3. **持久终端**：`dsh-terminal` app + `DshTerminalPane`；`controller` 借 `WorkbenchSidebarBridge` 适配对象调用 sidebar bridge 的 `viewForDshTerminal/closeDshTerminal/refresh`。view key=paneId，contentId=`aws-dsh-terminal:<paneId>`。桥包装 `webTerminals.retainTabs`：保留 DSH 传入的 native tabs 并 union 自己的窗口 tabs；controller 状态提交/挂载 view 后重算。`DshTerminalPane` 用 `useSyncExternalStore` 订阅 `TerminalView.state`，mount/detach、refresh/connect、write(typed gesture 250ms)/resize/acknowledge，Ghostty 只渲染 snapshot/output。**空 snapshot/data 直接 acknowledge**，否则 Ghostty WASM 0 长度 Uint8Array.set 会 RangeError 整个 main 崩溃。`watch` roster 运行中 agent terminal → `openDshTerminalWindow`，Agent 控制且离开 roster 的 ID → `closePane`；用户控制/已退出但仍在 roster 的保留窗口。窗口关闭/无 terminalId 新终端经 `commit` 前后 pane 对比调 `webTerminals.close` 结束进程；重载用 app.dshTerminalId 或 saved binding reattach。这是 DSH 插件语义，不是“任务结束自动关闭”。
4. **回退**：`WorkbenchController.fallbackToNativeSidebar(sessionId?)` → `setModeEnabled(false)`、`uiWorkspace.openSession(sessionId)`、轮询 `sidebarRight.mounted` 至该 session → 执行原 DSH 方法；不支持资源种类/文件适配失败/terminal service 缺失时使用。失败会退出工作台模式，因此用户能在默认 DSH UI 看到侧栏。不要在没有 source session 的测试路径假定能准确定位；真实指针在 pane 内由 `focusPane`/activeElement 提供。
5. **引用修复**：`markdownLivePreview.ts` 对 Blockquote 递归遍历后代 QuoteMark（跳过嵌套 Blockquote 由其自身处理），`active` 时保留原文；`tests/livePreview.test.ts` 多行+嵌套覆盖。
6. **PDF 缩放**：`PdfViewer.tsx` helper `scaleForZoomMode/fitScaleFor/clampScale`；wheel 只累积 ref + 指针 + rAF `schedulePreview`；140ms `scheduleSettle→commitZoom` 才 setRenderScale/updatePaneUi（HUD 1.1s）。CSS `--pdf-preview-scale`；`applyVisualScale` 计算指针所在/最近页的归一化 u,v 并调整 scroll。`PdfPageCanvas` 两个 React canvas A/B：隐藏槽渲染新 viewport，成功后 `activeSlotRef` 切换；`renderedRef` 比较 `(pdf,renderScale)` 跳过同 scale 重画，IntersectionObserver 使不在 700px rootMargin 的页释放任务（仅 `visible=true` 时渲染）。`firstPageRef/renderScale` 初始值在 loading task 完成后计算，避免 flash scale=1。`tests/viewContracts.test.ts` 锁了 wheel 热路径无 dispatch/setRenderScale。
7. **schema 8**：`SCHEMA_VERSION=8`、`LEGACY_SCHEMA_VERSIONS=[1..7]`；`AppKind`/`APP_KINDS` 增 `'dsh-terminal'`；`AppInstance` 增 `sessionParentId/sessionMode/dshTerminalId/dshShellPath`；`isCommonApp` 校验 title 字符串；`isCurrentApp` 校验 session 父模式成对合法与 dsh-terminal 所需字段。`migratePersistedState`：7→8 置版本后跑当前 validator；6→8 补空 paneUi；4/5→8 补 settings+paneUi；1–3 原路径迁移后补空 paneUi/settings。`WorkbenchState` 仍不持久化 expanded/focused/terminalCwds。
8. **reload 恢复**：`controller.start()` 订阅 `sessions.list`，`scheduleSessionSync` 微任务合并并重试 `syncSessionReferences`，对每个 app 只 warn 一次；解决重载初期 list 未 hydrate 时 `sessions.retain: unknown session` 让恢复的 Session windows 永远停在“正在接管会话…”。`PdfViewer` 的 visible 逻辑、`sidebarRightBridge` original 方法恢复都要保留。
9. **已知残留/约束**：subagent 真实 UI 条目未逐一点击验证（已做 bridge 路由单测、parent/mode retain 单测、Session 渲染路径和 live parent Session）；agent-origin 终端自动打开的 roster 事件未真实产生（live 用真实 `sidebarRight.openTabIn` 建终端、echo、close、reload reattach 验证同一 Host view/hold）。DSH 所有资源类型未全适配，未适配回退即设计。tmux 无窗口式 DSH 终端 native panel 的 `new terminal` id 等细节未另测。

## 0.8.0 历史实现（保留上下文）

1. **按钮配色/文字**：根因是 DSH `--dsw-alias-brand-primary-invert` 和 `brand-primary` 都是同一中性 token，不是反色；`.primary-button`/`.aws-primary-button` 前景=背景而消失。`styles.css` 的 `--aws-accent-invert` 与 `.aws-mode-toggle` thumb 改 `var(--dsw-alias-label-primary-foreground, light-dark(#fff,#222))`。宽度 ≤1040px 只隐藏 `.workbench-brand span`，不要恢复 `.window-add-button span` / `.exit-workbench-button span` 的 `display:none`。`tests/styles.test.ts` 防回归。
2. **schema 7 paneUi**：`types.ts` 新增 `PaneUiState`（flat 可选字段）；`validateState.ts` 的 `isValidPaneUiState` 验证范围/路径/枚举；`SCHEMA_VERSION=7`；`migratePersistedState`：schema 6 加空 `paneUi`，4/5 补 `editorSettings` + 空 `paneUi`，1–3 原路径迁移后补空 `paneUi`。reducer `updatePaneUi` 合并 patch，`undefined` 删除；`closePane/deletePage` 清对应 UI；`setFilesRoot` 清 files 展开/滚动。`expandedPaneId/focusedPaneId/terminalCwds` 仍不持久化。
3. **window UI 恢复**：`FilesPane` 从 ui 初始化 expanded，模块内存 `directoryCache` 复用列表，重挂载后再读；**路径键以 Host realpath 为准**（`/tmp`→`/private/tmp`），不要做 root 字符串前缀过滤。`CodeEditor`/`EditorPane` 恢复 CodeMirror selection/scroll（初始 rAF；滚动 140ms 节流）与 Markdown 阅读滚动（`editorReadScrollTop`）。`DocumentPane`/`ImagePane` 路径切换清旧滚动/sheet，但保留窗口缩放偏好。`PdfViewer`、`SpreadsheetViewer`、`ImagePane` 缩放/滚动/activeSheet 写回 ui。
4. **数学高度守卫**：`markdownLivePreview.ts` 的 `LivePreviewState.activeDisplayMath` 只在选区进入显示公式块时出现。`setMathGuardEffect` + `guardField`（`Record<from, paddingPx>`）→ `EditorView.decorations.compute([stateField,guardField])` 为最后一行建 `Decoration.line`（class `cm-md-math-guard`，inline style `padding-bottom`）。`MathHeightGuard` ViewPlugin rAF 读旧 guard、自然高度（actual − oldPadding）、目标（渲染高度缓存 `mathHeightMap`/`measureMathProbe`），差>0.25 才 dispatch effect；离开清空。**绝不要改回直接写 `last.style.paddingBottom`**：CodeMirror 的渲染会清除该 inline style（实测）。渲染缓存 `MathBlockWidget` 的 `data-math-tex` 在 rAF/点击 mousedown 中同步写入。`activeDisplayMath` 仅 `math.block`（整行显示公式）；行内 `$` 不管。
5. **Obsidian wiki**：`wiki.ts` parse/range/candidate/display；`wikiResolver.ts` stat 候选 → Host `fs/find-wiki-file` 有界 BFS（3000 目录/60000 项/深度 12，跳过隐藏与工具目录）。Host `WorkbenchFiles.findWikiFile` / `WorkbenchHost` route / `api.findWikiFile`。`engine.ts` inline rule、`wikiLinkMarkup`、heading id slug（重复加 `-2`）、Mermaid fence placeholders。`assets.ts` hydrate 图片、wikilink click、文件卡、嵌入笔记递归（最多3层+chain防循环）、Mermaid。`markdownLivePreview.ts` 非活动双链/嵌入用 `WikiLinkWidget`/`WikiEmbedWidget`；进入选区显示原文；避免与 math/code ranges 冲突。普通 Markdown 链接也带 fragment；`#heading` 返回 anchor。
6. **链接打开策略**：`workbenchReducer` action `openLinkedFile`：同 page 已存在同 kind+filePath 的窗口就聚焦，否则 `splitPaneNode(source, direction, ratio 0.42)` 新建窗口（源窗口宽≥高×0.9→左右，否则上下）；不覆盖无关 editor。`EditorPane.openLinkedPath` 先 `statPath`；目录建 files 窗口；图片/文档/文本派发；未知扩展尝试 `readFile`，失败用 `openWithDefault`。`headings.ts`+`navigation.ts`（pending 4s + `aws:reveal-heading` CustomEvent）让 `CodeEditor`/`MarkdownView` 滚动到标题；`EditorPane` 在 docPath 变化清 headingReveal 避免跨文件误跳。
7. **Mermaid**：依赖 **13.0.0**（移除旧 KaTeX 传递依赖；`npm audit --omit=dev` 0）。Host `readMermaidAsset` 读 `dirname(require.resolve('mermaid/package.json'))/dist/mermaid.min.js`，`host/index.ts` 只精确匹配 `mermaid/mermaid.min.js`；`api` 路径 `/agent-work-studio/assets/mermaid/mermaid.min.js?v=13.0.0`。客户端 `markdown/mermaid.ts` 懒加载 script（全局 `globalThis.mermaid`），`initialize({startOnLoad:false,securityLevel:'strict',theme:dark?'dark':'default',htmlLabels:false,suppressErrorRendering:true,fontFamily})`，全局串行 `queue`，AbortSignal + `isConnected` 检 stale；错误块内显示文本，不抛 DOM 注入。升级 Mermaid 时要更新 URL 版本。`RenderedMarkdownBlock`/`MarkdownView` 的 hydrate 自动触发 Mermaid；活动编辑围栏回原文。
8. **Ctrl+滚轮缩放**：仅 `ImagePane`/`PdfViewer`/`SpreadsheetViewer` 对内容容器加 `{passive:false}` wheel 监听；只 `event.ctrlKey`、`preventDefault/stopPropagation`；`factor=pow(1.002,-deltaY)`；缩放范围：PDF 0.2–6、图片 0.05–8、表格 0.5–3。每个 window 监听 `keydown` Ctrl+0（仅 hover 或容器包含 activeElement）。`viewer-zoom-hud` 显示 1.1s。PDF/Image 按指针 local coordinate 维护滚动锚点；Spreadsheet 使用 `--aws-sheet-zoom` 同时缩字号/padding/min/max 宽度/thead 高/行号列宽。**不要**把这些监听加到 CodeEditor/EditorPane/TerminalPane（`tests/viewContracts.test.ts` 锁住）。
9. **终端**：`TERMINAL_FONT_FAMILY` 与 `TERMINAL_FONT_SIZE` 导出于 `TerminalPane.tsx`；默认优先 `JetBrainsMono Nerd Font Mono`、`JetBrainsMonoNL Nerd Font Mono`，再 JetBrains Mono/Sarasa Mono SC/SFMono/Apple Symbols/Apple Color Emoji/Consolas/monospace。打开后 `document.fonts.ready` 切 options.fontFamily 两次触发 ghostty-web 重测，scheduleFit。DOM `.terminal-scrollbar` 由 `updateScrollbar` 读 `getScrollbackLength/getViewportY/rows`；**先 `scrollTrack.hidden=false` 再读 `clientHeight`**（否则早期 return 永不显示）；120ms interval + onScroll + ResizeObserver；支持 thumb pointer drag、轨道点击居中、键盘。ghostty-web 的 `onRender` 事件实际从不发射，不要只依赖它。不替换内置 wheel 滚动。
10. **测试**：`tests/wikiMermaid.test.ts`（15 项）与 `tests/viewContracts.test.ts`（2 项）新增；`markdown/livePreview/workbench/host/documents/styles` 更新。总计 **14 文件 130/130**。Mermaid 资产测试用 `mermaid:cdnCopy` 字符串而不是 `globalThis["mermaid"]`（Mermaid 13 bundle 结尾写法不同）。
11. **依赖**：新增 `mermaid@^13.0.0`（本地 cache `.npm-cache` 安装，node_modules/mermaid 2.7MB dist）。原 `mathjax-full@^3.2.2`、`pdfjs-dist@^5.4.624`、`read-excel-file@^9.3.29` 保留。版本 package/lock 0.8.0。

## 不能弄坏的约束（沿用 0.7.0）

- **文档唯一数据源**：保存/撤销/模式切换处理原始 Markdown/CSV 文本；实时预览只是 decorations，数学/wiki/Mermaid 只读渲染不写 HTML 回文档。CSV/TSV 仍是 documents；document 只读窗口永不创建 documents。
- **Selection 与 math tooltip**：`activeMath` 只在 selection 相交 math range 时出现；`showTooltip` above true、非 focusable；点公式落到 `editPos`（`contentFrom+leadingWhitespace`）不是 `$` 边界；`moveLine` 的 inactiveBlocks 只修正几何跳跃。不要破坏。
- **CM DOM/React**：md 渲染 widget `white-space:normal`、block flow-root；PDF canvas 由 React ref 管理（不要 host.replaceChildren(canvas)）；`.cm-line` 的 style 不要手动写，用 CM line decoration。
- **设置**：全局 `editorSettings` 11–28px、1.25–2.4 行高、Tab 2–8、字体枚举；非法拒绝保存；改设置不写文档/dirty。Markdown 模式按窗口。本轮 zoom 不改 editorSettings。
- **安全**：Markdown raw HTML 禁用、MathJax SafeHandler/URL none/排除 require-autoload-html；Mermaid strict/禁 htmlLabels/禁网络；Host owner gate、PDF/Mermaid 资产白名单（不接受用户路径）、wiki 搜索有限额；默认应用 argv 无 shell。不要引入外部 CDN。
- **schema**：`SCHEMA_VERSION=9`；schema 1–8 迁移不丢 pages/apps/documents/editorSettings；新增状态必须同时在 Host validator 与 Client reducer/迁移验证；改 Host 必须重建并 reload Host。旧 `expandedPaneId/focusedPaneId/terminalCwds` 仅运行时。
- **浏览器安全（0.11.0）**：浏览器由 Host 私有 `RemoteBrowserManager` 启动独立无头 Edge，专用 `browser/profile` 与日常 Edge 账号不相通；只有 Host 读 CDP、主密钥/密文和填充的页面脚本，`BrowserSurface` 只处理帧/base64/输入事件，`BrowserPane` 只拿密码 metadata/token。保持 `--remote-debugging-address=127.0.0.1`+随机 loopback 端口（不要暴露到 LAN），不要默认 `--no-sandbox`（`AWS_BROWSER_NO_SANDBOX=1` 仅测试），不要读取或导入日常 Edge profile/Cookies/Login Data；外链 handoff 仍校验 http(s) 且无 shell argv。填充/保存必须显式，main frame 精确 origin，不自动提交；Cookie 管理要遮罩值，历史/密码/Cookie 不进 DSH Session/模型上下文或状态文件。
- **DSH reload 流程**：`plugin_manager set_plugin target include:agent-work-studio enabled:false` 等 4–5 秒，再 enabled:true 等 5 秒。若页面仍用旧 client，可用 DevTools（Cmd+Opt+I）聚焦 console 后 Cmd+R 强制 reload 页面；reload 后 DSH 前端可能短暂报 405/404 然后恢复。验证后要在 plugin disable 期间恢复 state（此沙盒写 home 状态需要 `danger-full-access` 或经 DSH UI）。
- **Mermaid/主题**：Mermaid 13 的 `initialize` 配置传 `theme:'dark'|'default'`（目前按 body data-ds-dark-theme 初始化；主题变更后不会重渲已有图）。图 SVG 需 `max-width:100%`；`.md-mermaid-source` 默认隐藏，`.is-error` 显示，错误消息用 textContent。
- **终端生命周期**：Host 管理 PTY；切模式/面板卸载/拖动不杀；关闭最后一个终端窗口/删工作区/停插件/DSH 退出才释放；终端 effect 重跑必须清 interval/observer/subscription，host.replaceChildren()。字体栈依赖本机安装，非 macOS 未测，Kitty/Sixel 未实现。

## 文件地图（0.8.0 新增）

- `src/shared/types.ts`（SCHEMA7、PaneUiState、Markdown/Document 类型）；`src/shared/validateState.ts`（schema 1–7 迁移、paneUi 校验）；`src/client/ui/state/workbench.ts`（updatePaneUi/openLinkedFile、清理逻辑）。
- `src/client/markdown/wiki.ts` / `wikiResolver.ts` / `headings.ts` / `navigation.ts` / `mermaid.ts`；`assets.ts`（hydrate wiki/embed/Mermaid）、`engine.ts`（wiki token、heading id、Mermaid fence、fragment 解析）。
- `src/client/ui/panes/markdownLivePreview.ts`（MathHeightGuard、Wiki widgets）、`EditorPane.tsx`（openLinkedPath/headingReveal/editor UI state）、`CodeEditor.tsx`（selection/scroll 恢复+回写、reveal）、`FilesPane.tsx`（cache/persist）、`DocumentPane.tsx`、`ImagePane.tsx`、`PdfViewer.tsx`、`SpreadsheetViewer.tsx`、`TerminalPane.tsx`、`styles.css`。
- `src/host/files.ts`（findWikiFile）、`documents.ts`（readMermaidAsset）、`workbenchHost.ts`、`index.ts`（fs/find-wiki-file、mermaid asset route）、`client/api.ts`。
- tests：`tests/wikiMermaid.test.ts`、`tests/viewContracts.test.ts`，更新既有 6 个测试文件。

### 0.9.0 新增/改动

- `src/client/sidebarRightBridge.ts`：`installSidebarRightBridge`、地址解析、资源/终端路由、DSH fallback、terminal tab retain 包装与 `webTerminals.watch`。
- `src/client/ui/panes/DshTerminalPane.tsx`：DSH `TerminalView` 的 Ghostty 渲染/输入界面；`TerminalPane.tsx` 仅导出 `getGhostty`。
- `src/client/ui/components/PdfViewer.tsx`：rAF 预览比例/锚定 + 双 canvas + 可见性缓存；`styles.css` 的 `.pdf-page` CSS 变量尺寸、absolute canvas crossfade 状态。
- `src/client/ui/panes/markdownLivePreview.ts`：Blockquote 递归 QuoteMark。`src/client/workbenchController.ts`：sidebarBridge 适配、source/anchor、native fallback、session list 重试、commit 清理 dsh-terminal。
- `src/client/ui/state/workbench.ts`/`windowPresentation.ts`/`PaneView.tsx`/`src/shared/types.ts`/`validateState.ts`：dsh-terminal app、Session 父路由、schema 8 校验/迁移/标题。
- tests：新增 `tests/sidebarBridge.test.ts`；扩大 `workbench/livePreview/viewContracts/controller/host`；当前 **15 文件 142/142**。

### 0.10.0 新增/改动

- `src/client/ui/panes/BrowserPane.tsx`：DSH guest lease 浏览器窗口、导航/地址表单/错误/重试/Edge handoff；`src/shared/browserAddress.ts`：规范化与 URL 安全策略；`src/host/openUrl.ts`：校验 URL 后无 shell 启动默认浏览器/Edge。
- `src/shared/types.ts`/`validateState.ts`：schema 9、browser app/browserUrl、迁移；`src/client/ui/state/workbench.ts`/`windowPresentation.ts`/`PaneView.tsx`/`NewWindowDialog.tsx`/`styles.css`：browser reducer/标题/图标/新建入口/样式；`sidebarRightBridge.ts`：browser kind；`src/host/workbenchHost.ts`/`src/client/api.ts`：`browser/open-external` route。
- tests：新增 `tests/browser.test.ts`；`sidebarBridge.test.ts`、`viewContracts.test.ts` 及 schema 9 预期更新；当前 **16 文件 153/153**。

## 验证 / 重现

```sh
npm run typecheck
npm test
npm run build
npx tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.json
npx tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.host.json
git diff --check
npm audit --omit=dev --cache .npm-cache
npm pack --dry-run --cache .npm-cache
```

0.10.0 实机验证读取当刻 state 并备份到 `/tmp/aws-state-before-0.10.0-*.json`；新建「工作区 4」和本地 `127.0.0.1:8765` 临时 fixture，验证 example.com/本地页/JS/同标签/后退前进/非法协议拒绝/target=_blank/整页 reload 恢复。结束时先停插件，写回 schema 8 备份（需要 danger-full-access），刷新清旧 Client、启用插件、再刷新让新 Host 迁到 schema 9；逐字段确认除 schemaVersion 外与备份相同，无测试页。fixture/备份/临时 server/DevTools 已清理。

## 未闭环 / 下一步

- **浏览器**：未真实点击「在 Edge 打开」或启动 Edge（CUA 对 Edge 的应用访问审批超时，未授权）；只覆盖了 host 校验/命令/spawn 失败单测。没有 Windows/Linux/DSH Web 验证，也没有系统权限/下载拒绝、扩展、多标签管理、历史 UI、文本搜索、打印、agent 浏览器自动化或密码管理器；Cookie 是 DSH 主进程内按 cwd 共享的分区，不跨 DSH 进程；重挂载/重启后始于保存的 `browserUrl`，历史/表单不恢复。若继续，优先做无需读取密码的安全跨应用方案（如官方授权/显式 URL 交接），不要解密 Keychain/profile。
- **浏览器实测边界**：example.com、本地 127.0.0.1 页面、target=_blank、非法 `file:`、整页 reload 恢复已验证；页面崩溃/acquire 失败/权限下载拒绝等错误分支未逐一人为触发。
- 公式守卫仅单行高公式实机验证；多行/长公式/IME/选区/滚动锚定需继续测。双链是子集（图片+Markdown嵌套，PDF/Office 是卡片；无 `![[Note#Heading]]` 截段、块引用、Callout/frontmatter/库级索引）。Mermaid 仅围栏 strict 模式，无 click 交互/主题热切换。
- Ctrl+滚轮无法用 CUA 原生注入带修饰键滚轮：XLSX 用 DevTools 合成 WheelEvent 验证，PDF/图片仅测工具栏、Ctrl+0、HUD、持久化和代码契约；需要真实触控板/物理鼠标复核。窗口 effect 每次渲染重装监听器可优化。
- 终端字体/emoji 取决于安装字体；非 macOS/Ghostty 原生 GUI/图像协议不支持；无终端字体设置 UI。实时保存频率/大文档/长 wiki 搜索性能未量化；Mermaid 全局串行渲染可能阻塞。
- 文档中旧 0.7.0 的 `bundle 5.48MB` 等数字为历史；当前见 STATUS。用户源文件没有被本轮测试修改。
