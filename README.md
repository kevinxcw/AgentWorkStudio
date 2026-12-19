# Agent Work Studio

DeepSeek Harness 的用户级工作台插件。它不是一个独立的 Electron 应用，也不提供第二套 DSH 客户端：**DSH 的侧栏、会话、插件、技能、模型和工具审批全部保留**。在工作台模式下，插件接管 DSH 右侧主区域，把会话、插件页面和本地文件/编辑/终端统一放进可切换的工作台窗口。

> 当前版本：`0.3.0`，DSH Desktop `0.3.0-rc.4`。方向见 [PROJECT_GOAL.md](docs/PROJECT_GOAL.md)，实现见 [ARCHITECTURE.md](docs/ARCHITECTURE.md)，实测记录与边界见 [STATUS.md](docs/STATUS.md)，维护者请看 [HANDOFF.md](docs/HANDOFF.md)。

## 使用

1. 执行 `npm install && npm run build`。`out/` 是构建产物。
2. 在 DSH Desktop 的**插件 → 添加插件 → 本地目录**中选择这个仓库，启用 **Agent Work Studio**。也可由 DSH `plugin_manager` 安装本地目录。
3. DSH 左侧栏底部、设置上方有**「工作台模式」开关**。DSH 原生左侧栏保持原样。
4. 打开开关：右侧主内容区域完全由工作台接管。
5. 关闭开关：回到 DSH 原生主区域；再次打开时保留工作台窗口和布局。

### 工作台模式

- **工作台是一层全局模式，不是侧栏中的另一个页面。** 原来的「工作台」普通面板入口已经移除。
- **窗口条**：顶部标签代表各工作台窗口，可切换、双击重命名、关闭，或点「新窗口」创建一个只有文件目录的空白窗口。
- **点击 Session**：开启模式下，在左侧栏点击任意真实会话，会在右侧新建一个工作台窗口，承载这个会话的真实 DSH 对话、输入框、流式消息、工具调用与审批交互。
- **多 Session**：点击不同 Session 会得到不同工作台窗口，彼此同时打开。再次点击已经打开过的 Session 只聚焦已有窗口，不重复创建。
- **插件与其它原生面板**：点击左侧栏的「插件」「分屏视图」「自动化任务」「代码评审」「Agents」等原本会切换右侧主区域的入口，会在工作台里打开对应 DSH 页面窗口；同一个页面只保留一个窗口，重复点击聚焦它。未在此列出的，只要有已注册的 DSH `main` 页面，也走同一条窗口路径。
- **回到原生**：关闭模式开关或点工作台顶栏的「退出模式」，回到原生 DSH 主区域。切换模式不会关闭工作台窗口、不会清掉布局，也不会释放工作台保留的 Session 引用。
- **窗口内的分屏**：原有文件管理器 / CodeMirror 编辑器 / Ghostty 终端窗格、嵌套拆分、拖动比例、双击重置、临时展开（Esc 收起）继续保留。Session 与插件窗口各自占据一个工作台窗口，也可在它的窗格「拆分」菜单里插入文件、编辑器或终端窗格。多 Session 以多个窗口标签并存，不是把两个 Session 并排放进同一个窗格。
- **主题**：工作台外壳、窗口条、窗格、编辑器、终端和 DSH 原生页面统一使用 DSH 当前主题的 `--dsw-alias-*` / `--dsh-*` 语义 token，跟随 DSH 的浅色/深色与配色方案。编辑器语法高亮和 Ghostty 调色板也在运行时从 DSH token 解析。

### 文件、编辑器与终端

- **用户级根目录**：默认根为 `os.homedir()`；文件树懒加载 home 内目录，目录优先，支持刷新和显示隐藏标记。相对路径始终以 home 为根。
- **文本编辑器**：CodeMirror；支持纯文本、Markdown、代码和配置文件，未保存状态、保存按钮与 Cmd/Ctrl+S；同一路径的窗口共享文档缓冲区。编辑器语法颜色跟随 DSH 主题。
- **终端**：Ghostty VT/WASM 渲染真实 Host PTY，支持输入输出、尺寸变化和重启。终端由插件 Host 管理，用工作台 pane id 识别；工作台模式关闭/重开只卸载和重挂 UI，不杀终端进程；重新打开后接管同一 shell 并回放输出缓冲区。关闭对应终端窗格才释放 PTY。
- **状态保存**：窗口、窗格布局、比例、Session 目标、原生页面标识、文件路径、未保存文档缓冲持久化；临时展开不持久化。状态由插件 Host 原子写入文件。
- **版本迁移**：状态 schema 为 2。`0.2.0` 的 schema 1 状态在 Host 读取或 controller boot 时迁移为 schema 2，并默认关闭工作台模式，原有主页/文件/终端布局保留。

### DSH 继续负责的部分

- 会话列表、当前会话、消息历史、输入框、待处理交互/审批、模型/上下文设置由 DSH 原生逻辑负责；工作台窗口只提供真实的 DSH 视图载体，不复制聊天 UI。
- 插件包的安装、启停、配置与插件页面由 DSH 原生插件管理负责；工作台显示的是 DSH 渲染的真实页面组件。
- 技能、工具、设置、系统对话框使用 DSH 原生界面。左侧栏的导航和视觉仍由 DSH 管理。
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

- **不是独立 App**：没有 Electron 主进程、BrowserWindow、webview 或第二个 DSH 连接。没有独立操作系统窗口；这里的多窗口是 DSH 主区域内的窗口标签。
- **主题一致不等于复制 DSH**：插件使用 DSH 的主题 token；DSH 原生的插件页、会话页仍是原生组件。无权限时不读取/改写 DSH 的内部状态。
- **视图复用依赖当前 DSH client slot 实现**：会话通过 DSH 自己的 `conversation.content` 工厂装入每个窗口的 `SessionProvider`；其它原生 `main` 页面通过一个按版本适配的 live slot bridge 复用真实组件与它的授权 props。升级 DSH 后需复验；这不是稳定的跨版本公共 SDK。
- **DSH 身份与权限是唯一边界**：Host route 需要当前 DSH 已认证 owner，不接受其他 peer。文件/终端操作由同用户 Node 进程执行，是产品路径校验而不是 OS 隔离沙箱。
- **文件边界**：绝对路径、`..` 越出、指向根外的符号链接、悬空写入目标会被拒绝；文本 >5 MB 或二进制不打开。文件树跳过符号链接条目；不是完整文件管理器，没有重命名、移动、删除、搜索、Git。
- **多 Session 并发**：多个 Session 窗口可同时打开并保留会话/滚动；它们排在同一工作台窗口条内按标签切换，不是两个独立 OS 窗口，也不是 DSH 原生 side-by-side 分屏的替代品。
- **终端生命周期**：DSH Host 运行期间，切换模式/面板卸载不杀终端；关闭窗格、停用插件或 DSH 退出会释放进程。DSH 整进程重启后旧 shell 不会跨重启保留，终端窗格会在需要时启动新 shell。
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
src/shared/types.ts                    schema 2、窗口/应用、文件、PTY 类型
src/shared/validateState.ts            结构校验与 schema 1→2 迁移
src/client/index.tsx                   Client apply：controller、style、bridge、slot 注册
src/client/workbenchController.ts      全局模式、窗口/Session 引用、保存、导航编排
src/client/nativeBridge.ts             捕获真实 DSH main 页面并转成工作台窗口
src/client/ui/WorkbenchPanel.tsx       工作台窗口条与主面板
src/client/ui/components/WorkbenchModeToggle.tsx  左侧栏设置上方的模式开关
src/client/ui/components/SessionWindow.tsx        每个 Session 的 DSH Provider 窗口
src/client/ui/components/NativePageWindow.tsx     原生 DSH 页面窗口
src/client/ui/windows/SessionConversationView.tsx 嵌入式真实会话内容（conversation.content）
src/client/ui/panes/...                文件、CodeMirror、Ghostty 与主题解析
src/client/ui/state/workbench.ts       纯 reducer、窗口模型、文档缓冲
src/client/ui/styles.css               全量 DSH token 样式
tests/                                 状态、控制器、Host、文件、终端协议测试
docs/                                  目标、架构、状态、交接
```

验证摘要和所有已知限制见 [STATUS.md](docs/STATUS.md)。
