import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import type { Database } from '@/types/database.generated';
import { getSupabasePublicKey } from './public-key';

export async function updateSession(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  for (const name of [...requestHeaders.keys()]) {
    if (name.startsWith('x-barber-')) requestHeaders.delete(name);
  }
  let response = NextResponse.next({ request: { headers: requestHeaders } });
  const supabase = createServerClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, getSupabasePublicKey(), {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values: Array<{name: string; value: string; options: CookieOptions}>) {
        values.forEach(({name,value}) => request.cookies.set(name,value));
        requestHeaders.set('cookie',request.cookies.toString());
        const previousCookies = response.cookies.getAll();
        response = NextResponse.next({request:{headers:requestHeaders}});
        response.headers.set('Cache-Control','private, no-store');
        previousCookies.forEach(cookie => response.cookies.set(cookie));
        values.forEach(({name,value,options}) => response.cookies.set(name,value,options));
      },
    },
  });
  const {data:{user}} = await supabase.auth.getUser();
  const pathname = request.nextUrl.pathname;
  const dashboard = pathname === '/dashboard' || pathname.startsWith('/dashboard/');
  const platform = pathname === '/admin' || pathname.startsWith('/admin/');
  function redirect(path: string) {
    const url = request.nextUrl.clone(); url.pathname=path; url.search='';
    const target=NextResponse.redirect(url);
    response.cookies.getAll().forEach(cookie=>target.cookies.set(cookie));
    target.headers.set('Cache-Control','private, no-store');
    return target;
  }
  function unavailableSession() {
    const unavailable = new NextResponse('Não foi possível verificar sua sessão.',{status:503,headers:{'Cache-Control':'private, no-store'}});
    response.cookies.getAll().forEach(cookie=>unavailable.cookies.set(cookie));
    return unavailable;
  }
  if (!user && (dashboard || platform)) return redirect('/login');
  if (user && platform) {
    const {data,error}=await supabase.from('platform_admins').select('id').eq('user_id',user.id).eq('is_active',true).limit(1);
    if(error || !data?.length) return redirect('/dashboard');
  }
  if (user && (dashboard || pathname==='/login' || pathname==='/cadastro')) {
    // Self-read remains available for suspended memberships. Never turn an
    // existing account into a new-company onboarding just because it is blocked.
    const {data,error}=await supabase.from('memberships').select('id,status').eq('user_id',user.id).order('status').limit(1);
    if(error) return unavailableSession();
    const destination = data?.some(member=>member.status==='active') ? '/dashboard'
      : data?.length ? '/dashboard/acesso-pendente' : '/dashboard/onboarding';
    if(pathname==='/login' || pathname==='/cadastro') {
      if (!data?.length) {
        const admin=await supabase.from('platform_admins').select('id').eq('user_id',user.id).eq('is_active',true).limit(1);
        if(admin.error) return unavailableSession();
        if(admin.data?.length) return redirect('/admin');
      }
      return redirect(destination);
    }
    if(destination!=='/dashboard' && pathname!==destination) return redirect(destination);
    if(destination==='/dashboard' && (pathname==='/dashboard/acesso-pendente' ||
      (pathname==='/dashboard/onboarding' && request.nextUrl.searchParams.get('new')!=='1'))) return redirect(destination);
  }
  return response;
}
