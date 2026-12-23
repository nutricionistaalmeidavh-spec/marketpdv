// Leituras do financeiro, relatórios e licença (P2). Escritas são comandos (server/commands/financeiro.ts).
import { coveredCosts } from '../modules/servicos/lucro.ts';
import { registerRoute } from '../routes.ts';
import { AppError, check } from '../errors.ts';
import { loadFinance,loadFinanceAccounts } from '../modules/financeiro/repo.ts';
import { loadSales } from '../modules/relatorios/vendas.ts';
import { toPdf, toXlsx } from '../modules/relatorios/exportar.ts';
import { getLicense } from '../modules/licenca/instancia.ts';
import { LicenseError } from '../modules/licenca/licenca.ts';
import { getSetting } from '../db.ts';
import { isCivil } from '../../src/features/financeiro/datas.ts';
import { buildDre } from '../../src/features/financeiro/dre.ts';
import { salesReport, type Period } from '../../src/features/relatorios/analise.ts';
import { buildDatasets, parseSections } from '../../src/features/relatorios/datasets.ts';

const DAY = 86_400_000;

function periodOf(url: URL): Period {
  const from = url.searchParams.get('de') ?? '';
  const to = url.searchParams.get('ate') ?? '';
  check(isCivil(from) && isCivil(to) && from <= to, 'Período inválido');
  check(Date.parse(to) - Date.parse(from) <= 366 * DAY * 3, 'Período máximo de 3 anos');
  return { from, to };
}

/** Janela em ms com folga de um dia para o fuso; o recorte exato pelo dia da loja é feito no relatório. */
const windowOf = (p: Period): [number, number] => [Date.parse(p.from) - DAY, Date.parse(p.to) + 2 * DAY];

registerRoute({ method: 'GET', path: '/api/financeiro', permission: 'finance', handler: ({ db }) => loadFinance(db) });

registerRoute({
  method: 'GET',
  path: '/api/relatorios/vendas',
  permission: 'reports',
  handler: ({ db, url }) => {
    const p = periodOf(url);
    return salesReport(loadSales(db, ...windowOf(p)), p);
  },
});

registerRoute({
  method: 'GET',
  path: '/api/relatorios/dre',
  permission: 'reports',
  handler: ({ db, url }) => {
    const p = periodOf(url);
    return buildDre({ sales: loadSales(db, ...windowOf(p)), accounts: loadFinanceAccounts(db), covered: coveredCosts(db, ...windowOf(p)), period: p });
  },
});

registerRoute({
  method: 'GET',
  path: '/api/relatorios/exportar',
  permission: 'reports',
  handler: async ({ db, url, res, user }) => {
    const p = periodOf(url);
    const format = url.searchParams.get('formato');
    check(format === 'pdf' || format === 'xlsx', 'Formato inválido');
    let sections;
    try {
      sections = parseSections(url.searchParams.get('secoes'));
    } catch (e) {
      throw new AppError(400, (e as Error).message);
    }
    const sales = loadSales(db, ...windowOf(p));
    const ds = buildDatasets(salesReport(sales, p), buildDre({ sales, accounts: loadFinanceAccounts(db), covered: coveredCosts(db, ...windowOf(p)), period: p }), sections);
    const meta = { store: getSetting(db, 'store.name', 'MarketPDV'), title: 'Relatório gerencial', generatedAt: new Date(), generatedBy: user?.name ?? '' };
    const body = format === 'pdf' ? await toPdf(ds, meta) : await toXlsx(ds, meta);
    res.writeHead(200, {
      'Content-Type': format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="marketpdv-relatorio-${p.from}_${p.to}.${format}"`,
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  },
});

// Licença: consultada e ativada antes do login (como no POSPDV). Não expõe dados da loja.
registerRoute({ method: 'GET', path: '/api/licenca', public: true, handler: () => getLicense().status() });

registerRoute({
  method: 'POST',
  path: '/api/licenca/ativar',
  public: true,
  handler: async ({ body }) => {
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    try {
      return await getLicense().activate({ email: String(b.email ?? ''), code: String(b.code ?? '') });
    } catch (e) {
      if (e instanceof LicenseError) throw new AppError(e.status, e.message);
      throw e;
    }
  },
});

// Vendas no formato dos relatórios, para as telas de Gestão calcularem painel e comparativos.
registerRoute({
  method: 'GET',
  path: '/api/relatorios/registros',
  permission: 'reports',
  handler: ({ db, url }) => {
    const p = periodOf(url);
    check(Date.parse(p.to) - Date.parse(p.from) <= 400 * DAY, 'Período máximo de 400 dias');
    return { sales: loadSales(db, ...windowOf(p)), covered: coveredCosts(db, ...windowOf(p)) };
  },
});
