import type { API, DynamicPlatformPlugin, Logging, MatterAccessory, PlatformConfig } from 'homebridge';
import { PLUGIN_NAME, PLATFORM_NAME, type NarwalConfig } from './settings';
import type { NarwalDevice } from './models';
import { ChinaCloudTransport } from './protocol/china-cloud';
import { createMatterVacuum, syncMatterVacuumState } from './matter-vacuum';

const DEFAULT_REFRESH_SECONDS = 15;

export class NarwalPlatform implements DynamicPlatformPlugin {
  private readonly transport: ChinaCloudTransport;
  private readonly cachedMatterAccessories = new Map<string, MatterAccessory>();
  private readonly devices = new Map<string, NarwalDevice>();
  private refreshTimer?: NodeJS.Timeout;

  constructor(private readonly log: Logging, private readonly config: PlatformConfig & NarwalConfig, private readonly api: API) {
    this.transport = new ChinaCloudTransport(config, log);

    if (!api.isMatterAvailable?.()) {
      this.log.error('This plugin requires Homebridge 2.5.0+ with Matter support.');
      return;
    }
    if (!api.isMatterEnabled?.() || !api.matter) {
      this.log.error('Matter is not enabled for this Homebridge bridge. Enable Matter in Homebridge settings before using this plugin.');
      return;
    }

    api.on('didFinishLaunching', () => { void this.discoverAccountDevices(); });
    api.on('shutdown', () => {
      if (this.refreshTimer) clearInterval(this.refreshTimer);
      void this.transport.disconnect();
    });
  }

  configureAccessory(): void {
    // This plugin publishes Matter RVC accessories, not legacy HAP accessories.
  }

  configureMatterAccessory(accessory: MatterAccessory): void {
    this.cachedMatterAccessories.set(accessory.UUID, accessory);
  }

  private async discoverAccountDevices(): Promise<void> {
    try {
      await this.transport.login();
      const devices = await this.transport.discoverDevices();
      if (devices.length === 0) {
        this.log.warn('Narwal cloud login succeeded, but no devices were returned for this account.');
        return;
      }

      await this.transport.discoverBroker();
      for (const device of devices) {
        await this.transport.connect(device);
        this.devices.set(device.id, device);
        this.log.info(`Narwal MQTT connected and state subscriptions accepted for ${device.name}.`);
      }

      const accessories = devices.map((device) => createMatterVacuum(this.api, device, this.transport));
      // Matter handlers are functions and are not restored from cache. Register
      // every accessory on every launch, including cached UUIDs.
      await this.api.matter!.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, accessories);
      this.log.info(`Registered ${accessories.length} Narwal Matter RVC accessory(ies).`);

      for (const device of devices) {
        try {
          await syncMatterVacuumState(this.api, device, this.transport);
        } catch {
          this.log.warn(`Initial Matter state sync is not ready for ${device.name}; waiting for the next refresh.`);
        }
      }

      const refreshSeconds = Math.max(5, Math.min(300, this.config.refreshIntervalSeconds ?? DEFAULT_REFRESH_SECONDS));
      this.refreshTimer = setInterval(() => { void this.refreshMatterStates(); }, refreshSeconds * 1000);
      this.log.info(`Narwal Matter state refresh interval: ${refreshSeconds}s.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown initialization error';
      this.log.error(`Narwal cloud initialization failed: ${message}`);
    }
  }

  private async refreshMatterStates(): Promise<void> {
    for (const device of this.devices.values()) {
      try {
        await syncMatterVacuumState(this.api, device, this.transport);
      } catch {
        this.log.warn(`Matter state refresh failed for ${device.name}; the next refresh will retry.`);
      }
    }
  }
}
