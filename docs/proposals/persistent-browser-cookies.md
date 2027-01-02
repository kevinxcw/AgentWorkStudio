# 浏览器窗口持久 Cookie：可行性与实施方案调研

> 调研日期：2027-01-02。对象：工作台 `main`（`82918b4`）与已安装的 DSH Desktop `0.4.0-rc.2`（Electron `44.11.5`，macOS）。
>
> 状态：**只完成调研，没有修改工作台或 DSH 代码，也没有在真实窗口中做 Cookie 重启实验。** 下文区分已从源码/构建产物确认的事实、Electron 官方文档与社区在 Electron 44 上的公开复现，以及尚未验证的推断。实施前必须先做第 7 节的隔离原型。

## 1. 结论摘要

1. **「工作台浏览器窗口使用可持久化 Cookie」技术上可行，但不能只改工作台插件。** 需要 DSH Desktop 主进程与 preload 桥新增“工作区持久浏览器分区”能力，并配套受限的清理接口；工作台只负责请求模式、显示状态和提供清理入口。
2. **当前 DSH Desktop `0.4.0-rc.2` 不提供该入口。** 主进程给浏览器 guest 的分区始终是 `dsh-sidebar-browser-<随机 UUID>`，不带 `persist:`；bridge 只有 `acquire(workspace)`、`release(lease)`、`onOpenRequested(...)`，且主进程严格核对 webview 的 `partition` 必须是该 lease 分配的值。插件不能自己换成持久分区。
3. **当前 DSH 的 Electron 构建未启用 Cookie 加密。** 直接读取 Electron `44.11.5` 的 fuse wire：9 项状态为 `101100011`，其中 `EnableCookieEncryption`（第 2 项）为 `0`。若现在打开持久分区，登录 Cookie 会以 Chromium 默认的明文形式落在 Electron 数据目录。生产交付前应由 DSH 开启该 fuse，并评估单向升级与降级影响。
4. **持久分区只自动保存站点声明了 `Expires`/`Max-Age` 的 Cookie。** 不带过期时间的“会话 Cookie”在 Electron 44 中不会跨重启保留；很多网站的默认登录恰好使用会话 Cookie。若验收要求“任何网站关掉 DSH 再开仍保持登录”，还需要在 DSH 主进程额外实现会话 Cookie 的保存/恢复（有语义和安全代价），不能把它和“启用持久分区”混为一谈。
5. **推荐路径**：先请 DSH 增加最小能力（持久工作区分区、受限清理、退出/清理时 flush，构建开启 Cookie 加密），工作台普通浏览器窗口再选用持久模式；HTML 预览和 DSH 原生侧栏浏览器保持临时会话。若不能改 DSH，内嵌工作台里没有可靠且安全的插件单方面方案，只能继续使用外部默认浏览器（已有 URL 交接），或另做独立浏览器。

## 2. “持久 Cookie”实际包含几件不同的事

先把验收口径拆开，否则“能持久”会在真实登录上落空。

| 数据/行为 | 使用 Electron 持久分区后的行为 | 说明 |
| --- | --- | --- |
| 带 `Expires` 或 `Max-Age` 的 Cookie | 正常跨重启保留 | 由 Chromium Cookie Store 写盘；`HttpOnly`、`Secure`、`SameSite`、`Path`、`Domain` 等由浏览器管理，插件不需要读取 Cookie 值 |
| 不带过期时间的会话 Cookie（`session=true`） | **不会保留** | Electron 文档：`cookies.set` 省略 `expirationDate` 时“不会在会话之间保留”；Electron 44 的公开复现也显示重启后只有带过期的 Cookie 和 localStorage 留存 |
| `localStorage`、IndexedDB、Service Worker、缓存等站点数据 | 随持久分区一起保留 | 持久分区不是“只持久 Cookie”的开关；若只想要 Cookie 而清掉其余存储，需要退出时额外清理，会牺牲正常网站行为，不建议首版这样做 |
| 后退/前进历史、表单草稿、标签页 | 不随持久分区保留 | 仍由工作台自身状态与重载行为决定；工作台只持久化最后 `browserUrl` 等字段 |
| 已保存密码（工作台密码库） | 独立存储，不因 Cookie 持久而自动生效 | 站点仍可能因登录 Cookie 过期而要求重新登录；Cookie 持久不等于密码自动填充或自动登录 |
| 登录会话是否长期有效 | 取决于站点 | 服务端可能撤销会话、绑定设备/IP/UA、设置较短过期，或在站点侧主动退出；持久分区只负责本机 Cookie 不因 DSH 退出而丢失 |

**因此，本调研把“持久分区”与“会话 Cookie 跨重启”列为两个交付层级：**

- **第一层（推荐先做）**：给工作台普通浏览器窗口一个稳定、按工作区隔离的 Electron `persist:` 分区，让带过期的 Cookie 和站点存储跨 DSH 重启保留，并可靠清理。
- **第二层（按验收决定）**：若要连纯会话 Cookie 也保留，必须在 DSH 主进程额外保存/恢复这类 Cookie；这会改变站点“关闭浏览器即结束会话”的原意，需要单独评审，不能作为第一层的默认附带行为。

## 3. 现状核查

### 3.1 工作台浏览器窗口

入口在 [`BrowserPane.tsx`](../../src/client/ui/panes/BrowserPane.tsx)：

- `DesktopBrowserBridge` 只声明 `acquire(workspace)`、`release(lease)` 和 `onOpenRequested(lease, listener)`，没有持久化选项或清理方法。
- 普通浏览器与 HTML 预览都按挂载时的 `workspaceKey = "cwd:" + workspaceRoot` 调用 `bridge.acquire(...)`；拿到 `{ lease, partition }` 后直接写到 `<webview name=lease partition=... src="about:blank#lease">`，不自行生成或改写分区名。
- 关闭/重新挂载窗口时只 `release(lease)` 释放 guest；这符合 DSH 当前“workspace 存储在进程内按工作区存活”的语义，不会保留到磁盘。
- 页面状态栏和开始页仍明确写着“DSH 隔离会话 / 临时隔离分区，Cookie 不跨 DSH 重启保存”。[`PROJECT_GOAL.md`](../PROJECT_GOAL.md) 的 0.12.0 基线也把“不做持久 Cookie”列为明确边界。这说明它是一次产品与安全边界的变更，不只是补一个按钮；实施时需同步改写 `README.md`、`ARCHITECTURE.md`、`STATUS.md`、`HANDOFF.md` 和该基线。

历史与密码库位于工作台 Host 自己的存储文件中，与 Electron Cookie Store 无关：

- 历史只记工作台内顶层访问的 URL、标题和时间；
- 密码库用独立的 AES-256-GCM 密文与系统密钥存储；
- 两者都没有 Cookie 值，也不会因为切换浏览器分区模式而自动获得登录态。后续增加 Cookie 清理时，不应顺带删除历史或密码，除非用户明确选择。

### 3.2 DSH Desktop `0.4.0-rc.2` 的浏览器桥

已安装应用内的官方侧栏浏览器类型（`@deepseek-ai/dsh-client-ui-sidebar-browser`）仍把分区定义为 **“approved, process-local storage partition”**；`acquire(workspace)` 的返回值只有 lease 和 partition。

主进程打包代码（`@deepseek-ai/dsh-desktop` 的 `lib/main.js`，`DesktopBrowserGuests`）确认了完整链路：

1. `acquire(owner, workspace)` 只校验 workspace 是非空字符串（长度上限 4096），然后查主进程的 `Map`。
2. 首次见到该 workspace 时生成 `dsh-sidebar-browser-${randomUUID()}`，调用 `session.fromPartition(partition)` 得到**内存分区**，并按 workspace 记住它。
3. 每个窗口发一个一次性租约；`will-attach-webview` 检查 guest 的 `about:blank#<lease>`、所属主窗口、未重复 attach，以及 `params.partition` 是否等于租约分配的分区。不匹配就 `preventDefault()`。
4. 通过检查后，主进程清空调用方可控的 webview 偏好并重写为 `nodeIntegration:false`、`contextIsolation:true`、`sandbox:true`、`webSecurity:true`、`webviewTag:false`、禁止插件等；随后移除 Referer。`did-attach-webview` 再核对一次 guest 的 bootstrap URL 与归属。
5. 该分区统一安装无权限、禁止下载、禁止带凭据 URL、禁止访问 DSH 自身 Host 的网络/导航策略；guest 不允许嵌套 webview、原生登录回调、权限授予和下载。
6. preload 只暴露上述三个浏览器方法；`browserAcquire`/`browserRelease` 两个 IPC 还要求发送方是主应用窗口的主 frame。

这套安全模型本身与“分区是否持久”正交：把 `session.fromPartition("persist:...")` 放进同样的 lease/归属校验和 `configureSession` 流程，不会放宽 sandbox、导航或权限策略。但 DSH 现在没有这样创建，也没有接受持久化选项。

补充事实：DSH Desktop 自己已有 `persist:dsh-platform-<哈希>` 这样的持久分区（用于内嵌账号页面），说明其 Electron 运行时能使用持久分区；但它不是浏览器 guest profile，也没有向工作台暴露，不能拿来当浏览器存储。

### 3.3 当前 Electron 的 Cookie 加密开关

- Electron 官方文档明确：`cookieEncryption` fuse 默认 **Disabled**；默认 SQLite Cookie Store 以明文保存值。开启后使用操作系统级加密（macOS 依赖 Keychain，要求应用正确签名）。
- 官方同时说明这是**单向转换**：开启后已有明文 Cookie 会在写入时加密；之后再关闭 fuse，会让 Cookie Store 损坏或不可用。
- 本轮直接读取已安装 DSH Desktop 的 Electron `44.11.5` 二进制 fuse wire：版本 1、9 项、状态 `101100011`，第二项 `EnableCookieEncryption` 为 `0`，与旧版 DSH 的检查一致。

结论：即使 DSH 明天加上持久分区，**在开启加密 fuse 之前，登录 Cookie 会明文留在磁盘**，并可能进入系统备份。仅靠工作台插件无法设置该 fuse。

### 3.4 为什么插件单独做不了

| 可能的绕过方式 | 失败原因 |
| --- | --- |
| 把 `<webview partition>` 改成 `persist:...` 或改写返回的分区字符串 | DSH 主进程 `will-attach-webview` 会核对 `params.partition === lease.partition`，不匹配直接拒绝；主进程从未创建或加载该持久分区 |
| 在页面里用 `document.cookie` 导出/回填 | 拿不到 `HttpOnly`（关键登录 Cookie 通常都是），也拿不到 `Set-Cookie` 响应头、路径/Domain 级 Cookie 集合、分区 Cookie（CHIPS）；还会把登录凭据暴露给工作台页面/存储，并改变 Cookie 生命周期语义。不可接受 |
| 让插件 Host 做本地 HTTP(S) 代理，在代理层记录 Cookie | HTTPS CONNECT 内容不可见；要解密就得给 guest 安装受信任证书，等同于 MITM，既破坏安全边界也不是可维护方案 |
| 调用 Electron `session.defaultSession`、`session.fromPartition` 或读 DSH 数据目录 | 工作台是运行在 DSH 里的 Host/Client 插件，没有 Electron 主进程对象，也没有 `window.dshDesktop` 之外的 Electron API；直接改 DSH 数据文件同样不可行且不安全 |
| 复用 DSH 自己的 `persist:dsh-platform-*` 或默认 session | 没有公开接口，且会把第三方网页与 DSH 自身身份/其他持久数据混在一起，必须避免 |
| 把现有 guest 的 Cookie 导出到工作台密码库/文件 | `document.cookie` 不完整，保存 Cookie 值本身也引入新的凭据托管与加密责任；不能替代浏览器 Cookie Store |

所以，阻塞点在 **DSH Desktop 外壳的主进程与 preload 桥**，不在官方侧栏浏览器插件的页面实现，也不在工作台缺少 UI。

## 4. 推荐方案

### 4.1 第一步：DSH 主进程/preload 增加最小持久浏览器能力

下面是建议的接口形状，名称可以随 DSH 既有 API 风格调整；关键是不让渲染方传任意分区名或路径。

```ts
type BrowserPersistence = 'ephemeral' | 'persistent'

interface DesktopBrowserBridge {
  acquire(
    workspace: string,
    options?: { persistence?: BrowserPersistence },
  ): Promise<{
    lease: string
    partition: string
    persistence: BrowserPersistence // 实际生效的模式，供调用方核对
  }>

  release(lease: string): Promise<void>
  onOpenRequested(lease: string, listener: (url: string) => void): () => void

  /** 只清理，不读取或返回 Cookie 值。 */
  clearData?(
    workspace: string,
    request: { scope: 'all' } | { scope: 'origin'; origin: string },
  ): Promise<void>

  /** 新能力显式声明；老 DSH 没有这个字段。 */
  readonly persistentProfiles?: boolean
}
```

**主进程实现要点：**

1. **默认保持临时。** 不带第二个参数或 `persistence: 'ephemeral'` 时完全沿用现有行为和分区前缀；DSH 原生侧栏浏览器不改变语义。
2. **渲染方只表达“模式 + 工作区标识”。** 持久分区名由主进程派生，例如 `persist:dsh-browser-<sha256(标准工作区标识)>`（哈希只用于避免把路径/名称写进分区名并避免非法字符）。不要接受调用方传入的 `persist:` 名称、目录或任意 profile 路径，也不要直接拼接未规范化的工作区路径。
3. **临时与持久分区分开管理。** 主进程用两张 `Map`（或按 `mode + workspace` 作键）保存分区；不能让“首次调用者决定整个进程的模式”，否则同一工作区先开原生侧栏就得到临时分区，之后工作台请求持久会误拿到临时分区。
4. **租约记录实际使用的分区。** 现有 lease owner、一次性 attach、`params.partition === lease.partition` 校验保持不变；`configureSession` 的权限/下载/导航策略原样应用到持久 Session。返回实际 `persistence`，便于调用方显示真实状态。
5. **能力声明保持兼容。** 建议保留现有 `protocolVersion: 1` 并新增 `persistentProfiles: true` 能力位（或同时兼容旧版），不要在不兼容的方式下直接改协议版本；旧 DSH 上工作台应继续走临时模式并如实显示，而不是误报“登录会保留”。新工作台调用老 DSH 时，老主进程会忽略第二个参数并返回临时分区，所以仅看调用是否成功不足以判断能力。
6. **受限清理接口。** `clearData` 只允许主应用主 frame 调用，校验 `workspace` 与 `origin`（仅 `http:`/`https:`、无用户名密码）、拒绝任意分区名；清理目标由主进程根据 workspace 派生或从已有持久分区映射取得。**不提供 Cookie 值查询/导出。** 若后续确实要显示“已保存多少 Cookie/占用多少空间”，优先只给聚合元数据，且不应暴露 `HttpOnly` 值。
7. **命名空间隔离。** 持久工作区的命名空间应与 `dsh-sidebar-browser-<uuid>`、`dsh-platform-*` 分开；同一工作区的所有普通浏览器窗口、弹窗共享同一个持久分区，不同工作区不共享。原生侧栏仍用临时分区；是否需要让它也选择持久模式以及是否与工作台共用同一 profile，是 DSH 的后续产品决定。
8. **存储所有权与清理。** 持久分区由 Electron 写在 Electron 的 `userData` 下（**不是 `DSH_HOME`** 下的工作台历史/密码文件）。DSH 负责它何时存在；插件卸载、工作区从布局移除都不会自动删除 Chromium 分区。至少应提供上面的显式清理接口，并在文档中说明卸载/重装前如何清理；若要“删除工作区时询问是否清除登录”，由 DSH/工作台 UI 明确确认，不要静默删除。
9. **退出与清理时落盘。** Electron 的 Cookie 写入有批处理：官方文档说明未 flush 的写入通常每 30 秒或 512 次操作落盘，并在应用退出时处理；`cookies.flushStore()` 可立即请求写盘。Electron 上游 PR #55745（2026-11）修复了“退出前刚写入的 Cookie 在退出阶段丢失”的问题，但自动回移植只到 45/46，44 分支未自动完成。对 DSH 的 Electron 44.11.5，**DSH 主进程应在正常退出前对活动持久分区显式调用 `cookies.flushStore()`（并等待），清理接口完成清 Cookie 后也 flush**；不要依赖“反正退出会写”。崩溃、强杀或不走正常退出时仍可能丢失最后一次写入，这是合理的边界，应在文档中说明。
10. **清理语义。** 用 Electron 的 `session.clearData(...)` 是合适的起点：支持按 `dataTypes`（如 `cookies`、`localStorage`、`indexedDB`、`serviceWorkers`、`cache` 等）和 `origins` 清理，比老的 `clearStorageData` 更完整。注意 Electron 文档明确提醒：**按 origin 清 Cookie 时实际按可注册域（registrable domain）清理**，例如清 `https://a.example.com` 会清掉 `example.com` 的所有 Cookie。因此 UI 不能承诺“只清这个精确 origin 的 Cookie”；可以标成“清除此站点的浏览数据（可能包括同域的其他子站点）”，或首版只提供“清除整个工作区”。清理时按 DSH 现有清理代码的思路先关闭连接、清理 Cookie/缓存/认证缓存并 flush，且不要误删工作台历史/密码库。

### 4.2 第二步：是否持久化纯会话 Cookie

这是唯一会让“看起来能保持登录”与“实际保持登录”产生差距的点。

**事实边界：**

- Electron 文档对 `cookies.set` 的 `expirationDate` 说明：省略时成为会话 Cookie，不会在会话之间保留。
- 在本轮查到的 Electron 44 公开复现（[T3 Code PR #34908](https://github.com/pingdotgg/t3code/pull/34908)）中，`persist:` 分区重启后带 30 天过期的 Cookie 和 localStorage 保留，而 `HttpOnly` 的纯会话 Cookie 消失。该复现是 Linux 上的普通 Electron 44、合成测试站，不是本机 DSH 实测；但方向与 Electron 文档一致。
- 因此，仅使用持久分区，**不能向用户承诺“所有网站退出 DSH 后仍保持登录”**。若目标网站把登录 Cookie 设为 `Max-Age`/`Expires`（“记住我”），通常没问题；纯会话登录仍需第二层能力。

**若验收明确要求纯会话 Cookie 也跨重启，可选两种上游实现，均应由 DSH 主进程完成，不应下放给插件：**

| 方案 | 做法 | 优点 | 代价/风险 |
| --- | --- | --- | --- |
| A. 退出前把会话 Cookie 转成有期限 Cookie（T3 Code 展示的思路） | 正常退出时在主进程读取 `session === true` 的 Cookie，保留 `HttpOnly`/`Secure`/`SameSite`/path/host-only 等属性，用 `cookies.set` 加上不超过 Chromium 上限的过期时间，再 `flushStore()` | 实现相对小，重启后由 Chromium 正常读取；不需要工作台保存 Cookie 值 | 改变站点“关闭即结束会话”的语义；仅在正常退出时有效，崩溃/强杀仍丢；需仔细处理 host-only 与分区 Cookie（Electron Cookie API 不携带 CHIPS partition key，重写可能丢失分区属性）；多个窗口/退出时序要验证。该 PR 在调研时仍未合并，不能当作现成可用库 |
| B. 保存并恢复会话 Cookie 快照（Orca 的做法） | 定期/退出时把会话 Cookie 以加密快照保存，下次启动在导航前恢复；复杂实现会用 CDP 保留分区 Cookie 等属性 | 保留“会话 Cookie”在 Cookie Store 中的性质，可在正常重启间维持 | 需要独立的安全存储（`safeStorage`/系统密钥）、快照与并发写入/失败恢复/清理一致性；实现量明显更大；需处理 Cookie 轮换、退出失败、文件损坏等；社区提交不是 DSH 的现成组件 |

**建议**：首版只做原生持久分区，并在 UI/文档中准确写“站点设置为持久的登录 Cookie 会保留；仅会话 Cookie 仍取决于站点/Electron 行为”（或明确说明尚未支持纯会话 Cookie）。把第二层作为独立需求评审：若真实目标站点确实用纯会话 Cookie，再选 A 或 B 并单独做安全与崩溃测试。不要把 `document.cookie` 存到工作台当替代方案，也不要为了强行保留会话 Cookie 关闭 Electron/Chromium 的安全默认值。

### 4.3 构建前提：开启 Cookie 加密 fuse

如果产品会把该功能用于登录态，建议把 **DSH Desktop 开启 `EnableCookieEncryption`** 作为上线前置条件，而不是在 fuse 关闭的构建里仅加持久分区：

- 当前 fuse 关闭，Chromium 的 Cookie SQLite 值为明文；这与开启 fuse 后 OS 级加密（macOS Keychain，要求签名）不同。
- fuse 是构建/签名阶段决定，插件不能开；应由 DSH 发布流水线修改，并把“需要新版本 DSH 才能启用持久浏览器”写进能力声明或产品说明。
- 开启是单向迁移：已有明文 Cookie 会在写入时加密，旧版本（fuse 关闭）再读可能损坏/不可用。DSH 需要同时评估回退与降级策略、旧版本是否能安装/读取新数据，以及平台持久分区（内置账号页面）受影响的回归。不能只改一个开发机二进制。
- 即使 fuse 开启，也应避免在日志、崩溃报告、工作台状态、历史/密码库或 Agent 上下文中输出 Cookie 值。若未来做第 4.2 节的 Cookie 快照，快照还需要自己的 OS 保护密钥（不能只依赖 Cookie Store fuse）。第三方 Cookie/站点存储的持久跟踪风险、共享电脑上的账号残留，靠可见的清理入口和明确的持久状态提示来管理。

### 4.4 第三步：工作台侧接入

上游能力到位后，工作台改动相对小，且不需要 Workbench Host 持有 Cookie 值：

1. **普通浏览器窗口请求持久模式。** `BrowserPane` 的普通模式 `bridge.acquire(workspaceKey, { persistence: 'persistent' })`；使用返回的 `partition` 和实际 `persistence`。**HTML 预览继续请求临时模式**，不把本地预览页面写入持久登录/站点存储（若保持两者共用同一个分区，预览也会随普通窗口变成持久；建议显式分开并在 UI/文档说明）。
2. **旧 DSH 兼容。** 先检查 `bridge.persistentProfiles === true`（或等价能力位）再请求；老 DSH 继续走现有临时 acquire、临时文案，不假装登录会保留。只有新 DSH 成功返回的实际模式是 `persistent` 时才显示持久状态；错误/不支持时回退临时并给出明确说明。
3. **UI 文案与状态。** 开始页和状态栏从“临时隔离分区，Cookie 不跨重启保存”改成具体且真实的描述，例如“工作区持久会话 · 登录 Cookie 保存在本机 DSH 浏览器数据中，不共享系统浏览器；仅持久 Cookie 会跨重启保留”。是否默认持久、是否提供“临时窗口”开关是产品选择；本调研建议普通浏览器窗口默认用工作区持久会话（需 DSH 已开启加密 fuse），预览始终临时。如果增加“临时窗口”选项，才需要新的持久字段/设置与迁移，不建议和首版一起扩大 schema。
4. **清理入口。** 可在现有 `BrowserDataDialog` 增加“站点数据”类别，或在设置/浏览器菜单提供“清除工作区浏览数据”和“清除当前站点数据”。文案须提示：
   - 清除整个工作区：影响该工作区所有普通浏览器窗口，下一次请求变为未登录；其他工作区、DSH 原生侧栏、工作台历史与密码库不受影响。
   - 清除当前站点：按可注册域清理，可能覆盖同域其他子站点；页面若仍停留在内存中的已登录 SPA，需要重载/重挂载窗口（`BrowserPane` 可递增重试 key）才能看到效果，后端会话撤销仍由站点负责。
   - 实际清理由 DSH 主进程执行并 flush；工作台只收到成功/失败，不读取 Cookie 值。清理失败不能显示成功。
5. **不新增 Workbench Cookie 存储。** 不需要在 Workbench Host 建 `cookies.json`/SQLite，不需要新 IPC 让 Host 读取 Chromium 数据，也不要在工作台 schema 保存 Cookie 值。状态仍只有最后 `browserUrl`；历史/密码库独立。若测试 `viewContracts` 有“浏览器不包含 Cookie 能力”的断言，应更新为“没有读取/导出 Cookie 值，只有受限清理”。
6. **生命周期效果。** `BrowserPane` 关闭/重挂载时仍 `release` lease 而非删分区；同一工作区重新打开窗口、DSH 重启后按 `browserUrl` 恢复页面时，只要站点 Cookie 未过期且分区可读，就会复用登录态。移动/重命名项目（`workspaceRoot` 改变）会得到新工作区标识和空 Cookie，这一点应与当前“按工作区根隔离”的语义一起写清；是否提供可迁移的稳定 profile ID 可作为后续设计。
7. **与 DSH 原生侧栏的关系。** 原生侧栏继续用临时分区；它和工作台持久分区是两个不同的 Cookie Jar，原本“同工作区临时共享”的关系不再成立。若 DSH 希望两者共享，必须由 DSH 决定同一持久 workspace profile 对两者开放，并同步原生侧栏的文案/清理；不建议让工作台单方面假定原生侧栏会持久。

## 5. 其他路线与不推荐做法

| 路线 | 评价 |
| --- | --- |
| **请 DSH 新增持久分区与清理 API（推荐）** | 复用现有原生 `<webview>`、sandbox、导航白名单、隔离策略和工作台窗口体系；工作台改动集中在请求模式、状态提示、清理 UI。阻塞是 DSH 外壳需要改代码、开 fuse、发版 |
| 只用系统默认浏览器打开（已有 URL 交接） | 登录态自然由默认浏览器管理，但不是工作台内嵌窗口，不满足“浏览器窗口里持久登录”；适合作为降级入口 |
| 独立 companion browser | 可拥有自己的持久 profile、加密、Cookie 管理，但不再是工作台平铺窗口；需自行打包/签名/更新 Chromium 运行时，产品和维护成本高，且 0.11.0 的独立浏览器路线已被撤回并带来过体验问题 |
| 自己启动 Chromium/Electron helper + 远程画面嵌到 canvas | 能绕过 DSH bridge，但等于自建远程桌面浏览器：输入法、焦点、滚轮/缩放、剪贴板、文件选择、下载、权限、崩溃恢复、性能全部要重做；高风险高成本，不建议 |
| 仅靠页面脚本 `document.cookie`/本地代理保存 | 不完整（HttpOnly、响应头、分区属性）或不安全（MITM/凭据暴露），无法实现可靠登录持久化 |
| 修改 ASAR/已签名应用或注入主进程 | 破坏签名/更新，升级即失效，违反现有安全与发布流程，不可作为产品路径 |

## 6. 安全、隐私与兼容性清单

- **权限与隔离不降级**：持久分区仍必须经过现有 owner/lease 校验、`params.partition` 核对、webview 偏好重写、无权限、禁下载、禁止内嵌凭据 URL、禁止访问 DSH Host、禁止嵌套 webview 和原生登录。不要为了 Cookie 持久化打开 `webSecurity`、Node、自定义 preload 或改变 guest 权限。
- **不在渲染层暴露 Cookie 值**：持久化所需的读写在 DSH 主进程；工作台只传 workspace/mode/origin 并接收清理结果。Cookie 值不进入 Workbench 状态、历史、密码库、日志、崩溃报告、Agent 工具或模型上下文。
- **工作区隔离与共享**：推荐同一工作区根下所有普通浏览器窗口/弹窗共享一个 Jar，不同工作区隔离；不要做全局共享 Jar 以降低跨项目跟踪/串号风险。共享工作区的多个工作台页面若路径相同则同 Jar，这是既有语义，写入文档即可。
- **加密与备份**：fuse 关闭时明文落盘、可能进入系统备份；开启后依赖 OS 密钥并受应用签名影响。清理入口、卸载残留说明、备份提示要配套。若在公共/共享电脑使用，应该提供临时会话选项或清理指引。
- **退出/崩溃持久性**：正常退出应 flush；崩溃/强杀可能丢最后一批 Cookie。服务端撤销的 Cookie 在下次请求时自然失效；本地清理只改本机 Jar，不等同于在网站侧退出所有设备。
- **清理的正确性**：按 origin 清 Cookie 会按可注册域生效；清理整个工作区应同时处理 Cookie 和已持久站点存储/缓存，避免“Cookie 清了但 localStorage 仍带登录 token”；清理后要 flush 并刷新/重挂载受影响的页面。不要清掉工作台历史/密码库，除非用户另选了对应清理项。
- **版本契约**：能力位让新工作台在旧 DSH 上安全回退；旧版工作台无法识别该能力时继续临时模式也无害。DSH 升级会改变私有 `window.dshDesktop.browser`、Electron 的 Cookie 行为和 fuse，发布检查表必须保留这一项。
- **产品文档同步**：一旦实施，需改动此前明确写着的“不做持久 Cookie/DSH 退出即清”的边界与安全说明（[`PROJECT_GOAL.md`](../PROJECT_GOAL.md)、`README.md`、`ARCHITECTURE.md`、`STATUS.md`、`HANDOFF.md` 及已完成的浏览器数据管理提案），并在发布说明里区分“持久分区”与“纯会话 Cookie 仍未保留”。
- **测试隔离**：持久分区位于 Electron `userData`，不由 `DSH_HOME` 决定；只换临时 `DSH_HOME` **不能**隔离 Cookie 数据。真实 DSH Desktop 验证必须使用独立的 Electron `userData`（例如测试构建在启动前重定向 `app.setPath('userData', ...)`，或独立测试应用副本与临时 DSH 配置），不得碰日常 Desktop profile，也不要读取/打印真实 Cookie 值。合成测试站使用 localhost 临时端口即可。

## 7. 验证计划与当前未验证项

### 7.1 上游改动前的隔离原型

应先在可修改的 Electron `44.11.5` 原型或 DSH 测试构建里，用临时 `userData` 与合成 HTTP 测试站验证；不要先在真实 DSH profile 上试验。最小检查项：

1. **Cookie 类型**：设置带 `Max-Age`、纯会话、`HttpOnly`、`Secure`（按测试站能力）、不同 `SameSite` 的 Cookie；确认重启后哪些可通过真实 HTTP 请求头自动携带，而不是只看 `document.cookie`。
2. **站点存储**：确认 localStorage/IndexedDB 等是否按预期保留；确认工作台只承诺目标范围。
3. **落盘时序**：设置 Cookie 后 1 秒内正常退出，比较无显式 flush 与有 `cookies.flushStore()`；再测强制结束/崩溃，记录丢失边界。
4. **隔离与共享**：工作区 A/B 不同 Cookie；同一工作区多窗口/弹窗共享；普通浏览器与 HTML 预览分开；原生侧栏临时模式不串数据。
5. **清理**：清整个工作区、清当前站点（验证同域子站点影响）、清理后重启是否保持已清除、清理失败/并发、内存中 SPA 刷新行为；历史/密码文件不受影响。
6. **加密**：先记录当前 fuse 关闭时的明文事实（只看合成测试数据，不读取真实 profile）；在另一测试构建开启 fuse，验证重启可读、签名/Keychain 正常、旧构建降级行为与升级提示。
7. **协议兼容**：新 bridge 对旧客户端（不带选项）仍返回原临时分区；新客户端在旧 bridge 上回退临时并显示真实状态；不合法 mode/workspace/origin 被拒绝。

### 7.2 DSH 与工作台接入后的自动/真实验证

- **工作台自动测试**：`BrowserPane` 对普通模式传持久选项、预览模式保持临时；能力位缺失时回退且不显示持久文案；使用返回的实际模式；清理入口对工作区/当前站点调用正确、确认文案明确、失败不显示成功、刷新受影响的页面；不读取/导出 Cookie 值的契约断言。已有 `tests/viewContracts.test.ts`、`tests/browser.test.ts` 和浏览器数据相关测试要扩展，不能让测试依赖真实 DSH。
- **DSH 侧单元/集成测试**：workspace 字符串校验、临时与持久 Map 隔离、持久分区命名确定性、lease/attach 检查对临时/持久都成立、`clearData` 只接受合法 scope/origin、主应用主 frame 校验、退出 flush。Electron 集成测试应实际重启一个测试应用并检查 Cookie 行为，而不是只断言传入 `persist:` 字符串。
- **真实 DSH Desktop 冒烟**：在独立测试 profile（独立 Electron `userData` + 临时 DSH 配置）里，经 localhost 合成站点登录，关闭/重新打开浏览器窗口、正常退出/重启 DSH、清站点、清工作区、切换工作区；观察工作台状态、DSH 原生侧栏、HTML 预览互不串扰；记录 macOS 结果，Windows/Linux 未测前不宣称跨平台一致。调研阶段尚未执行这些步骤。
- **验收口径**：如果只实现第一层，验收应写“带过期时间的 Cookie 与持久站点存储在重启后保留；纯会话 Cookie 仍按站点/Electron 行为，不保证保留”。若验收要求纯会话登录，必须单列第二层测试并接受其边界。

### 7.3 本轮没有验证的事项

- 没有改 DSH 或工作台代码，没有创建持久分区，也没有在 DSH 中重启验证 Cookie。
- “纯会话 Cookie 在 Electron 44 重启后丢失”来自 Electron 文档与外部 Electron 44 公开复现；未在本机隔离 Electron 实验里重跑，因此不能替代第 7.1 节的验证。
- 当前 DSH 的 fuse 状态来自对本机已安装 Electron 二进制的只读检查；开启 fuse 后的 Keychain/签名、降级、平台分区回归均由 DSH 发布流程验证，不能只靠本次阅读下结论。
- 未验证 Windows/Linux、DSH Web、真实第三方网站登录（SSO、2FA、CAPTCHA、CHIPS 等）；不应把合成 localhost 结果外推为所有站点都能保持登录。

## 8. 建议的决策与实施顺序

1. **先确认路线**：接受“需要 DSH Desktop 更新”这个前提。若 DSH 不能改动，工作台内嵌浏览器无法安全实现持久 Cookie；可保留默认浏览器 URL 交接，或另行评估独立浏览器，但不要用页面脚本、改分区属性或 MITM 代理硬做。
2. **Phase 1（推荐首版）**：DSH 增加临时/持久可选的浏览器 acquire（按工作区持久、独立 Map、原安全校验不变）、能力位、受限清理接口、正常退出 flush；DSH 构建开启 `EnableCookieEncryption`；工作台普通窗口改用持久模式、更新提示、增加清理 UI 和测试。验收限定为持久 Cookie 与站点存储，不承诺纯会话 Cookie。
3. **Phase 2（按目标站点/验收决定）**：若纯会话 Cookie 登录必须保留，在 DSH 主进程另做会话 Cookie 转换或加密快照恢复，补崩溃/轮换/CHIPS/清理测试；这项工作不应塞进工作台或仅改 UI。
4. **后续可选**：工作区级的“临时窗口”开关、可迁移的稳定 profile ID、多 profile/多账号、Cookie/站点数据占用与元数据列表。每一项都会增加状态、迁移或安全面，保持独立评审。

需要产品先行拍板的事项：

- Cookie Jar 是**每个工作区一个**（本调研推荐，延续现有按工作区隔离）还是全设备共享？移动/重命名工作区是否要求保留登录（需要额外稳定 profile ID）？
- 验收是否接受“仅持久 Cookie（带 Expires/Max-Age）跨重启”，还是必须覆盖**纯会话 Cookie**的站点？这决定是否需要 Phase 2。
- DSH Desktop 是否能在下一版本开启 Cookie 加密 fuse 并承担单向迁移/降级约束？不能开启时是否仍允许非登录型持久站点存储，还是整个功能暂缓？
- 工作台是否提供“临时窗口”模式？若提供，需要持久设置/窗口字段和新 schema 迁移；不提供则首版无需改 schema。
- 清理入口的粒度：仅“清除整个工作区”已足够，还是必须提供“清除当前站点”（注意按可注册域生效）？卸载/删除工作区时是否需要提醒或自动清理？

## 9. 证据来源

- 工作台当前实现：[`BrowserPane.tsx`](../../src/client/ui/panes/BrowserPane.tsx)（bridge 声明、`workspaceKey`、acquire、webview partition、临时会话文案）、[`BrowserDataDialog.tsx`](../../src/client/ui/components/BrowserDataDialog.tsx)、[`browserStore.ts`](../../src/host/browserStore.ts)、[`PROJECT_GOAL.md`](../PROJECT_GOAL.md)（0.12.0 边界）、[`browser-data-management.md`](browser-data-management.md)（旧版调研与撤回记录）。
- 本机已安装 DSH Desktop `0.4.0-rc.2`：`@deepseek-ai/dsh-client-ui-sidebar-browser` 的 `src/types.ts`、`src/client/electron/ElectronWebViewImpl.ts`；`@deepseek-ai/dsh-desktop` 的 `lib/preload-app.cjs`（`window.dshDesktop.browser` 桥）与 `lib/main.js`（`DesktopBrowserGuests`、`browserAcquire`/`browserRelease` IPC、`persist:dsh-platform-*` 片段）。这些是版本适配边界，升级后须重新核对，不是公开稳定 SDK。
- Electron 官方文档：[Electron Fuses](https://www.electronjs.org/docs/latest/tutorial/fuses)（`cookieEncryption` 默认禁用、系统级加密、单向转换）、[Class: Cookies](https://www.electronjs.org/docs/latest/api/cookies)（会话 Cookie 不跨会话、`flushStore` 与每 30 秒/512 次写入）、[Class: Session](https://www.electronjs.org/docs/latest/api/session)（`persist:` 分区、`clearData` 与按 origin 清 Cookie 的注册域范围）。
- Electron 上游 Cookie 落盘修复：[PR #55745](https://github.com/electron/electron/pull/55745) 与 [45 分支回移植 #55773](https://github.com/electron/electron/pull/55773)；44 分支当时未自动回移植，本机版本是否包含需 DSH 自行确认。
- Electron 44 会话 Cookie 的公开复现与社区方案：[T3 Code PR #34908](https://github.com/pingdotgg/t3code/pull/34908)（2026-11，Electron 44 Linux 合成站复现；正常退出时给会话 Cookie 加过期的方案）、[Orca 提交 15cbd71](https://github.com/stablyai/orca/commit/15cbd7154c2e1e0d634cfc700661ba2b61025110)（加密快照恢复，使用 CDP 处理分区 Cookie）。它们是第三方实现参考，不是 DSH 已验证依赖。
