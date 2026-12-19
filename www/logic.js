/* SplitCamp core logic. All money is stored as integer "cents" (amount * 100). */
(function (root) {
  'use strict';

  const toCents = (n) => Math.round((Number(n) || 0) * 100);
  const fromCents = (c) => c / 100;

  // Parse user text like "1 500,50" / "1,500.5" / "300" into cents (or null if invalid).
  function parseMoney(text) {
    if (text === null || text === undefined) return null;
    if (String(text).indexOf('+') > 0) {
      let sum = 0;
      for (const part of String(text).split('+')) { const v = parseMoney1(part); if (v === null) return null; sum += v; }
      return sum;
    }
    return parseMoney1(text);
  }
  function parseMoney1(text) {
    let s = String(text).trim().replace(/\s/g, '');
    if (s === '') return null;
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    if (lastDot >= 0 && lastComma >= 0) {
      // the later one is the decimal separator, the other is thousands
      if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (lastComma >= 0) {
      const parts = s.split(',');
      // "1,500" => thousands, "12,5" / "12,50" => decimal
      if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) s = s.replace(/,/g, '');
      else s = s.replace(',', '.');
    }
    if (!/^-?\d*\.?\d+$|^-?\d+\.$/.test(s)) return null;
    const n = parseFloat(s);
    if (!isFinite(n)) return null;
    return Math.round(n * 100);
  }

  // Distribute `total` cents proportionally to `weights` using largest remainder, so sum is exact.
  function allocate(total, weights) {
    const n = weights.length;
    const out = new Array(n).fill(0);
    const wsum = weights.reduce((a, b) => a + b, 0);
    if (n === 0 || wsum <= 0 || total === 0) return out;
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
    rema.sort((a, b) => b.r - a.r || a.i - b.i);
    for (let k = 0; left > 0 && k < rema.length; k++, left--) out[rema[k].i] += 1;
    return out;
  }

  /**
   * cost: { amount (cents), split: [{pid, type:'fix'|'pct'|'share', value}] }
   *  - fix   : exact amount (cents), taken first
   *  - pct   : percentage of what is left after fixed amounts
   *  - share : weight (1, 0.5, 2 ...); shares divide whatever is left after fixed amounts and percentages
   * Returns { shares: {pid: cents}, fixedTotal, remaining, pctTotal, shareTotal, status, ok }
   * status: 'ok' | 'empty' | 'over' | 'pct' | 'shares' | 'unallocated'
   */
  function computeMain(cost) {
    const amount = cost.amount || 0;
    const split = cost.split || [];
    const fixed = split.filter((s) => s.type === 'fix');
    const pcts = split.filter((s) => s.type === 'pct');
    const shs = split.filter((s) => s.type === 'share');
    const fixedTotal = fixed.reduce((a, s) => a + (s.value || 0), 0);
    const remaining = amount - fixedTotal;
    const pctTotal = Math.round(pcts.reduce((a, s) => a + (Number(s.value) || 0), 0) * 10000) / 10000;
    const shareTotal = shs.reduce((a, s) => a + Math.max(0, Number(s.value) || 0), 0);
    const out = {};
    fixed.forEach((s) => (out[s.pid] = (out[s.pid] || 0) + (s.value || 0)));

    let status = 'ok';
    if (split.length === 0) status = 'empty';
    else if (remaining < 0) status = 'over';
    else if (pcts.length > 0 && shs.length === 0 && Math.abs(pctTotal - 100) > 0.005) status = 'pct';
    else if (pcts.length > 0 && shs.length > 0 && pctTotal > 100.005) status = 'pct';
    else if (shs.length > 0 && shs.some((s) => !(Number(s.value) > 0))) status = 'shares';
    else if (pcts.length === 0 && shs.length === 0 && remaining !== 0) status = 'unallocated';

    if (remaining > 0) {
      let left = remaining;
      if (pcts.length > 0 && pctTotal > 0) {
        const pctPart = shs.length > 0 ? Math.round((remaining * Math.min(pctTotal, 100)) / 100) : remaining;
        const a = allocate(pctPart, pcts.map((s) => Math.max(0, Number(s.value) || 0)));
        pcts.forEach((s, i) => (out[s.pid] = (out[s.pid] || 0) + a[i]));
        left = remaining - pctPart;
      }
      if (shs.length > 0 && shareTotal > 0 && left > 0) {
        const a = allocate(left, shs.map((s) => Math.max(0, Number(s.value) || 0)));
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
    let groupTotal = 0, groupBad = false;
    const groupShares = {};
    groups.forEach((g) => {
      const t = (g.items || []).reduce((a, i) => a + (i.amount || 0), 0);
      if (t <= 0) return;
      groupTotal += t;
      const ppl = g.people || [];
      if (!ppl.length) { groupBad = true; return; }
      const a = allocate(t, ppl.map(() => 1));
      ppl.forEach((pid, i) => (groupShares[pid] = (groupShares[pid] || 0) + a[i]));
    });
    const left = amount - groupTotal;
    const main = computeMain({ amount: Math.max(0, left), split: cost.split });
    let status = main.status;
    if (groupBad) status = 'group';
    else if (left < 0) status = 'overgroups';
    else if (groupTotal > 0 && (cost.split || []).length === 0 && left === 0) status = 'ok';
    const shares = Object.assign({}, main.shares);
    Object.keys(groupShares).forEach((pid) => (shares[pid] = (shares[pid] || 0) + groupShares[pid]));
    return Object.assign({}, main, { shares, mainShares: main.shares, groupShares, groupTotal, left, status, ok: status === 'ok' });
  }

  /** Per-person totals for an event. Done costs are ignored. Positive net = is owed money. */
  function computeBalances(event) {
    const rows = {};
    (event.people || []).forEach((p) => {
      rows[p.id] = { id: p.id, name: p.name, paid: 0, share: 0, sent: 0, received: 0, net: 0 };
    });
    const row = (id) => rows[id] || (rows[id] = { id, name: '?', paid: 0, share: 0, sent: 0, received: 0, net: 0 });
    let activeTotal = 0;
    (event.costs || []).forEach((c) => {
      if (c.done) return;
      activeTotal += c.amount;
      row(c.payer).paid += c.amount;
      const { shares } = computeCost(c);
      Object.keys(shares).forEach((pid) => (row(pid).share += shares[pid]));
    });
    (event.payments || []).forEach((p) => {
      row(p.from).sent += p.amount;
      row(p.to).received += p.amount;
    });
    Object.values(rows).forEach((r) => {
      r.net = r.paid - r.share + r.sent - r.received;
    });
    return { rows: Object.values(rows), activeTotal };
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
    const manualSum = manual.reduce((a, s) => a + (Number(s.value) || 0), 0);
    const restC = Math.max(0, Math.round((100 - manualSum) * 10000)); // in 1/10000 %
    const parts = allocate(restC, auto.map(() => 1));
    auto.forEach((s, i) => (s.value = parts[i] / 10000));
    return split;
  }

  const api = { toCents, fromCents, parseMoney, allocate, computeCost, computeBalances, settle, rebalancePct };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SC = api;
})(typeof self !== 'undefined' ? self : this);
