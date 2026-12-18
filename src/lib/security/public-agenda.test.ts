import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BarbershopSettings } from "@/types/booking";
const mock = vi.hoisted(() => ({ save: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mock.refresh }) }));
vi.mock("@/app/dashboard/bloqueios/actions", () => ({ upsertBarbershopSettings: mock.save }));
import { PublicAgendaManager } from "@/app/dashboard/agenda-publica/_components/public-agenda-manager";
function element(publicPageHref = "/agendar/slug-publico") {
  return createElement(PublicAgendaManager, {
    settings: { min_advance_hours: 0, shop_name: "Barbearia local" } as BarbershopSettings,
    services: [],
    barbers: [],
    publicPageHref,
  });
}
beforeEach(() => {
  mock.save.mockReset();
  mock.save.mockResolvedValue(undefined);
  mock.refresh.mockReset();
});
afterEach(cleanup);
it("hydrates another organization's booking link without a server/client mismatch", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  container.innerHTML = renderToString(element());
  expect(container.textContent).not.toContain("https://seusite.com");
  const recoverable = vi.fn();
  let root: Root | undefined;
  try {
    await act(async () => {
      root = hydrateRoot(container, element(), { onRecoverableError: recoverable });
    });
    expect(recoverable).not.toHaveBeenCalled();
    expect(container.textContent).toContain(window.location.origin + "/agendar/slug-publico");
  } finally {
    await act(async () => root?.unmount());
    container.remove();
  }
});
it("displays, opens and copies the public landing address from the local dashboard", async () => {
  const url = "https://barber-on-studio.vercel.app";
  const writeText = vi.fn().mockResolvedValue(undefined);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    render(element(url));
    expect(screen.getByText(url, { exact: true })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Abrir" }).getAttribute("href")).toBe(url);
    fireEvent.click(screen.getByRole("button", { name: "Copiar" }));
    expect(await screen.findByRole("button", { name: "Copiado!" })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(url);
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
it("preserves zero hours of advance notice when saving", async () => {
  render(element());
  fireEvent.click(screen.getByRole("button", { name: "Salvar Configurações" }));
  await waitFor(() => expect(mock.save).toHaveBeenCalled());
  expect(mock.save.mock.calls[0][0].min_advance_hours).toBe(0);
});
