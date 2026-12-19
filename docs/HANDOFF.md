# Handoff — DSH 平铺式工作台 0.6.0

更新：2026-12-19。先读 [STATUS.md](STATUS.md) 与 [ARCHITECTURE.md](ARCHITECTURE.md)，目标和边界见 [PROJECT_GOAL.md](PROJECT_GOAL.md)、[README.md](../README.md)。

## 当前状态

- 包 `@local/agent-work-studio`，版本 **0.6.0**，纯 DSH Host + Client 插件；已 build 并链接进当前 Desktop profile。
- 当前 state 为 **schema 5**。测试结束时曾把真实验证前的 schema 5 用户快照恢复并核对 SHA-256；之后用户继续使用了工作台（活动工作区/打开的窗口已变化）。**不要用任何测试备份覆盖当前状态**，先读取当刻状态再操作。
- **不要直接改真实 state**：先 `plugin_manager set_plugin include:agent-work-studio enabled:false`，等约 1–2 秒，再用高权限写回备份，再启用并等 2 秒。热 HMR 可能只换 Client 不换旧 Host/controller，曾出现保存 405/「状态结构无效」；完整停用/等待/启用后恢复。测试完必须恢复测试前当刻的快照，不要恢复更早的历史备份。
- 本轮测试夹具 `/tmp/agent-work-studio-editor-fixture` 与备份 `/tmp/agent-work-studio-schema4-before-0.6.0.json`、`/tmp/agent-work-studio-schema5-user-snapshot.json` 已在使用后清理；清理前真实状态曾与测试前 schema5 快照一致，清理后用户新的操作保留在实时 state 中。

## 0.6.0 最重要改动

1. **文件类型分流**：`src/shared/fileKinds.ts` 是扩展名白名单唯一来源。`.md/.markdown` → Markdown editor；PNG/JPEG/GIF/WebP/AVIF/BMP/SVG → `image` app（`LocalAppKind` 不含 image，它是 `AppKind` 新成员）；其余继续文本 editor。`.mdx` 不作 Markdown。`NewWindowSpec` 增 `image`，NewWindowDialog 打开已有文件时按 `localFileKind` 分流。`openFileSmart` 在页面已有 image app 时复用它（`openImage`），没有则从 file pane 右侧拆出新 image app，不创建 documents；不要把它和原 editor 路径混淆。
2. **图片只读**：`WorkbenchFiles.readImage` 校验真实文件/MIME/32MB，返回 base64；Host 路由 `fs/read-image`；`api.readImage`；`ImagePane` 将 base64 转 Blob URL，卸载时 revoke。没有保存/脏状态/模式按钮。适应缩放由 `ResizeObserver` 计算，缩放为临时 state。Markdown 本地图用另一条 `loadMarkdownImageDataUrl` data URL 缓存路径，不复用 Blob 生命周期。
3. **Markdown 三模式**：`AppInstance.markdownViewMode?: MarkdownViewMode`（edit/source/read），缺省 edit，保存在各 editor app；reducer `setMarkdownViewMode`。`EditorPane` 的 `CodeEditor` 始终挂载（切换时不卸载，保留撤销历史），阅读模式只是隐藏 `.editor-source-layer` 并显示 `MarkdownView`。当前 `mode` 参与 CodeEditor 两个 `Compartment`：可编辑/只读、实时预览扩展；`src=source` 有 Markdown 语言高亮但无渲染。
4. **渲染**：`src/client/markdown/engine.ts` 用单例 markdown-it，`html:false`，`link_open` 加 target/rel，自写 core rule 处理任务 checkbox（disabled）。相对图片先标 `data-aws-local-image` 且无 src；`assets.ts` hydrate 为 data URL，失败替换为文本。链接点击委托：local→`openFileSmart`，http(s)/mailto→window.open；当前页面不导航。`MarkdownView` 的 innerHTML 只来自转义后的 markdown-it 输出；无 contenteditable。
5. **块级实时预览**：`markdownBlocks` 取顶层 token map，裁尾空行；`activeMarkdownBlockIndexes` 是活动块唯一判定。`markdownLivePreview.ts` StateField 在 docChanged 重新解析，selection-only 只重算 Decoration；非活动块 `Decoration.replace(block:true,widget)`，活动块保留源码+行 class；点击 widget 设置选区到块起点。**重要：live widget 必须 `white-space: normal`**，否则继承 `.cm-content` 的 `white-space: pre` 会把 HTML 标签换行显示成巨大空白/破坏嵌套列表。`md-live-block` 用 flow-root 防 margin 折叠。
6. **跨块键盘**：`markdownLivePreview` 返回 `Prec.highest(keymap.of(ArrowUp/ArrowDown))`，用 `view.moveVertically` 处理块内折行；越界时跳相邻 block，光标在空白分隔行也能进相邻块；多光标/非空选区返回 false。修改 keymap 后需在真实 UI 测标题↔段落。块首落点、不是鼠标点到块内精确行，是当前已知 UX 简化。
7. **schema 5**：`SCHEMA_VERSION=5`，`LEGACY_SCHEMA_VERSIONS=[1,2,3,4]`。schema4 只 bump；schema1–3 原路径/目录迁移后统一返回 schema5；当前 validator 增 image app、可选 markdownViewMode；`isCurrentApp` 对 editor/terminal 当前字段不变。`toPersistedState` 仍剔除 expanded/focused/terminalCwds。`readImage` 结果**绝不**写入 state/documents。
8. **依赖**：`markdown-it@^14.3.4`、dev `@types/markdown-it@^14.2.0`；package-lock 已更新，`npm pack --dry-run` 产物不含 tests/node_modules。

## 不能弄坏的约束

- **Session 引用生命周期**仍按 appId retain/release，关闭窗口/删除工作区时释放，拖动不释放，mode 关闭不释放，dispose 全部 release。新 Session 窗口仍走原生 SessionProvider，不复制 conversation UI。
- **native bridge** 是当前 DSH 0.3.0-rc.4 live main entry 版本适配；`openNativeFromMain` 消费 pending placement；未捕获页临时 main 选择是必要路径。不要去掉 capture 检查。
- **文档唯一数据源**：保存/撤销必须是 Markdown 原文，不存渲染 HTML。模式切换、切换 source/read 都不能写磁盘或清掉 dirty。`documents` 仍按绝对路径共享；image app 不创建文档缓冲。
- **raw HTML 安全**：markdown-it `html:false` 和链接校验不可删；本地图必须经 Host API，不可直接向渲染器提供任意 `file://`。SVG 只作 image 元素，不内联 SVG/HTML。
- **CM whitespace / 可见性**：任何给 markdown-it HTML 的 CM widget 容器都需重置 `white-space`，且隐藏的 CodeEditor 不能卸载（撤销历史）。`EditorView.editable(false)`+`EditorState.readOnly` 一起用于阅读。
- **主题**：只 `.aws-root`/`.aws-mode-toggle`；DSH token；字体 reset 必须保持零特异性 `:where(...)`，`tests/styles.test.ts` 防回归。
- **状态恢复**：测试改真实 state 前必须先停插件备份；最后恢复的是当前快照。不要恢复旧 schema4 备份覆盖用户后来改的 root/pages。

## 文件地图

- `src/shared/fileKinds.ts` — 扩展名/MIME 分流；`types.ts` — schema5、image app、MarkdownViewMode、ImageReadResult；`validateState.ts` — 校验+1..4→5。
- `src/host/files.ts` — 原文本 API + `readImage`（32MB/whitelist）；`workbenchHost.ts` 路由 `fs/read-image`；`src/client/api.ts` 对应 client API。
- `src/client/markdown/engine.ts` — markdown-it 渲染器、任务列表、块提取、活动块判定、本地路径/链接纯函数；可直接单测。
- `src/client/markdown/assets.ts` — image data URL 缓存与 hydration、链接点击委托；需要 DOM，目前主要真实 UI 验证。
- `src/client/ui/panes/markdownLivePreview.ts` — CM StateField、替换 block widget、点击进入源码、跨块 keymap。
- `src/client/ui/panes/CodeEditor.tsx` — Compartment 重配、Markdown lineWrapping、edit/source/read；`EditorPane.tsx` — 工具栏三模式、共享 CodeEditor、MarkdownView 条件渲染；`ImagePane.tsx` — 只读图片 viewer。
- `src/client/ui/components/MarkdownView.tsx` — React 阅读 container；`PaneView.tsx` — image KIND_ICON/渲染；`windowPresentation.ts` — image 标题；`FilesPane.tsx` — 图片图标；`NewWindowDialog.tsx` — spec 按文件类型。
- `src/client/ui/state/workbench.ts` — paneDirectory image / appFromSpec image / openImage / openFileSmart image / setMarkdownViewMode；`styles.css` — 三模式工具条、md-body、live widget whitespace reset、image shell/styles。
- 测试：`tests/markdown.test.ts`、`fileKinds.test.ts`，以及扩展的 `files/workbench/host.test.ts`。

## 验证 / 重现

```sh
npm run typecheck
npm test
npm run build
npx tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.json
npx tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.host.json
git diff --check
npm pack --dry-run --cache .npm-cache
```

本地重载：`plugin_manager set_plugin include:agent-work-studio enabled:false`，等约 2 秒，再 `true`，等 2 秒。若窗口在别的 Space，用 `dshApp.activate()`。最终 UI 正常显示「已保存」；CUA AX 的全局 bounds 为负坐标，第 3 列截图坐标 ≈ `(global+2560)*2000/2560`。`invoke(id)` 对很多按钮比坐标点击稳；真实拖拽需系统输入并显式释放。App-level `pressKey` 在 macOS 用 `cmd`（不是 `meta`），方向键键名 `Up`/`Down`；`win.click` 可点 AXStaticText 将 CodeMirror 光标放到对应渲染文字。

## 未闭环 / 下一步

- 未做完整行内 WYSIWYG；当前按用户确认的块级 fallback：活动块整块源码，块内行内标记不隐藏。公式/Mermaid/双链/Callout/frontmatter/代码块高亮未做。
- 真实手测边界以 STATUS 为准：已验证原三模式切换、块点击、ASCII 输入后其他块渲染、撤销、跨模式保留未保存、箭头标题↔段落、图片加载/缩放/Persistence；未测 IME、跨块选区真实 UI、各大结构块导航、大文档性能、加载失败/远程资源、Windows/Linux/Web/冷重启。
- Markdown 每次 docChanged 全文解析；未做增量/防抖。图片缓存不监听外部文件改变。HEIC/TIFF 不支持；32MB 原始大小限制非像素上限。
- 0.6.0 的前身 0.5.0 UI 实测记录与历史细节仍在 git 历史及 README，不重复写入本交接。
