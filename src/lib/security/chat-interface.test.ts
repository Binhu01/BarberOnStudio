import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  create: vi.fn(),
  save: vi.fn(),
  get: vi.fn(),
  assistant: vi.fn(),
  replace: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mock.replace, push: vi.fn() }) }));
vi.mock("@/app/dashboard/intelligence/actions", () => ({
  createConversation: mock.create,
  saveUserMessage: mock.save,
  getMessages: mock.get,
  saveAssistantMessage: mock.assistant,
  deleteConversation: vi.fn(),
}));
import { ChatInterface } from "@/app/dashboard/intelligence/_components/chat-interface";
beforeEach(() => {
  for (const value of Object.values(mock)) value.mockReset();
  mock.create.mockResolvedValue({ id: "10000000-0000-4000-8000-000000000001" });
  mock.save.mockResolvedValue({ id: "10000000-0000-4000-8000-000000000002" });
  mock.get.mockResolvedValue([]);
  mock.fetch.mockResolvedValue(
    new Response(
      'data: {"type":"text_delta","content":"Resposta de teste"}\n\ndata: {"type":"done"}\n\ndata: [DONE]\n\n',
    ),
  );
  vi.stubGlobal("fetch", mock.fetch);
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function send() {
  fireEvent.change(screen.getByRole("textbox", { name: "Mensagem" }), {
    target: { value: "Pergunta de teste" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));
}
it("does not create or load a conversation while displaying an empty new chat", async () => {
  render(createElement(ChatInterface));
  await act(async () => {});
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.get).not.toHaveBeenCalled();
});
it("creates on first send and leaves assistant persistence to the streaming endpoint", async () => {
  render(createElement(ChatInterface));
  send();
  await waitFor(() => expect(mock.replace).toHaveBeenCalled());
  expect(mock.create).toHaveBeenCalledOnce();
  expect(mock.save).toHaveBeenCalledOnce();
  expect(mock.assistant).not.toHaveBeenCalled();
  expect(JSON.parse(mock.fetch.mock.calls[0][1].body)).toMatchObject({
    user_message_id: "10000000-0000-4000-8000-000000000002",
    message: "Pergunta de teste",
  });
});
it("keeps the current screen and reports a failed stream rather than treating it as completed", async () => {
  mock.fetch.mockResolvedValue(new Response('data: {"type":"error","error":"Falha simulada"}\n\n'));
  render(createElement(ChatInterface));
  send();
  await waitFor(() => expect(screen.getAllByText(/Falha simulada/).length).toBeGreaterThan(0));
  expect(mock.replace).not.toHaveBeenCalled();
  expect(mock.assistant).not.toHaveBeenCalled();
});
