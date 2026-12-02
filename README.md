# homebridge-plugin-narwal

通用云鲸扫拖机器人 Homebridge 插件。**新版本只面向 Homebridge 2.5.0+ 的 Matter 接入，不提供旧版 HAP 开关/风扇模拟兼容。**

## Apple Home 原生扫地机器人

Apple Home 从 iOS/iPadOS/tvOS 18.4 起支持通过 Matter 接入扫地机器人。Homebridge 2.5.0+ 也提供 Matter API 和 Robotic Vacuum Cleaner（RVC）设备类型，因此本项目将使用 Matter RVC，而不是把机器人伪装成开关或风扇。

Homebridge 的 Matter 实现目前属于社区实现，尚未取得 CSA Matter 认证；配对时控制器可能显示未认证提示。

## 开发状态

当前是开发中的项目骨架，**尚未实现云鲸真实账号登录、设备发现、MQTT 协议和设备控制**。未经真机验证的设备不会显示为已支持。

第一阶段目标：
1. 中国大陆云鲸账号手机号 + 密码登录
2. 自动发现账号下设备
3. 优先验证云鲸 J4
4. 验证云端 MQTT 5/TLS
5. 读取电量、运行状态和充电状态
6. 接入 Matter RVC 的启动、暂停、继续、回充和清洁模式

后续按型号能力扩展其他云鲸设备和本地通信协议。

## 系统要求

- Homebridge 2.5.0 或更新版本
- Node.js 22 或更新版本（以 Homebridge 2.x 当前运行要求为准）
- Homebridge 中启用 Matter
- Apple Home 端使用支持 Matter RVC 的系统版本（iOS/iPadOS/tvOS 18.4+）

## 安全

- 不要把账号密码、Token、UUID、手机号、设备 ID、序列号或原始 MQTT payload 写入日志。
- Homebridge config.json 可能明文保存账号密码，请保护配置文件和备份。
- 不绕过验证码、人机验证、速率限制或其他账号安全机制。
- 云端协议必须在真实设备上验证后才启用控制命令。

## 开发

```bash
npm install
npm run build
```

本项目使用独立通信适配器和型号能力注册表，避免将 J4 的协议和功能写死在通用核心中。

## License

MIT
