import type { Product } from "./finance";
import type { SaleRecord } from "./market-report";
import type { KitRule } from "./kits";
import { isKit, resolveKit } from "./kits";
import type { SkuRule } from "./product-match";
import { resolveSingleSku, skuKey } from "./product-match";

export interface PurchaseConfig {
  periodMonths:number;
  coverageDays:number;
  supplierLeadDays:number;
  safetyPct:number;
  minimumMarginPct:number;
  budget:number;
  stockBySku:Record<string,number>;
}
export const defaultPurchaseConfig=():PurchaseConfig=>({
  periodMonths:3,coverageDays:30,supplierLeadDays:10,safetyPct:15,
  minimumMarginPct:10,budget:0,stockBySku:{},
});
export interface PurchaseRow {
  sku:string; name:string; revenue:number; paid:number; units:number;
  sharePct:number; cumulativePct:number; abc:"A"|"B"|"C"; inTopTwenty:boolean;
  monthlyDemand:number; avgSalePrice:number; unitPurchaseCost:number|null;
  unitContribution:number|null; marginPct:number|null;
  stock:number|null; targetStock:number; buyUnits:number|null; investment:number|null;
  priority:"Priorizar"|"Acompanhar"|"Revisar";
  budgetUnits:number|null;
  budgetCapital:number|null;
  reason:string; provisional:boolean; allocationEstimated:boolean;
}
export interface PurchaseAnalysis {
 rows:PurchaseRow[];
 totalRevenue:number;
 allocatedRevenue:number;
 unresolvedRevenue:number;
 unresolvedLines:number;
 provisionalLines:number;
 topTwentyRevenue:number;
 top20ProductsPct:number;
 top20ProductsCount:number;
 topTwentyPct:number;
 topTwentyCount:number;
 paretoCount:number;
 paretoSkuPct:number;
 aRevenuePct:number;
 totalPurchaseCapital:number;
 incompletePurchases:number;
 budget:number;
 plannedSpend:number;
 monthsUsed:string[];
 warnings:string[];
}
type Aggregate={
 sku:string;name:string;units:number;revenue:number;payout:number;
 provisional:boolean;estimated:boolean;needsReview:boolean;
};

export function analyzePurchases(
 sales:SaleRecord[], products:Product[], kitRules:KitRule[], skuRules:SkuRule[],
 config:PurchaseConfig, asOfMonth?:string,
):PurchaseAnalysis{
 const latest=asOfMonth??[...sales.map(s=>s.month)].sort().at(-1);
 const nMonths=Math.min(24,Math.max(1,Math.floor(config.periodMonths)||1));
 const months:string[]=[];
 if(latest && /^\d{4}-\d{2}$/.test(latest)){
   const [year,month]=latest.split("-").map(Number);
   for(let i=nMonths-1;i>=0;i--){
     const date=new Date(Date.UTC(year!,month!-1-i,1));
     months.push(date.toISOString().slice(0,7));
   }
 }
 const selected=sales.filter(s=>months.includes(s.month)&&!s.cancelled);
 const bySku=new Map(products.filter(p=>p.marketplace==="Mercado Livre"&&p.sku.trim()).map(p=>[skuKey(p.sku),p]));
 const rows=new Map<string,Aggregate>();
 let unresolvedRevenue=0,unresolvedLines=0,provisionalLines=0;
 let totalRevenue=0;
 for(const sale of selected){
   totalRevenue+=sale.revenue;
   if(sale.provisional)provisionalLines++;
   let parts:{sku:string;units:number}[];
   let review=false;
   let estimated=false;
   if(isKit(sale)){
     const resolved=resolveKit(sale,products,kitRules);
     if(resolved.kind==="review"){unresolvedLines++;unresolvedRevenue+=sale.revenue;continue;}
     parts=resolved.parts;
     review=resolved.source!=="confirmed";
     estimated=parts.length>1;
   } else {
     const resolved=resolveSingleSku(sale,products,skuRules);
     if(resolved.status==="review"||!resolved.sku){unresolvedLines++;unresolvedRevenue+=sale.revenue;continue;}
     parts=[{sku:resolved.sku,units:1}];
     review=resolved.status==="suggested";
   }
   const denominator=parts.reduce((s,p)=>s+p.units,0);
   if(denominator<=0){unresolvedLines++;unresolvedRevenue+=sale.revenue;continue;}
   for(const part of parts){
     const product=bySku.get(skuKey(part.sku));
     if(!product){unresolvedLines++;unresolvedRevenue+=sale.revenue;break;}
     const id=skuKey(product.sku);
     const prev=rows.get(id)??{sku:product.sku,name:product.name,units:0,revenue:0,payout:0,provisional:false,estimated:false,needsReview:false};
     const fraction=part.units/denominator;
     // Valor de venda/repasse da linha conta apenas uma vez, mesmo em kits.
     prev.units+=sale.qty*part.units;
     prev.revenue+=sale.revenue*fraction;
     prev.payout+=sale.payout*fraction;
     prev.provisional ||=sale.provisional;
     prev.estimated ||=estimated;
     prev.needsReview ||=review;
     rows.set(id,prev);
   }
 }
 const ordered=[...rows.values()].sort((a,b)=>b.revenue-a.revenue||a.sku.localeCompare(b.sku));
 const allocatedRevenue=ordered.reduce((s,r)=>s+r.revenue,0);
 const n=ordered.length,topTwentyCount=Math.max(0,Math.ceil(n*0.20));
 const top20ProductsCount=Math.min(20,n);
 const top20ProductsRevenue=ordered.slice(0,20).reduce((s,r)=>s+r.revenue,0);
 const topTwentyRevenue=ordered.slice(0,topTwentyCount).reduce((s,r)=>s+r.revenue,0);
 const dailyDivider=months.length*30; // inclui meses sem venda para não superestimar o giro.
 let accumulated=0,paretoCount=0;
 const allRows=ordered.map((r,i):PurchaseRow=>{
   const before=accumulated;
   accumulated+=r.revenue;
   const sharePct=totalRevenue>0?r.revenue/totalRevenue*100:0;
   const cumulativePct=totalRevenue>0?accumulated/totalRevenue*100:0;
   // A: até atingir a primeira vez 80%, B: até 95%, C: restante.
   const abc:"A"|"B"|"C"=totalRevenue<=0?"C":before/totalRevenue<0.8?"A":before/totalRevenue<0.95?"B":"C";
   if(abc==="A")paretoCount++;
   const product=bySku.get(skuKey(r.sku))!;
   const avgSalePrice=r.units>0?r.revenue/r.units:0;
   const unitPurchaseCost=product.costConfirmed===true
     ?product.purchasePrice+product.acquisitionFreight:null;
   const variableUnit=product.packaging+product.otherProductCosts+product.otherSellingCosts;
   const unitContribution=r.units>0&&unitPurchaseCost!==null?r.payout/r.units-unitPurchaseCost-variableUnit:null;
   const marginPct=unitContribution!==null&&avgSalePrice>0?unitContribution/avgSalePrice*100:null;
   const monthlyDemand=months.length?r.units/months.length:0;
   const demandPerDay=dailyDivider>0?r.units/dailyDivider:0;
   const horizon=Math.max(0,config.coverageDays)+Math.max(0,config.supplierLeadDays);
   const targetStock=Math.ceil(demandPerDay*horizon*(1+Math.max(0,config.safetyPct)/100));
   const savedStock=config.stockBySku[skuKey(r.sku)];
   const stock=typeof savedStock==='number' && Number.isFinite(savedStock)&&savedStock>=0?Math.floor(savedStock):null;
   const buyUnits=stock===null?null:Math.max(0,targetStock-stock);
   const investment=buyUnits!==null&&unitPurchaseCost!==null?buyUnits*unitPurchaseCost:null;
   const goodMargin=marginPct!==null&&marginPct>=config.minimumMarginPct;
   const actionable=stock!==null&&unitPurchaseCost!==null&&!r.needsReview&&!r.provisional&&!r.estimated&&goodMargin;
   const priority=actionable&&abc==="A"?"Priorizar":actionable?"Acompanhar":"Revisar";
   let reason=priority==="Priorizar"?"SKU de maior participação, margem e custo conferidos":
     priority==="Acompanhar"?"Avaliar reposição conforme giro e caixa":
     stock===null?"Informe o estoque atual":
     r.needsReview?"Confirme o SKU ou a composição do kit":
     r.estimated?"Kit misto: rateio financeiro estimado":
     r.provisional?"Há vendas ainda não concluídas":
     unitPurchaseCost===null?"Confirme o custo de aquisição":
     !goodMargin?"Margem insuficiente para recomendar compra":"Conferir antes de comprar";
   return {sku:r.sku,name:r.name,revenue:r.revenue,paid:r.payout,units:r.units,
     sharePct,cumulativePct,abc,inTopTwenty:i<topTwentyCount,monthlyDemand,
     avgSalePrice,unitPurchaseCost,unitContribution,marginPct,stock,targetStock,
     buyUnits,investment,priority,reason,budgetUnits:null,budgetCapital:null,provisional:r.provisional,allocationEstimated:r.estimated};
 });
 const totalPurchaseCapital=allRows.filter(r=>r.priority!=="Revisar").reduce((s,r)=>s+(r.investment??0),0);
 // Roteiro de compra dentro de orçamento: prioriza A, depois B/C.
 // Não faz alocação para SKUs pendentes de validação.
 let balance=config.budget>0?config.budget:Infinity;
 for(const r of [...allRows].sort((a,b)=>{
   const rank=(x:PurchaseRow)=>x.abc==="A"?0:x.abc==="B"?1:2;
   return rank(a)-rank(b)||(b.marginPct??0)-(a.marginPct??0)||b.revenue-a.revenue;
 })){
   if(r.priority==="Revisar"||r.buyUnits===null||r.unitPurchaseCost===null)continue;
   const qty=r.unitPurchaseCost<=0?r.buyUnits:Math.min(r.buyUnits,Math.floor((balance+1e-8)/r.unitPurchaseCost));
   r.budgetUnits=qty;
   r.budgetCapital=qty*r.unitPurchaseCost;
   balance-=r.budgetCapital;
 }
 const plannedSpend=allRows.reduce((sum,r)=>sum+(r.budgetCapital??0),0);
 const incompletePurchases=allRows.filter(r=>r.priority==="Revisar"||r.investment===null).length;
 const warnings:string[]=[];
 if(unresolvedLines)warnings.push(unresolvedLines+" linha(s) sem SKU confirmado: "+unresolvedRevenue.toLocaleString("pt-BR",{style:"currency",currency:"BRL"})+" não foram distribuídos na curva por SKU.");
 if(provisionalLines)warnings.push(provisionalLines+" linha(s) ainda não concluídas; recomendações relacionadas exigem conferência.");
 if(ordered.some(r=>r.estimated))warnings.push("Kit misto com receita rateada por quantidade: não representa preço exato de cada componente.");
 if(!selected.length)warnings.push("Não há vendas no período selecionado. Importe relatórios para analisar as compras.");
 const activeMonths=new Set(selected.map(s=>s.month)).size;
 if(activeMonths<months.length && selected.length)warnings.push("Alguns meses do período não possuem vendas importadas; confira se faltam relatórios antes de confiar na demanda.");
 if(incompletePurchases)warnings.push(incompletePurchases+" SKU(s) exigem revisão de estoque, custo, margem ou identificação.");
 if(config.budget>0&&totalPurchaseCapital>config.budget)warnings.push("Capital recomendado ultrapassa o orçamento definido. Priorize itens de curva A com margem positiva.");
 return {rows:allRows,totalRevenue,allocatedRevenue,unresolvedRevenue,unresolvedLines,provisionalLines,
   topTwentyRevenue,topTwentyPct:totalRevenue>0?topTwentyRevenue/totalRevenue*100:0,
   top20ProductsCount,top20ProductsPct:totalRevenue>0?top20ProductsRevenue/totalRevenue*100:0,
   topTwentyCount,paretoCount,paretoSkuPct:n?paretoCount/n*100:0,
   aRevenuePct:totalRevenue>0?allRows.filter(r=>r.abc==="A").reduce((s,r)=>s+r.revenue,0)/totalRevenue*100:0,
   totalPurchaseCapital,incompletePurchases,budget:config.budget,plannedSpend,
   monthsUsed:months,warnings};
}
