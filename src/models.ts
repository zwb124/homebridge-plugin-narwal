export type VacuumActivity = 'idle' | 'cleaning' | 'paused' | 'returning' | 'docked' | 'error' | 'unknown';
export type NarwalCleanMode = 'vacuum' | 'mop' | 'vacuumAndMop' | 'vacuumThenMop';
export interface NarwalDevice { id: string; name: string; productId: string; model?: string; firmwareVersion?: string; }
export interface NarwalRoom { id: number; name: string; }
export interface NarwalMapInfo {
  mapId?: number;
  mapName?: string;
  rooms: NarwalRoom[];
  noGoRoomIds: number[];
}
export interface VacuumState { online: boolean; batteryLevel?: number; activity: VacuumActivity; charging?: boolean; }
