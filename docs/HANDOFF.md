# Handoff — DSH 插件版 Agent Work Studio

更新：2026-12-18。先读 [STATUS.md](STATUS.md) 的实测结论，再看 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 现在的状态

- 仓库根就是 **DSH 插件包**，包名 `@local/agent-work-studio`，版本 `0.2.0`，不是 Electron App。
- 当前 DSH Desktop profile 已通过 `plugin_manager install_bundle` 本地目录安装到本仓库，行 `agent-work-studio` enabled，`application: applied`，无 warnings。
- DSH 用户当前看到的是干净的初始「工作台」主面板（默认 home 根、一个主页、文件/编辑器/终端三窗格），`~/.dsh/agent-work-studio/workbench-state.json` 是清理旧测试后重新生成的初始状态。
- 重构前完整基线：git 提交 **`dab3564` — chore: snapshot before DSH plugin migration**。最终提交见 `git log`；工作区基线是干净的，之后是全量 DSH 插件重构。
- 没有改 DSH 的 profile 配置源码，也没有改 `~/.dsh` 下既有用户插件；只通过 DSH 的插件管理安装了本插件，并写入本插件自己的状态文件。真实 DSH 会话内容没有编辑。

## 已完成的关键变化

- 删除整个 `src/main` / `src/preload` / `src/renderer` 和 Electron 构建，删除手写 DSH auth/RPC/管理器、webview 会话、全局侧栏及 DSH 重复界面。
- 新 `src/host/`：DSH Host 行在 DSH 自己的 webServer 上提供同源、已认证、仅 owner 的 `/agent-work-studio/api`；包含文件读取/写入、状态、PTY。
- 新 `src/client/`：注册 `sidebar.panellist`（id `agent-work-studio`, order 1）和 `main`（key `agent-work-studio`），只渲染 Workbench 自己的画布。
- 新构建：Host `tsc` ESM → `out/host/index.js`；Client Vite CJS → `scripts/wrap-client.mjs` 包成 `window.__ModuleLoader__.load` → `out/client/client.js`；React/jsx-runtime 外置到 DSH 模块表，Ghostty WASM 内联。
- 新测试 23 项（详见 STATUS），新 README/ARCHITECTURE/STATUS/本文件/PROJECT_GOAL。

## 修改前先知道

1. **不要重新引入 Electron 壳或第二套 DSH 连接**。DSH 的会话、插件、技能全部用原生 surface；连接、token 和受管 Host 逻辑是刻意删除的。
2. **不要注册/替换整个 `sidebar`**。当前有官方增量点：`sidebar.panellist` 列表增加按钮；`main` 注册相同 key 的主面板。`sidebar` single 被 DSH 的 SidebarRoot 占用，注册它会连 DSH 工作区/会话导航一起遮掉。
3. **客户端没有 Node/Electron 权限**。文件与终端操作只能在 Host 半部，经自注册的 host route 调用。Host 调用已通过 owner gate；继续保持。
4. **DSH 的 v0.3.0-rc.4 slot 诊断可查询**：`cordis_inspect` client `Slots.listSubTree`（root 取 `sidebar.panellist`/`main`）。文档里不要把内部 slot 说成永久稳定 SDK。
5. **`out/` 是构建产物且被 gitignore**。DSH 安装链接的是本仓库；改源码后必须 `npm run build`。DSH 会看到 mtime 变更，但未验证自动 HMR，让页面 reload 或重新打开面板最稳妥。
6. **状态文件名和路径是新的**：`$WORKBENCH_PLUGIN_STATE_DIR` 或 `$DSH_HOME/agent-work-studio/workbench-state.json`（缺省 `~/.dsh/...`）。旧 `.workbench-dev/workbench-state.json` 不会迁移，也不该用。
7. **文件树跳过符号链接条目**；路径 escape 检查仍在真实读写。不要把 uni-dirent 过滤误当安全边界本身。
8. **终端资源**：paneId 就是 terminal key；面板卸载不会 kill，关闭 pane 才 kill；Host dispose 杀所有。本环境 shell 直接分配 PTY 会 `out of pty devices`（所以 vitest 用 fake bridge 协议测试），但真实 DSH Host 进程里的 PTY 在本次实测可用；最终手测终端任务已完成并清理。
9. **旧 `.workbench-dev/` 是重构前本地 Electron 状态**，在 `.git/info/exclude` 中，不在 git 里；可不用再碰。

## 重新验证的方法

```sh
npm run typecheck
npm test
npm run build
```

- 自动测试：4 files / 23 tests；终端测试是协议 fixture，不分配真实 PTY。
- DSH Desktop 真实验证（需要看当前原生窗口，不能只靠单测）：
  1. 左侧栏有「工作台」入口且其余原生项还在；点击后应看到单个主页 + 三窗格。
  2. 文件树从真实 home 展开 `Projects/AgentWorkStudio`，打开 README 或 package.json 应显示编辑器；编辑小测试文件并保存后核对磁盘。
  3. 终端输入 `printf 'AWS_TERM_OK\n'`，观察输出/提示符；关闭终端窗格后不应残留 `pty_bridge.py`。
  4. 点击新建页面，切到原生会话、再点回工作台，应恢复页面与文档；终端应回到仍运行的原 shell。
  5. 手工验证后清理自己建的测试文件并把测试状态删掉或重新打开得到初始画布。本次已清理；不要再删用户真实文档。
- 重新安装/升级时通过 DSH 插件管理的本地目录或 `plugin_manager install_bundle`；不要手改 profile 的 package.json/cordis.patch.yml。

## 未闭环（下一会话优先）

- DSH Desktop 全进程重启后的冷启动恢复尚未实测（面板 remount + StateStore 新实例 load 已测）。
- 在 UI 中实际拖动分隔条/重置比例/下拉拆分未手动跑过，虽然对应 reducer 单测通过且沿用初版组件。
- 本地链接 bundle 改动后的 DSH HMR 机制未完整验证；按 STATUS 保守描述，不保证自动刷新。
- 如要继续打磨：视觉搭配 DSH 明/暗主题、终端输出改为更高效的流、补文件管理操作/Git；先不要重新做 DSH 会话窗口/连接层。
