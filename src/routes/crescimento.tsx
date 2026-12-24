import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Line, LineChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis, Tooltip, Legend } from "recharts";
import { AppShell, Alert, Panel, Kpi } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtBRL, fmtNum, fmtPct } from "@/lib/finance";
import { useFinance } from "@/lib/store";
import { buildGrowthProjection, newGrowthPlan } from "@/lib/growth";
import type { GrowthPlan } from "@/lib/growth";

export const Route = createFileRoute("/crescimento")({ component: GrowthPage });
const monthName = (value: string) => new Date(value + "-01T12:00:00").toLocaleDateString("pt-BR",{month:"short",year:"2-digit"});

function GrowthPage() {
  const { sales, products, costs, adSpends, monthCloses, kitRules, skuRules, growthPlans, setGrowthPlan } = useFinance();
  const now = new Date();
  const [year,setYear] = useState(now.getFullYear());
  const [draft,setDraft] = useState<GrowthPlan | null>(null);
  const actualPlan = growthPlans.find(p=>p.year===year) ?? newGrowthPlan(year);
  const plan = draft?.year === year ? draft : actualPlan;
  const [saved,setSaved] = useState(false);
  const asOfMonth = now.toISOString().slice(0,7);
  const projection = useMemo(()=>buildGrowthProjection(plan,sales,products,adSpends,costs,monthCloses,kitRules,asOfMonth,skuRules),
    [plan,sales,products,adSpends,costs,monthCloses,kitRules,skuRules,asOfMonth]);
  const update = (field: keyof GrowthPlan, value: number) => {
    setDraft({...plan,[field]:Math.max(field==="adsChangePct"||field==="conversionGrowthPct" ? -90 : 0,value),updatedAt:new Date().toISOString()});
    setSaved(false);
  };
  const chartData = projection.months.map(m=>({mes:monthName(m.month),meta:m.target,realizado:m.actual,projetado:m.actual===null?m.projected:null}));
  return <AppShell title="Projeção de crescimento" subtitle="Metas anuais, ritmo de vendas, compras de estoque e cenários de publicidade, separados do resultado real.">
    <Panel title="Planejamento anual" hint="Estes campos alteram somente a projeção, nunca suas vendas importadas ou meses consolidados.">
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <label className="space-y-1 text-xs">Ano
          <Input type="number" min="2020" max="2100" value={year} onChange={e=>{setYear(Math.max(2020,Math.min(2100,Number(e.target.value)||now.getFullYear())));setDraft(null);setSaved(false);}}/>
        </label>
        <label className="space-y-1 text-xs">Meta anual (R$)
          <Input type="number" min="0" step="100" value={plan.revenueGoal} onChange={e=>update("revenueGoal",Number(e.target.value))}/>
        </label>
        <label className="space-y-1 text-xs">Cenário de aumento de vendas (%)
          <Input type="number" min="-90" max="500" value={plan.conversionGrowthPct} onChange={e=>update("conversionGrowthPct",Number(e.target.value))}/>
        </label>
        <label className="space-y-1 text-xs">Mudança no investimento ADS (%)
          <Input type="number" min="-90" max="500" value={plan.adsChangePct} onChange={e=>update("adsChangePct",Number(e.target.value))}/>
        </label>
        <label className="space-y-1 text-xs">Meses de cobertura em estoque
          <Input type="number" min="0.25" max="12" step="0.25" value={plan.inventoryCoverMonths} onChange={e=>update("inventoryCoverMonths",Number(e.target.value))}/>
        </label>
        <label className="space-y-1 text-xs">Estoque de segurança (%)
          <Input type="number" min="0" max="200" step="5" value={plan.safetyStockPct} onChange={e=>update("safetyStockPct",Number(e.target.value))}/>
        </label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={()=>{setGrowthPlan(plan);setDraft(null);setSaved(true);}}>Salvar planejamento</Button>
        {saved&&<span className="text-xs text-success">Planejamento salvo nesta conta e navegador.</span>}
      </div>
    </Panel>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Kpi label="Meta anual" value={fmtBRL(projection.annualGoal)}/>
      <Kpi label="Faturamento realizado" value={fmtBRL(projection.realizedRevenue)}/>
      <Kpi label="Falta para a meta" value={fmtBRL(projection.remainingGoal)}/>
      <Kpi label="Meta mensal restante" value={fmtBRL(projection.targetMonthlyRemaining)}/>
      <Kpi label="Progresso da meta" value={fmtPct(projection.completionPct)}/>
      <Kpi label="Média mensal recente" value={fmtBRL(projection.averageRevenue)}/>
      <Kpi label="Receita mensal simulada" value={fmtBRL(projection.projectedMonthlyRevenue)}/>
      <Kpi label="Resultado operacional simulado" value={projection.projectedMonthlyOperating===null?"Pendente":fmtBRL(projection.projectedMonthlyOperating)}/>
      <Kpi label="ADS mensal simulado" value={fmtBRL(projection.projectedMonthlyAds)}/>
      <Kpi label="Capital para reposição" value={fmtBRL(projection.purchaseCapital)}/>
      <Kpi label="Crescimento mensal necessário" value={projection.requiredMonthGrowthPct===null?"Pendente":fmtPct(projection.requiredMonthGrowthPct)}/>
      <Kpi label="Meses futuros" value={fmtNum(projection.monthsRemaining)}/>
    </div>
    <Panel title="Meta x realizado x projeção" hint="O realizado vem dos relatórios. A projeção usa a média de até 3 meses e o cenário escolhido.">
      <div className="h-[320px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartData} margin={{top:10,right:16,left:8,bottom:8}}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)"/>
            <XAxis dataKey="mes" fontSize={11}/>
            <YAxis fontSize={11} width={65} tickFormatter={v=>String(Math.round(Number(v)/1000))+"k"}/>
            <Tooltip formatter={v=>fmtBRL(Number(v))}/>
            <Legend/>
            <Line type="monotone" dataKey="meta" name="Meta do mês" stroke="var(--chart-1)" strokeWidth={2} dot={false}/>
            <Line type="monotone" dataKey="realizado" name="Realizado" stroke="var(--success)" strokeWidth={2} connectNulls={false}/>
            <Line type="monotone" dataKey="projetado" name="Simulação" stroke="var(--chart-2)" strokeWidth={2} strokeDasharray="6 4" connectNulls={false}/>
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Panel>
    <Panel title="Estoque necessário para alcançar a meta" hint="Mix baseado nos últimos até 3 meses com vendas. Quantidades incluem componentes de kits identificados.">
      {!projection.stock.length?<Alert tone="info">Importe vendas e confira os custos em <Link to="/produtos" className="underline">Produtos e preços</Link>. Para kits, confira os componentes em <Link to="/kits" className="underline">Conferir kits</Link>.</Alert>:
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b"><th className="p-2">SKU</th><th className="p-2">Produto</th><th className="p-2">Demanda mensal</th><th className="p-2">Estoque recomendado</th><th className="p-2">Estoque atual</th><th className="p-2">Comprar</th><th className="p-2">Capital de compra</th></tr></thead>
          <tbody>{projection.stock.map(item=><tr className="border-b" key={item.sku}>
            <td className="p-2 font-semibold">{item.sku}</td><td className="p-2">{item.name}</td>
            <td className="p-2">{fmtNum(Math.ceil(item.monthlyUnits))}</td>
            <td className="p-2">{fmtNum(item.requiredUnits)}</td>
            <td className="p-2"><Input className="min-w-20 max-w-28" type="number" min="0" step="1" value={plan.currentStock[item.sku.toUpperCase()]??0}
              onChange={e=>{setDraft({...plan,currentStock:{...plan.currentStock,[item.sku.toUpperCase()]:Math.max(0,Math.floor(Number(e.target.value)||0))},updatedAt:new Date().toISOString()});setSaved(false);}}/></td>
            <td className="p-2 font-bold">{fmtNum(item.purchaseUnits)}</td>
            <td className="p-2">{item.purchaseCapital===null?"CMV pendente":fmtBRL(item.purchaseCapital)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </Panel>
    <Panel title="Estratégia e recomendações" hint="As orientações se baseiam no histórico importado, nos custos e nas hipóteses informadas.">
      <div className="space-y-2 text-sm">
        {projection.annualGoal>0&&<p>Para alcançar a meta de {fmtBRL(projection.annualGoal)}, faltam <strong>{fmtBRL(projection.remainingGoal)}</strong> nos {projection.monthsRemaining} meses restantes.</p>}
        <p>O investimento mensal simulado em Mercado Ads é <strong>{fmtBRL(projection.projectedMonthlyAds)}</strong>. Aumentar publicidade não garante aumento de vendas; compare margens e vendas atribuídas ao ADS antes de ampliar.</p>
        <p>O capital estimado para reposição é <strong>{fmtBRL(projection.purchaseCapital)}</strong> nos SKUs com custo conhecido. Confirme prazos de fornecedores e caixa disponível antes de comprar.</p>
        {projection.warnings.map((warning,i)=><Alert key={i} tone="info">{warning}</Alert>)}
        <p className="text-xs text-muted-foreground">Projeções não são resultados realizados e podem ficar incompletas quando custos ou kits não forem conferidos.</p>
      </div>
    </Panel>
  </AppShell>;
}
