"use client";
import { useRef, useState, useTransition } from "react";
import { applyLicenseCommand } from "../actions";
import { licenseCommandSchema } from "@/lib/billing/license-command";

const operations = [ ["grant","Conceder ou substituir licença"],["renew","Renovar licença"],["pause","Suspender licença"],
  ["reactivate","Reativar licença vigente"],["override","Definir exceção de recurso"],["clear_override","Remover exceção de recurso"],["payment","Registrar pagamento externo realizado"] ];
export function LicenseForm({ organizationId, plans, features, canSetTerms }:{organizationId:string;plans:Array<{id:string;label:string}>;features:string[];canSetTerms:boolean}) {
  const [operation,setOperation] = useState("renew");
  const [permanent,setPermanent] = useState(false);
  const [pending,startTransition] = useTransition();
  const [message,setMessage] = useState<{error:boolean;text:string}|null>(null);
  const request = useRef<{fingerprint:string;id:string}|null>(null);
  const inputClass="mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900";
  const iso = (value:FormDataEntryValue|null) => value ? new Date(String(value)).toISOString() : null;
  return <form onSubmit={event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    setMessage(null);
    startTransition(async()=>{
      try {
        const recover={reactivate_owners:form.get("reactivate_owners")==="on"};
        let payload:Record<string,unknown>={};
        if(operation==="grant") payload={plan_version_id:form.get("plan"),permanent,ends_at:permanent?null:iso(form.get("ends_at")),...recover};
        if(operation==="renew") payload={months:Number(form.get("months")),...recover};
        if(operation==="set_terms") payload={valid_through:form.get("valid_through"),amount:Number(form.get("license_amount"))};
        if(operation==="reactivate") payload=recover;
        if(operation==="override") payload={feature_key:form.get("feature"),is_enabled:form.get("enabled")==="on",limit_value:form.get("limit")===""?null:Number(form.get("limit")),expires_at:iso(form.get("expires_at"))};
        if(operation==="clear_override") payload={feature_key:form.get("feature")};
        if(operation==="payment") payload={amount:Number(form.get("amount")),paid_at:iso(form.get("paid_at")),reference:form.get("reference")??"",confirmed:form.get("confirmed")==="on"};
        const reason=String(form.get("reason")??"");
        const fingerprint=JSON.stringify({operation,payload,reason,organizationId});
        if(request.current?.fingerprint!==fingerprint) request.current={fingerprint,id:crypto.randomUUID()};
        const parsed=licenseCommandSchema.safeParse({organizationId,requestId:request.current.id,reason,command:{operation,payload}});
        if(!parsed.success) throw new Error(parsed.error.issues[0]?.message??"Verifique os campos.");
        await applyLicenseCommand(parsed.data);
        setMessage({error:false,text:"Operação registrada e auditada com sucesso."});
        request.current=null;
      } catch(error) { setMessage({error:true,text:error instanceof Error?error.message:"Não foi possível concluir. Tente novamente."}); }
    });
  }} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
    <h2 className="text-lg font-semibold">Administrar licença</h2>
    <fieldset disabled={pending} className="grid min-w-0 gap-4 disabled:opacity-60 sm:grid-cols-2">
      <label className="sm:col-span-2">Operação<select name="operation" value={operation} onChange={event=>{setOperation(event.target.value);setMessage(null);}} className={inputClass}>
        {operations.map(([value,label])=><option key={value} value={value}>{label}</option>)}
        {canSetTerms && <option value="set_terms">Ajustar vigência e valor da licença</option>}
      </select></label>
      {operation==="grant" && <>
        <label>Plano<select name="plan" required className={inputClass}>{plans.map(plan=><option key={plan.id} value={plan.id}>{plan.label}</option>)}</select></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={permanent} onChange={event=>setPermanent(event.target.checked)} />Conceder licença permanente</label>
        {!permanent && <label>Fim da vigência<input name="ends_at" type="datetime-local" required className={inputClass} /></label>}
        <p className="text-sm text-amber-800 sm:col-span-2">Esta operação define uma nova vigência a partir de agora e substitui o plano atual. Use renovar para acrescentar meses ao período existente.</p>
      </>}
      {operation==="renew" && <label>Meses adicionais<input name="months" type="number" min="1" max="120" step="1" defaultValue="1" required className={inputClass} /></label>}
      {operation==="set_terms" && <>
        <label>Último dia de vigência<input name="valid_through" type="date" required className={inputClass} /></label>
        <label>Valor acordado (R$)<input name="license_amount" type="number" min="0" max="99999999" step="0.01" required className={inputClass} /></label>
      </>}
      {["grant","renew","reactivate"].includes(operation) && <label className="flex items-start gap-2 text-sm sm:col-span-2"><input name="reactivate_owners" type="checkbox" className="mt-1" />Reativar também os proprietários existentes que estejam suspensos. Não cria usuários nem promove colaboradores.</label>}
      {operation==="pause" && <p className="text-sm text-amber-800 sm:col-span-2">Suspende a licença e as operações cobertas, preservando usuários, vínculos e dados.</p>}
      {["override","clear_override"].includes(operation) && <label>Recurso<select name="feature" required className={inputClass}><option value="">Selecione</option>{features.map(feature=><option key={feature}>{feature}</option>)}</select></label>}
      {operation==="override" && <>
        <label className="flex items-center gap-2"><input name="enabled" type="checkbox" defaultChecked />Recurso habilitado</label>
        <label>Limite numérico (vazio ou zero = sem teto)<input name="limit" type="number" min="0" max="2147483647" step="1" className={inputClass} /></label>
        <label>Validade da exceção (opcional)<input name="expires_at" type="datetime-local" className={inputClass} /></label>
      </>}
      {operation==="payment" && <>
        <label>Valor recebido (R$)<input name="amount" type="number" min="0.01" max="99999999" step="0.01" required className={inputClass} /></label>
        <label>Data do pagamento<input name="paid_at" type="datetime-local" required className={inputClass} /></label>
        <label className="sm:col-span-2">Referência (opcional)<input name="reference" maxLength={200} className={inputClass} /></label>
        <label className="flex items-start gap-2 text-sm sm:col-span-2"><input name="confirmed" type="checkbox" required className="mt-1" />Confirmo que o valor já foi recebido fora da plataforma. Este registro não cobra e não renova a licença automaticamente.</label>
      </>}
      <label className="sm:col-span-2">Motivo da operação<textarea name="reason" minLength={5} maxLength={1000} required rows={3} className={inputClass} /></label>
      <button type="submit" className="rounded-lg bg-blue-700 px-4 py-2 font-medium text-white">{pending?"Registrando…":"Confirmar operação administrativa"}</button>
    </fieldset>
    {message && <p role={message.error?"alert":"status"} className={message.error?"text-red-700":"text-emerald-700"}>{message.text}</p>}
  </form>;
}
