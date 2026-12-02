import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: state.push, refresh: state.refresh }) }));
vi.mock("@/app/dashboard/tarefas/actions", () => ({ createTask: state.create, updateTask: state.update }));
import { TaskForm } from "@/app/dashboard/tarefas/_components/task-form";
beforeEach(() => {
  Object.values(state).forEach((mock) => mock.mockReset());
  state.create.mockResolvedValue({ id: "new" }); state.update.mockResolvedValue(undefined);
});
afterEach(cleanup);
it("updates an existing task instead of creating a duplicate when taskId is provided", async () => {
  render(createElement(TaskForm, { members: [], taskId: "existing", initialData: { title: "Atualizar agenda" } }));
  fireEvent.click(screen.getByRole("button", { name: /^Atualizar tarefa$/ }));
  await waitFor(() => expect(state.update).toHaveBeenCalledWith("existing", expect.objectContaining({ title: "Atualizar agenda" })));
  expect(state.create).not.toHaveBeenCalled();
  expect(state.push).toHaveBeenCalledWith("/dashboard/tarefas");
});
it("creates a new task when no taskId is provided", async () => {
  render(createElement(TaskForm, { members: [], initialData: { title: "Nova agenda" } }));
  fireEvent.click(screen.getByRole("button", { name: /^Criar tarefa$/ }));
  await waitFor(() => expect(state.create).toHaveBeenCalledWith(expect.objectContaining({ title: "Nova agenda" })));
  expect(state.update).not.toHaveBeenCalled();
});
