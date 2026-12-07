import type { TeactNode } from '../../lib/teact/teact';
import React, { memo, useMemo } from '../../lib/teact/teact';

import type { EvmEip712SignDataPayload } from '../../api/dappProtocols/adapters/walletConnect/types';
import type { Eip712Hint, Eip712HintContext } from '../../util/eip712Hints';
import type { LangFn } from '../../util/langProvider';

import { getChainTitle } from '../../util/chain';
import {
  DAY, HOUR, MINUTE, SECOND, YEAR,
} from '../../util/dateFormat';
import { createWalletEip712HintResolver } from '../../util/eip712Hints';
import { formatCurrencyExact } from '../../util/formatNumber';

import useLang from '../../hooks/useLang';

import {
  SignDataFieldRow,
  SignDataHint,
  SignDataLabel,
  SignDataPayloadField,
  SignDataStruct,
  SignDataStructuredBlock,
  signDataStructuredStyles as styles,
} from './SignDataStructuredView';

const MAX_EIP712_DEPTH = 32;
const RELATIVE_TIME_UNITS = [
  ['year', YEAR], ['day', DAY], ['hour', HOUR], ['minute', MINUTE], ['second', SECOND],
] as const;

const timeFormattersByLangCode = new Map<string, { date: Intl.DateTimeFormat; relative: Intl.RelativeTimeFormat }>();
// EIP-712 fixes the domain fields and their order
const EIP712_DOMAIN_FIELD_ORDER = ['name', 'version', 'chainId', 'verifyingContract', 'salt'];

type Eip712TypeDefinitions = EvmEip712SignDataPayload['types'];
type Eip712Field = Eip712TypeDefinitions[string][number];

type Eip712TypedData = Pick<EvmEip712SignDataPayload, 'domain' | 'types' | 'primaryType' | 'message'>;

export type Eip712TypedDataViewProps = Eip712TypedData & {
  /** The wallet data that readable hints are built from; without it the values are shown alone */
  hintContext?: Eip712HintContext;
};

/** The text of the hint of a value, when it has one */
interface HintRenderer {
  getDomainHint: (key: string) => string | undefined;
  getFieldHint: (context: FieldContext, value: unknown) => string | undefined;
}

/** The struct field a rendered value belongs to */
interface FieldContext {
  typeName: string;
  field: Eip712Field;
  struct: Record<string, unknown>;
}

function parseEip712ArrayType(type: string): { elementType: string } | undefined {
  const lastOpen = type.lastIndexOf('[');
  if (lastOpen === -1 || !type.endsWith(']')) return undefined;
  const suffix = type.slice(lastOpen);
  if (!/^\[\d*\]$/.test(suffix)) return undefined;
  return { elementType: type.slice(0, lastOpen) };
}

function isEip712PrimitiveType(type: string): boolean {
  if (type === 'bytes' || type === 'string') return true;
  if (type === 'address' || type === 'bool') return true;
  if (/^bytes([1-9]|[12][0-9]|3[0-2])$/.test(type)) return true;
  if (/^u?int(\d{1,3})?$/.test(type)) return true;
  return false;
}

function formatEip712Scalar(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'object' && !value) return '';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

function formatEip712Hint(lang: LangFn, hint: Eip712Hint): string {
  switch (hint.kind) {
    case 'network':
      return hint.isTestnet ? `${getChainTitle(hint.chain)} Testnet` : getChainTitle(hint.chain);
    case 'token':
      return hint.symbol;
    case 'amount':
      return formatCurrencyExact(hint.amount, hint.symbol);
    case 'unlimited':
      return lang('Unlimited');
    case 'time':
      return formatEip712HintTime(lang.code ?? 'en', hint.timestamp);
    case 'noExpiry':
      return lang('No expiry');
    case 'ownAddress':
      return lang('Your address');
    case 'name':
      return hint.name;
  }
}

/** The full date with the year and how far it is from now, so that a past time is never read as a coming one */
export function formatEip712HintTime(langCode: string, timestamp: number, now = Date.now()) {
  let formatters = timeFormattersByLangCode.get(langCode);
  if (!formatters) {
    formatters = {
      date: new Intl.DateTimeFormat(langCode, {
        year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
      }),
      relative: new Intl.RelativeTimeFormat(langCode),
    };
    timeFormattersByLangCode.set(langCode, formatters);
  }

  const distance = timestamp - now;
  const [unit, unitSize] = RELATIVE_TIME_UNITS.find(([, size]) => Math.abs(distance) >= size) ?? ['second', SECOND];
  // Less than a second still counts as one, so that a time that is not now never reads as zero away
  const count = Math.trunc(distance / unitSize) || Math.sign(distance);

  return `${formatters.date.format(timestamp)}, ${formatters.relative.format(count, unit)}`;
}

function buildHintRenderer(
  typedData: Pick<Eip712TypedData, 'domain' | 'types' | 'primaryType'>,
  hintContext: Eip712HintContext,
  lang: LangFn,
): HintRenderer | undefined {
  // A hint is optional and the signed values are not: a failure here must leave the values on screen
  function safely(getHint: () => Eip712Hint | undefined) {
    try {
      const hint = getHint();

      return hint && formatEip712Hint(lang, hint);
    } catch {
      return undefined;
    }
  }

  try {
    const resolver = createWalletEip712HintResolver(typedData, hintContext);

    return {
      getDomainHint: (key) => safely(() => resolver.getDomainHint(key)),
      getFieldHint: ({ typeName, field, struct }, value) => (
        safely(() => resolver.getFieldHint(typeName, field, value, struct))
      ),
    };
  } catch {
    return undefined;
  }
}

function renderEip712Scalar(value: unknown, hint: string | undefined): TeactNode {
  const text = formatEip712Scalar(value);
  if (!hint) return text;

  return (
    <>
      {text}
      {' '}
      <SignDataHint>{hint}</SignDataHint>
    </>
  );
}

function renderEip712LeafUnknown(value: unknown): TeactNode {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return (
      <SignDataStruct>
        {Object.keys(value as Record<string, unknown>).sort().map((key) => (
          <SignDataFieldRow key={key} name={key}>
            {renderEip712LeafUnknown((value as Record<string, unknown>)[key])}
          </SignDataFieldRow>
        ))}
      </SignDataStruct>
    );
  }
  if (Array.isArray(value)) {
    return (
      <div className={styles.array}>
        {value.map((item, index) => (
          <div key={index} className={styles.arrayItem}>
            <span className={styles.arrayIndex}>{`[${index}]`}</span>
            <div className={styles.fieldValue}>{renderEip712LeafUnknown(item)}</div>
          </div>
        ))}
      </div>
    );
  }
  return formatEip712Scalar(value);
}

function renderEip712Value(
  value: unknown,
  solidityType: string,
  types: Eip712TypeDefinitions,
  depth: number,
  keyPrefix: string,
  hints?: HintRenderer,
  fieldContext?: FieldContext,
): TeactNode {
  if (depth > MAX_EIP712_DEPTH) {
    return formatEip712Scalar(value);
  }

  const arrayInfo = parseEip712ArrayType(solidityType);
  if (arrayInfo) {
    const { elementType } = arrayInfo;
    const items = Array.isArray(value) ? value : [];
    const itemContext = fieldContext && {
      ...fieldContext, field: { name: fieldContext.field.name, type: elementType },
    };

    return (
      <div className={styles.array}>
        {items.map((item, index) => (
          <div key={`${keyPrefix}-${index}`} className={styles.arrayItem}>
            <span className={styles.arrayIndex}>{`[${index}]`}</span>
            <div className={styles.fieldValue}>
              {renderEip712Value(item, elementType, types, depth + 1, `${keyPrefix}-${index}`, hints, itemContext)}
            </div>
          </div>
        ))}
      </div>
    );
  }

  const structFields = types[solidityType];
  if (structFields?.length && value && typeof value === 'object' && !Array.isArray(value)) {
    return renderEip712Struct(value as Record<string, unknown>, solidityType, types, depth, keyPrefix, hints);
  }

  if (isEip712PrimitiveType(solidityType)) {
    return renderEip712Scalar(value, fieldContext && hints?.getFieldHint(fieldContext, value));
  }

  if (value && typeof value === 'object') {
    return renderEip712LeafUnknown(value);
  }

  return formatEip712Scalar(value);
}

function renderEip712Struct(
  obj: Record<string, unknown>,
  typeName: string,
  types: Eip712TypeDefinitions,
  depth: number,
  keyPrefix: string,
  hints?: HintRenderer,
): TeactNode {
  const fields = types[typeName];
  if (!fields?.length) {
    return renderEip712LeafUnknown(obj);
  }

  return (
    <SignDataStruct depth={depth}>
      {fields.map((field) => (
        <SignDataFieldRow key={`${keyPrefix}-${field.name}`} name={field.name}>
          {renderEip712Value(
            obj[field.name], field.type, types, depth + 1, `${keyPrefix}-${field.name}`, hints,
            { typeName, field, struct: obj },
          )}
        </SignDataFieldRow>
      ))}
    </SignDataStruct>
  );
}

function getEip712DomainFieldRank(key: string): number {
  const index = EIP712_DOMAIN_FIELD_ORDER.indexOf(key);
  return index === -1 ? EIP712_DOMAIN_FIELD_ORDER.length : index;
}

/**
 * The `domain` keys that are signed, in their signed order. ethers derives the domain type from `domain` itself:
 * it hashes every key whose value is not `null` or `undefined` and ignores `types.EIP712Domain`.
 */
function getSignedEip712DomainKeys(domain: Record<string, unknown>): string[] {
  return Object.keys(domain)
    // eslint-disable-next-line no-null/no-null -- dApps send JSON, and ethers omits a null domain field
    .filter((key) => domain[key] !== undefined && domain[key] !== null)
    .sort((a, b) => getEip712DomainFieldRank(a) - getEip712DomainFieldRank(b));
}

function renderEip712DomainBlock(domain: Record<string, unknown>, hints?: HintRenderer): TeactNode {
  return (
    <SignDataStruct>
      {getSignedEip712DomainKeys(domain).map((key) => {
        const value = domain[key];
        const hint = typeof value !== 'object' ? hints?.getDomainHint(key) : undefined;

        return (
          <SignDataFieldRow key={`domain-${key}`} name={key}>
            {hint ? renderEip712Scalar(value, hint) : renderEip712LeafUnknown(value)}
          </SignDataFieldRow>
        );
      })}
    </SignDataStruct>
  );
}

function renderEip712MessageBlock(
  message: Record<string, unknown>,
  primaryType: string,
  types: Eip712TypeDefinitions,
  hints?: HintRenderer,
): TeactNode {
  if (types[primaryType]?.length) {
    return renderEip712Struct(message, primaryType, types, 0, 'message', hints);
  }
  return renderEip712LeafUnknown(message);
}

function Eip712TypedDataView({
  domain, types, primaryType, message, hintContext,
}: Eip712TypedDataViewProps) {
  const lang = useLang();

  const hints = useMemo(() => (
    hintContext && buildHintRenderer({ domain, types, primaryType }, hintContext, lang)
  ), [domain, types, primaryType, hintContext, lang]);

  return (
    <>
      <SignDataLabel>{lang('EIP-712 typed data')}</SignDataLabel>
      <SignDataLabel>{lang('Primary type')}</SignDataLabel>
      <SignDataPayloadField isText>
        {primaryType}
      </SignDataPayloadField>

      <SignDataStructuredBlock label={lang('EIP-712 domain')} isExpanded>
        {renderEip712DomainBlock(domain, hints)}
      </SignDataStructuredBlock>

      <SignDataStructuredBlock label={lang('Message')} isExpanded isText>
        {renderEip712MessageBlock(message, primaryType, types, hints)}
      </SignDataStructuredBlock>
    </>
  );
}

export default memo(Eip712TypedDataView);
