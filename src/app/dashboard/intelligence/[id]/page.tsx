// This page uses dynamic server data

import { connection } from "next/server";
import Link from "next/link";
import { ArrowLeft, Sparkles } from "lucide-react";
import { ChatInterface } from "../_components/chat-interface";
import { getConversationById, getAiStatus } from "../actions";

export default async function ConversaPage(props: { params: Promise<{ id: string }> }) {
  // Opt out of static prerendering — required when cacheComponents: true
  await connection();
  const params = await props.params;
  const conversationId = params.id;

  const [status, conversation] = await Promise.all([
    getAiStatus(),
    getConversationById(conversationId),
  ]);

  if (!status || status.needs_setup) {
    return (
      <div className="space-y-6">
        <Link
          href="/dashboard/intelligence"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-barber-muted transition-colors hover:text-barber-gold"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </Link>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-8 text-center">
          <p className="text-sm text-amber-800">
            A inteligência artificial ainda não está disponível para esta barbearia.
          </p>
        </div>
      </div>
    );
  }

  // Verify conversation exists and belongs to user

  if (!conversation) {
    return (
      <div className="space-y-6">
        <Link
          href="/dashboard/intelligence"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-barber-muted transition-colors hover:text-barber-gold"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </Link>
        <div className="rounded-xl border border-red-200 bg-barber-error/10 p-8 text-center">
          <p className="text-sm text-red-800">Conversa não encontrada ou acesso negado.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href="/dashboard/intelligence"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-barber-muted transition-colors hover:text-barber-gold"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </Link>
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-barber-gold to-barber-cyan">
            <Sparkles className="h-3.5 w-3.5 text-white" />
          </div>
          <h1 className="font-display text-lg font-bold text-barber-white">
            {conversation.title || "Conversa"}
          </h1>
        </div>
      </div>

      {/* Chat Interface */}
      <ChatInterface key={conversationId} conversationId={conversationId} />
    </div>
  );
}
