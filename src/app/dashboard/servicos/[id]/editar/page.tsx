import { notFound } from "next/navigation";
import { getBarberServiceById, getServiceCategories } from "../../actions";
import { ServiceForm } from "../../_components/service-form";

export default async function EditarServicoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [service, categories] = await Promise.all([getBarberServiceById(id), getServiceCategories()]);
  if (!service) notFound();
  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-barber-white">Editar Serviço</h1>
      <div className="max-w-2xl rounded-xl border border-barber-border bg-barber-graphite p-6">
        <ServiceForm service={service} categories={categories} />
      </div>
    </div>
  );
}
