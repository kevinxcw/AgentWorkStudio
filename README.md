# Agent Work Studio

DeepSeek Harness 的用户级平铺式工作台插件。它不是独立的 Electron 应用，也不提供第二套 DSH 客户端：**DSH 的侧栏、会话、插件、技能、模型和工具审批全部保留**。在工作台模式下，插件接管 DSH 右侧主区域，把真实 Session、插件页面和本地文件/编辑/终端窗口组织进多个可切换的工作区。

> 当前版本：`0.4.0`，DSH Desktop `0.3.0-rc.4`。方向见 [PROJECT_GOAL.md](docs/PROJECT_GOAL.md)，实现见 [ARCHITECTURE.md](docs/ARCHITECTURE.md)，实测记录与边界见 [STATUS.md](docs/STATUS.md)，维护者请看 [HANDOFF.md](docs/HANDOFF.md)。

## 使用

1. 执行 `npm install && npm run build`。`out/` 是构建产物。
2. 在 DSH Desktop 的**插件 → 添加插件 → 本地目录**中选择这个仓库，启用 **Agent Work Studio**。也可由 DSH `plugin_manager` 安装本地目录。
3. DSH 左侧栏底部、设置上方有**「工作台模式」开关**。DSH 原生左侧栏保持原样。
4. 打开开关：右侧主内容区域完全由工作台接管。
5. 关闭开关：回到 DSH 原生主区域；再次打开时保留工作区、窗口布局和未保存缓冲。

### 工作区与窗口

- **工作区**是顶部标签；一个工作区可以在同一屏幕上平铺多个**窗口**（Session、插件页、文件目录、编辑器、终端）。非活动工作区保持挂载，切换标签不销毁内部状态。
- **顶部标签**可切换、双击重命名、关闭。至少保留一个工作区。「新工作区」创建一个真正的空白工作区并把它设为当前；之后在左侧点击 Session/插件，第一个窗口会占满它。空工作区也可通过引导按钮添加本地窗口，或把别处的窗口拖进来。
- **默认点击 Session 不再新建工作区**：如果同一 Session 已打开，只切回它所在的工作区，不重复创建。否则把它作为一个新窗口放入**当前工作区**，按几何评分选择一个现有窗口的一侧并压缩它。之后分隔线可拖动调整比例。
- **插件等原页面同样处理**：现有 `main` 页（如「插件」「分屏视图」等）第一次点击会平铺进当前工作区；重复点击只聚焦已有工作区，不再新增重复窗口。generic main bridge 仍在。
- **显式新工作区**：每个窗口标题栏右侧有「移到新工作区」按钮（方框外箭头图标）；它把该窗口从原工作区取出并创建只含此窗口的新工作区。顶部也可先点「新工作区」再点击 Session/插件。
- **跨工作区拖动**：拖动窗口标题栏左侧的把手。拖到另一个工作区标签上停留约 0.34 秒会切换过去；把指针移到目标窗口上，会显示目标将被压到哪一半的预览。右侧、左侧、上方、下方都支持：
  - 落点在目标窗口**右半区** → 目标窗口缩小占左半，被拖窗口填右半；
  - 左半、上半、下半对称处理；
  - 落在空白工作区任意位置 → 被拖窗口占满整个工作区；
  - 也可在同一工作区内拖到另一个窗口的一侧重新排列。
- 拖动层显示跟随指针的窗口题名浮签与四向预览；拖动中按 `Esc` 或取消指针会放弃移动，不改变布局。松开后目标窗口自身及其内容仍在，只是让出一半位置；源工作区少一个窗口，空了就保留为空白工作区。
- **拖动的保留范围**：窗口身份、真实 Session 绑定、Host PTY、已加载的文档/未保存文本和原生视图捕获都保留。因为窗口从一棵布局树移动到另一棵，React 子树会重新挂载：终端会回放 Host 输出缓冲，CodeMirror 的光标/撤销历史等组件瞬态可能重置，但文档内容不会丢。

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
- CodeMirror 语法高亮与 Ghostty 调色板在运行时从 DSH token 解析；没有固定 light/dark palette 或 one-dark。

### 文件、编辑器与终端

- **用户级根目录**：默认根为 `os.homedir()`；文件树懒加载 home 内目录，目录优先，支持刷新和隐藏标记。相对路径始终以 home 为根。
- **文本编辑器**：CodeMirror；支持纯文本、Markdown、代码和配置文件，未保存状态、保存按钮与 Cmd/Ctrl+S；同一路径的窗口共享文档缓冲区。
- **终端**：Ghostty VT/WASM 渲染真实 Host PTY，支持输入输出、尺寸变化和重启。终端由插件 Host 管理，以窗口的稳定 pane id 识别；模式关/开、拖动/重排只卸载和重挂 UI，不杀终端进程；重新打开后接管同一 shell 并回放输出。关闭对应窗口或删除工作区才释放 PTY。
- **状态保存**：工作区、窗口布局/比例、Session 目标、原生页面标识、文件路径、未保存文档缓冲持久化；临时展开不持久化。状态由插件 Host 原子写入文件。
- **版本迁移**：状态 schema 为 3。`0.2.0` 的 schema 1 和 `0.3.0` 的 schema 2 合法状态在 Host 读取或 controller boot 时无损迁移到 schema 3；schema 1 没有 mode 字段，默认关闭，schema 2 保留其 mode，已有页面/布局/文档原样保留。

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
- Client：Vite → `out/client/client.cjs` → `scripts/wrap-client.mjs` 包装为 DSH 的 `window.__ModuleLoader__.load({ id, factory })` 模块，写到 `out/client/client.js`。React 由 DSH 的模块表提供；Ghostty wasm 内联。
- 插件清单是根 `package.json`：`main`、`exports["./client"]`、`dsh.client`、`dsh.bundle.patch`、`engines.dsh: ^0.3.0-rc.4`；`cordis.patch.yml` 插入 Host 行。
- 本地目录安装会链接本仓库。改代码后重新运行构建，并刷新/重新启用 bundle 让 DSH 重新装载 Client 模块。没有后台 watch 进程。

### 本地覆盖变量

只用于开发/测试，不是产品设置：

- `WORKBENCH_PLUGIN_ROOT`：覆盖默认 `os.homedir()` 的根目录。
- `WORKBENCH_PLUGIN_STATE_DIR`：覆盖插件状态目录。
- `WORKBENCH_PYTHON`、`WORKBENCH_PTY_BRIDGE`、`SHELL`：选择 Python、终端桥脚本和 shell。

默认状态文件：`$DSH_HOME/agent-work-studio/workbench-state.json`；未设置 `DSH_HOME` 时为 `~/.dsh/agent-work-studio/workbench-state.json`。删除后重新加载会得到干净的默认画布（工作台模式初始为关）。不会保存 DSH 凭据。

## 明确边界

- **不是独立 App**：没有 Electron 主进程、BrowserWindow、webview 或第二个 DSH 连接。没有独立操作系统窗口；工作区和窗口全部位于 DSH 右侧主区域内。
- **主题一致不等于复制 DSH**：插件使用 DSH 的 token；DSH 原生插件页、会话页仍是原生组件。无权限时不读取/改写 DSH 的内部状态。
- **视图复用依赖当前 DSH client slot 实现**：会话通过 DSH 自己的 `conversation.content` 工厂装入每个窗口的 `SessionProvider`；其它原生 `main` 页面通过按版本适配的 live slot bridge 复用真实组件与授权 props。升级 DSH 后需复验；不是稳定的跨版本公共 SDK。
- **DSH 身份与权限是唯一边界**：Host route 需要当前 DSH 已认证 owner，不接受其他 peer。文件/终端操作由同用户 Node 进程执行，是产品路径校验而不是 OS 隔离沙箱。
- **文件边界**：绝对路径、`..` 越出、指向根外的符号链接、悬空写入目标会被拒绝；文本 >5 MB 或二进制不打开。文件树跳过符号链接条目；不是完整文件管理器，没有重命名、移动、删除、搜索、Git。
- **多 Session 并发**：多个 Session 窗口可同时打开并平铺在同一工作区或不同工作区，各自保留真实会话/滚动/输入状态；仍不是独立 OS 窗口。
- **拖动是布局移动，不是 React 实例保活**：移动后持久文档、Session/PTY 与主题/原生捕获保留，但局部临时 UI（光标、撤销栈、折叠状态）可能因重新挂载而重置。窗口内部具体应用若有未持久化的本地表单状态，也可能重置。
- **终端生命周期**：DSH Host 运行期间，切换模式/面板卸载/拖动不杀终端；关闭最后一个终端窗口、删除工作区、停用插件或 DSH 退出会释放进程。DSH 整进程重启后旧 shell 不跨重启保留，终端窗口会按需启动新 shell。
- **平台/版本**：只在 macOS DSH Desktop `0.3.0-rc.4` 验证；DSH Web profile、Windows/Linux、其他版本未验证。
- **文件管理/Office**：范围仍是 home 下浏览与纯文本/代码编辑；没有 Word/Excel 级编辑、协同编辑或完整 IDE。

## 代码布局

```text
cordis.patch.yml                       DSH bundle patch，插入 Host 行
locale/{zh,en}.json                    插件显示文本
icon.svg                               插件图标
src/host/index.ts                      Host 入口：同源 route、认证/owner gate
src/host/workbenchHost.ts              无传输依赖的 bootstrap/state/fs/pty 分发
src/host/files.ts                      home 内文件列目录、读写、越界校验
src/host/terminals.ts                  PTY 管理、输出缓冲、生命周期
src/host/stateStore.ts                 原子 JSON 状态存储 + 旧 schema 迁移
src/shared/types.ts                    schema 3、工作区/窗口/应用、SnapZone、文件、PTY 类型
src/shared/validateState.ts            结构校验与 schema 1/2 → 3 迁移
src/client/index.tsx                   Client apply：controller、style、bridge、slot 注册
src/client/workbenchController.ts      全局模式、Session 引用、保存、导航编排
src/client/nativeBridge.ts             捕获真实 DSH main 页面并转成工作台窗口
src/client/ui/WorkbenchPanel.tsx       工作区标签、自动/显式创建入口、拖动层、光标预览
src/client/ui/components/PageSurface.tsx            空工作区与布局树渲染
src/client/ui/components/PaneView.tsx               窗口标题栏、拖动把手、新工作区/拆分/展开/关闭
src/client/ui/components/WorkbenchModeToggle.tsx    左侧栏设置上方的模式开关
src/client/ui/components/SessionWindow.tsx          每个 Session 的 DSH Provider 窗口
src/client/ui/components/NativePageWindow.tsx       原生 DSH 页面窗口
src/client/ui/windows/SessionConversationView.tsx   嵌入式真实会话内容（conversation.content）
src/client/ui/state/layout.ts          split/移除/四向 dock、自动放置评分、指针落点与预览几何
src/client/ui/state/workbench.ts       纯 reducer：自动打开、去重、跨工作区 movePane、文档缓冲
src/client/ui/panes/...                文件、CodeMirror、Ghostty 与主题解析
src/client/ui/styles.css               全量 DSH token 样式 + 零特异性原生排版隔离
tests/                                 状态、布局算法、样式、控制器、Host、文件、终端协议测试
docs/                                  目标、架构、状态、交接
```

验证摘要和所有已知限制见 [STATUS.md](docs/STATUS.md)。
