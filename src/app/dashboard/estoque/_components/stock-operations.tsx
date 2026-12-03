"use client";
import {useId,useRef,useState,type FormEvent} from "react";
import {useRouter} from "next/navigation";
import {Dialog,DialogContent,DialogDescription,DialogTitle} from "@/components/ui/dialog";
import {getStockOperationOptions,recordStockEntry,recordStockExit,recordStockAdjustment,transferStock} from "../actions";
import {stockEntrySchema,stockExitSchema,stockAdjustmentSchema,stockTransferSchema} from "../schemas";

type Operation="entry"|"exit"|"count"|"transfer";
const labels:Record<Operation,string>={entry:"Entrada de estoque",exit:"Saída de estoque",count:"Contagem de estoque",transfer:"Transferir estoque"};
const field="mt-1 w-full min-w-0 rounded-lg border border-barber-border bg-barber-dark px-3 py-2 text-sm text-barber-white";
export function StockOperations({canAdjust,canTransfer}:{canAdjust:boolean;canTransfer:boolean}) {
  const router=useRouter(),id=useId(),trigger=useRef<HTMLButtonElement>(null);
  const request=useRef<{fingerprint:string;id:string}|null>(null);
  const [operation,setOperation]=useState<Operation>("entry"),[open,setOpen]=useState(false),[loading,setLoading]=useState(false),[pending,setPending]=useState(false);
  const [error,setError]=useState<string|null>(null),[options,setOptions]=useState<Awaited<ReturnType<typeof getStockOperationOptions>>|null>(null);
  const [product,setProduct]=useState(""),[source,setSource]=useState("");
  async function show(kind:Operation,button:HTMLButtonElement) {
    trigger.current=button;setOperation(kind);setProduct("");setSource("");setOptions(null);setError(null);setOpen(true);setLoading(true);request.current=null;
    try {setOptions(await getStockOperationOptions());} catch {setError("Não foi possível carregar os produtos e depósitos. Feche e tente novamente.");} finally {setLoading(false);}
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(pending||!options)return;
    const form=new FormData(event.currentTarget),text=(name:string)=>String(form.get(name)??"");
    const payload={product_id:product,variant_id:text("variant_id")||null,reason:text("reason"),
      ...(operation==="transfer"?{source_warehouse_id:source,destination_warehouse_id:text("destination"),quantity:Number(text("quantity"))}
        :operation==="count"?{warehouse_id:source,counted_quantity:Number(text("quantity"))}
          :{warehouse_id:source,quantity:Number(text("quantity")),movement_type:operation==="entry"?"manual_in":"manual_out"})};
    const fingerprint=JSON.stringify({operation,payload});
    if(request.current?.fingerprint!==fingerprint)request.current={fingerprint,id:crypto.randomUUID()};
    const input={...payload,request_id:request.current.id};
    const parsed={entry:stockEntrySchema,exit:stockExitSchema,count:stockAdjustmentSchema,transfer:stockTransferSchema}[operation].safeParse(input);
    if(!parsed.success){setError(parsed.error.issues[0].message);return;}
    setPending(true);setError(null);
    try {
      if(operation==="entry")await recordStockEntry(stockEntrySchema.parse(input));
      if(operation==="exit")await recordStockExit(stockExitSchema.parse(input));
      if(operation==="count")await recordStockAdjustment(stockAdjustmentSchema.parse(input));
      if(operation==="transfer")await transferStock(stockTransferSchema.parse(input));
      setOpen(false);request.current=null;router.refresh();
    } catch(error){setError(error instanceof Error?error.message:"Não foi possível registrar a movimentação.");}finally{setPending(false);}
  }
  return <>
    <div className="flex flex-wrap gap-2">{(["entry","exit","count","transfer"] as Operation[]).filter(kind=>kind==="transfer"?canTransfer:canAdjust).map(kind=>
      <button key={kind} onClick={event=>void show(kind,event.currentTarget)} className="rounded-lg border border-barber-border bg-barber-graphite px-3 py-2 text-sm font-medium text-barber-white hover:border-barber-gold">{labels[kind]}</button>)}</div>
    <Dialog open={open} onOpenChange={next=>{if(!pending)setOpen(next);}}>
      <DialogContent finalFocus={trigger} showCloseButton={false} className="max-h-[calc(100dvh-2rem)] overflow-y-auto border border-barber-border bg-barber-graphite p-6 text-barber-white sm:max-w-lg">
        <DialogTitle>{labels[operation]}</DialogTitle>
        <DialogDescription className="text-barber-muted">{operation==="count"?"Informe a quantidade física contada. O saldo será conferido e ajustado na mesma transação.":operation==="transfer"?"A saída e a entrada são registradas juntas, sem alterar a quantidade total do produto.":"Registre uma movimentação com produto, depósito, quantidade e motivo."}</DialogDescription>
        {loading&&<p role="status" className="text-sm text-barber-muted">Carregando opções…</p>}
        {error&&<p role="alert" className="rounded-lg border border-barber-error/30 p-3 text-sm text-barber-error">{error}</p>}
        <form onSubmit={submit} aria-busy={pending}>
          <fieldset disabled={loading||pending||!options} className="min-w-0 space-y-4">
            <div><label htmlFor={`${id}-product`}>Produto</label><select id={`${id}-product`} value={product} required onChange={event=>setProduct(event.target.value)} className={field}><option value="">Selecione o produto</option>{options?.products.map(item=><option key={item.id} value={item.id}>{item.name}{item.sku?` · ${item.sku}`:""}</option>)}</select></div>
            {!!options?.variants.some(variant=>variant.product_id===product)&&<div><label htmlFor={`${id}-variant`}>Variação</label><select id={`${id}-variant`} key={product} name="variant_id" className={field}><option value="">Sem variação (estoque base)</option>{options.variants.filter(variant=>variant.product_id===product).map(variant=><option key={variant.id} value={variant.id}>{variant.name}{variant.sku?` · ${variant.sku}`:""}</option>)}</select></div>}
            <div><label htmlFor={`${id}-warehouse`}>{operation==="transfer"?"Depósito de origem":"Depósito"}</label><select id={`${id}-warehouse`} value={source} required onChange={event=>setSource(event.target.value)} className={field}><option value="">Selecione o depósito</option>{options?.warehouses.map(item=><option key={item.id} value={item.id}>{item.name} ({item.code})</option>)}</select></div>
            {operation==="transfer"&&<div><label htmlFor={`${id}-destination`}>Depósito de destino</label><select key={source} id={`${id}-destination`} name="destination" required className={field}><option value="">Selecione o destino</option>{options?.warehouses.filter(item=>item.id!==source).map(item=><option key={item.id} value={item.id}>{item.name} ({item.code})</option>)}</select></div>}
            <div><label htmlFor={`${id}-quantity`}>{operation==="count"?"Quantidade física contada":"Quantidade"}</label><input id={`${id}-quantity`} name="quantity" type="number" required min={operation==="count"?0:0.0001} max="100000000" step="0.0001" className={field}/></div>
            <div><label htmlFor={`${id}-reason`}>Motivo da movimentação</label><textarea id={`${id}-reason`} name="reason" required minLength={1} maxLength={500} rows={3} className={field}/></div>
            <button type="submit" className="rounded-lg bg-barber-gold px-4 py-2 font-medium text-barber-dark disabled:opacity-50">{pending?"Registrando…":"Confirmar movimentação"}</button>
          </fieldset>
          <button type="button" disabled={pending} onClick={()=>setOpen(false)} className="mt-3 rounded-lg border border-barber-border px-4 py-2 text-sm text-barber-muted disabled:opacity-50">Voltar</button>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
