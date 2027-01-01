// 개인레슨 상담 (docs/spec/ask.md)
import test from 'node:test'; import assert from 'node:assert/strict';
import * as A from '../ask.js'; import * as Y from '../sync.js'; import * as RL from '../rule.js';
const j = x => JSON.parse(JSON.stringify(x)), T0 = Date.parse('2027-03-03T10:00:00Z');
const seed = () => { const S = { v: 1, members: [], slots: [], lessons: [], payments: [], discounts: [], hist: [], gen: [], products: [], groups: [{ id: 'g1', name: '반', people: [{ id: 'p1', name: '가' }, { id: 'p2', name: '나' }] }] }; RL.setRule(S, { ...RL.DEF }, 1000); return S; };
const row = (id, k, x) => ({ id, mid: 'g:g1:' + k, days: [6, 2], slots: ['eve', 'am'], st: 'wait', at: new Date(T0).toISOString(), ...x }), G = S => S.groups[0], v = (S, i = 0) => A.askViewOf(S, G(S), G(S).people[i]);
test('상담: 요청을 한 번만 옮기고 일정·결제는 그대로', () => {
  const S = seed(), B = j(S); assert.deepEqual(v(S), { on: true, n: 1 }); assert.equal(A.takeAsks(S, [row('a1', 'p1'), row('a9', 'zz')]).add.length, 1); assert.equal(A.takeAsks(S, [row('a1', 'p1')]).add.length, 0);
  assert.equal(A.askTodo(S).length, 1); assert.equal(A.wantTxt(S.asks[0]), '화·토 / 오전·저녁'); assert.equal(A.wantTxt({ days: [0] }), '일요일'); assert.equal(A.wantTxt({}), '요일·시간대는 안 고르셨어요'); assert.deepEqual(v(S), { on: true, n: 1, id: 'a1', st: 'wait' }); assert.deepEqual(v(S, 1), { on: true, n: 1 });
  const { asks, ...r } = S; assert.deepEqual(j(r), B);
});
test('상담: 상태를 바꿔도 기록이 남고, 회원에게는 보류·전환·메모를 알리지 않는다', () => {
  const S = seed(); A.takeAsks(S, [row('a1', 'p1')]); assert.ok(A.setAsk(S, 'a1', 'talk', T0 + 1)); assert.ok(!A.setAsk(S, 'a1', 'talk')); assert.ok(!A.setAsk(S, 'a1', 'x')); assert.equal(v(S).st, 'talk'); A.setAskMemo(S, 'a1', ' 비밀 메모 ');
  for (const st of ['hold', 'done']) { A.setAsk(S, 'a1', st, T0 + 9); assert.equal(v(S).st, 'end'); } assert.ok(!/비밀|hold|done/.test(JSON.stringify(v(S)))); assert.deepEqual(S.asks[0].log.map(x => x.to), ['wait', 'talk', 'hold', 'done']); assert.equal(A.askTodo(S).length, 0);
  A.takeAsks(S, [row('a2', 'p1', { at: new Date(T0 + 1e6).toISOString() })]); assert.equal(S.asks.length, 2); assert.deepEqual([v(S).id, v(S).st], ['a2', 'wait']);
});
test('상담: 회원 취소는 대기일 때만', () => {
  const S = seed(); A.takeAsks(S, [row('a1', 'p1'), row('a2', 'p2')]); A.setAsk(S, 'a2', 'talk', T0 + 5); const r = A.takeAsks(S, [row('a1', 'p1', { st: 'cancel', offAt: new Date(T0 + 9).toISOString() }), row('a2', 'p2', { st: 'cancel' }), row('a3', 'p1', { st: 'cancel' })]);
  assert.equal(r.off.length, 1); assert.deepEqual(S.asks.map(a => a.st), ['cancel', 'talk']); assert.equal(v(S).st, 'end');
  assert.ok(!A.setAsk(S, 'a1', 'wait')); assert.ok(A.setAsk(S, 'a1', 'talk')); assert.ok(!A.setAsk(S, 'a1', 'wait')); assert.equal(A.takeAsks(S, [row('a1', 'p1', { st: 'cancel' })]).off.length, 0);   // 취소한 요청은 대기로 못 돌아가고 알림도 다시 뜨지 않는다
});
test('상담: 버튼을 숨겨도 진행 중인 요청은 보인다, 보강 규칙이 없으면 횟수 안내 없음', () => {
  const S = seed(); S.askOff = true; assert.equal(v(S), null); delete S.askOff; A.takeAsks(S, [row('a1', 'p1')]); S.askOff = true; assert.deepEqual(v(S), { on: false, n: 1, id: 'a1', st: 'wait' }); A.setAsk(S, 'a1', 'done'); assert.equal(v(S), null); delete S.askOff; delete S.rule; assert.equal(v(S, 1).n, undefined);
});
test('상담 두 기기: 요청은 모두, 상태·메모는 저마다 나중 것', () => {
  const B = seed(); A.takeAsks(B, [row('a1', 'p1')]); const M = j(B), T = j(B); A.setAsk(M, 'a1', 'talk', T0 + 10); A.setAsk(M, 'a1', 'hold', T0 + 30); A.setAsk(T, 'a1', 'done', T0 + 20); A.setAskMemo(T, 'a1', '메모', T0 + 40); A.takeAsks(T, [row('a2', 'p2')]); M.savedAt = 1; T.savedAt = 2;
  for (const base of [B, null]) { const r = Y.merge(base && j(base), M, T), q = Y.merge(base && j(base), T, M); assert.equal(r.conflicts.length, 0); assert.deepEqual(r.data.asks, q.data.asks); assert.deepEqual(r.data.asks.map(a => [a.id, a.st, a.memo]), [['a1', 'hold', '메모'], ['a2', 'wait', undefined]]); assert.equal(r.data.asks[0].log.length, 4); }
  const C = j(B); delete C.asks; C.savedAt = 3; assert.equal(Y.merge(j(B), C, j(B)).data.asks.length, 1);             // 한 기기에 아직 없어도 지워지지 않는다
});
