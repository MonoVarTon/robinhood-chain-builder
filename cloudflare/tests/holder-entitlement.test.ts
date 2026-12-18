import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { privateKeyToAccount } from 'viem/accounts';
import { createHolderChallenge, holderBenefitsForBalance, HOLDER_TOKEN, verifyHolderSignature } from '../src/holder-entitlement.js';

type Row = Record<string, any>;
class FakeD1 {
  challenges: Row[] = [];
  proofs: Row[] = [];
  private bound: unknown[] = [];
  prepare(sql: string) {
    const self = this;
    return {
      bind(...values: unknown[]) { self.bound = values; return this; },
      async first<T = Row>(): Promise<T | null> {
        if (sql.includes('FROM holder_challenges WHERE challenge_id')) return (self.challenges.find((row) => row.challenge_id === self.bound[0]) ?? null) as T | null;
        if (sql.includes('FROM holder_proofs WHERE proof_hash')) return (self.proofs.find((row) => row.proof_hash === self.bound[0]) ?? null) as T | null;
        return null;
      },
      async run() {
        if (sql.startsWith('INSERT INTO holder_challenges')) self.challenges.push({ challenge_id: self.bound[0], wallet_address: self.bound[1], message: self.bound[2], expires_at: self.bound[3], consumed_at: null, created_at: self.bound[4] });
        else if (sql.startsWith('UPDATE holder_challenges SET consumed_at')) {
          const row = self.challenges.find((item) => item.challenge_id === self.bound[1] && !item.consumed_at && item.expires_at > String(self.bound[2]));
          if (row) row.consumed_at = self.bound[0];
          return { success: true, meta: { changes: row ? 1 : 0 } };
        } else if (sql.startsWith('INSERT INTO holder_proofs')) self.proofs.push({ proof_hash: self.bound[0], wallet_address: self.bound[1], expires_at: self.bound[2], created_at: self.bound[3] });
        return { success: true, meta: { changes: 1 } };
      },
    };
  }
}

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const owner = privateKeyToAccount(`0x${'1'.repeat(64)}`);
const other = privateKeyToAccount(`0x${'2'.repeat(64)}`);
const envFor = (db: FakeD1): any => ({ PAYMENTS: db });
const body = (value: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
function rpcBalance(raw: bigint) {
  globalThis.fetch = (async (_input: any, init?: any) => {
    const call = JSON.parse(String(init?.body ?? '{}'));
    const result = call.method === 'eth_chainId' ? '0x1237' : `0x${raw.toString(16).padStart(64,'0')}`;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });
  }) as typeof fetch;
}

async function issueChallenge(db: FakeD1, address = owner.address) {
  const response = await createHolderChallenge(new Request('https://scan.369aether.net/api/holder/challenge', body({ wallet: address })), envFor(db));
  assert.equal(response.status, 200);
  return await response.json() as { challengeId: string; wallet: string; message: string; expiresAt: string };
}

describe('369 holder entitlement verification', { concurrency: false }, () => {
  it('uses exact free-scan and discount threshold boundaries', () => {
    const free = HOLDER_TOKEN.freeScanThreshold;
    const discount = HOLDER_TOKEN.discountThreshold;
    assert.deepEqual(holderBenefitsForBalance(free - 1n), { freeScanEligible: false, discountEligible: false });
    assert.deepEqual(holderBenefitsForBalance(free), { freeScanEligible: true, discountEligible: false });
    assert.deepEqual(holderBenefitsForBalance(free + 1n), { freeScanEligible: true, discountEligible: false });
    assert.deepEqual(holderBenefitsForBalance(discount - 1n), { freeScanEligible: true, discountEligible: false });
    assert.deepEqual(holderBenefitsForBalance(discount), { freeScanEligible: true, discountEligible: true });
    assert.deepEqual(holderBenefitsForBalance(discount + 1n), { freeScanEligible: true, discountEligible: true });
  });

  it('verifies an EIP-191 message, reads the fixed mainnet token, and issues a short-lived proof', async () => {
    const db = new FakeD1();
    const challenge = await issueChallenge(db);
    assert.match(challenge.message, /Purpose: Verify 369 Aether holder eligibility/);
    assert.match(challenge.message, /Origin: https:\/\/scan\.369aether\.net/);
    assert.match(challenge.message, new RegExp(`Wallet: ${owner.address.toLowerCase()}`));
    rpcBalance(1_160_000n * 10n ** 18n);
    const signature = await owner.signMessage({ message: challenge.message });
    const response = await verifyHolderSignature(new Request('https://scan.369aether.net/api/holder/verify', body({ challengeId: challenge.challengeId, signature })), envFor(db));
    assert.equal(response.status, 200);
    const result = await response.json() as any;
    assert.equal(result.verified, true);
    assert.equal(result.wallet, owner.address.toLowerCase());
    assert.equal(result.balance, '1160000');
    assert.equal(result.benefits.freeScanEligible, true);
    assert.equal(result.benefits.discountEligible, true);
    assert.equal(result.benefits.discountedReportUsdCents, 299);
    assert.equal(result.benefits.stackingAllowed, false);
    assert.equal(db.proofs.length, 1);
    assert.ok(Date.parse(result.proofExpiresAt) > Date.now());
  });

  it('rejects a valid signature from a different wallet', async () => {
    const db = new FakeD1();
    const challenge = await issueChallenge(db, owner.address);
    const signature = await other.signMessage({ message: challenge.message });
    const response = await verifyHolderSignature(new Request('https://scan.369aether.net/api/holder/verify', body({ challengeId: challenge.challengeId, signature })), envFor(db));
    assert.equal(response.status, 403);
    assert.equal(db.proofs.length, 0);
  });

  it('consumes a challenge once and rejects signature replay', async () => {
    const db = new FakeD1();
    const challenge = await issueChallenge(db);
    rpcBalance(HOLDER_TOKEN.discountThreshold);
    const signature = await owner.signMessage({ message: challenge.message });
    const request = () => new Request('https://scan.369aether.net/api/holder/verify', body({ challengeId: challenge.challengeId, signature }));
    const first = await verifyHolderSignature(request(), envFor(db));
    const replay = await verifyHolderSignature(request(), envFor(db));
    assert.equal(first.status, 200);
    assert.equal(replay.status, 409);
    assert.equal(db.proofs.length, 1);
  });

  it('rejects a challenge that has expired', async () => {
    const db = new FakeD1();
    const challenge = await issueChallenge(db);
    db.challenges[0].expires_at = new Date(Date.now() - 1000).toISOString();
    rpcBalance(HOLDER_TOKEN.discountThreshold);
    const signature = await owner.signMessage({ message: challenge.message });
    const response = await verifyHolderSignature(new Request('https://scan.369aether.net/api/holder/verify', body({ challengeId: challenge.challengeId, signature })), envFor(db));
    assert.equal(response.status, 409);
    assert.equal(db.proofs.length, 0);
  });

  it('fails closed when the holder RPC is not mainnet', async () => {
    const db = new FakeD1();
    const challenge = await issueChallenge(db);
    globalThis.fetch = (async () => new Response(JSON.stringify({ result: '0xb626' }), { status: 200 })) as typeof fetch;
    const signature = await owner.signMessage({ message: challenge.message });
    const response = await verifyHolderSignature(new Request('https://scan.369aether.net/api/holder/verify', body({ challengeId: challenge.challengeId, signature })), envFor(db));
    assert.equal(response.status, 502);
    assert.equal(db.proofs.length, 0);
  });
});

it('does not redeem a signature on a different origin sharing the ledger',async()=>{
 const db=new FakeD1();
 const challenge=await issueChallenge(db);
 const signature=await owner.signMessage({message:challenge.message});
 const res=await verifyHolderSignature(new Request('https://other.invalid/api/holder/verify',body({challengeId:challenge.challengeId,signature})),envFor(db));
 assert.equal(res.status,409);assert.equal(db.proofs.length,0);
});
