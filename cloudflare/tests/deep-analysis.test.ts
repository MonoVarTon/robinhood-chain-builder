import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runDeepAnalysis } from '../src/deep-analysis.js';

const originalFetch = globalThis.fetch;

describe('deep analysis phases', () => {
  it('builds CFG, runs read-only call, reads bounded transfers and parses metadata', async () => {
    const metadata = {
      status: '1',
      result: [{
        ABI: JSON.stringify([{
          type: 'function',
          name: 'transfer',
          stateMutability: 'nonpayable',
          inputs: [{}, {}],
          outputs: [],
        }]),
        ContractName: 'FixtureToken',
        CompilerVersion: 'v0.8.24',
        SourceCode: JSON.stringify({ sources: { 'contracts/Fixture.sol': {} } }),
      }],
    };
    globalThis.fetch = async () => new Response(JSON.stringify(metadata), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    const rpc = async (method: string): Promise<unknown> => {
      if (method === 'eth_call') return '0x';
      if (method === 'debug_traceCall') throw new Error('trace unavailable');
      if (method === 'eth_getLogs') return [{
        topics: [
          '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
          '0x0000000000000000000000000000000000000000',
          '0x0000000000000000000000000000000000000001',
        ],
        data: '0x0a',
      }];
      throw new Error(`unexpected RPC ${method}`);
    };
    const report = await runDeepAnalysis(
      '0x0000000000000000000000000000000000000001',
      'mainnet',
      10000n,
      '0x600060005760005b00',
      rpc,
      { blockscoutApiKey: 'test-key' },
    );
    assert.equal(report.staticAnalysis.instructionCount, 6);
    assert.ok(report.staticAnalysis.basicBlocks.length >= 2);
    assert.equal(report.simulation.ethCall.status, 'returned');
    assert.equal(report.simulation.trace.status, 'unavailable');
    assert.equal(report.holderHistory.status, 'observed');
    assert.equal(report.holderHistory.transferEvents, 1);
    assert.equal(report.metadata.status, 'verified');
    assert.equal(report.metadata.abiFunctions[0]?.name, 'transfer');
    assert.equal(report.metadata.endpoint.includes('apikey='), false);
    assert.equal(report.metadata.endpoint.includes('test-key'), false);
  });

  it('uses a latest-block hash sample when range logs are unavailable', async () => {
    globalThis.fetch = async () => new Response('{}', { status: 402 });
    let logCalls = 0;
    const rpc = async (method: string, params: unknown[]): Promise<unknown> => {
      if (method === 'eth_call') return '0x';
      if (method === 'debug_traceCall') throw new Error('trace unavailable');
      if (method === 'eth_getLogs') {
        logCalls += 1;
        if (logCalls === 1) throw new Error('range unsupported');
        const filter = params[0] as { blockHash?: string };
        assert.equal(filter.blockHash, '0x' + 'ab'.repeat(32));
        return [{
          topics: [
            '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
            '0x' + '00'.repeat(32),
            '0x' + '01'.repeat(32),
          ],
          data: '0x0a',
        }];
      }
      if (method === 'eth_getBlockByNumber') return { hash: '0x' + 'ab'.repeat(32) };
      throw new Error(`unexpected RPC ${method}`);
    };
    const report = await runDeepAnalysis(
      '0x0000000000000000000000000000000000000001',
      'mainnet',
      10000n,
      '0x00',
      rpc,
    );
    assert.equal(report.holderHistory.status, 'observed');
    assert.equal(report.holderHistory.transferEvents, 1);
    assert.match(report.holderHistory.limitations[0] ?? '', /latest-block Transfer-log sample/);
  });

  it('fails closed for malformed bytecode before claiming static analysis', async () => {
    globalThis.fetch = originalFetch;
    const rpc = async () => '0x';
    const report = await runDeepAnalysis('0x0000000000000000000000000000000000000001', 'testnet', 1n, '0x123', rpc);
    assert.equal(report.staticAnalysis.instructionCount, 0);
    assert.match(report.staticAnalysis.limitations[0] ?? '', /bounded static-analysis parser/);
  });
});

after(() => { globalThis.fetch = originalFetch; });
