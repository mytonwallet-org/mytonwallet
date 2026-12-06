import { Address, Cell } from '@ton/core';

import type { TransactionMessage } from '../chains/ton/toncenter/types';
import type { ApiNetwork } from '../types';

import { parseAccountId } from '../../util/account';
import isMnemonicPrivateKey from '../../util/isMnemonicPrivateKey';
import { buildReserveKeyBinding, isReserveKeyBinding, RESERVE_KEY_OPCODE } from '../chains/ton/reserveKeyBinding';
import { callToncenterV3 } from '../chains/ton/toncenter/other';
import { fetchStoredChainAccount } from '../common/accounts';
import { getMnemonic } from '../common/mnemonic';

const PUBLICATION_PAGE_SIZE = 32;
type IndexedMessage = TransactionMessage & { out_msg_tx_hash?: string };

export async function previewReserveKeyRegistration(network: ApiNetwork, wallet: string, boc: string) {
  const { decodeReserveKeyBinding } = await import('../chains/ton/reserveKeyPreview');
  return decodeReserveKeyBinding(network, wallet, boc);
}

export async function prepareReserveKeyRegistration(accountId: string, enclaveToken: string) {
  const account = await fetchStoredChainAccount(accountId, 'ton');
  const wallet = account.byChain.ton;
  if (wallet.version === 'telegram' || (account.type !== 'ton' && account.type !== 'bip39')) {
    throw new Error('This account does not support reserve keys');
  }
  const words = await getMnemonic(accountId, enclaveToken);
  if (!words || isMnemonicPrivateKey(words)) throw new Error('A recovery phrase is required');
  const { network } = parseAccountId(accountId);
  const { deriveReserveKeyHashes } = await import('../chains/ton/reserveKeys');
  const hashes = await deriveReserveKeyHashes(account.type, words);
  const binding = buildReserveKeyBinding(network, wallet.address, hashes);
  // Only public material leaves the API worker. The wallet signs the self-transfer, not this cell.
  return {
    address: wallet.address,
    boc: binding.toBoc().toString('base64'),
    bodyHash: binding.hash().toString('base64'),
    mlHash: hashes.ml.toString('hex'),
    slhHash: hashes.slh.toString('hex'),
  };
}

export async function findReserveKeyPublication(accountId: string) {
  const { network } = parseAccountId(accountId);
  const { byChain: { ton } } = await fetchStoredChainAccount(accountId, 'ton');
  const address = Address.parse(ton.address);
  const raw = address.toRawString();
  for (let offset = 0; ; offset += PUBLICATION_PAGE_SIZE) {
    const { messages } = await callToncenterV3<{ messages: IndexedMessage[] }>(network, '/messages', {
      source: raw, destination: raw, direction: 'out', opcode: RESERVE_KEY_OPCODE,
      limit: PUBLICATION_PAGE_SIZE, offset, sort: 'desc',
    });
    for (const msg of messages) {
      if (!msg.out_msg_tx_hash || msg.bounced || !msg.source || !msg.destination) continue;
      try {
        if (!Address.parse(msg.source).equals(address) || !Address.parse(msg.destination).equals(address)) continue;
        const body = Cell.fromBase64(msg.message_content.body);
        const bodyHash = body.hash().toString('base64');
        if (bodyHash === msg.message_content.hash && isReserveKeyBinding(body, network, address)) {
          return { address: ton.address, bodyHash, txHash: msg.out_msg_tx_hash };
        }
      } catch {
        // An invalid message with the same opcode must not hide an older publication.
      }
    }
    if (messages.length < PUBLICATION_PAGE_SIZE) return false as const;
  }
}
