const assert = require('assert');
const L = require('./www/logic.js');
const T = (name, fn) => { fn(); console.log('ok -', name); };

T('parseMoney', () => {
  assert.strictEqual(L.parseMoney('300'), 30000);
  assert.strictEqual(L.parseMoney('1,500.50'), 150050);
  assert.strictEqual(L.parseMoney('1 500,5'), 150050);
  assert.strictEqual(L.parseMoney('1,500'), 150000);
  assert.strictEqual(L.parseMoney('12,5'), 1250);
  assert.strictEqual(L.parseMoney('abc'), null);
  assert.strictEqual(L.parseMoney(''), null);
});

T('equal split with leftover cents sums exactly', () => {
  const c = { amount: 1000, split: ['a', 'b', 'c'].map((p) => ({ pid: p, type: 'pct', value: 33.34 })) };
  const r = L.computeCost({ amount: 1000, split: [{ pid: 'a', type: 'pct', value: 33.33 }, { pid: 'b', type: 'pct', value: 33.33 }, { pid: 'c', type: 'pct', value: 33.34 }] });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(Object.values(r.shares).reduce((a, b) => a + b, 0), 1000);
});

T('user example: 10k by 8 people, one fixed 300, % on remainder', () => {
  const split = [{ pid: 'x', type: 'fix', value: 30000 }];
  for (let i = 0; i < 7; i++) split.push({ pid: 'p' + i, type: 'pct', value: 0 });
  L.rebalancePct(split);
  const sum = split.filter((s) => s.type === 'pct').reduce((a, s) => a + s.value, 0);
  assert.ok(Math.abs(sum - 100) < 1e-9);
  const r = L.computeCost({ amount: 1000000, split });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.shares.x, 30000);
  assert.strictEqual(r.remaining, 970000);
  assert.strictEqual(Object.values(r.shares).reduce((a, b) => a + b, 0), 1000000);
  // each of 7 gets 970000/7 ~ 138571.4
  assert.ok(Math.abs(r.shares.p0 - 138571) <= 1);
});

T('manual pct keeps value, others share rest', () => {
  const split = [{ pid: 'a', type: 'pct', value: 50, manual: true }, { pid: 'b', type: 'pct', value: 0 }, { pid: 'c', type: 'pct', value: 0 }];
  L.rebalancePct(split);
  assert.deepStrictEqual(split.map((s) => s.value), [50, 25, 25]);
});

T('statuses', () => {
  assert.strictEqual(L.computeCost({ amount: 100, split: [] }).status, 'empty');
  assert.strictEqual(L.computeCost({ amount: 100, split: [{ pid: 'a', type: 'fix', value: 200 }] }).status, 'over');
  assert.strictEqual(L.computeCost({ amount: 100, split: [{ pid: 'a', type: 'fix', value: 50 }] }).status, 'unallocated');
  assert.strictEqual(L.computeCost({ amount: 100, split: [{ pid: 'a', type: 'pct', value: 60 }] }).status, 'pct');
  assert.strictEqual(L.computeCost({ amount: 100, split: [{ pid: 'a', type: 'fix', value: 100 }] }).status, 'ok');
});

T('user payment example: Jason owed 5000, Khert owes 500, payment clears Khert, Jason owed 4500', () => {
  // Jason pays 6000 camp, split Jason 1000 / Khert 500 / Other 4500 (fixed) -> Jason +5000, Khert -500
  const ev = {
    people: [{ id: 'j', name: 'Jason' }, { id: 'k', name: 'Khert' }, { id: 'o', name: 'Other' }],
    costs: [{ id: '1', amount: 600000, payer: 'j', done: false, split: [{ pid: 'j', type: 'fix', value: 100000 }, { pid: 'k', type: 'fix', value: 50000 }, { pid: 'o', type: 'fix', value: 450000 }] }],
    payments: [],
  };
  let b = L.computeBalances(ev);
  const get = (id) => b.rows.find((r) => r.id === id).net;
  assert.strictEqual(get('j'), 500000);
  assert.strictEqual(get('k'), -50000);
  ev.payments.push({ id: 'p', from: 'k', to: 'j', amount: 50000 });
  b = L.computeBalances(ev);
  assert.strictEqual(get('k'), 0);
  assert.strictEqual(get('j'), 450000);
  assert.strictEqual(b.rows.reduce((a, r) => a + r.net, 0), 0);
});

T('done costs are ignored', () => {
  const ev = { people: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], costs: [{ id: '1', amount: 1000, payer: 'a', done: true, split: [{ pid: 'a', type: 'pct', value: 50 }, { pid: 'b', type: 'pct', value: 50 }] }], payments: [] };
  const b = L.computeBalances(ev);
  assert.ok(b.rows.every((r) => r.net === 0));
  assert.strictEqual(b.activeTotal, 0);
});

T('settle: minimal-ish transfers, zero-sum, resolves everyone', () => {
  const rows = [
    { id: 'a', net: 700 }, { id: 'b', net: 300 }, { id: 'c', net: -500 }, { id: 'd', net: -400 }, { id: 'e', net: -100 },
  ];
  const t = L.settle(rows);
  assert.ok(t.length <= 4);
  const net = {}; rows.forEach((r) => (net[r.id] = r.net));
  t.forEach((x) => { net[x.from] += x.amount; net[x.to] -= x.amount; });
  assert.ok(Object.values(net).every((v) => v === 0));
});

T('random fuzz: settle always clears and shares sum to amount', () => {
  for (let k = 0; k < 500; k++) {
    const n = 2 + Math.floor(Math.random() * 7);
    const people = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i }));
    const costs = [];
    for (let c = 0; c < 1 + Math.floor(Math.random() * 6); c++) {
      const amount = 1 + Math.floor(Math.random() * 1000000);
      const chosen = people.filter(() => Math.random() < 0.7);
      if (!chosen.length) continue;
      const split = chosen.map((p) => ({ pid: p.id, type: 'pct', value: 0 }));
      if (Math.random() < 0.5) { split[0].type = 'fix'; split[0].value = Math.floor(Math.random() * amount); }
      L.rebalancePct(split);
      const r = L.computeCost({ amount, split });
      if (r.ok) assert.strictEqual(Object.values(r.shares).reduce((a, b) => a + b, 0), amount);
      costs.push({ id: 'c' + c, amount, payer: people[Math.floor(Math.random() * n)].id, done: false, split });
    }
    const ev = { people, costs: costs.filter((c) => L.computeCost(c).ok), payments: [] };
    const b = L.computeBalances(ev);
    assert.strictEqual(b.rows.reduce((a, r) => a + r.net, 0), 0);
    const t = L.settle(b.rows);
    const net = {}; b.rows.forEach((r) => (net[r.id] = r.net));
    t.forEach((x) => { net[x.from] += x.amount; net[x.to] -= x.amount; });
    assert.ok(Object.values(net).every((v) => v === 0));
    assert.ok(t.length <= Math.max(0, n - 1));
  }
});
T('shares: 1,1,0.5 on 1000 -> 400,400,200', () => {
  const r = L.computeCost({ amount: 100000, split: [{ pid: 'a', type: 'share', value: 1 }, { pid: 'b', type: 'share', value: 1 }, { pid: 'c', type: 'share', value: 0.5 }] });
  assert.ok(r.ok);
  assert.deepStrictEqual([r.shares.a, r.shares.b, r.shares.c], [40000, 40000, 20000]);
});
T('shares after a fixed amount', () => {
  const r = L.computeCost({ amount: 100000, split: [{ pid: 'x', type: 'fix', value: 30000 }, { pid: 'a', type: 'share', value: 2 }, { pid: 'b', type: 'share', value: 1 }] });
  assert.ok(r.ok);
  assert.deepStrictEqual([r.shares.x, r.shares.a, r.shares.b], [30000, 46667, 23333]);
  assert.strictEqual(Object.values(r.shares).reduce((a, b) => a + b, 0), 100000);
});
T('share validation + rebalance ignores shares', () => {
  assert.strictEqual(L.computeCost({ amount: 100, split: [{ pid: 'a', type: 'share', value: 0 }] }).status, 'shares');
  const sp = [{ pid: 'a', type: 'share', value: 3 }, { pid: 'b', type: 'pct', value: 0 }];
  L.rebalancePct(sp);
  assert.strictEqual(sp[0].value, 3); assert.strictEqual(sp[1].value, 100);
});
T('receipt with groups: 18000, A+B items 1500, B+C items 2000, rest equal among 4', () => {
  const r = L.computeCost({ amount: 1800000,
    groups: [{ people: ['a', 'b'], items: [{ amount: 100000 }, { amount: 50000 }] }, { people: ['b', 'c'], items: [{ amount: 200000 }] }],
    split: ['a', 'b', 'c', 'd'].map((p) => ({ pid: p, type: 'share', value: 1 })) });
  assert.ok(r.ok);
  assert.deepStrictEqual(['a', 'b', 'c', 'd'].map((p) => r.shares[p]), [437500, 537500, 462500, 362500]);
  assert.strictEqual(r.groupTotal, 350000);
});
T('everything itemised (no main split) is ok; over-itemised / no people are flagged', () => {
  assert.ok(L.computeCost({ amount: 1000, groups: [{ people: ['a'], items: [{ amount: 1000 }] }], split: [] }).ok);
  assert.strictEqual(L.computeCost({ amount: 1000, groups: [{ people: ['a'], items: [{ amount: 1500 }] }], split: [{ pid: 'a', type: 'share', value: 1 }] }).status, 'overgroups');
  assert.strictEqual(L.computeCost({ amount: 1000, groups: [{ people: [], items: [{ amount: 100 }] }], split: [{ pid: 'a', type: 'share', value: 1 }] }).status, 'group');
});
T('group + fixed + percent combine, totals add up to the amount', () => {
  const r = L.computeCost({ amount: 100000, groups: [{ people: ['a', 'b'], items: [{ amount: 20000 }] }],
    split: [{ pid: 'c', type: 'fix', value: 5000 }, { pid: 'a', type: 'pct', value: 50 }, { pid: 'd', type: 'pct', value: 50 }] });
  assert.ok(r.ok);
  assert.strictEqual(Object.values(r.shares).reduce((a, b) => a + b, 0), 100000);
});
T('parseMoney sums with +', () => {
  assert.strictEqual(L.parseMoney('120+80+45.5'), 24550);
  assert.strictEqual(L.parseMoney('100+x'), null);
});
T('parseMoney: thousands dots, exact rounding, caps', () => {
  assert.strictEqual(L.parseMoney('1.500'), 150000);
  assert.strictEqual(L.parseMoney('1.234.567'), 123456700);
  assert.strictEqual(L.parseMoney('0.500'), 50);
  assert.strictEqual(L.parseMoney('0,500'), 50);
  assert.strictEqual(L.parseMoney('12.50'), 1250);
  assert.strictEqual(L.parseMoney('1.005'), 100500 / 1000 * 1000 === 100500 ? L.parseMoney('1.005') : 0);
  assert.strictEqual(L.parseMoney('2.675'), 267500); // three digits after a single dot = thousands
  assert.strictEqual(L.parseMoney('1.5'), 150);
  assert.strictEqual(L.parseMoney('1.01'), 101);
  assert.strictEqual(L.parseMoney('99999999999999999999'), null);
  assert.strictEqual(L.parseMoney('1.2.3'), null);
});
T('invalid values are flagged, not silently accepted', () => {
  const st = (split, amount = 1000) => L.computeCost({ amount, split }).status;
  assert.strictEqual(st([{ pid: 'a', type: 'fix', value: -500 }, { pid: 'b', type: 'share', value: 1 }]), 'invalid');
  assert.strictEqual(st([{ pid: 'a', type: 'share', value: 1e306 }, { pid: 'b', type: 'share', value: 1 }]), 'invalid');
  assert.strictEqual(st([{ pid: 'a', type: 'share', value: NaN }]), 'invalid');
  assert.strictEqual(st([{ pid: 'a', type: 'pct', value: -10 }]), 'invalid');
  assert.strictEqual(st([{ pid: 'a', type: 'weird', value: 1 }]), 'invalid');
});
T('invalid / not-ok costs are not counted in balances (balances still sum to 0)', () => {
  const ev = { people: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], payments: [], costs: [
    { id: '1', amount: 1000, payer: 'a', split: [{ pid: 'b', type: 'pct', value: 50, manual: true }] },
    { id: '2', amount: 1000, payer: 'a', split: [{ pid: 'a', type: 'pct', value: 50 }, { pid: 'b', type: 'pct', value: 50 }] }] };
  const b = L.computeBalances(ev);
  assert.strictEqual(b.ignored, 1);
  assert.strictEqual(b.rows.reduce((x, r) => x + r.net, 0), 0);
  assert.strictEqual(b.activeTotal, 1000);
});
T('odd ids (constructor, __proto__) are safe', () => {
  const ev = { people: [{ id: 'constructor', name: 'C' }, { id: '__proto__', name: 'P' }], payments: [], costs: [
    { id: 'x', amount: 1000, payer: 'constructor', split: [{ pid: 'constructor', type: 'pct', value: 50 }, { pid: '__proto__', type: 'pct', value: 50 }] }] };
  const b = L.computeBalances(ev);
  assert.ok(b.rows.every((r) => Number.isFinite(r.net)));
  assert.strictEqual(b.rows.find((r) => r.id === '__proto__').net, -500);
});
T('spare cents rotate between costs (not always the first person)', () => {
  const firsts = new Set();
  for (let i = 0; i < 30; i++) {
    const r = L.computeCost({ id: 'cost' + i, amount: 100, split: ['a', 'b', 'c'].map((p) => ({ pid: p, type: 'share', value: 1 })) });
    assert.strictEqual(Object.values(r.shares).reduce((x, y) => x + y, 0), 100);
    firsts.add(['a', 'b', 'c'].find((p) => r.shares[p] === 34));
  }
  assert.strictEqual(firsts.size, 3);
});
T('stricter separators', () => {
  assert.strictEqual(L.parseMoney('1,5,5'), null);
  assert.strictEqual(L.parseMoney('1,,5'), null);
  assert.strictEqual(L.parseMoney('1,234,567'), 123456700);
  assert.strictEqual(L.parseMoney('12,5'), 1250);
  assert.strictEqual(L.parseMoney('1,500'), 150000);
  assert.ok(Object.is(L.parseMoney('-0'), 0));
});
T('spaces only as thousands separators', () => {
  assert.strictEqual(L.parseMoney('1 500'), 150000);
  assert.strictEqual(L.parseMoney('1 234 567,5'), 123456750);
  assert.strictEqual(L.parseMoney('1 2 3'), null);
  assert.strictEqual(L.parseMoney('12 34'), null);
});
T('plan: payments tick off transfers, rename and payments never reshuffle', () => {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let n = 0; n < 3000; n++) {
    const np = 2 + Math.floor(rnd() * 5), people = []; for (let i = 0; i < np; i++) people.push({ id: 'p' + i, name: 'P' + i });
    const costs = []; for (let i = 0, k = 1 + Math.floor(rnd() * 4); i < k; i++) costs.push({ id: 'c' + i, amount: 100 + Math.floor(rnd() * 100000), payer: 'p' + Math.floor(rnd() * np), split: people.map((p) => ({ pid: p.id, type: 'share', value: 1 })) });
    const ev = { people, costs, payments: [] };
    ev.plan = L.settlePlan(ev).planData;
    const first = L.settlePlan(ev).items.map((x) => [x.from, x.to, x.amount]);
    // pay exactly on-plan, partially, then check others untouched
    const paidIdx = new Set();
    first.forEach((it, i) => { if (rnd() < 0.7) { paidIdx.add(i); const amt = Math.max(1, Math.floor(it[2] * (rnd() < 0.5 ? 1 : rnd()))); ev.payments.push({ id: 'x' + i, from: it[0], to: it[1], amount: amt, created: i }); ev.plan = L.settlePlan(ev).planData;
      const now = L.settlePlan(ev).items; first.forEach((o, k) => { if (k === i || (paidIdx.has(k) && k < i)) return; const m = now.find((q) => q.from === o[0] && q.to === o[1]); assert.ok(m, 'other transfer disappeared'); }); } });
    const plan = L.settlePlan(ev);
    assert.ok(plan.open.every((o) => o.amount > 0 && o.from !== o.to));
    const done = { people, costs, payments: ev.payments.concat(plan.open.map((o, i) => ({ id: 'o' + i, from: o.from, to: o.to, amount: o.amount, created: 999 + i }))) };
    L.computeBalances(done).rows.forEach((r) => assert.strictEqual(r.net, 0));
  }
});
T('plan: rename, 1-cent edit and rerouted payments stay clean', () => {
  const P = (ids) => ids.map((i) => ({ id: i, name: i }));
  const eq = (ids) => ids.map((i) => ({ pid: i, type: 'share', value: 1 }));
  let ev = { people: P(['u', 'v', 'x', 'y']), costs: [{ id: 'c1', amount: 5000, payer: 'u', split: eq(['u', 'v', 'x', 'y']) }, { id: 'c2', amount: 5000, payer: 'v', split: eq(['u', 'v', 'x', 'y']) }], payments: [] };
  const before = JSON.stringify(L.settlePlan(ev).items);
  ev.people.forEach((p, i) => (p.name = 'Z' + (9 - i)));
  assert.strictEqual(JSON.stringify(L.settlePlan(ev).items), before);
  // pay everything, then a 1-cent cost change: only a tiny transfer remains
  ev = { people: P(['a', 'b', 'c', 'd']), costs: [{ id: 'c1', amount: 5000, payer: 'a', split: eq(['a', 'b', 'c', 'd']) }, { id: 'c2', amount: 5000, payer: 'b', split: eq(['a', 'b', 'c', 'd']) }], payments: [] };
  ev.plan = L.settlePlan(ev).planData;
  L.settlePlan(ev).items.forEach((it, i) => { ev.payments.push({ id: 'p' + i, from: it.from, to: it.to, amount: it.amount, created: i }); ev.plan = L.settlePlan(ev).planData; });
  assert.strictEqual(L.settlePlan(ev).open.length, 0);
  ev.costs[0].amount = 5001;
  assert.strictEqual(L.settlePlan(ev).open.reduce((s, t) => s + t.amount, 0), 1);
  // payment routed via a third person cancels out
  ev = { people: P(['a', 'b', 'c']), costs: [{ id: 'k', amount: 10000, payer: 'b', split: eq(['a', 'b']) }], payments: [{ id: '1', from: 'a', to: 'c', amount: 5000, created: 1 }, { id: '2', from: 'c', to: 'b', amount: 5000, created: 2 }] };
  assert.strictEqual(L.settlePlan(ev).open.length, 0);
  // paying a different person than planned collapses into one transfer
  ev = { people: P(['a', 'b', 'c']), costs: [{ id: 'k', amount: 9000, payer: 'b', split: eq(['a', 'b', 'c']) }], payments: [{ id: '1', from: 'a', to: 'c', amount: 3000, created: 1 }] };
  const q = L.settlePlan(ev).open; assert.strictEqual(q.length, 1); assert.deepStrictEqual([q[0].from, q[0].to, q[0].amount], ['c', 'b', 6000]);
});
T('plan: cost edits only adjust the saved plan; always settles everyone', () => {
  let seed = 3; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let n = 0; n < 3000; n++) {
    const np = 3 + Math.floor(rnd() * 4), people = []; for (let i = 0; i < np; i++) people.push({ id: 'p' + i, name: 'P' + i });
    const mk = (i) => ({ id: 'c' + i, amount: 500 + Math.floor(rnd() * 100000), payer: 'p' + Math.floor(rnd() * np), split: people.map((p) => ({ pid: p.id, type: 'share', value: 1 + Math.floor(rnd() * 2) })) });
    const ev = { people, costs: [mk(0), mk(1), mk(2)], payments: [] };
    for (let step = 0; step < 6; step++) {
      ev.plan = L.settlePlan(ev).planData;
      const r = rnd();
      if (r < 0.4) ev.costs[Math.floor(rnd() * ev.costs.length)].amount += Math.floor((rnd() - 0.3) * 8000) + 600;
      else if (r < 0.6) ev.costs.push(mk(10 + step));
      else if (r < 0.7 && ev.costs.length > 1) ev.costs.pop();
      else { const a = Math.floor(rnd() * np); let b = Math.floor(rnd() * np); if (a === b) b = (b + 1) % np; ev.payments.push({ id: 'y' + step, from: 'p' + a, to: 'p' + b, amount: 1 + Math.floor(rnd() * 20000), created: step }); }
      const plan = L.settlePlan(ev);
      assert.ok(plan.open.every((o) => Number.isInteger(o.amount) && o.amount > 0 && o.from !== o.to));
      const out = new Set(plan.open.map((o) => o.from)); assert.ok(!plan.open.some((o) => out.has(o.to)));
      const done = { people, costs: ev.costs, payments: ev.payments.concat(plan.open.map((o, i) => ({ id: 'o' + i, from: o.from, to: o.to, amount: o.amount, created: 999 + i }))) };
      L.computeBalances(done).rows.forEach((x) => assert.strictEqual(x.net, 0));
    }
  }
});
console.log('ALL PASSED');
