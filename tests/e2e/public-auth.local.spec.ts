import { test as browserTest } from "@playwright/test";
import { test, expect, q, noPageOverflow } from "../helpers/browser-audit";
import { addCalendarDays, businessDate } from "../../src/lib/business-date";

const carouselTest = browserTest.extend({
  page: async ({ page, baseURL }, runWithPage) => {
    const origin = new URL(baseURL!);
    browserTest.skip(!["127.0.0.1", "localhost"].includes(origin.hostname), "Requer prévia local.");
    await page.route("**/*", route => new URL(route.request().url()).origin === origin.origin
      ? route.continue()
      : route.abort());
    await runWithPage(page);
  },
});

test.use({ timezoneId: "America/Sao_Paulo" });
test.describe.configure({ timeout: 120000 });
for (const width of [1440, 390]) {
  test(`landing: seções, imagens, links externos e modal de agendamento (${width}px)`, async ({ page, audit }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/");
    await expect(page.locator("h1")).toBeVisible();
    for (const id of ["inicio", "barbeiros", "agendar", "produtos", "localizacao", "horarios", "instagram"]) await expect(page.locator("#" + id)).toHaveCount(1);
    const shortcuts = page.getByRole("navigation", { name: "Atalhos da página" });
    expect(await shortcuts.evaluate(nav => nav.scrollWidth <= nav.clientWidth)).toBe(true);
    if (width < 1024) {
      const menu = page.locator("header summary");
      const links = page.getByRole("navigation", { name: "Menu principal" });
      await expect(links).not.toBeVisible();
      await menu.click();
      await expect(links.getByRole("link", { name: "Agendar", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(links).not.toBeVisible();
      await expect(menu).toBeFocused();
      await menu.click();
      await links.getByRole("link", { name: "Horários", exact: true }).click();
      await expect(links).not.toBeVisible();
      await expect(page).toHaveURL(/#horarios$/);
    } else {
      await shortcuts.getByRole("link", { name: "Horários", exact: true }).click();
      await expect(page).toHaveURL(/#horarios$/);
    }
    const hours = page.getByRole("region", { name: "Horário de atendimento" });
    await expect(hours).toBeInViewport();
    await expect(hours).toContainText("9h às 19h");
    await expect(hours).toContainText("9h às 20h");
    await expect(hours).toContainText("Almoço às terças e quartas, das 12h às 13h.");
    await expect(page.locator("#barbeiros").getByText(/R\$\s+25,00/).first()).toBeVisible();
    await expect(page.locator("#produtos").getByText(/R\$\s+25,00/).first()).toBeVisible();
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

carouselTest("carrossel: passa pelos três cortes e permite pausar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const carousel = page.getByRole("region", { name: "Vídeos de cortes" });
  const controls = carousel.getByRole("group", { name: "Controles dos vídeos" });
  const video = carousel.locator("video");
  const frame = await carousel.boundingBox();
  expect(frame!.width / frame!.height).toBeCloseTo(9 / 16, 2);
  await expect(video).toHaveAttribute("src", "/hero-video.mp4");
  await expect(video).toHaveAttribute("src", "/hero-cuts/tesoura.mp4", { timeout: 10_000 });
  await expect(video).toHaveAttribute("src", "/hero-cuts/platinado.mp4", { timeout: 12_000 });
  await expect(controls).toHaveCSS("opacity", "0");
  await carousel.hover();
  await expect(controls).toHaveCSS("opacity", "1");
  await carousel.getByRole("button", { name: "Pausar vídeos" }).click();
  await expect.poll(() => video.evaluate(node => node instanceof HTMLVideoElement && node.paused)).toBe(true);
  await carousel.getByRole("button", { name: "Próximo vídeo" }).click();
  await expect(video).toHaveAttribute("src", "/hero-video.mp4");
  await expect.poll(() => video.evaluate(node => node instanceof HTMLVideoElement && node.paused)).toBe(true);
  await page.locator("h1").hover();
  await expect(controls).toHaveCSS("opacity", "0");
  await page.keyboard.press("Tab");
  await carousel.getByRole("button", { name: "Vídeo anterior" }).focus();
  await expect(controls).toHaveCSS("opacity", "1");
  await noPageOverflow(page);
});

carouselTest("carrossel móvel: inicia sem toque quando o vídeo entra na tela", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const carousel = page.getByRole("region", { name: "Vídeos de cortes" });
  const video = carousel.locator("video");
  const frame = await carousel.boundingBox();
  expect(frame!.width / frame!.height).toBeCloseTo(9 / 16, 2);
  await expect(video).toHaveCSS("object-fit", "contain");
  await expect.poll(() => video.evaluate(node => node instanceof HTMLVideoElement && node.autoplay && node.muted && !node.paused && node.currentTime > 0)).toBe(true);
  await noPageOverflow(page);
});

carouselTest.describe("carrossel em tela sensível ao toque", () => {
  carouselTest.use({ hasTouch: true, isMobile: true });

  carouselTest("carrossel móvel: inicia mesmo com pausa antiga e revela os controles ao tocar", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      if (window.top === window) localStorage.setItem("barber-on:video-autoplay", "off");
    });
    await page.goto("/");
    const carousel = page.getByRole("region", { name: "Vídeos de cortes" });
    const controls = carousel.getByRole("group", { name: "Controles dos vídeos" });
    const video = carousel.locator("video");
    await expect(controls).toHaveCSS("opacity", "0");
    await expect.poll(() => video.evaluate(node => node instanceof HTMLVideoElement && node.autoplay && node.muted && !node.paused && node.currentTime > 0)).toBe(true);

    await video.tap();
    await expect(controls).toHaveCSS("opacity", "1");
    await carousel.getByRole("button", { name: "Pausar vídeos" }).tap();
    await carousel.getByRole("button", { name: "Corte platinado" }).tap();
    await expect(video).toHaveAttribute("src", "/hero-cuts/platinado.mp4");
    await expect.poll(() => video.evaluate(node => node instanceof HTMLVideoElement && node.paused)).toBe(true);

    await page.touchscreen.tap(5, 400);
    await expect(controls).toHaveCSS("opacity", "0");
    await video.tap();
    await expect(controls).toHaveCSS("opacity", "1");
    await carousel.getByRole("button", { name: "Reproduzir vídeos" }).tap();
    await expect.poll(() => video.evaluate(node => node instanceof HTMLVideoElement ? node.currentTime : 0)).toBeGreaterThan(0);
    await expect(controls).toHaveCSS("opacity", "0", { timeout: 6_000 });

    await video.tap();
    await carousel.getByRole("button", { name: "Pausar vídeos" }).tap();
    await expect.poll(() => video.evaluate(node => node instanceof HTMLVideoElement && node.paused)).toBe(true);
    await page.reload();
    await expect.poll(() => video.evaluate(node => node instanceof HTMLVideoElement && node.autoplay && node.muted && !node.paused && node.currentTime > 0)).toBe(true);
    await noPageOverflow(page);
  });
});

carouselTest("carrossel: mostra o botão de reprodução se o navegador bloquear o autoplay", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const nativePlay = HTMLMediaElement.prototype.play;
    let gesture = false;
    document.addEventListener("click", () => { gesture = true; }, { capture: true, once: true });
    HTMLMediaElement.prototype.play = function () {
      return gesture ? nativePlay.call(this) : Promise.reject(new DOMException("Autoplay blocked", "NotAllowedError"));
    };
  });

  await page.goto("/");
  const carousel = page.getByRole("region", { name: "Vídeos de cortes" });
  await expect(carousel.getByRole("group", { name: "Controles dos vídeos" })).toHaveCSS("opacity", "1");
  await carousel.getByRole("button", { name: "Reproduzir vídeos" }).click();
  await expect.poll(() => carousel.locator("video").evaluate(node =>
    node instanceof HTMLVideoElement && node.muted && !node.paused && node.currentTime > 0
  )).toBe(true);
});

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

test("cadastro: valida campos e cria organização que aguarda concessão de licença", async ({ page, audit }) => {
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
    await expect(page.getByText("Licença aguardando regularização", { exact: true })).toBeVisible();
    expect(await audit.query(`SELECT m.role||':'||m.status||':'||coalesce(s.status,'sem-licenca') FROM memberships m JOIN auth.users u ON u.id=m.user_id LEFT JOIN subscriptions s ON s.organization_id=m.organization_id WHERE u.email=${q(email)}`)).toBe("OWNER:active:sem-licenca");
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
  const customerName = "Cliente público " + audit.marker;
  const customerEmail = `reserva-${audit.marker}@example.invalid`;
  await page.getByPlaceholder("Seu nome", { exact: true }).fill(customerName);
  await page.getByPlaceholder("seu@email.com").fill(customerEmail);
  const booking = `organization_id=${q(audit.org)} AND customer_name=${q(customerName)}`;
  const phone = page.getByRole("textbox", { name: "Telefone / WhatsApp *", exact: true });
  const submit = page.getByRole("button", { name: /Confirmar Agendamento/i });
  await phone.fill("99999-9999");
  await submit.click();
  await expect(page.getByText("Informe um telefone válido com DDD.")).toBeVisible();
  expect(await audit.query(`SELECT count(*) FROM public_bookings WHERE ${booking}`)).toBe("0");
  await phone.fill("(82) 99999-0002");
  const consent = page.getByRole("checkbox", { name: /Aceito receber a confirmação/ });
  await expect(consent).not.toBeChecked();
  await consent.check();
  await submit.click();
  await expect(page.getByText(/Agendamento (realizado|confirmado|solicitado)/i).first()).toBeVisible();
  expect(await audit.query(`SELECT whatsapp_notifications_opt_in FROM public_bookings WHERE ${booking}`)).toBe("t");
  expect(await audit.query(`SELECT customer_phone FROM public_bookings WHERE ${booking}`)).toBe("82999990002");
  const agendaId = await audit.query(`SELECT calendar_event_id FROM public_bookings WHERE ${booking}`);
  await audit.login();
  await page.goto("/dashboard/agenda");
  const appointment = page.locator(`a[href="/dashboard/agenda/${agendaId}"]`);
  await expect(appointment.getByText(customerName, { exact: true })).toBeVisible();
  await appointment.click();
  const contact = page.getByRole("heading", { name: "Cliente", exact: true }).locator("..");
  await expect(contact.getByText(customerName, { exact: true })).toBeVisible();
  await expect(contact.getByText("82999990002", { exact: true })).toBeVisible();
  await expect(contact.getByText(customerEmail, { exact: true })).toBeVisible();
  const revoke = page.getByRole("button", { name: "Desativar avisos desta reserva" });
  await expect(revoke).toBeVisible();
  await revoke.click();
  await expect.poll(() => audit.query(`SELECT whatsapp_notifications_opt_in FROM public_bookings WHERE ${booking}`)).toBe("f");
});

test("agenda pública reserva sem confirmar automaticamente e mantém o horário da barbearia", async ({ page, audit, baseURL }, info) => {
  const visitor = await page.context().browser()!.newContext({ timezoneId: "UTC" });
  const bookingPage = await visitor.newPage();
  await visitor.route("**/*", (route) => {
    const target = new URL(route.request().url());
    return target.origin === new URL(baseURL!).origin ? route.continue() : route.abort();
  });
  const date = addCalendarDays(businessDate(), 3);
  const name = `Reserva aguardando confirmação ${audit.marker}`;
  const lookup = `organization_id=${q(audit.org)} AND customer_name=${q(name)}`;

  try {
    await audit.login();
    await page.goto("/dashboard/agenda-publica");
    await page.getByRole("checkbox", { name: "Confirmar automaticamente" }).uncheck();
    await page.getByRole("button", { name: "Salvar Configurações", exact: true }).click();
    await expect(page.getByRole("button", { name: "Salvar Configurações", exact: true })).toBeEnabled();

    const url = new URL(`/agendar/${audit.slug}`, baseURL).href;
    const chooseProfessional = async () => {
      await bookingPage.goto(url);
      await bookingPage.getByRole("button", { name: new RegExp(`Corte QA ${audit.marker}`) }).click();
      await bookingPage.getByRole("button", { name: /Barbeiro de Teste 1/ }).click();
      await bookingPage.locator('input[type="date"]').fill(date);
      return bookingPage.getByRole("button", { name: "09:00", exact: true });
    };
    const firstSlot = await chooseProfessional();
    await expect(firstSlot).toBeVisible();
    await firstSlot.click();
    const dateInput = bookingPage.locator('input[type="date"]');
    const continueButton = bookingPage.getByRole("button", { name: "Continuar", exact: true });
    await dateInput.fill(addCalendarDays(date, 1));
    await expect(continueButton).toBeDisabled();
    await dateInput.fill(date);
    await bookingPage.getByRole("button", { name: "09:00", exact: true }).click();
    await continueButton.click();
    await bookingPage.getByPlaceholder("Seu nome", { exact: true }).fill(name);
    await bookingPage.getByRole("textbox", { name: "Telefone / WhatsApp *", exact: true }).fill("(82) 99999-0173");
    await bookingPage.getByRole("button", { name: /Confirmar Agendamento/i }).click();
    await expect(bookingPage.getByRole("heading", { name: "Agendamento Solicitado!" })).toBeVisible();
    await expect(bookingPage.getByText("Horário:", { exact: true }).locator("..")).toContainText("09:00");

    const state = () => audit.query(`SELECT b.status||':'||e.status||':'||(b.confirmed_at IS NOT NULL) FROM public_bookings b JOIN calendar_events e ON e.id=b.calendar_event_id WHERE b.${lookup}`);
    expect(await state()).toBe("pending:scheduled:false");
    const event = await audit.query(`SELECT calendar_event_id FROM public_bookings WHERE ${lookup}`);
    await page.goto(`/dashboard/agenda/${event}`);
    await page.getByRole("button", { name: "Confirmado", exact: true }).click();
    await expect(page.getByText("Confirmado em", { exact: true })).toBeVisible();
    expect(await state()).toBe("confirmed:confirmed:true");
    await page.getByRole("button", { name: "Cancelar agendamento", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Cancelar agendamento" });
    await dialog.getByLabel("Motivo do cancelamento *", { exact: true }).fill("Cliente desistiu");
    await dialog.getByRole("button", { name: "Confirmar cancelamento" }).click();
    await expect(dialog).toBeHidden();
    expect(await state()).toBe("cancelled:cancelled:true");
    await expect(await chooseProfessional()).toBeVisible();
    await info.attach("booking-lifecycle", { body: "Solicitação pendente, confirmação manual, cancelamento e vaga liberada.", contentType: "text/plain" });
  } finally {
    await visitor.close();
  }
});

test("landing: conclui reserva pelo modal e registra o horário na agenda da barbearia", async ({ page, audit, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const org = await audit.query("SELECT id FROM organizations WHERE slug='barber-on-local'");
  expect(org).toMatch(/^[a-f0-9-]{36}$/);
  const name = "Reserva landing QA " + audit.marker;
  const match = `organization_id=${q(org)} AND customer_name=${q(name)}`;
  const autoConfirm = await audit.query(`SELECT auto_confirm FROM barbershop_settings WHERE organization_id=${q(org)}`);
  expect(["t", "f"]).toContain(autoConfirm);
  try {
    await audit.query(`UPDATE barbershop_settings SET auto_confirm=true WHERE organization_id=${q(org)}`);
    await page.goto("/");
    await expect(async () => {
      await page.locator("#agendar").getByRole("button", { name: /Corte masculino/ }).first().click();
      await expect(page.getByRole("dialog", { name: "Agendar horário" })).toBeVisible({ timeout: 800 });
    }).toPass({ timeout: 18000 });
    const dialog = page.getByRole("dialog", { name: "Agendar horário" });
    await dialog.getByText("Dia:", { exact: true }).locator("..").getByRole("button").nth(2).click();
    await dialog.getByRole("button", { name: /^\d{2}:\d{2}$/ }).first().click();
    await dialog.getByRole("button", { name: "Continuar", exact: true }).click();
    await dialog.getByRole("button", { name: "Continuar", exact: true }).click();
    const customer = dialog.getByRole("textbox", { name: "Seu Nome", exact: true });
    const phone = dialog.getByRole("textbox", { name: "Telefone", exact: true });
    const submit = dialog.getByRole("button", { name: "Agendar", exact: true });
    await customer.fill(name);
    await phone.fill("99999-9999");
    await submit.click();
    await expect(dialog.getByRole("alert")).toHaveText("Informe um telefone válido com DDD.");
    expect(await audit.query(`SELECT count(*) FROM public_bookings WHERE ${match}`)).toBe("0");
    await phone.fill("(82) 99999-0264");
    await customer.fill("X");
    await submit.click();
    await expect(dialog.getByRole("alert")).toHaveText("Informe um nome com 2 a 100 caracteres.");
    await customer.fill(name);
    await dialog.getByRole("checkbox", { name: /O horário é para outra pessoa/ }).check();
    await submit.click();
    const confirmation = page.getByRole("dialog", { name: "Agendamento Confirmado!" });
    await expect(confirmation.getByRole("heading")).toBeInViewport();
    await expect(confirmation.getByRole("heading")).toBeFocused();
    for (const detail of [name, "(82) 99999-0264", "Corte masculino", "Profissional", "30 min", "R$ 35,00", "Referência"]) {
      await expect(confirmation).toContainText(detail);
    }
    await expect(confirmation).not.toContainText("Consulte a barbearia");
    await noPageOverflow(page);
    await confirmation.getByRole("button", { name: "Concluir", exact: true }).click();
    await expect(confirmation).toBeHidden();
    expect(await audit.query(`SELECT b.status||':'||e.origin||':'||e.total_price||':'||b.whatsapp_notifications_opt_in||':'||b.customer_phone||':'||(e.customer_id IS NULL) FROM
      (SELECT * FROM public_bookings WHERE ${match}) b
      JOIN calendar_events e ON e.id=b.calendar_event_id AND e.organization_id=b.organization_id`)).toBe("confirmed:landing_page:35.00:false:82999990264:true");
    const agendaId = await audit.query(`SELECT calendar_event_id FROM public_bookings WHERE ${match}`);
    await audit.login();
    await page.goto(`/dashboard/agenda/${agendaId}`);
    await expect(page.getByText("82999990264", { exact: true })).toHaveCount(0);
    await page.context().addCookies([{ name: "barber_active_org", value: org, url: baseURL!, sameSite: "Lax" }]);
    await page.goto(`/dashboard/agenda/${agendaId}`);
    const contact = page.getByRole("heading", { name: "Cliente", exact: true }).locator("..");
    await expect(contact.getByText(name, { exact: true })).toBeVisible();
    await expect(contact.getByText("82999990264", { exact: true })).toBeVisible();
    await expect(page.getByText("Agendamento para outra pessoa", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Desativar avisos desta reserva" })).toHaveCount(0);
  } finally {
    await audit.query(`WITH removed AS (DELETE FROM public_bookings WHERE ${match} RETURNING calendar_event_id)
      DELETE FROM calendar_events WHERE organization_id=${q(org)} AND id IN (SELECT calendar_event_id FROM removed)`);
    await audit.query(`UPDATE barbershop_settings SET auto_confirm=${autoConfirm === "t"} WHERE organization_id=${q(org)}`);
  }
});

test("páginas públicas: slug inexistente, privacidade, termos e planos", async ({ page, audit }) => {
  const response = await page.goto("/agendar/nao-existe-" + audit.marker);
  expect(response?.status()).toBe(404);
  for (const route of ["/privacidade", "/termos", "/planos"]) {
    expect((await page.goto(route))?.status()).toBe(200);
    await expect(page.locator("h1")).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "Pro", exact: true })).toBeVisible();
});

test("monitoramento local verifica banco e autenticação com sessão anônima", async ({ page, audit }) => {
  expect(audit.org).toBeTruthy();
  const response = await page.request.get("/api/health");
  expect(response.status()).toBe(200);
  const { checks } = await response.json();
  for (const service of [checks.database, checks.auth]) {
    expect(["up", "slow"]).toContain(service.status);
    expect(service).not.toHaveProperty("error");
  }
});

test("catálogo público mostra a versão publicada de planos globais", async ({ page, audit }) => {
  const visible = `Plano publicado ${audit.marker}`, hidden = `Plano privado ${audit.marker}`;
  const current = await audit.query(`INSERT INTO subscription_plans(name,slug) VALUES(${q(visible)},${q("public-" + audit.marker)}) RETURNING id`);
  try {
    const privatePlan = await audit.query(`INSERT INTO subscription_plans(organization_id,name,slug,price) VALUES(${q(audit.org)},${q(hidden)},${q("private-" + audit.marker)},10) RETURNING id`);
    await audit.query(`INSERT INTO subscription_plan_versions(plan_id,version,monthly_price,annual_price,published_at) VALUES(${q(current)},1,21.50,258,now()),(${q(current)},2,654.32,7851.84,now()+interval '1 day'),(${q(privatePlan)},1,199,2388,now())`);
    expect((await page.goto("/planos"))?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: visible, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: hidden, exact: true })).toHaveCount(0);
    await expect(page.getByText(/21,50/).first()).toBeVisible();
    await expect(page.getByText(/654,32/)).toHaveCount(0);
  } finally {
    await audit.query(`DELETE FROM subscription_plans WHERE id=${q(current)}`);
  }
});
