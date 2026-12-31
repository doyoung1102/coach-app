// 매치업 — 이전 회원 연락 알림 (docs/spec/again.md). 화면·네트워크 없이 계산만 한다
// 회원 칸: endAt(그만둔 날), again = { d: 동의한 날, sd?: 동의 결과를 알린 날, c?: 2년 확인을 알린 날, off?: 그만 받겠다고 한 날, so?: 거부 결과를 알린 날 }, ct = { k: [처리한 알림], d: 마지막 연락한 날 }, keepTo(1년 지난 뒤 한 번 미룬 날)
import { LIST, addDays } from './holiday.js';
export const BEFORE = 14, GAP = 21;                // 명절 며칠 전부터 알릴지, 연락한 뒤 며칠은 다시 권하지 않을지
const isEnd = m => m.rest === '종료', okDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
export function addMonths(d, n) {                  // 1월 31일의 한 달 뒤는 2월 말일
  const [y, m, day] = d.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0));
  last.setUTCDate(Math.min(day, last.getUTCDate())); return last.toISOString().slice(0, 10);
}
export const agreed = m => okDay(m.again?.d) && !m.again.off;
// 그만둔 날. 적어 둔 날이 없으면(이 기능 전에 종료) 마지막으로 진행한 레슨 날. 그것도 없으면 ''
export function endOf(S, m) {
  if (okDay(m.endAt)) return m.endAt;
  return S.lessons.reduce((a, l) => l.mid === m.id && ['ok', 'noshow'].includes(l.status) && l.date > a ? l.date : a, '');
}
// 종료 칸에서 숨길 회원인가: 그만둔 달의 다음 달 1일부터. 그만둔 날을 모르면 숨기지 않는다 (docs/spec/update1.md)
export const endHidden = (S, m, today) => { const e = endOf(S, m); return isEnd(m) && !!e && today.slice(0, 7) > e.slice(0, 7); };
// 알려야 할 처리 결과: 'on'(동의) | 'off'(거부) | '2y'(동의한 지 2년마다) | ''. 동의·거부는 14일 안에 알린다
// 동의한 날부터 2년마다 돌아오는 날. 한 달 전부터 알리고, 그 전날까지 알려야 한다. 알릴 때가 아니면 ''
function due2y(a, today) {
  let n = 0; while (today >= addMonths(addMonths(a.d, 24 * (n + 1)), -1)) n++;
  const d = n ? addMonths(a.d, 24 * n) : ''; return d && (a.c || '') < addMonths(d, -1) ? d : '';
}
export function tellOf(m, today) {
  const a = m.again; if (!okDay(a?.d)) return '';
  return a.off ? (a.so ? '' : 'off') : !a.sd ? 'on' : due2y(a, today) ? '2y' : '';
}
export const tellBy = (m, today) => tellOf(m, today) === '2y' ? addDays(due2y(m.again, today), -1) : addDays(m.again.off || m.again.d, 14);
export const told = (m, kind, today) => { m.again = { ...m.again, [{ on: 'sd', off: 'so', '2y': 'c' }[kind]]: today }; };
export const expired = (S, m, today) => { const e = endOf(S, m); return !!e && today >= addMonths(e, 12); };
// 오늘 권할 이유들. [{ k, n }]
export function reasons(S, m, today) {
  const e = endOf(S, m); if (!isEnd(m) || !e || !agreed(m) || expired(S, m, today) || (tellOf(m, today) === '2y' && today > tellBy(m, today))) return [];
  if (okDay(m.ct?.d) && today < addDays(m.ct.d, GAP)) return [];
  const out = [], did = m.ct?.k || [], add = (k, n) => { if (!did.includes(k)) out.push({ k, n }); };
  for (const [d, n] of Object.entries(LIST)) if (['설날', '추석'].includes(n) && today >= addDays(d, -BEFORE) && today <= d) add(n + d, n);
  if (today >= addMonths(e, 1)) add('1m', '1개월');   // 다시 활동하면 ct를 지우므로 또 그만두면 새로 알린다
  return out;
}
// tell: 처리 결과를 알릴 회원(다니는 분도), talk: 연락을 권할 회원(동의한 분만), old: 그만둔 지 1년이 지난 회원(동의와 상관없이), none: 그만둔 날을 모르는 회원
export function list(S, today) {
  const ends = S.members.filter(isEnd).sort((a, b) => endOf(S, a) < endOf(S, b) ? 1 : -1);
  return { tell: S.members.map(m => ({ m, kind: tellOf(m, today) })).filter(x => x.kind && !(x.kind === '2y' && isEnd(x.m) && expired(S, x.m, today))), none: ends.filter(m => !endOf(S, m)),
    talk: ends.map(m => ({ m, why: reasons(S, m, today) })).filter(x => x.why.length),
    old: ends.filter(m => expired(S, m, today) && !(okDay(m.keepTo) && today < m.keepTo)) };
}
// 상태를 바꿔 저장할 때. 종료로 바꾸면 그만둔 날을 적고, 다시 활동하면 지난 종료의 표시를 지운다
export function setEnd(S, m, was, day, today) {
  if (isEnd(m)) { if (was !== '종료') for (const k of ['ct', 'keepTo']) delete m[k]; const d = okDay(day) ? day : was === '종료' ? '' : today; if (d) m.endAt = d > today ? today : d; }
  else if (was === '종료') for (const k of ['endAt', 'ct', 'keepTo']) delete m[k];
}
export function setAgree(m, on, today, day) {
  if (on && !agreed(m)) { const d = okDay(day) && day < today ? day : today; m.again = { d: m.again?.off > d ? m.again.off : d }; }   // 그만 받겠다고 한 날보다 이른 동의로 되살리지 않는다
  else if (!on && agreed(m)) m.again = { ...m.again, off: today };
}
// 두 기기에서 모두 바꿨을 때 (sync.js). 연락한 표시는 합치고, "그만"은 그 뒤에 새로 동의하지 않았으면 남긴다
export const mergeCt = (a, b) => { const d = [a.d, b.d].filter(okDay).sort().at(-1); return { k: [...new Set([...(a.k || []), ...(b.k || [])])], ...(d ? { d } : {}) }; };
export function mergeAgain(a, b) {
  const [lo, hi] = a.d <= b.d ? [a, b] : [b, a]; if (lo.d === hi.d) { const x = { ...lo, ...hi }, c = [lo.c, hi.c].filter(okDay).sort().at(-1); if (c) x.c = c; return x; }
  return !hi.off && lo.off && lo.off >= hi.d ? { ...hi, off: lo.off, ...(lo.so ? { so: lo.so } : {}) } : hi;
}
export const night = h => h >= 21 || h < 8;        // 이 시간에는 광고성 메시지를 보내지 않는다
// 안부처럼 보여도 재등록을 바라는 글이라 모두 광고 표시와 거부 방법을 넣는다
export const KINDS = [['hi', '안부'], ['ball', '테니스 생각'], ['re', '재등록 안내']];
export function text(kind, S, m, fest = '') {
  const c = S.coach || '코치', v = S.venue?.name || '';
  const body = {
    fest: `${m.name}님, 안녕하세요! ${c}입니다 🎾\n즐거운 ${fest} 보내세요. 연휴에 가족과 가볍게 공 주고받는 시간도 있으시면 좋겠어요.`,
    hi: `${m.name}님, 안녕하세요! ${c}입니다 🎾\n그동안 잘 지내셨어요? 같이 레슨하던 때가 생각나서 안부 드려요.`,
    ball: `${m.name}님, 안녕하세요! ${c}입니다 🎾\n요즘도 라켓 잡으시나요? 오랜만이어도 몸은 금방 기억해요. 벽치기 10분이나 가벼운 스윙부터 다시 해 보세요!`,
    re: `${m.name}님, 안녕하세요! ${c}입니다 🎾\n다시 테니스 하고 싶으실 때 편하게 말씀해 주세요. 가능한 요일과 시간을 알려 주시면 자리를 찾아볼게요.`,
  }[kind];
  return `(광고) ${[v, c].filter(Boolean).join(' ')} / ${S.venue?.tel || ''}\n${body}\n\n무료 수신거부: "그만"이라고 답장해 주세요 (비용 없음)`;
}
const who = S => [S.venue?.name, S.coach || '코치'].filter(Boolean).join(' '), day = d => `${+d.slice(0, 4)}년 ${+d.slice(5, 7)}월 ${+d.slice(8)}일`;
// 만나서 보여 드리는 동의 글. 동의만 받으려고 문자·카톡으로 보내면 그 자체가 위반이 될 수 있어 복사 버튼을 두지 않는다
export const ASK = ['이름, 연락처, 레슨을 마친 날을 아래 안내를 보내는 데 씁니다. 레슨을 마친 날부터 1년까지만 씁니다.', '카톡·문자로 안부, 테니스 소식, 재등록 안내(광고)를 보내 드립니다.'];
export const askHead = S => `${who(S)}입니다. 레슨을 그만두신 뒤에도 가끔 안부와 재등록 안내를 드려도 될까요?`;
// 처리 결과 글. 홍보 내용을 넣지 않는다
export const tellText = (kind, S, m) => `${who(S)}입니다. ` + {
  on: () => `${m.name}님께서 ${day(m.again.d)}에 개인정보 이용과 광고성 정보 수신에 동의하신 것으로 처리했습니다. 그만 받고 싶으시면 언제든 "그만"이라고 답장해 주세요.`,
  off: () => `${m.name}님께서 ${day(m.again.off)}에 요청하신 광고성 정보 수신거부가 처리되었습니다.`,
  '2y': () => `${m.name}님께서 ${day(m.again.d)}에 카톡·문자로 광고성 정보를 받는 것에 동의하신 사실을 다시 알려 드립니다. 그만 받고 싶으시면 언제든 "그만"이라고 답장해 주세요.`,
}[kind]();
