import { readFileSync } from 'node:fs';

const DAY = 86400000;

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const REQUIRED = ['number', 'client', 'amount', 'due'];

export function readInvoices(file) {
  return parseInvoices(readFileSync(file, 'utf8'));
}

export function parseInvoices(text) {
  const [header, ...rows] = parseCsv(text.replace(/^﻿/, ''));
  if (!header) return [];
  const cols = header.map((h) => h.trim().toLowerCase());
  const missing = REQUIRED.filter((r) => !cols.includes(r));
  if (missing.length) throw new Error(`invoices CSV is missing column(s): ${missing.join(', ')}`);
  return rows.map((r, i) => {
    const o = Object.fromEntries(cols.map((c, j) => [c, (r[j] ?? '').trim()]));
    const amount = Number(o.amount.replace(/[^\d.-]/g, ''));
    if (!Number.isFinite(amount)) throw new Error(`row ${i + 2}: amount "${o.amount}" is not a number`);
    const due = date(o.due, `row ${i + 2}: due`);
    return {
      number: o.number,
      client: o.client,
      contact: o.contact || '',
      email: o.email || '',
      amount,
      currency: o.currency || 'GBP',
      issued: o.issued ? date(o.issued, `row ${i + 2}: issued`) : null,
      due,
      paid: o.paid ? date(o.paid, `row ${i + 2}: paid`) : null,
      description: o.description || '',
    };
  });
}

function date(s, label) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throw new Error(`${label} date "${s}" must be YYYY-MM-DD`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}

export function daysOverdue(inv, today) {
  const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.floor((t - inv.due.getTime()) / DAY);
}

/**
 * Reminder stages. `from` is days relative to the due date (negative = before).
 * A stage is "due" once daysOverdue >= from; the highest reached stage wins.
 */
export const STAGES = [
  { id: 'heads-up', from: -3, label: 'Friendly heads-up (due soon)' },
  { id: 'reminder', from: 1, label: 'Polite reminder' },
  { id: 'firm', from: 14, label: 'Firm follow-up' },
  { id: 'final', from: 30, label: 'Final notice' },
  { id: 'demand', from: 45, label: 'Letter before action' },
];

export function stageFor(inv, today) {
  if (inv.paid) return null;
  const d = daysOverdue(inv, today);
  let stage = null;
  for (const s of STAGES) if (d >= s.from) stage = s;
  return stage;
}
