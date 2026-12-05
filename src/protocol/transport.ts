import type { NarwalCleanMode, NarwalDevice, VacuumState } from '../models';
export interface NarwalTransport {
  login(): Promise<void>;
  discoverDevices(): Promise<NarwalDevice[]>;
  connect(device: NarwalDevice): Promise<void>;
  getState(device: NarwalDevice): Promise<VacuumState>;
  start(device: NarwalDevice, mode?: NarwalCleanMode): Promise<void>;
  pause(device: NarwalDevice): Promise<void>;
  resume(device: NarwalDevice): Promise<void>;
  stop(device: NarwalDevice): Promise<void>;
  returnToDock(device: NarwalDevice): Promise<void>;
  disconnect(): Promise<void>;
}
