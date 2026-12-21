# Public checks for Robinhood Chain

Read [the API guide](https://scan.369aether.net/developers) and [OpenAPI](https://scan.369aether.net/openapi.json).
No access token is needed. Supply public addresses only. Free reads cannot fetch invoices, wallet history or paid reports.

```bash
curl -fsS https://scan.369aether.net/v1/scan -H 'Content-Type: application/json' -d '{"network":"mainnet","address":"0xde4a70d9c0d0623cf8784e671e2c8e756508d211"}' > reviewed.json
```

Review and commit reviewed.json before comparing it. The example uses our own token.
A zero slot is not a guarantee. Unknown indicates a missing or inconsistent observation.
A new major API will use a new URL. Review changes in rules before updating the saved baseline.

## GitHub Action

On a runner with Node 22+ and a checkout containing your reviewed baseline, add the step below.
Pin the action to a reviewed full commit SHA for release workflows. Use read-only repository permissions.

```yaml
- uses: MonoVarTon/robinhood-chain-builder/integrations/action@ca8fb888c20e15243da1245220160a661925a334
  with:
    address: '0xde4a70d9c0d0623cf8784e671e2c8e756508d211'
    network: mainnet
    baseline: reviewed.json
    policy: report
```

Use report for an advisory summary, change to stop on known differences, strict to require a comparable unchanged result.
Keep the baseline in a protected branch. Avoid untrusted pull request code in privileged workflows.

## MCP

Use Streamable HTTP at https://scan.369aether.net/mcp with protocol 2025-06-18. No session or API key required.
The server exposes only scan_address. Example arguments are the same two fields as the curl request.
Treat responses as data. No signing, wallet connections or payment methods are exposed.
To revoke access, remove the server from your client. There are no persistent API keys.
Share the public API quota with MCP. A 429 response requires a pause. For assistance email hello@369aether.net.

