import type { NarwalCleanMode, NarwalDevice, NarwalMapInfo, VacuumState } from '../models';
export interface NarwalTransport {
  login(): Promise<void>;
  discoverDevices(): Promise<NarwalDevice[]>;
  connect(device: NarwalDevice): Promise<void>;
  getState(device: NarwalDevice): Promise<VacuumState>;
  getMapInfo(device: NarwalDevice): Promise<NarwalMapInfo>;
  setSelectedAreas(device: NarwalDevice, areaIds: number[]): void;
  start(device: NarwalDevice, mode?: NarwalCleanMode): Promise<void>;
  locate(device: NarwalDevice): Promise<void>;
  pause(device: NarwalDevice): Promise<void>;
  resume(device: NarwalDevice): Promise<void>;
  stop(device: NarwalDevice): Promise<void>;
  returnToDock(device: NarwalDevice): Promise<void>;
  disconnect(): Promise<void>;
}
