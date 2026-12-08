// Display-only summary of tokens for the Web inspector. The browser never receives a full token: values are
// masked, only allowlisted claims are returned, and identifiers are partially masked. Payloads are decoded
// without verification purely for display — the ID token was already verified by openid-client at callback.
export type ClaimRow = [name: string, value: string];
export interface TokenView { format: 'JWT' | 'opaque' | 'none'; masked: string; claims: ClaimRow[] }
export interface TokenSummary { protocol: 'OIDC' | 'SAML'; tokens: {label: string; view: TokenView}[]; scope?: string }

const TIME_CLAIMS = new Set(['exp', 'iat', 'auth_time', 'nbf']);
const SHOWN_CLAIMS = ['iss', 'aud', 'sub', 'name', 'preferred_username', 'email', 'scope', 'amr', 'acr', 'auth_time', 'iat', 'exp'];
const IDENTIFIERS = new Set(['sub', 'email', 'preferred_username']);

export function maskToken(token: string | undefined): string {
  if (!token) return '—';
  if (token.length <= 16) return `•••• (${token.length} chars)`;
  return `${token.slice(0, 6)}…${token.slice(-4)} (${token.length} chars)`;
}

export function maskIdentifier(value: string): string {
  const at = value.indexOf('@');
  if (at > 0) return `${value[0]}•••@${value.slice(at + 1)}`;
  return value.length <= 4 ? '••••' : `${value.slice(0, 2)}•••${value.slice(-2)}`;
}

function display(name: string, value: unknown): string | null {
  if (TIME_CLAIMS.has(name) && typeof value === 'number') return new Date(value * 1000).toISOString();
  if (Array.isArray(value)) return value.filter(v => typeof v === 'string').join(', ').slice(0, 200) || null;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).slice(0, 200);
  return IDENTIFIERS.has(name) ? maskIdentifier(text) : text;
}

function decodePayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload: unknown = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8'));
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : null;
  } catch { return null; }
}

export function tokenView(token: string | undefined): TokenView {
  if (!token) return {format: 'none', masked: '—', claims: []};
  const payload = decodePayload(token);
  if (!payload) return {format: 'opaque', masked: maskToken(token), claims: []};
  const claims = SHOWN_CLAIMS.flatMap((name): ClaimRow[] => {
    const shown = display(name, payload[name]);
    return shown ? [[name, shown]] : [];
  });
  return {format: 'JWT', masked: maskToken(token), claims};
}

export function samlView(profile: {issuer?: unknown; nameID?: unknown; nameIDFormat?: unknown; sessionIndex?: unknown}): TokenView {
  const claims: ClaimRow[] = [];
  if (typeof profile.issuer === 'string') claims.push(['issuer', profile.issuer.slice(0, 200)]);
  if (typeof profile.nameID === 'string') claims.push(['nameID', maskIdentifier(profile.nameID)]);
  if (typeof profile.nameIDFormat === 'string') claims.push(['nameIDFormat', profile.nameIDFormat.split(':').pop()!.slice(0, 60)]);
  return {format: 'none', masked: 'Signed SAML assertion (ไม่เก็บ assertion ดิบ)', claims};
}
