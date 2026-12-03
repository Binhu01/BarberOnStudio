import {test,expect,q,noPageOverflow} from "../helpers/browser-audit";
test.describe.configure({timeout:120_000});
const localDate = (date:Date) => new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);

test('administrador concede, renova, suspende, recupera e audita licenças sem cobrar',async({page,audit},info)=>{
  const previous=JSON.parse(await audit.query(`SELECT coalesce((SELECT row_to_json(a) FROM platform_admins a WHERE user_id=${q(audit.owner)}),'null')`)) as {internal_role:string;is_active:boolean}|null;
  await audit.query(`INSERT INTO platform_admins(user_id,internal_role,is_active) VALUES(${q(audit.owner)},'super_admin',true) ON CONFLICT(user_id) DO UPDATE SET internal_role='super_admin',is_active=true`);
  try {
    page.setDefaultTimeout(10000);
    await page.setViewportSize({width:390,height:844});
    await audit.login();
    await page.goto(`/admin/licencas/${audit.org}`);
    await expect(page.getByRole('heading',{name:`Auditoria de navegador ${audit.marker}`,exact:true})).toBeVisible();
    const operation=page.getByRole('combobox',{name:'Operação',exact:true});
    const confirm=page.getByRole('button',{name:'Confirmar operação administrativa'});
    const reason=page.getByLabel('Motivo da operação');
    const success=async()=>expect(page.getByRole('status')).toContainText('Operação registrada e auditada com sucesso');
    await expect(async()=>{
      await operation.selectOption('grant');
      await expect(page.getByRole('combobox',{name:'Plano',exact:true})).toBeVisible();
    }).toPass({timeout:20000});
    await page.getByRole('combobox',{name:'Plano',exact:true}).selectOption({label:'Pro · v1'});
    await page.getByLabel('Fim da vigência',{exact:true}).fill(localDate(new Date(Date.now()+30*86400000)));
    await reason.fill('Concessão temporária local autorizada');
    await confirm.click();await success();
    const firstEnd=await audit.query(`SELECT current_period_end FROM subscriptions WHERE organization_id=${q(audit.org)}`);
    await operation.selectOption('renew');
    await page.getByLabel('Meses adicionais').fill('2');
    await reason.fill('Renovação local por dois meses');
    await confirm.click();await success();
    expect(new Date(await audit.query(`SELECT current_period_end FROM subscriptions WHERE organization_id=${q(audit.org)}`)).getTime()).toBeGreaterThan(new Date(firstEnd).getTime());
    await operation.selectOption('grant');
    await page.getByLabel('Conceder licença permanente').check();
    await reason.fill('Concessão permanente para teste isolado');
    await confirm.click();await success();
    expect(await audit.query(`SELECT license_is_permanent AND current_period_end IS NULL FROM subscriptions WHERE organization_id=${q(audit.org)}`)).toBe('t');
    await operation.selectOption('pause');await reason.fill('Suspensão de licença para regressão local');await confirm.click();await success();
    await page.goto('/dashboard');
    await expect(page.getByText('Licença aguardando regularização',{exact:true})).toBeVisible();
    const unavailable=await page.goto(`/agendar/${audit.slug}`);
    expect(unavailable?.status()).toBe(404);
    await page.goto(`/admin/licencas/${audit.org}`);
    await operation.selectOption('reactivate');await reason.fill('Reativação de licença preservada');await confirm.click();await success();
    await operation.selectOption('override');
    await page.getByRole('combobox',{name:'Recurso',exact:true}).selectOption('crm.customers');
    await page.getByLabel('Limite numérico',{exact:false}).fill('1');
    await reason.fill('Exceção de capacidade para teste');await confirm.click();await success();
    expect(await audit.query(`SELECT get_entitlement_limit(${q(audit.org)},'crm.customers')`)).toBe('1');
    await operation.selectOption('clear_override');await page.getByRole('combobox',{name:'Recurso',exact:true}).selectOption('crm.customers');
    await reason.fill('Remoção da exceção de capacidade');await confirm.click();await success();
    await operation.selectOption('payment');
    await page.getByLabel('Valor recebido (R$)').fill('99.90');
    await page.getByLabel('Data do pagamento').fill(localDate(new Date(Date.now()-86400000)));
    await page.getByLabel('Confirmo que o valor já foi recebido',{exact:false}).check();
    await reason.fill('Registro externo fictício em banco isolado');await confirm.click();await success();
    expect(await audit.query(`SELECT count(*) FROM license_external_payments WHERE organization_id=${q(audit.org)}`)).toBe('1');
    expect(await audit.query(`SELECT count(*) FROM subscription_payment_events WHERE organization_id=${q(audit.org)}`)).toBe('0');
    await noPageOverflow(page);
    const operations=await audit.query(`SELECT json_agg(json_build_object('operation',operation,'actor',actor_user_id,'has_before',before_state IS NOT NULL,'has_after',after_state IS NOT NULL)) FROM license_admin_operations WHERE organization_id=${q(audit.org)}`);
    await info.attach('license-audit',{body:operations,contentType:'application/json'});
    await audit.query(`UPDATE platform_admins SET internal_role='support' WHERE user_id=${q(audit.owner)}`);
    await page.goto(`/admin/licencas/${audit.org}`);
    await expect(page.getByRole('heading',{name:'Administrar licença',exact:true})).toHaveCount(0);
    await expect(page.getByText('Seu papel permite consulta e suporte.',{exact:false})).toBeVisible();
  } finally {
    if(previous) await audit.query(`UPDATE platform_admins SET internal_role=${q(previous.internal_role)},is_active=${previous.is_active} WHERE user_id=${q(audit.owner)}`);
    else await audit.query(`DELETE FROM platform_admins WHERE user_id=${q(audit.owner)}`);
  }
});
