// 회원 화면에 보낼 내용: 보여 줄 것만 담기는지, 남은 횟수가 코치 앱과 같은지
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';
import { buildView, buildItems, linkUrl, pushViews, listLinks, requestState, listAnswers, listRenews, noteRef } from '../member-share.js';

const S = () => ({
  coach: '김코치', venue: { name: '가상 테니스장' }, products: [], slots: [], groups: [], hist: [],
  members: [
    { id: 'm1', name: '가회원', phone: '010-0000-1111', memo: '비밀메모', join: { injury: '무릎비밀' }, total: 8, base: 1, carry: 0, since: '2026-12-01', rest: '', due: true,
      notes: [{ d: '2026-12-20', t: '예전노트' }, { d: '2026-12-23', t: '새노트', v: 'https://ex.com/v' }, { d: '2026-12-24', t: '나쁜링크', v: 'javascript:alert(1)' }] },
    { id: 'm2', name: '다른회원', phone: '010-2222-3333', total: 4, since: '2026-12-01', rest: '종료' }],
  payments: [{ id: 'p1', mid: 'm1', date: '2026-12-01', amt: 987654, how: '카드' }],
  lessons: [
    { id: 'l0', mid: 'm1', date: '2026-11-20', time: '10:00', status: 'ok', num: 8 },
    { id: 'l1', mid: 'm1', date: '2026-12-03', time: '10:00', status: 'ok', memo: '레슨비밀' },
    { id: 'l2', mid: 'm1', date: '2026-12-10', time: '10:00', status: 'miss', why: '부상' },
    { id: 'l3', mid: 'm1', date: '2026-12-17', time: '10:00', status: 'noshow' },
    { id: 'l4', mid: 'm1', date: '2026-12-22', time: '10:00', status: 'plan' },
    { id: 'l6', mid: 'm1', date: '2026-12-31', time: '10:00', status: 'plan', kind: 'makeup' },
    { id: 'l5', mid: 'm1', date: '2026-12-24', time: '10:00', status: 'plan' },
    { id: 'x1', mid: 'm2', date: '2026-12-24', time: '11:11', status: 'plan' }],
});
const opt = { notesFrom: '2026-12-23', today: '2026-12-23' };

test('남은 횟수는 코치 앱 계산과 같고, 넘겨 쓰면 0', () => {
  const s = S(), v = buildView(s, s.members[0], opt);
  assert.equal(v.left, L.leftOf(s, s.members[0])); assert.equal(v.left, 5); assert.equal(v.done, 3);
  s.members[0].base = 20; assert.equal(buildView(s, s.members[0], opt).left, 0);
});
test('보내지 않기로 한 내용이 들어 있지 않음', () => {
  const s = S(), v = buildView(s, s.members[0], opt), j = JSON.stringify(v);
  for (const bad of ['010-', '비밀', '987654', '다른회원', '11:11', '부상', '카드', '예전노트', 'javascript']) assert.ok(!j.includes(bad), bad);
  assert.deepEqual(Object.keys(v).sort(), ['coach', 'done', 'left', 'name', 'next', 'notes', 'past', 'place', 'total', 'v']);
});
test('다가오는 레슨·지난 레슨 순서와 회차, 이전 등록분 제외', () => {
  const s = S(), v = buildView(s, s.members[0], opt);
  assert.deepEqual(v.next.map(l => [l.d, l.mk]), [['2026-12-24', false], ['2026-12-31', true]]);
  assert.deepEqual(v.past.map(l => [l.d, l.st, l.n]), [['2026-12-17', 'noshow', 3], ['2026-12-10', 'miss', null], ['2026-12-03', 'ok', 2]]);
});
test('노트 시작일이 없으면 노트를 보내지 않음', () => { const s = S(); assert.deepEqual(buildView(s, s.members[0], { today: opt.today }).notes, []); });
test('종료 회원은 null, 삭제한 회원은 항목에서 빠짐', () => {
  assert.deepEqual(buildItems(S(), [{ mid: 'm2', notesFrom: '2026-12-01' }, { mid: '없음' }], opt.today), [{ mid: 'm2', data: null }]);
});
test('링크 주소: 링크 값은 # 뒤에만', () => assert.equal(linkUrl('AbC', 'https://a.io/coach-app/index.html?x=1#y'), 'https://a.io/coach-app/member.html#AbC'));
test('링크가 없으면 올리지 않고, SQL 실행 전이면 NO_SQL', async () => {
  const calls = []; assert.equal(await pushViews({ rpc: async f => (calls.push(f), { data: [] }) }, S(), 3, opt.today), 0); assert.deepEqual(calls, ['mv_list']);
  await assert.rejects(listLinks({ rpc: async () => ({ error: { code: 'PGRST202' } }) }), { code: 'NO_SQL' });
});
test('변경 신청: req일 때만 레슨 id와 신청 표시를 보냄', () => {
  const s = S(), v = buildView(s, s.members[0], { ...opt, req: true });
  assert.equal(v.req, true); assert.deepEqual(v.next.map(l => l.id), ['l5', 'l6']);
  assert.ok(!('id' in buildView(s, s.members[0], opt).next[0]));
});
test('신청한 레슨이 그대로인지: 옮김·처리·지움·다른 회원', () => {
  const s = S(), r = { mid: 'm1', lid: 'l5', d: '2026-12-24', t: '10:00' };
  assert.equal(requestState(s, r), 'ready'); assert.equal(requestState(s, { ...r, t: '11:00' }), 'changed');
  assert.equal(requestState(s, { ...r, lid: 'l3' }), 'done'); assert.equal(requestState(s, { ...r, lid: 'zz' }), 'gone'); assert.equal(requestState(s, { ...r, mid: 'm2' }), 'gone');
});

test('고정한 노트: 30개보다 오래돼도 보내고, 시작일 전이거나 보여 줄 것이 없으면 고정하지 않음', () => {
  const s = S(), day = i => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10), o = { notesFrom: '2026-10-01', today: '2026-12-23' };
  s.members[0].notes = [{ d: '2026-09-30', t: '시작일 전', pin: true }, { d: day(0), t: '고정', pin: true, 비밀: 1 }, { d: day(1), t: '', c: { p: 'x', u: 'https://ex.com/c', x: '2026-11-01' }, pin: true }, ...Array.from({ length: 35 }, (_, i) => ({ d: day(i + 2), t: 'n' + i }))];
  const n = buildView(s, s.members[0], o).notes;
  assert.equal(n.length, 31); assert.deepEqual(n.at(-1), { pin: true, d: day(0), t: '고정', v: '' }); assert.equal(n[0].t, 'n34'); assert.equal(n.filter(x => x.pin).length, 1);
});

test('노트 번호: 켜졌을 때만 보내고, 고정해도 같고, 영상을 지울 때 적어 둔 번호를 이어 쓴다', () => {
  const s = S(), m = s.members[0], n = { d: '2026-12-23', t: '글', v: '', c: { p: 'a/1.mp4', u: 'https://ex.com/1', x: '2027-01-20' } }; m.notes = [n];
  const get = cmt => buildView(s, m, { ...opt, cmt }); assert.equal('k' in get(false).notes[0], false); assert.equal('cmt' in get(false), false);
  const k = get(true).notes[0].k; assert.match(k, /^n[0-9a-z]+$/); assert.equal(get(true).cmt, true); assert.equal(noteRef({ ...n, pin: true }), k);
  const { c, ...cut } = n; assert.notEqual(noteRef(cut), k); assert.equal(noteRef({ ...cut, k }), k);
  const seen = new Set(); for (let i = 0; i < 20000; i++) seen.add(noteRef({ d: '2026-12-23', t: 'x' + i })); assert.equal(seen.size, 20000);
});

test('공휴일: hol일 때만 물어본 레슨에 id와 h를 붙이고, 아니면 지금과 완전히 같음', () => {
  const s = S(), m = s.members[0], base = JSON.stringify(buildView(s, m, opt)), l5 = s.lessons.find(l => l.id === 'l5'), l6 = s.lessons.find(l => l.id === 'l6');
  l5.hq = { a: 'ask', d: l5.date, n: '성탄절', 비밀: 1 }; l6.hq = { a: 'go', d: '2020-01-01', n: '옮긴 레슨' };
  assert.equal(JSON.stringify(buildView(s, m, opt)), base); assert.equal(JSON.stringify(buildView(s, m, { ...opt, hol: false })), base);
  const v = buildView(s, m, { ...opt, hol: true }); assert.equal(v.hol, true);
  assert.equal(v.next[0].id, 'l5'); assert.deepEqual(v.next[0].h, { a: 'ask', n: '성탄절' }); assert.ok(!('h' in v.next[1]) && !('id' in v.next[1]));
  l5.hq.a = 'go'; assert.equal(buildView(s, m, { ...opt, hol: true }).next[0].h.a, 'go');
  l5.hq.a = 'x'; assert.ok(!('h' in buildView(s, m, { ...opt, hol: true }).next[0]));
});
test('공휴일: pushViews가 hol을 전하고, 답 목록은 SQL 실행 전이면 NO_SQL', async () => {
  const s = S(); let got; s.lessons.find(l => l.id === 'l5').hq = { a: 'ask', d: s.lessons.find(l => l.id === 'l5').date, n: '성탄절' };
  const sb = { rpc: async (f, a) => { if (f === 'mv_push') got = a; return { data: f === 'mv_list' ? [{ mid: 'm1', notesFrom: '2026-12-01' }] : 1 }; } };
  await pushViews(sb, s, 3, opt.today, false, false, true); assert.equal(got.p_items[0].data.hol, true); assert.equal(got.p_items[0].data.next[0].h.a, 'ask');
  await pushViews(sb, s, 3, opt.today, true, true); assert.ok(!('hol' in got.p_items[0].data));
  await assert.rejects(listAnswers({ rpc: async () => ({ error: { code: 'PGRST202' } }) }), { code: 'NO_SQL' });
});

// ---------- 재등록 의사 (docs/spec/stage3b.md) ----------
const RS = (left, rn, o = {}) => { const s = S(), m = s.members[0]; s.rnAt = '2026-12-01'; m.carry = 0; m.base = 8 - 2 - left; if (rn) m.rn = { s: m.since, ...rn }; Object.assign(m, o); return s; };   // 차감 2회(l1·l3) + base
const rnv = (s, o = {}) => buildView(s, s.members[0], { ...opt, rn: true, ...o });
test('재등록: 꺼져 있거나 물어볼 때가 아니면 지금과 완전히 같음', () => {
  for (const s of [RS(1), RS(0)]) { const base = JSON.stringify(buildView(s, s.members[0], opt)); assert.ok(!base.includes('"rn"')); assert.equal(JSON.stringify(rnv(s, { rn: false })), base); }
  const s = RS(2); assert.equal(JSON.stringify(rnv(s)), JSON.stringify(buildView(s, s.members[0], opt)));
  assert.ok(!('rn' in rnv(RS(1, null, { rest: '보류' })))); assert.equal(rnv(RS(1, null, { rest: '종료' })), null);
});
test('재등록: 물어보는 중·확정·기간을 보내고, 무엇으로 확정했는지는 보내지 않음', () => {
  const s1 = '2026-12-01';
  assert.deepEqual(rnv(RS(1)).rn, { s: s1, a: 'ask' }); assert.deepEqual(rnv(RS(1, { a: 'think' })).rn, { s: s1, a: 'ask' });
  for (const left of [1, 0]) for (const a of ['go', 'stop']) assert.deepEqual(rnv(RS(left, { a })).rn, { s: s1, a: 'ok' });
  assert.deepEqual(rnv(RS(0)).rn, { s: s1, a: 'ask', until: '2026-12-24' }); assert.deepEqual(rnv(RS(0), { today: '2026-12-30' }).rn.until, '2026-12-24');
  assert.equal(rnv(RS(0, { a: 'think', u: '2027-01-05' })).rn.until, '2027-01-05');
  assert.deepEqual(rnv(RS(1, { a: 'go', s: '2026-10-01' })).rn, { s: s1, a: 'ask' });
});
test('재등록: pushViews가 rn을 맨 뒤로 전하고, 답 목록은 SQL 실행 전이면 NO_SQL', async () => {
  const s = RS(1); let got; const sb = { rpc: async (f, a) => { if (f === 'mv_push') got = a; return { data: f === 'mv_list' ? [{ mid: 'm1', notesFrom: '2026-12-01' }] : 1 }; } };
  await pushViews(sb, s, 3, opt.today, true, true, true, true); assert.equal(got.p_items[0].data.rn.a, 'ask');
  await pushViews(sb, s, 3, opt.today, true, true, true); assert.ok(!('rn' in got.p_items[0].data));
  await assert.rejects(listRenews({ rpc: async () => ({ error: { code: 'PGRST202' } }) }), { code: 'NO_SQL' });
});

// ---------- 보강 날짜 (docs/spec/stage4a.md) ----------
test('보강 날짜: 휴강한 날과 보강하는 날을 서로 보내고, 옮기거나 지우면 따라 바뀜', () => {
  const s = S(), m = s.members[0], l = id => s.lessons.find(x => x.id === id), v = () => buildView(s, m, opt), out = () => v().past.find(x => x.d === '2026-12-10'), up = () => v().next.find(x => x.mk);
  assert.ok(!('mt' in out()) && !('mf' in up()));
  l('l2').mkId = 'l6'; l('l6').ref = 'l2'; l('l2').mkWhy = '비밀'; assert.deepEqual(out().mt, { d: '2026-12-31', t: '10:00' }); assert.equal(up().mf, '2026-12-10'); assert.deepEqual(Object.keys(up()).sort(), ['d', 'dur', 'mf', 'mk', 't']); assert.ok(!/부상|비밀/.test(JSON.stringify(v())));
  l('l6').date = '2026-12-30'; l('l6').time = '20:10'; assert.deepEqual(out().mt, { d: '2026-12-30', t: '20:10' });
  l('l6').status = 'ok'; assert.equal(v().past.find(x => x.mk).mf, '2026-12-10'); assert.deepEqual(out().mt, { d: '2026-12-30', t: '20:10' });
  s.lessons = s.lessons.filter(x => x.id !== 'l6'); assert.ok(!('mt' in out()));
  assert.ok(v().past.concat(v().next).filter(x => !x.mk && x.st !== 'miss' && x.st !== 'off').every(x => !('mf' in x) && !('mt' in x)));
});
