import { randomUUID } from 'node:crypto';
import { connectAsync, type MqttClient } from 'mqtt';
import type { NarwalConfig } from '../settings';
import type { NarwalDevice, VacuumState } from '../models';
import type { NarwalTransport } from './transport';
import { NarwalCloudApi, NarwalCloudError } from './china-cloud-api';
import { changedNestedFields, changedTopLevelFields, inspectCandidateValues, inspectNestedField, inspectPayload } from './payload-inspector';

const READ_ONLY_TOPICS = [
  'status/robot_base_status',
  'status/working_status',
  'report/clean_report',
  'report/explorer_report',
  'report/maintain_floor_report',
  'status/point_navi_plan_traj',
  'status/time_line_status',
  'status/streaming_info',
  'status/streaming_active_event',
  'status/download_status',
  'upgrade/upgrade_status',
  'general/topic',
];

/**
 * Mainland-China cloud transport.
 * MQTT is currently read-only: command publishing and payload decoding are
 * intentionally disabled until the J4 payloads are verified on-device.
 */
export class ChinaCloudTransport implements NarwalTransport {
  private readonly cloud: NarwalCloudApi;
  private client?: MqttClient;
  private connectedDevice?: NarwalDevice;
  private receivedMessages = 0;
  private readonly topicMessageCounts = new Map<string, number>();
  private readonly inspectedTopics = new Set<string>();
  private readonly previousPayloads = new Map<string, Buffer>();
  private readonly previousCandidateValues = new Map<string, string>();

  constructor(config: NarwalConfig, private readonly log?: { info(message: string): void; warn(message: string): void }) {
    this.cloud = new NarwalCloudApi(config);
  }

  async login(): Promise<void> {
    await this.cloud.login();
  }

  async discoverDevices(): Promise<NarwalDevice[]> {
    return this.cloud.devices();
  }

  async discoverBroker(): Promise<void> {
    await this.cloud.discoverBroker();
  }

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
      // Narwal's app-style MQTT client ID is part of the broker's expected
      // client identity format; use a fresh suffix for every connection.
      clientId: `app_${credentials.username}_${randomUUID()}`,
      clean: true,
      keepalive: 15,
      connectTimeout: 20_000,
      reconnectPeriod: 0,
      username: credentials.username,
      password: credentials.password,
      properties: {
        receiveMaximum: 128,
        maximumPacketSize: 1_048_576,
        userProperties: { startTimestamp: String(Date.now()) },
      },
    });

    this.client = client;
    this.connectedDevice = device;
    this.receivedMessages = 0;
    this.topicMessageCounts.clear();
    this.inspectedTopics.clear();
    this.previousPayloads.clear();
    this.previousCandidateValues.clear();
    client.on('error', () => {
      this.log?.warn('Narwal MQTT reported a connection error; sensitive broker details were suppressed.');
    });
    client.on('message', (topic: string, payload: Buffer) => {
      // Never log payload bytes or arbitrary decoded values: they may contain
      // household map data, identifiers, or other private information.
      this.receivedMessages += 1;
      const prefix = `/${device.productId}/${device.id}/`;
      const shortTopic = topic.startsWith(prefix) ? topic.slice(prefix.length) : 'unknown';
      this.topicMessageCounts.set(shortTopic, (this.topicMessageCounts.get(shortTopic) ?? 0) + 1);

      // Compare messages in memory. Only field numbers are emitted for general
      // changes; a narrow allowlist below may emit bounded numeric candidates.
      const previous = this.previousPayloads.get(shortTopic);
      if (previous) {
        const changed = changedTopLevelFields(previous, payload);
        if (changed && changed.length > 0) {
          this.log?.info(`Narwal MQTT payload fields changed (${shortTopic}): [${changed.join(',')}]. Unlisted values remain suppressed.`);
        }
        if (shortTopic === 'status/robot_base_status') {
          const nestedChanged = changedNestedFields(previous, payload, 3);
          if (nestedChanged && nestedChanged.length > 0) {
            this.log?.info(`Narwal MQTT nested fields changed (robot_base_status field3): [${nestedChanged.join(',')}]. Child values are not included in this line.`);
          }
        }
      }
      this.previousPayloads.set(shortTopic, Buffer.from(payload));

      // Emit one structural fingerprint per topic, including the nested task
      // candidate's child layout. A layout is not proof of field semantics.
      if (!this.inspectedTopics.has(shortTopic)) {
        this.inspectedTopics.add(shortTopic);
        const shape = inspectPayload(payload);
        const fields = shape.protobufFields ? ` fields=[${shape.protobufFields}]` : '';
        this.log?.info(`Narwal MQTT payload structure (${shortTopic}): format=${shape.format}, bytes=${shape.size}${fields}. Raw payload and unlisted values are suppressed.`);
        if (shortTopic === 'status/robot_base_status') {
          const nestedShape = inspectNestedField(payload, 3);
          if (nestedShape) {
            this.log?.info(`Narwal MQTT nested structure (robot_base_status field3): fields=[${nestedShape}]. Semantics are unverified.`);
          }
        }
      }

      // Numeric diagnostics are deliberately limited to documented candidate
      // field numbers, bounded ranges, and these two J4 state topics only.
      const candidateValues = inspectCandidateValues(shortTopic, payload);
      if (candidateValues) {
        const previousValues = this.previousCandidateValues.get(shortTopic);
        if (candidateValues !== previousValues) {
          this.log?.info(`Narwal MQTT candidate numeric values (${shortTopic}): ${candidateValues}. Candidate mapping is unverified; only allowlisted numeric values are shown.`);
          this.previousCandidateValues.set(shortTopic, candidateValues);
        }
      }

      if (this.receivedMessages % 50 === 0) {
        this.log?.info(`Narwal MQTT diagnostic: received ${this.receivedMessages} messages across ${this.topicMessageCounts.size} topic(s); unlisted per-topic payload values remain suppressed.`);
      }
    });

    const prefix = `/${device.productId}/${device.id}/`;
    const subscriptions: Record<string, { qos: 0 }> = {};
    for (const topic of READ_ONLY_TOPICS) subscriptions[prefix + topic] = { qos: 0 };
    try {
      await new Promise<void>((resolve, reject) => {
        client.subscribe(subscriptions, (error) => {
          if (error) return reject(error);
          resolve();
        });
      });
    } catch {
      await this.disconnect();
      throw new NarwalCloudError('Narwal MQTT connected, but one or more read-only state subscriptions were rejected.');
    }
  }

  async getState(_device: NarwalDevice): Promise<VacuumState> {
    throw new NarwalCloudError('J4 MQTT messages are received, but Protobuf state decoding is not implemented yet.');
  }

  async start(_device: NarwalDevice): Promise<void> {
    throw new NarwalCloudError('Robot control is disabled until J4 command payloads are verified.');
  }

  async pause(_device: NarwalDevice): Promise<void> {
    throw new NarwalCloudError('Robot control is disabled until J4 command payloads are verified.');
  }

  async resume(_device: NarwalDevice): Promise<void> {
    throw new NarwalCloudError('Robot control is disabled until J4 command payloads are verified.');
  }

  async returnToDock(_device: NarwalDevice): Promise<void> {
    throw new NarwalCloudError('Robot control is disabled until J4 command payloads are verified.');
  }

  async disconnect(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    this.connectedDevice = undefined;
    if (client) {
      await new Promise<void>((resolve) => client.end(true, {}, () => resolve()));
    }
    this.cloud.clearSession();
  }
}
