/**
 * Narwal mainland-China cloud REST client.
 *
 * The endpoints and response fields are based on community protocol research.
 * App 2.11.80 compatibility is not yet verified against a live account.
 * Never log credentials, tokens, UUIDs, device IDs, serials, or raw responses.
 */
import type { NarwalConfig } from '../settings';
import type { NarwalDevice } from '../models';

const DEFAULT_BASE_URL = 'https://cn-app.narwaltech.com';
const REQUEST_TIMEOUT_MS = 25_000;

interface CloudAccount {
  token: string;
  uuid: string;
}

export class NarwalCloudError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NarwalCloudError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function unwrapResponse(body: unknown): unknown {
  if (!isRecord(body)) throw new NarwalCloudError('Narwal cloud returned an invalid response.');
  const code = textValue(body.code);
  if (code && !/^0+$/.test(code)) {
    if (['401', '403', '130105'].includes(code)) {
      throw new NarwalCloudError('Narwal cloud rejected authentication. Check the account credentials or app verification requirements.');
    }
    throw new NarwalCloudError('Narwal cloud rejected the request. The current app protocol may differ.');
  }
  if (Object.prototype.hasOwnProperty.call(body, 'result')) return body.result;
  if (Object.prototype.hasOwnProperty.call(body, 'data')) return body.data;
  return body;
}

export class NarwalCloudApi {
  private account?: CloudAccount;
  private brokerEndpoint?: string;
  private readonly baseUrl: string;

  constructor(private readonly config: NarwalConfig) {
    this.baseUrl = (config.apiBaseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  }

  private headers(deviceId = '', productId = ''): Record<string, string> {
    const account = this.account;
    return {
      'accept': 'application/json',
      'content-type': 'application/json',
      'APP-VERSION': this.config.appVersion || '2.11.80',
      'app_version': this.config.appVersion || '2.11.80',
      'APP-LANGUAGE': 'zh_CN',
      'language_code': 'zh_CN',
      'country_code': 'CN',
      'isMainland': 'true',
      'app_type': 'normal',
      'platform': this.config.clientPlatform || 'ios',
      'did': deviceId,
      'Aiot-Application-Id': productId,
      'Auth-Token': account?.token || '',
      'UUID': account?.uuid || '',
    };
  }

  private async request(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: this.headers(),
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) {
        throw new NarwalCloudError('Narwal cloud rejected authentication. Check the account credentials or app verification requirements.');
      }
      if (!response.ok) {
        throw new NarwalCloudError(`Narwal cloud request failed (HTTP ${response.status}).`);
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new NarwalCloudError('Narwal cloud returned a non-JSON response.');
      }
      return unwrapResponse(payload);
    } catch (error) {
      if (error instanceof NarwalCloudError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new NarwalCloudError('Narwal cloud request timed out.');
      }
      // Do not propagate fetch errors: some runtimes include full request URLs.
      throw new NarwalCloudError('Unable to reach the Narwal mainland cloud service.');
    } finally {
      clearTimeout(timeout);
    }
  }

  async login(): Promise<void> {
    const phone = this.config.phone.trim();
    if (!phone || !this.config.password) throw new NarwalCloudError('Phone number and password are required.');
    const result = await this.request('POST', '/user-authentication-server/v2/login/loginByPw', {
      area_code: this.config.areaCode || '86',
      mobile: phone,
      password: this.config.password,
      app_version: this.config.appVersion || '2.11.80',
      app_language: 'zh_CN',
      captcha_code: '',
    });
    if (!isRecord(result)) throw new NarwalCloudError('Login response format is not recognized.');
    const token = textValue(result.token);
    const uuid = textValue(result.uuid);
    if (!token || !uuid) {
      throw new NarwalCloudError('Login response did not contain the expected account session. App 2.11.80 may require a different login flow or verification.');
    }
    this.account = { token, uuid };
  }

  async discoverBroker(): Promise<string> {
    if (!this.account) await this.login();
    if (this.brokerEndpoint) return this.brokerEndpoint;
    const endpoint = await this.request(
      'GET',
      '/iot-broker-discover/app/v1/broker/discover?country=CN',
    );
    if (typeof endpoint !== 'string' || !endpoint.trim()) {
      throw new NarwalCloudError('MQTT broker discovery response format is not recognized.');
    }
    // Keep the endpoint in memory only; never include cloud connection details in logs.
    this.brokerEndpoint = endpoint.trim();
    return this.brokerEndpoint;
  }

  async mqttCredentials(): Promise<{ endpoint: string; username: string; password: string }> {
    if (!this.account) await this.login();
    const endpoint = await this.discoverBroker();
    if (!this.account) throw new NarwalCloudError('Narwal cloud session is unavailable.');
    return { endpoint, username: this.account.uuid, password: this.account.token };
  }

  async devices(): Promise<NarwalDevice[]> {
    if (!this.account) await this.login();
    const result = await this.request('GET', '/user-device-platform-server/device-info/getDeviceInfoList');
    if (!isRecord(result) || !Array.isArray(result.deviceInfoList)) {
      throw new NarwalCloudError('Device list response format is not recognized.');
    }
    const seen = new Set<string>();
    const devices: NarwalDevice[] = [];
    for (const item of result.deviceInfoList) {
      if (!isRecord(item)) continue;
      const id = textValue(item.deviceId);
      const productId = textValue(item.productId);
      if (!id || !productId || seen.has(id)) continue;
      seen.add(id);
      devices.push({
        id,
        productId,
        name: textValue(item.robotName) || 'Narwal',
        model: productId,
        firmwareVersion: textValue(item.firmwareVersion) || undefined,
      });
    }
    return devices;
  }

  clearSession(): void {
    this.account = undefined;
    this.brokerEndpoint = undefined;
  }
}
