/* SplitCamp core logic. All money is stored as integer "cents" (amount * 100). */
(function (root) {
  'use strict';

  const MAX_UNITS = 1e11; // largest amount accepted: 100 billion (in whole units)
  const toCents = (n) => Math.round((Number(n) || 0) * 100);
  const fromCents = (c) => c / 100;
  const finite = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

  function hashSeed(id) {
    const s = String(id === null || id === undefined ? '' : id);
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h;
  }

  /**
   * Parse what a person typed into cents, or null if it can't be read.
   * Accepts "1500", "1 500", "1,500", "1.500" (thousands), "12,5", "12.50", and sums like "300+200".
   */
  function parseMoney(text) {
    if (text === null || text === undefined) return null;
    const str = String(text);
    if (str.indexOf('+') > 0) {
      let sum = 0;
      for (const part of str.split('+')) {
        const v = parseMoney1(part);
        if (v === null) return null;
        sum += v;
      }
      return Math.abs(sum) > MAX_UNITS * 100 ? null : sum;
    }
    return parseMoney1(str);
  }
  function parseMoney1(text) {
    let s = String(text).trim();
    // spaces are only allowed as thousands separators: "1 500" yes, "1 2 3" no
    if (/[\s\u00a0]/.test(s)) {
      if (!/^-?\d{1,3}([\s\u00a0]\d{3})+([.,]\d+)?$/.test(s)) return null;
      s = s.replace(/[\s\u00a0]/g, '');
    }
    if (s === '') return null;
    let neg = false;
    if (s[0] === '-') { neg = true; s = s.slice(1); }
    if (s === '' || s[0] === '-' || s[0] === '+') return null;
    const thousands = (part0) => /^[1-9]\d{0,2}$/.test(part0);
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    if (lastDot >= 0 && lastComma >= 0) {
      // the later one is the decimal separator, the other is a thousands separator
      if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (lastComma >= 0) {
      const parts = s.split(',');
      if (parts.length > 2) {
        if (thousands(parts[0]) && parts.slice(1).every((q) => /^\d{3}$/.test(q))) s = parts.join('');
        else return null;
      } else if (parts[1].length === 3 && thousands(parts[0])) s = parts.join('');
      else s = parts.join('.');
    } else if (lastDot >= 0) {
      const parts = s.split('.');
      if (parts.length > 2) {
        // 1.234.567 -> thousands separators, but only if the groups really are groups of 3
        if (thousands(parts[0]) && parts.slice(1).every((p) => /^\d{3}$/.test(p))) s = parts.join('');
        else return null;
      } else if (parts[1].length === 3 && thousands(parts[0])) s = parts.join(''); // 1.500 -> 1500
    }
    if (!/^\d*\.?\d+$|^\d+\.$/.test(s)) return null;
    const n = parseFloat(s);
    if (!isFinite(n) || n > MAX_UNITS) return null;
    // exact decimal rounding (1.005 -> 1.01): shift the decimal point in the string, not by float multiplication
    const cents = Math.round(Number(s.replace(/\.$/, '') + 'e2'));
    return neg && cents > 0 ? -cents : cents;
  }

  /**
   * Distribute `total` cents proportionally to `weights` (largest remainder), so the sum is exact.
   * `seed` rotates who gets the spare cents when remainders tie, so it isn't always the first person.
   */
  function allocate(total, weights, seed) {
    const n = weights.length;
    const out = new Array(n).fill(0);
    const wsum = weights.reduce((a, b) => a + b, 0);
    if (n === 0 || !(wsum > 0) || !isFinite(wsum) || !isFinite(total) || total === 0) return out;
    const rot = (seed || 0) % n;
    const exact = weights.map((w) => (total * w) / wsum);
    let used = 0;
    const rema = [];
    exact.forEach((x, i) => {
      const f = Math.floor(x + 1e-9);
      out[i] = f;
      used += f;
      rema.push({ i, r: x - f });
    });
    let left = total - used;
    rema.sort((a, b) => b.r - a.r || ((a.i + rot) % n) - ((b.i + rot) % n));
    for (let k = 0; left > 0 && k < rema.length; k++, left--) out[rema[k].i] += 1;
    // guard: if the epsilon over-allocated, take a cent back from the entry that was rounded up the most
    while (left < 0) {
      let best = -1;
      rema.forEach((e) => { if (out[e.i] > 0 && (best < 0 || e.r < rema[best].r)) best = rema.indexOf(e); });
      if (best < 0) break;
      out[rema[best].i] -= 1; left += 1;
    }
    return out;
  }

  /**
   * Split what's left of one cost.
   *  - fix   : exact amount (cents), taken first
   *  - pct   : percentage of what is left after fixed amounts
   *  - share : weight (1, 0.5, 2 ...); shares divide whatever is left after fixed amounts and percentages
   * status: 'ok' | 'empty' | 'invalid' | 'over' | 'pct' | 'shares' | 'unallocated'
   */
  function computeMain(cost, seed) {
    const amount = cost.amount || 0;
    const split = cost.split || [];
    const fixed = split.filter((s) => s.type === 'fix');
    const pcts = split.filter((s) => s.type === 'pct');
    const shs = split.filter((s) => s.type === 'share');
    const fixedTotal = fixed.reduce((a, s) => a + finite(s.value), 0);
    const remaining = amount - fixedTotal;
    const pctTotal = Math.round(pcts.reduce((a, s) => a + finite(s.value), 0) * 10000) / 10000;
    const shareTotal = shs.reduce((a, s) => a + Math.max(0, finite(s.value)), 0);
    const out = Object.create(null);
    fixed.forEach((s) => (out[s.pid] = (out[s.pid] || 0) + finite(s.value)));

    const bad = split.some((s) => {
      const v = Number(s.value);
      return !Number.isFinite(v) || v < 0 || (s.type === 'share' && v > 1e6) || (s.type === 'pct' && v > 1000) || (s.type === 'fix' && v > MAX_UNITS * 100) ||
        (s.type !== 'fix' && s.type !== 'pct' && s.type !== 'share');
    });
    let status = 'ok';
    if (split.length === 0) status = 'empty';
    else if (bad) status = 'invalid';
    else if (remaining < 0) status = 'over';
    else if (pcts.length > 0 && shs.length === 0 && Math.abs(pctTotal - 100) > 0.005) status = 'pct';
    else if (pcts.length > 0 && shs.length > 0 && pctTotal > 100.005) status = 'pct';
    else if (shs.length > 0 && shs.some((s) => !(Number(s.value) > 0))) status = 'shares';
    else if (pcts.length === 0 && shs.length === 0 && remaining !== 0) status = 'unallocated';

    if (remaining > 0 && !bad) {
      let left = remaining;
      if (pcts.length > 0 && pctTotal > 0) {
        const pctPart = shs.length > 0 ? Math.round((remaining * Math.min(pctTotal, 100)) / 100) : remaining;
        const pw = pcts.map((s) => Math.max(0, finite(s.value)));
        // default equal splits are stored as 33.3334/33.3333/...: treat those as truly equal so the spare cents rotate fairly
        const near = Math.max.apply(null, pw) - Math.min.apply(null, pw) <= 0.0002 && pw.every((v) => v > 0);
        const a = allocate(pctPart, near ? pw.map(() => 1) : pw, seed);
        pcts.forEach((s, i) => (out[s.pid] = (out[s.pid] || 0) + a[i]));
        left = remaining - pctPart;
      }
      if (shs.length > 0 && shareTotal > 0 && left > 0) {
        const a = allocate(left, shs.map((s) => Math.max(0, finite(s.value))), seed);
        shs.forEach((s, i) => (out[s.pid] = (out[s.pid] || 0) + a[i]));
      }
    }
    return { shares: out, fixedTotal, remaining, pctTotal, shareTotal, status, ok: status === 'ok' };
  }

  /**
   * A cost may also have `groups`: [{ people:[pid], items:[{amount}] }].
   * Each group's items are shared equally by the people of that group and are taken off the total first.
   * What is left is split by `split` (fixed / % / shares) exactly as before.
   */
  function computeCost(cost) {
    const groups = cost.groups || [];
    const amount = cost.amount || 0;
    const seed = hashSeed(cost.id);
    let groupTotal = 0, groupBad = false;
    const groupShares = Object.create(null);
    groups.forEach((g, gi) => {
      const t = (g.items || []).reduce((a, i) => a + (i.amount || 0), 0);
      if (t <= 0) return;
      groupTotal += t;
      const ppl = g.people || [];
      if (!ppl.length) { groupBad = true; return; }
      const a = allocate(t, ppl.map(() => 1), seed + gi + 1);
      ppl.forEach((pid, i) => (groupShares[pid] = (groupShares[pid] || 0) + a[i]));
    });
    const left = amount - groupTotal;
    const main = computeMain({ amount: Math.max(0, left), split: cost.split }, seed);
    let status = main.status;
    if (!Number.isFinite(amount) || amount < 0) status = 'invalid';
    else if (groupBad) status = 'group';
    else if (left < 0) status = 'overgroups';
    else if (groupTotal > 0 && (cost.split || []).length === 0 && left === 0) status = 'ok';
    const shares = Object.create(null);
    Object.keys(main.shares).forEach((pid) => (shares[pid] = main.shares[pid]));
    Object.keys(groupShares).forEach((pid) => (shares[pid] = (shares[pid] || 0) + groupShares[pid]));
    return Object.assign({}, main, { shares, mainShares: main.shares, groupShares, groupTotal, left, status, ok: status === 'ok' });
  }

  /**
   * Per-person totals for an event. Done costs are ignored, and so are costs whose split doesn't add up
   * (they are counted in `ignored` so the UI can warn). Positive net = is owed money.
   */
  function computeBalances(event) {
    const rows = Object.create(null);
    const mk = (id, name) => ({ id, name, paid: 0, share: 0, sent: 0, received: 0, net: 0 });
    (event.people || []).forEach((p) => { rows[p.id] = mk(p.id, p.name); });
    const row = (id) => rows[id] || (rows[id] = mk(id, '?'));
    let activeTotal = 0, ignored = 0;
    (event.costs || []).forEach((c) => {
      if (c.done) return;
      const r = computeCost(c);
      if (!r.ok) { ignored++; return; }
      activeTotal += c.amount;
      row(c.payer).paid += c.amount;
      Object.keys(r.shares).forEach((pid) => (row(pid).share += r.shares[pid]));
    });
    (event.payments || []).forEach((p) => {
      row(p.from).sent += p.amount;
      row(p.to).received += p.amount;
    });
    Object.keys(rows).forEach((k) => { const r = rows[k]; r.net = r.paid - r.share + r.sent - r.received; });
    return { rows: Object.keys(rows).map((k) => rows[k]), activeTotal, ignored };
  }

  /** Greedy settlement: biggest debtor pays biggest creditor. At most n-1 transfers. */
  function settle(rows) {
    const cred = rows.filter((r) => r.net > 0).map((r) => ({ id: r.id, amt: r.net }));
    const debt = rows.filter((r) => r.net < 0).map((r) => ({ id: r.id, amt: -r.net }));
    const out = [];
    while (cred.length && debt.length) {
      cred.sort((a, b) => b.amt - a.amt);
      debt.sort((a, b) => b.amt - a.amt);
      const c = cred[0], d = debt[0];
      const x = Math.min(c.amt, d.amt);
      if (x > 0) out.push({ from: d.id, to: c.id, amount: x });
      c.amt -= x;
      d.amt -= x;
      if (c.amt <= 0) cred.shift();
      if (d.amt <= 0) debt.shift();
    }
    return out;
  }

  /**
   * Re-balance percentage entries of a draft split so they total 100.
   * Entries with manual:true keep their value; the others share the rest equally.
   */
  function rebalancePct(split) {
    const pcts = split.filter((s) => s.type === 'pct');
    const manual = pcts.filter((s) => s.manual);
    const auto = pcts.filter((s) => !s.manual);
    if (auto.length === 0) return split;
    const manualSum = manual.reduce((a, s) => a + finite(s.value), 0);
    const restC = Math.max(0, Math.round((100 - manualSum) * 10000)); // in 1/10000 %
    const parts = allocate(restC, auto.map(() => 1));
    auto.forEach((s, i) => (s.value = parts[i] / 10000));
    return split;
  }

  const api = { MAX_UNITS, toCents, fromCents, parseMoney, allocate, computeCost, computeBalances, settle, rebalancePct, hashSeed };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SC = api;
})(typeof self !== 'undefined' ? self : this);
