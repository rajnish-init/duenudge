import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseInvoices, stageFor, daysOverdue } from '../src/invoices.js';
import { lateCharges, ukCompensation } from '../src/interest.js';
import { renderReminder, toEml, greetingName, money } from '../src/emails.js';

const d = (s) => new Date(s + 'T00:00:00Z');
const inv = (o = {}) => ({ number: 'INV-1', client: 'Acme', contact: 'Maya Patel', email: 'm@x.test', amount: 2000, currency: 'GBP', issued: d('2026-04-01'), due: d('2026-05-01'), paid: null, description: '', ...o });

test('parseInvoices validates columns, amounts and dates', () => {
  const list = parseInvoices('number,client,amount,due,paid\nA1,"Smith, Jones & Co","1,250.50",2026-05-01,\n');
  assert.equal(list[0].client, 'Smith, Jones & Co');
  assert.equal(list[0].amount, 1250.5);
  assert.equal(list[0].currency, 'GBP');
  assert.equal(list[0].paid, null);
  assert.throws(() => parseInvoices('number,client\nA,B\n'), /missing column\(s\): amount, due/);
  assert.throws(() => parseInvoices('number,client,amount,due\nA,B,10,01/05/2026\n'), /YYYY-MM-DD/);
});

test('stages escalate with days overdue', () => {
  const i = inv();
  const at = (day) => stageFor(i, d(day))?.id ?? null;
  assert.equal(at('2026-04-27'), null);
  assert.equal(at('2026-04-28'), 'heads-up');
  assert.equal(at('2026-05-01'), 'heads-up');
  assert.equal(at('2026-05-02'), 'reminder');
  assert.equal(at('2026-05-15'), 'firm');
  assert.equal(at('2026-05-31'), 'final');
  assert.equal(at('2026-06-15'), 'demand');
  assert.equal(stageFor(inv({ paid: d('2026-05-20') }), d('2026-06-30')), null);
  assert.equal(daysOverdue(i, new Date('2026-05-03T23:59:00Z')), 2);
});

test('UK fixed compensation bands', () => {
  assert.equal(ukCompensation(999.99), 40);
  assert.equal(ukCompensation(1000), 70);
  assert.equal(ukCompensation(9999.99), 70);
  assert.equal(ukCompensation(10000), 100);
});

test('lateCharges: UK statutory interest is simple daily interest at 8% + base', () => {
  const c = lateCharges(10000, 73, { mode: 'uk', baseRate: 4 });
  // 10000 * 12% / 365 * 73 = 240
  assert.equal(c.interest, 240);
  assert.equal(c.compensation, 100);
  assert.equal(c.total, 10340);
  assert.equal(c.basis, 'uk-act');
  assert.throws(() => lateCharges(100, 5, { mode: 'uk' }), /base rate/);
});

test('lateCharges: no compensation on non-GBP invoices, nothing before due date', () => {
  assert.equal(lateCharges(780, 18, { mode: 'uk', baseRate: 4 }, 'EUR').compensation, 0);
  assert.equal(lateCharges(500, 0, { mode: 'uk', baseRate: 4 }).total, 500);
  const c = lateCharges(3650, 10, { mode: 'custom', rate: 10 });
  assert.equal(c.interest, 10);
  assert.equal(c.basis, 'contract');
});

test('greetingName handles titles', () => {
  assert.equal(greetingName('Maya Patel'), 'Maya');
  assert.equal(greetingName('Dr Anika Rao'), 'Dr Rao');
  assert.equal(greetingName('Prof. Lee'), 'Prof. Lee');
});

test('money formats by currency', () => {
  assert.equal(money(1234.5, 'GBP'), '£1,234.50');
  assert.equal(money(10, 'CHF'), '10.00 CHF');
});

test('reminder tone escalates and charges appear only when set', () => {
  const ctx = (day, charges) => ({ today: d(day), sender: { name: 'Raj' }, charges });
  const i = inv({ description: 'site build' });

  const r1 = renderReminder(i, { id: 'reminder' }, ctx('2026-05-04'));
  assert.match(r1.subject, /^Reminder: invoice INV-1 \(£2,000.00\)/);
  assert.match(r1.body, /^Hi Maya,/);
  assert.match(r1.body, /invoice INV-1 for site build \(£2,000.00\) was due on 1 May 2026/);
  assert.doesNotMatch(r1.body, /Late Payment/);

  const ch = lateCharges(i.amount, 40, { mode: 'uk', baseRate: 4 });
  const r2 = renderReminder(i, { id: 'final' }, ctx('2026-06-10', ch));
  assert.match(r2.subject, /^Final notice/);
  assert.match(r2.body, /Late Payment of Commercial Debts \(Interest\) Act 1998/);
  assert.match(r2.body, /Fixed compensation: +£70.00/);
  assert.match(r2.body, /within 7 days/);

  const r3 = renderReminder(i, { id: 'demand' }, ctx('2026-06-20', lateCharges(i.amount, 50, { mode: 'custom', rate: 5 })));
  assert.match(r3.body, /^Dear Maya Patel,/);
  assert.match(r3.body, /Under our agreed payment terms/);
  assert.doesNotMatch(r3.body, /Fixed compensation/);
  assert.match(r3.body, /Yours sincerely,\nRaj$/);
});

test('toEml writes a draft with encoded non-ASCII subject', () => {
  const eml = toEml({ to: 'a@x.test', subject: 'Invoice £20', body: 'line1\nline2' }, { from: 'Raj <r@x.test>', date: d('2026-05-01') });
  assert.match(eml, /^From: Raj <r@x.test>\r\nTo: a@x.test\r\nSubject: =\?UTF-8\?B\?/);
  assert.match(eml, /X-Unsent: 1\r\n/);
  assert.match(eml, /\r\n\r\nline1\r\nline2\r\n$/);
});

test('CLI: status and draft end to end on the example file', () => {
  const bin = fileURLToPath(new URL('../bin/duenudge.js', import.meta.url));
  const csv = fileURLToPath(new URL('../examples/invoices.csv', import.meta.url));
  const out = mkdtempSync(join(tmpdir(), 'duenudge-'));
  try {
    const st = spawnSync(process.execPath, [bin, 'status', csv, '--today', '2026-05-28'], { encoding: 'utf8' });
    assert.equal(st.status, 0, st.stderr);
    assert.match(st.stdout, /5 unpaid invoices/);
    assert.match(st.stdout, /INV-1006 .*72d overdue .*Letter before action/);

    const dr = spawnSync(process.execPath, [bin, 'draft', csv, '--today', '2026-05-28', '--interest', 'uk', '--base-rate', '4', '--out', out], { encoding: 'utf8' });
    assert.equal(dr.status, 0, dr.stderr);
    const files = readdirSync(out).sort();
    assert.equal(files.length, 5);
    assert.ok(files.includes('2026-05-28_INV-1006_demand.eml'));
    assert.match(readFileSync(join(out, '2026-05-28_INV-1006_demand.eml'), 'utf8'), /Total now due: +£12,895.89/);

    const bad = spawnSync(process.execPath, [bin, 'draft', csv, '--interest', 'uk'], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /--base-rate/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
