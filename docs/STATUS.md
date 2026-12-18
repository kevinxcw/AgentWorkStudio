# 项目进度与验证状态

> 更新：2026-12-18。本文记录实际已经成立的能力和验证边界，与产品愿望分开。
>
> **结论：用户级 App 重构、全局侧栏、独立 DSH 会话/插件/技能窗口、工作台设置弹窗和基于同一 Host 的真实 DSH RPC 已实现；单元测试、类型检查、生产构建和真实 Electron 端到端测试已通过。与正在运行的 DSH Desktop 私有 Host 的实时共享还没有实现，原因与可行路径见下。**

## 已实现并可用

- [x] 用户级默认目录：正常启动根目录为 `os.homedir()`；不再要求选择项目工作区或依赖启动 cwd。`WORKBENCH_WORKSPACE` 仅作开发/测试覆盖。
- [x] 工作台自己的窗口模型：`windows: WorkWindow[]`、`activeWindowId`。Home 不可关闭；打开不同 session/plugin/skill 各新增窗口，已打开目标聚焦而不重复；关闭不销毁兄弟窗口；窗口及目标持久化。
- [x] 全局侧栏：显示来自当前连接的 DSH Host 的真实会话列表、插件包启用状态、可用技能列表；刷新按钮、连接阶段与错误提示；侧栏底部设置入口。
- [x] 独立会话窗口：每点击一个 session，用新的独立内存 webview partition 加载 DSH 原生客户端，并通过受控 preload/URL 参数绑定指定 session；多个会话同时存活，切换窗口不重载、不丢失各自会话/草稿/滚动；关闭窗口仅销毁客户端视图。
- [x] 同一 Host 的状态读取：主进程用 DSH 浏览器 launch-token 换 cookie，通过 `/api` 的 `client-request` RPC 读取 `session/list`、`skills/list`、`pluginManager/listPlugins`、`pluginManager/listBundles`；token/cookie 不进入 renderer 或文档。
- [x] 插件状态/启停：插件包独立窗口展示真实标题、说明、启用/激活状态、只读限制、各插件条目的启用/运行状态；调用 `pluginManager/setPluginEnabled` 与 `setBundleEnabled`，失败展示在窗口里不当假成功；实测语音输入 bundle 在隔离 Host 启用→停用，侧栏状态同步变化。
- [x] 技能窗口：列出 DSH 会话组合返回的可用技能；点击 `/dsh-doc` 等打开独立窗口并显示元数据和来源 `SKILL.md`；非 Markdown/超过 512 KB 的来源拒绝读取并提示；说明技能本身是会话中 `/name` 调用而非独立后台进程。
- [x] 设置模态弹窗：侧栏“设置”/顶栏齿轮均可打开；可查看连接来源、编辑或粘贴回环 URL/token、自动检测、启停受管 DSH、切换自动启动；不丢窗口。文案说明同一 Host 的实时同步边界。
- [x] 受管 DSH 自动准备：沿用真实 `dsh web --no-open --port 0` 启动、stdout URL 解析、错误脱敏、退出清理；重启换新端口/token 后自动重新绑定已保存窗口目标。
- [x] Home 工作画布回归：文件树、CodeMirror 编辑/保存、未保存缓冲、页面创建切换、分屏/拖动/临时展开/Esc 收起、滚动与几何保持；三个初始窗格改为文件/编辑器/终端，不再在固定窗格重复嵌入 DSH 整页。
- [x] 安全：受管 webview 只允许 loopback + `dsh-win-*` 临时分区；调用方 preload 强制删除并替换为无 IPC 的 dshWindow bootstrap；nodeIntegration=false、contextIsolation、sandbox、webSecurity；外部页面跳转/非本机 window.open 拒绝，本机网页弹窗由工作台拥有并沙箱承载。
- [x] 文档与截图：README、ARCHITECTURE、STATUS、HANDOFF、新测试和 smoke 与实现同步。

## 自动化结果（本轮最终）

- `npm test`：**38/38** 通过
  - `tests/workbench.test.ts` 18：初始用户级状态、主页画布/文档/分屏/展开、独立窗口打开/聚焦/关闭、持久化与旧状态迁移、DSH URL 行为。
  - `tests/dshClient.test.ts` 5：本地真实 HTTP 上 token→cookie 交换、认证 header、RPC envelope 字段、session 排序/标题/技能选择、插件与本机化字段、启停参数、管理失败抛出、非 loopback 拒绝、Markdown 读取限制。
  - `tests/dsh.test.ts` 15：原有探测、脱敏、真实子进程启动/停止/超时/错误、旧状态迁移。
- `npm run typecheck`：通过。
- `npm run build`：通过，`out/main/index.js`、`out/preload/index.js`、`out/preload/dshWindow.js`、renderer 产物已生成。
- 真实 Electron smoke（最新构建）：
  ```bash
  WORKBENCH_SMOKE_NO_SANDBOX=1 node scripts/smoke.mjs
  ```
  **PASS**。最终构建实测内容：
  1. 以隔离 `WORKBENCH_WORKSPACE` 作为用户根启动；Home 窗口、三个本地窗格、状态 JSON root/windows 契约正确。
  2. 工作台自动启动真实受管 `dsh`，`data-dsh-phase=connected`，状态文件 `source=managed,autoStart=true`；通过主进程真实 RPC 读到 2 个命名会话、208 条激活插件行、4 个技能。
  3. 依次点“Smoke 会话 A”“Smoke 会话 B”：窗口总数 1→2→3，DOM 中两个独立 DSH webview/partition；分别读取到 A、B 自己的 `dsh.sessions.current`，且 `DeepSeek Harness` 原生页面加载。切回 A 后 A 仍绑定 A、B 仍绑定 B，无重载/关闭。
  4. 点击“语音输入”插件包打开独立窗口；界面启用开关使 Host 和侧栏从已停用→已激活，再点回已停用，两侧一致。
  5. 点击 `/dsh-doc` 技能打开窗口并从真实来源读取 `SKILL.md`；标题、说明、`/dsh-doc` 路径和来源标记正确。
  6. 设置按钮打开 `data-testid=dsh-dialog`，实际显示由工作台启动、自动检测成功，关闭后窗口还在。
  7. Home 中打开文件、展开、滚动位置、临时展开/Esc、几何恢复、编辑保存均通过。
  8. 保存 5 个窗口（home/2 session/plugin/skill）。关闭应用后受管 DSH PID 退出；重启得到新 PID、新 URL/token，5 窗口恢复，两个会话 webview 仍绑定原来两个不同 session，目录重新出现。
- **PTY 验证说明**：本轮最终 smoke 在共享环境里遇到 `OSError: [Errno 6] 资源暂不可用` / `out of pty devices`；单独 `python3 pty.openpty()` 也失败，属于环境没有可用伪终端，不是本次改动造成。因此最终 smoke 未加 `WORKBENCH_SMOKE_REQUIRE_PTY=1` 时为 PASS（终端断言跳过）。终端代码除从 DSH 窗格结构移到 Home 外未改；在上一轮 PTY 可用的 smoke 中真实 Ghostty VT+PTY 已通过。待环境 PTY 恢复后应重跑 `WORKBENCH_SMOKE_NO_SANDBOX=1 WORKBENCH_SMOKE_REQUIRE_PTY=1 node scripts/smoke.mjs`。

## 核心边界和未完成

### 1. 与正在使用的 DSH Desktop 的实时共享：未完整实现

- 已验证的是**同一个受管 DSH Host**内：原生会话窗口、真实插件/技能 RPC、插件启停和侧栏同步全部一致。
- `web` profile 与 `desktop` profile 是分开的。真实用户 home 的 `desktop/package.json` 配置了多个本地/第三方插件；`web/package.json` 只有 base+web-app。因此正常默认启动的受管 `dsh web` 仍不会自动出现 Desktop profile 的第三方插件。测试隔离 home 只验证了真实受管 Host 的 base/web 内置插件与可选 bundle。
- 要让 Desktop 与工作台实时同步，工作台必须连接同一个 Desktop Host 作为第二客户端。DSH 文档提供“另一浏览器用 Remote connection 登录链接/配对加入同一 Host”的官方机制；工作台的手动 URL + RPC + webview 已可消费这样的回环连接。但 Desktop 的窗口省略 Remote connection 入口，且 Desktop cookie 是 main↔owned Host 私有交付的，无法从工作台安全读取。**没有在真实 Desktop Host 上实测连接**，也**没有修改真实 `~/.dsh` 的 profile/插件**。
- 后续方案：优先在 DSH Desktop 侧由官方能力/配套插件提供短时有效的 loopback 客户端登录入口或 token 配对，然后把工作台连接地址自动填入/发现；不要读取私有进程内存/cookie，也不要把“另起一个 web Host 改同一份 profile 文件”宣传成实时一致。若用户明确启用并接受独立工作台 profile，可另议插件镜像，但当前未做。

### 2. 插件窗口的配置能力

- 当前**工作台的插件窗口是真实的 Host 状态/启停管理页**，不是重新实现的完整插件配置表单。它能看组合包标题/说明、启用/激活、行状态/只读原因，并真实启停。DSH 插件若注册了自己的配置字段/自定义页面，工作台还没有把该插件的原生配置表单直接嵌入这个自定义窗口；这需要读取 settings namespace schema/form 或嵌入原生 DSH Plugins 页面，是下一步增强。
- 无客户端 UI 的 Host-only 插件按设计只显示条目状态，不捏造配置页面。

### 3. 技能入口范围

- 侧栏技能列表来自 `skills/list`，按最近非空会话的 cwd/preset。点击技能在外面打开只读窗口；**在会话内输入框点 `/skill` 触发的 DSH 原生右栏不会改为工作台新窗口**（会话窗口为保持干净隐藏了 DSH 右栏）。如果要把聊天内 skill 引用也路由成独立窗口，可对 DSH skill 组件 DOM 链接做受控拦截或做客户端插件；当前未做。
- DSH 的 `computer-use` 等动态技能没有文件 `path`，窗口只显示 Host 元数据；这是 Host 返回的事实。

### 4. 弹窗边界

- DSH 页内弹窗属于其借用页面；工作台设置是自绘模态。`window.open` 的 loopback/about:blank 网页弹窗会变成本地沙箱 Electron 子窗口，不是工作台主 renderer 中的浮层卡片，也不是系统浏览器。
- OAuth 第三方登录页可能依赖系统浏览器/外部重定向；当前外部 URL 被拒绝、没有实现通用 OAuth 弹窗转发。原生文件对话框等工作台未拦截。

### 5. 嵌入耦合

- 会话窗口仍复用 DSH Web 0.3.0-rc.4 原生页面，并靠动态发现 CSS modules class 隐藏外层 sidebar/rightbar/bottom。DSH 升级改布局时需调整 `src/renderer/src/panes/dshEmbed.ts`；不是 DSH 官方长期稳定的嵌入 SDK。
- 一个 session 打开为独立窗口的会话专用目标已由隔离测试验证两边会话/重启绑定；同一真实会话同时在 Desktop 和 Workbench 并发写、工具审批是否互斥由 DSH Host 锁定/会话协议负责，未做真实 Desktop 双进程并发验证。

### 6. 本地编辑器/终端保留的旧边界

- 文本 ≤ 5 MB、UTF-8；未保存缓冲在状态，外部同时改文件不自动合并。
- 终端为 ghostty-web 0.4.0 WASM + Python PTY；PTY 当前环境耗尽见验证说明。
- 没有文件管理完整操作、Git、打包签名或安装器；搜索/重命名文件等仍未实现。

## 入口

- 使用与限制：[README.md](../README.md)
- 目标：[PROJECT_GOAL.md](PROJECT_GOAL.md)
- 架构：[ARCHITECTURE.md](ARCHITECTURE.md)
- 交接：[HANDOFF.md](HANDOFF.md)
- 真实测试：[scripts/smoke.mjs](../scripts/smoke.mjs)；截图在本地忽略目录 `test-results/`（如 `smoke-dsh-session-window.png`、`smoke-plugin-window.png`、`smoke-skill-window.png`）。
