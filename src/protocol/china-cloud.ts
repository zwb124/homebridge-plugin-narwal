import type { NarwalDevice, VacuumState } from '../models';
import type { NarwalTransport } from './transport';

/** Mainland China REST + MQTT adapter scaffold. No API calls are made yet. */
export class ChinaCloudTransport implements NarwalTransport {
  constructor(private readonly phone: string, private readonly password: string) { void this.phone; void this.password; }
  async login(): Promise<void> { throw new Error('China cloud login is not implemented; current app protocol must be verified first.'); }
  async discoverDevices(): Promise<NarwalDevice[]> { throw new Error('Narwal device discovery is not implemented yet.'); }
  async connect(_device: NarwalDevice): Promise<void> { throw new Error('MQTT connection is not implemented yet.'); }
  async getState(_device: NarwalDevice): Promise<VacuumState> { throw new Error('State subscription is not implemented yet.'); }
  async start(_device: NarwalDevice): Promise<void> { throw new Error('Start command is not implemented yet.'); }
  async pause(_device: NarwalDevice): Promise<void> { throw new Error('Pause command is not implemented yet.'); }
  async resume(_device: NarwalDevice): Promise<void> { throw new Error('Resume command is not implemented yet.'); }
  async returnToDock(_device: NarwalDevice): Promise<void> { throw new Error('Return-to-dock command is not implemented yet.'); }
  async disconnect(): Promise<void> {}
}
