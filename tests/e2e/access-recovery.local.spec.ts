import { test, expect, q, noPageOverflow } from "../helpers/browser-audit";

test("conta com todos os vínculos suspensos permanece em regularização até a recuperação",async({page,audit})=>{
  const user=await audit.query(`SELECT id FROM auth.users WHERE email=${q(audit.credentials[2].email)}`);
  const memberships=JSON.parse(await audit.query(`SELECT coalesce(json_agg(json_build_object('id',id,'status',status)),'[]') FROM memberships WHERE user_id=${q(user)}`)) as Array<{id:string;status:string}>;
  expect(memberships.length).toBeGreaterThan(0);
  try {
    await audit.query(`UPDATE memberships SET status='suspended' WHERE user_id=${q(user)}`);
    await page.goto('/login');
    await page.getByLabel('E-mail',{exact:true}).fill(audit.credentials[2].email);
    await page.getByLabel('Senha',{exact:true}).fill(audit.credentials[2].password);
    await page.getByRole('button',{name:'Entrar',exact:true}).click();
    await expect(page).toHaveURL(/\/dashboard\/acesso-pendente$/);
    await expect(page.getByRole('heading',{name:'Acesso aguardando regularização'})).toBeVisible();
    await page.goto('/dashboard/onboarding');
    await expect(page).toHaveURL(/\/dashboard\/acesso-pendente$/);
    await page.getByRole('button',{name:'Verificar acesso novamente'}).click();
    await expect(page.getByRole('heading',{name:'Acesso aguardando regularização'})).toBeVisible();
    for(const membership of memberships) await audit.query(`UPDATE memberships SET status=${q(membership.status)} WHERE id=${q(membership.id)} AND user_id=${q(user)}`);
    await page.getByRole('button',{name:'Verificar acesso novamente'}).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  } finally {
    for(const membership of memberships) await audit.query(`UPDATE memberships SET status=${q(membership.status)} WHERE id=${q(membership.id)} AND user_id=${q(user)}`);
  }
});

test("troca de empresa no celular atualiza os dados e mantém a navegação utilizável",async({page,audit})=>{
  await page.setViewportSize({width:390,height:844});
  await audit.login();
  await page.goto('/dashboard/clientes');
  await expect(page.getByText(`Cliente QA ${audit.marker}`,{exact:true}).first()).toBeVisible();
  const current=await audit.query(`SELECT name FROM organizations WHERE id=${q(audit.org)}`);
  const other=JSON.parse(await audit.query(`SELECT json_build_object('id',o.id,'name',o.name) FROM memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.user_id=${q(audit.owner)} AND m.status='active' AND m.organization_id<>${q(audit.org)} ORDER BY m.created_at,m.id LIMIT 1`)) as {id:string;name:string};
  await page.getByRole('button',{name:'Selecionar barbearia',exact:true}).click();
  await page.locator('#organization-options').getByRole('button',{name:other.name,exact:true}).click();
  await expect(page.getByRole('button',{name:'Selecionar barbearia',exact:true})).toContainText(other.name);
  await expect(page.getByText(`Cliente QA ${audit.marker}`,{exact:true})).toHaveCount(0);
  expect((await page.context().cookies()).find(cookie=>cookie.name==='barber_active_org')?.value).toBe(other.id);
  await page.getByRole('button',{name:'Selecionar barbearia',exact:true}).click();
  await page.locator('#organization-options').getByRole('button',{name:current,exact:true}).click();
  await expect(page.getByText(`Cliente QA ${audit.marker}`,{exact:true}).first()).toBeVisible();
  await noPageOverflow(page);
});
