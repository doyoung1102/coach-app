// 매치업 — 핵심 계산과 "남은 횟수를 바꾸는 모든 동작"
// 화면 코드(app.js)와 분리해서 node로 테스트할 수 있게 모아 둔 곳이에요 (tests/logic.test.mjs).
// 원칙: 남은 횟수가 바뀌는 동작은 모두 여기 함수로만 하고, 바뀌면 반드시 S.hist에 이유가 남는다.
// 개인정보(전화번호 등)는 기록에 넣지 않아요.

export const HELD = ['ok', 'noshow'];             // 회차가 차감되는 상태

// 날짜: 앱의 기존 방식 그대로 기기 시계(한국에서 쓰면 한국 시간) 기준
export const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
export const md = s => s ? `${+s.slice(5, 7)}/${+s.slice(8, 10)}` : '';
const hm = d => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ---------- 회원 상태 ----------
export const isEnd = m => m.rest === '종료';
export const isHold = m => (m.rest || '').startsWith('보류');
export const active = m => !isEnd(m) && !isHold(m);
const memOf = (S, id) => S.members.find(x => x.id === id);
// 종료한 회원의 아직 처리 안 한(예정) 레슨: 오늘·주간·일정표에서 숨긴다. 지우지는 않는다
// (실제로 한 레슨인데 처리만 빠졌을 수 있으므로 회원 화면에서 처리하거나 지울 수 있게 남김). 진행·노쇼 등 이미 처리한 기록은 그대로 보인다
export const isStale = (S, l) => { if (l.status !== 'plan' || !l.mid) return false; const m = memOf(S, l.mid); return !!m && isEnd(m); };
export const staleOf = (S, mid) => S.lessons.filter(l => l.mid === mid && isStale(S, l)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

// ---------- 회차 · 남은 횟수 ----------
// 이번 등록분 레슨인가: 시작일(since) 이후이고, 재등록한 날 이전 등록분으로 넘긴 표시(pre)가 없는 레슨
// chg: 지난 회차의 휴강을 나중에 차감한 레슨. 날짜와 상관없이 그 회차(그때의 since)에서 1회로 센다 (docs/spec/rule.md)
export const inCur = (m, l) => !!m && l.mid === m.id && !l.pre && (l.chg ? l.chg === m.since : l.date >= (m.since || '0'));
const before = (x, l) => { const a = x.date + x.time, b = l.date + l.time; return a < b || (a === b && String(x.id) < String(l.id)); };

// 쓴 횟수 = 조정값(base) + 초과 정산(carry) + 이번 등록분 진행·노쇼 수
export function usedOf(S, m) {
  return (+m.base || 0) + (+m.carry || 0) + S.lessons.filter(l => inCur(m, l) && HELD.includes(l.status)).length;
}
export const leftRaw = (S, m) => (+m.total || 0) - usedOf(S, m);   // 코치 화면용 (넘겨 쓰면 음수)
export const leftOf = (S, m) => Math.max(0, leftRaw(S, m));         // 회원에게 보내는 문구용 (0 밑은 0)
const leftById = (S, mid) => { const m = mid && memOf(S, mid); return m ? leftRaw(S, m) : null; };

// 이 레슨 자리의 회차 = 조정값 + 정산 + 이번 등록분에서 앞선(날짜·시간순) 진행·노쇼 수 + 1
export function seqNum(S, m, l) {
  return (+m.base || 0) + (+m.carry || 0) + S.lessons.filter(x => x !== l && inCur(m, x) && HELD.includes(x.status) && before(x, l)).length + 1;
}
// 화면에 보일 회차. 이번 등록분은 볼 때마다 다시 계산, 이전 등록분은 재등록 때 고정해 둔 l.num
export function numOf(S, m, l) {
  if (!m || !l.mid || l.status === 'plan') return null;
  if (inCur(m, l)) return seqNum(S, m, l);
  return l.num ? +l.num : null;
}
export function freezeNums(S, m) {
  const out = [];
  for (const l of S.lessons) if (inCur(m, l) && l.status !== 'plan') { out.push([l, l.num]); l.num = seqNum(S, m, l); }
  return out;
}

// 아직 쓰지 않은 선결제 (가장 오래된 것부터)
// 안 쓴 선결제 판단:
//  - 이번 버전부터 만든 선결제는 start 칸을 갖고 태어난다(start: null). start가 비어 있으면 안 씀, 날짜가 있으면 그 등록분에 씀.
//  - start 칸이 아예 없는 옛 선결제는 날짜로 본다: 지금 등록분 시작일(since)보다 앞이면 이미 쓴 것, 같은 날이거나 뒤면 안 쓴 것.
//    (옛 앱은 선결제를 따로 쓰지 않고 "결제 · 새 등록분 시작"으로 결제를 한 번 더 남겼으므로, 시작일 전 선결제는 그 등록분 몫으로 본다)
export const prepayOpen = (p, m) => !!p.next && ('start' in p ? !p.start : p.date >= (m.since || '0'));
export const openPrepays = (S, m) => S.payments.filter(p => p.mid === m.id && prepayOpen(p, m)).sort((a, b) => a.date.localeCompare(b.date));
export const paidNext = (S, m) => openPrepays(S, m).length > 0;
// 재등록 대상: 남은 1회 이하이고 선결제 전, 또는 선결제가 있어도 넘겨 썼으면(음수) 계속 대상
export const needRenew = (S, m) => active(m) && (+m.total || 0) > 0 && ((leftRaw(S, m) <= 1 && !paidNext(S, m)) || leftRaw(S, m) < 0);

// ---------- 휴강과 보강 짝 (docs/spec/stage4a.md) ----------
// 날짜는 저장하지 않고 늘 짝 레슨에서 읽는다 → 보강을 옮기거나 지우면 휴강한 날 표시도 저절로 바뀐다. mkId가 지운 레슨을 가리키면 안 잡힌 것이다
const isOut = l => l.status === 'miss' || l.status === 'off';
export const mkOf = (S, l) => isOut(l) ? (l.mkId && S.lessons.find(x => x.id === l.mkId)) || S.lessons.find(x => x.kind === 'makeup' && x.ref === l.id) || null : null;
export const mkFrom = (S, l) => l.kind === 'makeup' && l.ref && S.lessons.find(x => x.id === l.ref && isOut(x)) || null;   // 원래 레슨을 진행으로 되돌렸으면 그날의 보강이 아니다
// 보강을 잡아야 하는 휴강 전부 (needMk를 한 번에, 레슨이 많아도 빠르게)
export function needMks(S) {
  const ids = new Set(), refs = new Set(); for (const l of S.lessons) { ids.add(l.id); if (l.kind === 'makeup' && l.ref) refs.add(l.ref); }
  return S.lessons.filter(l => isOut(l) && l.mid && !l.mkSkip && !(l.mkId && ids.has(l.mkId)) && !refs.has(l.id));
}
export const needMk = (S, l) => isOut(l) && !!l.mid && !l.mkSkip && !mkOf(S, l);

// ---------- 재등록 의사 · 자리 보류 7일 (docs/spec/stage3.md) ----------
// m.rn = { s: 어느 등록분의 답인지(그때의 since), a: 'go' 이어가기 | 'stop' 이번까지만 | 'think' 미정, u?: "더 기다리기"로 늘린 마지막 날 }
// 보류 기간은 저장하지 않고 마지막 회차 날짜로 계산한다 → 레슨을 되돌리거나 두 기기를 합쳐도 어긋나지 않는다
// S.rnAt: 이 기능을 처음 연 날. 그 전에 다 쓴 회원은 이날부터 센다
export const RN_DAYS = 7, RN_LABEL = { go: '이어가기', stop: '이번까지만', think: '미정' };
const plus = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };
export const rnOf = m => m.rn && m.rn.s === (m.since || '') ? m.rn : null;
// null(물을 일 없음) 또는 { k: 'soon' 남은 1회 | 'go' | 'stop' | 'hold' 자리 보류, a: 답, until, days: 남은 날(0 = 오늘까지), over: 기간이 끝남 }
export function rnState(S, m, today) {
  if (!m || !active(m) || !(+m.total > 0) || paidNext(S, m)) return null;
  const left = leftRaw(S, m), r = rnOf(m), a = r?.a || '';
  if (left > 1) return null;
  if (left === 1) return { k: 'soon', a };
  if (a === 'go' || a === 'stop') return { k: a, a };
  const last = S.lessons.reduce((x, l) => inCur(m, l) && HELD.includes(l.status) && l.date > x ? l.date : x, '') || m.since || today;
  const from = last > (S.rnAt || today) ? last : S.rnAt || today, w = plus(from, RN_DAYS), until = r?.u > w ? r.u : w;
  return { k: 'hold', a, until, over: today > until, days: Math.max(0, Math.round((Date.parse(until) - Date.parse(today)) / 864e5)) };
}
// 답 적기. a가 없으면 지움. more: "7일 더 기다리기"
export function setRn(S, m, a, { today, more, now = Date.now(), via } = {}) {
  const from = rnOf(m)?.a;
  if (a) m.rn = { s: m.since || '', a, ...(more ? { u: plus(today, RN_DAYS) } : {}) }; else delete m.rn;
  rec(S, { t: now, ev: 'rn', mid: m.id, from: from || undefined, to: a || undefined, u: m.rn?.u, via });
}
// 종료하면서 빠진 레슨 가운데 고정 시간으로는 다시 안 생기는 것(보강, 다른 날로 옮긴 레슨, 따로 추가한 레슨). 기록(hist)에서 찾는다
// 돌려주는 값: 다시 넣을 수 있는 레슨 모양. home: 옮기기 전 날짜, ref: 보강의 원래 레슨 id
export function cutLessons(S, m, today) {
  const E = (S.hist || []).filter(e => e.mid === m.id).sort((a, b) => a.t - b.t); let drop = null, keep = null;
  for (const e of E) if (e.ev === 'drop' && e.via === 'end') drop = e; else if (e.ev === 'back') { if (e.undo) drop = keep; else { keep = drop; drop = null; } }   // 이미 이어간 뒤의 옛 종료는 쓰지 않는다
  const wd = d => { const [y, mo, x] = d.split('-').map(Number); return new Date(y, mo - 1, x).getDay(); }, have = new Set(S.lessons.map(l => l.id)), slotAt = (d, t) => (S.slots || []).find(s => s.mid === m.id && s.day === wd(d) && s.time === t), out = [];
  for (const it of drop?.items || []) {
    if (it.date < today || have.has(it.lid)) continue;
    const l = { id: it.lid, mid: m.id, date: it.date, time: it.time, status: 'plan' }, src = S.lessons.find(x => x.mid === m.id && x.mkId === it.lid);
    const mv = (S.hist || []).filter(e => e.ev === 'move' && e.lid === it.lid).sort((a, b) => a.t - b.t);
    if (src) { out.push({ ...l, dur: +src.dur || 30, kind: 'makeup', ref: src.id }); continue; }
    const s = mv.length && slotAt(mv[0].fd, mv[0].ft);
    if (s) { if (s && (mv[0].fd !== it.date || mv[0].ft !== it.time)) out.push({ ...l, dur: +s.dur || 30, slotId: s.id, moved: { date: mv[0].fd, time: mv[0].ft } }); continue; }
    if (!slotAt(it.date, it.time)) out.push({ ...l, dur: 0, kind: 'extra' });
  }
  return out;
}
export function logBack(S, m, undo, now = Date.now()) { rec(S, { t: now, ev: 'back', mid: m.id, undo: undo || undefined }); }

// ---------- 등록분 첫 레슨 옆 결제 표시 ----------
// 이번 등록분을 시작한 결제: 재등록 때 start 표시를 한 결제, 없으면(옛 데이터) 시작일과 같은 날의 선결제 아닌 결제
export function startPay(S, m) {
  const a = S.payments.filter(p => p.mid === m.id && p.start && p.start === m.since);
  if (a.length) return a[a.length - 1];
  const b = S.payments.filter(p => p.mid === m.id && p.date === m.since && !p.next && !('start' in p));
  return b.length ? b[b.length - 1] : null;
}
const HOW1 = { '카드': '카', '입금': '입' };
// "12/21 카" — 이번 등록분의 첫 레슨(정산·조정 다음 회차)에만. 붙일 게 없으면 ''
export function payMark(S, m, l) {
  if (!m || !HELD.includes(l.status) || !inCur(m, l)) return '';
  if (numOf(S, m, l) !== (+m.base || 0) + (+m.carry || 0) + 1) return '';
  const p = startPay(S, m); if (!p) return '';
  const h = HOW1[p.how]; if (p.un) return '결제 예정';
  return `${md(p.date)}${h ? ' ' + h : ''}`;   // 실제로 돈을 받은 날 (3차 결정 1, 선결제면 시작일과 다를 수 있음)
}

// ---------- 지난 기록 잠금 ----------
export const procDay = l => l.at ? ymd(new Date(l.at)) : l.date;
export const isLocked = (l, today) => !!l.mid && l.status !== 'plan' && procDay(l) < today;

// ---------- 기록 (S.hist, 앱 안에서 지우지 않음) ----------
export const ST_LABEL = { plan: '예정', ok: '진행', noshow: '노쇼·차감', miss: '회원 휴강', off: '휴강', del: '삭제' };
export const VIA_LABEL = { undo: '되돌리기 버튼', all: '모두 진행', rain: '날씨 일괄', team: '팀 함께', hol: '공휴일 확인', fix: '지난 기록 고치기', del: '레슨 삭제', move: '옮기기', adj: '조정', renew: '재등록', end: '회원 종료', slot: '고정 시간 삭제', mdel: '회원 삭제', auto: '자동 시작', req: '회원 신청', since: '시작일 변경' };
export const kindOf = (from, to) => (HELD.includes(from) && !HELD.includes(to)) || (to === 'plan' && from !== 'plan') ? 'undo' : 'proc';
export const KIND_LABEL = { proc: '처리', undo: '되돌림' };
const whyOf = (st, why) => st && st !== 'plan' && st !== 'ok' && why ? why : undefined;

export function rec(S, e) {
  if (!Array.isArray(S.hist)) S.hist = [];
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  S.hist.push(e);
  return e;
}
// 그룹 보강: 바꾸기 전 남은 횟수를 적어 두었다가(gmSnap) 달라진 반원마다 한 줄씩 기록한다(gmLog)
const isGm = l => !!l.gid && Array.isArray(l.who);
export { isGm };
export const gCame = l => isGm(l) && l.status === 'ok' ? l.here || l.who : [];
function gmSnap(S, l) {
  const g = isGm(l) && (S.groups || []).find(x => x.id === l.gid); if (!g) return null;
  return (g.people || []).filter(p => l.who.includes(gPid(g, p))).map(p => ({ g, p, l0: gLeft(S, g, p) }));
}
function gmLog(S, l, snap, now, via) {
  for (const { g, p, l0 } of snap || []) { const l1 = gLeft(S, g, p); if (l1 !== l0) rec(S, { t: now, ev: 'gmk', gid: g.id, pid: gPid(g, p), lid: l.id, date: l.date, time: l.time, to: l1 < l0 ? 1 : 0, x: gxHas(l, gPid(g, p)) ? 1 : undefined, via, l0, l1 }); }
}
function logSt(S, l, from, fw, to, tw, via, now, l0) {
  if (!l.mid) return isGm(l) ? rec(S, { t: now, ev: 'st', lid: l.id, gid: l.gid, date: l.date, time: l.time, from, to, fw: whyOf(from, fw), tw: whyOf(to, tw), k: kindOf(from, to), via }) : null;   // 개인 레슨과 그룹 보강만
  return rec(S, { t: now, ev: 'st', lid: l.id, mid: l.mid, date: l.date, time: l.time, from, to, fw: whyOf(from, fw), tw: whyOf(to, tw), k: kindOf(from, to), via, l0, l1: leftById(S, l.mid) });
}

// 레슨 상태 바꾸기. 바뀐 게 없으면 null (같은 버튼을 두 번 눌러도 한 번만 처리)
// 회원 사정 휴강 표시(rule.js)를 뗀다. 시간을 바꾸며 쓴 보강 횟수(mv)는 남긴다. 되돌리기가 옛 값을 쓰므로 새로 만들어 넣는다
export function dropMr(l) { if (!l.mr) return; if (!('mv' in l.mr)) delete l.mr; else l.mr = { mv: l.mr.mv, ...(l.mr.ack ? { ack: l.mr.ack } : {}) }; }
export function applyStatus(S, l, st, why, opts = {}) {
  const now = opts.now ?? Date.now();
  const from = l.status, fw = l.why, gm = gmSnap(S, l);
  const nextWhy = why ? why : (st === 'miss' || st === 'off') ? l.why : undefined;
  if (from === st && (nextWhy || '') === (l.why || '')) return null;
  const prev = { ...l }, l0 = leftById(S, l.mid);
  const m = l.mid ? memOf(S, l.mid) : null;
  if (m && inCur(m, l)) {                         // 옛 버전 호환용 숫자. 화면은 numOf로 다시 계산
    if (st !== 'plan') l.num = seqNum(S, m, l); else delete l.num;
  }
  // l.pre(재등록한 날 이전 등록분으로 넘긴 표시)는 건드리지 않는다
  l.status = st;
  if (nextWhy) l.why = nextWhy; else delete l.why;
  if (HELD.includes(st) && l.ref) { const o = S.lessons.find(x => x.id === l.ref); if (o) o.mkId = l.id; }
  if (st === 'plan') delete l.at; else l.at = now;
  if (st !== 'miss') dropMr(l); if (st !== 'off') { delete l.of; delete l.gf; }
  if (!HELD.includes(st)) delete l.chg;
  if (st !== 'ok') { delete l.here; delete l.gx; }
  logSt(S, l, from, fw, st, l.why, opts.via, now, l0); gmLog(S, l, gm, now, opts.via);
  return prev;
}
// 회원 사정 휴강을 "횟수 차감"으로 정한다. 그 회차가 이미 끝났으면 지금 회차에서 1회를 센다 (그 1회 값으로 다른 레슨을 이미 했으므로)
// 돌려주는 값: 되돌릴 때 restoreLesson에 넘길 이전 모습, 바뀐 게 없으면 null
export function cutMiss(S, l, opts = {}) {
  const m = memOf(S, l.mid); if (!m || HELD.includes(l.status)) return null;
  const prev = { ...l }, now = opts.now ?? Date.now(), l0 = leftRaw(S, m), from = l.status, fw = l.why;
  if (!inCur(m, l) && m.since) { l.chg = m.since; delete l.pre; }
  l.num = seqNum(S, m, l); l.status = 'noshow'; l.why = '회원'; l.at = now; dropMr(l); delete l.of;
  logSt(S, l, from, fw, 'noshow', l.why, opts.via, now, l0);
  return prev;
}
// 토스트 "되돌리기": 레슨을 이전 모습으로 되돌리고 기록을 남긴다
export function restoreLesson(S, l, prev, opts = {}) {
  const now = opts.now ?? Date.now();
  const from = l.status, fw = l.why, l0 = leftById(S, l.mid), gm = gmSnap(S, l);
  for (const k of Object.keys(l)) delete l[k];
  Object.assign(l, prev);
  if (from !== l.status || (fw || '') !== (l.why || '')) logSt(S, l, from, fw, l.status, l.why, opts.via || 'undo', now, l0);
  gmLog(S, l, gm, now, opts.via || 'undo');
}

// 레슨 옮기기. 차감된 레슨이 등록분 경계를 넘으면 남은 횟수가 말없이 바뀌므로 막는다.
// 예정 레슨에 남은 pre 표시는 옮길 때 지운다 (옮긴 뒤 진행하면 이번 등록분에서 차감되도록)
// 고정 시간으로 생긴 레슨을 다른 날로 옮기면 처음 날짜를 그 고정 시간의 skip에 적는다. 안 적으면 다음에 고정 시간을 더할 때 처음 날짜에 레슨이 또 생긴다
// home: 처음 날짜 (이미 옮긴 레슨은 l.moved의 날짜). 아직 레슨을 만들지 않은 달은 건너뛰면 안 되므로 적지 않는다
function skipHome(S, l, home) {
  const s = l.slotId && (S.slots || []).find(x => x.id === l.slotId);
  if (!s || home === l.date || !(S.gen || []).includes(home.slice(0, 7)) || (s.skip || []).includes(home)) return;
  s.skip = [...(s.skip || []), home];
}
export function moveLesson(S, l, date, time, opts = {}) {
  const now = opts.now ?? Date.now();
  const m = l.mid ? memOf(S, l.mid) : null;
  if (m && HELD.includes(l.status) && inCur(m, l) !== inCur(m, { ...l, date })) return { err: 'boundary' };
  const fu = +l.dur || 30, du = +opts.dur && +opts.dur !== fu ? +opts.dur : 0;                              // 길이도 바꿈
  if (date === l.date && time === l.time) {
    if (!du) return { err: 'same' };
    const l0 = leftById(S, l.mid); l.dur = du;                                                                // 길이만: 옮긴 레슨으로 보지 않는다
    if (l.mid || isGm(l)) rec(S, { t: now, ev: 'move', lid: l.id, mid: l.mid, gid: l.gid, date, time, fd: date, ft: time, fu, du, st: l.status, via: opts.via, l0, l1: l0 });
    return { from: { date, time }, fu };
  }
  const l0 = leftById(S, l.mid), from = { date: l.date, time: l.time }, home = l.moved?.date || l.date;
  const preCleared = !!l.pre && !HELD.includes(l.status);
  Object.assign(l, { date, time, moved: from, ...(du ? { dur: du } : {}) });
  if (preCleared) delete l.pre;
  skipHome(S, l, home);
  if (l.mid || isGm(l)) rec(S, { t: now, ev: 'move', lid: l.id, mid: l.mid, gid: l.gid, date, time, fd: from.date, ft: from.time, ...(du ? { fu, du } : {}), st: l.status, preCleared: preCleared || undefined, via: opts.via, l0, l1: leftById(S, l.mid) });
  return { from, moved: true, ...(du ? { fu } : {}) };
}

// 레슨 하나 삭제 / 삭제 되돌리기 (삭제해도 기록은 남는다)
export function deleteLesson(S, l, opts = {}) {
  const now = opts.now ?? Date.now();
  const i = S.lessons.indexOf(l); if (i < 0) return -1;
  const l0 = leftById(S, l.mid), gm = gmSnap(S, l);
  S.lessons.splice(i, 1); gmLog(S, l, gm, now, opts.via);
  if (isGm(l)) rec(S, { t: now, ev: 'del', lid: l.id, gid: l.gid, date: l.date, time: l.time, from: l.status, fw: whyOf(l.status, l.why), to: 'del', k: HELD.includes(l.status) ? 'undo' : 'proc', via: opts.via });
  if (l.mid) rec(S, { t: now, ev: 'del', lid: l.id, mid: l.mid, date: l.date, time: l.time, from: l.status, fw: whyOf(l.status, l.why), to: 'del', k: HELD.includes(l.status) ? 'undo' : 'proc', via: opts.via, l0, l1: leftById(S, l.mid) });
  return i;
}
export function undeleteLesson(S, l, i, opts = {}) {
  const now = opts.now ?? Date.now();
  const l0 = leftById(S, l.mid), gm = gmSnap(S, l);
  S.lessons.splice(Math.min(i, S.lessons.length), 0, l); gmLog(S, l, gm, now, 'undo');
  if (isGm(l)) rec(S, { t: now, ev: 'undel', lid: l.id, gid: l.gid, date: l.date, time: l.time, from: 'del', to: l.status, k: 'proc', via: 'undo' });
  if (l.mid) rec(S, { t: now, ev: 'undel', lid: l.id, mid: l.mid, date: l.date, time: l.time, from: 'del', to: l.status, k: 'proc', via: 'undo', l0, l1: leftById(S, l.mid) });
}

// 예정 레슨 여러 개를 한꺼번에 빼기 (고정 시간 삭제, 회원 종료, 회원 삭제). 회원마다 한 줄씩 기록
export function removeLessons(S, pred, via, opts = {}) {
  const now = opts.now ?? Date.now();
  const gone = S.lessons.filter(pred); if (!gone.length) return [];
  const by = {}; for (const l of gone) if (l.mid) (by[l.mid] = by[l.mid] || []).push(l);
  const l0s = Object.fromEntries(Object.keys(by).map(mid => [mid, leftById(S, mid)]));
  const set = new Set(gone);
  S.lessons = S.lessons.filter(l => !set.has(l));
  for (const [mid, ls] of Object.entries(by)) rec(S, { t: now, ev: 'drop', mid, via, n: ls.length, items: ls.map(l => ({ lid: l.id, date: l.date, time: l.time, st: l.status })), l0: l0s[mid], l1: leftById(S, mid) });
  return gone;
}

// 회원 화면 "이번 등록분 진행(조정)" / "등록 횟수"
export function setUsed(S, m, want, opts = {}) {
  const now = opts.now ?? Date.now();
  const cur = usedOf(S, m); want = +want || 0;
  if (want === cur) return false;
  const l0 = leftRaw(S, m);
  m.base = (+m.base || 0) + (want - cur);
  rec(S, { t: now, ev: 'base', mid: m.id, from: cur, to: want, via: 'adj', l0, l1: leftRaw(S, m) });
  return true;
}
export function setTotal(S, m, total, opts = {}) {
  const now = opts.now ?? Date.now();
  total = +total; if (!total || total === +m.total) return false;
  const l0 = leftRaw(S, m), from = +m.total || 0;
  m.total = total;
  rec(S, { t: now, ev: 'total', mid: m.id, from, to: total, via: 'adj', l0, l1: leftRaw(S, m) });
  return true;
}

// 시작일(이번 등록) 바꾸기. 이미 차감된 레슨이 등록분을 넘나들면 남은 횟수가 말없이 바뀌므로 막는다. 예정 레슨을 다시 맞추는 것은 app.js refitSlots
export const sinceOk = (S, m, date) => { const m2 = { ...m, since: date }; return !S.lessons.some(l => HELD.includes(l.status) && !(l.mid === m.id && l.chg && l.chg === m.since) && inCur(m, l) !== inCur(m2, l)); };   // chg(지난 휴강을 이번 회차에서 차감)는 시작일을 따라간다
export function setSince(S, m, date, opts = {}) {
  const now = opts.now ?? Date.now(), from = m.since;
  if (!date || date === from) return { same: true };
  if (!sinceOk(S, m, date)) return { err: 'held' };
  const l0 = leftRaw(S, m), sp = startPay(S, m);
  for (const p of openPrepays(S, m)) if (!('start' in p)) p.start = null;   // 옛 선결제가 시작일이 바뀌어도 "안 쓴 선결제"로 남게
  const rn = rnOf(m); if (rn) rn.s = date;       // 재등록 의사는 같은 등록분을 따라간다
  for (const l of S.lessons) if (l.mid === m.id && l.chg && l.chg === from) l.chg = date;
  m.since = m.begin = date;                      // begin: 재등록이 아니라 코치가 정한 시작일이라는 표시
  if (sp && !sp.next) sp.start = date; else if (sp?.start) sp.start = date;                       // 이 등록분을 시작한 결제 표시가 함께 따라가게
  rec(S, { t: now, ev: 'since', mid: m.id, from, to: date, via: 'adj', l0, l1: leftRaw(S, m) });
  return { from };
}

// 선결제 기록 (남은 횟수는 그대로, 새 등록분을 시작할 때 이 결제를 쓴다)
// 결제 중복 방지: 같은 회원의 재등록·선결제는 처리 직후 2초 안에 다시 들어오면 무시한다 (버튼 빠른 두 번 누름).
// 회원 객체에 묶어 메모리에만 두므로 저장 데이터에는 남지 않는다.
export const PAY_GUARD_MS = 2000;
const lastPay = new WeakMap();
export const payBlocked = (m, now = Date.now()) => lastPay.has(m) && now - lastPay.get(m) < PAY_GUARD_MS;
// 같은 날 이미 같은 종류 결제가 있으면 app.js가 한 번 더 확인한다 (재등록 결제 / 선결제를 따로 센다)
export const samePayToday = (S, m, today, prepay) => S.payments.some(p => p.mid === m.id && p.date === today && !!p.next === !!prepay);

// c: 결제할 때 그 상품의 횟수. 나중에 상품의 횟수를 바꿔도 이미 받은 결제는 그대로 시작하게 (prepayC)
export const prepayC = (pay, p) => +pay?.c || +p?.c || 0;
export function recordPrepay(S, m, { plan, how, amt, disc, c, today, paid, now = Date.now() }) {
  if (payBlocked(m, now)) return null;
  lastPay.set(m, now);
  const pay = { id: uid('p'), mid: m.id, date: paid || today, how, plan, amt, disc: disc || undefined, next: true, start: null };
  if (!pay.disc) delete pay.disc;
  if (+c > 0) pay.c = +c;
  if (m.dueOn) pay.dueOn = m.dueOn;
  delete m.dueOn; m.due = false;
  S.payments.push(pay);
  rec(S, { t: now, ev: 'prepay', mid: m.id, pay: pay.id, how, l0: leftRaw(S, m), l1: leftRaw(S, m) });
  return pay;
}

// 재등록 (새 등록분 시작). 넘겨 쓴 횟수 k가 있으면 등록 횟수 - k로 시작하고 "초과 k회 정산"을 남긴다.
// 아직 쓰지 않은 선결제가 있으면 새 결제를 만들지 않고 그 선결제를 이 등록분의 결제로 쓴다 (결제 두 번 기록 방지)
// p: { k, c, n } 상품 (선결제를 쓰면 app.js가 선결제한 상품을 넘긴다)
// 선결제 되돌리기 (토스트). 이미 새 등록분에 쓴 선결제는 되돌리지 않는다
export function undoPrepay(S, pay, opts = {}) {
  const now = opts.now ?? Date.now();
  if (pay.start || !S.payments.includes(pay)) return false;
  S.payments = S.payments.filter(x => x !== pay);
  const m = memOf(S, pay.mid);
  rec(S, { t: now, ev: 'prepayUndo', mid: pay.mid, pay: pay.id, via: 'undo', l0: m ? leftRaw(S, m) : undefined, l1: m ? leftRaw(S, m) : undefined });
  return true;
}

// paid: 실제로 받은 날(없으면 today), un: 아직 안 받음, dueOn: 결제 예정일
export function startRenew(S, m, { p, how, amt, disc, today, paid, un, dueOn, now = Date.now(), prepay, auto }) {
  if (!auto) {                                     // 자동 시작(레슨 처리에서 이어짐)은 버튼 누름이 아니므로 중복 방지 대상이 아니다
    if (payBlocked(m, now)) return null;
    lastPay.set(m, now);
  }
  const payDay = today; if (!auto && m.since > today && !S.lessons.some(l => inCur(m, l) && HELD.includes(l.status))) today = m.since;   // 시작일이 앞날이고 아직 진행한 레슨이 없으면 그 날짜 그대로 시작한다 (결제일은 오늘)
  const l0 = leftRaw(S, m);
  // 초과분은 "이전 등록분으로 남는 차감"(새 시작일 당일까지)만으로 센다.
  // 새 시작일 뒤 날짜에 미리 진행 처리한 레슨은 새 등록분에서 세므로 여기서 빼야 두 번 차감되지 않는다.
  const ahead = S.lessons.filter(l => inCur(m, l) && HELD.includes(l.status) && l.date > today).length;
  const carry = Math.max(0, -(l0 + ahead));
  const prevM = JSON.parse(JSON.stringify(m));
  const hadStart = prepay ? 'start' in prepay : false, prevStart = prepay ? prepay.start : undefined;
  const frozen = freezeNums(S, m);
  // 오늘 이미 진행한 레슨은 이전 등록분으로 (넘겨 쓴 횟수는 위 carry에 이미 들어감)
  const preL = S.lessons.filter(l => l.mid === m.id && (l.chg || l.date) === today && HELD.includes(l.status) && !l.pre);
  preL.forEach(l => l.pre = true);
  Object.assign(m, { plan: p.k, total: p.c, base: 0, since: today, due: false });
  if (carry) m.carry = carry; else delete m.carry;
  delete m.rn;                                    // 새 등록분: 재등록 의사는 다시 묻는다 (되돌리면 prevM에서 돌아옴)
  const on = un ? dueOn : m.dueOn; delete m.dueOn;
  let pay;
  if (prepay) { pay = prepay; pay.start = today; }
  else { pay = { id: uid('p'), mid: m.id, date: un ? dueOn || payDay : paid || payDay, how, plan: p.k, amt, disc, start: today }; if (un) pay.un = true; if (on) pay.dueOn = on; S.payments.push(pay); }
  const l1 = leftRaw(S, m);
  rec(S, { t: now, ev: 'renew', mid: m.id, lid: auto?.id, auto: auto ? true : undefined, pay: pay.id, how: pay.how, prepay: prepay ? true : undefined, total: p.c, since: today, pre: preL.map(l => l.id), via: auto ? 'auto' : 'renew', l0, l1 });
  if (carry) rec(S, { t: now, ev: 'settle', mid: m.id, n: carry, via: 'renew' });
  return { mid: m.id, prevM, frozen, preL, pay, newPay: !prepay, carry, hadStart, prevStart, lid: auto?.id };
}
// ---------- 결제 기록 고치기 (docs/spec/update1.md). 개인 회원의 남은 횟수는 건드리지 않는다 ----------
const PAY_F = ['date', 'dueOn', 'how', 'amt', 'un'];
export const unpaid = (S, m) => S.payments.filter(p => p.mid === m.id && p.un).sort((a, b) => a.date.localeCompare(b.date));
export const isDue = (S, m) => !!m.due || S.payments.some(p => p.mid === m.id && p.un);
export const dueDay = (S, m) => [m.due ? m.dueOn : '', ...unpaid(S, m).map(p => p.dueOn)].filter(Boolean).sort()[0] || '';
const payWho = p => p.gid ? { gid: p.gid, pid: p.pid } : { mid: p.mid };
// start 칸이 없는 옛 결제는 날짜로 쓰임새를 판단한다 → 날짜를 고쳐도 판단이 바뀌지 않게 지금 판단을 적어 둔다
function pinPay(S, p) {
  const m = p.mid && memOf(S, p.mid); if (!m || 'start' in p) return;
  if (p.next) { if (prepayOpen(p, m)) p.start = null; else { p.start = p.date; p.old = true; } }   // old: 언제 시작했는지는 모름
  else p.start = startPay(S, m) === p ? m.since : null;
}
const payF = p => Object.fromEntries(PAY_F.map(k => [k, p[k]]));
// 바뀐 게 없으면 null, 아니면 고치기 전 칸들
export function payEdit(S, pay, v, opts = {}) {
  if (!S.payments.includes(pay)) return null;
  const a = payF(pay), z = { ...a, ...v }; if (!z.un) z.un = undefined; if (!z.dueOn) z.dueOn = undefined;
  const ch = PAY_F.filter(k => a[k] !== z[k]); if (!ch.length) return null;
  pinPay(S, pay);
  for (const k of ch) if (z[k] === undefined) delete pay[k]; else pay[k] = z[k];
  const pick = x => Object.fromEntries(ch.map(k => [k, x[k] ?? null]));
  rec(S, { t: opts.now ?? Date.now(), ev: 'payEdit', ...payWho(pay), pay: pay.id, a: pick(a), z: pick(z), via: opts.via });
  return a;
}
// 빠진 결제를 기록만 더한다 (새 등록분을 시작하지 않고 횟수도 그대로)
export function payAdd(S, m, { date, dueOn, how, amt, plan, un, now = Date.now() }) {
  if (payBlocked(m, now)) return null; lastPay.set(m, now);
  const pay = { id: uid('p'), mid: m.id, date, how, plan, amt, start: null, add: true }; if (dueOn) pay.dueOn = dueOn; if (un) pay.un = true;
  S.payments.push(pay); rec(S, { t: now, ev: 'payAdd', mid: m.id, pay: pay.id, how, amt, on: date });
  return pay;
}
export function payDel(S, pay, opts = {}) {
  if (pay.gid || !S.payments.includes(pay)) return false;
  S.payments = S.payments.filter(x => x !== pay);
  rec(S, { t: opts.now ?? Date.now(), ev: 'payDel', mid: pay.mid, pay: pay.id, how: pay.how, amt: pay.amt, on: pay.date, via: opts.via });
  return true;
}
export function payBack(S, pay, now = Date.now()) {
  if (S.payments.some(x => x.id === pay.id)) return false;
  S.payments.push(pay); rec(S, { t: now, ev: 'payBack', mid: pay.mid, pay: pay.id, how: pay.how, amt: pay.amt, on: pay.date, via: 'undo' });
  return true;
}
// 결제 예정 표시와 예정일
export function setDue(S, m, to, on = '', opts = {}) {
  if (!!m.due === !!to && (m.dueOn || '') === (to ? on : '')) return false;
  m.due = !!to; if (to && on) m.dueOn = on; else delete m.dueOn;
  rec(S, { t: opts.now ?? Date.now(), ev: 'due', mid: m.id, to: !!to, on: (to && on) || undefined, via: opts.via });
  return true;
}
export function undoRenew(S, tok, opts = {}) {
  const now = opts.now ?? Date.now();
  const m = memOf(S, tok.mid); if (!m) return false;
  const l0 = leftRaw(S, m);
  for (const k of Object.keys(m)) if (!(k in tok.prevM)) delete m[k];
  Object.assign(m, tok.prevM);
  tok.preL.forEach(l => delete l.pre);
  tok.frozen.forEach(([l, v]) => { if (v === undefined) delete l.num; else l.num = v; });
  if (tok.newPay) S.payments = S.payments.filter(x => x !== tok.pay); else if (tok.hadStart) tok.pay.start = tok.prevStart; else delete tok.pay.start;
  if (tok.carry) rec(S, { t: now, ev: 'settleUndo', mid: m.id, n: tok.carry, via: 'undo' });
  rec(S, { t: now, ev: 'renewUndo', mid: m.id, lid: tok.lid, pay: tok.pay.id, payRemoved: tok.newPay || undefined, via: 'undo', l0, l1: leftRaw(S, m) });
  return true;
}

// ---------- 3차 결정 1: 선결제가 있으면, 지금 등록분을 다 쓴 다음 레슨에서 새 등록분 자동 시작 ----------
// 조건: 개인 레슨을 예정·휴강 → 진행·노쇼로 바꿀 때, 이번 등록분 레슨이고, 남은 횟수가 정확히 0이고, 안 쓴 선결제가 있고,
//       레슨 날짜가 오늘이거나 지났고, 이번 등록분에 이 레슨보다 뒤 날짜로 미리 처리한 레슨이 없을 때.
// 새 등록분은 그 레슨 날짜에 시작한다 (startRenew와 같은 규칙: 그날 이미 처리한 레슨은 지난 등록분으로 남는다).
// 조건이 안 맞으면 지금처럼 남은 -1로 차감되고, 코치가 "새 등록분 시작"을 누르면 정산된다.
export function autoStartFor(S, l, st, today) {
  if (!l.mid || !HELD.includes(st) || HELD.includes(l.status)) return null;
  const m = memOf(S, l.mid);
  if (!m || !active(m) || !(+m.total > 0) || !inCur(m, l) || l.date > today) return null;
  if (leftRaw(S, m) !== 0) return null;
  const prepay = openPrepays(S, m)[0]; if (!prepay) return null;
  const p = (S.products || []).find(x => x.k === prepay.plan && x.type !== 'group');
  if (!p || !(prepayC(prepay, p) > 0)) return null;
  if (S.lessons.some(x => x !== l && inCur(m, x) && HELD.includes(x.status) && x.date > l.date)) return null;
  return { m, prepay, p: { ...p, c: prepayC(prepay, p) } };
}

// 레슨 처리 (화면 버튼에서 부르는 곳). 필요하면 새 등록분을 먼저 자동 시작한 뒤 상태를 바꾼다.
// 돌려주는 값: null(바뀐 것 없음) 또는 { prev, renew } — 되돌릴 때 undoProcess에 그대로 넘긴다
export function processLesson(S, l, st, why, opts = {}) {
  const now = opts.now ?? Date.now(), today = opts.today || ymd(new Date(now));
  const a = autoStartFor(S, l, st, today);
  let renew = null;
  if (a) renew = startRenew(S, a.m, { p: a.p, how: a.prepay.how, amt: a.prepay.amt, today: l.date, now, prepay: a.prepay, auto: l });
  const prev = applyStatus(S, l, st, why, { via: opts.via, now });
  if (!prev) { if (renew) undoRenew(S, renew, { now }); return null; }
  return { prev, renew };
}
export function undoProcess(S, l, res, opts = {}) {
  restoreLesson(S, l, res.prev, opts);
  if (res.renew) undoRenew(S, res.renew, opts);
}

// ---------- 3차 결정 2: 잘못 표기했을 수 있으면 처리 전에 한 번 더 확인 ----------
// 진행·노쇼로 바꿀 때만 본다. 평소 흐름(오늘, 이번 등록분, 그날 첫 처리)은 빈 배열
export function warnsFor(S, l, st, today) {
  if (!l.mid) return [];
  const m = memOf(S, l.mid), out = [];
  // Y1: 지난 등록분에서 차감된 레슨을 차감 안 되는 상태로 바꾸면, 지난 등록분은 이미 닫혀 있어 1회가 남은 채로 끝난다
  if (m && HELD.includes(l.status) && !HELD.includes(st) && !inCur(m, l))
    return [{ code: 'prevUndo', msg: '이 레슨은 지난 등록분이에요. 되돌리면 지난 등록분 1회가 남은 채로 닫혀요. 지금 남은 횟수는 바뀌지 않아요.' }];
  if (!HELD.includes(st) || HELD.includes(l.status)) return [];
  if (m && !inCur(m, l)) out.push({ code: 'prev', msg: '이 레슨은 지난 등록분이라 지금 남은 횟수에서 빠지지 않아요' });
  if (l.date > today) out.push({ code: 'future', msg: `${md(l.date)} 레슨이에요. 오늘 레슨이 맞나요?` });
  if (S.lessons.some(x => x !== l && x.mid === l.mid && x.date === l.date && HELD.includes(x.status))) out.push({ code: 'dup', msg: `이 회원은 ${md(l.date)}에 이미 진행·노쇼 처리한 레슨이 있어요` });
  return out;
}
// "모두 진행" 같은 묶음 처리: 레슨별 확인 + 같은 회원의 같은 날 레슨을 한꺼번에 처리하는 경우(Y3). [{ l, code, msg }]
// Z1: 레슨 삭제 전 확인. 지난 등록분에서 차감된 레슨을 지우면 지난 등록분 1회가 남은 채로 닫힌다 (상태 되돌리기의 prevUndo와 같은 경우)
export function delWarns(S, l) {
  const m = l.mid ? memOf(S, l.mid) : null;
  if (!m || !HELD.includes(l.status) || inCur(m, l)) return [];
  return [{ code: 'prevDel', msg: '이 레슨은 지난 등록분이에요. 지우면 지난 등록분 1회가 남은 채로 닫혀요. 지금 남은 횟수는 바뀌지 않아요.' }];
}
// Z2: "다음 등록분 미리 결제"(현재 상품 정가)는 남은 0 이하에서만. 남은 1 이상이면 "결제 기록 (다음 등록분)"으로 (상품·할인·수단 선택)
export const payNextAllowed = (S, m) => leftRaw(S, m) <= 0;

export function batchWarns(S, ls, st, today) {
  const out = ls.flatMap(l => warnsFor(S, l, st, today).map(w => ({ l, ...w })));
  if (!HELD.includes(st)) return out;
  const seen = new Map();
  for (const l of ls) {
    if (!l.mid || HELD.includes(l.status)) continue;
    const k = l.mid + '|' + l.date;
    if (!seen.has(k)) { seen.set(k, l); continue; }
    if (!out.some(w => w.l === l && w.code === 'dup')) out.push({ l, code: 'dup', msg: `같은 회원의 ${md(l.date)} 레슨을 한꺼번에 여러 건 처리해요` });
  }
  return out;
}

// 회원 삭제 (예정 레슨과 고정 시간도 함께 빠짐). 지난 진행 레슨은 데이터에 남는다
export function deleteMember(S, m, opts = {}) {
  const now = opts.now ?? Date.now();
  const l0 = leftRaw(S, m);
  removeLessons(S, l => l.mid === m.id && l.status === 'plan', 'mdel', { now });
  S.members = S.members.filter(x => x !== m);
  S.slots = (S.slots || []).filter(s => s.mid !== m.id);
  rec(S, { t: now, ev: 'mdel', mid: m.id, via: 'mdel', l0 });   // 이름 등 개인정보는 남기지 않는다
}

// ---------- 기록 보기 ----------
export const histOf = (S, lid) => (S.hist || []).filter(e => e.lid === lid).sort((a, b) => b.t - a.t);
// 회원 화면: 레슨 상태 변경(레슨 시트에서 봄)을 뺀 회원 단위 기록 + 삭제·옮기기
export const memberHist = (S, mid) => (S.hist || []).filter(e => e.mid === mid && (e.ev || 'st') !== 'st').sort((a, b) => b.t - a.t);
const stTxt = (st, why) => st === 'noshow' && why === '회원' ? '회원 사정·차감' : (ST_LABEL[st] || st) + (why && !(st === 'miss' && why === '회원') ? `(${why})` : '');
const at = (d, t) => `${md(d)} ${t || ''}`.trim();
// ---------- 그룹반 반원 ----------
// 남은 횟수 = 처음 횟수(total) + 결제로 산 횟수(pay.c)의 합 − 쓴 횟수. 재등록은 결제 1건을 더하는 것뿐이라 남은 횟수와 기다리는 보강이 그대로 이어진다
// pid: 새 반원은 id, 옛 반원은 id가 없어 반 안의 순서 (people은 순서를 바꾸거나 지우지 않는다)
export const gPid = (g, p) => p.id || 'i' + (g.people || []).indexOf(p);
export const gPays = (S, g, p) => { const k = gPid(g, p); return S.payments.filter(x => x.gid === g.id && x.pid === k); };
export const gTotal = (S, g, p) => (+(p.total ?? 4) || 0) + gPays(S, g, p).reduce((a, x) => a + (+x.c || 0), 0);
// 반에서 빠져 있던 기간 p.outs: [[뺀 날, 다시 온 날(없으면 아직)]]. 뺀 날부터 다시 온 날 전까지의 수업은 세지 않는다
const gAway = (p, d) => (p.outs || []).some(([a, b]) => d >= a && (b ? d < b : !!p.out));   // 끝나지 않은 기간은 지금 빠져 있을 때만
// 그날 수업을 이미 진행했으면 뺀 날·다시 온 날은 다음 날부터로 본다
const gFrom = (S, g, today) => { if (!S.lessons.some(l => l.gid === g.id && !isGm(l) && l.date === today && l.status === 'ok')) return today; const [y, m, d] = today.split('-').map(Number); return ymd(new Date(y, m - 1, d + 1)); };
export function gOut(S, g, p, today) { p.out = true; p.outs = [...(p.outs || []).filter(x => x[1]), [gFrom(S, g, today)]]; }
export function gIn(S, g, p, today) {
  delete p.out;
  const to = gFrom(S, g, today), o = (p.outs || []).map(x => x[1] ? x : [x[0], to]).filter(([a, b]) => a < b);
  if (o.length) p.outs = o; else delete p.outs;
}
export const gUsed = (S, g, p) => (+p.base || 0) + S.lessons.filter(l => l.gid === g.id && l.status === 'ok' && !isGm(l) && l.date >= p.since && (!(p.abs || []).includes(l.date) || (p.cut || []).includes(l.date)) && !gAway(p, l.date)).length + (p.mk || []).length + gmDone(S, g, p) + gxDone(S, g, p) + gfs(S, g, p).filter(l => gfR(l, gPid(g, p)) !== 'mk').length;
// ---------- 그룹 보강 (docs/spec/stage4b.md) ----------
// 레슨 하나 { gid, who: [부른 반원], here: [온 반원] }. 진행(ok)한 것만, 온 사람만 1회 쓴 것으로 센다. p.mk는 v33까지 "보강함"으로 적은 날짜(그대로 센다)
const gmDone = (S, g, p) => { const k = gPid(g, p); return S.lessons.filter(l => l.gid === g.id && gCame(l).includes(k)).length; };
// 반 전체 휴강을 정한 결과 l.gf.r[pid] (docs/spec/goff.md): 숫자 = 휴강 할인(그 회차 1회를 마감한다), 'mk' = 보강하기로 함
export const gfR = (l, k) => l.status === 'off' && !isGm(l) && l.gf?.done ? l.gf.r?.[k] : undefined;
const gfs = (S, g, p) => { const k = gPid(g, p); return S.lessons.filter(l => l.gid === g.id && (r => r === 'mk' || typeof r === 'number')(gfR(l, k))); };
const gxHas = (l, k) => isGm(l) && l.status === 'ok' && (l.gx || []).includes(k);   // 휴강 보강을 잡고 오지 않아 1회 쓴 것
const gxDone = (S, g, p) => { const k = gPid(g, p); return S.lessons.filter(l => l.gid === g.id && gxHas(l, k)).length; };
// 휴강해서 보강하기로 했는데 아직 하지 않은 수. 정한 뒤에 한 보강은 이것부터 한 것으로 본다. ex: 빼고 볼 보강 레슨
export function gfWait(S, g, p, ex) {
  const k = gPid(g, p), mk = gfs(S, g, p).filter(l => gfR(l, k) === 'mk'); if (!mk.length) return 0;
  const d0 = ymd(new Date(Math.min(...mk.map(l => l.gf.done)))), used = S.lessons.filter(l => l !== ex && l.gid === g.id && l.date >= d0 && (gCame(l).includes(k) || gxHas(l, k))).length;
  const pend = gPend(S, g, p) + (ex && (gCame(ex).includes(k) || gxHas(ex, k)) ? 1 : 0);
  return Math.max(0, Math.min(pend, mk.length - used));   // 보강을 마친 휴강과 취소한 휴강이 엇갈려도 남은 보강보다 많아지지 않게
}
// 아직 보강을 하지 않은 결석 수 (반 전체가 쉰 날은 빼고, 휴강 보강을 기다리는 것은 더한다)
export function gPend(S, g, p) {
  const off = new Set(S.lessons.filter(l => l.gid === g.id && !isGm(l) && l.status !== 'ok' && l.status !== 'plan').map(l => l.date));
  return Math.max(0, (p.abs || []).filter(d => !off.has(d) && !(p.cut || []).includes(d)).length + gfs(S, g, p).filter(l => gfR(l, gPid(g, p)) === 'mk').length - (p.mk || []).length - gmDone(S, g, p) - gxDone(S, g, p));
}
// 결석 표시. how: '' 왔음 | 'mk' 결석(보강 대기) | 'cut' 결석(보강 없이 1회 차감, docs/spec/rule.md). 바뀐 게 없으면 null, 아니면 이전 값
export const gAbs = (p, d) => !(p.abs || []).includes(d) ? '' : (p.cut || []).includes(d) ? 'cut' : 'mk';
export function setGAbs(S, g, p, l, how, opts = {}) {
  const d = l.date, from = gAbs(p, d); if (from === how) return null;
  const l0 = gLeft(S, g, p), off = a => (a || []).filter(x => x !== d);
  p.abs = how ? [...off(p.abs), d] : off(p.abs);
  const c = how === 'cut' ? [...off(p.cut), d] : off(p.cut); if (c.length) p.cut = c; else delete p.cut;
  rec(S, { t: opts.now ?? Date.now(), ev: 'gabs', gid: g.id, pid: gPid(g, p), lid: l.id, date: d, time: l.time, from, to: how, ack: opts.ack, rid: opts.rid, via: opts.via, l0, l1: gLeft(S, g, p) });
  return { from };
}
export const gBooked = (S, g, p) => { const k = gPid(g, p); return S.lessons.filter(l => l.gid === g.id && isGm(l) && l.status === 'plan' && l.who.includes(k)); };
export const gWait = (S, g, p) => Math.max(0, gPend(S, g, p) - gBooked(S, g, p).length);   // 보강을 더 잡아야 하는 수
export const gmNames = (S, l, ids) => { const g = (S.groups || []).find(x => x.id === l.gid); return (g?.people || []).filter(p => ids.includes(gPid(g, p))).map(p => p.name); };
// 보강 진행: 온 사람만 차감. 이미 진행한 보강은 온 사람만 고친다. 바뀐 게 없으면 null, 아니면 되돌릴 때 쓸 이전 모습
export function gmGo(S, l, here, opts = {}) {
  const now = opts.now ?? Date.now(), ids = l.who.filter(x => here.includes(x)), was = gCame(l);
  if (!ids.length || (l.status === 'ok' && ids.length === was.length && ids.every(x => was.includes(x)))) return null;
  const prev = { ...l }, gm = gmSnap(S, l), from = l.status, fw = l.why;
  const g = (S.groups || []).find(x => x.id === l.gid), gx = g ? l.who.filter(k => !ids.includes(k) && (p => p && gfWait(S, g, p, l) > 0)((g.people || []).find(q => gPid(g, q) === k))) : [];   // 휴강 보강을 잡고 안 온 사람: 1회 쓴 것으로 센다
  l.here = ids; l.status = 'ok'; l.at = now; delete l.why; if (gx.length) l.gx = gx; else delete l.gx;
  if (from !== 'ok') logSt(S, l, from, fw, 'ok', undefined, opts.via, now);
  gmLog(S, l, gm, now, opts.via);
  return prev;
}
export const gLeft = (S, g, p) => gTotal(S, g, p) - gUsed(S, g, p);   // 음수면 넘겨 쓴 것
// 반원 결제(첫 등록·재등록). c: 산 횟수. 2초 안에 다시 누르면 null
export function gPay(S, g, p, { plan, how, amt, c, today, now = Date.now(), back, un, dueOn, gd }) {
  if (!back) { if (payBlocked(p, now)) return null; lastPay.set(p, now); }
  const l0 = gLeft(S, g, p), pay = { id: uid('p'), gid: g.id, pid: gPid(g, p), name: p.name, date: today, how, plan, amt: Math.round(+amt || 0), c: Math.round(+c || 0) };
  if (!pay.plan) delete pay.plan; if (un) pay.un = true; if (dueOn) pay.dueOn = dueOn; if (gd?.length) pay.gd = gd.map(x => ({ lid: x.lid, d: x.d, amt: x.amt }));   // gd: 이 결제에서 뺀 휴강 할인
  S.payments.push(pay);
  rec(S, { t: now, ev: 'gpay', dc: pay.gd?.reduce((a, x) => a + x.amt, 0), gid: g.id, pid: pay.pid, pay: pay.id, c: pay.c, how, back: back ? true : undefined, l0, l1: gLeft(S, g, p) });
  return pay;
}
// 반원 결제 지우기 (재등록 되돌리기). 산 횟수도 함께 빠진다
export function gPayDel(S, g, p, pay, opts = {}) {
  if (!S.payments.includes(pay)) return false;
  const l0 = gLeft(S, g, p);
  S.payments = S.payments.filter(x => x !== pay);
  rec(S, { t: opts.now ?? Date.now(), ev: 'gpayDel', gid: g.id, pid: gPid(g, p), pay: pay.id, c: pay.c, via: opts.via, l0, l1: gLeft(S, g, p) });
  return true;
}
// 남은 횟수 직접 고치기 (쓴 횟수를 맞춘다)
export function gSetLeft(S, g, p, want, opts = {}) {
  const n = Math.round(+want), l0 = gLeft(S, g, p); if (!Number.isFinite(n) || String(want).trim() === '' || n === l0) return false;
  p.base = (+p.base || 0) + l0 - n;
  rec(S, { t: opts.now ?? Date.now(), ev: 'gbase', gid: g.id, pid: gPid(g, p), via: opts.via, l0, l1: n });
  return true;
}

const wonT = v => Math.round(+v || 0).toLocaleString('ko-KR') + '원';
export function histLine(e) {
  const d = new Date(e.t), ev = e.ev || 'st';
  let change, kind = '';
  if (ev === 'st') { change = `${stTxt(e.from, e.fw)} → ${stTxt(e.to, e.tw)}`; kind = KIND_LABEL[e.k] || ''; }
  else if (ev === 'move') change = e.fd === e.date && e.ft === e.time ? `길이 ${e.fu}분 → ${e.du}분` : `옮김 ${at(e.fd, e.ft)} → ${at(e.date, e.time)}${e.du ? ` (${e.fu}분 → ${e.du}분)` : ''}${e.preCleared ? ' (이번 등록분으로)' : ''}`;
  else if (ev === 'del') { change = `레슨 삭제 ${at(e.date, e.time)} (${stTxt(e.from, e.fw)})`; kind = KIND_LABEL[e.k] || ''; }
  else if (ev === 'undel') change = `레슨 삭제 되돌림 ${at(e.date, e.time)}`;
  else if (ev === 'base') change = `진행 횟수 조정 ${e.from} → ${e.to}`;
  else if (ev === 'total') change = `등록 횟수 ${e.from} → ${e.to}`;
  else if (ev === 'since') change = `시작일 ${e.from ? md(e.from) : '-'} → ${md(e.to)}`;
  else if (ev === 'renew') { const h = HOW1[e.how]; change = e.auto ? `새 등록분 자동 시작 (선결제) · ${e.total}회${h ? ' · ' + h : ''}` : `${e.prepay ? '선결제로 ' : ''}재등록 · ${e.total}회${h ? ' · ' + h : ''}`; }
  else if (ev === 'settle') change = `초과 ${e.n}회 정산`;
  else if (ev === 'renewUndo') { change = '재등록 되돌림' + (e.payRemoved ? ' (결제 기록 삭제)' : ' (선결제는 남김)'); kind = '되돌림'; }
  else if (ev === 'settleUndo') { change = `초과 ${e.n}회 정산 되돌림`; kind = '되돌림'; }
  else if (ev === 'prepay') change = `선결제 기록${e.how ? ' · ' + e.how : ''}`;
  else if (ev === 'prepayUndo') { change = '선결제 기록 취소 (결제 기록 삭제)'; kind = '되돌림'; }
  else if (ev === 'payEdit') {
    const N = { date: '결제일', dueOn: '예정일', how: '방법', amt: '금액', un: '상태' }, V = (k, v) => k === 'un' ? (v ? '결제 예정' : '받음') : k === 'amt' ? wonT(v) : k === 'how' ? v || '-' : v ? md(v) : '-';
    change = '결제 고침 · ' + Object.keys(e.z || {}).filter(k => N[k]).map(k => `${N[k]} ${V(k, e.a?.[k])} → ${V(k, e.z[k])}`).join(', '); if (e.via === 'undo') kind = '되돌림';
  }
  else if (ev === 'payAdd') change = `결제 추가 · ${md(e.on)} ${e.how || ''} ${wonT(e.amt)}`;
  else if (ev === 'payDel') { change = `결제 지움 · ${md(e.on)} ${e.how || ''} ${wonT(e.amt)}`; if (e.via === 'undo') kind = '되돌림'; }
  else if (ev === 'payBack') { change = `지운 결제 되살림 · ${md(e.on)} ${wonT(e.amt)}`; kind = '되돌림'; }
  else if (ev === 'due') { change = e.to ? `결제 예정${e.on ? ' · ' + md(e.on) : ' (날짜 미정)'}` : '결제 예정 지움'; if (e.via === 'undo') kind = '되돌림'; }
  else if (ev === 'gpay') change = `${e.back ? '결제 다시 넣음' : '결제'} · ${e.c}회${e.how ? ' · ' + e.how : ''}${e.dc ? ` · 휴강 할인 ${wonT(e.dc)} 뺌` : ''}`;
  else if (ev === 'goff') { change = `${at(e.date, e.time)} 휴강 → ${e.to === 'mk' ? '보강하기로 함' : e.to === 'dc' ? `휴강 할인 ${wonT(e.amt)} · 1회 마감` : '정한 것 취소'}`; if (!e.to) kind = '되돌림'; }
  else if (ev === 'gfz') { change = `${at(e.date, e.time)} 휴강 할인 ${wonT(e.amt)} ${e.to ? '돌려드림' : '돌려드림 취소'}`; if (!e.to) kind = '되돌림'; }
  else if (ev === 'gpayDel') { change = `결제 지움 · ${e.c}회`; kind = '되돌림'; }
  else if (ev === 'gmk') { change = `${e.nm ? e.nm + ' · ' : ''}${at(e.date, e.time)} 보강 ${e.to ? e.x ? '불참 · 1회 씀' : '참석 · 1회 차감' : '차감 되돌림'}`; if (!e.to) kind = '되돌림'; }
  else if (ev === 'gabs') { const N = { '': '참석', mk: '결석(보강 대기)', cut: '불참(1회 차감)' }; change = `${at(e.date, e.time)} ${N[e.from || '']} → ${N[e.to || '']}`; if (e.via === 'undo') kind = '되돌림'; }
  else if (ev === 'gbase') change = '남은 횟수 직접 고침';
  else if (ev === 'drop') change = `예정 레슨 ${e.n}건 빠짐`;
  else if (ev === 'mdel') change = '회원 삭제';
  else if (ev === 'split') { change = e.undo ? '나누기 되돌림' : `한 줄이던 회원을 ${e.n}명으로 나눔 · 남은 ${e.l1}회`; if (e.undo) kind = '되돌림'; }
  else if (ev === 'rn') { change = e.to ? `재등록 의사 · ${RN_LABEL[e.to] || e.to}${e.u ? ` (${md(e.u)}까지 더 기다림)` : ''}` : '재등록 의사 지움'; if (e.via === 'undo') kind = '되돌림'; }
  else if (ev === 'back') { change = e.undo ? '다시 이어가기 취소' : '종료한 회원 다시 이어가기'; if (e.undo) kind = '되돌림'; }
  // 동기화 (sync.js). 이름·전화번호는 기록에 없다
  else if (ev === 'sync') change = '다른 기기 내용과 합침';
  else if (ev === 'syncPick') { change = `동기화: ${e.pick || (e.side === 'mine' ? '이 기기' : '다른 기기')} 쪽 고름${e.del ? ' (삭제)' : ''}${e.dropped?.length ? ` · 고르지 않은 쪽 결제 ${e.dropped.length}건 (${e.dropped.map(p => `${md(p.date)} ${p.how || ''} ${Math.round(+p.amt || 0).toLocaleString('ko-KR')}원`.replace(/\s+/g, ' ')).join(', ')})` : ''}`; }
  else if (ev === 'import') change = '파일 불러오기';
  else if (ev === 'restore') change = '이전 상태 되살림';
  else change = ev;
  const left = e.l0 != null && e.l1 != null && e.l0 !== e.l1 ? `남은 ${e.l0} → ${e.l1}` : '';
  const via = ev === 'st' && e.via ? VIA_LABEL[e.via] || '' : (ev === 'drop' ? VIA_LABEL[e.via] || '' : '');
  return { when: `${md(ymd(d))} ${hm(d)}`, change, kind, left, via };
}
