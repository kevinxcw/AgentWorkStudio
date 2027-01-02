# 工作台本地浏览器数据管理：调研与方案

> 状态：**0.12.0 已按下方 0.11.1 的缩小范围实施历史、密码库与显式填入；持久 Cookie 未实施。** 调研时间 2026-12-20。
> 对象：Agent Work Studio 0.10.0/0.11.1/0.12.0（工作台插件）与已安装的 DSH Desktop 0.3.0-rc.4（Electron 44.11.5，macOS）。
>
> 2027-01-02 补充：在 DSH Desktop 0.4.0-rc.2 / Electron 44.11.5 上重新核对了持久 Cookie 的 DSH 主进程、分区与加密 fuse，并把会话 Cookie 的额外限制、建议的 bridge 接口和验证计划单列为 [浏览器窗口持久 Cookie 调研](persistent-browser-cookies.md)。本文保留为 0.12.0 实施与 0.11.0/0.11.1 撤回记录。
>
> **撤回后记（0.11.1）**：本提案最初建议请 DSH Desktop 主进程新增持久 profile/密钥桥；之后确认不能修改 DSH，0.11.0 按第 9 节做了独立无头 Edge + 远程画面。实际使用出现高分屏模糊、点击/悬停坐标错位、浏览器原生浮层缺失和关闭后页面继续出声；0.11.1 已完整撤回该路线，恢复 DSH 原生 WebView。本文主体保留为调研与事故记录，**不再代表当前实现或下一步必须采用的路线**；新的缩小范围见下方「0.11.1 重新评估」。

## 0.12.0 实施结果

`0.12.0` 已交付本提案下方 0.11.1 缩减路线：Workbench Host 的本地历史（`browser/history.json`）、OS 保护主密钥的 AES-256-GCM 密码库（`browser/credentials.gcm.json`）、工具栏「历史」「密码」面板、精确来源匹配与显式填入。没有持久 Cookie、Cookie 管理、导出/注入、自动提交登录或后台自动填充。

原先未验证的关键点已经实测：DSH Desktop 0.3.0-rc.4 / Electron 44.11.5 的 `<webview>.executeJavaScript` 可由可信工作台界面调用，并能在普通顶层登录表单中填写用户名/密码；页面自己的 input 监听器确认收到事件，脚本没有提交表单。它不是 `window.dshDesktop.browser` 的公开接口，升级 DSH 后需复验。真实/自动验证、未覆盖边界和清理记录以 [STATUS.md](../STATUS.md) 的 0.12.0 章节为准。

下面的“建议/未验证/未实现”保留为实施前判断与调研语境；当前情况以本文顶部本节和 STATUS 为准。

## 0.11.1 重新评估：放弃持久 Cookie 后可以做什么（实施前记录）

暂时接受「登录 Cookie/站点存储不跨 DSH 重启」，只做工作台自己的历史、密码库和登录辅助。范围要拆开看，不能把「有本地密码库」误说成「已经能自动登录」。

1. **浏览历史：可行，风险低，适合先做。** `BrowserPane` 已经能收到 DSH 原生 WebView 的顶层 `did-navigate`、`did-navigate-in-page`、`page-title-updated` 和 `did-fail-load`，另有已验证的 `getURL/getTitle`。可由可信界面把已提交的顶层 HTTP(S) 页面交给 Workbench Host，落到插件自己的历史库（建议放在 `$DSH_HOME/agent-work-studio/`，不进工作区 state）。提供搜索、按时间查看、单条删除/清空、点击后在新浏览器窗口打开该 URL。只覆盖工作台里的浏览器窗口，不覆盖 DSH 官方侧栏浏览器或外部 Edge；不记录表单正文、POST 数据、请求头、Cookie，也不能把打开历史项说成恢复登录态。历史库不需要 Cookie API，也不依赖持久分区。SPA 同文档路由需合并/截断规则，避免写盘风暴；带 token 的查询参数是否脱敏应在实现前定下。
2. **密码库本身：可行，中等工作量。** 继续用 0.11.0 已验证过的方向：Workbench Host 自己持有 `AES-256-GCM` 密文和每条随机 nonce；数据密钥用 macOS 登录 Keychain 保护（`security` CLI；不读取 Edge 的 Login Data/Keychain 条目）；文件权限保持 `0600`。工具栏打开工作台自己的「密码」面板，显式新增/编辑/删除/查看；密码、主密钥、密文不进入工作台 state、会话消息、模型上下文或日志。为降低实现量，第一版只按**精确 HTTPS origin**匹配（本机回环 HTTP 仅作为明确的开发例外），不做同步、导入 Edge、Passkey、支付卡或扩展。
3. **选择账号后填入：有候选通道，但必须先做原型确认。** DSH 的 `window.dshDesktop.browser` bridge 本身只有 `acquire/release/onOpenRequested`，没有填表接口；现有 guest 也不允许自定义 preload。Electron `<webview>` 标签另有标准方法 `executeJavaScript`，工作台可信界面可在已取得的 guest 上查找用户名/密码输入并写入字段（对 React 受控输入需用原生 value setter 并派发输入事件）。DSH 0.3.0-rc.4 的主进程绑定代码未禁用此标准能力，但**本轮还没有对真实 DSH guest 做调用实验，不能先声称可用**。若原型通过，第一版只做一个可见用户动作：确认当前页面/精确 origin 与要用的账号 → 填入用户名和密码 → 用户自己点击登录；不自动提交、不后台填入、不跨源填充、不操作 DSH 自身页面。跨域 iframe、验证码、短信/扫码/通行密钥、复杂多步登录和部分站点自绘登录框仍可能无法填充。
4. **真正的自动登录仍做不到的部分。** 没有持久 Cookie，DSH 重启后网站不知道你是谁；密码库最多减少你重新输入用户名和密码的步骤。若「自动登录」要求重启后直接进入已有会话、无需网站重新认证，那需要可用的 Cookie/站点存储持久化（或浏览器自身的登录态），不在本缩小范围内。默认也不自动提交表单：一方面很多站点要求验证码/2FA/Passkey，另一方面自动提交把一次误匹配放大成错误登录请求。若后续要评估自动提交，应作为单独的安全/可靠性功能，而不是随密码库默认开启。
5. **现有临时 Cookie 的边界。** DSH 原生 bridge 返回的是按工作区共享的进程内临时 partition；DSH 仍在运行时，同一工作区的浏览器窗口可能共享登录态，DSH 退出即清除。暂不实现 Cookie 的导出、注入、持久快照，也不修改 DSH、fuse、ASAR 或磁盘 profile；这些既不是生产历史/密码功能所需，也会越过已确认的安全边界。

因此一个可交付的小闭环是：**重启 DSH 后，浏览器窗打开登录页 → 从工作台自己的密码面板选账号并填入 → 你点击登录 → 本次 DSH 会话内继续浏览 → 历史能查到并再次打开该页。** 它不承诺重启后免登录，也不承诺所有登录页都能可靠填表。建议顺序是先做并验证历史与密码库 CRUD，再用真实 DSH guest 做 `executeJavaScript` 的最小填充原型，原型通过后才接自动填入 UI；若该路径被版本限制，就保留密码库的复制/手动输入能力，不退回 0.11.0 的远程画面方案。

## 1. 需求理解

目标是在工作台里有一个「自己的浏览器配置」：不用 Edge 的账号、Cookie 或密码库，但能像 Edge 一样在本地保存并在下次打开时使用自己的浏览记录、登录信息和网站会话。这里的「保存」指跨窗口、跨整页刷新、跨 DSH 重启都能恢复，不是把当前网址再存进工作台 state。

具体要解决四件事：

1. **历史记录**：记录去过的页面、标题和时间；能搜索、按日期/站点浏览、删除和清空。
2. **密码与填充**：用户主动保存某个网站的登录信息；下次访问同一网站时可以选取并填入用户名、密码；能查看、修改、删除记录。
3. **Cookie 与站点数据**：登录 Cookie 在 DSH 重启后仍然有效；能按站点查看、删除 Cookie，能分别清除站点存储、缓存等数据。
4. **本地边界**：数据只属于工作台自己的独立 profile；不读取、不导入、不解密 Edge profile 或 Edge 的密码库，不上传到账号或云端，也不进入 Agent 的 Session、提示词或工具结果。

要复刻的是 Edge 的**功能模型和安全行为**，不是它的私有代码、界面素材、Microsoft 账号同步或密码数据库格式。第一版不做账号同步、通行密钥（passkey）、扩展、支付卡/地址填充；也不把浏览器数据开放为 Agent 工具。

一个可验收的最小闭环是：新建「本地浏览器」→ 访问测试站点并登录 → 退出并重新打开整个 DSH → 仍是已登录状态；历史里能搜到该页；密码管理里能看到并删除保存的登录；选择一条登录记录后能填入当前页面；换一个源站或 HTTP 页面不会匹配该密码；Cookie 管理里能看到、删除并立即退出登录；以上数据都不在工作区文件或 Session 里。

## 2. Edge 调研：哪些可以复刻

| Edge 能力 | 关键机制 | 本方案复刻的内容 |
| --- | --- | --- |
| 浏览历史 | 在本机记录访问过的 URL、标题、时间等，管理页可查看、搜索、删除或按时间清除 | 自己的 profile 历史库和「历史记录」页；只记顶层成功导航，支持搜索、单条/区间/全部删除。历史不是 Chromium 的后退/前进栈，也不是工作台已保存的 `browserUrl`。 |
| 密码管理 | 密码管理器按站点保存登录；在登录表单中提供填充。Edge 官方文档说明密码以 AES 加密后写盘，加密密钥由 OS 密钥存储保护：macOS 是 Keychain、Windows 是 DPAPI、Linux 是 Keyring/KWallet | 自己控制格式的本地密码库，使用 Electron 主进程的 OS 密钥保护；按站点匹配、显式保存/更新、选取后填充。不导入 Edge 的 `Login Data`，也不读取 Keychain 中 Edge 的条目。 |
| Cookie 与站点数据 | HTTP(S) 请求按源发送 Cookie；登录态、站点偏好等也会存在本地。Edge 把密码、卡号、Cookie 等敏感数据加密保存，并在设置里按类别清除浏览数据 | 让 Chromium 自己的持久 `Session` 保存 Cookie、localStorage、IndexedDB、Service Worker、缓存等；管理界面直接操作这份会话，不再另存一份可能失同步的 Cookie 数据库。 |
| InPrivate / 清除数据 | InPrivate 在关闭后清除历史、Cookie、站点数据等；正常设置页可以清理指定类别或退出时清理 | 保留现有 DSH 的临时窗口；另加按类别/时间清除「本地配置」数据。初版不把临时窗口伪装成完整 InPrivate。 |

值得照搬的是行为与威胁模型：按站点匹配、用户选择后填充、不把明文密码交给页面之外的组件、密码与 Cookie 不进入日志或工作区状态、可明确清除。不能照搬也不应尝试的是 Edge 的私有实现、品牌素材、账号服务和已有 profile 数据。

依据：

- [Microsoft Edge password manager security](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-security-password-manager-security)：密码的本地加密、OS 密钥位置、同步与本地加密的区别，以及被攻陷的用户进程可以读取已解锁数据这一边界。
- [Microsoft Edge, browsing data, and privacy](https://support.microsoft.com/en-us/edge/microsoft-edge-browsing-data-and-privacy)：历史、Cookie、站点数据、保存的登录信息及 InPrivate/清除数据的用户模型。
- [Electron `safeStorage`](https://www.electronjs.org/docs/latest/api/safe-storage)、[`session`](https://www.electronjs.org/docs/latest/api/session)、[`Cookies`](https://www.electronjs.org/docs/latest/api/cookies)、[Electron Fuses](https://www.electronjs.org/docs/latest/tutorial/fuses)：下面方案用到的本机 API 与限制。

## 3. DSH 原生浏览器调研

### 3.1 当前能复用什么

已安装的 DSH Desktop 有一个真正在用的浏览器功能：`@deepseek-ai/dsh-client-ui-sidebar-browser`（右侧栏浏览器页），Desktop 用 Electron `<webview>`，Web 用 iframe。工作台 0.10.0 已经复用了它的一部分：

- **可以继续复用**：`BrowserPane`、Tab/窗口呈现、地址解析与拒绝规则、导航状态事件、`workspace`/侧栏桥的打开入口，以及「主进程持有能力、页面只拿到作用域有限的句柄」这一模型。
- **值得保留的隔离边界**：DSH 主进程的 `DesktopBrowserGuests` 校验 lease 所属窗口、只允许一次 attach、核对 partition；随后重写 webview 偏好为 `nodeIntegration:false`、`contextIsolation:true`、`sandbox:true`，没有 `preload`、没有 Node、不能嵌入下一层 webview。原生侧栏页面拒绝权限、下载和认证回调，主框架导航只允许无内嵌凭据的 HTTP(S)，不能访问当前 DSH Host。这些规则应继续用于默认浏览器，不应为了加功能而放松。

### 3.2 为什么它现在不支持记录管理

当前 preload 的 `window.dshDesktop.browser` 只有三个能力：`acquire(workspace)`、`release(lease)`、`onOpenRequested(lease, listener)`。主进程返回的 `partition` 是 `dsh-sidebar-browser-<随机 UUID>`，没有 `persist:` 前缀，按 workspace 保存在主进程的 Map 中：

- **Cookie 不持久**：它是进程内临时分区。关掉 DSH 后 Cookie/Web 存储清除。没有暴露 `session.cookies`、清理站点存储、查询登录信息或保存密码的接口。
- **不能靠插件自己打开持久 profile**：当前 `will-attach-webview` 核验 partition 是否等于主进程临时分区，并会重写/清除 `preload` 等偏好。仅把 `BrowserPane` 的 partition 改成 `persist:...` 会被拒绝；即使绕过校验，也等于绕开 DSH 的安全模型，且不是稳定的插件接口。正确做法是让主进程明确提供新的能力，而不是改现有 lease 字符串。
- **没有可靠的登录表单填充通道**：现有 guest 不运行自定义 preload，也没有 DOM/凭据管理 API；登录认证回调被拒绝。UI 只能看到导航 URL、标题、加载状态等，不能安全地判断并填入页面上的密码字段。继续在 React 里模拟输入键事件既不安全也不可靠。
- **还没有真正的历史管理**：DSH 侧栏浏览器保存的是每个 Tab 的导航记录/地址检查点和当前标题、URL，用于恢复；文档明确说原生 history 栈不恢复，也没有可查询的全局历史数据库或历史 UI。工作台自己目前也只持久化最后提交的 `browserUrl`。历史记录可以另建，但它不会自动获得 Cookie 或密码能力。
- **它没有 Agent 工具**：原生 Browser 明确是用户呈现，不注册模型工具或 prompt section。这个边界应继续保持。

另一个必须注意的实现事实：已安装 DSH Desktop 的 Electron fuse 中 `EnableCookieEncryption` 是 **Disabled**。Electron 官方文档说明，默认情况下 Cookie SQLite 里的值是明文；只有启用该 fuse，才会用 OS 级密钥加密新写入的 Cookie。键盘上的「把 partition 改成 persist」会把这个默认行为一起带到磁盘。这个开关不是插件能设置的，也不能在已签名分发的 app 上偷偷修改。

### 3.3 判断

**DSH 原生浏览器当前只能支持显示、导航和隔离的临时会话；不能直接支持所需的持久 Cookie、密码填充和历史管理。** 如果不改 DSH Desktop，最多只能在现有事件上再记一份工作台自己的 URL 历史；Cookie 跨重启和登录填充都做不出来。

要得到 Edge 式体验，需要 DSH Desktop 主进程增加一个明确的「本地浏览器 profile」能力。推荐在它的源码中增加独立服务并由工作台接入；不要 fork 已安装的 ASAR、放宽现有 `DesktopBrowserGuests`，或用外部浏览器窗口覆盖来冒充内嵌。

## 4. 推荐方案

### 4.1 总架构

```
工作台 Client：BrowserPane、数据管理页、profile 切换
        │  仅通过 DSH preload 的窄能力调用（只允许受信任的主窗口）
        ▼
DSH Desktop 主进程：PersistentBrowserProfiles（新增）
        ├─ profile 注册/删除、webview 所有权与能力边界
        ├─ 持久 Electron Session（Cookie、站点存储、缓存）
        ├─ 历史记录器与查询
        ├─ 加密密码库与填充授权
        ▼
每个 profile 一个独立的 Chromium Session 与数据目录
        ▲
        │  只读的 DOM 填表 helper（独立 preload，仅此配置的 webview）
        ▼
被浏览页面（sandbox、contextIsolation、无 Node；不能访问 DSH 的浏览器桥）
```

工作台负责界面和导航，DSH 主进程负责持久 Session、密钥和写盘。页面内容永远拿不到 DSH 的桥、Cookie API 或密码库 API；数据管理界面只拿当前 profile 的受限结果。

### 4.2 新增的 DSH 主进程能力

1. **Profile 生命周期**：创建、列出、打开、删除「本地浏览配置」。每个 profile 是稳定 ID，数据存放在 DSH Desktop 用户数据目录下的独立子目录（不是工作区，不随工作区删除/归档移动）；真实路径由主进程持有，渲染器只拿不透明 ID。关闭窗口不删数据，删除 profile 要确认并关闭该 profile 的窗口。
2. **真实持久 Session**：每个 profile 由主进程创建自己的持久 Electron `Session`（例如用 `session.fromPath` 指向该 profile 的目录，或等价的主进程受控实现），一个 profile 的多个窗口共享它。现有临时侧栏浏览器保留原 `DesktopBrowserGuests`，不受影响。
3. **既有安全边界继续由主进程掌握**：HTTP(S) 导航、禁止内嵌凭据、拒绝 DSH Host、`sandbox:true`/`contextIsolation:true`/无 Node 仍由主进程设置。只有新增的「本地配置 guest」允许一个固定的、带最小能力的填表 preload；不能由调用方指定路径、partition 或任意 IPC。权限/下载先维持默认拒绝，后续另开按站点授权的设计，不与本次记录管理混在一起。
4. **持久 Cookie 加密是前置条件**：正式启用磁盘 Cookie 前，DSH 必须启用 Electron 的 `cookieEncryption` fuse，并确认 Mac 代码签名在更新后保持一致（否则 Keychain 可能反复询问或无法读回）。如果暂不能改 fuse，本地 profile 的 Cookie 只能保持内存态，不能宣称「保存 Cookie」；不应悄悄落明文。也可以评估由主进程用 `safeStorage` 加密 Cookie 快照后恢复到内存 Session 的替代，但捕获、过期和崩溃时的写入一致性更难，优先级低于正确启用 fuse。
5. **Cookie 操作**：主进程暴露列目录/元数据、按 site 删除、全部清除、清站点存储/缓存等能力；由 Chromium `Session`/`Cookies` 作为唯一真源。管理页默认只显示元数据，值需显式查看；清理 operation 主动刷新/关闭受影响页面，避免内存里的旧表单或 Service Worker 继续持有。
6. **历史记录器**：主进程直接观察每个 profile 的顶层已提交导航和标题，写入 profile 自己的历史库，而不是让渲染器上报任意 URL。`did-navigate`/`did-navigate-in-page` 去重；不记内部页、失败页或临时 profile；历史与 Cookie/密码清除相互独立。
7. **密码库只由主进程解密**：在 DSH 主进程内生成随机数据密钥，先用 Electron `safeStorage` 的异步 API 保护并保存该密钥；每条记录再用标准 AEAD（如 AES-256-GCM，带随机 nonce 和记录/站点绑定数据）加密。不要把整套 vault 放进 DSH 的 `.credentials.yaml`：DSH 的 credentials 服务面向模型/插件密钥，本地实现主要是仅有文件权限的存储，Host 与 Agent 同用户可读，不适合「网站密码库」。
8. **填充不经过渲染器的密码通道**：登录页的专用 preload 只负责识别顶层页面里合适的用户名/密码字段、在收到授权指令时写入 DOM、在用户明确要保存时把候选提交给主进程。主进程核对当前 `webContents`、profile、顶层 HTTPS 源后，才把它与匹配的记录关联；确认框先只显示站点和用户名，用户确认后主进程提交保存。填充请求由可信的浏览器界面发起，主进程再核对实际页面 origin，不信任渲染器传来的任意 URL。

以上调用都绑定到发起操作的 DSH 主窗口与具体 webview，沿用现有 bridge 的 owner/lease 思路。远程页面运行在同一 renderer 的沙箱内，但拿不到 `window.dshDesktop`，不能调用这些管理能力。

### 4.3 三个数据功能的规则

**历史记录**

- 记：同一 profile 内所有本地窗口的顶层 HTTP(S) 成功提交、标题、时间；同一页面标题变化去重；SPA 同文档导航按策略合并，避免路由库回调造成风暴。排名、favicon 网络抓取、跨设备同步不在初版。
- 管：按标题/URL 搜索、按日期和站点筛选、单条/时间段/全部删除。打开历史项只会在同 profile 的新窗口加载该 URL，不会串到临时 profile。
- 边界：不记录密码、POST 数据、Cookie、请求头、页面正文。历史页面 URL 可能带敏感的查询参数；初版至少不写入日志，并评估对明确的 token 类参数做脱敏（显示与保存规则需在实现前定下并写入文档）。历史库是 profile 本地数据，不进入模型上下文或工作区 state。

**密码与填充**

- 管理：按站点分组的列表、搜索、手动新增/修改/删除、显示/复制需显式操作。初版不需要自创主密码；保护来自登录的 OS 用户与 Keychain/DPAPI，和 Edge 的本地威胁模型一样，无法抵御已以同一用户身份运行的恶意程序。可把「查看/填充前再次验证系统身份」作为后续增强。
- 匹配：默认只匹配**精确的 HTTPS origin**（含端口），填充只作用顶层文档。HTTP、跨域 iframe、跳转到别的源、DSH 自身页面都不填。允许用户显式把一条记录扩展到同站点的子域是后续选项，不做默认的广域匹配。
- 交互：采用「浏览器工具栏/凭据入口显示匹配项 → 用户选择 → 填入用户名和密码字段」；不默认无操作自动填，不自动提交。可以用密码生成器、更新提示、导入导出（仅加密格式）作为后续功能；绝不把保存提示做成整页 DOM 浮层，以免被恶意页面仿冒。
- 写入：只有用户明确确认才保存或更新；登录成功信号只用于提示，不能静默收集任意页面的字段。删除密码和清除 Cookie 是独立操作。
- 已知边界：一个源站本来就该收到自己的密码；填充后页面 JS 一定能读到字段值，这是网页登录的固有性质。本方案防的是错源填充、HTTP 泄露、跨域 iframe 和把密码写进日志/状态，不是防止恶意站点窃取用户主动交给它的密码。

**Cookie 与站点数据**

- 利用真正的 Chromium Session：Cookie 的 HttpOnly、Secure、SameSite、session/过期等由引擎处理，管理界面不复制、不替换这份存储。缺失的持久化问题只能由 4.2 的持久 Session 和 Cookie 加密解决。
- 管理：按站点列 Cookie 的名称、域、路径、过期时间、标记和大小；值默认遮罩，显式揭示/复制；单条、单站点、全部删除。另提供「站点数据」：按站点清除 localStorage、IndexedDB、Service Worker、缓存，以及与浏览器缓存/历史/密码分别的「清除浏览数据」。删除后刷新相关页面。
- 初版不做导入 Edge Cookie、Cookie 云同步、第三方扩展 Cookie 共享。对自动登录的站点，删除浏览器 Cookie 就是退出登录；网站存在服务端会话撤销前，删除本地 Cookie 并不能让被盗的会话令牌失效，这属于网站侧能力。

### 4.4 界面与工作台状态

- 新增「本地浏览器」窗口类型/配置选择：现有「DSH 临时浏览器」保持原样，新窗口明确选择本地 profile。打开 DSH 链接默认仍走原隔离行为；只有用户明确选择本地 profile 才把网站会话落盘，避免侧栏点一下链接就默默建立持久登录。
- 浏览器工具栏显示当前 profile，并提供「历史记录」「密码」「Cookie 与站点数据」「清除浏览数据」入口。管理页按 profile 归属，不在不同 profile 间共享结果。
- 工作台 schema 只增加 `browserProfileId` 之类的引用和窗口状态，不保存历史条目、密码、Cookie 或 cookie 值。删除 profile 时关闭其窗口或让用户先选另一个 profile；临时浏览窗口/DSH 原生侧栏临时浏览器不受影响。
- 临时窗口先继续只提供当前隔离能力；完整 InPrivate 体验（临时却可显式使用已保存密码、退出清除机制）列为后续，不把当前临时窗口改名冒充。

## 5. 分期与优先级

| 阶段 | 内容 | 目的 |
| --- | --- | --- |
| P0 可行性/基础设施 | DSH 主进程新增本地 profile 服务及窄 bridge；验证持久 Session、重启恢复、Cookie fuse 要求和签名更新行为 | 没有这一层，后三项都不能安全成立。先做最小纵向切片，不先造三套 UI。 |
| P1 可交付 MVP | 显式选择本地 profile；Cookie 跨重启与按站点查看/删除；历史搜索/删除；手动保存登录、匹配选择、填入；清除各类数据 | 形成 1 节的闭环，可开始真实 DSH 安全验收。 |
| P2 体验 | 多 profile、按退出清除、密码生成器、历史分组/日期筛选、更多填充提示、站点数据细分 | 接近日常浏览器管理体验。 |
| 后续按需 | 隐私窗口的凭据使用、加密备份/导出、地址和银行卡填充、通行密钥/系统认证、权限/下载 | 每项单独做隐私/安全评估，不混入 P1。 |

明确不纳入：Edge 数据导入或解密、Microsoft/其他云同步、Edge 扩展兼容、品牌和代码复制、给 Agent 的密码/Cookie/历史读取工具、自动提交登录表单。需要账号同步时应另做端到端加密与设备信任设计，不能在这套本地存储上简单加一个上传接口。

## 6. 实施前需要确认的事

1. **DSH 侧是否允许新增这个能力。** 这是决定性条件。当前已安装版本的公开桥没有持久 profile、Cookie 或填充接口，工作台插件单方面无法补齐。若 DSH 不能改，唯一诚实的替代是单独启动我们自己的浏览器窗口/应用并配自己的 profile；那能保存这类数据，但无法作为当前平铺工作台里的内嵌 webview 使用，不能对外称仍复用了 DSH 原生浏览器。
2. **Cookie 落盘的加密前提。** 需要 DSH 接受启用 `cookieEncryption` fuse（并处理签名、更新、旧数据）或专门评审加密快照替代。没有解决之前不启用持久 Cookie。
3. **密码保护级别。** 推荐 P1 采用与 Edge 本地模型相同的「OS 登录保护 + 主进程 safeStorage」，不设自创主密码；如果要求每次填充都必须二次验证或生物识别，需要另做系统认证集成，不能仅用 `safeStorage` 假装已经做到。
4. **历史 URL 的敏感参数策略。** 保存完整 URL、对已知 token/code 参数脱敏，还是两者可选；这会改变「像 Edge」的程度和隐私，应在实现前定案。
5. **初始 profile 默认值。** 推荐默认不自动创建持久 profile，只有用户在新建窗口里明确选择「本地配置」才落盘；不把旧临时窗口升级成持久窗口。是否给每个工作区单独默认 profile 可作为产品选择，但 profile 一旦共享，历史/密码/Cookie 也会共享。

## 7. 验收与验证重点

先在隔离测试 profile/测试站点做，不触碰真实密码或 Edge 数据：

- 关窗重开、整页 reload、完全退出 DSH 再启动后，Cookie 仍能让测试站点保持登录；在 Cookie 管理删除后立即退出。检查落盘 Cookie 没有明文值。
- 访问测试站点产生历史，重启后能查询、删除；历史删除不影响 Cookie，清除 Cookie 不影响密码，清除密码不影响历史（按 Edge 的独立类别语义）。
- 保存一条测试登录，重启后按 origin 匹配；精确源站可填，跨域子域/HTTP/iframe 不填；用户未确认时没有密码写入记录，无自动提交。
- 页面 JS 不能访问 DSH 的 `window.dshDesktop` 或其管理 IPC；搜索工作区 state、Session、日志、缓存中不出现密码、Cookie 和未脱敏历史。
- 两个 profile 之间 Cookie、历史、密码不互通；临时窗口不改写本地 profile。删除 profile 后数据目录确实清空且其他 profile 不变。
- 在同一台机器上验证 macOS Keychain 的首次授权、重启、升级签名一致性和卸载清理；Windows/Linux 需各自验证，不能从 macOS 结果推定。

本提案只做调研并给出方案，没有修改浏览器实现、没有创建 profile、没有读取 Edge 数据或保存任何真实登录信息。

## 8. 补充：如果官方 DSH 不能修改

### 8.1 不改 DSH 时能做到哪一步

- **独立 companion browser 可行**：工作台自己的 Host 启动一个独立的浏览器程序（例如由我们单独打包、签名和更新的 Electron 应用），它有独立的 main 进程、用户数据目录和持久 profile，因此可以自行实现历史、加密密码库、Cookie 管理和填充。工作台通过按钮把 URL 交给它；若需要互通历史或管理页，再设计带认证的本机 IPC。代价是它会是一个独立窗口/应用，**不能作为工作台平铺布局里的内嵌窗口**；另有运行时体积、代码签名、分发和更新的成本。
- **当前插件单独能补的只有历史的一部分**：可从自己 `BrowserPane` 收到的导航事件记 URL 历史，并存到 Host 的历史库。但 DSH 原生侧栏浏览器不会经过这份记录；Cookie 跨重启和密码填充仍然做不了。
- **没有“不改 DSH 但把自有浏览器嵌进现有窗口”的正当办法**：外部窗口覆盖只是伪装内嵌，会破坏焦点、层级和多屏行为。普通 iframe 会遇到拒绝嵌入的站点、第三方 Cookie 限制，也拿不到所需的密码库/填充控制；现有 `will-attach-webview` 只接受主进程签发并核验的临时 lease，且会清除自定义 preload。绕过这两个检查会破坏 DSH 的安全边界，也不稳定。

DSH 并没有禁止用户使用另一个独立浏览器；它禁止的是第三方在它的受信窗口内自行创建一个不受其管辖的 webview。当前公开插件面没有“第三方持久浏览器 profile”的扩展点，这不是 DSH 对某个具体需求的明确产品拒绝，而是现有架构没有开放。

### 8.2 如果请 DSH 官方加能力，改动量

这不是重写 Chromium，也不需要改现有浏览器 UI；工作量集中在主进程新增一组与 `DesktopBrowserGuests` 平级的能力，并承担安全评审与发版成本。

| 能力 | DSH 侧改动量 | 说明 |
| --- | --- | --- |
| 持久 profile 与 Cookie 管理桥 | 小到中 | 新增 profile 会话与所有权管理、Cookie/站点数据清理接口、测试，保留现有临时 guest 不动。真正的前置成本还包括在主进程启用并验证 `cookieEncryption` fuse、重新签名和更新链路；该 fuse 对已有磁盘 Cookie 库是一次性迁移，不能由插件自行翻转。 |
| 历史 | 可以很小 | 如果只记工作台自有窗口，由工作台 Host 监听导航并落库即可，不需要 DSH 改动；若希望原生侧栏 Browser 也记入同一份历史，才需要 DSH 侧提供历史记录服务。 |
| 密码填充 | 大 | 需要专用 guest 的固定 preload、主进程加密密码库、OS 密钥存储、精确 origin 校验、保存/更新确认，以及与管理页的交互。不能只把现有 guest 的 preload 过滤放开一行；需要独立能力、安全评审和多平台测试。 |

粗略量级（不是工期承诺）：仅加持久 Cookie/profile 桥在代码面上是中小型改动；完整达到本提案 P1 的安全密码填充和管理，是数周以上、需要专门安全评审的工作。官方还要评估是否愿意长期维护这一更大的信任边界。

因此有两个明确分支：

1. **坚持内嵌在工作台**：请 DSH 官方提供持久 profile 能力。可以先用最小范围提案请求“独立持久 guest + Cookie 读写/清理 + 固定填表 preload 通道”，不要要求把整个密码管理器塞进 DSH。
2. **不改 DSH 且不改用独立窗口**：不建议投入；最多先做临时窗口的历史记录，不能把它称为完整方案。

### 8.3 只让 DSH 启用 `cookieEncryption`，再由插件加功能，可以吗

**只启用 fuse 不够。** `cookieEncryption` 只影响“已经要写入磁盘的 Chromium Cookie”如何加密，不改变任何 API：它不会把 `browser.acquire` 返回的临时分区变成 `persist:`，不会开放 Cookie 查询/删除，也不会给现有 guest 增加登录表单 preload。启用后，现有浏览器仍会随 DSH 退出丢掉 Cookie；插件仍没有通道把它做成持久 profile。

需要区分「官方插件」和「DSH Desktop 外壳」：

- **可以不改 `dsh-client-ui-sidebar-browser` 这个官方侧栏浏览器插件。** 它可以继续只提供现在这种临时、隔离的 Browser tab；工作台新增的「本地浏览器」由我们的插件拥有全部页面、历史、密码匹配和清理逻辑。
- **仍要改 DSH Desktop 的主进程/preload 桥，并由官方发版。** 具体是在 DSH Desktop 的外壳层增加一组通用能力，例如：创建一个由主进程持有的持久浏览 Session/profile；给该专用 profile 提供一个固定的填表 preload 和受限消息通道；暴露 Cookie/站点数据操作，以及 OS 保护的密钥存储。没有这些，插件无法单独完成 Cookies 持久化、填充和凭据解密。
- **官方不必实现我们的功能。** 历史库、管理界面、站点匹配规则、密码记录格式、确认和清理流程都可以放在工作台插件中；需要官方开放的是底层的持久 Session、密钥和受控填表能力。可以把它做成通用平台接口，也可以由我们先向上游提交一个最小 additive PR，官方只负责评审、签名和发布；fuse 是构建配置，同样要随官方新版本发布。

所以问题不在于“官方插件有没有改动”，而在于“DSH Desktop 外壳是否愿意增加一组持久浏览和密钥桥接能力”。若官方任何主进程/preload 改动都不接受，单纯启用 `cookieEncryption` 无法解除阻塞，只能走独立 companion browser。

## 9. 硬约束结论：不能改 DSH、不能请求官方，仍要求内嵌

如果同时要求“复用工作台现有的内嵌窗口形态”“不准改 DSH Desktop 主进程/preload/构建”“不能请官方改”，那么**没有可靠且安全的插件内绕过方式**。阻塞点不是官方侧栏插件，而是 DSH Desktop 外壳：主进程创建并核验临时 Session、校验 lease/partition、清除自定义 preload。Renderer 插件拿不到持久 Session、Cookie API、Electron 主进程或受控填表通道。

不应作为产品路径尝试的做法：

- 把现有 `<webview>` 的 partition 改成 `persist:` 或改写 bridge 返回值：主进程的 attach 校验会拒绝，即使绕过也破坏 DSH 的安全边界，且 DSH 升级即失效。
- 用普通跨源 iframe 当通用浏览器：大量站点的 X-Frame-Options/CSP/frame-ancestors 会拒绝嵌入，第三方 Cookie 和跨源页面访问也使它无法可靠实现登录、填充与管理。
- 运行时改 ASAR、注入 DSH 主进程或改已签名应用：会破坏签名、更新与上游兼容性，不是可交付方案。只启用 `cookieEncryption` 也不提供持久 Session/API，不能解除限制。

剩余的两条可行路径都要改变「使用 DSH 原生 WebView」这个前提：

1. **独立 companion browser（推荐先评估）**：由插件 Host 启动、我们自行打包和签名的浏览器应用，有自己的主进程、profile、持久 Session 和密码库。全部数据功能可实现，也能从 DSH 工作台唤起；但它是一个独立窗口，不在平铺工作台内。没有自己的 Electron/Chromium 运行时、签名和更新链路就做不成。
2. **自有浏览器引擎 + 远程画面渲染（只有内嵌是硬要求时才考虑）**：插件 Host 启动自己的 Chromium（可用 CDP/持久 context）或离屏 Electron helper，管理 Cookie、历史和密码库；把页面画面编码成帧/视频送到工作台的 canvas，再把键盘、鼠标、输入法事件送回引擎。这样界面表面仍在 DSH 窗口里，但不使用 DSH 的 WebView 或 bridge，所以不受其 lease/preload 限制。它等于自建远程浏览器：输入法、选区/无障碍、焦点、滚动/缩放、剪贴板、文件选择、下载、WebAuthn、性能和多窗口兼容都要另行解决；不是把 iframe 包一层的小改动，风险更像做一个远程桌面浏览器。可以作为技术验证，不应当作低成本的「绕过」。

如果「必须在工作台平铺网格里显示」不是硬性验收条件，优先做独立 companion browser；如果它是硬条件，只能接受自建引擎+远程渲染的高成本与妥协。现有的工作台临时 BrowserPane 可以保留作普通查看，但不能承担本地记录管理的承诺。
