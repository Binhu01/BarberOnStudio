import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/permissions';
import { requireFeatureAccess } from '@/lib/billing/feature-access';
import { getActiveOrganization } from '@/lib/organizations';
import { requireAdminClient } from '@/lib/supabase/admin';
import { encryptSecret } from '@/lib/security/secrets';
const schema=z.object({phone_number_id:z.string().regex(/^\d+$/),waba_id:z.string().regex(/^\d+$/),access_token:z.string().min(10).max(4096),is_active:z.boolean().optional(),reminder_hours_before:z.number().int().min(1).max(168).optional(),expiry_reminder_days:z.number().int().min(0).max(30).optional()});
export async function POST(request:Request){
  try {
    await requirePermission('integrations.manage');
    await requireFeatureAccess('integrations.whatsapp');
    const context=await getActiveOrganization();
    if(!context) return NextResponse.json({error:'Unauthorized'},{status:401});
    const input=schema.parse(await request.json());
    const {error}=await requireAdminClient().from('whatsapp_config').upsert({organization_id:context.org.id,phone_number_id:input.phone_number_id,waba_id:input.waba_id,access_token_encrypted:encryptSecret(input.access_token),is_active:input.is_active??true,reminder_hours_before:input.reminder_hours_before??24,expiry_reminder_days:input.expiry_reminder_days??3},{onConflict:'organization_id'});
    if(error) throw error;
    return NextResponse.json({success:true});
  } catch(error){return NextResponse.json({error:error instanceof z.ZodError?'Dados inválidos':'Não foi possível salvar a configuração'},{status:error instanceof z.ZodError?400:403});}
}
