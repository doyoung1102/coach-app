// 매치업 — 1:1~4:1 팀 (docs/spec/update2.md 1단계). 화면 없이 계산과 자료 바꾸기만 (tests/team.test.mjs)
// 회원은 사람마다 한 줄씩 따로 있고, m.team이 같으면 한 팀이다. 레슨·고정 시간·결제도 사람마다 따로라 남은 횟수 계산(logic.js)은 그대로다
// 옛 2:1 회원은 두 분이 한 줄(이름 "가·나", team 없음). 코치님이 누를 때만 나눈다(split)
import * as L from './logic.js';
import * as Y from './sync.js';

const memOf = (S, id) => S.members.find(m => m.id === id);
export const TYPES = ['1:1', '2:1', '3:1', '4:1'];
export const typeN = t => +String(t || '').match(/^([1-4]):1$/)?.[1] || 1;
export const names = s => String(s || '').split(/\s*[·,&/]\s*/).map(x => x.trim()).filter(Boolean);
export const isPair = m => !m.team && names(m.name).length > 1;   // 한 줄에 여러 분이 적힌 옛 회원
export const headN = m => m.team ? 1 : names(m.name).length || 1;
export const teamOf = (S, m) => m?.team ? S.members.filter(x => x.team === m.team) : m ? [m] : [];
export const mates = (S, m) => teamOf(S, m).filter(x => x !== m && !L.isEnd(x));
export const sameTeam = (S, a, b) => { const x = a && memOf(S, a), y = b && memOf(S, b); return !!x?.team && x !== y && x.team === y?.team; };

// ---------- 한 줄로 묶어 보기 ----------
// 같은 팀·같은 날·같은 시각의 레슨을 묶는다. 돌려주는 값: [[레슨, ...], ...] (들어온 순서대로)
export function packs(S, ls) {
  const by = new Map(S.members.filter(m => m.team).map(m => [m.id, m.team])), at = new Map(), out = [];
  for (const l of ls) {
    const t = l.mid && by.get(l.mid), k = t && t + '|' + l.date + '|' + l.time, p = k && at.get(k);
    if (p && !p.some(x => x.mid === l.mid)) { p.push(l); continue; }
    const n = [l]; out.push(n); if (k) at.set(k, n);
  }
  const ord = new Map(S.members.map((m, i) => [m.id, i]));
  for (const p of out) if (p.length > 1) p.sort((a, b) => ord.get(a.mid) - ord.get(b.mid));
  return out;
}
export const packOf = (S, l) => packs(S, S.lessons.filter(x => x.date === l.date && x.time === l.time && !L.isStale(S, x))).find(p => p.includes(l)) || [l];
// 시급 정산: 여러 분이 함께 한 레슨은 한 번만 센다. 이 레슨이 그 한 번인가 (가장 긴 레슨, 같으면 id 순)
// 팀이 바뀌기 전의 레슨은 그때 팀(l.tm)으로 본다. 지난 수입이 나중에 바뀌지 않게
const tmOf = (S, l) => l.tm || (l.mid && memOf(S, l.mid)?.team) || '';
const stamp = (S, team) => { const ids = new Set(S.members.filter(m => m.team === team).map(m => m.id)); for (const l of S.lessons) if (ids.has(l.mid) && !l.tm && L.HELD.includes(l.status)) l.tm = team; };
export function hourLead(S, l) {
  const t = tmOf(S, l); if (!t) return true;
  const held = S.lessons.filter(x => x.date === l.date && x.time === l.time && L.HELD.includes(x.status) && x.mid && tmOf(S, x) === t);
  return !held.some(x => x !== l && ((+x.dur || 30) > (+l.dur || 30) || ((+x.dur || 30) === (+l.dur || 30) && String(x.id) < String(l.id))));
}

// ---------- 금액 ----------
// 상품 이름(또는 form)에 적힌 인원. 안 적혀 있으면 0
export const formN = p => +String(p?.form || p?.n || '').match(/([1-4])\s*[:대]\s*1(?!\d)/)?.[1] || 0;
// 전체 금액을 n명으로 나눈 i번째 분의 금액. 10원 단위로 나누고 남는 돈은 첫 분에게 → 더하면 늘 전체 금액
export function share(total, n, i = 0) { const t = Math.round(+total || 0); if (!(n > 1)) return t; const e = Math.floor(t / n / 10) * 10; return i === 0 ? t - e * (n - 1) : e; }
// 팀 상품(또는 인원이 안 적힌 상품)은 지금 함께 하는 인원으로 나눈다. 1:1 상품은 한 분 금액 그대로
const act = (S, m) => teamOf(S, m).filter(x => x === m || !L.isEnd(x));
export const priceN = (S, p, m) => m?.team && formN(p) !== 1 ? act(S, m).length : 1;
export const priceOf = (S, p, m) => share(p?.f, priceN(S, p, m), m?.team ? act(S, m).indexOf(m) : 0);

// ---------- 나누기 ----------
const clone = x => JSON.parse(JSON.stringify(x));
const hist = (S, e) => { if (!Array.isArray(S.hist)) S.hist = []; S.hist.push(e); };
// 두 기기에서 각각 나눠도 같은 분이 되게 번호는 원래 번호에서 만든다. 되돌린 뒤 다시 나누면 다른 번호(지운 기록과 섞이지 않게)
function subId(S, id, used) {
  const gone = new Set((S.hist || []).filter(e => e.ev === 'mdel').map(e => e.mid));
  for (let k = 2; ; k++) { const sf = '_' + k; if (!used.has(sf) && !gone.has(id + sf) && !memOf(S, id + sf)) return sf; }
}
export const teamId = m => m.team || 't_' + m.id;
// 한 줄에 여러 분이 적힌 회원 m을 사람마다 나눈다. people: [{ name, phone, join }] (첫 분이 원래 기록·결제·회원 화면 링크를 그대로 갖는다)
// 남은 횟수는 모두 같게. 다른 분에게는 앞으로의 예정 레슨, 보강할 휴강, 안 쓴 선결제(0원)를 함께 넣는다. 결제 금액은 옮기지 않아 매출은 그대로다
// keep: 처리한 레슨 가운데 다른 분에게도 함께 적을 것 (두 기기를 합칠 때만)
export function split(S, m, people, { today, now = Date.now(), keep, force }) {
  if (m.team || (L.isEnd(m) && !force) || people.length < 2 || people.length > 4) return null;
  const left = L.leftRaw(S, m), used = L.usedOf(S, m), type = people.length + ':1', old = { n: m.name, ph: m.phone || '', ty: m.type || '', d: today }, out = [], sfs = new Set();
  const own = S.lessons.filter(l => l.mid === m.id), pick = new Set(own.filter(l => l.status === 'plan' || L.needMk(S, l) || keep?.has(l.id)));
  // 처리 안 한 지난 레슨보다 뒤의 레슨을 이미 진행했으면 그것도 함께 넣는다 (선결제가 저절로 시작되는 때가 두 분에게 같게)
  { const k = l => l.date + l.time, p0 = own.filter(l => l.status === 'plan').map(k).sort()[0]; for (const l of own) if (p0 && k(l) > p0 && L.HELD.includes(l.status) && L.inCur(m, l)) pick.add(l); }
  for (const l of [...pick]) { const o = L.mkFrom(S, l); if (o) pick.add(o); }
  const slots = S.slots.filter(s => s.mid === m.id), pre = L.openPrepays(S, m), at = S.members.indexOf(m);
  for (const p of people.slice(1)) {
    const sf = subId(S, m.id, sfs), id = m.id + sf, ids = new Set([...pick].map(l => l.id)); sfs.add(sf);
    const n = { id, name: p.name, type, team: teamId(m), phone: p.phone || '', memo: '', rest: m.rest || '', plan: m.plan, total: m.total, base: 0, since: m.since, notes: [], pair: { of: m.id, d: today, n: p.name, ph: p.phone || '' } };
    for (const k of ['carry', 'begin', 'rn']) if (m[k] !== undefined) n[k] = clone(m[k]);
    if (p.join) n.join = p.join;
    for (const s of slots) {
      const skip = [...new Set([...(s.skip || []), ...own.filter(l => l.slotId === s.id && l.date >= today && !pick.has(l)).map(l => l.date)])].sort();
      const x = { ...clone(s), id: s.id + sf, mid: id }; if (skip.length) x.skip = skip; S.slots.push(x);
    }
    for (const l of pick) {
      const x = { ...clone(l), id: l.id + sf, mid: id };
      if (x.slotId) x.slotId += sf;
      for (const k of ['ref', 'mkId']) if (x[k]) { if (ids.has(x[k])) x[k] += sf; else delete x[k]; }
      S.lessons.push(x);
    }
    for (const y of pre) { const x = { ...clone(y), id: y.id + sf, mid: id, amt: 0, how: '함께 결제', start: null }; delete x.un; delete x.dueOn; delete x.disc; S.payments.push(x); }
    n.base = used - L.usedOf(S, n); out.push(n);
  }
  Object.assign(m, { name: people[0].name, phone: people[0].phone || '', type, team: teamId(m), pair: old });
  S.members.splice(at + 1, 0, ...out);
  for (const x of [m, ...out]) hist(S, { t: now, ev: 'split', mid: x.id, n: people.length, l0: left, l1: L.leftRaw(S, x) });
  return [m, ...out];
}
// 나누기를 되돌릴 수 있는가: 나눈 뒤 다른 분들에게 처리한 레슨·받은 결제·노트가 없을 때만 (기록을 잃지 않게)
export function unsplitOk(S, m) {
  if (!m?.team || !m.pair?.n) return false;
  const rest = teamOf(S, m).filter(x => x !== m);
  const hs = S.hist || [], at = hs.map(e => e.ev === 'split' && e.mid === m.id).lastIndexOf(true);   // 나눈 뒤 첫 분의 재등록·결제·횟수를 바꿨으면 한 줄로 못 합친다
  if (hs.slice(at + 1).some(e => e.mid === m.id && ['renew', 'prepay', 'payAdd', 'payDel', 'payEdit', 'base', 'total', 'since', 'settle'].includes(e.ev))) return false;
  return rest.length > 0 && rest.every(x => x.pair?.of === m.id && !x.memo && (x.pair.n === undefined || (x.pair.n === x.name && x.pair.ph === (x.phone || ''))) && !(x.notes || []).length && !L.isEnd(x) && x.total === m.total
    && !S.lessons.some(l => l.mid === x.id && L.HELD.includes(l.status)) && !S.payments.some(p => p.mid === x.id && !(p.how === '함께 결제' && !+p.amt))
    && !(S.hist || []).some(e => e.mid === x.id && !['split', 'drop', 'move'].includes(e.ev || 'st')));
}
export function unsplit(S, m, { now = Date.now() } = {}) {
  if (!unsplitOk(S, m)) return false;
  for (const x of teamOf(S, m).filter(y => y !== m)) {
    L.removeLessons(S, l => l.mid === x.id, 'mdel', { now }); L.deleteMember(S, x, { now });
    S.payments = S.payments.filter(p => p.mid !== x.id);
  }
  Object.assign(m, { name: m.pair.n, phone: m.pair.ph, type: m.pair.ty || '2:1' }); delete m.team; delete m.pair;
  hist(S, { t: now, ev: 'split', mid: m.id, n: 1, undo: true });
  return true;
}
// 팀 인원이 바뀐 뒤 형태(2:1 등)를 맞춘다. 혼자 남으면 팀을 없앤다
export function retype(S, team) {
  stamp(S, team);
  const ms = S.members.filter(m => m.team === team), n = ms.filter(m => !L.isEnd(m)).length;
  if (ms.length === 1) { delete ms[0].team; ms[0].type = '1:1'; } else if (n) for (const m of ms) if (!L.isEnd(m)) m.type = Math.min(4, n) + ':1';
}
export function leave(S, m) { const t = m.team; if (!t) return false; stamp(S, t); delete m.team; m.type = '1:1'; retype(S, t); return true; }
export function remove(S, m, o) { const t = m.team; if (t) stamp(S, t); L.deleteMember(S, m, o); if (t) retype(S, t); }
// 첫 분의 선결제를 지우면 함께 넣어 둔 다른 분의 0원 표시도 지운다. 돌려주는 값: 지운 표시들
export function dropWith(S, pay) {
  const ws = S.payments.filter(p => p.how === '함께 결제' && !+p.amt && !p.start && p.id !== pay.id && memOf(S, p.mid)?.pair?.of === pay.mid && p.id === pay.id + p.mid.slice(pay.mid.length));
  return ws.filter(p => L.payDel(S, p));
}
// 활동 중인 회원 m과 함께 하는 분을 새로 넣는다: 같은 고정 시간, 새 등록분(상품 횟수)으로 시작
export function join(S, m, { id, name, phone, join: j, total, today }) {
  if (L.isEnd(m) || teamOf(S, m).filter(x => !L.isEnd(x)).length >= 4) return null;
  m.team = teamId(m); const since = m.since > today ? m.since : today;
  const n = { id, name, type: m.type, team: m.team, phone: phone || '', memo: '', rest: '', plan: m.plan, total, base: 0, since, begin: since, notes: [] }; if (j) n.join = j;
  const last = teamOf(S, m).at(-1); S.members.splice(S.members.indexOf(last) + 1, 0, n);
  for (const s of S.slots.filter(s => s.mid === m.id)) S.slots.push({ ...clone(s), id: s.id + '_' + id, mid: id });
  retype(S, m.team); return n;
}

// ---------- 두 기기 합치기 ----------
// 한 기기에서 나누고 다른 기기에서는 아직 한 줄인 채로 레슨·결제를 했으면, 둘 다 한 줄로 놓고 합친 뒤 다시 나눈다 → 두 분에게 똑같이 반영된다
// 나눈 뒤 두 분이 이미 달라졌으면(한 분만 노쇼 등) 그럴 수 없으므로 그대로 합치고 확인해 달라고 알린다(teamChk)
const st = x => JSON.stringify(x, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v);
const OWN = ['id', 'name', 'phone', 'memo', 'notes', 'join', 'pair', 'team', 'type', 'base', 'ct', 'again', 'due', 'dueOn'];   // 분마다 다를 수 있는 칸
const ofId = (S, id) => st([S.members.find(m => m.id === id), ...['lessons', 'slots', 'payments'].map(k => (S[k] || []).filter(x => x.mid === id).map(st).sort())]);
const at = l => [l.date, l.time, +l.dur || 30, l.status || 'plan'].join('|');
// 나눈 회원을 자료에서 한 줄로 되돌린다 (기록에 남기지 않음, 합치는 동안만). 두 분이 서로 다르면 null
function peel(S, id) {
  const m = memOf(S, id), rest = S.members.filter(x => x.pair?.of === id), d = m.pair.d;
  if (!rest.length || teamOf(S, m).length !== rest.length + 1 || rest.some(x => x.team !== m.team || (x.notes || []).length)) return null;
  const own = S.lessons.filter(l => l.mid === id), has = new Set();
  const free = o => Object.fromEntries(Object.entries(o).filter(([k, v]) => !OWN.includes(k) && v !== undefined));
  for (const x of rest) {
    if (st(free(x)) !== st(free(m)) || L.leftRaw(S, x) !== L.leftRaw(S, m) || S.payments.some(p => p.mid === x.id && +p.amt)) return null;
    const by = new Map(own.map(l => [at(l), l.id])), mine = new Set();
    for (const l of S.lessons) if (l.mid === x.id) { const o = by.get(at(l)); if (!o || mine.has(o)) return null; mine.add(o); has.add(o); }
    if (own.some(l => !mine.has(l.id) && (l.status === 'plan' || L.needMk(S, l)))) return null;
    const sl = i => st(S.slots.filter(s => s.mid === i).map(s => [s.day, s.time, +s.dur || 30]).sort()); if (sl(x.id) !== sl(id)) return null;
  }
  const ids = new Set(rest.map(x => x.id)), mark = e => ids.has(e.mid) || (e.ev === 'split' && e.mid === id);
  const keep = { id, d, held: [...has], first: clone(m), rest: clone(rest), hist: (S.hist || []).filter(mark), done: own.filter(l => l.status !== 'plan' && !has.has(l.id)).map(l => l.id), pays: S.payments.filter(p => ids.has(p.mid)) };
  S.members = S.members.filter(x => !ids.has(x.id)); for (const k of ['lessons', 'slots', 'payments']) S[k] = S[k].filter(x => !ids.has(x.mid));
  S.hist = (S.hist || []).filter(e => !mark(e));
  Object.assign(m, { name: m.pair.n, phone: m.pair.ph, type: m.pair.ty || '2:1' }); delete m.team; delete m.pair;
  keep.was = clone(m); return keep;
}
// 합친 한 줄을 다시 나눈다
function reteam(S, k, src) {
  const m = memOf(S, k.id), key = e => st(e), seen = new Set((S.hist || []).map(key)), put = es => { for (const e of es) if (!seen.has(key(e))) { seen.add(key(e)); S.hist.push(e); } };
  if (!m) return put(k.hist);                                                // 다른 기기에서 삭제함
  const ph = m.phone, done = new Set(k.done), keep = new Set(S.lessons.filter(l => l.mid === k.id && l.date >= k.d && !done.has(l.id)).map(l => l.id)), h = S.hist.length;
  for (const id of k.held) keep.add(id);
  const now = +k.hist.find(e => e.ev === 'split')?.t || 0;
  // 나눌 때 쓴 번호를 그대로 쓴다
  const people = [k.first, ...k.rest].map(x => ({ name: x.name, phone: x.phone || '' })), out = split(S, m, people, { today: k.d, now, keep, force: true });
  if (!out) return;
  S.hist.length = h; put(k.hist);
  const f = k.first; m.phone = (ph || '') !== (k.was.phone || '') ? ph : f.phone; m.pair = f.pair; if (f.team) for (const x of out) x.team = f.team;
  out.slice(1).forEach((n, i) => {
    const o = k.rest[i], sf = n.id.slice(k.id.length);
    for (const q of Object.keys(m)) if (!OWN.includes(q)) n[q] = clone(m[q]);
    for (const q of OWN) if (!['id', 'team', 'type', 'base'].includes(q)) { if (o[q] === undefined) delete n[q]; else n[q] = clone(o[q]); }
    n.base = 0; n.base = L.usedOf(S, m) - L.usedOf(S, n);
    // 이미 쓴 "함께 결제" 표시는 첫 분의 결제가 남아 있으면 그대로
    for (const p of k.pays) if (p.mid === n.id && !S.payments.some(y => y.id === p.id) && S.payments.some(y => y.mid === k.id && y.id + sf === p.id)) S.payments.push(clone(p));
    // 다른 기기에서 처리한 것도 이 분의 기록에 남긴다
    put(src.filter(e => (e.ev || 'st') === 'st' && e.mid === k.id && keep.has(e.lid) && !k.hist.some(y => y.mid === n.id && y.lid === e.lid + sf && y.to === e.to)).map(e => ({ ...e, lid: e.lid + sf, mid: n.id, via: 'team' })));
  });
}
// 나누기 전 쪽을 골라도 함께 하는 분이 남아 있으면 첫 분은 나눈 그대로 둔다 (다시 나눠서 같은 분이 둘이 되지 않게)
function refirst(S, chk, open) {
  for (const { id, first: f } of chk || []) { const m = memOf(S, id); if (f && m && !m.team && S.members.some(x => x.pair?.of === id && x.team === f.team)) Object.assign(m, { name: f.name, phone: f.phone, type: f.type, team: f.team, pair: clone(f.pair) }); }
  if (open) return;                                                          // 아직 고르기 전: 첫 분이 잠시 빠져 있을 수 있어 팀을 풀지 않는다
  for (const { id } of chk || []) { const i = S.members.findIndex(m => m.id === id), k = S.members.findIndex(m => m.pair?.of === id); if (i > k && k >= 0) S.members.splice(k, 0, ...S.members.splice(i, 1)); }   // 첫 분이 늘 앞에
  for (const t of new Set(S.members.map(m => m.team).filter(Boolean))) if (S.members.filter(m => m.team === t).length === 1) retype(S, t);
}
// 한 기기에서 되돌렸다 다시 나눠 번호가 달라진(_2 ↔ _3) 같은 분을 한 번호로 맞춘다. 새 번호 쪽으로 (옛 번호에는 지운 기록이 있다)
function resub(A, C, id) {
  const sub = X => X.members.filter(m => m.pair?.of === id && m.team), a = sub(A), c = sub(C), num = m => +m.id.slice(id.length + 1) || 0;
  for (const x of a) {
    if (memOf(C, x.id)) continue; const y = c.find(z => z.name === x.name && !memOf(A, z.id)); if (!y) continue;
    const [X, o, n] = num(x) < num(y) ? [A, x, y.id] : [C, y, x.id], from = o.id, s0 = from.slice(id.length), s1 = n.slice(id.length), re = v => typeof v === 'string' && v.endsWith(s0) ? v.slice(0, -s0.length) + s1 : v;
    for (const k of ['lessons', 'slots', 'payments']) for (const r of X[k]) if (r.mid === from) { r.mid = n; for (const q of ['id', 'slotId', 'ref', 'mkId']) if (r[q]) r[q] = re(r[q]); }
    for (const e of X.hist || []) if (e.mid === from && e.ev !== 'mdel' && !(e.ev === 'drop' && e.via === 'mdel')) { e.mid = n; for (const q of ['lid', 'pay']) if (e[q]) e[q] = re(e[q]); if (e.items) e.items = e.items.map(i => ({ ...i, lid: re(i.lid) })); }
    o.id = n;
  }
}
export function merge(base, mine, theirs, opts) {
  const B = base && clone(base), M = clone(mine), T = clone(theirs), ks = [], chk = [];
  const is = (X, id) => { const m = X && memOf(X, id); return !!(m?.team && m.pair?.d && m.pair.n !== undefined && !m.pair.of); };
  const undone = (X, id) => (X.hist || []).some(e => e.ev === 'split' && e.undo && e.mid === id);
  const firsts = [...M.members, ...T.members].filter(m => m.team && m.pair?.n !== undefined && !m.pair.of).map(m => ({ id: m.id, first: clone(m) }));
  for (const { id } of firsts) if (memOf(M, id) && memOf(T, id)) resub(M, T, id);
  for (const id of new Set([...M.members, ...T.members].map(m => m.id))) {
    const a = is(M, id), b = is(T, id); if ((!a && !b) || is(B, id)) continue;
    if (a && b) {
      if (!B || !memOf(B, id)) continue;
      const m2 = clone(M), t2 = clone(T), x = peel(m2, id), y = x && peel(t2, id);
      if (x && y) { if (ofId(m2, id) === ofId(t2, id)) continue; const n = y.rest.length === x.rest.length && (+T.savedAt || 0) > (+M.savedAt || 0) ? y : x; Object.assign(M, m2); Object.assign(T, t2); ks.push({ ...n, done: x.done.filter(i => y.done.includes(i)), hist: [...x.hist, ...y.hist] }); }
      else chk.push({ id });
      continue;
    }
    const X = a ? M : T, O = a ? T : M; if (undone(O, id)) { if (B && memOf(O, id) && ofId(B, id) !== ofId(O, id)) chk.push({ id }); continue; }
    if ((!memOf(O, id) && !B && !(O.hist || []).some(e => e.ev === 'mdel' && e.mid === id))) continue;
    const x2 = clone(X), k = peel(x2, id);
    if (B ? ofId(B, id) === ofId(O, id) : k && ofId(x2, id) === ofId(O, id)) continue;   // 다른 기기에서는 그대로다
    if (k) { Object.assign(X, x2); ks.push(k); } else chk.push({ id });
  }
  const r = Y.merge(B, M, T, opts), src = [...(M.hist || []), ...(T.hist || [])];
  r.teams = ks; r.src = src; r.firsts = firsts; if (r.conflicts.length || !ks.length) refirst(r.data, firsts, r.conflicts.length > 0);
  if (!r.conflicts.length) for (const k of ks) reteam(r.data, k, src);
  if (!r.conflicts.length && ks.length) refirst(r.data, firsts);
  for (const { id } of chk) r.notes.push({ code: 'teamChk', mid: id });
  return r;
}
export function applyPicks(r, picks, opts) {
  const d = Y.applyPicks(r, picks, opts); for (const k of r.teams || []) reteam(d, k, r.src); refirst(d, r.firsts); return d;
}
