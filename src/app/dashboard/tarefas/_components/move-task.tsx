"use client";
import { useState, useTransition } from "react";
import { updateTask } from "../actions";
import type { TaskStatus } from "@/types/tasks-calendar";

export function MoveTask({ id, title, status }: { id: string; title: string; status: TaskStatus }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  return <>
    <select aria-label={`Mover tarefa ${title}`} value={status} disabled={pending}
      className="mt-3 rounded border border-barber-border bg-barber-dark p-2 text-sm text-barber-white"
      onChange={event => {
        const next = event.target.value as TaskStatus;
        setError("");
        start(async () => {
          try { await updateTask(id, { status: next }); }
          catch { setError("Não foi possível mover a tarefa. Tente novamente."); }
        });
      }}>
      <option value="todo">A fazer</option><option value="in_progress">Em andamento</option><option value="done">Concluído</option>
    </select>
    {error && <p role="alert" className="text-sm text-barber-error">{error}</p>}
  </>;
}
