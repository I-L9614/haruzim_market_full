/* Companion to the mobile manager: all writes use its existing session-aware API. */
let currentPane = '', nextOrderCursor, orderFilter = 'active', ordersLoaded = false;
let latestLoad, olderLoad, latestQueued = false;
const orderWrites = new Set();
let products = [], categories = [], inventoryLoaded = false, productLimit = 24, stockFilter = 'all';
let editProduct = null, editorVersion = 0, imageProcessing = false, imageRemoved = false;
let featuredId = '', featuredReady = false, featureDraft = false;
let inventoryFlight, productBusy = false, managerBusy = false, statsFlight, managersFlight;
let deals = [], dealsLoaded = false, dealsFlight = null, dealBusy = false, dealDraft = null, dealStep = 1;
const money = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' });
const amount = value => money.format(Number(value) || 0);
const owner = () => latestSession?.admin?.role === 'admin';
const idOf = value => String(value?._id || value || '');
const statusNames = { pending_payment: 'ממתין לתשלום', pending: 'ממתין לטיפול', preparing: 'בהכנה', shipped: 'נשלח', delivered: 'נמסר', cancelled: 'בוטל' };

function reportNotice(id, text, error = false) {
  const el = $(id);
  el.textContent = text;
  el.classList.toggle('is-error', error);
  el.hidden = !text;
}
function setLiveStatus(online) {
  $('liveDot').classList.toggle('on', online);
  $('headerLive').classList.toggle('on', online);
  $('headerLiveLabel').textContent = online ? 'מחובר' : 'מנותק מעדכון חי';
  $('connectionStatus').textContent = online ? 'מחובר לעדכוני הזמנות בזמן אמת.' : 'החיבור לעדכון חי נותק. אפשר לרענן את הנתונים ידנית.';
}
function closeNav() { $('navSheet').hidden = true; $('moreNav').setAttribute('aria-expanded', 'false'); }
function syncParityRole() {
  $('staffNav').hidden = $('dashboardStaff').hidden = !owner();
  if (!owner()) {
    $('managerForm').reset(); $('managersList').replaceChildren();
    reportNotice('managersNotice', '');
    if (currentPane === 'managers') selectPane('dashboard');
  }
}
function selectPane(pane) {
  if (!token || (pane === 'managers' && !owner())) return;
  const changed = currentPane !== pane;
  currentPane = window.haruzimManagerPane = pane;
  for (const section of document.querySelectorAll('[data-pane]')) section.hidden = section.dataset.pane !== pane;
  for (const btn of document.querySelectorAll('[data-page], #moreNav')) {
    const active = btn.dataset.page === pane || (btn.id === 'moreNav' && ['connection','managers'].includes(pane));
    if (active) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
  }
  closeNav();
  window.dispatchEvent(new CustomEvent('manager-pane-change', { detail: pane }));
  if (changed) window.scrollTo(0, 0);
  if (pane === 'dashboard') loadStats();
  if (pane === 'deals') loadDeals();
  if (pane === 'inventory') loadInventory();
  if (pane === 'managers') loadManagers();
  if (pane === 'orders' && !ordersLoaded) loadOrders();
}
for (const btn of document.querySelectorAll('[data-page]')) btn.addEventListener('click', () => {
  selectPane(btn.dataset.page);
  if (btn.closest('#navSheet')) $('moreNav').focus({preventScroll:true});
});
$('moreNav').addEventListener('click', () => {
  const open = $('navSheet').hidden;
  $('navSheet').hidden = !open;
  $('moreNav').setAttribute('aria-expanded', String(open));
  if (open) $('navSheet').querySelector('button').focus();
});
document.addEventListener('click', event => { if (!event.target.closest('#navSheet, #moreNav')) closeNav(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('navSheet').hidden) { closeNav(); $('moreNav').focus(); } });
function resetParity() {
  currentPane = window.haruzimManagerPane = '';
  ordersLoaded = false; setOrderFilter('active'); nextOrderCursor = null;
  latestLoad = olderLoad = null; latestQueued = false; orderWrites.clear();
  products = []; categories = []; inventoryLoaded = false; productLimit = 24;
  featuredId = ''; featuredReady = featureDraft = false;
  deals = []; dealsLoaded = false; dealsFlight = null; dealBusy = false; dealDraft = null;
  inventoryFlight = statsFlight = managersFlight = null;
  productBusy = managerBusy = false;
  resetProductEditor();
  $('catName').value = ''; $('addBody').style.display = 'none';
  $('inventorySearch').value = ''; $('inventoryCount').textContent = '';
  $('inventoryCategory').replaceChildren(new Option('קטגוריות',''));
  setStockFilter('all'); $('salesDetails').open = false; setProductEditorVisible(false);
  $('featuredOptions').open = false;
  $('pCat').replaceChildren(); $('featuredProduct').replaceChildren(new Option('ללא מוצר מובלט', ''));
  $('moreProducts').hidden = $('moreOrders').hidden = true; $('moreOrders').disabled = false;
  for (const id of ['inventoryList', 'statsMetrics', 'statsBody', 'inventoryNotice', 'featuredResult', 'addOk', 'productDealsList']) $(id).replaceChildren();
  $('productDealsSection').hidden = true;
  $('addOk').style.display = 'none';
  for (const id of ['inventoryNotice','featuredResult']) $(id).hidden = true;
  for (const section of document.querySelectorAll('[data-pane]')) section.hidden = true;
  syncParityRole(); syncWriteState(); closeNav();
}
function parityHasDraft() {
  return !!($('pPromoMode').value !== 'none' || editProduct || pendingImage || imageProcessing || productBusy || managerBusy || featureDraft || (dealDraft && !$('dealEditor').hidden) || $('catName').value || ['mName','mEmail','mPassword'].some(id => $(id).value) || $('creditWidget').querySelector('.credit-dialog') || [...$('creditWidget').querySelectorAll('form input, .credit-detail input')].some(input => input.value));
}
function syncWriteState() {
  $('addToggle').disabled = $('productEditor').hidden && shabbatClosed;
  $('featuredProduct').disabled = !featuredReady || productBusy || shabbatClosed;
  $('featuredSave').disabled = $('featuredProduct').disabled || !featureDraft;
  $('prodBtn').disabled = shabbatClosed || productBusy || imageProcessing;
  $('editCancel').disabled = productBusy;
  $('managerAdd').disabled = shabbatClosed || managerBusy || !owner();
  for (const node of $('inventoryList').querySelectorAll('[data-availability], [data-remove]')) node.disabled = shabbatClosed || productBusy;
  for (const node of $('managersList').querySelectorAll('button')) node.disabled = shabbatClosed || managerBusy || !owner();
  for (const node of $('dealsList').querySelectorAll('button')) node.disabled = shabbatClosed || dealBusy;
  for (const node of $('productDealsList').querySelectorAll('button')) node.disabled = shabbatClosed || dealBusy;
  $('dealSave').disabled = shabbatClosed || dealBusy;
  $('dealNext').disabled = shabbatClosed || dealBusy;
  $('dealBack').disabled = dealBusy;
  $('dealNew').disabled = shabbatClosed || dealBusy;
  $('dealCancel').disabled = dealBusy;
}

function setOrderFilter(filter) {
  orderFilter = filter;
  for (const button of document.querySelectorAll('[data-filter]')) button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  renderOrders();
}
for (const button of document.querySelectorAll('[data-filter]')) button.addEventListener('click', () => setOrderFilter(button.dataset.filter));
function mergeOrders(incoming) {
  const records = new Map(orders.map(item => [String(item._id), item]));
  for (const item of incoming) records.set(String(item._id), item);
  orders = [...records.values()].sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt) || String(b._id).localeCompare(String(a._id)));
}
function loadOrders() {
  if (!token) return Promise.resolve();
  if (latestLoad) { latestQueued = true; return latestLoad; }
  const version = accountVersion;
  if (!ordersLoaded) $('orders').innerHTML = '<p class="card empty" role="status">טוען הזמנות…</p>';
  latestLoad = (async () => {
    try {
      const data = await api('/admin/orders');
      if (version !== accountVersion) return;
      if (!ordersLoaded) {
        nextOrderCursor = data.nextCursor || null;
        ordersLoaded = true;
        setOrderFilter(orderFilter);
      }
      mergeOrders(data.orders || []);
      const target = pendingOrder;
      if (/^[a-f0-9]{24}$/i.test(target || '')) {
        if (!orders.some(item => item._id === target)) {
          try { const { order } = await api('/admin/orders/' + encodeURIComponent(target)); if (version === accountVersion && order) mergeOrders([order]); }
          catch (error) { if (version === accountVersion) showErr(error.message); }
        }
        if (version !== accountVersion) return;
        if (target === pendingOrder) pendingOrder = '';
        selectPane('orders'); setOrderFilter('all');
        const row = [...$('orders').querySelectorAll('.order')].find(el => el.dataset.orderId === target);
        if (row) { if (!row.classList.contains('open')) row.querySelector('.toggle').click(); row.scrollIntoView({ block: 'center' }); }
      } else renderOrders();
    } catch (error) {
      if (version !== accountVersion) return;
      if (!ordersLoaded) $('orders').innerHTML = '<p class="card empty">לא ניתן לטעון הזמנות. אפשר לנסות שוב בלחיצה על רענון.</p>';
      showErr(error.message);
    } finally {
      if (version === accountVersion) {
        latestLoad = null;
        if (latestQueued) { latestQueued = false; loadOrders(); }
      }
    }
  })();
  return latestLoad;
}
$('moreOrders').addEventListener('click', async () => {
  if (!nextOrderCursor || olderLoad) return;
  const version = accountVersion;
  $('moreOrders').disabled = true;
  const query = new URLSearchParams({ before: nextOrderCursor.createdAt, id: nextOrderCursor.id });
  olderLoad = (async () => {
    try {
      const data = await api('/admin/orders?' + query);
      if (version !== accountVersion) return;
      // Older pages do not overwrite live records already in memory.
      const known = new Set(orders.map(order => String(order._id)));
      mergeOrders((data.orders || []).filter(order => !known.has(String(order._id))));
      nextOrderCursor = data.nextCursor || null;
      renderOrders();
    } catch (error) { if (version === accountVersion) showErr(error.message); }
    finally { if (version === accountVersion) { olderLoad = null; $('moreOrders').disabled = false; } }
  })();
});

async function loadStats() {
  if (!token || statsFlight) return statsFlight;
  const version = accountVersion;
  if (!$('statsMetrics').hasChildNodes()) $('statsMetrics').innerHTML = '<p class="card empty">טוען נתוני חנות…</p>';
  statsFlight = (async () => {
    try {
      const data = await api('/admin/stats');
      if (version !== accountVersion) return;
      const statuses = data.orderStatusBreakdown || {};
      const top = data.topSellingProducts || [];
      const open = ['pending_payment','pending','preparing','shipped'].reduce((sum, key) => sum + (Number(statuses[key]) || 0), 0);
      $('statsMetrics').innerHTML = `<div class="metrics"><article><span>הכנסות ששולמו</span><strong dir="ltr">${amount(data.totalRevenue)}</strong></article><article><span>הזמנות פתוחות</span><strong>${open}</strong></article></div>`;
      $('statsBody').innerHTML = `<div class="sales-metrics"><div>סך כל ההזמנות <strong>${Number(data.totalOrders) || 0}</strong></div><div>הזמנות בהכנה <strong>${Number(statuses.preparing) || 0}</strong></div><div>מוצרים מובילים <strong>${top.length}</strong></div></div>
        <article class="card report-card"><h3>הזמנות לפי סטטוס</h3><dl>${Object.entries(statusNames).map(([key,label]) => `<div><dt>${label}</dt><dd>${Number(statuses[key]) || 0}</dd></div>`).join('')}</dl></article>
        <article class="card report-card"><h3>המוצרים הנמכרים ביותר</h3>${top.length ? `<ol>${top.map(item => `<li><span>${esc(item.name)}</span><strong>${esc(item.totalSold)}</strong></li>`).join('')}</ol>` : '<p>עדיין אין נתוני מכירות להצגה.</p>'}</article>`;
    } catch (error) {
      if (version === accountVersion) { $('statsMetrics').innerHTML = '<p class="card empty">לא ניתן לטעון נתוני חנות. אפשר לנסות שוב בלחיצה על רענון.</p>'; showErr(error.message); }
    } finally { if (version === accountVersion) statsFlight = null; }
  })();
  return statsFlight;
}
$('statsRefresh').addEventListener('click', loadStats);
$('refreshAll').addEventListener('click', () => { loadShabbat(); loadOrders(); loadStats(); connectWs(); });

function renderFeatured() {
  const select = $('featuredProduct');
  const draft = featureDraft ? select.value : featuredId;
  const active = products.filter(product => product.active !== false);
  select.replaceChildren(new Option('ללא מוצר מובלט', ''), ...active.map(p => new Option(p.name, idOf(p))));
  if (draft && !active.some(p => idOf(p) === draft)) select.append(new Option('המוצר שנבחר אינו זמין כעת', draft, false, false));
  select.value = draft;
  if (draft && !active.some(p => idOf(p) === draft)) select.selectedOptions[0].disabled = true;
}
function stockImageURL(raw) {
  if (!raw) return '';
  if (location.protocol === 'file:' && /^data:image\/(webp|jpeg|png);base64,[a-z0-9+/=]+$/i.test(raw)) return raw;
  try { const url = new URL(raw, location.href); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''; }
  catch { return ''; }
}
function setStockFilter(next) {
  stockFilter = next; productLimit = 24;
  for (const button of document.querySelectorAll('[data-stock-filter]')) button.setAttribute('aria-pressed', String(button.dataset.stockFilter === next));
  renderInventory();
}
function renderInventory() {
  const list = $('inventoryList');
  if (!inventoryLoaded) return;
  const query = $('inventorySearch').value.trim().toLocaleLowerCase('he');
  const category = $('inventoryCategory').value;
  const openActions = new Set([...list.querySelectorAll('details[open]')].map(node => node.closest('[data-product]').dataset.product));
  const matches = products.filter(p => (!category || idOf(p.category) === category)
    && (stockFilter === 'all' || (p.active !== false) === (stockFilter === 'active'))
    && [p.name, p.category?.name].some(text => String(text || '').toLocaleLowerCase('he').includes(query)));
  $('inventoryCount').textContent = `${matches.length} מוצרים${matches.length > productLimit ? ' · מוצגים ' + productLimit : ''}`;
  $('moreProducts').hidden = matches.length <= productLimit;
  list.innerHTML = matches.length ? matches.slice(0, productLimit).map(p => {
    const id = esc(idOf(p));
    const active = p.active !== false;
    return `<article class="card product-row" data-product="${id}"><div class="product-media">
      <div class="no-product-photo"><span class="nav-glyph" data-glyph="camera" aria-hidden="true"></span><span>ללא תמונה</span></div>
      <span class="badge ${active ? 'paid' : 'cancelled'}">${active ? 'יש במלאי' : 'חסר במלאי'}</span></div>
      <div class="product-info"><h3>${esc(p.name)}</h3><p>${esc(p.category?.name || '')} · ${p.unitType === 'weight' ? 'ק״ג' : 'יחידה'}</p>
      <div class="product-details"><strong><bdi>${amount(p.price)}</bdi></strong><span>כמות: ${p.stockQuantity == null ? 'לא צוינה' : esc(p.stockQuantity)}</span>${p.bundlePromotion ? `<span class="product-promo">${esc(p.bundlePromotion.quantity)} ${p.unitType === 'weight' ? 'ק״ג' : 'יח׳'} ב־<bdi>${amount(p.bundlePromotion.price)}</bdi></span>` : p.promotion?.price == null ? '' : `<span class="product-promo">מבצע: <bdi>${amount(p.promotion.price)}</bdi></span>`}</div></div>
      <div class="product-actions"><button type="button" data-edit aria-label="עריכת מוצר: ${esc(p.name)}">עריכה</button><button type="button" data-quick aria-label="מחיר וכמות: ${esc(p.name)}">מחיר וכמות</button></div>
      <details class="product-more" ${openActions.has(idOf(p)) ? 'open' : ''}><summary>פעולות מלאי</summary><div><button type="button" class="icon-btn" data-availability>${active ? 'סימון כחסר' : 'החזרה למלאי'}</button>${active ? '<button type="button" class="icon-btn danger-text" data-remove>הסרה מהחנות</button>' : ''}</div></details></article>`;
  }).join('') : '<p class="card empty">לא נמצאו מוצרים.</p>';
  const byId = new Map(matches.slice(0, productLimit).map(p => [idOf(p), p]));
  for (const row of list.querySelectorAll('[data-product]')) {
    const p = byId.get(row.dataset.product);
    const src = stockImageURL(p?.imageUrl);
    if (!src) continue;
    const media = row.querySelector('.product-media');
    const image = document.createElement('img');
    image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; image.referrerPolicy = 'no-referrer';
    image.addEventListener('load', () => media.classList.add('has-photo'), {once:true});
    image.addEventListener('error', () => { image.remove(); media.classList.remove('has-photo'); }, {once:true});
    media.prepend(image); image.src = src;
  }
  syncWriteState();
  renderProductDeals();
}
function setCategories() {
  const options = () => categories.map(c => new Option(c.name, idOf(c)));
  const sel = $('pCat'); const before = sel.value;
  sel.replaceChildren(...(categories.length ? options() : [new Option('אין קטגוריות. צרו קטגוריה קודם', '')]));
  if (before && categories.some(c => idOf(c) === before)) sel.value = before;
  const filter = $('inventoryCategory'); const selected = filter.value;
  filter.replaceChildren(new Option('קטגוריות',''), ...options());
  if (selected && categories.some(c => idOf(c) === selected)) filter.value = selected;
}
function replaceProduct(product) {
  if (!product?._id) return;
  products = [...products.filter(item => idOf(item) !== idOf(product)), product].sort((a,b) => Number(b.active !== false) - Number(a.active !== false) || String(a.name).localeCompare(String(b.name), 'he'));
  renderFeatured(); renderInventory();
}
async function loadInventory() {
  if (!token || inventoryFlight) return inventoryFlight;
  const version = accountVersion;
  if (!inventoryLoaded) $('inventoryList').innerHTML = '<p class="card empty">טוען מלאי…</p>';
  inventoryFlight = (async () => {
    try {
      const result = await Promise.allSettled([api('/admin/products'), api('/admin/catalog/featured-product')]);
      if (version !== accountVersion) return;
      if (result[0].status === 'fulfilled') {
        const data = result[0].value;
        products = data.products || []; categories = data.categories || []; inventoryLoaded = true;
        setCategories(); renderInventory();
      } else {
        if (!inventoryLoaded) $('inventoryList').innerHTML = '<p class="card empty">לא ניתן לטעון מלאי. אפשר לנסות שוב בלחיצה על רענון.</p>';
        reportNotice('inventoryNotice', result[0].reason.message, true);
      }
      if (result[1].status === 'fulfilled') { featuredId = result[1].value.productId || ''; featuredReady = inventoryLoaded; }
      else { featuredReady = false; reportNotice('featuredResult', result[1].reason.message, true); }
      renderFeatured(); syncWriteState();
    } finally { if (version === accountVersion) inventoryFlight = null; }
  })();
  return inventoryFlight;
}
$('inventorySearch').addEventListener('input', () => { productLimit = 24; renderInventory(); });
$('inventoryCategory').addEventListener('change', () => { productLimit = 24; renderInventory(); });
for (const button of document.querySelectorAll('[data-stock-filter]')) button.addEventListener('click', () => setStockFilter(button.dataset.stockFilter));
$('inventoryRefresh').addEventListener('click', loadInventory);
$('moreProducts').addEventListener('click', () => { productLimit += 24; renderInventory(); });
$('featuredProduct').addEventListener('change', () => { featureDraft = $('featuredProduct').value !== featuredId; syncWriteState(); });
$('featuredForm').addEventListener('submit', async event => {
  event.preventDefault(); if (!featuredReady || !featureDraft || productBusy || shabbatClosed) return;
  const version = accountVersion;
  productBusy = true; syncWriteState();
  try {
    const result = await api('/admin/catalog/featured-product', { method: 'PUT', body: { productId: $('featuredProduct').value } });
    featuredId = result.productId || ''; featureDraft = false; renderFeatured();
    reportNotice('featuredResult', 'המוצר המובלט עודכן.');
  } catch (error) { if (version === accountVersion) reportNotice('featuredResult', error.message, true); }
  finally { if (version === accountVersion) { productBusy = false; syncWriteState(); } }
});
function payloadFor(product, active = product.active !== false) {
  return { name: product.name, description: product.description || '', category: idOf(product.category),
    price: product.price, promotionPrice: product.promotion?.price ?? null, unitType: product.unitType || 'units',
    stockQuantity: product.stockQuantity ?? null, imageId: product.imageId || null,
    imageUrl: product.sourceImageUrl ?? product.imageUrl ?? '', active };
}
function setProductEditorVisible(open) {
  $('productEditor').hidden = !open; $('addBody').style.display = open ? 'block' : 'none';
  $('addToggle').setAttribute('aria-expanded', String(open));
  $('addToggle').textContent = open ? 'סגירה' : '＋ הוספה';
  $('addToggle').disabled = !open && shabbatClosed;
}
function syncProductOffer() {
  const isWeight = $('pUnit').value === 'weight';
  const quick = $('prodForm').classList.contains('quick-product');
  const flat = !quick && $('pPromoMode').value === 'flat';
  const bundle = !quick && $('pPromoMode').value === 'bundle';
  $('flatOption').textContent = isWeight ? 'מחיר מוזל לק״ג' : 'מחיר מוזל ליחידה';
  $('bundleOption').textContent = isWeight ? 'מבצע לפי משקל' : 'מבצע לפי כמות';
  $('pBundleMeasure').textContent = isWeight ? 'משקל למבצע (ק״ג)' : 'מספר יחידות במבצע';
  $('pBundleQty').min = isWeight ? '0.001' : '2';
  $('pBundleQty').step = isWeight ? '0.001' : '1';
  $('pFlatFields').hidden = !flat;
  $('pBundleFields').hidden = $('pBundleHelp').hidden = !bundle;
  for (const [id, enabled] of [['pPromo', flat], ['pBundleQty', bundle], ['pBundlePrice', bundle]]) {
    $(id).disabled = !enabled;
    $(id).required = enabled;
  }
}
$('pPromoMode').addEventListener('change', syncProductOffer);
$('pUnit').addEventListener('change', () => { $('pBundleQty').value = ''; syncProductOffer(); });
function resetProductEditor() {
  editorVersion++;
  editProduct = null; imageRemoved = false; imageProcessing = false;
  $('prodForm').reset(); $('prodForm').classList.remove('quick-product'); clearPickedImage(); syncProductOffer();
  $('productFormTitle').textContent = 'מוצר חדש'; $('prodBtn').textContent = 'הוסף מוצר';
  $('editCancel').hidden = $('removeSavedImage').hidden = true;
  $('removeSavedImage').textContent = 'הסרת התמונה הנוכחית';
  $('addToggle').hidden = $('catForm').hidden = $('catForm').nextElementSibling.hidden = false;
}
function openEdit(product, quick = false) {
  if (productBusy) return;
  if ((editProduct || pendingImage || $('pPromoMode').value !== 'none' || ['pName','pPrice','pPromo','pBundleQty','pBundlePrice','pStock','pImg','pDesc'].some(id => $(id).value.trim())) && !window.confirm('לעבור למוצר אחר בלי לשמור את הטופס הפתוח?')) return;
  resetProductEditor(); editProduct = product;
  const form = payloadFor(product);
  for (const [id, key] of Object.entries({pName:'name',pDesc:'description',pCat:'category',pPrice:'price',pPromo:'promotionPrice',pUnit:'unitType',pStock:'stockQuantity',pImg:'imageUrl'})) $(id).value = form[key] ?? '';
  $('pActive').checked = form.active;
  $('pPromoMode').value = product.bundlePromotion ? 'bundle' : form.promotionPrice != null ? 'flat' : 'none';
  $('pBundleQty').value = product.bundlePromotion?.quantity ?? '';
  $('pBundlePrice').value = product.bundlePromotion?.price ?? '';
  $('productFormTitle').textContent = (quick ? 'מחיר וכמות: ' : 'עריכה: ') + product.name;
  $('prodForm').classList.toggle('quick-product', quick); syncProductOffer();
  $('prodBtn').textContent = 'שמירת שינויים'; setProductEditorVisible(true);
  $('editCancel').hidden = false; $('addToggle').hidden = $('catForm').hidden = $('catForm').nextElementSibling.hidden = true;
  $('removeSavedImage').hidden = !product.imageId;
  reportNotice('inventoryNotice', ''); syncWriteState();
  (quick ? $('pPrice') : $('pName')).focus({ preventScroll: true });
  $('productEditor').scrollIntoView({ block: 'start' });
}
$('editCancel').addEventListener('click', () => {
  resetProductEditor(); setProductEditorVisible(false);
  reportNotice('inventoryNotice', ''); syncWriteState();
});
$('removeSavedImage').addEventListener('click', () => {
  imageRemoved = !imageRemoved;
  $('removeSavedImage').textContent = imageRemoved ? 'השארת התמונה הנוכחית' : 'הסרת התמונה הנוכחית';
  reportNotice('inventoryNotice', imageRemoved ? 'התמונה הנוכחית תוסר בעת השמירה.' : 'התמונה הנוכחית תישאר.');
});
$('inventoryList').addEventListener('click', async event => {
  const action = event.target.closest('button');
  const product = products.find(p => idOf(p) === action?.closest('[data-product]')?.dataset.product);
  if (!product || productBusy) return;
  if (action.hasAttribute('data-edit') || action.hasAttribute('data-quick')) { openEdit(product, action.hasAttribute('data-quick')); return; }
  if (shabbatClosed) return;
  const removing = action.hasAttribute('data-remove');
  if (!removing && !action.hasAttribute('data-availability')) return;
  if (removing && !window.confirm(`להסיר את "${product.name}" מהחנות? המוצר יישאר בהיסטוריית ההזמנות.`)) return;
  if (idOf(editProduct) === idOf(product)) { reportNotice('inventoryNotice', 'יש לסיים את עריכת המוצר לפני שינוי זמינותו.', true); return; }
  const version = accountVersion;
  const endpoint = '/admin/products/' + encodeURIComponent(idOf(product));
  productBusy = true; syncWriteState();
  try {
    const data = await api(endpoint, removing ? { method: 'DELETE' } : { method: 'PUT', body: payloadFor(product, product.active === false) });
    if (data.product) replaceProduct(removing ? { ...product, active: false } : data.product);
    reportNotice('inventoryNotice', removing ? 'המוצר הוסר מהחנות. הזמנות קודמות לא השתנו.' : 'זמינות המוצר עודכנה.');
  } catch (error) { if (version === accountVersion) reportNotice('inventoryNotice', error.message, true); }
  finally { if (version === accountVersion) { productBusy = false; syncWriteState(); } }
});
$('prodForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (shabbatClosed || productBusy || imageProcessing) return;
  const version = accountVersion;
  const editing = editProduct;
  const quick = $('prodForm').classList.contains('quick-product');
  const promoMode = $('pPromoMode').value;
  const payload = { name: $('pName').value.trim(), category: $('pCat').value, price: Number($('pPrice').value),
    stockQuantity: $('pStock').value === '' ? null : Number($('pStock').value),
    unitType: $('pUnit').value, promotionPrice: quick ? editing.promotion?.price ?? null : promoMode === 'flat' ? Number($('pPromo').value) : null,
    ...(!quick ? { bundlePromotion: promoMode === 'bundle' ? { unitType: $('pUnit').value, quantity: $('pBundleQty').value, price: $('pBundlePrice').value } : null } : {}),
    imageUrl: $('pImg').value.trim(), description: $('pDesc').value.trim(), active: $('pActive').checked };
  const invalid = validateProductForm(payload);
  if (invalid) { reportNotice('inventoryNotice', invalid, true); return; }
  if ($('pPrice').value === '') return;
  productBusy = true; syncWriteState(); $('prodBtn').textContent = 'שומר…';
  reportNotice('inventoryNotice', '');
  try {
    if (pendingImage) {
      $('prodBtn').textContent = 'מעלה תמונה…';
      const image = await api('/admin/images', { method: 'POST', body: { data: pendingImage.base64, contentType: pendingImage.contentType } });
      if (!image.imageId) throw new Error('התמונה לא נשמרה. נסו שוב.');
      payload.imageId = image.imageId;
    } else if (editing) payload.imageId = imageRemoved ? null : editing.imageId || null;
    if (version !== accountVersion) return;
    $('prodBtn').textContent = 'שומר…';
    const endpoint = '/admin/products' + (editing ? '/' + encodeURIComponent(idOf(editing)) : '');
    const data = await api(endpoint, { method: editing ? 'PUT' : 'POST', body: payload });
    replaceProduct(data.product);
    resetProductEditor();
    if (editing) setProductEditorVisible(false);
    reportNotice('inventoryNotice', editing ? 'השינויים נשמרו.' : 'המוצר נוסף לחנות.');
    if (editing) $('inventoryNotice').scrollIntoView({ block: 'start' });
  } catch (error) { if (version === accountVersion) reportNotice('inventoryNotice', error.message, true); }
  finally {
    if (version === accountVersion) {
      productBusy = false; $('prodBtn').textContent = editProduct ? 'שמירת שינויים' : 'הוסף מוצר'; syncWriteState();
    }
  }
});

function renderManagers(managers) {
  $('managersList').innerHTML = managers.length ? managers.map(manager => `<article class="card manager-row"><div><h3>${esc(manager.name)}</h3><p><bdi>${esc(manager.email)}</bdi></p></div>${manager.active === false ? '<span class="badge cancelled">הגישה הוסרה</span>' : `<button type="button" class="icon-btn danger-text" data-revoke="${esc(idOf(manager))}" data-name="${esc(manager.name)}">הסרת גישה</button>`}</article>`).join('') : '<p class="card empty">אין מנהלים נוספים.</p>';
  syncWriteState();
}
async function loadManagers() {
  if (!owner() || managersFlight) return managersFlight;
  const version = accountVersion;
  if (!$('managersList').hasChildNodes()) $('managersList').innerHTML = '<p class="card empty">טוען מנהלים…</p>';
  managersFlight = (async () => {
    try {
      const { managers } = await api('/admin/managers');
      if (version === accountVersion && owner()) renderManagers(managers || []);
    } catch (error) {
      if (version === accountVersion && owner()) { $('managersList').replaceChildren(); reportNotice('managersNotice', error.message, true); }
    } finally { if (version === accountVersion) managersFlight = null; }
  })();
  return managersFlight;
}
$('managersRefresh').addEventListener('click', loadManagers);
$('managerForm').addEventListener('submit', async event => {
  event.preventDefault(); if (!owner() || managerBusy || shabbatClosed) return;
  const version = accountVersion;
  const body = { name: $('mName').value.trim(), email: $('mEmail').value.trim(), password: $('mPassword').value };
  managerBusy = true; syncWriteState(); reportNotice('managersNotice', '');
  try {
    const { manager } = await api('/admin/managers', { method: 'POST', body });
    $('managerForm').reset(); reportNotice('managersNotice', 'נוצר חשבון ל' + manager.name + '. מסרו את פרטי הכניסה באופן מאובטח.');
    await managersFlight; await loadManagers();
  } catch (error) { if (version === accountVersion) reportNotice('managersNotice', error.message, true); }
  finally { if (version === accountVersion) { managerBusy = false; syncWriteState(); } }
});
$('managersList').addEventListener('click', async event => {
  const btn = event.target.closest('[data-revoke]');
  if (!btn || !owner() || managerBusy || shabbatClosed) return;
  if (!window.confirm(`להסיר את הגישה של ${btn.dataset.name}? החשבון יושבת ולא יימחק מההיסטוריה.`)) return;
  const version = accountVersion;
  managerBusy = true; syncWriteState(); reportNotice('managersNotice', '');
  try {
    await api('/admin/managers/' + encodeURIComponent(btn.dataset.revoke), { method: 'DELETE' });
    reportNotice('managersNotice', 'הגישה הוסרה.');
    await managersFlight; await loadManagers();
  } catch (error) { if (version === accountVersion) reportNotice('managersNotice', error.message, true); }
  finally { if (version === accountVersion) { managerBusy = false; syncWriteState(); } }
});


/* ---------- multi-product deals (mixed "3 ב־10 ₪" offers) ---------- */
const dealMoney = value => amount(Number(value) || 0);
const dealLabelText = deal => {
  const quantity = Number(deal.quantity) || 0;
  return `${deal.unitType === 'weight' ? `${quantity} ק״ג` : quantity} ב־${dealMoney(deal.price)}`;
};
const dealProductId = product => String(product?.id || product?._id || product || '');

function emptyDealDraft() {
  return { id: '', name: '', unitType: 'units', quantity: '3', price: '', repeat: true, minAmount: '', minScope: 'include', products: new Set(), search: '' };
}

function dealBlockReason(product, selfId) {
  if (dealDraft && (product.unitType || 'units') !== dealDraft.unitType) return (product.unitType || 'units') === 'weight' ? 'לפי משקל' : 'לפי יחידות';
  if (product.bundlePromotion) return 'במבצע אישי';
  const holder = deals.find(deal => deal.active !== false && deal.id !== selfId
    && (deal.products || []).some(item => dealProductId(item) === idOf(product)));
  return holder ? 'במבצע אחר' : '';
}

function dealCardSavings(deal) {
  const quantity = Math.round(Number(deal.quantity) || 0);
  const priced = [];
  for (const item of deal.products || []) {
    const cents = Math.round(Number(item.promotion?.price ?? item.price ?? 0) * 100);
    for (let unit = 0; unit < quantity; unit += 1) priced.push(cents);
  }
  priced.sort((a, b) => a - b);
  if (!quantity || priced.length < quantity) return 0;
  return Math.max(0, priced.slice(0, quantity).reduce((sum, cents) => sum + cents, 0) - Math.round(Number(deal.price) * 100));
}

/* Quantity deals live on the product itself (inventory editor). They are shown
   here too, read-only, so every active offer is visible in one place. */
const dealScrollSync = el => {
  if (!el) return;
  const scrollable = el.scrollHeight > el.clientHeight + 2;
  el.classList.toggle('is-scrollable', scrollable);
  el.classList.toggle('is-at-end', !scrollable || el.scrollTop + el.clientHeight >= el.scrollHeight - 2);
};
const syncDealScroll = () => { dealScrollSync($('productDealsList')); dealScrollSync($('dealsList')); };
for (const id of ['productDealsList', 'dealsList']) {
  const el = document.getElementById(id);
  if (el) el.addEventListener('scroll', () => dealScrollSync(el), { passive: true });
}
window.addEventListener('resize', syncDealScroll);
const bundleNumber = value => String(Number(Number(value).toFixed(3)));
const productBundle = product => {
  const bundle = product.bundlePromotion;
  if (!bundle || product.active === false) return null;
  const weight = (product.unitType || 'units') === 'weight';
  const quantity = Number(bundle.quantity) || 0;
  const price = Number(bundle.price);
  const regular = Math.round((Number(product.price) || 0) * quantity * 100) / 100;
  if (!(quantity >= (weight ? 0.001 : 2)) || !(price >= 0) || !(regular > price)) return null;
  return { quantity, price, regular, saving: Math.round((regular - price) * 100) / 100, weight };
};
const bundleLabel = offer => `${bundleNumber(offer.quantity)} ${offer.weight ? 'ק״ג' : 'יח׳'} ב־${amount(offer.price)}`;

function renderProductDeals() {
  const section = $('productDealsSection'), list = $('productDealsList');
  if (!section || !list) return;
  const rows = inventoryLoaded ? products.filter(product => productBundle(product)) : [];
  section.hidden = !rows.length;
  $('productDealsCount').textContent = rows.length ? `${rows.length} פעילים` : '';
  if (!rows.length) { list.innerHTML = ''; return; }
  list.innerHTML = rows.map(product => {
    const offer = productBundle(product);
    const id = esc(idOf(product));
    const photo = stockImageURL(product.imageUrl);
    return `<article class="card deal-card product-deal" data-product-deal="${id}">
      <div class="deal-card-top"><span class="deal-tag">${esc(bundleLabel(offer))}</span><span class="badge paid">פעיל</span></div>
      <div class="product-deal-body">
        <span class="deal-thumb">${photo ? `<img src="${esc(photo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="nav-glyph" data-glyph="inventory" aria-hidden="true"></span>'}</span>
        <div class="product-deal-copy"><h3>${esc(product.name)}</h3>
          <p>במקום <bdi>${amount(offer.regular)}</bdi> ל־${bundleNumber(offer.quantity)} ${offer.weight ? 'ק״ג' : 'יח׳'}</p>
          <p class="deal-saving">חוסך ללקוח <bdi>${amount(offer.saving)}</bdi></p></div>
      </div>
      <div class="deal-actions"><button type="button" class="icon-btn" data-product-deal-edit aria-label="עריכת המבצע של ${esc(product.name)} במלאי">עריכה במלאי</button><button type="button" class="icon-btn danger-text" data-product-deal-cancel aria-label="ביטול המבצע של ${esc(product.name)}">ביטול מבצע</button></div>
    </article>`;
  }).join('');
  syncWriteState();
  syncDealScroll();
}

function renderDeals() {
  const list = $('dealsList');
  renderProductDeals();
  if (!dealsLoaded) { list.innerHTML = '<p class="card empty">טוען מבצעים…</p>'; return; }
  list.innerHTML = deals.length ? deals.map(deal => {
    const items = deal.products || [];
    const active = deal.active !== false;
    const names = items.slice(0, 3).map(item => esc(item.name)).join(' · ');
    const more = items.length > 3 ? ` ועוד ${items.length - 3}` : '';
    return `<article class="card deal-card${active ? '' : ' is-off'}" data-deal="${esc(deal.id)}">
      <div class="deal-card-top"><span class="deal-tag">${esc(dealLabelText(deal))}</span>
        <span class="badge ${active ? 'paid' : 'cancelled'}">${active ? 'פעיל' : 'מושהה'}</span>
        <span class="badge ${deal.repeat === false ? '' : 'paid'}">${deal.repeat === false ? 'בלי כפל' : 'כפל מבצעים'}</span></div>
      <h3>${esc(deal.name || 'מבצע משולב')}</h3>
      <p>${items.length} מוצרים${deal.minAmount ? ` · מינימום <bdi>${dealMoney(deal.minAmount)}</bdi> ${deal.minScope === 'exclude' ? 'בנוסף למוצרים אחרים' : 'כולל המוצרים'}` : ' · ללא מינימום קנייה'}</p>
      ${names ? `<p class="deal-names">${names}${more}</p>` : ''}
      ${dealCardSavings(deal) ? `<p class="deal-saving">חוסך ללקוח <bdi>${dealMoney(dealCardSavings(deal) / 100)}</bdi> לכל ${Number(deal.quantity)} יחידות</p>` : ''}
      <div class="deal-actions">
        <button type="button" class="icon-btn" data-deal-edit>עריכה</button>
        <button type="button" class="icon-btn" data-deal-toggle>${active ? 'השהיה' : 'הפעלה'}</button>
        <button type="button" class="icon-btn danger-text" data-deal-remove>הסרה</button>
      </div></article>`;
  }).join('') : '<p class="card empty">עוד אין מבצעים משולבים. אפשר ליצור אחד בכפתור "מבצע חדש".</p>';
  syncWriteState();
  syncDealScroll();
}

async function loadDeals() {
  if (!token || dealsFlight) return dealsFlight;
  const version = accountVersion;
  if (!dealsLoaded) $('dealsList').innerHTML = '<p class="card empty">טוען מבצעים…</p>';
  dealsFlight = (async () => {
    try {
      const data = await api('/admin/deals');
      if (version !== accountVersion) return;
      deals = data.deals || [];
      dealsLoaded = true;
      if (!inventoryLoaded) await loadInventory();
      if (version !== accountVersion) return;
      renderDeals();
      if (dealDraft) renderDealProducts();
    } catch (error) {
      if (version !== accountVersion) return;
      if (!dealsLoaded) $('dealsList').innerHTML = '<p class="card empty">לא ניתן לטעון מבצעים. אפשר לנסות שוב.</p>';
      reportNotice('dealsNotice', error.message, true);
    } finally { if (version === accountVersion) dealsFlight = null; }
  })();
  return dealsFlight;
}

function dealDraftProducts() {
  return [...dealDraft.products].map(id => products.find(product => idOf(product) === id)).filter(Boolean);
}

function dealCheapestCents() {
  const quantity = Number(dealDraft.quantity) || 0;
  if (quantity <= 0) return null;
  if (dealDraft.unitType === 'units' && quantity < 2) return null;
  const units = dealDraftProducts().map(product => Math.round(Number(product.promotion?.price ?? product.price) * 100));
  if (!units.length) return null;
  // One product can fill the whole group, so the cheapest product times the
  // deal quantity is the shop's worst case.
  return Math.round(Math.min(...units) * quantity);
}

function renderDealCalc() {
  const box = $('dealCalc');
  if (!dealDraft) return;
  const quantity = Number(dealDraft.quantity) || 0;
  const weight = dealDraft.unitType === 'weight';
  const priceCents = Math.round(Number(dealDraft.price) * 100);
  const cheapest = dealCheapestCents();
  box.classList.remove('is-error');
  if (!dealDraft.products.size) { box.textContent = 'בחרו מוצרים למבצע.'; return; }
  if (!weight && quantity < 2) { box.textContent = 'הכמות במבצע חייבת להיות 2 לפחות.'; return; }
  if (weight && quantity <= 0) { box.textContent = 'מלאו משקל למבצע.'; return; }
  if (!Number.isFinite(priceCents) || priceCents <= 0) { box.textContent = 'מלאו מחיר כולל למבצע.'; return; }
  if (cheapest == null) { box.textContent = `צריך לבחור מוצרים שמכסים ${weight ? quantity + ' ק״ג' : quantity + ' יחידות'}.`; return; }
  const amount = weight ? `${quantity} ק״ג` : `${quantity} היחידות הזולות`;
  if (priceCents >= cheapest) {
    box.classList.add('is-error');
    box.innerHTML = `המבצע לא חוסך כסף: ${amount} עולים <b>${dealMoney(cheapest / 100)}</b>.`;
    return;
  }
  box.innerHTML = `${amount}: <b>${dealMoney(cheapest / 100)}</b> → <b>${dealMoney(priceCents / 100)}</b> · חוסך ללקוח <b>${dealMoney((cheapest - priceCents) / 100)}</b>`;
}

function renderDealProducts() {
  if (!dealDraft) return;
  const query = dealDraft.search.trim().toLocaleLowerCase('he');
  const rows = products.filter(product => !query || String(product.name || '').toLocaleLowerCase('he').includes(query)).slice(0, 60);
  $('dealCount').textContent = `${dealDraft.products.size} נבחרו`;
  $('dealProducts').innerHTML = rows.length ? rows.map(product => {
    const id = idOf(product);
    const selected = dealDraft.products.has(id);
    const reason = selected ? '' : dealBlockReason(product, dealDraft.id);
    const photo = stockImageURL(product.imageUrl);
    return `<label class="deal-product${selected ? ' is-picked' : ''}${reason ? ' is-blocked' : ''}">
      <input type="checkbox" data-deal-product="${esc(id)}" ${selected ? 'checked' : ''} ${reason ? 'disabled' : ''}>
      <span class="deal-thumb">${photo ? `<img src="${esc(photo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="nav-glyph" data-glyph="inventory" aria-hidden="true"></span>'}</span>
      <span class="deal-product-copy"><b>${esc(product.name)}</b><small>${esc(product.category?.name || '')} · <bdi>${dealMoney(product.promotion?.price ?? product.price)}</bdi>${product.unitType === 'weight' ? ' · לפי משקל' : ''}</small></span>
      ${reason ? `<span class="deal-product-note">${esc(reason)}</span>` : ''}</label>`;
  }).join('') : '<p class="empty">לא נמצאו מוצרים.</p>';
  renderDealCalc();
}

function renderDealSummary() {
  if (!dealDraft) return;
  const chosen = dealDraftProducts();
  const thumbs = chosen.slice(0, 5).map(product => {
    const photo = stockImageURL(product.imageUrl);
    return `<span class="thumb">${photo ? `<img src="${esc(photo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="nav-glyph" data-glyph="inventory" aria-hidden="true"></span>'}</span>`;
  }).join('');
  const more = chosen.length > 5 ? `<span class="more-thumb">+${chosen.length - 5}</span>` : '';
  $('dealSummary').innerHTML = `<div class="thumbs">${thumbs}${more}</div>
    <div><b>${chosen.length} מוצרים</b><small>אפשר לערבב ביניהם בחישוב אחד</small></div>
    <button type="button" id="dealChangeProducts">שינוי המוצרים</button>`;
  $('dealChangeProducts')?.addEventListener('click', () => setDealStep(1));
}

function setDealStep(step) {
  dealStep = step === 2 ? 2 : 1;
  if (!dealDraft) return;
  $('dealStepProducts').hidden = dealStep !== 1;
  $('dealStepTerms').hidden = dealStep !== 2;
  $('dealStepLabel').textContent = dealStep === 1 ? 'שלב 1 מתוך 2 · בחירת מוצרים' : 'שלב 2 מתוך 2 · תנאים ומחיר';
  $('dealStepHint').textContent = dealStep === 1 ? 'הבא: תנאים ומחיר' : `${dealDraft.products.size} מוצרים`;
  $('dealStepBar').style.width = dealStep === 1 ? '50%' : '100%';
  $('dealNext').hidden = dealStep !== 1;
  $('dealBack').hidden = dealStep !== 2;
  $('dealSave').hidden = dealStep !== 2;
  if (dealStep === 2) renderDealSummary();
  renderDealCalc();
}

function renderDealEditor() {
  if (!dealDraft) return;
  $('dealEditor').hidden = false;
  setDealStep(1);
  $('dealEditorTitle').textContent = dealDraft.id ? 'עריכת מבצע' : 'מבצע חדש';
  $('dealName').value = dealDraft.name;
  const weight = dealDraft.unitType === 'weight';
  for (const button of $('dealUnitType').querySelectorAll('[data-unittype]')) button.setAttribute('aria-pressed', String(button.dataset.unittype === dealDraft.unitType));
  $('dealQuantityLabel').textContent = weight ? 'משקל במבצע (ק״ג)' : 'כמות במבצע';
  const qty = Number(dealDraft.quantity) || 0;
  const double = weight ? `${(qty * 2).toFixed(3).replace(/\.?0+$/, '')} ק״ג` : `${qty * 2} יחידות`;
  $('dealRepeatHelp').textContent = weight
    ? `פועל: ${double} ב־${dealMoney((Number(dealDraft.price) || 0) * 2)}, כלומר פעמיים. כבוי: רק ${qty} ק״ג במבצע, והשאר במחיר רגיל.`
    : `פועל: ${double} ב־${dealMoney((Number(dealDraft.price) || 0) * 2)}, כלומר פעמיים. כבוי: רק ${qty} במבצע, והשאר במחיר רגיל.`;
  $('dealQuantity').min = weight ? '0.001' : '2';
  $('dealQuantity').step = weight ? '0.001' : '1';
  $('dealQuantity').inputMode = weight ? 'decimal' : 'numeric';
  $('dealQuantity').value = dealDraft.quantity;
  $('dealPrice').value = dealDraft.price;
  $('dealMin').value = dealDraft.minAmount;
  $('dealSearch').value = dealDraft.search;
  $('dealRepeat').setAttribute('aria-checked', String(dealDraft.repeat));
  $('dealRepeat').classList.toggle('is-off', !dealDraft.repeat);
  for (const button of $('dealMinScope').querySelectorAll('[data-scope]')) button.setAttribute('aria-pressed', String(button.dataset.scope === dealDraft.minScope));
  const select = $('dealCategory');
  const previous = select.value;
  select.replaceChildren(new Option('הוספת קטגוריה שלמה…', ''), ...categories.map(category => new Option(category.name, idOf(category))));
  if (previous) select.value = previous;
  $('dealSave').textContent = dealDraft.id ? 'שמירת השינויים' : 'שמירת המבצע';
  renderDealProducts();
  syncWriteState();
}

async function openDealEditor(deal = null) {
  if (dealBusy) return;
  if (!$('dealEditor').hidden && dealDraft && (dealDraft.products.size || dealDraft.price) && !window.confirm('לפתוח מבצע אחר בלי לשמור את הטופס הפתוח?')) return;
  if (!inventoryLoaded) await loadInventory();
  if (!dealsLoaded) await loadDeals();
  dealDraft = deal ? {
    id: deal.id, name: deal.name || '', unitType: deal.unitType === 'weight' ? 'weight' : 'units', quantity: String(deal.quantity), price: String(deal.price),
    repeat: deal.repeat !== false, minAmount: deal.minAmount == null ? '' : String(deal.minAmount),
    minScope: deal.minScope || 'include', products: new Set((deal.products || []).map(dealProductId)), search: ''
  } : emptyDealDraft();
  reportNotice('dealsNotice', '');
  dealStep = 1;
  renderDealEditor();
  $('dealEditor').scrollIntoView({ block: 'start' });
  $('dealName').focus({ preventScroll: true });
}

function closeDealEditor() {
  dealDraft = null;
  dealStep = 1;
  $('dealEditor').hidden = true;
  syncWriteState();
}

$('dealUnitType').addEventListener('click', event => {
  const button = event.target.closest('[data-unittype]');
  if (!button || !dealDraft || button.dataset.unittype === dealDraft.unitType) return;
  dealDraft.unitType = button.dataset.unittype;
  for (const id of [...dealDraft.products]) {
    const product = products.find(item => idOf(item) === id);
    if (product && (product.unitType || 'units') !== dealDraft.unitType) dealDraft.products.delete(id);
  }
  if (dealDraft.unitType === 'weight' && Number(dealDraft.quantity) < 0.001) dealDraft.quantity = '1';
  if (dealDraft.unitType === 'units' && Number(dealDraft.quantity) < 2) dealDraft.quantity = '2';
  renderDealEditor();
});

$('dealNew').addEventListener('click', () => openDealEditor(null));
$('dealNext').addEventListener('click', () => {
  if (!dealDraft) return;
  if (!dealDraft.products.size) { reportNotice('dealsNotice', 'יש לבחור לפחות מוצר אחד.', true); return; }
  reportNotice('dealsNotice', '');
  setDealStep(2);
  $('dealEditor').scrollIntoView({ block: 'start' });
});
$('dealBack').addEventListener('click', () => { setDealStep(1); $('dealEditor').scrollIntoView({ block: 'start' }); });
$('dealCancel').addEventListener('click', () => { closeDealEditor(); reportNotice('dealsNotice', ''); });
$('dealRepeat').addEventListener('click', () => {
  if (!dealDraft) return;
  dealDraft.repeat = !dealDraft.repeat;
  $('dealRepeat').setAttribute('aria-checked', String(dealDraft.repeat));
  $('dealRepeat').classList.toggle('is-off', !dealDraft.repeat);
});
$('dealMinScope').addEventListener('click', event => {
  const button = event.target.closest('[data-scope]');
  if (!button || !dealDraft) return;
  dealDraft.minScope = button.dataset.scope;
  for (const node of $('dealMinScope').querySelectorAll('[data-scope]')) node.setAttribute('aria-pressed', String(node === button));
});
for (const [id, key] of [['dealName', 'name'], ['dealQuantity', 'quantity'], ['dealPrice', 'price'], ['dealMin', 'minAmount']]) {
  $(id).addEventListener('input', () => { if (!dealDraft) return; dealDraft[key] = $(id).value; renderDealCalc(); });
}
$('dealSearch').addEventListener('input', () => { if (!dealDraft) return; dealDraft.search = $('dealSearch').value; renderDealProducts(); });
$('dealProducts').addEventListener('change', event => {
  const input = event.target.closest('[data-deal-product]');
  if (!input || !dealDraft) return;
  const id = input.dataset.dealProduct;
  if (input.checked) dealDraft.products.add(id); else dealDraft.products.delete(id);
  renderDealProducts();
});
$('dealCategory').addEventListener('change', () => {
  const select = $('dealCategory');
  if (!dealDraft || !select.value) return;
  const added = products.filter(product => idOf(product.category) === select.value && !dealBlockReason(product, dealDraft.id));
  for (const product of added) dealDraft.products.add(idOf(product));
  reportNotice('dealsNotice', added.length ? `${added.length} מוצרים מהקטגוריה נוספו למבצע.` : 'לכל המוצרים בקטגוריה יש כבר מבצע אחר.');
  select.value = '';
  renderDealProducts();
});

$('dealSave').addEventListener('click', async () => {
  if (!dealDraft || dealBusy || shabbatClosed) return;
  if (!dealDraft.products.size) { reportNotice('dealsNotice', 'יש לבחור לפחות מוצר אחד.', true); return; }
  const body = {
    name: dealDraft.name.trim(), unitType: dealDraft.unitType, quantity: dealDraft.quantity, price: dealDraft.price, repeat: dealDraft.repeat,
    minAmount: dealDraft.minAmount === '' ? null : dealDraft.minAmount, minScope: dealDraft.minScope,
    products: [...dealDraft.products]
  };
  const version = accountVersion;
  const editing = dealDraft.id;
  dealBusy = true; syncWriteState(); $('dealSave').textContent = 'שומר…';
  try {
    const data = await api('/admin/deals' + (editing ? '/' + encodeURIComponent(editing) : ''), { method: editing ? 'PUT' : 'POST', body });
    if (version !== accountVersion) return;
    closeDealEditor();
    reportNotice('dealsNotice', data.message || 'המבצע נשמר.');
    await loadDeals();
  } catch (error) {
    if (version === accountVersion) reportNotice('dealsNotice', error.message, true);
  } finally {
    if (version === accountVersion) {
      dealBusy = false;
      $('dealSave').textContent = dealDraft && dealDraft.id ? 'שמירת השינויים' : 'שמירת המבצע';
      syncWriteState();
    }
  }
});

$('productDealsList').addEventListener('click', async event => {
  const button = event.target.closest('button');
  const id = button?.closest('[data-product-deal]')?.dataset.productDeal;
  const product = products.find(item => idOf(item) === id);
  if (!product || productBusy) return;
  if (button.hasAttribute('data-product-deal-edit')) { selectPane('inventory'); openEdit(product); return; }
  if (!button.hasAttribute('data-product-deal-cancel')) return;
  if (shabbatClosed) return;
  const offer = productBundle(product);
  if (!offer || !window.confirm(`לבטל את המבצע של "${product.name}" (${bundleLabel(offer)})? המוצר, המחיר והמלאי לא ישתנו.`)) return;
  const version = accountVersion;
  productBusy = true; syncWriteState();
  try {
    const data = await api('/admin/products/' + encodeURIComponent(idOf(product)), { method: 'PUT', body: { ...payloadFor(product), bundlePromotion: null } });
    if (version !== accountVersion) return;
    if (data.product) replaceProduct(data.product);
    reportNotice('dealsNotice', `המבצע של "${product.name}" בוטל. המוצר והמחיר נשארו ללא שינוי.`);
  } catch (error) { if (version === accountVersion) reportNotice('dealsNotice', error.message, true); }
  finally { if (version === accountVersion) { productBusy = false; syncWriteState(); } }
});

$('dealsList').addEventListener('click', async event => {
  const button = event.target.closest('button');
  const card = button?.closest('[data-deal]');
  const deal = deals.find(item => item.id === card?.dataset.deal);
  if (!deal || dealBusy) return;
  if (button.hasAttribute('data-deal-edit')) { openDealEditor(deal); return; }
  if (shabbatClosed) return;
  const version = accountVersion;
  const body = deal => ({
    name: deal.name || '', unitType: deal.unitType === 'weight' ? 'weight' : 'units', quantity: deal.quantity, price: deal.price, repeat: deal.repeat !== false,
    minAmount: deal.minAmount ?? null, minScope: deal.minScope || 'include',
    products: (deal.products || []).map(dealProductId), active: deal.active !== false
  });
  if (button.hasAttribute('data-deal-remove') && !window.confirm(`להסיר את המבצע "${deal.name || dealLabelText(deal)}"? הוא יוסר מהאתר וההזמנות הקודמות לא ישתנו.`)) return;
  dealBusy = true; syncWriteState();
  try {
    if (button.hasAttribute('data-deal-remove')) {
      await api('/admin/deals/' + encodeURIComponent(deal.id), { method: 'DELETE' });
      reportNotice('dealsNotice', 'המבצע הוסר מהאתר.');
    } else if (button.hasAttribute('data-deal-toggle')) {
      const next = { ...body(deal), active: deal.active === false };
      await api('/admin/deals/' + encodeURIComponent(deal.id), { method: 'PUT', body: next });
      reportNotice('dealsNotice', next.active ? 'המבצע הופעל.' : 'המבצע הושהה.');
    }
    await loadDeals();
  } catch (error) { if (version === accountVersion) reportNotice('dealsNotice', error.message, true); }
  finally { if (version === accountVersion) { dealBusy = false; syncWriteState(); } }
});
