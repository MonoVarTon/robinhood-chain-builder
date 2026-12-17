import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { createInvoice, type PaymentEnv } from '../src/payment-api.js';

const scanId = 'scan_12345678-1234-1234-1234-123456789012';
const recipient = '0x' + 'Ab'.repeat(20);
const proof = 'c'.repeat(64);
const holder = '0x' + '11'.repeat(20);
const usdg = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
const key = 'test-invoice-key-0001';
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const sql = (name: string) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(sql('payment-schema.sql'));
  for (const file of readdirSync(new URL('../migrations/', import.meta.url)).filter(n => n.endsWith('.sql')).sort()) {
    db.exec(sql('migrations/' + file));
  }
  db.prepare("INSERT INTO reports VALUES (?, 'snapshot', 'mainnet', 'fixture', '1', '{}', 'text', '2026-01-01')").run(scanId);
  db.prepare("INSERT INTO holder_proofs VALUES (?, ?, '2099-01-01', '2026-01-01')").run(digest(proof), holder);

  const settings = { price: '3000.00', unavailable: false, calls: 0, history: true, rpcDown: false };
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
        async first<T>() { return (statement.get(...args) ?? null) as T | null; },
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
  return { issue, env, rows, blocks, settings, db, random };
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
    assert.equal(saved.report_hash,'snapshot');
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
