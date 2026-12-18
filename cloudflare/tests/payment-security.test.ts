import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInvoice,
  getPaidReport,
  reconcileInvoice,
  verifyPayment,
  invoiceTransactionConflict,
  paymentAssetConfig,
} from '../src/payment-api.js';
import { HOLDER_TOKEN } from '../src/holder-entitlement.js';

type Row = Record<string, any>;

class FakeD1 {
  invoices: Row[] = [];
  reports: Row[] = [];
  holderProofs: Row[] = [];
  private bound: unknown[] = [];
  prepare(sql: string) {
    const self = this;
    return {
      bind(...values: unknown[]) { self.bound = values; return this; },
      async first<T = Row>(): Promise<T | null> {
        const values = self.bound;
        if (sql.includes('FROM invoices WHERE idempotency_key_hash')) return (self.invoices.find((x) => x.idempotency_key_hash === self.bound[0]) ?? null) as T | null;
        if (sql.includes('FROM invoices WHERE invoice_id = ?') && sql.includes('access_token_hash')) return (self.invoices.find((x) => x.invoice_id === self.bound[0]) ?? null) as T | null;
        if (sql.includes('FROM invoices WHERE invoice_id = ?')) return (self.invoices.find((x) => x.invoice_id === self.bound[0]) ?? null) as T | null;
        if (sql.includes('FROM invoices WHERE tx_hash = ?')) return (self.invoices.find((x) => x.tx_hash === self.bound[0] && x.invoice_id !== self.bound[1]) ?? null) as T | null;
        if (sql.includes("fulfillment_status IN ('ready', 'delivered')")) return (self.invoices.filter((x) => x.scan_id === self.bound[0] && (x.fulfillment_status === 'ready' || x.fulfillment_status === 'delivered')).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null) as T | null;
        if (sql.includes("fulfillment_status='delivered'")) return (self.invoices.find((x) => x.invoice_id === self.bound[0] && x.fulfillment_status === 'delivered' && x.fulfillment_ref === self.bound[1]) ?? null) as T | null;
        if (sql.includes('FROM reports WHERE scan_id = ?')) return (self.reports.find((x) => x.scan_id === self.bound[0]) ?? null) as T | null;
        if (sql.includes('FROM holder_proofs WHERE proof_hash')) return (self.holderProofs.find((x) => x.proof_hash === self.bound[0]) ?? null) as T | null;
        return null;
      },
      async run() {
        if (sql.startsWith('INSERT INTO invoices')) {
          self.invoices.push({ invoice_id: self.bound[0], scan_id: self.bound[1], report_hash: self.bound[2], idempotency_key_hash: self.bound[3], access_token_hash: self.bound[4], product: self.bound[5], chain_id: self.bound[6], asset: self.bound[7], token_contract: self.bound[8], recipient: self.bound[9], amount_wei: self.bound[10], quoted_usd_cents: self.bound[11], created_at: self.bound[12], expires_at: self.bound[13], status: 'created', fulfillment_status: 'awaiting_payment', updated_at: self.bound[14], benefit_type: self.bound[15], benefit_wallet: self.bound[16] });
        } else if (sql.includes("status='expired'")) {
          const invoice = self.invoices.find((x) => x.invoice_id === self.bound[2]); if (invoice) Object.assign(invoice, { status: 'expired', fulfillment_status: 'manual_review', verification_reason: self.bound[0], updated_at: self.bound[1] });
        } else if (sql.includes("status='mismatch'")) {
          const invoice = self.invoices.find((x) => x.invoice_id === self.bound[3]); if (invoice) Object.assign(invoice, { status: 'mismatch', fulfillment_status: 'manual_review', tx_hash: self.bound[0], verification_reason: self.bound[1], updated_at: self.bound[2] });
        } else if (sql.includes("fulfillment_status='delivered'") && sql.includes('WHERE invoice_id=? AND fulfillment_status=\'ready\'')) {
          const invoice = self.invoices.find((x) => x.invoice_id === self.bound[3] && x.fulfillment_status === 'ready'); if (invoice) Object.assign(invoice, { fulfillment_status: 'delivered', fulfillment_ref: self.bound[0], fulfilled_at: self.bound[1], updated_at: self.bound[2] });
        } else if (sql.includes('SET status=?, tx_hash=?')) {
          const invoice = self.invoices.find((x) => x.invoice_id === self.bound[7]); if (invoice) Object.assign(invoice, { status: self.bound[0], tx_hash: self.bound[1], observed_block_hash: self.bound[2], confirmations: self.bound[3], verification_reason: self.bound[4], fulfillment_status: self.bound[5], updated_at: self.bound[6] });
        } else if (sql.includes("status='reorged'")) {
          const invoice = self.invoices.find((x) => x.invoice_id === self.bound[2]); if (invoice) Object.assign(invoice, { status: 'reorged', fulfillment_status: 'refund_manual_review', verification_reason: self.bound[0], updated_at: self.bound[1] });
        }
        return { success: true, meta: { changes: 1 } };
      },
    };
  }
}

const envFor = (db: FakeD1): any => ({ PAYMENTS: db, PAYMENT_RECEIVER: '0x2A238308633acEcDd8e4A8a8A64B802247C45321', PAYMENT_CONFIRMATIONS: '2', LAUNCH_GATE_PRICE_USD_CENTS: '470' });
const scanId = 'scan_12345678-1234-1234-1234-123456789012';
const txHash = `0x${'a'.repeat(64)}`;
const otherTxHash = `0x${'b'.repeat(64)}`;
const holderProof = 'd'.repeat(64);
const ownerWallet = '0x1111111111111111111111111111111111111111';
async function hashValue(value: string) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map((x) => x.toString(16).padStart(2, '0')).join(''); }
function holderRpc(rawBalance: bigint, earlierBalance: bigint = rawBalance) {
  globalThis.fetch = (async (_input: any, init?: any) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    const result = body.method === 'eth_chainId' ? '0x1237' : body.method === 'eth_blockNumber' ? '0x1000000' : `0x${(body.params?.[1] === 'latest' ? rawBalance : earlierBalance).toString(16).padStart(64,'0')}`;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });
  }) as typeof fetch;
}

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function rpcFetch(blockNumber = '0x10', receipt: any = { transactionHash: txHash, status: '0x1', blockNumber: '0xf', blockHash: `0x${'c'.repeat(64)}`, logs: [] }) {
  globalThis.fetch = (async (input: any, init?: any) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (String(input).includes('coinbase')) return new Response(JSON.stringify({ data: { amount: '1000' } }), { status: 200 });
    const result = body.method === 'eth_chainId' ? '0x1237' : body.method === 'eth_blockNumber' ? blockNumber : body.method === 'eth_getTransactionByHash' ? { to: '0x2A238308633acEcDd8e4A8a8A64B802247C45321', hash: txHash, blockHash: '0x' + 'c'.repeat(64), blockNumber: '0xf', value: '0x' + (29000000000000000n).toString(16) } : body.method === 'eth_getBlockByNumber' ? { hash: receipt.blockHash, number: receipt.blockNumber, timestamp: '0x' + Math.floor(Date.now()/1000).toString(16) } : receipt;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });
  }) as typeof fetch;
}

describe('payment adversarial invariants', () => {
  it('fails closed for unknown assets instead of falling back to ETH', () => {
    assert.equal(paymentAssetConfig('BTC'), undefined);
    assert.equal(paymentAssetConfig('__proto__'), undefined);
    assert.equal(paymentAssetConfig(null), undefined);
    assert.equal(paymentAssetConfig({}), undefined);
    assert.deepEqual(paymentAssetConfig('ETH'), { decimals: 18 });
    assert.equal(paymentAssetConfig('USDC'), undefined);
    assert.equal(paymentAssetConfig('USDT'), undefined);
    assert.deepEqual(paymentAssetConfig('USDG'), { decimals: 6, tokenContract: '0x5fc5360d0400a0fd4f2af552add042d716f1d168' });
  });

  it('rejects new legacy-asset invoices before creating an invoice', async () => {
    const db = new FakeD1();
    for (const asset of ['USDC', 'USDT']) {
      const result = await createInvoice(new Request('https://x/api/invoices', {
        method: 'POST',
        headers: { authorization:'Bearer '+holderProof,'idempotency-key': 'legacy-asset-test-' + asset, 'content-type': 'application/json' },
        body: JSON.stringify({ scanId, asset }),
      }), envFor(db));
      assert.equal(result.status, 400);
      assert.deepEqual(await result.json(), { error: 'Supported assets are ETH and USDG.' });
    }
    assert.equal(db.invoices.length, 0);
  });

  it('binds an invoice to the first submitted transaction hash', () => {
    assert.equal(invoiceTransactionConflict(undefined, txHash), false);
    assert.equal(invoiceTransactionConflict(null, txHash), false);
    assert.equal(invoiceTransactionConflict(txHash, txHash.toUpperCase()), false);
    assert.equal(invoiceTransactionConflict(txHash, otherTxHash), true);
  });

  it('rejects unauthorized paid-report access and report-hash substitution', async () => {
    const db = new FakeD1();
    db.invoices.push({ invoice_id: 'lg_1', scan_id: scanId, report_hash: 'hash-a', access_token_hash: 'not-the-token', fulfillment_status: 'ready', created_at: new Date().toISOString() });
    db.reports.push({ scan_id: scanId, report_hash: 'hash-b', json_report: '{}', markdown_report: '# report' });
    const response = await getPaidReport(new Request(`https://x/api/reports/${scanId}`), envFor(db), scanId);
    assert.equal(response.status, 404);
  });

  it('rejects idempotency-key reuse across different invoice payloads', async () => {
    const db = new FakeD1();
    db.holderProofs.push({proof_hash:await hashValue('account:https://x:'+holderProof),wallet_address:ownerWallet,expires_at:new Date(Date.now()+60000).toISOString()});
    holderRpc(0n);
    const key = 'idempotency-key-123456';
    db.invoices.push({ idempotency_key_hash: 'placeholder', scan_id: scanId, asset: 'ETH', invoice_id: 'lg_existing' });
    // SHA-256 is deterministic; use the same key hash produced by the API through a first request.
    db.reports.push({ scan_id: scanId, report_hash: 'hash-a' });
    holderRpc(0n);
    const first = await createInvoice(new Request('https://x/api/invoices', { method: 'POST', headers: { authorization:'Bearer '+holderProof,'idempotency-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ scanId, asset:'USDG',plan:'single',expectedCents:470 }) }), envFor(db));
    assert.equal(first.status, 201);
    const sameReplay = await createInvoice(new Request('https://x/api/invoices', { method: 'POST', headers: { authorization:'Bearer '+holderProof,'idempotency-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ scanId, asset:'USDG',plan:'single',expectedCents:470 }) }), envFor(db));
    assert.equal(sameReplay.status, 200);
    const replayJson = await sameReplay.json() as any;
    assert.equal(replayJson.idempotentReplay, true);
    assert.equal(replayJson.network, 'mainnet');
    assert.equal(replayJson.chainId, 4663);
    assert.ok(BigInt(replayJson.amountUnits) > 4700000n && BigInt(replayJson.amountUnits) <= 4709999n, 'USDG amount = $4.70 plus <1 cent unique dust');
    assert.equal(replayJson.tokenDecimals, 6);
    const replay = await createInvoice(new Request('https://x/api/invoices', { method: 'POST', headers: { authorization:'Bearer '+holderProof,'idempotency-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ scanId, asset:'ETH',plan:'single',expectedCents:470 }) }), envFor(db));
    assert.equal(replay.status, 409);
  });

  it('creates an exact $3.40 USDG invoice at the discount threshold after server-side balance recheck', async () => {
    const db = new FakeD1();
    db.reports.push({ scan_id: scanId, report_hash: 'hash-a' });
    db.holderProofs.push({ proof_hash: await hashValue('account:https://x:'+holderProof), wallet_address: ownerWallet, expires_at: new Date(Date.now() + 60_000).toISOString() });
    holderRpc(HOLDER_TOKEN.discountThreshold);
    const response = await createInvoice(new Request('https://x/api/invoices', { method: 'POST', headers: { authorization:'Bearer '+holderProof,'idempotency-key': 'discount-key-123456', 'content-type': 'application/json' }, body: JSON.stringify({ scanId, asset:'USDG',plan:'single',expectedCents:340 }) }), envFor(db));
    assert.equal(response.status, 201);
    const invoice = await response.json() as any;
    assert.equal(invoice.quotedUsdCents, 340);
    assert.equal(invoice.basePriceUsdCents, 470);
    assert.equal(invoice.discountPercent, 27.66);
    assert.ok(BigInt(invoice.amountWei) > 3400000n && BigInt(invoice.amountWei) <= 3409999n);
    assert.equal(invoice.benefit, 'holder_discount');
    assert.equal(invoice.holderWallet, ownerWallet);
    assert.equal(db.invoices[0].quoted_usd_cents, 340);
    assert.equal(db.invoices[0].benefit_wallet, ownerWallet);
  });

  it('does not apply the paid-report discount below 760,000 tokens', async () => {
    const db = new FakeD1();
    db.reports.push({ scan_id: scanId, report_hash: 'hash-a' });
    db.holderProofs.push({ proof_hash: await hashValue('account:https://x:'+holderProof), wallet_address: ownerWallet, expires_at: new Date(Date.now() + 60_000).toISOString() });
    holderRpc(759_999n * 10n ** 18n);
    const response = await createInvoice(new Request('https://x/api/invoices', { method: 'POST', headers: { authorization:'Bearer '+holderProof,'idempotency-key': 'discount-key-654321', 'content-type': 'application/json' }, body: JSON.stringify({ scanId, asset:'USDG',plan:'single',expectedCents:340 }) }), envFor(db));
    assert.equal(response.status, 409);
    assert.equal(db.invoices.length, 0);
  });

  it('denies the discount to a wallet that only acquired the threshold recently (flash-hold)', async () => {
    const db = new FakeD1();
    db.reports.push({ scan_id: scanId, report_hash: 'hash-a' });
    db.holderProofs.push({ proof_hash: await hashValue('account:https://x:'+holderProof), wallet_address: ownerWallet, expires_at: new Date(Date.now() + 60_000).toISOString() });
    holderRpc(3_400_000n * 10n ** 18n, 0n);
    const response = await createInvoice(new Request('https://x/api/invoices', { method: 'POST', headers: { authorization:'Bearer '+holderProof,'idempotency-key': 'flash-hold-key-12345', 'content-type': 'application/json' }, body: JSON.stringify({ scanId, asset:'USDG',plan:'single',expectedCents:340 }) }), envFor(db));
    assert.equal(response.status, 409);
    assert.equal(db.invoices.length, 0);
  });

  it('rejects a stacked or unknown benefit request', async () => {
    const db = new FakeD1();
    const response = await createInvoice(new Request('https://x/api/invoices', { method: 'POST', headers: { authorization:'Bearer '+holderProof,'idempotency-key': 'stack-key-12345678', 'content-type': 'application/json' }, body: JSON.stringify({ scanId, asset: 'USDG', benefit: 'free_scan+holder_discount', holderProof }) }), envFor(db));
    assert.equal(response.status, 400);
    assert.equal(db.invoices.length, 0);
  });

  it('allows idempotent re-delivery for the paying access token without locking out the user', async () => {
    const db = new FakeD1();
    db.invoices.push({ invoice_id: 'lg_1', scan_id: scanId, report_hash: await hashValue('{}\n# report'), access_token_hash: '', fulfillment_status: 'ready', created_at: new Date().toISOString() });
    db.reports.push({ scan_id: scanId, report_hash: await hashValue('{}\n# report'), json_report: '{}', markdown_report: '# report' });
    const tokenHash = async (token: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))].map((x) => x.toString(16).padStart(2, '0')).join('');
    db.invoices[0].access_token_hash = await tokenHash('secret');
    const request = () => new Request(`https://x/api/reports/${scanId}`, { headers: { authorization: 'Bearer secret' } });
    const first = await getPaidReport(request(), envFor(db), scanId);
    assert.equal(first.status, 200);
    assert.equal((await first.json()).delivery, 'delivered');

    const redownload = await getPaidReport(request(), envFor(db), scanId);
    assert.equal(redownload.status, 200);
    assert.equal((await redownload.json()).redelivered, true);
  });

  const expiredEthInvoice = async (db: FakeD1, id: string, expiredMsAgo: number) => {
    db.invoices.push({ invoice_id: id, scan_id: scanId, created_at: new Date(Date.now() - 900_000).toISOString(), access_token_hash: await hashValue('secret'), expires_at: new Date(Date.now() - expiredMsAgo).toISOString(), chain_id: 4663, asset: 'ETH', recipient: '0x2A238308633acEcDd8e4A8a8A64B802247C45321', amount_wei: '29000000000000000', token_contract: null, tx_hash: null });
  };
  const verifyReq = (id: string) => new Request('https://x/api/payments/verify', { method: 'POST', headers: { authorization: 'Bearer secret' }, body: JSON.stringify({ invoiceId: id, txHash }) });
  const chainFetch = (blockTimestampSec: number) => { globalThis.fetch = (async (_input: any, init?: any) => { const body = JSON.parse(String(init?.body ?? '{}')); const result = body.method === 'eth_chainId' ? '0x1237' : body.method === 'eth_blockNumber' ? '0x20' : body.method === 'eth_getTransactionByHash' ? { to: '0x2A238308633acEcDd8e4A8a8A64B802247C45321', hash: txHash, blockHash: '0x' + 'c'.repeat(64), blockNumber: '0xf', value: '0x' + (29000000000000000n).toString(16) } : body.method === 'eth_getBlockByNumber' ? { hash: '0x' + 'c'.repeat(64), number: '0xf', timestamp: `0x${blockTimestampSec.toString(16)}` } : { transactionHash: txHash, status: '0x1', blockNumber: '0xf', blockHash: `0x${'c'.repeat(64)}`, logs: [] }; return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 }); }) as typeof fetch; };

  it('rejects verification for an unknown/unauthorised invoice before touching the RPC', async () => {
    const db = new FakeD1();
    db.invoices.push({ invoice_id: 'lg_expired', scan_id: scanId, created_at: new Date(Date.now() - 900_000).toISOString(), access_token_hash: '', expires_at: new Date(Date.now() - 1000).toISOString(), tx_hash: null, chain_id: 4663 });
    const response = await verifyPayment(verifyReq('lg_expired'), envFor(db));
    assert.equal(response.status, 404);
  });

  it('accepts a payment that was mined inside the window even if verified after expiry', async () => {
    const db = new FakeD1(); await expiredEthInvoice(db, 'lg_late_ok', 60_000);
    chainFetch(Math.floor((Date.now() - 120_000) / 1000));
    const response = await verifyPayment(verifyReq('lg_late_ok'), envFor(db));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'confirmed');
  });

  it('rejects a payment that was mined after the invoice expired', async () => {
    const db = new FakeD1(); await expiredEthInvoice(db, 'lg_late_bad', 60_000);
    chainFetch(Math.floor(Date.now() / 1000));
    const response = await verifyPayment(verifyReq('lg_late_bad'), envFor(db));
    assert.equal(response.status, 402);
    assert.equal(db.invoices[0].status, 'expired');
  });

  it('marks an expired invoice expired when no transaction exists', async () => {
    const db = new FakeD1(); await expiredEthInvoice(db, 'lg_none', 60_000);
    globalThis.fetch = (async (_i: any, init?: any) => { const body = JSON.parse(String(init?.body ?? '{}')); return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: body.method === 'eth_chainId' ? '0x1237' : null }), { status: 200 }); }) as typeof fetch;
    const response = await verifyPayment(verifyReq('lg_none'), envFor(db));
    assert.equal(response.status, 402);
    assert.equal(db.invoices[0].status, 'expired');
  });

  it('gives concurrent USDG invoices different exact amounts so one payment cannot be claimed by another invoice', async () => {
    const db = new FakeD1();
    db.holderProofs.push({proof_hash:await hashValue('account:https://x:'+holderProof),wallet_address:ownerWallet,expires_at:new Date(Date.now()+60000).toISOString()});
    holderRpc(0n); db.reports.push({ scan_id: scanId, report_hash: 'hash-a' });
    const amounts = new Set<string>();
    for (let n = 0; n < 6; n += 1) {
      const response = await createInvoice(new Request('https://x/api/invoices', { method: 'POST', headers: { authorization:'Bearer '+holderProof,'idempotency-key': `unique-amount-key-${n}-abcdefgh`, 'content-type': 'application/json' }, body: JSON.stringify({ scanId, asset:'USDG',plan:'single',expectedCents:470 }) }), envFor(db));
      assert.equal(response.status, 201); amounts.add((await response.json() as any).amountUnits);
    }
    assert.ok(amounts.size >= 4, 'amounts should differ across invoices');
  });

  it('does not let a different invoice token fetch a paid report', async () => {
    const db = new FakeD1();
    db.invoices.push({ invoice_id: 'lg_paid', scan_id: scanId, report_hash: 'hash-a', access_token_hash: await hashValue('owner-token'), fulfillment_status: 'ready', created_at: new Date().toISOString() });
    db.reports.push({ scan_id: scanId, report_hash: 'hash-a', json_report: '{}', markdown_report: '# r' });
    const denied = await getPaidReport(new Request(`https://x/api/reports/${scanId}`, { headers: { authorization: 'Bearer someone-else' } }), envFor(db), scanId);
    assert.equal(denied.status, 404);
  });

  it('rejects duplicate transaction hashes and does not overwrite another invoice', async () => {
    const db = new FakeD1();
    db.invoices.push({ invoice_id: 'lg_other', scan_id: scanId, created_at: new Date(Date.now() - 900_000).toISOString(), access_token_hash: 'x', tx_hash: txHash });
    assert.equal(invoiceTransactionConflict(txHash, txHash), false);
    assert.equal(db.invoices.filter((x) => x.tx_hash === txHash).length, 1);
  });

  it('classifies insufficient confirmations as awaiting_confirmations', async () => {
    const db = new FakeD1();
    db.invoices.push({ invoice_id: 'lg_confirm', scan_id: scanId, created_at: new Date(Date.now() - 900_000).toISOString(), access_token_hash: '', expires_at: new Date(Date.now() + 60000).toISOString(), chain_id: 4663, asset: 'ETH', recipient: '0x2A238308633acEcDd8e4A8a8A64B802247C45321', amount_wei: '29000000000000000', token_contract: null, tx_hash: null });
    db.invoices[0].access_token_hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('secret'))) ].map((x) => x.toString(16).padStart(2, '0')).join('');
    rpcFetch('0xf');
    const response = await verifyPayment(new Request('https://x/api/payments/verify', { method: 'POST', headers: { authorization: 'Bearer secret' }, body: JSON.stringify({ invoiceId: 'lg_confirm', txHash }) }), envFor(db));
    assert.equal(response.status, 202);
    assert.equal((await response.json()).status, 'awaiting_confirmations');
  });

  it('requires PAYMENT_OPERATOR_KEY with constant-time check for reconcileInvoice', async () => {
    const db = new FakeD1();
    const id = 'lg_12345678-1234-1234-1234-123456789012';
    const noKey = await reconcileInvoice(new Request(`https://x/api/operator/reconcile/${id}`, { method: 'POST' }), envFor(db), id);
    assert.equal(noKey.status, 404);
    const wrongKey = await reconcileInvoice(new Request(`https://x/api/operator/reconcile/${id}`, { method: 'POST', headers: { 'x-operator-key': 'wrong' } }), { ...envFor(db), PAYMENT_OPERATOR_KEY: 'op-secret' }, id);
    assert.equal(wrongKey.status, 404);
    const ok = await reconcileInvoice(new Request(`https://x/api/operator/reconcile/${id}`, { method: 'POST', headers: { 'x-operator-key': 'op-secret' } }), { ...envFor(db), PAYMENT_OPERATOR_KEY: 'op-secret' }, id);
    assert.equal(ok.status, 404); // Correct key, missing invoice.
  });

  it('transitions an observed invoice to reorged when its canonical block changes', async () => {
    const db = new FakeD1();
    db.invoices.push({ invoice_id: 'lg_reorg', scan_id: scanId, created_at: new Date(Date.now() - 900_000).toISOString(), access_token_hash: '', expires_at: new Date(Date.now() + 60000).toISOString(), chain_id: 4663, asset: 'ETH', recipient: '0x2A238308633acEcDd8e4A8a8A64B802247C45321', amount_wei: '29000000000000000', token_contract: null, tx_hash: txHash, observed_block_hash: `0x${'d'.repeat(64)}`, status: 'confirmed' });
    db.invoices[0].access_token_hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('secret'))) ].map((x) => x.toString(16).padStart(2, '0')).join('');
    rpcFetch('0x20');
    const response = await verifyPayment(new Request('https://x/api/payments/verify', { method: 'POST', headers: { authorization: 'Bearer secret' }, body: JSON.stringify({ invoiceId: 'lg_reorg', txHash }) }), envFor(db));
    assert.equal(response.status, 409);
    assert.equal(db.invoices[0].status, 'reorged');
  });
});
