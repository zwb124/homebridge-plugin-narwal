# homebridge-plugin-narwal

云鲸扫拖机器人 Homebridge 插件，使用 Homebridge 2.5.0+ 的 Matter Robotic Vacuum Cleaner（RVC）设备类型接入 Apple Home。**不创建 HAP 开关、风扇或其他模拟配件。**

## 功能

- 中国大陆云端手机号 + 密码登录、设备自动发现
- MQTT 5 + TLS 云端连接
- Matter RVC 设备注册
- Apple Home 清扫启动、暂停、继续、原地停止、召回基站
- 电量、清扫状态、暂停状态、回充和充电状态同步
- 原生 Matter 清洁模式选择：吸尘、拖地、扫拖、先扫后拖（模式在下次启动清洁时应用）
- 原生 Matter Service Area 房间选择：从云鲸地图读取房间 ID 和名称，选择的房间用于下一次清洁；未指定房间时清扫所有可用房间
- Apple Home Matter Identify「播放声音定位」：通过云端 `common/yell` 命令触发机器人播报寻机声音
- 默认清洁模式为「先扫后拖」
- 通过 MQTT 响应确认控制命令；命令拒绝或超时会向 Matter 控制器返回错误，不会直接假装执行成功

目前每个平台实例控制账号设备列表中发现的第一台机器人。多机器人独立连接将在后续版本扩展。

## Apple Home

Apple Home 需使用支持 Matter RVC 的系统版本（iOS/iPadOS/tvOS 18.4+）。Homebridge 需要 2.5.0 或更新版本，并在对应 Bridge 中启用 Matter。

本插件使用 Homebridge 社区 Matter 实现，尚非 CSA 认证产品；配对时控制器可能显示未认证提示。添加成功后，机器人会作为扫地机器人设备显示，而不是开关/风扇。

## 安装配置

在 Homebridge 插件页面安装本项目，初始配置只需要填写以下两项：

- **手机号**：云鲸账号手机号
- **密码**：云鲸账号密码

其他参数（例如状态刷新频率、地区区号、App 版本和云端 API 地址）采用内置默认值，不会出现在初始配置表单中。需要调整时，可在 Homebridge 的 `config.json` 中手动编辑对应平台配置。

最简配置示例：

```json
{
  "platform": "NarwalPlatform",
  "phone": "你的云鲸账号手机号",
  "password": "你的云鲸账号密码",
  "fanLevel": 2,
  "mopHumidity": 2
}
```

可选清扫参数（在 `config.json` 中设置，修改后重启 Homebridge 生效）：

| 配置项 | 可选值 | 含义 | 默认值 |
|---|---|---|---|
| `fanLevel` | 1–5 | 吸力：1 静音、2 标准、3 强力、4 深度、5 超强 | 2（标准） |
| `mopHumidity` | 1–3 | 拖地湿度：1 干燥、2 标准、3 湿润 | 2（标准） |

每次启动清扫时，插件都会把这两个参数写入每个房间的清扫任务；不需要创建额外的 HomeKit/Matter 配件。省略配置项时继续使用标准档位。参数超出范围时会拒绝启动任务，避免发送不合法的清扫参数。

若云鲸账号要求验证码或额外验证，插件不会绕过账号安全机制。

## 操作对应关系

| Apple Home / Matter 操作 | 机器人行为 |
|---|---|
| 启动 / Cleaning | 启动清扫（先扫后拖） |
| 暂停 | 暂停当前任务 |
| 恢复 | 继续当前任务 |
| 停止 / Idle | 原地停止，不自动回基站 |
| 回充 / Go Home | 召回基站 |
| 清洁模式 / Clean Mode | 选择吸尘、拖地、扫拖或先扫后拖；下次启动时生效 |
| 房间 / Service Area | 选择一个或多个地图房间；下次启动时仅清扫所选房间；清空选择则清扫所有可用房间 |
| 播放声音定位 / Identify | 让机器人发出寻机声音（云端 `common/yell` 命令） |

停止和召回基站是两个独立操作，行为不同。房间选择通过 Matter Service Area 标准集群提供；云鲸地图中标记为禁区的房间不会作为可选区域发布。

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
