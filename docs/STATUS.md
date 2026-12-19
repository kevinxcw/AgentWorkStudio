# 状态 — DSH 平铺式工作台

> 更新：2026-12-19。版本 `0.9.0`，DSH Desktop `0.3.0-rc.4`，macOS。只记录实际执行过的验证；设计意图不等于已验证能力。

## 结论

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
  - 点击 示例工作区 A 会话里“已写入 示例文档.md…”的文件链接：在来源会话窗口下方分屏打开真实 Markdown 编辑器，可看到保存状态与正文，整页 reload 后窗口和文档仍恢复；不再出现 `sidebarRight: no session surface is mounted`。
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
