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
  /** Suction level: 1=quiet, 2=normal, 3=strong, 4=deep, 5=super. */
  fanLevel?: number;
  /** Mop humidity: 1=dry, 2=normal, 3=wet. */
  mopHumidity?: number;
}
