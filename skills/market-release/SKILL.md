---
name: market-release
description: Verify and release the ce-net Market web directory at /apps/market/ or diagnose a failed rollout. Use for the static catalogs and public site mount. Native OS installation and private inbox activation have separate release procedures.
---

# Release the Market directory

Record the current public source SHA, deployed site revision, last healthy deployment and rollback owner. Resolve the actual site owner and grants before writing. A source push and a live site release are separate events.

## Verify the candidate

Use a clean checkout of the exact candidate on an admitted Linux worker with room for the catalogs and staging output. Run `make web` with Node.js 22. Inspect [the catalog manifest](../../exchange/registry.json) and [the web guide](../../README.md). Check the complete test results. A sample or a simulated page cannot establish browser behavior.

Serve the output on loopback. Open all seven tabs, search by ID, paste a source link and open the intended listing. Try `#Services/srepair`, a Goods ID containing a slash and a Hardware filter during loading. Verify that pasted URLs never reach directory search or retain private parameters in history. Use test fixtures for messaging and orders.

## Stage and publish

After independent review and a verified reverse change, publish the exact source commit. Verify the public ref. In the website manifest pin that SHA under `apps/market` using the files mount with `exchange/` stripped. Include only index.html, market.js, market.css, quality.js, registry.json, CompanyEnrich.txt and the seven .bin files named by the manifest. Resolve any competing route before staging.

Use the site's authorized staging and route checks. Compare each asset with the pin, accounting for the site's /mcp link injection into HTML. Preserve unrelated outputs. Keep private inbox requests gated until the server verifies the draft owner on submission. Verify the effective response policy on the deployed path.

Use the authorized site release service with the reviewed website revision and a known rollback target. If access is refused, retain the patch and evidence for the confirmed publisher. Never switch credentials or upload a partial site.

## Confirm the result

From a second authorized device, verify the registered ce:// route and HTTPS fallback. Check the Market title, asset types, catalog decompression and listing navigation in a real browser. Confirm that existing site functions pass their health checks. A successful response serving a fallback page fails this check.

If the rollout fails, restore the previous healthy deployment through the same release service. Repeat the checks and record the serving revision, asset digests, results and any remaining failures. Clean up only the job's verified temporary files.
