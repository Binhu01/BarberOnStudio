import { NextRequest, NextResponse } from "next/server";
import { checkPermission } from "@/lib/permissions";
import { getActiveOrganization } from "@/lib/organizations";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { streamChatCompletion, isAiConfigured, type ChatMessage } from "@/lib/ai/provider";
import { AI_TOOLS, executeAiTool } from "@/lib/ai/tools";
import { reserveAiRequest } from "@/lib/ai/quota";

export const maxDuration = 60;
const chatInput = z.object({
  conversation_id: z.string().uuid(),
  user_message_id: z.string().uuid(),
  message: z.string().trim().min(1).max(12000),
});

export async function POST(request: NextRequest) {
  try {
    // 1. Auth check
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    const active = await getActiveOrganization();
    if (!active || !(await checkPermission("ai.view")) || !(await checkPermission("ai.manage")))
      return NextResponse.json({ error: "Acesso negado" }, { status: 403 });

    // 2. Config check
    if (!isAiConfigured()) {
      return NextResponse.json(
        { error: "A inteligência artificial não está disponível neste ambiente." },
        { status: 503 },
      );
    }

    // 3. Parse body
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > 65536)
      return NextResponse.json({ error: "Mensagem muito grande" }, { status: 413 });
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
    }
    const parsed = chatInput.safeParse(body);
    if (!parsed.success)
      return NextResponse.json({ error: "Conversa ou mensagem inválida" }, { status: 400 });
    const { conversation_id, user_message_id, message } = parsed.data;

    // 4. Verify conversation ownership + get org
    const { data: conv, error: convError } = await supabase
      .from("ai_conversations")
      .select("id, organization_id")
      .eq("id", conversation_id)
      .eq("user_id", user.id)
      .eq("organization_id", active.org.id)
      .single();

    if (convError || !conv) {
      return NextResponse.json({ error: "Conversa não encontrada" }, { status: 404 });
    }

    const orgId = conv.organization_id;
    const { data: userMessage, error: userMessageError } = await supabase
      .from("ai_messages")
      .select("id,content,created_at")
      .eq("id", user_message_id)
      .eq("conversation_id", conversation_id)
      .eq("organization_id", orgId)
      .eq("role", "user")
      .single();
    if (userMessageError || !userMessage || userMessage.content !== message)
      return NextResponse.json({ error: "Mensagem não encontrada" }, { status: 404 });

    // 5. Check quota
    const hasQuota = await reserveAiRequest(user_message_id);

    if (!hasQuota) {
      return NextResponse.json(
        { error: "Limite de uso da IA atingido ou mensagem já processada." },
        { status: 429 },
      );
    }

    // 6. Load conversation history
    const { data: messages, error: historyError } = await supabase
      .from("ai_messages")
      .select("role, content")
      .eq("conversation_id", conversation_id)
      .eq("organization_id", orgId)
      .neq("id", user_message_id)
      .lte("created_at", userMessage.created_at)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(50);

    if (historyError) throw new Error("Não foi possível carregar o histórico da conversa");
    const history: ChatMessage[] = [...(messages ?? [])]
      .reverse()
      .filter((m: Record<string, unknown>) => m.role === "user" || m.role === "assistant")
      .map((m: Record<string, unknown>) => ({
        role: m.role as "user" | "assistant",
        content: m.content as string,
      }));

    history.push({ role: "user", content: message });

    // 7. Stream response
    const encoder = new TextEncoder();
    let fullResponse = "";
    let iterationCount = 0;
    const MAX_ITERATIONS = 5;

    const stream = new ReadableStream({
      async start(controller) {
        const sendEvent = (data: unknown) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        };

        try {
          while (iterationCount < MAX_ITERATIONS) {
            iterationCount++;
            let turnText = "";
            let providerFailed = false;
            const pendingToolCalls: Array<{
              name: string;
              id: string;
              input: Record<string, unknown>;
            }> = [];

            await streamChatCompletion({
              messages: history,
              tools: AI_TOOLS,
              maxTokens: 4096,
              callbacks: {
                onTextDelta: (text) => {
                  turnText += text;
                  fullResponse += text;
                  sendEvent({ type: "text_delta", content: text });
                },
                onToolUse: (toolName, toolId, input) => {
                  pendingToolCalls.push({ name: toolName, id: toolId, input });
                  sendEvent({ type: "tool_use", tool_name: toolName, tool_arguments: input });
                },
                onDone: () => {},
                onError: () => { providerFailed = true; },
              },
            });

            if (providerFailed) throw new Error("Não foi possível obter a resposta da IA");
            if (pendingToolCalls.length === 0) break;

            const toolBlocks = pendingToolCalls.map(({ id, name, input }) => ({
              type: "tool_use" as const, id, name, input,
            }));
            history.push({
              role: "assistant",
              content: turnText ? [{ type: "text", text: turnText }, ...toolBlocks] : toolBlocks,
            });
            const results: Array<{ type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean }> = [];
            for (const tc of pendingToolCalls) {
              try {
                const { result } = await executeAiTool(tc.name, tc.input);
                sendEvent({ type: "tool_result", tool_name: tc.name, result });
                results.push({ type: "tool_result", tool_use_id: tc.id, content: JSON.stringify(result) });

                // Record tool usage
                await supabase.rpc("record_ai_usage", {
                  p_org_id: orgId,
                  p_user_id: user.id,
                  p_provider: "anthropic",
                  p_model: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514",
                  p_operation_type: "tool_call",
                });
              } catch {
                const error = "A ferramenta não conseguiu concluir a consulta.";
                results.push({ type: "tool_result", tool_use_id: tc.id, content: error, is_error: true });
              }
            }
            history.push({ role: "user", content: results });
          }

          // Save assistant message
          if (fullResponse.trim()) {
            const { error: saveError } = await supabase.from("ai_messages").insert({
              organization_id: orgId,
              conversation_id,
              role: "assistant",
              content: fullResponse,
              message_metadata: { iterations: iterationCount },
            });
            if (saveError) throw new Error("Não foi possível salvar a resposta da IA");

            await supabase
              .from("ai_conversations")
              .update({ updated_at: new Date().toISOString() })
              .eq("id", conversation_id);
          }

          // Record chat usage
          await supabase.rpc("record_ai_usage", {
            p_org_id: orgId,
            p_user_id: user.id,
            p_provider: "anthropic",
            p_model: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514",
            p_operation_type: "chat",
          });

          sendEvent({ type: "done" });
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Erro interno";
          sendEvent({ type: "error", error: msg });
          controller.close();
        }
      },
    });

    return new NextResponse(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro interno do servidor";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
