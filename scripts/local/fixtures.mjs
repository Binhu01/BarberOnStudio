const id = number => `91000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

// Fixed fixture IDs make reseeding additive; existing test edits are preserved.
export function localFixtures(org, owner, barbers) {
  const workingDays = [1, 2, 3, 4, 5, 6];
  const memberships = Array.isArray(barbers) ? barbers : [barbers];
  return {
    barbershop_settings: [{organization_id:org,shop_name:'Barber-On — Testes locais',public_slug:'barber-on-local',min_advance_hours:0,default_timezone:'America/Sao_Paulo'}],
    customers: [1,2,3].map(number=>({id:id(number),organization_id:org,name:`Cliente de Teste ${number}`,email:`cliente${number}@example.invalid`})),
    barber_services: [
      {id:id(11),organization_id:org,name:'Corte masculino',price:35,duration_minutes:30},
      {id:id(12),organization_id:org,name:'Corte + barba',price:60,duration_minutes:50},
      {id:id(13),organization_id:org,name:'Barba',price:25,duration_minutes:20},
    ],
    subscription_plans: [
      {
        id: id(51), organization_id: org, name: 'Club On Prata', price: 89.99, billing_cycle: 'monthly',
        description: [
          'Escolha uma opção por mês',
          '• 6 cortes com sobrancelha',
          '• 3 cortes de cabelo e 3 barbas',
        ].join('\n'),
      },
      {
        id: id(52), organization_id: org, name: 'Club On Ouro', price: 109.99, billing_cycle: 'monthly',
        description: [
          'Escolha uma opção por mês',
          '• 2 cortes com barba',
          '• 6 cortes com sobrancelha',
          '• 4 cortes com hidratação ou pigmentação',
        ].join('\n'),
      },
    ],
    barber_schedules: memberships.flatMap(membershipId => workingDays.map(day => ({
      organization_id: org,
      membership_id: membershipId,
      day_of_week: day,
      start_time: '09:00',
      end_time: day >= 5 ? '20:00' : '19:00',
      lunch_start: day === 2 || day === 3 ? '12:00' : null,
      lunch_end: day === 2 || day === 3 ? '13:00' : null,
      is_working_day: true,
    }))),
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
  const barbers=check(await client.from('memberships').select('id').eq('organization_id',org.id).in('user_id',users.slice(1).map(user=>user.id)));
  const conflictByTable = {barbershop_settings:'organization_id',barber_schedules:'membership_id,day_of_week'};
  for(const [table,rows] of Object.entries(localFixtures(org.id,owner,barbers.map(barber=>barber.id)))) {
    const conflict=conflictByTable[table]??'id';
    check(await client.from(table).upsert(rows,{onConflict:conflict,ignoreDuplicates:true}));
  }
  return org.id;
}
