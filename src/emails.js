import { daysOverdue } from './invoices.js';

const SYMBOLS = { GBP: '£', USD: '$', EUR: '€', INR: '₹', AUD: 'A$', CAD: 'C$' };

export function money(n, currency = 'GBP') {
  const s = n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sym = SYMBOLS[currency];
  return sym ? `${sym}${s}` : `${s} ${currency}`;
}

const fmtDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * Build the reminder for one invoice at one stage.
 * ctx: { today, sender: { name, email }, payment, charges (from lateCharges) }
 * returns { to, subject, body }
 */
export function renderReminder(inv, stage, ctx) {
  const d = daysOverdue(inv, ctx.today);
  const hi = inv.contact ? `Hi ${greetingName(inv.contact)},` : 'Hello,';
  const amt = money(inv.amount, inv.currency);
  const ref = `invoice ${inv.number}`;
  const what = inv.description ? ` for ${inv.description}` : '';
  const pay = ctx.payment ? `\n\nPayment details:\n${ctx.payment}` : '';
  const sign = `\n\n${stage.id === 'demand' ? 'Yours sincerely' : stage.id === 'heads-up' || stage.id === 'reminder' ? 'Thanks' : 'Regards'},\n${ctx.sender?.name || ''}`.trimEnd();
  const ch = ctx.charges;
  const hasCharges = ch && (ch.interest > 0 || ch.compensation > 0);
  const basis = ch?.basis === 'uk-act' ? 'the Late Payment of Commercial Debts (Interest) Act 1998' : 'our agreed payment terms';
  const lateLaw = hasCharges ? `\n\nUnder ${basis}, the following is now owed:\n${chargesTable(inv, ch, d)}\nInterest continues to accrue at ${money(ch.dailyInterest, inv.currency)} per day.` : '';

  let subject;
  let body;
  switch (stage.id) {
    case 'heads-up':
      subject = `${capital(ref)} due ${fmtDate(inv.due)}`;
      body = `${hi}\n\nQuick heads-up that ${ref}${what} (${amt}) is due on ${fmtDate(inv.due)}. I've attached it again in case it's useful.\n\nLet me know if you need anything from me to get it processed.${pay}${sign}`;
      break;
    case 'reminder':
      subject = `Reminder: ${ref} (${amt}) was due ${fmtDate(inv.due)}`;
      body = `${hi}\n\nI hope all's well. Just a reminder that ${ref}${what} (${amt}) was due on ${fmtDate(inv.due)} and I haven't seen the payment come through yet.\n\nCould you let me know when it's scheduled? If it's already been sent, please ignore this and thank you!${pay}${sign}`;
      break;
    case 'firm':
      subject = `${capital(ref)} is now ${d} days overdue`;
      body = `${hi}\n\nI'm following up on ${ref}${what} (${amt}), which is now ${d} days past its due date of ${fmtDate(inv.due)}. I haven't received payment or a reply to my earlier reminder.\n\nPlease arrange payment this week, or let me know today if there's a problem with the invoice so we can sort it out.${lateLaw}${pay}${sign}`;
      break;
    case 'final':
      subject = `Final notice: ${ref} (${d} days overdue)`;
      body = `${hi}\n\n${capital(ref)}${what} (${amt}) is now ${d} days overdue. Despite previous reminders, it remains unpaid.\n\nPlease pay the full balance within 7 days of this email. If I don't receive payment or hear from you by then, I'll have to pause any ongoing work and take further steps to recover the debt.${lateLaw}${pay}${sign}`;
      break;
    case 'demand':
      subject = `Letter before action: unpaid ${ref}`;
      body =
        `Dear ${inv.contact || inv.client},\n\n` +
        `Re: ${capital(ref)} dated ${inv.issued ? fmtDate(inv.issued) : '(see invoice)'}, amount ${amt}, due ${fmtDate(inv.due)}\n\n` +
        `Despite reminders, the above invoice remains unpaid ${d} days after its due date.${lateLaw}\n\n` +
        `Unless full payment is received within 14 days of the date of this letter, I intend to start proceedings to recover the debt without further notice, which may increase the costs you are liable for.\n\n` +
        `If you dispute this debt, please tell me in writing within 14 days, explaining why.${pay}${sign}`;
      break;
    default:
      throw new Error(`unknown stage ${stage.id}`);
  }
  return { to: inv.email, subject, body };
}

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const TITLES = /^(dr|mr|mrs|ms|mx|miss|prof|sir|dame)\.?$/i;
/** "Maya Patel" -> "Maya", "Dr Anika Rao" -> "Dr Rao" */
export function greetingName(contact) {
  const parts = contact.trim().split(/\s+/);
  if (parts.length > 1 && TITLES.test(parts[0])) return `${parts[0]} ${parts[parts.length - 1]}`;
  return parts[0];
}

function chargesTable(inv, ch, days) {
  const rows = [
    ['Invoice amount', money(inv.amount, inv.currency)],
    [`Interest (${ch.annualRate}% a year, ${days} days)`, money(ch.interest, inv.currency)],
    ...(ch.compensation ? [['Fixed compensation', money(ch.compensation, inv.currency)]] : []),
    ['Total now due', money(ch.total, inv.currency)],
  ];
  const w = Math.max(...rows.map((r) => r[0].length)) + 2;
  const v = Math.max(...rows.map((r) => r[1].length));
  return rows.map(([l, x]) => `  ${(l + ':').padEnd(w)}${x.padStart(v)}`).join('\n');
}

/** RFC 5322 message saved as .eml. X-Unsent makes Outlook/Apple Mail open it as an editable draft. */
export function toEml({ to, subject, body }, { from, date = new Date() } = {}) {
  const enc = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
  const headers = [
    from ? `From: ${from}` : null,
    to ? `To: ${to}` : null,
    `Subject: ${enc(subject)}`,
    `Date: ${date.toUTCString()}`,
    'X-Unsent: 1',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
  ].filter(Boolean);
  return headers.join('\r\n') + '\r\n\r\n' + body.replace(/\r?\n/g, '\r\n') + '\r\n';
}
