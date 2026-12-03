# J4 中国大陆云端协议研究记录

## 测试设备

- 型号：中国大陆版 Narwal J4
- App 版本：2.11.80
- 固件：`v01.09.01.00`
- 用户此前测试：本地 TCP 9002 端口拒绝连接；Homebridge 与机器人处于同一局域网

因此暂不采用其他型号的本地 WebSocket 协议。

## 社区参考

研究参考：[chliny/ha-narwal](https://github.com/chliny/ha-narwal)。

该项目的 `cloud_api.py` 明确注明其请求头和请求体来自 Narwal Android App 2.6.90（version code 2137）。参考接口：

| 用途 | 方法和路径 |
|---|---|
| 手机号密码登录 | `POST /user-authentication-server/v2/login/loginByPw` |
| 账号设备列表 | `GET /user-device-platform-server/device-info/getDeviceInfoList` |
| MQTT Broker 发现 | `GET /iot-broker-discover/app/v1/broker/discover` |

参考主机为 `https://cn-app.narwaltech.com`。参考实现使用 MQTT 5 + TLS，通常连接 8883，账号 UUID 作为 MQTT 用户名、登录 Token 作为密码。设备主题和数据采用 Protobuf 编码。

参考项目记录的 J4 产品标识为 `EHf6cRNRGT`。正式实现应优先采用设备列表实时返回的 productId，不应仅凭型号名硬编码。

## 当前实现边界

本仓库目前只实现了实验性的 REST 登录和设备发现请求。请求路径、主要响应字段参考上述项目，但 App 2.11.80 尚未在真实账号上验证。

为避免伪造旧版客户端身份：
- 不硬编码旧版 version_code 2137。
- App 版本和客户端平台作为配置项；默认值仅用于用户当前测试环境。
- 登录只发送当前实现已知的基本字段；如果服务端要求额外的终端字段、版本代码或验证步骤，应根据真实错误和当前 App 行为再调整。
- 不尝试绕过验证码、人机验证、风控或速率限制。

## 下一步

1. 在用户自己的 Homebridge 环境验证登录及设备列表。
2. 若登录失败，只收集已脱敏的错误类别、HTTP 状态和字段结构；不得要求用户贴密码、Token、UUID、手机号或完整响应。
3. 登录、设备发现和 Broker 发现已在用户真实 J4（App 2.11.80）上验证。
4. 已加入 MQTT 5/TLS 连接及只读状态主题订阅代码；GitHub Actions TypeScript 构建通过，但尚未在用户的 J4 上验证连接和消息到达。
5. MQTT 5/TLS 连接、只读订阅和首条真实消息已在用户 J4 上验证；首条消息来自 `status/working_status`。
6. 已增加安全 Payload 结构诊断：按 Topic 只输出首条消息的格式分类、字节长度及 Protobuf 候选字段号/线类型；每累计 50 条消息输出一次计数摘要。不会输出原始 Payload、字段值、字符串或家庭地图内容。
7. 当前结构指纹只用于判断编码形态和字段布局，不等于完成 Protobuf 解码，也不能单凭字段号确定语义。需结合多个真实消息样本和可靠的 J4 schema / App 协议定义再实现解码。
8. 控制命令仍禁用；状态与控制验证完成后，才注册 Matter RVC。
6. 状态与控制验证完成后，才注册 Matter RVC。

## 安全

任何调试日志都必须遮蔽手机号、密码、Token、UUID、设备 ID、序列号和原始 MQTT payload。抓包可能包含家庭地图、设备位置和账号标识，不应提交到公开仓库。


## 2026-12-03：J4 首批 Payload 结构样本

用户在 J4（App 2.11.80、固件 v01.09.01.00）上确认收到以下首批消息：

- `status/robot_base_status`：98 bytes；字段结构包含 `1:2, 2:5, 3:2, 5:0, 7:0, 8:0, 11:0, 12:0, 13:2, 14:0, 15:0, 16:0, 18:0, 20:0, 22:0, 25:2, 26:0, 28:0, 29:0, 30:0`。
- `status/working_status`：7 bytes；仅观察到字段 `8:0` 和 `9:0`。
- `status/download_status`：2 bytes；观察到字段 `1:0`。
- `upgrade/upgrade_status`：14 bytes；被安全分类器判定为 UTF-8 文本。

其中 `protobuf-like` 只是结构判定，不代表字段语义已经确认。特别是社区参考实现对 `working_status` 使用的字段布局与本次 J4 样本（字段 8、9）不一致，不能直接套用其字段映射。后续必须基于当前 J4 固件的消息变化和独立协议证据建立映射。

新增差异诊断：对同一 Topic 的相邻 MQTT 消息仅在内存中比较顶层 Protobuf 字段的编码片段，日志只输出发生变化的字段编号；不输出值、哈希、字符串或原始字节。每个 Topic 仅保留最近一条消息用于比较，断开重连时清空。

## 2026-12-03：J4 状态候选字段诊断增强

用户确认的真机操作顺序为：启动清扫 → 暂停清扫 → 恢复清扫 → 停止清扫（机器人原地停止，不返回基站）→ 返回基站。该顺序用于对照 MQTT 字段变化，但日志时间与动作的精确边界仍需下一轮复测确认。

新增诊断能力：

- 对 `robot_base_status` 顶层 field 3 的 length-delimited 内容尝试递归一层解析，只输出子字段号、wire type 和出现次数。
- 相邻消息比较 `robot_base_status` field 3 内部子字段，只输出发生变化的子字段号。
- 对少量候选字段输出有范围限制的数值，便于将状态变化与实际操作对应：
  - `working_status` 的顶层 field 8、9：仅接受 wire type 0，最大值 1,000,000。
  - `robot_base_status` 的顶层 field 2：仅接受 wire type 5，并且只有解读为 0–100 的有限 float32 才输出。
  - `robot_base_status` 的顶层 field 11：仅接受 wire type 0，最大值 16。
  - `robot_base_status` field 3 内部子字段 1、2：仅接受 wire type 0，最大值 65,535。
- 只在候选数值快照发生变化时输出；日志明确标注候选映射尚未确认。

这些字段编号和数值目前都是 J4 实测诊断候选，不代表已确认的业务语义。尤其不能仅凭 field 2 的数值范围就断言它一定是电量，也不能仅凭 field 11 就断言它一定是基站接触状态。后续必须结合多轮已知动作、App 状态和可靠 schema 交叉验证。

安全边界：不输出字符串、任意字段值、原始 payload、哈希、地图或轨迹数据；仍不发送 MQTT 控制命令，不注册 Matter RVC。

## 2026-12-03：第二轮 J4 实测日志分析

第二轮日志在 05:06:41 开始记录完整新诊断。观察到：

- `robot_base_status` field 3 的嵌套结构初始包含子字段 1、3；后续变化还涉及子字段 2、4、10。
- 嵌套子字段 1 的候选 varint 数值依次观察到 1、2、10、1；子字段 2 曾观察到 1。它们只代表候选数值，不代表已知状态码。
- `robot_base_status` 顶层 field 11 候选 varint 观察到 2 → 1 → 2。
- 顶层 field 2 按 float32 解释为 100.00，整个日志片段未观察到变化；其电量语义仍未验证。
- `working_status` 的实测结构与此前候选 8、9 不符：首次样本为字段 3，随后字段 2、3、5、6 发生变化。因此下一轮将仅对这些实测出现的 varint 字段输出有界候选数值。
- `clean_report` 在 05:07:16 收到，payload 约 5 KB；只确认结构，不解码内容。

基于上述实测，诊断白名单更新为：
- `working_status`：顶层字段 2、3、5、6，wire type 0，最大值 1,000,000。
- `robot_base_status` field 3：子字段 1、2、3、4、10，wire type 0，最大值 65,535。
- 原有 `robot_base_status` field 2 float32（仅 0–100）与 field 11 varint（仅 0–16）候选观察保持不变。

日志没有把五个用户动作逐一标注为时间戳，因此不能仅凭当前片段将某个数值变化确定归因于“启动、暂停、恢复、停止或返航”。下一轮应在每个动作前后留出稳定间隔，并记录动作的分钟/秒时间，以完成相关性验证。所有字段仍标注为候选；不据此启用控制或注册 Matter RVC。



## 2026-12-03：与官方 App Schema 交叉核对及移植

新增参考：[nadavbau/narwal-integration](https://github.com/nadavbau/narwal-integration)。该项目的协议说明称，其 Protobuf 字段来自官方 Narwal Android App 2.11.90 的消息定义，真实设备验证对象为 Freo X Ultra、固件 v01.09.01.00。项目声明采用 MIT License；本仓库已在 `THIRD_PARTY_NOTICES.md` 保留来源和许可声明。

**重要限制：** 参考项目并非在用户的 J4 上完成控制验证。虽然其产品密钥/产品组与 J4 有关联，不能将其所有行为无条件视为 J4 已验证。以下映射先与用户 J4 日志交叉比对，再安排独立真机控制测试。

### 与 J4 日志吻合的状态字段

| J4 日志中的字段 | App Schema 定义 | 交叉核对 |
|---|---|---|
| `robot_base_status` field 2，wire 5 | `batteryPercentage` float32 | 日志值按 float32 解读为 100.00；等待电量变化时再确认 |
| `robot_base_status` field 3 子字段 1 | `robotTaskStatus.task` | J4 观察到 1 → 2 → 10 → 1，分别对应 IDLE → SWEEP → RECALL → IDLE，与动作顺序吻合 |
| `robot_base_status` field 3 子字段 2 | `robotTaskStatus.pauseStatus` bool | J4 日志出现 1，与暂停标志吻合 |
| `robot_base_status` field 11 | `stationContactType` enum | J4 观察到 2 → 1 → 2；Schema 定义 1=NOT_CONTACTED、2=CONTACTED、3=CHARGING，与离站/返站变化吻合 |
| `working_status` field 2 | `coveredArea` float | 对应清扫面积候选 |
| `working_status` field 3/4/6 | `timeConsuming` / `remainedTime` / `cleaningZoneId` | 与 J4 第二轮出现并变化的字段号一致 |

因此，先前日志中 `field3.child1` 和 `field3.child2` 的“未知候选”判断已被上游 App Schema 显著加强；尤其任务类型变化与用户五步操作序列吻合。字段 11 的语义也得到独立 Schema 支持。

### 已移植到 TypeScript 的协议部分

- Narwal frame：`0x01 + varint(length) + {1: uuid, 2: uuid} + protobuf body`。
- Protobuf wire 编解码、MQTT 5 `ResponseTopic` / `CorrelationData` 请求响应关联。
- 显式订阅状态主题和控制命令响应主题；请求按 QoS 0 发布。
- 状态解码：电量、任务类型、暂停标志、基站接触状态、地图 ID。
- 控制命令主题：`task/pause`、`task/resume`、`task/force_end`、`supply/recall`。
- 启动清扫：先读取地图和房间列表，再构造 `clean/start_clean` 请求；跳过 Schema 标记的整房禁区，不猜测地图 ID 或房间 ID。
- Matter 的 Idle/停止动作对应 `task/force_end`（原地停止）；GoHome 对应 `supply/recall`（返回基站）。

当前代码已经具备这些协议实现，但**尚未对用户 J4 发送任何控制命令**。Matter RVC 注册继续保持关闭，直到先完成状态样本验证、唤醒流程检查及用户授权的逐项控制测试。当前启动清扫默认构造为扫拖同步模式、普通吸力和普通湿度；真机试验前必须明确告知这一默认行为。

### 下一轮验证计划

1. 先在 J4 上确认新状态解码日志是否显示任务类型 1/2/10、暂停布尔值和基站接触枚举。
2. 实现并验证官方 App 的休眠唤醒序列（`notify_app_event` 后请求式 `active_robot_publish`）；机器人休眠时不得直接假设命令已执行。
3. 经用户确认后，逐项验证暂停、恢复、原地停止、回基站；最后单独测试启动清扫。
4. 任一响应超时或返回失败码，都不得在 HomeKit 中乐观更新状态。
5. 验证全部通过后再注册 Matter RVC；不发布 npm 版本，直到用户明确同意。


### 默认清扫模式调整：先扫后拖

2026-12-03 根据上游 `nadavbau/narwal-integration` 的 App Schema 重新核对枚举后，默认任务已由扫拖同步改为先扫后拖。此处以 Schema 数值为准：

- `CleanParam.mode = 4`：`CLEAN_MODE_SWEEP_THEN_MOP`（先扫后拖）。
- `CleanTask.taskType = 3`：`TASK_TYPE_GENERAL_SWEEP_THEN_MOP`。
- `CleanParam.sweepTime` 是字段 5，设为 1 次。
- `CleanParam.mopTime` 是字段 6，设为 1 次。
- 不再发送字段 7 `sweepMopSyncTime`。
- 普通吸力 `fanLevel=2`、普通拖布湿度 `mopHumidity=2` 保持不变。

注意：`CleanMode` 与 `TaskType` 是两套不同枚举；不能把枚举数值互相套用。上游 Schema 对应关系为 `CleanMode.VACUUM_THEN_MOP=4`，`TaskType.TASK_TYPE_GENERAL_SWEEP_THEN_MOP=3`。J4 实机尚未执行该命令，必须在后续授权测试中确认实际执行顺序。
