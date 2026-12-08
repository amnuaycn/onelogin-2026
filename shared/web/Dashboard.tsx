'use client';

import Link from 'next/link';
import {useCallback, useEffect, useRef, useState} from 'react';

type Device = {id: string; label: string; methods: string[]; primary: boolean; primarySource: string};
type Transaction = {transactionId: string; actionId: string; method: string; status: string; expiresAt: string; nextPollAfterMs: number; numberChallenge?: string};
type TokenView = {format: 'JWT' | 'opaque' | 'none'; masked: string; claims: [string, string][]};
type TokenSummary = {protocol: 'OIDC' | 'SAML'; tokens: {label: string; view: TokenView}[]};
type Session = {tokens?: TokenSummary; authenticated: boolean; protocol?: string; profile?: {displayName: string}; customAttributes?: Record<string, string>; csrfToken?: string; mapped?: boolean; expiresAt?: string};
type Capability = {oidcConfigured: boolean; samlConfigured: boolean; apiConfigured: boolean; mobileApiConfigured: boolean; otpDigits: number; primarySource: string};
const explanations: Record<string, string> = {
  OIDC_NOT_CONFIGURED: 'กรุณาตั้งค่า OIDC Client Secret ที่ Backend',
  USER_NOT_MAPPED: 'ต้องผูก subject จาก IdP กับบัญชี API ที่ Backend ก่อน',
  MFA_API_NOT_CONFIGURED: 'ยังไม่ได้เปิด REST MFA หลังตรวจ tenant capability',
  MFA_PRIMARY_FACTOR_REQUIRED: 'กรุณาเลือกหรือตั้งอุปกรณ์หลักที่รองรับวิธีนี้',
  PRIMARY_CHANGE_REQUIRES_PROVIDER_ADMIN: 'ตั้ง Primary ที่ OneLogin แล้วกดโหลดอุปกรณ์อีกครั้ง',
  NUMBER_MATCHING_HOSTED_REQUIRED: 'OneLogin Number Matching ใช้ Hosted Login จนกว่า tenant จะยืนยัน API challenge',
  SAML_NOT_CONFIGURED: 'ตั้งค่า SAML และ HTTPS สำหรับ callback ก่อน',
  MFA_INVALID_OTP: 'รหัสไม่ถูกต้อง กรุณาตรวจรหัสปัจจุบัน',
  MFA_EXPIRED: 'รายการหมดอายุ กรุณาเริ่มรายการใหม่',
  MFA_TOO_MANY_ATTEMPTS: 'ลองเกินจำนวนที่กำหนด กรุณาเริ่มรายการใหม่',
  MFA_TOO_MANY_REQUESTS: 'ส่ง Push ครบจำนวนที่กำหนดในช่วงเวลานี้แล้ว (ป้องกัน push fatigue) กรุณารอสักครู่แล้วลองใหม่ หรือใช้ TOTP',
  MFA_MANAGEMENT_TOKEN_INVALID: 'Management API token ของ Backend หมดอายุ — ผู้ดูแลรัน backend/fetch-management-token.sh แล้ว ./poc.sh restart backend',
  MFA_RATE_LIMITED: 'OneLogin จำกัดอัตราการเรียก API ชั่วคราว กรุณารอสักครู่แล้วลองใหม่',
  SESSION_REQUIRED: 'Session หมดอายุหรือสิ้นสุดแล้ว กรุณาเข้าสู่ระบบใหม่',
  OIDC_INVALID_LOGOUT: 'ออกจากระบบในแอปแล้ว แต่ยืนยันผลการ logout จาก IdP ไม่ได้ (state ไม่ตรงหรือหมดเวลา)',
  OIDC_ACCESS_DENIED: 'IdP ปฏิเสธการเข้าสู่ระบบ ตรวจว่า user ได้รับสิทธิ์ใช้แอปนี้',
};
// JSON shown in the per-action viewer. OTPs, CSRF tokens and the id_token_hint in logout URLs are masked so the
// viewer never displays a secret; token summaries from the Backend are already masked.
type Exchange = {at: string; method: string; path: string; headers: Record<string, string>; request?: unknown; status: number; response: unknown};
function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, /^(otp|csrfToken|x-csrf-token)$/i.test(k) ? '••••••' : sanitize(v)]));
  if (typeof value === 'string' && /id_token_hint=/.test(value)) return value.replace(/(id_token_hint=)[^&]+/, '$1<masked>');
  return value;
}
// Error from the Shared Backend: stable code plus the upstream wait time when the provider rate-limits.
class BackendError extends Error { constructor(code: string, public retryAfterSeconds?: number) { super(code); } }
const sessionEnded = (error: unknown) => error instanceof Error && ['SESSION_REQUIRED', 'SESSION_EXPIRED'].includes(error.message);
const describe = (error: unknown) => {
  const code = error instanceof Error ? error.message : 'SERVICE_UNAVAILABLE';
  const text = explanations[code] || `ดำเนินการไม่สำเร็จ (${code === 'Failed to fetch' ? 'NETWORK_UNAVAILABLE' : code.replace(/[^A-Z_]/g, '').slice(0, 60) || 'SERVICE_UNAVAILABLE'})`;
  const wait = error instanceof BackendError && error.retryAfterSeconds ? ` (รอประมาณ ${Math.ceil(error.retryAfterSeconds / 60)} นาที)` : '';
  return text + wait;
};
export default function Dashboard({provider}: {provider: 'Okta' | 'OneLogin'}) {
  const [session, setSession] = useState<Session>({authenticated: false});
  const [capability, setCapability] = useState<Capability | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [transaction, setTransaction] = useState<Transaction | null>(null);
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNoticeText] = useState('');
  const [tone, setTone] = useState<'info' | 'success' | 'error'>('info');
  const setNotice = useCallback((text: string, nextTone: 'info' | 'success' | 'error' = 'info') => { setNoticeText(text); setTone(nextTone); }, []);
  const lock = useRef(false);
  const [exchanges, setExchanges] = useState<Record<string, Exchange[]>>({});
  const api = useCallback(async <T,>(path: string, data?: unknown, group?: string): Promise<T> => {
    const method = data === undefined ? 'GET' : 'POST';
    const headers: Record<string, string> = {'Content-Type': 'application/json', ...(session.csrfToken ? {'X-CSRF-Token': session.csrfToken} : {})};
    const response = await fetch(path, {method, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(15_000), headers, ...(data === undefined ? {} : {body: JSON.stringify(data)})});
    const value = await response.json();
    if (group) {
      const entry: Exchange = {at: new Date().toLocaleTimeString('th-TH'), method, path, headers: sanitize(method === 'POST' ? headers : {}) as Record<string, string>, ...(data === undefined ? {} : {request: sanitize(data)}), status: response.status, response: sanitize(value)};
      setExchanges(all => ({...all, [group]: [entry, ...(all[group] || [])].slice(0, 8)}));
    }
    if (!response.ok) throw new BackendError(value.error?.code || 'SERVICE_UNAVAILABLE', typeof value.error?.retryAfterSeconds === 'number' ? value.error.retryAfterSeconds : undefined);
    return value as T;
  }, [session.csrfToken]);
  const report = useCallback((error: unknown) => setNotice(describe(error), 'error'), [setNotice]);
  const [cardError, setCardError] = useState<{method: string; text: string} | null>(null);
  // The backend session can end while this page is open (expiry, logout elsewhere, backend restart):
  // drop all signed-in state so the landing page with the sign-in buttons is shown again.
  const endSession = useCallback(() => {
    setSession({authenticated: false}); setDevices([]); setTransaction(null); setCardError(null); setOtp('');
    setNotice(explanations.SESSION_REQUIRED!, 'error');
    window.scrollTo({top: 0, behavior: 'smooth'});
  }, [setNotice]);
  useEffect(() => {
    let active = true;
    Promise.all([fetch('/api/session', {cache: 'no-store'}).then(r => r.json()), fetch('/api/capabilities', {cache: 'no-store'}).then(r => r.json())]).then(([s, c]) => {
      if (!active) return;
      setSession(s); setCapability(c);
      const params = new URLSearchParams(location.search), error = params.get('error'), loggedOut = params.get('logout');
      if (loggedOut === 'success') setNotice(`ออกจากระบบเรียบร้อย ทั้งในแอปและที่ ${provider}`, 'success');
      else if (loggedOut === 'local-saml') setNotice('ออกจากระบบในแอปแล้ว — SAML ไม่ได้ทำ Single Logout ที่ IdP');
      else if (error) setNotice(explanations[error] || 'การยืนยันตัวตนไม่สำเร็จ กรุณาลองใหม่', 'error');
      else if (s.authenticated) setNotice('เข้าสู่ระบบสำเร็จ — ตรวจ method และหลักฐานจาก tenant ก่อนลงผลทดสอบ', 'success');
      else setNotice('');
      history.replaceState({}, '', '/');
    }).catch(report);
    const offline = () => setNotice('ออฟไลน์ — เชื่อมต่อเครือข่ายแล้วลองใหม่', 'error');
    window.addEventListener('offline', offline);
    return () => { active = false; window.removeEventListener('offline', offline); };
  }, [report, setNotice, provider]);
  useEffect(() => {
    if (!transaction || transaction.status !== 'WAITING_FOR_MFA' || transaction.method === 'TOTP') return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const next = await api<Transaction>(`/api/mfa/transactions/${transaction.transactionId}`, undefined, transaction.method);
        if (!stopped) { setTransaction(next); if (next.status === 'WAITING_FOR_MFA') timer = setTimeout(tick, next.nextPollAfterMs || 2500); }
      } catch (error) { if (!stopped) { if (sessionEnded(error)) { endSession(); return; } report(error); timer = setTimeout(tick, 5000); } }
    };
    timer = setTimeout(tick, 2500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [transaction?.transactionId, transaction?.status, transaction?.method, api, report]); // eslint-disable-line react-hooks/exhaustive-deps
  // Errors from an MFA card are shown inside that card; everything else uses the page notice.
  useEffect(() => {
    if (!session.authenticated) return;
    const check = () => { void fetch('/api/session', {cache: 'no-store'}).then(r => r.json()).then((s: Session) => { if (!s.authenticated) endSession(); }).catch(() => {}); };
    const visible = () => { if (document.visibilityState === 'visible') check(); };
    const remaining = session.expiresAt ? new Date(session.expiresAt).getTime() - Date.now() : NaN;
    const timer = Number.isFinite(remaining) ? setTimeout(check, Math.max(0, Math.min(remaining + 1000, 2_147_000_000))) : undefined;
    document.addEventListener('visibilitychange', visible); window.addEventListener('focus', check);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', visible); window.removeEventListener('focus', check); };
  }, [session.authenticated, session.expiresAt, endSession]);
  async function perform(action: () => Promise<void>, method?: string) {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    if (method) setCardError(null);
    try { await action(); } catch (error) { if (sessionEnded(error)) endSession(); else if (method) setCardError({method, text: describe(error)}); else report(error); } finally { lock.current = false; setBusy(false); }
  }
  const logout = () => perform(async () => { const value = await api<{redirectUrl: string}>('/auth/logout', {}, 'session'); location.assign(value.redirectUrl); });
  const displayName = session.profile?.displayName || 'ผู้ใช้';
  const sessionEnds = session.expiresAt ? new Date(session.expiresAt).toLocaleTimeString('th-TH', {hour: '2-digit', minute: '2-digit'}) : '—';
  const checks: [boolean, string][] = [
    [true, `ยืนยันตัวตนกับ ${provider} สำเร็จ (${session.protocol || 'OIDC'})`],
    [true, 'Token เก็บที่ Backend เท่านั้น ไม่แสดงในหน้านี้'],
    [!!session.mapped, session.mapped ? 'ผูกบัญชีกับ MFA API แล้ว' : 'ยังไม่ผูกบัญชีกับ MFA API (USER_BINDINGS_JSON)'],
    [!!capability?.apiConfigured, capability?.apiConfigured ? 'Shared MFA API พร้อมใช้งาน' : 'Shared MFA API ยังไม่เปิด (รอ tenant spike)'],
  ];
  async function loadDevices() { const result = await api<{devices: Device[]}>('/api/devices', undefined, 'devices'); setDevices(result.devices); setNotice('รายการจาก API จริง — ต้องตรวจว่าเป็นสองเครื่องและใช้งานได้ตาม TOR'); }
  async function start(method: string) {
    setOtp('');
    const action = await api<{actionId: string}>('/api/actions/demo/prepare', {}, method);
    const next = await api<Transaction>('/api/mfa/transactions', {actionId: action.actionId, method}, method);
    // The backend picked the provider's current Primary; refresh the list so the card names the same device.
    if (method === 'TOTP') setDevices((await api<{devices: Device[]}>('/api/devices', undefined, method)).devices);
    setTransaction(next); setNotice(method === 'TOTP' ? 'กรอกรหัสปัจจุบันของอุปกรณ์หลัก' : 'ส่งคำขอแล้วหนึ่งครั้ง กรุณาตรวจ Authenticator');
  }
  const jsonLog = (group: string, label = 'ดู JSON request / response') => <details className="json-log"><summary>{'{ }'} {label} <span>{(exchanges[group] || []).length}</span></summary>{(exchanges[group] || []).length ? (exchanges[group] || []).map((e, i) => <div key={`${e.at}-${i}`} className="exchange"><p><b>{e.method}</b> <code>{e.path}</code> <span className={`code s${String(e.status)[0]}`}>{e.status}</span> <small>{e.at}</small></p>{Object.keys(e.headers).length > 0 && <><h4>Request headers</h4><pre>{JSON.stringify(e.headers, null, 2)}</pre></>}{e.request !== undefined && <><h4>Request body</h4><pre>{JSON.stringify(e.request, null, 2)}</pre></>}<h4>Response</h4><pre>{JSON.stringify(e.response, null, 2)}</pre></div>) : <p className="muted">ยังไม่มีการเรียก กดปุ่มคำสั่งก่อน</p>}</details>;
  // Each action links to the guide section with its source; a new tab keeps the pending transaction on this page.
  const codeLink = (anchor: string) => provider === 'OneLogin' ? <a className="code-link" href={`/guide#${anchor}`} target="_blank" rel="noopener" title="ดูโค้ดของปุ่มนี้ในคู่มือนักพัฒนา">{'</>'} โค้ด</a> : null;
  // Status of the current transaction, shown inside the card of the method that started it.
  const transactionPanel = (transaction: Transaction) => <div className={`transaction ${transaction.status.toLowerCase()}`} role="status"><h3>{transaction.status}</h3><p>หมดอายุ {new Date(transaction.expiresAt).toLocaleTimeString('th-TH')}</p>{transaction.numberChallenge && <div className="challenge">{transaction.numberChallenge}<small>เลือกเลขนี้บน Authenticator</small></div>}{transaction.method === 'TOTP' && transaction.status === 'WAITING_FOR_MFA' && <form onSubmit={e => { e.preventDefault(); const code = otp; setOtp(''); void perform(async () => setTransaction(await api(`/api/mfa/transactions/${transaction.transactionId}/verify`, {otp: code}, transaction.method)), transaction.method); }}><label htmlFor="otp">รหัสจาก {devices.find(d => d.primary)?.label || 'อุปกรณ์หลัก'} (Primary) · {capability?.otpDigits || 6} หลัก</label><input id="otp" value={otp} autoComplete="one-time-code" inputMode="numeric" type="password" maxLength={capability?.otpDigits || 6} onChange={e => setOtp(e.target.value.replace(/\D/g, ''))}/><button disabled={busy}>ตรวจรหัส</button>{codeLink('totp')}</form>}{transaction.status === 'WAITING_FOR_MFA' && <button disabled={busy} onClick={() => perform(async () => { setOtp(''); setTransaction(await api(`/api/mfa/transactions/${transaction.transactionId}/cancel`, {}, transaction.method)); }, transaction.method)}>ยกเลิกรายการ</button>}{transaction.status === 'WAITING_FOR_MFA' && transaction.method !== 'TOTP' && codeLink('push')}{transaction.status === 'APPROVED' && <button className="orange" disabled={busy} onClick={() => perform(async () => { await api(`/api/actions/${transaction.actionId}/commit`, {transactionId: transaction.transactionId}, transaction.method); setNotice('Backend commit รายการสาธิตแล้ว', 'success'); setTransaction(null); }, transaction.method)}>ยืนยันทำรายการ</button>}{transaction.status === 'APPROVED' && codeLink('commit')}</div>;
  return <div className="workspace">
    <aside><a className="brand" href="#overview">IDENTITY<span>PROOF OF CONCEPT</span></a><p className="side-label">เมนู</p><a href="#overview">01 ภาพรวม</a><a href="#api">02 Shared MFA API</a><a href="#inspector">03 Session & Attributes</a><Link href="/status">04 Backend status ↗</Link>{provider === 'OneLogin' && <Link href="/guide">05 คู่มือนักพัฒนา ↗</Link>}<div className="side-note">{provider}<br/>Next.js + React Native<br/>Shared Backend<br/><small>Source พร้อมให้ตรวจสอบ</small></div></aside>
    <main><header><span>Identity Lab <b>/ {provider}</b></span>{session.authenticated ? <span className="user-chip"><span className="dot" aria-hidden="true"/>{displayName}</span> : <span className="tag">PROOF OF CONCEPT</span>}</header>
      {(session.authenticated || notice) && <section id={session.authenticated ? 'overview' : undefined} className="intro">{session.authenticated && <><p className="eyebrow">{provider.toUpperCase()} · SINGLE SIGN-ON</p><h1>เข้าสู่ระบบแล้ว</h1></>}{notice && <div role="status" className={`notice ${tone}`}>{notice}</div>}</section>}
      {session.authenticated ? <section className="signed-in" aria-label="สถานะการเข้าสู่ระบบ"><div className="who"><span className="avatar" aria-hidden="true">{displayName.trim().charAt(0).toUpperCase() || '?'}</span><div><p className="eyebrow">SIGNED IN · {(session.protocol || 'OIDC').toUpperCase()}</p><h2>{displayName}</h2><p className="muted">Session หมดอายุเวลา {sessionEnds} น.</p></div></div><ul className="checks">{checks.map(([ok, label]) => <li key={label} className={ok ? 'ok' : 'wait'}><span aria-hidden="true">{ok ? '✓' : '•'}</span>{label}</li>)}</ul><div className="buttons"><a className="button orange" href="#api">ทดสอบ MFA ↓</a><a className="button" href="#inspector">รายละเอียด Session</a><button disabled={busy} onClick={logout}>ออกจากระบบ</button>{codeLink('session')}</div></section> : <section id="overview" className="hero"><div><p className="eyebrow">SINGLE SIGN-ON · {provider.toUpperCase()}</p><h1>เข้าสู่ระบบครั้งเดียว<br/>ใช้งานได้ทั้ง Web และ Mobile</h1><p>ยืนยันตัวตนผ่าน {provider} ด้วย OIDC หรือ SAML พร้อม MFA แบบ Push, Number Matching และ TOTP โดย Backend เป็นผู้ตรวจผลก่อนอนุมัติทุกรายการ</p><div className="chips">{['OIDC + Client Secret', 'SAML 2.0', 'Mobile PKCE', 'MFA ตรวจที่ Backend'].map(c => <span key={c}>{c}</span>)}</div><div className="buttons"><a className="button orange" href="/auth/login">เข้าสู่ระบบด้วย OIDC</a><a className="button outline" href="/saml/login">เข้าสู่ระบบด้วย SAML</a></div>{provider === 'OneLogin' && <p className="fine code-links">ดูโค้ด: <a href="/guide#web-login" target="_blank" rel="noopener">{'</>'} OIDC Login</a> · <a href="/guide#saml" target="_blank" rel="noopener">{'</>'} SAML Login</a></p>}<p className="fine">🔒 Client Secret และ Token เก็บที่ Backend เท่านั้น · Session แบบ HttpOnly cookie</p></div><div className="architecture"><div className="channel">WEB APP <span>Next.js · OIDC / SAML</span></div><div className="channel">MOBILE APP <span>React Native · OIDC + PKCE</span></div><div className="backend">SHARED BACKEND<span>Session · MFA · อนุมัติรายการ</span></div><div className="identity">{provider}<span>Hosted Login · {provider === 'Okta' ? 'Okta Verify' : 'OneLogin Protect'}</span></div></div></section>}
      {session.authenticated && session.tokens && <section className="tokens" aria-label="Token">{session.tokens.tokens.map(({label, view}) => <article key={label}><p className="eyebrow">{session.tokens!.protocol} · {view.format === 'JWT' ? 'JWT' : view.format === 'opaque' ? 'OPAQUE' : 'ASSERTION'}</p><h3>{label}</h3><code className="masked">{view.masked}</code><dl>{view.claims.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl></article>)}<p className="fine">แสดงเฉพาะค่าที่ปิดบังและ claim ที่ Backend อนุญาต token จริงเก็บที่ Backend เท่านั้น</p></section>}
      <section id="api" className="section"><div className="section-head"><div><p className="eyebrow">SHARED MFA / WEB + MOBILE</p><h2>อุปกรณ์หลัก และรายการสาธิต</h2></div><span><button disabled={busy || !session.authenticated} onClick={() => perform(loadDevices)}>โหลดอุปกรณ์ ↻</button>{codeLink('devices')}</span></div><p className="muted">{provider === 'Okta' ? 'Primary เป็น preference ของแอป ใช้ factor ID เจาะจง ไม่ใช่ค่า Primary จาก Okta; TOTP อาจเป็นคนละ factor กับ Push ต้องตรวจว่าอยู่เครื่องเดียวกัน' : 'Primary อ่านจาก default ของ OneLogin เปลี่ยนที่ผู้ให้บริการแล้วโหลดใหม่'}</p>
        <div className="devices">{devices.length ? devices.map((d, i) => <article key={d.id}><b>อุปกรณ์ {i + 1} · {d.label}</b><p>{d.methods.join(' / ')}</p><span className="tag">{d.primary ? 'PRIMARY' : 'SECONDARY'} · {d.primarySource}</span>{d.primarySource === 'APPLICATION' && !d.primary && <button disabled={busy} onClick={() => perform(async () => { await api('/api/devices/primary', {deviceId: d.id}, 'devices'); await loadDevices(); })}>เลือกเป็น Primary</button>}</article>) : <div className="empty">เข้าสู่ระบบและโหลดรายการอุปกรณ์ที่ลงทะเบียนจาก provider<br/><small>ไม่สร้างอุปกรณ์หรือผล MFA จำลองในหน้าใช้งานจริง</small></div>}</div>
        {/* OneLogin's MFA API has no documented number challenge, so Number Matching is demonstrated only through Hosted Login. */}
        {jsonLog('devices', 'ดู JSON ของการโหลดอุปกรณ์')}<div className="methods">{[['PUSH', '01', 'Push Accept / Deny', 'ส่ง Push ครั้งเดียว แล้ว Backend poll ผล'], ['TOTP', '02', 'Time-based OTP', 'ตรวจรหัสของอุปกรณ์หลักผ่าน REST API'], ...(provider === 'Okta' ? [['NUMBER_MATCHING', '03', 'Number Matching', 'ใช้ challenge ที่ API ของ provider ส่งกลับเท่านั้น']] : [])].map(([method, n, title, detail]) => <article key={method}><span className="number">{n}</span><h3>{title}</h3><p>{detail}</p><button disabled={busy || !session.authenticated || transaction?.status === 'WAITING_FOR_MFA'} onClick={() => perform(() => start(method!), method)}>{transaction?.method === method ? 'เริ่มรายการใหม่ →' : 'เริ่มรายการ →'}</button>{codeLink(method === 'TOTP' ? 'totp' : 'push')}{transaction?.method === method && transactionPanel(transaction)}{cardError?.method === method && <div className="card-error" role="alert">{cardError.text}</div>}{jsonLog(method!)}</article>)}</div>
      </section>
      <section id="inspector" className="section"><div className="section-head"><div><p className="eyebrow">VERIFIED SESSION</p><h2>Session และ Custom Attribute</h2></div><span className="tag">{session.authenticated ? 'SESSION ACTIVE' : 'SIGNED OUT'}</span></div><div className="inspector"><article><h3>ข้อมูลที่ตรวจสอบแล้ว</h3><p>ผู้ใช้: {session.profile?.displayName || '—'}</p><p>Protocol: {session.protocol || '—'}</p><p>API user mapping: {session.mapped ? 'พร้อม' : 'ยังไม่ผูก'}</p><p>Token: ปิดบังทั้งหมด · อยู่ Backend</p>{session.authenticated && <button disabled={busy} onClick={logout}>ออกจากระบบ</button>}{codeLink('session')}</article><article><h3>Custom Attribute จาก IdP</h3>{Object.entries(session.customAttributes || {}).length ? Object.entries(session.customAttributes || {}).map(([k, v]) => <p key={k}><b>{k}</b>: {v}</p>) : <p className="muted">ยังไม่ได้รับ attribute ที่กำหนด<br/>ต้อง map claim/attribute ที่ tenant ก่อนทดสอบ</p>}<p className="fine">แสดงเฉพาะชื่อที่ Backend allowlist ไม่แสดง raw claims/assertion</p></article></div><details className="json-log"><summary>{'{ }'} ดู JSON ของ GET /api/session และ /api/capabilities</summary><div className="exchange"><h4>GET /api/session</h4><pre>{JSON.stringify(sanitize(session), null, 2)}</pre><h4>GET /api/capabilities</h4><pre>{JSON.stringify(capability, null, 2)}</pre></div></details></section>
      <footer>{provider} Final POC · Next.js / React Native / Shared Backend · Source พร้อมตรวจสอบ</footer>
    </main>
  </div>;
}
