# Robinhood Chain Builder — public project map

## Purpose

Robinhood Chain Builder is an independent evidence-based Contract Launch Gate beta for Robinhood Chain. The production surface is a Cloudflare Worker at `https://scan.369aether.net/`. It performs bounded, read-only evidence collection for public EVM contracts and makes snapshot, confidence, and limitations explicit.

It is not an official Robinhood product and does not claim to be an automated audit, exploit detector, rug-pull detector, safety guarantee, or formal verification system.

## 369 Scan and 369 Aether

- [Live scanner](https://scan.369aether.net/safety/) and [interface](cloudflare/safety/index.html). Start with a public address check. Wallet sign-in, eligible balance checks and invoice confirmation are separate steps.
- [Liquidity analysis](cloudflare/src/liquidity.ts) and [monitoring](cloudflare/src/watch.ts). Quotes depend on the block, position range and trade size. A pool manager balance alone cannot establish exit liquidity.
- [Whitepaper](WHITEPAPER.md) · [PDF](WHITEPAPER.pdf) · [fee route at block 141073330](cloudflare/safety/PONS-STATUS.md). Payments for reports and swap fees follow separate paths.
- [369 market](https://www.geckoterminal.com/robinhood/pools/0x94558a7c87432eb940e106f3b163beba9909ec35f184fa31673c05daf4341fc7). GeckoTerminal labels the pair 369/WETH. The matching v4 pool key uses native ETH, a zero LP fee and tick spacing 200. See [Pons pool rules](https://docs.ponsfamily.com/v3/pool-and-liquidity).
- [Community](https://scan.369aether.net/safety/#community) · [Project notes](https://medium.com/@369scan). Automated checks can miss risks. A directory entry or a score does not certify a token.

## Repository structure

- `README.md` — public product description, boundaries, network facts, local setup, and search topics.
- `cloudflare/` — current production Worker project.
  - `cloudflare/src/index.ts` — Worker routing, public status, scan, invoice, payment verification, and report routes.
  - `cloudflare/src/deep-analysis.ts` — bounded evidence analysis and report inputs.
  - `cloudflare/src/payment-api.ts` — fail-closed ETH/USDG invoice and verification flow.
  - `cloudflare/src/holder-entitlement.ts` — optional holder verification and entitlement logic.
  - `cloudflare/src/audit-report.ts` — report assembly and evidence-bound output.
  - `cloudflare/public/` — public HTML, CSS, client assets, privacy page, robots, sitemap, and favicon.
  - `cloudflare/tests/` — production Worker and security regression tests.
  - `cloudflare/migrations/` — D1 schema migrations without credentials or private state.
  - `cloudflare/wrangler.toml` — non-secret deployment configuration; secret values stay in Cloudflare bindings.
- `src/` — local alpha/research foundation and experimental review modules; not the production Worker entrypoint.
- `tests/` — local foundation tests.
- `docs/`, `research/`, `security/` — selected documentation, research, and security notes. Private deployment logs, generated state, credentials, and operational artifacts are excluded from the public release.

## Evidence model

The scanner anchors observations to a selected network and snapshot block. It distinguishes:

- `confirmed` — the stated observation was obtained by the recorded method;
- `not_detected` — the bounded check did not observe the tested signal;
- `unknown` — the check could not establish a reliable result.

`not_detected` is never treated as proof of safety or proof that custom equivalent behavior is absent.

## Current production payment assets

The deployed beta accepts native ETH and the verified USDG asset configured for Robinhood Chain. USDC and USDT are not active payment assets in the production flow. Payment verification checks chain, recipient, asset, amount, invoice binding, expiry, confirmations, and duplicate transaction conditions.

No private key, seed phrase, access token, or real payment transaction belongs in this repository.

## Validation commands

From `cloudflare/`:

```powershell
npm install
npm run build:assets
npm run typecheck
npm test
node --check public/worker-app.js
```

## Public release boundary

The public repository is a source-transparency and ecosystem-discovery surface. It does not include Cloudflare secrets, D1 private state, invoice records, wallet signatures, access tokens, generated deployment bundles, or local operator data. The production domain and Cloudflare account remain outside this repository's control.
