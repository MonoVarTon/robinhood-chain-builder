import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { reviewEvidence, type WorkerEvidence } from '../src/ai-review.js';

const evidence: WorkerEvidence[] = [{
  id: 'privileged.pause', category: 'privileged_function', status: 'confirmed', title: 'pause selector',
  explanation: 'A known selector appears in runtime bytecode; reachability is not established.', method: 'bounded runtime selector scan', confidence: 'low',
  rawValue: '0x8456cb59', address: '0x1234567890123456789012345678901234567890', blockNumber: '100',
}];
const completed = {
  schemaVersion: 'worker-ai-review-0.1', status: 'completed', summary: 'One bounded selector was observed; callability is unknown.',
  observations: [{ title: 'Pause-like selector', explanation: 'A selector match is a clue, not proof of an executable function.', evidenceRefs: ['privileged.pause'], nextStep: 'Check verified source and authorization paths.', confidence: 'low' }],
  unknowns: ['Reachability and access controls were not examined.'],
};
const config = { AI_REVIEW_ENDPOINT: 'https://ai.example/v1', AI_REVIEW_API_KEY: 'test-only-secret', AI_REVIEW_MODEL: 'test-model' };
const fetchResponse = (content: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });

describe('Worker AI evidence interpretation', () => {
  it('does not call a provider when endpoint, model or secret is missing', async () => {
    let called = false;
    const result = await reviewEvidence({ AI_REVIEW_ENDPOINT: 'https://ai.example/v1', AI_REVIEW_MODEL: 'm' }, 'testnet', '100', evidence, async () => { called = true; return new Response(); });
    assert.equal(result.status, 'not_configured');
    assert.equal(called, false);
  });
  it('sends only selected evidence fields and accepts citations to real IDs', async () => {
    let captured = '';
    const result = await reviewEvidence(config, 'testnet', '100', evidence, async (_url, init) => {
      captured = String(init?.body ?? '');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-only-secret');
      return fetchResponse(completed);
    });
    assert.equal(result.status, 'completed');
    assert.deepEqual(result.observations[0]?.evidenceRefs, ['privileged.pause']);
    assert.equal(captured.includes(evidence[0]!.address!), false);
    assert.equal(captured.includes(evidence[0]!.rawValue!), false);
  });
  it('rejects AI observations that cite evidence not present in the scan', async () => {
    const unsupported = structuredClone(completed);
    unsupported.observations[0]!.evidenceRefs = ['made-up-id'];
    const result = await reviewEvidence(config, 'testnet', '100', evidence, async () => fetchResponse(unsupported));
    assert.equal(result.status, 'invalid');
    assert.equal(result.observations.length, 0);
    assert.match(result.summary, /evidence references failed validation/);
  });
  it('rejects IP literals and local hostnames before making a request', async () => {
    const endpoints = [
      'https://127.1/v1', 'https://2130706433/v1', 'https://0x7f000001/v1',
      'https://10.0.0.1/v1', 'https://8.8.8.8/v1', 'https://[::1]/v1',
      'https://[fc00::1]/v1', 'https://localhost./v1', 'https://ai.internal/v1',
    ];
    for (const endpoint of endpoints) {
      let called = false;
      const result = await reviewEvidence({ ...config, AI_REVIEW_ENDPOINT: endpoint }, 'testnet', '100', evidence, async () => { called = true; return new Response(); });
      assert.equal(result.status, 'unavailable', endpoint);
      assert.equal(called, false, endpoint);
    }
  });
  it('refuses non-HTTPS provider endpoints without making a request', async () => {
    let called = false;
    const result = await reviewEvidence({ ...config, AI_REVIEW_ENDPOINT: 'http://ai.example/v1' }, 'testnet', '100', evidence, async () => { called = true; return new Response(); });
    assert.equal(result.status, 'unavailable');
    assert.equal(called, false);
  });
});
