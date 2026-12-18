# Handoff — 用户级多窗口 Workbench

> 更新：2026-12-18。真实测试和边界先看 [STATUS.md](STATUS.md)，设计看 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 现状

- 工作区不是 git 仓库，没有提交；正常启动根目录现在是 `os.homedir()`，`WORKBENCH_WORKSPACE` 只用于隔离开发/smoke。
- 工作台全局侧栏读真实 DSH Host 状态；顶部是独立窗口标签（home/session/plugin/skill），所有打开窗口保持挂载；设置是应用内模态。
- 会话窗口通过 `src/preload/dshWindow.ts` + 每个窗口独立的 `dsh-win-*` 非持久 partition，将目标 `sessionId` 写入该窗口 DSH 客户端；不再使用旧全局共享 `persist:dsh-workbench` localStorage 的方案。旧 `DshSessionPane.tsx`/`DshSessionsPane.tsx` 仍在仓库但已不在 PaneView/初始页使用，后续可删。
- `src/main/dshClient.ts` 是主进程已认证 RPC 客户端，负责真实 sessions/plugins/skills、启停和技能文件读取。token/cookie 不暴露给 renderer。
- 最新构建和 38 单元测试通过；更新后的 `scripts/smoke.mjs` 在真实 Electron 中通过受管 Host 的会话双窗口、插件启停同步、技能窗口、重启重绑回归。

## 最重要的未完成事项

1. **真实 Desktop Host 接入尚未闭环**：当前实测只覆盖工作台自己的受管 `dsh web` Host。真实 `~/.dsh/profiles/web` 无 Desktop 的自定义插件，Desktop 的私有 cookie 不可读、Remote connection 项被 Desktop 隐藏。下一步应在 DSH 官方能力/插件层提供工作台可消费的受控 loopback 登录或配对，不要窃取 cookie/不要修改用户真实 profile 来假装同步。不要直接把 `desktop` profile 再启一个进程：实测独立 CLI 报 `profile "desktop" is managed exclusively by the Electron application`，而且多 Host 运行会冲突。
2. 插件窗口是 Host 数据驱动的状态/启停管理页；还不是所有 DSH 插件自带配置表单的原生承载。可接 `settings.describe/mutate` schema 表单或原生插件页。
3. 会话里 `/skill` 触发的 DSH 原生右栏被隐藏，没有转成新建工作台技能窗口；目前入口是侧栏技能列表。
4. 当前共享测试环境 PTY 资源耗尽（`python3 pty.openpty()` 直接失败），所以最终 smoke 的终端断言跳过；PTY 可用时用 `WORKBENCH_SMOKE_NO_SANDBOX=1 WORKBENCH_SMOKE_REQUIRE_PTY=1 node scripts/smoke.mjs` 重测真实终端。
5. `out/` 是最终构建；`.tmp/` 已清理，不要依赖临时 probe 文件。`test-results/` 是本地测试产物，仅用于目视检查。
6. 不要修改用户真实 `~/.dsh` 或真实 DSH Desktop 配置来测试；继续用隔离 `.tmp/smoke/dsh-home`。第一次正常启动仍会按 DSH 自己规则使用/初始化用户 `~/.dsh/profiles/web`。

## 快速验证

```bash
npm test
npm run typecheck
npm run build
WORKBENCH_SMOKE_NO_SANDBOX=1 node scripts/smoke.mjs
```
