# Handoff — DSH 平铺式工作台 0.5.0

更新：2026-12-19。先读 [STATUS.md](STATUS.md) 与 [ARCHITECTURE.md](ARCHITECTURE.md)，目标和边界见 [PROJECT_GOAL.md](PROJECT_GOAL.md)、[README.md](../README.md)。

## 当前状态

- 包 `@local/agent-work-studio`，版本 **0.5.0**，纯 DSH Host + Client 插件；已 build 并链接进当前 Desktop profile。
- 用户真实工作台状态：原 3 个工作区（主页 files+terminal、两个真实 Session、文件目录/Agents），modeEnabled:true，schema 已迁到 4。UI 测试段临时添加的窗口/根目录/重命名/隐藏开关均已恢复，清理后的状态是原备份迁移到 4 的结果。
- **不要直接改真实 state**：先 `plugin_manager set_plugin include:agent-work-studio enabled:false`，等约 1–2 秒，再用高权限写回备份，再启用并等 2 秒。热 HMR 可能只换 Client 不换旧 Host/controller（本轮曾见旧 schema 保存报「状态结构无效」），完整的停用/等待/启用后恢复。
- 当前真实状态已由本地代码（schema4）保存；临时夹具目录 `/tmp/agent-work-studio-ui-fixture` 与测试备份已清理。

## 本轮最重要的改动

1. **schema 4**：`AppInstance` 增 `fileRoot/showHidden/directory/customTitle`；editor `filePath` 和 `documents` key 改为**绝对路径**；`WorkbenchState` 增临时 `focusedPaneId` 与 `terminalCwds`（`toPersistedState` 和 `fromPersistedState` 明确剔除/初始化）。旧 schema1/2/3 迁移在 `migratePersistedState`，旧 `workspaceRoot` 仅作迁移基线和 boot 一致性。
2. **每窗口目录上下文**：`paneDirectory(state,paneId,sessions)` 是标题副标题与新建默认值的唯一来源；无 focus 的默认由 `WorkbenchPanel.openNewWindowDialog` 用 `controller.home` 而不是用最大目标窗口的目录。`largestPaneId` 只决定位置目标（无 focus 时），不要把 home fallback 写回全局根。
3. **文件根**：`WorkbenchFiles` 已放开旧 home 边界（绝对/`~`，相对只作旧 fallback）；`FileEntry.path` 是绝对路径；`fs/stat` + bootstrap.home 是新协议。路径纯函数在 `src/shared/paths.ts`，不要 import Node path 到 client。files `setFilesRoot`/`setFilesShowHidden` 都只改该 pane 对应 app；FilesPane 绝对路径为 key。
4. **窗口交互**：`PaneView` 左键 pointerup 在 `beginWindowDrag` 的 `<5px` 阈值内触发 `focusPane`+`toggleExpand`；右键只开 `ContextMenu`（5项）。重命名 `customTitle`，空名清除；`requestClosePane` 统一 confirmation/kill/150ms fade；标题栏原 move-new-workspace/expand/close 保留，旧拆分下拉已删。窗口打开默认去重仍全局按 sessionId/panelId。
5. **统一新建**：`NewWindowDialog` + `createWindow {spec,placement}`。placement 非空用 `dockPaneNode`，空区 leaf，缺省 fallback `chooseInsertionSlot`。文件/编辑器/终端默认目录来自 focus 的 `paneDirectory`；编辑器 `FileChooserDialog` 只列非隐藏项但可手输；表单异步先用 fs/stat 校验再 dispatch。`createNativeSession` 用 `workspaces.create({path})` + `uiWorkspace.connectWorkspace`，会复用该工作区已有 blank（本轮复用 dd473… 旧 blank，不新建）。`openNativePageWindow` 对未捕获原生页暂存 placement、`layout.selectPanel` 捕获、`openNativeFromMain` 消费 placement 后选回 PANEL_KEY；有 capture 或已打开普通路径直接 reducer。`listNativePages` 来源 sidebar.panellist。
6. **终端 cwd**：TerminalManager session 有 per-shell `cwd`；`pty/start` 接受 cwd（已有会话忽略新 cwd并返回 live cwd）；`resources/pty_bridge.py` 的 `cwd_watcher` 用 lsof/`/proc` 发协议 cwd 帧；`PtyReadResult.cwd` → TerminalPane `setTerminalCwd`。只做本地 shell 进程 cwd，不追踪 SSH/子进程内部目录；cwd 非持久化。
7. **动画**：`PageSurface` FLIP `useLayoutEffect`（按 paneId 的 rect，跳过 split resize；active 切换首帧不动画；`takeLayoutOrigin` 给拖拽 preview 起点）；`is-closing` CSS fade；dialog/menu keyframes；reduce-motion 跳过。动画只动 DOM，不改 reducer。
8. **工作区菜单**：tab 右键三项（新建/重命名内联/关闭），双击也进入同名 inline；关闭沿用 `closeWorkspace` 建筑；最后不可关闭。

## 不能弄坏的约束

- **Session 引用生命周期**仍按 appId retain/release，关闭窗口/删除工作区时释放，拖动不释放，mode 关闭不释放，dispose 全部 release。新 Session 窗口同样走 `SessionProvider`，不要复制 DSH conversation UI。
- **native bridge** 是当前 DSH 0.3.0-rc.4 live main entry 的版本适配；`openNativeFromMain` 既处理 sidebar 触发也处理 pending placement。未捕获页的临时 main 选择是必要路径，不要去掉 capture 检查，否则窗口只剩占位。
- **普通点击默认插入当前工作区**；只有 `addPage` / `movePaneToNewWorkspace` 显式新建工作区。已打开 Session/panel 只切回 focus 旧窗口，哪怕当前是空白工作区。空工作区 last window 可关留下 layout:null；最后工作区不可删。
- **remount 边界**：拖动/跨页仍只保证持久 docs/Session ref/PTY/native capture；CodeMirror undo/cursor、原生页局部折叠状态等可能重置。FLIP 仅过渡，不可承诺保活。
- **主题**：只 `.aws-root`/`.aws-mode-toggle`；DSH token；字体 reset 必须保持零特异性 `:where(...)`，`tests/styles.test.ts` 防回归。Ghostty 主题从 computed token 建。
- **保存**：controller 450ms debounce；StateStore.save 只收 schema4。改真实 state 前先停插件、等待、写入；重启后等新 Host/Client 加载（HMR 半加载状态曾导致保存拒绝）。不要放大 CUA 读到的 reasoning 文本到文档。
- **文件权限不再有 home 边界**：这是用户明确要求，由 OS 同用户权限限制；`WorkbenchFiles` 保留空路径/非法类型/读校验，`FileEntry` 仍跳过符号链接条目；新窗口合法路径仍需绝对/`~`。
- **cwd 探测**：不要改 shell rc/Prompt；当前每约 0.7s 每 PTY lsof 轮询是 best-effort；失败回退最后/起始目录，远端不反映。

## 文件地图

- `src/shared/{types,paths,validateState}.ts` — schema4、共用路径、当前校验+1/2/3→4迁移。
- `src/host/{files,terminals,workbenchHost}.ts` + `resources/pty_bridge.py` — 任意目录文件 API/stat、per-cwd PTY、bootstrap home、cwd watcher。
- `src/client/workbenchController.ts` — home snapshot、`listNativePages`、`pickDirectory`、`createNativeSession`、`openNativePageWindow`/pending capture、保存。
- `src/client/ui/state/{workbench,layout,windowPresentation}.ts` — reducer（focus/dirs/settings/createWindow/dedupe/migrate）、dock/choose/largest、自动标题。
- `src/client/ui/WorkbenchPanel.tsx` — context、workspace tab context menu、inline rename、global new button、drag threshold + preview origin、closing timers、FLIP origin、Esc。
- `src/client/ui/components/{PaneView,NewWindowDialog,ContextMenu,PageSurface,WorkbenchContext}.tsx` — title menu/subtitle/rename、统一表单+文件浏览器、菜单、FLIP。
- `src/client/ui/panes/{FilesPane,TerminalPane}.tsx` — root/path form、hidden toggle、per-terminal cwd dispatch。
- `src/client/ui/styles.css` — reset 在前；菜单/弹窗/表单/副标题/动画在文件末尾附近。
- 测试 `tests/workbench.test.ts` 等 8 文件 78 项；`tests/paths.test.ts`、`tests/fixtures/fake-terminal-bridge.py` 的 `cwd` 帧是信号。

## 验证 / 重现

```sh
npm run typecheck
npm test
npm run build
npx tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.json
npx tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.host.json
git diff --check
```

本地重载：`plugin_manager set_plugin include:agent-work-studio enabled:false`，等约 2 秒，再 `true`，等 2 秒；若窗口在别的 Space，用 `dshApp.activate()`。最终 UI 正常显示「已保存」；CUA AX 的全局 bounds 是负坐标（窗口 x≈-2560），第 3 列截图坐标 ≈ `(global+2560)*2000/2560`。`invoke(id)` 对 `AXMenuItem` 和很多按钮比坐标点击稳；真实拖拽需系统输入并显式释放。

## 未闭环 / 下一步

- 没有整机冷重启、Windows/Linux/Web profile/其他 DSH 版本；native bridge / SessionProvider / conversation factory / theme tokens / `connectWorkspace` 仍是升级风险点。
- 真实验证仅覆盖 STATUS 列的路径：UI 测了文件根/隐藏/两个文件窗口独立、标题菜单重命名+左键展开、工作区菜单三项、空区弹窗默认 home、终端 subdir 起始与 `cd /tmp` 后标题+默认跟随、编辑器文件浏览器选 note.md + 右半创建、DSH 自动化任务新窗、新建 DSH Session 复用旧 blank。未逐个真点全部菜单/全部方向/空编辑器创建/已有 Session 重选聚焦，也未逐帧录屏验证动画。
- 0.5.0 未重跑 0.4.0 全套真实指针跨区拖动；旧 reducer/geometry 测试全部保留通过。继续工作先看他人的后续改动与实际真实 state，不要覆盖。
