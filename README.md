# duenudge

**Chase late invoices without the awkwardness.**

Freelancers lose hours, and a lot of nerve, chasing money they've already earned.
The hard part is rarely the email itself. It's remembering to send it, picking the right tone
for day 3 versus day 45, and knowing what you're legally owed in interest.
duenudge reads a plain CSV of your invoices and handles all three.

```
$ duenudge status --interest uk --base-rate 4
As of 2026-05-28: 5 unpaid invoices

INV-1006   Kestrel Health           £12,500.00  72d overdue   → Letter before action  (£12,895.89 with charges)
INV-1002   Northwind Ltd             £2,450.00  39d overdue   → Final notice  (£2,551.41 with charges)
INV-1003   Lumen Labs                  €780.00  18d overdue   → Firm follow-up  (€784.62 with charges)
INV-1004   Acme Corp                 $5,600.00  3d overdue    → Polite reminder
INV-1005   Pebble & Co                 £950.00  due in 3d     → Friendly heads-up (due soon)

Overdue: £14,950.00 + €780.00 + $5,600.00
```

```
$ duenudge draft --interest uk --base-rate 4 --from "Your Name <you@example.com>" --pay "Sort code 00-00-00\nAccount 12345678"
Letter before action           INV-1006 → drafts/2026-05-28_INV-1006_demand.eml
...
```

Each `.eml` opens in Apple Mail, Outlook or Thunderbird as a **draft**, so you read it and press send.
Nothing is sent automatically.

## The ladder

| Stage | When | Tone |
| --- | --- | --- |
| Heads-up | 3 days before due | Friendly, "here it is again in case it's useful" |
| Reminder | 1+ days late | Polite, "may have slipped through" |
| Firm | 14+ days late | Direct, asks for payment this week. Adds interest if enabled |
| Final notice | 30+ days late | 7-day deadline, work may pause |
| Letter before action | 45+ days late | Formal, 14 days before proceedings |

## Late payment interest

- `--interest uk --base-rate <pct>`: **UK B2B invoices**, under the Late Payment of Commercial Debts (Interest) Act 1998.
  Interest is 8% plus the Bank of England base rate, simple, per day, plus fixed compensation of £40, £70 or £100
  depending on the invoice size (GBP invoices only). duenudge doesn't know the current base rate, so
  [look it up](https://www.bankofengland.co.uk/monetary-policy/the-interest-rate-bank-rate) and pass it in.
- `--interest custom --rate <pct>`: the annual late-fee rate from your own contract.
- Interest only appears in the firm, final and demand emails, never in the friendly ones.

This isn't legal advice. Statutory interest applies to business-to-business contracts. Check what applies to you.

## Install

```bash
git clone https://github.com/rajnish-init/duenudge && cd duenudge
npm link
duenudge init      # creates an example invoices.csv in the current folder
```

## invoices.csv

| column | required | example |
| --- | --- | --- |
| number | yes | `INV-1002` |
| client | yes | `Northwind Ltd` |
| amount | yes | `2450.00` |
| due | yes | `2026-04-19` |
| contact | | `James Okafor` (greets "Hi James", or "Dr Rao" for "Dr Anika Rao") |
| email | | `accounts@northwind.example` |
| currency | | `GBP` (default), `USD`, `EUR`, `INR`… |
| issued | | `2026-03-20` |
| paid | | fill this in when the money arrives |
| description | | `API integration work (March)` |

Edit it in any spreadsheet app. Run `duenudge draft` each morning, or put it in cron with `--out` pointing somewhere you'll see it.

## Development

```bash
npm test
```

## License

MIT
