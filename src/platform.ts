import type { API, DynamicPlatformPlugin, Logging, MatterAccessory, PlatformConfig } from 'homebridge';
import { PLATFORM_NAME, type NarwalConfig } from './settings';
import type { NarwalDevice } from './models';
import { ChinaCloudTransport } from './protocol/china-cloud';

export class NarwalPlatform implements DynamicPlatformPlugin {
  private readonly transport: ChinaCloudTransport;
  private readonly matterAccessories = new Map<string, MatterAccessory>();

  constructor(private readonly log: Logging, private readonly config: PlatformConfig & NarwalConfig, private readonly api: API) {
    this.transport = new ChinaCloudTransport(config, log);

    if (!api.isMatterAvailable?.()) {
      this.log.error('This plugin requires Homebridge 2.5.0+ with Matter support.');
      return;
    }
    if (!api.isMatterEnabled?.()) {
      this.log.error('Matter is not enabled for this Homebridge bridge. Enable Matter in Homebridge settings before using this plugin.');
      return;
    }

    api.on('didFinishLaunching', () => { void this.discoverAccountDevices(); });
    api.on('shutdown', () => { void this.transport.disconnect(); });
  }

  configureAccessory(): void {
    // This plugin publishes Matter RVC accessories, not legacy HAP accessories.
  }

  configureMatterAccessory(accessory: MatterAccessory): void {
    this.matterAccessories.set(accessory.UUID, accessory);
  }

  private async discoverAccountDevices(): Promise<void> {
    try {
      await this.transport.login();
      const devices: NarwalDevice[] = await this.transport.discoverDevices();
      if (devices.length === 0) {
        this.log.warn('Narwal cloud login succeeded, but no devices were returned for this account.');
        return;
      }

      // Broker discovery is a read-only cloud request. Do not open MQTT or
      // register Matter until its connection parameters and J4 topics are verified.
      await this.transport.discoverBroker();
      this.log.info('Narwal MQTT broker discovery succeeded. Connecting to the broker and subscribing to read-only J4 state topics...');
      for (const device of devices) {
        await this.transport.connect(device);
        this.log.info(`Narwal MQTT connected and read-only state subscriptions accepted for ${device.name}.`);
      }

      // Do not register a Matter RVC until MQTT state payloads and command handling are verified.
      // This prevents a non-functional robot accessory from appearing in Apple Home.
      this.log.info(`Narwal cloud login succeeded. Found ${devices.length} device(s): ${devices.map(device => device.name).join(', ')}.`);
      this.log.info('Matter RVC registration remains deferred until J4 MQTT state decoding and command handling are validated.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown initialization error';
      this.log.error(`Narwal cloud initialization failed: ${message}`);
    }
  }
}
