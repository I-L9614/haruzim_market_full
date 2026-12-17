const API = 'https://haruzim-api.haruzim-probe.workers.dev/api/auth/admin/';
const COOKIE = '__Secure-haruzim_manager';
const COOKIE_PATH = '/manager/session/';
const KEY = /^[a-f0-9]{64}$/;
const paths = { login: 'login', refresh: 'mobile-refresh', logout: 'mobile-logout' };
const json = (data, status, cookie) => Response.json(data, {
  status,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(cookie ? { 'Set-Cookie': cookie } : {}) }
});
const setCookie = (key, age) => `${COOKIE}=${key}; Path=${COOKIE_PATH}; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;

export async function handleSession(request, action, send = fetch) {
  if (!Object.hasOwn(paths, action)) return json({}, 404);
  if (request.method !== 'POST') return json({}, 405);
  // Cookies are first party only; prevent cross-site form posts and login CSRF.
  if (request.headers.get('Origin') !== new URL(request.url).origin
      || !/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) return json({}, 403);
  const key = request.headers.get('Cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || '';
  const session = KEY.test(key) ? key : '';
  let body;
  if (action === 'login') {
    const input = await request.json().catch(() => null);
    if (!input || typeof input.email !== 'string' || typeof input.password !== 'string' || input.email.length > 320 || input.password.length > 256) return json({ message: 'פרטי ההתחברות אינם תקינים.' }, 400);
    body = { email: input.email, password: input.password, mode: 'manager-mobile', previousSession: session };
  } else {
    if (!session) return action === 'logout' ? json({ success: true }, 200, setCookie('', 0)) : json({ error: 'AUTH_REQUIRED' }, 401);
    body = { session };
  }
  try {
    const response = await send(`${API}${paths[action]}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'manual' });
    const { sessionKey, sessionSeconds, ...data } = await response.json();
    if (!response.ok) return json(data, response.status);
    if (action === 'login') {
      if (!KEY.test(sessionKey || '') || sessionSeconds !== 2592000) return json({ message: 'העדכון בשרת טרם הושלם.' }, 502);
      return json(data, 200, setCookie(sessionKey, sessionSeconds));
    }
    return json(data, 200, action === 'logout' ? setCookie('', 0) : undefined);
  } catch {
    return json({ message: 'אין חיבור לשרת. בדקו את האינטרנט ונסו שוב.' }, 503);
  }
}
export const onRequest = ({ request, params }) => handleSession(request, params.action);
