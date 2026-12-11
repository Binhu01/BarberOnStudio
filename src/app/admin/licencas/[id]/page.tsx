import { notFound } from "next/navigation";
import Link from "next/link";
import { getLicenseDetails } from "../actions";
import { LicenseForm } from "./license-form";
export default async function LicenseDetailPage({params}:{params:Promise<{id:string}>}) {
  const details = await getLicenseDetails((await params).id);
  if (!details) notFound();
  const {organization,subscription,operations,overrides,payments,owners} = details;
  return <div className="space-y-6 text-slate-900">
    <Link href="/admin/licencas" className="text-sm text-blue-700">← Licenças</Link>
    <h1 className="break-words text-2xl font-bold">{organization.name}</h1>
    <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold">Estado atual</h2>
      <p>{subscription ? `Status: ${subscription.status} · Modalidade: ${subscription.billing_provider}` : "Aguardando concessão administrativa"}</p>
      <p>Vigência: {subscription?.license_is_permanent ? "Permanente" : subscription?.current_period_end ? new Date(subscription.current_period_end).toLocaleDateString("pt-BR",{timeZone:"America/Sao_Paulo"}) : "Não definida"}</p>
      {subscription?.billing_provider === "manual" && subscription.manual_license_amount != null &&
        <p>Valor acordado: {new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(subscription.manual_license_amount)}</p>}
      <p>Proprietários: {owners.filter(owner=>owner.status==="active").length} ativos, {owners.filter(owner=>owner.status==="suspended").length} suspensos.</p>
    </section>
    {details.canWrite ? <LicenseForm organizationId={organization.id} plans={details.versions.map(version=>({id:version.id,label:`${version.subscription_plans.name} · v${version.version}`}))} features={details.features.map(feature=>feature.feature_key)} canSetTerms={subscription?.billing_provider === "manual" && !subscription.license_is_permanent} /> : <p>Seu papel permite consulta e suporte. Alterações de licença exigem um administrador de licenças.</p>}
    <section className="space-y-3"><h2 className="text-lg font-semibold">Exceções de recursos e limites</h2>
      {!overrides.length && <p>Nenhuma exceção administrativa.</p>}
      {overrides.map(override=><p key={override.feature_key}>{override.feature_key}: {override.is_enabled ? "habilitado" : "desabilitado"} · limite {override.limit_value || "sem teto numérico"} · {override.expires_at ? `até ${new Date(override.expires_at).toLocaleString("pt-BR")}` : "sem vencimento próprio"}</p>)}
      <p className="text-sm text-slate-500">Exceções não liberam uma licença vencida ou suspensa.</p>
    </section>
    <section className="space-y-3"><h2 className="text-lg font-semibold">Pagamentos externos registrados</h2>
      {!payments.length && <p>Nenhum pagamento registrado.</p>}
      {payments.map(payment=><p key={payment.id}>{new Date(payment.paid_at).toLocaleDateString("pt-BR")} · {new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(payment.amount)} · {payment.reference || "Sem referência"}</p>)}
      <p className="text-sm text-slate-500">Registro administrativo de pagamento realizado fora da plataforma. Não inicia cobrança nem confirma pagamento em provedor.</p>
    </section>
    <section className="space-y-3"><h2 className="text-lg font-semibold">Histórico administrativo (últimas 50 operações)</h2>
      {!operations.length && <p>Nenhuma operação administrativa registrada neste fluxo.</p>}
      {operations.map(operation=><article key={operation.request_id} className="rounded-lg border border-slate-200 p-3"><p>{new Date(operation.created_at).toLocaleString("pt-BR")} · {operation.operation}</p><p className="break-words">{operation.reason}</p><p className="break-all text-xs text-slate-500">Ator: {operation.actor_user_id} · Solicitação: {operation.request_id}</p></article>)}
    </section>
  </div>;
}
