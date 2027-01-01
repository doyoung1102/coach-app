// 개인레슨 상담 (docs/spec/ask.md): 그룹 반원이 요청하면 코치 앱에 쌓아 두고 상태를 적는다. 일정·횟수·결제는 바꾸지 않는다
// S.asks = [{ id, gid, pid, name, gn, days:[0~6], slots:['am'|'pm'|'eve'], at, st, stAt, memo?, memoAt?, log:[{ t, to }] }] — 지우지 않는다
import { gPid } from './logic.js';
import { ruleOf } from './rule.js';
export const ASK_ST = { wait: '대기', talk: '상담 중', done: '전환 완료', hold: '보류', cancel: '회원이 취소' };
export const SLOT_T = { am: '오전', pm: '오후', eve: '저녁' };
const DAY_T = '일월화수목금토', ORD = [1, 2, 3, 4, 5, 6, 0], ms = v => typeof v === 'number' ? v : Date.parse(v) || 0;
const days = a => ORD.filter(d => (Array.isArray(a) ? a : []).includes(d)), slots = a => Object.keys(SLOT_T).filter(k => (Array.isArray(a) ? a : []).includes(k));
export const wantTxt = a => [days(a.days).map((d, i, l) => DAY_T[d] + (l.length === 1 ? '요일' : '')).join('·'), slots(a.slots).map(k => SLOT_T[k]).join('·')].filter(Boolean).join(' / ') || '요일·시간대는 안 고르셨어요';
export const asksOf = S => (S.asks || []).slice().sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
export const askTodo = S => asksOf(S).filter(a => a.st === 'wait');
const put = (a, st, t) => { a.st = st; a.stAt = t; a.log = [...(a.log || []), { t, to: st }]; };
// 서버에서 받은 요청을 옮긴다. 코치님이 이미 상태를 바꾼 요청은 회원 취소로 덮지 않는다. 돌려주는 값: { add: [새 요청], off: [취소] }
export function takeAsks(S, list) {
  const out = { add: [], off: [] };
  for (const r of (Array.isArray(list) ? list : []).slice().sort((a, b) => ms(a.at) - ms(b.at))) {
    const old = (S.asks || []).find(a => a.id === r.id), at = ms(r.at);
    if (old) { if (r.st === 'cancel' && old.st === 'wait') { put(old, 'cancel', Math.max(ms(r.offAt) || at, (old.stAt || 0) + 1)); out.off.push(old); } continue; }
    if (r.st !== 'wait' || !r.id || !at) continue;
    for (const g of S.groups || []) for (const p of g.people || []) if ('g:' + g.id + ':' + gPid(g, p) === r.mid) {
      const a = { id: String(r.id), gid: g.id, pid: gPid(g, p), name: String(p.name || ''), gn: String(g.name || ''), days: days(r.days), slots: slots(r.slots), at, st: 'wait', stAt: at, log: [{ t: at, to: 'wait' }] };
      S.asks = [...(S.asks || []), a]; out.add.push(a);
    }
  }
  return out;
}
// 회원이 취소한 적이 있는 요청은 "대기"로 되돌릴 수 없다 (서버에 취소로 남아 다시 취소가 되므로). 다른 상태로는 바꿀 수 있다
export const askGone = a => (a.log || []).some(x => x.to === 'cancel');
export function setAsk(S, id, st, now = Date.now()) {
  const a = (S.asks || []).find(x => x.id === id); if (!a || a.st === st || !['wait', 'talk', 'done', 'hold'].includes(st) || (st === 'wait' && askGone(a))) return false;
  put(a, st, Math.max(now, (a.stAt || 0) + 1)); return true;
}
export function setAskMemo(S, id, memo, now = Date.now()) {
  const a = (S.asks || []).find(x => x.id === id), v = String(memo || '').trim().slice(0, 500); if (!a || (a.memo || '') === v) return false;
  if (v) a.memo = v; else delete a.memo; a.memoAt = Math.max(now, (a.memoAt || 0) + 1); return true;
}
// 반원 화면으로 보내는 것. 메모·보류인지 전환인지는 보내지 않는다. 숨겼고 진행 중인 요청도 없으면 null
export function askViewOf(S, g, p) {
  const a = asksOf(S).find(x => x.gid === g.id && x.pid === gPid(g, p)), on = !S.askOff, st = a && (['wait', 'talk'].includes(a.st) ? a.st : 'end'), n = +ruleOf(S)?.mk || 0;
  return !on && (!a || st === 'end') ? null : { on, ...(n > 0 ? { n } : {}), ...(a ? { id: a.id, st } : {}) };
}
// 두 기기 합치기: 요청은 모두 남기고, 상태와 메모는 저마다 나중에 적은 쪽
export function mergeAsks(m, t) {
  const out = new Map(), s = JSON.stringify, late = (x, y, k, v) => (+x[k] || 0) !== (+y[k] || 0) ? (+x[k] || 0) > (+y[k] || 0) ? x : y : (x[v] ?? '') >= (y[v] ?? '') ? x : y;   // 같은 때면 늘 같은 쪽(기록의 마지막 줄과 같게)
  for (const a of [...(t || []), ...(m || [])]) {
    const b = out.get(a.id); if (!b) { out.set(a.id, JSON.parse(s(a))); continue; }
    const c = late(a, b, 'stAt', 'st'), d = late(a, b, 'memoAt', 'memo'), o = { ...b, st: c.st, stAt: c.stAt }; delete o.memo; delete o.memoAt;
    if (d.memo) o.memo = d.memo; if (d.memoAt) o.memoAt = d.memoAt;
    o.log = [...new Map([...(a.log || []), ...(b.log || [])].map(x => [x.t + x.to, x])).values()].sort((x, y) => x.t - y.t || (x.to < y.to ? -1 : 1)); out.set(a.id, o);
  }
  return [...out.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}
