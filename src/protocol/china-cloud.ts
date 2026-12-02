import type { NarwalConfig } from '../settings';
import type { NarwalDevice, VacuumState } from '../models';
import type { NarwalTransport } from './transport';
import { NarwalCloudApi } from './china-cloud-api';
import { NarwalCloudError } from './china-cloud-api';

/**
 * First implementation stage: password login and cloud device discovery.
 * MQTT and command methods remain deliberately disabled until the current
 * app-version protocol has been validated against a real J4.
 */
export class ChinaCloudTransport implements NarwalTransport {
  private readonly cloud: NarwalCloudApi;

  constructor(config: NarwalConfig) {
    this.cloud = new NarwalCloudApi(config);
  }

  async login(): Promise<void> {
    await this.cloud.login();
  }

  async discoverDevices(): Promise<NarwalDevice[]> {
    return this.cloud.devices();
  }

  async discoverBroker(): Promise<void> {
    await this.cloud.discoverBroker();
  }

  async connect(_device: NarwalDevice): Promise<void> {
    throw new NarwalCloudError('MQTT transport is not enabled until broker discovery and J4 status messages are verified.');
  }

  async getState(_device: NarwalDevice): Promise<VacuumState> {
    throw new NarwalCloudError('J4 status decoding is not implemented yet.');
  }

  async start(_device: NarwalDevice): Promise<void> {
    throw new NarwalCloudError('Robot control is disabled until J4 command payloads are verified.');
  }

  async pause(_device: NarwalDevice): Promise<void> {
    throw new NarwalCloudError('Robot control is disabled until J4 command payloads are verified.');
  }

  async resume(_device: NarwalDevice): Promise<void> {
    throw new NarwalCloudError('Robot control is disabled until J4 command payloads are verified.');
  }

  async returnToDock(_device: NarwalDevice): Promise<void> {
    throw new NarwalCloudError('Robot control is disabled until J4 command payloads are verified.');
  }

  async disconnect(): Promise<void> {
    this.cloud.clearSession();
  }
}
