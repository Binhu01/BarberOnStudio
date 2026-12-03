// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
const mock = vi.hoisted(() => ({ getUser: vi.fn(), refresh: false, admins: [] as {id:string}[], error: null as null | { message: string }, rows: [] as {
        id: string;
        status?: 'active' | 'suspended';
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
                args[2].cookies.setAll([{ name: 'session', value: 'refreshed', options: { httpOnly: true, path: '/' } }]); return mock.getUser(); } }, from: (table:string) => ({ select() { return this; }, eq() { return this; }, order() { return this; }, limit: async () => ({ data: table==='platform_admins'?mock.admins:mock.rows, error: mock.error }) }) }) }));
import { getUserIdFromHeader } from '../auth-user';
import { updateSession } from '../supabase/middleware';
import { NextRequest } from 'next/server';
beforeEach(() => { mock.rows = []; mock.admins=[]; mock.refresh = false; mock.error = null; mock.getUser.mockResolvedValue({ data: { user: null }, error: null }); });
describe('Verified identity boundaries', () => {
    it('never derives an identity without a verified session', async () => { await expect(getUserIdFromHeader()).rejects.toThrow('não autenticado'); });
    it('uses the verified session ID', async () => { mock.getUser.mockResolvedValue({ data: { user: { id: 'verified-user' } }, error: null }); expect(await getUserIdFromHeader()).toBe('verified-user'); });
    it('strips client-provided internal headers on public requests', async () => { const response = await updateSession(new NextRequest('http://localhost/', { headers: { 'x-barber-org-data': 'forged', 'x-barber-user-id': 'forged' } })); expect(response.headers.get('x-middleware-request-x-barber-org-data')).toBeNull(); expect(response.headers.get('x-barber-org-data')).toBeNull(); });
    it('blocks protected routes without a session', async () => { const response = await updateSession(new NextRequest('http://localhost/dashboard')); expect(response.headers.get('location')).toBe('http://localhost/login'); });
    it('preserves refreshed cookies and disables caching on authentication redirects', async () => { mock.refresh = true; const response = await updateSession(new NextRequest('http://localhost/dashboard')); expect(response.cookies.get('session')).toMatchObject({ value: 'refreshed', httpOnly: true }); expect(response.headers.get('Cache-Control')).toBe('private, no-store'); });
    it('permits onboarding for a verified user with no memberships', async () => { mock.getUser.mockResolvedValue({ data: { user: { id: 'verified-user' } }, error: null }); const response = await updateSession(new NextRequest('http://localhost/dashboard/onboarding')); expect(response.status).toBe(200); });
    it.each(['/login', '/dashboard', '/dashboard/onboarding'])('keeps suspended accounts out of company creation from %s', async (path) => {
        mock.getUser.mockResolvedValue({ data: { user: { id: 'verified-user' } }, error: null });
        mock.rows = [{ id: 'legacy', status: 'suspended' }];
        const response = await updateSession(new NextRequest('http://localhost' + path));
        expect(response.headers.get('location')).toBe('http://localhost/dashboard/acesso-pendente');
    });
    it('allows the regularization screen while suspended and returns to dashboard after recovery', async () => {
        mock.getUser.mockResolvedValue({ data: { user: { id: 'verified-user' } }, error: null });
        mock.rows = [{ id: 'legacy', status: 'suspended' }];
        expect((await updateSession(new NextRequest('http://localhost/dashboard/acesso-pendente'))).status).toBe(200);
        mock.rows = [{ id: 'legacy', status: 'active' }];
        expect((await updateSession(new NextRequest('http://localhost/dashboard/acesso-pendente'))).headers.get('location')).toBe('http://localhost/dashboard');
    });
    it('does not conceal a membership lookup failure as an empty account', async () => {
        mock.getUser.mockResolvedValue({ data: { user: { id: 'verified-user' } }, error: null });
        mock.error = { message: 'Unavailable' }; mock.refresh = true;
        const response = await updateSession(new NextRequest('http://localhost/dashboard'));
        expect(response.status).toBe(503);
        expect(response.cookies.get('session')?.value).toBe('refreshed');
        expect(response.headers.get('cache-control')).toBe('private, no-store');
    });
    it('allows intentional new-company onboarding but sends existing active accounts to their dashboard by default', async () => {
        mock.getUser.mockResolvedValue({ data: { user: { id: 'verified-user' } }, error: null });
        mock.rows = [{ id: 'active', status: 'active' }];
        expect((await updateSession(new NextRequest('http://localhost/dashboard/onboarding'))).headers.get('location')).toBe('http://localhost/dashboard');
        expect((await updateSession(new NextRequest('http://localhost/dashboard/onboarding?new=1'))).status).toBe(200);
    });
    it('sends an authorized platform administrator without a company to the administrative panel',async()=>{
        mock.getUser.mockResolvedValue({data:{user:{id:'verified-user'}},error:null});
        mock.admins=[{id:'verified-platform-admin'}];
        expect((await updateSession(new NextRequest('http://localhost/login'))).headers.get('location')).toBe('http://localhost/admin');
    });
});
