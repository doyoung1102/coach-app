import test from 'node:test'; import assert from 'node:assert/strict';
import * as RL from '../rule.js'; import * as L from '../logic.js'; import * as Y from '../sync.js'; import * as T from '../team.js';
const j = x => JSON.parse(JSON.stringify(x)), W = n => RL.addDays('2027-03-03', 7 * n);            // 매주 수요일. W(0) = 3/3
const les = (i, st = 'plan', x = {}) => ({ id: 'l' + i, mid: 'm1', date: W(i), time: '19:00', dur: 30, status: st, slotId: 's1', ...x });
// 4회권, 3/3 시작. 3·4월 레슨이 만들어져 있음(8번)
const seed = (o = {}) => ({ v: 1, members: [{ id: 'm1', name: '가', type: '1:1', plan: 'p1', total: 4, base: 0, since: W(0), rest: '', notes: [], ...o.m }], slots: [{ id: 's1', mid: 'm1', day: 3, time: '19:00', dur: 30 }],
  lessons: [...Array(9)].map((_, i) => les(i)), payments: [{ id: 'q0', mid: 'm1', date: W(0), start: W(0), amt: 180000, plan: 'p1', how: '카드', disc: '친구' }], discounts: [{ n: '친구', v: 10 }],
  products: [{ k: 'p1', n: '평일 1:1 · 4회', c: 4, f: 200000, type: 'regular' }], groups: [], hist: [], gen: ['2027-03', '2027-04'], ...o.s });
const on = (S, was = []) => { S.rule = { ...RL.clean({}), at: 1000, was }; return S; };
const l = (S, i) => S.lessons.find(x => x.id === 'l' + i), M = S => S.members[0];
const miss = (S, i, today, o) => { const x = l(S, i), r = RL.check(S, M(S), x, today); L.processLesson(S, x, 'miss', '회원', { now: 2000 + i, today }); RL.mark(x, r, o); return r; };
const ok = (S, i, now = 3000 + i) => L.processLesson(S, l(S, i), 'ok', undefined, { now, today: l(S, i).date });
const book = (S, i, date) => { const k = { id: 'k' + i, mid: 'm1', date, time: '10:00', dur: 30, status: 'plan', kind: 'makeup', ref: 'l' + i }; S.lessons.push(k); l(S, i).mkId = k.id; return k; };
const pre = (S, now) => { const p = L.recordPrepay(S, M(S), { plan: 'p1', how: '카드', amt: 200000, c: 4, today: W(3), now }); return p; };

test('규칙: 켜기 전에는 아무것도 달라지지 않는다', () => { const S = seed(); assert.equal(RL.check(S, M(S), l(S, 0), W(0)), null); assert.equal(RL.viewOf(S, M(S), W(0)), null); assert.equal(RL.ruleOf(S), null); assert.deepEqual(RL.offViewOf(S, M(S), W(0)), []); });
test('규칙: 다음 결제일은 네 번째 레슨의 다음 레슨 날, 마지막 레슨만 +7일', () => {
  const S = on(seed()); assert.equal(RL.payDay(S, M(S), W(0)), W(4));
  assert.deepEqual(RL.check(S, M(S), l(S, 1), W(0)), { n: 1, used: 0, left: 1, by: RL.addDays(W(4), -1), last: false, over: '', next: false });
  const z = RL.check(S, M(S), l(S, 3), W(0)); assert.equal(z.last, true); assert.equal(z.by, RL.addDays(W(4), 7));
  const n = RL.check(S, M(S), l(S, 5), W(0)); assert.equal(n.next, true); assert.equal(n.by, RL.addDays(W(8), -1));   // 다음 회차 레슨
});
test('규칙: 회원 사정으로 쉬어도 결제일은 그대로, 두 번째는 횟수 넘김', () => {
  const S = on(seed()); ok(S, 0); miss(S, 1, W(0)); assert.equal(RL.payDay(S, M(S), W(1)), W(4)); assert.equal(L.leftRaw(S, M(S)), 3);
  const r = RL.check(S, M(S), l(S, 2), W(1)); assert.equal(r.over, 'cnt'); assert.equal(r.left, 0);
  assert.equal(RL.check(S, M(S), l(S, 4), W(1)).left, 1);                                        // 다음 회차는 새로 1회
  book(S, 1, RL.addDays(W(2), 2)); assert.equal(RL.payDay(S, M(S), W(1)), W(4));
  assert.deepEqual(RL.round(S, M(S), W(1)), { n: 1, left: 0, by: RL.addDays(W(4), -1) });
});
test('규칙: 시간 변경도 1회. 결제일은 처음 날짜로 센다', () => {
  const S = on(seed()), x = l(S, 3); L.moveLesson(S, x, RL.addDays(W(4), 2), '19:00', { now: 5, via: 'req' }); RL.mark(x, { by: '' }, { mv: 1 });
  assert.equal(RL.payDay(S, M(S), W(0)), W(4)); assert.equal(RL.check(S, M(S), l(S, 2), W(0)).over, 'cnt');
});
test('규칙: 회차가 넘어간 보강 — 모두 합쳐 8번 하고, 다음 결제일도 안 밀린다', () => {
  const S = on(seed()); ok(S, 0); ok(S, 1); ok(S, 2); miss(S, 3, W(2)); pre(S, 90000);
  ok(S, 4); assert.equal(L.leftRaw(S, M(S)), 0);                                                   // 네 번째 값으로 4/7 레슨을 함
  ok(S, 5); assert.equal(M(S).since, W(5)); assert.equal(L.leftRaw(S, M(S)), 3);                    // 자동 시작
  assert.equal(RL.payDay(S, M(S), W(5)), W(8)); const k = book(S, 3, RL.addDays(W(5), 1)); assert.equal(RL.payDay(S, M(S), W(5)), W(8));
  L.processLesson(S, k, 'ok', undefined, { now: 9000, today: k.date }); assert.equal(L.leftRaw(S, M(S)), 2); assert.equal(RL.payDay(S, M(S), W(5)), W(8));
  miss(S, 6, W(5)); assert.equal(RL.check(S, M(S), l(S, 7), W(5)).over, 'cnt');
  assert.equal(RL.payDay(S, M(S), W(5)), W(8));
});
test('규칙: 회차 첫 레슨을 쉰 것도 그 회차로 센다 (지난 회차 보강이 밀려 있어도)', () => {
  const S = on(seed()); ok(S, 0); ok(S, 1); ok(S, 2); miss(S, 3, W(2)); pre(S, 90000); miss(S, 4, W(3)); assert.equal(l(S, 4).mr.u, 1);
  ok(S, 5); ok(S, 6); assert.equal(M(S).since, W(6)); assert.equal(RL.check(S, M(S), l(S, 7), W(6)).over, 'cnt'); assert.equal(RL.payDay(S, M(S), W(6)), W(8));
});
test('규칙: 기한이 지나 차감 — 회차가 넘어갔으면 지금 회차에서 1회, 되돌리면 그대로', () => {
  const S = on(seed()); ok(S, 0); ok(S, 1); ok(S, 2); miss(S, 3, W(2)); pre(S, 90000); ok(S, 4); ok(S, 5);
  const x = l(S, 3); assert.ok(RL.lateMk(x, RL.addDays(W(4), 8))); assert.ok(!RL.lateMk(x, RL.addDays(W(4), 7)));
  const p = L.cutMiss(S, x, { now: 9999 }); assert.equal(L.leftRaw(S, M(S)), 2); assert.equal(x.status, 'noshow'); assert.equal(S.hist.at(-1).l1, 2); assert.equal(RL.payDay(S, M(S), W(5)), W(8));
  L.restoreLesson(S, x, p); assert.equal(L.leftRaw(S, M(S)), 3); assert.equal(x.chg, undefined); assert.ok(x.mr);
  L.cutMiss(S, x); L.setSince(S, M(S), RL.addDays(W(5), -1)); assert.equal(L.leftRaw(S, M(S)), 2);        // 시작일을 고쳐도 차감은 남는다
});
test('규칙: 원래 회원은 다음에 결제한 회차부터', () => {
  const S = on(seed(), ['m1']); assert.equal(RL.onNow(S, M(S)), false); assert.equal(RL.check(S, M(S), l(S, 1), W(0)), null); assert.equal(RL.check(S, M(S), l(S, 4), W(0)).left, 1);
  for (let i = 0; i < 4; i++) ok(S, i); pre(S, 90000); ok(S, 4); assert.equal(RL.onNow(S, M(S)), true); assert.equal(RL.check(S, M(S), l(S, 5), W(4)).left, 1);
  const B = seed(); L.recordPrepay(B, M(B), { plan: 'p1', how: '카드', amt: 1, c: 4, today: W(0), now: 500 }); on(B, ['m1']); for (let i = 0; i < 5; i++) ok(B, i);
  assert.equal(M(B).since, W(4)); assert.equal(RL.onNow(B, M(B)), false);                        // 켜기 전에 미리 결제한 회차는 예전 방식
});
test('규칙: 재등록을 되돌리면 적용도 되돌아간다', () => {
  const S = on(seed(), ['m1']); for (let i = 0; i < 4; i++) ok(S, i); const t = L.startRenew(S, M(S), { p: { k: 'p1', c: 4 }, how: '카드', amt: 1, today: W(4), now: 80000 });
  assert.equal(RL.onNow(S, M(S)), true); L.undoRenew(S, t, { now: 80001 }); assert.equal(RL.onNow(S, M(S)), false);
});
test('규칙: 나눈 2:1의 둘째 분도 원래 회원으로 본다', () => {
  const S = seed({ m: { type: '2:1', name: '가·나' } }); on(S, ['m1']); const [a, b] = T.split(S, M(S), [{ name: '가' }, { name: '나' }], { today: W(0), now: 5000 }); assert.equal(RL.onNow(S, a), false); assert.equal(RL.onNow(S, b), false);
});
test('규칙: 예외로 보강은 기한이 없고 횟수에 안 센다. 쓰던 1회는 그대로', () => {
  const S = on(seed()); miss(S, 0, W(0)); const r = RL.check(S, M(S), l(S, 1), W(0)); L.processLesson(S, l(S, 1), 'miss', '회원', { now: 7, today: W(0) }); RL.mark(l(S, 1), r, { x: 1 }); assert.deepEqual(l(S, 1).mr, { by: RL.addDays(W(4), -1), x: 1 });
  assert.ok(!RL.lateMk(l(S, 1), '2028-01-01')); RL.mark(l(S, 0), { by: '2027-03-30' }, { x: 1 }); assert.equal(l(S, 0).mr.u, 1);
});
test('규칙: 금액은 지난번 할인을 이어서, 결제 예정이 있으면 그 금액', () => { const S = on(seed()); assert.equal(RL.payAmt(S, M(S)), 180000); S.payments.push({ id: 'u', mid: 'm1', un: true, amt: 150000, date: W(4) }); assert.equal(RL.payAmt(S, M(S)), 150000); });
test('규칙: 결제 예정일을 적으면 기한도 따라간다', () => { const S = on(seed()); M(S).due = true; M(S).dueOn = '2027-04-10'; assert.equal(RL.check(S, M(S), l(S, 1), W(0)).by, '2027-04-09'); });
test('규칙: 레슨을 아직 안 만든 달은 고정 시간으로 센다', () => { const S = on(seed()); S.lessons = S.lessons.filter(x => x.date < '2027-04'); S.gen = ['2027-03']; ok(S, 0); ok(S, 1); S.members[0].total = 8; assert.equal(RL.payDay(S, M(S), W(2)), W(8)); S.slots = []; assert.equal(RL.payDay(S, M(S), W(2)), ''); assert.equal(RL.check(S, M(S), l(S, 3), W(2)).by, ''); });

const G = () => { const S = seed({ s: { lessons: [], slots: [{ id: 'gs', gid: 'g1', day: 3, time: '20:00', dur: 50 }] } }); S.members = []; S.groups = [{ id: 'g1', name: '반', people: [{ id: 'p1', name: '가', since: W(0), total: 4, base: 0 }] }]; S.lessons = [...Array(9)].map((_, i) => ({ id: 'g' + i, gid: 'g1', date: W(i), time: '20:00', dur: 50, status: 'plan' })); S.payments = []; return S; };
test('규칙: 그룹 불참은 보강 없이 1회 차감, 되돌리면 그대로', () => {
  const S = on(G()), g = S.groups[0], p = g.people[0], x = S.lessons[0]; assert.equal(RL.gHow(S, g, p, x.date), 'cut'); assert.equal(RL.gPayDay(S, g, p, W(0)), W(4));
  L.setGAbs(S, g, p, x, 'cut'); L.applyStatus(S, x, 'ok'); assert.equal(L.gLeft(S, g, p), 3); assert.equal(L.gPend(S, g, p), 0); assert.equal(RL.gPayDay(S, g, p, W(0)), W(4));
  L.setGAbs(S, g, p, x, 'mk'); assert.equal(L.gLeft(S, g, p), 4); assert.equal(L.gPend(S, g, p), 1); L.setGAbs(S, g, p, x, ''); assert.equal(L.gLeft(S, g, p), 3); assert.equal(p.cut, undefined);
  S.rule.gmk = true; assert.equal(RL.gHow(S, g, p, x.date), 'mk');
});
test('규칙: 원래 반원은 산 횟수를 다 쓴 다음 수업부터', () => { const S = on(G(), ['g:g1:p1']), g = S.groups[0], p = g.people[0]; assert.deepEqual([3, 4].map(i => RL.gHow(S, g, p, W(i))), ['mk', 'cut']); L.setGAbs(S, g, p, S.lessons[1], 'mk'); assert.deepEqual([4, 5].map(i => RL.gHow(S, g, p, W(i))), ['mk', 'cut']); });

// ---------- 두 기기 합치기 ----------
const sy = (B, a, b) => { const m = j(B), t = j(B); a(m); b(t); m.savedAt = 5e4; t.savedAt = 6e4; const o = { B, M: m, T: t }; return Y.merge(j(B), m, t); };
test('규칙: 한쪽은 휴강 처리, 다른 쪽은 다른 레슨 진행 → 표시가 남는다', () => { const B = on(seed()); const r = sy(B, S => miss(S, 1, W(0)), S => ok(S, 0)); assert.equal(r.conflicts.length, 0); assert.equal(r.data.lessons.find(x => x.id === 'l1').mr.u, 1); assert.equal(L.leftRaw(r.data, r.data.members[0]), 3); });
test('규칙: 한쪽은 지난 휴강 차감, 다른 쪽은 그대로 → 차감이 한 번만', () => {
  const B = on(seed()); ok(B, 0); ok(B, 1); ok(B, 2); miss(B, 3, W(2)); pre(B, 90000); ok(B, 4); ok(B, 5);
  for (const f of [[S => L.cutMiss(S, l(S, 3), { now: 1e5 }), S => { S.coach = 'x'; }], [S => { S.coach = 'x'; }, S => L.cutMiss(S, l(S, 3), { now: 1e5 })], [S => L.cutMiss(S, l(S, 3), { now: 1e5 }), S => L.cutMiss(S, l(S, 3), { now: 100001 })]]) { const r = sy(B, ...f); assert.equal(L.leftRaw(r.data, r.data.members[0]), 2); assert.equal(r.conflicts.length, 0); assert.equal(r.data.lessons.find(x => x.id === 'l3').mr, undefined); }
});
test('규칙: 그룹 불참을 양쪽에서 적어도 한 번, 한쪽이 지우면 차감도 지워진다', () => {
  const B = on(G()), f = S => L.setGAbs(S, S.groups[0], S.groups[0].people[0], S.lessons[0], 'cut', { now: 7 }), r = sy(B, f, f); assert.deepEqual(r.data.groups[0].people[0].cut, [W(0)]);
  const B2 = j(B); f(B2); const q = sy(B2, S => L.setGAbs(S, S.groups[0], S.groups[0].people[0], S.lessons[0], ''), S => { S.groups[0].name = '새 이름'; }); assert.equal(q.data.groups[0].people[0].cut, undefined); assert.deepEqual(q.data.groups[0].people[0].abs, []);
});

// ---------- 검수에서 찾은 것 (v38) ----------
const shift = (S, i, d) => { const x = l(S, i), r = RL.check(S, M(S), x, W(0)); L.moveLesson(S, x, d, '10:00', { now: 50 + i }); RL.mark(x, r, { mv: 1, x: !!r.over }); return r; };
test('같은 레슨을 또 옮기거나 옮긴 뒤 쉬면 횟수를 넘긴 것으로 본다', () => {
  const S = on(seed()); assert.equal(shift(S, 1, RL.addDays(W(1), 1)).over, ''); const r = RL.check(S, M(S), l(S, 1), W(0));
  assert.equal(r.left, 0); assert.equal(r.over, 'cnt'); assert.equal(RL.round(S, M(S), W(0)).left, 0);
  assert.equal(shift(S, 1, RL.addDays(W(1), 2)).over, 'cnt'); assert.equal(l(S, 1).mr.mv, 1);      // 예외로 옮긴 것은 세지 않는다
});
test('회차당 2회면 같은 레슨을 두 번 옮긴 것은 2회', () => { const S = on(seed()); S.rule.mk = 2; shift(S, 1, RL.addDays(W(1), 1)); assert.equal(shift(S, 1, RL.addDays(W(1), 2)).over, ''); assert.equal(l(S, 1).mr.mv, 2); assert.equal(RL.round(S, M(S), W(0)).left, 0); });
test('회원 사정으로 옮긴 레슨의 날씨 휴강에는 기한이 없고, 쓴 횟수는 남는다', () => {
  const S = on(seed()); shift(S, 1, RL.addDays(W(1), 1)); const x = l(S, 1), p = L.processLesson(S, x, 'off', '날씨', { now: 90, today: W(1) });
  assert.equal(RL.lateMk(x, '2028-01-01'), false); assert.equal(RL.dueMk(x), ''); assert.equal(RL.round(S, M(S), W(0)).left, 0); L.undoProcess(S, x, p); assert.equal(x.mr.mv, 1);
  x.status = 'off'; x.mr = { u: 1, by: '2027-01-01', mv: 1 }; assert.equal(RL.lateMk(x, '2028-01-01'), false);    // 옛 버전 기기가 합쳐 남긴 표시
});
test('옮긴 레슨을 예외로 쉬었다가 되돌리면 옮긴 표시만 남는다', () => { const S = on(seed()); shift(S, 1, RL.addDays(W(1), 1)); const x = l(S, 1), r = RL.check(S, M(S), x, W(0)), p = L.processLesson(S, x, 'miss', '회원', { now: 90, today: W(0) }); RL.mark(x, r, { x: 1 }); assert.ok(x.mr.x && x.mr.mv === 1 && !x.mr.u); L.undoProcess(S, x, p); assert.deepEqual(x.mr, { mv: 1 }); });
test('지난 휴강을 차감한 회차도 시작일을 고칠 수 있고 차감이 따라간다', () => {
  const S = on(seed()); ok(S, 0); ok(S, 1); ok(S, 2); miss(S, 3, W(2)); pre(S, 90000); ok(S, 4); ok(S, 5);
  const x = l(S, 3); assert.ok(!L.inCur(M(S), x)); L.cutMiss(S, x, { now: 1e5 }); const n = L.leftRaw(S, M(S)), r = L.setSince(S, M(S), RL.addDays(M(S).since, -1), { now: 2e5 });
  assert.equal(r.err, undefined); assert.equal(x.chg, M(S).since); assert.equal(L.leftRaw(S, M(S)), n);
});
test('두 기기: 한쪽은 새 회차 시작, 다른 쪽은 지난 휴강을 횟수 차감 → 어느 순서로 합쳐도 1회가 빠진다', () => {
  const B = on(seed()); ok(B, 0); ok(B, 1); ok(B, 2); miss(B, 3, W(3)); pre(B, 90000); ok(B, 4); assert.equal(L.leftRaw(B, M(B)), 0);
  for (const cutAt of [150000, 300000]) for (const undo of [0, 1]) for (const flip of [0, 1]) {
    const A = j(B), Z = j(B); ok(A, 5, 200000); const x = l(Z, 3), p = L.cutMiss(Z, x, { now: cutAt }); if (undo) L.restoreLesson(Z, x, p, { now: cutAt + 5 });
    A.savedAt = 1; Z.savedAt = 2; const r = flip ? Y.merge(j(B), Z, A) : Y.merge(j(B), A, Z), d = r.data, y = l(d, 3);
    assert.equal(r.conflicts.length, 0); assert.equal(L.leftRaw(d, M(d)), undo ? 3 : 2, JSON.stringify([cutAt, undo, flip])); assert.equal(y.status, undo ? 'miss' : 'noshow'); if (undo) assert.equal(y.mr?.u, 1); else assert.ok(!y.mr);
  }
});

// ---------- 날씨·공휴일·코치 사정 휴강 (v39, docs/spec/off.md) ----------
const on2 = (S, was = []) => { on(S, was); S.rule.ot = 1000; return S; };
const rain = (S, i, today = W(0), why = '날씨') => { const x = l(S, i), fit = RL.offFits(S, x, today), p = L.processLesson(S, x, 'off', why, { now: 7000 + i, today }); if (fit) RL.markOff(S, x, today, 7000 + i); return p; };
test('휴강: 확인하고 켜기 전에는 예전과 같다', () => { const S = on(seed()); rain(S, 1); assert.equal(l(S, 1).of, undefined); assert.equal(RL.offState(S, l(S, 1), W(0)), ''); assert.ok(RL.wantMk(S, l(S, 1), W(0))); assert.deepEqual(RL.offViewOf(S, M(S), W(0)), []); });
test('휴강: 차감 없이 결제일과 마지막 레슨일이 한 번 뒤로, 회원 사정 횟수는 그대로', () => {
  const S = on2(seed()); rain(S, 1); const x = l(S, 1); assert.equal(L.leftRaw(S, M(S)), 4); assert.equal(RL.round(S, M(S), W(0)).left, 1);
  assert.deepEqual(RL.offDays(S, x, W(0)), { p0: W(4), p1: W(5), e0: W(3), e1: W(4) }); assert.equal(RL.payDay(S, M(S), W(0)), W(5));
  assert.equal(x.of.by, RL.addDays(W(0), 3)); assert.equal(RL.offState(S, x, W(0)), 'wait'); assert.ok(!RL.wantMk(S, x, W(0)));
  assert.equal(RL.offState(S, x, RL.addDays(W(0), 3)), 'wait'); assert.equal(RL.offState(S, x, RL.addDays(W(0), 4)), 'no');
});
test('휴강: 보강을 원하면 보강 대기, 잡으면 결제일이 돌아온다. 지우면 다시 연기', () => {
  const S = on2(seed()); rain(S, 1); const x = l(S, 1); RL.setWant(x, 'y', 'm', 8000); assert.equal(RL.offState(S, x, W(3)), 'want'); assert.ok(RL.wantMk(S, x, W(3)));
  const k = book(S, 1, RL.addDays(W(2), 2)); assert.equal(RL.offState(S, x, W(3)), 'mk'); assert.equal(RL.payDay(S, M(S), W(0)), W(4)); assert.equal(RL.offViewOf(S, M(S), W(0))[0].ask, false);
  S.lessons.splice(S.lessons.indexOf(k), 1); delete x.mkId; assert.equal(RL.payDay(S, M(S), W(0)), W(5));
});
test('휴강: 두 번 쉬면 두 번 뒤로, 되돌리면 그대로', () => {
  const S = on2(seed()), p = rain(S, 1); rain(S, 2); assert.equal(RL.payDay(S, M(S), W(0)), W(6)); assert.deepEqual(RL.offDays(S, l(S, 2), W(0)), { p0: W(5), p1: W(6), e0: W(4), e1: W(5) });
  L.undoProcess(S, l(S, 1), p); assert.equal(l(S, 1).of, undefined); assert.equal(RL.payDay(S, M(S), W(0)), W(5));
});
test('휴강: 다음 회차를 이미 결제했으면 결제일은 말하지 않고 일정만', () => { const S = on2(seed()); ok(S, 0); pre(S, 90000); rain(S, 1); const v = RL.offViewOf(S, M(S), W(0))[0]; assert.equal(v.pre, true); assert.equal(v.p0, ''); assert.equal(v.e0, W(3)); assert.equal(v.e1, W(4)); assert.equal(L.openPrepays(S, M(S)).length, 1); });
test('휴강: 결제 예정일을 직접 적은 회원은 날짜가 안 바뀐다', () => { const S = on2(seed({ m: { due: true, dueOn: '2027-04-02' } })); rain(S, 1); const d = RL.offDays(S, l(S, 1), W(0)); assert.equal(d.p0, d.p1); assert.equal(d.p1, '2027-04-02'); });
test('휴강: 원래 있던 회원은 이번 회차는 예전 방식, 다음 회차부터', () => { const S = on2(seed(), ['m1']); rain(S, 1); assert.equal(l(S, 1).of, undefined); rain(S, 5); assert.ok(l(S, 5).of); });
test('휴강: 보강 레슨이 또 쉬면 다시 묻지 않는다', () => { const S = on2(seed()); miss(S, 1, W(0)); const k = book(S, 1, RL.addDays(W(1), 2)); assert.equal(RL.offFits(S, k, W(1)), false); L.processLesson(S, k, 'off', '날씨', { now: 9, today: W(1) }); assert.ok(RL.wantMk(S, k, W(1))); });
const team3 = () => { const S = on2(seed()); for (const n of [2, 3]) { S.members.push({ ...j(S.members[0]), id: 'm' + n, name: '나' + n }); S.lessons.push(...[...Array(9)].map((_, i) => ({ ...les(i), id: 'l' + i + 'm' + n, mid: 'm' + n, slotId: 's' + n }))); } for (const m of S.members) m.team = 't'; const xs = ['l1', 'l1m2', 'l1m3'].map(id => S.lessons.find(x => x.id === id)); for (const x of xs) { L.processLesson(S, x, 'off', '날씨', { now: 7000, today: W(0) }); RL.markOff(S, x, W(0)); } return [S, xs]; };
test('휴강: 3:1은 모두 원해야 보강', () => {
  const [S, xs] = team3(), st = d => xs.map(x => RL.offState(S, x, d)).join(); RL.setWant(xs[0], 'y', 'm'); RL.setWant(xs[1], 'y', 'm'); assert.equal(st(W(0)), 'wait,wait,wait'); assert.equal(st(W(1)), 'no,no,no');
  RL.setWant(xs[2], 'y', 'c'); assert.equal(st(W(1)), 'want,want,want'); RL.setWant(xs[1], 'n', 'm'); assert.equal(st(W(0)), 'no,no,no'); assert.equal(RL.offViewOf(S, M(S), W(0))[0].tm, true); assert.ok(!JSON.stringify(RL.offViewOf(S, M(S), W(0))).includes('나2'));
});
test('휴강: 회원 답 옮기기. 나중 답이 이기고, 다른 날짜·잡힌 보강은 그대로', () => {
  const S = on2(seed()); rain(S, 1); const x = l(S, 1), a = (w, t, o) => [{ mid: 'm1', lid: 'l1', d: W(1), w, at: new Date(t).toISOString(), ...o }];
  assert.equal(RL.takeOffs(S, a('y', 9000)).length, 1); assert.equal(x.of.w, 'y'); assert.equal(RL.takeOffs(S, a('y', 9000)).length, 0); RL.setWant(x, 'n', 'c', 20000); assert.equal(RL.takeOffs(S, a('y', 9000)).length, 0); assert.equal(x.of.w, 'n');
  assert.equal(RL.takeOffs(S, a('y', 30000, { d: W(2) })).length, 0); assert.equal(RL.takeOffs(S, a('y', 30000, { mid: 'm9' })).length, 0); RL.takeOffs(S, a('y', 30000)); assert.equal(x.of.w, 'y'); book(S, 1, RL.addDays(W(2), 1)); RL.takeOffs(S, a('n', 40000)); assert.equal(x.of.w, 'y');
});
test('휴강: 지난 회차에 쉰 것의 보강은 이번 회차 1회 → 결제일이 한 번 당겨진다', () => {
  const S = on2(seed()); ok(S, 0); rain(S, 1); ok(S, 2); ok(S, 3); ok(S, 4); assert.equal(L.leftRaw(S, M(S)), 0); pre(S, 90000); ok(S, 5); assert.equal(M(S).since, W(5)); const d0 = RL.payDay(S, M(S), W(5)); RL.setWant(l(S, 1), 'y', 'c'); book(S, 1, RL.addDays(W(5), 2)); assert.equal(d0, W(9)); assert.equal(RL.payDay(S, M(S), W(5)), W(8));
});
test('두 기기: 한쪽은 휴강 답, 다른 쪽은 다른 레슨 진행 / 서로 다른 답은 나중 것', () => {
  const B = on2(seed()); rain(B, 2); const set = (w, t) => S => RL.setWant(l(S, 2), w, 'c', t); let r = sy(B, set('y', 9000), S => ok(S, 0)); assert.equal(r.conflicts.length, 0); assert.equal(l(r.data, 2).of.w, 'y'); assert.equal(L.leftRaw(r.data, r.data.members[0]), 3);
  for (const f of [[set('y', 9000), set('n', 9900)], [set('n', 9900), set('y', 9000)]]) { r = sy(B, ...f); assert.equal(r.conflicts.length, 0); assert.equal(l(r.data, 2).of.w, 'n'); }
  r = sy(B, set('y', 9000), S => L.applyStatus(S, l(S, 2), 'plan')); assert.equal(l(r.data, 2).status, 'plan'); assert.equal(l(r.data, 2).of, undefined);
});
test('휴강 검수: 다음 회차 레슨을 미리 쉬면 다음 결제일은 그대로라 날짜를 말하지 않는다', () => {
  const S = on2(seed()); rain(S, 5, W(0), '공휴일'); assert.equal(RL.payDay(S, M(S), W(0)), W(4)); assert.deepEqual(RL.offDays(S, l(S, 5), W(0)), { p0: '', p1: '', e0: '', e1: '' });
});
test('휴강 검수: 잡은 보강이 또 쉬면 다시 잡을 것으로, 다시 잡으면 새 날짜로, 회원 사정으로 못 오면 카드를 뺀다', () => {
  const S = on2(seed()), v = () => RL.offViewOf(S, M(S), W(0)), kid = r => S.lessons.find(x => x.kind === 'makeup' && x.ref === r); rain(S, 1); RL.setWant(l(S, 1), 'y', 'm', 9000); book(S, 1, RL.addDays(W(1), 2)); assert.equal(v()[0].st, 'mk');
  const k = kid('l1'); L.processLesson(S, k, 'off', '날씨', { now: 9500, today: W(0) }); assert.deepEqual([v()[0].st, v()[0].mt, v()[0].ask, v()[0].p1], ['want', undefined, false, W(5)]); assert.ok(RL.wantMk(S, k, W(0))); assert.ok(!RL.wantMk(S, l(S, 1), W(0)));
  k.mkSkip = true; assert.equal(v()[0].st, 'no'); delete k.mkSkip;
  const k2 = { id: 'k2', mid: 'm1', date: RL.addDays(W(2), 1), time: '10:00', dur: 30, status: 'plan', kind: 'makeup', ref: k.id }; S.lessons.push(k2); k.mkId = 'k2'; assert.deepEqual([v()[0].st, v()[0].mt.d], ['mk', k2.date]); assert.equal(RL.payDay(S, M(S), W(0)), W(4));
  const r = RL.check(S, M(S), k2, W(0)); L.processLesson(S, k2, 'miss', '회원', { now: 9900, today: W(0) }); if (r) RL.mark(k2, r); assert.deepEqual(v(), []);
});
test('휴강 검수: 되돌렸다가 다시 휴강하면 서버에 남은 옛 답은 받지 않는다', () => {
  const S = on2(seed()), a = t => [{ mid: 'm1', lid: 'l1', d: W(1), w: 'n', at: new Date(t).toISOString() }]; rain(S, 1); RL.takeOffs(S, a(8000)); const x = l(S, 1); L.processLesson(S, x, 'plan', undefined, { now: 8500, today: W(0) }); assert.equal(x.of, undefined);
  L.processLesson(S, x, 'off', '날씨', { now: 9000, today: W(0) }); RL.markOff(S, x, W(0), 9000); assert.equal(RL.takeOffs(S, a(8000)).length, 0); assert.equal(RL.offState(S, x, W(0)), 'wait'); assert.equal(RL.takeOffs(S, a(9100)).length, 1);
});
test('휴강 검수: 지난 회차에 쉰 레슨은 nx로 알리고, 켜기 전에는 보강 불참 계산이 예전 그대로', () => {
  const S = on2(seed()); ok(S, 0); rain(S, 1); ok(S, 2); ok(S, 3); ok(S, 4); assert.equal(RL.offViewOf(S, M(S), W(0))[0].nx, undefined); pre(S, 90000); ok(S, 5); assert.equal(RL.offViewOf(S, M(S), W(0))[0].nx, true);
  const o = on(seed()); rain(o, 0); book(o, 0, RL.addDays(W(0), 3)); const k = o.lessons.find(x => x.ref === 'l0'), r = RL.check(o, M(o), k, W(0)); L.processLesson(o, k, 'miss', '회원', { now: 9000, today: W(0) }); if (r) RL.mark(k, r); assert.equal(RL.payDay(o, M(o), W(0)), W(5));
});
test('휴강 검수: 지난 회차 안에서 보강까지 마친 것은 nx가 아니다', () => {
  const S = on2(seed()); ok(S, 0); ok(S, 1); ok(S, 2); rain(S, 3); book(S, 3, RL.addDays(W(3), 2)); const k = S.lessons.find(x => x.ref === 'l3'); L.processLesson(S, k, 'ok', undefined, { now: 80000, today: k.date }); pre(S, 90000); ok(S, 4);
  assert.ok(!L.inCur(M(S), k)); const v = RL.offViewOf(S, M(S), W(0))[0]; assert.equal(v.st, 'mk'); assert.equal(v.nx, undefined);
});
