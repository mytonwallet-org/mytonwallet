const BIGINT_TAG = '$bigint';

type BigintWire = { [BIGINT_TAG]: string };

export function encodeForTransport<T>(value: T): unknown {
  return rewrite(value, encodeValue);
}

export function decodeFromTransport<T>(value: unknown): T {
  return rewrite(value, decodeValue) as T;
}

function encodeValue(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return { [BIGINT_TAG]: value.toString() } satisfies BigintWire;
  }
  return value;
}

function decodeValue(value: unknown): unknown {
  if (isBigintWire(value)) {
    return BigInt(value[BIGINT_TAG]);
  }
  return value;
}

function isBigintWire(value: unknown): value is BigintWire {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && Object.keys(value).length === 1
    && BIGINT_TAG in value
    && typeof (value as BigintWire)[BIGINT_TAG] === 'string',
  );
}

function rewrite(value: unknown, mapValue: (value: unknown) => unknown): unknown {
  const mapped = mapValue(value);
  if (mapped !== value) {
    return mapped;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewrite(item, mapValue));
  }
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] = rewrite(child, mapValue);
    }
    return result;
  }
  return value;
}
