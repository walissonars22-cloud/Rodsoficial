import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { AppShell, Panel, Alert, Kpi } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtBRL } from "@/lib/finance";
import type { Product } from "@/lib/finance";
import type { SaleRecord } from "@/lib/market-report";
import { useFinance } from "@/lib/store";
import { isKit, kitKey, resolveKit } from "@/lib/kits";
import type { KitPart, KitRule } from "@/lib/kits";

export const Route = createFileRoute("/kits")({component:KitsPage});

function KitCard({sale,products,rules,onSave}:{sale:SaleRecord;products:Product[];rules:KitRule[];onSave:(r:KitRule)=>void}) {
  const key=kitKey(sale);
  const resolved=resolveKit(sale,products,rules);
  const [parts,setParts]=useState<KitPart[]>(()=>rules.find(r=>r.key===key)?.parts ?? (resolved.parts.length ? resolved.parts : [{sku:"",units:1}]));
  const [feedback,setFeedback]=useState("");
  const catalog=products.filter(p=>p.marketplace==="Mercado Livre"&&p.sku.trim());
  const save=()=>{
    if(!parts.length || parts.some(p=>!p.sku||!Number.isInteger(p.units)||p.units<1||
      !catalog.some(c=>c.sku===p.sku))){setFeedback("Selecione SKUs cadastrados e quantidades inteiras positivas.");return;}
    if(new Set(parts.map(p=>p.sku)).size!==parts.length){setFeedback("Cada SKU deve aparecer uma vez. Some as quantidades repetidas.");return;}
    onSave({key,parts,confirmedAt:new Date().toISOString()});
    setFeedback("Composição confirmada; custos e unidades serão vinculados aos SKUs existentes.");
  };
  return <div className="space-y-3 rounded-xl border p-4">
    <div className="flex flex-wrap justify-between gap-2">
      <div><p className="text-sm font-semibold">{sale.name}</p><p className="text-xs text-muted-foreground">SKU informado: {sale.sku||"Não informado"} · Anúncio: {sale.listing||"—"}</p></div>
      <span className="text-xs font-semibold">{resolved.kind==="review"?"Pendente de conferência":resolved.source==="confirmed"?"Confirmado":"Sugestão automática"}</span>
    </div>
    <p className="text-xs text-muted-foreground">Uma venda de {sale.qty} kit(s) · Receita original {fmtBRL(sale.revenue)} · Repasse original {fmtBRL(sale.payout)}. Esses valores não serão multiplicados ao desmembrar.</p>
    {resolved.reason&&<Alert tone="info">{resolved.reason}</Alert>}
    {parts.map((part,i)=><div key={i} className="flex flex-wrap items-end gap-2">
      <label className="min-w-[170px] flex-1 space-y-1 text-xs">Produto já cadastrado (SKU)
        <select value={part.sku} className="h-9 w-full rounded-md border border-input bg-background px-3"
          onChange={e=>setParts(old=>old.map((p,index)=>index===i?{...p,sku:e.target.value}:p))}>
          <option value="">Selecione o SKU</option>
          {catalog.map(p=><option key={p.id} value={p.sku}>{p.sku} — {p.name}</option>)}
        </select>
      </label>
      <label className="w-[110px] space-y-1 text-xs">Un. por kit
        <Input type="number" min="1" step="1" value={part.units} onChange={e=>setParts(old=>old.map((p,index)=>index===i?{...p,units:Number(e.target.value)}:p))}/>
      </label>
      <Button variant="outline" onClick={()=>setParts(old=>old.filter((_,index)=>index!==i))}>Remover</Button>
    </div>)}
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={()=>setParts(old=>[...old,{sku:"",units:1}])}>Adicionar componente</Button>
      <Button onClick={save}>Confirmar composição</Button>
    </div>
    {feedback&&<p className="text-xs">{feedback}</p>}
  </div>;
}

function KitsPage(){
  const {sales,products,kitRules,setKitRules}=useFinance();
  const kits=[...new Map(sales.filter(isKit).map(s=>[kitKey(s),s])).values()];
  const unresolved=kits.filter(s=>resolveKit(s,products,kitRules).kind==="review");
  return <AppShell title="Conferência de kits" subtitle="Desmembre kits em componentes já cadastrados, respeitando o SKU original e a composição por venda.">
    <div className="grid gap-3 sm:grid-cols-3">
      <Kpi label="Tipos de kits identificados" value={String(kits.length)}/>
      <Kpi label="Pendentes de identificação" value={String(unresolved.length)}/>
      <Kpi label="Composição confirmada" value={String(kits.filter(s=>resolveKit(s,products,kitRules).source==="confirmed").length)}/>
    </div>
    <Alert tone="info">Nenhum kit será cadastrado como novo produto. Identificações automáticas são sugestões baseadas no SKU e título. Nos casos incertos, confirme os componentes. A importação original permanece intacta. O rateio de receita de kits mistos é estimado quando o relatório não informa o preço individual dos componentes.</Alert>
    <Panel title="Composição dos kits" hint="O número de componentes é por kit vendido. Para 2 kits de 3 peças, serão contadas 6 unidades do SKU confirmado.">
      {kits.length===0?<p className="text-sm text-muted-foreground">Nenhum kit identificado. <Link to="/importar" className="underline">Importar vendas</Link></p>:
      <div className="space-y-4">{kits.map(s=><KitCard key={kitKey(s)} sale={s} products={products} rules={kitRules}
        onSave={rule=>setKitRules(old=>[...old.filter(r=>r.key!==rule.key),rule])}/>)}</div>}
    </Panel>
  </AppShell>;
}
