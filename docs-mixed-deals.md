# Mixed-product deals ("3 ב־10 ₪" over several products)

One offer can cover a group of chosen products and be counted together in the cart: three sauces for ₪10, two tahinis for ₪32.90, and so on. This sits next to the existing per-product offers (flat sale price, quantity bundle) and does not replace them.

## Rules the shop set

1. Products in a deal can be mixed; the discount is calculated on the whole cart.
2. The deal price lands on the **cheapest qualifying units**; the more expensive units stay at their regular price. (The shop chose this over the customer-friendlier "most expensive first" because it keeps the cost predictable.)
3. A group is `quantity` units. What is left over stays at the regular price. With **כפל מבצעים** on, a cart with 6 units gets the deal twice; with it off, only the first group counts.
4. A product can be in **one** deal only, and not in its own quantity promotion at the same time.
5. The catalog shows the deal on every product that is in it.
6. A deal that cannot save money is refused when it is saved.
7. Optional minimum purchase per deal, counted either **including** the deal products or **in addition** to them.

## What was built

- `shared/deal-pricing.mjs` — one pricing module used by the storefront, the Worker and the manager screens: `validateDealInput`, `dealSavings`, `priceCartWithDeals`, `expectedCartMatches`, for both unit types. The Worker re-prices inside the order transaction, so a stale client quote cannot slip through.
- Worker (`haruzim-worker`): `Deal` model, `GET /api/deals`, `deals` in `GET /api/catalog`, manager CRUD at `/api/admin/deals`, deal-aware `/api/checkout/validate` and `/api/checkout`. Orders store `deals` and a per-item `dealApplied`, so history survives later edits.
- Customer site: deal label on the product card and in the product dialog, a savings line in the cart, and a cart total that matches the server.
- Manager screen (`/manager/`): a new "מבצעים" pane — list, create, edit, pause, remove — with search, whole-category add, live savings calculation, the repeat switch and the minimum-purchase choice.
- The same pane also lists the **per-product quantity offers** (the `bundlePromotion` set on a single product in inventory) as read-only cards with the product photo, the regular price for the bundle, the customer saving and an "עריכה במלאי" button that opens that product in the inventory editor. Per-product offers are edited in inventory, not in the deals editor; the pane just shows every active offer in one place. A flat sale price (`promotion.price`) is not listed there — it shows on the product row in inventory.
- Windows admin app: the same section and editor.
- Android app: the manager page is bundled from `customer-web/public/manager`, so the pane ships with the next APK build; the bundler was run to confirm the page still packages.

**By units or by kilograms.** Each deal is either a units deal or a weighed deal (for example 2 ק״ג ב־80 ₪ over several cheeses). A deal never mixes the two: the manager API refuses a product whose unit type does not match the deal, with a Hebrew explanation. Weighed deals follow the same rules — cheapest kilograms first, repeat, minimum purchase — and are counted in grams internally so 0.25 kg never drifts.

Products that already carry their own quantity promotion cannot join a deal (one offer per product).

## Local checks

```sh
node --test shared/deal-pricing.test.mjs shared/bundle-pricing.test.mjs
npm --workspace backend test
(cd haruzim-worker && npm test)
npm --workspace customer-web run build
VITE_API_URL=https://haruzim-api.haruzim-probe.workers.dev/api VITE_SOCKET_URL=https://haruzim-api.haruzim-probe.workers.dev npm --workspace admin-desktop run build
node customer-web/test/bundle-promotions-smoke.mjs
node customer-web/test/build-manager-review.mjs /tmp/manager-review.html && node customer-web/test/manager-parity-smoke.mjs /tmp/manager-review.html
```

The Worker suite runs against a local test Mongo replica set. The browser smoke tests intercept all non-local traffic and use fixture products only.

## Release order, after approval

1. Deploy the Worker API first (it accepts carts without deals, and older clients keep working: a request without `expectedTotalCents` behaves as before, except that carts with an active deal now require the total).
2. Deploy the storefront and the mobile manager together.
3. Build and release the Windows installer with the next approved version so the editor appears in the desktop app.
4. Only then create the first real deal — a deal is a pricing decision, so the exact products, quantity and price need the shop's explicit approval.
