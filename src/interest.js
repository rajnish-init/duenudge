// Late payment interest.
//
// UK B2B: Late Payment of Commercial Debts (Interest) Act 1998.
//   - statutory interest = 8% + Bank of England base rate (the rate on 31 Dec / 30 Jun
//     preceding the start of the relevant half-year), simple, per day
//   - fixed compensation per invoice: £40 under £1,000, £70 under £10,000, £100 above
// This tool does NOT know the current base rate: pass it in, check it at bankofengland.co.uk.
// Not legal advice. The Act applies to business-to-business contracts only.
//
// Custom: a simple annual rate from your own contract terms.

export function ukCompensation(amount) {
  if (amount < 1000) return 40;
  if (amount < 10000) return 70;
  return 100;
}

/**
 * opts: { mode: 'none' | 'uk' | 'custom', baseRate (uk, % e.g. 4.0), rate (custom annual %) }
 * currency: fixed compensation is set in sterling, so it's only added to GBP invoices.
 * returns { basis: null | 'uk-act' | 'contract', annualRate, dailyInterest, interest, compensation, total }
 */
export function lateCharges(amount, daysLate, opts = { mode: 'none' }, currency = 'GBP') {
  const none = { basis: null, annualRate: 0, dailyInterest: 0, interest: 0, compensation: 0, total: round2(amount) };
  if (daysLate <= 0 || !opts || opts.mode === 'none') return none;
  let annualRate;
  let compensation = 0;
  let basis = 'contract';
  if (opts.mode === 'uk') {
    if (!Number.isFinite(opts.baseRate)) throw new Error('UK statutory interest needs the Bank of England base rate (e.g. --base-rate 4)');
    annualRate = 8 + opts.baseRate;
    basis = 'uk-act';
    if (currency === 'GBP') compensation = ukCompensation(amount);
  } else if (opts.mode === 'custom') {
    if (!Number.isFinite(opts.rate)) throw new Error('custom interest needs --rate <annual %>');
    annualRate = opts.rate;
  } else {
    throw new Error(`unknown interest mode "${opts.mode}"`);
  }
  const dailyInterest = (amount * (annualRate / 100)) / 365;
  const interest = dailyInterest * daysLate;
  return {
    basis,
    annualRate,
    dailyInterest: round2(dailyInterest),
    interest: round2(interest),
    compensation,
    total: round2(amount + interest + compensation),
  };
}

export const round2 = (n) => Math.round(n * 100) / 100;
