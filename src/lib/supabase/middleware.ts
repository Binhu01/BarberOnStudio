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
    if (response.cookies.getAll().length) target.headers.set('Cache-Control','private, no-store');
    return target;
  }
  if (!user && (dashboard || platform)) return redirect('/login');
  if (user && platform) {
    const {data,error}=await supabase.from('platform_admins').select('id').eq('user_id',user.id).eq('is_active',true).limit(1);
    if(error || !data?.length) return redirect('/dashboard');
  }
  if (user && (dashboard || pathname==='/login' || pathname==='/cadastro')) {
    const {data,error}=await supabase.from('memberships').select('id').eq('user_id',user.id).eq('status','active').limit(1);
    if(error) return new NextResponse('Não foi possível verificar sua sessão.',{status:503});
    const hasOrg=!!data?.length;
    if(pathname==='/login' || pathname==='/cadastro') return redirect(hasOrg?'/dashboard':'/dashboard/onboarding');
    if(!hasOrg && pathname!=='/dashboard/onboarding') return redirect('/dashboard/onboarding');
  }
  return response;
}
