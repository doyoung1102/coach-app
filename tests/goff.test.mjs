// 그룹 휴강: 희망자 보강 / 휴강 할인 (docs/spec/goff.md)
import test from 'node:test'; import assert from 'node:assert/strict';
import * as L from '../logic.js'; import * as RL from '../rule.js'; import * as Y from '../sync.js';
const W = n => RL.addDays('2027-03-03', 7 * n), j = x => JSON.parse(JSON.stringify(x));
const seed = (n = 5, first = 160000) => {
  const S = { v: 1, members: [], slots: [{ id: 'gs', gid: 'g1', day: 3, time: '20:00', dur: 50 }], lessons: [...Array(16)].map((_, i) => ({ id: 'g' + i, gid: 'g1', date: W(i), time: '20:00', dur: 50, status: 'plan' })), payments: [], discounts: [], hist: [], gen: ['2027-03', '2027-04', '2027-05', '2027-06'],
    products: [{ k: 'pg', n: '그룹 4회', c: 4, f: 160000, type: 'group' }], groups: [{ id: 'g1', name: '반', people: [...Array(n)].map((_, i) => ({ id: 'p' + (i + 1), name: '가' + i, since: W(0), total: 0, base: 0, abs: [], mk: [] })) }] };
  RL.setRule(S, { ...RL.DEF }, 1000); S.rule.was = []; if (first) for (const p of P(S)) L.gPay(S, S.groups[0], p, { plan: 'pg', how: '카드', amt: first, c: 4, today: W(0), now: 2000, back: true }); return S;
};
const G = S => S.groups[0], P = S => G(S).people, l = (S, i) => S.lessons.find(x => x.id === (typeof i === 'number' ? 'g' + i : i)), left = (S, i = 0) => L.gLeft(S, G(S), P(S)[i]), day = (S, i = 0, t = W(0)) => RL.gPayDay(S, G(S), P(S)[i], t);
const ok = (S, i) => L.applyStatus(S, l(S, i), 'ok', undefined, { now: 3000 + i });
const rain = (S, i, t = W(i), now = 5000 + i) => { const x = l(S, i), w = RL.goffWho(S, x); L.applyStatus(S, x, 'off', '날씨', { now }); RL.markGoff(S, x, w, t, now); return x; };
const yes = (S, i, ks) => ks.forEach((k, n) => RL.setGWant(l(S, i), k, 'y', 'm', 6000 + n)), go = (S, i, o = {}) => { const x = l(S, i), r = {}; for (const y of RL.goffPlan(S, x, RL.addDays(x.gf.by, 1)).rows) r[y.k] = o[y.k] ?? (y.to === 'mk' ? 'mk' : y.amt); return RL.goffDo(S, x, r, { now: Date.parse(W(i) + 'T12:00:00Z') }); };
const book = (S, id, d, who) => { const x = { id, gid: 'g1', date: d, time: '10:00', dur: 50, status: 'plan', who }; S.lessons.push(x); return x; };
const renew = (S, i = 0, f = 160000, t = W(4)) => { const p = P(S)[i], ds = RL.gFit(RL.gDcs(S, G(S), p), f); return L.gPay(S, G(S), p, { plan: 'pg', how: '카드', amt: f - RL.gSum(ds), c: 4, today: t, now: 9e4, back: true, gd: ds }); };

test('그룹 휴강: 켜기 전에는 예전과 같다', () => {
  const S = seed(); delete S.rule.gt; const x = rain(S, 1); assert.equal(x.gf, undefined); assert.equal(left(S), 4); assert.equal(day(S), W(5)); assert.deepEqual(RL.goffViewOf(S, G(S), P(S)[0], W(1)), []); assert.equal(RL.goffState(S, x, W(1)), '');
});
test('그룹 휴강: 답을 기다리는 동안 횟수도 결제일도 그대로', () => {
  const S = seed(); assert.equal(day(S), W(4)); ok(S, 0); const x = rain(S, 1); assert.equal(x.gf.by, RL.addDays(W(1), 3)); assert.equal(left(S), 3); assert.equal(day(S), W(4)); assert.equal(RL.goffState(S, x, x.gf.by), 'wait'); assert.equal(RL.goffState(S, x, RL.addDays(x.gf.by, 1)), 'ready');
});
test('그룹 휴강: 3명 이상 희망하면 희망자만 보강, 나머지는 할인 40,000원', () => {
  const S = seed(); ok(S, 0); rain(S, 1); yes(S, 1, ['p1', 'p2', 'p3']); assert.equal(RL.goffPlan(S, l(S, 1), W(2)).ok, true); assert.ok(go(S, 1));
  assert.deepEqual([left(S, 0), left(S, 3), left(S, 4)], [3, 2, 2]); assert.deepEqual([day(S, 0), day(S, 3)], [W(4), W(4)]); assert.deepEqual(RL.gDcs(S, G(S), P(S)[0]), []); assert.equal(RL.gDcs(S, G(S), P(S)[3])[0].amt, 40000);
  assert.equal(L.gWait(S, G(S), P(S)[0]), 1); assert.equal(L.gWait(S, G(S), P(S)[3]), 0); assert.deepEqual(RL.gNext(S, G(S), P(S)[3]), { amt: 120000, f: 160000, dc: 40000, ds: [W(1)] }); assert.deepEqual(RL.gNext(S, G(S), P(S)[0]), { amt: 160000 });
});
test('그룹 휴강: 3명 미만이면 모두 할인, 재등록에서 한 번만 빠진다', () => {
  const S = seed(); ok(S, 0); rain(S, 1); yes(S, 1, ['p1', 'p2']); assert.ok(go(S, 1)); assert.ok(!go(S, 1)); for (let i = 0; i < 5; i++) { assert.equal(left(S, i), 2); assert.equal(RL.gNext(S, G(S), P(S)[i]).amt, 120000); }
  ok(S, 2); ok(S, 3); assert.equal(left(S), 0); const y = renew(S); assert.equal(y.amt, 120000); assert.equal(left(S), 4); assert.deepEqual(RL.gDcs(S, G(S), P(S)[0]), []); assert.equal(RL.gNext(S, G(S), P(S)[0]).amt, 160000); assert.equal(day(S, 0, W(4)), W(8));
  assert.equal(RL.goffViewOf(S, G(S), P(S)[0], W(1)).length, 0); assert.equal(RL.goffViewOf(S, G(S), P(S)[1], W(9))[0].st, 'dc');   // 이미 뺀 할인은 회원 화면에서 빠진다
  L.gPayDel(S, G(S), P(S)[0], y); assert.equal(RL.gNext(S, G(S), P(S)[0]).amt, 120000);
});
test('그룹 휴강: 할인을 받아 120,000원을 낸 회차에 또 쉬어도 40,000원', () => {
  const S = seed(); ok(S, 0); rain(S, 1); go(S, 1); ok(S, 2); ok(S, 3); renew(S); rain(S, 5); assert.deepEqual(RL.goffUnit(S, G(S), P(S)[0], l(S, 5)), { amt: 40000, base: 160000, c: 4 }); go(S, 5); assert.equal(RL.gNext(S, G(S), P(S)[0]).amt, 120000);
});
test('그룹 휴강: 실제 결제 금액 기준, 10원 단위, 결제 기록이 없으면 모름', () => {
  const S = seed(3, 145000); rain(S, 0); assert.equal(RL.goffPlan(S, l(S, 0), W(1)).rows[0].amt, 36250); const T = seed(3, 0); for (const p of P(T)) p.total = 4; rain(T, 0); const r = RL.goffPlan(T, l(T, 0), W(1)).rows[0]; assert.equal(r.amt, null); assert.equal(r.hint, 40000); assert.equal(go(T, 0), false); assert.equal(l(T, 0).gf.done, undefined);
  const U = seed(3, 100000); for (const x of U.payments) x.c = 3; rain(U, 0); assert.equal(RL.goffPlan(U, l(U, 0), W(1)).rows[0].amt, 33330);
});
test('그룹 휴강: 다음 회차를 이미 결제했으면 결제는 그대로, 그다음 재등록에서 뺀다', () => {
  const S = seed(); L.gPay(S, G(S), P(S)[0], { plan: 'pg', how: '카드', amt: 160000, c: 4, today: W(0), now: 2500, back: true }); rain(S, 1); go(S, 1); assert.equal(left(S), 7); assert.equal(day(S), W(8)); assert.equal(RL.gNext(S, G(S), P(S)[0]).amt, 120000);
});
test('그룹 휴강: 보강에 오면 1회, 안 오면 1회 쓰고 추가 보강·할인은 없다', () => {
  const S = seed(); rain(S, 0); yes(S, 0, ['p1', 'p2', 'p3']); go(S, 0); const x = book(S, 'b1', RL.addDays(W(1), 2), ['p1', 'p2', 'p3']); assert.equal(day(S), W(4)); assert.equal(L.gWait(S, G(S), P(S)[0]), 0); L.gmGo(S, x, ['p1', 'p2'], { now: 7e4 });
  assert.deepEqual(x.gx, ['p3']); for (let i = 0; i < 3; i++) { assert.equal(left(S, i), 3); assert.equal(L.gPend(S, G(S), P(S)[i]), 0); assert.equal(day(S, i), W(4)); } assert.deepEqual(RL.gDcs(S, G(S), P(S)[2]), []); assert.equal(S.hist.filter(e => e.ev === 'gmk').length, 3);
  L.gmGo(S, x, ['p1', 'p2', 'p3'], { now: 7e4 + 1 }); assert.equal(x.gx, undefined); assert.equal(left(S, 2), 3); L.applyStatus(S, x, 'plan', undefined, { now: 7e4 + 2 }); assert.equal(left(S, 2), 4); assert.equal(day(S, 2), W(4));
});
test('그룹 휴강: 예전 결석 보강은 안 와도 차감되지 않는다', () => {
  const S = seed(); ok(S, 0); L.setGAbs(S, G(S), P(S)[0], l(S, 0), 'mk'); const x = book(S, 'b1', RL.addDays(W(1), 2), ['p1', 'p2']); L.setGAbs(S, G(S), P(S)[1], l(S, 0), 'mk'); L.gmGo(S, x, ['p2']); assert.equal(x.gx, undefined); assert.equal(left(S, 0), 4); assert.equal(L.gPend(S, G(S), P(S)[0]), 1);
});
test('그룹 휴강: 미리 불참을 알린 분도 차감 없이 똑같이', () => {
  const S = seed(); L.setGAbs(S, G(S), P(S)[0], l(S, 1), 'cut'); const x = rain(S, 1); assert.ok(x.gf.who.includes('p1')); assert.equal(left(S), 4); assert.equal(day(S), W(4)); go(S, 1); assert.equal(left(S), 3); assert.equal(day(S), W(4)); assert.equal(RL.gDcs(S, G(S), P(S)[0])[0].amt, 40000);
});
test('그룹 휴강: 반을 떠나면 정산 필요, 돌려드리면 사라지고 취소할 수 있다', () => {
  const S = seed(); rain(S, 1); go(S, 1); assert.equal(RL.gSettle(S).length, 0); L.gOut(S, G(S), P(S)[0], W(2)); let z = RL.gSettle(S); assert.equal(z.length, 1); assert.equal(RL.gSum(z[0].ds), 40000);
  assert.ok(RL.setGz(S, l(S, 1), 'p1', W(2))); assert.equal(RL.gSettle(S).length, 0); assert.equal(RL.goffLock(S, l(S, 1)), 'z'); assert.ok(RL.setGz(S, l(S, 1), 'p1', '')); assert.equal(RL.gSettle(S).length, 1); assert.equal(S.hist.filter(e => e.ev === 'gfz').length, 2); for (const e of S.hist) assert.ok(L.histLine(e));
});
test('그룹 휴강: 확정 취소는 처음과 같게, 이미 쓴 것은 못 바꾼다', () => {
  const S = seed(); rain(S, 1); yes(S, 1, ['p1', 'p2', 'p3']); const a = j(l(S, 1)), n = [0, 3].map(i => left(S, i)); go(S, 1); assert.equal(RL.goffLock(S, l(S, 1)), ''); assert.ok(RL.goffUndo(S, l(S, 1))); assert.deepEqual(j(l(S, 1)), a); assert.deepEqual([0, 3].map(i => left(S, i)), n); assert.equal(S.hist.filter(e => e.ev === 'goff').length, 10);
  go(S, 1); const x = book(S, 'b1', RL.addDays(W(2), 2), ['p1', 'p2']); assert.equal(RL.goffLock(S, l(S, 1)), 'book'); L.gmGo(S, x, ['p1', 'p2']); assert.equal(RL.goffLock(S, l(S, 1)), 'mk'); assert.equal(RL.goffUndo(S, l(S, 1)), false);
  const T = seed(); rain(T, 1); go(T, 1); renew(T); assert.equal(RL.goffLock(T, l(T, 1)), 'pay');
});
test('그룹 휴강: 예전부터 있던 반원은 산 횟수를 다 쓴 다음부터', () => {
  const S = seed(3, 0); for (const p of P(S)) p.total = 4; S.rule.was = P(S).map(p => RL.gKey(G(S), p)); assert.equal(rain(S, 1).gf, undefined); assert.equal(day(S), W(5)); L.gPay(S, G(S), P(S)[0], { plan: 'pg', how: '카드', amt: 160000, c: 4, today: W(2), now: 8000, back: true }); assert.deepEqual(RL.goffWho(S, l(S, 6)), ['p1', 'p2', 'p3']); assert.deepEqual(RL.goffWho(S, l(S, 3)), []);
});
test('그룹 휴강: 회원 답 옮기기와 회원 화면 칸', () => {
  const S = seed(), x = rain(S, 1), a = (k, w, t, o) => ({ mid: 'g:g1:' + k, lid: 'g1', d: W(1), w, at: new Date(t).toISOString(), ...o }), v = (i, t = W(1)) => RL.goffViewOf(S, G(S), P(S)[i], t)[0];
  assert.deepEqual(v(0), { g: true, id: 'g1', d: W(1), t: '20:00', st: 'wait', w: '', wt: 5001, by: x.gf.by, ask: true, min: 3, ea: 40000 });
  assert.equal(RL.takeGoffs(S, [a('p1', 'y', 6000), a('p2', 'y', 6000), a('p3', 'y', 6000), a('p4', 'n', 6000), a('p9', 'y', 6000), a('p5', 'y', 4000), a('p5', 'y', 6000, { d: W(2) })]).length, 4); assert.equal(x.gf.a.p5, undefined);
  assert.equal(v(0).w, 'y'); go(S, 1); assert.equal(v(0).st, 'want'); assert.equal(v(0).ask, false); assert.deepEqual([v(3).st, v(3).amt], ['dc', 40000]); assert.equal(RL.takeGoffs(S, [a('p1', 'n', 9e12)]).length, 0);
  book(S, 'b1', RL.addDays(W(2), 2), ['p1', 'p2', 'p3']); assert.deepEqual([v(0).st, v(0).mt.d], ['mk', RL.addDays(W(2), 2)]); assert.ok(!JSON.stringify(v(0)).includes('p2')); assert.equal(RL.takeOffs(S, [a('p1', 'y', 9e12)]).length, 0);
});
test('그룹 휴강: 다음 회차 수업을 미리 휴강해도 결제일은 그대로', () => {
  const S = seed(); for (const i of [0, 1, 2]) ok(S, i); assert.equal(day(S, 0, W(2)), W(4)); rain(S, 5, W(2)); assert.equal(day(S, 0, W(2)), W(4)); go(S, 5); assert.equal(day(S, 0, W(2)), W(4)); assert.equal(day(S, 0, W(2)), W(4));
  const Q = j(S); ok(Q, 3); L.gOut(Q, G(Q), P(Q)[0], W(4)); assert.deepEqual(RL.gSettle(Q), []);                       // 받지 않은 회차의 할인은 돌려드리지 않는다
  ok(S, 3); const y = renew(S); assert.equal(y.amt, 120000); assert.equal(day(S, 0, W(4)), W(8)); const T = seed(); rain(T, 4, W(0)); assert.equal(day(T), W(5)); yes(T, 4, ['p1', 'p2', 'p3']); go(T, 4); assert.equal(day(T), W(5)); assert.equal(day(T, 3), W(5));
  const U = seed(); ok(U, 0); rain(U, 2, W(0)); assert.equal(day(U), W(4)); go(U, 2); assert.equal(day(U), W(4));
});
test('그룹 휴강: 결제 예정을 적어 두었으면 할인은 그다음 결제에서', () => {
  const S = seed(); for (const i of [0, 1, 2]) ok(S, i); L.gPay(S, G(S), P(S)[0], { plan: 'pg', how: '미지정', amt: 160000, c: 4, today: W(2), now: 8000, back: true, un: true, dueOn: W(4) }); rain(S, 3); assert.equal(RL.goffViewOf(S, G(S), P(S)[0], W(3))[0].nx, true); go(S, 3); const v = RL.goffViewOf(S, G(S), P(S)[0], W(3))[0]; assert.deepEqual([v.st, v.nx], ['dc', true]); assert.equal(RL.goffViewOf(S, G(S), P(S)[1], W(3))[0].nx, undefined); assert.deepEqual(RL.gNext(S, G(S), P(S)[0]), { amt: 160000 });
});
test('그룹 휴강: 할인을 뺀 결제 예정을 남기고 떠나면 지우라고 알리고, 지우면 정산 필요', () => {
  const S = seed(); ok(S, 0); ok(S, 1); rain(S, 2); go(S, 2); const p = P(S)[0], y = L.gPay(S, G(S), p, { plan: 'pg', how: '미지정', amt: 120000, c: 4, today: W(3), now: 9e4, back: true, un: true, dueOn: W(4), gd: RL.gDcs(S, G(S), p) }); assert.deepEqual(RL.gUnOut(S), []);
  L.gOut(S, G(S), p, W(3)); assert.equal(RL.gUnOut(S)[0].x, y); assert.ok(L.gPayDel(S, G(S), p, y)); assert.deepEqual(RL.gUnOut(S), []); assert.equal(RL.gSum(RL.gSettle(S)[0].ds), 40000);
});
test('두 기기: 돌려드린 기록은 확정 취소와 겹쳐도 남고, 휴강을 되돌린 것과 겹치면 묻는다', () => {
  const B = seed(); rain(B, 1); go(B, 1); L.gOut(B, G(B), P(B)[0], W(2));
  for (const f of [0, 1]) { const A = j(B), Z = j(B); RL.goffUndo(A, l(A, 1)); RL.setGz(Z, l(Z, 1), 'p1', W(2)); const r = f ? Y.merge(j(B), A, Z) : Y.merge(j(B), Z, A); assert.equal(l(r.data, 1).gf.z.p1, W(2)); assert.equal(RL.goffLock(r.data, l(r.data, 1)), 'z'); L.applyStatus(A, l(A, 1), 'plan'); assert.equal((f ? Y.merge(j(B), A, Z) : Y.merge(j(B), Z, A)).conflicts.length, 1); }
});
test('두 기기: 서로 다른 반원의 답은 모두, 확정과 답·취소가 겹쳐도 한 번만', () => {
  const B = seed(); rain(B, 1); const sy = (f, h) => { const A = j(B), Z = j(B); f(A); h(Z); A.savedAt = 1; Z.savedAt = 2; return [Y.merge(j(B), A, Z), Y.merge(j(B), Z, A)]; }, w = (k, v, t) => S => RL.setGWant(l(S, 1), k, v, 'c', t);
  for (const r of sy(w('p1', 'y', 6000), w('p2', 'y', 6001))) { assert.equal(r.conflicts.length, 0); assert.deepEqual(Object.keys(l(r.data, 1).gf.a).sort(), ['p1', 'p2']); }
  for (const r of sy(w('p1', 'y', 6000), w('p1', 'n', 6001))) assert.equal(l(r.data, 1).gf.a.p1.w, 'n');
  for (const r of sy(S => go(S, 1), S => ok(S, 0))) { assert.equal(r.conflicts.length, 0); assert.equal(left(r.data), 2); assert.equal(day(r.data), W(4)); }
  for (const r of sy(S => go(S, 1), S => go(S, 1))) assert.equal(left(r.data), 3);
  const C = j(B); go(C, 1); for (const f of [0, 1]) { const A = j(C), Z = j(C); RL.goffUndo(A, l(A, 1)); ok(Z, 0); A.savedAt = 1; Z.savedAt = 2; const r = f ? Y.merge(j(C), A, Z) : Y.merge(j(C), Z, A); assert.equal(l(r.data, 1).gf.done, undefined); assert.equal(left(r.data), 3); }
  for (const f of [0, 1]) { const A = j(C), Z = j(C); RL.goffUndo(A, l(A, 1)); renew(Z); A.savedAt = 1; Z.savedAt = 2; const r = f ? Y.merge(j(C), A, Z) : Y.merge(j(C), Z, A); assert.equal(RL.gOdd(r.data).length, 1); }
  assert.equal(RL.gOdd(C).length, 0); renew(C); assert.equal(RL.gOdd(C).length, 0);
});
