import assert from 'node:assert/strict';
import { test } from 'node:test';
import { priceCart } from './bundle-pricing.mjs';
import { priceCartWithDeals, validateDealInput, dealSavings, dealLabel, expectedCartMatches } from './deal-pricing.mjs';

const line = (id, price, quantity, extra = {}) => ({ productId: id, name: id, price, quantity, unitType: 'units', ...extra });
const deal = (extra = {}) => ({ _id: 'd1', name: 'רטבים', quantity: 3, price: 10, repeat: true, minAmount: null, minScope: 'include', products: ['a', 'b', 'c', 'd'], active: true, ...extra });

test('the cheapest qualifying units take the deal price', () => {
  const cart = [line('a', 3.90, 1), line('b', 4.50, 1), line('c', 5.50, 1), line('d', 6.20, 1)];
  const result = priceCartWithDeals(cart, [deal()]);
  assert.equal(result.subtotalCents, 1620);
  assert.equal(result.savedCents, 390);
  assert.equal(result.deals[0].groups, 1);
  const byId = Object.fromEntries(result.lines.map((l) => [l.productId, l]));
  assert.equal(byId.d.totalCents, 620);
  assert.equal(byId.a.dealUnits, 1);
  assert.equal(byId.d.dealUnits, 0);
  assert.ok(byId.a.totalCents < 390);
});

test('a group always adds up to exactly the deal price', () => {
  const cart = [line('a', 1.11, 1), line('b', 2.22, 1), line('c', 3.33, 1)];
  const result = priceCartWithDeals(cart, [deal({ price: 5 })]); // 6.66 -> 5.00
  const inDeal = result.lines.reduce((sum, l) => sum + (l.dealUnits ? l.totalCents : 0), 0);
  assert.equal(inDeal, 500);
  assert.equal(result.savedCents, 166);
});

test('repeat applies the deal as many times as it fits, the rest at regular price', () => {
  const cart = [line('a', 4, 6)];
  assert.equal(priceCartWithDeals(cart, [deal({ products: ['a'] })]).subtotalCents, 2000);
  const seven = priceCartWithDeals([line('a', 4, 7)], [deal({ products: ['a'] })]);
  assert.equal(seven.subtotalCents, 2400);
  assert.equal(seven.deals[0].groups, 2);
  const off = priceCartWithDeals([line('a', 4, 7)], [deal({ products: ['a'], repeat: false })]);
  assert.equal(off.subtotalCents, 2600);
  assert.equal(off.deals[0].groups, 1);
});

test('deals mix products: groups count units across the chosen products', () => {
  const cart = [line('a', 4, 2), line('b', 5, 2)];
  const result = priceCartWithDeals(cart, [deal({ products: ['a', 'b'] })]);
  assert.equal(result.deals[0].units, 3);
  assert.equal(result.subtotalCents, 1500); // 3 cheapest (4,4,5) = 13 -> 10, plus 5
});

test('minimum purchase counts the whole order, or only the other products', () => {
  const cart = [line('a', 4, 3), line('x', 50, 1)];
  const include = priceCartWithDeals(cart, [deal({ minAmount: 60, minScope: 'include' })]);
  assert.equal(include.deals.length, 1);
  assert.equal(include.subtotalCents, 6000);

  const excludeMet = priceCartWithDeals(cart, [deal({ minAmount: 50, minScope: 'exclude' })]);
  assert.equal(excludeMet.deals.length, 1);

  const excludeMissed = priceCartWithDeals(cart, [deal({ minAmount: 55, minScope: 'exclude' })]);
  assert.equal(excludeMissed.deals.length, 0);
  assert.equal(excludeMissed.subtotalCents, 6200);

  const includeMissed = priceCartWithDeals([line('a', 4, 3)], [deal({ minAmount: 60, minScope: 'include' })]);
  assert.equal(includeMissed.deals.length, 0);
  assert.equal(includeMissed.subtotalCents, 1200);
});

test('a product inside a deal does not also get its own quantity promotion', () => {
  const cart = [line('a', 10, 3, { bundlePromotion: { unitType: 'units', quantity: 2, price: 15 } })];
  assert.equal(priceCartWithDeals(cart, []).subtotalCents, 2500);
  const withDeal = priceCartWithDeals(cart, [deal({ products: ['a'], quantity: 3, price: 24 })]);
  assert.equal(withDeal.subtotalCents, 2400);
  assert.equal(withDeal.lines[0].bundles, 0);
});

test('a units deal never applies to a weighed line', () => {
  const onlyWeight = priceCartWithDeals([line('a', 40, 1.25, { unitType: 'weight' })], [deal({ products: ['a'] })]);
  assert.equal(onlyWeight.deals.length, 0);
  assert.equal(onlyWeight.subtotalCents, 5000);
  const mixed = priceCartWithDeals([line('a', 40, 1.25, { unitType: 'weight' }), line('b', 4, 3)], [deal({ products: ['a', 'b'] })]);
  assert.equal(mixed.deals[0].units, 3);
  assert.equal(mixed.lines[0].totalCents, 5000);
  assert.equal(mixed.subtotalCents, 6000);
});

test('a weighed deal counts kilograms across products, cheapest first', () => {
  const cheese = (price, quantity) => line('g', price, quantity, { unitType: 'weight' });
  const dealKg = (extra = {}) => deal({ unitType: 'weight', quantity: 2, price: 30, products: ['g', 'h'], ...extra });
  const single = priceCartWithDeals([cheese(40, 2)], [dealKg({ products: ['g'] })]);
  assert.equal(single.subtotalCents, 3000);
  assert.equal(single.deals[0].groups, 1);

  // 2.5 kg of a 40 ₪/kg product: 2 kg at the deal price, 0.5 kg at the regular price
  const partial = priceCartWithDeals([cheese(40, 2.5)], [dealKg({ products: ['g'] })]);
  assert.equal(partial.subtotalCents, 5000);

  // mixing: both kilograms are in the deal; the cheaper one carries more of the cost
  const mixed = priceCartWithDeals([cheese(40, 1), line('h', 60, 1, { unitType: 'weight' })], [dealKg()]);
  assert.equal(mixed.subtotalCents, 3000);
  assert.equal(mixed.lines[0].totalCents, 1200);
  assert.equal(mixed.lines[1].totalCents, 1800);
  assert.equal(mixed.lines[0].dealUnits, 1);

  // repeat: 4.5 kg -> two groups, 0.5 kg regular
  const repeated = priceCartWithDeals([cheese(40, 4.5)], [dealKg({ products: ['g'] })]);
  assert.equal(repeated.deals[0].groups, 2);
  assert.equal(repeated.subtotalCents, 8000);
  const off = priceCartWithDeals([cheese(40, 4.5)], [dealKg({ products: ['g'], repeat: false })]);
  assert.equal(off.subtotalCents, 13000); // 30 for the first 2 kg, 2.5 kg at 40

  // a weighed deal that cannot save money never applies
  const noSave = priceCartWithDeals([cheese(10, 2)], [dealKg({ products: ['g'], price: 20 })]);
  assert.equal(noSave.deals.length, 0);
  assert.equal(noSave.subtotalCents, 2000);
});

test('weighed deals keep their minimum-purchase rules', () => {
  const cheese = line('g', 40, 2, { unitType: 'weight' });
  const oil = line('x', 50, 1);
  const include = priceCartWithDeals([cheese, oil], [deal({ unitType: 'weight', quantity: 2, price: 30, products: ['g'], minAmount: 70, minScope: 'include' })]);
  assert.equal(include.deals.length, 1);
  assert.equal(include.subtotalCents, 8000);
  const exclude = priceCartWithDeals([cheese, oil], [deal({ unitType: 'weight', quantity: 2, price: 30, products: ['g'], minAmount: 70, minScope: 'exclude' })]);
  assert.equal(exclude.deals.length, 0);
});

test('no deals means the old cart total, unchanged', () => {
  const cart = [line('a', 16.9, 3, { bundlePromotion: { unitType: 'units', quantity: 2, price: 19.9 } }), line('b', 4.5, 2)];
  assert.equal(priceCartWithDeals(cart, []).subtotalCents, priceCart(cart));
  assert.equal(priceCartWithDeals(cart, [deal({ active: false })]).subtotalCents, priceCart(cart));
});

test('a deal that cannot save money never applies', () => {
  const cart = [line('a', 3, 3)];
  const result = priceCartWithDeals(cart, [deal({ products: ['a'], quantity: 3, price: 9 })]);
  assert.equal(result.deals.length, 0);
  assert.equal(result.subtotalCents, 900);
});

test('expected total guards the quote, including carts with deals', () => {
  const cart = [line('a', 4, 3)];
  const priced = priceCartWithDeals(cart, [deal({ products: ['a'] })]);
  assert.equal(expectedCartMatches(1000, priced), true);
  assert.equal(expectedCartMatches(1200, priced), false);
  assert.equal(expectedCartMatches(undefined, priced), false);
  assert.equal(expectedCartMatches(undefined, priceCartWithDeals([line('b', 4, 1)], [])), true);
});

test('deal input validation rejects ambiguous or loss-making setups', () => {
  const valid = { name: 'רטבים', quantity: 3, price: 10, repeat: true, minAmount: 100, minScope: 'include', products: ['507f1f77bcf86cd799439011'] };
  assert.equal(validateDealInput(valid).value.price, 10);
  assert.equal(validateDealInput({ ...valid, minScope: 'exclude' }).value.minScope, 'exclude');
  assert.equal(validateDealInput({ ...valid, repeat: false }).value.repeat, false);
  for (const broken of [{ quantity: 1 }, { quantity: 2.5 }, { price: 0 }, { price: 10.005 }, { products: [] }, { products: ['nope'] }, { minAmount: -1 }]) {
    assert.ok(validateDealInput({ ...valid, ...broken }).error, JSON.stringify(broken));
  }
  assert.equal(validateDealInput({ ...valid, minAmount: null }).value.minAmount, null);

  assert.equal(dealSavings([{ price: 3.9 }, { price: 4.5 }, { price: 5.5 }], 3, 10).ok, true);
  assert.equal(dealSavings([{ price: 3 }, { price: 3 }, { price: 3 }], 3, 10).ok, false);
  assert.equal(dealSavings([], 3, 2).reason, 'not-enough-products');
  assert.equal(dealSavings([{ price: 6 }], 3, 12).ok, true);
  const weighed = validateDealInput({ ...valid, unitType: 'weight', quantity: 2, price: 30 });
  assert.equal(weighed.value.unitType, 'weight');
  assert.equal(weighed.value.quantity, 2);
  assert.equal(validateDealInput({ ...valid, unitType: 'weight', quantity: 0 }).error !== undefined, true);
  assert.equal(validateDealInput({ ...valid, unitType: 'weight', quantity: 1.2345 }).error !== undefined, true);
  assert.equal(validateDealInput({ ...valid, unitType: 'weight', quantity: 1.25 }).value.quantity, 1.25);
  assert.equal(dealLabel({ quantity: 2, price: 30, unitType: 'weight' }), '2 ק״ג ב־30.00 ₪');
  assert.equal(dealSavings([{ price: 40, unitType: 'weight' }], 2, 30, 'weight').ok, true);
  assert.equal(dealSavings([{ price: 10, unitType: 'weight' }], 2, 30, 'weight').ok, false);
  assert.equal(dealSavings([{ price: 10, unitType: 'units' }], 2, 15, 'weight').reason, 'not-enough-products');
  assert.equal(dealLabel({ quantity: 3, price: 10 }), '3 ב־10.00 ₪');
});
