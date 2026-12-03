/**
 * Safe structural inspection for unknown Narwal MQTT payloads.
 *
 * Structural diagnostics expose only field numbers and wire types. A very
 * small, topic-specific allowlist may additionally expose bounded numeric
 * candidates to correlate J4 state transitions. No strings, bytes, hashes,
 * map data, or arbitrary decoded values are emitted.
 */
export interface PayloadShape {
  format: 'empty' | 'json' | 'utf8-text' | 'protobuf-like' | 'binary-unknown';
  size: number;
  protobufFields?: string;
}

interface ParsedField {
  number: number;
  wire: number;
  encoded: Buffer;
  integer?: bigint;
  fixed32?: number;
  data?: Buffer;
}

function readVarint(data: Buffer, offset: number): { value: bigint; next: number } | undefined {
  let value = 0n;
  let shift = 0n;
  for (let i = 0; i < 10 && offset < data.length; i++) {
    const byte = data[offset++];
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value, next: offset };
    shift += 7n;
  }
  return undefined;
}

function parseFields(data: Buffer): ParsedField[] | undefined {
  if (data.length === 0 || data.length > 65_536) return undefined;
  const result: ParsedField[] = [];
  let offset = 0;

  while (offset < data.length && result.length < 128) {
    const start = offset;
    const tag = readVarint(data, offset);
    if (!tag || tag.value === 0n) return undefined;
    offset = tag.next;
    const number = Number(tag.value >> 3n);
    const wire = Number(tag.value & 7n);
    if (number < 1 || number > 536_870_911) return undefined;

    const field: ParsedField = { number, wire, encoded: Buffer.alloc(0) };
    if (wire === 0) {
      const value = readVarint(data, offset);
      if (!value) return undefined;
      field.integer = value.value;
      offset = value.next;
    } else if (wire === 1) {
      offset += 8;
    } else if (wire === 2) {
      const length = readVarint(data, offset);
      if (!length || length.value > BigInt(data.length)) return undefined;
      offset = length.next;
      const end = offset + Number(length.value);
      if (end > data.length) return undefined;
      field.data = data.subarray(offset, end);
      offset = end;
    } else if (wire === 5) {
      if (offset + 4 > data.length) return undefined;
      field.fixed32 = data.readUInt32LE(offset);
      offset += 4;
    } else {
      return undefined;
    }
    if (offset > data.length) return undefined;
    field.encoded = data.subarray(start, offset);
    result.push(field);
  }

  return offset === data.length && result.length > 0 ? result : undefined;
}

function shapeOfFields(fields: ParsedField[]): string {
  const counts = new Map<string, number>();
  for (const field of fields) {
    const key = `${field.number}:${field.wire}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => {
      const [af] = a[0].split(':').map(Number);
      const [bf] = b[0].split(':').map(Number);
      return af - bf;
    })
    .map(([key, count]) => `${key}x${count}`)
    .join(',');
}

function protobufFieldShape(data: Buffer): string | undefined {
  const fields = parseFields(data);
  return fields ? shapeOfFields(fields) : undefined;
}

/** Classify a payload; protobuf-like is a structural hypothesis, not a schema decode. */
export function inspectPayload(payload: Buffer): PayloadShape {
  const size = payload.length;
  if (size === 0) return { format: 'empty', size };

  const text = payload.toString('utf8');
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      return { format: 'json', size };
    } catch {
      // Continue with binary/text heuristics; never log the input.
    }
  }

  const printable = [...payload].filter((byte) =>
    byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126),
  ).length;
  if (printable / size > 0.9) return { format: 'utf8-text', size };

  const fields = protobufFieldShape(payload);
  if (fields) return { format: 'protobuf-like', size, protobufFields: fields };
  return { format: 'binary-unknown', size };
}

/** Compare top-level Protobuf field encodings without exposing their contents. */
export function changedTopLevelFields(previous: Buffer, current: Buffer): number[] | undefined {
  const before = parseFields(previous);
  const after = parseFields(current);
  if (!before || !after) return undefined;
  const group = (fields: ParsedField[]) => {
    const result = new Map<number, Buffer[]>();
    for (const field of fields) {
      const values = result.get(field.number) ?? [];
      values.push(field.encoded);
      result.set(field.number, values);
    }
    return result;
  };
  const left = group(before);
  const right = group(after);
  const all = new Set([...left.keys(), ...right.keys()]);
  return [...all].filter((number) => {
    const a = left.get(number) ?? [];
    const b = right.get(number) ?? [];
    return a.length !== b.length || a.some((part, index) => !part.equals(b[index]));
  }).sort((a, b) => a - b);
}

/** Describe the nested field layout only; nested values remain suppressed. */
export function inspectNestedField(payload: Buffer, parentField: number): string | undefined {
  const fields = parseFields(payload);
  const nested = fields?.find((field) => field.number === parentField && field.wire === 2)?.data;
  if (!nested) return undefined;
  const children = parseFields(nested);
  return children ? shapeOfFields(children) : undefined;
}

/** Compare child field encodings inside one length-delimited parent field. */
export function changedNestedFields(previous: Buffer, current: Buffer, parentField: number): number[] | undefined {
  const getChildren = (payload: Buffer) => {
    const fields = parseFields(payload);
    const nested = fields?.find((field) => field.number === parentField && field.wire === 2)?.data;
    return nested ? parseFields(nested) : undefined;
  };
  const before = getChildren(previous);
  const after = getChildren(current);
  if (!before || !after) return undefined;
  const group = (fields: ParsedField[]) => {
    const result = new Map<number, Buffer[]>();
    for (const field of fields) {
      const values = result.get(field.number) ?? [];
      values.push(field.encoded);
      result.set(field.number, values);
    }
    return result;
  };
  const left = group(before);
  const right = group(after);
  const all = new Set([...left.keys(), ...right.keys()]);
  return [...all].filter((number) => {
    const a = left.get(number) ?? [];
    const b = right.get(number) ?? [];
    return a.length !== b.length || a.some((part, index) => !part.equals(b[index]));
  }).sort((a, b) => a - b);
}

/**
 * Emit only a tightly allowlisted set of bounded numeric candidates.
 * These labels are hypotheses for J4 correlation, not confirmed semantics.
 */
export function inspectCandidateValues(topic: string, payload: Buffer): string | undefined {
  const fields = parseFields(payload);
  if (!fields) return undefined;
  const values: string[] = [];
  const boundedInteger = (value: bigint | undefined, maximum: bigint): string | undefined =>
    value !== undefined && value <= maximum ? value.toString() : undefined;

  if (topic === 'status/working_status') {
    for (const number of [2, 3, 5, 6]) {
      const field = fields.find((item) => item.number === number && item.wire === 0);
      const value = boundedInteger(field?.integer, 1_000_000n);
      if (value !== undefined) values.push(`working.field${number}?${value}`);
    }
  }

  if (topic === 'status/robot_base_status') {
    const batteryCandidate = fields.find((item) => item.number === 2 && item.wire === 5)?.fixed32;
    if (batteryCandidate !== undefined) {
      const bytes = Buffer.allocUnsafe(4);
      bytes.writeUInt32LE(batteryCandidate, 0);
      const value = bytes.readFloatLE(0);
      if (Number.isFinite(value) && value >= 0 && value <= 100) {
        values.push(`base.field2_float?${value.toFixed(2)}`);
      }
    }

    const contactCandidate = fields.find((item) => item.number === 11 && item.wire === 0);
    const contactValue = boundedInteger(contactCandidate?.integer, 16n);
    if (contactValue !== undefined) values.push(`base.field11?${contactValue}`);

    const nested = fields.find((item) => item.number === 3 && item.wire === 2)?.data;
    const children = nested ? parseFields(nested) : undefined;
    if (children) {
      for (const number of [1, 2, 3, 4, 10]) {
        const child = children.find((item) => item.number === number && item.wire === 0);
        const value = boundedInteger(child?.integer, 65_535n);
        if (value !== undefined) values.push(`base.field3.child${number}?${value}`);
      }
    }
  }

  return values.length ? values.join(', ') : undefined;
}
