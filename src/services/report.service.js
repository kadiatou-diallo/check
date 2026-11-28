import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { prisma } from '../lib/prisma.js';
import { D, Decimal, formatAmount, moneyStr } from '../lib/money.js';
import { dateToDay, dayToDate, periodRange, todayInDakar } from '../lib/dates.js';
import { STATUS_META, STATUSES, buildStatusWhere, computeStatus, summarize } from './status.service.js';

const PERIOD_LABEL = { daily: 'Rapport journalier', weekly: 'Rapport hebdomadaire', monthly: 'Rapport mensuel', yearly: 'Rapport annuel', custom: 'Rapport personnalisé' };

/** Rapport sur les chèques dont l'ÉCHÉANCE tombe dans la période + paiements confirmés (date effective) de la période */
export async function buildReport({ period = 'monthly', date, from, to, clientId, bankId, status }) {
  const today = todayInDakar();
  const range = period === 'custom' ? { from, to } : periodRange(period, date ?? today);
  const amountRef = prisma.cheque.fields.amount;

  const chequeWhere = {
    archivedAt: null,
    dueDate: { gte: dayToDate(range.from), lte: dayToDate(range.to) },
    ...(clientId ? { clientId } : {}),
    ...(bankId ? { bankId } : {}),
    ...(status ? buildStatusWhere(status, today, amountRef) : {}),
  };

  const [cheques, payments] = await Promise.all([
    prisma.cheque.findMany({
      where: chequeWhere,
      orderBy: [{ dueDate: 'asc' }, { reference: 'asc' }],
      include: { client: { select: { id: true, name: true } }, bank: { select: { id: true, name: true } } },
      take: 5000,
    }),
    prisma.payment.findMany({
      where: {
        status: 'CONFIRME',
        paidAt: { gte: dayToDate(range.from), lte: dayToDate(range.to) },
        cheque: { ...(clientId ? { clientId } : {}), ...(bankId ? { bankId } : {}) },
      },
      orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }],
      include: { cheque: { select: { reference: true, client: { select: { name: true } }, bank: { select: { name: true } } } } },
      take: 5000,
    }),
  ]);

  const group = (keyFn, labelFn) => {
    const map = new Map();
    for (const c of cheques) {
      const k = keyFn(c);
      if (!map.has(k)) map.set(k, { id: k, name: labelFn(c), cheques: [] });
      map.get(k).cheques.push(c);
    }
    return [...map.values()]
      .map((g) => {
        const s = summarize(g.cheques, today);
        return { id: g.id, name: g.name, count: s.total, paidCount: s.paid, lateCount: s.late, totalAmount: s.totalAmount, paidAmount: s.paidAmount, remainingAmount: s.remainingAmount };
      })
      .sort((a, b) => Number(b.totalAmount) - Number(a.totalAmount));
  };

  const summary = summarize(cheques, today);
  const paymentsTotal = payments.reduce((acc, p) => acc.plus(D(p.amount)), new Decimal(0));

  return {
    title: PERIOD_LABEL[period],
    period,
    range,
    generatedAt: new Date().toISOString(),
    today,
    summary,
    byStatus: summary.byStatus.filter((s) => s.count > 0),
    byClient: group((c) => c.clientId, (c) => c.client.name),
    byBank: group((c) => c.bankId, (c) => c.bank.name),
    cheques: cheques.map((c) => {
      const s = computeStatus(c, today);
      return {
        reference: c.reference,
        chequeNumber: c.chequeNumber,
        client: c.client.name,
        bank: c.bank.name,
        dueDate: dateToDay(c.dueDate),
        amount: moneyStr(c.amount),
        paidAmount: moneyStr(c.paidAmount),
        remainingAmount: moneyStr(s.remaining),
        status: s.status,
        statusLabel: s.label,
      };
    }),
    payments: {
      count: payments.length,
      total: moneyStr(paymentsTotal),
      items: payments.map((p) => ({ paidAt: dateToDay(p.paidAt), reference: p.cheque.reference, client: p.cheque.client.name, bank: p.cheque.bank.name, amount: moneyStr(p.amount), bankReference: p.bankReference })),
    },
  };
}

// ---------------------------------------------------------------- Excel
export async function writeExcel(report, res) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Gestion des chèques';
  wb.created = new Date();
  const money = '#,##0.00';
  const header = (ws) => {
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  };

  const s = wb.addWorksheet('Résumé');
  s.columns = [{ width: 38 }, { width: 24 }];
  s.addRows([
    [report.title],
    [`Période : ${report.range.from} → ${report.range.to}`],
    [],
    ['Nombre de chèques', report.summary.total],
    ['Chèques payés', report.summary.paid],
    ['Chèques en attente', report.summary.pending],
    ['Chèques en retard', report.summary.late],
    ['Montant total', Number(report.summary.totalAmount)],
    ['Montant payé', Number(report.summary.paidAmount)],
    ['Montant restant', Number(report.summary.remainingAmount)],
    ['Paiements reçus sur la période', Number(report.payments.total)],
  ]);
  s.getRow(1).font = { bold: true, size: 14 };
  [8, 9, 10, 11].forEach((r) => (s.getCell(`B${r}`).numFmt = money));

  const sheet = (name, columns, rows) => {
    const ws = wb.addWorksheet(name);
    ws.columns = columns;
    ws.addRows(rows);
    header(ws);
    columns.forEach((c, i) => c.money && (ws.getColumn(i + 1).numFmt = money));
    return ws;
  };

  sheet(
    'Chèques',
    [
      { header: 'Référence', width: 18 }, { header: 'N° chèque', width: 16 }, { header: 'Client', width: 30 }, { header: 'Banque', width: 24 },
      { header: 'Échéance', width: 12 }, { header: 'Montant', width: 16, money: true }, { header: 'Payé', width: 16, money: true },
      { header: 'Restant', width: 16, money: true }, { header: 'Statut', width: 22 },
    ],
    report.cheques.map((c) => [c.reference, c.chequeNumber, c.client, c.bank, c.dueDate, Number(c.amount), Number(c.paidAmount), Number(c.remainingAmount), c.statusLabel]),
  );
  const grp = (name, list) =>
    sheet(
      name,
      [{ header: name.replace('Par ', ''), width: 32 }, { header: 'Chèques', width: 10 }, { header: 'Payés', width: 10 }, { header: 'En retard', width: 10 }, { header: 'Total', width: 16, money: true }, { header: 'Payé', width: 16, money: true }, { header: 'Restant', width: 16, money: true }],
      list.map((g) => [g.name, g.count, g.paidCount, g.lateCount, Number(g.totalAmount), Number(g.paidAmount), Number(g.remainingAmount)]),
    );
  grp('Par client', report.byClient);
  grp('Par banque', report.byBank);
  sheet(
    'Par statut',
    [{ header: 'Statut', width: 26 }, { header: 'Chèques', width: 10 }, { header: 'Montant', width: 16, money: true }, { header: 'Payé', width: 16, money: true }, { header: 'Restant', width: 16, money: true }],
    report.byStatus.map((x) => [x.label, x.count, Number(x.amount), Number(x.paid), Number(x.remaining)]),
  );
  sheet(
    'Paiements',
    [{ header: 'Date', width: 12 }, { header: 'Chèque', width: 18 }, { header: 'Client', width: 30 }, { header: 'Banque', width: 24 }, { header: 'Montant', width: 16, money: true }, { header: 'Réf. bancaire', width: 22 }],
    report.payments.items.map((p) => [p.paidAt, p.reference, p.client, p.bank, Number(p.amount), p.bankReference ?? '']),
  );

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="rapport-cheques-${report.range.from}_${report.range.to}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
}

// ---------------------------------------------------------------- PDF
function pdfTable(doc, columns, rows) {
  const left = doc.page.margins.left;
  const bottom = doc.page.height - doc.page.margins.bottom;
  const rowH = 17;
  const draw = (values, { bold = false, fill = null, color = '#000' } = {}) => {
    if (doc.y + rowH > bottom) {
      doc.addPage();
      drawHeader();
    }
    const y = doc.y;
    if (fill) doc.rect(left, y, columns.reduce((a, c) => a + c.w, 0), rowH).fill(fill);
    doc.fillColor(color).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    let x = left;
    columns.forEach((c, i) => {
      doc.text(String(values[i] ?? ''), x + 3, y + 5, { width: c.w - 6, height: rowH - 4, ellipsis: true, lineBreak: false, align: c.right ? 'right' : 'left' });
      x += c.w;
    });
    doc.y = y + rowH;
  };
  const drawHeader = () => draw(columns.map((c) => c.h), { bold: true, fill: '#1F4E79', color: '#FFFFFF' });
  drawHeader();
  rows.forEach((r, i) => draw(r, { fill: i % 2 ? '#F2F6FA' : null }));
  doc.fillColor('#000').moveDown(1);
}

export function writePdf(report, res) {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 30, info: { Title: report.title } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="rapport-cheques-${report.range.from}_${report.range.to}.pdf"`);
  doc.pipe(res);

  doc.font('Helvetica-Bold').fontSize(18).text(report.title);
  doc.font('Helvetica').fontSize(10).fillColor('#444').text(`Période : ${report.range.from} au ${report.range.to}   |   Généré le ${report.generatedAt.slice(0, 10)} (Africa/Dakar)`).fillColor('#000').moveDown();

  const s = report.summary;
  doc.font('Helvetica-Bold').fontSize(11).text('Résumé').moveDown(0.3);
  doc.font('Helvetica').fontSize(10);
  [
    `Chèques : ${s.total}   |   Payés : ${s.paid}   |   En attente : ${s.pending}   |   En retard : ${s.late}`,
    `Montant total : ${formatAmount(s.totalAmount)}   |   Payé : ${formatAmount(s.paidAmount)}   |   Restant : ${formatAmount(s.remainingAmount)}`,
    `Paiements reçus sur la période : ${formatAmount(report.payments.total)} (${report.payments.count})`,
  ].forEach((l) => doc.text(l));
  doc.moveDown();

  const section = (title) => doc.font('Helvetica-Bold').fontSize(11).text(title).moveDown(0.3);
  section('Par statut');
  pdfTable(doc, [{ h: 'Statut', w: 220 }, { h: 'Chèques', w: 70, right: true }, { h: 'Montant', w: 150, right: true }, { h: 'Payé', w: 150, right: true }, { h: 'Restant', w: 150, right: true }],
    report.byStatus.map((x) => [x.label, x.count, formatAmount(x.amount), formatAmount(x.paid), formatAmount(x.remaining)]));

  const groupCols = (label) => [{ h: label, w: 230 }, { h: 'Chèques', w: 60, right: true }, { h: 'En retard', w: 60, right: true }, { h: 'Total', w: 140, right: true }, { h: 'Payé', w: 130, right: true }, { h: 'Restant', w: 130, right: true }];
  const groupRows = (l) => l.map((g) => [g.name, g.count, g.lateCount, formatAmount(g.totalAmount), formatAmount(g.paidAmount), formatAmount(g.remainingAmount)]);
  section('Par client');
  pdfTable(doc, groupCols('Client'), groupRows(report.byClient));
  section('Par banque');
  pdfTable(doc, groupCols('Banque'), groupRows(report.byBank));

  doc.addPage();
  section(`Détail des chèques (${report.cheques.length})`);
  pdfTable(doc,
    [{ h: 'Référence', w: 95 }, { h: 'N° chèque', w: 75 }, { h: 'Client', w: 150 }, { h: 'Banque', w: 100 }, { h: 'Échéance', w: 58 }, { h: 'Montant', w: 85, right: true }, { h: 'Payé', w: 85, right: true }, { h: 'Statut', w: 94 }],
    report.cheques.map((c) => [c.reference, c.chequeNumber, c.client, c.bank, c.dueDate, formatAmount(c.amount), formatAmount(c.paidAmount), c.statusLabel]));
  doc.end();
}

export { STATUS_META, STATUSES };
