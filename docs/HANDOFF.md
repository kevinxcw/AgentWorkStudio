# Handoff — DSH 平铺式工作台 0.8.0

更新：2026-12-19。先读 [STATUS.md](STATUS.md) 与 [ARCHITECTURE.md](ARCHITECTURE.md)，目标和边界见 [PROJECT_GOAL.md](PROJECT_GOAL.md)、[README.md](../README.md)。

## 当前状态

- 包 `@local/agent-work-studio`，版本 **0.8.0**，纯 DSH Host + Client 插件；已 build 并链接进当前 Desktop profile。
- 当前用户 state 为 **schema 7**：从验证前 schema 6 快照自动迁移；原三个工作区、布局、apps、documents、editorSettings 与备份逐一核对相同，另有 2 个可见 editor 的 `paneUi` 选区记录。此后用户继续使用 DSH 会正常改变 activePage/state hash，不要拿某个固定 hash 当契约。
- 本轮验证夹具 `/tmp/aws-ui-0.8.0`、备份和临时截图已清理；测试创建的「工作区 4」「工作区 5」已从用户 state 移除。不要用任何历史备份覆盖当前状态。
- 本机已安装 `/Applications/LibreOffice.app`（26.8.3.1，Homebrew cask）。DOCX/PPTX 只读预览依赖它；不是 npm 依赖。macOS Fontconfig 配置必须保留，否则 DOCX/PPTX 中文为空白。
- 用户当前没有新的代码提交以外的 git commit（若交付前需要 commit，请统一提交）；工作树有本轮代码/文档/依赖改动。**不要假定已提交。**

## 0.8.0 关键实现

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
- **schema**：`SCHEMA_VERSION=7`；schema 1–6 迁移不丢 pages/apps/documents/editorSettings；新增状态必须同时在 Host validator 与 Client reducer/迁移验证；改 Host 必须重建并 reload Host。旧 `expandedPaneId/focusedPaneId/terminalCwds` 仅运行时。
- **DSH reload 流程**：`plugin_manager set_plugin target include:agent-work-studio enabled:false` 等 4–5 秒，再 enabled:true 等 5 秒。若页面仍用旧 client，可用 DevTools（Cmd+Opt+I）聚焦 console 后 Cmd+R 强制 reload 页面；reload 后 DSH 前端可能短暂报 405/404 然后恢复。验证后要在 plugin disable 期间恢复 state（此沙盒写 home 状态需要 `danger-full-access` 或经 DSH UI）。
- **Mermaid/主题**：Mermaid 13 的 `initialize` 配置传 `theme:'dark'|'default'`（目前按 body data-ds-dark-theme 初始化；主题变更后不会重渲已有图）。图 SVG 需 `max-width:100%`；`.md-mermaid-source` 默认隐藏，`.is-error` 显示，错误消息用 textContent。
- **终端生命周期**：Host 管理 PTY；切模式/面板卸载/拖动不杀；关闭最后一个终端窗口/删工作区/停插件/DSH 退出才释放；终端 effect 重跑必须清 interval/observer/subscription，host.replaceChildren()。字体栈依赖本机安装，非 macOS 未测，Kitty/Sixel 未实现。

## 文件地图（0.8.0 新增）

- `src/shared/types.ts`（SCHEMA7、PaneUiState、Markdown/Document 类型）；`src/shared/validateState.ts`（schema 1–7 迁移、paneUi 校验）；`src/client/ui/state/workbench.ts`（updatePaneUi/openLinkedFile、清理逻辑）。
- `src/client/markdown/wiki.ts` / `wikiResolver.ts` / `headings.ts` / `navigation.ts` / `mermaid.ts`；`assets.ts`（hydrate wiki/embed/Mermaid）、`engine.ts`（wiki token、heading id、Mermaid fence、fragment 解析）。
- `src/client/ui/panes/markdownLivePreview.ts`（MathHeightGuard、Wiki widgets）、`EditorPane.tsx`（openLinkedPath/headingReveal/editor UI state）、`CodeEditor.tsx`（selection/scroll 恢复+回写、reveal）、`FilesPane.tsx`（cache/persist）、`DocumentPane.tsx`、`ImagePane.tsx`、`PdfViewer.tsx`、`SpreadsheetViewer.tsx`、`TerminalPane.tsx`、`styles.css`。
- `src/host/files.ts`（findWikiFile）、`documents.ts`（readMermaidAsset）、`workbenchHost.ts`、`index.ts`（fs/find-wiki-file、mermaid asset route）、`client/api.ts`。
- tests：`tests/wikiMermaid.test.ts`、`tests/viewContracts.test.ts`，更新既有 6 个测试文件。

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

实机验证读取当刻 state 并备份到 /tmp；本轮用 `工作区 4`（文件树、图片、PDF/XLSX、Markdown）与 `工作区 5`（终端）隔离；结束时先停插件，写回 schema6 备份（本环境需 danger-full-access），启用让新客户端迁移 schema7，确认原 3 工作区/文档/apps/layouts 与备份一致，无测试页。临时 fixture/备份/截图全部删除。

## 未闭环 / 下一步

- 公式守卫仅单行高公式实机验证；多行/长公式/IME/选区/滚动锚定需继续测。双链是子集（图片+Markdown嵌套，PDF/Office 是卡片；无 `![[Note#Heading]]` 截段、块引用、Callout/frontmatter/库级索引）。Mermaid 仅围栏 strict 模式，无 click 交互/主题热切换。
- Ctrl+滚轮无法用 CUA 原生注入带修饰键滚轮：XLSX 用 DevTools 合成 WheelEvent 验证，PDF/图片仅测工具栏、Ctrl+0、HUD、持久化和代码契约；需要真实触控板/物理鼠标复核。窗口 effect 每次渲染重装监听器可优化。
- 终端字体/emoji 取决于安装字体；非 macOS/Ghostty 原生 GUI/图像协议不支持；无终端字体设置 UI。实时保存频率/大文档/长 wiki 搜索性能未量化；Mermaid 全局串行渲染可能阻塞。
- 文档中旧 0.7.0 的 `bundle 5.48MB` 等数字为历史；当前见 STATUS。用户源文件没有被本轮测试修改。
