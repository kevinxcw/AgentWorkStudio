# 架构 — DSH 中的平铺式工作台

更新：2026-12-19。版本 `0.6.0`，DSH Desktop `0.3.0-rc.4`。下面保留 0.4.0 的工作区/拖动基线和 0.5.0 的窗口上下文，并在「0.6.0 文件类型与 Markdown 实时预览」补上当前结构。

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
│        │        ├─ 文件 / 文本编辑器 / 图片 / 终端
│        │        ├─ Session → SessionProvider(自有 ref)
│        │        │              → conversation.content(embedded)
│        │        └─ 原生页面 → 捕获到的真实 DSH main 组件 + props
│        └─ 拖动层：跟随标签、四向落点预览
└─ Host
   ├─ /agent-work-studio/api：bootstrap / state/save / fs / pty
   ├─ ~/.dsh/agent-work-studio/workbench-state.json（schema 5）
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

## 0.6.0 文件类型与 Markdown 实时预览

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

### 块级实时编辑

- `markdownBlocks(source)` 取 markdown-it 顶层 token 的 `map` 转成精确原文偏移，并裁掉尾部空白分隔行；标题、段落、列表（含嵌套项的整体）、引用、表格、fenced code 各自为一个结构块。`activeMarkdownBlockIndexes(blocks,ranges,docLength)` 决定活动块：空光标包含其所在块，非空选择展开所有相交块；文档末尾仍属于最后一块，纯空白分隔行不属于任何块。
- `markdownLivePreview.ts` 的 StateField 在文档变化时重算块；只移动光标时复用块列表仅重建 Decorations。非活动块用 `Decoration.replace({block:true,widget:RenderedMarkdownBlock})` 原地替换，widget 的 DOM 是 `md-body md-live-block`；活动块不加替换、保留源码并由 `.cm-md-active-block` 标出各行。widget 的 `eq` 只比较块范围/原文/路径，因此输入其他位置时不会无故重建等高的渲染块。
- 点击渲染块在 `mousedown` 里把选区设为块起点并聚焦源码编辑器（命令/Ctrl 点击保留链接点击）；箭头键由 `Prec.highest(keymap)` 处理：用 `view.moveVertically` 在活动块内按视觉行移动（含折行），离开块时跳到下一/上一顶层块；光标落在块间的空白行时也直接进入下一/上一块。多光标、非空选择交回默认 CodeMirror 行为。撤销后编辑器可回到原块，再次渲染。
- 渲染和阅读共用 `.md-body` 样式（标题/列表/引用/代码/表格/图片/任务 checkbox）。实时 widget 在 CodeMirror 内必须显式 `white-space: normal`：否则继承 `.cm-content` 的 `white-space: pre`，markdown-it 输出标签之间的换行会显示成大段空白，并破坏嵌套列表缩进。`md-live-block` 用 `display:flow-root` 防止子元素 margin 折叠影响 CodeMirror 测量。`styles.css` 还包含窄工具栏下的三模式按钮和图片缩放控件样式。
- 当前刻意不做：完全行内 WYSIWYG（只隐藏光标旁边 `**` 等标记）、公式/Mermaid/双链/Callout/frontmatter 渲染、渲染后代码块的语法高亮、嵌入编辑或 Obsidian 插件。每个 docChanged 仍做一次 markdown-it 全文解析（5 MB 上限下未专门做增量/后台解析）；渲染图缓存按路径保存到卸载，不会监听外部文件变化。SVG/远程图片受浏览器解码和网络影响。

## 0.5.0 窗口上下文与统一新建

### 0.5.0 数据模型（schema 5 保留兼容）

- `AppInstance` 增补：`fileRoot/showHidden`（每个 files 窗口独立）、`directory`（editor/terminal/Session 的目录上下文）、`customTitle`（窗口重命名；空白恢复自动标题）。`filePath` 与 `documents` 的键从旧 home 相对路径改成**绝对路径**。
- 旧全局 `workspaceRoot` 保留用于 boot 的 root 一致性检查与 schema3→4 迁移，**不再是 UI 的默认根**。旧 schema 的 files/editor/terminal 的根/目录上下文初始化为旧 `workspaceRoot`，旧相对文档键迁移为绝对路径；schema 1/2/3 的布局和 pane/app id 不变。
- UI 临时状态（不进持久化）：`focusedPaneId`（最近交互窗口，切工作区清空）、`expandedPaneId`、`terminalCwds`（Host 实时回传的 paneId→cwd）。`toPersistedState` 明确剔除三者；当前 schema5 校验要求每个 files 窗口带绝对 `fileRoot`+boolean `showHidden`，editor/terminal/image 带绝对 `directory`，image 另需绝对 `filePath`。
- `src/shared/paths.ts` 是浏览器和 Host 共用的小型 POSIX 路径工具（`~` 展开、归一化、父目录、home 缩写）；Host 仍用真实 `fs.stat/readdir` 结果做存在性/类型校验，不把客户端字符串当授权。

### 焦点与窗口元数据

- 点击窗口任意区域会 `focusPane`；切换工作区清空焦点。没有焦点时，弹窗用 `largestPaneId(layout)` 选面积最大的窗口作位置目标，但目录默认值仍是 `$HOME`。有焦点时 `paneDirectory(state,paneId,sessions)` 规则：files→自己的 `fileRoot`；editor→`directory`（打开文件时更新成父目录）；terminal→`terminalCwds[paneId] ?? directory`；session→DSH summary `cwd` 再回退 `directory`；dsh-page 一般无目录，返回 undefined 不显示副标题。
- 标题文字后的 `.pane-directory` 是半透明小字；`formatHomePath` 把 home 替换成 `~`，过长做中间截断，完整绝对路径放 `title`。
- 左键点击标题在 `beginWindowDrag` 的 pointerup 且距离 `<5px` 时触发 `focusPane` + `toggleExpand`。真正拖动继续用原 5px 阈值和 window pointer 监听；右键 `button!==0` 不开拖拽，只由 `PaneView.onContextMenu` 打开 `ContextMenu`。标题栏原来的拆分下拉移除；移到新工作区/展开/关闭图标保留。
- 标题右键菜单包含新建窗口…、重命名窗口（内联输入，Enter/失焦提交、Esc 取消、空名恢复）、展开/收起、移到新工作区、关闭。`requestClosePane` 统一处理未保存编辑器确认/终端 kill 和 150ms 淡出延迟，再派发 reducer `closePane`。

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

- 工作区 tab 的 `onContextMenu` 只显示三项：新建工作区(`addPage`)、重命名(内联 input，Enter/blur 提交，Esc 取消，不允许空名/上限40)、关闭(`deletePage`，最后一个禁用，仍走脏文档确认+PTY kill)。没有关闭其他/复制。双击 tab 也进入同一内联重命名；「新工作区」按钮保留。
- `PageSurface` 使用 `useLayoutEffect` 量每个 `.pane-slot` 的 `getBoundingClientRect`，布局/展开状态改变时做 FLIP：已有窗口从旧矩形 `translate+scale` 到新矩形，新窗口淡入/轻微 scale；`takeLayoutOrigin(paneId)` 从拖拽 pointerup 的 preview 矩形提供起始运动原点。窗口关闭先 `is-closing` 150ms 淡出，再删结构，FLIP 让邻窗平滑补位；`split` 分隔线拖动期间 (`body.is-resizing-split`) 不做 FLIP，避免延迟。`prefers-reduced-motion` 跳过 JS 动画并 CSS 关闭过渡；不改变布局/状态逻辑。

## 视觉、主题与字体

颜色编码保持 0.3.0：`.aws-root` / `.aws-mode-toggle` 下的 `--dsw-alias-*`、`--dsw-specific-sidebar-*`、`--dsh-*` token；CodeMirror `HighlightStyle` 与 Ghostty `ITheme` 由当前 token 派生；主题 snapshot 变化重建 emulator，Host PTY 保留。Ghostty 初始可见的 FitAddon 50 ms guard 仍由 70 ms 后二次 fit 处理，启动 transient 失败仍保留最多 8 次退避和手动重试。

0.4.0 修复了原生控件字体被工作台带偏的问题：

- 旧 CSS 的 `.aws-root button, .aws-root input, .aws-root select { font: inherit; color: inherit }` 选择器特异性高于 DSH 自己的 `.button`（14/22）、`.trigger`（13/20）等按钮规则，导致比如模型选择文字变大、字重/行高不对、「展开」等按钮字体不像原生。
- 现在通用重置是 `:where(.aws-root) :where(button, input, select, textarea)`，特异性为 0；DSH 的任何 class/attribute/元素规则都优先，只有没有自己排版的我们自己的控件才继承工作台字体。对应的 focus-visible、cursor、disabled 规则也改为低特异性，避免覆盖 DSH 的焦点环。旧的全局 `code`/`::selection` 覆盖已删除。
- `.aws-root` 的字体族来自 DSH 已解析的 `--aws-font: var(--dsw-font-family, …)`（以及 `--ds-font-family-code`），内容字号仍是 `--dsh-content-font-size`，与原生页面同源，不再自己拼一套字体回退。
- `tests/styles.test.ts` 防止以后把高特异性通用按钮 reset 加回来。

## 状态 schema 5 与旧版本迁移

```ts
WorkbenchState {
  schemaVersion: 5
  workspaceRoot: string
  modeEnabled: boolean
  pages: WorkPage[]          // 工作区；layout: LayoutNode | null
  activePageId: string
  panes/apps/documents       // apps: fileRoot/showHidden/directory/customTitle/markdownViewMode；image 窗口
  expandedPaneId             // 仅内存
  focusedPaneId              // 仅内存
  terminalCwds               // 仅内存
}
```

- 0.6.0 当前为 schema 5；validator 在 schema 4 的绝对路径/每窗口上下文要求上，增加可选 `markdownViewMode`（只能是 edit/source/read）与非文本缓冲的 `image` app。`AppInstance.customTitle` 仍为可选。
- `migratePersistedState` 接受合法 schema 1（无 mode 或补 false；若带非法 mode 则拒绝）、schema 2/3（保留 boolean mode），把三者路径/目录升为 schema 4 形状后统一返回 schema 5；schema 4 只把版本字段改成 5，不改布局、app、文档。schema2 的非法 mode 值会被拒绝。Host `StateStore.load` 和 controller boot 都走迁移，保存只接受 schema 5。
- schema3 迁移把旧相对 editor.filePath/documents 键转成 `resolve(workspaceRoot, path)` 的绝对路径，给 files/editor/terminal 各窗口补自己的 `fileRoot/showHidden/directory`，保留 pages/layout/panes/apps id 和文本内容；0.3.0 多标签状态同样保留。
- `toPersistedState` 剔除 `expandedPaneId`、`focusedPaneId`、`terminalCwds`。root 不匹配时沿用丢弃/新建策略；旧 Electron 状态不导入。

## Host 与包

Host 仍是同一同源 owner API（POST、请求头、JSON、8 MB、PTY/文件操作）；0.6.0 新增 `fs/read-image` 返回 base64 图片（32 MB 原始大小上限），并保留 `fs/stat`、bootstrap 中的 `home`、PTY cwd 请求/回传。无新增权限模型或跨域路由。`package.json` 版本 **0.6.0**；Vite 输出约 2.1 MB 的 Client bundle，React 由 DSH 提供，Ghostty wasm 内联。

## 测试、真实验证与风险

- 自动化 **10 个文件 90 项**：`workbench.test.ts`（含窗口设置/图片 app/Markdown 模式/焦点/目录上下文、`createWindow` 四向与空区、Session/native 去重、schema1/2/3/4→5 迁移）、`markdown.test.ts`（渲染安全/任务列表/表格、块边界、活动块和链接路径解析）、`fileKinds.test.ts`、`files.test.ts`（含图片 MIME/base64/大小上限）、`layout.test.ts`、`controller.test.ts`、`host.test.ts`、`terminals.test.ts`、`paths.test.ts`、`styles.test.ts`。
- 真实验证见 STATUS：DSH Desktop 0.3.0-rc.4 上验证了 0.6.0 的真实 Markdown 编辑/源码/阅读切换、点击渲染块进入可编辑源码、上下箭头跨块、输入后其他块实时渲染、撤销、未保存修改在模式切换后保留、模式跨插件 reload 持久化、只读图片窗口加载与缩放；之前 0.5.0 的文件根/隐藏/标题菜单/新建/终端 cwd 等验证记录仍在历史提交与 README。
- 剩余风险：live main entry 捕获 / `conversation.content(embedded)` / SessionProvider / theme tokens 仍是随 DSH 升级变化的版本适配接口；未做冷重启、多平台验证。跨工作区移动不是保活 React 实例，只保证持久数据/会话/PTY 保留。`lsof` cwd 轮询依赖本地 shell 进程（macOS），SSH 远端/子进程内部 chdir 不覆盖；新窗口切换未捕获 native page 时有短暂 main 面板切换。
- 仍然没有操作系统级窗口；所有工作区、预览和窗口都在 DSH 右侧主区域内。
