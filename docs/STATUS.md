# 状态 — DSH 平铺式工作台

> 更新：2026-12-19。版本 `0.5.0`，DSH Desktop `0.3.0-rc.4`，macOS。只记录实际执行过的验证，不把设计意图写成已实现。

## 结论

`0.5.0` 在 0.4.0 的工作区/窗口平铺、四向拖动和自动放置之上，补齐了窗口级目录上下文与操作入口：

- 文件目录窗口有自己的根目录与隐藏文件开关；路径栏可输入 `/...`、`~/...` 或相对当前根的路径，并由 DSH/系统目录选择器选目录。两个文件窗口可以有不同根目录并各自保存。
- 左键单击窗口标题快速展开/收起；右键标题打开「新建窗口… / 重命名窗口 / 展开或收起 / 移到新工作区 / 关闭窗口」。标题栏原有三个按钮保留，旧「＋ 拆分」下拉删除。
- 顶部只有一个独立「新建窗口」按钮。弹窗左侧是窗口类型，右侧是初始设置和相对 focus 窗口的上/下/左/右半区：文件、编辑器、终端、Session（已有/新建）、DSH 页面。新窗口占所选半边，目标缩到另一半；空工作区占满。
- 每个窗口标题后显示自己的目录副标题。默认目录从 focus 窗口自身上下文取（文件根、编辑器目录、终端实时 cwd、Session cwd），无 focus 时回退 `~`，所有字段都只是可改的初始值。
- 工作区标签右键只有「新建工作区 / 重命名 / 关闭」；重命名为原地编辑。
- 展开、新建、关闭、拖拽落位加入过渡动画，尊重系统减少动态效果。

## 已完成

- [x] schema 4：`fileRoot/showHidden/directory/customTitle`；editor `filePath` 与 documents 键改为绝对路径；schema 1/2/3 合法旧状态无损迁移；`focusedPaneId/terminalCwds/expandedPaneId` 不持久化。
- [x] `src/shared/paths.ts`：`~` 展开、路径归一化、相对目录输入、父目录、home 缩写。`WorkbenchFiles` 接受任意本机绝对/`~` 路径，列目录返回绝对路径；新增 `fs/stat`；5MB、二进制、目录/文件类型校验保留。
- [x] 独立文件设置：点击根路径内联切换（校验目录后 `setFilesRoot`），列表右键勾选「显示隐藏文件」（`setFilesShowHidden`）；两个设置都按 pane 的 app 保存，切换立即重绘。
- [x] `TerminalManager` per-terminal 起始 cwd；PTY 桥用 lsof/`/proc` 查询本地 shell 真实 cwd 并回传 `PtyReadResult.cwd`；`terminalCwds` 进临时状态，标题与新建弹窗默认目录跟随 `cd`。重连已有 shell 保持自己的 cwd，重启/新终端回到起始目录。
- [x] 焦点：点击窗口设 `focusedPaneId`，切工作区清空；新建/移动后获得焦点；新窗口弹窗无焦点时用 `largestPaneId` 作视觉位置目标但默认目录仍是 home。
- [x] 标题后目录副标题（`paneDirectory` + `formatHomePath`）：files/editor/terminal/session 各有来源，DSH 页无来源时隐藏；长路径截断、title 完整路径。
- [x] 标题左键：在原拖动阈值内（`<5px`）pointerup 同时 focus + toggleExpand；拖动/右键/操作按钮不会误触。`Esc` 可收起 expanded（有菜单、弹窗或可编辑焦点时不触发）。
- [x] 标题右键菜单 + 自定义标题（内联输入，空名恢复自动标题）；`requestClosePane` 统一脏文档确认、终端 kill、150ms 淡出后删除。
- [x] 统一 `NewWindowDialog`：五种类型、初始设置、文件浏览器、已有 Session 搜索选择、新建 Session 工作目录、DSH 页面列表、上下左右 3×3 位置控件、空区占满、错误提示与禁用。
- [x] reducer `createWindow {spec,placement}`：绝对路径校验、空区叶子、`dockPaneNode` 所选半区、自动放置 fallback、所有新窗 focus；Session/DSH 页面先按 id 全局去重，再决定创建。
- [x] 原生 Session 新建：`workspaces.create`（对已有路径幂等）→ `uiWorkspace.connectWorkspace` 得 DSH blank Session；窗口用正常 SessionProvider 显示原生新会话界面，不发送消息。
- [x] 原生 DSH 页面列表来自 `sidebar.panellist`（插件/分屏视图/自动化任务/代码评审/Agents 等），没有历史 capture 的未访问页面通过短暂 main 选择捕获 live props，再应用待用 placement 回工作台。
- [x] 工作区 tab 右键三项；原地重命名 Enter/blur 提交、Esc 取消、忽略空名；关闭继续保护最后工作区并沿用确认。
- [x] `PageSurface` FLIP + `takeLayoutOrigin` 拖拽预览到最终布局；新窗淡入、关闭淡出、邻窗补位；弹窗/菜单/关闭过渡；`prefers-reduced-motion` 降级。
- [x] 版本/描述/文档统一为 0.5.0；源码不含运行时外部依赖注入或第二套权限模型。

## 自动验证

最终执行结果：

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过：Client + Host |
| `npm test` | **8 个测试文件，78/78 通过** |
| `npm run build` | 通过：Host ESM、Client 约 2.0 MB（gzip 约 0.62 MB）、wrapper 成功 |
| `tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.json`、host 同参数 | 通过 |
| `git diff --check` | 通过 |

测试覆盖：

- `workbench.test.ts`：0.4.0 的自动放置/空区/四向 movePane/文档测试保留；新增焦点生命周期、自定义窗口名不改目录、两个文件窗口根与隐藏开关互不影响、`paneDirectory` 各种来源与运行时 terminal cwd、`largestPaneId`、`createWindow` 四向/空区/五类 spec、Session dedupe、schema3→4 相对路径迁移、临时字段剔除。
- `layout.test.ts`：四向命中和预览、dock、自动放置保留，新增 `largestPaneId`。
- `controller.test.ts`：boot/mode/retain 保留；新增 `pickDirectory`、`createNativeSession` 的 workspaces.create+connectWorkspace 调用、retain 新 Session、未捕获 DSH 页面 main 选择→`openNativeFromMain` 的 placement。
- `files.test.ts`：任意绝对根与 `~`、绝对 `FileEntry.path`、`fs/stat`、读写旧根外目录、非法/二进制/大文件拒绝。
- `terminals.test.ts` + fake bridge：原有流/输入/resize/exit；新增 per-terminal 起始 cwd、已有会话保持 cwd、cwd 协议帧更新、无效目录拒绝。
- `host.test.ts`：schema1/2→4、bootstrap `home`、fs/stat、绝对路径 list、重载。
- `paths.test.ts`：归一化、`~`/相对 resolve、legacy 路径、显示缩写与截断。
- `styles.test.ts`：原有零特异性字体与 token 防回归。

## 真实 DSH Desktop 验证

方式：本地仓库已链接到 Desktop profile；最终 build 后重新启用插件并等 Client/Host 都装载新 bundle。CUA 读 AX/截图并用鼠标键盘操作；开始时备份原状态。**注意：热构建后的第一次 Client HMR 曾让旧 controller 缓存 schema3 导致保存校验失败；等待 Host 完整卸载再启用（中间等 2 秒）后，新 client/host 正常把状态写为 schema4。** 最终恢复原状态后再次启用也成功迁移并显示「已保存」。

已验证（2026-12-19）：

1. **旧状态恢复**：原状态 3 工作区（主页 files+terminal、用户会话、文件目录 Agents 页）、schema3、mode 开启；完整重载后正常迁移到 schema4 并保存，原工作区/pane/app id、标题与文档信息保持一致；最终恢复并重载后仍是原 3 工作区（schema4，活动工作区为用户原会话）。
2. **文件根切换**：主页点击根路径按钮，输入 `/tmp/agent-work-studio-ui-fixture` → 切换。实际界面仅列 `other/subdir/alpha.txt`；标题栏副标题也立刻变为该目录；持久化该 files app 的 `fileRoot`。文件列表未显示 `.hidden-note.txt`。
3. **隐藏文件右键开关**：在列表右键打开菜单，只有可勾选的「显示隐藏文件」；点击后出现半透明的 `.hidden-note.txt`；持久化 `showHidden:true`。这是该文件窗口的 app 字段。
4. **统一新建 + 下方位置 + 文件独立设置**：点顶部唯一「新建窗口」，标题明确“占据‘文件目录’的下方半边”，默认根是 focus 文件窗口当前 `/tmp/.../ui-fixture`。把根改为 `/tmp/.../ui-fixture/other`、勾显示隐藏、选下方，创建后底部出现第二个文件窗口；它读 `other/.keep` 与 `other.txt`，顶部窗口仍读原根，终端仍占右列。持久化几何：左列 column ratio=.5（原 files 在上、新 files 在下）；两个 files app 分别保存 `{root,other,showHidden:true}` / `{root:ui-fixture,showHidden:true}`。
5. **标题栏左键展开/收起 + 右键菜单**：在新文件窗口标题上右键，菜单准确有五项；选「重命名窗口」进入内联输入，输入「数据目录」回车后标题更新而副标题仍是 `/tmp/.../other`，`customTitle` 持久化。左键点击「数据目录」标题 → 窗口展开覆盖整工作区；再点一次收起回原底部半区。`Esc` 收起代码路径也已存在。
6. **工作区右键菜单**：右键「主页」见「新建工作区 / 重命名 / 关闭」；新建后出现「工作区 4」空画布，引导中已去掉原来的三枚本地窗口按钮且没有 focus；右键新标签选重命名，内联输入「临时测试工作区」回车生效；右键再选关闭后回到原 3 个工作区。新建/重命名/关闭均实际走通。
7. **无 focus 的默认目录/空区**：在「临时测试工作区」空区点「新建窗口」，弹窗显示“当前工作区为空，新窗口会占满整个工作区”，根目录默认 `~`（不是旧全局 root 的显示值，实际就是 home），位置选择隐藏。切到「终端」，起始目录同样默认 home。
8. **终端起始目录 + 实时 cwd**：在空区创建终端，起始目录输入 `/tmp/.../ui-fixture/subdir`。创建后占满空区，标题副标题显示实际 cwd（macOS `/tmp` 解析为 `/private/tmp/...`）；在终端输入 `cd /tmp\n` 后，标题在轮询后更新为 `/private/tmp`。再次打开弹窗时默认根目录已是 `/private/tmp`、位置目标是 focus 的「Ghostty 终端」——证明动态 cwd 同时驱动标题和默认配置。`terminalCwds` 未写入持久化文件。
9. **编辑器初始设置 + 文件浏览器**：同一弹窗切「编辑器」，默认目录仍 `/private/tmp`；切「打开已有文件」，点「浏览文件」打开内置文件选择器，从 `/private/tmp` 进入 `agent-work-studio-ui-fixture` → `subdir` → 选择 `note.md`；弹窗文件路径显示真实绝对路径。选择右侧创建后，编辑器出现在终端右半区并真实显示 `hello from editor fixture` 内容；标题 `note.md`、目录副标题 `.../subdir`。
10. **DSH 页面分类与未访问捕获**：弹窗「DSH 页面」列出 插件、分屏视图、自动化任务、代码评审、Agents(已打开)。选择「自动化任务」并创建：短暂经过 main 捕获后回到工作台，新窗口落在刚建编辑器右半区并真实渲染 DSH「自动化任务」页面（有任务列表/按钮），不是占位图。
11. **Session 分类与 DSH 原生新建**：Session 右栏先显示真实已有会话列表（搜索框、选中项、cwd 提示）；切「新建 Session」，工作目录字段默认 home（因为 focus 是无目录的 DSH 页）。改为 `~/Projects/AgentWorkStudio` 并创建后，右侧出现真实 DSH 新会话窗口（hero「探索未至之境」+ composer），已落位；没有发送任何消息。DSH 的 `connectWorkspace` 复用了该 workspace 已有的空白 Session（文件创建时间为测试前 12-18），没有新建会话记录。
12. **清理**：恢复备份状态并完整重载后最终为 schema4 的原 3 工作区/原窗口安排，页面名仍是「主页 / 示例工作区 D / 文件目录」；所有临时文件目录、临时窗口、临时重命名/根/显示隐藏设置均不在状态中；没有发送真实消息或编辑用户源文件。

### 没做到或未验证

- **未做整机/DSH 进程冷重启**：验证的是 host/client 插件 reload + bootstrap 迁移 + 真实 UI；主应用进程未退出。
- **动画未逐帧录屏验证**：代码中 `.animate`/FLIP、`is-closing`、dialog/menu keyframes 存在且交互后最终布局正确；屏幕截图无法可靠量测 150–190ms 的中间帧，因此不宣称做过逐帧视觉验收。
- **不是每个菜单项都真实点击**：窗口菜单的5项已打开核对，实际点了「重命名窗口」；其余新建/展开/移到新工作区/关闭分别由现有按钮、全局弹窗和 reducer/单元测试覆盖；工作区菜单三项都实际走通。未手测「有未保存修改时关闭」的确认对话框，但代码路径沿用原0.4逻辑并保留未保存保护。
- **未真实操作**：标题栏点击以外的键盘辅助操作、相对路径/`~` 输入（仅纯函数单测）、空白编辑器创建（真实只建了打开已有文件）、已有 Session 的再次选择只聚焦（单测覆盖 reducer），以及原生 DSH 页已打开后的重捕获聚焦。未逐个手测四个方向（真实了下方、右侧；左/上由同 `dockPaneNode` 几何与 reducer 测试覆盖）。
- **终端 cwd 的边界**：只验证了本地 zsh 执行 `cd /tmp`；未测 SSH 进入远端、sudo 新 shell、shell 内运行改变自身 cwd 的子进程。桥用 lsof 轮询是 best-effort；读不到会保留上次/起始目录。极端目录名/权限拒绝未在真实 UI 覆盖。
- **原生 Page 创建会短暂切换 DSH main**：新页面窗口第一次打开时有一小段工作台→原生页→工作台切换；最终窗口渲染正确，未做低端机器性能/闪烁量测。
- **0.5.0 未重做 0.4.0 的跨区真实拖动和旧 Session 点击自动平铺全套手测**；相关 reducer/geometry 测试保留通过，0.4.0 的实测记录仍在历史提交中。未在 Windows/Linux、DSH Web profile、其他 DSH 版本验证；未做完整卸载/退出清理。

## 主要风险

1. **DSH 内部 slot 合约**：live main entry 捕获/props、conversation.content(embedded)、SessionProvider、theme tokens、`uiWorkspace.connectWorkspace`、`workspaces.create` 都按 DSH 0.3.0-rc.4 适配；升级后需复验。新建 Session 在目录没有 DSH Workspace 时会写入一个真实 Workspace 注册（这是原生机制要求，已在弹窗提示）。
2. **路径权限变更**：0.5.0 有意允许文件窗口浏览/读写任意本机可读目录（由 OS 同用户权限约束），不再有旧 home 边界；不能再把旧边界当安全控制。列表仍不展示符号链接，文本有5MB/二进制限制。
3. **终端轮询/动态 cwd**：终端仍 80ms 输出轮询、2MB 输出缓冲、热重载 route 切换偶发 405 并保留手动重试；新增每约0.7s 的 cwd 探测会 spawn lsof，macOS 高频终端多时有一定成本；只读得到本地 shell 进程 cwd。
4. **旧状态与热重载**：schema4 不能被旧0.4校验接受；开发时若 HMR 只换 Client 未换 Host 会出现保存校验失败，完整 reload/等卸载完成即可（本轮已遇到并确认根因）。正常用户重启/启用不会走半加载状态。
5. **FLIP/原生视图**：布局变化是 DOM 的 transform 过渡，不改变状态逻辑；但极低性能环境/大量终端同时重排未做压力测试。用户在 `prefers-reduced-motion` 下直接跳转最终布局。
