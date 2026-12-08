import {jwtDecode} from 'jwt-decode';

// Token inspector for the demo screen: tokens are only ever shown masked, and only an allowlist of
// claims is rendered. Identifiers (sub, email) are partially masked; nothing here is logged.
export type ClaimRow = [label: string, value: string];
export interface TokenView { format: 'JWT' | 'opaque' | 'none'; masked: string; claims: ClaimRow[] }

const TIME_CLAIMS = new Set(['exp', 'iat', 'auth_time', 'nbf']);
const SHOWN_CLAIMS = ['iss', 'aud', 'sub', 'name', 'preferred_username', 'email', 'scope', 'amr', 'acr', 'auth_time', 'iat', 'exp'];

export function maskToken(token: string | null | undefined): string {
  if (!token) { return '—'; }
  if (token.length <= 16) { return `•••• (${token.length} ตัวอักษร)`; }
  return `${token.slice(0, 6)}…${token.slice(-4)} (${token.length} ตัวอักษร)`;
}

export function maskIdentifier(value: string): string {
  const at = value.indexOf('@');
  if (at > 0) { return `${value[0]}•••@${value.slice(at + 1)}`; }
  return value.length <= 4 ? '••••' : `${value.slice(0, 2)}•••${value.slice(-2)}`;
}

function display(name: string, value: unknown): string | null {
  if (TIME_CLAIMS.has(name) && typeof value === 'number') { return new Date(value * 1000).toLocaleString('th-TH'); }
  if (Array.isArray(value)) { return value.filter(v => typeof v === 'string').join(', ').slice(0, 200) || null; }
  if (typeof value !== 'string' && typeof value !== 'number') { return null; }
  const text = String(value).slice(0, 200);
  return ['sub', 'email', 'preferred_username'].includes(name) ? maskIdentifier(text) : text;
}

export function inspectToken(token: string | null | undefined): TokenView {
  if (!token) { return {format: 'none', masked: '—', claims: []}; }
  try {
    const payload = jwtDecode<Record<string, unknown>>(token);
    const claims = SHOWN_CLAIMS.flatMap((name): ClaimRow[] => {
      const shown = display(name, payload[name]);
      return shown ? [[name, shown]] : [];
    });
    return {format: 'JWT', masked: maskToken(token), claims};
  } catch {
    return {format: 'opaque', masked: maskToken(token), claims: []};
  }
}
