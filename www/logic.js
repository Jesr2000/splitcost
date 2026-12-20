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
      const a = allocate(t, ppl.map(() => 1), (Math.imul(seed + 1, 2654435761) + Math.imul(gi + 1, 40503)) >>> 0);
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
   * The settle-up plan is saved with the event (event.plan) so that it stays put.
   * - plan.nets / plan.pnets: everyone's balance from the costs only / from recorded payments only, when the plan was last saved
   * - plan.items: the transfers still to be made, each with the `total` it started at
   * Later changes are applied on top as small adjustments: a cost change moves the totals, a payment only reduces what is left.
   */
  const BYID = (a, z) => z.net - a.net || (String(a.id) < String(z.id) ? -1 : String(a.id) > String(z.id) ? 1 : 0);

  function settlePlan(event) {
    const base = computeBalances({ people: event.people, costs: event.costs, payments: [] });
    const cn = Object.create(null);
    base.rows.forEach((r) => (cn[r.id] = r.net));
    const stored = event.plan && Array.isArray(event.plan.base) && event.plan.nets ? event.plan : null;
    // 1) the saved plan follows cost changes by small adjustments
    let baseItems = stored
      ? stored.base.filter((t) => t && t.amount > 0 && t.from !== t.to).map((t) => ({ from: t.from, to: t.to, amount: t.amount, total: t.amount }))
      : settle(base.rows.slice().sort(BYID)).map((t) => ({ from: t.from, to: t.to, amount: t.amount, total: t.amount }));
    baseItems = adjustItems(baseItems, diff(cn, stored ? stored.nets : cn), 'cost').map((t) => ({ from: t.from, to: t.to, amount: t.amount, total: t.amount }));
    // 2) recorded payments are replayed on top of it one by one, so editing or deleting a payment restores the plan exactly
    let items = baseItems.map((t) => Object.assign({}, t));
    const pays = (event.payments || []).filter((p) => p && p.amount > 0 && p.from !== p.to)
      .sort((x, y) => (x.created || 0) - (y.created || 0) || (String(x.id) < String(y.id) ? -1 : 1));
    pays.forEach((p) => { const d = Object.create(null); d[p.from] = p.amount; d[p.to] = -p.amount; items = adjustItems(items, d, 'pay'); });
    const open = items.map((t) => ({ from: t.from, to: t.to, amount: t.amount }));
    const shown = items.map((t) => ({ from: t.from, to: t.to, amount: t.amount, total: t.total, paid: Math.max(0, t.total - t.amount) }));
    return { items: shown, extra: [], open, changed: false, planData: { nets: cn, base: baseItems.map((t) => ({ from: t.from, to: t.to, amount: t.amount })) } };
  }

  function diff(now, prev) {
    const d = Object.create(null);
    Object.keys(now).forEach((k) => (d[k] = (now[k] || 0) - (prev[k] || 0)));
    Object.keys(prev).forEach((k) => { if (!(k in d)) d[k] = -(prev[k] || 0); });
    return d;
  }

  /** Apply a change in balances (d) to the transfers. kind 'cost' changes the totals too; kind 'pay' only changes what is left. */
  function adjustItems(items, d0, kind) {
    const d = Object.assign(Object.create(null), d0);
    if (!Object.keys(d).some((k) => d[k] !== 0)) return items;
    const valid = items.map((t) => Object.assign({}, t));
    // 1) change existing transfers where both people moved the right way
    valid.forEach((t) => {
      const a = d[t.from] || 0, b = d[t.to] || 0;
      if (a < 0 && b > 0) { const x = Math.min(-a, b); t.amount += x; if (kind === 'cost' || t.amount > t.total) t.total = kind === 'cost' ? t.total + x : t.amount; d[t.from] += x; d[t.to] -= x; }
      else if (a > 0 && b < 0) { const x = Math.min(a, -b, t.amount); t.amount -= x; if (kind === 'cost') t.total = Math.max(t.amount, t.total - x); d[t.from] -= x; d[t.to] += x; }
    });
    // 2) what is left over is settled between the people concerned
    const rest = Object.keys(d).map((id) => ({ id, net: d[id] })).filter((r) => r.net !== 0).sort(BYID);
    const adjusted = simplifyItems(valid.concat(settle(rest).map((t) => ({ from: t.from, to: t.to, amount: t.amount, total: t.amount }))));
    // also try a plain re-plan of the same balances; keep whichever stays closest to the old transfers
    const net = Object.create(null);
    valid.forEach((t) => { net[t.to] = (net[t.to] || 0) + t.amount; net[t.from] = (net[t.from] || 0) - t.amount; });
    Object.keys(d).forEach((k) => (net[k] = (net[k] || 0) + d[k]));
    const fresh = settle(Object.keys(net).map((id) => ({ id, net: net[id] })).filter((r) => r.net !== 0).sort(BYID)).map((t) => ({ from: t.from, to: t.to, amount: t.amount, total: t.amount }));
    const sig = (x) => { const m = Object.create(null); x.forEach((t) => (m[t.from + '>' + t.to] = (m[t.from + '>' + t.to] || 0) + t.amount)); return m; };
    const old = sig(items), score = (x) => {
      const m = sig(x); let pairs = 0, dist = 0;
      Object.keys(old).concat(Object.keys(m)).filter((k, i, ar) => ar.indexOf(k) === i).forEach((k) => { const u = old[k] || 0, v = m[k] || 0; if ((u > 0) !== (v > 0)) pairs++; dist += Math.abs(u - v); });
      return [pairs, dist];
    };
    if (kind === 'pay') return adjusted;
    const sf = score(fresh), sa = score(adjusted);
    return sf[0] < sa[0] || (sf[0] === sa[0] && sf[1] < sa[1]) ? fresh : adjusted;
  }

  /** Merge duplicate pairs and remove "pass-through" people (X→M and M→Y become X→Y). Everyone's net stays the same. */
  function simplifyItems(list) {
    let edges = list.filter((t) => t.amount > 0).map((t) => ({ from: t.from, to: t.to, amount: t.amount, total: Math.max(t.amount, t.total || 0) }));
    for (let guard = 0; guard < 10000; guard++) {
      const m = Object.create(null);
      edges.forEach((e) => { const k = e.from + '\u0000' + e.to; if (m[k]) { m[k].amount += e.amount; m[k].total += e.total; } else m[k] = { from: e.from, to: e.to, amount: e.amount, total: e.total }; });
      edges = Object.keys(m).map((k) => m[k]);
      const nodes = Object.create(null);
      edges.forEach((e) => { (nodes[e.from] = nodes[e.from] || { in: [], out: [] }).out.push(e); (nodes[e.to] = nodes[e.to] || { in: [], out: [] }).in.push(e); });
      const mid = Object.keys(nodes).sort().find((id) => nodes[id].in.length && nodes[id].out.length);
      if (mid === undefined) break;
      const inn = nodes[mid].in[0], out = nodes[mid].out[0];
      const x = Math.min(inn.amount, out.amount);
      inn.amount -= x; out.amount -= x;
      inn.total = Math.max(inn.amount, inn.total - x); out.total = Math.max(out.amount, out.total - x);
      if (inn.from !== out.to) edges.push({ from: inn.from, to: out.to, amount: x, total: x });
      edges = edges.filter((e) => e.amount > 0);
    }
    return edges.sort((p, q) => q.amount - p.amount || (p.from + p.to < q.from + q.to ? -1 : 1));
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

  const api = { MAX_UNITS, toCents, fromCents, parseMoney, allocate, computeCost, computeBalances, settle, settlePlan, rebalancePct, hashSeed };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SC = api;
})(typeof self !== 'undefined' ? self : this);
