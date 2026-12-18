import {walletOf} from './commerce.js';
import { verifiedTier } from './holder-entitlement.js';

export type D1Statement = {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
};
export type D1Database = { prepare(query: string): D1Statement };

export type PaymentEnv = {
  PAYMENTS?: D1Database;
  LAUNCH_GATE_PRICE_USD_CENTS?: string;
  PAYMENT_RECEIVER?: string;
  PAYMENT_CONFIRMATIONS?: string;
  PAYMENT_QUOTE_TTL_SECONDS?: string;
  ROBINHOOD_MAINNET_RPC?: string;
  PAYMENT_OPERATOR_KEY?: string;
};

const CHAIN_ID = 4663;
const DEFAULT_RPC = 'https://rpc.mainnet.chain.robinhood.com';
const DEFAULT_RECEIVER = '0x2A238308633acEcDd8e4A8a8A64B802247C45321';

export type PaymentAsset = 'ETH' | 'USDG';
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const ASSETS: Record<PaymentAsset, { decimals: number; tokenContract?: string }> = {
  ETH: { decimals: 18 },
  USDG: { decimals: 6, tokenContract: '0x5fc5360d0400a0fd4f2af552add042d716f1d168' },
};
export function paymentAssetConfig(asset: unknown): { decimals: number; tokenContract?: string } | undefined { return typeof asset === 'string' && Object.hasOwn(ASSETS, asset) ? ASSETS[asset as PaymentAsset] : undefined; }
export function invoiceTransactionConflict(invoiceTxHash: unknown, submittedTxHash: string): boolean { return typeof invoiceTxHash === 'string' && invoiceTxHash.length > 0 && invoiceTxHash.toLowerCase() !== submittedTxHash.toLowerCase(); }
const HEX_HASH = /^0x[0-9a-fA-F]{64}$/;
const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SCAN_ID = /^scan_[0-9a-f-]{36}$/i;

function json(body: unknown, status = 200): Response { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } }); }
function failClosed(env: PaymentEnv): Response | undefined { return env.PAYMENTS ? undefined : json({ error: 'On-chain payment is not enabled: durable ledger is unavailable.' }, 503); }
async function hashToken(token: string): Promise<string> { const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)); return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join(''); }
async function constantTimeEqual(a: string, b: string): Promise<boolean> { const enc = new TextEncoder(); const [da, db] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]); const va = new Uint8Array(da); const vb = new Uint8Array(db); let diff = 0; for (let i = 0; i < va.length; i += 1) diff |= va[i]! ^ vb[i]!; return diff === 0; }
function receiver(env: PaymentEnv): string { return (env.PAYMENT_RECEIVER ?? DEFAULT_RECEIVER).toLowerCase(); }
function ttlMs(env: PaymentEnv): number { const seconds = Number(env.PAYMENT_QUOTE_TTL_SECONDS ?? '900'); return Number.isInteger(seconds) && seconds >= 60 && seconds <= 900 ? seconds * 1000 : 900000; }
function confirmationsRequired(env: PaymentEnv): number { const value = Number(env.PAYMENT_CONFIRMATIONS ?? '2'); return Number.isInteger(value) && value >= 1 && value <= 100 ? value : 2; }
async function rpc(env: PaymentEnv, method: string, params: unknown[]): Promise<any> { const response = await fetch(env.ROBINHOOD_MAINNET_RPC ?? DEFAULT_RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(8000) }); if (!response.ok) throw new Error('Robinhood Chain RPC unavailable'); const payload = await response.json() as { result?: any; error?: unknown }; if (payload.error || payload.result === undefined) throw new Error('Robinhood Chain RPC returned an invalid response'); return payload.result; }
export function calculateAmountWeiFromUsdCents(priceMicros: bigint, usdCents: bigint): bigint { if (priceMicros <= 0n || usdCents <= 0n) throw new Error('Price and USD cents must be positive.'); const numerator = usdCents * 10n ** 22n; return (numerator + priceMicros - 1n) / priceMicros; }
async function quoteAmountWei(usdCents: bigint): Promise<{ amountWei: string; priceUsd: number }> {
  const response = await fetch('https://api.coinbase.com/v2/prices/ETH-USD/spot', { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('ETH/USD quote unavailable');
  const payload = await response.json() as { data?: { amount?: string } };
  const amount = payload.data?.amount;
  if (typeof amount !== 'string' || !/^\d{1,7}(?:\.\d{1,18})?$/.test(amount)) throw new Error('ETH/USD quote invalid');
  const [whole, fraction = ''] = amount.split('.');
  const dollars = BigInt(whole!);
  if (dollars < 50n || dollars > 1_000_000n || (dollars === 1_000_000n && /[1-9]/.test(fraction))) {
    throw new Error('ETH/USD quote out of range');
  }
  // Round the decimal provider quote to microdollars without a binary floating-point round trip.
  const digits = fraction.padEnd(7, '0');
  const priceMicros = dollars * 1_000_000n + BigInt(digits.slice(0, 6)) + (digits[6]! >= '5' ? 1n : 0n);
  return { amountWei: calculateAmountWeiFromUsdCents(priceMicros, usdCents).toString(), priceUsd: Number(priceMicros) / 1_000_000 };
}
export function calculateTokenAmountFromUsdCents(usdCents: bigint, decimals: number): bigint { if (usdCents <= 0n || decimals < 2 || decimals > 30) throw new Error('Invalid token quote configuration.'); return usdCents * 10n ** BigInt(decimals - 2); }
function randomBelow(max: number): number { const buf = new Uint32Array(1); crypto.getRandomValues(buf); return buf[0]! % max; }
function assetFromInput(value: unknown): PaymentAsset { if (value === undefined || value === null || value === '') return 'ETH'; if (value !== 'ETH' && value !== 'USDG') throw new Error('Unsupported payment asset.'); return value; }
async function authorized(request: Request, tokenHash: string): Promise<boolean> { const header = request.headers.get('authorization') ?? ''; if (!header.startsWith('Bearer ') || header.length > 7 + 200) return false; return (await hashToken(header.slice(7))) === tokenHash; }

export async function saveReport(env: PaymentEnv, scanId: string, report: { network: string; contract: string; snapshotBlock: string }, jsonReport: string, markdownReport: string, reportHash: string): Promise<void> { if (!env.PAYMENTS) return; if (jsonReport.length > 120000 || markdownReport.length > 120000) throw new Error('Report exceeds durable storage bound.'); await env.PAYMENTS.prepare('INSERT INTO reports (scan_id, report_hash, network, contract, snapshot_block, json_report, markdown_report, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(scanId, reportHash, report.network, report.contract, report.snapshotBlock, jsonReport, markdownReport, new Date().toISOString()).run(); const staleCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(); await env.PAYMENTS.prepare('DELETE FROM reports WHERE created_at < ? AND scan_id NOT IN (SELECT scan_id FROM invoices) AND scan_id NOT IN (SELECT scan_id FROM commercial_scans WHERE grant_ref IS NOT NULL)').bind(staleCutoff).run().catch(() => {}); }

export async function createInvoice(request: Request, env: PaymentEnv): Promise<Response> {
  const disabled = failClosed(env); if (disabled) return disabled;
  const idempotencyKey = request.headers.get('idempotency-key')?.trim(); if (!idempotencyKey || idempotencyKey.length < 16 || idempotencyKey.length > 200) return json({ error: 'A valid Idempotency-Key header is required.' }, 400);
  const raw = await request.text(); if (raw.length > 4096) return json({ error: 'Request body is too large.' }, 413); const body = await (async () => { try { return JSON.parse(raw) as { scanId?: unknown; asset?: unknown; benefit?: unknown; holderProof?: unknown; expectedCents?: unknown; plan?:unknown }; } catch { return null; } })(); if (!body || typeof body.scanId !== 'string' || !SCAN_ID.test(body.scanId)) return json({ error: 'A valid scanId is required.' }, 400);
  let asset: PaymentAsset; try { asset = assetFromInput(body.asset); } catch { return json({ error: 'Supported assets are ETH and USDG.' }, 400); }
  if(body.benefit!==undefined||body.holderProof!==undefined||!['single','month'].includes(String(body.plan))||typeof body.plan!=='string')return json({error:'Provide a single plan. Prices are server calculated.'},400);
  const wallet=await walletOf(env,request);
  if(!wallet)return json({error:'Verify wallet ownership before creating an invoice.'},403);
  const monthly=body.plan==='month';
  const PRODUCT=monthly?'pro-month':'pro-single';
  const idempotencyHash=await hashToken(wallet+':'+idempotencyKey);
  const scanId = body.scanId;
  async function replay(): Promise<Response | undefined> {
    const existing = await env.PAYMENTS!.prepare('SELECT invoice_id, scan_id, product, chain_id, asset, token_contract, recipient, amount_wei, quoted_usd_cents, created_at, expires_at, status, tx_hash, confirmations, verification_reason, fulfillment_status, benefit_type, benefit_wallet FROM invoices WHERE idempotency_key_hash = ?').bind(idempotencyHash).first<any>();
    if (!existing) return undefined;
    if (existing.scan_id !== scanId || existing.asset !== asset || existing.benefit_wallet!==wallet || existing.product!==PRODUCT || existing.quoted_usd_cents!==body!.expectedCents) return json({ error: 'Idempotency-Key is already bound to a different invoice payload.' }, 409);
    const replayAssetConfig = ASSETS[existing.asset as PaymentAsset] ?? ASSETS.ETH;
    const baseCents=monthly?Number(existing.quoted_usd_cents):[499,299,249,199].includes(Number(existing.quoted_usd_cents))?499:470;
    return json({
      invoiceId: existing.invoice_id,
      scanId: existing.scan_id,
      product: existing.product,
      network: 'mainnet',
      chainId: Number(existing.chain_id),
      asset: existing.asset,
      tokenContract: existing.token_contract ?? replayAssetConfig.tokenContract,
      tokenDecimals: replayAssetConfig.decimals,
      recipient: existing.recipient,
      amountWei: existing.amount_wei,
      amountUnits: existing.amount_wei,
      quotedUsdCents: Number(existing.quoted_usd_cents),
      basePriceUsdCents: baseCents,
      benefit: existing.benefit_type ?? 'none',
      discountPercent: ({340:27.66,270:42.55,220:53.19,299:40,249:50,199:60} as Record<number,number>)[Number(existing.quoted_usd_cents)]??0,
      holderWallet: existing.benefit_wallet ?? undefined,
      createdAt: existing.created_at,
      expiresAt: existing.expires_at,
      status: existing.status,
      fulfillmentStatus: existing.fulfillment_status,
      idempotentReplay: true,
    }, 200);
  }
  const existing = await replay();
  if (existing) return existing;
  const recipient = receiver(env);
  if (!HEX_ADDRESS.test(recipient) || /^0x0{40}$/.test(recipient)) {
    return json({ error: 'Invoice recipient is not configured correctly.' }, 503);
  }
  if((env.LAUNCH_GATE_PRICE_USD_CENTS??'470')!=='470')return json({error:'Commercial price configuration mismatch.'},503);
  const report = await env.PAYMENTS!.prepare('SELECT scan_id, report_hash FROM reports WHERE scan_id = ? AND EXISTS (SELECT 1 FROM commercial_scans c WHERE c.scan_id=reports.scan_id AND c.wallet=?)').bind(scanId,wallet).first<any>();
  if(!report)return json({error:'Scan unavailable for this account.'},404);
  const blocked=`EXISTS (SELECT 1 FROM commercial_scans c WHERE c.scan_id=? AND c.grant_ref IS NOT NULL)
    OR EXISTS (SELECT 1 FROM invoices i WHERE i.scan_id=? AND
      (i.status IN ('confirmed','pending','awaiting_confirmations')
        OR (i.status='created' AND COALESCE(julianday(i.expires_at)>julianday('now'),1))))`;
  async function conflictIfReserved(){
    const taken=await env.PAYMENTS!.prepare('SELECT 1 WHERE '+blocked).bind(scanId,scanId).first();
    if(taken)return (await replay())??json({error:'Check account history. This report already has access or an outstanding invoice.'},409);
  }
  const reserved=await conflictIfReserved();
  if(reserved)return reserved;
  let tier;
  try{tier=monthly?null:await verifiedTier(env,wallet)}
  catch{return json({error:'Cannot confirm the current price. Retry later.'},502)}
  const configuredCents=monthly?1970n:470n;
  const benefit=tier?.discountEligible?'holder_discount':'none';
  const holderWallet=wallet;
  const quotedCents=BigInt(tier?.discountedReportUsdCents??1970);
  if(Number(quotedCents)!==body.expectedCents)return json({error:'Price changed. Sign in again and review the current amount.'},409);
  if(monthly&&await env.PAYMENTS!.prepare(`SELECT 1 FROM invoices i LEFT JOIN commercial_terms t USING(invoice_id)
    WHERE i.benefit_wallet=? AND i.product='pro-month' AND ((i.status='confirmed' AND julianday(t.started_at,'+30 days')>julianday('now'))
    OR i.status='awaiting_confirmations' OR (i.status='created' AND julianday(i.expires_at)>julianday('now')))`).bind(wallet).first())
    return (await replay())??json({error:'An active pass or pending pass invoice already exists. Check account history.'},409);
  const assetConfig = ASSETS[asset];
  let quote: { amountWei: string; priceUsd: number };
  if (asset === 'ETH') {
    try { quote = await quoteAmountWei(quotedCents); }
    catch { return json({ error: 'ETH/USD quote unavailable. Try again later.' }, 502); }
  } else {
    quote = { amountWei: calculateTokenAmountFromUsdCents(quotedCents, assetConfig.decimals).toString(), priceUsd: 1 };
  }

  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + ttlMs(env)).toISOString();
  const invoiceId = `lg_${crypto.randomUUID()}`;
  const accessToken = crypto.randomUUID();
  const accessHash = await hashToken(accessToken);
  // Distinguish active invoices by adding at most 99,999 wei or 0.009999 USDG.
  const maxDust = asset === 'ETH' ? 99_999 : 9_999;
  for (let attempt = 0; attempt < 8; attempt++) {
    const amount = (BigInt(quote.amountWei) + BigInt(1 + randomBelow(maxDust))).toString();
    // One SQLite write statement reserves the amount and the request key together.
    const result = await env.PAYMENTS!.prepare(`INSERT INTO invoices (
      invoice_id, scan_id, report_hash, idempotency_key_hash, access_token_hash, product,
      chain_id, asset, token_contract, recipient, amount_wei, quoted_usd_cents, created_at,
      expires_at, status, fulfillment_status, updated_at, benefit_type, benefit_wallet
    ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'created', 'awaiting_payment', ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM invoices WHERE asset = ? AND amount_wei = ? AND expires_at > ?
      )
      AND (? <> 'pro-month' OR NOT EXISTS (
         SELECT 1 FROM invoices i LEFT JOIN commercial_terms t USING(invoice_id)
          WHERE i.benefit_wallet=? AND i.product='pro-month' AND ((i.status='confirmed' AND julianday(t.started_at,'+30 days')>julianday('now'))
          OR i.status='awaiting_confirmations' OR (i.status='created' AND julianday(i.expires_at)>julianday('now')))
      ))
      AND NOT (${blocked})
      ON CONFLICT(idempotency_key_hash) DO NOTHING`).bind(
        invoiceId, scanId, report.report_hash, idempotencyHash, accessHash, PRODUCT, CHAIN_ID,
        asset, assetConfig.tokenContract ?? null, recipient, amount, Number(quotedCents), createdAt,
        expiresAt, createdAt, benefit, holderWallet, asset, amount, createdAt, PRODUCT, wallet, scanId, scanId
      ).run();
    if (!result.success || result.meta?.changes === undefined) {
      return json({ error: 'Invoice creation could not be confirmed.' }, 503);
    }
    if (result.meta.changes === 1) {
      return json({
        invoiceId, scanId, product: PRODUCT, network: 'mainnet', chainId: CHAIN_ID,
        asset, tokenContract: assetConfig.tokenContract, tokenDecimals: assetConfig.decimals,
        recipient, amountWei: amount, amountUnits: amount, quotedUsdCents: Number(quotedCents),
        basePriceUsdCents: Number(configuredCents), benefit, discountPercent:tier?.discountPercent??0,
        holderWallet: holderWallet ?? undefined, quotePriceUsd: quote.priceUsd, createdAt, expiresAt, accessToken,
      }, 201);
    }
    const concurrent = await replay();
    if (concurrent) return concurrent;
    const race=await conflictIfReserved();
    if(race)return race;
  }
  return json({ error: 'Could not allocate a unique invoice amount. Try again.' }, 503);
}

export async function getInvoice(request: Request, env: PaymentEnv, invoiceId: string): Promise<Response> {
  const disabled = failClosed(env);
  if (disabled) return disabled;
  const invoice = await env.PAYMENTS!.prepare(`SELECT invoice_id, scan_id, product, chain_id, asset, recipient,
    amount_wei, quoted_usd_cents, created_at, expires_at, status, tx_hash, confirmations, verification_reason,
    fulfillment_status, fulfilled_at, reconciled_at, access_token_hash FROM invoices WHERE invoice_id = ?`)
    .bind(invoiceId).first<Record<string, unknown>>();
  if (!invoice || !(await authorized(request, String(invoice.access_token_hash)))) {
    return json({ error: 'Invoice not found or authorization failed.' }, 404);
  }
  const { access_token_hash, ...visible } = invoice;
  const deadline = Date.parse(String(invoice.expires_at));
  // A closed quote can still have an on-time payment awaiting verification.
  return json({ ...visible, quoteExpired: !Number.isFinite(deadline) || Date.now() >= deadline });
}

export async function verifyPayment(request: Request, env: PaymentEnv): Promise<Response> {
  const disabled = failClosed(env); if (disabled) return disabled; const raw = await request.text(); if (raw.length > 4096) return json({ error: 'Request body is too large.' }, 413); const body = await (async () => { try { return JSON.parse(raw) as { invoiceId?: unknown; txHash?: unknown }; } catch { return null; } })(); if (!body || typeof body.invoiceId !== 'string' || typeof body.txHash !== 'string' || !HEX_HASH.test(body.txHash)) return json({ error: 'invoiceId and a 32-byte transaction hash are required.' }, 400);
  const invoice = await env.PAYMENTS!.prepare('SELECT * FROM invoices WHERE invoice_id = ?').bind(body.invoiceId).first<any>(); if (!invoice || !(await authorized(request, String(invoice.access_token_hash)))) return json({ error: 'Invoice not found or authorization failed.' }, 404); if (invoice.chain_id !== undefined && Number(invoice.chain_id) !== CHAIN_ID) return json({ error: 'Invoice chain configuration is invalid.' }, 409); if (invoiceTransactionConflict(invoice.tx_hash, body.txHash)) return json({ error: 'Invoice is already bound to another transaction.' }, 409);
  const id = body.invoiceId;
  const hash = body.txHash.toLowerCase();
  const db = env.PAYMENTS!;
  const conflict = () => json({ status: 'error', reason: 'Invoice changed or payment already used. Refresh the invoice.' }, 409);
  const unavailable = () => json({ status: 'error', reason: 'On-chain verification unavailable. Retry later.' }, 502);
  const recoverableExpiry = invoice.status === 'expired' && !invoice.reconciled_at && !invoice.tx_hash;
  if (invoice.status === 'reorged' || invoice.fulfillment_status === 'refund_manual_review'
    || (invoice.fulfillment_status === 'manual_review' && !recoverableExpiry)) return conflict();
  const observed = Boolean(invoice.observed_block_hash || invoice.status === 'confirmed');
  const created = Date.parse(invoice.created_at);
  const expires = Date.parse(invoice.expires_at);
  if (!(expires > created) || invoice.chain_id !== CHAIN_ID) return conflict();
  // Compare the snapshot read before RPC calls. A stale verifier must not overwrite another decision.
  const guard = ' AND status=? AND fulfillment_status=? AND tx_hash IS ? AND observed_block_hash IS ? AND confirmations IS ?';
  const snapshot = [invoice.status, invoice.fulfillment_status, invoice.tx_hash, invoice.observed_block_hash, invoice.confirmations];
  const review = async (reorg: boolean) => {
    const reason = reorg ? 'Canonical payment changed. Manual review required.' : 'Payment was not included before expiry.';
    const query = reorg
      ? "UPDATE invoices SET status='reorged', fulfillment_status='refund_manual_review', verification_reason=?, updated_at=? WHERE invoice_id=?"
      : "UPDATE invoices SET status='expired', fulfillment_status='manual_review', verification_reason=?, updated_at=? WHERE invoice_id=?";
    const result = await db.prepare(query + guard).bind(reason, new Date().toISOString(), id, ...snapshot).run();
    if (!result.success || result.meta?.changes !== 1) return conflict();
    return json({ status: reorg ? 'reorged' : 'expired', reason }, reorg ? 409 : 402);
  };
  const pending = () => json({ status: 'pending', reason: 'Waiting for transaction inclusion.' }, 202);
  const same = (actual: unknown, expected: string) => typeof actual === 'string' && actual.toLowerCase() === expected.toLowerCase();
  const quantity = (value: unknown) => typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value);
  try {
    const chain = await rpc(env, 'eth_chainId', []);
    if (!quantity(chain) || BigInt(chain) !== BigInt(CHAIN_ID)) return unavailable();
    const tx = await rpc(env, 'eth_getTransactionByHash', [hash]);
    if (!tx) {
      if (observed) return await review(true);
      return Date.now() >= expires ? await review(false) : pending();
    }
    if (!same(tx.hash, hash) || (tx.chainId != null && (!quantity(tx.chainId) || BigInt(tx.chainId) !== BigInt(CHAIN_ID)))) return unavailable();

    // Use the very same receipt for inclusion, success and ERC-20 logs.
    const receipt = await rpc(env, 'eth_getTransactionReceipt', [hash]);
    if (!receipt) return observed ? await review(true) : pending();
    if (!same(receipt.transactionHash, hash) || !HEX_HASH.test(receipt.blockHash) || !quantity(receipt.blockNumber)) return unavailable();
    if (observed && !same(invoice.observed_block_hash, receipt.blockHash)) return await review(true);
    if (!same(tx.blockHash, receipt.blockHash) || !same(tx.blockNumber, receipt.blockNumber)) return unavailable();
    const block = await rpc(env, 'eth_getBlockByNumber', [receipt.blockNumber, false]);
    if (!block || !same(block.hash, receipt.blockHash)) return observed ? await review(true) : conflict();
    if (!same(block.number, receipt.blockNumber) || !quantity(block.timestamp)) return unavailable();
    if (receipt.status !== '0x1') return json({ status: 'error', reason: 'Transaction failed.' }, 400);

    const paidAt = Number(BigInt(block.timestamp)) * 1000;
    if (!Number.isSafeInteger(paidAt) || paidAt <= 0) return unavailable();
    // Block timestamps have second resolution. Do not reject a payment in the issue second.
    if (paidAt < Math.floor(created / 1000) * 1000) return conflict();
    if (paidAt >= expires) return observed ? await review(true) : await review(false);

    const asset = invoice.asset as PaymentAsset;
    const config = paymentAssetConfig(asset);
    if (!config || !HEX_ADDRESS.test(invoice.recipient) || /^0x0{40}$/i.test(invoice.recipient)
      || !/^[1-9][0-9]*$/.test(invoice.amount_wei)) return conflict();
    const token = config.tokenContract;
    if (token ? !same(invoice.token_contract, token) : invoice.token_contract != null) return conflict();
    const amount = BigInt(invoice.amount_wei);
    const recipientTopic = '0x' + '0'.repeat(24) + invoice.recipient.slice(2).toLowerCase();
    const signed=invoice.product==='pro-single'||invoice.product==='pro-month';
    if(signed&&(!HEX_ADDRESS.test(invoice.benefit_wallet)||!same(tx.from,invoice.benefit_wallet)))return json({status:'mismatch',reason:'Use the same wallet that requested the invoice.'},402);
    const valid = quantity(tx.value) && (token
      ? same(tx.to, token) && BigInt(tx.value) === 0n && Array.isArray(receipt.logs) &&
        receipt.logs.some((log: any) => same(log?.address, token) && (log.removed === undefined || log.removed === false)
          && same(log.transactionHash, hash) && same(log.blockHash, receipt.blockHash)
          && Array.isArray(log.topics) && log.topics.length === 3 && same(log.topics[0], TRANSFER_TOPIC)
          && HEX_HASH.test(log.topics[1]) && (!signed||same(log.topics[1],'0x'+'0'.repeat(24)+invoice.benefit_wallet.slice(2))) && same(log.topics[2], recipientTopic)
          && HEX_HASH.test(log.data) && BigInt(log.data) === amount)
      : same(tx.to, invoice.recipient) && BigInt(tx.value) === amount);
    // A typo must not consume another customer's transaction or lock this invoice.
    if (!valid) return json({ status: 'mismatch', reason: 'Asset, recipient, amount or Transfer event mismatch.' }, 402);

    const head = await rpc(env, 'eth_blockNumber', []);
    if (!quantity(head)) return unavailable();
    const depth = Math.max(0, Number(BigInt(head) - BigInt(receipt.blockNumber) + 1n));
    if (!Number.isSafeInteger(depth)) return unavailable();
    const required = confirmationsRequired(env);
    const confirmed = depth >= required;
    if (!confirmed && invoice.status === 'confirmed') return await review(true);
    const status = confirmed ? 'confirmed' : 'awaiting_confirmations';
    const fulfillment = invoice.fulfillment_status === 'delivered' ? 'delivered' : confirmed ? 'ready' : 'awaiting_confirmations';
    const reason = `${depth}/${required} confirmations`;
    const query = 'UPDATE invoices SET status=?, tx_hash=?, observed_block_hash=?, confirmations=?, verification_reason=?, fulfillment_status=?, updated_at=? WHERE invoice_id=?'
      + guard + ' AND NOT EXISTS (SELECT 1 FROM invoices WHERE tx_hash=? AND invoice_id<>?)';
    const result = await db.prepare(query).bind(status, hash, receipt.blockHash, depth, reason, fulfillment,
      new Date().toISOString(), id, ...snapshot, hash, id).run();
    if (!result.success || result.meta?.changes !== 1) return conflict();
    return json({ status, fulfillmentStatus: fulfillment, confirmations: depth, requiredConfirmations: required,
      asset, tokenContract: token, recipient: invoice.recipient, amountWei: invoice.amount_wei,
      amountUnits: invoice.amount_wei, observedBlockHash: receipt.blockHash, reason }, confirmed ? 200 : 202);
  } catch { return unavailable(); }
}

export async function getPaidReport(request: Request, env: PaymentEnv, scanId: string): Promise<Response> {
  const disabled = failClosed(env); if (disabled) return disabled;
  if (!SCAN_ID.test(scanId)) return json({ error: 'Not found.' }, 404);
  const bearer = request.headers.get('authorization') ?? ''; const tokenHash = bearer.startsWith('Bearer ') && bearer.length <= 207 ? await hashToken(bearer.slice(7)) : ''; const invoice = await env.PAYMENTS!.prepare("SELECT * FROM invoices WHERE scan_id = ? AND access_token_hash = ? AND status='confirmed' AND fulfillment_status IN ('ready', 'delivered') ORDER BY created_at DESC LIMIT 1").bind(scanId, tokenHash).first<any>();
  if (!invoice || !(await authorized(request, String(invoice.access_token_hash)))) return json({ error: 'Paid report is not available.' }, 404);
  const report = await env.PAYMENTS!.prepare('SELECT scan_id, report_hash, network, contract, snapshot_block, json_report, markdown_report, created_at FROM reports WHERE scan_id = ?').bind(scanId).first<any>();
  if (!report || report.scan_id !== scanId || report.report_hash !== invoice.report_hash
    || typeof report.json_report !== 'string' || typeof report.markdown_report !== 'string'
    || await hashToken(report.json_report + '\n' + report.markdown_report) !== invoice.report_hash) return json({ error: 'Report integrity check failed.' }, 500);
  if (invoice.fulfillment_status === 'delivered') {
    const current = await env.PAYMENTS!.prepare("SELECT invoice_id FROM invoices WHERE invoice_id=? AND fulfillment_status='delivered' AND fulfillment_ref=? AND status='confirmed' AND report_hash=? AND access_token_hash=?")
      .bind(invoice.invoice_id, invoice.fulfillment_ref, report.report_hash, tokenHash).first();
    if (!current) return json({ error: 'Delivery is no longer available.' }, 409);
    return json({ ...report, delivery: 'delivered', redelivered: true });
  }
  const now = new Date().toISOString();
  const fulfillmentRef = `report:${scanId}:${crypto.randomUUID()}`;
  await env.PAYMENTS!.prepare("UPDATE invoices SET fulfillment_status='delivered', fulfillment_ref=?, fulfilled_at=?, updated_at=? WHERE invoice_id=? AND fulfillment_status='ready' AND status='confirmed'").bind(fulfillmentRef, now, now, invoice.invoice_id).run();
  const claimed = await env.PAYMENTS!.prepare("SELECT invoice_id FROM invoices WHERE invoice_id=? AND fulfillment_status='delivered' AND fulfillment_ref=? AND status='confirmed'").bind(invoice.invoice_id, fulfillmentRef).first();
  if (!claimed) return json({ error: 'Paid report delivery was already completed or is no longer available.' }, 409);
  return json({ ...report, delivery: 'delivered' });
}

export async function reconcileInvoice(request: Request, env: PaymentEnv, invoiceId: string): Promise<Response> {
  const disabled = failClosed(env); if (disabled) return disabled;
  if (!env.PAYMENT_OPERATOR_KEY) return json({ error: 'Not found.' }, 404);
  const providedKey = request.headers.get('x-operator-key') ?? '';
  if (!providedKey || !(await constantTimeEqual(providedKey, env.PAYMENT_OPERATOR_KEY))) return json({ error: 'Not found.' }, 404);
  if (!/^lg_[0-9a-f-]{36}$/i.test(invoiceId)) return json({ error: 'Invalid invoiceId.' }, 400);
  const now = new Date().toISOString();
  // Preserve payment evidence. The prior status is the queue reason, never a refund instruction.
  const changed = await env.PAYMENTS!.prepare(`
    UPDATE invoices SET fulfillment_status='refund_manual_review', reconciled_at=?, updated_at=?
    WHERE invoice_id=? AND reconciled_at IS NULL AND fulfilled_at IS NULL AND fulfillment_ref IS NULL
      AND fulfillment_status IN ('manual_review','refund_manual_review','awaiting_payment','awaiting_confirmations')
      AND status IN ('expired','mismatch','reorged','error')
    RETURNING status, reconciled_at
  `).bind(now, now, invoiceId).first<{status: string; reconciled_at: string}>();
  if (!changed) {
    const exists = await env.PAYMENTS!.prepare('SELECT invoice_id FROM invoices WHERE invoice_id = ?').bind(invoiceId).first();
    return exists ? json({ error: 'Already reviewed or ineligible for manual review.' }, 409) : json({ error: 'Not found.' }, 404);
  }
  return json({ invoiceId, status: 'refund_manual_review', action: 'manual_review_only',
    reason: changed.status, recordedAt: changed.reconciled_at });
}
