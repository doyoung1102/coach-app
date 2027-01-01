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

// ---------- 그룹 반원 (docs/spec/update2.md 1단계) ----------
import fs from 'node:fs';
import { gMid, findWho, buildGView, groupReady } from '../member-share.js';
const GS = () => ({ ...S(), groups: [{ id: 'g1', name: '토요반', day: 6, time: '10:00', people: [
  { name: '옛반원', total: 4, base: 0, since: '2026-12-01', abs: ['2026-12-12'], mk: [], phone: '010-9999-8888', memo: '반원비밀' },
  { id: 'px', name: '새반원', total: 0, base: 0, since: '2026-12-10', abs: ['2026-12-26'], mk: [], outs: [['2026-12-18', '2026-12-20']] }] }, { id: 'g2', name: '없앤반', end: '2026-12-01', people: [{ id: 'py', name: '와이' }] }],
  payments: [{ id: 'q1', gid: 'g1', pid: 'px', date: '2026-12-10', c: 8, amt: 765432 }, { id: 'q2', gid: 'g1', pid: 'px', date: '2026-12-15', c: 4, amt: 1, un: true }],
  lessons: [...S().lessons, ...[['2026-12-05', 'ok'], ['2026-12-12', 'ok'], ['2026-12-19', 'ok'], ['2026-12-20', 'off'], ['2026-12-26', 'plan'], ['2027-01-02', 'plan'], ['2026-12-01', 'plan']].map(([date, status], i) => ({ id: 'gl' + i, gid: 'g1', date, time: '10:00', dur: 50, status, why: status === 'off' ? '비밀사유' : undefined })),
    { id: 'gm1', gid: 'g1', date: '2026-12-22', time: '20:00', status: 'ok', who: ['i0', 'px'], here: ['i0'] }, { id: 'gm2', gid: 'g1', date: '2026-12-28', time: '20:00', status: 'plan', who: ['px'] }] });
test('반원: mid 모양과 찾기', () => {
  const s = GS(), g = s.groups[0]; assert.deepEqual(g.people.map(p => gMid(g, p)), ['g:g1:i0', 'g:g1:px']);
  assert.deepEqual(findWho(s, 'g:g1:px'), { g, p: g.people[1] }); assert.deepEqual(findWho(s, 'm1'), { m: s.members[0] }); assert.equal(findWho(s, 'g:g2:py').p.name, '와이');
  for (const x of ['g:g1:i1', 'g:g1:', 'g:zz:px', 'zz', '', null, undefined]) assert.equal(findWho(s, x), null, String(x));
});
test('반원: 남은 횟수는 코치 앱과 같고, 참석·결석·휴강·보강이 그 사람 것만', () => {
  const s = GS(), g = s.groups[0], [a, b] = g.people, A = buildGView(s, g, a, opt), B = buildGView(s, g, b, opt);
  assert.equal(A.left, L.gLeft(s, g, a)); assert.equal(B.left, L.gLeft(s, g, b)); assert.deepEqual([A.total, A.left, B.total, B.left], [4, 1, 4, 11]); assert.equal(A.grp, '토요반');
  assert.deepEqual(A.past.map(l => [l.d, l.st, l.mk]), [['2026-12-22', 'ok', true], ['2026-12-20', 'off', false], ['2026-12-19', 'ok', false], ['2026-12-12', 'abs', false], ['2026-12-05', 'ok', false]]);
  assert.deepEqual(B.past.map(l => [l.d, l.st, l.mk]), [['2026-12-22', 'abs', true], ['2026-12-20', 'off', false], ['2026-12-12', 'ok', false]]);   // 시작 전 수업과 빠져 있던 날은 없음
  assert.deepEqual(A.next.map(l => [l.d, l.mk, !!l.abs]), [['2026-12-26', false, false], ['2027-01-02', false, false]]); assert.deepEqual(B.next.map(l => [l.d, l.mk, !!l.abs]), [['2026-12-26', false, true], ['2026-12-28', true, false], ['2027-01-02', false, false]]);
  a.base = 30; assert.equal(buildGView(s, g, a, opt).left, 0);
});
test('반원: 다른 반원·연락처·금액·사유를 보내지 않고, 뺀 반원과 없앤 반은 null', () => {
  const s = GS(), g = s.groups[0], v = buildGView(s, g, g.people[0], opt), j = JSON.stringify(v); for (const bad of ['새반원', '010-', '비밀', '765432', 'px', 'g1', 'gl0']) assert.ok(!j.includes(bad), bad);
  assert.deepEqual(Object.keys(v).sort(), ['coach', 'done', 'grp', 'left', 'name', 'next', 'notes', 'past', 'place', 'total', 'v']);
  g.people[0].out = true; assert.equal(buildGView(s, g, g.people[0], opt), null); assert.equal(buildGView(s, s.groups[1], s.groups[1].people[0], opt), null);
});
test('올릴 내용: 회원과 반원을 함께, 한 명이 오류여도 나머지는 그대로', () => {
  const s = GS(), links = ['m1', 'g:g1:px', 'g:g2:py', 'g:g1:i0', '없음'].map(mid => ({ mid, notesFrom: '2026-12-01' })), all = buildItems(s, links, opt.today, true, true, true, true);
  assert.deepEqual(all.map(x => [x.mid, !!x.data]), [['m1', true], ['g:g1:px', true], ['g:g2:py', false], ['g:g1:i0', true]]); for (const k of ['req', 'hol', 'rn', 'cmt']) assert.ok(!(k in all[1].data));
  s.members[0].notes = [{ d: '2026-12-20', t: '가'.repeat(100001) }]; assert.deepEqual(buildItems(s, links, opt.today).map(x => x.mid), ['g:g1:px', 'g:g2:py', 'g:g1:i0']);
  s.members[0].notes = 5; s.groups[0].people[0].outs = 7; assert.deepEqual(buildItems(s, links, opt.today).map(x => x.mid), ['g:g1:px', 'g:g2:py']);
  delete s.groups; assert.deepEqual(buildItems({ ...S() , groups: undefined }, links, opt.today).map(x => x.mid), ['m1']);
});
test('반원 준비 확인: SQL 전이면 false, 연결 오류면 던짐', async () => {
  assert.equal(await groupReady({ rpc: async () => ({ data: true }) }), true); assert.equal(await groupReady({ rpc: async () => ({ error: { code: 'PGRST202' } }) }), false); await assert.rejects(groupReady({ rpc: async () => ({ error: { code: '' } }) }));
});
test('supabase-member.sql과 supabase-member-group.sql의 같은 함수가 똑같음', () => {
  const f = n => fs.readFileSync(new URL('../' + n, import.meta.url), 'utf8').replace(/\r\n/g, '\n'), a = f('supabase-member.sql'), b = f('supabase-member-group.sql'), fn = (s, n) => s.match(new RegExp(`create or replace function public\\.${n}\\([\\s\\S]*?\\$\\$;\\n`))?.[0];
  for (const n of ['mv_mids', 'mv_link', 'mv_group_ready', 'mv_push']) { assert.ok(fn(a, n), n); assert.equal(fn(a, n), fn(b, n), n); }
});

// ---------- 휴강 규칙 (docs/spec/rule.md) ----------
import * as RL from '../rule.js';
import { ruleReady } from '../member-share.js';
const RUS = (on = true) => { const s = GS(); s.products = [{ k: 'p8', n: '평일 1:1 · 8회', c: 8, f: 320000, type: 'regular' }]; s.members[0].plan = 'p8'; s.members[0].due = false; s.gen = []; s.discounts = []; if (on) { RL.setRule(s, { ...RL.DEF }, 1); s.rule.was = []; } return s; }, ro = { ...opt, req: true, rl: true };
test('휴강 규칙: rl이 꺼져 있거나 코치님이 켜기 전이면 지금과 완전히 같음', () => {
  for (const [on, rl] of [[true, false], [true, undefined], [false, true]]) {
    const s = RUS(on), p = RUS(false), g = x => x.groups[0]; assert.equal(JSON.stringify(buildView(s, s.members[0], { ...ro, rl })), JSON.stringify(buildView(p, p.members[0], { ...opt, req: true })));
    for (const i of [0, 1]) assert.equal(JSON.stringify(buildGView(s, g(s), g(s).people[i], { ...opt, rl })), JSON.stringify(buildGView(p, g(p), g(p).people[i], opt)));
  }
});
test('휴강 규칙: 결제·문구·남은 보강·레슨별 규칙은 rule.js 값 그대로, 남은 횟수는 그대로', () => {
  const s = RUS(), m = s.members[0], v = buildView(s, m, ro), V = RL.viewOf(s, m, opt.today); assert.deepEqual(v.pay, V.pay); assert.equal(v.pay.amt, 320000); assert.equal(v.rtx, RL.DEF.txt); assert.deepEqual(v.rl, V.rl);
  assert.ok(v.next.length && v.next.every(l => l.id && JSON.stringify(l.r) === JSON.stringify(V.r[l.id]))); assert.equal(v.left, buildView(s, m, opt).left); assert.ok(v.next.every(l => buildView(s, m, { ...ro, req: false }).next.some(x => x.id === l.id)));
  assert.ok(!v.past.some(l => l.cut)); s.lessons.find(l => l.id === 'l3').why = '회원'; assert.deepEqual(buildView(s, m, ro).past.filter(l => l.cut).map(l => l.d), ['2026-12-17']); assert.ok(!JSON.stringify(buildView(s, m, opt)).includes('cut'));
  s.rule.was = ['m1']; const o = buildView(s, m, ro); assert.ok(o.pay && !('rl' in o)); assert.ok(o.next.slice(0, 1).every(l => !l.r));   // 켤 때 있던 회원: 이번 회차는 예전 방식
});
test('휴강 규칙: 반원은 불참 신청할 수업만 id·r, 차감 표시, 신청 상태', () => {
  const s = RUS(), g = s.groups[0], p = g.people[1], v = () => buildGView(s, g, p, ro); let a = v(); assert.deepEqual(a.next.map(l => [l.d, !!l.id, l.r?.g || 0, !!l.abs]), [['2026-12-26', false, 0, true], ['2026-12-28', false, 0, false], ['2027-01-02', true, 1, false]]); assert.equal(a.rtx, RL.DEF.gtxt); assert.ok(!('rl' in a) && !('req' in a));
  p.cut = ['2026-12-26', '2026-12-12']; p.abs.push('2026-12-12'); a = v(); assert.equal(a.next[0].cut, true); assert.deepEqual(a.past.filter(l => l.cut).map(l => [l.d, l.st]), [['2026-12-12', 'abs']]);
  const r = { kind: 'abs', mid: 'g:g1:px', lid: 'gl5', d: '2027-01-02', t: '10:00' }, st = x => requestState(s, { ...r, ...x }); assert.equal(st(), 'ready'); assert.equal(st({ t: '11:00' }), 'changed'); assert.equal(st({ lid: 'l4' }), 'gone'); assert.equal(st({ lid: 'gm2' }), 'gone'); assert.equal(st({ mid: 'g:g1:zz' }), 'gone'); p.abs.push('2027-01-02'); assert.equal(st(), 'done'); p.out = true; assert.equal(st(), 'gone');
});
test('휴강 규칙: buildItems·pushViews가 rl을 맨 뒤로 전하고, 준비 확인은 SQL 전이면 false', async () => {
  const s = RUS(); let got; const sb = { rpc: async (f, a) => { if (f === 'mv_push') got = a; return { data: f === 'mv_list' ? [{ mid: 'm1' }, { mid: 'g:g1:px' }] : 1 }; } };
  await pushViews(sb, s, 3, opt.today, true, true, true, true, true); assert.ok(got.p_items.every(x => x.data.pay && x.data.rtx)); await pushViews(sb, s, 3, opt.today, true, true, true, true); assert.ok(got.p_items.every(x => !('pay' in x.data) && !('rtx' in x.data) && !x.data.next.some(l => l.r)));
  assert.equal(await ruleReady({ rpc: async () => ({ data: true }) }), true); assert.equal(await ruleReady({ rpc: async () => ({ error: { code: 'PGRST202' } }) }), false); await assert.rejects(ruleReady({ rpc: async () => ({ error: { code: '' } }) }));
});

// ---------- 날씨·공휴일·코치 사정 휴강의 답 (docs/spec/off.md) ----------
import { offOut, listOffs } from '../member-share.js';
const OFS = () => { const s = RUS(), l = s.lessons.filter(x => x.mid === 'm1' && x.status === 'plan').sort((a, b) => a.date < b.date ? -1 : 1)[0]; Object.assign(l, { status: 'off', why: '날씨비밀사유', of: { by: '2099-01-01' } }); return { s, l, m: s.members[0] }; };
test('휴강 답: 적어 둔 칸만 보내고 사유·이름·다른 분의 답은 버린다', () => {
  assert.deepEqual(offOut(undefined), []); assert.deepEqual(offOut([]), []);
  const x = { id: 7, d: '2027-01-02', t: '19:00', st: 'mk', w: 'y', wt: 5, by: '2027-01-05', ask: false, tm: true, p0: 'a', p1: 'b', e0: 'c', e1: 'd', pre: true, mt: { d: '2027-01-09', t: '10:00', mid: 'm9', name: '남' } };
  assert.equal(offOut([{ ...x, nx: true }])[0].nx, true); assert.ok(!('nx' in offOut([{ ...x, nx: false }])[0]));
  assert.deepEqual(offOut([{ ...x, why: '날씨', names: ['남'], s: 'c' }]), [{ ...x, id: '7', mt: { d: '2027-01-09', t: '10:00' } }]);
  assert.deepEqual(offOut([{ id: 'a', d: '2027-01-02', t: '19:00', st: 'wait', by: '2027-01-05', ask: true }]), [{ id: 'a', d: '2027-01-02', t: '19:00', st: 'wait', w: '', wt: 0, by: '2027-01-05', ask: true, tm: false, p0: '', p1: '', e0: '', e1: '', pre: false }]);
});
test('휴강 답: of가 꺼져 있거나 휴강이 없거나 설정을 켜기 전이면 완전히 같음, 반원에게는 안 감', () => {
  const { s, l, m } = OFS(), on = buildView(s, m, { ...ro, of: true }), no = buildView(s, m, ro); assert.ok(!('off' in no)); assert.equal(JSON.stringify(buildView(s, m, { ...ro, of: false })), JSON.stringify(no));
  assert.equal(on.off.length, 1); assert.deepEqual(on.off, offOut(RL.offViewOf(s, m, opt.today))); assert.deepEqual([on.off[0].id, on.off[0].d], [l.id, l.date]); const { off, ...rest } = on; assert.deepEqual(rest, no); assert.ok(!JSON.stringify(on).includes('비밀사유'));
  delete s.rule.ot; assert.equal(JSON.stringify(buildView(s, m, { ...ro, of: true })), JSON.stringify(buildView(s, m, ro))); const r = RUS(); assert.equal(JSON.stringify(buildView(r, r.members[0], { ...ro, of: true })), JSON.stringify(buildView(r, r.members[0], ro)));
  const g = s.groups[0]; assert.ok(!('off' in buildGView(s, g, g.people[1], { ...ro, of: true })));
});
test('휴강 답: buildItems·pushViews가 of를 맨 뒤로 전하고, listOffs는 SQL 전이면 NO_SQL', async () => {
  const { s } = OFS(); let got; const sb = { rpc: async (f, a) => { if (f === 'mv_push') got = a; return { data: f === 'mv_list' ? [{ mid: 'm1' }, { mid: 'g:g1:px' }] : 1 }; } }, has = () => got.p_items.map(x => 'off' in x.data);
  await pushViews(sb, s, 3, opt.today, true, true, true, true, true, true); assert.deepEqual(has(), [true, false]); await pushViews(sb, s, 3, opt.today, true, true, true, true, true); assert.deepEqual(has(), [false, false]);
  assert.deepEqual(await listOffs({ rpc: async f => ({ data: [f] }) }), ['mv_off_list']); await assert.rejects(listOffs({ rpc: async () => ({ error: { code: 'PGRST202' } }) }), e => e.code === 'NO_SQL');
});

// ---------- 그룹 휴강: 희망자 보강 / 휴강 할인 (docs/spec/goff.md) ----------
import { goffOut } from '../member-share.js';
const GOF = { g: true, id: 'gl3', d: '2026-12-20', t: '10:00', st: 'wait', w: '', wt: 5, by: '2099-01-01', ask: true, min: 3, ea: 40000 };
test('그룹 휴강: 적어 둔 칸만 보내고 다른 반원의 이름·답·인원수는 버린다', () => {
  assert.deepEqual(goffOut(undefined), []); assert.deepEqual(goffOut([{ ...GOF, why: '비밀', who: ['i0', 'px'], a: { i0: { w: 'y' } }, n: 2, s: 'c', p0: 'x' }]), [GOF]);
  assert.deepEqual(goffOut([{ id: 7, d: 'a', t: 'b', st: 'mk', by: 'c', mt: { d: 'd', t: 'e', who: ['i0'] } }]), [{ g: true, id: '7', d: 'a', t: 'b', st: 'mk', w: '', wt: 0, by: 'c', ask: false, min: 3, mt: { d: 'd', t: 'e' } }]);
  assert.deepEqual(goffOut([{ ...GOF, st: 'dc', ea: 0, amt: 40000 }]).map(o => ['ea' in o, o.amt]), [[false, 40000]]);
});
test('그룹 휴강: 반원 화면은 of가 꺼져 있거나 자료가 없으면 완전히 같음, 할인 휴강·보강 불참 표시는 본인 것만', () => {
  const s = RUS(), g = s.groups[0], [o, p] = g.people, j = (x, k) => JSON.stringify(buildGView(s, g, x, k)); for (const x of [o, p]) assert.equal(j(x, { ...ro, of: true }), j(x, ro));
  const base = buildGView(s, g, p, ro); s.lessons.find(l => l.id === 'gl3').gf = { by: '2026-12-23', t: 1, who: ['px', 'i0'], a: {}, done: 2, r: { px: 40000, i0: 'mk' } }; s.lessons.find(l => l.id === 'gm1').gx = ['px'];
  const at = (v, d) => v.past.filter(l => l.d === d), v = buildGView(s, g, p, ro); assert.deepEqual(at(v, '2026-12-22').map(l => [l.st, l.cut, l.mk]), [['abs', true, true]]); assert.ok(at(v, '2026-12-20').every(l => l.dc === true && l.st === 'off'));
  const w = buildGView(s, g, o, ro); assert.ok(at(w, '2026-12-20').length === 1 && !w.past.some(l => l.dc)); assert.ok(!at(w, '2026-12-22')[0].cut); for (const x of [v, w]) assert.ok(!/비밀사유|"who"|"gf"|"gx"/.test(JSON.stringify(x))); assert.ok(!base.past.some(l => l.dc || (l.mk && l.cut)));
});
test('그룹 휴강: buildItems가 of를 반원에게도 전함 (rule.js에 계산이 있을 때)', { skip: !RL.goffViewOf }, () => {
  const s = RUS(), g = s.groups[0], p = g.people[1], it = of => buildItems(s, [{ mid: 'g:g1:px' }], opt.today, true, true, true, true, true, of)[0].data; assert.ok(!('off' in it(false))); assert.deepEqual(it(true).off || [], goffOut(RL.goffViewOf(s, g, p, opt.today)));
});

// ---------- 개인레슨 상담 (docs/spec/ask.md) ----------
import { askOut, listAsks } from '../member-share.js';
test('상담: 약속한 칸만, 반원에게만, ak가 없으면 전과 같음', () => {
  assert.equal(askOut(null), null); assert.deepEqual(askOut({ on: 1, n: 0, id: 'a', st: 'hold', memo: '비밀' }), { on: true, id: 'a', st: 'end' }); assert.deepEqual(askOut({ on: false, n: 2, id: 'a', st: 'talk' }), { on: false, n: 2, id: 'a', st: 'talk' });
  const s = RUS(), g = s.groups[0], p = g.people[1], j = k => JSON.stringify(buildGView(s, g, p, { ...ro, of: true, ...k })), v0 = j(); assert.equal(j({ ak: false }), v0);
  const { ask, ...rest } = JSON.parse(j({ ak: true })); assert.equal(ask.on, true); assert.equal(JSON.stringify(rest), v0);
  s.asks = [{ id: 'q1', gid: g.id, pid: p.id, name: p.name, gn: '', days: [1], slots: [], at: 5, st: 'hold', stAt: 6, memo: '비밀 메모', log: [] }]; const x = j({ ak: true }); assert.equal(JSON.parse(x).ask.st, 'end'); assert.ok(!/비밀|hold/.test(x)); assert.ok(!('id' in buildGView(s, g, g.people[0], { ...ro, ak: true }).ask));
  s.asks = []; s.askOff = true; assert.ok(!('ask' in buildGView(s, g, p, { ...ro, ak: true })));
});
test('상담: buildItems·pushViews는 맨 끝 ak를 반원에게만 전함', async () => {
  const s = RUS(), g = s.groups[0], mid = gMid(g, g.people[1]), ls = [{ mid: s.members[0].id }, { mid }], it = ak => buildItems(s, ls, ro.today, false, false, false, false, true, true, ak);
  const [m, p] = it(true); assert.ok(!('ask' in m.data)); assert.ok(p.data.ask.on); assert.ok(!it().some(x => 'ask' in x.data));
  let got; const sb = { rpc: async (f, a) => { if (f === 'mv_push') got = a; return { data: f === 'mv_list' ? ls : f === 'mv_ask_list' ? [] : 1 }; } }; await pushViews(sb, s, 3, ro.today, false, false, false, false, true, true, true); assert.ok(got.p_items[1].data.ask.on);
  assert.deepEqual(await listAsks(sb), []); await assert.rejects(listAsks({ rpc: async () => ({ error: { code: 'PGRST202' } }) }), e => e.code === 'NO_SQL');
});
