import {createBackendClient} from '../src/api/backend';

test('Mobile calls shared API with access token and sends OTP only in request body', async () => {
  const request = jest.fn().mockResolvedValue({ok: true, json: async () => ({status: 'APPROVED'})});
  const api = createBackendClient('https://api.example', 'access-private', request);
  await api('/api/mfa/transactions/test/verify', {otp: '123456'});
  const [url, options] = request.mock.calls[0];
  expect(url).not.toContain('123456');
  expect(options.headers.Authorization).toBe('Bearer access-private');
  expect(JSON.parse(options.body)).toEqual({otp: '123456'});
});
test('Mobile rejects HTTP and placeholder backend without sending tokens', async () => {
  const request = jest.fn();
  await expect(createBackendClient('http://api.example', 'secret', request)('/api/devices')).rejects.toThrow('BACKEND_NOT_CONFIGURED');
  await expect(createBackendClient('https://<shared-api-origin>', 'secret', request)('/api/devices')).rejects.toThrow('BACKEND_NOT_CONFIGURED');
  expect(request).not.toHaveBeenCalled();
});
test('Mobile maps network and raw upstream errors to safe codes', async () => {
  await expect(createBackendClient('https://api.example', 'secret', jest.fn().mockRejectedValue(new Error('private-upstream')))('/api/devices')).rejects.toThrow('NETWORK_UNAVAILABLE');
  await expect(createBackendClient('https://api.example', 'secret', jest.fn().mockResolvedValue({ok: false, json: async () => ({error: {code: 'private token 123'}})}))('/api/devices')).rejects.toThrow('SERVICE_UNAVAILABLE');
});
