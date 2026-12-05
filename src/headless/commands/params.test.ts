import type { ParamsSpec } from './params';

import { toJsonSchema, validateInput } from './params';

const PARAMS = {
  chain: { type: 'chain', isRequired: true, description: 'Chain' },
  chains: { type: 'chains', description: 'Chains' },
  asset: { type: 'tokenId', description: 'Asset' },
  assets: { type: 'tokenIds', description: 'Assets' },
  limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Limit' },
  network: { type: 'string', enum: ['mainnet', 'testnet'] as const, maxLength: 8, description: 'Network' },
  hash: { type: 'string', maxLength: 10, pattern: /^[a-f0-9]+$/, description: 'Hash' },
  isVerbose: { type: 'boolean', description: 'Verbose' },
} satisfies ParamsSpec;

describe('command parameters', () => {
  it('should advertise a plain object schema that rejects unknown keys', () => {
    const schema = toJsonSchema(PARAMS);

    expect(schema).toMatchObject({
      type: 'object',
      required: ['chain'],
      additionalProperties: false,
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        network: { type: 'string', enum: ['mainnet', 'testnet'] },
        hash: { type: 'string', pattern: '^[a-f0-9]+$', maxLength: 10 },
        chains: { type: 'array', uniqueItems: true },
      },
    });
    expect(schema.properties.chain).toHaveProperty('enum', expect.arrayContaining(['ton', 'ethereum', 'bitcoin']));
    expect(JSON.stringify(schema)).not.toMatch(/anyOf|oneOf|allOf/);
  });

  it('should accept valid input and drop null values', () => {
    expect(validateInput(PARAMS, {
      chain: 'ton',
      chains: ['ton', 'ton', 'tron'],
      asset: 'base:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      assets: ['ton:native', 'ton:native'],
      limit: 5,
      network: 'testnet',
      hash: 'abc',
      // eslint-disable-next-line no-null/no-null -- JSON clients send `null` for absent values
      isVerbose: null,
    })).toEqual({
      chain: 'ton',
      chains: ['ton', 'tron'],
      asset: 'base:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      assets: ['ton:native'],
      limit: 5,
      network: 'testnet',
      hash: 'abc',
    });
  });

  it.each([
    [{}, 'required'],
    [{ chain: 'ton', extra: 1 }, 'Unknown parameter'],
    [{ chain: 'notachain' }, 'supported chain'],
    [{ chain: 'ton', chains: [] }, 'non-empty list'],
    [{ chain: 'ton', asset: 'toncoin' }, 'token ID'],
    [{ chain: 'ton', asset: 'notachain:native' }, 'token ID'],
    [{ chain: 'ton', asset: 'base:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' }, 'token ID'],
    [{ chain: 'ton', assets: ['ton:native', 'toncoin'] }, 'list of token IDs'],
    [{ chain: 'ton', limit: 51 }, 'between 1 and 50'],
    [{ chain: 'ton', limit: 1.5 }, 'integer'],
    [{ chain: 'ton', network: 'devnet' }, 'one of'],
    [{ chain: 'ton', hash: 'XYZ' }, 'invalid format'],
    [{ chain: 'ton', hash: 'a'.repeat(11) }, 'at most 10'],
    [{ chain: 'ton', isVerbose: 'true' }, 'boolean'],
  ])('should reject %j', (input, message) => {
    expect(() => validateInput(PARAMS, input)).toThrow(message);
  });

  it('should reject input that is not an object', () => {
    expect(() => validateInput(PARAMS, ['ton'])).toThrow('must be an object');
    expect(() => validateInput({}, undefined)).not.toThrow();
  });
});
