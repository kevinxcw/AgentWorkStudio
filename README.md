# Agent Work Studio

基于 DeepSeek Harness 的用户级本地桌面工作台：不绑定某个项目工作区，默认从**用户目录**启动；由工作台自己管理窗口，把 DSH 会话、插件、技能以及本地文件、编辑器和终端放进同一个桌面 App。

产品目标见 [docs/PROJECT_GOAL.md](docs/PROJECT_GOAL.md)，实现结构见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)，已验证范围与边界见 [docs/STATUS.md](docs/STATUS.md)，交接信息见 [docs/HANDOFF.md](docs/HANDOFF.md)。

**当前状态：用户级多窗口重构已实现并通过单元测试、构建和真实 Electron 端到端测试（2026-12-18）。**

## 现在能做什么

- **全局侧栏是入口，不是固定窗格**：左侧列出连接的 DSH Host 上的真实会话、插件包和可用技能；打开一个条目会创建或聚焦一个属于它的独立窗口，顶部窗口标签可切换和关闭。
  - 点击会话 A 创建会话 A 的窗口；点击会话 B 再创建 B 的窗口。A 不关闭、不重载；切换窗口只改可见性，两个 DSH Web 客户端各自保持输入、滚动和会话上下文。
  - 每个会话窗口使用独立的内存 Electron partition，并由受控 preload 写入所属 `sessionId`；不会争抢 DSH 自己的 `dsh.sessions.current`。
  - 点击插件包打开它的实时管理/配置页面，显示当前启用/停用、组合包说明、插件条目的运行状态，并可调用 DSH 自己的插件管理器启停。
  - 点击技能打开 `/name` 技能窗口，显示说明、调用方式和提供者的 `SKILL.md`。普通 DSH 技能不是独立后台任务，也不是一定自带交互界面；真正使用它仍在会话输入框中调用。
- **工作台设置弹窗**：侧栏底部“设置”或顶栏齿轮打开，可编辑 DSH Host 地址/登录链接、自动检测、启动或停止受管 DSH、自动启动偏好。关闭设置不丢失打开的窗口。
- **用户目录级本地能力**：默认根目录是 `os.homedir()`，不再要求先选择项目工作区；文件树、编辑器、终端仍保留并组合在“主页”窗口中。主页里仍可新建和命名页面，临时展开窗格、拖动分隔条、文件共享未保存缓冲和真实 Ghostty PTY 能力保留。
- **状态和设置持久化**：打开的窗口类型及目标（会话 id、插件包名、技能名）、活动窗口、主页布局、文档缓冲和 DSH 连接状态写入本机状态文件。重启后重新绑定目标会话；不把已关闭或不可用的外部 DSH URL 静默覆盖。

## 运行

已在 macOS、Node 26.8.2、Electron 45 上验证。需要 Python 3（终端 PTY 桥接只用标准库）。

```bash
npm install
npm run build
npm start
```

正常启动默认以当前用户的 home 目录为根；没有 `WORKBENCH_DSH_URL` 时会探测并准备本机 DSH。开发/测试用 `WORKBENCH_WORKSPACE` 可以把根目录定向到隔离目录，不影响正常用户启动。

### DSH Host 与实时状态

工作台把 **DSH Host 当作唯一状态来源**，现在通过两种方式使用它：

1. **连接已有的 DSH Host**：设置里粘贴带登录 token 的本机回环地址（或 `WORKBENCH_DSH_URL`）。工作台作为第二个已认证客户端，向它发 `/api/session/list`、`/api/skills/list`、`/api/pluginManager/listPlugins`、`/api/pluginManager/listBundles` 等 DSH 自己使用的 Remote，并用同一 Host 提供的 DSH Web 页面渲染每个会话窗口。插件启停、会话与技能目录以及会话内容都读写这一个 Host；侧栏约每 6 秒重新读取，窗口内由 DSH 原生实时连接更新。
2. **由工作台启动受管 DSH Web**：没有可用连接时，默认调用已安装的 `dsh web --no-open --port 0`，读取它打印的本机带 token 入口并在应用退出时停止。此模式使用正常的 DSH home 规则（`DSH_HOME` 或默认 `~/.dsh`）。

本机回环限制仍适用于工作台连接和 webview：`127.0.0.1`、`localhost`、`::1`。token 只存在于本机状态、主进程内存和受控 webview 加载中，不进入日志或测试夹具。

### 必须知道的 DSH 边界

- **DSH 按 profile 隔离插件和设置。** 自动启动的 `dsh web` 是 `web` profile；在 DSH Desktop 的 `desktop` profile 里配置的第三方插件不会因为共享同一个 `~/.dsh` 就自动出现在独立 `dsh web` 中。当前机器上 `web` profile 只有基础包，而 `desktop` profile 有一组本地/第三方插件。工作台显示的是**它实际连接的那个 Host** 的插件；要展示 Desktop 已配置的插件，必须连接那个 Host，而不是另起一套。
- **DSH Desktop 主进程的私有凭据不可复用。** 安装版文档明确说明 `dsh-host-authentication-desktop` 的 cookie 只属于 Desktop 与它拥有的 Host。DSH 官方 Web 客户端支持用登录链接/配对让另一个浏览器加入同一 Host，但 Desktop 窗口会省略“远程连接”入口。因此从 Desktop Host 获取一个工作台可用的已认证连接，需要该 Host 以现有官方远程连接能力对外提供登录链接，或增加 DSH 侧的配套插件/后续上游支持；仅靠工作台外部代码不能安全地读取 Desktop 私有凭据，也不能在与其分离的进程里实现真正的双向内存状态同步。
- 所以当前实测是**同一个受管 DSH Host 内的完整同步**：打开会话窗口、两个独立会话客户端、插件启用/停用往返、技能读取、设置弹窗和重启后重新绑定均通过。**没有声称已经与正在运行的 DSH Desktop 私有 Host 同步，也没有改动真实 `~/.dsh` 做实测**；测试全部使用 `.tmp/smoke/` 的隔离 `DSH_HOME`。
- **插件页面能力取决于插件自己。** DSH 插件包可能提供客户端页面、仅提供设置字段，或只有 Host 能力；工作台展示 Host 给出的真实状态与启停，不凭空为无 UI 插件生成界面。受 profile 管理的只读内置条目保持只读。
- **弹窗分层承载。** DSH 页面内的原生弹窗（审批、模型引导、插件弹层）在所属会话窗口里显示；工作台自己的设置是应用内的模态弹窗。DSH 页面通过 `window.open` 发出的本机网页弹窗会被工作台拦截为沙箱子窗口；系统文件选择器/系统账号登录/原生 Electron 弹窗不会伪装成网页嵌入。
- **技能与插件是不同东西。** 插件/技能列表来自同一 Host；普通 skill 是 Agent 指令与资源，没有可独立运行的生命周期。技能窗口是只读说明/资源查看，不会启动第二个 Agent 或模型会话。

### 其他边界

- DSH 的会话仍属于某个 DSH Workspace，已有会话保留自己的 cwd。工作台不再把某一个项目当成整个应用边界，但不会替 DSH 改掉其会话目录或权限模式。
- 会话窗口通过受控样式隐藏 DSH 自己的侧栏，保留 DSH 的原生聊天主体与插件 UI；依赖 DSH Web 0.3.0-rc.4 的布局结构。DSH 升级后嵌入适配可能需调整。
- 本地编辑器仍只处理文本 ≤ 5 MB、UTF-8；未保存缓冲保存在状态文件，外部同时写入不自动合并。没有完整的文件管理、Git、安装器或代码签名。
- Ghostty 仍指 `ghostty-web` 0.4.0 的 Ghostty VT WebAssembly 引擎加主进程 Python PTY 桥，不是原生 Ghostty.app 内嵌。

## 验证

```bash
npm test             # 38 个单元测试
npm run typecheck
npm run build
npm run test:smoke   # 先 build；真实 Electron 端到端
```

`scripts/smoke.mjs` 在隔离 `DSH_HOME` 启动一个真实 DSH 种子 Host 创建两个命名会话，再让构建后的工作台自动启动自己的受管 Host，验证：

- Home 用户目录级窗口、文件编辑保存、临时展开、滚动/几何保持；
- 侧栏真实显示 2 个会话、实时插件状态和技能；
- 点击两个会话得到两个独立 DOM webview/partition，分别锁定各自的 `sessionId`，切换不丢失；
- 点击插件包打开独立管理页，通过 DSH RPC 启用再停用，侧栏与 Host 同步变化；
- 点击 DSH 技能读取并显示 `SKILL.md`；
- 设置以模态弹窗打开并可编辑/检测；
- 关闭应用受管子进程退出，重新启动获得新 PID 和 token；恢复 5 个窗口并仍把两个会话窗口绑定到各自原会话 id。
- PTY 可用的环境里还会通过真实 shell 执行终端命令。受限沙箱阻止 `/dev/ptmx` 时终端断言会跳过；`WORKBENCH_SMOKE_REQUIRE_PTY=1` 可把它变成硬失败。Chromium 沙箱受限的自动化环境可加 `WORKBENCH_SMOKE_NO_SANDBOX=1`。

测试不会修改用户真实 `~/.dsh`、DSH profile 或 `~/.dsh/.credentials.yaml`。若显式设置 `WORKBENCH_SMOKE_DSH_URL` 则测试该外部 Host 并跳过受管启动/种子会话断言。

## 代码结构

```text
src/main/index.ts              Electron 主进程、受限文件 API、webview 安全与受管弹窗
src/main/dshManager.ts         查找 dsh、启动/停止受管 dsh web、就绪 URL 与脱敏
src/main/dshProbe.ts           受限回环探测
src/main/dshClient.ts          已认证 DSH JSON RPC 客户端：会话/插件/技能目录与插件启停
src/main/dshIpc.ts             DSH 状态、目录、插件与技能 IPC
src/preload/index.ts           最小工作台 contextBridge
src/preload/dshWindow.ts       DSH 窗口目标会话 bootstrap（不暴露 IPC/Node）
src/renderer/src/App.tsx       全局连接、目录刷新、窗口与设置编排
src/renderer/src/components/   TopBar 窗口标签、AppSidebar、WindowSurface、主页窗格、设置
src/renderer/src/panes/        DSH 会话窗口、插件窗口、技能窗口、文件/编辑器/终端
src/renderer/src/state/        schema 1 状态（新增 windows/activeWindowId）、布局、迁移
scripts/smoke.mjs              真实 Electron + 真实 DSH Host 端到端验证
tests/                         状态/窗口、DSH 探测/生命周期、认证 RPC 客户端
docs/                          目标、架构、状态、交接与资源
```
