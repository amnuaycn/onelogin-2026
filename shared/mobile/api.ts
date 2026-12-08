export class BackendError extends Error { constructor(public code: string) { super(code); } }
export function createBackendClient(origin: string, accessToken: string, request: typeof fetch = fetch) {
  return async function api<T>(path: string, data?: unknown): Promise<T> {
    if (!origin.startsWith('https://') || origin.includes('<') || !path.startsWith('/api/')) throw new BackendError('BACKEND_NOT_CONFIGURED');
    let response: Response;
    try {
      response = await request(`${origin.replace(/\/$/, '')}${path}`, {
        method: data === undefined ? 'GET' : 'POST', headers: {Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json'},
        ...(data === undefined ? {} : {body: JSON.stringify(data)}), signal: AbortSignal.timeout(15_000),
      });
    } catch { throw new BackendError('NETWORK_UNAVAILABLE'); }
    let value: unknown;
    try { value = await response.json(); } catch { throw new BackendError('INVALID_BACKEND_RESPONSE'); }
    if (!response.ok) {
      const error = value as {error?: {code?: unknown}};
      const code = error?.error?.code;
      throw new BackendError(typeof code === 'string' && /^[A-Z_]{1,80}$/.test(code) ? code : 'SERVICE_UNAVAILABLE');
    }
    return value as T;
  };
}
