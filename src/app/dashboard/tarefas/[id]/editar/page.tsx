import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/permissions";
import { TaskForm } from "../../_components/task-form";
import { getActiveMembers, getTaskById } from "../../actions";

export default async function EditTaskPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("tasks.manage");
  const { id } = await params;
  const [task, members] = await Promise.all([getTaskById(id), getActiveMembers()]);
  if (!task) notFound();
  return (
    <div className="space-y-6">
      <Link href={`/dashboard/tarefas/${id}`} className="text-sm text-barber-muted">Voltar à tarefa</Link>
      <h1 className="font-display text-2xl font-bold text-barber-white">Editar tarefa</h1>
      <TaskForm members={members} taskId={id} initialData={task} />
    </div>
  );
}
