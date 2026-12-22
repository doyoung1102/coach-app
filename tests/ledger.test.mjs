// 2차 검수 대응 테스트: 남은 횟수를 바꾸는 모든 동작은 기록을 남긴다 / 초과분 정산 / 선결제 / 레슨 옮기기
// 실행: node --test coach-app/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';

const TODAY = '2026-12-21';
const NOW = new Date(2026, 11, 21, 19, 5).getTime();
let seq = 0;
const les = (mid, date, time, status = 'plan', extra = {}) => ({ id: 'x' + String(++seq).padStart(4, '0'), mid, date, time, dur: 30, status, ...extra });
const member = (o = {}) => ({ id: 'm1', name: '박지훈', total: 4, base: 0, since: '2026-12-01', rest: '', plan: 'p4', ...o });
const state = (o = {}) => ({ members: [], lessons: [], payments: [], slots: [], hist: [], ...o });
const P4 = { k: 'p4', c: 4, n: '4회' }, P10 = { k: 'p10', c: 10, n: '10회' };

// ---------- 불변식: 남은 횟수가 바뀌면 그 회원의 새 기록이 있고, 처음 l0 / 마지막 l1이 바뀌기 전·후 값과 맞다 ----------
const lefts = S => Object.fromEntries(S.members.map(m => [m.id, L.leftRaw(S, m)]));
function check(S, fn, label) {
  const b = lefts(S), n0 = (S.hist || []).length, ids = Object.keys(b);
  const out = fn();
  const a = lefts(S), fresh = (S.hist || []).slice(n0);
  for (const id of ids) {
    const gone = !(id in a);
    if (!gone && a[id] === b[id]) continue;
    const es = fresh.filter(e => e.mid === id);
    assert.ok(es.length, `${label}: 남은 횟수 ${b[id]} → ${gone ? '(회원 삭제)' : a[id]} 인데 기록이 없음`);
    const first = es.find(e => e.l0 !== undefined && e.l0 !== null);
    assert.equal(first?.l0, b[id], `${label}: 기록의 이전 남은 횟수`);
    if (!gone) { const last = [...es].reverse().find(e => e.l1 !== undefined && e.l1 !== null); assert.equal(last?.l1, a[id], `${label}: 기록의 이후 남은 횟수`); }
  }
  return out;
}
function overUsed(S, m, n, startDay = 2) {     // m에게 진행 레슨 n개
  for (let i = 0; i < n; i++) S.lessons.push(les(m.id, `2026-12-${String(startDay + i).padStart(2, '0')}`, '18:00', 'ok'));
}

// ---------- B. 초과분 정산 ----------
test('남은 -1에서 10회 재등록 → 남은 9회로 시작, "초과 1회 정산" 기록', () => {
  const m = member(); const S = state({ members: [m] });
  overUsed(S, m, 5);
  assert.equal(L.leftRaw(S, m), -1);
  const tok = check(S, () => L.startRenew(S, m, { p: P10, how: '카드', amt: 300000, today: TODAY, now: NOW }), '재등록');
  assert.equal(L.leftRaw(S, m), 9);
  assert.equal(m.carry, 1);
  assert.equal(tok.carry, 1);
  const ev = S.hist.map(e => e.ev);
  assert.deepEqual(ev, ['renew', 'settle']);
  assert.equal(L.histLine(S.hist[1]).change, '초과 1회 정산');
  assert.equal(L.histLine(S.hist[0]).left, '남은 -1 → 9');
  assert.equal(S.payments.length, 1);
});

test('-k이면 등록횟수 - k로 시작, "초과 k회 정산"', () => {
  const m = member(); const S = state({ members: [m] });
  overUsed(S, m, 7);
  L.startRenew(S, m, { p: P10, how: '입금', amt: 1, today: TODAY, now: NOW });
  assert.equal(L.leftRaw(S, m), 7);
  assert.equal(L.histLine(S.hist.at(-1)).change, '초과 3회 정산');
});

test('정산 뒤 첫 레슨은 다음 회차이고 결제 표시가 붙는다, 남은 횟수는 계속 이어서 줄어든다', () => {
  const m = member(); const S = state({ members: [m] });
  overUsed(S, m, 5);
  L.startRenew(S, m, { p: P10, how: '카드', amt: 1, today: TODAY, now: NOW });
  const next = les('m1', '2026-12-23', '18:00'); S.lessons.push(next);
  L.applyStatus(S, next, 'ok', undefined, { now: NOW });
  assert.equal(L.numOf(S, m, next), 2);
  assert.equal(L.payMark(S, m, next), '12/21 카');
  assert.equal(L.leftRaw(S, m), 8);
  assert.equal(L.numOf(S, m, S.lessons[4]), 5);     // 넘긴 레슨은 이전 등록분 5회차 그대로
});

test('재등록 되돌리기: 정산·결제·시작일 모두 되돌아가고 기록은 둘 다 남는다', () => {
  const m = member(); const S = state({ members: [m] });
  overUsed(S, m, 5);
  const before = JSON.parse(JSON.stringify(m));
  const tok = L.startRenew(S, m, { p: P10, how: '카드', amt: 1, today: TODAY, now: NOW });
  check(S, () => L.undoRenew(S, tok, { now: NOW + 1 }), '재등록 되돌리기');
  assert.deepEqual(m, before);
  assert.equal(m.carry, undefined);
  assert.equal(L.leftRaw(S, m), -1);
  assert.equal(S.payments.length, 0);
  assert.deepEqual(S.hist.map(e => e.ev), ['renew', 'settle', 'settleUndo', 'renewUndo']);
});

test('재등록한 날 이미 진행한 레슨: pre로 넘어가고 되돌리면 pre도 원래대로', () => {
  const m = member(); const S = state({ members: [m] });
  const t = les('m1', TODAY, '10:00', 'ok'); S.lessons.push(t);
  const tok = L.startRenew(S, m, { p: P4, how: '카드', amt: 1, today: TODAY, now: NOW });
  assert.equal(t.pre, true);
  assert.equal(L.leftRaw(S, m), 4);
  L.undoRenew(S, tok, { now: NOW + 1 });
  assert.equal(t.pre, undefined);
  assert.equal(L.leftRaw(S, m), 3);
});

test('남은 횟수가 양수일 때 재등록은 정산 없음 (기존 동작: 새 등록 횟수로 시작)', () => {
  const m = member(); const S = state({ members: [m] });
  overUsed(S, m, 3);
  check(S, () => L.startRenew(S, m, { p: P4, how: '카드', amt: 1, today: TODAY, now: NOW }), '재등록');
  assert.equal(m.carry, undefined);
  assert.equal(L.leftRaw(S, m), 4);
  assert.deepEqual(S.hist.map(e => e.ev), ['renew']);
});

test('N1 재현: 앞날 레슨을 미리 진행해 두고 재등록해도 두 번 차감되지 않는다 (9/10)', () => {
  const m = member({ since: '2026-12-01' }); const S = state({ members: [m] });
  for (const d of ['02', '09', '16', '18']) S.lessons.push(les('m1', `2026-12-${d}`, '18:00', 'ok'));
  const ahead = les('m1', '2026-12-23', '18:00'); S.lessons.push(ahead);
  L.applyStatus(S, ahead, 'ok', undefined, { now: NOW });
  assert.equal(L.leftRaw(S, m), -1);
  const tok = check(S, () => L.startRenew(S, m, { p: P10, how: '카드', amt: 1, today: TODAY, now: NOW }), '재등록');
  assert.equal(tok.carry, 0);                        // 넘긴 것은 앞날 레슨뿐 → 새 등록분에서 센다
  assert.equal(L.leftRaw(S, m), 9);
  assert.equal(m.carry, undefined);
  assert.equal(L.numOf(S, m, ahead), 1);
  assert.deepEqual(S.hist.map(e => e.ev), ['st', 'renew']);   // 정산 기록 없음
});

test('N1: 이전 초과분과 앞날 진행이 섞여 있으면 초과분만 정산', () => {
  const m = member({ since: '2026-12-01' }); const S = state({ members: [m] });
  for (const d of ['02', '09', '16', '18', '20']) S.lessons.push(les('m1', `2026-12-${d}`, '18:00', 'ok'));   // 5회 → 이전 초과 1
  S.lessons.push(les('m1', '2026-12-23', '18:00', 'ok'), les('m1', '2026-12-26', '18:00', 'ok'));           // 앞날 2회
  assert.equal(L.leftRaw(S, m), -3);
  const tok = L.startRenew(S, m, { p: P10, how: '카드', amt: 1, today: TODAY, now: NOW });
  assert.equal(tok.carry, 1);
  assert.equal(L.leftRaw(S, m), 10 - 1 - 2);
});

test('N1: 재등록한 날 당일 진행 레슨은 이전 등록분 몫으로 정산된다', () => {
  const m = member({ since: '2026-12-01' }); const S = state({ members: [m] });
  for (const d of ['02', '09', '16', '18', '21']) S.lessons.push(les('m1', `2026-12-${d}`, '18:00', 'ok'));
  const tok = L.startRenew(S, m, { p: P10, how: '카드', amt: 1, today: TODAY, now: NOW });
  assert.equal(tok.carry, 1);
  assert.equal(L.leftRaw(S, m), 9);
});

test('N2 재현: 재등록한 날과 같은 날 받은 선결제도 쓰고, 결제가 두 번 기록되지 않는다', () => {
  const m = member({ since: TODAY }); const S = state({ members: [m] });
  const pre = L.recordPrepay(S, m, { plan: 'p4', how: '입금', amt: 1, today: TODAY, now: NOW });
  assert.equal(L.paidNext(S, m), true);
  assert.deepEqual(L.openPrepays(S, m), [pre]);
  L.startRenew(S, m, { p: P4, how: '카드', amt: 0, today: '2026-12-28', now: NOW + 5000, prepay: L.openPrepays(S, m)[0] });
  assert.equal(S.payments.length, 1);
  assert.equal(pre.start, '2026-12-28');
  assert.equal(L.paidNext(S, m), false);
});

test('N2: 선결제 되돌리기 뒤 다시 "안 쓴 선결제", JSON 저장 뒤에도 그대로', () => {
  const m = member({ since: TODAY }); const S = state({ members: [m] });
  L.recordPrepay(S, m, { plan: 'p4', how: '입금', amt: 1, today: TODAY, now: NOW });
  const tok = L.startRenew(S, m, { p: P4, how: '카드', amt: 0, today: '2026-12-28', now: NOW + 5000, prepay: L.openPrepays(S, m)[0] });
  L.undoRenew(S, tok, { now: NOW + 1 });
  const back = JSON.parse(JSON.stringify(S));
  assert.equal(L.openPrepays(back, back.members[0]).length, 1);
});

test('N2: 옛 선결제(start 칸 없음)는 지금 시작일보다 앞이면 이미 쓴 것, 같은 날·뒤면 안 쓴 것', () => {
  const m = member({ since: '2026-12-10' }); const S = state({ members: [m] });
  S.payments.push(
    { id: 'o1', mid: 'm1', date: '2026-12-05', how: '선결제', next: true },   // 옛 앱이 결제를 한 번 더 남기고 시작한 등록분 몫
    { id: 'o2', mid: 'm1', date: '2026-12-10', how: '선결제', next: true },   // 시작일과 같은 날 → 안 쓴 것
    { id: 'o3', mid: 'm1', date: '2026-12-15', how: '선결제', next: true });
  assert.deepEqual(L.openPrepays(S, m).map(p => p.id), ['o2', 'o3']);
});

// ---------- X1. 결제 버튼 빠른 두 번 누름 ----------
test('X1: 재등록을 2초 안에 두 번 하면 두 번째는 무시 (결제 1건, 기록 1건)', () => {
  const m = member(); const S = state({ members: [m] });
  assert.ok(L.startRenew(S, m, { p: P4, how: '카드', amt: 1, today: TODAY, now: NOW }));
  assert.equal(L.startRenew(S, m, { p: P4, how: '카드', amt: 1, today: TODAY, now: NOW + 300 }), null);
  assert.equal(L.payBlocked(m, NOW + 1999), true);
  assert.equal(S.payments.length, 1);
  assert.deepEqual(S.hist.map(e => e.ev), ['renew']);
  assert.ok(L.startRenew(S, m, { p: P4, how: '카드', amt: 1, today: TODAY, now: NOW + 2000 }));   // 2초 뒤에는 됨
  assert.equal(S.payments.length, 2);
});

test('X1: 선결제를 2초 안에 두 번 하면 두 번째는 무시, 선결제 직후 재등록도 2초 안이면 무시', () => {
  const m = member(); const S = state({ members: [m] });
  assert.ok(L.recordPrepay(S, m, { plan: 'p4', how: '카드', amt: 1, today: TODAY, now: NOW }));
  assert.equal(L.recordPrepay(S, m, { plan: 'p4', how: '카드', amt: 1, today: TODAY, now: NOW + 100 }), null);
  assert.equal(L.startRenew(S, m, { p: P4, how: '카드', amt: 1, today: TODAY, now: NOW + 100 }), null);
  assert.equal(S.payments.length, 1);
});

test('X1: 다른 회원은 서로 막지 않는다', () => {
  const a = member(), b = member({ id: 'm2' }); const S = state({ members: [a, b] });
  assert.ok(L.recordPrepay(S, a, { plan: 'p4', how: '카드', amt: 1, today: TODAY, now: NOW }));
  assert.ok(L.recordPrepay(S, b, { plan: 'p4', how: '카드', amt: 1, today: TODAY, now: NOW }));
});

test('X1: 선결제 되돌리기는 결제를 지우고 기록에 남는다, 이미 쓴 선결제는 되돌리지 않는다', () => {
  const m = member(); const S = state({ members: [m] });
  const pay = L.recordPrepay(S, m, { plan: 'p4', how: '카드', amt: 1, today: TODAY, now: NOW });
  assert.equal(L.undoPrepay(S, pay, { now: NOW + 1 }), true);
  assert.equal(S.payments.length, 0);
  assert.deepEqual(S.hist.map(e => e.ev), ['prepay', 'prepayUndo']);
  assert.equal(L.histLine(S.hist[1]).kind, '되돌림');
  assert.equal(L.undoPrepay(S, pay, { now: NOW + 2 }), false);      // 두 번 되돌려도 한 번만
  const pay2 = L.recordPrepay(S, m, { plan: 'p4', how: '카드', amt: 1, today: TODAY, now: NOW + 5000 });
  L.startRenew(S, m, { p: P4, how: '카드', amt: 0, today: '2026-12-28', now: NOW + 10000, prepay: pay2 });
  assert.equal(L.undoPrepay(S, pay2, { now: NOW + 10001 }), false);
  assert.equal(S.payments.length, 1);
});

test('X1: 같은 날 결제 확인 대상 — 재등록 결제와 선결제를 따로 센다 (N2 시나리오는 확인 없이 됨)', () => {
  const m = member(); const S = state({ members: [m] });
  L.startRenew(S, m, { p: P4, how: '카드', amt: 1, today: TODAY, now: NOW });
  assert.equal(L.samePayToday(S, m, TODAY, false), true);     // 오늘 재등록 결제 있음 → 재등록 다시 하면 확인
  assert.equal(L.samePayToday(S, m, TODAY, true), false);     // 오늘 선결제는 없음 → 선결제는 바로 됨
  L.recordPrepay(S, m, { plan: 'p4', how: '카드', amt: 1, today: TODAY, now: NOW + 5000 });
  assert.equal(L.samePayToday(S, m, TODAY, true), true);
});

// ---------- X3. 안 쓴 선결제가 있어도 새로 결제 받기 ----------
test('X3: 안 쓴 선결제가 있어도 새 결제로 시작할 수 있고, 선결제는 그대로 남는다', () => {
  const m = member({ since: TODAY }); const S = state({ members: [m] });
  const old = { id: 'o', mid: 'm1', date: TODAY, how: '선결제', next: true };   // 옛 앱 데이터: since와 같은 날
  S.payments.push(old);
  assert.equal(L.openPrepays(S, m).length, 1);
  L.startRenew(S, m, { p: P4, how: '입금', amt: 200000, today: '2026-12-28', now: NOW });   // prepay 없이 = 새로 결제 받기
  assert.equal(S.payments.length, 2);
  assert.equal(old.start, undefined);                // 옛 선결제는 자동으로 바꾸지 않는다
  assert.equal(L.startPay(S, m).how, '입금');
});

// ---------- D. 선결제 ----------
test('선결제 뒤 새 등록분 시작: 결제가 두 번 기록되지 않고, 정산도 된다', () => {
  const m = member(); const S = state({ members: [m] });
  overUsed(S, m, 4);
  const pre = L.recordPrepay(S, m, { plan: 'p10', how: '카드', amt: 300000, today: '2026-12-10', now: NOW });
  assert.equal(L.paidNext(S, m), true);
  overUsed(S, m, 1, 15);                             // 선결제 뒤 1회 더 → -1
  assert.equal(L.leftRaw(S, m), -1);
  assert.equal(L.needRenew(S, m), true);             // 선결제가 있어도 넘겨 쓰면 대상
  const tok = L.startRenew(S, m, { p: P10, how: '입금', amt: 0, today: TODAY, now: NOW + 5000, prepay: pre });
  assert.equal(S.payments.length, 1);                // 새 결제 없음
  assert.equal(pre.start, TODAY);
  assert.equal(L.leftRaw(S, m), 9);
  assert.equal(L.paidNext(S, m), false);
  assert.equal(L.startPay(S, m), pre);
  const next = les('m1', '2026-12-23', '18:00', 'ok'); S.lessons.push(next);
  assert.equal(L.payMark(S, m, next), '12/10 카');  // 선결제의 결제수단과 실제로 돈을 받은 날 (3차 결정 1)
  L.undoRenew(S, tok, { now: NOW + 1 });
  assert.equal(pre.start, null);                     // 선결제는 남고 다시 "쓰지 않은 선결제"
  assert.equal(S.payments.length, 1);
  assert.equal(L.paidNext(S, m), true);
});

test('선결제 회원: 남은 1 이하는 재등록 목록에서 빠지지만 음수면 다시 나온다', () => {
  const m = member(); const S = state({ members: [m] });
  overUsed(S, m, 3);
  L.recordPrepay(S, m, { plan: 'p4', how: '카드', amt: 1, today: '2026-12-10', now: NOW });
  assert.equal(L.needRenew(S, m), false);
  overUsed(S, m, 2, 20);
  assert.equal(L.leftRaw(S, m), -1);
  assert.equal(L.needRenew(S, m), true);
});

test('옛 선결제 기록(how "선결제")도 그대로 쓰이고, 결제 표시는 날짜만', () => {
  const m = member(); const S = state({ members: [m] });
  const pre = { id: 'old', mid: 'm1', date: '2026-12-10', how: '선결제', plan: 'p4', amt: 1, next: true };
  S.payments.push(pre);
  L.startRenew(S, m, { p: P4, how: '카드', amt: 0, today: TODAY, now: NOW, prepay: L.openPrepays(S, m)[0] });
  const l = les('m1', '2026-12-23', '18:00', 'ok'); S.lessons.push(l);
  assert.equal(L.payMark(S, m, l), '12/10');   // 받은 날
  assert.equal(S.payments.length, 1);
});

// ---------- 🔴1. 레슨 옮기기 ----------
test('옮기기: 기록이 남고 이전·이후 날짜가 들어간다', () => {
  const m = member(); const l = les('m1', '2026-12-14', '19:00', 'ok'); const S = state({ members: [m], lessons: [l] });
  check(S, () => L.moveLesson(S, l, '2026-12-15', '20:00', { now: NOW }), '옮기기');
  const e = S.hist.at(-1);
  assert.deepEqual([e.ev, e.fd, e.ft, e.date, e.time], ['move', '2026-12-14', '19:00', '2026-12-15', '20:00']);
  assert.equal(L.histLine(e).change, '옮김 12/14 19:00 → 12/15 20:00');
});

test('옮기기: 차감된 레슨이 등록분 경계를 넘으면 막는다 (남은 횟수가 말없이 바뀌지 않게)', () => {
  const m = member({ since: '2026-12-10' });
  const cur = les('m1', '2026-12-14', '19:00', 'ok'), old = les('m1', '2026-12-05', '19:00', 'ok');
  const S = state({ members: [m], lessons: [cur, old] });
  assert.equal(L.moveLesson(S, cur, '2026-12-08', '19:00', { now: NOW }).err, 'boundary');
  assert.equal(L.moveLesson(S, old, '2026-12-12', '19:00', { now: NOW }).err, 'boundary');
  assert.equal(cur.date, '2026-12-14');
  assert.equal(S.hist.length, 0);
  assert.equal(L.moveLesson(S, cur, '2026-12-16', '19:00', { now: NOW }).err, undefined);   // 같은 등록분 안은 됨
});

test('옮기기: 예정 레슨에 남은 pre는 지워서, 옮긴 뒤 진행하면 이번 등록분에서 차감된다', () => {
  const m = member({ since: TODAY });
  const l = les('m1', TODAY, '10:00', 'ok', { pre: true, num: 5 });
  const S = state({ members: [m], lessons: [l] });
  L.applyStatus(S, l, 'plan', undefined, { now: NOW });
  assert.equal(l.pre, true);
  check(S, () => L.moveLesson(S, l, '2026-12-28', '10:00', { now: NOW }), '옮기기');
  assert.equal(l.pre, undefined);
  assert.equal(S.hist.at(-1).preCleared, true);
  check(S, () => L.applyStatus(S, l, 'ok', undefined, { now: NOW }), '진행');
  assert.equal(L.usedOf(S, m), 1);
});

test('옮기기: 차감된 pre 레슨은 pre를 유지한다 (이전 등록분에서 이미 센 레슨)', () => {
  const m = member({ since: TODAY });
  const l = les('m1', TODAY, '10:00', 'ok', { pre: true, num: 5 });
  const S = state({ members: [m], lessons: [l] });
  check(S, () => L.moveLesson(S, l, '2026-12-22', '10:00', { now: NOW }), '옮기기');
  assert.equal(l.pre, true);
  assert.equal(L.usedOf(S, m), 0);
});

// ---------- 조정 / 등록 횟수 / 예정 레슨 빼기 / 회원 삭제 ----------
test('진행 횟수 조정과 등록 횟수 수정이 기록된다', () => {
  const m = member(); const S = state({ members: [m] }); overUsed(S, m, 2);
  check(S, () => L.setUsed(S, m, 3, { now: NOW }), '조정');
  assert.equal(L.usedOf(S, m), 3);
  check(S, () => L.setTotal(S, m, 8, { now: NOW }), '등록 횟수');
  assert.deepEqual(S.hist.map(L.histLine).map(x => x.change), ['진행 횟수 조정 2 → 3', '등록 횟수 4 → 8']);
  assert.equal(L.setUsed(S, m, 3, { now: NOW }), false);   // 그대로면 기록 안 함
  assert.equal(S.hist.length, 2);
});

test('고정 시간 삭제·회원 종료로 빠지는 예정 레슨도 기록된다', () => {
  const m = member(); const S = state({ members: [m] });
  S.lessons.push(les('m1', '2026-12-23', '18:00', 'plan', { slotId: 's1' }), les('m1', '2026-12-30', '18:00', 'plan', { slotId: 's1' }));
  L.removeLessons(S, l => l.slotId === 's1', 'slot', { now: NOW });
  assert.equal(S.lessons.length, 0);
  assert.deepEqual([S.hist[0].ev, S.hist[0].n, S.hist[0].via], ['drop', 2, 'slot']);
  assert.equal(L.histLine(S.hist[0]).via, '고정 시간 삭제');
});

test('회원 삭제도 기록된다 (예정 레슨 빠짐 + 회원 삭제)', () => {
  const m = member(); const S = state({ members: [m], slots: [{ id: 's1', mid: 'm1' }] });
  overUsed(S, m, 1); S.lessons.push(les('m1', '2026-12-23', '18:00'));
  check(S, () => L.deleteMember(S, m, { now: NOW }), '회원 삭제');
  assert.deepEqual(S.hist.map(e => e.ev), ['drop', 'mdel']);
  assert.equal(S.lessons.length, 1);                 // 진행했던 레슨은 남는다
  assert.equal(S.slots.length, 0);
});

test('회원 화면 기록: 레슨 상태 변경은 빼고 회원 단위 기록만 최신순', () => {
  const m = member(); const l = les('m1', TODAY, '18:00'); const S = state({ members: [m], lessons: [l] });
  L.applyStatus(S, l, 'ok', undefined, { now: NOW });
  L.setTotal(S, m, 8, { now: NOW + 1 });
  L.moveLesson(S, l, '2026-12-22', '18:00', { now: NOW + 2 });
  assert.deepEqual(L.memberHist(S, 'm1').map(e => e.ev), ['move', 'total']);
});

test('검사기 자체 확인: 기록 없이 남은 횟수를 바꾸면 잡아낸다', () => {
  const m = member(); const S = state({ members: [m] });
  assert.throws(() => check(S, () => { m.base = 2; }, '직접 수정'));
  assert.throws(() => check(S, () => { S.lessons.push(les('m1', TODAY, '18:00', 'ok')); }, '직접 추가'));
});

// ---------- 3차 결정 1: 남은 횟수가 있을 때 받은 결제 = 다음 등록분 결제, 다 쓴 다음 레슨에서 새 등록분 자동 시작 ----------
const PRODUCTS = [{ k: 'p4', n: '4회', type: 'regular', c: 4, f: 200000 }, { k: 'p10', n: '10회', type: 'regular', c: 10, f: 450000 }];
// 10회 등록, 8회 진행(12/02~12/09), 12/10에 다음 등록분(10회) 결제 → 9회차 12/12, 10회차 12/15, 다음 레슨 12/18
function early() {
  const m = member({ total: 10, plan: 'p10' }); const S = state({ members: [m], products: PRODUCTS });
  overUsed(S, m, 8);
  const pay = check(S, () => L.recordPrepay(S, m, { plan: 'p10', how: '카드', amt: 450000, today: '2026-12-10', now: NOW }), '9회차 전 결제');
  const l9 = les('m1', '2026-12-12', '18:00'), l10 = les('m1', '2026-12-15', '18:00'), l11 = les('m1', '2026-12-18', '18:00');
  S.lessons.push(l9, l10, l11);
  return { m, S, pay, l9, l10, l11 };
}
const proc = (S, l, st, now = NOW, today = TODAY) => check(S, () => L.processLesson(S, l, st, undefined, { now, today }), `${l.date} ${st}`);

test('결정 1: 9회차 전에 결제해도 남은 횟수는 그대로, 9·10회차는 지금 등록분에서 차감, 다음 레슨이 새 1회차 + 결제 표시', () => {
  const { m, S, pay, l9, l10, l11 } = early();
  assert.equal(L.leftRaw(S, m), 2);                       // 결제해도 남은 횟수는 사라지지도 더해지지도 않는다
  assert.equal(m.total, 10); assert.equal(m.since, '2026-12-01');
  assert.equal(L.needRenew(S, m), false);
  assert.equal(proc(S, l9, 'ok').renew, null);
  assert.equal(proc(S, l10, 'ok').renew, null);
  assert.equal(L.numOf(S, m, l9), 9); assert.equal(L.numOf(S, m, l10), 10);
  assert.equal(L.leftRaw(S, m), 0);
  const r = proc(S, l11, 'ok');
  assert.ok(r.renew, '새 등록분 자동 시작');
  assert.equal(m.since, '2026-12-18'); assert.equal(m.total, 10); assert.equal(m.carry, undefined);
  assert.equal(L.leftRaw(S, m), 9);
  assert.equal(L.numOf(S, m, l11), 1);
  assert.equal(L.payMark(S, m, l11), '12/10 카');          // 실제로 받은 날 + 수단
  assert.equal(L.numOf(S, m, l9), 9); assert.equal(L.numOf(S, m, l10), 10);   // 지난 등록분 회차는 그대로
  assert.equal(L.payMark(S, m, l10), '');
  assert.equal(pay.start, '2026-12-18');
  assert.equal(S.payments.length, 1);                      // 결제는 한 번만
  const e = S.hist.find(x => x.ev === 'renew');
  assert.equal(e.auto, true); assert.equal(e.lid, l11.id); assert.equal(e.since, '2026-12-18');
  assert.match(L.histLine(e).change, /자동 시작/);
  assert.ok(L.histOf(S, l11.id).some(x => x.ev === 'renew'));    // 경계 레슨 기록에서도 보인다
  const l12 = les('m1', '2026-12-20', '18:00'); S.lessons.push(l12);
  assert.equal(proc(S, l12, 'ok').renew, null);
  assert.equal(L.numOf(S, m, l12), 2); assert.equal(L.leftRaw(S, m), 8);
});

test('결정 1: 경계 레슨 토스트 되돌리기 → 레슨과 새 등록분 시작이 함께 취소, 선결제는 다시 안 쓴 상태', () => {
  const { m, S, pay, l9, l10, l11 } = early();
  proc(S, l9, 'ok'); proc(S, l10, 'ok');
  const r = proc(S, l11, 'noshow');
  check(S, () => L.undoProcess(S, l11, r, { now: NOW + 1 }), '되돌리기');
  assert.equal(l11.status, 'plan');
  assert.equal(m.since, '2026-12-01'); assert.equal(m.total, 10); assert.equal(L.leftRaw(S, m), 0);
  assert.equal(pay.start, null); assert.equal(L.paidNext(S, m), true);
  assert.deepEqual(S.hist.slice(-2).map(e => e.ev), ['st', 'renewUndo']);
  assert.equal(L.numOf(S, m, l10), 10);
  assert.ok(proc(S, l11, 'ok', NOW + 2).renew);             // 다시 처리하면 다시 자동 시작
  assert.equal(L.numOf(S, m, l11), 1);
});

test('결정 1: 경계 레슨을 나중에 예정으로 되돌리거나 옮겨도 숫자와 기록이 맞다', () => {
  const { m, S, l9, l10, l11 } = early();
  proc(S, l9, 'ok'); proc(S, l10, 'ok'); proc(S, l11, 'ok');
  // 레슨 시트에서 예정으로 (새 등록분은 그대로: 시작일 12/18, 0회 사용)
  check(S, () => L.processLesson(S, l11, 'plan', undefined, { now: NOW + 1, today: TODAY }), '예정으로');
  assert.equal(L.leftRaw(S, m), 10); assert.equal(m.since, '2026-12-18');
  assert.equal(L.numOf(S, m, l10), 10);
  // 다시 진행 → 자동 시작은 또 일어나지 않고 1회차
  assert.equal(proc(S, l11, 'ok', NOW + 2).renew, null);
  assert.equal(L.numOf(S, m, l11), 1); assert.equal(L.payMark(S, m, l11), '12/10 카');
  // 옮기기: 앞 등록분 쪽으로는 막히고, 뒤로는 1회차 그대로
  assert.deepEqual(check(S, () => L.moveLesson(S, l11, '2026-12-17', '18:00', { now: NOW + 3 }), '앞으로 옮김'), { err: 'boundary' });
  check(S, () => L.moveLesson(S, l11, '2026-12-19', '10:00', { now: NOW + 4 }), '뒤로 옮김');
  assert.equal(L.numOf(S, m, l11), 1); assert.equal(L.leftRaw(S, m), 9);
  assert.equal(L.numOf(S, m, l9), 9);
});

test('결정 1: 같은 날 두 레슨 — 먼저 처리한 것은 지난 등록분 10회차, 다음 것이 새 1회차', () => {
  const { m, S, l9, l10 } = early();
  proc(S, l9, 'ok');
  const a = les('m1', '2026-12-18', '18:00'), b = les('m1', '2026-12-18', '19:00'); S.lessons.push(a, b);
  l10.date = '2026-12-30';                                  // 이 시나리오에선 쓰지 않음
  assert.equal(proc(S, a, 'ok').renew, null);
  assert.equal(L.leftRaw(S, m), 0);
  assert.ok(proc(S, b, 'ok').renew);
  assert.equal(L.numOf(S, m, a), 10); assert.equal(a.pre, true);
  assert.equal(L.numOf(S, m, b), 1); assert.equal(L.leftRaw(S, m), 9);
});

test('결정 1: 자동 시작하지 않는 경우 — 앞날 레슨, 미리 처리한 뒷날 레슨, 이미 넘겨 씀(-1), 선결제 없음', () => {
  { const { m, S, l9, l10, l11 } = early(); proc(S, l9, 'ok'); proc(S, l10, 'ok');
    l11.date = '2026-12-24';                                // 오늘(12/21) 뒤 레슨
    assert.equal(proc(S, l11, 'ok').renew, null); assert.equal(L.leftRaw(S, m), -1); }
  { const { m, S, l9, l10, l11 } = early(); proc(S, l9, 'ok');
    const ahead = les('m1', '2026-12-20', '18:00'); S.lessons.push(ahead); proc(S, ahead, 'ok');   // 12/20을 먼저 처리
    assert.equal(L.leftRaw(S, m), 0);
    assert.equal(proc(S, l11, 'ok').renew, null);           // 12/18은 그보다 앞 → 자동 시작 안 함 (지금처럼 -1)
    assert.equal(L.leftRaw(S, m), -1); }
  { const { m, S, l9, l10, l11 } = early(); proc(S, l9, 'ok'); proc(S, l10, 'ok');
    const x = les('m1', '2026-12-16', '18:00'); S.lessons.push(x);
    L.applyStatus(S, x, 'ok', undefined, { now: NOW });     // 옛 방식으로 이미 -1
    assert.equal(proc(S, l11, 'ok').renew, null); assert.equal(L.leftRaw(S, m), -2); }
  { const m = member({ total: 4 }); const S = state({ members: [m], products: PRODUCTS }); overUsed(S, m, 4);
    const l = les('m1', '2026-12-18', '18:00'); S.lessons.push(l);
    assert.equal(proc(S, l, 'ok').renew, null); assert.equal(L.leftRaw(S, m), -1); }
});

test('결정 1: 자동 시작은 결제 버튼 중복 방지(2초)에 걸리지 않는다', () => {
  const { m, S, l9, l10, l11 } = early();
  proc(S, l9, 'ok'); proc(S, l10, 'ok');
  assert.ok(proc(S, l11, 'ok', NOW + 100).renew);          // 결제 기록 0.1초 뒤라도 시작
});

// ---------- 3차 결정 2: 잘못 표기했을 수 있으면 확인 ----------
test('결정 2: 지난 등록분·앞날·같은 날 두 번째 처리에는 확인, 평소 흐름에는 없음', () => {
  const m = member({ since: '2026-12-10' }); const S = state({ members: [m] });
  const old = les('m1', '2026-12-08', '18:00'), today = les('m1', TODAY, '18:00'), future = les('m1', '2026-12-23', '18:00');
  const preL = les('m1', '2026-12-12', '18:00', 'plan', { pre: true });
  S.lessons.push(old, today, future, preL);
  const codes = (l, st = 'ok') => L.warnsFor(S, l, st, TODAY).map(w => w.code);
  assert.deepEqual(codes(today), []);                        // 평소: 확인 없음
  assert.deepEqual(codes(today, 'noshow'), []);
  assert.deepEqual(codes(today, 'miss'), []);                // 차감 안 되는 상태는 확인 없음
  assert.deepEqual(codes(old), ['prev']);
  assert.deepEqual(codes(preL), ['prev']);
  assert.deepEqual(codes(future), ['future']);
  assert.match(L.warnsFor(S, future, 'ok', TODAY)[0].msg, /12\/23 레슨이에요/);
  today.status = 'ok';
  const second = les('m1', TODAY, '19:00'); S.lessons.push(second);
  assert.deepEqual(codes(second), ['dup']);
  assert.deepEqual(codes(today, 'noshow'), []);              // 진행 → 노쇼 바꾸기는 확인 없음
  const grp = { id: 'g1', gid: 'G', date: TODAY, time: '10:00', status: 'plan' };
  assert.deepEqual(L.warnsFor(S, grp, 'ok', TODAY), []);     // 그룹 레슨은 대상 아님
});

// ---------- Y1: 지난 등록분 차감 레슨을 되돌릴 때 확인 ----------
test('Y1: 자동 시작 뒤 지난 등록분(pre) 레슨을 예정·휴강으로 바꾸려 하면 확인, 이번 등록분은 확인 없음, 숫자·기록 일치', () => {
  const { m, S, l9 } = early();
  const a = les('m1', '2026-12-18', '18:00'), b = les('m1', '2026-12-18', '19:00'); S.lessons.push(a, b);
  proc(S, l9, 'ok'); proc(S, a, 'ok');
  assert.ok(proc(S, b, 'ok').renew);                       // a는 지난 등록분 10회차(pre), b가 새 1회차
  const codes = (l, st) => L.warnsFor(S, l, st, TODAY).map(w => w.code);
  assert.deepEqual(codes(a, 'plan'), ['prevUndo']);
  assert.deepEqual(codes(a, 'off'), ['prevUndo']);
  assert.deepEqual(codes(a, 'miss'), ['prevUndo']);
  assert.deepEqual(codes(a, 'noshow'), []);                 // 진행 → 노쇼는 차감 그대로라 확인 없음
  assert.deepEqual(codes(b, 'plan'), []);                   // 이번 등록분 되돌리기는 평소 흐름
  assert.match(L.warnsFor(S, a, 'plan', TODAY)[0].msg, /1회가 남은 채로 닫혀요/);
  // "그래도 처리"를 고른 경우: 지금 남은 횟수는 그대로, 기록은 l0 = l1로 남는다
  const before = L.leftRaw(S, m);
  check(S, () => L.processLesson(S, a, 'plan', undefined, { now: NOW + 9, today: TODAY }), '지난 등록분 되돌림');
  assert.equal(L.leftRaw(S, m), before);
  const e = S.hist[S.hist.length - 1];
  assert.equal(e.ev, 'st'); assert.equal(e.k, 'undo'); assert.equal(e.l0, e.l1);
  assert.equal(a.pre, true);                                // pre는 지우지 않는다 (다시 처리해도 지난 등록분)
  assert.deepEqual(codes(a, 'ok'), ['prev', 'dup']);        // 다시 진행하려 하면 "지난 등록분" + 같은 날(b) 확인
});

// ---------- Z1: 지난 등록분 차감 레슨 삭제 전 확인 ----------
test('Z1: 자동 시작한 날의 pre 레슨(잠기지 않음)을 지우려 하면 확인, 이번 등록분·예정 레슨은 확인 없음, 지워도 숫자·기록 일치', () => {
  const { m, S, l9, l11 } = early();
  const a = les('m1', '2026-12-18', '18:00'), b = les('m1', '2026-12-18', '19:00'); S.lessons.push(a, b);
  proc(S, l9, 'ok'); proc(S, a, 'ok');
  assert.ok(proc(S, b, 'ok').renew);                        // a: 지난 등록분 10회차(pre), b: 새 1회차
  assert.equal(L.isLocked(a, '2026-12-18'), false);         // 처리한 날에는 잠기지 않는다
  assert.deepEqual(L.delWarns(S, a).map(w => w.code), ['prevDel']);
  assert.match(L.delWarns(S, a)[0].msg, /지우면 지난 등록분 1회가 남은 채로 닫혀요/);
  assert.deepEqual(L.delWarns(S, l9), ['prevDel'].map(code => ({ code, msg: L.delWarns(S, a)[0].msg })));   // 날짜가 앞인 지난 등록분 레슨도
  assert.deepEqual(L.delWarns(S, b), []);                    // 이번 등록분 차감 레슨: 지금처럼 두 번 누름만
  assert.deepEqual(L.delWarns(S, l11), []);                  // 예정 레슨
  assert.deepEqual(L.delWarns(S, { id: 'g', gid: 'G', date: TODAY, status: 'ok' }), []);   // 그룹 레슨
  // "그래도 삭제": 지금 남은 횟수는 그대로, 삭제 기록은 l0 = l1
  const before = L.leftRaw(S, m);
  const i = check(S, () => L.deleteLesson(S, a, { now: NOW + 9 }), '지난 등록분 레슨 삭제');
  assert.equal(L.leftRaw(S, m), before);
  const e = S.hist[S.hist.length - 1];
  assert.equal(e.ev, 'del'); assert.equal(e.l0, e.l1);
  check(S, () => L.undeleteLesson(S, a, i, { now: NOW + 10 }), '삭제 되돌리기');
  assert.equal(a.pre, true); assert.equal(L.numOf(S, m, a), 10);
});

// ---------- Z2: 남은 1회 이상이면 "다음 등록분 미리 결제" 막음 ----------
test('Z2: "다음 등록분 미리 결제"는 남은 0 이하에서만 (남은 1 이상은 "결제 기록 (다음 등록분)")', () => {
  const m = member(); const S = state({ members: [m] });
  overUsed(S, m, 3);
  assert.equal(L.payNextAllowed(S, m), false);              // 남은 1
  overUsed(S, m, 1, 10);
  assert.equal(L.payNextAllowed(S, m), true);               // 남은 0
  overUsed(S, m, 1, 11);
  assert.equal(L.payNextAllowed(S, m), true);               // 남은 -1
});

// ---------- Y3: 묶음 처리에서 같은 회원 같은 날 여러 건 ----------
test('Y3: "모두 진행"에 같은 회원의 같은 날 레슨 두 건이 있으면 확인, 다른 회원은 확인 없음', () => {
  const m = member(), m2 = member({ id: 'm2' }); const S = state({ members: [m, m2] });
  const a = les('m1', TODAY, '18:00'), b = les('m1', TODAY, '19:00'), c = les('m2', TODAY, '18:00');
  S.lessons.push(a, b, c);
  const ws = L.batchWarns(S, [a, b, c], 'ok', TODAY);
  assert.deepEqual(ws.map(w => [w.l.id, w.code]), [[b.id, 'dup']]);
  assert.deepEqual(L.batchWarns(S, [a, c], 'ok', TODAY), []);    // 평소: 확인 없음
  assert.deepEqual(L.batchWarns(S, [a, b], 'off', TODAY), []);   // 날씨 휴강 묶음은 대상 아님
  a.status = 'ok';                                               // 이미 처리한 것이 있으면 레슨별 dup 하나만
  assert.deepEqual(L.batchWarns(S, [b], 'ok', TODAY).map(w => w.code), ['dup']);
});

// ---------- 불변식을 많은 무작위 동작으로 확인 ----------
test('무작위 동작 2000번: 남은 횟수가 바뀔 때마다 반드시 기록에 이유가 있다', () => {
  let r = 12345; const rnd = n => { r = (r * 1103515245 + 12345) % 2147483648; return r % n; };
  const ms = [member({ id: 'm1' }), member({ id: 'm2', total: 8 }), member({ id: 'm3', total: 4, since: '2026-12-10' })];
  const S = state({ members: ms, products: PRODUCTS });   // 상품이 있어야 선결제로 새 등록분 자동 시작이 일어난다
  for (const m of ms) for (let d = 1; d <= 28; d += 3) S.lessons.push(les(m.id, `2026-12-${String(d).padStart(2, '0')}`, '18:00'));
  const ST = ['plan', 'ok', 'noshow', 'miss', 'off'];
  const tokens = [], dels = [], pays = []; let autos = 0;
  for (let i = 0; i < 2000; i++) {
    const live = S.members; if (!live.length) break;
    const m = live[rnd(live.length)], mls = S.lessons.filter(l => l.mid === m.id);
    const l = mls.length ? mls[rnd(mls.length)] : null;
    const op = rnd(11), day = `2026-12-${String(1 + rnd(28)).padStart(2, '0')}`, now = NOW + i * 5000;   // 결제 중복 방지(2초)에 걸리지 않게 동작 사이 5초
    check(S, () => {
      if (op <= 3 && l) {
        const r = L.processLesson(S, l, ST[rnd(5)], ['우천', '부상'][rnd(2)], { now, today: '2026-12-28' });
        if (r?.renew) {                                  // 자동 시작: 이 레슨이 새 등록분 1회차, 남은 = 새 등록 횟수 - 1
          autos++;
          assert.equal(L.numOf(S, m, l), 1, `동작 ${i}: 자동 시작 레슨 회차`);
          assert.equal(L.leftRaw(S, m), m.total - 1, `동작 ${i}: 자동 시작 뒤 남은 횟수`);
          assert.ok(L.payMark(S, m, l), `동작 ${i}: 결제 표시`);
        }
        if (r && rnd(4) === 0) L.undoProcess(S, l, r, { now });
      }
      else if (op === 4 && l) L.moveLesson(S, l, day, ['10:00', '18:00'][rnd(2)], { now });
      else if (op === 5 && l) { const k = L.deleteLesson(S, l, { now }); if (k >= 0) dels.push([l, k]); }
      else if (op === 6 && dels.length) { const [dl, k] = dels.pop(); if (S.members.some(x => x.id === dl.mid)) L.undeleteLesson(S, dl, k, { now }); }
      else if (op === 7) L.setUsed(S, m, rnd(10), { now });
      else if (op === 8) L.setTotal(S, m, [4, 8, 10, 12][rnd(4)], { now });
      else if (op === 9) {
        const pre = rnd(2) ? L.openPrepays(S, m)[0] : undefined, P = [P4, P10][rnd(2)];
        // 숫자 검사: 정산 직후 남은 = 새 등록 횟수 - 이전 등록분 초과분 - 새 시작일 뒤 날짜의 차감 수
        const curHeld = S.lessons.filter(x => L.inCur(m, x) && L.HELD.includes(x.status));
        const oldPart = (+m.base || 0) + (+m.carry || 0) + curHeld.filter(x => x.date <= day).length;
        const over = Math.max(0, oldPart - (+m.total || 0)), after = curHeld.filter(x => x.date > day).length;
        const tok = L.startRenew(S, m, { p: P, how: '카드', amt: 1, today: day, now, prepay: pre });
        assert.equal(tok.carry, over, `동작 ${i}: 초과분`);
        assert.equal(L.leftRaw(S, m), P.c - over - after, `동작 ${i}: 정산 직후 남은 횟수`);
        tokens.push(tok);
      }
      else if (op === 10) { if (tokens.length && rnd(2)) L.undoRenew(S, tokens.pop(), { now }); else if (pays.length && rnd(3) === 0) L.undoPrepay(S, pays.pop(), { now }); else { const p = L.recordPrepay(S, m, { plan: ['p4', 'p10'][rnd(2)], how: '입금', amt: 1, today: day, now }); if (p) pays.push(p); } }
      S.lessons.push(les(m.id, day, '19:00'));         // 시간표로 레슨이 새로 생기는 것 흉내 (예정이라 남은 횟수 그대로)
    }, `동작 ${i} (${op})`);
  }
  assert.ok(S.hist.length > 500);
  assert.ok(autos > 0, '자동 시작도 무작위 동작 안에서 일어났다');
  for (const e of S.hist) assert.ok(L.histLine(e).change);   // 모든 기록이 글로 보인다
});
