# 架构 — DSH 中的平铺式工作台

更新：2026-12-19。版本 `0.4.0`，DSH Desktop `0.3.0-rc.4`。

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
│        │        ├─ 文件 / 编辑器 / 终端
│        │        ├─ Session → SessionProvider(自有 ref)
│        │        │              → conversation.content(embedded)
│        │        └─ 原生页面 → 捕获到的真实 DSH main 组件 + props
│        └─ 拖动层：跟随标签、四向落点预览
└─ Host
   ├─ /agent-work-studio/api：bootstrap / state/save / fs / pty
   ├─ ~/.dsh/agent-work-studio/workbench-state.json（schema 3）
   └─ Python PTY bridge
```

仍然是单个纯 DSH Host + Client 插件：没有独立 Electron 壳、webview、第二套认证或另一个 DSH 实例。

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
8. **移动不会销毁持久状态**：same `paneId` / `appId`，文档缓冲、SessionReference、Host PTY、captured native props 都在 controller/state 层。React 树位置变了，DOM 子树可能 remount：Ghostty 会从 Host buffer 回放，CodeMirror undo/cursor 这类组件瞬态可能重置，未保存文档内容不会丢。

同工作区也可把一个窗口拖到另一个窗口的任意一半重排；源工作区失去最后一个窗口后保留为空白，不会自动删除。

## Client 生命周期

`src/client/index.tsx` 的 `apply(ctx)`：创建唯一的 `WorkbenchController`；`ctx.effect` 注入 CSS、启动 controller、安装 native bridge，dispose 时全部撤销；`sidebar.footer.action` 注册全局模式 switch；root `main` 注册 `WorkbenchPanel` 并声明唯一 session-scoped child `agent-work-studio.session`。Session 引用/释放、native capture 和模式切换沿用 0.3.0：

- 每个 session app 用 `ctx.sessions.retain(...facets conversation)` 持有自己的 Reference；关闭窗口或删除工作区时由 `syncSessionReferences` release，模式关或拖动都不 release，dispose 全 release。
- 关闭模式只把 `modeEnabled:false` 并 `layout.selectPanel(lastNormalPanelId)`；不删 page/window、不杀 PTY。再开时恢复工作区布局；如果当时 native 主区有 Session/页面，按上面的自动放置规则打开或聚焦。
- `nativeBridge.ts` 仍是按当前 DSH 版本适配的 live main entry wrapper：模式关渲染 original props，模式开捕获真实组件/props 后由 `NativePageWindow` 渲染；dispose 只在 entry.component 仍等于 wrapper 时恢复。
- `SessionWindow` 仍以 `SessionProvider(session=ref)` + `conversation.content(embedded)` 显示真实 DSH 对话；一个工作区现在可同时容纳多个 Session 窗口。

## 视觉、主题与字体

颜色编码保持 0.3.0：`.aws-root` / `.aws-mode-toggle` 下的 `--dsw-alias-*`、`--dsw-specific-sidebar-*`、`--dsh-*` token；CodeMirror `HighlightStyle` 与 Ghostty `ITheme` 由当前 token 派生；主题 snapshot 变化重建 emulator，Host PTY 保留。Ghostty 初始可见的 FitAddon 50 ms guard 仍由 70 ms 后二次 fit 处理，启动 transient 失败仍保留最多 8 次退避和手动重试。

0.4.0 修复了原生控件字体被工作台带偏的问题：

- 旧 CSS 的 `.aws-root button, .aws-root input, .aws-root select { font: inherit; color: inherit }` 选择器特异性高于 DSH 自己的 `.button`（14/22）、`.trigger`（13/20）等按钮规则，导致比如模型选择文字变大、字重/行高不对、「展开」等按钮字体不像原生。
- 现在通用重置是 `:where(.aws-root) :where(button, input, select, textarea)`，特异性为 0；DSH 的任何 class/attribute/元素规则都优先，只有没有自己排版的我们自己的控件才继承工作台字体。对应的 focus-visible、cursor、disabled 规则也改为低特异性，避免覆盖 DSH 的焦点环。旧的全局 `code`/`::selection` 覆盖已删除。
- `.aws-root` 的字体族来自 DSH 已解析的 `--aws-font: var(--dsw-font-family, …)`（以及 `--ds-font-family-code`），内容字号仍是 `--dsh-content-font-size`，与原生页面同源，不再自己拼一套字体回退。
- `tests/styles.test.ts` 防止以后把高特异性通用按钮 reset 加回来。

## 状态 schema 3 与迁移

```ts
WorkbenchState {
  schemaVersion: 3
  workspaceRoot: string
  modeEnabled: boolean
  pages: WorkPage[]          // 工作区；layout: LayoutNode | null
  activePageId: string
  panes/apps/documents       // 与 schema 2 同形
  expandedPaneId             // 仅内存，不持久化
}
```

- `isValidPersistedState` 要求 schema 3、boolean modeEnabled、至少一个工作区，允许 `layout:null`，其余校验与 schema2一致。
- `migratePersistedState` 接受合法 schema 1（补 mode=false）和 schema 2（保留 boolean mode），把两者无损升为 schema 3；schema2 的非法 mode 值会被拒绝。Host `StateStore.load` 和 controller boot 都走迁移，保存只接受 schema3。
- 0.3.0 的合法状态（包括用户已有的多标签状态）升级后页、panes、apps、documents 原样保留；用户下次交互时由 controller 的防抖保存写成 schema3。
- `toPersistedState` 继续剔除 `expandedPaneId`。root 不匹配时沿用丢弃/新建策略；旧 Electron 状态不导入。

## Host 与包

Host 仍只有同一同源 owner API（POST、请求头、JSON、8 MB、文件 home 边界、PTY 管理），本版没有增加权限或 RPC。`package.json` 版本 **0.4.0**；Vite 输出约 1.95 MB 的 Client bundle，React 由 DSH 提供，Ghostty wasm 内联。`@lezer/highlight` 直接依赖，未再使用 one-dark。

## 测试、真实验证与风险

- 自动化 **7 个文件 64 项**：`workbench.test.ts` 30（自动放置、空工作区、去重、四向移动、同页重排、移动源码/文档保留、schema 迁移/校验）、`layout.test.ts` 18（点击几何、预览矩形、四向 dock、候选评分）、`controller.test.ts` 3、`host.test.ts` 5、`files.test.ts` 5、`terminals.test.ts` 1、`styles.test.ts` 2（低特异性 reset / 字体 token）。
- 真实验证见 STATUS：DSH Desktop 0.3.0-rc.4 上实际创建空白工作区、点击两个真实 Session 自动同区堆叠、重复点击只切回原工作区、跨标签拖动并出现右侧预览后落在编辑器右半、反向拖回并按上半区落点、以及「在新工作区打开」按钮。
- 剩余风险：live main entry 捕获 / `conversation.content(embedded)` / SessionProvider / theme tokens 仍是随 DSH 升级变化的版本适配接口；未做整机冷重启、多平台验证。跨工作区移动不是保活 React 实例，只保证持久数据/会话/PTY 保留。
- 仍然没有操作系统级窗口；所有工作区、预览和窗口都在 DSH 右侧主区域内。
