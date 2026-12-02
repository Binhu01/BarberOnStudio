import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { readSupabaseApiKey } from "../_shared/api-keys.ts";

const ALLOWED_ORIGIN = Deno.env.get("NEXT_PUBLIC_APP_URL") || "*";

const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const authorization = req.headers.get("Authorization");
  if (!authorization || !/^Bearer\s+\S+$/i.test(authorization)) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { pedido_id, retorno_url } = await req.json();

    if (!pedido_id || !retorno_url) {
      return new Response(
        JSON.stringify({ error: "pedido_id e retorno_url são obrigatórios" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const allowedOrigin = Deno.env.get('NEXT_PUBLIC_APP_URL');
    if (!allowedOrigin || new URL(retorno_url).origin !== new URL(allowedOrigin).origin) return new Response('Invalid return URL',{status:400});

    // Cliente autenticado como quem fez a chamada — assim, as regras de
    // segurança do banco (RLS) já garantem sozinhas que só dá pra criar
    // pagamento pra um pedido que seja realmente do próprio usuário.
    const supabaseUser = createClient(
      Deno.env.get("SUPABASE_URL")!,
      readSupabaseApiKey((name) => Deno.env.get(name), "publishable"),
      {
        global: {
          headers: { Authorization: authorization },
        },
      },
    );

    const {data:{user},error:authError}=await supabaseUser.auth.getUser();
    if(authError||!user) return new Response('Unauthorized',{status:401});

    // Tabela real: orders (migration 003_sales_schema.sql)
    const { data: pedido, error: erroPedido } = await supabaseUser
      .from("orders")
      .select("id, organization_id, document_number, status, total")
      .eq("id", pedido_id)
      .single();

    if (erroPedido || !pedido) {
      return new Response(JSON.stringify({ error: "Pedido não encontrado" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // The persisted order is the amount the webhook reconciles. A single
    // checkout line includes order-level discounts/taxes and avoids fractional
    // product quantities being interpreted differently by the provider.
    const total = Number(pedido.total);
    if (["cancelled", "completed"].includes(pedido.status) ||
        !Number.isFinite(total) || total <= 0 || total > 1_000_000) {
      return new Response(JSON.stringify({ error: "Pedido não permite pagamento" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const preferencia = {
      items: [{ title: `Pedido ${pedido.document_number}`, quantity: 1, unit_price: total, currency_id: "BRL" }],
      external_reference: pedido_id,
      back_urls: {
        success: retorno_url,
        failure: retorno_url,
        pending: retorno_url,
      },
      auto_return: "approved",
      notification_url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/pagamento-webhook`,
    };

    const respostaMP = await fetch(
      "https://api.mercadopago.com/checkout/preferences",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${Deno.env.get("MP_ACCESS_TOKEN")}`,
        },
        body: JSON.stringify(preferencia),
      },
    );

    const dadosMP = await respostaMP.json();

    if (!respostaMP.ok) {
      console.error("Erro do Mercado Pago:", dadosMP);
      return new Response(
        JSON.stringify({ error: "Não foi possível criar o pagamento" }),
        {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    return new Response(JSON.stringify({ init_point: dadosMP.init_point }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (erro) {
    console.error(erro);
    return new Response(JSON.stringify({ error: "Erro interno" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
