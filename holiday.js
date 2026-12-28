// 매치업 — 공휴일 레슨 확인 (docs/spec/holiday-ask.md). 화면·네트워크 없이 계산만 한다
// 날짜는 2027년 월력요항 기준. 해마다 다음 해를 추가한다. 임시공휴일·업장 쉬는 날은 앱의 업장 정보에서 직접 넣는다(S.hdays)
export const LIST = {
  '2027-01-01': '신정', '2027-02-06': '설날 연휴', '2027-02-07': '설날', '2027-02-08': '설날 연휴', '2027-02-09': '설날 대체공휴일',
  '2027-03-01': '삼일절', '2027-05-01': '노동절', '2027-05-03': '노동절 대체공휴일', '2027-05-05': '어린이날', '2027-05-13': '부처님오신날', '2027-06-06': '현충일',
  '2027-07-17': '제헌절', '2027-07-19': '제헌절 대체공휴일', '2027-08-15': '광복절', '2027-08-16': '광복절 대체공휴일',
  '2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴', '2027-10-03': '개천절', '2027-10-04': '개천절 대체공휴일',
  '2027-10-09': '한글날', '2027-10-11': '한글날 대체공휴일', '2027-12-25': '성탄절', '2027-12-27': '성탄절 대체공휴일', '2028-01-01': '신정',
};
export const AHEAD = 7;                            // 며칠 전부터 알릴지
const own = S => Array.isArray(S.hdays) ? S.hdays.filter(h => h && /^\d{4}-\d{2}-\d{2}$/.test(h.d)) : [];
export const nameOf = (S, d) => own(S).find(h => h.d === d)?.n || LIST[d] || '';
export function addDays(d, n) { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
// 레슨에 적은 결정. 레슨을 다른 날로 옮겼으면 없는 것으로 본다
export const markOf = l => l.hq && l.hq.d === l.date ? l.hq.a : '';
// 'new'(아직 안 정함) | 'ask'(답 기다림) | 'yes'(할게요) | 'no'(쉴게요) | 'go'(진행하기로 정함)
// 'flip': 진행으로 정했는데 그 직후 도착한 답이 쉴게요. 쉴게요를 보고 진행으로 정했으면(hq.r) 'go'
export function stateOf(l, answers) {
  const r = (answers || []).find(x => x.mid === l.mid && x.lid === l.id && x.d === l.date && x.t === l.time);
  const a = markOf(l); if (!a) return 'new';
  if (a === 'go') return r?.ans === 'off' && l.hq.r !== 'off' ? 'flip' : 'go';
  return !r ? 'ask' : r.ans === 'go' ? 'yes' : 'no';
}
// 오늘부터 7일 안의 공휴일과 그날 예정 레슨. [{ d, n, ls: [{ l, st }] }], 레슨이 없는 날은 뺀다
export function days(S, today, answers, ok = () => true) {
  const end = addDays(today, AHEAD), by = new Map();
  for (const l of S.lessons) if (l.status === 'plan' && l.date >= today && l.date <= end && nameOf(S, l.date) && ok(l)) by.set(l.date, [...(by.get(l.date) || []), l]);
  return [...by.keys()].sort().map(d => ({ d, n: nameOf(S, d), ls: by.get(d).sort((a, b) => a.time < b.time ? -1 : a.time > b.time ? 1 : 0).map(l => ({ l, st: stateOf(l, answers) })) }));
}
