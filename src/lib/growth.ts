import type { Product, FixedCost } from "./finance";
import { totalFixed } from "./finance";
import type { SaleRecord, AdSpend, MonthClose } from "./market-report";
import type { KitRule } from "./kits";
import { resolveKit, soldUnits, isKit } from "./kits";
import { resolveSingleSku } from "./product-match";
import type { SkuRule } from "./product-match";
import { summarizeMonth } from "./report-finance";

/** Metas e cenários são planejamento: não reescrever os dados reais importados. */
export interface GrowthPlan {
  year: number;
  revenueGoal: number;
  adsChangePct: number;
  conversionGrowthPct: number;
  safetyStockPct: number;
  inventoryCoverMonths: number;
  currentStock: Record<string, number>;
  updatedAt: string;
}

export const newGrowthPlan = (year: number): GrowthPlan => ({
  year, revenueGoal: 0, adsChangePct: 0, conversionGrowthPct: 0,
  safetyStockPct: 15, inventoryCoverMonths: 1, currentStock: {},
  updatedAt: new Date().toISOString(),
});

export interface StockProjection {
  sku: string;
  name: string;
  historicUnits: number;
  historicRevenue: number;
  avgUnitPrice: number;
  monthlyUnits: number;
  requiredUnits: number;
  currentUnits: number;
  purchaseUnits: number;
  unitAcquisition: number | null;
  purchaseCapital: number | null;
  missingCost: boolean;
}
export interface GrowthMonth {
  month: string;
  actual: number | null;
  projected: number;
  target: number;
  operatingActual: number | null;
  cumulativeActual: number;
}
export interface GrowthResult {
  year: number;
  annualGoal: number;
  realizedRevenue: number;
  remainingGoal: number;
  targetMonthlyRemaining: number;
  monthsRemaining: number;
  completionPct: number;
  months: GrowthMonth[];
  stock: StockProjection[];
  purchaseCapital: number;
  missingStockCosts: number;
  averageRevenue: number;
  projectedMonthlyRevenue: number;
  projectedMonthlyOperating: number | null;
  projectedMonthlyAds: number;
  requiredMonthGrowthPct: number | null;
  pendingKits: number;
  pendingCosts: number;
  monthsWithRealData: number;
  warnings: string[];
}

const safe = (n: number) => Number.isFinite(n) ? n : 0;
const limit = (n: number, min: number, max: number) => Math.min(max, Math.max(min, safe(n)));
const key = (sku: string) => sku.trim().toUpperCase();

export function buildGrowthProjection(
  plan: GrowthPlan, sales: SaleRecord[], products: Product[],
  ads: AdSpend[], costs: FixedCost[], closes: MonthClose[], kitRules: KitRule[],
  asOfMonth: string, skuRules: SkuRule[] = [],
): GrowthResult {
  const year = plan.year;
  const prefix = year + "-";
  const salesMonths = [...new Set(sales.filter(r => r.month.startsWith(prefix)).map(r => r.month))].sort();
  const closeMonths = [...new Set(closes.filter(c => c.month.startsWith(prefix)).map(c => c.month))].sort();
  const completed = [...new Set([...salesMonths,...closeMonths])].sort();
  const actualMap = new Map(completed.map(month => {
    const frozen = closes.find(c=>c.month===month);
    const dynamic = frozen ? null : summarizeMonth(month,sales,products,ads,costs,kitRules,skuRules);
    return [month,{
      revenue: frozen?.revenue ?? dynamic?.revenue ?? 0,
      operating: frozen?.operating ?? dynamic?.operating ?? 0,
    }] as const;
  }));
  // Para o planejamento do próximo ano, aproveitar os últimos meses anteriores
  // com vendas; não depender de já existirem vendas dentro do ano da meta.
  const referenceMonths = [...new Set(sales.filter(r=>r.month<=asOfMonth && r.month<=String(year)+"-12").map(r=>r.month))].sort().slice(-3);
  const recentMonthly=referenceMonths.map(month=>{
    const frozen=closes.find(c=>c.month===month);
    return frozen?.revenue??summarizeMonth(month,sales,products,ads,costs,kitRules,skuRules).revenue;
  });
  const averageRevenue = recentMonthly.length
    ? recentMonthly.reduce((a,b)=>a+b,0)/recentMonthly.length : 0;
  const realizedRevenue = [...actualMap.values()].reduce((s,x)=>s+x.revenue,0);
  const remainingGoal = Math.max(0,safe(plan.revenueGoal)-realizedRevenue);
  const monthIndex = asOfMonth.startsWith(prefix) ? Number(asOfMonth.slice(5,7)) : year < Number(asOfMonth.slice(0,4)) ? 12 : 0;
  const nextMonthIndex = Math.max(monthIndex, ...completed.map(m=>Number(m.slice(5,7))),0);
  const monthsRemaining = Math.max(0,12-nextMonthIndex);
  const targetMonthlyRemaining = monthsRemaining ? remainingGoal/monthsRemaining : 0;
  const growth = limit(plan.conversionGrowthPct,-90,500)/100;
  const projectedMonthlyRevenue = averageRevenue*(1+growth);
  const currentAds = (() => {
    const candidates=[...new Set(ads.map(x=>x.month))].filter(m=>m<=asOfMonth).sort().slice(-3);
    return candidates.length ? ads.filter(a=>candidates.includes(a.month)).reduce((sum,a)=>sum+a.amount,0)/candidates.length : 0;
  })();
  const projectedMonthlyAds = currentAds*(1+limit(plan.adsChangePct,-100,500)/100);
  const currentAvgAds = referenceMonths.length ? referenceMonths.reduce((sum,m)=>sum+ads.filter(x=>x.month===m).reduce((s,x)=>s+x.amount,0),0)/referenceMonths.length : 0;
  // Histórico de contribuição já inclui ADS; fazer ajuste apenas pela diferença.
  const recentMarginMonths = referenceMonths.map(m => {
    const frozen=closes.find(c=>c.month===m);
    const result=frozen ?? summarizeMonth(m,sales,products,ads,costs,kitRules,skuRules);
    return {revenue:result.revenue, contribution:result.contribution};
  });
  const rSum=recentMarginMonths.reduce((sum,x)=>sum+x.revenue,0);
  const contributionRatio=rSum>0 ? recentMarginMonths.reduce((sum,x)=>sum+x.contribution,0)/rSum : null;
  const projectedMonthlyOperating=contributionRatio===null ? null :
    projectedMonthlyRevenue*contributionRatio - (projectedMonthlyAds-currentAvgAds) - totalFixed(costs);
  const baseRatio=averageRevenue>0 && targetMonthlyRemaining>0 ? targetMonthlyRemaining/averageRevenue : null;
  const requiredMonthGrowthPct=baseRatio===null ? null : (baseRatio-1)*100;

  const months: GrowthMonth[]=[];
  let cumulative=0;
  for(let i=1;i<=12;i++){
    const month=prefix+String(i).padStart(2,"0");
    const actual=actualMap.get(month);
    if(actual)cumulative+=actual.revenue;
    months.push({
      month,actual:actual?.revenue??null,
      operatingActual:actual?.operating??null,
      projected:actual ? actual.revenue : i<=nextMonthIndex ? 0 : projectedMonthlyRevenue,
      target:i<=nextMonthIndex ? actual?.revenue??0 : targetMonthlyRemaining,
      cumulativeActual:cumulative,
    });
  }
  // Últimos três meses com dados; ignorar linhas canceladas e não inventar
  // componentes de kits sem mapeamento conclusivo.
  const historyMonths=referenceMonths;
  const history = sales.filter(r=>historyMonths.includes(r.month) && !r.cancelled);
  const catalog = new Map(products.filter(p=>p.marketplace==="Mercado Livre").map(p=>[key(p.sku),p]));
  const aggregate=new Map<string,{sku:string;name:string;qty:number;revenue:number}>();
  let pendingKits=0;
  for(const sale of history){
    const res=isKit(sale)?resolveKit(sale,products,kitRules):(()=>{
      const match=resolveSingleSku(sale,products,skuRules);
      return match.sku && match.status==="matched"?{kind:"single" as const,parts:[{sku:match.sku,units:1}]}:{kind:"review" as const,parts:[]};
    })();
    if(res.kind==="review"){if(sale.isKit||/\bkit\b|\bcombo\b|\bpack\b/i.test(sale.name))pendingKits++;continue;}
    const totalUnits=res.parts.reduce((s,p)=>s+p.units,0);
    for(const part of res.parts){
      const p=catalog.get(key(part.sku));
      if(!p)continue;
      const row=aggregate.get(key(part.sku))??{sku:p.sku,name:p.name,qty:0,revenue:0};
      row.qty+=soldUnits(sale,part);
      row.revenue+=sale.revenue*(part.units/totalUnits);
      aggregate.set(key(part.sku),row);
    }
  }
  const referenceRevenue=[...aggregate.values()].reduce((s,x)=>s+x.revenue,0);
  const demandRatio=referenceRevenue>0 ? targetMonthlyRemaining/(referenceRevenue/Math.max(1,historyMonths.length)) : 0;
  const cover=limit(plan.inventoryCoverMonths,0.25,12);
  const safety=1+limit(plan.safetyStockPct,0,200)/100;
  const stock=[...aggregate.values()].sort((a,b)=>b.revenue-a.revenue).map(r=>{
    const p=catalog.get(key(r.sku))!;
    const price=r.qty>0?r.revenue/r.qty:0;
    const expectedMonthly=historyMonths.length? r.qty/historyMonths.length*demandRatio : 0;
    const requiredUnits=Math.ceil(expectedMonthly*cover*safety);
    const currentUnits=Math.max(0,Math.floor(safe(plan.currentStock[key(r.sku)]??0)));
    const purchaseUnits=Math.max(0,requiredUnits-currentUnits);
    const missingCost=p.costConfirmed!==true;
    const unitAcquisition=missingCost?null:p.purchasePrice+p.acquisitionFreight;
    return {sku:r.sku,name:r.name,historicUnits:r.qty,historicRevenue:r.revenue,
      avgUnitPrice:price,monthlyUnits:expectedMonthly,requiredUnits,currentUnits,
      purchaseUnits,unitAcquisition,purchaseCapital:unitAcquisition===null?null:purchaseUnits*unitAcquisition,missingCost};
  });
  const warnings:string[]=[];
  if(!completed.length)warnings.push("Ainda não há vendas realizadas no ano da meta; as estimativas usam vendas anteriores, quando disponíveis.");
  if(!history.length)warnings.push("Sem vendas recentes para estimar o estoque por SKU.");
  if(pendingKits)warnings.push(pendingKits+" venda(s) de kit precisam de conferência para dimensionar o estoque.");
  const missingStockCosts=stock.filter(x=>x.missingCost).length;
  if(missingStockCosts)warnings.push(missingStockCosts+" SKU(s) sem CMV confirmado; capital para compras é parcial.");
  if(realizedRevenue>0 && monthsRemaining===0 && remainingGoal>0)warnings.push("Ano encerrado: a meta não foi integralmente atingida.");
  warnings.push("ADS e crescimento são hipóteses independentes; aumentar ADS não garante mais vendas.");
  return {year,annualGoal:safe(plan.revenueGoal),realizedRevenue,remainingGoal,
    targetMonthlyRemaining,monthsRemaining,completionPct:plan.revenueGoal>0?realizedRevenue/plan.revenueGoal*100:0,
    months,stock,purchaseCapital:stock.reduce((s,x)=>s+(x.purchaseCapital??0),0),
    missingStockCosts,averageRevenue,projectedMonthlyRevenue,
    projectedMonthlyOperating,projectedMonthlyAds,requiredMonthGrowthPct,pendingKits,
    pendingCosts:stock.filter(s=>s.missingCost).length,monthsWithRealData:completed.length,warnings};
}
