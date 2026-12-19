# 状态 — DSH 工作台模式窗口管理器

> 更新：2026-12-19。DSH Desktop `0.3.0-rc.4`，macOS。只记录实际执行过的验证，不把设计意图写成已实现。

## 结论

`0.3.0` 把 0.2.0 的单页工作台改成了 **DSH 的全局工作台模式**：左侧原生 DSH 侧栏保持不变，底部新增「工作台模式」开关；模式开启后整个右侧主区域变为工作台窗口管理器，点击侧栏 Session / 插件 / 其它原生 main 页面会在右侧打开对应的真实交互窗口。多 Session 可以同时作为独立窗口打开，重复点击同一目标只聚焦原窗口。工作台外壳、CodeMirror 与 Ghostty 视觉统一为 DSH 主题 token。

旧 Electron、`DshHostClient`、webview、独立 DSH 连接仍然全部删除；本版不是第二套客户端。工作台模式关闭时原生 DSH 主区域照常工作。

## 已完成

- [x] 删除 0.2.0 的 `sidebar.panellist`「工作台」入口。
- [x] `sidebar.footer.action` 注册带 `role="switch"` / `aria-checked` 的全局「工作台模式」开关；顶栏有退出模式按钮。
- [x] `WorkbenchController` 全局编排：启动 bootstrap、恢复/新建、模式切换、窗口状态、SessionReference、防抖保存和错误。
- [x] schema 2：新增 `modeEnabled`、`session` / `dsh-page` AppKind 及 `sessionId`/`panelId`/`title`；Host 读取合法 schema 1 时迁移为 schema 2 且模式默认关。
- [x] `WorkbenchPanel` 以“窗口”为顶层标签：切换、双击重命名、关闭窗口、新建窗口、状态显示；关闭最后一个窗口禁用。
- [x] `openSessionWindow` / `openNativeWindow` reducer：按 SessionId / panelId 去重，重复打开聚焦已有窗口（不新增 page/pane/app）。
- [x] Session 窗口：为每个 session app 用 `ctx.sessions.retain(... facets conversation)` 持有一个 SessionReference；`SessionProvider(session=ref)` + 自声明 session-scoped child slot；`conversation.content(embedded)` real factory → 真实 DSH chat、输入框、流式消息、工具/审批视图。
- [x] native main 页面 bridge：包装 `ctx.slots.entriesOfSlot('main')` 中现有 entries，记住真实 `entry.component`；原生模式原样渲染；工作台模式捕获真实 props 并在窗口里渲染真实 DSH 组件。
- [x] 关闭模式只卸载工作台 UI：不删 pages、不 release 我们的 SessionReference、不杀 PTY；再开启恢复窗口条和活动窗口。
- [x] 保留文件树、CodeMirror、共享未保存缓冲、保存、Ghostty PTY、嵌套 split、拖动比例、双击重置、展开/Esc 收起、关闭 pane。
- [x] 全量 CSS token 化：`--dsw-alias-*` / `--dsw-specific-sidebar-*` / `--dsh-*`；移除旧深色固定 palette。CodeMirror `HighlightStyle` 与 Ghostty `ITheme` 都从 DSH token 派生，去掉 one-dark。
- [x] 终端预置主题、FitAddon 初始可见竞态修正（70ms 一次重试）、启动 transient 失败短退避自动重试。
- [x] 测试与文档更新；`package.json` 0.3.0，移除未用的 theme-one-dark，增加 `@lezer/highlight`。

## 自动验证

最后执行结果：

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过：Client + Host |
| `npm test` | **5 个测试文件，30/30 通过** |
| `npm run build` | 通过：Host ESM、Client 约 1.94 MB bundle、wrapper 成功 |

测试构成：

- `tests/workbench.test.ts` 16：初始画布/模式、页面切换、展开、分屏/比例、关闭保护、文档缓冲、Session 窗口去重、native 页面窗口去重、模式 roundtrip、schema 1→2 迁移、畸形/未知额外字段校验。
- `tests/controller.test.ts` 3：saved enabled 启动选择工作台；native Session 开启→retain→关模式不释放→再开不重复→dispose 释放；重复打开 Session/native 页面不递增。
- `tests/files.test.ts` 5：home 根、目录排序、隐藏文件、读写、越界/符号链接/悬空链接、文本大小和二进制边界。
- `tests/host.test.ts` 5：原子保存/加载、非法状态拒绝、损坏 JSON、schema 1 持久化加载迁移、WorkbenchHost bootstrap/fs 分发。
- `tests/terminals.test.ts` 1：协议级 fake PTY bridge 的 start → read → write → resize → reuse → exit → kill；**不分配真实 PTY**（当前 shell 的 `pty.openpty()` 报 out of pty devices）。

## 真实 DSH Desktop 验证

方式：当前 Desktop profile 通过本地目录安装本仓库；`plugin_manager set_plugin` 停用/启用 bundle 返回 `application: applied`、`warnings: []`；实际窗口用 CUA 截图与 accessibility tree 观察、用窗口内控件开关/点击。

已验证（2026-12-19）：

1. **开关与原生界面**：左侧栏底部出现 `工作台模式` switch（AXSwitch），旧 `工作台` 普通入口消失。开关为 0 时原生化会话主区域完整显示；为 1 时右侧被工作台接管。
2. **从 Session 进入**：在原生会话状态开开关 → 工作台新增一个以当前 Session 标题命名的窗口；真实对话内容/输入框/环境侧栏显示。之前保存的 `主页` 窗口仍在窗口条。
3. **多 Session**：工作台内点击侧栏另一个真实 Session（自动会话管理与记忆图设计）→ 新窗口出现且成为当前窗口；窗口条同时有 2 个 Session 窗口 + `主页` + `插件`。切换窗口后再回到该 Session，状态保留。
4. **去重**：切到 `插件` 窗口后再次点击已打开的 `自动会话管理与记忆图设计` → 回到原 Session 窗口，窗口数不增加（4 个标签保持不变）。对于 SessionId 与 panelId 对应的 reducer/controller 单测也覆盖。
5. **插件真实页面**：工作台模式开启时点击侧栏 `插件` → 新工作台窗口显示真实 DSH 插件管理页（安装/实验性分组、滚动、启用开关、刷新/添加按钮），不是复制/截图；plugin page 的 store、locale、实时数据正常。
6. **其它原生 main 页面**：点击 `分屏视图` → 工作台新窗口显示真实分屏页面及“选择要分屏的会话”会话选择框/搜索框/打开分屏按钮。说明 generic bridge 不只支持 plugins。
7. **模式关/再开**：点击顶栏「退出模式」→ 回到原生 DSH 当前会话（switch=0、原生侧栏/主对话可见）；再开 switch → 4 个既有窗口恢复、当前页仍为原来的窗口。模式切换没有删除 layout。
8. **主题**：原生 DSH 浅色主题下，工作台顶部窗口条、窗格头、文件树、编辑器 toolbar、会话窗口、插件页和终端全部为 DSH 的暖色底/深色文字；没有残留旧深色 `#080b10` panel。截图肉眼检查通过。
9. **文件/编辑器**：工作台内文件树展开真实 `home/Projects/AgentWorkStudio`，打开 `README.md` 到 CodeMirror 成功；编辑器显示真实文档、带行号，配色随 DSH token。此版没有在 UI 中再次走保存写盘（0.2.0 曾验证过保存；其保存/文档代码路径未改，schema 2 迁移保留 documents）。
10. **真实终端**：主题后的 Ghostty 接真实 zsh；输入 `printf 'AWS_THEME_OK\n'` 输出 `AWS_THEME_OK`；终态适配诊断显示 host 761×1270，cols=93/rows=84（初始 FitAddon 2×1 竞态已修）。随后在最终演进构建再次输入 `printf 'AWS_FINAL_OK\n'` 输出 `AWS_FINAL_OK`，状态「运行中」。
11. **开发 reload 的细节**：通过 `plugin_manager set_plugin false/true` 重装 bundle 时，Client 恢复状态很快，但终端启动曾几次拿到 405（Host route 切换期）。终版代码加了最多 8 次的指数退避；在最后一次 reload 上等待约 9 秒后仍看到启动失败，点一次「重试启动」后「运行中」。因此不把自动重试写成已完全解决该开发期热重载路径，手动重试按钮仍保留；这不代表 DSH 正常启动路径的实测结论。
12. **持久化/迁移**：真实 `~/.dsh/agent-work-studio/workbench-state.json` 出现 `schemaVersion:2`、`modeEnabled:true`、pages/apps 中包含 `session`/`dsh-page` 的 sessionId/panelId。自动测试确认旧 schema 1 合法状态加载为 schema 2 且模式关；未修改真实 DSH 会话的事件/消息内容。

### 没做到或没验证

- **没有重启整个 DSH Desktop 做冷启动验证**。已验证的是：controller bootstrap 重新加载已保存状态单测、真实窗口内开关切换卸载/重挂、开发期插件 reload 后恢复状态。整机/per-app 进程重开未实测；重启后旧 PTY shell 不会保留，终端窗格会新启 shell。
- **没有手工拖分隔条/双击重置/通过下拉框拆分这两种新版 UI 操作**。reducer 和 `PageSurface` 保留初版实现并有比例夹取/拆分单测；未做 pointer smoke。
- **未测试完全卸载插件、DSH 退出清理**。本地 bundle 停用/启用 reload 已多次执行；route/terminal cleanup 的代码路径单测无覆盖，未声称全生命周期完全验证。
- **没有在 Windows/Linux、DSH Web profile、其它 DSH 版本上验证**。本版 engines 仍只声明 `^0.3.0-rc.4`，README 已写明 slot 内部合约的升级风险。
- **没有实现 Session 与另一个 Session 并排放入同一 split**：多个 Session 是多个顶层窗口标签，同时保持各自挂载状态/会话引用；“在窗口内分屏”的是本地 files/editor/terminal 窗格。原初始版的“页内 split”保留；这是本版产品边界，不把它写成 DSH side-by-side 分屏复刻。
- **没有实时验证所有“其它原生页面”**；实测覆盖 plugins 与 split-view。generic 路径对同 main 槽和 root scope 的页面有效，带特殊 session 依赖的页面可能受 DSH 自身 slot 限制（当前 bridge 会呈现错误占位，不崩整个工作台）。
- **文件范围、Office、OS 级多窗口**同 README：没有完整 file manager/Git/Office、没有独立 OS 窗口、没有第二个 DSH 认证客户端。

## 主要风险

1. **DSH client slot 是快速变化内部接口**：本版最强依赖是 live `main` entry 的 `component`/props 捕获、`conversation.content(embedded)` factory、session-scoped child slot 的 `SessionProvider`、`entriesOfSlot` 与主题 token。升级 DSH 必须重验；失败时工作台 shell/本地窗格仍可用，但 native 窗口会进入错误占位。
2. **session 窗口宿主结构**：`SessionConversationView` 复用的是 DSH 嵌入会话使用的组合，不是 `main` Conversation header 的复制；DSH 上游若改 embedded variant API，需同步调整。
3. **Host 权限**：同用户 Node 进程执行，文件/终端是产品级路径校验，不是 OS 沙箱；route 继续要求认证 owner、POST、header、JSON、大小界限。
4. **终端轮询**：Client 每 80ms 增量拉输出，2 MB 缓冲；高频输出有延迟。
5. **新窗口/主题适配只是 DSH Desktop 的当前版本画风**：其它主题的自定义过渡/字体 token 需实际复验。
