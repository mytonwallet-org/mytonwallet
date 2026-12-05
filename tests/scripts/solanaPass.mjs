import {
  getBase58Encoder, getCompiledTransactionMessageDecoder, getCompiledTransactionMessageEncoder, getTransactionDecoder,
  getTransactionEncoder,
} from '@solana/kit';

import { readIsPassDry, readList, readUnits } from './passLimits.mjs';

const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';
const ASSOCIATED_TOKEN_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const MEMO_PROGRAMS = new Set([
  'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
  'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo',
]);

const SYSTEM_TRANSFER = 2;
const SYSTEM_TRANSFER_SIZE = 12;
const COMPUTE_UNIT_LIMIT = 2;
const COMPUTE_UNIT_LIMIT_SIZE = 5;
const COMPUTE_UNIT_PRICE = 3;
const COMPUTE_UNIT_PRICE_SIZE = 9;
const ATA_CREATE_IDEMPOTENT = 1;
const ATA_PAYER_INDEX = 0;
const ATA_ACCOUNT_INDEX = 1;
const ATA_OWNER_INDEX = 2;
const ATA_MINT_INDEX = 3;
const ATA_SYSTEM_PROGRAM_INDEX = 4;
const ATA_TOKEN_PROGRAM_INDEX = 5;
// The rent-exempt minimum of a 165-byte account of the original token program
const TOKEN_ACCOUNT_RENT_LAMPORTS = 2_039_280n;
const TOKEN_TRANSFER = 3;
const TOKEN_TRANSFER_SIZE = 9;
const TOKEN_TRANSFER_DESTINATION_INDEX = 1;
const TOKEN_TRANSFER_AUTHORITY_INDEX = 2;
const TOKEN_TRANSFER_CHECKED = 12;
const TOKEN_TRANSFER_CHECKED_SIZE = 10;
const TOKEN_TRANSFER_CHECKED_MINT_INDEX = 1;
const TOKEN_TRANSFER_CHECKED_AUTHORITY_INDEX = 3;
const TOKEN_AMOUNT_OFFSET = 1;
// A transaction without a limit instruction gets at most this many units per instruction, up to the cap per transaction
const DEFAULT_UNITS_PER_INSTRUCTION = 200_000n;
const MAX_UNITS_PER_TRANSACTION = 1_400_000n;
const MICRO_LAMPORTS_PER_LAMPORT = 1_000_000n;
const LAMPORTS_PER_SIGNATURE = 5000n;

/**
 * Reads the limits under which Solana broadcasts from one wallet reach mainnet, or `undefined` when nothing may pass.
 * The wallet comes from `BROADCAST_GUARD_PASS_SOLANA_FROM` or, with `BROADCAST_GUARD_PASS_SOLANA=1`, from the first
 * `POST /pass` that names the `solana` chain; until then, nothing passes. With `BROADCAST_GUARD_PASS_SOLANA_DRY=1` or
 * `BROADCAST_GUARD_PASS_TON_DRY=1` it decides as usual but sends nothing. `maxLamports` caps the lamports one broadcast
 * transfers or pays as token account rent, `maxTokenUnits` the sum of its token transfers in the tokens' own smallest
 * units, and `maxFeeLamports` its signature and priority fees; an unset token or fee cap allows none. Only the mints in
 * `BROADCAST_GUARD_PASS_SOLANA_MINTS` pass.
 */
export function getPassSolanaPolicy(env) {
  if (!env.BROADCAST_GUARD_PASS_SOLANA_FROM && env.BROADCAST_GUARD_PASS_SOLANA !== '1') return undefined;

  const maxCount = Number(env.BROADCAST_GUARD_PASS_SOLANA_MAX_COUNT);
  if (!Number.isInteger(maxCount) || maxCount < 1) {
    throw new Error('BROADCAST_GUARD_PASS_SOLANA_MAX_COUNT must be a positive integer');
  }
  if (!/^\d+$/.test(env.BROADCAST_GUARD_PASS_SOLANA_MAX_LAMPORTS ?? '')) {
    throw new Error('BROADCAST_GUARD_PASS_SOLANA_MAX_LAMPORTS must be a number of lamports');
  }

  return {
    from: env.BROADCAST_GUARD_PASS_SOLANA_FROM ? readSolanaAddress(env.BROADCAST_GUARD_PASS_SOLANA_FROM) : undefined,
    maxLamports: BigInt(env.BROADCAST_GUARD_PASS_SOLANA_MAX_LAMPORTS),
    maxTokenUnits: readUnits(env.BROADCAST_GUARD_PASS_SOLANA_MAX_TOKEN_UNITS),
    maxFeeLamports: readUnits(env.BROADCAST_GUARD_PASS_SOLANA_MAX_FEE_LAMPORTS),
    mints: new Set(readList(env.BROADCAST_GUARD_PASS_SOLANA_MINTS).map(readSolanaAddress)),
    maxCount,
    isDry: readIsPassDry(env, 'BROADCAST_GUARD_PASS_SOLANA_DRY'),
  };
}

export function readSolanaAddress(value) {
  if (typeof value !== 'string' || getBase58Encoder().encode(value).length !== 32) {
    throw new Error(`Not a Solana address: ${value}`);
  }
  return value;
}

// The fee payer, or `undefined` when the bytes do not read as a transaction
export function readSolanaFeePayer(bytes) {
  try {
    const transaction = getTransactionDecoder().decode(bytes);
    return getCompiledTransactionMessageDecoder().decode(transaction.messageBytes).staticAccounts[0];
  } catch {
    return undefined;
  }
}

/**
 * Reads what a signed transaction spends from `from`: the lamports it transfers or pays as token account rent, the sum
 * of its token transfers and its fee.
 * Returns `undefined` when the transaction does anything else: another fee payer, bytes past the transaction, address
 * lookup tables, a program other than system transfers, compute budget, memos, and, under the original token program,
 * transfers of the `mints` the wallet authorizes and the idempotent creation of the wallet's own account, or an
 * instruction whose data does not read.
 */
export function readSolanaSpend(bytes, from, mints) {
  const message = decodeExactMessage(bytes);
  if (!message || message.addressTableLookups?.length) return undefined;

  const accounts = message.staticAccounts;
  if (accounts[0] !== from) return undefined;

  let lamports = 0n;
  let tokenUnits = 0n;
  let unitLimit;
  let microLamportsPerUnit;
  // A plain token transfer names no mint, so its destination must be an account this transaction creates for a mint
  const createdTokenAccounts = new Set();
  const plainTransferDestinations = [];
  let hasTokenTransfer = false;
  for (const instruction of message.instructions) {
    const program = accounts[instruction.programAddressIndex];
    const data = instruction.data ?? new Uint8Array();
    const accountAt = (index) => accounts[instruction.accountIndices?.[index]];
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

    if (MEMO_PROGRAMS.has(program)) continue;

    if (program === COMPUTE_BUDGET_PROGRAM) {
      // A second limit or price fails the transaction, so the guard refuses it
      if (data[0] === COMPUTE_UNIT_LIMIT && data.length === COMPUTE_UNIT_LIMIT_SIZE && unitLimit === undefined) {
        unitLimit = BigInt(view.getUint32(1, true));
        continue;
      }
      if (data[0] === COMPUTE_UNIT_PRICE && data.length === COMPUTE_UNIT_PRICE_SIZE
        && microLamportsPerUnit === undefined) {
        microLamportsPerUnit = view.getBigUint64(1, true);
        continue;
      }
      return undefined;
    }

    if (program === SYSTEM_PROGRAM) {
      if (data.length !== SYSTEM_TRANSFER_SIZE || view.getUint32(0, true) !== SYSTEM_TRANSFER) return undefined;
      if (accountAt(0) !== from) return undefined;
      lamports += view.getBigUint64(4, true);
      continue;
    }

    // The associated token program checks that the account derives from the owner, mint and token program it names
    // and, when the account exists, that it holds that mint for that owner. A Token-2022 account may need more rent
    // than `TOKEN_ACCOUNT_RENT_LAMPORTS` and its transfers may run hooks, so only the original token program passes.
    if (program === ASSOCIATED_TOKEN_PROGRAM) {
      const isOwnTokenAccount = data.length === 1 && data[0] === ATA_CREATE_IDEMPOTENT
        && accountAt(ATA_PAYER_INDEX) === from && accountAt(ATA_OWNER_INDEX) === from
        && accountAt(ATA_SYSTEM_PROGRAM_INDEX) === SYSTEM_PROGRAM
        && accountAt(ATA_TOKEN_PROGRAM_INDEX) === TOKEN_PROGRAM
        && mints.has(accountAt(ATA_MINT_INDEX));
      if (!isOwnTokenAccount) return undefined;
      createdTokenAccounts.add(accountAt(ATA_ACCOUNT_INDEX));
      lamports += TOKEN_ACCOUNT_RENT_LAMPORTS;
      continue;
    }

    if (program === TOKEN_PROGRAM) {
      if (data[0] === TOKEN_TRANSFER && data.length === TOKEN_TRANSFER_SIZE) {
        if (accountAt(TOKEN_TRANSFER_AUTHORITY_INDEX) !== from) return undefined;
        plainTransferDestinations.push(accountAt(TOKEN_TRANSFER_DESTINATION_INDEX));
      } else if (data[0] === TOKEN_TRANSFER_CHECKED && data.length === TOKEN_TRANSFER_CHECKED_SIZE) {
        if (accountAt(TOKEN_TRANSFER_CHECKED_AUTHORITY_INDEX) !== from) return undefined;
        if (!mints.has(accountAt(TOKEN_TRANSFER_CHECKED_MINT_INDEX))) return undefined;
      } else {
        return undefined;
      }
      tokenUnits += view.getBigUint64(TOKEN_AMOUNT_OFFSET, true);
      hasTokenTransfer = true;
      continue;
    }

    return undefined;
  }

  if (createdTokenAccounts.size && !hasTokenTransfer) return undefined;
  if (plainTransferDestinations.some((destination) => !createdTokenAccounts.has(destination))) return undefined;

  const defaultUnits = DEFAULT_UNITS_PER_INSTRUCTION * BigInt(message.instructions.length);
  const units = unitLimit ?? (defaultUnits < MAX_UNITS_PER_TRANSACTION ? defaultUnits : MAX_UNITS_PER_TRANSACTION);
  const priorityMicroLamports = units * (microLamportsPerUnit ?? 0n);
  const priorityLamports = (priorityMicroLamports + MICRO_LAMPORTS_PER_LAMPORT - 1n) / MICRO_LAMPORTS_PER_LAMPORT;
  const feeLamports = LAMPORTS_PER_SIGNATURE * BigInt(message.header.numSignerAccounts) + priorityLamports;

  return { lamports, tokenUnits, feeLamports };
}

// The message, or `undefined` when the bytes do not read as a transaction or carry bytes past it
function decodeExactMessage(bytes) {
  try {
    const transaction = getTransactionDecoder().decode(bytes);
    const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
    const messageBytes = getCompiledTransactionMessageEncoder().encode(message);
    if (!isEqualBytes(messageBytes, transaction.messageBytes)) return undefined;
    if (!isEqualBytes(getTransactionEncoder().encode(transaction), bytes)) return undefined;
    return message;
  } catch {
    return undefined;
  }
}

function isEqualBytes(left, right) {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}
