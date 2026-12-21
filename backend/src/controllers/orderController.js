const { groupOrderItems, validOrderQuantity, priceLine, expectedPriceMatches, PRICE_REVIEW_MESSAGE } = require('../../../shared/bundle-pricing.mjs');
const mongoose = require('mongoose');
const { Order, Product, User } = require('../models');
const { notifyTelegramOrder } = require('../services/orderNotifications');

async function getProductAlternatives(product, limit = 3) {
  if (!product || !product.category) return [];

  const candidates = await Product.find({
    category: product.category,
    active: true,
    _id: { $ne: product._id }
  }).limit(limit).lean();

  return candidates.map((candidate) => ({
    productId: candidate._id,
    name: candidate.name,
    price: candidate.promotion?.price ?? candidate.price,
    stockQuantity: candidate.stockQuantity,
    category: candidate.category
  }));
}

async function validateCartStock(items) {
  const safeItems = groupOrderItems(items, mongoose.isValidObjectId);
  if (!safeItems) return { valid: false, unavailable: [], validItems: [] };
  const populated = await Product.find({
    _id: { $in: safeItems.map((item) => item.productId) },
    active: true
  }).lean();

  const byId = new Map(populated.map((product) => [String(product._id), product]));
  const unavailable = [];
  const validItems = [];

  for (const item of safeItems) {
    const productId = item.productId;
    const product = byId.get(String(productId));
    const requestedQty = Number(item?.quantity);

    if (!product) {
      unavailable.push({
        productId,
        requested: requestedQty || 0,
        available: 0,
        alternatives: []
      });
      continue;
    }

    if (!validOrderQuantity(requestedQty, product.unitType) || (product.unitType !== 'weight' && item.hasFractional)) {
      unavailable.push({
        productId: item.productId,
        requested: requestedQty || 0,
        available: product.stockQuantity,
        alternatives: await getProductAlternatives(product)
      });
      continue;
    }


    const pricing = priceLine(product, requestedQty);
    validItems.push({
      productId: product._id,
      quantity: requestedQty,
      name: product.name,
      unitType: product.unitType || 'units',
      ...pricing,
      stockQuantity: product.stockQuantity
    });
  }

  return {
    valid: unavailable.length === 0,
    unavailable,
    validItems
  };
}

async function checkoutOrder(req, res, next) {
  let session;

  try {
    const { customer, items: submittedItems, expectedTotalCents } = req.body || {};
    const items = groupOrderItems(submittedItems, mongoose.isValidObjectId);
    const phone = String(customer?.phone || '').replace(/[\s()-]/g, '');

    if (!String(customer?.name || '').trim() || !/^\+?[0-9]{9,15}$/.test(phone) || !String(customer?.address?.street || '').trim() || !String(customer?.address?.city || '').trim() || !Array.isArray(items) || items.length === 0 || items.length > 100) {
      return res.status(400).json({
        error: 'INVALID_CHECKOUT',
        message: 'יש למלא שם, טלפון תקין, כתובת למשלוח ולפחות מוצר אחד.'
      });
    }

    if (items.some((item) => !item || !mongoose.isValidObjectId(item.productId) || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0 || Number(item.quantity) > 1000)) {
      return res.status(400).json({ error: 'INVALID_ITEMS', message: 'פרטי המוצרים בעגלה אינם תקינים.' });
    }

    const normalizedCustomer = {
      name: String(customer.name).trim().slice(0, 120),
      phone,
      email: String(customer.email || '').trim().slice(0, 160),
      address: {
        street: String(customer.address.street).trim().slice(0, 160),
        city: String(customer.address.city).trim().slice(0, 100),
        apartment: String(customer.address.apartment || '').trim().slice(0, 50)
      },
      notes: String(customer.notes || '').trim().slice(0, 1000)
    };

    const validation = await validateCartStock(submittedItems);
    if (!validation.valid) {
      return res.status(400).json({
        status: 'stock_issue',
        stock_issue: true,
        message: 'חלק מהפריטים אינם זמינים במלאי.',
        missingItems: validation.unavailable,
        validItems: validation.validItems
      });
    }

    let createdOrder;

    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const products = await Product.find({ _id: { $in: items.map((item) => item.productId) }, active: true }).session(session);
      const byId = new Map(products.map((product) => [String(product._id), product]));
      const orderItems = [];
      const pricedLines = [];

      for (const item of items) {
        const product = byId.get(String(item.productId));
        const quantity = Number(item.quantity);

        if (!product || !validOrderQuantity(quantity, product.unitType) || (product.unitType !== 'weight' && item.hasFractional)) {
          throw Object.assign(new Error('OUT_OF_STOCK'), { status: 409 });
        }

        // Availability is controlled only by active. Keep positive-stock
        // bookkeeping without blocking orders or allowing negative counts.
        const stockDeducted = product.stockQuantity == null ? 0 : Math.min(Math.max(0, product.stockQuantity), quantity);
        if (stockDeducted > 0) {
          product.stockQuantity = Math.max(0, Math.round((product.stockQuantity - stockDeducted) * 1000000) / 1000000);
          await product.save({ session });
        }
        const pricing = priceLine(product, quantity);
        pricedLines.push(pricing);
        const { unitPrice, total, bundles, bundlePromotion } = pricing;
        const bundleApplied = bundles ? { quantity: bundlePromotion.quantity, price: bundlePromotion.price, bundles } : undefined;
        orderItems.push({
          product: product._id,
          name: product.name,
          unitType: product.unitType || 'units',
          quantity,
          unitPrice,
          total,
          bundleApplied,
          stockDeducted
        });

      }

      if (!expectedPriceMatches(expectedTotalCents, pricedLines)) throw new Error('PRICE_REVIEW');
      const subtotal = pricedLines.reduce((sum, item) => sum + item.totalCents, 0) / 100;
      const userUpdate = {
        $set: { name: normalizedCustomer.name },
        $addToSet: { addresses: normalizedCustomer.address }
      };
      let user;

      if (req.customerUser) {
        const phoneOwner = await User.findOne({ phone: normalizedCustomer.phone }).select('_id').session(session);
        if (!phoneOwner || String(phoneOwner._id) === String(req.customerUser._id)) {
          userUpdate.$set.phone = normalizedCustomer.phone;
        }
        user = await User.findOneAndUpdate(
          { _id: req.customerUser._id },
          userUpdate,
          { new: true, session }
        );
      } else {
        user = await User.findOneAndUpdate(
          { phone: normalizedCustomer.phone },
          userUpdate,
          { upsert: true, new: true, session }
        );
      }

      [createdOrder] = await Order.create([{
        user: user._id,
        items: orderItems,
        customer: normalizedCustomer,
        subtotal,
        total: subtotal,
        status: 'pending_payment',
        payment: { provider: 'offline', status: 'pending' },
        fulfillment: { status: 'pending' }
      }], { session });
    });

    if (global.io) {
      global.io.emit('newOrder', {
        orderId: createdOrder._id,
        total: createdOrder.total,
        customer: createdOrder.customer,
        items: createdOrder.items,
        status: createdOrder.status,
        payment: createdOrder.payment,
        fulfillment: createdOrder.fulfillment,
        createdAt: createdOrder.createdAt
      });
    }
    void notifyTelegramOrder(createdOrder);

    return res.status(201).json({
      order: createdOrder,
      message: 'ההזמנה נשמרה ותשלום ומשלוח יתואמו טלפונית.'
    });
  } catch (error) {
    if (error.message === 'PRICE_REVIEW') return res.status(409).json({ error: 'PRICE_REVIEW', message: PRICE_REVIEW_MESSAGE });
    if (error.status === 409 || error.message === 'OUT_OF_STOCK') {
      return res.status(409).json({
        error: 'OUT_OF_STOCK',
        message: 'חלק מהמוצרים אזלו מהמלאי. יש לרענן את העגלה.',
        stock_issue: true
      });
    }

    return next(error);
  } finally {
    if (session) await session.endSession();
  }
}

async function trackOrder(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'לא נמצאה הזמנה התואמת לפרטים.' });
    }
    const order = await Order.findById(req.params.id).lean();
    const phone = String(req.body?.phone || '').replace(/[\s()-]/g, '');
    if (!order || !phone || order.customer?.phone !== phone) {
      return res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'לא נמצאה הזמנה התואמת לפרטים.' });
    }

    return res.json({
      order: {
        _id: order._id,
        total: order.total,
        status: order.status,
        payment: { status: order.payment?.status || 'pending' },
        fulfillment: { status: order.fulfillment?.status || 'pending' },
        createdAt: order.createdAt,
        items: order.items.map(({ name, quantity, unitPrice, total }) => ({ name, quantity, unitPrice, total }))
      }
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  validateCartStock,
  checkoutOrder,
  trackOrder
};
