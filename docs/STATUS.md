# 状态 — DSH 插件版

> 更新：2026-12-18。DSH Desktop `0.3.0-rc.4`，macOS。记录的是实际执行过的验证，不把设计意图写成已实现。

## 结论

工作台已从独立 Electron 壳改为 DSH 插件并安装在当前 Desktop profile。DSH 原生侧栏未被替换；新增「工作台」全局 panel，打开后原生主区域显示由 home 为根的文件树、CodeMirror 文本编辑器、Ghostty 终端和页面/嵌套窗格。之前的 DSH 连接配置、webview 会话窗口、插件/技能窗口、全局窗口条和重复侧栏已删除。

**当前是纯 DSH 插件形态**：没有独立 OS 多窗口、没有工作台自己的 DSH 连接/登录、没有 DSH 会话内嵌画布。这与 2026-12-18 讨论后确认的取舍一致：保留初版单窗多页面/分屏，DSH 的会话、插件、技能归 DSH 原生界面。

## 已完成

- [x] DSH bundle 清单、Host 行、Client 模块、locale、原创 icon、`engines.dsh: ^0.3.0-rc.4`。
- [x] Client 在 `sidebar.panellist` 注册 `agent-work-studio` 图标/标签，在 root `main` 注册同名 panel；没有替换 `sidebar`，没有 CSS/DOM hack。
- [x] Host 在同一个 DSH Host 的 `webServer` 上注册同源 `/agent-work-studio/api`；默认 auth required，限制 owner principal、POST、JSON、请求标记和体积。
- [x] 默认 home 根文件目录懒加载；文本读取/保存、大小/二进制/绝对路径/`..`/符号链接逃逸/悬空写入目标防护。
- [x] CodeMirror 编辑、脏状态、保存、共享文档缓冲、超时/错误展示。
- [x] Ghostty WASM 终端（wasm 内联）接真实 Host PTY；输入、输出、resize、退出码、重连回放；paneId 为稳定 key。
- [x] 初版工作画布：页面标签、增页/改名/删页 reducer、横向/纵向拆分、拖动比例、临时展开/收起、Escape 收起。页面在面板内保持挂载。
- [x] 状态 Host 侧原子持久化与启动加载；`expandedPaneId` 不存盘。
- [x] 删除旧 Electron 壳、旧 DSH Host client、IPC/preload、webview 窗口、重复目录轮询、连接 UI、旧窗口模型和旧测试。
- [x] 新测试、README、架构、状态、交接、目标和 git 记录更新。

## 自动验证

最后一次执行（在文档基本完成后还会再跑一遍同样检查）：

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过：Client + Host 两套 tsconfig |
| `npm test` | 4 个测试文件，**23/23** 通过 |
| `npm run build` | 通过：Host `out/host/index.js`，Client `out/client/client.js` |

测试构成：

- `tests/workbench.test.ts` 13：初始 3 窗格、页面、文档缓冲、拆分/关闭、比例夹取、展开、持久化守卫、拒绝旧 schema/畸形状态。
- `tests/files.test.ts` 5：目录排序/隐藏标记、读写、越界/符号链接/悬空链接、二进制和 5 MB 限制。
- `tests/host.test.ts` 4：状态原子往返、非法状态拒绝、损坏文件回退、`WorkbenchHost` 的 bootstrap/save/fs 分发与前次 Host 状态重载。
- `tests/terminals.test.ts` 1：用协议级 fake bridge 覆盖 start → 增量 read → write → resize → 复用 → exit → kill。**这一步不分配真实 PTY**；当前 shell 报 `out of pty devices`，所以真实 PTY 改由下面的 DSH Desktop 手测覆盖。

## 真实 DSH Desktop 验证

执行方式：`plugin_manager install_bundle` 以 `~/Projects/AgentWorkStudio` 作为本地目录安装；返回 `application: applied`、`enabled: true`、`warnings: []`，包版本 0.2.0。之后通过本机 DSH Desktop 的无障碍树和截图观察、操作用户正使用的窗口（仅做本次功能验证）。

已验证：

1. **安装和 slot**：`plugin_manager` 应用成功；`cordis_inspect`（client Slots）显示 `sidebar.panellist` 的 occupant 有 `agent-work-studio`（order 1，active），root `main` 的 occupant 有 key `agent-work-studio`（active）。DSH 原生 sidebar 的 会话/插件/分屏/自动化/代码评审/Agents 等仍完整显示。
2. **打开**：点击原生左侧栏的「工作台」图标（带 `PanelsTopLeft` 样式图标）后，主区出现页面「主页」+，以及文件目录 / 文本编辑器 / Ghostty 终端三栏，路径显示 `用户目录 · ~`。
3. **文件列目录**：面板真实列出 home；滚动/无障碍树可见 Desktop、Documents、Projects 等。刷新按钮重新读取根目录。
4. **打开和编辑真实文件**：从 Projects/AgentWorkStudio 点开 `package.json`，CodeMirror 显示真实内容并可访问 AXTextArea。新建 `.tmp/workbench-plugin-smoke.md`（ignored 测试文件），打开后在 CodeMirror 编辑，状态从「已保存」变「未保存更改」，保存按钮启用；点击保存后状态回「已保存」，Host 侧读取磁盘确认内容已变为 `# Workbench smoke\n\nedited in plugin`。
5. **真实终端**：面板内 Ghostty 显示真实 zsh 提示符；点击终端并键入 `printf 'AWS_TERM_OK\n'`（CUA 将换行作为回车），窗口显示 `AWS_TERM_OK` 和新提示符，底部状态「运行中」；关闭终端窗格后 `pgrep pty_bridge.py` 不再有进程。
6. **新增页面**：点 + 出现「页面 2」并激活，布局为一个文件树窗格（符合 `addPage` 的初始布局）。
7. **切走再回来**：点击 DSH 原生会话行（主区变回原生 `对话`、插件 panel 不在无障碍树），再点「工作台」；「页面 2」仍在，切回「主页」后已保存文档内容仍是插件里编辑的版本，Ghostty 终端重新接管同一运行中的 shell 并保留旧输出/提示符。终端在面板卸载期间不会被杀。
8. **持久化文件**：在 `~/.dsh/agent-work-studio/workbench-state.json` 看到了 root、page id、3 个 panes/apps 和 docs；清理阶段删掉测试状态和测试文件，再次打开得到只有「主页」和空 documents 的新画布，并由插件写回了一份干净状态。
9. **测试痕迹清理**：用于验证的 `.tmp/workbench-plugin-smoke.md` 和带测试页面/测试文档的旧状态文件已删除；DSH 原生会话没有被修改。当前留在 DSH Desktop 的是干净的初始「工作台」面板。

### 没做到或没验证

- **没有重启整个 DSH Desktop 验证冷启动恢复**。持久化以（a）Host `StateStore` 重新实例化可 load 同状态单测，（b）把工作台切到原生会话再切回（插件 client unmount/remount、bootstrap 重读状态）验证。全进程退出/重新开启未执行，不能宣称已实测。DSH Host 重启后终端不会保留旧 shell。
- **没有在其他 DSH 版本、Windows/Linux、DSH Web profile 上验证**；只在本机 macOS Desktop 0.3.0-rc.4 实测。
- **没有在 UI 中实测拖动分隔条、双击重置或通过下拉框拆分**。reducer 的比例夹取/拆分/关闭有单测；实际画布上的打开/页面切换/编辑/终端/切走恢复已手测。拖动只沿用原初始版的实现，未做 pointer smoke。
- **没有测试插件停用/卸载时的清理**。代码在 `ctx.effect` 清理中撤销 route 并 dispose terminals，但未实地点切换插件开关或卸载。
- **没有测试 DSH 的 Window 级多开或系统级 native window**。这是有意删除的产品能力，不是待补 bug。
- **没有做完整 file manager/Office 编辑**。范围同初版：home 下浏览与文本编辑，不含重命名、移动、删除、搜索、Git、Word/Excel 编辑。

## 与旧状态的关系

- 旧独立 Workbench 的状态 schema 含 `dsh` 和 `windows`、位于 `.workbench-dev/workbench-state.json`；新插件不读取它。新 schema 只保留 workbench canvas 字段。旧仓库文件在 git 根提交 `dab3564`。
- 带 `dsh`/`windows` 额外字段的 JSON 不是迁移入口；当前校验只看必要字段，但新状态路径与 key 不同，不会自动导入旧应用状态。

## 主要风险

1. DSH client slot/module-loader 与 compact DOM/theme token 是内部快速变化接口；升级 DSH 后需要复验 `sidebar.panellist`、`main` 注册和 `--dsh-frame-top-clearance`。
2. Host 文件/终端操作以 DSH owner 权限执行，不是 OS 沙箱；需要在插件代码里持续保持路径校验和 owner gate。
3. 终端输出是增量轮询而不是事件流；这避免新增连接协议，但在高频输出下有 80 ms 级延迟和 2 MB 缓冲上限。
4. UI 沿用初版深色设计，嵌入暖色/亮色 DSH 主题时对比明显；功能可用但不是最终视觉打磨。
