import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupOrderItems, validOrderQuantity, priceLine, centsFor, expectedPriceMatches, validateBundle } from './bundle-pricing.mjs';

test('unit groups repeat; remainder at regular price; no flat promotion stack', () => {
  const product = { price: 16.9, unitType: 'units', bundlePromotion: { quantity: 2, price: 19.90, unitType: 'units' } };
  assert.deepEqual([1,2,3,4,5].map(q => priceLine(product,q).totalCents), [1690,1990,3680,3980,5670]);
  assert.equal(priceLine({...product,promotion:{price:12}}, 2).totalCents, 2400);
  assert.equal(expectedPriceMatches(undefined, [priceLine(product,1)]), false);
  assert.equal(expectedPriceMatches(3680, [priceLine(product,3)]), true);
});
test('grams use integer comparisons; remaining fractional value rounds once', () => {
  const product = { price: 33.35, unitType: 'weight', bundlePromotion: { quantity: .1, price: 2, unitType: 'weight' } };
  assert.equal(priceLine(product, 0.3).totalCents, 600);
  assert.equal(priceLine(product, .315).totalCents, 650);
  assert.equal(priceLine(product, .099).bundles, 0);
  assert.equal(centsFor(1.005), 101);
  assert.equal(centsFor(47.155), 4716);
});
test('quantity and bundle form reject ambiguous input and offers with no savings', () => {
  const valid = { unitType: 'units', quantity: 2, price: 19.90 };
  assert.equal(validateBundle(valid, 'units', 16.90).value.price, 19.9);
  for (const extra of [{quantity:0},{quantity:1.9},{price:33.8},{price:19.999},{price:''},{unitType:'weight'}]) assert.ok(validateBundle({...valid,...extra}, 'units', 16.9).error);
  for (const x of [0,-1,1e-11,true,[],'',1.0001,1000.001]) assert.equal(validOrderQuantity(x, 'weight'),false);
  assert.equal(validOrderQuantity(.001,'weight'),true);
  assert.equal(validOrderQuantity(2.5,'units'),false);
  const grouped = groupOrderItems([{productId:'A', quantity:.1},{productId:'a',quantity:.2}],()=>true);
  assert.deepEqual(grouped,[{productId:'a',quantity:.3,hasFractional:true}]);
  assert.equal(groupOrderItems([{productId:'A',quantity:1000},{productId:'a',quantity:1}],()=>true),null);
});
