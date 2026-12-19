# Handoff — DSH 工作台模式

更新：2026-12-19。先读 [STATUS.md](STATUS.md) 和 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 当前状态

- 包 `@local/agent-work-studio`，版本 **0.3.0**，仍是纯 DSH 插件（Host + Client），装在当前 Desktop profile 本地目录。
- 2026-12-19 的基线检查点：`f88d99f chore: checkpoint before workbench mode redesign`；此前的 DSH 插件版为 `4dbbd0d`。本次最终提交见 `git log`，提交前工作树应有 0.2.0 的完整场景可回退。
- 重启/重新启用后，默认状态的初次使用是 `modeEnabled:false`（原生 DSH 主区域）；用户打开侧栏底部「工作台模式」后进入新窗口管理器。
- 本文件写完并测试清理后的交付状态：状态文件保留一个干净主页（文件/编辑器/终端三窗格）并让模式保持开启或按验证需要合适状态；真实 DSH 会话内容未被编辑。见最终消息/最后一次 `git status`。

## 与 0.2.0 最重要的差别

1. **入口从 panellist 改为 footer switch**。不要再注册 `sidebar.panellist` 的 `agent-work-studio`；现为 `sidebar.footer.action` 的 `agent-work-studio.mode`（AXSwitch，`aria-checked`）。
2. **`main` key `agent-work-studio` 现在是一整层窗口管理器**，不是单页 home；默认 `modeEnabled:true` 时完全替代原生右侧主区域。关掉 mode 后 `layout.selectPanel(lastNormalPanelId)` 恢复正常 native main。
3. **`schemaVersion` 从 1 升到 2**：新增 `modeEnabled`、`AppKind: session|dsh-page`、`sessionId/panelId/title`。`0.2.0` 的合法 state 由 `migratePersistedState` 读取迁移为 v2 且 `modeEnabled:false`。`StateStore.load` 用迁移入口，保存仅 v2。
4. **新窗口不是截图/iframe/DOM 克隆**：
   - Session：`ctx.sessions.retain` 持有 reference → 主 entry 的 session child slot 的 `SessionProvider(session=ref)` → `conversation.content` factory `embedded` → 真实 chat/composer。
   - 其它 native main：`src/client/nativeBridge.ts` 包装 live main entry.component，捕获真实 slot props（授权 renderSlot、inject、store、t）后在 `NativePageWindow` 直接 render 原组件。
5. **主题**：`styles.css` 全量 token 化，CodeMirror 无 one-dark，Ghostty theme 用 computed token；不要重新引入固定深色 palette。

## 修改前必须知道

- **不要尝试从 `ctx.slots` 公开 API 直接渲染另一个 main key**：`renderSlot` 只允许 entry 自己声明的 children。native bridge 是故意做在当前 DSH rc.4 的 live entry 形状上；见 `nativeBridge.ts` 注释。升级 DSH 需要重验 `entriesOfSlot`/entry.component 可变、`conversation.content(embedded)`、SessionProvider props、`sidebar.footer.action`。
- **包装其它 entry 之后必须能还原**。`installNativeBridge` 的 cleanup 只在 `entry.component === wrapper` 时改回 original；新增 bridge 代码要保持该约束。
- **Session 引用生命周期**：由 `WorkbenchController.sessionReferences` 以 appId 为 key 持有；state 有该 app 就 retain；关闭窗口/删除 page 时才 release；模式关闭不 release；dispose 全 release。不要把 retain 只写在 SessionWindow 组件 effect 中——模式关会卸载它并丢失 draft。
- **`openSessionWindow`/`openNativeWindow` 按 `sessionId`/`panelId` 去重**。若已打开则只聚焦原 page。不要再加一个按点击次数新建 Session 的路径。
- **`modeEnabled` 是全局状态**：改它用 `controller.setModeEnabled`，它会处理 lastNormalPanel 与 layout.selectPanel。不要仅 dispatch reducer 更新布尔值而漏掉选择主面板。
- **终端 FitAddon bug**：Ghostty FitAddon 的 `_isResizing` 50ms guard 让“首次已可见时 fit”会丢掉一帧，因此 `fitNow` 后 70ms 有二次 fit；改终端 effect 不要删掉 `fitRetryTimer`。`theme` snapshot 变化会重建 emulator（Host PTY 仍在，buffer 会回放）。theme object 必须保持稳定，否则会反复重建。
- **终端启动 405 reload 竞态**：dev `plugin_manager set_plugin false/true` 重新挂载后，Host route 切换期间 `pty/start` 曾返回 plain 405；`TerminalPane` catch 现在最多 8 次指数退避。手动重试按钮仍保留。不要把这个现象当正常的 DSH 冷启动保证。
- **主题 token 与 DSH 字体**：`.aws-root` 用 DSH body 的 CSS vars；CodeMirror 的 `EditorView.theme` 值是 CSS var 字符串有效；Ghostty canvas 不能用 var，必须 `terminalThemeFor(host)` 用 probe 解析 computed color。
- **全局 CSS 的作用域**：`styles.css` 通过 `apply` 的 `ctx.effect` 作为 `<style data-plugin="@local/agent-work-studio">` 插入 head，所有选择器在 `.aws-root` 或 `.aws-mode-toggle` 下；不要添加无前缀的 `body`/`:root` 覆盖。
- **状态文件位置**：`$WORKBENCH_PLUGIN_STATE_DIR` 或 `$DSH_HOME/agent-work-studio/workbench-state.json`（缺省 `~/.dsh/agent-work-studio/workbench-state.json`）。旧 `.workbench-dev/` 不迁移；schema 1 指 0.2.0 的 DSH 插件状态。
- **旧 Electron 文件不恢复**：`src/main`/`preload`/`renderer` 等仍删除；从 git 根 `dab3564` 可看初版。不要重新引入 `DshHostClient`/受管 dsh/webview/第二套认证。

## 代码地图（新）

- `src/client/workbenchController.ts` — 模式、保存、Session refs、native capture map、boot、open handlers、panel title。
- `src/client/nativeBridge.ts` — main entry 的 live bridge；`conversation` 特判获取 retainedBy.mainView session ID；其它 panel capture。
- `src/client/ui/WorkbenchPanel.tsx` — 窗口条 + provider context（含 session child `renderSlot`、SessionProvider、sessions、theme）。
- `src/client/ui/components/SessionWindow.tsx` — direct SessionProvider(session=ref) wrapper。
- `src/client/ui/windows/SessionConversationView.tsx` — 真实 `conversation.content` factory composition。
- `src/client/ui/components/NativePageWindow.tsx` — captured original component render + error boundary。
- `src/client/ui/components/WorkbenchModeToggle.tsx` — sidebar footer switch。
- `src/client/ui/state/workbench.ts` — reducer 新 actions：`setModeEnabled`, `openSessionWindow`, `openNativeWindow`。
- `src/shared/validateState.ts` — schema 2 validation + migrate schema1；`src/host/stateStore.ts` load 走迁移。
- `src/client/ui/panes/terminalTheme.ts` — DSH CSS token → Ghostty palette；`CodeEditor.tsx` — token highlight style。
- `tests/controller.test.ts` — 3 个 controller lifecycle test（mock bootstrap/save + fake ctx）。测试 **30/30**（工作台16/host5/files5/terminal1/controller3）。

## 重新验证

```sh
npm run typecheck
npm test
npm run build
```

本地 reload：`plugin_manager set_plugin include:agent-work-studio enabled:false → true`。重新启用后若终端先前被旧 Host dispose，会重试启动；验证完清理状态与测试窗口。真实 DSH Desktop CUA 的要点：

- 窗口切换/按钮使用 accessibility tree 的 `invoke(id)`；侧栏 `AXRow` Session 行要实际 `click(id)`（`invoke` 只聚焦/展开不打开 Session）。
- 真实验证不要删改用户文档/会话。若要临时文件用 workspace `.tmp/` 并清理。
- 状态清理：停止依赖它运行（切 mode 或 reload），用 Host 正常 `state/save` 或在插件卸载后写规范 schema2 JSON（一个主页+三 app 写盘）。最后重启/启用插件让它读回；确认 `~/.dsh/agent-work-studio/workbench-state.json` 中无测试 session/plugin page、documents 空、root 是 home。不要把真实 DSH session 数据写进插件 state。

## 未闭环 / 下一步

- 未做 full DSH Desktop 冷启动验证；只做 controller bootstrap/load 与真实窗口 remount/模式开关、插件 reload。
- 未做 UI pointer smoke：拖 split、双击 reset、split select、Esc expand 的手动实测。代码沿用初版 + reducer 单测。
- 未做彻底 uninstall/清理链；本地 bundle disable/enable reload 已多次实测。
- 其它 DSH 版本/操作系统/Web profile 未测；nativeBridge 和 conversation factory 是最高风险升级点。
- 多 Session 可同时作为独立窗口保持，但本版没有把两个 Session 放同一 split；如果用户后续要 side-by-side，需要设计“在拆分菜单选择已有 Session”的 UI，并扩展 layout/session ref 机制。
