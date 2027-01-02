// 매치업 — 코치 회원관리 PWA
// 데이터는 이 기기(localStorage)에 먼저 저장되고, 로그인하면 Supabase로 동기화돼요.

import * as L from './logic.js';
import * as SYNC from './sync.js';
import * as ACC from './account.js';
import * as MV from './member-share.js';
import * as CLIP from './clip.js';
import * as HOL from './holiday.js';
import * as AG from './again.js';
import * as T from './team.js';
import * as RL from './rule.js';
import * as AK from './ask.js';
import { MANNERS, pickOf } from './manner.js';
const { HELD, ymd, md, isEnd, isHold, active } = L;

const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
// 휴강 사유 4가지 (docs/spec/update1.md). 회원 = miss, 나머지 = off. 그 전에 적은 사유(우천, 독감 등)는 적힌 그대로 보인다
const REASONS_OFF = [['날씨', '비·눈·한파'], ['코치', '코치 사정·코트 보수'], ['공휴일', '']];
const whyT = l => ['miss', 'noshow'].includes(l.status) && l.why === '회원' ? '' : l.why || '';   // "회원 휴강 · 회원"처럼 겹치지 않게
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = n => Math.round(+n || 0).toLocaleString('ko-KR') + '원';
const parseD = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const wdOf = s => parseD(s).getDay();
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
let TODAY = ymd(new Date());

// ---------- 상태 ----------
// hist: 레슨 상태가 바뀔 때마다 한 줄씩 쌓이는 기록 (앱 안에서 지우지 않음)
const blank = () => ({ v: 1, coach: '코치', venue: { name: '', lesson: '' }, products: [], discounts: [], members: [], slots: [], groups: [], lessons: [], payments: [], wait: [], pay: { mode: 'rate', rate: 50, hourly: 0 }, gen: [], hist: [], savedAt: 0 });
// 기기 저장은 계정별 (결정 8): coachApp:<계정id>, 로그인 전은 coachApp:guest. 동기화 정보·기준본·보관본도 계정별
const LS = { get: k => localStorage.getItem(k), set: (k, v) => localStorage.setItem(k, v), remove: k => localStorage.removeItem(k), keys: () => Object.keys(localStorage) };
const RECOVERY = /type=recovery/.test(location.hash);   // 비밀번호 재설정 메일 링크로 들어옴 (supabase가 주소를 지우기 전에 봐 둠)
const LINK_ERR = /(^|[#&])error(_code)?=/.test(location.hash);   // 만료·잘못된 메일 링크
let curUid = (() => { try { return window.APP_CONFIG?.SUPABASE_URL ? ACC.sessionUid(LS) : null; } catch (e) { return null; } })();   // 기기에 남은 로그인 정보
const MIG = (() => { try { return ACC.migrateLegacy(LS, curUid); } catch (e) { return { status: 'failed' }; } })();   // 옛 키 → 계정 키 (한 번)
if (MIG.status !== 'none') console.info('storage migrate:', MIG.status);
const EP = ACC.epochs();                           // 계정이 바뀔 때마다 올라감: 그 전에 시작한 받기·올리기 응답은 버린다
// 이 계정이 실제로 읽고 쓰는 키 (옮기기에 실패한 계정은 옛 키 그대로, 동기화 정보도 옛 키)
const dKey = () => ACC.activeKey(curUid, MIG);
const sKey = () => dKey() === ACC.LEGACY ? 'coachSync' : ACC.syncKey(curUid);
let S = load();
const SY = loadSync();                            // 동기화 정보 (데이터 밖, R2)
const DEV = devInfo();                            // 이 기기 id·이름 (R1)
let tab = 'today', filter = null, curDate = TODAY, weekBase = TODAY, undo = null, unlockedId = null;

function load() { try { const d = { ...blank(), ...JSON.parse(localStorage.getItem(dKey()) || '{}') }; delete d.legacyTo; return d; } catch (e) { return blank(); } }
// 기기 저장이 실패하면(저장 공간 가득 참 등) 화면 위에 빨간 안내를 계속 띄우고 백업을 권한다.
// 기록을 지우거나 줄이지 않는다.
// mode (docs/spec/sync.md R3·R16):
//   없음   = 코치님이 고침: savedAt·고친 기기를 적고, 바뀜 표시를 켜고, 올린다
//   'auto' = 레슨 자동 생성 등: savedAt은 그대로, 바뀜 표시를 켜고 올린다
//   'recv' = 서버에서 받은 내용·동기화 정보만 바뀜: 시각·바뀜 표시를 건드리지 않고 올리지 않는다
let editSeq = 0;                                   // 올리는 동안 고친 게 있는지 알기 위한 번호
function save(mode) {
  if (mode !== 'recv') {
    if (mode !== 'auto') S.savedAt = Date.now();
    S.dev = DEV.id; S.devName = DEV.name;
    SY.dirty = true; editSeq++; syncStore();
  }
  let ok = true;
  // 옛 키 모드: 누구 것인지 표시를 데이터에도 적어 둔다 (기기에만, 클라우드로는 안 감)
  try { localStorage.setItem(dKey(), JSON.stringify(dKey() === ACC.LEGACY && MIG.to ? { ...S, legacyTo: ACC.legacyMark(MIG.to) } : S)); } catch (e) { ok = false; }
  const bar = $('saveErr'); if (bar) bar.hidden = ok;
  if (mode !== 'recv') cloudPush();
  return ok;
}
const todayNow = () => ymd(new Date());          // 잠금 판단은 누르는 순간의 날짜로 (자정 직후 TODAY가 늦게 바뀌는 것 방지)

// ---------- 계산 ----------
const mem = id => S.members.find(m => m.id === id);
const grp = id => S.groups.find(g => g.id === id);
const planOf = k => S.products.find(p => p.k === k);
const shown = l => !L.isStale(S, l);              // 종료한 회원의 예정 레슨은 목록에서 숨김
// 계산은 logic.js에 있어요 (테스트: tests/logic.test.mjs)
const usedOf = m => L.usedOf(S, m);
const priceOf = (p, m) => p ? T.priceOf(S, p, m) : 0;   // 이 회원이 낼 금액. 2:1~4:1 팀이면 상품 금액 ÷ 인원
const seqNum = (m, l) => L.seqNum(S, m, l);
const numOf = l => L.numOf(S, l.mid && mem(l.mid), l);
const leftOf = m => L.leftOf(S, m);               // 회원에게 보내는 문구용 (0 밑은 0)
const leftRaw = m => L.leftRaw(S, m);             // 코치 화면용 (넘겨 쓰면 음수)
const needRenew = m => L.needRenew(S, m);
// 코치 화면의 "남은 a/b". 넘겨 쓰면 빨간 굵은 글자, withK면 "(k회 초과)"도 붙임
function leftHtml(m, withK) {
  const a = leftRaw(m), t = `남은 ${a}/${esc(m.total || '-')}`;
  return a < 0 ? `<b class="over">${t}${withK ? ` (${-a}회 초과)` : ''}</b>` : t;
}
function pendingMakeups() {
  return L.needMks(S).filter(l => !l.gid && RL.wantMk(S, l, todayNow()) && (() => { const m = mem(l.mid); return m && !isEnd(m); })())
    .sort((a, b) => a.date.localeCompare(b.date));
}
// 그룹반 1인 회차
const pLeft = (g, p) => L.gLeft(S, g, p);           // 음수면 넘겨 쓴 것 (logic.js)
const leftG = (g, p) => { const n = pLeft(g, p); return n < 0 ? `<b class="over">${-n}회 초과</b>` : `남은 <b class="${n <= 1 ? 'low' : ''}">${n}</b>회`; };
const gLive = () => S.groups.filter(g => !g.end);   // 없앤 반은 숨기고 기록만 남긴다
const gSlots = g => S.slots.filter(s => s.gid === g.id).sort((a, b) => (a.day || 7) - (b.day || 7) || a.time.localeCompare(b.time));
function gWhen(g) {                                 // "화·목 20:00" / "화 20:00, 목 21:00"
  const sl = gSlots(g); if (!sl.length) return `${DAYS[g.day]} ${g.time}`;
  return sl.every(s => s.time === sl[0].time) ? `${sl.map(s => DAYS[s.day]).join('·')} ${sl[0].time}` : sl.map(s => `${DAYS[s.day]} ${s.time}`).join(', ');
}
const gWait = (g, p) => L.gWait(S, g, p), gMin = g => +g.mkMin || 2, gWaits = g => gPeople(g).filter(p => gWait(g, p) > 0);   // 보강을 더 잡아야 하는 반원 (docs/spec/stage4b.md)
const gPeople = g => (g.people || []).filter(p => !p.out);

function addDays(s, n) { const d = parseD(s); d.setDate(d.getDate() + n); return ymd(d); }
const labelOf = l => l.mid ? (mem(l.mid)?.name || '?') : (grp(l.gid)?.name || '그룹') + (L.isGm(l) ? ' 보강' : '');
const packName = p => p.map(labelOf).join('·');   // 함께 하는 팀은 한 줄로 (team.js)
const minT = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const endT = (t, dur) => { const m = +t.slice(0, 2) * 60 + +t.slice(3, 5) + (+dur || 30); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

// ---------- 고정 시간표 → 레슨 자동 생성 ----------
function genMonth(ym, fromDate, slots = S.slots) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  let added = 0;
  for (let d = 1; d <= last; d++) {
    const ds = ym + '-' + String(d).padStart(2, '0');
    if (fromDate && ds < fromDate) continue;
    const w = new Date(y, m - 1, d).getDay();
    for (const s of slots) {
      if (s.day !== w) continue;
      if (s.mid) { const mm = mem(s.mid); if (!mm || isEnd(mm) || (mm.since && ds < mm.since)) continue; }   // 시작일 전에는 만들지 않는다. 시작일은 회원의 since 한 곳에만 적는다
      else { const g = grp(s.gid); if (!g || g.end || (g.since && ds < g.since)) continue; }
      // 처음 만드는 달이면 다른 날에서 이날로 옮겨 온 레슨은 이날의 정규 레슨이 아니다 (정규 레슨을 따로 만든다)
      const dup = S.lessons.some(l => l.date === ds && l.slotId === s.id && (!l.moved || l.moved.date === ds || S.gen.includes(ym))) || (S.gen.includes(ym) && S.lessons.some(l => l.slotId === s.id && l.moved?.date === ds))   // 이미 만든 달만: 이날에서 다른 날로 옮긴 레슨 (v16까지 옮긴 것은 skip에 없음)
        || S.lessons.some(l => l.date === ds && l.time === s.time && (s.mid ? l.mid === s.mid : l.gid === s.gid && !L.isGm(l)));
      if (dup || (s.skip || []).includes(ds)) continue;
      S.lessons.push({ id: uid('l'), date: ds, time: s.time, dur: s.dur || 30, status: 'plan', slotId: s.id, ...(s.mid ? { mid: s.mid } : { gid: s.gid }) });
      added++;
    }
  }
  if (!S.gen.includes(ym)) S.gen.push(ym);
  return added;
}
function autoGen() {
  const d = new Date(); const cur = ymd(d).slice(0, 7);
  const nx = new Date(d.getFullYear(), d.getMonth() + 1, 1); const next = ymd(nx).slice(0, 7);
  let n = cutEarly(); if (!S.rnAt && S.members.length) { S.rnAt = TODAY; n++; }   // 재등록 대기를 처음 연 날 (logic.js rnState)
  for (const ym of [cur, next]) if (!S.gen.includes(ym)) n += genMonth(ym, TODAY);
  if (n) save('auto');                             // 코치님이 고친 게 아니므로 savedAt은 그대로 (R16)
}
// 시작일이 앞날인 회원의 시작일 전 정규 예정 레슨을 뺀다 (다른 기기·옛 버전이 만든 것 포함). 옮긴 레슨·보강은 그대로
function cutEarly() {
  const by = Object.fromEntries(S.members.filter(m => m.since > TODAY).map(m => [m.id, m.since]));
  return L.removeLessons(S, l => by[l.mid] && l.status === 'plan' && l.slotId && !l.moved && l.date >= TODAY && l.date < by[l.mid], 'since').length;
}
// 다른 기기와 합친 뒤: 시작일이 바뀌었거나 고른 회원, 고정 시간이 새로 온 회원만 시작일에 맞춰 다시 채운다. was: 합치기 전 데이터
function fitMerged(was, picked) {
  cutEarly();
  const since = Object.fromEntries(was.members.map(m => [m.id, m.since])), old = new Set(was.slots.map(s => s.id)), ids = new Set(picked);
  for (const m of S.members) if (m.id in since && since[m.id] !== m.since) ids.add(m.id);
  for (const s of S.slots) if (s.mid && !old.has(s.id)) ids.add(s.mid);
  const slots = S.slots.filter(s => ids.has(s.mid));
  if (slots.length) for (const ym of [...S.gen]) if (ym >= TODAY.slice(0, 7)) genMonth(ym, TODAY, slots);
}
// 시작일 전 날짜로 옮기거나 추가하면 남은 횟수에서 안 빠지므로 알리고 묻는다
async function preOk(m, date, okLabel) {
  if (!m?.since || date >= m.since) return true;
  return await ask([`${dayK(date)}은 ${m.name}님 시작일(${dayK(m.since)})보다 앞이에요.`, '이날 레슨은 진행해도 남은 횟수에서 안 빠져요.'], { okLabel, title: '시작일보다 앞이에요' }) === 'ok';
}
// 이번 등록분이 아닌 레슨을 부르는 말: 코치가 정한 시작일 앞이면 "시작일 전 레슨", 재등록 앞이면 "이전 등록분"
function preWord(m, l) { return !l.pre && (m.since > TODAY || (m.begin && m.begin === m.since)) ? '시작일 전 레슨' : '이전 등록분'; }
function slotAdded() { if (genDone) autoGen(); for (const ym of S.gen) if (ym >= TODAY.slice(0, 7)) genMonth(ym, TODAY); }
// 시작일을 바꾼 뒤: 처리하지 않은 정규 예정 레슨만 다시 맞춘다. 따로 옮긴 레슨·보강·지난 레슨은 그대로. 돌려주는 값: 시작일 전에 남은 예정 레슨 수
function refitSlots(m) {
  const from = m.since;
  L.removeLessons(S, l => l.mid === m.id && l.status === 'plan' && l.slotId && !l.moved && l.date >= TODAY && l.date < from, 'since');
  slotAdded();
  return S.lessons.filter(l => l.mid === m.id && l.status === 'plan' && l.date >= TODAY && l.date < from).length;
}
// 새 고정 시간이 앞으로 8주 동안 다른 레슨과 겹치는 날 (reqClash와 같은 규칙). mid: 이 회원의 레슨은 빼고 본다
function slotClash(rows, start, mid) {
  const out = [], a = start > TODAY ? start : TODAY;
  for (let i = 0; i < 56; i++) { const d = addDays(a, i); for (const r of rows) if (r.day === wdOf(d)) { const c = reqClash(d, r.time, r.dur, null, mid); if (c.length) out.push(`${dayK(d)} (${DAYS[r.day]}) ${r.time} · ${c.join(', ')}`); } }
  return out;
}
async function clashOk(rows, start, mid) {
  const c = slotClash(rows, start, mid); if (!c.length) return true;
  return await ask([`다른 레슨과 ${c.length}번 겹쳐요. (앞으로 8주)`, ...c.slice(0, 4), ...(c.length > 4 ? [`그 밖에 ${c.length - 4}번 더 있어요.`] : [])], { okLabel: '그래도 넣기', title: '겹치는 레슨이 있어요' }) === 'ok';
}
// 상품 이름에 적힌 횟수와 실제 횟수가 다르면 실제 횟수를 붙인다
const prodN = p => esc(p.n) + (String(p.n).match(/(\d+)\s*회/)?.[1] === String(p.c) ? '' : ` (${esc(p.c)}회)`);
const minOf = k => +planOf(k)?.min || 30;          // 상품의 1회 시간(분)
const MINS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
const minOpts = v => [...new Set([...MINS, +v || 30])].sort((a, b) => a - b).map(x => `<option value="${x}" ${x === (+v || 30) ? 'selected' : ''}>${x}분</option>`).join('');
// 시작 시간: 시·분을 목록에서 고른다(폰의 시간 입력창은 10분 간격을 무시한다). 값은 숨긴 칸에 'HH:MM'로 넣어 예전 입력칸처럼 읽는다. 10분 단위가 아닌 옛 시간도 고를 수 있다
const p2 = n => String(n).padStart(2, '0');
function timeSel(attr, v = '', first = '') {
  const [h, n] = /^\d\d:\d\d$/.test(v) ? v.split(':') : ['', ''], o = (a, x, u) => a.map(k => `<option value="${k}" ${k === x ? 'selected' : ''}>${+k}${u}</option>`).join('');
  const ns = [...new Set(['00', '10', '20', '30', '40', '50', ...(n ? [n] : [])])].sort();
  return `<span class="tm"><select data-tm="h" ${first ? `id="${first}"` : ''} aria-label="시">${h ? '' : '<option value="">시</option>'}${o([...Array(24)].map((_, i) => p2(i)), h, '시')}</select><select data-tm="m" aria-label="분">${n ? '' : '<option value="">분</option>'}${o(ns, n, '분')}</select><input type="hidden" ${attr} value="${esc(v)}"></span>`;
}
document.addEventListener('change', e => {
  const b = e.target.dataset?.tm && e.target.closest('.tm'); if (!b) return;
  const [h, n] = b.querySelectorAll('select'), i = b.querySelector('input'); if (h.value && !n.value) n.value = '00';
  i.value = h.value && n.value ? `${h.value}:${n.value}` : '';
  for (const t of ['input', 'change']) i.dispatchEvent(new Event(t, { bubbles: true }));
});
const dayOpts = v => [1, 2, 3, 4, 5, 6, 0].map(d => `<option value="${d}" ${d === v ? 'selected' : ''}>${DAYS[d]}</option>`).join('');
// 오늘 레슨을 이미 처리했거나 지운 고정 시간의 오늘 레슨이 남아 있는데 오늘 요일의 고정 시간을 새로 넣으면 오늘은 건너뛴다 (하루에 두 번 차감되지 않게). 건너뛰면 true
function skipDone(s) {
  if (s.day !== wdOf(TODAY) || !S.lessons.some(l => l.date === TODAY && (l.status !== 'plan' || (l.slotId && !S.slots.some(x => x.id === l.slotId))) && (s.mid ? l.mid === s.mid : l.gid === s.gid && !L.isGm(l)))) return false;
  s.skip = [...new Set([...(s.skip || []), TODAY])]; return true;
}
function slotRemoved(s) { L.removeLessons(S, l => l.slotId === s.id && l.status === 'plan' && l.date >= TODAY, 'slot'); }

// ---------- 레슨 상태 바꾸기 ----------
// 처리 시각 저장, 기록 쌓기, 중복 방지는 logic.js의 applyStatus가 해요. 바뀐 게 없으면 null
// 선결제가 있고 남은 0이면 다음 레슨에서 새 등록분이 자동으로 시작된다(logic.js processLesson). 돌려주는 값 { prev, renew } 또는 null
function setStatus(l, st, why, via) {
  if (l.gf?.done && st !== 'off' && !RL.goffUndo(S, l, { via })) return null;   // 정해 둔 할인·보강을 먼저 취소하고 기록한다. 이미 쓴 것이면 바꾸지 않는다
  const t = todayNow(), fit = st === 'off' && l.status !== 'off' && RL.offFits(S, l, t), gw = st === 'off' && l.status !== 'off' ? RL.goffWho(S, l) : [], r = L.processLesson(S, l, st, why, { via, today: t });
  if (r && gw.length) RL.markGoff(S, l, gw, t);  // 그룹: 반원들의 답을 기다린다 (docs/spec/goff.md)
  if (r && fit) RL.markOff(S, l, t);             // 날씨·공휴일·코치 사정: 보강을 원하는지 답을 기다린다 (docs/spec/off.md)
  return r;
}
// rl: 회원 사정 휴강의 규칙(레슨 → rule.js check), cut: 휴강 대신 1회 차감할 레슨
async function markMany(ls, st, why, via, rl, cut = []) {
  ls = ls.slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));   // 같은 회원 여러 레슨은 시간 순서대로
  // 3차 결정 2: 잘못 표기했을 수 있는 레슨이 섞여 있으면 한 번 확인
  const lines = [...new Set(L.batchWarns(S, ls, st, todayNow()).map(w => `${labelOf(w.l)}: ${w.msg}`))];
  if (lines.length) { const r = await ask(lines, { fixLabel: curDate !== TODAY ? '오늘 레슨 보기' : '' }); if (r === 'fix') { curDate = TODAY; return render(); } if (r !== 'ok') return; }
  const us = cut.filter(l => ls.includes(l)).map(l => cutL(l, via)).filter(Boolean), done = ls.filter(l => !cut.includes(l)).map(l => { const r = setStatus(l, st, why, via), q = rl?.get(l); if (r && q) RL.mark(l, q, { x: q.x }); return [l, r]; }).filter(([, r]) => r);
  save(); render();
  const auto = done.filter(([, r]) => r.renew).length;
  const msg = `${done.length || !us.length ? `${done.length}건 ${st === 'ok' ? '진행' : why || st} 처리` : ''}${us.length ? `${done.length ? ' · ' : ''}${us.length}건 회원 사정 차감` : ''}${auto ? ` · 새 등록분 시작 ${auto}명(선결제)` : ''}`;
  toast(msg, done.length || us.length ? () => { for (const u of us.slice().reverse()) u.undo(); for (const [l, r] of done.slice().reverse()) L.undoProcess(S, l, r); save(); render(); jrNext = ''; for (const [l] of done) jrSeen.delete(l.id); if ($('sheet').classList.contains('open') && (rnPop.length || document.querySelector('#sheet [data-act=jrSave]'))) closeSheet(); } : null, null, msg + ' 취소');
  const last = HELD.includes(st) ? [...new Set(done.map(([l]) => l.mid))].filter(id => rnAsk(mem(id))) : [];
  if (last.length) openRn(last);
}

// ---------- 확인 창 (앱 스타일, 브라우저 confirm 대신) ----------
// lines: 왜 확인하는지 (한 줄씩). 돌려주는 값: 'ok'(그래도 처리) / 'fix'(바로 고치러 가기) / 'cancel'
// / 'reload'(다른 탭이 저장해 데이터를 새로 읽느라 닫힘: 아무것도 하지 않는다)
let reqs = [], reqOn = false, reqAt = 0, reqNoAt = 0, reqBusy = false, reqGen = 0;   // 레슨 변경 신청: 받은 목록, 서버가 준비됐는지
let cmts = [], cmtOn = false, cmtAt = 0, cmtNoAt = 0, cmtGen = 0;   // 노트 댓글: 받은 목록, 서버가 준비됐는지
const cmtDraft = new Map();                      // '회원|노트 번호' → { id, t, busy }. 쓰던 글. id는 쓰기 시작할 때 정해 실패해서 다시 보내도 같다
const cmtNew = new Set(), cmtSent = new Set();   // 지금 창에서 "새 댓글"로 보일 것 / 본 것으로 보내는 중인 것
let cmtShown = '';
let rens = [], renOn = false, renAt = 0, renNoAt = 0, renGen = 0, renShown = '';   // 회원이 고른 재등록 의사: 받은 목록, 서버가 준비됐는지
let anss = [], ansOn = false, ansAt = 0, ansNoAt = 0, ansGen = 0, ansShown = '';   // 공휴일 레슨 답: 받은 목록, 서버가 준비됐는지
const reqMine = new Set();                       // 이 기기에서 승인했는데 서버 응답을 못 받은 신청
let askDone = null;
function ask(lines, { okLabel = '그래도 처리', fixLabel = '', title = '한 번 더 확인해 주세요', calm = false } = {}) {
  if (askDone) askDone('cancel');
  $('askTitle').textContent = title;
  $('askMsg').innerHTML = lines.map(x => `<p>${esc(x)}</p>`).join('');
  $('askOk').textContent = okLabel; $('askOk').classList.toggle('calm', calm);
  $('askFix').hidden = !fixLabel; $('askFix').textContent = fixLabel;
  $('ask').classList.add('open');
  $('askCancel').focus();
  return new Promise(res => { askDone = r => { askDone = null; $('ask').classList.remove('open'); res(r); setTimeout(uiFree, 0); }; });
}
$('askOk').onclick = () => askDone?.('ok');
$('askCancel').onclick = () => askDone?.('cancel');
$('askFix').onclick = () => askDone?.('fix');

// ---------- 화면 ----------
const PCQ = matchMedia('(min-width:1024px)');
const isPC = () => PCQ.matches;
PCQ.addEventListener('change', () => render());
const ico = p => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const IC = { dots: ico('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="4.4"/>'), cal: ico('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>'), msg: ico('<path d="M4 5h16v11H10l-5 4v-4H4z"/>'), l: ico('<path d="M15 5l-7 7 7 7"/>'), r: ico('<path d="M9 5l7 7-7 7"/>'), d: ico('<path d="M5 9l7 7 7-7"/>'), u: ico('<path d="M5 15l7-7 7 7"/>'), s: ico('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'), eye: ico('<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>') };
const LOGO = '<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="27" r="16" fill="#DDF04A"/><path d="M17 38L50 80L83 38" fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const dayK = s => `${+s.slice(5, 7)}월 ${+s.slice(8)}일`;
let showDone = false, skipLogin = false, moreView = null, quickAt = 0;
const groupsRenew = () => gLive().flatMap(g => gPeople(g).filter(p => pLeft(g, p) <= 1).map(p => ({ g, p })));
const groupsMk = () => gLive().flatMap(g => gWaits(g).map(p => ({ g, p })));
const dueMembers = () => S.members.filter(m => active(m) && L.isDue(S, m));
const groupsDue = () => gLive().flatMap(g => gPeople(g).filter(p => pLeft(g, p) > 1 && L.gPays(S, g, p).some(x => x.un)).map(p => ({ g, p })));
const dueOnly = () => dueMembers().filter(m => !needRenew(m));   // 재등록할 회원이면 재등록 한 번만 센다
// 재등록 탭의 상태: 'due' 결제 예정 | 'ask' 의사 확인 중 | 'stop' 이번까지만 | 'done' 결제 완료(이번 달에 받았거나 다음 등록분을 미리 받음) | ''
const paidThis = ps => ps.filter(p => !p.un && p.date.startsWith(TODAY.slice(0, 7))).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
function rnStage(m) {
  if (!active(m)) return '';
  if (L.isDue(S, m)) return 'due';
  if (needRenew(m) && !L.paidNext(S, m)) return { go: 'due', stop: 'stop' }[L.rnOf(m)?.a] || 'ask';
  return L.paidNext(S, m) || paidThis(S.payments.filter(p => p.mid === m.id)) ? 'done' : '';
}
const rnStageG = (g, p) => { const ps = L.gPays(S, g, p); return ps.some(x => x.un) ? 'due' : pLeft(g, p) <= 1 ? 'ask' : paidThis(ps) ? 'done' : ''; };
function renewHtml() {
  const ms = S.members.map(m => ({ m, k: rnStage(m) })), gs = gLive().flatMap(g => gPeople(g).map(p => ({ g, p, k: rnStageG(g, p) })));
  const day = d => d ? dayK(d) : '날짜 미정', amt = m => L.unpaid(S, m)[0]?.amt ?? priceOf(planOf(m.plan), m);
  const sub = (m, k) => k === 'due' ? L.isDue(S, m) ? `${day(L.dueDay(S, m))}${amt(m) ? ' · ' + won(amt(m)) : ''}` : '이어가기로 하심 · 날짜 미정'
    : k === 'done' ? (x => x ? `${dayK(x.date)} ${x.how || ''} · ${won(x.amt)}` : '')(L.openPrepays(S, m).at(-1) || paidThis(S.payments.filter(p => p.mid === m.id))) + (L.paidNext(S, m) ? ' · 다음 등록분' : '') : undefined;
  const gsub = (g, p, k) => { const ps = L.gPays(S, g, p), u = ps.find(x => x.un), d = paidThis(ps); return g.name + (k === 'due' ? ` · ${day(u.dueOn)} · ${won(u.amt)}` : k === 'done' ? ` · ${dayK(d.date)} · ${won(d.amt)}` : ` ${DAYS[g.day]}`); };
  const gRow = ({ g, p, k }) => `<button class="li" data-act="gOne" data-g="${esc(g.id)}" data-i="${g.people.indexOf(p)}"><span class="nm">${esc(p.name)}<small>${esc(gsub(g, p, k))}</small></span><span class="r"><span class="n">${leftG(g, p)}</span></span></button>`;
  const sec = (k, t, x, c) => { const a = ms.filter(o => o.k === k), b = gs.filter(o => o.k === k), n = a.length + b.length; if (k === 'due') a.sort((x, y) => (L.dueDay(S, x.m) || '9').localeCompare(L.dueDay(S, y.m) || '9'));
    return !n && k === 'stop' ? '' : `<h2 class="rs"><span class="b ${c}">${t}</span> ${n}명 <small>${x}</small></h2>${a.length ? memList(a.map(o => o.m), '', m => memberRow(m, sub(m, k), waitOf(m) ? waitB(waitOf(m)) : '')) : ''}${b.length ? `<div class="list">${b.map(gRow).join('')}</div>` : ''}${n ? '' : '<p class="meta" style="margin:0 4px 6px">없어요.</p>'}`; };
  return sec('ask', '의사 확인 중', '남은 1회 이하', 'warn') + sec('due', '결제 예정', '아직 안 받음', 'due') + sec('stop', '이번까지만', '마지막 레슨 뒤 종료', 'plan') + sec('done', '결제 완료', '이번 달 결제 · 다음 등록분', 'ok');
}
function careCounts() { return { renew: S.members.filter(needRenew).length + groupsRenew().length, makeup: pendingMakeups().length + groupsMk().length, due: dueOnly().length + groupsDue().length, goff: goffs('ready').length, settle: RL.gSettle(S).length + RL.gUnOut(S).length + RL.gOdd(S).length }; }
const BADGE = { plan: ['예정', 'plan'], ok: ['진행', ''], noshow: ['노쇼·차감', 'noshow'], miss: ['회원 휴강', 'miss'], off: ['휴강', 'off'] };
// 상태 이름표. 회원 사정으로 차감한 레슨은 노쇼와 다르게 보인다 (docs/spec/rule.md)
const bdg = l => l.status === 'noshow' && l.why === '회원' ? ['회원 사정·차감', 'noshow'] : BADGE[l.status] || ['', ''];
// 코치 화면의 "남은 n회". 1회 이하는 빨강, 넘겨 쓰면 "-1회"
const leftN = m => { const a = leftRaw(m); return `<span class="n">남은 <b class="${a <= 1 ? 'low' : ''}">${a}</b>회</span>`; };
// quick: 오늘 화면(예정이면 남은 횟수, PC는 바로 처리 버튼). 아니면 상태만
// 휴강한 날과 보강하는 날에 서로의 날짜 (docs/spec/stage4a.md). short: 좁은 칸
function mkTxt(l, short) {
  const x = L.mkOf(S, l), o = !x && L.mkFrom(S, l);
  return x ? `${short ? '' : '휴강 '}→ ${md(x.date)} ${x.time}${short ? '' : ' 보강'}` : o ? `${md(o.date)}분 보강` : l.kind === 'makeup' ? '보강' : '';
}
function lessonRow(l, quick) {
  const m = l.mid && mem(l.mid), g = l.gid && grp(l.gid);
  const b = bdg(l), plan = l.status === 'plan';
  const sub = [g ? (L.isGm(l) ? L.gmNames(S, l, l.status === 'ok' ? L.gCame(l) : l.who).join(', ') : `${gPeople(g).length}/${g.cap || 8}명`) : '', mkTxt(l), whyT(l), OF_T[RL.offState(S, l, todayNow())] || (l.gf && { wait: '답 기다림', ready: '정해 주세요', done: '정함' }[RL.goffState(S, l, todayNow())]) || '', l.memo || ''].filter(Boolean).join(' · ');
  const needMk = m && !isEnd(m) && RL.wantMk(S, l, todayNow());
  const li = `<button class="li" data-lesson="${esc(l.id)}"><span class="t">${esc(l.time)}</span><span class="nm">${esc(labelOf(l))}${sub ? `<small ${mkTxt(l) ? 'class="mk2"' : ''}>${esc(sub)}</small>` : ''}</span>
  <span class="r">${numOf(l) ? `<span class="n">${numOf(l)}회차</span>${L.payMark(S, m, l) ? `<span class="n">${esc(L.payMark(S, m, l))}</span>` : ''}` : l.code ? `<span class="n">${esc(l.code)}</span>` : ''}${m && isHold(m) ? '<span class="b hold">보류</span>' : ''}${plan && waitOf(m) && L.inCur(m, l) ? waitB(waitOf(m)) : quick && plan && m ? (L.inCur(m, l) ? leftN(m) : '<span class="n">이전 등록분</span>') : `<span class="b ${b[1]}">${b[0]}${needMk ? '<span class="pc">, 보강 필요</span>' : ''}</span>`}</span></button>`;
  if (!quick || !isPC() || !plan) return li;
  return `<div class="lr">${li}<span class="ra">${m ? `<button class="btn pri" data-ls="ok" data-lid="${esc(l.id)}" aria-label="${esc(labelOf(l))} 진행">진행</button><button class="btn" data-lesson="${esc(l.id)}">노쇼·휴강</button>` : `<button class="btn" data-lesson="${esc(l.id)}">출석 확인</button>`}</span></div>`;
}
// 팀은 한 줄로. 누르면 팀 창(모두 진행 · 한 분씩)
function packRow(p, quick) {
  if (p.length < 2) return lessonRow(p[0], quick);
  const plan = p.filter(l => l.status === 'plan'), id = esc(p[0].id), st = [...new Set(p.map(l => l.status))], ms = p.map(l => mem(l.mid)), a = ms.map(leftRaw), b = BADGE[st[0]] || ['', ''];
  const sub = [`${p.length}:1`, ...(st.length > 1 ? p.map(l => `${labelOf(l)} ${BADGE[l.status]?.[0] || ''}`) : []), ...new Set(p.flatMap(l => [mkTxt(l), whyT(l), OF_T[RL.offState(S, l, todayNow())]]))].filter(Boolean).join(' · ');
  const li = `<button class="li" data-act="tmOpen" data-id="${id}"><span class="t">${esc(p[0].time)}</span><span class="nm">${esc(packName(p))}<small>${esc(sub)}</small></span><span class="r">${st.length > 1 ? plan.length ? '<span class="b plan">일부 처리</span>' : '' : quick && plan.length ? ms.find(waitOf) && p.every((l, i) => L.inCur(ms[i], l)) ? waitB(waitOf(ms.find(waitOf))) : `<span class="n">남은 <b class="${Math.min(...a) <= 1 ? 'low' : ''}">${new Set(a).size > 1 ? a.join('·') : a[0]}</b>회</span>` : `<span class="b ${b[1]}">${b[0]}</span>`}</span></button>`;
  if (!quick || !isPC() || !plan.length) return li;
  return `<div class="lr">${li}<span class="ra"><button class="btn pri" data-act="tmOk" data-id="${id}" aria-label="${esc(packName(plan))} 모두 진행">모두 진행</button><button class="btn" data-act="tmOpen" data-id="${id}">노쇼·휴강</button></span></div>`;
}
const isPlanP = p => p.some(l => l.status === 'plan');
const slotTxt = m => {
  const sl = S.slots.filter(s => s.mid === m.id).sort((a, b) => (a.day || 7) - (b.day || 7) || a.time.localeCompare(b.time)); if (!sl.length) return '';
  return new Set(sl.map(s => s.time)).size === 1 ? `${[...new Set(sl.map(s => DAYS[s.day]))].join('·')} ${sl[0].time}` : sl.map(s => `${DAYS[s.day]} ${s.time}`).join(', ');
};
const nextOf = m => S.lessons.filter(l => l.mid === m.id && l.date >= TODAY && l.status === 'plan' && shown(l)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
const nextTxt = l => l ? `${l.date === TODAY ? '오늘' : `${md(l.date)} (${DAYS[wdOf(l.date)]})`} ${l.time}` : '';
// 재등록할 회원의 표시. "결제 예정"은 예정일과 함께 따로 붙으므로 여기서는 이어가기로 답만 한 회원에게만
function rnB(m) {
  if (!needRenew(m)) return ''; if (waitOf(m)) return waitB(waitOf(m)); const k = rnStage(m);
  const t = k === 'due' ? L.isDue(S, m) ? '' : '결제 예정' : { stop: '이번까지만', done: '초과' }[k] || '의사 확인 중'; return t && `<span class="b ${k === 'due' ? 'due' : 'warn'}">${t}</span>`;
}
function stBadges(m) {
  if (isEnd(m)) return '<span class="b end">종료</span>';
  return (isHold(m) ? '<span class="b hold">보류</span>' : '') + rnB(m) + (L.isDue(S, m) ? `<span class="b due">결제 예정${L.dueDay(S, m) ? ' ' + md(L.dueDay(S, m)) : ''}</span>` : '') + ((!isEnd(m) && S.lessons.some(l => l.mid === m.id && !l.gid && RL.wantMk(S, l, todayNow()))) ? '<span class="b mk">보강</span>' : '');
}
function memberRow(m, sub, bd = stBadges(m)) {
  if (sub == null && m.team) sub = [slotTxt(m), `${m.type} ${T.mates(S, m).map(x => x.name).join('·')}`].filter(Boolean).join(' · ');
  if (isPC()) return `<button class="li" data-member="${esc(m.id)}"><span class="nm">${esc(m.name)}</span><span>${esc(sub ?? slotTxt(m))}</span><span>${esc(nextTxt(nextOf(m)) || '-')}</span><span class="n"><b class="${leftRaw(m) <= 1 ? 'low' : ''}">${leftRaw(m)}회</b> / ${esc(m.total || '-')}</span><span class="r">${bd}</span></button>`;
  return `<button class="li m" data-member="${esc(m.id)}"><span class="nm">${esc(m.name)}<small>${esc(sub ?? slotTxt(m))}</small></span><span class="r">${bd}${leftN(m)}</span></button>`;
}
const listHtml = (arr, fn, empty) => arr.length ? `<div class="list">${arr.map(x => fn(x)).join('')}</div>` : `<div class="empty">${empty}</div>`;
const memList = (arr, empty, fn = m => memberRow(m)) => arr.length && isPC() ? `<div class="list mt"><div class="mth"><span>이름</span><span>요일 · 시간</span><span>다음 레슨</span><span>남은 횟수</span><span>상태</span></div>${arr.map(fn).join('')}</div>` : listHtml(arr, fn, empty);

// ---------- 재등록 의사 · 자리 보류 (계산은 logic.js rnState). 화면에서는 "보류 · 부상"과 헷갈리지 않게 "재등록 대기"라고 부른다 ----------
const rnS = m => m ? L.rnState(S, m, TODAY) : null;
const waitOf = m => { const x = rnS(m); return x?.k === 'hold' ? x : null; };
const waitTxt = x => x.over ? '대기 기간 끝' : `재등록 대기 ${x.days ? x.days + '일' : '오늘까지'}`;
const waitB = x => `<span class="b ${x.over ? 'warn' : 'hold'}">${waitTxt(x)}</span>`;
// 답을 적는 칸. pop: 마지막 회차를 처리한 뒤 뜨는 창
function rnCard(m, pop) {
  const x = rnS(m); if (!x) return '';
  const A = `data-id="${esc(m.id)}"${pop ? ' data-pop="1"' : ''}`, bt = (v, t, c = '') => `<button class="btn ${c || (x.a === v ? 'pri' : '')}" data-act="rnSet" data-v="${v}" ${A} aria-pressed="${x.a === v}">${t}</button>`;
  const end = c => `<button class="btn ${c}" data-act="rnEnd" ${A}>종료</button>`, more = `<button class="btn pri" data-act="rnMore" ${A}>7일 더 기다리기</button>`;
  const h = x.over ? '재등록 대기 기간이 끝났어요' : x.k === 'hold' ? '재등록 대기 중' : '재등록 의사';
  const t = x.over ? `${dayK(x.until)}까지 기다렸어요. 누르기 전에는 종료되지 않아요.`
    : x.k === 'hold' ? `${dayK(x.until)}까지 자리를 맡아 둬요 (${x.days ? x.days + '일 남음' : '오늘까지'}). 고정 시간은 그대로예요.`
      : x.k === 'go' ? '이어가기로 하셨어요. 결제를 기록하면 새 등록분이 시작돼요.'
        : x.k === 'stop' ? '이번까지만 하기로 하셨어요. 종료를 눌러야 종료돼요.'
          : x.a === 'go' ? '이어가기로 하셨어요.' : x.a === 'stop' ? '이번까지만 하기로 하셨어요. 마지막 레슨 뒤에 종료할지 여쭤볼게요.' : x.a ? '아직 고민 중이에요. 마지막 레슨 뒤 7일 동안 자리를 맡아 둬요.' : renOf(m) ? '1회 남았어요. 회원님 답을 보고 정해 주세요.' : '1회 남았어요. 회원님께 들은 답을 적어 두세요.';
  const bs = x.over ? more + end('') + bt('go', '이어가기') : x.k === 'soon' ? bt('go', '이어가기') + bt('stop', '이번까지만') + bt('think', '미정') : bt('go', '이어가기') + end(x.k === 'stop' ? 'pri' : '') + bt('think', '미정');
  return `<div class="card rn"><h2>${pop && pop !== 1 ? esc(m.name) + ' · ' : ''}${h}</h2><p class="meta">${t}</p><p class="ran" data-ra="${esc(m.id)}" ${renTxt(m) ? '' : 'hidden'}>${renTxt(m)}</p><div class="rnb${x.over ? ' o' : ''}">${bs}</div></div>`;
}
// 종료하기 직전에 회원 답을 다시 받는다. 그사이 바뀌었으면 멈추고 새 답을 보여 준다. 인터넷이 안 되면 3초만 기다리고 그대로 진행
let renBusy = false;
async function renLate(m) {
  if (renBusy) return true; if (!renOn || !S.rnMv || !mvReady()) return false;
  const ep = EP.take(), was = renOf(m)?.ans; renBusy = true;
  await Promise.race([renLoad(true), new Promise(r => setTimeout(r, 3000))]); renBusy = false;
  if (!EP.ok(ep) || !S.members.includes(m) || !$('sheet').classList.contains('open')) return true;
  if (renOf(m)?.ans === was) return false;
  toast('그사이 회원님이 답을 바꿨어요. 확인하고 다시 눌러 주세요'); return true;
}
let rnPop = [];
// 마지막 회차를 처리한 뒤: 이어가기 / 종료 / 미정. 답이 없이 닫으면 재등록 대기로 남는다
function openRn(ids) {
  rnPop = ids.filter(id => rnS(mem(id))); if (!rnPop.length) return closeSheet();
  const one = rnPop.length === 1 && mem(rnPop[0]);
  openSheet(one ? one.name : `마지막 회차 ${rnPop.length}명`, `<p class="meta hi" style="margin-top:0">등록한 횟수를 다 썼어요. 계속하실지 정해 주세요.<br>그냥 닫으면 7일 동안 자리를 맡아 둬요.</p>${rnPop.map(id => rnCard(mem(id), one ? 1 : 2)).join('')}`);
  rnAt = Date.now();
}
let rnAt = 0;
// ---------- 레슨일지 (docs/spec/stage5.md) ----------
// 개인 레슨 하나를 "진행"으로 바꾼 뒤에만 뜬다. 출석은 이미 저장돼 있어 그냥 닫아도 된다. 저장하면 레슨 노트(m.notes)에 그 레슨 날짜로 들어간다
const jrTm = new Set();                          // 팀을 모두 진행한 레슨: 일지를 온 분 모두에게 같이 적는다
const jrWho = l => jrTm.has(l.id) ? T.packOf(S, l).filter(x => x.status === 'ok') : [l];
const JR_TAGS = ['포핸드', '백핸드', '서브', '발리', '스매시', '풋워크'], jrSeen = new Set();
let jrNext = '', jrAt = 0;                          // jrNext: 재등록을 묻는 창을 닫은 뒤에 띄울 레슨
const jrFresh = () => Date.now() - jrAt < 500 && !!document.querySelector('#sheet.open [data-act=jrSave]');   // 창이 막 떴을 때의 누름은 진행을 두 번 누른 것으로 보고 무시한다
// 노트는 날짜순으로 둔다(회원 화면은 넣은 순서로 보여 준다). 어제 레슨의 일지를 오늘 쓰면 오늘 노트 앞에 들어간다
function noteAdd(m, n) { const a = [...(m.notes || [])]; let i = a.length; while (i > 0 && String(a[i - 1].d || '') > n.d) i--; a.splice(i, 0, n); m.notes = a; }
function jrAsk(l) { if (S.jrOff || !l.mid || jrSeen.has(l.id)) return; jrSeen.add(l.id); if (rnPop.length) jrNext = l.id; else openJr(l.id); }
function openJr(id) {
  const l = S.lessons.find(x => x.id === id), m = l && l.status === 'ok' && mem(l.mid); if (!m) return;
  const k = mvLinkOf(m.id), see = !user ? '' : !k ? '회원 화면 링크를 보낸 회원님께는 저장한 일지도 보여요.' : l.date >= k.notesFrom ? '저장하면 회원님 화면에도 보여요.' : '';
  openSheet('레슨일지', `<p data-sh="lite" class="meta hi" style="margin:0"><b>${esc(packName(jrWho(l)))}</b> · ${dayK(l.date)} ${esc(l.time)}<br>${jrWho(l).length > 1 ? '저장하면 모두의 노트에 똑같이 들어가요.<br>' : ''}진행은 저장했어요. 안 쓰고 닫으셔도 돼요.</p>
  <div class="chips jr" style="margin-top:14px">${JR_TAGS.map(t => `<button data-jtag="${t}" aria-pressed="false">${t}</button>`).join('')}</div>
  <label for="jrT">한 줄 메모 <small>선택</small></label><input id="jrT" maxlength="200" placeholder="예: 토스를 조금 더 높게">
  <button class="btn pri w" style="margin-top:14px" data-act="jrSave" data-id="${esc(l.id)}">저장</button>
  <div class="row" style="margin-top:8px;flex-wrap:nowrap"><button class="btn grow" data-act="jrMore" data-id="${esc(l.id)}">자세히 쓰기</button><button class="btn grow" data-close>안 쓰기</button></div>${see ? `<p class="meta">${see}</p>` : ''}`);
  $('shBody').dataset.lesson = ''; jrAt = Date.now();
}
const jrTxt = () => [[...document.querySelectorAll('#shBody [data-jtag][aria-pressed=true]')].map(b => b.dataset.jtag).join(', '), $('jrT').value.trim()].filter(Boolean).join(' · ');
function jrSave(id) {
  const l = S.lessons.find(x => x.id === id), m = l && mem(l.mid), t = jrTxt(); if (!m) { closeSheet(); return toast('레슨이 그사이 없어져서 저장하지 못했어요'); }
  if (!t) return toast('배운 것을 고르거나 메모를 적어 주세요');
  const ns = jrWho(l).map(x => [mem(x.mid), { d: l.date, t, v: '' }]), nm = ns.map(x => x[0].name).join('·'); for (const [x, n] of ns) noteAdd(x, n); save(); closeSheet(); render();
  toast(`${nm} 레슨일지를 저장했어요`, () => { let ok = false; for (const [x, n] of ns) if (noteCut(x.id, n) !== false) ok = true; return ok; }, null, `${nm} 레슨일지`);
}
function noteCut(mid, n) { const m = mem(mid), i = m?.notes ? m.notes.findIndex(x => x === n || noteKey(x) === noteKey(n)) : -1; if (i < 0) return false; m.notes = m.notes.filter((_, j) => j !== i); save(); render(); noteFill(true); }
async function noteDel(mid, i, k) {
  const pick = () => { const a = mem(mid)?.notes || []; return a[i] && noteKey(a[i]) === k ? a[i] : a.find(x => noteKey(x) === k); }, n0 = pick(), gone = () => { noteFill(true); return toast('그사이 노트가 바뀌었어요. 목록을 확인하고 다시 눌러 주세요'); };
  if (!n0) return gone();
  const cm = cmts.some(c => c.mid === mid && c.k === MV.noteRef(n0));
  if (await ask([`${md(n0.d)} 노트를 지울까요? 회원님 화면에서도 사라져요.`, cm ? '이 노트에 남긴 댓글도 더는 볼 수 없어요.' : ''].filter(Boolean), { okLabel: '노트 지우기', title: '노트 지우기' }) !== 'ok') return;
  const n = pick(); if (!n) return gone();
  noteCut(mid, n); toast('노트를 지웠어요', () => { const m = mem(mid); if (!m) return false; const a = [...(m.notes || [])]; a.splice(Math.min(i, a.length), 0, n); m.notes = a; save(); render(); noteFill(true); }, null, '노트 지우기');
}
const rnAsk = m => { const x = rnS(m); return !!x && (x.k === 'stop' || (x.k === 'hold' && !x.a) || (x.k !== 'soon' && renNew(m))); };   // 마지막 회차 뒤에 물어볼 회원
// 재등록 대기 중인 회원의 고정 시간에 다른 레슨을 넣으려 할 때: 막지 않고 알리고 묻는다
function waitClash(d, t, dur, mid) {
  const a = minT(t), z = a + (+dur || 30);
  return S.slots.filter(s => s.mid && s.mid !== mid && !T.sameTeam(S, mid, s.mid) && s.day === wdOf(d) && d >= TODAY && !(s.skip || []).includes(d) && minT(s.time) < z && a < minT(s.time) + (+s.dur || 30) && waitOf(mem(s.mid))
    && !S.lessons.some(l => l.slotId === s.id && l.date === d && l.status !== 'plan')).map(s => ({ s, m: mem(s.mid), x: waitOf(mem(s.mid)) }));
}
// 그 시간에 다른 레슨이 있거나 맡아 둔 자리면 알리고 묻는다. lid: 지금 옮기는 레슨(자기 자신은 뺀다)
async function waitOk(d, t, dur, mid, okLabel, lid) {
  const c = waitClash(d, t, dur, mid), w = new Set(c.map(x => labelOf({ mid: x.m.id }))), hit = reqClash(d, t, +dur || 30, lid, undefined, mid).filter(x => ![...w].some(n => x.startsWith(n + ' ') || x.startsWith(n + '·')));
  if (!c.length && !hit.length) return true;
  return await ask([...(hit.length ? [`${md(d)} ${t}~${endT(t, dur)}에 이미 ${hit.join(', ')} 레슨이 있어요.`] : []), ...c.map(({ s, m, x }) => `${DAYS[s.day]} ${s.time}은 ${m.name}님 고정 시간이에요. ${x.over ? '재등록 대기 기간은 끝났지만 아직 종료하지 않았어요.' : `재등록 답을 기다리며 ${dayK(x.until)}까지 맡아 둔 자리예요.`}`)], { okLabel, title: hit.length ? '겹치는 레슨이 있어요' : '재등록 대기 중인 자리예요' }) === 'ok';
}
// 종료: 회원 정보에서 "종료"로 저장하는 것과 같은 처리
async function endMember(m) {
  const n = S.lessons.filter(l => l.mid === m.id && l.status === 'plan' && l.date > TODAY).length;
  if (await ask([renOf(m)?.ans === 'go' ? '회원님은 "이어서 할게요"라고 답하셨어요.' : '', n ? `내일부터 잡힌 레슨 ${n}건이 빠져요.` : '', '남은 횟수, 노트, 결제 기록은 그대로 남아요.', '나중에 "다시 이어가기"로 되돌릴 수 있어요.'].filter(Boolean), { okLabel: '종료', title: `${m.name}님을 종료할까요?` }) !== 'ok' || !S.members.includes(m) || isEnd(m)) return false;
  const was = JSON.parse(JSON.stringify(m)); m.rest = '종료'; AG.setEnd(S, m, was.rest, '', todayNow());
  const gone = L.removeLessons(S, l => l.mid === m.id && l.status === 'plan' && l.date > TODAY, 'end'); if (m.team) T.retype(S, m.team); save(); render();
  return () => { if (!S.members.includes(m) || !isEnd(m)) return false; restKeys(m, was); for (const l of gone) L.undeleteLesson(S, l, S.lessons.length); if (m.team) T.retype(S, m.team); save(); render(); if ($('sheet').classList.contains('open')) openMember(m.id); };
}
function restKeys(m, was) { for (const k of ['rest', 'endAt', 'ct', 'keepTo', 'rn']) if (was[k] === undefined) delete m[k]; else m[k] = was[k]; }
// ---------- 종료한 회원 다시 이어가기 ----------
function openBack(m, rest = '') {
  const sl = S.slots.filter(s => s.mid === m.id).sort((a, b) => (a.day || 7) - (b.day || 7) || a.time.localeCompare(b.time));
  openSheet('다시 이어가기', `<p class="meta hi" style="margin-top:0">${esc(m.name)}님 · 남은 ${leftRaw(m)}회<br>남은 횟수, 노트, 결제 기록은 종료 전 그대로예요.</p>
  <div class="card"><h2>요일 · 시간 · 길이</h2><div id="fSlots">${sl.length ? sl.map(s => fSlotRow(s.day, +s.dur || 30, s.time)).join('') : fSlotRow(null, minOf(m.plan))}</div><button class="btn w" data-act="fSlotAdd">요일 하나 더</button><p class="meta" style="margin-bottom:0">안 하는 요일은 "요일"로 바꾸면 빠져요.</p></div>
  <div id="bkOut" data-id="${esc(m.id)}" role="status"></div><button class="btn pri w" id="bkGo" data-act="backGo" data-id="${esc(m.id)}" data-rest="${esc(rest)}">이어가기</button>`, { act: 'backM', id: m.id });
  bkTxt();
}
// 고른 시간 살펴보기. hard: 다른 회원·반의 고정 시간(매주 겹침 → 다른 시간을 골라야 함), soft: 그날만 겹치는 날(빼고 만들 수 있음)
function backPlan(m) {
  const rows = fSlots(), hard = [], soft = [];
  if (rows.some(r => !r.time)) return { rows, err: '시간을 적어 주세요.' };
  if (rows.some((r, i) => rows.some((x, j) => j > i && x.day === r.day && minT(r.time) < minT(x.time) + x.dur && minT(x.time) < minT(r.time) + r.dur))) return { rows, err: '고르신 요일·시간끼리 겹쳐요.' };
  for (const r of rows) for (const s of S.slots) if (s.day === r.day && s.mid !== m.id && !T.sameTeam(S, m.id, s.mid) && minT(s.time) < minT(r.time) + r.dur && minT(r.time) < minT(s.time) + (+s.dur || 30) && (s.mid ? mem(s.mid) && !isEnd(mem(s.mid)) : grp(s.gid) && !grp(s.gid).end)) hard.push({ r, s });
  const from = m.since > TODAY ? m.since : S.lessons.some(l => l.mid === m.id && l.date === TODAY) ? addDays(TODAY, 1) : TODAY;   // backGo의 tdy와 같은 규칙
  for (let i = 0; i < 62; i++) { const d = addDays(from, i); for (const r of rows) if (r.day === wdOf(d) && !hard.some(h => h.r === r)) { const c = reqClash(d, r.time, r.dur, null, m.id); if (c.length) soft.push({ r, d, c }); } }
  // 종료할 때 빠진 보강·옮긴 레슨: 자리가 비어 있으면 돌아오고(back), 겹치거나 지난 시간이면 못 돌아온다(lost)
  const now = new Date().toTimeString().slice(0, 5), sl = S.slots.filter(s => s.mid === m.id), back = [], lost = [];
  for (const x of L.cutLessons(S, m, TODAY)) {
    if (x.slotId && !rows.some(r => slotEq(sl.find(s => s.id === x.slotId), r))) continue;   // 고정 시간을 바꾸면 그 주도 새 시간으로 생긴다
    x.dur = x.dur || minOf(m.plan); const own = rows.some(r => r.day === wdOf(x.date) && x.date >= from && minT(r.time) < minT(x.time) + x.dur && minT(x.time) < minT(r.time) + r.dur);
    const c = own ? ['고정 시간'] : reqClash(x.date, x.time, x.dur, null, m.id); if (c.length || (x.date === TODAY && x.time <= now)) lost.push({ ...x, c }); else back.push(x);
  }
  return { rows, hard, soft, back, lost, from };
}
function bkTxt() {
  const o = $('bkOut'), m = o && mem(o.dataset.id); if (!m) return; const p = backPlan(m), g = $('bkGo');
  g.disabled = !!(p.err || p.hard.length); g.textContent = !p.err && !p.rows.length ? '고정 시간 없이 이어가기' : p.soft?.length && !p.hard.length ? `겹치는 ${p.soft.length}번 빼고 이어가기` : '이어가기';
  const what = x => `${dayK(x.date)} (${DAYS[wdOf(x.date)]}) ${esc(x.time)} ${x.kind === 'makeup' ? '보강' : x.moved ? '옮긴 레슨' : '추가 레슨'}`;
  const next = h => { let d = TODAY; while (wdOf(d) !== h.s.day) d = addDays(d, 1); return [0, 7, 14, 21].map(n => md(addDays(d, n))).join(', '); };
  o.innerHTML = p.err ? `<p class="over">${p.err}</p>` : p.hard.length ? `<div class="card"><h2 class="over">이미 다른 레슨이 있는 시간이에요</h2>${p.hard.map(h => `<p style="margin:0 0 6px">${DAYS[h.s.day]} ${esc(h.s.time)} · ${esc(labelOf(h.s))}<br><span class="meta">겹치는 날 ${next(h)} …</span></p>`).join('')}<p class="meta" style="margin:0">위에서 다른 요일이나 시간을 골라 주세요.</p></div>`
    : `${p.soft.length ? `<div class="card"><h2>그날만 겹치는 레슨 ${p.soft.length}번</h2>${p.soft.slice(0, 6).map(x => `<p style="margin:0 0 6px">${dayK(x.d)} (${DAYS[x.r.day]}) ${esc(x.r.time)} · ${esc(x.c.join(', '))}</p>`).join('')}<p class="meta" style="margin:0">이날은 빼고 만들어요. 다른 시간을 고르셔도 돼요.</p></div>` : ''}${p.back.length || p.lost.length ? `<div class="card"><h2>따로 잡아 둔 레슨</h2>${p.back.map(x => `<p style="margin:0 0 6px">${what(x)} · 함께 돌아와요</p>`).join('')}${p.lost.map(x => `<p class="over" style="margin:0 0 6px">${what(x)} · ${x.c.length ? `${esc(x.c.join(', '))}와 겹쳐` : '지난 시간이라'} 못 돌아와요${x.kind === 'makeup' ? '. 보강 대기 목록으로 가요' : ''}</p>`).join('')}</div>` : ''}<p class="meta hi">${p.rows.length ? startTxt(p.rows, p.from) : '요일을 고르면 레슨이 자동으로 생겨요.'}</p>`;
}
function backGo(m, rest) {
  const p = backPlan(m); if (p.err || p.hard.length) return bkTxt();
  const C = x => JSON.parse(JSON.stringify(x)), was = C(m), old = S.slots.filter(s => s.mid === m.id), wasS = C(old), use = [], now = new Date().toTimeString().slice(0, 5), tm = addDays(TODAY, 1);
  for (const r of p.rows) { const i = old.findIndex(s => slotEq(s, r)); const s = i < 0 ? { id: uid('s'), mid: m.id, ...r } : old.splice(i, 1)[0]; use.push(s); for (const x of p.soft) if (x.r === r) s.skip = [...new Set([...(s.skip || []), x.d])].sort(); }
  S.slots = S.slots.filter(s => s.mid !== m.id).concat(use);
  const gone = L.removeLessons(S, l => old.some(s => s.id === l.slotId) && l.status === 'plan' && l.date > TODAY, 'slot');   // 오늘 남은 레슨은 시간을 바꿔도 그대로 둔다
  m.rest = rest; if (m.team) T.retype(S, m.team); AG.setEnd(S, m, '종료', '', todayNow()); L.logBack(S, m); if (!rest && leftRaw(m) <= 0 && L.rnOf(m)?.a !== 'go') L.setRn(S, m, 'go', { today: TODAY });
  const had = new Set(S.lessons), tdy = S.lessons.some(l => l.mid === m.id && l.date === TODAY);   // 오늘 레슨이 있으면(이미 처리했어도) 새 시간은 내일부터. 안 그러면 하루에 두 번 차감된다
  for (const x of p.back) L.undeleteLesson(S, x, S.lessons.length);            // 종료할 때 빠진 보강·옮긴 레슨·따로 잡은 레슨
  for (const x of p.lost) if (x.moved && x.moved.date > TODAY) { const s = use.find(s => s.id === x.slotId); if (s?.skip) s.skip = s.skip.filter(d => d !== x.moved.date); }
  const ids = new Set(S.lessons.map(l => l.id)), free = S.lessons.filter(l => l.mid === m.id && l.mkId && !ids.has(l.mkId)).map(l => [l, l.mkId]); free.forEach(([l]) => delete l.mkId);   // 보강이 없어졌으면 보강 대기 목록으로
  for (const s of use) for (const ym of [...S.gen]) if (ym >= TODAY.slice(0, 7)) genMonth(ym, tdy || s.time <= now ? tm : TODAY, [s]);   // 오늘 이미 지난 시간에는 만들지 않는다
  // 오늘을 안 만든 고정 시간은 오늘을 건너뛰는 날로 적는다. 안 적으면 다음에 레슨을 채울 때 오늘 레슨이 하나 더 생긴다
  for (const s of use) if (s.day === wdOf(TODAY) && (tdy || s.time <= now) && !(s.skip || []).includes(TODAY)) s.skip = [...(s.skip || []), TODAY].sort();
  const made = S.lessons.filter(l => !had.has(l)); save(); render(); openMember(m.id);
  toast(`${m.name}님 다시 이어가요${made.length ? ` · 레슨 ${made.length}건` : ''}`, () => {
    if (!S.members.includes(m) || isEnd(m)) return false;
    L.removeLessons(S, l => made.includes(l) && l.status === 'plan', 'undo'); for (const l of gone) L.undeleteLesson(S, l, S.lessons.length); for (const [l, id] of free) if (!l.mkId) l.mkId = id;
    S.slots = S.slots.filter(s => s.mid !== m.id).concat(wasS); restKeys(m, was); L.logBack(S, m, true); save(); render(); if ($('sheet').classList.contains('open')) openMember(m.id);
  }, null, `${m.name}님 다시 이어가기 취소`);
}
const slotEq = (s, r) => s.day === r.day && s.time === r.time && (+s.dur || 30) === r.dur;

const isBlank = () => !S.members.length && !S.groups.length && !S.products.length;
const needLogin = () => isBlank() && !!window.APP_CONFIG?.SUPABASE_URL && !user && !curUid && !skipLogin;
function render() {
  TODAY = ymd(new Date());
  $('dateLine').textContent = S.venue?.name || '';
  document.querySelectorAll('nav.tab button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
  const M = $('main'), lg = needLogin();
  document.body.classList.toggle('login', lg);
  $('quote').hidden = tab !== 'today' || isBlank() || !quoteOn(); showQuote();
  if (lg) { if (!$('lgv')) M.innerHTML = loginHtml(); return; }   // 적고 있던 이메일·비밀번호가 지워지지 않게 그대로 둔다
  const keep = ['aEmail', 'aPw'].map(id => [id, $(id)?.value]).filter(x => x[1]), foc = document.activeElement?.id;
  if (isBlank()) M.innerHTML = welcomeHtml();
  else if (tab === 'today') { M.innerHTML = todayHtml(); if ($('todoList') && $('sheet').classList.contains('open')) $('todoList').innerHTML = todoHtml(); }
  else if (tab === 'week') M.innerHTML = weekHtml();
  else if (tab === 'members') M.innerHTML = membersHtml();
  else M.innerHTML = moreHtml();
  for (const [id, v] of keep) if ($(id)) { $(id).value = v; if (foc === id) $(id).focus(); }
  bindInputs();
}
function loginHtml() {
  return `<div class="lg" id="lgv"><div class="lgh">${LOGO}<b>매치업</b><p>레슨의 순간을, 성장의 기록으로</p></div><div class="lgf">
  ${loginFields()}<button class="btn pri" data-act="login">로그인</button><button class="lk" data-act="pwForgot">비밀번호를 잊었어요</button><span class="grow sp"></span>
  <button class="btn" data-act="signup">처음이신가요? 가입하기</button><p class="meta" style="margin:8px 2px 0;text-align:center">가입할 때도 위 칸에 이메일과 비밀번호를 적어 주세요.</p>
  <button class="lk q" data-x="skipLogin">로그인 없이 이 기기에서만 쓰기</button></div></div>`;
}
const loginFields = () => `<label for="aEmail">이메일</label><input id="aEmail" type="email" autocomplete="email" placeholder="이메일 주소"><label for="aPw">비밀번호</label><div class="pw"><input id="aPw" type="password" autocomplete="current-password" placeholder="6자 이상"><button class="ib" data-x="eye" aria-label="비밀번호 보기">${IC.eye}</button></div>`;
function welcomeHtml() {
  return `<div class="nar"><div class="hd"><div class="tt"><h1>시작하기</h1></div></div>
  <div class="card"><h2>새로 시작</h2><p class="meta">회원을 한 명씩 직접 넣어요.</p><button class="btn pri w" data-act="startEmpty">빈 상태로 시작</button></div>
  <div class="card"><h2>엑셀·구글시트·메모에서 옮기기</h2><p class="meta">쓰시던 회원 명단을 한 번에 불러와요.</p><button class="btn w" data-imp="open">회원 명단 불러오기</button></div>
  <div class="card"><h2>백업 파일이 있어요</h2><p class="meta">백업 파일(.json)에는 회원·고정 시간·레슨이 모두 들어 있어요.</p><label for="impFile">백업 파일 고르기</label><input type="file" id="impFile" accept="application/json,.json"></div>
  ${user || curUid ? accountHtml() : window.APP_CONFIG?.SUPABASE_URL ? '<button class="btn w" data-x="loginBack">로그인 화면으로</button>' : ''}</div>`;
}
// 다음 레슨 카드. 여기서 누르는 진행·노쇼도 레슨 창과 같은 처리(data-ls)를 거친다
function nextHtml(p) {
  const l = p[0];
  if (p.length > 1) {
    const ps = p.filter(x => x.status === 'plan'), id = esc(l.id), a = ps.map(x => leftRaw(mem(x.mid)));
    return `<section class="hero nx"><div class="hi"><div><div class="k">${curDate === TODAY ? '다음 레슨' : '예정 레슨'} ${esc(l.time)} · ${p.length}:1${ps.length < p.length ? ' · 일부 처리' : ''}</div><div class="big">${esc(packName(ps))}</div></div><div class="lf"><span class="k">남은 횟수 </span><b class="${Math.min(...a) < 0 ? 'over' : ''}">${new Set(a).size > 1 ? a.join('·') : a[0]}회</b></div></div>
  <div class="nxb"><button class="go" data-act="tmOk" data-id="${id}">${ps.length > 1 ? '모두 진행 (각 1회 차감)' : '진행 (1회 차감)'}</button><div class="nbs"><button class="nb" data-act="tmOpen" data-id="${id}">한 분씩</button><button class="nb" data-act="tmOff" data-id="${id}">휴강</button><button class="nb" data-act="tmOpen" data-id="${id}" data-mv="1">시간 변경</button></div></div></section>`;
  }
  const m = l.mid && mem(l.mid), g = l.gid && grp(l.gid), id = esc(l.id), cur = m && L.inCur(m, l), lr = m ? leftRaw(m) : 0;
  const k = `${curDate === TODAY ? '다음 레슨' : '예정 레슨'} ${esc(l.time)}${l.kind === 'makeup' ? ' · ' + mkTxt(l) : ''}${m && isHold(m) ? ' · 보류 회원' : ''}${cur && waitOf(m) ? ' · ' + waitTxt(waitOf(m)) : ''}`;
  return `<section class="hero nx"><div class="hi"><div><div class="k">${k}</div><div class="big">${esc(labelOf(l))}</div></div>
  <div class="lf">${m ? (cur ? `<span class="k">남은 횟수 </span><b class="${lr < 0 ? 'over' : ''}">${lr}회</b>` : `<span class="k">${preWord(m, l)}</span>`) : g ? `<span class="k">반원 </span><b>${(L.isGm(l) ? l.who : gPeople(g)).length}명</b>` : ''}</div></div>
  ${m ? `<div class="nxb"><button class="go" data-ls="ok" data-lid="${id}">진행${cur ? ' (1회 차감)' : ''}</button><div class="nbs"><button class="nb" data-ls="noshow" data-lid="${id}">노쇼</button><button class="nb" data-act="offL" data-id="${id}">휴강</button><button class="nb" data-lesson="${id}" data-sec="mvBox">시간 변경</button></div></div>`
    : `<div class="nxb"><button class="go" data-lesson="${id}">출석 확인 · 진행</button></div>`}</section>`;
}
function todayHtml() {
  const pc = isPC(), isT = curDate === TODAY;
  const ls = T.packs(S, S.lessons.filter(l => l.date === curDate && shown(l)).sort((a, b) => a.time.localeCompare(b.time)));   // 팀은 한 건으로
  const plan = ls.filter(isPlanP), fin = ls.filter(p => !isPlanP(p)), nx = plan[0], td = todo();
  const sum = !ls.length ? '레슨이 없어요' : plan.length ? `${plan.length}건 남았어요` : `${ls.length}건 모두 끝났어요`;
  const head = `<div class="hd day"><div class="tt"><h1>${dayK(curDate)}${isT || pc ? ` ${DAYS[wdOf(curDate)]}요일` : ''}</h1><span>${isT || pc ? sum : `${DAYS[wdOf(curDate)]}요일 · ${!ls.length ? '없음' : plan.length ? `남은 ${plan.length}건` : '모두 끝남'}`}</span></div><button class="ib" data-day="-1" aria-label="이전 날">${IC.l}</button><button class="ib" data-day="1" aria-label="다음 날">${IC.r}</button>${isT ? '' : '<button class="btn" data-day="0">오늘</button>'}
  <button class="ib" data-act="dayMore" aria-label="가끔 하는 일">${IC.dots}</button><span class="sp pc">${ls.length ? `${ls.length}건 중 ${fin.length}건 끝났어요` : ''}</span></div>`;
  if (pc) return head + `<div class="cols"><div>${nx ? nextHtml(nx) : ''}${listHtml(ls, p => packRow(p, true), '이날은 레슨이 없어요.')}</div><div>${reqBar()}${ruleBar()}${cmtBar()}${holBar()}${careHtml()}${agBar()}</div></div>`;
  const open = showDone || !plan.length, rest = plan.slice(1);
  const foldB = plan.length && fin.length ? `<button class="fold1" data-x="done" aria-expanded="${open}"><span>끝난 레슨 ${fin.length}건 ${open ? '접기' : '보기'}</span>${open ? IC.u : IC.d}</button>` : '';
  const list = rest.length || fin.length ? `<div class="list">${rest.map(p => packRow(p, true)).join('')}${foldB}${open ? fin.map(p => packRow(p, true)).join('') : ''}</div>` : !ls.length ? '<div class="empty">이날은 레슨이 없어요.</div>' : '';
  // 신청·새 댓글·공휴일 답이 있으면 다음 레슨 카드 바로 아래(늦게 들어와도 "진행" 버튼 자리는 그대로), 아니면 목록 아래
  return head + (nx ? nextHtml(nx) : '') + (td.hot ? todoBar(td) + list : list + todoBar(td));
}
// 오늘 화면 "챙길 일 N건": 코치님이 하실 일만 센다. 회원 답을 기다리는 공휴일 레슨(wait)은 세지 않고 목록에서만 보인다
function todo() {
  const c = careCounts(), h = holDays().flatMap(x => x.ls).filter(x => x.st !== 'go'), wait = h.filter(x => x.st === 'ask').length, a = AG.list(S, todayNow());
  const rn = S.members.filter(renNew), rs = rn.filter(needRenew).length, ov = S.members.filter(m => waitOf(m)?.over && !renNew(m)).length, req = reqTodo().length, cmt = cmtTodo().length, ask = AK.askTodo(S).length, P = [['레슨 신청', req], ['휴강 규칙', ruleWant() ? 1 : 0], ['개인레슨 상담', ask], ['새 댓글', cmt], ['공휴일', h.length - wait], ['재등록 답', rn.length], ['재등록 대기 끝', ov], ['재등록', c.renew - ov - rs], ['휴강 정하기', c.goff], ['정산·할인', c.settle], ['보강', c.makeup], ['결제 예정', c.due], ['이전 회원', new Set([...a.tell, ...a.talk, ...a.old, ...a.none].map(x => (x.m || x).id)).size]].filter(x => x[1]);
  return { n: P.reduce((s, x) => s + x[1], 0), hot: req + cmt + ask + rn.length > 0 || h.some(x => ['yes', 'no', 'flip'].includes(x.st)), wait, txt: P.map(x => x.join(' ')).join(' · ') };
}
function todoBar({ n, hot, wait, txt }) {
  if (!n && !wait) return '';
  return `<button class="cmbar${hot ? '' : ' todo'}" id="todoBar" data-act="todoOpen"><span><b>${n ? `챙길 일 ${n}건` : '회원 답을 기다리는 중'}</b><small>${n ? txt : `공휴일 레슨 ${wait}건`}</small></span>${IC.r}</button>`;
}
const todoHtml = () => (reqBar() + askBar() + ruleBar() + cmtBar() + holBar() + careHtml(true) + agBar()) || '<div class="empty">지금은 챙길 일이 없어요.</div>';
function openTodo() { fromTodo = false; openSheet('챙길 일', `<div id="todoList">${todoHtml()}</div>`); }
function openDayMore() {
  const ps = S.lessons.filter(l => l.date === curDate && l.status === 'plan' && shown(l)), n = T.packs(S, ps).length, gm = ps.filter(L.isGm).length, mi = (a, t, x) => `<button class="mi" data-act="${a}"><span>${t}<small>${x}</small></span></button>`;
  openSheet('가끔 하는 일', `<div class="list" data-sh="lite snug">${n - gm ? mi('allOk', `남은 ${n - gm}건 모두 진행`, `${curDate === TODAY ? '오늘' : dayK(curDate)} 남은 레슨을 한 번에 처리해요${gm ? '. 그룹 보강은 따로 눌러 주세요' : ''}`) : ''}${n ? mi('rainMenu', '날씨 휴강', '여러 레슨을 한 번에 휴강해요') : ''}${mi('addLesson', '레슨 추가', '보강 · 원포인트')}</div>`);
}
// 챙길 회원. all: "챙길 일" 창(모두, 없으면 비움), 아니면 PC 오른쪽(8건까지)
function careHtml(all) {
  const row = (attr, cls, tag, name, txt) => `<button class="li" ${attr}><span class="b ${cls}">${tag}</span><span class="nm">${esc(name)}</span><span class="n">${txt}</span></button>`;
  const rows = [
    ...S.members.filter(m => needRenew(m) || renNew(m)).map(m => ({ m, x: rnS(m), nw: renNew(m) })).map(o => ({ ...o, o: o.nw ? -1 : o.x?.over ? 0 : o.x?.k === 'stop' ? 1 : 2 })).sort((a, b) => a.o - b.o)
      .map(({ m, x, nw }) => nw ? row(`data-member="${esc(m.id)}"`, 'due', '회원 답', m.name, REN_T[renOf(m).ans]) : row(`data-member="${esc(m.id)}"`, x?.k === 'hold' && !x.over ? 'hold' : 'warn', x?.k === 'hold' ? (x.over ? '대기 끝' : '대기') : '재등록', m.name, x?.k === 'hold' ? (x.over ? '정해 주세요' : x.days ? `${x.days}일 남음` : '오늘까지') : x?.k === 'stop' ? '종료할까요?' : L.isDue(S, m) ? `결제 예정${L.dueDay(S, m) ? ' ' + md(L.dueDay(S, m)) : ''}` : x?.k === 'go' ? '이어가기' : `남은 ${leftRaw(m)}회${x?.a ? ` · ${L.RN_LABEL[x.a]}` : ''}`)),
    ...groupsRenew().map(({ g, p }) => row(`data-group="${esc(g.id)}"`, 'warn', '재등록', p.name, esc(g.name))),
    ...pendingMakeups().map(l => row(`data-lesson="${esc(l.id)}" data-sec="mkBox"`, 'mk', '보강', labelOf(l), RL.lateMk(l, todayNow()) ? '기한 지남' : RL.dueMk(l) ? `${md(l.mr.by)}까지` : l.of ? `${md(l.date)} 보강 희망` : `${md(l.date)} 휴강`)),
    ...goffs('ready').map(l => row(`data-lesson="${esc(l.id)}"`, 'warn', '휴강 정하기', labelOf(l), `${md(l.date)} 휴강`)),
    ...RL.gSettle(S).map(({ g, p, ds }) => row(`data-act="gOne" data-g="${esc(g.id)}" data-i="${g.people.indexOf(p)}"`, 'due', '정산 필요', p.name, won(RL.gSum(ds)))),
    ...RL.gUnOut(S).map(({ p, x }) => row(`data-act="pyOpen" data-id="${esc(x.id)}"`, 'due', '정산 필요', p.name, '안 받은 결제 지우기')),
    ...RL.gOdd(S).map(p => row(`data-act="pyOpen" data-id="${esc(p.id)}"`, 'warn', '할인 확인', p.name, won(p.amt))),
    ...groupsMk().map(({ g, p }) => row(`data-group="${esc(g.id)}"`, 'mk', '보강', p.name, esc(g.name))),
    ...dueOnly().map(m => row(`data-member="${esc(m.id)}"`, 'due', '결제 예정', m.name, L.dueDay(S, m) ? dayK(L.dueDay(S, m)) : '날짜 미정')),
    ...groupsDue().map(({ g, p }) => row(`data-group="${esc(g.id)}"`, 'due', '결제 예정', p.name, esc(g.name)))];
  if (all) return rows.length ? `<div class="list care-l">${rows.join('')}</div>` : '';
  return `<div class="list care-l" style="margin-bottom:16px;padding-bottom:8px"><div class="lh">챙길 회원<small>${rows.length}건</small></div>${rows.slice(0, 8).join('') || '<p class="meta" style="margin:4px 18px 10px">지금은 없어요.</p>'}${rows.length > 8 ? `<button class="fold1" data-act="todoOpen"><span>${rows.length - 8}건 더 보기</span>${IC.r}</button>` : ''}</div>`;
}
function weekHtml() {
  const v = weekView === 'grid' ? 'grid' : isPC() && weekView !== 'list' ? 'wk' : 'list';
  const b = [['list', '목록'], ...(isPC() ? [['wk', '주간표']] : []), ['grid', isPC() ? '월 일정표' : '일정표']];
  const seg = `<div class="seg">${b.map(([k, n]) => `<button data-x="wv" data-v="${k}" class="${v === k ? 'on' : ''}" aria-pressed="${v === k}">${n}</button>`).join('')}</div>`;
  if (v === 'grid') return gridHtml(seg);
  const mon = mondayOf(weekBase), days = [...Array(7)].map((_, i) => addDays(mon, i)), e = days[6];
  const by = days.map(d => T.packs(S, S.lessons.filter(l => l.date === d && shown(l)).sort((x, y) => x.time.localeCompare(y.time))));
  const n = by.reduce((a, x) => a + x.length, 0), here = days.includes(TODAY);
  const gen = '<button class="btn" data-act="genNext">다음 달 레슨 만들기</button>';
  const head = `<div class="hd"><div class="tt"><h1>${dayK(mon)} ~ ${mon.slice(5, 7) === e.slice(5, 7) ? +e.slice(8) + '일' : dayK(e)}</h1></div><button class="ib" data-week="-1" aria-label="이전 주">${IC.l}</button><button class="ib" data-week="1" aria-label="다음 주">${IC.r}</button>${here ? '' : '<button class="btn" data-x="thisWeek">이번 주</button>'}<span class="sp pc">레슨 ${n}건</span>${isPC() ? seg + gen : ''}</div>`;
  if (v === 'wk') return head + weekTable(days, by);
  const strip = `<div class="strip">${days.map((d, i) => `<button data-x="wd" data-v="${d}" class="${d === TODAY ? 'on' : ''}" aria-label="${dayK(d)} ${DAYS[wdOf(d)]}요일 ${by[i].length}건">${DAYS[wdOf(d)]}<b>${+d.slice(8)}</b>${by[i].length ? by[i].length + '건' : '쉼'}</button>`).join('')}</div>`;
  const body = days.map((d, i) => by[i].length ? `<div class="list" id="wd${d}"><div class="lh">${+d.slice(8)}일 ${DAYS[wdOf(d)]}요일<small>${d === TODAY ? '오늘 ' : ''}${by[i].length}건</small></div>${by[i].map(p => packRow(p)).join('')}</div>` : '').join('') || '<div class="empty">이 주에는 레슨이 없어요.</div>';
  return head + (isPC() ? `<div class="nar">${strip}${body}</div>` : seg + strip + body + gen.replace('class="btn"', 'class="btn w"'));
}
function weekTable(days, by) {
  const times = [...new Set(by.flat(2).map(l => l.time))].sort();
  const team = p => { const st = [...new Set(p.map(l => l.status))]; return `<button class="wc ${st.length > 1 ? 'plan' : st[0]}" data-act="tmOpen" data-id="${esc(p[0].id)}">${esc(packName(p))}<small>${st.length > 1 ? isPlanP(p) ? '일부 처리' : st.map(x => BADGE[x]?.[0] || '').join(' · ') : BADGE[st[0]]?.[0] || ''}</small></button>`; };
  if (!times.length) return '<div class="empty">이 주에는 레슨이 없어요.</div>';
  return `<table class="wk"><thead><tr><th>시간</th>${days.map(d => `<th class="${d === TODAY ? 'today' : ''}">${DAYS[wdOf(d)]} ${+d.slice(8)}</th>`).join('')}</tr></thead><tbody>${times.map(t => `<tr><td>${esc(t)}</td>${days.map((d, i) => `<td class="${d === TODAY ? 'today' : ''}">${by[i].filter(p => p[0].time === t).map(p => p.length > 1 ? team(p) : (l => `<button class="wc ${l.status}" data-lesson="${esc(l.id)}">${esc(labelOf(l))}<small>${l.status === 'plan' && l.mid && waitOf(mem(l.mid)) && L.inCur(mem(l.mid), l) ? waitTxt(waitOf(mem(l.mid))) : BADGE[l.status]?.[0] || ''}${mkTxt(l) ? `<span>${esc(mkTxt(l, 1))}</span>` : ''}</small></button>`)(p[0])).join('')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
let q = '', oldEnd = false;                       // oldEnd: 지난 종료 회원을 펼쳐 봄
function membersHtml() {
  const A = S.members.filter(active), c = careCounts();
  const pp = A.reduce((s, m) => s + T.headN(m), 0), tm = new Set(A.map(m => m.team || m.id)).size, gp = gLive().reduce((s, g) => s + gPeople(g).length, 0);
  const P = [['', '활동', A.length], ['renew', '재등록', c.renew + c.due], ['makeup', '보강', c.makeup], ['hold', '보류', S.members.filter(isHold).length], ['end', '종료', S.members.filter(m => isEnd(m) && !AG.endHidden(S, m, TODAY)).length]];
  const add = '<button class="btn pri" data-act="addMember">회원 추가</button>';
  const srch = `<div class="srch grow">${IC.s}<input id="q" placeholder="이름 검색" value="${esc(q)}" aria-label="이름 검색"></div>`;
  return `<div class="hd"><div class="tt"><h1>회원 ${pp + gp}명</h1></div>${isPC() ? srch : ''}${add}</div>${isPC() ? '' : srch}
  <div class="pills">${P.map(([k, n, x]) => `<button data-filter="${k}" class="${(filter || '') === k ? 'on' : ''}" aria-pressed="${(filter || '') === k}">${n}${x ? ' ' + x : ''}</button>`).join('')}</div>
  <p class="meta" style="margin:0 4px 10px">개인 ${tm}팀 ${pp}명 · 그룹반 ${gp}명</p><div id="mList">${memberListHtml()}</div>`;
}
const groupRow = g => `<button class="li" data-group="${esc(g.id)}"><span class="t">${esc(g.time)}</span><span class="nm">${esc(g.name)}<small>${esc(gWhen(g))} · ${gPeople(g).length}/${g.cap || 8}명</small></span><span class="r">${gPeople(g).some(p => pLeft(g, p) <= 1) ? '<span class="b warn">재등록</span>' : ''}${gWaits(g).length >= gMin(g) ? '<span class="b mk">보강 가능</span>' : ''}</span></button>`;
function memberListHtml() {
  const byName = a => a.slice().sort((x, y) => x.name.localeCompare(y.name, 'ko'));
  if (q) {                                         // 찾을 때는 활동·보류·종료 모두에서
    const f = byName(S.members.filter(m => m.name.includes(q))), gs = gLive().filter(g => g.name.includes(q) || gPeople(g).some(p => p.name.includes(q)));
    return (gs.length ? '<h2>그룹반</h2>' + listHtml(gs, groupRow, '') : '') + memList(f, gs.length ? '개인 레슨 회원 중에는 없어요.' : '찾는 회원이 없어요.');
  }
  if (filter === 'hold') return memList(byName(S.members.filter(isHold)), '보류 회원이 없어요.', m => memberRow(m, m.rest));
  if (filter === 'end') {
    const es = byName(S.members.filter(isEnd)), old = es.filter(m => AG.endHidden(S, m, TODAY)), sub = m => (e => e ? `${e.slice(0, 4) === TODAY.slice(0, 4) ? '' : e.slice(0, 4) + '년 '}${dayK(e)} 종료` : '종료한 날 모름')(AG.endOf(S, m)), row = m => memberRow(m, sub(m));
    return memList(es.filter(m => !old.includes(m)), '이번 달에 종료한 회원이 없어요.', row) + (old.length ? `<button class="btn w" style="margin-top:10px" data-act="oldEnd" aria-expanded="${oldEnd}">${oldEnd ? '지난 종료 회원 접기' : `지난 종료 회원 보기 ${old.length}명`}</button>${oldEnd ? `<p class="meta" style="margin:10px 4px">종료한 다음 달 1일부터 여기로 옮겨져요. 누르면 "다시 이어가기"를 할 수 있어요.</p>${memList(old, '', row)}` : ''}` : '');
  }
  if (filter === 'renew') return renewHtml();
  if (filter === 'makeup') {
    const gs = gLive().filter(g => gWaits(g).length);
    return `<p class="meta" style="margin:0 4px 10px">휴강 후 아직 보강을 안 잡은 레슨이에요.</p>` + listHtml(pendingMakeups(), l => `<button class="li" data-lesson="${esc(l.id)}" data-sec="mkBox"><span class="t">${md(l.date)}</span><span class="nm">${esc(labelOf(l))}<small>${esc(l.status === 'miss' ? ['회원 휴강', whyT(l), l.mr?.x ? '예외' : l.mr?.by ? (RL.lateMk(l, todayNow()) ? `기한 ${md(l.mr.by)} 지남` : `${md(l.mr.by)}까지`) : ''].filter(Boolean).join(' · ') : [l.why, l.of ? '보강 희망' : ''].filter(Boolean).join(' · '))}</small></span><span class="r"><span class="b ${RL.lateMk(l, todayNow()) ? 'warn' : 'mk'}">${RL.lateMk(l, todayNow()) ? '정해 주세요' : '보강 잡기'}</span></span></button>`, '보강할 레슨이 없어요.') + offWaitHtml() +
      (gs.length ? '<h2>그룹반</h2>' + listHtml(gs, g => { const pd = gWaits(g); return `<button class="li" data-group="${esc(g.id)}"><span class="t">${esc(g.time)}</span><span class="nm">${esc(g.name)} ${DAYS[g.day]}<small>${pd.map(p => esc(p.name)).join(', ')}</small></span><span class="r">${pd.length >= gMin(g) ? '<span class="b mk">보강 가능</span>' : `<span class="b plan">${pd.length}명 대기</span>`}</span></button>`; }, '') : '');
  }
  const gs = gLive(), nb = '<button class="btn w" style="margin:10px 0" data-act="gNew">그룹반 만들기</button>', ml = memList(byName(S.members.filter(active)), '회원이 없어요. "회원 추가"를 눌러 시작하세요.');
  return gs.length ? '<h2>그룹반</h2>' + listHtml(gs, groupRow, '') + nb + '<h2>개인 레슨</h2>' + ml : ml + nb;
}
let moreMonth = 0;
function settle(k) {
  const d = new Date(new Date().getFullYear(), new Date().getMonth() + k, 1), ym = ymd(d).slice(0, 7), P = S.pay;
  const pays = S.payments.filter(p => !p.un && p.date.startsWith(ym)).sort((a, b) => a.date.localeCompare(b.date));
  const tot = pays.reduce((a, p) => a + (+p.amt || 0), 0);
  const held = S.lessons.filter(l => l.date.startsWith(ym) && l.date <= TODAY && HELD.includes(l.status) && T.hourLead(S, l));   // 함께 한 팀은 한 번만
  const mins = held.reduce((a, l) => a + (+l.dur || 30), 0);
  return { d, pays, tot, held, mins, est: sumV(earnItems(ym)), how: P.mode === 'rate' ? `비율제 ${+P.rate || 0}%${gHow()}` : `시급제 ${won(P.hourly)}` };
}
const MORE = { pay: ['정산', payHtml], prod: ['가격 정보', prodHtml], venue: ['업장 정보', () => venueHtml() + ruleCard() + askSetHtml() + clipSetHtml() + renSetHtml() + hdayHtml() + '<h2>오늘의 매너 한 줄</h2>' + quoteSettingsHtml()], data: ['데이터 · 백업', dataHtml], comm: ['커뮤니티', commHtml], acct: ['계정 관리', () => accountHtml()] };
function moreHtml() {
  if (MORE[moreView]) return `<div class="nar"><div class="hd"><button class="ib" data-x="more" data-v="" aria-label="더보기로 돌아가기">${IC.l}</button><div class="tt"><h1>${MORE[moreView][0]}</h1></div></div>${MORE[moreView][1]()}</div>`;
  const s = settle(0), p0 = S.products[0];
  const mi = (k, t, x) => `<button class="mi" data-x="more" data-v="${k}"><span>${t}<small>${x}</small></span>${IC.r}</button>`;
  return `<div class="hd"><div class="tt"><h1>더보기</h1></div></div><div class="mg"><div><button class="card" data-x="more" data-v="pay"><div class="kv"><b style="font-size:18px">${s.d.getMonth() + 1}월 정산</b><b>자세히</b></div>
  <div style="color:var(--sub);margin-top:6px">예상 내 수입</div><div class="money">${won(s.est)}</div><div class="kv"><span>결제 ${s.pays.length}건</span><b>${won(s.tot)}</b></div><div class="kv"><span>정산 방식</span><b>${s.how}</b></div></button>${acctCard()}</div>
  <div class="list">${mi('prod', '가격 정보', p0 ? `${esc(p0.n)} ${won(p0.f)}${S.products.length > 1 ? ' 외' : ''}` : '상품, 할인')}${mi('venue', '업장 정보', esc(S.venue?.name || '이름을 넣어 주세요'))}<button class="mi" data-act="jrSet" aria-pressed="${!S.jrOff}"><span>레슨일지 창<small>진행을 누른 뒤 배운 것 적기</small></span><span class="b ${S.jrOff ? 'plan' : 'ok'}">${S.jrOff ? '꺼짐' : '켜짐'}</span></button>${gLive().length || S.asks?.length ? `<button class="mi" data-act="askOpen"><span>개인레슨 상담<small>${AK.askTodo(S).length ? `기다리는 요청 ${AK.askTodo(S).length}건` : S.asks?.length ? `지금까지 ${S.asks.length}건` : '그룹 반원의 상담 요청'}</small></span>${IC.r}</button>` : ''}${mi('data', '데이터 · 백업', '백업 파일, 회원 명단 불러오기')}${mi('comm', '커뮤니티', '준비 중')}${window.APP_CONFIG?.SUPABASE_URL ? mi('acct', '계정 관리', blocked ? '확인이 필요해요' : user ? '폰과 PC가 같은 내용을 봐요' : curUid ? '인터넷 연결을 기다리는 중' : '로그인') : ''}</div></div>`;
}
// 평소에는 숨기고, 코치님이 하실 일이 있을 때만(확인 필요·새 비밀번호·로그인 전) 정산 아래에 보여 준다. 로그아웃은 계정 관리 안에 있다
function acctCard() {
  if (!window.APP_CONFIG?.SUPABASE_URL || (!blocked && !recoveryPending && (user || curUid))) return '';
  const st = blocked ? '<b class="over">확인이 필요해요. 지금은 클라우드에 안 올라가요</b>' : user ? '<span class="up" style="font-weight:700">폰과 PC에서 같은 내용을 봐요</span>' : curUid ? '인터넷에 연결되면 클라우드와 맞춰요' : '로그인하면 폰을 바꿔도 그대로예요';
  const bt = blocked ? '<button class="btn pri" data-act="syncOpen">확인하기</button>' : user && recoveryPending ? '<button class="btn pri" data-act="pwReopen">새 비밀번호 정하기</button>' : user || curUid ? '<button class="btn" data-act="logout">로그아웃</button>' : '<button class="btn pri" data-x="more" data-v="acct">로그인</button>';
  return `<div class="card row" style="flex-wrap:nowrap"><div class="grow"><b style="font-size:18px">계정</b><div style="font-size:15px;color:var(--sub)">${st}</div></div>${bt}</div>`;
}
// 결제 내역의 이름. 그룹반 결제는 누르면 그 반원의 결제를 보고 지울 수 있다 (뺀 반원·없앤 반도)
function gPayBtn(p) {
  const g = p.gid && grp(p.gid), i = g ? g.people.findIndex(x => L.gPid(g, x) === p.pid) : -1, nm = esc(mem(p.mid)?.name || p.name || '');
  return p.mid && mem(p.mid) ? `<button class="lk" data-act="pyOpen" data-id="${esc(p.id)}">${nm}</button>` : i < 0 ? nm : `<button class="lk" data-act="gOne" data-g="${esc(g.id)}" data-i="${i}">${nm}</button>`;
}
function payHtml() {
  const s = settle(moreMonth), P = S.pay;
  return `<div class="card"><div class="dn"><button class="ib" data-mm="-1" aria-label="이전 달">${IC.l}</button><b>${s.d.getFullYear()}년 ${s.d.getMonth() + 1}월</b><button class="ib" data-mm="1" aria-label="다음 달">${IC.r}</button></div>
  <div style="color:var(--sub)">예상 내 수입</div><div class="money">${won(s.est)}</div>${moreMonth ? '' : earnDiff()}
  <div class="kv"><span>결제 ${s.pays.length}건</span><b>${won(s.tot)}</b></div><div class="kv"><span>진행 ${s.held.length}회</span><b>${(s.mins / 60).toFixed(1)}시간</b></div>
  <button class="btn w" data-x="earn" style="margin-top:8px">최근 6개월 · 이번 달 내역 보기</button></div>
  <div class="card"><h2>정산 방식</h2><div class="row"><select id="payMode" class="grow" aria-label="정산 방식"><option value="rate" ${P.mode === 'rate' ? 'selected' : ''}>비율제 (결제액 %)</option><option value="hour" ${P.mode === 'hour' ? 'selected' : ''}>시급제 (시간 × 시급)</option></select><input id="payVal" style="max-width:120px" inputmode="numeric" value="${esc(P.mode === 'rate' ? P.rate : P.hourly)}" aria-label="정산 값"></div>
  ${P.mode === 'rate' ? `<label for="gMode">그룹반 정산</label><div class="row"><select id="gMode" class="grow"><option value="same">개인과 같은 비율</option><option value="rate" ${P.gmode === 'rate' ? 'selected' : ''}>그룹만 다른 비율 (%)</option><option value="fix" ${P.gmode === 'fix' ? 'selected' : ''}>수업 1회당 금액 (원)</option></select>${P.gmode === 'rate' || P.gmode === 'fix' ? `<input id="gVal" style="max-width:120px" inputmode="numeric" value="${esc(P.gmode === 'rate' ? P.grate ?? '' : P.gfix ?? '')}" aria-label="그룹반 정산 값">` : ''}</div><p class="meta" style="margin-bottom:0">${P.gmode === 'fix' ? '반 수업을 진행할 때마다 한 번 쌓여요. 반원 수와는 상관없고, 반원이 낸 결제는 결제 내역에만 보여요.' : '반원이 결제하면 바로 쌓여요.'} 바꾸면 지난달 금액도 이 방식으로 다시 보여요.</p>` : '<p class="meta" style="margin-bottom:0">그룹반 수업도 수업 시간으로 쌓이고, 반원이 낸 결제는 결제 내역에만 보여요.</p>'}</div>
  ${(u => u.length ? `<div class="card"><h2>아직 안 받은 결제 <small>${u.length}건 · ${won(u.reduce((a, p) => a + (+p.amt || 0), 0))}</small></h2><p class="meta">위 금액에는 들어 있지 않아요.</p>${u.map(p => `<div class="hl"><div>${gPayBtn(p)}<small>${won(p.amt)}${p.dueOn ? ` · ${dayK(p.dueOn)} 예정` : ' · 날짜 미정'}</small></div><button class="btn" data-act="pyGot" data-id="${esc(p.id)}">받았어요</button></div>`).join('')}</div>` : '')(S.payments.filter(p => p.un))}
  ${s.pays.length ? `<div class="card"><h2>결제 내역</h2><table class="tbl">${s.pays.map(p => `<tr><td>${md(p.date)}</td><td>${gPayBtn(p)}</td><td class="meta">${p.gid ? esc(grp(p.gid)?.name || '그룹반') + ' · ' : ''}${esc(planOf(p.plan)?.n || (p.gid ? p.c + '회' : ''))}${p.disc ? ' · ' + esc(p.disc) : ''}</td><td class="num">${won(p.amt)}</td></tr>`).join('')}</table></div>` : ''}`;
}
function prodHtml() {
  return `<div class="card"><h2>상품 · 가격</h2><p class="meta">횟수를 바꿔도 이미 등록했거나 미리 결제한 회원은 그대로이고, 다음 등록부터 바뀌어요.</p>${S.products.map((p, i) => `<div class="pd"><div class="row"><input data-prod="${i}" data-f="n" value="${esc(p.n)}" class="grow" style="width:0" aria-label="상품명"><input data-prod="${i}" data-f="f" value="${esc(p.f)}" inputmode="numeric" style="width:110px" aria-label="가격"></div>
  <div class="g3"><select data-prod="${i}" data-f="type" aria-label="${esc(p.n)} 종류"><option value="regular">개인</option><option value="group" ${p.type === 'group' ? 'selected' : ''}>그룹</option></select><div class="un"><input data-prod="${i}" data-f="c" value="${esc(p.c)}" inputmode="numeric" maxlength="3" aria-label="${esc(p.n)} 횟수"><span>회</span></div><select data-prod="${i}" data-f="min" aria-label="${esc(p.n)} 1회 시간">${minOpts(p.min)}</select></div></div>`).join('')}
  <button class="btn w" data-act="addProduct" style="margin-top:10px">상품 추가</button></div>
  <div class="card"><h2>할인 <small>없으면 비워 두세요</small></h2>${(S.discounts || []).map((x, i) => `<div class="row" style="margin-top:6px"><input data-disc="${i}" data-f="n" value="${esc(x.n)}" class="grow" style="width:0" aria-label="할인 이름"><input data-disc="${i}" data-f="v" value="${esc(x.v)}" inputmode="numeric" style="width:70px" aria-label="할인 %"><span class="meta">%</span><button class="btn dan" data-act="delDisc" data-i="${i}" aria-label="할인 삭제">✕</button></div>`).join('')}
  <button class="btn w" data-act="addDisc" style="margin-top:10px">할인 추가</button></div>`;
}
function commHtml() {
  return '<div class="card"><h2>준비하고 있어요</h2><p class="meta">아직 쓸 수 있는 기능이 없어요. 준비되면 여기에서 알려 드릴게요.</p></div>';
}
function venueHtml() {
  return `<div class="card"><label for="vName" style="margin-top:0">테니스장 이름</label><input id="vName" value="${esc(S.venue?.name || '')}"><label for="vLesson">레슨 시간 안내</label><input id="vLesson" value="${esc(S.venue?.lesson || '')}"><label for="coachName">코치 이름</label><input id="coachName" value="${esc(S.coach || '')}"><label for="vTel">안내 문구에 넣을 전화번호</label><input id="vTel" inputmode="tel" maxlength="20" value="${esc(S.venue?.tel || '')}"></div>`;
}
function dataHtml() {
  return `<div class="card"><h2>백업 파일 받기</h2><p class="meta">회원·레슨·결제 기록을 파일 하나로 저장해요.</p><button class="btn pri w" data-act="export">백업 파일 받기</button></div>
  <div class="card"><h2>엑셀·텍스트로 회원 추가</h2><p class="meta">기존 회원은 그대로 두고 새 회원만 더해요.</p><button class="btn w" data-imp="open">회원 명단 불러오기</button></div>
  <div class="card"><h2>백업 파일 불러오기</h2><p class="meta">불러오면 ${sb && user ? '이 기기뿐 아니라 <b>클라우드와 다른 기기(폰·PC)</b>의' : '이 기기의'} 지금 데이터(회원·레슨·결제·차감 기록)가 불러온 파일 내용으로 바뀌어요.</p><label for="impFile">백업 파일 고르기</label><input type="file" id="impFile" accept="application/json,.json"></div>`;
}

// ---------- 시트(바텀시트, PC는 오른쪽 창) ----------
// back: 앞 창으로 돌아가는 버튼 { act, id }
let fromTodo = false;                              // "챙길 일" 목록에서 연 창이면 뒤로 버튼으로 목록에 돌아간다
function openSheet(title, html, back) { if (!back && fromTodo) back = { act: 'todoOpen' }; const bk = $('shBack'); if (bk) { bk.hidden = !back; bk.dataset.act = back?.act || ''; bk.dataset.id = back?.id || ''; } const same = $('sheet').classList.contains('open') && $('shTitle').textContent === title; $('shTitle').textContent = title; $('shBody').innerHTML = html; const q = $('shBody').querySelector('[data-sh]')?.dataset.sh || ''; $('sheet').classList.toggle('lite', q.includes('lite')); $('sheet').classList.toggle('snug', q.includes('snug') && !document.body.classList.contains('toasting')); $('sheet').classList.add('open'); if (!same) $('sheet').firstElementChild.scrollTop = 0; placeToast(); bindInputs(); }
function closeSheet() { const j = jrNext; jrNext = ''; fromTodo = false; rnPop = []; $('sheet').classList.remove('open'); placeToast(); sheetClosed(); if (j && !$('sheet').classList.contains('open')) openJr(j); }

// 기록 목록 (최신순). 한 줄: 시각 / 무엇이 바뀌었나 · 처리 경로 · 남은 a → b / 처리·되돌림
function histBlock(es, title = '기록') {
  if (!es.length) return '';
  return `<h2>${title}</h2><div class="hist">${es.map(L.histLine).map(x => `<div><span>${esc(x.when)}</span><span class="grow">${esc(x.change)}${x.via ? ` <small>· ${esc(x.via)}</small>` : ''}${x.left ? ` <small>· ${esc(x.left)}</small>` : ''}</span>${x.kind === '되돌림' ? `<b class="over">${x.kind}</b>` : `<span>${esc(x.kind)}</span>`}</div>`).join('')}</div>`;
}
// unlock: "지난 기록 고치기"를 두 번 눌러 이번에 연 시트에서만 잠금을 푼 상태
function openLesson(id, unlock) {
  const l = S.lessons.find(x => x.id === id); if (!l) return;
  if (l.gid) return openGroupLesson(l);
  const m = mem(l.mid);
  if (!m) return toast('회원 정보를 찾을 수 없어요');
  unlockedId = unlock ? l.id : null;
  const lockedRaw = L.isLocked(l, todayNow()), locked = lockedRaw && !unlock;
  const n = numOf(l), cur = L.inCur(m, l), pk = T.packOf(S, l), pkMk = pk.filter(x => x !== l && L.needMk(S, x));
  const numTxt = l.status === 'plan' ? (cur ? ` · 다음 ${seqNum(m, l)}회차` : '') : n ? ` · ${n}회차` : '';
  // 이번 등록분이 아닌 레슨은 지금 남은 횟수에서 빠지지 않는다는 것을 분명히 보여 준다 (아래 hd)
  const stTxt = bdg(l)[0] + (whyT(l) ? ' · ' + whyT(l) : '');
  const lockLine = locked ? `<div class="k">${esc(stTxt)} · ${md(L.procDay(l))} 기록 · 지난 기록은 잠겨 있어요</div><button class="nb" data-act="unlockL" data-id="${esc(l.id)}">지난 기록 고치기</button>`
    : unlock && lockedRaw ? `<div class="k"><b>지난 기록 고치는 중 · 바꾸면 오늘 기록이 돼요</b></div>` : l.status !== 'plan' ? `<div class="k">지금 상태: <b>${esc(stTxt)}</b></div>` : '';
  const c1 = cur && !HELD.includes(l.status) ? ' (1회 차감)' : '';
  const hd = `<div class="shh" data-sh="snug"><div class="hi"><div class="k">${dayK(l.date)} (${DAYS[wdOf(l.date)]}) ${esc(l.time)}–${endT(l.time, l.dur)}${numTxt ? '<br>' + numTxt.slice(3) : ''}${l.kind === 'makeup' && L.mkFrom(S, l) ? `<br>${mkTxt(l)}` : ''}</div><div class="lf">${cur ? `남은 <b class="${leftRaw(m) < 0 ? 'over' : ''}">${leftRaw(m)}</b> / ${esc(m.total || '-')}회` : ''}</div></div>
  ${l.status === 'plan' ? rlLine(l) + (l.mr?.mv ? `<button class="btn w" style="margin-top:8px" data-act="mvFree" data-id="${esc(l.id)}">시간 변경에 쓴 보강 1회 취소</button>` : '') : ''}${cur ? (leftRaw(m) < 0 ? `<div class="k over">${-leftRaw(m)}회 초과 진행</div>` : '') : `<div class="k"><b>${preWord(m, l)} · ${l.status === 'plan' ? '처리해도 ' : ''}지금 남은 횟수에서 안 빠짐</b></div>`}${lockLine}
  ${locked ? '' : `<button class="go" data-ls="ok">진행${c1}</button><div class="nbs"><button class="nb" data-ls="noshow" aria-label="노쇼${c1}">노쇼</button><button class="nb" data-act="offL" data-id="${esc(l.id)}">휴강</button><button class="nb" data-x="tog" data-v="mvBox">시간 변경</button></div>${l.status !== 'plan' ? '<button class="nb" data-ls="plan">예정으로 되돌리기</button>' : ''}`}</div>`;
  const mk = (l.status === 'miss' || l.status === 'off') ? `<div class="card" id="mkBox" style="margin-top:16px"><h2>보강</h2>${rlMk(l)}<div id="ofBox" data-id="${esc(l.id)}">${offBox(l)}</div>${L.mkOf(S, l) ? (x => `<button class="btn w" data-lesson="${esc(x.id)}">${md(x.date)} (${DAYS[wdOf(x.date)]}) ${esc(x.time)} 보강 보기</button>`)(L.mkOf(S, l)) : `<div class="g2"><div><label for="mkDate">날짜</label><input type="date" id="mkDate" value="${addDays(TODAY, 1)}"></div><div><label for="mkTimeH">시간</label>${timeSel('id="mkTime"', l.time, 'mkTimeH')}</div></div><label for="mkDur">길이</label><select id="mkDur">${minOpts(l.dur)}</select>${pkMk.length ? `<label class="ck"><input type="checkbox" id="mkAll" checked> ${esc(packName(pkMk))}님도 같은 시간에 보강</label>` : ''}<div class="row" style="margin-top:10px"><button class="btn pri grow" data-act="makeMk" data-id="${esc(l.id)}">보강 잡기</button>${l.mr && l.status === 'miss' ? `<button class="btn" data-act="rlCut" data-id="${esc(l.id)}">횟수 차감</button>` : l.of ? '' : `<button class="btn" data-act="skipMk" data-id="${esc(l.id)}">보강 안 함</button>`}</div>`}</div>` : '';
  const h = `${hd}${mk}
  ${locked ? '' : mvBox(l)}
  ${l.memo ? `<p class="lm"><b>메모</b> ${esc(l.memo)}</p>` : ''}
  <div class="row" style="flex-wrap:nowrap"><button class="btn grow" data-act="msgFor" data-id="${esc(l.id)}">메시지 보내기</button><button class="btn" data-act="moreL" data-id="${esc(l.id)}" aria-label="더 보기: 메모, 회원 정보, 레슨 삭제">${IC.dots}</button></div>
  ${histBlock(L.histOf(S, l.id))}`;
  openSheet(`${m.name}`, h, pk.length > 1 ? { act: 'tmOpen', id: l.id } : undefined); $('shBody').dataset.lesson = l.id;
}
const mvBox = l => `<div class="card" id="mvBox" hidden><h2>시간 변경</h2><div class="g2"><div><label for="mvDate">날짜</label><input type="date" id="mvDate" value="${esc(l.date)}"></div><div><label for="mvTimeH">시간</label>${timeSel('id="mvTime"', l.time, 'mvTimeH')}</div></div><label for="mvDur">길이</label><select id="mvDur">${minOpts(l.dur)}</select>${l.status === 'plan' && rlOf(l) ? '<label class="ck"><input type="checkbox" id="mvMk"> 회원 사정이에요 (보강 1회로 세요)</label>' : ''}<button class="btn pri w" style="margin-top:10px" data-act="moveL" data-id="${esc(l.id)}">이 레슨만 바꾸기</button></div>`;
// 휴강: 사유는 누른 뒤에만 보여 준다. 사유를 누르면 바로 처리(data-lsr)
function openOff(id) {
  const l = S.lessons.find(x => x.id === id); if (!l) return;
  if (L.isLocked(l, todayNow()) && unlockedId !== l.id) return openLesson(l.id);
  const bt = (st, r, x) => `<button class="mi" data-lsr="${st}" data-why="${r}"><span>${r}${x ? `<small>${x}</small>` : ''}</span></button>`;
  openSheet('왜 쉬나요?', `<p data-sh="lite snug" class="meta hi" style="margin:0 0 10px">${esc(labelOf(l))} · ${dayK(l.date)} (${DAYS[wdOf(l.date)]}) ${esc(l.time)}<br>휴강하면 횟수는 줄지 않아요.</p><div class="list">${l.gid ? '' : bt('miss', '회원', '회원 사정' + rlSub([l]))}${REASONS_OFF.map(([r, x]) => bt('off', r, x)).join('')}</div>`, { act: 'backL', id: l.id });
  $('shBody').dataset.lesson = l.id;
}
function openLessonMore(id) {
  const l = S.lessons.find(x => x.id === id), m = l && mem(l.mid); if (!m) return;
  const locked = L.isLocked(l, todayNow()) && unlockedId !== l.id;
  openSheet(m.name, `<label for="lMemo" style="margin-top:0">이 레슨 메모</label><input id="lMemo" value="${esc(l.memo || '')}" data-lmemo="${esc(l.id)}">
  <button class="btn w" style="margin-top:16px" data-member="${esc(m.id)}">회원 정보</button>
  ${locked ? '' : `<button class="btn line w" style="margin-top:12px" data-act="delL" data-id="${esc(l.id)}">레슨 삭제</button>`}`, { act: 'backL', id: l.id });
  $('shBody').dataset.lesson = l.id;
}
// ---------- 팀 레슨 창 (2:1~4:1, docs/spec/update2.md) ----------
function openTeam(id, mv) {
  const l0 = S.lessons.find(x => x.id === id); if (!l0) return; const p = T.packOf(S, l0); if (p.length < 2) return openLesson(id);
  const l = p[0], ps = p.filter(x => x.status === 'plan'), n = ps.length, I = `data-id="${esc(l.id)}"`;
  openSheet(packName(p), `<div class="shh" data-sh="snug"><div class="hi"><div class="k">${dayK(l.date)} (${DAYS[wdOf(l.date)]}) ${esc(l.time)}–${endT(l.time, l.dur)}<br>${p.length}:1 레슨</div></div>
  ${n ? `<button class="go" data-act="tmOk" ${I}>${n === p.length ? '모두 진행 (각 1회 차감)' : `남은 ${n}명 진행 (각 1회 차감)`}</button><div class="nbs"><button class="nb" data-act="tmOff" ${I}>${n === p.length ? '모두 휴강' : `남은 ${n}명 휴강`}</button><button class="nb" data-x="tog" data-v="mvBox">시간 변경</button></div>` : ''}</div>
  <p class="meta" style="margin:14px 4px 6px">한 분만 노쇼이거나 못 오시면 그분을 눌러 주세요.</p>
  <div class="list">${p.map(x => `<button class="li m" data-lesson="${esc(x.id)}"><span class="nm">${esc(labelOf(x))}<small>${esc([numOf(x) ? numOf(x) + '회차' : '', mkTxt(x), whyT(x), OF_T[RL.offState(S, x, todayNow())]].filter(Boolean).join(' · ') || (L.inCur(mem(x.mid), x) ? '' : '이전 등록분'))}</small></span><span class="r">${leftN(mem(x.mid))}<span class="b ${bdg(x)[1]}">${bdg(x)[0]}</span></span></button>`).join('')}</div>
  ${n ? mvBox(l).replace('data-act="moveL"', 'data-act="tmMove"').replace('이 레슨만 바꾸기', `${n === p.length ? '모두' : `남은 ${n}명`} 이 시간으로 바꾸기`) : ''}`);
  if (mv && $('mvBox')) { $('mvBox').hidden = false; $('mvBox').scrollIntoView({ block: 'center' }); }
}
const tmPlan = id => { const l = S.lessons.find(x => x.id === id); return l ? T.packOf(S, l).filter(x => x.status === 'plan') : []; };
// ---------- 휴강 규칙 (docs/spec/rule.md). 계산은 rule.js ----------
const rlOf = l => l.mid && mem(l.mid) ? RL.check(S, mem(l.mid), l, todayNow()) : null;
const rlTxt = r => `보강 ${r.n}회 중 ${r.left}회 남음${r.by ? ` · ${md(r.by)}까지` : ''}`;
const rlLine = l => { const r = rlOf(l); return r ? `<div class="k">${r.over ? `<b>${rlTxt(r)}</b>` : rlTxt(r)}</div>` : ''; };
const rlSub = ls => { const rs = ls.map(rlOf).filter(Boolean); return !rs.length ? '' : rs.some(r => r.over) ? ' · 보강 횟수나 기한을 넘겨요' : ` · 보강 1회 사용${new Set(rs.map(r => r.by)).size === 1 && rs[0].by ? ` (${md(rs[0].by)}까지)` : ''}`; };
// 휴강한 레슨의 보강 상자 첫 줄
function rlMk(l) {
  if (!l.mr || l.status !== 'miss' || L.mkOf(S, l)) return '';
  const ack = l.mr.ack ? `<br>회원이 규정을 확인한 때: ${ackT(l.mr.ack)}` : '';
  if (l.mr.x) return `<p class="meta hi" style="margin-top:0">예외로 보강하기로 했어요. 기한이 없어요.${ack}</p>`;
  return RL.lateMk(l, todayNow()) ? `<p class="over" style="margin:0 0 8px">보강 기한(${md(l.mr.by)})이 지났어요. 횟수 차감이나 예외로 보강을 정해 주세요.${ack}</p><button class="btn w" data-act="rlEx" data-id="${esc(l.id)}">예외로 보강하기</button>`
    : `<p class="meta hi" style="margin-top:0">${l.mr.by ? `${dayK(l.mr.by)}까지 보강할 수 있어요.` : '다음 결제일을 아직 알 수 없어 기한이 없어요.'}${ack}</p>`;
}
const ackT = t => { const d = new Date(t); return Number.isNaN(+d) ? '' : `${md(ymd(d))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// 횟수나 기한을 넘겼을 때 코치가 고른다. 돌려주는 값: 'x' 예외로 보강 | 'cut' 횟수 차감 | '' 그만두기
async function askOver(over, who, by, noCut) {
  const a = await ask([over === 'cnt' ? `${who}님은 이번 결제 회차의 회원 사정 보강을 모두 썼어요.` : `${who}님의 보강 기한은 ${dayK(by)}까지예요.`, noCut ? '예외로 진행할까요?' : '횟수 차감은 1회를 쓴 것으로 처리해요. 예외로 보강은 횟수가 줄지 않아요.'], { okLabel: noCut ? '예외로 진행' : '예외로 보강', fixLabel: noCut ? '' : '횟수 차감', calm: true, title: over === 'cnt' ? '보강 횟수를 넘겼어요' : '보강 기한을 넘겼어요' });
  return a === 'ok' ? 'x' : a === 'fix' ? 'cut' : '';
}
// 회원 사정으로 차감. 예정 레슨은 노쇼 처리와 같은 길(선결제 자동 시작 포함), 이미 휴강한 레슨은 지금 회차에서 1회
function cutL(l, via) {
  if (l.status === 'plan' && L.inCur(mem(l.mid), l)) {
    const m = mem(l.mid), k = l.date + l.time, first = !S.lessons.some(x => x !== l && x.status === 'plan' && L.inCur(m, x) && x.date + x.time < k), t = todayNow();
    const mr = l.mr, res = L.processLesson(S, l, 'noshow', '회원', { via, today: first && l.date > t ? l.date : t }); return res && { undo: () => { L.undoProcess(S, l, res); if (mr) l.mr = mr; } };
  }
  const prev = L.cutMiss(S, l, { via }); return prev && { undo: () => L.restoreLesson(S, l, prev) };
}
function cutToast(l, u) { const m = mem(l.mid); toast('', () => { if (!S.lessons.includes(l)) return false; u.undo(); save(); render(); }, `${esc(labelOf(l))} ${md(l.date)} 회원 사정 · 1회 차감 · ${leftHtml(m, true)}`, `${labelOf(l)} ${md(l.date)} 차감 취소`); }
// ---------- 날씨·공휴일·코치 사정 휴강 (docs/spec/off.md) ----------
const OF_T = { wait: '답 기다림', want: '보강 희망', no: '연기' };
// 답이 없는데 보강을 잡으면 원하신 것으로 적는다 (날짜를 바꾸려고 보강을 지웠을 때 보강 목록에 다시 나오게)
const ofBook = l => { if (l.of && !l.of.w) RL.setWant(l, 'y', 'c'); };
// 이 휴강으로 결제일이 어떻게 되는지 한 줄
function offDayTxt(l) {
  const m = mem(l.mid), x = RL.offDays(S, l, todayNow()); if (!m) return '';
  if (L.openPrepays(S, m).length) return '다음 회차를 이미 결제하셔서 결제는 그대로이고, 일정만 한 번 뒤로 가요.';
  if (m.due && m.dueOn) return `결제 예정일 ${md(m.dueOn)}은 직접 적으신 날이라 그대로 뒀어요. 필요하면 회원 정보에서 고쳐 주세요.`;
  return x.p0 && x.p1 && x.p0 !== x.p1 ? `다음 결제일 ${md(x.p0)} → ${md(x.p1)}` : '';
}
function offBox(l) {
  const t = todayNow(), st = RL.offState(S, l, t); if (!st || st === 'mk') return '';
  if (L.mkOf(S, l)) return `<p class="meta hi" style="margin:0 0 8px">잡은 보강도 쉬었어요. ${st === 'want' ? '아래 보강 레슨을 열어 다시 잡아 주세요.' : '보강 없이 한 번 뒤로 미뤄요.'}${(d => d && '<br>' + d)(offDayTxt(l))}</p>`;
  const pk = T.packOf(S, l).filter(x => x === l || (x.status === 'off' && x.of)), many = pk.length > 1, d = offDayTxt(l);
  const who = x => { const w = x.of.w || (t > x.of.by ? 'n' : ''), B = (v, n) => `<button class="btn ${w === v ? 'pri' : ''} grow" data-act="ofW" data-id="${esc(x.id)}" data-w="${v}" aria-pressed="${w === v}">${n}</button>`;
    return `${many ? `<h3 style="margin:12px 0 0">${esc(labelOf(x))}</h3>` : ''}<p class="meta" style="margin:6px 0 0">${x.of.w ? `${x.of.s === 'm' ? '회원 화면에서 고른 답' : '코치님이 적은 답'} · ${ackT(x.of.wt)}` : w ? '답이 없어 연기로 정해졌어요' : '아직 답이 없어요'}</p><div class="row" style="margin-top:8px">${B('y', '보강 원해요')}${B('n', '미뤄도 돼요')}</div>`; };
  return `<p class="${st === 'want' ? 'over' : 'meta hi'}" style="margin:0">${st === 'wait' ? `보강을 원하시는지 ${dayK(l.of.by)}까지 답을 기다려요. 답이 없으면 한 번 뒤로 미뤄요.` : st === 'want' ? '보강을 원하셔요. 날짜를 정해 주세요.' : `보강 없이 한 번 뒤로 미뤄요.${many ? ' 함께 하는 분이 모두 원하실 때만 보강해요.' : ''}`}</p>${d ? `<p style="margin:6px 0 0">${d}</p>` : ''}${pk.map(who).join('')}<p class="meta" style="margin:12px 0 0">${st === 'want' ? '' : '그래도 보강하시려면 아래에서 날짜를 정하세요. '}${L.inCur(mem(l.mid), l) ? '보강을 잡으면 결제일은 원래대로예요.' : '지난 회차에 쉰 레슨이라, 보강하면 이번 회차의 1회로 진행하고 결제일이 한 번 당겨져요.'}</p>`;
}
const offFill = () => { const el = $('ofBox'), l = el && S.lessons.find(x => x.id === el.dataset.id); if (l) el.innerHTML = offBox(l); };
function offWaitHtml() {
  const ps = T.packs(S, S.lessons.filter(l => l.of && RL.offState(S, l, todayNow()) === 'wait' && mem(l.mid) && !isEnd(mem(l.mid))).sort((a, b) => a.date + a.time < b.date + b.time ? -1 : 1));
  return ps.length ? '<h2>답을 기다리는 휴강</h2>' + listHtml(ps, p => `<button class="li" data-lesson="${esc(p[0].id)}" data-sec="mkBox"><span class="t">${md(p[0].date)}</span><span class="nm">${esc(packName(p))}<small>${esc([p[0].why, p.length > 1 ? `답 ${p.filter(x => x.of.w).length}/${p.length}명` : ''].filter(Boolean).join(' · '))}</small></span><span class="r"><span class="b plan">${md(p[0].of.by)}까지</span></span></button>`, '') : '';
}
// 회원이 남긴 답 받기 (supabase-member-off.sql). 저장하거나 받는 중이면 다음번에 옮긴다
let ofOn = false, ofAt = 0, ofNoAt = 0, ofGen = 0;
async function offLoad(force) {
  if (!mvReady() || !MV.listOffs || !RL.offOn(S) || Date.now() - ofNoAt < 600000 || (!force && Date.now() - ofAt < 5000)) return false;
  const ep = EP.take(), g = ++ofGen; ofAt = Date.now(); let x;
  try { x = await MV.listOffs(sb); if (!EP.ok(ep) || g !== ofGen) return false; }
  catch (e) { if (EP.ok(ep) && e.code === 'NO_SQL') { ofNoAt = Date.now(); ofOn = false; } return false; }
  if (!ofOn) { ofOn = true; mvDue = true; }       // 처음 성공: 회원 화면에 버튼이 보이게 한 번 더 올림
  if (pushing || pulling || pendingApply || blocked) return false;
  const gsig = () => JSON.stringify(S.lessons.filter(l => l.gf).map(l => l.gf)), gwas = gsig(), was = JSON.stringify(S.lessons.filter(l => l.of).map(l => l.of)), ch = RL.takeOffs(S, x || []);
  const gc = RL.takeGoffs(S, x || []); if (gsig() === gwas && JSON.stringify(S.lessons.filter(l => l.of).map(l => l.of)) === was) return true;
  save(); render(); offFill(); goffFill();
  if (gc.length) return toast(gc.length === 1 && !ch.length ? `${gc[0].p.name}님이 ${md(gc[0].l.date)} 그룹 휴강에 "${gc[0].w === 'y' ? '보강을 원해요' : '할인받을게요'}"라고 답했어요` : `휴강 답이 ${ch.length + gc.length}건 왔어요`), true;
  if (ch.length) toast(ch.length === 1 ? `${labelOf(ch[0])}님이 ${md(ch[0].date)} 휴강에 "${ch[0].of.w === 'y' ? '보강을 원해요' : '미뤄도 괜찮아요'}"라고 답했어요` : `휴강 답이 ${ch.length}건 왔어요`);
  return true;
}
// ---------- 개인레슨 상담 (ask.js, docs/spec/ask.md): 요청을 받아 상태만 적는다. 일정·횟수·결제는 바꾸지 않는다 ----------
let akOn = false, akAt = 0, akNoAt = 0, akGen = 0;
async function askLoad(force) {
  if (!mvReady() || !MV.listAsks || Date.now() - akNoAt < 600000 || (!force && Date.now() - akAt < 5000)) return false;
  const ep = EP.take(), g = ++akGen; akAt = Date.now(); let x;
  try { x = await MV.listAsks(sb); if (!EP.ok(ep) || g !== akGen) return false; }
  catch (e) { if (EP.ok(ep) && e.code === 'NO_SQL') { akNoAt = Date.now(); akOn = false; } return false; }
  if (!akOn) { akOn = true; mvDue = true; }       // 처음 성공: 반원 화면에 버튼이 보이게 한 번 더 올림
  if (pushing || pulling || pendingApply || blocked) return false;
  const { add, off } = AK.takeAsks(S, x || []); if (!add.length && !off.length) return true;
  save(); render(); askFill(); const a = add[0] || off[0], n = add.length + off.length;
  toast(n > 1 ? `개인레슨 상담 소식이 ${n}건 왔어요` : `${a.name}님이 개인레슨 상담을 ${add.length ? '요청했어요' : '취소했어요'}`); return true;
}
const ASK_C = { wait: 'warn', talk: 'due', done: 'ok', hold: 'hold', cancel: 'plan' }, askB = a => `<span class="b ${ASK_C[a.st] || 'plan'}">${AK.ASK_ST[a.st] || ''}</span>`;
const askDay = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const askBar = () => { const l = AK.askTodo(S); return l.length ? `<button class="cmbar" id="akBar" data-act="askOpen">${IC.msg}<span><b>개인레슨 상담 요청 ${l.length}건</b><small>${esc(l[0].name)}님${l.length > 1 ? ` 외 ${l.length - 1}명` : ''}이 기다리고 있어요</small></span>${IC.r}</button>` : ''; };
const askP = a => { const g = grp(a.gid), p = g?.people.find(x => L.gPid(g, x) === a.pid); return p && { g, p }; };
function asksHtml() {
  const all = AK.asksOf(S), sec = (k, t) => { const l = all.filter(a => a.st === k); return l.length ? `<h2 class="rs">${t} <small>${l.length}건</small></h2><div class="list">${l.map(a => `<button class="li" style="grid-template-columns:1fr auto" data-act="askOne" data-id="${esc(a.id)}"><span class="nm" style="white-space:normal">${esc(a.name)}<small style="white-space:normal">${esc(a.gn)} · ${esc(AK.wantTxt(a))}${a.memo ? ' · 메모 있음' : ''}</small></span><span class="n">${askDay(a.at).split(' ')[0]}</span></button>`).join('')}</div>` : ''; };
  return ['wait', 'talk', 'hold', 'done', 'cancel'].map(k => sec(k, AK.ASK_ST[k])).join('') || `<div class="empty">아직 상담 요청이 없어요.</div><p class="meta">${S.askOff ? '반원 화면에서 버튼을 숨겨 두셨어요. 더보기 → 업장 정보에서 켤 수 있어요.' : mvReady() ? akOn ? '그룹 반원이 본인 화면에서 "개인레슨 상담 받기"를 누르면 여기에 쌓여요.' : '서버 준비(supabase-member-ask.sql)를 한 번 실행하면 쓸 수 있어요.' : '로그인하면 쓸 수 있어요.'}</p>`;
}
const openAsks = () => openSheet('개인레슨 상담', `<div id="askList">${asksHtml()}</div>`);
function openAsk(id) {
  const a = (S.asks || []).find(x => x.id === id); if (!a) return openAsks(); const w = askP(a), I = `data-id="${esc(a.id)}"`, kv = (k, v) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
  openSheet(`${a.name} 상담`, `<div class="card" id="askBox" ${I} data-sig="${esc(JSON.stringify([a.st, a.memo]))}">${kv('지금 상태', askB(a))}${kv('반', esc(a.gn) + (w && !w.p.out && !w.g.end ? '' : ' · 지금은 반에 없어요'))}${kv('원하는 때', esc(AK.wantTxt(a)))}${kv('요청한 때', askDay(a.at))}${w?.p.phone ? kv('연락처', esc(w.p.phone)) : ''}</div>
  <div class="card"><h2>상태 바꾸기</h2><div class="g2">${['wait', 'talk', 'done', 'hold'].map(k => `<button class="btn ${a.st === k ? 'pri' : ''}" data-act="askSt" ${I} data-k="${k}" aria-pressed="${a.st === k}" ${k === 'wait' && AK.askGone(a) ? 'disabled' : ''}>${AK.ASK_ST[k]}</button>`).join('')}</div><p class="meta" style="margin-bottom:0">반원 화면에는 "상담 요청됨"과 "코치님이 확인했어요"만 보여요. 보류나 전환 완료로 바꾸면 처음 버튼으로 돌아가요.</p></div>
  ${a.st === 'done' ? `<button class="btn pri w" style="margin-bottom:12px" data-act="askReg" ${I}>개인레슨 회원으로 등록하기</button><p class="meta">이름${w?.p.phone ? '과 연락처' : ''}를 채운 회원 추가 창이 열려요. 반에서 빼기와 결제는 따로 해 주세요.</p>` : ''}
  <div class="card"><label for="akMemo" style="margin-top:0">상담 메모 <small>코치님만 보여요</small></label><textarea id="akMemo" rows="3" maxlength="500">${esc(a.memo || '')}</textarea><button class="btn w" style="margin-top:8px" data-act="askMemo" ${I}>메모 저장</button></div>
  <div class="card"><h2>지난 기록</h2>${(a.log || []).slice().reverse().map(x => kv(askDay(x.t), x.to === 'wait' && x.t === a.at ? '상담 요청' : AK.ASK_ST[x.to] || '')).join('')}</div>`, { act: 'askOpen' });
}
// 다른 기기나 회원이 바꾼 내용을 열어 둔 창에 보인다. 메모를 적는 중이면 그대로 둔다
function askFill() {
  if (!$('sheet').classList.contains('open')) return; if ($('askList')) { $('askList').innerHTML = asksHtml(); return; }
  const b = $('askBox'), a = b && (S.asks || []).find(x => x.id === b.dataset.id); if (a && b.dataset.sig !== JSON.stringify([a.st, a.memo]) && document.activeElement !== $('akMemo') && $('akMemo').value === $('akMemo').defaultValue) openAsk(a.id);
}
const clipSetHtml = () => `<div class="card"><h2>레슨 영상 길이</h2>${[[30, '30초까지 (기본)'], [60, '60초까지']].map(([n, x], i) => `<label class="ck"${i ? '' : ' style="margin-top:0"'}><input type="radio" name="clSec" value="${n}" ${CLIP.secOf(S) === n ? 'checked' : ''}> ${x}</label>`).join('')}<p class="meta" style="margin-bottom:0">60초는 화질이 조금 낮아지고, 줄이고 올리는 데 시간이 더 걸려요. 이미 올린 영상은 그대로예요.</p></div>`;
const askSetHtml = () => `<div class="card"><h2>개인레슨 상담 버튼</h2><label class="ck" style="margin-top:0"><input type="checkbox" id="akMv" ${S.askOff ? '' : 'checked'}> 그룹 반원 화면에 보이기</label><p class="meta" style="margin-bottom:0">반원이 "개인레슨 상담 받기"를 누르면 챙길 일에 떠요. 숨겨도 받은 상담은 그대로 남아요.${!mvReady() ? ' 로그인하면 쓸 수 있어요.' : !akOn ? ' 서버 준비(supabase-member-ask.sql)를 한 번 실행하면 쓸 수 있어요.' : ''}</p></div>`;
// ---------- 규칙 설정 ----------
function openRule() {
  const R = RL.ruleOf(S), on = R?.gt ? R : null, ot = !!R?.ot, v = R || RL.DEF, n = (id, t, x, u) => `<label for="${id}">${t}</label><div class="un"><input id="${id}" inputmode="numeric" maxlength="2" value="${esc(x)}"><span>${u}</span></div>`;
  openSheet('휴강 규칙', `<p class="meta hi" style="margin-top:0">${on ? '고치면 지금부터 바뀐 규칙으로 계산해요. 이미 처리한 레슨은 그대로예요.' : '레슨을 쉴 때의 규칙이에요. 기본값을 확인하고 시작해 주세요. 지금 회원은 다음에 결제한 회차부터 적용돼요. 쓰시는 기기를 모두 새 버전으로 연 뒤에 켜 주세요.'}${R && !on ? `<br><b>"${ot ? '그룹 날씨·공휴일·코치 사정' : '날씨·공휴일·코치 사정'}"이 새로 생겼어요. 나머지는 지금 쓰시는 그대로예요.</b>` : ''}</p>${R && !on ? gfSet(v, n) + (ot ? '' : ofSet(v, n)) : ''}
  <div class="card"><h2>1:1~4:1 회원 사정</h2><div class="g2"><div>${n('ruN', '회차당 보강', v.mk, '회')}</div><div>${n('ruP', '기한: 결제일 며칠 전', v.pre, '일 전')}</div></div>${n('ruL', '회차 마지막 레슨의 기한: 결제일 뒤', v.last, '일까지')}<label for="ruT">회원에게 보일 안내</label><textarea id="ruT" rows="3" maxlength="200">${esc(v.txt)}</textarea></div>${R && !ot ? '' : ofSet(v, n)}
  <div class="card"><h2>그룹 회원 사정</h2><label for="ruG" style="margin-top:0">회원 사정 불참</label><select id="ruG"><option value="">보강 없이 1회 차감</option><option value="1" ${v.gmk ? 'selected' : ''}>보강 허용 (차감 없이 보강 대기)</option></select><label for="ruGT">회원에게 보일 안내</label><textarea id="ruGT" rows="2" maxlength="200">${esc(v.gtxt)}</textarea></div>${R && !on ? '' : gfSet(v, n)}
  <button class="btn pri w" data-act="ruleSave">${on ? '저장' : '확인하고 시작'}</button>${on || (R ? ot ? S.ruleNo3 : S.ruleNo2 : S.ruleNo) ? '' : '<button class="btn w" style="margin-top:8px" data-act="ruleNo">나중에 정하기</button>'}`);
}
const gfSet = (v, n) => `<div class="card"><h2>그룹 날씨·공휴일·코치 사정</h2><p class="meta">보강을 원하는 분이 최소 인원 이상이면 원하신 분만 보강하고, 나머지는 휴강 할인을 해 드려요. 최소 인원보다 적으면 모두 휴강 할인이에요. 다음 결제일은 그대로이고, 코치님이 정하기 전에는 아무것도 바뀌지 않아요.</p>${n('ruGN', '보강 최소 인원', v.gn, '명')}</div>`;
const ofSet = (v, n) => `<div class="card"><h2>1:1~4:1 날씨·공휴일·코치 사정</h2><p class="meta">횟수는 줄지 않고, 레슨과 다음 결제일이 한 번 뒤로 가요. 보강을 원하시면 코치님이 날짜를 정하고, 결제일은 원래대로예요. 2:1~4:1은 모두 원하실 때만 보강해요.</p>${n('ruW', '보강을 원하는지 답을 기다리는 기간', v.wd, '일')}</div>`;
const ruleCard = () => { const R = RL.ruleOf(S); return `<div class="card"><h2>휴강 규칙</h2><p class="meta">${R ? `1:1~4:1은 회차당 보강 ${R.mk}회, 그룹 불참은 ${R.gmk ? '보강 허용' : '1회 차감'}. ${R.ot ? `날씨·공휴일·코치 사정은 ${R.wd}일 동안 답을 기다려요.` : '날씨·공휴일·코치 사정 규칙은 아직 켜지 않았어요.'} ${R.gt ? `그룹 휴강은 ${R.gn}명 이상 원하면 보강해요.` : '그룹 휴강 규칙은 아직 켜지 않았어요.'} ${dayK(ymd(new Date(R.at)))}부터 사용 중이에요.${R.ot && mvReady() && ofNoAt && !ofOn ? '<br><b>회원 화면에서 답을 받으려면 서버 준비(supabase-member-off.sql)를 한 번 실행해 주세요. 그 전에는 코치님이 레슨 창에서 적으시면 돼요.</b>' : ''}` : '아직 켜지 않았어요. 켜기 전에는 지금까지와 똑같아요.'}</p><button class="btn w" data-act="ruleOpen">${R ? '규칙 고치기' : '기본값 보고 시작하기'}</button></div>`; };
const ruleWant = () => !isBlank() && (RL.ruleOf(S) ? (!RL.offOn(S) && !S.ruleNo2) || (!RL.gfOn(S) && !S.ruleNo3 && gLive().length > 0) : !S.ruleNo);
const ruleBar = () => ruleWant() ? '<button class="btn w" style="margin:0 0 12px" data-act="ruleOpen">' + (RL.ruleOf(S) ? RL.offOn(S) ? '그룹 휴강 규칙 확인하기' : '날씨·공휴일 휴강 규칙 확인하기' : '새 휴강 규칙 확인하기') + '</button>' : '';
async function rlCut(l) {
  if (!S.lessons.includes(l) || !L.needMk(S, l)) return; const m = mem(l.mid);
  if (await ask([`${labelOf(l)}님의 ${dayK(l.date)} 휴강을 1회 사용으로 처리해요.`, L.inCur(m, l) ? '남은 횟수에서 1회가 빠져요.' : '지난 회차의 휴강이라, 지금 회차의 남은 횟수에서 1회가 빠져요.'], { okLabel: '1회 차감', title: '횟수 차감' }) !== 'ok' || !S.lessons.includes(l) || !L.needMk(S, l)) return;
  const u = cutL(l); if (!u) return; unlockedId = null; save(); closeSheet(); render(); cutToast(l, u); if (rnAsk(m)) openRn([m.id]);
}
async function tmOk(id) {
  if (Date.now() - quickAt < 1000) return; const ls = tmPlan(id); if (!ls.length) return closeSheet();
  closeSheet(); await markMany(ls, 'ok', undefined, 'team'); if (!ls.every(l => l.status === 'ok')) return;
  quickAt = Date.now(); if (ls.length > 1) jrTm.add(ls[0].id); jrAsk(ls[0]);
}
function openTeamOff(id) {
  const ls = tmPlan(id), l = ls[0]; if (!l) return closeSheet();
  const bt = (st, r, x) => `<button class="mi" data-act="tmOffDo" data-id="${esc(id)}" data-st="${st}" data-why="${r}"><span>${r}${x ? `<small>${x}</small>` : ''}</span></button>`;
  openSheet('왜 쉬나요?', `<p data-sh="lite snug" class="meta hi" style="margin:0 0 10px">${esc(packName(ls))} · ${dayK(l.date)} (${DAYS[wdOf(l.date)]}) ${esc(l.time)}<br>${ls.length > 1 ? '모두 휴강해요. ' : ''}횟수는 줄지 않아요.</p><div class="list">${bt('miss', '회원', '모두 회원 사정' + rlSub(ls))}${REASONS_OFF.map(([r, x]) => bt('off', r, x)).join('')}</div>`, { act: 'tmOpen', id });
}
async function tmMove(id) {
  const ls = tmPlan(id), date = $('mvDate').value, time = $('mvTime').value, dur = +$('mvDur').value || 30; if (!ls.length || !date || !time) return;
  for (const l of ls) if (L.inCur(mem(l.mid), l) && !await preOk(mem(l.mid), date, '그래도 옮기기')) return;
  if (!await waitOk(date, time, dur, ls[0].mid, '그래도 바꾸기', ls[0].id) || !ls.every(l => S.lessons.includes(l) && l.status === 'plan')) return;
  const R = $('mvMk')?.checked ? new Map(ls.map(l => [l, rlOf(l)])) : new Map();
  for (const [l, q] of R) { const ov = q && (q.over || (q.by && date > q.by ? 'day' : '')); if (ov) { if (!await askOver(ov, labelOf(l), q.by, true) || !ls.every(l => S.lessons.includes(l) && l.status === 'plan')) return; q.x = 1; } }
  const rs = ls.map(l => { const r = L.moveLesson(S, l, date, time, { dur }), q = R.get(l); if (r.moved && q) RL.mark(l, q, { mv: 1, x: q.x }); return r; }); if (rs.every(r => r.err)) return toast(rs[0].err === 'same' ? '날짜, 시간, 길이가 그대로예요' : '옮기지 못했어요. 한 분씩 확인해 주세요');
  save(); closeSheet(); render(); toast(`${packName(ls)} · ${md(date)} ${time}(으)로 바꿨어요`);
}
// 그룹 보강: 온 사람을 확인하고 진행. 온 사람만 1회 차감
function openGm(l) {
  const g = grp(l.gid), id = esc(l.id), done = l.status === 'ok', came = L.gCame(l), ps = g.people.filter(p => l.who.includes(L.gPid(g, p)) && (!p.out || came.includes(L.gPid(g, p))));
  const on = p => done ? came.includes(L.gPid(g, p)) : L.gPend(S, g, p) > 0;
  openSheet(labelOf(l), `<div class="shh"><div class="hi"><div class="k">${dayK(l.date)} (${DAYS[wdOf(l.date)]}) ${esc(l.time)}–${endT(l.time, l.dur)}${l.status === 'plan' ? '' : `<br>지금 상태: <b>${esc((BADGE[l.status]?.[0] || '') + (whyT(l) ? ' · ' + whyT(l) : ''))}</b>`}</div><div class="lf"><b>${done ? came.length : ps.length}</b>명</div></div>
  <button class="go" data-act="gmGo" data-id="${id}">보강 진행</button><div class="nbs">${done ? '' : `<button class="nb" data-act="offL" data-id="${id}">휴강</button>`}<button class="nb" data-x="tog" data-v="mvBox">시간 변경</button></div>${l.status !== 'plan' ? '<button class="nb" data-ls="plan">예정으로 되돌리기</button>' : ''}</div>
  <div class="card" style="margin-top:16px"><h2>온 사람 <small>${ps.some(p => L.gfWait(S, g, p, l) > 0) ? '누르면 바뀌어요' : '온 사람만 1회 차감돼요'}</small></h2><div class="list">${ps.map(p => { const k = esc(L.gPid(g, p)), o = on(p); return `<button class="li m" data-gcame="${k}" aria-pressed="${o}"><span class="nm">${esc(p.name)}<small>${!done && !L.gPend(S, g, p) ? '이미 보강했어요 · ' : ''}${leftG(g, p)}</small></span><span class="r"><span class="b ${o ? 'ok' : 'plan'}">${o ? '왔어요' : '안 왔어요'}</span></span></button>`; }).join('') || '<div class="empty">반에 남은 사람이 없어요.</div>'}</div><p class="meta" style="margin-bottom:0">${ps.length && ps.every(p => L.gfWait(S, g, p, l) > 0) ? '' : '안 온 사람은 차감되지 않고 보강 대기에 남아요.'}${(x => x.length ? `<br><b>${esc(x.map(p => p.name).join(', '))}님은 휴강 보강이라, 안 오셔도 1회를 쓴 것으로 세고 추가 보강·할인은 없어요.</b>` : '')(ps.filter(p => L.gfWait(S, g, p, l) > 0))}</p></div>
  ${mvBox(l)}
  <div class="row" style="flex-wrap:nowrap"><button class="btn grow" data-group="${esc(g.id)}">반 관리</button><button class="btn line grow" data-act="delL" data-id="${id}">보강 지우기</button></div>
  ${histBlock(L.histOf(S, l.id).map(e => e.pid ? { ...e, nm: g.people.find(p => L.gPid(g, p) === e.pid)?.name } : e))}`);
  $('shBody').dataset.lesson = l.id; gmTxt(done);
}
const gmPick = () => [...document.querySelectorAll('#shBody [data-gcame][aria-pressed=true]')].map(b => b.dataset.gcame);
function gmTxt(done) { const b = document.querySelector('#shBody [data-act=gmGo]'), n = gmPick().length; b.textContent = done ? `온 사람 ${n}명으로 고치기` : `보강 진행 (${n}명 차감)`; }
async function gmGo(l) {
  const g = grp(l.gid), here = gmPick(), was = l.status;
  if (!here.length) return toast(was === 'ok' ? '아무도 안 왔으면 "예정으로 되돌리기"를 눌러 주세요' : '온 사람을 골라 주세요. 아무도 안 왔으면 휴강이나 지우기를 눌러 주세요');
  if (was !== 'ok' && l.date > todayNow() && (await ask([`${dayK(l.date)} 보강이에요. 아직 오지 않은 날이에요.`], { okLabel: '그래도 진행', title: '앞날의 보강이에요' }) !== 'ok' || !S.lessons.includes(l) || l.status !== was)) return;
  const prev = L.gmGo(S, l, here); if (!prev) return toast('온 사람이 그대로예요');
  const ps = g.people.filter(p => L.gCame(l).includes(L.gPid(g, p)));
  save(); closeSheet(); render();
  const v = was === 'ok' ? 0 : lessonShare(l);
  toast(`${labelOf(l)} ${was === 'ok' ? '고침' : '진행'} · ${ps.map(p => `${p.name} ${pLeft(g, p) < 0 ? `${-pLeft(g, p)}회 초과` : `남은 ${pLeft(g, p)}회`}`).join(', ')}${v ? ` · 💰 +${won(v)}` : ''}`, () => { if (!S.lessons.includes(l)) return false; L.restoreLesson(S, l, prev); save(); render(); }, null, `${labelOf(l)} ${md(l.date)} 되돌림`);
}
// 보강 잡기: 기다리는 반원 중에서 사람·날짜·시간을 고른다
function openGMk(g) {
  const P = gWaits(g), sl = gSlots(g)[0], n = P.length, m = gMin(g);
  openSheet('보강 잡기', `<p class="meta hi" style="margin-top:0">${esc(g.name)} · ${m}명부터 보강해요${n < m ? ` (지금 ${n}명)` : ''}</p>
  <label>보강할 사람</label><div class="chips">${P.map(p => `<button class="on" data-gwho="${esc(L.gPid(g, p))}" aria-pressed="true">${esc(p.name)}${gWait(g, p) > 1 ? ` · ${gWait(g, p)}번 남음` : ''}</button>`).join('')}</div>
  <div class="g2" style="margin-top:12px"><div><label for="gmD">날짜</label><input type="date" id="gmD" value="${addDays(TODAY, 1)}"></div><div><label for="gmTH">시간</label>${timeSel('id="gmT"', sl?.time || g.time || '20:00', 'gmTH')}</div></div>
  <label for="gmDur">길이</label><select id="gmDur">${minOpts(+sl?.dur || 50)}</select>
  <button class="btn pri w" style="margin-top:16px" data-act="gmSave" data-g="${esc(g.id)}">보강 잡기</button><p class="meta">횟수는 보강을 진행한 뒤에 온 사람만 차감돼요.</p>`, { act: 'gBack', id: g.id });
}
async function gmSave(g) {
  const who = [...document.querySelectorAll('#shBody [data-gwho][aria-pressed=true]')].map(b => b.dataset.gwho), date = $('gmD').value, time = $('gmT').value, dur = +$('gmDur').value || 50;
  if (!who.length) return toast('보강할 사람을 골라 주세요');
  if (!date || !time) return toast('날짜와 시간을 골라 주세요');
  const ok = () => S.groups.includes(g) && !g.end && who.every(k => gWaits(g).some(p => L.gPid(g, p) === k));
  if (who.length < gMin(g) && await ask([`${who.length}명뿐이에요. 이 반은 ${gMin(g)}명부터 보강하기로 했어요.`], { okLabel: '그래도 잡기', title: '최소 인원보다 적어요' }) !== 'ok') return;
  if (!await waitOk(date, time, dur, null, '그래도 잡기')) return;
  if (!ok()) return toast('그사이 바뀐 내용이 있어요. 다시 골라 주세요');
  const l = { id: uid('l'), gid: g.id, date, time, dur, status: 'plan', who }; S.lessons.push(l);
  save(); render(); openGroup(g.id); toast(`${labelOf(l)} ${md(date)} ${time} · ${who.length}명 잡았어요`);
}
const gAbT = (p, d) => esc(p.name) + ({ cut: ' · 1회 차감', mk: RL.ruleOf(S) ? ' · 보강 대기' : '' }[L.gAbs(p, d)] || '');
// ---------- 그룹 휴강: 희망자 보강 / 휴강 할인 (docs/spec/goff.md). 확정하기 전에는 횟수도 금액도 바뀌지 않는다 ----------
const GF_LOCK = { pay: '재등록 결제에서 이미 뺀 할인이 있어요. 그 결제를 먼저 지우거나 고쳐 주세요', z: '이미 돌려드린 할인이 있어요. 반원 화면에서 먼저 취소해 주세요', mk: '이미 보강을 한 분이 있어서 바꿀 수 없어요', book: '잡아 둔 보강이 있어요. 보강을 먼저 지워 주세요' };
const goffs = st => S.lessons.filter(l => l.gid && l.gf && RL.goffState(S, l, todayNow()) === st && grp(l.gid)).sort((a, b) => a.date + a.time < b.date + b.time ? -1 : 1);
let gfAmt = {}, gfPick = {};                                  // 정하기 창에서 코치님이 바꾼 것: pid → 'mk' | 'dc'
function openGoff(l, keep) {
  const g = grp(l.gid), t = todayNow(), st = RL.goffState(S, l, t), I = `data-id="${esc(l.id)}"`; if (!keep) gfPick = {}, gfAmt = {};
  const pl = RL.goffPlan(S, l, t), done = st === 'done', to = x => gfPick[x.k] || x.to, A = w => w === 'y' ? '보강 원해요' : w === 'n' ? '할인받을게요' : '답 없음';
  const res = x => { const r = l.gf.r[x.k], z = l.gf.z?.[x.k]; return r === 'mk' ? '보강하기로 함' : `휴강 할인 ${won(r)}${z ? ` · ${md(z)}에 돌려드림` : S.payments.some(p => p.gid === g.id && p.pid === x.k && p.gd?.some(y => y.lid === l.id)) ? ' · 결제에서 뺌' : x.p.out || g.end ? RL.gOwe(S, g, x.p).some(y => y.lid === l.id) ? ' · 정산 필요' : ' · 결제 전 회차라 돌려드릴 것 없음' : ' · 다음 결제에서 뺄 것'}`; };
  const B = (x, w, n) => { const o = x.w === w; return `<button class="btn ${o ? 'pri' : ''} grow" data-act="gfW" ${I} data-k="${esc(x.k)}" data-w="${w}" aria-pressed="${o}">${n}</button>`; };
  const nMk = pl.rows.filter(x => to(x) === 'mk').length;
  openSheet(`${g.name} 휴강`, `<div class="shh"><div class="hi"><div class="k">${dayK(l.date)} (${DAYS[wdOf(l.date)]}) ${esc(l.time)}<br>지금 상태: <b>휴강${l.why ? ' · ' + esc(l.why) : ''}</b></div><div class="lf">보강 희망 <b>${pl.yes}</b> / ${pl.rows.length}명</div></div><div class="nbs"><button class="nb" data-act="gfBack" ${I}>휴강 취소</button><button class="nb" data-act="gfMsg" ${I}>카톡 문구</button></div></div>
  <p class="meta hi">${done ? '정한 휴강이에요. 다음 결제일은 그대로예요.' : `${st === 'wait' ? `${dayK(l.gf.by)}까지 답을 기다려요.` : '답을 다 받았어요. 아래에서 정해 주세요.'} ${pl.min}명 이상 원하시면 원하신 분만 보강하고 나머지는 휴강 할인, ${pl.min}명보다 적으면 모두 휴강 할인이에요.`}</p>
  ${done ? `<div class="list">${pl.rows.map(x => `<div class="li m" style="cursor:default"><span class="nm">${esc(x.p.name)}<small>${esc(res(x))}</small></span></div>`).join('')}</div>${pl.rows.some(x => l.gf.r[x.k] === 'mk') ? `<button class="btn pri w" style="margin-top:12px" data-group="${esc(g.id)}">보강 잡으러 가기</button>` : ''}<button class="btn w" style="margin-top:8px" data-act="gfUndo" ${I}>정한 것 취소</button>`
    : `<div class="card"><h2>반원 답</h2>${pl.rows.map(x => `<div style="padding:10px 0"><b>${esc(x.p.name)}</b> <small class="meta">${A(x.w)}${x.w ? l.gf.a[x.k].s === 'm' ? ' · 회원 화면' : ' · 코치님이 적음' : ''}${x.p.out ? ' · 반에서 뺀 분' : ''}</small>${x.p.out ? '' : `<div class="row" style="margin-top:6px">${B(x, 'y', '보강 원해요')}${B(x, 'n', '할인받을게요')}</div>`}</div>`).join('')}</div>
  <div class="card"><h2>이렇게 정해요 <small>보강 ${nMk}명 · 할인 ${pl.rows.length - nMk}명</small></h2>${nMk && nMk < pl.min ? `<p class="over" style="margin:0 0 6px">${pl.min}명보다 적지만 예외로 보강해요.</p>` : ''}${pl.rows.map(x => { const mk = to(x) === 'mk', k = esc(x.k); return `<div class="row" style="flex-wrap:nowrap;margin-top:8px"><b class="grow">${esc(x.p.name)}</b><select data-gfto="${k}" aria-label="${esc(x.p.name)} 정하기" style="width:104px" ${x.p.out ? 'disabled' : ''}><option value="mk" ${mk ? 'selected' : ''}>보강</option><option value="dc" ${mk ? '' : 'selected'}>할인</option></select><input data-gfamt="${k}" inputmode="numeric" style="width:112px" aria-label="${esc(x.p.name)} 할인 금액 (원)" placeholder="${mk ? '' : x.hint ? `예: ${x.hint}` : '금액'}" value="${mk ? '' : esc(gfAmt[x.k] ?? x.amt ?? '')}" ${mk ? 'disabled' : ''}></div>${!mk && x.amt == null ? '<p class="over" style="margin:4px 0 0">결제 기록이 없어 금액을 몰라요. 적어 주세요.</p>' : ''}`; }).join('')}
  <p class="meta">할인 금액은 그 회차 결제금액 ÷ 횟수예요(앞서 뺀 휴강 할인은 다시 더해서 계산). 할인을 받으면 이번 회차 1회를 마감하고, 다음 결제일은 그대로예요.</p><button class="btn pri w" data-act="gfGo" ${I}>${st === 'wait' ? '기다리지 않고 지금 정하기' : '이대로 정하기'}</button></div>`}`);
  $('shBody').dataset.lesson = l.id;
}
const goffFill = () => { const l = $('sheet').classList.contains('open') && S.lessons.find(x => x.id === $('shBody').dataset.lesson); if (l?.gf && document.querySelector('#shBody [data-act=gfGo]') && !document.activeElement?.dataset?.gfamt) openGoff(l, true); };
async function gfGo(l) {
  if (!l?.gf || l.gf.done) return; const t = todayNow(), pl = RL.goffPlan(S, l, t), r = {}, q = s => document.querySelector(`#shBody ${s}`);
  for (const x of pl.rows) {
    const k = CSS.escape(x.k), el = q(`[data-gfamt="${k}"]`); if (q(`[data-gfto="${k}"]`).value === 'mk') { r[x.k] = 'mk'; continue; }
    const v = el.value.replace(/[,\s원]/g, ''); if (!/^\d{1,8}$/.test(v)) { toast(`${x.p.name}님의 할인 금액을 숫자로 적어 주세요`); return el.focus(); } r[x.k] = +v;
  }
  const mk = pl.rows.filter(x => r[x.k] === 'mk').map(x => x.p.name), dc = pl.rows.filter(x => r[x.k] !== 'mk'), was = JSON.stringify(l.gf);
  const lines = [mk.length ? `보강 ${mk.length}명: ${mk.join(', ')}` : '보강은 하지 않아요.', dc.length ? `휴강 할인 ${dc.length}명: ${dc.map(x => `${x.p.name} ${won(r[x.k])}`).join(', ')}` : '', dc.length ? '할인받는 분은 이번 회차 1회가 마감돼요.' : '', dc.some(x => !r[x.k]) ? '할인 금액이 0원인 분이 있어요.' : '', RL.goffState(S, l, t) === 'wait' ? '아직 답을 기다리는 중이에요. 정하면 답을 더 받지 않아요.' : ''].filter(Boolean);
  if (await ask(lines, { okLabel: '이대로 정하기', title: '휴강을 정할까요?' }) !== 'ok') return;
  if (!S.lessons.includes(l) || JSON.stringify(l.gf) !== was) { if (S.lessons.includes(l)) openGoff(l, true); return toast('그사이 바뀐 답이 있어요. 다시 확인해 주세요'); }
  if (!RL.goffDo(S, l, r)) return toast('정하지 못했어요. 다시 열어 주세요');
  save(); render(); openGoff(l); toast(`${labelOf(l)} ${md(l.date)} 휴강 · 보강 ${mk.length}명 · 할인 ${dc.length}명`, () => { if (!S.lessons.includes(l) || !RL.goffUndo(S, l, { via: 'undo' })) return false; save(); render(); goffFill(); if ($('sheet').classList.contains('open') && $('shBody').dataset.lesson === l.id) openGoff(l); }, null, '정한 것을 취소했어요');
}
const goffMsg = l => { const g = grp(l.gid), when = `${md(l.date)}(${DAYS[wdOf(l.date)]}) ${l.time}`, st = RL.goffState(S, l, todayNow()), pl = RL.goffPlan(S, l, todayNow()), w = { 날씨: '날씨 때문에', 공휴일: '공휴일이라' }[l.why] || '코치 사정으로'; const un = pl.rows.some(x => L.gPays(S, g, x.p).some(y => y.un)) ? '(이미 결제를 잡아 두신 분은 그다음 결제에서)' : ''; const mk = st === 'done' && pl.rows.some(x => l.gf.r[x.k] === 'mk');
  return st === 'done' ? `안녕하세요, ${g.name} ${when} 휴강 안내예요. ${mk ? `보강을 원하신 분은 보강 날짜를 정해서 알려 드리고, 나머지 분은 이 수업을 1회로 세고 다음 결제에서${un} 휴강 할인을 빼 드려요.` : `${pl.yes < pl.min ? `보강을 원하신 분이 ${pl.min}명보다 적어, ` : ''}이 수업을 1회로 세고 다음 결제에서${un} 휴강 할인을 빼 드려요.`} 다음 결제일은 그대로예요.` : `안녕하세요, ${g.name} ${when} 수업은 ${w} 쉬어요. 보강을 원하시면 ${dayK(l.gf.by)}까지 알려 주세요. ${pl.min}명 이상 원하시면 원하신 분만 보강하고, 나머지 분은 이 수업을 1회로 세고 다음 결제에서${un} 휴강 할인을 빼 드려요. 다음 결제일은 그대로예요.`; };
function openGroupLesson(l) {
  if (L.isGm(l) && grp(l.gid)) return openGm(l);
  const g = grp(l.gid);
  if (l.status === 'off' && l.gf) return openGoff(l);
  const h = `<div class="shh"><div class="hi"><div class="k">${dayK(l.date)} ${esc(l.time)}–${endT(l.time, l.dur)} · 상태: ${BADGE[l.status]?.[0] || ''}</div><div class="lf"><b>${gPeople(g).length}</b> / ${g.cap || 8}명</div></div>
  <button class="go" data-ls="ok">수업 진행</button><button class="nb" data-ls="plan">예정으로 두기</button></div>
  <label style="margin-top:0">결석한 사람을 눌러주세요</label><div class="chips">${gPeople(g).map((p, i) => `<button data-gabs="${i}" class="${(p.abs || []).includes(l.date) ? 'on' : ''}">${gAbT(p, l.date)}</button>`).join('')}</div>${gPeople(g).some(p => RL.gHow(S, g, p, l.date) === 'cut') ? '<p class="meta">한 번 누르면 불참(1회 차감), 한 번 더 누르면 예외로 보강, 다시 누르면 참석이에요.</p>' : ''}
  <div class="g2" style="margin-top:18px"><button class="btn" data-act="offL" data-id="${esc(l.id)}">반 전체 휴강</button><button class="btn" data-group="${esc(g.id)}">반 관리</button></div>`;
  openSheet(`${g.name} ${esc(l.time)}`, h); $('shBody').dataset.lesson = l.id;
}
let memTab = 'sum', memId = null;
const MEM_SUB = [['more', '더 보기'], ['slot', '고정 시간', '매달 레슨이 자동으로 생겨요'], ['att', '출석 그래프', '최근 8주 · 누적 시간'], ['mv', '회원 화면', '미리보기 · 초대 링크'], ['info', '회원 정보 수정', '연락처 · 상태 · 횟수 조정 · 삭제']];   // 회원 창 ⋯ 안
const dotsHtml = m => { const t = +m.total || 0, a = Math.max(0, leftRaw(m)); return t && t <= 16 ? `<div class="dots" role="img" aria-label="${t}회 중 ${a}회 남음">${[...Array(t)].map((_, i) => `<i class="${i < a ? 'f' : ''}"></i>`).join('')}</div>` : ''; };
// ---------- 결제 고치기 (docs/spec/update1.md) ----------
const payRow = p => `<button class="li" data-act="pyOpen" data-id="${esc(p.id)}"><span class="t">${p.un ? p.dueOn ? md(p.dueOn) : '-' : md(p.date)}</span><span class="nm">${won(p.amt)}<small>${esc([planOf(p.plan)?.n, p.un ? '' : p.how, p.next ? '선결제' : '', p.next && p.start && !p.old ? md(p.start) + ' 시작' : '', !p.un && p.dueOn ? md(p.dueOn) + ' 예정이었음' : ''].filter(Boolean).join(' · '))}</small></span><span class="r"><span class="b ${p.un ? 'due' : 'ok'}">${p.un ? '결제 예정' : '받음'}</span></span></button>`;
let pyMid = '', pyFrom = '';                       // pyFrom: 'mem' 회원 화면에서 열었으면 끝난 뒤 그리로 돌아간다
const pyGp = p => { const g = p.gid && grp(p.gid), i = g ? g.people.findIndex(x => L.gPid(g, x) === p.pid) : -1; return i < 0 ? null : [g, i]; };
const pyName = p => mem(p.mid)?.name || p.name || '';
// got: "받았어요"로 엶 (받은 날을 오늘로), p가 없으면 빠진 결제 추가(mid)
function openPay(p, { got, mid } = {}) {
  pyFrom = $('sheet').classList.contains('open') && !$('todoList') ? 'mem' : ''; pyMid = p ? p.mid || '' : mid;
  const m = mem(pyMid), un = p?.un && !got, how = got || !p ? '카드' : p.how || '미지정', hs = ['카드', '입금', '미지정']; if (!hs.includes(how)) hs.push(how);
  const P = !p && S.products.filter(x => x.type !== 'group'), pre = p?.next && !p.start, back = pyFrom && (m ? { act: 'pyBack', id: m.id } : pyGp(p) ? { act: 'pyBack', id: p.id } : null);
  openSheet(p ? got ? '받은 결제 적기' : '결제 고치기' : '빠진 결제 추가', `<p data-sh="lite" class="meta hi" style="margin:0"><b>${esc(p ? pyName(p) : m.name)}</b>${p ? ' · ' + esc([p.gid ? grp(p.gid)?.name : '', planOf(p.plan)?.n, p.gid ? p.c + '회' : '', p.next ? '선결제' : ''].filter(Boolean).join(' · ')) : '<br>받은 돈만 적어요. 남은 횟수는 그대로이고 새 등록분도 시작하지 않아요.'}</p>
  ${P ? `<label for="pyK">상품</label><select id="pyK">${P.map(x => `<option value="${esc(x.k)}" ${x.k === m.plan ? 'selected' : ''}>${prodN(x)} ${won(x.f)}</option>`).join('')}</select>` : ''}
  ${pre ? '' : `<label for="pyU">받으셨나요?</label><select id="pyU"><option value="">받았어요</option><option value="1" ${un ? 'selected' : ''}>아직 안 받았어요 (결제 예정)</option></select>`}
  <div class="g2"><div id="pyDb" ${un ? 'hidden' : ''}><label for="pyD">실제 결제일</label><input type="date" id="pyD" max="${TODAY}" value="${esc(p && !p.un ? p.date : TODAY)}"></div><div><label for="pyO">결제 예정일 <small>선택</small></label><input type="date" id="pyO" value="${esc(p?.dueOn || '')}"></div></div>${!p && m.due ? `<label class="ck"><input type="checkbox" id="pyW"> ${m.dueOn ? dayK(m.dueOn) + '에 ' : ''}받기로 한 결제예요</label>` : ''}
  <div class="g2"><div id="pyHb" ${un ? 'hidden' : ''}><label for="pyH">결제 방법</label><select id="pyH">${hs.map(x => `<option ${x === how ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div><div><label for="pyA">금액 (원)${p?.gd?.length ? ` <small>휴강 할인 ${won(RL.gSum(p.gd))} 뺀 금액</small>` : ''}</label><input id="pyA" inputmode="numeric" value="${esc(p ? p.amt ?? '' : priceOf(planOf(m.plan), m) || '')}"></div></div>
  ${p && RL.gUnOut(S).some(y => y.x === p) ? `<p class="over" style="margin:12px 0 0">반에서 빠진 분의 받지 않은 결제예요. 지우면 뺐던 휴강 할인 ${won(RL.gSum(p.gd))}이 "정산 필요"에 다시 떠요.</p>` : ''}
  <button class="btn pri w" style="margin-top:16px" data-act="pySave" data-id="${esc(p?.id || '')}">저장</button>${p ? `<button class="btn dan w" style="margin-top:8px" data-act="pyDel" data-id="${esc(p.id)}">결제 지우기</button>` : ''}`, back);
}
const pyEnd = p => { save(); render(); const m = mem(pyMid), g = !m && p && pyGp(p); if (!pyFrom) return closeSheet(); if (m) { memTab = 'pay'; openMember(m.id); } else if (g) openGP(...g); else closeSheet(); };
const pyAgain = p => { if (!$('sheet').classList.contains('open')) return; const m = mem(p.mid), g = !m && pyGp(p); if (m && memId === m.id && document.querySelector('#shBody .seg')) openMember(m.id); else if (g && $('gLeftV')) openGP(...g); };
// 지난달·다음 달 정산이 달라지면 저장 전에 알린다. a: 전, z: 뒤 (없으면 null)
function pyMonths(a, z) {
  const M = {}, put = (p, k) => { if (!p || p.un) return; const x = M[p.date.slice(0, 7)] ||= { t: 0, s: 0 }; x.t += k * (+p.amt || 0); x.s += k * payShare(p); }; put(a, -1); put(z, 1);
  return Object.entries(M).filter(([, x]) => x.t).sort().map(([ym, x]) => ({ ym, s: `${+ym.slice(5)}월 결제 합계가 ${won(Math.abs(x.t))} ${x.t > 0 ? '늘어요' : '줄어요'}.${x.s ? ` 예상 내 수입은 ${won(Math.abs(x.s))} ${x.s > 0 ? '늘어요' : '줄어요'}.` : ''}` }));
}
async function pySave(id) {
  const p = id && S.payments.find(x => x.id === id); if (id && !p) { closeSheet(); return toast('그사이 지워진 결제예요'); }
  const m = !p && mem(pyMid); if (!p && !m) return closeSheet();
  const un = $('pyU')?.value === '1', date = $('pyD').value, on = $('pyO').value, amt = gpNum('pyA'), how = $('pyH').value;
  if (!un && !date) { toast('실제 결제일을 골라 주세요'); return $('pyD').focus(); }
  if (!un && date > todayNow()) { toast('실제 결제일은 오늘까지만 고를 수 있어요. 아직이면 "아직 안 받았어요"를 골라 주세요'); return $('pyD').focus(); }
  if (amt == null) { toast('금액을 숫자로 적어 주세요'); return $('pyA').focus(); }
  const v = { un: un || undefined, date: un ? on || (p?.un ? p.date : todayNow()) : date, dueOn: on || undefined, amt, how: un ? p?.how === 'later' ? '미지정' : p?.how || '미지정' : how };
  const was0 = !p && !un && !!$('pyW')?.checked && m.due;   // 예정했던 결제를 적는 것인지는 코치님이 고른다. 옛 결제를 적을 때 예정 표시가 사라지지 않게
  const why = [], mo = pyMonths(p, { ...(p || {}), ...v }); if (mo.some(x => x.ym !== TODAY.slice(0, 7))) why.push(...mo.map(x => x.s));   // 이번 달 안에서만 바뀌면 묻지 않는다
  if (!p && !un && S.payments.some(x => x.mid === m.id && !x.un && x.date === date && +x.amt === amt)) why.unshift(`${dayK(date)}에 같은 금액의 결제가 이미 있어요.`);
  if (!amt && (!p || +p.amt)) why.unshift('금액이 0원이에요.');
  if (why.length && await ask(why, { okLabel: '저장', title: '이렇게 저장할까요?' }) !== 'ok') return;
  if (p ? !S.payments.includes(p) : !S.members.includes(m)) return toast('그사이 내용이 바뀌었어요. 다시 열어 주세요');
  if (!p) {
    const due = was0, dueOn = m.dueOn, n = L.payAdd(S, m, { ...v, plan: $('pyK').value }); if (!n) return;
    if (due) L.setDue(S, m, false); pyEnd(n);
    return toast(`${m.name} ${un ? '결제 예정' : '결제'} ${won(amt)}을 적었어요${due ? ' · 결제 예정 표시를 지웠어요' : ''}`, () => { if (!L.payDel(S, n, { via: 'undo' })) return false; if (due) L.setDue(S, m, true, dueOn, { via: 'undo' }); save(); render(); pyAgain(n); }, null, `${m.name} 결제 추가 취소`);
  }
  const was = L.payEdit(S, p, v); if (!was) { pyEnd(p); return toast('바뀐 것이 없어요'); }
  pyEnd(p); return toast(`${pyName(p)} 결제를 ${was.un && !un ? '받은 것으로 적었어요' : '고쳤어요'}`, () => { if (!L.payEdit(S, p, was, { via: 'undo' })) return false; save(); render(); pyAgain(p); }, null, `${pyName(p)} 결제 고치기 취소`);
}
async function pyDel(id) {
  const p = S.payments.find(x => x.id === id); if (!p) return closeSheet(); const m = mem(p.mid), g = pyGp(p), pp = g && g[0].people[g[1]];
  const ls = [`${pyName(p)} · ${p.un ? '결제 예정' : dayK(p.date)} · ${won(p.amt)}`, p.gid ? `산 횟수 ${p.c}회도 함께 빠져요.${pp ? ` 남은 횟수가 ${pLeft(g[0], pp)}회에서 ${pLeft(g[0], pp) - p.c}회가 돼요.` : ''}` : `남은 횟수는 그대로예요.${p.next && !p.start ? ' 미리 받은 결제라, 지우면 다 쓴 뒤 새 등록분이 저절로 시작되지 않아요.' : ''}`, ...pyMonths(p, null).map(x => x.s)];
  if (await ask(ls, { okLabel: '지우기', title: '이 결제를 지울까요?' }) !== 'ok') return;
  if (p.gid ? !g || !L.gPayDel(S, g[0], pp, p) : !L.payDel(S, p)) return toast('그사이 내용이 바뀌었어요. 다시 열어 주세요');
  const wi = p.gid ? [] : T.dropWith(S, p);   // 나눌 때 함께 넣은 다른 분의 0원 선결제 표시
  pyEnd(p); toast(`${pyName(p)} 결제 ${won(p.amt)} 기록을 지웠어요`, () => { if (p.gid ? !S.groups.includes(g[0]) : !S.members.includes(m)) return false; if (p.gid) L.gPay(S, g[0], pp, { ...p, today: p.date, back: true }); else { L.payBack(S, p); for (const x of wi) if (mem(x.mid)) L.payBack(S, x); } save(); render(); pyAgain(p); }, null, `${pyName(p)} 결제를 다시 넣었어요`);
}
document.addEventListener('change', e => {
  const t = e.target, later = t.value === 'later';
  if (t.id === 'pyW' && t.checked && !$('pyO').value) $('pyO').value = mem(pyMid)?.dueOn || '';
  if (t.id === 'pyU') { const un = t.value === '1'; $('pyDb').hidden = un; $('pyHb').hidden = un; }
  if (t.id === 'pyK') $('pyA').value = priceOf(planOf(t.value), mem(pyMid)) || '';
  if (t.id === 'rHow') { const x = $('rDate'); $('rDay').querySelector('label').innerHTML = later ? '결제 예정일 <small>선택</small>' : '실제 결제일'; x.max = later ? '' : TODAY; x.value = later ? mem(memId)?.dueOn || '' : TODAY; }
  if (t.id === 'rSrc') { $('rDay').hidden = t.value === 'pre'; $('rHow').hidden = t.value === 'pre'; }
  if (t.id === 'gpH' && $('gpW')) { $('gpWb').hidden = t.value === 'none'; $('gpWb').querySelector('label').innerHTML = later ? '결제 예정일 <small>선택</small>' : '실제 결제일'; $('gpW').max = later ? '' : TODAY; $('gpW').value = later ? '' : TODAY; }
});
const rDisc = () => [...document.querySelectorAll('[data-rdisc].on')].map(x => S.discounts[+x.dataset.rdisc]);
const rCalc = (m, k, ds = []) => { const p = planOf(k) || S.products.find(x => x.type !== 'group'), f = priceOf(p, m); return Math.round(ds.reduce((v, x) => v - f * (+x.v || 0) / 100, f)); };
const rSay = (m, k) => { const p = planOf(k) || S.products.find(x => x.type !== 'group'), n = T.priceN(S, p, m); return p && n > 1 ? `팀 전체 ${won(p.f)}을 ${n}명으로 나눴어요. 고칠 수 있어요.` : '한 분 금액으로 봤어요. 고칠 수 있어요.'; };
const rFill = () => { const m = mem(memId); if ($('rAmt') && m) { $('rAmt').value = rCalc(m, $('rPlan').value, rDisc()); $('rAmtT').textContent = rSay(m, $('rPlan').value); } };
document.addEventListener('change', e => { if (e.target.id === 'rPlan') rFill(); });
function openMember(id, to) {
  const m = id ? mem(id) : null;
  if (id !== memId) { memTab = 'sum'; cmtNew.clear(); } memId = id; if (to) memTab = to;
  if (!m) return openSheet('회원 추가', memberForm(null));
  const sl = S.slots.filter(s => s.mid === m.id);
  const pays = S.payments.filter(p => p.mid === m.id).sort((a, b) => b.date.localeCompare(a.date));
  const lr = leftRaw(m), pre = L.openPrepays(S, m)[0], stale = L.staleOf(S, m.id), nx = nextOf(m), ln = (m.notes || []).at(-1);
  const TB = [['sum', '요약'], ['note', '노트'], ['pay', '결제·기록']], sub = MEM_SUB.some(x => x[0] === memTab);
  const pan = (k, x) => `<div data-mp="${k}" ${memTab === k ? '' : 'hidden'}>${x}</div>`;
  const kv = (k, v) => v ? `<div class="kv"><span>${k}</span><b>${v}</b></div>` : '';
  const h = `<div class="shh"><div class="hi"><div>${stBadges(m)}</div><div class="lf">남은 <b class="${lr < 0 ? 'over' : ''}">${lr}</b> / ${esc(m.total)}회</div></div>
  ${lr < 0 ? `<div class="k over">${-lr}회 초과 진행</div>` : dotsHtml(m)}${isEnd(m) ? `<button class="go" data-act="backOpen" data-id="${esc(m.id)}">다시 이어가기</button>` : `<button class="go" data-x="mt" data-v="pay" id="goPay" ${memTab === 'pay' ? 'hidden' : ''}>재등록 · 결제 기록</button>`}</div>
  <div class="seg">${TB.map(([k, n]) => `<button data-x="mt" data-v="${k}" class="${memTab === k ? 'on' : ''}" aria-pressed="${memTab === k}">${n}</button>`).join('')}<button data-x="mt" data-v="more" class="dt ${sub ? 'on' : ''}" aria-pressed="${sub}" aria-label="더 보기: 고정 시간, 출석 그래프, 회원 화면, 정보 수정">${IC.dots}</button></div>
  ${pan('sum', `${rnCard(m)}${stale.length ? `<div class="card"><h2>처리 안 한 레슨 <small>${stale.length}건</small></h2><p class="meta">종료한 회원이라 오늘·주간 화면에는 안 보여요. 실제로 한 레슨이면 눌러서 처리하고, 아니면 그대로 두거나 지우세요.</p><div class="chips">${stale.map(l => `<button data-lesson="${esc(l.id)}">${md(l.date)} (${DAYS[wdOf(l.date)]}) ${esc(l.time)}</button>`).join('')}</div></div>` : ''}
  <div class="card">${m.team ? `<h2>함께 하는 분 <small>${esc(m.type)}</small></h2>${mateChips(m)}<div style="height:10px"></div>` : ''}${kv('다음 레슨', esc(nextTxt(nx)) || '없음')}${kv('고정 시간', esc(slotTxt(m)) || (active(m) ? '없음' : ''))}${kv('등록 상품', esc(planOf(m.plan)?.n || '상품 미지정'))}${RL.ruleOf(S) && active(m) ? (d => kv('다음 결제일', d ? dayK(d) + (L.paidNext(S, m) ? ' · 결제 완료' : d < TODAY ? ' · 지남' : '') : ''))(RL.payDay(S, m, TODAY)) + (r => kv('개인 사정 보강', r ? rlTxt(r).slice(3) : '다음 결제 회차부터 적용'))(RL.round(S, m, TODAY)) : ''}${kv('시작일', m.since ? dayK(m.since) + (m.since > TODAY ? ' 시작 예정' : '부터 집계') : '')}${kv('초과 정산', m.carry ? `${+m.carry}회 포함` : '')}${kv('메모', esc(m.memo || ''))}</div>
  ${splitCard(m)}<div class="card"><h2>레슨 노트 ${ln ? `<small>${md(ln.d)}</small>` : ''}</h2>${ln ? `<p style="margin:0 0 10px;overflow-wrap:anywhere">${esc(ln.t || (ln.v ? '영상 링크' : '레슨 영상'))}</p>` : '<p class="meta">오늘 배운 것·숙제를 남겨두세요.</p>'}<button class="btn w" data-x="mt" data-v="note">노트 쓰기</button></div>
  <div class="g2"><button class="btn" data-act="memberCard" data-id="${esc(m.id)}">메시지 보내기</button>${active(m) ? `<button class="btn" data-act="addLesson" data-id="${esc(m.id)}">레슨 추가</button>` : ''}</div>
  ${active(m) && !sl.length ? '<button class="btn w" style="margin-top:8px" data-x="mt" data-v="slot">고정 시간 넣기</button>' : ''}`)}
  ${pan('more', `<div class="list">${MEM_SUB.slice(1).map(([k, n, x]) => `<button class="mi" data-x="mt" data-v="${k}"><span>${n}<small>${x}</small></span>${IC.r}</button>`).join('')}</div>`)}
  ${pan('slot', `<div class="card"><h2>고정 시간</h2>${sl.length ? `<div class="chips">${sl.map(s => `<button data-act="delSlot" data-id="${esc(s.id)}" aria-label="${DAYS[s.day]} ${s.time} 삭제">${DAYS[s.day]} ${esc(s.time)}${(+s.dur || 30) === 30 ? '' : ` · ${+s.dur}분`} ✕</button>`).join('')}</div>` : '<p class="meta">고정 시간이 없어요.</p>'}
  <div class="fsl" style="margin:10px 0 0"><select id="slDay" aria-label="요일">${[1, 2, 3, 4, 5, 6, 0].map(d => `<option value="${d}">${DAYS[d]}</option>`).join('')}</select>${timeSel('id="slTime"', '19:00')}<select id="slDur" aria-label="길이">${minOpts(minOf(m.plan))}</select></div><button class="btn w" style="margin-top:8px" data-act="addSlot" data-id="${esc(m.id)}">고정 시간 추가</button>
  <p class="meta" style="margin-bottom:0">고정 시간을 넣으면 매달 레슨이 자동으로 생겨요. 지우면 오늘 이후 예정 레슨이 빠져요.</p></div>`)}
  ${pan('mv', `<div class="card" id="mbView" data-mid="${esc(m.id)}">${mvCard(m)}</div>`)}
  ${pan('att', attHtml(m))}
  ${pan('pay', `${L.unpaid(S, m).length ? `<div class="card"><h2>아직 안 받은 결제</h2>${L.unpaid(S, m).map(p => `<div class="hl"><div>${won(p.amt)}<small>${p.dueOn ? dayK(p.dueOn) + ' 예정' : '날짜 미정'} · 아직 안 받음</small></div><button class="btn pri" data-act="pyGot" data-id="${esc(p.id)}">받았어요</button></div>`).join('')}</div>` : ''}<div class="card"><h2>${lr >= 1 ? '다음 등록분 결제' : '재등록 · 결제'}</h2><select id="rPlan" aria-label="상품">${S.products.filter(p => p.type !== 'group').map(p => `<option value="${esc(p.k)}" ${m.plan === p.k ? 'selected' : ''}>${prodN(p)} ${won(p.f)}${T.priceN(S, p, m) > 1 ? ` ÷ ${T.priceN(S, p, m)}명` : ''}</option>`).join('')}</select>
  ${(S.discounts || []).length ? `<div class="chips" style="margin-top:8px">${S.discounts.map((x, i) => `<button data-rdisc="${i}">${esc(x.n)} ${x.v}%</button>`).join('')}</div>` : ''}
  ${m.team ? `<label for="rAmt">${esc(m.name)}님이 낼 금액 (원)</label><input id="rAmt" inputmode="numeric" value="${rCalc(m, m.plan)}"><p class="meta" id="rAmtT" style="margin:6px 2px 0">${rSay(m, m.plan)}</p>` : ''}
  ${pre && lr <= 0 ? `<label for="rSrc">결제</label><select id="rSrc"><option value="pre">${md(pre.date)} 선결제로 시작 (새 결제 없음)</option><option value="new">새로 결제 받기</option></select>` : ''}
  <div id="rDay"><label for="rDate">실제 결제일</label><input type="date" id="rDate" max="${TODAY}" value="${TODAY}"></div>
  <div class="row" style="margin-top:8px;flex-wrap:nowrap"><select id="rHow" style="width:${lr >= 1 ? 92 : 118}px" aria-label="결제 방법"><option>카드</option><option>입금</option>${lr >= 1 ? '' : '<option value="later">나중에 받기</option>'}</select><button class="btn ball grow" style="padding:0 6px" data-act="renew" data-id="${esc(m.id)}">${lr >= 1 ? '결제 기록 (다음 등록분)' : pre ? '새 등록분 시작' : '결제 · 새 등록분 시작'}</button></div>
  ${lr >= 1 && !pre ? `<p class="meta hi">남은 ${lr}회가 있어요. 결제하면 지금 등록분은 원래대로 끝까지 차감하고, 다 쓴 다음 레슨부터 새 등록분(1회차)이 시작돼요.</p>` : ''}
  ${pre && lr >= 0 ? `<p class="meta hi">${md(pre.date)} 다음 등록분 결제가 있어요. ${lr ? `남은 ${lr}회를 다 쓰면 ` : ''}다음 레슨을 진행·노쇼 처리할 때 새 등록분(1회차)이 자동으로 시작되고 그 레슨에 결제 표시가 붙어요.</p>` : ''}
  <div class="row" style="margin-top:8px">${lr >= 1 ? '' /* 남은 1회 이상: 위 "결제 기록 (다음 등록분)" 하나로 (상품·할인·수단을 고름) */ : `<select id="pHow" style="width:104px" aria-label="선결제 결제 방법"><option value="미지정">미지정</option><option>카드</option><option>입금</option></select><button class="btn grow" data-act="payNext" data-id="${esc(m.id)}">다음 등록분 미리 결제</button>`}</div></div>
  <div class="card"><h2>결제 예정일</h2>
  <label for="dDate" style="margin-top:0">다음 결제 <small>${m.due ? m.dueOn ? '' : '날짜 미정으로 표시 중' : '선택'}</small></label><div class="row" style="flex-wrap:nowrap"><input type="date" id="dDate" class="grow" style="width:0" value="${esc(m.dueOn || '')}"><button class="btn" data-act="dueSet" data-id="${esc(m.id)}">${m.due ? '고치기' : '표시하기'}</button>${m.due ? `<button class="btn" data-act="dueOff" data-id="${esc(m.id)}">지우기</button>` : ''}</div><p class="meta" style="margin-bottom:0">결제를 기록하면 저절로 지워져요.</p></div>
  <div class="card"><h2>결제 내역 ${pays.length ? `<small>${pays.length}건 · 누르면 고칠 수 있어요</small>` : ''}</h2>${pays.length ? `<div class="pyl">${pays.slice(0, 5).map(payRow).join('')}</div>${pays.length > 5 ? `<details class="fold"><summary>지난 결제 ${pays.length - 5}건 더 보기</summary><div class="pyl">${pays.slice(5).map(payRow).join('')}</div></details>` : ''}` : '<p class="meta">아직 결제 기록이 없어요.</p>'}${m.pair ? `<p class="meta" style="margin:8px 0 0">${m.pair.n ? `${dayK(m.pair.d)}에 나누기 전 결제는 ${esc(m.pair.n)}님이 함께 내신 금액이에요.` : `${dayK(m.pair.d)}에 나누기 전 결제는 ${esc(mem(m.pair.of)?.name || '첫 번째 분')}님 기록에 있어요.`}</p>` : ''}<button class="btn w" style="margin-top:10px" data-act="pyAdd" data-id="${esc(m.id)}">빠진 결제 추가</button></div>
  ${histBlock(L.memberHist(S, m.id).slice(0, 30), '횟수 기록 <small>재등록·정산·조정·삭제·옮기기</small>') || '<p class="meta">아직 횟수 기록이 없어요.</p>'}`)}
  ${pan('note', `<div class="card"><label for="nTxt" style="margin-top:0">오늘 노트</label><input id="nTxt" placeholder="배운 것, 숙제"><div id="clipBox" data-mid="${esc(m.id)}">${clipBox(m)}</div><details class="fold" style="margin-top:12px"><summary>유튜브 등 영상 링크로 넣기</summary><label for="nVid">영상 링크</label><input id="nVid" placeholder="https://" inputmode="url"></details><button class="btn pri w" style="margin-top:12px" id="nSave" data-act="addNote" data-id="${esc(m.id)}">노트 저장</button><p class="meta" id="mbNote" style="margin-bottom:0">${mvNote(m)}</p></div>
  <div class="card"><h2>지난 노트</h2><div id="noteList" data-mid="${esc(m.id)}">${noteList(m)}</div></div>`)}
  ${pan('info', memberForm(m))}`;
  openSheet(m.name, h); cmtWatch(); mvLoad();
}
// 회원 추가의 요일·시간·길이 한 줄. 요일을 안 고르면 고정 시간 없이 저장한다
const fSlotRow = (day, dur, time = '19:00') => `<div class="fsl"><select data-fs="day" aria-label="요일"><option value="">요일</option>${dayOpts(day)}</select>${timeSel('data-fs="time"', time)}<select data-fs="dur" aria-label="길이">${minOpts(dur)}</select></div>`;
const fSlots = () => [...document.querySelectorAll('#fSlots .fsl')].map(r => { const v = k => r.querySelector(`[data-fs=${k}]`).value; return { day: v('day') === '' ? null : +v('day'), time: v('time'), dur: +v('dur') || 30 }; }).filter(r => r.day !== null);
function startTxt(rows, start) {
  if (!rows.length) return '요일을 고르면 시작일부터 레슨이 자동으로 생겨요. 나중에 정해도 돼요.';
  if (!start || rows.some(r => !r.time)) return '시작일과 시간을 적어 주세요.';
  const a = start > TODAY ? start : TODAY, w = d => d || 7, R = rows.slice().sort((x, y) => w(x.day) - w(y.day) || x.time.localeCompare(y.time));
  const one = new Set(R.map(r => r.time + r.dur)).size === 1, t = one ? `${R.map(r => DAYS[r.day]).join('·')} ${R[0].time} (${R[0].dur}분)` : R.map(r => `${DAYS[r.day]} ${r.time} (${r.dur}분)`).join(', ');
  let f = a; while (!R.some(r => r.day === wdOf(f))) f = addDays(f, 1);
  return `${start.slice(0, 4) === TODAY.slice(0, 4) ? '' : start.slice(0, 4) + '년 '}${dayK(start)}부터 매주 ${t} · 첫 레슨 ${dayK(f)} (${DAYS[wdOf(f)]})${start < TODAY ? ' · 지난 날짜에는 만들지 않아요' : ''}`;
}
function fPrev() { bkTxt(); if ($('fsPrev')) $('fsPrev').textContent = startTxt(fSlots(), $('fSince').value); }
document.addEventListener('input', e => { if (e.target.id === 'fSince' || e.target.dataset?.fs) fPrev(); });
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset?.fs === 'dur') t.dataset.set = 1;   // 직접 고른 길이는 상품을 바꿔도 그대로
  if (t.id === 'alDur') t.dataset.set = 1;
  if (t.id === 'alM' && !$('alDur').dataset.set) $('alDur').innerHTML = minOpts(minOf(mem(t.value)?.plan));
  if (t.id === 'fPlan') document.querySelectorAll('#fSlots [data-fs=dur]').forEach(x => { if (!x.dataset.set) x.innerHTML = minOpts(minOf(t.value)); });
  if (t.id === 'fPlan' || t.id === 'fSince' || t.dataset?.fs) fPrev();
});
// 구력·수준 (선택). 구력은 예전 "테니스 경력" 칸을 그대로 쓴다. 예전에 적은 NTRP는 지우지 않고 보여만 준다
const LEVELS = ['처음', '랠리 가능', '게임 가능'], YEARS = ['처음이에요', '6개월 미만', '6개월~1년', '1~3년', '3년 이상'];
const lvHtml = (J = {}, k = '') => { const o = (a, v) => ['', ...a, ...(v && !a.includes(v) ? [v] : [])].map(t => `<option value="${esc(t)}" ${(v || '') === t ? 'selected' : ''}>${esc(t || '선택')}</option>`).join(''); return `<div class="g2"><div><label for="fYr${k}">구력 <small>선택</small></label><select id="fYr${k}">${o(YEARS, J.career)}</select></div><div><label for="fLv${k}">수준 <small>선택</small></label><select id="fLv${k}">${o(LEVELS, J.level)}</select></div></div>`; };
const readLv = (k = '') => ({ career: $('fYr' + k)?.value || '', level: $('fLv' + k)?.value || '' });
const WHO = ['첫 번째 분', '두 번째 분', '세 번째 분', '네 번째 분'];
// 새 회원 한 분의 칸. 첫 분은 fName·fPhone, 다음 분부터 fName1·fPhone1 …
function whoHtml(i, n, v = {}) {
  const k = i || '', x = `<label for="fName${k}" ${n > 1 ? '' : 'style="margin-top:0"'}>이름</label><input id="fName${k}" value="${esc(v.name || '')}"><label for="fPhone${k}">연락처</label><input id="fPhone${k}" inputmode="tel" value="${esc(v.phone || '')}">${lvHtml(v, k)}`;
  return n > 1 ? `<div class="card who"><h2 style="margin-bottom:0">${WHO[i]}</h2>${x}</div>` : x;
}
const whoRead = i => { const k = i || ''; return { name: $('fName' + k)?.value.trim() || '', phone: $('fPhone' + k)?.value.trim() || '', ...readLv(k) }; };
const fN = () => T.typeN($('fType')?.value);
function whoDraw() { const v = [0, 1, 2, 3].map(i => $('fName' + (i || '')) ? whoRead(i) : (whoDraw.old || [])[i] || {}); whoDraw.old = v; const n = fN(); $('fWho').innerHTML = [...Array(n)].map((_, i) => whoHtml(i, n, v[i])).join(''); $('fSolo').hidden = n > 1; }
// 상품 금액 한 줄: 2:1~4:1은 팀 전체 금액을 인원수로 나눈다
function fPrice() {
  const el = $('fPrice'); if (!el) return; const p = planOf($('fPlan').value), n = fN(), k = T.formN(p); if (!p || n < 2) { el.textContent = ''; return; }
  el.textContent = k && k !== n ? `고르신 상품은 ${k}:1 상품이에요. ${n}:1 상품은 더보기 → 가격 정보에서 추가할 수 있어요.` : `팀 전체 ${won(p.f)} ÷ ${n}명 = 한 분 ${won(T.share(p.f, n, 1))}. 결제를 적을 때 분마다 고칠 수 있어요.`;
}
document.addEventListener('change', e => {
  if (e.target.id === 'fType' && $('fWho')) {
    if (e.target.value === 'g') return openGPick();
    whoDraw(); const n = fN(), p = S.products.find(x => x.type !== 'group' && T.formN(x) === n); if (p && T.formN(planOf($('fPlan').value)) !== n) { $('fPlan').value = p.k; $('fPlan').dispatchEvent(new Event('change', { bubbles: true })); }
  }
  if (['fType', 'fPlan'].includes(e.target.id)) fPrice();
});
function openGPick() { const gs = gLive(); openSheet('그룹 반원 추가', `<p class="meta hi" style="margin-top:0">그룹은 반에서 한 명씩 추가해요.</p>${gs.length ? `<div class="list">${gs.map(g => `<button class="mi" data-act="gAdd" data-g="${esc(g.id)}"><span>${esc(g.name)}<small>${esc(gWhen(g))} · ${gPeople(g).length}/${g.cap || 8}명</small></span>${IC.r}</button>`).join('')}</div>` : '<p class="meta">아직 반이 없어요.</p>'}`, { act: 'addMember' }); }
// 새 회원: 이름·연락처만 필수, 나머지는 선택
function newForm() {
  whoDraw.old = [];
  return `<label for="fType" style="margin-top:0">레슨 형태</label><select id="fType">${T.TYPES.map(t => `<option value="${t}">${t === '1:1' ? '1:1 개인' : `${t} (${t[0]}명)`}</option>`).join('')}<option value="g">그룹 (한 명씩 추가)</option></select>
  <div id="fWho" style="margin-top:14px">${whoHtml(0, 1)}</div>
  <label for="fPlan">등록 상품</label><select id="fPlan">${S.products.filter(p => p.type !== 'group').map(p => `<option value="${esc(p.k)}">${prodN(p)}</option>`).join('')}</select><p class="meta" id="fPrice" role="status" style="margin:6px 2px 0"></p>
  <div class="card" style="margin-top:16px"><h2>레슨 일정</h2><label for="fSince" style="margin-top:0">시작일</label><input id="fSince" type="date" value="${TODAY}"><label>요일 · 시간 · 길이</label><div id="fSlots">${fSlotRow(null, minOf(S.products.find(p => p.type !== 'group')?.k))}</div>
  <button class="btn w" data-act="fSlotAdd">요일 하나 더</button><p class="meta hi" id="fsPrev" role="status" style="margin-bottom:0">${startTxt([], TODAY)}</p></div>
  <label for="fMemo">메모 <small>선택</small></label><input id="fMemo">
  <div id="fSolo"><details class="fold" style="background:var(--card);margin-top:14px"><summary>더 적기 (선택)</summary>${joinHtml(null)}</details>${agreeHtml(null)}</div>
  ${ckAgree()}
  <button class="btn pri w" style="margin-top:16px" data-act="saveMember" data-id="">저장</button>`;
}
const ckAgree = (on, t = '개인정보 수집·이용 동의') => `<label class="ck"><input type="checkbox" id="jAgree" ${on ? 'checked' : ''}> [필수] ${t} <small>이름·연락처·레슨 정보, 레슨 관리 목적, 등록 종료 후 1년 보관</small></label>`;
function memberForm(m) {
  if (!m) return newForm();
  const tc = m.team || T.isPair(m);
  return `${tc ? teamCard(m) : ''}<label for="fName">이름</label><input id="fName" value="${esc(m?.name || '')}">
  <div class="g2"><div><label for="fType">형태</label>${m.team ? `<input id="fType" value="${esc(m.type)}" readonly>` : `<select id="fType">${[...new Set(['1:1', ...(T.isPair(m) || m.type !== '1:1' ? ['2:1', m.type || '1:1'] : [])])].map(t => `<option ${(m.type || '1:1') === t ? 'selected' : ''}>${t}</option>`).join('')}</select>`}</div>
  <div><label for="fRest">상태</label><select id="fRest">${['', '보류 · 부상', '보류 · 여행', '보류 · 기타', '종료'].map(r => `<option value="${r}" ${(m?.rest || '') === r ? 'selected' : ''}>${r || '활동 중'}</option>`).join('')}</select></div></div>
  ${m && isEnd(m) ? `<label for="fEnd">그만둔 날</label><input id="fEnd" type="date" max="${todayNow()}" value="${esc(AG.endOf(S, m))}">` : ''}
  <label for="fPhone">연락처</label><input id="fPhone" inputmode="tel" value="${esc(m?.phone || '')}">
  ${lvHtml(m.join)}${m.join?.ntrp ? `<p class="meta" style="margin:6px 2px 0">전에 적은 NTRP: ${esc(m.join.ntrp)}</p>` : ''}
  <label for="fPlan">등록 상품</label><select id="fPlan">${S.products.filter(p => p.type !== 'group').map(p => `<option value="${esc(p.k)}" ${m?.plan === p.k ? 'selected' : ''}>${prodN(p)}</option>`).join('')}</select>
  ${m ? `<div class="g2"><div><label for="fBase">진행 횟수 (조정)</label><input id="fBase" inputmode="numeric" value="${usedOf(m)}"></div><div><label for="fTotal">등록 횟수</label><input id="fTotal" inputmode="numeric" value="${esc(m.total)}"></div></div>` : ''}
  ${isEnd(m) ? '' : `<label for="fSince">시작일 <small>이번 등록</small></label><input id="fSince" type="date" value="${esc(m.since || '')}"><p class="meta" style="margin:6px 2px 0">바꾸면 아직 처리하지 않은 정규 레슨만 새 시작일에 맞춰요.</p>`}
  <label for="fMemo">메모</label><input id="fMemo" value="${esc(m?.memo || '')}">
  ${m ? `<details class="fold" style="background:var(--card)"><summary>가입 정보 ${m.join?.sido ? '· ' + esc(m.join.sido + ' ' + (m.join.gu || '')) : '(미입력)'}</summary>${joinHtml(m)}${ckAgree(m.join?.agree)}</details>` : ''}
  ${agreeHtml(m)}
  <button class="btn pri w" style="margin-top:16px" data-act="saveMember" data-id="${esc(m?.id || '')}">저장</button>
  ${tc ? '' : `<div style="height:12px"></div>${teamCard(m)}`}
  ${m ? `<button class="btn line w" style="margin-top:12px" data-act="delMember" data-id="${esc(m.id)}">회원 삭제</button>` : ''}`;
}
// ---------- 팀: 함께 하는 분 (team.js) ----------
const mateChips = m => `<div class="chips">${T.teamOf(S, m).filter(x => x !== m).map(x => `<button data-member="${esc(x.id)}">${esc(x.name)}${isEnd(x) ? ' (종료)' : ''}</button>`).join('')}</div>`;
const splitCard = m => T.isPair(m) && !isEnd(m) ? `<div class="card"><h2>${T.headN(m)}분이 한 줄로 저장돼 있어요</h2><p class="meta">나누면 남은 횟수, 결제, 회원 화면을 한 분씩 따로 볼 수 있어요. 지난 기록은 지워지지 않아요.</p><button class="btn w" data-act="tmSplit" data-id="${esc(m.id)}">한 분씩 나누기</button></div>` : '';
function teamCard(m) {
  if (isEnd(m) || T.isPair(m)) return splitCard(m); const I = `data-id="${esc(m.id)}"`, n = T.mates(S, m).length;
  return `<div class="card"><h2>${m.team ? `함께 하는 분 <small>${esc(m.type)}</small>` : '함께 하는 분'}</h2>${m.team ? mateChips(m) : '<p class="meta">2:1~4:1로 바꾸실 때 넣어 주세요. 고정 시간이 똑같이 들어가요.</p>'}
  <div class="${m.team ? 'g2' : ''}" style="margin-top:10px">${n < 3 ? `<button class="btn w" data-act="tmAdd" ${I}>함께 하는 분 추가</button>` : ''}${m.team ? `<button class="btn w" data-act="tmLeave" ${I}>팀에서 빼기</button>` : ''}</div>${T.unsplitOk(S, m) ? `<button class="btn line w" style="margin-top:8px" data-act="tmUnsplit" ${I}>나누기 되돌리기</button>` : ''}</div>`;
}
function openSplit(m) {
  const ns = T.names(m.name).slice(0, 4), I = `data-id="${esc(m.id)}"`, lr = leftRaw(m), un = L.unpaid(S, m).length || m.due;
  openSheet('한 분씩 나누기', `<div class="card" style="margin-top:0"><ul style="margin:0;padding-left:20px;line-height:1.6"><li>남은 횟수는 모두 똑같이 <b>${lr}회</b>로 시작해요.</li><li>지난 레슨, 결제, 노트, 회원 화면 링크는 <b>첫 번째 분</b>에게 그대로 남아요. 결제 합계는 달라지지 않아요.</li><li>앞으로의 레슨은 모두에게 똑같이 들어가요.</li>${un ? '<li>아직 안 받은 결제도 첫 번째 분에게 남아요. 나눠 받으시면 금액을 고쳐 주세요.</li>' : ''}</ul></div>
  ${ns.map((n, i) => `<div class="card"><h2 style="margin-bottom:0">${WHO[i]}</h2><label for="spN${i}">이름</label><input id="spN${i}" value="${esc(n)}"><label for="spP${i}">연락처 ${i ? '' : '<small>지금 적힌 번호</small>'}</label><input id="spP${i}" inputmode="tel" value="${esc(i ? '' : m.phone || '')}"></div>`).join('')}
  ${ckAgree(false, '새로 적은 분께 개인정보 수집·이용 동의를 받았어요')}<button class="btn pri w" style="margin-top:14px" data-act="tmSplitGo" data-n="${ns.length}" ${I}>${ns.length}명으로 나누기</button>`, { act: 'backM', id: m.id });
}
function splitGo(m, n) {
  const ps = [...Array(n)].map((_, i) => ({ name: $('spN' + i).value.trim(), phone: $('spP' + i).value.trim() }));
  for (let i = 0; i < n; i++) for (const [k, t] of [['name', '이름'], ['phone', '연락처']]) if (!ps[i][k]) { toast(`${WHO[i]} ${t}${k === 'name' ? '을' : '를'} 적어 주세요`); return $((k === 'name' ? 'spN' : 'spP') + i).focus(); }
  if (new Set(ps.map(p => p.name)).size < n) return toast('이름이 같은 분이 있어요. 구분되게 적어 주세요');
  if (!$('jAgree').checked) { toast('개인정보 수집·이용 동의가 필요해요'); return $('jAgree').focus(); }
  for (const p of ps.slice(1)) p.join = { agree: true, at: TODAY };
  const r = T.split(S, m, ps, { today: todayNow() }); if (!r) return toast('나누지 못했어요. 다시 열어 주세요');
  save(); render(); openMember(m.id); toast(`${r.map(x => x.name).join('·')} · ${n}명으로 나눴어요 · 모두 남은 ${leftRaw(m)}회`, () => tmBack(m), null, '회원 나누기');
}
function tmBack(m) { if (!S.members.includes(m) || !T.unsplit(S, m)) { toast('나눈 뒤에 생긴 기록이 있어 되돌릴 수 없어요'); return false; } save(); render(); if ($('sheet').classList.contains('open')) openMember(m.id); }
function openMate(m) {
  const p = planOf(m.plan);
  openSheet('함께 하는 분 추가', `<p class="meta hi" style="margin-top:0">${esc(m.name)}님과 같은 고정 시간으로 넣어요. 새 등록분 ${p?.c || 4}회로 시작해요.</p><label for="fName">이름</label><input id="fName"><label for="fPhone">연락처</label><input id="fPhone" inputmode="tel">${lvHtml()}${ckAgree()}<button class="btn pri w" style="margin-top:14px" data-act="tmAddGo" data-id="${esc(m.id)}">추가</button>`, { act: 'backM', id: m.id });
}
function mateGo(m) {
  const w = whoRead(0); if (!w.name) { toast('이름을 적어 주세요'); return $('fName').focus(); } if (!w.phone) { toast('연락처를 적어 주세요'); return $('fPhone').focus(); }
  if (T.mates(S, m).concat(m).some(x => x.name === w.name)) return toast('이름이 같은 분이 있어요. 구분되게 적어 주세요');
  if (!$('jAgree').checked) { toast('개인정보 수집·이용 동의가 필요해요'); return $('jAgree').focus(); }
  const n = T.join(S, m, { id: uid('m'), name: w.name, phone: w.phone, join: { career: w.career, level: w.level, agree: true, at: TODAY }, total: planOf(m.plan)?.c || 4, today: TODAY }); if (!n) return toast('4명까지 함께 할 수 있어요');
  for (const s of S.slots.filter(s => s.mid === n.id)) if (S.lessons.some(l => l.mid === m.id && l.date === TODAY && l.status !== 'plan') && s.day === wdOf(TODAY)) s.skip = [...new Set([...(s.skip || []), TODAY])];
  slotAdded(); save(); render(); openMember(n.id); toast(`${n.name}님을 넣었어요 · ${n.type}. 상품과 결제를 확인해 주세요`);
}
function openGroup(id) {
  const g = grp(id), P = gPeople(g), pend = gWaits(g), mks = S.lessons.filter(l => l.gid === g.id && L.isGm(l) && l.status === 'plan').sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)), G = `data-g="${esc(g.id)}"`;
  const h = `<div class="shh"><div class="hi"><div class="k">${esc(gWhen(g))} · ${+gSlots(g)[0]?.dur || 50}분${g.since > TODAY ? `<br>${dayK(g.since)}부터 시작` : ''}</div><div class="lf"><b>${P.length}</b> / ${g.cap || 8}명</div></div></div>
  ${P.length ? `<p class="meta hi" style="margin-top:0">보강은 ${gMin(g)}명부터 해요. ${pend.length ? `기다리는 사람 <b>${pend.length}명</b>: ${pend.map(p => esc(p.name)).join(', ')}` : '기다리는 사람이 없어요.'}</p>${pend.length && !g.end ? `<button class="btn ${pend.length >= gMin(g) ? 'pri ' : ''}w" style="margin-bottom:12px" data-act="gmOpen" ${G}>보강 잡기</button>` : ''}${mks.length ? `<div class="card"><h2>잡아 둔 보강</h2><div class="list">${mks.map(l => `<button class="li" data-lesson="${esc(l.id)}"><span class="t">${md(l.date)}</span><span class="nm">${DAYS[wdOf(l.date)]}요일 ${esc(l.time)}<small>${esc(L.gmNames(S, l, l.who).join(', '))}</small></span><span class="r">${IC.r}</span></button>`).join('')}</div></div>` : ''}
  <div class="list">${P.map(p => { const I = `${G} data-i="${g.people.indexOf(p)}"`, n = gWait(g, p); return `<div style="padding:12px 16px"><div class="row"><b class="grow" style="font-size:18px">${esc(p.name)}</b>${n ? `<span class="b mk">보강 ${n}</span>` : ''}<span class="n">${leftG(g, p)}</span></div>
  <div class="row" style="margin-top:8px">${g.end ? '' : `<button class="btn grow" data-act="gRenew" ${I}>재등록</button>`}<button class="btn grow" data-act="gOne" ${I}>결제 내역</button></div></div>`; }).join('')}</div>` : '<p class="meta">아직 반원이 없어요. 아래에서 넣어 주세요.</p>'}
  ${g.end ? `<p class="meta hi">${dayK(g.end)}에 없앤 반이에요. 지난 결제만 볼 수 있어요.</p>` : `<div class="g2" style="margin-top:12px"><button class="btn pri" data-act="gAdd" ${G}>반원 추가</button><button class="btn" data-act="gEdit" ${G}>반 정보 수정</button></div>`}
  ${(g.people || []).some(p => p.out) ? `<details class="fold" style="margin-top:12px"><summary>뺀 반원 ${g.people.filter(p => p.out).length}명</summary><div class="chips" style="margin-top:10px">${g.people.map((p, i) => p.out ? `<button data-act="gOne" ${G} data-i="${i}">${esc(p.name)}</button>` : '').join('')}</div></details>` : ''}`;
  openSheet(g.name, h);
}
// 휴강 할인: 아직 빼 드리지 않은 것과 돌려드린 것
function gdCard(g, p, I) {
  const k = L.gPid(g, p), ds = p.out || g.end ? RL.gOwe(S, g, p) : RL.gDcs(S, g, p), zs = S.lessons.filter(l => l.gid === g.id && L.gfR(l, k) > 0 && l.gf.z?.[k]), out = p.out || g.end; if (!ds.length && !zs.length) return '';
  const li = (id, d, amt, s, act, n) => `<div class="hl"><div>${dayK(d)} 휴강 · ${won(amt)}<small>${s}</small></div><button class="btn" data-act="${act}" data-id="${esc(id)}" ${I}>${n}</button></div>`;
  return `<div class="card"><h2>휴강 할인 ${ds.length ? `<small>${out ? '정산 필요 ' : ''}${won(RL.gSum(ds))}</small>` : ''}</h2>${ds.length ? `<p class="meta" style="margin-top:0">${out ? '재등록하지 않으셔서 돌려드려야 해요.' : '재등록할 때 저절로 빠져요.'}</p>` : ''}${ds.map(x => li(x.lid, x.d, x.amt, out ? '정산 필요' : '다음 결제에서 뺄 것', 'gzOn', '돌려드렸어요')).join('')}${zs.map(l => li(l.id, l.date, l.gf.r[k], `${md(l.gf.z[k])}에 돌려드림`, 'gzOff', '취소')).join('')}</div>`;
}
// 반원 한 명: 결제 내역, 남은 횟수 고치기, 반에서 빼기
function openGP(g, i) {
  const p = g.people[i], n = pLeft(g, p), k = L.gPid(g, p), I = `data-g="${esc(g.id)}" data-i="${i}"`, pays = L.gPays(S, g, p).sort((a, b) => b.date.localeCompare(a.date));
  const days = pays.filter(x => !x.un).map(x => x.date), twice = days.find((d, j) => days.indexOf(d) !== j);
  openSheet(p.name, `<div class="shh"><div class="hi"><div class="k">${esc(g.name)}</div><div class="lf">${n < 0 ? `<b class="over">${-n}회 초과</b>` : `남은 <b>${n}</b>회`}</div></div>${p.out || g.end ? `<div class="k"><b>${p.out ? '반에서 뺀 반원이에요' : '없앤 반이에요'}</b></div>` : `<button class="go" data-act="gRenew" ${I}>재등록 · 결제 기록</button>`}</div>
  <div class="card"><h2>결제 내역 ${pays.length ? `<small>${pays.length}건 · ${won(pays.reduce((a, x) => a + (+x.amt || 0), 0))}</small>` : ''}</h2>${twice ? `<p class="over" style="margin:0 0 8px">${dayK(twice)} 결제가 2건이에요. 한 번만 받으셨으면 하나를 지워 주세요.</p>` : ''}${pays.map(x => `<div class="hl"><div>${x.un ? (x.dueOn ? dayK(x.dueOn) + ' 예정' : '날짜 미정') : dayK(x.date)} · ${won(x.amt)}<small>${esc([planOf(x.plan)?.n, x.c + '회', x.gd?.length ? `휴강 할인 ${won(RL.gSum(x.gd))} 뺌` : '', x.un ? '아직 안 받음' : x.how].filter(Boolean).join(' · '))}</small></div>${x.un ? `<button class="btn pri" data-act="pyGot" data-id="${esc(x.id)}">받았어요</button>` : ''}<button class="btn" data-act="pyOpen" data-id="${esc(x.id)}">고치기</button></div>`).join('') || '<p class="meta" style="margin:0">적어 둔 결제가 없어요. 예전에 누른 재등록은 금액이 남아 있지 않아 비워 뒀어요.</p>'}</div>
  ${gdCard(g, p, I)}
  <div class="card"><label for="gLeftV" style="margin-top:0">남은 횟수 고치기</label><div class="row" style="flex-wrap:nowrap"><input id="gLeftV" class="grow" style="width:0" maxlength="4" value="${n}"><button class="btn" data-act="gLeft" ${I}>고치기</button></div><p class="meta" style="margin-bottom:0">결제 금액과 정산은 그대로예요.</p></div>
  <div class="card" id="mbView" data-mid="${esc(MV.gMid(g, p))}">${mvCard(mvWho(MV.gMid(g, p)))}</div>
  <div class="card"><h2>반원 정보</h2><label for="giN">이름</label><input id="giN" maxlength="30" value="${esc(p.name)}"><label for="giP">연락처</label><input id="giP" inputmode="tel" maxlength="20" value="${esc(p.phone || '')}">${lvHtml(p.join)}<button class="btn w" style="margin-top:10px" data-act="gInfo" ${I}>정보 저장</button></div>
  ${histBlock((S.hist || []).filter(e => e.gid === g.id && e.pid === k).reverse())}
  ${p.out ? (g.end ? '' : `<button class="btn w" style="margin-top:12px" data-act="gIn" ${I}>반에 다시 넣기</button>`) : `<button class="btn line w" style="margin-top:12px" data-act="gOut" ${I}>반에서 빼기</button>`}`, { act: 'gBack', id: g.id });
  mvLoad();
}
// 재등록 / 새 반원 (p가 null). 남은 횟수에 산 횟수를 더한다
function openGPay(g, p) {
  const P = S.products.filter(x => x.type === 'group'), last = p && L.gPays(S, g, p).at(-1), cur = P.find(x => x.k === last?.plan) || P[0];
  openSheet(p ? `${p.name} 재등록` : '반원 추가', `${p ? '' : `<label for="gpN" style="margin-top:0">이름</label><input id="gpN" maxlength="30"><label for="gpP">연락처</label><input id="gpP" inputmode="tel" maxlength="20">${lvHtml()}`}
  ${P.length ? `<label for="gpK">상품</label><select id="gpK">${P.map(x => `<option value="${esc(x.k)}" ${x === cur ? 'selected' : ''}>${prodN(x)} ${won(x.f)}</option>`).join('')}</select>` : `<p class="meta hi">그룹 상품이 아직 없어요. 만들어 두면 횟수와 금액이 저절로 채워져요.</p><button class="btn w" data-act="gProd">그룹 상품 만들기</button>`}
  <div class="g2"><div><label for="gpC">횟수</label><input id="gpC" inputmode="numeric" maxlength="3" value="${esc(cur?.c ?? 4)}"></div><div><label for="gpA">받은 금액 (원)</label><input id="gpA" inputmode="numeric" value="${esc(cur?.f || '')}"></div></div>
  <label for="gpH">결제 방법</label><select id="gpH"><option>카드</option><option>입금</option><option value="later">나중에 받기 (결제 예정)</option>${p ? '' : '<option value="none">전에 받음 (결제 기록 안 함)</option>'}</select><div id="gpWb"><label for="gpW">실제 결제일</label><input type="date" id="gpW" max="${TODAY}" value="${TODAY}"></div>
  ${p && RL.gDcs(S, g, p).length ? `<div class="card" id="gpDc" style="margin-top:12px"></div>` : ''}
  ${!p && gToday(g) ? '<label for="gpD">오늘 진행한 수업에도 왔나요?</label><select id="gpD"><option value="1">왔어요 (오늘 1회 빠짐)</option><option value="">안 왔어요 (다음 수업부터)</option></select>' : ''}
  <p class="meta hi" id="gpT" role="status" data-l="${p ? pLeft(g, p) : ''}"></p>
  ${p ? '' : ckAgree()}<button class="btn pri w" data-act="gPaySave" data-g="${esc(g.id)}" data-i="${p ? g.people.indexOf(p) : ''}">${p ? '재등록하고 결제 기록' : '반원 추가'}</button>`, { act: 'gBack', id: g.id });
  gpDcSet(); gpTxt();
}
// 재등록 금액 = 기본 금액 − 휴강 할인. 금액을 직접 고치면 고친 금액을 받은 것으로 적는다
let gpF = 0, gpGd = [];
function gpDcSet() {
  const el = $('gpDc'); gpF = gpNum('gpA') || 0; gpGd = []; if (!el) return;
  const bt = document.querySelector('#shBody [data-act=gPaySave]'), g = grp(bt.dataset.g), all = RL.gDcs(S, g, g.people[+bt.dataset.i]), on = $('gpDcOn')?.checked ?? true; gpGd = on ? RL.gFit(all, gpF) : [];
  const n = RL.gSum(gpGd); if (gpF) $('gpA').value = gpF - n;
  el.innerHTML = `<div class="kv"><span>기본 금액</span><b>${won(gpF)}</b></div>${(on ? gpGd : all).map(x => `<div class="kv"><span>휴강 할인 (${md(x.d)})</span><b>${on ? '−' : ''}${won(x.amt)}</b></div>`).join('')}<div class="kv"><span>결제할 금액</span><b>${won(gpF - n)}</b></div>${on && gpGd.length < all.length ? '<p class="meta" style="margin-bottom:0">남은 할인은 그다음 결제에서 빼요.</p>' : ''}<label class="ck"><input type="checkbox" id="gpDcOn" ${on ? 'checked' : ''}> 이번 결제에서 휴강 할인 빼기</label>`;
}
function gToday(g) { return S.lessons.some(l => l.gid === g.id && !L.isGm(l) && l.date === TODAY && l.status === 'ok'); }
const gpNum = id => { const v = $(id).value.replace(/[,\s원회]/g, ''); return /^\d{1,9}$/.test(v) ? +v : null; };
function gpTxt() {
  const t = $('gpT'); if (!t) return;
  const none = $('gpH').value === 'none', c = gpNum('gpC'), a = gpNum('gpA'), l = t.dataset.l; $('gpA').disabled = none;
  const mine = none || $('gpH').value === 'later' || a == null ? 0 : payShare({ gid: 'x', amt: a });
  t.textContent = c == null ? '횟수를 숫자로 적어 주세요.' : (l === '' ? ($('gpD')?.value ? `오늘 1회를 빼고 남은 ${c - 1}회로 시작해요.` : `${c}회로 시작해요.`) : +l < 0 ? `넘겨 쓴 ${-l}회를 빼고 남은 ${+l + c}회가 돼요.` : `남은 ${l}회 + ${c}회 = ${+l + c}회가 돼요. 기다리는 보강도 그대로예요.`) + (mine ? ` 내 수입 +${won(mine)}` : '');
}
document.addEventListener('input', e => { if (/^gp[CAH]$/.test(e.target.id)) gpTxt(); if (e.target.dataset?.gfamt) gfAmt[e.target.dataset.gfamt] = e.target.value; });   // 적던 할인 금액은 다른 칸을 바꿔도 남긴다
document.addEventListener('change', e => {
  if (e.target.id === 'gpK') { const p = planOf(e.target.value); $('gpC').value = p?.c ?? 4; $('gpA').value = p?.f || ''; gpDcSet(); }
  if (e.target.id === 'gpDcOn') { $('gpA').value = gpF || ''; gpDcSet(); gpTxt(); }
  if (e.target.dataset?.gfto) { gfPick[e.target.dataset.gfto] = e.target.value; const l = S.lessons.find(x => x.id === $('shBody').dataset.lesson); if (l?.gf && !l.gf.done) openGoff(l, true); }
  if (e.target.id === 'gpA' && !gpF) gpDcSet();          // 상품이 없으면 적은 금액을 기본 금액으로 본다
  if (/^gp[KHDA]$/.test(e.target.id)) gpTxt();
});
async function gPaySave(g, p) {
  const isNew = !p, nm = isNew ? $('gpN').value.trim() : p.name, none = $('gpH').value === 'none', c = gpNum('gpC'), amt = none ? 0 : gpNum('gpA'), how = $('gpH').value, plan = $('gpK')?.value;
  if (!nm) { toast('이름을 적어 주세요'); return $('gpN').focus(); }
  const ph = isNew ? $('gpP').value.trim() : '', lv = isNew ? readLv() : null; if (isNew && !ph) { toast('연락처를 적어 주세요'); return $('gpP').focus(); }
  if (!c || c > 200) { toast('횟수는 1부터 200까지 숫자로 적어 주세요'); return $('gpC').focus(); }
  if (isNew && !$('jAgree').checked) { toast('개인정보 수집·이용 동의가 필요해요'); return $('jAgree').focus(); }
  if (amt == null) { toast('받은 금액을 숫자로 적어 주세요'); return $('gpA').focus(); }
  if (p && L.payBlocked(p)) { if (!undo) toast('방금 처리했어요'); return; }
  const un = how === 'later', day = $('gpW').value; if (!none && !un && (!day || day > todayNow())) { toast(day ? '실제 결제일은 오늘까지만 고를 수 있어요' : '실제 결제일을 골라 주세요'); return $('gpW').focus(); }
  const why = [];
  if (isNew && gPeople(g).some(x => x.name === nm)) why.push(`이 반에 이미 ${nm}님이 있어요.`);
  if (isNew && gPeople(g).length >= (+g.cap || 8)) why.push(`정원 ${+g.cap || 8}명이 다 찼어요.`);
  if (p && !un && L.gPays(S, g, p).some(x => !x.un && x.date === day)) why.push(`${nm}님은 ${day === todayNow() ? '오늘' : dayK(day)} 이미 결제 기록이 있어요.`);
  if (!none && !amt) why.push('받은 금액이 0원이에요.');
  const gd = p && gpGd.length ? RL.gFit(RL.gDcs(S, g, p), gpF).filter(x => gpGd.some(y => y.lid === x.lid && y.amt === x.amt)) : []; if (gd.length !== gpGd.length) { openGPay(g, p); return toast('그사이 휴강 할인이 바뀌었어요. 금액을 다시 확인해 주세요'); }
  if (gd.length && amt !== gpF - RL.gSum(gd)) why.push(`휴강 할인 ${won(RL.gSum(gd))}을 뺀 금액은 ${won(gpF - RL.gSum(gd))}인데 ${won(amt)}으로 적으셨어요. 이 할인은 뺀 것으로 적혀요.`);
  if (why.length && await ask([...why, '그래도 기록할까요?'], { okLabel: '그래도 기록' }) !== 'ok') return;
  if (!S.groups.includes(g) || (p && !g.people.includes(p))) return toast('그사이 내용이 바뀌었어요. 다시 열어 주세요');
  const l0 = isNew ? 0 : pLeft(g, p);
  if (isNew) { p = { id: uid('g'), name: nm, phone: ph, join: { ...lv, agree: true, at: TODAY }, base: 0, since: $('gpD') && !$('gpD').value ? addDays(TODAY, 1) : TODAY > (g.since || '') ? TODAY : g.since, total: none ? c : 0, abs: [], mk: [] }; g.people.push(p); }
  const pay = none ? null : L.gPay(S, g, p, un ? { plan, how: '미지정', amt, c, today: day || todayNow(), un, dueOn: day, gd } : { plan, how, amt, c, today: day, gd }); if (!none && !pay) return;
  save(); render(); openGroup(g.id);
  const earn = pay && !pay.un && payShare(pay) ? ` · 💰 내 수입 +${won(payShare(pay))}` : '';
  toast(isNew ? `${nm}님을 넣었어요 · 남은 ${pLeft(g, p)}회${earn}` : `${nm} 재등록 · ${won(amt)} · 남은 ${l0} → ${pLeft(g, p)}회${earn}`, () => {
    if (!S.groups.includes(g)) return false;
    if (pay) L.gPayDel(S, g, p, pay, { via: 'undo' }); if (isNew) L.gOut(S, g, p, TODAY);
    save(); render(); if ($('sheet').classList.contains('open')) openGroup(g.id);
  }, null, isNew ? `${nm}님 추가 취소` : `${nm} 재등록 취소 · 결제 기록 지움`);
}
// 그룹반 만들기 / 반 정보 수정
function openGForm(g) {
  const dur = +(g && gSlots(g).at(-1)?.dur) || +S.products.find(p => p.type === 'group')?.min || 50, G = `data-g="${esc(g?.id || '')}"`;
  openSheet(g ? '반 정보 수정' : '그룹반 만들기', `<label for="gfN" style="margin-top:0">반 이름</label><input id="gfN" maxlength="30" value="${esc(g?.name || '')}" placeholder="예: 테린이반">
  <label for="gfC">정원 (명)</label><input id="gfC" inputmode="numeric" maxlength="2" value="${esc(g?.cap || 8)}">
  <label for="gfM">보강 최소 인원 (명)</label><input id="gfM" inputmode="numeric" maxlength="2" value="${esc(+g?.mkMin || 2)}">
  ${g ? `<button class="btn pri w" style="margin-top:12px" data-act="gSave" ${G}>저장</button>` : ''}
  <div class="card" style="margin-top:16px"><h2>수업 시간</h2>${g ? `<div class="chips">${gSlots(g).map(s => `<button data-act="delSlot" data-id="${esc(s.id)}">${DAYS[s.day]} ${esc(s.time)} · ${+s.dur || 30}분 ✕</button>`).join('') || '<span class="meta">정해 둔 시간이 없어요.</span>'}</div>` : `<label for="fSince" style="margin-top:0">시작일</label><input id="fSince" type="date" value="${TODAY}">`}
  <label>요일 · 시간 · 길이</label><div id="fSlots">${fSlotRow(null, dur, '20:00')}</div>
  ${g ? `<button class="btn w" data-act="gSlot" ${G}>수업 시간 추가</button><p class="meta" style="margin-bottom:0">시간을 지우면 오늘 이후 예정 수업이 빠져요.</p>` : `<button class="btn w" data-act="fSlotAdd">요일 하나 더</button><p class="meta hi" id="fsPrev" role="status" style="margin-bottom:0">요일을 골라 주세요. 시작일부터 수업이 자동으로 생겨요.</p>`}</div>
  ${g ? `<button class="btn line w" style="margin-top:12px" data-act="gEnd" ${G}>반 없애기</button>` : `<button class="btn pri w" style="margin-top:16px" data-act="gSave" data-g="">만들기</button>`}`, g ? { act: 'gBack', id: g.id } : null);
}
function gFirst(g) { const s = gSlots(g)[0]; if (s) { g.day = s.day; g.time = s.time; } }   // 목록에 보일 첫 요일·시간
async function gSave(g) {
  const name = $('gfN').value.trim(), cap = +$('gfC').value; if (!name) { toast('반 이름을 적어 주세요'); return $('gfN').focus(); }
  if (!Number.isInteger(cap) || cap < 1 || cap > 50) { toast('정원은 1부터 50까지 숫자로 적어 주세요'); return $('gfC').focus(); }
  const mkMin = +$('gfM').value; if (!Number.isInteger(mkMin) || mkMin < 1 || mkMin > cap) { toast('보강 최소 인원은 1부터 정원까지 숫자로 적어 주세요'); return $('gfM').focus(); }
  if (g) { Object.assign(g, { name, cap, mkMin }); save(); render(); openGroup(g.id); return toast('저장했어요'); }
  const rows = fSlots(), st = $('fSince').value;
  if (!st || st < '2000-01-01' || st > addDays(TODAY, 366)) { toast('시작일을 확인해 주세요. 1년 뒤까지 정할 수 있어요'); return $('fSince').focus(); }
  if (!rows.length || rows.some(r => !r.time)) return toast('요일과 시간을 골라 주세요');
  if (rows.some((r, i) => rows.some((x, j) => j > i && x.day === r.day && minT(r.time) < minT(x.time) + x.dur && minT(x.time) < minT(r.time) + r.dur))) return toast('넣으신 요일·시간끼리 겹쳐요');
  if (!await clashOk(rows, st)) return;
  g = { id: uid('g'), name, day: rows[0].day, time: rows[0].time, cap, mkMin, since: st, people: [] }; S.groups.push(g);
  for (const r of rows) S.slots.push({ id: uid('s'), gid: g.id, ...r }); gFirst(g); slotAdded(); save(); render(); openGroup(g.id);
  toast(`그룹반을 만들었어요 · ${startTxt(rows, st).split(' · 첫')[0]}`);
}
function openAddLesson(mid) {
  const opts = S.members.filter(active).sort((a, b) => a.name.localeCompare(b.name, 'ko')).map(m => `<option value="${esc(m.id)}" ${m.id === mid ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  openSheet('레슨 추가', `<label for="alM" style="margin-top:0">회원</label><select id="alM">${opts}</select>
  <div class="g2"><div><label for="alD">날짜</label><input type="date" id="alD" value="${esc(curDate)}"></div><div><label for="alTH">시간</label>${timeSel('id="alT"', '19:00', 'alTH')}</div></div>
  <label for="alK">종류</label><select id="alK"><option value="makeup">보강</option><option value="extra">추가 레슨</option></select>
  <label for="alDur">길이</label><select id="alDur">${minOpts(minOf((mem(mid) && active(mem(mid)) ? mem(mid) : S.members.filter(active).sort((a, b) => a.name.localeCompare(b.name, 'ko'))[0])?.plan))}</select>
  <div class="row" style="margin-top:12px"><button class="btn pri grow" data-act="saveAdd">추가</button></div>`);
}
function msgText(kind, m, l) {
  const c = S.coach || '코치', nm = m?.name || '회원';
  const when = l ? `${md(l.date)}(${DAYS[wdOf(l.date)]}) ${l.time}` : '';
  if (l?.of && ['rain', 'coach', 'hol'].includes(kind)) {
    const x = RL.offDays(S, l, todayNow()), st = RL.offState(S, l, todayNow()), pre = L.openPrepays(S, m).length;
    return `${nm}님, ${when} 레슨은 ${{ rain: '날씨 때문에 쉬어 가요.', coach: '제 쪽 사정으로 쉬게 됐어요. 죄송합니다.', hol: '공휴일이라 쉬어 가요.' }[kind]} 횟수는 줄지 않아요.${pre ? ' 결제하신 것은 그대로이고 일정만 한 번 뒤로 가요.' : x.p0 && x.p1 && x.p0 !== x.p1 && st !== 'want' ? ` 레슨이 한 번 뒤로 가서 다음 결제일이 ${md(x.p0)}에서 ${md(x.p1)}로 바뀌어요.` : ''}${st === 'wait' ? ` 따로 보강을 원하시면 ${dayK(l.of.by)}까지 알려 주세요!` : st === 'want' ? ' 보강 가능하신 날짜와 시간을 알려 주세요!' : ''}`;
  }
  return {
    remind: `${nm}님, ${when} 레슨 잊지 마세요 🎾 (남은 ${m ? leftOf(m) : '-'}회)`,
    rain: `${nm}님, ${when} 레슨은 날씨로 휴강하고 보강으로 진행할게요. 편하신 날짜 알려주세요!`,
    coach: `${nm}님, ${when} 레슨은 제 쪽 사정으로 휴강하게 됐어요. 죄송합니다. 횟수는 줄지 않아요. 보강 가능하신 날짜 알려주세요!`,
    hol: `${nm}님, ${when} 레슨은 공휴일이라 쉬어 갈게요. 횟수는 줄지 않아요. 보강을 원하시면 편하신 날짜 알려주세요!`,
    makeup: `${nm}님, 지난번 빠진 레슨 보강 일정 잡아드리려고요. ${RL.dueMk(l) && !RL.lateMk(l, todayNow()) ? `${dayK(l.mr.by)}까지 보강할 수 있어요. ` : ''}가능하신 날짜·시간 알려주세요 🙂`,
    cut: `${nm}님, ${when} 레슨은 개인 사정으로 쉬셔서 1회 사용으로 처리했어요. (남은 ${m ? leftOf(m) : '-'}회)`,
    noshow: `${nm}님, ${when} 레슨은 회사 시스템상 당일취소가 어려워서 차감되었습니다!`,
    renew: `${nm}님 안녕하세요, ${c}입니다 🎾 이번 등록분이 ${m ? leftOf(m) : '-'}회 남았어요. 다음 달도 같은 시간으로 이어가실지 알려주세요!`
  }[kind];
}
function memberCard(m) {
  const next = S.lessons.filter(l => l.mid === m.id && l.date >= TODAY && l.status === 'plan' && shown(l)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const notes = (m.notes || []).slice(-3).reverse();
  return [`🎾 ${m.name}님 레슨 현황 (${S.coach || ''})`, `· 남은 레슨: ${leftOf(m)}/${m.total}회`, next[0] ? `· 다음 레슨: ${md(next[0].date)}(${DAYS[wdOf(next[0].date)]}) ${next[0].time}` : '', ...notes.map(n => `· ${md(n.d)} ${n.t}${n.v ? ' ' + n.v : ''}${CLIP.urlOf(n, TODAY) && mvLinkOf(m.id) ? ' (영상은 회원 화면에서 볼 수 있어요)' : ''}`), '휴강·보강은 편하게 답장 주세요!'].filter(Boolean).join('\n');
}
function showText(title, txt) {
  openSheet(title, `<textarea id="msgTxt">${esc(txt)}</textarea><div class="row" style="margin-top:8px"><button class="btn ball grow" data-act="copyMsg">복사</button>${navigator.share ? '<button class="btn" data-act="shareMsg">공유</button>' : ''}</div>`);
}

// ---------- 이벤트 ----------
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) { if (e.target === $('sheet')) return jrFresh() ? undefined : closeSheet(); return; }
  const d = b.dataset;
  if ('close' in d) return jrFresh() ? undefined : closeSheet();
  if (b.closest('#todoList')) fromTodo = true;
  if (d.tab) { tab = d.tab; filter = null; oldEnd = false; q = ''; moreView = null; closeSheet(); window.scrollTo(0, 0); render(); return scrollGridToday(); }
  if (d.filter !== undefined) { oldEnd = false; filter = d.filter || null; q = ''; if (tab !== 'members') { tab = 'members'; window.scrollTo(0, 0); } return render(); }
  if (d.day) { curDate = d.day === '0' ? TODAY : addDays(curDate, +d.day); return render(); }
  if (d.week) { weekBase = addDays(weekBase, 7 * +d.week); return render(); }
  if (d.mm) { moreMonth += +d.mm; return render(); }
  if (d.lesson) { openLesson(d.lesson, false); const x = d.sec && $(d.sec); if (x) { x.hidden = false; x.scrollIntoView({ block: 'center' }); } return; }
  if (d.member) return openMember(d.member, d.to || 'sum');
  if (d.group) return openGroup(d.group);
  if (d.ls || d.lsr) {
    const l = S.lessons.find(x => x.id === (d.lid || $('shBody').dataset.lesson)); if (!l) return;
    // 오늘 화면의 바로 처리 버튼(data-lid): 처리하면 같은 자리에 다음 회원이 오므로, 빠르게 두 번 눌러도 다음 회원까지 차감되지 않게 막는다
    if (d.lid && (l.status !== 'plan' || Date.now() - quickAt < 1000)) return;
    const fixing = L.isLocked(l, todayNow());
    if (fixing && unlockedId !== l.id) return;     // 지난 기록은 "지난 기록 고치기"로 푼 뒤에만 바뀐다
    const st0 = d.ls || d.lsr;
    if (l.gf?.done && st0 !== 'off') { const k = RL.goffLock(S, l); if (k) return toast(GF_LOCK[k]); if (await ask(['이 휴강에서 정한 보강과 할인을 취소하고 바꿔요.'], { okLabel: '취소하고 바꾸기', title: '정한 휴강을 바꿀까요?' }) !== 'ok' || !S.lessons.includes(l) || RL.goffLock(S, l)) return; }
    // 3차 결정 2: 잘못 표기했을 수 있으면 처리 전에 확인 (평소 흐름에는 안 뜸)
    const ws = L.warnsFor(S, l, st0, todayNow());
    if (ws.length) {
      const fix = ws.some(w => w.code === 'future') ? '오늘 레슨 보기' : '회원 정보 열기';
      const r = await ask(ws.map(w => w.msg), { fixLabel: fix });
      if (r === 'fix') { if (fix === '오늘 레슨 보기') { closeSheet(); tab = 'today'; curDate = TODAY; return render(); } return openMember(l.mid); }
      if (r !== 'ok' || (d.lid ? !S.lessons.includes(l) : $('shBody').dataset.lesson !== l.id)) return;
    }
    const rl = st0 === 'miss' && l.status !== 'miss' ? rlOf(l) : null; let ex = '';   // 회원 사정: 횟수·기한을 넘겼으면 코치가 고른다
    if (rl?.over) {
      const was = l.status, sh = $('shBody').dataset.lesson; ex = await askOver(rl.over, labelOf(l), rl.by); if (!ex || !S.lessons.includes(l) || l.status !== was || $('shBody').dataset.lesson !== sh) return;
      if (ex === 'cut') { unlockedId = null; closeSheet(); if (HELD.includes(l.status)) return toast('이미 1회 차감된 레슨이에요'); const u = cutL(l, fixing ? 'fix' : undefined); if (!u) return; save(); render(); cutToast(l, u); if (rnAsk(mem(l.mid))) openRn([l.mid]); return; }
    }
    const res = setStatus(l, st0, d.why, fixing ? 'fix' : undefined); if (res && rl) RL.mark(l, rl, { x: ex === 'x' });
    if (d.lid) quickAt = Date.now();
    unlockedId = null; closeSheet();
    if (!res) return toast(`${labelOf(l)} 이미 ${BADGE[l.status]?.[0] || ''}이에요`);
    const prev = res.prev;
    save(); render();
    const m = l.mid && mem(l.mid), n = numOf(l), st = bdg(l)[0];
    // 차감 상태면 남은 횟수, 이번 등록분이 아니면 "이전 등록분 · 차감 안 됨"
    const leftPart = m && HELD.includes(l.status) ? ' · ' + (L.inCur(m, l) ? leftHtml(m, true) : `<b>${preWord(m, l)} · 지금 남은 횟수에서 안 빠짐</b>`) : '';
    const last = m && HELD.includes(l.status) && L.inCur(m, l), wt = last && !rnAsk(m) && waitOf(m);
    if (last && rnAsk(m)) openRn([m.id]);         // 마지막 회차: 계속할지 묻는다
    if (st0 === 'ok' && !fixing && prev.status !== 'ok') jrAsk(l);
    const html = `${esc(labelOf(l))} ${esc(st)}${wt ? ` · ${md(wt.until)}까지 재등록 대기` : ''}${res.renew ? ' · <b>새 등록분 시작(선결제)</b>' : ''}${n ? ' · ' + n + '회차' : ''}${leftPart}${HELD.includes(l.status) && lessonShare(l) && !T.packOf(S, l).some(x => x !== l && HELD.includes(x.status)) ? ` · 💰 +${won(lessonShare(l))}` : ''}${m?.pair?.n && l.date < m.pair.d && HELD.includes(prev.status) !== HELD.includes(l.status) ? ` · 나누기 전 레슨이라 ${esc(T.mates(S, m).map(x => x.name).join('·') || '함께 하는 분')}님 횟수는 그대로예요` : ''}${st0 === 'off' && l.of && prev.status !== 'off' ? ` · ${offDayTxt(l) || '일정이 한 번 뒤로 가요'}` : ''}`;
    return toast('', () => { if (l.gf?.done && !RL.goffUndo(S, l, { via: 'undo' })) return false; L.undoProcess(S, l, res); jrNext = ''; jrSeen.delete(l.id); save(); render(); if (rnPop.includes(l.mid) || document.querySelector(`#sheet.open [data-act=jrSave][data-id="${CSS.escape(l.id)}"]`)) closeSheet(); }, html, `${labelOf(l)} ${md(l.date)} ${st} 취소 · 다시 ${BADGE[prev.status]?.[0] || prev.status}${res.renew ? ' · 새 등록분 시작도 취소' : ''}`);
  }
  if (d.gabs !== undefined) {
    const l = S.lessons.find(x => x.id === $('shBody').dataset.lesson), g = grp(l.gid), p = gPeople(g)[+d.gabs];
    const seq = RL.gHow(S, g, p, l.date) === 'cut' ? ['', 'cut', 'mk'] : ['', 'mk'], now = L.gAbs(p, l.date);   // 새 규칙이면: 1회 차감 → 예외로 보강 → 참석
    L.setGAbs(S, g, p, l, seq[(seq.indexOf(now) + 1) % seq.length]); b.className = L.gAbs(p, l.date) ? 'on' : ''; b.innerHTML = gAbT(p, l.date); return save();
  }
  if (d.jtag) { if (Date.now() - jrAt < 500) return; b.setAttribute('aria-pressed', b.classList.toggle('on')); return; }   // 진행을 빠르게 두 번 눌러 잘못 골라지지 않게
  if (d.gwho !== undefined) { b.setAttribute('aria-pressed', b.classList.toggle('on')); return; }
  if (d.gcame !== undefined) { const o = b.getAttribute('aria-pressed') !== 'true', x = b.querySelector('.r .b'), l = S.lessons.find(x => x.id === $('shBody').dataset.lesson); b.setAttribute('aria-pressed', o); x.className = 'b ' + (o ? 'ok' : 'plan'); x.textContent = o ? '왔어요' : '안 왔어요'; return gmTxt(l?.status === 'ok'); }
  if (d.rdisc !== undefined || d.pick) { b.classList.toggle('on'); if (d.rdisc !== undefined) rFill(); return; }
  const a = d.act; if (!a) return;
  const lid = d.id && S.lessons.find(x => x.id === d.id);
  switch (a) {
    case 'startEmpty': S = { ...blank(), products: defaultProducts(), venue: { name: '내 테니스장', lesson: '' } }; tab = 'members'; save(); render(); return openRule();
    case 'allOk': closeSheet(); return markMany(S.lessons.filter(l => l.date === curDate && l.status === 'plan' && shown(l) && !L.isGm(l)), 'ok', undefined, 'all');   // 그룹 보강은 온 사람을 확인해야 해서 빼고
    case 'unlockL': {                               // 두 번 눌러야 잠금이 풀린다 (레슨 삭제와 같은 방식)
      if (!d.sure) { b.dataset.sure = Date.now(); b.textContent = '한 번 더 누르면 고칠 수 있어요'; return; }
      if (Date.now() - +d.sure < 600) return;      // 빠른 두 번 누름(더블탭) 한 번으로는 풀리지 않게
      return openLesson(d.id, true);
    }
    case 'offL': return openOff(d.id);
    case 'tmOpen': return openTeam(d.id, d.mv);
    case 'tmOk': return tmOk(d.id);
    case 'tmOff': return openTeamOff(d.id);
    case 'tmOffDo': {
      const ls = tmPlan(d.id), M = d.st === 'miss' ? new Map(ls.map(l => [l, rlOf(l)])) : new Map(), cut = [];
      for (const [l, q] of M) if (q?.over) { const x = await askOver(q.over, labelOf(l), q.by); if (!x || !S.lessons.includes(l) || l.status !== 'plan') return; if (x === 'cut') cut.push(l); else q.x = 1; }
      closeSheet(); return markMany(ls.filter(l => S.lessons.includes(l) && l.status === 'plan'), d.st, d.why, 'team', M, cut);
    }
    case 'tmMove': return tmMove(d.id);
    case 'tmSplit': { const m = mem(d.id); return m && T.isPair(m) ? openSplit(m) : openMember(d.id); }
    case 'tmSplitGo': { const m = mem(d.id); return m && T.isPair(m) ? splitGo(m, +d.n) : closeSheet(); }
    case 'tmAdd': return openMate(mem(d.id));
    case 'tmAddGo': { const m = mem(d.id); return m && !isEnd(m) ? mateGo(m) : closeSheet(); }
    case 'tmLeave': case 'tmUnsplit': {
      if (!d.sure) { b.dataset.sure = Date.now(); b.textContent = '한 번 더 눌러 주세요'; return; } if (Date.now() - +d.sure < 600) return; const m = mem(d.id); if (!m) return closeSheet();
      if (a === 'tmUnsplit') { if (tmBack(m) !== false) toast('나누기를 되돌렸어요'); return; }
      T.leave(S, m); save(); render(); openMember(m.id); return toast(`${m.name}님을 팀에서 뺐어요 · 레슨과 횟수는 그대로예요. 시간이 바뀌면 고정 시간을 고쳐 주세요`);
    }
    case 'moreL': return openLessonMore(d.id);
    case 'backL': return openLesson(d.id, unlockedId === d.id);
    case 'todoOpen': return openTodo();
    case 'dayMore': return openDayMore();
    case 'rainMenu': {
      const ls = S.lessons.filter(l => l.date === curDate && l.status === 'plan' && shown(l)).sort((x, y) => x.time.localeCompare(y.time));
      return openSheet('날씨·코치 휴강', `<label>휴강할 레슨</label><div class="chips">${T.packs(S, ls).map(p => `<button data-pick="${esc(p.map(l => l.id).join(','))}" class="on">${esc(p[0].time)} ${esc(packName(p))}</button>`).join('')}</div>
      <label>사유</label><div class="chips">${REASONS_OFF.map(([r]) => `<button data-act="rainDo" data-why="${r}">${r}</button>`).join('')}</div>`);
    }
    case 'rainDo': { const ids = [...document.querySelectorAll('[data-pick].on')].flatMap(x => x.dataset.pick.split(',')); closeSheet(); return markMany(S.lessons.filter(l => ids.includes(l.id)), 'off', d.why, 'rain'); }
    case 'addLesson': return openAddLesson(d.id);
    case 'saveAdd': {
      const m = mem($('alM').value), date = $('alD').value, time = $('alT').value, dur = +$('alDur').value || 30, mk = $('alK').value === 'makeup'; if (!m || !date || !time) return;
      if (!await preOk(m, date, '그래도 추가') || !S.members.includes(m)) return;
      if (!await waitOk(date, time, dur, m.id, '그래도 추가') || !S.members.includes(m)) return;
      const ref = mk ? pendingMakeups().find(x => x.mid === m.id) : null;
      const l = { id: uid('l'), mid: m.id, date, time, dur, status: 'plan', kind: mk ? 'makeup' : 'extra' };
      if (ref && RL.lateMk(ref, date)) { if (!await askOver('day', labelOf(ref), ref.mr.by, true) || !S.lessons.includes(ref) || !L.needMk(S, ref)) return; RL.mark(ref, { by: ref.mr.by }, { x: 1 }); }
      if (ref) { l.ref = ref.id; ref.mkId = l.id; ofBook(ref); }
      S.lessons.push(l); save(); closeSheet(); curDate = date; render(); return toast(`${m.name} ${md(date)} ${time} 추가${ref ? ` · ${md(ref.date)}분 보강` : ''}`);
    }
    case 'makeMk': {
      const date = $('mkDate').value, time = $('mkTime').value, dur = +$('mkDur').value || 30, all = $('mkAll')?.checked ? T.packOf(S, lid).filter(x => x !== lid && L.needMk(S, x)) : []; if (!date || !time) return;
      if (!await preOk(mem(lid.mid), date, '그래도 잡기') || !S.lessons.includes(lid)) return;
      if (!await waitOk(date, time, dur, lid.mid, '그래도 잡기') || !S.lessons.includes(lid) || !L.needMk(S, lid)) return;
      const exs = []; for (const x of [lid, ...all]) if (RL.lateMk(x, date)) {   // 기한 뒤의 날짜
        const a = await askOver('day', labelOf(x), x.mr.by, all.length > 0); if (!a || !S.lessons.includes(x) || !L.needMk(S, x)) return; if (a === 'cut') return rlCut(x); exs.push(x);
      }
      if ([lid, ...exs].some(x => !S.lessons.includes(x) || !L.needMk(S, x))) return;
      for (const x of exs) RL.mark(x, { by: x.mr.by }, { x: 1 });   // 모두 답한 뒤에 한꺼번에
      const nl = { id: uid('l'), mid: lid.mid, date, time, dur, status: 'plan', kind: 'makeup', ref: lid.id };
      S.lessons.push(nl); lid.mkId = nl.id; ofBook(lid);
      const also = all.filter(x => S.lessons.includes(x) && L.needMk(S, x)); for (const x of also) { const y = { id: uid('l'), mid: x.mid, date, time, dur, status: 'plan', kind: 'makeup', ref: x.id }; S.lessons.push(y); x.mkId = y.id; ofBook(x); }
      save(); closeSheet(); render(); return toast(`${also.length ? packName([lid, ...also]) + ' ' : ''}보강 ${md(date)} ${time} 잡았어요${lid.of && RL.payDay(S, mem(lid.mid), todayNow()) ? ` · 다음 결제일 ${md(RL.payDay(S, mem(lid.mid), todayNow()))}` : ''}`);
    }
    case 'ruleOpen': return openRule();
    case 'ruleNo': if (RL.offOn(S)) S.ruleNo3 = true; else if (RL.ruleOf(S)) S.ruleNo2 = true, S.ruleNo3 = true; else S.ruleNo = true; save(); closeSheet(); render(); return toast('더보기 → 업장 정보에서 언제든 켤 수 있어요');
    case 'ruleSave': {
      const on = RL.gfOn(S); if (!(+$('ruGN').value >= 1)) { toast('보강 최소 인원은 1명 이상으로 적어 주세요'); return $('ruGN').focus(); } for (const id of ['ruN', 'ruP', 'ruL', 'ruW', 'ruGN']) if (!/^\d{1,2}$/.test($(id).value.trim())) { toast('숫자로 적어 주세요'); return $(id).focus(); }
      RL.setRule(S, { mk: $('ruN').value, pre: $('ruP').value, last: $('ruL').value, wd: $('ruW').value, gn: $('ruGN').value, gmk: $('ruG').value, txt: $('ruT').value, gtxt: $('ruGT').value }); delete S.ruleNo; delete S.ruleNo2; delete S.ruleNo3; mvDue = true;
      save(); closeSheet(); render(); return toast(on ? '휴강 규칙을 고쳤어요' : '휴강 규칙을 시작했어요. 지금 회원은 다음에 결제한 회차부터 적용돼요');
    }
    case 'gfW': {
      if (!lid?.gf || lid.gf.done || lid.status !== 'off') return; const old = lid.gf.a[d.k]; RL.setGWant(lid, d.k, old?.w === d.w ? '' : d.w, 'c'); delete gfPick[d.k]; save(); render(); return openGoff(lid, true);
    }
    case 'gfGo': return gfGo(lid);
    case 'gfUndo': {
      const k = lid && RL.goffLock(S, lid); if (k) return toast(GF_LOCK[k]); if (!d.sure) { b.dataset.sure = 1; b.textContent = '한 번 더 누르면 취소'; return; }
      if (!RL.goffUndo(S, lid)) return; save(); render(); openGoff(lid); return toast('정한 것을 취소했어요. 횟수도 정하기 전으로 돌아갔어요');
    }
    case 'gfBack': {
      const k = lid && RL.goffLock(S, lid); if (k) return toast(GF_LOCK[k]); if (!d.sure) { b.dataset.sure = 1; b.textContent = '한 번 더 누르면 예정으로'; return; }
      if (!setStatus(lid, 'plan')) return; save(); closeSheet(); render(); return toast(`${labelOf(lid)} ${md(lid.date)} 다시 예정이에요. 받은 답은 지워졌어요`);
    }
    case 'gfMsg': return lid?.gf && openSheet('카톡 문구', `<p class="meta hi" style="margin-top:0">반 단톡방이나 반원분께 보내세요. 앱이 보내지는 않아요.</p><textarea id="msgTxt" rows="7">${esc(goffMsg(lid))}</textarea><button class="btn pri w" style="margin-top:10px" data-act="gfCopy">복사하기</button>`, { act: 'backL', id: lid.id });
    case 'gfCopy': return navigator.clipboard?.writeText($('msgTxt').value).then(() => toast('복사했어요'), () => { $('msgTxt').select(); toast('길게 눌러 복사해 주세요'); });
    case 'gzOn': case 'gzOff': {
      const g = grp(d.g), i = +d.i, p = g?.people[i]; if (!p || !lid) return; const on = d.act === 'gzOn'; if (!d.sure) { b.dataset.sure = 1; b.textContent = on ? '한 번 더 누르면 돌려드림' : '한 번 더 누르면 취소'; return; }
      if (!RL.setGz(S, lid, L.gPid(g, p), on ? todayNow() : '')) return; save(); render(); openGP(g, i); return toast(on ? `${p.name}님께 돌려드린 것으로 적었어요. 정산 금액에는 들어가지 않아요` : '돌려드림을 취소했어요');
    }
    case 'askOpen': openAsks(); return askLoad(true);
    case 'askOne': return openAsk(d.id);
    case 'askSt': {
      const a = (S.asks || []).find(x => x.id === d.id), old = a?.st, memo = $('akMemo')?.value; if (!a) return openAsks(); if (memo != null && memo !== $('akMemo').defaultValue) AK.setAskMemo(S, a.id, memo);
      if (!AK.setAsk(S, a.id, d.k)) { save(); return openAsk(a.id); } save(); render(); openAsk(a.id);
      return toast(`${a.name}님 상담: ${AK.ASK_ST[d.k]}`, old === 'cancel' ? null : () => { const x = (S.asks || []).find(y => y.id === d.id); if (x?.st !== d.k || !AK.setAsk(S, d.id, old)) return false; save(); render(); askFill(); }, null, `${a.name}님 상담 상태를 바꾼 것`);
    }
    case 'askMemo': if (AK.setAskMemo(S, d.id, $('akMemo').value)) { save(); openAsk(d.id); toast('메모를 저장했어요'); } else toast('바뀐 것이 없어요'); return;
    case 'askReg': { const a = (S.asks || []).find(x => x.id === d.id), w = a && askP(a); if (!a) return; openMember(null); $('fName').value = w?.p.name || a.name; $('fPhone').value = w?.p.phone || ''; return; }
    case 'ofW': {
      if (!lid?.of || lid.status !== 'off') return; if (L.mkOf(S, lid)) return toast('이미 보강을 잡았어요');
      const old = lid.of; RL.setWant(lid, d.w === 'y' ? 'y' : 'n', 'c'); save(); render(); offFill(); const st = RL.offState(S, lid, todayNow());
      return toast(`${labelOf(lid)} ${d.w === 'y' ? '보강 원해요' : '미뤄도 돼요'}로 적었어요${st === 'want' ? '. 보강 날짜를 정해 주세요' : ''}`, () => { if (!S.lessons.includes(lid) || lid.status !== 'off') return false; lid.of = { ...old, wt: Date.now() }; save(); render(); offFill(); }, null, '답을 되돌렸어요');
    }
    case 'rlCut': return lid && rlCut(lid);
    case 'mvFree': {                                  // 회원 사정 시간 변경을 잘못 고른 것
      if (!lid?.mr?.mv) return; const mr = lid.mr, m = mem(lid.mid);
      if (mr.mv > 1 || mr.u) lid.mr = { ...mr, mv: mr.mv - 1 }; else delete lid.mr;
      save(); render(); openLesson(lid.id, unlockedId === lid.id);
      return toast(`${m?.name || ''} 시간 변경의 보강 1회 사용을 취소했어요`, () => { if (!S.lessons.includes(lid)) return false; lid.mr = mr; save(); render(); }, null, '취소한 것을 되돌렸어요');
    }
    case 'rlEx': if (!lid?.mr || lid.status !== 'miss' || !L.needMk(S, lid)) return; RL.mark(lid, { by: lid.mr.by }, { x: 1 }); save(); render(); openLesson(lid.id, unlockedId === lid.id); return toast('예외로 보강하기로 했어요. 날짜를 정해 주세요');
    case 'skipMk': lid.mkSkip = true; save(); closeSheet(); render(); return toast('보강 목록에서 뺐어요');
    case 'moveL': {
      if (!lid) return;
      if (L.isLocked(lid, todayNow()) && unlockedId !== lid.id) return toast('지난 기록은 "지난 기록 고치기"를 누른 뒤 옮길 수 있어요');
      const date = $('mvDate').value, time = $('mvTime').value, dur = +$('mvDur').value || 30; if (!date || !time) return;
      const mm = lid.mid && mem(lid.mid);
      if (mm && !HELD.includes(lid.status) && L.inCur(mm, lid) && (!await preOk(mm, date, '그래도 옮기기') || !S.lessons.includes(lid))) return;
      const rl = $('mvMk')?.checked ? rlOf(lid) : null, ov = rl && (rl.over || (rl.by && date > rl.by ? 'day' : ''));
      if (!await waitOk(date, time, dur, lid.mid, '그래도 바꾸기', lid.id) || !S.lessons.includes(lid)) return;
      const ex = ov ? await askOver(ov, labelOf(lid), rl.by) : ''; if (ov && (!ex || !S.lessons.includes(lid) || lid.status !== 'plan')) return;
      if (ex === 'cut') { const u = cutL(lid); if (!u) return; save(); closeSheet(); render(); return cutToast(lid, u); }
      const r = L.moveLesson(S, lid, date, time, { dur, via: unlockedId === lid.id ? 'fix' : undefined });
      if (r.err === 'same') return toast('날짜, 시간, 길이가 그대로예요');
      if (r.err === 'boundary') return toast('차감된 레슨은 등록분 경계를 넘어 옮길 수 없어요. 먼저 "예정으로 되돌리기" 하세요');
      if (rl && r.moved) RL.mark(lid, rl, { mv: 1, x: ex === 'x' });
      unlockedId = null; save(); closeSheet(); render(); return toast(r.moved ? `${md(r.from.date)} ${r.from.time} → ${md(date)} ${time}${r.fu ? ` · ${dur}분` : ''}` : `${md(date)} ${time} · ${r.fu}분 → ${dur}분`);
    }
    case 'delL': {
      if (!lid) return;
      if (L.isLocked(lid, todayNow()) && unlockedId !== lid.id) return toast('지난 기록은 "지난 기록 고치기"를 누른 뒤 지울 수 있어요');
      if (lid.gf?.done) return toast('정한 휴강이에요. 레슨 창에서 "정한 것 취소"를 먼저 눌러 주세요');
      if (!d.sure) { b.dataset.sure = 1; b.textContent = '한 번 더 누르면 삭제'; return; }
      // Z1: 지난 등록분의 차감 레슨이면 한 번 더 확인 (자동 시작한 날의 pre 레슨처럼 잠기지 않은 경우 포함)
      const dw = L.delWarns(S, lid);
      if (dw.length) {
        const r = await ask(dw.map(w => w.msg), { okLabel: '그래도 삭제', fixLabel: '회원 정보 열기' });
        if (r !== 'ok') { delete b.dataset.sure; b.textContent = '레슨 삭제'; }   // W2: 취소하면 버튼을 처음 상태로
        if (r === 'fix') return openMember(lid.mid);
        if (r !== 'ok' || !S.lessons.includes(lid)) return;
      }
      const i = L.deleteLesson(S, lid, { via: unlockedId === lid.id ? 'fix' : undefined }); if (i < 0) return;
      let sk = null, skD = []; if (lid.slotId) { const s = S.slots.find(x => x.id === lid.slotId); if (s) { sk = s; skD = [lid.date, lid.moved?.date].filter(x => x && !(s.skip || []).includes(x)); s.skip = [...(s.skip || []), ...skD]; } }
      unlockedId = null; save(); closeSheet(); render();
      return toast('레슨을 지웠어요', () => { L.undeleteLesson(S, lid, i); if (sk) sk.skip = (sk.skip || []).filter(x => !skD.includes(x)); save(); render(); }, null, `${labelOf(lid)} ${md(lid.date)} 레슨 삭제 취소 (레슨 다시 살림)`);
    }
    case 'msgFor': { const m = mem(lid.mid); return showText('메시지', msgText(lid.status === 'off' ? (lid.why === '공휴일' ? 'hol' : ['코치', '코치사정', '코트보수', '휴가'].includes(lid.why) ? 'coach' : 'rain') : lid.status === 'miss' ? 'makeup' : lid.status === 'noshow' ? (lid.why === '회원' ? 'cut' : 'noshow') : 'remind', m, lid)); }
    case 'addMember': return openMember(null);
    case 'saveMember': {
      let m = d.id ? mem(d.id) : null; const plan = $('fPlan').value, nw = m ? 1 : fN(), who = m ? [] : [...Array(nw)].map((_, i) => whoRead(i)), solo = nw === 1;
      for (let i = 0; i < nw; i++) if (!$('fName' + (i || '')).value.trim()) { if (nw > 1) toast(`${WHO[i]} 이름을 적어 주세요`); return $('fName' + (i || '')).focus(); }
      const name = $('fName').value.trim();
      const J = $('jAgree') ? solo ? readJoin() : { ...readLv(), agree: $('jAgree').checked, at: TODAY } : null;
      for (let i = 0; i < who.length; i++) if (!who[i].phone) { toast(solo ? '연락처를 입력해 주세요' : `${WHO[i]} 연락처를 적어 주세요`); return $('fPhone' + (i || '')).focus(); }
      if (new Set(who.map(x => x.name)).size < who.length) { toast('이름이 같은 분이 있어요. 구분되게 적어 주세요'); return $('fName1').focus(); }
      if (!m && J && !J.agree) { toast('개인정보 수집·이용 동의가 필요해요'); return $('jAgree').focus(); }
      const agP = solo && !!$('fAgP')?.checked, agA = solo && !!$('fAgA')?.checked;
      if (agP !== agA && !(m && AG.agreed(m))) { toast('1번과 2번에 모두 동의하셨을 때만 적을 수 있어요'); return $(agP ? 'fAgA' : 'fAgP').focus(); }
      if (agP && agA && m?.again?.off && ($('fAgD')?.value || todayNow()) < m.again.off) { toast(`${dayK(m.again.off)}에 그만 받겠다고 하셨어요. 그 뒤에 다시 동의받은 날을 적어 주세요`); return $('fAgD').focus(); }
      const st1 = $('fSince')?.value, rows = m ? [] : fSlots();
      if ($('fSince') && !st1 && (!m || m.since)) { toast('시작일을 적어 주세요'); return $('fSince').focus(); }
      if (st1 && st1 !== m?.since && (st1 < '2000-01-01' || st1 > addDays(TODAY, 366))) { toast('시작일 연도를 확인해 주세요. 1년 뒤까지 정할 수 있어요'); return $('fSince').focus(); }
      if (rows.some(r => !r.time)) return toast('레슨 시간을 적어 주세요');
      if (rows.some((r, i) => rows.some((x, j) => j > i && x.day === r.day && minT(r.time) < minT(x.time) + x.dur && minT(x.time) < minT(r.time) + r.dur))) return toast('넣으신 요일·시간끼리 겹쳐요');
      const isNew = !m, resince = m && st1 && st1 !== m.since && $('fRest').value !== '종료';
      if (resince && !L.sinceOk(S, m, st1)) { toast('이미 진행한 레슨이 있어 그 날짜로는 바꿀 수 없어요. 남은 횟수가 달라지기 때문이에요'); return $('fSince').focus(); }
      if (!await clashOk(isNew ? rows : resince ? S.slots.filter(s => s.mid === m.id) : [], st1, m?.id) || (!isNew && !S.members.includes(m))) return;
      if (resince) {
        const off = S.lessons.filter(l => l.mid === m.id && l.status === 'plan' && L.inCur(m, l) && l.date < st1), old = off.filter(l => l.date < TODAY).length, own = off.filter(l => l.date >= TODAY && (!l.slotId || l.moved)).length;
        if (old + own && (await ask([[old ? `아직 처리하지 않은 지난 레슨 ${old}건` : '', own ? `따로 잡은 레슨 ${own}건` : ''].filter(Boolean).join('과 ') + '이 새 시작일보다 앞이에요.', '그 레슨은 나중에 진행해도 남은 횟수에서 안 빠져요.'], { okLabel: '그래도 바꾸기', title: '시작일보다 앞선 레슨이 있어요' }) !== 'ok' || !S.members.includes(m))) return;
      }
      if (!m) { m = { id: uid('m'), base: 0, since: st1 || TODAY, begin: st1 || TODAY, notes: [], total: planOf(plan)?.c || 4 }; S.members.push(m); }
      const was = m.rest, back = !isNew && was === '종료' && $('fRest').value !== '종료' ? { rest: $('fRest').value } : null;   // 종료 → 활동: 요일·시간을 확인하고 레슨을 다시 만든다
      Object.assign(m, { name, type: $('fType').value, rest: back ? was : $('fRest')?.value || '', phone: $('fPhone').value.trim(), memo: $('fMemo').value.trim(), plan });
      if (J) m.join = { ...(m.join || {}), ...J, at: m.join?.at || J.at };
      AG.setEnd(S, m, was, $('fEnd')?.value, todayNow()); const wasAg = AG.agreed(m); if ($('fAgP') && solo) AG.setAgree(m, agP && agA, todayNow(), $('fAgD')?.value);
      // 남은 횟수를 바꾸는 조정은 기록과 함께 (logic.js)
      if ($('fTotal')) L.setTotal(S, m, $('fTotal').value);
      if ($('fBase')) L.setUsed(S, m, $('fBase').value);
      if (isEnd(m)) L.removeLessons(S, l => l.mid === m.id && l.status === 'plan' && l.date > TODAY, 'end');
      let early = 0, made = 0;
      if (resince && !isEnd(m)) { L.setSince(S, m, st1); early = refitSlots(m); }
      const team = [m]; if (nw > 1) { m.team = T.teamId(m); for (const x of who.slice(1)) { const y = { ...m, id: uid('m'), name: x.name, phone: x.phone, notes: [], join: { ...J, career: x.career, level: x.level } }; S.members.push(y); team.push(y); } }
      if (isNew && rows.length) { for (const y of team) for (const r of rows) S.slots.push({ id: uid('s'), mid: y.id, ...r }); slotAdded(); made = S.lessons.filter(l => l.mid === m.id).length; }
      const st = L.staleOf(S, m.id).length;
      save(); render(); if (back) { openBack(m, back.rest); return toast(`저장했어요 · 요일과 시간을 확인하고 "이어가기"를 눌러 주세요${AG.agreed(m) !== wasAg ? '. 동의 처리 결과는 챙길 일에서 알려 주세요' : ''}`); }
      if (AG.agreed(m) !== wasAg) { agTell(m.id); return toast('저장했어요 · 처리 결과를 14일 안에 알려 주세요'); }
      openMember(m.id); return toast(st ? `저장했어요 · 처리 안 한 레슨 ${st}건은 이 화면에만 보여요` : isEnd(m) && was !== '종료' && !AG.agreed(m) && !m.again ? '저장했어요 · ⋯ → 회원 정보 수정에서 재등록 안내를 받으실지 적어 둘 수 있어요' : isNew && rows.length ? `저장했어요 · ${startTxt(rows, st1).split(' · ')[0]}${made ? ` · 레슨 ${made}건` : ' · 그달이 되면 레슨이 생겨요'}` : resince ? `시작일을 ${dayK(st1)}로 바꿨어요${early ? ` · 그 전에 따로 잡은 레슨 ${early}건은 그대로예요 (이번 등록분에서 안 빠져요)` : ''}` : '저장했어요');
    }
    case 'fSlotAdd': { const l = fSlots().at(-1), x = document.querySelector('#fSlots .fsl:last-child [data-fs=time]').value; $('fSlots').insertAdjacentHTML('beforeend', fSlotRow(null, l?.dur || (+document.querySelector('#fSlots .fsl:last-child [data-fs=dur]')?.value || 30), x)); return fPrev(); }
    case 'addSlot': { const m = mem(d.id), s = { id: uid('s'), mid: d.id, day: +$('slDay').value, time: $('slTime').value, dur: +$('slDur').value || 30 }; if (!s.time || !await clashOk([s], m.since) || !S.members.includes(m)) return; const sk = skipDone(s); S.slots.push(s); slotAdded(s); save(); render(); openMember(d.id); return toast(`${DAYS[s.day]} ${s.time} 고정 추가 · ${sk ? '오늘 레슨은 이미 있어서 다음 주부터 생겨요' : '레슨 자동 생성'}`); }
    case 'delSlot': { const s = S.slots.find(x => x.id === d.id); if (!d.sure) { b.dataset.sure = 1; b.textContent = '삭제?'; return; } S.slots = S.slots.filter(x => x !== s); slotRemoved(s); if (s.gid) gFirst(grp(s.gid)); save(); render(); if (s.gid) openGForm(grp(s.gid)); else openMember(s.mid); return toast('고정 시간을 지웠어요'); }
    case 'renew': {
      // 남은 0 이하: 지금 새 등록분 시작. 쓰지 않은 선결제가 있으면 그 결제로 시작 (결제를 두 번 기록하지 않음), 넘겨 쓴 횟수는 정산 (logic.js startRenew)
      // 남은 1회 이상(3차 결정 1): 지금 등록분은 그대로 끝까지 차감하고, 이 결제는 "다음 등록분 결제"(선결제)로 기록.
      //   지금 등록분을 다 쓴 다음 레슨을 진행하면 새 등록분이 자동으로 시작되고 그 레슨에 결제 표시가 붙는다 (logic.js processLesson)
      const m = mem(d.id); if (!m) return;
      // 2초 안에 다시 누르면 무시 (처리 코드 logic.js에서도 한 번 더 막음). 되돌리기 토스트가 떠 있으면 덮지 않음
      if (L.payBlocked(m)) { if (!undo) toast('방금 처리했어요'); return; }
      const today = todayNow(), lr = leftRaw(m), early = lr >= 1;
      const src = $('rSrc')?.value, usePre = lr <= 0 && src !== 'new' && L.openPrepays(S, m).length > 0, un = !usePre && !early && $('rHow').value === 'later', how = un ? '미지정' : $('rHow').value, planK = $('rPlan').value, day = $('rDate').value;
      if (!usePre && !un && (!day || day > today)) { toast(day ? '실제 결제일은 오늘까지만 고를 수 있어요' : '실제 결제일을 골라 주세요'); return $('rDate').focus(); }
      const ds = rDisc(), rAmt = $('rAmt') ? gpNum('rAmt') : rCalc(m, planK, ds); if (!usePre && rAmt == null) { toast('금액을 숫자로 적어 주세요'); return $('rAmt').focus(); }
      if (early) {
        const p = planOf(planK); if (!p) return;
        const amt = rAmt;
        const open = L.openPrepays(S, m);
        const why = [];
        if (open.length) why.push(`${m.name}님은 이미 ${md(open[0].date)} 다음 등록분 결제(선결제)가 있어요.`);
        else if (L.samePayToday(S, m, day, true)) why.push(`${m.name}님은 ${day === today ? '오늘' : dayK(day)} 이미 선결제 기록이 있어요.`);
        if (why.length && await ask([...why, '결제를 한 번 더 기록할까요?'], { okLabel: '한 번 더 기록' }) !== 'ok') return;
        const prevDue = m.due, prevOn = m.dueOn;
        const pay = L.recordPrepay(S, m, { plan: p.k, how, amt, disc: ds.map(x => x.n).join('+'), c: p.c, today, paid: day });
        if (!pay) return;
        m.due = false; save(); render(); openMember(m.id);
        return toast(`${m.name} 다음 등록분 결제 기록 · ${won(amt)} · 남은 ${lr}회 다 쓰면 다음 레슨부터 새 등록분${shareOf(amt) ? ` · 💰 내 수입 +${won(shareOf(amt))}` : ''}`,
          () => { if (!L.undoPrepay(S, pay)) { toast('이미 새 등록분에 쓴 결제라 여기서 되돌릴 수 없어요'); return false; } m.due = prevDue; if (prevOn) m.dueOn = prevOn; save(); render(); if ($('sheet').classList.contains('open')) openMember(m.id); },
          null, `${m.name} 다음 등록분 결제 기록 취소 · 결제 기록 지움`);
      }
      // 안 쓴 선결제가 있으면 기본은 그 선결제로 시작, "새로 결제 받기"를 고르면 새 결제
      const prepay = src === 'new' ? undefined : L.openPrepays(S, m)[0];
      if (!prepay && !un && L.samePayToday(S, m, day, false) && await ask([`${m.name}님은 ${day === today ? '오늘' : dayK(day)} 이미 재등록 결제 기록이 있어요.`, '결제를 한 번 더 기록할까요?'], { okLabel: '한 번 더 기록' }) !== 'ok') return;
      let p = prepay ? (planOf(prepay.plan) || planOf(planK)) : planOf(planK); if (!p) return; if (prepay) p = { ...p, c: L.prepayC(prepay, p) };
      const amt = prepay ? +prepay.amt || 0 : rAmt;
      const tok = L.startRenew(S, m, { p, how, amt, disc: prepay ? undefined : ds.map(x => x.n).join('+'), today, prepay, paid: un ? undefined : day, un, dueOn: un && day ? day : undefined });
      if (!tok) return;
      save(); render(); openMember(m.id);
      const earn = !prepay && !un && shareOf(amt) ? ` · 💰 내 수입 +${won(shareOf(amt))}` : '';
      return toast(`${m.name} ${p.n} 시작${prepay ? ' (선결제)' : ' · ' + won(amt) + (un ? ' 결제 예정' : '')}${tok.carry ? ` · 초과 ${tok.carry}회 정산 · 남은 ${leftRaw(m)}/${m.total}` : ''}${earn}`,
        () => { L.undoRenew(S, tok); save(); render(); if ($('sheet').classList.contains('open')) openMember(m.id); }, null, `${m.name} 재등록 취소${tok.carry ? ` · 초과 ${tok.carry}회 정산도 취소` : ''}${tok.newPay ? ' · 결제 기록 지움' : ' · 선결제는 남김'}`);
    }
    case 'payNext': {
      const m = mem(d.id); if (!m) return;
      // 2초 안에 다시 누르면 무시 (처리 코드 logic.js에서도 한 번 더 막음). 되돌리기 토스트가 떠 있으면 덮지 않음
      if (L.payBlocked(m)) { if (!undo) toast('방금 처리했어요'); return; }
      // Z2: 남은 1회 이상이면 이 버튼(현재 상품 정가)으로는 기록하지 않음. 갱신 안 된 시트에 버튼이 남아 있어도 여기서 막는다
      // W1: 되돌리기 토스트가 떠 있으면 덮지 않는다 (다시 그린 회원 시트에 맞는 버튼이 보임)
      if (!L.payNextAllowed(S, m)) { openMember(m.id); if (!undo) toast('남은 횟수가 있어요. "결제 기록 (다음 등록분)"에서 상품·할인·결제 방법을 골라 기록해 주세요'); return; }
      const how = $('pHow')?.value || '미지정';
      if (L.samePayToday(S, m, todayNow(), true) && await ask([`${m.name}님은 오늘 이미 선결제 기록이 있어요.`, '선결제를 한 번 더 기록할까요?'], { okLabel: '한 번 더 기록' }) !== 'ok') return;
      const p = planOf(m.plan), prevDue = m.due, prevOn = m.dueOn;
      const pay = L.recordPrepay(S, m, { plan: m.plan, how, amt: priceOf(p, m), c: p?.c, today: todayNow() });
      if (!pay) return;
      m.due = false; save(); render(); openMember(m.id);
      return toast(`다음 등록분 결제를 기록했어요${shareOf(pay.amt) ? ` · 💰 내 수입 +${won(shareOf(pay.amt))}` : ''}`,
        () => { if (!L.undoPrepay(S, pay)) { toast('이미 새 등록분에 쓴 선결제라 되돌릴 수 없어요'); return false; } m.due = prevDue; if (prevOn) m.dueOn = prevOn; save(); render(); if ($('sheet').classList.contains('open')) openMember(m.id); },
        null, `${m.name} 선결제 기록 취소 · 결제 기록 지움`);
    }
    case 'clipClear': if (!clipBusy) { clipReset(); clipFill(); } return;
    case 'clipPlay': return clipPlay();
    case 'clipShow': return clipShow(b);
    case 'clipDel': return clipDel(d.id, d.p);
    case 'holOpen': openSheet('공휴일 레슨 확인', `<div id="holList">${holListHtml()}</div>`); mvLoad(); return ansLoad(true);
    case 'holGo': case 'holOff': case 'holAsk': case 'holFix': return holDo(d.act, d.d, d.id);
    case 'holMsg': return showText('카톡으로 보낼 문구', holMsg(d.d));
    case 'hdAdd': {
      const day = $('hdD').value, n = $('hdN').value.trim() || '쉬는 날'; if (!day || day < todayNow()) return toast('오늘이나 그 뒤 날짜를 골라 주세요');
      S.hdays = [...(S.hdays || []).filter(h => h.d !== day), { d: day, n: n.slice(0, 20) }].sort((a, b) => a.d < b.d ? -1 : 1); save(); render(); return toast('쉬는 날을 추가했어요');
    }
    case 'hdDel': {
      const ep = EP.take(), ls = () => HOL.LIST[d.d] ? [] : S.lessons.filter(l => l.date === d.d && HOL.markOf(l)), n = ls().filter(l => l.status === 'plan' && HOL.markOf(l) === 'ask').length;
      if (n && (await ask([`이날 레슨을 물어본 회원이 ${n}명 있어요. 지우면 회원 화면의 질문도 사라지고 레슨은 예정대로 남아요.`], { okLabel: '쉬는 날 지우기', title: '쉬는 날 지우기' }) !== 'ok' || !EP.ok(ep))) return;
      for (const l of ls()) delete l.hq;           // 코치 앱에서 안 보이는 질문이 회원 화면에 남지 않게
      S.hdays = (S.hdays || []).filter(h => h.d !== d.d); save(); render(); return toast('쉬는 날을 지웠어요');
    }
    case 'agOpen': return agOpen();
    case 'agAsk': { const m = mem(d.id); return m && agAsk(m); }
    case 'agTell': return agTell(d.id);
    case 'agTel': { const v = $('agTel').value.trim(); if (v.replace(/\D/g, '').length < 8) { toast('전화번호를 확인해 주세요'); return $('agTel').focus(); } S.venue = { ...S.venue, tel: v }; save(); return agMsg(d.id); }
    case 'agMsg': return agMsg(d.id);
    case 'agKind': { const m = mem($('agTxt')?.dataset.mid); if (!m) return; $('agTxt').value = AG.text(d.k, S, m, d.n); document.querySelectorAll('[data-act=agKind]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); }); return; }
    case 'agCopy': { const x = $('agTxt'); try { await navigator.clipboard.writeText(x.value); toast(`복사했어요. 보낸 뒤 "${d.t || '연락했어요'}"를 눌러 주세요`); } catch (e2) { x.select(); toast('길게 눌러 복사해주세요'); } return; }
    case 'agTold': case 'agDone': case 'agSkip': case 'agStop': case 'agKeep': return agDo(a, d.id);
    case 'cmtOpen': cmtNew.clear(); openSheet('새 댓글', `<div id="cmtList">${cmtListHtml()}</div>`); cmtWatch(); return cmtLoad(true);
    case 'cmtGo': return cmtGo(d.id, d.k);
    case 'cmtWrite': cmtEdit(d.id, d.k); noteFill(true); return $('cmt-' + d.k)?.querySelector('textarea')?.focus();
    case 'cmtStop': cmtDraft.delete(d.id + '|' + d.k); return noteFill(true);
    case 'cmtSend': return cmtSend(d.id, d.k);
    case 'cmtDel': return cmtDel(d.id);
    case 'notePin': return notePin(d.id, +d.i, d.k);
    case 'pyOpen': case 'pyGot': { const p = S.payments.find(x => x.id === d.id); return p ? openPay(p, { got: d.act === 'pyGot' }) : toast('그사이 지워진 결제예요'); }
    case 'oldEnd': oldEnd = !oldEnd; return render();
    case 'pyAdd': return openPay(null, { mid: d.id });
    case 'pyBack': { const p = S.payments.find(x => x.id === d.id), g = p && pyGp(p); if (g) return openGP(...g); memTab = 'pay'; return openMember(d.id); }
    case 'pySave': return pySave(d.id);
    case 'pyDel': return pyDel(d.id);
    case 'dueSet': case 'dueOff': {
      const m = mem(d.id); if (!m) return; const was = [m.due, m.dueOn || ''], on = d.act === 'dueSet';
      if (!L.setDue(S, m, on, on ? $('dDate').value : '')) return toast('바뀐 것이 없어요'); save(); render(); openMember(m.id);
      return toast(on ? `결제 예정으로 표시했어요${m.dueOn ? ' · ' + dayK(m.dueOn) : ''}` : '결제 예정 표시를 지웠어요', () => { if (!L.setDue(S, m, ...was, { via: 'undo' })) return false; save(); render(); pyAgain({ mid: m.id }); });
    }
    case 'jrSave': return Date.now() - jrAt < 500 ? undefined : jrSave(d.id);
    case 'jrMore': { const t = jrTxt(), m = lid && mem(lid.mid); if (!m || Date.now() - jrAt < 500) return; openMember(m.id, 'note'); const x = $('nTxt'); x.value = t; x.dataset.d = lid.date; if (lid.date !== TODAY) document.querySelector('label[for=nTxt]').textContent = `${dayK(lid.date)} 노트`; return x.focus(); }
    case 'jrSet': S.jrOff = !S.jrOff; if (!S.jrOff) delete S.jrOff; save(); render(); return toast(S.jrOff ? '레슨일지 창을 껐어요' : '레슨일지 창을 켰어요');
    case 'noteDel': return noteDel(d.id, +d.i, d.k);
    case 'addNote': { const m = mem(d.id), t = $('nTxt').value.trim(), v = $('nVid').value.trim(); if (clipBusy) return; const hasClip = clip?.mid === m.id; if (!t && !v && !hasClip) return; if (v && !/^https:\/\//.test(v)) return toast('영상 링크는 https:// 로 시작해야 해요'); const day = $('nTxt').dataset.d || TODAY; if (hasClip) return clipSave(m.id, t, v, day); noteAdd(m, { d: day, t, v }); save(); openMember(m.id); return toast('노트를 저장했어요'); }
    case 'reqOpen': openSheet('레슨 변경 신청', `<div id="rqList">${reqListHtml()}</div>`); return reqLoad(true);
    case 'reqOk': return reqDo(d.id, true, d.i, '', false, d.m);
    case 'reqCut': return reqDo(d.id, true, null, '', false, 'cut');
    case 'reqNo': return reqDo(d.id, false, null, $('rt-' + d.id)?.value || '');
    case 'reqLate': return reqDo(d.id, true, null, '', true);
    case 'mvAgain': mvErr = ''; mvNoAt = 0; mvFill(); if (mvDue || mvLinks?.some(k => !k.on)) await mvPush(); return mvLoad(true);
    case 'mvMake': return mvMake(d.id);
    case 'mvReset': return mvDo(d.id, MV.resetPin, ['비밀번호를 초기화하면 같은 링크로 회원님이 새 비밀번호를 정해요.', '링크를 가진 다른 사람도 정할 수 있어요. 링크가 다른 사람에게 갔다면 초기화 대신 "새 링크"를 만들어 주세요.'], '비밀번호 초기화', '초기화했어요. 회원님이 같은 링크로 새 비밀번호를 정하면 돼요');
    case 'mvCut': return mvDo(d.id, MV.cutLink, ['링크를 끊으면 회원님이 더 이상 볼 수 없어요.', ...(cmtOn ? ['이 회원님과 주고받은 노트 댓글은 모두 지워지고 되돌릴 수 없어요.'] : []), '레슨 기록과 남은 횟수는 그대로예요. 다시 보여 주려면 새 링크를 만들어 보내면 돼요.'], '링크 끊기', '링크를 끊었어요');
    case 'memberCard': return showText('회원에게 보낼 문구', memberCard(mem(d.id)));
    case 'delMember': { if (!d.sure) { b.dataset.sure = 1; b.textContent = '한 번 더 누르면 삭제'; return; } const m = mem(d.id), cs = (m.notes || []).filter(n => n.c).map(n => n.c.p); T.remove(S, m); if (CLIP.ready(sb, user)) cs.forEach(p => CLIP.remove(sb, p).catch(() => { })); save(); closeSheet(); render(); return toast(`${m.name}님을 삭제했어요`); }
    case 'gmOpen': return openGMk(grp(d.g));
    case 'gmSave': return gmSave(grp(d.g));
    case 'gmGo': return lid && gmGo(lid);
    case 'rnSet': case 'rnMore': case 'rnEnd': {
      const m = mem(d.id), pop = !!d.pop; if (!m || !rnS(m) || (pop && Date.now() - rnAt < 500)) return;   // 창이 뜨자마자 이어서 눌린 것은 무시
      const done = () => pop ? openRn(rnPop.filter(id => id !== m.id)) : openMember(m.id);
      if (a === 'rnEnd') { if (await renLate(m)) return; const un = await endMember(m); if (!un) return; done(); return toast(`${m.name}님을 종료했어요`, un, null, `${m.name}님 종료 취소`); }
      const was = m.rn && JSON.parse(JSON.stringify(m.rn)), v = a === 'rnMore' ? 'think' : d.v; if (a === 'rnSet' && L.rnOf(m)?.a === v && (v === 'think' || !renNew(m))) return pop ? done() : undefined;
      L.setRn(S, m, v, { today: TODAY, more: a === 'rnMore', now: Math.max(Date.now(), Date.parse(renOf(m)?.at) || 0) }); save(); render(); done(); const x = rnS(m);
      return toast(`${m.name} · ${v === 'go' ? '이어가기로 적었어요' : v === 'stop' ? '이번까지만으로 적었어요' : x?.k === 'hold' ? `${dayK(x.until)}까지 기다려요` : '미정으로 적었어요'}`, () => { if (!S.members.includes(m)) return false; L.setRn(S, m, '', { via: 'undo' }); if (was) m.rn = was; save(); render(); if ($('sheet').classList.contains('open') && memId === m.id && !rnPop.length) openMember(m.id); }, null, `${m.name} 재등록 의사`);
    }
    case 'backOpen': return openBack(mem(d.id));
    case 'backM': return openMember(d.id);
    case 'backGo': { const m = mem(d.id); return m && isEnd(m) ? backGo(m, d.rest || '') : undefined; }
    case 'gIn': { const g = grp(d.g), p = g.people[+d.i]; L.gIn(S, g, p, TODAY); save(); render(); openGroup(g.id); return toast(`${p.name}님을 다시 넣었어요 · ${pLeft(g, p) < 0 ? `${-pLeft(g, p)}회 초과` : `남은 ${pLeft(g, p)}회`}`); }
    case 'gBack': return openGroup(d.id);
    case 'gNew': return openGForm(null);
    case 'gEdit': return openGForm(grp(d.g));
    case 'gOne': return openGP(grp(d.g), +d.i);
    case 'gpBack': { const w = MV.findWho(S, d.id); return w?.p ? openGP(w.g, w.g.people.indexOf(w.p)) : closeSheet(); }
    case 'gInfo': {
      const g = grp(d.g), p = g?.people[+d.i], n = $('giN').value.trim(); if (!p) return closeSheet(); if (!n) { toast('이름을 적어 주세요'); return $('giN').focus(); }
      p.name = n; p.phone = $('giP').value.trim(); const lv = readLv(); if (p.join || lv.career || lv.level) p.join = { ...(p.join || {}), ...lv }; save(); render(); openGP(g, +d.i); return toast('저장했어요');
    }
    case 'gRenew': return openGPay(grp(d.g), grp(d.g).people[+d.i]);
    case 'gAdd': return openGPay(grp(d.g), null);
    case 'gProd': { const p = S.products.find(x => x.type === 'group'); if (!p) S.products.push({ k: uid('p'), n: '그룹 4회', type: 'group', c: 4, f: 0, min: 50, on: true }); if (!p) save(); closeSheet(); tab = 'more'; moreView = 'prod'; render(); window.scrollTo(0, 0); return toast('그룹 상품의 가격과 횟수를 적어 주세요'); }
    case 'gPaySave': return gPaySave(grp(d.g), d.i === '' ? null : grp(d.g).people[+d.i]);
    case 'gLeft': { const g = grp(d.g), p = g.people[+d.i]; const v = $('gLeftV').value.trim(); if (!/^-?\d{1,3}$/.test(v)) return toast('남은 횟수를 숫자로 적어 주세요'); if (!L.gSetLeft(S, g, p, v)) return toast('남은 횟수가 그대로예요'); save(); render(); openGP(g, +d.i); return toast(`${p.name} 남은 횟수를 ${v}회로 고쳤어요`); }
    case 'gSave': return gSave(d.g ? grp(d.g) : null);
    case 'gSlot': {
      const g = grp(d.g), r = fSlots()[0]; if (!r || !r.time) return toast('요일과 시간을 골라 주세요');
      if (gSlots(g).some(s => s.day === r.day && minT(s.time) < minT(r.time) + r.dur && minT(r.time) < minT(s.time) + (+s.dur || 30))) return toast('이 반의 다른 시간과 겹쳐요');
      if (!await clashOk([r], g.since || TODAY) || !S.groups.includes(g)) return;
      const ns = { id: uid('s'), gid: g.id, ...r }, sk = skipDone(ns); S.slots.push(ns); gFirst(g); slotAdded(); save(); render(); openGForm(g); return toast(`${DAYS[r.day]} ${r.time} 수업을 넣었어요${sk ? ' · 오늘 수업은 이미 있어서 다음 주부터 생겨요' : ''}`);
    }
    case 'gEnd': {
      const g = grp(d.g), rest = gPeople(g).filter(p => pLeft(g, p) > 0);
      if (await ask(['이 반을 없앨까요? 앞으로 잡힌 수업이 빠져요.', ...(rest.length ? [`남은 횟수가 있는 반원이 ${rest.length}명 있어요: ${rest.map(p => p.name).join(', ')}`] : []), '지난 수업과 결제 내역은 그대로 남아요.'], { okLabel: '반 없애기', title: `${g.name} 없애기` }) !== 'ok' || !S.groups.includes(g)) return;
      const sl = S.slots.filter(s => s.gid === g.id), ls = S.lessons.filter(l => l.gid === g.id && l.status === 'plan' && l.date >= TODAY);
      S.slots = S.slots.filter(s => s.gid !== g.id); S.lessons = S.lessons.filter(l => !ls.includes(l)); g.end = TODAY; save(); closeSheet(); render();
      return toast(`그룹반을 없앴어요 · 수업 ${ls.length}건이 빠졌어요`, () => { if (!S.groups.includes(g)) return false; delete g.end; S.slots.push(...sl); S.lessons.push(...ls); save(); render(); }, null, `그룹반을 되살렸어요`);
    }
    case 'gOut': { if (!d.sure) { b.dataset.sure = 1; b.textContent = '한 번 더 누르면 빼요'; return; } const g = grp(d.g); L.gOut(S, g, g.people[+d.i], TODAY); save(); render(); return openGroup(g.id); }
    case 'genNext': { const nx = new Date(); nx.setMonth(nx.getMonth() + 1, 1); const ym = ymd(nx).slice(0, 7); const n = genMonth(ym); save(); render(); return toast(`${+ym.slice(5)}월 레슨 ${n}건 생성`); }
    case 'addProduct': S.products.push({ k: uid('p'), n: '새 상품', type: 'regular', c: 4, f: 0, min: 30, on: true }); save(); return render();
    case 'addDisc': S.discounts = [...(S.discounts || []), { n: '신규 할인', v: 10 }]; save(); return render();
    case 'delDisc': S.discounts.splice(+d.i, 1); save(); return render();
    case 'export': { const blob = new Blob([JSON.stringify(S)], { type: 'application/json' }); const u = URL.createObjectURL(blob); const x = document.createElement('a'); x.href = u; x.download = `coach-backup-${TODAY}.json`; x.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); return; }
    case 'copyMsg': try { await navigator.clipboard.writeText($('msgTxt').value); toast('복사했어요'); } catch (e2) { $('msgTxt').select(); toast('길게 눌러 복사해주세요'); } return;
    case 'shareMsg': try { await navigator.share({ text: $('msgTxt').value }); } catch (e2) { } return;
    case 'login': return doAuth('in');
    case 'signup': return doAuth('up');
    // 동기화 (docs/spec/sync.md)
    case 'syncOpen': return onStClick();
    case 'syncPick': {
      if (!conflict) return;
      conflict.picks[d.k] = d.side;
      document.querySelectorAll('[data-act="syncPick"]').forEach(x => { if (x.dataset.k !== d.k) return; const on = x.dataset.side === d.side; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
      const ap = document.querySelector('[data-act="syncApply"]'); if (ap) ap.disabled = !conflict.r.conflicts.every(c => conflict.picks[c.key]);
      return;
    }
    case 'syncApply': return applyConflict();
    case 'syncLater': closeSheet(); render(); return toast('나중에 고를게요 · 그동안 이 기기 내용은 클라우드에 안 올라가요 (위쪽 빨간 글자를 누르면 다시 열려요)');
    case 'accCloud': return accChoose('cloud');
    case 'accUpload': return accChoose('upload');
    case 'restore': return doRestore(d.at);
    case 'logout': return doLogout();
    case 'pwForgot': return pwForgot();
    case 'pwSave': return pwSave();
    case 'pwReopen': return openPwReset();
    case 'restoreLegacy': return doRestoreLegacy(d.k);
  }
});
function prodSet(p, f, el) {
  const v = el.value.trim();
  if (f === 'c') {
    const n = +v; if (!Number.isInteger(n) || n < 1 || n > 200) { el.value = p.c; return toast('횟수는 1부터 200까지 숫자로 적어 주세요'); }
    if (n === +p.c) return;
    for (const x of S.payments) if (x.plan === p.k && x.next && !x.start && !(+x.c > 0)) x.c = +p.c;   // 이미 받은 선결제는 받을 때의 횟수로
    p.c = n; save(); const w = String(p.n).match(/(\d+)\s*회/)?.[1]; return toast(`다음 등록부터 ${n}회예요${w && +w !== n ? ` · 상품 이름의 "${w}회"도 고쳐 주세요` : ''}`);
  }
  if (f === 'type') {
    if (v === 'group' && p.type !== 'group' && (S.members.some(m => m.plan === p.k) || S.payments.some(x => x.plan === p.k && x.next && !x.start))) { el.value = 'regular'; return toast('이 상품을 쓰는 회원이 있어 그룹으로 못 바꿔요. 그룹 상품은 새로 추가해 주세요'); }
    p.type = v;
  } else if (f === 'min') p.min = +v || 30;
  else p[f] = f === 'f' ? (+v.replace(/\D/g, '') || 0) : v;
  save();
}
function bindInputs() {
  const qi = $('q'); if (qi) qi.oninput = () => { q = qi.value.trim(); $('mList').innerHTML = memberListHtml(); };
  const f = $('impFile'); if (f) f.onchange = () => importFile(f.files[0]);
  const pm = $('payMode'), pv = $('payVal');
  if (pm) pm.onchange = () => { S.pay.mode = pm.value; save(); render(); };
  const gm = $('gMode'), gv = $('gVal');
  if (gm) gm.onchange = () => { S.pay.gmode = gm.value; save(); render(); };
  if (gv) gv.onchange = () => { const v = +gv.value.replace(/[^\d.]/g, '') || 0; if (S.pay.gmode === 'rate') { if (v > 100) { gv.value = S.pay.grate ?? ''; return toast('비율은 100까지 적어 주세요'); } S.pay.grate = v; } else S.pay.gfix = Math.round(v); save(); render(); };
  if (pv) pv.onchange = () => { const v = +pv.value.replace(/[^\d.]/g, '') || 0; if (S.pay.mode === 'rate') S.pay.rate = v; else S.pay.hourly = v; save(); render(); };
  document.querySelectorAll('[data-prod]').forEach(i => i.onchange = () => prodSet(S.products[+i.dataset.prod], i.dataset.f, i));
  document.querySelectorAll('[data-disc]').forEach(i => i.onchange = () => { const x = S.discounts[+i.dataset.disc]; x[i.dataset.f] = i.dataset.f === 'v' ? (+i.value.replace(/[^\d.]/g, '') || 0) : i.value; save(); });
  for (const [id, fn] of [['vName', v => S.venue.name = v], ['vLesson', v => S.venue.lesson = v], ['coachName', v => S.coach = v], ['vTel', v => S.venue.tel = v]]) { const el = $(id); if (el) el.onchange = () => { fn(el.value.trim()); save(); render(); }; }
  const lm = document.querySelector('[data-lmemo]'); if (lm) lm.onchange = () => { const l = S.lessons.find(x => x.id === lm.dataset.lmemo); l.memo = lm.value.trim(); save(); render(); };
}
// R22·R23: 파일 불러오기는 "의도한 바꾸기". 로그인했으면 클라우드와 다른 기기도 바뀐다는 것을 알리고,
// 최신 서버 버전 확인 → 보관본 → 파일 내용으로 바꿈(기록은 합집합) → 조건부 저장
async function importFile(file) {
  if (!file) return;
  const f = $('impFile'), clear = () => { if (f) f.value = ''; };
  const msg = sb && user
    ? '불러오면 이 기기뿐 아니라 클라우드와 다른 기기(폰·PC)의 회원·레슨·결제·차감 기록도 모두 불러온 파일 내용으로 바뀌어요.\n바뀌기 전 내용은 이 기기의 "이전 상태"와 클라우드 이전 판에 남아요.\n\n계속 불러올까요?'
    : '불러오면 지금 이 기기의 회원·레슨·결제·차감 기록이 모두 불러온 파일 내용으로 바뀌어요.\n지금 데이터가 필요하면 먼저 "백업 파일 받기"를 해 두세요.\n\n계속 불러올까요?';
  // 지금 데이터가 있으면 덮어쓰기 전에 분명히 알리고 확인을 받는다
  if ((S.members.length || S.lessons.length || (sb && user)) && !confirm(msg)) return clear();
  let d;
  try { d = JSON.parse(await file.text()); if (!d || !Array.isArray(d.members)) throw 0; } catch (e) { clear(); return toast('파일을 읽지 못했어요'); }
  clear();
  await replaceIntended(d, '파일 불러오기', 'import');
  toast(`불러왔어요 · 회원 ${S.members.length}명`);
}
function defaultProducts() {
  return [['평일 1:1 · 4회', 4, 200000], ['평일 1:1 · 8회', 8, 350000], ['평일 2:1 · 4회', 4, 280000], ['평일 2:1 · 8회', 8, 500000]].map(([n, c, f], i) => ({ k: 'p' + i, n, type: 'regular', c, f, min: 30, on: true }));
}
// html: 이미 esc 처리한 글자 (빨간 "남은 -1/4" 등). what: 되돌린 뒤 "되돌렸어요: …"에 쓸 설명
// 되돌리기가 있는 토스트는 코트 햇빛 아래서도 누를 수 있게 10초, 일반 알림은 4초.
// 시트가 열려 있으면 시트 버튼을 가리지 않게 화면 위쪽에 띄운다.
const TOAST_UNDO_MS = 10000, TOAST_MS = 4000;
let undoWhat = '';
function toast(msg, fn, html, what) {
  if (html) $('toastMsg').innerHTML = html; else $('toastMsg').textContent = msg;
  undo = fn || null; undoWhat = what || msg || $('toastMsg').textContent;
  $('toastUndo').hidden = !fn;
  $('toast').classList.add('show'); document.body.classList.add('toasting'); $('sheet').classList.remove('snug'); placeToast();
  clearTimeout(toast.t); toast.t = setTimeout(hideToast, fn ? TOAST_UNDO_MS : TOAST_MS);
}
function hideToast() { $('toast').classList.remove('show'); document.body.classList.remove('toasting'); undo = null; placeToast(); }
// 시트가 열려 있으면 토스트를 화면 맨 아래(시트 안 아래쪽)에 띄운다. 시트 제목·"닫기"와 겹치지 않고,
// 시트 높이는 바꾸지 않는다(내용 출렁임 없음). 시트 끝에는 늘 토스트 높이만큼 여백이 있어 맨 아래 버튼도 스크롤로 올릴 수 있다.
function placeToast() { $('toast').classList.toggle('insheet', $('sheet').classList.contains('open')); }
$('toastUndo').onclick = () => { const fn = undo; undo = null; if (!fn) return; const what = undoWhat; if (fn() === false) return; toast(`되돌렸어요: ${what}`); };
document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (askDone) return askDone('cancel'); closeSheet(); });

// ---------- 로그인 · 클라우드 동기화 (Supabase) ----------
// 규칙: docs/spec/sync.md. 합치기·받기 판단은 sync.js (tests/sync.test.mjs)
// 흐름: 받기(pull) → 필요하면 합치기 → 조건부 저장(save_coach_state, 서버 버전이 내가 아는 것과 같을 때만)
// 서버 SQL을 아직 실행하지 않았으면(함수·version 칸 없음) "기본 동기화": 올리기 직전에 다시 읽어 본 판과 다르면 먼저 합친 뒤 통째로 저장
// 개인정보: 데이터 내용(이름·전화번호·메모)을 console에 찍지 않는다. 오류는 종류와 개수만.
const APP_VER = 'coach-v42';                      // sw.js의 CACHE와 같게
let sb = null, user = null, pushT = null;
let pulledOK = false;     // 이번에 앱을 켠(로그인한) 뒤 받기에 한 번이라도 성공했나 (R11)
let pulling = null, pushing = false, pullAgain = false, pushAgain = false, lastPull = 0, fails = 0;
let pendingApply = false; // 입력 창이 열려 있어 바꾸기·합치기를 미룸 (R8)
let lastSv = null;        // 마지막으로 본 서버 판 (옛 충돌 화면으로 버전을 되돌리지 않게)
let guestAsked = false;   // 이번 로그인에서 로그인 전 데이터 가져오기를 물었나
let blocked = null;       // 'conflict' | 'later' | 'account' | 'stuck' — 올리지 않는 상태
let conflict = null;      // { r, base, server, sv, picks }
let acctCtx = null;       // 계정 확인 화면 정보
let mvSrc = null, mvLinks = null, mvErr = '', mvDue = true, mvNoAt = 0, mvAt = 0, mvBusy = false;   // 회원 화면: 올릴 판, 링크 목록, 오류, 다시 올릴 것 있음
let srvData = null;       // 마지막으로 받은 서버 데이터 (빈 데이터로 덮기 판단용)
let lastNotes = [];       // 마지막 합치기 안내
let legacyFixed = [];      // 이 계정의 옛 데이터 원본 (고정 항목, 밀려나지 않음)
let bakList = [];         // 이 기기의 이전 상태 (보관본) 목록 캐시
let idbOK = typeof indexedDB !== 'undefined';
const clone = x => JSON.parse(JSON.stringify(x));

function loadSync() {
  try { const o = JSON.parse(localStorage.getItem(sKey()) || 'null'); if (o && typeof o === 'object') return { dirty: !!o.dirty, acc: o.acc || {} }; } catch (e) { }
  // 옛 버전의 동기화 정보(계정 구분 없음): 옛 데이터를 이 계정 키로 옮긴 경우에만 이어받는다 (지우지 않음)
  try {
    const o = JSON.parse(localStorage.getItem('coachSync') || 'null');
    if (o && typeof o === 'object' && MIG.to && MIG.to === ACC.dataKey(curUid)) return { dirty: !!o.dirty, acc: curUid && o.acc?.[curUid] ? { [curUid]: o.acc[curUid] } : {} };
  } catch (e) { }
  return { dirty: false, acc: {} };
}
function syncStore() { try { localStorage.setItem(sKey(), JSON.stringify(SY)); } catch (e) { } }
// 동기화 정보는 계정마다 따로 (R21): ver = 마지막으로 맞춘 서버 버전, mode = 'ver'(버전 확인) | 'basic'(서버 준비 전), seen = 기본 동기화의 본 판
function acc() { const a = SY.acc[user.id] || (SY.acc[user.id] = { ver: null, mode: null, seen: null }); return a; }
function devInfo() {
  let id = null; try { id = localStorage.getItem('coachDev'); if (!id) { id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); localStorage.setItem('coachDev', id); } } catch (e) { id = id || 'd-temp'; }
  const ua = navigator.userAgent || '', small = Math.min(screen.width || 0, screen.height || 0);
  const tablet = /iPad|Tablet/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) || (/Android/i.test(ua) && !/Mobile/i.test(ua));
  const name = tablet ? '태블릿' : /Mobi|Android|iPhone|iPod/i.test(ua) || (navigator.maxTouchPoints > 0 && small && small < 600) ? '폰' : 'PC';
  return { id, name };
}

// ---------- 기준본·보관본 저장소 (IndexedDB, R4) ----------
let idbP = null;
function idb() {
  if (!idbOK) return Promise.reject(new Error('no idb'));
  return idbP || (idbP = new Promise((res, rej) => {
    const r = indexedDB.open('coachSync', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }).catch(e => { idbOK = false; idbP = null; throw e; }));
}
// IndexedDB가 응답하지 않으면 3초 뒤 포기한다 (받기가 영영 멈추지 않게)
const within = (p, ms = 3000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('idb timeout')), ms))]);
const KV_FAIL = Symbol('kv-fail');
async function kvGet(k, failMark) {
  try { const db = await within(idb()); return await within(new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); })); }
  catch (e) { return failMark ? KV_FAIL : undefined; }
}
async function kvSet(k, v) {
  try { const db = await within(idb()); await within(new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); })); return true; }
  catch (e) { return false; }
}
const baseKey = () => 'base:' + user.id;
// 기준본은 그 판의 표시(tag = 서버 버전 / 본 판)와 함께. 아는 판과 다르면 쓰지 않는다 (다른 탭·저장 실패 → 2자 비교, R31)
async function getBase(tag) { return idbOK ? SYNC.baseFor(await kvGet(baseKey()), tag) : null; }
function setBase(d, tag) { if (idbOK && tag != null) kvSet(baseKey(), { tag, data: clone(d) }); }
// 보관본도 계정별 (결정 8). IndexedDB가 한 번 느리거나 실패해도 기기 저장(1개)으로 이어 가고, 다음엔 다시 IndexedDB를 쓴다
const bakIdbKey = () => 'backups:' + ACC.acctOf(curUid);
// bakState: 'loading' 읽는 중 / 'ok' IndexedDB 목록을 읽음 / 'fail' 읽지 못함. 'ok'가 아니면 IndexedDB 목록을 덮어쓰지 않는다
let bakState = 'loading';
const lsBaks = who => { try { const v = JSON.parse(localStorage.getItem(ACC.bakKey(who)) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
const mergeBaks = (...ls) => { const m = new Map(); for (const l of ls) for (const b of l || []) if (b && b.at != null && !m.has(b.at + '|' + b.why)) m.set(b.at + '|' + b.why, b); return [...m.values()].sort((a, b) => b.at - a.at).slice(0, 5); };
async function loadBaks() {
  const who = curUid, key = bakIdbKey();
  bakState = 'loading';
  const v = idbOK ? await kvGet(key, true) : KV_FAIL;
  if (who !== curUid) return;
  const pending = bakList;                         // 읽는 동안 새로 남긴 보관본
  if (v === KV_FAIL) { bakState = 'fail'; bakList = mergeBaks(pending, lsBaks(who)); return; }
  bakState = 'ok';
  const list = mergeBaks(Array.isArray(v) ? v : [], pending, lsBaks(who));
  bakList = list;
  if (stable(list) !== stable(Array.isArray(v) ? v : [])) kvSet(key, list);
}
const stable = x => JSON.stringify(x);
// R9: 이 기기 데이터를 바꾸기 직전마다 지금 데이터를 보관본으로 (최근 5개, IndexedDB를 못 쓰면 1개). 같은 내용이면 남기지 않는다
// 회원 저장 방식이 바뀐 첫 버전(v37)을 처음 열 때, 바꾸기 전 상태를 계정마다 한 번 보관한다
function bak37() {
  const k = 'coachBk37:' + (curUid || 'guest'); try { if (localStorage.getItem(k)) return; } catch (e) { return; }
  if (SYNC.isEmptyData(S)) return; backup(S, '2차 업데이트(v37) 전'); try { localStorage.setItem(k, '1'); } catch (e) { }
}
function backup(d, why, next) {
  if (!d || SYNC.isEmptyData(d) && !(d.products || []).length) return;
  if (next && SYNC.sameContent(d, next)) return;
  if (bakList.some(b => SYNC.sameContent(d, b.data))) return;
  const item = { at: Date.now(), why, data: clone(d) };
  bakList = [item, ...bakList].slice(0, idbOK ? 5 : 1);
  const list = bakList, key = bakIdbKey(), lsKey = ACC.bakKey(curUid);
  // 기존 목록을 다 읽기 전(또는 읽기 실패)에는 IndexedDB를 덮지 않고 기기 저장소에 최근 것만 둔다 (다 읽은 뒤 합쳐 씀)
  if (idbOK && bakState === 'ok') kvSet(key, list).then(ok => { if (!ok) saveBakLS(list, lsKey); });
  else saveBakLS(list, lsKey);
}
// IndexedDB 저장 실패: 최근 1개를 기기 저장소에도 둔다 (idbOK는 그대로 → 다음엔 다시 IndexedDB)
function saveBakLS(list, lsKey) { try { localStorage.setItem(lsKey, JSON.stringify(list.slice(0, 1))); } catch (e) { } }

// ---------- 상태 글자 ----------
function setSt(t, red) { const el = $('syncSt'); if (!el) return; el.textContent = t; el.classList.toggle('red', !!red); el.setAttribute('role', red ? 'button' : 'status'); el.tabIndex = red ? 0 : -1; }
const stOK = () => user && acc().mode === 'basic' ? '저장됨(기본)' : '저장됨';
function showBlocked() {
  if (blocked === 'later' || blocked === 'conflict') setSt('확인 필요 · 클라우드에 안 올라감', true);
  else if (blocked === 'account') setSt('계정 확인 필요 · 클라우드에 안 올라감', true);
  else if (blocked === 'stuck') setSt('동기화 확인 필요', true);
}
function onStClick() {
  if (!blocked) return;
  if (blocked === 'later' && conflict) {           // 옛 카드 대신 지금 데이터로 다시 계산
    const r = T.merge(conflict.base, S, conflict.server, { owner: user.id, dev: DEV.id, devName: DEV.name });
    if (!r.conflicts.length) { const c = conflict; conflict = null; blocked = null; return applyMerged(r.data, r, c.server, c.sv, 'merge'); }
    conflict.r = r; for (const k of Object.keys(conflict.picks)) if (!r.conflicts.some(x => x.key === k)) delete conflict.picks[k];
    return openConflict();
  }
  if (blocked === 'account' && acctCtx) return openAccount();
  blocked = null; fails = 0; cloudPull(true);
}
$('syncSt')?.addEventListener('click', onStClick);
$('syncSt')?.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') onStClick(); });

function setUser(u) {
  const was = user?.id; user = u || null;
  if (was !== user?.id) {
    EP.bump();                                     // 앞 계정에서 시작한 받기·올리기 응답은 모두 버린다
    pulling = null; pushing = false; pullAgain = false; pushAgain = false;
    switchAccount(user?.id || null);
    pulledOK = false; blocked = null; conflict = null; acctCtx = null; fails = 0; lastPull = 0; srvData = null; lastSv = null; guestAsked = false; clearTimeout(pushT);
    mvSrc = null; mvLinks = null; mvErr = ''; mvDue = true; mvNoAt = 0; mvAt = 0; mvBusy = false; gOn = null;
    reqs = []; reqOn = false; reqAt = 0; reqNoAt = 0; reqBusy = false; reqMine.clear(); rlOn = false; rlNoAt = 0; ofOn = false; ofAt = 0; ofNoAt = 0; ofGen++; akOn = false; akAt = 0; akNoAt = 0; akGen++;
    cmts = []; cmtOn = false; cmtAt = 0; cmtNoAt = 0; cmtGen++; cmtDraft.clear(); cmtNew.clear(); cmtSent.clear();
    anss = []; ansOn = false; ansAt = 0; ansNoAt = 0; ansGen++;
    rens = []; renOn = false; renAt = 0; renNoAt = 0; renGen++; renShown = '';
  }
}
// 계정이 바뀌면 그 계정의 기기 데이터·동기화 정보·보관본으로 바꾼다 (앞 계정 데이터는 그 계정 키에 그대로 남음)
function switchAccount(uid) {
  if ((uid || null) === curUid) return;
  if (askDone) askDone('reload');
  if ($('sheet').classList.contains('open')) closeSheet();
  curUid = uid || null;
  swapS(load()); editSeq++;
  const n = loadSync(); SY.dirty = n.dirty; SY.acc = n.acc;
  lastNotes = []; bakList = [];
  loadBaks().then(() => { bak37(); if (tab === 'more') render(); });
  legacyFixed = []; loadLegacyFixed();
  $('migErr').hidden = dKey() !== ACC.LEGACY;
  render();
}
function accountHtml() {
  if (!window.APP_CONFIG?.SUPABASE_URL) return '';
  const a = user ? acc() : null;
  const sv = !user ? '' : a.mode === 'basic' ? '준비 전' : a.mode === 'ver' ? (a.ver != null ? '켜짐' : '확인 중') : '확인 중';
  const ver = `<p class="meta">앱 ${APP_VER}${user ? ` · 서버 버전 확인: <b>${sv}</b>` : ''}</p>`;
  const basic = user && a.mode === 'basic' ? `<p class="meta hi">서버 준비 전 · 기본 동기화로 저장 중이에요. 폰과 PC를 동시에 쓰면 드물게 한쪽 내용이 덮일 수 있어요. 안내에 따라 SQL을 실행해 주세요.</p>` : '';
  const warn = blocked ? `<p class="meta"><b class="over">${blocked === 'account' ? '계정 확인이 필요해요' : '동기화 확인이 필요해요'} · 지금은 클라우드에 안 올라가요</b></p><button class="btn" data-act="syncOpen">확인하기</button>` : '';
  const notes = lastNotes.length ? `<details class="fold"><summary>최근 합치기 안내 ${lastNotes.length}건</summary>${lastNotes.map(t => `<p class="meta">${esc(t)}</p>`).join('')}</details>` : '';
  const fixed = legacyFixed.map(f => `<div class="row" style="padding:6px 0"><span class="grow meta">옛 버전 원본 (옮기기 전, 지워지지 않음)${f.at ? ' · ' + esc(when(f.at)) : ''}</span><button class="btn" data-act="restoreLegacy" data-k="${esc(f.k)}">되살리기</button></div>`).join('');
  const baks0 = bakList.length ? `<h2>이 기기의 이전 상태 <small>최근 ${idbOK ? 5 : 1}개</small></h2><div class="card">${bakList.map((b, i) => `<div class="row" style="border-top:${i ? '1px solid var(--line)' : '0'};padding:6px 0"><span class="grow meta">${esc(when(b.at))} · ${esc(b.why)}<br>회원 ${(b.data.members || []).length}명 · 레슨 처리 ${(b.data.lessons || []).filter(l => l.status && l.status !== 'plan').length}건</span><button class="btn" data-act="restore" data-at="${esc(b.at)}">되살리기</button></div>`).join('')}
    ${idbOK ? '' : '<p class="meta">이 기기는 보관본을 1개만 둬요.</p>'}</div>` : (idbOK ? '' : '<p class="meta">이 기기는 보관본을 1개만 둬요.</p>');
  const mig = dKey() === ACC.LEGACY ? '<p class="meta"><b class="over">기기 저장 공간이 부족해 새 저장 방식으로 옮기지 못했어요.</b> 데이터는 그대로 있고 지금까지처럼 저장하고 있어요. 백업 파일을 받아 두세요.</p>' : '';
  const baks = baks0 + (fixed ? `<h2>옛 버전 원본</h2><div class="card">${fixed}</div>` : '');
  if (!user && curUid) return `<div class="card"><p>로그인했던 계정의 이 기기 데이터를 보고 있어요 (인터넷 연결 전).</p>${ver}${mig}<p class="meta">연결되면 클라우드와 맞춰요.</p><button class="btn" data-act="logout">로그아웃</button></div>${baks}`;
  return `<div class="card">${user ? `<p>${esc(user.email)} 로그인됨 · 폰과 PC에서 같은 데이터를 봐요.</p>${ver}${mig}${basic}${warn}${notes}${recoveryPending ? '<button class="btn pri" data-act="pwReopen">새 비밀번호 정하기</button> ' : ''}<button class="btn" data-act="logout">로그아웃</button>`
    : `${ver}<p class="meta">로그인하면 데이터가 클라우드에 저장돼서 폰을 바꿔도 그대로예요.</p>${loginFields()}
    <button class="btn pri w" style="margin-top:14px" data-act="login">로그인</button><div class="row" style="margin-top:8px"><button class="btn grow" data-act="signup">처음 가입</button><button class="btn grow" data-act="pwForgot">비밀번호를 잊었어요</button>`}</div>${baks}`;
}
const when = t => { const d = new Date(t); return `${md(ymd(d))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

let initing = false, importTry = 0, recoveryShown = false;
const SB_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
async function initCloud() {
  const C = window.APP_CONFIG; if (!C?.SUPABASE_URL) return startGen();
  if (initing || sb) return; initing = true;
  try {
    // 실패한 모듈 불러오기를 브라우저가 기억할 수 있어, 다시 시도할 때는 주소에 번호를 붙인다
    const { createClient } = await import(SB_URL + (importTry ? '?retry=' + importTry : ''));
    const client = createClient(C.SUPABASE_URL, C.SUPABASE_KEY);
    // 재설정 메일 링크(PASSWORD_RECOVERY)를 놓치지 않게 getSession보다 먼저 듣는다
    client.auth.onAuthStateChange((ev, s) => {
      if (ev === 'PASSWORD_RECOVERY') setTimeout(openPwReset, 0);
      if (ev === 'INITIAL_SESSION' || !sb) return;
      const was = user?.id; setUser(s?.user || null); if (user && user.id !== was) cloudPull(true); render();
    });
    const { data, error } = await client.auth.getSession();
    sb = client; setUser(data.session?.user || null);
    // 로그인 정보가 확실히 없으면(오류 없이 빈 세션) 로그인 전 화면으로. 오프라인 등으로 확인 못 하면 이 계정 데이터를 그대로 보여 준다
    if (!user && curUid && !error) switchAccount(null);
    if (RECOVERY && user) setTimeout(openPwReset, 0);
    if (user) await cloudPull(true); else setSt('이 기기에 저장됨');
    clipSweep();
  } catch (e) { importTry++; sb = null; setSt('오프라인 · 이 기기에 저장됨'); }
  initing = false;
  startGen();                                      // R15: 첫 받기가 끝난 뒤(성공·실패) 레슨 자동 생성
  render();
}
async function doAuth(mode) {
  const email = $('aEmail').value.trim(), password = $('aPw').value; if (!email || password.length < 6) return toast('이메일과 6자 이상 비밀번호를 넣어주세요');
  if (!sb) { initCloud(); return toast('인터넷에 연결된 뒤 다시 눌러 주세요'); }
  let r; try { r = mode === 'up' ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password }); } catch (e) { return toast('인터넷 연결을 확인해 주세요'); }
  if (r.error) {
    const m = String(r.error.message || '');
    return toast(/confirm/i.test(m) ? '가입 확인 메일을 먼저 눌러주세요' : /already registered|already exists/i.test(m) ? '이미 가입된 이메일이에요. 로그인해 주세요' : /invalid login/i.test(m) ? '이메일이나 비밀번호가 맞지 않아요' : r.error.status === 429 ? '잠시 뒤 다시 해 주세요' : '로그인 실패: ' + m);
  }
  if (mode === 'up' && !r.data.session) return toast('가입 확인 메일을 보냈어요. 메일의 링크를 누른 뒤 로그인하세요');
  toast('로그인했어요');
}
// ---------- 비밀번호 재설정 (결정 8-5) ----------
// 계정이 있는지 없는지는 알려 주지 않는다 (늘 같은 문구). 인터넷 문제만 따로 알린다
async function pwForgot() {
  const email = ($('aEmail')?.value || '').trim();
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) return toast('이메일을 먼저 넣어 주세요');
  if (!sb) return toast('인터넷에 연결된 뒤 다시 눌러 주세요');
  let r = null;
  try { r = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }); } catch (e) { r = { error: e }; }
  const net = navigator.onLine === false || /fetch|network/i.test(String(r?.error?.name || '') + String(r?.error?.message || ''));
  const many = r?.error?.status === 429 || /rate limit|too many/i.test(String(r?.error?.message || ''));
  toast(net ? '메일을 보내지 못했어요. 인터넷 연결을 확인해 주세요' : many ? '요청이 많아 잠시 뒤 다시 해 주세요 (몇 분 뒤)' : '메일을 보냈어요. 메일함을 확인해 주세요');
}
let recoveryPending = false;                       // 재설정 링크로 들어왔지만 아직 새 비밀번호를 정하지 않음 (창을 닫아도 다시 열 수 있게)
function openPwReset() {
  if (recoveryShown || !sb) return; recoveryShown = true; recoveryPending = true;
  if (askDone) askDone('reload');
  openSheet('새 비밀번호', `<p class="meta">새 비밀번호를 두 번 넣어 주세요 (6자 이상).</p>
  <label for="pw1">새 비밀번호</label><input id="pw1" type="password" autocomplete="new-password">
  <label for="pw2">한 번 더</label><input id="pw2" type="password" autocomplete="new-password">
  <button class="btn pri" style="width:100%;margin-top:12px" data-act="pwSave">비밀번호 바꾸기</button>`);
  $('shBody').dataset.lesson = '';
}
let pwSaving = false;
async function pwSave() {
  if (pwSaving) return;                            // 두 번 눌러도 한 번만
  const a = $('pw1')?.value || '', b = $('pw2')?.value || '';
  if (a.length < 6) return toast('6자 이상으로 넣어 주세요');
  if (a !== b) return toast('두 비밀번호가 달라요');
  pwSaving = true;
  try {
    const { error } = await sb.auth.updateUser({ password: a });
    if (error) {
      const c = String(error.code || '') + ' ' + String(error.message || '');
      return toast(/same_password|different from the old/i.test(c) ? '지금 비밀번호와 다른 비밀번호로 해 주세요'
        : /weak_password|weak|at least/i.test(c) ? '더 어려운 비밀번호로 해 주세요 (영문·숫자를 섞어 6자 이상)'
        : /session|expired|jwt/i.test(c) ? '메일 링크가 만료됐어요. 로그인 화면에서 비밀번호 재설정을 다시 요청해 주세요'
        : '바꾸지 못했어요. 잠시 뒤 다시 해 주세요');
    }
    recoveryShown = false; recoveryPending = false; closeSheet();
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    toast('비밀번호를 바꿨어요');
  } catch (e) { toast('바꾸지 못했어요. 인터넷 연결을 확인해 주세요'); }
  finally { pwSaving = false; }
}
// ---------- 로그아웃 (결정 8-2): 안 올린 변경은 먼저 올리고(최대 8초), 못 올리면 경고 ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
const LOGOUT_WAIT = 8000;
async function flushPush() {
  const end = Date.now() + LOGOUT_WAIT;
  const left = () => Math.max(0, end - Date.now());
  const idle = () => ACC.waitUntil(() => !pushing && !pulling, { timeout: left() });
  for (let i = 0; i < 3 && SY.dirty && !blocked && sb && user; i++) {
    if (!(await idle())) return false;
    if (!pulledOK) { cloudPull(true); if (!(await idle()) || !pulledOK) return false; }
    if (!SY.dirty || blocked) break;
    pushGo();                                      // 끝없이 기다리지 않게 await 대신 상한 안에서 끝나길 기다림
    if (!(await idle())) return false;
  }
  return !SY.dirty;
}
const authKeys = () => { try { return Object.keys(localStorage).filter(k => /^sb-.*-auth-token$/.test(k)); } catch (e) { return []; } };
let loggingOut = false;
async function doLogout() {
  if (loggingOut) return; loggingOut = true;
  try {
    if (SY.dirty && sb && user) { setSt('올리는 중… (최대 8초)'); await flushPush(); }
    if (SY.dirty) setSt('확인 필요 · 클라우드에 안 올라감', true);
    if (SY.dirty && await ask(['아직 클라우드에 안 올라간 내용이 있어요. 이 기기에는 남아 있어요.', '같은 계정으로 다시 로그인하면 보이고, 그때 클라우드에 맞춰져요.'], { okLabel: '그래도 로그아웃', title: '로그아웃할까요?' }) !== 'ok') { if (user) setSt(SY.dirty ? '이 기기에 저장됨 · 클라우드에 안 올라감' : stOK(), SY.dirty); return; }
    if ($('sheet').classList.contains('open')) closeSheet();
    try { if (sb) await Promise.race([sb.auth.signOut({ scope: 'local' }), sleep(3000)]); } catch (e) { }
    // 라이브러리가 (오프라인 등으로) 세션을 못 지웠어도 이 기기의 로그인 정보는 직접 지운다 (다음 실행에 앞 계정 데이터가 보이지 않게)
    for (const k of authKeys()) { try { localStorage.removeItem(k); } catch (e) { } }
    const stuck = authKeys().length > 0;
    setUser(null); switchAccount(null); render(); setSt('이 기기에 저장됨');
    toast(stuck ? '로그아웃했지만 이 기기의 로그인 정보를 지우지 못했어요. 앱을 다시 열어 확인해 주세요' : '로그아웃했어요');
  } finally { loggingOut = false; }
}

// 서버 함수가 없다는 오류 (SQL 실행 전)
const noFn = e => !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function|function .* does not exist/i.test(e.message || ''));
const noCol = e => !!e && (e.code === '42703' || /column .*version.* does not exist/i.test(e.message || ''));
const marker = row => row ? `${row.updated_at}|${row.data?.dev || ''}|${row.data?.savedAt || 0}` : null;
const busy = () => $('sheet').classList.contains('open') || $('ask').classList.contains('open');

// ---------- 받기 (R6·R7) ----------
async function cloudPull(force) {
  if (!sb || !user) return false;
  if (pushing || pulling) { pullAgain = true; return pulling || false; }
  if (!force && Date.now() - lastPull < 10000) return false;
  lastPull = Date.now();
  const ep = EP.take();
  const me = (async () => {
    setSt('동기화 중…');
    const { data: row, error } = await sb.from('coach_state').select('*').eq('user_id', user.id).maybeSingle();
    if (!EP.ok(ep) || !user) return false;         // 그사이 계정이 바뀜: 앞 계정 응답은 버린다
    if (error) throw error;
    pulledOK = true;
    await handleRow(row, ep);
    if (EP.ok(ep)) Promise.all([reqLoad(), cmtLoad(), ansLoad(), renLoad(), offLoad(), askLoad()]).then(() => { if (mvDue && EP.ok(ep)) mvPush(); });   // 변경 신청·댓글 받기 → 지난번에 못 올린 회원 화면 내용 (기다리지 않음)
    return EP.ok(ep);
  })();
  pulling = me;
  try { return await me; }
  catch (e) { if (!EP.ok(ep)) return false; lastPull = 0; console.warn('pull failed', e?.code || ''); setSt(pulledOK ? '동기화 실패 · 이 기기에 저장됨' : '이 기기에 저장됨 · 연결되면 맞춰요'); return false; }
  finally {
    if (!EP.ok(ep)) return;                        // 새 계정의 상태는 건드리지 않음
    pulling = null;
    if (pushAgain) { pushAgain = false; cloudPush(true); }
    else if (pullAgain) { pullAgain = false; setTimeout(() => cloudPull(true), 0); }
  }
}
async function handleRow(row, ep) {
  const live = () => EP.ok(ep) && !!user;         // await 뒤마다 확인: 계정이 바뀌었으면 아무것도 쓰지 않는다
  let a = acc();
  const mode = row ? ('version' in row ? 'ver' : 'basic') : (a.mode || 'ver');
  let prevTag = null;
  if (a.mode !== mode) { if (a.mode === 'basic' && mode === 'ver') { prevTag = a.seen; a.ver = null; } a.mode = mode; syncStore(); }   // 서버 준비 후 처음: R10처럼 처음 맞춤 (그 전 판의 기준본이 있으면 3자 비교)
  const sv = !row ? 0 : mode === 'ver' ? +row.version : marker(row);
  srvData = row?.data || null; lastSv = sv;
  mvSrc = row && mode === 'ver' ? { data: clone(row.data), ver: sv } : null;
  if (row?.data) delete srvData.syncWhy;          // 서버에 남은 합치기 표시는 이 기기로 가져오지 않는다
  if (blocked === 'later' && conflict && conflict.sv === sv) {   // 같은 서버 판: 이 기기에서 고친 것으로 충돌이 풀렸는지만 다시 본다
    const r = T.merge(conflict.base, S, conflict.server, { owner: user.id, dev: DEV.id, devName: DEV.name });
    if (r.conflicts.length) { conflict.r = r; return showBlocked(); }
    if (busy()) { pendingApply = true; return showBlocked(); }
    const c = conflict; conflict = null; blocked = null; applyMerged(r.data, r, c.server, sv, 'merge'); return;
  }
  if (blocked === 'conflict' || blocked === 'account') return showBlocked();
  // 결정 8-4: 이 계정 기기 데이터가 비어 있고 로그인 전 데이터가 있으면 가져올지 묻는다 (자동으로 섞지 않음)
  if (!guestAsked && SYNC.isEmptyData(S)) {
    let g = null; try { g = JSON.parse(localStorage.getItem(ACC.dataKey(null)) || 'null'); } catch (e) { }
    if (ACC.guestOffer({ guest: g, local: S, server: row?.data || null, uid: user.id }) === 'ask') {
      if (busy()) { pendingApply = true; setSt('확인 필요'); return; }
      guestAsked = true;
      const who = user.id;
      const r = await ask([`이 기기에 로그인 전 데이터가 있어요 (회원 ${(g.members || []).length}명).`, '이 계정으로 가져올까요? 가져오지 않으면 로그아웃했을 때 다시 보여요.'], { okLabel: '이 계정으로 가져오기', title: '로그인 전 데이터' });
      if (!live() || user.id !== who) return;
      if (r === 'ok') {
        const next = { ...blank(), ...g, owner: who };
        delete next.legacyTo;   // 기기 전용 표시는 계정 데이터·서버로 가져가지 않음
        if (ACC.moveGuest(LS, who, next)) { swapS(next); SY.dirty = true; syncStore(); backup(g, '로그인 전 데이터 가져오기 전'); render(); toast('로그인 전 데이터를 이 계정으로 가져왔어요'); }
        else toast('가져오지 못했어요 (기기 저장 실패). 로그인 전 데이터는 그대로 있어요');
      }
    } else guestAsked = true;
  }
  a = acc();
  const known = mode === 'ver' ? a.ver : a.seen;
  const base = row ? (await getBase(known)) || (prevTag != null ? await getBase(prevTag) : null) : null;
  if (!live()) return;
  a = acc();                                       // 기다리는 동안 다른 탭이 동기화 정보를 바꿨을 수 있음
  const P = SYNC.pullPlan({ local: S, server: row?.data, hasRow: !!row, serverVer: sv, known, dirty: SY.dirty, uid: user.id, hasBase: !!base });
  if ((P.act === 'replace' || P.act === 'merge') && busy()) { pendingApply = true; fails = 0; setSt('새 내용 있음'); return; }   // R8: 창을 닫은 뒤 바꿈
  pendingApply = false;
  if (P.act === 'none') { setSt(stOK()); if (!S.owner && !SYNC.isEmptyData(S)) { S.owner = user.id; save('recv'); } return; }
  if (P.act === 'push') {
    if (row) setKnown(sv);                         // 서버 회원 0명 / 같은 버전: 그 판 기준으로 올림
    else { a.ver = null; a.seen = null; syncStore(); }   // 서버 줄이 없음: 아는 버전을 버리고 새로 넣기(0)
    if (row && P.claim) setBase(row.data, sv);
    S.owner = user.id; SY.dirty = true; syncStore(); save('recv');
    return pushGo();
  }
  if (P.act === 'adopt') { setKnown(sv); setBase(row.data, sv); SY.dirty = false; S.owner = user.id; syncStore(); save('recv'); setSt(stOK()); return; }
  if (P.act === 'replace') return replaceWith(row.data, sv, '다른 기기 내용 받음');
  if (P.act === 'merge') return doMerge(P.twoWay ? null : base, row.data, sv);
  if (P.act === 'account' && busy() && blocked !== 'account') { pendingApply = true; setSt('계정 확인 필요'); return; }
  if (P.act === 'account') { acctCtx = { why: P.why, server: row?.data || null, sv, hasRow: !!row }; blocked = 'account'; showBlocked(); return openAccount(); }
}
function setKnown(sv) { const a = acc(); if (a.mode === 'basic') a.seen = sv; else a.ver = sv; syncStore(); }
// 화면을 바꾸기 전: 떠 있는 되돌리기 토스트는 옛 객체를 고치므로 닫는다 (R8, S10)
function swapS(next) { hideToast(); unlockedId = null; S = next; }
// 서버 내용으로 바꾸기 (R7-3). 기록(hist)은 합집합 (이 기기에만 있던 기록이 있으면 다시 올림)
function replaceWith(server, sv, why) {
  const next = { ...blank(), ...clone(server) }; delete next.syncWhy;
  next.hist = SYNC.unionHist(S.hist, next.hist);
  const extra = next.hist.length > (server.hist || []).length;
  backup(S, why, next);
  swapS(next); S.owner = user.id;
  setKnown(sv); setBase(server, sv); SY.dirty = extra; syncStore();
  save('recv'); render(); setSt(stOK());
  if (extra) cloudPush(true);
}
// 합치기 (R7-4). 충돌이 있으면 충돌 화면, 없으면 합친 내용으로 바꾸고 올린다
function doMerge(base, server, sv) {
  const r = T.merge(base, S, server, { owner: user.id, dev: DEV.id, devName: DEV.name });
  console.info(`merge: conflicts=${r.conflicts.length} notes=${r.notes.length}`);
  if (r.conflicts.length) {
    // 같은 서버 판을 다시 합칠 때만 고른 것을 이어 쓴다 (새 판이면 처음부터)
    const keep = conflict && conflict.sv === sv ? conflict.picks : {};
    const picks = Object.fromEntries(Object.entries(keep).filter(([k]) => r.conflicts.some(c => c.key === k)));
    conflict = { r, base, server, sv, picks };
    blocked = 'conflict'; showBlocked(); return openConflict();
  }
  if (blocked === 'later' || blocked === 'conflict') blocked = null;   // 충돌이 저절로 풀림 → 다시 올린다
  conflict = null;
  applyMerged(r.data, r, server, sv, 'merge');
  const st = SYNC.mergeStats(r.mine, S);
  const parts = [st.lessons ? `레슨 처리 ${st.lessons}건` : '', st.payments ? `결제 ${st.payments}건` : ''].filter(Boolean).join(', ');
  const rp = r.notes.filter(n => n.code === 'replay').map(n => `${S.members.find(m => m.id === n.mid)?.name || ''} 남은 ${n.left}회`);
  const big = noteLines(r.notes.filter(BIG), S);   // 레슨이 빠졌거나 두 번 차감된 것은 바로 보인다
  if (big.length) toast(`${big[0]}${lastNotes.length > 1 ? ' · 자세히: 더보기 › 계정 관리' : ''}`);
  else if (parts || lastNotes.length) toast(`다른 기기 내용과 합쳤어요${parts ? ` · ${parts} 더함` : ''}${rp.length ? ` · ${rp.join(', ')}` : ''}${lastNotes.length ? ' · 자세히: 더보기 › 계정 관리' : ''}`);
}
const BIG = n => ['teamChk', 'mk2', 'day2', 'dayCut', 'gm2', 'gpay2', 'gpayE', 'gpayK'].includes(n.code) || (n.code === 'keptDeleted' && n.gm);
function applyMerged(data, r, server, sv, why, picked = []) {
  const was = S;
  data.hist.push(...SYNC.syncHist(S, data, { now: Date.now(), skip: picked }));
  lastNotes = noteLines(r.notes, data);
  backup(S, '합치기', data);
  swapS({ ...blank(), ...data }); S.owner = user.id; S.dev = DEV.id; S.devName = DEV.name; S.syncWhy = why;
  fitMerged(was, picked);
  setKnown(sv); setBase(server, sv); SY.dirty = !SYNC.sameContent(S, server); syncStore();
  save('recv'); render();
  if (SY.dirty) cloudPush(true); else setSt(stOK());
}
function noteLines(notes, d) {
  const nm = n => (n.mid && d.members.find(m => m.id === n.mid)?.name) || (n.gid && d.groups.find(g => g.id === n.gid)?.name) || '';
  const out = [];
  for (const n of notes) {
    if (n.code === 'keptDeleted') out.push(`${n.side === 'mine' ? '다른 기기' : '이 기기'}에서 지운 ${nm(n)} ${md(n.date)} 레슨을 ${n.side === 'mine' ? '이 기기' : '다른 기기'}에서 ${BADGE[n.status]?.[0] || n.status} 처리해서 남겼어요`);
    else if (n.code === 'teamChk') { const x = d.members.find(m => m.id === n.mid), o = T.teamOf(d, x).filter(m => m !== x).map(m => m.name), w = d.members.filter(m => m.pair?.of === n.mid).map(m => m.name); if (!x && w.length) out.push(`${w.join('·')}: 함께 하던 분은 다른 기기에서 삭제했지만, 나눈 뒤 따로 적은 기록이 있어 남겨 뒀어요. 필요 없으면 회원 화면에서 삭제해 주세요`); if (x) out.push(`${x.name}${o.length ? `·${o.join('·')}` : ''}: 두 기기에서 나누기와 레슨·결제를 따로 해서, 다른 기기에서 바꾼 것은 ${x.name}님에게만 들어갔을 수 있어요. 함께 하는 분들의 남은 횟수와 결제를 확인해 주세요`); }
    else if (n.code === 'gpayE') out.push(`${nm(n)} ${n.name || ''}: 두 기기에서 같은 결제를 다르게 고쳐서 나중에 고친 쪽으로 남겼어요. 반 화면에서 금액과 날짜를 확인해 주세요`);
    else if (n.code === 'gpayK') out.push(`${nm(n)} ${n.name || ''}: 한 기기에서 지운 결제를 다른 기기에서 고쳐서 남겨 뒀어요. 필요 없으면 반 화면에서 지워 주세요`);
    else if (n.code === 'gpay2') out.push(`${nm(n)} ${n.name || ''}: 두 기기에서 결제를 따로 적어서 둘 다 남겼어요. 한 번만 받으셨으면 반 화면에서 하나를 지워 주세요`);
    else if (n.code === 'day2') out.push(`${nm(n)} ${md(n.date)}: 두 기기에서 ${n.times.join(', ')} 레슨을 각각 처리해서 둘 다 남겼어요. 한 번만 하셨으면 하나를 되돌려 주세요`);
    else if (n.code === 'gm2') out.push(`${nm(n)} ${n.names.join(', ')}: 두 기기에서 보강을 따로 잡아서 ${n.at.map(([x, t]) => `${md(x)} ${t}`).join(', ')}에 모두 있어요. 하나만 하실 거면 다른 하나를 지워 주세요`);
    else if (n.code === 'dayCut') out.push(`${nm(n)} ${md(n.date)}: 다른 기기에서 ${n.t2} 레슨을 휴강해서, 바꾼 시간(${n.time})의 그날 레슨은 뺐어요. 레슨을 하실 거면 "레슨 추가"로 넣어 주세요`);
    else if (n.code === 'mk2') out.push(`${nm(n)}: 두 기기에서 같은 보강을 따로 잡아서 ${md(n.date)} ${n.time}만 남겼어요. ${md(n.d2)} ${n.t2}은 뺐어요`);
    else if (n.code === 'slotsUnion') out.push('다른 기기에서 지운 고정 시간이 다시 보이면 지워 주세요');
    else if (n.code === 'replay') out.push(`${nm(n)}: 한 기기의 재등록·결제와 다른 기기의 레슨 처리를 순서대로 합쳤어요 · 남은 ${n.left}회`);
    else if (n.code === 'lww') out.push(`${nm(n)} ${({ name: '이름', memo: '메모', phone: '연락처', rest: '상태', due: '결제예정' })[n.field] || '정보'}: 양쪽에서 고쳐서 나중에 고친 쪽으로 했어요`);
  }
  return out;
}

// ---------- 올리기 (R11~R14, R29) ----------
function cloudPush(now) {
  if (!sb || !user) { setSt('이 기기에 저장됨'); return; }
  clearTimeout(pushT);
  if (now) return pushGo();
  if (!blocked) setSt('저장 중…');
  pushT = setTimeout(pushGo, 1200);
}
async function pushGo() {
  clearTimeout(pushT);
  if (!sb || !user) return;
  if (!pulledOK) {                                 // R11: 이번에 켠 뒤 받기에 성공하기 전에는 올리지 않음
    setSt('이 기기에 저장됨 · 연결되면 맞춰요');
    if (navigator.onLine !== false && !pulling) cloudPull(true);
    return;
  }
  if (blocked) return showBlocked();               // R13·R20: 고르기 전에는 올리지 않음
  if (pulling || pushing) { pushAgain = true; return; }
  if (pendingApply) return setSt('새 내용 있음');   // 서버에 새 내용이 있음을 이미 앎: 창을 닫고 합친 뒤 올림
  if (!SY.dirty) return setSt(stOK());
  if (S.owner && S.owner !== user.id) return cloudPull(true);   // R18
  if (SYNC.blankOverwrite(S, srvData)) return askBlank();       // R14
  const a = acc(), seq = editSeq, ep = EP.take();
  S.owner = user.id;
  const snap = clone(S);
  pushing = true; setSt('저장 중…');
  let next = null;
  const gone = () => !EP.ok(ep) || !user;          // 그사이 계정이 바뀜 → 버전·기준본·바뀜 표시를 쓰지 않는다
  try {
    if (a.mode !== 'basic') {
      const { data: v, error } = await sb.rpc('save_coach_state', { p_data: snap, p_version: a.ver ?? 0 });
      if (gone()) return;
      if (noFn(error)) { const a2 = acc(); a2.mode = 'basic'; a2.seen = null; syncStore(); console.info('sync: basic mode'); next = 'pull'; }
      else if (error) throw error;
      else if (v == null || +v < 0) {               // 다른 기기가 먼저 저장함 → 받기 → 합치기 → 다시 올리기
        fails++; console.info(`sync: version conflict ${fails}`);
        if (fails >= 3) { blocked = 'stuck'; return showBlocked(); }
        next = 'pull';
      } else { done(+v); mvSrc = { data: snap, ver: +v }; mvPush(); }   // 회원 화면은 저장과 따로: 실패해도 저장에는 영향 없음
    } else {
      // 기본 동기화: 올리기 직전에 다시 읽어 본 판과 다르면 먼저 합친다 (완전하지 않음 → 설정에 표시)
      const { data: row, error: e1 } = await sb.from('coach_state').select('*').eq('user_id', user.id).maybeSingle();
      if (gone()) return;
      if (e1) throw e1;
      if (row && 'version' in row) { const a2 = acc(); a2.mode = 'ver'; a2.ver = null; syncStore(); next = 'pull'; }
      else if (row && marker(row) !== acc().seen) { fails++; if (fails >= 3) { blocked = 'stuck'; return showBlocked(); } next = 'pull'; }
      else {
        const { data: up, error } = await sb.from('coach_state').upsert({ user_id: user.id, data: snap, updated_at: new Date().toISOString() }).select('updated_at').maybeSingle();
        if (gone()) return;
        if (error) throw error;
        done(marker({ updated_at: up?.updated_at, data: snap }));
      }
    }
  } catch (e) {
    if (gone()) return;
    console.warn('push failed', e?.code || '');
    setSt('저장 실패(다시 시도)'); pushT = setTimeout(pushGo, 5000);
  } finally {
    if (gone()) return;                            // 새 계정의 pushing·다시 받기는 건드리지 않음 (계정 바꿀 때 이미 초기화)
    pushing = false;
    if (next === 'pull') cloudPull(true);
    else if (pullAgain) { pullAgain = false; cloudPull(true); }
    else if (pushAgain) { pushAgain = false; cloudPush(true); }
  }
  function done(sv) {
    fails = 0; setKnown(sv); setBase(snap, sv); srvData = snap;
    // 보내는 동안 고친 게 있으면(같은 기기의 다른 탭 포함) 바뀜 표시를 켜 둔 채 다시 올림
    SY.dirty = editSeq !== seq || !SYNC.sameContent(S, snap);
    if (S.syncWhy) delete S.syncWhy;
    syncStore(); save('recv'); setSt(stOK());
    if (SY.dirty) cloudPush();
  }
}
async function askBlank() {
  if (busy()) return setSt('확인 필요 · 클라우드에 안 올라감', true);
  const n = srvData?.members?.length || 0;
  const ep = EP.take();
  const r = await ask([`이 기기 데이터가 비어 있어요.`, `클라우드의 회원 ${n}명 데이터를 지우고 비울까요?`], { okLabel: '클라우드도 비우기', fixLabel: '취소하고 클라우드 내용 받기', title: '클라우드 데이터를 비울까요?' });
  if (r === 'reload' || !EP.ok(ep) || !user || loggingOut) return;                      // 다른 탭이 저장함: 새로 읽은 내용으로 다음 올리기 때 다시 판단
  if (r === 'ok') { srvData = null; S.syncWhy = 'clear'; save('recv'); return pushGo(); }   // 서버가 비우기 직전 판을 이력에 남기게
  // 기본: 취소하고 클라우드 내용 받기
  SY.dirty = false; const a = acc(); a.ver = null; a.seen = null; syncStore();
  cloudPull(true);
}

// ---------- 충돌 화면 (R26·R27) ----------
function openConflict() {
  if (!conflict) return;
  const { r, picks } = conflict;
  const cards = r.conflicts.map(c => conflictCardHtml(SYNC.conflictCard(r, c.key), picks[c.key])).join('');
  openSheet('동기화 확인', `<p style="font-weight:700;margin:0 0 4px">폰과 PC에서 같은 회원을 다르게 고쳤어요</p>
  <p class="meta">회원마다 맞는 쪽을 골라 주세요. 다른 내용(레슨 처리, 다른 회원)은 이미 합쳤어요.<br>고르지 않은 쪽도 기록과 클라우드 이전 판에 남아요.</p>${cards}
  <div class="row" style="margin-top:14px"><button class="btn pri grow" data-act="syncApply" ${r.conflicts.every(c => picks[c.key]) ? '' : 'disabled'}>고른 대로 합치기</button><button class="btn" data-act="syncLater">나중에</button></div>`);
  $('shBody').dataset.lesson = '';
}
function conflictCardHtml(c, pick) {
  const plan = k => S.products.find(p => p.k === k)?.n || conflict.r.mine.products.find(p => p.k === k)?.n || conflict.r.theirs.products.find(p => p.k === k)?.n || '';
  const side = x => {
    const head = `<b>${x.side === 'mine' ? '이 기기' : '다른 기기'} (${esc(x.dev)})</b>${x.savedAt ? ` · ${esc(when(x.savedAt))}에 고침` : ''}`;
    let body;
    const sl = x.slots ? `<br>고정 시간 <b>${x.slots.map(s => `${DAYS[s.day]} ${esc(s.time)}`).join(', ') || '없음'}</b>` : '';
    if (c.kind === 'g') body = x.deleted ? '그룹반 삭제하기' : `반원 ${x.people}명${sl}${(x.left || []).map(p => `<br>${esc(p.name)} 남은 ${p.n}회`).join('')}`;
    else if (x.deleted) body = '삭제하기';
    else body = `${c.type === 'del' ? '남겨 두기 · ' : ''}${x.ended ? '<b>회원 종료</b> · ' : ''}등록 ${esc(x.total)}회 · ${md(x.since)} 시작${plan(x.plan) ? ' · ' + esc(plan(x.plan)) : ''} · 남은 ${x.left}/${esc(x.total)}`
      + sl
      + (x.pays || []).map(p => `<br>결제 ${md(p.date)} ${p.next ? '선결제 ' : ''}${esc(p.how || '')} ${won(p.amt)}${p.unused ? ' (아직 안 씀)' : ''}${p.only ? ' · <b>이 쪽에만 있음</b>' : ''}`).join('');
    body += (x.lessons || []).map(l => `<br>${md(l.date)} ${esc(l.time || '')} 레슨: ${esc(BADGE[l.status]?.[0] || (l.status === 'none' ? '없음(삭제)' : l.status))}${l.came ? ` (온 사람 ${esc(l.came.join(', '))})` : ''}`).join('');
    return `<button class="pick ${pick === x.side ? 'on' : ''}" data-act="syncPick" data-k="${esc(c.key)}" data-side="${x.side}" aria-pressed="${pick === x.side}">${head}<div class="meta">${body}</div></button>`;
  };
  const sub = c.type === 'del' ? (c.kind === 'g' ? ' — 한쪽에서 그룹반을 삭제했고, 다른 쪽에서 고쳤어요' : ' — 한쪽에서 회원을 삭제했고, 다른 쪽에서 고쳤어요') : '';
  return `<div class="card" style="margin-top:10px"><b>${esc(c.name)}</b>${esc(sub)}${side(c.mine)}${side(c.theirs)}${c.only ? '<p class="meta" style="margin-top:6px">고르지 않은 쪽의 고정 시간과 앞날 레슨은 빠져요. 처리한 레슨과 결제는 그대로예요.</p>' : c.kind === 'm' && c.type !== 'del' ? '<p class="meta" style="margin-top:6px">이 쪽에만 있는 결제는 고르지 않으면 빠져요(기록에는 남아요).</p>' : ''}</div>`;
}
async function applyConflict() {
  if (!conflict) return;
  const c = conflict;
  if (lastSv != null && lastSv !== c.sv) {         // 그사이 서버에 새 판이 생김: 옛 판으로 버전·기준본을 되돌리지 않고 다시 받아 합친다
    conflict = null; blocked = null; closeSheet();
    toast('클라우드에 새 내용이 있어 다시 확인할게요');
    return cloudPull(true);
  }
  // 고르는 동안 이 기기에서 고친 것(자동 생성 등)도 넣어 다시 합친다
  const r = T.merge(c.base, S, c.server, { owner: user.id, dev: DEV.id, devName: DEV.name });
  const miss = r.conflicts.filter(x => !c.picks[x.key]);
  if (miss.length) { c.r = r; openConflict(); return toast('새로 고를 항목이 있어요'); }
  const more = [], data = T.applyPicks(r, c.picks, { now: Date.now(), notes: more });
  { const seen = new Set(r.notes.map(n => JSON.stringify(n))); r.notes.push(...more.filter(n => !seen.has(JSON.stringify(n)))); }
  const big = noteLines(r.notes.filter(BIG), data);
  const dropped = r.conflicts.reduce((n, x) => n + SYNC.droppedPays(r, x.key, c.picks[x.key]).length, 0);
  conflict = null; blocked = null; closeSheet();
  applyMerged(data, r, c.server, c.sv, 'pick', r.conflicts.filter(x => x.kind === 'm').map(x => x.id));
  toast(`합쳤어요 · ${r.conflicts.length}건은 고르신 쪽으로 했어요${dropped ? ` · 고르지 않은 쪽 결제 ${dropped}건은 기록에 남았어요. 필요하면 다시 기록하세요` : ''}${big.length ? ` · ${big[0]}` : ''}`);
}

// ---------- 계정 확인 화면 (R20) ----------
function openAccount() {
  if (!acctCtx) return;
  const n = acctCtx.server?.members?.length || 0;
  openSheet('계정 확인', `<p style="font-weight:700;margin:0 0 6px">이 기기의 데이터는 다른 계정 것이에요</p>
  <p class="meta">이 기기에는 회원 ${S.members.length}명의 데이터가 있는데, 지금 로그인한 계정의 클라우드 데이터(회원 ${n}명)와 달라요.</p>
  <button class="btn pri" style="width:100%;margin-top:10px" data-act="accCloud">클라우드 데이터로 바꾸기${acctCtx.hasRow ? '' : ' (빈 상태)'}</button><p class="meta">이 기기 데이터는 "이전 상태"에 보관돼요</p>
  ${acctCtx.why === 'foreign' ? `<button class="btn" style="width:100%;margin-top:10px" data-act="accUpload">이 기기 데이터 올리기</button>` : ''}
  <button class="btn" style="width:100%;margin-top:10px" data-act="logout">로그아웃</button>`);
}
async function accChoose(kind) {
  const c = acctCtx; if (!c) return;
  if (kind === 'cloud') {
    acctCtx = null; blocked = null; closeSheet();
    backup(S, '계정 확인 · 클라우드로 바꿈');
    swapS({ ...blank(), ...clone(c.server || {}) }); S.owner = user.id; delete S.syncWhy;
    if (c.hasRow) { setKnown(c.sv); setBase(c.server, c.sv); } else { const a = acc(); a.ver = null; a.seen = null; }
    SY.dirty = false; syncStore(); save('recv'); render(); setSt(stOK());
    return toast('클라우드 데이터로 바꿨어요');
  }
  const n = c.server?.members?.length || 0;
  const ep = EP.take();
  const r = n ? await ask([`클라우드의 회원 ${n}명 데이터는 이전 판으로만 남아요.`, '이 기기 데이터를 올릴까요?'], { okLabel: '올리기', title: '이 기기 데이터 올리기' }) : 'ok';
  if (r === 'reload' || !EP.ok(ep) || !user) return;
  if (r !== 'ok') return openAccount();
  acctCtx = null; blocked = null; closeSheet();
  S.owner = user.id; S.syncWhy = 'import';
  if (c.hasRow) { setKnown(c.sv); setBase(c.server, c.sv); }
  SY.dirty = true; syncStore(); save('recv'); pushGo();
}

// ---------- 의도한 바꾸기: 파일 불러오기·되살리기 (R23·R24) ----------
// 올리기·받기가 진행 중이면 끝날 때까지 기다린 뒤 받는다 (최대 약 10초)
async function pullNow() {
  for (let i = 0; i < 100 && (pushing || pulling); i++) { if (pulling) await pulling.catch(() => { }); else await new Promise(r => setTimeout(r, 100)); }
  return cloudPull(true);
}
async function replaceIntended(d, why, kind) {
  const ep = EP.take();
  if (sb && user && !(await pullNow()) && navigator.onLine !== false) await pullNow();   // 최신 서버 버전 확인 (한 번 더 시도)
  if (!EP.ok(ep)) return toast('계정이 바뀌어 멈췄어요. 다시 해 주세요');
  const next = { ...blank(), ...clone(d) };
  next.hist = SYNC.unionHist(S.hist, next.hist);  // 기록은 잃지 않는다 (합집합)
  if (user) next.owner = user.id; else delete next.owner;
  next.hist.push({ t: Date.now(), ev: kind });
  backup(S, why, next);
  if (blocked === 'conflict' || blocked === 'later') { conflict = null; blocked = null; closeSheet(); }   // 바꾸기로 충돌 대신 정함
  swapS(next); S.syncWhy = kind;
  autoGen(); save(); render();
}
async function doRestore(at) {
  const b = bakList.find(x => String(x.at) === String(at)); if (!b) return;
  const r = await ask([`${when(b.at)} 상태로 되돌릴까요?`, `${sb && user ? '이 기기와 클라우드, 다른 기기 모두' : '이 기기가'} 이 상태로 바뀌어요. 그 뒤에 한 레슨 처리·결제는 빠지지만, 차감 기록은 그대로 남고 지금 상태는 "이전 상태"에 보관돼요.`], { okLabel: '되살리기', title: '이전 상태 되살리기' });
  if (r !== 'ok') return;
  await replaceIntended(b.data, '되살리기', 'restore');
  toast(`${when(b.at)} 상태로 되살렸어요`);
}

// 입력 창·확인 창이 닫힌 뒤: 미뤄 둔 바꾸기·합치기를 한다 (R8)
function sheetClosed() {
  if (recoveryShown) recoveryShown = false;      // 재설정 창을 닫아도 계정 화면에서 다시 열 수 있게 (recoveryPending)
  if (blocked === 'conflict') { blocked = 'later'; showBlocked(); }   // 닫기 = 나중에 (R13)
  uiFree();
}
function uiFree() { if (pendingApply && !busy()) { pendingApply = false; cloudPull(true); } }

// ---------- 받는 때 (R6) ----------
window.addEventListener('focus', () => sb ? cloudPull() : initCloud());
window.addEventListener('online', () => sb ? cloudPull(true) : initCloud());   // 오프라인으로 켰으면 연결될 때 다시 준비
// 같은 기기의 다른 탭이 저장하면: 이 탭의 데이터·동기화 정보를 다시 읽는다 (다른 탭에서 한 처리를 덮지 않게)
window.addEventListener('storage', e => {
  if (e.key === sKey()) { const n = loadSync(); SY.dirty = n.dirty; SY.acc = n.acc; }
  if (e.key === dKey() && e.newValue) reloadFromOtherTab(e.newValue);
});
// 다른 탭의 저장은 이미 이 기기(localStorage)에 들어가 있어 미룰 수 없다. 열린 시트·확인 창은 옛 데이터를 들고 있으므로
// 닫고(누르면 다른 탭 내용을 덮게 되므로) 새로 읽은 뒤 다시 누르게 안내한다
function reloadFromOtherTab(raw) {
  let next; try { next = { ...blank(), ...JSON.parse(raw) }; } catch (x) { return; }
  delete next.legacyTo;
  const wasAsk = !!askDone, wasSheet = $('sheet').classList.contains('open');
  if (askDone) askDone('reload');
  if (wasSheet) closeSheet();
  swapS(next); render();
  if (wasAsk || wasSheet) toast('다른 창에서 내용이 바뀌어 새로 불러왔어요. 다시 눌러 주세요');
}
// 화면이 보이는 동안 1분마다 서버 버전만 확인 (바뀌었을 때만 전체를 받음). 서버 준비 전이면 준비됐는지도 본다
setInterval(async () => {
  if (document.hidden || !sb || !user || pulling || pushing || blocked === 'conflict' || blocked === 'account') return;
  try {
    const a = acc();
    const { data, error } = await sb.from('coach_state').select('version,updated_at').eq('user_id', user.id).maybeSingle();
    if (error && noCol(error)) {                   // 서버 준비 전 (version 칸 없음): 시각만 본다
      if (a.mode !== 'basic') return;
      const { data: d2 } = await sb.from('coach_state').select('updated_at').eq('user_id', user.id).maybeSingle();
      if (d2 && a.seen && !a.seen.startsWith(d2.updated_at + '|')) cloudPull(true);
      return;
    }
    if (error) return;
    if (a.mode === 'basic') { cloudPull(true); return; }   // 서버가 준비됨 → 버전 확인으로 바꿈 (처음 맞추기)
    if (data && +data.version !== a.ver) cloudPull(true);
    else if (!pulledOK) cloudPull(true);
  } catch (e) { }
}, 60000);

// ---------- 시작 ----------
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
let genDone = false;
function startGen() { if (genDone) return; genDone = true; autoGen(); render(); }
// R15: 로그인한 기기는 첫 받기가 끝난 뒤 자동 생성 (5초 넘게 걸리면 기다리지 않음). 로그인 안 한 기기는 바로
const hasSession = (() => { try { return Object.keys(localStorage).some(k => /^sb-.*-auth-token$/.test(k)); } catch (e) { return false; } })();
render();
if (!window.APP_CONFIG?.SUPABASE_URL || !hasSession) startGen(); else setTimeout(startGen, 5000);
$('migErr').hidden = dKey() !== ACC.LEGACY;
loadBaks().then(async () => {
  bak37();
  if (MIG.status === 'kept' && MIG.data && MIG.to === ACC.dataKey(curUid)) backup(MIG.data, '옛 버전 데이터 (옮기지 않고 보관)');
  await secureLegacy();
  await loadLegacyFixed();
  if (tab === 'more') render();
});
// 옛 키 비우기 (결정 8-3): 복사본을 IndexedDB에 남겨 다시 읽어 확인 → 안 되면 공간이 될 때만 기기 저장소에 → 그 뒤에만 옛 키를 비운다
// 옛 데이터 원본은 IndexedDB 'legacy-backup'(:2…)에 { to, raw }로 고정 보관 (보관본 5개처럼 밀려나지 않음, 그 계정에만 보임)
async function secureLegacy() {
  if (!['copied', 'same', 'kept', 'failed'].includes(MIG.status) || !MIG.raw || !MIG.to) return;
  let ok = false;
  if (idbOK) {
    let k = 'legacy-backup';
    for (let i = 2; i < 20; i++) {
      const cur = await kvGet(k, true); if (cur === KV_FAIL) { k = null; break; }
      if (cur == null) break;
      const raw = typeof cur === 'string' ? cur : cur?.raw;
      if (raw === MIG.raw || (MIG.status === 'failed' && cur?.to === MIG.to)) { ok = true; k = null; break; }   // 이미 있음 (실패 모드는 처음 원본 하나만)
      k = 'legacy-backup:' + i;
    }
    if (k && await kvSet(k, { to: MIG.to, at: Date.now(), raw: MIG.raw })) ok = (await kvGet(k))?.raw === MIG.raw;
  }
  if (MIG.status === 'failed') return;              // 옛 키를 그대로 쓰는 중: 비우지 않음
  if (!ok) { try { const cur = localStorage.getItem(ACC.LEGACY_BAK); if (cur === MIG.raw) ok = true; else if (cur == null) { localStorage.setItem(ACC.LEGACY_BAK, MIG.raw); ok = localStorage.getItem(ACC.LEGACY_BAK) === MIG.raw; } } catch (e) { ok = false; } }
  if (ok) console.info('storage migrate: legacy secured', ACC.finishLegacy(LS, MIG));
  // 복사본을 못 남기면 옛 키를 그대로 둔다 (옛 키가 곧 복사본)
}
async function loadLegacyFixed() {
  const who = curUid, mine = ACC.dataKey(who), out = [];
  if (idbOK) for (let i = 1; i < 20; i++) {
    const k = i === 1 ? 'legacy-backup' : 'legacy-backup:' + i;
    const cur = await kvGet(k); if (cur == null) break;
    if (cur && typeof cur === 'object' && cur.to === mine) out.push({ k, at: cur.at || 0 });
  }
  if (who === curUid) { legacyFixed = out; if (tab === 'more') render(); }
}
async function doRestoreLegacy(k) {
  const cur = await kvGet(k); if (!cur || cur.to !== ACC.dataKey(curUid)) return;
  let d = null; try { d = JSON.parse(cur.raw); } catch (e) { } if (!d) return toast('읽을 수 없어요');
  delete d.legacyTo;
  const r = await ask(['옛 버전(옮기기 전) 원본으로 되돌릴까요?', `회원 ${(d.members || []).length}명. 차감 기록은 합쳐서 남고 지금 상태는 "이전 상태"에 보관돼요.`], { okLabel: '되살리기', title: '옛 버전 원본 되살리기' });
  if (r !== 'ok') return;
  await replaceIntended(d, '옛 버전 원본 되살리기', 'restore');
}
if (LINK_ERR) { setTimeout(() => toast('메일 링크가 만료됐거나 이미 썼어요. 로그인 화면에서 비밀번호 재설정을 다시 요청해 주세요'), 500); try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { } }
initCloud();
const dayCheck = () => { if (ymd(new Date()) !== TODAY) { TODAY = ymd(new Date()); autoGen(); render(); } };
setInterval(dayCheck, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { dayCheck(); sb ? cloudPull() : initCloud(); } }); // 폰을 다시 켰을 때 바로 날짜 반영·받기

// ---------- 다른 방식에서 회원 불러오기 (엑셀·CSV·텍스트) ----------
const IMP_FIELDS = [
  ['name', '이름 *', /이름|성명|회원|name/i],
  ['day', '요일', /요일|day/i],
  ['time', '시간', /시간|시각|time/i],
  ['type', '형태 (1:1~4:1)', /형태|유형|인원|구분|type/i],
  ['freq', '주N회', /주\s*\d|횟수|주.?회|빈도/],
  ['count', '현재 회차', /회차|진행|사용|count/i],
  ['phone', '연락처', /연락|전화|휴대|핸드폰|phone|tel/i],
  ['pay', '결제일', /결제|입금|등록일|pay/i],
  ['memo', '메모', /메모|비고|특이|note|memo/i],
];
let IMP = null; // { rows, head, map, recs }

function impEntryHtml() {
  return `<p class="meta">엑셀·구글시트로 관리하셨다면 파일을 그대로 올리고 열만 맞춰 주세요. 메모·카톡에 적어두셨다면 붙여넣기로 한 번에 읽어요.</p>
  <h2 style="margin-top:14px">1. 엑셀·구글시트 파일</h2>
  <label for="impSheet">파일 선택 (.xlsx · .csv)</label><input type="file" id="impSheet" accept=".csv,.xlsx,.xls,text/csv">
  <p class="meta">구글시트는 [파일 → 다운로드 → .xlsx 또는 .csv]로 받은 뒤 올리세요.</p>
  <h2 style="margin-top:14px">2. 표준 양식</h2>
  <p class="meta">새로 정리하신다면 양식을 받아 채운 뒤 위 1번으로 올리세요.</p>
  <button class="btn" data-imp="tpl">양식 받기 (엑셀에서 열림)</button>
  <h2 style="margin-top:14px">3. 텍스트 붙여넣기</h2>
  <label for="impText">한 줄에 한 명씩</label>
  <textarea id="impText" placeholder="김철수 화 19:00 주1회 3회차 010-1234-5678&#10;이영희·박민수 목 20:30 2:1 주2회 5회&#10;정하늘 월수 18:00 1:1 2회"></textarea>
  <button class="btn pri" data-imp="readText" style="margin-top:10px">읽어보기</button>`;
}
function openImport() { openSheet('회원 불러오기', impEntryHtml()); bindImp(); }
function bindImp() {
  const f = $('impSheet'); if (f) f.onchange = () => readSheetFile(f.files[0]);
  document.querySelectorAll('[data-impcol]').forEach(s => s.onchange = () => { IMP.map[s.dataset.impcol] = s.value === '' ? -1 : +s.value; impBuild(); impPreview(); });
  const hr = $('impHead'); if (hr) hr.onchange = () => { IMP.head = +hr.value; impGuess(); impBuild(); impPreview(); };
}

// CSV 파서 (따옴표·쉼표·줄바꿈 처리)
function parseCSV(t) {
  t = t.replace(/^\uFEFF/, ''); const out = []; let row = [], cur = '', q = false;
  const sep = (t.split('\n')[0].match(/\t/g) || []).length > (t.split('\n')[0].match(/,/g) || []).length ? '\t' : ',';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
    if (c === '"') q = true; else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); out.push(row); }
  return out.filter(r => r.some(x => String(x).trim()));
}
async function readSheetFile(file) {
  if (!file) return;
  try {
    let rows;
    if (/\.xlsx?$/i.test(file.name)) {
      toast('엑셀 파일을 읽는 중이에요…');
      const X = await import('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/xlsx.mjs');
      const wb = X.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      rows = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }).filter(r => r.some(x => String(x).trim()));
    } else {
      const buf = await file.arrayBuffer();
      let t = new TextDecoder('utf-8').decode(buf);
      if (t.includes('\uFFFD')) t = new TextDecoder('euc-kr').decode(buf); // 한글 엑셀 CSV
      rows = parseCSV(t);
    }
    if (!rows.length) return toast('빈 파일이에요');
    rows = rows.map(r => r.map(x => String(x ?? '').trim()));
    const sc = r => r.filter(x => IMP_FIELDS.some(f => f[2].test(x))).length;
    let hi = 0; rows.slice(0, 10).forEach((r, i) => { if (sc(r) > sc(rows[hi])) hi = i; });
    IMP = { rows, head: hi, map: {}, recs: [] };
    impGuess(); impBuild(); impMapSheet();
  } catch (e) { console.log(e); toast('파일을 읽지 못했어요. 인터넷 연결을 확인하거나 .csv로 저장해 올려주세요'); }
}
function impGuess() {
  const h = IMP.rows[IMP.head] || []; IMP.map = {};
  for (const [k, , re] of IMP_FIELDS) { const i = h.findIndex((x, j) => re.test(x) && (k === 'time' || !Object.values(IMP.map).includes(j))); IMP.map[k] = i; }
  if (IMP.map.name < 0) IMP.map.name = 0;
}
function impMapSheet() {
  const h = IMP.rows[IMP.head] || [], cols = Math.max(...IMP.rows.map(r => r.length));
  const opt = sel => `<option value="">— 없음 —</option>` + Array.from({ length: cols }, (_, i) => `<option value="${i}" ${sel === i ? 'selected' : ''}>${String.fromCharCode(65 + (i % 26))}열 · ${esc(h[i] || '(제목 없음)')}</option>`).join('');
  openSheet('열 맞추기', `<p class="meta">왼쪽 항목이 파일의 어느 열인지 골라주세요. 제목을 보고 미리 맞춰뒀어요.</p>
  <label for="impHead">제목 줄</label><select id="impHead">${IMP.rows.slice(0, 10).map((r, i) => `<option value="${i}" ${i === IMP.head ? 'selected' : ''}>${i + 1}번째 줄 · ${esc(r.filter(Boolean).slice(0, 3).join(', '))}</option>`).join('')}</select>
  ${IMP_FIELDS.map(([k, n]) => `<label>${n}</label><select data-impcol="${k}">${opt(IMP.map[k])}</select>`).join('')}
  <p class="meta" style="margin-top:8px">요일·시간이 한 칸에 같이 있으면("화 19:00") 둘 다 같은 열로 고르면 돼요.</p>
  <div id="impPrev"></div>`);
  bindImp(); impPreview();
}

// 한 줄(또는 한 행)을 회원 정보로 해석
function parseLine(s) {
  s = String(s || '').replace(/\s+/g, ' ').trim(); if (!s) return null;
  const r = { days: [], time: '', type: '', freq: 0, count: null, phone: '', pay: '' };
  let t = s; const cut = m => { t = t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length); };
  const ph = t.match(/01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/); if (ph) { r.phone = ph[0].replace(/\D/g, ''); cut(ph); }
  const ty = t.match(/(?<![\d:])([1-8])\s*[:대]\s*1(?![\d:])/); if (ty) { r.type = ty[1] + ':1'; cut(ty); }
  const fq = t.match(/주\s*([1-7])\s*회/); if (fq) { r.freq = +fq[1]; cut(fq); }
  const pd = t.match(/(\d{1,2})\s*[\/.월]\s*(\d{1,2})\s*일?\s*(?:카드\s*결제|카드|카|입금|입|결제)/); if (pd) { r.pay = `${TODAY.slice(0, 4)}-${pd[1].padStart(2, '0')}-${pd[2].padStart(2, '0')}`; cut(pd); }
  const tm = t.match(/(오후|오전)?\s*(\d{1,2}):(\d{2})/) || t.match(/(오후|오전)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분|\s*(반))?/);
  if (tm) {
    let hh = +tm[2], mm = tm[3] ? +tm[3] : (tm[4] ? 30 : 0);
    if (tm[1] === '오후' && hh < 12) hh += 12; else if (!tm[1] && hh >= 1 && hh <= 5) hh += 12; // 1~5시는 오후로 봐요
    if (hh < 24 && mm < 60) { r.time = String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0'); cut(tm); }
  }
  const cn = t.match(/(\d{1,2})\s*회\s*(?:차|째|진행|사용)?/); if (cn) { r.count = +cn[1]; cut(cn); }
  const dm = t.match(/(?<![가-힣])([월화수목금토일](?:\s*[,·\/]?\s*[월화수목금토일])*)\s*(?:요일)?(?=\s|$|\d)/);
  if (dm) { r.days = [...new Set(dm[1].replace(/[^월화수목금토일]/g, '').split('').map(c => DAYS.indexOf(c)))]; cut(dm); }
  r.name = t.replace(/[()\[\]]/g, ' ').replace(/결제|입금|완료|레슨|회원님?|님/g, ' ').replace(/\s+/g, ' ').trim().replace(/\s*[,&\/·]\s*|\s*와\s+/g, '·').replace(/·+/g, '·').replace(/^·|·$/g, '');
  { const w = r.name.split(' '); if (!r.name.includes('·') && w.length > 1 && w.length === T.typeN(r.type)) r.name = w.join('·'); }   // 빈칸만으로는 나누지 않는다("홍 길동"). "2:1 김철수 이영희"처럼 인원이 맞을 때만
  if (!r.type) r.type = Math.min(4, T.names(r.name).length || 1) + ':1';
  return r;
}
function impBuild() {
  const M = IMP.map, g = (row, k) => M[k] >= 0 ? (row[M[k]] || '') : '';
  IMP.recs = IMP.rows.slice(IMP.head + 1).map(row => {
    const name = g(row, 'name'); if (!name || /^합계|^총/.test(name)) return null;
    const p = parseLine([g(row, 'day'), M.time !== M.day ? g(row, 'time') : '', g(row, 'type'), g(row, 'freq') && !/주/.test(g(row, 'freq')) ? '주' + g(row, 'freq') + '회' : g(row, 'freq')].join(' ')) || {};
    const c = g(row, 'count').match(/\d+/), pay = g(row, 'pay').match(/(\d{4})?\D*?(\d{1,2})\D+(\d{1,2})/);
    const ty = g(row, 'type').match(/(?<!\d)([1-4])\s*[:대]\s*1(?!\d)/) || g(row, 'type').match(/^\s*([1-4])\s*(?:인|명)?\s*$/);   // "30분", "월4회", "초급3"은 인원이 아니다
    return { name: name.replace(/\s*[,&\/]\s*/g, '·'), days: p.days || [], time: p.time || '', type: ty ? ty[1] + ':1' : (p.type && p.type !== '1:1' ? p.type : (name.includes('·') || /[,&\/]/.test(name) ? '2:1' : '1:1')), freq: p.freq || 0, count: c ? +c[0] : null,
      phone: g(row, 'phone').replace(/\D/g, ''), pay: pay ? `${pay[1] || TODAY.slice(0, 4)}-${pay[2].padStart(2, '0')}-${pay[3].padStart(2, '0')}` : '', memo: g(row, 'memo') };
  }).filter(Boolean);
}
function impPlan(r) {
  if (!S.products.length) S.products = defaultProducts();
  const wkend = r.days.length && r.days.every(d => d === 0 || d === 6);
  const c = (r.freq || Math.max(1, r.days.length)) >= 2 ? 8 : 4;
  const form = T.TYPES.includes(r.type) ? r.type : '1:1';
  const ok = p => (p.form ? p.form === form : p.n.includes(form)) && +p.c === c;
  return S.products.find(p => ok(p) && (wkend ? p.n.includes('주말') : !p.n.includes('주말'))) || S.products.find(ok) || S.products[0];
}
function impPreview() {
  const box = $('impPrev') || $('shBody'), R = IMP.recs;
  const exist = impExist();
  const html = `<h2 style="margin-top:16px">미리보기 <small>${impN(R)}명</small></h2>
  ${R.length ? `<div class="card" style="padding:4px 0">${R.slice(0, 30).map(r => { const p = impPlan(r); return `<div class="li" style="cursor:default;display:block"><div class="grow"><b>${esc(r.name)}</b>${exist.has(r.name) ? ' <span class="b miss">이미 있음</span>' : ''}<div class="meta">${r.days.length ? r.days.map(d => DAYS[d]).join('') : '요일 ?'} ${esc(r.time || '시간 ?')} · ${esc(r.type)} · ${esc(p?.n || '')}${r.count != null ? ' · ' + r.count + '회 진행' : ''}${r.pay ? ' · 결제 ' + md(r.pay) : ''}</div></div></div>`; }).join('')}${R.length > 30 ? `<p class="meta" style="padding:8px 16px">외 ${R.length - 30}명</p>` : ''}</div>
  <p class="meta">"이미 있음"은 건너뛰어요. 요일·시간이 없으면 회원만 등록되고, 나중에 회원 화면에서 고정 시간을 넣으면 돼요.</p>
  <button class="btn pri" data-imp="apply" style="margin-top:10px;width:100%">${impN(R.filter(r => !exist.has(r.name)))}명 불러오기</button>` : '<p class="meta">읽은 회원이 없어요. 열을 다시 맞춰주세요.</p>'}`;
  if ($('impPrev')) $('impPrev').innerHTML = html; else { box.innerHTML = html + `<button class="btn" data-imp="back" style="margin-top:8px;width:100%">다시 입력</button>`; }
}
// 이미 있는 이름. 나눠 저장한 팀은 "가·나"로 적힌 줄도 이미 있는 것으로 본다
const impNames = r => { const nm = T.names(r.name); return nm.length > 1 && nm.length < 5 && new Set(nm).size === nm.length ? nm : [r.name]; }, impN = rs => rs.reduce((a, r) => a + impNames(r).length, 0);
function impExist() { const o = new Set(S.members.map(m => m.name)); for (const m of S.members) if (m.team) { if (m.pair?.n) o.add(m.pair.n); o.add(T.teamOf(S, m).map(x => x.name).join('·')); } return o; }
function impApply() {
  if (!S.products.length) S.products = defaultProducts();
  if (!S.venue?.name) S.venue = { name: '내 테니스장', lesson: '' };
  const exist = impExist(); let n = 0, ns = 0;
  for (const r of IMP.recs) {
    if (exist.has(r.name)) continue; exist.add(r.name);
    const p = impPlan(r);
    const m = { id: uid('m'), name: r.name, type: r.type, phone: r.phone, memo: r.memo || '', rest: '', plan: p?.k || '', total: p?.c || 4, base: r.count || 0, since: TODAY, notes: [] };
    S.members.push(m); n++;
    if (r.time) for (const d of r.days) { const s = { id: uid('s'), mid: m.id, day: d, time: r.time, dur: 30 }; S.slots.push(s); ns++; }
    const nm = impNames(r), team = [m]; if (nm.length > 1) {   // 여러 분이 적힌 줄은 처음부터 한 분씩 저장한다
      Object.assign(m, { name: nm[0], type: nm.length + ':1', team: T.teamId(m) }); const sl = S.slots.filter(s => s.mid === m.id);
      for (const x of nm.slice(1)) { const y = { ...m, id: uid('m'), name: x, phone: '', notes: [] }; S.members.push(y); team.push(y); n++; for (const s of sl) S.slots.push({ ...s, id: uid('s'), mid: y.id }); }
    }
    if (r.pay) for (const y of team) S.payments.push({ id: uid('p'), mid: y.id, date: r.pay, how: '불러오기', plan: m.plan, amt: priceOf(p, y) });
  }
  for (const ym of S.gen) if (ym >= TODAY.slice(0, 7)) genMonth(ym, TODAY);
  autoGen(); save(); IMP = null; closeSheet(); render();
  toast(`회원 ${n}명 · 고정 시간 ${ns}개를 불러왔어요`);
}
function impTemplate() {
  const rows = [['이름', '요일', '시간', '형태', '주N회', '현재 회차', '연락처', '결제일', '메모'],
    ['김철수', '화', '19:00', '1:1', '1', '3', '010-1234-5678', '2026-12-01', '백핸드 교정 중'],
    ['이영희·박민수', '월수', '20:30', '2:1', '2', '5', '', '', '부부']];
  const csv = '\uFEFF' + rows.map(r => r.map(x => /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = '회원_불러오기_양식.csv'; a.click();
  toast('양식을 받았어요 · 예시 2줄은 지우고 채워주세요');
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-imp]'); if (!b) return;
  const a = b.dataset.imp;
  if (a === 'open') return openImport();
  if (a === 'tpl') return impTemplate();
  if (a === 'back') return openImport();
  if (a === 'apply') return impApply();
  if (a === 'readText') {
    const lines = ($('impText').value || '').split('\n').map(x => x.trim()).filter(Boolean);
    if (!lines.length) return $('impText').focus();
    IMP = { rows: [['원문'], ...lines.map(l => [l])], head: 0, map: {}, recs: lines.map(parseLine).filter(r => r && r.name) };
    openSheet('불러오기 확인', ''); impPreview();
  }
});

// ================= 1단계 확장: 일정표 · 예상 내 수입 · 출석 그래프 · 가입 정보 · 매너 한 줄 =================
var weekView = isPC() ? 'wk' : 'list', gridOff = 0;
var REGIONS = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'];

// ---------- 오늘의 매너 한 줄 (문구는 manner.js, 회원 화면의 초보 매너 Q&A와 같음) ----------
// 직접 끈 분만 꺼 둔다. 전에 정한 간격(sec)은 쓰지 않지만 지우지 않는다. 직접 적은 문구(custom)는 함께 돌아가며 나온다
function quoteOn() { return S.qcfg?.on !== false; }
function showQuote() {
  const el = $('quote'); if (!el) return;
  const c = (S.qcfg?.custom || []).filter(Boolean), t = pickOf([...MANNERS.map(m => m.t), ...c], TODAY); if (el.dataset.t === t) return;
  el.dataset.t = t; el.innerHTML = `<span class="a">${c.includes(t) ? '오늘의 한 줄' : '오늘의 테니스 매너'}</span><span class="q">${esc(t)}</span>`;
}
function quoteSettingsHtml() {
  const c = S.qcfg || {};
  return `<div class="card"><label class="ck" style="margin-top:0"><input type="checkbox" id="qOn" ${quoteOn() ? 'checked' : ''}> 오늘 화면에 매너 한 줄 보이기</label>${quoteOn() ? `<label for="qCustom">우리 테니스장 문구 <small>한 줄에 하나</small></label><textarea id="qCustom" placeholder="예) 오늘도 즐겁게 한 게임!">${esc((c.custom || []).join('\n'))}</textarea><p class="meta">하루에 하나씩 바뀌어요. 적은 문구도 매너 ${MANNERS.length}가지와 함께 차례로 나와요.</p>` : ''}</div>`;
}

// ---------- 예상 내 수입 ----------
function ymOff(k) { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth() + k, 1)).slice(0, 7); }
function shareOf(amt) { const P = S.pay || {}; return P.mode === 'hour' ? 0 : Math.round((+amt || 0) * (+P.rate || 0) / 100); }
// 결제 1건의 내 수입. 그룹반은 정산 → 그룹반 정산에서 고른 방식 (same: 개인과 같음, rate: 그룹 비율, fix: 결제가 아니라 수업 1회당)
function payShare(p) { const P = S.pay || {}; return !p.gid || P.mode === 'hour' || !['rate', 'fix'].includes(P.gmode) ? shareOf(p.amt) : P.gmode === 'fix' ? 0 : Math.round((+p.amt || 0) * (+P.grate || 0) / 100); }
function gHow() { const P = S.pay || {}; return P.gmode === 'rate' ? ` · 그룹 ${+P.grate || 0}%` : P.gmode === 'fix' ? ` · 그룹 수업당 ${won(P.gfix)}` : ''; }
function lessonShare(l) { const P = S.pay || {}; return P.mode === 'hour' ? Math.round((+l.dur || 30) / 60 * (+P.hourly || 0)) : l.gid && P.gmode === 'fix' ? Math.round(+P.gfix || 0) : 0; }
function earnItems(ym) {
  const P = S.pay || {};
  if (P.mode === 'hour') return S.lessons.filter(l => l.date.startsWith(ym) && l.date <= TODAY && HELD.includes(l.status) && T.hourLead(S, l)).map(l => ({ d: l.date, t: `${packName(T.packOf(S, l).filter(x => HELD.includes(x.status)))} 레슨 ${l.time}`, v: lessonShare(l) }));   // 함께 한 팀은 한 번만
  const out = S.payments.filter(p => !p.un && p.date.startsWith(ym) && !(p.gid && P.gmode === 'fix')).map(p => ({ d: p.date, t: `${mem(p.mid)?.name || p.name || ''} 결제${p.gid ? ' (그룹)' : ''}`, v: payShare(p) }));
  if (P.gmode === 'fix') for (const l of S.lessons) if (l.gid && l.date.startsWith(ym) && l.date <= TODAY && l.status === 'ok') out.push({ d: l.date, t: `${labelOf(l)} 수업 ${l.time}`, v: lessonShare(l) });
  return out;
}
function sumV(a) { return a.reduce((s, x) => s + x.v, 0); }
// 지난달 같은 날짜까지와 비교 (정산 화면, 이번 달)
function earnDiff() {
  const dd = TODAY.slice(8), tot = sumV(earnItems(ymOff(0))), prev = sumV(earnItems(ymOff(-1)).filter(x => x.d.slice(8) <= dd)), diff = prev ? Math.round((tot - prev) / prev * 100) : null;
  return `<div class="meta">지난달 같은 기간 ${won(prev)}${diff !== null ? ` · <b class="${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '▲' : '▼'} ${Math.abs(diff)}%</b>` : ''}</div>`;
}
function openEarn() {
  const months = [-5, -4, -3, -2, -1, 0].map(k => ({ ym: ymOff(k), v: sumV(earnItems(ymOff(k))) }));
  const mx = Math.max(1, ...months.map(m => m.v));
  const cur = earnItems(ymOff(0)).sort((a, b) => b.d.localeCompare(a.d));
  const P = S.pay || {};
  openSheet('예상 내 수입', `<div class="calc">이번 달 누적<b>${won(sumV(cur))}</b><span class="meta">${P.mode === 'hour' ? `시급제 · 시간당 ${won(P.hourly)} · 레슨을 진행하면 쌓여요` : `비율제 · 결제액의 ${+P.rate || 0}%${gHow()} · 결제하면 바로 쌓여요${P.gmode === 'fix' ? ' (그룹은 수업할 때)' : ''}`}</span></div>
  <h2>최근 6개월</h2><div class="bars">${months.map(m => `<div class="bc"><i style="height:${Math.round(m.v / mx * 100)}%"></i><span>${+m.ym.slice(5)}월</span><small>${m.v >= 10000 ? Math.round(m.v / 10000) + '만' : m.v ? won(m.v) : ''}</small></div>`).join('')}</div>
  <h2>이번 달 내역</h2>${cur.length ? `<table class="tbl">${cur.map(x => `<tr><td>${md(x.d)}</td><td>${esc(x.t)}</td><td class="num">+${won(x.v)}</td></tr>`).join('')}</table>` : '<p class="meta">아직 내역이 없어요.</p>'}
  <p class="meta" style="margin-top:10px">정산 방식은 더보기 → 정산에서 바꿀 수 있어요. 회원에게는 보이지 않아요.</p>`);
}

// ---------- 레슨 일정표 (근태표 형식) ----------
function cellOf(l) {
  if (L.isGm(l)) return l.status === 'ok' ? ['cg', '보강'] : l.status === 'plan' ? ['cg2', '보강'] : ['cx', (l.why || '휴')[0]];
  const mk = l.kind === 'makeup';
  if (l.status === 'miss' || l.status === 'off') {
    if (l.gid) return ['cy', (l.why || '휴')[0]];
    { const x = L.mkOf(S, l); if (x) return ['cyd', `→\n${md(x.date)}`]; }
    if (l.mkSkip) return ['cx', (l.why || '휴')[0]];
    return ['cy', (l.why || '휴')[0]];
  }
  if (l.status === 'noshow') return ['cr', '노쇼'];
  if (l.status === 'ok') { const o = mk && L.mkFrom(S, l), n = numOf(l) || '✓'; return [mk ? 'cg' : 'cb', o ? `${md(o.date)}\n보${n}` : (mk ? '보' : '') + n]; }
  const o = mk && L.mkFrom(S, l); return [mk ? 'cg2' : 'cp', o ? `${md(o.date)}\n보강` : mk ? '보강' : '예정'];
}
function gridHtml(seg) {
  const b = new Date(); const d0 = new Date(b.getFullYear(), b.getMonth() + gridOff, 1);
  const ym = ymd(d0).slice(0, 7), N = new Date(d0.getFullYear(), d0.getMonth() + 1, 0).getDate();
  const ls = S.lessons.filter(l => l.date.startsWith(ym) && shown(l));
  const keys = [...new Set(ls.map(l => l.mid ? 'm:' + l.mid : 'g:' + l.gid))];
  const rows = keys.map(k => { const [t, id] = k.split(':'); const g = t === 'g' && grp(id); return { t, id, name: t === 'm' ? (mem(id)?.name || '?') : g ? `${g.name} ${gWhen(g).replace(/ \d\d:\d\d/g, '')}` : '그룹' }; }).sort((a, c) => a.name.localeCompare(c.name, 'ko'));
  const days = [...Array(N)].map((_, i) => ym + '-' + String(i + 1).padStart(2, '0'));
  const byKey = {}; for (const l of ls) { const k = (l.mid ? l.mid : l.gid) + '|' + l.date; (byKey[k] = byKey[k] || []).push(l); }
  const pend = ls.filter(l => cellOf(l)[0] === 'cy').length;
  return `<div class="hd"><div class="tt"><h1>${d0.getFullYear()}년 ${d0.getMonth() + 1}월</h1></div><button class="ib" data-x="gm" data-v="-1" aria-label="이전 달">${IC.l}</button><button class="ib" data-x="gm" data-v="1" aria-label="다음 달">${IC.r}</button><span class="sp pc"></span>${isPC() ? seg : ''}</div>${isPC() ? '' : seg}
  <div class="legend"><span class="cb">진행</span><span class="cg">보강</span><span class="cp">예정</span><span class="cy">보강 필요</span><span class="cyd">보강 잡힘</span><span class="cr">노쇼</span></div>
  ${pend ? `<p class="meta" style="margin:6px 4px">노란 칸 ${pend}개를 누르면 보강 날짜를 바로 잡을 수 있어요.</p>` : ''}
  ${rows.length ? `<div class="gridwrap"><table class="grid"><thead><tr><th class="nm">회원</th>${days.map(d => { const w = wdOf(d); return `<th class="${w === 0 ? 'sun' : w === 6 ? 'sat' : ''} ${d === TODAY ? 'today' : ''}">${+d.slice(8)}<small>${DAYS[w]}</small></th>`; }).join('')}</tr></thead>
  <tbody>${rows.map(r => `<tr><th class="nm">${esc(r.name)}${r.t === 'm' && waitOf(mem(r.id)) ? `<small class="gw">${waitTxt(waitOf(mem(r.id))).replace('재등록 ', '')}</small>` : ''}</th>${days.map(d => { const c = (byKey[r.id + '|' + d] || []).sort((a, x) => a.time.localeCompare(x.time)); if (!c.length) return '<td></td>'; const [cls, txt] = cellOf(c[0]); return `<td><button class="gc ${cls}" data-lesson="${esc(c[0].id)}" aria-label="${esc(r.name)} ${md(d)} ${esc(c[0].time)} ${esc(BADGE[c[0].status]?.[0] || '')}${mkTxt(c[0]) ? ' ' + esc(mkTxt(c[0])) : ''}">${esc(txt)}${c.length > 1 ? '<sup>+' + (c.length - 1) + '</sup>' : ''}</button></td>`; }).join('')}</tr>`).join('')}</tbody></table></div>` : '<div class="empty">이 달에는 레슨이 없어요.</div>'}`;
}

function scrollGridToday() { const w = document.querySelector('.gridwrap'), t = document.querySelector('.grid th.today'); if (w && t) w.scrollLeft = Math.max(0, t.offsetLeft - 130); }

// ---------- 회원 출석 그래프 ----------
function mondayOf(s) { const d = parseD(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); }
function attStats(m) {
  const held = S.lessons.filter(l => l.mid === m.id && HELD.includes(l.status) && l.status !== 'noshow' && l.date <= TODAY);
  const w0 = mondayOf(TODAY);
  const weeks = [7, 6, 5, 4, 3, 2, 1, 0].map(i => { const s = addDays(w0, -7 * i), e = addDays(s, 6); return { s, n: held.filter(l => l.date >= s && l.date <= e).length }; });
  let streak = 0; const ws = weeks.slice().reverse(); let i = ws[0].n ? 0 : 1; for (; i < ws.length && ws[i].n; i++) streak++;
  const month = held.filter(l => l.date.startsWith(TODAY.slice(0, 7))).length;
  const hours = held.reduce((a, l) => a + (+l.dur || 30), 0) / 60;
  return { weeks, streak, month, hours, total: held.length };
}
function attHtml(m) {
  const A = attStats(m), mx = Math.max(2, ...A.weeks.map(w => w.n));
  return `<h2>출석 현황</h2><div class="g3"><div class="calc">이번 달<b>${A.month}회</b></div><div class="calc">연속 출석<b>${A.streak}주</b></div><div class="calc">누적<b>${A.hours % 1 ? A.hours.toFixed(1) : A.hours}시간</b></div></div>
  <div class="bars" style="margin-top:10px">${A.weeks.map((w, i) => `<div class="bc ${i === 7 ? 'now' : ''}"><i style="height:${Math.round(w.n / mx * 100)}%"></i><span>${i === 7 ? '이번주' : md(w.s)}</span><small>${w.n || ''}</small></div>`).join('')}</div>`;
}
const pvPay = V => V.pay ? `<div class="card"><div class="kv"><span>다음 결제</span><b>${V.pay.done ? '결제 완료' : [V.pay.d ? dayK(V.pay.d) : '날짜 미정', V.pay.amt ? won(V.pay.amt) : ''].filter(Boolean).join(' · ')}</b></div>${V.rl ? `<div class="kv"><span>개인 사정 보강</span><b>${rlTxt(V.rl).slice(3)}</b></div>` : ''}${(V.off || []).map(x => `<div class="kv"><span>${md(x.d)} 휴강</span><b>${{ wait: `${md(x.by)}까지 답 받는 중`, want: '보강 날짜 정하는 중', no: '한 번 뒤로', mk: `${md(x.mt?.d || x.d)} 보강`, dc: `휴강 할인 ${won(x.amt)}` }[x.st]}</b></div>`).join('')}</div>` : '';
function openMemberView(id) {                      // 회원에게 실제로 보내는 내용(buildView)만으로 그린다
  const m = mvWho(id); if (!m) return; if (m.gp) return openGView(m);
  const V = MV.buildView(S, m, { notesFrom: mvLinkOf(id)?.notesFrom || TODAY, today: TODAY, rl: true, of: true }), P = { ok: '진행', noshow: '노쇼(차감)', miss: '회원 휴강', off: '휴강' };
  if (!V) return openSheet(`${m.name}님 화면 미리보기`, '<div class="empty">종료한 회원에게는 화면이 보이지 않아요.</div>');
  const li = (l, x) => `<div class="li m" style="cursor:default;grid-template-columns:58px 1fr"><span class="t">${md(l.d)}</span><span class="nm">${DAYS[wdOf(l.d)]}요일 ${esc(l.t)}${x ? `<small>${x}</small>` : ''}</span></div>`;
  const n = V.notes[0], nv = n?.c ? clipBtn(n.c) : '';
  openSheet(`${m.name}님 화면 미리보기`, `<p class="meta">회원님 화면에 나오는 내용이에요. ${V.pay ? '' : '결제 금액·'}연락처·메모는 보이지 않아요.</p>
  <div class="hero"><div class="k">${[V.place, V.coach].filter(Boolean).map(esc).join(' · ')}</div><div class="hi"><b style="font-size:20px">남은 레슨</b><div class="lf"><b style="font-size:52px;line-height:1">${V.left}회</b></div></div>${dotsHtml(m)}<div class="k">${V.total ? `${V.total}회 중 ${V.done}회를 마쳤어요` : ''}</div></div>
  <div class="card" style="margin-top:12px"><h2>레슨 노트 ${n ? `<small>${md(n.d)}</small>` : ''}</h2><p style="margin:0;overflow-wrap:anywhere">${n ? esc(n.t || (n.v ? '영상 링크' : '레슨 영상')) : '아직 보이는 노트가 없어요'}</p>${nv}</div>
  ${pvPay(V)}<h2>다가오는 레슨</h2>${V.next.length ? `<div class="list">${V.next.map(l => li(l, l.mf ? `${md(l.mf)}분 보강` : l.mk ? '보강' : '')).join('')}</div>` : '<div class="empty">예정된 레슨이 없어요.</div>'}
  <h2>이번 등록분</h2>${V.past.length ? `<div class="list">${V.past.map(l => li(l, `${l.n ? l.n + '회차 · ' : ''}${P[l.st] || ''}${l.mt ? ` → ${md(l.mt.d)} ${esc(l.mt.t)} 보강` : ''}${l.mf ? ` · ${md(l.mf)}분 보강` : l.mk ? ' · 보강' : ''}`)).join('')}</div>` : '<div class="empty">아직 지난 레슨이 없어요.</div>'}`);
}

function openGView(m) {                            // 그룹 반원 화면 미리보기
  const V = MV.buildGView(S, m.gp.g, m.gp.p, { today: TODAY, rl: true, of: true, ak: true }), P = { ok: '참석', abs: '결석', off: '휴강' }, back = { act: 'gpBack', id: m.id };
  if (!V) return openSheet(`${m.name}님 화면 미리보기`, '<div class="empty">반에서 뺀 반원에게는 화면이 보이지 않아요.</div>', back);
  const li = (l, x) => `<div class="li m" style="cursor:default;grid-template-columns:58px 1fr"><span class="t">${md(l.d)}</span><span class="nm">${DAYS[wdOf(l.d)]}요일 ${esc(l.t)}${x ? `<small>${x}</small>` : ''}</span></div>`;
  openSheet(`${m.name}님 화면 미리보기`, `<p class="meta">반원님 화면에 나오는 내용이에요. ${V.pay ? '' : '결제 금액·'}연락처·다른 반원 이름은 보이지 않아요.</p>
  <div class="hero"><div class="k">${[V.grp, V.place, V.coach].filter(Boolean).map(esc).join(' · ')}</div><div class="hi"><b style="font-size:20px">남은 레슨</b><div class="lf"><b style="font-size:52px;line-height:1">${V.left}회</b></div></div></div>
  ${pvPay(V)}${V.ask && akOn ? `<p class="meta">개인레슨 상담: <b>${V.ask.st === 'wait' ? '상담 요청됨' : V.ask.st === 'talk' ? '코치님이 확인했어요' : '상담 받기 버튼이 보여요'}</b></p>` : ''}<h2>다가오는 수업</h2>${V.next.length ? `<div class="list">${V.next.map(l => li(l, l.mk ? '보강' : l.abs ? (l.cut ? '불참 · 1회 차감' : '결석 예정') : '')).join('')}</div>` : '<div class="empty">예정된 수업이 없어요.</div>'}
  <h2>지난 수업</h2>${V.past.length ? `<div class="list">${V.past.map(l => li(l, P[l.st] + (l.mk ? ' · 보강' : ''))).join('')}</div>` : '<div class="empty">아직 지난 수업이 없어요.</div>'}`, back);
}

// ---------- 회원 화면 링크 (docs/spec/member-view.md). 링크 값은 만들 때 한 번만 보여 주고 어디에도 저장하지 않는다 ----------
const mvLinkOf = id => mvLinks?.find(k => k.mid === id);
// 회원 화면을 쓰는 사람: 회원이거나 그룹 반원(mid가 g:반:반원). 뺀 반원·없앤 반은 종료한 회원처럼 본다
const mvWho = id => mem(id) || (w => w?.p ? { id, name: w.p.name, rest: w.p.out || w.g.end ? '종료' : '', gp: w } : null)(MV.findWho(S, id));
let rlOn = false, rlNoAt = 0;                      // 서버가 휴강 규칙 확인(supabase-member-rule.sql)을 받을 수 있는지
let gOn = null;                                  // 서버가 반원 링크를 받을 수 있는지 (null: 아직 모름)
const mvReady = () => !!(sb && user) && acc().mode !== 'basic';
// 서버의 한 판(내용+버전)을 그대로 올린다. 그사이 버전이 바뀌면 서버가 거절(-1) → 다음에 받은 뒤 다시
async function mvPush() {
  if (!mvReady() || !mvSrc || Date.now() - mvNoAt < 600000) return null;
  const ep = EP.take(), src = mvSrc; mvDue = false;
  try { const n = await MV.pushViews(sb, src.data, src.ver, todayNow(), reqOn, cmtOn, ansOn, renOn && !!src.data.rnMv, rlOn, ofOn, akOn); if (!EP.ok(ep)) return null; if (n === -1) mvDue = true; return n; }
  catch (e) { if (!EP.ok(ep)) return null; mvDue = true; if (e.code === 'NO_SQL') mvNoAt = Date.now(); else console.info('member view push failed', e.code || ''); return null; }
}
// ---------- 레슨 변경 신청 (docs/spec/member-request-handoff.md) ----------
// 회원은 신청만 남긴다. 서버에 승인을 먼저 적고(true일 때만) 이 기기에서 레슨을 바꾼다. 바꾼 기록에는 via 'req'가 남는다
async function reqLoad(force) {
  if (!mvReady() || Date.now() - reqNoAt < 600000 || (!force && Date.now() - reqAt < 5000)) return false;
  const ep = EP.take(), g = ++reqGen; reqAt = Date.now();
  try {
    const r = await MV.listRequests(sb); if (!EP.ok(ep) || g !== reqGen) return false;   // 그사이 승인·거절했거나 더 새로 받는 중이면 늦게 온 목록은 버린다
    reqs = r || []; if (!reqOn) { reqOn = true; mvDue = true; }   // 처음 성공: 회원 화면에 신청 버튼이 보이게 한 번 더 올림
  } catch (e) { if (!EP.ok(ep)) return false; if (e.code === 'NO_SQL') { reqNoAt = Date.now(); reqOn = false; reqs = []; } if (g === reqGen) reqFill(); return false; }
  if (RL.ruleOf(S) && !rlOn && Date.now() - rlNoAt > 600000) try { const y = await MV.ruleReady(sb); if (!EP.ok(ep)) return false; if (y) { rlOn = true; mvDue = true; } else rlNoAt = Date.now(); } catch (e) { if (!EP.ok(ep)) return false; }   // 처음 성공: 회원 화면에 규칙이 보이게 한 번 더 올림
  reqFill(); return true;
}
// 승인은 됐는데 일정이 안 바뀐 신청: 레슨이 그대로이고 신청으로 바꾼 기록이 없음 (바꾼 뒤 되돌린 것은 빼기). 다른 기기가 막 저장하는 중일 수 있어 1분 기다림
// 그룹 반원의 불참 신청(kind 'abs')은 회원 레슨과 자리가 달라 따로 본다
const rqG = r => { const w = String(r.mid).startsWith('g:') ? MV.findWho(S, r.mid) : null; return w?.g ? w : null; };
const rqName = r => mem(r.mid)?.name || rqG(r)?.p.name || '';
const rqSt = r => MV.requestState(S, r);
const CUT_RE = '보강 횟수나 기한을 넘겨 1회 차감으로 처리했어요', reqCutR = r => r.kind !== 'abs' && r.st !== 'wait' && r.reply === CUT_RE;   // 횟수 차감으로 답한 신청 (시간 변경은 서버에 'no'로 남는다)
function reqLate(r) { return (r.st === 'ok' || reqCutR(r)) && rqSt(r) === 'ready' && !(S.hist || []).some(e => e.rid === r.id) && (reqMine.has(r.id) || Date.now() - Date.parse(r.doneAt) > 60000); }
function reqTodo() { return reqs.filter(r => (mem(r.mid) || (r.kind === 'abs' && rqG(r))) && (r.st === 'wait' || reqLate(r))); }
function reqBar() { const n = reqTodo().length; return n ? `<button class="btn ball w" id="rqBar" style="margin:0 0 12px" data-act="reqOpen">레슨 신청 ${n}건 확인하기</button>` : ''; }
let reqShown = 0;
function reqFill() {
  const el = $('rqList'), n = reqTodo().length;
  if (el && $('sheet').classList.contains('open') && !reqBusy && ![...el.querySelectorAll('input')].some(i => i.value || i === document.activeElement)) el.innerHTML = reqListHtml();   // 답을 적는 중이면 그대로 둔다
  if (n !== reqShown) { reqShown = n; if (tab === 'today' && user) render(); }
}
const dT = (d, t) => `${dayK(d)} (${DAYS[wdOf(d)]}) ${esc(t)}`;
// 그 시간에 겹치는 다른 레슨 이름. 아직 레슨을 만들지 않은 달은 고정 시간으로 본다
function reqClash(d, t, dur, lid, mid, who = mid || S.lessons.find(x => x.id === lid)?.mid) {   // who: 이 회원과 한 팀인 분들의 레슨은 겹침으로 보지 않는다
  const mn = x => +x.slice(0, 2) * 60 + +x.slice(3, 5), a = mn(t), hit = x => mn(x.time) < a + (dur || 30) && a < mn(x.time) + (x.dur || 30);
  const ls = S.lessons.filter(l => l.date === d && l.id !== lid && !(mid && l.mid === mid) && l.status !== 'miss' && l.status !== 'off' && shown(l) && hit(l) && !T.sameTeam(S, who, l.mid));
  const sl = S.gen.includes(d.slice(0, 7)) ? [] : S.slots.filter(s => s.day === wdOf(d) && !(s.skip || []).includes(d) && !(mid && s.mid === mid) && hit(s) && !T.sameTeam(S, who, s.mid) && (s.mid ? mem(s.mid) && !isEnd(mem(s.mid)) && !(d < mem(s.mid).since) : grp(s.gid) && !(d < grp(s.gid).since)));
  return [...new Set([...T.packs(S, ls), ...T.packs(S, sl)].map(p => `${packName(p)} ${p[0].time}${p.some(x => x.mid && waitOf(mem(x.mid))) ? ' (재등록 대기)' : ''}`))];
}
function reqListHtml() {
  const ls = reqTodo(); if (!ls.length) return '<div class="empty">확인할 신청이 없어요.</div>';
  return `<p class="meta">승인하면 일정이 바뀌고 회원님 화면에도 보여요. 횟수는 "횟수 차감"이나 "1회 차감" 버튼을 누를 때만 줄어요.</p>` + ls.map(r => {
    const id = esc(r.id), st = rqSt(r), l = S.lessons.find(x => x.id === r.lid), off = r.kind === 'off', late = r.st !== 'wait', w = rqG(r), rl = !w && l && st === 'ready' ? rlOf(l) : null;
    const B = (a, x, i, m) => `<button class="btn ${m === 'x' ? '' : 'pri'} w" style="margin-top:8px" data-act="${a}" data-id="${id}"${i == null ? '' : ` data-i="${i}"`}${m ? ` data-m="${m}"` : ''}>${x}</button>`;
    const ov = d => rl && (rl.over || (rl.by && d && d > rl.by ? 'day' : ''));   // 횟수나 기한을 넘겼는가
    const cutB = rl && (off ? ov() : (r.wants || []).some(w => ov(w.d))) ? `<button class="btn line w" style="margin-top:8px" data-act="reqCut" data-id="${id}">횟수 차감 (1회 사용)</button>` : '';
    let body;
    if (late) body = `<p class="over" style="margin:8px 0 0">${reqCutR(r) ? '1회 차감으로 답했지만 아직 차감되지 않았어요.' : '승인됐지만 일정이 아직 안 바뀌었어요.'}</p>${B('reqLate', reqCutR(r) ? '1회 차감하기' : w ? `불참으로 적기 (${st === 'ready' && RL.gHow(S, w.g, w.p, r.d) === 'cut' ? '1회 차감' : '보강 대기'})` : off ? (ov() ? '예외로 보강으로 바꾸기' : '회원 휴강으로 바꾸기') : `${dT(r.pick.d, r.pick.t)} · 이 시간으로 바꾸기`)}`;
    else if (st !== 'ready') body = `<p class="over" style="margin:8px 0 0">그사이 바뀐 레슨이에요. ${st === 'gone' ? '레슨이 지워졌어요.' : st === 'done' ? '이미 처리한 레슨이에요.' : `지금은 ${dT(l.date, l.time)}이에요.`}</p>`;
    else if (w) body = B('reqOk', RL.gHow(S, w.g, w.p, r.d) === 'cut' ? '불참 확인 (1회 차감)' : '불참 확인 (보강 대기)');
    else if (off) body = rl ? ov() ? B('reqOk', '예외로 보강 승인', null, 'x') + cutB : B('reqOk', '휴강으로 승인 (보강 1회 사용)') : B('reqOk', '휴강으로 승인 (차감 없음)');
    else body = (r.wants || []).map((w, i) => { const past = w.d < todayNow(), c = past ? [] : reqClash(w.d, w.t, l.dur, l.id); return past ? `<p class="meta" style="margin:8px 0 0">${dT(w.d, w.t)} · 지난 날짜</p>` : `${B('reqOk', `${dT(w.d, w.t)} ${ov(w.d) ? '예외로 승인' : '승인'}`, i, ov(w.d) ? 'x' : '')}${c.length ? `<p class="over" style="margin:4px 0 0">겹침: ${esc(c.join(', '))}</p>` : ''}`; }).join('') + cutB;
    const rs = `${rl ? `<div class="kv"><span>보강</span><b class="${rl.over ? 'over' : ''}">${rlTxt(rl).slice(3)}</b></div>` : ''}${r.ackAt ? `<div class="kv"><span>규정 확인</span><b>${ackT(r.ackAt)}</b></div>` : ''}`;
    return `<div class="card"><h2 style="margin-bottom:4px">${esc(rqName(r))}${w ? ` <small>${esc(w.g.name)}</small>` : ''}</h2><div class="kv"><span>원래 레슨</span><b>${dT(r.d, r.t)}</b></div><div class="kv"><span>신청</span><b>${w ? '불참' : off ? '이날 못 가요' : '시간 변경'}</b></div>${rs}${r.memo ? `<p style="margin:6px 0 0;overflow-wrap:anywhere">“${esc(r.memo)}”</p>` : ''}${body}
    ${late ? '' : `<button class="btn w" style="margin-top:8px" data-x="tog" data-v="rn-${id}">거절</button><div id="rn-${id}" hidden><label for="rt-${id}">회원님께 보낼 답 <small>선택</small></label><input id="rt-${id}" maxlength="100" placeholder="예: 그 시간은 레슨이 있어요"><button class="btn line w" style="margin-top:8px" data-act="reqNo" data-id="${id}">거절 보내기</button></div>`}</div>`;
  }).join('');
}
// mode: 'x' 예외로 승인, 'cut' 횟수 차감
async function reqDo(id, yes, i, reply, late, mode) {
  if (reqBusy) return;
  const ep = EP.take(), ok = () => EP.ok(ep) && !!user, r = reqs.find(x => x.id === id); if (!r) return;
  reqBusy = true; document.querySelectorAll('#rqList button').forEach(b => b.disabled = true);
  if (late && reqCutR(r)) mode = 'cut';
  const pick = r.kind === 'move' && mode !== 'cut' ? (late ? r.pick : r.wants?.[+i]) || null : null;
  let msg = '';
  try {
    if (yes) {
      // 다른 기기에서 바꾼 것이 있으면 먼저 받아야 한다 (옛 일정을 보고 승인하지 않게)
      for (let k = 0; k < 20 && ok() && (pushing || pulling); k++) await new Promise(x => setTimeout(x, 300));
      const got = ok() && await cloudPull(true); if (!ok()) return;
      if (!got) { msg = '연결을 확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요'; return; }
      if (pendingApply || blocked) { msg = '다른 기기에서 바뀐 내용이 있어요. 이 창을 닫았다가 다시 열어 주세요'; return; }
      if (rqSt(r) !== 'ready') { msg = '그사이 바뀐 레슨이에요. 일정을 다시 확인해 주세요'; return; }
      const l = S.lessons.find(x => x.id === r.lid), c = pick ? reqClash(pick.d, pick.t, l.dur, l.id) : [];
      const rl = !rqG(r) ? rlOf(l) : null, ov = rl && (rl.over || (rl.by && pick && pick.d > rl.by ? 'day' : ''));
      if (ov && !mode && !late) { msg = '그사이 보강 횟수나 기한이 바뀌었어요. 다시 확인해 주세요'; return; }
      if (mode === 'cut') {
        if (await ask([`${rqName(r)}님의 ${dayK(r.d)} 레슨을 1회 사용으로 처리해요.`, '회원님 화면에는 "1회 차감으로 처리했어요"라는 답이 보여요.'], { okLabel: '1회 차감', title: '횟수 차감' }) !== 'ok' || !ok() || rqSt(r) !== 'ready') return;
      }
      if (c.length && (await ask([`${dayK(pick.d)} ${pick.t}에 겹치는 레슨이 있어요: ${c.join(', ')}`, '그래도 이 시간으로 바꿀까요?'], { okLabel: '그래도 승인' }) !== 'ok' || !ok())) return;
      if (pick && L.inCur(mem(r.mid), l) && (!await preOk(mem(r.mid), pick.d, '그래도 승인') || !ok())) return;
    }
    if (!late) {
      let done;
      try { done = await MV.finishRequest(sb, id, mode === 'cut' ? r.kind !== 'move' : yes, mode === 'cut' ? { reply: CUT_RE } : yes ? { pick } : { reply: reply.trim() }); }
      catch (e) { if (!ok()) return; if (yes) reqMine.add(id); await reqLoad(true); msg = '서버 응답을 받지 못했어요. 신청이 아직 보이면 다시 눌러 주세요'; return; }
      if (!ok()) return;                           // 승인만 적히고 계정이 바뀜: 다음에 "아직 안 바뀜"으로 보임
      if (!done) { await reqLoad(true); msg = '회원님이 취소했거나 다른 기기에서 먼저 처리했어요'; return; }
      reqGen++;                                    // 처리 전에 시작한 목록 받기가 이 결과를 덮지 않게
      for (const x of [r, ...reqs]) if (x.id === id) Object.assign(x, { st: yes ? 'ok' : 'no', pick, ...(mode === 'cut' ? { reply: CUT_RE } : {}), doneAt: new Date().toISOString() });   // 받기 동안 목록이 새로 바뀌었을 수 있어 id로 찾는다
      if (yes) reqMine.add(id);
    }
    if (!yes) { msg = '거절했어요. 회원님 화면에 보여요'; return; }
    reqApply(r, pick, mode, late);
  } finally {
    if (EP.ok(ep)) { reqBusy = false; if ($('rqList') && $('sheet').classList.contains('open')) { $('rqList').innerHTML = reqListHtml(); if (!reqTodo().length) closeSheet(); } reqFill(); if (msg) toast(msg); }
  }
}
function reqApply(r, pick, mode, late) {                       // 기다리는 동안 S가 바뀌었을 수 있으니 레슨을 다시 찾는다
  const w = rqG(r), l = S.lessons.find(x => x.id === r.lid && (w ? x.gid === w.g.id : x.mid === r.mid)), name = rqName(r) || '회원';
  if (!l || rqSt(r) !== 'ready') return toast('승인했지만 그사이 레슨이 바뀌어 일정은 그대로 뒀어요. 확인해 주세요');
  const tell = '회원님 화면에는 "승인"으로 남으니 따로 알려 주세요';
  const mark = () => { const e = S.hist.slice(-4).reverse().find(e => e.lid === l.id && e.via === 'req'); if (e) e.rid = r.id; };   // 어느 신청으로 바꿨는지 (reqLate가 비교)
  if (w) {
    const how = RL.gHow(S, w.g, w.p, l.date); L.setGAbs(S, w.g, w.p, l, how, { ack: r.ackAt || undefined, rid: r.id, via: 'req' }); save(); render();
    return toast(`${name} ${md(r.d)} 불참 · ${how === 'cut' ? '1회 차감' : '보강 대기'}`, () => { if (!S.lessons.includes(l) || !S.groups.includes(w.g)) return false; L.setGAbs(S, w.g, w.p, l, '', { via: 'undo' }); save(); render(); }, null, `${name} ${md(r.d)} 불참 취소. ${tell}`);
  }
  const rl = rlOf(l), ex = mode === 'x' || (late && rl && (rl.over || (rl.by && pick && pick.d > rl.by)));
  if (mode === 'cut') { const u = cutL(l, 'req'); if (!u) return; mark(); save(); render(); cutToast(l, u); if (rnAsk(mem(l.mid))) openRn([l.mid]); return; }
  if (r.kind === 'off') {
    const res = setStatus(l, 'miss', '사정', 'req'); if (!res) return;
    if (rl) RL.mark(l, rl, { x: ex, ack: r.ackAt });
    mark();
    save(); render();
    return toast(`${name} ${md(r.d)} 회원 휴강 · ${rl ? ex ? '예외로 보강' : '보강 1회 사용' : '차감 없음'}`, () => { L.undoProcess(S, l, res); save(); render(); }, null, `${name} ${md(r.d)} 휴강 취소. ${tell}`);
  }
  const was = { pre: l.pre, moved: l.moved, mr: l.mr };
  const res = L.moveLesson(S, l, pick.d, pick.t, { via: 'req' }); if (res.err) return toast('일정을 바꾸지 못했어요. 레슨을 열어 직접 옮겨 주세요');
  if (rl) RL.mark(l, rl, { mv: 1, x: ex, ack: r.ackAt });
  mark();
  save(); render();
  toast(`${name} ${md(r.d)} ${r.t} → ${md(pick.d)} ${pick.t}`, () => {
    if (!S.lessons.includes(l) || L.moveLesson(S, l, r.d, r.t, { via: 'undo' }).err) return false;
    for (const k of ['pre', 'moved', 'mr']) if (was[k] === undefined) delete l[k]; else l[k] = was[k];
    save(); render();
  }, null, `${name} 시간 변경 취소. ${tell}`);
}
setInterval(() => { if (document.hidden) return; if (reqOn) reqLoad(); if (cmtOn) cmtLoad(); if (ansOn) ansLoad(); if (renOn) renLoad(); if (ofOn) offLoad(); if (akOn) askLoad(); }, 120000);
async function mvLoad(force) {
  if (!mvReady() || (!force && mvLinks && Date.now() - mvAt < 2000)) return;
  const ep = EP.take();
  if (gOn !== true && String($('mbView')?.dataset.mid).startsWith('g:')) { try { const g = await MV.groupReady(sb); if (!EP.ok(ep)) return; gOn = g; } catch (e) { if (!EP.ok(ep)) return; } }
  try { const r = await MV.listLinks(sb); if (!EP.ok(ep)) return; mvLinks = r || []; mvErr = ''; mvNoAt = 0; mvAt = Date.now(); }
  catch (e) { if (!EP.ok(ep)) return; mvErr = e.code === 'NO_SQL' ? 'NO_SQL' : 'net'; if (mvErr === 'NO_SQL') mvLinks = null; }
  mvFill();
}
function mvFill() {
  if ($('holList')) holFill();                     // 링크를 받아 온 뒤에야 물어볼 수 있는 회원인지 안다
  const el = $('mbView'), m = el && mvWho(el.dataset.mid); if (!m) return;
  el.innerHTML = mvCard(m); if ($('mbNote')) $('mbNote').textContent = mvNote(m);
  noteFill();                                      // 링크를 받아 온 뒤에야 회원에게 보이는 노트인지 안다
}
const mvNote = m => { const k = mvLinkOf(m.id); return k ? `${md(k.notesFrom)}부터 쓴 노트는 회원님 화면에도 보여요.` : ''; };
function mvCard(m) {
  const id = esc(m.id), k = mvLinkOf(m.id), pv = `<button class="btn w" style="margin-top:8px" data-x="mview" data-id="${id}">미리보기</button>`;
  const box = (t, b = '') => `<h2>회원 화면</h2><p class="meta">${t}</p>${b}`, again = '<button class="btn w" data-act="mvAgain">다시 확인</button>';
  if (!mvReady()) return box('로그인하면 회원님께 남은 횟수와 레슨 기록을 보는 링크를 보낼 수 있어요.', pv);
  if (mvErr === 'NO_SQL') return box('아직 준비 전이에요. 서버 준비(supabase-member.sql)를 한 번 실행하면 회원님께 링크를 보낼 수 있어요.', again + pv);
  if (mvBusy) return box('링크를 만드는 중이에요…');
  if (mvErr) return box('상태를 확인하지 못했어요. 인터넷 연결을 확인해 주세요.', again + pv);
  if (!mvLinks) return box('확인하는 중이에요…', pv);
  if (m.gp && !k && gOn === false) return box('아직 준비 전이에요. 서버 준비(supabase-member-group.sql)를 한 번 실행하면 반원님께도 링크를 보낼 수 있어요.', again + pv);
  if (!k) return isEnd(m) ? box('종료한 회원이라 링크를 만들 수 없어요.') : box(m.gp ? '반원님이 남은 횟수, 다음 수업, 참석 기록을 볼 수 있어요. 다른 반원 이름은 보이지 않아요.' : '회원님이 남은 횟수, 다음 레슨, 레슨 기록과 노트를 볼 수 있어요. 노트는 오늘 쓴 것부터 보여요.', `<button class="btn pri w" data-act="mvMake" data-id="${id}">초대 링크 만들기</button>` + pv);
  const st = isEnd(m) ? '<b>종료한 회원이라 지금은 회원님께 보이지 않아요.</b>' : k.locked ? '<b class="over">비밀번호를 5번 틀려 잠겼어요. 초기화하면 풀려요.</b>' : !k.on ? '<b class="over">회원님께 보일 내용이 아직 안 올라갔어요.</b>' : '';
  const kv = (a, b) => `<div class="kv"><span>${a}</span><b>${b}</b></div>`;
  return `<h2>회원 화면</h2>${st ? `<p style="margin:0 0 8px">${st}</p>` : ''}${kv('처음 연 시각', k.firstAt ? when(k.firstAt) : '아직 안 열었어요')}${kv('마지막으로 본 시각', k.lastAt ? when(k.lastAt) : '-')}
  ${!k.on && !isEnd(m) ? again : ''}<div class="g2" style="margin-top:8px">${isEnd(m) ? '' : `<button class="btn" data-act="mvMake" data-id="${id}">새 링크</button>`}<button class="btn" data-act="mvReset" data-id="${id}">비밀번호 초기화</button></div>
  ${isEnd(m) ? '' : pv}<button class="btn line w" style="margin-top:8px" data-act="mvCut" data-id="${id}">링크 끊기</button>`;
}
async function mvDo(id, fn, lines, okLabel, done) {
  const ep = EP.take();
  if (await ask(lines, { okLabel, title: okLabel }) !== 'ok' || !EP.ok(ep) || !mvReady()) return;
  let r; try { r = await fn(sb, id); } catch (e) { return EP.ok(ep) && toast('처리하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요'); }
  if (!EP.ok(ep)) return;
  toast(r ? done : '이미 끊긴 링크예요'); return mvLoad(true);
}
async function mvMake(id) {
  if (mvBusy) return;
  const ep = EP.take(), ok = () => EP.ok(ep) && !!user;
  if (mvLinkOf(id) && (await ask(['새 링크를 만들면 전에 보낸 링크와 비밀번호는 더 이상 쓸 수 없어요.', '회원님께 새 링크를 다시 보내 주세요.'], { okLabel: '새 링크 만들기', title: '새 링크' }) !== 'ok' || !ok())) return;
  mvBusy = true; mvFill();
  let token = '', msg = '';
  try {
    for (let i = 0; i < 20 && ok() && (SY.dirty || pushing || pulling); i++) { if (!pushing && !pulling && i % 5 === 0) pushGo(); await new Promise(r => setTimeout(r, 400)); }   // 방금 고친 내용이 서버에 올라간 뒤에
    if (!ok()) return;
    if (SY.dirty || pushing || pulling) msg = '아직 저장이 안 끝났어요. 이 창을 닫고 "저장됨"이 보이면 다시 눌러 주세요';
    else token = await MV.makeLink(sb, id);
  } catch (e) { msg = '링크를 만들지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요'; if (e.code === 'NO_SQL') mvErr = 'NO_SQL'; }
  if (!ok()) return;
  if (!token) { mvBusy = false; mvFill(); return toast(msg || '링크를 만들지 못했어요. 다시 눌러 주세요'); }
  let n = await mvPush();
  if (ok() && !(n > 0)) { await cloudPull(true); if (ok()) n = await mvPush(); }   // 다른 기기가 먼저 저장했으면 받은 뒤 한 번 더
  if (!ok()) return;
  mvBusy = false; await mvLoad(true);
  const m = mvWho(id); if (!ok() || !m) return;
  showText('회원 화면 링크', MV.inviteText(S, m, MV.linkUrl(token, location.href)));
  $('shBody').insertAdjacentHTML('afterbegin', `<p style="margin:0 0 10px"><b>${esc(m.name)}님께만 보내 주세요.</b> 이 링크는 지금 한 번만 보여요. 창을 닫으면 새로 만들어야 해요.</p>${n > 0 ? '' : '<p class="over" style="margin:0 0 10px">회원님께 보일 내용이 아직 안 올라갔어요. 인터넷이 연결되면 다시 올려요.</p>'}`);
  $('shBody').insertAdjacentHTML('beforeend', m.gp ? `<button class="btn w" style="margin-top:8px" data-act="gOne" data-g="${esc(m.gp.g.id)}" data-i="${m.gp.g.people.indexOf(m.gp.p)}">반원 정보로</button>` : `<button class="btn w" style="margin-top:8px" data-member="${esc(id)}" data-to="mv">회원 정보로</button>`);
}


// ---------- 레슨 클립 (clip.js, supabase-clip.sql) ----------
// 고른 영상은 저장을 누를 때 30초(또는 60초)로 줄여 올린다. 올리기가 끝난 뒤에만 노트를 남긴다(올리다 실패하면 적은 글과 고른 영상은 그대로)
let clip = null, clipBusy = false;               // clip: { mid, file, url, start, dur, blob·made: 줄여 둔 영상과 그 구간, job: 올리던 자리, fail: 올리다 실패함 }
const clipMin = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const clipRange = () => CLIP.range(clip.start, clip.dur, CLIP.secOf(S));
const clipKey = () => clipRange().map(x => x.toFixed(2)).join('~');
function clipUndo(c) { if (c.job?.p && sb && user) CLIP.remove(sb, c.job.p).catch(() => { }); c.blob = c.job = null; c.fail = false; }   // 줄여 둔 것을 버린다. 올라갔을 수도 있는 파일은 지운다 (답이 끊겨 모를 때도. 노트에 남긴 뒤에는 job이 비어 있다)
function clipReset() { if (clip) { URL.revokeObjectURL(clip.url); clipUndo(clip); } clip = null; }
function clipFill() { const el = $('clipBox'), m = el && mem(el.dataset.mid); if (m) el.innerHTML = clipBox(m); }
function clipBox(m) {
  if (clip && clip.mid !== m.id && !clipBusy) clipReset();
  const head = '<label>레슨 영상 <small>선택 · 최대 ' + CLIP.secOf(S) + '초 · 소리 없음</small></label>';
  if (clipBusy) return head + '<p class="meta hi" id="clipMsg" role="status">영상을 저장하는 중이에요…</p><progress id="clipP" max="100" value="0" style="width:100%;height:10px;accent-color:var(--ink)" aria-label="진행률"></progress>';
  if (!CLIP.ready(sb, user)) return head + '<p class="meta">로그인하고 인터넷에 연결되면 영상을 넣을 수 있어요.</p>';
  if (!clip) return head + `<p class="meta" style="margin-top:0">한 가지 동작을 여러 번, 전신이 나오게 찍어주세요.</p><div class="g2"><button class="btn" data-clip-pick="clipCam">지금 찍기</button><button class="btn" data-clip-pick="clipAlb">앨범에서 고르기</button></div>
  <input type="file" id="clipCam" accept="video/*" capture="environment" hidden><input type="file" id="clipAlb" accept="video/*" hidden><p class="meta" style="margin-bottom:0">${CLIP.KEEP_DAYS}일 동안 볼 수 있고 그 뒤에는 지워져요.</p>`;
  const max = CLIP.secOf(S), long = clip.dur > max + .05, [a, z] = clipRange();
  return head + `<video class="clip" id="clipV" src="${clip.url}#t=${a}" poster="${CLIP.BLANK}" muted playsinline preload="auto"></video>
  ${long ? `<label for="clipS">보낼 ${max}초 고르기 <small id="clipR">${clipMin(a)} ~ ${clipMin(z)}</small></label><input type="range" id="clipS" min="0" max="${Math.max(0, clip.dur - max).toFixed(1)}" step="0.1" value="${a}">` : `<p class="meta">길이 ${Math.max(1, Math.round(clip.dur))}초</p>`}
  ${clip.fail ? `<div id="clipNo" role="status" style="margin-top:8px"><p class="meta hi" style="margin:0 0 8px">영상을 올리지 못했어요. 줄여 둔 영상은 그대로 있어서 바로 다시 올릴 수 있어요.</p><button class="btn pri w" data-act="addNote" data-id="${esc(m.id)}">다시 올리기</button></div>` : ''}
  <div class="g2" style="margin-top:8px"><button class="btn" data-act="clipPlay">${long ? `고른 ${max}초 보기` : '영상 보기'}</button><button class="btn line" data-act="clipClear">영상 빼기</button></div>`;
}
async function clipPick(input) {
  const f = input.files?.[0], mid = $('clipBox')?.dataset.mid; input.value = ''; if (!f || !mid) return;
  if (!CLIP.typeOf()) return toast('이 브라우저에서는 영상을 줄일 수 없어요. 크롬이나 사파리를 최신으로 업데이트해 주세요');
  const m = mem(mid), ep = EP.take();
  if (!m.clipOk) {                                 // 회원마다 한 번만 묻고 날짜를 남긴다
    if (await ask([`${m.name}님께 레슨 촬영과 ${CLIP.KEEP_DAYS}일 보관을 알리고 동의를 받으셨나요?`, '미성년자라면 보호자의 동의가 필요해요. 다른 회원이 함께 찍히지 않았는지도 확인해 주세요.'], { okLabel: '동의 받았어요', title: '촬영 동의 확인' }) !== 'ok' || !EP.ok(ep)) return;
    const x = mem(mid); if (!x) return; x.clipOk = TODAY; save();
  }
  const url = URL.createObjectURL(f), v = document.createElement('video'); v.preload = 'metadata'; v.muted = true;
  const dur = await new Promise(r => { const t = setTimeout(() => r(0), 15000); v.onloadedmetadata = () => { clearTimeout(t); r(v.duration); }; v.onerror = () => { clearTimeout(t); r(0); }; v.src = url; });
  if (!dur || !isFinite(dur) || !EP.ok(ep)) { URL.revokeObjectURL(url); return EP.ok(ep) && toast('이 영상은 열 수 없어요. 다른 영상을 골라 주세요'); }
  clipReset(); clip = { mid, file: f, url, start: 0, dur }; clipFill(); clipFirst();
}
// 고르자마자 첫 장면이 보이게: 소리 없이 잠깐 재생했다 멈추고, 재생이 막히면 살짝 옮겨 장면을 그리게 한다
function clipFirst() {
  const v = $('clipV'); if (!v || !clip) return;
  const show = () => { if (!clip || v.ontimeupdate) return; v.pause(); v.currentTime = Math.max(.01, clipRange()[0]); };
  v.play().then(show, show);
}
function clipPlay() {
  const v = $('clipV'); if (!v || !clip) return; const [a, z] = clipRange();
  v.ontimeupdate = () => { if (v.currentTime >= z) { v.pause(); v.ontimeupdate = null; } };
  v.currentTime = a; v.play().catch(() => { });
}
const CLIP_ERR = { BROWSER: '이 브라우저에서는 영상을 줄일 수 없어요', READ: '영상을 읽지 못했어요. 다른 영상으로 해 주세요', HIDDEN: '화면이 꺼지거나 다른 앱으로 넘어가 멈췄어요. 화면을 켜 둔 채 다시 저장해 주세요', BIG: '영상이 너무 커요. 더 짧은 영상으로 해 주세요', PLAY: '이 화면에서는 영상을 처리할 수 없어요. 크롬이나 삼성 인터넷에서 매치업을 열어 다시 해 주세요', NO_SQL: '영상 저장소가 아직 준비 전이에요. supabase-clip.sql을 한 번 실행해 주세요', NET: '영상을 올리지 못했어요. 인터넷 연결을 확인하고 "다시 올리기"를 눌러 주세요' };
async function clipSave(mid, t, v, day = TODAY) {
  if (clipBusy || !clip) return;
  const ep = EP.take(), who = user?.id, up = TODAY, c0 = clip, btn = $('nSave'); clipBusy = true; if (btn) btn.disabled = true; clipFill();
  const say = (x, n) => { const el = $('clipMsg'), b = $('clipP'); if (el && el.textContent !== x) el.textContent = x; if (b && n !== undefined) b.value = n; }, C = window.APP_CONFIG || {};
  let c = null, code = '';
  try {
    const key = clipKey();
    if (!c0.blob || c0.made !== key) { clipUndo(c0); const blob = await CLIP.render(c0.file, c0.start, CLIP.secOf(S), (p, more) => { const n = Math.round(p * 100); say(`1/2 영상을 ${more ? '한 번 더 ' : ''}줄이는 중이에요 ${n}% · 화면을 켜 두세요`, n); }); c0.blob = blob; c0.made = key; c0.job = {}; }
    if (!EP.ok(ep)) return;
    const upP = p => { const n = Math.round(p * 100); say(`2/2 영상을 올리는 중이에요 ${n}% · 앱을 닫지 마세요`, n); }; c0.fail = false; upP((c0.job.off || 0) / c0.blob.size);
    c = await CLIP.upload(sb, who, c0.blob, up, { base: C.SUPABASE_URL, key: C.SUPABASE_KEY, job: c0.job, onProgress: upP, onWait: n => say(`인터넷이 끊겨 다시 시도하고 있어요 (${n}/3) · 앱을 닫지 마세요`), alive: () => EP.ok(ep) });   // 보관 기간은 올린 날부터
  } catch (e) { code = e.code && CLIP_ERR[e.code] ? e.code : 'NET'; c0.fail = !!c0.blob; }
  finally { clipBusy = false; if (!EP.ok(ep)) clipReset(); if (btn) btn.disabled = false; }
  if (!EP.ok(ep)) return;                          // 그사이 계정이 바뀜: 이 계정에는 남기지 않는다
  if (!c) { clipFill(); return toast(CLIP_ERR[code]); }
  const m = mem(mid); if (!m) { clipReset(); return toast('그사이 회원이 삭제돼 영상을 저장하지 않았어요'); }
  c0.job = null; noteAdd(m, { d: day, t, v, c }); clipReset(); save();
  if (memId === mid && $('sheet').classList.contains('open') && $('clipBox')) openMember(mid);
  toast('노트와 영상을 저장했어요');
}
const clipBtn = c => `<div class="cv"><button class="btn w" data-act="clipShow" data-u="${esc(c)}">영상 보기</button></div>`;
// ---------- 회원이 고른 재등록 의사 (docs/spec/stage3b.md) ----------
// 회원은 답만 남긴다. 일정·횟수·종료는 코치가 눌러야 바뀐다. 업장 정보에서 켰을 때만(S.rnMv) 회원 화면에 나간다
const REN_T = { go: '이어서 할게요', stop: '이번까지만 할게요', think: '아직 고민 중이에요' };
async function renLoad(force) {
  if (!mvReady() || !MV.listRenews || Date.now() - renNoAt < 600000 || (!force && Date.now() - renAt < 5000)) return false;
  const ep = EP.take(), g = ++renGen; renAt = Date.now();
  try {
    const x = await MV.listRenews(sb); if (!EP.ok(ep) || g !== renGen) return false;
    rens = x || []; if (!renOn) { renOn = true; mvDue = true; }   // 처음 성공: 회원 화면에 버튼이 보이게 한 번 더 올림
  } catch (e) { if (!EP.ok(ep)) return false; if (e.code === 'NO_SQL') { renNoAt = Date.now(); renOn = false; rens = []; } if (g === renGen) renFill(); return false; }
  renFill(); return true;
}
// 지금 등록분에 남긴 답만 쓴다. 새 등록분이 시작되면 옛 답은 저절로 안 쓰임
function renOf(m) { return S.rnMv && m ? rens.find(r => r.mid === m.id && r.s === (m.since || '') && REN_T[r.ans]) || null : null; }
// 코치님이 아직 안 보신 답: 확정 전이고 적어 둔 것과 다르거나, 확정하는 사이에 회원이 반대로 바꾼 것
function renNew(m) {
  const x = rnS(m), r = x && renOf(m); if (!r || r.ans === x.a) return false;
  if (x.a !== 'go' && x.a !== 'stop') return true;
  return r.ans !== 'think' && Date.parse(r.at) > Math.max(0, ...(S.hist || []).filter(e => e.ev === 'rn' && e.mid === m.id).map(e => e.t));
}
const renTxt = m => { const r = renOf(m); return r ? `회원 답: <b>${REN_T[r.ans]}</b> <small>${when(r.at)}</small>` : ''; };
function renFill() {
  for (const el of document.querySelectorAll('#shBody [data-ra]')) { const h = renTxt(mem(el.dataset.ra)); el.innerHTML = h; el.hidden = !h; }
  const n = S.members.filter(renNew).map(m => m.id + renOf(m).ans).join();
  if (n !== renShown) { renShown = n; if (tab === 'today' && user) render(); }
}
function renSetHtml() {
  const t = !mvReady() ? '로그인하면 쓸 수 있어요.' : !renOn ? '서버 준비(supabase-member-renew.sql)를 한 번 실행하면 쓸 수 있어요.' : '';
  return `<div class="card"><h2>재등록 의사 물어보기</h2><label class="ck" style="margin-top:0"><input type="checkbox" id="rnMv" ${S.rnMv ? 'checked' : ''} ${t && !S.rnMv ? 'disabled' : ''}> 회원 화면에서 물어보기</label><p class="meta" style="margin-bottom:0">1회 이하로 남은 회원님께 "이어서 할게요 / 이번까지만 할게요 / 아직 고민 중이에요"를 보여 줘요. 답이 와도 일정과 횟수는 그대로이고, 코치님이 정해야 바뀌어요.${t ? `<br><b>${t}</b>` : ''}</p></div>`;
}
// ---------- 공휴일 레슨 확인 (holiday.js, docs/spec/holiday-ask.md) ----------
// 회원은 답만 남긴다. 확정은 코치가 하고, 그때만 레슨이 바뀐다. 쉬면 휴강(차감 없음, 기록 via 'hol')
async function ansLoad(force) {
  if (!mvReady() || !MV.listAnswers || Date.now() - ansNoAt < 600000 || (!force && Date.now() - ansAt < 5000)) return false;
  const ep = EP.take(), g = ++ansGen; ansAt = Date.now();
  try {
    const x = await MV.listAnswers(sb); if (!EP.ok(ep) || g !== ansGen) return false;
    anss = x || []; if (!ansOn) { ansOn = true; mvDue = true; }   // 처음 성공: 물어볼 레슨이 회원 화면에 보이게 한 번 더 올림
  } catch (e) { if (!EP.ok(ep)) return false; if (e.code === 'NO_SQL') { ansNoAt = Date.now(); ansOn = false; anss = []; } if (g === ansGen) holFill(); return false; }
  holFill(); return true;
}
function holDays() { return HOL.days(S, todayNow(), anss, shown); }
const holAsk = (l, st) => ansOn && st === 'new' && l.mid && l.date > todayNow() && !!mvLinkOf(l.mid);   // 회원 화면으로 물어볼 수 있는 레슨
function holBar() {
  const ds = holDays().map(x => ({ ...x, ls: x.ls.filter(y => y.st !== 'go') })).filter(x => x.ls.length); if (!ds.length) return '';
  const all = ds.flatMap(x => x.ls), ans = all.filter(x => ['yes', 'no', 'flip'].includes(x.st)).length, nw = all.filter(x => x.st === 'new').length;
  const sub = [ans ? `답이 온 레슨 ${ans}건` : '', nw ? `정할 레슨 ${nw}건` : '', all.length - ans - nw ? `답 기다리는 중 ${all.length - ans - nw}건` : ''].filter(Boolean).join(' · ');
  return `<button class="cmbar hol${ans || nw ? '' : ' wait'}" id="holBar" data-act="holOpen">${IC.cal}<span><b>${esc(ds[0].n)} ${md(ds[0].d)}${ds.length > 1 ? ` 외 ${ds.length - 1}일` : ''} 레슨 확인</b><small>${sub}</small></span>${IC.r}</button>`;
}
function holFill() {
  const el = $('holList'), n = holDays().flatMap(x => x.ls.map(y => y.l.id + y.st)).join();
  if (el && $('sheet').classList.contains('open')) el.innerHTML = holListHtml();
  if (n !== ansShown) { ansShown = n; if (tab === 'today' && user) render(); }
}
function holListHtml() {
  const ds = holDays(); if (!ds.length) return '<div class="empty">일주일 안에 확인할 공휴일 레슨이 없어요.</div>';
  const T = { new: '아직 안 정했어요', ask: '답을 기다리는 중', yes: '회원님 답: 할게요', no: '회원님 답: 쉴게요', go: '진행하기로 했어요', flip: '진행하기로 한 뒤 회원님이 "쉴게요"로 바꿨어요' };
  return `<p class="meta">휴강해도 남은 횟수는 줄지 않아요. 물어본 레슨은 코치님이 확정해야 바뀌어요.</p>` + ds.map(({ d, n, ls }) => {
    const nw = ls.filter(x => x.st === 'new'), fx = ls.filter(x => ['yes', 'no', 'flip'].includes(x.st)), can = ls.filter(x => holAsk(x.l, x.st)), wt = ls.some(x => x.st === 'ask'), B = (a, x, c = '') => `<button class="btn ${c}" data-act="${a}" data-d="${d}">${x}</button>`;
    const rows = ls.map(({ l, st }) => `<div class="hl"><div><b>${esc(l.time)} ${esc(labelOf(l))}</b><small class="${['yes', 'no', 'flip'].includes(st) ? 'an' : ''}">${T[st]}${st === 'new' && ansOn && mvLinks && !holAsk(l, st) ? ` · ${l.date <= todayNow() ? '당일이라' : l.mid ? '회원 화면이 없어' : '반 레슨이라'} 직접 물어봐 주세요` : ''}</small></div>${st === 'go' ? '' : `<button class="btn" data-act="holGo" data-id="${esc(l.id)}" aria-label="${esc(labelOf(l))} 진행">진행</button>`}<button class="btn" data-act="holOff" data-id="${esc(l.id)}" aria-label="${esc(labelOf(l))} 휴강">휴강</button></div>`).join('');
    return `<div class="card"><h2 style="margin-bottom:4px">${esc(n)} <small>${dayK(d)} (${DAYS[wdOf(d)]})</small></h2>${rows}
    ${fx.length ? B('holFix', `답대로 확정 (진행 ${fx.filter(x => x.st === 'yes').length} · 휴강 ${fx.filter(x => x.st !== 'yes').length})`, 'pri w') : ''}
    ${can.length ? B('holAsk', `회원 화면으로 물어보기 (${can.length}명)`, fx.length ? 'w' : 'pri w') : ''}${nw.length > 1 ? `<div class="g2">${B('holGo', '안 정한 레슨 진행')}${B('holOff', '안 정한 레슨 휴강')}</div>` : ''}${wt || (nw.length && !can.length) ? B('holMsg', '카톡으로 보낼 문구', 'w') : ''}</div>`;
  }).join('');
}
function holMsg(d) {
  const asked = holDays().find(x => x.d === d)?.ls.some(x => x.st === 'ask');
  return `안녕하세요, ${S.coach || '코치'}입니다 🎾\n${md(d)}(${DAYS[wdOf(d)]})은 ${HOL.nameOf(S, d)}이에요. 이날 레슨을 그대로 하실지 여쭤봐요.\n${asked ? '회원 화면에서 "할게요" 또는 "쉴게요"를 골라 주세요.' : '"할게요" 또는 "쉴게요"로 답장 부탁드려요.'} 쉬셔도 레슨 횟수는 줄지 않아요.`;
}
// id가 있으면 그 레슨만, 없으면 그날 해당하는 레슨 모두
let holBusy = false;
async function holDo(act, day, id) {
  if (holBusy) return;
  const pick = () => holDays().flatMap(x => x.ls).filter(x => id ? x.l.id === id : x.l.date === day), sig = () => pick().map(y => y.l.id + y.st).join();
  // 물어본 레슨은 정하기 직전에 답을 다시 받는다(줄마다 있는 버튼도). 그사이 답이 바뀌었으면 멈추고 새 답을 보여 준다
  if (act === 'holFix' || (id && pick().some(x => { const a = HOL.markOf(x.l); return a === 'ask' || (a === 'go' && ansOn); }))) {
    const ep = EP.take(), was = sig(); holBusy = true; const got = await ansLoad(true); holBusy = false; if (!EP.ok(ep)) return;
    if (!got) return toast('답을 확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요');
    if (sig() !== was) return toast('그사이 바뀐 답이 있어요. 확인하고 다시 눌러 주세요');
  }
  const at = pick(), by = (...st) => at.filter(y => st.includes(y.st));
  if (!at.length) { holFill(); return toast('그사이 바뀐 레슨이에요. 목록을 다시 확인해 주세요'); }
  const ask1 = act === 'holAsk' ? at.filter(y => holAsk(y.l, y.st)) : [], go = act === 'holFix' ? by('yes') : act === 'holGo' ? (id ? at : by('new')) : [], off = act === 'holFix' ? by('no', 'flip') : act === 'holOff' ? (id ? at : by('new')) : [];
  const ch = [...ask1.map(y => [y, 'ask']), ...go.map(y => [y, 'go'])].map(([{ l, st }, a]) => { const old = l.hq; l.hq = { a, d: l.date, n: HOL.nameOf(S, l.date), ...(a === 'go' && (st === 'no' || st === 'flip') ? { r: 'off' } : {}) }; return [l, old]; });   // r: "쉴게요"를 보고도 진행으로 정함
  const done = off.map(({ l }) => [l, setStatus(l, 'off', '공휴일', 'hol')]).filter(([, r]) => r); if (!ch.length && !done.length) return;
  save(); render(); holFill();
  toast(ask1.length ? `${ask1.length}명의 회원 화면에 물어봤어요` : go.length && done.length ? `진행 ${go.length}건 · 휴강 ${done.length}건으로 확정했어요` : go.length ? `${go.length}건 진행하기로 했어요` : `${done.length}건 휴강했어요. 횟수는 줄지 않아요`,
    () => { for (const [l, r] of done.slice().reverse()) L.undoProcess(S, l, r); for (const [l, o] of ch) if (o) l.hq = o; else delete l.hq; save(); render(); holFill(); }, null, '공휴일 결정 취소');
}
// ---------- 이전 회원 연락 알림 (docs/spec/again.md) ----------
// 코치님만 본다. 앱이 보내지 않고 문구만 만든다. 동의한 분만 권하고, 1년이 지나면 정보를 지울지 묻는다
function agreeHtml(m) {
  const on = !!m && AG.agreed(m), off = m?.again?.off, c = on ? 'checked' : '';
  return `<div class="card" id="agBox" style="margin-top:12px"><h2>[선택] 광고성 정보 수신동의</h2><p class="meta">${on ? `${dayK(m.again.d)}에 동의로 적었어요. 그만 받겠다고 하시면 체크를 풀고 저장해 주세요.` : `${off ? `${dayK(off)}에 그만 받기로 했어요. ` : ''}그만두신 뒤 안부·재등록 안내를 받으실지 만나서 여쭤보고, 둘 다 동의하셨을 때만 체크해 주세요. 만 14세 미만은 보호자께 여쭤보세요.`}</p>
  <label class="ck"><input type="checkbox" id="fAgP" ${c}><span>1. 개인정보 이용 동의 <small>${AG.ASK[0]}</small></span></label>
  <label class="ck"><input type="checkbox" id="fAgA" ${c}><span>2. 광고성 정보 수신동의 <small>${AG.ASK[1]}</small></span></label>
  ${on ? '' : `<label for="fAgD">동의받은 날</label><input id="fAgD" type="date" ${off ? `min="${esc(off)}"` : ''} max="${todayNow()}" value="${todayNow()}">`}${m && !on ? `<button class="btn w" style="margin-top:8px" data-act="agAsk" data-id="${esc(m.id)}">회원님께 보여 드릴 글</button>` : ''}</div>`;
}
function agAsk(m) {
  openSheet('광고성 정보 수신동의', `<div class="card" id="agAskBox"><h2>[선택] 광고성 정보 수신동의</h2><p>${esc(AG.askHead(S))}</p><p><b>1. 개인정보 이용</b><br>${AG.ASK[0]}</p><p><b>2. 광고성 정보 받기</b><br>${AG.ASK[1]}</p><p>언제든 "그만"이라고 하시면 바로 멈춥니다. 원하지 않으셔도 되고, 레슨에는 아무 영향이 없습니다.</p><p style="margin-bottom:0"><b>1번과 2번에 각각 동의하시나요?</b></p></div>
  <p class="meta hi"><b>코치님께:</b> 이 글은 만나서 보여 드리거나 읽어 드리세요. 광고 동의만 받으려고 카톡이나 문자로 보내면 규칙 위반이 될 수 있어요.</p><button class="btn w" data-member="${esc(m.id)}" data-to="info">동의 적으러 가기</button>`);
}
function agBar() {
  const { tell, talk, old, none } = AG.list(S, todayNow()); if (!tell.length && !talk.length && !old.length && !none.length) return '';
  const fest = talk.flatMap(x => x.why).find(w => w.k !== '1m')?.n;
  return `<button class="cmbar hol wait" id="agBar" data-act="agOpen">${IC.msg}<span><b>${talk.length ? `이전 회원 ${talk.length}명께 연락해 볼까요?` : tell.length ? `수신동의 결과를 알려 주세요` : old.length ? '보관 기간이 지난 회원이 있어요' : '그만둔 날을 적어 주세요'}</b><small>${[fest ? `${fest} 인사` : talk.length ? '그만둔 지 한 달이 지났어요' : '', tell.length ? `결과 알림 ${tell.length}명` : '', old.length ? `1년 지난 회원 ${old.length}명` : '', none.length ? `날짜 모름 ${none.length}명` : ''].filter(Boolean).join(' · ')}</small></span>${IC.r}</button>`;
}
function agOpen() {
  const { tell, talk, old, none } = AG.list(S, todayNow()), when = m => `${AG.endOf(S, m).slice(0, 4)}년 ${dayK(AG.endOf(S, m))}${m.endAt ? '에 그만두셨어요' : ' 마지막 레슨'}`, info = m => `<button class="btn" data-member="${esc(m.id)}" data-to="info" aria-label="${esc(m.name)} 정보 열기">정보 열기</button>`;
  const trow = ({ m, kind }) => { const by = AG.tellBy(m, todayNow()); return `<div class="hl"><div><b>${esc(m.name)}</b><small>${`${kind === '2y' ? '2년마다 확인' : kind === 'on' ? '동의' : '그만 받기'} · ${by < todayNow() ? `<b class="over">${md(by)}까지였어요</b>` : `${md(by)}까지`}`}</small></div><button class="btn" data-act="agTell" data-id="${esc(m.id)}" aria-label="${esc(m.name)} 결과 글 보기">글 보기</button></div>`; };
  const row = ({ m, why }) => `<div class="card"><h2 style="margin-bottom:4px">${esc(m.name)} <small>${why.map(w => w.k === '1m' ? '한 달 지남' : esc(w.n)).join(' · ')}</small></h2><p class="meta">${when(m)}</p>
    <button class="btn pri w" data-act="agMsg" data-id="${esc(m.id)}">보낼 문구 고르기</button><div class="g2" style="margin-top:8px"><button class="btn" data-act="agSkip" data-id="${esc(m.id)}">이번엔 넘기기</button><button class="btn" data-act="agStop" data-id="${esc(m.id)}">이분은 그만</button></div></div>`;
  const orow = m => `<div class="hl"><div><b>${esc(m.name)}</b><small>${when(m)}</small></div>${m.keepTo ? '' : `<button class="btn" data-act="agKeep" data-id="${esc(m.id)}" aria-label="${esc(m.name)} 일주일 뒤 다시">일주일 뒤</button>`}${info(m)}</div>`;
  openSheet('이전 회원', `<div id="agList">${tell.length ? `<div class="card"><h2>처리 결과 알리기 <small>${tell.length}명</small></h2><p class="meta">광고 수신을 동의하거나 거부하신 분께는 14일 안에 결과를 알려야 해요.</p>${tell.map(trow).join('')}</div>` : ''}
  ${talk.length ? '<p class="meta">안내를 받겠다고 하신 분만 보여요. 앱이 보내지 않고, 문구를 복사해 직접 보내시는 거예요.</p>' + talk.map(row).join('') : ''}
  ${old.length ? `<div class="card"><h2>1년이 지났어요 <small>${old.length}명</small></h2><p class="meta">가입 때 안내한 보관 기간(1년)이 끝났어요. 정보를 열어 맨 아래 "회원 삭제"로 지워 주세요.</p>${old.map(orow).join('')}</div>` : ''}
  ${none.length ? `<div class="card"><h2>그만둔 날을 적어 주세요 <small>${none.length}명</small></h2><p class="meta">날짜를 알아야 1년이 지났을 때 알려 드릴 수 있어요.</p>${none.map(m => `<div class="hl"><div><b>${esc(m.name)}</b></div>${info(m)}</div>`).join('')}</div>` : ''}${tell.length || talk.length || old.length || none.length ? '' : '<div class="empty">지금 연락을 권할 회원이 없어요.</div>'}</div>`);
}
function agTell(id) {
  const m = mem(id), k = m ? AG.tellOf(m, todayNow()) : ''; if (!k) return agOpen();
  openSheet('처리 결과 알리기', `<p class="meta" style="margin-top:0">${esc(m.name)}님께 보내 주세요. ${k === '2y' ? '동의하신 분께는 2년마다 다시 알려야 해요. ' : ''}<b>${dayK(AG.tellBy(m, todayNow()))}까지</b> 알려야 해요. 이 글에는 홍보 내용을 넣지 마세요.</p><textarea id="agTxt" aria-label="처리 결과 글" style="min-height:190px">${esc(AG.tellText(k, S, m))}</textarea>
  <button class="btn pri w" style="margin-top:8px" data-act="agCopy" data-t="보냈어요">복사</button><div class="g2" style="margin-top:8px"><button class="btn" data-act="agOpen">나중에</button><button class="btn" data-act="agTold" data-id="${esc(m.id)}">보냈어요</button></div>`);
}
function agMsg(id) {
  const m = mem(id), why = m ? AG.reasons(S, m, todayNow()) : []; if (!why.length) return agOpen();
  if (!S.venue?.tel) return openSheet('연락처를 먼저 적어 주세요', `<p class="meta" style="margin-top:0">광고 문구 첫 줄에는 보내는 사람의 전화번호가 있어야 해요. 한 번만 적으면 되고, 더보기 → 업장 정보에서 바꿀 수 있어요.</p><label for="agTel">문구에 넣을 전화번호</label><input id="agTel" inputmode="tel" maxlength="20"><button class="btn pri w" style="margin-top:12px" data-act="agTel" data-id="${esc(id)}">저장하고 문구 고르기</button>`);
  const fest = why.find(w => w.k !== '1m')?.n || '', K = [...(fest ? [['fest', `${fest} 인사`]] : []), ...AG.KINDS];
  openSheet(`${m.name}님께 보낼 문구`, `<div class="chips">${K.map(([k, n], i) => `<button data-act="agKind" data-k="${k}" data-n="${esc(fest)}" class="${i ? '' : 'on'}" aria-pressed="${!i}">${n}</button>`).join('')}</div>
  <textarea id="agTxt" data-mid="${esc(m.id)}" aria-label="보낼 문구" style="margin-top:12px;min-height:290px">${esc(AG.text(K[0][0], S, m, fest))}</textarea>
  <p class="meta ${AG.night(new Date().getHours()) ? 'hi' : ''}">${AG.night(new Date().getHours()) ? '<b>지금은 보내지 마세요.</b> 광고 문구는 밤 9시부터 아침 8시까지 보낼 수 없어요.' : '밤 9시부터 아침 8시까지는 보내지 마세요.'} 첫 줄의 (광고)·전화번호와 마지막 줄은 지우지 마세요.</p>
  <button class="btn pri w" data-act="agCopy">복사</button><div class="g2" style="margin-top:8px"><button class="btn" data-act="agOpen">목록으로</button><button class="btn" data-act="agDone" data-id="${esc(m.id)}">연락했어요</button></div>`);
}
function agDo(act, id) {
  const m = mem(id), today = todayNow(); if (!m) return agOpen();
  const old = structuredClone({ ct: m.ct, again: m.again, keepTo: m.keepTo }), why = AG.reasons(S, m, today), k = AG.tellOf(m, today);
  if (act === 'agKeep') m.keepTo = HOL.addDays(today, 7);
  else if (act === 'agStop') AG.setAgree(m, false, today);
  else if (act === 'agTold') { if (!k) return agOpen(); AG.told(m, k, today); }
  else if (!why.length) return agOpen();
  else m.ct = { ...m.ct, k: [...(m.ct?.k || []), ...why.map(w => w.k)], ...(act === 'agDone' ? { d: today } : {}) };
  save(); render(); if (act === 'agStop') agTell(id); else agOpen();
  toast({ agKeep: '일주일 뒤에 다시 알려 드릴게요', agStop: '이제 이분께는 연락을 권하지 않아요', agSkip: '이번엔 넘겼어요', agDone: '연락했다고 적었어요', agTold: '결과를 알렸다고 적었어요' }[act], () => {
    const x = mem(id); if (!x) return; for (const [k, v] of Object.entries(old)) if (v === undefined) delete x[k]; else x[k] = v;
    save(); render(); if ($('agList') || $('agTxt')) agOpen();
  }, null, '이전 회원 처리 취소');
}
function hdayHtml() {
  const a = (S.hdays || []).filter(h => h.d >= todayNow()), nx = Object.entries(HOL.LIST).filter(([d]) => d >= todayNow()).slice(0, 4);
  return `<div class="card"><h2>쉬는 날</h2><p class="meta">공휴일 7일 전부터 오늘 화면에서 레슨을 할지 확인해요. 다가오는 공휴일: ${nx.map(([d, n]) => `${md(d)} ${n}`).join(', ')}</p>
  ${a.map(h => `<div class="hl"><div><b>${md(h.d)} (${DAYS[wdOf(h.d)]}) ${esc(h.n)}</b></div><button class="btn" data-act="hdDel" data-d="${esc(h.d)}">지우기</button></div>`).join('')}
  <div class="g2"><div><label for="hdD">임시공휴일·쉬는 날</label><input id="hdD" type="date" min="${todayNow()}"></div><div><label for="hdN">이름</label><input id="hdN" maxlength="20" placeholder="예: 코트 공사"></div></div><button class="btn w" style="margin-top:8px" data-act="hdAdd">쉬는 날 추가</button></div>`;
}
// ---------- 노트 댓글 (docs/spec/member-comment-handoff.md) ----------
// 댓글은 서버에만 있다(coach_state에 넣지 않음). 노트와는 번호(MV.noteRef)로 짝을 맞춘다. 내용·이름을 console에 찍지 않는다
async function cmtLoad(force) {
  if (!mvReady() || Date.now() - cmtNoAt < 600000 || (!force && Date.now() - cmtAt < 5000)) return false;
  const ep = EP.take(), g = ++cmtGen; cmtAt = Date.now();
  try {
    const x = await MV.listComments(sb); if (!EP.ok(ep) || g !== cmtGen) return false;   // 그사이 쓰거나 지웠으면 늦게 온 목록은 버린다
    cmts = x || []; if (!cmtOn) { cmtOn = true; mvDue = true; }   // 처음 성공: 회원 화면에 댓글이 보이게 한 번 더 올림
  } catch (e) { if (!EP.ok(ep)) return false; if (e.code === 'NO_SQL') { cmtNoAt = Date.now(); cmtOn = false; cmts = []; } if (g === cmtGen) cmtFill(); return false; }
  cmtFill(); return true;
}
function cmtTodo() { return cmts.filter(c => c.nw && mem(c.mid)); }
function cmtBar() { const n = cmtTodo().length; if (!n) return '';
  const who = [...new Set(cmtTodo().reverse().map(c => c.mid))], nm = esc(mem(who[0]).name);
  return `<button class="cmbar" id="cmBar" data-act="cmtOpen">${IC.msg}<span><b>새 댓글 ${n}개 확인하기</b><small>${who.length > 1 ? `${nm}님 외 ${who.length - 1}명이 남겼어요` : `${nm}님이 남겼어요`}</small></span>${IC.r}</button>`;
}
const cmtSig = () => cmtTodo().map(c => c.id).join();   // 개수가 같아도 남긴 분이 바뀌면 다시 그리게
function cmtFill() {
  const el = $('cmtList'), n = cmtSig();
  if (el && $('sheet').classList.contains('open')) { el.innerHTML = cmtListHtml(); cmtWatch(); }
  noteFill();
  if (n !== cmtShown) { cmtShown = n; if (tab === 'today' && user) render(); }
}
// 화면에 실제로 보인 회원 댓글만 본 것으로 적는다 (다른 탭에 가려졌거나 아래쪽에 있어 안 보인 것은 새 댓글로 남음)
let cmtSeenT = 0; const cmtSeenQ = new Set();
const cmtIO = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(es => {
  for (const e of es) if (e.isIntersecting && !document.hidden) { cmtIO.unobserve(e.target); cmtSeenQ.add(e.target.dataset.cnew); }
  if (cmtSeenQ.size) { clearTimeout(cmtSeenT); cmtSeenT = setTimeout(cmtSeen, 600); }
}, { threshold: .5 });
function cmtWatch() { if (cmtIO) { cmtIO.disconnect(); document.querySelectorAll('[data-cnew]').forEach(x => cmtIO.observe(x)); } }
async function cmtSeen() {
  const ids = [...cmtSeenQ].filter(id => !cmtSent.has(id) && cmts.some(c => c.id === id && c.nw)); cmtSeenQ.clear(); if (!ids.length || !mvReady()) return;
  const ep = EP.take(); ids.forEach(id => cmtSent.add(id));
  try {
    await MV.seenComments(sb, ids); if (!EP.ok(ep)) return;
    cmtGen++; for (const c of cmts) if (ids.includes(c.id)) c.nw = false;
    const n = cmtSig(); if (n !== cmtShown) { cmtShown = n; if (tab === 'today') render(); }   // 보고 있는 목록은 그대로 둔다
  } catch (e) { } finally { if (EP.ok(ep)) ids.forEach(id => cmtSent.delete(id)); }   // 못 적었으면 새 댓글로 남아 다음에 다시
}
function cmtLine(c) {
  if (c.nw) cmtNew.add(c.id);
  const nw = cmtNew.has(c.id), co = c.who === 'c';
  return `<div class="cmt${co ? ' me' : ''}"${c.nw ? ` data-cnew="${esc(c.id)}"` : ''}><small>${co ? '코치' : '회원님'} · ${when(c.at)}${nw ? ' <b class="nw">새 댓글</b>' : ''}</small><p>${esc(c.t)}</p>${co ? `<button class="btn line" data-act="cmtDel" data-id="${esc(c.id)}">지우기</button>` : ''}</div>`;
}
// 회원 화면에 나가는 노트 번호. 같은 번호의 노트가 둘이면 댓글은 먼저 나온 한 곳에만 보인다
function cmtCtx(m) {
  const k = cmtOn && mvLinkOf(m.id), V = k && MV.buildView(S, m, { notesFrom: k.notesFrom, today: TODAY, cmt: true });
  return { vis: new Set((V?.notes || []).map(n => n.k)), used: new Set() };
}
function cmtBox(n, m, cm) {
  if (!cmtOn) return ''; const k = MV.noteRef(n); if (cm.used.has(k)) return ''; cm.used.add(k);
  const ls = cmts.filter(c => c.mid === m.id && c.k === k), can = cm.vis.has(k), dr = cmtDraft.get(m.id + '|' + k), a = `data-id="${esc(m.id)}" data-k="${esc(k)}"`;
  if (!ls.length && !can && !dr) return '';
  const ed = dr ? `<label for="cmtT-${esc(k)}">${ls.length ? '답글' : '댓글'}</label><textarea id="cmtT-${esc(k)}" ${a} data-cmt maxlength="300" ${dr.busy ? 'disabled' : ''} placeholder="회원님과 코치님만 볼 수 있어요">${esc(dr.t)}</textarea><div class="g2" style="margin-top:8px"><button class="btn pri" data-act="cmtSend" ${a} ${dr.busy ? 'disabled' : ''}>${dr.busy ? '보내는 중…' : '보내기'}</button><button class="btn" data-act="cmtStop" ${a} ${dr.busy ? 'disabled' : ''}>그만두기</button></div>`
    : can ? `<button class="btn${ls.length ? ' pri w' : ''}" style="margin-top:8px" data-act="cmtWrite" ${a}>${IC.msg}${ls.length ? '답글 쓰기' : '댓글 쓰기'}</button>` : '<div class="meta">회원님 화면에 없는 노트라 댓글을 남길 수 없어요</div>';
  return `<div class="cmts" id="cmt-${esc(k)}">${ls.map(cmtLine).join('')}${ed}</div>`;
}
function cmtListHtml() {
  const g = new Map(); for (const c of cmts) if ((c.nw || cmtNew.has(c.id)) && c.who === 'm' && mem(c.mid)) { const x = c.mid + '|' + c.k; g.set(x, [...(g.get(x) || []), c]); }
  if (!g.size) return '<div class="empty">새 댓글이 없어요.</div>';
  return [...g.values()].map(cs => {
    const m = mem(cs[0].mid), k = cs[0].k, n = (m.notes || []).find(x => MV.noteRef(x) === k), t = n ? n.t || (n.v ? '영상 링크' : '레슨 영상') : '';
    return `<div class="card"><h2 style="margin-bottom:4px">${esc(m.name)}</h2><p class="meta" style="overflow-wrap:anywhere">${n ? `${md(n.d)} 노트 · ${esc(t.length > 60 ? t.slice(0, 60) + '…' : t)}` : '지운 노트에 남긴 댓글이에요'}</p>${cs.map(cmtLine).join('')}${n ? `<button class="btn pri w" style="margin-top:8px" data-act="cmtGo" data-id="${esc(m.id)}" data-k="${esc(k)}">노트에서 답글 쓰기</button>` : ''}</div>`;
  }).join('');
}
function cmtEdit(mid, k) { const x = mid + '|' + k, m = mem(mid); if (m && !cmtDraft.has(x) && cmtCtx(m).vis.has(k)) cmtDraft.set(x, { id: crypto.randomUUID(), t: '', busy: false }); }
document.addEventListener('input', e => { const t = e.target; if (t.dataset?.cmt !== undefined) { const d = cmtDraft.get(t.dataset.id + '|' + t.dataset.k); if (d) d.t = t.value; } });
// 새 댓글 목록 → 그 노트. 링크 정보를 아직 안 받았으면 받은 뒤에 답글 칸을 연다 (받아야 회원에게 보이는 노트인지 안다)
async function cmtGo(mid, k) {
  const ep = EP.take(), go = () => { cmtEdit(mid, k); noteFill(true); $('cmt-' + k)?.scrollIntoView({ block: 'center' }); };
  openMember(mid, 'note'); go(); if (mvLinks) return;
  await mvLoad(true); if (EP.ok(ep) && memId === mid && $('noteList')?.dataset.mid === mid && !cmtDraft.has(mid + '|' + k)) go();
}
async function cmtSend(mid, k) {
  const x = mid + '|' + k, dr = cmtDraft.get(x), t = dr?.t.trim(); if (!dr || dr.busy) return;
  if (!t) return toast('댓글을 적어 주세요');
  if (!mvReady()) return toast('인터넷에 연결된 뒤 다시 눌러 주세요');
  const ep = EP.take(); dr.busy = true; noteFill(true);
  let st = 'net'; try { st = (await MV.addComment(sb, mid, dr.id, k, t))?.st; } catch (e) { }
  if (!EP.ok(ep)) return;
  if (st === 'ok') { cmtGen++; if (!cmts.some(c => c.id === dr.id)) cmts.push({ id: dr.id, mid, k, who: 'c', t, at: new Date().toISOString(), nw: false }); }
  else if (st === 'net') { await cmtLoad(true); if (!EP.ok(ep)) return; if (cmts.some(c => c.id === dr.id)) st = 'ok'; }   // 응답만 못 받고 저장은 된 경우
  dr.busy = false; if (st === 'ok') cmtDraft.delete(x);
  noteFill(true); if (st === 'ok') cmtLoad(true);
  toast(st === 'ok' ? '댓글을 남겼어요' : st === 'many' ? '이 노트에는 댓글을 더 남길 수 없어요 (100개까지)' : st === 'gone' ? (mem(mid) && cmtCtx(mem(mid)).vis.has(k) ? '노트가 아직 회원님 화면에 올라가는 중이에요. 잠시 뒤 다시 눌러 주세요' : '회원님 화면에 없는 노트라 댓글을 남길 수 없어요') : '댓글을 보내지 못했어요. 쓰던 글은 그대로 있으니 다시 눌러 주세요');
}
async function cmtDel(id) {
  const ep = EP.take(); if (!mvReady()) return toast('인터넷에 연결된 뒤 다시 눌러 주세요');
  if (await ask(['이 댓글을 지울까요? 회원님 화면에서도 사라지고 되돌릴 수 없어요.'], { okLabel: '댓글 지우기', title: '댓글 지우기' }) !== 'ok' || !EP.ok(ep)) return;
  try { await MV.delComment(sb, id); } catch (e) { return EP.ok(ep) && toast('댓글을 지우지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요'); }
  if (!EP.ok(ep)) return; cmtGen++; cmts = cmts.filter(c => c.id !== id); noteFill(true); toast('댓글을 지웠어요');
}
// ---------- 노트 고정 (n.pin) ----------
// 노트에는 id가 없다. 화면을 그린 뒤 다른 기기 내용이 들어오면 순번이 밀리므로, 누를 때 내용(k)이 같은 노트인지 확인한다
const PIN_MAX = 3;
const noteKey = n => JSON.stringify([n.d, n.t || '', n.v || '', n.c?.p || '', !!n.pin]);
const noteHidden = (n, m) => { const k = mvLinkOf(m.id); return !!k && n.d < k.notesFrom; };   // 링크를 만들기 전 노트라 회원에게 안 보임
function noteList(m) {
  const a = (m.notes || []).map((n, i) => [n, i]).reverse(), up = ([n]) => MV.pinned(n, TODAY), cm = cmtCtx(m);
  const one = ([n, i]) => {
    const on = MV.pinned(n, TODAY), can = MV.pinned({ ...n, pin: true }, TODAY), hid = noteHidden(n, m), u = CLIP.urlOf(n, TODAY);
    const bt = on || (can && !hid) ? `<button class="btn" data-act="notePin" data-id="${esc(m.id)}" data-i="${i}" data-k="${esc(noteKey(n))}">${on ? '고정 풀기' : '맨 위에 고정'}</button>` : '', del = u ? '' : `<button class="btn line" data-act="noteDel" data-id="${esc(m.id)}" data-i="${i}" data-k="${esc(noteKey(n))}">노트 지우기</button>`;   // 영상이 있으면 영상부터 지운다
    const say = hid ? `링크를 만들기 전 노트라 회원님께는 안 보여요${on ? '' : ' · 고정할 수 없어요'}` : on && u ? (n.t || n.v ? '영상이 지워져도 나머지는 고정된 채 남아요.' : '영상이 지워지면 고정도 풀려요. 계속 보이게 하려면 영상 링크로 넣어 주세요.') : '';
    return `<div class="note">${on ? '<div class="pin">📌 고정한 노트</div>' : ''}<b>${md(n.d)}</b>${esc(n.t)}${n.v && /^https:\/\//.test(n.v) ? ` <a href="${esc(n.v)}" target="_blank" rel="noopener">영상</a>` : ''}${clipOf(n, m)}${say ? `<div class="meta">${say}</div>` : ''}<div class="row">${bt}${del}</div>${cmtBox(n, m, cm)}</div>`;
  };
  return [...a.filter(up), ...a.filter(x => !up(x))].map(one).join('') || '<p class="meta">아직 노트가 없어요.</p>';
}
// 목록만 다시 그린다: 쓰고 있던 글과 고른 영상은 그대로. 목록에서 영상을 보는 중이면 건드리지 않는다
// 댓글을 쓰는 중(글 칸에 커서)에도 건드리지 않는다: 한글을 조합하는 중에 칸이 바뀌면 글자가 깨진다
function noteFill(force) { const el = $('noteList'), m = el && mem(el.dataset.mid); if (m && (force || !(el.querySelector('video') || el.querySelector('textarea:focus')))) { el.innerHTML = noteList(m); cmtWatch(); } }
function notePin(mid, i, k) {
  const m = mem(mid), a = m?.notes || [], n = a[i] && noteKey(a[i]) === k ? a[i] : a.find(x => noteKey(x) === k);
  if (!n) { noteFill(true); return toast('그사이 노트가 바뀌었어요. 목록을 확인하고 다시 눌러 주세요'); }
  if (MV.pinned(n, TODAY)) { delete n.pin; save(); noteFill(true); return toast('고정을 풀었어요'); }
  if (noteHidden(n, m)) { noteFill(true); return toast('링크를 만들기 전 노트라 회원님께는 안 보여요'); }
  if (a.filter(x => MV.pinned(x, TODAY)).length >= PIN_MAX) return toast(`${PIN_MAX}개까지 고정할 수 있어요. 다른 노트의 고정을 먼저 풀어 주세요.`);
  n.pin = true; save(); noteFill(true); toast('맨 위에 고정했어요');
}
function clipOf(n, m) {
  if (!n.c) return ''; const u = CLIP.urlOf(n, TODAY);
  return u ? `${clipBtn(u)}<div class="row"><span class="meta grow">${md(n.c.x)}에 지워져요</span><button class="btn line" data-act="clipDel" data-id="${esc(m.id)}" data-p="${esc(n.c.p)}">영상 지우기</button></div>` : '<div class="meta">영상 보관 기간이 끝났어요</div>';
}
function clipShow(b) {
  const box = b.parentElement, v = document.createElement('video');
  Object.assign(v, { className: 'clip', src: b.dataset.u, poster: CLIP.BLANK, controls: true, muted: true, loop: true, playsInline: true });
  const s = document.createElement('button'); s.className = 'btn w'; s.type = 'button'; s.textContent = '느리게 보기';
  s.onclick = () => { const slow = v.playbackRate === 1; v.playbackRate = slow ? .4 : 1; s.textContent = slow ? '원래 속도로' : '느리게 보기'; v.play().catch(() => { }); };
  v.onerror = () => { box.innerHTML = '<p class="meta">영상을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.</p>'; };
  box.replaceChildren(v, s); v.play().catch(() => { });
}
async function clipDel(mid, p) {
  const ep = EP.take();
  if (!CLIP.ready(sb, user)) return toast('인터넷에 연결된 뒤 다시 눌러 주세요');
  const n0 = (mem(mid)?.notes || []).find(n => n.c?.p === p), lost = n0 && !n0.t && !n0.v && cmts.some(c => c.mid === mid && c.k === MV.noteRef(n0));
  if (await ask(['이 영상을 지울까요? 회원님 화면에서도 사라지고 되돌릴 수 없어요.', lost ? '글이 없는 노트라 노트도 함께 없어지고, 여기에 남긴 댓글도 더는 볼 수 없어요.' : '노트에 적은 글은 그대로 남아요.'], { okLabel: '영상 지우기', title: '영상 지우기' }) !== 'ok' || !EP.ok(ep)) return;
  try { await CLIP.remove(sb, p); } catch (e) { return EP.ok(ep) && toast('영상을 지우지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요'); }
  if (!EP.ok(ep)) return; const m = mem(mid); if (!m) return;
  // 지운 영상의 노트만 바꾼다: 글이 있으면 댓글이 따라가게 번호(k)를 적고, 글이 없으면 뺀다. 영상만 있는 다른 노트는 그대로
  m.notes = (m.notes || []).flatMap(n => { if (n.c?.p !== p) return [n]; const { c, ...r } = n; return r.t || r.v ? [{ ...r, k: MV.noteRef(n) }] : []; });
  save(); if (memId === mid && $('sheet').classList.contains('open')) { openMember(mid); cmtWatch(); } toast('영상을 지웠어요');
}
async function clipSweep() {                       // 하루 한 번
  if (!CLIP.ready(sb, user)) return; const k = 'coachClipSweep:' + user.id;
  try { if (localStorage.getItem(k) === TODAY) return; await CLIP.sweep(sb, user.id); localStorage.setItem(k, TODAY); } catch (e) { }
}
document.addEventListener('click', e => { const b = e.target.closest('[data-clip-pick]'); if (b) $(b.dataset.clipPick)?.click(); });
document.addEventListener('change', e => { if (e.target.id === 'clipCam' || e.target.id === 'clipAlb') clipPick(e.target); });
document.addEventListener('input', e => {
  if (e.target.id !== 'clipS' || !clip) return; clip.start = +e.target.value;
  const [a, z] = clipRange(), v = $('clipV'); if (clip.blob && clip.made !== clipKey()) { clipUndo(clip); $('clipNo')?.remove(); } $('clipR').textContent = `${clipMin(a)} ~ ${clipMin(z)}`; if (v) { v.pause(); v.currentTime = a; }
});

// ---------- 회원 가입 정보 ----------
function joinHtml(m) {
  const J = m?.join || {};
  const days = J.days || [];
  return `<div class="g2"><div><label for="jSido">지역 (시·도)</label><select id="jSido"><option value="">선택</option>${REGIONS.map(r => `<option ${J.sido === r ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
  <div><label for="jGu">시·군·구</label><input id="jGu" placeholder="예) 연수구" value="${esc(J.gu || '')}"></div></div>
  <label>희망 요일</label><div class="chips">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button data-pick="jd${d}" class="${days.includes(d) ? 'on' : ''}">${DAYS[d]}</button>`).join('')}</div>
  <div class="g2"><div><label for="jTime">희망 시간대</label><select id="jTime">${['', '새벽 (6~9시)', '오전 (9~12시)', '오후 (12~17시)', '저녁 (17~20시)', '야간 (20시~)'].map(t => `<option value="${t}" ${J.time === t ? 'selected' : ''}>${t || '선택'}</option>`).join('')}</select></div>
  <div><label for="jForm">희망 레슨</label><select id="jForm">${['', '1:1 개인', '2:1 듀엣', '3:1', '4:1', '그룹 (테린이반)'].map(t => `<option value="${t}" ${J.form === t ? 'selected' : ''}>${t || '선택'}</option>`).join('')}</select></div></div>
  <label for="jGoal">레슨 목표</label><input id="jGoal" placeholder="예) 랠리 10번 이어가기, 동호회 대회 출전" value="${esc(J.goal || '')}">
  <label for="jInjury">부상·주의할 점 (선택)</label><input id="jInjury" placeholder="예) 오른쪽 팔꿈치 조심" value="${esc(J.injury || '')}">
  <label class="ck"><input type="checkbox" id="jSms" ${J.sms ? 'checked' : ''}> [선택] 레슨 안내 문자·알림 수신 동의</label>`;
}
function readJoin() {
  const v = id => ($(id)?.value || '').trim();
  return { sido: v('jSido'), gu: v('jGu'), days: [1, 2, 3, 4, 5, 6, 0].filter(d => document.querySelector(`[data-pick="jd${d}"]`)?.classList.contains('on')),
    time: v('jTime'), form: v('jForm'), ...readLv(), goal: v('jGoal'), injury: v('jInjury'),
    agree: !!$('jAgree')?.checked, sms: !!$('jSms')?.checked, at: TODAY };
}

// ---------- 이벤트 ----------
document.addEventListener('click', e => {
  const gy = e.target.closest('.gc.cy'); if (gy) setTimeout(() => $('mkDate')?.scrollIntoView({ block: 'center' }), 60);
  const b = e.target.closest('[data-x]'); if (!b) return;
  const x = b.dataset.x;
  if (x === 'wv') { weekView = b.dataset.v; render(); return scrollGridToday(); }
  if (x === 'gm') { gridOff += +b.dataset.v; return render(); }
  if (x === 'earn') return openEarn();
  if (x === 'mview') return openMemberView(b.dataset.id);
  const v = b.dataset.v;
  if (x === 'done') { showDone = !showDone; return render(); }
  if (x === 'skipLogin') { skipLogin = true; return render(); }
  if (x === 'loginBack') { skipLogin = false; return render(); }
  if (x === 'eye') { const p = $('aPw'), on = p.type === 'password'; p.type = on ? 'text' : 'password'; b.setAttribute('aria-label', on ? '비밀번호 가리기' : '비밀번호 보기'); return; }
  if (x === 'thisWeek') { weekBase = TODAY; return render(); }
  if (x === 'wd') return $('wd' + v)?.scrollIntoView({ block: 'start' });
  if (x === 'more') { moreView = v || null; moreMonth = 0; render(); return window.scrollTo(0, 0); }
  if (x === 'tog') { const el = $(v); el.hidden = !el.hidden; if (!el.hidden) el.scrollIntoView({ block: 'center' }); return; }
  if (x === 'mt') {                                // 회원 창 안의 요약·노트·결제·기록과 ⋯ 안의 화면
    memTab = v; document.querySelectorAll('[data-mp]').forEach(p => p.hidden = p.dataset.mp !== v);
    document.querySelectorAll('.seg [data-x="mt"]').forEach(s => { const on = s.dataset.v === v || (s.dataset.v === 'more' && MEM_SUB.some(k => k[0] === v)); s.classList.toggle('on', on); s.setAttribute('aria-pressed', on); });
    if ($('goPay')) $('goPay').hidden = v === 'pay'; $('sheet').firstElementChild.scrollTop = 0; return;
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.name === 'clSec') { if (t.value === '60') S.clipSec = 60; else delete S.clipSec; save(); render(); toast(`레슨 영상을 ${CLIP.secOf(S)}초까지 올릴 수 있어요`); }
  if (t.id === 'akMv') { if (t.checked) delete S.askOff; else S.askOff = true; save(); render(); toast(t.checked ? '반원 화면에 상담 버튼을 보여요' : '반원 화면에서 상담 버튼을 숨겼어요'); }
  if (t.id === 'rnMv') { if (t.checked) S.rnMv = true; else delete S.rnMv; save(); render(); toast(t.checked ? '회원 화면에서 재등록 의사를 물어봐요' : '회원 화면에서 묻지 않아요'); }
  if (t.id === 'qOn') { S.qcfg = { ...(S.qcfg || {}), on: t.checked }; save(); render(); toast(t.checked ? '오늘 화면에 매너 한 줄을 보여요' : '매너 한 줄을 껐어요'); }
  if (t.id === 'qCustom') { S.qcfg = { ...(S.qcfg || {}), custom: t.value.split('\n').map(s => s.trim()).filter(Boolean) }; save(); showQuote(); toast('문구를 저장했어요'); }
});
render();
