# 架构 — DSH 中的工作台模式窗口管理器

更新：2026-12-19。版本 `0.3.0`，DSH Desktop `0.3.0-rc.4`。

## 总览

```text
DSH Desktop / DSH Web Client
├─ 原生侧栏（保持不变）
│  ├─ 工作区 / Session / 插件 / 分屏视图 / 自动化任务 / 代码评审 / Agents / 设置
│  └─ sidebar.footer.action
│     └─ WorkbenchModeToggle ← 全局「工作台模式」开关
├─ AppFrame main slot
│  ├─ conversation（原生） ← 关闭模式时正常渲染
│  ├─ plugins / schedules / split-view / …
│  └─ agent-work-studio（工作台模式）
│     └─ WorkbenchPanel
│        ├─ 窗口条：切换、重命名、关闭、新窗口
│        └─ Window（原 WorkPage）
│           ├─ 文件 / 编辑器 / 终端窗格（可嵌套分屏、拖动、展开）
│           ├─ Session 窗口 → SessionProvider(自有 ref)
│           │  └─ agent-work-studio.session → conversation.content(embedded)
│           └─ 原生页面窗口 → 捕获到的真实 DSH main 组件 + props
└─ Host
   ├─ /agent-work-studio/api：bootstrap / state/save / fs / pty
   ├─ ~/.dsh/agent-work-studio/workbench-state.json（schema 2）
   └─ Python PTY bridge
```

工作台仍只通过 DSH Client 插件和同一 Host 的 Host 插件运行；没有独立 Electron 壳、webview、第二套认证或另一个 DSH 实例。

## Client 生命周期

`src/client/index.tsx` 的 `apply(ctx)` 做四件事：

1. 创建唯一的 `WorkbenchController`，注入 `slots`、`layout`、`sessions`、`uiWorkspace`。
2. 在 `ctx.effect` 内注入工作台 CSS、启动 controller、安装 native bridge；dispose 时撤回 bridge、移除 CSS、释放所有 Session 引用并取消防抖保存。
3. 在 `sidebar.footer.action` 注册 `id: agent-work-studio.mode`，渲染一个 `role="switch"` 的全局「工作台模式」开关（`sidebar.footer.action` 的项自带 `wide` owner prop）。原来的 `sidebar.panellist`「工作台」入口已移除。
4. 在 root `main` 用 key `agent-work-studio` 注册 `WorkbenchPanel`。该 entry 声明唯一 child slot `agent-work-studio.session`（`single`、`scope: session`），用于给每个 Session 窗口建立独立的 DSH Session Provider。`ctx.slots.register` 同时登记对应的 `SessionConversationView` occupant。

`WorkbenchController` 是 React 外的单例式编排器，用 `useSyncExternalStore` 连接 UI：

- `state: WorkbenchState | null`、`booting`、`bootError`、`saving`、`saveError`、`revision`；
- `start()` → `workbenchApi.bootstrap()` → 校验/恢复/创建状态；模式开启时 `layout.selectPanel('agent-work-studio')`；
- `dispatch(action)` → `workbenchReducer`；任意状态变化后 450 ms 防抖 `state/save`；保存失败显示错误；
- `setModeEnabled(enabled)` 见“模式切换”；
- `openSessionFromMain(sessionId)` / `openNativeFromMain(panelId)` 由 bridge 调用，打开/聚焦窗口后确保 `activePanelId` 回到工作台；
- 管理 Session 引用：每个 `kind:'session'` 的 AppInstance 用自己的 `SessionReference`（`source:'agentWorkStudio', facets:{conversation:true}`）保留；关闭窗口才 release，关闭模式只是 UI 卸载不 release。dispose 时全 release。

### 模式切换

- **关 → 开**：
  - 若当前 DSH 原生活动面板是 Session（`activePanelId === null`），读取当前由 `retainedBy.mainView` 持有的 Session，并将其打开/聚焦为一个 Session 窗口；
  - 若是已存在 capture 的原生 main 页面（如 `plugins`），同样打开/聚焦为窗口；
  - commit 状态 `modeEnabled:true`，然后 `ctx.layout.selectPanel('agent-work-studio')`，右侧主区域完全由工作台占据。
- **开 → 关**：
  - commit `modeEnabled:false`；
  - `ctx.layout.selectPanel(lastNormalPanelId)`，回到进入前观察到的原生 main key（`null` 代表原生当前 Session）；若该 key 已经不存在则回退 `null`；
  - 不删窗口、不释放 Session ref、不杀终端。
- 关闭时选择 `lastNormalPanelId` 是内存状态。重新加载后若状态为 enabled，controller boot 再次选中工作台。
- `sidebar.footer.action` 在侧栏展开时显示完整开关与 track，在折叠列只显示图标状态点。工作台顶栏还有「退出模式」按钮。

### 原生 `main` 页面桥

DSH 的 `main` 是 root-scoped keyed slot；切换到别的 key 只会渲染当前 active main。要让打印其内容的真实组件出现在工作台窗口里，`src/client/nativeBridge.ts` 对 `main` 的 live entries 做一层**按版本适配的包装**：

1. 通过 `ctx.slots.entriesOfSlot('main')` 枚举 active entries，并用 `ctx.slots.subscribe('main')` 跟随后续出现的新 entry。
2. 记住了 `entry.component` 原函数，把 `entry.component` 替换成一个薄 bridge 组件（保留原 entry 注册、key、priority、children 声明）。
3. 模式关闭时 bridge 原样 `createElement(original, props)`，不改变 DSH 原生界面。
4. DSH 选中一个原生 main entry 时，bridge 在真实 slot render 中得到真实 props（含该 entry 的 `inject` 数据/授权 `renderSlot`/store hooks/`t`/标准 hooks）；`controller.captureNative(panelId, original, props)` 保存它们。
5. 模式开启时 bridge 不渲染 native 页面，`useEffect` 调 `openNativeFromMain(panelId)`：reducer 新建/聚焦一个 `kind:'dsh-page'` 窗口，再 `layout.selectPanel(PANEL_KEY)`。
6. 窗口内 `NativePageWindow` 直接渲染同一个 React 组件和那组 props。它继承本窗口的 plugin locale/theme、session-free store、child slot 权限和真实交互，不是截图、iframe 或重新实现的控件。
7. 插件卸载时把 entry.component 还原（只有仍等于我们 wrapper 时才改回），避免留下失效函数。

这利用了当前版本 live slot entry 的具体对象形状；它是本插件最需要随 DSH 升级复验的部分，不是公开稳定 SDK。

### Session 窗口

Session 窗口不 clone `ConversationPanel`（它带 root 专属的 header/current-session 假设），而是复用 DSH 自己给嵌入式会话提供的组合：

- `WorkbenchPanel` 的 `main` entry 声明 `agent-work-studio.session` child（单一、`scope: session`），所以 DSH renderer 会给 WorkbenchPanel 注入 `SessionProvider` 和只允许渲染该 child 的 `renderSlot`。这些通过 `WorkbenchContext` 传下去。
- `SessionWindow` 把 `controller.getSessionReference(app.id)` 作为 `SessionProvider` 的显式 `session`，渲染 `renderSession({})`。所以一个 Page/窗口里的会话绑定不是当前 `mainView`，不同窗口可以各自绑定不同 Session，互不争抢 `mainView`。
- `SessionConversationView` 注册到 `agent-work-studio.session`。它读取 session standard props（`useSession`、`useConversation`、`useSessions`、`useSessionId`）并调用 DSH 的 `renderFactorySlot('conversation.content', {variant:'embedded', phase, hero, onWorkspaceSelected})`；传入 local view `FixedChatConversationView`，由该 factory 授权的 `renderSlot('conversation.session', {view:'chat'})` 渲染真实 chat/conversation view。组合方式与 DSH 的内嵌子会话聊天相同。
- 会话的真实数据/历史/输入/流式响应/approval 都由 DSH Session 层处理；工作台仅持有额外的 SessionReference 和实例 React 树。窗口关闭或插件卸载时 release，但关闭模式时不 release。
- 侧栏 Session 点击在 DSH 里先 `sessions.retain(... mainView ...)` → `layout.selectPanel(null)`。`conversation` bridge 看到 active null 后读取 `retainedBy.mainView` 的 Session id，调 `openSessionFromMain`；reducer 的 `openSessionWindow` 按 sessionId 去重，已存在就只把 `activePageId` 指到原窗口并回到工作台，不重复开。
- 侧栏「插件」等原生入口原本调 `layout.selectPanel(id)`；其 bridge 走 native page 流程。插件页内部再调用 `layout.selectPanel('plugins')`（例如插件管理自己的导航）也会被同一 bridge 收束到已有插件窗口，不会逃出工作台。

### 窗口模型与分屏

`WorkPage` 在本版 UI 上叫“窗口”，是顶层标签的单位。每个 Page 有一个 `LayoutNode`（可嵌套 `split`）；`Pane` 指向 `AppInstance`。现有 AppKind：

| kind | 归属 | 说明 |
|---|---|---|
| `files` / `editor` / `terminal` | 本地 | 初版工作台保留；适合任意 split |
| `session` | DSH | `sessionId` 固定绑定；title 来自 Session summary |
| `dsh-page` | DSH | `panelId` 对应 main key；title 来自侧栏 label 或捕获参数 |

`openSessionWindow` 和 `openNativeWindow` 是纯 reducer action：按目标去重、新建一个只有单个 pane 的 Page、设 activePageId；若目标已在当前活动窗口，返回同一个 state 避免多余渲染。`splitPane` 的 UI 添加项仍只有本地 files/editor/terminal，Session/插件窗口可通过自己的拆分菜单插入本地窗格；两个 Session 不放在同一 Page 的 split 中，多 Session 通过多个窗口标签同时保持挂载/状态。`closePane` 对最后一个 pane 禁用；整个窗口通过顶栏关闭按钮删除，删除时对其中终端发 `pty/kill`，有未保存文档则确认。文档缓冲仍按 home 相对路径在 state.documents 共享。

### Session/窗口标题

窗口标签在 `WorkbenchPanel` 中用 root `useSessions` 的 live summary 取 `displayTitle/title`；已保存的 `page.name` 只是初始名，用户可在标签双击重命名。pane header 优先用当前 summary title。Session 数据更新因此可以自动反映在窗口标签上，而无需写回持久化状态。

## 视觉主题

`src/client/ui/styles.css` 已从固定深色值改写为 `.aws-root` / `.aws-mode-toggle` 作用域下的 DSH token 样式：

- 表面：`--dsw-alias-bg-base` / `bg-layer-1/2` / `bg-overlay`；
- 文字：`--dsw-alias-label-primary/secondary/tertiary`；
- 边框、交互、焦点：`--dsw-alias-border-l1/l2`、`interactive-bg-hover/active`、`brand-primary`、`bg-document-selection`；
- 状态：`--dsw-alias-state-success/warn/error-primary`；
- 字体：`--dsh-font-family-text/code`、`--dsh-content-font-size`、`--dsh-code-font-size`。

CodeMirror 主题用带 token 的 `EditorView.theme` + `HighlightStyle`，去掉了 one-dark。Ghostty 是 canvas renderer，无法直接用 CSS 变量：`terminalThemeFor(host)` 用一个临时 probe 在 `.terminal-host` 内解析当前 DSH token 得到实际 CSS color，构造 Ghostty `ITheme`；主题 snapshot 变化会重建 emulator（Host PTY 仍在，重启读缓冲恢复）。终端 fit 对 `ResizeObserver` 初次可见的情形在 70ms 后重试一次，规避 Ghostty FitAddon 的 50ms `_isResizing` guard。终端启动失败时会自动重试最多 8 次（250ms 起、封顶 2s 的指数退避），试图缓解 bundle 重新启用时 Client/Host route 的短暂竞态；该开发期 reload 路径仍保留手动「重试启动」，实测以手动重试恢复。

## 状态 schema 2 与迁移

```ts
WorkbenchState {
  schemaVersion: 2
  workspaceRoot: string
  modeEnabled: boolean
  pages: WorkPage[]          // “窗口”，每个有唯一 id/name/layout
  activePageId: string
  panes/apps/documents       // 新增 app 可带 sessionId/panelId/title
  expandedPaneId             // 仅内存，不持久化
}
```

- `isValidPersistedState` 校验 schema 2、`modeEnabled` 布尔、页面/布局、AppKind 与 session/panel 的必填字段；Controller boot 也调用 `migratePersistedState`，所以直接拿一份旧 schema 1 也能恢复。
- `migratePersistedState` 接受 schema 1：在结构合法时补 `schemaVersion:2, modeEnabled:false`，原有页面/文档/布局保留；Host `StateStore.load()` 和 Client bootstrap 都走这一入口。保存只接受 schema 2。
- `toPersistedState` 继续剔除 `expandedPaneId`。Dev 根不匹配时丢弃旧 root 的 state 并新建初始 state。
- 旧 Electron `.workbench-dev/` 状态不读取，也不会自动导入；旧 schema 1 只指上一版 DSH 插件在 `~/.dsh/agent-work-studio/workbench-state.json` 写下的状态。

## Host 半部

Host 仍是 `src/host/index.ts` 的 `ctx.effect`：注册 `kind: prefix, path:/agent-work-studio/api, auth: required`，dispose 时撤 route、`WorkbenchHost.dispose()` 释放 PTY。route 仍要求 owner principal、POST、`x-agent-work-studio: 1`、JSON、8MB，业务分发与文件/终端边界同 0.2.0（见 README 边界）。本版只把 `StateStore.load` 改为迁移入口。没有新增文件系统权限或 DSH RPC 通道。

## 包与构建

`package.json` 版本 0.3.0。Host 用 `tsc -p tsconfig.host.json` 输出 ESM；Client 用 Vite CJS 后由 `scripts/wrap-client.mjs` 包成 `window.__ModuleLoader__.load`，React 外置，Ghostty wasm 内联。`@lezer/highlight` 是直接依赖（语法主题标签）；不再依赖 `@codemirror/theme-one-dark`。由于 DSH 动态 Client 打包，`export const inject` 由 DSH 的模块加载器提供 service injection；`dsh.client.inject` 只保留 layout/sidebar 顺序依赖。

## 测试与已知技术风险

- 测试 5 个文件 30 项：`workbench.test.ts` (16) 覆盖窗口、去重、模式持久化、schema 1→2 迁移；`controller.test.ts` (3) 覆盖 boot 模式选择、以 native Session 开启/关闭恢复、Session/页面去重和 SessionReference 保留/释放；`host.test.ts` (5) 包含旧 schema 加载；files 5；终端协议 1（fake bridge，不分配真实 PTY）。
- 真实 DSH Desktop 测试见 STATUS。仍需随 DSH 版本复验：`sidebar.footer.action`、`main` / `conversation` 包装点、`conversation.content` factory `embedded` variant、`SessionProvider` 的 explicit session ref、theme token 名、Ghostty token resolving。
- `installNativeBridge` 修改 live entry.component；若有其它插件也包装同一 entry 要确认顺序和还原。卸载时仅还原仍是本 wrapper 的条目。
- 当前没有 OS 窗口、跨窗口浮动或屏幕级多显示器；所有窗口在 DSH 主区域内。
