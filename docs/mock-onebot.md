# Mock OneBot 测试端 — 设计文档

> 状态：M0–M4 已实现并验证；M5 剧本与回放按 2026-12-27 的决定不做。本文是工作文档：第 1–11 节是设计，第 15 节记录实现结果、与设计的偏差以及第 14 节待核对点的答案。
>
> 给实现者：先读根目录 `AGENTS.md`，再读本文。第 3 节是已经对照代码核实过的事实，可以直接依赖；第 15 节是实现后确认的事实。
>
> 约定：这是个人 fork，不向上游贡献，不走 issue / PR 流程；Docker 镜像只发布到私有仓库。提交信息仍使用英文 Conventional Commit。

## 1. 目标与非目标

**目标**：在 SnowLuma 内提供一个不需要真实 QQ 登录的运行模式。Bot 程序像连接真实协议端一样连接它（OneBot v11，HTTP / WebSocket / 反向 WebSocket），开发者在 WebUI 里扮演其他 QQ 用户与 bot 对话，并观察 bot 的每一个动作。

**非目标**：

- 不模拟 QQ 底层协议。mock 只替换 Bridge 层以上的数据来源，`@snowluma/protocol` 的解码、上传、OIDB 等代码不在 mock 路径上运行。
- 不追求与真实 QQ 逐字段一致。以「bot 常用的事件与动作行为正确」为准，明确标注的未支持项直接报错。
- 不做通用的多协议端测试框架。

**原则**（来自 `AGENTS.md`，对 mock 同样适用）：修因不修果；错误必须可见，不把异常吞成空结果；解析与副作用分离；不静默丢弃非法的发送内容。

## 2. 架构与数据流

```
                     ┌─────────────────────────────────────────────┐
                     │ SnowLuma（mock 模式：SNOWLUMA_MOCK=1）        │
                     │                                             │
  浏览器 ──/api/mock─▶│  WebUI 后端（原样复用 initWebUI）             │
  （扮演用户）        │    └─ mock 路由 ──▶ 世界模型（内存 + JSON）    │
                     │                      │ 同步身份               │
                     │                      ▼                        │
                     │              MockBridge（实现 BridgeInterface）│
                     │                identity: IdentityService.memory│
                     │                events:  BridgeEventBus        │
                     │                apis:    MockApiHub            │
                     │                      │ emit / 调用             │
                     │                      ▼                        │
                     │         OneBotManager + OneBotInstance（不改） │
                     └──────────────▲──────────────────┬──────────────┘
                       上行事件      │                  │  动作结果
                 group_message 等    │                  ▼
                     ┌──────────────┴──────────────────┴──────────────┐
                     │ Bot 程序（SDK / WS / HTTP，与连接真实协议端相同） │
                     └─────────────────────────────────────────────────┘
```

两条数据流：

1. **上行（用户 → bot）**：前端调用 `/api/mock/...` → mock 写入世界模型 → 构造类型化的 `QQEventVariant` → `bridge.events.emit()` → 原版 OneBot 事件管线转换、落库、推送给 bot。
2. **下行（bot → 用户）**：bot 调用 OneBot 动作 → OneBot 动作处理器 → `bridge.apis.<area>.<method>()` → MockApiHub 修改世界模型、必要时再 emit 事件 → SSE 推给前端聊天页。

关键点：mock **不自己生成 OneBot JSON**。它只产出协议层的事件和实现 Bridge 的 Api 方法，OneBot 层（消息 ID 签名、消息存储、事件转换、适配器）全部原样复用，因此 bot 看到的行为与真实协议端一致。

## 3. 已核实的接缝事实

以下均已在当前代码中确认，实现时直接依赖。

**OneBot 层需要的输入**

- `OneBotManager.bind(source)` 只依赖 `BridgeSessionSource`：`subscribeSessions({ started(uin, bridge), closed(uin, bridge, pid) })`。见 `packages/onebot/src/manager.ts`、`packages/core/src/bridge/bridge-interface.ts`。
- `BridgeInterface` = `BridgeContext` + `activePid`、`whenRosterWarmupSettled()`、`receiveHealthy`、`getOnlineClients()`。`BridgeContext`（`packages/protocol/src/bridge-context.ts`）= `identity: IdentityService`、`events: BridgeEventBus`、`sendRawPacket()`、`resolveUserUid()`、`nextMessageRandom()`、`nextClientSequence()`、`rememberUploadedFile()` / `recallUploadedFile()`；core 的 `BridgeContext` 再加 `apis: ApiHub`。
- 事件管线（`packages/onebot/src/event-pipeline.ts`）对 `EVENT_PIPELINE` 中每种 `kind` 调用 `bridge.events.on(kind, …)`。mock 只需往总线 emit 对应类型的事件。`online_devices_changed` 与 `friend_remark_changed` 被 OneBot 丢弃（只用于维护身份缓存），mock 直接改身份服务即可。
- `IdentityService` 是带私有字段的类，但提供纯内存工厂 `IdentityService.memory(uin)`，以及完整的写入方法：`setSelfProfile`、`setFetcher`、`rememberFriends`、`rememberGroups`、`forgetGroup`、`rememberGroupMembers`、`updateGroupMember`、`updateGroupRemark`、`updateFriendRemark`、`rememberUserProfile`、`rememberGroupRequests`、`rememberGroupMemberJoined`、`markGroupMemberInactive`。见 `packages/protocol/src/identity-service.ts`。相关类型在 `packages/protocol/src/qq-info.ts`。
- `BridgeEventBus`（`packages/protocol/src/event-bus.ts`）可直接 `new`，`emit()` 并行分发给所有订阅者并等待全部结束。
- 事件类型定义在 `packages/protocol/src/events.ts`（`QQEventVariant` 联合），消息元素定义在同文件的 `MessageElement`（text / at / face / reply / json / xml / markdown / inline_keyboard / forward / image / record / video / mface / file / poke / flash_file）。
- `SendMessageReceipt`（`packages/core/src/bridge/bridge.ts`）= `{ messageId, sequence, clientSequence, random, timestamp }`。
- OneBot 层共调用约 170 个不同的 `apis.<area>.<method>`，分布在 16 个 Api 区域。调用最多的是 `contacts`、`qzone`、`message`、`groupAdmin`、`groupFile`、`profile`。
- `whenRosterWarmupSettled()` 返回两项都为 `true` 时，manager 会调用 `instance.startLoginHistorySync()`；该方法受配置 `historySync.enabled` 控制，默认配置为 `false`，此时只打一条 debug 日志。

**类型层面的约束**

- `ApiHub` 的 16 个成员都是带 `private` 成员的类（名义类型）。全部构造函数都只是 `constructor(private readonly ctx: BridgeContext)`，没有 I/O 或定时器；唯一的例外是 `ForwardApi` 的构造函数会按 `ctx` 取一个模块级缓存。因此 mock 不能用普通对象字面量充当 `ApiHub`，必须用第 6 节的办法。
- `IdentityService` 同理是名义类型，所以用真实类的内存实例，而不是自造对象。

**WebUI 后端**

- `initWebUI(port, oneBotManager, hookManager?, notificationManager?, listener?)`（`packages/core/src/webui/server.ts`，约 2300 行的单文件）。`hookManager` 与 `notificationManager` 都是可选参数：不传时 `/api/processes` 返回 `{ list: [] }`，进程操作返回 503 `hook manager is not available`，其余路由正常。
- 鉴权中间件是 `app.use('/api/*', …)`，在所有业务路由之前注册（白名单只有 `/api/login` 与 `/api/ui/public`）。在它之后挂载的路由自动受保护。
- 目前**没有**扩展路由的入口；已有 `app.route('/api/update', updateRoutes(...))` 的挂载写法可以参照。
- `createStateWiring(source)`（`packages/core/src/webui/state-wiring.ts`）只依赖 `BridgeSessionSource`。
- `/api/debug/stream`（同文件）通过 `inst.subscribeDebugEvents()` 与 `inst.observeActions()` 输出事件与动作，前端 `LiveActivity` 组件直接可用，不需要为 mock 改动。
- 静态前端从 `path.resolve(__dirname, 'client')` 提供；源码方式运行时不存在该目录（实现后：`SNOWLUMA_DEV_WEBUI=1` 下回退到仓库根的 `dist/client`，见 15.2 第 19 点；两处都没有才返回 404 提示文本）。Vite 开发服务端口 5178，把 `/api` 与 `/avatar` 代理到 `http://localhost:5099`（`packages/webui/vite.config.ts`）。
- SSE 工具可复用：`createFramePusher`（`packages/core/src/webui/debug-stream.ts`）、`sseResponse`（`packages/core/src/webui/sse-response.ts`）。

**包结构与构建**

- `@snowluma/core` 的 `exports` 只有 `.`、`./bridge`、`./bridge-interface`、`./bridge-context`、`./manager`、`./apis`。`initWebUI`、通知管理器等都没有导出。
- core 构建为单个 bundle（`packages/core/vite.config.ts`），并负责产出发布清单、复制原生文件与前端产物。
- 结论：mock 运行时放在 `packages/core/src/mock/`，通过环境变量选择启动模式。这样不需要给 core 增加导出、不需要第二套构建配置，Docker 镜像也不需要第二个产物。

**配置、数据与路径**

- `config/`、`data/`、`logs/` 都相对于进程 cwd 解析（例如 `CONFIG_DIR = 'config'`，见 `packages/common/src/runtime.ts` 与 `packages/onebot/src/config.ts`），没有切换目录的环境变量。隔离办法是让 mock 模式切换 cwd。
- OneBot 默认配置：HTTP 服务 `127.0.0.1:3000`、WebSocket 服务 `127.0.0.1:3001`（Universal），各自生成访问令牌，`reportSelfMessage: false`，`historySync.enabled: false`。首次启动写入 `config/onebot_<uin>.json`。端口可用 `SNOWLUMA_ONEBOT_HTTP_PORT` / `SNOWLUMA_ONEBOT_WS_PORT` 覆盖。
- `isRealUin`（`packages/common/src/uin.ts`）要求 5～10 位纯数字。假 bot 的 QQ 号必须满足，否则启动时配置会被 `cleanupInvalidPerUinConfigs()` 清掉。
- `reportSelfMessage` 是每个网络适配器已有的配置项，控制 bot 自己发出的消息是否以 `message_sent` 事件上报。mock 不需要再造开关。
- `.gitignore` 已忽略根目录的 `/config/`、`/data/`、任意层级的 `**/data/` 与 `logs/`，但**不**忽略嵌套的 `config/`。

**前端**

- API 封装在 `packages/webui/src/lib/api/client.ts`（`createApiClient()`，按命名空间组织，如 `api.debug.invoke`、`api.ui.get`），会话头为 `X-SnowLuma-Token`（`packages/webui/src/lib/api/session-headers.ts`）。
- 路由类型 `AppPath` 在 `packages/webui/src/router/index.tsx`，导航项 `NAV_ITEMS` 与固定项 `PINNED_NAV` 在 `packages/webui/src/components/layout/sidebar.tsx`，布局默认值在 `packages/webui/src/lib/dashboard-layout.ts`，用户可隐藏 / 排序导航项，保存在服务端 `config/ui.json`。
- 可复用组件：`MessageBuilder`（`packages/webui/src/components/debug/message-builder.tsx`，可视化拼装 OneBot 段，输出 `toOneBot()`）、`FaceGrid`、`FileSource`、`JsonTree`、`Picker`、`Avatar`、`LiveActivity`、`ActionTester`（后四者与前者同在 `packages/webui/src/components/debug/` 与 `packages/webui/src/components/ui/`），以及 `@snowluma/ui` 的基础组件。
- 交互规范见 `packages/webui/README.md`（破坏性操作用模态框、耗时操作右下角状态、失败必须在控件中可见、JSON 接口必须返回对象等）。

## 4. 运行形态与目录结构

**启动模式**：`SNOWLUMA_MOCK=1` 时进入 mock 模式。`packages/core/src/index.ts` 的 `main()` 在更新检查之后分流：

- 真实模式：现有逻辑，行为不得有任何变化。
- mock 模式：切换 cwd 到 mock 主目录，然后只创建 `OneBotManager`、mock 会话源、状态总线和 WebUI。不创建 `BridgeManager`、`HookManager`，不加载 QQ 相关原生库。仍会用到的原生能力只有 SQLite（OneBot 消息存储）。

建议把 `main()` 中两种模式共用的尾部（创建 OneBotManager、状态总线、启动 WebUI、优雅关闭）提取成一个函数，由两种模式各自提供会话源与可选的 hook / 通知管理器。这是为了保证真实模式的行为不变，重构时不要顺手改动其他逻辑。

**目录**：

```
packages/core/src/mock/
  index.ts          启动入口：读环境变量、切 cwd、组装 manager 与 WebUI
  world/            世界模型、种子数据、JSON 持久化、身份同步
  bridge/           MockBridgeManager（BridgeSessionSource）、MockBridge（BridgeInterface）、MockApiHub
  events/           由世界模型构造 QQEventVariant 的函数
  routes/           /api/mock/* 路由、SSE、媒体静态服务
  media/            上传文件的存储
  faults.ts         故障注入规则
packages/webui/src/
  components/mock/  聊天页、会话列表、消息渲染、输入框、身份切换、群侧栏、通讯录页、事件页、故障面板
  hooks/use-mock-*.ts
  lib/api/client.ts 增加 mock 命名空间
```

**对 core 的改动清单**（全部是增量，不改既有行为）：

1. `initWebUI` 的 `listener` 增加可选项 `routes?: (app: Hono) => void`，在鉴权中间件之后、所有业务路由之后、静态前端注册之前调用。
2. `main()` 的模式分流与上述提取。
3. `packages/core/package.json` 增加 `dev:mock` 脚本；根 `package.json` 的 `dev:mock` 先运行 `tools/ensure-webui-bundle.mjs`（缺前端产物就构建一次）再转发。
4. `.gitignore` 增加 `mock-home/`。

`@snowluma/onebot`、`@snowluma/protocol`、`@snowluma/bridge` 不需要改动。如果实现中发现必须改它们才能继续，先停下来和用户确认。

## 5. 世界模型

世界模型是 mock 的唯一事实来源，保存在内存中，变更后防抖写入 `<mock 主目录>/data/mock/world.json`。

```ts
interface MockUser {
  uin: number;            // 5～10 位数字
  nickname: string;
  remark: string;         // 仅对好友有意义
  sex: 'male' | 'female' | 'unknown';
  age: number;
  sign: string;
  level: number;
  isFriend: boolean;
}

interface MockMember {
  uin: number;
  role: 'owner' | 'admin' | 'member';
  card: string;           // 空串表示未设置
  title: string;          // 群头衔
  joinTime: number;       // Unix 秒
  shutUpUntil: number;    // 禁言到期时间，Unix 秒；0 表示未禁言
}

interface MockGroup {
  groupId: number;
  name: string;
  ownerUin: number;
  announcement: string;
  description: string;
  allMutedUntil: number;  // 0 表示未全员禁言
  members: Map<number, MockMember>;   // 含 bot
}

interface MockMessage {
  id: string;             // mock 内部主键
  scope: 'group' | 'private' | 'temp';
  groupId?: number;       // group / temp
  peerUin?: number;       // private / temp 的对方
  authorUin: number;      // bot 或虚拟用户
  time: number;           // Unix 秒
  msgSeq: number;
  ntMsgSeq?: number;      // private
  clientSeq?: number;     // private
  msgId: number;          // 随机数，见下
  elements: MessageElement[];
  recalled: boolean;
}

interface MockSystemLine {   // 只用于前端展示的灰色系统行，不发给 bot
  id: string;
  scope: 'group' | 'private';
  groupId?: number;
  peerUin?: number;
  time: number;
  text: string;
}

interface MockRequest {
  flag: string;           // 形如 mock-req-<n>
  type: 'friend' | 'group_add' | 'group_invite';
  fromUin: number;
  groupId?: number;
  comment: string;
  status: 'pending' | 'approved' | 'rejected';
}
```

规则：

- **uid**：统一生成为 `mock_u_<uin>`，保证 uin ↔ uid 双向稳定。
- **序号**：群消息的 `msgSeq` 是每个群一个计数器，所有发送者共用；私聊消息的 `ntMsgSeq` 是每个会话一个计数器，`msgSeq` 与 `clientSeq` 是每个发送者一个计数器。bot 发出的消息用同一套计数器分配，保证会话内顺序一致。
- **msgId / random**：取 `[1, 0xFFFFFFFF]` 的随机数，与真实范围一致，使 bot 侧对负数 `message_id` 的处理能被覆盖到。OneBot 的 `message_id` 由原版 `message-id.ts` 根据 `msgSeq` 计算，mock 不介入。
- **身份同步**：世界模型每次变更后，调用 `IdentityService` 对应的 `remember*` / `update*` / `forget*` 方法。方向只有一个：世界模型 → 身份服务。不要让身份服务成为第二个事实来源。
- **权限**：bot 发起的群管理动作（踢人、禁言、设管理、改群名等）按 bot 在群里的角色校验，权限不足时抛错，让 OneBot 返回失败——这是 bot 错误处理路径的重要测试点。前端以虚拟用户身份触发的操作不做权限校验（测试者即上帝视角），但界面要提供操作者选择，默认群主。
- **系统行**：bot 的每个带副作用动作、以及成员变动，都写一条系统行，例如「{bot} 禁言了 {user} 600 秒」「{user} 加入了群聊」。

**种子数据**（全部可在界面修改，也可通过配置文件替换）：

- bot：默认 QQ 号 `1234567890`，可用 `SNOWLUMA_MOCK_BOT_UIN` 覆盖。建议设为真实的 bot QQ 号，这样 bot 侧现有的配置（管理员、群号等）不需要改。
- 用户 `20001`～`20006`，其中 `20001`、`20002`、`20003` 是 bot 的好友，`20006` 是陌生人。
- 群 `30001`：群主 `20001`，管理员 `20002`，bot 是普通成员。
- 群 `30002`：bot 是群主。

## 6. Mock Bridge 的实现方式

**MockBridgeManager** 实现 `BridgeSessionSource`：保存一个 bot 账号，`subscribeSessions()` 时对已启动的会话立即回调 `started`（真实实现也是后订阅者能收到已有会话；实现时对照 `packages/core/src/bridge/manager.ts` 的语义保持一致）。它对外提供 `closeSession()` / `startSession()`，用于模拟 bot 下线与重新上线。

**MockBridge** 实现 `BridgeInterface`：

- `identity`：`IdentityService.memory(botUin)`，由世界模型同步填充。
- `events`：`new BridgeEventBus()`。
- `activePid`：`null`。`receiveHealthy`：`true`。`getOnlineClients()`：返回一个固定的桌面设备快照。
- `whenRosterWarmupSettled()`：`Promise.resolve({ friendsLoaded: true, groupsLoaded: true })`。
- `sendRawPacket()`：抛 `MockUnsupportedError`。
- `resolveUserUid()`：按 `mock_u_<uin>` 规则返回。
- `nextMessageRandom()` / `nextClientSequence()`：单调计数器。
- `rememberUploadedFile()` / `recallUploadedFile()`：mock 内的文件元数据表。

**MockApiHub**：默认拒绝、显式实现。

每个区域的做法：用 mock 的 `BridgeContext` 构造真实 Api 类的实例，再用 `Object.assign()` 覆盖 mock 支持的方法，最后包一层 `Proxy`——凡是没有被覆盖的方法被调用，一律抛 `MockUnsupportedError('mock 不支持 apis.<area>.<method>')`。这样做的好处：

- 不需要类型断言。`Object.assign` 的覆盖对象会被 TypeScript 按真实方法签名检查。
- 没实现的路径不会悄悄走到真实实现里返回空数据，而是以明确的错误暴露，经 OneBot 变成一次失败的动作调用，前端的活动流里能看到。

抛出的 `MockUnsupportedError` 带稳定的错误码，方便在日志和活动流里筛选「哪些动作 mock 还没实现」，作为后续补齐的依据。

**MVP 实现的 Api 子集**（按区域）：

| 区域 | 方法 | 行为 |
| --- | --- | --- |
| `contacts` | `fetchFriendList` `fetchGroupList` `fetchGroupDetail` `fetchGroupMemberList` `fetchUserProfile` `fetchUserProfileByUid` `fetchGroupRequests` `resolveGroupJoinRequest` | 从世界模型读取 |
| `contacts` | `fetchDownloadRKeys` | 返回固定的假 rkey |
| `message` | `sendGroup` `sendPrivate` `sendGroupTempMessage` | 记录 bot 消息、分配序号、返回回执、推送给前端 |
| `message` | `recallGroup` `recallPrivate` | 标记撤回并 emit 撤回事件 |
| `message` | `markGroupRead` `markPrivateRead` `markAllRead` | 成功的空操作 |
| `friend` | `handleRequest` `delete` `setRemark` | 处理好友申请、删除好友、改备注 |
| `groupAdmin` | `kickMember` `muteMember` `muteAll` `setAdmin` `setCard` `setName` `setSpecialTitle` `leave` `setAddRequest` | 修改世界模型、写系统行、emit 对应事件 |
| `interaction` | `sendPoke` `setReaction` `setEssence` `sendLike` `getEmojiLikes` | emit 对应事件 |
| `profile` | `setInputStatus` `setProfile` `setOnlineStatus` | 记录状态；`setInputStatus` 可选 emit |
| `forward` | `upload` `fetch` | 第二阶段再做；MVP 报未支持 |

其余全部抛 `MockUnsupportedError`。OneBot 自己就能回答的动作（如 `get_login_info`、`get_version_info`、基于本地消息存储的 `get_msg`）不需要 mock 介入。

## 7. 事件目录

前端操作与要 emit 的 `QQEventVariant` 的对应关系。「字段」一栏只列需要填的关键字段，其余按 `events.ts` 的接口定义填齐。

| 用户操作 | 事件 | 关键字段 |
| --- | --- | --- |
| 以虚拟用户身份在群里发消息 | `group_message` | `groupId` `senderUin` `senderNick` `senderCard` `senderRole` `msgSeq` `msgId` `elements` |
| 以好友身份发私聊消息 | `friend_message` | `senderUin` `peerUin`（= bot）`senderNick` `msgSeq` `ntMsgSeq` `clientSeq` `msgId` `elements` |
| 发群临时会话消息 | `temp_message` | `senderUin` `groupId` `msgSeq` `elements` |
| 成员进群 | `group_member_join` | `joinType`: `'approve'` / `'invite'`，`invitorUin` |
| 成员退群 / 被踢 / 群解散 | `group_member_leave` | `leaveType`: `'leave'` / `'kick'` / `'disband'`；被踢的是 bot 时 OneBot 自动转成 `kick_me` |
| 禁言 / 解除禁言 | `group_mute` | `duration`（秒，0 为解除） |
| 设 / 撤管理 | `group_admin` | `set` |
| 修改群名片 | `group_card_change` | `cardOld` `cardNew` |
| 修改群名 | `group_name_change` | `operatorUin` `name` |
| 设置群头衔 | `group_title_change` | `title` |
| 撤回群消息 | `group_recall` | `operatorUin` `authorUin` `msgSeq` |
| 撤回私聊消息 | `friend_recall` | `userUin`（会话对方）`msgSeq` `clientSeq` `recalledBySelf` |
| 戳一戳 | `group_poke` / `friend_poke` | `userUin` `targetUin` `action` `suffix` |
| 表情回应 | `group_msg_emoji_like` | `operatorUin` `operatorUid` `msgSeq` `emojiId` `isAdd` |
| 设为精华 | `group_essence` | `senderUin` `operatorUin` `msgSeq` `random` `set` |
| 对方正在输入 / 录音 | `friend_input_status` | `userUin` `userUid` `eventType`（1 输入，3 录音） |
| 名片点赞 | `friend_profile_like` | `operatorUin` `operatorNick` `times` |
| 好友申请 | `friend_request` | `fromUin` `message` `flag` |
| 邀请 bot 入群 / 加群申请 | `group_invite` | `subType`: `'invite'` / `'add'`，`groupId` `fromUin` `message` `flag` |
| 成为好友（申请被批准后） | `friend_add` | `userUin` |
| bot 被强制下线 | `bot_offline` | `tag` `message` |
| 群文件上传完成 | `group_file_upload` | 第二阶段 |

所有事件都要带 `time` 与 `selfUin`（= bot QQ 号）。

**引用与回复**：前端发送带 `reply` 段的消息时，后端根据目标消息在世界模型中的记录填 `ReplyElement`：`replySeq`、`replyTime`、`replySenderUin`、`replyRandom`。bot 消息的这些字段来自发送回执。

**请求闭环**：bot 调用 `set_friend_add_request` / `set_group_add_request` 批准后，世界模型相应地把对方加为好友或让 bot 入群，并接着 emit `friend_add` / `group_member_join`。拒绝则只把请求标记为已拒绝。

## 8. WebUI 后端路由

全部挂载在 `/api/mock` 下，受现有 WebUI 鉴权保护。JSON 接口一律返回对象；失败返回非 2xx 状态码与 `{ success: false, message }`。

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/mock/status` | mock 模式信息：bot QQ 号与昵称、媒体基地址、世界版本号、各对象数量。非 mock 模式下该路由不存在（404），前端据此判断运行模式 |
| `GET /api/mock/world` | 世界模型完整快照（用户、好友关系、群与成员、待处理请求） |
| `GET /api/mock/world/export` · `POST /api/mock/world/import` | 导出 / 导入 JSON |
| `POST /api/mock/world/reset` | 恢复为种子数据，可带自定义种子 |
| `POST /api/mock/users` · `PATCH` · `DELETE /api/mock/users/:uin` | 用户增改删 |
| `POST /api/mock/users/generate` | 批量生成虚拟用户（`count`、`seed`） |
| `POST` / `DELETE `/api/mock/friends/:uin` | 添加 / 删除好友 |
| `POST /api/mock/groups` · `PATCH` · `DELETE /api/mock/groups/:id` | 建群、改群、解散 |
| `POST` / `PATCH` / `DELETE `/api/mock/groups/:id/members/:uin` | 加成员、改角色 / 名片 / 头衔 / 禁言、退群或踢人 |
| `GET /api/mock/conversations` | 会话列表（含未读数、最后一条消息） |
| `GET /api/mock/conversations/:key/messages` | 分页拉取消息，`before` 游标 + `limit` |
| `POST /api/mock/conversations/:key/messages` | 以 `authorUin` 身份发送；内容为 OneBot 段数组 |
| `POST /api/mock/messages/:id/recall` · `/react` · `/essence` | 针对某条消息的操作 |
| `DELETE /api/mock/conversations/:key/messages` | 清空会话 |
| `POST /api/mock/events/poke` · `/input-status` · `/profile-like` · `/bot-offline` | 不依附于具体消息的事件 |
| `POST /api/mock/requests` | 发起好友申请或群邀请 |
| `POST /api/mock/media` | 上传图片、语音、视频、文件（有大小上限） |
| `GET` / `PUT /api/mock/faults` · `POST /api/mock/faults/:id/trigger` | 故障注入规则的查询、修改、手动触发 |
| `GET /api/mock/stream` | SSE：世界模型的增量变更 |

会话 key 的格式：群 `g_<groupId>`，私聊 `u_<userUin>`，临时会话 `t_<userUin>_<groupId>`。

**SSE 帧**：`hello`（含世界版本号）、`message`（新增消息或系统行）、`message_updated`（撤回、回应变化）、`world`（联系人或群变更，带变更对象类型）、`request`、`fault`、`dropped`（复用 `createFramePusher` 的背压丢弃语义）。帧只带增量；前端收到 `hello` 或发现版本号跳跃时重新拉取快照。

**媒体**：上传的文件存到 `<mock 主目录>/data/mock/media/<id>`，通过 `/mock-media/:id` 提供。该路径在 `/api/` 之外，不受鉴权中间件保护，处理函数里也**不要加鉴权**——因为 bot 需要能直接下载段里的 `url`。注意现有的 `/avatar/:uin` 虽然同样在 `/api/` 之外，但它在自己的处理函数里校验会话 cookie，不能照搬；`/ui-asset/background` 才是不校验的例子。上行图片的 `ImageElement.url` 用基地址 + 路径拼出来，基地址由 `SNOWLUMA_MOCK_MEDIA_BASE` 指定，默认 `http://127.0.0.1:<WebUI 端口>`。

bot 发来的媒体是发送前的元素（`base64://`、`file://`、`http(s)://` 或指纹），mock 需要解析并落盘才能在前端展示；解析失败的要在消息上标注原因，不能显示成成功。

**段转换**：前端提交的是 OneBot 段数组（`MessageBuilder` 的 `toOneBot()` 输出）。后端把它转成 `MessageElement[]`。优先复用 `packages/onebot/src/message-parser.ts` 中的纯解析部分；如果它与上传上下文耦合，就在 mock 里实现一个最小转换器，MVP 覆盖 text、at、face、reply、image、record、video、file。

## 9. 前端页面

新增路由组 `/mock`，只在 mock 模式下出现在导航中。实现方式：`GET /api/mock/status` 返回 200 即为 mock 模式；用一个 `useRuntimeMode()` hook 缓存结果，`NAV_ITEMS` 增加可选的 `modes` 字段，侧栏与路由守卫按它过滤。`/processes` 标记为仅真实模式；mock 模式的默认路由指向 `/mock/chat`。

### 9.1 聊天页 `/mock/chat`（核心）

布局从左到右：会话列表、消息流、右侧信息栏。

**会话列表**：群与私聊混排，按最后一条消息排序，显示未读数；顶部可搜索、可切换「只看群 / 只看私聊」。

**身份切换器**（输入框上方）：选择「以谁的身份发言」。群会话里可以选任意成员，也可以选 bot 自己以外的陌生人（提示其不是成员）；私聊会话固定为对方。显示当前身份在群里的角色，并支持临时覆盖 `sender.role`，用于测试 bot 的角色判断逻辑。提供「@Bot」快捷按钮。

**输入框，两档**：

- 简单模式：纯文本，支持行内 `@昵称`，以及直接粘贴 OneBot 段数组的 JSON 或 CQ 码字符串。
- 高级模式：复用 `MessageBuilder`，可拼装图片、语音、回复、文件、JSON / XML 卡片、合并转发等任意段。

**消息流**：

- bot 的消息与虚拟用户的消息分列两侧，bot 一侧使用统一的强调样式；可切换「只看 bot 消息」，默认高亮 @ 了 bot 的消息。
- 每条消息可展开，查看它对应的 OneBot 段（发给 bot 的：转换后的段；bot 发来的：原始元素）。未知或无法渲染的元素类型显式标注「未支持」并展示原始数据。
- 已撤回的消息显示为撤回态，并标注操作者。
- 系统行居中显示为灰色文本。
- 语音在浏览器里通常无法播放（QQ 使用 silk 编码），显示占位与下载链接。
- 向上滚动分页加载。

**消息右键菜单**：回复、撤回、戳一戳、表情回应、设为精华、复制 `message_id`、复制 CQ 码、复制事件 JSON、查看对应的活动记录。这是最顺手的事件触发入口，大部分 notice 都针对某条消息。

**右侧信息栏**：

- 群：群名、公告、成员列表（角色、禁言状态）。操作：邀请 / 添加成员、退群、踢人、禁言、全员禁言、设 / 撤管理、改名片、改群头衔、改群名、解散群、把 bot 踢出群。
- 私聊：对方资料；操作：正在输入、正在录音、戳一戳、名片点赞、删除好友。
- 底部：当前会话的故障注入快捷开关。

### 9.2 通讯录页 `/mock/contacts`

- bot 账号信息（QQ 号、昵称）。
- 用户、好友、群的增删改；群成员管理。
- 批量生成虚拟用户；导入 / 导出世界模型；恢复种子数据。
- 待处理请求列表。
- 头像由 mock 生成（简单的 identicon 即可），通过 `/mock-avatar/:uin` 提供，仅供 mock 界面使用。如果 bot 自己按 QQ 号拼接 qlogo 头像地址去联网下载，那是 bot 侧的行为，mock 不负责。

### 9.3 事件页 `/mock/events`

- 发起好友申请、邀请 bot 入群、模拟 bot 被强制下线与重新上线。
- 请求处理结果一览（bot 批准 / 拒绝了哪些）。
- 故障注入面板（见下）。
- 边界用例快捷按钮：向当前会话发送超长文本、纯 @、空格消息、昵称含 emoji 的用户发言、内容里含 CQ 码字面量的消息、看起来像 bot 命令的普通消息。

**故障注入**：规则形如「匹配某个 Api 方法（可限定会话范围）→ 抛出指定错误 / 延迟 N 毫秒 / 按概率失败」，另有剩余次数。注入点在 Api 层，即 OneBot 之下，这样错误会走 OneBot 原有的错误处理路径，bot 看到的与真实协议故障一致。预设：「下一次发送失败」「所有发送延迟 2 秒」「30% 概率发送失败」。

### 9.4 复用的现有页面

- `/debug`：`LiveActivity` 已是事件与动作的合并流。增强两点：可按会话过滤；点击一条发送类动作记录时跳转并在聊天页高亮对应消息。
- `/config`：节点配置，照常使用。bot 的连接地址与令牌从这里查看，可在 mock 首页增加一键复制。
- `/logs`、`/settings`：照常使用。

## 10. 配置、隔离与 Docker

| 环境变量 | 含义 | 默认值 |
| --- | --- | --- |
| `SNOWLUMA_MOCK` | 为 `1` 时进入 mock 模式 | 关闭 |
| `SNOWLUMA_MOCK_HOME` | mock 模式的 `config/`、`data/`、`logs/` 所在目录 | `<cwd>/mock-home` |
| `SNOWLUMA_MOCK_BOT_UIN` | 假 bot 的 QQ 号（5～10 位数字） | `1234567890` |
| `SNOWLUMA_MOCK_MEDIA_BASE` | 上行媒体 `url` 的基地址 | `http://127.0.0.1:<WebUI 端口>` |

- 切换 cwd 必须发生在 `loadRuntimeConfig()` 之前，因为它会创建 `config/` 目录。切换后再派生的子线程（消息库迁移 worker）会继承新的 cwd。
- 本地开发：在仓库根目录运行 `pnpm dev:mock`。它先确认前端构建产物存在（`dist/client`，缺失时自动执行一次 `pnpm --filter webui build`，约 15 秒），再启动后端（WebUI 端口 5099，OneBot 端口 3000 / 3001），然后直接打开 `http://127.0.0.1:5099/` 就是完整 WebUI。首次访问与真实模式一样需要完成初始设置与登录。因为 `pnpm --filter` 在 `packages/core` 下执行脚本，默认 mock 主目录是 `packages/core/mock-home`（已忽略），想放别处就设置 `SNOWLUMA_MOCK_HOME`。
- 改前端代码时改用热更新：另开 `pnpm dev:web` 启动 Vite 开发服务（5178，已代理到 5099），访问 5178。只运行 `pnpm dev:mock` 时 5099 提供的是 `dist/client` 里的构建产物，启动日志会打印它的构建时间；更新代码后记得 `pnpm --filter webui build`，否则看到的是旧界面。
- Docker：同一个镜像，设置 `SNOWLUMA_MOCK=1`，发布 5099 / 3000 / 3001，把 `SNOWLUMA_MOCK_HOME` 指向挂载的卷。如果 bot 在另一个容器里，把 `SNOWLUMA_MOCK_MEDIA_BASE` 设成 bot 能访问到的地址。
- mock 模式下保持 `historySync.enabled = false`，否则登录后的历史同步会调用 mock 未实现的接口。

## 11. 测试策略

- **世界模型**：序号分配、撤回标记、权限校验、请求状态流转、持久化往返。`packages/core/tests/mock-world.test.ts`。
- **事件构造**：每种事件的关键字段符合 `events.ts` 的定义；回复元素的引用字段正确。
- **MockApiHub**：已实现方法的行为；未实现方法抛 `MockUnsupportedError`；故障规则生效。
- **路由**：用 Hono 应用做请求级测试，覆盖鉴权、输入校验、SSE 帧、媒体上传限制。
- **端到端**：在测试内启动 mock 运行时，用 `@snowluma/sdk` 通过 WebSocket 连接 OneBot 端口：发送一条虚拟用户消息 → 断言收到 OneBot 消息事件；调用 `send_group_msg` → 断言世界模型里出现 bot 消息；调用 `set_group_ban` → 断言收到 `group_ban` 通知。全程不需要 QQ。
- **前端**：组件测试放在 `packages/webui`，覆盖消息渲染（含未支持类型）、身份切换、两种输入模式、mock 模式下的导航过滤。
- **真实模式不受影响**：`packages/core` 现有测试全部通过；`main()` 的提取不改变真实模式的行为。

验证命令：

```sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test:core
pnpm --filter webui test
pnpm test          # 交付前完整运行
```

`@snowluma/onebot` 不应有改动；如果确实改了，追加 `pnpm --filter @snowluma/onebot test`。

## 12. 里程碑与验收

**M0 — 运行时骨架（无界面）**

`SNOWLUMA_MOCK=1` 能启动；OneBot 的 WS 服务在 3001 监听；用 SDK 连接后 `get_login_info`、`get_friend_list`、`get_group_list`、`get_group_member_list`、`get_group_member_info` 返回种子数据；`get_version_info` 正常；未实现的 Api 方法以明确的错误失败。真实模式 `pnpm dev` 行为不变，`pnpm test:core` 全绿。

**M1 — 最小聊天页**

会话列表、消息流、身份切换、文本与 @ 与图片与回复、右键回复与撤回与戳一戳；bot 的回复实时出现并能展开查看原始段；端到端测试通过。

**M2 — 通讯录页**

用户、好友、群、成员的增删改；批量生成；导入导出；恢复种子。

**M3 — 事件与观测**

好友申请与群邀请闭环；群管理操作及其系统行；bot 下线与重上线；`LiveActivity` 按会话过滤并与聊天页联动。

**M4 — 故障注入与媒体完善**

故障规则与预设；语音、视频、文件的展示；边界用例快捷按钮。

**M5 — 剧本与回放（可选）**

把手动操作录成 JSON 剧本并回放；进一步支持无界面运行，用于回归测试。2026-12-27 决定不做。

## 13. 待确认事项

以下已有默认值，用户不反对就按默认实现：

1. 假 bot 的默认 QQ 号与种子数据里的 ID（第 5 节）。
2. mock 模式沿用 WebUI 的正常登录流程，不做免登录开关。
3. 语音、视频、合并转发在 M1 只保证文本占位与原始数据可查，完整展示放到 M4。
4. 群文件、QQ 空间、闪传等区域不在 mock 的实现范围内，调用时报未支持。

## 14. 实现时需要先核对的点

以下尚未核实，做到对应部分时先读代码确认，再决定做法：

1. `uid` 是否在某处有格式假设（长度、字符集、可 base64 解码等）。目前假定为任意非空字符串。
2. bot 发送的媒体在到达 `apis.message.send*` 时的元素形态：`base64://`、`file://`、`http(s)://` 分别承载在哪些字段，指纹字段如何出现。入口在 `packages/onebot/src/message-parser.ts` 与 `event-converter/element-codecs.ts`。
3. `set_friend_add_request` 与 `set_group_add_request` 的 `flag` 在到达 `friend.handleRequest` / `groupAdmin.setAddRequest` / `contacts.resolveGroupJoinRequest` 之前经过了怎样的解析，mock 生成的 `flag` 需要与之匹配。
4. `get_msg`、`get_group_msg_history`、`get_friend_msg_history` 各自的数据来源：哪些由 OneBot 本地消息库回答，哪些要经过 Bridge。经过 Bridge 的在 MVP 中报未支持。
5. `MockBridgeManager` 的订阅语义：后订阅者是否应立即收到已有会话的 `started`，以 `packages/core/src/bridge/manager.ts` 为准。
6. 主动断开某个 OneBot WS 客户端的注入方式，需要 OneBot 实例或网络适配器暴露的接口。
7. `systemFace` 目录是否需要提供。不调用 `bindSystemFaceCatalog` 时相关动作应报未支持，确认没有其他启动路径依赖它。
8. `MessageElement` 经 JSON 序列化后是否能无损到达前端（是否有 `Uint8Array` 等字段）。
9. 消息元素在 SSE 与 HTTP 响应中的体积上限，超长消息与 base64 媒体需要截断或改为按需拉取。

## 15. 实现记录

### 15.1 落点

| 位置 | 内容 |
| --- | --- |
| `packages/core/src/mock/index.ts` | 模式入口：读环境变量、创建并切换 cwd 到 mock 主目录、组装 `OneBotManager` / 状态总线 / WebUI |
| `packages/core/src/mock/world/` | 世界模型（`world.ts`）、种子、JSON 校验、防抖持久化、身份投影（`identity-sync.ts`）、会话 key |
| `packages/core/src/mock/bridge/` | `MockBridge`（实现 `BridgeInterface`）、`MockBridgeManager`（会话源）、`mock-api-hub.ts` 与各 Api 区域实现 |
| `packages/core/src/mock/events/` | `QQEventVariant` 构造与 OneBot `message_id` 推算 |
| `packages/core/src/mock/segments/to-elements.ts` | 测试者提交的 OneBot 段 / CQ 码 → `MessageElement[]` |
| `packages/core/src/mock/media/store.ts` | 内容寻址的媒体存储；`mock://media/<id>` 引用 |
| `packages/core/src/mock/faults.ts` | 故障注入规则引擎 |
| `packages/core/src/mock/tester-actions.ts` | 测试者（上帝视角）的操作：发言、撤回、回应、禁言、入群退群、发起请求等 |
| `packages/core/src/mock/routes/` | `/api/mock/*`、SSE、`/mock-media/:id`、`/mock-avatar/:uin` |
| `packages/core/src/app-lifecycle.ts` | 两种模式共用的 WebUI 启动与关停阶梯（从 `main()` 提取，真实模式顺序不变） |
| `packages/webui/src/lib/api/mock-element.ts`、`mock-types.ts`、`mock-client.ts` | 元素的开放松散类型、全部 DTO 类型、`ApiClient['mock']` 命名空间（每个端点一条方法，上传走 multipart） |
| `packages/webui/src/hooks/use-mock-data.ts` | SSE 数据 store：快照 + 帧增量；打开的会话里新到的消息自动标记已读；重连后重新拉取故障规则 |
| `packages/webui/src/contexts/RuntimeModeContext.tsx`、`components/layout/sidebar.tsx`、`router/index.tsx` | `useRuntimeMode()`、导航项的 `modes` 字段、`/mock` 路由组、`ModeRestricted` 占位页 |
| `packages/webui/src/components/mock/mock-shell.tsx`、`mock-elements.tsx` | 工作台外壳（bot 身份条、分区 tab 及角标、store 生命周期）、协议元素渲染器 |
| `packages/webui/src/components/mock/chat/` | 聊天页：会话列表、消息流、输入区（简单 / 高级）、会话信息（群 / 私聊）、故障面板 |
| `packages/webui/src/components/mock/contacts/` | 通讯录页：bot 卡片、用户与好友、群卡片、世界数据（导出 / 导入 / 恢复种子）、请求列表 |
| `packages/webui/src/components/mock/events/` | 事件页：发起请求、bot 生命周期、请求处理结果、故障规则、边界用例按钮 |
| `packages/webui/src/components/debug/live-activity.tsx`、`lib/debug-activity-conversation.ts` | 实时活动按会话过滤；发送成功的调用条目可跳到 `/mock/chat?conversation=&highlight=` |
| `packages/core/src/webui/static-frontend.ts` | `resolveStaticRoot`：源码方式运行（`SNOWLUMA_DEV_WEBUI=1`）且没有随包产物时，回退到仓库根的 `dist/client`；两种开发情形各打一行可操作的启动日志 |
| `tools/ensure-webui-bundle.mjs` | 根脚本 `dev:mock` 的第一步：`dist/client` 缺失才构建前端，存在则打印构建时间 |
| `packages/webui/src/contexts/RuntimeModeContext.tsx` | `useRuntimeMode()`：`GET /api/mock/status` 200 即 mock 模式 |

对既有代码的改动只有增量：`initWebUI` 的 `listener.routes`、`main()` 的模式分流与提取、`dev:mock` 脚本、`.gitignore`、Vite 开发代理、导航项的 `modes` 字段。`@snowluma/onebot`、`@snowluma/protocol`、`@snowluma/bridge` 没有改动。

### 15.2 与设计的偏差

1. **`routes` 钩子多传一个 `sseResponse`**。WebUI 的 SSE 必须挂在 `shutdownStreams` 上，否则 `stop()` 会被仍然打开的流卡住，所以钩子签名是 `(app, { sseResponse })`。
2. **后订阅者会立即收到 `started`**。真实 `BridgeManager` 不重放，mock 的会话由测试者显式控制且长寿命，重放让绑定顺序不再重要（`OneBotManager.onSessionStarted` 本身幂等）。
3. **只有群消息需要回声**。核实了 `finalizeSend`：OneBot 对私聊自己合成 `message_sent`（再回推会被去重丢弃），对临时会话的回声会按 bot 自己的 QQ 号建索引，对群发送则依赖 bridge 回推一条 `senderUin === bot` 的 `group_message`。所以 mock 只回声群消息。
4. **bot 发来的媒体读不到就让发送失败**（与真实 QQ 上传失败一致），不落成「已送达但显示不出来」。
5. **未鉴权的 `/mock-media/:id`** 只对图片、音频、视频以内联方式提供，其它类型一律 `attachment`，避免 bot 发来的 HTML/SVG 在 WebUI 同源执行。
6. **故障规则只在内存里**，描述当前测试会话；预设三条（下一次发送失败、所有发送延迟 2 秒、30% 概率发送失败）。
7. **未实现「主动断开某个 OneBot WS 客户端」**：OneBot 实例与网络适配器没有公开接口（第 14 节第 6 点）。需要测试断线时用 `bot_offline` 推送或整会话下线 / 重上线。
8. **合并转发（`node` 段）、音乐卡片、群文件、QQ 空间、闪传** 等调用时报 `MOCK_UNSUPPORTED`。
9. **聊天页是三栏独立滚动的全高布局**，这是 WebUI「不要引入第二滚动区」约定的唯一例外：会话列表、消息流、信息栏天然各自滚动。通讯录页与事件页沿用普通页面流。
10. 「复制事件 JSON」在聊天页里是由消息 DTO 近似合成的 OneBot 事件对象，不是 OneBot 实际发出的那一份（实际那份在 `/debug` 的实时活动里可展开查看）；bot 自己发的消息 `post_type` 合成为 `message_sent`，与真实转换器一致。
11. **聊天页占满视口**：高度按「顶栏 + 页边距 + 工作台头部」计算，不产生页面滚动。≥1024 三栏；768–1024 信息栏改为右侧抽屉；<768 一次只显示一栏（列表 → 消息流 → 会话信息）。
12. **打开的会话里新到的消息自动标记已读**（设计只写了「打开即已读」），其它会话照常累计未读。
13. `at` 段没有文本时（OneBot 段只带 QQ 号）按世界里的群名片 → 昵称 → 备注解析显示。
14. 深链接的 `highlight` 只对已加载页内的消息生效，不会向前翻页去找。
15. 输入框里贴的 JSON 不是合法段数组时以内联错误拒绝，不会当作文本发出；勾选「按原文发送」可以绕过。
16. **故障规则的统计属于会话**：编辑或切换规则不会清零命中次数与最近触发时间；`lastFiredAt` 与其它 mock 时间戳一样是 Unix 秒。
17. 成员「退群」和「踢出」都经过确认框；通讯录的用户表 / 成员表最多显示 200 行，靠搜索收窄。
18. 高级输入区的段构建器限高并自带滚动；「添加段」的菜单会滚动到可见位置。
19. **`pnpm dev:mock` 在 API 端口直接提供构建好的 WebUI**。设计里后端 5099 只给 API、前端走 5178，但 404 提示里推荐的第一种办法（`pnpm --filter webui build`）在源码方式运行时其实不生效——core 只在 `packages/core/src/webui/client` 找产物，而 Vite 输出在仓库根的 `dist/client`。现在源码运行时回退到那里，根脚本在产物缺失时先构建一次；Vite 热更新流程不受影响。发布包里 `client/` 一直存在，这段回退不会被触发。

### 15.3 第 14 节待核对点的答案

1. `uid` 没有格式假设；`mock_u_<uin>` 全链路可用。唯一要避开的是 `'all'`（@全体成员）与空串。
2. bot 发送的媒体到达 Api 层时在元素的 `url` 字段（`base64://`、`data:`、`file://`、本地路径、`http(s)://`），只有指纹时没有任何源。`send_group_msg` 带图片只调用 `apis.message.sendGroup`，哈希与上传都在真实实现内部发生，mock 不会碰到。
3. `set_friend_add_request` 的 `flag` 原样透传到 `friend.handleRequest`；`set_group_add_request` 会解析 flag，规范格式 `slreq:1:<seq>:<groupId>:<eventType>:<filtered>` 会经 `contacts.fetchGroupRequests` 核对后调用 `groupAdmin.setAddRequest`。mock 的好友申请 flag 是 `mock-req-<n>`，群申请用规范格式。
4. `get_msg` 与 `get_group_msg_history` 在 bridge 报错时回退到 OneBot 本地消息库，mock 下可用；`get_friend_msg_history`、`get_forward_msg`、登录历史同步会经过 bridge，报未支持（`historySync.enabled` 保持 `false`）。
5. 真实 `BridgeManager` 不重放 `started`；mock 选择重放（见 15.2 第 2 点）。
6. 没有公开接口，未实现（见 15.2 第 7 点）。
7. 不绑定 `bindSystemFaceCatalog` 不影响启动；相关动作报未支持，发送路径上的 `face` 元素也不会经过它。
8. `MessageElement` 是纯 JSON 值，没有 `Uint8Array`；bot 发来的媒体在进入世界模型前就被换成 `mock://media/<id>` 引用，base64 不会进入持久化或 SSE 帧。
9. 单帧超过约 400 KB 时，SSE 帧里的 `elements` 会被替换成占位并标记 `truncated: true`，页面重新拉取。

### 15.4 实现过程中发现的既有问题（未改动）

- `MessageStore` 与 `MediaStore` 通过两个连接打开同一个 `data/<uin>/messages.db`；全新库的首次打开可能撞上 WAL 切换而报 `SQLITE_BUSY`，与 busy timeout 无关。真实模式下 `OneBotManager` 会在 5 秒后自动重试，端到端测试里做了同样的重试。
- `get_friend_list` 会把账号自己的 dataline 设备（我的电脑 / 我的手机 / 我的 Pad）追加在真实好友之后，这是 OneBot 既有行为，mock 下同样出现。
- `pnpm format:check` 在 HEAD 上本来就不过：`packages/protocol/src/web/qzone-feed-cursor.ts:90` 缺一个空行（上游提交 9bf4b9107）。2026-12-27 按指示用格式化器修复；它通过之后 prettier 又暴露出另外两个 HEAD 既有的漂移（`packages/core/src/bridge/manager.ts`、`packages/protocol/tests/self-invite-dispatch.test.ts`），一并用 `pnpm format` 处理，都是纯格式改动。
- `packages/webui/src/components/interior/segmented-control.tsx` 把 `options` 声明成可变数组，传入 `ReadonlyArray` 常量要先复制一份。
- `SNOWLUMA_ONEBOT_HTTP_PORT` / `SNOWLUMA_ONEBOT_WS_PORT` 只在运行时改监听端口，`config/onebot_<uin>.json` 里记的仍是保存的端口；启动日志已提示这一点。
- `@snowluma/onebot` 的 `tests/stream-storage.test.ts` / `tests/stream-download.test.ts` 有 6 个用例依赖进程 umask：登录 umask 为 `002` 时，`mkdtemp` 建出来的目录带组写位，被 `assertManagedDirectory` 的「其他账号可写」检查拒绝；`umask 022` 下全部通过。按约定没有改 onebot。
- `packages/core/tests/highway/highway-parallel.test.ts` 里「retries only the unconfirmed range after a transport failure」单独跑约 3.3 秒、上限 5 秒，全仓并行跑在负载高的机器上会超时一次；空闲机器上通过。

### 15.5 验证记录（2026-12-27）

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm lint` | 通过 |
| `pnpm format:check` | 通过（HEAD 既有的三处漂移已按指示用 `pnpm format` 修复，见 15.4） |
| `pnpm test:core` | 112 个文件 / 1580 个用例通过，其中 mock 4 个文件 / 72 个用例（world、ApiHub、路由、真实 `OneBotManager` + WS 端到端），静态前端根目录解析 4 个 |
| `pnpm --filter webui test` | 55 个文件 / 449 个用例通过，其中 mock 14 个文件 / 240 个用例 |
| `pnpm --filter @snowluma/mcp test` | 15 个文件 / 503 个用例通过 |
| `pnpm test`（登录 umask 002） | 9 个包通过；`@snowluma/onebot` 因上面 15.4 的 umask 问题失败 6 个用例，pnpm 随之不再调度依赖它的 `@snowluma/mcp` |
| `(umask 022; pnpm test)` | 全部通过：11 个包共 7870 个用例（core 1580、onebot 2242、protocol 1546、mcp 503、webui 449、sdk 391、bridge 314、proton 295、common 273、websocket 258、sqlite 19），工作流策略检查 66 项通过 |

浏览器冒烟（ZCode 内置浏览器 + 真实 mock 进程 + `vite` 开发服务器，dev 密码登录），逐项实测：

- 从仓库根目录运行 `pnpm dev:mock`（验证时用隔离端口 5199 与临时主目录，不影响本机的 `packages/core/mock-home`）：产物已存在时跳过构建并打印构建时间，API 端口直接提供构建好的 WebUI（`/`、`/mock/chat` 回退、静态资源均 200），启动日志说明产物位置，登录后在聊天页发消息正常；构建分支通过 `--force` 验证（与产物缺失时走同一段代码）。
- 登录后落到 `/mock/chat`，侧栏只保留 Mock 入口；重启进程后 `world.json` 里的用户、群、消息原样恢复。
- 聊天页双向：页面里以虚拟用户发私聊 / 群消息（含 `@`、`[CQ:face]`、`[CQ:at,qq=all]`、CQ 字面量），OneBot WS 收到标准 v11 事件；OneBot HTTP 调 `send_group_msg`（引用 + @）、`send_private_msg`、`set_group_kick`，页面实时出现 bot 的引用回复、系统提示和成员数变化。
- 故障注入：页面开关 → bot 的 `send_group_msg` 返回 `[MOCK_FAULT:send-fail-once]`，恰好一次；命中数与最近触发时间实时更新，切换规则后仍保留。
- 三档布局（≥1024 三栏、768–1024 信息栏抽屉、<768 单栏）；深链接 `?conversation=&highlight=` 挂载即加载并闪烁高亮；`/debug?conversation=` 的实时活动过滤与跳转链接。
- 通讯录页：添加用户并设为好友 → OneBot `get_stranger_info` / `get_friend_list` 立即可见；成员退群确认框 → bot 收到 `group_decrease（leave）`；删除群主被后端拒绝时错误留在对话框里。
- 事件页：好友申请全流程（页面发起 → bot 收到 `request` 事件 → `set_friend_add_request` 批准 → 页面显示「由 bot 处理」）；边界用例按钮（超长文本、昵称含 emoji 自动建用户、CQ 字面量）。
- 截图核对过三个页面的布局；聊天页在 720p 视口下不产生页面滚动，发送按钮在视口内。

没有验证到的：真实 QQ 客户端下的行为（mock 模式与它无关）；表单里的逐字输入只经过了冒烟里的几次手工填写，没有组件级测试；窄屏（<768）只验证了面板可见性与按钮存在，没有在真实手机上操作。
