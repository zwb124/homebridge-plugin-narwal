import type { API, DynamicPlatformPlugin, Logging, MatterAccessory, PlatformConfig } from 'homebridge';
import { PLUGIN_NAME, PLATFORM_NAME, type NarwalConfig } from './settings';
import type { NarwalDevice, NarwalMapInfo } from './models';
import { ChinaCloudTransport } from './protocol/china-cloud';
import { createMatterVacuum, syncMatterVacuumState } from './matter-vacuum';

const DEFAULT_REFRESH_SECONDS = 15;

export class NarwalPlatform implements DynamicPlatformPlugin {
  private readonly transport: ChinaCloudTransport;
  private device?: NarwalDevice;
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

  configureMatterAccessory(_accessory: MatterAccessory): void {
    // Matter accessories are rebuilt and registered on every launch so their
    // command handlers are always restored.
  }

  private async discoverAccountDevices(): Promise<void> {
    try {
      await this.transport.login();
      const devices = await this.transport.discoverDevices();
      if (devices.length === 0) {
        this.log.warn('Narwal cloud login succeeded, but no devices were returned for this account.');
        return;
      }
      if (devices.length > 1) {
        this.log.warn('This release currently controls one Narwal robot per platform instance; only the first discovered robot will be registered.');
      }

      this.device = devices[0];
      await this.transport.discoverBroker();
      await this.transport.connect(this.device);
      this.log.info(`Narwal MQTT connected and state subscriptions accepted for ${this.device.name}.`);

      let mapInfo: NarwalMapInfo | undefined;
      try {
        mapInfo = await this.transport.getMapInfo(this.device);
        if (mapInfo.mapId && mapInfo.rooms.length > 0) {
          const availableRooms = mapInfo.rooms.filter((room) => !mapInfo!.noGoRoomIds.includes(room.id));
          this.log.info(`Loaded Narwal map "${mapInfo.mapName || 'Main map'}" with ${availableRooms.length} selectable room(s).`);
        } else {
          this.log.warn('Narwal map is not ready; Matter room selection will be unavailable until a map is available.');
        }
      } catch {
        this.log.warn('Could not load the Narwal map during startup; registering the vacuum without room selection for now.');
      }

      const accessory = createMatterVacuum(this.api, this.device, this.transport, this.log, mapInfo);
      // Matter handlers are functions and are not restored from cache. Register
      // the accessory on every launch, including when its UUID was cached.
      await this.api.matter!.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.log.info(`Registered Narwal Matter RVC accessory: ${this.device.name}.`);

      try {
        await syncMatterVacuumState(this.api, this.device, this.transport);
      } catch {
        this.log.warn('Initial Matter state sync is not ready; waiting for the next refresh.');
      }

      const refreshSeconds = Math.max(5, Math.min(300, this.config.refreshIntervalSeconds ?? DEFAULT_REFRESH_SECONDS));
      this.refreshTimer = setInterval(() => { void this.refreshMatterState(); }, refreshSeconds * 1000);
      this.log.info(`Narwal Matter state refresh interval: ${refreshSeconds}s.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown initialization error';
      this.log.error(`Narwal cloud initialization failed: ${message}`);
    }
  }

  private async refreshMatterState(): Promise<void> {
    if (!this.device) return;
    try {
      await syncMatterVacuumState(this.api, this.device, this.transport);
    } catch {
      this.log.warn('Matter state refresh failed; the next refresh will retry.');
    }
  }
}
