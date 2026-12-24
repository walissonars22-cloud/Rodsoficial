import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { FixedCost, MarginThresholds, Product } from "./finance";
import type { SaleRecord, AdSpend, MonthClose } from "./market-report";
import { financeKeyForAccount, useAuth } from "./local-auth";
import { isKit, resolveKit } from "./kits";
import { resolveSingleSku, skuKey } from "./product-match";
import type { SkuRule } from "./product-match";
import { defaultPurchaseConfig } from "./purchasing";
import type { PurchaseConfig } from "./purchasing";
import type { KitRule } from "./kits";
import type { GrowthPlan } from "./growth";

export const uid = () => Math.random().toString(36).slice(2, 10);

export const emptyProduct = (): Product => ({
  id: uid(), name: "", sku: "", category: "", marketplace: "Mercado Livre", active: true,
  purchasePrice: 0, acquisitionFreight: 0, packaging: 0, otherProductCosts: 0, salePrice: 0,
  commissionPct: 0, fixedFee: 0, subsidizedFreight: 0, taxPct: 0, adsMode: "pct", adsValue: 0,
  otherSellingCosts: 0, monthlyQty: 0,
});

export const emptyCost = (): FixedCost => ({
  id: uid(), name: "", category: "Outras despesas administrativas", amount: 0, frequency: "mensal",
  startDate: new Date().toISOString().slice(0, 10), active: true, notes: "",
});

interface State {
  products: Product[];
  costs: FixedCost[];
  thresholds: MarginThresholds;
  profitGoal: number;
  sales: SaleRecord[];
  adSpends: AdSpend[];
  monthCloses: MonthClose[];
  kitRules: KitRule[];
  growthPlans: GrowthPlan[];
  purchaseConfig: PurchaseConfig;
  skuRules: SkuRule[];
}

interface Ctx extends State {
  ready: boolean;
  storageError: string | null;
  importSales: (incoming: SaleRecord[]) => void;
  setAdSpends: (f: (rows: AdSpend[]) => AdSpend[]) => void;
  closeMonth: (snapshot: MonthClose) => void;
  reopenMonth: (month: string) => void;
  setProducts: (f: (p: Product[]) => Product[]) => void;
  setCosts: (f: (c: FixedCost[]) => FixedCost[]) => void;
  setThresholds: (t: MarginThresholds) => void;
  setProfitGoal: (v: number) => void;
  clearDemo: () => void;
  loadDemo: () => void;
  setKitRules: (f: (rows: KitRule[]) => KitRule[]) => void;
  setGrowthPlan: (plan: GrowthPlan) => void;
  setPurchaseConfig: (value: PurchaseConfig) => void;
  setSkuRules: (f: (rules: SkuRule[]) => SkuRule[]) => void;
}

const initial = (): State => ({ products: [], costs: [], thresholds: { low: 15 }, profitGoal: 0, sales: [], adSpends: [], monthCloses: [], kitRules: [], growthPlans: [], purchaseConfig: defaultPurchaseConfig(), skuRules: [] });
const FinanceCtx = createContext<Ctx | null>(null);

export function FinanceProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const accountId = user?.id ?? null;
  const [state, setState] = useState<State>(initial);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const key = accountId ? financeKeyForAccount(accountId) : null;

  useEffect(() => {
    setReady(false);
    setStorageError(null);
    if (!key) {
      setState(initial());
      return;
    }
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const incoming = JSON.parse(raw) as Partial<State>;
        const zero = initial();
        setState({
          products: Array.isArray(incoming.products) ? incoming.products : [],
          costs: Array.isArray(incoming.costs) ? incoming.costs : [],
          thresholds: incoming.thresholds ?? zero.thresholds,
          profitGoal: Number.isFinite(incoming.profitGoal) ? incoming.profitGoal! : 0,
          sales: Array.isArray(incoming.sales) ? incoming.sales : [],
          adSpends: Array.isArray(incoming.adSpends) ? incoming.adSpends : [],
          monthCloses: Array.isArray(incoming.monthCloses) ? incoming.monthCloses : [],
          kitRules: Array.isArray(incoming.kitRules) ? incoming.kitRules : [],
          growthPlans: Array.isArray(incoming.growthPlans) ? incoming.growthPlans : [],
          purchaseConfig: incoming.purchaseConfig ? {...defaultPurchaseConfig(), ...incoming.purchaseConfig,stockBySku:incoming.purchaseConfig.stockBySku??{}} : defaultPurchaseConfig(),
          skuRules: Array.isArray(incoming.skuRules) ? incoming.skuRules : [],
        });
      } else setState(initial());
      setReady(true);
    } catch {
      setStorageError("Não foi possível carregar os dados desta conta. Verifique o armazenamento do navegador.");
      setReady(false);
    }
  }, [key]);

  useEffect(() => {
    if (!key || !ready) return;
    try {
      localStorage.setItem(key, JSON.stringify(state));
      setStorageError(null);
    } catch {
      setStorageError("Não foi possível salvar. O armazenamento deste navegador pode estar cheio ou bloqueado.");
    }
  }, [key, ready, state]);

  const value: Ctx = {
    ...state,
    ready,
    storageError,
    importSales: (incoming) => setState(s => {
      const byKey = new Map(s.sales.map(r => [r.key, r]));
      for (const item of incoming) byKey.set(item.key, item);
      // Produto normal novo é cadastrado pelo SKU. Kit não gera produto novo;
      // seus itens serão desmembrados exclusivamente para SKUs já existentes.
      const products = s.products.map(p=>({...p}));
      const allSales = [...byKey.values()];
      const latestMonth = allSales.reduce((best, r) => r.month > best ? r.month : best, "");
      for (const item of incoming) {
        if (!item.sku || isKit(item) || products.some(p=>skuKey(p.sku)===skuKey(item.sku) && p.marketplace==="Mercado Livre")) continue;
        // Nome e SKU de vendas com múltiplas unidades precisam ser conciliados
        // antes de criar novo produto. Uma sugestão também não vira cadastro.
        const match=resolveSingleSku(item,products,s.skuRules);
        if (match.status==="suggested" || (item.qty>1 && match.status==="review")) continue;
        products.push({...emptyProduct(),sku:item.sku,name:item.name||item.sku});
      }
      const active = allSales.filter(r=>r.month===latestMonth && !r.cancelled);
      const quantities = new Map<string, number>();
      const prices = new Map<string, number>();
      for (const row of active) {
        const resolution=isKit(row)?resolveKit(row,products,s.kitRules):(()=>{
          const m=resolveSingleSku(row,products,s.skuRules);
          return m.sku && m.status==="matched"?{kind:"single" as const,parts:[{sku:m.sku,units:1}]}:{kind:"review" as const,parts:[]};
        })();
        if (resolution.kind==="review") continue;
        for (const part of resolution.parts) {
          const sku=part.sku.trim().toUpperCase();
          // Preço histórico de kit não é o preço do item individual.
          quantities.set(sku,(quantities.get(sku)??0)+row.qty*part.units);
          if(resolution.kind==="single") prices.set(sku,(prices.get(sku)??0)+row.revenue);
        }
      }
      for (const product of products) {
        if (product.marketplace!=="Mercado Livre") continue;
        const sku=product.sku.trim().toUpperCase();
        product.monthlyQty=quantities.get(sku)??0;
        const gross=prices.get(sku);
        if(gross!==undefined && (quantities.get(sku)??0)>0)product.salePrice=gross/(quantities.get(sku)??1);
      }
      return { ...s, sales: allSales, products };
    }),
    setAdSpends: f => setState(s => ({ ...s, adSpends: f(s.adSpends) })),
    closeMonth: snapshot => setState(s => ({ ...s, monthCloses: [...s.monthCloses.filter(x => x.month !== snapshot.month), snapshot] })),
    reopenMonth: month => setState(s => ({ ...s, monthCloses: s.monthCloses.filter(x => x.month !== month) })),
    setProducts: (f) => setState((s) => ({ ...s, products: f(s.products) })),
    setCosts: (f) => setState((s) => ({ ...s, costs: f(s.costs) })),
    setThresholds: (thresholds) => setState((s) => ({ ...s, thresholds })),
    setProfitGoal: (profitGoal) => setState((s) => ({ ...s, profitGoal })),
    clearDemo: () => setState((s) => ({ ...s, products: s.products.filter((p) => !p.demo), costs: s.costs.filter((c) => !c.demo) })),
    loadDemo: () => {},
    setKitRules: f => setState(s => ({...s,kitRules:f(s.kitRules)})),
    setGrowthPlan: plan => setState(s => ({...s,growthPlans:[...s.growthPlans.filter(p=>p.year!==plan.year),plan]})),
    setPurchaseConfig: purchaseConfig => setState(s => ({...s,purchaseConfig})),
    setSkuRules: f => setState(s => ({...s,skuRules:f(s.skuRules)})),
  };
  return <FinanceCtx.Provider value={value}>{children}</FinanceCtx.Provider>;
}

export function useFinance() {
  const c = useContext(FinanceCtx);
  if (!c) throw new Error("useFinance fora do FinanceProvider");
  return c;
}
