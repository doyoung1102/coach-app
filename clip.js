// 매치업 — 레슨 클립: 휴대폰 영상에서 10초를 골라 작게 줄이고(소리 없음) 비공개 저장소에 올리기
// 서버 준비: supabase-clip.sql. 저장 위치는 clips/<코치 계정 id>/<영상 id>.mp4 이고 코치 본인만 올리고 지울 수 있다.
// 회원에게는 30일짜리 주소만 나간다. 회원 이름·주소를 console에 찍지 않는다.

export const MAX_SEC = 10, KEEP_DAYS = 30, BUCKET = 'clips';
const MAX_SIDE = 1280, FPS = 30, BPS = 2_500_000, MAX_BYTES = 15 * 1024 * 1024;

// ---------- 판단 (화면·네트워크 없음, tests/clip.test.mjs) ----------
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
// 노트의 클립 c: { p: 저장 위치, u: 30일 주소, x: 이날부터 안 보임 }. 볼 수 있으면 주소, 아니면 ''
export const urlOf = (n, today) => n?.c && n.c.x > today && /^https:\/\//.test(n.c.u || '') ? n.c.u : '';
// 고른 시작 시각을 영상 안으로 맞춘다. 돌려주는 값 [시작, 끝]
export function range(start, dur) { const a = Math.min(Math.max(0, +start || 0), Math.max(0, dur - MAX_SEC)); return [a, Math.min(dur, a + MAX_SEC)]; }
export function fit(w, h) { const k = Math.min(1, MAX_SIDE / Math.max(w, h)), e = x => Math.max(2, Math.round(x * k / 2) * 2); return [e(w), e(h)]; }
export const oldFiles = (list, now) => list.filter(f => f.id && Date.parse(f.created_at) < now - KEEP_DAYS * 864e5).map(f => f.name);
// 안드로이드 앱 안 브라우저(카카오톡 등)는 재생 전 영상에 회색 재생 그림을 늘려 보여 준다 → 빈 그림으로 바꿔 둔다
export const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const err = code => Object.assign(new Error(code), { code });

// ---------- 영상 줄이기 (이 기기 안에서) ----------
const TYPES = ['video/mp4;codecs=avc1.42E01F', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm'];
export const typeOf = () => typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream ? '' : TYPES.find(t => MediaRecorder.isTypeSupported(t)) || '';
const once = (el, ev, ms) => new Promise((ok, no) => {
  const end = f => x => { clearTimeout(t); el.removeEventListener(ev, good); el.removeEventListener('error', bad); f(x); };
  const good = end(ok), bad = end(() => no(err('READ'))), t = setTimeout(bad, ms);
  el.addEventListener(ev, good); el.addEventListener('error', bad);
});
// 실제 재생 속도로 옮겨 그리므로 10초 영상은 10초쯤 걸린다. onProgress(0~1)
export async function render(file, start, onProgress = () => { }) {
  const type = typeOf(); if (!type) throw err('BROWSER');
  const v = document.createElement('video'), url = URL.createObjectURL(file);
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  v.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:.01;pointer-events:none';   // 화면 밖 영상은 멈추는 폰이 있어 아주 작게 붙여 둔다
  document.body.append(v);
  let rec, raf, hidden = false; const onHide = () => { if (document.hidden) hidden = true; };
  document.addEventListener('visibilitychange', onHide);
  try {
    const meta = once(v, 'loadeddata', 20000); v.src = url; v.load(); await meta;
    if (!v.videoWidth || !isFinite(v.duration)) throw err('READ');
    const [a, b] = range(start, v.duration);
    if (Math.abs(v.currentTime - a) > .01) { const s = once(v, 'seeked', 15000); v.currentTime = a; await s; }
    const cv = document.createElement('canvas'), g = cv.getContext('2d', { alpha: false });
    [cv.width, cv.height] = fit(v.videoWidth, v.videoHeight);
    g.drawImage(v, 0, 0, cv.width, cv.height);
    const parts = [], stream = cv.captureStream(FPS);
    rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: BPS });
    rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    const stopped = new Promise((ok, no) => { rec.onstop = ok; rec.onerror = () => no(err('READ')); });
    await v.play().catch(() => { throw err('PLAY'); }); rec.start();
    const wall = Date.now();
    await new Promise((ok, no) => {
      const step = () => {
        if (hidden) return no(err('HIDDEN'));
        if (Date.now() - wall > (b - a) * 4000 + 10000) return no(err('READ'));   // 영상이 멈춤
        g.drawImage(v, 0, 0, cv.width, cv.height); onProgress(Math.min(1, (v.currentTime - a) / (b - a)));
        if (v.ended || v.currentTime >= b) return ok();
        raf = requestAnimationFrame(step);
      };
      step();
      document.addEventListener('visibilitychange', () => { if (document.hidden) no(err('HIDDEN')); }, { once: true });
    });
    rec.stop(); await stopped; stream.getTracks().forEach(t => t.stop());
    const blob = new Blob(parts, { type: type.split(';')[0] });
    if (blob.size < 1000) throw err('READ');
    if (blob.size > MAX_BYTES) throw err('BIG');
    return blob;
  } finally {
    cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', onHide);
    if (rec && rec.state !== 'inactive') try { rec.stop(); } catch (e) { }
    v.pause(); v.removeAttribute('src'); v.load(); v.remove(); URL.revokeObjectURL(url);
  }
}

// ---------- 저장소 (sb: 로그인한 supabase 클라이언트) ----------
export const ready = (sb, user) => !!(sb && user);
const fail = e => { throw err(/bucket not found|row-level security|not found/i.test(e?.message || '') ? 'NO_SQL' : 'NET'); };
export async function upload(sb, uid, blob, today) {
  const p = `${uid}/${crypto.randomUUID()}.${blob.type === 'video/mp4' ? 'mp4' : 'webm'}`, box = sb.storage.from(BUCKET);
  const up = await box.upload(p, blob, { contentType: blob.type, upsert: false }); if (up.error) fail(up.error);
  const s = await box.createSignedUrl(p, KEEP_DAYS * 86400);
  if (s.error) { await box.remove([p]); fail(s.error); }
  return { p, u: s.data.signedUrl, x: addDays(today, KEEP_DAYS) };
}
export async function remove(sb, p) { const r = await sb.storage.from(BUCKET).remove([p]); if (r.error) fail(r.error); }
// 30일 지난 영상 파일 지우기 (앱을 켤 때 하루 한 번). 못 지워도 주소는 이미 끝났고 다음에 다시 지운다
export async function sweep(sb, uid, now = Date.now()) {
  const box = sb.storage.from(BUCKET), r = await box.list(uid, { limit: 1000, sortBy: { column: 'created_at', order: 'asc' } });
  if (r.error) return 0;
  const old = oldFiles(r.data || [], now); if (old.length) await box.remove(old.map(n => `${uid}/${n}`));
  return old.length;
}
