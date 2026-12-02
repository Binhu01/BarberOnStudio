// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

type WorkerEvent = {
  request: Request;
  respondWith: (response: Promise<Response>) => void;
  waitUntil: (promise: Promise<unknown>) => void;
};

function worker() {
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  const cache = { match: vi.fn(), put: vi.fn(), addAll: vi.fn() };
  const caches = {
    open: vi.fn(async () => cache),
    keys: vi.fn(async () => ["barberon-v2-logo", "barberon-v3-static-only"]),
    delete: vi.fn(async () => true),
  };
  const fetch = vi.fn(async () => new Response("public file"));
  runInNewContext(readFileSync("public/sw.js", "utf8"), {
    self: {
      location: { origin: "https://barber.test" },
      addEventListener: (name: string, listener: (event: WorkerEvent) => void) =>
        listeners.set(name, listener),
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn() },
    },
    caches,
    fetch,
    URL,
  });
  function event(path: string, init?: RequestInit) {
    const value = {
      request: new Request(new URL(path, "https://barber.test"), init),
      respondWith: vi.fn<(response: Promise<Response>) => void>(),
      waitUntil: vi.fn<(promise: Promise<unknown>) => void>(),
    };
    return value;
  }
  return { listeners, cache, caches, fetch, event };
}

it("does not intercept private pages, API responses, RSC or navigation", () => {
  const w = worker();
  for (const path of [
    "/",
    "/login",
    "/dashboard",
    "/dashboard/clientes",
    "/dashboard?_rsc=abc",
    "/api/customer",
    "/admin",
  ]) {
    const event = w.event(path);
    w.listeners.get("fetch")!(event);
    expect(event.respondWith).not.toHaveBeenCalled();
  }
  const navigation = w.event("/icon-192.png");
  Object.defineProperty(navigation.request, "mode", { value: "navigate" });
  w.listeners.get("fetch")!(navigation);
  expect(navigation.respondWith).not.toHaveBeenCalled();
  expect(w.caches.open).not.toHaveBeenCalled();
});

it("does not intercept external requests or mutations", () => {
  const w = worker();
  for (const event of [
    w.event("https://other.test/icon-192.png"),
    w.event("/icon-192.png", { method: "POST" }),
  ]) {
    w.listeners.get("fetch")!(event);
    expect(event.respondWith).not.toHaveBeenCalled();
  }
});

it("serves cached static files and stores successful public static responses", async () => {
  const w = worker();
  const cached = new Response("cached icon");
  w.cache.match.mockResolvedValueOnce(cached);
  const hit = w.event("/icon-192.png");
  w.listeners.get("fetch")!(hit);
  expect(await hit.respondWith.mock.calls[0][0]).toBe(cached);
  expect(w.fetch).not.toHaveBeenCalled();
  const miss = w.event("/_next/static/chunk.js");
  w.listeners.get("fetch")!(miss);
  expect((await miss.respondWith.mock.calls[0][0]).ok).toBe(true);
  expect(w.cache.put).toHaveBeenCalledOnce();
});

it("does not store responses marked private or no-store, or errors", async () => {
  const w = worker();
  for (const response of [
    new Response("private", { headers: { "cache-control": "private, max-age=0" } }),
    new Response("secret", { headers: { "cache-control": "no-store" } }),
    new Response("error", { status: 500 }),
  ]) {
    w.fetch.mockResolvedValueOnce(response);
    const event = w.event("/icon-192.png");
    w.listeners.get("fetch")!(event);
    await event.respondWith.mock.calls[0][0];
  }
  expect(w.cache.put).not.toHaveBeenCalled();
});

it("removes the old cache and precaches only public static files", async () => {
  const w = worker();
  const activate = w.event("/");
  w.listeners.get("activate")!(activate);
  await activate.waitUntil.mock.calls[0][0];
  expect(w.caches.delete).toHaveBeenCalledExactlyOnceWith("barberon-v2-logo");
  const install = w.event("/");
  w.listeners.get("install")!(install);
  await install.waitUntil.mock.calls[0][0];
  expect(w.cache.addAll.mock.calls[0][0]).toEqual([
    "/manifest.json",
    "/icon-192.png",
    "/icon-512.png",
    "/favicon.ico",
  ]);
});
