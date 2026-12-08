export interface AppConfig {
  origin: string;
  port: number;
  issuer: string;
  clientId: string;
  clientSecret: string;
  clientAuth: 'public' | 'confidential';
  sessionTtlSeconds: number;
  secureCookies: boolean;
  ready: boolean;
  customAttributeNames?: string[];
  scopes?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const origin = new URL(env.APP_ORIGIN || 'http://localhost:3000');
  if (origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) {
    throw new Error('INVALID_APP_ORIGIN');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && loopback)) {
    throw new Error('HTTPS_REQUIRED');
  }
  const port = Number(env.PORT || origin.port || 3000);
  const ttl = Number(env.SESSION_TTL_SECONDS || 3600);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !Number.isInteger(ttl) || ttl < 60 || ttl > 86400) {
    throw new Error('INVALID_SERVER_CONFIG');
  }
  const issuer = env.OIDC_ISSUER || '';
  const clientId = env.OIDC_CLIENT_ID || '';
  const clientSecret = env.OIDC_CLIENT_SECRET || '';
  const clientAuth = env.OIDC_CLIENT_AUTH || 'public';
  if (!['public', 'confidential'].includes(clientAuth)) throw new Error('INVALID_CLIENT_AUTH');
  if (issuer && !issuer.includes('<')) {
    const value = new URL(issuer);
    if (value.protocol !== 'https:' || value.username || value.password || value.search || value.hash) {
      throw new Error('INVALID_ISSUER');
    }
  }
  const provided = (value: string) => Boolean(value && !value.includes('<'));
  return {
    origin: origin.origin, port, issuer, clientId, clientSecret,
    clientAuth: clientAuth as AppConfig['clientAuth'],
    sessionTtlSeconds: ttl, secureCookies: origin.protocol === 'https:',
    // OneLogin delivers custom user fields in a `params` claim only when the `params` scope is requested.
    scopes: ['openid', ...(env.OIDC_SCOPES || 'openid profile email').split(/\s+/).filter(s => s !== 'openid' && /^[\w:.-]{1,64}$/.test(s))].join(' '),
    customAttributeNames: (env.CUSTOM_ATTRIBUTE_NAMES || 'department,employeeCode').split(',').map(v => v.trim()).filter(Boolean),
    ready: provided(issuer) && provided(clientId) && (clientAuth === 'public' || provided(clientSecret)),
  };
}
