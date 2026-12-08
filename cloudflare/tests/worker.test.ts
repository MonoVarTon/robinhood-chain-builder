import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { calculateAmountWeiFromUsdCents, calculateTokenAmountFromUsdCents } from '../src/payment-api.js';
const env = { ASSETS: { fetch: async (request: Request) => new Response(`asset:${new URL(request.url).pathname}`) } };

describe('public worker boundary', () => {
  it('returns 404 for operator and payment routes', async () => {
    for (const path of ['/operator', '/api/operator/intakes', '/checkout', '/api/payment']) {
      const response = await worker.fetch(new Request(`https://example.test${path}`), env);
      assert.equal(response.status, 404, path);
    }
  });
  it('does not expose intake or feedback API routes', async () => {
    assert.equal((await worker.fetch(new Request('https://example.test/api/feedback'), env)).status, 404);
    assert.equal((await worker.fetch(new Request('https://example.test/api/intake'), env)).status, 404);
  });
  it('rejects scan bodies before RPC and does not require a D1 database', async () => {
    const response = await worker.fetch(new Request('https://example.test/api/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contractAddress: 'invalid', network: 'mainnet' }) }), env);
    assert.equal(response.status, 400);
  });
  it('fails closed for on-chain payment until the new D1 binding is configured', async () => {
    const invoice = await worker.fetch(new Request('https://example.test/api/invoices', { method: 'POST' }), env);
    assert.equal(invoice.status, 503);
    const verify = await worker.fetch(new Request('https://example.test/api/payments/verify', { method: 'POST', body: '{}' }), env);
    assert.equal(verify.status, 503);
  });
  it('reports no project scan cap and does not invent remaining account quota', async () => {
    const response = await worker.fetch(new Request('https://example.test/api/status'), env);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { service: 'public-beta', scanner: 'active', payments: 'disabled-until-durable-fulfillment-is-configured', productScanLimit: null, fullReportPriceUsdCents: 2900, platformAndPublicRpcQuotasApply: true });
  });
  it('fails closed when the WalletConnect Project ID is missing or malformed', async () => {
    const missing = await worker.fetch(new Request('https://example.test/api/wallet-connect-config'), env);
    assert.equal(missing.status, 503);
    const malformed = await worker.fetch(new Request('https://example.test/api/wallet-connect-config'), { ...env, REOWN_PROJECT_ID: 'not-a-project-id' });
    assert.equal(malformed.status, 503);
  });
  it('returns only a valid public WalletConnect Project ID from Worker configuration', async () => {
    const projectId = 'a'.repeat(32);
    const response = await worker.fetch(new Request('https://example.test/api/wallet-connect-config'), { ...env, REOWN_PROJECT_ID: projectId });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { projectId });
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });
  it('serves only requested static assets with security headers', async () => {
    const response = await worker.fetch(new Request('https://example.test/'), env);
    assert.equal(await response.text(), 'asset:/scan.html');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    const csp = response.headers.get('content-security-policy') ?? '';
    assert.match(csp, /fonts\.googleapis\.com/);
    assert.match(csp, /wss:\/\/relay\.walletconnect\.com/);
    assert.match(csp, /rpc\.mainnet\.chain\.robinhood\.com/);
    assert.doesNotMatch(csp, /connect-src\s+\*/);
    assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
  });
  it('maps the privacy route to the public privacy page', async () => {
    assert.equal(await (await worker.fetch(new Request('https://example.test/privacy'), env)).text(), 'asset:/privacy.html');
  });
  it('keeps the existing /scan page alias', async () => {
    assert.equal(await (await worker.fetch(new Request('https://example.test/scan'), env)).text(), 'asset:/scan.html');
  });
  it('converts configured USD cents to native wei without a 100x scale error', () => {
    const priceMicros = 1411_915_000n;
    const amountWei = calculateAmountWeiFromUsdCents(priceMicros, 2900n);
    assert.equal(amountWei, 20_539_480_067_851_111n);
    assert.ok(amountWei < 30_000_000_000_000_000n);
  });
  it('converts configured USD cents to exact USDG token units', () => {
    assert.equal(calculateTokenAmountFromUsdCents(2900n, 6), 29_000_000n);
  });
  it('rate limits repeated POST /api/scan calls from the same IP with 429', async () => {
    const ip = '203.0.113.42';
    for (let i = 0; i < 10; i += 1) {
      const res = await worker.fetch(new Request('https://example.test/api/scan', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ contractAddress: 'invalid' }) }), env);
      assert.equal(res.status, 400);
    }
    const limited = await worker.fetch(new Request('https://example.test/api/scan', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ contractAddress: 'invalid' }) }), env);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  });
});
