import { NextRequest, NextResponse } from 'next/server';
import { processMpWebhookEvent } from '@/lib/billing/mercado-pago';
import { verifyMpSignature } from '../../../../../supabase/functions/_shared/webhook-signature';
export async function POST(request: NextRequest) {
  try {
    if(Number(request.headers.get('content-length')??0)>65536) return NextResponse.json({error:'Payload too large'},{status:413});
    const body=await request.text();
    if(Buffer.byteLength(body)>65536) return NextResponse.json({error:'Payload too large'},{status:413});
    const event=JSON.parse(body);
    const signedId=request.nextUrl.searchParams.get('data.id');
    if(signedId&&String(event.data?.id??'').toLowerCase()!==signedId.toLowerCase())return NextResponse.json({error:'Resource mismatch'},{status:401});
    const valid=await verifyMpSignature(request.headers.get('x-signature')??'',request.headers.get('x-request-id')??'',request.nextUrl.searchParams.get('data.id')??String(event.data?.id??''),process.env.MP_SAAS_WEBHOOK_SECRET??'');
    if(!valid) return NextResponse.json({error:'Invalid signature'},{status:401});
    if(!event.id||!event.type) return NextResponse.json({error:'Invalid event'},{status:400});
    await processMpWebhookEvent(event);
    return NextResponse.json({received:true});
  } catch(error) {
    console.error('[Billing webhook]',error instanceof Error?error.message:'processing failed');
    return NextResponse.json({error:'Webhook processing failed'},{status:error instanceof SyntaxError?400:500});
  }
}
