export const PLUGIN_NAME = 'homebridge-plugin-narwal';
export const PLATFORM_NAME = 'NarwalPlatform';
export interface NarwalConfig { name?: string; region?: 'cn'; phone: string; password: string; refreshIntervalSeconds?: number; }
