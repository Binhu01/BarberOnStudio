import { mkdir, writeFile } from "node:fs/promises";
import { test, expect } from "../helpers/browser-audit";

test.skip(process.env.BARBER_LOCAL_PERF !== "1", "Medição optativa com banco local isolado.");
test.describe.configure({ timeout: 300_000 });
const profiles = [
  { name: "desktop-fast", width: 1440, latency: 20, download: 5_000_000, upload: 2_000_000, cpu: 1 },
  { name: "mobile-fast", width: 390, latency: 20, download: 5_000_000, upload: 2_000_000, cpu: 1 },
  { name: "desktop-mobile-network", width: 1440, latency: 150, download: 200_000, upload: 90_000, cpu: 1 },
  { name: "mobile-slow", width: 390, latency: 150, download: 200_000, upload: 90_000, cpu: 4 },
];

for (const profile of profiles) test(`carregamento inicial: ${profile.name}`, async ({ page, audit }) => {
  const stage = process.env.BARBER_PERF_STAGE ?? "before";
  if (!/^[a-z-]+$/.test(stage)) throw new Error("Identificador inválido");
  await page.setViewportSize({ width: profile.width, height: 1000 });
  await audit.login();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: profile.latency, downloadThroughput: profile.download, uploadThroughput: profile.upload });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
  await page.addInitScript(() => {
    const metrics = { lcp: null as number | null, cls: 0, windowStart: 0, lastShift: 0, windowScore: 0, interactions: {} as Record<number, number> };
    Object.assign(window, { __initialMetrics: metrics });
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) metrics.lcp = entry.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver(list => {
      for (const entry of list.getEntries() as Array<PerformanceEntry & { hadRecentInput: boolean; value: number }>) {
        if (entry.hadRecentInput) continue;
        if (entry.startTime - metrics.lastShift > 1000 || entry.startTime - metrics.windowStart > 5000) {
          metrics.windowScore = 0; metrics.windowStart = entry.startTime;
        }
        metrics.windowScore += entry.value; metrics.lastShift = entry.startTime;
        metrics.cls = Math.max(metrics.cls, metrics.windowScore);
      }
    }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver(list => {
      for (const entry of list.getEntries() as Array<PerformanceEntry & { interactionId: number }>) {
        if (entry.interactionId) metrics.interactions[entry.interactionId] = Math.max(metrics.interactions[entry.interactionId] ?? 0, entry.duration);
      }
    }).observe({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
  });
  const samples = [];
  for (let iteration = 1; iteration <= 3; iteration++) {
    await cdp.send("Network.clearBrowserCache");
    await page.goto("/dashboard", { waitUntil: "load" });
    await expect(page.locator("main h1").first()).toBeVisible();
    if (profile.width < 768) {
      await expect(async () => {
        if (await page.locator("aside").evaluate(el => el.classList.contains("-translate-x-full")))
          await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
        expect(await page.locator("aside").evaluate(el => el.classList.contains("-translate-x-full"))).toBe(false);
      }).toPass({ timeout: 20000 });
    }
    const submenu = page.locator("aside nav button").first();
    await expect(async () => {
      if (await submenu.locator("..").locator("a").count() === 0) await submenu.click();
      expect(await submenu.locator("..").locator("a").count()).toBeGreaterThan(0);
    }).toPass({ timeout: 20000 });
    const interactiveMs = await page.evaluate(() => performance.now());
    await submenu.click();
    await page.waitForTimeout(1000);
    const metrics = await page.evaluate(() => {
      const state = (window as unknown as { __initialMetrics: { lcp: number | null; cls: number; interactions: Record<number, number> } }).__initialMetrics;
      const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
      const interactions = Object.values(state.interactions).sort((a,b) => b-a);
      const scripts = performance.getEntriesByType("resource").filter(entry => (entry as PerformanceResourceTiming).initiatorType === "script") as PerformanceResourceTiming[];
      return { ttfbMs: navigation.responseStart - navigation.requestStart, lcpMs: state.lcp, cls: state.cls,
        syntheticInpMs: interactions.length ? interactions[Math.floor(interactions.length / 50)] : null,
        observedInteractions: interactions.length, scriptTransferBytes: scripts.reduce((sum, entry) => sum + entry.transferSize, 0),
        scriptEncodedBytes: scripts.reduce((sum, entry) => sum + entry.encodedBodySize, 0) };
    });
    samples.push({ iteration, interactiveMs, ...metrics });
  }
  await mkdir(".test-artifacts/finalization/performance", { recursive: true });
  await writeFile(`.test-artifacts/finalization/performance/${stage}-initial-${profile.name}.json`, JSON.stringify({ stage, profile,
    scope: "Three cold initial dashboard loads against isolated local PostgreSQL; synthetic lab interactions, not field INP. Null INP means no interaction observed above the 16ms threshold.", samples }, null, 2));
});
