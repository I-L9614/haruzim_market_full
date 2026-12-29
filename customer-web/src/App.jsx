import { offerLabel, validOrderQuantity, PRICE_REVIEW_MESSAGE } from '../../shared/bundle-pricing.mjs';
import { priceCartWithDeals, dealForProduct } from '../../shared/deal-pricing.mjs';
import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Phone, ShoppingCart, RefreshCw, UserRound, LogOut, Sparkles, WifiOff, MapPin, Truck, Info } from 'lucide-react';
import Catalog from './Catalog';
import Cart from './Cart';
import Checkout from './Checkout';
import CustomerAuthModal from './CustomerAuthModal';
import ProductDetailsModal from './ProductDetailsModal';
import { apiFetch, apiErrorMessage, parseJson } from './apiError';
import OrderConfirmation from './OrderConfirmation';

const API_BASE = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:3000/api' : '');

function getStoredOrderIds() {
  try {
    const value = JSON.parse(localStorage.getItem('haruzim-order-ids') || '[]');
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string').slice(0, 10) : [];
  } catch {
    return [];
  }
}

function getStoredCustomerToken() {
  try { return localStorage.getItem('haruzim-customer-token') || ''; } catch { return ''; }
}

const dealLabelOf = (deals, productId) => {
  const deal = dealForProduct(deals, productId);
  return deal ? `${deal.quantity} ב־${Number(deal.price).toFixed(2)}₪` : '';
};

const defaultCustomer = {
  name: '',
  phone: '',
  email: '',
  address: { street: '', city: '', apartment: '' },
  notes: ''
};

function getStoredCustomerAccount() {
  try { return JSON.parse(localStorage.getItem('haruzim-customer-user') || 'null'); } catch { return null; }
}

// Keep whatever the customer already typed and fill the rest from the signed-in account,
// so a returning signed-in customer finds name, phone and email ready in the delivery form.
function mergeAccountIntoCustomer(base, account) {
  if (!account) return base;
  return {
    ...base,
    name: base.name || account.name || '',
    phone: base.phone || account.phone || '',
    email: base.email || account.email || ''
  };
}

// The delivery address is only kept on this device, and only when the customer asks for it.
const ADDRESS_STORAGE_KEY = 'haruzim-customer-address';

function getStoredAddress() {
  try {
    const saved = JSON.parse(localStorage.getItem(ADDRESS_STORAGE_KEY) || 'null');
    if (!saved || typeof saved !== 'object') return null;
    const address = {
      street: String(saved.street || '').slice(0, 120),
      city: String(saved.city || '').slice(0, 80),
      apartment: String(saved.apartment || '').slice(0, 80)
    };
    return address.street || address.city || address.apartment ? address : null;
  } catch { return null; }
}

function storeAddress(address) {
  try { localStorage.setItem(ADDRESS_STORAGE_KEY, JSON.stringify(address)); } catch { /* saving the address is optional */ }
}

function clearStoredAddress() {
  try { localStorage.removeItem(ADDRESS_STORAGE_KEY); } catch { /* nothing to clear */ }
}

function App() {
  // Hide the floating shortcut while the footer is in view, so contact/rights stay clear.
  const [footerVisible, setFooterVisible] = useState(false);
  const [cartVisible, setCartVisible] = useState(false);
  const [cartElement, setCartElement] = useState(null);
  useEffect(() => {
    if (!cartElement || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setCartVisible(entry.isIntersecting), { rootMargin: '0px 0px -64px 0px' });
    observer.observe(cartElement);
    return () => observer.disconnect();
  }, [cartElement]);
  useEffect(() => {
    const footer = document.querySelector('.il-footer');
    if (!footer || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setFooterVisible(entry.isIntersecting));
    observer.observe(footer);
    return () => observer.disconnect();
  }, []);
  const [products, setProducts] = useState([]);
  const [deals, setDeals] = useState([]);
  const [featuredProduct, setFeaturedProduct] = useState(null);
  const [categories, setCategories] = useState([]);
  const [activeCategory, setActiveCategory] = useState('all');
  const [cart, setCart] = useState([]);
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [selectedProductQuantity, setSelectedProductQuantity] = useState('1');
  const [featuredQuantity, setFeaturedQuantity] = useState('1');
  const [customer, setCustomer] = useState(() => {
    const base = mergeAccountIntoCustomer(defaultCustomer, getStoredCustomerAccount());
    const savedAddress = getStoredAddress();
    return savedAddress ? { ...base, address: savedAddress } : base;
  });
  const [rememberAddress, setRememberAddress] = useState(() => Boolean(getStoredAddress()));
  const [orders, setOrders] = useState([]);
  const [trackedOrderIds, setTrackedOrderIds] = useState(getStoredOrderIds);
  const [trackingOrderId, setTrackingOrderId] = useState('');
  const [trackingError, setTrackingError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [checkoutResult, setCheckoutResult] = useState(null);
  const [stockIssue, setStockIssue] = useState(null);
  const [isShabbatBlocked, setIsShabbatBlocked] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitInFlight = useRef(false);
  const [loading, setLoading] = useState(true);
  const [authToken, setAuthToken] = useState(getStoredCustomerToken);
  const [account, setAccount] = useState(getStoredCustomerAccount);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [reorderNotice, setReorderNotice] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const appShellRef = useRef(null);
  const anyDialogOpen = showAuthModal || Boolean(selectedProduct);

  // Screen readers hear the result of an action that only changes the page visually.
  const announce = (message) => {
    setAnnouncement('');
    window.setTimeout(() => setAnnouncement(message), 80);
  };

  const fetchCatalog = useCallback(async () => {
    setLoading(true);
    setCatalogError('');
    try {
      if (!API_BASE) throw new Error('Catalog API is not configured.');
      const [catalogRes, categoriesRes, featuredRes] = await Promise.all([
        fetch(`${API_BASE}/catalog`),
        fetch(`${API_BASE}/categories`),
        fetch(`${API_BASE}/featured-product`)
      ]);

      if (catalogRes.status === 503 || categoriesRes.status === 503 || featuredRes.status === 503) {
        setIsShabbatBlocked(true);
        return;
      }
      if (!catalogRes.ok || !categoriesRes.ok || !featuredRes.ok) throw new Error('Catalog request failed.');

      const catalogData = await catalogRes.json();
      const categoryData = await categoriesRes.json();
      const featuredData = await featuredRes.json();
      setProducts(catalogData.products || []);
      setDeals(Array.isArray(catalogData.deals) ? catalogData.deals : []);
      setCategories(categoryData.categories || []);
      setFeaturedProduct(featuredData.product || null);
    } catch (error) {
      console.error(error);
      setCatalogError('catalog-unavailable');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCatalog();
  }, [fetchCatalog]);

  const fetchDeals = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE}/deals`);
      if (!response.ok) return;
      const data = await response.json();
      if (Array.isArray(data?.deals)) setDeals(data.deals);
    } catch { /* keep the last known deals; checkout still re-prices on the server */ }
  }, []);

  useEffect(() => {
    let isMounted = true;
    const checkStoreHours = async () => {
      try {
        const response = await fetch(`${API_BASE}/shabbat/status`);
        if (!response.ok) return;
        const data = await response.json();
        if (isMounted) setIsShabbatBlocked(Boolean(data.isShabbat));
      } catch {
        // Catalog and checkout endpoints still enforce store hours if polling fails.
      }
    };
    checkStoreHours();
    const timer = window.setInterval(checkStoreHours, 60000);
    return () => { isMounted = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (authToken) {
      let isMounted = true;
      const refreshAccountOrders = async () => {
        try {
          const response = await apiFetch(`${API_BASE}/customer/orders`, { headers: { Authorization: `Bearer ${authToken}` } });
          const data = await parseJson(response);
          if (!response.ok) throw new Error(apiErrorMessage(response, data, 'לא ניתן לטעון את ההזמנות בחשבון.'));
          if (isMounted) {
            setOrders(data.orders || []);
            setTrackingError('');
          }
        } catch (error) {
          if (isMounted) setTrackingError(error.message || 'לא ניתן לטעון את ההזמנות בחשבון.');
        }
      };
      refreshAccountOrders();
      const timer = window.setInterval(refreshAccountOrders, 30000);
      return () => { isMounted = false; window.clearInterval(timer); };
    }
    if (!customer.phone || !trackedOrderIds.length) {
      setOrders([]);
      return undefined;
    }
    let isMounted = true;
    const refreshOrders = async () => {
      try {
        const outcomes = await Promise.allSettled(trackedOrderIds.map(async (id) => {
          const response = await apiFetch(`${API_BASE}/orders/${encodeURIComponent(id)}/track`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: customer.phone })
          });
          const data = await parseJson(response);
          if (!response.ok) throw new Error(apiErrorMessage(response, data, 'לא ניתן לאמת פרטי מעקב.'));
          return data.order;
        }));
        const results = outcomes.filter((result) => result.status === 'fulfilled').map((result) => result.value);
        if (isMounted) {
          setOrders(results);
          setTrackingError(outcomes.some((result) => result.status === 'rejected') ? 'לא ניתן לאמת חלק מההזמנות. ודאו שהטלפון תואם למספר שנמסר בהזמנה.' : '');
        }
      } catch (error) {
        if (isMounted) setTrackingError(error.message || 'לא ניתן לטעון את היסטוריית ההזמנות.');
      }
    };
    refreshOrders();
    const timer = window.setInterval(refreshOrders, 30000);
    return () => {
      isMounted = false;
      window.clearInterval(timer);
    };
  }, [authToken, customer.phone, trackedOrderIds]);

  const handleAuthenticated = useCallback(({ token, user }) => {
    try {
      localStorage.setItem('haruzim-customer-token', token);
      localStorage.setItem('haruzim-customer-user', JSON.stringify(user));
    } catch { /* keep the signed-in session in memory if browser storage is unavailable */ }
    setAuthToken(token);
    setAccount(user);
    setCustomer((previous) => mergeAccountIntoCustomer(previous, user));
    setShowAuthModal(false);
  }, []);

  const signOut = () => {
    try {
      localStorage.removeItem('haruzim-customer-token');
      localStorage.removeItem('haruzim-customer-user');
    } catch { /* clear in-memory authentication even if storage is unavailable */ }
    setAuthToken('');
    setAccount(null);
    setOrders([]);
  };

  const cartPricing = useMemo(
    () => priceCartWithDeals(cart, deals),
    [cart, deals]
  );
  const cartTotal = cartPricing.subtotalCents / 100;

  const addToCart = (product, requestedQuantity = 1) => {
    const quantity = Number(requestedQuantity);
    if (isShabbatBlocked || submitInFlight.current || !validOrderQuantity(quantity, product.unitType)) return;
    if (product.active === false) return;
    announce(`נוסף לעגלה: ${product.name}, ${quantity} ${product.unitType === 'weight' ? 'ק״ג' : 'יחידות'}.`);
    setCart((prev) => {
      const existing = prev.find((item) => item.productId === String(product._id));
      if (existing) {
        const nextQuantity = Math.min(1000, Math.round((existing.quantity + quantity) * 1000) / 1000);
        return prev.map((item) => item.productId === String(product._id)
          ? { ...item, quantity: nextQuantity }
          : item);
      }

      return [...prev, {
        productId: String(product._id),
        name: product.name,
        quantity,
        price: product.promotion?.price ?? product.price,
        bundlePromotion: product.bundlePromotion,
        stockQuantity: product.stockQuantity,
        unitType: product.unitType || 'units',
        category: product.category
      }];
    });
  };

  const updateQuantity = (productId, requestedQuantity) => {
    if (submitInFlight.current) return;
    setCart((prev) => prev.map((item) => {
      if (item.productId !== productId) return item;
      const parsedQuantity = Number(requestedQuantity);
      if (!Number.isFinite(parsedQuantity)) return item;
      const normalizedQuantity = item.unitType === 'weight' ? Math.round(parsedQuantity * 1000) / 1000 : Math.round(parsedQuantity);
      return validOrderQuantity(normalizedQuantity, item.unitType) ? { ...item, quantity: normalizedQuantity } : item;
    }));
  };

  const removeFromCart = (productId) => {
    if (submitInFlight.current) return;
    setCart((prev) => prev.filter((item) => item.productId !== productId));
  };

  const validateCart = async (forceReview = false) => {
    if (!cart.length) {
      setCheckoutResult({ ok: false, message: 'העגלה ריקה. יש להוסיף מוצרים לפני שליחת ההזמנה.' });
      return false;
    }

    try {
      const response = await apiFetch(`${API_BASE}/checkout/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: cart.map((item) => ({
            productId: item.productId,
            quantity: item.quantity
          }))
        })
      });

      const data = await parseJson(response);
      if (data?.stock_issue) {
        setStockIssue({
          missingItems: data.missingItems || [],
          validItems: data.validItems || [],
          message: data.message || data.error || 'העגלה כוללת מוצרים שלא זמינים כעת.'
        });
        return false;
      }

      if (!response.ok) {
        setCheckoutResult({ ok: false, message: apiErrorMessage(response, data, 'לא ניתן לבדוק מלאי כרגע. נסו שוב.') });
        return false;
      }
      setStockIssue(null);
      const quote = data?.validItems;
      if (!Array.isArray(quote) || quote.length !== cart.length || quote.some((line) => !Number.isSafeInteger(line.totalCents))) {
        setCheckoutResult({ ok: false, message: 'לא ניתן לאמת את מחיר העגלה כרגע. נסו שוב אחרי רענון העמוד.' });
        return false;
      }
      const currentById = new Map(quote.map((item) => [String(item.productId), item]));
      // Deals are priced on the whole cart, so the quote is checked as one total
      // when the server reports it. An older API without that field falls back to
      // the per-line comparison this screen used before deals existed.
      const serverSubtotal = data.subtotalCents;
      const priceChanged = Number.isSafeInteger(serverSubtotal)
        ? serverSubtotal !== priceCartWithDeals(cart, deals).subtotalCents
          || cart.some((item) => {
            const current = currentById.get(item.productId);
            return !current || current.unitType !== item.unitType || current.unitPrice !== item.price;
          })
        : cart.some((item) => {
          const current = currentById.get(item.productId);
          if (!current || current.unitType !== item.unitType) return true;
          const local = priceCartWithDeals([item], []).lines[0];
          return current.unitPrice !== local.unitPrice || current.totalCents !== local.totalCents;
        });
      if (forceReview || priceChanged) {
        setCart((previous) => previous.map((item) => {
          const current = currentById.get(item.productId);
          return current ? { ...item, price: current.unitPrice, bundlePromotion: current.bundlePromotion, unitType: current.unitType, stockQuantity: current.stockQuantity } : item;
        }));
        await fetchDeals();
        setCheckoutResult({ ok: false, message: PRICE_REVIEW_MESSAGE });
        return false;
      }
      return true;
    } catch (error) {
      console.error(error);
      setCheckoutResult({ ok: false, message: error.message || 'לא ניתן לבדוק מלאי כרגע. נסו שוב.' });
      return false;
    }
  };

  const handleSubmitOrder = async (options = {}) => {
    if (isShabbatBlocked) {
      setCheckoutResult({ ok: false, message: 'שבת שלום — האתר סגור להזמנות כעת. נשמח לקבל את הזמנתכם במוצאי שבת.' });
      return;
    }

    if (submitInFlight.current) return;

    const firstInvalidField = !customer.name.trim() ? 'checkout-name'
      : !/^\+?[0-9\s()-]{9,20}$/.test(customer.phone) ? 'checkout-phone'
      : !customer.address.street.trim() ? 'checkout-street'
      : !customer.address.city.trim() ? 'checkout-city'
      : null;
    if (firstInvalidField) {
      setCheckoutResult({ ok: false, message: 'נא למלא שם, טלפון תקין, רחוב ועיר.' });
      const field = document.getElementById(firstInvalidField);
      const section = document.getElementById('checkout-details');
      (section || field)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (field) setTimeout(() => field.focus({ preventScroll: true }), 350);
      return;
    }

    submitInFlight.current = true;
    setIsSubmitting(true);

    try {
      const isValid = await validateCart();
      if (!isValid) return;
      const response = await apiFetch(`${API_BASE}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) },
        body: JSON.stringify({
          customer,
          expectedTotalCents: priceCartWithDeals(cart, deals).subtotalCents,
          ...(options.paymentMethod === 'credit' ? { paymentMethod: 'credit', creditCredentials: options.creditCredentials } : {}),
          items: cart.map((item) => ({ productId: item.productId, quantity: item.quantity }))
        })
      });

      const data = await parseJson(response);
      if (!response.ok) {
        if (data?.error === 'PRICE_REVIEW') { await validateCart(true); return; }
        if (data?.stock_issue) setStockIssue({
          missingItems: data.missingItems || [],
          validItems: data.validItems || [],
          message: data.message || data.error || 'חלק מהמוצרים אינם זמינים עוד במלאי.'
        });
        setCheckoutResult({ ok: false, message: apiErrorMessage(response, data, 'לא ניתן להשלים את ההזמנה.') });
        return;
      }

      const order = data.order;
      if (!order?._id) throw new Error('השרת לא החזיר מספר הזמנה. פנו לחנות לפני שליחת הזמנה נוספת.');
      setCheckoutResult({
        ok: true,
        order,
        message: `ההזמנה התקבלה בהצלחה. מספר ההזמנה למעקב: ${order._id}. נציגי החנות יתקשרו אליך כדי לבצע חיוב ולתאם את המשלוח.`,
      });
      setCart([]);
      setOrders((previous) => [order, ...previous.filter((item) => String(item._id) !== String(order._id))]);
      const nextIds = [String(order._id), ...trackedOrderIds.filter((id) => id !== String(order._id))].slice(0, 10);
      try { localStorage.setItem('haruzim-order-ids', JSON.stringify(nextIds)); } catch { /* tracking still works for this session */ }
      setTrackedOrderIds(nextIds);
      if (rememberAddress) storeAddress(customer.address); else clearStoredAddress();
      setStockIssue(null);
      return true;
    } catch (error) {
      console.error(error);
      setCheckoutResult({ ok: false, message: error.message || 'שגיאה בשליחת ההזמנה. בדקו את החיבור ונסו שוב.' });
    } finally {
      submitInFlight.current = false;
      setIsSubmitting(false);
    }
  };

  const adjustFeaturedQuantity = (direction) => {
    if (!featuredProduct) return;
    const isWeightProduct = featuredProduct.unitType === 'weight';
    const step = isWeightProduct ? 0.5 : 1;
    const minimum = isWeightProduct ? 0.5 : 1;
    setFeaturedQuantity((previous) => {
      const current = Number(previous);
      let next = Number.isFinite(current) ? current + direction * step : minimum;
      next = Math.round(next * 100) / 100;
      if (next < minimum) next = minimum;
      return String(next);
    });
  };

  const orderStatusLabel = (order) => {
    if (order.fulfillment?.status === 'delivered') return 'נמסרה';
    if (order.fulfillment?.status === 'shipped') return 'נשלחה';
    if (order.fulfillment?.status === 'cancelled' || order.status === 'cancelled') return 'בוטלה';
    if (order.payment?.status === 'paid') return 'שולמה · ממתינה למשלוח';
    return 'התקבלה · ממתינה לתשלום';
  };

  const reorder = async (orderId) => {
    setReorderNotice('');
    try {
      const response = await apiFetch(`${API_BASE}/customer/orders/${orderId}/reorder`, {
        method: 'POST', headers: { Authorization: `Bearer ${authToken}` }
      });
      const data = await parseJson(response);
      if (!response.ok) throw new Error(apiErrorMessage(response, data, 'לא ניתן לשחזר את ההזמנה.'));
      if (!data?.available?.length) throw new Error(data?.message || 'אין פריטים זמינים מההזמנה הזו.');
      setCart(data.available.map((item) => ({ ...item, category: '' })));
      setReorderNotice(data.message || 'הפריטים הזמינים נוספו לעגלה.');
      document.getElementById('cart-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (error) {
      setReorderNotice(error.message || 'לא ניתן לשחזר את ההזמנה.');
    }
  };

  const addOrderToTracking = (event) => {
    event.preventDefault();
    if (!customer.phone.trim()) {
      setTrackingError('יש להזין את מספר הטלפון שנמסר בהזמנה.');
      return;
    }
    const id = trackingOrderId.trim();
    if (!/^[a-f\d]{24}$/i.test(id)) {
      setTrackingError('נא להזין מספר הזמנה תקין בן 24 תווים.');
      return;
    }
    const nextIds = [id, ...trackedOrderIds.filter((existingId) => existingId !== id)].slice(0, 10);
    try { localStorage.setItem('haruzim-order-ids', JSON.stringify(nextIds)); } catch { /* tracking still works for this session */ }
    setTrackedOrderIds(nextIds);
    setTrackingOrderId('');
  };

  if (checkoutResult?.ok) {
    return <OrderConfirmation order={checkoutResult.order} onContinue={() => setCheckoutResult(null)} />;
  }

  return (
    <div className="app-shell" ref={appShellRef} inert={anyDialogOpen ? '' : undefined}>
      <a className="skip-link" href="#main-content">דילוג לתוכן הראשי</a>
      <header className="topbar">
        <div className="brand-lockup">
          <img src="/logo.png" alt="חרוזים מרקט" className="brand-logo" />
          <div className="brand-text">
            <h1>חרוזים מרקט</h1>
            <p className="brand-tagline">מוצרים טריים, משלוח מהיר</p>
            <p className="brand-address"><MapPin size={13} /> ביאליק 142 / ברוריה 5, רמת גן</p>
          </div>
        </div>
        <div className="topbar-actions">
          <a className="ghost-btn" href="tel:+972545522697"><Phone size={14} /> תיאום משלוח טלפוני</a>
          {account ? <button className="account-btn" type="button" onClick={signOut}><UserRound size={16} /> שלום, {account.name}<LogOut size={14} /></button> : <button className="account-btn" type="button" onClick={() => setShowAuthModal(true)}><UserRound size={16} /> התחברות</button>}
          <button className="primary-btn" type="button" onClick={() => document.getElementById('cart-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}><ShoppingCart size={16} /> {cart.length} פריטים</button>
        </div>
      </header>
      <main id="main-content" tabIndex={-1}>
      <section className="setup-notice" role="note" aria-labelledby="setup-notice-title">
        <div className="setup-notice-main">
          <span className="setup-notice-icon" aria-hidden="true"><Info size={22} /></span>
          <div className="setup-notice-body">
            <h2 className="setup-notice-title" id="setup-notice-title">האתר בהקמה</h2>
            <p className="setup-notice-text">אנחנו עדיין בונים את האתר, והקטלוג כאן אינו מלא: בחנות יש עוד מוצרים. לא מצאתם מוצר? התקשרו לחנות, נאתר אותו עבורכם ונשלים את ההזמנה.</p>
          </div>
        </div>
        <a className="setup-notice-call" href="tel:+972545522697"><Phone size={17} aria-hidden="true" /> התקשרו לחנות · 054-5522697</a>
      </section>
      <p className="delivery-notice" role="note"><Truck size={15} aria-hidden="true" /> משלוחים באזורים הקרובים לחנות: בהזמנה מ־300 ש״ח המשלוח חינם. בהזמנה נמוכה מ־300 ש״ח דמי המשלוח הם 30 ש״ח.</p>
      {isShabbatBlocked && <div className="shabbat-purchase-banner" role="status">שבת שלום — האתר סגור לרכישה כעת. אפשר לעיין במוצרים; הזמנות יחודשו במוצאי שבת.</div>}

      {featuredProduct && (
        <section className={featuredProduct.imageUrl ? 'featured-product has-image' : 'featured-product'} aria-label="המוצר המומלץ של החנות">
          <div className="featured-copy">
            <span className="featured-kicker"><Sparkles size={15} /> בחירת החנות</span>
            <h2>{featuredProduct.name}</h2>
            <p>{featuredProduct.description || 'המוצר שהחנות בחרה להציג במיוחד בשבילכם.'}</p>
            <div className="featured-price-row">
              <span className="featured-price">{Number(featuredProduct.promotion?.price ?? featuredProduct.price).toFixed(2)}₪ <small>{featuredProduct.unitType === 'weight' ? 'לק״ג' : 'ליחידה'}</small></span>
              {featuredProduct.promotion?.price != null && <span className="price-old">{Number(featuredProduct.price).toFixed(2)}₪</span>}
              {featuredProduct.promotion?.price != null && <span className="promo">מבצע</span>}
              {offerLabel(featuredProduct) && <span className="promo bundle-offer">{offerLabel(featuredProduct)}</span>}
              {dealForProduct(deals, featuredProduct._id) && <span className="promo deal-offer">{dealLabelOf(deals, featuredProduct._id)}</span>}
            </div>
            <div className="buy-row">
              <div className="qty-stepper" role="group" aria-label="בחירת כמות">
                <button type="button" aria-label="הוסף" disabled={isShabbatBlocked} onClick={() => adjustFeaturedQuantity(1)}>+</button>
                <span className="qty-value">{featuredQuantity} <span className="qty-unit">{featuredProduct.unitType === 'weight' ? 'ק״ג' : 'יח׳'}</span></span>
                <button type="button" aria-label="הפחת" disabled={isShabbatBlocked} onClick={() => adjustFeaturedQuantity(-1)}>−</button>
              </div>
              <button className="add-btn" type="button" disabled={isShabbatBlocked || featuredProduct.active === false} onClick={() => addToCart(featuredProduct, featuredQuantity)}>הוספה לעגלה</button>
            </div>
          </div>
          {featuredProduct.imageUrl && <img src={featuredProduct.imageUrl} alt={featuredProduct.name} loading="eager" />}
        </section>
      )}

      <div className="content-grid">
        {loading ? (
          <div className="catalog-panel loading-panel">
            <div className="panel-header">
              <span className="skeleton-line short" />
              <span className="skeleton-line tiny" />
            </div>
            <div className="skeleton-filter-row">
              {Array.from({ length: 5 }).map((_, idx) => (
                <span key={idx} className="skeleton-chip" />
              ))}
            </div>
            <div className="product-grid">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="product-card skeleton-card">
                  <div className="skeleton-visual" />
                  <div className="product-meta">
                    <div className="skeleton-line" />
                    <div className="skeleton-line medium" />
                    <div className="skeleton-line long" />
                    <div className="skeleton-button-row">
                      <span className="skeleton-button" />
                      <span className="skeleton-button primary" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <>
            {catalogError ? (
              <section className="catalog-error-panel" role="alert" dir="rtl">
                <WifiOff size={34} aria-hidden="true" />
                <h2>לא הצלחנו לטעון את המוצרים</h2>
                <p>נראה שיש בעיה בחיבור לשרת או באינטרנט. אנא בדוק את החיבור ונסה שוב.</p>
                <button className="primary-btn" type="button" onClick={fetchCatalog}>נסה שוב</button>
              </section>
            ) : (
              <Catalog categories={categories} products={products} deals={deals} activeCategory={activeCategory} setActiveCategory={setActiveCategory} onSelectProduct={(product) => { setSelectedProduct(product); setSelectedProductQuantity('1'); }} onAddToCart={addToCart} isShabbatBlocked={isShabbatBlocked} />
            )}
          </>
        )}

        <Cart
          panelRef={setCartElement}
          cart={cart}
          deals={deals}
          stockIssue={stockIssue}
          priceReview={checkoutResult?.message === PRICE_REVIEW_MESSAGE ? PRICE_REVIEW_MESSAGE : null}
          onChangeQuantity={updateQuantity}
          onRemove={removeFromCart}
          onCheckout={handleSubmitOrder}
          isSubmitting={isSubmitting}
          isShabbatBlocked={isShabbatBlocked}
        />
      </div>

      <section className="section-block">
        <div className="panel-header">
          <h2>ההזמנות שלי</h2>
          <span><RefreshCw size={14} /> מתעדכן אוטומטית</span>
        </div>
        {account ? <p className="account-orders-note">ההזמנות שלך שמורות בחשבון ומעודכנות אוטומטית.</p> : <p className="empty-state">הזמנות אורח ניתנות למעקב לפי טלפון; התחברות שומרת את היסטוריית ההזמנות בחשבון.</p>}
        {trackingError && <p className="tracking-error" role="alert">{trackingError}</p>}
        {!account && <form className="tracking-form" onSubmit={addOrderToTracking}>
          <label>מעקב אחר הזמנה קיימת<input value={trackingOrderId} onChange={(event) => setTrackingOrderId(event.target.value)} placeholder="מספר ההזמנה המלא" /></label>
          <button className="secondary-btn" type="submit">הוסף למעקב</button>
        </form>}
        {reorderNotice && <p className="account-orders-note" role="status">{reorderNotice}</p>}
        <div className="order-list">
          {orders.map((order) => (
            <div key={order._id} className="order-card">
              <div>
                <small>הזמנה {order._id} · {new Date(order.createdAt).toLocaleDateString('he-IL')}</small>
                <strong>{Number(order.total || 0).toFixed(2)}₪</strong>
              </div>
              <span className="status-pill">{orderStatusLabel(order)}</span>
              <small>{order.items?.length || 0} פריטים</small>
              {account && <button className="secondary-btn reorder-btn" type="button" onClick={() => reorder(order._id)}>הזמנה חוזרת</button>}
            </div>
          ))}
          {(account || customer.phone) && !orders.length && !trackingError && <p className="empty-state">עדיין אין הזמנות להצגה.</p>}
        </div>
      </section>

      <section className="payment-layout">
        <Checkout
          customer={customer}
          setCustomer={setCustomer}
          rememberAddress={rememberAddress}
          onRememberAddressChange={(checked) => { setRememberAddress(checked); if (!checked) clearStoredAddress(); }}
          checkoutResult={checkoutResult}
          onSubmit={handleSubmitOrder}
          isSubmitting={isSubmitting}
          isShabbatBlocked={isShabbatBlocked}
        />

      </section>
      </main>

<footer className="il-footer" aria-label="זכויות וקרדיט לפיתוח">
  <div className="il-footer__rights"><b>© 2026 חרוזים מרקט</b><br />כל הזכויות בתוכן שמורות לבעלי האתר.</div>
  <div className="il-footer__links"><a className="il-footer__privacy" href="/privacy.html">מדיניות פרטיות</a><a className="il-footer__accessibility" href="/accessibility.html">הצהרת נגישות</a><div className="il-footer__brand"><img src="/itamar-levi-symbol.svg" alt="" width="43" height="48" /><div><small>פיתוח האתר</small><strong>איתמר לוי</strong></div></div><span className="il-footer__dot" aria-hidden="true"></span><a className="il-footer__phone" href="tel:+972559479614" aria-label="התקשרות למפתח, איתמר לוי, 055-947-9614">055-947-9614</a></div>

</footer>
      <button hidden={footerVisible || cartVisible} className="cart-fab" type="button" onClick={() => document.getElementById('cart-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
        <ShoppingCart size={18} aria-hidden="true" /> לעגלה · {cartTotal.toFixed(2)}₪
      </button>

      {selectedProduct && (
        <ProductDetailsModal
          product={selectedProduct}
          quantity={selectedProductQuantity}
          onQuantityChange={setSelectedProductQuantity}
          onClose={() => setSelectedProduct(null)}
          onAdd={addToCart}
          isShabbatBlocked={isShabbatBlocked}
          dealLabel={dealForProduct(deals, selectedProduct._id) ? `${dealLabelOf(deals, selectedProduct._id)} · אפשר לערבב עם מוצרים אחרים במבצע` : ''}
          backgroundRef={appShellRef}
        />
      )}
      {showAuthModal && <CustomerAuthModal onClose={() => setShowAuthModal(false)} onAuthenticated={handleAuthenticated} backgroundRef={appShellRef} />}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
    </div>
  );
}

export default App;
