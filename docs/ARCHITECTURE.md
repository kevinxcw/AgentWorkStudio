# 架构 — DSH 内的用户级工作台插件

更新：2026-12-18。目标是让 **DSH 保持唯一壳与共享状态的所有者**，工作台只提供用户级本地画布。

## 总览

```text
DSH Desktop (0.3.0-rc.4)
├─ 原生左侧栏：工作区、会话、会话操作、设置
├─ 全局面板图标 (sidebar.panellist)
│   ├─ 插件
│   ├─ 工作台 ← 本插件，id = agent-work-studio, order = 1
│   └─ ...
├─ 主区域 (main keyed slot)
│   ├─ conversation ← DSH 原生会话
│   └─ agent-work-studio ← WorkbenchPanel
│       ├─ 页面标签 / 新页面
│       ├─ 文件树(FilesPane) ─ CodeMirror(EditorPane) ─ Ghostty(TerminalPane)
│       └─ 页面/窗格 reducer + 文档缓冲 + 布局
└─ Host 进程
    ├─ @local/agent-work-studio Host 行
    │   └─ /agent-work-studio/api（同源、已认证、仅 owner）
    │       ├─ bootstrap / state/save
    │       ├─ fs/list-dir / fs/read-file / fs/write-file
    │       └─ pty/start / pty/read / pty/write / pty/resize / pty/kill
    ├─ ~/.dsh/agent-work-studio/workbench-state.json
    └─ Python pty_bridge.py ← 真实用户 shell
```

工作台不拥有 DSH 会话、插件、技能数据，不启动第二个 Host，也不保存连接凭据。因此之前的“Desktop 私有 Host 无法作为第二客户端接入”不再出现在工作台数据路径上。

## DSH 扩展点

安装时通过 DSH 的插件管理工具将仓库作为本地 bundle 安装到 Desktop profile。根 `package.json` 声明：

- `dsh.bundle.patch: ./cordis.patch.yml`，patch 插入一个 Host 行 `id: agent-work-studio`、`name: @local/agent-work-studio`；
- `dsh.client.platform: web`、`immediately: true`、`inject: [dsh-client-ui-layout, dsh-client-ui-sidebar]`；
- `exports["."] → out/host/index.js`，`exports["./client"] → out/client/client.js`；
- `engines.dsh: ^0.3.0-rc.4`。

当前版本实测的 slot：

- **`sidebar.panellist`**（root scope list）：全局 panel 图标列表。注册 `id: agent-work-studio`、`order: 1`、`label: 工作台`，图标组件接收 `{ size, active }`。注册 point 在左侧栏已有 panel 行为列表中新增一行，不修改 DSH 原生工作区/会话列表。
- **`main`**（root scope keyed）：中央面板。注册 `key: agent-work-studio`，与 sidebar entry 的 id 对应。`ctx.layout.selectPanel('agent-work-studio')` 由 DSH 侧栏按钮完成；插件自身不拥有窗口或布局服务。

**没有**注册或替换 `sidebar`（整个左栏）、没有隐藏/改写 DSH DOM。选这个方案是因为 `sidebar.panellist` 本就是为“全局 panel entry”提供的增量扩展口，而 `sidebar` 是已有核心导航的唯一占位。

## 包与构建

- `src/host` 由 `tsc -p tsconfig.host.json` 编成 `out/host/*.js`（Node ESM）。`out/shared/*.js` 与其保持相对导入。`exports["."]` 指向 `out/host/index.js`。
- `src/client/index.tsx` 由 Vite library build 编成单个 CommonJS chunk `out/client/client.cjs`；`scripts/wrap-client.mjs` 再将其包成 DSH 的浏览器模块：
  `window.__ModuleLoader__.load({ id: '@local/agent-work-studio', factory(require) { var module = {exports:{}}; ... return module.exports } })`。
- `react` 与 `react/jsx-runtime` 是唯一的运行时 external，走 DSH 模块表；React 不随 bundle 打包。其余 UI 依赖（CodeMirror、lucide 的 tree-shaken 子集、ghostty-web）打进 bundle。
- Ghostty wasm 以 Vite 资源内联成 data URL（`assetsInlineLimit` 1 MB）。`out/client/client.js` ~1.9 MB；不需要 DSH 额外注册静态资源路由。构建后删除中间 `client.cjs`。
- 所有插件界面样式从 `src/client/ui/styles.css?raw` 读入，在 `WorkbenchPanel` 内渲染一个 `<style>` 元素，选择器包在 `.aws-root` 下，避免写到全局文档。

## Host 半部

`src/host/index.ts` 的 `apply(ctx)` 使用 `ctx.webServer`，在 `ctx.effect` 内注册一条 `kind: prefix, path: /agent-work-studio/api, auth: required` 的 route，并返回清理器。插件卸载时撤销 route 并 `TerminalManager.dispose()` 杀掉自己拥有的 PTY 进程。

### 请求与会话边界

- 仅接受 `POST`；所有调用统一用 JSON envelope：成功 `{ ok: true, value }`，失败 `{ ok: false, error: "<message>" }`。
- DSH 的 route 层负责认证；handler 还要求 `peer?.principal?.kind === 'owner'`。其他 DSH peer（如共享/远程 peer）得到 403，不能用此接口读取宿主文件。
- 请求必须带 `x-agent-work-studio: 1` 与 `content-type: application/json`，防止普通跨源表单/导航命中本地写入端点；主体上限 8 MB。
- 该插件不登录任何外部服务、不存 cookie/token、不调用 DSH 私有 RPC。它注册在 DSH 自己的 webServer 上，继承页面同源凭据，因此 DSH Desktop 的私有认证不构成障碍。

### 路由

| route | 作用 |
|---|---|
| `bootstrap` | 返回真实 `root` 和经过校验的持久化画布状态（无状态时为 `null`） |
| `state/save` | 校验后原子写入 `workbench-state.json` |
| `fs/list-dir` | 对 home 内一个目录列出普通文件和子目录，排序：目录优先、自然名序 |
| `fs/read-file` | 读取 ≤5 MB、前 8 KB 无 NUL 字节的 UTF-8 文本 |
| `fs/write-file` | 写入 home 内目标文件，返回 `mtimeMs` |
| `pty/start` | 以 `key`（工作台 pane id）创建或复用终端桥 |
| `pty/read` | 按递增 `seq` 增量读取输出；返回 `next`、`exited`、`code` |
| `pty/write` / `pty/resize` / `pty/kill` | 转发输入、终端尺寸和关闭 |

`WorkbenchHost`（`workbenchHost.ts`）与 HTTP 解耦：route 只解析/序列化，业务在 `WorkbenchFiles`、`StateStore`、`TerminalManager` 中，便于直接单测。

### 文件边界

- 默认根：`process.env.WORKBENCH_PLUGIN_ROOT || os.homedir()`。只允许 home 相对的路径；绝对路径、NUL 字节、`..` 越界都拒绝。
- 读取：解析 `realpath(root)` 与目标 `realpath`；前者必须包含后者，否则认为经符号链接逃逸。
- 写入：先 `lstat` 目标。若为符号链接，必须能解析到一个仍在根内的真实目标（悬空链接拒绝，不用 `writeFile` 跟随到外部）；不存在时只允许 `realpath(parent)` 在根内。目录、非文本、超限内容拒绝。
- `readdir` 按 Dirent 只包含 `isDirectory()`/`isFile()`；因此符号链接条目不会出现在树中。这是当前版本的简化，不是完整文件管理器。
- **Host 运行在 DSH 的 Node 环境，拥有真实文件系统/子进程权限**。边界是产品与安全校验，不是操作系统级强沙箱；不应把它当成多租户隔离。

### 状态存储

`StateStore` 把 `PersistedWorkbenchState` 写在：

`$WORKBENCH_PLUGIN_STATE_DIR || $DSH_HOME/agent-work-studio/workbench-state.json`（`DSH_HOME` 缺省时是 `~/.dsh/...`）。

- 共用 `isValidPersistedState`：schemaVersion=1、root 为字符串、pages 非空、activePageId 存在、每个 layout 节点合法、panes/apps/documents 为对象。Host 拒绝保存非法状态；Client 读取时校验失败按“无状态”新建。
- 文件内容：`workspaceRoot`、`pages`、`activePageId`、`panes`、`apps`、`documents`。文档保存 content 和 savedContent，因此可保留未保存缓冲。
- 写入用 `state.<pid>.<time>.tmp` + rename，失败清理临时文件；读取损坏 JSON 记 warning 并回到 null，避免阻塞面板。
- Client 的 `bootstrap()` 若发现 saved root 与当前 Host 根不同，则不复用旧状态；开发/测试覆盖根不会悄然沿用另一根的状态。`expandedPaneId` 仅在内存里，不进持久化。

## Client 半部

`src/client/index.tsx` 注册两个 slot 后，`WorkbenchPanel` 挂载：

1. `bootstrap()` → 校验/恢复/新建 `createInitialState(root)`；
2. React reducer（`src/client/ui/state/workbench.ts`）管理页面、窗格、应用实例、文档和临时展开；
3. 任何 state 变化 450 ms 后 `state/save`（保存错误显示在顶栏，不把失败当成功）；依赖卸载时也尝试最后一次保存；
4. 页面 tab 和 PageSurface 常驻，只通过 CSS/inert 切换可见性；
5. Escape 收起 expanded pane；拖把手在根内更新比例（`clamp 0.08–0.92`）；
6. 读取/写入/PTY 全部走同源 `/agent-work-studio/api/*`，`api.ts` 统一处理 HTTP/JSON/envelope 错误。

### 终端

- `TerminalPane` 以 paneId 作为 `terminal.key` 调 `pty/start`。Host 若已有同 key 存活 shell 就复用并把它 resize 到当前终端尺寸；若已退出就移除并启动新 shell。
- Host 用 Python `resources/pty_bridge.py` 打开真实 PTY；输入/输出来回是 JSON line，data 为 base64 原字节。旧 Electron IPC 代码已删除，不依赖 `app.getPath()` 或 webContents。
- 输出缓冲为 `{seq, data}`，上限约 2 MB，只丢最旧块；Client 用 `cursor` 每 80 ms 递归 `pty/read`。如果工作台面板被 DSH 切走，React unmount 只停止轮询并销毁本地 emulator，**不会发 kill**；返回时 start 复用同 key，按 cursor=0 重读缓冲。关闭窗格先 `pty/kill` 再 dispatch；插件卸载/DSH 退出清掉所有终端。
- 终端输入经 Promise 链串行化，避免无权要求服务端保证同一 HTTP 连接上的多个请求顺序时输入乱序。
- wasm 内联意味着 bundle 变大，但不依赖新的静态资源路径。渲染字体/主题目前沿用初版深色配色。

### files/editor

- `FilesPane` 容器状态：每个目录的 children/loading/error 映射；根或刷新时清空。路径来自 Host 的已校验相对路径。
- `EditorPane` 只负责读文件、调度保存和错误展示；CodeMirror `CodeEditor` 是受控显示。文档以 `documents[path]` 共享，多编辑器窗格显示同一份内容。
- 保存时捕获 `contentAtSave`，成功后 dispatch `docSaved`；如果保存期间用户继续编辑，`content` 保留较新的值，所以继续显示未保存，避免覆盖/谎报已保存。
- 关闭/删除页面会清理不再被任何 app 引用的 documents；关闭单个终端窗格会释放对应 PTY。

## 相对重构前删除了什么

`src/main`、`src/preload`、`src/renderer`、`electron.vite.config.ts`、旧 DSH 客户端/连接探测/管理/PTY/测试都已删：

- `DshHostClient` 手写 cookie/RPC、`dsh:*` IPC、受管 `dsh web` 启动、URL 探测；
- webview 会话窗口、独立 partition、`dshWindow` preload、隐藏 DSH 导航的 CSS 注入；
- 重复的全局侧栏、会话/插件/技能窗口、窗口标签条和 `DshDialog` 连接设置；
- 旧窗口 reducer、DSH 目录轮询和工作台启动的生命周期代码。

DSH 原生侧栏、会话、插件与设置保持不变。重构前快照在 git 根提交 `dab3564`。

## 尚待演进

详见 [STATUS.md](STATUS.md)。主要点：只验证当前 macOS Desktop 版本；不包含跨 Host/多工作台实例；不把会话嵌入插件内部；要继续增加原生能力时优先用 DSH 官方 slot/service，而不是隐藏 DOM 或再加 shell。
