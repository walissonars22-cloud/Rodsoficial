import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Alert, AppShell, Kpi, Panel } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtBRL, fmtNum, fmtPct } from "@/lib/finance";
import { useFinance } from "@/lib/store";
import { analyzePurchases } from "@/lib/purchasing";
import { resolveSingleSku, saleMatchKey, skuKey } from "@/lib/product-match";
import { isKit, resolveKit } from "@/lib/kits";

export const Route = createFileRoute("/compras")({ component: Compras });
const numeric = (value: string) => Math.max(0,Number(value)||0);
function downloadCsv(rows: string[][]) {
  const csv = "\uFEFF"+rows.map(row=>row.map(value=>'"'+value.replaceAll('"','""')+'"').join(";")).join("\r\n");
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download="lior-guia-de-compras.csv";
  document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
}

function Compras() {
  const {sales,products,kitRules,skuRules,setSkuRules,purchaseConfig,setPurchaseConfig} = useFinance();
  const [month,setMonth] = useState("");
  const [selection,setSelection] = useState<Record<string,string>>({});
  const [onlyPriority,setOnlyPriority] = useState(false);
  const monthOptions=[...new Set(sales.map(s=>s.month))].filter(Boolean).sort().reverse();
  const asOfMonth=month && monthOptions.includes(month)?month:monthOptions[0];
  const config=purchaseConfig;
  const report=useMemo(()=>analyzePurchases(sales,products,kitRules,skuRules,config,asOfMonth),
    [sales,products,kitRules,skuRules,config,asOfMonth]);
  const update=(field:keyof typeof config, value:number)=>{
    setPurchaseConfig({...config,[field]:value});
  };
  const inputStock=(sku:string,value:string)=>{
    const next={...config.stockBySku};
    if(value.trim()==="")delete next[skuKey(sku)];
    else next[skuKey(sku)]=Math.max(0,Math.floor(Number(value)||0));
    setPurchaseConfig({...config,stockBySku:next});
  };
  const catalog=products.filter(p=>p.marketplace==="Mercado Livre"&&p.sku.trim());
  const candidates=[...new Map(sales.filter(s=>!isKit(s)&&(!asOfMonth||s.month<=asOfMonth))
    .filter(s=>resolveSingleSku(s,products,skuRules).status!=="matched")
    .map(s=>[saleMatchKey(s),s])).values()].slice(0,40);
  const display=onlyPriority?report.rows.filter(r=>r.priority==="Priorizar"):report.rows;
  const chart=report.rows.slice(0,20).map(r=>({sku:r.sku,faturamento:Math.round(r.revenue*100)/100,acumulado:r.cumulativePct}));
  return <AppShell title="Inteligência de compras" subtitle="Curva ABC/Pareto, produtos prioritários e guia de reposição a partir das vendas importadas.">
    <Panel title="Parâmetros do guia" hint="A análise é gerencial. Edite período, prazo e estoque disponível; os números reais das vendas permanecem intactos.">
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <label className="space-y-1 text-xs">Mês de referência
          <select className="h-9 w-full rounded-md border border-input bg-background px-2" value={asOfMonth??""} onChange={e=>setMonth(e.target.value)}>
            {monthOptions.length===0?<option value="">Sem vendas</option>:monthOptions.map(m=><option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs">Meses analisados
          <Input type="number" min="1" max="24" step="1" value={config.periodMonths} onChange={e=>update("periodMonths",Math.min(24,Math.max(1,Math.floor(numeric(e.target.value)))))}/>
        </label>
        <label className="space-y-1 text-xs">Cobertura de estoque (dias)
          <Input type="number" min="0" max="365" value={config.coverageDays} onChange={e=>update("coverageDays",numeric(e.target.value))}/>
        </label>
        <label className="space-y-1 text-xs">Prazo de fornecedor (dias)
          <Input type="number" min="0" max="365" value={config.supplierLeadDays} onChange={e=>update("supplierLeadDays",numeric(e.target.value))}/>
        </label>
        <label className="space-y-1 text-xs">Segurança (%)
          <Input type="number" min="0" max="200" value={config.safetyPct} onChange={e=>update("safetyPct",numeric(e.target.value))}/>
        </label>
        <label className="space-y-1 text-xs">Margem mínima (%)
          <Input type="number" min="0" max="100" value={config.minimumMarginPct} onChange={e=>update("minimumMarginPct",numeric(e.target.value))}/>
        </label>
      </div>
      <div className="mt-3 max-w-xs space-y-1 text-xs">
        <label>Orçamento de compras (R$)</label>
        <Input type="number" min="0" step="100" value={config.budget} onChange={e=>update("budget",numeric(e.target.value))}/>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Parâmetros e estoque atual ficam salvos nesta conta e navegador. Sem informar o estoque atual, a sugestão de compra fica pendente.</p>
    </Panel>

    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Kpi label="Receita analisada" value={fmtBRL(report.totalRevenue)}/>
      <Kpi label="SKU distintos identificados" value={fmtNum(report.rows.length)}/>
      <Kpi label="Top 20 produtos faturam" value={fmtPct(report.top20ProductsPct)} hint={"Participação dos "+report.top20ProductsCount+" maiores SKUs."}/>
      <Kpi label="20% dos SKUs representam" value={fmtPct(report.topTwentyPct)} hint={"Os "+report.topTwentyCount+" SKUs com maior faturamento."}/>
      <Kpi label="SKUs para alcançar 80%" value={fmtNum(report.paretoCount)} hint={fmtPct(report.paretoSkuPct)+" dos SKUs identificados."}/>
      <Kpi label="Faturamento sem SKU validado" value={fmtBRL(report.unresolvedRevenue)} tone={report.unresolvedRevenue>0?"negative":"default"}/>
      <Kpi label="Capital para reposição elegível" value={fmtBRL(report.totalPurchaseCapital)}/>
      <Kpi label="Sugestão dentro do orçamento" value={fmtBRL(report.plannedSpend)}/>
      <Kpi label="Itens que precisam de revisão" value={fmtNum(report.incompletePurchases)} />
      <Kpi label="Orçamento disponível" value={config.budget>0?fmtBRL(config.budget):"Não informado"}/>
    </div>

    <Panel title="Curva de Pareto — faturamento por SKU" hint="Barras: faturamento dos 20 principais SKUs. Linha: participação acumulada sobre o faturamento TOTAL do período. Não se presume que 20% dos produtos representem exatamente 80% da receita.">
      {chart.length===0?<Alert tone="info">Importe as vendas e concilie os SKUs para montar a curva.</Alert>:
      <div className="h-[370px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={chart} margin={{top:12,right:20,left:8,bottom:40}}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)"/>
            <XAxis dataKey="sku" interval={0} angle={-35} textAnchor="end" height={70} tick={{fontSize:10}}/>
            <YAxis yAxisId="valor" tickFormatter={v=>fmtNum(Number(v))} width={65} fontSize={11}/>
            <YAxis yAxisId="pct" orientation="right" domain={[0,100]} tickFormatter={v=>String(v)+"%"} width={44} fontSize={11}/>
            <Tooltip formatter={(value,name)=>name==="Acumulado"?fmtPct(Number(value)):fmtBRL(Number(value))}/>
            <Legend verticalAlign="top"/>
            <Bar dataKey="faturamento" name="Faturamento" fill="var(--chart-1)" yAxisId="valor" maxBarSize={28}/>
            <Line dataKey="acumulado" name="Acumulado" yAxisId="pct" stroke="var(--chart-2)" strokeWidth={2} dot={{r:2}}/>
          </ComposedChart>
        </ResponsiveContainer>
      </div>}
      {report.unresolvedRevenue>0&&<Alert>A curva por SKU é parcial: há {fmtBRL(report.unresolvedRevenue)} sem correspondência verificada. Revise os SKUs abaixo antes de tomar decisões.</Alert>}
    </Panel>

    <Panel title="Guia de compras e reposição" hint="A = SKUs necessários para alcançar aproximadamente 80% da receita; B = próximos até 95%; C = restante. A recomendação também considera margem, estoque, custos confirmados e vendas em aberto.">
      <div className="mb-3 flex flex-wrap gap-2">
        <Button variant={onlyPriority?"default":"outline"} onClick={()=>setOnlyPriority(x=>!x)}>{onlyPriority?"Mostrar todos":"Somente prioritários"}</Button>
        <Button variant="outline" disabled={!display.length} onClick={()=>downloadCsv([
          ["SKU","Produto","Curva","Participação %","Faturamento","Unidades","Margem %","Estoque atual","Estoque alvo","Necessidade","Comprar no orçamento","Capital reservado","Decisão"],
          ...display.map(x=>[x.sku,x.name,x.abc,x.sharePct.toFixed(2),x.revenue.toFixed(2),String(x.units),x.marginPct?.toFixed(2)??"Pendente",x.stock===null?"Não informado":String(x.stock),String(x.targetStock),x.buyUnits===null?"Pendente":String(x.buyUnits),x.budgetUnits===null?"Pendente":String(x.budgetUnits),x.budgetCapital===null?"Pendente":x.budgetCapital.toFixed(2),x.priority+" — "+x.reason]),
        ])}>Exportar guia CSV</Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead><tr className="border-b">
            <th className="p-2">SKU / Produto</th><th className="p-2">ABC</th>
            <th className="p-2">Faturamento</th><th className="p-2">Part. / acum.</th><th className="p-2">Unid. / mês</th>
            <th className="p-2">Margem</th><th className="p-2">Estoque atual</th><th className="p-2">Alvo</th>
            <th className="p-2">Necessidade</th><th className="p-2">Comprar no orçamento</th><th className="p-2">Capital reservado</th><th className="p-2">Orientação</th>
          </tr></thead>
          <tbody>{display.map(r=><tr key={r.sku} className="border-b align-top">
            <td className="min-w-44 p-2"><b>{r.sku}</b><div className="max-w-56 text-muted-foreground">{r.name}</div></td>
            <td className="p-2 font-bold">{r.abc}</td>
            <td className="p-2 whitespace-nowrap">{fmtBRL(r.revenue)}</td>
            <td className="p-2 whitespace-nowrap">{fmtPct(r.sharePct)} / {fmtPct(r.cumulativePct)}</td>
            <td className="p-2">{r.units} / {r.monthlyDemand.toFixed(1)}</td>
            <td className="p-2">{r.marginPct===null?"Pendente":fmtPct(r.marginPct)}</td>
            <td className="p-2"><Input className="min-w-20 max-w-24" type="number" min="0" step="1" placeholder="Informar" value={config.stockBySku[skuKey(r.sku)]??""} onChange={e=>inputStock(r.sku,e.target.value)}/></td>
            <td className="p-2">{r.targetStock}</td>
            <td className="p-2 font-bold">{r.buyUnits===null?"—":r.buyUnits}</td>
            <td className="p-2 font-bold">{r.budgetUnits===null?"Pendente":r.budgetUnits}</td>
            <td className="p-2 whitespace-nowrap">{r.budgetCapital===null?"Pendente":fmtBRL(r.budgetCapital)}</td>
            <td className="min-w-44 p-2"><b>{r.priority}</b><div className="text-muted-foreground">{r.reason}</div></td>
          </tr>)}</tbody>
        </table>
        {display.length===0&&<p className="p-5 text-center text-sm text-muted-foreground">Nenhum SKU para os filtros selecionados.</p>}
      </div>
    </Panel>

    <Panel title="Conciliação de SKU pelo nome do produto" hint="Especialmente para linhas com duas ou mais unidades: a quantidade da planilha representa unidades vendidas do mesmo item, não um kit automaticamente. Confirmar o SKU não altera a linha financeira original.">
      {!candidates.length?<p className="text-sm text-muted-foreground">Nenhum SKU individual pendente de identificação.</p>:
      <div className="space-y-3">{candidates.map(s=>{
        const match=resolveSingleSku(s,products,skuRules);
        const id=saleMatchKey(s);
        return <div key={id} className="grid gap-3 rounded-lg border p-3 text-sm md:grid-cols-[minmax(0,1fr)_minmax(190px,1fr)_auto] md:items-end">
          <div><b>{s.name}</b><p className="text-xs text-muted-foreground">SKU da planilha: {s.sku||"Vazio"} · {s.qty} un. · {s.month}</p><p className="text-xs text-muted-foreground">{match.reason}</p></div>
          <label className="space-y-1 text-xs">SKU correto do catálogo
            <select className="h-9 w-full rounded-md border border-input bg-background px-2" value={selection[id]??match.sku??""} onChange={e=>setSelection(old=>({...old,[id]:e.target.value}))}>
              <option value="">Selecionar SKU</option>
              {catalog.map(p=><option key={p.id} value={p.sku}>{p.sku} — {p.name}</option>)}
            </select>
          </label>
          <Button disabled={!(selection[id]??match.sku)} onClick={()=>{
            const sku=selection[id]??match.sku;
            if(!sku||!catalog.some(p=>p.sku===sku))return;
            setSkuRules(old=>[...old.filter(r=>r.key!==id),{key:id,sku,confirmedAt:new Date().toISOString()}]);
          }}>Confirmar SKU</Button>
        </div>;
      })}</div>}
      {sales.some(s=>isKit(s)&&resolveKit(s,products,kitRules).kind==="review")&&
        <p className="mt-3 text-sm">Existem kits pendentes: <Link to="/kits" className="font-semibold underline">Conferir composição dos kits</Link>.</p>}
    </Panel>
    <Panel title="Cuidados antes de efetuar compras" hint="O guia é uma recomendação operacional, não um pedido automático.">
      <div className="space-y-2">
        {report.warnings.map((warning,i)=><Alert tone="info" key={i}>{warning}</Alert>)}
        <p className="text-sm">Confira prazo de entrega, capital disponível, margem por SKU e giro real antes de comprar. Produtos com margem baixa, custo ausente ou SKU duvidoso devem ser revisados. Kits mistos não têm faturamento individual exato no relatório, portanto ficam em revisão.</p>
      </div>
    </Panel>
  </AppShell>;
}
