"use client";
import {useRef,useState,useTransition} from "react";
import {changeAdministrativeAccess} from "./actions";
export function AdministrativeAccessForm() {
  const [pending,startTransition]=useTransition();
  const [message,setMessage]=useState<{error:boolean;text:string}|null>(null);
  const request=useRef<{fingerprint:string;id:string}|null>(null);
  const field="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2";
  return <form className="space-y-4 rounded-xl border border-slate-200 bg-white p-5" onSubmit={event=>{
    event.preventDefault();const form=new FormData(event.currentTarget);
    const input={email:String(form.get("email")??""),role:String(form.get("role")??""),active:form.get("active")==="on",reason:String(form.get("reason")??"")};
    const fingerprint=JSON.stringify(input);
    if(request.current?.fingerprint!==fingerprint) request.current={fingerprint,id:crypto.randomUUID()};
    const requestId=request.current.id;
    setMessage(null);
    startTransition(async()=>{
      try {await changeAdministrativeAccess({...input,requestId});setMessage({error:false,text:"Acesso administrativo atualizado e auditado."});request.current=null;}
      catch(error){setMessage({error:true,text:error instanceof Error?error.message:"Não foi possível atualizar o acesso."});}
    });
  }}>
    <h2 className="font-semibold">Conceder ou alterar acesso</h2>
    <p className="text-sm text-amber-800">Estes papéis dão acesso à plataforma inteira. Para a equipe de uma barbearia, use Usuários e permissões no dashboard da empresa.</p>
    <fieldset disabled={pending} className="grid gap-4 disabled:opacity-60 sm:grid-cols-2">
      <label>E-mail da conta existente<input name="email" type="email" required className={field}/></label>
      <label>Papel administrativo<select name="role" defaultValue="support" className={field}><option value="support">Suporte (consulta e atendimento)</option><option value="billing_admin">Administrador de licenças</option><option value="super_admin">Super administrador</option></select></label>
      <label className="flex items-center gap-2"><input name="active" type="checkbox" defaultChecked/>Acesso administrativo ativo</label>
      <label className="sm:col-span-2">Motivo<textarea name="reason" required minLength={5} maxLength={1000} className={field}/></label>
      <button className="rounded-lg bg-blue-700 px-4 py-2 font-medium text-white" type="submit">{pending?"Atualizando…":"Confirmar acesso administrativo"}</button>
    </fieldset>
    {message&&<p role={message.error?"alert":"status"} className={message.error?"text-red-700":"text-emerald-700"}>{message.text}</p>}
  </form>;
}
