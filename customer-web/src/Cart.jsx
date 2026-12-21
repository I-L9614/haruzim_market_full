import { priceLine, priceCart, offerLabel } from '../../shared/bundle-pricing.mjs';
import { AlertCircle, Trash2 } from 'lucide-react';
import { useState } from 'react';

export default function Cart({ panelRef, cart, stockIssue, priceReview, onChangeQuantity, onRemove, onCheckout, isSubmitting, isShabbatBlocked }) {
  const [quantityDrafts, setQuantityDrafts] = useState({});
  const cartTotal = priceCart(cart) / 100;

  const commitQuantity = (productId) => {
    if (quantityDrafts[productId] !== undefined) onChangeQuantity(productId, quantityDrafts[productId]);
    setQuantityDrafts((previous) => {
      const next = { ...previous };
      delete next[productId];
      return next;
    });
  };

  return (
    <aside className="sidebar-panel" id="cart-panel" ref={panelRef}>
      <div className="panel-header">
        <h2>העגלה</h2>
        <span>{cartTotal.toFixed(2)}₪</span>
      </div>

      <div className="cart-list">
        {cart.length ? (
          cart.map((item) => {
            const pricing = priceLine(item, item.quantity);
            const offer = offerLabel(item);
            return (
              <div key={item.productId} className="cart-item">
                <div>
                  <strong>{item.name}</strong>
                  <small>{pricing.unitPrice.toFixed(2)}₪ {item.unitType === 'weight' ? '/ ק״ג' : '/ יח׳'}</small>
                  {offer && <small className={pricing.bundles ? 'cart-offer applied' : 'cart-offer'}>{pricing.bundles ? 'המבצע הוחל: ' : 'מבצע: '}{offer}{pricing.bundles > 1 ? ` × ${pricing.bundles}` : ''}</small>}
                  <strong className="cart-line-total">{pricing.total.toFixed(2)}₪</strong>
                </div>
                <div className="qty-box">
                  <input
                    className="cart-quantity-input"
                    type="number"
                    min={item.unitType === 'weight' ? '0.001' : '1'}
                    step={item.unitType === 'weight' ? '0.001' : '1'}
                    max="1000"
                    value={quantityDrafts[item.productId] ?? String(item.quantity)}
                    aria-label={`${item.unitType === 'weight' ? 'משקל בקילוגרמים' : 'כמות ביחידות'} עבור ${item.name}`}
                    disabled={isShabbatBlocked || isSubmitting}
                    onChange={(event) => setQuantityDrafts((previous) => ({ ...previous, [item.productId]: event.target.value }))}
                    onBlur={() => commitQuantity(item.productId)}
                    onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                  />
                  <span>{item.unitType === 'weight' ? 'ק״ג' : 'יח׳'}</span>
                </div>
                <button type="button" className="remove-btn" disabled={isSubmitting} onClick={() => onRemove(item.productId)} aria-label={`הסרת ${item.name} מהעגלה`}>
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })
        ) : (
          <p className="empty-state">העגלה ריקה</p>
        )}
      </div>

      {priceReview && <p className="alert-box" role="status">{priceReview}</p>}
      {stockIssue && (
        <div className="alert-box danger">
          <AlertCircle size={16} />
          <div>
            <strong>{stockIssue.message}</strong>
            {stockIssue.missingItems?.length > 0 && (
              <ul>
                {stockIssue.missingItems.map((item) => (
                  <li key={item.productId}>
                    {item.productId} • זמינות: {item.available}
                    {item.alternatives?.length ? ` • חלופות: ${item.alternatives.map((alt) => alt.name).join(', ')}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="checkout-box">
        <div className="checkout-row"><span>סה"כ</span><strong>{cartTotal.toFixed(2)}₪</strong></div>
        <button className="primary-btn full" type="button" onClick={onCheckout} disabled={!cart.length || isSubmitting || isShabbatBlocked}>{isShabbatBlocked ? 'הזמנות סגורות בשבת' : isSubmitting ? 'שולחים הזמנה…' : 'שליחת הזמנה לחנות'}</button>
      </div>
    </aside>
  );
}
