import test from 'node:test'; import assert from 'node:assert/strict';
import * as T from '../team.js'; import * as L from '../logic.js'; import * as Y from '../sync.js';
const TD = '2027-03-10', j = x => JSON.parse(JSON.stringify(x));
const les = (id, date, status = 'plan', x = {}) => ({ id, mid: 'm1', date, time: '19:00', dur: 30, status, slotId: 's1', ...x });
const seed = () => ({ v: 1, members: [{ id: 'm1', name: '가나·다라', type: '2:1', phone: '', rest: '', plan: 'p2', total: 8, base: 1, since: '2027-02-01', notes: [{ d: '2027-02-03', t: '노트' }] }, { id: 'm2', name: '마바', type: '1:1', total: 4, base: 0, since: '2027-02-01', plan: 'p1', notes: [] }],
  slots: [{ id: 's1', mid: 'm1', day: 3, time: '19:00', dur: 30, skip: ['2027-03-31'] }],
  lessons: [les('a', '2027-02-24', 'ok'), les('b', '2027-03-03', 'off', { why: '우천' }), les('c', '2027-03-10', 'ok'), les('d', '2027-03-17'), les('e', '2027-03-24'), les('x', '2027-02-17', 'miss', { mkId: 'y' }), { id: 'y', mid: 'm1', date: '2027-03-12', time: '20:00', dur: 30, status: 'plan', kind: 'makeup', ref: 'x' }],
  payments: [{ id: 'q1', mid: 'm1', date: '2027-02-01', amt: 500000, plan: 'p2', how: '카드' }, { id: 'q2', mid: 'm1', date: '2027-03-05', amt: 500000, plan: 'p2', how: '입금', next: true, start: null, c: 8 }],
  products: [{ k: 'p1', n: '평일 1:1 · 4회', c: 4, f: 200000, type: 'regular' }, { k: 'p2', n: '평일 2:1 · 8회', c: 8, f: 500000, type: 'regular' }], groups: [], hist: [], gen: ['2027-03'], discounts: [] });
const P = [{ name: '가나', phone: '1' }, { name: '다라', phone: '2' }];
const go = s => T.split(s, s.members[0], P, { today: TD, now: 1 });

test('팀: 금액 나누기는 더하면 늘 전체 금액', () => {
  for (const [t, n] of [[280000, 2], [500000, 3], [100010, 4], [333333, 2], [0, 3]]) { const a = [...Array(n)].map((_, i) => T.share(t, n, i)); assert.equal(a.reduce((x, y) => x + y), t); }
  assert.equal(T.share(200000, 1), 200000); assert.deepEqual(['평일 2:1 · 4회', '주말 4대1', '그냥 8회', '평일 1:1'].map(n => T.formN({ n })), [2, 4, 0, 1]);
});
test('팀: 나누면 기록·결제·노트는 첫 분에게 그대로, 남은 횟수는 같고 매출은 그대로', () => {
  const s = seed(), w = j(s), left = L.leftRaw(s, s.members[0]), sum = s.payments.reduce((a, p) => a + p.amt, 0), [m, n] = go(s);
  assert.equal(left, 5); assert.equal(L.leftRaw(s, m), 5); assert.equal(L.leftRaw(s, n), 5);
  assert.equal(s.payments.reduce((a, p) => a + p.amt, 0), sum);
  for (const l of w.lessons) assert.deepEqual(s.lessons.find(x => x.id === l.id), l);
  for (const p of w.payments) assert.deepEqual(s.payments.find(x => x.id === p.id), p);
  assert.deepEqual(m.notes, w.members[0].notes); assert.deepEqual(n.notes, []); assert.equal(m.id, 'm1'); assert.equal(n.id, 'm1_2'); assert.equal(m.team, n.team);
  const own = s.lessons.filter(l => l.mid === n.id).map(l => l.id).sort(); assert.deepEqual(own, ['b_2', 'd_2', 'e_2', 'x_2', 'y_2']);
  assert.equal(L.mkOf(s, s.lessons.find(l => l.id === 'x_2')).id, 'y_2'); assert.ok(L.needMk(s, s.lessons.find(l => l.id === 'b_2')));
  assert.deepEqual(s.slots[1].skip, ['2027-03-10', '2027-03-31']);          // 오늘 이미 한 레슨이 다시 생기지 않게
  assert.ok(L.paidNext(s, n)); assert.equal(s.hist.filter(e => e.ev === 'split').length, 2);
});
test('팀: 나눈 뒤 한 분만 노쇼·휴강해도 다른 분 횟수는 그대로', () => {
  const s = seed(), [m, n] = go(s), f = id => s.lessons.find(l => l.id === id);
  L.processLesson(s, f('d'), 'ok', '', { today: '2027-03-17' }); assert.deepEqual([L.leftRaw(s, m), L.leftRaw(s, n)], [4, 5]);
  L.processLesson(s, f('d_2'), 'miss', '회원', { today: '2027-03-17' }); assert.deepEqual([L.leftRaw(s, m), L.leftRaw(s, n)], [4, 5]);
  assert.equal(T.packOf(s, f('d')).length, 2);
});
test('팀: 되돌리면 처음과 같고, 둘째 분에게 기록이 생기면 되돌릴 수 없다', () => {
  const s = seed(), w = j(s); go(s); assert.ok(T.unsplitOk(s, s.members[0])); assert.ok(T.unsplit(s, s.members[0], { now: 2 }));
  for (const k of ['members', 'slots', 'lessons', 'payments']) assert.deepEqual(s[k], w[k], k);
  assert.equal(go(s)[1].id, 'm1_3');                                        // 지운 기록과 섞이지 않게 다른 번호
  const z = seed(); go(z); L.processLesson(z, z.lessons.find(l => l.id === 'd_2'), 'ok', '', { today: '2027-03-17' }); assert.equal(T.unsplitOk(z, z.members[0]), false);
});
test('팀: 묶어 보기와 시급 한 번만', () => {
  const s = seed(); go(s); const f = id => s.lessons.find(l => l.id === id);
  s.lessons.push({ id: 'z', mid: 'm2', date: '2027-03-17', time: '19:00', dur: 30, status: 'plan' });
  assert.deepEqual(T.packs(s, s.lessons.filter(l => l.date === '2027-03-17')).map(p => p.map(l => l.id)), [['d', 'd_2'], ['z']]);
  f('d').status = f('d_2').status = f('z').status = 'ok'; assert.deepEqual(['d', 'd_2', 'z'].map(i => T.hourLead(s, f(i))), [true, false, true]);
  f('d').status = 'miss'; assert.ok(T.hourLead(s, f('d_2')));
  assert.ok(T.sameTeam(s, 'm1', 'm1_2')); assert.ok(!T.sameTeam(s, 'm1', 'm2')); assert.ok(!T.sameTeam(s, 'm1', 'm1'));
});
test('팀: 함께 하는 분 넣기·빼기, 개인별 금액', () => {
  const s = seed(), m = s.members[1]; s.slots.push({ id: 's9', mid: 'm2', day: 1, time: '10:00', dur: 30 });
  const n = T.join(s, m, { id: 'n1', name: '사아', total: 4, today: TD }); assert.equal(m.type, '2:1'); assert.equal(n.team, m.team); assert.equal(L.leftRaw(s, n), 4); assert.equal(s.slots.filter(x => x.mid === 'n1').length, 1);
  assert.deepEqual([m, n].map(x => T.priceOf(s, s.products[1], x)), [250000, 250000]); assert.equal(T.priceOf(s, s.products[0], m), 200000);   // 1:1 상품은 나누지 않는다
  T.join(s, m, { id: 'n2', name: '자차', total: 4, today: TD }); assert.deepEqual([m, n].map(x => x.type), ['3:1', '3:1']);
  T.leave(s, n); assert.equal(n.team, undefined); assert.equal(m.type, '2:1'); T.leave(s, m); assert.ok(s.members.every(x => !x.team));
});
test('팀 동기화: 한 기기에서 나누고 다른 기기에서 진행해도 묻지 않고 합친다', () => {
  const b = seed(), a = j(b), c = j(b); T.split(a, a.members[0], P, { today: TD, now: 5 }); a.savedAt = 5;
  L.processLesson(c, c.lessons.find(l => l.id === 'd'), 'ok', '', { today: '2027-03-17', now: 6 }); c.savedAt = 6;
  for (const [x, y] of [[a, c], [c, a]]) { const r = Y.merge(b, x, y); assert.equal(r.conflicts.length, 0); const M = r.data.members.find(m => m.id === 'm1'); assert.equal(M.name, '가나'); assert.ok(M.team); assert.equal(L.leftRaw(r.data, M), 4); assert.equal(L.leftRaw(r.data, r.data.members.find(m => m.id === 'm1_2')), 5); }
});
test('팀 동기화: 두 기기에서 각각 나눠도 두 분뿐', () => {
  const b = seed(), a = j(b), c = j(b); T.split(a, a.members[0], P, { today: TD, now: 5 }); T.split(c, c.members[0], P, { today: TD, now: 7 });
  const r = Y.merge(b, a, c); assert.equal(r.conflicts.length, 0); assert.equal(r.data.members.length, 3); assert.equal(r.data.lessons.length, a.lessons.length); assert.equal(r.data.slots.length, 2);
});
// ---------- v37 검수에서 나온 것 ----------
test('팀 시급: 팀에서 빼거나 한 분을 삭제해도 지난 레슨은 한 번만', () => {
  for (const f of [(s, n) => T.leave(s, n), (s, n) => T.remove(s, n)]) {
    const s = seed(), [m, n] = go(s), cnt = () => s.lessons.filter(l => L.HELD.includes(l.status) && T.hourLead(s, l)).length, two = ['d', 'd_2'];
    for (const i of two) L.processLesson(s, s.lessons.find(l => l.id === i), 'ok', '', { today: '2027-03-17' }); const a = cnt(); f(s, n); assert.equal(cnt(), a); assert.equal(m.team, undefined);
  }
});
let clk = 0;
test('팀 동기화: 다른 기기에서 한 줄로 한 재등록·종료·진행이 두 분에게 똑같이', () => {
  const acts = [s => assert.ok(L.startRenew(s, s.members[0], { p: { k: 'p2', c: 8, n: '2:1' }, how: '카드', amt: 500000, today: TD, now: 1e7 * ++clk })), s => { s.members[0].rest = '종료'; }, s => L.processLesson(s, s.lessons.find(l => l.id === 'd'), 'ok', '', { today: '2027-03-17', now: 6 }), s => { s.slots[0].time = '20:00'; }];
  acts.forEach((act, i) => {
    for (const nob of [0, 1]) { const b = seed(), a = j(b), c = j(b); T.split(a, a.members[0], P, { today: TD, now: 5 }); a.savedAt = 5; act(c); c.savedAt = 6; const w = L.leftRaw(c, c.members[0]);
      for (const [x, y] of [[a, c], [c, a]]) { const r = T.merge(nob ? null : b, x, y); if (r.conflicts.length) continue; const d = r.data, g = k => d.members.find(m => m.id === k), [m, n] = [g('m1'), g('m1_2')];
        assert.ok(m.team && n.team === m.team, 'team' + i); assert.equal(m.name, '가나'); assert.equal(L.leftRaw(d, m), w, 'left' + i); assert.equal(L.leftRaw(d, n), w, 'left2 ' + i + nob); assert.equal(n.rest, m.rest); assert.equal(d.payments.reduce((q, p) => q + p.amt, 0), c.payments.reduce((q, p) => q + p.amt, 0));
        assert.deepEqual(d.slots.filter(z => z.mid === 'm1').map(z => z.time), d.slots.filter(z => z.mid === 'm1_2').map(z => z.time)); if (i === 2) assert.equal(d.lessons.find(l => l.id === 'd_2').status, 'ok'); } }
  });
});
test('팀 동기화: 나눈 뒤 두 분이 달라졌으면 그대로 합치고 알린다', () => {
  const b = seed(), a = j(b), c = j(b); T.split(a, a.members[0], P, { today: TD, now: 5 }); L.processLesson(a, a.lessons.find(l => l.id === 'd_2'), 'noshow', '', { today: '2027-03-17', now: 7 }); a.savedAt = 7; c.slots[0].time = '20:00'; c.savedAt = 6;
  const r = T.merge(b, a, c); assert.ok(r.notes.some(n => n.code === 'teamChk')); assert.equal(r.data.members.filter(m => m.team).length, 2);
});
test('팀 금액: 2:1 상품이라도 지금 함께 하는 인원으로 나눠 합계가 상품 금액', () => {
  const s = seed(), [m, n] = go(s), p = s.products[1]; const sum = () => T.teamOf(s, m).filter(x => !L.isEnd(x)).reduce((a, x) => a + T.priceOf(s, p, x), 0);
  assert.equal(sum(), p.f); T.join(s, m, { id: 'n9', name: '새', total: 4, today: TD }); assert.equal(sum(), p.f); s.members.find(x => x.id === 'n9').rest = n.rest = '종료'; assert.equal(T.priceOf(s, p, m), p.f);
});
test('팀 동기화: 결제 예정(due) 칸이 있어도 두 분에게 똑같이, 받을 돈은 한 번만', () => {
  for (const due of [{ due: false }, { due: true, dueOn: '2027-03-20' }]) {
    const b = seed(); Object.assign(b.members[0], due); const a = j(b), c = j(b); T.split(a, a.members[0], P, { today: TD, now: 5 }); a.savedAt = 5;
    assert.ok(L.startRenew(c, c.members[0], { p: { k: 'p2', c: 8, n: '2:1' }, how: '카드', amt: 500000, today: TD, now: 1e7 * ++clk })); c.savedAt = 6;
    const r = T.merge(b, a, c), g = k => r.data.members.find(m => m.id === k); assert.ok(!r.notes.some(n => n.code === 'teamChk')); assert.equal(L.leftRaw(r.data, g('m1_2')), L.leftRaw(r.data, g('m1'))); assert.ok(!g('m1_2').due);
  }
});
test('팀 동기화: 한 분만 휴강 ↔ 다른 기기에서 삭제. 남기면 팀 그대로', () => {
  const b = seed(), a = j(b), c = j(b); T.split(a, a.members[0], P, { today: TD, now: 5 }); L.processLesson(a, a.lessons.find(l => l.id === 'd'), 'miss', '회원', { today: '2027-03-17', now: 7 }); a.savedAt = 7; L.deleteMember(c, c.members[0], { now: 8 }); c.savedAt = 8;
  const r = T.merge(b, a, c); if (!r.conflicts.length) return assert.ok(r.data.members.every(m => m.team || !m.pair));
  const k = T.applyPicks(r, { 'm:m1': 'mine' }, { now: 9 }); assert.deepEqual(k.members.filter(m => m.pair).map(m => [m.type, !!m.team]), [['2:1', true], ['2:1', true]]);
  const x = T.applyPicks(r, { 'm:m1': 'theirs' }, { now: 9 }); assert.deepEqual(x.members.filter(m => m.pair).map(m => [m.type, !!m.team]), [['1:1', false]]);
});
