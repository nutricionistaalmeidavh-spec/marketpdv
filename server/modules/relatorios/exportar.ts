// Exportação de relatórios em XLSX (exceljs) e PDF (pdfkit), no servidor local. Portado de POSPDV server/reports.js.
// Recebe Datasets prontos (src/features/relatorios/datasets.ts); não acessa banco.
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { Dataset } from '../../../src/features/relatorios/datasets.ts';

export interface ExportMeta {
  store: string;
  title: string;
  generatedAt: Date;
  generatedBy: string;
}

const brl = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
const pct = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const stamp = (d: Date) => d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

/** Planilhas não podem começar com =,+,-,@ vindos do usuário (injeção de fórmula). */
export function safeCell(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}

export async function toXlsx(datasets: Dataset[], meta: ExportMeta): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MarketPDV';
  wb.created = meta.generatedAt;
  const used = new Set<string>();
  for (const d of datasets) {
    let name = d.title.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31);
    for (let i = 2; used.has(name); i++) name = d.title.slice(0, 28) + ' ' + i;
    used.add(name);
    const ws = wb.addWorksheet(name);
    ws.addRow([meta.store + ' · ' + meta.title]).font = { bold: true, size: 13 };
    ws.addRow(['Gerado em ' + stamp(meta.generatedAt) + ' por ' + meta.generatedBy]).font = { color: { argb: 'FF677385' } };
    ws.addRow([]);
    const header = ws.addRow(d.columns.map((c) => c.label));
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.eachCell((c) => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A9145' } }));
    for (const row of d.rows) {
      ws.addRow(
        row.map((v, i) => {
          if (v == null) return null;
          const kind = d.columns[i].kind;
          if (kind === 'money' && typeof v === 'number') return v / 100;
          if (kind === 'percent' && typeof v === 'number') return v / 100;
          return typeof v === 'string' ? safeCell(v) : v;
        }),
      );
    }
    d.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = Math.min(48, Math.max(12, c.label.length + 4, ...d.rows.map((r) => String(r[i] ?? '').length + 2)));
      if (c.kind === 'money') col.numFmt = '"R$" #,##0.00;[Red]-"R$" #,##0.00';
      if (c.kind === 'percent') col.numFmt = '0.0%';
    });
    if (d.note) ws.addRow([]).getCell(1).value = d.note;
    ws.views = [{ state: 'frozen', ySplit: 4 }];
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function toPdf(datasets: Dataset[], meta: ExportMeta): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: meta.title, Author: 'MarketPDV', Producer: 'MarketPDV' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const bottom = () => doc.page.height - doc.page.margins.bottom - 20;

    doc.fillColor('#14202e').font('Helvetica-Bold').fontSize(16).text(meta.store);
    doc.font('Helvetica').fontSize(11).fillColor('#33404f').text(meta.title);
    doc.fontSize(8).fillColor('#677385').text('Gerado em ' + stamp(meta.generatedAt) + ' por ' + meta.generatedBy);
    doc.moveDown();

    for (const d of datasets) {
      if (doc.y > bottom() - 60) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#137a37').text(d.title, left);
      doc.moveDown(0.3);
      const weights = d.columns.map((c, i) => (c.kind === 'text' ? (i === 0 && d.columns.length > 4 ? 1 : 2.2) : 1.2));
      const total = weights.reduce((n, w) => n + w, 0);
      const widths = weights.map((w) => (w / total) * width);
      const drawRow = (cells: string[], bold: boolean, fill?: string) => {
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
        const h = Math.max(...cells.map((t, i) => doc.heightOfString(t, { width: widths[i] - 6 }))) + 6;
        if (doc.y + h > bottom()) doc.addPage();
        const y = doc.y;
        if (fill) doc.rect(left, y, width, h).fill(fill);
        let x = left;
        cells.forEach((t, i) => {
          const align = d.columns[i].kind === 'text' ? 'left' : 'right';
          doc.fillColor(bold ? '#14202e' : '#33404f').text(t, x + 3, y + 3, { width: widths[i] - 6, align });
          x += widths[i];
        });
        doc.y = y + h;
        doc.moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(0.3).strokeColor('#e4e8ee').stroke();
      };
      drawRow(d.columns.map((c) => c.label), true, '#e5f5ea');
      if (!d.rows.length) drawRow(d.columns.map((_, i) => (i === 0 ? 'Sem dados no período' : '')), false);
      for (const row of d.rows)
        drawRow(
          row.map((v, i) => {
            if (v == null) return '—';
            const kind = d.columns[i].kind;
            if (kind === 'money' && typeof v === 'number') return brl(v);
            if (kind === 'percent' && typeof v === 'number') return pct(v);
            return String(v);
          }),
          false,
        );
      if (d.note) doc.moveDown(0.3).font('Helvetica-Oblique').fontSize(7.5).fillColor('#677385').text(d.note, left, doc.y, { width });
      doc.moveDown(1.2);
    }
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0; // rodapé fora da área útil sem abrir página nova
      doc.font('Helvetica').fontSize(7).fillColor('#677385')
        .text('MarketPDV · página ' + (i + 1) + ' de ' + range.count, left, doc.page.height - 30, { width, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}
