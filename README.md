# dsh-agent-work-studio

Agent Work Studio 给 DSH 加上平铺式工作台，让你在同一个主区域里并排使用真实会话、文件、编辑器、终端和网页，不必在多个窗口间来回切换。

> 当前发布版本 `0.25.3`（文档更新，运行时代码与 `0.25.2` 相同），已在 macOS + DSH Desktop `0.4.0-rc.1` 实测，采用 [MIT](LICENSE) 许可证，并已发布到 [npm](https://www.npmjs.com/package/dsh-agent-work-studio)。本地工作树另有尚未发布的界面、动效、终端多标签页（schema 13）与 DSH `0.4.0-rc.2` 兼容更新，详见 [STATUS.md](docs/STATUS.md)。详细实现与验证边界见 [ARCHITECTURE.md](docs/ARCHITECTURE.md) 和 [HANDOFF.md](docs/HANDOFF.md)。

![Agent Work Studio 工作台功能示意图：DSH 左侧栏开启工作台模式后，右侧并排显示真实 Session、文件与编辑器、内嵌终端和浏览器与文档预览窗口](https://raw.githubusercontent.com/kevinxcw/AgentWorkStudio/main/docs/assets/workbench-overview.png)

*功能示意图（非真实界面截图）：打开「工作台模式」后，同一个主区域可以并排显示真实 Session、文件与编辑器、内嵌终端以及浏览器与文档预览。*

## 为什么需要它

DSH 原生侧栏和会话体验保持不变，但主区域一次只显示一个页面。要在同一个任务里看会话、查文件、改文档、跑终端命令时，只能不断切换页面。打开「工作台模式」后，右侧主区域变成可切换的工作区和可拖动的窗口布局，窗口里仍是真正的 DSH Session 和原生插件页，不是截图或第二套客户端。

它适合希望在一个工作区内并排处理多个任务的 DSH Desktop 用户。它不提供独立 Electron 应用、第二个 DSH 连接或额外的 Agent 工具；不需要工作台的人可以完全不打开这个开关。

## 你会得到什么

| 界面 | 在哪里 | 能做什么 |
| --- | --- | --- |
| 工作台模式 | 左侧栏底部、设置上方的开关 | 开：接管右侧主区域；关：恢复原生主区域，保留工作区、窗口布局和未保存缓冲。 |
| 工作区与平铺窗口 | 顶部工作区标签、窗口标题栏、分隔线 | 新建/重命名工作区；拖动窗口时实时预览并平滑滑入左右上下贴靠布局，支持跨工作区移动；调整比例、折叠、全屏，并持久化布局和常用视图位置。 |
| 真实 Session 与原生页面 | 左侧 Session、插件入口，或「新建窗口」 | 把真实会话或插件页放进当前工作区；多个 Session 可同时显示、切换焦点；同步 DSH 的工作区状态提示。 |
| 文件、编辑器与 Markdown | 文件窗口、编辑器窗口、Markdown 预览 | 浏览任意本机目录，新建/重命名/复制/移动/删除（移到废纸篓）；CodeMirror 编辑；常用 Markdown、LaTeX、`[[双链]]`/嵌入、Mermaid 与只读文档。 |
| 内嵌终端与多标签页 | 终端窗口、DSH 持久终端窗口 | 一个终端窗口可承载多个标签页；标签页可拖动排序、拖到其他终端窗口或拆分到新窗口，多个终端窗口可合并并保留页面；进程退出后自动关闭对应标签页，最后一个标签页退出即关闭窗口；xterm.js + FitAddon 按窗格尺寸拟合，支持本地 PTY 和 DSH 持久终端；折叠/空闲时后台继续运行；优先读取本机 Ghostty 配置配色，读不到时回退 DSH 配色。 |
| 浏览器、HTML 预览与查看器 | 浏览器窗口、HTML 预览、查看器窗口 | 使用 DSH 隔离 WebView 打开 HTTP(S) 网页；本机 HTML 只读回环预览；工作台自己的浏览历史、密码库和显式填充；PDF、图片、XLSX 与 DOCX/PPTX 只读查看。 |
| 设置与快捷键 | 顶栏设置按钮 | 配置空闲休眠、终端字号/字体/闪烁/回滚、文件隐藏项和可录制快捷键；默认 macOS 用 `⌘1…9`，Windows/Linux 用 `Ctrl+1…9`。切换窗口/工作区的快捷键在输入框、编辑器、终端和 Session 输入框中同样生效，切换后直接聚焦可编辑窗口；网页、文件等窗口不聚焦文本。 |

## 快速开始

### 1. 安装

**从 npm 安装（推荐）**。要求：macOS 上的 DSH Desktop。将 `<profile>` 换成你的 profile 名（例如 `desktop` 或 `web`）：

```sh
dsh plugin --profile <profile> add dsh-agent-work-studio
```

若 `dsh` 不在 `PATH`，可用 Desktop 自带 CLI，或固定版本运行 `npx @deepseek-ai/dsh@0.4.0-rc.2 plugin ...`（本地工作树已兼容 `0.4.0-rc.2`，`engines.dsh` 仍为 `^0.4.0-rc.1`）。

**从本仓库源码安装（开发者）**。额外要求 Node.js/npm 和 Git；先克隆并构建：

```sh
git clone https://github.com/kevinxcw/AgentWorkStudio.git
cd AgentWorkStudio
npm install
npm run build
```

**DSH Desktop（推荐）**：打开「插件 → 添加插件 → 本地目录」，选择本仓库根目录，然后启用 **Agent Work Studio**。

也可以在非 Desktop 托管的 DSH profile 中用 CLI 链接本目录（`<profile>` 换成你的 profile 名）：

```sh
dsh plugin --profile <profile> add link:/absolute/path/to/AgentWorkStudio
```

`link:` 指向本仓库，重新构建后刷新或重新启用插件即可生效。仓库没有 `prepare` 脚本，不推荐用 git 地址安装；如需分发归档，可先 `npm pack`，再运行 `dsh plugin --profile <profile> add ./dsh-agent-work-studio-0.25.3.tgz`。

### 2. 启用并确认

Host 改动需要重启 DSH；Client 改动刷新页面，或停用后重新启用插件。非 Desktop 托管的 profile 可以确认插件行：

```sh
dsh --profile <profile> --dump-config | grep -n -A3 agent-work-studio
```

应看到 `id: agent-work-studio` 和 `name: dsh-agent-work-studio`。DSH Desktop 的 `desktop` profile 由应用独占管理，CLI 会报 `profile "desktop" is managed exclusively by the Electron application`；请在「插件」页面确认已启用，不要用 `--dump-config` 检查它。

### 3. 试一下

1. 打开左侧栏底部的「工作台模式」。
2. 预期看到右侧主区域出现顶部工作区标签与空白画布。
3. 点击左侧任意已有 Session：它作为真实窗口进入当前工作区；再点顶部「新建窗口」添加文件、编辑器、终端或浏览器。
4. 终端窗口的标签栏可用 `+` 新建标签页，右键标签或点击右侧 `⋯` 可拆分到新窗口、移动到其他终端窗口或合并其他终端窗口。

```text
打开「工作台模式」 → 右侧变成工作台
点击左侧 Session   → 当前工作区出现真实会话窗口
```

本地终端需要 Python 3；DOCX/PPTX 预览需要本机 LibreOffice；浏览器窗口需要 DSH Desktop 的隔离 WebView 桥接。这些依赖缺失时会显示错误或不可用提示，不影响其他窗口。

## 配置

工作台设置保存在顶栏「设置」中，并持久化到 `$DSH_HOME/agent-work-studio/workbench-state.json`（未设置 `DSH_HOME` 时为 `~/.dsh/agent-work-studio/workbench-state.json`）。本包没有插件 `config` 字段，`cordis.patch.yml` 仅注册 Host 行：

```yaml
- insert:
    - id: agent-work-studio
      name: dsh-agent-work-studio
```

| 设置字段 | 类型 | 默认值 | 范围/说明 |
| --- | --- | --- | --- |
| `idleUnloadSeconds` | number | `300` | `0` 关闭自动休眠；最大 `604800`。非活动工作区超时后卸载前端正文。 |
| `terminal.fontSize` | number | `13` | `9–24`。 |
| `terminal.fontFamily` | string | `auto` | `auto`、`menlo` 或 `monospace`。 |
| `terminal.cursorBlink` | boolean | `true` | 终端光标是否闪烁。 |
| `terminal.scrollback` | number | `8000` | `1000–32000` 行；终端前端的回滚缓冲容量。 |
| `files.showHiddenByDefault` | boolean | `false` | 只影响之后新建的文件窗口。 |
| `shortcuts` | object | `{}` | 只保存被覆盖的快捷键；在设置面板录制或恢复默认。 |

如果通过 profile patch 按 `id` 覆盖插件行，会重写该行而不是深合并；请在 DSH 停止时编辑，避免运行中的客户端覆盖状态文件。浏览器数据独立存放在同一状态目录的 `browser/` 下。

开发/测试用环境变量（不是普通用户必填项）：

| 变量 | 作用 |
| --- | --- |
| `DSH_HOME` | DSH 状态根目录，默认 `~/.dsh`。 |
| `WORKBENCH_PLUGIN_STATE_DIR` | 覆盖工作台状态目录；`WORKBENCH_PLUGIN_ROOT` 覆盖初始根目录。 |
| `WORKBENCH_PYTHON`、`WORKBENCH_PTY_BRIDGE`、`SHELL` | 选择本地终端使用的 Python、PTY 桥脚本与 shell。 |
| `AGENT_WORK_STUDIO_SOFFICE`、`LIBREOFFICE_PATH` | 指定 DOCX/PPTX 转换使用的 LibreOffice 可执行文件。 |

## 兼容性

| 项 | 值 |
| --- | --- |
| 插件版本 | `0.25.3`（`package.json`；MIT 许可证） |
| DSH | 当前本地工作树已在 `0.4.0-rc.2` 隔离实测（历史发布版在 `0.4.0-rc.1` 实测）；`engines.dsh` 为 `^0.4.0-rc.1`，SemVer 范围同时接受 `0.4.0-rc.2`。 |
| 组成 | Host + Client（`exports["./client"]`、`dsh.client.platform: web`、`dsh.bundle.patch`）。 |
| 已验证系统 | macOS；Windows、Linux 和 DSH Web 未实机验证。 |
| 构建/测试环境 | Node `v26.8.2`、npm `11.19.1`；包未声明 `engines.node`。 |
| 外部依赖 | 本地终端需要 Python 3；DOCX/PPTX 需要 LibreOffice；浏览器窗口依赖 DSH Desktop 的 WebView bridge。 |

DSH 升级后，会话嵌入、原生页面捕获、终端帧桥接、`window.dshDesktop.browser` 与状态 schema 都需重新复验；详见 [STATUS.md](docs/STATUS.md)。

### 已知限制

- 只在 macOS 实机验证；Windows、Linux 和 DSH Web 未验证。内嵌浏览器依赖 DSH Desktop 的私有 WebView bridge，其他环境会显示不可用。
- 终端是内嵌 xterm.js，不是原生 Ghostty GUI，不支持 Kitty/Sixel 图形协议；仅自动读取 Ghostty 的配色配置，其他终端回退 DSH 配色。
- 密码库只在 macOS 可用，不导入 Edge 或其他浏览器的密码/Cookie，不提供自动保存或自动提交。
- Markdown 不是完整 Obsidian 兼容层；PDF 无文本选择/搜索；DOCX/PPTX 为只读预览且依赖本机 LibreOffice；XLSX 不计算公式、不显示图表或宏。

## 权限与安全

这是一个以当前用户权限运行的本地插件，不是 OS 沙箱。请先了解以下边界：

- **文件读写**：文件窗口可浏览任意本机绝对路径；Host 以当前 OS 用户权限列目录、读文本（上限 5 MB）、读图片（上限 32 MB）、写回编辑器内容，并新建/重命名/复制/移动条目。删除只移到系统废纸篓，失败时不会退回永久删除。符号链接按链接处理，不作为越界跟随路径。
- **命令执行**：打开本地终端会用 Python PTY 桥启动你的 shell，并继承 DSH 进程环境（因此可能包含你导出到环境中的变量）；折叠或切换工作区不会杀死 shell，关闭窗口/删除工作区/停用插件或退出 DSH 才释放。Office 预览会启动本机 LibreOffice，在临时目录转换原文件的副本并在结束后清理；打开外部应用、回收站和系统 Keychain 使用无 shell 的本机命令。插件自己的文件管理、终端输入和外部打开操作**不经过 DSH 的模型工具审批**。
- **网络与预览**：插件 Host 自身没有遥测、更新检查或上传接口；客户端只主动请求同源插件 API。Markdown 中的远端图片、内嵌浏览器以及你运行的 HTML/脚本可以访问网络。本机 HTML 预览由只绑定 `127.0.0.1` 随机端口的只读服务提供，带随机 capability，仅允许 GET/HEAD，范围限于该 HTML 所在目录的非隐藏普通文件（单文件上限 64 MB），拒绝 `..` 和符号链接逃逸；请只预览可信 HTML。
- **浏览器与密码**：浏览器窗口复用 DSH Desktop 授予的隔离 WebView guest，不读取 Edge 的 profile、Cookie、历史或密码库，也不读取 DSH 自身凭据。工作台自己的浏览历史是权限 `0600` 的本地明文 JSON（上限 5000 条）；密码库用 AES-256-GCM 加密，主密钥只保存于 macOS 登录 Keychain 的 `Agent Work Studio Local Browser Vault` 项（非 macOS 当前直接拒绝使用，不回退明文）。只有你显式点击填充、且页面 origin 与保存记录完全一致时才向顶层普通登录表单填入，不自动提交。卸载不会自动清除它们。
- **状态文件**：`workbench-state.json` 不是加密存储，保存工作区/窗口布局、路径、Session 标识、设置、打开文档的完整文本缓冲（含未保存内容）和视图位置；终端输出不落盘。请像保护普通工作文件一样保护该目录。
- **认证边界**：插件 HTTP API 位于同一 DSH 源下，并由 DSH 校验为已认证 owner；它不接受其他来源的调用。插件不会创建新的 OS 用户或权限层。

卸载（Desktop 用户也可在插件页面卸载）：

```sh
dsh plugin --profile <profile> remove dsh-agent-work-studio
```

卸载后，`~/.dsh/agent-work-studio/` 中的状态、浏览历史和密码库文件仍会保留，Keychain 项也不会自动删除；需要时可手动清理该目录并删除对应 Keychain 项。确认不再需要旧数据后再执行。

## 排错

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| 装好后看不到「工作台模式」或工作台 UI 没变化 | Client 没有加载，或本地链接未重新构建 | 确认启用了 Agent Work Studio；执行 `npm run build`，刷新页面或停用后重新启用插件。 |
| 点击终端显示「重试启动」或 `ptyStart` 405 | Host 刚重载、路由尚未就绪，或 Python 3 不可用 | 等 Host 就绪后点重试；确认 `python3` 可用，必要时用 `WORKBENCH_PYTHON` 指定。 |
| 浏览器窗口不可用 | 不在带 `window.dshDesktop.browser` 的 DSH Desktop，或 bridge 不兼容 | 在已测试的 DSH Desktop 中运行；DSH Web、Windows/Linux 未验证。 |
| DOCX/PPTX 预览失败 | 未找到 LibreOffice，或转换超时 | 安装本机 LibreOffice，或用 `AGENT_WORK_STUDIO_SOFFICE`/`LIBREOFFICE_PATH` 指定可执行文件。 |
| HTML 预览缺资源或空白 | 页面依赖站点根路径、隐藏文件、`..` 越界、符号链接逃逸或超过 64 MB | 把资源放在 HTML 同目录/子目录内，用相对路径；预览不提供 POST 或服务端执行，也不自动热更新。 |
| 终端配色不是 Ghostty 里的颜色 | 本机没有可读的 Ghostty 配置/主题，或程序用 OSC 临时覆盖了颜色 | 检查 Ghostty 配置路径与 `theme`/`palette`；读不到时按设计回退 DSH token。 |
| `--dump-config` 报 desktop profile 被独占管理 | DSH Desktop 不允许 CLI 打印该 profile | 改在 Desktop 的「插件」页确认，或对非 Desktop 托管的 profile 使用该命令。 |

## 开发

```sh
npm install
npm run typecheck
npm test
npm run build
npm pack --dry-run
```

当前验证为 **35 个测试文件、339/339 通过**；`npm run typecheck`、Client/Host strict 检查、构建和打包均通过。测试覆盖布局/放置/状态迁移、文件操作、文档与 HTML 预览、Host 路由、终端生命周期、Markdown/Mermaid、样式和视图契约。构建产物在 `out/`；本地 `link:` 安装后需重新运行 `npm run build`，并刷新/重新启用插件。`npm pack --dry-run` 应包含 `out/`、`cordis.patch.yml`、`LICENSE`、`README.md`、`locale/`、`resources/` 与 `docs/`，不包含 `node_modules/`、测试或本地 `.tmp/`。

更长的设计、状态 schema、真实验证记录和已知限制见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)、[docs/STATUS.md](docs/STATUS.md)、[docs/HANDOFF.md](docs/HANDOFF.md) 与 [docs/PROJECT_GOAL.md](docs/PROJECT_GOAL.md)。

## 许可证

采用 MIT 许可证，Copyright (c) 2026 Agent Work Studio contributors。见 [LICENSE](LICENSE)。
