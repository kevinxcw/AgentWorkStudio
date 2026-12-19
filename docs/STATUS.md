# 状态 — DSH 平铺式工作台

> 更新：2026-12-19。DSH Desktop `0.3.0-rc.4`，macOS。只记录实际执行过的验证，不把设计意图写成已实现。

## 结论

`0.4.0` 把 0.3.0 的「每次点击 Session 新建一个顶层窗口」改成**工作区 + 窗口两层的平铺模型**：

- 顶部标签现在是**工作区**；每个工作区有可嵌套的布局树，里面同时显示多个 Session、插件页或本地窗口。
- 点击 Session / 插件默认在**当前工作区**自动选位平铺；已有目标则只聚焦，不重复。`新工作区` 显式创建空白工作区并在下一次点击时被填满；窗口标题栏也有「移到新工作区」。
- 拖动窗口标题栏把手可以跨工作区（或同工作区）移动窗口。停在目标窗口的右/左/上/下半区会出现预览；松开后目标窗口保留并压到另一半，被拖窗口占所选半区。切工作区的拖动会先停在标签上约 340 ms。
- 原生 DSH 文字被工作台 CSS 覆盖字体的根因已修：通用控制 reset 变为零特异性，字体族来自 DSH 自己的解析变量。

## 已完成

- [x] `WorkPage` 正式作为工作区；`layout: LayoutNode | null` 允许真正的空白工作区。顶部「新工作区」创建空画布，可点击 Session/插件、点引导内的本地窗口按钮，或拖入窗口。
- [x] `chooseInsertionSlot` 自动放置：所有窗口四边候选，按 `area × shape × widthFit² × heightFit²` 评分；保护过窄小区域，平局偏好右/下，不因拥挤自动新建工作区。
- [x] `openSessionWindow` / `openNativeWindow` 改为在当前工作区自动插入；仍按 sessionId/panelId 全局去重并切到已有工作区。
- [x] `dockPaneNode` 四向 dock：目标叶子保留，旧内容在另一半；同一 `paneId/appId` 被移动，不复制。
- [x] `movePane` reducer：跨工作区、同工作区重排、空白工作区 fill；先删源再插入，校验 self/未知/非法落点；源变空后保留工作区。
- [x] `movePaneToNewWorkspace`：显式把窗口移到只含它的新工作区；`addLocalWindow` 用于空工作区引导 / 自动平铺本地窗口；`closePane` 允许关闭最后一个窗口留下空工作区。
- [x] 指针拖动层：标题栏拖动把手；5 px 阈值；window-level pointermove/up/cancel、Esc、blur 清理；工作区标签停留 340 ms 切换；中心归一化方向判定；四向预览矩形 + 跟随标签。
- [x] 目标工作区预览/落点完全由指针位置决定；四向都是目标窗口的一半，不把标签当落点，不覆盖在原窗口上方；源布局与目标布局原子 commit。
- [x] 原生排版：删去 `.aws-root button/input/select { font: inherit }` 的高特异性覆盖；改零特异性 `:where(...)`；`--aws-font` 用 `--dsw-font-family`；focus/cursor 也降特异性，去掉全局 `code`/`::selection` 覆盖。
- [x] `schemaVersion:3`：validator 允许空 layout；schema 1（mode 默认关）、schema 2（保留合法 boolean mode）无损迁移；schema2 非法 mode 拒绝。
- [x] 版本/描述/文档更新为 0.4.0；旧主题、会话引用生命周期、native bridge、终端等 0.3.0 能力保留。

## 自动验证

最终执行结果：

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过：Client + Host |
| `npm test` | **7 个测试文件，64/64 通过** |
| `npm run build` | 通过：Host ESM、Client 1.95 MB（gzip 0.61 MB）、wrapper 成功 |
| `tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.json` | 通过 |
| `git diff --check` | 通过 |

测试构成：

- `tests/workbench.test.ts` 30：原有画布/文档/拆分/关闭保护；新增空白工作区点击填充、默认自动放置到编辑器下半区、拥挤仍不新开、native 页面同区自动插入、跨区去重、本地窗口入口、四向 movePane（identity/unsaved buffer 保留、几何各半）、同区重排、自落点 no-op、移出唯一窗口留空、fill 空区、movePaneToNewWorkspace；schema1/2→3。
- `tests/layout.test.ts` 18：指针四向命中及对角规则、四向预览矩形、四向 dock 的 first/second/direction/ratio、missing target、自动放置（单窗、默认主页最佳候选、宽矮窗口选左右、无空结果）。
- `tests/controller.test.ts` 3：boot/enable/disable/retain/release；重复打开 Session/native 同工作区不递增；空白工作区被重复 Session 点击时只聚焦旧工作区、空区保持空。
- `tests/host.test.ts` 5：原子读写/拒绝非法、损坏 JSON、旧 schema1/2 加载、bootstrap/fs、重载；`tests/files.test.ts` 5；`tests/terminals.test.ts` 1（fake PTY 协议，不占真实 PTY）。
- `tests/styles.test.ts` 2：断言通用 button/input reset 是零特异性、禁止高特异性 `.aws-root button|input|select|textarea|code` 回归、断言字体族来自 DSH 变量。

## 真实 DSH Desktop 验证

方式：本地仓库已经链接进当前 Desktop profile；改完 build 后通过 `plugin_manager set_plugin include:agent-work-studio false → true` 重载。CUA 读 AX/截图，系统指针（窗口已激活到前台）做真实拖动。验证前备份了原工作台状态，专用测试夹具只用于验证；验证结束后已恢复原状态。

已验证（2026-12-19）：

1. **旧状态恢复**：重载前有 3 个工作区（主页 + 两个 Session），模式开。重载后新 bundle 正常读回，所有已有工作区/pane/app/document 完整；持久化从 schema2 升为 schema3。测试结束后恢复的原始状态也是 schema3，3 个工作区、活动工作区仍为原会话，pages/panes/apps/documents 与备份逐项相同。
2. **空白工作区**：写临时夹具（主页 files/editor/terminal，无 session）后重载；点顶部「新工作区」，出现「工作区 2」当前标签与空白引导（文件目录 / 文本编辑器 / Ghostty 终端按钮），原主页布局未变。
3. **点击 Session 填满空区**：从侧栏点真实 Session「示例会话 A」→ 同一「工作区 2」出现真实会话窗口（完整宽度，有真实对话/输入框/环境侧栏），工作区数仍为 2，主页未变。
4. **默认自动平铺**：在已有一个 Session 的同一工作区再点真实 Session「示例会话 B」→ 顶部仍是 2 个工作区；工作区内自动分成上下两个完整真实会话窗口（各半高），都是 DSH 自己的 UI，未新增第三个工作区。
5. **跨区去重**：切回主页后再次点击已打开的「示例会话 B」→ 活动工作区回到「工作区 2」，仍为原两个 Session 窗口，主页未插入额外窗口；符合 controller/reducer 去重测试。
6. **跨工作区拖动 + 右半区预览**：从工作区 2 下方窗口的拖动把手按下，拖到「主页」标签停留，成功切到主页（标签有 pending 高亮 + ghost 提示）；拖到主页编辑器窗口右侧，截图看到右半蓝色预览矩形 + 「放入右半区」；松开后实际布局为 文件目录(19%) | 编辑器(23.5%) | 被拖 Session(23.5%) | 终端(34%)。目标编辑器从整列压成左半，Session 占原目标右半；持久化 paneId 相同，工作区 2 只剩另一个 Session 并占满。
7. **跨工作区拖动 + 上半区**：再把该 Session 的窗口从主页拖回到「工作区 2」标签停留，移入原 Session 窗口上半区，截图看到上半预览（标「放入上半区」）；松开后持久化几何为 incoming `{0,0,1,.5}`、原目标 `{0,.5,1,.5}`，工作区仍为 2，主页编辑器恢复原列宽。**上下支持在真实指针操作中已验证 top，四向由同几何单测覆盖 left/right/top/bottom 与 reducer 全部四向。**
8. **显式新工作区**：点当前上方 Session 的「在新工作区打开」按钮 → 新第三个工作区出现并以该 Session 为名，只有它一个满区窗口，原工作区剩下方那个 Session。顶部「新工作区」空白路径也已在第 2 点实测。
9. **字体修复**：对比修改前后截图，模型选择行「DeepSeek V4.1 Flash 1017 Default」和权限选择行「工作区内修改」的字体大小/字重/行高从继承的工作台 14ish 变回 DSH 的 13/20 regular 层级，随原生布局对齐。此处「展开」等原生按钮由同一条被覆盖的 `.button/.trigger` 规则修复；对「展开」没有单独做像素对照。
10. **其他**：真实 Session 都只打开/浏览，未发送任何消息；测试夹具未编辑或写入用户源文件；测试结束已恢复原 3 工作区，外部临时状态副本已删除。

### 没做到或没验证

- **没有整机/DSH 进程冷重启**：只做了 bundle reload + bootstrap 恢复、状态迁移、真实 UI 验证；没有退出再重开 DSH Desktop。
- **没有逐个真实指针测试全部四向**：真实指针只验证了右、上两个落点区；左、下由纯几何/ reducer 全量单测覆盖。也没有真实指针验证「同一工作区拖到另一个窗口重排」和「拖进空白工作区任意位置 fill」；两者 reducer/geometry 单测通过。
- **拖动后组件瞬态不保证**：实际拖动 Session 成功保留真实会话内容；持久文档、SessionReference、PTY、capture 在结构上保留。未逐个实测移动 CodeMirror 编辑器后的 undo 栈/光标、原生插件页的局部折叠状态，文档明确标为可能重置。
- **0.4.0 未重新手测模式开关后的即时恢复、插件页面窗口、分屏视图、终端输入输出**；这些 0.3.0 已实测且本轮改动没有改 native bridge/会话 provider/终端代码。本轮插件多次 reload 时终端曾显示 405 transient 失败，待 DSH 前台恢复/重试后运行；不再把热重载竞态写成已彻底解决。
- **未重新手工拖动 split 分隔线/双击 reset/拆分下拉**；沿用 0.3.0 代码与 reducer 测试。
- **没有在 Windows/Linux、DSH Web profile、其他 DSH 版本实测**；未做完整卸载/退出清理。
- **仍没有 OS 独立窗口**；多 Session 是同一 DSH 主区域内的平铺窗口，这是产品边界。

## 主要风险

1. **DSH 内部 client slot 合约**：live `main` entry component/props 捕获、`conversation.content(embedded)` factory、session-scoped child 的 SessionProvider、theme tokens 都是版本适配；DSH 升级需重验。拖动跨越子树会 remount 原生组件，若未来某原生页有仅存在组件本地、未写回 store 的状态，移动后可能丢。
2. **字体规则 must stay low-specificity**：任何重新加入 `.aws-root button { font: ... }` 的普通选择器都会再次覆盖 DSH `.button/.trigger`；`styles.test.ts` 防回归。DSH 未来若把文字放在非 button 且依赖继承的元素上，需按实际渲染样式复验。
3. **Host 权限/终端轮询**：仍是同用户 Node 进程与产品级路径校验，非 OS 沙箱；终端 80ms 轮询、2MB buffer，热重载 route 切换偶发 405，保留手动重试。
4. **状态兼容性**：schema3 含空 layout；新状态不能被旧 0.3.0 校验接受。文档/读取不会改写真实 DSH session 历史。
