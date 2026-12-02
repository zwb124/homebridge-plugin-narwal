# homebridge-plugin-narwal

通用云鲸扫拖机器人 Homebridge 插件。**新版本只面向 Homebridge 2.5.0+ 的 Matter 接入，不提供旧版 HAP 开关/风扇模拟兼容。**

## Apple Home 原生扫地机器人

Apple Home 从 iOS/iPadOS/tvOS 18.4 起支持通过 Matter 接入扫地机器人。Homebridge 2.5.0+ 也提供 Matter API 和 Robotic Vacuum Cleaner（RVC）设备类型，因此本项目将使用 Matter RVC，而不是把机器人伪装成开关或风扇。

Homebridge 的 Matter 实现目前属于社区实现，尚未取得 CSA Matter 认证；配对时控制器可能显示未认证提示。

## 开发状态

当前项目已建立 Matter RVC 接入骨架，并已通过 GitHub Actions 的 TypeScript 构建检查；**尚未实现或验证云鲸真实账号登录、设备发现、MQTT 通信和设备控制，因此目前还不能安装后实际控制机器人。**

第一阶段目标：
1. 中国大陆云鲸账号手机号 + 密码登录
2. 自动发现账号下设备
3. 优先验证中国大陆版 J4
4. 验证云端 MQTT 5/TLS
5. 读取电量、运行状态和充电状态
6. 接入 Matter RVC 的启动、暂停、继续、回充

后续按型号能力扩展其他云鲸设备和本地通信协议。未经真机验证的设备不会显示为已支持。

### J4 协议研究进度

社区参考实现记录了 J4 的大陆云端产品标识及 REST + MQTT 5/TLS 通信方式，但其 HTTP 请求头和登录参数基于旧版云鲸 App 2.6.90。当前测试设备使用 App 2.11.80，因此登录参数、版本标识、Broker 发现和 MQTT 消息行为仍需验证，不能把参考实现视为当前 App 版本的兼容保证。

详见 [协议研究记录](docs/protocol-research.md)。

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
