// 폰·PC 동기화 합치기 테스트 (docs/spec/sync.md "테스트로 보장할 시나리오" 1~43)
// 실행: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';
import * as Y from '../sync.js';

const clone = x => JSON.parse(JSON.stringify(x));
const T0 = new Date(2026, 11, 22, 9, 0).getTime();
let tick = 0;
const now = () => T0 + (++tick) * 1000;
const PHONE1 = '01011112222', PHONE2 = '01033334444';
const P4 = { k: 'p4', n: '평일 1:1 · 4회', c: 4, f: 200000, type: 'regular' };
const P8 = { k: 'p8', n: '평일 1:1 · 8회', c: 8, f: 350000, type: 'regular' };
const les = (id, mid, date, status = 'plan', extra = {}) => ({ id, mid, date, time: '19:00', dur: 30, status, slotId: mid === 'm1' ? 's1' : 's2', ...extra });

// 기준본: m1 (4회, a1 진행 → 남은 3), m2 (8회, b1 진행·b2 노쇼 → 남은 6), 그룹반 g1
function baseState(o = {}) {
  return {
    v: 1, coach: '코치', venue: { name: '코트', lesson: '' }, products: [clone(P4), clone(P8)], discounts: [], pay: { mode: 'rate', rate: 50, hourly: 0 }, wait: [],
    members: [
      { id: 'm1', name: '김민수', phone: PHONE1, total: 4, base: 0, since: '2026-12-01', plan: 'p4', rest: '', memo: '' },
      { id: 'm2', name: '박지은', phone: PHONE2, total: 8, base: 0, since: '2026-12-01', plan: 'p8', rest: '' }],
    slots: [{ id: 's1', mid: 'm1', day: 2, time: '19:00', dur: 30 }, { id: 's2', mid: 'm2', day: 3, time: '19:00', dur: 30 }],
    groups: [{ id: 'g1', name: '테린이반', day: 6, time: '10:00', cap: 8, people: [{ name: '가', total: 4, base: 0, since: '2026-12-01', abs: [], mk: [] }] }],
    lessons: [
      les('a1', 'm1', '2026-12-01', 'ok', { at: T0 - 9e8, num: 1 }), les('a2', 'm1', '2026-12-08'), les('a3', 'm1', '2026-12-15'), les('a4', 'm1', '2026-12-22'), les('a5', 'm1', '2026-12-29'),
      les('b1', 'm2', '2026-12-02', 'ok', { at: T0 - 9e8, num: 1 }), les('b2', 'm2', '2026-12-09', 'noshow', { at: T0 - 8e8, num: 2 }), les('b3', 'm2', '2026-12-16'), les('b4', 'm2', '2026-12-23'),
      { id: 'gl1', gid: 'g1', date: '2026-12-26', time: '10:00', dur: 50, status: 'plan', slotId: 'sg1' }],
    payments: [{ id: 'pay1', mid: 'm1', date: '2026-12-01', how: '카드', plan: 'p4', amt: 200000, start: '2026-12-01' }, { id: 'pay2', mid: 'm2', date: '2026-12-01', how: '입금', plan: 'p8', amt: 350000, start: '2026-12-01' }],
    hist: [{ t: T0 - 9e8, ev: 'st', lid: 'a1', mid: 'm1', from: 'plan', to: 'ok', k: 'proc', l0: 4, l1: 3 }],
    gen: ['2026-12'], owner: 'u1', dev: 'devA', devName: 'PC', savedAt: T0 - 1000, ...o
  };
}
// 기준본에서 두 기기가 각자 고친다
function trio(o) { const base = baseState(o); return { base, mine: Object.assign(clone(base), { dev: 'devP', devName: '폰' }), theirs: clone(base) }; }
const mem = (S, id) => S.members.find(m => m.id === id);
const les1 = (S, id) => S.lessons.find(l => l.id === id);
const left = (S, id) => L.leftRaw(S, mem(S, id));
const edit = (S, t = now()) => { S.savedAt = t; return t; };
// 내용 비교: 목록은 id 순으로 정렬, 기기 칸(dev·devName)·저장 시각 제외
function canon(d, drop = ['dev', 'devName', 'savedAt', 'owner']) {
  const o = clone(d); for (const k of drop) delete o[k];
  for (const k of ['members', 'lessons', 'payments', 'slots', 'groups']) if (o[k]) o[k].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (o.products) o.products.sort((a, b) => String(a.k).localeCompare(String(b.k)));
  if (o.hist) o.hist = Y.unionHist(o.hist);
  return Y.stable(o);
}
const keys = r => r.conflicts.map(c => c.key);

// ================= 기본 =================
test('1. 양쪽이 기준본과 같음 → 결과 = 기준본, 충돌 없음', () => {
  const { base, mine, theirs } = trio();
  const r = Y.merge(base, mine, theirs);
  assert.deepEqual(r.conflicts, []);
  assert.equal(canon(r.data), canon(base));
});

test('2. 한쪽만 바뀜 → 결과 = 바뀐 쪽 (이 기기 쪽만 / 다른 기기 쪽만)', () => {
  for (const which of ['mine', 'theirs']) {
    const t = trio(), S = t[which];
    L.applyStatus(S, les1(S, 'a2'), 'ok', null, { now: edit(S) });
    L.recordPrepay(S, mem(S, 'm2'), { plan: 'p8', how: '카드', amt: 350000, today: '2026-12-22', now: now() });
    S.venue.name = '새 코트';
    const r = Y.merge(t.base, t.mine, t.theirs);
    assert.deepEqual(r.conflicts, [], which);
    assert.equal(canon(r.data), canon(S), which);
  }
});

function busyTrio() {
  const t = trio();
  L.applyStatus(t.mine, les1(t.mine, 'a2'), 'ok', null, { now: edit(t.mine) });
  t.mine.pay.rate = 60;
  L.recordPrepay(t.theirs, mem(t.theirs, 'm2'), { plan: 'p8', how: '카드', amt: 350000, today: '2026-12-22', now: edit(t.theirs) });
  t.theirs.pay.rate = 40; t.theirs.venue.name = 'PC 코트';
  t.theirs.lessons.push({ id: 'lt9', mid: 'm2', date: '2027-01-06', time: '19:00', dur: 30, status: 'plan', kind: 'extra' });
  return t;
}
test('3. 같은 입력으로 두 번 합치면 결과가 똑같고, 이 기기·다른 기기를 바꿔 넣어도 내용이 같다', () => {
  const t = busyTrio();
  const r1 = Y.merge(t.base, t.mine, t.theirs, { owner: 'u1', dev: 'devP', devName: '폰' });
  const r2 = Y.merge(t.base, t.mine, t.theirs, { owner: 'u1', dev: 'devP', devName: '폰' });
  assert.deepEqual(r1.data, r2.data);
  const sw = Y.merge(t.base, t.theirs, t.mine, { owner: 'u1' });
  assert.equal(canon(r1.data), canon(sw.data));
  assert.equal(r1.data.pay.rate, 40);                        // 다른 기기 쪽 savedAt이 나중
  // 2자 비교도 같은 결과
  assert.equal(canon(Y.merge(null, t.mine, t.theirs).data), canon(Y.merge(null, t.theirs, t.mine).data));
});

test('4. 옛 형식 데이터(owner·dev·hist·gen 칸 없음)도 오류 없이 합친다', () => {
  const t = trio();
  for (const S of [t.base, t.mine, t.theirs]) for (const k of ['owner', 'dev', 'devName', 'hist', 'gen', 'savedAt', 'groups', 'wait']) delete S[k];
  t.mine.lessons.find(l => l.id === 'a2').status = 'ok';
  for (const r of [Y.merge(t.base, t.mine, t.theirs), Y.merge(null, t.mine, t.theirs), Y.merge(null, null, t.theirs), Y.merge(undefined, t.mine, {})]) {
    assert.ok(Array.isArray(r.data.hist)); assert.ok(Array.isArray(r.data.gen)); assert.ok(Array.isArray(r.data.members));
  }
  assert.equal(les1(Y.merge(t.base, t.mine, t.theirs).data, 'a2').status, 'ok');
});

// ================= 기록(hist) =================
test('5. 양쪽에 다른 기록이 추가됨 → 모두 남고, 기준본 기록은 하나만, 시각순', () => {
  const t = trio();
  L.applyStatus(t.theirs, les1(t.theirs, 'a3'), 'ok', null, { now: edit(t.theirs) });
  L.applyStatus(t.mine, les1(t.mine, 'b3'), 'noshow', null, { now: edit(t.mine) });
  L.applyStatus(t.theirs, les1(t.theirs, 'b4'), 'ok', null, { now: edit(t.theirs) });
  const h = Y.merge(t.base, t.mine, t.theirs).data.hist;
  assert.equal(h.length, 4);
  assert.equal(h.filter(e => e.lid === 'a1').length, 1);
  assert.deepEqual(h.map(e => e.lid), ['a1', 'a3', 'b3', 'b4']);
  for (let i = 1; i < h.length; i++) assert.ok(h[i - 1].t <= h[i].t);
});

test('6. 같은 ms에 내용이 다른 기록 두 줄 → 둘 다 남는다', () => {
  const t = trio(), ms = now();
  t.mine.hist.push({ t: ms, ev: 'base', mid: 'm1', from: 1, to: 2 });
  t.theirs.hist.push({ t: ms, ev: 'base', mid: 'm1', from: 1, to: 3 });
  const h = Y.merge(t.base, t.mine, t.theirs).data.hist;
  assert.equal(h.filter(e => e.t === ms).length, 2);
});

test('7. 칸 순서만 다른 같은 기록 → 하나로', () => {
  const t = trio(), ms = now();
  t.mine.hist.push({ t: ms, ev: 'total', mid: 'm1', from: 4, to: 8 });
  t.theirs.hist.push({ to: 8, from: 4, mid: 'm1', ev: 'total', t: ms });
  assert.equal(Y.histKey(t.mine.hist.at(-1)), Y.histKey(t.theirs.hist.at(-1)));
  assert.equal(Y.merge(t.base, t.mine, t.theirs).data.hist.filter(e => e.t === ms).length, 1);
  assert.equal(Y.merge(null, t.mine, t.theirs).data.hist.filter(e => e.t === ms).length, 1);
});

// 같은 회원(m1) 재등록을 양쪽에서 다르게. 다른 기기는 재등록 전에 a3를 진행 처리
function renewBoth() {
  const t = trio();
  L.applyStatus(t.theirs, les1(t.theirs, 'a3'), 'ok', null, { now: edit(t.theirs) });
  const tTok = L.startRenew(t.theirs, mem(t.theirs, 'm1'), { p: P4, how: '입금', amt: 200000, today: '2026-12-20', now: now() });
  edit(t.mine);
  const mTok = L.startRenew(t.mine, mem(t.mine, 'm1'), { p: P8, how: '카드', amt: 350000, today: '2026-12-22', now: now() });
  return { ...t, tPay: tTok.pay.id, mPay: mTok.pay.id };
}
test('8. 어떤 경우에도(충돌 고르기 포함) 결과 기록 수 ≥ 양쪽 기록 합집합 수, 고르기 뒤 syncPick', () => {
  const t = renewBoth();
  const u = Y.unionHist(t.mine.hist, t.theirs.hist).length;
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.ok(r.data.hist.length >= u);
  for (const side of ['mine', 'theirs']) {
    const d = Y.applyPicks(r, { 'm:m1': side }, { now: now() });
    assert.ok(d.hist.length >= u + 1);
    const e = d.hist.find(x => x.ev === 'syncPick');
    assert.equal(e.mid, 'm1'); assert.equal(e.side, side);
    assert.equal(e.pick, side === 'mine' ? '폰' : 'PC');
  }
  assert.ok(Y.merge(null, t.mine, t.theirs).data.hist.length >= u);
});

// ================= 레슨 =================
test('9. 폰 오프라인 레슨 3건 진행 + PC에서 다른 회원 재등록 → 모두 남고 두 회원 남은 횟수가 각각 맞다', () => {
  const t = trio();
  for (const id of ['a2', 'a3', 'a4']) L.applyStatus(t.mine, les1(t.mine, id), 'ok', null, { now: edit(t.mine), via: 'all' });
  edit(t.theirs);
  const tok = L.startRenew(t.theirs, mem(t.theirs, 'm2'), { p: P8, how: '카드', amt: 350000, today: '2026-12-22', now: now() });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(r.conflicts, []);
  for (const id of ['a2', 'a3', 'a4']) assert.equal(les1(r.data, id).status, 'ok');
  assert.ok(r.data.payments.some(p => p.id === tok.pay.id));
  assert.equal(left(r.data, 'm1'), left(t.mine, 'm1'));      // 4 - 4 = 0
  assert.equal(left(r.data, 'm1'), 0);
  assert.equal(left(r.data, 'm2'), left(t.theirs, 'm2'));    // 새 8회
  assert.equal(left(r.data, 'm2'), 8);
  assert.equal(r.data.hist.filter(e => e.ev === 'st').length, 4);
  assert.equal(r.data.hist.filter(e => e.ev === 'renew').length, 1);
  assert.deepEqual(Y.mergeStats(t.mine, r.data), { lessons: 0, payments: 1 });
});

test('10. 같은 레슨을 한쪽만 진행 → 진행으로 남는다', () => {
  const t = trio();
  L.applyStatus(t.theirs, les1(t.theirs, 'a2'), 'ok', null, { now: edit(t.theirs) });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.equal(les1(r.data, 'a2').status, 'ok'); assert.deepEqual(r.conflicts, []);
});

test('11. 한쪽에서 지운 예정 레슨(다른 쪽 그대로) → 부활하지 않는다', () => {
  const t = trio();
  L.deleteLesson(t.mine, les1(t.mine, 'a4'), { now: edit(t.mine) });
  assert.equal(les1(Y.merge(t.base, t.mine, t.theirs).data, 'a4'), undefined);
  assert.equal(les1(Y.merge(t.base, t.theirs, t.mine).data, 'a4'), undefined);
});

test('12. 한쪽에서 지운 레슨을 다른 쪽에서 진행 처리 → 진행 레슨이 남고 안내 목록에 들어간다', () => {
  const t = trio();
  L.deleteLesson(t.theirs, les1(t.theirs, 'a4'), { now: edit(t.theirs) });
  L.applyStatus(t.mine, les1(t.mine, 'a4'), 'ok', null, { now: edit(t.mine) });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.equal(les1(r.data, 'a4').status, 'ok');
  assert.ok(r.notes.some(n => n.code === 'keptDeleted' && n.lid === 'a4' && n.side === 'mine'));
  assert.deepEqual(r.conflicts, []);
});

test('13. 한쪽에서 진행·노쇼 레슨을 지움(다른 쪽 그대로) → 지워지고 남은 횟수가 지운 쪽과 같다', () => {
  const t = trio();
  L.deleteLesson(t.mine, les1(t.mine, 'a1'), { now: edit(t.mine) });
  L.deleteLesson(t.mine, les1(t.mine, 'b2'), { now: now() });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.equal(les1(r.data, 'a1'), undefined); assert.equal(les1(r.data, 'b2'), undefined);
  assert.equal(left(r.data, 'm1'), left(t.mine, 'm1')); assert.equal(left(r.data, 'm2'), left(t.mine, 'm2'));
  assert.equal(left(r.data, 'm1'), 4);
});

test('14. 같은 레슨을 한쪽은 진행, 다른 쪽은 노쇼 → 그 회원 충돌', () => {
  const t = trio();
  L.applyStatus(t.mine, les1(t.mine, 'a2'), 'ok', null, { now: edit(t.mine) });
  L.applyStatus(t.theirs, les1(t.theirs, 'a2'), 'noshow', null, { now: edit(t.theirs) });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(keys(r), ['m:m1']);
  assert.deepEqual(r.conflicts[0].lids, ['a2']);
  assert.equal(les1(Y.applyPicks(r, { 'm:m1': 'mine' }), 'a2').status, 'ok');
  assert.equal(les1(Y.applyPicks(r, { 'm:m1': 'theirs' }), 'a2').status, 'noshow');
});

test('15. 같은 레슨을 양쪽 다 진행(같은 결과) → 충돌 아님', () => {
  const t = trio();
  L.applyStatus(t.mine, les1(t.mine, 'a2'), 'ok', null, { now: edit(t.mine) });
  L.applyStatus(t.theirs, les1(t.theirs, 'a2'), 'ok', null, { now: edit(t.theirs) });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(r.conflicts, []);
  assert.equal(les1(r.data, 'a2').status, 'ok');
  assert.equal(les1(r.data, 'a2').at, les1(t.mine, 'a2').at);   // 먼저 처리한 시각
  assert.equal(left(r.data, 'm1'), 2);
});

// 두 기기가 1월 레슨을 각각 자동 생성
function genBoth() {
  const t = trio();
  t.mine.lessons.push(les('lm1', 'm1', '2027-01-05'), les('lm2', 'm1', '2027-01-12'), les('lm3', 'm2', '2027-01-06'));
  t.theirs.lessons.push(les('lt1', 'm1', '2027-01-05'), les('lt2', 'm1', '2027-01-12'), les('lt3', 'm2', '2027-01-06'));
  t.mine.gen.push('2027-01'); t.theirs.gen.push('2027-01');
  return t;
}
test('16. autoGen 양쪽 같은 달 → 레슨 하나만, 다른 기기 쪽 id. gen은 합집합', () => {
  const t = genBoth();
  t.theirs.gen.push('2027-02');
  const r = Y.merge(t.base, t.mine, t.theirs);
  const jan = r.data.lessons.filter(l => l.date.startsWith('2027-01'));
  assert.equal(jan.length, 3);
  assert.deepEqual(jan.map(l => l.id).sort(), ['lt1', 'lt2', 'lt3']);
  assert.deepEqual(r.data.gen, ['2026-12', '2027-01', '2027-02']);
  assert.deepEqual(r.conflicts, []);
  // 기준본 없이(2자 비교)도 같다
  assert.deepEqual(Y.merge(null, t.mine, t.theirs).data.lessons.filter(l => l.date.startsWith('2027-01')).map(l => l.id).sort(), ['lt1', 'lt2', 'lt3']);
});

test('17. 16에서 한쪽이 그 레슨을 이미 진행 → 진행한 레슨을 남긴다', () => {
  const t = genBoth();
  Object.assign(les1(t.mine, 'lm1'), { status: 'ok', at: now() });
  Object.assign(les1(t.theirs, 'lt2'), { status: 'noshow', at: now() });
  const r = Y.merge(t.base, t.mine, t.theirs);
  const jan = r.data.lessons.filter(l => l.date.startsWith('2027-01'));
  assert.equal(jan.length, 3);
  assert.equal(les1(r.data, 'lm1').status, 'ok'); assert.equal(les1(r.data, 'lt1'), undefined);
  assert.equal(les1(r.data, 'lt2').status, 'noshow');
});

test('18. 16에서 남지 않는 레슨을 가리키던 보강 연결(ref)이 남은 레슨 id로 바뀐다', () => {
  const t = genBoth();
  t.mine.lessons.push({ id: 'mk1', mid: 'm1', date: '2027-01-07', time: '20:00', dur: 30, status: 'plan', kind: 'makeup', ref: 'lm1' });
  les1(t.mine, 'lm1').mkId = 'mk1';
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.equal(les1(r.data, 'mk1').ref, 'lt1');
  assert.equal(les1(r.data, 'lt1').mkId, 'mk1');
  assert.ok(!r.data.lessons.some(l => l.id === 'lm1' || l.ref === 'lm1'));
});

test('19. 옮긴 레슨(moved)은 slotId+date가 같아도 다른 레슨으로 본다', () => {
  const t = genBoth();
  les1(t.mine, 'lm1').moved = { date: '2027-01-04', time: '19:00' };
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.ok(les1(r.data, 'lm1')); assert.ok(les1(r.data, 'lt1'));
});

test('20. 한쪽은 레슨 메모, 다른 쪽은 그 레슨 진행 → 둘 다 반영, 충돌 아님', () => {
  const t = trio();
  les1(t.mine, 'a3').memo = '백핸드'; edit(t.mine);
  L.applyStatus(t.theirs, les1(t.theirs, 'a3'), 'ok', null, { now: edit(t.theirs) });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(r.conflicts, []);
  assert.equal(les1(r.data, 'a3').memo, '백핸드'); assert.equal(les1(r.data, 'a3').status, 'ok');
});

// ================= 결제·재등록 (돈) =================
test('21. 한쪽에서 선결제 기록, 다른 쪽 그대로 → 선결제가 더해진다', () => {
  const t = trio();
  const pay = L.recordPrepay(t.mine, mem(t.mine, 'm1'), { plan: 'p4', how: '카드', amt: 200000, today: '2026-12-22', now: edit(t.mine) });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.ok(r.data.payments.some(p => p.id === pay.id && p.next));
  assert.equal(L.openPrepays(r.data, mem(r.data, 'm1')).length, 1);
});

test('22. 한쪽에서 선결제를 되돌림(삭제), 다른 쪽 그대로 → 부활하지 않는다 (3자·2자)', () => {
  const S0 = baseState();
  const pay = L.recordPrepay(S0, S0.members[0], { plan: 'p4', how: '카드', amt: 200000, today: '2026-12-20', now: now() });
  const base = clone(S0), theirs = clone(S0);
  L.undoPrepay(S0, pay, { now: edit(S0) });
  for (const r of [Y.merge(base, S0, theirs), Y.merge(null, S0, theirs), Y.merge(null, theirs, S0)]) {
    assert.ok(!r.data.payments.some(p => p.id === pay.id));
    assert.deepEqual(r.conflicts, []);
  }
});

test('23. 한쪽에서 재등록 되돌림으로 결제 삭제 → 부활하지 않는다 (2자는 renewUndo의 payRemoved)', () => {
  const S0 = baseState();
  const tok = L.startRenew(S0, S0.members[0], { p: P8, how: '카드', amt: 350000, today: '2026-12-20', now: now() });
  const base = clone(S0), theirs = clone(S0);
  L.undoRenew(S0, tok, { now: edit(S0) });
  const r3 = Y.merge(base, S0, theirs);
  assert.ok(!r3.data.payments.some(p => p.id === tok.pay.id));
  assert.deepEqual(r3.conflicts, []);
  assert.equal(mem(r3.data, 'm1').total, 4); assert.equal(left(r3.data, 'm1'), 3);
  // 2자 비교: 결제는 기록(renewUndo의 payRemoved)으로 지운 것을 안다. 이 기기 기록이 다른 기기 기록을 모두 포함하므로
  // (3차: 기록상 한쪽이 최신) 등록 칸도 이 기기 쪽, 충돌 없음, 결제 부활 없음
  const r2 = Y.merge(null, S0, theirs);
  assert.ok(Y.deletedByHist(r2.data.hist).payments.has(tok.pay.id));
  assert.deepEqual(r2.conflicts, []);
  assert.ok(!r2.data.payments.some(p => p.id === tok.pay.id));
  assert.equal(left(r2.data, 'm1'), 3);
  // 기록으로 누가 최신인지 모르면(양쪽에 서로 모르는 기록) 여전히 충돌
  const th2 = clone(theirs); L.setUsed(th2, mem(th2, 'm1'), 2, { now: now() });
  const r2b = Y.merge(null, S0, th2);
  assert.deepEqual(keys(r2b), ['m:m1']);
  assert.ok(!Y.applyPicks(r2b, { 'm:m1': 'mine' }).payments.some(p => p.id === tok.pay.id));
  // 등록 칸이 같으면(다른 회원 결제만 되돌림) 충돌 없이 부활하지 않는다
  const S1 = baseState();
  const tok1 = L.startRenew(S1, S1.members[1], { p: P8, how: '카드', amt: 350000, today: '2026-12-20', now: now() });
  const th1 = clone(S1); L.undoRenew(S1, tok1, { now: now() });
  th1.members[1] = clone(S1.members[1]);                      // 다른 기기에도 등록 칸은 이미 같은 상태
  const r1 = Y.merge(null, S1, th1);
  assert.ok(!r1.data.payments.some(p => p.id === tok1.pay.id));
});

test('24. 같은 회원 재등록을 양쪽에서 다르게 → 충돌, 고르기 전에는 올릴 수 없는 상태', () => {
  const t = renewBoth();
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(keys(r), ['m:m1']);
  assert.ok(r.conflicts.length > 0);
  // 충돌 없는 다른 변경(다른 기기 쪽 a3 진행)은 이미 합쳐짐
  assert.equal(les1(r.data, 'a3').status, 'ok');
});

test('25. 24에서 "이 기기 쪽" 고름 → 등록 칸·결제·pre가 이 기기 쪽, 다른 쪽 결제는 빠지고 개수가 나옴, 남은 횟수 일치', () => {
  const t = renewBoth();
  const r = Y.merge(t.base, t.mine, t.theirs);
  const d = Y.applyPicks(r, { 'm:m1': 'mine' }, { now: now() });
  const m = mem(d, 'm1'), mm = mem(t.mine, 'm1');
  // 기대값은 손으로 계산: 이 기기는 12/22에 8회로 재등록 → 남은 8 (다른 기기가 진행한 a3는 12/15라 이번 등록분 밖)
  assert.equal(m.total, 8); assert.equal(m.since, '2026-12-22'); assert.equal(m.plan, 'p8'); assert.equal(m.base, 0); assert.equal(m.carry, undefined);
  const pays = d.payments.filter(p => p.mid === 'm1').sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(pays.map(p => [p.id, p.date, p.amt, p.start]), [['pay1', '2026-12-01', 200000, '2026-12-01'], [t.mPay, '2026-12-22', 350000, '2026-12-22']]);
  assert.ok(!d.payments.some(p => p.id === t.tPay));
  assert.equal(Y.droppedPays(r, 'm:m1', 'mine').length, 1);
  assert.equal(d.hist.find(e => e.ev === 'syncPick').dropped.length, 1);
  // 다른 기기 쪽만 처리한 레슨 a3는 남고, 다른 쪽에서 고정한 num은 지워진다
  assert.equal(les1(d, 'a3').status, 'ok'); assert.equal(les1(d, 'a3').num, undefined); assert.equal(les1(d, 'a3').pre, undefined);
  assert.equal(L.leftRaw(d, m), 8); assert.equal(mm.total, 8);
  assert.equal(Y.conflictCard(r, 'm:m1').mine.left, 8);
});

test('26. 24에서 "다른 기기 쪽" 고름 → 25의 반대', () => {
  const t = renewBoth();
  const r = Y.merge(t.base, t.mine, t.theirs);
  const d = Y.applyPicks(r, { 'm:m1': 'theirs' }, { now: now() });
  const m = mem(d, 'm1'), tm = mem(t.theirs, 'm1');
  // 손 계산: 다른 기기는 a3(12/15) 진행 → 12/20에 4회 재등록 → 남은 4, a3는 지난 등록분 2회차로 고정
  assert.equal(m.total, 4); assert.equal(m.since, '2026-12-20'); assert.equal(m.plan, 'p4'); assert.equal(m.base, 0);
  const pays = d.payments.filter(p => p.mid === 'm1').sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(pays.map(p => [p.id, p.date, p.amt, p.start]), [['pay1', '2026-12-01', 200000, '2026-12-01'], [t.tPay, '2026-12-20', 200000, '2026-12-20']]);
  assert.ok(!d.payments.some(p => p.id === t.mPay));
  assert.equal(Y.droppedPays(r, 'm:m1', 'theirs').length, 1);
  assert.equal(les1(d, 'a3').num, 2); assert.equal(les1(d, 'a3').status, 'ok');
  assert.equal(L.leftRaw(d, m), 4); assert.equal(tm.total, 4);
  assert.equal(Y.conflictCard(r, 'm:m1').theirs.left, 4);
});

// m1: 남은 0 + 안 쓴 선결제
function prepayTrio() {
  const base = baseState();
  base.members[0].base = 3;                                   // 남은 0
  base.payments.push({ id: 'pp', mid: 'm1', date: '2026-12-05', how: '카드', plan: 'p4', amt: 200000, next: true, start: null });
  return { base, mine: Object.assign(clone(base), { devName: '폰' }), theirs: clone(base) };
}
test('27. 한쪽은 선결제를 취소, 다른 쪽은 그 선결제로 새 등록분 자동 시작 → 그 회원 충돌', () => {
  const t = prepayTrio();
  assert.ok(L.undoPrepay(t.mine, t.mine.payments.find(p => p.id === 'pp'), { now: edit(t.mine) }));
  const res = L.processLesson(t.theirs, les1(t.theirs, 'a2'), 'ok', null, { now: edit(t.theirs), today: '2026-12-22' });
  assert.ok(res.renew);
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(keys(r), ['m:m1']);
});

test('28. 두 기기가 같은 선결제로 같은 날 같은 상품의 새 등록분을 자동 시작 → 충돌 아님, 결제 하나, 재등록 한 번', () => {
  const t = prepayTrio();
  assert.ok(L.processLesson(t.mine, les1(t.mine, 'a2'), 'ok', null, { now: edit(t.mine), today: '2026-12-22' }).renew);
  assert.ok(L.processLesson(t.theirs, les1(t.theirs, 'a2'), 'ok', null, { now: edit(t.theirs), today: '2026-12-22' }).renew);
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(r.conflicts, []);
  const m = mem(r.data, 'm1');
  assert.equal(r.data.payments.filter(p => p.mid === 'm1').length, 2);       // 처음 결제 + 선결제 (새 결제 없음)
  assert.equal(r.data.payments.filter(p => p.start === m.since).length, 1);
  assert.equal(m.since, '2026-12-08'); assert.equal(m.total, 4); assert.equal(m.carry, undefined);
  assert.equal(left(r.data, 'm1'), left(t.mine, 'm1'));
  assert.equal(left(r.data, 'm1'), 3);
});

// 코치님 결정 6(1차 검수 후 보충)이 명세 29번보다 우선: 한쪽 등록 칸(횟수 조정) + 다른 쪽 그 회원 레슨 처리 → 충돌로 묶어 고름
test('29. (결정 6) 한쪽 진행 횟수 조정(base), 다른 쪽 그 회원 레슨 하나 진행 → 그 회원 충돌, 어느 쪽이든 진행한 레슨은 남음', () => {
  const t = trio();
  assert.ok(L.setUsed(t.mine, mem(t.mine, 'm1'), 2, { now: edit(t.mine) }));   // 남은 3 → 2 (base 1)
  L.applyStatus(t.theirs, les1(t.theirs, 'a2'), 'ok', null, { now: edit(t.theirs) });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(keys(r), ['m:m1']);
  assert.deepEqual(Y.conflictCard(r, 'm:m1').mine.lessons.map(l => l.date), ['2026-12-08']);
  const dm = Y.applyPicks(r, { 'm:m1': 'mine' }), dt = Y.applyPicks(r, { 'm:m1': 'theirs' });
  assert.equal(les1(dm, 'a2').status, 'ok'); assert.equal(les1(dt, 'a2').status, 'ok');
  assert.equal(left(dm, 'm1'), 1);                            // 4 - (조정 1 + a1 + a2)
  assert.equal(left(dt, 'm1'), 2);                            // 4 - (a1 + a2)
  // 다른 회원만 처리했으면 충돌 아님
  const u = trio();
  L.setUsed(u.mine, mem(u.mine, 'm1'), 2, { now: edit(u.mine) });
  L.applyStatus(u.theirs, les1(u.theirs, 'b3'), 'ok', null, { now: edit(u.theirs) });
  const r2 = Y.merge(u.base, u.mine, u.theirs);
  assert.deepEqual(r2.conflicts, []); assert.equal(left(r2.data, 'm1'), 2); assert.equal(left(r2.data, 'm2'), 5);
});

test('30. 양쪽에서 base를 다르게 조정 → 충돌', () => {
  const t = trio();
  L.setUsed(t.mine, mem(t.mine, 'm1'), 2, { now: edit(t.mine) });
  L.setUsed(t.theirs, mem(t.theirs, 'm1'), 3, { now: edit(t.theirs) });
  assert.deepEqual(keys(Y.merge(t.base, t.mine, t.theirs)), ['m:m1']);
});

test('31. 한쪽은 회원 이름·메모, 다른 쪽은 그 회원 재등록 → 충돌 아님, 둘 다 반영', () => {
  const t = trio();
  Object.assign(mem(t.mine, 'm1'), { name: '김민수A', memo: '왼손' }); edit(t.mine);
  edit(t.theirs);
  L.startRenew(t.theirs, mem(t.theirs, 'm1'), { p: P8, how: '카드', amt: 350000, today: '2026-12-22', now: now() });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(r.conflicts, []);
  const m = mem(r.data, 'm1');
  assert.equal(m.name, '김민수A'); assert.equal(m.memo, '왼손'); assert.equal(m.total, 8); assert.equal(m.since, '2026-12-22');
  assert.equal(left(r.data, 'm1'), left(t.theirs, 'm1'));
});

// ================= 회원·그룹·설정 =================
test('32. 한쪽에만 새 회원 → 더해진다 (고정 시간·레슨 포함)', () => {
  const t = trio();
  t.theirs.members.push({ id: 'm3', name: '새회원', phone: '01055556666', total: 4, base: 0, since: '2026-12-22', plan: 'p4' });
  t.theirs.slots.push({ id: 's3', mid: 'm3', day: 4, time: '18:00', dur: 30 });
  t.theirs.lessons.push({ id: 'c1', mid: 'm3', date: '2026-12-24', time: '18:00', dur: 30, status: 'plan', slotId: 's3' });
  edit(t.theirs);
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.ok(mem(r.data, 'm3')); assert.ok(r.data.slots.some(s => s.id === 's3')); assert.ok(les1(r.data, 'c1'));
});

test('33. 한쪽에서 회원 삭제, 다른 쪽 그대로 → 삭제 유지. 다른 쪽에서 그 회원 레슨 처리 → 충돌(삭제 / 남겨 두기)', () => {
  const t = trio();
  L.deleteMember(t.mine, mem(t.mine, 'm2'), { now: edit(t.mine) });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(r.conflicts, []);
  assert.equal(mem(r.data, 'm2'), undefined);
  assert.ok(!r.data.slots.some(s => s.mid === 'm2'));
  assert.equal(r.data.lessons.filter(l => l.mid === 'm2' && l.status === 'plan').length, 0);
  assert.equal(r.data.lessons.filter(l => l.mid === 'm2').length, 2);             // 지난 진행·노쇼는 남음 (deleteMember와 같음)

  L.applyStatus(t.theirs, les1(t.theirs, 'b3'), 'ok', null, { now: edit(t.theirs) });
  const r2 = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(keys(r2), ['m:m2']); assert.equal(r2.conflicts[0].type, 'del');
  const del = Y.applyPicks(r2, { 'm:m2': 'mine' });
  assert.equal(mem(del, 'm2'), undefined);
  assert.equal(les1(del, 'b3').status, 'ok');                                     // 실제로 한 레슨은 남음
  const keep = Y.applyPicks(r2, { 'm:m2': 'theirs' });
  assert.ok(mem(keep, 'm2')); assert.ok(keep.slots.some(s => s.id === 's2')); assert.ok(les1(keep, 'b4'));
  assert.equal(left(keep, 'm2'), left(t.theirs, 'm2'));
  const card = Y.conflictCard(r2, 'm:m2');
  assert.equal(card.mine.deleted, true); assert.equal(card.theirs.deleted, false);
});

test('34. 그룹반을 양쪽에서 다르게 고침(새 반원 / 결석) → 반원별로 합쳐 둘 다 남음 (v29)', () => {
  const t = trio();
  t.mine.groups[0].people.push({ name: '나', total: 4, base: 0, since: '2026-12-22', abs: [], mk: [] }); edit(t.mine);
  t.theirs.groups[0].people[0].abs = ['2026-12-19']; edit(t.theirs);
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(keys(r), []);
  assert.deepEqual(r.data.groups[0].people.map(p => p.name), t.mine.groups[0].people.map(p => p.name));
  assert.deepEqual(r.data.groups[0].people[0].abs, ['2026-12-19']);
});

test('35. 단가·장소를 양쪽에서 다르게 → savedAt 나중 쪽, 충돌 아님', () => {
  const t = trio();
  t.theirs.pay.rate = 40; t.theirs.venue.name = 'PC 코트'; t.theirs.savedAt = T0 + 1;
  t.mine.pay.rate = 60; t.mine.venue.name = '폰 코트'; t.mine.savedAt = T0 + 2;
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(r.conflicts, []);
  assert.equal(r.data.pay.rate, 60); assert.equal(r.data.venue.name, '폰 코트');
  t.theirs.savedAt = T0 + 3;
  assert.equal(Y.merge(t.base, t.mine, t.theirs).data.pay.rate, 40);
});

test('36. 할인 목록을 한쪽만 바꿈 → 그쪽', () => {
  const t = trio();
  t.theirs.discounts = [{ n: '가족', v: 10 }]; t.theirs.savedAt = T0 - 5000;   // 시각이 더 옛날이어도 한쪽만 바꿨으면 그쪽
  t.mine.savedAt = T0 + 10;
  assert.deepEqual(Y.merge(t.base, t.mine, t.theirs).data.discounts, [{ n: '가족', v: 10 }]);
});

// ================= 2자 비교 (기준본 없음) =================
test('37. 기록에 del이 마지막인 레슨이 한쪽에만 있음 → 부활하지 않음. del 뒤 undel이면 남는다', () => {
  const t = trio();
  L.deleteLesson(t.mine, les1(t.mine, 'a5'), { now: edit(t.mine) });
  L.removeLessons(t.mine, l => l.id === 'b4', 'slot', { now: now() });
  let r = Y.merge(null, t.mine, t.theirs);
  assert.equal(les1(r.data, 'a5'), undefined); assert.equal(les1(r.data, 'b4'), undefined);
  // 지운 진행 레슨도 지울 때 상태 그대로면 부활하지 않음
  L.deleteLesson(t.mine, les1(t.mine, 'a1'), { now: now() });
  assert.equal(les1(Y.merge(null, t.mine, t.theirs).data, 'a1'), undefined);
  // 한쪽에서 지웠다가 되살린 레슨 (다른 쪽에는 없음) → 남는다
  const u = trio();
  const l = les1(u.mine, 'a5'), i = L.deleteLesson(u.mine, l, { now: now() });
  L.undeleteLesson(u.mine, l, i, { now: now() });
  u.theirs.lessons = u.theirs.lessons.filter(x => x.id !== 'a5');
  assert.ok(les1(Y.merge(null, u.mine, u.theirs).data, 'a5'));
});

test('38. 기록에 mdel이 있는 회원 → 부활하지 않음', () => {
  const t = trio();
  L.deleteMember(t.mine, mem(t.mine, 'm2'), { now: edit(t.mine) });
  for (const r of [Y.merge(null, t.mine, t.theirs), Y.merge(null, t.theirs, t.mine)]) {
    assert.equal(mem(r.data, 'm2'), undefined);
    assert.ok(!r.data.slots.some(s => s.mid === 'm2'));
  }
});

test('39. 같은 id 레슨이 한쪽 예정·다른 쪽 진행 → 진행. 양쪽 다르게 처리 → 그 회원 충돌', () => {
  const t = trio();
  L.applyStatus(t.theirs, les1(t.theirs, 'a2'), 'ok', null, { now: edit(t.theirs) });
  let r = Y.merge(null, t.mine, t.theirs);
  assert.equal(les1(r.data, 'a2').status, 'ok'); assert.deepEqual(r.conflicts, []);
  L.applyStatus(t.mine, les1(t.mine, 'a3'), 'ok', null, { now: edit(t.mine) });
  L.applyStatus(t.theirs, les1(t.theirs, 'a3'), 'noshow', null, { now: now() });
  r = Y.merge(null, t.mine, t.theirs);
  assert.deepEqual(keys(r), ['m:m1']); assert.deepEqual(r.conflicts[0].lids, ['a3']);
});

// ================= 동기화 판단 =================
test('40. 주인 확인: owner 다름 → 계정 확인, 주인 없고 겹치는 회원 없음 → 계정 확인, 겹침 → 합치기', () => {
  const local = baseState(), server = baseState();
  assert.equal(Y.ownerCheck(local, server, 'u1'), 'ok');
  assert.equal(Y.ownerCheck(local, server, 'u2'), 'account');
  delete local.owner;
  assert.equal(Y.ownerCheck(local, server, 'u2'), 'merge');
  const other = baseState({ members: [{ id: 'z1', name: '다른 코치 회원', total: 4 }] });
  assert.equal(Y.ownerCheck(local, other, 'u2'), 'account');
  assert.equal(Y.ownerCheck(local, baseState({ members: [] }), 'u2'), 'ok');
  // 받기 판단에서도 같은 결과
  const p = { hasRow: true, serverVer: 3, known: null, dirty: true, uid: 'u2', hasBase: false };
  assert.deepEqual(Y.pullPlan({ ...p, local: baseState(), server }), { act: 'account', why: 'owner' });
  assert.deepEqual(Y.pullPlan({ ...p, local, server: other }), { act: 'account', why: 'foreign' });
  const lm = clone(local); lm.lessons[1].status = 'ok';
  assert.deepEqual(Y.pullPlan({ ...p, local: lm, server }), { act: 'merge', twoWay: true });
  assert.deepEqual(Y.pullPlan({ ...p, local, server }), { act: 'adopt' });
});

test('41. 빈 데이터로 덮기: 올릴 데이터 회원·레슨 0, 서버 회원 있음 → 올리지 않음', () => {
  const empty = baseState({ members: [], lessons: [], products: [] });
  assert.equal(Y.blankOverwrite(empty, baseState()), true);
  // "빈 상태로 시작"(상품·장소만 있음)도 비어 있는 것으로 본다. 레슨만 있거나 회원만 있으면 비어 있지 않다
  assert.equal(Y.blankOverwrite({ products: [{ k: 'p0' }], venue: { name: '내 테니스장' }, members: [], lessons: [] }, { members: [{ id: 'x' }] }), true);
  assert.equal(Y.blankOverwrite({ members: [], lessons: [{ id: 'l' }] }, { members: [{ id: 'x' }] }), false);
  assert.equal(Y.blankOverwrite({ members: [{ id: 'x' }], lessons: [] }, { members: [{ id: 'x' }] }), false);
  assert.equal(Y.blankOverwrite({}, { members: [{ id: 'x' }] }), true);                    // 옛 형식(칸 없음)
  assert.equal(Y.blankOverwrite(baseState(), baseState()), false);
  assert.equal(Y.blankOverwrite(empty, baseState({ members: [] })), false);
  assert.equal(Y.blankOverwrite(empty, null), false);
});

test('42. 받은 내용을 반영해도 savedAt이 바뀌지 않는다', () => {
  const server = baseState({ savedAt: 12345 }), local = baseState({ savedAt: 99999 });
  const p = Y.pullPlan({ local, server, hasRow: true, serverVer: 5, known: 4, dirty: false, uid: 'u1', hasBase: true });
  assert.equal(p.act, 'replace'); assert.equal(p.data.savedAt, 12345);
  assert.deepEqual(p.data, baseState({ savedAt: 12345 }));           // 받은 내용 그대로 (다른 칸도 바뀌지 않음)
  const first = Y.pullPlan({ local: { members: [], lessons: [] }, server, hasRow: true, serverVer: 5, known: null, dirty: false, uid: 'u1' });
  assert.equal(first.act, 'replace'); assert.equal(first.data.savedAt, 12345);
  // 합친 결과의 savedAt도 지금 시각이 아니라 양쪽 중 나중 값
  const t = busyTrio();
  t.mine.savedAt = 5000; t.theirs.savedAt = 7000;
  assert.equal(Y.merge(t.base, t.mine, t.theirs).data.savedAt, 7000);
});

test('43. 합친 결과의 충돌·안내·충돌 카드 요약 어디에도 전화번호가 없다', () => {
  const t = renewBoth();
  L.deleteLesson(t.theirs, les1(t.theirs, 'b4'), { now: now() });
  L.applyStatus(t.mine, les1(t.mine, 'b4'), 'ok', null, { now: now() });
  Object.assign(mem(t.mine, 'm2'), { phone: '01099998888' }); Object.assign(mem(t.theirs, 'm2'), { phone: '01077776666' });
  const r = Y.merge(t.base, t.mine, t.theirs);
  const txt = JSON.stringify({ c: r.conflicts, n: r.notes, cards: r.conflicts.map(c => Y.conflictCard(r, c.key)) });
  for (const ph of [PHONE1, PHONE2, '01099998888', '01077776666']) assert.ok(!txt.includes(ph), ph);
  assert.ok(!/"phone"\s*:/.test(txt));                       // 전화번호 칸 없음 (안내에 "연락처를 양쪽에서 고침" 같은 칸 이름은 있을 수 있음)
  // 기록(hist)에도 전화번호가 들어가지 않는다
  const d = Y.applyPicks(r, { 'm:m1': 'mine' });
  assert.ok(!/0109999|0107777|01011112222/.test(JSON.stringify(d.hist)));
});

// ================= 그 밖의 판단 =================
test('받기 판단: 줄 없음 → 올림(버전 0) / 같은 버전 → 바뀜 있으면 올림 / 다른 버전 → 바꿈 또는 합침', () => {
  const local = baseState(), server = baseState();
  const P = o => Y.pullPlan({ local, server, hasRow: true, serverVer: 5, known: 5, dirty: false, uid: 'u1', hasBase: true, ...o });
  assert.deepEqual(P({ hasRow: false, server: null }), { act: 'push', ver: 0 });
  assert.deepEqual(P({ hasRow: false, server: null, local: { members: [], lessons: [] } }), { act: 'none' });
  assert.deepEqual(P({}), { act: 'none' });
  assert.deepEqual(P({ dirty: true }), { act: 'push', ver: 5 });
  assert.equal(P({ known: 4 }).act, 'replace');
  assert.deepEqual(P({ known: 4, dirty: true }), { act: 'merge', twoWay: false });
  assert.deepEqual(P({ known: 4, dirty: true, hasBase: false }), { act: 'merge', twoWay: true });
  // 처음 맞추는 기기: 서버 회원 0명 → 이 기기 데이터를 올림
  assert.deepEqual(P({ known: null, server: baseState({ members: [] }) }), { act: 'push', ver: 5, claim: true });
});

test('합친 뒤 기록: 남은 횟수가 바뀐 회원마다 sync 한 줄 (이름·전화번호 없음)', () => {
  const t = trio();
  L.applyStatus(t.theirs, les1(t.theirs, 'a2'), 'ok', null, { now: edit(t.theirs) });
  const r = Y.merge(t.base, t.mine, t.theirs);
  const es = Y.syncHist(t.mine, r.data, { now: 7 });
  assert.deepEqual(es, [{ t: 7, ev: 'sync', mid: 'm1', l0: 3, l1: 2 }]);
  assert.equal(L.histLine(es[0]).change, '다른 기기 내용과 합침');
});

test('2자 비교: 기록으로 알 수 없는 고정 시간은 합집합 + 안내', () => {
  const t = trio();
  t.mine.slots = t.mine.slots.filter(s => s.id !== 's1');
  const r = Y.merge(null, t.mine, t.theirs);
  assert.ok(r.data.slots.some(s => s.id === 's1'));
  assert.ok(r.notes.some(n => n.code === 'slotsUnion'));
  assert.ok(!Y.merge(t.base, t.mine, t.theirs).data.slots.some(s => s.id === 's1'));   // 3자 비교면 지운 것 유지
});

// ================= 2차: 1차 검수(sync-qa-1) 재현 시나리오 =================
test('검수 🔴1. 양쪽이 같은 항목을 지움(레슨·결제·회원·고정 시간·그룹반·상품) → 오류 없이 지운 상태, 충돌 없음', () => {
  const cases = {
    lesson: S => L.deleteLesson(S, les1(S, 'a5'), { now: now() }),
    prepay: S => L.undoPrepay(S, S.payments.find(p => p.id === 'pp'), { now: now() }),
    member: S => L.deleteMember(S, mem(S, 'm2'), { now: now() }),
    slot: S => { S.slots = S.slots.filter(s => s.id !== 's9'); },
    group: S => { S.groups = []; },
    product: S => { S.products = S.products.filter(p => p.k !== 'p8'); },
  };
  for (const [name, f] of Object.entries(cases)) {
    const base = baseState();
    base.payments.push({ id: 'pp', mid: 'm1', date: '2026-12-20', how: '카드', plan: 'p4', amt: 200000, next: true, start: null });
    base.slots.push({ id: 's9', day: 1, time: '07:00' });
    const mine = clone(base), theirs = clone(base); f(mine); f(theirs);
    for (const b of [base, null]) {
      const r = Y.merge(b, mine, theirs);
      assert.deepEqual(r.conflicts, [], name);
      const d = r.data;
      if (name === 'lesson') assert.equal(les1(d, 'a5'), undefined);
      if (name === 'prepay') assert.ok(!d.payments.some(p => p.id === 'pp'));
      if (name === 'member') { assert.equal(mem(d, 'm2'), undefined); assert.ok(!d.slots.some(s => s.mid === 'm2')); }
      if (name === 'slot') assert.ok(!d.slots.some(s => s.id === 's9'));
      if (name === 'group') assert.equal(d.groups.length, 0);
      if (name === 'product') assert.ok(!d.products.some(p => p.k === 'p8'));
    }
  }
});

// m1 남은 0 (조정 3 + a1)
function zeroTrio() { const base = baseState(); base.members[0].base = 3; return { base, mine: clone(base), theirs: clone(base) }; }
test('검수 🔴2. 같은 회원에 양쪽이 기준본에 없던 결제를 새로 만듦(재등록·선결제 조합) → 그 회원 충돌 (3자·2자)', () => {
  const ops = {
    renew4: S => L.startRenew(S, mem(S, 'm1'), { p: P4, how: '카드', amt: 200000, today: '2026-12-22', now: now() }),
    renew8: S => L.startRenew(S, mem(S, 'm1'), { p: P8, how: '카드', amt: 350000, today: '2026-12-22', now: now() }),
    prepay: S => L.recordPrepay(S, mem(S, 'm1'), { plan: 'p4', how: '카드', amt: 200000, today: '2026-12-22', now: now() }),
  };
  for (const [a, fa] of Object.entries(ops)) for (const [b, fb] of Object.entries(ops)) {
    const t = zeroTrio(); fa(t.mine); fb(t.theirs);
    assert.deepEqual(keys(Y.merge(t.base, t.mine, t.theirs)), ['m:m1'], `${a}+${b} 3자`);
    assert.deepEqual(keys(Y.merge(null, t.mine, t.theirs)), ['m:m1'], `${a}+${b} 2자`);
    // 고르면 결제는 한쪽 것만 (이중 결제 없음)
    const r = Y.merge(t.base, t.mine, t.theirs);
    for (const side of ['mine', 'theirs']) {
      const d = Y.applyPicks(r, { 'm:m1': side });
      assert.equal(d.payments.filter(p => p.mid === 'm1').length, 2, `${a}+${b} ${side}`);
    }
  }
});

test('검수 치명 1 (결정 7). 한쪽 레슨 처리만 + 다른 쪽 같은 회원 재등록만 → 묻지 않고 기록 순서대로 다시 계산 (한 기기에서 순서대로 한 결과와 같음)', () => {
  // P1: 남은 0에서 폰이 a2(12/8) 진행 → -1, 그 뒤 PC가 12/22 8회 재등록 → 초과 1회 정산 → 남은 7
  let t = zeroTrio();
  L.applyStatus(t.mine, les1(t.mine, 'a2'), 'ok', null, { now: edit(t.mine) });
  const tok = L.startRenew(t.theirs, mem(t.theirs, 'm1'), { p: P8, how: '카드', amt: 350000, today: '2026-12-22', now: edit(t.theirs) });
  let r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(r.conflicts, []);
  let m = mem(r.data, 'm1');
  assert.equal(left(r.data, 'm1'), 7); assert.equal(m.carry, 1); assert.equal(m.total, 8); assert.equal(m.since, '2026-12-22');
  assert.deepEqual(r.data.payments.filter(p => p.mid === 'm1').map(p => p.id).sort(), ['pay1', tok.pay.id].sort());
  assert.equal(les1(r.data, 'a2').status, 'ok');
  assert.deepEqual(r.notes.filter(n => n.code === 'replay'), [{ code: 'replay', mid: 'm1', left: 7 }]);
  // 이 기기/다른 기기 자리를 바꿔도 같은 결과
  assert.equal(left(Y.merge(t.base, t.theirs, t.mine).data, 'm1'), 7);
  // P1b: 오늘(12/22) 레슨 a4 진행 → 그 뒤 같은 날 8회 재등록: a4는 지난 등록분(pre) → 남은 8
  t = trio();
  L.applyStatus(t.mine, les1(t.mine, 'a4'), 'ok', null, { now: edit(t.mine) });
  L.startRenew(t.theirs, mem(t.theirs, 'm1'), { p: P8, how: '카드', amt: 350000, today: '2026-12-22', now: edit(t.theirs) });
  r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(r.conflicts, []); assert.equal(left(r.data, 'm1'), 8); assert.equal(les1(r.data, 'a4').pre, true);
  // 순서가 반대(재등록 먼저, 그 뒤 a4 진행)면 a4는 새 등록분 1회차 → 남은 7
  t = trio();
  L.startRenew(t.theirs, mem(t.theirs, 'm1'), { p: P8, how: '카드', amt: 350000, today: '2026-12-22', now: edit(t.theirs) });
  L.applyStatus(t.mine, les1(t.mine, 'a4'), 'ok', null, { now: edit(t.mine) });
  r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(r.conflicts, []); assert.equal(left(r.data, 'm1'), 7); assert.equal(les1(r.data, 'a4').pre, undefined);
  // 선결제만 + 레슨 처리만: 남은 횟수 그대로 계산, 안 쓴 선결제 1
  t = trio();
  L.recordPrepay(t.theirs, mem(t.theirs, 'm1'), { plan: 'p4', how: '카드', amt: 200000, today: '2026-12-22', now: edit(t.theirs) });
  L.applyStatus(t.mine, les1(t.mine, 'a2'), 'ok', null, { now: edit(t.mine) });
  r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(r.conflicts, []); assert.equal(left(r.data, 'm1'), 2); assert.equal(L.openPrepays(r.data, mem(r.data, 'm1')).length, 1);
});

test('검수 치명 1 (결정 7 밖). 자동 시작 여부를 모르거나 재등록이 아닌 등록 칸 변경 → 그대로 충돌로 묻고, 카드는 고른 뒤 결과를 보인다', () => {
  // 남은 0에서 선결제(PC) + 노쇼(폰): 순서대로였다면 자동 시작됐을 수도 있음 → 묻기
  let t = zeroTrio();
  L.recordPrepay(t.theirs, mem(t.theirs, 'm1'), { plan: 'p4', how: '카드', amt: 200000, today: '2026-12-22', now: edit(t.theirs) });
  L.applyStatus(t.mine, les1(t.mine, 'a4'), 'noshow', null, { now: edit(t.mine) });
  assert.deepEqual(keys(Y.merge(t.base, t.mine, t.theirs)), ['m:m1']);
  // 등록 횟수 변경 + 레슨 되돌림 → 묻기
  t = zeroTrio();
  L.setTotal(t.theirs, mem(t.theirs, 'm1'), 5, { now: edit(t.theirs) });
  L.applyStatus(t.mine, les1(t.mine, 'a1'), 'plan', null, { now: edit(t.mine) });
  const r = Y.merge(t.base, t.mine, t.theirs);
  assert.deepEqual(keys(r), ['m:m1']);
  const card = Y.conflictCard(r, 'm:m1');
  for (const side of ['mine', 'theirs']) {
    const d = Y.applyPicks(r, { 'm:m1': side });
    assert.equal(card[side].left, left(d, 'm1'));
    for (const l of card[side].lessons) assert.equal(l.status, d.lessons.find(x => x.date === l.date && x.mid === 'm1')?.status ?? 'none');
  }
  assert.equal(card.mine.left, 1); assert.equal(card.theirs.left, 2);   // 손 계산: 4-(3+0) / 5-(3+0) (폰의 a1 되돌림은 어느 쪽이든 남음)
  // 양쪽 모두 새 결제 → 묻기
  t = zeroTrio();
  L.startRenew(t.mine, mem(t.mine, 'm1'), { p: P4, how: '카드', amt: 200000, today: '2026-12-22', now: edit(t.mine) });
  L.startRenew(t.theirs, mem(t.theirs, 'm1'), { p: P8, how: '카드', amt: 350000, today: '2026-12-22', now: edit(t.theirs) });
  assert.deepEqual(keys(Y.merge(t.base, t.mine, t.theirs)), ['m:m1']);
});

test('검수 🔴4. 같은 기기 탭 두 개: 기준본 판이 아는 버전과 다르면 쓰지 않아 다른 탭의 처리·선결제가 지워지지 않는다', () => {
  const v5 = baseState();
  // 탭1: a2 진행 + 선결제 → v6으로 올림, 기준본 = { tag: 6, data: v6 }
  const v6 = clone(v5);
  L.applyStatus(v6, les1(v6, 'a2'), 'ok', null, { now: now() });
  const pay = L.recordPrepay(v6, mem(v6, 'm2'), { plan: 'p8', how: '카드', amt: 350000, today: '2026-12-22', now: now() });
  const stored = { tag: 6, data: clone(v6) };
  // 탭2: 아직 v5 화면, 아는 버전 5. 메모만 고침 → 올리기 거절 → 받기 → 합치기
  const tab2 = clone(v5); les1(tab2, 'a3').memo = '메모'; tab2.savedAt = now();
  assert.equal(Y.baseFor(stored, 5), null);                   // 판이 다르면 기준본 없음
  assert.equal(Y.baseFor(stored, 6), stored.data);
  assert.equal(Y.baseFor({ data: v6 }, 6), null);             // 옛 형식(판 표시 없음)은 쓰지 않음
  const r = Y.merge(Y.baseFor(stored, 5), tab2, v6);
  assert.deepEqual(r.conflicts, []);
  assert.equal(les1(r.data, 'a2').status, 'ok');
  assert.ok(r.data.payments.some(p => p.id === pay.id));
  assert.equal(les1(r.data, 'a3').memo, '메모');
  // (잘못된 기준본으로 3자 비교하면 지워지는 것을 확인: 이 때문에 판 표시가 필요)
  assert.equal(les1(Y.merge(v6, tab2, v6).data, 'a2').status, 'plan');
});

test('검수 🟡1. 2자 비교: 기록의 마지막 상태 변경으로 판단 (오래된 "진행"이 "되돌림"을 이기지 않음)', () => {
  const b = baseState();
  L.applyStatus(b, les1(b, 'a2'), 'ok', null, { now: now() });
  const mine = clone(b), theirs = clone(b);
  L.applyStatus(theirs, les1(theirs, 'a2'), 'plan', null, { now: now(), via: 'undo' });
  for (const r of [Y.merge(null, mine, theirs), Y.merge(null, theirs, mine)]) {
    assert.equal(les1(r.data, 'a2').status, 'plan'); assert.deepEqual(r.conflicts, []);
    assert.equal(left(r.data, 'm1'), 3);
  }
  // 노쇼 → 진행으로 고친 쪽이 이김
  const c = clone(b); L.applyStatus(c, les1(c, 'a2'), 'noshow', null, { now: now() });
  assert.equal(les1(Y.merge(null, mine, c).data, 'a2').status, 'noshow');
  // 2자 비교 첫 맞추기: 한쪽이 더 최신일 뿐이면(재등록이 이 기기에만, 레슨 처리도 이 기기 쪽) 가짜 충돌 없음
  const old = baseState(), cur = clone(old);
  L.applyStatus(cur, les1(cur, 'a2'), 'ok', null, { now: now() });
  L.startRenew(cur, mem(cur, 'm2'), { p: P8, how: '카드', amt: 350000, today: '2026-12-22', now: now() });
  const r2 = Y.merge(null, cur, old);
  assert.ok(!r2.conflicts.some(x => x.key === 'm:m1'));
});

// ---------- 무작위 성질 시험 (고정 시드) ----------
function rng(seed) { let s = seed >>> 0; return n => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; }; }
function fuzzBase() {
  const S = { products: [clone(P4), clone(P8)], members: [], lessons: [], payments: [], hist: [], gen: ['2026-12'], slots: [], groups: [{ id: 'g1', name: 'G', people: [] }], savedAt: 1 };
  for (let i = 0; i < 3; i++) {
    S.members.push({ id: 'm' + i, name: 'n' + i, phone: '0100000000' + i, total: 4, base: 0, since: '2026-12-01', plan: 'p4' });
    S.slots.push({ id: 's' + i, mid: 'm' + i, day: i + 1, time: '19:00' });
    for (let d = 1; d <= 6; d++) S.lessons.push({ id: `l${i}_${d}`, mid: 'm' + i, date: `2026-12-${String(d * 4).padStart(2, '0')}`, time: '19:00', status: 'plan', slotId: 's' + i });
  }
  return S;
}
function fuzzAct(S, R, clock) {
  const k = R(10), m = S.members[R(Math.max(1, S.members.length))];
  clock.t += 1000; S.savedAt = clock.t; const t = clock.t + R(500);
  if (!m) return;
  const ls = S.lessons.filter(l => l.mid === m.id), l = ls[R(Math.max(1, ls.length))];
  if (k === 0 && l) L.processLesson(S, l, ['ok', 'noshow', 'plan', 'miss'][R(4)], R(2) ? '사정' : null, { now: t, today: '2026-12-31' });
  if (k === 1 && l) L.deleteLesson(S, l, { now: t });
  if (k === 2) L.recordPrepay(S, m, { plan: 'p4', how: '카드', amt: 1, today: '2026-12-2' + R(9), now: t });
  if (k === 3) L.startRenew(S, m, { p: R(2) ? P4 : P8, how: '카드', amt: 1, today: '2026-12-1' + R(9), now: t });
  if (k === 4) L.setUsed(S, m, R(5), { now: t });
  if (k === 5 && R(4) === 0) L.deleteMember(S, m, { now: t });
  if (k === 6 && l) l.memo = 'x' + R(3);
  if (k === 7) { const p = S.payments.find(x => x.mid === m.id && x.next && !x.start); if (p) L.undoPrepay(S, p, { now: t }); }
  if (k === 8) S.lessons.push({ id: 'n' + t + R(99), mid: m.id, date: '2027-01-0' + (1 + R(8)), time: '19:00', status: 'plan', slotId: 's' + m.id.slice(1) });
  if (k === 9) { S.pay = { rate: R(100) }; if (R(3) === 0) S.groups = R(2) ? [] : [{ id: 'g1', name: 'G' + R(3), people: [] }]; }
}
test('무작위 성질 시험 (고정 시드 2000회 × 3자·2자): 오류 없음, 기록 줄지 않음, 충돌 아닌 결과에서 결제·처리 레슨 유실 없음, id 중복 없음', () => {
  const R = rng(20261222), clock = { t: 1000 };
  let runs = 0, confl = 0;
  const uniq = (d, what) => { for (const k of ['lessons', 'payments', 'members', 'slots']) { const ids = d[k].map(x => x.id); assert.equal(new Set(ids).size, ids.length, `${what} ${k} id 중복`); } };
  const histOk = (d, u, what) => { const ks = new Set(d.hist.map(Y.histKey)); assert.ok(u.every(e => ks.has(Y.histKey(e))), `${what} 기록 유실`); };
  for (let it = 0; it < 2000; it++) {
    const B = fuzzBase(); for (let i = R(4); i > 0; i--) fuzzAct(B, R, clock);
    const M = clone(B), T = clone(B);
    for (let i = 1 + R(4); i > 0; i--) fuzzAct(M, R, clock);
    for (let i = 1 + R(4); i > 0; i--) fuzzAct(T, R, clock);
    const u = Y.unionHist(B.hist, M.hist, T.hist);
    for (const b of [B, null]) {
      runs++;
      const what = `#${it} ${b ? '3자' : '2자'}`;
      const r = Y.merge(b, M, T);
      histOk(r.data, u, what); uniq(r.data, what);
      assert.ok(!/0100000000/.test(JSON.stringify([r.conflicts, r.notes])), what + ' 전화번호');
      if (r.conflicts.length) {
        confl++;
        for (const side of ['mine', 'theirs']) {
          const d = Y.applyPicks(r, Object.fromEntries(r.conflicts.map(c => [c.key, side])), { now: 1 });
          histOk(d, u, what + ' 고른 뒤'); uniq(d, what + ' 고른 뒤');
          for (const c of r.conflicts) Y.conflictCard(r, c.key);
        }
        continue;
      }
      if (!b) continue;                                       // 유실 검사는 기준본이 있는 3자 비교에서
      const bp = new Set(B.payments.map(p => p.id)), rp = new Set(r.data.payments.map(p => p.id));
      const bl = new Map(B.lessons.map(l => [l.id, l])), rl = new Map(r.data.lessons.map(l => [l.id, l]));
      const live = new Set(r.data.members.map(m => m.id));
      for (const S of [M, T]) {
        for (const p of S.payments) if (!bp.has(p.id) && live.has(p.mid)) assert.ok(rp.has(p.id), what + ' 새 결제 유실');
        for (const l of S.lessons) { const o = bl.get(l.id); if (l.status !== 'plan' && (!o || o.status !== l.status)) assert.ok(rl.has(l.id) && rl.get(l.id).status !== 'plan', what + ' 처리 레슨 유실'); }
      }
      // 같은 회원에 양쪽이 각각 새 결제 → 반드시 충돌이었어야 함
      for (const m of B.members) assert.ok(!(M.payments.some(p => p.mid === m.id && !bp.has(p.id)) && T.payments.some(p => p.mid === m.id && !bp.has(p.id))), what + ' 이중 결제');
      // 다시 합쳐도 그대로 (수렴)
      const again = Y.merge(T, r.data, T);
      assert.deepEqual(again.conflicts, []);
    }
  }
  assert.equal(runs, 4000); assert.ok(confl > 100 && confl < runs);
});

test('검수 2차 중요 2. 2자 비교: 이 기기에서 진행→예정→삭제한 레슨이 서버의 옛 "진행" 때문에 되살아나지 않는다', () => {
  const b = baseState();
  L.applyStatus(b, les1(b, 'a2'), 'ok', null, { now: now() });           // 서버(옛 판): a2 진행
  const mine = clone(b);
  L.applyStatus(mine, les1(mine, 'a2'), 'plan', null, { now: now(), via: 'undo' });
  L.deleteLesson(mine, les1(mine, 'a2'), { now: now() });
  const mine2 = clone(b);                                                // 노쇼 → 진행 → 삭제
  L.applyStatus(mine2, les1(mine2, 'a2'), 'noshow', null, { now: now() });
  L.applyStatus(mine2, les1(mine2, 'a2'), 'ok', null, { now: now() });
  L.deleteLesson(mine2, les1(mine2, 'a2'), { now: now() });
  for (const m of [mine, mine2]) for (const r of [Y.merge(null, m, b), Y.merge(null, b, m)]) {
    assert.equal(les1(r.data, 'a2'), undefined);
    assert.equal(left(r.data, 'm1'), 3);                                 // 4 - a1
    assert.ok(!r.notes.some(n => n.code === 'keptDeleted'));
  }
  // 지운 뒤 다른 기기에서 처리한 기록이 있으면 남긴다 (명세 F)
  const t2 = clone(b); const m3 = clone(b);
  L.deleteLesson(m3, les1(m3, 'a3'), { now: now() });
  L.applyStatus(t2, les1(t2, 'a3'), 'ok', null, { now: now() });
  t2.hist = Y.unionHist(t2.hist, m3.hist);                               // 다른 기기가 삭제 기록을 안 뒤에 처리한 경우는 없음 → 기록만 합쳐 시각 순서 확인
  const r3 = Y.merge(null, m3, t2);
  assert.equal(les1(r3.data, 'a3').status, 'ok');
});

// ---------- 2차 검수 중요 4: "한 기기에서 순서대로 한 결과"와 회원별 비교 (고정 시드) ----------
// 행동 기술자를 먼저 뽑고(이 기기 쪽 → 다른 기기 쪽 순서로 시각이 커짐), 각 쪽에 적용한다.
// 충돌 없는 결과의 회원별 (남은 횟수, 결제 수, 안 쓴 선결제 수, 금액 합)이 "이 기기 다음 다른 기기" 또는 반대 순서로
// 한 기기에서 한 결과 중 하나와 같아야 한다. 예외: 한쪽이 지운 레슨을 다른 쪽이 처리해 남긴 경우(명세 F, keptDeleted).
const FP = [{ k: 'p4', n: '4', c: 4, f: 1, type: 'regular' }, { k: 'p8', n: '8', c: 8, f: 2, type: 'regular' }];
const fdd = d => `2026-12-${String(d).padStart(2, '0')}`;
function oBase(R) {
  const S = { products: clone(FP), members: [], lessons: [], payments: [], hist: [], gen: [], slots: [], groups: [], savedAt: 1 };
  for (let i = 0; i < 3; i++) {
    S.members.push({ id: 'm' + i, name: 'n' + i, phone: '0100000000' + i, total: 4, base: R(4), since: '2026-12-01', plan: 'p4' });
    S.payments.push({ id: 'pb' + i, mid: 'm' + i, date: '2026-12-01', how: 'c', plan: 'p4', amt: 1, start: '2026-12-01' });
    S.slots.push({ id: 's' + i, mid: 'm' + i, day: i + 1, time: '19:00' });
    for (let d = 1; d <= 7; d++) S.lessons.push({ id: `l${i}_${d}`, mid: 'm' + i, date: fdd(d * 4), time: '19:00', status: 'plan', slotId: 's' + i });
  }
  return S;
}
function oPick(R, clock) {
  const mi = 'm' + R(3);
  return { k: R(13), mi, li: `l${mi.slice(1)}_${1 + R(7)}`, st: ['ok', 'noshow', 'plan', 'miss', 'off'][R(5)], day: 10 + R(20), n: R(5), p: R(2), pre: R(2), t: (clock.t += 5000) };
}
function oApply(S, a, ctx) {
  const m = S.members.find(x => x.id === a.mi), l = S.lessons.find(x => x.id === a.li);
  const o = { now: a.t, today: '2026-12-31' };
  switch (a.k) {
    case 0: case 1: if (l) L.processLesson(S, l, a.st, a.st === 'miss' ? '사정' : null, o); return;
    case 2: if (l) L.deleteLesson(S, l, o); return;
    case 3: if (m) L.recordPrepay(S, m, { plan: FP[a.p].k, how: 'c', amt: FP[a.p].f, today: fdd(a.day), now: a.t }); return;
    case 4: if (m) { const pp = a.pre ? L.openPrepays(S, m)[0] : undefined; const p = pp ? FP.find(x => x.k === pp.plan) : FP[a.p]; const tok = L.startRenew(S, m, { p, how: 'c', amt: p.f, today: fdd(a.day), now: a.t, prepay: pp }); if (tok) ctx.renew = tok; } return;
    case 5: if (m) L.setUsed(S, m, a.n, o); return;
    case 6: if (m) L.setTotal(S, m, [4, 8, 6][a.p + a.pre], o); return;
    case 7: if (m) { const pp = S.payments.find(p => p.mid === m.id && p.next && !p.start); if (pp) L.undoPrepay(S, pp, o); } return;
    case 8: if (ctx.renew && ctx.renew.mid === a.mi && m) { const tok = { ...ctx.renew, pay: S.payments.find(p => p.id === ctx.renew.pay.id) || ctx.renew.pay, preL: ctx.renew.preL.map(x => S.lessons.find(y => y.id === x.id)).filter(Boolean), frozen: [] }; L.undoRenew(S, tok, o); ctx.renew = null; } return;
    case 9: if (l) L.moveLesson(S, l, fdd(a.day), '19:00', o); return;
    case 10: if (l) l.memo = 'x' + a.n; return;
    case 11: if (m && a.n === 0) L.deleteMember(S, m, o); return;                      // 회원 삭제 (가끔)
    case 12: if (m && !S.lessons.some(x => x.slotId === 's' + m.id.slice(1) && x.date === '2027-01-0' + (1 + a.p))) S.lessons.push({ id: 'g' + a.t, mid: m.id, date: '2027-01-0' + (1 + a.p), time: '19:00', status: 'plan', slotId: 's' + m.id.slice(1) }); return;   // 자동 생성 (양쪽 같은 칸·날짜 가능)
  }
}
const oRun = (S0, acts) => { const S = clone(S0), c = {}; for (const a of acts) oApply(S, a, c); if (acts.length) S.savedAt = Math.max(...acts.map(a => a.t)); return S; };
const oSum = S => Object.fromEntries(S.members.map(m => [m.id, stableSum(S, m)]));
const stableSum = (S, m) => JSON.stringify([L.leftRaw(S, m), S.payments.filter(p => p.mid === m.id).length, L.openPrepays(S, m).length, S.payments.filter(p => p.mid === m.id).reduce((a, p) => a + (+p.amt || 0), 0)]);
function oCheck(r, M, T, am, at, what) {
  const s1 = oSum(oRun(M, at)), s2 = oSum(oRun(T, am)), got = oSum(r.data);
  const F = new Set(r.notes.filter(n => n.code === 'keptDeleted').map(n => n.mid));
  for (const [mid, g] of Object.entries(got)) {
    if (F.has(mid)) continue;
    assert.ok(g === s1[mid] || g === s2[mid], `${what} ${mid}: ${g} / ${s1[mid]} / ${s2[mid]}`);
  }
}
test('무작위 순서 비교 (고정 시드 3000회): 충돌 없는 3자 결과 = 한 기기에서 순서대로 한 결과, 2자 결과도 돈 검사, 고르기 무작위 조합, 수렴', () => {
  const R = rng(777), clock = { t: 1e6 };
  let n3 = 0, n2 = 0, nc = 0, nrp = 0;
  for (let it = 0; it < 3000; it++) {
    const B = oBase(R), c0 = {};
    for (let i = R(3); i > 0; i--) oApply(B, oPick(R, clock), c0);
    const am = [], at = [];
    for (let i = 1 + R(3); i > 0; i--) am.push(oPick(R, clock));
    for (let i = 1 + R(3); i > 0; i--) at.push(oPick(R, clock));
    const M = oRun(B, am), T = oRun(B, at), what = '#' + it;
    const u = Y.unionHist(B.hist, M.hist, T.hist);
    const r = Y.merge(B, M, T);
    const ks = new Set(r.data.hist.map(Y.histKey)); assert.ok(u.every(e => ks.has(Y.histKey(e))), what + ' 기록 유실');
    for (const k of ['lessons', 'payments', 'members', 'slots']) { const ids = r.data[k].map(x => x.id); assert.equal(new Set(ids).size, ids.length, what + ' id 중복 ' + k); }
    const fresh = r.data.lessons.filter(l => String(l.id).startsWith('g')).map(l => l.slotId + l.date);
    assert.equal(new Set(fresh).size, fresh.length, what + ' 자동 생성 중복');
    if (r.notes.some(n => n.code === 'replay')) nrp++;
    if (!r.conflicts.length) {
      n3++; oCheck(r, M, T, am, at, what + ' 3자');
      // 수렴: 합친 결과를 양쪽 어느 기기와 다시 합쳐도(기준본 = 그 기기 판) 내용이 그대로
      for (const [b2, other] of [[T, T], [M, M]]) { const r2 = Y.merge(b2, r.data, other); assert.deepEqual(r2.conflicts, [], what + ' 수렴'); { const a = Y.stable(canon({ ...r2.data, hist: [], syncWhy: undefined })), b = Y.stable(canon({ ...r.data, hist: [], syncWhy: undefined })); if (a !== b) { let i = 0; while (a[i] === b[i]) i++; assert.fail(what + ' 수렴 내용 ' + a.slice(i - 150, i + 80) + ' ||| ' + b.slice(i - 150, i + 80)); } } }
    } else {
      nc++;
      // 고르기 무작위 조합: 기록 유실·id 중복 없음, 카드 남은 횟수 = 그쪽만 고른 실제 결과
      const picks = Object.fromEntries(r.conflicts.map(c => [c.key, R(2) ? 'mine' : 'theirs']));
      const d = Y.applyPicks(r, picks, { now: 1 });
      const k2 = new Set(d.hist.map(Y.histKey)); assert.ok(u.every(e => k2.has(Y.histKey(e))), what + ' 고른 뒤 기록');
      for (const k of ['lessons', 'payments']) { const ids = d[k].map(x => x.id); assert.equal(new Set(ids).size, ids.length, what + ' 고른 뒤 id 중복'); }
      for (const c of r.conflicts) if (c.kind === 'm') {
        const card = Y.conflictCard(r, c.key);
        for (const side of ['mine', 'theirs']) if (!card[side].deleted && card[side].left != null) {
          const one = Y.applyPicks(r, { [c.key]: side }, { now: 1 }), mm = one.members.find(x => x.id === c.id);
          if (mm) assert.equal(card[side].left, L.leftRaw(one, mm), what + ' 카드 남은 횟수');
        }
        assert.ok(!/0100000000/.test(JSON.stringify(card)), what + ' 카드 전화번호');
      }
    }
    // 2자 비교: 충돌 없는 결과도 돈 검사
    const r2 = Y.merge(null, M, T);
    if (!r2.conflicts.length) { n2++; oCheck(r2, M, T, am, at, what + ' 2자'); }
  }
  assert.ok(n3 > 1500 && nc > 50 && n2 > 300 && nrp > 5, JSON.stringify({ n3, nc, n2, nrp }));
});

// ---------- 3차 검수 중요 5: 두 기기가 여러 번 번갈아 받기·올리기 (서버 버전 확인·합치기·고르기 흉내, 고정 시드) ----------
// 충돌이 한 번도 없던 실행: 최종 서버 데이터의 회원별 (남은 횟수, 결제 수, 안 쓴 선결제, 금액, 레슨 상태·pre) =
// 모든 행동을 시각 순서대로 한 기기에서 한 결과. 어떤 실행이든 기록 유실 0, 말없이 사라진 결제 0.
test('여러 번 번갈아 동기화 (고정 시드 2 × 600회): 순서대로 한 결과와 같음, 기록·결제 유실 없음', () => {
  const PL7 = [{ k: 'p4', n: '4', c: 4, f: 1, type: 'regular' }, { k: 'p8', n: '8', c: 8, f: 2, type: 'regular' }];
  const T0 = Date.UTC(2026, 11, 1, 3), ymdT = t => new Date(t + 9 * 3600000).toISOString().slice(0, 10), d3 = d => `2026-12-${String(d).padStart(2, '0')}`;
  const summ = S => JSON.stringify(S.members.map(m => [m.id, L.leftRaw(S, m), S.payments.filter(p => p.mid === m.id).length, L.openPrepays(S, m).length, S.payments.filter(p => p.mid === m.id).reduce((a, p) => a + (+p.amt || 0), 0), S.lessons.filter(l => l.mid === m.id).map(l => l.id + ':' + (l.status || 'plan') + (l.pre ? 'P' : '')).sort().join(',')]));
  let total = 0, clean = 0, confl = 0;
  for (const seed0 of [11, 12]) {
    const R = rng(seed0);
    for (let it = 0; it < 600; it++) {
      const B = { products: clone(PL7), members: [], lessons: [], payments: [], hist: [], gen: [], slots: [], groups: [], savedAt: 1 };
      for (let i = 0; i < 2; i++) {
        B.members.push({ id: 'm' + i, name: 'n', total: 4, base: R(5), since: '2026-12-01', plan: 'p4' });
        B.payments.push({ id: 'pb' + i, mid: 'm' + i, date: '2026-12-01', how: 'c', plan: 'p4', amt: 1, start: '2026-12-01' });
        for (let d = 1; d <= 8; d++) B.lessons.push({ id: `l${i}_${d}`, mid: 'm' + i, date: d3(d * 3), time: '19:00', status: 'plan', slotId: 's' + i });
      }
      const server = { data: clone(B), ver: 1 }, dev = [0, 1].map(() => ({ S: clone(B), base: clone(B), known: 1, dirty: false, pp: [] }));
      const G = clone(B), all = new Map(), made = new Set(); let stale = false, conflicted = false, t = T0 + R(5) * 3600000;
      const sync = (D, depth = 0) => {
        assert.ok(depth < 8, 'stuck');
        const sv = server.ver, row = server.data;
        const P = Y.pullPlan({ local: D.S, server: row, hasRow: true, serverVer: sv, known: D.known, dirty: D.dirty, uid: 'u', hasBase: !!D.base });
        if (P.act === 'replace') { const nx = clone(row); nx.hist = Y.unionHist(D.S.hist, nx.hist); D.S = nx; D.known = sv; D.base = clone(row); D.dirty = nx.hist.length > row.hist.length; }
        else if (P.act === 'merge') {
          const r = Y.merge(P.twoWay ? null : D.base, D.S, row, { owner: 'u' });
          let data = r.data;
          if (r.conflicts.length) { conflicted = true; data = Y.applyPicks(r, Object.fromEntries(r.conflicts.map(c => [c.key, R(2) ? 'mine' : 'theirs'])), { now: t }); }
          D.S = data; D.known = sv; D.base = clone(row); D.dirty = !Y.sameContent(D.S, row);
        } else if (P.act === 'adopt') { D.known = sv; D.base = clone(row); D.dirty = false; }
        if (D.dirty) {
          if (server.ver !== D.known) return sync(D, depth + 1);   // 버전 다름(-1) → 다시 받기
          server.ver++; server.data = clone(D.S); D.known = server.ver; D.base = clone(D.S); D.dirty = false;
        }
      };
      const steps = 4 + R(10);
      for (let s = 0; s < steps; s++) {
        t += (1 + R(30)) * 60000 * (R(4) === 0 ? 300 : 1);       // 몇 분 ~ 며칠
        const D = dev[R(2)];
        if (R(3) === 0) { sync(D); continue; }
        const k = R(11), mi = 'm' + R(2), li = `l${mi.slice(1)}_${1 + R(8)}`, st = ['ok', 'ok', 'noshow', 'plan', 'miss', 'off'][R(6)], n = R(5), pi = R(2), pre = R(2), day = 1 + R(27);
        const today = ymdT(t), o = { now: t, today }, h0 = D.S.hist.length, g0 = G.hist.length;
        const one = (S, who, isG) => {
          const m = S.members.find(x => x.id === mi), l = S.lessons.find(x => x.id === li);
          if (k <= 2 && l) L.processLesson(S, l, st, null, o);
          if (k === 3 && l && n === 0) L.deleteLesson(S, l, o);
          if (k === 4 && m) { const p = L.recordPrepay(S, m, { plan: PL7[pi].k, how: 'c', amt: PL7[pi].f, today, now: t }); if (p) { if (!isG) made.add(p.id); return p.id; } }
          if ((k === 5 || k === 6) && m) { const pp = pre ? L.openPrepays(S, m)[0] : undefined; const p = pp ? PL7.find(x => x.k === pp.plan) : PL7[pi]; const tok = L.startRenew(S, m, { p, how: 'c', amt: p.f, today, now: t, prepay: pp }); if (tok?.newPay && !isG) made.add(tok.pay.id); }
          if (k === 7 && m) { if (n % 2) L.setUsed(S, m, n, o); else L.setTotal(S, m, [4, 8, 6][pi + pre], o); }
          if (k === 8 && who) { const p = S.payments.find(x => x.id === who && x.next && !x.start); if (p) L.undoPrepay(S, p, o); }
          if (k === 9 && l) L.moveLesson(S, l, d3(day), '19:00', o);
          if (k === 10 && l) l.memo = 'x' + n;
          return null;
        };
        // 선결제 취소는 이 기기에서 만든 선결제(같은 행동으로 G에도 만든 것)를 가리킨다
        let pair = null; if (k === 8 && D.pp.length) pair = D.pp[R(D.pp.length)];
        const dId = one(D.S, pair?.[0]), gId = one(G, pair?.[1], true);
        if (k === 4 && dId && gId) D.pp.push([dId, gId]);
        D.S.savedAt = t; D.dirty = true;
        const sig = (S, n0) => JSON.stringify(S.hist.slice(n0).map(e => [e.ev || 'st', e.mid, e.lid, e.from, e.to, e.total, e.since, !!e.prepay, !!e.auto, e.ev === 'move' ? e.st : 0]).filter(x => x[0] !== 'settle'));
        if (sig(G, g0) !== sig(D.S, h0)) stale = true;                // 이 기기가 모르는 상태에서 한 행동 → 순서대로와 비교하지 않음
        for (const e of D.S.hist) all.set(Y.histKey(e), e);
      }
      for (let kx = 0; kx < 3; kx++) { sync(dev[0]); sync(dev[1]); }
      total++;
      const F = server.data, fk = new Set(F.hist.map(Y.histKey));
      assert.ok([...all.keys()].every(x => fk.has(x)), `${seed0}#${it} 기록 유실`);
      const undone = new Set(F.hist.filter(e => e.ev === 'prepayUndo' || (e.ev === 'renewUndo' && e.payRemoved)).map(e => e.pay));
      if (conflicted) { confl++; continue; }
      for (const id of made) assert.ok(F.payments.some(p => p.id === id) || undone.has(id), `${seed0}#${it} 결제 ${id} 말없이 사라짐`);
      if (stale) continue;
      clean++;
      assert.equal(summ(F), summ(G), `${seed0}#${it} 순서대로 한 결과와 다름`);
    }
  }
  assert.ok(clean > 500 && confl > 100, JSON.stringify({ total, clean, confl }));
});

// ---------- 레슨 노트: 하나씩 합치기 ----------
const nt = (d, t, x = {}) => ({ d: `2026-12-${d}`, t, v: '', ...x }), clip = p => ({ p, u: 'https://ex.com/' + p, x: '2027-01-20' });
const bothWays = (b, m, t) => { const x = Y.mergeNotes(b, m, t), y = Y.mergeNotes(b, t, m); assert.deepEqual(x, y); return x; };
test('노트: 한쪽 고정 + 다른 쪽 새 노트, 양쪽 새 노트 → 모두 남고 안내 없음', () => {
  const t = trio(); for (const S of [t.base, t.mine, t.theirs]) mem(S, 'm1').notes = [nt(10, 'A'), nt(11, 'B')];
  mem(t.mine, 'm1').notes[0].pin = true; mem(t.mine, 'm1').notes.push(nt(20, '폰')); mem(t.theirs, 'm1').notes.push(nt(15, 'PC')); edit(t.mine); edit(t.theirs);
  const r = Y.merge(t.base, t.mine, t.theirs), r2 = Y.merge(t.base, t.theirs, t.mine);
  assert.deepEqual(mem(r.data, 'm1').notes, [nt(10, 'A', { pin: true }), nt(11, 'B'), nt(15, 'PC'), nt(20, '폰')]);
  assert.deepEqual(mem(r2.data, 'm1').notes, mem(r.data, 'm1').notes); assert.deepEqual(r.conflicts, []); assert.deepEqual(r.notes, []);
});
test('노트: 영상 지우기 + 고정 → 영상은 지워지고 글은 고정, 영상만 있던 노트는 지워진 채', () => {
  const b = [nt(10, '글', { c: clip('p1') }), nt(10, '', { c: clip('p2') }), nt(10, '', { c: clip('p3') })];
  const m = [nt(10, '글'), b[2]], t = [{ ...b[0], pin: true }, { ...b[1], pin: true }, { ...b[2], pin: true }];
  assert.deepEqual(bothWays(b, m, t), [nt(10, '글', { pin: true }), { ...b[2], pin: true }]);
});
test('노트: 영상을 지우며 적은 댓글 번호(k)는 다른 기기의 고정과 합쳐도 남는다', () => {
  const b = [{ d: '2026-12-01', t: '백핸드', v: '', c: { p: 'u/1.mp4', u: 'https://x.test/1', x: '2026-12-31' } }];
  const [o] = bothWays(b, [{ d: '2026-12-01', t: '백핸드', v: '', k: 'nabc' }], [{ ...b[0], pin: true }]);
  assert.equal(o.k, 'nabc'); assert.equal(o.pin, true); assert.equal(o.c, undefined);
});
test('노트: 같은 내용이 여러 개면 개수대로, 고정 풀기는 바꾼 쪽대로', () => {
  const b = [nt(10, '같음'), nt(10, '같음'), nt(11, '고정', { pin: true })];
  assert.deepEqual(bothWays(b, [b[0], { ...b[1], pin: true }, b[2]], [...b.slice(0, 2), nt(11, '고정'), nt(12, '같음')]), [b[0], { ...b[1], pin: true }, nt(11, '고정'), nt(12, '같음')]);
  assert.equal(bothWays(b, [...b, nt(12, '새')], [...b, nt(12, '새'), nt(12, '새')]).length, 5);
});
test('노트: 기준본이 없으면 양쪽을 합치고, 같은 노트는 하나로 (한쪽이라도 고정이면 고정)', () => {
  assert.deepEqual(bothWays(null, [nt(10, 'A', { pin: true }), nt(12, '폰')], [nt(10, 'A'), nt(11, 'PC')]), [nt(10, 'A', { pin: true }), nt(11, 'PC'), nt(12, '폰')]);
});
test('노트: 충돌에서 어느 쪽을 골라도 양쪽 노트가 남는다', () => {
  const t = trio(); L.applyStatus(t.mine, les1(t.mine, 'a2'), 'ok', null, { now: edit(t.mine) }); L.applyStatus(t.theirs, les1(t.theirs, 'a2'), 'noshow', null, { now: edit(t.theirs) });
  mem(t.mine, 'm1').notes = [nt(20, '폰')]; mem(t.theirs, 'm1').notes = [nt(21, 'PC')];
  const r = Y.merge(t.base, t.mine, t.theirs); assert.deepEqual(keys(r), ['m:m1']);
  for (const k of ['mine', 'theirs']) { const d = Y.applyPicks(r, { 'm:m1': k }); assert.deepEqual(mem(d, 'm1').notes.map(n => n.t), ['폰', 'PC']); assert.equal(les1(d, 'a2').status, k === 'mine' ? 'ok' : 'noshow'); }
});
test('노트: 무작위 3000회 — 순서를 바꿔도 같고, 새 노트는 안 사라지고, 지운 노트는 안 살아난다', () => {
  let s = 11; const rnd = k => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) % k; };
  for (let i = 0; i < 3000; i++) {
    let id = 0; const b = Array.from({ length: rnd(6) }, () => nt(10 + rnd(3), 'x' + rnd(3), { ...(rnd(3) ? {} : { c: clip('b' + id++) }), ...(rnd(4) ? {} : { pin: true }) })).sort((x, y) => x.d < y.d ? -1 : x.d > y.d ? 1 : 0);
    const side = w => { let a = clone(b); const cut = []; for (let k = rnd(4); k-- > 0;) { const n = a[rnd(a.length || 1)], op = rnd(3); if (op === 0) a.push(nt(12 + rnd(2), w + k)); else if (!n) continue; else if (op === 1) n.pin ? delete n.pin : n.pin = true; else if (n.c) { cut.push(n.c.p); delete n.c; if (rnd(2)) a = a.filter(z => z !== n); } } return [a.sort((x, y) => x.d < y.d ? -1 : x.d > y.d ? 1 : 0), cut]; };
    const [m, c1] = side('m'), [t, c2] = side('t'), out = bothWays(b, m, t);
    for (const n of [...m, ...t]) if (/^[mt]/.test(n.t)) assert.ok(out.some(z => z.t === n.t && z.d === n.d), `${i} 새 노트 사라짐`);
    assert.ok(!out.some(z => z.c && [...c1, ...c2].includes(z.c.p)), `${i} 지운 영상이 살아남`);
    assert.deepEqual(Y.mergeNotes(m, out, m), out); assert.ok(out.every((z, k) => !k || out[k - 1].d <= z.d));
  }
});

// ---------- 2단계 가: 시작일 ----------
const sB = () => ({ v: 1, savedAt: 10, members: [{ id: 'z', name: 'z', total: 4, base: 0, since: '2026-12-29', plan: 'p', rest: '' }], products: [{ k: 'p', n: '4회', c: 4, f: 1, min: 30 }], payments: [], groups: [], hist: [], gen: ['2027-01'], slots: [{ id: 's', mid: 'z', day: 2, time: '19:00', dur: 30 }], lessons: [{ id: 'l1', mid: 'z', date: '2027-01-05', time: '19:00', dur: 30, status: 'plan', slotId: 's' }, { id: 'l2', mid: 'z', date: '2027-01-12', time: '19:00', dur: 30, status: 'plan', slotId: 's' }] });
const later = S => { L.setSince(S, S.members[0], '2027-01-10', { now: 20 }); L.removeLessons(S, l => l.id === 'l1', 'since', { now: 20 }); S.savedAt = 20; return S; };
test('한 기기에서 시작일을 미루고 다른 기기에서 메모·고정 시간 길이를 바꾸면 둘 다 남음', () => {
  const a = later(sB()), b = sB(); b.members[0].memo = 'x'; b.slots[0].dur = 50; b.slots[0].skip = ['2027-01-19']; b.savedAt = 21;
  for (const r of [Y.merge(sB(), a, b), Y.merge(sB(), b, a)]) {
    assert.equal(r.conflicts.length, 0); const m = r.data.members[0], s = r.data.slots[0];
    assert.equal(m.since, '2027-01-10'); assert.equal(m.memo, 'x'); assert.equal(s.dur, 50); assert.deepEqual(s.skip, ['2027-01-19']);
    assert.deepEqual(r.data.lessons.map(l => l.id), ['l2']);
  }
});
test('한 기기에서 시작일을 미루고 다른 기기에서 그 전 레슨을 진행하면 말없이 합치지 않고 물음', () => {
  const a = later(sB()), b = sB(); L.applyStatus(b, b.lessons[0], 'ok', undefined, { now: 21 }); b.savedAt = 21;
  for (const r of [Y.merge(sB(), a, b), Y.merge(sB(), b, a)]) assert.ok(r.conflicts.some(c => c.key === 'm:z'));
});
test('상품 횟수를 바꾸며 선결제에 적은 횟수는 다른 기기의 레슨 처리와 충돌하지 않고, 어느 쪽에서든 남음', () => {
  const s0 = sB(); s0.payments = [{ id: 'q', mid: 'z', date: '2026-12-29', plan: 'p', amt: 1, next: true, start: null }];
  const a = JSON.parse(JSON.stringify(s0)), b = JSON.parse(JSON.stringify(s0)); a.payments[0].c = 4; a.products[0].c = 10; a.savedAt = 20;
  L.applyStatus(b, b.lessons[0], 'ok', undefined, { now: 21 }); b.savedAt = 21;
  for (const r of [Y.merge(s0, a, b), Y.merge(s0, b, a), Y.merge(null, a, b)]) { assert.equal(r.conflicts.length, 0); assert.equal(r.data.payments[0].c, 4); assert.equal(r.data.lessons[0].status, 'ok'); }
});
const back = S => { L.setSince(S, S.members[0], '2026-12-29', { now: 22 }); S.lessons.push({ id: 'new1', mid: 'z', date: '2027-01-05', time: '19:00', dur: 30, status: 'plan', slotId: 's' }); S.savedAt = 22; return S; };
test('시작일을 미뤘다 되돌려 다시 생긴 레슨: 다른 기기의 진행과 합쳐 한 건만 남고 한 번만 차감', () => {
  const a = back(later(sB())), b = sB(); L.applyStatus(b, b.lessons[0], 'ok', undefined, { now: 21 }); b.savedAt = 21;
  for (const base of [sB(), null]) for (const r of [Y.merge(base, a, b), Y.merge(base, b, a)]) {
    const d = r.data.lessons.filter(l => l.date === '2027-01-05'); assert.equal(d.length, 1);
    if (!r.conflicts.length) { assert.equal(d[0].status, 'ok'); assert.equal(L.leftRaw(r.data, r.data.members[0]), 3); }
    for (const side of ['mine', 'theirs']) { const p = Y.applyPicks(r, Object.fromEntries(r.conflicts.map(c => [c.key, side])), { now: 30 }); assert.equal(p.lessons.filter(l => l.date === '2027-01-05').length, 1); }
  }
  assert.equal(Y.merge(sB(), a, b).conflicts.length, 0);
});
test('시작일을 미뤘다 되돌려도, 미루기만 해도 다른 기기에서 옮긴 레슨은 그대로', () => {
  const b = sB(); L.moveLesson(b, b.lessons[0], '2027-01-06', '20:00', { now: 21 }); b.savedAt = 21;
  for (const a of [back(later(sB())), later(sB())]) for (const r of [Y.merge(sB(), a, b), Y.merge(sB(), b, a)]) {
    assert.equal(r.conflicts.length, 0); assert.deepEqual(r.data.lessons.map(l => l.date + l.time).sort(), ['2027-01-0620:00', '2027-01-1219:00']);
  }
});

// ---------- 2단계 나: 그룹반 결제 ----------
const gB = () => ({ ...sB(), groups: [{ id: 'g1', name: '반', people: [{ name: '가', base: 3, since: '2026-12-01', total: 4, abs: [], mk: [] }] }] });
const gp = (S, now) => L.gPay(S, S.groups[0], S.groups[0].people[0], { plan: 'gp', how: '카드', amt: 1000, c: 4, today: '2026-12-29', now });
const gl = S => L.gLeft(S, S.groups[0], S.groups[0].people[0]);
test('한 기기의 그룹 재등록과 다른 기기의 결석 체크는 묻지 않고 둘 다 남음', () => {
  const a = gB(), b = gB(); gp(a, 5e6); a.savedAt = 20; b.groups[0].people[0].abs = ['2027-01-05']; b.savedAt = 21;
  for (const r of [Y.merge(gB(), a, b), Y.merge(gB(), b, a)]) { assert.equal(r.conflicts.length, 0); assert.equal(r.data.payments.length, 1); assert.equal(gl(r.data), 5); assert.deepEqual(r.data.groups[0].people[0].abs, ['2027-01-05']); }
});
test('두 기기에서 같은 반원 결제를 따로 적으면 둘 다 남기고 알림, 지운 결제는 되살아나지 않음', () => {
  const a = gB(), b = gB(); gp(a, 6e6); gp(b, 6e6 + 9); a.savedAt = b.savedAt = 20;
  for (const base of [gB(), null]) { const r = Y.merge(base, a, b); assert.equal(r.data.payments.length, 2); assert.equal(r.notes.filter(n => n.code === 'gpay2').length, 1); }
  const c = JSON.parse(JSON.stringify(a)); L.gPayDel(c, c.groups[0], c.groups[0].people[0], c.payments[0], { now: 7e6 }); c.savedAt = 30;
  for (const base of [a, null]) for (const r of [Y.merge(base, a, c), Y.merge(base, c, a)]) { assert.equal(r.data.payments.length, 0); assert.equal(gl(r.data), 1); assert.equal(r.notes.filter(n => n.code === 'gpay2').length, 0); }
});
test('반원별 합치기: 한쪽은 새 반원과 결제, 다른 쪽은 결석·보강·새 반원 → 묻지 않고 모두 남음', () => {
  const s0 = gB(); s0.groups[0].people.push({ id: 'p2', name: '나', base: 0, since: '2026-12-01', total: 4, abs: ['2026-12-08'], mk: [] });
  const cp = () => JSON.parse(JSON.stringify(s0)), a = cp(), b = cp(), ga = a.groups[0], gb = b.groups[0];
  ga.people.push({ id: 'pa', name: '다', base: 0, since: '2026-12-29', total: 0, abs: [], mk: [] }); L.gPay(a, ga, ga.people[2], { how: '카드', amt: 5, c: 4, today: '2026-12-29', now: 8e6 }); ga.people[1].mk = ['2026-12-29']; ga.people[0].out = true; a.savedAt = 20;
  gb.people.push({ id: 'pb', name: '라', base: 0, since: '2026-12-29', total: 4, abs: [], mk: [] }); gb.people[0].abs = ['2026-12-15']; gb.people[1].abs = []; gb.people[1].mk = ['2026-12-29']; gb.name = '새이름'; b.savedAt = 21;
  const rs = [Y.merge(s0, a, b), Y.merge(s0, b, a)];
  for (const r of rs) {
    assert.equal(r.conflicts.length, 0); const g = r.data.groups[0], by = Object.fromEntries(g.people.map(p => [p.name, p]));
    assert.equal(g.people[0].name, '가'); assert.equal(g.people.length, 4); assert.equal(g.name, '새이름'); assert.deepEqual(by['가'].abs, ['2026-12-15']); assert.equal(by['가'].out, true); assert.deepEqual(by['나'].abs, []); assert.deepEqual(by['나'].mk, ['2026-12-29']);
    assert.equal(L.gLeft(r.data, g, by['다']), 4); assert.equal(r.data.payments.length, 1);
  }
});
test('같은 반원의 남은 횟수를 서로 다르게 고치면 묻고, 어느 쪽을 골라도 새 반원과 결석은 남음 (기준본이 없어도 새 반원은 남음)', () => {
  const a = gB(), b = gB(); L.gSetLeft(a, a.groups[0], a.groups[0].people[0], 3, { now: 1 }); L.gSetLeft(b, b.groups[0], b.groups[0].people[0], 0, { now: 2 });
  a.groups[0].people.push({ id: 'pa', name: '다', base: 0, since: '2026-12-29', total: 4, abs: [], mk: [] }); b.groups[0].people[0].abs = ['2026-12-15']; a.savedAt = 20; b.savedAt = 21;
  for (const base of [gB(), null]) { const r = Y.merge(base, a, b); assert.deepEqual(r.conflicts.map(c => c.key), ['g:g1']); const card = Y.conflictCard(r, 'g:g1'); assert.deepEqual([card.mine.left[0].n, card.theirs.left[0].n], [3, 0]);
    for (const [side, n] of [['mine', 3], ['theirs', 0]]) { const d = Y.applyPicks(r, { 'g:g1': side }, { now: 3 }), g = d.groups[0]; assert.equal(L.gLeft(d, g, g.people[0]), n); assert.ok(g.people.some(p => p.name === '다')); if (base) assert.deepEqual(g.people[0].abs, ['2026-12-15']); } }
});
test('한쪽에서 반을 없애면 다른 쪽에서 새로 생긴 예정 수업과 시간은 빠지고, 진행한 수업은 남음', () => {
  const a = gB(), b = gB(); a.groups[0].end = '2026-12-29'; a.savedAt = 20; b.slots.push({ id: 'gs', gid: 'g1', day: 2, time: '20:00', dur: 50 });
  b.lessons.push({ id: 'x1', gid: 'g1', date: '2027-01-05', time: '20:00', dur: 50, status: 'plan', slotId: 'gs' }, { id: 'x2', gid: 'g1', date: '2026-12-29', time: '20:00', dur: 50, status: 'ok' }); b.groups[0].name = '새이름'; b.savedAt = 21;
  for (const base of [gB(), null]) for (const [m, t] of [[a, b], [b, a]]) { const r = Y.merge(base, m, t), d = Y.applyPicks(r, { 'g:g1': m === a ? 'mine' : 'theirs' }, { now: 3 }); if (base) assert.equal(r.conflicts.length, 0); assert.ok(d.groups[0].end); assert.deepEqual(d.lessons.filter(l => l.gid).map(l => l.id), ['x2']); assert.ok(!d.slots.some(s => s.gid)); }
});
test('한쪽에서 반원을 빼고 다른 쪽에서 그 뒤 수업을 진행·결석 체크 → 묻지 않고, 뺀 뒤 수업은 안 셈', () => {
  const a = gB(), b = gB(); L.gOut(a, a.groups[0], a.groups[0].people[0], '2026-12-29'); a.savedAt = 20;
  b.lessons.push({ id: 'x2', gid: 'g1', date: '2026-12-30', time: '20:00', dur: 50, status: 'ok' }); b.groups[0].people[0].abs = ['2026-12-15']; b.savedAt = 21;
  for (const r of [Y.merge(gB(), a, b), Y.merge(gB(), b, a)]) { assert.equal(r.conflicts.length, 0); const p = r.data.groups[0].people[0]; assert.equal(p.out, true); assert.equal(gl(r.data), 1); assert.deepEqual(p.abs, ['2026-12-15']); }
});
test('자리 보류: 처음 연 날은 이른 쪽, 한쪽 답과 다른 쪽 레슨 처리는 함께 남고, 재등록과 겹치면 옛 답은 쓰지 않음', () => {
  const s0 = { ...gB(), members: [{ id: 'm', name: '가', total: 2, base: 0, since: '2026-12-01', rest: '', plan: 'p' }], products: [{ k: 'p', c: 4, f: 1 }], lessons: [{ id: 'a', mid: 'm', date: '2026-12-22', time: '10:00', status: 'ok', at: 1 }, { id: 'b', mid: 'm', date: '2026-12-29', time: '10:00', status: 'plan' }], payments: [], hist: [], savedAt: 1 };
  const cp = () => JSON.parse(JSON.stringify(s0)), a = cp(), b = cp(); a.rnAt = '2026-12-31'; b.rnAt = '2026-12-30'; a.savedAt = 30; b.savedAt = 20;
  L.setRn(a, a.members[0], 'think', { today: '2026-12-29', now: 5 }); L.processLesson(b, b.lessons[1], 'ok', undefined, { now: Date.parse('2026-12-29T12:00'), today: '2026-12-29' });
  for (const r of [Y.merge(s0, a, b), Y.merge(s0, b, a)]) { assert.equal(r.conflicts.length, 0); assert.equal(r.data.rnAt, '2026-12-30'); const x = L.rnState(r.data, r.data.members[0], '2026-12-31'); assert.deepEqual([x.k, x.a, x.until], ['hold', 'think', '2027-01-06']); }
  const c = cp(); c.lessons[1].status = 'ok'; const d = JSON.parse(JSON.stringify(c)), e = JSON.parse(JSON.stringify(c)); L.setRn(d, d.members[0], 'stop', { today: '2026-12-30', now: 6 }); L.startRenew(e, e.members[0], { p: { k: 'p', c: 4 }, how: '카드', amt: 1, today: '2026-12-30', now: 7e9 });
  const r = Y.merge(c, d, e); assert.equal(r.conflicts.length, 0); assert.equal(L.rnState(r.data, r.data.members[0], '2026-12-31'), null); assert.equal(L.leftRaw(r.data, r.data.members[0]), 4);
});
const S30 = () => ({ members: [{ id: 'm', name: '가', total: 1, base: 0, since: '2026-12-01', rest: '', plan: 'p' }], products: [{ k: 'p', c: 8, f: 1 }], slots: [{ id: 's', mid: 'm', day: 2, time: '10:00', dur: 30 }], groups: [], payments: [], hist: [], gen: ['2026-12', '2027-01'], savedAt: 1,
  lessons: [{ id: 'a', mid: 'm', date: '2026-12-22', time: '10:00', status: 'ok', at: 1, slotId: 's' }, { id: 'b', mid: 'm', date: '2027-01-05', time: '10:00', status: 'plan', slotId: 's' }, { id: 'c', mid: 'm', date: '2027-01-14', time: '11:00', status: 'plan', kind: 'extra' }] }), cp30 = x => JSON.parse(JSON.stringify(x));
const end30 = (S, now) => { S.members[0].rest = '종료'; S.members[0].endAt = '2026-12-29'; L.removeLessons(S, l => l.status === 'plan' && l.date > '2026-12-29', 'end', { now }); };
test('한쪽 재등록 결제 + 다른 쪽 종료 → 묻고, 고른 쪽대로 레슨도 남거나 빠짐. 다시 합쳐도 그대로', () => {
  for (const base of [S30(), null]) { const a = S30(), b = S30(); L.startRenew(a, a.members[0], { p: { k: 'p', c: 8 }, how: '카드', amt: 1, today: '2026-12-29', now: 8e9 }); a.savedAt = 20; end30(b, 8e9 + 5); b.savedAt = 30;
    for (const [m, t, ren] of [[a, b, 'mine'], [b, a, 'theirs']]) { const r = Y.merge(base, m, t); assert.deepEqual(r.conflicts.map(c => c.key), ['m:m']); const card = Y.conflictCard(r, 'm:m'); assert.equal(card[ren].ended, false); assert.equal(card[ren === 'mine' ? 'theirs' : 'mine'].ended, true);
      const d = Y.applyPicks(r, { 'm:m': ren }, { now: 9e9 }); assert.equal(d.members[0].rest, ''); assert.equal(d.payments.length, 1); assert.deepEqual(d.lessons.map(l => l.id).sort(), ['a', 'b', 'c']); assert.equal(Y.merge(null, d, b).data.lessons.filter(l => l.id === 'c').length, 1);
      const e = Y.applyPicks(r, { 'm:m': ren === 'mine' ? 'theirs' : 'mine' }, { now: 9e9 }); assert.equal(e.members[0].rest, '종료'); assert.deepEqual(e.lessons.map(l => l.id), ['a']); } }
});
test('두 기기에서 같은 회원의 같은 요일·시간을 새로 넣음 → 고정 시간과 레슨은 한 벌, 방향이 달라도 같음', () => {
  const s0 = S30(); end30(s0, 5); const mk = (id, l, sv) => { const x = cp30(s0); x.members[0].rest = ''; x.slots = [{ id, mid: 'm', day: 2, time: '07:00', dur: 30 }]; x.lessons.push({ id: l + 1, mid: 'm', date: '2027-01-05', time: '07:00', status: 'plan', slotId: id }, { id: l + 2, mid: 'm', date: '2027-01-12', time: '07:00', status: 'plan', slotId: id }); x.savedAt = sv; return x; };
  const a = mk('sA', 'x', 20), b = mk('sB', 'y', 30); b.lessons.at(-1).status = 'ok';
  for (const base of [s0, null]) { const o = [Y.merge(base, a, b), Y.merge(base, b, a)].map(r => { assert.equal(r.conflicts.length, 0); const sl = r.data.slots.filter(s => s.time === '07:00'); assert.equal(sl.length, 1); const ls = r.data.lessons.filter(l => l.time === '07:00'); assert.equal(ls.length, 2); assert.ok(ls.every(l => l.slotId === sl[0].id)); assert.equal(ls.filter(l => l.status === 'ok').length, 1); return sl[0].id; }); assert.equal(o[0], o[1]); }
});
test('기준본이 없어도 한쪽에만 있는 재등록 답은 남음', () => { const a = S30(), b = S30(); L.setRn(a, a.members[0], 'go', { today: '2026-12-29', now: 5 }); a.savedAt = 5; b.savedAt = 9; assert.equal(Y.merge(null, a, b).data.members[0].rn.a, 'go'); assert.equal(Y.merge(null, b, a).data.members[0].rn.a, 'go'); });
const back30 = (s0, id, time, sv, pre) => { const x = cp30(s0); x.members[0].rest = ''; x.slots = [{ id, mid: 'm', day: 2, time, dur: 30 }]; for (const d of ['05', '12', '19']) x.lessons.push({ id: pre + d, mid: 'm', date: '2027-01-' + d, time, status: 'plan', slotId: id }); x.savedAt = sv; return x; };
test('종료한 회원을 두 기기에서 서로 다른 시간으로 이어감 → 묻고, 고른 쪽 시간만 남음', () => {
  const s0 = S30(); end30(s0, 5);
  for (const base of [s0]) for (const t of ['07:00', '10:00']) { const a = back30(s0, 'sA', '09:00', 20, 'x'), b = back30(s0, t === '10:00' ? 's' : 'sB', t, 30, 'y'); a.lessons.push({ id: 'mkA', mid: 'm', date: '2027-01-08', time: '08:00', status: 'plan', kind: 'makeup', ref: 'w' }, { id: 'w', mid: 'm', date: '2026-12-15', time: '10:00', status: 'miss', mkId: 'mkA' });
    b.lessons.push({ id: 'w', mid: 'm', date: '2026-12-15', time: '10:00', status: 'miss' });
    for (const [m, th, sideA] of [[a, b, 'mine'], [b, a, 'theirs']]) { const r = Y.merge(base, m, th); assert.deepEqual(r.conflicts.map(c => c.key), ['m:m']); assert.deepEqual(Y.conflictCard(r, 'm:m')[sideA].slots, [{ day: 2, time: '09:00' }]);
      const d = Y.applyPicks(r, { 'm:m': sideA }, { now: 9e9 }); assert.deepEqual(d.slots.map(s => s.time), ['09:00']); assert.deepEqual([...new Set(d.lessons.filter(l => l.slotId && l.status === 'plan').map(l => l.time))], ['09:00']); assert.equal(d.lessons.find(l => l.id === 'w').mkId, 'mkA');
      const e = Y.applyPicks(r, { 'm:m': sideA === 'mine' ? 'theirs' : 'mine' }, { now: 9e9 }); assert.deepEqual(e.slots.map(s => s.time), [t]); assert.equal(e.lessons.filter(l => l.status === 'plan').length, 3); assert.equal(e.lessons.find(l => l.id === 'w').mkId, undefined); } }
});
test('같은 새 시간으로 이어간 뒤 한쪽이 한 레슨을 옮김 → 그 주는 한 번', () => {
  const s0 = S30(); end30(s0, 5); const a = back30(s0, 'sA', '07:00', 20, 'x'), b = back30(s0, 'sB', '07:00', 30, 'y'); L.moveLesson(a, a.lessons.find(l => l.id === 'x12'), '2027-01-13', '11:00', { now: 6 });
  for (const base of [s0, null]) for (const [m, t] of [[a, b], [b, a]]) { const r = Y.merge(base, m, t); assert.equal(r.conflicts.length, 0); assert.deepEqual(r.data.lessons.filter(l => l.slotId && l.status === 'plan').map(l => l.date).sort(), ['2027-01-05', '2027-01-13', '2027-01-19']); assert.equal(r.data.slots.length, 1); }
});
test('기준본 없이 한쪽은 종료, 한쪽은 다른 시간으로 이어감 → 묻고 한 벌만', () => { const s0 = S30(); end30(s0, 5); const a = back30(s0, 'sA', '09:00', 20, 'x'); L.logBack(a, a.members[0], false, 9);
  for (const [m, t, k] of [[a, s0, 'mine'], [s0, a, 'theirs']]) { const r = Y.merge(null, m, t); assert.equal(r.conflicts.length, 1); const d = Y.applyPicks(r, { 'm:m': k }, { now: 9e9 }); assert.equal(d.members[0].rest, ''); assert.deepEqual(d.slots.map(s => s.time), ['09:00']); assert.equal(d.lessons.filter(l => l.status === 'plan').length, 3); } });
test('한쪽만 이어가도 옛 시간과 새 시간이 섞이면 묻고, 고른 쪽 시간만 남음. 섞이지 않으면 안 물음', () => {
  const s0 = S30(), e0 = S30(); end30(e0, 5); const back = (id, t, sv, pre, at) => { const x = back30(e0, id, t, sv, pre); L.logBack(x, x.members[0], false, at); return x; };
  const mv = cp30(s0); L.moveLesson(mv, mv.lessons.find(l => l.id === 'b'), '2027-01-06', '11:00', { now: 7 }); mv.savedAt = 25;            // 기준본 활동: 다른 쪽은 레슨 하나를 옮김
  const re = back('sA', '07:00', 26, 'x', 8); end30(re, 9);                                                                                  // 기준본 종료: 이어갔다가 다시 종료
  for (const [base, a, b] of [[s0, mv, back('sB', '09:00', 30, 'y', 10)], [e0, re, back('sB', '06:00', 30, 'y', 10)]]) for (const [m, t, k] of [[a, b, 'theirs'], [b, a, 'mine']]) {
    const r = Y.merge(base, m, t); assert.deepEqual(r.conflicts.map(c => c.key), a === mv ? [] : ['m:m']); const d = Y.applyPicks(r, { 'm:m': k }, { now: 9e9 }), want = b.slots.map(s => s.time);   // v31: 옮기기만 한 쪽은 지운 고정 시간을 되살리지 않으므로 묻지 않음
    assert.deepEqual(d.slots.map(s => s.time), want); assert.deepEqual([...new Set(d.lessons.filter(l => l.status === 'plan' && l.slotId).map(l => l.time))], want); assert.equal(Y.merge(d, d, cp30(d)).conflicts.length, 0); }
  const only = back('sB', '09:00', 30, 'y', 10); for (const [m, t] of [[e0, only], [only, e0]]) { const r = Y.merge(e0, m, t); assert.equal(r.conflicts.length, 0); assert.deepEqual(r.data.slots.map(s => s.time), ['09:00']); }
});
test('기준본 없음: 종료 기록이 있는 쪽을 따름 (다른 쪽이 다른 일로 나중에 저장해도)', () => { const a = S30(), b = S30(); a.savedAt = 99; end30(b, 5); b.savedAt = 9;
  for (const [m, t] of [[a, b], [b, a]]) { const r = Y.merge(null, m, t); assert.equal(r.conflicts.length, 0); assert.equal(r.data.members[0].rest, '종료'); assert.equal(r.data.members[0].endAt, '2026-12-29'); assert.deepEqual(r.data.lessons.map(l => l.id), ['a']); } });
// v31: 고정 시간을 두 기기에서 바꿀 때
const chg31 = (s0, id, day, time, sv, pre, t = 5) => { const x = cp30(s0), old = x.slots.map(s => s.id), ds = day === 2 ? ['05', '12', '19'] : ['07', '14', '21']; x.slots = []; L.removeLessons(x, l => l.status === 'plan' && old.includes(l.slotId), 'slot', { now: t }); if (id) { x.slots = [{ id, mid: 'm', day, time, dur: 30 }]; for (const d of ds) x.lessons.push({ id: pre + d, mid: 'm', date: '2027-01-' + d, time, status: 'plan', slotId: id }); } x.savedAt = sv; return x; };
const reg31 = d => d.lessons.filter(l => l.slotId && l.status === 'plan').map(l => l.date.slice(8) + ' ' + l.time).sort();
test('한쪽은 레슨 하나를 옮기고 다른 쪽은 고정 시간을 바꾸거나 지움 → 묻지 않고 바꾼 쪽대로, 옛 시간이 안 살아남', () => {
  const s0 = S30(), mv = cp30(s0); L.moveLesson(mv, mv.lessons.find(l => l.id === 'b'), '2027-01-06', '11:00', { now: 7 }); mv.savedAt = 25; mv.lessons.push({ id: 'nw', mid: 'm', date: '2027-01-26', time: '10:00', status: 'plan', slotId: 's' });
  for (const [b, want] of [[chg31(s0, 'sB', 2, '09:00', 30, 'y'), ['05 09:00', '12 09:00', '19 09:00']], [chg31(s0, '', 0, '', 30, 'y'), []]]) for (const base of [s0, null]) for (const [m, t] of [[mv, b], [b, mv]]) { const r = Y.merge(base, m, t); assert.equal(r.conflicts.length, 0); assert.deepEqual(r.data.slots.map(s => s.time), b.slots.map(s => s.time)); assert.deepEqual(reg31(r.data), want); assert.ok(r.data.lessons.some(l => l.id === 'c')); }
});
test('양쪽이 고정 시간을 서로 다르게 바꿈 → 묻고, 고른 쪽 시간만. 결제와 처리한 레슨은 그대로, 다시 합쳐도 그대로', () => {
  const s0 = S30(), a = chg31(s0, 'sA', 2, '07:00', 20, 'x', 5), b = chg31(s0, 'sB', 4, '09:00', 30, 'y', 6); b.payments.push({ id: 'pB', mid: 'm', date: '2026-12-29', amt: 1, how: '카드', next: true });
  for (const base of [s0, null]) for (const [m, t, sa] of [[a, b, 'mine'], [b, a, 'theirs']]) { const r = Y.merge(base, m, t); assert.deepEqual(r.conflicts.map(c => [c.key, c.slot]), [['m:m', true]]);
    for (const [k, want] of [[sa, ['05 07:00', '12 07:00', '19 07:00']], [sa === 'mine' ? 'theirs' : 'mine', ['07 09:00', '14 09:00', '21 09:00']]]) { const d = Y.applyPicks(r, { 'm:m': k }, { now: 9e9 }); assert.deepEqual(reg31(d), want); assert.equal(d.slots.length, 1); if (r.conflicts[0].only) assert.equal(d.payments.length, 1); assert.ok(d.lessons.some(l => l.id === 'a' && l.status === 'ok')); assert.ok(d.lessons.some(l => l.id === 'c')); assert.ok(Y.conflictCard(r, 'm:m')[k].slots.length === 1);
      for (const old of [a, b]) { const again = Y.merge(null, d, old); if (!again.conflicts.length) assert.deepEqual(reg31(again.data), want); } } }
});
test('각각 다른 요일을 더한 것은 묻지 않고 둘 다', () => { const s0 = S30(), a = cp30(s0), b = cp30(s0); a.slots.push({ id: 'p1', mid: 'm', day: 4, time: '07:00', dur: 30 }); b.slots.push({ id: 'p2', mid: 'm', day: 5, time: '07:00', dur: 30 }); const r = Y.merge(s0, a, b); assert.equal(r.conflicts.length, 0); assert.equal(r.data.slots.length, 3); });
test('그룹반 고정 시간도 서로 다르게 바꾸면 묻고 고른 쪽만', () => {
  const g0 = () => { const S = S30(); S.groups = [{ id: 'g', name: 'G', people: [{ id: 'q', name: '나', base: 0 }] }]; S.slots.push({ id: 'gs', gid: 'g', day: 3, time: '20:00', dur: 50 }); S.lessons.push({ id: 'g1', gid: 'g', date: '2027-01-06', time: '20:00', status: 'plan', slotId: 'gs' }); return S; }, ch = (id, time, sv) => { const S = g0(); S.slots = S.slots.filter(s => s.id !== 'gs').concat({ id, gid: 'g', day: 3, time, dur: 50 }); S.lessons = S.lessons.filter(l => l.id !== 'g1').concat({ id: id + 'l', gid: 'g', date: '2027-01-06', time, status: 'plan', slotId: id }); S.savedAt = sv; return S; };
  const a = ch('ga', '19:00', 20), b = ch('gb', '21:00', 30); for (const [m, t, sa] of [[a, b, 'mine'], [b, a, 'theirs']]) { const r = Y.merge(g0(), m, t); assert.deepEqual(r.conflicts.map(c => c.key), ['g:g']); const d = Y.applyPicks(r, { 'g:g': sa }, { now: 9 }); assert.deepEqual(d.slots.filter(s => s.gid).map(s => s.time), ['19:00']); assert.deepEqual(d.lessons.filter(l => l.gid).map(l => l.time), ['19:00']); assert.equal(d.groups[0].people.length, 1); assert.equal(d.slots.filter(s => s.mid).length, 1); }
});
test('오늘 옛 시간으로 처리 + 다른 쪽은 시간 바꿈 → 오늘 예정이 더 안 생김. 양쪽 다 처리했으면 둘 다 남기고 알림', () => {
  const s0 = S30(), a = cp30(s0), b = chg31(s0, 'sB', 2, '09:00', 30, 'y'); Object.assign(a.lessons.find(l => l.id === 'b'), { status: 'ok', at: 9 }); a.savedAt = 20;
  for (const base of [s0, null]) for (const [m, t] of [[a, b], [b, a]]) { const r = Y.merge(base, m, t); if (r.data.lessons.some(l => l.id === 'b')) { assert.equal(r.data.lessons.filter(l => l.date === '2027-01-05').length, 1); assert.ok(r.data.slots.find(s => s.id === 'sB').skip.includes('2027-01-05')); } }
  const c = cp30(b); c.lessons.find(l => l.id === 'y05').status = 'ok'; const r = Y.merge(s0, a, c); assert.equal(r.data.lessons.filter(l => l.date === '2027-01-05' && l.status === 'ok').length, 2); assert.deepEqual(r.notes.filter(n => n.code === 'day2').map(n => n.times), [['09:00', '10:00']]);
});
test('같은 휴강의 보강을 양쪽에서 잡음 → 한 벌, 다른 시간이면 하나만 남기고 알림, 처리한 쪽이 이김', () => {
  const s0 = S30(); s0.lessons.push({ id: 'w', mid: 'm', date: '2026-12-15', time: '10:00', status: 'miss' }); const mk = (id, time, sv, st = 'plan') => { const x = cp30(s0); x.lessons.find(l => l.id === 'w').mkId = id; x.lessons.push({ id, mid: 'm', date: '2027-01-08', time, status: st, kind: 'makeup', ref: 'w' }); x.savedAt = sv; return x; };
  for (const base of [s0, null]) for (const [x, y, note, time] of [[mk('k1', '08:00', 20), mk('k2', '08:00', 30), 0, '08:00'], [mk('k1', '08:00', 20), mk('k2', '09:00', 30), 1, '09:00'], [mk('k1', '08:00', 20, 'ok'), mk('k2', '09:00', 30), 1, '08:00'], [mk('k1', '08:00', 20, 'ok'), mk('k2', '08:00', 30), 0, '08:00']]) for (const [m, t] of [[x, y], [y, x]]) {
    const r = Y.merge(base, m, t), ks = r.data.lessons.filter(l => l.kind === 'makeup'); assert.equal(ks.length, 1); assert.equal(ks[0].time, time); assert.equal(r.data.lessons.find(l => l.id === 'w').mkId, ks[0].id); assert.equal(r.notes.filter(n => n.code === 'mk2').length, note); if (x.lessons.at(-1).status === 'ok') assert.equal(ks[0].status, 'ok'); }
});
test('기준본 없음: 한쪽이 처리한 레슨을 다른 쪽이 모르고 고정 시간째 지움 → 처리한 레슨과 남은 횟수 그대로. 되돌린 뒤 지운 것은 안 살아남', () => {
  const s0 = S30(); s0.members[0].total = 8; const a = cp30(s0), b = cp30(s0), la = a.lessons.find(l => l.id === 'b'); L.processLesson(a, la, 'ok', undefined, { now: 5, today: '2027-01-05' }); a.savedAt = 20; assert.equal(la.status, 'ok');
  const cut = chg31(b, '', 0, '', 30, 'y', 9); for (const [m, t] of [[a, cut], [cut, a]]) { const r = Y.merge(null, m, t), x = r.data.lessons.find(l => l.id === 'b'); assert.equal(x?.status, 'ok'); assert.equal(L.leftRaw(r.data, r.data.members[0]), L.leftRaw(a, a.members[0])); assert.equal(r.data.slots.length, 0); }
  const u = cp30(a); L.processLesson(u, u.lessons.find(l => l.id === 'b'), 'plan', undefined, { now: 7, today: '2027-01-05' }); const cu = chg31(u, '', 0, '', 30, 'y', 9); for (const [m, t] of [[a, cu], [cu, a]]) assert.equal(Y.merge(null, m, t).data.lessons.some(l => l.id === 'b'), false);
});
test('고정 시간 충돌을 고른 뒤 기준본 없는 옛 내용과 합쳐도 고른 고정 시간이 남음', () => {
  const s0 = S30(), a = cp30(s0), b = chg31(s0, 'sB', 2, '09:00', 30, 'y'); a.slots.push({ id: 'pA', mid: 'm', day: 2, time: '07:00', dur: 30 }); a.savedAt = 20; const r = Y.merge(s0, a, b); assert.equal(r.conflicts.length, 1); const d = Y.applyPicks(r, { 'm:m': 'mine' }, { now: 9e9 }), was = d.slots.map(s => s.id).sort();
  for (const [m, t] of [[d, s0], [s0, d], [d, b], [b, d]]) { const x = Y.merge(null, m, t); assert.equal(x.conflicts.length, 0); assert.deepEqual(x.data.slots.map(s => s.id).sort(), was); }
});
test('하루 두 번인 회원: 한쪽이 시간을 바꾸고 하나를 처리, 다른 쪽이 옛 시간을 처리 → 그날 세 번이 되지 않음', () => {
  const s0 = S30(); s0.members[0].total = 8; s0.slots = [{ id: 's6', mid: 'm', day: 2, time: '06:00', dur: 30 }, { id: 's18', mid: 'm', day: 2, time: '18:00', dur: 30 }];
  s0.lessons = [{ id: 'l6', mid: 'm', date: '2027-01-05', time: '06:00', status: 'plan', slotId: 's6' }, { id: 'l18', mid: 'm', date: '2027-01-05', time: '18:00', status: 'plan', slotId: 's18' }];
  const mk = done => { const a = cp30(s0); a.slots = [a.slots[1], { id: 's20', mid: 'm', day: 2, time: '20:00', dur: 30 }]; L.removeLessons(a, l => l.id === 'l6', 'slot', { now: 5 }); a.lessons.push({ id: 'l20', mid: 'm', date: '2027-01-05', time: '20:00', status: 'plan', slotId: 's20' }); if (done) L.applyStatus(a, a.lessons.find(l => l.id === 'l18'), 'ok', undefined, { now: 6 }); a.savedAt = 20; return a; };
  const b = cp30(s0); L.applyStatus(b, b.lessons.find(l => l.id === 'l6'), 'ok', undefined, { now: 7 }); b.savedAt = 30;
  for (const [m, t] of [[mk(1), b], [b, mk(1)]]) { const r = Y.merge(s0, m, t); assert.deepEqual(r.data.lessons.map(l => l.id).sort(), ['l18', 'l6']); assert.ok(r.data.slots.find(s => s.id === 's20').skip.includes('2027-01-05')); }
  const one = Y.merge(s0, mk(1), cp30(s0)); assert.deepEqual(one.data.lessons.map(l => l.id).sort(), ['l18', 'l20']);   // 다른 쪽이 처리하지 않았으면 그대로 두 번
});
test('쉬기로 한 날의 바꾼 시간 예정은 빠지고 알림이 남음', () => {
  const s0 = S30(), a = chg31(s0, 'sB', 2, '09:00', 30, 'y'), b = cp30(s0); L.applyStatus(b, b.lessons.find(l => l.id === 'b'), 'off', '비', { now: 7 }); b.savedAt = 20;
  for (const [m, t] of [[a, b], [b, a]]) { const r = Y.merge(s0, m, t); assert.equal(r.data.lessons.filter(l => l.date === '2027-01-05').length, 1); assert.deepEqual(r.notes.filter(n => n.code === 'dayCut').map(n => [n.date, n.time, n.t2]), [['2027-01-05', '09:00', '10:00']]); }
});

// ---------- v34 그룹 보강 (docs/spec/stage4b.md) ----------
const gmB = (x = {}) => { const S = clone(baseState()); S.groups[0].people = ['가', '나'].map(n => ({ name: n, total: 4, base: 0, since: '2026-12-01', abs: ['2026-12-05'], mk: [] })); S.lessons.push({ id: 'k', gid: 'g1', date: '2026-12-20', time: '19:00', dur: 50, status: 'plan', who: ['i0', 'i1'], ...x }); return S; };
const gmLeft = d => d.groups[0].people.map(p => L.gLeft(d, d.groups[0], p));
test('v34: 한 기기에서 진행한 그룹 보강은 온 사람까지 그대로 합쳐짐', () => {
  const m = gmB(), t = gmB(); L.gmGo(t, t.lessons.at(-1), ['i1'], { now: 5 }); m.groups[0].name = '새이름';
  for (const [b, x, y] of [[gmB(), m, t], [gmB(), t, m], [null, m, t], [null, t, m]]) { const r = Y.merge(b, x, y); assert.deepEqual(gmLeft(r.data), [4, 3]); if (b) assert.equal(r.conflicts.length, 0); }
});
test('v34: 두 기기에서 온 사람을 다르게 적으면 묻고, 고른 쪽만 차감', () => {
  const m = gmB(), t = gmB(); L.gmGo(m, m.lessons.at(-1), ['i0', 'i1'], { now: 5 }); L.gmGo(t, t.lessons.at(-1), ['i1'], { now: 6 });
  for (const b of [gmB(), null]) { const r = Y.merge(b, m, t); assert.equal(r.conflicts.length, 1); const c = Y.conflictCard(r, 'g:g1'); assert.deepEqual([c.mine.lessons[0].came, c.theirs.lessons[0].came], [['가', '나'], ['나']]);
    assert.deepEqual(gmLeft(Y.applyPicks(r, { 'g:g1': 'mine' }, { now: 9 })), [3, 3]); assert.deepEqual(gmLeft(Y.applyPicks(r, { 'g:g1': 'theirs' }, { now: 9 })), [4, 3]); }
});
test('v34: 되돌린 그룹 보강과 지운 그룹 보강은 옛 기기와 합쳐도 되살아나지 않음', () => {
  const t = gmB(); L.gmGo(t, t.lessons.at(-1), ['i0'], { now: 5 }); const m = clone(t); L.applyStatus(m, m.lessons.at(-1), 'plan', undefined, { now: 8 });
  for (const [x, y] of [[m, t], [t, m]]) assert.deepEqual(gmLeft(Y.merge(null, x, y).data), [4, 4]);
  const d = clone(t); L.deleteLesson(d, d.lessons.at(-1), { now: 8 }); for (const [x, y] of [[d, t], [t, d]]) { const r = Y.merge(null, x, y).data; assert.ok(!r.lessons.some(l => l.id === 'k')); assert.deepEqual(gmLeft(r), [4, 4]); }
});
test('v34: 두 기기에서 같은 그룹 보강을 각각 잡으면 하나로', () => {
  const m = gmB(), t = gmB(); m.lessons.at(-1).id = 'ka'; t.lessons.at(-1).id = 'kb'; const b = gmB(); b.lessons.pop();
  for (const x of [b, null]) assert.equal(Y.merge(x, m, t).data.lessons.filter(L.isGm).length, 1);
});
test('v34: 두 기기에서 같은 반원 보강을 다른 시간에 잡으면 둘 다 남기고 알림', () => {
  const b = gmB(), m = gmB(), t = gmB(); b.lessons.pop(); m.lessons.at(-1).id = 'ka'; Object.assign(t.lessons.at(-1), { id: 'kb', date: '2026-12-21', who: ['i1'] });
  for (const x of [b, null]) { const r = Y.merge(x, m, t), n = r.notes.filter(n => n.code === 'gm2'); assert.equal(r.data.lessons.filter(L.isGm).length, 2); assert.equal(n.length, 1); assert.deepEqual(n[0].names, ['나']); assert.deepEqual(n[0].at, [['2026-12-20', '19:00'], ['2026-12-21', '19:00']]); }
  m.groups[0].people[1].abs = ['2026-12-05', '2026-12-06']; assert.equal(Y.merge(b, m, t).notes.filter(n => n.code === 'gm2').length, 0);   // 두 번 결석했으면 정상
});
test('v34: 진행한 그룹 보강을 한쪽은 지우고 다른 쪽은 온 사람을 고치면 남기고 알림', () => {
  const b = gmB(); L.gmGo(b, b.lessons.at(-1), ['i0'], { now: 5 }); const m = clone(b), t = clone(b); L.deleteLesson(m, m.lessons.at(-1), { now: 7 }); L.gmGo(t, t.lessons.at(-1), ['i1'], { now: 6 });
  for (const [x, y] of [[m, t], [t, m]]) { const r = Y.merge(b, x, y); assert.deepEqual(gmLeft(r.data), [4, 3]); assert.equal(r.notes.filter(n => n.code === 'keptDeleted' && n.gm).length, 1); }
  assert.ok(!Y.merge(b, m, b).data.lessons.some(L.isGm));
});
// ---------- v36 1차 업데이트: 결제 고치기 ----------
const pay = (S, id) => S.payments.find(p => p.id === id);
const both = (fa, fb, b = baseState()) => { const A = clone(b), C = clone(b); fa(A); fb(C); const r = Y.merge(b, A, C), q = Y.merge(b, C, A); assert.deepEqual(r.conflicts.length, q.conflicts.length); return { A, C, r, q, d: r.data }; };
test('v36: 결제 고치기·추가는 다른 기기의 레슨 처리·재등록과 부딪치지 않음', () => {
  const done = S => L.applyStatus(S, S.lessons.find(l => l.id === 'a2'), 'ok', null, { now: now() }), edit = S => L.payEdit(S, pay(S, 'pay1'), { date: '2026-11-30', dueOn: '2026-11-28', amt: 180000 }, { now: now() });
  let x = both(edit, done); assert.equal(x.r.conflicts.length, 0); assert.equal(pay(x.d, 'pay1').date, '2026-11-30'); assert.equal(pay(x.d, 'pay1').amt, 180000); assert.equal(L.leftRaw(x.d, x.d.members[0]), 2);
  x = both(S => L.payAdd(S, S.members[0], { date: '2026-12-10', how: '입금', amt: 1000, plan: 'p4', now: now() }), done); assert.equal(x.r.conflicts.length, 0); assert.equal(x.d.payments.length, baseState().payments.length + 1); assert.equal(L.leftRaw(x.d, x.d.members[0]), 2);
  x = both(edit, S => L.startRenew(S, S.members[0], { p: P4, how: '카드', amt: 200000, today: '2026-12-22', now: now() })); assert.equal(x.r.conflicts.length, 0); assert.equal(pay(x.d, 'pay1').amt, 180000);
  x = both(S => L.payDel(S, pay(S, 'pay1'), { now: now() }), done); assert.equal(x.r.conflicts.length, 0); assert.equal(pay(x.d, 'pay1'), undefined); assert.equal(L.leftRaw(x.d, x.d.members[0]), 2);
  x = both(edit, S => L.payEdit(S, pay(S, 'pay1'), { how: '입금' }, { now: now() })); assert.equal(x.r.conflicts.length, 0); assert.deepEqual([pay(x.d, 'pay1').how, pay(x.d, 'pay1').amt], ['입금', 180000]);
});
test('v36: 같은 칸을 다르게 고치거나, 한쪽은 고치고 한쪽은 지우면 묻는다', () => {
  let x = both(S => L.payEdit(S, pay(S, 'pay1'), { date: '2026-11-30' }, { now: now() }), S => L.payEdit(S, pay(S, 'pay1'), { date: '2026-11-29' }, { now: now() })); assert.equal(x.r.conflicts.length, 1);
  x = both(S => L.payEdit(S, pay(S, 'pay1'), { amt: 1 }, { now: now() }), S => L.payDel(S, pay(S, 'pay1'), { now: now() })); assert.equal(x.r.conflicts.length, 1);
  const add = S => L.payAdd(S, S.members[0], { date: '2026-12-10', how: '입금', amt: 1000, plan: 'p4', now: now() }); x = both(add, add); assert.equal(x.r.conflicts.length, 1);
});
test('v36: 기준본이 없어도 지운 결제는 되살아나지 않고, 지우기를 되돌린 결제는 남음', () => {
  const b = baseState(), A = clone(b), p = pay(A, 'pay1'); L.payDel(A, p, { now: now() }); assert.equal(pay(Y.merge(null, A, b).data, 'pay1'), undefined);
  L.payBack(A, p, now()); assert.ok(pay(Y.merge(null, A, b).data, 'pay1'));
});
test('v36: 미리 받은 결제의 날짜를 고친 사이 다른 기기에서 새 등록분이 시작돼도 둘 다 남음', () => {
  const b = baseState(), m = b.members[0]; m.total = 1; L.recordPrepay(b, m, { plan: 'p4', how: '카드', amt: 200000, c: 4, today: '2026-12-05', now: now() }); const id = b.payments.at(-1).id;
  const x = both(S => L.payEdit(S, pay(S, id), { date: '2026-12-04' }, { now: now() }), S => L.startRenew(S, S.members[0], { p: P4, how: '카드', amt: 200000, today: '2026-12-08', prepay: pay(S, id), now: now() }), b);
  assert.equal(x.r.conflicts.length, 0); assert.deepEqual([pay(x.d, id).date, pay(x.d, id).start, x.d.members[0].since], ['2026-12-04', '2026-12-08', '2026-12-08']);
});
test('v36: 그룹 결제를 두 기기에서 다르게 고치거나 한쪽이 지워도 말없이 사라지지 않음', () => {
  const b = baseState(), g = b.groups[0]; L.gPay(b, g, g.people[0], { plan: 'g', how: '카드', amt: 100, c: 4, today: '2026-12-10', now: now() }); const id = b.payments.at(-1).id, P = S => pay(S, id), ed = (S, v) => L.payEdit(S, P(S), v, { now: now() }), del = S => L.gPayDel(S, S.groups[0], S.groups[0].people[0], P(S), { now: now() });
  let x = both(S => ed(S, { amt: 111 }), S => ed(S, { amt: 222 }), b); for (const r of [x.r, x.q]) { assert.equal(pay(r.data, id).amt, 222); assert.deepEqual(r.notes.map(n => n.code), ['gpayE']); }
  x = both(S => ed(S, { amt: 333 }), S => ed(S, { date: '2026-12-11' }), b); for (const r of [x.r, x.q]) { assert.deepEqual([P(r.data).amt, P(r.data).date], [333, '2026-12-11']); assert.equal(r.notes.length, 0); }
  x = both(S => ed(S, { amt: 111 }), del, b); for (const r of [x.r, x.q]) { assert.equal(P(r.data)?.amt, 111); assert.deepEqual(r.notes.map(n => n.code), ['gpayK']); assert.ok(P(Y.merge(null, r.data, b).data)); assert.equal(L.gLeft(r.data, r.data.groups[0], r.data.groups[0].people[0]), L.gLeft(b, g, g.people[0])); }
  const A = clone(b); ed(A, { amt: 111, un: undefined }); for (const r of [Y.merge(null, A, b), Y.merge(null, b, A)]) { assert.equal(P(r.data).amt, 111); assert.equal(r.notes.length, 0); }
  const C = clone(b); del(C); for (const r of [Y.merge(null, A, C), Y.merge(null, C, A)]) assert.equal(P(r.data)?.amt, 111); assert.equal(P(Y.merge(null, C, b).data), undefined);
});
test('v36: 예정 표시 뒤 다른 기기에서 결제하면 예정 표시가 남지 않음, 예정+재등록은 레슨 처리와 저절로 합침', () => {
  let x = both(S => L.setDue(S, S.members[0], true, '2026-12-25', { now: now() }), S => L.startRenew(S, S.members[0], { p: P4, how: '카드', amt: 200000, today: '2026-12-22', now: now() })); for (const r of [x.r, x.q]) { assert.equal(r.conflicts.length, 0); const m = r.data.members.find(m => m.id === 'm1'); assert.equal(!!m.due, false); assert.equal(m.dueOn, undefined); }
  x = both(S => L.startRenew(S, S.members[0], { p: P4, how: '카드', amt: 200000, today: '2026-12-22', now: now() }), S => L.setDue(S, S.members[0], true, '2026-12-25', { now: now() })); assert.equal(x.d.members.find(m => m.id === 'm1').due, true);
  x = both(S => { L.setDue(S, S.members[0], true, '2026-12-25', { now: now() }); L.startRenew(S, S.members[0], { p: P4, how: '카드', amt: 200000, today: '2026-12-22', now: now() }); }, S => L.applyStatus(S, S.lessons.find(l => l.id === 'a2'), 'ok', null, { now: now() })); assert.equal(x.r.conflicts.length, 0); assert.equal(!!x.d.members.find(m => m.id === 'm1').due, false);
});
test('v36: 옛 선결제 날짜를 고친 사이 다른 기기에서 새 결제로 재등록하면, 옛 선결제가 다시 "안 쓴 것"이 되지 않음', () => {
  const b = baseState(); b.payments.push({ id: 'op', mid: 'm1', date: '2026-12-05', how: '선결제', plan: 'p4', amt: 1, next: true });
  const x = both(S => L.payEdit(S, pay(S, 'op'), { date: '2026-12-06' }, { now: now() }), S => L.startRenew(S, S.members[0], { p: P4, how: '카드', amt: 200000, today: '2026-12-22', now: now() }), b);
  for (const r of [x.r, x.q]) { assert.equal(r.conflicts.length, 0); assert.equal(L.openPrepays(r.data, r.data.members.find(m => m.id === 'm1')).length, 0); assert.equal(pay(r.data, 'op').date, '2026-12-06'); }
});
test('v36: 예정 표시 뒤 다른 기기에서 적은 결제를 지웠으면 예정 표시는 남음', () => {
  const x = both(S => L.setDue(S, S.members[0], true, '2026-12-25', { now: now() }), S => { L.startRenew(S, S.members[0], { p: P4, how: '카드', amt: 200000, today: '2026-12-22', now: now() }); L.payDel(S, S.payments.at(-1), { now: now() }); });
  for (const r of [x.r, x.q]) { assert.equal(r.conflicts.length, 0); const m = r.data.members.find(m => m.id === 'm1'); assert.equal(m.due, true); assert.equal(m.dueOn, '2026-12-25'); }
});
test('종료·이어가기·종료한 회원에게 다른 기기가 바꾼 고정 시간의 예정 레슨이 남지 않는다', () => {
  const L0 = (id, slotId, date, time) => ({ id, mid: 'm', date, time, dur: 30, status: 'plan', slotId });
  const base = () => ({ v: 1, members: [{ id: 'm', name: '가', total: 4, base: 0, since: '2026-12-01', rest: '' }], slots: [{ id: 's0', mid: 'm', day: 2, time: '06:00', dur: 30 }], lessons: [L0('a', 's0', '2027-01-05', '06:00')], groups: [], payments: [], products: [], discounts: [], hist: [], gen: [], savedAt: 1 });
  const A = base(), B = base(); A.members[0].rest = '종료'; A.members[0].endAt = '2026-12-29'; A.lessons = []; A.slots = [{ id: 's5', mid: 'm', day: 2, time: '22:30', dur: 30 }]; A.hist = [{ t: 5, ev: 'back', mid: 'm' }]; A.savedAt = 9;
  B.slots = [{ id: 's9', mid: 'm', day: 4, time: '22:30', dur: 30 }]; B.lessons = [L0('b', 's9', '2027-01-07', '22:30')]; B.savedAt = 8;
  for (const [x, y] of [[A, B], [B, A]]) { const r = Y.merge(base(), structuredClone(x), structuredClone(y)); assert.equal(r.conflicts.length, 0); const ids = new Set(r.data.slots.map(s => s.id)); assert.ok(r.data.lessons.every(l => l.status !== 'plan' || ids.has(l.slotId)), JSON.stringify(r.data.lessons)); }
  // 지난 날짜의 처리 안 한 레슨은 남고, 앞날 것만 빠진다
  B.lessons.push(L0('p', 's9', '2026-12-31', '22:30')); B.savedAt = new Date(2027, 0, 2, 12).getTime(); for (const [x, y] of [[A, B], [B, A]]) assert.deepEqual(Y.merge(base(), structuredClone(x), structuredClone(y)).data.lessons.map(l => l.id), ['p']);
});
