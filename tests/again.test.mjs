import test from 'node:test'; import assert from 'node:assert/strict'; import * as A from '../again.js'; import * as Y from '../sync.js';
const M = (x = {}) => ({ id: 'm1', name: '가', rest: '종료', endAt: '2027-03-31', again: { d: '2027-01-02' }, total: 8, base: 0, ...x }), S = (m, lessons = []) => ({ members: [m], lessons, coach: '코치', venue: { name: '테니스장' } }), R = (m, d) => A.reasons(S(m), m, d).map(x => x.k);
test('이전 회원: 달 계산은 월말을 넘기지 않는다', () => { assert.equal(A.addMonths('2027-01-31', 1), '2027-02-28'); assert.equal(A.addMonths('2028-02-29', 12), '2029-02-28'); assert.equal(A.addMonths('2027-12-15', 1), '2028-01-15'); });
test('이전 회원: 한 달 뒤와 명절 14일 전, 동의한 종료 회원만', () => {
  assert.deepEqual(R(M(), '2027-04-29'), []); assert.deepEqual(R(M(), '2027-04-30'), ['1m']);
  const k = M({ ct: { k: ['1m'], d: '2027-05-01' } });
  assert.deepEqual(R(k, '2027-08-31'), []); assert.deepEqual(R(k, '2027-09-01'), ['추석2027-09-15']); assert.deepEqual(R(k, '2027-09-15'), ['추석2027-09-15']); assert.deepEqual(R(k, '2027-09-16'), []);
  for (const x of [{ again: undefined }, { again: { d: '2027-01-02', off: '2027-04-01' } }, { rest: '' }, { rest: '보류 · 부상' }]) assert.deepEqual(R(M(x), '2027-06-01'), []);
  assert.deepEqual(R(M({ ct: { k: [], d: '2027-04-20' } }), '2027-05-10'), []); assert.deepEqual(R(M({ ct: { k: [], d: '2027-04-20' } }), '2027-05-11'), ['1m']);   // 연락하고 3주
});
test('이전 회원: 1년이 지나면 연락은 권하지 않고 동의와 상관없이 지울지 묻는다', () => {
  for (const m of [M(), M({ again: undefined })]) { assert.equal(A.list(S(m), '2028-03-30').old.length, 0); const r = A.list(S(m), '2028-03-31'); assert.equal(r.old.length, 1); assert.equal(r.talk.length, 0); }
  assert.equal(A.list(S(M({ keepTo: '2028-04-30' })), '2028-04-29').old.length, 0); assert.equal(A.list(S(M({ keepTo: '2028-04-30' })), '2028-04-30').old.length, 1);
  assert.equal(A.list(S(M({ rest: '' })), '2029-01-01').old.length, 0);
});
test('이전 회원: 그만둔 날이 없으면 마지막으로 진행한 레슨 날', () => {
  const m = M({ endAt: undefined }), L = (date, status, mid = 'm1') => ({ id: date, mid, date, status });
  assert.equal(A.endOf(S(m, [L('2027-01-05', 'ok'), L('2027-02-05', 'noshow'), L('2027-03-05', 'off'), L('2027-04-05', 'ok', 'm2')]), m), '2027-02-05');
  assert.deepEqual(A.list(S({ ...m, again: undefined }), '2030-01-01').none.map(x => x.id), ['m1']);   // 날짜를 모르면 적어 달라고 한다
});
test('이전 회원: 종료·다시 활동·동의·철회', () => {
  const m = { id: 'm1', name: '가', rest: '종료' }, s = S(m); A.setEnd(s, m, '', undefined, '2027-05-01'); assert.equal(m.endAt, '2027-05-01');
  A.setEnd(s, m, '종료', '2027-04-20', '2027-05-02'); assert.equal(m.endAt, '2027-04-20'); A.setEnd(s, m, '종료', '2027-09-01', '2027-05-02'); assert.equal(m.endAt, '2027-05-02'); A.setEnd(s, m, '종료', '', '2027-05-03'); assert.equal(m.endAt, '2027-05-02');
  A.setAgree(m, true, '2027-05-02'); A.setAgree(m, true, '2027-06-02'); assert.deepEqual(m.again, { d: '2027-05-02' }); A.setAgree(m, false, '2027-07-01'); assert.deepEqual(m.again, { d: '2027-05-02', off: '2027-07-01' }); A.setAgree(m, false, '2027-08-01'); assert.equal(m.again.off, '2027-07-01');
  m.ct = { k: ['1m'] }; m.rest = ''; A.setEnd(s, m, '종료', '', '2027-08-01'); assert.ok(!('endAt' in m) && !('ct' in m)); assert.ok(m.again);
});
test('이전 회원: 모든 문구에 (광고)·전화번호와 무료 거부 방법, 밤에는 보내지 않기', () => {
  const S = m => ({ members: [m], lessons: [], coach: '코치', venue: { name: '테니스장', tel: '000-0000-0000' } });
  for (const k of ['fest', ...A.KINDS.map(x => x[0])]) { const t = A.text(k, S(M()), M(), '추석'); assert.ok(t.startsWith('(광고) 테니스장 코치 / 000-0000-0000\n') && /무료 수신거부: "그만"[^\n]*$/.test(t) && !t.includes('undefined'), k); }
  assert.deepEqual([7, 8, 20, 21].map(A.night), [true, false, false, true]);
});
test('이전 회원: 다른 기기와 합쳐도 동의·종료가 남고 충돌이 아니다', () => {
  const b = { members: [M({ again: undefined, endAt: undefined, rest: '' })], lessons: [], payments: [], slots: [], groups: [], products: [], hist: [], gen: [] }, m = structuredClone(b), t = structuredClone(b);
  Object.assign(m.members[0], { rest: '종료', endAt: '2027-05-01', again: { d: '2027-05-01' } }); t.members[0].memo = '메모';
  const r = Y.merge(b, m, t), x = (r.data || r).members[0]; assert.equal(x.endAt, '2027-05-01'); assert.equal(x.memo, '메모'); assert.ok(A.agreed(x)); assert.equal((r.conflicts || []).length, 0);
});
test('이전 회원: 처리 결과는 14일 안에, 동의는 2년마다 알린다', () => {
  const m = M({ again: { d: '2027-01-02' }, rest: '' }); assert.equal(A.tellOf(m, '2027-01-02'), 'on'); assert.equal(A.tellBy(m, '2027-01-02'), '2027-01-16'); assert.equal(A.list(S(m), '2027-01-02').tell.length, 1);   // 다니는 분도
  A.told(m, 'on', '2027-01-03'); assert.equal(A.tellOf(m, '2028-12-01'), ''); assert.equal(A.tellOf(m, '2028-12-02'), '2y'); assert.equal(A.tellBy(m, '2028-12-02'), '2029-01-01'); assert.equal(A.tellBy(m, '2029-03-01'), '2029-01-01');   // 한 달 전부터, 2년 되는 날의 전날까지
  const e = { ...structuredClone(m), rest: '종료', endAt: '2028-12-01' }; assert.deepEqual(R(e, '2029-01-01'), ['1m']); assert.deepEqual(R(e, '2029-01-02'), []); A.told(e, '2y', '2029-01-20'); assert.deepEqual(R(e, '2029-01-20'), ['1m']); assert.equal(A.tellOf(e, '2030-12-01'), ''); assert.equal(A.tellOf(e, '2030-12-02'), '2y'); assert.equal(A.tellBy(e, '2030-12-02'), '2031-01-01');   // 늦게 알려도 다음은 동의한 날부터 센다
  A.setAgree(e, false, '2029-02-01'); assert.equal(A.tellOf(e, '2029-02-01'), 'off'); assert.equal(A.tellBy(e, '2029-02-01'), '2029-02-15'); for (const k of ['on', 'off', '2y']) assert.ok(!/undefined|NaN|광고\)/.test(A.tellText(k, S(e), e)));
  A.told(e, 'off', '2029-02-02'); assert.equal(A.tellOf(e, '2035-01-01'), ''); A.setAgree(e, true, '2029-03-05', '2029-03-01'); assert.deepEqual(e.again, { d: '2029-03-01' });
  const o = M({ again: { d: '2027-01-02', off: '2027-12-28' } }); A.setAgree(o, true, '2027-12-29', '2027-12-01'); assert.deepEqual(o.again, { d: '2027-12-28' });   // 그만보다 이른 날로는 못 되살림
  assert.match(A.tellText('2y', S(m), m), /카톡·문자/); assert.ok(A.askHead({ coach: '이도영', venue: {} }).startsWith('이도영입니다. '));
});
test('이전 회원: 두 기기에서 모두 바꾸면 합치고, 그만은 남는다', () => {
  const base = x => ({ members: [M(x)], lessons: [], payments: [], slots: [], groups: [], products: [], hist: [], gen: [] });
  const both = (x, f, g) => { const b = base(x), m = structuredClone(b), t = structuredClone(b); f(m.members[0]); g(t.members[0]); m.savedAt = 1; t.savedAt = 2; return [Y.merge(b, m, t), Y.merge(b, t, m)].map(r => (r.data || r).members[0]); };
  for (const x of both({}, m => { m.ct = { k: ['1m', '추석2027-09-15'], d: '2027-09-02' }; }, m => { m.ct = { k: ['1m'] }; })) assert.deepEqual([x.ct.k.sort(), x.ct.d], [['1m', '추석2027-09-15'], '2027-09-02']);
  for (const x of both({}, m => A.setAgree(m, false, '2027-05-01'), m => A.told(m, 'on', '2027-05-02'))) assert.deepEqual(x.again, { d: '2027-01-02', off: '2027-05-01', sd: '2027-05-02' });
  for (const x of both({}, m => A.setAgree(m, false, '2027-05-01'), m => { m.again = { d: '2027-04-01' }; })) assert.equal(x.again.off, '2027-05-01');
  for (const x of both({}, m => A.setAgree(m, false, '2027-05-01'), m => { m.again = { d: '2027-06-01' }; })) assert.ok(A.agreed(x));   // 그만 뒤에 새로 동의
  for (const x of both({}, m => { m.ct = { k: ['1m'], d: '2027-05-01' }; }, m => { m.rest = ''; A.setEnd(null, m, '종료', '', '2027-05-01'); })) { assert.equal(x.rest, ''); x.rest = '종료'; A.setEnd(S(x), x, '', '', '2027-07-01'); assert.deepEqual(R(x, '2027-08-01'), ['1m']); }
});
test('v36: 종료한 다음 달 1일부터 종료 칸에서 숨김, 날을 모르면 안 숨김', () => {
  const S = { lessons: [{ mid: 'b', date: '2026-11-20', status: 'ok' }], members: [] }, m = o => ({ id: 'a', rest: '종료', ...o }), h = (x, d) => A.endHidden(S, x, d);
  assert.deepEqual([h(m({ endAt: '2026-12-31' }), '2026-12-31'), h(m({ endAt: '2026-12-31' }), '2027-01-01'), h(m({ endAt: '2026-12-01' }), '2026-12-31'), h(m({ id: 'b' }), '2026-12-01'), h(m({}), '2027-05-01'), h(m({ rest: '', endAt: '2026-01-01' }), '2026-12-01')], [false, true, false, true, false, false]);
});
