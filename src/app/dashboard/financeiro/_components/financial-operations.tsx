"use client";
import {useId,useRef,useState,useTransition,type FormEvent} from "react";
import {useRouter} from "next/navigation";
import {Dialog,DialogContent,DialogDescription,DialogTitle} from "@/components/ui/dialog";
import {getFinancialOperationAccounts,settleFinancialDocument,transferBetweenAccounts,getPaymentHistory,reversePayment,cancelReceivable,cancelPayable} from "../actions";
import {settleDocumentSchema,transferSchema} from "../schemas";

type Kind="receivable"|"payable";
type Props={kind:"transfer"}|{kind:Kind;documentId:string;description:string;remaining:number};
const field="mt-1 w-full min-w-0 rounded-lg border border-barber-border bg-barber-dark px-3 py-2 text-sm text-barber-white";
const button="rounded-lg border border-barber-border px-3 py-2 text-sm text-barber-light hover:border-barber-gold disabled:opacity-50";
const brl=new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});

export function FinancialOperationDialog(props:Props) {
  const router=useRouter(),id=useId(),trigger=useRef<HTMLButtonElement>(null),request=useRef<{fingerprint:string;id:string}|null>(null);
  const [open,setOpen]=useState(false),[loading,setLoading]=useState(false),[pending,setPending]=useState(false),[refreshing,startRefresh]=useTransition();
  const [accounts,setAccounts]=useState<Array<{id:string;name:string}>>([]),[error,setError]=useState<string|null>(null),[source,setSource]=useState(""),[date,setDate]=useState("");
  const label=props.kind==="transfer"?"Transferir entre contas":props.kind==="receivable"?"Registrar recebimento":"Registrar pagamento";
  async function show() {
    const now=new Date();setDate(new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,16));
    request.current=null;setError(null);setSource("");setAccounts([]);setOpen(true);setLoading(true);
    try {const data=await getFinancialOperationAccounts(props.kind);setAccounts(data);
      if(data.length<(props.kind==="transfer"?2:1))setError(props.kind==="transfer"?"Cadastre duas contas financeiras ativas para registrar uma transferência.":"Cadastre uma conta financeira ativa para registrar esta operação.");
    }catch {setError("Não foi possível carregar as contas financeiras. Feche e tente novamente.");}finally{setLoading(false);}
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(pending||refreshing)return;
    const form=new FormData(event.currentTarget),text=(name:string)=>String(form.get(name)??"");
    setError(null);setPending(true);
    try {
      const payload=props.kind==="transfer"?{from_account_id:source,to_account_id:text("destination"),amount:Number(text("amount")),description:text("description")}:
        {kind:props.kind,document_id:props.documentId,account_id:source,amount:Number(text("amount")),fee_amount:Number(text("fee_amount")),payment_method:text("payment_method"),paid_at:new Date(text("paid_at")).toISOString(),description:text("description")};
      const fingerprint=JSON.stringify(payload);if(request.current?.fingerprint!==fingerprint)request.current={fingerprint,id:crypto.randomUUID()};
      const input={...payload,request_id:request.current.id};
      if(props.kind==="transfer")await transferBetweenAccounts(transferSchema.parse(input));else await settleFinancialDocument(settleDocumentSchema.parse(input));
      setOpen(false);request.current=null;startRefresh(()=>router.refresh());
    }catch(error){setError(error instanceof Error?error.message:"Não foi possível registrar a operação.");}finally{setPending(false);}
  }
  return <>
    <button ref={trigger} onClick={()=>void show()} disabled={refreshing} className={button}>{label}</button>
    <Dialog open={open} onOpenChange={next=>{if(!pending)setOpen(next);}}>
      <DialogContent finalFocus={trigger} showCloseButton={false} className="max-h-[calc(100dvh-2rem)] overflow-y-auto border border-barber-border bg-barber-graphite p-6 text-barber-white sm:max-w-lg">
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription className="text-barber-muted">{props.kind==="transfer"?"Registre a movimentação entre as contas da empresa. A operação atualiza os dois saldos juntos.":`Registre o pagamento já realizado para ${props.description}. O registro atualiza o documento e o saldo da conta.`}</DialogDescription>
        {loading&&<p role="status" className="text-sm text-barber-muted">Carregando contas…</p>}
        {error&&<p role="alert" className="rounded-lg border border-barber-error/30 p-3 text-sm text-barber-error">{error}</p>}
        <form onSubmit={submit} aria-busy={pending}>
          <fieldset disabled={pending||loading||accounts.length<(props.kind==="transfer"?2:1)} className="min-w-0 space-y-4">
            <div><label htmlFor={`${id}-source`}>{props.kind==="transfer"?"Conta de origem":"Conta financeira"}</label><select id={`${id}-source`} required value={source} onChange={event=>setSource(event.target.value)} className={field}><option value="">Selecione a conta</option>{accounts.map(account=><option key={account.id} value={account.id}>{account.name}</option>)}</select></div>
            {props.kind==="transfer"?<div><label htmlFor={`${id}-destination`}>Conta de destino</label><select key={source} id={`${id}-destination`} name="destination" required className={field}><option value="">Selecione o destino</option>{accounts.filter(account=>account.id!==source).map(account=><option key={account.id} value={account.id}>{account.name}</option>)}</select></div>:
              <p className="text-sm text-barber-muted">Saldo pendente do documento: {brl.format(props.remaining)}</p>}
            <div><label htmlFor={`${id}-amount`}>{props.kind==="transfer"?"Valor da transferência (R$)":"Valor a quitar (R$)"}</label><input id={`${id}-amount`} name="amount" required type="number" min="0.01" max={props.kind==="transfer"?1000000000:props.remaining} step="0.01" defaultValue={props.kind==="transfer"?undefined:props.remaining.toFixed(2)} className={field}/></div>
            {props.kind!=="transfer"&&<>
              <div><label htmlFor={`${id}-fee`}>Taxa da operação (R$)</label><input id={`${id}-fee`} name="fee_amount" type="number" min="0" max="1000000000" step="0.01" defaultValue="0" required className={field}/><p className="mt-1 text-xs text-barber-muted">{props.kind==="receivable"?"A taxa será descontada do valor recebido na conta.":"A taxa será somada à saída da conta, sem quitar mais do que o valor informado no documento."}</p></div>
              <div><label htmlFor={`${id}-method`}>Forma de pagamento</label><select id={`${id}-method`} name="payment_method" className={field}><option value="pix">Pix</option><option value="cash">Dinheiro</option><option value="bank_transfer">Transferência bancária</option><option value="boleto">Boleto</option><option value="debit_card">Cartão de débito</option><option value="credit_card">Cartão de crédito</option><option value="other">Outro</option></select></div>
              <div><label htmlFor={`${id}-date`}>Data do pagamento</label><input id={`${id}-date`} name="paid_at" required type="datetime-local" defaultValue={date} className={field}/></div>
            </>}
            <div><label htmlFor={`${id}-description`}>Descrição da operação</label><input id={`${id}-description`} name="description" maxLength={500} defaultValue={props.kind==="transfer"?"":props.description} className={field}/></div>
            <button className="rounded-lg bg-barber-gold px-4 py-2 font-medium text-barber-dark" type="submit">{pending?"Registrando…":"Confirmar registro"}</button>
          </fieldset>
          <button type="button" disabled={pending} onClick={()=>setOpen(false)} className={`${button} mt-3`}>Voltar</button>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}

export function FinancialDocumentActions({kind,documentId,description,remaining,canSettle,canCancel,canHistory,canReverse}:{kind:Kind;documentId:string;description:string;remaining:number;canSettle:boolean;canCancel:boolean;canHistory:boolean;canReverse:boolean}) {
  const router=useRouter(),id=useId(),trigger=useRef<HTMLButtonElement>(null);
  const [view,setView]=useState<"history"|"cancel"|null>(null),[pending,setPending]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState<string|null>(null),[reversal,setReversal]=useState<string|null>(null);
  const [history,setHistory]=useState<Awaited<ReturnType<typeof getPaymentHistory>>>([]);
  async function show(button:HTMLButtonElement,mode:"history"|"cancel") {
    trigger.current=button;setView(mode);setError(null);setReversal(null);setHistory([]);
    if(mode==="history") {setLoading(true);try {setHistory(await getPaymentHistory(documentId,kind));}catch{setError("Não foi possível carregar o histórico.");}finally{setLoading(false);}}
  }
  async function cancel() {
    setPending(true);setError(null);
    try {if(kind==="receivable")await cancelReceivable(documentId);else await cancelPayable(documentId);setView(null);router.refresh();}
    catch(error){setError(error instanceof Error?error.message:"Não foi possível cancelar o documento.");}finally{setPending(false);}
  }
  async function reverse(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(!reversal||pending)return;
    const reason=String(new FormData(event.currentTarget).get("reason")??"");setPending(true);setError(null);
    try {await reversePayment(reversal,reason);setReversal(null);setHistory(await getPaymentHistory(documentId,kind));router.refresh();}
    catch(error){setError(error instanceof Error?error.message:"Não foi possível registrar o estorno.");}finally{setPending(false);}
  }
  return <div className="flex flex-wrap justify-end gap-2">
    {canSettle&&<FinancialOperationDialog kind={kind} documentId={documentId} description={description} remaining={remaining}/>}
    {canHistory&&<button className={button} onClick={event=>void show(event.currentTarget,"history")}>Histórico de pagamentos</button>}
    {canCancel&&<button className={button} onClick={event=>void show(event.currentTarget,"cancel")}>Cancelar documento</button>}
    <Dialog open={view!==null} onOpenChange={next=>{if(!pending&&!next)setView(null);}}>
      <DialogContent finalFocus={trigger} showCloseButton={false} className="max-h-[calc(100dvh-2rem)] overflow-y-auto border border-barber-border bg-barber-graphite p-6 text-barber-white sm:max-w-lg">
        <DialogTitle>{view==="cancel"?"Cancelar documento":"Histórico de pagamentos"}</DialogTitle>
        <DialogDescription className="text-barber-muted">{description}</DialogDescription>
        {error&&<p role="alert" className="text-sm text-barber-error">{error}</p>}
        {view==="cancel"?<><p className="text-sm text-barber-light">O documento em aberto será marcado como cancelado. Pagamentos já registrados precisam ser estornados antes do cancelamento.</p><button type="button" disabled={pending} onClick={()=>void cancel()} className="rounded-lg bg-barber-error px-4 py-2 font-medium text-white">{pending?"Cancelando…":"Confirmar cancelamento"}</button></>:
          <div className="space-y-3">{loading?<p role="status">Carregando histórico…</p>:!history.length?<p className="text-sm text-barber-muted">Nenhum pagamento registrado para este documento.</p>:history.map(payment=><article key={payment.allocation_id} className="rounded-lg border border-barber-border p-3">
            <p className="text-sm">{new Date(payment.paid_at).toLocaleString("pt-BR")} · {brl.format(payment.allocated_amount)}</p>
            <p className="text-xs text-barber-muted">Taxa: {brl.format(payment.fee_amount)} · {payment.payment_method} · {payment.is_reversed?"Estornado":"Registrado"}</p>
            {canReverse&&!payment.is_reversed&&<button disabled={pending} type="button" className={`${button} mt-2`} onClick={()=>setReversal(payment.payment_id)}>Estornar pagamento</button>}
            {reversal===payment.payment_id&&<form onSubmit={reverse} className="mt-3 space-y-2"><label htmlFor={`${id}-${payment.allocation_id}`}>Motivo do estorno</label><textarea id={`${id}-${payment.allocation_id}`} name="reason" required minLength={1} maxLength={500} disabled={pending} className={field}/><button type="submit" disabled={pending} className="rounded-lg bg-barber-error px-3 py-2 text-sm text-white">{pending?"Estornando…":"Confirmar estorno"}</button></form>}
          </article>)}</div>}
        <button type="button" disabled={pending} onClick={()=>setView(null)} className={button}>Voltar</button>
      </DialogContent>
    </Dialog>
  </div>;
}
