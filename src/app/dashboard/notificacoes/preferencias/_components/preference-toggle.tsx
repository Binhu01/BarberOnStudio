"use client";
import { useState } from "react";
import { updateNotificationPreference } from "../../../tarefas/actions";
import type { UpdateNotificationPrefsInput } from "@/types/tasks-calendar";

export function PreferenceToggle({ category, channel, enabled: initial, label }: UpdateNotificationPrefsInput & { label: string }) {
  const [enabled, setEnabled] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return <>
    <button type="button" role="switch" aria-label={label} aria-checked={enabled} disabled={pending}
      className={`relative inline-flex h-5 w-9 items-center rounded-full ${enabled ? "bg-barber-gold" : "bg-barber-border"}`}
      onClick={async () => {
        setPending(true); setError("");
        try { await updateNotificationPreference({ category, channel, enabled: !enabled }); setEnabled(!enabled); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível salvar a preferência."); }
        finally { setPending(false); }
      }}>
      <span className={`inline-block h-3.5 w-3.5 rounded-full bg-barber-graphite transition-transform ${enabled ? "translate-x-[18px]" : "translate-x-[3px]"}`} />
    </button>
    {error && <p role="alert" className="text-xs text-barber-error">{error}</p>}
  </>;
}
