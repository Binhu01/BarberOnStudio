import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getActiveOrganization } from "@/lib/organizations";
import { checkPermission } from "@/lib/permissions";
import { BarberRegistrationForm } from "./registration-form";

export default async function NewBarberPage() {
  const context = await getActiveOrganization();
  if (context?.org.membership.role !== "OWNER" || !await checkPermission("team.invite")) notFound();

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/dashboard/equipe/funcionarios" className="inline-flex items-center gap-2 text-sm font-medium text-barber-muted hover:text-barber-white">
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        Voltar para funcionários
      </Link>
      <h1 className="font-display text-2xl font-bold text-barber-white">Cadastrar barbeiro</h1>
      <div className="rounded-xl border border-barber-border bg-barber-graphite p-5 sm:p-6">
        <BarberRegistrationForm />
      </div>
    </div>
  );
}
