import type { Product, FixedCost } from "./finance";
import { totalFixed } from "./finance";
import { resolveKit, isKit } from "./kits";
import { resolveSingleSku } from "./product-match";
import type { SkuRule } from "./product-match";
import type { KitRule } from "./kits";
import type { SaleRecord, AdSpend, MonthClose } from "./market-report";
export interface MonthSummary {
  month: string; orders: number; units: number; revenue: number; payout: number; saleFees: number; shippingFees: number;
  adjustments: number; cmv: number; otherVariable: number; ads: number; fixed: number; contribution: number;
  contributionPct: number; operating: number; breakeven: number | null; pending: number; provisional: number;
  discrepancies: number; cancelled: number; rows: ProductSummary[];
}
export interface ProductSummary {
  sku: string; name: string; qty: number; revenue: number; payout: number; cost: number; contribution: number;
  mcPct: number; pending: boolean;
}
export function summarizeMonth(month: string, sales: SaleRecord[], products: Product[], ads: AdSpend[], costs: FixedCost[], kitRules: KitRule[] = [], skuRules: SkuRule[] = []): MonthSummary {
  const monthly = sales.filter(r => r.month === month);
  const valid = monthly.filter(r => !r.cancelled);
  const productsBySku = new Map(products.filter(p => p.marketplace === "Mercado Livre").map(p => [p.sku.trim().toUpperCase(), p]));
  const rowsMap = new Map<string, ProductSummary>();
  let revenue=0,payout=0,saleFees=0,shippingFees=0,adjustments=0,cmv=0,otherVariable=0,pending=0,provisional=0,discrepancies=0,units=0;
  for (const r of valid) {
    revenue+=r.revenue; payout+=r.payout; saleFees+=r.saleFee; shippingFees+=r.shippingFee; adjustments+=r.adjustments; units+=r.qty;
    if (r.provisional) provisional++;
    if (Math.abs(r.discrepancy)>0.02) discrepancies++;
    const resolved=isKit(r)?resolveKit(r,products,kitRules):(()=>{
      const match=resolveSingleSku(r,products,skuRules);
      return match.sku?{kind:"single" as const,source:match.status,parts:[{sku:match.sku,units:1}]}:{kind:"review" as const,source:"pending",parts:[]};
    })();
    // Um kit é uma única venda financeira, porém contém várias unidades físicas.
    // Repasse/tarifas são contabilizados UMA vez e somente rateados para exibição.
    // O custo dos componentes usa exclusivamente os SKUs originais e seus custos.
    const components=resolved.kind==="review" ? [] : resolved.parts;
    const physicalQty=components.reduce((sum,part)=>sum+part.units*r.qty,0);
    units+=Math.max(0,physicalQty-r.qty);
    const missing=resolved.kind==="review" || resolved.source==="suggested" || components.some(part=>{
      const product=productsBySku.get(part.sku.trim().toUpperCase());
      return !product || product.costConfirmed!==true;
    });
    if(missing)pending++;
    let kitCmv=0,kitOther=0;
    for(const part of components){
      const p=productsBySku.get(part.sku);
      if(!p)continue;
      const unitsOfSku=r.qty*part.units;
      const cost=(p.purchasePrice+p.acquisitionFreight)*unitsOfSku;
      const extra=(p.packaging+p.otherProductCosts+p.otherSellingCosts)*unitsOfSku;
      kitCmv+=cost;kitOther+=extra;
      const existing=rowsMap.get(part.sku) ?? {sku:part.sku,name:p.name,qty:0,revenue:0,payout:0,cost:0,contribution:0,mcPct:0,pending:false};
      // Para kits mistos, o rateio de receita é gerencial e proporcional às
      // unidades, NÃO altera o valor original da venda nem afirma preço exato.
      const share=physicalQty>0?unitsOfSku/physicalQty:0;
      existing.qty+=unitsOfSku;
      existing.revenue+=r.revenue*share;
      existing.payout+=r.payout*share;
      existing.cost+=cost+extra;
      existing.contribution+=r.payout*share-cost-extra;
      existing.pending ||= missing;
      existing.mcPct=existing.revenue ? existing.contribution/existing.revenue*100 : 0;
      rowsMap.set(part.sku,existing);
    }
    cmv+=kitCmv;otherVariable+=kitOther;
    if(!components.length){
      const key="kit-pendente:"+r.key;
      rowsMap.set(key,{
        sku:r.sku,name:r.name,qty:r.qty,revenue:r.revenue,payout:r.payout,
        cost:0,contribution:r.payout,mcPct:r.revenue?r.payout/r.revenue*100:0,pending:true,
      });
    }
  }
  const adsTotal=ads.filter(a=>a.month===month).reduce((sum,a)=>sum+a.amount,0);
  const fixed=totalFixed(costs); // previsão mensal corrente; valor oficial fica congelado no fechamento.
  // O repasse informado pelo Mercado Livre é a entrada efetiva: não descontar tarifas novamente.
  const contribution=payout-cmv-otherVariable-adsTotal;
  const contributionPct=revenue ? contribution/revenue*100 : 0;
  return {month,orders:new Set(valid.map(x=>x.saleId)).size,units,revenue,payout,saleFees,shippingFees,adjustments,
    cmv,otherVariable,ads:adsTotal,fixed,contribution,contributionPct,
    operating:contribution-fixed,breakeven:contributionPct>0 ? fixed/(contributionPct/100) : null,
    pending,provisional,discrepancies,cancelled:monthly.length-valid.length,
    rows:[...rowsMap.values()].sort((a,b)=>b.revenue-a.revenue)};
}
export function snapshotMonth(r: MonthSummary): MonthClose {
  return {month:r.month,closedAt:new Date().toISOString(),revenue:r.revenue,payout:r.payout,cmv:r.cmv,
    variableCosts:-(r.saleFees+r.shippingFees+r.adjustments)+r.otherVariable,
    ads:r.ads,fixed:r.fixed,contribution:r.contribution,operating:r.operating,orders:r.orders,units:r.units,pending:r.pending};
}


/** Consolidação de todos os meses importados: mesma regra da aba Resultado do período. */
export function summarizeAllPeriods(sales: SaleRecord[], products: Product[], ads: AdSpend[], costs: FixedCost[], kitRules: KitRule[] = [], closes: MonthClose[] = [], skuRules: SkuRule[] = []) {
  const months = [...new Set(sales.map(s => s.month).filter(Boolean))].sort();
  // Fechamentos são fotografias históricas: alterações de custo ou regras de
  // kits não devem reescrever os indicadores consolidados no dashboard.
  const periods = months.map(month => {
    const dynamic=summarizeMonth(month,sales,products,ads,costs,kitRules,skuRules);
    const frozen=closes.find(c=>c.month===month);
    if(!frozen)return dynamic;
    const contributionPct=frozen.revenue?frozen.contribution/frozen.revenue*100:0;
    return {...dynamic,...frozen,contributionPct,
      breakeven:contributionPct>0?frozen.fixed/(contributionPct/100):null};
  });
  const sum = (field: keyof MonthSummary) => periods.reduce((total, period) => {
    const value = period[field];
    return total + (typeof value === "number" ? value : 0);
  }, 0);
  const revenue = sum("revenue");
  const contribution = sum("contribution");
  const fixed = sum("fixed");
  const rowsMap = new Map<string, ProductSummary>();
  for (const period of periods) for (const row of period.rows) {
    const key = row.sku || row.name;
    const existing = rowsMap.get(key) ?? { ...row, qty: 0, revenue: 0, payout: 0, cost: 0, contribution: 0, mcPct: 0, pending: false };
    existing.qty += row.qty;
    existing.revenue += row.revenue;
    existing.payout += row.payout;
    existing.cost += row.cost;
    existing.contribution += row.contribution;
    existing.pending ||= row.pending;
    existing.mcPct = existing.revenue > 0 ? existing.contribution / existing.revenue * 100 : 0;
    rowsMap.set(key, existing);
  }
  const marginPct = revenue > 0 ? contribution / revenue * 100 : 0;
  const averageMonthlyFixed = periods.length > 0 ? fixed / periods.length : 0;
  const monthlyBreakeven = marginPct > 0 && sum("pending") === 0 ? averageMonthlyFixed / (marginPct / 100) : null;
  const operating = contribution - fixed;
  return {
    months, periods, count: periods.length, revenue, payout: sum("payout"),
    saleFees: sum("saleFees"), shippingFees: sum("shippingFees"), adjustments: sum("adjustments"),
    cmv: sum("cmv"), otherVariable: sum("otherVariable"), ads: sum("ads"),
    fixed, contribution, marginPct, operating, operatingPct: revenue > 0 ? operating / revenue * 100 : 0,
    units: sum("units"), orders: sum("orders"), pending: sum("pending"), provisional: sum("provisional"),
    discrepancies: sum("discrepancies"), cancelled: sum("cancelled"),
    averageMonthlyFixed, monthlyBreakeven,
    rows: [...rowsMap.values()].sort((a,b) => b.revenue - a.revenue),
  };
}
