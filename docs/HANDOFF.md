# Handoff — DSH 平铺式工作台 0.4.0

更新：2026-12-19。先读 [STATUS.md](STATUS.md) 与 [ARCHITECTURE.md](ARCHITECTURE.md)，目标和边界见 [PROJECT_GOAL.md](PROJECT_GOAL.md)、[README.md](../README.md)。

## 当前状态

- 包 `@local/agent-work-studio`，版本 **0.4.0**，纯 DSH Host + Client 插件；已 build 并链接进当前 Desktop profile。
- 当前代码基于 `0820ddc`（0.3.0 全局模式/native view 窗口）继续，本轮最终 commit 见 `git log`；工作树应干净。
- 用户当前真实工作台状态：3 个工作区（主页 + 两个会话），modeEnabled:true，活动工作区为用户原会话，schemaVersion:3。验证前备份在确认恢复一致后已删除；测试夹具和临时窗口已清走。
- 不要为了方便测试覆盖真实 state；先备份。测试夹具验证后恢复。`~/.dsh/agent-work-studio/workbench-state.json.test-restore-backup` 已删除。

## 本轮最重要的改动

1. **术语变了**：顶部标签是**工作区**（`WorkPage`），树中叶子是**窗口**（`Pane`→`AppInstance`）。`page.layout` 可为 `null`（空白工作区）。任何 reducer 用 `page.layout` 前要判空；`collectPaneIds/Rects` 接受 null。
2. **点击不再新开工作区**：`openSessionWindow/openNativeWindow` 先全局去重（已有→切 activePage）；无则用 `insertNewApp` 插入当前工作区。`layout.ts:chooseInsertionSlot` 四边评分选区，空区直接填满；`dockPaneNode` 四向拆。拥挤仍不新开工作区。**不要加回每条 Session 一个 WorkPage 的旧逻辑。**
3. **新增 action**：`addLocalWindow`、`movePane{paneId,targetPageId,targetPaneId,zone}`、`movePaneToNewWorkspace`。`addPage` 现在创建 `layout:null` 的空白工作区；`closePane` 允许关闭最后一个窗口让 layout 回 null。`movePane` 保留同一 paneId/appId，先删源再 dock；不能释放 Session ref/杀 PTY/清文档。
4. **拖动交互**在 `WorkbenchPanel.beginWindowDrag`；把手只覆盖窗口标题栏 `.pane-drag-handle`。window-level pointer 监听加本地可变状态，`controller.getSnapshot().state` 取最新 state；标签停留 340ms 才 setActivePage，不算落点；目标判定 `snapZoneAtPoint`，预览 `snapPreviewRect`。drop 才 dispatch，Esc/pointercancel/blur 只清理。不要用 HTML5 dragstart（会与 pointer 冲突）。
5. **字体根因**：以前的 `.aws-root button/input/select { font: inherit }` 特异性 (0,1,1) 盖过 DSH `.button` 14/22、`.trigger` 13/20 等。已改**零特异性** `:where(.aws-root) :where(button,input,select,textarea)`；字体族用 DSH 解析后的 `--dsw-font-family`（`--ds-font-family-code`）。**永远不要**恢复 `.aws-root button...` 直接选择器或全局 `code`/`::selection` 覆盖。`tests/styles.test.ts` 防回归。
6. **schema 3**：schema 1/2 合法状态迁移到 3；schema2 必须 boolean mode。`layout:null` 合法。`expandedPaneId` 仍不持久化。

## 不能弄坏的约束

- **Session 引用生命周期**：按 appId 在 controller retain；关闭窗口/删除工作区时才 release；拖动仅换树位置，不 release；模式关仍不 release；dispose 全 release。真实会话 UI 仍走 `SessionProvider(session=ref)` + `conversation.content(embedded)`，不要复制 markup。
- **native bridge** 仍是按 DSH 0.3.0-rc.4 live main entry 的版本适配：包装 component、捕获真实 props、恢复原 component；卸载只在仍等于 wrapper 时还原。它不是稳定公共 SDK。
- **普通点击默认插入当前工作区**；显式新工作区只有 `addPage` / `movePaneToNewWorkspace`。已打开 Session/panel 重复点击只聚焦旧工作区，即使当前是空白工作区也不往空白处复制。
- **空白工作区**是真实数据，不要判 invalid；`addLocalWindow` 用来从空区添加本地 files/editor/terminal。最后工作区不可删，但工作区最后一个窗口可以关。
- **拖动预览**：overlay 绝对定位在 `.aws-root` 内、pointer-events none；别捕获 pointer（会丢 elementFromPoint 目标）；标签 hover 定时器离开/取消时清掉；window listener 与 body class 必须 cleanup。拖动中 active 工作区切换不能提前 commit move，也不能丢原始 state。
- **remount 边界**：move 后 React 子树可能 remount。持久 docs/Session ref/PTY/captures 保留，但 CodeMirror undo/cursor 等局部状态可能丢。不要向用户承诺完整 React 实例保活；若要保活需另设计 portal/托管层。
- **主题**：仍只 `.aws-root` / `.aws-mode-toggle` 作用域；DSH token `--dsw-alias-*`/`--dsh-*`；Ghostty 从 computed token 构建 ITheme（canvas 不能用 CSS var）。FitAddon 70ms 重试和 terminal start 退避/retry 保留；dev reload 的 405 是已知竞态，不声称已完全解决。
- **保存**：controller 450ms debounce，`StateStore.save` 只收当前 schema。测试后一定要恢复真实 state，改外部 state 前先停插件再写；重新启用后要让 DSH 到前台，否则 renderer 可能被后台节流、CUA 返回旧截图/AX，而状态实际已保存。

## 文件地图

- `src/client/ui/state/layout.ts` — split/remove/dock；`collectPaneRects`；`chooseInsertionSlot`；指针 `snapZoneAtPoint` / `snapPreviewRect`。
- `src/client/ui/state/workbench.ts` — schema3 actions、`insertNewApp`、`movePane`、`movePaneToNewWorkspace`、`addLocalWindow`、可空 layout。
- `src/client/ui/WorkbenchPanel.tsx` — 工作区条、`beginWindowDrag`、指针命中、预览/ghost overlay、空区 dispatch。
- `src/client/ui/components/PageSurface.tsx` — 空工作区引导；`data-snap-workspace-id`；layout 渲染。
- `src/client/ui/components/PaneView.tsx` — `.pane-drag-handle`（GripVertical）、移到新工作区按钮、关闭最后窗口；`data-snap-pane-id`。
- `src/client/ui/styles.css` — 顶部零特异性 reset/字体；空区/预览/ghost/pending tab/body dragging 样式。
- `src/shared/types.ts` + validateState — `SCHEMA_VERSION=3`, `LEGACY_SCHEMA_VERSIONS=[1,2]`, `SnapZone`, `WorkPage.layout: LayoutNode|null`。
- 新增测试 `tests/layout.test.ts`（18）与 `tests/styles.test.ts`（2）；workbench 30、controller 3、host 5、files 5、terminal 1。共 **7 文件 64**。

## 验证 / 重现

```sh
npm run typecheck
npm test
npm run build
npx tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.json
git diff --check
```

本地加载：`plugin_manager set_plugin include:agent-work-studio enabled:false` 再 `true`。由于当前 DSH 窗口可能处于后台 Space，CUA 会返回不可见/旧快照；用 `dshApp.activate()` 到前台(或用户唤醒)后 `getWindows().isOnScreen` 应为 true，必要时等约 1–2 秒。状态文件变了但截图没变时可先 activate 再读 AX/截图。页面 scope 是 `.aws-root` 内含隐藏的非 active pages；AX 可能只暴露当前页。

真实拖动：`main.mouseMove(point,{useSystemInput:true})` → `main.toggleMouse('left','down',{useSystemInput:true})` → 小幅 move 过 5px 阈值 → 移到目标标签等 >340ms → 移入目标半区等预览出现 → `toggleMouse('left','up',...)`；整个流程在 try/finally 中保证释放左键。截图坐标 = 窗口 normalized 2000×1125；AX 全局 bounds 需 `(global+windowOrigin)*0.78125` 才转成截图坐标。只对真实拖动做过：右半跨区、上半跨区、空区点击 Session 自动填。

## 未闭环 / 下一步

- 没有整机冷重启；只做 bundle reload / bootstrap。
- 没有真实指针验证 left/bottom（纯几何+reducer 单测有）；也没 live 拖入空白工作区或同工作区重排（reducer 单测有）。
- 0.4.0 没重新手测 native plugins/split-view 窗口、模式开关后的即时恢复、终端输入。相关代码未改；之前 0.3.0 实测过。插件 reload 后终端曾 405，前台/重试后恢复，保持手动重试按钮。
- 没有 Windows/Linux/Web profile/其它 DSH 版本。native bridge、SessionProvider、conversation factory、theme tokens 仍是高升级风险点。
- 若要继续：可考虑拖动/缩放时的性能（每次 pointermove setState）、把 Session/页面区分拖拽手柄的键盘替代、可选择已打开 Session 的拆分菜单等。不要忘记移动导致组件 remount 的边界。
