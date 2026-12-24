import { describe, expect, it } from "vitest";
import { emptyProduct } from "./store";
import type { SaleRecord } from "./market-report";
import { resolveSingleSku, saleMatchKey } from "./product-match";
import { analyzePurchases, defaultPurchaseConfig } from "./purchasing";
import { summarizeMonth } from "./report-finance";
import { kitKey } from "./kits";

const prod=(sku:string,name:string,cost=10)=>({
  ...emptyProduct(),sku,name,purchasePrice:cost,acquisitionFreight:0,
  packaging:0,otherProductCosts:0,otherSellingCosts:0,costConfirmed:true,
});
const sale=(sku:string,name:string,revenue:number,qty=1,overrides:Partial<SaleRecord>={}):SaleRecord=>({
 key:sku+"-"+name,saleId:sku+"-"+name,listing:"MLB"+sku,date:"2026-11-10",month:"2026-11",
 sku,name,qty,revenue,payout:revenue*0.85,saleFee:-revenue*0.15,
 shippingFee:0,adjustments:0,cancelled:false,provisional:false,
 status:"Entregue",discrepancy:0,...overrides,
});
describe("Pareto, compras e SKU por título",()=>{
 it("calcula 20% de produtos e curva A sobre todo faturamento",()=>{
   const products=[prod("A","Produto Alfa"),prod("B","Produto Beta"),prod("C","Produto Gama"),prod("D","Produto Delta"),prod("E","Produto Epsilon")];
   const sales=[sale("A","Produto Alfa",800),sale("B","Produto Beta",50),sale("C","Produto Gama",50),sale("D","Produto Delta",50),sale("E","Produto Epsilon",50)];
   const result=analyzePurchases(sales,products,[],[],defaultPurchaseConfig());
   expect(result.totalRevenue).toBe(1000);
   expect(result.topTwentyCount).toBe(1);
   expect(result.topTwentyPct).toBeCloseTo(80);
   expect(result.paretoCount).toBe(1);
   expect(result.rows[0]?.abc).toBe("A");
   expect(result.top20ProductsPct).toBe(100);
 });
 it("não confunde três unidades vendidas com kit e encontra SKU pelo nome",()=>{
   const p=prod("AP1222","Difusor Painel Saida Ar Corsa",8);
   const s=sale("CODIGO-OUTRO","Difusor Painel Saida Ar Corsa 2002 a 2012",60,3);
   expect(resolveSingleSku(s,[p],[])).toMatchObject({sku:"AP1222",status:"suggested"});
   const analysis=analyzePurchases([s],[p],[],[],defaultPurchaseConfig());
   expect(analysis.rows[0]?.units).toBe(3);
   expect(analysis.rows[0]?.priority).toBe("Revisar");
   const rule={key:saleMatchKey(s),sku:"AP1222",confirmedAt:"2026-12-23"};
   const summary=summarizeMonth("2026-11",[s],[p],[],[],[],[rule]);
   expect(summary.units).toBe(3);
   expect(summary.cmv).toBe(24);
   expect(summary.revenue).toBe(60);
   expect(summary.pending).toBe(0);
 });
 it("não faz associação silenciosa para produtos com títulos ambíguos",()=>{
   const p1=prod("A","Difusor Painel Saida Ar Corsa");
   const p2=prod("B","Difusor Painel Saida Ar Corsa");
   const s=sale("?", "Difusor Painel Saida Ar Corsa",50,2);
   expect(resolveSingleSku(s,[p1,p2],[]).status).toBe("review");
   const result=analyzePurchases([s],[p1,p2],[],[],defaultPurchaseConfig());
   expect(result.unresolvedRevenue).toBe(50);
   expect(result.rows).toHaveLength(0);
 });
 it("não duplica faturamento/repasse ao desmembrar kit de várias unidades",()=>{
   const p=prod("FINI01","Suplemento Fini",10);
   const s=sale("KIT1","Kit 3 Suplemento Fini",150,2,{isKit:true,payout:120});
   const mapping={key:kitKey(s),parts:[{sku:"FINI01",units:3}],confirmedAt:"2026-12-23"};
   const result=analyzePurchases([s],[p],[mapping],[],defaultPurchaseConfig());
   expect(result.totalRevenue).toBe(150);
   expect(result.allocatedRevenue).toBe(150);
   expect(result.rows[0]?.units).toBe(6);
   expect(result.rows[0]?.paid).toBe(120);
 });
 it("limita compras ao orçamento e evita recomendação sem estoque informado",()=>{
   const p=prod("SKU1","Produto De Teste",10);
   const s=sale("SKU1","Produto De Teste",90,3,{payout:75});
   const cfg=defaultPurchaseConfig();
   cfg.periodMonths=1;cfg.coverageDays=30;cfg.supplierLeadDays=0;cfg.safetyPct=0;cfg.budget=20;
   const missing=analyzePurchases([s],[p],[],[],cfg);
   expect(missing.rows[0]?.priority).toBe("Revisar");
   cfg.stockBySku["SKU1"]=0;
   const analyzed=analyzePurchases([s],[p],[],[],cfg);
   expect(analyzed.rows[0]?.targetStock).toBe(3);
   expect(analyzed.rows[0]?.buyUnits).toBe(3);
   expect(analyzed.rows[0]?.budgetUnits).toBe(2);
   expect(analyzed.plannedSpend).toBe(20);
   expect(analyzed.totalPurchaseCapital).toBe(30);
 });
 it("considera meses sem vendas para não inflar demanda média",()=>{
   const p=prod("GIRO1","Produto Com Intervalo",5);
   const cfg=defaultPurchaseConfig();
   cfg.periodMonths=3;cfg.coverageDays=30;cfg.supplierLeadDays=0;cfg.safetyPct=0;
   cfg.stockBySku["GIRO1"]=0;
   const result=analyzePurchases([sale("GIRO1","Produto Com Intervalo",90,9)],[p],[],[],cfg,"2026-12");
   expect(result.monthsUsed).toEqual(["2026-10","2026-11","2026-12"]);
   expect(result.rows[0]?.monthlyDemand).toBe(3);
   expect(result.rows[0]?.targetStock).toBe(3);
 });
 it("mantém compras condicionadas a custos confirmados",()=>{
   const p={...prod("TESTE","Produto Sem Custo"),costConfirmed:false};
   const cfg=defaultPurchaseConfig();cfg.stockBySku["TESTE"]=0;
   const analyzed=analyzePurchases([sale("TESTE","Produto Sem Custo",100)],[p],[],[],cfg);
   expect(analyzed.rows[0]?.investment).toBeNull();
   expect(analyzed.rows[0]?.priority).toBe("Revisar");
 });
});
