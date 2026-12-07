import type { ApiChain } from '../../api/types';

import { getDisplayOrderedChains, getIsSupportedChain } from '../../util/chain';
import { parseTokenId } from '../../util/tokenId';
import { HeadlessError } from '../runtime/errors';

interface BaseParam {
  description: string;
  isRequired?: boolean;
}

export type ParamSpec = BaseParam & (
  | { type: 'string'; enum?: readonly string[]; pattern?: RegExp; maxLength: number }
  | { type: 'integer'; minimum: number; maximum: number }
  | { type: 'number'; minimum: number; maximum: number }
  | { type: 'boolean' }
  | { type: 'chain' }
  | { type: 'chains' }
  | { type: 'tokenId' }
  | { type: 'tokenIds' }
);

export type ParamsSpec = Record<string, ParamSpec>;

type ParamValue<P extends ParamSpec> =
  P extends { type: 'string'; enum: readonly (infer E)[] } ? E
    : P extends { type: 'string' } ? string
      : P extends { type: 'integer' | 'number' } ? number
        : P extends { type: 'boolean' } ? boolean
          : P extends { type: 'chain' } ? ApiChain
            : P extends { type: 'chains' } ? ApiChain[]
              : P extends { type: 'tokenId' } ? string
                : P extends { type: 'tokenIds' } ? string[]
                  : never;

export type ParamsInput<S extends ParamsSpec> =
  & { [K in keyof S as S[K] extends { isRequired: true } ? K : never]: ParamValue<S[K]> }
  & { [K in keyof S as S[K] extends { isRequired: true } ? never : K]?: ParamValue<S[K]> };

/** The JSON Schema the MCP tool advertises. Hosts accept only a plain object schema, without combinators. */
export function toJsonSchema(params: ParamsSpec) {
  const properties = Object.fromEntries(Object.entries(params).map(([name, spec]) => [name, paramToSchema(spec)]));
  const required = Object.entries(params).filter(([, spec]) => spec.isRequired).map(([name]) => name);

  return {
    type: 'object' as const,
    properties,
    ...(required.length && { required }),
    additionalProperties: false,
  };
}

/** The one validation path for both front ends: unknown keys, wrong types and out-of-range values are rejected */
export function validateInput<S extends ParamsSpec>(params: S, input: unknown): ParamsInput<S> {
  input ??= {};

  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new HeadlessError('invalid_input', 'The input must be an object');
  }

  const values = input as Record<string, unknown>;
  for (const key of Object.keys(values)) {
    if (!(key in params)) {
      throw new HeadlessError('invalid_input', `Unknown parameter "${key}"`);
    }
  }

  const result: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(params)) {
    // JSON clients send `null` for an absent value as often as they omit the key
    const value = values[name] ?? undefined;

    if (value === undefined) {
      if (spec.isRequired) {
        throw new HeadlessError('invalid_input', `The parameter "${name}" is required`);
      }
      continue;
    }

    result[name] = validateValue(name, spec, value);
  }

  return result as ParamsInput<S>;
}

function paramToSchema(spec: ParamSpec) {
  const { description } = spec;

  switch (spec.type) {
    case 'string':
      return {
        type: 'string',
        description,
        ...(spec.enum && { enum: spec.enum }),
        ...(spec.pattern && { pattern: spec.pattern.source }),
        maxLength: spec.maxLength,
      };

    case 'integer':
    case 'number':
      return { type: spec.type, description, minimum: spec.minimum, maximum: spec.maximum };

    case 'boolean':
      return { type: 'boolean', description };

    case 'chain':
      return { type: 'string', description, enum: getDisplayOrderedChains() };

    case 'chains':
      return {
        type: 'array',
        description,
        items: { type: 'string', enum: getDisplayOrderedChains() },
        uniqueItems: true,
      };

    case 'tokenId':
      return { type: 'string', description };

    case 'tokenIds':
      return { type: 'array', description, items: { type: 'string' }, uniqueItems: true };
  }
}

function validateValue(name: string, spec: ParamSpec, value: unknown) {
  switch (spec.type) {
    case 'string':
      if (typeof value !== 'string') throw invalidType(name, 'a string');
      if (value.length > spec.maxLength) {
        throw new HeadlessError('invalid_input', `"${name}" must be at most ${spec.maxLength} characters`);
      }
      if (spec.enum && !spec.enum.includes(value)) {
        throw new HeadlessError('invalid_input', `"${name}" must be one of: ${spec.enum.join(', ')}`);
      }
      if (spec.pattern && !spec.pattern.test(value)) {
        throw new HeadlessError('invalid_input', `"${name}" has an invalid format`);
      }
      return value;

    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) throw invalidType(name, 'an integer');
      if (value < spec.minimum || value > spec.maximum) {
        throw new HeadlessError('invalid_input', `"${name}" must be between ${spec.minimum} and ${spec.maximum}`);
      }
      return value;

    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) throw invalidType(name, 'a number');
      if (value < spec.minimum || value > spec.maximum) {
        throw new HeadlessError('invalid_input', `"${name}" must be between ${spec.minimum} and ${spec.maximum}`);
      }
      return value;

    case 'boolean':
      if (typeof value !== 'boolean') throw invalidType(name, 'a boolean');
      return value;

    case 'chain':
      if (typeof value !== 'string' || !getIsSupportedChain(value)) throw invalidType(name, 'a supported chain');
      return value;

    case 'chains':
      if (!Array.isArray(value) || !value.length || !value.every((chain) => getIsSupportedChain(chain))) {
        throw invalidType(name, 'a non-empty list of supported chains');
      }
      return [...new Set(value)];

    case 'tokenId':
      if (!isTokenId(value)) throw invalidType(name, 'a token ID from `get_balances`');
      return value;

    case 'tokenIds':
      if (!Array.isArray(value) || !value.length || !value.every(isTokenId)) {
        throw invalidType(name, 'a non-empty list of token IDs from `get_balances`');
      }
      return [...new Set(value)];
  }
}

function isTokenId(value: unknown) {
  return typeof value === 'string' && getIsSupportedChain(parseTokenId(value)?.chain);
}

function invalidType(name: string, expected: string) {
  return new HeadlessError('invalid_input', `"${name}" must be ${expected}`);
}
