# Handoff — DSH 平铺式工作台 0.7.0

更新：2026-12-19。先读 [STATUS.md](STATUS.md) 与 [ARCHITECTURE.md](ARCHITECTURE.md)，目标和边界见 [PROJECT_GOAL.md](PROJECT_GOAL.md)、[README.md](../README.md)。

## 当前状态

- 包 `@local/agent-work-studio`，版本 **0.7.0**，纯 DSH Host + Client 插件；已 build 并链接进当前 Desktop profile。
- 当前 state 为 **schema 6**，含 `document` app 与全局 `editorSettings`。验证后已停用/恢复**验证前用户快照**/启用，核对 SHA-256；用户原窗口/文档未增加测试夹具。不要用任何历史备份覆盖当前状态。
- 本轮夹具 `/tmp/agent-work-studio-0.7.0-fixture`、备份和验证截图/临时 PDF 已清理。临时工作区「工作区 3」不在当前用户状态中。
- 本机已安装 `/Applications/LibreOffice.app`（26.8.3.1，Homebrew cask）。DOCX/PPTX 只读预览依赖它；它不是 npm 依赖，也不随插件打包。

## 0.7.0 最重要改动

1. **行内 Live Preview**：`src/client/ui/panes/markdownLivePreview.ts` 改为 `@codemirror/lang-markdown` 语法树 + custom math ranges 的 decorations。标题整行加 `cm-md-heading cm-md-hN`，活动/非活动都保留；HeaderMark 仅在选区不相交时隐藏。Strong/Emphasis/Strikethrough/InlineCode/Link/TaskMarker/Image 只展开与选区相交的单元；表格/FencedCode/CodeBlock/HorizontalRule/block math 仍用 block widget。`inactiveBlocks` 给方向键定位被替换的范围。
2. **点击公式的正确落点**：`MathWidget`/`MathBlockWidget` 保存 `editPos`（`contentFrom + leadingWhitespace`），点击时把 selection 放到 TeX 内容内；不要改回 `posAtDOM(root)` 的边界。`MathPreviewTooltip` 是 `showTooltip` facet，`above:true`；update 从 StateField 读 activeMath。
3. **数学**：`src/client/markdown/math.ts` 单例初始化 `mathjax-full`（SVG/liteAdaptor/TeX/AllPackages 过滤 require/autoload/html，SafeHandler，URLs none），`renderMath(tex,display)` 返回 `{html,error?}` 并缓存最多 500 项；`engine.ts` 注册 block/inline rules 和 renderer；`mathRanges.ts` 只处理 `$...$`/`$$...$$`。`renderMath` 成功后 `document.clear()`。点击悬浮预览不抢焦点，失效自动移除。
4. **设置**：`src/shared/editorSettings.ts` 默认 `{fontFamily:'system',fontSize:14,lineHeight:1.75,codeFontFamily:'system',tabSize:2,wordWrap:true,lineNumbers:false}`，数值/枚举白名单。`EditorSettingsButton` 在 editor toolbar；`state.editorSettings` 全局，`setEditorSettings`/`resetEditorSettings` 不改文档。`editorTypographyStyle` 产生 CSS vars；`EditorPane` 和 `DocumentPane` 设在同一 shell。`CodeEditor` 用 wrap/tab Compartment 重配。字号统一来自 `--aws-editor-font-size`，`.md-body`/markdown-sans、源码/阅读共享；代码才用 `--aws-editor-code-font-family`。隐藏 gutters 由 shell class `editor-hide-gutters` 实现（basicSetup 的 lineNumbers 无法轻易关；不要忘记这个 CSS）。
5. **只读文档**：`src/host/documents.ts`、`office.ts`、`spreadsheets.ts`、`openDefault.ts`、`src/client/ui/panes/DocumentPane.tsx`、`components/PdfViewer.tsx`。`AppKind` + `document`；`localFileKind` 识别 pdf/docx/pptx/xlsx -> document，csv/tsv 仍 text；`openFileSmart` 复用同页 document；不创建 documents。schema 6 验证 document 的绝对 filePath/directory。
6. **PDF**：Vite 通过 `pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&inline` 和 `PDFWorker.create({port:new PdfWorker()})`；`getDocument({data, worker, cMapUrl, cMapPacked, standardFontDataUrl, wasmUrl, iccUrl, useWorkerFetch:true,isEvalSupported:false})`。资源根 `/agent-work-studio/assets/pdfjs/`。`host/index.ts` 注册第二个 owner GET route `/agent-work-studio/assets`，`WorkbenchHost.documents.readPdfAsset` 只接受 `pdfjs/(cmaps|standard_fonts|wasm|iccs)/filename`，不接收用户路径；使用包内 `pdfjs-dist/package.json` 定位。PDF 页面 canvas 由 React ref 拥有，**不要**用 `host.replaceChildren(canvas)` 与 React children 混用，会触发 removeChild NotFoundError（本轮修复）。IntersectionObserver 懒渲染，zoom 取消旧 renderTask。
7. **Office 转换**：`OfficeConverter` 逐任务临时目录/profile，copy source 成 `source.<ext>`，`--headless --norestore --invisible --nodefault --nolockcheck --nologo -env:UserInstallation=... --convert-to pdf --outdir ...`；输出 expected `source.pdf`，失败/超时抛中文错误。**重要 macOS Fontconfig**：此机 LibreOffice 26.8 cask 的新 profile 看不到系统字体，DOCX 中文会空白；`office.ts` 在 darwin 写 workDir/fontconfig.conf 列 `/System/Library/Fonts`、`Supplemental`、`/Library/Fonts`、`~/Library/Fonts`、app 内 `Resources/fonts/truetype`，并传 `FONTCONFIG_FILE` +共享 tempRoot/fontcache。删掉会回归中文空白。`WorkbenchDocuments` 内存缓存最多 4 个 PDF，key=path+size+mtime。
8. **XLSX**：`read-excel-file/node` 在 Host 读 Buffer，返回多 sheet 字符串网格；上限每 sheet 5000行/200列/200k格/单格4000字符，`truncated` 标记。日期用 UTC getters（否则本地时区偏移日期）；不执行/重算公式、不处理样式/合并。CSV 不走此路径。
9. **默认应用**：`src/host/openDefault.ts` 纯命令：darwin `/usr/bin/open`、win32 `explorer.exe`、其他 `xdg-open`；spawn `detached:true,stdio:ignore,windowsHide:true`，只等 `spawn` 后 unref。`WorkbenchDocuments.openWithDefault` 先 `resolveExistingFile`；Host route `fs/open-external`；`DefaultAppButton` 在 EditorPane、ImagePane、DocumentPane。Windows/Linux 命令未真实平台验证。
10. **schema 6**：`SCHEMA_VERSION=6`，`LEGACY_SCHEMA_VERSIONS=[1,2,3,4,5]`。schema5 或4 → `hasValidStateBody(value,false)` 后加默认/保留合法 `editorSettings` 升6；schema1-3 原路径迁移后也补 settings 并升6。当前 `isValidPersistedState` 要求合法 editorSettings。`toPersistedState` 自动含 settings，仍剔除 expanded/focused/terminalCwds。
11. **PaneErrorBoundary**：`PaneView` 的 document 子树包了局部错误边界（错误消息可见）；它只兜 render/lifecycle，不替代 try/catch。
12. **依赖**：`mathjax-full@^3.2.2`、`pdfjs-dist@^5.4.624`、`read-excel-file@^9.3.29`。`exceljs` 试用后因 high-severity audit 移除，改用 read-excel-file 后 `npm audit --omit=dev` 0 漏洞。bundle 约 5.48 MB/ gz 1.74 MB（MathJax+PDF worker）。

## 不能弄坏的约束

- **文档唯一数据源**：保存/撤销/模式切换处理原始 Markdown；实时预览只读 decorations，数学只是 widget/tooltip，不写 HTML 回文档。CSV 仍是普通 documents 文本缓冲；document view 永不建 documents。
- **Selection 与 MathWidget**：状态字段 `activeMath` 只在 selection 相交 math range 时出现；`showTooltip` 必须 above≈true；不要给 tooltip input/focusable。点击 widget 要进 TeX 内容内而非 `$` 边界。方向键遇到 `inactiveBlocks` 时只修正 geometric skip，不能吞掉普通跨行导航。
- **CM whitespace / React DOM**：md-body live widget 必须 `white-space:normal`；`md-live-block` 用 flow-root。任何 React 管理的节点都不要手动 replaceChildren/remove；PDF canvas 用 ref。TextArea 在阅读模式不存在（AX 断言过）。
- **安全**：Markdown raw HTML disabled；MathJax SafeHandler + URL none + 排除 require/autoload/html 不能删。PDF 资产白名单、owner gate、不暴露 user path；DOCX/PPTX 转换只复制到临时目录不改原件，不加载 .docm/.pptm，不执行宏。
- **settings**：取值范围 11–28px、行高 1.25–2.4、Tab 2–8 integer、字体枚举；非法设置拒绝保存。修改设置不得写 documents、dirty 或消息。`EditorSettings` 是全局，`markdownViewMode` 仍 per-editor。
- **theme**：只 `.aws-root`/`.aws-mode-toggle`；字体 reset 保持零特异性 `:where(...)`，`tests/styles.test.ts` 防回归。`editor-settings-*` / `pdf-*` / `spreadsheet-*` CSS 全部 scoped `.aws-root`。
- **schema 与 refresh**：更改 validator/state 后必须重建 Host（不是只 Vite）；客户端 NewWindowSpec/AppKind 改动必须全项目 typecheck；旧状态迁移不可丢 pages/layout/apps/documents。真实验证前先备份当刻 state，结束恢复当刻快照，不要用旧历史备份。
- **DSH reload**：修改 Host 后必须 `plugin_manager set_plugin include:agent-work-studio enabled:false` 等约 5 秒，再 enabled:true 等约 5 秒；短等曾出现旧 Host 校验 schema5 → 405/状态结构无效。刚启用后还偶尔 405，切换一下工作区触发保存即恢复「已保存」；最终确认 topbar 已保存。

## 文件地图

- `src/shared/editorSettings.ts` — 全局设置默认/校验；`src/shared/types.ts` — schema6、document、DocumentReadResult/SpreadsheetWorkbook；`validateState.ts` — 迁移/校验。
- `src/shared/fileKinds.ts` — extension classification (`ReadonlyDocumentKind` etc.)；CSV/TSV text。
- `src/host/documents.ts` — WorkbenchDocuments（read/document cache/open default/pdf assets）；`office.ts` — LibreOffice/Fontconfig；`spreadsheets.ts` — XLSX preview；`openDefault.ts` — default app commands；`files.ts` resolveExistingFile；`workbenchHost.ts` routes；`index.ts` API+asset routes。
- `src/client/api.ts` — readDocument/openWithDefault。
- `src/client/markdown/math.ts`, `mathRanges.ts`, `engine.ts`；`src/client/markdown/assets.ts`。
- `src/client/ui/panes/markdownLivePreview.ts`（inline decorations/math widget/tooltip/keymap）；`CodeEditor.tsx`；`EditorPane.tsx`（toolbar、style、settings、Configure Compartments）；`DocumentPane.tsx`；`ImagePane.tsx`；`FilesPane.tsx`。
- `src/client/ui/components/PdfViewer.tsx`, `EditorSettingsButton.tsx`, `DefaultAppButton.tsx`, `PaneErrorBoundary.tsx`, `NewWindowDialog.tsx`, `PaneView.tsx`；`src/client/ui/editorTypography.ts`；`src/client/ui/state/workbench.ts`（document reducer、settings reducer）、`windowPresentation.ts`；`styles.css`（末尾 live-preview/math/settings/PDF/spreadsheet 区块）。
- tests：`livePreview.test.ts`、`documents.test.ts`、`markdown.test.ts`、`workbench.test.ts`、`fileKinds.test.ts`、`host.test.ts`；fixtures `tests/fixtures/documents/{sample.pdf,docx,pptx,xlsx,csv}`（真中文/多sheet fixture）。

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

真实验证先读当刻 `~/.dsh/agent-work-studio/workbench-state.json`，备份到 `/tmp`；可用「新建空白工作区」隔离；验证后停插件→写回验证前快照→启用→确认 topbar 已保存且 state hash 一致。临时 fixture 从测试 fixture 复制+生成，验证后删除；**不要**恢复旧 schema5 备份覆盖当前用户状态。

## 未闭环 / 下一步

- 非完整 Obsidian Live Preview：列表标记原文/结构块展开；Mermaid、双链、Callout、footnotes/frontmatter 未做；公式只覆盖 MathJax 常用 TeX，不覆盖全部扩展/跨文档宏。
- IME 组合输入、非空选择跨结构块、长文档/多公式性能、真实 PDF 文本选择/搜索/加密/损坏/大文档、Office 缺字体/大表/图表/样式、Windows/Linux、默认应用真实跨平台启动未验证。`STATUS.md` 有完整边界。
- 建议后续：将 full markdown-it parse 与完整 decoration rebuild 改增量/视口；拆分 MathJax/PDF 大 bundle；给 PDF 文本层、搜索；XLSX 增加合并/列宽；把「未安装 LibreOffice」错误卡片连到明确安装说明。
