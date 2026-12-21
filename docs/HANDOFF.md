# Handoff — DSH 平铺式工作台 0.17.0

更新：2026-12-21。先读 [STATUS.md](STATUS.md) 与 [ARCHITECTURE.md](ARCHITECTURE.md)，目标和边界见 [PROJECT_GOAL.md](PROJECT_GOAL.md)、[README.md](../README.md)。当前实现以 **0.17.0** 的 Session 焦点→DSH mainView 镜像与工作区标题状态聚合、**0.16.0** 的本地 HTML 预览/默认浏览器交接、**0.15.1** 的窗口交互修复、**0.15.0** 的订阅隔离/帧合并/轻量动画、**0.14.0** 的自适应网格/空白尾区/固定弹窗、**0.13.0** 的原位收起与 Session 选择器、0.12.0 的浏览器数据/填充、0.11.1 的原生 WebView 恢复和 STATUS 为准；0.9.0 及更早细节保留为历史。

## 当前状态

- 包 `@local/agent-work-studio`，版本 **0.17.0**，纯 DSH Host + Client 插件；最终构建已重新载入运行中的 DSH。自动测试 **21 文件 211/211**。
- 0.17.0 新增工作台焦点同步与工作区状态提示：仅活动页中可见、未收起、未被全屏窗格遮挡的聚焦 Session 窗口镜像到 DSH `mainView`（`uiWorkspace.openSession`）；焦点移到非 Session 窗格/切页/收起时释放（feature-detected `uiWorkspace.clearMain`，之后恢复 `PANEL_KEY`）；退出/卸载恢复最近合法原生选择。每工作区标题用 DSH `useSessionStatus`/`useSessions` 聚合打开的 Session 窗口：warning 待处理 > ongoing 运行（含子代理）> error 未读失败 > done 未读成功；颜色/几何/动画与 DSH `StateDot` 对齐。schema 仍 **10**，无新持久字段。
- 0.16.0 新增本机 HTML 只读预览：文件树单击 `.html/.htm` 默认进入工作台 `browser` 预览窗（`app.htmlPath`+`directory`，不建 document）；预览工具栏/文件右键可显式「编辑源码」；编辑器 dirty 时「保存并预览」先写盘、失败不预览。Host `HtmlPreviewServer` 随机 loopback 端口/capability/目录 rootId，只 GET/HEAD、仅 HTML 所在目录非隐藏常规文件、拒绝隐藏/逃逸/穿越/大文件，no-store/nosniff/no-referrer；预览仍走 DSH guest。工具栏「用默认浏览器打开」普通浏览器交校验 URL，预览经 `html-preview/open-external` 映射当前预览 URL 到真实 HTML/外部 URL；旧 Edge 专属 UI 移除。schema **10**；旧 1–9 兼容。
- 0.15.1 修复：收起窗口的焦点环仅覆盖 36px 标题栏；全屏定位从 `.pane-slot` 移到 `.pane-frame`，恢复相对 `.page-surface` 覆盖整个工作区；新建窗口左侧说明文字正常换行，中心格改为「自适应」单选并按非 focus `chooseInsertionSlot` 分配；Session 工作区分组默认折叠、点击展开，搜索时自动展开。真实验证见 STATUS 0.15.1；界面操作均已恢复，未改用户布局/文档。
- 0.15.0 把工作台 context 改为稳定动作 + `useWorkbenchState(selector)`；所有重叶子窗格 memo，DSH sessions/workspace/theme 只在具体消费者处窄订阅。面板不再因流式 token 用量/更新时间或无关焦点/保存字段重渲染整个会话树。收起/全屏几何与焦点 chrome 改内联样式/独立焦点环，隐藏内容立即跳过布局/绘制；BlankTail 改 CSS 容器查询无强制布局；拖动 rAF 合并，关闭立即提交，仅持久字段更改才保存。补回焦点/尾区/内容/标题栏位移轻量动画，不恢复整窗网格/FLIP 过渡。
- 临时性能探针 `perfProbe.ts`、collector、状态备份和注入样式均已清理；不要提交 `__awsPerf` 或 `data-chat-flow` CSS。真实测量、波动范围和剩余帧级延迟见 STATUS 0.15.0；最终动画构建未重新逐帧量化。验证中用户自行切换工作区/关闭了一个右侧窗格，未回改用户操作。
- 0.14.0 把分割布局改成显式 Grid，修复单子项收起时 `flex-grow` 导致只填一半的留白；只有一列没有任何展开窗口时才产生真正空白尾区，可单击创建或拖动窗口填入。新建窗口弹窗外框固定 790×680（受视口夹取），内部滚动/留白。schema 仍 9。
- 0.13.0 新增原位收起（`collapsedPaneIds` 仅运行时，schema 仍 9；不卸载内容、标题栏保留）与按 DSH 工作区分组的 Session 选择器（隐藏 subagent/side/已归档/空白，工作区可展开折叠）。真实 DSH 已验证收起/恢复与选择器组计数和折叠；详情见 STATUS 的 0.13.0。
- **浏览器路线不再回退到 0.11.0 远程画面**：`RemoteBrowserManager`、canvas `BrowserSurface`、远程帧流/CDP/输入桥和远程 `browser/*` 路由均已删除。0.11.1 恢复了 DSH guest lease/原生 WebView；0.12.0 只在该原生 WebView 上增加历史、密码库和显式填入。0.12.0 新建的 `BrowserDataDialog.tsx` 是历史/密码 UI，不是已删除的 0.11.0 canvas 组件。
- 用户磁盘 state 已是 **schema 10**（0.16.0 由 Host 从 schema 9 迁来）；0.17.0 验证时保持 4 工作区、10 apps、2 documents 和当前调研活动页，逐字段与重载前备份一致，未保留临时工作区/窗口/fixture 或改写用户文档。不要用旧 schema 9 备份回写。`browser/history.json` 与 0.11.0 同格式，会复用其已有历史；`browser/profile` 是 0.11.0 遗留的独立 Edge profile，**当前不读取/不写**，不应当作 Cookie 或登录状态来使用。`browser/credentials.gcm.json` 为 0.12.0 自有密码库格式（空库也可能有该加密文件）。
- 0.12.0 真实 DSH 验证：在空白「工作区 4」打开本地登录 fixture，历史新增/搜索/删除、密码新增/显示隐藏/填入/删除均走真实 UI；页面脚本确认输入事件后为 5/17 字符且未提交。测试后已清掉 fixture 记录并恢复用户工作区。详见 STATUS 的 0.12.0 验证；不要保留测试账号。
- 原 0.10.0 真实验证（macOS 0.3.0-rc.4）：新窗口浏览器加载 example.com；本地页 JS 点击、同标签链接、后退/前进、非法 `file:` 拒绝；`target=_blank` 经 DSH bridge 新开第二个浏览器窗口；整页 reload 后两个窗口按保存 URL 恢复并重新加载。详见 STATUS。
- **Edge 边界**：没有读取/解密 Edge 账号、Cookie 或密码，也没有读取 Edge 的 Keychain 条目。`0.12.0` 的密码库主密钥是单独的工作台 Keychain 条目；别把 Edge profile/Login Data/Edge Keychain 接入插件。CUA 对 Edge 的窗口访问审批超时，未实机点击「在 Edge 打开」或启动 `open -a Microsoft Edge`；只覆盖 Host 校验、无 shell 命令构造/spawn 失败的单测。
- 本机已安装 `/Applications/LibreOffice.app`（26.8.3.1，Homebrew cask）。DOCX/PPTX 只读预览依赖它；不是 npm 依赖。macOS Fontconfig 配置必须保留，否则 DOCX/PPTX 中文为空白。

## 0.17.0 Session 焦点同步与工作区状态提示

1. **不要另造状态源。** 标题提示的归属、优先级、子代理计数全部在 `src/client/ui/state/sessionStatus.ts`；`WorkspaceSessionStatusIndicator` 以 `dsh.useSessionStatus` / `dsh.useSessions` 订阅 DSH 根级状态（`WorkbenchPanel` 只传 hook 引用）。不要轮询、加 Host 路由、写 `WorkbenchState`、schema 或 `mark()`。`sessionIdsForPage` 只看真实 `kind==='session'` app，排除 `dsh-terminal`；状态优先级必须保留 warning > ongoing > unread(error 优先于 done) 与空闲不显示。
2. **视觉跟 DSH tokens。** warning=`--dsw-alias-state-warn-primary`（待批准/计划确认/提问），done=`--dsw-alias-state-success-primary`（未读成功），error=`--dsw-alias-state-error-primary`（未读失败），ongoing 转圈=`--dsw-alias-label-tertiary`。`SessionStateDot`/`.session-state-*` CSS 镜像 DSH `StateDot`：实心点 10px 槽/6px 核心，转圈 14px、1.5s 旋转+呼吸弧，保留 forced-colors 与 reduced-motion。不要把警告改成自定义深色或写死 hex；Camel/cognac 主题下 success token 可能看起来较深/橄榄，不代表可换成 idle 色。
3. **DSH 已读机制与镜像。** DSH `ui-session-status` 只确认“可见且聚焦的主视图”所保留的 `mainView` Session；工作台自带 `focusedPaneId` 不会自动改变它。`WorkbenchController.focusedSessionTarget` 只接受 `modeEnabled`、活动页 layout 中、当前 `focusedPaneId`、未在 `collapsedPaneIds`、未被另一 `expandedPaneId` 遮住的 Session app；子代理用精确 `{parentSessionId,childSessionId,mode}`。`syncViewedSession` 通过 `scheduleViewedSessionSync` 微任务合并：有目标时 `uiWorkspace.openSession(target)`，无目标且当前有 mainView 时 `uiWorkspace.clearMain()`，两次都要 `ctx.layout.selectPanel(PANEL_KEY)` 留在工作台。不要用 `sessionStatus.mark()`、自写已读/未读、让后台页/非 Session 窗格继续视为查看，或把 `focusedPaneId` 改成持久字段。
4. **关键实现依赖与边界。** `uiWorkspace.openSession` 是公开 Client 服务方法；`clearMain` 在 DSH `0.3.0-rc.4` 的 `dsh-client-ui-workspace/lib/client.js` 保留名称、存在于实例但不在公开类型声明中，所以用 `typeof uiWorkspace?.clearMain === 'function'` 检测并只警告一次，不要将未检测的直接调用当长期稳定 SDK。升级 DSH 后重读 `dsh-client-ui-workspace`、`ui-session-status` 的 `acknowledge.ts/status.ts` 并实机复验。`lastViewedSession` 只在退出模式（若 main 已清）或 dispose 恢复原生真实选择，已存在 main 时不要重复 `openSession`。DSH 仍按整页 visibility/focus、binding openState 和已加载完成轮次确认；我们只纠正窗格焦点归属。状态表在宿主内存，DSH Host/状态插件重启会按原规则重置未读。
5. **测试与真实验证。** `tests/sessionStatus.test.ts` 5 项纯派生；`tests/sessionStatusContracts.test.ts` 3 项 source/tokens/hook/mirror 契约；`tests/controller.test.ts` 真实类 + 动态模拟 DSH 列表新增 3 项并扩展现有 fixture（`openSession/clearMain` 会改 `retainedBy.mainView`）。**21 文件 211/211**，typecheck、双 strict、build（Client 5,629.26 kB/gzip 1,780.52 kB，仅既有 PDF.js warning）、audit(0)、diff、pack(33 files/约1.9MB) 通过。真实 DSH 重载最终构建后放大截图核对：示例工作区 A 未读成功点、活动调研运行中转圈、工作区4空闲无点，与 DSH 侧栏 AX/视觉一致；点击运行中 Session 窗格聚焦后界面正常。没有在真实 UI 人为制造新完成/待批准事件，也没清除用户未读提醒；新增焦点确认/失焦停止/错误/warning 的时序由自动测试覆盖。验证用截图/备份已清理，磁盘工作台 state 与验证前备份逐字段相同。

## 0.16.0 本地 HTML 预览

1. **状态与路由**：`AppInstance` 增 `htmlPath?`（仅 `browser`，与 `browserUrl` 互斥，必配绝对 `directory`），`NewWindowSpec` browser 分支增 `{htmlPath?,directory?}`；`SCHEMA_VERSION=10`、`LEGACY_SCHEMA_VERSIONS=[1..9]`。`migratePersistedState` 7/8/9 只升版本后过当前 validator，6/4/5/1–3 原链补齐；`appSpecIsWellFormed` 检查 HTML 扩展/绝对路径/不能带 url；`setBrowserUrl` 对 preview app 恒返回原 state。`appDirectory`/标题返回父目录与 `HTML 预览 · 文件名`。`openFileSmart`/`openLinkedFile` 的 HTML 分支进 `openHtmlPreviewInPage`（同工作区同路径复用+展开焦点，否则分屏）；`openFileSource`/`openEditableSourceInPage` 是显式源码路径，建 editor+document 但绝不打开预览。`FilesPane` 单击 HTML 走 preview，右键 HTML 行专用菜单「浏览器预览/编辑源码」；`NewWindowDialog` 文件模式 `localFileKind==='html'` 建 browser preview spec。不要恢复 HTML 经 `readFile` 进 editor 的默认分流。
2. **Host 服务必须保持的边界**：`src/host/htmlPreview.ts` 每实例随机 token（24 bytes base64url）和每真实父目录随机 rootId（12 bytes hex）；只监听 `127.0.0.1` 的 port 0，URL 不含用户绝对路径；根不是 workspace/glob 或 home，而是 HTML 的 realpath 父目录。解析时拒绝 `.`/`..`/隐藏段/斜杠反斜杠 NUL、realpath 逃出根/隐藏目标；不列目录，仅 index.html/.htm；只 GET/HEAD，POST 等 405；≤64 MB；no-store/nosniff/no-referrer；Range 单区间 206/416；`dispose` 关闭连接/服务。不要改成服务静态目录根、开放 `file:`、加 POST/写接口或把 token 落盘。预览页面脚本可 GET 该目录内非隐藏文件，这是明确边界；不得声称它能安全运行不可信 HTML。
3. **Host/Client 交接**：`WorkbenchHost` 增 `html-preview/open`、`html-preview/open-external`、`html-preview/resolve`，dispose 调 `htmlPreview.dispose()`；`WorkbenchApi` 对应 `htmlPreviewUrl/openHtmlPreviewExternal/resolveHtmlPreviewUrl`。`BrowserPane` 预览模式 `previewPath=app.htmlPath`：挂载/刷新 tick 时向 Host 取 fresh URL；`observeUrl` 在预览不 `setBrowserUrl`，`reportHistoryVisit` 直接 return；不渲染地址栏/历史/密码；URL 只存在运行时。同标签导航保留在 webview；工具栏刷新有 URL 且无错误时只 `reload()` 当前页，错误/空 URL 才 bump tick 取根；`requestHtmlPreviewRefresh` 的 tick 总是重新取根。`onOpenRequested` 预览中先 `resolveHtmlPreviewUrl`：路径是 HTML 则建新 `browser {htmlPath,directory}`，非预览外部 URL 建普通 `browser {url}`，**非 HTML 本地文件忽略，不交默认应用/外部启动器**；普通浏览器模式原逻辑不变。不要遗漏取消/清理 lease 或把请求转交外部 app 当默认。
4. **保存并预览**：`WorkbenchController.flushDirtyDocument` 只写 `ready` 且 dirty 的快照，成功派发 `docSaved`，失败抛错让状态保持 dirty；文件树/编辑器本地链接/Session bridge/NewWindowDialog 进入 HTML 预览前调用。`EditorPane.save` 返回 boolean；HTML `openPreview` 在 dirty 时 await 保存成功，再 `requestHtmlPreviewRefresh` + `openFileSmart`；按钮按 dirty 切「保存并预览/浏览器预览」，HTML 在编辑器不显示 `DefaultAppButton`。要保留这个顺序，不要先改预览再保存或吞掉写失败。`sidebarRightBridge` HTML 分支不能落回原 readFile→editor 路径。
5. **默认浏览器 UI**：`BrowserPane` 普通与预览工具栏均用 `data-testid="browser-open-default"` 的「用默认浏览器打开」；普通调用 `openBrowserUrl(url,'default')`，预览调用 `openHtmlPreviewExternal({path,url})`。Host `html-preview/open-external` 优先 `resolveFileUrl(requestedUrl)` 得到当前预览真实 HTML 并用 `documents.openWithDefault`；若 URL 非本预览服务且为安全 HTTP(S)，用注入的 `openUrl(...,'default')`；预览 URL 解析失败才回退 `path`（也须 HTML）。旧 `edge` target 仍在 `openUrl.ts` 兼容但不从 UI 调用。不要读取外部浏览器 profile/Cookie/密码，不要加 shell。
6. **测试与真实验证**：`tests/htmlPreview.test.ts` 10 项、`tests/controller.test.ts` flush、`tests/sidebarBridge.test.ts` HTML 资源、`tests/fileKinds`/`viewContracts` 更新。**19 文件 200/200**，typecheck、Client+Host strict、build、audit(0)、diff 通过；最终 Client 5,619.76 kB gzip 1,778.96 kB。真实 DSH 0.3.0-rc.4 中验证了工作台预览（CSS/SVG/JS/counter 0→1）、同标签 About/刷新/后退、target=_blank 第二个预览、预览工具栏编辑源码→dirty「保存并预览」→保存后即时刷新、文件右键双入口；未点击会真正启动外部默认浏览器的按钮（由 Host 测试覆盖）。验证用临时工作区 5/文件根/fixture 已清理，当前活动 示例工作区 A；完整步骤/状态差异/未验证项见 STATUS 0.16.0。**schema 10 已真实迁移**，不要回到 schema 9 旧数据。

## 0.15.1 窗口交互修复

1. **`.pane-frame` 必须保留 `position: relative`** 作为 `.pane-focus-ring` 的包含块；全屏样式（`position:absolute; inset:0; zIndex:30; width:auto; height:auto`）必须在 **`.pane-frame` 的 `frameStyle`** 上，不能放回 `.pane-slot`。否则在有网格轨道的布局中只铺满原单元，全屏失效。收起时焦点环内联 `inset:'0 0 auto 0'; height:36`，不要恢复全高否则会框住下方尾区。
2. **弹窗位置中心**：`PlacementDirection = InsertionZone | 'auto'`；「自适应」是真正的 radio button，选择后 `createWindow` 不携带 `placement`（native window 传 `undefined`），reducer 的 `!placement` 分支才调用自动布局 `layoutAcceptingNewPane/chooseInsertionSlot`。空工作区/空白尾区仍覆盖显式四向。中心已禁止渲染 `automaticPaneTitle(...).slice(0,8)`。
3. **弹窗左侧说明**：`.new-window-category-text { flex:1; min-width:0 }`；`strong` 单行省略，`small` 必须 `white-space:normal; overflow-wrap:anywhere` 才能换行。Session 分组状态 `expandedGroups` 初始为空 Set（默认折叠）；搜索输入非空时显式加入全部组 key。旧的 `collapsedGroups` 默认展开逻辑不要恢复，除非用户改要求。
4. **验证**：自动 18 文件 187/187、typecheck、strict、build、diff 通过；真实 DSH 中验证收起独立 README 列的焦点框只包标题栏且尾区正常、文件目录全屏/退出恢复、左侧说明两行、自适应选中及说明更新、Session 三组默认折叠、点击 AgentWorkStudio 展开看到实际会话；弹窗取消、窗口恢复原状，没有写文档或创建/关闭窗口。本轮未重做性能采样或跨平台复验。

## 0.15.0 性能优化与轻量动画

1. **context 形状不可回退。** `WorkbenchContextValue` 不带 `state/sessions/workspaces/theme/closingPaneIds`；新增消费者用 `useWorkbenchState` 取窄切片，不能把整 state重新塞回 context。`WorkbenchUiContext` 只放 renaming。`useWorkbenchState` 需保留 selector/equality ref 与按 `state===` 的缓存；返回新对象会导致 useSyncExternalStore 无限更新，因此选择原语或稳定的对象引用。`SessionWindow` 是自定义 memo 比较器（只比 id/sessionId/parent/mode）并通过 `controller.subscribeSessionReference` 更新引用，不能退回 `controller.getSessionReference` 后无订阅。`SessionConversationView` 仅选 phase primitives，不能恢复 useSession(value=>value)。
2. **paneUi 与编辑器。** EditorPane/FilesPane/ImagePane/PdfViewer/SpreadsheetViewer 从 controller 当前快照读恢复数据而非订阅写回；CodeEditor 的 `lastValueRef/applyingExternalRef` 防止程序性 setValue 再次触发 onChange；选区回写120ms/滚动140ms 合并。若改变这些语义需重新测试窗口重挂载恢复、选区/滚动保存和脏标记。`pickerSessionSignature` 不含 updatedAt/usage；dialog `sessionGroups` useMemo 依赖签名而非 sessions 身份。新增可见字段时同步更新签名函数和测试。
3. **持久化与关闭。** Controller `commit` 的 persistedChanged 字段列表排除 `expandedPaneId/collapsedPaneIds/focusedPaneId/terminalCwds`；新增持久字段必须加入，否则不会保存。`getSessionsSnapshot` 是一次性读取。`requestClosePane` 不等待动画，直接 `ptyKill`（若终端）+ `closePane`；不要在关闭前加回同步布局/延迟。
4. **pane DOM 状态。** `.pane-slot/.pane-frame/.pane-body` 保持静态 className，用 `slotStyle/bodyStyle` inline 设置几何与 `contentVisibility`；焦点是 `.pane-frame` 内条件渲染的绝对兄弟 `.pane-focus-ring`。不要在含 DSH 的祖先增删 `.is-focused/.is-collapsed/.is-expanded` 或接入 `.is-collapse-animating` 类。`.page-surface:not(.is-active)` 与收起/被展开挡住的 body 必须保留 `content-visibility:hidden`（不卸载）。BlankTail 不得改回 `useLayoutEffect/ResizeObserver/getBoundingClientRect`；按钮显示靠 `.pane-blank-tail` 的 `container-type:size` + `@container (max-height:47.99px)`，点击背景守卫 `clientHeight<48`。
5. **动画边界。** 仅小 chrome：focus-ring `aws-focus-in`、blank-tail `aws-tail-in`、pane-body `aws-pane-reveal`；标题栏由 PaneView 在操作前 `rememberHeaderOrigin`，useLayoutEffect 只对 header WAAPI translate。不要恢复对 `.split-node` grid-template-rows 或整个 pane 的 transform/opacity 动画。菜单/弹窗/分组已有动画和 `prefers-reduced-motion` 覆盖保留。
6. **热路径合并。** PageSurface 分隔线 drag 的 pointermove 仅存比例并 rAF `flush`；WorkbenchPanel 窗口 drag 的 pointermove 仅存最后 pointer 并 rAF `publishAt`，pointerup 前 flush 再读 drop。检查 cleanup 必须取消未执行 frame 并保留最终值。
7. **测试与痕迹。** 0.15.0 当时为 18 文件184/184；0.15.1 更新后为 **18 文件187/187**，typecheck、Client+Host strict、build、diff 通过（STATUS 记录完整验收）。真实 DSH 采样：稳定流式工作台组件渲染0次，平均帧6.1ms/p99约6.9；另一活跃会话流式时收起/展开 rAF 约35–62ms；no-op约2–8ms。不要把这些波动数字写成硬性基准。最终动画构建已载入目视正常，未重新做帧级采集，未做 Windows/Linux/DSH Web。用户关掉右侧窗格后的 apps=8 是用户操作结果，勿用旧备份回写。

## 0.14.0 自适应网格、空白尾区与固定弹窗

> 0.15.0 已替换本节的动画、BlankTail 测量与即时关闭：旧 `ResizeObserver`/`is-collapse-animating`/150ms close 仅保留下方历史，不应恢复。

1. **不要再把分割节点改回 flex 分配。** `SplitView` 用 `splitGridTracks(node,collapsed)` 生成 CSS Grid。纵向列若一子项展开、一子项完全收起：收起轨固定 `${fullyCollapsedHeight}px`，唯一展开轨必须是 `minmax(0,1fr)`，不能保留 `minmax(0,0.5fr)`——CSS `fr` 因子总和小于 1 时不会分完剩余空间，这正是 0.13 留半屏空白的根因。两者都展开时保留 `ratio fr`/`(1-ratio)fr`；两者都收起时追加 `minmax(0,1fr)` 尾轨。横向行永远两列按比例加 9px handle、行轨 `minmax(0,1fr)`。不要再用百分比 height 链；`.split-node` 的 `flex:1 1 0;align-self:stretch;height:auto`、`.split-child` 填 Grid area、`.pane-frame` 填满 wrapper。
2. **`pane-frame`、叶子尾区与列尾区。** `PaneView` 结构为 `div.pane-frame > section.pane-slot + optional BlankTail`。`.pane-frame.is-collapsed > .pane-slot` 固定 36px 高，尾区 flex:1。`PageSurface` 的 `LayoutNodeView`/`SplitView` 传 `allowLeafTail`：根与横向行给子项 true，纵向列给直接子项 false；列本身两个子项都完全收起且 allowed 时渲染列级 `BlankTail` 在第二子项后。叶尾区只在独立列（根叶/row child）可见，固定 36px 列轨中的叶子尾区不渲染，避免零高度仍可聚焦。`BlankTail.tsx` 用 ResizeObserver，在高度≥48 才显示可聚焦按钮；整个容器仍带 `data-blank-tail-kind/id` 供拖放命中。
3. **创建与移动。** `probeDropTarget` 对高度>4px 的 `[data-blank-tail-id]` 返回 `blankTail` 和整块预览；pointerup 派发 `movePaneToBlankTail`。Reducer 先 validate target（叶子收起或 split 全收起，且不由包含被拖 pane 的子树作为 split target），移除源，再用 `insertPaneInBlankTail`：目标叶→把该叶包入新 column split(first=旧叶,second=新 pane)；目标 split→包整个旧 split；后项唯一展开自动占满。新窗口 `placement.blankTail` 走同一 helper。移动结果清掉被拖 pane 的 collapsed 标记并 focus；新窗不加入 collapsed。`openNewWindowDialog` 在 focus 为收起窗口时用 `visibleBlankTailForPane` 找 DOM 中真正有高度的尾区并自动进入尾区模式；`NewWindowDialog` 对 `blankTail` 隐藏四向按钮、显示「填入标题栏下方空白」。
4. **固定弹窗。** 仅 `.new-window-dialog` 定高 `min(680px, calc(100vh-48px))`、宽790 clamp；≤760px 定高 min(680,100vh-20)。`.new-window-dialog-body` 为 `grid; flex:1; min-height:0; overflow:hidden`；左右滚动区域各自 `overflow-y:auto; overscroll-behavior:contain; scrollbar-gutter:stable`，`.new-window-settings` overflow hidden；短内容保持空白。不要对整个 `.aws-dialog` 定高影响浏览器数据/文件选择器，也不要在分类切换时读内容高度改弹窗。
5. **验证和边界。** 18 文件181/181、typecheck/strict/build/audit(0)/pack/diff 检查通过。真实 DSH 中验证：收起底部窗口 top frame1287+9+36=1332满高；README独立列收起出叶尾区并新建blank editor填满剩余1287；左列两窗口全收起出列尾区并新建editor位于两条36px标题栏下方占剩余1242；关闭临时editor后布局、标题栏、尾区都恢复；弹窗六类切换AX bounds恒790×680，Session/表单内部滚动、短内容留白；临时debug输出已从最终构建移除。物理指针拖入尾区的端到端手势未人工做，由 `probeDropTarget`/reducer 单测与契约覆盖；跨页尾区移动与嵌套混合收起由单测覆盖。用户期间切换了活动工作区，未回改用户活动；测试只创建并关闭了空白编辑器、没有留下窗口/文档，也没有改持久 schema。

## 0.13.0 原位收起与 Session 分组

> 0.14.0 起，本节第2条的根固定高度/直接用 flex 收起方案已被上面的 Grid + 尾区替代；`collapsedPaneIds`、按钮、Session 分组与清理规则仍有效。

1. **收起语义是纵向卷起，不是底部 dock，也不是全屏。** `PaneView` 新增「收起窗口/展开窗口」按钮与右键项；点击已收起标题栏、按钮或从侧边栏重新选择已打开对象都会展开。普通展开窗口点击标题栏仍是全屏切换；原全屏标签改为「全屏显示窗口/退出全屏」。不要把收起实现为 `closePane`、条件卸载或仅 `display:none` 整个 pane；`.pane-slot` 必须留在原 DOM/原布局叶子，`.pane-body` 保留挂载并加 `inert`/`aria-hidden`，只用高度裁切和禁用交互。
2. **布局与动画。** `collapsedPaneIds` 是 `WorkbenchState` 运行时字段，排除持久化；`toggleCollapsed` 维护它并清理同窗格 expanded、设置 focused；close/deletePage/重新聚焦已有对象清理恢复。`layout.ts` 的 `fullyCollapsedHeight` 返回整棵子树完全收起时的高度（36px/叶，column 相加+9px handle，row 取 max，否则 null）。`PageSurface` 用 `.page-layout-root` 包住根布局并在完全收起时固定 height；`SplitView` 的 column 收起 child 设固定 flex-basis、row 收起 child 保留原 flex-grow 并设固定 height+align-self start。只有 `is-collapse-animating` 暂态启用 CSS 过渡（230ms class/200ms layout/150ms opacity），FLIP 跳过该暂态；`prefers-reduced-motion` 完全关闭。不要改持久化 ratio/layout 来实现收起。
3. **Session 选择器。** `sessionChoices.ts` 是纯投影：按 `useWorkspaces` 的 items 顺序分组，组内 pinned 优先后 updatedAt 降序/id tie-break；隐藏 `origin:'subagent'|'side'`、`blank:true`、`archivedSessionIds`，空组省略，游离会话归「未分组」，无 workspace 快照时全归未分组。`WorkbenchPanel` 通过 `dsh.useWorkspaces` 取值、经 `WorkbenchContext.workspaces` 传给 `NewWindowDialog`；该 hook 是 DSH 全局 StandardProps 适配点，升级 DSH 要复验。分组折叠是弹窗局部 Set；0.13.0 曾默认全展开，**0.15.1 起默认全折叠、点击展开**；搜索会展开匹配组，清空不清展开选择；隐藏 id 不可作为默认值或提交。归档/空白过滤是为对齐侧边栏默认可见性额外加的，用户明确点名的是 subagent/side；若未来用户要求可选归档，应显式扩大范围而不是无意恢复。
4. **验证和痕迹。** 18 文件 174/174、typecheck/strict/build/audit(0)/pack(32 files)/diff 检查通过。真实 DSH 中对 README（row 列内）和「整体设计」（column 底部）分别收起/恢复，确认只留标题栏、下方窗格保持原位、同列上方吸收释放高度、没有卸载或丢内容；选择器分组与组头点击折叠/恢复真实 UI 通过，最终过滤后组计数与侧边栏可见项对齐。未做逐帧动画量化、跨重启人工复验或 Windows/Linux/DSH Web。测试用操作已恢复，未创建/删除窗口，未改写持久 layout。

## 0.12.0 浏览器数据与填充

1. **Host 存储**：`src/host/browserStore.ts` 的 `BrowserProfileStore` 管理 `browser/history.json` 和有界历史（最多 5000 条），以及 `browser/credentials.gcm.json` 的 AES-256-GCM 加密密码库（`0600`、随机 nonce、AAD、原子写）。`src/host/vaultKey.ts` 的 macOS 提供者只在 Keychain 存 32 字节随机的主密钥；其他平台无保护时 fail closed。`WorkbenchHost` 构造 `browserData`，路由覆盖历史 list/visit/title/delete/clear 与密码 list/save/reveal/delete/clear；`browserVaultKeys` 仅测试注入。
2. **历史接入**：`BrowserPane` 只在 `did-navigate` / main-frame 的 `did-navigate-in-page` 上报提交的 URL/标题；`did-start-navigation` 会递增序号并丢掉旧页未完成的记录，避免标题串到上一页。标题变化通过 `browserHistoryTitle` 更新同一次 visit；`visitedAt` 由 Host 生成。`queryHistory` 搜索标题/URL，快速重复在同 URL 1.5 秒内合并。这里记录的是“访问过的页面”，不是 WebView 的后退/前进栈；完整 URL（查询参数）会保存，敏感网址需自行删除。
3. **来源与密码显示**：`src/shared/browserData.ts` 的 `browserCredentialOrigin` 只接受无凭据 HTTPS 的 `URL.origin`，或 `localhost`/`127.0.0.1`/`::1` 的 HTTP 来源作为开发例外。`BrowserDataDialog` 列表只渲染摘要；reveal/edit/fill 都是用户点选后的单独 API。工具栏「历史」「密码」在窄窗仅隐藏文字、不隐藏按钮。
4. **显式填入已实测可用**：`BrowserPane.fillCredential` 先用当前 URL 和保存的精确 origin 初筛，再 `webview.executeJavaScript('location.origin', false)` 向真实顶层页面复核；随后才请求单条 reveal，页面脚本再次核对 `location.origin`，用原生 `HTMLInputElement` value setter 写用户名/密码并派发 `input`/`change`，focus 密码框，不调用 submit/click。真实 DSH 0.3.0-rc.4/Electron 44.11.5 验证成功；失败时只出通用中文提示/可手动显示密码，避免捕获包含密码的 evaluator 错误。该能力不是 `dshDesktop.browser` 的公开 API，升级必须复验。
5. **Cookie/自动提交不在范围**：未实现持久 Cookie、Cookie 查看/删除/导出/注入、持久 profile、后台自动填充、自动提交、Passkey/验证码/跨域 iframe 处理。DSH 临时分区照旧；「自动登录」只能指显式点击后填入，用户自己点网站登录。
6. **测试**：`tests/browserData.test.ts` 8 项覆盖历史、加密落盘、权限、换密钥 fail-closed、Host 路由和 0.11 历史格式复用；`viewContracts.test.ts` 新增显式来源匹配/不自动提交/安全存储契约。当前 **17 文件 163/163**。

## 0.11.1 回退结论

1. 撤回提交 `4931f56` 引入的整套独立 Edge 浏览器：`src/host/remoteBrowser.ts`、`browserStore.ts`、`vaultKey.ts`、`src/client/ui/panes/BrowserSurface.tsx`、`BrowserDataDialog.tsx`、`src/shared/browser.ts`、对应 API/样式/路由/状态和 `tests/remoteBrowser.test.ts` 均已删除。
2. 当时重新启用 `BrowserPane.tsx` 的 DSH guest lease/原生 `<webview>` 实现，URL 策略、schema 9、`browserUrl` 和 Edge URL 交接不变；当时没有历史库、密码库或填充。0.12.0 已在同一原生 WebView 上增加这些数据能力；持久 Cookie 仍不成立。
3. `docs/proposals/browser-data-management.md` 保留为调研/撤回记录，其 0.11.1 附录的“尚未实现”后来由 0.12.0 部分落实；当前事实以 STATUS 的 0.12.0 为准。
4. 构建前清掉旧 `out/`；如果本机插件通过目录 link 加载，重新装载前必须确认旧的 `out/host/remoteBrowser.js` 等已消失。保留浏览器本地数据，不执行删除或迁移。

## 0.10.0 关键实现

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
- **浏览器安全**：只通过 `window.dshDesktop.browser.acquire/release/onOpenRequested`（DSH Desktop 的版本适配 guest lease）创建浏览器 guest；不直接设置 `webviewTag`/Node/partition、不绕过主进程的导航/权限/下载策略，不读取或导入 Edge profile、Cookie、Login Data、Edge 的 Keychain 条目或密码。外链 handoff 仅校验后的 http(s) URL + 无 shell argv。0.12.0 的历史与密码库只由 Workbench Host 落盘；填充只能由可信 UI 中用户点击「填入」发起，当前来源精确匹配 HTTPS（或 localhost）后才 `webview.executeJavaScript`，脚本不 submit/click。`browserUrl` 只恢复最后 URL，不保存历史/表单/Cookie；历史和密码库另存 Host，不进工作区 state/模型上下文。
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

### 0.12.0 新增/改动

- `src/shared/browserData.ts`：历史/密码摘要与精确来源匹配契约；`src/host/browserStore.ts`：JSON 历史与 AES-256-GCM 密码库；`src/host/vaultKey.ts`：macOS Keychain 主密钥提供者。`WorkbenchHost`/`client/api.ts` 增历史与密码路由和客户端 API；状态仍 schema 9，不保存密码或历史条目。
- `BrowserPane.tsx`：历史按钮、密码按钮、导航/标题上报、显式来源检查与 `executeJavaScript` 填充；`BrowserDataDialog.tsx`：历史/密码面板；`styles.css` 增加 `.browser-data-*`、历史/密码列表和窄宽度按钮规则。开始页文案说明 Cookie 仍临时、可用工作台自己的历史与密码。
- tests：新增 `tests/browserData.test.ts` 8 项；`viewContracts.test.ts` 增 2 项；当前 **17 文件 163/163**。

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

- **浏览器**：未真实点击「在 Edge 打开」或启动 Edge（CUA 对 Edge 的应用访问审批超时，未授权）；只覆盖了 host 校验/命令/spawn 失败单测。没有 Windows/Linux/DSH Web 验证，也没有系统权限/下载拒绝、扩展、多标签管理、文本搜索、打印或 agent 浏览器自动化；没有持久 Cookie/Cookie 管理。0.12.0 的历史、密码库与显式填入已真实 UI 验证；不自动提交/不后台自动填充，跨域 iframe、Shadow DOM、自绘登录框、验证码/2FA/Passkey、复杂多步登录和 DSH 升级兼容仍未覆盖。完整退出并重开 DSH Desktop 后的人工复验未做（Host store 重开测试覆盖持久化）；不要解密 Edge Keychain/profile 来扩展登录。
- **浏览器实测边界**：example.com、本地 127.0.0.1 页面、target=_blank、非法 `file:`、整页 reload 恢复已验证；页面崩溃/acquire 失败/权限下载拒绝等错误分支未逐一人为触发。0.12.0 本地 fixture 的临时登录/历史已清理，0.11.0 的旧历史保留。
- 公式守卫仅单行高公式实机验证；多行/长公式/IME/选区/滚动锚定需继续测。双链是子集（图片+Markdown嵌套，PDF/Office 是卡片；无 `![[Note#Heading]]` 截段、块引用、Callout/frontmatter/库级索引）。Mermaid 仅围栏 strict 模式，无 click 交互/主题热切换。
- Ctrl+滚轮无法用 CUA 原生注入带修饰键滚轮：XLSX 用 DevTools 合成 WheelEvent 验证，PDF/图片仅测工具栏、Ctrl+0、HUD、持久化和代码契约；需要真实触控板/物理鼠标复核。窗口 effect 每次渲染重装监听器可优化。
- 终端字体/emoji 取决于安装字体；非 macOS/Ghostty 原生 GUI/图像协议不支持；无终端字体设置 UI。实时保存频率/大文档/长 wiki 搜索性能未量化；Mermaid 全局串行渲染可能阻塞。
- 文档中旧 0.7.0 的 `bundle 5.48MB` 等数字为历史；当前见 STATUS。用户源文件没有被本轮测试修改。
