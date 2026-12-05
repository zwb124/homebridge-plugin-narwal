import { randomUUID } from 'node:crypto';
import { connectAsync, type MqttClient } from 'mqtt';
import type { NarwalConfig } from '../settings';
import type { NarwalCleanMode, NarwalDevice, NarwalMapInfo, VacuumState } from '../models';
import type { NarwalTransport } from './transport';
import { NarwalCloudApi, NarwalCloudError } from './china-cloud-api';
import {
  buildCorrelationData, buildNarwalFrame, decodeFields, decodeMapInfo,
  decodeRobotBaseStatus, encodeIntField, encodeMessageField, stripNarwalFrame,
} from './narwal-proto';

const PUSH_TOPICS = [
  'status/robot_base_status',
  'status/working_status',
  'map/display_map',
  'status/upgrade_status',
] as const;
const COMMAND_TOPICS = [
  'common/yell',
  'common/active_robot_publish',
  'common/notify_app_event',
  'status/get_device_base_status',
  'map/get_map',
  'clean/start_clean',
  'task/pause',
  'task/resume',
  'task/force_end',
  'supply/recall',
] as const;
const RESPONSE_TIMEOUT_MS = 12_000;

interface PendingReply {
  resolve: (payload: Buffer) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

interface J4Status {
  batteryLevel?: number;
  taskType?: number;
  paused?: boolean;
  idleStatus?: number;
  taskSubStatus?: number;
  stationContactType?: number;
  mapId?: number;
}

function isAtDock(status: J4Status): boolean {
  return status.stationContactType === 2 || status.stationContactType === 3
    || (status.taskType === 1 && (status.idleStatus === 1 || status.idleStatus === 6));
}

function activityOf(status: J4Status): VacuumState['activity'] {
  if (status.paused || status.taskType === 28) return 'paused';
  if (status.taskType === 10 || status.taskType === 8) return 'returning';
  if ([2, 3, 4, 5, 6, 7, 9, 13, 16, 17, 21, 22, 23, 24].includes(status.taskType ?? -1)) return 'cleaning';
  if ([14, 19, 20, 25, 26].includes(status.taskType ?? -1)) return 'docked';
  if (status.taskType === 1) {
    return status.stationContactType === 2 || status.stationContactType === 3
      || status.idleStatus === 1 || status.idleStatus === 6 ? 'docked' : 'idle';
  }
  return 'unknown';
}

/**
 * Mainland-China Narwal cloud transport.
 *
 * MQTT framing, response correlation, state field definitions and command
 * topics are adapted from nadavbau/narwal-integration (MIT). That project
 * validates its schema against a Freo X Ultra, not this user's J4. The J4
 * task/status fields correlate with the user's captured logs, but controls
 * remain an opt-in test and are not sent during connect or state polling.
 */
export class ChinaCloudTransport implements NarwalTransport {
  private readonly cloud: NarwalCloudApi;
  private client?: MqttClient;
  private connectedDevice?: NarwalDevice;
  private readonly pending = new Map<string, PendingReply>();
  private latestStatus: J4Status = {};
  private lastLoggedStatus?: string;
  private latestWorkingStatus: Record<number, number> = {};
  private mapInfo?: NarwalMapInfo;
  private selectedRoomIds?: number[];

  constructor(private readonly config: NarwalConfig, private readonly log?: { info(message: string): void; warn(message: string): void; debug(message: string): void }) {
    this.cloud = new NarwalCloudApi(config);
  }

  async login(): Promise<void> { await this.cloud.login(); }
  async discoverDevices(): Promise<NarwalDevice[]> { return this.cloud.devices(); }
  async discoverBroker(): Promise<void> { await this.cloud.discoverBroker(); }

  async connect(device: NarwalDevice): Promise<void> {
    if (this.client) await this.disconnect();
    const credentials = await this.cloud.mqttCredentials();
    let endpoint: URL;
    try {
      endpoint = new URL(credentials.endpoint.includes('://') ? credentials.endpoint : `mqtts://${credentials.endpoint}`);
    } catch {
      throw new NarwalCloudError('Narwal returned an invalid MQTT broker endpoint.');
    }
    if (endpoint.protocol !== 'mqtts:' || !endpoint.hostname || endpoint.username || endpoint.password) {
      throw new NarwalCloudError('Narwal MQTT broker must provide a valid TLS endpoint.');
    }
    if (!endpoint.port) endpoint.port = '8883';

    const client = await connectAsync(endpoint.toString(), {
      protocolVersion: 5,
      clientId: `app_${credentials.username}_${randomUUID()}`,
      clean: true,
      keepalive: 30,
      connectTimeout: 20_000,
      reconnectPeriod: 0,
      username: credentials.username,
      password: credentials.password,
      properties: { receiveMaximum: 128, maximumPacketSize: 1_048_576 },
    });
    this.client = client;
    this.connectedDevice = device;
    this.latestStatus = {};
    this.lastLoggedStatus = undefined;
    this.latestWorkingStatus = {};
    this.mapInfo = undefined;
    this.selectedRoomIds = undefined;

    const prefix = `/${device.productId}/${device.id}/`;
    client.on('error', () => this.log?.warn('Narwal MQTT connection error; broker details suppressed.'));
    client.on('message', (topic, payload, packet) => {
      if (topic.endsWith('/response')) {
        const correlation = packet.properties?.correlationData;
        if (!correlation) return;
        const key = Buffer.from(correlation).toString('hex');
        const pending = this.pending.get(key);
        if (!pending) return;
        clearTimeout(pending.timeout);
        this.pending.delete(key);
        pending.resolve(Buffer.from(payload));
        return;
      }

      const shortTopic = topic.startsWith(prefix) ? topic.slice(prefix.length) : '';
      try {
        if (shortTopic === 'status/robot_base_status') {
          this.latestStatus = decodeRobotBaseStatus(payload);
          const statusSnapshot = JSON.stringify(this.latestStatus);
          this.log?.debug(`Narwal J4 detailed state: ${statusSnapshot}`);
          if (statusSnapshot !== this.lastLoggedStatus) {
            this.lastLoggedStatus = statusSnapshot;
            this.log?.info(`Narwal J4 status changed: activity=${activityOf(this.latestStatus)}, battery=${this.latestStatus.batteryLevel ?? 'unknown'}%.`);
          }
        } else if (shortTopic === 'status/working_status') {
          const fields = decodeFields(stripNarwalFrame(payload));
          const workingValues: Record<number, number> = {};
          const coveredArea = fields.find((field) => field.number === 2 && field.wire === 5 && Buffer.isBuffer(field.value));
          if (coveredArea && Buffer.isBuffer(coveredArea.value)) workingValues[2] = coveredArea.value.readFloatLE(0);
          for (const field of fields) {
            if (field.wire === 0 && [3, 4, 6].includes(field.number)) workingValues[field.number] = Number(field.value);
          }
          this.latestWorkingStatus = workingValues;
        }
      } catch {
        this.log?.warn(`Narwal MQTT payload could not be decoded for ${shortTopic || 'unknown topic'}.`);
      }
    });

    const subscriptions: Record<string, { qos: 0 }> = {};
    for (const topic of PUSH_TOPICS) subscriptions[prefix + topic] = { qos: 0 };
    for (const topic of COMMAND_TOPICS) subscriptions[prefix + topic + '/response'] = { qos: 0 };
    try {
      await client.subscribeAsync(subscriptions);
    } catch {
      await this.disconnect();
      throw new NarwalCloudError('Narwal MQTT connected, but required status or command-response subscriptions were rejected.');
    }
    this.log?.info('Narwal MQTT connected; subscribed to J4 status and command-response topics. No control commands were sent.');
  }

  async getState(_device: NarwalDevice): Promise<VacuumState> {
    return {
      online: Boolean(this.client?.connected),
      batteryLevel: this.latestStatus.batteryLevel,
      activity: activityOf(this.latestStatus),
      charging: this.latestStatus.stationContactType === 3,
    };
  }

  async getMapInfo(_device: NarwalDevice): Promise<NarwalMapInfo> {
    const mapResponse = await this.sendCommand('map/get_map');
    const decoded = decodeMapInfo(mapResponse);
    this.mapInfo = decoded;
    return decoded;
  }

  setSelectedAreas(_device: NarwalDevice, areaIds: number[]): void {
    // Homebridge's Matter Service Area server validates incoming IDs against
    // supportedAreas. Keep the persisted selection here; start() validates it
    // again against the freshly fetched cloud map before sending any task.
    const unique = [...new Set(areaIds)];
    this.selectedRoomIds = unique;
    this.log?.info(unique.length > 0
      ? `Narwal room selection updated: ${unique.join(', ')}.`
      : 'Narwal room selection cleared; the next clean will cover all available rooms.');
  }

  private async sendCommand(command: string, body: Buffer = Buffer.alloc(0)): Promise<Buffer> {
    const client = this.client;
    const device = this.connectedDevice;
    if (!client?.connected || !device) throw new NarwalCloudError('Narwal MQTT is not connected.');
    const topic = `/${device.productId}/${device.id}/${command}`;
    const responseTopic = topic + '/response';
    const correlation = buildCorrelationData();
    const key = correlation.toString('hex');

    const reply = new Promise<Buffer>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(key);
        reject(new NarwalCloudError(`Narwal command timed out: ${command}`));
      }, RESPONSE_TIMEOUT_MS);
      this.pending.set(key, { resolve, reject, timeout });
    });
    try {
      await client.publishAsync(topic, buildNarwalFrame((await this.cloud.mqttCredentials()).username, body), {
        qos: 0,
        properties: { responseTopic, correlationData: correlation },
      });
      const raw = await reply;
      const response = decodeFields(stripNarwalFrame(raw));
      const result = response.find((field) => field.number === 1 && field.wire === 0);
      if (result && Number(result.value) !== 1) {
        throw new NarwalCloudError(`Narwal rejected command ${command} (result ${Number(result.value)}).`);
      }
      return raw;
    } catch (error) {
      const pending = this.pending.get(key);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pending.delete(key);
      }
      if (error instanceof NarwalCloudError) throw error;
      throw new NarwalCloudError(`Unable to send Narwal command: ${command}`);
    }
  }

  async start(_device: NarwalDevice, selectedMode: NarwalCleanMode = 'vacuumThenMop'): Promise<void> {
    const fanLevel = this.config.fanLevel ?? 2;
    if (!Number.isInteger(fanLevel) || fanLevel < 1 || fanLevel > 5) {
      throw new NarwalCloudError('Invalid fanLevel in Homebridge config; use an integer from 1 to 5.');
    }
    const mopHumidity = this.config.mopHumidity ?? 2;
    if (!Number.isInteger(mopHumidity) || mopHumidity < 1 || mopHumidity > 3) {
      throw new NarwalCloudError('Invalid mopHumidity in Homebridge config; use an integer from 1 to 3.');
    }

    // The official app's start_clean request requires a map ID and room IDs.
    // Fetch the map first; never guess IDs or send an incomplete clean task.
    const mapInfo = await this.getMapInfo(_device);
    if (!mapInfo.mapId || mapInfo.rooms.length === 0) {
      throw new NarwalCloudError('Narwal did not return a usable map/room list; start-clean was not sent.');
    }

    const allowedRoomIds = mapInfo.rooms
      .map((room) => room.id)
      .filter((roomId) => !mapInfo.noGoRoomIds.includes(roomId));
    const requestedRoomIds = this.selectedRoomIds ?? [];
    const unavailableRoomIds = requestedRoomIds.filter((roomId) => !allowedRoomIds.includes(roomId));
    if (unavailableRoomIds.length > 0) {
      throw new NarwalCloudError(`Selected room(s) are no longer available on the current map: ${unavailableRoomIds.join(', ')}.`);
    }
    const targetRoomIds = requestedRoomIds.length > 0 ? requestedRoomIds : allowedRoomIds;
    if (targetRoomIds.length === 0) {
      throw new NarwalCloudError('All rooms on the map are marked as no-go; start-clean was not sent.');
    }
    const modeParameters: Record<NarwalCleanMode, { cleanMode: number; taskType: number }> = {
      vacuum: { cleanMode: 2, taskType: 1 },
      mop: { cleanMode: 3, taskType: 2 },
      vacuumAndMop: { cleanMode: 4, taskType: 4 },
      vacuumThenMop: { cleanMode: 5, taskType: 3 },
    };
    const selected = modeParameters[selectedMode];
    const cleanItems = targetRoomIds.map((roomId, index) => {
      const zone = Buffer.concat([encodeIntField(1, 1), encodeIntField(2, roomId)]);
      const params = Buffer.concat([
        encodeIntField(1, selected.cleanMode), // Narwal CleanMode enum
        encodeIntField(2, fanLevel), // configured FAN_LEVEL
        encodeIntField(4, mopHumidity), // configured MOP_HUMIDITY
        encodeIntField(5, 1), // one vacuum pass (sweepTime)
        encodeIntField(6, 1), // one mop pass (mopTime)
      ]);
      const item = Buffer.concat([
        encodeMessageField(1, zone),
        encodeMessageField(2, params),
        encodeIntField(3, index + 1),
      ]);
      return encodeMessageField(2, item);
    });
    const task = Buffer.concat([
      encodeIntField(1, mapInfo.mapId!),
      ...cleanItems,
      encodeIntField(5, selected.taskType), // Narwal TaskType enum
    ]);
    const request = encodeMessageField(1, task);
    this.log?.info(`Starting Narwal clean task with mode=${selectedMode}, fanLevel=${fanLevel}, mopHumidity=${mopHumidity} across ${targetRoomIds.length} selected room(s).`);
    await this.sendCommand('clean/start_clean', request);
  }

  async locate(_device: NarwalDevice): Promise<void> {
    // The documented Narwal locate command has an empty protobuf body.
    // Its correlated MQTT response confirms acceptance by the cloud/device.
    await this.sendCommand('common/yell');
  }

  async pause(_device: NarwalDevice): Promise<void> {
    await this.sendCommand('task/pause');
  }

  async resume(_device: NarwalDevice): Promise<void> {
    await this.sendCommand('task/resume');
  }

  async stop(_device: NarwalDevice): Promise<void> {
    await this.sendCommand('task/force_end');
  }

  async returnToDock(_device: NarwalDevice): Promise<void> {
    try {
      await this.sendCommand('supply/recall');
    } catch (error) {
      // The robot can report NOT_APPLICABLE when it is already physically at
      // the station (for example, start -> pause -> recall before undocking).
      // Only suppress that response when the live status independently
      // confirms dock contact; all other recall failures remain visible.
      if (error instanceof NarwalCloudError
        && error.message.includes('supply/recall (result 2)')
        && isAtDock(this.latestStatus)) {
        this.log?.info('Narwal J4 is already at the dock; recall is complete and no additional command is needed.');
        return;
      }
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new NarwalCloudError('Narwal MQTT disconnected.'));
    }
    this.pending.clear();
    const client = this.client;
    this.client = undefined;
    this.connectedDevice = undefined;
    if (client) await new Promise<void>((resolve) => client.end(true, {}, () => resolve()));
    this.cloud.clearSession();
  }
}
