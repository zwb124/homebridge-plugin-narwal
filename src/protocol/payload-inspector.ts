/**
 * Safe structural inspection for unknown Narwal MQTT payloads.
 *
 * This deliberately reports only protobuf field numbers and wire types.
 * It never emits payload bytes, decoded values, strings, or nested content.
 */
export interface PayloadShape {
  format: 'empty' | 'json' | 'utf8-text' | 'protobuf-like' | 'binary-unknown';
  size: number;
  protobufFields?: string;
}

function readVarint(data: Buffer, offset: number): { value: number; next: number } | undefined {
  let value = 0;
  let shift = 0;
  for (let i = 0; i < 10 && offset < data.length; i++) {
    const byte = data[offset++];
    value += (byte & 0x7f) * (2 ** shift);
    if ((byte & 0x80) === 0) {
      return Number.isSafeInteger(value) ? { value, next: offset } : undefined;
    }
    shift += 7;
  }
  return undefined;
}

function protobufFieldShape(data: Buffer): string | undefined {
  if (data.length === 0 || data.length > 65_536) return undefined;

  let offset = 0;
  let count = 0;
  const fields = new Map<string, number>();

  while (offset < data.length && count < 128) {
    const tag = readVarint(data, offset);
    if (!tag || tag.value === 0) return undefined;
    offset = tag.next;

    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value & 7;
    if (fieldNumber < 1 || fieldNumber > 536_870_911) return undefined;

    const key = `${fieldNumber}:${wireType}`;
    fields.set(key, (fields.get(key) ?? 0) + 1);

    if (wireType === 0) {
      const value = readVarint(data, offset);
      if (!value) return undefined;
      offset = value.next;
    } else if (wireType === 1) {
      offset += 8;
    } else if (wireType === 2) {
      const length = readVarint(data, offset);
      if (!length || length.value > data.length) return undefined;
      offset = length.next + length.value;
    } else if (wireType === 5) {
      offset += 4;
    } else {
      // Groups and reserved wire types are not expected in these messages.
      return undefined;
    }

    if (offset > data.length) return undefined;
    count++;
  }

  if (offset !== data.length || count === 0) return undefined;
  return [...fields.entries()]
    .sort((a, b) => {
      const [af] = a[0].split(':').map(Number);
      const [bf] = b[0].split(':').map(Number);
      return af - bf;
    })
    .map(([key, occurrences]) => `${key}x${occurrences}`)
    .join(',');
}

/**
 * Classify a payload without exposing any of its contents.
 * A protobuf-like result is a structural hypothesis, not a schema decode.
 */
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
