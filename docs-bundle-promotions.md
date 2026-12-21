# Per-product promotions

This change adds a single optional bundle offer to each product, separate from the existing flat sale price. The manager chooses no offer, a flat sale price, or a bundle. Products sold by unit use a whole-number threshold (at least two). Products sold by weight use kilograms to the nearest gram. A packaged product sold by unit is still a unit product; the weight printed on the package does not change how its offer is calculated.

A complete group gets the bundle price. More than one complete group can qualify, and the remainder is priced at the regular rate. Quantities only combine within the same product. The catalog displays both the ordinary price and the offer. The cart and Worker use the same pricing code. The Worker recalculates in the order transaction, rejects mismatched or stale quotes, and stores the applied offer in the order alongside the final line total. Older storefront clients without quote support are prompted to review the updated price before ordering a bundle product; unit-only orders keep working. Existing manager clients that omit the bundle field do not clear it, and the explicit "no offer" selection removes it. No catalog or historical order migration is needed.

Local test examples:

| Product | Cart quantity | Total |
| --- | --- | --- |
| Osem ketchup, ₪16.90 each, 2 for ₪19.90 | 1 / 2 / 3 / 4 units | ₪16.90 / ₪19.90 / ₪36.80 / ₪39.80 |
| Weight fixture, ₪40/kg, 1.25 kg for ₪37.50 | 1.249 / 1.25 / 1.50 / 2.75 kg | ₪49.96 / ₪37.50 / ₪47.50 / ₪85.00 |

The ketchup pricing is a review fixture, not a configuration change on the live listing. The weight example is illustrative only.

## Local checks

From the repository root, with both root and Worker dependency sets installed:

```sh
node --test shared/bundle-pricing.test.mjs
npm --workspace backend test
(cd haruzim-worker && npm test)
npm --workspace customer-web run build
VITE_API_URL=https://haruzim-api.haruzim-probe.workers.dev/api npm --workspace admin-desktop run build
node customer-web/test/bundle-promotions-smoke.mjs
```

The browser smoke test intercepts all non-local traffic, including the API, and only uses fixture products and orders. The Worker suite runs against a local test Mongo replica set. For screenshots, provide `HARUZIM_SCREENSHOTS` (output directory) and optionally `HARUZIM_KETCHUP_IMAGE` (an already-approved image path).

## Release order, after approval

1. Recheck the upstream branch and validate the current production Worker bindings before any deploy; the checked-in Wrangler config's existing Durable Object warnings are not covered by the dry run. Preserve the current namespaces and production secrets. The HTTP router uses a new stateless instance name within its existing namespace so the old warm instance cannot serve old storefront pricing. Do not change catalog data as part of the code deploy.
2. Deploy the compatible API before the storefront, then deploy storefront and mobile manager together, and verify both live URLs. The Android shell already points to the manager page. Build/release the updated Windows installer with the next approved version so the editor appears in the desktop app as well. Older desktop builds can still read inventory and edit price or stock without clearing the new offer.
3. Set the exact ketchup bundle only if separately approved with this release. Confirm the product ID, regular price, image, stock flag and category are unchanged. Check quantities 1, 2 and 3 in the production cart, without placing a production order. Sync the exact code published to the user's repository.

Do not roll back to a pre-bundle Worker while any bundle is active. First remove any approved active offers with explicit authority and verify the storefront no longer advertises them, then roll back Pages before the API so the newer site does not talk to an API without quote support.
