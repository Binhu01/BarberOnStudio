import { test, expect, q } from "../helpers/browser-audit";

test("destinatário aceita convite com o e-mail confirmado e entra na empresa indicada", async ({ page, audit }) => {
  await audit.login();
  await page.goto("/dashboard/equipe/convites");
  const recipient = audit.credentials[2];
  await page.getByLabel("E-mail", { exact: true }).fill(recipient.email);
  await page.getByLabel("Papel", { exact: true }).selectOption("EMPLOYEE");
  await page.getByRole("button", { name: "Gerar convite" }).click();
  const code = await page.getByLabel("Código do convite", { exact: true }).inputValue();
  await audit.login(2);
  await page.goto("/convite");
  await page.getByLabel("Código do convite").fill(code);
  await page.getByRole("button", { name: "Aceitar convite" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(await audit.query(`SELECT m.role||':'||m.status FROM memberships m JOIN auth.users u ON u.id=m.user_id WHERE m.organization_id=${q(audit.org)} AND u.email=${q(recipient.email)}`)).toBe("EMPLOYEE:active");
  expect((await page.context().cookies()).find(c => c.name === "barber_active_org")?.value).toBe(audit.org);
});

test("recupera senha pelo e-mail de teste local e entra com a nova senha", async ({ page, request, audit }) => {
  test.setTimeout(90000);
  const email = `recovery-${audit.marker}@barberon.local.test`;
  const first = "Qa-" + crypto.randomUUID(), next = "Qa-" + crypto.randomUUID();
  try {
    await page.goto("/cadastro");
    await page.getByLabel("Nome completo", { exact: true }).fill("Recuperação QA");
    await page.getByLabel("E-mail", { exact: true }).fill(email);
    await page.getByLabel("Senha", { exact: true }).fill(first);
    await page.getByLabel("Confirmar senha", { exact: true }).fill(first);
    await page.getByRole("button", { name: "Criar conta", exact: true }).click();
    await expect(page).toHaveURL(/\/onboarding$/);
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByRole("link", { name: "Esqueci minha senha" }).click();
    await expect(page).toHaveURL(/\/recuperar-senha$/);
    await expect(page.getByRole("heading", { name: "Recuperar senha", exact: true })).toBeVisible();
    await page.getByLabel("E-mail").fill(email);
    const recovery = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.origin === "http://127.0.0.1:54321" && url.pathname === "/auth/v1/recover" &&
        response.request().method() === "POST";
    }, { timeout: 12000 });
    await page.getByRole("button", { name: "Solicitar link" }).click();
    const response = await recovery;
    if (!response.ok()) {
      const failure = await response.json() as { error_code?: string; code?: string };
      throw new Error(`Auth local recusou a recuperação (HTTP ${response.status()}, código ${failure.error_code ?? failure.code ?? "indisponível"}).`);
    }
    await expect(page.getByRole("status")).toContainText("Abra-o neste mesmo navegador");
    const mailbox = "http://127.0.0.1:54324/api/v1";
    let messageId = "";
    await expect.poll(async () => {
      const res = await request.get(mailbox + "/search", { params: { query: "to:" + email } });
      const { messages } = await res.json();
      messageId = messages?.[0]?.ID ?? "";
      return Boolean(messageId);
    }).toBe(true);
    const message = await (await request.get(mailbox + "/message/" + messageId)).json();
    const href = String(message.HTML).match(/href="([^"]+\/auth\/v1\/verify[^"]+)"/i)?.[1];
    if (!href) throw new Error("A mensagem local não continha um link de recuperação.");
    const link = new URL(href.replaceAll("&amp;", "&"));
    if (link.origin !== "http://127.0.0.1:54321" || link.searchParams.get("type") !== "recovery") throw new Error("Destino de recuperação local divergente.");
    await page.goto(link.href);
    await expect(page).toHaveURL(/\/recuperar-senha\/nova$/);
    await page.getByLabel("Nova senha", { exact: true }).fill(next);
    await page.getByLabel("Confirmar nova senha").fill(next);
    await page.getByRole("button", { name: "Salvar nova senha" }).click();
    await expect(page.getByRole("status")).toContainText("Senha atualizada");
    await page.getByRole("link", { name: "Voltar ao login" }).click();
    await page.getByLabel("E-mail", { exact: true }).fill(email);
    await page.getByLabel("Senha", { exact: true }).fill(next);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page).toHaveURL(/\/onboarding$/);
  } finally {
    await audit.query(`DELETE FROM auth.users WHERE email=${q(email)}`);
  }
});
