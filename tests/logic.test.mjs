// 매치업 핵심 계산 테스트 — 실행: node --test coach-app/tests/
// 설치할 것 없음 (node 기본 기능 node:test, node:assert 만 사용)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';

const NOW = new Date(2026, 11, 21, 19, 5).getTime();          // 12/21 19:05 (기기 시계)
const YESTERDAY_LATE = new Date(2026, 11, 20, 23, 59).getTime();
const TODAY = '2026-12-21';

let seq = 0;
const les = (mid, date, time, status = 'plan', extra = {}) => ({ id: 'l' + String(++seq).padStart(3, '0'), mid, date, time, dur: 30, status, ...extra });
const state = (o = {}) => ({ members: [], lessons: [], payments: [], hist: [], ...o });
const member = (o = {}) => ({ id: 'm1', name: '김민수', total: 4, base: 0, since: '2026-12-01', rest: '', ...o });
const json = S => JSON.parse(JSON.stringify(S));

// ---------- 1. 회차를 기록에서 다시 계산 ----------
test('늦게 처리해도 회차가 날짜순으로 맞다 (월요일 깜빡, 수요일 먼저 진행)', () => {
  const m = member({ base: 2 });
  const mon = les('m1', '2026-12-14', '19:00'), wed = les('m1', '2026-12-16', '19:00');
  const S = state({ members: [m], lessons: [mon, wed] });
  L.applyStatus(S, wed, 'ok', undefined, { now: NOW });
  assert.equal(L.numOf(S, m, wed), 3);
  L.applyStatus(S, mon, 'ok', undefined, { now: NOW + 1 });
  assert.equal(L.numOf(S, m, mon), 3);
  assert.equal(L.numOf(S, m, wed), 4);
});

test('중간 레슨을 예정으로 되돌리면 뒤 레슨 회차가 당겨진다', () => {
  const m = member();
  const a = les('m1', '2026-12-02', '19:00', 'ok'), b = les('m1', '2026-12-09', '19:00', 'ok'), c = les('m1', '2026-12-16', '19:00', 'ok');
  const S = state({ members: [m], lessons: [a, b, c] });
  assert.deepEqual([a, b, c].map(l => L.numOf(S, m, l)), [1, 2, 3]);
  L.applyStatus(S, b, 'plan', undefined, { now: NOW });
  assert.equal(L.numOf(S, m, b), null);            // 예정은 회차 없음
  assert.equal(L.numOf(S, m, c), 2);
});

test('저장된 l.num이 틀려도(옛 데이터) 이번 등록분은 다시 계산해서 보인다', () => {
  const m = member();
  const a = les('m1', '2026-12-02', '19:00', 'ok', { num: 3 }), b = les('m1', '2026-12-09', '19:00', 'ok', { num: 3 });
  const S = state({ members: [m], lessons: [a, b] });
  assert.equal(L.numOf(S, m, a), 1);
  assert.equal(L.numOf(S, m, b), 2);
  assert.equal(a.num, 3);                           // 원래 값은 지우지 않는다
});

test('같은 날 같은 시간 레슨 두 개도 회차가 겹치지 않는다', () => {
  const m = member();
  const a = les('m1', '2026-12-02', '19:00', 'ok'), b = les('m1', '2026-12-02', '19:00', 'ok');
  const S = state({ members: [m], lessons: [b, a] });
  assert.notEqual(L.numOf(S, m, a), L.numOf(S, m, b));
  assert.deepEqual([L.numOf(S, m, a), L.numOf(S, m, b)].sort(), [1, 2]);
});

test('휴강 레슨은 차감하지 않고 그 자리의 다음 회차를 보인다', () => {
  const m = member();
  const a = les('m1', '2026-12-02', '19:00', 'ok'), b = les('m1', '2026-12-09', '19:00', 'off', { why: '우천' }), c = les('m1', '2026-12-16', '19:00', 'ok');
  const S = state({ members: [m], lessons: [a, b, c] });
  assert.equal(L.numOf(S, m, b), 2);
  assert.equal(L.numOf(S, m, c), 2);
  assert.equal(L.usedOf(S, m), 2);
});

test('재등록: 이전 등록분 회차는 그대로, 새 등록분은 1회차부터', () => {
  const m = member({ since: '2026-12-01' });
  const a = les('m1', '2026-12-02', '19:00', 'ok'), b = les('m1', '2026-12-09', '19:00', 'ok');
  const today = les('m1', TODAY, '10:00', 'ok');     // 결제한 날 이미 진행 → 이전 등록분(pre)
  const next = les('m1', '2026-12-23', '19:00');
  const S = state({ members: [m], lessons: [a, b, today, next] });
  // app.js renew와 같은 순서: 회차 고정 → pre 표시 → 시작일 바꾸기
  L.freezeNums(S, m);
  today.pre = true;
  Object.assign(m, { since: TODAY, base: 0, total: 4 });
  assert.deepEqual([a, b, today].map(l => L.numOf(S, m, l)), [1, 2, 3]);
  assert.equal(L.usedOf(S, m), 0);
  L.applyStatus(S, next, 'ok', undefined, { now: NOW });
  assert.equal(L.numOf(S, m, next), 1);
  assert.deepEqual([a, b, today].map(l => L.numOf(S, m, l)), [1, 2, 3]);
});

test('버그 수정: pre 레슨의 상태를 다시 바꿔도 새 등록분에 섞이지 않는다', () => {
  const m = member({ since: TODAY });
  const p = les('m1', TODAY, '10:00', 'ok', { pre: true, num: 4 });
  const S = state({ members: [m], lessons: [p] });
  assert.equal(L.usedOf(S, m), 0);
  L.applyStatus(S, p, 'plan', undefined, { now: NOW });
  L.applyStatus(S, p, 'ok', undefined, { now: NOW + 1 });
  assert.equal(p.pre, true);
  assert.equal(L.usedOf(S, m), 0);
  assert.equal(L.numOf(S, m, p), 4);
});

// ---------- 2. 넘겨 쓴 횟수 ----------
test('등록 횟수를 넘기면 코치용은 음수, 회원용은 0', () => {
  const m = member({ total: 4 });
  const ls = [2, 9, 16, 17, 18].map(d => les('m1', `2026-12-${String(d).padStart(2, '0')}`, '19:00', 'ok'));
  const S = state({ members: [m], lessons: ls });
  assert.equal(L.usedOf(S, m), 5);
  assert.equal(L.leftRaw(S, m), -1);
  assert.equal(L.leftOf(S, m), 0);
  assert.equal(L.needRenew(S, m), true);           // 음수여도 재등록 대상
  assert.equal(L.numOf(S, m, ls[4]), 5);
});

test('남은 0도 재등록 대상, 선결제가 있으면 제외 (기존 기준 유지)', () => {
  const m = member({ total: 2 });
  const S = state({ members: [m], lessons: [les('m1', '2026-12-02', '19:00', 'ok'), les('m1', '2026-12-03', '19:00', 'noshow')] });
  assert.equal(L.leftRaw(S, m), 0);
  assert.equal(L.needRenew(S, m), true);
  S.payments.push({ mid: 'm1', date: '2026-12-05', next: true });
  assert.equal(L.needRenew(S, m), false);
});

// ---------- 3. 1회차 결제 표시 ----------
test('1회차 옆 결제날·결제수단', () => {
  const m = member({ since: '2026-12-21' });
  const first = les('m1', '2026-12-21', '19:00', 'ok'), second = les('m1', '2026-12-24', '19:00', 'ok');
  const S = state({ members: [m], lessons: [first, second], payments: [{ mid: 'm1', date: '2026-12-21', how: '카드' }] });
  assert.equal(L.payMark(S, m, first), '12/21 카');
  assert.equal(L.payMark(S, m, second), '');
  S.payments[0].how = '입금';
  assert.equal(L.payMark(S, m, first), '12/21 입');
  S.payments[0].how = '불러오기';
  assert.equal(L.payMark(S, m, first), '12/21');  // 수단을 지어내지 않는다
  S.payments = [{ mid: 'm1', date: '2026-12-21', how: '선결제', next: true }];
  assert.equal(L.payMark(S, m, first), '');        // 선결제는 등록분 시작 결제가 아님
  S.payments = [];
  assert.equal(L.payMark(S, m, first), '');
});

test('1회차 결제 표시: 노쇼는 붙고, 예정·휴강은 안 붙고, 조정값이 있으면 그 다음 첫 레슨에 붙는다', () => {
  const m = member({ since: '2026-12-21' });
  const l = les('m1', '2026-12-21', '19:00', 'noshow');
  const S = state({ members: [m], lessons: [l], payments: [{ mid: 'm1', date: '2026-12-21', how: '카드' }] });
  assert.equal(L.payMark(S, m, l), '12/21 카');
  l.status = 'off';
  assert.equal(L.payMark(S, m, l), '');
  l.status = 'plan';
  assert.equal(L.payMark(S, m, l), '');
  l.status = 'ok'; m.base = 3;                       // 조정 3회 → 이번 등록분 첫 레슨은 4회차, 거기에 붙는다
  assert.equal(L.numOf(S, m, l), 4);
  assert.equal(L.payMark(S, m, l), '12/21 카');
});

// ---------- 4. 잠금 ----------
test('잠금: 오늘 처리한 기록은 열림, 처리한 날이 지나면 잠김', () => {
  const l = les('m1', '2026-12-14', '19:00', 'ok', { at: NOW });
  assert.equal(L.isLocked(l, TODAY), false);       // 지난주 레슨이어도 오늘 처리했으면 열림
  l.at = YESTERDAY_LATE;
  assert.equal(L.procDay(l), '2026-12-20');
  assert.equal(L.isLocked(l, TODAY), true);
  assert.equal(L.isLocked(l, '2026-12-20'), false);
});

test('잠금: 처리 시각이 없는 옛 레슨은 레슨 날짜를 처리한 날로 본다', () => {
  assert.equal(L.isLocked(les('m1', '2026-12-20', '19:00', 'ok'), TODAY), true);
  assert.equal(L.isLocked(les('m1', TODAY, '19:00', 'ok'), TODAY), false);
});

test('잠금: 예정 레슨과 그룹반 레슨은 잠그지 않는다', () => {
  assert.equal(L.isLocked(les('m1', '2026-12-01', '19:00', 'plan'), TODAY), false);
  assert.equal(L.isLocked({ id: 'g', gid: 'g1', date: '2026-12-01', time: '10:00', status: 'ok' }, TODAY), false);
});

test('처리 시각: 처리하면 저장, 예정으로 되돌리면 지움, 모든 상태에 저장', () => {
  const m = member();
  const l = les('m1', '2026-12-14', '19:00');
  const S = state({ members: [m], lessons: [l] });
  for (const [st, why] of [['ok'], ['noshow'], ['miss', '부상'], ['off', '우천']]) {
    L.applyStatus(S, l, st, why, { now: NOW });
    assert.equal(l.at, NOW, st);
    L.applyStatus(S, l, 'plan', undefined, { now: NOW });
    assert.equal(l.at, undefined);
  }
});

test('지난 기록 고치기로 바꾸면 처리한 날이 오늘이 되어 다시 열린다', () => {
  const m = member();
  const l = les('m1', '2026-12-14', '19:00', 'ok', { at: YESTERDAY_LATE });
  const S = state({ members: [m], lessons: [l] });
  assert.equal(L.isLocked(l, TODAY), true);
  L.applyStatus(S, l, 'noshow', undefined, { via: 'fix', now: NOW });
  assert.equal(L.isLocked(l, TODAY), false);
  assert.equal(S.hist.at(-1).via, 'fix');
});

// ---------- 6. 기록 ----------
test('기록: 처리와 되돌림이 한 줄씩 쌓인다', () => {
  const m = member();
  const l = les('m1', TODAY, '19:00');
  const S = state({ members: [m], lessons: [l] });
  L.applyStatus(S, l, 'ok', undefined, { now: NOW - 60000 });
  L.applyStatus(S, l, 'plan', undefined, { now: NOW });
  assert.equal(S.hist.length, 2);
  assert.deepEqual(S.hist.map(e => [e.from, e.to, e.k]), [['plan', 'ok', 'proc'], ['ok', 'plan', 'undo']]);
  const top = L.histOf(S, l.id).map(L.histLine)[0];  // 최신순
  assert.deepEqual(top, { when: '12/21 19:05', change: '진행 → 예정', kind: '되돌림', left: '남은 3 → 4', via: '' });
});

test('기록 종류: 차감 상태에서 차감 안 되는 상태로 가면 되돌림', () => {
  assert.equal(L.kindOf('ok', 'miss'), 'undo');
  assert.equal(L.kindOf('noshow', 'off'), 'undo');
  assert.equal(L.kindOf('ok', 'noshow'), 'proc');
  assert.equal(L.kindOf('plan', 'ok'), 'proc');
  assert.equal(L.kindOf('miss', 'ok'), 'proc');
  assert.equal(L.kindOf('miss', 'plan'), 'undo');
  assert.equal(L.kindOf('ok', 'del'), 'undo');
});

test('같은 버튼을 두 번 눌러도 한 번만 처리되고 기록도 한 줄', () => {
  const m = member();
  const l = les('m1', TODAY, '19:00');
  const S = state({ members: [m], lessons: [l] });
  assert.ok(L.applyStatus(S, l, 'ok', undefined, { now: NOW }));
  assert.equal(L.applyStatus(S, l, 'ok', undefined, { now: NOW + 1000 }), null);
  assert.equal(S.hist.length, 1);
  assert.equal(l.at, NOW);                          // 처리 시각도 그대로
  assert.equal(L.usedOf(S, m), 1);
});

test('휴강 사유만 바꿔도 기록된다', () => {
  const m = member();
  const l = les('m1', TODAY, '19:00');
  const S = state({ members: [m], lessons: [l] });
  L.applyStatus(S, l, 'miss', '사정', { now: NOW });
  L.applyStatus(S, l, 'miss', '부상', { now: NOW + 1 });
  assert.equal(S.hist.length, 2);
  assert.equal(L.histLine(S.hist[1]).change, '회원 휴강(사정) → 회원 휴강(부상)');
});

test('토스트 되돌리기(restoreLesson)도 되돌림으로 기록되고 레슨은 원래대로', () => {
  const m = member();
  const l = les('m1', TODAY, '19:00');
  const S = state({ members: [m], lessons: [l] });
  const prev = L.applyStatus(S, l, 'ok', undefined, { now: NOW });
  L.restoreLesson(S, l, prev, { now: NOW + 1000 });
  assert.equal(l.status, 'plan');
  assert.equal(l.at, undefined);
  assert.equal(L.usedOf(S, m), 0);
  assert.deepEqual(S.hist.map(e => [e.from, e.to, e.k, e.via]), [['plan', 'ok', 'proc', undefined], ['ok', 'plan', 'undo', 'undo']]);
});

test('모두 진행과 그 되돌리기도 레슨마다 기록된다', () => {
  const m1 = member(), m2 = member({ id: 'm2', name: '박지훈' });
  const a = les('m1', TODAY, '18:00'), b = les('m2', TODAY, '19:00');
  const S = state({ members: [m1, m2], lessons: [a, b] });
  const prevs = [a, b].map(l => [l, L.applyStatus(S, l, 'ok', undefined, { via: 'all', now: NOW })]);
  for (const [l, p] of prevs) L.restoreLesson(S, l, p, { now: NOW + 1 });
  assert.equal(S.hist.length, 4);
  assert.deepEqual(S.hist.map(e => e.via), ['all', 'all', 'undo', 'undo']);
});

test('진행 레슨을 삭제해도 기록과 삭제 사실이 남는다', () => {
  const m = member();
  const l = les('m1', TODAY, '19:00');
  const S = state({ members: [m], lessons: [l] });
  L.applyStatus(S, l, 'ok', undefined, { now: NOW });
  const i = L.deleteLesson(S, l, { now: NOW + 1 });
  assert.equal(S.lessons.includes(l), false);
  const h = L.histOf(S, l.id);
  assert.equal(h.length, 2);
  assert.deepEqual([h[0].from, h[0].to, h[0].k, h[0].l0, h[0].l1], ['ok', 'del', 'undo', 3, 4]);
  assert.equal(L.usedOf(S, m), 0);
  L.undeleteLesson(S, l, i, { now: NOW + 2 });      // 삭제 되돌리기
  assert.equal(L.histOf(S, l.id)[0].ev, 'undel');
  assert.equal(L.usedOf(S, m), 1);
});

test('예정 레슨 삭제도 기록한다', () => {
  const l = les('m1', TODAY, '19:00');
  const S = state({ members: [member()], lessons: [l] });
  L.deleteLesson(S, l, { now: NOW });
  assert.equal(S.hist.length, 1);
  assert.equal(S.hist[0].ev, 'del');
});

test('그룹반 레슨은 기록하지 않는다 (명세 밖)', () => {
  const g = { id: 'g1l', gid: 'g1', date: TODAY, time: '10:00', status: 'plan' };
  const S = state({ lessons: [g] });
  L.applyStatus(S, g, 'ok', undefined, { now: NOW });
  assert.equal(g.status, 'ok');
  assert.equal(S.hist.length, 0);
});

// ---------- 기존 데이터 호환 ----------
test('옛 데이터(hist 없음, at 없음, num·pre 있음)를 불러와도 남은 횟수가 바뀌지 않는다', () => {
  // 이번 업데이트 전 앱이 저장한 모양 그대로
  const old = {
    members: [{ id: 'm1', name: '김민수', total: 4, base: 1, since: '2026-12-01' }],
    lessons: [
      { id: 'a', mid: 'm1', date: '2026-11-25', time: '19:00', status: 'ok', num: 4 },          // 이전 등록분
      { id: 'b', mid: 'm1', date: '2026-12-01', time: '10:00', status: 'ok', num: 5, pre: true }, // 재등록한 날 이전 등록분
      { id: 'c', mid: 'm1', date: '2026-12-02', time: '19:00', status: 'ok', num: 2 },
      { id: 'd', mid: 'm1', date: '2026-12-09', time: '19:00', status: 'noshow', num: 2 },     // 옛 버그로 겹친 숫자
      { id: 'e', mid: 'm1', date: '2026-12-16', time: '19:00', status: 'plan' },
    ],
    payments: [],
  };
  const S = { hist: [], ...json(old) };              // app.js load()와 같은 방식 ({...blank(), ...저장된 것})
  const m = S.members[0];
  assert.equal(L.usedOf(S, m), 3);                    // base 1 + c, d
  assert.equal(L.leftRaw(S, m), 1);
  const by = id => S.lessons.find(l => l.id === id);
  assert.equal(L.numOf(S, m, by('a')), 4);            // 이전 등록분은 저장된 숫자
  assert.equal(L.numOf(S, m, by('b')), 5);
  assert.equal(L.numOf(S, m, by('c')), 2);
  assert.equal(L.numOf(S, m, by('d')), 3);            // 겹친 숫자는 바로잡혀 보임
  assert.equal(L.isLocked(by('c'), TODAY), true);     // at 없음 → 레슨 날짜 기준
  // 원본 필드는 그대로
  assert.deepEqual(S.lessons.map(l => l.num), [4, 5, 2, 2, undefined]);
});

test('hist 배열이 아예 없는 상태에서도 기록이 시작된다', () => {
  const m = member();
  const l = les('m1', TODAY, '19:00');
  const S = { members: [m], lessons: [l], payments: [] };
  L.applyStatus(S, l, 'ok', undefined, { now: NOW });
  assert.equal(S.hist.length, 1);
  assert.deepEqual(L.histOf({ lessons: [] }, 'x'), []);
});

test('기록은 백업(JSON)으로 저장했다 불러와도 그대로', () => {
  const m = member();
  const l = les('m1', TODAY, '19:00');
  const S = state({ members: [m], lessons: [l] });
  L.applyStatus(S, l, 'off', '우천', { via: 'rain', now: NOW });
  const back = json(S);
  assert.deepEqual(back.hist, S.hist);
  assert.equal(back.lessons[0].at, NOW);
  assert.equal(L.isLocked(back.lessons[0], TODAY), false);
});

// ---------- 종료 처리를 늦게 한 회원 ----------
test('종료한 회원의 예정 레슨만 숨긴다: 지난 날·오늘·앞날 모두, 처리한 기록과 다른 회원·그룹반은 그대로', () => {
  const S = { members: [{ id: 'e', name: '가짜종료', total: 4, base: 0, since: '2026-12-01', rest: '종료' }, { id: 'h', name: '가짜보류', total: 4, rest: '보류 · 여행' }, { id: 'a', name: '가짜활동', total: 4, rest: '' }], payments: [], hist: [], lessons: [
    { id: 'today', mid: 'e', date: '2026-12-22', time: '19:00', status: 'plan' }, { id: 'past', mid: 'e', date: '2026-12-15', time: '19:00', status: 'plan' }, { id: 'next', mid: 'e', date: '2026-12-29', time: '19:00', status: 'plan' },
    { id: 'ok', mid: 'e', date: '2026-12-08', time: '19:00', status: 'ok' }, { id: 'ns', mid: 'e', date: '2026-12-09', time: '19:00', status: 'noshow' }, { id: 'off', mid: 'e', date: '2026-12-10', time: '19:00', status: 'off' },
    { id: 'hold', mid: 'h', date: '2026-12-22', time: '19:00', status: 'plan' }, { id: 'act', mid: 'a', date: '2026-12-22', time: '19:00', status: 'plan' }, { id: 'grp', gid: 'g', date: '2026-12-22', time: '19:00', status: 'plan' }, { id: 'gone', mid: 'x', date: '2026-12-22', time: '19:00', status: 'plan' }] };
  const before = JSON.stringify(S);
  assert.deepEqual(S.lessons.filter(l => L.isStale(S, l)).map(l => l.id).sort(), ['next', 'past', 'today']);
  assert.deepEqual(L.staleOf(S, 'e').map(l => l.id), ['past', 'today', 'next']);   // 날짜순
  assert.equal(JSON.stringify(S), before);                                          // 데이터는 건드리지 않음
  // 회원 화면에서 진행 처리하면 1회 차감되고 다시 보인다
  const l = S.lessons.find(x => x.id === 'past'), left = L.leftRaw(S, S.members[0]);
  L.applyStatus(S, l, 'ok', undefined, { now: 1 });
  assert.equal(L.leftRaw(S, S.members[0]), left - 1); assert.equal(L.isStale(S, l), false); assert.equal(S.hist.length, 1);
  // 종료를 풀면 남은 예정 레슨이 다시 보인다
  S.members[0].rest = ''; assert.deepEqual(L.staleOf(S, 'e'), []);
});

test('고정 시간 레슨을 다른 날로 옮기면 처음 날짜를 skip에 적는다 (다시 생기지 않게)', () => {
  const mk = x => ({ members: [], payments: [], hist: [], gen: ['2026-12'], slots: [{ id: 's1', mid: 'a', day: 5, time: '10:00' }], lessons: [{ ...les('a', '2026-12-25', '10:00'), slotId: 's1', ...x }] });
  let S = mk(), l = S.lessons[0], mv = (d, t = '10:00') => L.moveLesson(S, l, d, t, { now: NOW });
  mv('2026-12-25', '11:00'); assert.equal(S.slots[0].skip, undefined);             // 시간만 바꿈
  mv('2026-12-26'); assert.deepEqual(S.slots[0].skip, ['2026-12-25']);
  mv('2027-02-05'); mv('2026-12-28'); assert.deepEqual(S.slots[0].skip, ['2026-12-25', '2026-12-26']);   // 아직 안 만든 2월은 적지 않음 → 2월 레슨이 정상으로 생김
  S = mk({ date: '2026-12-26', moved: { date: '2026-12-25', time: '10:00' } }); l = S.lessons[0];           // 옛 버전에서 옮긴 레슨을 한 번 더 옮김
  mv('2026-12-27'); assert.deepEqual(S.slots[0].skip, ['2026-12-25']);
  S = mk({ slotId: undefined }); l = S.lessons[0]; mv('2026-12-26'); assert.equal(S.slots[0].skip, undefined);
});

// ---------- 2단계 가: 시작일, 상품 횟수 ----------
const S2 = (o = {}) => ({ hist: [], products: [{ k: 'p4', n: '4회', c: 4, f: 1000 }], payments: [], slots: [], gen: [], members: [{ id: 'a', name: 'a', total: 4, base: 0, since: '2026-12-01', plan: 'p4', rest: '' }], lessons: [], ...o });
test('시작일 바꾸기: 차감된 레슨이 없으면 바뀌고 기록과 시작 결제가 따라감', () => {
  const S = S2({ payments: [{ id: 'q', mid: 'a', date: '2026-12-01', plan: 'p4', amt: 1000 }], lessons: [{ id: 'l1', mid: 'a', date: '2026-12-03', time: '19:00', status: 'plan' }] }), m = S.members[0];
  assert.equal(L.setSince(S, m, '2027-01-05').from, '2026-12-01');
  assert.equal(m.since, '2027-01-05'); assert.equal(L.leftRaw(S, m), 4); assert.equal(L.startPay(S, m).id, 'q');
  assert.equal(S.hist.at(-1).ev, 'since'); assert.ok(L.histLine(S.hist.at(-1)).change.includes('시작일'));
});
test('시작일 바꾸기: 남은 횟수가 달라지면 막고 아무것도 안 바꿈', () => {
  const S = S2({ lessons: [{ id: 'l1', mid: 'a', date: '2026-12-03', time: '19:00', status: 'ok' }, { id: 'l0', mid: 'a', date: '2026-11-20', time: '19:00', status: 'noshow', num: 4 }] }), m = S.members[0], was = JSON.stringify(S);
  assert.equal(L.setSince(S, m, '2026-12-04').err, 'held');   // 이번 등록분 레슨이 빠짐
  assert.equal(L.setSince(S, m, '2026-11-15').err, 'held');   // 지난 등록분 레슨이 들어옴
  assert.equal(JSON.stringify(S), was);
  assert.equal(L.setSince(S, m, '2026-12-03').from, '2026-12-01'); assert.equal(L.leftRaw(S, m), 3);
});
test('선결제 뒤 상품 횟수를 바꿔도 받을 때의 횟수로 시작', () => {
  const S = S2(), m = S.members[0]; S.members[0].base = 4;
  L.recordPrepay(S, m, { plan: 'p4', how: '카드', amt: 1000, c: 4, today: '2026-12-10', now: 1 }); S.products[0].c = 10;
  const l = { id: 'l1', mid: 'a', date: '2026-12-11', time: '19:00', status: 'plan' }; S.lessons.push(l);
  const r = L.processLesson(S, l, 'ok', undefined, { today: '2026-12-11', now: 9e6 });
  assert.ok(r.renew); assert.equal(m.total, 4); assert.equal(L.leftRaw(S, m), 3);
  L.undoProcess(S, l, r); assert.equal(m.total, 4); assert.equal(L.leftRaw(S, m), 0); assert.equal(L.openPrepays(S, m)[0].c, 4);
});
test('옛 선결제(횟수 없음)는 전처럼 상품 횟수로 시작', () => {
  const S = S2({ payments: [{ id: 'q', mid: 'a', date: '2026-12-09', plan: 'p4', amt: 1, next: true, start: null }] }), m = S.members[0]; m.base = 4;
  const l = { id: 'l1', mid: 'a', date: '2026-12-11', time: '19:00', status: 'plan' }; S.lessons.push(l);
  L.processLesson(S, l, 'ok', undefined, { today: '2026-12-11', now: 9e6 }); assert.equal(m.total, 4); assert.equal(L.leftRaw(S, m), 3);
});
test('시작일이 앞날인 회원의 재등록: 시작일은 그대로, 결제일은 오늘, 되돌리면 원래대로', () => {
  const S = S2(), m = S.members[0]; Object.assign(m, { since: '2027-01-07', begin: '2027-01-07', base: 4 }); const was = JSON.stringify([S.members, S.payments]);
  const tok = L.startRenew(S, m, { p: S.products[0], how: '카드', amt: 1000, today: '2026-12-29', now: 5 });
  assert.equal(m.since, '2027-01-07'); assert.equal(L.leftRaw(S, m), 4); assert.equal(S.payments[0].date, '2026-12-29'); assert.equal(L.startPay(S, m), S.payments[0]);
  L.undoRenew(S, tok, { now: 6 }); assert.equal(JSON.stringify([S.members, S.payments]), was);
});

// ---------- 2단계 나: 그룹반 결제 ----------
const G2 = () => { const S = S2({ members: [], groups: [{ id: 'g1', name: '반', people: [{ name: '가', base: 1, since: '2026-12-01', total: 4, abs: ['2026-12-08'], mk: [] }, { id: 'n1', name: '나', base: 0, since: '2026-12-10', total: 0, abs: [], mk: [] }] }], lessons: [['2026-12-01', 'ok'], ['2026-12-08', 'ok'], ['2026-12-15', 'ok'], ['2026-12-22', 'off']].map(([date, status], i) => ({ id: 'l' + i, gid: 'g1', date, time: '20:00', dur: 50, status })) }); return S; };
test('그룹 재등록: 남은 1 + 4 = 5, 결석(기다리는 보강)은 그대로, 결제 1건, 되돌리면 원래대로', () => {
  const S = G2(), g = S.groups[0], p = g.people[0], was = JSON.stringify([S.groups, S.payments]);
  assert.equal(L.gLeft(S, g, p), 1);
  const pay = L.gPay(S, g, p, { plan: 'gp', how: '입금', amt: 100000, c: 4, today: '2026-12-29', now: 1e6 });
  assert.equal(L.gLeft(S, g, p), 5); assert.deepEqual(p.abs, ['2026-12-08']); assert.equal(S.payments.length, 1);
  assert.deepEqual([pay.gid, pay.pid, pay.name, pay.amt, pay.c, pay.mid], ['g1', 'i0', '가', 100000, 4, undefined]);
  assert.equal(L.gPay(S, g, p, { how: '입금', amt: 1, c: 4, today: '2026-12-29', now: 1e6 + 500 }), null);   // 두 번 누름
  assert.ok(L.gPayDel(S, g, p, pay)); assert.equal(L.gPayDel(S, g, p, pay), false);
  assert.equal(JSON.stringify([S.groups, S.payments]), was); assert.deepEqual(S.hist.map(e => [e.ev, e.l0, e.l1]), [['gpay', 1, 5], ['gpayDel', 5, 1]]);
  assert.ok(S.hist.every(e => L.histLine(e).change && !JSON.stringify(e).includes('가')));
});
test('그룹 반원: 새 반원은 결제한 횟수로 시작, 넘겨 쓰면 음수이고 재등록에서 빠짐, 남은 횟수 고치기', () => {
  const S = G2(), g = S.groups[0], p = g.people[1];
  assert.equal(L.gLeft(S, g, p), -1); L.gPay(S, g, p, { how: '카드', amt: 1, c: 4, today: '2026-12-29', now: 2e6 }); assert.equal(L.gLeft(S, g, p), 3);
  assert.equal(L.gLeft(S, g, g.people[0]), 1);   // 다른 반원은 그대로
  assert.ok(L.gSetLeft(S, g, p, '2')); assert.equal(L.gLeft(S, g, p), 2); assert.equal(L.gSetLeft(S, g, p, '2'), false); assert.equal(L.gSetLeft(S, g, p, ''), false);
});
test('반에서 뺀 동안 진행한 수업은 세지 않음: 뺀 날·다시 온 날, 여러 번, 바로 다시 넣기', () => {
  const S = G2(), g = S.groups[0], p = g.people[0], ok = (d, i) => S.lessons.push({ id: 'k' + i, gid: 'g1', date: d, time: '20:00', dur: 50, status: 'ok' });
  L.gSetLeft(S, g, p, 4, { now: 1 }); const was = JSON.stringify(p);
  L.gOut(S, g, p, '2026-12-28'); L.gIn(S, g, p, '2026-12-28'); assert.equal(JSON.stringify(p), was);       // 바로 다시 넣으면 그대로
  L.gOut(S, g, p, '2026-12-28'); ok('2026-12-29', 1); ok('2027-01-05', 2); ok('2027-01-12', 3); assert.equal(L.gLeft(S, g, p), 4);
  L.gPay(S, g, p, { how: '카드', amt: 1, c: 4, today: '2027-01-13', now: 9e6 }); L.gIn(S, g, p, '2027-01-13'); assert.equal(L.gLeft(S, g, p), 8); assert.equal(p.out, undefined);
  ok('2027-01-19', 4); assert.equal(L.gLeft(S, g, p), 7);                                                 // 다시 온 뒤 수업은 셈
  L.gOut(S, g, p, '2027-01-19'); assert.equal(L.gLeft(S, g, p), 7);                                      // 오늘 온 수업 뒤에 빼도 오늘은 셈
  ok('2027-01-26', 5); L.gIn(S, g, p, '2027-01-26'); assert.equal(L.gLeft(S, g, p), 7);                  // 오늘 수업이 끝난 뒤 다시 넣으면 다음 수업부터
  ok('2027-02-02', 6); assert.equal(L.gLeft(S, g, p), 6);
});
test('반에 있는데 끝나지 않은 빠진 기간이 남아도(두 기기 합치기) 수업을 세고, 다시 빼면 새 날짜부터', () => {
  const S = G2(), g = S.groups[0], p = g.people[0]; p.outs = [['2026-12-20']]; S.lessons.push({ id: 'k1', gid: 'g1', date: '2026-12-29', time: '20:00', dur: 50, status: 'ok' });
  assert.equal(L.gLeft(S, g, p), 0); L.gOut(S, g, p, '2027-01-02'); assert.deepEqual(p.outs, [['2027-01-02']]); assert.equal(L.gLeft(S, g, p), 0);
});
const RN = (o = {}, ls = [['2027-01-05', 'ok']]) => ({ rnAt: '2026-12-30', products: [], payments: [], slots: [], groups: [], hist: [], members: [{ id: 'm', name: '가', total: 1, base: 0, since: '2026-12-01', rest: '', ...o }], lessons: ls.map(([date, status], i) => ({ id: 'r' + i, mid: 'm', date, time: '10:00', dur: 30, status })) });
test('자리 보류: 마지막 회차 1/5 → 1/12까지, 그 뒤에는 끝났다고만 알리고 회원은 그대로', () => {
  const S = RN(), m = S.members[0], st = d => L.rnState(S, m, d);
  assert.deepEqual([st('2027-01-05').until, st('2027-01-05').days, st('2027-01-05').over], ['2027-01-12', 7, false]); assert.deepEqual([st('2027-01-12').days, st('2027-01-12').over], [0, false]); assert.equal(st('2027-01-13').over, true); assert.equal(m.rest, '');
  L.setRn(S, m, 'think', { today: '2027-01-14', more: true }); assert.deepEqual([st('2027-01-14').until, st('2027-01-14').over, st('2027-01-22').over], ['2027-01-21', false, true]);
  L.applyStatus(S, S.lessons[0], 'plan', undefined, {}); assert.equal(st('2027-01-14').k, 'soon');              // 마지막 회차를 되돌리면 보류도 사라짐
});
test('자리 보류: 기능 전에 다 쓴 회원은 처음 연 날부터, 선결제·쉬는 회원·종료는 묻지 않음, 남은 2회면 없음', () => {
  const S = RN({}, [['2026-12-02', 'ok']]), m = S.members[0]; assert.equal(L.rnState(S, m, '2026-12-31').until, '2027-01-06');
  for (const r of ['보류 · 부상', '종료']) assert.equal(L.rnState(S, { ...m, rest: r }, '2026-12-31'), null);
  S.payments.push({ id: 'p', mid: 'm', date: '2026-12-30', next: true, start: null }); assert.equal(L.rnState(S, m, '2026-12-31'), null); S.payments = []; assert.equal(L.rnState(S, { ...m, total: 3 }, '2026-12-31'), null);
  const o = RN({ base: 1 }, []); assert.equal(L.rnState(o, o.members[0], '2026-12-31').until, '2027-01-06');       // 레슨 기록 없이 조정으로 0회
});
test('재등록 의사: 답은 이번 등록분에만, 재등록하면 비고 되돌리면 돌아옴, 시작일을 바꿔도 따라감, 횟수는 그대로', () => {
  const S = RN(), m = S.members[0]; L.setRn(S, m, 'go', { today: '2027-01-05' }); assert.equal(L.rnState(S, m, '2027-03-01').k, 'go'); assert.equal(L.leftRaw(S, m), 0); assert.match(L.histLine(S.hist.at(-1)).change, /이어가기/);
  const tok = L.startRenew(S, m, { p: { k: 'p', c: 4 }, how: '카드', amt: 1, today: '2027-01-06', now: 5e9 }); assert.equal(m.rn, undefined); assert.equal(L.rnState(S, m, '2027-01-06'), null); L.undoRenew(S, tok, { now: 5e9 + 9 }); assert.equal(L.rnOf(m).a, 'go');
  L.setSince(S, m, '2026-12-05'); assert.equal(L.rnOf(m).a, 'go'); m.since = '2027-02-01'; assert.equal(L.rnOf(m), null);
});
test('종료로 빠진 보강·옮긴 레슨·추가 레슨만 찾음 (정규 레슨과 이미 이어간 옛 종료는 아님)', () => {
  const S = RN({ total: 8 }, []), m = S.members[0]; S.slots = [{ id: 's', mid: 'm', day: 2, time: '10:00', dur: 40 }]; S.gen = ['2027-01'];
  const P = (id, date, time, o = {}) => ({ id, mid: 'm', date, time, dur: 40, status: 'plan', ...o }); S.lessons = [{ ...P('w', '2026-12-22', '10:00', { slotId: 's', mkId: 'mk' }), status: 'miss' }, P('mk', '2027-01-02', '10:00', { kind: 'makeup', ref: 'w' }), P('r', '2027-01-05', '10:00', { slotId: 's' }), P('v', '2027-01-12', '10:00', { slotId: 's' }), P('x', '2027-01-09', '15:00', { kind: 'extra' })];
  L.moveLesson(S, S.lessons[3], '2027-01-13', '11:00', { now: 1 }); L.removeLessons(S, l => l.status === 'plan', 'end', { now: 2 });
  const o = L.cutLessons(S, m, '2026-12-30'); assert.deepEqual(o.map(x => x.id).sort(), ['mk', 'v', 'x']); assert.equal(o.find(x => x.id === 'mk').ref, 'w'); assert.deepEqual(o.find(x => x.id === 'v').moved, { date: '2027-01-12', time: '10:00' }); assert.deepEqual(L.cutLessons(S, m, '2027-01-10').map(x => x.id), ['v']);
  L.logBack(S, m, false, 3); assert.equal(L.cutLessons(S, m, '2026-12-30').length, 0); L.logBack(S, m, true, 4); assert.equal(L.cutLessons(S, m, '2026-12-30').length, 3);
});

// ---------- 휴강과 보강 짝, 레슨 길이 (docs/spec/stage4a.md) ----------
test('휴강·보강 짝: 옮기면 따라가고, 지우면 보강 목록으로 돌아오고, 되살리면 다시 짝', () => {
  const o = les('m1', '2026-12-14', '19:00', 'miss'), k = les('m1', '2026-12-28', '20:00', 'plan', { kind: 'makeup', ref: o.id }); o.mkId = k.id;
  const S = state({ members: [member()], lessons: [o, k] }); assert.equal(L.mkOf(S, o), k); assert.equal(L.mkFrom(S, k), o); assert.equal(L.needMk(S, o), false); assert.equal(L.mkOf(S, k), null);
  L.moveLesson(S, k, '2026-12-29', '20:10', { now: NOW }); assert.equal(L.mkOf(S, o).time, '20:10');
  const i = L.deleteLesson(S, k, { now: NOW }); assert.equal(L.mkOf(S, o), null); assert.equal(L.needMk(S, o), true); assert.deepEqual(L.needMks(S), [o]); L.undeleteLesson(S, k, i, { now: NOW }); assert.equal(L.needMk(S, o), false);
  o.status = 'ok'; assert.equal(L.mkFrom(S, k), null); o.status = 'miss';
  delete o.mkId; assert.equal(L.mkOf(S, o), k); assert.deepEqual(L.needMks(S), []); o.mkSkip = true; L.deleteLesson(S, k, { now: NOW }); assert.equal(L.needMk(S, o), false);
});
test('길이만 바꾸기: 옮긴 레슨이 되지 않고 횟수 그대로, 기록에 남음. 시간과 함께 바꿀 수도 있음', () => {
  const l = les('m1', '2026-12-21', '19:00', 'ok', { slotId: 's1' }), S = state({ members: [member()], lessons: [l], slots: [{ id: 's1', mid: 'm1', day: 1, time: '19:00', dur: 30 }], gen: ['2026-12'] }), left = L.leftRaw(S, S.members[0]);
  assert.equal(L.moveLesson(S, l, '2026-12-21', '19:00', { dur: 30, now: NOW }).err, 'same'); const r = L.moveLesson(S, l, '2026-12-21', '19:00', { dur: 40, now: NOW });
  assert.equal(r.fu, 30); assert.equal(l.dur, 40); assert.equal(l.moved, undefined); assert.equal(S.slots[0].skip, undefined); assert.equal(L.leftRaw(S, S.members[0]), left); assert.equal(L.histLine(S.hist.at(-1)).change, '길이 30분 → 40분');
  L.moveLesson(S, l, '2026-12-21', '19:10', { dur: 50, now: NOW }); assert.equal(l.time + l.dur, '19:1050'); assert.ok(l.moved); assert.ok(L.histLine(S.hist.at(-1)).change.includes('40분 → 50분'));
});

// ---------- v34 그룹 보강 (docs/spec/stage4b.md) ----------
const gmState = () => {
  const g = { id: 'g1', name: '반', people: ['가', '나', '다'].map((n, i) => ({ name: n, total: 4, base: 0, since: '2026-12-01', abs: i < 2 ? ['2026-12-05'] : [], mk: [] })) };
  return { members: [], payments: [], slots: [], groups: [g], hist: [], lessons: [{ id: 'r1', gid: 'g1', date: '2026-12-05', time: '20:00', dur: 50, status: 'ok' }, { id: 'k', gid: 'g1', date: '2026-12-12', time: '19:00', dur: 50, status: 'plan', who: ['i0', 'i1'] }] };
};
test('v34: 그룹 보강은 진행한 뒤 온 사람만 차감, 안 온 사람은 대기에 남음', () => {
  const S = gmState(), g = S.groups[0], [a, b, c] = g.people, k = S.lessons[1], left = () => g.people.map(p => L.gLeft(S, g, p));
  assert.deepEqual(left(), [4, 4, 3]); assert.equal(L.gPend(S, g, a), 1); assert.equal(L.gWait(S, g, a), 0);
  assert.equal(L.gmGo(S, k, []), null); const prev = L.gmGo(S, k, ['i0', 'i2'], { now: NOW }); assert.deepEqual(left(), [3, 4, 3]); assert.deepEqual(k.here, ['i0']);
  assert.equal(L.gPend(S, g, a), 0); assert.equal(L.gWait(S, g, b), 1);
  assert.deepEqual(S.hist.filter(e => e.ev === 'gmk').map(e => [e.pid, e.to, e.l0, e.l1]), [['i0', 1, 4, 3]]); assert.equal(L.histLine(S.hist.at(-1)).left, '남은 4 → 3');
  assert.equal(L.gmGo(S, k, ['i0']), null);
  L.gmGo(S, k, ['i1'], { now: NOW }); assert.deepEqual(left(), [4, 3, 3]); assert.deepEqual(S.hist.slice(-2).map(e => [e.pid, e.to]), [['i0', 0], ['i1', 1]]);
  L.applyStatus(S, k, 'plan', undefined, { now: NOW }); assert.deepEqual(left(), [4, 4, 3]); assert.equal(k.here, undefined);
  L.gmGo(S, k, ['i0', 'i1'], { now: NOW }); const n = S.hist.length, i = L.deleteLesson(S, k, { now: NOW }); assert.deepEqual(left(), [4, 4, 3]); assert.equal(S.hist.slice(n).filter(e => e.ev === 'gmk' && !e.to).length, 2);
  L.undeleteLesson(S, k, i, { now: NOW }); assert.deepEqual(left(), [3, 3, 3]); L.restoreLesson(S, k, prev, { now: NOW }); assert.deepEqual(left(), [4, 4, 3]); assert.equal(k.status, 'plan');
});
test('v34: 옛 "보강함" 기록은 그대로 세고, 보강 휴강은 정규 결석을 없애지 않음', () => {
  const S = gmState(), g = S.groups[0], [a, b] = g.people; a.mk = ['2026-12-10']; assert.equal(L.gLeft(S, g, a), 3); assert.equal(L.gPend(S, g, a), 0);
  S.lessons[1].date = '2026-12-05'; L.applyStatus(S, S.lessons[1], 'off', '우천', { now: NOW }); assert.equal(L.gPend(S, g, b), 1); assert.equal(L.gWait(S, g, b), 1); assert.equal(L.gLeft(S, g, b), 4);
  L.gOut(S, g, b, '2026-12-05'); assert.deepEqual(b.outs, [['2026-12-06']]);
});
// ---------- v36 1차 업데이트: 결제 고치기 ----------
test('v36: 옛 결제의 날짜를 고쳐도 선결제·이번 등록분 판단과 남은 횟수가 그대로', () => {
  const mk = () => ({ members: [{ id: 'a', name: 'a', total: 8, base: 0, since: '2026-12-10', rest: '' }], lessons: [{ id: 'l1', mid: 'a', date: '2026-12-10', time: '10:00', status: 'ok' }], groups: [], hist: [], payments: [{ id: 'old', mid: 'a', date: '2026-12-01', how: '선결제', amt: 1, next: true }, { id: 'st', mid: 'a', date: '2026-12-10', how: '카드', amt: 2 }, { id: 'nx', mid: 'a', date: '2026-12-15', how: '카드', amt: 3, next: true }] });
  const S = mk(), m = S.members[0], P = id => S.payments.find(p => p.id === id);
  L.payEdit(S, P('old'), { date: '2026-12-20' }); L.payEdit(S, P('st'), { date: '2026-12-08' }); L.payEdit(S, P('nx'), { date: '2026-12-02' });
  assert.deepEqual(L.openPrepays(S, m).map(p => p.id), ['nx']); assert.equal(L.startPay(S, m).id, 'st'); assert.equal(L.payMark(S, m, S.lessons[0]), '12/08 카'.replace('/0', '/')); assert.equal(L.leftRaw(S, m), 7);
  const r = L.payAdd(S, m, { date: '2026-12-10', how: '입금', amt: 5, now: 1 }); assert.equal(L.startPay(S, m).id, 'st'); assert.equal(L.openPrepays(S, m).length, 1); assert.equal(L.payDel(S, r), true); assert.equal(L.payBack(S, r), true); assert.equal(L.payBack(S, r), false); assert.equal(L.leftRaw(S, m), 7);
});
test('v36: 결제 예정으로 새 등록분을 시작하고 나중에 받음, 예정일은 결제에 남음, 되돌리면 그대로', () => {
  const S = { members: [{ id: 'a', name: 'a', total: 4, base: 4, since: '2026-12-01', rest: '', due: true, dueOn: '2026-12-20' }], lessons: [], groups: [], hist: [], payments: [] }, m = S.members[0], was = JSON.stringify(m);
  let t = L.startRenew(S, m, { p: { k: 'p', c: 4 }, how: '미지정', amt: 10, today: '2026-12-22', un: true, dueOn: '2027-01-05', now: 1e6 }); const p = S.payments[0];
  assert.deepEqual([p.un, p.dueOn, m.due, m.dueOn, L.isDue(S, m), L.dueDay(S, m), L.leftRaw(S, m)], [true, '2027-01-05', false, undefined, true, '2027-01-05', 4]);
  assert.ok(L.payEdit(S, p, { un: undefined, date: '2027-01-06', how: '카드' })); assert.equal(L.isDue(S, m), false); assert.deepEqual([p.date, p.dueOn, p.start], ['2027-01-06', '2027-01-05', '2026-12-22']); assert.match(L.histLine(S.hist.at(-1)).change, /결제일 .*1\/5 → 1\/6|1\/6/);
  L.undoRenew(S, t); assert.equal(JSON.stringify(m), was); assert.equal(S.payments.length, 0);
  t = L.startRenew(S, m, { p: { k: 'p', c: 4 }, how: '카드', amt: 10, today: '2026-12-22', paid: '2026-12-21', now: 2e6 }); assert.deepEqual([t.pay.date, t.pay.dueOn, m.since, m.dueOn], ['2026-12-21', '2026-12-20', '2026-12-22', undefined]);
});
