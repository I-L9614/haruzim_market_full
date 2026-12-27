import { centsFor, priceLine, validOrderQuantity } from './bundle-pricing.mjs';

// Multi-product ("mixed") deals: one quantity+price offer spread over a group of
// chosen products, counted in units or in kilograms. The deal price always lands
// on the cheapest qualifying units, the remainder stays at the regular price, and
// each deal can repeat.
export const MAX_DEAL_QUANTITY = 100;
export const MAX_DEAL_PRICE = 1000000;
export const MAX_DEAL_PRODUCTS = 500;
export const DEAL_UNIT_TYPES = ['units', 'weight'];

const FACTOR = { units: 1, weight: 1000 };
const decimal = (value) => (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()))) ? Number(value) : NaN;
const idOf = (value) => String(value?._id ?? value ?? '');
const factorOf = (unitType) => FACTOR[unitType] || 1;
const ticksOf = (value, unitType) => Math.round(Number(value) * factorOf(unitType));

export const dealUnitType = (deal) => (deal?.unitType === 'weight' ? 'weight' : 'units');

export const dealLabel = (deal) => {
  const quantity = Number(deal?.quantity) || 0;
  const shown = dealUnitType(deal) === 'weight' ? `${quantity} ק״ג` : String(quantity);
  return `${shown} ב־${Number(deal?.price || 0).toFixed(2)} ₪`;
};

// Unit price a deal line is compared and charged on: the flat sale price when one
// is set, otherwise the regular price. Mirrors bundle-pricing's priceLine.
export function dealUnitCents(item) {
  return centsFor(Number(item?.promotion?.price ?? item?.price ?? 0));
}

export function validateDealInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'פרטי המבצע חסרים.' };
  const unitType = input.unitType === 'weight' ? 'weight' : 'units';
  const name = String(input.name ?? '').trim().slice(0, 60);
  const quantity = decimal(input.quantity);
  const quantityTicks = ticksOf(quantity, unitType);
  const validQuantity = unitType === 'weight'
    ? Number.isFinite(quantity) && quantityTicks >= 1 && quantityTicks <= MAX_DEAL_QUANTITY * 1000 && Math.abs(quantity * 1000 - quantityTicks) <= 1e-6
    : Number.isSafeInteger(quantity) && quantity >= 2 && quantity <= MAX_DEAL_QUANTITY;
  if (!validQuantity) {
    return { error: unitType === 'weight' ? 'משקל המבצע חייב להיות גדול מאפס, בעד שלוש ספרות אחרי הנקודה.' : `כמות במבצע חייבת להיות מספר שלם בין 2 ל־${MAX_DEAL_QUANTITY}.` };
  }
  const price = decimal(input.price);
  const priceCents = Number.isFinite(price) ? Math.round(price * 100) : NaN;
  if (!Number.isSafeInteger(priceCents) || price <= 0 || price > MAX_DEAL_PRICE || Math.abs(price * 100 - priceCents) > 1e-6) {
    return { error: 'מחיר המבצע חייב להיות גדול מאפס, בעד שתי ספרות אחרי הנקודה.' };
  }
  const rawProducts = Array.isArray(input.products) ? input.products : [];
  const products = [...new Set(rawProducts.map(idOf).filter(Boolean).map((id) => id.toLowerCase()))];
  if (!products.length) return { error: 'יש לבחור לפחות מוצר אחד למבצע.' };
  if (products.length > MAX_DEAL_PRODUCTS) return { error: `אפשר לבחור עד ${MAX_DEAL_PRODUCTS} מוצרים במבצע.` };
  if (products.some((id) => !/^[0-9a-f]{24}$/.test(id))) return { error: 'אחד המוצרים שנבחרו אינו תקין.' };

  const minAmount = input.minAmount == null || input.minAmount === '' ? null : decimal(input.minAmount);
  if (minAmount != null) {
    const minCents = Math.round(minAmount * 100);
    if (!Number.isFinite(minAmount) || minAmount <= 0 || minAmount > MAX_DEAL_PRICE || Math.abs(minAmount * 100 - minCents) > 1e-6) {
      return { error: 'מינימום הקנייה חייב להיות גדול מאפס, בעד שתי ספרות אחרי הנקודה.' };
    }
  }
  const minScope = input.minScope === 'exclude' ? 'exclude' : 'include';
  const repeat = input.repeat !== false;
  const active = input.active !== false;
  return {
    value: {
      name, quantity, price: priceCents / 100, repeat, unitType,
      minAmount: minAmount == null ? null : Math.round(minAmount * 100) / 100,
      minScope: minAmount == null ? 'include' : minScope,
      products, active
    }
  };
}

// A deal must actually save money for the cheapest combination it could ever hit,
// otherwise it would only mislead customers and lose the shop money on rounding.
export function dealSavings(products, quantity, price, unitType = 'units') {
  const matching = products.filter((product) => product && (product.unitType || 'units') === unitType);
  if (!matching.length) return { ok: false, reason: 'not-enough-products', cheapestCents: 0 };
  // One product can fill the whole group, so the cheapest product's price times
  // the deal quantity is the best case for the shop.
  const cheapestUnit = Math.min(...matching.map((product) => dealUnitCents(product)));
  const cheapestCents = Math.round(cheapestUnit * Number(quantity));
  const priceCents = Math.round(Number(price) * 100);
  return { ok: cheapestCents > priceCents, reason: cheapestCents > priceCents ? '' : 'no-savings', cheapestCents };
}

function allocate(totalCents, entries) {
  // Split a total across entries in proportion to their weight, largest remainder
  // last, so the parts always add up to exactly totalCents.
  const weight = entries.reduce((sum, entry) => sum + entry.weight, 0);
  if (!entries.length) return [];
  if (!weight) {
    const each = Math.floor(totalCents / entries.length);
    return entries.map((_, index) => each + (index < totalCents - each * entries.length ? 1 : 0));
  }
  const raw = entries.map((entry) => totalCents * entry.weight / weight);
  const cents = raw.map((value) => Math.floor(value));
  let remainder = totalCents - cents.reduce((sum, value) => sum + value, 0);
  const order = raw.map((value, index) => [value - cents[index], index]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let step = 0; remainder > 0; step += 1, remainder -= 1) cents[order[step % order.length][1]] += 1;
  return cents;
}

/**
 * Price a whole cart with multi-product deals.
 * lines: [{ productId, quantity, price, promotion?, bundlePromotion?, unitType }]
 * deals: [{ _id|id, name, quantity, price, repeat, unitType, minAmount, minScope, products, active }]
 */
export function priceCartWithDeals(lines, deals = []) {
  const items = Array.isArray(lines) ? lines : [];
  const activeDeals = (Array.isArray(deals) ? deals : []).filter((deal) => deal && deal.active !== false
    && Array.isArray(deal.products) && deal.products.length
    && (dealUnitType(deal) === 'weight' ? Number(deal.quantity) > 0 : Number.isSafeInteger(Number(deal.quantity)) && Number(deal.quantity) >= 2));

  const membership = new Map();
  for (const deal of activeDeals) {
    for (const productId of deal.products) {
      const key = `${dealUnitType(deal)}:${String(productId).toLowerCase()}`;
      if (!membership.has(key)) membership.set(key, deal);
    }
  }

  const base = items.map((item, index) => {
    const quantity = Number(item?.quantity) || 0;
    const unitType = item?.unitType === 'weight' ? 'weight' : 'units';
    const factor = factorOf(unitType);
    const deal = membership.get(`${unitType}:${String(item?.productId || '').toLowerCase()}`) || null;
    const unitCents = dealUnitCents(item);
    const ticks = Math.max(0, ticksOf(quantity, unitType));
    const regularCents = Math.round(ticks * unitCents / factor);
    return { index, item, quantity, unitType, factor, deal, unitCents, ticks, regularCents };
  });

  // What the cart would cost with no multi-product deal applied. Per-product
  // bundles still count, except on products that belong to a deal.
  const plainCents = base.reduce((sum, line) => sum + (line.deal
    ? line.regularCents
    : priceLine(line.item, line.quantity).totalCents), 0);

  const applied = [];
  const extraByLine = new Map();

  for (const deal of activeDeals) {
    const dealId = String(deal._id ?? deal.id ?? '');
    const unitType = dealUnitType(deal);
    const factor = factorOf(unitType);
    const groupTicks = ticksOf(deal.quantity, unitType);
    const priceCents = Math.round(Number(deal.price) * 100);
    if (!groupTicks || !Number.isSafeInteger(priceCents) || priceCents <= 0) continue;

    const eligible = base.filter((line) => line.deal === deal && line.ticks > 0);
    if (!eligible.length) continue;
    const totalTicks = eligible.reduce((sum, line) => sum + line.ticks, 0);
    if (totalTicks < groupTicks) continue;

    const minCents = deal.minAmount == null ? 0 : Math.round(Number(deal.minAmount) * 100);
    if (minCents > 0) {
      const dealProductsCents = eligible.reduce((sum, line) => sum + line.regularCents, 0);
      const basis = deal.minScope === 'exclude' ? plainCents - dealProductsCents : plainCents;
      if (basis < minCents) continue;
    }

    // Cheapest qualifying quantity first: the lowest unit price fills the deal.
    const cheapest = [...eligible].sort((a, b) => a.unitCents - b.unitCents || a.index - b.index);
    const maxGroups = Math.floor(totalTicks / groupTicks);
    let groups = deal.repeat === false ? Math.min(1, maxGroups) : maxGroups;
    let taken = [];
    let regularTaken = 0;
    while (groups > 0) {
      const needed = groups * groupTicks;
      taken = [];
      let remaining = needed;
      for (const line of cheapest) {
        if (remaining <= 0) break;
        const ticks = Math.min(line.ticks, remaining);
        if (ticks <= 0) continue;
        taken.push({ line, ticks, cents: Math.round(ticks * line.unitCents / factor) });
        remaining -= ticks;
      }
      regularTaken = taken.reduce((sum, part) => sum + part.cents, 0);
      if (regularTaken - groups * priceCents > 0) break;
      groups -= 1;
    }
    if (!groups) continue;

    const dealCost = groups * priceCents;
    const shares = allocate(dealCost, taken.map((part) => ({ weight: part.cents })));
    taken.forEach((part, index) => {
      const entry = extraByLine.get(part.line.index) || { cents: 0, ticks: 0 };
      entry.cents += shares[index];
      entry.ticks += part.ticks;
      extraByLine.set(part.line.index, entry);
    });

    applied.push({
      id: dealId, name: String(deal.name || ''), unitType, quantity: Number(deal.quantity),
      price: priceCents / 100, groups, units: groups * Number(deal.quantity),
      regularCents: regularTaken, dealCents: dealCost, savedCents: regularTaken - dealCost
    });
  }

  const pricedLines = base.map((line) => {
    const extra = extraByLine.get(line.index);
    if (extra) {
      const takenCents = Math.round(extra.ticks * line.unitCents / line.factor);
      const totalCents = line.regularCents - takenCents + extra.cents;
      return {
        ...line.item,
        productId: line.item.productId,
        unitPrice: line.unitCents / 100,
        totalCents,
        total: totalCents / 100,
        bundles: 0,
        remainder: line.quantity,
        bundlePromotion: null,
        dealTicks: extra.ticks,
        dealUnits: extra.ticks / line.factor,
        deal: { id: String(line.deal._id ?? line.deal.id ?? ''), name: String(line.deal.name || ''), quantity: Number(line.deal.quantity), price: Number(line.deal.price), unitType: line.unitType }
      };
    }
    const legacy = priceLine(line.item, line.quantity);
    return { ...line.item, ...legacy, dealTicks: 0, dealUnits: 0, deal: null };
  });

  const subtotalCents = pricedLines.reduce((sum, line) => sum + line.totalCents, 0);
  return {
    lines: pricedLines,
    deals: applied,
    subtotalCents,
    savedCents: applied.reduce((sum, deal) => sum + deal.savedCents, 0)
  };
}

export const priceCartDeals = (lines, deals) => priceCartWithDeals(lines, deals).subtotalCents;

// Cart-level quote check. A cart with no multi-product deal keeps the old rule
// that an omitted expected total is acceptable unless a per-product bundle applies.
export function expectedCartMatches(expected, result) {
  const total = result.subtotalCents;
  if (expected === undefined) return !result.deals.length && !result.lines.some((line) => line.bundlePromotion);
  return Number.isSafeInteger(expected) && expected === total;
}

export function dealForProduct(deals, productId, unitType = null) {
  const key = String(productId || '').toLowerCase();
  for (const deal of Array.isArray(deals) ? deals : []) {
    if (!deal || deal.active === false) continue;
    if (unitType && dealUnitType(deal) !== unitType) continue;
    if ((deal.products || []).some((id) => String(id).toLowerCase() === key)) return deal;
  }
  return null;
}

export const validDealId = (value) => /^[0-9a-f]{24}$/i.test(String(value || '')) || /^[0-9a-z-]{6,64}$/i.test(String(value || ''));

export { validOrderQuantity };
