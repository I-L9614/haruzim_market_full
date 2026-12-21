const maxQuantity = 1000;
const maxPrice = 1000000;
export const centsFor = (value) => {
  const scaled = Number(value) * 100;
  return Math.round(scaled + Math.abs(scaled) * Number.EPSILON);
};
const precision = (type) => type === 'weight' ? 1000 : 1;
const decimal = (value) => (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()))) ? Number(value) : NaN;
function ticksFor(value, factor) {
  const ticks = Math.round(value * factor);
  return Math.abs(value * factor - ticks) <= 1e-7 ? ticks : NaN;
}

export function validOrderQuantity(value, unitType) {
  const quantity = decimal(value);
  const ticks = ticksFor(quantity, precision(unitType));
  return quantity <= maxQuantity && Number.isSafeInteger(ticks) && ticks >= 1;
}

// All pieces of the same product qualify together. Text IDs are compared
// case-insensitively because ObjectId hexadecimal IDs are case-insensitive.
export function groupOrderItems(items, validId) {
  if (!Array.isArray(items) || !items.length || items.length > 100) return null;
  const grouped = new Map();
  const fractional = new Set();
  for (const item of items) {
    if (typeof item?.productId !== 'string' || !validId(item.productId) || !validOrderQuantity(item.quantity, 'weight')) return null;
    const productId = item.productId.toLowerCase();
    const addition = ticksFor(decimal(item.quantity), 1000);
    if (addition % 1000) fractional.add(productId);
    const ticks = (grouped.get(productId) ?? 0) + addition;
    if (ticks > maxQuantity * 1000) return null;
    grouped.set(productId, ticks);
  }
  return Array.from(grouped, ([productId, ticks]) => ({ productId, quantity: ticks / 1000, hasFractional: fractional.has(productId) }));
}

export function validateBundle(input, unitType, normalPrice, flatPrice = null) {
  if (input == null) return { value: input };
  if (typeof input !== 'object' || Array.isArray(input) || input.unitType !== unitType) return { error: 'כמות המבצע חייבת להתאים לסוג המכירה של המוצר.' };
  if (flatPrice != null) return { error: 'אפשר לבחור מחיר מבצע ליחידה או מבצע לפי כמות, לא את שניהם יחד.' };
  const quantity = decimal(input.quantity);
  const price = decimal(input.price);
  if (!validOrderQuantity(quantity, unitType) || (unitType !== 'weight' && quantity < 2)) {
    return { error: unitType === 'weight' ? 'יש להזין משקל מבצע תקין בקילוגרמים (עד שלוש ספרות אחרי הנקודה).' : 'יש להזין לפחות שתי יחידות שלמות למבצע.' };
  }
  const bundleCents = ticksFor(price, 100);
  if (!Number.isSafeInteger(bundleCents) || price < 0 || price > maxPrice || bundleCents >= centsFor(normalPrice * quantity)) {
    return { error: 'המחיר הכולל של המבצע חייב להיות נמוך מהמחיר הרגיל לאותה כמות, ועד שתי ספרות אחרי הנקודה.' };
  }
  return { value: { unitType, quantity, price: bundleCents / 100 } };
}

export function effectiveBundle(product) {
  return validateBundle(product.bundlePromotion, product.unitType || 'units', product.price, product.promotion?.price).value || null;
}

export function offerLabel(product) {
  const offer = effectiveBundle(product);
  if (!offer) return '';
  return `${offer.quantity} ${offer.unitType === 'weight' ? 'ק״ג' : 'יח׳'} ב־${offer.price.toFixed(2)} ₪`;
}

export function priceLine(product, quantity) {
  const unitPrice = Number(product.promotion?.price ?? product.price);
  const bundle = effectiveBundle(product);
  let bundles = 0;
  let remainder = quantity;
  if (bundle) {
    const factor = precision(bundle.unitType);
    const orderTicks = ticksFor(Number(quantity), factor);
    const bundleTicks = ticksFor(bundle.quantity, factor);
    if (Number.isSafeInteger(orderTicks) && orderTicks >= bundleTicks) {
      bundles = Math.floor(orderTicks / bundleTicks);
      remainder = (orderTicks % bundleTicks) / factor;
    }
  }
  const totalCents = centsFor(Number(remainder) * unitPrice) + (bundles ? centsFor(bundle.price) * bundles : 0);
  return { unitPrice, totalCents, total: totalCents / 100, bundles, remainder, bundlePromotion: bundle };
}

export const priceCart = (items) => items.reduce((sum, item) => sum + priceLine(item, item.quantity).totalCents, 0);

export function expectedPriceMatches(expected, lines) {
  if (expected === undefined) return !lines.some((line) => line.bundlePromotion);
  const total = lines.reduce((sum, line) => sum + line.totalCents, 0);
  return Number.isSafeInteger(expected) && expected === total;
}

export const PRICE_REVIEW_MESSAGE = 'מחיר העגלה השתנה או לא אומת. יש לבדוק את המחיר המעודכן לפני שליחת ההזמנה.';

// An omitted bundle leaves it unchanged for older admin versions. Explicit
// null clears it. Avoid placing the same path in both $set and $unset.
export function productUpdate(value) {
  const { promotion, bundlePromotion, ...other } = value;
  const set = { ...other, ...(promotion === undefined ? {} : { promotion }), ...(bundlePromotion == null ? {} : { bundlePromotion }) };
  const unset = { ...(promotion === undefined ? { promotion: 1 } : {}), ...(bundlePromotion === null ? { bundlePromotion: 1 } : {}) };
  return Object.keys(unset).length ? { $set: set, $unset: unset } : { $set: set };
}
