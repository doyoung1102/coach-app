// 매치업 — 레슨 클립: 휴대폰 영상에서 30초(또는 60초)를 골라 작게 줄이고(소리 없음) 비공개 저장소에 올리기
// 서버 준비: supabase-clip.sql. 저장 위치는 clips/<코치 계정 id>/<영상 id>.mp4 이고 코치 본인만 올리고 지울 수 있다.
// 회원에게는 30일짜리 주소만 나간다. 회원 이름·주소를 console에 찍지 않는다.

export const KEEP_DAYS = 30, BUCKET = 'clips';
const MAX_SIDE = 1280, FPS = 30, BPS = 2_500_000, MAX_BYTES = 15 * 1024 * 1024, GOAL = 10 * 1024 * 1024;   // 움직임이 많으면 목표보다 40%쯤 커지므로 15MB보다 넉넉히 작게

// ---------- 판단 (화면·네트워크 없음, tests/clip.test.mjs) ----------
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
// 노트의 클립 c: { p: 저장 위치, u: 30일 주소, x: 이날부터 안 보임 }. 볼 수 있으면 주소, 아니면 ''
export const urlOf = (n, today) => n?.c && n.c.x > today && /^https:\/\//.test(n.c.u || '') ? n.c.u : '';
// 영상 최대 길이(초): 매장 설정에서 60을 고른 때만 60
export const secOf = S => S?.clipSec === 60 ? 60 : 30;
// 길수록 화질을 낮춰 저장소 한도(15MB)에 들어가게 한다
export const bpsOf = sec => Math.min(BPS, Math.floor(GOAL * 8 / Math.max(1, sec)));
// 고른 시작 시각을 영상 안으로 맞춘다. 돌려주는 값 [시작, 끝]
export function range(start, dur, max) { const a = Math.min(Math.max(0, +start || 0), Math.max(0, dur - max)); return [a, Math.min(dur, a + max)]; }
export function fit(w, h, side = MAX_SIDE) { const k = Math.min(1, side / Math.max(w, h)), e = x => Math.max(2, Math.round(x * k / 2) * 2); return [e(w), e(h)]; }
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
// 실제 재생 속도로 옮겨 그리므로 30초 영상은 30초쯤 걸린다. onProgress(0~1)
export async function render(file, start, max, onProgress = () => { }) {
  let lock; try { lock = await navigator.wakeLock?.request('screen'); } catch (e) { }   // 줄이는 동안 화면이 저절로 꺼지지 않게 (없는 폰은 그대로)
  try { return await draw(file, start, max, onProgress, 1); }
  catch (e) { if (e.code !== 'BIG') throw e; return await draw(file, start, max, p => onProgress(p, true), .6); }   // 너무 크게 나오면 화질과 화면 크기(480p)를 낮춰 한 번 더
  finally { lock?.release().catch(() => { }); }
}
async function draw(file, start, max, onProgress, k) {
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
    const [a, b] = range(start, v.duration, max);
    if (Math.abs(v.currentTime - a) > .01) { const s = once(v, 'seeked', 15000); v.currentTime = a; await s; }
    const cv = document.createElement('canvas'), g = cv.getContext('2d', { alpha: false });
    [cv.width, cv.height] = fit(v.videoWidth, v.videoHeight, k < 1 ? 854 : MAX_SIDE);
    g.drawImage(v, 0, 0, cv.width, cv.height);
    const parts = [], stream = cv.captureStream(FPS);
    rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: Math.round(bpsOf(b - a) * k) });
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
// 이어 올리기(TUS): 6MB씩 보내고, 끊기면 서버가 받은 곳부터 다시 보낸다. 몇 %인지 알 수 있게 XHR을 쓴다
export const CHUNK = 6 * 1024 * 1024, WAITS = [1000, 3000, 6000];
const b64 = x => btoa(unescape(encodeURIComponent(x)));
function xhr(method, url, headers, body, onUp, stall = 30000) {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest(); let t; const live = () => { clearTimeout(t); t = setTimeout(() => x.abort(), stall); };   // 30초 동안 조금도 안 나가면 끊긴 것으로 본다
    x.open(method, url); for (const k in headers) x.setRequestHeader(k, headers[k]);
    x.upload.onprogress = e => { live(); onUp?.(e.loaded); };
    x.onload = () => { clearTimeout(t); ok({ st: x.status, h: k => x.getResponseHeader(k) }); };
    x.onerror = x.onabort = () => { clearTimeout(t); no(err('NET')); };
    live(); x.send(body ?? null);
  });
}
const nap = ms => new Promise(ok => { const end = () => { clearTimeout(t); removeEventListener('online', end); ok(); }, t = setTimeout(end, ms); addEventListener('online', end); });   // 인터넷이 돌아오면 바로
const newPath = (uid, blob) => `${uid}/${crypto.randomUUID()}.${blob.type === 'video/mp4' ? 'mp4' : 'webm'}`;
// job: 올리던 자리 { p: 저장 위치, loc: 이어 올리기 주소, off: 서버가 받은 만큼, sent: 다 올라감, plain: 예전 방식 }. 실패해도 남겨 두었다가 다시 부르면 이어서 올린다
async function step(sb, box, uid, blob, job, o) {
  job.p ||= newPath(uid, blob); const size = blob.size;
  if (!job.sent && !job.plain) {
    const tok = (await sb.auth.getSession()).data?.session?.access_token;
    if (!o.base) job.plain = true;
    else if (!tok) throw err('NET');                                  // 로그인 새로 고침이 잠깐 실패함: 잠시 뒤 이어서
    else {
      const auth = { authorization: 'Bearer ' + tok, apikey: o.key, 'tus-resumable': '1.0.0' }, api = o.base + '/storage/v1/upload/resumable';
      if (!job.loc) {
        const r = await o.xhr('POST', api, { ...auth, 'x-upsert': 'false', 'upload-length': String(size), 'upload-metadata': Object.entries({ bucketName: BUCKET, objectName: job.p, contentType: blob.type, cacheControl: '3600' }).map(([k, v]) => k + ' ' + b64(v)).join(',') });
        if (r.st >= 500 || r.st === 429 || r.st === 408) throw err('NET');
        const loc = r.st === 201 && r.h('location'), u = loc && new URL(loc, api), a = new URL(api);
        if (u && u.host === a.host) { u.protocol = a.protocol; job.loc = u.href; job.off = 0; } else job.plain = true;   // 이어 올리기를 못 쓰는 저장소: 예전 방식으로
      } else {
        const r = await o.xhr('HEAD', job.loc, auth), n = r.h('upload-offset');
        if (r.st === 404 || r.st === 410) {                       // 올리던 자리가 없어짐: 이미 다 올라갔는지 보고, 아니면 처음부터
          const s = await box.createSignedUrl(job.p, 60);
          if (!s.error) job.sent = true; else if (/not.?found/i.test(s.error.message || '')) { job.loc = ''; job.off = 0; job.p = newPath(uid, blob); return false; } else throw err('NET');
        } else if (r.st >= 300) throw err('NET'); else if (n === null || n === '') { job.plain = true; job.p = newPath(uid, blob); } else job.off = +n;
      }
      while (!job.plain && !job.sent && job.off < size) {
        if (!o.alive()) throw err('GONE'); const at = job.off, part = blob.slice(at, at + CHUNK);
        const r = await o.xhr('PATCH', job.loc, { ...auth, 'upload-offset': String(at), 'content-type': 'application/offset+octet-stream' }, part, n => o.onProgress(Math.min(1, (at + n) / size)));
        if (r.st !== 204 && r.st !== 200) throw err('NET');
        const n = r.h('upload-offset'); job.off = n ? +n : at + part.size; if (job.off <= at) throw err('NET'); o.onProgress(job.off / size);
      }
      if (!job.plain) job.sent = true;
    }
  }
  if (!job.sent) { const up = await box.upload(job.p, blob, { contentType: blob.type, upsert: false }); if (up.error && !/already exists|duplicate/i.test(up.error.message || '')) fail(up.error); job.sent = true; }
  const s = await box.createSignedUrl(job.p, KEEP_DAYS * 86400);
  if (s.error && /not.?found/i.test(s.error.message || '')) { try { await box.remove([job.p]); } catch (e) { } Object.assign(job, { p: newPath(uid, blob), loc: '', off: 0, sent: false }); return false; }   // 다 받았다는데 파일이 없음: 혹시 남았을 파일을 지우고 새 자리로 처음부터
  if (s.error) fail(s.error);
  return s.data.signedUrl;
}
// o: { base, key: 서버 주소와 공개 키, job, onProgress(0~1), onWait(몇 번째 다시 시도), alive(): 계속해도 되는지 }
export async function upload(sb, uid, blob, today, o = {}) {
  const job = o.job || {}, box = sb.storage.from(BUCKET), q = { base: '', key: '', onProgress() { }, onWait() { }, alive: () => true, xhr, nap, ...o }; let n = 0, best = job.off || 0, again = 0;
  for (; ;) {
    if (!q.alive()) throw err('GONE');
    try { const u = await step(sb, box, uid, blob, job, q); if (u) return { p: job.p, u, x: addDays(today, KEEP_DAYS) }; if (++again > 1) throw err('STUCK'); }
    catch (e) {
      if (e.code === 'NO_SQL' || e.code === 'GONE') throw e; if (e.code === 'STUCK') throw err('NET');
      if ((job.off || 0) > best) { best = job.off; n = 0; }       // 조금이라도 나아갔으면 다시 세 번
      if (n >= WAITS.length) throw err('NET'); q.onWait(n + 1); await q.nap(WAITS[n++]);
    }
  }
}
export async function remove(sb, p) { const r = await sb.storage.from(BUCKET).remove([p]); if (r.error) fail(r.error); }
// 30일 지난 영상 파일 지우기 (앱을 켤 때 하루 한 번). 못 지워도 주소는 이미 끝났고 다음에 다시 지운다
export async function sweep(sb, uid, now = Date.now()) {
  const box = sb.storage.from(BUCKET), r = await box.list(uid, { limit: 1000, sortBy: { column: 'created_at', order: 'asc' } });
  if (r.error) return 0;
  const old = oldFiles(r.data || [], now); if (old.length) await box.remove(old.map(n => `${uid}/${n}`));
  return old.length;
}
