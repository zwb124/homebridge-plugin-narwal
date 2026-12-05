import { randomBytes } from 'node:crypto';

/**
 * Minimal Narwal Protobuf/Narwal-frame codec.
 *
 * Field definitions are adapted from nadavbau/narwal-integration (MIT),
 * whose schema is generated from the official Narwal Android app 2.11.90.
 * The source integration's live device validation was on Freo X Ultra; J4
 * compatibility must still be confirmed on hardware.
 */
export interface ProtoField { number: number; wire: number; value: bigint | Buffer; }

export function encodeVarint(input: number | bigint): Buffer {
  let value = BigInt(input);
  if (value < 0n) value = BigInt.asUintN(64, value);
  const out: number[] = [];
  while (value > 0x7fn) {
    out.push(Number(value & 0x7fn) | 0x80);
    value >>= 7n;
  }
  out.push(Number(value));
  return Buffer.from(out);
}

export function encodeStringField(number: number, value: string): Buffer {
  const data = Buffer.from(value, 'utf8');
  return Buffer.concat([encodeVarint((number << 3) | 2), encodeVarint(data.length), data]);
}

export function encodeIntField(number: number, value: number): Buffer {
  return Buffer.concat([encodeVarint(number << 3), encodeVarint(value)]);
}

export function encodeMessageField(number: number, value: Buffer): Buffer {
  return Buffer.concat([encodeVarint((number << 3) | 2), encodeVarint(value.length), value]);
}

export function decodeFields(data: Buffer): ProtoField[] {
  const fields: ProtoField[] = [];
  let offset = 0;
  const read = (): bigint => {
    let value = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i += 1) {
      if (offset >= data.length) throw new Error('Truncated Protobuf varint');
      const byte = data[offset++];
      value |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return value;
      shift += 7n;
    }
    throw new Error('Invalid Protobuf varint');
  };
  while (offset < data.length) {
    const tag = read();
    const number = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (number <= 0) throw new Error('Invalid Protobuf field');
    if (wire === 0) fields.push({ number, wire, value: read() });
    else if (wire === 1) {
      if (offset + 8 > data.length) throw new Error('Truncated Protobuf fixed64');
      fields.push({ number, wire, value: data.subarray(offset, offset + 8) });
      offset += 8;
    } else if (wire === 2) {
      const length = Number(read());
      if (!Number.isSafeInteger(length) || length < 0 || offset + length > data.length) throw new Error('Invalid Protobuf length');
      fields.push({ number, wire, value: data.subarray(offset, offset + length) });
      offset += length;
    } else if (wire === 5) {
      if (offset + 4 > data.length) throw new Error('Truncated Protobuf fixed32');
      fields.push({ number, wire, value: data.subarray(offset, offset + 4) });
      offset += 4;
    } else throw new Error('Unsupported Protobuf wire type');
    if (fields.length > 4096) throw new Error('Protobuf field limit exceeded');
  }
  return fields;
}

export function fieldInt(fields: ProtoField[], number: number): number | undefined {
  const field = fields.find((item) => item.number === number);
  return field?.wire === 0 ? Number(field.value) : undefined;
}

export function fieldFloat(fields: ProtoField[], number: number): number | undefined {
  const field = fields.find((item) => item.number === number);
  return field?.wire === 5 && Buffer.isBuffer(field.value) ? field.value.readFloatLE(0) : undefined;
}

export function fieldBytes(fields: ProtoField[], number: number): Buffer | undefined {
  const field = fields.find((item) => item.number === number);
  return field?.wire === 2 && Buffer.isBuffer(field.value) ? field.value : undefined;
}

export function stripNarwalFrame(raw: Buffer): Buffer {
  if (raw.length < 2 || raw[0] !== 0x01) return raw;
  let offset = 1;
  let length = 0n;
  let shift = 0n;
  for (let i = 0; i < 10; i += 1) {
    if (offset >= raw.length) throw new Error('Truncated Narwal frame');
    const byte = raw[offset++];
    length |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      const end = offset + Number(length);
      if (!Number.isSafeInteger(end) || end > raw.length) throw new Error('Invalid Narwal frame length');
      return raw.subarray(end);
    }
    shift += 7n;
  }
  throw new Error('Invalid Narwal frame length');
}

export function buildNarwalFrame(uuid: string, body: Buffer): Buffer {
  const identity = Buffer.concat([encodeStringField(1, uuid), encodeStringField(2, uuid)]);
  return Buffer.concat([Buffer.from([0x01]), encodeVarint(identity.length), identity, body]);
}

function uuidV1(): string {
  const random = randomBytes(8);
  const timestamp = BigInt(Date.now()) * 10_000n + 0x01b21dd213814000n;
  const timeLow = Number(timestamp & 0xffffffffn);
  const timeMid = Number((timestamp >> 32n) & 0xffffn);
  const timeHigh = Number((timestamp >> 48n) & 0x0fffn) | 0x1000;
  const clock = ((random[0] << 8) | random[1]) & 0x3fff | 0x8000;
  const node = Buffer.from(random.subarray(2, 8));
  node[0] |= 0x01;
  const hex = (value: number, width: number) => value.toString(16).padStart(width, '0');
  return `${hex(timeLow, 8)}-${hex(timeMid, 4)}-${hex(timeHigh, 4)}-${hex(clock, 4)}-${node.toString('hex')}`;
}

export function buildCorrelationData(): Buffer {
  return Buffer.concat([
    encodeStringField(1, uuidV1()),
    encodeIntField(3, 0),
    encodeIntField(4, Date.now()),
  ]);
}

/** Decode only fields documented by the upstream Narwal app schema. */
export function decodeRobotBaseStatus(payload: Buffer): {
  batteryLevel?: number; taskType?: number; paused?: boolean; idleStatus?: number;
  taskSubStatus?: number; stationContactType?: number; mapId?: number;
} {
  const base = decodeFields(stripNarwalFrame(payload));
  const taskBytes = fieldBytes(base, 3);
  const task = taskBytes ? decodeFields(taskBytes) : [];
  const battery = fieldFloat(base, 2);
  const subStatus = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]
    .map((number) => fieldInt(task, number)).find((value) => value !== undefined);
  return {
    batteryLevel: battery !== undefined && Number.isFinite(battery) && battery >= 0 && battery <= 100 ? battery : undefined,
    taskType: fieldInt(task, 1),
    paused: fieldInt(task, 2) === undefined ? undefined : fieldInt(task, 2) === 1,
    idleStatus: fieldInt(task, 3),
    taskSubStatus: subStatus,
    stationContactType: fieldInt(base, 11),
    mapId: fieldInt(base, 30),
  };
}

const ROOM_TYPE_NAMES: Record<number, string> = {
  0: 'Room',
  1: 'Master Bedroom',
  2: 'Bedroom',
  3: 'Living Room',
  4: 'Kitchen',
  5: 'Bathroom',
  6: 'Toilet',
  7: 'Dining Room',
  8: 'Dining Room',
  9: 'Balcony',
  10: 'Utility Room',
  11: 'Study',
  12: 'Nursery',
  13: 'Recreation Room',
  14: 'Storage Room',
  15: 'Other',
};

export function decodeMapInfo(payload: Buffer): {
  mapId?: number;
  mapName?: string;
  rooms: { id: number; name: string }[];
  noGoRoomIds: number[];
} {
  const response = decodeFields(stripNarwalFrame(payload));
  const mapBytes = fieldBytes(response, 2);
  if (!mapBytes) return { rooms: [], noGoRoomIds: [] };
  const map = decodeFields(mapBytes);
  const rooms = map.filter((field) => field.number === 12 && field.wire === 2 && Buffer.isBuffer(field.value))
    .map((field) => decodeFields(field.value as Buffer))
    .map((room) => {
      const id = fieldInt(room, 1);
      const type = fieldInt(room, 2) ?? 0;
      const customName = room.find((field) => field.number === 3 && field.wire === 2 && Buffer.isBuffer(field.value));
      const custom = customName && Buffer.isBuffer(customName.value) ? customName.value.toString('utf8').trim() : '';
      const instance = fieldInt(room, 8) ?? 0;
      const baseName = custom || ROOM_TYPE_NAMES[type] || 'Room';
      const name = !custom && instance > 1 ? `${baseName} ${instance}` : baseName;
      return { id, name };
    })
    .filter((room): room is { id: number; name: string } =>
      typeof room.id === 'number' && Number.isInteger(room.id) && room.id > 0);
  const noGoRoomIds = map.filter((field) => field.number === 9 && field.wire === 2 && Buffer.isBuffer(field.value))
    .map((field) => decodeFields(field.value as Buffer))
    .filter((area) => fieldInt(area, 5) === 1 && [0, 3].includes(fieldInt(area, 2) ?? -1))
    .map((area) => fieldInt(area, 4))
    .filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0);
  const mapNameField = map.find((field) => field.number === 28 && field.wire === 2 && Buffer.isBuffer(field.value));
  const mapName = mapNameField && Buffer.isBuffer(mapNameField.value) ? mapNameField.value.toString('utf8').trim() : undefined;
  return { mapId: fieldInt(map, 1), mapName: mapName || undefined, rooms, noGoRoomIds };
}
