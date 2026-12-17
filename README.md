# Robinhood Chain Builder

**Evidence-based Contract Launch Gate beta for Robinhood Chain**

Robinhood Chain Builder is an independent, read-only evidence workflow for builders who want a reproducible snapshot of a public EVM contract before deployment or upgrade.

Live beta: **[scan.369aether.net](https://scan.369aether.net/)**

> This project is independent and is not an official Robinhood product, partnership, endorsement, or affiliation.

## What it does

The production Cloudflare Worker can:

- validate the selected network and chain ID;
- pin observations to a block snapshot;
- confirm whether runtime bytecode exists;
- calculate a runtime bytecode digest;
- inspect selected EIP-1967 implementation, admin, and beacon slots;
- expose bounded evidence with `confirmed`, `not_detected`, and `unknown` states;
- preserve method, confidence, evidence references, and limitations;
- provide a free evidence summary and an optional paid expanded report flow using native ETH or the verified USDG asset on Robinhood Chain.

The report is designed to answer **what was observed at a specific block**, not to promise that a contract is safe.

## What it does not claim

This is not an automated smart-contract audit, exploit detector, rug-pull detector, safety guarantee, or formal verification system. A `not_detected` result is not proof that a behavior is absent. The current beta does not prove exploitability, complete reachability, absence of custom privileged logic, or economic safety.

## Product surface

- **Free summary:** block-pinned network, bytecode, digest, selected proxy observations, confidence, and limitations.
- **Expanded Launch Gate report:** additional bounded evidence and report delivery after payment verification.
- **Holder entitlement flow:** optional wallet-based verification for the configured 369 utility benefit; no seed phrase or private key is requested.
- **Future scope:** deeper stateful scenarios, monitoring, and Event Radar remain separate roadmap items and are not represented as completed production capabilities here.

## Repository map

- `cloudflare/` — current production Worker, static beta UI, payment verification, holder entitlement, tests, migrations, and asset build.
- `cloudflare/src/` — Worker routes, evidence collection, bounded analysis, payment API, report generation, and optional evidence-bound review.
- `cloudflare/public/` — crawler-visible landing/scan pages, privacy page, CSS, client bundle, robots, sitemap, and public assets.
- `cloudflare/tests/` — Worker, payment-security, holder-entitlement, deep-analysis, and AI-review regression tests.
- `src/` — local research/alpha foundation retained for development and experimental workflows; it is not the production Worker entrypoint.
- `docs/`, `research/`, `security/` — selected technical documentation and research. Internal deployment notes, credentials, generated state, and private operational artifacts are intentionally excluded from the public release.

## Production network facts

- Network: Robinhood Chain mainnet
- Chain ID: `4663` (`0x1237`)
- Native gas asset: ETH
- Official RPC: `https://rpc.mainnet.chain.robinhood.com`
- Explorer: `https://robinhoodchain.blockscout.com/`
- Verified USDG payment contract used by the beta: `0x5fc5360d0400a0fd4f2af552add042d716f1d168`

Always verify current network and payment configuration from the deployed application and official network documentation before integrating.

## Reproduce a historical snapshot

This example uses our own 369 Aether token. It reproduces one observation and does not assess contract safety.

1. Use a Robinhood Chain mainnet RPC with historical state. Check that `eth_chainId` returns `0x1237` (4663).
2. Call `eth_getCode` with `["0xde4a70d9c0d0623cf8784e671e2c8e756508d211", "0x85b7098"]` for block 140210328. Stop on an RPC error or empty code.
3. Remove the `0x` prefix, decode the hex to bytes and calculate SHA-256 over the bytes. The expected digest is `26435589301706b0d67c1478eb1437130672ce6409309f2922528bf37a8fa5b9`.

## Local development

The production Worker lives in `cloudflare/` and uses Wrangler. From the repository root:

```powershell
cd cloudflare
npm ci --ignore-scripts --no-audit --no-fund
npm run build:assets
npm run typecheck
npm test
node --check public/worker-app.js
```

The root project contains a separate local alpha foundation. Its scripts and reports must not be confused with the deployed Cloudflare Worker.

## Responsible use

Do not submit private keys, seed phrases, access tokens, invoice IDs, private report URLs, or personal data. Do not use scan output as a substitute for an independent audit or legal/financial advice. Use public contracts and treat explorer metadata as untrusted until corroborated by on-chain evidence.

## Search topics

`Robinhood Chain` · `Robinhood Chain Builder` · `EVM contract analysis` · `read-only blockchain evidence` · `smart contract launch gate` · `proxy detection` · `EIP-1967` · `Blockscout` · `Cloudflare Workers` · `Web3 security tooling`

## License

No open-source license has been granted yet. The repository is published for transparency, technical review, and ecosystem discovery; reuse and redistribution require permission until a license is added.

## Disclaimer

Robinhood Chain Builder is an independent beta tool. It is not provided by Robinhood Markets, Inc., Robinhood Chain, Arbitrum, Blockscout, MetaMask, or any affiliated entity unless explicitly stated in writing by that entity.
