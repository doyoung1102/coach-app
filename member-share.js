// 매치업 — 회원 화면에 보낼 내용 만들기와 서버 호출 (docs/spec/member-view.md). 코치 앱에서 불러 써요.
// 원칙: 회원에게 보낼 칸은 여기서 하나하나 골라 담는다(회원 기록을 통째로 넘기지 않는다). 남은 횟수는 logic.js 계산을 그대로 쓴다.
// 이름·링크 값을 console에 찍지 않는다.

import { leftOf, inCur, isEnd, numOf } from './logic.js';
import { urlOf } from './clip.js';

const at = l => l.date + l.time;
const asc = (a, b) => at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0;

// 맨 위에 고정한 노트(n.pin). 영상 보관 기간이 끝나 보여 줄 것이 없으면 고정으로 보지 않는다. 최근 30개보다 오래돼도 보낸다
export const pinned = (n, today) => !!n.pin && !!(n.t || /^https:\/\//.test(n.v || '') || urlOf(n, today));
// 회원 한 명의 화면 내용. 종료한 회원은 null (서버에서 볼 수 없게 됨)
// notesFrom: 이날부터 쓴 노트만, today: 'YYYY-MM-DD'
// req: 변경 신청을 받는지 (서버 준비가 됐고 코치 앱에 승인 화면이 있을 때만 true → 회원 화면에 신청 버튼이 보임)
export function buildView(S, m, { notesFrom, today, req }) {
  if (!m || isEnd(m)) return null;
  const mine = S.lessons.filter(l => l.mid === m.id);
  const total = +m.total || 0, left = leftOf(S, m);
  return {
    v: 1, ...(req ? { req: true } : {}), name: String(m.name || ''), place: String(S.venue?.name || ''), coach: String(S.coach || ''),
    total, left, done: Math.max(0, total - left),
    next: mine.filter(l => l.status === 'plan' && l.date >= today).sort(asc).slice(0, 12)
      .map(l => ({ ...(req ? { id: String(l.id) } : {}), d: l.date, t: l.time, dur: +l.dur || 30, mk: l.kind === 'makeup' })),
    past: mine.filter(l => l.status !== 'plan' && inCur(m, l)).sort(asc).reverse().slice(0, 60)
      .map(l => ({ d: l.date, t: l.time, st: l.status, n: ['ok', 'noshow'].includes(l.status) ? numOf(S, m, l) : null, mk: l.kind === 'makeup' })),
    notes: !notesFrom ? [] : (m.notes || []).filter(n => n.d >= notesFrom).filter((n, i, a) => i >= a.length - 30 || pinned(n, today)).reverse()
      .map(n => ({ ...(pinned(n, today) ? { pin: true } : {}), d: n.d, t: String(n.t || ''), v: /^https:\/\//.test(n.v || '') ? n.v : '', ...(urlOf(n, today) ? { c: urlOf(n, today), cx: n.c.x } : {}) })),
  };
}

// 링크를 만든 회원들 것만 (links: listLinks 결과). 삭제한 회원은 빼면 서버가 줄을 지운다
export const buildItems = (S, links, today, req) => links.flatMap(k => {
  const m = S.members.find(x => x.id === k.mid);
  return m ? [{ mid: k.mid, data: buildView(S, m, { notesFrom: k.notesFrom, today, req }) }] : [];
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
export async function pushViews(sb, snap, version, today, req) {
  const links = await listLinks(sb);
  if (!links.length) return 0;
  return rpc(sb, 'mv_push', { p_version: version, p_items: buildItems(snap, links, today, req) });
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
