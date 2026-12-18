# 架构（用户级多窗口）

> 更新：2026-12-18。本文描述当前实现；旧版“选择工作区 + 固定 DSH 窗格裁剪”的说明已被取代。

## 总览

Agent Work Studio 是一个 Electron + React 桌面 App。正常启动以 `os.homedir()` 为默认目录（仅开发/测试可用 `WORKBENCH_WORKSPACE` 覆盖），不把某个项目当作应用边界。工作台负责自己的窗口、布局和本地状态；DSH Host 负责会话、模型上下文、插件、技能目录、工具审批等共享状态。

```text
Electron 主进程
├─ state JSON + 文件系统（根目录为 home 或测试覆盖）
├─ 受管 dsh web 子进程：探测/启动/就绪 URL/停止
├─ DshHostClient
│    ├─ 用 DSH 浏览器 launch-token 换 cookie（仅主进程内存）
│    └─ /api/* 的 client-request RPC：
│       session/list、skills/list、pluginInventory/list、
│       pluginManager/listPlugins、listBundles、setPluginEnabled、setBundleEnabled
├─ IPC / preload API（WORKBENCH_DSH_URL 等只传给主进程能力）
└─ Electron webview 安全：受管 partition + 目标会话 preload

Renderer (React)
├─ TopBar：主页/会话/插件/技能窗口标签 + 活动窗口 + 设置入口
├─ AppSidebar：从 DSH Host 目录读取真实会话、插件包、技能
├─ WindowSurface：所有打开窗口保持挂载，只切换可见性
│   ├─ HomeWorkspace：可切换页面，内含文件树/CodeMirror/终端分屏
│   ├─ DshSessionWindow：每个会话一个独立 DSH Web 客户端
│   ├─ DshPluginWindow：实时插件组合包/条目状态与启停
│   └─ DshSkillWindow：技能元数据与 SKILL.md 来源
├─ DshDialog：工作台设置模态弹窗（连接与自动准备）
└─ workbench reducer：文档、布局、窗口及 DSH 连接状态
```

## 用户目录与本地状态

- 正常启动忽略旧的项目 `workspaceRoot` 并从 home 开始；旧状态若根不同或没有 `windows` 则创建一个新的首页状态，同时尽量保留原 DSH 连接配置。
- 文件 API 仍限制在所选根目录内（正常即 `$HOME`），拒绝越界符号链接；这不再是“项目工作区”，而是用户级 App 的主目录范围。renderer 没有直接 `fs` 权限。
- 主页内的文件路径以 home 为相对根；编辑器缓冲键为相对路径，默认环境中即用户目录相对路径。文档在主页页面切换、窗口隐藏/恢复之间共享。
- PTY 初始 cwd 来自根目录；窗口隐藏但未销毁时终端继续运行，应用退出时由主进程清理。
- 状态 schema 仍为 1（新字段向后兼容）：`WorkbenchState` 新增 `windows: WorkWindow[]`、`activeWindowId`。
  - `WorkWindow { id, kind: 'home'|'session'|'plugin'|'skill', title, targetId }`。
  - `targetId` 分别为 `home`、DSH session id、插件 bundle package name、技能 name。
  - `expandedPaneId` 仍只是临时展示状态，不进持久化。

## 窗口模型

- 同一类型+目标的已打开窗口会聚焦而不是重复创建；打开另一个目标总会新增一个窗口且不关闭其他窗口。主页窗口不可关闭。
- `WindowSurface` 将每个窗口固定挂载在同一个容器，只通过 CSS 显示活动窗口并设置 `inert`/`aria-hidden`。因此切到插件/设置后回到会话，DSH webview 不重载、草稿和滚动状态保留。
- 关闭会话窗口会销毁对应 webview 客户端并终止该视图的订阅；不会停止 DSH Host 或删除 Host 上的会话。关闭插件/技能窗口不影响其他窗口。
- 重启后按目标重建窗口：会话目标原 `sessionId` 在新 Host token 下重新选中；插件和技能按名称重新从 Host 目录解析。

## DSH Host 连接与实时状态

### 受管 Host

主进程 `DshManager` 查找 `WORKBENCH_DSH_BIN`/PATH/应用包自带 CLI，启动 `dsh web --no-open --port 0`，从 stdout 读取带 token 的回环入口，移除外层 Harness 环境变量；token 不进日志/诊断。应用退出时先 SIGTERM，宽限后 SIGKILL。外部手动 URL 永不被停止/覆盖。首次正常启动会在用户 DSH home 初始化 `web` profile（遵守 DSH 自己的规则）。

### DSH JSON RPC 客户端

`src/main/dshClient.ts` 只接受 loopback HTTP(S) URL。它 GET 带 token 的地址获取 `Set-Cookie`，cookie 仅保存在主进程 map；之后向 `/api/<namespace>/<method>` POST：

```json
{ "type": "client-request", "rpcId": "workbench-1", "method": "session/list", "payload": { "args": { "_request": {} } } }
```

解析 `server-response.result.ok/value`。遇到 401 清 cookie 重新做 token 交换一次。主要调用：

- `session/list` `_request: {}` -> Session 摘要；标题取 `projections.values.title`，空会话显示“新会话”，并读 updatedAt/running/cwd。
- `skills/list` `request: { sessionId }` -> 最近的非空会话组合下用户可调用技能；Host 没有可用会话/组合时安全降级为空。
- `pluginManager/listPlugins`、`listBundles` -> 平铺插件条目和组合包；本地化标题/说明取 zh 再 en。插件 `active` 由 `fiberPhase === 'active'` 得到；只读原因随数据传到 UI。
- `pluginManager/setPluginEnabled` `{ id, enabled }`、`setBundleEnabled` `{ name, enabled }` -> DSH 自己写 profile 并热应用；失败对象/`application: failed` 作为错误返回 UI，不做假本地切换。
- `skills` 的 `path` 仅在请求读取时由主进程读取 `.md`（≤512 KB），renderer 不直接读任意路径。

侧栏连接成功时立即读目录并通过使用 `refreshCatalog` 每约 6 秒重读一次（外部 DSH 端改动因而可在一个刷新周期内进入侧栏）；插件操作后立即刷新并通过请求序号丢弃过期响应。侧栏窗口列表与 DSH 原生窗口的聊天更新由各自连接负责：会话 webview 使用 DSH 自己的实时事件流，插件窗口读取重启后的 Host 状态。

### 为什么不是“另开一个 Host 就算同步”

DSH 按 profile 组合插件和设置。自动启动的 `dsh web` 用自己的 `web` profile，和 DSH Desktop 的 `desktop` profile 是不同运行时。即便共享 `$DSH_HOME`，进程内插件状态、热应用、审批与已加载会话也不共享。真正的双向同步要求工作台是**同一个 Host** 的另一个已认证客户端。

DSH Web 官方有“第二个浏览器用登录链接或配对加入同一 Host”的能力，但 Desktop 使用只属于它和其子 Host 的私有 cookie；Desktop 窗口不显示 Remote connection。因此当前工作台：
- 对用户提供/获取到的同一个 Host 登录链接可用上述 RPC 与原生 Web 客户端实时同步；
- 自己的受管 Host 是完整测试与默认可用的路径；
- 不能安全读取 Desktop 私有凭据；要与 Desktop 自身 Host 互操作需 DSH 侧提供公开客户端连接或配套插件，这不在当前工作台外部代码能独立保证的范围内。UI 和文档都不声称这一点已经成立。

## 会话窗口

- 每个会话一个 `<webview>`：URL 为当前带 token 的 DSH 地址加 `workbenchSession=<id>`；partition 为 `dsh-win-<windowId>`，不持久化，不同窗口不共享 localStorage/cookie 会话选择。
- 主进程 `will-attach-webview` 删除任何调用方提供的 preload，强制 `contextIsolation`、`sandbox`、无 Node、webSecurity，并只允许本机回环 URL 和 `dsh-win-*` partition；仅然后挂载受控 `out/preload/dshWindow.js`。
- 该 preload 在 DSH 客户端脚本前把 URL 参数指定的 `sessionId` 写入本窗口 partition 的 `dsh.sessions.current`。它不暴露 contextBridge API/IPC。DOM-ready 后 renderer 通过 `executeJavaScript` 注入动态发现 class 的样式，把 DSH 的侧栏/右栏/底栏隐藏，只保留会话中心；若目标尚未生效则设置一次并 reload。
- DSH 原生的聊天渲染、模型/工具/审批、插件 UI 与页面内弹窗保留在 webview 中。会话窗口只负责调用 DSH 页面，不重写消息/控制器。

## 插件与技能窗口

- **插件**：`DshPluginWindow` 是工作台自己的实时管理页，但数据/修改都走 DSH Host RPC。显示组合包说明、启用/激活徽章、每个匹配插件条目的文本/模块名/启用/运行中/只读原因；按权限调用真实启停。DSH 自己的链接说明（如 install/configuration 页面）若由插件提供不在工作台复制一份表单；因此这里准确说“插件包管理与 Host 插件启停页”，不承诺所有插件都存在独立配置字段。
- **技能**：`DshSkillWindow` 展示同一 Host `skills/list` 的 name/description/whenToUse/modelInvocable 和提供者的 Markdown 说明。纯技能没有独立运行实例；输入框里的 `/name` 才是 DSH 的实际调用。技能依赖会话组合，侧栏以最近非空会话的目录显示，因此新增/切换会话组合后可在刷新周期内改变。

## 设置与弹窗

- `DshDialog` 是工作台内 React 模态弹窗：显示连接阶段、来源、可编辑 URL/登录链接、自动检测、启停受管 Host、自动启动开关。`state.dsh` 的连接配置与 `DshManager` 状态由 App 统一协调。
- DSH 页面内部的弹窗（模型引导、登录、审批、插件自带 modal）留在该 DSH Web 客户端窗口内。
- webview 的 `setWindowOpenHandler` 允许同源/about:blank 的网页弹窗成为工作台主窗口拥有的沙箱 Electron 子窗口；外部 URL 拒绝。操作系统原生选择器与系统浏览器认证不被强行嵌入。
- 安全编译后 renderer 依旧无 Node；只有主进程可读文件/代理 RPC/管理子进程。敏感 DSH token 不进入 README、测试、日志或提交内容。

## 主要文件

- `src/main/dshClient.ts`：认证 cookie 交换、RPC 解析与校验、技能来源读取。
- `src/main/dshIpc.ts`：注册目录、技能、插件切换 IPC。
- `src/main/index.ts`：home 根、webview 安全边界/专用 preload/网页弹窗。
- `src/preload/dshWindow.ts`：极小的目标会话 bootstrap；`src/preload/index.ts`：工作台 API。
- `src/renderer/src/App.tsx`、`components/AppSidebar.tsx`、`TopBar.tsx`、`WindowSurface.tsx`：窗口与目录编排。
- `src/renderer/src/panes/DshSessionWindow.tsx`、`DshPluginWindow.tsx`、`DshSkillWindow.tsx`：DSH 三个窗口类型。
- `src/renderer/src/state/workbench.ts`：主页画布、窗口 reducer、状态迁移与持久化。
- `scripts/smoke.mjs`：真实 Electron + 真实受管 DSH Host 的完整回归。
- `tests/dshClient.test.ts`：真实本地 HTTP 测试：token-cookie 交换、RPC envelope 参数、目录解析、启停参数/失败、技能读取限制。
