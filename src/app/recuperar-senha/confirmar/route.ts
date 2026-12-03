import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublicKey } from "@/lib/supabase/public-key";
import type { Database } from "@/types/database.generated";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const response = new NextResponse(null, { status: 303, headers: {
    Location: "/recuperar-senha?expirado=1",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  } });
  if (!code) return response;

  const supabase = createServerClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, getSupabasePublicKey(), {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (values) => {
        for (const { name, value, options } of values) response.cookies.set(name, value, options);
      },
    },
  });
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (!error && data.session) response.headers.set("Location", "/recuperar-senha/nova");
  return response;
}
