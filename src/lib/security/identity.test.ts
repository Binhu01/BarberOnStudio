// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
const mock = vi.hoisted(() => ({ getUser: vi.fn(), refresh: false, rows: [] as {
        id: string;
    }[] }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mock.getUser } }) }));
vi.mock('@supabase/ssr', () => ({ createServerClient: (...args: [
        unknown,
        unknown,
        {
            cookies: {
                setAll: (cookies: unknown[]) => void;
            };
        }
    ]) => ({ auth: { getUser: async () => { if (mock.refresh)
                args[2].cookies.setAll([{ name: 'session', value: 'refreshed', options: { httpOnly: true, path: '/' } }]); return mock.getUser(); } }, from: () => ({ select() { return this; }, eq() { return this; }, limit: async () => ({ data: mock.rows, error: null }) }) }) }));
import { getUserIdFromHeader } from '../auth-user';
import { updateSession } from '../supabase/middleware';
import { NextRequest } from 'next/server';
beforeEach(() => { mock.rows = []; mock.refresh = false; mock.getUser.mockResolvedValue({ data: { user: null }, error: null }); });
describe('Verified identity boundaries', () => {
    it('never derives an identity without a verified session', async () => { await expect(getUserIdFromHeader()).rejects.toThrow('não autenticado'); });
    it('uses the verified session ID', async () => { mock.getUser.mockResolvedValue({ data: { user: { id: 'verified-user' } }, error: null }); expect(await getUserIdFromHeader()).toBe('verified-user'); });
    it('strips client-provided internal headers on public requests', async () => { const response = await updateSession(new NextRequest('http://localhost/', { headers: { 'x-barber-org-data': 'forged', 'x-barber-user-id': 'forged' } })); expect(response.headers.get('x-middleware-request-x-barber-org-data')).toBeNull(); expect(response.headers.get('x-barber-org-data')).toBeNull(); });
    it('blocks protected routes without a session', async () => { const response = await updateSession(new NextRequest('http://localhost/dashboard')); expect(response.headers.get('location')).toBe('http://localhost/login'); });
    it('preserves refreshed cookies and disables caching on authentication redirects', async () => { mock.refresh = true; const response = await updateSession(new NextRequest('http://localhost/dashboard')); expect(response.cookies.get('session')).toMatchObject({ value: 'refreshed', httpOnly: true }); expect(response.headers.get('Cache-Control')).toBe('private, no-store'); });
    it('permits onboarding for a verified user with no memberships', async () => { mock.getUser.mockResolvedValue({ data: { user: { id: 'verified-user' } }, error: null }); const response = await updateSession(new NextRequest('http://localhost/dashboard/onboarding')); expect(response.status).toBe(200); });
});
