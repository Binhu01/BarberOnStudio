// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.generated';
import { decryptIntegrationConfig, encryptIntegrationConfig } from './integration-config';
const mock = vi.hoisted(() => ({ send: vi.fn(), key: vi.fn() }));
vi.mock('resend', () => ({ Resend: class { emails = { send: mock.send }; constructor(key: string) { mock.key(key); } } }));
import { processEmailNotification } from '../notifications/email-sender';

let stored: unknown;
let lookupFails: boolean;
let updates: unknown[];
const backend = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('/integration_connections')) {
    if (lookupFails) return new Response(JSON.stringify({ message: 'simulated unavailable database' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify(stored === null ? null : { config_encrypted: stored }), { headers: { 'Content-Type': 'application/json' } });
  }
  if (url.includes('/notification_logs') && init?.method === 'PATCH') {
    updates.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  }
  throw new Error('Unexpected test request');
});
const entry = { id: '60000000-0000-4000-8000-000000000001', organization_id: '60000000-0000-4000-8000-000000000002', recipient_email: 'recipient@local.invalid', metadata: { message_body: 'Local test' }, retry_count: 0, max_retries: 3 };
function client() { return createClient<Database>('http://127.0.0.1:54321', 'local-test', { global: { fetch: backend }, auth: { persistSession: false, autoRefreshToken: false } }); }
beforeEach(() => {
  vi.stubEnv('INTEGRATION_ENCRYPTION_KEY', Buffer.alloc(32, 9).toString('base64'));
  vi.stubEnv('RESEND_API_KEY', 'local-global-test');
  vi.stubEnv('RESEND_FROM_EMAIL', 'Local <sender@local.invalid>');
  stored = null; lookupFails = false; updates = [];
  mock.send.mockReset(); mock.key.mockReset(); backend.mockClear();
  mock.send.mockResolvedValue({ data: { id: 'local-message' }, error: null });
});
afterEach(() => vi.unstubAllEnvs());
it('encrypts a JSON configuration and validates it on decryption', () => {
  const encrypted = encryptIntegrationConfig({ api_key: 'local-test-only', enabled: true });
  expect(encrypted).not.toContain('local-test-only');
  expect(decryptIntegrationConfig(encrypted)).toEqual({ api_key: 'local-test-only', enabled: true });
});
it('rejects plaintext and non-JSON configurations', () => {
  expect(() => decryptIntegrationConfig({ api_key: 'legacy-test-only' })).toThrow('criptografar');
  expect(() => encryptIntegrationConfig({ invalid: undefined })).toThrow();
});
it('uses the encrypted tenant configuration and the configured sender', async () => {
  stored = encryptIntegrationConfig({ api_key: 'local-tenant-test' });
  expect(await processEmailNotification(client(), entry)).toEqual({ success: true });
  expect(mock.key).toHaveBeenCalledWith('local-tenant-test');
  expect(mock.send).toHaveBeenCalledWith(expect.objectContaining({ from: 'Local <sender@local.invalid>' }));
  expect(updates).toContainEqual(expect.objectContaining({ status: 'sent', provider_message_id: 'local-message' }));
});
it('blocks a legacy tenant secret instead of silently using the global account', async () => {
  stored = { api_key: 'legacy-test-only' };
  expect((await processEmailNotification(client(), entry)).success).toBe(false);
  expect(mock.send).not.toHaveBeenCalled();
  expect(updates).toContainEqual(expect.objectContaining({ status: 'failed', retry_count: 1 }));
});
it('fails closed when the tenant configuration lookup fails', async () => {
  lookupFails = true;
  expect((await processEmailNotification(client(), entry)).success).toBe(false);
  expect(mock.send).not.toHaveBeenCalled();
});
it('uses the explicit global configuration only when no tenant integration exists', async () => {
  expect((await processEmailNotification(client(), entry)).success).toBe(true);
  expect(mock.key).toHaveBeenCalledWith('local-global-test');
});
it('keeps notification text literal in the rendered email', async () => {
  const message = '**Lavagem & corte**\r\nUsar <kit> do cliente';
  expect((await processEmailNotification(client(), { ...entry, metadata: { message_body: message } })).success).toBe(true);
  expect(mock.send).toHaveBeenCalledWith(expect.objectContaining({
    text: message,
    html: expect.stringContaining('<strong>Lavagem &amp; corte</strong><br>Usar &lt;kit&gt; do cliente'),
  }));
});
