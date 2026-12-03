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
