import { onIdle } from '../schedulers';

export type SearchFieldKind =
  | 'identifier'
  | 'address'
  | 'domain'
  | 'symbol'
  | 'title'
  | 'alias'
  | 'url'
  | 'keyword'
  | 'description';

export interface SearchField {
  kind: SearchFieldKind;
  value: string;
  /** Lets an `identifier`, `address` or `domain` field also match a query it contains, starting from this length */
  minSubstringLength?: number;
}

export type SearchFieldValue = [value: string | undefined, kind: SearchFieldKind];

export interface SearchDocument<T> {
  id: string;
  typePriority: number;
  /** Breaks ties between equally relevant documents of the same type priority */
  balanceValue?: number;
  /** Normalized field values are cached by this array, so keep the same array between searches */
  fields: SearchField[];
  payload: T;
}

export interface SearchHit<T> {
  document: SearchDocument<T>;
  matchKind: MatchKind;
  fieldKind: SearchFieldKind;
  group: RelevanceGroup;
  matchedTermCount: number;
  wordMatchCount: number;
  /** Every query word matches a whole word or a word prefix. Phrase and identifier matches cover every word. */
  isEveryWordMatched: boolean;
}

// Ranking weights in this file are only compared with each other, so only their order matters.
// Equal weights, such as `symbol` and `title` in `FIELD_PRIORITY`, rank as ties.
export enum MatchKind {
  Fuzzy = 100,
  Substring = 200,
  WordPrefix = 300,
  ExactWord = 400,
  PhrasePrefix = 500,
  ExactPhrase = 600,
  ExactIdentifier = 700,
}

export enum RelevanceGroup {
  Weak,
  Partial,
  Term,
  Phrase,
  ExactName,
  ExactIdentifier,
}

interface NormalizedText {
  phrases: string[];
  /** Each term lists its spellings: the original one and, for Cyrillic text, the transliterated one */
  terms: string[][];
}

interface NormalizedValue {
  text: NormalizedText;
  identifier: string;
}

interface PreparedField extends NormalizedValue {
  kind: SearchFieldKind;
  minSubstringLength?: number;
}

const EMPTY_TEXT: NormalizedText = { phrases: [], terms: [] };

interface SearchQuery extends NormalizedValue {
  isMultiword: boolean;
  isExactIdentifierRequired: boolean;
}

interface MatchCandidate {
  kind: MatchKind;
  fieldKind: SearchFieldKind;
}

interface FieldsMatch {
  match: MatchCandidate;
  matchedTermCount: number;
  wordMatchCount: number;
}

const FIELD_PRIORITY: Record<SearchFieldKind, number> = {
  identifier: 900,
  address: 850,
  domain: 800,
  symbol: 700,
  title: 700,
  alias: 500,
  url: 400,
  keyword: 300,
  description: 100,
};
const EXACT_FIELD_KINDS = new Set<SearchFieldKind>(['identifier', 'address', 'domain']);
const NAME_FIELD_KINDS = new Set<SearchFieldKind>(['symbol', 'title', 'alias']);
const WEAK_FIELD_KINDS = new Set<SearchFieldKind>(['keyword', 'description']);

const MIN_SUBSTRING_LENGTH = 2;
const MIN_FUZZY_LENGTH = 4;
const LEADING_GRAM_LENGTH = 2;
const LONG_IDENTIFIER_QUERY_MIN_LENGTH = 24;
const NORMALIZED_VALUE_CACHE_MAX_SIZE = 20_000;
const IDLE_PREPARATION_SLICE_MS = 4;

const COMBINING_MARK_REGEX = /\p{Mn}/gu;
const NON_WORD_REGEX = /[^\p{L}\p{M}\p{N}]+/u;
const NON_ASCII_REGEX = /\P{ASCII}/u;
const WHITESPACE_REGEX = /\s/;
const CYRILLIC_REGEX = /[а-яєіґ]/g;
// Tether writes the T of its tickers with the tugrik sign (`USD₮`), which is not a letter, while users type a T
const TUGRIK_SIGN_REGEX = /₮/g;

// Only Cyrillic is transliterated: JS has no ICU transliterator for other scripts
const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ж: 'z',
  з: 'z',
  и: 'i',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'c',
  ч: 'c',
  ш: 's',
  щ: 's',
  ъ: 'ʺ',
  ы: 'y',
  ь: 'ʹ',
  э: 'e',
  ю: 'u',
  я: 'a',
  є: 'e',
  і: 'i',
  ґ: 'g',
};

const STOP_WORDS = new Set([
  'a', 'an', 'are', 'as', 'at', 'be', 'by', 'can', 'could', 'do', 'does',
  'for', 'from', 'how', 'i', 'in', 'is', 'it', 'of', 'on', 'or', 'the',
  'to', 'was', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'with',
  'а', 'в', 'во', 'для', 'и', 'из', 'как', 'какие', 'какой', 'когда',
  'кто', 'ли', 'на', 'о', 'об', 'от', 'по', 'почему', 'с', 'со',
  'такое', 'у', 'что', 'это',
].map(normalizeIdentifier));

// Data updates, such as token price updates, replace documents but repeat their field values, so each value is
// normalized once. The values of documents gone since pile up, so each cache starts over once it is full.
const normalizedTextCache = new Map<string, NormalizedText>();
const normalizedIdentifierCache = new Map<string, string>();
const preparedFieldsCache = new WeakMap<SearchField[], PreparedField[]>();

/**
 * Filters documents by the query and sorts the hits from the most relevant one,
 * with an approach inspired by the iOS Universal Search (`UniversalSearchEngine`)
 */
export function searchDocuments<T>(
  documents: SearchDocument<T>[],
  query: string,
  compareHits: (a: SearchHit<T>, b: SearchHit<T>) => number = compareSearchHits,
): SearchHit<T>[] {
  const searchQuery = prepareQuery(query);
  if (!searchQuery.text.terms.length) return [];

  const leadingGrams = searchQuery.text.terms.flat().map((spelling) => spelling.slice(0, LEADING_GRAM_LENGTH));
  let hits = findHits(
    documents.filter(({ fields }) => getPreparedFields(fields).some((field) => getHasAnyGram(field, leadingGrams))),
    searchQuery,
  );

  // A typo in the leading characters escapes the gram filter, so typo recovery scans every document
  if (!hits.length && !searchQuery.isExactIdentifierRequired && getHasFuzzyTerm(searchQuery)) {
    hits = findHits(documents, searchQuery);
  }

  return hits.sort((a, b) => compareHits(b, a));
}

/**
 * Prepares the fields of the documents for search in idle time, a few milliseconds at a time, so a search that comes
 * later finds them prepared. Returns the function that stops it.
 */
export function prepareDocumentsWhenIdle(documents: SearchDocument<unknown>[]) {
  let index = 0;
  let isStopped = false;

  function prepareSlice() {
    if (isStopped) return;

    const endTime = performance.now() + IDLE_PREPARATION_SLICE_MS;
    while (index < documents.length && performance.now() < endTime) {
      getPreparedFields(documents[index++].fields);
    }

    if (index < documents.length) requestIdleSlice(prepareSlice);
  }

  requestIdleSlice(prepareSlice);

  return () => {
    isStopped = true;
  };
}

// Without `requestIdleCallback`, as in Safari, `onIdle` runs the callback in a microtask, and every slice would run
// in one go. A timeout lets the browser render and handle input between the slices.
function requestIdleSlice(callback: NoneToVoidFunction) {
  if (!self.requestIdleCallback) {
    setTimeout(callback);
    return;
  }

  onIdle(callback);
}

/** Returns a positive number when `a` ranks above `b` */
export function compareSearchHits(a: SearchHit<unknown>, b: SearchHit<unknown>) {
  return a.group - b.group
    || a.wordMatchCount - b.wordMatchCount
    || a.matchedTermCount - b.matchedTermCount
    || a.matchKind - b.matchKind
    || a.document.typePriority - b.document.typePriority
    || (a.document.balanceValue ?? 0) - (b.document.balanceValue ?? 0)
    || FIELD_PRIORITY[a.fieldKind] - FIELD_PRIORITY[b.fieldKind]
    || Number(a.document.id < b.document.id) - Number(a.document.id > b.document.id);
}

/** The fields of a document from its values, without the empty ones */
export function buildSearchFields(values: SearchFieldValue[]) {
  const fields: SearchField[] = [];
  for (const [value, kind] of values) {
    if (value) fields.push({ kind, value });
  }

  return fields;
}

function prepareQuery(query: string): SearchQuery {
  const trimmedQuery = query.trim();
  const text = normalizeText(query);

  return {
    text,
    identifier: normalizeIdentifier(query),
    isMultiword: getHasSeveralWords(text, trimmedQuery),
    isExactIdentifierRequired: getIsLongIdentifierQuery(trimmedQuery),
  };
}

/** Whether the query holds several words separated by whitespace, which makes stop words weaker */
export function getIsMultiwordQuery(query: string) {
  return getHasSeveralWords(normalizeText(query), query.trim());
}

function getHasSeveralWords(text: NormalizedText, trimmedQuery: string) {
  return text.terms.length > 1 && WHITESPACE_REGEX.test(trimmedQuery);
}

/** Long unbroken input is an address or another identifier, so word fragments must not match it */
export function getIsLongIdentifierQuery(query: string) {
  const trimmedQuery = query.trim();

  return trimmedQuery.length >= LONG_IDENTIFIER_QUERY_MIN_LENGTH && !WHITESPACE_REGEX.test(trimmedQuery);
}

function getPreparedFields(fields: SearchField[]) {
  let preparedFields = preparedFieldsCache.get(fields);
  if (!preparedFields) {
    preparedFields = prepareFields(fields);
    preparedFieldsCache.set(fields, preparedFields);
  }

  return preparedFields;
}

// An identifier, address or domain field matches only as a whole, by its identifier, and any other field only by its
// words, so each field gets only the form it matches by. The gram filter finds the leading grams of the query, which
// are letters and digits, in either form. Only transliteration adds grams to the words of an identifier, so the words
// of a non-ASCII one are kept for the filter.
function prepareFields(fields: SearchField[]) {
  const preparedFields: PreparedField[] = [];
  for (const { kind, value, minSubstringLength } of fields) {
    const trimmedValue = value.trim();
    if (!trimmedValue) continue;

    if (EXACT_FIELD_KINDS.has(kind)) {
      const text = NON_ASCII_REGEX.test(trimmedValue) ? getNormalizedText(trimmedValue) : EMPTY_TEXT;
      preparedFields.push({ kind, minSubstringLength, text, identifier: getNormalizedIdentifier(trimmedValue) });
    } else {
      preparedFields.push({ kind, minSubstringLength, text: getNormalizedText(trimmedValue), identifier: '' });
    }
  }

  return preparedFields;
}

function getHasAnyGram(field: PreparedField, grams: string[]) {
  return grams.some((gram) => (
    field.identifier.includes(gram) || field.text.phrases.some((phrase) => phrase.includes(gram))
  ));
}

function getHasFuzzyTerm(query: SearchQuery) {
  return query.text.terms.some((term) => (
    !getIsStopWord(term, query) && term.some((spelling) => spelling.length >= MIN_FUZZY_LENGTH)
  ));
}

function findHits<T>(documents: SearchDocument<T>[], query: SearchQuery) {
  const termCount = query.text.terms.length;
  const hits: SearchHit<T>[] = [];
  for (const document of documents) {
    const fieldsMatch = matchFields(getPreparedFields(document.fields), query);
    if (!fieldsMatch) continue;

    const { match, matchedTermCount, wordMatchCount } = fieldsMatch;
    hits.push({
      document,
      matchKind: match.kind,
      fieldKind: match.fieldKind,
      group: getRelevanceGroup(match),
      matchedTermCount,
      wordMatchCount,
      isEveryWordMatched: wordMatchCount === termCount,
    });
  }

  return hits;
}

function matchFields(fields: PreparedField[], query: SearchQuery): FieldsMatch | undefined {
  const identifierField = fields.find((field) => (
    EXACT_FIELD_KINDS.has(field.kind) && field.identifier === query.identifier
  ));
  if (identifierField) {
    return buildWholeQueryMatch({ kind: MatchKind.ExactIdentifier, fieldKind: identifierField.kind }, query);
  }

  const wholeQueryMatch = findWholeQueryMatch(fields, query);
  // A long unbroken query is usually an address, but it can also be a long name, such as a wallet name. Besides an
  // exact identifier, it finds only a name that starts with it: the name stays found while it is typed, and a pasted
  // address matches no name that merely contains it. A match in a name outranks a match of the same kind in any other
  // field, so the best match is checked.
  if (query.isExactIdentifierRequired) {
    return wholeQueryMatch && wholeQueryMatch.kind >= MatchKind.PhrasePrefix
      && NAME_FIELD_KINDS.has(wholeQueryMatch.fieldKind)
      ? buildWholeQueryMatch(wholeQueryMatch, query)
      : undefined;
  }
  if (wholeQueryMatch && getRelevanceGroup(wholeQueryMatch) >= RelevanceGroup.Phrase) {
    return buildWholeQueryMatch(wholeQueryMatch, query);
  }

  const termMatches: MatchCandidate[] = [];
  let wordMatchCount = 0;
  let hasMeaningfulMatch = false;
  for (const term of query.text.terms) {
    const isStopWord = getIsStopWord(term, query);
    const termMatch = findTermMatch(term, fields, isStopWord);
    if (!termMatch) continue;

    termMatches.push(termMatch.match);
    if (termMatch.hasWordMatch) wordMatchCount += 1;
    hasMeaningfulMatch ||= !isStopWord;
  }

  const strongestMatch = hasMeaningfulMatch ? termMatches.reduce(pickBetterCandidate) : undefined;
  // Keyword phrases and identifier fragments must not mask stronger word matches in names
  if (wholeQueryMatch && (!strongestMatch || compareCandidates(strongestMatch, wholeQueryMatch) < 0)) {
    return buildWholeQueryMatch(wholeQueryMatch, query);
  }
  if (!strongestMatch) return undefined;

  return { match: strongestMatch, matchedTermCount: termMatches.length, wordMatchCount };
}

function buildWholeQueryMatch(match: MatchCandidate, query: SearchQuery): FieldsMatch {
  const termCount = query.text.terms.length;

  return {
    match,
    matchedTermCount: termCount,
    wordMatchCount: match.kind >= MatchKind.WordPrefix ? termCount : 0,
  };
}

function findWholeQueryMatch(fields: PreparedField[], query: SearchQuery) {
  let best: MatchCandidate | undefined;
  for (const field of fields) {
    if (EXACT_FIELD_KINDS.has(field.kind)) {
      if (getIsIdentifierFragment(field, query)) {
        best = pickBetterCandidate(best, { kind: MatchKind.Substring, fieldKind: field.kind });
      }
      continue;
    }

    for (const queryPhrase of query.text.phrases) {
      for (const fieldPhrase of field.text.phrases) {
        let kind: MatchKind | undefined;
        if (fieldPhrase === queryPhrase) {
          kind = MatchKind.ExactPhrase;
        } else if (fieldPhrase.startsWith(queryPhrase)) {
          kind = MatchKind.PhrasePrefix;
        }

        if (kind) {
          best = pickBetterCandidate(best, { kind, fieldKind: field.kind });
        }
      }
    }
  }

  return best;
}

function getIsIdentifierFragment({ identifier, minSubstringLength }: PreparedField, query: SearchQuery) {
  return minSubstringLength !== undefined
    && query.identifier.length >= minSubstringLength
    && identifier.includes(query.identifier);
}

function findTermMatch(term: string[], fields: PreparedField[], isExactWordRequired: boolean) {
  let best: MatchCandidate | undefined;
  let hasWordMatch = false;
  for (const field of fields) {
    if (EXACT_FIELD_KINDS.has(field.kind)) continue;

    for (const querySpelling of term) {
      for (const fieldTerm of field.text.terms) {
        for (const fieldSpelling of fieldTerm) {
          const kind = getMatchKind(querySpelling, fieldSpelling, isExactWordRequired);
          if (!kind) continue;

          hasWordMatch ||= kind >= MatchKind.WordPrefix;
          best = pickBetterCandidate(best, { kind, fieldKind: field.kind });
        }
      }
    }
  }

  return best && { match: best, hasWordMatch };
}

function getMatchKind(query: string, candidate: string, isExactWordRequired: boolean) {
  if (candidate === query) return MatchKind.ExactWord;
  if (isExactWordRequired) return undefined;
  if (candidate.startsWith(query)) return MatchKind.WordPrefix;
  if (query.length >= MIN_SUBSTRING_LENGTH && candidate.includes(query)) return MatchKind.Substring;
  if (
    query.length >= MIN_FUZZY_LENGTH
    && candidate.length >= MIN_FUZZY_LENGTH
    && getIsOneEditAway(query, candidate)
  ) {
    return MatchKind.Fuzzy;
  }

  return undefined;
}

function getIsStopWord(term: string[], query: SearchQuery) {
  return query.isMultiword && STOP_WORDS.has(term[0]);
}

function pickBetterCandidate(best: MatchCandidate | undefined, candidate: MatchCandidate) {
  return !best || compareCandidates(candidate, best) > 0 ? candidate : best;
}

function compareCandidates(a: MatchCandidate, b: MatchCandidate) {
  return getRelevanceGroup(a) - getRelevanceGroup(b)
    || a.kind - b.kind
    || FIELD_PRIORITY[a.fieldKind] - FIELD_PRIORITY[b.fieldKind];
}

function getRelevanceGroup({ kind, fieldKind }: MatchCandidate) {
  if (kind === MatchKind.ExactIdentifier) return RelevanceGroup.ExactIdentifier;
  if (WEAK_FIELD_KINDS.has(fieldKind)) return RelevanceGroup.Weak;

  switch (kind) {
    case MatchKind.ExactPhrase:
      return RelevanceGroup.ExactName;
    case MatchKind.PhrasePrefix:
      return RelevanceGroup.Phrase;
    case MatchKind.ExactWord:
    case MatchKind.WordPrefix:
      return RelevanceGroup.Term;
    default:
      return RelevanceGroup.Partial;
  }
}

/** Whether one substitution, insertion or deletion turns one string into the other */
function getIsOneEditAway(left: string, right: string) {
  if (Math.abs(left.length - right.length) > 1) return false;

  let index = 0;
  while (index < left.length && left[index] === right[index]) index++;

  const leftTail = left.slice(index + 1);
  const rightTail = right.slice(index + 1);

  return leftTail === rightTail || leftTail === right.slice(index) || left.slice(index) === rightTail;
}

function getNormalizedText(value: string) {
  let text = normalizedTextCache.get(value);
  if (!text) {
    text = normalizeText(value);
    if (normalizedTextCache.size >= NORMALIZED_VALUE_CACHE_MAX_SIZE) normalizedTextCache.clear();
    normalizedTextCache.set(value, text);
  }

  return text;
}

function getNormalizedIdentifier(value: string) {
  let identifier = normalizedIdentifierCache.get(value);
  if (identifier === undefined) {
    identifier = normalizeIdentifier(value);
    if (normalizedIdentifierCache.size >= NORMALIZED_VALUE_CACHE_MAX_SIZE) normalizedIdentifierCache.clear();
    normalizedIdentifierCache.set(value, identifier);
  }

  return identifier;
}

function normalizeText(value: string): NormalizedText {
  const canonical = normalizeWords(value);
  if (!canonical) return { phrases: [], terms: [] };

  return {
    phrases: buildSpellings(canonical),
    terms: canonical.split(' ').map(buildSpellings),
  };
}

function buildSpellings(value: string) {
  const transliterated = NON_ASCII_REGEX.test(value)
    ? normalizeWords(value.replace(CYRILLIC_REGEX, (char) => CYRILLIC_TO_LATIN[char]))
    : undefined;

  return transliterated && transliterated !== value ? [value, transliterated] : [value];
}

function normalizeIdentifier(value: string) {
  return normalizeSearchText(value).trim();
}

function normalizeWords(value: string) {
  return normalizeSearchText(value).split(NON_WORD_REGEX).filter(Boolean).join(' ');
}

/**
 * Lowercases the text and removes diacritics and character width differences. The tugrik sign becomes a T, and
 * everything else is kept.
 */
export function normalizeSearchText(value: string) {
  return value
    .normalize('NFKD')
    .replace(COMBINING_MARK_REGEX, '')
    .normalize('NFC')
    .replace(TUGRIK_SIGN_REGEX, 't')
    .toLowerCase();
}
