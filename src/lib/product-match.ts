import type { Product } from "./finance";
import type { SaleRecord } from "./market-report";

export type MatchStatus = "matched" | "suggested" | "review";
export interface ProductMatch {
  status: MatchStatus;
  sku: string | null;
  reason: string;
}
export interface SkuRule { key: string; sku: string; confirmedAt: string }
export const skuKey = (sku: string) => sku.trim().toUpperCase();
export const textKey = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
export const saleMatchKey = (sale: SaleRecord) =>
  [sale.listing.trim(),skuKey(sale.sku),textKey(sale.name)].join("::");

const stop = new Set(["de","da","do","dos","das","para","com","sem","e","em","a","o","um","uma","kit","un","und","unidade","unidades","novo","original","produto","peca","modelo"]);
const tokens=(name:string)=>new Set(textKey(name).split(" ").filter(x=>x.length>=3&&!stop.has(x)));

/** Conservador: exato ou token match único, sem criar vínculos a partir de
 * palavras muito genéricas. É revisão, não substituição silenciosa do SKU. */
function byTitle(title:string, catalog:Product[]):Product|null {
  const normalized=textKey(title);
  const exact=catalog.filter(p=>textKey(p.name)===normalized);
  if(exact.length===1)return exact[0]!;
  // Títulos de anúncio frequentemente incluem compatibilidades, anos e medidas
  // depois do nome-base do produto. Aceitar somente substring única e específica.
  const substring=catalog.filter(p=>{
    const name=textKey(p.name);
    return name.length>=14 && name.split(" ").length>=3 && normalized.includes(name);
  });
  if(substring.length===1)return substring[0]!;
  const words=tokens(title);
  if(words.size<2)return null;
  const possible=catalog.map(p=>{
    const other=tokens(p.name);
    const overlap=[...words].filter(w=>other.has(w)).length;
    const ratio=overlap/Math.max(words.size,other.size);
    return {p,ratio,overlap};
  }).filter(x=>x.overlap>=2 && x.ratio>=0.85).sort((a,b)=>b.ratio-a.ratio);
  if(possible.length===1 || (possible[0] && possible[1] && possible[0].ratio>possible[1].ratio+0.15))return possible[0]!.p;
  return null;
}
export function resolveSingleSku(sale:SaleRecord, products:Product[],rules:SkuRule[]=[]):ProductMatch {
  const catalog=products.filter(p=>p.marketplace==="Mercado Livre"&&p.sku.trim());
  const confirmed=rules.find(r=>r.key===saleMatchKey(sale));
  if(confirmed){
    const p=catalog.find(p=>skuKey(p.sku)===skuKey(confirmed.sku));
    return p?{status:"matched",sku:p.sku,reason:"SKU confirmado manualmente"}:{status:"review",sku:null,reason:"SKU confirmado foi removido do catálogo"};
  }
  const byCode=catalog.find(p=>skuKey(p.sku)===skuKey(sale.sku));
  const title=byTitle(sale.name,catalog);
  if(byCode){
    // Quando há várias unidades de produto individual, validar o código por
    // título para impedir custo atribuído ao SKU errado.
    if(sale.qty>1 && title && skuKey(title.sku)!==skuKey(byCode.sku))
      return {status:"review",sku:null,reason:"SKU do relatório diverge do título; confira o item"};
    return {status:"matched",sku:byCode.sku,reason:"SKU do relatório"};
  }
  if(title)return {status:"suggested",sku:title.sku,reason:"SKU existente identificado por título; confira a correspondência"};
  return {status:"review",sku:null,reason:"Não foi possível encontrar SKU único pelo título"};
}
