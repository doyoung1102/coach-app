// 매치업 — 휴강 규칙 계산 (docs/spec/rule.md). 화면·네트워크 없이 계산만 한다 (tests/rule.test.mjs)
// 규칙은 코치님이 "확인하고 시작"을 눌러야 켜진다(S.rule.at). 켜기 전부터 있던 회원은 켠 뒤에 결제한 회차부터 적용한다.
// 횟수를 바꾸는 일은 여기서 하지 않는다. 횟수는 늘 logic.js 계산 그대로다.
import { inCur, HELD, ymd, isGm, gPid, gPays, gLeft, isEnd, openPrepays, unpaid, startPay, mkOf, needMk } from './logic.js';
import { priceOf, sameTeam } from './team.js';
const memOf = (S, id) => S.members.find(x => x.id === id);

// mk: 회차당 보강 횟수, pre: 다음 결제일 며칠 전까지, last: 회차 마지막 레슨은 다음 결제일 뒤 며칠까지, gmk: 그룹 회원 사정 불참도 보강하는지
export const DEF = {
  mk: 1, pre: 1, last: 7, gmk: false, wd: 3,   // wd: 날씨 등으로 쉰 뒤 보강을 원하는지 답을 기다리는 날 수
  txt: '개인 사정으로 못 오시는 레슨은 결제 회차마다 정해진 횟수만 보강할 수 있어요. 시간 변경도 보강 1회로 세요.',
  gtxt: '그룹레슨은 개인 사정으로 불참 시 보강 없이 1회 차감됩니다.',
};
const num = (v, d, max) => { const n = Math.round(+v); return v === '' || v == null || !Number.isFinite(n) || n < 0 ? d : Math.min(n, max); };
export const clean = v => ({ mk: num(v.mk, DEF.mk, 9), pre: num(v.pre, DEF.pre, 30), last: num(v.last, DEF.last, 60), gmk: !!v.gmk, wd: num(v.wd, DEF.wd, 14), txt: String(v.txt || '').trim().slice(0, 200) || DEF.txt, gtxt: String(v.gtxt || '').trim().slice(0, 200) || DEF.gtxt });
export const ruleOf = S => S.rule?.at ? { ...DEF, ...S.rule } : null;
// 규칙을 켜거나 고친다. was: 켤 때 이미 있던 회원·반원 (고칠 때는 그대로 둔다)
export function setRule(S, v, now = Date.now()) {
  const o = S.rule?.at ? S.rule : null;
  S.rule = { ...clean(v), at: o?.at || now, ot: o?.ot || now, was: o?.was || [...S.members.map(m => m.id), ...(S.groups || []).flatMap(g => (g.people || []).map(p => 'g:' + g.id + ':' + gPid(g, p)))] };
  return S.rule;
}

export function addDays(d, n) { const [y, m, x] = d.split('-').map(Number); return ymd(new Date(y, m - 1, x + n)); }
const wd = d => { const [y, m, x] = d.split('-').map(Number); return new Date(y, m - 1, x).getDay(); };
const isOut = l => l.status === 'miss' || l.status === 'off';

// ---------- 지금 회차에 새 규칙이 적용되는가 ----------
// 켠 뒤에 등록한 회원은 바로. 원래 있던 회원은 켠 뒤에 시작한 회차부터 (켜기 전에 미리 결제한 회차는 예전 방식 그대로)
export function onNow(S, m) {
  const R = ruleOf(S); if (!R) return false;
  const old = x => R.was.includes(x.id) || (x.pair?.of && R.was.includes(x.pair.of));   // 원래 한 줄이던 2:1을 나눈 분도 원래 있던 회원
  const st = [!old(m)], H = (S.hist || []).filter(e => e.mid === m.id && e.t >= R.at && (e.ev === 'renew' || e.ev === 'renewUndo')).sort((a, b) => a.t - b.t);
  for (const e of H) {
    if (e.ev === 'renewUndo') { if (st.length > 1) st.pop(); continue; }
    const before = e.prepay && (S.hist || []).some(x => x.ev === 'prepay' && x.pay === e.pay && x.t < R.at);
    st.push(st.at(-1) || !before);
  }
  return st.at(-1);
}

// ---------- 회차 자리 ----------
// 자리 = 결제한 1회분이 놓이는 레슨. 회원 사정 휴강(mr)은 보강을 나중에 해도 그 날짜의 자리를 쓴다 → 결제일이 안 바뀐다
// 옛 방식 휴강은 지금까지처럼 보강을 잡았을 때만 자리로 본다
// as: 보강을 안 잡은 휴강인데 자리로 칠 레슨 (연기하지 않았다면 언제였을지 볼 때)
function ctx(S, m, today, as) {
  const mine = S.lessons.filter(l => l.mid === m.id), by = new Map(mine.map(l => [l.id, l])), kid = new Map();
  for (const l of mine) if (l.kind === 'makeup' && l.ref) kid.set(l.ref, l);
  const mk = l => (l.mkId && by.get(l.mkId)) || kid.get(l.id) || null;
  const first = new Map(), ot = offOn(S);          // ot 전에는 날씨 휴강을 예전(v38)과 똑같이 센다
  if (mine.some(l => l.moved)) for (const e of S.hist || []) if (e.ev === 'move' && e.mid === m.id && e.fd !== e.date && (!first.has(e.lid) || e.t < first.get(e.lid).t)) first.set(e.lid, e);
  const home = l => l.moved ? first.get(l.id)?.fd || l.moved.date || l.date : l.date;   // 처음 잡혀 있던 날
  const root = l => { let x = l; for (let i = 0; i < 9 && x.kind === 'makeup' && x.ref && by.get(x.ref) && isOut(by.get(x.ref)); i++) x = by.get(x.ref); return x; };
  const leaf = l => { let x = l; for (let i = 0; i < 9 && isOut(x) && mk(x); i++) x = mk(x); return x; };
  // 휴강에서 이어진 보강 가운데 처음으로 회원 사정으로 못 온 것. 그때 1회를 쓴 것이라 더는 연기하지 않는다
  const gone = l => { let x = ot ? l : null; for (let i = 0; i < 9 && x && isOut(x); i++, x = mk(x)) if (x.status === 'miss' && x.mr && !x.mkSkip) return x; return null; };
  const seat = l => {
    if (as === l) return true;
    if (ot && root(l) !== l && root(l).status === 'off' && !inCur(m, root(l))) { const g = gone(root(l)); return g ? g === l && inCur(m, g) : !isOut(l); }   // 지난 회차에 날씨 등으로 쉰 것의 보강은 이번 회차의 1회
    if (root(l) !== l) return !seat(root(l)) && !(root(l).status === 'miss' && root(l).mr) && !isOut(l);
    if (l.status === 'miss') return l.mr ? !l.mkSkip : !!mk(l) && !isOut(leaf(l));
    if (l.status === 'off') return !!mk(l) && (!isOut(leaf(l)) || !!gone(l));   // 잡은 보강을 회원 사정으로 못 온 것은 연기하지 않는다
    return true;
  };
  const srt = (a, b) => (home(a) + a.time < home(b) + b.time ? -1 : 1);
  const cur = mine.filter(l => inCur(m, l)), P = cur.filter(seat).sort(srt).map(l => ({ l, d: home(l) }));
  // 지난 회차에서 넘어온 보강: 그 1회는 이미 지난 회차 값으로 치른 것이라 이번 회차 자리에서 뺀다
  const late = mine.filter(l => !inCur(m, l) && root(l) === l && (l.status === 'miss' ? l.mr && !l.mkSkip : l.status === 'off' && (g => g && !inCur(m, g))(gone(l))) && (x => x === l || isOut(x) || inCur(m, x))(leaf(l)));
  const f = late.length, T = +m.total || 0, N = Math.max(0, T - (+m.base || 0) - (+m.carry || 0) - f);
  let start = m.since || '0';
  if (f) { const old = mine.filter(l => !inCur(m, l) && seat(l) && root(l) === l).sort(srt); if (old.length) start = home(old[Math.max(0, old.length - f)]); }
  // 아직 레슨을 만들지 않은 달은 고정 시간으로 센다
  const slots = (S.slots || []).filter(s => s.mid === m.id);
  const grow = n => {
    if (P.length > n || !slots.length || isEnd(m) || grow.done) return; grow.done = true;
    const last = (S.gen || []).slice().sort().at(-1); let d = today;
    if (last) { const [y, mo] = last.split('-').map(Number), x = ymd(new Date(y, mo, 1)); if (x > d) d = x; }
    if (m.since > d) d = m.since;
    for (let i = 0; i < 500 && P.length <= n + 2 * T; i++, d = addDays(d, 1)) for (const s of slots.filter(s => s.day === wd(d) && !(s.skip || []).includes(d)).sort((a, b) => a.time < b.time ? -1 : 1)) P.push({ l: null, d });
  };
  const day = i => { if (i >= P.length) grow(i); return P[i]?.d || ''; };
  return { mine, P, N, T, start, home, root, day, f };
}
// 다음 결제일. 코치님이 "결제 예정일"을 적어 두었으면 그날
export function payDay(S, m, today, c = ctx(S, m, today)) { return (m.due && m.dueOn) || (c.T ? c.day(c.N) : ''); }

// 한 회차(a부터 z 전날까지)에 쓴 보강 횟수. l: 지금 정하려는 레슨 (휴강으로 쓴 것은 다시 정하는 중이라 빼고, 이미 옮긴 것은 센다)
const usedIn = (c, a, z, l) => c.mine.filter(x => x.mr && c.home(x) >= a && (!z || c.home(x) < z)).reduce((n, x) => n + (+x.mr.mv || 0) + (x !== l && x.status === 'miss' && x.mr.u ? 1 : 0), 0);

// 이 레슨을 회원 사정으로 쉬거나 옮길 때의 규칙. 적용되지 않으면 null
// { n: 회차당 보강 횟수, used, left, by: 보강 기한('' = 결제일을 알 수 없음), last: 회차 마지막 레슨, over: ''|'cnt' 횟수 넘김|'day' 기한 지남, next: 다음 결제 뒤의 레슨 }
export function check(S, m, l, today, c) {
  const R = ruleOf(S); if (!R || !m || !(+m.total > 0)) return null;
  c = c || ctx(S, m, today); const r = c.root(l); if (!inCur(m, r) && !(r.status === 'miss' && r.mr)) return null;
  if (!inCur(m, r)) { const by = r.mr.by || ''; return { n: R.mk, used: R.mk, left: 0, by, last: false, over: 'cnt', next: false }; }   // 지난 회차 레슨의 보강을 또 못 오는 경우
  c.day(c.N); let i = c.P.findIndex(p => p.l === r); if (i < 0) { const h = c.home(r) + r.time; i = c.P.filter(p => p.l && p.d + p.l.time < h).length; }
  const k = i < c.N ? 0 : 1 + Math.floor((i - c.N) / c.T);
  if (k === 0 && !onNow(S, m)) return null;
  const a = k ? c.day(c.N + (k - 1) * c.T) : c.start, z = c.day(c.N + k * c.T), pay = k ? z : payDay(S, m, today, c);
  const last = i === c.N - 1 + k * c.T, used = usedIn(c, a, z, l);
  const by = pay ? addDays(pay, last ? R.last : -R.pre) : '', left = Math.max(0, R.mk - used);
  return { n: R.mk, used, left, by, last, over: left <= 0 ? 'cnt' : by && today > by ? 'day' : '', next: k > 0 };
}
// 이번 회차에 남은 보강 횟수와 기한 (회원 첫 화면). 적용 전이면 null
export function round(S, m, today, c = ctx(S, m, today)) {
  const R = ruleOf(S); if (!R || !c.T || !onNow(S, m)) return null;
  const z = c.day(c.N), pay = payDay(S, m, today, c), used = usedIn(c, c.start, z);
  return { n: R.mk, left: Math.max(0, R.mk - used), by: pay ? addDays(pay, -R.pre) : '' };
}
// 휴강·시간 변경에 붙이는 표시. x: 예외로 보강(기한 없음), ack: 회원이 규정을 확인한 시각
// l.mr = { u: 이 휴강이 보강 1회를 씀, by: 보강 기한, x: 예외, mv: 시간을 바꾸며 쓴 횟수(예외로 바꾸면 0), ack }
export function mark(l, r, { x, mv, ack } = {}) {
  const o = l.mr || {}, q = {}; if (mv || 'mv' in o) q.mv = (+o.mv || 0) + (mv && !x ? 1 : 0); if (ack || o.ack) q.ack = ack || o.ack;
  if (!mv) { if (!x || o.u) q.u = 1; if (r.by) q.by = r.by; if (x) q.x = 1; }
  l.mr = q; return q;
}
// 회원 사정 휴강의 보강 기한. 날씨 휴강 등이나 예외로 정한 것은 ''
export const dueMk = l => l?.status === 'miss' && l.mr && !l.mr.x ? l.mr.by || '' : '';
// 보강 기한이 지났는가 (보강을 아직 안 잡은 휴강만 넣는다)
export const lateMk = (l, date) => !!dueMk(l) && date > dueMk(l);

// ---------- 날씨·공휴일·코치 사정 휴강 (docs/spec/off.md) ----------
// 차감 없음. 보강을 잡지 않으면 자리로 세지 않으므로 다음 결제일이 저절로 한 번 뒤로 간다. l.of = { by: 답 기한, w: 'y'|'n', wt: 답한 때, s: 'c' 코치|'m' 회원 }
export const offOn = S => !!ruleOf(S)?.ot;
// 휴강 처리하기 전에 물어본다: 이 레슨에 새 방식을 쓰는가. 보강 레슨이 또 쉰 것은 다시 묻지 않고 보강 대기에 둔다
export const offFits = (S, l, today) => offOn(S) && !!l.mid && !(l.kind === 'makeup' && l.ref) && !!check(S, memOf(S, l.mid), l, today);
// wt를 함께 적어, 되돌렸다가 다시 휴강했을 때 서버에 남은 옛 답이 들어오지 않게 한다
export function markOff(S, l, today, now = Date.now()) { if (l.status === 'off') l.of = { by: addDays(today, ruleOf(S).wd), wt: now }; }
export function setWant(l, w, s, now = Date.now()) { l.of = { by: l.of.by, w, wt: now, s }; }
// 휴강에서 이어진 마지막 보강 (보강도 쉬어 다시 잡은 것까지 따라간다). 보강이 없으면 자기 자신
const tailOf = (S, l) => { let x = l; for (let i = 0; i < 9; i++) { const k = mkOf(S, x); if (!k) break; x = k; } return x; };
const ansOf = (S, x, today) => mkOf(S, x) ? 'y' : x.mkSkip ? 'n' : x.of.w || (today > x.of.by ? 'n' : '');
// '' 새 방식이 아님 | 'wait' 답 기다림 | 'want' 보강하기로 함 | 'no' 연기 | 'mk' 보강 잡힘. 2:1~4:1은 함께 쉰 분이 모두 원해야 보강
export function offState(S, l, today) {
  if (l.status !== 'off' || !l.of) return ''; const e = tailOf(S, l);
  if (e !== l) return !isOut(e) ? 'mk' : e.status === 'off' ? e.mkSkip ? 'no' : 'want' : '';   // 잡은 보강도 날씨로 쉬었으면 다시 잡을 것, 회원 사정으로 못 왔으면 더 알릴 것이 없다
  const a = [l, ...S.lessons.filter(x => x !== l && x.status === 'off' && x.of && x.date === l.date && x.time === l.time && sameTeam(S, l.mid, x.mid) && !isEnd(memOf(S, x.mid)))].map(x => ansOf(S, x, today));
  return a.includes('n') ? 'no' : a.includes('') ? 'wait' : 'want';
}
// 보강을 잡아야 하는 휴강인가 (연기하기로 했거나 답을 기다리는 것은 빼고)
export const wantMk = (S, l, today) => needMk(S, l) && (l.status !== 'off' || !l.of || offState(S, l, today) === 'want');
// 이 휴강으로 바뀌는 날: p0 → p1 결제일, e0 → e1 회차 마지막 레슨일. 알 수 없으면 ''
export function offDays(S, l, today) {
  const m = memOf(S, l.mid), no = { p0: '', p1: '', e0: '', e1: '' }; if (!m || !(+m.total > 0) || !inCur(m, l) || (e => e !== l && (!isOut(e) || e.status !== 'off'))(tailOf(S, l))) return no;
  const a = ctx(S, m, today, l), b = ctx(S, m, today); a.day(a.N); const i = a.P.findIndex(p => p.l === l); if (i < 0) return no;
  if (i >= a.N) return no;                         // 다음 회차의 레슨: "다음 결제일"은 그대로다
  const n = a.N; return { p0: payDay(S, m, today, a), p1: payDay(S, m, today, b), e0: n ? a.day(n - 1) : '', e1: n ? b.day(n - 1) : '' };
}
// 회원 첫 화면에 보일 휴강 (member-share.js가 씀). 사유와 다른 분의 답은 넣지 않는다
export function offViewOf(S, m, today) {
  if (!offOn(S)) return [];
  const pre = openPrepays(S, m).length > 0;
  return S.lessons.filter(l => l.mid === m.id && l.status === 'off' && l.of).map(l => ({ l, st: offState(S, l, today) }))
    .filter(({ l, st }) => st && (st === 'wait' || st === 'want' || l.of.by >= addDays(today, -14))).sort((a, b) => a.l.date + a.l.time < b.l.date + b.l.time ? 1 : -1).slice(0, 6).map(({ l, st }) => {
      const x = offDays(S, l, today), k = st === 'mk' && tailOf(S, l), tm = S.lessons.some(y => y !== l && y.status === 'off' && y.of && y.date === l.date && y.time === l.time && sameTeam(S, l.mid, y.mid));
      return { id: String(l.id), d: l.date, t: l.time, st, w: l.of.w || '', wt: l.of.wt || 0, by: l.of.by, ask: !mkOf(S, l) && !l.mkSkip && today <= l.of.by, ...(tm ? { tm: true } : {}), p0: pre ? '' : x.p0, p1: pre ? '' : x.p1, e0: x.e0, e1: x.e1, ...(pre ? { pre: true } : {}), ...(k ? { mt: { d: k.date, t: k.time } } : {}), ...(!inCur(m, l) && (!k || inCur(m, k)) ? { nx: true } : {}) };
    });
}
// 회원이 남긴 답을 옮긴다 (listOffs 결과). 날짜가 다르거나 더 나중에 적은 답이 있으면 두고, 보강을 이미 잡은 것도 둔다. 바뀐 레슨을 돌려준다
export function takeOffs(S, list) {
  const by = new Map(S.lessons.map(l => [l.id, l])), out = [];
  for (const a of list) { const l = by.get(a.lid), t = Date.parse(a.at); if (!l || l.mid !== a.mid || l.status !== 'off' || !l.of || l.date !== a.d || !['y', 'n'].includes(a.w) || !(t > (l.of.wt || 0)) || mkOf(S, l)) continue; const same = l.of.w === a.w; setWant(l, a.w, 'm', t); if (!same) out.push(l); }
  return out;
}

// ---------- 결제할 금액 ----------
export function payAmt(S, m) {
  const u = unpaid(S, m)[0]; if (u) return Math.round(+u.amt || 0);
  const p = S.products.find(x => x.k === m.plan); if (!p) return 0;
  const f = priceOf(S, p, m), names = String(startPay(S, m)?.disc || '').split('+').filter(Boolean);   // 지난번 할인을 그대로 이어서 본다
  return Math.round((S.discounts || []).filter(x => names.includes(x.n)).reduce((v, x) => v - f * (+x.v || 0) / 100, f));
}

// ---------- 그룹 ----------
export const gKey = (g, p) => 'g:' + g.id + ':' + gPid(g, p);
const gHere = (p, d) => !(d < (p.since || '')) && !(p.outs || []).some(([a, b]) => d >= a && (b ? d < b : !!p.out));
const gCls = (S, g, p) => S.lessons.filter(l => l.gid === g.id && !isGm(l) && gHere(p, l.date));
const cutOf = (p, d) => (p.cut || []).includes(d), absOf = (p, d) => (p.abs || []).includes(d);
// 이날 불참에 새 규칙이 적용되는가: 켤 때 있던 반원은 그때까지 산 횟수를 다 쓴 다음 수업부터
export function gOn(S, g, p, date) {
  const R = ruleOf(S); if (!R) return false; if (!R.was.includes(gKey(g, p))) return true;
  const at = new Map((S.hist || []).filter(e => e.ev === 'gpay').map(e => [e.pay, e.t])), k = gPid(g, p);
  const old = (+(p.total ?? 4) || 0) + gPays(S, g, p).filter(x => !(at.get(x.id) >= R.at)).reduce((a, x) => a + (+x.c || 0), 0);
  const used = (+p.base || 0) + gCls(S, g, p).filter(l => l.date < date && (l.status === 'ok' || l.status === 'plan') && (!absOf(p, l.date) || cutOf(p, l.date))).length
    + (p.mk || []).filter(d => d < date).length + S.lessons.filter(l => l.gid === g.id && isGm(l) && l.date < date && (l.status === 'ok' ? (l.here || l.who) : l.status === 'plan' ? l.who : []).includes(k)).length;
  return used >= old;
}
// 회원 사정 불참을 어떻게 셀지: 'cut' 보강 없이 1회 차감 | 'mk' 보강 대기
export const gHow = (S, g, p, date) => gOn(S, g, p, date) && !ruleOf(S).gmk ? 'cut' : 'mk';
export function gPayDay(S, g, p, today) {
  const u = gPays(S, g, p).filter(x => x.un && x.dueOn).map(x => x.dueOn).sort()[0]; if (u) return u;
  const n = Math.max(0, gLeft(S, g, p)), k = gPid(g, p);
  const ds = S.lessons.filter(l => l.gid === g.id && l.status === 'plan' && (isGm(l) ? l.who.includes(k) : gHere(p, l.date) && (!absOf(p, l.date) || cutOf(p, l.date)))).map(l => l.date).sort();
  if (ds.length <= n) {
    const sl = (S.slots || []).filter(s => s.gid === g.id), last = (S.gen || []).slice().sort().at(-1); let d = today;
    if (last) { const [y, m] = last.split('-').map(Number), x = ymd(new Date(y, m, 1)); if (x > d) d = x; }
    if (sl.length && !g.end && !p.out) for (let i = 0; i < 500 && ds.length <= n; i++, d = addDays(d, 1)) for (const s of sl) if (s.day === wd(d) && !(s.skip || []).includes(d)) ds.push(d);
  }
  return ds[n] || '';
}
export function gPayAmt(S, g, p) {
  const ps = gPays(S, g, p), u = ps.find(x => x.un); if (u) return Math.round(+u.amt || 0);
  const z = ps.filter(x => +x.c > 0).sort((a, b) => a.date < b.date ? -1 : 1).at(-1), q = S.products.find(x => x.k === z?.plan) || S.products.find(x => x.type === 'group');
  return Math.round(+(q?.f ?? z?.amt) || 0);
}

// ---------- 회원 화면에 보낼 칸 (member-share.js가 씀) ----------
// pay: 다음 결제 { d: 날짜('' = 미정), amt, done: 다음 회차를 이미 결제함 }, rl: 이번 회차 보강 { n, left, by, txt }, r: 레슨 id → { n, left, by, last, over }
export function viewOf(S, m, today) {
  if (!ruleOf(S) || !(+m.total > 0)) return null;
  const c = ctx(S, m, today), R = ruleOf(S), x = round(S, m, today, c), r = {};
  for (const l of c.mine) if (l.status === 'plan' && l.date >= today) { const y = check(S, m, l, today, c); if (y) r[l.id] = { n: y.n, left: y.left, by: y.by, last: y.last, over: y.over }; }
  return { pay: { d: payDay(S, m, today, c), amt: payAmt(S, m), done: openPrepays(S, m).length > 0 }, txt: R.txt, ...(x ? { rl: x } : {}), r };
}
// r: { g: 1, mk: 불참해도 보강 대기에 들어감 }
export function gViewOf(S, g, p, today) {
  const R = ruleOf(S); if (!R) return null; const r = {};
  for (const l of S.lessons) if (l.gid === g.id && !isGm(l) && l.status === 'plan' && l.date >= today && gHere(p, l.date) && !absOf(p, l.date) && gOn(S, g, p, l.date)) r[l.id] = { g: 1, ...(R.gmk ? { mk: 1 } : {}) };
  return { pay: { d: gPayDay(S, g, p, today), amt: gPayAmt(S, g, p), done: false }, txt: R.gmk ? '개인 사정으로 못 오시면 보강 대기에 들어가요.' : R.gtxt, r };
}
