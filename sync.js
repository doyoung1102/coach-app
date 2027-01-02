// 매치업 — 폰·PC 동기화: 합치기(병합)와 받기·올리기 판단 (docs/spec/sync.md)
// 화면·저장·네트워크 없이 순수 계산만 해요. 같은 입력이면 늘 같은 결과 (tests/sync.test.mjs).
// 원칙: 기록(hist)은 절대 잃지 않는다. 돈과 직결된 내용(같은 회원의 등록·결제·레슨 처리)이 양쪽에서 다르게 바뀌면
//       마음대로 고르지 않고 충돌로 돌려준다. 이름·전화번호를 console에 찍지 않는다.

import { leftRaw, startRenew, applyStatus, dropMr, cutMiss, autoStartFor, gPid, gLeft, isEnd, HELD, isGm, gCame, gmNames, gPend, gBooked } from './logic.js';
import { mergeCt, mergeAgain } from './again.js';
import { mergeAsks } from './ask.js';

// 데이터에 붙는 동기화 칸 (내용 비교에서 뺀다)
export const SYNC_KEYS = ['owner', 'dev', 'devName', 'savedAt', 'syncWhy'];
// 회원 등록 칸 (회원 묶음: 양쪽에서 다르게 바뀌면 충돌)
export const MONEY = ['total', 'base', 'carry', 'since', 'plan'];
const COLLS = ['members', 'lessons', 'payments', 'slots', 'groups', 'products', 'hist', 'gen'];

const clone = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
// 칸 순서와 관계없는 비교용 문자열 (undefined 칸은 없는 것으로 본다)
export function stable(x) {
  if (x === undefined) return 'undefined';
  if (x === null || typeof x !== 'object') return JSON.stringify(x);
  if (Array.isArray(x)) return '[' + x.map(v => v === undefined ? 'null' : stable(v)).join(',') + ']';
  return '{' + Object.keys(x).filter(k => x[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + stable(x[k])).join(',') + '}';
}
const eq = (a, b) => stable(a) === stable(b);
export const histKey = e => stable(e);

// 옛 형식 데이터(칸 없음, null)도 읽을 수 있게 목록 칸을 채운 복사본
export function norm(d) {
  const o = d && typeof d === 'object' ? clone(d) : {};
  for (const k of COLLS) if (!Array.isArray(o[k])) o[k] = [];
  return o;
}
const strip = d => { const o = { ...(d || {}) }; for (const k of SYNC_KEYS) delete o[k]; return o; };
// 동기화 칸을 빼고 내용이 같은가
export const sameContent = (a, b) => eq(strip(a), strip(b));
export const isEmptyData = d => !(d?.members?.length) && !(d?.lessons?.length);

// 기록 합집합: 같은 내용은 하나만, 시각(t) 순. 같은 시각이면 내용 순 (늘 같은 결과)
export function unionHist(...lists) {
  const seen = new Map();
  for (const l of lists) for (const e of (Array.isArray(l) ? l : [])) { if (!e || typeof e !== 'object') continue; const k = histKey(e); if (!seen.has(k)) seen.set(k, clone(e)); }
  return [...seen.entries()].sort(([ka, a], [kb, b]) => (+a.t || 0) - (+b.t || 0) || (ka < kb ? -1 : ka > kb ? 1 : 0)).map(([, e]) => e);
}

// 레슨 노트 합치기 (노트 하나씩). 노트에는 id가 없어 고정(pin)을 뺀 내용으로 짝을 맞추고, 같은 내용이 여러 개면 개수대로 센다
// 기준본에 있던 노트: 한쪽이 지웠으면 지우고, 고정·영상 지우기는 바꾼 쪽을 따른다. 새로 쓴 노트는 양쪽 다 남긴다
// 순서: 날짜순, 같은 날은 기준본에 있던 것 먼저. 이 기기·다른 기기를 바꿔 넣어도 결과가 같다
const noteTxt = n => stable([n.d ?? '', n.t || '', n.v || '']), noteId = n => stable([noteTxt(n), n.c?.p || '']);
export function mergeNotes(b, m, t) {
  if (eq(m, t)) return clone(m);
  if (b && eq(m, b)) return clone(t);
  if (b && eq(t, b)) return clone(m);
  const list = a => (Array.isArray(a) ? a : []).filter(n => n && typeof n === 'object'), base = list(b);
  const pair = side => {
    const rest = list(side), take = f => { const i = rest.findIndex(f); return i < 0 ? null : rest.splice(i, 1)[0]; };
    const got = base.map(n => take(x => noteId(x) === noteId(n)));
    base.forEach((n, i) => { if (!got[i] && n.c?.p) got[i] = take(x => !x.c?.p && noteTxt(x) === noteTxt(n)); });   // 영상만 지운 노트
    return { got, add: rest };
  };
  const M = pair(m), T = pair(t), out = [];
  base.forEach((n, i) => {
    const x = M.got[i], y = T.got[i]; if (!x || !y) return;
    const o = {};
    for (const k of idsOf(new Map(Object.entries(n)), new Map(Object.entries(x)), new Map(Object.entries(y)))) {
      const v = eq(y[k], n[k]) ? x[k] : eq(x[k], n[k]) ? y[k] : stable(x[k]) <= stable(y[k]) ? x[k] : y[k];
      if (v !== undefined) o[k] = clone(v);
    }
    out.push(o);
  });
  const [p, q] = stable(M.add) <= stable(T.add) ? [M.add, T.add] : [T.add, M.add], add = p.map(clone), left = [...add];
  for (const n of q) {
    const i = left.findIndex(x => noteId(x) === noteId(n));
    if (i < 0) add.push(clone(n)); else if (n.pin) left.splice(i, 1)[0].pin = true; else left.splice(i, 1);
  }
  const day = n => String(n.d ?? '');
  return [...out, ...add].map((n, i) => [n, i]).sort(([a, i], [z, j]) => day(a) < day(z) ? -1 : day(a) > day(z) ? 1 : i - j).map(([n]) => n);
}

// 결제 한 건을 칸별로 합친다. 같은 칸을 다르게 고쳤으면 null(묻는다). start: null과 칸 없음은 같게 본다
const REC_F = ['date', 'dueOn', 'how', 'amt', 'un'];
function mergePay(b, m, t) {
  const o = {};
  for (const k of new Set([...Object.keys(t), ...Object.keys(m), ...Object.keys(b)])) {
    const same = (x, y) => eq(x[k] ?? null, y[k] ?? null), v = same(m, t) ? (k in t ? t[k] : m[k]) : same(m, b) ? t[k] : same(t, b) ? m[k] : NaN;
    if (v !== v) return null; if (v !== undefined) o[k] = clone(v);
  }
  return o;
}
// 돈 기록만 바꾼 것인가 (횟수·등록분과 관계없음 → 다른 기기의 레슨 처리와 부딪치지 않는다)
const payCore = (p, o) => stable({ ...p, ...Object.fromEntries(REC_F.map(k => [k, undefined])), ...('start' in p && 'start' in o ? {} : { start: undefined, old: undefined }) });
const payDels = hist => { const s = new Set(); for (const e of hist) if (e.ev === 'payDel') s.add(e.pay); else if (e.ev === 'payBack') s.delete(e.pay); return s; };
// 2자 비교(기준본 없음)에서 지운 것을 기록으로 알아낸다
// lessons: 레슨 id → 지울 때 상태 (마지막 기록이 del/drop. 뒤에 undel이 있으면 살아 있음)
export function deletedByHist(hist) {
  const lessons = new Map(), members = new Set(), payments = new Set(), lessonAt = new Map();   // lessonAt: 레슨 id → 지운 시각
  const es = (hist || []).map((e, i) => [e, i]).sort(([a, i], [b, j]) => (+a.t || 0) - (+b.t || 0) || i - j);
  for (const [e] of es) {
    const ev = e.ev || 'st';
    if (ev === 'del') { lessons.set(e.lid, e.from); lessonAt.set(e.lid, +e.t || 0); }
    else if (ev === 'drop') for (const it of e.items || []) { lessons.set(it.lid, it.st); lessonAt.set(it.lid, +e.t || 0); }
    else if (ev === 'undel') { lessons.delete(e.lid); lessonAt.delete(e.lid); }
    else if (ev === 'mdel') members.add(e.mid);
    else if (['prepayUndo', 'gpayDel', 'payDel'].includes(ev) && e.pay) payments.add(e.pay);
    else if (ev === 'payBack') payments.delete(e.pay);
    else if (ev === 'renewUndo' && e.payRemoved && e.pay) payments.add(e.pay);
  }
  return { lessons, members, payments, lessonAt };
}

const byId = (arr, k = 'id') => new Map(arr.filter(x => x && x[k] != null).map(x => [x[k], x]));
const idsOf = (...maps) => { const s = []; const seen = new Set(); for (const m of maps) if (m) for (const k of m.keys()) if (!seen.has(k)) { seen.add(k); s.push(k); } return s; };
const ownerKey = l => l.mid ? 'm:' + l.mid : l.gid ? 'g:' + l.gid : null;
const procS = l => stable([l.status ?? null, l.why ?? null]);
// 그룹 휴강 답(l.gf, docs/spec/goff.md) 합치기: 반원마다 나중에 한 답, 확정은 한쪽만 했으면 그대로, 한쪽이 취소했으면 취소(그사이 돌려드린 것이 있으면 확정한 쪽), 둘 다 했으면 나중 것
function mergeGf(b, m, t) {
  const c = (+m.t || 0) >= (+t.t || 0) ? m : t, o = clone({ by: c.by, t: c.t, who: [...new Set([...m.who, ...t.who])], a: {} });
  for (const k of new Set([...Object.keys(m.a || {}), ...Object.keys(t.a || {})])) { const x = m.a?.[k], y = t.a?.[k]; o.a[k] = clone(!y || (x && (+x.t || 0) > (+y.t || 0)) ? x : y); }
  const d = m.done && t.done ? m.done > t.done ? m : t : (x => x && (!(b?.done && b.done === x.done) || Object.keys(x.z || {}).some(k => !b.z?.[k])) ? x : null)(m.done ? m : t.done ? t : null);
  if (d) { o.done = d.done; o.r = clone(d.r); const z = {}; for (const k of new Set([...Object.keys(m.z || {}), ...Object.keys(t.z || {})])) { const x = m.z?.[k], y = t.z?.[k]; if (x && y ? 1 : !b?.z?.[k]) z[k] = x || y; } if (Object.keys(z).length) o.z = z; }
  return o;
}
const proc = l => l.here ? stable([procS(l), [...l.here].sort()]) : procS(l);   // here: 그룹 보강에 온 사람 (차감되는 사람)
const isPlan = l => !l.status || l.status === 'plan';

// ---------- 합치기 ----------
// base: 기준본(없으면 null → 2자 비교), mine: 이 기기 쪽, theirs: 다른 기기 쪽(서버)
// opts: { owner, dev, devName } 합친 결과에 적을 주인 계정·이 기기
// 돌려주는 값: { data, conflicts, notes, mine, theirs } — conflicts가 있으면 data는 아직 올릴 수 없는 상태(충돌 항목은 다른 기기 쪽으로 채워 둠)
export function merge(base, mine, theirs, opts = {}) {
  const two = !base;
  const B = two ? null : norm(base), M = norm(mine), T = norm(theirs);
  // 선결제에 나중에 적은 상품 횟수(c)는 충돌거리가 아니다: 한쪽에만 있으면 다른 쪽과 기준본에도 적고 견준다
  { const pm = byId(M.payments), pt = byId(T.payments), pb = byId(B?.payments || []);
    for (const [id, a] of pm) { const t = pt.get(id), c = a.c ?? t?.c; if (t && c != null) for (const p of [a, t, pb.get(id)]) if (p && p.c == null) p.c = c; } }
  // 한쪽에서 시작일을 미뤘다 되돌리면 같은 날 레슨이 새 id로 다시 생긴다. 다른 쪽이 그날 레슨(옛 id)을 처리했거나 옮겼으면
  // 둘은 같은 레슨이므로 옛 id로 맞춘 뒤 견준다 (같은 고정 시간 + 원래 날짜). 안 맞추면 진행과 예정이 함께 남아 두 번 차감된다
  { const bl = byId(B?.lessons || []), home = l => l.slotId && l.slotId + '|' + (l.moved?.date || l.date);
    for (const [O, X] of [[M, T], [T, M]]) {
      const oL = byId(O.lessons), xL = byId(X.lessons), re = new Map(), old = new Map();
      for (const x of X.lessons) if (home(x) && !oL.has(x.id) && (B ? bl.has(x.id) && !eq(x, bl.get(x.id)) : !isPlan(x) || x.moved)) old.set(home(x), x.id);
      for (const n of O.lessons) if (home(n) && !xL.has(n.id) && !bl.has(n.id) && old.has(home(n))) { re.set(n.id, old.get(home(n))); old.delete(home(n)); }
      if (re.size) for (const l of O.lessons) for (const k of ['id', 'ref', 'mkId']) if (re.has(l[k])) l[k] = re.get(l[k]);
    } }
  // 두 기기에서 같은 회원(반)의 같은 요일·시간을 각각 새로 넣었으면 하나로 맞춘다. 안 맞추면 고정 시간과 레슨이 두 벌이 되어 두 번 차감된다
  { const bs = byId(B?.slots || []), k = s => [s.mid || '', s.gid || '', s.day, s.time].join('|'), ms = byId(M.slots), ts = byId(T.slots), tn = new Map(T.slots.filter(s => !bs.has(s.id) && !ms.has(s.id)).map(s => [k(s), s]));
    for (const s of M.slots) { const t = !bs.has(s.id) && !ts.has(s.id) && tn.get(k(s)); if (!t) continue; tn.delete(k(s));
      const id = String(s.id) < String(t.id) ? s.id : t.id; for (const [X, old] of [[M, s.id], [T, t.id]]) if (old !== id) for (const l of X.lessons) if (l.slotId === old) l.slotId = id; s.id = t.id = id; } }
  const notes = [], conf = new Map();
  const sm = +M.savedAt || 0, st = +T.savedAt || 0;
  const lww = (mv, tv) => sm > st ? mv : st > sm ? tv : (stable(mv) >= stable(tv) ? mv : tv);
  const addConf = (key, type, lid) => {
    if (!key) return;
    const [kind, id] = [key[0], key.slice(2)];
    const c = conf.get(key) || { key, kind, id, type: 'edit', lids: [] };
    if (type === 'del') c.type = 'del';
    if (lid && !c.lids.includes(lid)) c.lids.push(lid);
    conf.set(key, c);
  };
  // 칸 하나 3자 비교. 양쪽 다 다르게 바꿨으면 savedAt 나중 쪽
  const field = (bv, mv, tv) => eq(mv, tv) ? mv : (B && eq(mv, bv)) ? tv : (B && eq(tv, bv)) ? mv : lww(mv, tv);
  const fieldsOf = (b, m, t, skip = []) => {
    const out = {};
    for (const k of idsOf(new Map(Object.entries(b || {})), new Map(Object.entries(m)), new Map(Object.entries(t)))) {
      if (skip.includes(k)) continue;
      const v = field(b?.[k], m[k], t[k]);
      if (v !== undefined) out[k] = clone(v);
    }
    return out;
  };

  // 기록: 합집합 (지우지 않음)
  const hist = unionHist(B?.hist, M.hist, T.hist);
  const dead = two ? deletedByHist(hist) : null;
  const cutIds = new Set(hist.filter(e => e.ev === 'drop' && e.via === 'since').flatMap(e => (e.items || []).map(x => x.lid)));   // 시작일을 바꾸며 빠진 정규 레슨
  const lastSt = new Map();                          // 레슨 id → 마지막 상태 변경 기록
  for (const e of hist) if ((e.ev || 'st') === 'st' && e.lid) lastSt.set(e.lid, e);

  // ----- 레슨: 양쪽에서 새로 생긴 같은 고정 시간·같은 날 레슨은 하나로 (autoGen 중복) -----
  const bL = byId(B?.lessons || []);
  const mIds = new Set(M.lessons.map(l => l.id)), tIds = new Set(T.lessons.map(l => l.id));
  const fresh = (l, other) => !bL.has(l.id) && !other.has(l.id) && !(dead && dead.lessons.has(l.id)) && l.slotId && !l.moved;
  const tFresh = new Map();
  for (const l of [...T.lessons].sort((a, b) => String(a.id) < String(b.id) ? -1 : 1)) if (fresh(l, mIds)) { const k = l.slotId + '|' + l.date; tFresh.set(k, [...(tFresh.get(k) || []), l]); }
  const remap = new Map();
  for (const l of [...M.lessons].sort((a, b) => String(a.id) < String(b.id) ? -1 : 1)) {
    if (!fresh(l, tIds)) continue;
    const arr = tFresh.get(l.slotId + '|' + l.date); if (!arr?.length) continue;
    const lt = arr.shift();
    if (!isPlan(l) && isPlan(lt)) remap.set(lt.id, l.id);   // 이 기기에서만 처리 → 처리한 레슨을 남김
    else remap.set(l.id, lt.id);                             // 그 밖에는 다른 기기 쪽 id
  }
  if (remap.size) for (const S of [M, T]) for (const l of S.lessons) {
    if (remap.has(l.id)) l.id = remap.get(l.id);
    if (l.ref && remap.has(l.ref)) l.ref = remap.get(l.ref);
    if (l.mkId && remap.has(l.mkId)) l.mkId = remap.get(l.mkId);
  }
  if (remap.size) notes.push({ code: 'dedup', n: remap.size });
  // 두 기기에서 같은 휴강의 보강을 각각 같은 날·같은 시간에 잡았으면 하나로 (다른 시간이면 아래 "보강 두 벌"에서 정리)
  { const mk = (S, o) => S.lessons.filter(l => ((l.kind === 'makeup' && l.ref) || isGm(l)) && !bL.has(l.id) && !o.has(l.id) && !(dead && dead.lessons.has(l.id))), k = l => [isGm(l) ? 'g' + l.gid + [...l.who].sort() : l.ref, l.date, l.time].join('|');
    const mi = new Set(M.lessons.map(l => l.id)), ti = new Set(T.lessons.map(l => l.id)), tm = new Map(mk(T, mi).map(l => [k(l), l])), re = new Map();
    for (const l of mk(M, ti)) { const t = tm.get(k(l)); if (t) { tm.delete(k(l)); const id = String(l.id) < String(t.id) ? l.id : t.id; re.set(l.id, id); re.set(t.id, id); } }
    if (re.size) for (const S of [M, T]) for (const l of S.lessons) for (const f of ['id', 'ref', 'mkId']) if (re.has(l[f])) l[f] = re.get(l[f]); }

  const mL = byId(M.lessons), tL = byId(T.lessons);
  const mP = byId(M.payments), tP = byId(T.payments), bP = byId(B?.payments || []);
  const mMem = byId(M.members), tMem = byId(T.members), bMem = byId(B?.members || []);

  // 기준본에서 이 쪽이 바꾼 회원 (회원 기록, 결제, 레슨 처리) — 다른 쪽이 회원을 지웠을 때 충돌 판단용
  const touched = S => {
    const out = new Set(); if (!B) return out;
    const sMem = byId(S.members), sP = byId(S.payments), sL = byId(S.lessons);
    for (const [id, m] of sMem) if (bMem.has(id) && !eq(m, bMem.get(id))) out.add(id);
    for (const id of idsOf(sP, bP)) { const p = sP.get(id), b = bP.get(id); if (!eq(p, b)) out.add((p || b).mid); }
    for (const [id, l] of sL) { const b = bL.get(id); if (l.mid && (b ? proc(b) !== proc(l) : !isPlan(l))) out.add(l.mid); }
    return out;
  };
  const touchM = touched(M), touchT = touched(T);
  // 이 회원을 한쪽에서만 새로 "다시 이어가기" 했는지 (기록 back)
  const newBack = id => { const h = S => (S?.hist || []).filter(e => e.ev === 'back' && e.mid === id).map(histKey), a = h(M), b = h(T), o = new Set(h(B)); return a.some(k => !o.has(k) && !b.includes(k)) || b.some(k => !o.has(k) && !a.includes(k)); };
  // 2자 비교: 회원마다 한쪽 기록이 다른 쪽 기록을 모두 포함하면(다른 쪽이 모르는 기록이 없음) 그쪽이 그 회원의 최신
  const lead = new Map();
  if (two) {
    const hk = S => { const o = new Map(); for (const e of S.hist) if (e && e.mid) { if (!o.has(e.mid)) o.set(e.mid, new Set()); o.get(e.mid).add(histKey(e)); } return o; };
    const hm = hk(M), ht = hk(T), sub = (a, b) => [...a].every(k => b.has(k));
    for (const id of new Set([...hm.keys(), ...ht.keys()])) {
      const a = hm.get(id) || new Set(), b = ht.get(id) || new Set();
      if (a.size === b.size) continue;
      if (sub(b, a)) lead.set(id, 'mine'); else if (sub(a, b)) lead.set(id, 'theirs');
    }
  }

  // ----- 레슨 -----
  const lessons = [], won = new Map();             // won: 기준본 없이 처리 칸을 한쪽으로 정한 레슨 → 그쪽
  for (const id of idsOf(tL, mL, bL)) {
    const b = bL.get(id), m = mL.get(id), t = tL.get(id);
    if (!m && !t) continue;                           // 양쪽 다 지움 → 지운 상태로
    if (m && t) {
      if (eq(m, t)) { lessons.push(clone(m)); continue; }
      let side;                                       // 처리 칸을 가져올 쪽
      if (b) {
        const mC = proc(m) !== proc(b), tC = proc(t) !== proc(b);
        if (mC && tC && proc(m) !== proc(t)) { side = 'theirs'; addConf(ownerKey(t), 'edit', id); }
        else side = mC && tC ? 'both' : mC ? 'mine' : tC ? 'theirs' : 'none';
        const zN = x => x.gf && Object.keys(x.gf.z || {}).some(k => !b.gf?.z?.[k]);   // 한쪽은 휴강 할인을 돌려드리고 다른 쪽은 휴강을 되돌림 → 묻는다
        if (b.status === 'off' && ((zN(m) && t.status !== 'off') || (zN(t) && m.status !== 'off'))) addConf(ownerKey(t), 'edit', id);
        // 한쪽은 레슨을 옮기고 다른 쪽은 재등록으로 그 레슨의 등록분(pre)을 정함 → 날짜에 따라 차감 등록분이 달라지므로 묻는다
        const when = x => stable([x.date, x.time]);
        const mD = when(m) !== when(b), tD = when(t) !== when(b), mPre = !!m.pre !== !!b.pre, tPre = !!t.pre !== !!b.pre;
        if (m.mid && ((mD && tPre && !mPre) || (tD && mPre && !tPre)) && !isPlan(mD ? t : m)) addConf(ownerKey(t), 'edit', id);
      } else {
        const ls = lastSt.get(id), to = ls && stable([ls.to ?? null, ls.tw ?? null]);
        if (proc(m) === proc(t)) side = 'both';
        // 기준본 없음: 기록의 마지막 상태 변경이 한쪽 상태에서 다른 쪽 상태로 간 것이면 그 변경이 나중 (오래된 "진행"이 "되돌림"을 이기지 않게)
        else if (ls && to === procS(t) && proc(m) !== proc(t) && m.status !== t.status && (m.status ?? null) === (ls.from ?? null)) side = 'theirs';
        else if (ls && to === procS(m) && m.status !== t.status && (t.status ?? null) === (ls.from ?? null)) side = 'mine';
        else if (isPlan(m)) side = 'theirs';
        else if (isPlan(t)) side = 'mine';
        else { side = 'theirs'; addConf(ownerKey(t), 'edit', id); }
        if (side === 'mine' || side === 'theirs') won.set(id, side);
      }
      const out = fieldsOf(b, m, t, ['status', 'why', 'at', 'here', 'gx', 'chg']);
      const src = side === 'mine' ? m : side === 'theirs' ? t : side === 'both' ? t : (b || t);
      for (const k of ['status', 'why', 'here', 'gx', 'chg']) if (src[k] !== undefined) out[k] = src[k];
      if (src.mr && (side === 'mine' || side === 'theirs')) out.mr = clone(src.mr); if (out.status !== 'miss') dropMr(out);
      if (out.status !== 'off') delete out.gf; else if (m.gf && t.gf && !eq(m.gf, t.gf)) out.gf = mergeGf(b?.status === 'off' ? b.gf : null, m.gf, t.gf);   // 그룹 휴강 답
      if (out.status !== 'off') delete out.of;       // 휴강 답 (rule.js): 휴강이 아니면 떼고, 양쪽에서 답을 적었으면 나중 것
      else if (m.of && t.of && !eq(m.of, b?.of) && !eq(t.of, b?.of)) out.of = clone(!m.of.w !== !t.of.w ? (m.of.w ? m.of : t.of) : (+m.of.wt || 0) > (+t.of.wt || 0) ? m.of : t.of);   // 회원 사정 표시는 휴강을 정한 쪽을 따른다
      const at = side === 'both' ? [m.at, t.at].filter(x => x != null).sort((x, y) => x - y)[0] : side === 'none' ? field(b?.at, m.at, t.at) : src.at;
      if (at != null) out.at = at;
      lessons.push(out);
      continue;
    }
    const x = m || t, side = m ? 'mine' : 'theirs';
    if (b) {                                          // 다른 쪽이 지움
      if (eq(x, b)) continue;
      if (isPlan(x) && x.moved && !b.moved && cutIds.has(id)) { lessons.push(clone(x)); continue; }   // 따로 옮긴 레슨은 시작일을 바꿔도 그대로
      if ((x.status !== b.status || (isGm(x) && proc(x) !== proc(b))) && !isPlan(x)) { lessons.push(clone(x)); notes.push({ code: 'keptDeleted', gm: isGm(x) || undefined, side, lid: x.id, mid: x.mid, gid: x.gid, date: x.date, time: x.time, status: x.status }); }
      continue;
    }
    if (dead && dead.lessons.has(id)) {               // 2자 비교: 기록상 지운 레슨
      const was = dead.lessons.get(id), ls = lastSt.get(id);
      if (isPlan(x) || x.status === was) continue;   // 지울 때 상태 그대로면 부활하지 않음
      // 지운 뒤에 다른 기기에서 처리한 기록이 있을 때만 남긴다 (지우기 전의 옛 처리 상태가 되살아나 한 번 더 차감되지 않게)
      // 지운 쪽이 처리한 줄 모르고 예정인 채로 지운 것이면 시각과 상관없이 남긴다 (되돌린 적이 있으면 마지막 기록이 예정이라 안 남는다)
      const unseen = (!was || was === 'plan') && ls?.to === x.status;
      if (!unseen && (!ls || (+ls.t || 0) <= dead.lessonAt.get(id) || ls.to !== x.status)) continue;
      lessons.push(clone(x)); notes.push({ code: 'keptDeleted', side, lid: x.id, mid: x.mid, gid: x.gid, date: x.date, time: x.time, status: x.status });
      continue;
    }
    lessons.push(clone(x));                           // 한쪽에서 새로 생김
  }

  // ----- 보강 두 벌: 같은 휴강의 보강을 두 기기에서 다른 시간에 잡음 → 하나만 남기고 알린다 (둘 다 처리했으면 둘 다 남긴다) -----
  { const ls = byId(lessons), by = new Map(); for (const l of lessons) if (l.kind === 'makeup' && l.ref && !bL.has(l.id) && mL.has(l.id) !== tL.has(l.id)) by.set(l.ref, [...(by.get(l.ref) || []), l]);
    for (const [ref, a] of by) { if (a.length < 2) continue; const w = ls.get(ref), keep = a.find(l => !isPlan(l)) || a.find(l => l.id === w?.mkId) || a[0];
      const cut = a.filter(l => l !== keep && isPlan(l)); if (!cut.length) continue;
      for (const l of cut) { lessons.splice(lessons.indexOf(l), 1); notes.push({ code: 'mk2', mid: l.mid, date: keep.date, time: keep.time, d2: l.date, t2: l.time }); } if (w) w.mkId = keep.id; } }

  // ----- 결제 -----
  // 그룹 결제는 회원처럼 묻는 칸이 없으므로 나중에 고친 쪽을 남기고 알린다. 한쪽은 고치고 한쪽은 지웠으면 고친 결제를 남긴다 (돈 기록은 말없이 버리지 않는다)
  const payments = [], edits = X => { const e = new Map(); for (const h of X.hist) if (h.ev === 'payEdit' && h.gid) (e.get(h.pay) || e.set(h.pay, new Map()).get(h.pay)).set(histKey(h), +h.t || 0); return e; };
  const eM = edits(M), eT = edits(T), only = (a, b, id) => [...(a.get(id) || new Map())].filter(([k]) => !b.get(id)?.has(k)).map(([, t]) => t);   // 다른 쪽이 모르는 고침의 시각
  const keepG = (x, id) => { payments.push(clone(x)); const d = hist.filter(h => h.ev === 'gpayDel' && h.pay === id).map(h => +h.t || 0); hist.push({ t: Math.max(0, ...d) + 1, ev: 'payBack', gid: x.gid, pid: x.pid, pay: id, how: x.how, amt: x.amt, on: x.date }); notes.push({ code: 'gpayK', gid: x.gid, name: x.name, date: x.date }); };
  for (const id of idsOf(tP, mP, bP)) {
    const b = bP.get(id), m = mP.get(id), t = tP.get(id);
    if (!m && !t) continue;
    if (m && t) {
      if (eq(m, t)) payments.push(clone(m));
      else if (b && eq(m, b)) payments.push(clone(t));
      else if (b && eq(t, b)) payments.push(clone(m));
      else if (t.gid && !(b && mergePay(b, m, t))) {
        const a = only(eM, eT, id), z = only(eT, eM, id), am = Math.max(0, ...a), zt = Math.max(0, ...z);
        payments.push(clone(am > zt || (am === zt && stable(m) < stable(t)) ? m : t)); if (b || (a.length && z.length)) notes.push({ code: 'gpayE', gid: t.gid, name: t.name, date: t.date });
      }
      else { const x = b && mergePay(b, m, t); payments.push(x || clone(t)); if (!x) addConf(t.mid ? 'm:' + t.mid : null, 'edit'); }
      // 칸 없는 옛 선결제를 한쪽에서 고치며 "안 씀"으로 적었는데 다른 쪽은 그사이 새 등록분을 시작했으면, 그쪽 판단(이미 지난 선결제)을 따른다
      const o = payments.at(-1); if (o.next && o.start === null && !(b && 'start' in b)) for (const [X, p] of [[M, m], [T, t]]) { const w = 'start' in p ? null : X.members.find(k => k.id === p.mid); if (w && p.date < (w.since || '0')) { o.start = p.date; o.old = true; } }
      continue;
    }
    const x = m || t;
    if (b) {
      if (eq(x, b)) continue;                         // 다른 쪽이 지움(되돌림) → 부활 안 함
      if (x.gid) { keepG(x, id); continue; }
      addConf(x.mid ? 'm:' + x.mid : null, 'edit');   // 지움 vs 바꿈 → 그 회원 충돌
      if (t) payments.push(clone(t));
      continue;
    }
    if (dead && dead.payments.has(id)) { if (x.gid && only(m ? eM : eT, m ? eT : eM, id).length) keepG(x, id); continue; }
    payments.push(clone(x));
  }

  // 두 기기에서 같은 반원의 결제를 따로 적었으면 둘 다 남기고 알린다 (돈 기록은 말없이 버리지 않는다. 한 번만 받았으면 코치가 하나를 지운다)
  { const neu = (X, o) => X.payments.filter(p => p.gid && !bP.has(p.id) && !o.has(p.id) && !(dead && dead.payments.has(p.id)));
    const k = p => p.gid + '|' + p.pid, th = new Set(neu(T, mP).map(k));
    for (const p of neu(M, tP)) if (th.has(k(p))) { th.delete(k(p)); notes.push({ code: 'gpay2', gid: p.gid, name: p.name }); } }

  // ----- 회원 -----
  const members = [];
  const money = x => MONEY.map(k => x[k] ?? null);
  for (const id of idsOf(tMem, mMem, bMem)) {
    const b = bMem.get(id), m = mMem.get(id), t = tMem.get(id);
    if (!m && !t) continue;
    if (m && t) {
      if (eq(m, t)) { members.push(clone(m)); continue; }
      let mside;
      if (b) {
        const mC = !eq(money(m), money(b)), tC = !eq(money(t), money(b));
        if (mC && tC && !eq(money(m), money(t))) { mside = t; addConf('m:' + id, 'edit'); }
        else mside = mC ? m : tC ? t : m;
      } else {
        if (eq(money(m), money(t))) mside = m;
        else if (lead.has(id)) mside = lead.get(id) === 'mine' ? m : t;   // 기록상 한쪽이 최신
        else { mside = t; addConf('m:' + id, 'edit'); }
      }
      const out = fieldsOf(b, m, t, [...MONEY, 'notes']);
      if (m.notes || t.notes) out.notes = mergeNotes(b ? b.notes || [] : null, m.notes || [], t.notes || []);
      const both = k => m[k] && t[k] && !eq(m[k], t[k]) && !eq(m[k], b?.[k]) && !eq(t[k], b?.[k]);   // 이전 회원 연락 표시·동의는 한쪽을 버리지 않고 합친다
      if (both('ct')) out.ct = mergeCt(m.ct, t.ct); if (both('again')) out.again = mergeAgain(m.again, t.again);
      if (!b && !!m.rn !== !!t.rn) out.rn = clone(m.rn || t.rn);   // 기준본이 없으면 재등록 답이 있는 쪽을 남긴다 (옛 등록분의 답은 쓰이지 않음)
      if (!b && lead.has(id) && isEnd(m) !== isEnd(t)) {   // 기준본이 없어도 종료·이어가기가 기록에 있으면 그쪽을 따른다
        const x = lead.get(id) === 'mine' ? m : t; if (isEnd(x) || newBack(id)) for (const k of ['rest', 'endAt', 'ct', 'keepTo']) if (x[k] === undefined) delete out[k]; else out[k] = clone(x[k]);
      }
      for (const k of MONEY) if (mside[k] !== undefined) out[k] = clone(mside[k]);
      for (const k of Object.keys(out)) if (!MONEY.includes(k) && !['notes', 'ct', 'again'].includes(k) && !eq(m[k], t[k]) && (!b || (!eq(m[k], b[k]) && !eq(t[k], b[k])))) notes.push({ code: 'lww', mid: id, field: k });
      members.push(out);
      continue;
    }
    const x = m || t, side = m ? 'mine' : 'theirs';
    if (b) {                                          // 다른 쪽이 회원을 지움
      const otherTouched = (side === 'mine' ? touchM : touchT).has(id) || !eq(x, b);
      if (!otherTouched) continue;
      addConf('m:' + id, 'del');
      if (t) members.push(clone(t));
      continue;
    }
    if (dead && dead.members.has(id)) continue;
    members.push(clone(x));
  }
  // ----- 회원 묶음 보충 규칙 (코치님 결정 6) -----
  // (가) 양쪽 모두 기준본에 없던 결제를 새로 만들었거나, (나) 한쪽이 등록 칸이나 결제를 바꾸고 다른 쪽이 그 회원의 레슨 상태나 결제를 바꿨으면
  // 겉보기에 겹치지 않아도 그 회원을 충돌로 묶는다. 단 양쪽 결과가 똑같으면 충돌이 아니다
  const chg = {}, keptL = new Set(lessons.map(l => l.id));
  for (const [S, k] of [[M, 'mine'], [T, 'theirs']]) {
    const c = chg[k] = { money: new Set(), act: new Set(), newPay: new Set() }, O = k === 'mine' ? T : M;
    const sP = byId(S.payments), oP = byId(O.payments), sMem = byId(S.members), sL = byId(S.lessons), oL = byId(O.lessons);
    if (B) {
      const dels = payDels(S.hist);
      // 양쪽이 똑같이 바꾼 것은 "바꿈"으로 세지 않는다 (가짜 충돌 방지)
      const oMem = byId(O.members);
      for (const [id, x] of sMem) { const b = bMem.get(id), o = oMem.get(id); if (b && !eq(money(x), money(b)) && !(o && eq(money(x), money(o)))) c.money.add(id); }
      for (const id of idsOf(sP, bP)) {
        const p = sP.get(id), b = bP.get(id); if (eq(p, b) || eq(p, oP.get(id))) continue;
        const mid = (p || b).mid; if (!mid) continue;
        if (p && b ? payCore(p, b) === payCore(b, p) : p ? p.add : dels.has(id)) { if (!b) c.newPay.add(mid); continue; }
        c.money.add(mid); c.act.add(mid); if (p && !b) c.newPay.add(mid);
      }
      for (const id of idsOf(sL, bL)) {
        const l = sL.get(id), b = bL.get(id), x = l || b, o = oL.get(id); if (!x.mid) continue;
        if (l && o ? proc(l) === proc(o) : !l && !o) continue;
        if (l && b ? proc(l) !== proc(b) : !isPlan(x)) c.act.add(x.mid);
      }
    } else {
      for (const [id, p] of sP) if (p.mid && !oP.has(id) && !dead.payments.has(id)) { c.money.add(p.mid); c.act.add(p.mid); c.newPay.add(p.mid); }
      for (const [id, l] of sL) {
        if (!l.mid) continue;
        const o = oL.get(id);
        if (!o) { if (!isPlan(l) && keptL.has(id)) c.act.add(l.mid); continue; }   // 합친 결과에 남은 한쪽 처리 레슨만
        if (proc(o) !== proc(l) && won.get(id) === k) c.act.add(l.mid);
      }
    }
  }
  // 한쪽은 종료, 다른 쪽은 재등록·결제 → 묻는다 (결제한 회원이 말없이 종료되지 않게)
  for (const [X, O, k] of [[mMem, tMem, 'theirs'], [tMem, mMem, 'mine']]) for (const [id, x] of X) {
    const o = O.get(id), b = bMem.get(id); if (!o || isEnd(o)) continue;
    const sl = S => S.slots.filter(s => s.mid === id).map(s => [s.day, s.time, +s.dur || 30].join('|')).sort().join(), diff = sl(M) !== sl(T);
    // 기준본에서 종료였던 회원을 양쪽에서 서로 다른 시간으로 이어갔거나, 기준본 없이 한쪽만 종료여도 묻는다 (안 물으면 매주 두 번씩 잡힌다)
    if (b ? (isEnd(x) ? !isEnd(b) && chg[k].money.has(id) : isEnd(b) && diff) : isEnd(x) && (diff || !lead.has(id))) { addConf('m:' + id, 'edit'); conf.get('m:' + id).end = true; }
  }
  const bundle = (S, mid) => stable({ m: (S.members.find(x => x.id === mid) || null) && money(S.members.find(x => x.id === mid)), p: S.payments.filter(x => x.mid === mid).sort((a, b) => String(a.id) < String(b.id) ? -1 : 1), l: S.lessons.filter(x => x.mid === mid).map(x => [x.id, proc(x)]).sort() });
  for (const mid of [...new Set([...chg.mine.money, ...chg.theirs.money, ...chg.mine.newPay])].sort()) {
    if (conf.has('m:' + mid) || (!mMem.has(mid) && !tMem.has(mid)) || lead.has(mid)) continue;
    const a = chg.mine, b = chg.theirs;
    const hit = (a.newPay.has(mid) && b.newPay.has(mid)) || (a.money.has(mid) && b.act.has(mid)) || (b.money.has(mid) && a.act.has(mid));
    if (!hit || bundle(M, mid) === bundle(T, mid)) continue;
    // 코치님 결정 7: 한쪽은 재등록·선결제만, 다른 쪽은 그 회원 레슨 처리만 → 기록 순서대로 다시 계산 (묻지 않음)
    const rp = B && replayMember({ B, M, T, mid, lessons, products: [...B.products, ...M.products, ...T.products] });
    if (!rp) { addConf('m:' + mid, 'edit'); continue; }
    const mi = members.findIndex(x => x.id === mid);
    if (mi >= 0) { const o = members[mi]; for (const k of [...MONEY, 'due', 'dueOn']) { if (rp.member[k] !== undefined) o[k] = clone(rp.member[k]); else delete o[k]; } }
    for (let i = payments.length - 1; i >= 0; i--) if (payments[i].mid === mid) payments.splice(i, 1);
    payments.push(...rp.payments.map(clone));
    const rl = byId(rp.lessons);
    for (const l of lessons) if (l.mid === mid && rl.has(l.id)) { const x = rl.get(l.id); for (const k of RP_FIELDS) { if (x[k] !== undefined) l[k] = clone(x[k]); else delete l[k]; } if (l.status !== 'off') delete l.of; }
    notes.push({ code: 'replay', mid, left: mi >= 0 ? leftRaw({ lessons }, members[mi]) : null });
  }

  // ----- 고정 시간 -----
  const slots = [];
  const mS = byId(M.slots), tS = byId(T.slots), bS = byId(B?.slots || []), goneS = new Set();
  const cutS = new Set(two ? hist.filter(e => e.ev === 'drop' && e.via === 'slot').flatMap(e => (e.items || []).map(x => x.lid)).filter(id => dead.lessons.has(id)) : []);
  for (const id of idsOf(tS, mS, bS)) {
    const b = bS.get(id), m = mS.get(id), t = tS.get(id);
    if (!m && !t) continue;
    if (m && t) {
      if (eq(m, t)) { slots.push(clone(m)); continue; }
      const v = b ? fieldsOf(b, m, t, ['skip']) : clone(lww(m, t));   // 칸별로
      const skip = [...new Set([...(m.skip || []), ...(t.skip || [])])].sort();
      if (skip.length) v.skip = skip;
      slots.push(v); continue;
    }
    const x = m || t;
    // 한쪽이 지움: 다른 쪽에서 레슨을 옮겨 건너뛸 날(skip)만 바뀐 것은 고친 것으로 보지 않는다 (지운 옛 시간이 살아나 매주 두 번 잡히지 않게)
    if (b) { if (!eq({ ...x, skip: 0 }, { ...b, skip: 0 })) slots.push(clone(x)); else goneS.add(id); continue; }
    if (two && (m ? M : T).lessons.some(l => l.slotId === id && cutS.has(l.id))) { goneS.add(id); continue; }   // 기준본이 없어도 고정 시간을 지운 기록이 있으면 지운 쪽을 따른다
    if (two && !notes.some(n => n.code === 'slotsUnion')) notes.push({ code: 'slotsUnion' });
    slots.push(clone(x));
  }

  // 지운 고정 시간으로 다른 쪽이 새로 만들어 둔 예정 레슨도 뺀다
  for (let i = lessons.length - 1; i >= 0; i--) if (isPlan(lessons[i]) && goneS.has(lessons[i].slotId) && !bL.has(lessons[i].id)) lessons.splice(i, 1);

  // 양쪽에서 각각 만든 같은 고정 시간: 한쪽이 옮기거나 빼 둔 날(skip)에 다른 쪽이 만들어 둔 정규 예정은 뺀다
  { const out = (l, own, oS) => isPlan(l) && !l.moved && l.slotId && l.kind !== 'makeup' && !bL.has(l.id) && !own.has(l.id) && oS.get(l.slotId)?.skip?.includes(l.date) && !bS.get(l.slotId)?.skip?.includes(l.date);
    for (let i = lessons.length - 1; i >= 0; i--) if (out(lessons[i], tL, tS) || out(lessons[i], mL, mS)) lessons.splice(i, 1); }

  // 한쪽이라도 새로 이어갔는데 합친 고정 시간이 양쪽 어느 것과도 다르면 묻는다 (옛 시간과 새 시간이 섞여 매주 두 번씩 잡히지 않게)
  { const sk = (a, id) => a.filter(s => s.mid === id).map(s => [s.day, s.time, +s.dur || 30].join('|')).sort().join();
    for (const x of members) { const id = x.id, c = conf.get('m:' + id); if (c?.type === 'del' || c?.end || !mMem.has(id) || !tMem.has(id) || !newBack(id)) continue;
      const k = sk(slots, id); if (k === sk(M.slots, id) || k === sk(T.slots, id)) continue;
      if (isEnd(x)) {                                // 종료한 회원은 앞날 레슨이 없으니 묻지 않고, 마지막으로 이어갔던 쪽의 시간으로 둔다
        const at = S => Math.max(0, ...S.hist.filter(e => e.ev === 'back' && e.mid === id).map(e => +e.t || 0)), X = at(M) > at(T) ? M : T;
        for (let i = slots.length - 1; i >= 0; i--) if (slots[i].mid === id) slots.splice(i, 1); slots.push(...X.slots.filter(s => s.mid === id).map(clone));
        // 빼낸 고정 시간으로 다른 쪽이 새로 만들어 둔 예정 레슨도 뺀다 (종료한 회원에게 고정 시간 없는 예정이 남지 않게)
        // 이미 지난 날짜의 처리 안 한 레슨은 실제로 한 것일 수 있어 남긴다 (날짜는 마지막으로 저장한 때)
        const now = new Date(Math.max(+M.savedAt || 0, +T.savedAt || 0)), day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
        const kept = new Set(slots.map(s => s.id)); for (let i = lessons.length - 1; i >= 0; i--) { const l = lessons[i]; if (l.mid === id && isPlan(l) && l.slotId && l.date > day && !kept.has(l.slotId) && !bL.has(l.id)) lessons.splice(i, 1); }
      } else { addConf('m:' + id, 'edit'); conf.get('m:' + id).end = true; } } }

  // 양쪽에서 같은 회원(반)의 고정 시간을 서로 다르게 바꿨으면 묻는다: 같은 옛 시간을 둘 다 지우고 각각 새로 넣었거나, 같은 요일에 각각 새로 넣었을 때
  { const own = s => s.mid ? 'm:' + s.mid : s.gid ? 'g:' + s.gid : null, by = f => { const o = new Map(); for (const s of slots) if (own(s) && f(s)) o.set(own(s), [...(o.get(own(s)) || []), s]); return o; };
    const mN = by(s => mS.has(s.id) && !tS.has(s.id) && !bS.has(s.id)), tN = by(s => tS.has(s.id) && !mS.has(s.id) && !bS.has(s.id)), mem = byId(members);
    for (const [k, a] of mN) { const b = tN.get(k), c = conf.get(k); if (!b || c?.end || c?.type === 'del') continue;
      const both = [...bS.values()].some(s => own(s) === k && !mS.has(s.id) && !tS.has(s.id));
      if (!two && !both && !a.some(x => b.some(y => x.day === y.day))) continue;
      const m = k[0] === 'm' && mem.get(k.slice(2)); if (k[0] === 'm' && !m) continue;
      if (m && isEnd(m)) { const cut = sm > st ? b : a; for (const s of cut) slots.splice(slots.indexOf(s), 1); continue; }   // 종료한 회원은 묻지 않고 나중에 고친 쪽
      const only = !c; addConf(k, 'edit'); Object.assign(conf.get(k), { slot: true, only }); } }

  // ----- 그룹반 (통째로) -----
  const groups = [];
  const mG = byId(M.groups), tG = byId(T.groups), bG = byId(B?.groups || []);
  for (const id of idsOf(tG, mG, bG)) {
    const b = bG.get(id), m = mG.get(id), t = tG.get(id);
    if (!m && !t) continue;
    if (m && t) {
      if (eq(m, t)) groups.push(clone(m));
      else if (b && eq(m, b)) groups.push(clone(t));
      else if (b && eq(t, b)) groups.push(clone(m));
      else {                                          // 양쪽에서 고침: 반원별로 합친다. 같은 반원의 횟수를 서로 다르게 고쳤을 때만 묻는다
        const r = mergeGroup(b, m, t, fieldsOf); groups.push(r.g);
        if (r.hard) { addConf('g:' + id, 'edit'); Object.assign(conf.get('g:' + id), { hard: true, two }); }
      }
      continue;
    }
    const x = m || t;
    if (b) { if (eq(x, b)) continue; addConf('g:' + id, 'del'); if (t) groups.push(clone(t)); continue; }
    groups.push(clone(x));
  }

  // ----- 상품 (k) -----
  const products = [];
  const mPr = byId(M.products, 'k'), tPr = byId(T.products, 'k'), bPr = byId(B?.products || [], 'k');
  for (const k of idsOf(tPr, mPr, bPr)) {
    const b = bPr.get(k), m = mPr.get(k), t = tPr.get(k);
    if (!m && !t) continue;
    if (m && t) { products.push(clone(eq(m, t) ? m : b && eq(m, b) ? t : b && eq(t, b) ? m : lww(m, t))); continue; }
    const x = m || t;
    if (b && eq(x, b)) continue;
    products.push(clone(x));
  }

  // ----- 레슨 생성 달: 합집합 -----
  const gen = [...new Set([...(B?.gen || []), ...M.gen, ...T.gen])].sort();

  // ----- 그 밖의 칸 (단가·장소·코치 이름·할인·빠른 문구 등): 칸 통째로 -----
  const data = {};
  const keys = idsOf(new Map(Object.entries(B || {})), new Map(Object.entries(M)), new Map(Object.entries(T)));
  for (const k of keys) {
    if (COLLS.includes(k) || SYNC_KEYS.includes(k)) continue;
    const v = field(B?.[k], M[k], T[k]);
    if (v !== undefined) data[k] = clone(v);
  }
  if (M.asks && T.asks && !eq(M.asks, T.asks)) data.asks = mergeAsks(M.asks, T.asks);   // 개인레슨 상담: 한 건씩 (지우는 일은 없다)
  else if (M.asks || T.asks) data.asks = clone(M.asks || T.asks);
  { const a = [M.rnAt, T.rnAt].filter(Boolean).sort()[0]; if (a) data.rnAt = a; }   // 자리 보류를 처음 연 날은 이른 쪽
  // 한쪽에서 결제 예정으로 표시하고, 그 뒤에 다른 쪽에서 결제를 받았으면 예정 표시를 지운다
  if (B) { const old = new Set(B.hist.map(histKey)); for (const m of members) if (m.due) {
    const es = hist.filter(e => e.mid === m.id && ['due', 'renew', 'prepay', 'renewUndo', 'prepayUndo'].includes(e.ev) && !old.has(histKey(e))), z = es.at(-1);
    if (z && ((z.ev === 'renew' && !z.auto) || z.ev === 'prepay') && es.some(e => e.ev === 'due' && e.to)) { const p = payments.find(x => x.id === z.pay); if (p) { if (!p.dueOn && m.dueOn) p.dueOn = m.dueOn; m.due = false; delete m.dueOn; } }   // 그 결제를 지웠으면 받을 돈이 남은 것이라 표시도 남긴다
  } }
  // 이미 지운 회원의 고정 시간은 남기지 않는다
  const live = new Set(members.map(m => m.id));
  Object.assign(data, { members, lessons, payments, slots: slots.filter(s => !s.mid || live.has(s.mid) || conf.has('m:' + s.mid)), groups, products, gen, hist });
  const owner = opts.owner ?? M.owner ?? T.owner; if (owner) data.owner = owner;
  const dev = opts.dev ?? M.dev ?? T.dev; if (dev) data.dev = dev;
  const devName = opts.devName ?? M.devName; if (devName) data.devName = devName;
  data.savedAt = Math.max(sm, st);

  for (const c of conf.values()) if (c.kind === 'm') {   // 카드에 보일 그 회원의 양쪽 다른 레슨
    const mL2 = byId(M.lessons.filter(l => l.mid === c.id)), tL2 = byId(T.lessons.filter(l => l.mid === c.id));
    c.show = idsOf(mL2, tL2).filter(id => { const a = mL2.get(id), b = tL2.get(id); return !a || !b ? !isPlan(a || b) : proc(a) !== proc(b); }).sort();
  }
  const conflicts = [...conf.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const res = { data, conflicts, notes, mine: M, theirs: T };
  for (const c of conflicts) applyBundle(res.data, c, T, M);   // 고르기 전에는 다른 기기 쪽으로 채워 둔다
  cutEnded(res.data); dayOnce(res.data, M, T, notes); gmTwice(res.data, M, T, bL, notes);
  return res;
}

// ---------- 코치님 결정 7: 재등록·선결제(한쪽)와 레슨 처리(다른 쪽)를 기록 순서대로 다시 계산 ----------
// 기준본의 그 회원에서 시작해, 양쪽에서 새로 생긴 기록(prepay·renew·st)을 시각 순서로 logic.js 함수로 다시 적용한다.
// 안전장치: 한쪽 기록만 다시 적용했을 때 그쪽 실제 상태(등록 칸·결제·레슨 처리·pre)가 그대로 나와야 한다. 아니면 null(충돌로 묻기).
// 자동 시작 여부를 알 수 없는 경우(다른 쪽 선결제로 이 레슨에서 자동 시작이 됐을 수도)도 null.
const RP_FIELDS = ['status', 'why', 'at', 'num', 'pre', 'mkId', 'chg'];
const RP_ORDER = { prepay: 0, renew: 1, settle: 2, st: 3 };
function replayMember({ B, M, T, mid, lessons, products }) {
  const bKeys = new Set(B.hist.map(histKey));
  const evsOf = S => S.hist.filter(e => e && e.mid === mid && e.ev !== 'rn' && !bKeys.has(histKey(e)));
  const em = evsOf(M), et = evsOf(T);
  const kinds = es => new Set(es.map(e => e.ev || 'st'));
  const km = kinds(em), kt = kinds(et);
  const moneyOnly = (k, es) => [...k].every(x => ['renew', 'prepay', 'settle', 'st', 'due'].includes(x)) && es.some(e => (e.ev === 'renew' && !e.auto) || e.ev === 'prepay' || e.ev === 'renew');
  const lessonOnly = k => k.size > 0 && [...k].every(x => x === 'st');
  let X, Y, ex, ey;
  if (moneyOnly(km, em) && lessonOnly(kt)) { X = M; ex = em; Y = T; ey = et; }
  else if (moneyOnly(kt, et) && lessonOnly(km)) { X = T; ex = et; Y = M; ey = em; }
  else return null;
  // 같은 레슨을 양쪽이 처리했으면 결정 7 대상이 아니다
  const xl = new Set(ex.filter(e => (e.ev || 'st') === 'st').map(e => e.lid));
  if (ey.some(e => xl.has(e.lid))) return null;
  const bm = B.members.find(m => m.id === mid); if (!bm) return null;
  const bL = byId(B.lessons), keep = lessons.filter(l => l.mid === mid);
  const start = () => ({
    products: clone(products), hist: [],
    members: [clone(bm)],
    payments: B.payments.filter(p => p.mid === mid).map(clone),
    lessons: keep.map(l => { if (bL.has(l.id)) return clone(bL.get(l.id)); const o = clone(l); o.status = 'plan'; for (const k of ['why', 'at', 'num', 'pre']) delete o[k]; return o; }),
  });
  const run = list => {
    const S = start(), m = S.members[0];
    const evs = list.map(([e, side], i) => [e, side, i]).sort(([a, , i], [b, , j]) => (+a.t || 0) - (+b.t || 0) || RP_ORDER[a.ev || 'st'] - RP_ORDER[b.ev || 'st'] || i - j);
    for (const [e, side] of evs) {
      const ev = e.ev || 'st';
      if (ev === 'settle') continue;                  // 재등록이 다시 만든다
      if (ev === 'prepay') {
        const p = side.payments.find(x => x.id === e.pay); if (!p) return null;
        S.payments.push({ ...clone(p), start: null }); m.due = false; delete m.dueOn;
        continue;
      }
      if (ev === 'due') { m.due = !!e.to; if (e.on) m.dueOn = e.on; else delete m.dueOn; continue; }
      if (ev === 'renew') {
        const sp = side.payments.find(x => x.id === e.pay); if (!sp) return null;
        let tok;
        if (e.prepay) {
          const pp = S.payments.find(x => x.id === e.pay); if (!pp || pp.start) return null;
          tok = startRenew(S, m, { p: { k: pp.plan, c: e.total }, how: pp.how, amt: pp.amt, today: e.since, now: e.t, prepay: pp, auto: e.auto ? { id: e.lid } : {} });
        } else {
          tok = startRenew(S, m, { p: { k: sp.plan, c: e.total }, how: sp.how, amt: sp.amt, disc: sp.disc, today: e.since, now: e.t, auto: {} });
          if (tok) { const i = S.payments.indexOf(tok.pay); S.payments[i] = { ...clone(sp), start: e.since }; }
        }
        if (!tok) return null;
        continue;
      }
      if (ev !== 'st') return null;
      const l = S.lessons.find(x => x.id === e.lid);
      if (!l || (l.status ?? 'plan') !== (e.from ?? 'plan')) return null;
      // 회원 사정 휴강의 "횟수 차감": 그사이 새 회차가 시작됐으면 지금 회차에서 1회 (logic.js cutMiss와 같은 길)
      if (e.to === 'noshow' && e.tw === '회원' && (e.from === 'miss' || e.from === 'off')) { cutMiss(S, l, { now: e.t, via: e.via }); continue; }
      const auto = side.hist.some(r => r.ev === 'renew' && r.auto && r.lid === e.lid && r.t === e.t);
      if (!auto && autoStartFor(S, l, e.to, '9999-12-31')) return null;   // 순서대로였다면 자동 시작됐을 수도 있음 → 묻기
      applyStatus(S, l, e.to, e.tw ?? null, { now: e.t, via: e.via });
    }
    return S;
  };
  const same = (R, S) => {
    const rm = R.members[0], sm = S.members.find(x => x.id === mid); if (!sm) return false;
    if (!eq(money(rm), money(sm))) return false;
    const ps = a => stable(a.filter(p => p.mid === mid).sort((x, y) => String(x.id) < String(y.id) ? -1 : 1));
    if (ps(R.payments) !== ps(S.payments)) return false;
    const rl = byId(R.lessons);
    return S.lessons.filter(l => l.mid === mid).every(l => { const r = rl.get(l.id); return r && proc(r) === proc(l) && !!r.pre === !!l.pre && (r.chg || '') === (l.chg || ''); });
  };
  const rx = run(ex.map(e => [e, X])), ry = run(ey.map(e => [e, Y]));
  if (!rx || !ry || !same(rx, X) || !same(ry, Y)) return null;
  const R = run([...ex.map(e => [e, X]), ...ey.map(e => [e, Y])]);
  if (!R) return null;
  return { member: R.members[0], payments: R.payments, lessons: R.lessons };
}
const money = x => MONEY.map(k => x[k] ?? null);

// 충돌 하나를 고른 쪽(X)으로: 회원 기록·그 회원 결제 전부·다르게 처리한 레슨·pre·num (그룹반은 통째로)
// 반 하나를 반원별로 합치기. b: 기준본(없으면 null). hard: 물어야 함
// 새 반원은 어느 쪽에서 더했든 모두 남고, 결석(abs)·보강(mk)은 기준본과 견줘 양쪽에서 더하고 뺀 것을 모두 반영한다
function mergeGroup(b, m, t, fieldsOf) {
  const pm = g => new Map((g?.people || []).map(p => [gPid(g, p), p])), bp = pm(b), mp = pm(m), tp = pm(t);
  const people = []; let hard = false;
  for (const id of idsOf(bp, tp, mp)) {               // 옛 반원(순서로 구분)은 늘 앞쪽이라 순서가 바뀌지 않는다
    const x = bp.get(id), a = mp.get(id), c = tp.get(id);
    if (!a || !c) { if (a || c) people.push(clone(a || c)); continue; }
    if (eq(a, c)) { people.push(clone(a)); continue; }
    if (!x) { hard = true; people.push(clone(c)); continue; }
    if (!eq(a.base, x.base) && !eq(c.base, x.base) && !eq(a.base, c.base)) hard = true;
    const o = fieldsOf(x, a, c, ['abs', 'mk', 'cut']);
    o.abs = mergeDates(x.abs, a.abs, c.abs); o.mk = mergeDates(x.mk, a.mk, c.mk);
    { const k = mergeDates(x.cut, a.cut, c.cut).filter(d => o.abs.includes(d)); if (k.length) o.cut = k; }   // 결석을 지웠으면 차감 표시도 함께
    people.push(o);
  }
  const g = fieldsOf(b, m, t, ['people']);
  if (!b && !eq({ ...m, people: 0 }, { ...t, people: 0 })) hard = true;
  g.people = people;
  return { g, hard };
}
// 날짜 목록 3자 합치기 (같은 날짜가 여러 번일 수 있어 개수로 센다). 양쪽에서 같은 날을 똑같이 더했으면 한 번으로 본다
function mergeDates(b, m, t) {
  const cnt = a => { const o = {}; for (const d of a || []) o[d] = (o[d] || 0) + 1; return o; }, B = cnt(b), M = cnt(m), T = cnt(t), out = [];
  for (const d of [...new Set([...(b || []), ...(t || []), ...(m || [])])].sort()) {
    const x = B[d] || 0, a = M[d] || 0, c = T[d] || 0, n = a === c ? a : a === x ? c : c === x ? a : Math.max(a, c);
    for (let i = 0; i < n; i++) out.push(d);
  }
  return out;
}
// 없앤 반(end)의 예정 수업과 고정 시간은 다른 기기에서 새로 생겼어도 남기지 않는다. 진행한 수업은 그대로
// 한쪽은 옛 시간으로 이미 처리하고, 다른 쪽은 고정 시간을 바꿔 같은 날 새 예정이 생김 → 그날 예정은 빼고 건너뛸 날로 적는다 (하루에 두 번 차감되지 않게)
// 어느 한 기기에라도 두 레슨이 함께 있었으면 원래 하루 두 번인 것이므로 그대로 둔다
const wdOf = d => { const [y, m, x] = d.split('-').map(Number); return new Date(y, m - 1, x).getDay(); };
function dayOnce(data, M, T, notes) {
  const own = l => (l.mid || '') + '|' + (l.gid || '') + '|' + l.date, done = new Map(), mi = new Set(M.lessons.map(l => l.id)), ti = new Set(T.lessons.map(l => l.id));
  for (const l of data.lessons) if (l.slotId && !isPlan(l)) done.set(own(l), [...(done.get(own(l)) || []), l]);
  if (!done.size) return;
  // 두 기기에서 같은 날 레슨을 서로 다른 시간으로 각각 처리함: 처리한 기록은 말없이 빼지 않고 알린다
  if (notes) for (const ds of done.values()) { const a = ds.filter(l => HELD.includes(l.status)), x = a.find(l => mi.has(l.id) && !ti.has(l.id)), y = a.find(l => ti.has(l.id) && !mi.has(l.id)); if (x && y) notes.push({ code: 'day2', mid: x.mid, gid: x.gid, date: x.date, times: [x.time, y.time].sort() }); }
  const cut = new Set();
  data.lessons = data.lessons.filter(l => {
    if (!isPlan(l) || !l.slotId || l.moved) return true;
    const ds = (done.get(own(l)) || []).filter(x => x.slotId !== l.slotId), both = x => (mi.has(x.id) && mi.has(l.id)) || (ti.has(x.id) && ti.has(l.id)); if (ds.every(both)) return true;
    // 하루 두 번인 회원: 한 기기에 함께 있던 레슨이라도, 다른 기기에서 처리한 것까지 더해 그날 고정 시간 수보다 많아지면 뺀다
    if (ds.some(both) && data.lessons.filter(x => x.slotId && own(x) === own(l) && !x.moved && !cut.has(x)).length <= data.slots.filter(s => (l.mid ? s.mid === l.mid : s.gid === l.gid) && s.day === wdOf(l.date)).length) return true;
    cut.add(l); { const o = ds.find(x => !HELD.includes(x.status)); if (notes && o) notes.push({ code: 'dayCut', mid: l.mid, gid: l.gid, date: l.date, time: l.time, t2: o.time }); }   // 쉬기로 한 날의 새 시간 예정이 빠짐
    const s = data.slots.find(s => s.id === l.slotId); if (s) s.skip = [...new Set([...(s.skip || []), l.date])].sort();
    return false;
  });
}
// 그룹 보강: 두 기기에서 같은 반원의 보강을 따로 잡아 기다리는 수보다 많아짐 → 둘 다 남기고 알린다
function gmTwice(data, M, T, bL, notes) {
  const mi = new Set(M.lessons.map(l => l.id)), ti = new Set(T.lessons.map(l => l.id)), neu = data.lessons.filter(l => isGm(l) && isPlan(l) && !bL.has(l.id));
  for (const g of data.groups || []) {
    const a = neu.filter(l => l.gid === g.id && !ti.has(l.id)), b = neu.filter(l => l.gid === g.id && !mi.has(l.id)); if (!a.length || !b.length) continue;
    const ps = (g.people || []).filter(p => { const k = gPid(g, p), h = x => x.some(l => l.who.includes(k)); return !p.out && h(a) && h(b) && gBooked(data, g, p).length > gPend(data, g, p); }); if (!ps.length) continue;
    const ks = ps.map(p => gPid(g, p)); notes.push({ code: 'gm2', gid: g.id, names: ps.map(p => p.name), at: [...a, ...b].filter(l => l.who.some(k => ks.includes(k))).map(l => [l.date, l.time]).sort() });
  }
}
function cutEnded(data) {
  const end = new Map((data.groups || []).filter(g => g.end).map(g => [g.id, g.end])); if (!end.size) return;
  data.slots = data.slots.filter(s => !end.has(s.gid));
  data.lessons = data.lessons.filter(l => !(end.has(l.gid) && isPlan(l) && l.date >= end.get(l.gid)));
}
// O: 고르지 않은 쪽. 반을 고를 때 그쪽에서 새로 더한 반원은 빠지지 않게 남긴다
function applyBundle(data, c, X, O) {
  if (c.slot) {                                    // 고정 시간을 서로 다르게 바꿈: 고른 쪽의 고정 시간과 그 예정 레슨만 남긴다. 처리한 레슨과 따로 잡은 레슨은 그대로
    const own = x => (c.kind === 'm' ? x.mid : x.gid) === c.id, xs = X.slots.filter(own), xi = byId(xs), oi = byId((O?.slots || []).filter(own));
    data.lessons = data.lessons.filter(l => !(own(l) && isPlan(l) && l.slotId && oi.has(l.slotId) && !xi.has(l.slotId)));
    const has = new Set(data.lessons.map(l => l.id));
    for (const l of X.lessons) if (own(l) && isPlan(l) && xi.has(l.slotId) && !oi.has(l.slotId) && !has.has(l.id)) data.lessons.push(clone(l));
    data.slots = data.slots.filter(s => !own(s)).concat(xs.map(s => { const v = clone(s), k = [...new Set([...(s.skip || []), ...(oi.get(s.id)?.skip || [])])].sort(); if (k.length) v.skip = k; return v; }));
    if (c.only && c.kind === 'm') return;
  }
  const put = (arr, id, v) => { const i = arr.findIndex(x => x.id === id); if (i >= 0) { if (v) arr[i] = v; else arr.splice(i, 1); } else if (v) arr.push(v); };
  if (c.kind === 'g') {
    const xg = X.groups.find(g => g.id === c.id), og = O?.groups.find(g => g.id === c.id), cur = data.groups.find(g => g.id === c.id);
    if (c.type === 'del') put(data.groups, c.id, clone(xg));
    else if (c.hard && xg) {                         // 합친 반에서 횟수만 고른 쪽으로 (기준본이 없으면 고른 쪽 + 다른 쪽의 새 반원)
      const xp = new Map((xg.people || []).map(p => [gPid(xg, p), p]));
      if (c.two) put(data.groups, c.id, { ...clone(xg), people: [...clone(xg.people || []), ...clone((og?.people || []).filter(p => p.id && !xp.has(p.id)))] });
      else for (const p of cur?.people || []) { const x = xp.get(gPid(cur, p)); if (x) { if (x.base === undefined) delete p.base; else p.base = x.base; } }
    }
    const xl = byId(X.lessons.filter(l => l.gid === c.id));
    for (const l of data.lessons) if (l.gid === c.id && c.lids.includes(l.id) && xl.has(l.id)) copyProc(l, xl.get(l.id));
    return;
  }
  const mid = c.id;
  // 레슨 노트는 고르는 대상이 아니다: 어느 쪽을 골라도 합친 노트를 그대로 둔다
  const xm = clone(X.members.find(m => m.id === mid)), cur = data.members.find(m => m.id === mid);
  if (xm && cur?.notes && c.type === 'edit') xm.notes = cur.notes;
  put(data.members, mid, xm);
  data.payments = data.payments.filter(p => p.mid !== mid).concat(X.payments.filter(p => p.mid === mid).map(clone));
  const xl = byId(X.lessons.filter(l => l.mid === mid));
  if (c.type === 'del') {
    // 회원 삭제 충돌: 그 회원 레슨·고정 시간은 고른 쪽대로. 단 실제로 처리한 레슨은 어느 쪽을 골라도 남긴다
    const kept = data.lessons.filter(l => l.mid === mid && !xl.has(l.id) && !isPlan(l));
    data.lessons = data.lessons.filter(l => l.mid !== mid).concat([...xl.values()].map(clone), kept);
    data.slots = data.slots.filter(s => s.mid !== mid).concat(X.slots.filter(s => s.mid === mid).map(clone));
    return;
  }
  if (c.end) {                                     // 종료 ↔ 재등록: 예정 레슨과 고정 시간도 고른 쪽대로 (처리한 레슨은 남긴다)
    data.lessons = data.lessons.filter(l => l.mid !== mid || !isPlan(l)); const has = new Set(data.lessons.map(l => l.id));
    data.lessons.push(...[...xl.values()].filter(l => isPlan(l) && !has.has(l.id)).map(clone));
    data.slots = data.slots.filter(s => s.mid !== mid).concat(X.slots.filter(s => s.mid === mid).map(clone));
    // 보강 표시는 남은 레슨에 맞춘다 (빠진 보강을 가리키면 보강 대기 목록에 안 나온다)
    const ids = new Set(data.lessons.map(l => l.id));
    for (const l of data.lessons) if (l.mid === mid && l.mkId !== xl.get(l.id)?.mkId || l.mid === mid && l.mkId && !ids.has(l.mkId)) { const k = xl.get(l.id)?.mkId; if (k && ids.has(k)) l.mkId = k; else if (l.mkId && !ids.has(l.mkId)) delete l.mkId; }
  }
  for (const l of data.lessons) {
    if (l.mid !== mid) continue;
    const x = xl.get(l.id);
    if (x && c.lids.includes(l.id)) copyProc(l, x);
    for (const k of ['pre', 'num']) { if (x && x[k] !== undefined) l[k] = x[k]; else delete l[k]; }
  }
}
function copyProc(l, x) { for (const k of ['status', 'why', 'at', 'mkId', 'here', 'gx', 'chg', 'mr', 'of', 'gf']) { if (x[k] !== undefined) l[k] = x[k]; else delete l[k]; } }

const sideName = (X, side) => X.devName || (side === 'mine' ? '이 기기' : '다른 기기');
const payBrief = p => ({ id: p.id, date: p.date, how: p.how, amt: p.amt, plan: p.plan, next: p.next || undefined });

// 고르지 않은 쪽에만 있던 그 회원 결제 (빠지는 결제)
export function droppedPays(result, key, side) {
  const c = result.conflicts.find(x => x.key === key); if (!c || c.kind !== 'm' || c.only) return [];
  const X = side === 'mine' ? result.mine : result.theirs, O = side === 'mine' ? result.theirs : result.mine;
  const keep = new Set(X.payments.filter(p => p.mid === c.id).map(p => p.id));
  return O.payments.filter(p => p.mid === c.id && !keep.has(p.id));
}

// 고른 대로 합친 데이터. picks: { 'm:회원id': 'mine' | 'theirs', 'g:그룹id': ... }
// 고른 회원마다 기록 syncPick (어느 쪽, 남은 횟수 전·후, 빠진 결제). 이름·전화번호는 넣지 않는다
export function applyPicks(result, picks, opts = {}) {
  const now = opts.now ?? Date.now();
  const data = clone(result.data);
  for (const c of result.conflicts) {
    const side = picks?.[c.key]; if (side !== 'mine' && side !== 'theirs') continue;
    const X = side === 'mine' ? result.mine : result.theirs;
    const before = c.kind === 'm' ? result.mine.members.find(m => m.id === c.id) : null;
    const l0 = before ? leftRaw(result.mine, before) : undefined;
    const O = side === 'mine' ? result.theirs : result.mine; applyBundle(data, c, X, O);
    if (c.slot && c.kind === 'm') {                 // 고르지 않은 쪽 고정 시간의 예정이 빠진 기록 (기준본 없는 기기와 합쳐도 되살아나지 않게)
      const xi = byId(X.slots), has = new Set(data.lessons.map(l => l.id)), ls = O.lessons.filter(l => l.mid === c.id && isPlan(l) && l.slotId && !xi.has(l.slotId) && !has.has(l.id));
      if (ls.length) data.hist.push({ t: now, ev: 'drop', mid: c.id, via: 'slot', n: ls.length, items: ls.map(l => ({ lid: l.id, date: l.date, time: l.time, st: l.status })) });
    }
    const after = c.kind === 'm' ? data.members.find(m => m.id === c.id) : null;
    if (c.end || c.slot) { const dead = deletedByHist(data.hist).lessons; for (const l of data.lessons) if (l.mid === c.id && c.kind === 'm' && dead.has(l.id)) data.hist.push({ t: now, ev: 'undel', lid: l.id, mid: l.mid, date: l.date, time: l.time, from: 'del', to: l.status, k: 'proc', via: 'undo' }); }   // 종료로 지웠다는 기록이 나중에 이 레슨을 다시 지우지 않게
    const dropped = droppedPays(result, c.key, side).map(payBrief);
    const e = { t: now, ev: 'syncPick', [c.kind === 'm' ? 'mid' : 'gid']: c.id, side, pick: sideName(X, side), del: c.type === 'del' && !(c.kind === 'm' ? after : data.groups.find(g => g.id === c.id)) ? true : undefined, l0, l1: after ? leftRaw(data, after) : undefined, dropped: dropped.length ? dropped : undefined };
    for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
    data.hist.push(e);
  }
  const live = new Set(data.members.map(m => m.id));
  data.slots = data.slots.filter(s => !s.mid || live.has(s.mid));
  cutEnded(data); dayOnce(data, result.mine, result.theirs, opts.notes);
  return data;
}

// 합친 뒤 남은 횟수가 바뀐 회원마다 기록 한 줄 (sync). skip: 이미 syncPick을 남긴 회원 id
export function syncHist(before, after, opts = {}) {
  const now = opts.now ?? Date.now(), skip = new Set(opts.skip || []), out = [];
  const B = norm(before), A = norm(after);
  for (const m of A.members) {
    if (skip.has(m.id)) continue;
    const b = B.members.find(x => x.id === m.id); if (!b) continue;
    const l0 = leftRaw(B, b), l1 = leftRaw(A, m);
    if (l0 !== l1) out.push({ t: now, ev: 'sync', mid: m.id, l0, l1 });
  }
  return out;
}

// 토스트용: 이 기기에 없던 레슨 처리·결제 수
export function mergeStats(mine, data) {
  const M = norm(mine), mL = byId(M.lessons), mP = byId(M.payments);
  const lessons = data.lessons.filter(l => !isPlan(l) && (!mL.has(l.id) || proc(mL.get(l.id)) !== proc(l))).length;
  const payments = data.payments.filter(p => !mP.has(p.id)).length;
  return { lessons, payments };
}

// 충돌 카드에 보일 요약 (전화번호·메모 없음)
export function conflictCard(result, key) {
  const c = result.conflicts.find(x => x.key === key); if (!c) return null;
  const slotsOf = (X, k) => c.end || c.slot ? X.slots.filter(s => s[k] === c.id).map(s => ({ day: s.day, time: s.time })) : undefined;
  const side = s => {
    const X = s === 'mine' ? result.mine : result.theirs, O = s === 'mine' ? result.theirs : result.mine;
    const base = { side: s, dev: sideName(X, s), savedAt: +X.savedAt || 0 };
    if (c.kind === 'g') {
      const g = X.groups.find(x => x.id === c.id);
      return { ...base, deleted: !g, slots: slotsOf(X, 'gid'), people: g ? (g.people || []).filter(p => !p.out).length : 0,
        left: g ? (g.people || []).filter(p => !p.out).filter(p => { const og = O.groups.find(x => x.id === c.id), o = (og?.people || []).find(q => gPid(og, q) === gPid(g, p)); return o && (o.base || 0) !== (p.base || 0); }).map(p => ({ name: p.name, n: gLeft(X, g, p) })) : [], lessons: c.lids.map(id => X.lessons.find(l => l.id === id)).filter(Boolean).map(l => ({ date: l.date, time: l.time, status: l.status, came: gCame(l).length ? gmNames(X, l, gCame(l)) : undefined })) };
    }
    const m = X.members.find(x => x.id === c.id);
    if (!m) return { ...base, deleted: true, lessons: [] };
    const after = applyPicks(result, { [key]: s }, { now: 0 });
    const am = after.members.find(x => x.id === c.id);
    const oIds = new Map(O.payments.filter(p => p.mid === c.id).map(p => [p.id, p]));
    const pays = X.payments.filter(p => p.mid === c.id).sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .filter(p => p.date >= (m.since || '0') || p.start === m.since || (p.next && !p.start) || !oIds.has(p.id) || !eq(p, oIds.get(p.id)))
      .map(p => ({ date: p.date, how: p.how, amt: p.amt, next: !!p.next, unused: !!p.next && !p.start, only: !oIds.has(p.id) }));
    return { ...base, deleted: false, ended: isEnd(m), slots: isEnd(m) ? undefined : slotsOf(X, 'mid'), total: m.total, since: m.since, plan: m.plan, left: am ? leftRaw(after, am) : null, pays: c.only ? [] : pays,
      // 고른 뒤 실제 결과의 레슨 상태 (결정 7: 카드는 고른 뒤 결과를 그대로 보인다)
      lessons: [...new Set([...c.lids, ...(c.show || [])])].map(id => after.lessons.find(l => l.id === id) || { date: (X.lessons.find(l => l.id === id) || O.lessons.find(l => l.id === id) || {}).date, status: 'none' }).filter(l => l.date).sort((a, b) => String(a.date).localeCompare(String(b.date))).map(l => ({ date: l.date, time: l.time, status: l.status })) };
  };
  const nm = c.kind === 'm' ? (result.mine.members.find(x => x.id === c.id) || result.theirs.members.find(x => x.id === c.id))?.name
    : (result.mine.groups.find(x => x.id === c.id) || result.theirs.groups.find(x => x.id === c.id))?.name;
  return { key, kind: c.kind, type: c.type, only: c.only, name: nm || '?', mine: side('mine'), theirs: side('theirs') };
}

// ---------- 받기·올리기 판단 ----------
// 주인 확인 (R18·R19): 'ok' 그대로 진행 / 'merge' 주인 없는 데이터지만 같은 코치(겹치는 회원) → 2자 합치기 / 'account' 계정 확인 화면
export function ownerCheck(local, server, uid) {
  if (local?.owner && local.owner !== uid) return isEmptyData(local) ? 'ok' : 'account';
  if (local?.owner === uid || isEmptyData(local)) return 'ok';
  const sm = server?.members || [];
  if (!sm.length) return 'ok';
  const mine = new Set((local.members || []).map(m => m.id));
  if (!mine.size) return 'ok';
  return sm.some(m => mine.has(m.id)) ? 'merge' : 'account';
}
// 빈 데이터로 덮기 (R14): 올릴 데이터가 회원·레슨 0인데 서버에 회원이 있으면 올리지 않는다
export const blankOverwrite = (local, server) => isEmptyData(local) && (server?.members?.length || 0) > 0;
// 기준본은 그 판의 표시(서버 버전 또는 기본 동기화의 본 판)와 함께 저장한다.
// 지금 아는 판과 같을 때만 기준본으로 쓴다 (같은 기기의 다른 탭이 기준본을 바꿨거나 저장에 실패했으면 2자 비교)
export const baseFor = (stored, known) => stored && typeof stored === 'object' && stored.data && stored.tag != null && known != null && stored.tag === known ? stored.data : null;
// 받은 내용 그대로 (savedAt을 바꾸지 않는다, R3)
export const received = server => norm(server);

// 받은 뒤 할 일 (R7·R10·R18·R19). serverVer/known: 서버 버전(또는 기본 동기화의 "본 판" 표시). known이 null이면 처음 맞추는 기기
// 돌려주는 act: none / push / adopt(기준본만) / replace(서버 내용으로) / merge(twoWay) / account(why)
export function pullPlan({ local, server, hasRow, serverVer, known, dirty, uid, hasBase }) {
  if (!hasRow) {
    if (local?.owner && local.owner !== uid && !isEmptyData(local)) return { act: 'account', why: 'owner' };
    return isEmptyData(local) ? { act: 'none' } : { act: 'push', ver: 0 };
  }
  if (local?.owner && local.owner !== uid && !isEmptyData(local)) return { act: 'account', why: 'owner' };
  if (known == null) {                                // 처음 맞추는 기기 (R10·R19)
    if (isEmptyData(local)) return { act: 'replace', data: received(server) };
    if (sameContent(norm(local), norm(server))) return { act: 'adopt' };
    if (!(server?.members?.length)) return { act: 'push', ver: serverVer, claim: true };
    if (ownerCheck(local, server, uid) === 'account') return { act: 'account', why: 'foreign' };
    return { act: 'merge', twoWay: !hasBase };      // 기준본이 맞는 판일 때만 3자 비교 (서버 준비 전 → 후 전환 등)
  }
  if (serverVer === known) return dirty ? { act: 'push', ver: known } : { act: 'none' };
  if (!dirty) return { act: 'replace', data: received(server) };
  return { act: 'merge', twoWay: !hasBase };
}
