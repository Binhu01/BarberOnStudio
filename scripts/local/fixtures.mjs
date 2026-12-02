const id = number => `91000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

// Fixed fixture IDs make reseeding additive; existing test edits are preserved.
export function localFixtures(org, owner, barber) {
  return {
    barbershop_settings: [{organization_id:org,shop_name:'Barber-On — Testes locais',public_slug:'barber-on-local',min_advance_hours:0,default_timezone:'America/Sao_Paulo'}],
    customers: [1,2,3].map(number=>({id:id(number),organization_id:org,name:`Cliente de Teste ${number}`,email:`cliente${number}@example.invalid`})),
    barber_services: [
      {id:id(11),organization_id:org,name:'Corte masculino',price:35,duration_minutes:30},
      {id:id(12),organization_id:org,name:'Corte + barba',price:60,duration_minutes:50},
      {id:id(13),organization_id:org,name:'Barba',price:25,duration_minutes:20},
    ],
    barber_schedules: Array.from({length:7},(_,day)=>({id:id(20+day),organization_id:org,membership_id:barber,day_of_week:day,start_time:'09:00',end_time:'18:00',lunch_start:'12:00',lunch_end:'13:00',is_working_day:true})),
    financial_accounts: [{id:id(31),organization_id:org,name:'Conta de testes',account_type:'cash'}],
    cash_registers: [{id:id(32),organization_id:org,name:'Caixa de testes'}],
    receivables: [{id:id(41),organization_id:org,customer_id:id(1),description:'Recebível para teste local',original_amount:60,due_date:'2026-12-10',created_by:owner}],
  };
}

export async function seedLocalFixtures(client, users) {
  const check = result => {if(result.error)throw new Error(result.error.message);return result.data;};
  const owner=users[0].id;
  let org=check(await client.from('organizations').select('id,created_by').eq('slug','barber-on-local').maybeSingle());
  if(!org){
    const orgId=check(await client.rpc('create_organization_with_owner',{p_user_id:owner,p_name:'Barber-On — Testes locais',p_slug:'barber-on-local'}));
    org={id:orgId,created_by:owner};
  }
  if(org.created_by!==owner)throw new Error('A organização de teste pertence a outro usuário. Nenhum dado foi alterado.');
  check(await client.rpc('activate_initial_subscription',{p_org_id:org.id,p_user_id:owner}));
  for(const user of users.slice(1))check(await client.from('memberships').upsert({organization_id:org.id,user_id:user.id,role:'EMPLOYEE',status:'active'},{onConflict:'organization_id,user_id',ignoreDuplicates:true}));
  const barber=check(await client.from('memberships').select('id').eq('organization_id',org.id).eq('user_id',users[1].id).single());
  for(const [table,rows] of Object.entries(localFixtures(org.id,owner,barber.id))) {
    const conflict=table==='barbershop_settings'?'organization_id':'id';
    check(await client.from(table).upsert(rows,{onConflict:conflict,ignoreDuplicates:true}));
  }
  return org.id;
}
