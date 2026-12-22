import type { Product } from "./finance";
import type { SaleRecord } from "./market-report";

export interface KitPart { sku: string; units: number }
export interface KitRule { key: string; parts: KitPart[]; confirmedAt: string }
export type KitResolution = {
  kind: "single" | "kit" | "review";
  parts: KitPart[];
  source: "direct" | "confirmed" | "auto" | "pending";
  reason?: string;
};

const cleanSku = (sku: string) => sku.trim().toUpperCase();
const normalizeTitle = (name: string) =>
  name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
export const kitKey = (sale: SaleRecord): string =>
  [sale.listing.trim(), cleanSku(sale.sku), normalizeTitle(sale.name)].join("::");

export function isKit(sale: SaleRecord): boolean {
  return sale.isKit === true ||
    /\bkit\b|\bcombo\b|\bpack\b|\b(?:2x|3x|4x|5x|6x)\b/i.test(sale.name);
}
/** Quantidade EXPLÍCITA do título; nunca presumir quantidade sem evidência. */
export function explicitKitQuantity(title: string): number | null {
  const t = normalizeTitle(title);
  const values = [
    /\bkit\s*(?:com|de)?\s*(\d{1,2})\s*(?:unidades?|pecas?|produtos?|itens?|x\b)/,
    /\bkit\s*(\d{1,2})\s*x?\b/,
    /\b(\d{1,2})\s*x\b/,
    /\b(\d{1,2})\s*(?:unidades?|pecas?)\b/,
  ];
  for (const re of values) {
    const n = Number(t.match(re)?.[1] ?? 0);
    if (n >= 2 && n <= 30) return n;
  }
  return null;
}

/** O SKU original do relatório sempre prevalece. Matching por título só gera
 *  sugestão quando identifica UM único SKU previamente cadastrado.
 *  Nenhum novo produto é criado para kits.
 */
export function resolveKit(sale: SaleRecord, products: Product[], rules: KitRule[]): KitResolution {
  const catalog = products.filter(p => p.marketplace === "Mercado Livre" && p.sku.trim());
  const bySku = new Map(catalog.map(p => [cleanSku(p.sku), p]));
  if (!isKit(sale)) {
    const match = bySku.get(cleanSku(sale.sku));
    return match
      ? {kind:"single",source:"direct",parts:[{sku:match.sku,units:1}]}
      : {kind:"review",source:"pending",parts:[],reason:"SKU não cadastrado"};
  }
  const key=kitKey(sale);
  const saved=rules.find(rule=>rule.key===key);
  if (saved) {
    if (saved.parts.length && saved.parts.every(p=>p.units>0 && Number.isInteger(p.units) && bySku.has(cleanSku(p.sku)))) {
      return {kind:"kit",source:"confirmed",parts:saved.parts.map(p=>({sku:bySku.get(cleanSku(p.sku))!.sku,units:p.units}))};
    }
    return {kind:"review",source:"pending",parts:[],reason:"Mapeamento salvo contém SKU ausente; revise o kit"};
  }
  const qty=explicitKitQuantity(sale.name);
  const skuMatch=bySku.get(cleanSku(sale.sku));
  if (skuMatch && qty) {
    return {kind:"kit",source:"auto",parts:[{sku:skuMatch.sku,units:qty}]};
  }
  // Título deve conter o nome do produto, por completo e com ao menos duas palavras.
  // Nunca usar apenas palavras genéricas ("kit", "produto", etc.) como prova.
  const title=normalizeTitle(sale.name);
  const matches=catalog.filter(p=>{
    const n=normalizeTitle(p.name);
    return n.length>=12 && n.split(" ").length>=2 && title.includes(n) && !/\bkit\b/.test(n);
  });
  const unique=new Map(matches.map(p=>[cleanSku(p.sku),p]));
  if (qty && unique.size===1) {
    const p=[...unique.values()][0]!;
    return {kind:"kit",source:"auto",parts:[{sku:p.sku,units:qty}]};
  }
  return {kind:"review",source:"pending",parts:[],
    reason:qty ? "Não foi possível identificar um SKU único pelo título" : "Quantidade/composição do kit não está clara; confirme as peças"};
}
export const soldUnits = (sale: SaleRecord, part: KitPart) => sale.qty * part.units;
export function kitIssues(sales:SaleRecord[], products:Product[], rules:KitRule[]) {
  return sales.filter(s=>isKit(s) && resolveKit(s,products,rules).kind==="review");
}
