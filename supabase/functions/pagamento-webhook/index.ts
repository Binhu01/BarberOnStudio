import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { verifyMpSignature } from '../_shared/webhook-signature.ts';
import { readSupabaseApiKey } from '../_shared/api-keys.ts';
Deno.serve(async request=>{
  if(request.method!=='POST') return new Response('Method not allowed',{status:405});
  try {
    const raw=await request.text();
    if(new TextEncoder().encode(raw).length>65536) return new Response('Too large',{status:413});
    const event=JSON.parse(raw), url=new URL(request.url);
    const id=String(event.data?.id??'');
    if(url.searchParams.has('data.id')&&url.searchParams.get('data.id')!==id)return new Response('Resource mismatch',{status:401});
    if(!/^\d+$/.test(id)) return new Response('Invalid payment ID',{status:400});
    if(!await verifyMpSignature(request.headers.get('x-signature')??'',request.headers.get('x-request-id')??'',url.searchParams.get('data.id')??id,Deno.env.get('MP_WEBHOOK_SECRET')??'')) return new Response('Invalid signature',{status:401});
    const provider=await fetch('https://api.mercadopago.com/v1/payments/'+id,{headers:{Authorization:'Bearer '+Deno.env.get('MP_ACCESS_TOKEN')},signal:AbortSignal.timeout(15000)});
    if(!provider.ok) return new Response('Provider lookup failed',{status:502});
    const payment=await provider.json();
    if(!payment.external_reference) return new Response('Missing order reference',{status:400});
    const db=createClient(Deno.env.get('SUPABASE_URL')!,readSupabaseApiKey(name=>Deno.env.get(name),'secret'),{auth:{persistSession:false,autoRefreshToken:false}});
    const {error}=await db.rpc('apply_order_provider_payment',{p_payment_id:String(payment.id),p_order_id:payment.external_reference,p_amount:Number(payment.transaction_amount),p_currency:payment.currency_id,p_status:payment.status,p_paid_at:payment.date_approved??null});
    if(error) {console.error('Payment persistence failed',error.code);return new Response('Persistence failed',{status:500});}
    return new Response('ok',{status:200});
  }catch(error){console.error('Payment webhook failed',error instanceof Error?error.message:'Unknown');return new Response('Processing failed',{status:500});}
});
