import {createServer, type IncomingMessage, type ServerResponse} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import type {Runtime} from './runtime.js';
import {managementConfigured, publicAttributes} from './runtime.js';
import {oidcFailureReason, type Identity, type LoginAttempt, type OidcProvider} from './oidc.js';
import {ExpiringStore, opaqueId} from './store.js';
import {ApiError, object, type Method} from './mfa-provider.js';
import type {MfaService} from './mfa-service.js';
import type {MobileAuth, Principal} from './mobile-auth.js';
import type {SamlProvider} from './saml.js';
import {samlView, tokenView, type TokenSummary} from './token-view.js';
import type {AuditLog} from './audit.js';

interface Session extends Principal { csrfToken: string; idToken?: string; tokens?: TokenSummary; }
function equal(a: string, b: string) { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); }
async function body(req: IncomingMessage, limit = 16_384): Promise<string> {
  let size = 0; const chunks: Buffer[] = [];
  for await (const part of req) { const chunk = Buffer.from(part as Uint8Array); size += chunk.length; if (size > limit) throw new ApiError('REQUEST_TOO_LARGE', 413); chunks.push(chunk); }
  return Buffer.concat(chunks).toString('utf8');
}
function text(value: unknown, name: string) { if (typeof value !== 'string' || !/^[\w-]{1,160}$/.test(value)) throw new ApiError(`INVALID_${name}`); return value; }
export interface Dependencies { oidc: OidcProvider; mobile: Pick<MobileAuth, 'verify'>; saml: SamlProvider; mfa: MfaService; audit?: (event: {event: string; status: string}) => void; auditLog?: Pick<AuditLog, 'recent'>; }
export function createApp(runtime: Runtime, deps: Dependencies) {
  const config = runtime.oidc;
  const sessions = new ExpiringStore<Session>();
  const logins = new ExpiringStore<LoginAttempt>();
  const logouts = new ExpiringStore<{state: string; expiresAt: number}>();
  const samlAttempts = new ExpiringStore<{relay: string; expiresAt: number}>();
  const cookieName = `final_${runtime.provider}`;
  const startedAt = Date.now();
  function cookie(res: ServerResponse, name: string, value: string, seconds: number, saml = false) {
    res.appendHeader('Set-Cookie', `${cookieName}_${name}=${value}; Path=/; HttpOnly; SameSite=${saml ? 'None' : 'Lax'}; Max-Age=${seconds}${config.secureCookies ? '; Secure' : ''}`);
  }
  function json(res: ServerResponse, status: number, value: unknown) { res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'}); res.end(JSON.stringify(value)); }
  function redirect(res: ServerResponse, url: string) { res.writeHead(303, {Location: url}); res.end(); }
  function newSession(res: ServerResponse, principal: Principal, old: string, idToken?: string, tokens?: TokenSummary) {
    const key = opaqueId(), expiresAt = Math.min(principal.expiresAt, Date.now() + config.sessionTtlSeconds * 1000);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw new ApiError('SESSION_EXPIRED', 401);
    sessions.set(key, {...principal, expiresAt, csrfToken: opaqueId(), ...(idToken ? {idToken} : {}), ...(tokens ? {tokens} : {})}); sessions.delete(old);
    cookie(res, 'session', key, Math.max(1, Math.floor((expiresAt - Date.now()) / 1000)));
  }
  const samlUsers = new ExpiringStore<{userId: string; expiresAt: number}>();
  const mappable = (p: Principal) => !!runtime.bindings[`${p.protocol}:${p.subject}`] || (runtime.bindingMode === 'provider-subject' && (p.protocol === 'SAML' || /^\d{1,20}$/.test(p.subject)));
  const binding = async (p: Principal) => {
    const explicit = runtime.bindings[`${p.protocol}:${p.subject}`];
    if (explicit) return explicit;
    if (runtime.bindingMode === 'provider-subject') {
      if (p.protocol === 'OIDC' && /^\d{1,20}$/.test(p.subject)) return p.subject;
      if (p.protocol === 'SAML') {
        const cached = samlUsers.get(p.subject)?.userId;
        const userId = cached ?? await deps.mfa.resolveEmail(p.subject);
        if (userId) { if (!cached) samlUsers.set(p.subject, {userId, expiresAt: Date.now() + 600_000}); return userId; }
      }
    }
    throw new ApiError('USER_NOT_MAPPED', 403);
  };
  return createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    const handle = async () => {
      const url = new URL(req.url || '/', config.origin), method = req.method || 'GET';
      const jar = Object.fromEntries((req.headers.cookie || '').split(';').map(v => v.trim().split(/=(.*)/s)).filter(v => v.length >= 2));
      const oldSessionId = jar[`${cookieName}_session`] || '', session = sessions.get(oldSessionId);
      const bearer = req.headers.authorization;
      if (url.pathname === '/health') return json(res, 200, {status: 'ok', provider: runtime.provider});
      if (url.pathname === '/api/capabilities' && method === 'GET') return json(res, 200, {provider: runtime.provider, oidcConfigured: config.ready, webClientAuth: 'CLIENT_SECRET', apiConfigured: managementConfigured(runtime), mobileApiConfigured: !!runtime.mobileAudience && !!runtime.mobileIssuer && !!runtime.mobileJwks, samlConfigured: !!runtime.samlEntryPoint && !!runtime.samlCertificate && config.secureCookies, otpDigits: runtime.otpDigits, primarySource: runtime.provider === 'okta' ? 'APPLICATION' : 'PROVIDER', numberMatchingApi: runtime.provider === 'okta' ? 'DOCUMENTED_TENANT_SPIKE_REQUIRED' : 'HOSTED_ONLY', acceptanceStatus: 'NOT_VERIFIED'});
      if (url.pathname === '/auth/login' && method === 'GET') {
        if (!config.ready) return redirect(res, '/?error=OIDC_NOT_CONFIGURED');
        logins.delete(jar[`${cookieName}_login`] || '');
        const attempt = {state: opaqueId(), nonce: opaqueId(), verifier: opaqueId(), fresh: url.searchParams.get('fresh') === '1', expiresAt: Date.now() + 600_000};
        const destination = await deps.oidc.begin(attempt), key = opaqueId(); logins.set(key, attempt); cookie(res, 'login', key, 600);
        return redirect(res, destination.href);
      }
      if (url.pathname === '/auth/callback' && method === 'GET') {
        const attempt = logins.take(jar[`${cookieName}_login`] || ''); cookie(res, 'login', '', 0);
        const states = url.searchParams.getAll('state');
        if (!attempt || states.length !== 1 || !equal(states[0] || '', attempt.state)) return redirect(res, '/?error=OIDC_INVALID_CALLBACK');
        if (url.searchParams.has('error')) {
          deps.audit?.({event: 'oidc_callback_failed', status: oidcFailureReason({code: 'OIDC_ACCESS_DENIED', error: url.searchParams.get('error')})});
          return redirect(res, '/?error=OIDC_ACCESS_DENIED');
        }
        try {
          const identity: Identity = await deps.oidc.complete(url, attempt);
          if (!identity.subject) throw new Error('INVALID_IDENTITY');
          deps.audit?.({event: 'oidc_param_names', status: (identity.paramNames || []).map(n => n.replace(/[^\w:./-]/g, '').slice(0, 64)).slice(0, 30).join(',') || '-'});
          newSession(res, {subject: identity.subject, displayName: identity.displayName, protocol: 'OIDC', expiresAt: identity.expiresAt, attributes: identity.customAttributes || {}}, oldSessionId, identity.idToken,
            {protocol: 'OIDC', tokens: [{label: 'ID Token', view: tokenView(identity.idToken)}, {label: 'Access Token', view: tokenView(identity.accessToken)}]});
          return redirect(res, '/?login=success');
        } catch (error) {
          deps.audit?.({event: 'oidc_callback_failed', status: oidcFailureReason(error)});
          return redirect(res, '/?error=OIDC_AUTHENTICATION_FAILED');
        }
      }
      if (url.pathname === '/saml/login' && method === 'GET') {
        const key = opaqueId(), relay = opaqueId();
        const destination = await deps.saml.begin(relay);
        samlAttempts.delete(jar[`${cookieName}_saml`] || ''); samlAttempts.set(key, {relay, expiresAt: Date.now() + 300_000}); cookie(res, 'saml', key, 300, true);
        return redirect(res, destination);
      }
      if (url.pathname === '/saml/metadata' && method === 'GET') { res.writeHead(200, {'Content-Type': 'application/samlmetadata+xml'}); return res.end(deps.saml.metadata()); }
      if (url.pathname === '/saml/acs' && method === 'POST') {
        const attempt = samlAttempts.take(jar[`${cookieName}_saml`] || ''); cookie(res, 'saml', '', 0, true);
        const form = new URLSearchParams(await body(req, 1_048_576));
        if (!attempt || form.getAll('RelayState').length !== 1 || !equal(form.get('RelayState') || '', attempt.relay) || form.getAll('SAMLResponse').length !== 1) return redirect(res, '/?error=SAML_INVALID_RESPONSE');
        try {
          const profile = await deps.saml.complete(Object.fromEntries(form));
          if (!profile.nameID || !profile.issuer || profile.issuer !== runtime.samlIdpIssuer) throw new Error('INVALID_IDENTITY');
          // Names only (never values) so a missing attribute mapping at the IdP can be diagnosed.
          const attributeNames = Object.keys(profile.attributes && typeof profile.attributes === 'object' ? profile.attributes : {});
          deps.audit?.({event: 'saml_attribute_names', status: attributeNames.map(n => n.replace(/[^\w:./-]/g, '').slice(0, 64)).slice(0, 30).join(',') || '-'});
          newSession(res, {subject: profile.nameID, protocol: 'SAML', displayName: 'SAML POC', expiresAt: Date.now() + Math.min(config.sessionTtlSeconds, 300) * 1000, attributes: publicAttributes(profile, runtime.customClaims)}, oldSessionId, undefined,
            {protocol: 'SAML', tokens: [{label: 'SAML Assertion', view: samlView(profile)}]});
          return redirect(res, '/?login=success');
        } catch { return redirect(res, '/?error=SAML_INVALID_RESPONSE'); }
      }
      if (url.pathname === '/auth/logged-out' && method === 'GET') {
        const attempt = logouts.take(jar[`${cookieName}_logout`] || ''); cookie(res, 'logout', '', 0);
        return redirect(res, attempt && url.searchParams.getAll('state').length === 1 && equal(url.searchParams.get('state') || '', attempt.state) ? '/?logout=success' : '/?error=OIDC_INVALID_LOGOUT');
      }
      if (url.pathname === '/api/session' && method === 'GET') {
        const principal = bearer ? await deps.mobile.verify(bearer) : session;
        return json(res, 200, principal ? {authenticated: true, protocol: principal.protocol, profile: {displayName: principal.displayName}, customAttributes: principal.attributes, expiresAt: new Date(principal.expiresAt).toISOString(), mapped: mappable(principal), ...(!bearer && session ? {csrfToken: session.csrfToken, ...(session.tokens ? {tokens: session.tokens} : {})} : {})} : {authenticated: false});
      }
      if (url.pathname.startsWith('/api/') || url.pathname === '/auth/logout') {
        const principal = bearer ? await deps.mobile.verify(bearer) : session;
        if (!principal) throw new ApiError('SESSION_REQUIRED', 401);
        if (method !== 'GET' && !bearer) {
          if (req.headers.origin !== config.origin) throw new ApiError('INVALID_ORIGIN', 403);
          if (!session || typeof req.headers['x-csrf-token'] !== 'string' || !equal(req.headers['x-csrf-token'], session.csrfToken)) throw new ApiError('INVALID_CSRF', 403);
        }
        if (url.pathname === '/auth/logout' && method === 'POST' && session && !bearer) {
          sessions.delete(oldSessionId); cookie(res, 'session', '', 0);
          if (!session.idToken) return json(res, 200, {redirectUrl: '/?logout=local-saml'});
          try {
            const state = opaqueId(), destination = await deps.oidc.end(session.idToken, state), key = opaqueId();
            logouts.set(key, {state, expiresAt: Date.now() + 120_000}); cookie(res, 'logout', key, 120);
            return json(res, 200, {redirectUrl: destination.href});
          } catch { return json(res, 200, {redirectUrl: '/?error=UPSTREAM_LOGOUT_UNAVAILABLE'}); }
        }
        if (url.pathname === '/api/status' && method === 'GET') {
          const live = sessions.values(), now = Date.now();
          return json(res, 200, {
            provider: runtime.provider, startedAt: new Date(startedAt).toISOString(), uptimeSeconds: Math.floor((now - startedAt) / 1000),
            config: {oidc: config.ready, saml: !!runtime.samlEntryPoint && config.secureCookies, mfaApi: managementConfigured(runtime), mobileApi: !!runtime.mobileAudience, boundUsers: Object.keys(runtime.bindings).length, bindingMode: runtime.bindingMode, origin: config.origin},
            sessions: {total: live.length, oidc: live.filter(s => s.protocol === 'OIDC').length, saml: live.filter(s => s.protocol === 'SAML').length},
            pending: {logins: logins.values().length, logouts: logouts.values().length, saml: samlAttempts.values().length},
            mfa: deps.mfa.stats(),
            events: deps.auditLog?.recent() || [],
          });
        }
        const user = await binding(principal);
        if (url.pathname === '/api/devices' && method === 'GET') return json(res, 200, {devices: await deps.mfa.devices(user)});
        const input = method === 'POST' ? object(JSON.parse(await body(req) || '{}')) : {};
        if (url.pathname === '/api/devices/primary' && method === 'POST') return json(res, 200, await deps.mfa.choosePrimary(user, text(input.deviceId, 'DEVICE_ID')));
        if (url.pathname === '/api/actions/demo/prepare' && method === 'POST') return json(res, 201, deps.mfa.prepare(user));
        if (url.pathname === '/api/mfa/transactions' && method === 'POST') {
          if (!['PUSH', 'TOTP', 'NUMBER_MATCHING'].includes(String(input.method))) throw new ApiError('INVALID_MFA_METHOD');
          return json(res, 201, await deps.mfa.start(user, text(input.actionId, 'ACTION_ID'), input.method as Method));
        }
        const transaction = /^\/api\/mfa\/transactions\/([\w-]{1,160})(?:\/(verify|cancel|resend))?$/.exec(url.pathname);
        if (transaction) {
          const id = transaction[1]!;
          if (!transaction[2] && method === 'GET') return json(res, 200, await deps.mfa.poll(user, id));
          if (transaction[2] === 'cancel' && method === 'POST') return json(res, 200, deps.mfa.cancel(user, id));
          if (transaction[2] === 'resend' && method === 'POST') { await deps.mfa.poll(user, id); throw new ApiError('MFA_RESEND_DISABLED', 409); }
          if (transaction[2] === 'verify' && method === 'POST') {
            if (typeof input.otp !== 'string') throw new ApiError('MFA_INVALID_OTP');
            return json(res, 200, await deps.mfa.verify(user, id, input.otp));
          }
        }
        const commit = /^\/api\/actions\/([\w-]{1,160})\/commit$/.exec(url.pathname);
        if (commit && method === 'POST') return json(res, 200, deps.mfa.commit(user, commit[1]!, text(input.transactionId, 'TRANSACTION_ID')));
      }
      throw new ApiError('NOT_FOUND', 404);
    };
    void handle().catch(error => {
      const known = error instanceof ApiError;
      if (!res.headersSent) json(res, known ? error.status : error instanceof SyntaxError ? 400 : 503, {error: {code: known ? error.code : error instanceof SyntaxError ? 'INVALID_JSON' : 'SERVICE_UNAVAILABLE', ...(known && error.retryAfterSeconds ? {retryAfterSeconds: error.retryAfterSeconds} : {})}});
      else res.end();
    });
  });
}
