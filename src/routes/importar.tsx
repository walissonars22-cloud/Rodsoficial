import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { AppShell, Kpi, Panel, Alert } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { useFinance } from "@/lib/store";
import { csvMatrix, parseSalesTable, type SaleRecord } from "@/lib/market-report";
import { fmtBRL } from "@/lib/finance";
import { isKit, resolveKit } from "@/lib/kits";
import { resolveSingleSku, skuKey } from "@/lib/product-match";

export const Route = createFileRoute("/importar")({component: Importar});
function Importar() {
  const {sales,importSales,products,kitRules,skuRules}=useFinance();
  const [parsed,setParsed]=useState<SaleRecord[]>([]);
  const [warnings,setWarnings]=useState<string[]>([]);
  const [error,setError]=useState("");
  const [filename,setFilename]=useState("");
  const [busy,setBusy]=useState(false);
  async function load(file:File){
    if(!file.size){setError("O arquivo está vazio.");return;}
    setBusy(true);setError("");setParsed([]);setFilename(file.name);
    try {
      let matrix:unknown[][];
      if (/\.csv$/i.test(file.name)) matrix=csvMatrix(await file.text());
      else if (/\.xlsx$/i.test(file.name)) {
        const {readExcelWorkbook}=await import("@/lib/xlsx-reader");
        const sheets=await readExcelWorkbook(file);
        let selected:unknown[][]|null=null;
        const problems:string[]=[];
        for(const sheet of sheets){
          try {
            const found=parseSalesTable(sheet.rows);
            if(found.records.length){selected=sheet.rows;break;}
            problems.push(sheet.name+": sem linhas válidas");
          }catch(e){problems.push(sheet.name+": "+(e instanceof Error?e.message:String(e)));}
        }
        if(!selected)throw new Error("Nenhuma aba contém um relatório de vendas reconhecido. "+problems.join("; "));
        matrix=selected;
      } else throw new Error("Formato não suportado. Use .csv ou .xlsx.");
      const result=parseSalesTable(matrix);
      if(!result.records.length) throw new Error("Nenhuma venda válida encontrada no arquivo.");
      setParsed(result.records);
      setWarnings(result.warnings);
    } catch(e){
      const code=(e as {code?:string})?.code;
      if(code==="XLS_FILE_NOT_SUPPORTED")setError("Este arquivo é um Excel antigo (.xls). Salve como .xlsx no Excel e importe novamente.");
      else if(code==="INVALID_ZIP"||code==="FILE_NOT_SUPPORTED")setError("O arquivo .xlsx está inválido ou não é um Excel verdadeiro. Exporte novamente do Mercado Livre.");
      else setError(e instanceof Error?e.message:"Não foi possível ler o arquivo.");
    }
    finally{setBusy(false);}
  }
  const existing=new Set(sales.map(x=>x.key));
  const newCount=parsed.filter(x=>!existing.has(x.key)).length;
  const skuNew=new Set(parsed.filter(x=>!isKit(x)&&x.sku&&resolveSingleSku(x,products,skuRules).status==="review"&&x.qty===1).map(x=>skuKey(x.sku)));
  const singlePending=parsed.filter(x=>!isKit(x)&&resolveSingleSku(x,products,skuRules).status!=="matched").length;
  const kitCount=parsed.filter(isKit).length;
  const kitsPending=parsed.filter(x=>isKit(x)&&resolveKit(x,products,kitRules).kind==="review").length;
  return <AppShell title="Importar vendas" subtitle="Importe o relatório detalhado de vendas do Mercado Livre; não armazenamos dados do comprador">
    <Alert tone="info">Versão inicial: os registros ainda são salvos apenas neste navegador. Não há backup em nuvem nem sincronização entre dispositivos; evite limpar os dados do navegador.</Alert>
    <Panel title="1. Selecionar relatório" hint="Aceita CSV e Excel XLSX. O relatório deve conter as colunas N.º de venda, SKU, unidades, receita e tarifas.">
      <input type="file" accept=".csv,.xlsx" disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(file)void load(file);e.target.value="";}} className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-2 file:text-primary-foreground"/>
      {busy&&<p className="mt-3 text-sm">Lendo arquivo...</p>}
      {error&&<div className="mt-3"><Alert>{error}</Alert></div>}
      {filename&&<p className="mt-2 text-xs text-muted-foreground">Arquivo selecionado: {filename}</p>}
    </Panel>
    {parsed.length>0&&<>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Kpi label="Linhas identificadas" value={String(parsed.length)}/>
        <Kpi label="Vendas novas" value={String(newCount)}/>
        <Kpi label="Novos SKUs individuais" value={String(skuNew.size)}/>
        <Kpi label="Kits identificados" value={String(kitCount)}/>
        <Kpi label="Kits para conferir" value={String(kitsPending)}/>
        <Kpi label="SKUs para conferir" value={String(singlePending)}/>
      </div>
      <Panel title="2. Conferir prévia" hint="Os valores financeiros das linhas são preservados. Kits são vinculados a SKUs já cadastrados e jamais cadastrados automaticamente como novos produtos.">
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="p-2">Venda</th><th className="p-2">SKU</th><th className="p-2">Tipo</th><th className="p-2">Data</th><th className="p-2">Receita dos produtos</th><th className="p-2">Tarifa de venda Mercado Livre</th><th className="p-2">Tarifa de envio</th><th className="p-2">Repasse do Mercado Livre</th></tr></thead>
          <tbody>{parsed.slice(0,30).map((s,i)=><tr key={s.key+i} className="border-b"><td className="p-2">{s.saleId}</td><td className="p-2">{s.sku||"Sem SKU"}</td><td className="p-2">{isKit(s)?resolveKit(s,products,kitRules).kind==="review"?"Kit — conferir":"Kit — componentes identificados":"Produto"}</td><td className="p-2">{s.date}</td><td className="p-2">{fmtBRL(s.revenue)}</td><td className="p-2">{fmtBRL(s.saleFee)}</td><td className="p-2">{fmtBRL(s.shippingFee)}</td><td className="p-2">{fmtBRL(s.payout)}</td></tr>)}</tbody></table>
        </div>
        {parsed.length>30&&<p className="mt-2 text-xs text-muted-foreground">Exibindo apenas as primeiras 30 linhas.</p>}
        {singlePending>0&&<Alert tone="info">{singlePending} linha(s) de produto individual precisam de conciliação pelo nome/SKU. Confira na aba Inteligência de compras após importar. Quantidades maiores que uma não serão interpretadas automaticamente como kit.</Alert>}
        {kitCount>0&&<Alert tone="info">{kitCount} venda(s) de kit identificada(s). Confira {kitsPending} tipo(s)/linha(s) pendente(s) na aba Conferência de kits após importar. O sistema manterá o repasse original e não criará produto novo para o kit.</Alert>}
        {warnings.map((w,i)=><div className="mt-2" key={i}><Alert>{w}</Alert></div>)}
        {parsed.some(x=>x.cancelled)&&<Alert>As linhas canceladas/devolvidas serão excluídas da análise operacional preliminar até conferência dos estornos.</Alert>}
        <div className="mt-4 flex gap-3"><Button onClick={()=>{importSales(parsed);setParsed([]);}} disabled={!parsed.length}>3. Confirmar importação</Button><Button variant="outline" onClick={()=>setParsed([])}>Cancelar</Button></div>
      </Panel>
    </>}
    <Panel title="Relatórios já importados" hint="A importação de um mesmo item atualiza seus dados em vez de duplicá-lo.">
      <p className="text-sm">{sales.length} linhas armazenadas em {new Set(sales.map(x=>x.month)).size} meses.</p>
      <p className="mt-2 text-sm">Após importar, confira os custos dos produtos em <Link to="/produtos" className="font-semibold underline">Produtos e preços</Link> e registre os investimentos em <Link to="/ads" className="font-semibold underline">Mercado Ads</Link>. Confirme também os kits em <Link to="/kits" className="font-semibold underline">Conferência de kits</Link> e os produtos individuais em <Link to="/compras" className="font-semibold underline">Inteligência de compras</Link>.</p>
    </Panel>
  </AppShell>;
}