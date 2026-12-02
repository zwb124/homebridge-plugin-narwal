export type VacuumActivity = 'idle' | 'cleaning' | 'paused' | 'returning' | 'docked' | 'error' | 'unknown';
export interface NarwalDevice { id: string; name: string; productId: string; model?: string; firmwareVersion?: string; }
export interface VacuumState { online: boolean; batteryLevel?: number; activity: VacuumActivity; charging?: boolean; }
