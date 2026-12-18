# Agent Work Studio

DeepSeek Harness 的用户级工作台插件。它不是一个独立的 Electron 应用，也不提供第二套 DSH 客户端：DSH 继续负责侧栏、会话、插件、技能、模型和工具审批；工作台只在 DSH 全局面板中增加一个**「工作台」**入口，在 DSH 自己的主区域内提供一个以用户 home 为根的文件、文本编辑、终端和分屏画布。

> 当前版本：`0.2.0`，DSH Desktop `0.3.0-rc.4`。方向与实现见 [PROJECT_GOAL.md](docs/PROJECT_GOAL.md)、[ARCHITECTURE.md](docs/ARCHITECTURE.md)，已实测范围和限制见 [STATUS.md](docs/STATUS.md)，维护者请看 [HANDOFF.md](docs/HANDOFF.md)。

## 使用

1. 确认已经执行 `npm install && npm run build`，`out/` 已生成。
2. 在 DSH Desktop 的**插件 → 添加插件 → 本地目录**中选择这个仓库目录，然后启用 **Agent Work Studio**。也可用 DSH 的 `plugin_manager` 工具安装本地目录；本机开发时安装结果是 `application: applied`。
3. DSH 左侧全局面板会出现「工作台」按钮（`sidebar.panellist`）。点击它，主区域切换到工作台。
4. 点击其他原生面板（如「插件」）或任意会话，DSH 原生界面继续工作；再点「工作台」回到之前的画布。

**不要再用旧的 Electron 启动方式**：根提交 `dab3564` 保存了重构前的独立 App；当前 `package.json` 的入口和 `exports` 已经是 DSH 插件。

### 工作台里能做什么

- **用户级根目录**：默认 `os.homedir()`，主页面标题旁显示实际路径。文件树可在 DSH 内部懒加载 home 下任何目录。
- **文件管理基础能力**：懒加载目录、目录优先排序、显示/隐藏标记、刷新、点击文件打开。相对路径始终以 home 为根。
- **文本编辑器**：CodeMirror；支持纯文本、Markdown、代码和配置文件，未保存标记、保存按钮和 Cmd/Ctrl+S；同一路径的多个编辑器窗格共享缓冲区。
- **终端**：Ghostty VT/WASM 渲染真实 PTY 输出，支持输入、窗口大小变化和重启。终端由插件 Host 管理，按工作台窗格 id 识别；工作台面板被 DSH 切换到后台而卸载时，终端进程仍保留，重新进入后接管同一终端并回放尚在缓冲区内的输出。
- **初始版的工作画布**：顶部页面标签，新增/重命名页面，页面内横向/纵向拆分窗格、拖动分隔条、双击重置比例、临时展开/收起（Esc 收起）。每页至少保留一个窗格。
- **保持挂载的工作视图**：同页其他页面保持挂载，只切换可见性；切页、切到 DSH 原生会话后再回来，文件、编辑器和终端不因重渲染丢失。
- **状态保存**：页面、窗格布局、文件路径、文档未保存缓冲、布局比例持久化；临时展开状态不持久化。状态保存在插件自己的 Host 文件中，见下。

### DSH 自己负责的部分

以下界面已从工作台删除，**不再复制**：

- 会话列表、会话内容、会话创建、模型/上下文/工具审批：使用 DSH 左侧栏和原生会话区；
- 插件包列表与插件启停：使用 DSH 原生 **插件** 面板；
- 技能发现、技能面板与 `/skill` 调用：使用 DSH 原生界面；
- 连接地址、token、cookie、受管 DSH 进程、自动探测、自动启动：工作台运行在 DSH Host 内，直接继承当前 Host，不再有自己的 DSH 连接设置；
- DSH 原生以外的多窗口：工作台只保留自己主面板内部的**页面**，没有全局窗口条，也没有每个会话/插件/技能一个窗口。

## 开发

需要 Node.js、npm，以及本机可用的 Python 3（真实终端桥接 `resources/pty_bridge.py` 使用标准库 `pty`）。

```sh
npm install
npm run typecheck
npm test
npm run build
```

- Host：`tsc -p tsconfig.host.json` → `out/host/*.js`、`out/shared/*.js`，ESM。
- Client：Vite → `out/client/client.cjs`；`scripts/wrap-client.mjs` 将它包装成 DSH 的 `window.__ModuleLoader__.load({ id, factory })` 模块，写入 `out/client/client.js`。`react`、`react/jsx-runtime` 留给 DSH 的模块表，不重复打包；Ghostty 的 VT wasm 内联到客户端 bundle，避免依赖额外静态资源路由。
- 插件清单是根 `package.json`：`exports["./client"]`、`dsh.client`、`dsh.bundle.patch`、`engines.dsh: ^0.3.0-rc.4`；`cordis.patch.yml` 插入一个 Host 行。
- 本地目录安装会链接本仓库。重新构建后让 DSH 重新加载 bundle（可重新打开面板/刷新页面；任何时候都可以从工作台切回 DSH 会话确认原界面未受影响）。没有后台 watch 进程；需要自动重建时可自己运行 Vite 的 watch 模式。

### 本地覆盖变量

这些只用于开发/测试，不是产品设置项：

- `WORKBENCH_PLUGIN_ROOT`：覆盖默认 `os.homedir()` 为另一个隔离根目录。
- `WORKBENCH_PLUGIN_STATE_DIR`：覆盖插件状态目录。
- `WORKBENCH_PYTHON`、`WORKBENCH_PTY_BRIDGE`、`SHELL`：选择 Python、终端桥脚本和 shell。

状态默认写到 `$DSH_HOME/agent-work-studio/workbench-state.json`；未设置 `DSH_HOME` 时回退到 `~/.dsh/agent-work-studio/workbench-state.json`。这是插件画布状态，不是 DSH profile 配置；不会保存 DSH 登录信息。删除这个状态文件后重新打开「工作台」会得到干净的初始画布。

## 明确边界

- **不是独立 App**：没有 Electron 主进程、没有 BrowserWindow、没有 webview 会话窗口；工作台 UI 只通过 DSH 的 `sidebar.panellist` 和 `main` slot 存在。
- **DSH 身份与权限是唯一边界**：Host 路由要求 DSH 已认证的 `owner`；不引入第二套登录 token。UI 插件本身不能直接读文件或开进程，文件/终端由一个明确的 Host 半部承接。
- **文件边界**：所有路径相对 home；拒绝绝对路径、`..` 越出、指向根外的符号链接与悬空写入目标；超过 5 MB 的文本、二进制文件不打开。文件树目前只列普通目录和普通文件，符号链接条目会跳过。它是"浏览目录 + 改文件"，不是完整文件管理器（没有重命名/移动/删除/搜索/Git）。
- **编辑器范围**：纯文本/Markdown/代码/配置；没有 Word/Excel 级编辑、协同编辑或完整 IDE。
- **多窗口取舍**：初始产品的单窗多页面/嵌套分屏保留；用户级重构里的工作台会话/插件/技能窗口和顶栏窗口模型已按计划删除。不能通过纯 UI 插件创建独立操作系统窗口。
- **终端生命周期**：DSH Host 运行期间，面板卸载不会杀终端；关闭对应工作台窗格、停用插件或 DSH 退出会释放进程。DSH 重启后布局恢复，但之前的 shell 进程不会跨 Host 重启保留，终端窗格会按需启动新 shell。
- **DSH 原生并行**：要让会话和工作台同时可见时，使用 DSH 自身的布局/分屏/右栏能力；本插件不把原生会话嵌进自己的工作画布，也不改写 DSH 的布局或 DOM。
- **版本**：slot 名称、props 和客户端模块机制属于正在快速演进的 DSH 内部接口；本版仅对 DSH `0.3.0-rc.4` 实测并声明 `^0.3.0-rc.4`。

## 代码布局

```text
cordis.patch.yml                 DSH bundle patch，插入 agent-work-studio Host 行
locale/{zh,en}.json              DSH 插件标题与说明
icon.svg                         插件图标
src/host/index.ts                DSH Host 入口：注册同一 Host 的 /agent-work-studio/api
src/host/workbenchHost.ts        路由无关的业务分发（bootstrap/state/fs/pty）
src/host/files.ts                home 内文件列目录、读写和越界校验
src/host/terminals.ts            PTY 进程、输出缓冲和生命周期
src/host/stateStore.ts           原子 JSON 状态存储
src/client/index.tsx             Client 入口：注册 sidebar.panellist 与 main
src/client/ui/WorkbenchPanel.tsx 工作台主面板：读取、保存、页面标签和状态
src/client/ui/...                页面/窗格/编辑器/终端界面和 reducer
src/shared/types.ts              共享状态、文件、PTY 类型
src/shared/validateState.ts      Host 与 Client 共用状态结构校验
tests/                           Workbench、文件边界、Host API、状态、终端协议测试
docs/                            目标、架构、已测状态和维护交接
```

## 验证摘要

2026-12-18 在真实 DSH Desktop `0.3.0-rc.4` 上由本地目录安装并验证了：插件行 applied、DSH 原生侧栏新增「工作台」而不替换原生面板、home 文件真实列目录、打开真实文件、编辑并保存后磁盘内容一致、Ghostty 终端输入 `printf 'AWS_TERM_OK\n'` 输出正确、新增页面、切回原生会话再返回后页面/文档/运行中的终端恢复。测试 23/23 通过，类型检查和构建通过。

这只覆盖 macOS 上的 DSH Desktop；DSH Web profile 与本机的其他 DSH 版本未测试。详细命令、证据和未验证项见 [STATUS.md](docs/STATUS.md)。
