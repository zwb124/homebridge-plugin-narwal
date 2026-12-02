export const PLUGIN_NAME = 'homebridge-plugin-narwal';
export const PLATFORM_NAME = 'NarwalPlatform';

export interface NarwalConfig {
  name?: string;
  region?: 'cn';
  phone: string;
  password: string;
  areaCode?: string;
  appVersion?: string;
  clientPlatform?: 'ios' | 'android';
  apiBaseUrl?: string;
  refreshIntervalSeconds?: number;
}
