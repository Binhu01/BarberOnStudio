import { test, expect, q, noPageOverflow } from "../helpers/browser-audit";

test.use({ timezoneId: "America/Sao_Paulo" });
test.describe.configure({ timeout: 120000 });
for (const width of [1440, 390]) {
  test(`landing: seções, imagens, links externos e modal de agendamento (${width}px)`, async ({ page, audit }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/");
    await expect(page.locator("h1")).toBeVisible();
    for (const id of ["inicio", "barbeiros", "agendar", "produtos", "localizacao", "instagram"]) await expect(page.locator("#" + id)).toHaveCount(1);
    const brokenImages = await page.locator("img").evaluateAll(images => images.filter(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth === 0).map(image => image.getAttribute("src")));
    expect(brokenImages).toEqual([]);
    await expect(page.getByRole("link", { name: "Ver no Google Maps" })).toHaveAttribute("href", /google\.com\/maps/);
    await expect(page.getByRole("link", { name: "@barberonstudio", exact: true })).toHaveAttribute("rel", /noopener/);
    await noPageOverflow(page);
    await page.locator("#agendar").getByRole("button", { name: /Corte masculino/ }).first().click();
    const dialog = page.getByRole("dialog", { name: "Agendar horário" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
    await info.attach("landing", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    expect(audit.org).toBeTruthy();
  });
}

test("login: validação, senha errada, sessão persistente, redirecionamento e saída", async ({ page, audit }) => {
  const email = 'login-' + audit.marker + '@barberon.local.test';
  const password = 'Qa-' + crypto.randomUUID();
  try {
    await page.goto('/cadastro');
    await page.getByLabel('Nome completo', {exact:true}).fill('Pessoa Login QA');
    await page.getByLabel('E-mail', {exact:true}).fill(email);
    await page.getByLabel('Senha', {exact:true}).fill(password);
    await page.getByLabel('Confirmar senha', {exact:true}).fill(password);
    await page.getByRole('button',{name:'Criar conta',exact:true}).click();
    await expect(page).toHaveURL(/\/dashboard\/onboarding$/);
    const user = await audit.query(`SELECT id FROM auth.users WHERE email=${q(email)}`);
    await audit.query(`INSERT INTO memberships(organization_id,user_id,role,status) VALUES(${q(audit.org)},${q(user)},'ADMIN','active')`);
    // Sign-out is global by default; this disposable user isolates the test.
    await page.context().clearCookies();
    await page.goto('/login');
    await page.getByRole('button', {name:'Entrar',exact:true}).click();
    await expect(page.getByText(/E-mail inválido/)).toBeVisible();
    await page.getByLabel('E-mail',{exact:true}).fill(email);
    await page.getByLabel('Senha',{exact:true}).fill('wrong-' + audit.marker);
    await page.getByRole('button',{name:'Entrar',exact:true}).click();
    await expect(page.getByText(/credenciais|credentials|inválid/i)).toBeVisible();
    await page.getByLabel('Senha',{exact:true}).fill(password);
    await page.getByRole('button',{name:'Entrar',exact:true}).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.reload(); await expect(page.locator('aside')).toHaveCount(1);
    await page.goto('/login'); await expect(page).toHaveURL(/\/dashboard$/);
    await page.getByRole('button',{name:/Sair/}).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/dashboard/clientes'); await expect(page).toHaveURL(/\/login$/);
  } finally { await audit.query(`DELETE FROM auth.users WHERE email=${q(email)}`); }
});

test("cadastro: valida campos, cria usuário e organização com plano inicial", async ({ page, audit }) => {
  const email = `signup-${audit.marker}@barberon.local.test`;
  try {
    await page.goto("/cadastro");
    await page.getByLabel("Nome completo", { exact: true }).fill("A");
    await page.getByLabel("E-mail", { exact: true }).fill(email);
    await page.getByLabel("Senha", { exact: true }).fill("123");
    await page.getByLabel("Confirmar senha", { exact: true }).fill("456");
    await page.getByRole("button", { name: "Criar conta", exact: true }).click();
    await expect(page.getByText(/pelo menos 2 caracteres/)).toBeVisible();
    await expect(page.getByText(/pelo menos 6 caracteres/)).toBeVisible();
    await expect(page.getByText("As senhas não coincidem")).toBeVisible();
    const password = "Qa-" + crypto.randomUUID();
    await page.getByLabel("Nome completo", { exact: true }).fill("Pessoa de Teste");
    await page.getByLabel("Senha", { exact: true }).fill(password);
    await page.getByLabel("Confirmar senha", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Criar conta", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard\/onboarding$/);
    await page.getByLabel("Nome da empresa", { exact: true }).fill("Cadastro QA " + audit.marker);
    await page.getByLabel("Identificador", { exact: true }).fill("signup-" + audit.marker);
    await page.getByRole("button", { name: "Criar organização", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(await audit.query(`SELECT m.role||':'||s.status FROM memberships m JOIN auth.users u ON u.id=m.user_id JOIN subscriptions s ON s.organization_id=m.organization_id WHERE u.email=${q(email)}`)).toBe("OWNER:active");
  } finally {
    await audit.query(`DELETE FROM organizations WHERE created_by IN(SELECT id FROM auth.users WHERE email=${q(email)}); DELETE FROM auth.users WHERE email=${q(email)}`);
  }
});

test("agendamento público: conclui reserva pelo endereço da barbearia e persiste dados", async ({ page, audit }) => {
  await page.goto("/agendar/" + audit.slug);
  await page.getByRole("button", { name: new RegExp("Corte QA " + audit.marker) }).click();
  await page.getByRole("button", { name: /Barbeiro de Teste 1/ }).click();
  const date = new Date(); date.setDate(date.getDate() + 3);
  const dateText = `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
  await page.locator('input[type="date"]').fill(dateText);
  const slots = page.getByRole("button", { name: /^\d{2}:\d{2}$/ });
  await expect(slots.first()).toBeVisible();
  await slots.first().click();
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await page.getByPlaceholder("Seu nome", { exact: true }).fill("Cliente público " + audit.marker);
  await page.getByPlaceholder("(11) 99999-9999", { exact: true }).fill("82999990002");
  await page.getByRole("button", { name: /Confirmar Agendamento/i }).click();
  await expect(page.getByText(/Agendamento (realizado|confirmado|solicitado)/i).first()).toBeVisible();
  expect(await audit.query(`SELECT count(*) FROM public_bookings WHERE organization_id=${q(audit.org)} AND customer_name=${q("Cliente público " + audit.marker)}`)).toBe("1");
});

test("páginas públicas: slug inexistente, privacidade, termos e planos", async ({ page, audit }) => {
  const response = await page.goto("/agendar/nao-existe-" + audit.marker);
  expect(response?.status()).toBe(404);
  for (const route of ["/privacidade", "/termos", "/planos"]) {
    expect((await page.goto(route))?.status()).toBe(200);
    await expect(page.locator("h1")).toBeVisible();
  }
});
