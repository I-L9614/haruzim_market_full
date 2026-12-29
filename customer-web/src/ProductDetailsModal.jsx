import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { offerLabel, validOrderQuantity } from '../../shared/bundle-pricing.mjs';
import useDialogA11y from './useDialogA11y';

export default function ProductDetailsModal({
  product,
  quantity,
  onQuantityChange,
  onClose,
  onAdd,
  isShabbatBlocked,
  dealLabel = '',
  backgroundRef
}) {
  const dialogRef = useRef(null);
  const isWeightProduct = product.unitType === 'weight';
  useDialogA11y({ onClose, containerRef: dialogRef, initialFocusRef: dialogRef, backgroundRef });

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-dialog-title"
        aria-describedby={product.description ? 'product-dialog-desc' : undefined}
        tabIndex={-1}
        ref={dialogRef}
      >
        <div className={product.imageUrl ? 'modal-media' : 'modal-media no-image'}>
          <span className="modal-media-initials" aria-hidden="true">{product.name?.slice(0, 2) || 'מ'}</span>
          {product.imageUrl && (
            <img
              src={product.imageUrl}
              alt=""
              onError={(event) => {
                event.currentTarget.style.display = 'none';
                event.currentTarget.parentElement.classList.add('no-image');
              }}
            />
          )}
          {product.promotion?.price != null && <span className="promo img-promo">מבצע</span>}
        </div>
        <button type="button" className="modal-close" aria-label="סגירת פרטי המוצר" onClick={onClose}><X size={19} aria-hidden="true" /></button>
        <h3 id="product-dialog-title">{product.name}</h3>
        {product.description && <p id="product-dialog-desc">{product.description}</p>}
        <div className="modal-meta">
          <span>{Number(product.promotion?.price ?? product.price).toFixed(2)}₪ {isWeightProduct ? 'לק״ג' : 'ליחידה'}</span>
          <span>{product.active === false ? 'חסר במלאי' : 'זמין להזמנה'}</span>
        </div>
        {offerLabel(product) && <p><span className="promo bundle-offer">{offerLabel(product)}</span></p>}
        {dealLabel && <p><span className="promo deal-offer">{dealLabel}</span></p>}
        <label className="catalog-quantity-control">
          <span>{isWeightProduct ? 'כמות בק״ג' : 'כמות ביחידות'}</span>
          <input
            type="number"
            min={isWeightProduct ? '0.001' : '1'}
            step={isWeightProduct ? '0.001' : '1'}
            value={quantity}
            max="1000"
            onChange={(event) => onQuantityChange(event.target.value)}
          />
        </label>
        <button
          className="primary-btn full"
          type="button"
          disabled={isShabbatBlocked || product.active === false || !validOrderQuantity(quantity, product.unitType)}
          onClick={() => { onAdd(product, quantity); onClose(); }}
        >
          הוסף לעגלה
        </button>
      </div>
    </div>,
    document.body
  );
}
