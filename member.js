// 매치업 — 회원 화면 (보기 + 레슨 변경 신청, docs/spec/member-view.md)
// 회원은 신청만 남긴다. 일정과 남은 횟수는 코치 앱에서 승인해야 바뀐다.
// 코치 앱의 코드·데이터를 불러오지 않는다(R8). 이름·링크 값·비밀번호를 console에 찍지 않는다(R10).
// 주소의 # 뒤가 링크 값. 홈 화면에 추가해도 남도록 주소에서 지우지 않는다. 비밀번호는 저장하지 않고 서버가 준 열쇠만 기기에 둔다.

const CFG = window.APP_CONFIG || {};
const app = document.getElementById('app'), nav = document.getElementById('nav');
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const ST = { ok: '진행', noshow: '노쇼(차감)', miss: '회원 휴강', off: '휴강' };
const GST = { ok: '참석', abs: '결석', off: '휴강' };   // 그룹 반원 (view.grp가 있으면 반원의 화면)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEYS = 'memberView';                        // { 링크 값: 열쇠 } 한 폰에서 두 사람(가족) 것을 볼 수 있게
const LAST = 'memberView:last';
const store = {
  all() { try { return JSON.parse(localStorage.getItem(KEYS)) || {}; } catch (e) { return {}; } },
  get: t => store.all()[t],
  set(t, k) { try { const a = store.all(); if (k) { a[t] = k; localStorage.setItem(LAST, t); } else { delete a[t]; if (localStorage.getItem(LAST) === t) localStorage.removeItem(LAST); } localStorage.setItem(KEYS, JSON.stringify(a)); } catch (e) { } },
  last(t) { try { if (t) localStorage.setItem(LAST, t); return localStorage.getItem(LAST) || ''; } catch (e) { return ''; } },   // 마지막에 본 링크 (바탕화면 앱은 이것을 연다)
};
let token = '', view = null, viewAt = null, tab = 'home', seq = 0;
let cms = null, cw = null;                         // cms: 노트 댓글(null이면 댓글 기능 없음), cw: 댓글 쓰는 중 { k, id }
let ans = null, ansGen = 0, ansBusy = '', ansErr = {};   // ans: 공휴일 답(null이면 아직 못 받음), ansBusy: 답을 보내는 중인 레슨 id
let ren, renGen = 0, renBusy = '', renErr = '';     // ren: 재등록 답 { s, ans }(undefined면 아직 못 받음, null이면 답 안 함), renBusy: 보내는 중인 답
let offs = null, offGen = 0, offBusy = '', offErr = {};   // offs: 휴강 답(null이면 아직 못 받음), offBusy: 답을 보내는 중인 레슨 id
let asq, asqGen = 0, askBusy = false, askErr = '', askTop = false;   // asq: 내 마지막 상담 요청(undefined면 아직 못 받음, null이면 없음), askTop: 불참 신청을 마친 직후라 상담 안내를 맨 위에
let pwOn = false, pwSeq = -1, pwSent = '';           // pwOn: 서버에 비밀번호 바꾸기가 준비됨, pwSent: 보냈는데 응답을 못 받은 새 번호
let manner = null;                                // 초보 매너 Q&A 문구(manner.js). 못 불러오면 null
let reqs = null, form = null, msg = '';           // reqs: 신청 내역(null이면 신청 기능 없음), form: 신청 쓰는 중 { l, kind, sure: 규정 확인 창이 열림 }, msg: 한 번 보일 안내

async function rpc(fn, args) {
  const r = await fetch(`${CFG.SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: CFG.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(args), referrerPolicy: 'no-referrer', cache: 'no-store' });
  if (!r.ok) throw new Error('server ' + r.status);
  return r.status === 204 ? null : r.json();
}

// ---------- 날짜 (한국 시간 기준: 해외에 있어도 레슨 시각이 어긋나지 않게) ----------
const kst = t => new Date(+t + 9 * 3600e3).toISOString();         // 'YYYY-MM-DDTHH:MM…' 한국 시각
const wd = d => DAYS[new Date(d + 'T00:00:00Z').getUTCDay()];
const long = d => `${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일 ${wd(d)}요일`;
const short = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)} (${wd(d)})`;
const md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`, isD = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
const mdK = d => `${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일`;
const today = () => kst(Date.now()).slice(0, 10);
const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const ended = l => Date.parse(`${l.d}T${l.t}:00+09:00`) + (l.dur || 30) * 60e3 <= Date.now();

// ---------- 화면 ----------
function gate(title, text, body = '') {
  nav.hidden = true; app.className = 'gate';
  app.innerHTML = `<img src="icon-192.png" alt="매치업"><h1>${title}</h1><p>${text}</p>${body}`;
}
const retry = '<button class="btn pri w" data-act="retry">다시 시도</button>';
const G = {
  none: () => gate('초대 링크로 열어 주세요', '코치님이 보내 주신 링크를 눌러야 볼 수 있어요.'),
  bad: () => gate('열 수 없는 링크예요', '링크가 바뀌었거나 끊겼어요. 코치님께 새 링크를 부탁해 주세요.', retry),
  locked: () => gate('잠겨 있어요', '비밀번호를 5번 잘못 넣어서 잠갔어요. 코치님께 비밀번호 초기화를 부탁해 주세요.', retry),
  off: () => gate('지금은 볼 수 없어요', '아직 준비 중이거나 보기가 끝났어요. 궁금한 점은 코치님께 문의해 주세요.', retry),
  net: () => gate('연결하지 못했어요', '인터넷 연결을 확인하고 다시 시도해 주세요.', retry),
};
const pinBox = (id, name, ac) => `<label for="${id}">${name}</label><input id="${id}" type="password" inputmode="numeric" maxlength="6" autocomplete="${ac}" aria-describedby="err">`;
const errBox = '<div class="err" id="err" role="alert"></div>';
function pinNew() {
  gate('비밀번호를 정해 주세요', '숫자 6자리예요. 다음에 이 링크를 새 기기에서 열 때 필요해요.', `<form data-form="new">${pinBox('p1', '새 비밀번호', 'new-password')}${pinBox('p2', '한 번 더', 'new-password')}${errBox}<button class="btn pri w">정하고 보기</button></form>`);
}
function pinAsk() {
  gate('비밀번호를 넣어 주세요', '정해 두신 숫자 6자리예요. 잊으셨으면 코치님께 초기화를 부탁해 주세요.', `<form data-form="login">${pinBox('p1', '비밀번호', 'current-password')}${errBox}<button class="btn pri w">보기</button></form>`);
}

// 보강 날짜 (docs/spec/stage4a.md): mf = 원래 휴강한 날, mt = 휴강한 레슨에 잡힌 보강. 옛 내용에는 없을 수 있다
const mkSay = l => l.mk && isD(l.mf) ? `<small class="hs">${md(l.mf)}분 보강</small>` : '';
const row = (l, right) => `<li><b>${short(l.d)} ${esc(l.t)}${mkSay(l)}${holSay(l)}</b>${l.mk && !mkSay(l) ? '<span class="mk">보강</span>' : ''}${right || ''}</li>`;
const hasNote = n => !!n.t || /^https:\/\//.test(n.v || '') || (/^https:\/\//.test(n.c || '') && n.cx > today());   // 영상이 지워져 보여 줄 것이 없는 노트는 뺀다
const noteCard = (n, extra = '') => `<div class="card"><div class="k"><span>${n.pin ? '<span class="pin">📌 고정한 노트</span>' : '레슨 노트'}</span><span>${long(n.d)}</span></div>${n.t ? `<p>${esc(n.t)}</p>` : ''}${/^https:\/\//.test(n.v || '') ? `<a class="btn vid" href="${esc(n.v)}" target="_blank" rel="noopener noreferrer">영상 링크 열기</a>` : ''}${/^https:\/\//.test(n.c || '') && n.cx > today() ? `<div class="cv"><button class="btn w" data-act="clip" data-u="${esc(n.c)}">레슨 영상 보기</button><p class="k">${short(n.cx)}에 지워져요</p></div>` : ''}${extra}</div>`;
function clipShow(b) {
  const box = b.parentElement, v = document.createElement('video'), s = document.createElement('button');
  Object.assign(v, { className: 'clip', src: b.dataset.u, poster: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', controls: true, muted: true, loop: true, playsInline: true });
  s.className = 'btn w'; s.textContent = '느리게 보기';
  s.onclick = () => { const slow = v.playbackRate === 1; v.playbackRate = slow ? .4 : 1; s.textContent = slow ? '원래 속도로' : '느리게 보기'; v.play().catch(() => { }); };
  v.onerror = () => { box.innerHTML = '<p>영상을 불러오지 못했어요. 이미 지워졌을 수 있어요.</p>'; };
  box.replaceChildren(v, s); v.play().catch(() => { });
}
const gRow = l => row(l, `<span class="${Object.hasOwn(GST, l.st) ? l.st : ''}">${l.cut ? '불참 · 1회 차감' : l.dc ? '휴강 할인' : GST[l.st] || ''}</span>`), absSay = l => l.abs ? `<span class="st">${l.cut ? '불참 예정<small>1회 차감</small>' : '결석 예정'}</span>` : '';
const pastRow = l => view.grp ? gRow(l) : row(l, `<span class="${Object.hasOwn(ST, l.st) ? l.st : ''}">${l.n ? `${+l.n}회차 · ` : ''}${l.cut ? '회원 사정<small>1회 차감</small>' : ST[l.st] || ''}${['miss', 'off'].includes(l.st) && isD(l.mt?.d) ? `<small> → ${md(l.mt.d)} ${esc(l.mt.t)} 보강</small>` : ''}</span>`);
// ---------- 노트 댓글 ----------
const canCm = n => !!(cms && view.cmt && n.k), cmsOf = k => cms.filter(c => c.k === k);
const cAt = x => { const a = kst(Date.parse(x)); return `${+a.slice(5, 7)}/${+a.slice(8, 10)} ${a.slice(11, 16)}`; };
const MSG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H10l-5 4v-4H4z"/></svg>';
const cRow = c => `<div class="c1${c.who === 'm' ? ' me' : ''}"><small>${c.who === 'c' ? '코치님' : '나'} · ${cAt(c.at)}${c.nw ? '<span class="new">새 댓글</span>' : ''}</small><p>${esc(c.t)}</p>${c.who === 'm' ? `<button class="txt" data-act="cmDel" data-id="${esc(c.id)}">지우기</button>` : ''}</div>`;
function cmHtml(k) {
  const a = cmsOf(k), old = a.slice(0, -3), last = a.slice(-3);
  return `${old.length ? `<details ${old.some(c => c.nw) ? 'open' : ''}><summary>이전 댓글 ${old.length}개 보기</summary>${old.map(cRow).join('')}</details>` : ''}${last.map(cRow).join('')}
    ${cw?.k === k ? `<form data-form="cm"><label for="cmT">댓글</label><textarea id="cmT" maxlength="300" placeholder="궁금한 점이나 연습한 내용을 남겨 주세요"></textarea><div class="err" id="cmErr" role="alert"></div><button class="btn pri w">남기기</button><button type="button" class="txt" data-act="cmClose">그만두기</button></form>` : `<button class="btn${a.length ? ' pri' : ''} w" data-act="cmOpen" data-k="${esc(k)}">${MSG}댓글 쓰기</button>`}`;
}
const cmBox = k => `<div class="cm" data-k="${esc(k)}">${cmHtml(k)}</div>`;
function cmFill(k) { for (const el of app.querySelectorAll('.cm')) if (el.dataset.k === k) el.innerHTML = cmHtml(k); }   // 그 노트의 댓글만 다시 그린다 (보던 영상은 그대로)
const cmHome = () => { const n = cms && view.cmt ? cms.filter(c => c.nw && (view.notes || []).some(x => x.k === c.k && hasNote(x))).length : 0; return n ? `<button class="cmbar" data-tab="note">${MSG}<span><b>코치님이 댓글을 남겼어요</b><small>새 댓글 ${n}개 보기</small></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>` : ''; };
async function loadCms() {                         // 서버 준비 전이거나 실패하면 댓글 없이 보기만
  const n = seq, key = store.get(token); if (!key || !view?.cmt) { cms = null; return; }
  try { const r = await rpc('mv_comments', { p_key: key }); if (n === seq) cms = Array.isArray(r) ? r : null; } catch (e) { }
}
function cmSeen() {                                // 노트 화면에 실제로 보인 것만 본 것으로. "새 댓글" 표시는 다음에 그릴 때 사라진다
  const on = new Set([...app.querySelectorAll('.cm')].map(x => x.dataset.k)), ids = (cms || []).filter(c => c.nw && on.has(c.k)).map(c => c.id); if (!ids.length) return;
  cms = cms.map(c => ids.includes(c.id) ? { ...c, nw: false } : c);
  rpc('mv_comment_seen', { p_key: store.get(token), p_ids: ids }).catch(() => { });
}
const newId = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128; return [...b].map((x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join(''); };
const CERR = { empty: '댓글을 적어 주세요.', gone: '지금은 이 노트에 댓글을 남길 수 없어요. 화면을 다시 열어 확인해 주세요.', many: '지금은 더 남길 수 없어요. 코치님께 직접 연락해 주세요.' };
async function cmSend(f) {
  const t = document.getElementById('cmT').value.trim(), err = document.getElementById('cmErr'), btn = f.querySelector('.pri'), n = seq, w = cw;
  err.textContent = ''; if (!t) return void (err.textContent = CERR.empty);
  btn.disabled = true;
  try {
    const r = await rpc('mv_comment_add', { p_key: store.get(token), p_id: w.id, p_k: w.k, p_body: t }); if (n !== seq) return;
    if (r.st === 'bad') return boot();
    if (r.st === 'ok') { await loadCms(); if (n !== seq) return; if (cms && !cms.some(c => c.id === w.id)) cms.push({ id: w.id, k: w.k, who: 'm', t, at: new Date().toISOString(), nw: false }); if (cw === w) cw = null; cmFill(w.k); return; }
    err.textContent = CERR[r.st] || '남기지 못했어요. 다시 시도해 주세요.';
  } catch (x) { if (n === seq) err.textContent = '연결하지 못했어요. 다시 눌러 주세요.'; }   // 같은 id로 다시 보내므로 두 번 남지 않는다
  btn.disabled = false;
}
async function cmDel(b) {
  if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = '한 번 더 누르면 지워요'; return; }
  const n = seq, c = cms?.find(x => x.id === b.dataset.id); if (!c) return; b.disabled = true;
  try { await rpc('mv_comment_del', { p_key: store.get(token), p_id: c.id }); if (n !== seq || !cms) return; cms = cms.filter(x => x.id !== c.id); if (cw?.k !== c.k) cmFill(c.k); else b.closest('.c1').remove(); }
  catch (x) { b.disabled = false; b.textContent = '연결하지 못했어요. 다시 누르기'; }
}
// ---------- 공휴일 레슨 여부 (docs/spec/holiday-ask.md) ----------
// 회원의 답만으로는 일정이 바뀌지 않는다. 코치가 확정하면 h.a가 'go'가 되거나(진행) 레슨이 휴강으로 바뀐다
const isAsk = l => !!(view.hol && l.h?.a === 'ask' && l.id);
const holSay = l => !view.hol || !l.h ? '' : `<small class="hs">${l.h.a === 'go' ? '공휴일에도 레슨해요' : '공휴일이라 아직 확정 전이에요'}</small>`;
const ansOf = l => (ans || []).find(a => a.lid === l.id && a.d === l.d && a.t === l.t)?.ans;
function holHtml(l) {
  const a = ansOf(l), bt = (v, s) => `<button class="btn pick" data-act="hol" data-id="${esc(l.id)}" data-v="${v}" aria-pressed="${a === v}" ${ansBusy ? 'disabled' : ''}>${a === v ? '✓ ' : ''}${s}</button>`;
  const mine = a ? `"${a === 'go' ? '할게요' : '쉴게요'}"로 답하셨어요. ` : '';
  const body = l.d <= today() ? `<p>${mine}오늘 레슨은 코치님께 직접 연락해 주세요.</p>`
    : !ans ? '<p>고르신 답을 불러오지 못했어요. 잠시 뒤 화면을 다시 열어 주세요.</p>'
    : `<div class="g2 eq">${bt('go', '할게요')}${bt('off', '쉴게요')}</div><p role="status">${a ? `${mine}코치님이 확인하면 확정돼요. 그 전에는 바꿀 수 있어요.` : '쉬셔도 남은 횟수는 줄지 않아요.'}</p><div class="err" role="alert">${ansErr[l.id] || ''}</div>`;
  return `<b>${esc(l.h.n || '공휴일')}(${+l.d.slice(5, 7)}/${+l.d.slice(8, 10)}) 레슨, 하시나요?</b><p class="k">${long(l.d)} ${esc(l.t)}</p>${body}`;
}
const holCard = l => `<div class="card hol" data-id="${esc(l.id)}">${holHtml(l)}</div>`;
function holFill() { for (const el of app.querySelectorAll('.hol')) { const l = (view?.next || []).find(x => x.id === el.dataset.id); if (l && isAsk(l)) el.innerHTML = holHtml(l); } }   // 카드만 다시 그린다 (보던 영상은 그대로)
async function loadAns() {
  const n = seq, g = ansGen, key = store.get(token); if (!key || !view?.hol) { ans = null; return; }
  try { const r = await rpc('mv_answers', { p_key: key }); if (n === seq && g === ansGen) { ans = Array.isArray(r) ? r : null; ansErr = {}; } } catch (e) { }   // 그사이 답을 골랐으면 늦게 온 목록은 버린다
}
async function holSend(b) {
  const id = b.dataset.id, v = b.dataset.v, l = (view?.next || []).find(x => x.id === id), n = seq; if (!l || ansBusy || !ans || ansOf(l) === v) return;
  ansBusy = id; ansErr = {}; ansGen++; holFill(); let st = 'net';
  try { st = (await rpc('mv_answer', { p_key: store.get(token), p_lid: id, p_ans: v }))?.st; } catch (e) { }
  if (n !== seq) return; ansGen++;
  if (st === 'net') { await loadAns(); if (n !== seq) return; if (ansOf(l) === v) st = 'ok'; }   // 응답만 못 받고 저장은 된 경우
  ansBusy = '';
  if (st === 'bad') return boot();
  if (st === 'ok') ans = [...(ans || []).filter(a => !(a.lid === id && a.d === l.d && a.t === l.t)), { lid: id, d: l.d, t: l.t, ans: v }];
  else if (ans) ansErr[id] = st === 'net' ? '연결하지 못했어요. 다시 눌러 주세요.' : st === 'late' ? '오늘 레슨은 코치님께 직접 연락해 주세요.' : st === 'gone' ? '그사이 코치님이 확정했거나 일정이 바뀌었어요. 화면을 다시 열어 확인해 주세요.' : '답을 남기지 못했어요. 다시 눌러 주세요.';
  holFill();
  if (st === 'gone' && tab === 'home') { msg = '그사이 코치님이 확정했거나 일정이 바뀌었어요. 지금 일정을 확인해 주세요.'; const v0 = view; await refresh(); if (n === seq && view !== v0) scrollTo(0, 0); msg = ''; }   // 새 일정을 받으면 맨 위에 안내가 보이고, 못 받으면 카드의 안내가 남는다
}
// ---------- 날씨·공휴일·코치 사정 휴강의 답 (docs/spec/off.md) ----------
// 답만으로는 일정·횟수·결제가 바뀌지 않는다. view.off가 없으면(코치가 켜기 전) 아무것도 나오지 않는다
const OFFW = { y: '보강을 원해요', n: '미뤄도 괜찮아요' };
const offAll = () => (Array.isArray(view?.off) ? view.off : []).filter(o => isD(o.d)).sort((a, b) => a.d + a.t < b.d + b.t ? 1 : -1);
const offOpen = o => !!o.ask && o.st !== 'mk' && isD(o.by) && o.by >= today();
const offW = o => { if (!o.ask) return o.w || ''; const a = (offs || []).find(x => x.lid === o.id && x.d === o.d); return a && !(+o.wt >= Date.parse(a.at)) ? a.w : o.w || ''; };   // 답을 받는 중일 때만 서버의 내 답을 보고, 코치님이 대신 적은 답과 견줘 나중 것을 쓴다
// 지금 보여 줄 상태. 내 답이 코치 앱에 아직 안 닿았으면 내 답을 따르고, 답 없이 기한이 지났으면 연기로 본다
const offSt = o => o.st === 'mk' ? 'mk' : offW(o) !== (o.w || '') ? (offW(o) === 'y' ? 'want' : 'no') : o.st !== 'wait' ? o.st : !offOpen(o) ? 'no' : offW(o) === 'y' ? 'want' : offW(o) === 'n' ? 'no' : 'wait';
// 그룹 반원의 휴강 (docs/spec/goff.md): 보강을 원하는지 할인을 받을지. 코치님이 확정하기 전에는 'wait'이고 횟수·금액은 바뀌지 않는다
const GOFFW = { y: '보강을 원해요', n: '할인받을게요' };
function gOffHtml(o) {
  const w = offW(o), open = offOpen(o), dcS = +o.ea > 0 ? `${wonS(o.ea)}을` : '1회분 금액을', nx = `${o.nx ? '그다음' : '다음'} 결제에서`, rule = `<p>보강은 ${+o.min || 3}명 이상 원하실 때 해요. 보강하지 않으면 이 수업을 1회로 세고, ${nx} ${dcS} 빼 드려요.</p>`, ok = ' 코치님이 확인하고 정해서 알려 드려요.';
  const body = o.st === 'mk' ? `<p>보강이 잡혔어요.</p><div class="big">${isD(o.mt?.d) ? `${long(o.mt.d)} ${esc(o.mt.t)}` : ''}</div><p>못 오시면 1회 진행한 것으로 세고 추가 보강·할인은 없어요.</p>`
    : o.st === 'dc' ? `<p role="status">${w === 'y' ? '이번에는 보강 대신 할인으로 정해졌어요. ' : ''}이 수업은 1회로 세고, 휴강 할인 ${+o.amt > 0 ? wonS(o.amt) + '을' : '금액을'} ${nx} 빼 드려요.</p>`
    : o.st === 'want' ? '<p role="status">보강하기로 했어요. 날짜는 코치님이 정해서 알려 드려요.</p>'
    : w === 'y' ? `<p role="status">보강을 원한다고 알렸어요.${ok}</p>${rule}`
    : w === 'n' ? `<p role="status">할인받겠다고 알렸어요.${ok}</p><p>할인으로 정해지면 이 수업을 1회로 세고, ${nx} ${dcS} 빼 드려요.</p>`
    : open ? `<p>아직 횟수는 줄지 않았어요. 다음 결제일은 그대로예요.</p>${rule}` : `<p role="status">답할 수 있는 날이 지나 할인으로 정해요.${ok}</p>`;
  const bt = v => `<button class="btn pick w" data-act="off" data-id="${esc(o.id)}" data-v="${v}" aria-pressed="${w === v}" ${offBusy ? 'disabled' : ''}>${w === v ? '✓ ' : ''}${GOFFW[v]}</button>`;
  const ask = o.st !== 'wait' || !open ? '' : !offs ? '<p>고르신 답을 불러오지 못했어요. 잠시 뒤 화면을 다시 열어 주세요.</p>'
    : `${bt('y')}${bt('n')}<p class="k">${w ? `${mdK(o.by)}까지 바꿀 수 있어요.` : `${mdK(o.by)}까지 답이 없으면 할인으로 정해요.`}</p><div class="err" role="alert">${offErr[o.id] || ''}</div>`;
  return `<b>${mdK(o.d)} 수업을 ${o.d < today() ? '쉬었어요' : '쉬어요'}</b>${body}${ask}`;
}
function offHtml(o) {
  if (o.g) return gOffHtml(o);
  const st = offSt(o), w = offW(o), open = offOpen(o), mv = (n, a, b) => isD(a) && isD(b) && a !== b ? `<div><dt>${n}</dt><dd>${mdK(a)} → ${mdK(b)}</dd></div>` : '';
  const rows = (o.pre ? '' : mv('다음 결제일', o.p0, o.p1)) + mv('마지막 레슨', o.e0, o.e1), late = `${rows ? `<dl>${rows}</dl>` : ''}${o.pre ? '<p>결제는 그대로이고 일정만 뒤로 가요.</p>' : ''}`;
  const tm = o.tm ? '<p>함께 하시는 분이 모두 원하실 때 보강해요.</p>' : '';
  const body = st === 'mk' ? `<p>보강이 잡혔어요.</p><div class="big">${isD(o.mt?.d) ? `${long(o.mt.d)} ${esc(o.mt.t)}` : ''}</div><p>${o.nx ? '지난 회차에 쉰 레슨이라 이번 회차의 1회로 진행해요.' : '횟수는 줄지 않고 결제일은 그대로예요.'}</p>`
    : st === 'want' ? open ? `<p role="status">보강을 원한다고 알렸어요. 날짜는 코치님이 정해서 알려 드려요.</p>${tm}` : '<p role="status">보강하기로 했어요. 날짜는 코치님이 정해서 알려 드려요.</p>'
    : st === 'no' ? `<p role="status">${w === 'n' ? '뒤로 미루기로 했어요.' : '이번에는 뒤로 미루게 됐어요.'} 횟수는 줄지 않아요.</p>${late}`
    : `<p>횟수는 줄지 않아요.${rows ? ' 보강하지 않으면 이렇게 미뤄져요.' : o.pre ? '' : ' 보강하지 않으면 일정이 한 번 뒤로 가요.'}</p>${late}${tm}`;
  const bt = v => `<button class="btn pick w" data-act="off" data-id="${esc(o.id)}" data-v="${v}" aria-pressed="${w === v}" ${offBusy ? 'disabled' : ''}>${w === v ? '✓ ' : ''}${OFFW[v]}</button>`;
  const ask = !open ? '' : !offs ? '<p>고르신 답을 불러오지 못했어요. 잠시 뒤 화면을 다시 열어 주세요.</p>'
    : `${bt('y')}${bt('n')}<p class="k">${w ? `${mdK(o.by)}까지 바꿀 수 있어요.` : `${mdK(o.by)}까지 답이 없으면 뒤로 미뤄요.`}</p><div class="err" role="alert">${offErr[o.id] || ''}</div>`;
  return `<b>${mdK(o.d)} 레슨을 ${o.d < today() ? '쉬었어요' : '쉬어요'}</b>${body}${ask}`;
}
const offCards = top => offAll().filter(o => (offOpen(o) && (o.g ? o.st === 'wait' && !offW(o) : offSt(o) === 'wait')) === top).map(o => `<div class="card hol offc" data-off="${esc(o.id)}">${offHtml(o)}</div>`).join('');   // 답을 기다리는 것만 맨 위에
function offFill() { for (const el of app.querySelectorAll('[data-off]')) { const o = offAll().find(x => x.id === el.dataset.off); if (o) el.innerHTML = offHtml(o); } }   // 카드만 다시 그린다 (누른 자리가 움직이지 않게)
async function loadOffs() {
  const n = seq, g = offGen, key = store.get(token); if (!key || !offAll().length) { offs = null; return; }
  try { const r = await rpc('mv_off_get', { p_key: key }); if (n === seq && g === offGen) { offs = Array.isArray(r) ? r : null; offErr = {}; } } catch (e) { }   // 그사이 답을 골랐으면 늦게 온 목록은 버린다
}
async function offSend(b) {
  const id = b.dataset.id, v = b.dataset.v, o = offAll().find(x => x.id === id), n = seq; if (!o || offBusy || !offs || offW(o) === v) return;
  offBusy = id; offErr = {}; offGen++; offFill(); let st = 'net';
  try { st = (await rpc('mv_off_set', { p_key: store.get(token), p_lid: id, p_w: v }))?.st; } catch (e) { }
  if (n !== seq) return; offGen++;
  if (st === 'net' || st === 'ok') { await loadOffs(); if (n !== seq) return; if (offW(o) === v) st = 'ok'; }   // 시각은 서버 것을 쓴다. 응답만 못 받고 저장은 된 경우도 여기서 안다
  offBusy = '';
  if (st === 'bad') return boot();
  if (st === 'ok') { if (offW(o) !== v) offs = [...(offs || []).filter(a => a.lid !== id), { lid: id, d: o.d, w: v, at: new Date(Math.max(Date.now(), (+o.wt || 0) + 1)).toISOString() }]; }   // 저장은 됐는데 다시 읽기만 못 한 경우
  else offErr[id] = st === 'net' ? '연결하지 못했어요. 다시 눌러 주세요.' : st === 'late' ? '답할 수 있는 날이 지났어요. 코치님께 직접 연락해 주세요.' : st === 'gone' ? (o.g ? '그사이 코치님이 정했거나' : '그사이 코치님이 보강을 잡았거나') + ' 일정이 바뀌었어요. 화면을 다시 열어 확인해 주세요.' : '답을 남기지 못했어요. 다시 눌러 주세요.';
  offFill();
  if (st === 'gone' && tab === 'home') { msg = (o.g ? '그사이 코치님이 정했거나' : '그사이 코치님이 보강을 잡았거나') + ' 일정이 바뀌었어요. 지금 일정을 확인해 주세요.'; const v0 = view; await refresh(); if (n === seq && view !== v0) scrollTo(0, 0); msg = ''; }
}
// ---------- 재등록 의사 (docs/spec/stage3b.md) ----------
// 답만으로는 일정·횟수·결제가 바뀌지 않는다. 코치가 확정하면 rn.a가 'ok'가 된다 (무엇으로 확정했는지는 오지 않는다)
const RN = { go: '이어서 할게요', stop: '이번까지만 할게요', think: '아직 고민 중이에요' };
const renNow = () => ren === null ? null : ren && ren.s === view.rn.s ? ren : undefined;   // 등록분이 바뀌었으면 옛 답은 쓰지 않는다
function rnHtml() {
  const q = view.rn, a = renNow();
  if (q.a !== 'ask') return '<p class="k">다음 등록</p><b>코치님이 확인했어요</b>';
  if (q.until && q.until < today()) return '<p class="k">다음 등록</p><b>신청 기간이 지났어요</b><p>코치님께 직접 연락해 주세요.</p>';
  const bt = v => `<button class="btn pick w" data-act="rn" data-v="${v}" aria-pressed="${a?.ans === v}" ${renBusy ? 'disabled' : ''}>${a?.ans === v ? '✓ ' : ''}${RN[v]}</button>`;
  return `<b>다음 등록도 이어서 하시나요?</b><p class="k">${+view.left ? '이번 등록분이 1회 남았어요' : '이번 등록분을 모두 마쳤어요'}</p>${q.until ? `<p>${long(q.until)}까지 답해 주세요.</p>` : ''}${a === undefined ? '<p>고르신 답을 불러오지 못했어요. 잠시 뒤 화면을 다시 열어 주세요.</p>'
    : `${Object.keys(RN).map(bt).join('')}<p role="status">${a && Object.hasOwn(RN, a.ans) ? `"${RN[a.ans]}"로 답하셨어요. 코치님이 확인하기 전까지 바꿀 수 있어요.` : '답하셔도 일정이나 결제가 바로 바뀌지 않아요.'}</p><div class="err" role="alert">${renErr}</div>`}`;
}
const rnCard = () => view.rn ? `<div class="card hol" id="rn">${rnHtml()}</div>` : '';
function rnFill() { const el = document.getElementById('rn'); if (el && view?.rn) el.innerHTML = rnHtml(); }
async function loadRen() {
  const n = seq, g = renGen, key = store.get(token); if (!key || !view?.rn) { ren = undefined; return; }
  try { const r = await rpc('mv_renew_get', { p_key: key }); if (n === seq && g === renGen) { ren = r || null; renErr = ''; } } catch (e) { }   // 그사이 답을 골랐으면 늦게 온 것은 버린다
}
async function rnSend(b) {
  const v = b.dataset.v, s = view?.rn?.s, n = seq; if (!view?.rn || renBusy || renNow() === undefined || renNow()?.ans === v) return;
  renBusy = v; renErr = ''; renGen++; rnFill(); let st = 'net';
  try { st = (await rpc('mv_renew', { p_key: store.get(token), p_s: s, p_ans: v }))?.st; } catch (e) { }
  if (n !== seq) return; renGen++;
  if (st === 'net') { await loadRen(); if (n !== seq) return; if (ren?.s === s && ren.ans === v) st = 'ok'; }   // 응답만 못 받고 저장은 된 경우
  renBusy = '';
  if (st === 'bad') return boot();
  if (st === 'ok') { if (view.rn?.s === s) ren = { s, ans: v }; else { await loadRen(); if (n !== seq) return; } }
  else renErr = st === 'net' ? '연결하지 못했어요. 다시 눌러 주세요.' : st === 'late' ? '신청 기간이 지났어요. 코치님께 직접 연락해 주세요.' : st === 'gone' ? '그사이 코치님이 확인했거나 등록 내용이 바뀌었어요. 화면을 다시 열어 확인해 주세요.' : '답을 남기지 못했어요. 다시 눌러 주세요.';
  rnFill();
  if (st === 'gone' && tab === 'home') { msg = '그사이 코치님이 확인했거나 등록 내용이 바뀌었어요.'; const v0 = view; await refresh(); if (n === seq && view !== v0) scrollTo(0, 0); msg = ''; }
}
// ---------- 개인레슨 상담 (docs/spec/ask.md) ----------
// 그룹 반원만. 요청만 남기고 일정·횟수·결제는 바뀌지 않는다. view.ask가 없으면(서버 준비 전이거나 코치가 숨김) 아무것도 나오지 않는다
const SLOT = { am: '오전', pm: '오후', eve: '저녁' }, WEEK = [1, 2, 3, 4, 5, 6, 0];
// 지금 상태: 'talk' 코치가 확인함 | 'wait' 요청해 둠 | '' 새로 요청할 수 있음. 서버의 내 마지막 요청과 코치 앱이 보낸 것을 견준다 (mv_ask_add와 같은 기준)
function askSt() {
  const q = view?.ask, a = asq; if (!q) return ''; if (q.st === 'talk') return 'talk';
  if (a?.st === 'wait') return a.id === q.id && q.st === 'end' ? '' : 'wait';
  return q.st === 'wait' && !(a && a.id === q.id) ? 'wait' : '';
}
const wantSay = a => [WEEK.filter(d => (a.days || []).includes(d)).map((d, i, x) => DAYS[d] + (x.length === 1 ? '요일' : '')).join('·'), Object.keys(SLOT).filter(k => (a.slots || []).includes(k)).map(k => SLOT[k]).join('·')].filter(Boolean).join(' / ') || '요일·시간대는 고르지 않으셨어요';
function askHtml() {
  const q = view.ask, st = askSt(), a = asq?.st === 'wait' ? asq : null, er = `<div class="err" role="alert">${askErr}</div>`;
  if (st === 'talk') return '<p class="k">개인레슨 상담</p><b>코치님이 확인했어요</b><p>곧 연락드려요.</p>';
  if (st === 'wait') return `<p class="k">개인레슨 상담</p><b>상담 요청됨</b>${a ? `<p>${wantSay(a)}</p>` : ''}<p>코치님이 확인하고 연락드려요.</p>${a ? `<button class="btn w" data-act="askCancel" data-id="${esc(a.id)}" ${askBusy ? 'disabled' : ''}>요청 취소</button>` : ''}${er}`;
  return `<b>개인레슨 상담</b>${+q.n > 0 ? `<p>개인레슨은 회차당 ${+q.n}회 보강이 가능합니다.</p>` : ''}<button class="btn w" data-act="askOpen">개인레슨 상담 받기</button>${er}`;
}
const askCard = top => view.grp && view.ask && !!top === askTop && (view.ask.on || askSt()) ? `<div class="card hol" id="ask">${askHtml()}</div>` : '';
function askFill() { const el = document.getElementById('ask'); if (el && view?.ask) el.innerHTML = askHtml(); }
async function loadAsk() {
  const n = seq, g = asqGen, key = store.get(token); if (!key || !view?.ask) { asq = undefined; return; }
  try { const r = await rpc('mv_ask_get', { p_key: key }); if (n === seq && g === asqGen) { asq = r || null; askErr = ''; } } catch (e) { }   // 그사이 요청하거나 취소했으면 늦게 온 것은 버린다
}
function drawAsk() {
  const bt = (k, v, s, say) => `<button type="button" class="btn pick" data-act="askPick" data-k="${k}" data-v="${v}" aria-pressed="${form[k].includes(v)}" ${say ? `aria-label="${say}"` : ''}>${s}</button>`;
  app.className = 'in'; nav.hidden = false;
  app.innerHTML = `<h1>개인레슨 상담</h1><p class="place">고르지 않고 보내셔도 돼요.</p>
    <form data-form="ask" novalidate><div class="card"><div role="group" aria-labelledby="askD"><b id="askD">원하시는 요일</b><div class="askd">${WEEK.map(d => bt('days', d, DAYS[d], DAYS[d] + '요일')).join('')}</div></div>
    <div role="group" aria-labelledby="askS"><b id="askS">원하시는 시간대</b><div class="askd s">${Object.keys(SLOT).map(k => bt('slots', k, SLOT[k])).join('')}</div></div></div>
    <p class="note">여러 개 고르실 수 있어요. 지금 수업 일정은 바뀌지 않아요.</p>${errBox}<button class="btn pri w">상담 요청하기</button><button type="button" class="txt" data-act="formClose">그만두기</button></form>`;
}
const askHome = say => { form = null; askBusy = false; askErr = ''; msg = say; tab = 'home'; draw(); scrollTo(0, 0); };
async function askSend(f) {
  const err = document.getElementById('err'), btn = f.querySelector('.pri'), n = seq, f0 = form, was = asq?.id; if (askBusy) return;
  err.textContent = ''; btn.disabled = askBusy = true; asqGen++; let st = 'net';
  try { st = (await rpc('mv_ask_add', { p_key: store.get(token), p_days: f0.days, p_slots: f0.slots }))?.st; } catch (e) { }
  if (n !== seq) return; asqGen++;
  if (['ok', 'net', 'dup'].includes(st)) { await loadAsk(); if (n !== seq) return; if (st === 'net' && asq?.st === 'wait' && asq.id !== was) st = 'ok'; }   // 응답만 못 받고 저장은 된 경우
  askBusy = false; if (st === 'bad') return boot();
  if (st === 'ok') { if (asq?.st !== 'wait') asq = { id: '', days: f0.days, slots: f0.slots, st: 'wait' }; }   // 저장은 됐는데 다시 읽기만 못 한 경우
  if (form !== f0) { if (view && !form && tab === 'home') draw(); return; }   // 보내는 사이 다른 화면으로 갔으면 그 화면을 지킨다
  if (st === 'ok') { askTop = true; return askHome('상담을 요청했어요.'); }
  if (st === 'dup') { form = null; await refresh(); if (n === seq) askHome('이미 요청하신 상담이 있어요.'); return; }
  err.textContent = { net: '연결하지 못했어요. 다시 눌러 주세요.', many: '오늘은 더 요청할 수 없어요. 코치님께 직접 연락해 주세요.', gone: '지금은 상담을 요청할 수 없어요. 코치님께 직접 연락해 주세요.' }[st] || '요청하지 못했어요. 다시 눌러 주세요.'; btn.disabled = false;
}
async function askCancel(b) {
  const id = b.dataset.id, n = seq; if (askBusy) return;
  askBusy = true; askErr = ''; asqGen++; askFill(); let st = 'net';
  try { st = (await rpc('mv_ask_cancel', { p_key: store.get(token), p_id: id }))?.st; } catch (e) { }
  if (n !== seq) return; asqGen++;
  if (st === 'net') { await loadAsk(); if (n !== seq) return; if (asq?.id === id && asq.st === 'cancel') st = 'ok'; }
  askBusy = false; if (st === 'bad') return boot();
  if (st === 'ok') asq = { ...asq, id, st: 'cancel' };
  else if (st === 'seen' || st === 'gone') { if (!form) await refresh(); if (n !== seq) return; }
  else askErr = '연결하지 못했어요. 다시 눌러 주세요.';
  if (form || tab !== 'home') return; if (st === 'net' || !['ok', 'seen', 'gone'].includes(st)) return askFill();
  askHome(st === 'ok' ? '상담 요청을 취소했어요.' : st === 'seen' ? '코치님이 이미 확인했어요. 취소는 코치님께 직접 연락해 주세요.' : '이미 취소한 요청이에요.');
}
// ---------- 바탕화면에 추가 ----------
// 안드로이드: member.webmanifest를 붙이면 크롬이 추가 창(beforeinstallprompt)을 열게 해 준다. 앱은 # 없이 열리고 이 기기에 남은 마지막 링크(LAST)를 쓴다.
//   링크 값을 manifest에 넣지 않는다 (앱을 만들 때 구글 서버로 나간다)
// 아이폰: 추가한 앱의 저장소가 사파리와 따로라 주소의 # 값이 꼭 남아야 한다 → manifest를 붙이지 않아 지금 주소가 그대로 담긴다
const UA = navigator.userAgent, IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1), AND = /Android/.test(UA);
const KAKAO = /KAKAOTALK/i.test(UA), INAPP = KAKAO || /NAVER\(|Instagram|FBAN|FBAV|\bLine\//i.test(UA);
const INST = 'memberView:inst';                   // '1': 다음에(카드를 접고 맨 아래 글자 버튼만)
let instEv = null, instHelp = false, instDone = false;
const instCan = () => !instDone && !matchMedia('(display-mode: standalone)').matches && !navigator.standalone && (IOS || AND || !!instEv);
const instOff = () => { try { return localStorage.getItem(INST) === '1'; } catch (e) { return false; } };
const instSet = x => { try { x ? localStorage.setItem(INST, '1') : localStorage.removeItem(INST); } catch (e) { } };
if (!IOS && !INAPP) document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: 'member.webmanifest' }));
const SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M7 11H5v10h14V11h-2"/></svg>';
function instSteps() {
  const li = a => `<ol class="steps">${a.map(x => `<li>${x}</li>`).join('')}</ol>`;
  if (INAPP) return `<p>${KAKAO ? '카카오톡' : '이 앱'} 안에서는 추가할 수 없어요. ${IOS ? '사파리로' : '크롬으로'} 열어 주세요. 처음 한 번은 비밀번호를 다시 넣어요.</p>${KAKAO ? '<button class="btn pri w" data-act="instOut">다른 브라우저로 열기</button><p class="k">안 열리면 화면의 ⋮ 또는 공유 버튼에서 "다른 브라우저로 열기"를 눌러 주세요.</p>' : li([`화면의 메뉴(⋮ 또는 ⋯)를 눌러요`, `"${IOS ? '사파리' : '다른 브라우저'}로 열기"를 눌러요`])}`;
  if (IOS) return li([`화면의 공유 버튼 ${SHARE} 을 눌러요. 안 보이면 ⋯ 을 먼저 눌러요`, '아래로 내려 <b>홈 화면에 추가</b>를 눌러요', '오른쪽 위 <b>추가</b>를 눌러요']) + '<p class="k">바탕화면에서 처음 열 때 비밀번호를 한 번 더 넣어요.</p>';
  return li(['브라우저의 메뉴(⋮ 또는 ☰)를 눌러요', '<b>홈 화면에 추가</b>를 눌러요. 삼성 인터넷은 <b>현재 페이지 추가</b> 다음 <b>홈 화면</b>이에요', '<b>추가</b> 또는 <b>설치</b>를 눌러요']);
}
const instCard = () => !instCan() || instOff() ? '' : `<div class="card" id="inst"><b>바탕화면에 추가해 두세요</b><p>다음부터 링크 없이 바로 열 수 있어요.</p>${instHelp ? instSteps() : '<button class="btn pri w" data-act="instGo">바탕화면에 추가</button>'}<button class="txt" data-act="instLater">다음에 할게요</button></div>`;
async function instGo() {
  if (!instEv) { instHelp = true; return draw(); }
  const ev = instEv; instEv = null;                // 추가 창은 한 번만 열 수 있다
  try { ev.prompt(); await ev.userChoice; } catch (e) { instHelp = true; if (view && !form) draw(); }
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); instEv = e; if (!AND && view && !form && tab === 'home') draw(); });   // PC는 이때 카드가 처음 생긴다
addEventListener('appinstalled', () => { instDone = true; if (view && !form) { msg = '바탕화면에 추가했어요.'; tab = 'home'; draw(); scrollTo(0, 0); } });
// ---------- 레슨 변경 신청 ----------
const canReq = l => !!(reqs && l.id && (view.grp ? l.r?.g : view.req));
const waitOf = l => (reqs || []).find(r => r.st === 'wait' && r.lid === l.id);
const reqBtn = (l, w) => !canReq(l) ? '' : waitOf(l) ? '<span class="st wait">신청 확인 중</span>' : l.d <= today() ? (w ? '<p class="note" style="margin:8px 0 0">오늘 ' + (view.grp ? '수업 불참은' : '레슨 변경은') + ' 코치님께 직접 연락해 주세요.</p>' : '') : `<button class="btn ${w ? 'w' : 'sm'}" data-act="req" data-id="${esc(l.id)}">${view.grp ? '불참 신청' : '변경 신청'}</button>`;
// ---------- 휴강 규칙 (docs/spec/rule.md) ----------
// 계산은 코치 앱이 한다. 여기서는 받은 값을 보여 주고 확인만 받는다. view.pay·rtx·rl이 없으면(규칙을 켜기 전) 아무것도 나오지 않는다
const wonS = n => (+n).toLocaleString('ko-KR') + '원';
function payCard() {
  const p = view.pay, q = view.rl, t = today(); if (!p) return '';
  const d = isD(p.d) ? p.d : '', dc = +p.dc > 0 ? +p.dc : 0, calc = dc && +p.f > 0 && !p.done, amt = calc || (dc && !p.done && !(+p.amt > 0)) ? '' : +p.amt > 0 ? wonS(p.amt) : '';
  const ds = (Array.isArray(p.ds) ? p.ds : []).filter(isD).map(md).join(', '), dcT = `휴강 할인${ds ? `(${ds})` : ''}`;   // 휴강 할인 (docs/spec/goff.md): 기본 금액 − 할인 = 결제하실 금액
  const dcH = !dc ? '' : calc ? `<div class="offc"><dl><div><dt>기본 금액</dt><dd>${wonS(p.f)}</dd></div><div><dt>${dcT}</dt><dd>−${wonS(dc)}</dd></div><div><dt>결제하실 금액</dt><dd>${wonS(Math.max(0, +p.amt || 0))}</dd></div></dl></div>` : `<p>${dcT} ${wonS(dc)}을 ${p.done ? '그다음 결제에서 빼 드려요.' : '빼 드려요.'}</p>`;
  const big = p.done ? '결제를 마쳤어요' : d ? long(d) : '아직 정해지지 않았어요';
  const sub = p.done ? '다음 회차까지 결제하셨어요.' : [calc ? '' : amt || '금액은 코치님께 확인해 주세요.', !d ? '날짜가 정해지면 여기에 보여요.' : d < t ? '결제일이 지났어요. 이미 결제하셨으면 코치님께 알려 주세요.' : d === t ? '오늘이 결제일이에요.' : ''].filter(Boolean).map(x => `<span>${x}</span>`).join('');
  const by = q && isD(q.by) ? q.by : '';
  const mk = !q ? '' : `<div class="mkl"><div class="k">개인 사정 보강 · 이번 회차</div><div class="big">${+q.left > 0 ? `${+q.left}회 남았어요` : +q.n > 0 ? '모두 썼어요' : '없어요'}</div>${+q.left > 0 ? `<p>${!by ? '기한은 다음 결제일이 정해지면 보여요.' : by < t ? `기한(${long(by)})이 지났어요.` : `${long(by)}까지 할 수 있어요.`}</p>` : ''}</div>`;
  const has = q || (view.next || []).some(l => l.r);
  return `<div class="card"><div class="k">다음 결제</div><div class="big">${big}</div>${sub || !dcH ? `<p class="sub">${sub}</p>` : ''}${dcH}${mk}${has && view.rtx ? `<details class="rtx"><summary>${view.grp ? '불참 규정 보기' : '휴강 규정 보기'}</summary><p>${esc(view.rtx)}</p></details>` : ''}</div>`;
}
// 확인 창 내용. wants: 고른 희망 시간 (보강 기한보다 늦은지 보려고)
function sureHtml(wants) {
  const { l, kind } = form, r = l.r, by = isD(r.by) ? r.by : '', cnt = +r.left <= 0 || r.over === 'cnt', late = r.over === 'day' || (by && (today() > by || wants.some(w => w.d > by)));
  const over = cnt && late ? '보강 횟수와 기한을' : cnt ? '보강 횟수를' : late ? '보강 기한을' : '', wait = !r.g && !cnt && (reqs || []).some(x => x.st === 'wait' && x.lid !== l.id);
  return `<div class="card sure"><b>확인해 주세요</b><p>${esc(view.rtx)}</p>${r.g ? '' : `
    <dl><div><dt>신청</dt><dd>${kind === 'move' ? wants.map(at2).join('<br>또는 ') + '로 변경' : '이날 못 가요'}</dd></div><div><dt>남은 보강</dt><dd>${Math.max(0, +r.left || 0)}회</dd></div><div><dt>보강 기한</dt><dd>${by ? `${long(by)}까지` : '다음 결제일이 정해지면 알 수 있어요'}</dd></div></dl>
    ${over ? `<p class="warn">${over} 넘겨서 코치님이 횟수 차감이나 예외 보강 중에 정해요.</p>` : `<p>승인되면 보강 1회를 써요.${r.last ? ' 이번 회차 마지막 레슨이라 기한이 더 길어요.' : ''}</p>`}${wait ? '<p>확인 중인 다른 신청이 먼저 승인되면 남은 보강이 줄 수 있어요.</p>' : ''}`}</div>`;
}
function sureOpen(wants, say = '') {               // 넣은 내용은 지우지 않고 숨겨 둔다
  form.sure = true; const f = document.querySelector('[data-form=req]'), b = document.getElementById('sure');
  f.querySelector('#fields').hidden = true; b.innerHTML = sureHtml(wants); b.hidden = false; f.querySelector('.pri').textContent = '확인했어요, 신청하기'; f.querySelector('[data-act=sureBack]').hidden = false;
  document.getElementById('err').textContent = say; scrollTo(0, 0); b.focus({ preventScroll: true });
}
function sureClose() {
  form.sure = false; const f = document.querySelector('[data-form=req]'); f.querySelector('#fields').hidden = false; document.getElementById('sure').hidden = true; f.querySelector('.pri').textContent = '다음'; f.querySelector('[data-act=sureBack]').hidden = true; document.getElementById('err').textContent = ''; scrollTo(0, 0);
}
// 신청하는 사이 규정이나 남은 횟수가 바뀐 경우: 새 내용을 받아 다시 확인받는다. 돌려주는 값: 화면을 바꿨으면 true
async function reSure(wants, st) {
  const n = seq, f0 = form; let r; try { r = await rpc('mv_read', { p_key: store.get(token) }); } catch (e) { return false; }
  if (n !== seq || form !== f0) return true; if (r.st === 'bad') { boot(); return true; } if (r.st !== 'ok') { form = null; await show(r); return true; }
  const l = (r.data?.next || []).find(x => x.id === f0.l.id), same = l && l.d === f0.l.d && l.t === f0.l.t; if (st === 'gone' && !(same && l.r)) return false;
  view = r.data; viewAt = r.at;
  if (!same || !l.r || !!l.r.g !== !!f0.l.r?.g) { form = null; msg = '그사이 일정이나 규정이 바뀌었어요. 지금 내용을 확인하고 다시 신청해 주세요.'; tab = 'home'; await loadReqs(); if (n === seq) { draw(); scrollTo(0, 0); } return true; }
  form.l = l; const S0 = '그사이 남은 보강이나 규정이 바뀌었어요. 다시 확인해 주세요.';
  if (l.r.g) { const memo = document.getElementById('memo').value; draw(); document.getElementById('memo').value = memo; document.getElementById('err').textContent = S0; scrollTo(0, 0); } else sureOpen(wants, S0);
  return true;
}
const RST = { wait: '코치님 확인 중', ok: '승인됐어요', no: '어렵다고 하셨어요', cancel: '취소했어요' };
const at2 = x => `${short(x.d)} ${esc(x.t)}`;
function reqCard(r) {
  const what = r.kind === 'off' ? '이날 못 가요' : r.kind === 'abs' ? '이날 불참' : r.st === 'ok' && r.pick ? `→ ${at2(r.pick)}` : `희망: ${(r.wants || []).map(at2).join(' 또는 ')}`;
  return `<div class="card"><div class="k"><span>${at2(r)} ${r.kind === 'abs' ? '수업' : '레슨'}</span><span class="st ${Object.hasOwn(RST, r.st) ? r.st : ''}">${RST[r.st] || ''}</span></div><p>${what}</p>${r.memo ? `<p class="k">남긴 말: ${esc(r.memo)}</p>` : ''}${r.reply ? `<p>코치님: ${esc(r.reply)}</p>` : ''}${r.st === 'wait' ? `<button class="btn w" data-act="reqCancel" data-id="${esc(r.id)}">신청 취소</button>` : ''}</div>`;
}
// ---------- 비밀번호 바꾸기 (supabase-member-pin.sql, docs/spec/update1.md 4번) ----------
// 서버가 로그인 열쇠와 현재 비밀번호를 둘 다 확인한다. SQL을 실행하기 전이면 버튼이 안 보인다
async function loadPw() {
  if (pwOn || pwSeq === seq || !store.get(token)) return; const n = pwSeq = seq;
  try { pwOn = (await rpc('mv_pin_ready', {})) === true; } catch (e) { if (n === seq && !/^server 4/.test(e.message)) pwSeq = -1; }   // 연결 문제였으면 다음에 다시 묻는다
}
const pwHtml = () => `<h1>비밀번호 바꾸기</h1><p class="place">바꾸면 다른 기기에서는 새 비밀번호를 넣어야 볼 수 있어요.</p>
  <form data-form="pw" id="pw" novalidate>${pinBox('p0', '현재 비밀번호', 'current-password')}${pinBox('p1', '새 비밀번호 (숫자 6자리)', 'new-password')}${pinBox('p2', '새 비밀번호 한 번 더', 'new-password')}${errBox}<button class="btn pri w">바꾸기</button><button type="button" class="txt" data-tab="home">그만두기</button></form>
  <p class="note">현재 비밀번호를 잊으셨으면 코치님께 초기화를 부탁해 주세요.</p>`;
async function pwSend(f) {
  const el = id => f.querySelector('#' + id), v = id => el(id).value, err = el('err'), btn = f.querySelector('.pri'), n = seq, nw = v('p1');
  const no = (id, t, clear) => { if (clear) el(id).value = ''; el(id).setAttribute('aria-invalid', 'true'); err.textContent = t; el(id).focus(); };
  err.textContent = ''; for (const x of f.querySelectorAll('input')) x.removeAttribute('aria-invalid');
  if (!/^\d{6}$/.test(v('p0'))) return no('p0', '현재 비밀번호 숫자 6자리를 넣어 주세요.');
  if (!/^\d{6}$/.test(nw)) return no('p1', '새 비밀번호 숫자 6자리를 넣어 주세요.');
  if (v('p2') !== nw) return no('p2', '새 비밀번호 두 개가 서로 달라요.');
  if (nw === v('p0')) return no('p1', '지금 비밀번호와 같아요. 다른 번호로 정해 주세요.');
  btn.disabled = true; let r = null;
  try { r = await rpc('mv_change_pin', { p_key: store.get(token), p_old: v('p0'), p_new: nw }); } catch (e) { }
  if (n !== seq) return;
  const st = r?.st === 'same' && pwSent === nw ? 'ok' : r?.st;   // 저장은 됐는데 응답만 못 받아 다시 누른 경우
  if (st === 'bad') return boot();                 // 그사이 다른 기기에서 바꿨거나 코치님이 초기화함
  if (st === 'ok') { pwSent = ''; if (form || cw) return; tab = 'home'; msg = '비밀번호를 바꿨어요. 다른 기기에서는 새 비밀번호를 넣어 주세요.'; draw(); return scrollTo(0, 0); }
  if (st === 'locked') return void (err.textContent = '비밀번호를 5번 잘못 넣어서 잠갔어요. 코치님께 비밀번호 초기화를 부탁해 주세요.');   // 버튼은 눌리지 않는 채로
  btn.disabled = false;
  if (st === 'wrong') no('p0', `현재 비밀번호가 맞지 않아요. ${+r.left}번 더 틀리면 잠겨요.`, true);
  else if (st === 'weak') no('p1', '너무 쉬운 번호예요. 다른 번호로 정해 주세요.');
  else if (st === 'same') no('p1', '지금 비밀번호와 같아요. 다른 번호로 정해 주세요.');
  else { pwSent = nw; err.textContent = '연결하지 못했어요. 번호를 그대로 두고 다시 눌러 주세요.'; }
}
// ---------- 초보 매너 Q&A (문구는 manner.js 하나만 쓴다) ----------
const mnBtn = () => manner ? `<button class="card go" data-tab="qa"><span><b>초보 매너 Q&amp;A</b><small>코트에서 헷갈릴 때 보세요</small></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>` : '';
const qaHtml = () => `<div id="qa"><h1>초보 매너 Q&amp;A</h1><p class="place">질문을 누르면 답이 보여요</p>${(manner?.GROUPS || []).map((g, i) => {
  const a = manner.MANNERS.filter(x => x.g === i && x.q && x.t);
  return a.length ? `<h2>${esc(g)}</h2><div class="list qa">${a.map(x => `<details><summary>${esc(x.q)}</summary><p><b>${esc(x.t)}</b>${x.x ? `<br>${esc(x.x)}` : ''}</p></details>`).join('')}</div>` : '';
}).join('')}<button class="btn w" data-tab="home">홈으로</button></div>`;
import('./manner.js').then(m => { if (!Array.isArray(m.GROUPS) || !Array.isArray(m.MANNERS)) return; manner = m; const el = document.getElementById('mn'); if (el) el.innerHTML = mnBtn(); }).catch(() => { });   // 못 불러와도 나머지 화면은 그대로
const say = () => msg ? `<div class="card" role="status"><b>${esc(msg)}</b></div>` : '';
function drawForm() {
  if (form.ask) return drawAsk();
  const { l, kind } = form, mn = plus(today(), 1), mx = plus(today(), 90);
  const p2 = n => String(n).padStart(2, '0'), op = (a, u) => `<option value="">${u}</option>${a.map(x => `<option value="${x}">${+x}${u}</option>`).join('')}`;
  const hs = Array.from({ length: 24 }, (_, i) => p2(i)), ms = [...new Set([0, 10, 20, 30, 40, 50].map(p2).concat(/^\d{2}:\d{2}$/.test(l.t) ? l.t.slice(3) : []))].sort();   // 지금 레슨이 19:15처럼 10분 단위가 아니면 그 분도 고를 수 있게
  const want = (i, name, say) => `<label for="d${i}">${name}</label><input id="d${i}" type="date" min="${mn}" max="${mx}"><div class="g2 eq hm"><select id="h${i}" aria-label="${say} 시">${op(hs, '시')}</select><select id="m${i}" aria-label="${say} 분">${op(ms, '분')}</select></div>`;
  app.className = 'in'; nav.hidden = false;
  if (l.r?.g) return void (app.innerHTML = `<h1>불참 신청</h1><p class="place">${long(l.d)} ${esc(l.t)} 수업</p>
    <form data-form="req" novalidate><div id="fields">${sureHtml([])}<label for="memo">남길 말 (선택)</label><input id="memo" maxlength="100"></div><div id="sure" tabindex="-1" hidden></div>
    <p class="note">코치님이 확인하셔야 확정돼요. 그 전까지는 원래 일정 그대로예요.</p>${errBox}
    <button class="btn pri w">확인했어요, 불참 신청하기</button><button type="button" class="txt" data-act="formClose">그만두기</button></form>`);
  app.innerHTML = `<h1>레슨 변경 신청</h1><p class="place">${long(l.d)} ${esc(l.t)} 레슨</p>
    <form data-form="req" novalidate><div id="fields"><div class="g2 eq"><button type="button" class="btn pick" data-kind="move" aria-pressed="${kind === 'move'}">시간 변경</button><button type="button" class="btn pick" data-kind="off" aria-pressed="${kind === 'off'}">이날 못 가요</button></div>
    <div id="wants" ${kind === 'move' ? '' : 'hidden'}>${want(1, '바꾸고 싶은 날짜와 시간', '바꾸고 싶은 시간')}${want(2, '다른 희망(선택)', '다른 희망 시간')}</div>
    <label for="memo">남길 말 (선택)</label><input id="memo" maxlength="100" placeholder="예: 저녁 시간이면 다 괜찮아요"></div><div id="sure" tabindex="-1" hidden></div>
    <p class="note">코치님이 확인하셔야 확정돼요. 그 전까지는 원래 일정 그대로예요.</p>${errBox}
    <button class="btn pri w">${l.r ? '다음' : '신청하기'}</button><button type="button" class="btn w" data-act="sureBack" hidden>돌아가기</button><button type="button" class="txt" data-act="formClose">그만두기</button></form>`;
}
async function loadReqs() {                        // 서버 준비 전이거나 실패하면 신청 기능 없이 보기만
  const n = seq, key = store.get(token); if (!key || !(view?.req || (view?.grp && view.pay))) { reqs = null; return; }
  try { const r = await rpc('mv_requests', { p_key: key }); if (n === seq) reqs = Array.isArray(r) ? r : null; } catch (e) { if (n === seq && !reqs) reqs = null; }
}
const RERR = { late: '오늘 레슨은 여기서 바꿀 수 없어요. 코치님께 직접 연락해 주세요.', gone: '그사이 일정이 바뀌었어요. 화면을 다시 열어 확인해 주세요.', dup: '이미 신청한 레슨이에요. 코치님 확인을 기다려 주세요.', many: '오늘은 더 신청할 수 없어요. 코치님께 직접 연락해 주세요.', want: '희망 날짜와 시간을 확인해 주세요. 내일부터 90일 안에서 지금과 다른 시간이어야 해요.' };
// 희망 칸에서 틀린 곳과 이유 { id, say }. 서버(mv_request)도 같은 조건으로 막지만 이유를 나눠 알려 주지 않는다
function wantErr(l) {
  const el = id => document.getElementById(id), mn = plus(today(), 1), mx = plus(today(), 90), got = [];
  for (const [i, name] of [[1, '첫 번째 희망'], [2, '다른 희망']]) {
    const d = el('d' + i), h = el('h' + i).value, m = el('m' + i).value, dv = d.value, tv = `${h}:${m}`, half = d.validity.badInput;   // half: 날짜 숫자를 덜 넣은 칸 (값은 비어 보인다)
    if (i === 2 && !dv && !h && !m && !half) break;
    if (dv && !h !== !m) return { id: (h ? 'm' : 'h') + i, say: `${name} 시간은 시와 분을 둘 다 골라 주세요.` };
    if (!dv || !h) return { id: (dv ? 'h' : 'd') + i, say: i === 1 ? '바꾸고 싶은 날짜와 시간을 둘 다 넣어 주세요.' : '다른 희망은 날짜와 시간을 둘 다 넣거나 둘 다 비워 주세요.' };
    if (dv < mn) return { id: 'd' + i, say: `${name} 날짜는 내일부터 고를 수 있어요.` };
    if (dv > mx) return { id: 'd' + i, say: `${name} 날짜는 ${long(mx)}까지 고를 수 있어요.` };
    if (dv === l.d && tv === l.t) return { id: 'h' + i, say: `${name}이 지금 레슨과 같은 시간이에요. 다른 시간으로 바꿔 주세요.` };
    if (got.includes(dv + tv)) return { id: 'h' + i, say: '두 희망이 같은 시간이에요. 하나를 바꾸거나 다른 희망을 비워 주세요.' };
    got.push(dv + tv);
  }
  return null;
}
async function sendReq(f) {
  const v = id => document.getElementById(id).value, err = document.getElementById('err'), btn = f.querySelector('.pri'), n = seq, wants = [];
  err.textContent = '';
  if (form.kind === 'move' && !form.l.r?.g) {
    f.querySelectorAll('#wants input, #wants select').forEach(x => x.removeAttribute('aria-invalid'));
    const bad = wantErr(form.l);
    if (bad) { const x = document.getElementById(bad.id); x.setAttribute('aria-invalid', 'true'); x.focus({ preventScroll: true }); err.textContent = bad.say; return; }
    for (const i of [1, 2]) if (v('d' + i)) wants.push({ d: v('d' + i), t: `${v('h' + i)}:${v('m' + i)}` });
  }
  const R = form.l.r, kind = R?.g ? 'abs' : form.kind; if (R && !R.g && !form.sure) return sureOpen(wants);   // 규칙이 있는 레슨은 확인 창을 거친다
  btn.disabled = true;
  try {
    const a = { p_key: store.get(token), p_kind: kind, p_lid: form.l.id, p_wants: wants, p_memo: v('memo') }, f0 = form, r = await (R ? rpc('mv_request_ack', { ...a, p_ack: { r: R, rtx: view.rtx } }) : rpc('mv_request', a)); if (n !== seq || form !== f0) return;
    if (r.st === 'bad') return boot();
    if (['stale', 'ack', 'gone'].includes(r.st) && await reSure(wants, r.st)) { btn.disabled = false; return; }
    if (r.st !== 'ok') err.textContent = RERR[r.st] || '신청하지 못했어요. 다시 시도해 주세요.';
    else { askTop = kind === 'abs'; form = null; msg = '신청했어요. 코치님이 확인하시면 여기에 표시돼요.'; tab = 'home'; await loadReqs(); if (n === seq) { draw(); scrollTo(0, 0); } return; }
  } catch (x) { if (n === seq) err.textContent = '연결하지 못했어요. 다시 시도해 주세요.'; }
  btn.disabled = false;
}

function draw() {
  if (form) return drawForm();
  if ((tab === 'pw' || tab === 'qa') && document.getElementById(tab)) return;   // 넣던 번호와 펼친 답을 지우지 않는다 (새 내용은 홈으로 갈 때 보인다)
  const V = view, next = (V.next || []).filter(l => !ended(l)), past = V.past || [], notes = (V.notes || []).filter(hasNote);
  const total = +V.total || 0, left = +V.left || 0, a = viewAt ? kst(Date.parse(viewAt)) : '';
  const rq = ((view.req || view.grp) && reqs || []).filter(r => r.st === 'wait' || (r.st !== 'cancel' && r.d >= plus(today(), -7))).slice(0, 5);
  const dots = total > 0 && total <= 40 && (!V.grp || left <= total) ? `<div class="dots" aria-hidden="true">${Array.from({ length: total }, (_, i) => `<i class="${i < left ? 'on' : ''}"></i>`).join('')}</div>` : '';
  const foot = `<p class="foot">${a ? `${+a.slice(5, 7)}월 ${+a.slice(8, 10)}일 ${a.slice(11, 16)} 기준` : ''}</p>`;
  const H = {
    home: () => `${say()}${askCard(true)}<h1>${esc(V.name)} 회원님</h1><p class="place">${[V.grp, V.place, V.coach].filter(Boolean).map(esc).join(' · ')}</p>
      <section class="hero"><div class="hi"><span>남은 레슨</span><div><b>${left}</b><small>회</small></div></div>${dots}<div class="k">${V.grp ? total ? `최근 등록 ${total}회` : '' : total ? `${total}회 중 ${+V.done || 0}회를 마쳤어요` : ''}</div></section>
      ${offCards(true)}${next.filter(isAsk).map(holCard).join('')}${rnCard()}
      <div class="card"><div class="k">${V.grp ? '다음 수업' : '다음 레슨'}</div><div class="big">${next[0] ? `${long(next[0].d)} ${esc(next[0].t)}${mkSay(next[0])}${holSay(next[0])}` : V.grp ? '예정된 수업이 없어요' : '예정된 레슨이 없어요'}</div>${next[0] ? next[0].abs ? `<p>${next[0].cut ? '불참으로 적혀 있어요. 1회 차감돼요.' : '결석으로 적혀 있어요.'}</p>` : reqBtn(next[0], true) : ''}</div>
      ${offCards(false)}${payCard()}${askCard(false)}${cmHome()}${instCard()}
      ${rq.length ? `<h2>${V.grp ? '불참 신청' : '변경 신청'}</h2>${rq.map(reqCard).join('')}` : ''}
      ${notes[0] ? noteCard(notes[0], canCm(notes[0]) ? `<button class="btn w" data-tab="note">${cmsOf(notes[0].k).length ? `댓글 ${cmsOf(notes[0].k).length}개 보기` : '댓글 쓰기'}</button>` : '') : ''}
      ${past.length ? `<h2>최근 ${V.grp ? '수업' : '레슨'}</h2><ul class="list">${past.slice(0, 3).map(pastRow).join('')}</ul>` : ''}<div id="mn">${mnBtn()}</div>${foot}
      ${instOff() && instCan() ? '<button class="txt" data-act="instOpen">바탕화면에 추가</button>' : ''}${pwOn ? '<button class="txt" data-tab="pw">비밀번호 바꾸기</button>' : ''}<button class="txt" data-act="out">이 기기에서 나가기</button>`,
    log: () => `<h1>레슨 기록</h1><h2>다가오는 ${V.grp ? '수업' : '레슨'}</h2>${next.length ? `<ul class="list">${next.map(l => row(l, absSay(l) || reqBtn(l))).join('')}</ul>` : `<div class="empty">예정된 ${V.grp ? '수업' : '레슨'}이 없어요</div>`}
      <h2>${V.grp ? '지난 수업' : '이번 등록분'}</h2>${past.length ? `<ul class="list">${past.map(pastRow).join('')}</ul>` : `<div class="empty">아직 지난 ${V.grp ? '수업' : '레슨'}이 없어요</div>`}${foot}`,
    note: () => `<h1>레슨 노트</h1><p class="place">코치님이 남겨 주신 내용이에요</p>${[...notes.filter(n => n.pin), ...notes.filter(n => !n.pin)].map((n, i, a) => noteCard(n, canCm(n) && a.findIndex(x => x.k === n.k) === i ? cmBox(n.k) : '')).join('') || '<div class="empty">아직 노트가 없어요</div>'}${foot}`,
    pw: pwHtml, qa: qaHtml,
  };
  app.className = 'in'; nav.hidden = false;
  app.innerHTML = H[tab](); msg = ''; if (tab !== 'home') askTop = false; if (tab === 'note') cmSeen();
  nav.querySelector('[data-tab=note]').hidden = !!V.grp;   // 반원에게는 노트가 없다
  for (const b of nav.querySelectorAll('button')) b.dataset.tab === (tab === 'pw' || tab === 'qa' ? 'home' : tab) ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
}

// ---------- 흐름 ----------
async function show(r) {
  if (r.key) store.set(token, r.key);
  if (r.st === 'ok') { store.last(token); view = r.data; viewAt = r.at; const n = seq; await Promise.all([loadReqs(), loadCms(), loadAns(), loadOffs(), loadRen(), loadAsk(), loadPw()]); if (n === seq && view && !form && !cw) draw(); return; }
  view = null; (G[r.st] || G.bad)();
}
async function boot() {
  const n = ++seq;                                 // 그사이 다른 링크를 열었으면 늦게 온 응답은 버린다
  token = location.hash.slice(1) || store.last(); view = null; reqs = null; cms = null; ans = null; ansGen++; ansBusy = ''; ansErr = {}; offs = null; offGen++; offBusy = ''; offErr = {}; ren = undefined; renGen++; renBusy = ''; renErr = ''; asq = undefined; asqGen++; askBusy = false; askErr = ''; askTop = false; form = null; cw = null; msg = ''; pwSent = ''; tab = 'home';
  if (!token) return G.none();
  if (!location.hash) history.replaceState(null, '', '#' + token);   // 아이폰 홈 화면과 '다른 브라우저로 열기'는 이 주소를 그대로 쓴다
  try {
    const key = store.get(token);
    if (key) {
      const r = await rpc('mv_read', { p_key: key }); if (n !== seq) return;
      if (r.st !== 'bad') return show(r);
      store.set(token, null); store.last(token);   // 열쇠가 끊김(초기화·새 링크·기간 지남). 바탕화면 앱에서 비밀번호를 다시 넣을 수 있게 링크 값은 남긴다
    }
    const s = await rpc('mv_status', { p_token: token }); if (n !== seq) return;
    s.st === 'new' ? pinNew() : s.st === 'pin' ? pinAsk() : (G[s.st] || G.bad)();
  } catch (e) { if (n === seq) G.net(); }
}
async function refresh() {                         // 다시 화면으로 돌아왔을 때 새 내용으로. 실패하면 보던 화면 그대로(기준 시각이 보임)
  if (form || cw) return;                          // 신청이나 댓글을 쓰는 중에는 화면을 바꾸지 않는다
  const key = view && store.get(token), n = seq; if (!key) return;
  try { const r = await rpc('mv_read', { p_key: key }); if (n !== seq || !view || form || cw) return; if (r.st === 'bad') return boot(); await show(r); } catch (e) { }
}

document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.dataset.form === 'req') return sendReq(e.target);
  if (e.target.dataset.form === 'ask') return askSend(e.target);
  if (e.target.dataset.form === 'cm') return cmSend(e.target);
  if (e.target.dataset.form === 'pw') return pwSend(e.target);
  const f = e.target, err = document.getElementById('err'), btn = f.querySelector('button'), n = seq;
  const p = document.getElementById('p1').value, p2 = document.getElementById('p2');
  err.textContent = '';
  if (!/^\d{6}$/.test(p)) return void (err.textContent = '숫자 6자리를 넣어 주세요.');
  if (p2 && p2.value !== p) return void (err.textContent = '두 번호가 서로 달라요.');
  btn.disabled = true;
  try {
    const r = await rpc(p2 ? 'mv_set_pin' : 'mv_login', { p_token: token, p_pin: p }); if (n !== seq) return;
    if (r.st === 'weak') err.textContent = '너무 쉬운 번호예요. 다른 번호로 정해 주세요.';
    else if (r.st === 'bad' && p2) boot();          // 그사이 다른 기기에서 먼저 정함
    else if (r.st === 'bad') { err.textContent = '맞지 않아요. 5번 틀리면 잠겨요.'; document.getElementById('p1').value = ''; }
    else show(r);
  } catch (x) { if (n === seq) err.textContent = '연결하지 못했어요. 다시 시도해 주세요.'; }
  btn.disabled = false;
});
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.tab && view) { form = null; cw = null; tab = b.dataset.tab; draw(); scrollTo(0, 0); }
  else if (b.dataset.act === 'retry') boot();
  else if (b.dataset.act === 'clip') clipShow(b);
  else if (b.dataset.act === 'cmOpen') { const p = cw?.k; cw = { k: b.dataset.k, id: newId() }; if (p) cmFill(p); cmFill(cw.k); document.getElementById('cmT')?.focus(); }
  else if (b.dataset.act === 'cmClose') { const k = cw?.k; cw = null; if (k) cmFill(k); }
  else if (b.dataset.act === 'cmDel') cmDel(b);
  else if (b.dataset.act === 'hol') holSend(b);
  else if (b.dataset.act === 'off') offSend(b);
  else if (b.dataset.act === 'rn') rnSend(b);
  else if (b.dataset.act === 'askOpen') { if (view?.ask?.on) { form = { ask: true, days: [], slots: [] }; draw(); scrollTo(0, 0); } }
  else if (b.dataset.act === 'askPick') { if (!form?.ask || askBusy) return; const k = b.dataset.k, v = k === 'days' ? +b.dataset.v : b.dataset.v, on = !form[k].includes(v); form[k] = on ? [...form[k], v] : form[k].filter(x => x !== v); b.setAttribute('aria-pressed', on); }
  else if (b.dataset.act === 'askCancel') askCancel(b);
  else if (b.dataset.act === 'instGo') instGo();
  else if (b.dataset.act === 'instOut') location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href);
  else if (b.dataset.act === 'instLater') { instSet(true); instHelp = false; draw(); }
  else if (b.dataset.act === 'instOpen') { instSet(false); instHelp = !instEv; draw(); document.getElementById('inst')?.scrollIntoView({ block: 'center' }); }
  else if (b.dataset.act === 'req') { const l = (view?.next || []).find(x => x.id === b.dataset.id); if (l) { form = { l, kind: 'move' }; draw(); scrollTo(0, 0); } }
  else if (b.dataset.act === 'sureBack') { if (form) sureClose(); }
  else if (b.dataset.act === 'formClose') { form = null; draw(); }
  else if (b.dataset.kind && form) { form.kind = b.dataset.kind; for (const x of app.querySelectorAll('[data-kind]')) x.setAttribute('aria-pressed', x === b); document.getElementById('wants').hidden = form.kind !== 'move'; }
  else if (b.dataset.act === 'reqCancel') {
    b.disabled = true; const n = seq;
    try { const ok = await rpc('mv_request_cancel', { p_key: store.get(token), p_id: b.dataset.id }); if (n !== seq) return; msg = ok ? '신청을 취소했어요.' : '이미 처리된 신청이에요.'; await loadReqs(); if (n === seq && view) draw(); }
    catch (x) { b.disabled = false; b.textContent = '연결하지 못했어요. 다시 누르기'; }
  }
  else if (b.dataset.act === 'out') {
    const key = store.get(token); store.set(token, null); view = null;
    try { await rpc('mv_logout', { p_key: key }); } catch (x) { }
    boot();
  }
});
addEventListener('hashchange', boot);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
boot();
