// This page uses dynamic server data

import { getComandaById, getComandaCatalog } from "../actions";
import { checkPermission } from "@/lib/permissions";
import { ComandaDetailClient } from "./_components/comanda-detail-client";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";

export default async function ComandaDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const comanda = await getComandaById(id);

  if (!comanda) notFound();
  const [canEdit, canRegisterPayment, canChangeProductPrice] = await Promise.all([
    checkPermission("orders.edit"),
    checkPermission("payments.register_inbound"),
    checkPermission("products.change_price"),
  ]);
  const open = comanda.status === "open" || comanda.status === "in_progress";
  const catalog = canEdit && open ? await getComandaCatalog() : { services: [], products: [] };

  return (
    <div className="space-y-6">
      {/* Back link */}
      <Link
        href="/dashboard/comandas"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-barber-muted transition-colors hover:text-barber-gold"
      >
        <ArrowLeft className="h-4 w-4" />
        Voltar para Comandas
      </Link>

      <ComandaDetailClient comanda={comanda} catalog={catalog} canEdit={canEdit} canRegisterPayment={canRegisterPayment} canChangeProductPrice={canChangeProductPrice} />
    </div>
  );
}
