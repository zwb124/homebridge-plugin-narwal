import type { API, DynamicPlatformPlugin, Logging, MatterAccessory, PlatformConfig } from 'homebridge';
import { PLATFORM_NAME, PLUGIN_NAME, type NarwalConfig } from './settings';
import type { NarwalDevice } from './models';
import { ChinaCloudTransport } from './protocol/china-cloud';
import { createMatterVacuum } from './matter-vacuum';

export class NarwalPlatform implements DynamicPlatformPlugin {
  private readonly transport: ChinaCloudTransport;
  private readonly matterAccessories = new Map<string, MatterAccessory>();

  constructor(private readonly log: Logging, private readonly config: PlatformConfig & NarwalConfig, private readonly api: API) {
    this.transport = new ChinaCloudTransport(config.phone, config.password);

    if (!api.isMatterAvailable?.()) {
      this.log.error('This plugin requires Homebridge 2.5.0+ with Matter support.');
      return;
    }
    if (!api.isMatterEnabled?.()) {
      this.log.error('Matter is not enabled for this Homebridge bridge. Enable Matter in Homebridge settings before using this plugin.');
      return;
    }

    api.on('didFinishLaunching', () => { void this.discoverAndRegister(); });
    api.on('shutdown', () => { void this.transport.disconnect(); });
  }

  configureAccessory(): void {
    // This plugin publishes Matter RVC accessories, not legacy HAP accessories.
  }

  configureMatterAccessory(accessory: MatterAccessory): void {
    this.matterAccessories.set(accessory.UUID, accessory);
  }

  private async discoverAndRegister(): Promise<void> {
    try {
      await this.transport.login();
      const devices: NarwalDevice[] = await this.transport.discoverDevices();
      if (!this.api.matter) throw new Error('Matter API is unavailable.');
      const accessories = devices.map(device => createMatterVacuum(this.api, device, this.transport));
      if (accessories.length) {
        await this.api.matter.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, accessories);
        this.log.info(`Registered ${accessories.length} Narwal Matter robotic vacuum(s).`);
      } else {
        this.log.warn('No Narwal devices were found on this account.');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown initialization error';
      this.log.error(`Narwal initialization failed: ${message}`);
    }
  }
}
