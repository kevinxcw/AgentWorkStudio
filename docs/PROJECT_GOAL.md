# Agent Work Studio 项目目标

> 2026-12-19 方向确认并实现：**工作台模式 = DSH 右侧主区域的窗口管理器**。历史基线：`dab3564` (旧独立 Electron) → `4dbbd0d` (0.2.0 DSH 插件) → `f88d99f` (本次改造前检查点)。当前实现/验证见 [STATUS.md](STATUS.md)。

## 一句话目标

在 DSH 原生侧栏里保留原来的会话、插件和导航入口；打开「工作台模式」后，把右侧整块主区域交给一个可切换、可分屏的工作台。点击 Session、插件或其它原生 main 页面时，在工作台里新建/聚焦承载真实 DSH 视图的窗口，并保留本地文件、编辑器和终端能力。

## 产品形态

- **主机是 DSH Desktop**。不替换左侧栏，不另画第二个侧栏，不做独立 Electron App 或第二套 DSH 客户端/连接。
- 左侧栏底部（Settings 上方）一个全局 **工作台模式 switch**。开：右侧主区域完全由工作台占据；关：恢复 DSH 原生 main（进入前的主面板，否则当前会话），不销毁工作台窗口/布局/Session ref/终端。
- 工作台顶栏是一排**窗口标签**：切换、双击重命名、关闭、新窗口。页面/窗口内部保留原有 local pane 与嵌套 split。
- **Session 是真实 DSH 会话窗口**：一个 Session 一个窗口，可以同时打开多个；再次点已打开 Session 只聚焦，不重复。真实的对话消息、流式响应、输入框/草稿、工具调用和审批交互来自 DSH，不是静态复制。
- **插件等原生页面是真实 DSH 页面窗口**：点击侧栏「插件」「分屏视图」「自动化任务」「代码评审」「Agents」等原来会切换主区的入口，在工作台里以窗口打开真实 DSH 页面组件；同一个 panel key 重复点击聚焦已有窗口。generic 规则适用于 `main` 里同样 scope 的页面。
- 文件、文本编辑器、终端仍是工作台一等窗口/窗格；默认一个 `主页` 窗口包含文件目录、编辑器、Ghostty 终端三栏。
- **配色采用 DSH 同款**：所有工作台 chrome、Editor、Terminal 以及原生页面跟随 DSH 主题 token，自动适配浅/深色。

## 保留与取舍

### 必须保留

- 文件树：home 为根，懒加载、目录优先、刷新/隐藏标记；范围仍不是完整文件管理器。
- 文本编辑器：CodeMirror、Markdown/代码/配置文本、脏状态、保存、Cmd/Ctrl+S、同一路径共享未保存缓冲。
- Ghostty VT/WASM 真实 PTY 终端：输入/输出/resize/重启；面板卸载或模式关闭不杀；关闭窗格才 kill；Host dispose 释放。
- 窗口/窗格：顶部窗口条、新建/重命名/关闭、嵌套 split、拖动比例、双击重置、临时展开/Esc。至少保留一个窗口/pane 的保护继续有效（关闭最后 page 禁用；最后 pane 不能关，通过窗口关闭移除整窗）。
- 状态：窗口、布局、文档缓冲、Session/页面目标、模式持久化；新 schema 2；合法 schema 1 自动迁移且模式默认关。
- 单手写 DSH Host route 边界：owner principal、auth、POST、header、JSON、8 MB 大小上限；home 相对路径、越界/符号链接/文本 5 MB 限制。

### 明确不做

- 独立 OS 窗口/多显示器/原生 desktop window；本版所有“窗口”在 DSH 右侧主区域内。
- 第二套 DSH auth、受管 `dsh web`、自建连接设置、重复的会话/插件/技能列表或自绘聊天 UI。
- 在 UI 内将两个 Session 塞入同一个 split；多 Session 用多个窗口标签同时保持挂载与 state，不伪称 side-by-side。
- 允许普通用户关闭全局安全边界/读取 DSH 私有 token；不把 Host 当 OS 沙箱。
- Office 编辑、完整 IDE/Git、浏览器窗格、跨设备同步。

## 关键产品决定

1. **DSH 是单一数据源**：会话、消息、草稿、审批、插件状态全归 DSH。工作台只管理 window layout、SessionReference 与 captured live views。
2. **初始视图是真实 DSH**：Session 使用 `ctx.sessions.retain` + `SessionProvider` + DSH 的 embedded `conversation.content` factory；其它页面复用原 slot component/props。禁止截图/iframe/仿制聊天。
3. **全局模式切换是外层概念，不靠侧栏 panellist 页面**：关闭时原生 main 直接渲染原组件；开启时 `layout.selectPanel('agent-work-studio')`，bridge 管住侧栏发出的原生 main 选择。
4. **主题是公共 token，不是硬编码颜色**：容器/文字/边框/状态用 `--dsw-alias-*`；CodeMirror 用 token theme + HighlightStyle；Ghostty canvas 从当前 token computed color 取调色板。
5. **状态迁移不能伤人**：旧 0.2.0 state 合法加载且 mode=false，既有 layout/docs 保留；坏数据按无状态、不白屏（controller error UI 可 retry）。
6. **扩展适用面先保证当前版本正确**：native bridge 是对 DSH 0.3.0-rc.4 live slot 的适配，随版本升级需再验证；只对实测版本 declare engines。

## 验收基线（本版已按此交付/测试）

在 DSH Desktop 0.3.0-rc.4：

1. 左侧栏底部「工作台模式」开关可开/关；native 侧栏与未开启时的 native 主界面不变。开模式时右侧完全由工作台占据，旧 panellist「工作台」入口不存在。
2. 开模式后点 Session A → 生成 A 的独立窗口；点 Session B → 第二个窗口同时保持；再点 A → 聚焦原 A 窗口不新增。真实 payload/输入框/工具/审批来自 DSH。
3. 点「插件」→ 生成真实插件页窗口；点「分屏视图」→真实原生页面窗口；重复点击同 panel 不重复新增。
4. 开关关→原生正确回到 last normal；再开→窗口条/layout 恢复，不丢 Session/window；关模式不杀终端。
5. 文件读、文本编辑、共享文档缓冲、真实 shell 输入输出正常；主题在浅色 DSH 下与原生界面一致，CodeMirror/Ghostty 无旧深色残块。
6. `npm run typecheck`、`npm test`（30/30）、`npm run build` 通过；真实桌面验证结果和未测项准确写入 STATUS；git 有清晰的改造前/后提交。

## 后续方向

优先补 DSH 升级回归套（footer switch、native bridge、conversation factory、theme tokens、Ghostty FitAddon），再考虑透视 UI pointer smoke/冷启动、完整卸载清理。功能增量例如：拆分菜单允许选择已打开 Session 做 side-by-side、文件管理操作/Git、更高效的终端事件流、把当前区域引用给 Agent。任何新增都必须通过 DSH 原生组件/slots，不回到复制 DSH 或独立客户端。
