// 매치업 — 회원 화면에 보낼 내용 만들기와 서버 호출 (docs/spec/member-view.md). 코치 앱에서 불러 써요.
// 원칙: 회원에게 보낼 칸은 여기서 하나하나 골라 담는다(회원 기록을 통째로 넘기지 않는다). 남은 횟수는 logic.js 계산을 그대로 쓴다.
// 이름·링크 값을 console에 찍지 않는다.

import { leftOf, inCur, isEnd, numOf, rnState, mkOf, mkFrom, gPid, gPays, gLeft, gCame, isGm } from './logic.js';
import { urlOf } from './clip.js';
import * as RL from './rule.js';
import { askViewOf } from './ask.js';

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
// 휴강 규칙 (docs/spec/rule.md). rl: 서버 준비가 됐을 때만 true. 계산은 rule.js 값을 그대로 옮긴다. 규칙을 켜지 않았으면 V가 null이라 내용이 전과 똑같다
//   pay: 다음 결제 { d, amt, done }, rtx: 규정 문구, rl: 이번 회차 남은 보강 { n, left, by }, next[i].r: 그 레슨의 규칙(없으면 예전 방식), cut: 회원 사정으로 1회 차감
const ruleOut = V => V ? { pay: V.pay, rtx: String(V.txt || ''), ...(V.rl ? { rl: V.rl } : {}) } : {};
// 날씨·공휴일·코치 사정 휴강의 답 (docs/spec/off.md). of: 서버 준비가 됐을 때만 true. 계산은 rule.js offViewOf 값이고, 여기 적은 칸만 보낸다(휴강 사유와 함께 쉰 분의 이름·답은 보내지 않는다)
//   id·d·t 쉰 레슨, st: 'wait' 답 기다림 | 'want' 보강하기로 함 | 'no' 연기 | 'mk' 보강 잡힘, w: 이 회원의 답 ''|'y'|'n', wt: 그 답의 시각(ms), by: 답할 수 있는 마지막 날, ask: 답을 받는 중, tm: 2:1~4:1
//   p0→p1 결제일, e0→e1 마지막 레슨일, pre: 다음 회차를 이미 결제함, mt: 잡힌 보강 { d, t }, nx: 지난 회차에 쉰 레슨이라 보강은 이번 회차의 1회 (아니면 칸 없음)
export const offOut = a => (a || []).map(o => ({ id: String(o.id), d: o.d, t: o.t, st: o.st, w: o.w || '', wt: +o.wt || 0, by: o.by || '', ask: !!o.ask, tm: !!o.tm, p0: o.p0 || '', p1: o.p1 || '', e0: o.e0 || '', e1: o.e1 || '', pre: !!o.pre, ...(o.nx ? { nx: true } : {}), ...(o.mt ? { mt: { d: o.mt.d, t: o.mt.t } } : {}) }));
export function buildView(S, m, { notesFrom, today, req, cmt, hol, rn, rl, of }) {
  if (!m || isEnd(m)) return null;
  const V = rl ? RL.viewOf(S, m, today) : null, O = of ? offOut(RL.offViewOf?.(S, m, today)) : [];
  const mine = S.lessons.filter(l => l.mid === m.id);
  const total = +m.total || 0, left = leftOf(S, m), rv = rn ? rnOut(S, m, today) : null;
  return {
    v: 1, ...(req ? { req: true } : {}), ...(cmt ? { cmt: true } : {}), ...(hol ? { hol: true } : {}), ...(rv ? { rn: rv } : {}), ...ruleOut(V), ...(O.length ? { off: O } : {}), name: String(m.name || ''), place: String(S.venue?.name || ''), coach: String(S.coach || ''),
    total, left, done: Math.max(0, total - left),
    next: mine.filter(l => l.status === 'plan' && l.date >= today).sort(asc).slice(0, 12)
      .map(l => { const h = hol ? holOf(l) : null, r = V?.r?.[l.id]; return { ...(req || h || r ? { id: String(l.id) } : {}), d: l.date, t: l.time, dur: +l.dur || 30, mk: l.kind === 'makeup', ...mfOf(S, l), ...(h ? { h } : {}), ...(r ? { r } : {}) }; }),
    past: mine.filter(l => l.status !== 'plan' && inCur(m, l)).sort(asc).reverse().slice(0, 60)
      .map(l => ({ d: l.date, t: l.time, st: l.status, n: ['ok', 'noshow'].includes(l.status) ? numOf(S, m, l) : null, mk: l.kind === 'makeup', ...mfOf(S, l), ...mtOf(S, l), ...(V && l.status === 'noshow' && l.why === '회원' ? { cut: true } : {}) })),
    notes: !notesFrom ? [] : (m.notes || []).filter(n => n.d >= notesFrom).filter((n, i, a) => i >= a.length - 30 || pinned(n, today)).reverse()
      .map(n => ({ ...(cmt ? { k: noteRef(n) } : {}), ...(pinned(n, today) ? { pin: true } : {}), d: n.d, t: String(n.t || ''), v: /^https:\/\//.test(n.v || '') ? n.v : '', ...(urlOf(n, today) ? { c: urlOf(n, today), cx: n.c.x } : {}) })),
  };
}

// ---------- 그룹 반원 (docs/spec/update2.md 1단계) ----------
// 반원은 S.members가 아니라 반 안에 있다. 링크의 mid는 'g:<반 id>:<반원 id>' (id가 없는 옛 반원은 'i0'처럼 반 안의 순서). 서버의 mv_mids와 같은 모양
export const gMid = (g, p) => 'g:' + g.id + ':' + gPid(g, p);
// 링크의 mid가 누구인지: { m } 회원 | { g, p } 반원(뺀 반원·없앤 반도) | null 없음
export function findWho(S, mid) {
  const m = S.members.find(x => x.id === mid); if (m) return { m };
  if (String(mid).startsWith('g:')) for (const g of S.groups || []) for (const p of g.people || []) if (gMid(g, p) === mid) return { g, p };
  return null;
}
// 반원 한 명의 화면 내용. 반에서 뺀 반원과 없앤 반은 null (서버에서 볼 수 없게 됨)
// 연락처, 다른 반원의 이름·인원수, 금액, 휴강 사유는 보내지 않는다. 변경 신청·공휴일·재등록·댓글 표시도 없어 회원 화면에 그 버튼이 나오지 않는다
// total: 가장 최근에 등록한 횟수 (남은 횟수는 여러 번 등록한 것이 이어져서 이보다 많을 수 있다)
// st: 'ok' 참석 | 'abs' 결석 | 'off' 휴강. 앞으로의 수업에 결석을 미리 적어 두었으면 abs: true
// rl이 있으면 다음 결제·규정과, 불참 신청을 받을 수업의 id·r을 더 보낸다. cut: 보강 없이 1회 차감하는 불참
// 그룹 휴강 (docs/spec/goff.md). 계산은 rule.js goffViewOf 값이고, 여기 적은 칸만 보낸다(다른 반원의 이름·답·희망 인원수는 보내지 않는다)
//   st: 'wait' 답 기다림·코치 확정 전 | 'want' 보강하기로 함 | 'mk' 보강 잡힘 | 'dc' 휴강 할인, w: 'y' 보강 | 'n' 할인, min: 보강 최소 인원, ea: 할인받으면 얼마인지(모르면 칸 없음), amt: 확정된 할인액
export const goffOut = a => (a || []).map(o => ({ g: true, id: String(o.id), d: o.d, t: o.t, st: o.st, w: o.w || '', wt: +o.wt || 0, by: o.by || '', ask: !!o.ask, min: +o.min || 3, ...(o.nx ? { nx: true } : {}), ...(+o.ea > 0 ? { ea: +o.ea } : {}), ...(+o.amt > 0 ? { amt: +o.amt } : {}), ...(o.mt ? { mt: { d: o.mt.d, t: o.mt.t } } : {}) }));
// 개인레슨 상담 (docs/spec/ask.md). ak: 서버 준비가 됐을 때만 true. on: 새로 요청할 수 있는지, n: 회차당 보강 횟수, id·st: 마지막 요청('wait' | 'talk' | 'end'). 메모와 보류·전환 여부는 보내지 않는다
export const askOut = q => !q ? null : { on: !!q.on, ...(+q.n > 0 ? { n: +q.n } : {}), ...(q.id ? { id: String(q.id), st: ['wait', 'talk'].includes(q.st) ? q.st : 'end' } : {}) };
export function buildGView(S, g, p, { today, rl, of, ak }) {
  if (!g || !p || g.end || p.out) return null;
  const V = rl ? RL.gViewOf(S, g, p, today) : null, O = of ? goffOut(RL.goffViewOf?.(S, g, p, today)) : [], cut = d => V && (p.cut || []).includes(d) ? { cut: true } : {};
  const K = ak ? askOut(askViewOf(S, g, p)) : null, id = gPid(g, p), away = d => (p.outs || []).some(([a, b]) => b && d >= a && d < b), abs = d => (p.abs || []).includes(d);   // away: 반에서 빠져 있던 기간 (logic.js gAway와 같게)
  const mine = S.lessons.filter(l => l.gid === g.id && (isGm(l) ? l.who.includes(id) : l.date >= (p.since || '') && !away(l.date)));
  const st = l => l.status !== 'ok' ? 'off' : (isGm(l) ? gCame(l).includes(id) : !abs(l.date)) ? 'ok' : 'abs';
  const last = gPays(S, g, p).filter(x => +x.c > 0).reduce((a, x) => !a || x.date >= a.date ? x : a, null), total = last ? +last.c : +(p.total ?? 4) || 0, left = Math.max(0, gLeft(S, g, p));
  return {
    v: 1, ...ruleOut(V), ...(O.length ? { off: O } : {}), ...(K ? { ask: K } : {}), grp: String(g.name || '그룹 레슨'), name: String(p.name || ''), place: String(S.venue?.name || ''), coach: String(S.coach || ''), total, left, done: Math.max(0, total - left),
    next: mine.filter(l => l.status === 'plan' && l.date >= today).sort(asc).slice(0, 12).map(l => { const r = V?.r?.[l.id]; return { ...(r ? { id: String(l.id) } : {}), d: l.date, t: l.time, dur: +l.dur || 50, mk: isGm(l), ...(!isGm(l) && abs(l.date) ? { abs: true, ...cut(l.date) } : {}), ...(r ? { r } : {}) }; }),
    past: mine.filter(l => l.status !== 'plan').sort(asc).reverse().slice(0, 60).map(l => ({ d: l.date, t: l.time, st: st(l), n: null, mk: isGm(l), ...(!isGm(l) && st(l) === 'abs' ? cut(l.date) : {}), ...(V && isGm(l) && st(l) === 'abs' && (l.gx || []).includes(id) ? { cut: true } : {}), ...(V && st(l) === 'off' && typeof l.gf?.r?.[id] === 'number' ? { dc: true } : {}) })),
    notes: [],
  };
}
// 링크를 만든 사람들 것만 (links: listLinks 결과). 삭제한 회원은 빼면 서버가 줄을 지운다
// 서버는 한 명이라도 10만 자를 넘으면 전체를 거절한다. 서버가 세는 글자에는 , 와 : 뒤의 빈칸도 들어가므로 넉넉히 센다
const tooBig = d => { const j = JSON.stringify(d); return j.length + (j.match(/[,:]/g) || []).length > 100000; };
// 한 명의 내용이 너무 크거나 만들다 오류가 나면 그 사람만 건너뛴다(화면은 지난번 내용 그대로). 다른 사람 것은 그대로 올라간다
export const buildItems = (S, links, today, req, cmt, hol, rn, rl, of, ak) => links.flatMap(k => {
  try {
    const w = findWho(S, k.mid); if (!w) return [];
    const data = w.m ? buildView(S, w.m, { notesFrom: k.notesFrom, today, req, cmt, hol, rn, rl, of }) : buildGView(S, w.g, w.p, { today, rl, of, ak });
    return tooBig(data) ? [] : [{ mid: k.mid, data }];
  } catch (e) { return []; }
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
// 반원 링크를 만들 수 있는지 (supabase-member-group.sql). SQL 실행 전이면 false, 연결 오류면 던진다(나중에 다시 묻기)
export const groupReady = async sb => { try { return (await rpc(sb, 'mv_group_ready')) === true; } catch (e) { if (e.code === 'NO_SQL') return false; throw e; } };
// 휴강 규칙을 회원 화면에 보내도 되는지 (supabase-member-rule.sql). SQL 실행 전이면 false, 연결 오류면 던진다
export const ruleReady = async sb => { try { return (await rpc(sb, 'mv_rule_ready')) === true; } catch (e) { if (e.code === 'NO_SQL') return false; throw e; } };
export const linkUrl = (token, base) => new URL('member.html', base).href + '#' + token;
export const inviteText = (S, m, url) => `${m.name}님, 남은 레슨과 다음 레슨을 볼 수 있는 화면이에요 🎾\n${url}\n처음 열 때 숫자 6자리 비밀번호를 정해 주세요. 본인만 보는 링크이니 다른 분께 전달하지 말아 주세요.`;

// 저장(save_coach_state)이 성공한 직후에만 부른다. snap: 방금 저장한 내용, version: 그때 받은 버전
// 돌려주는 값: 바뀐 회원 수, -1(그사이 버전이 바뀜 → 다음 저장 때 다시)
export async function pushViews(sb, snap, version, today, req, cmt, hol, rn, rl, of, ak) {
  const links = await listLinks(sb);
  if (!links.length) return 0;
  return rpc(sb, 'mv_push', { p_version: version, p_items: buildItems(snap, links, today, req, cmt, hol, rn, rl, of, ak) });
}

// ---------- 레슨 변경 신청 (supabase-member-request.sql) ----------
// kind 'abs': 그룹 반원의 불참 신청(mid는 'g:반:반원'). ack: 회원이 확인한 규정 { r, rtx } 또는 null, ackAt: 확인한 시각(서버 시계) — supabase-member-rule.sql을 실행한 뒤에만 온다
// [{ id, mid, kind: 'move'|'off'|'abs', lid, d, t, wants: [{d,t}], memo, st: 'wait'|'ok'|'no'|'cancel', pick, reply, at, doneAt, ack, ackAt }]
export const listRequests = sb => rpc(sb, 'mv_req_list');
// 신청한 레슨이 지금도 그대로인가: 'ready' | 'changed'(그사이 옮김) | 'done'(이미 처리함) | 'gone'(지움)
export function requestState(S, r) {
  if (r.kind === 'abs') {                          // 그룹: 레슨은 반의 것이고, 이미 불참으로 적었으면 처리한 것
    const w = findWho(S, r.mid), l = w?.g && !w.g.end && !w.p.out && S.lessons.find(x => x.id === r.lid && x.gid === w.g.id && !isGm(x)); if (!l) return 'gone';
    return (l.status && l.status !== 'plan') || (w.p.abs || []).includes(l.date) ? 'done' : l.date === r.d && l.time === r.t ? 'ready' : 'changed';
  }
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

// ---------- 휴강 답 (supabase-member-off.sql, docs/spec/off.md) ----------
// [{ mid, lid, d: 쉰 레슨의 날짜, w: 'y' 보강을 원해요 | 'n' 미뤄도 괜찮아요, at }] SQL 실행 전이면 code 'NO_SQL'
// 레슨의 날짜가 d와 같을 때만 그 레슨의 답이고, l.of.wt보다 at이 나중일 때만 새 답이다. 답만으로는 일정·횟수·결제가 바뀌지 않는다
export const listOffs = sb => rpc(sb, 'mv_off_list');

// ---------- 개인레슨 상담 (supabase-member-ask.sql, docs/spec/ask.md) ----------
// [{ id, mid: 'g:반:반원', days: [0~6], slots: ['am'|'pm'|'eve'], st: 'wait' | 'cancel', at, offAt: 취소한 시각 또는 null }] 오래된 것부터. SQL 실행 전이면 code 'NO_SQL'
export const listAsks = sb => rpc(sb, 'mv_ask_list');
