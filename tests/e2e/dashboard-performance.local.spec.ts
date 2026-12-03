import { readFile, mkdir, writeFile } from "node:fs/promises";
import { test, expect } from "../helpers/browser-audit";
import type { Request } from "@playwright/test";

test.skip(process.env.BARBER_LOCAL_PERF !== "1", "Benchmark optativo, somente localhost com banco real isolado.");
test.describe.configure({ timeout: 1_200_000 });

const profiles = [
  { name: "desktop-fast", width: 1440, latency: 20, download: 5_000_000, upload: 2_000_000, cpu: 1 },
  { name: "mobile-fast", width: 390, latency: 20, download: 5_000_000, upload: 2_000_000, cpu: 1 },
  { name: "desktop-mobile-network", width: 1440, latency: 150, download: 200_000, upload: 90_000, cpu: 1 },
  { name: "mobile-slow", width: 390, latency: 150, download: 200_000, upload: 90_000, cpu: 4 },
];

type Sample = {
  route: string; label: string; iteration: number; cache: "cold-router" | "warm-router";
  feedbackMs: number | null; contentMs: number; browserRequests: number; serverIds: string[];
  layoutPreserved: boolean; overflow: boolean; error?: string;
};
type FetchSpan = { id?: string; route?: string; path: string; durationMs: number; prefetch?: boolean };

for (const profile of profiles) {
  test(`navegação medida: ${profile.name}`, async ({ page, audit }, info) => {
    test.skip(!!process.env.BARBER_PERF_PROFILE && process.env.BARBER_PERF_PROFILE !== profile.name);
    const stage = process.env.BARBER_PERF_STAGE ?? "before";
    if (!/^[a-z-]+$/.test(stage)) throw new Error("Identificador de medição inválido");
    const repeats = Number(process.env.BARBER_PERF_REPEATS ?? 3);
    if (!Number.isInteger(repeats) || repeats < 1 || repeats > 5) throw new Error("Repetições inválidas");
    const source = await readFile("src/app/dashboard/shell.tsx", "utf8");
    let routes = [...new Set([...source.matchAll(/href:\s*"(\/dashboard[^"]*)"/g)].map(match => match[1]))];
    routes = [...routes.filter(route => route !== "/dashboard"), "/dashboard"];
    if (process.env.BARBER_PERF_LIMIT) routes = routes.slice(0, Number(process.env.BARBER_PERF_LIMIT));
    await page.setViewportSize({ width: profile.width, height: 1000 });
    page.setDefaultTimeout(12000);
    await audit.login();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: profile.latency, downloadThroughput: profile.download, uploadThroughput: profile.upload });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });

    const rows: Sample[] = [];
    let target = "", requestCount = 0, lastFinished = 0;
    const pending = new Set<unknown>(), serverIds = new Set<string>();
    page.on("request", request => {
      if (new URL(request.url()).pathname === target) { pending.add(request); requestCount++; }
    });
    const finished = (request: Request) => {
      if (pending.delete(request)) lastFinished = Date.now();
    };
    page.on("requestfinished", finished);
    page.on("requestfailed", finished);
    page.on("response", response => {
      if (new URL(response.url()).pathname === target) {
        const id = response.headers()["x-local-profile-id"];
        if (id) serverIds.add(id);
      }
    });
    const output = `.test-artifacts/finalization/performance/${stage}-${profile.name}.json`;
    await mkdir(".test-artifacts/finalization/performance", { recursive: true });
    const save = async () => writeFile(output, JSON.stringify({ stage, profile, repeats, scope: "Actual sidebar links; local production build with isolated PostgreSQL fixtures; no production mutations", samples: rows }, null, 2));
    const openSidebar = async () => {
      if (profile.width >= 768) return;
      const openMenu = page.getByRole("button", { name: "Abrir menu", exact: true });
      await expect(async () => {
        if (await openMenu.getAttribute("aria-expanded") !== "true") await openMenu.click({ timeout: 2000 });
        await expect(openMenu).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
      }).toPass({ intervals: [100, 200, 500], timeout: 15000 });
    };
    const expandSubmenus = async () => {
      for (const button of await page.locator("aside nav button").all()) {
        await expect(async () => {
          if (await button.locator("..").locator("a").count() === 0) await button.click();
          expect(await button.locator("..").locator("a").count()).toBeGreaterThan(0);
        }).toPass({ intervals: [100, 250, 500], timeout: 20000 });
      }
    };

    for (let iteration = 1; iteration <= repeats; iteration++) {
      await cdp.send("Network.clearBrowserCache");
      await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
      await expect(page.locator("main h1").first()).toBeVisible();
      await openSidebar();
      await expandSubmenus();
      for (const cache of ["cold-router", "warm-router"] as const) {
        for (const route of routes) {
          const row: Sample = { route, label: route, iteration, cache, feedbackMs: null, contentMs: 0, browserRequests: 0, serverIds: [], layoutPreserved: false, overflow: false };
          try {
            // Opening is idempotent; the navigation handler closes it after each click.
            await openSidebar();
            const link = page.locator(`aside nav a[href="${route}"]`).first();
            if (await link.count() === 0) await expandSubmenus();
            await link.scrollIntoViewIfNeeded();
            row.label = (await link.innerText()).trim();
            await page.evaluate(route => {
              const link = document.querySelector(`aside nav a[href="${CSS.escape(route)}"]`)!;
              const state = { route, start: 0, epoch: 0, feedback: null as number | null, aside: document.querySelector("aside"), observer: null as MutationObserver | null };
              (window as unknown as { __navigationMeasurement: typeof state }).__navigationMeasurement = state;
              const initialClass = link.className, title = document.querySelector("main h1")?.textContent;
              const clicked = (event: Event) => {
                if (!link.contains(event.target as Node)) return;
                document.removeEventListener("click", clicked, true);
                state.start = performance.now(); state.epoch = Date.now();
                state.observer = new MutationObserver(() => {
                  if (link.className !== initialClass || document.querySelector('[data-navigation-pending="true"],[data-dashboard-loading]') || document.querySelector("main h1")?.textContent !== title) {
                    state.observer?.disconnect();
                    requestAnimationFrame(() => { state.feedback = performance.now() - state.start; });
                  }
                });
                state.observer.observe(document.body, { subtree: true, attributes: true, childList: true, characterData: true });
              };
              document.addEventListener("click", clicked, true);
            }, route);
            target = route; requestCount = 0; lastFinished = 0; pending.clear(); serverIds.clear();
            await link.click();
            await expect(page).toHaveURL(new RegExp(route.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$"));
            await expect(page.locator("main h1").first()).toBeVisible();
            await expect(page.locator("[data-dashboard-loading]")).toHaveCount(0);
            let paint = await page.evaluate(() => new Promise<number>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(Date.now())))));
            await page.waitForTimeout(50); // Let mount effects start; excluded from timing when no work follows.
            await expect.poll(() => pending.size, { timeout: 15000 }).toBe(0);
            if (lastFinished > paint) paint = await page.evaluate(() => new Promise<number>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(Date.now())))));
            const measurement = await page.evaluate(() => {
              const state = (window as unknown as { __navigationMeasurement: { epoch: number; feedback: number | null; aside: Element | null; observer: MutationObserver | null } }).__navigationMeasurement;
              state.observer?.disconnect();
              return { epoch: state.epoch, feedback: state.feedback, same: state.aside === document.querySelector("aside"), overflow: document.documentElement.scrollWidth > innerWidth + 1 };
            });
            row.feedbackMs = measurement.feedback;
            row.contentMs = Math.max(paint, lastFinished) - measurement.epoch;
            row.layoutPreserved = measurement.same;
            row.overflow = measurement.overflow;
            row.browserRequests = requestCount; row.serverIds = [...serverIds];
          } catch (error) { row.error = error instanceof Error ? error.message : String(error); }
          rows.push(row); target = ""; await save();
        }
        console.log(`${stage} ${profile.name} ${cache} iteration ${iteration}: ${rows.length} samples`);
      }
    }
    let spans: FetchSpan[] = [];
    if (process.env.BARBER_PROFILE_LOG_PATH) spans = (await readFile(process.env.BARBER_PROFILE_LOG_PATH, "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line));
    const enriched = rows.map(row => {
      const calls = spans.filter(span => span.id && row.serverIds.includes(span.id));
      return { ...row, supabaseCalls: calls.length, authCalls: calls.filter(call => call.path.startsWith("/auth/")).length, databaseCalls: calls.filter(call => call.path.startsWith("/rest/")).length, supabaseTotalMs: calls.reduce((sum, call) => sum + call.durationMs, 0) };
    });
    await writeFile(output, JSON.stringify({ stage, profile, repeats, scope: "Local production build; real backend queries with isolated fixtures. Synthetic measurements are not production SLAs or field INP.", samples: enriched }, null, 2));
    await info.attach("navigation-performance", { body: JSON.stringify(enriched), contentType: "application/json" });
    expect(rows.filter(row => row.error)).toEqual([]);
    expect(rows.every(row => row.layoutPreserved)).toBe(true);
  });
}
