// 매치업 — 회원 화면 (보기 + 레슨 변경 신청, docs/spec/member-view.md)
// 회원은 신청만 남긴다. 일정과 남은 횟수는 코치 앱에서 승인해야 바뀐다.
// 코치 앱의 코드·데이터를 불러오지 않는다(R8). 이름·링크 값·비밀번호를 console에 찍지 않는다(R10).
// 주소의 # 뒤가 링크 값. 홈 화면에 추가해도 남도록 주소에서 지우지 않는다. 비밀번호는 저장하지 않고 서버가 준 열쇠만 기기에 둔다.

const CFG = window.APP_CONFIG || {};
const app = document.getElementById('app'), nav = document.getElementById('nav');
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const ST = { ok: '진행', noshow: '노쇼(차감)', miss: '회원 휴강', off: '휴강' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEYS = 'memberView';                        // { 링크 값: 열쇠 } 한 폰에서 두 사람(가족) 것을 볼 수 있게
const LAST = 'memberView:last';
const store = {
  all() { try { return JSON.parse(localStorage.getItem(KEYS)) || {}; } catch (e) { return {}; } },
  get: t => store.all()[t],
  set(t, k) { try { const a = store.all(); if (k) { a[t] = k; localStorage.setItem(LAST, t); } else { delete a[t]; if (localStorage.getItem(LAST) === t) localStorage.removeItem(LAST); } localStorage.setItem(KEYS, JSON.stringify(a)); } catch (e) { } },
  last() { try { return localStorage.getItem(LAST) || ''; } catch (e) { return ''; } },
};
let token = '', view = null, viewAt = null, tab = 'home', seq = 0;
let reqs = null, form = null, msg = '';           // reqs: 신청 내역(null이면 신청 기능 없음), form: 신청 쓰는 중 { l, kind }, msg: 한 번 보일 안내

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
  gate('비밀번호를 넣어 주세요', '처음에 정하신 숫자 6자리예요. 잊으셨으면 코치님께 초기화를 부탁해 주세요.', `<form data-form="login">${pinBox('p1', '비밀번호', 'current-password')}${errBox}<button class="btn pri w">보기</button></form>`);
}

const row = (l, right) => `<li><b>${short(l.d)} ${esc(l.t)}</b>${l.mk ? '<span class="mk">보강</span>' : ''}${right || ''}</li>`;
const noteCard = n => `<div class="card"><div class="k"><span>레슨 노트</span><span>${long(n.d)}</span></div>${n.t ? `<p>${esc(n.t)}</p>` : ''}${/^https:\/\//.test(n.v || '') ? `<a class="btn vid" href="${esc(n.v)}" target="_blank" rel="noopener noreferrer">영상 링크 열기</a>` : ''}${/^https:\/\//.test(n.c || '') && n.cx > today() ? `<div class="cv"><button class="btn w" data-act="clip" data-u="${esc(n.c)}">레슨 영상 보기</button><p class="k">${short(n.cx)}에 지워져요</p></div>` : ''}</div>`;
function clipShow(b) {
  const box = b.parentElement, v = document.createElement('video'), s = document.createElement('button');
  Object.assign(v, { className: 'clip', src: b.dataset.u, poster: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', controls: true, muted: true, loop: true, playsInline: true });
  s.className = 'btn w'; s.textContent = '느리게 보기';
  s.onclick = () => { const slow = v.playbackRate === 1; v.playbackRate = slow ? .4 : 1; s.textContent = slow ? '원래 속도로' : '느리게 보기'; v.play().catch(() => { }); };
  v.onerror = () => { box.innerHTML = '<p>영상을 불러오지 못했어요. 이미 지워졌을 수 있어요.</p>'; };
  box.replaceChildren(v, s); v.play().catch(() => { });
}
const pastRow = l => row(l, `<span class="${Object.hasOwn(ST, l.st) ? l.st : ''}">${l.n ? `${+l.n}회차 · ` : ''}${ST[l.st] || ''}</span>`);
// ---------- 레슨 변경 신청 ----------
const canReq = l => !!(reqs && view.req && l.id);
const waitOf = l => (reqs || []).find(r => r.st === 'wait' && r.lid === l.id);
const reqBtn = (l, w) => !canReq(l) ? '' : waitOf(l) ? '<span class="st wait">신청 확인 중</span>' : l.d <= today() ? (w ? '<p class="note" style="margin:8px 0 0">오늘 레슨 변경은 코치님께 직접 연락해 주세요.</p>' : '') : `<button class="btn ${w ? 'w' : 'sm'}" data-act="req" data-id="${esc(l.id)}">변경 신청</button>`;
const RST = { wait: '코치님 확인 중', ok: '승인됐어요', no: '어렵다고 하셨어요', cancel: '취소했어요' };
const at2 = x => `${short(x.d)} ${esc(x.t)}`;
function reqCard(r) {
  const what = r.kind === 'off' ? '이날 못 가요' : r.st === 'ok' && r.pick ? `→ ${at2(r.pick)}` : `희망: ${(r.wants || []).map(at2).join(' 또는 ')}`;
  return `<div class="card"><div class="k"><span>${at2(r)} 레슨</span><span class="st ${Object.hasOwn(RST, r.st) ? r.st : ''}">${RST[r.st] || ''}</span></div><p>${what}</p>${r.memo ? `<p class="k">남긴 말: ${esc(r.memo)}</p>` : ''}${r.reply ? `<p>코치님: ${esc(r.reply)}</p>` : ''}${r.st === 'wait' ? `<button class="btn w" data-act="reqCancel" data-id="${esc(r.id)}">신청 취소</button>` : ''}</div>`;
}
const say = () => msg ? `<div class="card" role="status"><b>${esc(msg)}</b></div>` : '';
function drawForm() {
  const { l, kind } = form, mn = plus(today(), 1), mx = plus(today(), 90);
  const want = (i, name) => `<div class="g2"><div><label for="d${i}">${name}</label><input id="d${i}" type="date" min="${mn}" max="${mx}"></div><div><label for="t${i}">시간</label><input id="t${i}" type="time" step="1800"></div></div>`;
  app.className = 'in'; nav.hidden = false;
  app.innerHTML = `<h1>레슨 변경 신청</h1><p class="place">${long(l.d)} ${esc(l.t)} 레슨</p>
    <form data-form="req" novalidate><div class="g2 eq"><button type="button" class="btn pick" data-kind="move" aria-pressed="${kind === 'move'}">시간 변경</button><button type="button" class="btn pick" data-kind="off" aria-pressed="${kind === 'off'}">이날 못 가요</button></div>
    <div id="wants" ${kind === 'move' ? '' : 'hidden'}>${want(1, '바꾸고 싶은 날짜')}${want(2, '다른 희망 날짜(선택)')}</div>
    <label for="memo">남길 말 (선택)</label><input id="memo" maxlength="100" placeholder="예: 저녁 시간이면 다 괜찮아요">
    <p class="note">코치님이 확인하셔야 확정돼요. 그 전까지는 원래 일정 그대로예요.</p>${errBox}
    <button class="btn pri w">신청하기</button><button type="button" class="txt" data-act="formClose">그만두기</button></form>`;
}
async function loadReqs() {                        // 서버 준비 전이거나 실패하면 신청 기능 없이 보기만
  const n = seq, key = store.get(token); if (!key || !view?.req) { reqs = null; return; }
  try { const r = await rpc('mv_requests', { p_key: key }); if (n === seq) reqs = Array.isArray(r) ? r : null; } catch (e) { if (n === seq && !reqs) reqs = null; }
}
const RERR = { late: '오늘 레슨은 여기서 바꿀 수 없어요. 코치님께 직접 연락해 주세요.', gone: '그사이 일정이 바뀌었어요. 화면을 다시 열어 확인해 주세요.', dup: '이미 신청한 레슨이에요. 코치님 확인을 기다려 주세요.', many: '오늘은 더 신청할 수 없어요. 코치님께 직접 연락해 주세요.', want: '희망 날짜와 시간을 확인해 주세요. 내일부터 90일 안에서 지금과 다른 시간이어야 해요.' };
// 희망 칸에서 틀린 곳과 이유 { id, say }. 서버(mv_request)도 같은 조건으로 막지만 이유를 나눠 알려 주지 않는다
function wantErr(l) {
  const el = id => document.getElementById(id), mn = plus(today(), 1), mx = plus(today(), 90), got = [];
  for (const [i, name] of [[1, '첫 번째 희망'], [2, '다른 희망']]) {
    const d = el('d' + i), t = el('t' + i), dv = d.value, tv = t.value.slice(0, 5), half = d.validity.badInput || t.validity.badInput;   // half: 숫자를 덜 넣은 칸 (값은 비어 보인다)
    if (i === 2 && !dv && !tv && !half) break;
    if (!dv || !tv) return { id: (dv ? 't' : 'd') + i, say: i === 1 ? '바꾸고 싶은 날짜와 시간을 둘 다 넣어 주세요.' : '다른 희망은 날짜와 시간을 둘 다 넣거나 둘 다 비워 주세요.' };
    if (dv < mn) return { id: 'd' + i, say: `${name} 날짜는 내일부터 고를 수 있어요.` };
    if (dv > mx) return { id: 'd' + i, say: `${name} 날짜는 ${long(mx)}까지 고를 수 있어요.` };
    if (t.validity.stepMismatch) return { id: 't' + i, say: `${name} 시간은 30분 단위로 골라 주세요. 예: 10:00, 10:30` };
    if (dv === l.d && tv === l.t) return { id: 't' + i, say: `${name}이 지금 레슨과 같은 시간이에요. 다른 시간으로 바꿔 주세요.` };
    if (got.includes(dv + tv)) return { id: 't' + i, say: '두 희망이 같은 시간이에요. 하나를 바꾸거나 다른 희망을 비워 주세요.' };
    got.push(dv + tv);
  }
  return null;
}
async function sendReq(f) {
  const v = id => document.getElementById(id).value, err = document.getElementById('err'), btn = f.querySelector('.pri'), n = seq, wants = [];
  err.textContent = '';
  if (form.kind === 'move') {
    f.querySelectorAll('#wants input').forEach(x => x.removeAttribute('aria-invalid'));
    const bad = wantErr(form.l);
    if (bad) { const x = document.getElementById(bad.id); x.setAttribute('aria-invalid', 'true'); x.focus({ preventScroll: true }); err.textContent = bad.say; return; }
    wants.push({ d: v('d1'), t: v('t1').slice(0, 5) }); if (v('d2')) wants.push({ d: v('d2'), t: v('t2').slice(0, 5) });
  }
  btn.disabled = true;
  try {
    const r = await rpc('mv_request', { p_key: store.get(token), p_kind: form.kind, p_lid: form.l.id, p_wants: wants, p_memo: v('memo') }); if (n !== seq) return;
    if (r.st === 'bad') return boot();
    if (r.st !== 'ok') err.textContent = RERR[r.st] || '신청하지 못했어요. 다시 시도해 주세요.';
    else { form = null; msg = '신청했어요. 코치님이 확인하시면 여기에 표시돼요.'; tab = 'home'; await loadReqs(); if (n === seq) { draw(); scrollTo(0, 0); } return; }
  } catch (x) { if (n === seq) err.textContent = '연결하지 못했어요. 다시 시도해 주세요.'; }
  btn.disabled = false;
}

function draw() {
  if (form) return drawForm();
  const V = view, next = (V.next || []).filter(l => !ended(l)), past = V.past || [], notes = V.notes || [];
  const total = +V.total || 0, left = +V.left || 0, a = viewAt ? kst(Date.parse(viewAt)) : '';
  const rq = (view.req && reqs || []).filter(r => r.st === 'wait' || (r.st !== 'cancel' && r.d >= plus(today(), -7))).slice(0, 5);
  const dots = total > 0 && total <= 40 ? `<div class="dots" aria-hidden="true">${Array.from({ length: total }, (_, i) => `<i class="${i < left ? 'on' : ''}"></i>`).join('')}</div>` : '';
  const foot = `<p class="foot">${a ? `${+a.slice(5, 7)}월 ${+a.slice(8, 10)}일 ${a.slice(11, 16)} 기준` : ''}</p>`;
  const H = {
    home: () => `${say()}<h1>${esc(V.name)} 회원님</h1><p class="place">${[V.place, V.coach].filter(Boolean).map(esc).join(' · ')}</p>
      <section class="hero"><div class="hi"><span>남은 레슨</span><div><b>${left}</b><small>회</small></div></div>${dots}<div class="k">${total ? `${total}회 중 ${+V.done || 0}회를 마쳤어요` : ''}</div></section>
      <div class="card"><div class="k">다음 레슨</div><div class="big">${next[0] ? `${long(next[0].d)} ${esc(next[0].t)}` : '예정된 레슨이 없어요'}</div>${next[0] ? reqBtn(next[0], true) : ''}</div>
      ${rq.length ? `<h2>변경 신청</h2>${rq.map(reqCard).join('')}` : ''}
      ${notes[0] ? noteCard(notes[0]) : ''}
      ${past.length ? `<h2>최근 레슨</h2><ul class="list">${past.slice(0, 3).map(pastRow).join('')}</ul>` : ''}${foot}
      <button class="txt" data-act="out">이 기기에서 나가기</button>`,
    log: () => `<h1>레슨 기록</h1><h2>다가오는 레슨</h2>${next.length ? `<ul class="list">${next.map(l => row(l, reqBtn(l))).join('')}</ul>` : '<div class="empty">예정된 레슨이 없어요</div>'}
      <h2>이번 등록분</h2>${past.length ? `<ul class="list">${past.map(pastRow).join('')}</ul>` : '<div class="empty">아직 지난 레슨이 없어요</div>'}${foot}`,
    note: () => `<h1>레슨 노트</h1><p class="place">코치님이 남겨 주신 내용이에요</p>${notes.map(noteCard).join('') || '<div class="empty">아직 노트가 없어요</div>'}${foot}`,
  };
  app.className = 'in'; nav.hidden = false;
  app.innerHTML = H[tab](); msg = '';
  for (const b of nav.querySelectorAll('button')) b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
}

// ---------- 흐름 ----------
async function show(r) {
  if (r.key) store.set(token, r.key);
  if (r.st === 'ok') { view = r.data; viewAt = r.at; const n = seq; if (!view.req) reqs = null; else await loadReqs(); if (n === seq && view && !form) draw(); return; }
  view = null; (G[r.st] || G.bad)();
}
async function boot() {
  const n = ++seq;                                 // 그사이 다른 링크를 열었으면 늦게 온 응답은 버린다
  token = location.hash.slice(1) || store.last(); view = null; reqs = null; form = null; msg = ''; tab = 'home';
  if (!token) return G.none();
  try {
    const key = store.get(token);
    if (key) {
      const r = await rpc('mv_read', { p_key: key }); if (n !== seq) return;
      if (r.st !== 'bad') return show(r);
      store.set(token, null);                      // 열쇠가 끊김(초기화·새 링크·기간 지남)
    }
    const s = await rpc('mv_status', { p_token: token }); if (n !== seq) return;
    s.st === 'new' ? pinNew() : s.st === 'pin' ? pinAsk() : (G[s.st] || G.bad)();
  } catch (e) { if (n === seq) G.net(); }
}
async function refresh() {                         // 다시 화면으로 돌아왔을 때 새 내용으로. 실패하면 보던 화면 그대로(기준 시각이 보임)
  if (form) return;                                // 신청을 쓰는 중에는 화면을 바꾸지 않는다
  const key = view && store.get(token), n = seq; if (!key) return;
  try { const r = await rpc('mv_read', { p_key: key }); if (n !== seq || !view || form) return; if (r.st === 'bad') return boot(); show(r); } catch (e) { }
}

document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.dataset.form === 'req') return sendReq(e.target);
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
  if (b.dataset.tab && view) { form = null; tab = b.dataset.tab; draw(); scrollTo(0, 0); }
  else if (b.dataset.act === 'retry') boot();
  else if (b.dataset.act === 'clip') clipShow(b);
  else if (b.dataset.act === 'req') { const l = (view?.next || []).find(x => x.id === b.dataset.id); if (l) { form = { l, kind: 'move' }; draw(); scrollTo(0, 0); } }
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
