import {Section} from './ui.tsx';
import {useResource} from './operation-ui.tsx';
type Report={format:number,at:string,database:{schema:number,integrity:boolean,journal:string,synchronous:number},operations:Record<string,number>};
const labels:Record<string,string>={saleTotalsMismatch:'Vendas com totais divergentes',cashMismatch:'Divergências de pagamentos e caixa',saleStockMismatch:'Divergências de venda e estoque',stockBalanceMismatch:'Saldos de estoque divergentes',receivableLinkMismatch:'Vínculos financeiros de fiado divergentes',excessiveSettlements:'Contas com baixas acima do valor',excessiveReturns:'Devoluções acima da venda',openShifts:'Caixas abertos',pixUnresolved:'Pix não conciliados',pointUnresolved:'Point não conciliados',printPending:'Impressões pendentes',printUncertain:'Impressões incertas',pairedDevices:'Dispositivos pareados',printers:'Impressoras cadastradas'};
export function Diagnostics(){
 const a=useResource<Report>('/api/diagnostico'),v=a.value;
 function download(){if(!v)return;const url=URL.createObjectURL(new Blob([JSON.stringify(v,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='marketpdv-diagnostico.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <><Section title="Diagnóstico local" actions={<><button className="btn" onClick={()=>void a.reload().catch(()=>{})}>Verificar novamente</button><button className="btn" disabled={!v} onClick={download}>Exportar relatório técnico</button></>}>
 <p>Verificação somente de leitura. O relatório contém contagens e configuração técnica agregada, sem credenciais ou dados de clientes.</p>
 {a.error&&<p role="alert">{a.error}</p>}{!v&&!a.error&&<p role="status">Verificando banco e operações…</p>}
 {v&&<><p><b>SQLite: {v.database.integrity?'integridade OK':'falha de integridade — preserve o banco e procure suporte'}</b></p><p>Schema {v.database.schema} · Journal {v.database.journal} · Sincronização {v.database.synchronous}</p><p>Verificado em {new Date(v.at).toLocaleString('pt-BR')}</p><dl className="totais">{Object.entries(v.operations).map(([key,value])=><div key={key}><dt>{labels[key]??key}</dt><dd>{value}</dd></div>)}</dl><p className="muted">Pareamento e cadastro não comprovam conectividade nem funcionamento físico do equipamento.</p></>}
 </Section></>;
}
