import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
 testDir: './tests/e2e',
 timeout: 30 * 1000,
 expect: {
 timeout: 5000,
 },
 fullyParallel: true,
 forbidOnly: !!process.env.CI,
 retries: process.env.CI ? 2 : 0,
 workers: process.env.CI ? 1 : undefined,
 reporter: process.env.CI ? 'line' : 'list',
 outputDir: process.env.PLAYWRIGHT_OUTPUT_DIR ?? '.test-artifacts/playwright',
 use: {
 baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
 launchOptions: process.env.PLAYWRIGHT_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH} : {},
 trace: 'on-first-retry',
 screenshot: 'only-on-failure',
 },
 projects: [
 {
 name: 'chromium',
 use: { ...devices['Desktop Chrome'] },
 },
 ],
 webServer: {
 command: process.env.BARBER_LOCAL_E2E === '1' ? 'npm run local:dev' : 'npm run dev',
 port: 3000,
 timeout: 120 * 1000,
 reuseExistingServer: !process.env.CI,
 },
});
