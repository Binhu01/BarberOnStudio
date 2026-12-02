import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Opt-in only: these tests create and cancel their own appointments in local Supabase.
test.describe('Cancelamento pela lista de agendamentos', () => {
  test.skip(process.env.BARBER_LOCAL_E2E !== '1', 'Requer o Supabase funcional local e BARBER_LOCAL_E2E=1.');
  test.use({ timezoneId: 'America/Sao_Paulo' });

  for (const [index, viewport] of [{width:1440,height:1000},{width:390,height:844}].entries()) {
    test(`mantém a agenda ao digitar, desistir, remarcar e cancelar (${viewport.width}px)`, async ({page,baseURL}, testInfo) => {
      test.setTimeout(120000);
      const origin = new URL(baseURL!);
      expect(origin.protocol).toBe('http:');
      expect(['127.0.0.1','localhost']).toContain(origin.hostname);
      expect(origin.port).toBe('3000');
      const [login] = JSON.parse(await readFile('.test-artifacts/local-stack/credentials.json','utf8')) as {email:string;password:string}[];
      expect(login.email).toMatch(/@barberon\.local\.test$/);

      let localAuth = false;
      await page.route('**/auth/v1/token**', async route => {
        const url = new URL(route.request().url());
        if(url.protocol !== 'http:' || !['127.0.0.1','localhost'].includes(url.hostname) || url.port !== '54321') {
          await route.abort();
          throw new Error('O teste não permite autenticação em servidor remoto.');
        }
        localAuth = true;
        await route.continue();
      });
      await page.setViewportSize(viewport);
      await page.goto('/login');
      await page.getByLabel('E-mail',{exact:true}).fill(login.email);
      await page.getByLabel('Senha',{exact:true}).fill(login.password);
      await page.getByRole('button',{name:'Entrar',exact:true}).click();
      await expect(page).toHaveURL(/\/dashboard$/);
      expect(localAuth).toBe(true);

      // No existing user appointments are changed; each run creates its own record.
      const title = `Cancelamento local E2E ${viewport.width} ${Date.now()}`;
      const start = new Date();
      start.setDate(start.getDate()+2+index);
      start.setHours(15,start.getSeconds()%30,0,0);
      const end = new Date(start.getTime()+30*60000);
      const localDate = (date:Date) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}T${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`;
      await page.goto('/dashboard/agenda/novo');
      await page.getByLabel('Título *',{exact:true}).fill(title);
      await page.getByLabel('Início *',{exact:true}).fill(localDate(start));
      await page.getByLabel('Fim *',{exact:true}).fill(localDate(end));
      await page.getByRole('button',{name:'Criar agendamento',exact:true}).click();
      await expect(page).toHaveURL(/\/dashboard\/agenda$/);

      const row = page.getByRole('article').filter({has:page.getByRole('heading',{name:title,exact:true})});
      await expect(row).toBeVisible();
      const detail = await row.getByRole('link').getAttribute('href');
      await row.getByRole('link').click();
      await expect(page).toHaveURL(new URL(detail!,baseURL).href);
      await page.goBack();
      await expect(page).toHaveURL(/\/dashboard\/agenda$/);
      await expect(row).toBeVisible();
      const navigations:string[] = [];
      const documentRequests:string[] = [];
      page.on('framenavigated', frame => {if(frame === page.mainFrame())navigations.push(frame.url());});
      page.on('request', request => {if(request.isNavigationRequest() && request.frame() === page.mainFrame())documentRequests.push(request.url());});
      const reason = `Cancelamento de teste pela lista ${viewport.width}px`;

      await row.getByRole('button',{name:'Cancelar agendamento',exact:true}).click();
      const dialog = page.getByRole('dialog',{name:'Cancelar agendamento',exact:true});
      const input = dialog.getByLabel('Motivo do cancelamento *',{exact:true});
      await expect(input).toBeFocused();
      await input.click();
      await expect(page).toHaveURL(/\/dashboard\/agenda$/);
      await dialog.getByRole('button',{name:'Confirmar cancelamento',exact:true}).click();
      await expect(dialog.getByRole('alert')).toHaveText('Informe o motivo do cancelamento.');
      await input.fill(reason);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      await expect(input).toHaveValue(reason);
      await dialog.getByRole('button',{name:'Voltar',exact:true}).click();
      await expect(dialog).not.toBeVisible();
      await expect(row).toBeVisible();

      await row.getByRole('button',{name:'Remarcar agendamento',exact:true}).click();
      const reschedule = page.getByRole('dialog',{name:'Remarcar agendamento',exact:true});
      await reschedule.getByLabel('Nova data e horário de início *',{exact:true}).click();
      await expect(page).toHaveURL(/\/dashboard\/agenda$/);
      await page.keyboard.press('Escape');
      await expect(reschedule).not.toBeVisible();

      await row.getByRole('button',{name:'Cancelar agendamento',exact:true}).click();
      await expect(input).toHaveValue('');
      await input.fill(reason);
      await page.screenshot({path:testInfo.outputPath('cancelamento-na-agenda.png'),animations:'disabled'});
      await dialog.getByRole('button',{name:'Confirmar cancelamento',exact:true}).click();
      await expect(dialog).not.toBeVisible();
      await expect(row).toHaveCount(0);
      await expect(page).toHaveURL(/\/dashboard\/agenda$/);
      // Next may replace the current history entry while merging an RSC refresh.
      expect(navigations.every(url => new URL(url).pathname === '/dashboard/agenda')).toBe(true);
      expect(documentRequests).toEqual([]); // No full document reload.

      // Verify that the server persisted the cancellation reason.
      await page.goto(detail!);
      await expect(page.getByText(reason,{exact:true}).first()).toBeVisible();
      await page.reload();
      await expect(page.getByText(reason,{exact:true}).first()).toBeVisible();
    });
  }
});
