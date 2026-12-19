# 状态 — DSH 平铺式工作台

> 更新：2026-12-19。版本 `0.6.0`，DSH Desktop `0.3.0-rc.4`，macOS。只记录实际执行过的验证，不把设计意图写成已实现。

## 结论

`0.6.0` 在 0.5.0 的平铺工作区、窗口级目录和统一新建之上，加入了按文件类型打开不同查看器：

- 图片打开为只读查看窗口，不进入文本缓冲区、不显示保存或 Markdown 模式切换；支持适应窗口、缩放、滚动查看。
- Markdown 有「编辑 / 源码 / 阅读」三种模式。编辑模式保留原始 Markdown 为唯一数据源：光标所在块显示可编辑源码，其他块在原位渲染；点击渲染块进入源码，上下箭头可以跨块。源码模式全文可编辑不渲染；阅读模式全文渲染、只读。
- 模式按编辑器窗口保存，切换模式不修改原文、不清除未保存状态、不自动保存；保存和撤销始终针对原始 Markdown。

## 已完成

- [x] schema 5：新增可选 `markdownViewMode`（edit/source/read）与 `image` app；schema 1/2/3 先迁到 0.5 的绝对路径/目录上下文，再升到 5；schema 4 只提升版本号，原布局/app/文档不变。
- [x] `src/shared/fileKinds.ts`：大小写不敏感的扩展名分流。`.md` / `.markdown` 为 Markdown，`.mdx` 不作 Markdown；PNG/JPEG/GIF/WebP/AVIF/BMP/SVG 为图片并带白名单 MIME，其余走文本编辑器。
- [x] `fs/read-image`：Host 校验普通文件、白名单 MIME 与 32 MB 上限，返回 base64；客户端在只读图片窗口转 Blob URL 显示，清理时 revoke，不使用 `file://`。图片窗口还有 `ResizeObserver` 驱动适配、0.8/1.25 倍缩放、100%、元数据；没有保存/文本缓冲。
- [x] 文件目录单击与新建窗口“打开已有文件”都按类型分流；`openFileSmart` 复用同页图片窗口或在不存在的图片窗口时拆出新窗口，不替换原文本编辑器。文件树为图片显示图片图标。
- [x] `markdown-it` 渲染器：原始 HTML 转义、危险链接协议拒绝、链接新窗口/无 opener、GFM 表格/删除线、任务列表 checkbox（禁用）、fenced code。本地相对/绝对/`~` 图片通过 Host 读取并 hydrate；本地链接交给工作台打开，远程链接不导航 DSH 页面。
- [x] Markdown 工具栏三模式；默认编辑，模式保存在对应 editor app。阅读模式只渲染静态 DOM，没有 `contenteditable`；源码模式不渲染。三种模式共享同一文档缓冲和撤销历史（CodeEditor 不因切到阅读而卸载）。
- [x] 块级实时预览：顶层 Markdown token 的 source map 得到块偏移；活动块保留源码并高亮当前行，非活动块由 CodeMirror block widget 原地替换为共享 `.md-body` 的渲染结果；只移动光标不重新解析全文，只有文档变化才重算块。widget 禁用继承的 CodeMirror `white-space: pre`，避免列表标签间换行被显示成空行。
- [x] 鼠标点击渲染块进入该块源码；`Prec.highest` 的上下箭头 keymap 在块内按视觉行移动、到边界跳相邻块，空白分隔行上的光标也可进入相邻块；多光标与非空选区交回原生 CodeMirror。
- [x] 自动测试与文档/版本：schema 5、0.6.0、10 文件 90 项和本轮真实边界。

## 自动验证

最终执行结果：

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过：Client + Host |
| `npm test` | **10 个测试文件，90/90 通过** |
| `npm run build` | 通过：Host ESM、Client 约 2.1 MB（gzip 约 0.68 MB）、wrapper 成功 |
| `tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.json`、host 同参数 | 通过 |
| `git diff --check` | 通过 |
| `npm pack --dry-run` | 0.6.0 包内容检查通过（仅构建产物与文档，不含测试/夹具） |

新增/更新的自动测试：

- `tests/markdown.test.ts`：标题/表格/任务列表/删除线渲染；原始 `<script>` 被转义、`javascript:` 链接不生成 href、外链 target/rel；本地图片标记、远程图片；顶层块源码切片；活动块命中（空光标、文末、空白分隔行、跨块选择）；相对/父目录/`~/`/绝对路径与外链解析。
- `tests/fileKinds.test.ts`：扩展名大小写、`.mdx`、图片 MIME 白名单与 `.heic`/`.tiff` 拒绝。
- `tests/files.test.ts`：PNG/SVG 的 MIME/base64/大小；Markdown、目录作为图片被拒；32 MB 上限。
- `tests/workbench.test.ts`：image spec 创建与不建文档缓冲、无 editor 时点击图片新开 viewer、复用图片 viewer/聚焦、Markdown 模式按窗口保存和往返、非法模式拒绝、schema 4 → 5 与旧版本迁移。
- `tests/host.test.ts`：`fs/read-image` 经 Host 路由返回图片数据；schema 迁移到 5。
- 原有 `layout/controller/terminals/paths/styles` 测试保留通过。

## 真实 DSH Desktop 验证

方式：本地仓库已链接到 Desktop profile，`npm run build` 后完整停用插件、等待 Host 卸载再启用，并等 Client/Host 装载新 bundle；CUA 读取 AX/截图并操作真实窗口。夹具在 `/tmp/agent-work-studio-editor-fixture`（不修改用户文件）。开始时先备份真实 schema 4 状态；迁移后以当前 schema 5 用户状态快照为恢复基线。

已验证（2026-12-19）：

1. **加载与迁移**：最终构建加载后真实状态从 schema 4 迁到 5 并显示「已保存」；当时主页为 files + terminal，另两个工作区保持。迁移不改变文件根（`~/Documents/demo-vault`）或布局。第一次 reload 后曾显示一次保存 405，切换工作区触发保存后恢复「已保存」；后续完整 reload 均正常。
2. **文件类型打开**：把主页 files 根临时切到 `/tmp/agent-work-studio-editor-fixture`，单击 `notes.md` 后在默认编辑模式打开，没有替换原窗口的目录上下文问题；单击 `standalone.png` 新增只读 image 窗口，不创建文本编辑器。真实 Markdown 中的相对 `cover.png` 通过 data URL 加载并显示；独立图片窗口通过 blob URL 加载 1200×800、97.9 KB PNG。
3. **编辑模式（块级）**：打开时首块标题显示源码、其余块原位渲染。点击已渲染的段落文本后，该段落变为源码（可见 `**`、`*`、反引号），标题和其余块渲染；点击代码围栏后代码块显示原始 ```js 内容、段落又渲染出来。输入 ` LIVE` 后只有活动块变原文、状态显示「未保存更改」；离开该块后新文字出现在渲染段落中。Cmd+Z 撤销后回到「已保存」。进入源码模式后原文包含未保存修改，切到阅读模式后渲染出刚输入的文字且没有文档 `AXTextArea`；切回编辑后仍能撤销。
4. **键盘跨块**：修复后（使用 `Prec.highest` keymap）从标题源码按 Down 一次，标题渲染、下一段落变源码并出现 `**`；按 Up 回到标题源码。此前未加 keymap 时方向键会跳过渲染块直接跳到末尾（已修）。
5. **模式持久化**：切到源码模式并等待保存后，状态文件 schema 5 的该 editor app 为 `markdownViewMode:"source"`；完整禁用/启用插件后 UI 仍是源码模式、状态「已保存」，image 窗口和文档也仍在。测试后恢复快照，不把临时模式留给用户。
6. **图片查看**：独立图片窗口没有保存按钮或模式切换；初始适应显示 28%，点放大变 35%，点 1:1 变 100% 并出现滚动；元数据显示 `1200 × 800`、`97.9 KB`、`PNG`。插件 reload 后图片重新加载，缩放回到适应。
7. **清理**：验证前备份了当前 schema 5 用户快照（主页为 files root `~/Documents/demo-vault` + terminal；另两个工作区保留）。测试后停用插件、恢复该快照、启用并确认 UI 回到原根/原窗口，当刻状态文件 SHA-256 与快照一致。夹具文件未写入任何测试文本（`grep` 无 `LIVE`/`Z![`；修改只在未保存缓冲并已撤销）。随后用户继续使用了工作台并改变了活动工作区和窗口；最终 reload 保留的是用户的最新状态，没有再覆盖为我们的快照。临时目录和备份已清理。

### 没做到或未验证

- **不是完整 Obsidian 行内实时预览**：未做仅隐藏光标旁 `**` 等行内标记的 WYSIWYG；按此前确认的块级降级方案完成，活动块整块显示源码。公式、Mermaid、双链、Callout、frontmatter、返回链接、插件生态均未实现。
- **代码围栏在渲染后不做语法高亮**；只以等宽代码块显示。原始 HTML 被当文字转义而非渲染。
- **输入法组合输入未验证**：真实界面只输入了 ASCII ` LIVE`/`Z` 并撤销；中文输入法与该实现应可配合（编辑的是 CodeMirror 原生文本），但未做 IME 组合态验收。非空选区跨块展开、多个块同时活动的真实交互也未手测，仅纯函数测试。
- **箭头导航只实测标题↔段落**；列表/表格/代码块/引用之间与多个折行未逐一实点。点击块后光标定位到块首，未做鼠标坐标到块内偏移的映射。链接本地打开与命令点击未实际触发（外链/路径解析有单测，渲染外链结构已验证）。图片加载失败提示、超大图片、SVG 安全渲染、损坏图片未在真实 UI 触发。
- **没有逐帧动画/性能验收**；未测大 Markdown 或超大图片，也未测 Windows/Linux/DSH Web/其他版本。未做整机/DSH 冷重启，仅完整插件 reload、迁移与真实 UI。
- 0.5.0 的验证记录（文件根/隐藏、标题菜单、统一新建、终端 cwd、原生页面/Session 等）仍保留在历史提交与 README；本版未重做 0.5.0 全部真实手测。

## 主要风险

1. **Markdown 解析成本**：每次文档变化都会调用 markdown-it 解析整篇；只翻光标不会重解析。5 MB 文本上限下大文档输入可能出现延迟，后续可做防抖/增量块级解析。
2. **块级渲染的边界**：列表/表格/引用作为完整结构块进入源码，不能只改渲染后的单个单元格；结构块边界与折行的箭头行为依赖 CodeMirror 视觉行 API，后续改编辑器主题/换行配置需回归。
3. **本地资源**：图片 data URL/Blob URL 会占内存；Markdown 图片缓存按路径保存到卸载，不监听外部更新。32 MB 限制只限制字节数，不限制解压后的像素数；解码安全依赖 Chromium。AI/HTML 注入面由 `html:false` 与 URL 校验收窄，但不能替代后续独立安全审计。
4. **schema 5 不兼容旧 Host/Client**：仍需要完整停用/启用使 Host 与 Client 一同加载；若只热换 Client 保留旧 Host，会出现保存 405/「状态结构无效」。schema4 旧状态仍可读取迁移；旧版插件不能读 schema5。
5. **DSH 版本耦合与旧风险**：slot/live-main 捕获、SessionProvider、theme token、`uiWorkspace` 等仍按 0.3.0-rc.4 适配；终端 cwd 仍 best-effort。路径权限仍为同用户 OS 权限，不是沙箱。
