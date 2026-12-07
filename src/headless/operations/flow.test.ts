import { access, mkdtemp, rm } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ApiTokenWithPrice } from '../../api/types';
import type { ProfilePaths } from '../runtime/paths';
import type { HeadlessRuntime, WalletProfile } from '../runtime/runtime';

import {
  approveOperationCommand,
  confirmOperationCommand,
  executeOperationCommand,
  resolveOperationCommand,
} from '../commands/operations';
import { listContactsCommand } from '../commands/profile';
import { HeadlessError } from '../runtime/errors';
import { UpdateCache } from '../runtime/updateCache';
import { addContact, readContacts, removeContact } from '../stores/contacts';
import { createOwnerProof } from '../stores/ownerProof';
import {
  approveDraft,
  executeDraft,
  getAgentConfirmationBlockers,
  reconcileOperations,
  rejectDraft,
  resolveIndeterminateDraft,
} from './execute';
import { createLedgerStore, getSpends } from './ledger';
import { isLookalikeAddress, prepareTransfer } from './transfer';
import { freezeTrust, updateTrust } from './trust';

jest.mock('../enclave/enclaveHost', () => ({
  withEnclaveToken: (_secret: string, _count: number, operation: (token: string) => Promise<unknown>) => (
    operation('token')
  ),
}));

const OWN = 'UQBMYs40Mu-BiSSZEiUqcDI1cKws-GrDui94Ti1Jc0dhhZy2';
const ANA = 'UQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqEBI';
const STRANGER = 'UQDNMvNuN8Sx_epp2mCM3CgKybUBTpUQDNMvNuN8Sx_eUBTp';
const ANA_LOOKALIKE = `${ANA.slice(0, 4)}XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX${ANA.slice(-4)}`;
const FEE = 5_000_000n;
const BALANCE = 100_000_000_000n;
const OWNER = createOwnerProof('tty');
const WALLET = { accountId: '0-mainnet', network: 'mainnet', secretBackend: 'file' } as WalletProfile;

describe('transfer flow', () => {
  let dir: string;
  let paths: ProfilePaths;
  let runtime: HeadlessRuntime;
  let sdkHandlers: Record<string, jest.Mock>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'transfers-'));
    paths = {
      profile: 'default',
      dir,
      ledgerFile: join(dir, 'ledger.json'),
      trustFile: join(dir, 'trust.json'),
      contactsFile: join(dir, 'contacts.json'),
      claimsDir: join(dir, 'claims'),
      auditFile: join(dir, 'audit.jsonl'),
    } as ProfilePaths;

    const cache = new UpdateCache();
    cache.handleUpdate({
      type: 'updateTokens',
      kind: 'full',
      tokens: {
        'ton:native': {
          tokenId: 'ton:native',
          symbol: 'GRAM',
          name: 'Gram',
          decimals: 9,
          chain: 'ton',
          priceUsd: 2,
          isPriceFromBackend: true,
          isFromBackend: true,
        } as ApiTokenWithPrice,
      },
    });

    sdkHandlers = {
      waitDataPreload: jest.fn().mockResolvedValue(undefined),
      normalizeAddress: jest.fn((_chain: string, _network: string, address: string) => Promise.resolve(address)),
      checkTransactionDraft: jest.fn((_chain: string, options: { toAddress: string }) => Promise.resolve({
        resolvedAddress: options.toAddress,
        explainedFee: { fullFee: { nativeSum: FEE } },
      })),
      submitTransfer: jest.fn().mockResolvedValue({ activityId: 'hash123::local' }),
      fetchWalletNativeBalance: jest.fn().mockResolvedValue(BALANCE),
    };

    runtime = {
      paths,
      cache,
      getSdk: () => ({ call: (name: string, ...args: unknown[]) => sdkHandlers[name](...args) }),
      prepareWallet: () => Promise.resolve(),
      readAddresses: () => Promise.resolve([{ chain: 'ton', address: OWN }]),
      readWalletSecret: () => Promise.resolve('secret'),
      requireWallet: () => Promise.resolve(WALLET),
      formatOwnerCommand: (args: string) => `mywallet ${args}`,
      assertWalletSecretAvailable: () => Promise.resolve(),
    } as unknown as HeadlessRuntime;

    await addContact(paths, { name: 'Ana', chain: 'ton', address: ANA, canonicalAddress: ANA }, OWNER);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function prepare(to: string, amount = '1', idempotencyKey?: string, comment?: string) {
    return prepareTransfer(runtime, WALLET, { asset: 'ton:native', to, amount, idempotencyKey, comment });
  }

  /** A command context as the CLI gives an owner command once the owner confirmed it */
  function createOwnerContext() {
    return {
      runtime, surface: 'cli' as const, ownerProof: OWNER, ownerTerminal: { showPrivately: () => Promise.resolve() },
    };
  }

  async function readSpends() {
    return getSpends(await createLedgerStore(paths).read());
  }

  async function readDraft(draftId: string) {
    return (await createLedgerStore(paths).read()).drafts![draftId];
  }

  async function sendApproved(to: string, amount = '1') {
    const draft = await prepare(to, amount);
    await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });

    return executeDraft(runtime, WALLET, draft.id);
  }

  /** Lets the chain settle after the last send, as if a minute went by */
  async function settleChain() {
    await createLedgerStore(paths).mutate((ledger, now) => {
      for (const draft of Object.values(ledger.drafts)) {
        if (draft.execution?.finishedAt) draft.execution.finishedAt = now - 61_000;
      }
    });
  }

  function setGramPrice(priceUsd: number) {
    runtime.cache.handleUpdate({
      type: 'updateTokens',
      kind: 'full',
      tokens: {
        'ton:native': {
          tokenId: 'ton:native',
          symbol: 'GRAM',
          name: 'Gram',
          decimals: 9,
          chain: 'ton',
          priceUsd,
          isPriceFromBackend: true,
          isFromBackend: true,
        } as ApiTokenWithPrice,
      },
    });
  }

  async function waitForCall(mock: jest.Mock) {
    while (!mock.mock.calls.length) {
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
    }
  }

  it('should wait for an approval in review mode, then send once', async () => {
    const draft = await prepare(ANA);
    expect(draft).toMatchObject({ status: 'awaiting_approval', facts: { contactName: 'Ana', usdValue: 2.02 } });

    await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });
    const sent = await executeDraft(runtime, WALLET, draft.id);

    expect(sent).toMatchObject({ status: 'submitted', execution: { txHash: 'hash123' } });
    expect(sdkHandlers.submitTransfer).toHaveBeenCalledWith('ton', expect.objectContaining({
      toAddress: ANA, amount: 1_000_000_000n, fee: FEE * 125n / 100n, maxFee: FEE * 125n / 100n, enclaveToken: 'token',
    }));
    await expect(access(join(paths.claimsDir, draft.id))).resolves.toBeUndefined();
    expect(await readSpends()).toEqual([expect.objectContaining({ draftId: draft.id, class: 'human' })]);

    // Sending again returns the result instead of a second transfer
    await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({ status: 'submitted' });
    expect(sdkHandlers.submitTransfer).toHaveBeenCalledTimes(1);
  });

  it('should send to the address as resolved, and match contacts in canonical form', async () => {
    // On TON the canonical form is bounceable, which would bounce a transfer to a new wallet back
    const canonicalOf = (address: string) => `EQ${address.slice(2)}`;
    sdkHandlers.normalizeAddress.mockImplementation((_chain: string, _network: string, address: string) => (
      Promise.resolve(canonicalOf(address))
    ));
    // The owner gave the non-bounceable form, which is the one that reaches a wallet not deployed yet
    await addContact(paths, {
      name: 'Bo', chain: 'ton', address: STRANGER, canonicalAddress: canonicalOf(STRANGER),
    }, OWNER);
    const listed = await listContactsCommand.run({ runtime, surface: 'mcp' }, {});
    expect(listed.contacts).toContainEqual(expect.objectContaining({ name: 'Bo', address: STRANGER }));
    expect(listed.contacts[0]).not.toHaveProperty('canonicalAddress');

    const draft = await prepare(STRANGER);
    expect(draft.facts.contactName).toBe('Bo');
    await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });
    await executeDraft(runtime, WALLET, draft.id);

    expect(sdkHandlers.submitTransfer).toHaveBeenCalledWith('ton', expect.objectContaining({ toAddress: STRANGER }));
  });

  it('should send a transfer inside the policy without an approval', async () => {
    await updateTrust(paths, (trust) => {
      trust.mode = 'policy';
    }, OWNER, 'test');

    const draft = await prepare(ANA);
    expect(draft).toMatchObject({ status: 'approved', approval: { channel: 'policy', class: 'auto' } });

    await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({ status: 'submitted' });
    expect(await readSpends()).toEqual([expect.objectContaining({ class: 'auto', usdValue: 2.02 })]);
  });

  it('should not value a transfer at a price of zero, so the limits cannot let it through', async () => {
    await updateTrust(paths, (trust) => {
      trust.mode = 'policy';
    }, OWNER, 'test');
    setGramPrice(0);

    const draft = await prepare(ANA, '50');
    expect(draft.facts.usdValue).toBeUndefined();
    expect(draft).toMatchObject({ status: 'awaiting_approval' });
  });

  it('should value a transfer with the largest fee it may pay, rounded up to the cent', async () => {
    await updateTrust(paths, (trust) => {
      trust.mode = 'policy';
    }, OWNER, 'test');

    // 4.995 GRAM and a fee of up to 0.00625 GRAM, at $2: $10.0025
    const draft = await prepare(ANA, '4.995');

    expect(draft).toMatchObject({ status: 'awaiting_approval', facts: { usdValue: 10.01 } });
    expect(draft.decision.reasons).toContain('Above the policy of $10 per operation');
  });

  it('should hold an automatic transfer whose value rose past the limit since it was prepared', async () => {
    await updateTrust(paths, (trust) => {
      trust.mode = 'policy';
    }, OWNER, 'test');
    const draft = await prepare(ANA, '4.5');
    expect(draft).toMatchObject({ status: 'approved', facts: { usdValue: 9.02 } });

    setGramPrice(4);
    const held = await executeDraft(runtime, WALLET, draft.id);

    expect(held).toMatchObject({ status: 'awaiting_approval', approval: undefined, facts: { usdValue: 18.03 } });
    expect(held.decision.reasons).toContain('Above the policy of $10 per operation');
    expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();
    expect(await readSpends()).toEqual([]);
  });

  it('should not send a transfer the agent confirmed once its value rose past the agent\'s limit', async () => {
    const draft = await prepare(ANA, '9');
    await approveDraft(runtime, draft.id, { channel: 'agentConfirm', class: 'agentConfirm', digest: draft.digest });

    setGramPrice(3);
    const held = await executeDraft(runtime, WALLET, draft.id);

    expect(held).toMatchObject({ status: 'awaiting_approval', facts: { usdValue: 27.02 } });
    expect(held.decision.reasons).toContain('Above the agent confirmation of $20 per operation');
    expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();
  });

  it('should judge whether the agent may confirm a transfer at current prices', async () => {
    const draft = await prepare(ANA, '9');
    setGramPrice(3);

    await expect(getAgentConfirmationBlockers(runtime, draft))
      .resolves.toContain('Above the agent confirmation of $20 per operation');

    await approveDraft(runtime, draft.id, { channel: 'agentConfirm', class: 'agentConfirm', digest: draft.digest });
    const held = await executeDraft(runtime, WALLET, draft.id);
    expect(held).toMatchObject({ status: 'awaiting_approval', facts: { usdValue: 27.02 } });
    setGramPrice(2);

    await expect(getAgentConfirmationBlockers(runtime, held)).resolves.toEqual([]);
  });

  it('should count an automatic transfer at its value when the send started', async () => {
    await updateTrust(paths, (trust) => {
      trust.mode = 'policy';
    }, OWNER, 'test');
    const draft = await prepare(ANA);

    setGramPrice(3);
    await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({ status: 'submitted' });

    // 1 GRAM and a fee of up to 0.00625 GRAM, at $3: $3.01875
    expect(await readSpends()).toEqual([expect.objectContaining({ class: 'auto', usdValue: 3.02 })]);
  });

  it('should send a transfer a person approved even after its value rose past the limits', async () => {
    const draft = await prepare(ANA, '40');
    await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });

    setGramPrice(4);

    await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({ status: 'submitted' });
    expect(await readSpends()).toEqual([expect.objectContaining({ class: 'human' })]);
  });

  it('should refuse an approval given for a different version of the transfer', async () => {
    const draft = await prepare(ANA);

    await expect(approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: 'other' }))
      .rejects.toThrow('changed after it was reviewed');
  });

  it('should ask again when the fee grew past the approved cap', async () => {
    const draft = await prepare(ANA);
    await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });
    sdkHandlers.checkTransactionDraft.mockResolvedValue({
      resolvedAddress: ANA,
      explainedFee: { fullFee: { nativeSum: FEE * 2n } },
    });

    await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({ status: 'superseded' });
    expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();
  });

  it.each(['InsufficientBalance', 'FeeTooHigh'])(
    'should record a transfer the SDK refused before signing with %s as failed and free its budget',
    async (error) => {
      const draft = await prepare(ANA);
      await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });
      sdkHandlers.submitTransfer.mockResolvedValue({ error });

      await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({ status: 'failed' });
      expect(await readSpends()).toEqual([]);
    },
  );

  it('should never guess the outcome of a transfer that failed while sending', async () => {
    const draft = await prepare(ANA);
    await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });
    sdkHandlers.submitTransfer.mockRejectedValue(new Error('socket hang up'));

    await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({ status: 'indeterminate' });
    // It keeps counting against the limits and blocks the chain until the owner resolves it
    expect(await readSpends()).toHaveLength(1);

    const next = await prepare(ANA, '2');
    await approveDraft(runtime, next.id, { channel: 'owner', class: 'human', digest: next.digest });
    await expect(executeDraft(runtime, WALLET, next.id)).rejects.toMatchObject({
      code: 'busy', isRetryable: false, message: expect.stringContaining(`resolve --operation-id ${draft.id}`),
    });

    await resolveIndeterminateDraft(runtime, draft.id, false);
    expect(await readSpends()).toEqual([]);
  });

  it('should keep the chain busy for a minute after a send', async () => {
    await expect(sendApproved(ANA)).resolves.toMatchObject({ status: 'submitted' });

    const next = await prepare(ANA, '2');
    await approveDraft(runtime, next.id, { channel: 'owner', class: 'human', digest: next.digest });
    await expect(executeDraft(runtime, WALLET, next.id)).rejects.toMatchObject({
      code: 'busy', isRetryable: true, message: expect.stringContaining('sent moments ago'),
    });

    await settleChain();
    await expect(executeDraft(runtime, WALLET, next.id)).resolves.toMatchObject({ status: 'submitted' });
  });

  it('should not send a stale approval after the same transfer went out', async () => {
    const stale = await prepare(ANA);
    await approveDraft(runtime, stale.id, { channel: 'owner', class: 'human', digest: stale.digest });
    // The same transfer, approved later and sent first
    const replacement = await prepare(ANA);
    await expect(sendApproved(ANA)).resolves.toMatchObject({ status: 'submitted' });
    await approveDraft(runtime, replacement.id, { channel: 'owner', class: 'human', digest: replacement.digest });
    await settleChain();

    await expect(executeDraft(runtime, WALLET, stale.id)).resolves.toMatchObject({
      status: 'awaiting_approval',
      decision: { reasons: ['The same transfer was sent after this one was approved'] },
    });
    expect(sdkHandlers.submitTransfer).toHaveBeenCalledTimes(1);
  });

  it('should let the owner finish sending a transfer they approved while the chain was busy', async () => {
    await expect(sendApproved(ANA)).resolves.toMatchObject({ status: 'submitted' });
    const draft = await prepare(ANA, '2');
    const approve = async () => {
      const context = createOwnerContext();
      const input = await approveOperationCommand.prepare!(context, { operation_id: draft.id });
      return approveOperationCommand.run(context, input);
    };

    await expect(approve()).rejects.toThrow('sent moments ago');
    await settleChain();
    await expect(approve()).resolves.toMatchObject({ status: 'submitted', approvedVia: 'owner' });
  });

  it('should not offer the owner an expired transfer to approve', async () => {
    const draft = await prepare(ANA);
    await createLedgerStore(paths).mutate((ledger) => {
      ledger.drafts[draft.id].expiresAt = Date.now() - 1;
    });

    await expect(approveOperationCommand.prepare!({ runtime, surface: 'cli' }, { operation_id: draft.id }))
      .rejects.toThrow('The transfer is expired, not waiting for approval');
  });

  it('should refuse an amount the balance cannot cover with the largest fee', async () => {
    // Enough for the amount and the quoted fee, but not for the fee cap the approval allows
    sdkHandlers.fetchWalletNativeBalance.mockResolvedValue(1_000_000_000n + FEE);

    await expect(prepare(ANA)).rejects.toMatchObject({
      code: 'refused', message: expect.stringContaining('not enough for the amount plus a network fee'),
    });
    // An amount equal to the balance would be sent as the balance minus the fee
    sdkHandlers.fetchWalletNativeBalance.mockResolvedValue(1_000_000_000n);
    await expect(prepare(ANA)).rejects.toThrow('entire balance is not supported');
  });

  it('should fail a transfer at send when the balance dropped since the approval', async () => {
    const draft = await prepare(ANA);
    await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });
    sdkHandlers.fetchWalletNativeBalance.mockResolvedValue(0n);

    await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({ status: 'failed' });
    expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();
  });

  it('should keep an approved transfer when the network is unreachable at send', async () => {
    const draft = await prepare(ANA);
    await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });
    sdkHandlers.checkTransactionDraft.mockResolvedValue({ error: 'ServerError' });

    await expect(executeDraft(runtime, WALLET, draft.id)).rejects.toMatchObject({
      code: 'network_error', isRetryable: true,
    });
    await expect(readDraft(draft.id)).resolves.toMatchObject({ status: 'approved' });
  });

  it('should keep an approved transfer unsent until the recipient\'s scam and memo flags load', async () => {
    sdkHandlers.checkTransactionDraft.mockResolvedValueOnce({
      resolvedAddress: ANA, isMemoRequired: true, explainedFee: { fullFee: { nativeSum: FEE } },
    });
    const draft = await prepare(ANA, '1', undefined, '12345');
    expect(draft.facts.isMemoRequired).toBe(true);
    await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });
    sdkHandlers.checkTransactionDraft.mockResolvedValueOnce({
      resolvedAddress: ANA, isKnownAddressListMissing: true, explainedFee: { fullFee: { nativeSum: FEE } },
    });

    await expect(executeDraft(runtime, WALLET, draft.id)).rejects.toMatchObject({
      code: 'network_error', isRetryable: true,
    });
    await expect(readDraft(draft.id)).resolves.toMatchObject({ status: 'approved' });
    expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();

    // Loaded, the list no longer marks the address as needing a memo: the comment the draft carries is still sent
    await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({ status: 'submitted' });
    expect(sdkHandlers.waitDataPreload).toHaveBeenCalledTimes(3);
  });

  it('should not prepare a transfer while the recipient\'s scam and memo flags are unknown', async () => {
    sdkHandlers.checkTransactionDraft.mockResolvedValue({
      resolvedAddress: ANA, isKnownAddressListMissing: true, explainedFee: { fullFee: { nativeSum: FEE } },
    });

    for (const comment of [undefined, '12345']) {
      await expect(prepare(ANA, '1', undefined, comment)).rejects.toMatchObject({
        code: 'network_error', isRetryable: true,
      });
    }
    expect((await createLedgerStore(paths).read()).drafts ?? {}).toEqual({});
  });

  it('should refuse a comment with characters the approver cannot see', async () => {
    await expect(prepare(ANA, '1', undefined, 'inv\u200B123')).rejects.toThrow('invisible or control characters');
    for (const hidden of ['\u034F', '\uFE0F', '\u3164', '\u115F', '\u17B4', '\u2800', '\uE000', '\u{E0100}']) {
      await expect(prepare(ANA, '1', undefined, `12345${hidden}`)).rejects.toThrow('invisible');
    }
    await expect(prepare(ANA, '1', undefined, 'Пополнение 12345 für Ana')).resolves.toBeDefined();
    await expect(prepare(ANA, '1', undefined, 'line\nReview code: AAAA-BBBB')).rejects.toThrow('one line');
    await expect(prepare(ANA, '1', undefined, 'inv 123')).resolves.toMatchObject({ request: { comment: 'inv 123' } });
  });

  it('should hold automatic transfers once the wallet is frozen', async () => {
    await updateTrust(paths, (trust) => {
      trust.mode = 'policy';
    }, OWNER, 'test');
    const draft = await prepare(ANA);
    await freezeTrust(paths, 'test');

    await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({ status: 'awaiting_approval' });
    expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();
    await expect(prepare(ANA)).resolves.toMatchObject({ status: 'denied' });
  });

  it('should not let the agent confirm a transfer declined in a dialog, even in a race', async () => {
    const draft = await prepare(ANA);
    await createLedgerStore(paths).mutate((ledger, now) => {
      ledger.drafts[draft.id].declinedAt = now;
    });

    await expect(approveDraft(runtime, draft.id, {
      channel: 'agentConfirm', class: 'agentConfirm', digest: draft.digest,
    })).rejects.toThrow('declined');
    await expect(approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest }))
      .resolves.toMatchObject({ status: 'approved' });
  });

  it('should not send a transfer the agent confirms once the wallet is frozen', async () => {
    const draft = await prepare(ANA);
    await freezeTrust(paths, 'test');

    await expect(getAgentConfirmationBlockers(runtime, draft)).resolves.toContain('The owner froze the wallet');

    // Confirmed before the freeze, sent after it
    await approveDraft(runtime, draft.id, { channel: 'agentConfirm', class: 'agentConfirm', digest: draft.digest });
    await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({ status: 'awaiting_approval' });
    expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();
  });

  it('should not let the agent confirm a repeat of a transfer it just sent', async () => {
    await updateTrust(paths, (trust) => {
      trust.mode = 'policy';
    }, OWNER, 'test');
    const first = await prepare(ANA);
    await executeDraft(runtime, WALLET, first.id);

    const repeat = await prepare(ANA);
    expect(repeat).toMatchObject({ status: 'awaiting_approval', facts: { isDuplicate: true } });
    await expect(getAgentConfirmationBlockers(runtime, repeat))
      .resolves.toContain('The same transfer was prepared or sent a few minutes ago');
  });

  it('should hold an automatic transfer when the same one was sent since it was prepared', async () => {
    const approved = await prepare(ANA);
    await updateTrust(paths, (trust) => {
      trust.mode = 'policy';
    }, OWNER, 'test');
    const automatic = await prepare(ANA, '2');
    // The same transfer as the automatic one, prepared earlier and approved by a person
    await createLedgerStore(paths).mutate((ledger) => {
      const { amountRaw } = automatic.request;
      Object.assign(ledger.drafts[approved.id].request, { amountRaw });
      Object.assign(ledger.drafts[approved.id], {
        status: 'submitted',
        approval: { channel: 'owner', class: 'human', at: 0 },
        execution: { startedAt: Date.now(), finishedAt: Date.now() - 61_000 },
      });
    });

    await expect(executeDraft(runtime, WALLET, automatic.id)).resolves.toMatchObject({
      status: 'awaiting_approval',
      facts: { isDuplicate: true },
      decision: { reasons: expect.arrayContaining(['The same transfer was prepared or sent a few minutes ago']) },
    });
  });

  it('should deny a recipient that imitates a contact', async () => {
    await expect(prepare(ANA_LOOKALIKE)).resolves.toMatchObject({ status: 'denied' });
  });

  it('should compare look-alike addresses regardless of checksum casing', () => {
    expect(isLookalikeAddress(
      '0x7988318101870dce7B19a49000e343B3E975faB1',
      '0x798831E4a06228D7F04f492A9Bc4149a5575FAB1',
    )).toBe(true);
    expect(isLookalikeAddress(
      '0x7988318101870dce7B19a49000e343B3E975faB1',
      '0x7988318101870dce7B19a49000e343B3E975faB1',
    )).toBe(false);
  });

  it('should let the agent confirm only transfers to known recipients', async () => {
    const toContact = await prepare(ANA);
    const toStranger = await prepare(STRANGER);

    await expect(getAgentConfirmationBlockers(runtime, toContact)).resolves.toEqual([]);
    await expect(getAgentConfirmationBlockers(runtime, toStranger)).resolves.toContain('The recipient is new');
  });

  it('should count only recipients a person approved as known', async () => {
    await updateTrust(paths, (trust) => {
      trust.mode = 'autonomous';
      trust.autonomous = { perTxUsd: 5, dailyUsd: 10, dailyCount: 5 };
    }, OWNER, 'test');
    const automatic = await prepare(STRANGER);
    await expect(executeDraft(runtime, WALLET, automatic.id)).resolves.toMatchObject({ status: 'submitted' });

    const afterAutomatic = await prepare(STRANGER, '2');
    expect(afterAutomatic.facts.isKnownDestination).toBe(false);
    expect(afterAutomatic.facts.warnings).toContain('No person has approved a transfer to this address before');

    await createLedgerStore(paths).mutate((ledger) => {
      ledger.drafts[automatic.id].approval = { channel: 'owner', class: 'human', at: 0 };
    });
    await expect(prepare(STRANGER, '3')).resolves.toMatchObject({ facts: { isKnownDestination: true } });
  });

  it('should stop counting a removed contact for transfers prepared earlier', async () => {
    await updateTrust(paths, (trust) => {
      trust.mode = 'policy';
    }, OWNER, 'test');
    const draft = await prepare(ANA);
    const [ana] = await readContacts(paths, 'ton');
    await removeContact(paths, ana.id, OWNER);

    await expect(executeDraft(runtime, WALLET, draft.id)).resolves.toMatchObject({
      status: 'awaiting_approval',
      decision: { reasons: expect.arrayContaining(['The recipient is not a contact']) },
    });
  });

  it('should return the same transfer for a repeated idempotency key', async () => {
    const first = await prepare(ANA, '1', 'key-1');

    await expect(prepare(ANA, '1', 'key-1')).resolves.toMatchObject({ id: first.id });
    await expect(prepare(ANA, '3', 'key-1')).rejects.toMatchObject({
      code: 'conflict', message: expect.stringContaining('different operation'),
    });

    // A transfer that ended without sending does not hold the key
    await rejectDraft(runtime, first.id, 'user');
    await expect(prepare(ANA, '1', 'key-1')).resolves.not.toMatchObject({ id: first.id });
  });

  it('should mark a transfer whose process is gone as indeterminate', async () => {
    const draft = await prepare(ANA);
    await createLedgerStore(paths).mutate((ledger, now) => {
      Object.assign(ledger.drafts[draft.id], {
        status: 'executing',
        // An earlier process that had the same pid
        execution: { startedAt: now, pid: process.pid, hostname: hostname(), runId: 'earlier' },
      });
    });

    await reconcileOperations(runtime);

    await expect(readDraft(draft.id)).resolves.toMatchObject({ status: 'indeterminate' });
  });

  it('should let the owner resolve a send whose process died, with no agent call in between', async () => {
    const draft = await prepare(ANA);
    await createLedgerStore(paths).mutate((ledger, now) => {
      Object.assign(ledger.drafts[draft.id], {
        status: 'executing',
        execution: { startedAt: now, pid: process.pid, hostname: hostname(), runId: 'earlier' },
      });
    });

    const context = createOwnerContext();
    const input = await resolveOperationCommand.prepare!(context, { operation_id: draft.id, outcome: 'not_sent' });

    await expect(resolveOperationCommand.run(context, input)).resolves.toMatchObject({ status: 'failed' });
  });

  it('should give an execution on another host half an hour before calling it stalled', async () => {
    const draft = await prepare(ANA);
    const markExecuting = (startedAgoMs: number) => createLedgerStore(paths).mutate((ledger, now) => {
      Object.assign(ledger.drafts[draft.id], {
        status: 'executing',
        execution: { startedAt: now - startedAgoMs, pid: 1, hostname: 'another-host', runId: 'remote' },
      });
    });

    await markExecuting(10 * 60_000);
    await reconcileOperations(runtime);
    await expect(readDraft(draft.id)).resolves.toMatchObject({ status: 'executing' });

    await markExecuting(31 * 60_000);
    await reconcileOperations(runtime);
    await expect(readDraft(draft.id)).resolves.toMatchObject({ status: 'indeterminate' });
  });

  it('should record the outcome of a send that returns after the draft moved on', async () => {
    let finishSend!: (result: unknown) => void;
    sdkHandlers.submitTransfer.mockImplementation(() => new Promise((resolve) => {
      finishSend = resolve;
    }));
    const draft = await prepare(ANA);
    await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });
    const sending = executeDraft(runtime, WALLET, draft.id);
    await waitForCall(sdkHandlers.submitTransfer);

    // This process is still sending, so reconciling leaves it alone
    await reconcileOperations(runtime);
    await expect(readDraft(draft.id)).resolves.toMatchObject({ status: 'executing' });

    // Marked indeterminate from elsewhere: the owner cannot resolve it while this process may still report
    await createLedgerStore(paths).mutate((ledger) => {
      ledger.drafts[draft.id].status = 'indeterminate';
    });
    await expect(resolveIndeterminateDraft(runtime, draft.id, false)).rejects.toThrow('still running');

    // Resolved as not sent anyway, and then the send reports success
    await createLedgerStore(paths).mutate((ledger) => {
      ledger.drafts[draft.id].status = 'failed';
    });
    expect(await readSpends()).toEqual([]);
    finishSend({ activityId: 'late123::local' });

    await expect(sending).resolves.toMatchObject({ status: 'submitted', execution: { txHash: 'late123' } });
    expect(await readSpends()).toEqual([expect.objectContaining({ draftId: draft.id })]);
  });

  describe('execute_operation', () => {
    function send(draftId: string, elicit?: jest.Mock, signal?: AbortSignal) {
      const context = { runtime, surface: 'mcp' as const, elicit, signal };

      return executeOperationCommand.run(context, { operation_id: draftId });
    }

    it('should send once the user approves in the host dialog', async () => {
      const draft = await prepare(ANA);
      const elicit = jest.fn().mockResolvedValue({ action: 'accept', content: { decision: 'approve' } });

      await expect(send(draft.id, elicit)).resolves.toMatchObject({ status: 'submitted', approvedVia: 'elicitation' });
      // Apps that fold the dialog to its first line still show whom the transfer goes to
      expect(elicit.mock.calls[0][0].message.split('\n').find(Boolean)).toBe(
        'Approve this transfer from your My Wallet agent wallet?',
      );
      expect(elicit.mock.calls[0][0].message).toContain(`Send 1 GRAM on TON to ${ANA} (contact "Ana")\n`);
      // A known recipient needs no address check
      expect(elicit.mock.calls[0][0].requestedSchema.required).toEqual(['decision']);
    });

    it('should not send to a new address unless the user types its middle characters', async () => {
      const draft = await prepare(STRANGER);
      const elicit = jest.fn().mockResolvedValue({
        action: 'accept', content: { decision: 'approve', address_check: 'XXXX' },
      });

      await expect(send(draft.id, elicit)).rejects.toThrow('address check did not match');
      expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();

      elicit.mockResolvedValue({
        action: 'accept', content: { decision: 'approve', address_check: STRANGER.slice(8, 12) },
      });
      await expect(send(draft.id, elicit)).resolves.toMatchObject({ status: 'submitted' });
    });

    it('should reject only on the user\'s own choice, and keep waiting when the dialog is dismissed', async () => {
      const rejected = await prepare(ANA);
      const dismissed = await prepare(ANA, '2');

      const reject = jest.fn().mockResolvedValue({ action: 'accept', content: { decision: 'reject' } });

      await expect(send(rejected.id, reject)).resolves.toMatchObject({ status: 'rejected' });
      await expect(send(dismissed.id, jest.fn().mockResolvedValue({ action: 'cancel' })))
        .resolves.toMatchObject({ status: 'awaiting_approval' });
      expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();
    });

    it.each([
      ['declined', { action: 'decline' }],
      ['accepted without a decision', { action: 'accept', content: {} }],
    ])('should not ask again, nor let the agent confirm, once a dialog came back %s', async (_, answer) => {
      const draft = await prepare(ANA);
      const elicit = jest.fn().mockResolvedValue(answer);

      await expect(send(draft.id, elicit)).resolves.toMatchObject({
        status: 'awaiting_approval', note: expect.stringContaining('declined'),
      });
      await expect(send(draft.id, elicit)).resolves.toMatchObject({
        status: 'awaiting_approval',
        next: expect.stringContaining(`mywallet operation approve --operation-id ${draft.id}`),
        approvalOptions: { byAgentAfterUserAgrees: { isAllowed: false } },
      });
      expect(elicit).toHaveBeenCalledTimes(1);

      const confirmed = await readDraft(draft.id);
      await expect(getAgentConfirmationBlockers(runtime, confirmed))
        .resolves.toContain('The approval was declined in the app\'s approval dialog');
    });

    it('should ignore an approval that arrives after the app stopped waiting', async () => {
      const draft = await prepare(ANA);
      const controller = new AbortController();
      const elicit = jest.fn(() => {
        controller.abort();
        return Promise.resolve({ action: 'accept', content: { decision: 'approve' } });
      });

      await send(draft.id, elicit, controller.signal);

      await expect(readDraft(draft.id)).resolves.toMatchObject({ status: 'awaiting_approval' });
      expect((await readDraft(draft.id)).declinedAt).toBeUndefined();
      expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();
    });

    it('should not start a send once the app stopped waiting', async () => {
      const draft = await prepare(ANA);
      await approveDraft(runtime, draft.id, { channel: 'owner', class: 'human', digest: draft.digest });
      const controller = new AbortController();
      controller.abort();

      await expect(executeDraft(runtime, WALLET, draft.id, controller.signal)).rejects.toMatchObject({
        code: 'cancelled', isRetryable: true,
      });
      await expect(readDraft(draft.id)).resolves.toMatchObject({ status: 'approved' });
      expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();
    });

    it('should send a transfer the agent confirmed when it retries after the chain was busy', async () => {
      await sendApproved(ANA);
      const draft = await prepare(ANA, '2');
      const confirm = () => confirmOperationCommand.run(
        { runtime, surface: 'mcp' },
        { operation_id: draft.id, review_code: draft.reviewCode },
      );

      await expect(confirm()).rejects.toThrow('sent moments ago');
      await settleChain();
      await expect(confirm()).resolves.toMatchObject({ status: 'submitted', approvedVia: 'agentConfirm' });
    });

    it('should not let the agent confirm an operation once the user was asked in a dialog', async () => {
      const draft = await prepare(ANA);
      await send(draft.id, jest.fn().mockResolvedValue({ action: 'cancel' }));

      await expect(confirmOperationCommand.run(
        { runtime, surface: 'cli' },
        { operation_id: draft.id, review_code: draft.reviewCode },
      )).rejects.toThrow('asked in the app\'s approval dialog');
      expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();

      const approve = jest.fn().mockResolvedValue({ action: 'accept', content: { decision: 'approve' } });
      await expect(send(draft.id, approve)).resolves.toMatchObject({ status: 'submitted', approvedVia: 'elicitation' });
    });

    it('should ask the agent to check with the user after a dismissed dialog', async () => {
      const draft = await prepare(ANA);

      await expect(send(draft.id, jest.fn().mockResolvedValue({ action: 'cancel' }))).resolves.toMatchObject({
        status: 'awaiting_approval', next: expect.stringContaining('Ask them in chat'),
      });
    });

    it('should explain an answer given without the form, and leave the transfer waiting', async () => {
      const draft = await prepare(ANA);
      const elicit = jest.fn().mockRejectedValue(
        new HeadlessError('owner_only', 'The app answered the dialog without filling in its form'),
      );

      await expect(send(draft.id, elicit)).rejects.toThrow('without filling in its form. The owner can approve it with '
        + `\`mywallet operation approve --operation-id ${draft.id}\``);
      await expect(readDraft(draft.id)).resolves.toMatchObject({ status: 'awaiting_approval' });
    });

    it('should show a dialog the transfers sent since the draft was prepared', async () => {
      const older = await prepare(ANA);
      await expect(sendApproved(ANA)).resolves.toMatchObject({ status: 'submitted' });
      const elicit = jest.fn().mockResolvedValue({ action: 'cancel' });

      await send(older.id, elicit);

      expect(elicit.mock.calls[0][0].message).toContain('Warning: The same transfer was prepared or sent');
    });

    it('should not ask the user again while the wallet is frozen', async () => {
      const draft = await prepare(ANA);
      await freezeTrust(paths, 'test');
      const elicit = jest.fn();

      await expect(send(draft.id, elicit)).rejects.toMatchObject({
        code: 'refused', message: expect.stringContaining('The wallet is frozen'),
      });
      expect(elicit).not.toHaveBeenCalled();
    });

    it('should explain the ways to approve when the host has no dialog', async () => {
      const draft = await prepare(ANA);

      await expect(send(draft.id)).resolves.toMatchObject({
        status: 'awaiting_approval',
        approvalOptions: { byAgentAfterUserAgrees: { isAllowed: true } },
      });
      expect(sdkHandlers.submitTransfer).not.toHaveBeenCalled();
    });
  });
});
