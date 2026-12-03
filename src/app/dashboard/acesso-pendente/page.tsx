import { redirect } from "next/navigation";
import { requireAuthenticatedUser } from "@/lib/auth-user";
import { getActiveOrganization } from "@/lib/organizations";
import { createClient } from "@/lib/supabase/server";
import { AccessControls } from "./access-controls";

export default async function PendingAccessPage() {
  const user = await requireAuthenticatedUser();
  if (await getActiveOrganization()) redirect("/dashboard");
  const db = await createClient();
  const { data, error } = await db.from("memberships").select("id")
    .eq("user_id", user.id).eq("status", "suspended").limit(1);
  if (error) throw new Error("Não foi possível verificar o acesso. Tente novamente.");
  if (!data?.length) redirect("/dashboard/onboarding");
  return (
    <main className="flex min-h-screen items-center justify-center bg-barber-dark px-4">
      <section className="w-full max-w-lg space-y-5 rounded-2xl border border-barber-border bg-barber-graphite p-6 text-barber-light">
        <h1 className="font-display text-2xl font-bold text-barber-white">Acesso aguardando regularização</h1>
        <p>Seu login foi reconhecido, mas o acesso à empresa está suspenso. Peça ao responsável pela plataforma ou pela empresa para verificar seu vínculo e a licença.</p>
        <p className="text-sm text-barber-muted">Não é necessário criar outra barbearia. Após a regularização, verifique o acesso novamente.</p>
        <AccessControls />
      </section>
    </main>
  );
}
