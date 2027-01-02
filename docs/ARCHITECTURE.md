# 架构 — DSH 中的平铺式工作台

更新：2027-01-02。已发布版本 `0.25.3`（文档更新；运行时代码与 `0.25.2` 相同），历史验证基线 DSH Desktop `0.4.0-rc.1`；当前运行/本轮隔离验证版本为 `0.4.0-rc.2`（Cordis 4.3 服务上下文兼容修正）。本地工作树另有**未发布**的果冻视觉、全屏顶栏、拖动预览与终端多标签页（含进程退出自动关闭，schema 13）更新，见「未发布：终端多标签页」与「未发布：果冻视觉与布局/工作区动效」。0.11.1 已撤回 0.11.0 的独立无头 Edge/远程画面方案，浏览器仍采用下文「0.10.0 内嵌浏览器窗口与 Edge 交接」的 DSH WebView guest；0.12.0 的增量见「浏览器历史、本地密码库与显式填充」，0.13.0 的增量见「原位收起与 Session 选择器分组」，0.14.0 的增量见「自适应网格、空白尾区与固定弹窗」，0.15.0 的订阅隔离/帧合并/轻量动画见下文，0.15.1 的窗口交互修复见下文，0.16.0 的本地 HTML 预览/源码编辑/默认浏览器交接见下文，0.17.0 的 Session 焦点→DSH mainView 镜像与工作区标题状态聚合见下文，0.18.0 的稳定窗格宿主与浏览位置保持见下文，0.18.1 的拖放命中修复见下文，0.19.0 的稳定工作区编号与窗口来源归属见下文，0.20.0 的新建 Session 侧边栏项目目录列表见下文，0.21.0 的全屏展开/收回窗口动画见下文，0.22.1 的原生侧栏会话导航协调见下文，0.23.0 的休眠/设置中心/快捷键见下文，0.24.0 的 DSH 0.4 兼容迁移见下文，**0.25.2 起的通用终端与终端配色见下文（0.25.3 运行时不变）**；早期版本保留为历史记录。下面保留 0.4.0 的工作区/拖动基线与 0.5.0 的窗口上下文；历史 FLIP/150ms 关闭/200ms 网格过渡段落已被 0.15.0 取代；0.23.0 起「收起/非活动仍全量挂载」「显示编号」的旧描述只代表当时版本；0.25.2 起内嵌 Ghostty 引擎、`.terminal-scrollbar` 等旧终端实现只代表当时版本。

## 总览

```text
DSH Desktop / DSH Web Client
├─ 原生侧栏（保持不变）
│  ├─ 工作区 / Session / 插件 / 分屏视图 / 自动化任务 / 代码评审 / Agents / 设置
│  └─ sidebar.footer.action
│     └─ WorkbenchModeToggle ← 全局「工作台模式」开关
├─ AppFrame main slot
│  ├─ conversation（原生） ← 关闭模式时正常渲染
│  ├─ plugins / schedules / split-view / …
│  └─ agent-work-studio（工作台模式）
│     └─ WorkbenchPanel
│        ├─ 工作区标签：切换、重命名、关闭、新工作区
│        ├─ Workspace (WorkPage) ← 一个工作区，layout 可以为 null（空白）
│        │  └─ LayoutNode（可嵌套 split）
│        │     └─ Window (Pane leaf) ─ AppInstance
│        │        ├─ 文件 / 文本编辑器 / 图片 / 只读文档 / 终端 / 浏览器（含本机 HTML 预览）
│        │        ├─ Session → SessionProvider(自有 ref)
│        │        │              → conversation.content(embedded)
│        │        └─ 原生页面 → 捕获到的真实 DSH main 组件 + props
│        └─ 拖动层：跟随标签、四向落点预览
└─ Host
   ├─ /agent-work-studio/api：bootstrap / state/save / fs / pty（owner POST）
   ├─ /agent-work-studio/assets/pdfjs/...：PDF.js CMap/字体/WASM（owner GET）
   ├─ /agent-work-studio/assets/mermaid/mermaid.min.js：按需加载的本地 Mermaid UMD（owner GET）
   ├─ /agent-work-studio/api/html-preview/{open,open-external,resolve}：只读 HTML 预览 URL/默认浏览器映射
   ├─ http://127.0.0.1:<随机端口>/html-preview/<随机 token>/<rootId>/...：仅 GET/HEAD 的目录作用域静态服务
   ├─ ~/.dsh/agent-work-studio/workbench-state.json（schema 13）
   └─ Python PTY bridge
```

仍然是单个纯 DSH Host + Client 插件：没有自己的 Electron 壳、第二套认证或另一个 DSH 实例。0.10.0 的浏览器窗口也不自己创建 Electron webview 容器，而是请求 DSH Desktop 主进程已有的、按 lease 审核的隔离 guest。

## 未发布：终端多标签页（本地工作树，schema 13）

- **范围与模型**：按 Windows Terminal 式前端页面模型，一个工作台终端窗口（一个 pane）可承载多个标签页；每个页拆出后成为新的终端窗口，多个终端窗口合并时页面按序并入。Host `src/host/`、PTY 协议、DSH 持久终端协议均未改；`src/shared/types.ts` 新增 `TerminalTab`，`AppInstance` 新增 `terminalTabs?: TerminalTab[]` 与 `activeTerminalTabId?: string`，`SCHEMA_VERSION=13`。页字段包括稳定 `id`、`kind: 'terminal' | 'dsh-terminal'`、可选 `title` / `directory` / `sessionId` / `dshTerminalId` / `dshShellPath`。`terminalTabs` 为页面顺序和内容的唯一真相；host app 上的 `kind`、`title`、`directory`、`sessionId`、`dshTerminalId`、`dshShellPath` 是活动页的镜像，保留给依赖 app 形状的标题、目录、Session 归属和 DSH 焦点逻辑使用。`src/shared/terminalTabs.ts`（`terminalTabsOf` / `activeTerminalTabOf` / `listTerminalTabs` / `findTerminalTab` / `terminalTabTitle`）是所有遍历入口，不能再只检查 pane 的 host `app.kind/sessionId`。
- **Schema 与迁移**：`src/shared/validateState.ts` 校验每页 id 唯一、页类型字段完整、`activeTerminalTabId` 存在，以及 host 镜像字段与活动页一致；旧 schema 1–12 在迁移末端通过 `upgradeTerminalTabs` 为每个旧终端窗口生成单页，页 `id` 取旧 `paneId`（保留原本地 runtime / DSH contentId 的稳定键），并把旧 `title/directory/sessionId/dshTerminalId/dshShellPath` 复制进页。不能改成随机新页 id，否则旧 DSH 终端绑定和持久终端页会断开。旧非终端窗口不受影响；schema 12→13 无其它字段迁移。
- **Reducer 语义**：`workbenchReducer` / `reduceWorkbench` 新增 `newTerminalTab`（沿用当前活动页后端：本地终端使用当前实时 cwd，DSH 页继承 `sessionId` 与 `dshShellPath` 但不复用 `dshTerminalId`）、`setActiveTerminalTab`、`closeTerminalTab`（非末页选相邻页；末页关闭整窗）、`splitTerminalTab`（把指定页移到源窗口右侧新 pane，保留页对象/id，源窗口保留剩余页并选相邻页；单页窗口拆分是 no-op）、`moveTerminalTab`（同窗排序或跨窗插入，源窗口变空时移除该 pane）、`mergeTerminalWindow`（把源窗口所有页按序追加到目标，保留目标活动页，移除源 pane）。所有操作都通过 `syncTerminalHost` 重新镜像活动页；任意移动/拆分/合并都不改变页 id 或页字段。`terminalCwds`、`deletePage`/`closePane` 清理和 `applyFileMutation` 的目录重映射均按页 id 维护；`paneDirectory` 用活动页 id 查询 cwd。
- **会话归属**：`sessionWorkspaceLocation`、`openDshTerminalWindow` 的既有 terminalId 去重（`locateDshTerminalTab` → `focusTerminalTab`）及 `sidebarRightBridge.hasDshTerminalWindow` 都扫描所有窗口的全部 DSH 页，非活动页也保留其 Session 归属。为同一 Session 自动打开/定位 DSH 终端时，命中非活动页必须切换该页为活动页而不是新建窗口。
- **运行时键与生命周期**：本地 `TerminalPane` 接收 `tab` 对象，以 `tab.id` 调用 `getLocalTerminalRuntime`、作为 `parkedTerminalViews` 键、派发 `{type:'setTerminalCwd', tabId: tab.id, cwd}`；`DshTerminalPane` 以 `tab` + `tab.id` 调 `controller.getDshTerminalView(tab, tab.id)`。`sidebarRightBridge` 的 `view` / `retainTabs` / `close` 使用页 id 作为 tabId、`contentId = aws-dsh-terminal:<tabId>`；其 `syncFromState` 保留所有 DSH 页（含隐藏页）并 watch 它们涉及的 Session；roster 里结束的 Agent-only 终端只派发 `closeTerminalTab`，不再关闭整个 pane。`PaneView` 外层新增 `.terminal-window-shell` / `.terminal-window-content`，并对本地/DSH 内容使用 `key={activeTerminalTab.id}`，使页切换/拆分/合并时同一页可重新挂载到新宿主并复用其 live runtime / 已停放 xterm / DSH view。**关键边界：运行时清理只按页 id 做**：`WorkbenchController.commit` 对比前后状态 `listTerminalTabs` 的页集合，仅对在新状态中完全不存在的页执行本地 `ptyKill(tab.id)` + `disposePaneRuntimes(tab.id)`，或 `sidebarBridge.closeDshTerminal(tab, tab.id)`；移动/拆分/合并后仍存在于别处的页不得结束进程。`WorkbenchPanel` 已删除按 `paneId` 的终端 `ptyKill` 与 `terminalPaneIdsInPage`，关闭窗口/工作区的终端结束统一落到 controller 的页差集。不要恢复按 `paneId` 清理终端，否则拆分/合并会杀死仍在别窗运行的终端。
- **进程退出自动关闭**：本地 `LocalTerminalRuntime` 在 `ptyRead` 返回 `exited` 时，在记录退出状态后发布一次 `LocalTerminalExitEvent`（`tabId`、`exitCode`、`generation`）；`WorkbenchController.start()` 订阅 `subscribeLocalTerminalExit`，每次以 `findTerminalTab(state, tabId)` 查当前所在窗口并派发 `closeTerminalTab`，因此非活动标签、收起/休眠窗口中的标签和已移动标签也能关闭；`TerminalPane` 接收 `paneId`，在 `status === 'exited'` 时派发同一动作作为组件内兜底。DSH 持久终端由 `sidebarRightBridge.onTerminalRoster` 在 roster 报告 `info.state === 'exited'` 时，按状态里的 `tab.dshTerminalId` 或 `webTerminals.boundTerminal(sessionId, aws-dsh-terminal:<tabId>)` 找到对应页并派发 `closeTerminalTab`；`DshTerminalPane` 接收 `paneId`，在 `info.state === 'exited'` 或 `phase === 'closed'` 时派发同一动作兜底。关闭复用 `closeTerminalTab` reducer：只移除退出页，非末页选相邻页，最后一个页走 `closePane` 等效路径关闭整个窗口，随后仍由 controller 的页差集调用 `ptyKill`/`disposePaneRuntimes` 或 `closeDshTerminal`。启动失败、连接失败、`missingTerminal` 不触发自动关闭；DSH 的原生侧栏标签行为不受影响，其 roster 仍保留退出项，本插件只是在看到 `exited` 时关闭自己的工作台页。无 schema 字段变化。
- **UI**：`src/client/ui/components/TerminalTabBar.tsx` 为每个终端窗口渲染页标签、关闭按钮、`+` 新建按钮和 `⋯` 菜单；标签栏整体及标签主按钮可拖动，使用 `application/x-aws-terminal-tab` 数据标记；同窗/跨窗 drop 派发 `moveTerminalTab` 并带插入位置，拖出所有标签栏的 dragend 派发 `splitTerminalTab`，Esc 取消拖动不触发拆分；右键标签与 `⋯` 菜单提供“切换到此标签页”“拆分到新窗口”“移动到其他终端窗口…”“合并其他终端窗口到此窗口…”和“关闭标签页”。`TerminalWindowPicker` 是挂在 `.aws-root` 的模态选择器，列出所有其它终端窗口（工作区、页数、页标题）；移动只移动单页，合并则移动整个源窗口全部页。重复标题由 `tabLabels` 在标签栏内追加 1-based 序号；活动页切换会同步 host 的 `kind`/目录/标题。`styles.css` 新增 `.terminal-window-shell`、`.terminal-tabbar*`、`.terminal-tab*`、`.terminal-window-option*` 等样式；标签栏在窗口折叠/休眠时随 `.pane-body` 一起不渲染，不改变既有终端 xterm 尺寸拟合逻辑。
- **自动验证**：`tests/terminalTabs.test.ts` 9 项覆盖初始单页、持久化 round-trip、本地/DSH 新建页、混合页切换镜像、拆分/关闭/排序/移动/合并、schema 12 迁移和非法活动页拒绝；`controller.test.ts` 18 项中包含本地/DSH 新建页生命周期及新增的“非活动本地页退出只关该页、最后页退出移除窗口”；`terminalRuntime.test.ts` 6 项包含退出事件只发布一次且 `tabId` 稳定；`sidebarBridge.test.ts` 10 项包含多页 `retainTabs`、结束页只 `closeTerminalTab`、`view`/`close` 以 `tabId` 和 `aws-dsh-terminal:<tabId>` 绑定，以及 roster `exited` 按持久 terminalId/内容绑定关闭；`viewContracts.test.ts` 锁定上述不变量；共 **37 文件、367/367 通过**，typecheck / Client+Host strict / build 通过。
- **隔离真实 UI 验证与边界**：全新临时 `DSH_HOME` + `dsh web 0.4.0-rc.2` + headless Edge 1600×900，用 CDP 鼠标事件实测新建/切换标签、标签右键菜单、拆分到新窗口、合并选择器、移动选择器、关闭唯一标签移除窗口、整页刷新后多窗口多标签从 Host 恢复；页面内 `DragEvent` 校验了同窗排序、跨窗移动和拖出拆分；全程无未捕获异常/console error。隔离沙箱禁止创建 PTY（直接 `pty.fork()` 失败），因此浏览器里本地终端进程无法启动、DSH 持久终端桥也未在该隔离页实际挂载，**进程输出跨拆分/合并存活的实机证据仍待真实 DSH Desktop 验证**；自动测试与运行时键/清理差集逻辑是该结论的当前依据。未测 Windows/Linux。

## 未发布：果冻视觉与布局/工作区动效

- **范围与兼容**：本轮只改 Client 的 UI、动效驱动和静态契约；Host、依赖与版本号均未变；该轮未改 schema（当时为 12，后续终端多标签页升到 13）。已发布的 `0.25.3` 包仍对应 README 示意图文档版；本地工作树在发布下一版前包含以下界面更新。
- **视觉语言**：`styles.css` 在 `.aws-root` 增加 `--aws-jelly-amber/blue/mint/purple`、`--aws-ease-jelly`、`--aws-ease-soft` 等装饰 token，用 `light-dark()` 与 DSH 语义 token 混合，正文/按钮前景仍使用 DSH 语义色；侧栏 `.aws-mode-toggle` 位于 `.aws-root` 之外，因此它自己声明所需装饰 token，不能依赖根作用域。顶栏改为带内高光/柔影的圆角胶囊托盘，活动工作区有暖色渐变与琥珀下划线，窗口为 16px 圆角、渐变标题栏、彩色 `pane-icon-badge` 与焦点光晕；拖拽浮签、实时布局预览、空白工作区、菜单/弹窗/按钮采用轻弹性 `cubic-bezier(0.22, 1.18, 0.36, 1)` 反馈。未引入 `backdrop-filter`、固定深浅色整套调色板或对真实 DSH 正文的全局样式覆盖。
- **窄窗格标题**：`.pane-slot` 使用具名 inline-size 容器 `aws-pane`；430px 以下隐藏目录副标题，360px 以下收紧标题栏/图标按钮并隐藏拖拽握把，300px 以下进一步收起握把，260px 以下将操作按钮缩至 19×23px。新增 `pane-icon-badge` 时必须保留这些容器查询，否则窄文件窗格中的自动标题会被操作按钮挤成省略号。`prefers-reduced-motion` 下禁用新 CSS 动效与 transform 位移，同时 JS 动效驱动返回 `null` 跳最终态。
- **多动效注册表**：`paneMotion.ts` 的 `PaneMotionKind` 扩展为 `expanding`/`retracting`（沿用 300/240ms 与原缓动）、`moving`（360ms，`cubic-bezier(0.22,1,0.36,1)`）、`gliding`（拖动预览用 180ms 同行缓动的纯 transform FLIP）以及 `entering`/`leaving`（380/210ms，支持无方向与 next/previous）。普通几何补间仍只写稳定 `.pane-host` 的 `left/top/width/height`；工作区进入/离开只用宿主的 `transform: translate3d(...)` 与 `opacity`，不使用 `scale()`；**仅拖动预览的 `gliding` 使用短期 `translate3d + scale` 视觉变换，真实内容先一步布局到最终尺寸，变换不改变 layout**。不重建/重挂/克隆内容。`PaneHostRegistry.activeMotions` 以 paneId+递增 token 管理多个并发动画，`retiringHosts` 保存离开工作区但仍需绘制的窗口；只有当前 token 的自然完成能收尾，取消/关闭/`retain`/`setLayer` 必须清掉 `data-pane-motion-*`/`data-pane-workspace-motion` 属性并恢复最终几何。
- **触发与抑制**：`WorkbenchPanel` 在 `useLayoutEffect` 中用 `layoutTopology(activePage.layout)`（忽略 ratio）比较上一活动页；仅结构变化传 `animateReflow:true`，切页时按活动页索引变化传 `workspaceDirection`。分隔线拖动、比例调整与收起不改变拓扑，因此不触发宿主几何补间（标题栏仍由 `PaneView` 的 `[collapsed]` FLIP 负责）。`updateLayout` 先读取全部 `beforeRects`（含当前 WAAPI 中间框）再取消旧动画；同页布局迁移中已有窗格按变化盒补间 `moving`，新窗格以 `entering` 淡入。切活动页时旧页可见窗格 `leaving-next/previous`，新页窗格 `entering-*`；跨工作区移动且前后都属于活动页的同一 pane 保持同宿主，按 `moving` 从旧盒滑到新盒。离开窗口在退出补间期间保持旧几何、`visibility:visible`、`pointer-events:none`、`inert` 与 `aria-hidden`，完成/取消后由 `sync()` 隐藏。
- **指针与层级**：进入/离开期间 layer 标 `data-pane-workspace-motion` 临时禁用窗口指针并提升进入宿主层级，`moving` 宿主 z-index 12；全屏层原有 `data-pane-fullscreen-motion` 规则保留。`sync()` 必须跳过仍在 `retiringHosts` 且不属于活动页的宿主，并在发现其他动画宿主已不在活动页时取消它。`WorkbenchPanel.beginWindowDrag` 复用 `paneHosts.isAnimatingPane` 抑制移动中的拖拽启动，不改变 5px 阈值与未移动点击行为。
- **实时拖动排版**：`dropTarget.ts` 的 `captureDropGeometry` 在拖动开始时快照当前活动页的 pane anchor 矩形（展开窗格取 layer 全幅）、可见 blank tail、工作区标签与空工作区 surface；`probeDropTarget` 只从这份固定 `DropGeometry` 做四向命中/标签悬停/空白填充判定，不能再读实时 DOM 的 `getBoundingClientRect`/`elementFromPoint`，否则预览重排会反馈进命中导致抖振。`previewStateForDrop` 对拖动基线状态调用真实 `movePane`/`movePaneToBlankTail` reducer，所得完整状态含被拖窗口自身；`WorkbenchPanel` 仅把 `previewState` 放进本地拖动状态（`state = drag?.previewState ?? liveState`），有效落点时由 `PageSurface`、`PaneView` 用预览布局渲染，未命中/目标窗口自身时 preview 为 `null` 即原布局，不做“先挖洞/邻窗填满”的中间态。`sameDropTarget` 保证指针在同一区域移动不重建预览；预览期间不派发 controller、不触发保存或 mainView 镜像。松手对 controller 派发同一动作后清预览（先派发再清理，避免未批处理渲染闪回旧布局）；`Esc`/取消/失焦丢弃本地预览并由 `PaneHostRegistry` 补间回原布局，无效落点松手不派发。`data-pane-dragging` 只标记被拖窗口的稳定宿主并提升层级/阴影；原半透明 `.aws-snap-preview` 已移除，拖动浮签仅显示标题和当前落点提示。移动内部新分配的 split id 不要求预览与提交逐字相同，但 pane 位置/拓扑必须一致，且仍禁止重挂载真实内容。
- **拖动流畅度优化（保留动效）**：拖动浮签不再随指针写 React state，而是在每次 rAF 直接写 `ghostRef.style.transform = translate3d(...)`（`will-change: transform`），仅当落点/标签悬停状态实际变化时才 `setDrag`；悬浮阴影/CSS 动画不再占用 transform 属性。真实 DSH/WebView 宿主重排昂贵，所以 `DRAG_PREVIEW_SETTLE_MS = 110`：落点变化时先立即更新浮签提示，目标稳定约 110ms 后才把 `previewState` 切到新的完整布局；快速扫过多个窗口不会逐个触发重排。`PaneHostRegistry.updateLayout` 新增 `previewReflow`（`drag !== null` 时由 `WorkbenchPanel` 传入）：真实宿主先一次性 `sync()` 到最终盒，随后对每个变化宿主启动 `gliding`——从旧视觉框到新盒的 `translate3d + scale` FLIP，`180ms cubic-bezier(0.22,1,0.36,1)`、`transform-origin: 0 0`，只走合成层；不再对重型宿主逐帧动画 `left/top/width/height`。动画中内容已经按最终尺寸布局（与 niri resize 展示新纹理再拉伸、KWin 用离屏纹理做窗口几何动画的取舍一致），因此尺寸变化期间文字/画面会有短暂缩放；`prefers-reduced-motion` 或无 WAAPI 时驱动返回 `null` 立即落位。中断时仍先从 `getBoundingClientRect` 捕获当前视觉框再取消重定向；`previewTimer` 必须在 cleanup、几何重置、工作区悬停切换时清除；立即松手不等待计时器，按已更新的 `dragState.drop` 提交目标。取消/普通结构编辑、全屏与工作区切换的原有动画不受影响。不要把 `gliding` 改成逐帧几何补间，也不要恢复每指针事件 React 渲染。
- **桌面全屏顶栏**：DSH macOS 全屏会隐藏红绿灯并把 `--dsh-frame-chrome-top` 设为 `0px`，但 `--dsh-frame-top-clearance` 仍为 `48px`。`.aws-root` 的顶部安全区必须按 `padding-top: var(--dsh-frame-chrome-top, var(--dsh-frame-top-clearance, 0px))` 取值，这样非全屏/Web 仍避开原生标题栏，桌面全屏则把工作台顶栏直接利用顶部空带，给下方画布多出 48px。全屏下侧栏收起时 DSH 的 leading 控件仍叠在左上角，`.workbench-topbar` 用 `margin-left: max(10px, var(--dsh-frame-leading-clearance, 10px))` 避让；侧栏展开时缺省 10px 边距。不要写死全屏 `padding-top: 0` 或去掉 leading 避让，否则会破坏非全屏 mac/Windows 标题栏或盖住侧栏切换控件。
- **DSH 0.4.0-rc.2 / Cordis 4.3 服务上下文兼容**：`engines.dsh: ^0.4.0-rc.1` 的 SemVer 范围已接受 `0.4.0-rc.2`，本轮没有改 `package.json` 要求；安装包升级指南索引里没有 `v0.4.0-rc.1` 目录，`v0.4.0-rc.2` 指南只涉及下一版的新建文件权限 `0644`，与本插件无关。实际 rc.2 载入发现 Cordis `4.3.0` 下插件在 `queueMicrotask`/事件回调里通过保存的 traceable/shadow 上下文直接读 `this.ctx.sessions` 会抛 `cannot get required service "sessions" in inactive context`。新增 `src/client/services.ts`：`readService(ctx, name)` 优先调用 `ctx.get(name)`（实时服务 store，无 inject/shadow 绑定），仅在旧上下文或测试替身缺少 `get` 时回退到直接属性并捕获异常；`createServiceContext(ctx)` 为 `WorkbenchController`、右侧栏桥和 native bridge 提供长期可用的服务读取代理。`src/client/index.tsx` 也在插件应用阶段解析 `slots`/`uiWorkspace`，不再在后续渲染回调里直接读 `ctx.slots`/`ctx.uiWorkspace`。DSH `webTerminals.retainTabs` 在 rc.2 由 `dsh-api-terminal-controller`/`dsh-client-ui-sidebar-terminal` 提供，服务名与 `{sessionId,tabId,contentId}` 形状不变；`sidebarRight` 方法集合、layout CSS 变量、`panelInfo/selectPanel/clearMain/openSession`、Session `retainedBy`、`conversation.content` 等表面仍在。不要回退为在异步回调直接读 `this.ctx.<service>`；升级插件兼容 DSH 时先检查 rc.2 的新文本权限变更是否影响自建 Host 写入（本插件插件状态/用户文档有自己的原子写与权限路径，未使用 `ctx.fs.writeText` 的新默认值）。
- **验证与边界**：自动测试 **36 文件、350/350 通过**（`dropTarget` 7 项覆盖固定几何四向命中、空工作区/tab/尾部、预览 reducer 一致性、同区不重建、anchor/tail/tab 快照；`paneMotion` 新增 `gliding` FLIP 帧/时序/无几何属性测试；`paneHosts` 锁定预览 `gliding` 与普通 `moving` 仍分离；`services.test.ts` 验证 Cordis 4.3 `ctx.get` 解析与旧上下文回退；`viewContracts` 锁定本地预览状态、浮签直接 transform、无 `.aws-snap-preview`、`previewReflow` 与服务上下文兼容）；typecheck、Client+Host strict、build、`git diff --check` 通过。隔离的全新 `DSH_HOME` + DSH Web + 链接插件完成 rc.1 时期浅色主题顶栏/圆角窗框/彩色图标/窄窗格标题/侧栏开关开启态等检查；本轮又在 **DSH Web `0.4.0-rc.2`** 隔离实例中载入修正构建，确认工作台开关/四个真实窗口（含真实 Session 窗口）/无渲染错误占位、无运行时异常，真实 CDP 鼠标拖动 `文件目录` 到 `终端` 右侧可进入预览并显示 `放入右半区`，之后 `Esc` 清理无异常（恢复路径由同一实现前置的 rc.1 交互与自动测试覆盖），代码强制 macOS 全屏属性时 `.aws-root` padding 从 48px 变 0px；`sidebarRight` / `webTerminals.retainTabs` 的 rc.2 源码签名与插件桥接形状已核对但未在隔离页真实触发侧栏终端桥。另用隔离 DSH Web + headless Edge CDP 模拟 macOS Desktop 属性验证全屏顶栏：非全屏 `.aws-root` padding-top 48px、顶栏 y=56、工作区高 796px；全屏 padding-top 0px、顶栏 y=8、工作区高 844px（+48px）；全屏且侧栏收起时 `--dsh-frame-leading-clearance=84px`、顶栏 x=84，与 DSH leading 控件矩形 x=12–76、y=11–39 无重叠。再以 rc.1 时期同一隔离方式用真实 CDP 鼠标事件拖 `文件目录` 到 `终端` 原始矩形的右/左/下方：拖动开始时布局不变，进入有效区浮签提示即时更新、约 110ms 后渲染完整目标布局（被拖窗格与目标相邻且平齐，含 9px 分隔缝），同一区域微移布局稳定，四个宿主 DOM 与标记保持一致；移动到原窗口自身区域回到原布局；预览期间 `workbench-state.json` 哈希不变，`Esc` 取消/无目标松手均恢复且不写盘；有效落点松手后布局与预览逐窗格一致并持久化；在 settle 前立即松手也会提交当前悬停目标。**拖动性能对比（同一隔离 DSH Web + headless Edge，`--disable-gpu`，1600×900，1600ms 连续拖动；只代表该合成负载）**：原逐帧几何过渡在终端左右区域持续往返平均 34.75ms/帧、p95 83.4ms、长任务合计 327ms；最终 **FLIP 180ms 动画开启**时两轮平均 17.83/17.42ms/帧、p95 33.3/16.8ms、单次长任务 60/52ms，已接近无动画版本（17.57ms/帧、p95 16.8ms、单次 73ms）；快速跨窗格在目标停留不足 110ms 时两轮均约 17.0–17.5ms/帧（预览重排被合并，未观察到 `gliding`）。并在 110ms settle + 35ms 时抓到中间帧：四个宿主均为 `gliding`、transform 变化但最终布局框已就位，结束后 transform 清空、无异常。该检查未触碰本机 desktop profile；临时 profile/服务器/浏览器/截图已清理。未做真实 DSH Desktop 实机拖动/FPS、多窗口并发或真实 GPU 性能量化，未在真实 WebView 上验证 FLIP transform 的缩放表现，未做 Windows/Linux 实机验证，也未在 rc.2 实机重做浏览器 WebView、DSH 持久终端或侧栏终端桥的全部交互。

## 0.25.2 通用内嵌终端、尺寸拟合与终端配色

1. **渲染引擎移除 Ghostty 绑定。** `ghostty-web`、WASM 资源和「Ghostty 终端」名称删除；本地 `terminal` 与 `dsh-terminal` 都改用 `@xterm/xterm` + `@xterm/addon-fit`。终端仍嵌在工作台窗格内，不启动外部终端应用，不依赖本机安装 Ghostty。Host 仍只管理本地 PTY 与 DSH `TerminalView`；Client 的 `TerminalPane` / `DshTerminalPane` 只把字节/快照写入 xterm，并把 `onResize`/`proposeDimensions` 结果同步给 PTY 或 DSH。`src/client/index.tsx` 在注入工作台 CSS 前原样注入 `@xterm/xterm/css/xterm.css?raw`。
2. **本地终端 live engine park。** `TerminalPane` 首次挂载创建 xterm，再以 `runtime.getChunks()` 回放 raw bytes；普通折叠/空闲只把同一 xterm owner（含 buffer、scrollback、光标和 alternate-screen）移动到 `#aws-terminal-parking`，不销毁、不重启、不重放。park 时断开 `ResizeObserver`，保留 runtime data listener 继续写入；唤醒移回同一 `.terminal-host-frame` 并把 `fontSize/fontFamily/cursorBlink/scrollback/theme` 原地应用到同一 terminal，调用 `refresh` 后重接 observer。仅 shell `generation` 改变、显式重启、实际关闭或 runtime dispose 才销毁引擎。停用/重载插件时后台 PTY 继续存在，但当前进程内 park 不跨 DSH 进程。
3. **尺寸以实际内容区为准。** xterm 根节点、owner 与 `.terminal-host` 的宽高必须填满主机；Host 路由启动时默认 80×24 仅作占位。**本地多一层 frame 的关键修复**：`TerminalPane` 每次 fit 前用 `.terminal-host-frame` 的 `clientWidth/clientHeight` 给 owner 写明确的 `width/height px`，`ResizeObserver` 观察 frame（不是 owner），并在初始 120ms 后再做一次有界 fit；否则 `FitAddon` 读取 parent 计算样式时可能遇到未解析的 flex 百分比高度或刚打开时的内容高度，进而停在 `24×80`。本地 `FitAddon.fit()` 后由 `terminal.onResize` 调 `runtime.resize` → `ptyResize`；DSH 终端用 `fitAddon.proposeDimensions()`，再按 `environment.maxCols/maxRows` 封顶，若与 `state.info` 不同就 `terminal.resize` 并调用 `view.resize`。字体加载/变化与 ResizeObserver 后重新拟合；不要用固定列数或旧 Canvas 测量替代，也不要把宽度/高度观察移到可能被显式像素锁住的 owner。CSS 把 `.xterm-viewport` 设为透明，宿主与 xterm 背景随已应用调色板的 `background` 更新，避免内容区与窗格边缘不一致。
4. **终端配置配色。** Host `terminal/theme` → `src/host/terminalConfigTheme.ts` 的 `readTerminalThemeFromSystem` 读取 Ghostty 配置：支持 XDG/`~/.config`、macOS Application Support 与 Windows APPDATA 候选、多个配置按顺序后半覆盖前半、`config-file`（含 `?` 可选/相对路径/深度与循环限制）、`theme = light:…,dark:…` 与普通主题名、用户/资源目录中的主题文件、16 色 `palette = N=#…` 及背景/前景/光标/选区/非活动选区颜色。只接受合法 hex，缺失或非 Ghostty 返回 `null`。Client `loadSystemTerminalTheme(dark)` 按当前 DSH 深浅色缓存一次请求，`mergeTerminalTheme` 将 Host 颜色叠在 `terminalThemeFor`（DSH token）回退之上；`WorkbenchTerminalTheme` 保留应用 OSC 4/10–12 覆盖和 104/110–112 重置，避免主题更新抹掉程序色。字体/字号仍由工作台设置决定，不从终端配置读取。
5. **DSH 持久终端状态。** `DshTerminalPane` 现在用独立 effect 维护终端创建、主题更新、字体/字号/滚动选项与 snapshot/output 帧：主题或设置变化只原地更新同一 xterm，不重建终端（否则新引擎会漏掉 `output` 帧的历史屏幕）。空 snapshot/data 仍立即 `view.acknowledge`，xterm 写入非空字节后由回调确认。DSH 的 `TerminalView` mount/write/resize/acknowledge、typed gesture 250ms、标题/退出/失败提示、roster 自动开窗/关闭规则不变。
6. **验证与边界。** 自动 `tests/terminalTheme.test.ts` 覆盖直接颜色、主题预设、light/dark 选择、include、资源目录、无配置回退与 Host 路由；`viewContracts`/`styles` 锁定 xterm 渲染、唯一依赖与 CSS。自动总数为 35 文件 339/339；真实 DSH Desktop `0.4.0-rc.1` 的检查见 STATUS 0.25.2。**schema 仍为 12，无状态迁移**；新增 Host 路由只读配置，不写用户文件或 DSH 存储。当前自动配色只实现 Ghostty 配置读取；iTerm2、Terminal.app、Windows Terminal 等回退到 DSH token，未实机验证 Windows/Linux/DSH Web。

## 0.24.0 DSH 0.4 兼容：工作区环境与 Workspace 身份

1. **版本边界。** 插件运行要求从 `^0.3.0-rc.4` 升到 `^0.4.0-rc.1`，版本号升到 `0.24.0`；**schema 12、Host API、文档缓冲和快捷键存储均不变**。插件不读取 DSH 的 `workspace` 存储文件；Host 侧只有自有状态、文件、PTY、HTML 预览与浏览器 vault。
2. **迁移范围按升级指南和实际接口确定。** 对照 DSH `0.4.0-rc.1` 自带 `docs/upgrade-guide`（从 `v0.4.0-alpha.1` 到 `v0.4.0-alpha.3`，以及 `v0.3.0-rc.4` 中涉及 surface 的条目）与安装包源码：真正涉及的变更是 `workspace` 存储/环境与 Workspace 身份。`workspace.path`/`WorkspaceView.path` 仍投影默认环境主目录；`uiWorkspace.connectWorkspace/openWorkspace/openSession/pickDirectory`、`layout`、keyed `main`/`sidebar.footer.action`、`SessionProvider` 和嵌入式 `conversation.content`、Session 摘要 `cwd`/`origin`、`useSessionStatus` 字段、侧栏右栏方法与 `webTerminals.retainTabs/watch/view/close` 都保留。`renameWorkspace`、会话目录 endpoint、Workspace Files 和 timer/agent/forge/LLM 等其他指南条目本插件不使用，未改对应不存在的调用。`clearMain` 仍是 `ui-workspace` 私有实现、仅作运行时能力检测，不能提升为公共稳定 API。
3. **Workspace 身份按 id 传递，不再用目录代替。** `projectDirectoryChoices.ts` 不再按目录路径去重；同一目录可以有多个不同 `workspaceId` 的侧栏项目。列表 `key`、选中态和自动滚动使用 `workspaceId`。`NewWindowDialog` 保存用户点击行的 `selectedProjectWorkspaceId`；手动编辑或浏览目录会清除它。`selectedProjectDirectoryChoice` 优先返回与当前目录匹配的该 id，找不到才回退到首个同路径项目；`selectedProjectDirectoryPath` 仅保留路径兼容包装。
4. **新建 Session 不走模糊路径解析。** `WorkbenchController.createNativeSession(directory, workspaceId?)` 在明确选择项目时直接 `uiWorkspace.connectWorkspace(workspaceId)`，不先 `workspaces.create`；只有未选项目（手输/浏览）时才 `workspaces.create({ path })` 然后用返回的 `workspaceId` 连接。提交时只在解析后的目录仍与明确选中的项目路径一致时传该 id，避免目录已被改写却沿用旧选择。DSH 参照指南将创建会话归入具体 Workspace 的位置由它自己的 `connectWorkspace` 处理，本插件不写 DSH workspace 存储，也不依赖 workspaceNo 与 DSH Workspace 的映射。
5. **验证与边界。** 自动测试 34 文件 334/334 通过：`projectDirectoryChoices.test.ts` 新增同目录两个 Workspace 的保留/选择/输入清除/回退用例，`controller.test.ts` 验证显式 `workspaceId` 调用 `connectWorkspace` 且不调用 `workspaces.create`，`viewContracts.test.ts` 锁定 id 驱动的列表键/选中/滚动。真实 DSH Desktop `0.4.0-rc.1` 载入最终构建：Session 窗格与 DSH 持久终端窗格渲染、顶栏设置对话框打开/关闭、新建窗口与新建 Session 项目列表和当前目录选中态可用；没有实际提交新 Session、没有两个同路径 Workspace 的真实 UI 样本（该分支由纯函数/controller 回调用例覆盖）。未在 0.4 重新逐项实机回归浏览器 WebView、本地终端、快捷键或全部旧功能；源码核对显示其 DSH 接口仍在。`clearMain`、直接包装 `entry.component`、main loader 捕获和私有 `conversation.content` 仍属版本适配，后续 DSH 升级需复验。

## 0.23.0 自适应空白、休眠、设置中心与快捷键

1. **自适应空白是纯布局决策，所有自动路径共用。** `layout.ts` 新增 `collectBlankTailCandidates(layout, collapsedPaneIds, viewport)`：用与 `PageSurface` 一致的 Grid/36px 收起/9px 分隔线规则计算可见空白矩形，按面积降序、纵坐标升序、横坐标升序排序；纵向完全收起栈只产生一个整栈尾区，行内每个完全收起列各自产生空白。`layoutAcceptingNewPane` 对所有无显式 placement 的自动创建先尝试候选 `insertPaneInBlankTail`，无空白才回退 `chooseInsertionSlot`。Controller 在真实窗口创建时只读一次 `.home-pages` 尺寸作为 `autoViewport`；无 DOM 的 reducer/测试用 `DEFAULT_LAYOUT_VIEWPORT`。显式四向/空白拖放、空工作区、后台 `activate:false` 不改变各自焦点规则。**不要只改新建弹窗**；统一在 reducer 自动入口实现。
2. **前端卸载与运行时 park 分层。** `PaneView` 在 `collapsed || dormant` 时不渲染任何正文子树，仅保留标题栏/轻量 frame；`useDormantPageIds` 以真实时间戳记录离开活动页的时刻，默认设置 `idleUnloadSeconds=300`（0 关闭），计时到期将非活动页加入休眠集合并把 `data-dormant`/「已休眠」暴露到标签；活动页始终唤醒。`runtime/paneRuntimeRegistry.ts` 按 paneId 管理真正关闭/删除时的清理。编辑器由 `runtime/editorPark.ts` 保存 CodeMirror `EditorState.toJSON({history:historyField})` 与滚动位置，恢复用 `EditorState.fromJSON(...,{history:historyField})` 重建全新 EditorView；完整撤销/重做、文档、选区在**本次进程**内跨折叠/空闲卸载保留，路径不符立即丢弃缓存。停靠的只是 UI，工作台文档缓冲与 dirty 状态仍归 `WorkbenchState.documents`。
3. **本地终端保留真实运行引擎。** `runtime/localTerminalRuntime.ts` 独立于 React：按 paneId 保留 Host PTY key、读取轮询、状态、写队列和输出缓存；卸载/关闭 UI 不调用 `ptyKill`。0.25.2 起前端 xterm owner 被 park 到文档中 `#aws-terminal-parking` 不可见 1px 容器（同一 buffer/scrollback/输入层保持连接），runtime 的 data listener 不因 React cleanup 停写，因此休眠期间继续更新真实屏幕；唤醒将同一 owner 移回新 `.terminal-host-frame`，原地应用 fontSize/fontFamily/cursorBlink/scrollback/theme、`refresh` 并重建 ResizeObserver。仅显式重启/实际关闭/工作区删除/runtime dispose 才销毁引擎。`theme` 更新不重建模拟器。前台输入仍经 runtime 串行写队列；窗口关闭才杀临时/用户本地 PTY。浏览器按确认边界真卸载、回载 `browserUrl`；DSH Session 后台不断，原生内部临时 UI 以宿主为准。
4. **schema 12 设置模型。** `shared/workbenchSettings.ts`：`settings.idleUnloadSeconds`、`terminal{fontSize,fontFamily,cursorBlink,scrollback}`、`files.showHiddenByDefault`、`settings.shortcuts`（仅覆盖项）由 Host/Client 同校验；`SCHEMA_VERSION=12`，schema11 迁移只添加默认 settings并保留原 workspaceNo/nextWorkspaceNo（不得重新按索引编号），旧7–10 沿用补编号，旧1–6沿原路径升级。`WorkbenchController.commit` 持久化字段包含 settings；`fromPersistedState` 初始化 runtime-only `pageFocusMemory`，`toPersistedState`排除它及原有运行时字段。编辑器 `editorSettings` 保留独立字段但旧按钮与设置中心共用 `EditorSettingsControls`；终端字号/字体/闪烁对本地和 DSH 终端同时生效，DSH 终端仍由宿主保留进程。
5. **设置中心 UI。** `SettingsDialog` 是顶栏齿轮打开的模态层，左栏分区：工作台、控制台、编辑器、文件窗口、快捷键；焦点、Esc、遮罩、滚动与其他 dialog 隔离。新文件窗口默认显示隐藏文件只写默认，不覆盖已有 Files app 的 `showHidden`；每个窗口仍可覆盖。历史/密码库等窗口数据不复制进设置。
6. **可录制短路。** `shared/shortcuts.ts` 定义 17 个动作，默认按平台：macOS `Meta+1…9`、`Alt+方向`、`Alt+Meta+左右`；其他 `Ctrl+1…9`、`Alt+方向`、`Ctrl+Alt+左右`；无修饰 `+`/`-`。绑定是结构化 chord；录制用 `event.key` 结合 `event.code` 归一化，macOS Option+字母产生的组合字符仍按物理键位记录/匹配。覆盖可禁用/改键/恢复默认，冲突检测只看已启用动作；设置中心可录制并显示冲突。`WorkbenchPanel` 全局 keydown 尊重 `defaultPrevented`/输入法/模态或菜单；纯单键与 Option/Alt+方向在输入、CodeMirror、终端、Session 输入框等 typing surface 不抢键，带命令键的工作区切换也尊重内容消费。`+` 触发同全屏按钮的 `toggleExpand`，`-` 收起非收起焦点窗口，`focus.*` 用 `focusNavigation.ts` 的归一化可见矩形选择最近方向邻居（可退出全屏），无焦点的方向键从边缘进入。
7. **工作区重排/焦点记忆/无编号。** reducer 新增 `reorderPage` 只改 `pages[]` 顺序，activePageId、id、workspaceNo、layout 保持；标签 pointer drag 以中心线计算插入位并持久化，click/dblclick/contextmenu 保留。`workspaceLabel` 与 tabs 不再渲染编号，`workspaceNo` 仅作内部归属/迁移。`pageFocusMemory` 在运行时按 pageId 记住焦点，切回时恢复；`focusPane(clearExpanded)` 支持键盘离开全屏。`setWorkbenchSettings` 仅接受校验通过的新对象，纯无操作返回原引用。
8. **验证**：自动 34 文件333/333通过，typecheck/双strict/build/audit(0)/pack/diff通过；真实 DSH 页面交互、状态迁移和清理细节见 STATUS 0.23.0。已知边界：完整编辑器撤销栈/终端 live engine park 只在本次进程内保留；退出 DSH/重载后按持久化文档/URL恢复。浏览器 DOM 卸载后不保留页面 JS/表单/SPA临时状态，其后端远端任务不主动取消。DSH 原生 Conversation/Page 内部未持久化的临时界面与滚动以宿主为限。DSH 终端/本地终端的后台进程由 Host/DSH 继续管理，不被 UI park 取消。全量物理键盘验证在 macOS；Windows/Linux 键位仅纯函数/类型检查，未实机。

## 0.22.1 原生侧栏会话选择与焦点镜像

1. **Session 列表发布会话不是焦点变更。** `WorkbenchController.start()` 的 `sessions.list.subscribe` 只调用 `rememberCurrentViewedSession()` 与 `scheduleSessionSync()`；**不得**在其回调里 `scheduleViewedSessionSync()`。`commit()` 与启动 `boot()` 才是工作台焦点镜像的请求源：`syncViewedSession` 将活动页内可见、未收起、未被其他全屏窗格遮挡的聚焦 Session 窗格镜像成 DSH `mainView`；没有合法 Session 目标时释放 main。若列表每次保留/释放引用都强制同步，DSH 原生导航已选的新会话会被旧的工作台窗格抢回。
2. **原生动作先由 main bridge 捕获。** DSH `0.3.0-rc.5` 的侧栏「新建会话」由 `uiWorkspace.startSession/openWorkspace` 异步创建或复用空白 Session，再 `replaceMain` 保留它并 `selectPanel(null)` 显示 Conversation。`installNativeBridge` 包装真实 Conversation 入口：enabled 时仍由 `currentId = useSessions(activeSessionId)` 读取 `retainedBy.mainView`，挂载后的 effect 调 `openSessionFromMain(currentId)`，reducer 才新增/聚焦对应工作台 Session 窗口并 `selectPanel(PANEL_KEY)`。列表订阅只记住这个原生选择供退出恢复，不先行调用 `openSession`。结果对新会话和切换其它已有 Session 都相同；不要绕过桥接在 `startSession` 旁另写第二套创建/选中逻辑。
3. **rc.5 导航副作用。** 当前 `LayoutController.selectPanel` 每次调用都会 `navigation.abort()`，`beginNavigation` 也会取代前一次；因此插件在原生异步创建期间无谓的 `selectPanel(PANEL_KEY)` 可能取消用户刚发起的导航。把镜像限制到工作台提交/启动可避免列表事件抢先，并保留既有原生桥、`SessionProvider` 与 held references。`uiWorkspace.connectWorkspace` 仍是新建窗口弹窗使用的“解析/创建空白”入口，返回 id 后由工作台直接创建窗口，不经过 main bridge；侧栏按钮则经过 main bridge。
4. **验证。** `tests/controller.test.ts` 新增原生异步新会话回归：列表发布 `session-native-new` 作为 mainView 后，不立刻以旧窗格覆盖；模拟桥调用 `openSessionFromMain` 后新窗口成为 focused app、保留引用、main 保持新 id、主面板为工作台。真实 DSH Desktop `0.3.0-rc.5`（macOS）已复现修复前后行为并核对关闭验证窗后持久 workbench 状态与备份逐字段相同，详见 STATUS 0.22.1。

## 0.22.0 文件目录管理

1. **变更由 Host 执行，冲突是返回值不是异常。** `WorkbenchFiles` 新增 `createEntry / renameEntry / copyEntry / moveEntry / deleteEntry`，`WorkbenchHost` 增加五个 `fs/*-entry` 路由；`shared/types.ts` 的 `FileOperationResult` 把 `done` 与 `conflict {path,name,kind}` 分开。Client 第一次只请求普通操作，收到 conflict 必须弹窗；用户取消则不重试、保留原状，用户确认才以 `resolveConflict:true` 重试，由 Host 的平台命名适配器（`src/host/fileNaming.ts`）为当前操作生成未占用名称。**不要**把确认做成强制覆盖、在同名时直接返回成功，或把具体后缀写死在 renderer。命名规则按平台/系统语言：macOS Finder 风格（`name 副本.ext` / `name copy.ext` / 编号），Windows `name - 副本.ext` 或 `name - Copy.ext` 与 `name (1).ext`，Linux 括号编号；扩展名、dotfile、长名称（字节上限）都要保留/拒绝，最后一级扩展名规则见 `splitFileExtension`。命名适配层是约定实现，不是调用 Finder/Explorer 私有接口；Windows/Linux 实机行为未验证。
2. **不覆盖是文件系统写入的不变量。** 所有变更和 `writeFile` 都在 `WorkbenchFiles.mutationQueue` 串行，先检查冲突再落盘；新建文件用 `wx`、目录 `mkdir` 无递归、复制文件 `COPYFILE_EXCL`、复制其他节点按 `lstat` 保留 symlink 本身（不 dereference）并用独占写入；失败清理只限本次创建的根，不删除既有目标。变更源只 realpath 父目录，最终组件用 `lstat` 拒绝顶级符号链接，避免 rename/copy/move/delete 跟随到外部目标；目录复制拒绝目标为源自身/后代（修复原遗漏），移动同样拒绝自身/后代。`renameEntry/moveEntry` 在目标不存在时先用独占文件/目录占位再 `rename`，避免外部并发插入时静默替换；失败清自己的占位。`moveEntry` 仅 `EXDEV` 才递归复制后删除源（先移除自己的占位）；复制失败清理新目标，源删除失败保留已复制目标并返回明确错误，不谎报成功。rename/move/delete 记录 retired 源路径；随后抵达的陈旧 `writeFile`（旧编辑器闭包）被拒绝，不能通过 ENOENT 分支重建旧路径；显式 create/copy/重新读取/重新移动会清除该路径标记。case-only rename 必须同一 parent、dev/ino 相同且 basename 忽略大小写后相同；独立硬链接即使 inode 相同，名字不同仍按冲突。重命名只接受 basename 并进行平台禁止字符/Windows 保留设备检查。删除只允许 `trash` 提供者（`src/host/trash.ts`）：macOS 移入 `~/.Trash`（重名用平台命名避开）、Linux `gio trash`、Windows PowerShell VisualBasic 回收站；拒绝回收目录本身，**没有永久删除 fallback**。macOS `~/.Trash` 受系统隐私保护，Host 可移入但 listDir 会 EPERM，这不是文件操作失败；不要绕过系统限制或改成 `fs.rm`。macOS 默认实现只写 home 卷 `~/.Trash`，外接卷会失败且保留数据，尚未实现按卷废纸篓。
3. **Client 用有状态的操作流，不把派生数据写盘。** `FilesPane` 是文件 UI 唯一状态机：工具栏/右键新建时在当前选中目录或父目录内联输入（文件为空、文件夹创建即目录），空/非法/重名给出错误、Esc 取消、Enter/F2 编辑；重命名默认只选中 Stem 保留扩展名，并返回同一个输入框供冲突取消继续编辑。输入框忙时用 `readOnly` 而非 `disabled` 保持焦点，创建行在异步目录加载完成后挂载也需 `children` 依赖重新聚焦。右键菜单提供新建/剪切/复制/粘贴/重命名/移动/删除及原 HTML 预览/源码入口；`Cmd/Ctrl+C/X/V/F2/Delete/Backspace` 只在文件窗格非输入框内接管，且 `.aws-dialog-layer/.aws-menu-layer` 内的按键必须提前让路，避免弹窗背后触发树快捷键。`state/fileClipboard.ts` 是**运行时单项目** `{mode:'copy'|'cut',paths}` 外部 store，剪切行 `.is-cut` 变淡；rename/move 同步重映射剪贴板路径及后代，仅成功移动被剪切路径才清除，拖/移动到无关项不清别的剪贴板意图；不持久化、不接系统剪贴板。`state/fileTreeRefresh.ts` 广播变更，所有 Files 窗口清 `directoryCache` 并重读；每目录加载用 epoch+sequence 拒绝陈旧响应。`MoveDestinationDialog` 在 canonical Files root 内向上/进入子目录并排除源自身子树；`FileOperationDialog` 是重名/删除的焦点约束 `alertdialog`；删除为 danger tone，默认不聚焦确认。
4. **拖拽严格限制可落点。** 行用自定义 MIME `application/x-agent-work-studio-file-path`；同目录 no-op、不能放到自身/后代或文件，只有文件夹和树根/根按钮在有效时可 preventDefault 并高亮。`Cmd+C` 不走 HTML5 clipboard；所有拖拽结束清空 drag state。当前只支持一次选一个文件/目录；未实现多选。窗口内合成拖拽在真实 Chromium 不产生 HTML5 dragstart，验证过必须用系统指针；不要用该验证失败来否定 handler。
5. **路径变更同步文档和打开视图。** reducer action `applyFileMutation` 先用 `moved:[{from,to}]` 前缀映射所有受影响状态：`documents` 重键保留原始 content/savedContent/dirty/error，重新算 document.name/path；编辑器/图片/只读文档 app.filePath、`paneUi.editorPath`、editor selection/scroll，HTML preview app.htmlPath、directory，Files app.fileRoot、filesExpandedPaths、terminal app.directory 和 terminalCwds、workspaceRoot。对 `removed` 才关闭路径落入的编辑器/图片/只读文档/HTML 预览 pane；独立编辑器缓冲不受影响；文件根被删时回退到 `survivingAncestor`。删除提示必须说明受影响打开窗口数量与未保存更改不会保留。`applyFileMutation` 是纯函数且不改原 snapshot；不要用重读磁盘覆盖脏内容、把缓冲仍留在旧路径，或在改名时卸载重建所有 pane。
6. **canonical root 与 NewWindow。** Host 目录列表/返回项为 realpath（例如 macOS `/tmp/...` → `/private/tmp/...`）；`FilesPane` 保留用户 `app.fileRoot` 显示拼写并派生 `canonicalRoot`，创建/展开/拖根目标时把选中的真实父路径映射回显示 root，避免在根内选中文件后内联新建落到遮蔽的 ghost 目录；`MoveDestinationDialog` 的边界用 canonical root。`NewWindowDialog` 的 Files 新窗口保存 `stat.path` 的 real root，旧保存别名也可工作。不要用原始字符串前缀过滤真实列表路径（历史 0.8.0 已踩坑）。
7. **验证与边界。** `tests/fileOperations.test.ts` 28 项、`tests/fileState.test.ts` 8 项（含 3 项剪贴板）与 `viewContracts` 新契约锁定上述安全不变量/同步/键盘与菜单/命名。总计 **28 文件 283/283**、typecheck/双 strict/build/diff/audit(0)/pack 通过，最终 Client 5,680.86 kB/gzip1,794.67 kB。真实 DSH Desktop 0.3.0-rc.4 中实际用 UI 完成新建、嵌套新建、重名取消/确认、同目录与跨目录复制、递归目录复制及冲突确认、剪切粘贴、移动到…对话框、系统指针拖文件/目录/根落点、普通/冲突重命名、脏文件改名的路径迁移与保存、删除确认及废纸篓移动；详见 STATUS 0.22.0。真实逐项操作在审查前的 0.22.0 构建；随后修复复制自身/后代、源符号链接、占位防覆盖、陈旧保存、硬链接识别、剪贴板同步和弹窗快捷键并新增 9 项测试/契约，最终构建仅重新载入核对，未重做整轮 UI。未测 Windows/Linux、跨卷 EXDEV、外接卷废纸篓、多选批量、系统剪贴板、撤销或目录变化 watcher；非 macOS 的 Trash 分支只做静态代码及类型检查。UI 验证后临时工作区与临时文件已清理；清理时恢复 `#5`，最终核对 active #3（之后可能由用户/并发切换），`nextWorkspaceNo` 因两个临时工作区单调增至 12（不复用）。

## 0.21.0 窗口全屏展开与收回动画

1. **只动稳定宿主，不重建内容。** 新增 `src/client/ui/paneMotion.ts`：`PaneMotionDriver` 是唯一补间边界，生产 `browserPaneMotion` 用 `host.animate([fromBox,toBox], {duration,easing,fill:'both'})` 补间 `.pane-host` 的 `left/top/width/height`。`expanding` 为 **300ms**、`retracting` 为 **240ms**，均用 `cubic-bezier(0.2, 0.75, 0.25, 1)`。窗口的 portal 宿主、React 子树、真实 Session/WebView/终端和网页状态都不换父节点、不卸载、不克隆截图、不进行整体 `transform: scale()`；每帧改变的是宿主矩形，内容按真实宽度/高度重排。不要改成重建 React 树、给 webview/整窗做缩放快照、或直接对锚点 DOM 动画。`matchMedia('(prefers-reduced-motion: reduce)')` 命中或宿主无 `animate` 时驱动返回 `null`，立即落入最终几何；不新增 CSS keyframe 或持久开关。
2. **切换检测、捕获与实际起点。** `PaneHostRegistry.updateLayout` 记住上一个 `expandedPaneId/activePageId`：同活动页中 `null → id` 为展开，`id → null` 且窗格仍在新布局内为收回。检测要求 `placements` 前后都属于当前活动页，且附着 anchor 与 host 均存在；首次装载、单纯布局更新、直接 A→B 全屏替换、切活动页或关闭/删除窗格不伪造动画。动手前先从 `host.getBoundingClientRect()` 减 `layer.getBoundingClientRect()` 读取**当前视觉框**（运行中的 WAAPI 插值也包含在内），再取消旧动画并 `sync()` 写最终内联几何，目标框取本次 sync 的 `bounds`。因此中途反转从当前视觉位置继续，不会先跳回旧目标；`finishMotion` 最后再次 `sync()` 以处理过渡期间图层尺寸变化。必须先捕获再取消，不能从内联 `style.left/top` 推断反转起点（动画时内联值已经是最终目标）。`sync` 存下目标 `bounds`，不要把它当作视觉中间位置。
3. **可中断、可清理。** `activeMotion` 含递增 token、paneId、kind 和 driver handle；只有当前 token 的自然完成能结束它。重入时取消旧 handle、清除旧 `data-pane-motion-*`，从捕获框开新动画；已完成/取消的旧 Promise 回调因 token 过期被忽略。`finishMotion` 取消 `fill:'both'` 的完成态并保留内联最终值；取消/关闭/切换活动页/布局更新/`retain` 移除窗口/`setLayer` 卸载都调用 `cancelActiveMotion()`，不能留下 `data-pane-motion-host`、`data-pane-fullscreen-motion`、隐藏遮挡或旧 handle。`sync` 若发现移动窗已不属于活动页/无 anchor 也取消。单一 `activeMotion` 设计对应一次只有一扇窗口的展开或收回；动画中发生其他布局修改会取消并吸取最终状态，而不是并发多个旧目标动画。
4. **同区兄弟不提前消失，收回时重新露出。** `PaneView` 的 `.pane-slot` 增加 `data-covered-by-expanded={hiddenByExpanded ? 'true' : undefined}`，仍保留原 `content-visibility:hidden` 内联优化。`PaneHostRegistry.startMotion` 在 layer 上写 `data-pane-fullscreen-motion={kind}`，在移动 host 上写 `data-pane-motion-host='true'`。CSS 只在 `expanding` 时把带 `data-covered-by-expanded` 的兄弟 `.pane-body` 临时 `content-visibility: visible !important`：展开窗口还小时兄弟仍完整绘制，被覆盖后才在动画结束移除属性并恢复隐藏。`retracting` 时 React 已取消 `hiddenByExpanded`，按原有短暂显露淡入出现。`data-pane-motion-host` 给移动宿主 `z-index:30`（收回时 PaneView 已把内部 frame 的 zIndex 收回，宿主必须继续在最上层），并仅允许它接收指针；其他 host 临时 `pointer-events:none !important`，避免动画时误点被盖住或刚露出的窗口。结束后三个临时属性全部移除。
5. **标题栏不重复动，输入不抢跑。** 全屏展开/收回由整个宿主带动标题栏与内容；`PaneView` 的 WAAPI 标题栏 FLIP 只服务原位收起/展开，effect 依赖必须是 `[collapsed]`，不能再含 `expanded`，也不再在工具栏/右键全屏动作前记录 header origin。收起按钮仍走 `changeCollapsed`。`WorkbenchPanel.beginWindowDrag` 在 pointerdown 记 `animatingAtStart = paneHosts.isAnimatingPane(paneId)`：动画期间不开始拖动，移动 ≥5px 标 `movedDuringMotion` 并在抬起时吞掉；未移动的标题单击仍完成普通切换，所以展开中输入 Esc 或再点、收回中再点仍能反向，工具栏按钮同样可反向。Esc 的现有 window keydown 对进行中的全屏展开派发 `collapseExpanded`；输入框聚焦/菜单/弹窗仍按原规则让路。普通直接拖动、分隔线/比例拖动完全不走动画；可减少动态效果用户立即跳转。
6. **验证与边界。** `tests/paneMotion.test.ts` 3 项覆盖 Web Animations 关键帧、展开 300ms/收回 240ms 不同时序、自然完成、取消不回调、reduced-motion/缺少 API 返回 null；`tests/paneHosts.test.ts` 新增 3 项覆盖宿主从槽位到全屏的精确补间框、自然结束清理、收回目标、展开/收回中途两个方向从当前视觉框反转、无驱动跳转、关闭时取消和属性清理；`viewContracts` 锁定临时属性、CSS、拖拽抑制与 header 不再为 expanded 重放。自动合计 **26 文件、246/246 通过**；typecheck、Client+Host strict、build、`git diff --check`、audit(0) 与 pack 通过。真实 DSH Desktop `0.3.0-rc.4` 停启插件载入最终构建后，实际捕捉到 Session 与 HTML 预览窗格展开/收回的中间宽度帧；HTML WebView 在中间宽度继续绘制真实页面、底层兄弟保持可见，最终/取消后恢复原左右分屏。具体截图观察、Esc 中途打断与收尾磁盘状态见 STATUS 0.21.0；未量化 FPS/掉帧、未真实操作系统级 reduced-motion 开关，未测 Windows/Linux/DSH Web，也未逐一实测终端/编辑器但共用同一宿主路径。

## 0.20.0 新建 Session 的侧边栏项目目录列表

1. **列表是 DSH Workspace 的实时投影。** 新增纯模块 `src/client/ui/state/projectDirectoryChoices.ts`：`buildProjectDirectoryChoices(workspaces)` 只消费 `NewWindowDialog` 已经订阅的 `useWorkspaces.items`，不新增 hook、服务、Host 路由、文件扫描或持久化字段（schema 仍 **11**）。每个 `ProjectDirectoryChoice` 是 `{workspaceId,title,path}`；有效项必须有非空唯一 `workspaceId` 和以 `/` 开头的路径，`normalizeAbsolutePath` 规范化后按目录去重并保留侧边栏顺序。标题复用 `workspaceChoiceTitle`（去空白，否则用路径末段，最后「未命名工作区」）。**不要改用 Session 分组作为来源**：`buildSessionChoiceGroups` 会隐藏没有可见 Session 的 Workspace，但「全部已有项目」必须仍列出它们（真实侧边栏的 `demo-plugin` 就是此类）；也不要依赖 Session 的 cwd 或最近文件列表来重建项目清单。`useWorkspaces` 与 `useSessions` 一样是当前 DSH Client 的版本适配点，升级 DSH 后需复验。
2. **选择列表只写现有工作目录字段。** `NewWindowDialog` 在「新建 Session」分支的 `PathRow` 后渲染单列表，仍使用原有 `newSessionDirectory`（初始值仍为 `defaultDirectory`）；点击选项仅 `setNewSessionDirectory(choice.path)` 并清除旧错误，不调用 `createNativeSession` 或派发 reducer。原有路径输入 `onChange` 与系统选择器 `onBrowse={() => void pickDirectory(setNewSessionDirectory)}` 完全保留；用户可继续输入列表外任意合法目录。表单的 `resolveDirectory`、`checkDirectory`、提交时自动注册 Workspace、`createNativeSession` 和创建后的窗口路由不变。**不要为列表增加立即创建副作用，也不要限制只能选列表内目录。**
3. **选中态从字段值派生，不保存第二份选择。** `selectedProjectDirectoryPath(choices,input,home,base)` 使用与提交相同的 `resolveUserPath` 解析输入，再按规范化绝对目录比较。绝对路径、尾斜杠、`~/...` 与相对默认目录的写法命中同一 Workspace 时都高亮；系统选择器结果写入同一字段，因此自然获得同一行为。列表外路径/未完成输入匹配不到任何项，不显示选中但内容保持。高亮不是持久状态，关闭弹窗即丢弃。`useEffect` 只在该分支有选中项时按 DOM 几何把对应 `role="option"` 滚动到列表最近可见位置（不滚动工作台，不持久化滚动量），列表外路径或选中后手动滚动不会被重新拉回。
4. **视觉与可访问性。** `.aws-project-directory-list` 为单列 `listbox`，按钮为 `role="option"` + `aria-selected`，标题经 `aria-labelledby` 关联；每项两行显示项目名和 `formatHomePath` 路径，完整绝对路径放 `title` 与 `data-project-directory`，同名项目可由路径区分。沿用 DSH 主题 token、选中边框/底色/强调图标与「已选择」徽标，列表最高 168px 独立滚动；空快照显示提示，输入框与系统按钮仍可用。`viewContracts` 锁定列表、原始输入、选择器回调与派生选中契约；`tests/projectDirectoryChoices.test.ts` 验证空/异常快照、无 Session 的 Workspace、顺序/标题/规范化/去重，以及绝对、尾斜杠、`~`、相对与列表外路径匹配。
5. **自动与真实验证。** 自动测试 **25 文件、239/239 通过**；`npm run typecheck`、Client+Host strict、`npm run build`、`git diff --check`、`npm audit --omit=dev`（0）与 pack 通过。真实 DSH Desktop `0.3.0-rc.4` 停启插件载入最终构建后，进入「新建窗口 → Session → 新建 Session」，AX 列表为侧边栏当前 8 个 Workspace，顺序与标题/路径见 STATUS；点击其中一项后字段变为规范化绝对路径且该项带 `selected`/「已选择」，实际界面显示高亮。手动输入与另一项目目录一致的路径后自动滚动并高亮且无重复；输入 `/tmp/aws-sidebar-list-check` 后字段保留、所有项目取消选中。最后点「取消」，未点「创建窗口」，未新建 Session/窗口/工作区。本轮未完成原生文件夹选择器内的确认流程（按钮与原有回调保留，自动测试覆盖同字段写入后的匹配）；未验证 Windows/Linux/DSH Web。

## 0.19.0 稳定工作区编号与窗口来源归属

1. **编号是持久归属坐标，不是工作区语义。** `WorkPage.workspaceNo` 是正整数，`WorkbenchState.nextWorkspaceNo` 是单调计数器；二者进入持久化状态，schema 升为 **11**。`addPage` 与 `movePaneToNewWorkspace` 都消费并递增计数器，`deletePage/renamePage` 不修改已分配编号，故删除不回收、重排或复用。名称仍是可编辑的显示文本（新建默认「工作区」），编号只用于稳定显示、归属引用和退出还原，绝不与 DSH Workspace、cwd、Session 永久绑定。`isValidPersistedState` 要求每页编号为安全正整数且唯一、`nextWorkspaceNo` 也是安全正整数且大于所有已分配值。schema 1–10 迁移在保留原页序、id、名称、layout、apps、documents 后补 `workspaceNo=1..n` 与 `next=n+1`；不要按旧可编辑名称推断编号，也不要复用随机 `page.id` 展示。
2. **当前归属由布局实时派生。** 每窗口属于哪个编号只由包含其 pane 的 `pages[].layout` 决定；运行时 `sessionWorkspaceLocation(state, sessionId)` 扫描**所有页面**，优先 `kind==='session'` 的同 Session 窗口（同页先看焦点、再活动页、再稳定页序），没有时回退到该 Session 的 `dsh-terminal` 窗口。它返回 `{pageId, workspaceNo, paneId, appId, kind}`，移动窗口后即时更新，不存在可过期的第二份归属字段。`WorkbenchController.anchorPaneForSession(sessionId)` 复用该解析，再保留旧的焦点/最大 pane 回退供匿名来源使用。以后新增落位逻辑必须跨页解析，不能只看活动页或焦点。
3. **所有创建动作可带明确目标和激活意图。** `createWindow/openSessionWindow/openNativeWindow/openDshTerminalWindow` 接受可选 `targetPageId` 与 `activate`；`targetPage` 优先已存在目标页、其次 placement 的 `targetPaneId` 所属页，只有两者都未给时才回退活动页；显式目标失效/placement 不属目标布局时 no-op，不回退别页。`createAppInPage(..., activate)` 仅在默认 `activate!==false` 时设置 `activePageId/focusedPaneId/expandedPaneId`；后台自动创建保存布局、apps/panes、文档和 cwd 但不切页、不聚焦、不退出全屏。`NewWindowDialog` 提交携带打开时的 `pageId`，`openNativePageWindow`/pending native open 同带 `targetPageId`；`BrowserPane` 弹出窗口用所属 `pageId` 目标，编辑器目录链接等仍由 placement 反查。不要回到“从当前 activePage 选取后再传 placement”的顺序。
4. **Agent 自动终端归属与不抢焦点。** `openDshTerminalWindow` 先按 `(sessionId, terminalId)` 在所有页面去重；已有窗口只在明确操作（未带 `activate:false`）时聚焦，后台重复通知返回原 state。无现有身份时，无显式 target/placement 的新终端由 `sessionWorkspaceLocation` 找 Session 窗口所在页，并以该 pane 右侧为 placement；无拥有者且 `activate:false` 不落到活动页。`SidebarRightBridge` 自己的 `webTerminals.watch` 回调一律 `activate:false`；同时从 roster 记录每个 Session 的 `origin==='agent' && state==='running'` 终端 ID，用于识别 DSH 官方 `AgentTerminalOpener` 对同一终端发出的 `openTabIn(sessionId,'terminal',...)` 也属于后台自动打开，不抢焦点或重复创建。用户显式开终端仍走 `placementFromOptions`：先验证 `options.paneId` 属于工作台 pane，否则用跨页 Session 锚点；文件资源路由在第一个 `await` 前捕获锚点，失败不落到无关页。watcher 结束时清理 `agentRunningTerminals`。
5. **显示与还原边界。** `workspaceLabel(page)` 统一为 `#N 名称`，工作区标签同时渲染独立 `.page-tab-number` 与 `.page-tab-label`，`.page-surface` 及 `.page-tab-shell` 携 `data-workspace-no`；标题/拖动提示/菜单是带编号的完整标签。控制器从持久状态 boot 后恢复相同编号、计数器和布局归属；真实插件停启/重载后由 Host `migratePersistedState` 接收 schema 10 并写回 schema 11，再按恢复布局定位后续后台终端。编号不是新的 layout 算法，也不改变 DSH Session/terminal 真实身份或已有窗口去重语义。
6. **自动验证与真实边界。** 新增 `tests/windowOwnership.test.ts` 9 项（编号单调/删后不重用/重命名不改/持久还原；schema 7–10 缺编号迁移；非法编号拒绝；后台终端落 Session 页且不抢焦点；Session 移动跟随；旧终端移至别页仍保留且同身份不复制；关闭 Session 后由终端兜底；重启还原；弹窗背景目标/激活、placement 反查、无效目标 no-op）；扩展 `sidebarBridge` 验证 roster 与 DSH 官方自动路径带 `activate:false` 且不带 ambient placement、用户显式终端仍走跨页锚点；`controller` 验证跨页 `anchorPaneForSession`、pending native 页目标、编号保存/重启；`viewContracts` 锁定显示徽标与来源参数。总计 **24 文件、235/235 通过**；`npm run typecheck`、Client+Host strict `--noUnusedLocals --noUnusedParameters`、`npm run build`、`git diff --check`、`npm audit --omit=dev`（0）与 pack 通过。真实 DSH Desktop `0.3.0-rc.4` 插件重载后：原 schema 10 状态转为 schema 11，4 页编号 `#1–#4`、`nextWorkspaceNo=5`，实际 UI 标签显示编号，切回原活动 `#4` 后活动页恢复，除 schema/编号/计数器外与备份逐字段相同；未留临时窗口/工作区。真实 Agent roster 自动事件未在 UI 人工诱发，自动/官方双通道分类与去重由自动测试覆盖；未验证 Windows/Linux/DSH Web。

## 0.18.1 拖放命中修复

1. **0.18.0 的回归**：窗口改由稳定 portal 宿主渲染后，真实 `PaneView` 在 `.pane-layer` 中而不是 `.page-surface` 内。旧 `probeDropTarget` 用 `element.closest('[data-snap-pane-id]')` 找到目标后再要求 `pageElement.contains(paneElement)`；`pageElement` 是 `.closest('[data-snap-workspace-id]')`，对门户中的窗口为 null，因此预算子目标、空白尾区和同工作区/跨工作区重排全部得不到落点。拖动事件本身仍启动，浮签也显示，但既没有预览、松手也没有 reducer 提交，用户看到的就是“窗口拖动消失”。
2. **唯一命中实现**：`src/client/ui/dropTarget.ts` 的 `probeDropTarget` 从 `WorkbenchPanel` 抽出并作为 `document.elementFromPoint` 的可注入回调模块，便于纯单测。工作区标签命中不变；在活动工作区内，普通窗口从 `[data-snap-pane-id]` 取得目标 pane，再用 `collectPaneIds(page.layout).includes(paneId)` 反查所属页。收起窗口的 `[data-blank-tail-id][data-blank-tail-kind='pane']` 位于 portal 的 `.pane-frame` 内，按尾区的 pane id 反查所属页；分栏尾区仍在 `PageSurface` 内，保留 `pageElement.contains(tailElement)` 校验。非活动页、未知 pane、被拖窗口自身不产生 drop；空工作区仍取 `.page-surface` 的整块预览。`pendingPageId`/340ms 切页、四向 `snapZoneAtPoint`、rAF 合并预览与 `movePane`/`movePaneToBlankTail` 派发都不改。不要恢复任何对 portal pane/tail 的页 DOM 包含判断；新增窗口类型也必须保持 `data-snap-pane-id`/尾区数据属性与 reducer 归属一致。
3. **自动验证**：新增 `tests/dropTarget.test.ts` 6 项：无 `.page-surface` 祖先的 portal 窗格命中并生成右半预览；该结果交给 `movePane` 后 layout 实际重排；自身与惰性工作区 pane 不命中；无 page 祖先的收起 pane 尾区按状态归属命中；page 内的 split 尾区仍命中且极短尾区忽略；标签停留切换与空工作区填充不回归。`tests/viewContracts.test.ts` 锁定抽取后的 drop 模块不得包含 `pageElement.contains(paneElement)`。总计 **23 文件、222/222 通过**。
4. **真实验证**：DSH Desktop `0.3.0-rc.4` 用 Cmd+R 重新载入最终 0.18.1 Client。临时「工作区 5」中用真实新建窗口对话框创建两个文件目录窗口，再以系统指针从右侧窗口标题栏拖到左侧窗口下半部：拖动中截图显示目标窗下半区预览与「放入下半区」标签，松手后截图显示目标窗口占上半区、被拖窗口占下方全宽，实际发生 `movePane` 布局提交。关闭临时工作区和两个临时窗口后切回原「工作区 4」；最终已保存磁盘状态为 schema 10、4 工作区（示例工作区 C、示例工作区 A、示例调研工作区、工作区 4）、12 apps、2 documents，未新增持久字段。未在真实 UI 逐个重做收起尾区投放与停留切页，这些由命中单测和原 reducer/拖动测试覆盖；未验证 Windows/Linux/DSH Web。

## 0.18.0 稳定窗格宿主与浏览位置保持

1. **布局树只画几何锚点，不再拥有窗口实例。** `PageSurface` 的 `LayoutNodeView`/`SplitView` 递归渲染分割线和网格轨道；叶子返回空的 `.pane-anchor[data-pane-anchor]`。窗口子树由 `WorkbenchPanel` 对 `state.pages` 中所有 `collectPaneIds(page.layout)` 通过 `createPortal(..., host, paneId)` 渲染；宿主按 `paneId` 由 `src/client/ui/paneHosts.ts` 的 `PaneHostRegistry` 创建并常驻 `.home-pages > .pane-layer`。React 的身份因此只跟 `paneId` 走，不随布局树深度、父节点类型、窗口顺序或所属页面变化。不要改回把 `<PaneView>` 直接放在递归 `LayoutNodeView`/`SplitView` 内，那会在移动或重排时卸载并重建浏览器 guest。
2. **宿主绝不离开文档、绝不被重新挂到另一个父节点。** `PaneHostRegistry` 只在首次创建时把 host 追加到稳定的 `.pane-layer`；之后只在同一 host 上写 `left/top/width/height`，或设置 `visibility:hidden`、`pointer-events:none`、`inert`、`aria-hidden` 隐藏非活动页的窗口。不能移动 host、把它临时搬进“停车场”、设置 `display:none` 或换 portal 容器：只要 WebView 的祖先在文档中被移走/摘除，Electron guest 的文档和渲染进程就会丢（本轮曾复现 `网页进程意外退出`）。`.pane-layer` 自身 `pointer-events:none; overflow:hidden`，host 恢复 `auto`；不得给 host 加 `transform`、`contain` 或其他会建立 fixed 包含块/裁切右键菜单与弹窗的属性。
3. **几何来源与刷新时机。** `PageSurface` 的锚点仍由 `splitGridTracks`/`fullyCollapsedHeight` 对应的 CSS Grid 决定宽度、高度、收起与空白尾区；`WorkbenchPanel` 用 `useLayoutEffect([renderedPanes, activePageId, expandedPaneId])` 把最新 pane→page 映射交给 registry 并立刻 `sync()`，读取当前页锚点与 `.pane-layer` 的 `getBoundingClientRect()` 复制坐标/尺寸。`expandedPaneId` 的宿主铺满整个 layer，`pane-frame` 内联 `position:absolute; inset:0; zIndex:30` 仍相对 host 填满，保留 0.15.1 的焦点环/全屏几何。分隔线拖动由 state.pages 更新触发同一同步；DSH 窗口/侧栏/网格尺寸变化不经过 state 时，由 layer/锚点上的单个共享 `ResizeObserver` 调 `sync()`。不要把每帧读取布局重新加回 `PageSurface`，也不要把滚动位置/选区/表单状态写进持久化 schema。
4. **层叠、输入与无障碍。** `.pane-layer` 是 `.home-pages` 内的 `position:absolute; inset:0; z-index:4` 透明覆盖层，位于空页面锚点之上、`.aws-drag-layer`（200）与菜单/弹窗（900/1000）之下。活动页宿主 `visibility:visible; pointer-events:auto`，非活动页隐藏且 `inert`+`aria-hidden=true`；恢复时清掉这些状态。`PaneView` 内 `onPointerDownCapture`、标题拖动、`data-snap-pane-id`、`[data-blank-tail-id]`、焦点框都仍在其自身 DOM。`visibleBlankTailForPane` 的 DOM 查询必须指向 `.pane-layer` 下的真实 pane，不再是 `.page-surface`；拖放命中由 `dropTarget.ts` 按 `paneId` 的状态归属解析，不能要求 portal 窗口具有页 DOM 祖先（见 0.18.1）。DOM/可访问性顺序以宿主创建顺序为准，不能为了重排宿主做 `appendChild`/`insertBefore`。
5. **生命周期边界。** 活动/非活动工作区切换、跨工作区移动、分隔线比例改变、收起/展开、全屏与 DSH 窗口尺寸变化都不卸载窗口：浏览器 WebView 保留同一 document、滚动位置、表单/焦点、SPA 状态与后退栈。真正关闭 pane/工作区、退出工作台模式或卸载插件会让 `retain(paneIds)` 清理不再存在的 host（其它 pane 不受影响），portal 清理会释放 WebView/lease；下一次打开同一个逻辑页面是新的 host 与 guest，从 `browserUrl` 正常重新加载。DSH 整页刷新/重启同样重建。`paneHosts.ts` 不持有持久状态，schema 仍 **10**。
6. **自动验证。** `tests/paneHosts.test.ts` 3 项覆盖同一 host 在不同锚点之间几何迁移而非移动父节点、全屏/非活动页隐藏与恢复、关闭后清理可重开；`tests/layout.test.ts` 增加 `paneLeafTailPermissions` 的根/行/列/嵌套权限测试；`tests/viewContracts.test.ts` 契约锁定 `createPortal`、共享 `.pane-layer`、`useLayoutEffect` 更新与无停车场实现。0.18.0 当时总计 **22 文件、216/216 通过**；typecheck、双 strict、build、audit(0)、diff、pack 通过。真实 DSH Desktop `0.3.0-rc.4` 用带 load id/scrollY/交互标记的本机 HTTP fixture 验证：`load #2, scrollY=2803` 在分隔线 50→56、收起/展开、全屏/退出、移入新工作区、切走再切回后保持同一 load/偏移；没有重载或 guest 退出。0.18.0 发布时真实系统鼠标拖动标题栏未复测（桌面当时有用户输入，CUA 拒绝 USER_ACTIVE），这正是当时遗漏 0.18.1 拖放命中回归的原因；0.18.1 已补做真实物理拖动并修复该命中路径。详见 STATUS 0.18.0/0.18.1。

## 0.17.0 Session 焦点同步与工作区状态提示

1. **工作区标题是 DSH 状态表的只读投影。** `src/client/ui/state/sessionStatus.ts` 从 `WorkPage.layout` 的全部 pane 找 `kind==='session'` 的 app，按 `sessionId` 去重；`dsh-terminal` 只是借 Session id 路由的终端窗口，和各本地窗口一样不计入。`sessionIdsForPage` 的结果供 `WorkspaceSessionStatusIndicator` 逐工作区使用；后者通过 `dsh.useSessionStatus` 与 `dsh.useSessions` 直接订阅 DSH 根级实时快照（对应 Client `ctx.uiSession.sessionStatus` / `ctx.sessions.list`），没有轮询、Host 路由、持久字段或插件私有状态表。`WorkbenchPanel` 只把 hook 引用传给小组件，隔离状态变化，不重渲染 Session 正文。
2. **优先级与展示必须与 DSH 行一致。** `deriveWorkspaceSessionStatus` 对每个打开的 Session 依次判断：`pendingInteraction.kind` 属于 `approval`、`plan-review`、`question`（DSH 行展示的三种用户注意态）→ warning；`running`（状态表值优先，缺失时回落列表 summary）或该 Session 的 `subagentCatalog` 中有运行中的子代理 → ongoing；`completionUnread===true` 时，`completionFailed===true` 为 error，否则 done。聚合时 warning > ongoing；未读里 error 优先于 done，避免把失败完成报成绿色；空闲不显示。`WorkspaceSessionStatus.tsx` 输出 `data-status` 与中文数量标签，并用 `aria-describedby` 关联到标题按钮。点的核心 6px/外框 10px、转圈 14px 与 1.5s 旋转/呼吸弧线、forced-colors 与 reduced-motion 均对齐 DSH `StateDot`；颜色只用 `--dsw-alias-state-{success,warn,error,idle}-primary` 与 `--dsw-alias-label-tertiary`，不要写死主题色。
3. **DSH 原生已读确认的唯一支点是 `retainedBy.mainView`。** DSH `ui-session-status` 只给可见且聚焦的主视图所保留、且 `openState==='open'` 的 Session 隐藏/确认未读。工作台原先把焦点只记在 `WorkbenchState.focusedPaneId`，DSH 主槽又被 native bridge 隐藏，因此其 `mainView` 与用户实际聚焦的工作台窗口可以脱节。`WorkbenchController.focusedSessionTarget` 只在 `modeEnabled`、活动页存在包含该 pane 的 layout、该 pane 等于 `focusedPaneId`、不在 `collapsedPaneIds` 且没有被另一 `expandedPaneId` 挡住时，返回 Session app 的目标（普通子代理 `childSessionId` 与 `{parentSessionId,childSessionId,mode}` 路由）。编辑、浏览、终端、空工作区、其他页面、收起和被遮挡窗口都返回 null。不要退回“任何最近聚焦过的 Session 都算查看”。
4. **焦点镜像与失焦释放。** 每次工作台状态提交与启动恢复时，用微任务合并 `scheduleViewedSessionSync`（0.22.1 起不再由 Session 列表发布触发，原生选择先由 Conversation bridge 捕获）；`syncViewedSession` 比较当前 `mainView` 行与 `focusedSessionTarget`。需要切换时调用公开 `ctx.uiWorkspace.openSession(target)`；没有可查看的 Session 时调用 DSH `uiWorkspace.clearMain()` 释放隐藏主引用，并立即 `ctx.layout.selectPanel(PANEL_KEY)` 保持工作台可见，避免原生 Conversation 短暂接管。`openSession/clearMain` 自身也会切到 Conversation，两者之后都必须恢复 `PANEL_KEY`。`clearMain` 在 `0.3.0-rc.4/rc.5` 是 `uiWorkspace` 的内部方法而非公开类型成员，已 `typeof` 能力检测并只警告一次；升级 DSH 时必须重新查看 `dsh-client-ui-workspace` 与 `dsh-client-ui-session-status`，不能把它当作稳定 SDK，更不要改为手调 `sessionStatus.mark()` 或自写阅读状态表。
5. **退出、卸载与竞态。** `lastViewedSession` 记住最近的合法目标（含子代理路由），让 `setModeEnabled(false)` 在失焦已清空 DSH main 时重建原生视图，并在 `dispose()` 时恢复；当前仍有 main 时不重复 `openSession`，避免刷新/重排。镜像只改变 DSH 的“正在查看”选择，不创建/关闭 Session、不抢 DOM 焦点、不移动窗口、不重置会话绑定或文档；原生桥接若因列表变化再次回调 `openSessionFromMain`，reducer 只聚焦已有 app。快速多次焦点变化由单一微任务使用最新 state 合并。DSH 自身仍按整页 visibility/focus、binding openState 与已加载事件执行确认，所以窗口失焦期间不会确认。
6. **自动验证与真实边界。** 新增 `tests/sessionStatus.test.ts`（5 项纯派生：归属/去重和排除终端、优先级、待交互种类、失败优先、子代理运行与状态回落）、`tests/sessionStatusContracts.test.ts`（3 项 hook/token/几何/焦点-释放契约），`tests/controller.test.ts` 新增 3 项并扩展动态模拟 DSH 列表（焦点/失焦/切页/收起/退出恢复/子代理路由）。总计 **21 文件、211/211 通过**；typecheck、Client+Host strict `--noUnusedLocals --noUnusedParameters`、build、diff、audit(0)、pack 通过。真实 DSH 0.3.0-rc.4 重载最终构建后，标题点/转圈与侧边栏同源状态一致；未在真实 UI 人工诱发一次新的完成轮次来观察自动确认，该时序由 DSH 原生实现与控制器测试覆盖。状态 schema 仍 **10**，无迁移。

## 0.16.0 本地 HTML 预览与默认浏览器交接

1. **状态模型（schema 10）**：`AppKind` 不新增窗口种类；HTML 预览仍是 `browser` app，带可选的 `htmlPath` 与 `directory`，且与 `browserUrl` 互斥。`NewWindowSpec` 的 browser 分支接受 `{htmlPath, directory}`，`appFromSpec` 建 `browser` app、不添加 `documents`；`appSpecIsWellFormed` 校验绝对路径、`.html/.htm`（`isHtmlPath` 大小写不敏感）、必须带目录且不能同时有 `url`。`validateState.isCurrentApp` 要求 preview app 的 `htmlPath` 是支持的绝对 HTML 路径、`directory` 绝对且 `browserUrl` 不存在。`setBrowserUrl` 对带 `htmlPath` 的 app 恒为 no-op；`appDirectory`/`windowPresentation` 返回 HTML 父目录与 `HTML 预览 · 文件名` 标题。`SCHEMA_VERSION=10`、`LEGACY_SCHEMA_VERSIONS=[1..9]`；schema 7/8/9 直接升版本后过当前 validator，6/4/5/1–3 沿原链补齐后升到 10。**不要**把 preview URL 写进 `browserUrl` 或 `documents`，否则重挂载恢复的是过期随机端口。
2. **文件打开与源码入口**：`openFileSmart` 与 `openLinkedFile` 对 `isHtmlPath` 走 `openHtmlPreviewInPage`：在当前工作区找 `app.kind==='browser' && app.htmlPath===path` 的已有预览，找到就聚焦/展开/退出全屏，否则用来源 pane 分出新预览（`openFileSmart` 固定 row、`openLinkedFile` 按来源宽高比）。`FilesPane` 单击 HTML 默认预览；文件 **右键**（仅 HTML 行）显示「浏览器预览 / 编辑源码」，非 HTML/空白保持原「显示隐藏文件」菜单。`EditorPane.openLinkedPath`、`SidebarRightBridge.openFileResource` 在 HTML 分支先 `flushDirtyDocument` 再 `openLinkedFile`；`NewWindowDialog` 的文件选择把 `localFileKind==='html'` 映射为 preview spec 并在创建前 flush。显式编辑走新 action `openFileSource`/`openEditableSourceInPage`：已有 editor 则复用并切到该路径，否则用与链接相同的方向从来源 pane 新建 editor 并建文档缓冲；`openFileSource` 绝不创建或驱动浏览器。`htmlPreviewRefresh.ts` 是仅内存的按路径订阅/通知表。
3. **预览服务（`HtmlPreviewServer`）**：每个 `WorkbenchHost` 一个实例，首次 `html-preview/open` 时懒启动 `createServer` 并 `listen(0,'127.0.0.1')`，退出在 `host.dispose()` 关闭连接/服务。每个实例有 24 字节随机的 base64url capability token；每个 HTML 所在目录 realpath 对应一个 12 字节随机 hex `rootId`，URL 为 `http://127.0.0.1:<port>/html-preview/<token>/<rootId>/<编码相对路径>`，不包含本机绝对路径。`register` 仅接受普通 HTML ≤64 MB 且 realpath 位于根内；`decodePath` 逐段解码并拒绝空段、`.`/`..`、以 `.` 开头、斜杠/反斜杠/NUL；`resolveTarget` 对 `realpath` 后目标做根内与隐藏路径复核，拒绝符号链接逃出目录；目录只服务其 `index.html/.htm`，无尾斜杠先 308。方法仅 GET/HEAD（其余 405）；支持单区间 Range（206/416）；响应 `cache-control:no-store`、`x-content-type-options:nosniff`、`referrer-policy:no-referrer`，避免 capability 随 Referer 外泄；所有文件 ≤64 MB。**不要**放宽成可列目录、写文件、跟随逃逸 symlink、暴露任意 Host 根或把 token 放进持久 URL。
4. **预览的 Host/Client 接线**：`WorkbenchHost` 增 `html-preview/open`（校验 HTML 后 `register`，返回 URL）、`html-preview/resolve`（仅当 URL 属于本实例时映射回根内真实文件路径）、`html-preview/open-external`（映射当前预览 URL 为本地 HTML 或把外部 HTTP(S) URL 交默认浏览器；映射失败用调用方传的 HTML 路径）。`workbenchApi` 增三个方法；`BrowserPane` 以 `previewPath=app.htmlPath` 进入预览模式：挂载时向 Host 取 fresh URL，**不**派发 `setBrowserUrl`，不写入历史，地址栏/历史/密码按钮不渲染；URL 失效或文件被删除显示中文错误 overlay，重试/刷新会重新向 Host 取 URL。访问器 `onOpenRequested` 在预览模式下用 `html-preview/resolve`：本机 HTML 解析回路径后创建第二个工作台预览，外部 HTTP(S) URL 新建普通浏览器窗口；解析到非 HTML 本地文件时忽略，**不要**让不可信预览页面经 `openWithDefault` 启动任意本机应用；普通浏览器模式保留原 route。
5. **工具栏、刷新与事件**：预览工具栏只保留后退/前进、刷新、文件名、`编辑源码`（`data-testid="html-preview-edit-source"`）、`用默认浏览器打开`（`data-testid="browser-open-default"`）。`subscribeHtmlPreviewRefresh(path)` 在每次保存/再次选择预览时让 `previewReloadTick` 加一并从 Host 取根 URL 重新载入（从 About 页回到根页）；普通刷新按钮在当前 URL 可复用时 `webview.reload()` 当前页，只有无 URL 或 `loadError` 时才重新取根 URL。预览不记历史；`onOpenRequested` 的 popup 路由见上。不要移除 `safeBrowserUrl` 校验或直接把 `<iframe>` 作为预览容器（需要 DSH guest 的进程内隔离与分区）。
6. **保存后预览**：`WorkbenchController.flushDirtyDocument(path)` 只对 `status==='ready'` 且 `content!==savedContent` 的文档抓取当前快照，`writeFile` 成功后才派发 `docSaved(path,savedContent,savedAt)`；写入失败向上抛出并保持 dirty。写入期间的新编辑不会因旧快照的 `docSaved` 被错误标为已保存。`FilesPane.openFile`、`EditorPane.openLinkedPath`、`SidebarRightBridge.openFileResource`、`NewWindowDialog` 提交前调用它；`EditorPane.save` 改为返回 boolean，HTML 的 `openPreview` 在 dirty 时先 await 保存成功，再 `requestHtmlPreviewRefresh(path)` 并派发 `openFileSmart`。工具栏按钮文案动态为「保存并预览」或「浏览器预览」，按钮禁用态避免并发；保存失败保留 `editor-save-error`。HTML 编辑器不再渲染通用 `DefaultAppButton`；非 HTML 编辑器/图片/文档仍保留。
7. **默认浏览器交接**：`BrowserPane` 中普通浏览器主按钮改为调用 `handOff('default')`（`browser/open-external`，Host 仍用 `openUrl`/`openBrowserUrl` 白名单与无 shell argv，保留 legacy `edge` target 供兼容但 UI 不再调用）。预览模式的 `handOff('default')` 调 `openHtmlPreviewExternal({path, url})`：Host 先 `resolveFileUrl(currentUrl)` 得到当前预览实际文件（同标签导航到 About 后打开 About）；若 URL 不属于本预览服务则把校验后的 HTTP(S) URL 经默认浏览器打开；仅当 URL 属于预览服务却无法解析时才回退传入的根 HTML 路径；系统打开由 `documents.openWithDefault` 完成，不读任何外部浏览器 profile/Cookie/密码。错误 banner 只显示错误与「重试」。`START_ERROR`、隔离提示与状态栏均改为默认浏览器/本地 HTML 预览措辞。
8. **自动验证**：新增 `tests/htmlPreview.test.ts`（10 项：文件分类、静态资源/目录/HEAD/Range/no-store、路径/隐藏/symlink/写请求/随机 token/大小拒绝、Host 三路由及启动 hook、默认预览状态/reuse/collapse/source/spec/persisted 校验、刷新事件）；新增 `fileKinds` HTML 分类断言、`controller` flush dirty/失败保持 dirty、`sidebarBridge` HTML 资源走 `openLinkedFile`、`viewContracts` 的 preview/handoff/服务边界契约；schema 期望更新为 10。最终 **19 文件、200/200 通过**；typecheck、Client+Host strict `--noUnusedLocals --noUnusedParameters`、build、diff、audit(0) 通过。真实 DSH 0.3.0-rc.4 验收与边界见 STATUS 0.16.0；未在此轮真实 UI 点击外部浏览器启动按钮。

## 0.15.1 窗口交互修复

1. **焦点框与收起高度**：`.pane-focus-ring` 是 `.pane-frame` 的绝对定位兄弟。`collapsed` 时给 ring 内联 `inset: '0 0 auto 0'; height: 36`，只包围 36px 标题栏，不覆盖 `BlankTail` 下方的空白。非收起/全屏状态仍 `inset:0` 覆盖完整窗格。这个局部判断不能改回对整列/尾区的祖先类切换。
2. **全屏包含块**：0.15.0 为焦点环给 `.pane-frame` 加了 `position: relative`，而全屏几何仍把 `position:absolute; inset:0; zIndex:30` 放在 `.pane-slot` 上，导致全屏被限制在所在网格单元。0.15.1 将全屏定位移到 `PaneView` 的 `frameStyle`（`.pane-frame` 内联 `position:absolute; inset:0; zIndex:30; width:auto; height:auto`）；当时包含块是已定位的 `.page-surface`，0.18.0 起是铺满 layer 的绝对定位 `.pane-host`，视觉效果仍是覆盖整个工作区；slot 不再分得全屏样式。不要删除 `.pane-frame { position: relative }`，否则焦点环会相对整页定位；若调整焦点方案，必须同时保留全屏包含块测试。
3. **新建弹窗布局**：左侧每个类型按钮新增 `.new-window-category-text`（`flex:1; min-width:0`）；标题保持单行省略，下方 `.new-window-category small` 改为 `overflow-wrap:anywhere; white-space:normal`，可随文字内容自然换行且不撑破 182px 栏。位置网格中心不再是 `aria-hidden` 的标题文字，而是正式 `role=radio` 的「自适应」按钮（`data-testid="new-window-placement-auto"`）；`PlacementDirection = InsertionZone | 'auto'`。选择 `auto` 时普通工作区的提交 `placement` 为 `undefined`，`createWindow` 省略该字段，`openNativePageWindow` 传 `undefined`，reducer 走既有的 `layoutAcceptingNewPane` → `chooseInsertionSlot` 非 focus 自动分配；空工作区和空白尾区仍优先强制 `fill`/`blankTail`。副标题、位置说明与按钮选中态同步更新，不能把中心格恢复成占位文字或强制以 `largestPaneId` 为显式目标。
4. **Session 分组折叠**：`NewWindowDialog` 的局部状态从 `collapsedGroups` 改为 `expandedGroups`，初始空 `Set`，因此所有工作区分组默认折叠；点击组头只切换该组，`aria-expanded` 与是否渲染 `role=listbox` 子项同步。搜索输入非空时把当前全部组 key 放入 `expandedGroups`，便于直接看到匹配结果；清空后保留当前展开集合。此状态仅存在于弹窗实例，不持久化、不改变会话或工作区。
5. **回归测试**：`viewContracts` 锁定 36px 收起焦点框、category 文本换行、自适应控件与无 placement 分派、默认折叠集合和全屏定位在 frame 上；`workbench.test` 新增无 placement 的 `createWindow` 与显式自动 `chooseInsertionSlot` 结果等价的几何断言。总计 **18 文件、187/187**。

## 0.15.0 订阅隔离、交互热路径与轻量动画

1. **稳定动作 context + 精确状态切片。** `WorkbenchContext` 只提供 `home/dispatch/controller/hooks/renderSession/SessionProvider` 和稳定回调；`WorkbenchUiContext` 仅放 `renamingPaneId`。任何状态变化不得整体替换 context，否则 React 会绕过 memo 重渲染全部 DSH 子树。`useWorkbenchState(selector,isEqual=Object.is)` 用 `useSyncExternalStore` 和 ref 缓存选中值；仅状态快照改变才重新执行 selector，值相等保留旧引用。`PageSurface` 选本页 page 和以 `\n` 连接的 collapsed key（无变化页不重渲染）；`PaneView` 分别选 pane/app/自身 collapsed/expanded/focused/dirty/目录，选单原语 liveSession（标题+\0+cwd）而非整个 sessions 对象；`NewWindowDialog` 的 `pickerSessionSignature` 排序后编码 id、标题、cwd、origin、blank，忽略 updatedAt/token/usage，签名相等不重渲染，sessionGroups memo 依赖签名；dialog/focus 输入仍各自本地状态。
2. **memo 边界与订阅副作用。** `memo` 包装所有叶子窗格、`SessionWindow`、`NativePageWindow` 与 `PageSurface`；SessionWindow 比较器只比较身份/session路由，不因自定义标题变化重渲染 DSH。参考句柄变化通过 `controller.subscribeSessionReference` 侧通道通知（仅 retain 成功/release 触发），不能只依赖全局 store。`useWorkbenchTheme` 仅在 Terminal/DshTerminal 内订阅。顶层控制器保存仍发布 `saving` 快照，但选择器组件不受影响。`EditorPane/FilesPane/ImagePane/PdfViewer/SpreadsheetViewer` 读取 `controller.getSnapshot().state.paneUi[paneId]` 用于恢复，不对自身写回建立订阅；`CodeEditor` 用 `lastValueRef/applyingExternalRef` 防止外部 prop 回写重复 onChange 或整串 `doc.toString()` 检查，选区写回 120ms 防抖（滚动仍 140ms）。`pickerSessionSignature` 等纯函数由单测锁定。
3. **持久化与关闭热点。** `WorkbenchController.commit` 仅在 schema/workspaceRoot/modeEnabled/pages/activePageId/panes/apps/documents/editorSettings/paneUi 引用变化时 `scheduleSave`；focused/expanded/collapsed/terminalCwds 仅运行时，不安排落盘。焦点/折叠/全屏不会改变这些字段。`requestClosePane` 确认未保存编辑器后派发 `ptyKill`（若终端）并立即 `dispatch({type:'closePane'})`；移除 `closingPaneIds/closeTimersRef/150ms` 和整窗淡出。`PageSurface` 分隔线拖动在 pointermove 只算比例并 rAF 合并，cleanup flush 最终比例；`WorkbenchPanel` 拖动 pointermove 合并 elementFromPoint/probe 到 rAF，pointerup 先 flush 确保落点/悬停定时器正确。
4. **避免强制布局与祖先失效。** `.pane-slot`/`.pane-frame`/`.pane-body` 类名保持静态；收起/全屏几何、内容隐藏与 pointer-events 用 React `style` 写到实际元素，焦点框是条件挂载的兄弟绝对覆盖层 `.pane-focus-ring`。移除 `.is-focused/.is-collapsed/.is-expanded` 等在含 DSH 的祖先上的动态类以及对应后代 CSS。`BlankTail` 无 hooks/observer/layout 读取：`.pane-blank-tail { container-type:size }` + `@container (max-height:47.99px)` 隐藏按钮；点击尾部空白时仅用 `clientHeight<48` 守卫。`PageSurface` 不再使用 `useLayoutEffect` 量几何或 `Element.animate` 整窗 FLIP。`.page-surface:not(.is-active)`、被遮挡/收起的 pane-body `contentVisibility:'hidden'` 保留完整 DOM 与状态但跳过布局/绘制。移除 `backdrop-filter`。
5. **仅合成器友好反馈。** 焦点框新增 `.pane-focus-ring` 140ms opacity 淡入；空白尾区 180ms opacity+translateY(-4px) 滑入；可见 pane-body 160ms opacity 0.55→1 淡入（内联 animation 仅在非 hidden 时存在，收起时移除，展开重启动画）。`PaneView` 在点击动作前通过 `rememberHeaderOrigin` 记录标题栏 rect（折叠/展开按钮、上下文菜单、标题拖动 pointerdown），`useLayoutEffect([collapsed,expanded])` 在状态提交后读取新 rect，仅对标题栏自身 WAAPI `translate(old-new)→0` 180ms；网格/正文不做高度 FLIP。`prefers-reduced-motion` 跳过 JS 动画且 CSS `animation:none!important`。保留原菜单、弹窗、分组出现动画和尾区 hover 颜色过渡。
6. **验证边界。** 内置临时 render 计数探针和 collector 已删除。184 自动测试包含控制器引用通知、仅运行时变更不落盘、picker 签名稳定与动画/无强制布局 CSS 契约。真实 DSH 的帧耗数据详见 STATUS：稳定流式工作台组件渲染 0 次、平均约6.1ms/p99~6.9ms，但另一会话流式追加时收起/展开 rAF 仍约35–62ms；同步事件毫秒级。content-visibility:auto 注入测试未见收益且改变估算滚动高度，没有纳入实现。

## 术语与数据

- **工作区 / Workspace**：顶层标签对应的 `WorkPage`；所有页面始终挂载，非活动页用 CSS 隐藏。它是用户安排窗口的桌面。
- **窗口 / Window**：`LayoutTree` 的一个 `Pane` 叶子，指向一个 `AppInstance`。Session、插件页、文件树、编辑器、终端都是一等窗口。`paneId` 是它的稳定身份；移动窗口不会更换 `paneId` 或 `appId`。
- **空白工作区**：`layout === null`。用户显式新建工作区时得到它；第一次点击 Session/插件会填满整块区域。没有窗口的工作区仍是合法工作区，可以删掉，最后的工作区不能删。
- **会话**: `AppInstance(kind:'session')` 通过 `sessionId` 绑定真实 DSH Session；**原生页**: `kind:'dsh-page'` 通过 `panelId` 绑定一个 main key。

`WorkbenchPanel` 顶层是工作区标签条和 `PageSurface`。`PageSurface` 在 layout 非空时递归渲染 `SplitNode` / `PaneView`；为空时渲染空工作区引导和三个本地窗口入口。

## 自动放置：点击 Session/插件不再新建工作区

`openSessionWindow` / `openNativeWindow` 先在**所有工作区**中按 `sessionId` / `panelId` 去重：已存在就把 `activePageId` 切到它的工作区，不改布局、不重复创建 app。不存在时，才在当前 `activePageId` 工作区创建新窗口。

放置算法在 `src/client/ui/state/layout.ts` 的 `chooseInsertionSlot(layout)`，完全由布局树的归一化几何决定，不读屏幕 DOM，所以 reducer、恢复和测试结果确定：

1. `collectPaneRects` 把根矩形 `{0,0,1,1}` 沿每个 split 的 direction / ratio 传给所有叶子，得到每个现有窗口的归一化矩形。
2. 对每个叶子的四条边（新窗口放右侧、下方、左侧、上方；各占目标矩形一半）生成候选。方向始终为 `row`（左右）或 `column`（上下），ratio 0.5。
3. 候选得分：

   ```text
   score = area × shape × widthFit² × heightFit²
   area  = newRect.width × newRect.height
   shape = exp(-abs(ln((newRect.width / newRect.height) / 1.1)))
   widthFit  = min(1, newRect.width  / 0.19)
   heightFit = min(1, newRect.height / 0.27)
   ```

   `area` 奖励能提供更大新窗口的现有窗口；`shape` 使窗口倾向接近 1.1:1 的可用形状（宽矮的叶子更容易左右拆，高窄的叶子更容易上下拆）；`fit` 重罚宽度低于 19% 或高度低于 27% 的候选，保护已很窄的文件树/已挤压的窗口。
4. 取最高分。叶子按布局顺序访问，方向按 `right, bottom, left, top` 访问，浮点近似相等时保留先到者，因此平局偏好右侧或下方。若所有候选都低于舒适阈值，仍选分数最好的一个，绝不暗中新建工作区。

默认主页里，最佳候选通常是最大的编辑器列的下半区：新 Session 得到约 47% × 50% 的区域。空白工作区没有候选，第一个窗口直接占满。

其他显式路径：顶部「新工作区」派发 `addPage`，追加 `layout:null` 的 active workspace；空工作区引导可派发 `addLocalWindow` 添加本地窗口；窗口标题栏的「移到新工作区」派发 `movePaneToNewWorkspace`，把该窗口从原树移除并创建只含它的新工作区（原名/窗口标题作为初始工作区名）。默认点击从不走这些路径。

## 拖动与四向贴靠

实现在 `WorkbenchPanel` 的 `beginWindowDrag`（React 外层的 pointer 事件闭包），由 `PaneView` 的标题栏拖动把手启动：

1. 标题栏 `.pane-drag-handle` 上 pointerdown（主键、主 pointer），移动超过 5 px 才进入拖动；`pointermove/up/cancel`、`keydown(Escape)`、window blur 都挂在 window 上，并在结束时全部清理。`body.is-moving-window` 统一 cursor / selection。
2. 每次移动用 `document.elementFromPoint` 检查真实 DOM：`[data-workspace-tab-id]` 是工作区标签，`[data-snap-workspace-id]` 是工作区表面，`[data-snap-pane-id]` 是窗口。
3. **切工作区**：指针停在另一个工作区标签上 340 ms 才 dispatch `setActivePage`，标签出现待切换高亮；不把标签当作落点。切换后同一指针位置再探测，进入目标工作区的内容区域后才会有落点。移出标签会取消计时器。
4. **选落点**：`snapZoneAtPoint(clientX, clientY, rect)` 以目标窗口中心为原点，比较归一化横向/纵向偏移；横向占优取 left/right，纵向占优取 top/bottom。四个方向都是目标窗口的一半。`snapPreviewRect` 计算覆盖层矩形。这保证了落点位于右半侧（且不是靠上/下的中央区域）时进入右半区，同时支持真正的上/下半区。
5. **预览**：`.aws-drag-layer` 是 `.aws-root` 内的绝对定位、`pointer-events:none` 覆盖层；`.aws-snap-preview` 显示目标窗口将被让出的那半矩形和「放入右半区」等文案；`.aws-drag-ghost` 跟随鼠标显示窗口题名和操作提示。两者都在 reducer 提交之前出现。
6. **提交**：pointerup 只有在存在落点才派发 `movePane {paneId,targetPageId,targetPaneId,zone}`。`Escape` / pointercancel / blur 只清理预览，不改布局。
7. **reducer**：先在源树 `removePaneNode`，再把同一个 `paneId` 通过 `dockPaneNode` 插到目标叶子的指定边；目标旧叶子保留在原位并占另一半，同页移动也是先移除再插入，所以不会重复。目标为空时只接受 `zone:'fill'` 并直接用该 `paneId` 作为唯一叶子；落在自身上、未知目标、非空工作区的 fill 都是 no-op。成功时 activePageId 切到目标并清掉临时展开。
8. **移动不会销毁持久状态，0.18.0 起也不再移走窗口 DOM**：same `paneId` / `appId`，文档缓冲、SessionReference、Host PTY、captured native props 都在 controller/state 层；0.18.0 把每个窗口的 React portal 固定到稳定 pane host，同一工作区内移动/调整或跨工作区移动只更新宿主的坐标/尺寸，不重建子树，因此浏览器 document/滚动、React 局部状态和输入法组合态也可保留。真正关闭窗口再打开仍会卸载重建，未保存文档由 controller 缓冲负责保留。

同工作区也可把一个窗口拖到另一个窗口的任意一半重排；源工作区失去最后一个窗口后保留为空白，不会自动删除。

## Client 生命周期

`src/client/index.tsx` 的 `apply(ctx)`：创建唯一的 `WorkbenchController`；`ctx.effect` 注入 CSS、启动 controller、安装 native bridge，dispose 时全部撤销；`sidebar.footer.action` 注册全局模式 switch；root `main` 注册 `WorkbenchPanel` 并声明唯一 session-scoped child `agent-work-studio.session`。Session 引用/释放、native capture 和模式切换沿用 0.3.0：

- 每个 session app 用 `ctx.sessions.retain(...facets conversation)` 持有自己的 Reference；关闭窗口或删除工作区时由 `syncSessionReferences` release，模式关或拖动都不 release，dispose 全 release。
- 关闭模式只把 `modeEnabled:false` 并 `layout.selectPanel(lastNormalPanelId)`；不删 page/window、不杀 PTY。再开时恢复工作区布局；如果当时 native 主区有 Session/页面，按上面的自动放置规则打开或聚焦。
- `nativeBridge.ts` 仍是按当前 DSH 版本适配的 live main entry wrapper：模式关渲染 original props，模式开捕获真实组件/props 后由 `NativePageWindow` 渲染；dispose 只在 entry.component 仍等于 wrapper 时恢复。
- `SessionWindow` 仍以 `SessionProvider(session=ref)` + `conversation.content(embedded)` 显示真实 DSH 对话；一个工作区现在可同时容纳多个 Session 窗口。

## 0.7.0 行内预览、数学与文档

### 文件分流与数据模型

- `fileKinds.localFileKind` 在 markdown/image 之外增加 `document`：`.pdf/.docx/.pptx/.xlsx`（大小写不敏感）→ document；`.csv/.tsv` 仍是 text editor；`.md/.markdown` 仍是 editor。`AppKind` 增加 `document`，`NewWindowSpec`/`appFromSpec`/`appSpecIsWellFormed`/`paneDirectory`/标题/图标/`NewWindowDialog`/`PaneView` 都有对应分支。document app 只持久化绝对 `filePath`/`directory`，**不创建 documents 缓冲、没有保存/脏状态**。
- `openFileSmart` 对 document 复用当前工作区已有 document 窗口（`openDocument` 更换路径）或从点击的文件窗格右侧分出新窗口。`WorkbenchDocuments.read(path)` 先通过共享 `WorkbenchFiles.resolveExistingFile` 做 realpath/stat/普通文件校验，再按扩展名读取。
- `WorkbenchState.editorSettings` 为全局持久字段；`markdownViewMode` 仍按 editor app。schema **6**（见下）。

### Markdown 行内 Live Preview

- 不再使用 0.6 的顶层块全文替换。`markdownLivePreview.ts` 每次文档变化用 `@codemirror/lang-markdown` 的 parser 重新解析（语法树），为标题行加 `cm-md-heading cm-md-h1..h6`，为该行的 `HeaderMark` 在选区不相交时加 replace-empty；光标进入标题只那行的 `#` 重新出现，标题字号/行高/字重不随活动态切换。
- `StrongEmphasis` / `Emphasis` / `Strikethrough` / `InlineCode` / `Link` / `Autolink` / `TaskMarker` / `Image` 使用 Lezer node offsets。未相交时隐藏 marker/URL（用空 replace）并用 mark 或 widget 呈现；相交时保留整个单元原文。嵌套样式各自判断；离开后标记重新隐藏。`TaskMarker` 在非活动时变成禁用 checkbox，图片经 `renderMarkdownInline` + `hydrateMarkdownDom` 作为 inline image widget；链接 mark 带 `data-md-href`，Cmd/Ctrl 点击由 `EditorView.domEventHandlers` 打开。
- 结构块保留 block widget 方案：顶层 Table、FencedCode/CodeBlock、HorizontalRule 与 `block:true` 的显示数学非活动时整块替换成 `RenderedMarkdownBlock` 或 `MathBlockWidget`；进入其范围显示源码。widget 的 `eq` 比原文/路径（math 比 TeX/editPos），所以其它位置输入不重建同内容 widget；外层 `white-space:normal`/`display:flow-root` 防 CodeMirror 的 whitespace 继承与 margin 折叠。
- `createLivePreviewState` 返回 `{analysis, activeMath, decorations, inactiveBlocks}`。`inactiveBlocks` 是所有被 block widget 覆盖的行范围；`Prec.highest` 的 ArrowUp/Down 使用 `view.moveVertically`，若目标跳过未活动块（`block.from > caret && block.from <= moved.head` 正向；反向对称）则改为落到块边界展开源码。普通块内视觉行/折叠/多光标/非空选区仍交回 CodeMirror。
- `styles.css` 的 `.md-body` 字体/字号/行高原先硬编码 14px/1.75，现为全局 CSS vars；markdown 编辑器（`editor-markdown-shell`）的 `.cm-scroller` 使用正文 family，普通 code editor 仍 code family；标题 line class 用同一 em 比例；inline code/活动 fenced code 才使用 code font。`EditorView.lineWrapping`、tab size、indentUnit 在 `CodeEditor` 的 Compartment 里可重配。lineNumbers 通过 `.editor-hide-gutters .cm-gutters { display:none }` 隐藏 basicSetup 的 gutter（fold gutter 也一起隐藏）。

### MathJax 与公式悬浮预览

- `src/client/markdown/math.ts` 懒初始化单个 `mathjax-full` 3.2 渲染器：`liteAdaptor` + `RegisterHTMLHandler` + `SafeHandler`，TeX packages = `AllPackages` 排除 `require`/`autoload`/`html`，`SVG({fontCache:'none'})`；`safeOptions.allow.URLs='none'`。所有渲染是同步 SVG；返回 HTML + 可选 `data-mjx-error` 错误文本，500 项 LRU。不产生 `MathJax` startup/CSS 异步加载，也不联网。
- `engine.ts` 的 markdown-it 实例调用 `applyMathPlugin`：block ruler 识别行首 `$$...$$`（单行/多行）；inline rule 识别 `$...$` 与段内 `$$...$$`。inline/block 渲染到 `.md-math`/`.md-math-block`；TeX 解析错误输出 `.md-math-error` 原文 span，不抛到编辑器。代码段、fenced code、URL/CodeInfo 是 excluded ranges，`findMathRanges` 不给这些起点开公式；转义 `\$` 跳过。
- `markdownLivePreview` 先由 `analyzeMarkdown` 得到 `mathRanges`；非活动且成功的公式替换成 `MathWidget`（inline）或 block `MathBlockWidget`；错误只留原文并标 `cm-md-math-unrendered`。`selectionTouches` 相接的 math range 成为 `activeMath`（TeX trim），源码不再替换；showTooltip 只在有 `activeMath` 时返回 above tooltip。TooltipView.update 从 StateField 再读 activeMath 重绘 `MathPreviewTooltip`：标签 + SVG；错误时是文本错误，不抢焦点。点击 widget 的锚点是 `editPos`（contentFrom + trimStart 偏移），必须保持它在 TeX 内而不是 `$` 边界。
- 阅读 `.md-body` 中的公式由 markdown-it 直接输出同一 MathJax SVG；独立公式居中、横向滚动兜底；CSS 继承文字颜色并 max-width 缩放。所有公式源码仍是原始 Markdown。

### 全局编辑器设置

- `src/shared/editorSettings.ts`：`fontFamily ('system'|'sans'|'serif')`、`codeFontFamily ('system'|'menlo'|'consolas')`、`fontSize 11..28`、`lineHeight 1.25..2.4`、`tabSize 2..8 integer`、`wordWrap`、`lineNumbers`；`DEFAULT_EDITOR_SETTINGS`、`isValidEditorSettings`、`editorSettingsEqual`。schema 6 与 reducer 都校验，非法值不可保存。
- `EditorPane` 工具栏 `EditorSettingsButton` 打开可聚焦的 modal 面板；滑块 `onChange` dispatch `setEditorSettings`，恢复按钮 dispatch `resetEditorSettings`。状态写入全局 state，因此所有编辑器窗口共享；修改只更新 settings，不触 `documents`、dirty、模式。
- `editorTypographyStyle` 把设置映射为 shell 上的 `--aws-editor-font-size/line-height/font-family/code-font-family` CSS vars；`EditorPane` 和只读 `DocumentPane`（给 spreadsheet 网格用）都加在 root。`.aws-root` 提供 14px/1.75 默认值；`.md-body`、markdown `.cm-scroller`、PDF 独立画布之外的表单控件继承这些 vars。`CodeEditor` 的 wrap/tab Compartment 在 settings 变化时 dispatch reconfigure（不给 undo 增加改动）；font/lineHeight 只走 CSS 无需重构。

### 只读 PDF / Office / XLSX

- **PDF.js**：`pdfjs-dist@^5.4.624` 的 legacy ESM 主入口被 Vite 打进 CJS client；worker 用 `pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&inline` + `PDFWorker.create({port:new PdfWorker()})`。`getDocument({data,worker,cMapUrl,cMapPacked:true,standardFontDataUrl,wasmUrl,iccUrl,useWorkerFetch:true,isEvalSupported:false})`；`PdfViewer` 自己管理 `PDFDocumentLoadingTask`，卸载 destroy，worker 随 document。页数、像素比 canvas（cap 2）、IntersectionObserver 懒渲染、取消 renderTask、缩放/适应宽度/整页。**canvas 必须由 React ref 渲染，不可 `host.replaceChildren(canvas)`**：原做法与 React pending span 冲突会触发 NotFoundError 并使全工作台空白；局部 PaneErrorBoundary 仅兜底。
- **PDF assets**：`/agent-work-studio/assets` 是 owner auth GET route；`WorkbenchDocuments.readPdfAsset` 正则仅允许 `pdfjs/(cmaps|standard_fonts|wasm|iccs)/[A-Za-z0-9_.-]+`，用 `createRequire(import.meta.url).resolve('pdfjs-dist/package.json')` 找包目录、限制 8 MB、设置 MIME/nosniff；不接受用户路径。CMaps/标准字体/WASM 可离线使用。Client 默认 URL 为 `/agent-work-studio/assets/pdfjs/.../`。
- **Office**：`WorkbenchDocuments` 只有 `docx|pptx` 走 `OfficeConverter`；看到 `.pdf` 直接读 bytes，`.xlsx` 走 readSpreadsheetPreview。转换复制为 workDir 中 `source.<ext>`、独立 `UserInstallation`、`--headless --norestore --invisible --nodefault --nolockcheck --nologo --convert-to pdf --outdir`，超时 kill（默认 90s）；读 `out/source.pdf` 返回 base64 PDF；恢复删除整个 workdir。内存 LRU 最多 4 个任务结果，key 包含 path/size/mtimeMs；失败 Promise 不缓存。
- **macOS 字体**：LibreOffice 26.8 Homebrew cask 在全新 profile 下不读系统字体（实测中文 DOCX 变空白），`office.ts` 在 darwin 把 Fontconfig 指向 `/System/Library/Fonts`、`/System/Library/Fonts/Supplemental`、`/Library/Fonts`、`~/Library/Fonts` 与解引用后的 LibreOffice `Resources/fonts/truetype`，用每 workDir 的 `fontconfig.conf` + 共享 `tempRoot/fontcache` 作为子进程 `FONTCONFIG_FILE`。不要删；这是中文 DOCX/PPTX 真实验证通过的依赖。
- **XLSX**：`read-excel-file/node` 在 Host 读取 Buffer，返回 `{sheet,data}[]`；`formatCell` 转 string/boolean/UTC date/空值，上限 5000 行 × 200 列 × 200k 格，每格最多 4000 字符，`SpreadsheetSheet.truncated`。Client `SpreadsheetViewer` 只读：sheet tabs、行列号、sticky headers、滚动、截断提示。无公式执行/重算、无样式/合并/图表；CSV 不进这个 viewer。
- **默认应用**：`openDefault.ts` 的 `defaultAppCommand` 返回 platform-specific argv（darwin `/usr/bin/open [path]`、win32 `explorer.exe [path]`、linux `xdg-open [path]`），`openWithDefaultApplication` spawn `detached:true,stdio:'ignore'`，`spawn` 后 unref；无 shell。`WorkbenchDocuments.openWithDefault` 先 realpath/stat，host route `fs/open-external`。`DefaultAppButton` 在 editor/image/document toolbar，异步错误由 pane 的错误条显示。

### 0.8.0 已知边界

行内预览覆盖常用行内 Markdown、LaTeX、`[[双链]]`/`![[图片与笔记嵌入]]` 和 Mermaid 围栏；列表的 `ListMark` 仍显示原文 `-`，Table/FencedCode/显示 math 仍整块展开；不支持 Obsidian 插件生态、Callout、块引用 `^id`、frontmatter、脚注、标签、库级重命名联动或 `![[PDF 页面]]`。MathJax 不是完整 TeX 发行版；`\require` 外部宏、网络资源、任意用户宏包不可用。Mermaid 13 安全模式只渲染图表，不执行 click 回调；wikilink 全库搜索是有界的目录/文件名遍历。PDF 只有 canvas 查看，没有文本层/搜索/表单/密码输入。终端是内嵌 xterm.js，不是原生 Ghostty GUI，不支持 Kitty/Sixel 图形协议；这些字形由系统安装的 Nerd/CJK/emoji 字体决定。默认应用真实外部 launch、Windows/Linux 未在实机验证。应用无自动文件 watcher：外部改动需重新点文件或重试。

## 0.6.0 历史：文件类型与 Markdown 块级预览

> 以下为 0.6.0 交付时的结构记录；0.7.0 已用上面的行内 Live Preview 取代其编辑装饰实现。图片查看、markdown-it 安全渲染和文件分流仍沿用。

### 文件类型分流与只读图片

- `src/shared/fileKinds.ts` 是 Client/Host 共用的纯函数：`localFileKind(path)` 以大小写不敏感的扩展名分流 `.md` / `.markdown`、图片 MIME 或普通文本；`.mdx` 不当作 Markdown。`AppKind` 新增 `image`，`NewWindowSpec` 新增 `image {filePath,directory}`；图片 app 只持久化路径和目录，**不创建 `documents[path]` 文本缓冲**，也没有保存/脏状态。
- `openFileSmart` 遇到图片时复用当前工作区已有的 image 窗口（换路径）并聚焦，否则从被点击的文件窗口右侧拆出一个 image 窗口；`openImage` 只更新 image app 的路径/目录。新窗口弹窗的“打开已有文件”按同一类型分流。文件树图标用图片图标，Markdown 仍用文本/代码图标。
- `WorkbenchFiles.readImage(path)` 只接受 PNG/JPEG/GIF/WebP/AVIF/BMP/SVG 的扩展名白名单，检查普通文件和 32 MB 上限，返回 `{base64,mime,size,mtimeMs}`。Host route 为 `fs/read-image`，客户端仍通过既有 owner+POST 同源 API 取字节。`ImagePane` 用 `atob` 转 Blob URL `<img>` 并在清理时 `revokeObjectURL`，不让渲染器直接访问 `file://`；SVG 只作为图片元素解码，不内联 DOM 或执行脚本。
- `ImagePane` 初始 `fit` 按容器/自然尺寸取 `min(1,宽比,高比)`，`ResizeObserver` 重新计算；放大/缩小从当前视觉比例乘 0.8/1.25，另有 100% 和适应按钮。缩放值是组件临时状态，重载后回到适应。图片窗口不显示 Markdown 模式切换或保存按钮。

### Markdown 三种模式

- `AppInstance.markdownViewMode?: 'edit' | 'source' | 'read'` 按编辑器窗口保存，缺省等价 `edit`；只有 Markdown 编辑器显示三种切换。`setMarkdownViewMode` 只改该 app，不触碰 `documents`；切换模式不自动保存、不改原文，`documents` 仍是唯一数据源，保存和撤销都针对原始 Markdown。schema 5 校验该可选枚举。
- `EditorPane` 始终挂载同一个 `CodeEditor`（按文档路径 key）；阅读模式只是把源码层 `hidden` 并渲染 `MarkdownView`，以便保留 CodeMirror 的撤销历史和选择。`CodeEditor` 用两个 `Compartment` 在模式变化时 `reconfigure`：`EditorView.editable` + `EditorState.readOnly` 控制只读，Markdown 实时预览扩展与 `cm-markdown-live` class 只在 edit 存在；源码/阅读仍保留 Markdown 语法语言扩展。非 Markdown 编辑器始终走原源码模式。
- `src/client/markdown/engine.ts` 建立唯一 markdown-it 实例：`html:false`（原始 HTML 按文字转义）、可靠 URL 校验，链接加 `target=_blank`/`rel=noopener noreferrer`；自写 core rule 将列表项开头的 `[ ]/[x]` 变为禁用 checkbox（阅读只见状态），GFM table/strikethrough 使用 markdown-it 内建。相对/绝对/`~` 本地图片先变成无 `src` 的 `data-aws-local-image` 标记，远程 https/协议相对/data:image 保持 `<img src>`。
- `src/client/markdown/assets.ts` 在 React 阅读视图或实时预览块挂载后 hydrate：相对图片按文档父目录解析，通过 `workbenchApi.readImage` 读为 data URL，缓存按绝对路径去重，失败替换为可见错误文本；点击链接由委托处理器解析，本地路径派发 `openFileSmart`，http(s)/mailto 用新窗口打开，当前 DSH 页面不导航。`MarkdownView` 使用 `dangerouslySetInnerHTML` 的仅是 markdown-it 已转义产物，容器没有 `contenteditable`。

### 0.6.0 块级实时编辑（已被 0.7.0 取代）

- `markdownBlocks(source)` 取 markdown-it 顶层 token 的 `map` 转成精确原文偏移，并裁掉尾部空白分隔行；标题、段落、列表（含嵌套项的整体）、引用、表格、fenced code 各自为一个结构块。`activeMarkdownBlockIndexes(blocks,ranges,docLength)` 决定活动块：空光标包含其所在块，非空选择展开所有相交块；文档末尾仍属于最后一块，纯空白分隔行不属于任何块。
- `markdownLivePreview.ts` 的 StateField 在文档变化时重算块；只移动光标时复用块列表仅重建 Decorations。非活动块用 `Decoration.replace({block:true,widget:RenderedMarkdownBlock})` 原地替换，widget 的 DOM 是 `md-body md-live-block`；活动块不加替换、保留源码并由 `.cm-md-active-block` 标出各行。widget 的 `eq` 只比较块范围/原文/路径，因此输入其他位置时不会无故重建等高的渲染块。
- 点击渲染块在 `mousedown` 里把选区设为块起点并聚焦源码编辑器（命令/Ctrl 点击保留链接点击）；箭头键由 `Prec.highest(keymap)` 处理：用 `view.moveVertically` 在活动块内按视觉行移动（含折行），离开块时跳到下一/上一顶层块；光标落在块间的空白行时也直接进入下一/上一块。多光标、非空选择交回默认 CodeMirror 行为。撤销后编辑器可回到原块，再次渲染。
- 渲染和阅读共用 `.md-body` 样式（标题/列表/引用/代码/表格/图片/任务 checkbox）。实时 widget 在 CodeMirror 内必须显式 `white-space: normal`：否则继承 `.cm-content` 的 `white-space: pre`，markdown-it 输出标签之间的换行会显示成大段空白，并破坏嵌套列表缩进。`md-live-block` 用 `display:flow-root` 防止子元素 margin 折叠影响 CodeMirror 测量。`styles.css` 还包含窄工具栏下的三模式按钮和图片缩放控件样式。
- 0.6.0 当时未做（后续版本已加入 MathJax 0.7.0、双链/嵌入与 Mermaid 0.8.0）：完整行内 WYSIWYG（仍只隐藏光标旁边 `**` 等标记）、Callout/frontmatter 渲染、渲染后代码块的语法高亮、嵌入编辑或 Obsidian 插件。每个 docChanged 仍做一次 markdown-it/CM 全文解析（5 MB 上限下未专门做增量/后台解析）；渲染图缓存按路径保存到卸载，不会监听外部文件变化。SVG/远程图片受浏览器解码和网络影响。

## 0.5.0 窗口上下文与统一新建

### 0.5.0 数据模型（schema 5 保留兼容）

- `AppInstance` 增补：`fileRoot/showHidden`（每个 files 窗口独立）、`directory`（editor/terminal/Session 的目录上下文）、`customTitle`（窗口重命名；空白恢复自动标题）。`filePath` 与 `documents` 的键从旧 home 相对路径改成**绝对路径**。
- 旧全局 `workspaceRoot` 保留用于 boot 的 root 一致性检查与 schema3→4 迁移，**不再是 UI 的默认根**。旧 schema 的 files/editor/terminal 的根/目录上下文初始化为旧 `workspaceRoot`，旧相对文档键迁移为绝对路径；schema 1/2/3 的布局和 pane/app id 不变。
- UI 临时状态（不进持久化）：`focusedPaneId`（最近交互窗口，切工作区清空）、`expandedPaneId`、`terminalCwds`（Host 实时回传的 paneId→cwd）。`toPersistedState` 明确剔除三者；当前 schema6 继续要求每个 files 窗口带绝对 `fileRoot`+boolean `showHidden`，editor/terminal/image/document 带绝对 `directory`，image/document 另需绝对 `filePath`。
- `src/shared/paths.ts` 是浏览器和 Host 共用的小型 POSIX 路径工具（`~` 展开、归一化、父目录、home 缩写）；Host 仍用真实 `fs.stat/readdir` 结果做存在性/类型校验，不把客户端字符串当授权。

### 焦点与窗口元数据

- 点击窗口任意区域会 `focusPane`；切换工作区清空焦点。没有焦点时，弹窗用 `largestPaneId(layout)` 选面积最大的窗口作位置目标，但目录默认值仍是 `$HOME`。有焦点时 `paneDirectory(state,paneId,sessions)` 规则：files→自己的 `fileRoot`；editor→`directory`（打开文件时更新成父目录）；terminal→`terminalCwds[paneId] ?? directory`；session→DSH summary `cwd` 再回退 `directory`；dsh-page 一般无目录，返回 undefined 不显示副标题。
- 标题文字后的 `.pane-directory` 是半透明小字；`formatHomePath` 把 home 替换成 `~`，过长做中间截断，完整绝对路径放 `title`。
- 左键点击标题在 `beginWindowDrag` 的 pointerup 且距离 `<5px` 时触发 `focusPane` + `toggleExpand`。真正拖动继续用原 5px 阈值和 window pointer 监听；右键 `button!==0` 不开拖拽，只由 `PaneView.onContextMenu` 打开 `ContextMenu`。标题栏原来的拆分下拉移除；移到新工作区/展开/关闭图标保留。
- 标题右键菜单包含新建窗口…、重命名窗口（内联输入，Enter/失焦提交、Esc 取消、空名恢复）、展开/收起、移到新工作区、关闭。`requestClosePane` 统一处理未保存编辑器确认/终端 kill，并立即派发 reducer `closePane`（0.15.0 起无 150ms 淡出延迟）。

### 统一新建弹窗

- `WorkbenchPanel` 顶部只保留一个 `new-window-button`；`openNewWindowDialog(explicitAnchor?)` 在打开时捕获：active 工作区、位置目标（显式右键窗口 > 焦点窗口 > 最大窗口）、默认目录（显式/焦点窗口上下文 > `$HOME`）。`NewWindowDialog` 左栏五种类型，右栏该类型字段和 3×3 方位按钮（上/右/下/左围绕当前目标名称）；空工作区隐藏方位并 `{targetPaneId:null, zone:'fill'}`。
- reducer 的 `createWindow {spec, placement}` 支持 files/editor/terminal/session/dsh-page；`appSpecIsWellFormed` 只接受绝对路径/非空 id。`createAppInPage` 在空区放唯一叶子；有显式 placement 时用 `dockPaneNode(target, zone, incoming)`（新窗口占所选半边，目标缩另一半）；否则沿用 `chooseInsertionSlot` 自动评分。新建后 `focusedPaneId = 新 paneId`；terminal 同时写入运行时 `terminalCwds`，editor 带 `filePath` 时初始化文档缓冲。
- 弹窗字段：files=根目录+显示隐藏；editor=空白文档（默认目录）或打开已有文件（内置 `FileChooserDialog` 用 `fs/stat`+`fs/list-dir` 浏览，从默认目录开始）；terminal=起始目录；Session=已有筛选列表或新建模式（工作目录）；DSH 页面=当前 sidebar.panellist 注册项，已打开显示「已打开」。所有字段仅是初始值，例如选 `~/data` 不改变任何原窗口/工作区。
- Session 新建不自己造会话：`WorkbenchController.createNativeSession(directory)` 调 `ctx.workspaces.create({path})`（对已有目录幂等）再 `ctx.uiWorkspace.connectWorkspace(workspaceId)`，得到 DSH 的 blank Session；窗口用正常 `SessionProvider` 渲染原生新会话界面，不发送消息。已有 Session / DSH 页面仍全局按 id 去重：`createWindow` 遇到已打开时只 `focusExistingApp`，不套用新 placement。
- 未访问过的 DSH 原生页面没有 live capture：`openNativePageWindow` 记录 `pendingNativeOpen`（含 placement），短暂 `layout.selectPanel(panelId)` 让 bridge 捕获真实 props；bridge effect 调 `openNativeFromMain` 时消费 pending placement 并用 `dockPaneNode` 建窗口，随后选回 `PANEL_KEY`；1.8s 超时回退。已有 capture 时直接 reducer，已打开未捕获时也可这样重捕。
- `listNativePages()` 从 `sidebar.panellist` 注册项取 id/title/order（排除 conversation 和自身），所以本地弹窗可列出原未打开的「分屏视图/自动化任务」等页面，而不是只列历史 capture。

### 文件根、隐藏项和动态终端 cwd

- `WorkbenchFiles` 改为接受绝对路径或 `~`（相对输入仍以构造时 root 作兼容 fallback），允许旧 home 之外的目录；`listDir` 返回绝对 `FileEntry.path`，新增 `statPath`/route `fs/stat`。读写不再做 home 边界检查（由 OS 同用户权限限制）；5 MB 文本上限、二进制嗅探、目录/普通文件校验保留。Client `WorkbenchPanel` 不把目录/文件选择器结果写回其他窗口，所有路径在 reducer 中以绝对字符串保存。
- `FilesPane` 的 `.files-root-button` 点开内联路径表单：输入/父目录相对/系统目录选择器（`controller.pickDirectory`→DSH `uiWorkspace.pickDirectory`），校验 `fs/stat` 是目录后派发 `setFilesRoot`；列表 state 以绝对路径为键。列表任意位置右键打开只含可勾选「显示隐藏文件」的菜单，`setFilesShowHidden` 只改该 pane 的 app；渲染时按 `entry.hidden` 过滤并立即更新。
- `TerminalManager` 每个 PTY 会话记录 `cwd`；`pty/start` 请求新增 `cwd`，新 shell 校验并 `chdir` 到该目录，已有同 pane 会话重连时保留自己的真实 cwd。`resources/pty_bridge.py` 新增 `cwd` 帧：后台线程每约 0.7s 用 `lsof -F0`（macOS）或 `/proc/<pid>/cwd`（Linux）读本地 shell 进程目录，不改 shell rc/Prompt、不注入命令；Host 更新 session.cwd，`pty/read` 返回 `cwd`，`TerminalPane` 派发 `setTerminalCwd`。读不到/退出时用最后已知/起始目录；SSH 远端目录和子进程内部 `cd` 不会反映。

### 工作区菜单与动画

> 0.15.0 已用上面的“仅标题栏 FLIP + 轻量 opacity”替换本节所述整窗 FLIP 与关闭淡出；以下作为历史实现记录。

- 工作区 tab 的 `onContextMenu` 只显示三项：新建工作区(`addPage`)、重命名(内联 input，Enter/blur 提交，Esc 取消，不允许空名/上限40)、关闭(`deletePage`，最后一个禁用，仍走脏文档确认+PTY kill)。没有关闭其他/复制。双击 tab 也进入同一内联重命名；「新工作区」按钮保留。
- `PageSurface` 使用 `useLayoutEffect` 量每个 `.pane-slot` 的 `getBoundingClientRect`，布局/展开状态改变时做 FLIP：已有窗口从旧矩形 `translate+scale` 到新矩形，新窗口淡入/轻微 scale；`takeLayoutOrigin(paneId)` 从拖拽 pointerup 的 preview 矩形提供起始运动原点。窗口关闭先 `is-closing` 150ms 淡出，再删结构，FLIP 让邻窗平滑补位；`split` 分隔线拖动期间 (`body.is-resizing-split`) 不做 FLIP，避免延迟。`prefers-reduced-motion` 跳过 JS 动画并 CSS 关闭过渡；不改变布局/状态逻辑。

## 0.10.0 内嵌浏览器窗口与 Edge 交接

### 复用的 DSH guest bridge

- DSH Desktop `0.3.0-rc.4` 主窗口启用了 Electron `webviewTag`，自带 `@deepseek-ai/dsh-client-ui-sidebar-browser` 和主进程 `DesktopBrowserGuests`。它的 preload 只暴露 `window.dshDesktop.browser`：`acquire(workspace) -> { lease, partition }`、`release(lease)`、`onOpenRequested(lease, listener)`，不暴露 Electron、Node 或任意 IPC。
- `BrowserPane` 不自己读取/生成 partition，也不直接设置 webview 安全偏好。它调用同一 bridge，拿到 lease 后把 `partition`、`name=lease`、`src="about:blank#"+lease`、`allowpopups` 放到自己创建的 `<webview>` 上。DSH 主进程的 `will-attach-webview` 校验 lease 所属窗口、是否尚未 attach、partition 是否匹配，随后**重写**偏好：`nodeIntegration:false`、`nodeIntegrationInWorker/SubFrames:false`、`contextIsolation:true`、`sandbox:true`、`webSecurity:true`、`plugins:false`、`navigateOnDragDrop:false`、`disableDialogs:true`，打包版 `devTools:false`。之后 `did-attach-webview` 再检查 guest 自己加载的 bootstrap URL lease，并绑定 `setWindowOpenHandler`、导航守卫与 login 拒绝。
- 主进程另对 browser session 设置权限/下载拒绝（所有 permission 请求 deny，`will-download` preventDefault，device/display media deny）和请求协议过滤器（只允许 http/https/ws/wss 页面请求加 about/data/blob 基础协议；用户名列/密码/DSH Host 拒绝）。`allowedNavigation` 只接受无嵌凭据的 http/https 且非 DSH Host。工作台不绕过这些规则，也没有第二套 Electron/webview 配置。
- `DesktopBrowserGuests` 的 partition 是**进程内生命周期**，按 `acquire` 的 workspace 字符串放进 `Map`；当前 `BrowserPane` 传 `'cwd:' + state.workspaceRoot`，因此同一工作台根下的浏览器窗口共用会话，也能与 DSH 官方侧栏浏览器在相同 cwd 字符串下共用；DSH app 退出后（分区名随机、非 `persist:`）Cookie/Web 存储清除。不是持久 profile，也不是每个窗口隔离。

### 窗口、导航与状态

- `src/client/ui/panes/BrowserPane.tsx`：每次 mount/retry（`epoch`）异步 `acquire`，创建并监听 webview（`dom-ready`、`did-navigate/in-page`、`did-start/stop-loading`、`page-title-updated`、`did-fail-load`、`render-process-gone`、`destroyed`），卸载时删除 guest 并 `release` lease；异步 acquire 若在卸载后返回也会立刻 release。`onOpenRequested` 只接受规范化 http/https，再派发 `createWindow` browser 窗口（`target=_blank` 就是这样成为同工作区的另一个工作台窗口）。
- 地址栏只把 HTTP(S) 交回 `webview.loadURL`，裸域名补 `https://`；`src/shared/browserAddress.ts` 的 `parseBrowserAddress`/`safeBrowserUrl`/`isSafeBrowserUrl` 复用 DSH 的解析规则并拒绝用户名密码、非 HTTP(S)、DSH `window.location.origin`。Host `browser/open-external` 对 URL 再校验，因此路由不是通用 launcher。`workbenchApi.openBrowserUrl` 只传当前 URL，不传任何 cookies/password/token。
- DSH 的 `did-navigate`/`did-navigate-in-page` 事件确认真实导航后，`BrowserPane` 才 dispatch `setBrowserUrl` 更新 `AppInstance.browserUrl` 并持久化；它在空白开始页可以为 undefined。刷新/reload 恢复窗口后重新加载这个最后 URL；后退/前进由 guest 原生历史负责，历史栈/表单草稿/SPA 状态不是工作台 schema。0.18.0 起移动/调整/收起/全屏/跨工作区拖动不再重建 webview，滚动位置与当前页面状态保留；只有真正的窗口关闭重开、退出/卸载工作台或整页重载才会从保存 URL 起新历史。
- 错误态：没有 `window.dshDesktop.browser` 或 `acquire` 失败显示不可用说明（含用系统浏览器打开）；加载失败显示 DSH errorDescription 与重试/在 Edge 打开；地址解析失败显示中文原因且不导航。状态栏固定显示「DSH 隔离会话 · 不共享 Edge 登录」。

### 回到 Edge：只交接 URL，不接入账号/密码

- Edge 的账号密码在本机由 Edge 自己的 profile/密码管理器管理；在 macOS 上其加密密钥受 Keychain 保护，密码同步数据在设备端加密。工作台没有读取 `~/Library/Application Support/Microsoft Edge`、Cookie/Login Data、Edge 的 Keychain 条目或调用 Edge 解密；不尝试导入 Cookie/历史/收藏来伪装登录。因而「直接用 Edge 账号数据/已保存密码」在内嵌窗口里不可用。0.12.0 只用另一个工作台专用 Keychain 条目保护工作台自有密码库的随机密钥，不等于获得 Edge 密码的读取能力。
- 安全替代是 `src/host/openUrl.ts` 的 handoff：按钮→`browser/open-external`（owner POST）→`isSafeBrowserUrl` 再校验→`browserHandoffCommand`（macOS `/usr/bin/open -a "Microsoft Edge" <url>`，无 shell，URL 只作为 argv）→Edge 自己加载该 URL，由 Edge 的密码管理器决定是否/如何填充。没有 Edge 时 spawn 失败提示可改用默认浏览器；该命令只在 macOS 实际支持，Windows/Linux 的命令只是未实机验证的分支。

### schema 9 与 sidebar 入口

- `SCHEMA_VERSION=9`、`LEGACY_SCHEMA_VERSIONS=[1..8]`；`AppKind`/`APP_KINDS` 增 `'browser'`，`NewWindowSpec` 增 `{kind:'browser'; url?:string}`，`AppInstance` 增 `browserUrl?:string`（只允许规范化的 HTTP(S) URL，无凭据）；`browser` 分支不走 directory 校验，也不创建 document buffer。`appFromSpec` 创建 browser app；reducer `setBrowserUrl` 只改对应 browser app，非法/相同 URL 返回原 state。`migratePersistedState`：当前 schema 直接返回；schema 7/8 只升版本再过当前 validator（保留旧 apps）；6/4/5/1–3 原补 paneUi/settings/绝对路径迁移链升到 9。`NewWindowDialog` 新增浏览器类别/网址输入；`PaneView` 增加 Globe 浏览器面板及 `BrowserPane`。
- `sidebarRightBridge.routeTab` 在 terminal 前处理 `kind==='browser'`：`options.params.url` 经 `safeBrowserUrl`，合法则随 spec 传入，否则只开空白起始页（绝不把非法 URL 放进 app）；用与文件相同的 anchor/placement 放到来源旁。这是 DSH 官方 `sidebarRight.openTab('browser', {params:{url}})` 进入工作台窗口的入口；未带 URL/`openTabFromTarget` 也开浏览器窗口。其余类型仍照原回退。

### 自动测试

`tests/browser.test.ts` 覆盖地址协议策略、凭据/self-origin 拒绝、窗口 spec/setBrowserUrl/持久化/标题、schema 8→9 迁移、Edge handoff 的命令/失败与 Host 校验；`tests/sidebarBridge.test.ts` 覆盖 browser tab→工作台窗口及非法 URL 丢弃；`viewContracts.test.ts` 锁定使用 DSH lease 而非 localStorage/直接 session，且 Edge handoff 无 shell；`workbench.test.ts`/`host.test.ts` 更新 schema 9 预期。**16 测试文件 153/153**。

## 0.14.0 自适应网格、空白尾区与固定弹窗

### 网格分割

- 0.13.0 的嵌套 flex 在单个剩余展开窗口时把其 `flex-grow` 保留为原 ratio（如 0.5），导致只分配剩余高度的一半并留出空白。0.14.0 把 `.split-node` 改为 `display:grid`，每个节点由 `layout.ts` 的 `splitGridTracks(node, collapsed)` 直接生成 `grid-template-columns/rows`：
  - `direction:'row'`：列轨始终为 `minmax(0, ratio fr) 9px minmax(0, 1-ratio fr)`，行轨 `minmax(0,1fr)`；水平列宽和行高位置保持。
  - `direction:'column'`：子树的 `fullyCollapsedHeight` 非空则轨道固定为 `${px}px`；否则若只有一个子项还含展开窗口就用 `minmax(0,1fr)` 独占全部剩余高度；两个都展开时分别用 `ratio fr` 与 `(1-ratio)fr`。两个子项全收起时追加尾行 `minmax(0,1fr)`。
- `.split-node { flex:1 1 0; align-self:stretch; width:100%; height:auto; min... }` 不再依赖百分比高度链；`.split-child` 等宽高由 Grid area 拉伸，内部为 flex 行以填满交叉轴。`.pane-frame` 包裹原 `.pane-slot` 和可选尾区：展开时 `.pane-slot flex:1 1 auto` 填满 frame；收起时 `flex:0 0 36px;height:36px`，尾区 `.pane-blank-tail flex:1 1 auto;min-height:0` 占余下高度。`.page-layout-root` 仅作占满工作区的 flex 容器，不再按全列收起调整根高度。FLIP 仍只测 `.pane-slot`。
- 收起动画沿用 `PageSurface` 的 230ms `is-collapse-animating` 开关，但过渡对象改为 `.split-node` 的 `grid-template-rows/columns`、`.pane-frame > .pane-slot` 的 flex/height 与内容 opacity；正常拖动分隔线与 reduced-motion 不启用。reduced-motion 块同步改为新选择器。收起/展开后无持久 ratio 改写。

### 空白尾区与创建/移动

- `BlankTail.tsx` 接收 `BlankTailTarget {kind:'pane'|'split', id}`。仅在渲染结构真的可能留白处生成：根级/横向行里的叶子由 `LayoutNodeView` 传入 `allowLeafTail=true`，`PaneView` 收起时在 `.pane-frame` 后渲染叶级 `BlankTail`；纵向列的叶子收到 `false`，不渲染零高度聚焦点。`SplitView` 纵向两子项都完全收起且自身 `allowLeafTail` 为真时，在两条子 wrapper 后追加列级 `BlankTail`；横向行始终把 `allowLeafTail=true` 传给子项，纵向列传 `false`（嵌套 row 自己再向子项传 true）。渲染出 `data-blank-tail-kind/data-blank-tail-id`；`ResizeObserver` 测高度 ≥48px 后才显示/允许键盘聚焦「＋新建窗口到此处」按钮；零高度时只剩空尾容器。
- `probeDropTarget` 在活动 page 内优先检查指针是否落在 `[data-blank-tail-id]` 且 rect.height>4 的尾区，返回 `blankTail` 目标与整块 rect；预览提示「填入下方空白区域」。`beginWindowDrag` 的 pointerup 在 `target.blankTail` 存在时派发 `movePaneToBlankTail`，否则保留原 `movePane`。尾区按钮单击/键盘/尾区空白单击调用 `openNewWindowDialog(anchorPaneId, tailTarget)`；顶层全局新建或右键新建若定位到已收起 pane，会调用 `visibleBlankTailForPane` 在活动页 DOM 中找与其水平对齐、高度≥48px 的可见尾区并自动带入。
- `WindowPlacement` 新增可选 `blankTail?`（运行时）；`NewWindowDialog` 接收 `blankTail`，为 true 时 header/位置区/说明改文案「填入标题栏下方的空白区域」并隐藏四向按钮，提交 placement 为 `{targetPaneId:null, zone:'fill', blankTail}`；空工作区逻辑优先。`createAppInPage` 对 `placement.blankTail` 调用 `insertPaneInBlankTail(layout,target,newPaneId,newSplitId,collapsedSet)`：目标是已收起叶子则把该叶子替换为 `column(newSplit, first=oldLeaf, second=新叶子)`；目标是全收起 split 则以该 split 包成同样结构；否则递归查找；空/未全收起目标返回 null，不产生空改动。新窗口作为唯一展开子树独占余高；上下文目录取 anchor。
- `movePaneToBlankTail` reducer：校验源/目标页与目标 subtree（目标 split 若包含被拖 pane 则 no-op），先 `removePaneNode` 源，再 `insertPaneInBlankTail` 于同页剩余或目标页树；返回更新两页 layout、activePageId=目标页、focused=拖动 pane、expanded=null，并从 `collapsedPaneIds` 移除被拖 pane（若它原本收起，会在尾区展开占满）。普通 `movePane`、拖到目标窗口半边、边缘关闭/重新打开 Session 等原路径不变。

### 固定新建弹窗

- `.aws-dialog` 保持通用；只在 `.new-window-dialog` 指定宽 `min(790px,100%)`、高 `min(680px,calc(100vh - 48px))`、max-height 720/viewport clamp（≤760px 使用 `min(680px,calc(100vh - 20px))`）。`.new-window-dialog-body` 横跨中部 `display:grid; flex:1; min-height:0; overflow:hidden`；左 `.new-window-categories` 与右 `.new-window-settings-scroll` 各自纵向滚动，`overscroll-behavior:contain; scrollbar-gutter:stable; scrollbar-width:thin`；`.new-window-settings` `overflow:hidden` 内放 flex:1 的可滚动正文、固定底部的 `.new-window-placement` 与错误提示。切换分类/长列表只改变内部滚动区，不改变外框，内容短时留白。`NewWindowDialog` 结构无需为分类设置额外高度；file chooser 独立弹窗保持自身尺寸。

### 自动测试

`tests/layout.test.ts` 增加 `splitGridTracks` 的单轨 `1fr`/固定轨/尾行与 `insertPaneInBlankTail` 的叶/列/非法目标；`tests/workbench.test.ts` 覆盖 from-tail create（叶与列）、move-reducer（展开被拖 p、拒绝无效/自身）及原收起清理；`tests/viewContracts.test.ts` 更新动画选择器并锁定 BlankTail/指针命中/`blankTail` placement/固定弹窗滚动 CSS。**18 文件 181/181**。

## 0.13.0 原位收起与 Session 选择器分组

> 0.14.0 已把下节所述的 flex 高度分配与根固定高度替换为上面的 Grid 网格、frame 与尾区方案；0.13 的 reducer/按钮/会话分组语义保留。以下保留为首次实现记录。

### 原位收起

- `WorkbenchState` 增加运行时字段 `collapsedPaneIds: string[]`；与 `expandedPaneId/focusedPaneId/terminalCwds` 一样被 `toPersistedState` 排除，`fromPersistedState` 归空，`PersistedWorkbenchState` 的 `Omit` 同步扩展。**schema 仍为 9**，持久化布局树不变。`toggleCollapsed` 只改该数组、清掉同窗格的全屏状态、设置焦点；`closePane/deletePage` 清理对应 id；`focusExistingApp` 及打开文件到已有窗口的 reducer 分支会从数组移除目标，避免从侧边栏再选已打开对象时仍藏在标题栏里。`toggleExpand` 对已收起窗格为 no-op。
- `PaneView` 的标题栏按钮与右键菜单派发 `toggleCollapsed`；展开态按钮为向上 Chevron +「收起窗口」，收起态为向下 Chevron +「展开窗口」，`aria-expanded` 与按钮标签同步。原全屏控制改称「全屏显示窗口/退出全屏」（保留 Maximize2/Minimize2、Esc 退出与点普通标题栏切换）。收起时 `section.pane-slot` 保留原 DOM 和全部内容，只加 `is-collapsed` 与 `data-collapsed`；`.pane-body` 使用 `inert`/`aria-hidden`，CSS 用 `pointer-events:none` 和内容 `opacity:0` 禁止交互，**不创建替代 DOM，也不卸载子面板**。
- `WorkbenchPanel.beginWindowDrag` 的未拖动单击仍走标题栏点击：若当前 `collapsedPaneIds` 包含该 pane，派发 `toggleCollapsed` 展开；否则保留原 `focusPane + toggleExpand` 全屏语义。拖拽、右键、重命名等原路径不变。
- `layout.ts` 的 `fullyCollapsedHeight(node, collapsedSet)` 递归计算**整棵子树所有叶子均收起**时需要的标题栏高度：叶子返回 `COLLAPSED_PANE_HEIGHT`（36px，含上下边框）；`column` split 返回两个子高度之和再加 `SPLIT_HANDLE_SIZE`（9px）；`row` split 返回两者最大值；只要任一叶子仍展开就返回 `null`（该子树仍需弹性空间）。`PageSurface` 顶层新增 `.page-layout-root` flex 容器；根子树完全收起时给它固定计算高度并 `align-self:flex-start`，否则占满。`SplitView` 对每个 child：若其子树完全收起，column 中设置 `flex-grow:0; flex-shrink:0; flex-basis:height`，row 中保留横向 `flex-grow`、设 `height` 与 `align-self:flex-start`；否则保持原比例/高度。因此同列可展开兄弟吸收释放高度，横向列宽保持不变，标题栏留在各自位置。
- `styles.css` 的 `.pane-slot.is-collapsed` 去掉底部边框、阴影降低；内容折叠通过父格高度配合槽位 `height:100%/overflow:hidden` 裁切。`PageSurface` 记录上次收起签名；变化时（非 reduced-motion）在 `useLayoutEffect` 中给当前 surface 临时加 `is-collapse-animating`，230ms 后移除；该窗口作用域只在这段时间启用 `.page-layout-root` 的 `height` 与 `.split-child` 的 `flex-grow/flex-basis/height` 200ms 过渡，外加 `.pane-body > *` 150ms 透明度淡入淡出。`PageSurface` 的 FLIP 检测也跳过 `is-collapse-animating`，分隔线拖动期间不启用过渡。`prefers-reduced-motion` 下不添加 class，CSS 过渡也关闭。高度变化后的最终位置由 flex 布局决定，不修改 layout reducer 的 ratio。
- `PageSurface` 的标题/折叠签名变化不影响文档、应用模型或 PTY；运行时收起不写盘，重载/重启后全部窗口按持久布局展开。`tests/layout.test.ts` 锁定几何纯函数，`tests/workbench.test.ts` 锁定 reducer 清理/恢复/不落盘，`tests/viewContracts.test.ts` 与完整测试锁定 UI 契约。

### Session 选择器分组

- 新增纯模块 `src/client/ui/state/sessionChoices.ts`：`buildSessionChoiceGroups(list, workspaceSnapshot)` 从 `useSessions` 的 `{ids,byId}` 与 `useWorkspaces` 的 `{items,pinnedSessionIds,archivedSessionIds}` 投影出 `SessionChoiceGroup[]`。过滤：`origin === 'subagent' || origin === 'side'`、`blank === true`、`id ∈ archivedSessionIds`；缺 summary 的 id 忽略。排序：工作区按 `items` 顺序；每个工作区内按 `updatedAt` 降序、id 升序作确定性平局，置顶会话（`pinnedSessionIds` 且可见）提到本组前面；不属于任何 Workspace 的可见会话归 `未分组`；无可见成员的工作区组不输出。标题用 `displayTitle ?? title`（trim 后为空回退 id）；组标题用 workspace.title，空时取 path basename，再回退「未命名工作区」。无 workspace 快照时所有可见会话落入「未分组」，已有正确 snapshot 后按组切换。
- `WorkbenchPanel` 读取 DSH 全局 StandardProps `dsh.useWorkspaces(value => value)`，经 `WorkbenchContext.workspaces` 传给弹窗；`WorkbenchPanel` 与 `NewWindowDialog` 均以 selector 订阅，Workspace 增删改顺序/置顶/归档会驱动重新投影。`useWorkspaces` 缺失时 `workspaces` 为 undefined，选择器仍显示未分组可用项，不会崩溃。
- `NewWindowDialog` 用分组的扁平 id 初始化/纠正 `selectedSessionId` 与 `sessionMode`；仅当所选 id 仍在可见选择项内才能提交，避免默认选中隐藏子会话。无可用选择时禁用「已有 Session」。渲染 `aws-session-picker` 内的 `.aws-session-group`：组头 `<button class=aws-session-group-toggle aria-expanded aria-controls>` 含旋转 Chevron、Folder/FolderOpen、标题、数量；子项仍为 `role=option` 的 `.aws-session-option`，放在每组 `role=listbox` 内。默认全部展开；`collapsedGroups` 为组件局部 `Set`，点组头切换；搜索仅按标题/id 过滤并显示匹配数，输入非空时清空折叠集，清空搜索保留之后的折叠状态。新建 Session 分支、去重/聚焦已有窗口、placement 逻辑不变。
- CSS 新增 `.aws-session-picker` 高度 232px、组标题行、旋转箭头、展开组子列表缩进与分隔线、数量 badge、搜索空态；子列表展开有 140ms 淡入位移，`prefers-reduced-motion` 禁用。`tests/sessionChoices.test.ts` 覆盖 origin、归档/空白、工作区顺序、空组、置顶/最近排序、回落与标题。

## 0.12.0 浏览器历史、本地密码库与显式填充

### Host-owned data

- `WorkbenchHost` 拥有 `readonly browserData: BrowserProfileStore`，目录是 `join(stateDir, 'browser')`。历史保存在 `history.json`（版本 1，`{id,url,title,visitedAt}` 的 entries，最多 5000；同 URL 1.5 秒内的相邻事件并到当前 visit）；密码库保存在 `credentials.gcm.json`（版本 1，AES-256-GCM + 12 字节随机 nonce + AAD；文件写 `0600`，使用临时文件 + rename，不写明文）。两者都不属于工作区 `workbench-state.json`，也不进入 Session 或模型工具结果；密码只通过用户显式保存/查看/填入时的 owner-only 同源 Host API 传递，不在摘要列表响应里。0.11.0 的同一路径 `history.json` 格式可继续读取；`browser/profile` 不读。
- `vaultKey.ts` 的 macOS provider 在登录 Keychain 保存一个 32 字节随机主密钥（generic password，服务名 `Agent Work Studio Local Browser Vault`，account 由 state 路径的 SHA-256 前缀派生）；`security find-generic-password/add-generic-password` 均通过 stdin/固定 argv，不把密钥放进程参数。非 macOS 提供 `UnavailableVaultKeyProvider` 并报不可用，不降级明文。这个威胁模型仍是「已登录 OS 用户」：它不防同一用户的恶意软件，也不是自创主密码。
- `WorkbenchHost.handle` 的 `browser/history/list|visit|title|delete|clear` 只接收规范化 HTTP(S) visit，`visitedAt` 由 Host 产生；`browser/passwords/list|save|reveal|delete|clear` 的返回列表中只有 `id/origin/username/updatedAt`，`reveal` 是单条显式请求。`save` 在 Host 边界把输入 URL 收敛为 exact origin（HTTPS 或无内嵌凭据的 loopback HTTP），不保存为任意 URL；`client/api.ts` 只增加这些窄调用。

### Client history and explicit fill

- `BrowserPane` 在 `did-navigate` 和 main-frame `did-navigate-in-page` 后上报 URL + 当前标题；`did-start-navigation` 会递增序号并丢弃上一页迟到的 promise，`page-title-updated` 只按 visit id 和当前 URL 更新标题。`syncObservedPage`（stop-loading）只同步 UI，**不重复记 visit**。工具栏「历史」打开 `BrowserDataDialog`：搜索、删除、清空、点击条目由现有 `loadTarget` 重新加载，`onClose` 收起；它不会恢复 Cookie/登录态。历史只覆盖工作台自己的浏览器窗口，不含 DSH 侧栏/外部 Edge；会保存完整 URL（含查询串）。
- 工具栏「密码」加载摘要；新增/编辑表单在 Host 收敛精确 origin。显示密码是单独的 reveal 返回后放在局部 `revealed` 状态，编辑也只把 selected 记录放进表单。列表行「填入」按钮只有在 `browserCredentialOrigin(currentUrl) === entry.origin` 时可用；来源相等规则是 HTTPS 默认，localhost/127.0.0.1/::1 的 HTTP 是明确开发例外。
- `BrowserPane.fillCredential` 是 fallback-safe 的：先比较 UI 当前 URL origin；再用 Electron `<webview>.executeJavaScript('location.origin', false)` 读当前顶层页面的真实 origin，两者一致才调用 `browserPasswordReveal` 取该条密码；随后脚本内再比较 `location.origin`，用 `HTMLInputElement.prototype` 的 value setter 写值并派发 `input`/`change`，聚焦密码框，**不调用 form.submit/requestSubmit/click**。无密码字段/跨域 iframe/自绘 UI 返回通用中文提示；不把带密码值的 evaluator 错误抛给 UI。DSH 的 bridge 本身只有 acquire/release/onOpenRequested；`executeJavaScript` 是 Electron webview 的标准能力，DSH 0.3.0-rc.4 主进程绑定没有禁用，**升级 DSH 后必须复验**。
- 填充只在可信工作台 UI 中用户点击后发生；没有后台自动填充/自动提交、没有给 Agent 的工具，不向页面暴露 vault 的读取 API。密码仍然不可见地进入当前同来源网页的登录字段，页面本来就应能看到用户填的密码；脚本只支持 top-level 普通 DOM 表单，不访问跨域 iframe、Shadow DOM、Passkey/验证码/多步认证。
- Cookie/站点存储仍完全由 DSH 的进程内临时分区管理，未增加持久 Cookie、Cookie API、导出、注入或自动登录。重启 DSH 后必须重新认证；`browserUrl`、历史和密码库的持久性彼此独立。

## 0.9.0 Session 链接、sidebarRight 窗口桥与 PDF 缩放

### Session 本地链接与 sidebarRight 桥

- **入口**：`src/client/sidebarRightBridge.ts` 在工作台模式下包装 `sidebarRight` 实例的 `openResource/openResourceIn/openTab/openTabIn/openContent/openTabFromTarget`。DSH 原生侧栏打开通常走 `require()`，但工作台模式没有 on-screen Session surface；必须在调用原方法前截住。普通模式（`modeEnabled=false`）原样透传。安装由 `index.tsx` 的 Client effect 管理，dispose 恢复原方法、停止 watch、释放自有 retain。
- **来源 Session**：显式 `openResourceIn/openTabIn` 使用传入的 sessionId；`file` 资源地址的 `session/<id>` / `subagentchat` 地址的 parent 优先；其余用 `controller.sourceSessionId()`（当前聚焦的 Session/dsh-terminal 窗口），必要时回退到 activeElement 的 `[data-testid="workbench-session-window"]`。
- **文件资源**：复制 DSH `fileAddress` 解码规则（`dsh-resource://file/session/<id>/<path>` 与 `absolute/<path>`；逐段 decode，保留四字节 Unicode/空格/`#`）。相对路径用 `sessions.list.byId[id].cwd` 解析；`workbenchApi.statPath` 后目录→工作台 files 窗口，image/只读 document→现有 viewer，其余先 `readFile` 验证文本再→editor。目标窗口复用/分屏走 reducer 的 `openLinkedFile`，带 `requestHeadingReveal`。stat/read/未知二进制失败→DSH fallback，不自动用外部应用（仅用户明确操作才 external）。
- **子智能体会话**：解析 `dsh-resource://subagentchat/session/<child>[?parent=<parent>&mode=<mode>]`，创建 `session` app 并保留 `sessionParentId/sessionMode`；`WorkbenchController.syncSessionReferences` 用 `{parentSessionId,childSessionId,mode}` 调用 `sessions.retain(...,{facets:{conversation:true}})`，`SessionWindow` 继续用 `SessionProvider`+`conversation.content(embedded)`，不复制聊天 UI。
- **DSH 持久终端**：`openTabIn(session,'terminal',...)` 或桥接层/DSH terminal plugin 的 open 转成 `dsh-terminal` app（`sessionId`, `dshTerminalId?`, `dshShellPath?`）。`DshTerminalPane` 通过 controller 取得 `ctx.webTerminals.view(sessionId, paneId, 'aws-dsh-terminal:<paneId>', terminalId, shellPath)`；`view.state` 经 `useSyncExternalStore` 读取，`mount/refresh/connect/write/resize/acknowledge` 驱动 DSH 持久终端，0.25.2 起由内嵌 xterm.js 渲染 snapshot/output 帧。空 snapshot 直接 acknowledge，避免无可写字节时延迟确认流。
- **终端持有/关闭语义（0.9.0 历史语义）**：桥包装 `webTerminals.retainTabs`，保留 DSH 自己传入的 nativeTabs，并把工作台 dsh-terminal 窗口加入；每个自己的 tab `{sessionId, tabId:paneId, contentId:'aws-dsh-terminal:'+paneId}`。controller 状态变化时重算 ownTabs 并重新 retain；`DshTerminalPane` mount 后调用 `refreshSidebarBridge()`，让新 view 的 binding 建立 hold。用户关闭窗口/删工作区→commit 发现 app 被删→`webTerminals.close(sessionId,paneId,contentId,terminalId?)`（结束进程）；进程自然结束保留窗口并显示退出态；`webTerminals.watch` 监听每个包含会话窗口的 session：running Agent terminal 自动开窗（按 sessionId+terminalId 去重），Agent 控制且离开 roster 的终端按其插件同样规则关闭，用户控制或仍在列表的退出终端保留。模式关/开、拖动仅卸载 UI，不杀进程；重载后以保存的 `dshTerminalId`/content binding reattach。**（未发布终端多标签页起，工作台改为进程退出自动关闭对应页；见上文「进程退出自动关闭」；此处保留 0.9.0 历史语义。）**
- **回退**：没有窗口适配器、文件路由失败、DSH terminal service 不存在时，`fallbackToNativeSidebar(sessionId)` 关闭工作台模式，`uiWorkspace.openSession(sessionId)` 选中来源 Session，轮询 `sidebarRight.mounted` 至该 Session 后执行原 DSH 方法。因此默认侧栏/原生 main 接管，并可能切换出工作台模式；不支持的类型不假装存在窗口。用户明确用默认/外部应用的 DSH 或工作台 action 不经桥。
- **子智能体/终端组件**：`PaneView` 新 `dsh-terminal` icon/render；`windowPresentation` 标题；`WorkbenchController` 新增 source/anchor 解析、`fallbackToNativeSidebar`、`getDshTerminalView`、`sidebarBridge` 清理。`SessionWindow` 的 View 仍由 `conversation.content` 提供。会话列表异步 hydrated 时 `sessions.list.subscribe` 会微任务合并重试 `syncSessionReferences`，避免 reload 初期的 `unknown session` 让已有窗口一直 loading。

### Markdown 多行引用

`markdownLivePreview.ts` 的 Blockquote 规则不能只枚举 `directChildren(node,'QuoteMark')`：Lezer 只把首行 QuoteMark 挂在 Blockquote 下，后续行挂在 Paragraph（嵌套引用也各自嵌套）。当引用块不在选区时递归隐藏所有后代 QuoteMark（跳过嵌套 Blockquote 交给其自身访问），保留每个 marker 后的一个空格删除；`active` 时恢复整块原文；`cm-md-quote-line` 仍按行装饰。

### PDF 缩放渲染

- **热路径**：`PdfViewer` 不再每个 wheel 调 `setCustom` + `dispatch(updatePaneUi)` 并重建全工作台。wheel 事件只调用 `preventDefault/stopPropagation`（`{passive:false}`），累积 `targetScaleRef`，记录指针坐标，rAF 一次 `applyVisualScale`；`customScaleRef/modeRef/scaleRef` 等用 ref，切换监听器只在 `[error,pdf]` 重装，HUD 消失等普通重渲染不重装。键盘 Ctrl+0、工具栏按钮和 fit width/page 走同一 `schedulePreview→scheduleSettle` 路径；停止 140ms 后才 `commitZoom`：最终视觉 scale、`setRenderScale`、一次 `updatePaneUi` 持久化、HUD 1.1s。
- **预览与锚定**：`.pdf-pages` 的 `--pdf-preview-scale` 是 CSS 变量，`.pdf-page` 宽高= `--pdf-page-base-width/height × scale`；每个 `PdfPageCanvas` 以 scale=1 真实 viewport 作为 baseSize（首屏前用第 1 页估计）。`applyVisualScale` 找指针下（或最近）的 `.pdf-page`，保存点击的归一化 u,v，改 CSS 后读取同一元素新 rect，按 `after.left+u*width-pointerX` 调整 `stage.scrollLeft/scrollTop`；没有页面的加载期回退中心比例。
- **无闪双缓冲**：每页有两个 React ref 管理的 `<canvas>`（`.pdf-page-canvas`，absolute 铺满，opacity 切换），`activeSlotRef` 当前显示。renderScale 改变时 effect 用非活动槽作为目标，`pdf.getPage`+viewport+render 到隐藏 canvas；只有成功才 `activeSlotRef=targetSlot` 并 `setActiveSlot`。旧 canvas 在等待/取消期间不动、不 resize、不消失；新的失败只加错误叠加层。`renderedRef` 缓存 `(pdf,scale)`，离开视口/重新进入同 scale 不重画，复用最后 canvas；IntersectionObserver 用 root 700px margin，既能懒渲染也避免缩放时全 46 页重排。`pdf.getPage` 的 page 在 cleanup 时释放。首屏 page 1 可先渲染随后由观察器校正可见性。
- **版本/状态**：缩放最终只写已有的 `documentZoomMode/documentScale`，scroll 仍 180ms 节流；文档不重载。根仍是 `PdfViewer` 组件管理 base64 loading task，不使用 host.replaceChildren（保持 0.7 约束）。

### schema 8

- `SCHEMA_VERSION=8`、`LEGACY_SCHEMA_VERSIONS=[1..7]`。`AppKind`/`APP_KINDS` 增 `'dsh-terminal'`；`AppInstance` 增 `sessionParentId?/sessionMode? ('one-shot'|'continuable'|'unknown')/dshTerminalId?/dshShellPath?`。有效 session 若带父/模式则必须成对且合法；dsh-terminal 需非空 sessionId、可选合法 directory/id/shell path、字符串 title。`isCommonApp` 现在拒绝非字符串 `title`。
- `migratePersistedState`：当前 schema8 直接返回；schema7 置版本后用同一 validator 检查（旧字段可选，因此旧 state 全部通过）；schema6 补空 `paneUi` 升当前；schema4/5 补 `editorSettings`+`paneUi`；schema1–3 按原绝对路径/目录迁移后补空 `paneUi/editorSettings`。schema7 的 `AppKind` 不包含 `dsh-terminal`，所以迁移不会凭空生成新 app，只保留原 windows。
- reducer：`openSessionWindow` 接受 `parentSessionId/mode` 并写入 session app；新增 `openDshTerminalWindow`（按 sessionId+terminalId 去重、无 terminalId 可新建 shell 窗口，带 directory/title）；`openLinkedFile` 不变。`paneDirectory` 对 dsh-terminal 回退 session cwd/file directory。`WorkbenchController.commit` 比较前后 panes：被移除/替换的 dsh-terminal app 调 sidebridge close；`syncSessionReferences` 对带 parent/mode 的 session app 使用 SubagentAddress target，仍以 `source:'agentWorkStudio',facets:{conversation:true}` retain。

## 0.8.0 窗口视图持久化、双链、Mermaid 与缩放

- **schema 7 `paneUi`**：`WorkbenchState.paneUi: Record<paneId, PaneUiState>`。平铺可选字段：`filesExpandedPaths/filesScrollTop`、`editorPath/editorAnchor/editorHead/editorScrollTop/editorReadScrollTop`、`documentZoomMode/documentScale/documentScrollTop/documentScrollLeft/documentSheetIndex`、`imageZoom/imageScrollTop/imageScrollLeft`。`updatePaneUi` 合并/删除 undefined 字段；`closePane` 与 `deletePage` 同步删除对应 paneUi；`setFilesRoot` 清空该窗口文件树路径与滚动。迁移 schema 6 只补空 `paneUi`；schema 4/5 在补 `editorSettings` 的同时补空 `paneUi`；schema 1–3 原逻辑后补空。`isValidPaneUiState` 限制路径数组、缩放/滚动范围与枚举；滚动等临时位置只在事件/选择后节流写状态。
- **FilesPane**：本地 `expanded` 从 `ui.filesExpandedPaths` 初始化；目录内容缓存在模块内 `Map<paneId, Map<absPath, FileEntry[]>>`，重挂载先用缓存避免闪白，再按展开路径读取。根路径可能经 macOS `/tmp`→`/private/tmp` realpath，缓存/展开键按 Host 返回的 realpath，不要把 UI 根字符串做字符串前缀过滤。刷新按钮保留当前展开；滚动位置在加载完成后恢复。
- **编辑器/阅读/查看器**：CodeMirror 初始 selection/scroll 从 `editorPath` 匹配的 `paneUi` 恢复，selection 与滚动分别回写；`MarkdownView` 的 `.markdown-reading` 滚动属于 `editorReadScrollTop`。Image/Document 组件把缩放/滚动/活动工作表写回 `paneUi`，路径切换由 DocumentPane/ImagePane 清空滚动与工作表；缩放偏好本身按窗口记忆。
- **公式守卫**：`LivePreviewState.activeDisplayMath` 记录当前显示源码的块。`setMathGuardEffect` 把每个块的最小额外高度写入 `guardField`；`EditorView.decorations.compute([stateField, guardField])` 为最后源码行生成 `Decoration.line`（class `cm-md-math-guard` + inline `padding-bottom`）。`MathHeightGuard` ViewPlugin 在 rAF 中读取旧 guard、当前实际行高与已渲染高度（`MathBlockWidget` 的 `data-math-tex` + 缓存/离屏 probe），发现新差异才 dispatch effect；离开时清空。**不要改回直接写 `line.style.paddingBottom`**：CodeMirror 的渲染会覆盖它。额外高度只补足差额，源码自然高度超过基线时保持 0，不裁剪。
- **链接/双链**：`engine.ts` 新增 `aws_wikilink` inline rule与 `wikiLinkMarkup`；`wiki.ts` 负责 parse、范围（跳过 code/fence/URL/HTML/math）、候选路径与搜索名；`wikiResolver.ts` 先 stat 源文档目录/工作区根候选，再用 Host `fs/find-wiki-file`（有界 BFS，跳过隐藏/工具目录）找最短名。`assets.ts` 水合普通 Markdown 图/链接、wikilink、`![[嵌入]]` 与 Mermaid；嵌入 Markdown 递归水合并限制深度 3、缓存链防循环；图片经 `readImage` 的 data URL 显示。`headings.ts` 提供 slug/ATX/渲染标题查找；`navigation.ts` 是瞬态 `pendingHeadingReveal` + `aws:reveal-heading` 事件；`EditorPane`/`CodeEditor`/`MarkdownView` 据此滚动或落光标。
- **新窗口链接策略**：`openLinkedFile` reducer 先找当前 page 内 exact `filePath` 且 kind 匹配的窗口，找到就 focus；否则用 `splitPaneNode` 靠来源 pane 创建新 editor/image/document 窗口（宽窗左右、高窄窗上下，ratio 0.42），不覆盖其他文档缓冲。`EditorPane.openLinkedPath` 先用 `statPath`：目录新建 files 窗口；图片/只读文档/文本直接派发；未知扩展尝试 `readFile`，失败则 `openWithDefault`。普通链接与双链共用。
- **Mermaid**：`engine.ts` 拦截 info 为 `mermaid` 的 fence，输出 `.md-mermaid-block[data-aws-mermaid]` + 隐藏源码 fallback。`mermaid.ts` 懒加载脚本并串行渲染（Mermaid 临时 DOM/ID 是全局的），`initialize({startOnLoad:false, securityLevel:'strict', theme: dark?'dark':'default', htmlLabels:false, suppressErrorRendering:true, fontFamily,…})`；错误只在块内显示并露出源码。Host `WorkbenchDocuments.readMermaidAsset()` 从 `mermaid/package.json` 所在包读取 `dist/mermaid.min.js`，不把它并入 Vite Client；`host/index.ts` 只识别精确相对路径 `mermaid/mermaid.min.js`。`React` 没有用 `dangerouslySetInnerHTML` 存原文，源码唯一数据源仍是原文。
- **查看器缩放**：`ImagePane`、`PdfViewer`（同时承载 Office 转出的 PDF）和 `SpreadsheetViewer` 在内容滚动容器上监听 `wheel {passive:false}`；仅 `ctrlKey` 拦截，`preventDefault/stopPropagation`，按 `pow(1.002, -deltaY)` 缩放并保持光标锚点（PDF/图片/表格坐标换算）。临时 `.viewer-zoom-hud` 显示百分比后消失；窗口 `keydown` 在悬停或容器内有 activeElement 时响应 Ctrl+0。Editor/CodeEditor/Markdown/CSV/Terminal/Session 不注册 Ctrl+滚轮缩放；文本/Markdown/CSV 继续只用 `editorSettings` 的字体/字号。XLSX 缩放通过 `.spreadsheet-viewer` 的 `--aws-sheet-zoom` 同时作用于字号、thead/tbody 高度、单元格/列宽与 padding。
- **终端**：0.25.2 起终端使用 xterm.js + FitAddon；`terminalThemeFor` 从当前 DSH token 生成回退 `ITheme`，Host `terminal/theme` 解析到的 Ghostty 配置颜色覆盖它。终端字体仍由工作台 `terminalSettings.fontFamily/fontSize` 驱动并在变化后重新拟合；`scrollback` 也直接应用到 live xterm。DOM `.terminal-scrollbar` 与 ghostty-web 专门接线已移除，使用 xterm 自己的滚动条/wheel/选区；不要恢复旧 `.terminal-scrollbar` 或 `getScrollbackLength` 调用。详见本节 0.25.2 实现与边界。
- **`styles.css`**：`--aws-accent-invert` 改为 `var(--dsw-alias-label-primary-foreground, light-dark(#fff,#222))`（DSH 的 `brand-primary-invert` 与 `brand-primary` 是同一颜色，不是反色）；模式开关 thumb 同样改。宽度 ≤1040px 只隐藏 brand 文本，不再隐藏窗口按钮文字。新增 wikilink/embed/Mermaid/zoom HUD/terminal scrollbar 的 `.aws-root` 作用域样式。

## 视觉、主题与字体

外壳、CodeMirror 与 DSH 原生页面仍使用 `--dsw-alias-*`、`--dsw-specific-sidebar-*`、`--dsh-*` token（0.3.0 起的编码体系）；0.25.2 起终端默认配色优先来自本机 Ghostty 配置（`terminalThemeFor` 仅作回退），主题/设置变化对同一 xterm 原地更新，不重建 emulator，Host PTY 保留。字体加载完成后实际应用 `fontFamily` 并重新拟合，启动 transient 失败仍保留最多 8 次退避和手动重试。

0.4.0 修复了原生控件字体被工作台带偏的问题：

- 旧 CSS 的 `.aws-root button, .aws-root input, .aws-root select { font: inherit; color: inherit }` 选择器特异性高于 DSH 自己的 `.button`（14/22）、`.trigger`（13/20）等按钮规则，导致比如模型选择文字变大、字重/行高不对、「展开」等按钮字体不像原生。
- 现在通用重置是 `:where(.aws-root) :where(button, input, select, textarea)`，特异性为 0；DSH 的任何 class/attribute/元素规则都优先，只有没有自己排版的我们自己的控件才继承工作台字体。对应的 focus-visible、cursor、disabled 规则也改为低特异性，避免覆盖 DSH 的焦点环。旧的全局 `code`/`::selection` 覆盖已删除。
- `.aws-root` 的字体族来自 DSH 已解析的 `--aws-font: var(--dsw-font-family, …)`（以及 `--ds-font-family-code`），内容字号仍是 `--dsh-content-font-size`，与原生页面同源，不再自己拼一套字体回退。
- `tests/styles.test.ts` 防止以后把高特异性通用按钮 reset 加回来。

## 状态 schema 7 与旧版本迁移

```ts
WorkbenchState {
  schemaVersion: 7
  workspaceRoot: string
  modeEnabled: boolean
  pages: WorkPage[]          // 工作区；layout: LayoutNode | null
  activePageId: string
  panes/apps/documents       // apps: fileRoot/showHidden/directory/customTitle/markdownViewMode；image/document 窗口
  editorSettings             // 全局正文字体/字号/行高/代码字体/Tab/换行/行号
  paneUi                     // per-pane 展开/滚动/选区/缩放/工作表等视图状态
  expandedPaneId             // 仅内存
  focusedPaneId              // 仅内存
  terminalCwds               // 仅内存
}
```

- 0.8.0 当前为 schema 7；validator 在 schema 6 的基础上要求 `paneUi` 为合法 per-pane 映射（`isValidPaneUiState` 限制路径、缩放/滚动范围、枚举与工作表索引），`editorSettings` 仍由 `isValidEditorSettings` 限制字体枚举、11–28px、1.25–2.4 行高、2–8 整数 Tab 与布尔值。`markdownViewMode` 继续仅允许 edit/source/read。`AppInstance.customTitle` 仍可选。
- `migratePersistedState` 接受合法 schema 1（无 mode 或补 false；若带非法 mode 则拒绝）、schema 2/3（保留 boolean mode），把三者路径/目录升为 schema 4 形状后统一返回 7；schema 4/5 检查结构后补/保留合法 `editorSettings` 并补空 `paneUi` 升 7；schema 6 检查结构并补空 `paneUi` 升 7。各迁移均不改布局、app、文档。schema 5 若缺/坏 settings 就补默认值；当前 schema 7 保存必须带合法 settings 与 paneUi。Host `StateStore.load` 和 controller boot 都走迁移。
- schema3 迁移把旧相对 editor.filePath/documents 键转成 `resolve(workspaceRoot, path)` 的绝对路径，给 files/editor/terminal 各窗口补自己的 `fileRoot/showHidden/directory`，保留 pages/layout/panes/apps id 和文本内容；0.3.0 多标签状态同样保留。
- `toPersistedState` 剔除 `expandedPaneId`、`focusedPaneId`、`terminalCwds`。root 不匹配时沿用丢弃/新建策略；旧 Electron 状态不导入。

## Host 与包

Host 仍是同一同源 owner API（POST、x-agent-work-studio header、JSON、8 MB 请求，PTY/文件操作）；0.7.0 新增 `fs/read-document`、`fs/open-external` 与内部 PDF.js 资源的 owner GET route（`/agent-work-studio/assets`），0.8.0 增 `fs/find-wiki-file` 与 `mermaid/mermaid.min.js` 只读资源，并保留 `fs/stat`、bootstrap 中的 `home`、PTY cwd。读取文件仍由同用户 OS 权限约束，没有新增权限模型或跨域网络请求。0.8.0 发布时 Client 约 5.5 MB（gzip 约 1.76 MB）；当前 0.25.2 由 DSH 提供 React、内联 xterm.js（替代 ghostty-web WASM）与 PDF.js worker；Mermaid 13.0.0 的 2.7 MB UMD 不进入初始 bundle，而是按需从同源 Host 资产路径加载。0.25.2 新增依赖 `@xterm/xterm`、`@xterm/addon-fit` 并移除 `ghostty-web`；既有 `mathjax-full`、`pdfjs-dist`、`read-excel-file` 保留。

## 测试、真实验证与风险

- 自动化 **14 个文件 130 项**（0.8.0 最终以 STATUS 为准）：`livePreview.test.ts`（行内装饰几何/公式 widget/activeMath/表格进入源码/双链与嵌入/显示公式守卫范围）、`markdown.test.ts`、`wikiMermaid.test.ts`（wikilink/embed/标题锚点/Mermaid 占位/转义）、`documents.test.ts`（PDF/XLSX、fake 转换、默认应用、PDF 资产白名单、Mermaid 资产）、`workbench.test.ts`（document 分流、settings、paneUi 持久化/清理、openLinkedFile 新窗口、schema6→7 等）、`host.test.ts`（文档/默认应用/wiki 文件搜索路由）、`viewContracts.test.ts`（Ctrl+滚轮仅查看器、终端回退字体/DOM 滚动条）、`styles.test.ts` 等；其余 layout/controller/files/terminals/paths/markdown 保留。
- 真实验证见 STATUS：DSH Desktop 0.3.0-rc.4 上验证了 0.8.0 的按钮文字、文件树跨重载展开、单行公式编辑高度稳定、双链新窗/标题定位、图片/笔记嵌入、Mermaid、PDF/XLSX/图片放大缩小、Ctrl+0、XLSX Ctrl+wheel 与终端 Nerd 字体/DOM 滚动条拖动；0.7.0 的行内预览/设置/Office 多 sheet/CSV 保存仍按历史记录保留。完整列表和未测项以 STATUS 为准。
- 剩余风险：live main entry 捕获 / `conversation.content(embedded)` / SessionProvider / theme tokens 仍是随 DSH 升级变化的版本适配接口；未做冷重启、多平台验证。跨工作区移动不是保活 React 实例，只保证持久数据/会话/PTY/paneUi 等已提状态保留。`lsof` cwd 轮询依赖本地 shell 进程（macOS），SSH 远端/子进程内部 chdir 不覆盖；新窗口切换未捕获 native page 时有短暂 main 面板切换。xterm.js 是内嵌终端，不包含原生 Ghostty GUI 的图像协议/字体整形；终端自动配色只读取 Ghostty 配置，其他终端回退 DSH token；Mermaid 安全模式不执行图表交互脚本。
- 仍然没有操作系统级窗口；所有工作区、预览和窗口都在 DSH 右侧主区域内。
