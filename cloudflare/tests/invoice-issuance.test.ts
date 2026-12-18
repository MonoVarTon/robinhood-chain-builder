import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { reconcileInvoice, getInvoice, getPaidReport, verifyPayment, createInvoice, type PaymentEnv } from '../src/payment-api.js';

const scanId = 'scan_12345678-1234-1234-1234-123456789012';
const recipient = '0x' + 'Ab'.repeat(20);
const proof = 'c'.repeat(64);
const holder = '0x' + '11'.repeat(20);
const usdg = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
const key = 'test-invoice-key-0001';
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const sql = (name: string) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

function fixture(t: TestContext, rpc?: (method: string, params: string[]) => unknown) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(sql('payment-schema.sql'));
  for (const file of readdirSync(new URL('../migrations/', import.meta.url)).filter(n => n.endsWith('.sql')).sort()) {
    db.exec(sql('migrations/' + file));
  }
  db.prepare("INSERT INTO reports VALUES (?, ?, 'mainnet', 'fixture', '1', '{}', 'text', '2026-01-01')").run(scanId, digest('{}\ntext'));
  db.prepare("INSERT INTO holder_proofs VALUES (?, ?, '2099-01-01', '2026-01-01')").run(digest(proof), holder);

  const settings = { price: '3000.00', unavailable: false, calls: 0, history: true, rpcDown: false };
  const hooks: { afterRead?: (query: string) => void } = {};
  const unexpected: string[] = [];
  const blocks: string[] = [];
  t.after(() => assert.deepEqual(unexpected, []));
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === 'https://api.coinbase.com/v2/prices/ETH-USD/spot') {
      settings.calls++;
      if (settings.unavailable) return new Response('', { status: 503 });
      return Response.json({ data: { amount: settings.price } });
    }
    if (url === 'https://rpc.invalid' && init.method === 'POST') {
      if (settings.rpcDown) return new Response('', { status: 503 });
      const { method, params } = JSON.parse(String(init.body));
      if (rpc) return Response.json({ result: rpc(method, params) });
      if (method === 'eth_chainId') return Response.json({ result: '0x1237' });
      if (method === 'eth_blockNumber') return Response.json({ result: '0x2710' });
      if (method === 'eth_call') {
        blocks.push(params[1]);
        const atThreshold = params[1] === 'latest' || settings.history;
        return Response.json({ result: '0x' + (3333333n * 10n ** 18n - (atThreshold ? 0n : 1n)).toString(16) });
      }
    }
    unexpected.push(url);
    throw new Error('Unexpected network request');
  });
  // A deterministic suffix allows exact arithmetic checks and forced collisions.
  const random = { value: 0 };
  t.mock.method(crypto, 'getRandomValues', (arr: Uint32Array) => arr.fill(random.value));
  const env: PaymentEnv = {
    PAYMENT_RECEIVER: recipient, ROBINHOOD_MAINNET_RPC: 'https://rpc.invalid',
    LAUNCH_GATE_PRICE_USD_CENTS: '2900',
    PAYMENTS: { prepare(query) {
      const statement = db.prepare(query);
      let args: SQLInputValue[] = [];
      return {
        bind(...values) { args = values as SQLInputValue[]; return this; },
        async first<T>() { const row = statement.get(...args); hooks.afterRead?.(query); return (row ?? null) as T | null; },
        async run() { return { success: true, meta: { changes: Number(statement.run(...args).changes) } }; },
      };
    } },
  };
  const issue = (asset: string, discount = false, id = key, scan = scanId) =>
    createInvoice(new Request('https://local.invalid/api/invoices', {
      method: 'POST', headers: { 'Idempotency-Key': id, 'content-type': 'application/json' },
      body: JSON.stringify({ scanId: scan, asset, ...(discount ? { benefit: 'holder_discount', holderProof: proof } : {}) }),
    }), env);
  const rows = () => db.prepare('SELECT * FROM invoices').all();
  return { hooks, issue, env, rows, blocks, settings, db, random };
}

for (const asset of ['ETH','USDG']) for (const discounted of [false,true]) {
  test('invoice ' + asset + (discounted ? ' with 369' : ' standard'), async t => {
    const { issue, settings, rows, blocks, env } = fixture(t);
    const response = await issue(asset,discounted);
    assert.equal(response.status,201);
    const bill = await response.json() as Record<string,any>;
    const cents = discounted ? 2320 : 2900;
    const base = asset === 'ETH' ? (discounted ? 7733333333333334n : 9666666666666667n)
      : (discounted ? 23200000n : 29000000n);
    assert.equal(bill.quotedUsdCents,cents);
    assert.equal(bill.basePriceUsdCents,2900);
    assert.equal(bill.discountPercent,discounted ? 20 : 0);
    assert.equal(bill.amountUnits,(base+1n).toString());
    assert.equal(bill.amountWei,bill.amountUnits);
    assert.equal(bill.asset,asset);
    assert.equal(bill.tokenDecimals,asset === 'ETH' ? 18 : 6);
    assert.equal(bill.tokenContract,asset === 'ETH' ? undefined : usdg);
    assert.equal(bill.network,'mainnet');
    assert.equal(bill.chainId,4663);
    assert.equal(bill.recipient,recipient.toLowerCase());
    assert.equal(Date.parse(bill.expiresAt)-Date.parse(bill.createdAt),900000);
    assert.deepEqual(blocks,discounted ? ['latest','0xfa0'] : []);
    const [saved] = rows();
    assert.equal(saved.report_hash, digest('{}\ntext'));
    assert.equal(saved.scan_id,scanId);
    assert.equal(saved.access_token_hash,digest(bill.accessToken));
    assert.equal(saved.idempotency_key_hash,digest(key));
    assert.equal(saved.amount_wei,bill.amountUnits);
    assert.equal(saved.benefit_wallet,discounted ? holder : null);
    assert.equal(saved.token_contract,bill.tokenContract ?? null);
    settings.price='4000';
    env.LAUNCH_GATE_PRICE_USD_CENTS='4900';
    const replay = await issue(asset,discounted);
    assert.equal(replay.status,200);
    const again = await replay.json() as Record<string,any>;
    for (const field of ['invoiceId','amountUnits','asset','recipient','expiresAt','createdAt','quotedUsdCents']) {
      assert.equal(again[field],bill[field]);
    }
    assert.equal(again.basePriceUsdCents,2900);
    assert.ok(!('accessToken' in again));
    assert.equal(settings.calls,asset==='ETH' ? 1 : 0);
    assert.equal((await issue(asset==='ETH' ? 'USDG' : 'ETH',discounted)).status,409);
    assert.equal((await issue(asset,!discounted)).status,409);
    assert.equal((await issue(asset,discounted,key,scanId.replace('1234','9999'))).status,409);
    assert.equal(rows().length,1);
  });
}

test('invalid receiver blocks issuance before reading a rate', async t => {
  const { env,issue,settings,rows } = fixture(t);
  for (const bad of ['','0x123','0x'+'0'.repeat(40)]) {
    env.PAYMENT_RECEIVER=bad;
    assert.equal((await issue('ETH')).status,503);
  }
  assert.equal(settings.calls,0);
  assert.equal(rows().length,0);
});

test('bad or unavailable ETH quotes never produce a payable invoice', async t => {
  const { issue,settings,rows }=fixture(t);
  for (const amount of ['0','NaN','49.99','1000001','0x1000']) {
    settings.price=amount;
    assert.equal((await issue('ETH')).status,502);
  }
  settings.unavailable=true;
  assert.equal((await issue('ETH')).status,502);
  assert.equal(rows().length,0);
});

test('missing snapshot, expired proof, insufficient history and unavailable RPC', async t => {
  const { db,issue,settings,rows }=fixture(t);
  assert.equal((await issue('ETH',false,key,scanId.replace('1234','9999'))).status,404);
  settings.history=false;
  assert.equal((await issue('USDG',true)).status,403);
  settings.rpcDown=true;
  assert.equal((await issue('USDG',true)).status,502);
  db.exec("UPDATE holder_proofs SET expires_at='2000-01-01'");
  assert.equal((await issue('USDG',true)).status,403);
  assert.equal(rows().length,0);
});

test('one active amount per asset and a bounded retry when suffixes collide', async t => {
  const { issue,rows,random,env }=fixture(t);
  env.PAYMENT_QUOTE_TTL_SECONDS='60';
  const first = await issue('USDG');
  assert.equal(first.status,201);
  assert.equal((await issue('USDG',false,key+'b')).status,503);
  random.value=9998;
  assert.equal((await issue('USDG',false,key+'b')).status,201);
  assert.deepEqual(rows().map(x=>x.amount_wei).sort(),['29000001','29009999']);
  const [row]=rows();
  assert.equal(Date.parse(String(row.expires_at))-Date.parse(String(row.created_at)),60000);
});

test('simultaneous issuance returns only one access token for the same key', async t => {
  const { issue,rows }=fixture(t);
  const pair=await Promise.all([issue('ETH'),issue('ETH')]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,201]);
  const bills=await Promise.all(pair.map(r=>r.json() as Promise<Record<string,unknown>>));
  assert.equal(bills[0].invoiceId,bills[1].invoiceId);
  assert.equal(bills.filter(b=>'accessToken' in b).length,1);
  assert.equal(rows().length,1);
});

test('concurrent distinct keys cannot reserve the same active amount', async t => {
  const { issue,rows }=fixture(t);
  const pair=await Promise.all([issue('USDG'),issue('USDG',false,key+'other')]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[201,503]);
  assert.equal(rows().length,1);
});

test('rounds the provider decimal once, rounds wei up, and keeps the top ETH suffix', async t => {
  const { issue,settings,random,env }=fixture(t);
  settings.price='3000.1234565';
  random.value=99998;
  env.PAYMENT_QUOTE_TTL_SECONDS='901';
  const bill=await (await issue('ETH')).json() as Record<string,any>;
  assert.equal(bill.quotePriceUsd,3000.123457);
  const wei=BigInt(bill.amountWei)-99999n;
  const numerator=2900n * 10n**22n;
  assert.ok((wei-1n)*3000123457n < numerator && wei*3000123457n >= numerator);
  assert.equal(Date.parse(bill.expiresAt)-Date.parse(bill.createdAt),900000);
});

test('invalid price configuration cannot create a free or fractional invoice', async t => {
  const { issue,env,rows }=fixture(t);
  for (const value of ['0','-5','29.00','1e2','9007199254740992']) {
    env.LAUNCH_GATE_PRICE_USD_CENTS=value;
    assert.equal((await issue('USDG')).status,503);
  }
  assert.equal(rows().length,0);
});

test('an expired key replays the original deadline and never reissues access', async t => {
  const { issue,db,rows }=fixture(t);
  assert.equal((await issue('USDG')).status,201);
  db.exec("UPDATE invoices SET expires_at='2000-01-01',status='expired'");
  const replay=await issue('USDG');
  assert.equal(replay.status,200);
  const data=await replay.json() as Record<string,unknown>;
  assert.equal(data.status,'expired');
  assert.equal(data.expiresAt,'2000-01-01');
  assert.ok(!('accessToken' in data));
  assert.equal(rows().length,1);
});

test('does not invent a base price if two prices round to the same holder quote', async t => {
  const { issue,env }=fixture(t);
  env.LAUNCH_GATE_PRICE_USD_CENTS='2902';
  assert.equal((await issue('USDG',true)).status,201);
  env.LAUNCH_GATE_PRICE_USD_CENTS='4900';
  const replay = await (await issue('USDG',true)).json() as Record<string,unknown>;
  assert.equal(replay.quotedUsdCents,2322);
  assert.ok(!('basePriceUsdCents' in replay));
});

const txHash = '0x' + 'a'.repeat(64);
const otherHash = '0x' + 'b'.repeat(64);
const blockHash = '0x' + 'c'.repeat(64);
const hex = (x: bigint | number) => '0x' + x.toString(16);

async function payment(t: TestContext, asset = 'ETH') {
  const calls: string[] = [];
  const responses: Record<string, any> = { eth_chainId: '0x1237', eth_blockNumber: '0x11' };
  const context = fixture(t, (method, params) => {
    calls.push(method);
    const result = responses[method];
    return typeof result === 'function' ? result(params) : result;
  });
  const bill = await (await context.issue(asset)).json() as any;
  const token = asset === 'USDG';
  const amount = BigInt(bill.amountUnits);
  const block = { hash: blockHash, number: '0x10', timestamp: hex(Math.ceil(Date.parse(bill.createdAt) / 1000)) };
  const tx = { hash: txHash, blockHash, blockNumber: block.number, chainId: '0x1237',
    to: token ? usdg : bill.recipient, value: token ? '0x0' : hex(amount) };
  const log = { address: usdg, transactionHash: txHash, blockHash, removed: false,
    topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
      '0x' + '0'.repeat(24) + '1'.repeat(40), '0x' + '0'.repeat(24) + bill.recipient.slice(2)],
    data: '0x' + amount.toString(16).padStart(64,'0') };
  const receipt = { transactionHash: txHash, status: '0x1', blockNumber: block.number, blockHash, logs: token ? [log] : [] };
  Object.assign(responses, { eth_getTransactionByHash: tx, eth_getTransactionReceipt: receipt, eth_getBlockByNumber: block });
  const headers = { authorization: 'Bearer ' + bill.accessToken };
  const verify = (hash = txHash) => verifyPayment(new Request('https://local.invalid/verify', {
    method: 'POST', headers, body: JSON.stringify({ invoiceId: bill.invoiceId, txHash: hash }),
  }), context.env);
  const report = () => getPaidReport(new Request('https://local.invalid/report', { headers }), context.env, scanId);
  return { ...context, calls, responses, bill, tx, receipt, log, block, verify, report };
}

for (const asset of ['ETH', 'USDG']) {
  test(asset + ' waits for a receipt, counts 0/1/2, preserves delivery on retry', async t => {
    const p = await payment(t, asset);
    p.responses.eth_getTransactionReceipt = null;
    assert.equal((await p.verify()).status, 202);
    assert.equal(p.rows()[0].tx_hash, null);
    p.responses.eth_getTransactionReceipt = p.receipt;
    for (const depth of [0,1,2]) {
      p.responses.eth_blockNumber = hex(15 + depth);
      const result = await p.verify();
      assert.equal(result.status, depth < 2 ? 202 : 200);
      assert.equal((await result.json() as any).confirmations, depth);
      if (depth < 2) assert.notEqual((await p.report()).status, 200);
    }
    assert.equal((await p.report()).status, 200);
    const ref = p.rows()[0].fulfillment_ref;
    assert.ok(ref);
    assert.equal((await p.verify()).status, 200);
    assert.equal(p.rows()[0].fulfillment_status, 'delivered');
    assert.equal((await (await p.report()).json() as any).redelivered, true);
    assert.equal(p.rows()[0].fulfillment_ref, ref);
    assert.equal(p.calls.filter(x => x === 'eth_getTransactionReceipt').length, 5);
    assert.equal((await p.verify(otherHash)).status, 409);
  });

  for (const loss of ['transaction', 'receipt', 'block']) test(asset + ' stops after loss of ' + loss, async t => {
    const p = await payment(t, asset);
    assert.equal((await p.verify()).status, 200);
    if (loss === 'transaction') p.responses.eth_getTransactionByHash = null;
    if (loss === 'receipt') p.responses.eth_getTransactionReceipt = null;
    if (loss === 'block') p.block.hash = otherHash;
    assert.equal((await p.verify()).status, 409);
    assert.equal(p.rows()[0].status, 'reorged');
    assert.notEqual((await p.report()).status, 200);
    p.responses.eth_getTransactionByHash = p.tx;
    p.responses.eth_getTransactionReceipt = p.receipt;
    p.block.hash = blockHash;
    assert.equal((await p.verify()).status, 409);
  });
}

type Sample = Awaited<ReturnType<typeof payment>>;
const invalid: Record<string, (p: Sample) => void> = {
  network: p => p.responses.eth_chainId = '0x1',
  chain: p => p.tx.chainId = '0x1',
  recipient: p => p.tx.to = usdg,
  amount: p => p.tx.value = '0x1',
  failed: p => p.receipt.status = '0x0',
  transaction: p => p.tx.hash = otherHash,
  receipt: p => p.receipt.transactionHash = otherHash,
  block: p => p.block.hash = otherHash,
  height: p => p.tx.blockNumber = '0x11',
  old: p => p.block.timestamp = '0x1',
  late: p => p.block.timestamp = hex(Math.ceil(Date.parse(p.bill.expiresAt)/1000)),
  'USDG asset': p => p.log.address = recipient,
  'USDG removed': p => p.log.removed = true,
  'USDG amount': p => p.log.data = '0x' + '1'.repeat(64),
  'USDG recipient': p => p.log.topics[2] = p.log.topics[1],
  'USDG foreign log': p => p.log.transactionHash = otherHash,
  'USDG missing event': p => p.receipt.logs = [],
};
for (const [name, change] of Object.entries(invalid)) test('rejects invalid ' + name, async t => {
  const p = await payment(t, name.startsWith('USDG') ? 'USDG' : 'ETH');
  change(p);
  assert.ok((await p.verify()).status >= 400);
  assert.notEqual((await p.report()).status, 200);
  assert.equal(p.rows()[0].tx_hash, null);
});

test('two valid concurrent hashes cannot replace each other', async t => {
  const p = await payment(t);
  p.responses.eth_getTransactionByHash = ([hash]: string[]) => ({ ...p.tx, hash });
  p.responses.eth_getTransactionReceipt = ([hash]: string[]) => ({ ...p.receipt, transactionHash: hash });
  const results = await Promise.all([p.verify(), p.verify(otherHash)]);
  assert.deepEqual(results.map(x => x.status).sort(), [200,409]);
  assert.equal(p.rows()[0].tx_hash, results[0].ok ? txHash : otherHash);
});

test('another invoice cannot reuse a recorded hash', async t => {
  const p = await payment(t);
  p.random.value = 42;
  const other = await (await p.issue('ETH', false, 'second-invoice-test')).json() as any;
  p.db.prepare('UPDATE invoices SET tx_hash=? WHERE invoice_id=?').run(txHash, other.invoiceId);
  assert.equal((await p.verify()).status, 409);
  assert.notEqual((await p.report()).status, 200);
});

test('RPC failures never expose internal errors', async t => {
  const p = await payment(t);
  p.responses.eth_chainId = () => { throw new Error('private diagnostic'); };
  const response = await p.verify();
  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), /private diagnostic/);
});

test('recheck cannot release a manual hold', async t => {
  const p = await payment(t);
  p.db.exec("UPDATE invoices SET status='mismatch', fulfillment_status='manual_review'");
  assert.equal((await p.verify()).status, 409);
  assert.equal(p.rows()[0].fulfillment_status, 'manual_review');
});

test('a late verification can recover an expired invoice mined on time', async t => {
  const p = await payment(t);
  p.db.exec("UPDATE invoices SET status='expired', fulfillment_status='manual_review'");
  assert.equal((await p.verify()).status, 200);
});

test('recheck delivery after a reorg during report loading', async t => {
  const p = await payment(t);
  assert.equal((await p.verify()).status, 200);
  assert.equal((await p.report()).status, 200);
  p.hooks.afterRead = query => {
    if (query.includes('FROM reports')) p.db.exec("UPDATE invoices SET status='reorged', fulfillment_status='refund_manual_review'");
  };
  assert.equal((await p.report()).status, 409);
});

// The chain records whole seconds. D1 preserves milliseconds. Verification happens later.
for (const asset of ['ETH', 'USDG']) {
  for (const [ms, offset, accepted] of [
    [0, -1, true], [0, 0, false], [0, 1, false], [522, 0, true], [522, 1, false],
  ] as const) {
    test(asset + ' paid at expiry second ' + offset + 's with ' + ms + 'ms remainder', async t => {
      const p = await payment(t, asset);
      const deadline = Date.parse('2025-01-01T12:15:00Z') + ms;
      t.mock.method(Date, 'now', () => deadline + 86_400_000);
      p.db.prepare("UPDATE invoices SET created_at=?, expires_at=?")
        .run(new Date(deadline - 900_000).toISOString(), new Date(deadline).toISOString());
      p.block.timestamp = hex(Math.floor(deadline / 1000) + offset);
      const response = await p.verify();
      assert.equal(response.status, accepted ? 200 : 402);
      assert.equal(p.rows()[0].status, accepted ? 'confirmed' : 'expired');
      assert.equal(p.rows()[0].fulfillment_status, accepted ? 'ready' : 'manual_review');
      assert.equal((await p.report()).status, accepted ? 200 : 404);
    });
  }
}

test('quote expiry is read-only and independent of the stored payment status', async t => {
  const p = await payment(t);
  const deadline = Date.parse(p.bill.expiresAt);
  const initial = p.rows();
  let now = deadline - 1;
  t.mock.method(Date, 'now', () => now);
  const read = (token: string) => getInvoice(new Request('https://local.invalid/invoice', {
    headers: { authorization: 'Bearer ' + token },
  }), p.env, p.bill.invoiceId);
  assert.equal((await read('wrong')).status, 404);
  for (const offset of [-1, 0, 1]) {
    now = deadline + offset;
    const invoice = await (await read(p.bill.accessToken)).json() as any;
    assert.equal(invoice.quoteExpired, offset >= 0);
    assert.equal(invoice.status, 'created');
    assert.equal(invoice.access_token_hash, undefined);
  }
  assert.deepEqual(p.rows(), initial);
  assert.equal((await p.verify()).status, 200);
  const paid = await (await read(p.bill.accessToken)).json() as any;
  assert.equal(paid.quoteExpired, true);
  assert.equal(paid.status, 'confirmed');
  assert.equal((await p.report()).status, 200);
});

test('a late check after an earlier expiry lookup still honors inclusion on time', async t => {
  const p = await payment(t);
  const deadline = Date.parse(p.bill.expiresAt);
  t.mock.method(Date, 'now', () => deadline + 60_000);
  p.responses.eth_getTransactionByHash = null;
  assert.equal((await p.verify()).status, 402);
  assert.equal(p.rows()[0].status, 'expired');
  p.responses.eth_getTransactionByHash = p.tx;
  assert.equal((await p.verify()).status, 200);
  assert.equal((await p.report()).status, 200);
});

for (const field of ['json_report','markdown_report']) test('rejects changed ' + field + ' with unchanged stored hash', async t => {
  const p = await payment(t);
  assert.equal((await p.verify()).status, 200);
  p.db.exec("UPDATE reports SET " + field + "='changed'");
  assert.equal((await p.report()).status, 500);
  assert.equal(p.rows()[0].fulfillment_status, 'ready');
});

test('paid report is bound to its scan and bearer, including after delivery', async t => {
  const p = await payment(t);
  assert.equal((await p.verify()).status, 200);
  const read = (id: string, token: string) => getPaidReport(new Request('https://local.invalid/report', {
    headers: { authorization: 'Bearer ' + token },
  }), p.env, id);
  const other = 'scan_00000000-0000-0000-0000-000000000000';
  assert.equal((await read(other, p.bill.accessToken)).status, 404);
  assert.equal((await read(scanId, 'wrong')).status, 404);
  const report = await (await p.report()).json() as any;
  assert.equal(report.scan_id, scanId);
  assert.equal(report.report_hash, digest(report.json_report + '\n' + report.markdown_report));
  p.db.exec("UPDATE reports SET markdown_report='changed'");
  assert.equal((await p.report()).status, 500);
});

test('manual review only acknowledges one actual transition, without disclosing access', async t => {
  const p = fixture(t);
  const response = await p.issue('ETH');
  assert.equal(response.ok, true);
  const id = String(p.rows()[0].invoice_id);
  const run = (invoice = id) => reconcileInvoice(new Request('https://local.invalid', {
    method: 'POST', headers: { 'x-operator-key': 'fixture-only' },
  }), { ...p.env, PAYMENT_OPERATOR_KEY: 'fixture-only' }, invoice);
  assert.equal((await run('lg_' + crypto.randomUUID())).status, 404);
  assert.equal((await run()).status, 409);
  for (const reason of ['expired', 'mismatch', 'reorged', 'error']) {
    p.db.prepare("UPDATE invoices SET status=?, fulfillment_status='manual_review', reconciled_at=NULL").run(reason);
    const responses = await Promise.all([run(), run()]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    const row = p.rows()[0];
    assert.equal(row.fulfillment_status, 'refund_manual_review');
    assert.equal(row.status, reason);
    assert.ok(row.reconciled_at);
    assert.deepEqual(await responses.find(r => r.ok)!.json(), { invoiceId: id, action: 'manual_review_only',
      status: 'refund_manual_review', reason, recordedAt: row.reconciled_at });
    assert.equal((await run()).status, 409);
    assert.deepEqual(p.rows()[0], row);
  }
  p.db.exec("UPDATE invoices SET status='reorged', fulfillment_status='delivered', reconciled_at=NULL");
  assert.equal((await run()).status, 409);
});
