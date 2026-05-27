#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInvoices, daysOverdue, stageFor, STAGES } from '../src/invoices.js';
import { lateCharges, round2 } from '../src/interest.js';
import { renderReminder, toEml, money } from '../src/emails.js';

const HELP = `duenudge - chase late invoices without the awkwardness

Usage:
  duenudge init                  create an example invoices.csv here
  duenudge status [invoices.csv] what's due soon, overdue and owed
  duenudge draft  [invoices.csv] write reminder emails (.eml drafts) for everything that needs one

Options:
  --today <YYYY-MM-DD>     pretend today is this date
  --interest <none|uk|custom>  add late payment interest to firm/final/demand emails (default: none)
  --base-rate <pct>        Bank of England base rate, for --interest uk (look it up, it changes)
  --rate <pct>             annual rate from your contract, for --interest custom
  --from "Name <email>"    sender, used in the sign-off and From header
  --pay <text>             payment details to include (use \\n for new lines)
  --out <dir>              where to write drafts (default: ./drafts)
  --stage <id>             only draft this stage (${STAGES.map((s) => s.id).join(', ')})

Columns: number, client, amount, due (required); contact, email, currency, issued, paid, description.
Dates are YYYY-MM-DD. Leave "paid" empty until the money arrives.
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    today: { type: 'string' },
    interest: { type: 'string', default: 'none' },
    'base-rate': { type: 'string' },
    rate: { type: 'string' },
    from: { type: 'string' },
    pay: { type: 'string' },
    out: { type: 'string', default: 'drafts' },
    stage: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

const [cmd, fileArg] = positionals;
if (values.help || !cmd) {
  console.log(HELP);
  process.exit(cmd ? 0 : 1);
}

function fail(msg) {
  console.error(`duenudge: ${msg}`);
  process.exit(1);
}

if (cmd === 'init') {
  const target = resolve('invoices.csv');
  if (existsSync(target)) fail('invoices.csv already exists here');
  copyFileSync(fileURLToPath(new URL('../examples/invoices.csv', import.meta.url)), target);
  console.log(`created ${target}. Edit it, then run: duenudge status`);
  process.exit(0);
}

const today = values.today ? new Date(values.today + 'T00:00:00Z') : new Date();
if (isNaN(today)) fail('--today must be YYYY-MM-DD');

const interestOpts = {
  mode: values.interest,
  baseRate: values['base-rate'] != null ? Number(values['base-rate']) : undefined,
  rate: values.rate != null ? Number(values.rate) : undefined,
};
if (!['none', 'uk', 'custom'].includes(interestOpts.mode)) fail('--interest must be none, uk or custom');
if (interestOpts.mode === 'uk' && !Number.isFinite(interestOpts.baseRate)) fail('--interest uk needs --base-rate (check bankofengland.co.uk)');
if (interestOpts.mode === 'custom' && !Number.isFinite(interestOpts.rate)) fail('--interest custom needs --rate');

const file = resolve(fileArg || 'invoices.csv');
if (!existsSync(file)) fail(`${file} not found (run "duenudge init" to create one)`);
let invoices;
try {
  invoices = readInvoices(file);
} catch (e) {
  fail(e.message);
}

const sender = parseFrom(values.from);
const CHARGE_STAGES = new Set(['firm', 'final', 'demand']);

function chargesFor(inv, stage) {
  const d = daysOverdue(inv, today);
  return lateCharges(inv.amount, Math.max(0, d), stage && CHARGE_STAGES.has(stage.id) ? interestOpts : { mode: 'none' }, inv.currency);
}

if (cmd === 'status') {
  const open = invoices.filter((i) => !i.paid);
  const paidLate = invoices.filter((i) => i.paid && i.paid > i.due);
  console.log(`As of ${today.toISOString().slice(0, 10)}: ${open.length} unpaid invoice${open.length === 1 ? '' : 's'}\n`);
  const rows = open
    .map((inv) => ({ inv, d: daysOverdue(inv, today), stage: stageFor(inv, today) }))
    .sort((a, b) => b.d - a.d);
  const totals = {};
  for (const { inv, d, stage } of rows) {
    const ch = chargesFor(inv, stage);
    const when = d > 0 ? `${d}d overdue` : d === 0 ? 'due today' : `due in ${-d}d`;
    const owed = ch.total !== inv.amount ? `  (${money(ch.total, inv.currency)} with charges)` : '';
    console.log(
      `${inv.number.padEnd(10)} ${inv.client.slice(0, 22).padEnd(22)} ${money(inv.amount, inv.currency).padStart(12)}  ${when.padEnd(13)} ${stage ? '→ ' + stage.label : ''}${owed}`,
    );
    totals[inv.currency] = round2((totals[inv.currency] || 0) + (d > 0 ? inv.amount : 0));
  }
  const overdueSummary = Object.entries(totals)
    .filter(([, v]) => v > 0)
    .map(([c, v]) => money(v, c))
    .join(' + ');
  console.log(`\nOverdue: ${overdueSummary || 'nothing'}`);
  if (paidLate.length) {
    const avg = paidLate.reduce((s, i) => s + (i.paid - i.due) / 86400000, 0) / paidLate.length;
    console.log(`Paid invoices that were late: ${paidLate.length}, on average ${Math.round(avg)} days`);
  }
  const needs = rows.filter((r) => r.stage).length;
  if (needs) console.log(`\n${needs} need a reminder. Run "duenudge draft" to write them.`);
} else if (cmd === 'draft') {
  const outDir = resolve(values.out);
  mkdirSync(outDir, { recursive: true });
  let n = 0;
  for (const inv of invoices) {
    const stage = stageFor(inv, today);
    if (!stage || (values.stage && stage.id !== values.stage)) continue;
    const msg = renderReminder(inv, stage, {
      today,
      sender,
      payment: values.pay?.replace(/\\n/g, '\n'),
      charges: chargesFor(inv, stage),
    });
    const name = `${today.toISOString().slice(0, 10)}_${slug(inv.number)}_${stage.id}.eml`;
    writeFileSync(join(outDir, name), toEml(msg, { from: values.from, date: today }));
    console.log(`${stage.label.padEnd(30)} ${inv.number} → ${join(values.out, name)}${inv.email ? '' : '  (no email address in CSV)'}`);
    n++;
  }
  console.log(n ? `\n${n} draft${n === 1 ? '' : 's'} written. Open them in your mail app, review, and send.` : 'Nothing needs a reminder today.');
} else {
  fail(`unknown command "${cmd}"`);
}

function parseFrom(s) {
  if (!s) return null;
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(s);
  return m ? { name: m[1], email: m[2] } : { name: s, email: '' };
}

function slug(s) {
  return s.replace(/[^\w.-]+/g, '-');
}
