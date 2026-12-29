# Agent Work Studio

DeepSeek Harness 的用户级平铺式工作台插件。它不是独立的 Electron 应用，也不提供第二套 DSH 客户端：**DSH 的侧栏、会话、插件、技能、模型和工具审批全部保留**。在工作台模式下，插件接管 DSH 右侧主区域，把真实 Session、插件页面和本地文件/编辑/终端窗口组织进多个可切换的工作区。

> 当前版本：`0.25.2`，DSH Desktop `0.4.0-rc.1`。方向见 [PROJECT_GOAL.md](docs/PROJECT_GOAL.md)，实现见 [ARCHITECTURE.md](docs/ARCHITECTURE.md)，实测记录与边界见 [STATUS.md](docs/STATUS.md)，维护者请看 [HANDOFF.md](docs/HANDOFF.md)。

## 使用

1. 执行 `npm install && npm run build`。`out/` 是构建产物。
2. 在 DSH Desktop 的**插件 → 添加插件 → 本地目录**中选择这个仓库，启用 **Agent Work Studio**。也可由 DSH `plugin_manager` 安装本地目录。
3. DSH 左侧栏底部、设置上方有**「工作台模式」开关**。DSH 原生左侧栏保持原样。
4. 打开开关：右侧主内容区域完全由工作台接管。
5. 关闭开关：回到 DSH 原生主区域；再次打开时保留工作区、窗口布局和未保存缓冲。

### 工作区与窗口

- **工作区**是顶部标签；一个工作区可以在同一屏幕上平铺多个**窗口**（Session、插件页、文件目录、编辑器、终端）。0.23.0 起，收起窗口立即卸载正文；离开主界面的工作区默认空闲 5 分钟后休眠并卸载窗格正文，切回时重新挂载，编辑器撤销栈、文档缓冲和终端后台进程保留。
- **稳定归属编号**：每个工作区创建时仍获得永不复用的内部编号，但 0.23.0 起界面不再显示 `#N`；编号与可改名称分开，删除工作区不重排、不回收，重启后保持。窗口归属取它当前所在布局的编号，拖动窗口即更新归属；编号不关联目录或 DSH 原生 Workspace。
- **顶部标签**可单击切换、按住拖动重排、双击原地重命名；右键标签提供「新建工作区 / 重命名 / 关闭」三个操作。至少保留一个工作区。「新工作区」创建一个真正的空白工作区并把它设为当前；之后在左侧点击 Session/插件，第一个窗口会占满它，也可以使用顶部「新建窗口」或把别处的窗口拖进来。
- **默认点击 Session 不再新建工作区**：如果同一 Session 已打开，只切回它所在的工作区，不重复创建。否则把它作为一个新窗口放入**当前工作区**，按几何评分选择一个现有窗口的一侧并压缩它。之后分隔线可拖动调整比例。
- **插件等原页面同样处理**：现有 `main` 页（如「插件」「分屏视图」等）第一次点击会平铺进当前工作区；重复点击只聚焦已有工作区，不再新增重复窗口。generic main bridge 仍在。
- **显式新工作区**：每个窗口标题栏右侧有「移到新工作区」按钮（方框外箭头图标）；它把该窗口从原工作区取出并创建只含此窗口的新工作区。顶部也可先点「新工作区」再点击 Session/插件。
- **跨工作区拖动**：拖动窗口标题栏左侧的把手。拖到另一个工作区标签上停留约 0.34 秒会切换过去；把指针移到目标窗口上，会显示目标将被压到哪一半的预览。右侧、左侧、上方、下方都支持：
  - 落点在目标窗口**右半区** → 目标窗口缩小占左半，被拖窗口填右半；
  - 左半、上半、下半对称处理；
  - 落在空白工作区任意位置 → 被拖窗口占满整个工作区；
  - 也可在同一工作区内拖到另一个窗口的一侧重新排列。
- 拖动层显示跟随指针的窗口题名浮签与四向预览；拖动中按 `Esc` 或取消指针会放弃移动，不改变布局。松开后目标窗口自身及其内容仍在，只是让出一半位置；源工作区少一个窗口，空了就保留为空白工作区。
- **0.8.0 窗口视图状态持久化**：文件树展开路径/滚动、编辑器选区与滚动、Markdown 阅读滚动、PDF/Office 缩放与滚动、XLSX 活动工作表与滚动、图片缩放与滚动都存入按 `paneId` 的 `paneUi`（schema 7）。拖动或 DSH 重挂载窗口后这些视图状态保留；目录列表/PDF 字节/终端输出等再生数据不落盘，目录列表保留在内存缓存中，后台重新读取。0.23.0 起，同一次 DSH 运行内受管理的折叠/空闲卸载会保留 CodeMirror 完整撤销/重做栈；退出 DSH 进程后仍只恢复持久化内容和选区。

### 0.25.2：通用内嵌终端、正确尺寸拟合与终端配置配色

- **移除 Ghostty 绑定**：本地终端和 DSH 持久终端都改用 `@xterm/xterm` + `@xterm/addon-fit` 渲染，删除 `ghostty-web` 依赖、WASM 资源和「Ghostty 终端」名称。终端仍是工作台内嵌窗格，继续支持平铺、折叠/空闲保活、输入输出、重启与 Host PTY 生命周期；不需要安装 Ghostty，也不启动外部终端窗口。
- **尺寸拟合**：xterm 直接测量窗格实际可用宽高和字体单元，用 `FitAddon`/`proposeDimensions` 计算并同步终端与 PTY 的 `cols × rows`；DSH 持久终端仍以 DSH 返回的 `maxCols/maxRows` 封顶。本地终端以宿主的实际像素宽高设置 xterm 容器框并观察宿主尺寸，避免 flex 百分比高度让初次拟合失败、停在默认 `80×24`；字号、字体或窗格变化后重新拟合，供 yazi 等全屏 TUI 正常铺满。
- **终端配置配色**：Host 新增 `terminal/theme`，尽力读取本机 Ghostty 配置生效的主题预设、`background/foreground/cursor/selection` 与 ANSI 16 色（支持 `config-file` 引入与 light/dark 主题选择）；本地与 DSH 持久终端都优先使用这些颜色，未找到配置或其他终端回退到 DSH token 配色。程序通过 OSC 4/10–12 设置的临时颜色继续保留并在重置时恢复终端默认。
- **验证**：自动测试 **35 文件、339/339 通过**；typecheck、Client+Host strict、build、审计（0）与 pack 通过。真实 DSH Desktop `0.4.0-rc.1` 的验证和边界见 [STATUS.md](docs/STATUS.md) 0.25.2。**schema 仍为 12**，无新增持久字段或迁移。

### 0.24.0：兼容 DSH 0.4 的工作区环境与身份

- **运行要求**：`engines.dsh` 更新为 `^0.4.0-rc.1`，当前在 DSH Desktop `0.4.0-rc.1` 实测载入；**schema 仍为 12**，没有新增持久字段或数据迁移。
- **按 Workspace 身份而不是目录选择项目**：DSH 0.4 的工作区拥有环境，多个 Workspace 可以共享同一主目录。新建 Session 的项目列表不再按路径去重，列表键、选中态和滚动定位都改用 `workspaceId`；点击某一行后保留其身份，手动编辑或浏览目录后清除该选中身份。
- **新建 Session 的归属更准确**：`createNativeSession(directory, workspaceId?)` 在已有项目被明确选择时直接 `connectWorkspace(workspaceId)`，不再用目录重新解析可能歧义的 Workspace；手输或浏览的新目录仍经 `workspaces.create({ path })` 注册/复用后再连接。实际提交后的回载和行为未在本轮 0.4 实机重新逐项验证，回归由自动测试覆盖。
- **DSH 0.4 接口核对**：工作区存储 v3、客户端 `WorkspaceView.path`、`connectWorkspace/openWorkspace/openSession`、主区域 keyed slot、`SessionProvider`/嵌入式 `conversation.content`、Session 列表 `cwd`、状态 hook 与终端 roster 字段均保留；未改用已移除的 `renameWorkspace`、会话目录 endpoint 或 Workspace Files 旧签名。`clearMain` 仍是 DSH 内部方法，仅保留能力检测。
- **验证**：自动测试 **34 文件、334/334 通过**（新增“同目录多 Workspace”选择和显式 `workspaceId` 复用回归）。`typecheck`、Client+Host strict、build、`git diff --check`、audit（0）与 pack 通过。真实 DSH `0.4.0-rc.1` 中载入构建、现有 Session 窗格、DSH 持久终端窗格、顶栏设置中心、新建窗口和新建 Session 项目列表均正常；随后恢复原工作台状态，见 [STATUS.md](docs/STATUS.md) 0.24.0。

### 0.23.0：折叠/空闲休眠、统一设置与可录制快捷键

- **自适应统一优先填空白**：所有自动决定位置的创建路径（新建窗口的「自适应」、侧栏/后台自动打开的 Session/插件/DSH 终端/本地窗口）先收集折叠标题栏留下的实际可见空白矩形，按面积从大到小、同面积从上到下/从左到右填入；无空白才走原几何评分。手动上下左右、拖放落点和空工作区逻辑不变；后台自动打开填空白也不抢焦点。
- **折叠/空闲卸载的是前端**：收起窗口立即卸载正文（只留 36px 标题栏）；非活动工作区在设置阈值（默认 5 分钟，可关闭）后同理休眠，标签提示「已休眠」。编辑器在内存保留完整 CodeMirror `EditorState`（含撤销/重做和选区），恢复后继续撤销；未保存文档缓冲不变。本地终端的 Host PTY 和前端内嵌终端引擎都保留：折叠期间继续接收输出，展开时直接接回原屏幕/历史，不重放 ANSI、不重启 shell；DSH Session 与 Agent 后台继续运行。浏览器窗口按此前确认的边界卸载后从最后保存地址重载；DSH 原生窗口内部临时 UI 状态以 DSH 自身为准。
- **顶栏「设置」中心**：新增工作台、控制台（终端字号/字体/光标闪烁/回滚缓冲）、编辑器、文件窗口和快捷键分区；编辑器设置与工具栏旧「设置」按钮共用一个状态字段。文件窗口的「新文件窗口默认显示隐藏文件」仅作用于新窗口，不覆盖现有窗口。设置随状态保存，schema 12。
- **可配置快捷键**：macOS 默认 `⌘1…9` 按当前显示顺序切工作区、`⌥↑↓←→` 同工作区按可见几何移动焦点、`⌥⌘←/→` 切相邻工作区；Windows/Linux 默认 `Ctrl+1…9`、`Alt+方向`、`Ctrl+Alt+←/→`。`+` 同全屏按钮切换焦点窗口全屏，`-` 收起焦点窗口。设置内可录制新组合、单条启用/禁用、恢复单条或全部默认，并检测启用动作间冲突；在文字输入、编辑器、终端、会话输入框等内容内不抢键。
- **验证**：自动测试最终见 [STATUS.md](docs/STATUS.md) 0.23.0；真实 DSH `0.3.0-rc.5` 验证了迁移与设置保存、控制台选项、录制冲突、拖拽重排与数字快捷键顺序、全屏/收起/焦点/跨工作区快捷键、编辑器未保存内容与撤销跨折叠卸载保留、终端输出在折叠期间持续累计且唤醒可继续输入，以及空闲 30 秒后标签休眠。测试临时工作区、文件、后台进程和设置已清理，原 4 个工作区/8 个窗口恢复。

### 0.22.1：修复侧栏「新建会话」看似无反应

- **根因**：工作台镜像 DSH `mainView` 的同步由 Session 列表发布也触发了。DSH `0.3.0-rc.5` 的侧栏「新建会话」先异步在 Host 创建/复用空白会话，再把它设为 `mainView` 并显示原生 Conversation；列表发布触发的镜像微任务在新会话被原生桥捕获前，就把旧聚焦窗口又选回 `mainView` 并切回工作台。结果是空白 Session 已落盘，却没有对应工作台窗口，界面看起来仍停在原窗口。`layout.selectPanel` 还会中止待处理导航，加重了竞态。
- **修复**：Session 列表订阅只记住最近原生选择并刷新引用，不再触发焦点镜像。镜像只在工作台提交或启动恢复时请求，原生侧栏的新会话由既有 Conversation 桥接收并打开成工作台窗口；不修改 DSH 存储、侧栏组件或新会话协议。**schema 仍 11**。
- **验证**：`tests/controller.test.ts` 新增原生异步新会话回归（先发布 `mainView`，确认旧窗口不会抢回，再由桥打开新窗口并聚焦/保留引用）。真实 macOS DSH Desktop `0.3.0-rc.5` 中点击「新建会话」成功出现新的空白 Session 窗口，右侧运行中的会话未被打断；关闭验证窗口后工作台持久状态与点击前备份逐字段相同。详见 [STATUS.md](docs/STATUS.md) 0.22.1。

### 0.22.0：文件目录里的完整文件管理

- **新建与命名**：文件目录工具栏和右键菜单可新建文件、文件夹（新建文件为空文件），在目标目录内就地输入名称；选择文件夹时在其中新建，选择文件时在同级目录新建。重命名和新建都保留输入位置，重名不会覆盖。
- **移动与整理**：支持把文件或整个文件夹拖到另一个文件夹或根区域；右键「移动到…」用目录选择器导航目标；剪切/粘贴或拖动都会让源消失、目标出现，并更新仍打开的编辑器/HTML 预览路径。剪切项变淡，复制可在同目录连续粘贴得到副本，跨目录复制重名时先提示再生成新的平台风格名称。右键菜单/快捷键还提供新建、重命名（F2）、复制、剪切、粘贴和删除。
- **重名与安全**：重命名、复制或移动遇到同名先提示；取消返回编辑或保持原样，确认才按当前系统命名习惯（macOS 实测 Finder 风格 `preview 副本.html`，Windows/Linux 有各自规则）生成不冲突名称，绝不静默替换已有项目。冲突由 Host 串行处理；同目录复制即时生成副本；移动文件夹禁止进入自身或子目录；符号链接作为链接复制而非跟随。
- **删除与打开内容**：删除经确认后移到系统废纸篓（macOS `~/.Trash`、Linux `gio trash`、Windows 回收站），失败不退回永久删除。移动/改名保留未保存缓冲与编辑位置，保存只写新路径；删除会明确提示关闭正在查看该项目的窗口，之后不会再向旧路径写入。
- **验证**：自动 **28 文件、283/283 通过**，typecheck、Client+Host strict、build、`git diff --check`、audit（0）与 pack 通过。真实 DSH Desktop `0.3.0-rc.4` 构建中通过 UI 实际验证内联新建/同名错误、重命名冲突取消/确认、复制/剪切/粘贴、递归复制文件夹、拖动文件/目录/根落点、「移动到…」对话框、删除到废纸篓、脏文件改名后保存只写新路径。随后自动审查补齐了防复制到自身/后代、变更不跟随 symlink、目标占位防覆盖、拒绝旧路径陈旧保存、硬链接冲突、剪贴板路径同步及弹窗快捷键隔离，并新增 9 项测试；最终构建重新载入正常，未重做整轮真实 UI。临时工作区和测试文件已清理；实测只在 macOS，Windows/Linux 的命名与回收站、跨卷和未列出的边界未实机验证，详见 [STATUS.md](docs/STATUS.md) 0.22.0。

### 0.21.0：窗口全屏展开与收回动画

- **进入全屏**：点击标题、工具栏全屏按钮或右键菜单后，窗口从当前分屏的位置和尺寸连续扩展到覆盖整个工作台（约 300ms）；收回约 240ms，连续缩回原分屏位置与大小。只对稳定窗格外框做 Web Animations 尺寸/位置补间，不重建窗口、不克隆画面、不对整个页面做缩放拉伸；会话、浏览器 WebView、终端和未保存内容随同一宿主移动并保留现场。
- **收回与打断**：退出全屏、工具栏切换或 `Esc` 都走同一收回动画。动画中再次切换时，先读取外框当前视觉矩形，再从那里反向，不跳回起点；动画期间移动指针不启动窗口拖动，但单击标题/按钮仍可切换。关闭窗口、切换布局/工作区或卸载时取消动画并清理临时标记，不留下遮挡或幽灵窗口。
- **其他窗口与无障碍**：进入过程中，原本被全屏遮挡的同工作区窗口继续绘制，直到被扩展的窗口自然覆盖；收回时它们随着窗口缩小重新露出。动画期间仅移动窗口可交互，其他窗口暂不接收指针事件；结束后恢复一般规则。尊重 `prefers-reduced-motion: reduce`（不播放几何补间）。全屏仍是临时运行时状态，schema 仍 11，无新增持久字段或 Host 改动。
- **验证**：新增 `tests/paneMotion.test.ts` 3 项及 `tests/paneHosts.test.ts` 3 项运动用例（进入、收回、正反方向打断、无驱动/关闭清理、真实浏览器驱动时序与取消）。总计 **26 文件、246/246 通过**，typecheck、Client+Host strict、build、`git diff --check`、audit（0）与 pack 通过。真实 DSH Desktop `0.3.0-rc.4` 最终构建中，实际捕捉到 Session 与浏览器 HTML 预览在进入/收回过程中的中间宽度画面：底层预览保持渲染，移动窗口内容正常重排；过程中按 `Esc` 后回到原左右分屏，浏览器仍显示原 `v1` 图表页，未重建窗口或改动文档。未测帧率数值与 Windows/Linux/DSH Web；详见 [STATUS.md](docs/STATUS.md)。

### 0.20.0：新建 Session 可选择全部侧边栏项目目录

- **入口与范围**：在「新建窗口 → Session → 新建 Session」的「工作目录」下方新增「从侧边栏项目选择」单选列表。列表直接读取 DSH 侧边栏已有的 Workspace（`useWorkspaces.items`），按侧边栏顺序显示全部已有项目及其真实目录，包括暂无可见 Session 的项目；不会把现有 Session 分组或最近访问目录当作项目清单，也不由插件另存一份项目库。
- **选择只填目录**：点击某个项目只把该目录写入原有「工作目录」输入框并高亮「已选择」，不会立即创建窗口或 Session；仍需点击「创建窗口」。可编辑的路径输入框与系统「选择」按钮全部保留，可输入列表外的任意合法目录；手动编辑或系统选择命中列表时同样高亮，必要时自动滚动到该项目，否则没有高亮。后续提交、目录校验、自动注册 DSH Workspace 与 `createNativeSession` 流程不变。
- **验证**：新增 `tests/projectDirectoryChoices.test.ts` 3 项及弹窗契约检查；自动测试 **25 文件、239/239 通过**，typecheck、Client+Host strict、build、`git diff --check`、audit（0）与 pack 通过。真实 DSH Desktop `0.3.0-rc.4` 重载最终构建后，新建 Session 列表按顺序显示当前侧边栏的 8 个项目（含无可见 Session 项目的 `demo-plugin`）；选中项目会填入工作目录并显示「已选择」，手动匹配项目时滚动高亮，输入任意列表外路径仍保留且无高亮。验证后取消弹窗，未创建临时 Session、窗口或工作区。详见 [STATUS.md](docs/STATUS.md)。

### 0.19.0：稳定工作区编号与窗口来源归属

- **永不重用的工作区编号（schema 11）**：`WorkPage.workspaceNo` 与 `WorkbenchState.nextWorkspaceNo` 随状态持久化；新工作区取下一个单调值，删除后不复用、不重排，名称仍可单独修改。顶部标签显示固定编号徽标与名称，弹窗、菜单与拖动提示的完整标签也带编号。旧 schema 1–10 合法状态迁移时按原页序编号并保留原名称、布局、窗口、文档，不会移动窗口。
- **归属来自窗口当前所在的工作区**：Agent 在后台为某个 Session 创建持久终端时，不再落到正在浏览的活动工作区，而是跨全部工作区找该 Session 的窗口，在它所在编号内靠它右侧创建；没有 Session 窗口时回退到同 Session 的终端窗口。用户移动 Session 后后续自动终端跟随新编号，已被用户移到别处的旧终端保持原位。已有 `(sessionId, terminalId)` 去重优先；重复后台通知不切页、不抢焦点；后台自动创建保留当前浏览页、焦点与全屏状态。
- **明确来源新建**：统一新建弹窗锁定打开时的目标工作区，创建时即使活动页改变也不改落点；原生页面首次捕获同样记住目标；浏览器弹出窗口回到来源浏览器所在编号。按 Session 打开文件、子智能体与侧栏资源时先解析其当前所属工作区并捕获锚点，文件关闭确认、失焦或异步等待不会把窗口改投到另一个工作区；无效目标明确失效，不回退活动页。
- **验证**：自动测试 **24 文件、235/235 通过**，覆盖编号单调/保留/非法值拒绝、schema 7–10 无编号旧状态迁移、后台自动终端不抢焦点、Session 移动跟随、旧终端保持、关闭 Session 后由终端窗口兜底、重启后归属还原、弹窗钉住来源、placement 反查页面及 DSH 官方/桥接后台通知去重。真实 DSH Desktop 0.3.0-rc.4 重载最终构建后，原 schema 10 状态（4 工作区、8 apps、1 document）迁移为 schema 11，编号 `#1–#4` 正常显示，`nextWorkspaceNo=5`，活动工作区恢复为原 `#4`，除 schema 与编号/计数器外与备份逐字段相同；未生成临时工作区/窗口。真实 Agent 发起终端的 roster 事件未在本轮人工诱发，由桥接/控制器/reducer 自动测试覆盖。

### 0.18.1：修复窗口拖放失效

- **现象与根因**：拖动时指针浮签还会出现，但拖到其他窗口上不再出现四向贴靠预览，松手也不会移动——看起来像窗口拖动功能消失。0.18.0 把真实窗口移入独立的 `.pane-layer` 宿主后，旧命中检测仍要求“窗口元素必须位于 `.page-surface` 工作区元素内”；portaled 窗口不在该子树中，因此目标始终被判定为无效。
- **修复**：新增 `src/client/ui/dropTarget.ts`，拖放命中按 `paneId` 在工作台状态中的逻辑归属解析；普通窗口目标与收起窗口的空白尾区不再依赖 DOM 祖先关系，分栏尾区和空工作区仍按其页面元素命中。工作区标签停留切换、自身忽略、四向分区、预览和 reducer 提交不变；不增加持久字段。
- **验证**：自动测试 **23 文件、222/222 通过**。真实 DSH Desktop 中在临时工作区新建两个文件窗口，用物理指针把右侧窗口拖到左侧窗口下半区：松手前显示「放入下半区」预览，松手后布局实际变为上方目标窗口与下方全宽移动窗口；随后关闭临时工作区和两个临时窗口，恢复原活动工作区。持久状态核对为 **4 工作区、12 apps、2 documents、schema 10**。详见 [STATUS.md](docs/STATUS.md)。

### 0.18.0：窗口移动/调整不重置浏览位置

- **窗口身份不再跟随布局树位置重建**：布局叶子现在只是记录几何的空锚点；每个窗口的 React 子树常驻在按 `paneId` 分配的稳定宿主机中，由工作台独立窗格层统一承载。拖动窗口重新排列、移入另一个工作区、拖动分隔线调整宽度/高度、收起/展开、全屏/退出全屏，以及切换工作区时，只更新宿主机的坐标和尺寸（或暂时隐藏并设为 `inert`），**不会移动、卸载或重建包含 WebView 的 DOM 子树**。
- **浏览位置和页面内状态保持**：同一已打开网页在窗口移动、调整大小、收起或切换工作区后仍保留原文档、滚动位置、表单/JS/SPA 状态及后退前进历史。只有真正关闭再打开窗口、退出工作台模式/卸载插件，或刷新/重启 DSH 时才会重新创建 guest 并从保存的地址从头加载。
- **验证与边界**：自动测试 **22 文件、216/216 通过**；真实 DSH Desktop 中用一个带递增加载编号、交互标记和实时 `scrollY` 的本机 HTTP 页面验证：首次加载 `#1`，整页重载后 `#2` 从顶部开始；滚到 `2803` 后，分隔线比例 50→56、收起/展开、全屏/退出、移入新工作区、切走再切回，始终是本次 `#2` 文档和同一个 `2803` 偏移，没有重载。未运行物理指针把窗口从一个格拖到另一半（当时桌面有其他输入）；跨工作区移动按钮、调整分隔线、收起/展开和全屏/退出已验证同一套重排路径。状态 schema 仍 **10**，没有新增字段或迁移；详见 [STATUS.md](docs/STATUS.md)。

### 0.17.0：Session 焦点同步与工作区状态提示

- **聚焦工作台 Session 与 DSH 原生状态同步**：在工作台活动工作区里，真实可见、未收起且被聚焦的 Session 窗口会通过 `uiWorkspace.openSession` 成为 DSH 的 `mainView`；从它切到编辑器、文件、终端、浏览器、其他工作区，或把该窗口收起时，会释放隐藏的 `mainView`，让 DSH 停止已读确认。再次聚焦 Session 继续同步；切换子代理会话保留精确的父/模式路由。侧边栏的转圈、待交互和完成未读仍由 DSH 自己的状态表与宿主阅读记录驱动，工作台不轮询、不维护第二份未读状态，也不调用 `mark()` 冒充已读。退出工作台模式或卸载插件时，会恢复原生 DSH 的真实 Session 选择。
- **工作区标题的聚合提示**：每个工作台工作区标题只统计该工作区已打开的 Session 窗口（编辑器、文件、终端、浏览器、`dsh-terminal` 标签和不在此工作区的 Session 不计入），直接读取 DSH 根级 `useSessionStatus` 与 `useSessions`。显示一个最高优先级状态：待批准／待确认计划／待回答 → `warning` 点（`--dsw-alias-state-warn-primary`，琥珀色系）；有会话或子代理运行中 → 与 DSH `StateDot` 同几何和动画的转圈（`--dsw-alias-label-tertiary`）；未读完成失败 → `error` 红点（`--dsw-alias-state-error-primary`）；未读成功完成 → `done` 绿点（`--dsw-alias-state-success-primary`）；都没有则不显示。提示带可访问标签和数量，是瞬时派生值，不写入 schema、文档或持久状态；焦点查看中的完成仍按 DSH 原规则确认，宿主重载会按 DSH 自身限制清空内存未读记录。
- **验证与边界**：自动测试 **21 文件、211/211 通过**，覆盖每工作区归属、重复 Session 去重、优先级、失败红点、子代理运行、焦点→主视图/失焦释放/收起/切工作区/退出恢复，以及真实构建验收。真实 DSH Desktop `0.3.0-rc.4` 重新载入后看到工作台标题与原生侧栏同源：示例工作区 A 的未读成功点、活动调研工作区的运行中转圈、空闲工作区无标记；点击运行中的 Session 窗格后界面与状态正常。未在真实 UI 人为制造一次新的完成事件来逐帧观察自动确认，该时序由 DSH 原生阅读机制与控制器自动测试覆盖。`clearMain` 是当前 DSH 的内部方法（已做能力检测），升级 DSH 后必须复验；详见 [STATUS.md](docs/STATUS.md)。

### 0.16.0：本地 HTML 预览与默认浏览器交接

- **默认在浏览器窗格里看渲染结果**：在文件目录单击 `.html/.htm` 文件，或在 Markdown/行内预览/Session 的文件链接、新建窗口的文件选择中打开本地 HTML，默认新建或聚焦 `HTML 预览 · 文件名` 窗口（`browser` app 带 `htmlPath`，不进入文本缓冲区）。已有同文件预览会恢复并刷新；不同 HTML 文件可有各自预览窗口。相对图片、样式、脚本、目录 `index.html`、普通脚本交互和同标签链接按网页运行；需要改源码时，在预览工具栏点「编辑源码」，或在文件目录右键选「编辑源码」（编辑器按钮不显示 HTML 的「默认应用」）。
- **只读本机预览服务**：Host 按需启动只绑定 `127.0.0.1` 随机端口的静态服务；URL 含每个 Host 实例的随机 capability 和每目录随机 root id，只接受 GET/HEAD，范围限 HTML 所在目录（含子目录）的非隐藏普通文件，拒绝 `..`、隐藏路径、符号链接逃出根、目录列表和超过 64 MB 的文件；响应 `no-store`、`nosniff`、`no-referrer`，支持字节范围。预览仍由 DSH Desktop 的隔离 `<webview>` guest 加载，只是来源换成本机随机端口；不写工作台 state 或额外文件，只在内存保存运行时映射。页面脚本和网络行为与普通浏览器相同，并可读取该 HTML 所在目录内的非隐藏文件；只预览愿意运行的 HTML。服务不做服务端执行/POST，不支持依赖站点根绝对路径 `/assets` 的页面，也不自动热更新；工具栏刷新重新读取磁盘上已保存的文件。
- **保存并预览**：HTML 源码有未保存修改时，编辑器按钮显示「保存并预览」；点击先保存当前缓冲区，保存失败则阻止预览并显示错误，成功后再刷新已有预览或新开预览。已保存时按钮为「浏览器预览」。从文件目录、Markdown/Session 本地链接或新建窗口进入预览前，也会通过 `WorkbenchController.flushDirtyDocument` 写盘同一路径的 dirty 缓冲区。
- **链接与默认浏览器**：预览窗有后退、前进、刷新；同标签相对链接在当前预览内导航，`target=_blank` 先在工作台打开新的 HTML 预览（本机 HTML 经 Host 映射回真实路径；外部 HTTP(S) 打开普通浏览器窗口；其他本机文件不自动启动外部应用）。普通浏览器窗与 HTML 预览窗工具栏都有「用默认浏览器打开」：预览窗把当前预览地址映射回对应磁盘 HTML（若已导航到外部网页则交该 URL），普通浏览器窗把校验后的 HTTP(S) URL 交给系统默认浏览器；旧专属「在 Edge 打开」UI 已移除。Host 仍保留 Edge target 的兼容路由/命令，不读取任何浏览器 profile、Cookie 或密码。
- **状态与边界**：schema 升至 **10**，`browser` app 可带与 `browserUrl` 互斥的 `htmlPath`（加 `directory`）；schema 1–9 的合法旧状态迁移保留布局、窗口、文档与设置。预览 URL、guest、页面脚本状态和刷新信号不落盘；本地 HTML 预览不记录浏览历史/密码库，也不创建 `documents`。外部浏览器按钮仍只交接地址/本机文件；真实 UI 未点击真正启动外部浏览器，但 Host 校验、文件映射和启动命令有自动测试。
- **验证**：自动测试 **19 文件、200/200 通过**；typecheck、Client+Host strict、build、diff、audit(0) 通过。真实 DSH Desktop `0.3.0-rc.4` 中，在临时空工作区以临时 fixture 验证：单击 `index.html` 默认得到工作台预览，相对 CSS/SVG/JS 生效，计数按钮 0→1，同标签 About、刷新当前页与后退正常，`target=_blank` 打开第二个预览；预览工具栏「编辑源码」分屏打开源码，修改标题产生未保存状态且按钮变为「保存并预览」，点击后预览立即显示新标题；文件右键菜单有「浏览器预览/编辑源码」。临时窗口、工作区和 fixture 均清理，回到原 示例工作区 A 工作区。

### 0.15.1：窗口交互细节修复

- **收起后的焦点框**：独立一列或任意窗口收起后，焦点框只围住 36px 标题栏，不再把下方空白尾区一起框住。
- **全屏恢复**：全屏窗格重新覆盖整个工作区（不是仅铺满原网格单元），退出后恢复原布局与比例。根因是 0.15.0 给窗格 wrapper 增加 `position: relative` 后，全屏定位仍留在内部 `pane-slot` 上；现在由 `pane-frame` 承担全屏定位。
- **新建窗口说明与位置**：左侧窗口类型的小字在图标右侧自动换行；位置网格中心改为可选的「自适应」按钮，选择后创建窗口不传显式位置，调用非 focus 的自动布局分配（`chooseInsertionSlot`）；不再在中心格输出截断的窗口标题。
- **Session 选择器**：已有 Session 的工作区分组默认全部折叠，点击组标题展开/收起；输入搜索词时仍自动展开匹配分组。新建弹窗仅影响本次创建，不修改已有窗口或文档。
- **验证**：自动测试 **18 文件、187/187 通过**；typecheck、Client+Host strict、build、diff 通过。已在运行中的真实 DSH 中操作验证：单列 README 收起后焦点框只包标题栏、下方尾区正常；文件目录全屏覆盖整个工作区并成功退出恢复；新建窗口左侧小字换行、中心「自适应」可选中并更新说明、Session 分组默认折叠且可点击展开。验证后所有界面恢复原状态，未创建/关闭窗口或改写文档。

### 0.15.0：订阅隔离、交互延迟与轻量过渡

- **不再整树重渲染**：工作台动作/服务 context 保持稳定，各组件只订阅自己用到的状态切片；文件、编辑器、图片、只读文档、PDF/XLSX、终端、浏览器、Session 与原生页面是 memo 边界。DSH 的 Session/Theme store 改为原语级窄选择器，新建弹窗忽略仅 token 用量/更新时间变化的快照；小选区/滚动持久化只写不引起自身重渲染。选中/焦点/保存状态变化不再带着上万个 DSH 节点重新协调。
- **减少同步布局和主线程工作**：非活动工作区、收起/被全屏遮挡的窗格立即跳过内容布局与绘制但保留全部 DOM/状态；窗格几何和焦点环不再在巨型祖先上切换状态类；空白尾区由 CSS 容器查询决定是否显示按钮，挂载/收起不读取几何；对话框不再做背景模糊。分隔线比例与窗口拖动命中按动画帧合并，关闭窗口不再延迟 150ms。仅真正持久化字段变化才写入状态文件。
- **轻量动画保留体验**：标题栏移动用仅作用于 34px 标题栏的 180ms 位移过渡；焦点框 140ms 淡入、空白尾区 180ms 轻微淡入下落、窗格展开时 160ms 内容淡入；右键菜单、弹窗和 Session 分组原有出现动画保留。`prefers-reduced-motion` 会关闭它们。不再对整棵会话做逐帧网格高度/缩放动画。
- **实测与边界**：详见 [STATUS.md](docs/STATUS.md) 的 0.15.0 采样。稳定流式下工作台组件重渲染为 0；真实页面采样达到平均约 6.1ms、p99 约 6.9ms、0–1 次长任务；点击处理约 0.1–0.5ms。帧级仍可能等待另一条活跃 DSH 会话的待布局（约 35–62ms），没有宣称所有情况绝对 0ms；最终动画构建未重新做逐帧量化。

### 0.14.0：收起后填满空间、可用的下方空白区与固定新建弹窗

- **纵向空间自动填满**：窗口改为显式网格分割。收起窗口只占固定标题栏行；同一纵向区域内，只要还剩一个展开窗口，它就占用全部剩余高度，不再因旧比例或剩余 `fr` 权重留空。两个展开窗口仍按原比例分配；只剩一个时权重归一为 `1fr`。左右并排的列宽保持不变。
- **只有真正的空白尾区**：当一个纵向区域已没有任何展开窗口时，已收起的标题栏按原顺序堆在顶部，下方剩余区域作为可用的空白尾区，显示低频「新建窗口到此处」。单击空白区或该按钮会打开新建窗口弹窗，并明确提示新窗口将填入该空白尾区；创建后新窗口占满标题栏下方的高度，使用「新建 Session」时也会落在该区域。
- **拖动到空白尾区**：拖动任意窗口时，空白尾区是实际投放目标，显示完整填充预览与「填入下方空白区域」。放下后，窗口从原位置移除并填入该尾区；若移动的是已收起窗口本身，会在落点展开占满空间。空白属于整个纵向堆叠时，新窗口放在全部已收起标题栏下方；旧的持久布局比例和其他列不受影响。
- **Session 与新窗口**：新建窗口弹窗的「新建位置」根据来源显示正常四向分区或「填入空白尾区」；已经打开的 Session/DSH 页面仍只聚焦已有窗口。兼容空工作区、侧边栏打开文件/终端、原生页面短暂捕获等原路径。
- **固定外框**：`新建窗口`弹窗在桌面使用固定 `790 × min(680px, 视口高度−48px)` 外框，窄屏使用视口内高度；切换左侧六类内容、Session 已有/新建、分组折叠、搜索结果或错误提示都不改变外框大小。标题栏、底栏和「新建位置」留在固定区域；左右列表与设置正文各自内部滚动（稳定的滚动条槽），内容不足时保留空白而不是缩小弹窗。

### 0.13.0：原位收起窗口与按工作区分组的 Session 选择

（0.13.0 是收起与分组的首次实现；纵向留白、空白尾区交互和弹窗固定尺寸由 0.14.0 完善。）

- **原位收起**：每个窗口标题栏新增收起按钮，右键菜单也提供「收起窗口 / 展开窗口」。收起后窗口**仍留在原工作区的原位置、原列宽**，标题栏以下的内容全部卷起，只剩一行标题栏；不再使用底部任务栏方案。上下堆叠时，已收起窗格让出的高度由同一列的可展开窗口占用；左右并排时只收起该列自己的标题栏，不横向重排其它列。若整棵布局都收起，所有标题栏按原结构保留在顶部。
- **再次展开**：点击已收起窗口的标题栏，或点击其向下箭头，都能展开回原大小；从侧边栏再次打开一个已收起窗口对应的 Session/文件，也会自动展开并聚焦。移入新工作区、重命名、移动或关闭操作照旧。原来的「展开窗格 / 收起窗格」全屏操作改称「全屏显示窗口 / 退出全屏」，与新「收起」区分。
- **收起过渡（0.15.0 已替换）**：0.13.0 曾对网格高度/内容透明度做约 200ms 过渡；它在真实长会话上逐帧重排上万节点，0.15.0 改为窗格一步到位 + 仅标题栏/焦点框/尾区的轻量位移动画，详见上方。收起/展开仍不销毁窗口 DOM 或后台工作：终端、浏览器、编辑器和 Session 保持挂载，收起内容加 `inert`/`aria-hidden` 不接收焦点和点击。
- **临时视图状态**：收起状态按 `paneId` 存在当前 DSH 进程内，不写入 `workbench-state.json`，**schema 仍为 9**。关闭窗口或删除工作区会清理对应 id；重载或重开 DSH 后所有窗口按保存的布局正常显示，不会出现窗口失踪。全屏状态与焦点规则不变。
- **新建窗口的 Session 分组**：选择已有 Session 时，按 DSH 工作区 → Session 排成可折叠树。工作区顺序、置顶优先与最近更新排序对齐 DSH 侧边栏默认布局；不属于任何工作区的 Session 放在「未分组」。0.15.1 起组默认全部折叠，点击工作区标题或箭头可展开/收起；输入搜索词会展开分组并仅显示匹配项（按标题或 id），清空后保留当前展开/折叠选择。
- **Session 可见性**：不显示 `origin:'subagent'` 与 `origin:'side'` 的 Session；同时沿用 DSH 侧边栏的默认可见性，隐藏已归档 Session 和空白占位 Session（新建空会话请用「新建 Session」）。没有可用 Session 时禁用「已有 Session」并切到新建模式；隐藏的 id 不会成为默认选择或提交。新窗口创建、已打开 Session 去重、分组折叠均不影响其它窗口。

### 0.12.0：浏览器历史、本地密码库与显式填充

- **浏览历史**：浏览器工具栏新增「历史」。只记录工作台内这个浏览器窗口的顶层 HTTP(S) 导航（含页内路由）的规范化 URL、标题和时间；支持搜索、单条删除、清空和点击重新打开。记录由 Workbench Host 保存在 `$DSH_HOME/agent-work-studio/browser/history.json`（默认 `~/.dsh/...`），不进入工作区状态、Session 消息或模型上下文。它是工作台自己的历史，不含 DSH 侧栏浏览器/外部 Edge 的浏览；会保存完整 URL（包括查询串），敏感网址需自行删除。0.11.0 遗留的同格式历史会继续显示，旧 `browser/profile` 不读取。
- **本地密码库**：工具栏「密码」支持新增、编辑、显示/隐藏、删除；列表只显示精确来源和用户名。Workbench Host 用 AES-256-GCM 加密保存登录信息，随机主密钥由 macOS 登录 Keychain 中一个工作台专用条目保护（文件权限 `0600`）；不读取 Edge 的 profile、Login Data 或 Keychain 条目。密码/密钥/密文不进入 state、会话或工具结果；数据存放在 `browser/credentials.gcm.json`。
- **显式填入，不自动提交**：只有当前顶层页面的规范化来源与密码记录一致（HTTPS，或明确允许的 localhost/回环 HTTP）时「填入」才可用。点击后先从 Host 取回单条密码，再通过 Electron `<webview>` 的 `executeJavaScript` 重新核对 `location.origin`，用原生 value setter 和 `input`/`change` 事件填入用户名、密码；脚本不调用 submit/click。它只支持普通顶层 DOM 登录表单；跨域 iframe、Shadow DOM/自绘登录框、验证码、2FA/Passkey、复杂多步登录不保证。`executeJavaScript` 是 Electron webview 的标准能力而**不是** DSH 的公开浏览器桥 API，升级 DSH 后需复验；若不可用，仍可显示密码手动输入，不退回 0.11.0 的远程画面方案。
- **仍然不持久 Cookie**：Cookie/站点存储仍是 DSH 按工作区共享的进程内临时分区，DSH 退出即清除；没有 Cookie 管理、导出、注入或持久 profile。重启 DSH 后需要网站重新认证；密码库只帮助重新填入，不能代替网站登录。无自动后台填充/定时刷新/自动提交。

### 0.11.1：撤回独立 Edge 画面方案，恢复 DSH 原生浏览器

- **回退**：0.11.0 把浏览器换成独立无头 Edge + JPEG 帧流/canvas。实测出现高分屏发糊、画面大于初始截图后点击与悬停坐标错位、浏览器原生浮层缺失，以及关闭窗口后边缘页面和声音仍残留。0.11.1 撤回这组实现，恢复下面 0.10.0 的 DSH guest lease 与原生 `<webview>`：原生清晰渲染、命中、悬浮层和关闭行为；插件不启动额外浏览器进程。
- **当时边界（0.12.0 已扩展）**：0.11.1 曾只持久化最后一个规范化 `browserUrl`，并移除 0.11.0 的历史/密码库/Cookie 管理与画面栈；Cookie 始终是 DSH 临时分区。0.12.0 已在原生 WebView 上重新实现历史、密码库和显式填充，见上；0.11.0 的远程画面实现未恢复，撤回原因和探针数据保留在 [browser-data-management.md](docs/proposals/browser-data-management.md)。
- **本地数据**：0.11.0 写入 `~/.dsh/agent-work-studio/browser/` 的 `history.json` 与 0.12.0 历史格式相同，已重新显示；旧 `browser/profile` 仍保留但不读取，不是当前浏览器会话。它们不属于工作区，不代表当前 Cookie/登录状态。

### 0.10.0（历史）：内嵌浏览器窗口与 Edge 交接

- **浏览器窗口**：新建窗口新增「浏览器」（网址可留空打开起始页）；当时的窗口工具栏有后退、前进、刷新、网址栏和「在 Edge 打开」；0.16.0 起当前主入口为「用默认浏览器打开」，本地 HTML 预览见上。从 DSH Session 侧栏触发的 `sidebarRight.openTab('browser', { params: { url } })` 同样进入工作台窗口；网页里获准的 `target=_blank` 会打开新的工作台浏览器窗口。
- **只允许 HTTP(S)**：地址栏裸域名默认补 `https://`；拒绝 `file:`、`data:`、`javascript:`、`chrome:`/`microsoft-edge:` 等协议、内嵌用户名/密码的 URL 和 DSH 自身 origin。Host 在交给外部浏览器前再次校验。
- **复用 DSH 的隔离 WebView 桥**：工作台不自己创建 Electron 壳，也不启用 Node/额外 webview 权限。`BrowserPane` 调用 DSH Desktop preload 暴露的 `window.dshDesktop.browser.acquire('cwd:' + workspaceRoot)`；DSH 主进程 `DesktopBrowserGuests` 校验 lease/owner/partition，强制 `nodeIntegration:false`、`contextIsolation:true`、`sandbox:true`、`webSecurity:true`，拒绝权限、下载和非 HTTP(S) 导航，并禁止访问 DSH Host。Cookie 与 Web 存储位于 DSH 的进程内分区，按 cwd 复用，DSH 退出后清除。
- **不接入 Edge 账号数据或密码**：插件不读取 Edge 的 profile、Cookies、History、Bookmarks 或 Login Data，也不读取或解密 Edge 的 Keychain 条目或同步数据。0.12.0 的本地密码库使用工作台专用的 Keychain 条目保护自己的随机主密钥，与 Edge 账号无关；只有工作台里显式保存并选择填入的登录才会进入同来源的当前页面，Edge 保存的网站密码不会自动填入内嵌浏览器。工具栏「在 Edge 打开」只把已校验的当前 URL 通过无 shell 的 `open -a "Microsoft Edge"` 交给 Edge，仍由 Edge 自己的密码管理器负责其登录。内嵌窗显示「DSH 隔离会话 · 不共享 Edge 登录」。
- **持久内容边界**：`browserUrl` 只保存最后一个已导航的规范化 HTTP(S) 地址；0.12.0 的浏览历史与密码库另存于 Workbench Host 的 `browser/` 目录，不写进工作区 state。Cookie、站点存储、表单草稿、SPA 状态和后退/前进栈不跨 DSH 进程保存，重新挂载会从保存地址开始。权限、下载、扩展、多标签和自动化控制均不在此窗口能力内。
- **schema 9**：在工作台状态中增加 `browser` app 和可选 `browserUrl`；`setBrowserUrl` 只接受规范化 HTTP(S) 地址。schema 1–8 合法旧状态可迁移，布局、窗口、文档与设置保留。

### 0.9.0：Session 链接与侧栏窗口桥、PDF 缩放流畅度、多行引用修复

- **Session 本地链接**：DSH 会话消息里的本地文件链接、文件引用和“在侧边栏预览”等入口，在工作台模式下直接打开工作台窗口：已有同文件窗口则聚焦，否则在来源窗口旁新建分屏；不再因为 DSH 没有“屏幕上的 Session”而报 `sidebarRight: no session surface is mounted`。
- **通用 `sidebarRight` 打开/关闭桥**：在工作台模式下，文件资源走工作台编辑器/图片/文档窗口；子智能体聊天打开为带父子/模式路由的真实 Session 窗口；DSH 持久终端标签打开为绑定同一 Host 进程的工作台终端窗口（使用 xterm.js 渲染 DSH `TerminalView` 的帧）。其他从会话触发、尚未有工作台窗口适配的侧栏内容（例如压缩摘要/变更审查）回退到默认 DSH：退出工作台模式并让原生主区域/右侧栏接管。文件路由失败时同样回退；用户明确选择的外部应用不受桥接影响。后台任务自然结束保留窗口中输出，只有显式关闭窗口或 DSH Agent 终止且离开 roster 的控制终端才同步关闭；关闭窗口会结束对应持久终端进程。
- **多行 Markdown 引用**：行内 Live Preview 递归隐藏引用块中每一行的 `QuoteMark`（含嵌套引用），光标进入引用块后恢复可编辑原文；其他块/行内装饰与安全边界不变。
- **PDF 缩放**：交互缩放变为预览 + 静止后栅格化。wheel 每帧只更新 CSS 预览比例并把指针下的页面点固定住，不 dispatch 全局 state；停止后再用 rAF/节流后的一个 `renderScale` 重绘。每个页面有两块 React 管理的 canvas，新比例只画到隐藏画布，成功后才切换，旧图在等待期间保持可见并随预览缩放，消除变白闪烁；只对进入视口的页面重绘，缩放/滚动/缩放模式仍在静止后持久化，文档不重新加载。
- **schema 8**：在 schema 7 上允许 `dsh-terminal` 窗口、子智能体会话的 `sessionParentId/sessionMode` 和持久终端字段 `dshTerminalId/dshShellPath`；合法 schema 1–7 自动迁移，旧布局/apps/documents 不变。

### 0.8.0：窗口持久化、公式稳定、双链/Mermaid 与查看器缩放

- **按钮文字修复**：主按钮前景改用 DSH `--dsw-alias-label-primary-foreground`（原来误用与品牌填充同色的 `brand-primary-invert`）；「创建窗口」「重试启动」等按钮文字恢复可见。窄窗口不再隐藏「新工作区 / 新建窗口 / 退出模式」文字，只压缩内边距。
- **`$$` 公式不再点击跳动**：显示公式编辑时通过 CodeMirror line decoration 保留上一次渲染块的最小占位高度；源码自然高度不足时补足，超过后自然撑高；离开公式重新渲染时更新基线。不会锁死高度或裁剪源码。
- **Obsidian 双链与嵌入**：支持 `[[Note]]`、`[[Note|别名]]`、`[[Note#标题]]`、`[[#当前标题]]` 与 `![[Pic.png|300]]`、`![[Other]]`。双链相对源文档目录、`~`、绝对路径解析，必要时在当前工作区根内按文件名限定搜索；找不到时显示可读错误。图片嵌入内联显示，Markdown 笔记嵌入（最多 3 层防循环，递归水合其中的链接/图片/Mermaid），其他文件显示可在新窗口打开的卡片。
- **链接优先在当前工作区新窗口打开**：阅读模式点本地 Markdown 链接/双链，或行内预览 Cmd/Ctrl+点击时，先在当前工作区找已经显示同一文件的窗口并聚焦；否则在来源窗口旁新建分屏窗口，不覆盖已有编辑器、未保存文档或源文档。普通本地链接支持 `file.md#标题`；`#标题` 在当前窗口按标题跳转（阅读模式滚动，编辑模式落光标）。外部 HTTP/mailto 交给系统浏览器。
- **Mermaid**：本地 ` ```mermaid ` 围栏在阅读模式与行内预览非活动块中渲染；进入编辑时显示原文。Mermaid 13.0.0 仅在首次遇到图表时从 Host 同源路由 `/agent-work-studio/assets/mermaid/mermaid.min.js` 懒加载（不联网、不增加初始 Client bundle），`securityLevel: 'strict'`、`htmlLabels: false`、`suppressErrorRendering: true`；渲染错误显示原因并保留源码，不执行脚本。
- **查看器缩放**：PDF/DOCX/PPTX、XLSX、图片窗口支持 Ctrl+滚轮缩放（触控板捏合产生的 Ctrl+wheel 同样捕获），阻止浏览器整页缩放；每个窗口独立记住缩放值，重启恢复；显示临时百分比 HUD，Ctrl+0 恢复 PDF 宽度/图片适应/XLSX 100%。PDF/Office 按真实渲染 scale 重绘，XLSX 缩放表格字号/行高/列宽，图片以光标为锚。文本/Markdown/CSV 仍只由全局编辑器设置控制；终端和 Session 不参与 Ctrl+滚轮缩放。
- **终端**：内嵌 xterm.js 终端优先使用 `JetBrainsMono Nerd Font Mono` / `JetBrainsMonoNL Nerd Font Mono`，并回退到 `Sarasa Mono SC`、SFMono、Apple Symbols/Color Emoji 等（本机已验证 Nerd 图标、Powerline、box drawing、CJK、emoji）。滚动条、滚轮、选区与屏幕重绘由 xterm 处理；不启动也不依赖原生 Ghostty，配色优先取本机 Ghostty 配置，缺失时回退 DSH token。
- **schema 7**：在当前 schema 6 上增加 `paneUi`（每 pane 的持久化视图状态）；schema 1–6 合法状态自动迁移并保留布局、文档、窗口和设置。`expandedPaneId / focusedPaneId / terminalCwds` 仍为运行时状态。

### 0.7.0（历史）：行内 Live Preview、公式与只读文档

- **Markdown 行内 Live Preview**：编辑模式仍是同一份 CodeMirror 原文，不再整块切换源码/渲染。标题、段落和行内样式始终使用统一的正文字体、字号和行高；光标进入粗体、斜体、删除线、行内代码、链接等语法单元时只展开该单元的 Markdown 标记。表格、代码围栏、独立公式和图片在非编辑状态原地渲染。字体变化只影响样式，不会切回另一套等宽源码字体。
- **LaTeX**：内置离线 MathJax 3；支持 `$...$` 行内公式和 `$$...$$` 独立公式。光标不在公式内时就地渲染；进入公式源码编辑后，在公式上方显示不占布局的悬浮预览，随输入更新，错误显示在预览框中而不阻止输入。代码块、行内代码与转义 `$` 不识别为公式；`require`/`autoload`/HTML 扩展禁用，MathJax safe 模式生效。
- **PDF 与 Office 只读查看**：新增 `document` 窗口，不创建文本缓冲、无保存按钮。PDF 用本地打包的 PDF.js 渲染（页数、缩放/适应宽度/整页、懒渲染与取消）；DOCX/PPTX 由本机 LibreOffice 无界面转换为临时 PDF 后显示；XLSX 在 Host 解析为只读网格，可切换工作表。CSV/TSV 继续进入可编辑文本编辑器。
- **默认应用打开**：文本编辑器、图片窗口和只读文档窗口都有「默认应用」按钮，Host 校验文件后通过 macOS `open` / Windows `explorer.exe` / Linux `xdg-open` 交给系统；不经过 shell。用它可以直接编辑 Excel、Word 等原文件。
- **编辑器设置**：编辑器工具栏的「设置」面板可调正文字体、代码字体、正文字号、行高、Tab 宽度、自动换行、显示行号，并可恢复默认。设置全局共享、立即生效、跨 reload 保存；不修改文档内容、不产生未保存状态。Markdown 编辑/源码/阅读与非 Markdown 文本编辑器共用同一基础字号，标题按同一比例缩放；代码保持等宽字体。
- **schema 6**：新增 `document` app 与全局 `editorSettings`。schema 1–5 的合法状态自动迁移并保留布局、文档、Markdown 模式；schema 5/6 的 `editorSettings` 有范围/枚举校验。旧的「编辑/源码/阅读」窗口级选择继续保留。
- **Office 依赖**：DOCX/PPTX 高保真预览需要本机安装 LibreOffice（macOS 会主动把系统字体目录提供给 LibreOffice，以正常显示中文）。未安装时 PDF/XLSX 不受影响，DOCX/PPTX 显示可操作的错误说明与默认应用按钮。只读 Office 预览不是编辑；PDF/PPTX 的动画、宏、视频、交互表单不运行。

### 0.6.0（历史）：按文件类型查看与 Markdown 三种模式

- **文件类型分流**：从文件目录单击文件，或在新窗口弹窗里选择已有文件时，`.md` / `.markdown`（大小写不敏感）打开 Markdown 编辑器；PNG、JPEG、GIF、WebP、AVIF、BMP、SVG 打开**只读图片窗口**；其余文件继续进入文本/代码编辑器。`.mdx` 不当作 Markdown 渲染。
- **Markdown 工具栏**：编辑器标题栏提供「编辑 / 源码 / 阅读」切换，默认是编辑模式，选择按编辑器窗口保存并随工作区恢复。切换模式不改内容、不清除未保存状态，也不自动保存；保存/撤销始终针对原始 Markdown。
- **编辑模式（0.6.0 历史：块级实时预览）**：该版本的编辑模式以整块源码/渲染替换实现；0.7.0 已改为上面的行内 Live Preview。
- **源码模式**：完整显示并编辑 Markdown 原文，只有语法着色，不渲染。**阅读模式**：静态渲染整篇，不能编辑，但可选字复制；不创建可编辑表面。
- **渲染范围**：CommonMark 的标题、段落、强调、列表、引用、链接、代码块和 GFM 表格、任务列表、删除线；禁用原始 HTML 并拦截危险链接协议。本地相对图片经 Host 只读读取后显示在文档中，外部图片/链接仍可用。
- **图片查看**：只读窗口没有文档缓冲区、保存按钮或 Markdown 模式开关；支持适应窗口、缩小、放大、1:1、滚动平移，并显示像素尺寸、大小与 MIME。Host 校验扩展名 MIME，图片上限 32 MB，客户端用 Blob URL 显示，不让渲染器直接读取 `file://`。

### 0.5.0：窗口菜单、目录上下文与统一新建

- **左键标题快速展开/收起**：移动不足 5px 的单击切换该窗口的全屏/平铺状态；拖动仍从同一标题区域开始。右键标题只打开菜单，不切换展开；标题栏的移到新工作区、展开/收起、关闭按钮保留，旧拆分下拉已删除。按 `Esc` 可收起展开窗口（编辑输入、菜单或弹窗打开时不会误触）。
- **窗口标题右键菜单**：新建窗口…、重命名窗口、展开/收起、移到新工作区、关闭窗口。重命名为自定义标题，留空恢复自动标题；目录副标题仍显示真实目录。
- **统一「新建窗口」入口**：顶部工具栏只有一个全局入口（不随窗口数增加）。弹窗左侧选择文件目录、编辑器、终端、Session 或 DSH 页面，右侧填写该类型的初始设置，并选择相对 focus 窗口的上/下/左/右半区。新窗口占所选半边，原焦点窗口缩到另一半；空工作区直接占满。没有 focus 时用面积最大的窗口作为位置目标，但默认目录仍回退到 `~`。从某窗口右键菜单打开时，以被右键窗口为位置目标。
- **初始设置**：文件目录可选自己的根目录与是否显示隐藏文件；编辑器可选空白文档（保存默认目录）或打开已有文件，并提供从默认目录出发的文件浏览器；终端可设起始目录；Session 可选已有 Session 或新建原生 Session（选择工作目录，不存在对应 DSH Workspace 时自动注册）；DSH 页面列出当前可用原生页面。所有字段都可以在弹窗中改，只是初始值，不会改写 focus 窗口。
- **Session / DSH 页面**：继续使用 DSH 原生机制。已有 Session 或已打开的 DSH 页面重复选择时只聚焦原窗口。新建 Session 通过 `workspaces.create` + `uiWorkspace.connectWorkspace` 取得 DSH 的空白原生会话，显示 DSH 原生新会话界面，不发送任何消息。未访问过的 DSH 页面窗口会短暂让 DSH main 渲染一次以捕获真实组件/props，再回到工作台并应用所选位置。
- **目录副标题**：标题后以较小的半透明文字显示窗口目录（home 前缀缩写为 `~`，过长截断，悬停看完整路径）。文件目录显示当前根；编辑器显示文件所在目录/空白文档默认目录；终端显示起始目录，并尽量跟踪本地 shell 实时 cwd；Session 从 DSH 摘要读取 cwd；DSH 页面无目录上下文时不显示。
- **文件目录独立设置**：每个文件目录窗口分别保存根目录和「显示隐藏文件」开关，随工作区状态恢复，不是全局设置。点击文件窗口顶部路径可输入绝对路径、`~/...` 或相对当前根的路径，并用系统目录选择器；确认后仅改变这个窗口的根。文件列表内右键菜单勾选「显示隐藏文件」，立即刷新列表。
- **终端动态目录**：每终端创建时使用自己的起始目录。Python PTY 桥在不修改 shell 配置/Prompt 的情况下查询本地 shell 进程 cwd（macOS 用 lsof，Linux 试 `/proc`），用 `cwd` 协议帧送回；标题与后续新建窗口的默认目录随之更新。取不到、SSH 远端目录或进程退出时回退到最后已知/起始目录。实时 cwd 是运行时状态，不写入磁盘。
- **过渡动画**：0.15.0 只在轻量 chrome 上做合成器友好的位移/透明度过渡：标题栏移动 180ms FLIP，焦点框 140ms 淡入，空白尾区 180ms 淡入，窗格显示 160ms 淡入；菜单、弹窗、Session 分组出现动画保留；结构布局一步提交，关闭立即执行。`prefers-reduced-motion` 时关闭。动画不改变 reducer 提交顺序，也不延迟输入。

### 自动放置选择

放置算法在 `chooseInsertionSlot(layout)`，只依赖布局树的归一化矩形，不依赖屏幕坐标。对每个现有窗口枚举右侧、下方、左侧、上方四个候选，新窗口占目标的一半，然后评分：

```text
area × shape × widthFit² × heightFit²
shape 奖励接近 1.1:1 的可用形状
widthFit/heightFit 重罚低于 19% 宽 / 27% 高的候选
```

所以默认主页里通常会把新 Session 放到最大的编辑器列的下半区，而不是挤小已经很窄的文件树；宽矮的窗口倾向左右分，高窄的窗口倾向上下分。若当前工作区很挤，仍选分数最高的候选，**不会暗中新建工作区**。详细推导和边界见 [ARCHITECTURE.md](docs/ARCHITECTURE.md)。

### 主题和排版

- 工作台外壳、顶部标签、窗口头、编辑器、终端和 DSH 原生页面都使用 DSH 当前主题的 `--dsw-alias-*` / `--dsh-*` token，跟随浅色/深色。
- 原生文字不只对颜色：0.4.0 去掉了高特异性 `.aws-root button { font: inherit }` 对 DSH 自己按钮排版的覆盖，通用控制样式改为零特异性 `:where(...)`，字体族直接用 DSH 解析后的 `--dsw-font-family` / `--ds-font-family-code`。模型选择、权限选择、任务区「展开」等 DSH 原生控件的字号、字重、行高不再被工作台带偏。
- CodeMirror 语法高亮从 DSH token 解析；终端内部优先使用本机 Ghostty 配置的颜色（读不到才回退 DSH token），不固定 one-dark 或某一套 light/dark 调色板。

### 文件、编辑器与终端

- **文件目录**：每个窗口有自己的根目录（默认取 focus 窗口的目录上下文；无 focus 时为 home）；懒加载目录、目录优先、刷新与隐藏标记保留。可以切换任意本机可读目录（如 `~/data`、`/tmp/...`），不再被旧 home 根限制；隐藏文件开关按窗口保存。
- **文本编辑器**：CodeMirror；支持纯文本、Markdown、CSV/TSV、代码和配置文件，未保存状态、保存按钮与 Cmd/Ctrl+S；同一绝对路径的窗口共享文档缓冲区。Markdown 有行内 Live Preview / 源码 / 阅读三种模式；其他文本与代码只有源码编辑。文档路径是绝对路径；空白编辑器保留自己的默认目录上下文，打开文件后跟随其父目录。
- **图片**：由扩展名分流为独立只读图片窗口，不进入文本缓冲区；支持常见浏览器原生格式和 SVG 作为 `<img>` 显示，可缩放查看。HEIC/TIFF 不在首版范围。
- **只读文档**：`.pdf`、`.docx`、`.pptx`、`.xlsx` 进入独立只读文档窗口，不进入文本缓冲区。文件窗口单击或新建弹窗按类型分流；同页复用已有的只读文档窗口。PDF 经 PDF.js 本地渲染；DOCX/PPTX 经本机 LibreOffice 临时转换为 PDF；XLSX 解析为可切工作表的只读网格。CSV/TSV 不在只读查看器内，保持可编辑文本。
- **默认应用打开**：编辑器、图片和文档窗口的「默认应用」按钮调用 Host；Host 校验该路径是普通文件后通过系统默认应用打开，不通过 shell，不改变编辑器缓冲或磁盘内容。
- **HTML 文件**：`.html/.htm` 不走「默认应用」；单击默认进入工作台内只读 HTML 预览窗口，预览工具栏的「用默认浏览器打开」再把当前 HTML 交给系统默认应用。预览只读取磁盘上已保存文件，编辑器里「保存并预览」先写盘；完整限制见 0.16.0 与 [STATUS.md](docs/STATUS.md)。
- **终端**：xterm.js + FitAddon 渲染真实 Host PTY，按窗格实际可用宽高拟合 `cols × rows` 并同步 Host PTY，支持输入输出、重启、xterm 滚动条和 OSC 应用配色；优先 Nerd Font Mono/CJK/emoji 字体回退。终端由插件 Host 管理，以窗口的稳定 pane id 识别；模式关/开、拖动/重排只卸载和重挂 UI，不杀终端进程；折叠期间 live engine 保留在 parking lot，重新打开后接管同一 shell 与屏幕，不重放 ANSI、不重启。每个终端的起始目录独立，`cd` 后实时 cwd 会更新标题与默认目录。关闭对应窗口或删除工作区才释放 PTY。
- **状态保存**：工作区、窗口布局/比例、Session 目标、原生页面标识、文件路径、未保存文档缓冲以及每窗口视图状态（`paneUi`）持久化；临时展开仍不持久化。状态由插件 Host 原子写入文件。
- **版本迁移**：状态 schema 为 11。schema 1/2/3 合法旧状态按原规则把路径升为绝对路径并初始化每窗口目录上下文，再统一升级；schema 4/5 补 `editorSettings`，schema 6 保留文档与设置并补 `paneUi`，schema 7–10 保留窗口/文档并补稳定工作区编号与下一个编号计数器到 11（0.16.0 的 `htmlPath` 为可选字段，不丢旧窗口）。原布局/文档/窗口全部保留。`expandedPaneId/focusedPaneId/terminalCwds` 仍不持久化。

### DSH 继续负责的部分

- 会话列表、当前会话、消息历史、输入框、待处理交互/审批、模型/上下文设置由 DSH 原生逻辑负责；工作台窗口只提供真实 DSH 视图载体，不复制聊天 UI。
- 插件包的安装、启停、配置与插件页面由 DSH 原生插件管理负责；工作台显示的是 DSH 渲染的真实页面组件。
- 技能、工具、设置、系统对话框使用 DSH 原生界面。左侧栏导航和视觉仍由 DSH 管理。
- 连接凭据、账号、受管 DSH 进程、独立 webview/partition：插件没有这些概念，也不保存 DSH 登录信息。

## 开发

需要 Node.js、npm 和 Python 3（真实终端桥 `resources/pty_bridge.py` 只用标准库）。

```sh
npm install
npm run typecheck
npm test
npm run build
```

- Host：`tsc -p tsconfig.host.json` → `out/host/*.js`、`out/shared/*.js`（ESM）。
- Client：Vite → `out/client/client.cjs` → `scripts/wrap-client.mjs` 包装为 DSH 的 `window.__ModuleLoader__.load({ id, factory })` 模块，写到 `out/client/client.js`。React 由 DSH 的模块表提供；xterm.js、xterm 样式与既有 PDF.js 等资源内联，Ghostty WASM 已移除。
- 插件清单是根 `package.json`：`main`、`exports["./client"]`、`dsh.client`、`dsh.bundle.patch`、`engines.dsh: ^0.4.0-rc.1`；`cordis.patch.yml` 插入 Host 行。
- 本地目录安装会链接本仓库。改代码后重新运行构建，并刷新/重新启用 bundle 让 DSH 重新装载 Client 模块。没有后台 watch 进程。

### 本地覆盖变量

只用于开发/测试，不是产品设置：

- `WORKBENCH_PLUGIN_ROOT`：覆盖默认 `os.homedir()` 的根目录。
- `WORKBENCH_PLUGIN_STATE_DIR`：覆盖插件状态目录。
- `WORKBENCH_PYTHON`、`WORKBENCH_PTY_BRIDGE`、`SHELL`：选择 Python、终端桥脚本和 shell。

默认状态文件：`$DSH_HOME/agent-work-studio/workbench-state.json`；未设置 `DSH_HOME` 时为 `~/.dsh/agent-work-studio/workbench-state.json`。删除后重新加载会得到干净的默认画布（工作台模式初始为关）。不会保存 DSH 凭据。

## 明确边界

- **不是独立 App**：没有自己的 Electron 主进程、BrowserWindow 或第二个 DSH 连接。没有独立操作系统窗口；工作区和窗口全部位于 DSH 右侧主区域内。浏览器窗口复用 DSH Desktop 自己创建的 webview guest，插件不直接开启 webview/Node 权限。
- **浏览器边界**：内嵌浏览器不是另一个浏览器内核或 Edge profile。它依赖 DSH Desktop 的 `window.dshDesktop.browser` guest lease/preload 契约与主进程导航策略；0.24.0 已对照 `0.4.0-rc.1` 主进程/preload 源码确认 lease/acquire/release/onOpenRequested 与隔离策略仍在，但本轮未重新实机打开浏览器页面（升级 DSH 或需要确认浏览器功能时应再复验）。分区是 DSH 进程内按 cwd 共享的临时分区，不读取或导入 Edge 账号、Cookie、历史、收藏或密码。权限请求、下载、扩展、摄像头/麦克风/定位/通知和 DSH/Edge 的密码管理器不提供；0.12.0 只提供工作台自己的历史与密码库，以及顶层普通登录表单的显式填充（`<webview>.executeJavaScript` 的能力依赖 Electron/DSH 版本）。DSH Web 或没有兼容 bridge 时显示不可用。`browserUrl` 只恢复地址，不恢复 SPA 表单、标签页、后退/前进历史或登录态；「在 Edge 打开」只把 URL 交给 Edge。
- **HTML 预览边界**：本地 HTML 预览只从 HTML 所在目录（含子目录）通过随机回环地址读取非隐藏文件，不支持 POST/服务端脚本、根绝对路径 `/assets` 或自动热更新；脚本与普通浏览器一样可运行、联网并读取同目录内非隐藏资源，所以只打开可信或愿意运行的本地 HTML。预览不持久 URL/页面状态；`target=_blank` 在本地预览中打开另一个工作台预览或普通浏览器窗口。默认浏览器按钮交本机 HTML 文件或校验过的 HTTP(S) URL，不读取外部浏览器 profile/Cookie/密码。
- **主题一致不等于复制 DSH**：插件使用 DSH 的 token；DSH 原生插件页、会话页仍是原生组件。无权限时不读取/改写 DSH 的内部状态。
- **视图复用依赖当前 DSH client slot 实现**：会话通过 DSH 自己的 `conversation.content` 工厂装入每个窗口的 `SessionProvider`；其它原生 `main` 页面通过按版本适配的 live slot bridge 复用真实组件与授权 props。升级 DSH 后需复验；不是稳定的跨版本公共 SDK。
- **DSH 身份与权限是唯一边界**：Host route 需要当前 DSH 已认证 owner，不接受其他 peer。文件/终端操作由同用户 Node 进程执行，是产品路径校验而不是 OS 隔离沙箱。
- **文件边界**：文件窗口可以浏览任意本机绝对目录，读写由 DSH 同用户 OS 权限控制（不是 OS 沙箱），旧 home 边界不再用于限制新窗口。文本 >5 MB 或二进制不打开；图片 >32 MB 不显示，仅支持上列扩展名，解码交给当前浏览器；目录条目中的符号链接仍不显示；没有文件重命名、移动、删除、搜索、Git。
- **多 Session 并发**：多个 Session 窗口可同时打开并平铺在同一工作区或不同工作区，各自保留真实会话/滚动/输入状态；仍不是独立 OS 窗口。
- **拖动是布局移动，不是 React 实例保活**：移动后持久文档、Session/PTY 与主题/原生捕获保留；文件树展开/滚动、编辑器选区/滚动、查看器缩放/滚动等常用视图状态由 `paneUi` 恢复。CodeMirror 撤销栈、弹窗草稿、输入法组合态和未列出的本地瞬态仍可能因重新挂载重置；不是 React 实例级保活。
- **终端生命周期**：DSH Host 运行期间，切换模式/面板卸载/拖动不杀终端；关闭最后一个终端窗口、删除工作区、停用插件或 DSH 退出会释放进程。DSH 整进程重启后旧 shell 不跨重启保留，终端窗口会按需启动新 shell。
- **平台/版本**：只在 macOS 验证；历史功能在 DSH Desktop `0.3.0-rc.4`/`0.3.0-rc.5`，当前 `0.25.2` 在 `0.4.0-rc.1` 实测。DSH Web profile、Windows/Linux、其他版本未验证。
- **文件管理与 Office**：没有 Word/Excel 级编辑、协同编辑或完整 IDE；Word/Excel/PPT 仅做只读预览，需要本机应用或默认应用完成编辑。XLSX 只读网格不执行或重算公式、不显示图表/宏，超大表会截断并提示；DOCX/PPTX 的版式由本机 LibreOffice 转换决定，缺字体或复杂对象可能不同。
- **Obsidian/Markdown**：支持常用 Markdown、`[[双链]]`/`![[嵌入]]`、标题锚点、Mermaid 和 MathJax TeX；不是完整 Obsidian 兼容层（不支持插件生态、Callout、块引用 `^id`、frontmatter、标签、库索引/重命名联动、`![[PDF 页面]]` 等），wikilink 全库搜索有目录/时间上限。Mermaid 仅支持 mermaid 围栏，严格安全模式不执行 Mermaid 的 click 回调。PDF 仍无文本选择、搜索、书签和加密输入；终端是内嵌 xterm.js 而不是原生 Ghostty GUI，也不支持 Kitty/Sixel 图形协议；终端配色读取当前支持本机 Ghostty 配置，其他终端回退 DSH token。

## 代码布局

```text
cordis.patch.yml                       DSH bundle patch，插入 Host 行
locale/{zh,en}.json                    插件显示文本
icon.svg                               插件图标
src/host/index.ts                      Host 入口：同源 route、认证/owner gate
src/host/workbenchHost.ts              无传输依赖的 bootstrap/state/fs/pty 分发
src/host/files.ts                      任意绝对/~/相对 fallback 路径的列目录、stat、读写
src/host/terminals.ts                  PTY 管理、输出缓冲、生命周期
src/host/stateStore.ts                 原子 JSON 状态存储 + 旧 schema 迁移
src/shared/types.ts                    schema 11、工作区/窗口/应用、paneUi、Markdown 模式、文档/表格、设置、PTY 类型
src/shared/browserAddress.ts           浏览器 HTTP(S) 地址解析/校验，拒绝凭据与 DSH origin
src/shared/browserData.ts               浏览历史/密码摘要类型与精确来源匹配
src/shared/editorSettings.ts           全局编辑器设置的默认值、枚举、范围与校验
src/shared/fileKinds.ts                扩展名 → Markdown / 图片 MIME / 只读文档 / 文本分流
src/shared/paths.ts                    前后端共用的 POSIX 路径/~/显示辅助
src/shared/validateState.ts            结构校验与 schema 1–10 → 11 迁移（含稳定工作区编号）
src/host/openUrl.ts                    校验 URL 后无 shell 地交给系统浏览器或 Edge
src/host/htmlPreview.ts                只读本机 HTML 预览服务（随机 capability、目录作用域、隐藏/逃逸拒绝）
src/host/browserStore.ts                本地浏览历史与加密密码库（AES-256-GCM）
src/host/vaultKey.ts                    macOS Keychain 主密钥（仅工作台自己的密码库）
src/client/index.tsx                   Client apply：controller、style、bridge、slot 注册
src/client/workbenchController.ts      全局模式、Session 引用、保存、导航编排
src/client/nativeBridge.ts             捕获真实 DSH main 页面并转成工作台窗口
src/client/ui/panes/BrowserPane.tsx    DSH guest lease 浏览器窗口、导航、历史/密码入口与显式填入
src/client/ui/state/htmlPreviewRefresh.ts      已保存 HTML 预览的瞬态刷新信号
src/client/ui/state/sessionStatus.ts           每工作区 Session 集合与 DSH 状态优先级纯派生
src/client/ui/components/WorkspaceSessionStatus.tsx  标题点/转圈，读取 useSessionStatus/useSessions
src/client/ui/components/BrowserDataDialog.tsx     工作台自己的浏览历史与密码管理面板
src/client/ui/WorkbenchPanel.tsx       工作区标签与右键菜单、全局新建入口、rAF 合并拖动层、焦点管理
src/client/ui/paneHosts.ts             按 paneId 常驻的窗口宿主、从布局锚点同步几何、隐藏/清理
src/client/ui/dropTarget.ts            拖放命中：按 paneId 状态归属解析门户窗口、尾区与工作区落点
src/client/ui/components/NewWindowDialog.tsx       统一新建窗口：类型/设置/四向位置/文件浏览器
src/client/ui/components/ContextMenu.tsx           通用可访问右键菜单
src/client/ui/components/PageSurface.tsx            空工作区、布局树、rAF 合并分隔线拖动
src/client/ui/components/PaneView.tsx               窗口标题、目录副标题、左键展开、右键菜单
src/client/ui/components/WorkbenchModeToggle.tsx    左侧栏设置上方的模式开关
src/client/ui/components/SessionWindow.tsx          每个 Session 的 DSH Provider 窗口
src/client/ui/components/NativePageWindow.tsx       原生 DSH 页面窗口
src/client/ui/windows/SessionConversationView.tsx   嵌入式真实会话内容（conversation.content）
src/client/ui/state/layout.ts          split/移除/四向 dock、自动放置评分、指针落点与预览几何
src/client/ui/state/workbench.ts       纯 reducer：目录上下文、窗口设置、焦点、去重、movePane、文档
src/client/ui/state/windowPresentation.ts          窗口自动标题/自定义标题展示
src/client/markdown/engine.ts          markdown-it 渲染、块边界、相对资源与链接解析
src/client/markdown/math.ts            本地 MathJax SVG 渲染、缓存与安全选项
src/client/markdown/mathRanges.ts      $...$/$$...$$ 源码范围识别
src/client/markdown/assets.ts          本地图片 hydration、链接分流与资源缓存
src/client/ui/editorTypography.ts      全局设置 → CSS 变量映射
src/client/ui/components/PdfViewer.tsx 本地 PDF.js 画布查看器
src/host/documents.ts                  只读文档读取、Office 转换缓存、PDF 内部资源
src/host/office.ts                     LibreOffice 检测、隔离临时目录、系统字体与转换
src/host/spreadsheets.ts               XLSX → 只读显示字符串
src/host/openDefault.ts                各平台默认应用命令（无 shell）
src/client/ui/panes/...                文件、Markdown 行内预览、文档/表格查看、图片、CodeMirror、xterm 终端
src/client/ui/styles.css               全量 DSH token 样式 + 零特异性原生排版隔离
tests/                                 状态、布局算法、样式、控制器、Host、文件、终端协议测试
docs/                                  目标、架构、状态、交接
```

验证摘要和所有已知限制见 [STATUS.md](docs/STATUS.md)。
