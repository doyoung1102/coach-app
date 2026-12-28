import test from 'node:test'; import assert from 'node:assert/strict'; import * as H from '../holiday.js'; import * as Y from '../sync.js';
const L = (id, date, time, x = {}) => ({ id, mid: 'm1', date, time, dur: 30, status: 'plan', ...x });
test('공휴일: 음력 날짜와 대체공휴일이 맞다', () => {
  const f = new Intl.DateTimeFormat('en-u-ca-dangi', { month: 'numeric', day: 'numeric', timeZone: 'UTC' }), lunar = d => f.format(new Date(d + 'T00:00:00Z'));
  assert.equal(lunar('2027-02-07'), '1/1'); assert.equal(lunar('2027-05-13'), '4/8'); assert.equal(lunar('2027-09-15'), '8/15');
  for (const [d, n] of Object.entries(H.LIST)) if (n.includes('대체')) assert.ok([1, 2].includes(new Date(d + 'T00:00:00Z').getUTCDay()), d);
});
test('공휴일: 7일 전부터, 예정 레슨만, 시간 순', () => {
  const S = { lessons: [L('b', '2027-02-08', '20:00'), L('a', '2027-02-08', '19:00'), L('c', '2027-02-08', '18:00', { status: 'off' }), L('d', '2027-02-10', '18:00')] };
  assert.deepEqual(H.days(S, '2027-01-31', []), []);
  assert.deepEqual(H.days(S, '2027-02-01', []).map(x => [x.d, x.n, x.ls.map(y => y.l.id)]), [['2027-02-08', '설날 연휴', ['a', 'b']]]);
});
test('공휴일: 직접 넣은 날, 결정과 답', () => {
  const hq = a => ({ hq: { a, d: '2027-02-10', n: '임시' } }), l = L('d', '2027-02-10', '18:00', hq('ask')), S = { hdays: [{ d: '2027-02-10', n: '코트 공사' }], lessons: [l] };
  const an = (ans, x = {}) => [{ mid: 'm1', lid: 'd', d: '2027-02-10', t: '18:00', ans, ...x }];
  assert.equal(H.days(S, '2027-02-09', [])[0].n, '코트 공사');
  assert.equal(H.stateOf(l, []), 'ask'); assert.equal(H.stateOf(l, an('go')), 'yes'); assert.equal(H.stateOf(l, an('off')), 'no');
  assert.equal(H.stateOf(l, an('off', { t: '19:00' })), 'ask');                       // 시간을 옮기기 전의 답은 쓰지 않는다
  assert.equal(H.stateOf(l, an('off', { mid: 'm2' })), 'ask');
  assert.equal(H.stateOf({ ...l, ...hq('go') }, an('go')), 'go'); assert.equal(H.stateOf({ ...l, ...hq('go') }, []), 'go');
  assert.equal(H.stateOf({ ...l, ...hq('go') }, an('off')), 'flip');                  // 확정 직후 도착한 쉴게요는 알린다
  assert.equal(H.stateOf({ ...l, hq: { ...hq('go').hq, r: 'off' } }, an('off')), 'go');   // 보고도 진행으로 정함
  assert.equal(H.stateOf({ ...l, date: '2027-02-11' }, an('off')), 'new');             // 다른 날로 옮긴 레슨
});
test('공휴일: 결정(hq)은 다른 기기의 처리와 합쳐도 남고 충돌이 아니다', () => {
  const base = { members: [{ id: 'm1', name: '가', total: 8, base: 0, carry: 0, since: '2027-01-01' }], lessons: [L('a', '2027-02-08', '19:00'), L('b', '2027-02-02', '19:00')] };
  const m = structuredClone(base), t = structuredClone(base); m.lessons[0].hq = { a: 'ask', d: '2027-02-08', n: '설날 연휴' }; t.lessons[1].status = 'ok'; t.lessons[1].at = 1;
  const r = Y.merge(base, m, t), d = r.data || r; assert.deepEqual(d.lessons.find(l => l.id === 'a').hq, m.lessons[0].hq); assert.equal(d.lessons.find(l => l.id === 'b').status, 'ok');
  assert.equal((r.conflicts || []).length, 0);
});
