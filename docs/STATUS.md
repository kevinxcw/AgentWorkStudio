# 状态 — DSH 平铺式工作台

> 更新：2027-01-02。npm 已发布版本 `0.25.3`；当前本地工作树另含未发布的果冻视觉、窗口/工作区动效、全屏顶栏、实时拖动、终端多标签页与进程退出自动关闭（schema 13）及 DSH `0.4.0-rc.2` 兼容修正（待下一版本号），当前运行/隔离验证 DSH `0.4.0-rc.2`（历史验证含 `0.4.0-rc.1`），macOS。只记录实际执行过的验证；设计意图不等于已验证能力。

## 快捷键切换后直接聚焦编辑（未发布，本地工作树）

- **要求与范围**：`Alt+↑↓←→`（`focus.*`）与 `⌘1…9`、`⌘⌥←/→`（`workspace.*`，Windows/Linux 对应 `Ctrl`）在输入框、CodeMirror、本地/DSH 终端与 DSH Session composer 中也要生效（含用户录制的自定义绑定）；切换后直接聚焦目标窗口的主文本输入面，可立即键入。包含编辑器、Markdown 编辑/源码/阅读、本地终端、DSH 终端与 Session；网页、文件目录、图片、只读文档与原生页面不要求支持。保留 0.23.0 的 `+`/`-` 输入保护。
- **快捷键与落焦**：`shared/shortcuts.ts` 新增 `shortcutYieldsToTypingSurface(action)`，仅 `pane.fullscreen`/`pane.collapse` 为 true。`WorkbenchPanel` 全局 keydown 改在 `window` 捕获阶段（仍尊重 `defaultPrevented`、输入法、重复键与对话框/菜单层）；typing surface 只拦 `+`/`-`，其余 `focus.*`/`workspace.*` 先 `preventDefault`+`stopPropagation` 再切换。切换后记录 `focusTicket`，React 提交后先移走旧窗格文本焦点，再 `requestPaneEditFocus(paneId)`。工作区快捷键选中当前工作区时也聚焦其主编辑面；目标页 `focusedPaneId` 为空（重载后运行时焦点记忆清空）时，`preferredShortcutPane` 选该页首个未收起的可编辑窗口，否则首个未收起窗口，并补派发 `focusPane`。`state/paneEditFocus.ts` 保存带 nonce 的共享请求，新的 keydown 或 pointerdown 取消未消费请求；`runtime/usePaneEditFocus.ts` 在组件内尝试聚焦，未就绪时按动画帧重试最多 5 秒，成功即消费。`CodeEditor` 调 `view.focus()`（阅读模式除外）；`TerminalPane`/`DshTerminalPane` 调 `terminal.focus()` 并核对 `host.contains(document.activeElement)`；`SessionWindow` 接收 `paneId`，聚焦 DSH 公共 conversation composer 的 `[data-composer-input]`（只聚焦 DOM，不读取草稿）。Markdown `read` 模式在快捷键切入时先派发 `setMarkdownViewMode: 'edit'` 再等待提交后聚焦；无文本目标的窗口只移动焦点框并让旧编辑面失焦，避免按键误写入旧窗格。
- **自动验证**：`tests/paneEditFocus.test.ts` 8 项覆盖可编辑类型、默认跳过前导文件窗格、保留记忆焦点（含不支持的窗口）、记忆窗口收起回退、无可用窗口回退、无焦点状态、请求 nonce/消费/取消/退订；`tests/shortcuts.test.ts` 增加 1 项锁定只有 `+`/`-` 让位于 typing surface；`tests/viewContracts.test.ts` 增加 1 项锁定捕获阶段、请求/取消以及四个窗格的聚焦接线。全套 **38 文件、377/377 通过**，`npm run typecheck`、Client/Host strict（`--noUnusedLocals --noUnusedParameters`）、`npm run build`、`git diff --check` 通过。schema 未变（13），Host 与依赖未变。
- **隔离真实 UI 验证**：全新 `/tmp/aws-switch-check-1901` 临时 `DSH_HOME` 链接本地工作树，启动 `dsh web 0.4.0-rc.2` + headless Edge 1600×900（独立 userData），用 CDP 发送真实按键事件。实测：在 DSH Session composer 中输入后按 `Alt+→`，焦点框移到编辑器、活动元素为 `.cm-content`，随后输入直接写入 `sample.md` 并使状态变为「未保存更改」；在 CodeMirror 中按 `Alt+←`，Session composer 成为活动元素并可直接继续输入；在 composer/CodeMirror 中按 `⌘1`/`⌘2` 与 `⌘⌥←/→` 均切换工作区并立即聚焦目标编辑器或 composer，随后按键写入；整页重载清空运行时焦点记忆后 `⌘2`/`⌘1` 仍分别落到工作区 2 的编辑器和主页的 Session composer（目标窗口获得焦点框）。Markdown 编辑器切到「阅读」后经 `⌘1`→`⌘2` 返回会自动回到编辑模式并聚焦 `.cm-content`；在 composer 与编辑器中实按 `+`/`-` 作为普通字符写入且不触发展开/收起；切到文件目录时旧 Session composer 失焦，真实按键不会误写入。最终重载冒烟无 `Runtime.exceptionThrown`/console error。隔离临时 profile、服务器、Edge 与截图/夹具随后清理，未触碰本机真实工作台状态或 profile。
- **未验证边界**：隔离沙箱中 Python PTY 桥的 `pty.fork()`/`openpty` 失败（`Operation not permitted`），本地终端窗口虽短暂渲染 xterm 并自动聚焦 `xterm-helper-textarea`，随后因进程退出按既有逻辑自动关窗，无法在稳定运行的本地终端或 DSH 持久终端上实按切换键验证落焦；两者与 CodeEditor 共用 `usePaneEditFocus`，由类型/契约测试覆盖，仍需在可创建 PTY 的真实 DSH Desktop 中补人工冒烟。未在 Windows/Linux 或 DSH Desktop 实机执行物理键盘验证；自定义绑定未在 UI 重新录制，但 typing 判定按动作类型而非具体键位，纯函数测试锁定所有切换动作均不让位。

## 终端多标签页（未发布，本地工作树；schema 13）

- **目标与边界**：按用户要求采用 Windows Terminal 式前端页面模型：一个终端窗口承载多个标签页；标签页可拆出为新终端窗口，多个终端窗口可合并并将页面按序并入；底层 PTY / DSH 持久终端协议不变，`src/host/` 未修改。npm 已发布的 `0.25.3` 不包含本功能。
- **数据模型与迁移**：`AppInstance` 增加 `terminalTabs?: TerminalTab[]` 与 `activeTerminalTabId?: string`；每个 `TerminalTab` 保存稳定 `id`、`kind`（`terminal` / `dsh-terminal`）、可选 `title`、`directory`、`sessionId`、`dshTerminalId`、`dshShellPath`。`terminalTabs` 是页面列表的唯一真相，host app 的 `kind`/`directory`/`sessionId`/`title` 等字段镜像当前活动页，供现有标题、目录和 DSH 焦点逻辑继续使用。schema 12→13：旧终端窗口按 `paneId` 生成单个页，页 `id` 沿用旧 `paneId`，因此已有本地 PTY / DSH 终端绑定保持原键；`src/shared/terminalTabs.ts` 提供页枚举、活动页、标题派生等共享 helper；`src/shared/validateState.ts` 校验页 id 去重、活动页存在及 host 字段镜像一致，旧 schema 路径统一补齐页。
- **Reducer 与交互**：`workbenchReducer` 新增 `newTerminalTab`、`setActiveTerminalTab`、`closeTerminalTab`、`splitTerminalTab`、`moveTerminalTab`、`mergeTerminalWindow`。新建页沿用当前活动页的后端类型：本地终端从当前实时 cwd 启动，DSH 终端继承 Session / shell 路径但不复用旧 `dshTerminalId`；切换页只更新活动页；拆分页放在源窗口右侧并保留页 id；关闭页优先选相邻页，最后一个页关闭即关闭窗口；移动/合并保留每个页对象及顺序，目标活动页在合并时保持原样；跨工作区允许，源工作区变空仍保留空工作区。
- **运行时连续性与清理**：本地 `LocalTerminalRuntime`、xterm 停放表与 `terminalCwds` 改以页 `id` 为键；DSH 桥接的 `view` / `retainTabs` / `close` 改以页 `id` 作为 tabId，`contentId` 仍为 `aws-dsh-terminal:<tabId>`。`TerminalTabBar` 位于 `src/client/ui/components/TerminalTabBar.tsx`；`PaneView` 用 `key={activeTerminalTab.id}` 渲染本地/DSH 终端内容，切换、拆分、合并时依赖相同页 id 复用 live runtime / parked xterm / DSH view。`WorkbenchController.commit` 对比前后状态中的所有终端页，只对从整个新状态消失的页执行 `ptyKill` 或 `closeDshTerminal`（并 `disposePaneRuntimes`）；`WorkbenchPanel` 不再直接按 `paneId` 结束终端。`sidebarRightBridge` 遍历所有终端页（含非活动页）保留 DSH 标签页并在 roster 结束时只发 `closeTerminalTab`。DSH Session 归属检查（`sessionWorkspaceLocation`、`locateDshTerminalTab`、`hasDshTerminalWindow`）同样扫描全部页。
- **进程退出自动关闭**：本地 `LocalTerminalRuntime` 在 `ptyRead` 返回 `exited` 时，记录退出码/状态后发布一次 `LocalTerminalExitEvent`（稳定 `tabId`、`exitCode`、`generation`）；`WorkbenchController.start()` 订阅该事件，每次用 `findTerminalTab` 找到该页当前所在窗口并派发 `closeTerminalTab`，所以非活动标签或移动过的页面也能关闭；`TerminalPane` 在可见且 `status === 'exited'` 时派发同一动作作为组件内兜底。DSH 持久终端由 `sidebarRightBridge.onTerminalRoster` 在 roster 报告 `state === 'exited'` 时，按持久化的 `tab.dshTerminalId` 或 `webTerminals.boundTerminal(sessionId, aws-dsh-terminal:<tabId>)` 找到页面并派发 `closeTerminalTab`；`DshTerminalPane` 在 `info.state === 'exited'` 或 `phase === 'closed'` 时也派发同一动作兜底。关闭复用现有 reducer：非末页选相邻页，最后一个页关闭整个窗口，仍由 controller 的全局页差集负责清理运行时；启动失败/连接错误不会自动关闭。没有新增持久字段，schema 仍为 13。
- **标签栏**：显示活动/非活动页、关闭按钮、`+` 和 `⋯` 操作菜单；重复标题自动附加序号；支持原生拖动排序、拖到其他终端标签栏移动页面、拖出标签栏拆分新窗口（Esc 取消），以及标签右键菜单和 `⋯` 菜单。`TerminalWindowPicker` 提供“移动当前页到其他终端窗口…”与“合并其他终端窗口到此窗口…”；UI 没有强制 DSH 终端/本地终端分窗，混合窗口按活动页决定 `+` 的新页类型。样式新增在 `styles.css` 的 `.terminal-tabbar` / `.terminal-tab*` / `.terminal-window-*` 段。
- **自动验证**：`npm test -- --run` **37 文件、367/367 通过**（`tests/terminalTabs.test.ts` 9 项覆盖页面模型；`terminalRuntime.test.ts` 新增退出事件发布断言；`controller.test.ts` 新增 1 项覆盖非活动本地页退出自动关闭、同窗其他页保留及最后页退出移除窗口，共 18 项；`sidebarBridge.test.ts` 新增 1 项覆盖 DSH roster `exited` 按持久 terminalId/内容绑定关闭，共 10 项，并保留多页保留/绑定各 1 项；`viewContracts.test.ts` 锁定退出派发契约；其余既有测试更新 schema 13 与 `setTerminalCwd.tabId`）；`npm run typecheck`、Client/Host strict（`--noUnusedLocals --noUnusedParameters`）、`npm run build` 通过。`controller` 用 mock 确认拆分/移动/合并不调用 `ptyKill` / `closeDshTerminal`，只有真正从所有窗口消失的页才关闭对应 PTY / DSH 页；`workbench`/`terminalTabs` 测试覆盖 schema 12→13、DSH 多页、合并、拆分、关闭、重排和校验。
- **隔离 UI 实测**：在全新 `/tmp/aws-tabs-check-20270101` 的临时 `DSH_HOME` 中链接本地工作树，`dsh web --host 127.0.0.1 --port <random> --no-open`（DSH `0.4.0-rc.2`）+ headless Edge（1600×900）真实启用工作台。CDP 实测：`+` 新增标签并切换；右键标签菜单在仅一窗口时正确禁用移动/合并；点击“拆分到新窗口”得到两个并排终端窗口且被拆页 id 不变；通过 `⋯` → “合并其他终端窗口到此窗口…”打开选择器、点击另一窗口后页面按序追加且源窗口移除；通过“移动到其他终端窗口…”把活动页移入另一窗口，源窗口保留并重新选相邻页；关闭唯一标签后窗口消失；整页刷新后两窗口/多标签状态仍从 Host 正确恢复。拖动处理用页面内 `DragEvent` 验证了排序、跨窗口移动和拖出拆分；隔离页全程无 `Runtime.exceptionThrown` / console error。所有临时 profile、服务器、浏览器和截图随后清理，未触碰本机 desktop profile。
- **未验证边界**：本轮隔离沙箱自身禁止创建 PTY（直接 `pty.fork()` 返回 `OSError: out of pty devices`），因此浏览器里的真实本地终端进程启动失败，无法在该隔离实例实际观察进程输出在拆分/合并后继续运行；DSH 持久终端页的浏览器实机桥接也未单独触发。这两项由运行时键设计、park/runtime 测试、controller 的 PTY/DSH 生命周期 mock 和契约测试覆盖，仍需在真实 DSH Desktop（可创建 PTY）上补一次人工重载冒烟。新增的“输入 exit 后自动关闭标签/末页关闭窗口”由 `terminalRuntime`、`controller`、`sidebarBridge` 单测与 `viewContracts` 覆盖，未在真实 DSH Desktop 或可创建 PTY 的浏览器实例中手工复现。原生系统拖动手势的浏览器自动化未完整模拟（仅用页面内 DragEvent 校验处理逻辑）；未测 Windows/Linux 或真实 WebView FPS。

## DSH 0.4.0-rc.2 兼容修正（未发布，本地工作树）

- **版本与升级指南**：DSH 实际运行/安装包版本升到 `0.4.0-rc.2`（Cordis `4.3.0`）。`engines.dsh` 仍为 `^0.4.0-rc.1`，SemVer 接受 `0.4.0-rc.2`，current profile 中 `include:agent-work-studio` 为 enabled/active、`bundle` 无 incompatible-version。安装包 `docs/upgrade-guide` 索引没有 `v0.4.0-rc.1` 目录（即 rc.1→rc.2 没有列出的 breaking guide）；`v0.4.0-rc.2` 的 `new-text-file-permissions` 指南描述的是 rc.2 之后新建文本文件默认 `0644`，与本插件 `ctx.fs.writeText` 无关。
- **rc.2 实际兼容问题与修复**：Cordis `4.3.0` 下，插件在微任务/事件回调中通过保存的 traceable/shadow 上下文直接读 `this.ctx.sessions`，会抛 `cannot get required service "sessions" in inactive context`。新增 `src/client/services.ts`：`readService(ctx, name)` 优先 `ctx.get(name)` 实时解析服务，仅旧上下文/测试替身无 `get` 时回退直接属性并捕获异常；`createServiceContext(ctx)` 供 `WorkbenchController`、`sidebarRightBridge`、`nativeBridge` 长期使用；`src/client/index.tsx` 也改为通过 `readService` 取 `slots`/`uiWorkspace`，不在异步渲染回调里直接读 `ctx.slots`/`ctx.uiWorkspace`。`engines.dsh` 未改；本兼容补丁本身未改 schema（当时为 12，随后终端多标签页升到 13），Host/持久数据无迁移。
- **rc.2 表面核对**：`dsh-client-ui-layout` 仍提供 `--dsh-frame-top-clearance`（48px）、`--dsh-frame-chrome-top`（全屏 0px）、`--dsh-frame-leading-clearance` 和 `selectPanel/panelInfo`；`dsh-client-ui-workspace` 仍有 `clearMain/openSession`；`dsh-client-ui-session` / `session-status` 仍使用 `retainedBy`；`dsh-client-ui-conversation` 仍有 `conversation.content`；`dsh-client-ui-sidebar-right` 仍有桥接的 `openResource/openResourceIn/openTab/openTabIn/openContent/openTabFromTarget`；`webTerminals.retainTabs` 由 `dsh-api-terminal-controller` / `dsh-client-ui-sidebar-terminal` 提供，服务名与 `{sessionId,tabId,contentId}` 参数形状兼容。未修改 DSH 安装包、profile 或第三方插件。
- **rc.2 隔离验证**：`npm test -- --run` **36 文件、350/350 通过**（新增 `services.test.ts` 2 项，`viewContracts` 服务上下文契约 1 项；后续 FLIP 动效单测计入本轮总数）；typecheck、Client/Host strict、build、diff 通过。在全新 `DSH_HOME` 中用 `dsh plugin --profile web add link:<repo>` 安装链接工作树并启动 `dsh web`（实际 `dsh --version` = `0.4.0-rc.2`），headless Edge 载入后启用工作台：出现 4 个真实窗口（文件、文本编辑器、真实 Session 窗口、终端），无渲染错误占位、无 `Runtime.exceptionThrown`/console error；真实 CDP 鼠标拖 `文件目录` 到终端右侧显示完整预览并给出 `放入右半区`，随后 `Esc` 清理无异常（恢复路径由同一实现前置的 rc.1 交互与自动测试覆盖）；用 rc.2 CSS 强制 `data-platform=darwin`/`data-fullscreen` 时 `.aws-root` paddingTop 48px→0px。临时 profile/服务器/浏览器已清理，未触碰本机 desktop profile。
- **未验证边界**：未在本机 DSH Desktop 重载 rc.2 或真实点击 DSH 右侧栏终端桥、浏览器 WebView、DSH 持久终端；这些仅做 rc.2 源码/API 形状核对。未测 Windows/Linux 或 rc.2 的新文件权限行为对本机用户文件的独立影响。

## 未发布：果冻视觉与窗口/工作区动效（本地工作树）

- **范围**：Client-only 更新，修改 `src/client/ui` 的 `paneMotion.ts`、`paneHosts.ts`、`WorkbenchPanel.tsx`、`dropTarget.ts`、`components/PageSurface.tsx`、`components/PaneView.tsx`、`styles.css`、`src/client/services.ts` 与对应测试/文档；Host、依赖与 package 版本号（0.25.3）未改；该轮未改 schema（当时为 12，随后终端多标签页升到 13）。已发布的 0.25.3 包不包含这些改动。
- **样式落地**：新增 `.aws-root` 的 `--aws-jelly-amber/blue/mint/purple` 与弹性缓动 token、胶囊式顶栏/工作区托盘、暖色活动 tab 下划线、16px 圆角窗框/渐变标题栏/彩色 `pane-icon-badge`/焦点光晕、浮动拖拽签、弹窗/菜单/按钮弹性反馈；保持 DSH 语义前景 token，未添加 `backdrop-filter`。侧栏开关位于 `.aws-root` 外，单独声明 `--aws-jelly-amber`/`--aws-ease-jelly`；隔离 UI 首轮发现开关开启态因变量缺失看起来仍关闭，修复后重载确认。窄窗格使用具名 `aws-pane` inline-size 容器查询，430/360/300/260px 分级收掉目录、握把并收紧操作区；真实孤立 UI 中窄文件窗口标题由截断「文…/文件…」恢复为完整「文件目录」。`prefers-reduced-motion` 覆盖新增动画、过渡与 transform。
- **动效落地**：`paneMotion.ts` 保留全屏 `expanding` 300ms/`retracting` 240ms 与原缓动，新增 `moving` 360ms（`cubic-bezier(0.22,1,0.36,1)`）、`gliding` 180ms（拖动预览 transform FLIP）及工作区 `entering` 380ms / `leaving` 210ms（suffix next/previous；进入/离开关键帧只使用 `translate3d` + `opacity`，不 `scale()`）。`paneHosts.ts` 从单 `activeMotion` 改为 `activeMotions` Map（paneId+token）和 `retiringHosts`；`updateLayout(..., options)` 接受 `workspaceDirection`/`animateReflow`/`previewReflow`，先捕获 `beforeRects` 再 cancel，切换活动页/跨区移动/同页结构变化分别启动离开、进入、几何移动；拖动预览走 `gliding`，先完成最终盒再按 `from/to` 做 transform-only FLIP，完成/cancel 清理宿主属性与 layer 标记。`WorkbenchPanel.tsx` 用 `layoutTopology`（忽略 ratio）+ 页面索引变化驱动提示，分隔线与收起不触发几何补间；`retain/setLayer/publish` 等清理路径保留。
- **桌面全屏顶部空带**：`styles.css` 的 `.aws-root` 顶部安全区从固定 `--dsh-frame-top-clearance` 改为 `--dsh-frame-chrome-top` 优先、前者兜底。DSH macOS 全屏保留 48px clearance 但把 chrome-top 置 0，工作台顶栏上移到顶部空带，画布实际高度增加 48px；非全屏 mac/Windows 与 Web 保持原安全区。全屏且侧栏收起时为 DSH 左上角控件增加 `margin-left: max(10px, var(--dsh-frame-leading-clearance, 10px))` 避让；`tests/styles.test.ts` 锁定该规则。隔离 DSH Web + headless Edge CDP 强制 `data-platform=darwin`/`data-fullscreen` 实测：windowed padding-top 48px、顶栏 y=56、home-pages top=104/高 796；fullscreen padding-top 0px、顶栏 y=8、home-pages top=56/高 844（+48px）；fullscreen + sidebar collapsed 时顶栏 left=84，与 DSH leadingSeat rect 12–76×11–39 无重叠。测试 **35 文件、343/343 通过**。
- **实时拖动排版**：`dropTarget.ts` 改为 `captureDropGeometry` 固定快照 + `probeDropTarget(geometry, ...)` 纯四向命中，坐标来自活动页 pane anchor（展开窗格取 layer 全幅）、可见 blank tail、工作区标签和空工作区 surface，不再依赖实时 DOM 命中。`previewStateForDrop` 对拖动基线状态调用真实 `movePane`/`movePaneToBlankTail` reducer 得到包含被拖窗口在内的完整布局；`WorkbenchPanel` 仅保存本地 `previewState`，`state = drag?.previewState ?? liveState`，有效目标稳定后由 `PageSurface` 与 `PaneView` 用预览布局渲染，未命中或目标为自身时 preview 为 `null` 显示原布局；同一落点微移由 `sameDropTarget` 抑制重建。预览不派发 controller、不触发持久化或焦点镜像；只保留 5px 点击/拖动阈值，拖动开始后不设“无目标/空洞”中间态。有效落点松手先派发 controller 再清预览；`Esc`、失焦、无效区松手丢弃预览并恢复原布局。移除 `.aws-snap-preview` 半透明框，`data-pane-dragging` 标记稳定宿主并提升阴影层级，拖动浮签显示当前落点提示。既有稳定 host/无重挂载、四向落点、blank tail/空工作区/标签悬停逻辑保留；split id 预览与提交可不同，但可见拓扑/位置一致。
- **拖动流畅度优化**：浮签跟随改为直接写 `ghostRef.style.transform = translate3d(...)`（rAF，仅 CSS transform），不再每个指针事件 `setDrag`；只有落点/标签悬停变化或预览计时器触发时才重渲染工作台。`DRAG_PREVIEW_SETTLE_MS=110` 让快速扫过多个目标时合并重排，提示文字立即更新，稳定约 110ms 后切换完整 `previewState`；立即松手直接按当前 `dragState.drop` 提交。`PaneHostRegistry.updateLayout` 新增 `previewReflow`：`drag !== null` 时真实宿主先一次性 `sync()` 到最终盒，再对从旧视觉框到新盒的每个变化宿主启动 `gliding` —— `translate3d/scale` 的 180ms FLIP（`transform-origin:0 0`、已布局最终尺寸的内容只做临时合成变换）；不再逐帧动画 `left/top/width/height`。中断仍从当前 `getBoundingClientRect` 视觉框重定向；`prefers-reduced-motion`/无 WAAPI 直接落位。取消/普通结构编辑、全屏与工作区切换仍保留原动画；`previewTimer` 在 cleanup、几何重置和工作区悬停切换时清除。外部参考：niri 的 window-resize 自定义 shader 示例先展示 resize 后的新纹理再按当前几何拉伸，KWin 用离屏纹理/DeformEffect 做窗口几何动画，react-grid-layout 用 CSS transform 定位并直接写拖拽坐标减少 React 渲染，dnd-kit 批量取消/测量/启动过渡避免布局抖动。
- **自动验证**：`npm test -- --run` **36 文件、350/350 通过**（含 `dropTarget` 7 项、`paneMotion` gliding FLIP 1 项、`paneHosts` previewReflow/普通 moving 分离 1 项、`services.test.ts` 2 项、`viewContracts` 浮签/计时器/previewReflow/服务上下文契约）；`npm run typecheck`、Client/Host strict（`--noUnusedLocals --noUnusedParameters`）、`npm run build`、`git diff --check` 通过。构建有既有 PDF.js `import.meta` warning，无新增错误。
- **拖动性能实测**：同一隔离 DSH Web 0.4.0-rc.2 + headless Edge CDP（`--disable-gpu`，1600×900，每 6ms 发一次 `Input.dispatchMouseEvent`，1600ms 连续拖动，rAF 采样 + PerformanceObserver longtask + CDP Performance metrics）：终端左右区域 0.32s 周期往返（动画实际出现）原始逐帧几何动画平均 34.75ms/帧、p95 83.4ms、长任务合计 327ms；最终 `gliding` FLIP 动画开启两轮分别平均 17.83/17.42ms/帧、p95 33.3/16.8ms、长任务 60/52ms，接近无动画基线 17.57ms/帧、p95 16.8ms、73ms。快速跨窗格两轮平均 16.99/17.50ms/帧；因目标停留不足 110ms，采样期间 `gliding` 未触发，说明重排合并生效。中间帧观察：四宿主均带 `data-pane-motion-kind='gliding'`、transform 变化而最终布局框已就位，结束后 transform 清空、无异常。该负载是合成压力测试，不代表真实 DSH Desktop 的 GPU/其他系统 FPS。
- **实时拖动隔离实测**：在全新隔离 `DSH_HOME` 的 DSH Web 中，用 headless Edge CDP `Input.dispatchMouseEvent` 在 1600×900 视口拖 `文件目录`：开始拖动（仍在自身区域）布局与哈希不变，浮签出现且 transform 直接跟随；移到 `终端` 原始矩形的右/左/下方，提示文字即时为 `放入右半区`/`放入左半区`/`放入下半区`，等待超过 110ms 后预览布局中 `文件目录` 与 `终端` 相邻且平齐（含 9px 缝），四个稳定 `.pane-host` 引用及自定义标记全程保持、宿主最终与 anchor 误差 <1.2px、无 `.aws-snap-preview`；同一区域微移布局不变；移到原 `文件目录` 区域恢复原布局；预览中 `workbench-state.json` SHA-256 不变；按 `Esc` 取消恢复原布局且哈希不变；有效落点松手后落点布局与预览逐窗格完全一致并持久化；在 110ms settle 前立即松手也提交当前悬停目标并持久化。隔离 profile/服务器/浏览器/截图已删除，未触碰本机 desktop profile。未做真实 DSH Desktop 鼠标拖动/FPS、Windows/Linux 实机或深色双主题复验。
- **隔离真实 UI 验证**：在全新 `/tmp/aws-ui-check-*` 的临时 `DSH_HOME` 中链接本地工作树并启动 `dsh web --host 127.0.0.1 --port 0 --no-open`，用 Safari 打开临时验证页（未触碰本机 desktop profile 或现有 Edge/工作台/会话）；在 CUA 中实际开启工作台、点击「新工作区」、切回「主页」并重载。核对浅色主题下的顶栏/活动 tab/圆角窗框/彩色图标/焦点光晕、空工作区的虚线圆角卡片、窄窗格标题和侧栏开关开启态；发现侧栏开关作用域问题后修复并复验（图标从「文…」到「文件目录」，开关从灰轨变深色轨道）。临时 Safari 窗口已关闭退出，临时 DSH profile/服务器/截图文件已删除，未写入仓库。
- **边界**：CUA 在触发点击后返回的截图已晚于过渡完成，未取得真实 UI 的移动/切页中间帧；Safari 后台窗口定向拖动未产生实际窗口移动，因此真实拖放手势与动效中途观感本轮未人工复验，移动/进入/离开的起终点、缓动、打断与清理由注入驱动单测及契约覆盖。未量化多窗口并发 FPS/掉帧，未对 DSH Desktop 实机深浅双主题截图，未测 Windows/Linux/DSH Web 其他环境；未发布下一版本，升级/发布前需再跑发布流程并补真实桌面动效验收。

## 0.25.3 README 工作台示意图（文档发布）

- **范围**：只更新 README、`docs/assets/` 与发布版本文档；`src/`、依赖、schema 12 与构建配置与 0.25.2 相同。README 顶部新增 1600×900 的 [workbench-overview.png](assets/workbench-overview.png)（216,583 bytes）与可编辑的 [workbench-overview.svg](assets/workbench-overview.svg)。图为工作台功能示意，明确标注“功能示意图 · 非真实界面截图，内容为示例”；不包含真实会话或本机路径，使用绝对 raw GitHub URL 便于 GitHub 与 npm 页面显示。
- **自动验证**：`npm test -- --run` **35 文件、339/339 通过**；`npm run typecheck`、Client/Host strict、`npm run build`、`git diff --check`、`npm audit --omit=dev --cache .npm-cache`（0 vulnerabilities）通过。README checker **0 errors、0 warnings、14 pass**，识别 1 张非徽章图片。`npm pack --dry-run` **42 files**，包含 README、LICENSE、patch、Host/Client 构建产物、docs 与示意图 PNG/SVG。
- **打包与隔离安装验证**：`dsh-agent-work-studio-0.25.3.tgz` 在全新 `DSH_HOME` 中用 `dsh plugin --profile web add <tarball>` 安装成功；`--dump-config` 显示 `id: agent-work-studio`、`name: dsh-agent-work-studio`；安装目录 `package.json` 版本为 `0.25.3`，LICENSE、README、PNG/SVG 示意图与构建产物存在，README 含图片引用，Client loader id 为 `dsh-agent-work-studio`。
- **npm 与边界**：`dsh-agent-work-studio@0.25.3` 已发布到 npm，`latest` 指向 `0.25.3`。发布后在全新 `DSH_HOME` 中直接执行 `dsh plugin --profile web add dsh-agent-work-studio` 仍解析到 `0.25.2`；显式执行 `dsh plugin --profile web add dsh-agent-work-studio@0.25.3` 安装成功（`--dump-config` 显示 `name: dsh-agent-work-studio`，安装包版本 0.25.3，README/PNG/SVG/LICENSE 与 loader id 均正确），且 profile 的 `pnpm-workspace.yaml` 被写入 `minimumReleaseAgeExclude` 项。该表现符合 DSH/pnpm 的最短发布年龄保护：立即获取刚发布的 0.25.3 需显式指定版本，等待观察期后可省略版本。本次未重新做 DSH Desktop 真实 UI 交互，继承 0.25.2 的 macOS 实测及其未验证边界（Windows/Linux/DSH Web 等）。本机直连 `raw.githubusercontent.com` 被重置，图片直链的 HTTP 200 未能在本机复核；远端文件存在性与内容由 GitHub API blob SHA 验证，GitHub 仓库页面 HTML 含图片地址与图注，npm registry 的 README 含示意图绝对 URL（浏览器端实际像素加载未在本轮单独验收）。

## 0.25.2 通用内嵌终端、尺寸拟合与终端配色

- **范围**：按用户确认，终端仍留在工作台平铺窗格内，不再绑定 Ghostty 名称/特性。`terminal` 和 `dsh-terminal` 都改用 `@xterm/xterm` + `@xterm/addon-fit`；删除 `ghostty-web` 依赖、`src/client/assets/ghostty-vt.wasm`、`getGhostty`、旧 DOM 滚动条接线与用户可见「Ghostty 终端」名称。终端仍保留折叠/空闲 park、Host PTY 生命周期、DSH 持久终端绑定、输入/退出/重启和设置。**schema 仍为 12，无迁移。**
- **尺寸根因与修复**：真实 yazi 中先复现：本地终端初次创建后 `stty size` 为 `24 80`，yazi 只占窗格顶部的约 1/3，即使窗格可见且已显示运行中。xterm 的 `FitAddon` 读取父元素计算宽高，额外 `terminal-host` 层的百分比高度在该 flex 列里没有得到稳定像素值；折叠再展开碰巧让后续拟合算出了 `74×69`，但初次创建仍保留构造时的 `80×24`。最终修复：`TerminalPane.fitNow()` 读取 `.terminal-host-frame` 的 `clientWidth/clientHeight` 并写入 owner 的显式像素宽高，`ResizeObserver` 改为观察 frame，初次再加 120ms 有界重拟合；`FitAddon.fit()` 通过 `onResize → runtime.resize → ptyResize` 同步 PTY。DSH 持久终端使用 `proposeDimensions()` 后按 `maxCols/maxRows` 封顶并调用 `view.resize`，且主题/字体/滚动选项更新不再重建 terminal。
- **配色来源**：Host 新增只读 `terminal/theme`，`src/host/terminalConfigTheme.ts` 解析本机 Ghostty 配置和主题预设（XDG 与 macOS/Windows 路径、配置顺序覆盖、`config-file` 可选 include、`theme=light:…,dark:…`、背景/前景/光标/选区与 ANSI 0–15）。真实本机配置解析结果为 `Ghostty · Catppuccin Mocha`、22 个颜色键，背景/前景等来自配置。Client `loadSystemTerminalTheme(dark)` 按 DSH 深浅色缓存一次，叠加在 `terminalThemeFor` 的 DSH token 回退之上；`WorkbenchTerminalTheme` 保留程序 OSC 4/10–12 颜色覆盖与重置。无配置/其他终端返回 null 并回退 DSH token；未读取终端透明度和字体配置。
- **自动验证（最终构建）**：**35 文件、339/339 通过**（0.24.0 为 34/334；新增 `tests/terminalTheme.test.ts` 5 项，更新 `viewContracts`/`styles` 锁定 xterm、像素尺寸路径、palette 读取与 Host 路由）。`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check`、`npm audit --omit=dev --cache .npm-cache`（0 vulnerabilities）与 pack 通过。最终 Client **4,870.02 kB / gzip 1,538.79 kB**（0.24.0 为 5,731.12 / 1,808.46，移除 Ghostty WASM 后下降），pack **39 files**；仅有既有 PDF.js `import.meta` warning。
- **真实 DSH Desktop `0.4.0-rc.1`（macOS）**：通过 `plugin_manager` 启用并载入 **0.25.2**；窗口状态栏显示「内嵌终端 · xterm.js」，当前本地终端正常显示 Catppuccin 深色背景（截图像素采样 `(31,30,46)`，近似配置 `#1e1e2e`，差异来自 JPEG），提示符与彩色段正常。用隔离的 `.tmp/yazi-live-fixture` 创建临时终端，`stty size` 首次为 `24 80`；修复后 yazi 文件列表、预览区与底部状态行完整铺到窗格底部，不再只占上方一小块。折叠再展开（中间构建）留下的同一 shell 与命令历史仍在，验证 live xterm park/restore 路径；最终像素修复不改变该路径。测试用临时窗口已通过 UI 关闭；最终磁盘 `workbench-state.json` 与操作前备份逐字节一致（4 工作区、7 apps：files1/editor1/session4/terminal1、原 active 工作区不变）。重载期间既有本地终端有一次已知的短暂 `ptyStart` 405，点击重试后恢复；没有向用户已有终端发送测试命令，也没有创建新 Session/工作区或修改文档。临时 yazi 夹具、截图裁片、日志与备份已删除。
- **未验证边界**：未在真实 UI 重新打开一个 DSH 持久终端（`dsh-terminal`）验证配色/尺寸，只由代码、类型与契约测试覆盖；未实际验证其他终端应用（iTerm2/Terminal.app/Windows Terminal 等）的配置自动读取，它们回退 DSH token；未测 Windows/Linux/DSH Web、真实滚轮/选区/复制粘贴的回归或 xterm 下所有旧终端符号字形。无手动终端配色 UI，schema 不变。

## 0.24.0 兼容 DSH 0.4.0-rc.1

- **范围与依据**：运行版本 `0.4.0-rc.1`（用户称 4.0，实际安装为 RC 1）。旧 `engines.dsh: ^0.3.0-rc.4` 被 DSH 以 `incompatible-version` 拒绝载入。按安装版 `docs/upgrade-guide` 检查 `v0.4.0-alpha.1`–`v0.4.0-alpha.3` 与 `v0.3.0-rc.4` 涉及项，并对照安装包源码；实际影响为 `workspace` 存储 v3/环境拆分和 Workspace 身份/界面注入变化。读取 `WorkspaceView.path`（默认环境主目录）、使用 `workspaceId`、`connectWorkspace`、Session `cwd` 等接口仍存在；没有使用指南中移除的 `renameWorkspace`、`/client/directories`、Workspace Files 旧签名或 `timer`/`forge`/LLM 类型映射等与本插件无关的接口。`clearMain` 仍是 `ui-workspace` 私有方法、已有能力检测保留。**schema 12 不变**，无插件状态迁移、无 DSH 存储改写。
- **修复内容**：`engines.dsh` → `^0.4.0-rc.1`，包版本 → `0.24.0`。新建 Session 项目列表不再按目录去重（DSH 0.4 允许同目录多个 Workspace），改以 `workspaceId` 为键/选中/滚动身份；显式选中项目在提交时保留其 id，手输/浏览会清除旧 id。`createNativeSession(directory, workspaceId?)` 对明确选中的项目直接 `uiWorkspace.connectWorkspace(workspaceId)`，只有手输/浏览未选项目时才 `workspaces.create({path})` 再连接。README、ARCHITECTURE、HANDOFF、PROJECT_GOAL 已同步。
- **自动验证（最终构建）**：**34 文件、334/334 通过**（0.23.0 为 333，增加“同目录多 Workspace 选择/身份保留”用例，controller 显式 id 分支及 view contract 断言）。`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check`、`npm audit --omit=dev --cache .npm-cache`（0 vulnerabilities）、`npm pack --dry-run --json --cache .npm-cache`（37 files）全部通过。最终 Client **5,731.12 kB / gzip 1,808.46 kB**；只有既有 PDF.js `import.meta` warning。自动测试覆盖 `workspaceId` 去重、同路径两项、点击身份、输入清除、回退、controller 直接连接/仅手输创建等；`npm test` 其余旧用例均通过。
- **真实 DSH Desktop `0.4.0-rc.1`（macOS）**：先通过 `plugin_manager` 禁用/启用 `include:agent-work-studio` 载入 0.24.0 构建；新鲜 `list_bundles` 显示 `dsh-agent-work-studio` version 0.24.0、enabled=true **无 error**（0.23.0 在旧运行版本显示 incompatible-version）。真实窗口中现有 Session 窗格及 DSH 持久终端窗格成功渲染真实 DSH 内容；顶栏「工作台模式」开关 on、设置按钮存在。用 AX 打开「工作台设置」确认五类设置内容出现并关闭；打开「新建窗口」→ Session → 新建 Session，项目列表与当前目录选中态出现，随后取消，未提交新窗口/Session/工作区。检查 0.4 `main.js`/`preload-app.cjs`：`window.dshDesktop.browser` 仍暴露 acquire/release/onOpenRequested，guest lease/partition/will-attach-webview 隔离策略仍在；**本轮未实际打开浏览器窗口或重做网页交互**，浏览器边界仍按 0.23.0 的未变化契约记录。工作区 `workspace.json` 为 v3，实际 9 个 Workspace/环境读取正常（本轮未新建验证工作区）。
- **重载副作用与恢复**：停启插件时观察到一个插件重载/自动捕获会打开当前 DSH mainView Session，并在其已有运行中 Agent terminal 时按既有 roster 自动打开 DSH 终端窗口（不是本轮新增功能）。首次重载后测试期间窗口数从 5 增到 8；没有发送消息、提交新 Session、关闭或杀死该后台终端。最终**先禁用插件、等待 teardown，逐字节写回测试前备份再完整启用**，避免通过关闭终端窗口中止后台进程；启用后磁盘状态保持备份内容（schema 12、3 工作区、5 apps：files1/editor1/session3、active 原示例工作区 B、workspaceNo [1,3,9]、nextWorkspaceNo 13），新 UI AX 只显示原活动页 2 个 Session 窗格。`.tmp/workbench-before-0.24.0.json` 在核对后删除；未改用户文档/会话内容，未留下测试工作区或文件。
- **未验证边界**：没有在 0.4 实机提交“新建 Session”（包括两个 Workspace 指向同一目录的真实样本，只有自动纯函数/控制器回调覆盖）；没有重做浏览器 WebView、本地编辑器/终端、快捷键、休眠等全部旧功能的 0.4 真实交互，也未在 Windows/Linux/DSH Web 验证。DSH 0.4 的 `clearMain`、`entry.component` 包装、嵌入式 `conversation.content` 和私有 `window.dshDesktop.browser` 仍是版本适配边界，下一个 DSH 版本需复验。

## 0.23.0 自适应空白、前端休眠、设置中心与可录制快捷键

`0.23.0` 集中交付 7 项：统一自适应填空白、折叠立即卸载正文、非活动工作区空闲休眠并恢复、隐藏工作区编号、标签拖动重排、顶栏设置中心、跨平台可录制快捷键。**schema 升至 12**，仅新增持久 `settings`（空闲阈值、终端/文件默认、快捷键覆盖）；编号、布局、窗口、文档、编辑器设置原字段保持，旧 schema 11 真实状态迁移不重编号。Host 只在迁移/验证层变化；无 DSH 存储、用户文档或后台任务语义改写。

- **自动验证（最终构建）**：**34 测试文件、333/333 通过**（0.22.1 为 28/284）。新增 `adaptivePlacement` 14、`focusNavigation` 6、`shortcuts` 8、`editorPark` 5、`terminalRuntime` 5、`workbenchPreferences` 11；更新 schema 迁移/显示编号断言。`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check`、`npm audit --omit=dev --cache .npm-cache`（0 vulnerabilities）与 `npm pack --dry-run --json --cache .npm-cache` 均通过；最终 Client **5,730.83 kB / gzip 1,808.38 kB**，pack **37 files / 2,017,541 bytes packed / 6,374,368 bytes unpacked**（仅既有 PDF.js `import.meta` warning）。
- **自适应统一入口**：`layout.ts` 的 `collectBlankTailCandidates` 用真实可用网格尺寸计算折叠后空白区（行按列宽、列栈只给整栈一个尾区），排序为面积降序→上→左；`layoutAcceptingNewPane` 先尝试所有空白候选，无空白回退 `chooseInsertionSlot`。`createWindow`、`openSessionWindow`、`openNativeWindow`、`openDshTerminalWindow`、`addLocalWindow` 的自动分支共用它；Controller 创建时读取 `.home-pages` 实际尺寸，显式方向/拖放/空区不变，后台 `activate:false` 填空白仍不抢焦点。单测覆盖实际面积会随高度改变赢家、平局读序、全收起列栈及五条创建入口。
- **休眠/恢复**：`PaneView` 对 `collapsed || dormant` 直接不渲染正文；`useDormantPageIds` 按真实时间戳计时，活动工作区永不卸载，离开达到阈值即休眠，回到活动立即唤醒。设置默认 300 秒，可设为0关闭；非活动标签在休眠时带 `已休眠` 无障碍提示（真实界面验证）。
- **编辑器撤销**：`editorPark.ts` 保存 CodeMirror `EditorState` JSON（含 `historyField`）和滚动位置，唤醒以新扩展重建 view；真实 DSH 中把临时 `note.txt` 改为未保存的 `gamma\ndelta`，折叠后 AX 中编辑器正文消失，再展开内容/dirty 保持；聚焦按 Cmd+Z 先撤销为 `gamma`，再按恢复 `alpha\nbeta\n` 原始选区，证明跨卸载完整撤销历史保留。退出 DSH 后仍不持久化撤销栈。
- **本地终端后台与恢复**：`localTerminalRuntime.ts` 的 Client runtime 在 React 外持有同一 PTY key/轮询状态，卸载 UI 不 `ptyKill`；`TerminalPane.tsx` park 真实 Ghostty `Terminal`/canvas/输入节点到文档内不可见 parking lot，输出在折叠期间持续写入该屏幕；唤醒重新接回并 `clear+render(forceAll)` 重绘，字号/字体/闪烁原地应用。真实 DSH 临时终端运行连续 `yes`：折叠期间原窗口瞬间只留标题栏，等待后展开，真实屏幕恢复原 shell 累积的满屏 `y` 行；点击终端按真实键盘可用，随后 Ctrl+C 得到 `^C/exit 130`，输入 `echo awk` 正常回显和执行。另验证了旧失败方案（卸载重放缓存/脱节点重挂）造成花屏或输入焦点异常，均已改为 live engine park。DSH 原生面板、浏览器等按约定：浏览器真卸载重载 URL 的状态丢失边界保留；未在最终构建重做浏览器页面重载 UI。
- **空闲休眠真实验证**：把测试设置暂调为30秒，切到原示例工作区 B，等待>30s；AX 标签实际出现 `工作区，已休眠`、`示例工作区 C，已休眠`、`示例工作区 A，已休眠`、原末页 `工作区，已休眠`，活动示例工作区 B 不带休眠。插件反复 dev 停启时 Host 路由尚未就绪会造成首次 `ptyStart` 405；最终代码在迟到失败时对仍活动的终端做最多3次、每5秒的有界恢复，永久错误仍保留手动重试态（该重试策略有类型检查，未在最终构建重复做插件热停启压力测试）。真实界面完整验证了**折叠**后终端持续输出与恢复；**空闲卸载**使用同一 `PaneView` park/唤醒路径及 `useDormantPageIds`，已实测休眠标记，未在最终构建完成一次30秒空闲后对运行中终端做独立全流程录屏。
- **设置中心与录制**：真实打开顶栏齿轮，AX 确认为应用对话框 `工作台设置`，五类导航：工作台、控制台、编辑器、文件窗口、快捷键；工作台下拉从5分钟改为30秒立即生效并持久化；控制台切换「光标闪烁」立即落盘为 false；录制「折叠焦点窗口」时按 ⌘1 被拒绝并显示与「切换第1个工作区」冲突；随后改录成功且状态出现 override，点该条「恢复默认」清除。实机发现 macOS Option+Command+字母产生了组合字符 `˚`，随后录制/匹配改为结合 `event.code` 归一物理键，新增单测锁定 Option+Command+K 的录制、显示与复用。最终录制改键/冲突/开关/重置同一数据源由 UI 与 `shortcuts.test` 验证；编辑器快捷入口共享 `EditorSettingsControls`（代码契约/原测试），未在最终构建逐个重开旧编辑器弹窗。
- **快捷键真实界面**：macOS Cmd+1/2/3 按标签显示序切换（包含重排后顺序），标签拖动把临时页从末位拖到首位，AX/界面顺序与 `workbench-state.json` 持久顺序变为临时页, 示例工作区 C, 示例工作区 B, 示例工作区 A, 原末页，`workspaceNo` 仍 12,1,3,5,9 且 active 不变；随后 Cmd+2 → 示例工作区 C、Cmd+1 → 临时页，证明数字与显示顺序一致。Option+↓ 从编辑器移焦点到终端，`+` 两次进出终端全屏；`-` 收起聚焦编辑器，正文从 AX 消失且布局让终端占满余高；Option+Command+←/→ 依次切换相邻工作区成功。终端/编辑器正在输入文字时 `+` 作为普通字符输入，不抢键（用户确认的保护）。Windows/Linux 默认键位只由纯函数单测覆盖，未实机。
- **清理与恢复**：测试只在新临时工作区/临时 `.tmp/live-fixture` 进行，没有发送 Agent/会话消息或保存改写用户文档；两个测试用后台 ticker/yes 进程已终止，临时工作区、文件、状态测试项已清理。最终恢复原 4 工作区的名称/id/`workspaceNo [1,3,5,9]`/顺序、active 示例工作区 B、8 apps、2 documents、nextWorkspaceNo=12，由备份经 schema12 迁移写入；最终持久 settings 为默认 `300s / 13px / auto / blink=true / 8000 / showHidden=false / shortcuts={}`。测试产生的临时占位和未保存缓冲未回写；原备份仅用于恢复，最终删除。

## 0.22.1 修复侧栏新建会话被焦点镜像抢回

`0.22.1` 修复工作台模式下点击 DSH 原生侧栏「新建会话」没有可见结果的问题。只改 Client 的状态协调与回归测试，**schema 仍 11**；无 Host、DSH 存储、文件管理、界面布局或新会话协议改动。

- **根因**：当前 DSH Desktop `0.3.0-rc.5` 的 `uiWorkspace.startSession` 先异步通过 Host 创建/复用空白 Session，随后由 `uiWorkspace.replaceMain` 保留新目标并选择原生 Conversation。`WorkbenchController.start()` 原来订阅 Session 列表，在每次发布时既刷新引用也调度 `syncViewedSession`。新空白成为 `mainView` 时，列表发布的微任务读到旧工作台窗格仍是 `focusedSessionTarget`，在 `installNativeBridge` 的 Conversation 挂载/effect 交付新 id 前，就调用 `uiWorkspace.openSession(旧目标)` 并以 `selectPanel(PANEL_KEY)` 切回工作台。新空白确实已创建并留在 Host/Workspace 中，但原生桥没有机会打开它，所以用户看到点击无反应或仍停在原窗口；rc.5 `layout.selectPanel` 会中止待处理导航，也存在同类覆盖风险。
- **修复**：`sessions.list.subscribe` 只 `rememberCurrentViewedSession`（保留退出/卸载恢复所需选择）和 `scheduleSessionSync`（保留已有 Session 的引用），不再调用 `scheduleViewedSessionSync`。镜像现在只由工作台状态提交与启动恢复调度；DSH 原生侧栏选择（新建或切换 Session）先由既有 `WorkbenchConversationBridge` 观察到真实的 `mainView` id，再调用 `openSessionFromMain` 创建/聚焦窗口，之后的工作台提交再把焦点镜像回来。不要恢复“列表每次发布就同步焦点”，否则会重新抢先覆盖原生导航。
- **自动验证**：`tests/controller.test.ts` 新增「原生异步新会话先留给桥接捕获」回归：工作台聚焦 `session-a` 后仅改变原生 `mainView` 为新建的 `session-native-new`，等待微任务，断言主视图仍是新 id、没有再次选择 `PANEL_KEY`、也没有伪造工作台窗口；随后模拟桥回调 `openSessionFromMain`，断言新会话成为聚焦工作台窗口、取得自己的 held reference、主视图保持新 id 且主面板回到工作台。总计 **28 文件、284/284 通过**（`controller.test.ts` 15 项）；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check`、`npm audit --omit=dev --cache .npm-cache`（0 vulnerabilities）与 `npm pack --dry-run --json --cache .npm-cache` 通过。最终 Client **5,680.83 kB / gzip 1,794.66 kB**，仅既有 PDF.js `import.meta` warning；pack 为 **35 files、1,995,450 bytes packed / 6,293,290 bytes unpacked、v0.22.1**。
- **真实 DSH Desktop（macOS 0.3.0-rc.5）**：先复现：点击侧栏「新建会话」（AX 按钮 focused/dispatched）后界面保持原工作台；Host 文件确实在 15:25:00 创建了空白 `session-<redacted>`（cwd `~/Projects/AgentWorkStudio`），但 `workbench-state.json` 没有新增窗口。构建并停启 `include:agent-work-studio` 载入修复后，再次点击「新建会话」，约 1.8s 内真实界面出现新的 `~/Projects/demo-project-b` 空白会话窗格（探索未至之境、输入框、标准模式），侧栏在同一工作区下显示「新会话」；Host 新增 `session-<redacted>`，保存的 workbench 从 8 apps 变为 9 apps 并包含该 sessionId。期间另一运行中的会话继续更新，没有被打断、发送或审批。为不占用布局，用新窗格的单窗「关闭窗口」按钮关闭后，持久 `workbench-state.json` 与验证前备份（4 工作区、8 apps、2 documents、active #3、schema 11）**逐字段完全相同**。两次点击各留下一个 DSH 空白占位（无消息/无文档改写），未删除 Host 数据；按 DSH 空白复用规则，后续在该工作区新建会复用这些占位。未测 Windows/Linux/DSH Web、DSH rc.4 实机或整页重启。

## 0.22.0 文件目录管理

`0.22.0` 把「文件目录」从浏览/打开扩展为完整文件管理：新建文件、新建文件夹、重命名、复制、剪切、粘贴、拖动移动、右键「移动到…」、移到系统废纸篓，以及 VS Code 风格的选中、内联命名、剪切变淡、拖放落点高亮和冲突/删除确认。**schema 仍 11**；不持久化剪贴板、选中项或打开对话框；不改 DSH 数据或用户文件内容格式。

- **Host 操作协议**：`WorkbenchFiles` 新增 `createEntry / renameEntry / copyEntry / moveEntry / deleteEntry`，经 `WorkbenchHost` 的 `fs/create-entry / rename-entry / copy-entry / move-entry / delete-entry` 暴露给 Client。需确认的冲突不是传输错误，而是 `FileOperationResult { status:'conflict', path, name, kind }`；只有用户确认后才用 `resolveConflict:true` 重试并取不冲突的新名称，绝不静默覆盖。本进程内文件变更串行化，创建文件以 `wx`、复制文件以 `COPYFILE_EXCL`、目录新建拒绝已存在目标；复制递归保留符号链接本身而不跟随到外部目标，复制失败只清理本次新建的根；移动同卷为 `rename`，`EXDEV` 才走已校验的复制后移除，并保留诚实错误，不把复制/删除失败伪装成成功。
- **平台冲突命名**：`src/host/fileNaming.ts` 按 Host 平台/用户语言生成名称，保留最后扩展名和 dotfile 名。macOS 实测生成 Finder 风格的 `preview 副本.html`；逻辑还包括 `name copy.ext` / `name copy 2.ext`（英文）、Windows `name - 副本.ext` / `name - 副本 (2).ext` 或 `name - Copy (2).ext`、Windows 重命名/移动冲突的 `name (1).ext`，以及 Linux 编号。**这是 Host 平台适配层的命名约定，不是直接调用 Finder/Explorer 的私有自动命名接口**；Windows、Linux 分支只通过注入命名约定单测，未在对应系统实机验证。同目录粘贴复制由 Host 识别为正常 OS 式再制，直接给副本名；不同目录已有同名、重命名已有同名和移动冲突先返回冲突。新增文件夹/文件的同名不自动改名：内联提示「这个位置已有同名项目」并保持焦点；重命名冲突取消后恢复编辑并保留输入，确认后原名不再存在、目标既有项目保留；复制/移动冲突取消不做任何变化、确认后两边均保留。
- **剪贴板与交互**：`fileClipboard.ts` 是进程内、不落盘的单项目剪贴板（`copy|cut`）；剪切项变淡，成功后清除剪切意图，复制可重复粘贴。`FilesPane` 提供工具栏新建文件/文件夹、F2/右键内联重命名（默认只选文件 Stem、保留扩展名）、右键复制/剪切/粘贴、移动到…、删除、`Cmd/Ctrl+C/X/V` 与 `F2/Delete/Backspace`（输入框内让给文本编辑）。拖动使用自定义 MIME，仅允许落到文件夹或当前根、禁止移入自身/子目录/同父 no-op，落点高亮。`FileOperationDialog` 使用 `alertdialog`、默认取消可返回编辑，危险删除默认不聚焦确认；`MoveDestinationDialog` 在当前 Files 窗口根内逐级浏览，根/源自身/已在源父目录时不能提交。所有穷举操作都走 `FileTreeRefresh` 信号刷新所有 Files 窗口；每次变更清空派生目录缓存并丢弃旧请求，避免旧列表覆盖。根为符号链接时（如 `/tmp/...` 实际 `/private/tmp/...`）同时保留显示拼写和 real 路径并规范化创建/粘贴目标；新建窗口也保存 real root。
- **已打开内容与视图同步**：reducer 新增 `applyFileMutation`。移动/重命名会用新绝对路径重键打开的 `documents`，保留 contents、savedContent、dirty、错误/状态、编辑器窗口的 filePath/directory、paneUi.editorPath 与选区/滚动；同时更新 HTML 预览 `htmlPath`、图片/只读文档路径、本地窗口上下文、Files 根/展开路径、终端 cwd 元数据和 workspaceRoot 的受影响前缀。纯改名保留文档名/路径更新，脏缓冲不会用磁盘旧内容覆盖；真实验证了改名后「未保存更改」与文本仍在，保存只写新路径。删除目录/文件才关闭对应编辑器、图片/只读文档和 HTML 预览窗口并丢弃其缓冲，其余窗口保留；受影响的 Files 根回退到尚存祖先。删除确认在存在打开窗口时明确告知关闭数量及未保存内容不保留。
- **删除与恢复边界**：`deleteEntry` 只调用 `trash`，默认 macOS 实现把项目 `rename` 到用户 `~/.Trash`（同名时取不冲突名，禁止把废纸篓目录本身移入）；Linux 使用 `gio trash`，Windows 使用 PowerShell VisualBasic 的 `SendToRecycleBin`。不提供永久删除回退：垃圾回收失败时错误返回、原项保持。macOS 当前 DSH Host 可以成功向 `~/.Trash` 移入，但系统隐私限制使其 `scandir(~/.Trash)` 返回 `EPERM`；因此文件树不能浏览/恢复废纸篓，测试用自己的经批准系统命令清理。没有实现撤销、系统剪贴板互通、多选批量或自动覆盖旧版本。
- **自动验证**：新增 `tests/fileOperations.test.ts` 28 项（平台命名、扩展名/dotfile、创建/同名冲突/非法名称/并发互斥、改名冲突取消边界及确认、大小写重命名与硬链接冲突、递归复制和符号链接不跟随、复制自身/子目录拒绝、复制冲突不覆盖、同卷移动/同父 no-op/子目录保护、移动冲突、系统废纸篓移动与占用冲突、回收失败保留源、改名/删除后陈旧保存被拒且不复活旧路径、Host 路由）与 `tests/fileState.test.ts` 8 项（5 项 reducer：祖先移动保留脏文档和新键/路径/paneUi、纯文件改名、空操作幂等、删除关闭受影响视图并回退根、无关脏编辑器保留；另 3 项运行时剪贴板：子路径重映射、仅移动被剪切项才消费、通知只在相关变更触发）；`viewContracts` 新增 1 项锁定 UI/API/安全命名/样式/弹窗键盘隔离。`tests/fileOperations` 里 macOS Trash 用临时 home 的真实 `~/.Trash` 目录验证，不触碰用户废纸篓。总计 **28 文件、283/283 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；`npm audit --omit=dev --cache .npm-cache` 为 0。最终 Client **5,680.86 kB / gzip 1,794.67 kB**（仅既有 PDF.js `import.meta` warning）。`npm pack --dry-run` 通过，详见下方最终收尾记录。
- **真实 DSH Desktop（macOS 0.3.0-rc.4，最终构建停启插件载入）**：在临时空白工作区用新建窗口选择临时 fixture 为根，全程没有改写用户文档。实际通过 AX/截图/磁盘核对：
  - 工具栏新建 `控制台验证.md`（磁盘 0 字节，自动选中）；新建文件夹 `实验目录`（空目录、自动选中）；在选中的文件夹中新建 `笔记.md`；折叠未加载的 `archive` 右键「新建文件…」自动展开并聚焦输入框。输入同名文件后底部出现内联重复错误，输入仍聚焦并保留文本；Escape 关闭草稿。
  - 选中文件按 F2：输入框只选中 Stem `notes`；改名为 `preview.html` 与现有文件重名，弹窗显示「名称重复」与继续/返回编辑；取消后原文件仍在、输入框保留 `preview.html` 且全选；再次 Enter 确认后源 `notes.md` 消失，出现 `preview 副本.html`，既有 `preview.html` 内容未改，打开的编辑器标题/绝对路径/内容同步到新路径。之后内联改名 `控制台验证.md` → `草稿.md` 时先输入了两行未保存文本：改名后界面路径已换新、脏状态与文本保持；点击保存后只有 `草稿.md` 写入 28 字节，旧路径不存在。
  - `Cmd+C`/`Cmd+V` 在同目录复制 `old.txt` 依次得到 `old 副本.txt`、`old 副本 2.txt` 且内容相同；右键 `docs` 复制、`archive` 粘贴递归得到 `archive/docs` 全部嵌套文件，再粘贴触发「目标位置有同名项目」确认，得到 `archive/docs 副本`，原目标与源都不变；`Cmd+X` 使选中项变淡，右键目标目录「粘贴」后剪切源消失、新位置存在且编辑器路径同步，剪切变暗清除。
  - 右键「移动到…」打开目录选择器：从源父目录向上到根、进入空文件夹，确认后整个目录含嵌套文件移动到目标，源消失。先用窗口内合成拖拽（只选中、未移动，不计为成功），再用系统指针拖 `preview.html` 到 `docs`、拖整个 `docs 副本` 到 `docs`、再拖文件到根空白区，三次都产生真实磁盘移动与目标展开/选中。右键删除 `preview 副本.html` 弹出「移到废纸篓」，确认后行消失、源不存在且已进入 `~/.Trash`；对未保存的 `草稿.md` 再输入一行后右键删除，确认明确显示「同时会关闭 1 个正在显示该项目的窗口；未保存的更改不会保留」，确认后编辑器窗口关闭、源文件移到废纸篓。未修改真实用户文档；临时副本只用于删除。
  - **清理**：实验临时工作区（新建时编号 #10，清理时另用 #11 尝试浏览废纸篓发现 EPERM）已通过 UI 关闭，清理期间切回原活动 `#5 示例工作区 A`；临时 `/tmp/aws-files-ui.OSZ5M7`、日志与两个测试废纸篓记录均已删除。最终构建停启重载正常，最后一次核对持久化状态：schema 11、4 工作区编号 `[1,3,5,9]`、**active 3**（清理后曾核对 active 5；之后等待/最终重载期间活动页变为 #3，可能是用户或并发客户端操作，未再改回）、apps files1/editor1/session4、documents 1（用户文档）。`nextWorkspaceNo=12`：本次按设计递增了两次且关闭的编号不复用，不回写旧值。真实 UI 只用系统指针验证同一 Files 窗口内拖放；跨 Files 窗口拖拽/在不同根间移动未实测；未测 Windows/Linux/DSH Web、跨卷 EXDEV、多选批量或实际系统剪贴板。
  - **审查修复的验证范围**：真实 UI 操作跑在加入自动审查前的 0.22.0 构建；随后修复了复制到自身/后代保护、变更源符号链接不跟随、重命名占位防覆盖、陈旧保存拒绝、硬链接冲突识别、剪贴板路径同步及弹窗快捷键泄漏，并由上述新增 9 项测试与严格编译覆盖。最终构建已重新载入正常，但未在最终构建上重新逐项重做整轮真实 UI。

## 0.21.0 结论

`0.21.0` 为窗口进入全屏与退出全屏收回增加连续、可打断的几何过渡。全屏仍是临时运行时 `expandedPaneId`，**schema 仍 11**；无 Host、持久字段、DSH 内容或数据迁移改动。

- **实现**：`paneMotion.ts` 的 `browserPaneMotion` 用 Web Animations 对稳定 `.pane-host` 的 `left/top/width/height` 做补间，展开 300ms、收回 240ms，缓动 `cubic-bezier(0.2, 0.75, 0.25, 1)`，`fill:'both'`，自然完成才回调；取消不回调。reduced-motion 或无 `animate` 返回 null。`PaneHostRegistry.updateLayout` 在同活动页检测 `null→id` / `id→null`，先读取当前视觉矩形（包括进行中的 WAAPI 视觉框），再取消旧 handle、写入最终内联几何，并从捕获框启动新动画；支持展开中途 Esc/收回、收回中途再次全屏的双向打断，token 防旧完成回调误清理。完成/取消/切页/布局变化/关闭 pane/卸载 layer 时清理临时属性并保持最终内联几何。直接 A→B 全屏替换及首次加载不触发中间动画。
- **呈现与交互**：`PaneView` 给被全屏覆盖的兄弟 slot 标 `data-covered-by-expanded`。layer 的 `data-pane-fullscreen-motion='expanding'` 下，CSS 暂时把它们的 body `content-visibility` 恢复为 visible，使兄弟在窗口长大过程中仍显示、被覆盖后才隐藏；收回时原 React 条件立即解除隐藏。移动 host 临时 `data-pane-motion-host='true'`，top z-index 30 仅它可接收指针，其他 host 暂不接收；动画结束/取消属性全部移除。`PaneView` 的标题栏 FLIP effect 只依赖 `[collapsed]`，全屏移动整个宿主时不会重复滑动标题栏。`WorkbenchPanel.beginWindowDrag` 在运动期间不启动拖动、移动超过 5px 不触发 click、未移动的单击仍可反向切换；工具栏按钮与 Esc 保留现有切换入口。没有对真实 Session、浏览器、终端做 DOM 重建、缩放截图或重新挂载。
- **自动验证**：新增 `tests/paneMotion.test.ts` 3 项（精确关键帧/展开 300ms 与收回 240ms/自然完成、取消不回调、reduced-motion 与缺少 API）；`tests/paneHosts.test.ts` 3 个新用例（展开帧/结束清理、收回目标/展开中点反向/收回中点再展开、无驱动即时完成/关闭取消且清属性）；`viewContracts.test.ts` 增 1 项锁定驱动、CSS 门槛、兄弟绘制显现、拖拽抑制与标题不重复。总计 **26 文件、246/246 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；`npm audit --omit=dev --cache .npm-cache` 为 0。最终 Client **5,644.62 kB / gzip 1,784.17 kB**（仅既有 PDF.js `import.meta` warning）。
- **真实 DSH Desktop（macOS 0.3.0-rc.4）**：用 `plugin_manager set_plugin` 停用/启用 `include:agent-work-studio` 载入最终构建。当时活动工作区 `#3 示例工作区 B` 是左右两窗格：左 Session「示例调研会话」，右浏览器预览「HTML 预览 · example.html」，预览页面位于 `v1`。
  - 用 AX 按左窗格「全屏显示窗口」，在调用尚未返回时等待约 70ms 后截图：所得中间帧可见 Session 窗口已从左侧分屏原始宽度扩展到中间宽度，右缘停在图层右侧之前，底层深色 HTML 预览仍在右侧完整显示；随后静止截图确认它已占满工作台、内容按新宽度重排。按「退出全屏」并在途中截图：可见 Session 右缘位于原全屏与最终分屏之间的中间宽度，下方 HTML 预览从右侧露出并继续渲染；约 400ms 后截图恢复原左右各半与预览 `v1` 页面。
  - 对右窗格「HTML 预览」按全屏并在调用期间连续取样：一次中间帧可见 WebView 已向左扩展但尚未铺满，表格/工具栏仍真实绘制；随后铺满全工作台且页面仍为 `v1`。按 `Esc` 收回后恢复原左右分屏，Session 与浏览器都保留现场。
  - 对左 Session 发出展开后约 90ms 发送 `Esc` 打断：最终 AX 两个窗格按钮均为「全屏显示窗口」，截图回到原左右分屏，未卡在全屏或留下覆盖层。正反两个方向的精确中点反转起点由控制器假动画驱动单测验证；真实 UI 只确认了中途 Esc 后正确恢复，没有逐帧量化反转曲线。
  - 收尾核对无新增临时窗口/工作区或文档改动；磁盘 `workbench-state.json` 为 schema 11、4 工作区编号 `[1,3,5,9]`、`nextWorkspaceNo=10`、active #3、layout split、6 apps（files 1/editor 1/session 3/browser 1）、1 document。窗口截图只在 CUA 附件中，仓库无测试图片或残留。未测 FPS/每帧耗时，因此不宣称已达某个数值帧率；未在系统设置中真实验证 reduced-motion、未测 Windows/Linux/DSH Web，也未逐个实机测试终端/编辑器（它们与 Session/WebView 共用宿主几何路径）。

## 0.20.0 结论

`0.20.0` 在「新建窗口 → Session → 新建 Session」增加可选择全部侧边栏已有项目目录的单选列表，原有可编辑工作目录输入框与系统「选择」按钮保持不变。只增加弹窗派生界面，**schema 仍 11**，无 Host、持久状态或 DSH Session/Workspace 写入改动。

- **实现**：新增 `src/client/ui/state/projectDirectoryChoices.ts`。`buildProjectDirectoryChoices` 从弹窗已有的 `useWorkspaces.items` 按侧边栏顺序投影全部有效 Workspace 为 `{workspaceId,title,path}`：忽略缺少 id/非绝对路径的坏项，规范化绝对路径，按 id 与目录去重，标题复用 `workspaceChoiceTitle`。不依赖 Session 可见性，因此没有可见 Session 的项目仍在列表中。`selectedProjectDirectoryPath` 用提交时同一 `resolveUserPath` 从当前输入派生选中，绝对路径、尾斜杠、`~`/相对写法命中同一目录均高亮；单独选中 id 不持久化。`NewWindowDialog` 在新建 Session 分支保留原 `PathRow` 与 `pickDirectory(setNewSessionDirectory)`，列表点击仅调用 `setNewSessionDirectory(choice.path)` 并清旧错误，仍须点「创建窗口」；输入列表外目录可用但无高亮。选中路径变化时把对应 option 按几何滚动到最近可见，不抢手动滚动，不触碰外部工作台滚动。
- **样式**：`.aws-project-directory-picker/-label/-list/-option/-copy/-name/-path/-empty`。单列 listbox/option 与 `aria-selected`，选中用现有主题强调色和「已选择」；名称与截短的家目录路径两行展示，完整绝对路径为 tooltip/title，同名靠路径区分；最大高度 168px，列表内滚动；空快照有输入仍可用的空态提示。
- **自动验证**：新增 `tests/projectDirectoryChoices.test.ts` 3 项（全部有效项目/顺序/标题与空会话列表/规范化与去重；空、缺失或畸形快照；选中从字段派生、绝对/尾斜杠/`~/`/相对匹配及列表外/空值不匹配）；`viewContracts.test.ts` 增 1 项锁定数据源、点击只填字段、原输入与选择按钮、列表 ARIA/滚动引用与样式。总计 **25 文件、239/239 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；`npm audit --omit=dev --cache .npm-cache` 为 0。最终 Client **5,640.66 kB / gzip 1,783.01 kB**，只有既有 PDF.js `import.meta` warning。
- **真实 DSH Desktop（macOS 0.3.0-rc.4）**：通过 `plugin_manager set_plugin` 停用/启用 `include:agent-work-studio` 重载最终构建。打开「新建窗口 → Session → 新建 Session」后，AX 实际读到侧边栏的 8 个已有 Workspace 项目（包含没有可见 Session 的项目与默认工作区）；初始工作目录为 `~/`，无默认高亮。用 AX 点击一个已有项目后，输入框写入其绝对路径，该项 focused/selected 并显示「已选择」，截图见高亮与徽标；未创建窗口/Session。最终构建再手动填写另一个已有项目路径，列表自动滚至该项并高亮，确认 `~/`、尾斜杠等规范化写法由自动测试覆盖；再设为 `/tmp/aws-sidebar-list-check` 时字段保留、AX 无 selected/「已选择」项，证明任意目录仍可输入。核对真实文件输入控件有原「选择」按钮并仍绑定 `setNewSessionDirectory`，本轮未在系统文件夹对话框内继续确认；未点「创建窗口」。最终点击「取消」，界面恢复工作台、无弹窗；收尾磁盘 state 为 schema 11、4 工作区编号 `[1,3,5,9]`、`nextWorkspaceNo=10`、7 apps（files 1/editor 1/session 4/browser 1）、1 document、active #3。未验证 Windows/Linux/DSH Web。

## 0.19.0 结论

`0.19.0` 给出可持久化的工作区归属编号，并修复 Agent 自动终端与显式新建窗口丢失来源工作区的问题。schema 升至 **11**，旧状态只补编号与计数器；DSH 会话、终端和文档内容未改。

- **稳定编号**：`WorkPage.workspaceNo` 与 `WorkbenchState.nextWorkspaceNo` 持久化；创建/移到新工作区时递增，删除不回收、不改名不变化、状态恢复沿用原值。`validateState` 校验正整数、唯一性与 `next > max`，schema 1–10 迁移按页序补编号并保留原页 id、名称、layout/apps/documents。顶部标签显示 `#N` 徽标与可编辑名称；编号只服务显示、归属和还原，不关联 cwd 或 DSH Workspace。
- **归属规则**：`sessionWorkspaceLocation(state, sessionId)` 跨全部页面找真实 Session 窗口，其次找同 Session 的 `dsh-terminal` 窗口；控制器 `anchorPaneForSession(sessionId)` 与 reducer 共用它。`openDshTerminalWindow` 首先跨页去重；新建时接受明确目标页/placement，否则跟随 Session 当前所在页并放在其右侧。后台 `activate:false` 仅新增布局/app，保留 `activePageId`、`focusedPaneId`、`expandedPaneId`；没有拥有者且后台自动时不落活动页。官方 AgentTerminalOpener 与桥接自己的 roster watcher 都识别为后台，不互相抢焦点或复制；用户显式操作仍聚焦/显示。显式弹窗锁定打开时页，原生页 pending 打开保留目标页，浏览器弹窗回到来源页；placement 目标反查所属页，未知/失效目标不再静默落到活动页。文件侧栏在 await 前捕获来源锚点。
- **自动验证**：新增 `tests/windowOwnership.test.ts` 9 项和桥接/控制器/契约扩展。覆盖编号生命周期与恢复、schema 7–10 迁移、非法编号拒绝、后台终端归属与不抢焦点、重复自动通知惰性、Session 移动后跟随、旧终端留在用户拖到的位置、关闭 Session 后由终端兜底、无拥有者不落活动页、重启还原、弹窗目标/激活与 placement 反查。总计 **24 文件、235/235 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；`npm audit --omit=dev` 为 0。最终 Client **5,636.63 kB / gzip 1,782.35 kB**（仅既有 PDF.js `import.meta` warning）；`npm pack --dry-run` 为 **33 files（1,948,775 bytes packed / 6,156,309 bytes unpacked）**。
- **真实 DSH Desktop（macOS 0.3.0-rc.4）**：构建后通过 `plugin_manager set_plugin` 停用/启用 `include:agent-work-studio` 重载 Host 与 Client。原磁盘状态为 schema 10、4 工作区、8 apps（files 2/editor 1/session 4/browser 1）、1 document、modeEnabled true。迁移后磁盘 schema 11，页编号 `[1,2,3,4]`、`nextWorkspaceNo=5`，名称仍为 示例工作区 C、示例工作区 A、示例调研工作区、工作区 4；AX 实际标签显示 `#1–#4` 徽标。测试引导时切到 #3，随后切回原 #4，最终磁盘 activePageId 与备份相同；去掉 schemaVersion/workspaceNo/nextWorkspaceNo 后整个持久对象与验证前备份 JSON 逐字段相等（panes 8/apps 8/documents 1 相同）。临时验证备份 `.tmp/pre-workspace-ownership-state.json` 仅用于核对，未将旧 schema 回写。
- **边界**：未在真实运行中人工诱发一个新的 Agent-origin terminal roster 事件；官方 opener、桥接 watcher 分类、去重、跨页归属与 reducer 行为由单测/控制器模拟覆盖。本轮真实 UI 仅做重载迁移、标签显示与活动页恢复，未创建临时工作区/窗口；离开/重载会按既有语义重建本地终端/浏览器现场，不属于窗口来源路由。未验证 Windows/Linux/DSH Web；此前报告的内存审计仍为只读分析，本版未做内存重构。

## 0.18.1 结论

`0.18.1` 修复 0.18.0 稳定门户宿主引入的窗口拖放命中回归；持久化 schema 仍 **10**，无新增字段、迁移或 Host 改动，浏览位置保持修复原样保留。

- **根因与现象**：`probeDropTarget` 找到真实窗口或收起尾区后，仍用 `pageElement.contains(...)` 要求它位于 `.page-surface` 内。0.18.0 起窗口常驻在 `.pane-layer` 的按 `paneId` portal host 中，不在该页 DOM 子树里，所以指针拖动能够启动并显示跟随浮签，但拖到任何其他窗口上都不显示贴靠预览，松手也不移动。0.18.0 发布时未完成真实物理标题栏拖动，因此没有捕获这条回归。
- **实现**：命中解析抽到 `src/client/ui/dropTarget.ts` 的 `probeDropTarget`，支持注入 `elementAtPoint` 供纯单测。标签停留切换、四向分区、rAF 预览与 reducer 提交不变。真实窗格由 `[data-snap-pane-id]` 取目标 pane id，再以 `collectPaneIds(page.layout).includes(paneId)` 反查活动页；无页祖先的收起窗格尾区由 `data-blank-tail-id` + `kind='pane'` 反查所属页；`PageSurface` 内的分栏尾区继续校验 `pageElement.contains(tailElement)`；空工作区仍取 `.page-surface` 的整块矩形。非活动页、未知 pane 与被拖自身均不命中。不得恢复对 portal 窗格/收起尾区的页 DOM 包含判断。
- **自动验证**：新增 `tests/dropTarget.test.ts` 6 项：无页祖先的 portal 窗格命中并产生正确的右半预览；命中结果交给真实 `movePane` reducer 后实际重排；自身与惰性页目标忽略；portal 中收起窗格尾区按 pane 状态归属命中；页内 split 尾区仍命中、高度≤4px 忽略；工作区标签停留切换与空工作区填充保持。`tests/viewContracts.test.ts` 锁定 `dropTarget.ts` 不再包含 `pageElement.contains(paneElement)`，并检查面板仍调用 `probeDropTarget`。总计 **23 文件、222/222 通过**。
- **检查**：`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；最终 Client **5,633.61 kB / gzip 1,781.69 kB**，仅既有 PDF.js `import.meta` 警告。`npm audit --omit=dev --cache .npm-cache` 为 0 vulnerabilities；`npm pack --dry-run --cache .npm-cache` 为 **33 files（1.9 MB packed / 6.1 MB unpacked）**。
- **真实 DSH Desktop（macOS 0.3.0-rc.4）**：最终构建后用 Cmd+R 重新载入 renderer；不改 Host 或持久数据。在用户当前工作区「工作区 4」的右窗格标题栏按下并拖到左窗格上半部，确认出现「放入上半区」预览与高亮矩形；随后拖回原窗格释放，不提交布局变化。为验证真实提交，新建临时「工作区 5」，通过新建窗口对话框创建两个文件目录窗口；用系统指针从右侧窗格标题栏拖到左侧窗格下半部，截图显示目标窗格下半部预览与「放入下半区」，释放后截图显示目标窗口占上半区、被拖窗口占下方全宽，布局实际重排。随后关闭临时工作区和两个临时窗口；顶部只剩原有四个工作区并切回「工作区 4」。最终磁盘 `workbench-state.json` 核对为 **4 工作区、12 apps、2 documents、schema 10、modeEnabled true**，无临时窗口/工作区；未改写文档，也未留下临时文件。
- **边界**：本轮真实 UI 复核了 portal 普通窗格的目标预览、放弃与成功提交；收起窗格的 portal 尾区投放、跨标签停留切换后的投放由新增命中单测及既有 reducer/控制器测试覆盖，未在真实 UI 逐一重复。未验证 Windows/Linux/DSH Web。Cmd+R 会按预期重建网页视图，这是整页重载而非窗口拖动。

## 0.18.0 结论

`0.18.0` 修复工作台浏览器窗格在窗口移动、调整尺寸或重新排布后浏览位置回到顶部的问题。根因是布局树使用递归 React 子树，窗口重排/跨页移动会卸载并重建 `BrowserPane`，连带销毁原生 WebView guest。持久化 schema 仍 **10**，没有新增字段、迁移或 Host 路由。

- **实现**：`PaneView` 不再由递归 `LayoutNodeView` 直接渲染；布局叶子只输出空的 `.pane-anchor`。`WorkbenchPanel` 用稳定 `paneId` key 和 `createPortal` 把每个窗口渲染到 `PaneHostRegistry` 的宿主机，宿主机从创建起一直作为同一个 `.pane-layer` 的直接子节点存在；registry 只根据锚点读取/更新宿主的 `left/top/width/height`，不再把宿主在父节点之间搬动。非活动工作区宿主 `visibility:hidden`、`pointer-events:none`、`inert` 和 `aria-hidden`；切回活动页时恢复。全屏宿主覆盖整个 `.pane-layer`。分隔线拖动由 `state.pages` 更新触发 `useLayoutEffect` 同步，DSH 原生窗口/侧栏尺寸变化由 layer/锚点共享 `ResizeObserver` 同步。`visibleBlankTailForPane` 和拖放命中查询改为 `.pane-layer`。
- **自动验证**：新增 `tests/paneHosts.test.ts` 3 项（同一 host 在锚点变化间保持父节点不变并更新几何；全屏与非活动页的显示/inert 切换；清理只删除已关闭 pane 的 host）。`tests/layout.test.ts` 新增 `paneLeafTailPermissions` 权限测试；`tests/viewContracts.test.ts` 增加稳定 portal 层/几何同步/无移动宿主契约。最终 **22 文件、216/216 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；`npm audit --omit=dev --cache .npm-cache` 为 0 vulnerabilities；`npm pack --dry-run --cache .npm-cache` 为 **33 files（约 1.9 MB packed / 6.1 MB unpacked）**。最终 Client **5,633.35 kB（gzip 1,781.76 kB）**，仅既有 PDF.js `import.meta` 警告。
- **真实 DSH Desktop（macOS 0.3.0-rc.4）**：临时用本机 HTTP 服务提供带 `load: #N`、`scrollY` 实时 HUD 和点击后状态标记的长页面；建临时工作区并新建浏览器窗，再用「新建窗口」加入文件目录窗。先点击页面内按钮确认交互，再滚到 `scrollY=2803`。当时页面是 `load #2`。执行以下操作后，每次重新读取 AX/截图均为 `load #2` 且 `scrollY=2803`，交互页面未被重载：
  - 用窗口拖动把中间分隔线比例从 `50` 调到 `56`（浏览器宽度变化）；
  - 点 `收起窗口` 把浏览器卷到 36px 标题栏，再点 `展开窗口`；
  - 点 `全屏显示窗口` 让浏览器宿主覆盖整个工作台 pages 层，再 `退出全屏`；
  - 点浏览器标题栏的「移到新工作区」，把它从含文件目录的工作区移到单独工作区；
  - 切到仅含文件目录的工作区再切回浏览器工作区。
- **验证边界**：试图用物理指针从标题栏把浏览器窗拖到文件目录窗的另一半时，CUA 返回 `USER_ACTIVE`（当时桌面有其他用户输入），未执行该物理拖动；同样的 `movePane` 目标/落点算法与 portal 宿主已在跨工作区移动按钮及单测覆盖。CUA window-directed 的简化拖拽能调整分隔线，但未触发标题栏的 window pointermove 监听，因此不把它记为成功的真实拖动。没有在真实 UI 重新制造新的 `target=_blank` 或长按贴靠时序；未验证 Windows/Linux/DSH Web。先前临时 server 与 fixture 工作区已清理；验证进入第二版实现时发现第一版“移动 host 到停车场”会让 Electron guest 退出，已废弃并改为固定 layer + 坐标同步，本轮没有把第一版行为留在代码中。
- **恢复与清理**：验证使用的工作区 5（文件目录）、临时浏览器工作区以及 Node HTTP 测试服务均已关闭/停止。期间检测到另一个正在运行的 DSH 会话/用户操作同时切换活动工作区；反复重载/停启插件后，示例工作区 C 与示例工作区 A 两个原始工作区曾从持久状态消失（文档缓冲/paneUi 同失）。最终在停用插件、清掉旧 renderer 客户端后，用验证前备份原子恢复状态并让新客户端重新启动：当前持久状态为 **4 工作区**（示例工作区 C、示例工作区 A、示例调研工作区、工作区 4）、**12 apps**、**2 documents**、schema 10、workbench 模式开启；除并发期间切换后的活动工作区（大模型调研）外，与验证前备份逐字段相同。核对通过后已删除 `.tmp/workbench-state-0.18.0-pre.json`；Skills 捕获窗仍显示原有等待原页面提示，未改写用户文档/窗口布局。

## 0.17.0 结论

`0.17.0` 让工作台 Session 焦点与 DSH 原生 Session 状态/已读同步，并在每个工作台标题显示本工作区打开的 Session 的最强状态。持久化 schema 仍 **10**，未改 Host 路由、DSH 会话存储或用户文档。

- **实现**：`WorkbenchController` 的活动页焦点 Session 窗格（未收起、未被其他全屏窗格遮挡）经 `uiWorkspace.openSession` 镜像为 DSH `mainView`；焦点切到编辑器、文件、终端、浏览器或其他工作区时，用 DSH 当前版本内部 `uiWorkspace.clearMain()` 释放隐藏主引用并保持 `PANEL_KEY` 可见。退出工作台和卸载时恢复最近一次合法原生选择。`WorkspaceSessionStatusIndicator` 读取 DSH `useSessionStatus`/`useSessions`，按打开的 Session 窗格汇总：待批准/计划确认/提问 → warning（琥珀色 token），运行中/子代理运行 → 转圈，未读失败 → error 红，未读成功 → done 绿，均无 → 不显示。标题提示不持久化、不新增事件流，也不手调已读 `mark()`。
- **自动验证**：新增 `tests/sessionStatus.test.ts` 5 项、`tests/sessionStatusContracts.test.ts` 3 项；`tests/controller.test.ts` 新增 3 项并扩展为动态模拟 DSH 列表/mainView（启动清空隐藏主视图、聚焦镜像、失焦释放、切换 Session、收起/展开、切工作区、退出恢复、子代理父/模式路由）。最终 **21 文件、211/211 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；`npm audit --omit=dev --cache .npm-cache` 为 0 vulnerabilities。最终构建 Client **5,629.26 kB（gzip 1,780.52 kB）**，仅既有 PDF.js `import.meta` 警告；`npm pack --dry-run --cache .npm-cache` 为 **33 files，约 1.9 MB packed / 6.1 MB unpacked**。
- **真实 DSH Desktop（macOS 0.3.0-rc.4）**：停用再启用 `include:agent-work-studio` 载入最终 0.17.0 Host/Client，工作台保持正常可操作。放大的真实窗口截图确认顶部每个工作台标题的提示与 DSH 原生侧栏一致：`示例工作区 A` 标题的未读成功点与侧栏「未读 · 示例会话标题」对应（成功 token 在当前 camel/cognac 主题下呈深橄榄色，并非固定深色）；当前活动调研标题的 1.5s 转圈对应其运行中 Session／子代理（侧栏同时显示进行中/子智能体运行）；`工作区 4` 的 Session 空闲时无点，`示例工作区 C` 无 Session 窗口无提示。对运行中的 Session 窗格做了一次真实指针聚焦，界面保持正常、窗格焦点/标题提示无异常。
- **验证边界**：真实 UI 观察到的是上述运行中/未读完成/空闲的渲染与状态对应；没有在真实 UI 人为产生新的完成轮次或批准请求来逐帧观察自动确认、warning/error 状态；这些优先级、失败红点、子代理与焦点→确认/失焦停止的时序由状态派生测试和控制器模拟 DSH 列表覆盖。`clearMain` 是 DSH `0.3.0-rc.4` 的内部方法（源码/构建内名称已核对并做能力检测），不是公开类型成员；升级 DSH 后必须重新验证。DSH 内存阅读记录仍会在其宿主重启/状态插件重载时清空；宿主整页失焦仍由 DSH 自己抑制确认，工作台只镜像窗格焦点。
- **状态与清理**：本次只读取用户现有工作区和运行中的 Session，没有发送消息、审批、手动标未读或改写文档；重载后没有遗留错误界面或临时工作台。重载前把磁盘 `workbench-state.json` 备份到工作区 `.tmp`，验证后逐字段比较 **0 处差异**（4 工作区、10 apps、2 documents、活动页保持当前调研工作区）。验证用缩放截图、备份和其他临时文件已删除；未执行跨重启/Windows/Linux/DSH Web。

## 0.16.0 结论

`0.16.0` 在既有 `browser` 窗口上增加本地 HTML 预览模式；持久化 schema 升至 **10**，DSH Session/主题/原生视图与工作台布局算法未改。

- **默认行为与源码入口**：文件目录单击 `.html/.htm`、Markdown/行内预览/Session 本地 HTML 链接、新建窗口的已有文件选择均先进入工作台内预览，不再默认占用文本编辑器。预览工具栏「编辑源码」和文件右键「浏览器预览 / 编辑源码」提供显式源码入口；`openFileSmart`/`openLinkedFile` 复用工作区内同路径预览，否则从来源分屏；`openFileSource` 复用或新建编辑器并建立文档缓冲。HTML 预览不进入 `documents`，`setBrowserUrl` 对 `htmlPath` 窗口为 no-op。
- **Host 只读预览服务**：新增 `src/host/htmlPreview.ts` 的 `HtmlPreviewServer`；每个 `WorkbenchHost` 拥有随机 capability，按需绑定 `127.0.0.1` 随机端口；根按 HTML 真实父目录映射随机 `rootId`，生成的 URL 不含本机绝对路径。只接受 GET/HEAD，范围限该目录及子目录的非隐藏常规文件，拒绝 `..`、隐藏段、符号链接逃出根、目录列表和 >64 MB；目录只服务 `index.html/.htm`，无斜杠 308；支持单区间 Range 206/416。响应 `no-store`、`nosniff`、`no-referrer`。`WorkbenchHost` 增 `html-preview/open`、`html-preview/resolve`、`html-preview/open-external`，dispose 关闭连接并清空内存映射。预览仍由 DSH Desktop guest lease 的原生 `<webview>` 加载，随机端口 origin 与 DSH 不同。
- **保存并预览**：`WorkbenchController.flushDirtyDocument(path)` 仅对 ready 且 dirty 的缓冲抓取快照、写盘成功后才派发 `docSaved`；写失败保持 dirty 并抛错。文件树、编辑器本地链接、Session 文件链接、新建窗口进入 HTML 预览前调用它。HTML 编辑器 `openPreview` 在 dirty 时先等待 `save()` 返回 true，再请求同路径预览刷新并聚焦/创建预览；工具栏显示「保存并预览」或「浏览器预览」，保存失败保留错误 banner。
- **刷新与默认浏览器**：`htmlPreviewRefresh.ts` 提供按路径的瞬态订阅/通知；`BrowserPane` 在挂载/再次预览时向 Host 取 fresh URL，工具栏刷新对当前已加载页调用 `webview.reload()`，仅无 URL 或错误时重新取根 URL。预览工具栏隐藏地址栏/历史/密码，提供后退/前进/刷新、编辑源码与「用默认浏览器打开」；普通浏览器窗主按钮也改为默认浏览器（Host `browser/open-external` target `default`），旧 Edge UI 入口移除、Host 兼容 target 保留。预览的默认浏览器交接经 Host 把当前预览 URL 映射回真实 HTML（导航到 About 时打开 About），外部 HTTP(S) 交该 URL；`target=_blank`/guest open request 在预览中用 `html-preview/resolve` 打开第二个工作台预览，外部 URL 开普通浏览器窗，非 HTML 本地文件忽略（不让不可信页面自动启动外部应用）。
- **自动验证**：新增 `tests/htmlPreview.test.ts` 10 项覆盖静态服务（相对资源、目录 index/308、HEAD/Range、磁盘更新立即反映、无缓存与安全响应头、隐藏/路径穿越/编码斜杠/逃逸 symlink/错误 token/POST/大小拒绝、dispose 关闭）、Host 三路由、本地/当前页/外部 URL 交接、状态默认预览/同路径复用/收起恢复/不同路径独立窗口/显式源码创建/非法 spec 与持久化拒绝/刷新事件。扩展 `fileKinds`、`controller`（flush 成功/干净 no-op/保存失败保持 dirty）、`sidebarBridge`（HTML 资源经 openLinkedFile）、`viewContracts`（预览 UI/Host/服务边界）并更新 schema 断言。最终 **19 文件、200/200 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；`npm audit --omit=dev --cache .npm-cache` 0 vulnerabilities。构建 Client 5,619.76 kB（gzip 1,778.96 kB）；`npm pack --dry-run --cache .npm-cache` 为 33 files（约 1.9 MB packed / 6.1 MB unpacked）。
- **真实 DSH Desktop 0.3.0-rc.4（macOS）**：先把原 schema 9 状态备份到 `/tmp`，停用并重新启用工作台插件以加载新 Host/Client。在 `test-results/html-preview-fixture` 放临时 HTML/CSS/JS/SVG。新建临时「工作区 5」和以该目录为根的文件目录窗口；单击 `index.html` 默认在右侧打开 `HTML 预览 · index.html`，AX URL 为 `http://127.0.0.1:<随机端口>/html-preview/<随机 token>/<随机根>/index.html`。实际显示蓝底、卡片阴影、SVG 标志与脚本执行后的「脚本已运行」；点击页面按钮从「点击计数：0」变为「点击计数：1」。同标签链接进入 `about.html`；刷新按钮保持并重载 About，后退回到 index 且脚本/计数重置为 0。
- **真实链接/窗口/源码操作**：从 index 点击 `target=_blank` 的「新窗口打开弹窗页」后，右侧列出现第二个 `HTML 预览 · popup.html` 窗口并显示弹窗内容；关闭该临时窗口后保留 index 预览。点击预览工具栏「编辑源码」在预览下方分屏打开 `index.html` 编辑器，工具栏为「浏览器预览」（无 HTML 默认应用按钮）。把源码改为新的有效 HTML 后显示「未保存更改」且按钮变为「保存并预览」；点击后状态恢复「已保存」，预览立即显示新标题 `Edited in source editor` 和新段落。文件树右键 `index.html` 显示「浏览器预览 / 编辑源码」菜单。全程未发送会话消息、未改写示例工作区 A 文档。
- **清理与状态**：未在真实 UI 点击会启动外部默认浏览器的「用默认浏览器打开」按钮；其本机路径映射、无 shell 默认应用命令和失败传播由 Host 测试覆盖。真实 UI 关闭临时编辑器、两个预览和文件目录窗口，删除临时「工作区 5」，切回原 `示例工作区 A` 活动工作区并删除 fixture。最终磁盘状态 schema 10，4 工作区（示例工作区 C、示例工作区 D、示例工作区 A、工作区 4）、8 apps、2 documents；除 schemaVersion 9→10 外，与备份的持久字段仅一个原有文档的 `paneUi.documentScrollTop` 从 1815 变为 1806（活动页/布局/窗口/文档/路径均一致），无临时 fixture 条目/文件。
- **边界与未重复验证**：预览页面运行脚本/联网与浏览器同权限，且可通过 GET 读取 HTML 所在目录内非隐藏文件；不提供服务端执行/POST、根绝对 `/assets`、自动热更新或沙箱内任意文件只读；不要用来运行不可信 HTML。未验证 Windows/Linux/DSH Web、DSH 完整退出重开后的跨重启预览、外部默认浏览器实际启动/其 profile 行为、屏幕阅读器逐项/性能基准；未做实际鼠标拖拽到分隔线等 0.16.0 未改功能回归。备份/临时 fixture 已清理，未保留测试账号或临时 URL。

## 0.15.1 结论

`0.15.1` 修复 0.15.0 之后的 5 个界面交互问题；持久化 schema 仍为 **9**，布局算法、文档格式、会话数据与 DSH 原生视图未改。

- **收起焦点框**：`PaneView` 在 `collapsed` 时给 `.pane-focus-ring` 内联 `inset: '0 0 auto 0'; height: 36`，只包住标题栏；不再覆盖 `pane-frame` 内标题栏下方的 `BlankTail`。展开/全屏时仍为 `inset:0` 覆盖整个窗格。
- **全屏恢复**：根因是 0.15.0 为焦点环给 `.pane-frame` 添加 `position: relative` 后，全屏的绝对定位仍写在 `.pane-slot` 上，只能相对原网格槽铺满。现将全屏 `position:absolute; inset:0; zIndex:30; width:auto; height:auto` 移到 `.pane-frame` 的 `frameStyle`，以已定位的 `.page-surface` 为包含块；`.pane-slot` 只留收起几何。全屏按钮状态与 Esc 退出 reducer 未改。
- **新建窗口说明与位置**：左侧类别按钮文本容器 `.new-window-category-text` 获取 `flex:1; min-width:0`，小字提示 `white-space:normal; overflow-wrap:anywhere` 自然换行；位置网格中心由 `aria-hidden` 标题截图改为 `role=radio` 的「自适应」按钮（`data-testid="new-window-placement-auto"`）。`PlacementDirection = InsertionZone | 'auto'`；选自适应时普通创建的 `placement` 为 `undefined`，`createWindow` 省略该字段、`openNativePageWindow` 传 `undefined`，reducer 走非 focus 的 `layoutAcceptingNewPane` → `chooseInsertionSlot`。空工作区与空白尾区仍强制 `fill`/`blankTail`；副标题与位置说明同步切换。
- **Session 分组默认折叠**：`NewWindowDialog` 改存 `expandedGroups`（初始空 Set）；`expandedGroups.has(group.key)` 决定 `aria-expanded` 与是否渲染子列表，点击组头切换；搜索输入非空时加入全部组 key 自动展开，清空后保留展开集合。选择器仍用 `pickerSessionSignature` 窄订阅，状态仅弹窗局部。
- **自动验证**：`tests/viewContracts.test.ts` 新增/更新 36px 焦点框、换行与自适应控件/无 placement 分派、默认折叠集合、全屏定位包含块和小字换行断言；`tests/workbench.test.ts` 新增 `createWindow` 无 placement 与显式 `chooseInsertionSlot` 同几何结果断言。最终 **18 文件、187/187 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过。版本号 package/lock 升至 **0.15.1**。
- **真实 DSH 桌面验证（macOS 0.3.0-rc.4）**：截图中新建窗口左侧「编辑器 / 终端 / 浏览器」等说明已在图标右侧换行，不溢出；弹窗中心为「自适应」radio，选中后 `aria-checked=1`、副标题变为「新窗口将自动选择当前工作区中的合适位置。」且位置说明变为自动尺寸/比例文案；点「取消」关闭。Session 类别下三个工作区分组（AgentWorkStudio 1、示例工作区 A 5、未分组 8）均 `expanded=false`，点击 AgentWorkStudio 后展开并显示实际 Session 选项。全屏：点击文件目录「全屏显示窗口」后，目录窗格从 x≈222 扩展到 x≈1986 覆盖整个工作区，按钮变为「退出全屏（Esc）」；点击后恢复原四窗格布局；无窗口新增或删除。收起：收起独立右列 README.md 后 AX 名称变为「…窗口，已收起」，截图显示 36px 标题栏焦点框仅围住标题栏，下方空白尾区及「新建窗口到此处」未圈入；点击展开后恢复原内容/布局。
- **状态与边界**：验证仅使用运行时收起/全屏、弹窗开关与测试提交前取消，最终界面和窗口数量恢复；未发送会话消息、未改写文档、未改持久布局或 schema。本轮未重新做性能采样、帧级量化、Windows/Linux/DSH Web 或完整重启验证。

## 0.15.0 结论

`0.15.0` 针对真实工作台（含多个上万 DOM 的 DSH 会话）做渲染与交互性能优化，并补回不触发布局的轻量过渡。持久化 schema 仍为 **9**；未改布局算法、数据格式或 DSH 原生视图。

- **订阅隔离**：`WorkbenchContext` 只保留稳定动作/服务，不再携带整份 `state/sessions/workspaces/theme`。`useWorkbenchState(selector)` 用 `useSyncExternalStore` 缓存派生切片，切片相等不重渲染；`PageSurface`、`PaneView`、`EditorPane`、`FilesPane`、`ImagePane`、`DocumentPane`、`TerminalPane`、`DshTerminalPane`、`BrowserPane`、`PdfViewer`、`SpreadsheetViewer`、`SessionWindow`、`NativePageWindow` 按需 memo。重命名等易变 chrome 单独 context，避免波及 DSH 内容。
- **DSH 实时 store 窄选择**：顶层不再订阅读取整个 sessions/workspaces/theme。`SessionConversationView` 只选 shell phase/openState/activeTargets 布尔值；`PaneView` 将标题和目录合成单原语 selector；终端主题单独订阅；新建弹窗用 `pickerSessionSignature` 只跟踪可见选项字段，忽略 token/usage/updatedAt/ids 顺序抖动且 `useMemo` 依赖签名。`SessionWindow` 通过新增的 `subscribeSessionReference` 侧通道在引用获取/释放时更新，修复移除全局 sessions 订阅后等待引用无法重渲染的回归。
- **减少不必要渲染和存储**：`EditorPane`/`FilesPane`/`ImagePane`/`PdfViewer`/`SpreadsheetViewer` 读取当前 `paneUi` 用于恢复/保存但不订阅自身写回；CodeMirror 外部值回写避免多余 `doc.toString()` 并由 ref 比对，用 `applyingExternalRef` 抑制程序化回写触发重复 onChange，选区持久化 120ms 合并。拖分隔线按 rAF 合并比例提交，窗口拖动按 rAF 合并命中/预览；关闭窗口在脏文档确认后直接派发 `closePane`，不再等 150ms 淡出；仅持久化字段变化才安排落盘，焦点/收起/全屏/终端 cwd 等运行时变化不写盘。
- **布局/绘制隔离**：非活动 `.page-surface` 使用 `content-visibility:hidden`；被收起或被其它全屏窗格遮挡的 `.pane-body` 立即内联 `contentVisibility:hidden` 且不卸载内容；动态收起/全屏几何与焦点边框改为元素内联样式/独立小覆盖层，不再给含上万节点的 `.pane-slot`/祖先增删状态类。移除网格轨道/flex 高度/FLIP 整窗过渡，移除对话框 `backdrop-filter`；空白尾区不再在 `useLayoutEffect` 中读 `getBoundingClientRect`，改由 CSS size container `@container` 决定按钮显示，零/矮尾区不产生可聚焦按钮。
- **补回轻量动画**：保留/新增焦点框 140ms 淡入、空白尾区 180ms 轻微下落淡入、窗格重新显示 160ms 内容淡入（整块不缩放）；标题栏位置变化只在 34px 标题栏上做 180ms `translate → 0` WAAPI FLIP，网格和正文仍一步到位。`prefers-reduced-motion` 关闭所有相关动画；旧菜单/弹窗/分组出现动画保留。所有新动画仅 opacity/小元素 transform，不再对 1.4 万节点正文做逐帧高度/缩放布局。
- **自动验证**：`src/client/perfProbe.ts` 临时探针已完全删除，无 `__awsPerf`/`data-chat-flow`/诊断样式留在最终构建。测试 **18 文件、184/184 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过。新增 `tests/controller.test.ts`（引用订阅通知、仅运行时变更不落盘）、`tests/sessionChoices.test.ts`（签名忽略流式统计/排序抖动、标题变化触发）；更新 `viewContracts` 锁定隐藏内容、内联状态、无强制布局、轻量动画、即时关闭和选择器隔离。
- **真实 DSH 量化（macOS 0.3.0-rc.4，方向性数据，非固定基准）**：优化前已打开 DevTools 且两会话活跃时，5s 采样约 36k DOM（34k 位于 aws-root）、JS 堆 636MB、389 帧、平均 12.9ms/p99 253.9ms/max363.3ms、14 次长任务合计 2281ms；仅做订阅/memo 后约 475MB、480 帧平均 10.4ms/p99 187.2ms、8 次合计1775ms。流式输出量每次不同，此对比只用于定位。
- **重启后干净构建采样**：用户重启 DSH 清掉宿主旧状态后，工作台组件在稳定流式期间的重渲染计数为 0（实时更新只进入 DSH 会话内部）。5s 采样约 33k–37k DOM、JS 堆 173–193MB、806–820 帧、平均 6.1–6.2ms、p95 6.7–6.8ms、p99 6.8–6.9ms、最大帧 24.2–60.6ms，长任务 0–1 次（0 或77ms）。之后修改动画未保留探针，未重复测该指标。
- **交互热路径**：在活跃长会话旁用同一真实 pane 反复收起/展开并与 no-op 点击对比。去掉 BlankTail 的同步测量后，非 no-op 点击处理同步耗时约 0.1–0.5ms，Promise/React 微任务约 1.7–6.4ms（no-op 约0.2–0.3ms）；展开/收起后的首个 rAF 在约35–62ms，no-op 约2–8ms。同步计时已达到毫秒级，但帧级在另一条会话流式追加、待布局尚未提交时仍会等待其样式/布局（另有偶发24–36ms空闲帧尖峰）。隔离实验显示该帧延迟来自活跃左侧会话的待布局：临时把左会话正文 `display:none` 时收起布局降至约8ms，`contain:*` 或仅隐藏可见性没有改善。未采用注入的 `content-visibility:auto`（测试中的滚动高度估计变化且交互未见收益），最终产物不含该规则。以上交互计时在移除强制布局后、补回标题栏 transform FLIP/轻量淡入前测得；最终动画构建只做了类型/测试/加载目视，没有重新做帧级计时。
- **边界/清理**：没有做逐帧录屏、Windows/Linux/DSH Web 或完整重启后的重复压测；长会话滚动、拖拽/调整比例合并的端到端人工指针复验未在最终动画构建上重新做完；旧 0.14 真实验证记录保留如下。所有临时 collector、备份/日志、探针与注入样式均已删除；未回改用户在验证期间自行切换/关闭的窗格，最终持久化 schema 9、3 工作区、8 apps、mode enabled、用户原活动工作区。

## 0.14.0 结论

`0.14.0` 修正原位收起的纵向空间分配，新增真正可用的空白尾区，并固定新建窗口弹窗外框。持久化 schema 仍为 **9**；临时收起、空白尾区与弹窗尺寸不落盘。

- **不再留多余高度**：0.13.0 的嵌套 flex 布局在仅剩一个展开子项时保留旧 `flex-grow`，实际还会留下空档。0.14.0 把分割容器改为显式 CSS Grid；纵向网格把已完全收起的子树固定为标题栏像素高度，其余展开子项共享所有剩余高度。只剩一个展开子项时归一为 `minmax(0,1fr)`（旧 `0.5fr` 在单轨时只拿一半），两子项均展开时仍各用原 ratio；横向分割始终保留原列宽并拉伸到满高。视觉结果：收起底部窗口后上方窗口占满其上方全部高度，标题栏贴至列底；收起顶部/中间/全列同理。
- **可用空白尾区**：仅当一个纵向区域没有任何展开窗口时，空白才保留为尾区。DOM 中只有真正可见的尾区才显示「新建窗口到此处」按钮（`ResizeObserver` 判断高度 ≥48px；零高度固定轨内不产生键盘焦点）。独立收起叶子的尾区位于该窗口标题栏下方；整列全部收起时，列级尾区位于所有固定标题栏之后。空白尾区是拖动投放目标（`data-blank-tail-kind/id`），拖动到此处显示整块预览与「填入下方空白区域」。
- **在尾区新建/移动**：点击空白尾区或提示按钮打开既有新建窗口弹窗，带 `blankTail` 位置，不显示四向分割；提交时 reducer 把新窗口包在旧标题栏子树下方，旧子树固定标题栏高度、新窗口占满剩余高度。顶部全局新建若当前焦点是有可见尾区的已收起窗口，也会自动以该尾区为目标。拖动已有窗口至尾区派发 `movePaneToBlankTail`：从源位置移除（跨页可移动），包到目标标题栏栈下方并展开；若拖动的是一个已收起窗口，会从 `collapsedPaneIds` 移除使其在落点展开。目标未完全收起、目标是拖动源自身/包含拖动源的子树时拒绝，源结构与其它列不变。普通四向拖动/贴靠不变。
- **固定新建弹窗**：`.new-window-dialog` 固定为宽 `min(790px, 100%)`、高 `min(680px, calc(100vh - 48px))`；≤760px 使用 `min(680px, calc(100vh - 20px))`。`.aws-dialog` 仍为通用样式，只影响 NewWindowDialog。Body 为 `grid` + `min-height:0`；左侧栏与右侧设置滚动区独立 `overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin; scrollbar-gutter:stable`。短内容自然留白，长内容只滚动内部，标题栏/底栏/「新建位置」保持不动，弹窗不因切换类别或出现错误改变尺寸。
- **实现文件**：`layout.ts` 的 `splitGridTracks` 与 `insertPaneInBlankTail`；`PageSurface.tsx` 的递归 `allowLeafTail`/列级 `BlankTail` 与网格模板；`PaneView.tsx` 的 `pane-frame` 及叶级 `BlankTail`；新增 `BlankTail.tsx`；`WorkbenchPanel.tsx` 的尾区命中、自动定位与新弹窗状态；`workbench.ts` 的 `createWindow` 尾区 placement 与 `movePaneToBlankTail`；`NewWindowDialog.tsx` 的 `blankTail` 位置文案；`styles.css` 网格、尾区和固定弹窗规则。schema/validateState 未改。

## 0.14.0 自动与真实 DSH 验证

- **自动验证**：新增/扩展测试共 **181 项、18 个文件，全部通过**。`layout.test.ts` 锁定单轨归一为 `1fr`、空尾行、横列不变、`insertPaneInBlankTail` 对叶子/整列插入及拒绝未收起目标；`workbench.test.ts` 覆盖在叶尾/列尾创建窗口、把已收起窗口移入其它尾区并展开、拒绝非整列收起/自身/包含源；`viewContracts.test.ts` 锁定尾区数据属性、指针命中、弹窗固定尺寸、滚动与留白 CSS。`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；`npm audit --omit=dev` 0 vulnerabilities；`npm pack --dry-run` 32 files（约 1.9 MB packed / 6.0 MB unpacked）。
- **真实 DSH Desktop（macOS 0.3.0-rc.4）**：
  - 收起「整体设计」后，同列上方 Session 自动占满至列底（实际测量容器 1332px：展开窗 1287px + 分隔 9px + 收起标题 36px，总和 1332px），不再留空；收起独立右列 README 后，标题栏高 36px，下面剩余 1287px 显示为尾区。
  - 在 README 尾区点击真实「新建窗口到此处」，弹窗副标题与位置提示均为填入下方空白区；选择「编辑器 → 空白文档」创建后，README 标题栏保留顶部 36px、空白编辑器实际占满其下 1287px。关闭该临时编辑器后尾区与创建按钮重新出现，README 仍保持收起。
  - 收起左列两个堆叠 Session 后，两条标题栏按原顺序保留在顶部、各 36px，列级尾区出现；从该尾区创建临时空白编辑器后，新窗口位于两条标题栏下方并占满剩余 1242px。关闭临时窗口后两个标题栏和尾区恢复；随后恢复两个原窗口。测试没有留下新建窗口或文档。
  - 打开新建窗口弹窗，AX 外框边界在所有六类（文件目录/编辑器/终端/Session/浏览器/DSH 页面）切换前后均为 790×680；短内容页下方留白、底栏和位置区不动；Session 长列表在独立滚动区中。
  - 验证中构建后的 DSH 运行时热加载了新客户端；调试期间临时诊断输出已移除并重新构建，最终页面无调试文本。验证末用户切换到其它工作区/会话，未覆盖用户操作。
- **未在真实 UI 逐项重复**：物理指针拖拽到空白尾区的完整手势未人工完成，投放命中、预览与 reducer 迁移由代码契约和单测覆盖；跨工作区尾区移动、多层嵌套混合收起仅单测覆盖；Windows/Linux/DSH Web、完整退出重开 DSH 未人工复验。动画改为网格轨道/标题槽过渡，未做逐帧量化。

## 0.13.0 结论

`0.13.0` 把窗口的收起落点从原提案的底部任务栏改为**原位向上收起**，并重排新建窗口的 Session 选择器。工作区持久化 schema 仍为 **9**。

- **原位收起**：标题栏新增收起按钮，右键菜单提供同一操作。收起后窗口留在原位置和原列宽，标题栏以下内容卷起；只有标题栏可见。上下堆叠时同一列的其它窗口占用释放的高度；左右并排时保留各列宽度，其余列不被横向重排。全部收起时标题栏按原布局留在顶部。再次点击标题栏、向下箭头，或从侧边栏重新打开对应已打开窗口时恢复。
- **不丢窗口状态**：收起不派发 `closePane`/`deletePage`，不卸载内容；`pane-body` 保持挂载并被 `inert`/`aria-hidden` 禁用交互。终端、浏览器、Session、编辑器以及未保存文档不因收起而销毁。关闭窗口/删除工作区会清理对应的临时收起 id。
- **动画**：切换收起时 `PageSurface` 临时加 `is-collapse-animating`（230ms 后移除），CSS 用 200ms 同时过渡纵向高度、列内 `flex-grow/flex-basis` 和内容透明度；拖动分隔线的尺寸变化不套该过渡。`prefers-reduced-motion` 下不应用过渡、不执行 FLIP。未做逐帧录屏或帧耗时量化。
- **命名与全屏**：原有「展开窗格/收起窗格」易与新功能混淆，改名「全屏显示窗口/退出全屏」并保持原全屏行为；已收起的窗口不能再进入全屏，先展开恢复。单次点击普通标题栏仍是全屏切换，单击已收起标题栏则展开。
- **临时状态**：`WorkbenchState.collapsedPaneIds` 与 `expandedPaneId/focusedPaneId/terminalCwds` 一样仅在当前进程内，不进入 `PersistedWorkbenchState`；`toPersistedState` 排除，`fromPersistedState` 初始化为空。没有 schema 变更或迁移。滚动/布局不会因写入收起状态而改写持久布局。
- **Session 选择器**：新建窗口 → Session → 已有 Session 现在按 DSH Workspace 分组；工作区顺序取 `useWorkspaces` 快照的 `items`，置顶优先、其余按 `updatedAt` 降序（id 作为确定性平局规则），不属于任何 Workspace 的可用会话归「未分组」，无可见会话的工作区不显示。点击组头切换 `aria-expanded`/子列表；搜索标题或 id 时自动展开，再输入继续展开，清空后保留折叠选择。无可用 Session 时禁用已有入口。`buildSessionChoiceGroups` 是纯函数，真实 hook 不存在的环境退化为「未分组」。
- **可见性规则**：过滤 `origin:'subagent'` 和 `origin:'side'`，不提供它们作为已有选择；同时沿用 DSH 侧边栏默认可见范围，不显示 `blank:true` 的空白占位会话和已归档会话（`archivedSessionIds`）。这与用户只明说的两种 origin 相比多了两项同侧边栏对齐的过滤；新建空白会话继续走「新建 Session」分支。已打开但被过滤的窗口仍保留，不会因此被关闭。

## 0.13.0 自动与真实 DSH 验证

- **自动验证**：新增 `tests/sessionChoices.test.ts`（3 项：origin 过滤、工作区顺序/空组隐藏/置顶与最近更新排序、无快照退化与标题回退）；扩展 `tests/layout.test.ts`（3 项：单叶/列堆叠/行取最大值及嵌套列收起高度）、`tests/workbench.test.ts`（3 项：收起不改布局、已打开 Session 再选会恢复、关闭/删除清理）、`tests/viewContracts.test.ts`（2 项：原位收起契约、工作区分组选择器契约）。最终 **18 个测试文件、174/174 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；`npm audit --omit=dev` 0 vulnerabilities；`npm pack --dry-run` 32 files（约 1.9 MB packed / 5.9 MB unpacked），含新 client 输出且无旧远程浏览器产物。
- **真实 DSH Desktop（macOS 0.3.0-rc.4）**：新构建加载到运行中的工作台后，在用户现有「示例工作区 A」工作区做不保存布局变更的交互验证：
  - 对 `README.md` 窗口点击「收起窗口」：按钮变为「展开窗口」并带 `aria-expanded=false`，窗口无障碍名称变为「README.md 窗口，已收起」，屏幕只留顶部标题栏、正文不可见；点击该标题栏后恢复正文、按钮与名称回到展开态。右侧列仍保留原宽度，未横向挤动文件目录或左侧 Session。
  - 对上下堆叠中位于下方的「整体设计」点击「收起窗口」：上方 Session 窗口扩展占满释放出的纵向高度，下方只在原列底部保留一条标题栏；点击该窗口的「展开窗口」后两窗恢复验证前高度。两次测试后收起列表为空，没有创建/关闭窗口或改写文档。
  - 打开「新建窗口 → Session」：实际显示工作区分组及 Session 子项，组头点击后 `aria-expanded=false`、子项消失，再次点击恢复；组数/会话数与 DSH 侧边栏可见项一致（例如无可见项的 `demo-plugin` 被隐藏，`插件示例仓库` 只列 7 个非归档/非空白项，`示例工作区 A` 为 5 项）。过滤后的计数是在排除归档与空白占位后观察到的。最后通过「取消」关闭弹窗，未创建窗口或保存表单。
- **未在真实 UI 逐项重复的**：Origin 过滤的隐藏项、已归档与空白过滤、无可见 Session 时入口禁用由纯函数/契约测试覆盖；当前 UI 没有单独展示被隐藏项以便逐项点名。未做动画逐帧录屏、多窗口同时收起的真实交互、全屏中收起、拖拽同时收起、跨工作区切换后的真实收起、Windows/Linux/DSH Web；跨进程重启后收起清空由持久化单测覆盖，未人工完整退出重开 DSH。`useWorkspaces` 是 DSH 全局 StandardProps 的版本适配接口，升级 DSH 需复验。

## 0.12.0 结论

`0.12.0` 在 0.11.1 的 DSH 原生 WebView 浏览器上增加了工作台自己的浏览历史、本地加密密码库和显式填充；**没有实现持久 Cookie、Cookie 管理或自动提交登录**。

- **历史**：工具栏「历史」显示 Host `browser/history.json` 的顶层访问记录（URL、标题、时间），支持搜索、单条删除、清空和点击打开。真实使用中此前 0.11.0 的同格式历史条目与新的 fixture 条目同时出现；搜索可筛选，删掉 fixture 后原条目仍在。只记录工作台浏览器窗口，不含 DSH 官方侧栏或外部 Edge；完整 URL/查询串会落盘，不进入工作区 state、Session 或模型上下文。
- **密码库**：工具栏「密码」支持新增、编辑、显示/隐藏和删除。Workbench Host 把记录写为 AES-256-GCM 密文（`browser/credentials.gcm.json`，`0600`）；随机主密钥由 macOS 登录 Keychain 中工作台专用条目保护，不读取 Edge 的 Login Data 或 Edge 的 Keychain 条目。列表响应只有来源、用户名和更新时间，密码只在显式查看或填入时取回。旧的 0.11.0 密码库文件/Keychain 条目沿用同一格式与目录，不并存第二份库。
- **显式填充**：当前顶层来源与密码记录完全一致时才启用「填入」。点击后 `BrowserPane` 重新用 `<webview>.executeJavaScript` 读取 `location.origin`，再取回单条密码并用原生 value setter + `input`/`change` 事件写用户名、密码；脚本检查和填写时都核对来源，不调用 submit/click。真实 DSH 0.3.0-rc.4/Electron 44.11.5 上已确认可用：测试页面自己的监听器显示“输入事件已触发：用户名 5 字符 / 密码 17 字符 / 未提交”。仅支持普通顶层表单；跨域 iframe、Shadow DOM、自绘登录框、验证码、2FA/Passkey、复杂多步流程不保证。`executeJavaScript` 是 Electron webview 的标准能力，不是 DSH 的公开 browser bridge API，升级 DSH 后须复验。
- **Cookie 边界**：仍采用 DSH 按工作区共享的进程内临时分区；DSH 退出即清除。没有导出/注入 Cookie、持久 profile 或登录态快照。

## 0.12.0 自动与真实 DSH 验证

- **自动验证**：新增 `tests/browserData.test.ts`（8 项，覆盖历史去重/搜索/删除、加密落盘/明文不落盘/文件权限、换密钥 fail-closed、Host 路由、0.11 历史文件复用），`viewContracts.test.ts` 增加 2 项显式来源匹配、不自动提交、Host/Keychain 路径的契约断言。**17 文件 163/163 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；`npm audit --omit=dev` 为 0 vulnerabilities；`npm pack --dry-run` 为 32 files（1.87 MB packed / 5.93 MB unpacked），包内包含新的 Host 数据模块且没有 `remoteBrowser`/`BrowserSurface` 产物。
- **真实 DSH Desktop（macOS 0.3.0-rc.4，Electron 44.11.5）**：把最终 0.12.0 构建装入并重新启用插件后，在原本空白的「工作区 4」新建浏览器打开临时本地页 `http://127.0.0.1:47824/`。历史按钮列出「AWS 登录验证」及 0.11.0 留下的 B 站历史，按标题搜索只剩前者；通过真实 UI 删除 fixture 条目后旧条目保留。密码页用真实表单新增一条本地假登录，列表只显示来源和用户名；显示/隐藏、编辑入口、填入和确认删除均走真实 UI。点「填入」后页面的 input 监听文本变为「输入事件已触发：用户名 5 字符 / 密码 17 字符 / 未提交」，对话框提示填入成功；没有提交表单。测试后删除了假登录和 fixture 历史、关闭浏览器、停止临时 server，并切回验证前的活动工作区；没有改写用户其它窗口/文档，旧 0.11 历史保留。
- **未在真实 UI 重复的**：编辑表单的完整提交保存由共用保存接口/存储更新测试覆盖，本轮真实 UI 只打开了编辑入口并取消；没有完整退出并重新启动 DSH Desktop 后人工读取，跨 Host 实例的持久性由 `BrowserProfileStore` 重新打开的测试与最终实际磁盘文件覆盖。未验证 Windows/Linux、DSH Web、旧 DSH 版本；未尝试不存在的持久 Cookie 能力。

## 0.11.1 结论

`0.11.1` 撤回 0.11.0 的独立无头 Edge 浏览器，恢复 0.10.0 的 DSH 原生 WebView 浏览器；其余工作台能力与 schema 9 不变。

- **回退原因（已复现）**：0.11.0 写死单倍截图/低质量 JPEG，并在窗口大于初始 1024×720 后继续用旧截图上限；同一次探针中 1400×900 视口只收到 1024×658 的位图再铺满画布。鼠标坐标按位图像素换算却作为 CSS 视口坐标发送：视觉上悬停 `(1100,150)` 页面实际收到 `(805,110)`，悬浮菜单不触发；点击 `(1075,730)` 实际点中 `(786,534)` 的另一个控件。关闭探针确认 `closeBrowser` 后页面数归零但 Edge 进程仍活，重新打开复用同一 PID；生产态也见到 0 个浏览器窗格时后台 Edge 仍有 B 站页面与音频服务子进程。只改参数无法消除浏览器原生浮层缺失，且重新设计帧/坐标/生命周期超出小修范围，因此整体撤回。
- **恢复内容**：恢复 `BrowserPane` 的 DSH guest lease、工具栏/错误态/Edge URL 交接和 0.10.0 样式；删除 `RemoteBrowserManager`/`browserStore`/`vaultKey`、canvas `BrowserSurface`、`BrowserDataDialog`、`src/shared/browser.ts`、远程浏览器 Host 路由与帧流、数据管理入口和 0.11.0 专用测试。`scripts/` 不启动浏览器。工作台状态没有改写，仍为 schema 9。
- **保留数据**：0.11.0 期间保存在 `~/.dsh/agent-work-studio/browser/` 的 `history.json`、profile 与可能存在的密码库未删除；0.11.1 当时不读取它们。0.12.0 已复用同格式历史/密码库并继续忽略旧 `profile`，见上文 0.12.0 结论。0.11.1 当时浏览器回到「仅持久化最后 URL；Cookie 随 DSH 进程；无历史/密码管理/自动填充」的 0.10.0 行为。
- **0.11.1 自动验证**：恢复后的测试集 **16 文件 153/153 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check` 通过；`npm audit --omit=dev` 为 0 vulnerabilities，`npm pack --dry-run` 为 29 files（1.85 MB packed / 5.87 MB unpacked，包含保留的调研文档，无远程浏览器实现文件）。构建前清理输出目录，确认旧的 `out/host/remoteBrowser.js`、`browserStore.js`、`vaultKey.js` 不再存在，避免链接目录带着旧 Host 产物。
- **真实 DSH 验证**：见下文「0.11.1 真实 DSH 复验」；0.10.0 的原始验证细节保留作基线。

## 0.11.1 真实 DSH 复验

- 用 0.11.1 的最终构建停用并重新启用 `dsh-agent-work-studio`，再重载 DSH renderer；原工作区窗口/文档仍在，schema 仍为 9。旧 0.11.0 遗留的专用 headless Edge 进程（只使用 `~/.dsh/agent-work-studio/browser/profile`）已在确认没有浏览器窗格后停止。
- 在原本空白的「工作区 4」用「新建窗口 → 浏览器」打开临时本地 HTTP 页 `http://127.0.0.1:47823/`。窗口实际显示 DSH 原生 `<webview>`：标题 `浏览器 · 127.0.0.1`、地址栏 URL、页面中文正常清晰渲染，状态栏为「DSH 隔离会话 · 不共享 Edge 登录」。
- 真实网页按钮「点击验证」通过可访问性点击后，原页文本由「等待点击」变为「点击成功」；对仅带 CSS `:hover` 规则的「悬停验证」目标做一次点击后，页内悬浮提示「悬浮菜单已显示」出现（不是 canvas 画面）。随后关闭该窗口返回「空白工作区」，schema 状态为 7 apps、0 个 browser app，未留下工作台专用 headless Edge 进程；临时 HTTP server 已停止，并切回验证前的工作区。
- 这轮只复验回退主链路与关闭行为；0.11.0 的远程浏览器专项测试已随实现删除。0.10.0 的完整历史真实验证（example.com、后退/前进、target=_blank、整页 reload 恢复等）见上一节，未在 0.11.1 重复全套。

## 0.10.0 结论

`0.10.0` 新增工作台内嵌浏览器窗口，并把「使用 Edge 已保存账号/密码」限定为**安全交接 URL 到 Edge**，不读取 Edge 数据：

- **浏览器窗口**：`NewWindowDialog` 新增「浏览器」类型；`BrowserPane` 使用 DSH Desktop 自己的 `window.dshDesktop.browser.acquire('cwd:' + workspaceRoot)` guest lease，以主进程审核的 `webview` 分区加载 HTTP(S) 页面。工具栏支持后退/前进/刷新、网址栏、在 Edge 打开；`sidebarRight.openTab('browser', …)` 打开工作台窗口，网页获准的 `target=_blank` 打开第二个工作台浏览器窗口。原生 DSH 主进程继续强制 guest sandbox/contextIsolation/nodeIntegration false、导航/协议/权限/下载拒绝。
- **状态**：schema 9，`browser` app + 可选规范化 `browserUrl`。刷新/重启后窗口按最后已导航的 URL 恢复；工作台状态不保存 Cookie/登录（分区是 DSH 主进程按 cwd 共享的进程内 Map，DSH 进程退出后清空），表单、SPA 状态与后退/前进历史也不持久化。
- **Edge 边界**：没有任何代码读取 Edge profile/Cookies/History/Login Data/Keychain 或解密同步密码。「在 Edge 打开」只把校验后的 URL 经无 shell 的 `open -a "Microsoft Edge"` 交给 Edge，网站登录与密码填充由 Edge 自己的密码管理器完成。内嵌窗界面明确提示不共享 Edge 登录。这样不会把一个第三方插件的权限扩大到读取所有网站密码。
- **安全解析**：共享 `src/shared/browserAddress.ts` 只接受 HTTP(S)、拒绝内嵌用户名/密码、`file:`/`javascript:`/`data:`/`chrome:`/`microsoft-edge:` 及 DSH 自身 origin；裸域名补 https。Host `browser/open-external` 再次验证 URL 与 target，不暴露通用命令执行。
- **迁移**：schema 1–8 合法状态迁移到 9；7/8 只升版本并过当前 validator，6/4/5/1–3 走既有补 `paneUi`/`editorSettings`/绝对路径链。旧布局/窗口/文档未丢。

## 0.10.0 自动与真实 DSH 验证

- **自动验证**：**16 个测试文件，153/153 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check`、`npm audit --omit=dev` 0 vulnerabilities、`npm pack --dry-run` 28 files（1.8 MB packed / 5.8 MB unpacked）。`tests/browser.test.ts` 新增 9 项（URL 策略/凭据与 DSH origin 拒绝、窗口创建/更新/非法拒绝、标题、schema 8→9、Edge 命令/失败、Host 校验），`sidebarBridge` +1（browser tab→窗口且非法 URL 被丢弃），`viewContracts` +1（DSH lease，不读 Edge profile，handoff 无 shell）。相关 4 个原测试文件更新 schema 9 预期。
- **真实 DSH Desktop（macOS，0.3.0-rc.4）**：
  - 先用新构建重新加载 Host/Client：真实 schema 8→9 迁移，原 3 个工作区、7 个 apps、1 个文档保留，页面显示「已保存」。
  - 新建隔离测试工作区「工作区 4」；「新建窗口 → 浏览器」输入 `https://example.com/` 创建成功，真实显示 Example Domain，标题为「浏览器 · example.com」，状态栏标题 Example Domain 与「DSH 隔离会话 · 不共享 Edge 登录」。
  - 设为 `http://127.0.0.1:8765/` 本地页：页内 JS 按钮点击更新 DOM；同标签链接跳到 `page2.html`，后退→首页、前进→page2 都更新地址栏与页面；输入 `file:///etc/passwd` 提交后被拒、页面保持原页并有中文错误。
  - 点击 `target="_blank"` 的「Open popup page」：由 DSH 主进程 open request 路由，在当前工作区新建第二个真实浏览器窗口并加载 `popup.html`；两个 browser app 的规范化 `browserUrl` 都写入状态文件。
  - 通过 DevTools 真实 `location.reload()` 整页重载：两个浏览器窗口都按保存地址重建 webview、重新载入并显示页面；schema 9 状态已保存。验证后已放弃测试工作区、临时状态和本地 fixture。
- **未实机验证 / 边界**：
  - **没有接入也没有尝试读取 Edge 账号数据或密码**：这是有意的安全边界。菜单「在 Edge 打开」的真实点击/`open -a` 启动未在本轮执行（CUA 对 Edge 的窗口访问审批超时，未授权）；只验证了按钮/路由/纯命令单测（`/usr/bin/open -a "Microsoft Edge" url`，argv 无 shell，失败提示可回退默认浏览器）。因此「在 Edge 里能成功打开并触发其密码填充」尚未端到端实测，也无需依赖它验证内嵌浏览器。
  - 没有 Windows/Linux 或其他 DSH 版本验证；非 macOS 的 Edge 命令分支只有单测/代码路径。没有 DSH Web profile 的兼容 bridge；按设计在没有 bridge 时显示不可用，未真实在 Web 上运行。
  - 内嵌窗只支持 HTTP(S) 和用户交互；没有下载、权限授予、摄像头/麦克风/定位/通知、扩展/密码管理器、浏览器历史 UI、多标签管理、文本搜索、打印/保存 PDF 或 agent 自动化工具；`target=_blank` 由 DSH 主进程只批准 HTTP(S) 后新建工作台窗口。表单、SPA 内部状态、后退/前进栈不持久化；DSH 进程重启后 cookie/登录丢失。重挂载（移动窗口/重新打开）会重建 guest，从 `browserUrl` 重新开始历史。
  - `BrowserPane` 内部边界/未捕获异常与进程崩溃有中文错误+重试 UI，但未逐一人工触发；`acquire` 在 DSH Desktop 以外的失败分支和权限/下载 denied 行为来自 DSH 主进程读码与官方文档，本轮没有逐一尝试恶意页面。

## 0.9.0 历史验证摘要

`0.9.0` 在 0.8.0 基础上完成：Session 本地链接修复、通用 `sidebarRight` 打开/关闭窗口桥、多行 Markdown 引用标记修复、PDF 缩放双缓冲/预览渲染，以及 schema 8 迁移。

- **Session 链接与侧栏桥**：`sidebarRight` 的 `openResource/openResourceIn/openTab/openTabIn/openContent/openTabFromTarget` 在工作台模式下先于 DSH `require()` 捕获。文件资源走工作台窗口；`subagentchat` 创建带 `sessionParentId/sessionMode` 的真实 Session 窗口；`terminal` 创建 `dsh-terminal` 窗口，绑定 DSH `TerminalView`（持久进程、hold、关闭清理）。其余资源或文件适配失败时退出工作台并回到默认 DSH；外部应用动作不经桥拦。
- **持久终端语义**：Agent 运行中的终端由桥接层 `webTerminals.watch` 自动开窗；`retainTabs` 联合原来的 DSH 侧栏 tabs 与工作台终端窗口。用户关闭窗口调用 `webTerminals.close`（结束进程）；进程自然退出窗口保留并显示状态；Agent 控制终端离开 roster 时按 DSH 插件规则关闭，用户控制的终端保留。终端输入/输出/接管通过 DSH `TerminalView`，Ghostty 仅做渲染；`snapshot.screen` 为空时直接 ack，避免 Ghostty WASM 的零长度写异常。
- **多行引用**：`markdownLivePreview.ts` 递归隐藏 Blockquote 下各行的 `QuoteMark`（包括 Paragraph 内的后续行和嵌套引用）；光标在引用块内时保留原文。
- **PDF 缩放**：全局状态/PDF.js 不再随每个 wheel 事件更新。`--pdf-preview-scale` + 页面矩形锚定先在 rAF 拉伸已完成的画面；停止 140ms 后才改 `renderScale`，可见页面双 canvas 后台重绘并只在成功后交换。每页缓存最后完成的 `(pdf, scale)`，离开视口取消任务，旧画面保持可见。缩放稳定后写一次 `paneUi`；滚轮/按钮共用同一路径。
- **schema 8**：`AppKind` 增加 `dsh-terminal`；Session 可带父路由；新增持久终端字段。schema 7 只升版本并通过当前 validator；schema 1–6 原迁移链升到 8。旧三工作区在真实 reload 后保留。

- **按钮**：主按钮前景改用 DSH `--dsw-alias-label-primary-foreground`；原来误用的 `brand-primary-invert` 与品牌填充其实指向同一颜色。「创建窗口」「重试启动」在真实界面可见；≤1040px 不再隐藏顶栏按钮文本。
- **窗口视图持久化**：`paneUi` 按 `paneId` 保存文件树展开路径/滚动、编辑器选区/滚动/阅读滚动、PDF/Office 缩放与滚动、XLSX 活动工作表/缩放/滚动、图片缩放/滚动。文件目录列表仅内存缓存；schema 7 从 1–6 兼容迁移。
- **公式高度守卫**：显示公式进入源码编辑时，用 CodeMirror line decoration 的最小 `padding-bottom` 补足到上次渲染高度；源码自然高度超过时不裁剪、继续撑高；离开后重新渲染并更新基线。不锁死高度。
- **双链与嵌入**：Markdown 阅读与行内 Live Preview 支持 `[[Note]]`、别名、`#标题`、`![[图片]]`、`![[笔记]]`（3 层上限防循环）；本地链接优先复用当前工作区同文件窗口，否则在当前工作区新建分屏窗口。标题锚点跳转阅读模式滚动、编辑模式落光标。`[[...]]` 在全库根内按文件名搜索时有目录/条目上限。
- **Mermaid 13.0.0**：仅首次出现 ` ```mermaid ` 时从 Host 同源 GET 路由懒加载同包 `dist/mermaid.min.js`（不联网、不增加初始 client bundle）；strict、禁 HTML labels、禁止脚本/URL、错误在块内显示并保留源码。旧版 Mermaid 11.17.2 经 KaTeX 传递依赖触发低危公告，升级到 13.0.0 后不再依赖 KaTeX，`npm audit --omit=dev` 为 0。
- **查看器缩放**：仅 PDF/DOCX/PPTX、XLSX、图片响应 Ctrl+滚轮（含触控板 Ctrl+wheel）；每个窗口独立持久化、临时百分比 HUD、Ctrl+0 恢复。PDF/Office 以真实 PDF.js scale 重绘；图片以光标锚定；XLSX 通过 `--aws-sheet-zoom` 缩放表格字体/行高/列宽。Markdown、文本编辑器、CSV 仍只由全局编辑器设置控制；终端与 Session 不缩放。
- **终端**：Ghostty VT/WASM + Canvas 仍是渲染层，未嵌入 Ghostty 原生 GUI。默认字体栈优先 `JetBrainsMono Nerd Font Mono` / `JetBrainsMonoNL Nerd Font Mono`，回退 Sarasa Mono SC、SFMono、Apple Symbols/Color Emoji 等；新增可拖动/键盘可操作的 DOM 滚动条（存在 scrollback 才显示）。Ghostty 状态里的 Kitty/Sixel 图形协议不实现。

## 0.9.0 自动与真实 DSH 验证

- **自动验证**：**15 个测试文件，142/142 通过**；`npm run typecheck`、strict `--noUnusedLocals --noUnusedParameters`（Client+Host）、`npm run build`、`git diff --check` 通过。新增 `tests/sidebarBridge.test.ts`（地址解析、子智能体/终端路由、回退后原 DSH 动作、方法恢复）；`livePreview.test.ts` 覆盖多行/嵌套引用；`workbench.test.ts` 覆盖 schema 7→8、session 父路由、dsh-terminal 去重与字段校验；`viewContracts.test.ts` 覆盖桥接与 PDF 热路径契约。
- **真实 DSH Desktop（macOS，0.3.0-rc.4）**：
  - 点击示例工作区 A 会话里“已写入 示例文档.md…”的文件链接：在来源会话窗口下方分屏打开真实 Markdown 编辑器，可看到保存状态与正文，整页 reload 后窗口和文档仍恢复；不再出现 `sidebarRight: no session surface is mounted`。
  - 真实 示例文档多行引用（首行和后续 `>` 行）在实时预览中全部收为引用排版；焦点进入引用块可显示原文；撤销后文件与磁盘一致。
  - PDF：真实 46 页论文 viewer 初次渲染、工具栏 `+` 从 99%→119%、快捷连续四次 →247%、适应宽度回 99% 均正常；快速点击中现场截图无空白帧（旧图拉伸可见，HUD/百分比更新），停止后清晰重绘；`--pdf-preview-scale` 的锚定与双缓冲在真实渲染中验证。来源文档未被改动。
  - 持久终端：用真实的 DSH `sidebarRight.openTabIn(...,'terminal',...)` 触发，窗口内显示 DSH 持久终端（`DSH 持久终端`、`运行中`、zsh 提示符），执行 `echo AWS_TERMINAL_OK` 得到回显；关闭窗口后 app 状态被清理，`webTerminals` 调用关闭流程；重载后持有同一 Host 终端并恢复屏幕。修复了首次空 snapshot 写入导致 Ghostty WASM `RangeError: offset is out of bounds` 的崩溃后再次复测通过。
  - 回退：对未适配的侧栏内容（日志中的 `compaction-summary`；变更审查按钮同属未适配资源类）触发后，确认工作台模式关闭、原生主区域和右侧栏显示内容；重新打开工作台模式后测试窗口仍在（后恢复验证前用户状态）。
  - schema：真实状态从 7 自动迁到 8 后读写；测试结束恢复验证前快照并让新 Host 再次迁移，原三工作区、7 个 apps、文档与设置与备份一致。
- **验证边界**：子智能体聊天窗口的路由/父模式保留由单元测试与同一 Session 渲染路径覆盖，未在真实 UI 中点击一个运行中的子智能体条目；agent-origin 终端自动打开的真实 roster 事件未生成（实际验证是通过真实 `openTabIn` 建立同一 Host 终端并重载恢复）。`sidebarRight` 其他资源类型按设计回退 DSH，不声称都已窗口化。PDF 的高频按钮/快速缩放实测为旧图平滑拉伸+停止后清晰重绘；未做真实物理触控板捏合或逐帧性能量化。
- **保留的 0.8.0 边界**：见下方历史清单中的 Obsidian 子集、Mermaid strict、数学守卫覆盖、终端字体依赖和平台限制，0.9.0 未扩大这些能力范围。

## 0.8.0 历史验证清单

- [x] **按钮与窄栏 CSS**：`--aws-accent-invert` 与模式开关 thumb 用 DSH paired foreground；1040px 媒体查询仅隐藏品牌文字，不隐藏 `新工作区/新建窗口/退出模式` 的 span。`tests/styles.test.ts` 防回归。
- [x] **schema 7**：`PaneUiState` 为平铺可选字段；`SCHEMA_VERSION=7`，`LEGACY_SCHEMA_VERSIONS=[1..6]`。`isValidPaneUiState` 校验路径列表、缩放/滚动、工作表索引、缩放模式；`isValidPersistedState` 要求合法 `paneUi`。schema 6 加空映射；schema 4/5 加 `editorSettings` 与空映射；schema 1–3 原逻辑后补空映射，均保留布局/apps/documents。
- [x] **`updatePaneUi`**：reducer 合并可选字段，`undefined` 删除；`closePane/deletePage` 清理对应 pane Ui；`setFilesRoot` 清理该窗口文件树路径/滚动。滚动/选区为节流或事件回写，不改变文档内容。
- [x] **FilesPane**：展开路径/滚动从 `paneUi` 恢复，展开/折叠即时持久化；目录列表按 pane 内存缓存以消除 remount 闪白并后台重新读取；只读缓存不写盘。注意 macOS `/tmp` 是 `/private/tmp` 符号链接：缓存键是 Host realpath，不能拿 UI 根的字符串做前缀过滤。
- [x] **编辑器/Markdown**：CodeMirror 初始 selection/scroll 从匹配 `editorPath` 的 `paneUi` 恢复，选区立即回写、滚动 140ms 节流；`MarkdownView` 保存 `editorReadScrollTop`。重新打开/卸载重挂不重置已持久化选择。
- [x] **查看器状态**：PdfViewer 的 zoom mode/scale 与滚动、Spreadsheet 的 active sheet/zoom/滚动、Image 的 zoom/滚动写入 `paneUi`；路径切换清滚动/工作表；同一窗口缩放偏好按 pane 记忆。Ctrl+0 与工具栏按钮共用持久化路径。
- [x] **数学高度守卫**：`LivePreviewState.activeDisplayMath` 记录活动显示公式；`guardField` + `setMathGuardEffect` 由 rAF `MathHeightGuard` ViewPlugin 计算 `target`（上次渲染高度缓存/离屏 MathJax probe）与自然源码高度差，写 `Decoration.line(.cm-md-math-guard, padding-bottom)`。离开时清空；resize/reconfigure 清缓存。QA 期间曾直接写 `last.style.paddingBottom`，实测被 CodeMirror 渲染覆盖，故改为 state-managed decoration。
- [x] **双链/嵌入**：`wiki.ts` 的 parse/range/candidate 与 `wikiResolver.ts` 的 stat + 有界 basename 搜索；Host 新 route `fs/find-wiki-file`。`engine.ts` 的 `aws_wikilink` 渲染 `<a>`/`span` 占位，`assets.ts` 水合链接、嵌入图片（data URL）、嵌入 Markdown（递归、最多 3 层、循环保护）；`markdownLivePreview.ts` 对非活动行内双链与整行嵌入使用 CM widget，光标进入回到原文。
- [x] **链接策略**：`openLinkedFile` 复用当前工作区同 kind+filePath 窗口，否则靠来源窗口创建分屏窗口；`EditorPane` stat 判定目录/文件，未知扩展先嗅探文本再默认应用打开；标题通过 `headings.ts` 和 `navigation.ts` 瞬态事件定位。外部 HTTP/mailto 仍交系统浏览器。
- [x] **Mermaid**：Host `readMermaidAsset` 仅识别 `/agent-work-studio/assets/mermaid/mermaid.min.js`；client `markdown/mermaid.ts` 懒加载并串行渲染，独立错误态，保留 `<pre>` 源码，`hydrateMarkdownDom` 在阅读块/嵌入中调用，`RenderedMarkdownBlock` 非活动围栏自动渲染。缓存 URL 带 `?v=13.0.0` 避免旧 bundle。
- [x] **缩放**：三个查看器对内容容器注册 `{passive:false}` wheel 监听，只拦截 `ctrlKey`；阻止整页缩放；`viewer-zoom-hud` 1.1s 后消失；window keydown 仅在悬停或容器内有焦点时处理 Ctrl+0。PDF 横向/纵向锚定通过 scroll 比例保持；图片按固定比例；表格同时缩放行列。静态 `viewContracts.test.ts` 防范围扩散到编辑器/终端/Session。
- [x] **终端**：字体常量导出；等 `document.fonts.ready` 后切换 `options.fontFamily` 触发 ghostty-web 重测量/重绘并 fit。DOM `.terminal-scrollbar` 由 120ms interval + onScroll + ResizeObserver 同步；修正隐藏元素 `clientHeight=0` 的提前 return；支持 thumb drag、点击轨道、方向键/PageUp/Down/Home/End；保留 ghostty-web 内置滚轮。无 scrollback 时隐藏。
- [x] **测试**：新增 `tests/wikiMermaid.test.ts`、`tests/viewContracts.test.ts`；增强 `markdown/livePreview/workbench/host/documents/styles`。详见下方。
- [x] **版本**：package/lock 为 `0.8.0`，依赖新增 `mermaid@^13.0.0`（local npm cache）；文档 README/ARCHITECTURE/PROJECT_GOAL/STATUS/HANDOFF 同步。

## 自动验证

最终命令结果（2026-12-19）：

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过：Client + Host |
| `npm test` | **14 个测试文件，130/130 通过** |
| `npm run build` | 通过；client 约 5.52 MB（gzip 约 1.76 MB）、Host/wrapper 生成成功；仅既有 PDF.js `import.meta` CJS 警告 |
| strict `tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.json` 与 host 同参数 | 通过 |
| `git diff --check` | 通过 |
| `npm audit --omit=dev --cache .npm-cache` | **0 vulnerabilities**（Mermaid 13.0.0 无 KaTeX 依赖） |
| `npm pack --dry-run --cache .npm-cache` | 0.8.0，26 files，package size 1.8 MB，unpacked 5.7 MB |

新增/更新的测试覆盖：

- `tests/wikiMermaid.test.ts`：双链/别名/标题/嵌入 HTML 占位与转义；code/fence 不转换；wiki 范围排除 math/code；候选路径顺序；重复标题 id；Mermaid 占位与脚本转义。
- `tests/livePreview.test.ts`：非活动双链/嵌入 widget、光标进入回原文；整行嵌入 block；`activeDisplayMath` 仅活动显示公式出现。
- `tests/workbench.test.ts`：`paneUi` 持久化/删除字段/closePane/deletePage 清理/root 切换清理；schema6→7 迁移与非法 paneUi 拒绝；`openLinkedFile` 新窗口/复用且不覆盖原编辑器/文档。
- `tests/documents.test.ts` / `tests/host.test.ts`：Mermaid 本地资产；`fs/find-wiki-file` 有界 basename 搜索与路径拒绝。
- `tests/styles.test.ts`: paired foreground token、窄宽度不隐藏按钮文本、终端滚动条/缩放 HUD CSS。
- `tests/viewContracts.test.ts`：Ctrl+wheel/ Ctrl+0 仅限图片/PDF/XLSX 查看器；终端 Nerd/CJK 字体回退、interval 同步、rotating scrollbar 契约。

## 真实 DSH Desktop 验证

方式：构建本地仓库后通过 DSH plugin_manager 停用/启用，并在最后一次用 DevTools reload 强制装入完整新 client。验证用 `/tmp/aws-ui-0.8.0` 与新建隔离工作区「工作区 4」「工作区 5」；原用户工作区不动。验证前备份当前 schema6 state；结束恢复快照并迁移到 schema7、清理测试工作区和夹具。

已验证（2026-12-19）：

1. **按钮文字**：真实新建窗口对话框「创建窗口」/终端失败卡片「重试启动」为深色填充+浅色前景，文字可见。顶栏按钮真实显示文字；窄宽度媒体查询不隐藏文本由 CSS 测试锁定。
2. **文件树/窗口重挂载**：展开 `notes`、`notes/pics` 后开展开被写入 `paneUi.filesExpandedPaths`；打开 Markdown 导致 FilesPane 重挂载/整页重载后仍展开（包括 `/tmp`→`/private/tmp` 别名的修复）。目录列表内存缓存在重挂载后先复用；真实 reload 后状态保存为 schema7。
3. **公式高度**：`math2.md` 的单行高公式点击前锚点段 AX y=-145；点击进入源码出现 `$$...$$` 与公式预览后，锚点段仍为 y=-145（`MathHeightGuard` 用 64.21875 目标、24.5 自然高度补 39.71875px）；退出重渲染后恢复基线。多行源码自然高度超过基线时允许撑高，不裁剪。
4. **双链/嵌入**：行内预览 `[[Other#后面一节|跳到后面一节]]` 点击后在当前工作区下方新建 Other.md 窗口，光标位于标题处并滚动到该标题（AX 文本 selection 与可视区域一致）；原测试窗口与未保存缓冲未被覆盖。`![[pics/pixel.svg|160]]` 显示真实图片像素（AX 图 data URL）、`![[Other]]` 显示嵌入笔记正文；wiki 链接在预览中渲染为可访问 AXLink。
5. **Mermaid 13**：真实预览中 `flowchart TD` 首次加载 `/assets/mermaid/mermaid.min.js?v=13.0.0`，流程图 SVG（判断/是/否/完成/重试）可见；最终构建重载后复测仍显示。
6. **缩放**：图片工具栏 1:1 显示 100% HUD，`paneUi.imageZoom=1` 跨整页 reload 恢复，图片保持 100%（不是适应）；PDF 放大按钮 83%→100% HUD，状态 `documentZoomMode=custom/documentScale≈1`；Ctrl+0 由 100% 恢复 83% 并持久化。XLSX 用 DevTools 真实dispatch一个 `WheelEvent{ctrlKey:true,deltaY:-120}`（CUA 的 window scroll 不支持带修饰键的原生滚轮）触发缩放，表格明显变大，state `documentZoomMode=custom/documentScale≈1.2709`；点击后 Ctrl+0 显示 100% HUD 且表格恢复。图片/PDF 的 Ctrl+wheel 代码与 XLSX 共用同一监听契约，但未逐一手工注入。
7. **终端滚动条/符号**：`seq 1 120` 产生 scrollback 后 DOM scrollbar AX value 45 出现；`main.drag` 将 thumb 从底部拖到顶部，AX value 变为 0，画面切到行 1–80，滚轮仍正常；终端行继续保存 Host 输出缓冲。真实执行脚本输出：Nerd Font 文件夹/分支图标、Powerline 箭头、box drawing、Common symbols、中文/日文/韩文与彩色 emoji 均可见。终端仍为 Canvas；Kitty/Sixel/iTerm 图片协议与原生 Ghostty GUI 未实现。
8. **持久化/迁移**：真实 schema6 状态首次启用后迁移为 schema7、paneUi 有 2 个（用户旧窗口）并「已保存」；测试后恢复验证前用户快照，schema7 自动迁移并再次保存；`expandedPaneId/focusedPaneId/terminalCwds` 不入盘。临时工作区/夹具/文件 buffer 清除，用户原 3 工作区与文档保持。

### 实机过程中修复的问题

- FilesPane 对 `/tmp` 根与 Host realpath 键使用字符串前缀匹配，导致首次重挂载折叠/清缓存：已去掉误过滤。
- 公式守卫直接写 `last.style.paddingBottom` 被 CodeMirror 覆盖：改为 guardField + line decoration，并实测锚点 y 不移动。
- 终端滚动条 `hidden` 时读 `clientHeight=0` 直接 return 导致永不可见；先 `hidden=false` 再测高度后修复。
- 终端库的 `onRender` 事件不会由内置渲染循环触发：改为 120ms 轻量 interval + onScroll + ResizeObserver。
- Mermaid 11.17.2 带 KaTeX 0.16 低危公告：升级 Mermaid 13.0.0（移除旧的 KaTeX 传递依赖），并在资产 URL 的 query 上带版本；重新实机验证流程图仍渲染、审计为 0。
- DSH 插件热重载在部分时刻短暂 405/旧 client 保留；以后 DevTools reload/插件完整启停装入新 client 后验证通过，最终文档不把 405 视为产品功能。

## 没做到或未验证

- **浏览器与 Edge 数据**：没有读取、解密、导入 Edge 账号、Cookie、历史、收藏或密码，也没有绕过 Edge 自己的填充/验证流程；内嵌窗使用 DSH 的进程内临时分区，DSH 退出后清空。没有验证真实点击「在 Edge 打开」/OS 启动 Edge（CUA 对 Edge 访问未授权）；没有验证 Windows/Linux 的 Edge 命令分支、DSH Web 无 bridge 的界面、权限/下载拒绝、自定义协议页面在真实 guest 中的每一条路径，也没有浏览器扩展、下载、多标签管理、文本搜索/打印、密码导入或 agent 浏览器自动化。后退/前进历史、SPA 状态、表单草稿不持久化；重挂载或整页刷新后从 `browserUrl` 重新开始历史。界面中的权限/错误提示由代码与 DSH bridge 契约覆盖，未逐一实机触发。
- **浏览器安全契约依赖 DSH 内部接口**：`window.dshDesktop.browser` 不是稳定公开插件 SDK；当前只在 DSH Desktop 0.3.0-rc.4 的主进程 `DesktopBrowserGuests`/preload 契约下验证。升级 DSH 需重测 lease、`will-attach-webview` 偏好重写、分区与导航拦截，不要改为直接调用 Electron/Node 或自行设置弱化偏好。
- **不是完整 Obsidian WYSIWYG/兼容层**：列表 marker 是原文 `-`，表格/代码围栏/显示公式/图片仍是进入后才展开的结构块；无 Callout、frontmatter、脚注、块引用 `^id`、标签、Obsidian 插件生态、库级重命名/索引；`![[PDF 页面]]` 未做，只显示可点击文件卡。
- **嵌入范围**：图片与 Markdown 笔记递归嵌入（最多 3 层）；PDF/Office/XLSX/音频/视频等以卡片打开，不内嵌渲染。`![[...]]` 别名当宽度仅支持纯数字 / `宽x高` 的首数字；嵌入尺寸/样式容错有限；未实现 `![[Note#Heading]]` 的只截取某个 section。
- **双链搜索**：所有候选 stat 串行，失败后才在 workspaceRoot 做有界 BFS（最多 3000 目录/60000 条目、深度 12，跳过隐藏与 node_modules/dist/out/build 等）；可能漏深层同名 note，没有显示歧义选择器或自动新建缺失笔记。
- **Mermaid**：仅代码围栏 `mermaid`；严格安全模式下不执行 click 交互回调/图表内链接；复杂主题、超大图表、Mermaid 全量语法及所有图表类型未穷举；主题仅依据当前 `data-ds-dark-theme` 初始化，运行中切主题未重新渲染已有 SVG。
- **公式高度守卫**：单行高公式点击前后布局已测；多行、超长公式、I-beam 选择、IME 输入、滚动锚定未做完整真实验证。仅显示公式 (`$$`) 守卫；行内 `$` 保持自然行高。退出编辑重新渲染时高度可能按预期变化一次。
- **Ctrl+滚轮**：CUA 当前不能注入带修饰键的真实系统滚轮，XLSX 用 DevTools 合成 WheelEvent 验证监听/缩放/持久化/状态，PDF/图片工具栏、HUD、Ctrl+0、持久化单独验证。触控板捏合产生的浏览器 Ctrl+wheel 未在真硬件上测试。Ctrl+0 只在悬停/查看器内有焦点时触发。
- **窗口状态**：只恢复明示的 `paneUi` 字段；CodeMirror undo、IME composition、弹窗草稿、原生 DSH 页面内部滚动不是持久化 UI。终端输出/进程仍只跨 Host；DSH 整进程重启后不保留 shell。
- **终端符号**：Nerd Font、Powerline、box、CJK、emoji 字体栈依赖本机已安装字体；不同机器/终端 fontconfig 结果可能不同。Canvas 不支持 Kitty/Sixel/iTerm 图形协议、原生 Ghostty GUI 嵌入或任意复杂 shaping；无字体设置 UI。
- **平台/性能**：同一轮只在 macOS DSH Desktop 0.3.0-rc.4 验证；未测 Windows/Linux、DSH Web、其他版本、真实 IME、多公式大文档性能、极长 wiki 搜索延迟、真实物理 Ctrl+滚轮、Mermaid 大图/全部语法错误路径、PDF 文本选择/搜索/密码、XLSX 样式/合并/公式、旧 `.doc/.ppt/.xls`。
- **默认应用**：只验证按钮存在、Host 路由与命令单测及明确缺失路径拒绝；真实点击外部应用打开未在本轮执行。LibreOffice 26.8.3.1 仍为本机 Office 只读预览依赖（Fontconfig 配置必须保留）。

## 主要风险

1. **状态膨胀/保存协调**：每次滚动/缩放写入会触发整份 state 保存（滚动节流 140–160ms，缩放每次 wheel 写一次）；长会话高频操作可能增大磁盘 I/O。`paneUi` 旧路径会随工作区关闭清理，但文件树模块缓存无上限地按历史上用过的 paneId 保留（实际会话内窗口数小）。Host/Client 必须同构建重载；短时 405 会造成「保存失败」，切换工作区触发重试或等新 Host。
2. **安全面扩展**：新增 Mermaid 13 的 2.7MB UMD 以同源严格模式执行，渲染本地 markdown 的图表文本；已设 strict + 禁 htmlLabels + suppressErrorRendering，但不把它当作独立安全审计。Wikilink 解析允许访问本机任意绝对/`~`路径（与文件窗口同 OS 权限边界），不是沙箱。Host 搜索 BFS 读目录可能耗时，因此有限额；不要在不可信大树上无限放大限额。
3. **外部依赖/字体**：Mermaid 13 路径来自 node_modules 包（`mermaid/package.json` 解析），打包部署必须带生产依赖；`?v=13.0.0` 未来升级要同步 bump。Nerd/CJK/emoji 字形依赖系统字体，非 macOS 未测。LibreOffice/Fontconfig 依赖保持原状。
4. **大型/复杂 UI**：`MarkdownView` 与实时预览每次 docChanged 仍全量解析；Mermaid 渲染是全局串行，可能阻塞其他图的等待；wiki 搜索和嵌入读盘异步但无取消按钮。缩放/拖动容器监听 effect 无 deps 在每次渲染重装监听器（简单但可能频繁）；如需性能可改 refs 稳定监听。
5. **多实例/热重载**：多次 plugin 启停 + DevTools reload 中曾出现旧 client 与新 Host 混用（405、旧状态回写）。正式使用应重新启动 DSH 或完整 reload；本 session 最终恢复用户快照并仅保留 schema7 迁移与正常工作台。请勿保留 `/tmp/aws-ui-0.8.0` 或测试工作区。
6. **浏览器页面不可信**：内嵌窗口加载任意公网 HTTP(S) 页面，安全性依赖 DSH 主进程 guest 策略（sandbox、contextIsolation、禁 Node、协议/导航/权限/下载拦截）。工作台只通过 `window.dshDesktop.browser` 取得 lease 并在 React 侧显示事件；不要为了方便而开启 Node、放宽 `webviewTag` 偏好、把 URL 直接交给 shell，或把 Edge profile/密码库接进来。该窗口没有 agent 工具控制，不把页面内容当可信指令。
