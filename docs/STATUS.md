# 状态 — DSH 平铺式工作台

> 更新：2026-12-19。版本 `0.7.0`，DSH Desktop `0.3.0-rc.4`，macOS。只记录实际执行过的验证；设计意图不等于已验证能力。

## 结论

`0.7.0` 把 Markdown 编辑从“整块源码/整块渲染”替换为行内 Live Preview，并加入 MathJax、只读文档窗口、全局编辑器设置和默认应用打开。

- Markdown 编辑时标题/段落保持最终排版，不再整块换成等宽源码；光标进入某个行内语法单元时只展开该单元的标记。表格、代码围栏、显示公式、图片仍是原地结构块。
- LaTeX 使用本地离线 MathJax 3：`$...$` 与 `$$...$$` 就地渲染；编辑公式时上方有独立悬浮预览，随输入更新，错误只显示在预览框中。
- PDF 本地渲染；DOCX/PPTX 由本机 LibreOffice 转 PDF 后只读显示；XLSX 用只读表格，可切换工作表；CSV/TSV 仍直接编辑文本。
- 编辑器工具栏新增全局「设置」，字体、字号、行高、Tab、换行、行号立即生效并跨 reload 保存，不改文档缓冲。
- schema 升到 **6**，旧 schema 1–5 迁移保留布局/文档/窗口级 Markdown 模式，新增只读 `document` app 与 `editorSettings`。

## 已完成

- [x] `fileKinds`：大小写不敏感地把 `.pdf/.docx/.pptx/.xlsx` 分流为 `document`；`.csv/.tsv` 仍是 `text`，`.doc/.ppt/.xls` 未纳入常用格式范围。`openFileSmart` 复用同页只读文档窗口，不触碰文本缓冲；新建弹窗按同一类型分流。
- [x] **行内 Live Preview**：`markdownLivePreview.ts` 用 `@codemirror/lang-markdown` 语法树和自有数学范围扫描，为标题整行加版式 class、为强调/删除线/行内代码/链接加 mark/隐藏标记；只对与当前选区相交的语法单元显示原文。非活动表格/代码围栏/水平线/显示公式用 block widget 原地渲染，进入后回到原文。`white-space: normal` 等 widget 测量约束保留。
- [x] 标题 line class 在光标进入/离开前后都保持；正文字号/行高来自编辑器设置而不是活动态。粗体等仅隐藏标记，文本仍沿用同一字号；行内代码和代码围栏才使用代码字体。
- [x] **数学**：`markdown-it` 有同步 math block/inline rule；渲染统一走 `src/client/markdown/math.ts` 的 MathJax SVG。`html`、`require`、`autoload` 扩展不加载，MathJax SafeHandler 开启，URL 不允许；代码/转义 `$` 不解析为公式。错误不会朝外抛异常，阅读模式保留错误原文，编辑模式不生成错误 widget。
- [x] **公式悬浮预览**：CM `showTooltip` 由 StateField 驱动，`above:true`；只在选区进入 math range 时出现，不进入文档流。编辑时源码仍可改，tooltip 用 ViewUpdate 更新；悬浮框不抢焦点，失活即被 CM 移除。点击已渲染公式把光标落到 TeX 内容首字符。
- [x] **结构块键盘**：`inactiveBlocks` 记录被 widget 替换的行范围；`Prec.highest` 的 ArrowUp/Down 在 `view.moveVertically` 跳过这些范围时改为落到相邻块边界以展开源码；块内折行仍走 CodeMirror 视觉行。多光标/非空选区交回原生。
- [x] **设置**：`src/shared/editorSettings.ts` 定义默认值/范围/校验；schema 6 持久化 `editorSettings`。`EditorSettingsButton` 面板包含正文字体（跟随 DSH/无衬线/衬线）、代码字体、正文字号、行高、Tab 宽度、自动换行、行号、恢复默认。CSS 变量同时驱动 CodeMirror 与 `.md-body`，`EditorPane`、`DocumentPane` 带相同设置；修改不标记 dirty、不写文档；模式仍按窗口保存。
- [x] **只读文档**：新增 `document` app；`DocumentPane` 只读加载，不建 `documents[path]`。PDF.js 5.4 + 内联 worker；页数、懒渲染、像素比画布、取消旧渲染、适应宽度/整页、缩放。PDF/CJK 字体/CMap/WASM 静态资源通过只读的 `/agent-work-studio/assets/pdfjs/...` owner 路由提供。
- [x] **Office**：`WorkbenchDocuments.read('x.docx'|'x.pptx')` 调本机 LibreOffice 无界面转换；每任务独立临时目录与用户配置，不修改原文件，不联网上传，超时/退出码失败有提示；结果按路径 + size + mtime 做最多 4 个内存缓存。`xlsx` 用 `read-excel-file` 在 Host 解析为字符串矩阵（不执行/重算公式），行列上限并标记截断。
- [x] **中文 Office 字体**：实测 Homebrew LibreOffice 26.8.3.1 在新 profile 下不加载系统字体，DOCX 中文变空白；`office.ts` 在 macOS 生成 Fontconfig 并把系统/用户/LibreOffice 字体目录传入转换子进程，中文字形已恢复。
- [x] **默认应用**：`openDefault.ts` 生成 macOS `open`、Windows `explorer.exe`、Linux `xdg-open` 命令，参数数组不经过 shell；`fs/open-external` 先由 Host `realpath/stat` 校验普通文件。编辑器、图片、只读文档视图均有「默认应用」按钮，错误在各自错误条显示。
- [x] Pane 局部 ErrorBoundary，避免单个异常文档导致整个工作台主区域空白；0.7.0 测试中曾借它捕获并修复 PDF 画布与 React 争抢 DOM 的 bug。

## 自动验证

最终结果：

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过：Client + Host |
| `npm test` | **12 个测试文件，111/111 通过** |
| `npm run build` | 通过：Host ESM、Client 约 5.48 MB（gzip 约 1.74 MB）、wrapper 成功 |
| `tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.json` 与 host 同参数 | 通过 |
| `git diff --check` | 通过 |
| `npm pack --dry-run` | 0.7.0 包内容检查通过，仅构建产物/文档/locale/resources，不含测试/夹具 |

新增/更新的自动测试：

- `tests/livePreview.test.ts`：非活动标题保留同一 line class 且只隐藏 `#`；光标进入标题恢复源码；强调标记只在非活动时隐藏；行内/显示公式替换为对应 widget 且 activeMath 带准确 trim 后 TeX；无效公式不产生 widget；表格在选区进入后回源码。
- `tests/markdown.test.ts`：MathJax 行内/块公式 SVG，代码段/围栏/转义 `$` 不识别，无效 TeX 错误标记，危险 `\href`/HTML 类过滤，数学范围偏移/block 判定/排除区间。
- `tests/documents.test.ts`：PDF/XLSX 读取、日期与多 sheet、DOCX/PPTX 用可执行 fake 转换与临时目录清理、缺 LibreOffice 的清晰错误、PDF.js 白名单资源、默认应用命令和注入式启动、拒绝缺失文件。
- `tests/workbench.test.ts`：document 窗口与 CSV 编辑分流、复用文档窗口、设置 reducer 校验/全局作用域/不触文档、schema 5 迁移补默认 settings。
- `tests/fileKinds.test.ts`：新文档扩展名、CSV/TSV 保持 text、大小写。
- `tests/host.test.ts`：`fs/read-document` 路由 PDF/XLSX、`fs/open-external` 路由、state schema 6。
- 既有 markdown/image/files/layout/controller/terminals/paths/styles 测试保留通过。

## 真实 DSH Desktop 验证

方式：对本地仓库运行 `npm run build`，在 DSH Desktop 完整停用插件、等 5 秒、启用并等 5 秒；CUA 读取真实界面 AX/截图并操作真实窗口。验证使用 `/tmp` 临时夹具；源仓库只添加测试夹具，不改用户文件。先备份当时的 schema 6 用户状态，验证后停用插件恢复这份快照并启用，state SHA-256 与快照相同。**临时验证工作区、文档缓冲、设置修改、CSV 编辑与 fixture 已清理，用户原工作台保留。**

已验证（2026-12-19）：

1. **迁移与保存**：真实 schema 5 状态加载后迁到 6、补默认 `editorSettings` 并显示「已保存」。完整停用/启用后偶发一次 405/「保存失败」，切到另一工作区触发保存即恢复；之后 reload 显示已保存。
2. **行内编辑**：`notes.md` 默认以编辑模式显示；标题没有整块等宽源码，只有光标进入标题时 `#` 出现。点击粗体段落只在该语法单元显示 `**粗体文字**` 及该行背景，其他斜体/链接仍渲染；标题在点击前后尺寸一致、正文仍为同一字体度量。点击图片/公式/表格/代码进入源码，离开重新渲染。
3. **公式**：点击行内公式显示 `$a^2 + b^2 = c^2$` 源码，上方出现「公式预览 · 行内公式」悬浮层；点击落点位于 TeX 内容内，输入 `2` 后变为 `$2a^2...$`、预览更新、状态「未保存更改」，Cmd+Z 回到原公式及「已保存」。从该行按 Down 两次可进入显示公式原文 `$$...$$` 并显示「公式预览 · 独立公式」，窗口底下的图片和其他块保持位置不变。
4. **三种模式与设置**：源码可看到完整原始 Markdown（含 `**`、围栏、`$$`）；阅读模式渲染公式/图片且 AX 文档中无 `AXTextArea`。设置面板把字号从 14 调到 19，标题/正文/CSV 文本立即变大，状态仍「已保存」而文档未变 dirty；状态文件写入 `editorSettings.fontSize:19`。完整 reload 后该设置与窗口级阅读模式保留。点「恢复默认」后值回到 14 且按钮禁用；重置后的状态也正常保存。
5. **PDF**：打开 1 页 fixture，白底页、标题/正文画布出现，页数「共 1 页」；点放大从 83% 到 100%，页面重绘可见。
6. **XLSX**：只读网格显示两个 tab（数据/Second）；数据表显示汉字、数字、TRUE/FALSE、日期、含逗号/换行单元格，行列头可见；切到 Second 后网格只显示 `Only second sheet`，没有编辑控件。
7. **DOCX**：本机 LibreOffice 转换后 PDF 查看器显示「Word · 只读预览」「本机转换为 PDF」「PDF 第 1 页」，中文标题、中文段落与两列表格可见；加载 6–8 秒期间有等待态。修复 Fontconfig 后确认中文不再空白。
8. **PPTX**：转换后显示「共 2 页」；第 1 页标题/两条正文和第 2 页标题均为中文且可见，无保存/编辑控件。
9. **CSV**：`sample.csv` 在可编辑文本编辑器打开，Markdown 模式控件不显示；用 Cmd+A/键入替换内容、出现「未保存更改」、Cmd+S 后显示「已保存」，磁盘文件实际变为含 `banana,4.5,editable CSV EDITED` 的内容。
10. **默认应用按钮**：编辑器、图片和只读文档工具栏真实出现「默认应用」按钮。启动命令、无 shell 参数、宿主路由和缺失文件拒绝由注入式单元测试验证；未在真实 UI 点击，避免打开用户的 WPS/Office 等外部应用。

### 没做到或未验证

- **不是 Obsidian 完整复刻**：只做了常用行内 Markdown 语法；列表标记仍是原文 `-`，表格/代码围栏/显示公式/图片是进入后展开的结构块。Mermaid、双链、Callout、footnotes/frontmatter、嵌入编辑、Obsidian 插件均未支持。
- **数学范围**：MathJax 常用 TeX/AMS 可用；未覆盖全部 MathJax/Obsidian 扩展，不支持跨文档宏。`$$` 的少数跨段/引用内边界未穷举；真实 UI 只测行内、独立公式、输入/撤销/上浮预览，未测 IME 数学输入、极长多行公式的滚动/遮挡。
- **IME 未真实验证**：本轮只输入 ASCII `2` 并撤销；没有中文输入法组合态、触摸手势、真实跨行选择；撤销栈只在当前文档/模式内，切文件后由编辑器重挂载重置。
- **PDF**：本轮只有画布显示/缩放；没有 PDF 文字选择、搜索、目录/缩略图、表单、批注、受密码 PDF 的输入。未测试损坏/大文件、批量 100+ 页、打印。
- **Office**：真实转换只验证本机 LibreOffice 26.8.3.1 + 两个小程序；XLSX 只读网格无样式/合并单元格/图表/超链接、只看缓存的普通值；不读 `.xls/.doc/.ppt` 旧格式，也不执行/重算公式。无 LibreOffice 的路径通过 fake/错误路径测试了提示；未真实验证用户先无 LO 点开再安装 LO 的恢复流程（重新读取即可）。
- **外观/性能**：未做像素截图 diff 或 CPU/内存定量；每次 docChanged 仍全文解析 Markdown、重建 decorations；MathJax 结果有 500 项缓存。大文档、多公式、长表格/超宽 XLSX 的延迟未测。
- **平台**：只在 macOS DSH Desktop 0.3.0-rc.4 验证；未测 Windows/Linux、DSH Web 或其它 DSH 版本。默认应用在 Windows/Linux 仅单测命令字符串，无真实平台实测。
- 0.5.0/0.6.0 的全部真实手测未在本版重做；历史记录仍在 git 和对应版本 README。

## 主要风险

1. **Markdown 全量解析**：每次输入仍然 parser.parse + mark range + decorations；数学渲染缓存按源文本。大文档可后续改为视口/语法树增量，不应在未测量前承诺流畅。
2. **Office 转换外部依赖**：DOCX/PPTX 需要本机 LibreOffice，格式保真由它决定；其版本、字体、许可与性能不受本插件控制。临时转换和 PDF 资源总成本高，内存缓存上限 4 个；没有自动文件 watcher，需重新点文件/重试。
3. **文档视图安全**：PDF.js/MathJax 解析不可信本地内容；依赖已选版本的漏洞响应与 worker/隔离。已禁止 MathJax 外部加载及 URL，PDF 资源路由只读白名单 owner-only；仍不是独立安全审计或 OS 沙箱。
4. **保存协调**：Host/Client 必须一同 reload；DSH 可能保留旧 Host 导致短暂 405，切换工作区刷新保存；新 schema 不兼容旧版客户端。编辑器设置非法值会拒绝保存状态，因此不要在状态迁移中跳过校验。
5. **大包体**：MathJax AllPackages（排除 require/autoload/html）+ PDF.js worker 内联让 Client 约 5.48 MB；gzip 1.74 MB。后续可按需拆包但当前单 bundle/DSH 插件约束下优先可用。
