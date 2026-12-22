import { describe, expect, it } from "vitest";
import { emptyProduct } from "./store";
import { resolveKit, isKit, kitKey } from "./kits";
import { summarizeMonth } from "./report-finance";
import { buildGrowthProjection, newGrowthPlan } from "./growth";
import type { SaleRecord } from "./market-report";

const sample = (overrides: Partial<SaleRecord> = {}): SaleRecord => ({
 key:"v1",saleId:"v1",date:"2026-10-10",month:"2026-10",sku:"KIT-NOVA",
 listing:"MLB123",name:"Kit 3x Suplemento Fini",qty:2,revenue:100,saleFee:-10,
 shippingFee:-15,adjustments:0,payout:75,status:"Entregue",cancelled:false,
 provisional:false,discrepancy:0,isKit:true,...overrides,
});
const product = {...emptyProduct(),sku:"FINI01",name:"Suplemento Fini",purchasePrice:8,
 acquisitionFreight:2,costConfirmed:true,salePrice:22};
describe("Kits e planejamento",()=>{
 it("desmembra kit no SKU já existente sem triplicar receita ou repasse",()=>{
   const s=sample();
   const mapping=[{key:kitKey(s),parts:[{sku:"FINI01",units:3}],confirmedAt:"2026-10-11"}];
   const r=summarizeMonth("2026-10",[s],[product],[],[],mapping);
   expect(r.orders).toBe(1);
   expect(r.revenue).toBe(100);
   expect(r.payout).toBe(75);
   expect(r.units).toBe(6);
   expect(r.cmv).toBe(60);
   expect(r.contribution).toBe(15);
   expect(r.rows[0]?.sku).toBe("FINI01");
   expect(r.rows[0]?.qty).toBe(6);
 });
 it("mapeia título para SKU único já cadastrado quando quantidade é explícita",()=>{
   expect(resolveKit(sample(),[product],[]).parts).toEqual([{sku:"FINI01",units:3}]);
 });
 it("se o título for ambíguo, não inventa SKU nem custo",()=>{
   const s=sample({name:"Kit sortido",sku:"DESCONHECIDO"});
   expect(isKit(s)).toBe(true);
   const r=resolveKit(s,[product],[]);
   expect(r.kind).toBe("review");
   const finance=summarizeMonth("2026-10",[s],[product],[],[]);
   expect(finance.pending).toBeGreaterThan(0);
   expect(finance.cmv).toBe(0);
 });
 it("projeção do próximo ano usa últimos meses do ano anterior como referência",()=>{
   const s=sample();
   const rule={key:kitKey(s),parts:[{sku:"FINI01",units:3}],confirmedAt:"2026-10-11"};
   const p=newGrowthPlan(2027);
   p.revenueGoal=1200;
   const future=buildGrowthProjection(p,[s],[product],[],[],[],[rule],"2026-12");
   expect(future.realizedRevenue).toBe(0);
   expect(future.averageRevenue).toBe(100);
   expect(future.targetMonthlyRemaining).toBe(100);
   expect(future.stock[0]?.sku).toBe("FINI01");
 });
 it("ano futuro usa meses recentes anteriores sem inventar faturamento realizado",()=>{
   const s=sample();
   const mapping={key:kitKey(s),parts:[{sku:"FINI01",units:3}],confirmedAt:"2026-11-01"};
   const plan=newGrowthPlan(2027);
   plan.revenueGoal=1200;
   const p=buildGrowthProjection(plan,[s],[product],[],[],[],[mapping],"2026-12");
   expect(p.realizedRevenue).toBe(0);
   expect(p.averageRevenue).toBe(100);
   expect(p.monthsRemaining).toBe(12);
   expect(p.targetMonthlyRemaining).toBe(100);
   expect(p.stock[0]?.sku).toBe("FINI01");
 });
 it("meta anual e estoque não alteram as vendas originais",()=>{
   const s=sample();
   const rule={key:kitKey(s),parts:[{sku:"FINI01",units:3}],confirmedAt:"2026-10-11"};
   const p=newGrowthPlan(2026);
   p.revenueGoal=1200;
   p.currentStock={FINI01:1};
   const r=buildGrowthProjection(p,[s],[product],[],[],[],[rule],"2026-10");
   expect(r.realizedRevenue).toBe(100);
   expect(r.remainingGoal).toBe(1100);
   expect(r.monthsRemaining).toBe(2);
   expect(r.targetMonthlyRemaining).toBe(550);
   expect(r.stock[0]?.sku).toBe("FINI01");
   expect(r.stock[0]?.purchaseUnits).toBeGreaterThan(0);
   expect(s.revenue).toBe(100);
 });
});
