export type BlockscoutMetadata = {
  status: 'verified' | 'unverified' | 'not_available' | 'invalid';
  contractName?: string;
  compiler?: string;
  optimizationUsed?: string;
  evmVersion?: string;
  proxy?: string;
  implementation?: string;
  abiFunctions: Array<{ name: string; stateMutability?: string; inputs: number; outputs: number }>;
  sourceFiles: string[];
  sourceHash?: string;
  endpoint: string;
  limitations: string[];
};

type MetadataOptions = { apiKey?: string; chainId: string; address: string };

const EMPTY = (status: BlockscoutMetadata['status'], endpoint: string, limitations: string[]): BlockscoutMetadata => ({ status, abiFunctions: [], sourceFiles: [], endpoint, limitations });

export async function fetchBlockscoutMetadata(options: MetadataOptions): Promise<BlockscoutMetadata> {
  const base = 'https://api.blockscout.com/v2/api';
  const params = new URLSearchParams({ chain_id: options.chainId, module: 'contract', action: 'getsourcecode', address: options.address });
  const endpoint = `${base}?${params.toString()}`;
  const requestParams = new URLSearchParams(params);
  if (options.apiKey) requestParams.set('apikey', options.apiKey);
  const requestEndpoint = `${base}?${requestParams.toString()}`;
  if (!options.apiKey) return EMPTY('not_available', endpoint, ['Blockscout Universal API key is not configured; metadata was not requested.']);
  try {
    const response = await fetch(requestEndpoint, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return EMPTY('not_available', endpoint, [`Blockscout API returned HTTP ${response.status}; metadata was not treated as verified.`]);
    const payload = await response.json() as any;
    if (payload?.status === '0' || !Array.isArray(payload?.result)) return EMPTY('unverified', endpoint, ['Blockscout returned no verified contract record.']);
    const row = payload.result[0];
    if (!row || typeof row !== 'object') return EMPTY('unverified', endpoint, ['Blockscout returned an empty contract record.']);
    let abi: any[] | undefined;
    if (typeof row.ABI === 'string') { try { abi = JSON.parse(row.ABI); } catch { return EMPTY('invalid', endpoint, ['Blockscout ABI field was not valid JSON.']); } }
    const abiFunctions = Array.isArray(abi) ? abi.filter((item) => item?.type === 'function' && typeof item.name === 'string').slice(0, 200).map((item) => ({ name: item.name, stateMutability: typeof item.stateMutability === 'string' ? item.stateMutability : undefined, inputs: Array.isArray(item.inputs) ? item.inputs.length : 0, outputs: Array.isArray(item.outputs) ? item.outputs.length : 0 })) : [];
    const sourceFiles: string[] = [];
    if (typeof row.SourceCode === 'string' && row.SourceCode.trim()) {
      try { const parsed = JSON.parse(row.SourceCode.replace(/^\s*\/\*/, '')); if (parsed?.sources && typeof parsed.sources === 'object') sourceFiles.push(...Object.keys(parsed.sources).slice(0, 100)); } catch { /* flattened source is still useful without file names */ }
    }
    const hasIdentity = typeof row.ContractName === 'string' || abiFunctions.length > 0;
    return { status: hasIdentity ? 'verified' : 'unverified', ...(typeof row.ContractName === 'string' ? { contractName: row.ContractName } : {}), ...(typeof row.CompilerVersion === 'string' ? { compiler: row.CompilerVersion } : {}), ...(typeof row.OptimizationUsed === 'string' ? { optimizationUsed: row.OptimizationUsed } : {}), ...(typeof row.EVMVersion === 'string' ? { evmVersion: row.EVMVersion } : {}), ...(typeof row.Proxy === 'string' ? { proxy: row.Proxy } : {}), ...(typeof row.Implementation === 'string' ? { implementation: row.Implementation } : {}), abiFunctions, sourceFiles, endpoint, limitations: ['Explorer metadata is an external indexed record. Deployed bytecode equivalence must be checked separately before calling source fully verified.'] };
  } catch { return EMPTY('invalid', endpoint, ['Blockscout response could not be fetched or parsed.']); }
}
