# 369 Scan · standalone address reader

This worker serves `/safety/`, its CSS and JavaScript, a JSON POST at `/safety/check` and the historical example at `/sample-report/369`. It uses no wallet, database, private API key or checkout. The public address and block are read through the selected network provider. The edge rate limiter is local to each running isolate. Provider and platform logs are outside this reader.

Run from cloudflare with Node 26 and the lockfile dependencies installed.

```sh
npm ci
npm run typecheck
npm test
node scripts/build-safety.mjs ../safety.mjs
python tests/safety-ui.py
```

The last test needs Playwright for Python and Chromium. It intercepts all network calls. Deploy the ES module separately from the existing scanner. Keep the routes limited to the two paths above. The module exposes no payment endpoints.

## Interpretation

The reader matches the 23-byte [EIP-7702](https://eips.ethereum.org/EIPS/eip-7702) marker and reads three [EIP-1967](https://eips.ethereum.org/EIPS/eip-1967) slots for ordinary runtime bytes. A nonzero padded address alone cannot prove permissions. The snapshot uses a single RPC provider and is not a proof of finality. The historical digest in the sample belongs to our own token. A matching digest does not establish safety.
