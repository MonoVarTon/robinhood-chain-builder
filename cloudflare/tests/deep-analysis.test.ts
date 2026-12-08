import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dispatcherSelectors, runDeepAnalysis, stripMetadataTail } from '../src/deep-analysis.js';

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

describe('static analysis false-positive guards', () => {
  const offline = async () => { throw new Error('offline'); };
  // PUSH1 0x01 PUSH1 0x00 RETURN-ish runtime (60 01 60 00 f3) + CBOR metadata trailer containing 0xff 0xf4 0x32 bytes.
  const meta = 'a2646970667358221220ff32f4' + '00'.repeat(20) + '64736f6c63430008180033';
  const metaLen = (meta.length / 2).toString(16).padStart(4, '0');
  const code = `0x60016000f3${meta}${metaLen}`;

  it('strips the CBOR metadata trailer', () => {
    const out = stripMetadataTail(code);
    assert.equal(out.trimmed, true);
    assert.equal(out.code, '0x60016000f3');
  });

  it('does not report SELFDESTRUCT/DELEGATECALL/ORIGIN that only exist inside compiler metadata', async () => {
    const report = await runDeepAnalysis('0x0000000000000000000000000000000000000001', 'mainnet', 1n, code, offline, {});
    for (const id of ['static.selfdestruct', 'static.delegatecall', 'static.tx-origin']) assert.equal(report.staticAnalysis.signals.find((s) => s.id === id)?.status, 'not_detected', id);
  });

  it('still reports a real SELFDESTRUCT in runtime code', async () => {
    const real = `0x6000ff${meta}${metaLen}`; // PUSH1 0 SELFDESTRUCT
    const report = await runDeepAnalysis('0x0000000000000000000000000000000000000001', 'mainnet', 1n, real, offline, {});
    assert.equal(report.staticAnalysis.signals.find((s) => s.id === 'static.selfdestruct')?.status, 'signal');
  });

  it('reads selectors only from PUSH4 operands, not from arbitrary hex alignment', () => {
    assert.ok(dispatcherSelectors('0x638456cb5914').has('8456cb59'));
    assert.equal(dispatcherSelectors('0x60018456cb5960').has('8456cb59'), false);
  });

  it('reports an RPC outage as unavailable, not as a contract revert', async () => {
    const down = await runDeepAnalysis('0x0000000000000000000000000000000000000001', 'mainnet', 1n, '0x6000', async () => { throw new Error('Selected public RPC is unavailable.'); }, {});
    assert.equal(down.simulation.ethCall.status, 'unavailable');
    const reverted = await runDeepAnalysis('0x0000000000000000000000000000000000000001', 'mainnet', 1n, '0x6000', async (m) => { if (m === 'eth_call') throw new Error('execution reverted'); throw new Error('x'); }, {});
    assert.equal(reverted.simulation.ethCall.status, 'reverted');
  });
});
