import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CircleAlert, LockKeyhole, Mail, Phone, UserRound, X } from 'lucide-react';
import { apiFetch, apiErrorMessage, parseJson } from './apiError';
import useDialogA11y from './useDialogA11y';

const API_BASE = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:3000/api' : '');
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';

export default function CustomerAuthModal({ onClose, onAuthenticated, backgroundRef }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', phone: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const googleButton = useRef(null);
  const dialogRef = useRef(null);
  useDialogA11y({ onClose, containerRef: dialogRef, initialFocusRef: dialogRef, backgroundRef });

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID || !googleButton.current) return undefined;
    let isMounted = true;
    let lastWidth = 0;
    let script = document.querySelector('script[data-google-identity]');
    // The Google button is an iframe with a fixed pixel width, and Google draws
    // it 20px wider than the width it is given. So it has to be told the space
    // the screen actually leaves it: a hard-coded 300px button made the whole
    // dialog 362px wide on a 360px phone, which pushed it off the screen and
    // let it be dragged sideways (Itamar, 2026-12-29).
    const GOOGLE_BUTTON_EXTRA = 20;
    const buttonWidth = () => {
      const available = Math.floor(googleButton.current?.clientWidth || 300);
      return Math.max(200, Math.min(300, available - GOOGLE_BUTTON_EXTRA));
    };
    const renderButton = () => {
      if (!isMounted || !googleButton.current || !window.google?.accounts?.id) return;
      const width = buttonWidth();
      lastWidth = width;
      googleButton.current.replaceChildren();
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: async ({ credential }) => {
          setBusy(true);
          setError('');
          try {
            const response = await apiFetch(`${API_BASE}/auth/customer/google`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ credential })
            });
            const data = await parseJson(response);
            if (!response.ok) throw new Error(apiErrorMessage(response, data, 'לא ניתן להתחבר באמצעות Google.'));
            onAuthenticated(data);
          } catch (authError) {
            setError(authError.message || 'התחברות Google נכשלה.');
          } finally {
            setBusy(false);
          }
        }
      });
      window.google.accounts.id.renderButton(googleButton.current, { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', width, locale: 'he' });
    };
    const resizeObserver = typeof ResizeObserver === 'undefined' || !googleButton.current
      ? null
      : new ResizeObserver(() => {
        if (!isMounted || !googleButton.current) return;
        if (Math.abs(buttonWidth() - lastWidth) >= 2) renderButton();
      });
    resizeObserver?.observe(googleButton.current);

    if (window.google?.accounts?.id) {
      renderButton();
    } else {
      if (!script) {
        script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        script.dataset.googleIdentity = 'true';
        document.head.appendChild(script);
      }
      script.addEventListener('load', renderButton);
    }
    return () => {
      isMounted = false;
      resizeObserver?.disconnect();
      script?.removeEventListener('load', renderButton);
    };
  }, [onAuthenticated]);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!API_BASE) {
      setError('כתובת שרת החנות לא הוגדרה. נסו שוב מאוחר יותר.');
      return;
    }
    setBusy(true);
    try {
      const path = mode === 'register' ? 'register' : 'login';
      const response = await apiFetch(`${API_BASE}/auth/customer/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      const data = await parseJson(response);
      if (!response.ok) throw new Error(apiErrorMessage(response, data, 'לא ניתן להתחבר כרגע.'));
      onAuthenticated(data);
    } catch (authError) {
      setError(authError.message || 'לא ניתן להתחבר כרגע.');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="auth-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section
        className="auth-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        aria-describedby="auth-subtitle"
        dir="rtl"
        tabIndex={-1}
        ref={dialogRef}
      >
        <button className="auth-close" type="button" aria-label="סגירה" onClick={onClose}><X size={19} aria-hidden="true" /></button>
        <div className="auth-icon"><UserRound size={22} aria-hidden="true" /></div>
        <p className="eyebrow">החשבון שלי</p>
        <h2 id="auth-title">{mode === 'login' ? 'כיף שחזרת' : 'יצירת חשבון חדש'}</h2>
        <p className="auth-subtitle" id="auth-subtitle">אפשר להמשיך כאורח, או להתחבר כדי לשמור את ההזמנות ולבצע הזמנה חוזרת.</p>

        <div className="auth-tabs" role="group" aria-label="בחירת התחברות או הרשמה">
          <button type="button" className={mode === 'login' ? 'active' : ''} aria-pressed={mode === 'login'} onClick={() => { setMode('login'); setError(''); }}>התחברות</button>
          <button type="button" className={mode === 'register' ? 'active' : ''} aria-pressed={mode === 'register'} onClick={() => { setMode('register'); setError(''); }}>הרשמה</button>
        </div>

        <form className="auth-form" onSubmit={submit}>
          {mode === 'register' && <label><span><UserRound size={15} aria-hidden="true" /> שם מלא</span><input required minLength="2" maxLength="120" autoComplete="name" value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))} /></label>}
          {mode === 'register' && <label><span><Phone size={15} aria-hidden="true" /> טלפון</span><input required type="tel" autoComplete="tel" inputMode="tel" value={form.phone} onChange={(event) => setForm((prev) => ({ ...prev, phone: event.target.value }))} placeholder="050-0000000" /></label>}
          <label><span><Mail size={15} aria-hidden="true" /> אימייל</span><input required type="email" autoComplete="email" value={form.email} onChange={(event) => setForm((prev) => ({ ...prev, email: event.target.value }))} /></label>
          <label><span><LockKeyhole size={15} aria-hidden="true" /> סיסמה</span><input required type="password" minLength={mode === 'register' ? 12 : 1} maxLength="128" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={form.password} onChange={(event) => setForm((prev) => ({ ...prev, password: event.target.value }))} />{mode === 'register' && <small>לפחות 12 תווים</small>}</label>
          {error && <p className="auth-error" role="alert"><CircleAlert size={16} aria-hidden="true" /> <span>{error}</span></p>}
          <button className="primary-btn full" type="submit" disabled={busy}>{busy ? 'מתחברים…' : mode === 'login' ? 'התחברות עם אימייל' : 'יצירת חשבון'}</button>
        </form>

        {GOOGLE_CLIENT_ID && <div className="auth-divider"><span>או</span></div>}
        {GOOGLE_CLIENT_ID && <div className="google-auth-button" ref={googleButton} />}
        <button className="guest-continue" type="button" onClick={onClose}>המשך כאורח ללא חשבון</button>
      </section>
    </div>,
    document.body
  );
}
