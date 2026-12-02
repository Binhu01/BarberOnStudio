import {test,expect} from '@playwright/test';
// Smoke tests never sign in to privileged accounts or mutate remote data.
test('Login is accessible',async({page})=>{await page.goto('/login');await expect(page.locator('input[type=email]')).toBeVisible();await expect(page.locator('input[type=password]')).toBeVisible();});
test('Dashboard requires authentication',async({page})=>{await page.goto('/dashboard');await expect(page).toHaveURL(/\/login$/);});
test('Public diagnostics disclose no data',async({request})=>{const response=await request.get('/api/diag');expect(response.status()).toBe(404);expect(await response.json()).toEqual({error:'Not found'});});

test('Landing renders locally',async({page})=>{await page.goto('/',{waitUntil:'domcontentloaded'});await expect(page.getByRole('navigation').first()).toBeVisible();await expect(page.getByRole('heading',{level:1})).toBeVisible();});
