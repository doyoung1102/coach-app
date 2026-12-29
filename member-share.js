// 매치업 — 회원 화면에 보낼 내용 만들기와 서버 호출 (docs/spec/member-view.md). 코치 앱에서 불러 써요.
// 원칙: 회원에게 보낼 칸은 여기서 하나하나 골라 담는다(회원 기록을 통째로 넘기지 않는다). 남은 횟수는 logic.js 계산을 그대로 쓴다.
// 이름·링크 값을 console에 찍지 않는다.

import { leftOf, inCur, isEnd, numOf, rnState, mkOf, mkFrom } from './logic.js';
import { urlOf } from './clip.js';

const at = l => l.date + l.time;
const asc = (a, b) => at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0;

// 맨 위에 고정한 노트(n.pin). 영상 보관 기간이 끝나 보여 줄 것이 없으면 고정으로 보지 않는다. 최근 30개보다 오래돼도 보낸다
export const pinned = (n, today) => !!n.pin && !!(n.t || /^https:\/\//.test(n.v || '') || urlOf(n, today));
// 댓글이 붙는 노트 번호. 노트에는 id가 없어 내용으로 만든다(어느 기기에서 계산해도 같음). 내용이 바뀌는 일(영상 지우기)이 있으면 바꾸기 전 번호를 n.k에 적어 둔다
export function noteRef(n) {
  if (n.k) return String(n.k);
  let a = 0xdeadbeef, b = 0x41c6ce57;              // cyrb53
  for (const c of JSON.stringify([n.d || '', n.t || '', n.v || '', n.c?.p || ''])) { const x = c.codePointAt(0); a = Math.imul(a ^ x, 2654435761); b = Math.imul(b ^ x, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 'n' + (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
// 회원 한 명의 화면 내용. 종료한 회원은 null (서버에서 볼 수 없게 됨)
// notesFrom: 이날부터 쓴 노트만, today: 'YYYY-MM-DD'
// cmt: 노트 댓글을 받는지 (req와 같은 방식. true면 노트마다 번호 k를 함께 보냄)
// req: 변경 신청을 받는지 (서버 준비가 됐고 코치 앱에 승인 화면이 있을 때만 true → 회원 화면에 신청 버튼이 보임)
// hol: 공휴일에 레슨할지 물어보는지 (서버 준비가 됐을 때만 true → 코치가 물어보거나 확정한 레슨에 h를 붙인다, docs/spec/holiday-ask.md)
const holOf = l => l.hq && l.hq.d === l.date && ['ask', 'go'].includes(l.hq.a) ? { a: l.hq.a, n: String(l.hq.n || '') } : null;   // 레슨을 옮기면 무시
// rn: 재등록 의사를 물어보는지 (서버 준비가 됐고 코치가 설정을 켰을 때만 true, docs/spec/stage3b.md)
//   s: 어느 등록분인지, a: 'ask' 물어보는 중 | 'ok' 코치가 확정함, until: 이날까지 답할 수 있음(마지막 회차 뒤에만)
//   무엇으로 확정했는지는 보내지 않는다. 기간이 지났는지는 회원 화면과 서버가 한국 날짜로 직접 본다
function rnOut(S, m, today) {
  const x = rnState(S, m, today); if (!x) return null;
  return { s: String(m.since || ''), a: x.a === 'go' || x.a === 'stop' ? 'ok' : 'ask', ...(x.k === 'hold' ? { until: x.until } : {}) };
}
// 휴강과 보강 짝 (docs/spec/stage4a.md). mf: 보강 레슨의 원래 휴강한 날, mt: 휴강한 레슨에 잡힌 보강 { d, t }. 짝이 없으면 칸도 없다. 휴강 사유는 보내지 않는다
const mfOf = (S, l) => { const x = mkFrom(S, l); return x ? { mf: x.date } : {}; };
const mtOf = (S, l) => { const x = mkOf(S, l); return x ? { mt: { d: x.date, t: x.time } } : {}; };
export function buildView(S, m, { notesFrom, today, req, cmt, hol, rn }) {
  if (!m || isEnd(m)) return null;
  const mine = S.lessons.filter(l => l.mid === m.id);
  const total = +m.total || 0, left = leftOf(S, m), rv = rn ? rnOut(S, m, today) : null;
  return {
    v: 1, ...(req ? { req: true } : {}), ...(cmt ? { cmt: true } : {}), ...(hol ? { hol: true } : {}), ...(rv ? { rn: rv } : {}), name: String(m.name || ''), place: String(S.venue?.name || ''), coach: String(S.coach || ''),
    total, left, done: Math.max(0, total - left),
    next: mine.filter(l => l.status === 'plan' && l.date >= today).sort(asc).slice(0, 12)
      .map(l => { const h = hol ? holOf(l) : null; return { ...(req || h ? { id: String(l.id) } : {}), d: l.date, t: l.time, dur: +l.dur || 30, mk: l.kind === 'makeup', ...mfOf(S, l), ...(h ? { h } : {}) }; }),
    past: mine.filter(l => l.status !== 'plan' && inCur(m, l)).sort(asc).reverse().slice(0, 60)
      .map(l => ({ d: l.date, t: l.time, st: l.status, n: ['ok', 'noshow'].includes(l.status) ? numOf(S, m, l) : null, mk: l.kind === 'makeup', ...mfOf(S, l), ...mtOf(S, l) })),
    notes: !notesFrom ? [] : (m.notes || []).filter(n => n.d >= notesFrom).filter((n, i, a) => i >= a.length - 30 || pinned(n, today)).reverse()
      .map(n => ({ ...(cmt ? { k: noteRef(n) } : {}), ...(pinned(n, today) ? { pin: true } : {}), d: n.d, t: String(n.t || ''), v: /^https:\/\//.test(n.v || '') ? n.v : '', ...(urlOf(n, today) ? { c: urlOf(n, today), cx: n.c.x } : {}) })),
  };
}

// 링크를 만든 회원들 것만 (links: listLinks 결과). 삭제한 회원은 빼면 서버가 줄을 지운다
export const buildItems = (S, links, today, req, cmt, hol, rn) => links.flatMap(k => {
  const m = S.members.find(x => x.id === k.mid);
  return m ? [{ mid: k.mid, data: buildView(S, m, { notesFrom: k.notesFrom, today, req, cmt, hol, rn }) }] : [];
});

// ---------- 서버 호출 (sb: 로그인한 supabase 클라이언트) ----------
// SQL을 아직 실행하지 않았으면 code가 'NO_SQL'인 오류를 던진다 → 화면에는 준비 안내만
async function rpc(sb, fn, args) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) { const e = new Error(fn); e.code = ['PGRST202', '42883'].includes(error.code) ? 'NO_SQL' : error.code; throw e; }
  return data;
}
export const listLinks = sb => rpc(sb, 'mv_list');                         // [{ mid, notesFrom, firstAt, lastAt, hasPin, locked, on, ver }]
export const makeLink = (sb, mid) => rpc(sb, 'mv_link', { p_mid: mid });   // 링크 값(한 번만 받음). 다시 만들면 옛 링크는 끊긴다
export const resetPin = (sb, mid) => rpc(sb, 'mv_reset_pin', { p_mid: mid });
export const cutLink = (sb, mid) => rpc(sb, 'mv_cut', { p_mid: mid });
export const linkUrl = (token, base) => new URL('member.html', base).href + '#' + token;
export const inviteText = (S, m, url) => `${m.name}님, 남은 레슨과 다음 레슨을 볼 수 있는 화면이에요 🎾\n${url}\n처음 열 때 숫자 6자리 비밀번호를 정해 주세요. 본인만 보는 링크이니 다른 분께 전달하지 말아 주세요.`;

// 저장(save_coach_state)이 성공한 직후에만 부른다. snap: 방금 저장한 내용, version: 그때 받은 버전
// 돌려주는 값: 바뀐 회원 수, -1(그사이 버전이 바뀜 → 다음 저장 때 다시)
export async function pushViews(sb, snap, version, today, req, cmt, hol, rn) {
  const links = await listLinks(sb);
  if (!links.length) return 0;
  return rpc(sb, 'mv_push', { p_version: version, p_items: buildItems(snap, links, today, req, cmt, hol, rn) });
}

// ---------- 레슨 변경 신청 (supabase-member-request.sql) ----------
// [{ id, mid, kind: 'move'|'off', lid, d, t, wants: [{d,t}], memo, st: 'wait'|'ok'|'no'|'cancel', pick, reply, at, doneAt }]
export const listRequests = sb => rpc(sb, 'mv_req_list');
// 신청한 레슨이 지금도 그대로인가: 'ready' | 'changed'(그사이 옮김) | 'done'(이미 처리함) | 'gone'(지움)
export function requestState(S, r) {
  const l = S.lessons.find(x => x.id === r.lid && x.mid === r.mid);
  if (!l) return 'gone';
  if (l.status && l.status !== 'plan') return 'done';
  return l.date === r.d && l.time === r.t ? 'ready' : 'changed';
}
// 서버에 승인·거절을 먼저 적고, true일 때만 코치 앱이 레슨을 바꾼다 (취소됐거나 다른 기기가 먼저 처리했으면 false)
export const finishRequest = (sb, id, ok, { pick = null, reply = '' } = {}) => rpc(sb, 'mv_req_done', { p_id: id, p_ok: ok, p_pick: pick, p_reply: reply });

// ---------- 노트 댓글 (supabase-member-comment.sql) ----------
// [{ id, mid, k: 노트 번호, who: 'm'회원|'c'코치, t, at, nw: 회원이 새로 남겨 아직 안 봄 }] 오래된 것부터
export const listComments = sb => rpc(sb, 'mv_cmt_list');
// id: 보내기 전에 crypto.randomUUID()로 한 번 만들고, 실패해서 다시 보낼 때도 같은 id를 쓴다(두 번 남지 않게)
// 돌려주는 st: 'ok' | 'empty' | 'gone'(회원 화면에 없는 노트이거나 링크 없음) | 'many'(한 노트에 100개)
export const addComment = (sb, mid, id, k, text) => rpc(sb, 'mv_cmt_add', { p_mid: mid, p_id: id, p_k: k, p_body: text });
export const delComment = (sb, id) => rpc(sb, 'mv_cmt_del', { p_id: id });            // 코치 글만. true면 지움
export const seenComments = (sb, ids) => rpc(sb, 'mv_cmt_seen', { p_ids: ids });     // 화면에 보여 준 것만

// ---------- 공휴일 레슨 여부 (supabase-member-holiday.sql) ----------
// [{ mid, lid, d, t, ans: 'go'할게요|'off'쉴게요, at }] 오늘 이후 레슨만. 레슨의 날짜·시각이 d, t와 같을 때만 그 레슨의 답이다
export const listAnswers = sb => rpc(sb, 'mv_ans_list');

// ---------- 재등록 의사 (supabase-member-renew.sql) ----------
// [{ mid, s: 어느 등록분(그때의 since), ans: 'go' 이어서|'stop' 이번까지만|'think' 고민 중, at }]
// r.mid === m.id && r.s === (m.since || '')일 때만 그 회원의 지금 답이다. 답만으로는 일정·횟수·결제가 바뀌지 않는다
export const listRenews = sb => rpc(sb, 'mv_renew_list');
