import { act, cleanup, render, waitFor } from "@testing-library/react";
import { createElement, useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  session: null as { user: { id: string } } | null,
  listener: undefined as
    | undefined
    | ((event: string, session: { user: { id: string } } | null) => void),
  pending: [] as ((value: { data: unknown[] | null; error: Error | null }) => void)[],
  clear: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => queryClient }));
vi.mock("../../../apps/mobile/src/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: mock.session }, error: null }),
      onAuthStateChange: (listener: typeof mock.listener) => {
        mock.listener = listener;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
    from: () => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      then(resolve: (value: unknown) => unknown) {
        return new Promise((done) => mock.pending.push(done)).then(resolve);
      },
    }),
  },
}));
import { AuthProvider, useAuth } from "../../../apps/mobile/src/contexts/auth-context";
const queryClient = { clear: mock.clear };
let current: ReturnType<typeof useAuth>;
function Probe() {
  const auth = useAuth();
  useEffect(() => {
    current = auth;
  }, [auth]);
  return null;
}
function mount() {
  render(createElement(AuthProvider, null, createElement(Probe)));
}
function emit(id: string | null) {
  mock.session = id ? { user: { id } } : null;
  mock.listener?.(id ? "SIGNED_IN" : "SIGNED_OUT", mock.session);
}
const member = (organization_id: string) => ({
  id: organization_id,
  organization_id,
  role: "EMPLOYEE",
  status: "active",
});
beforeEach(() => {
  mock.session = null;
  mock.listener = undefined;
  mock.pending = [];
  mock.clear.mockReset();
});
afterEach(cleanup);
it("ignores a membership response that arrives after logout", async () => {
  mount();
  await waitFor(() => expect(current.isLoading).toBe(false));
  act(() => emit("a"));
  await waitFor(() => expect(mock.pending).toHaveLength(1));
  act(() => emit(null));
  await act(async () => mock.pending.shift()!({ data: [member("org-a")], error: null }));
  expect(current.session).toBeNull();
  expect(current.memberships).toEqual([]);
  expect(current.activeOrgId).toBeNull();
  expect(current.isLoading).toBe(false);
});
it("clears cached data and the former organization when the account changes", async () => {
  mount();
  await waitFor(() => expect(current.isLoading).toBe(false));
  act(() => emit("a"));
  await waitFor(() => expect(mock.pending).toHaveLength(1));
  await act(async () => mock.pending.shift()!({ data: [member("org-a")], error: null }));
  expect(current.activeOrgId).toBe("org-a");
  mock.clear.mockClear();
  act(() => emit("b"));
  expect(mock.clear).toHaveBeenCalledOnce();
  expect(current.activeOrgId).toBeNull();
  await waitFor(() => expect(mock.pending).toHaveLength(1));
  await act(async () => mock.pending.shift()!({ data: [member("org-b")], error: null }));
  expect(current.activeOrgId).toBe("org-b");
  expect(() => current.setActiveOrg("org-a")).toThrow("indisponível");
});
it("exposes a membership failure and allows a successful retry", async () => {
  mount();
  await waitFor(() => expect(current.isLoading).toBe(false));
  act(() => emit("a"));
  await waitFor(() => expect(mock.pending).toHaveLength(1));
  await act(async () => mock.pending.shift()!({ data: null, error: new Error("offline") }));
  expect(current.authError).toContain("carregar");
  expect(current.isLoading).toBe(false);
  let retry: Promise<void>;
  act(() => {
    retry = current.reloadMemberships();
  });
  await waitFor(() => expect(mock.pending).toHaveLength(1));
  await act(async () => {
    mock.pending.shift()!({ data: [member("org-a")], error: null });
    await retry;
  });
  expect(current.authError).toBeNull();
  expect(current.activeOrgId).toBe("org-a");
});
