# homebridge-plugin-narwal

云鲸扫拖机器人 Homebridge 插件，使用 Homebridge 2.5.0+ 的 Matter Robotic Vacuum Cleaner（RVC）设备类型接入 Apple Home。**不创建 HAP 开关、风扇或其他模拟配件。**

## 功能

- 中国大陆云端手机号 + 密码登录、设备自动发现
- MQTT 5 + TLS 云端连接
- Matter RVC 设备注册
- Apple Home 清扫启动、暂停、继续、原地停止、召回基站
- 电量、清扫状态、暂停状态、回充和充电状态同步
- 默认清扫模式为原生「先扫后拖」
- 通过 MQTT 响应确认控制命令；命令拒绝或超时会向 Matter 控制器返回错误，不会伪报成功

目前每个平台实例控制账号设备列表中发现的第一台机器人。多机器人独立连接将在后续版本扩展。

## Apple Home

Apple Home 需使用支持 Matter RVC 的系统版本（iOS/iPadOS/tvOS 18.4+）。Homebridge 需要 2.5.0 或更新版本，并在对应 Bridge 中启用 Matter。

本插件使用 Homebridge 社区 Matter 实现，尚非 CSA 认证产品；配对时控制器可能显示未认证提示。添加成功后，机器人会作为扫地机器人设备显示，而不是开关/风扇。

## 安装配置

在 Homebridge 插件页面安装本项目，并添加平台配置：

- `phone`：云鲸账号手机号
- `password`：云鲸账号密码
- `areaCode`：手机号国家/地区区号（如有需要）
- `refreshIntervalSeconds`：状态同步间隔，默认 15 秒，允许 5–300 秒

配置示例：

```json
{
  "platform": "NarwalPlatform",
  "phone": "你的云鲸账号手机号",
  "password": "你的云鲸账号密码",
  "refreshIntervalSeconds": 15
}
```

若云鲸账号要求验证码或额外验证，插件不会绕过账号安全机制。

## 操作对应关系

| Apple Home / Matter 操作 | 机器人行为 |
|---|---|
| 启动 / Cleaning | 启动清扫（先扫后拖） |
| 暂停 | 暂停当前任务 |
| 恢复 | 继续当前任务 |
| 停止 / Idle | 原地停止，不自动回基站 |
| 回充 / Go Home | 召回基站 |

停止和召回基站是两个独立操作，行为不同。

## 安全与隐私

- 不在日志中输出账号密码、Token、UUID、手机号、设备 ID、序列号或原始 MQTT payload。
- Homebridge 的配置文件可能明文保存账号密码，请保护配置文件和备份。
- 插件不会绕过验证码、人机验证、速率限制或其他账号安全机制。

## 开发

```bash
npm install
npm run build
```

协议结构参考 [chliny/ha-narwal](https://github.com/chliny/ha-narwal) 与 [nadavbau/narwal-integration](https://github.com/nadavbau/narwal-integration)。后者采用 MIT License，第三方许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## License

MIT
