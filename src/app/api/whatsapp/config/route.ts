import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/permissions';
import { requireFeatureAccess } from '@/lib/billing/feature-access';
import { getActiveOrganization } from '@/lib/organizations';
import { requireAdminClient } from '@/lib/supabase/admin';
import { encryptSecret } from '@/lib/security/secrets';
const templateName = z.string().trim().regex(/^[a-z0-9_]{1,128}$/);
const schema = z.object({
  phone_number_id: z.string().regex(/^\d{1,32}$/),
  waba_id: z.string().regex(/^\d{1,32}$/),
  access_token: z.string().min(10).max(4096).optional(),
  is_active: z.boolean().optional(),
  reminder_hours_before: z.number().int().min(1).max(168).optional(),
  expiry_reminder_days: z.number().int().min(0).max(30).optional(),
  templates: z.object({
    confirmation: templateName,
    reminder: templateName,
    expiry: templateName,
  }).refine(value => new Set(Object.values(value)).size === 3).optional(),
});
export async function POST(request:Request){
  try {
    await requirePermission('integrations.manage');
    await requireFeatureAccess('integrations.whatsapp');
    const context=await getActiveOrganization();
    if(!context) return NextResponse.json({error:'Unauthorized'},{status:401});
    const input=schema.parse(await request.json());
    const db = requireAdminClient();
    const settings = {
      is_active: input.is_active ?? true,
      reminder_hours_before: input.reminder_hours_before,
      expiry_reminder_days: input.expiry_reminder_days,
      ...input.templates && {
        confirmation_template: input.templates.confirmation,
        reminder_template: input.templates.reminder,
        expiry_template: input.templates.expiry,
      },
    };
    if (!input.access_token) {
      const { data, error } = await db.from('whatsapp_config').update(settings)
        .eq('organization_id', context.org.id).eq('phone_number_id', input.phone_number_id)
        .eq('waba_id', input.waba_id).select('id').maybeSingle();
      if (error) throw error;
      if (!data) return NextResponse.json({error:'Informe o token para cadastrar ou trocar o número.'},{status:400});
      return NextResponse.json({success:true});
    }

    const {error}=await db.from('whatsapp_config').upsert({
      ...settings,
      organization_id: context.org.id,
      phone_number_id: input.phone_number_id,
      waba_id: input.waba_id,
      access_token_encrypted: encryptSecret(input.access_token),
    }, {onConflict:'organization_id',defaultToNull:false});
    if(error) throw error;
    return NextResponse.json({success:true});
  } catch(error){return NextResponse.json({error:error instanceof z.ZodError?'Dados inválidos':'Não foi possível salvar a configuração'},{status:error instanceof z.ZodError?400:403});}
}
