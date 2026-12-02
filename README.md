# homebridge-plugin-narwal

通用云鲸扫拖机器人 Homebridge 插件。**新版本只面向 Homebridge 2.5.0+ 的 Matter 接入，不提供旧版 HAP 开关/风扇模拟兼容。**

## Apple Home 原生扫地机器人

Apple Home 从 iOS/iPadOS/tvOS 18.4 起支持通过 Matter 接入扫地机器人。Homebridge 2.5.0+ 也提供 Matter API 和 Robotic Vacuum Cleaner（RVC）设备类型，因此本项目将使用 Matter RVC，而不是把机器人伪装成开关或风扇。

Homebridge 的 Matter 实现目前属于社区实现，尚未取得 CSA Matter 认证；配对时控制器可能显示未认证提示。

## 开发状态

当前项目已建立 Matter RVC 接入骨架，并已通过 GitHub Actions 的 TypeScript 构建检查。

### 已实现（实验阶段）
- 中国大陆云端手机号 + 密码登录请求
- 账号设备列表请求及基础设备信息解析
- 可配置 App 版本、iOS/Android 客户端标识和大陆 API 地址
- 凭据、Token、UUID、设备 ID 不写入日志
- 登录和设备发现完成前不注册 Matter RVC

### 尚未实现 / 尚未验证
- Narwal App 2.11.80 的登录请求头和参数兼容性
- MQTT Broker 发现、MQTT 5/TLS 连接及消息订阅
- J4 电量、在线、充电和清扫状态解析
- 启动、暂停、继续、回充命令及其响应
- Matter RVC 真机配对与状态同步

**因此当前版本仍不能安装后控制机器人，也不会把未验证设备暴露到 Apple Home。** 需要先在用户自己的 Homebridge 环境中验证账号登录与设备发现。若云鲸要求验证码或其他验证，插件不会绕过验证机制。

### J4 协议研究

参考：[chliny/ha-narwal](https://github.com/chliny/ha-narwal)。其 Mainland China REST + MQTT 5/TLS 实现基于旧版 App 2.6.90。你的 App 版本为 2.11.80，因此我们不复制旧版版本代码，也不假设旧版请求头完全兼容。

详见 [协议研究记录](docs/protocol-research.md)。

## 系统要求

- Homebridge 2.5.0 或更新版本
- Node.js 22 或更新版本
- Homebridge 中启用 Matter
- Apple Home 端使用支持 Matter RVC 的系统版本（iOS/iPadOS/tvOS 18.4+）

## 安全

- 不要把账号密码、Token、UUID、手机号、设备 ID、序列号或原始 MQTT payload 写入日志。
- Homebridge config.json 可能明文保存账号密码，请保护配置文件和备份。
- 不绕过验证码、人机验证、速率限制或其他账号安全机制。
- 未经真实设备验证，不发送控制命令。

## 开发

```bash
npm install
npm run build
```

本项目使用独立通信适配器和型号能力注册表，避免将单一型号的协议和功能写死在通用核心中。

## License

MIT
