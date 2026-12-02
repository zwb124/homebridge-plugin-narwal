# J4 中国大陆云端协议研究记录

本文记录实现依据与尚未验证的边界，避免将社区逆向结果误认为云鲸官方 API 保证。

## 已知设备信息

- 首个测试型号：中国大陆版 Narwal J4
- 用户报告的 App 版本：2.11.80
- 用户报告的固件版本：`v01.09.01.00`
- 用户此前测试：机器人 TCP 9002 端口拒绝连接；Homebridge 与机器人处于同一局域网

J4 的 9002 端口不可用，因此当前不能把其他型号的本地 WebSocket 协议直接套用到 J4。

## 社区参考实现

研究参考：[chliny/ha-narwal](https://github.com/chliny/ha-narwal)。

该项目的 `cloud_api.py` 明确说明其 HTTP 请求头和请求体基于云鲸 Android App 2.6.90（version code 2137）。其实现记录了以下大陆区接口：

| 用途 | 参考路径 |
|---|---|
| 手机号密码登录 | `POST /user-authentication-server/v2/login/loginByPw` |
| 账号设备列表 | `GET /user-device-platform-server/device-info/getDeviceInfoList` |
| MQTT Broker 发现 | `GET /iot-broker-discover/app/v1/broker/discover` |

参考实现使用 `https://cn-app.narwaltech.com` 作为大陆 API 主机，并使用 MQTT 5 + TLS，默认端口 8883。MQTT 连接用户名为账号 UUID，密码为登录 Token。设备主题前缀由产品标识和设备 ID 组成，消息体采用带有协议头的 Protobuf 数据。

参考项目中的 J4 产品标识为 `EHf6cRNRGT`。实际设备列表返回的 `productId` 应优先作为设备标识依据，不应仅凭型号名称硬编码。

## 与当前设备的版本差异

用户当前 App 为 2.11.80，明显高于参考项目记录的 2.6.90。登录接口路径可能相同，但以下内容尚未在 2.11.80 上验证：

- HTTP 请求头中的 App 版本、版本代码及终端字段
- 登录请求体字段及登录响应结构
- 设备列表返回字段
- Broker 发现请求参数与响应格式
- MQTT 5 连接属性、鉴权行为、主题及 Protobuf 消息格式
- J4 的启动、暂停、继续、回充命令及其状态广播

因此，当前代码不会复制旧版 App 的版本代码，也不会在协议未验证前发送真实控制命令。不得通过伪造版本信息、绕过验证码或绕过账号风控来解决登录问题。

## 实施顺序

1. 先验证当前 App 版本下的手机号密码登录与设备发现。
2. 验证 Broker 发现及 MQTT TLS 连接。
3. 订阅只读状态，确认设备 ID、产品 ID、在线状态、电量和工作状态的解析。
4. 用可控且可确认的方式验证各控制命令及响应。
5. 将确认过的能力映射到 Matter RVC；未确认的清洁模式、房间选择、耗材和基站能力不对外暴露。

## 日志与凭据

任何调试日志都必须遮蔽手机号、密码、Token、UUID、设备 ID、序列号和完整 MQTT payload。抓包或录制文件可能包含家庭地图、机器人位置和账号标识，不能提交到公开仓库。
