import { beginCell } from '@ton/core';
import { keyPairFromSeed, sign, signVerify } from '@ton/crypto';

import { OpCode, prepareSeedAuthBody, prepareSeedAuthWithSignatureBody } from './MfaExtension';

/**
 * The recovery messages are the only MFA requests signed by the seed alone, and the contract accepts them only if the
 * signature covers exactly the bytes it hashes: `validate_seed_signature` strips the trailing 512 bits and hashes the
 * remainder. A mismatch here is not a compile error — it is a message the chain silently rejects, which the transport
 * reports as success.
 */
describe('MFA seed-auth request', () => {
  const keyPair = keyPairFromSeed(Buffer.alloc(32, 7));
  const seqno = 42;
  const validUntil = 1_800_000_000;

  it.each([OpCode.RECOVERY, OpCode.CANCEL_RECOVERY])('is verifiable by the contract public key (%i)', (opCode) => {
    const signedBody = prepareSeedAuthWithSignatureBody(opCode, {
      seqno,
      validUntil,
      signature: sign(prepareSeedAuthBody(opCode, { seqno, validUntil }).endCell().hash(), keyPair.secretKey),
    });

    const slice = signedBody.beginParse();
    const signedBits = slice.loadBits(slice.remainingBits - 512);
    const signature = slice.loadBuffer(64);

    // Mirrors the contract: hash everything but the trailing signature, then check it
    const hashedByContract = beginCell().storeBits(signedBits).endCell().hash();

    expect(signVerify(hashedByContract, signature, keyPair.publicKey)).toBe(true);
  });

  it('keeps the exact body layout the deployed contract parses', () => {
    // 96 bits, no refs: opcode(32) + seqno(32) + validUntil(32). Pinned, because the contract is already deployed on
    // mainnet and cannot be changed to follow a new layout — a reordered field would produce signatures it rejects.
    const body = prepareSeedAuthBody(OpCode.RECOVERY, { seqno, validUntil }).endCell();

    expect(body.bits.length).toBe(96);
    expect(body.refs.length).toBe(0);
    expect(body.hash().toString('hex')).toBe('830055b701ae79482df8c877f133b3faedae3dd784dba83a6c1eb17d7f053768');
  });

  it('carries the opcode, seqno and expiry the contract reads', () => {
    const opCode = OpCode.RECOVERY;
    const body = prepareSeedAuthBody(opCode, { seqno, validUntil }).endCell().beginParse();

    expect(body.loadUint(32)).toBe(opCode);
    expect(body.loadUint(32)).toBe(seqno);
    expect(body.loadUint(32)).toBe(validUntil);
    expect(body.remainingBits).toBe(0);
    expect(body.remainingRefs).toBe(0);
  });
});
