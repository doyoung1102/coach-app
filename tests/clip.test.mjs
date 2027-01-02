import test from 'node:test'; import assert from 'node:assert/strict'; import * as C from '../clip.js';
const MB = 1024 * 1024, blobOf = n => new Blob([new Uint8Array(n)], { type: 'video/mp4' });
// 가짜 저장소: 이어 올리기 서버. plan(요청)이 돌려주는 값 'cut'(보내기 전에 끊김) | 'lost'(받았는데 답이 끊김) | 숫자(그 상태 코드) | 'part'(반만 받고 끊김)
function fake(plan = () => 0, o = {}) {
  const up = new Map(), files = new Map(), log = [], waits = []; let n = 0;
  const net = () => { throw Object.assign(new Error('NET'), { code: 'NET' }); };
  const xhr = async (m, url, h, body, onUp) => {
    const a = plan({ m, i: n++, url, up }); log.push(m); if (a === 'cut') net(); if (typeof a === 'number' && a) return { st: a, h: () => null };
    if (m === 'POST') { const p = Buffer.from(h['upload-metadata'].match(/objectName (\S+)/)[1], 'base64').toString(), id = 'u' + up.size; up.set(id, { p, size: +h['upload-length'], got: 0 }); if (a === 'lost') net(); return { st: 201, h: k => k === 'location' ? (o.loc || 'http://s.test/storage/v1/upload/resumable/') + id : null }; }
    const u = up.get(url.split('/').pop()); if (!u) return { st: 404, h: () => null };
    if (m === 'HEAD') return { st: 200, h: k => k === 'upload-offset' ? String(u.got) : null };
    if (+h['upload-offset'] !== u.got) return { st: 409, h: () => null };
    assert.ok(body.size <= C.CHUNK); u.got += a === 'part' ? body.size >> 1 : body.size; onUp?.(body.size); if (u.got >= u.size) files.set(u.p, u.size); if (a === 'part' || a === 'lost') net();
    return { st: 204, h: k => k === 'upload-offset' ? String(u.got) : null };
  };
  const box = { remove: async ps => { ps.forEach(p => files.delete(p)); return { error: null }; }, upload: async (p, b) => { log.push('plain'); if (o.noSql) return { error: { message: 'Bucket not found' } }; files.set(p, b.size); return { error: null }; }, createSignedUrl: async p => { const e = o.sign?.(); if (e) return { error: { message: e === true ? 'fetch failed' : e } }; return files.has(p) ? { data: { signedUrl: 'https://x/' + p } } : { error: { message: 'Object not found' } }; } };
  return { up, files, log, waits, sb: { auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) }, storage: { from: () => box } }, o: { base: 'https://s.test', key: 'k', xhr, nap: async ms => { waits.push(ms); } } };
}
const go = (f, size = 9 * MB, x = {}) => C.upload(f.sb, 'me', blobOf(size), '2027-01-02', { ...f.o, ...x });

test('영상: 길이·구간·화질', () => {
  assert.equal(C.secOf({}), 30); assert.equal(C.secOf({ clipSec: 60 }), 60); assert.equal(C.secOf({ clipSec: 999 }), 30);
  assert.deepEqual(C.range(50, 65, 30), [35, 65]); assert.deepEqual(C.range(0, 12, 30), [0, 12]); assert.deepEqual(C.range(-3, 65, 60), [0, 60]);
  assert.deepEqual(C.fit(3840, 2160), [1280, 720]); assert.deepEqual(C.fit(1080, 1920), [720, 1280]); assert.deepEqual(C.fit(640, 360), [640, 360]);
  assert.equal(C.bpsOf(10), 2_500_000); assert.equal(C.bpsOf(30), 2_500_000); assert.ok(C.bpsOf(60) * 60 / 8 <= 10 * MB && C.bpsOf(60) > 1_300_000);
});
test('영상: 6MB씩 올리고 진행률이 줄지 않는다', async () => {
  const f = fake(), ps = [], r = await go(f, 9 * MB, { onProgress: p => ps.push(p) });
  assert.deepEqual(f.log, ['POST', 'PATCH', 'PATCH']); assert.equal(f.files.get(r.p), 9 * MB); assert.equal(r.x, '2027-02-01'); assert.match(r.p, /^me\/.+\.mp4$/); assert.equal(ps.at(-1), 1); assert.deepEqual(ps, [...ps].sort((a, b) => a - b));
});
test('영상: 끊기면 받은 곳부터, 답만 끊겨도 한 번만 올라간다', async () => {
  for (const how of ['cut', 'part', 'lost', 500, 423, 409]) for (const at of [0, 1, 2]) { if (!at && ['part', 423, 409].includes(how)) continue;   /* 첫 요청에는 없는 일 */ const f = fake(q => q.i === at ? how : 0); const r = await go(f); assert.equal(f.files.size, 1, how + at); assert.equal(f.files.get(r.p), 9 * MB); assert.deepEqual(f.waits, [1000], how + at); }
});
test('영상: 세 번 해도 안 되면 멈추고, 다시 부르면 이어서 올린다', async () => {
  let down = false; const f = fake(q => { if (q.m === 'PATCH' && q.i === 2) down = true; return down ? 'cut' : 0; }), job = {}, ws = [];
  await assert.rejects(go(f, 9 * MB, { job, onWait: n => ws.push(n) }), { code: 'NET' }); assert.deepEqual(ws, [1, 2, 3]); assert.equal(job.off, C.CHUNK);
  const n = f.log.length; down = false; await go(f, 9 * MB, { job }); assert.deepEqual(f.log.slice(n), ['HEAD', 'PATCH']); assert.equal(f.files.size, 1);
});
test('영상: 올리던 자리가 없어지면 처음부터, 이미 다 올라갔으면 그대로', async () => {
  const f = fake(q => q.i === 2 ? (q.up.clear(), 'cut') : 0), r = await go(f); assert.equal(f.files.size, 1); assert.equal(f.files.get(r.p), 9 * MB);
  const h = fake(q => q.i === 2 ? 'lost' : q.m === 'HEAD' ? 410 : 0); await go(h); assert.equal(h.files.size, 1); assert.deepEqual(h.log, ['POST', 'PATCH', 'PATCH', 'HEAD']);
});
test('영상: 다 받았다는데 파일이 없으면 새 자리로 한 번 더, 로그인 확인이 잠깐 실패해도 이어서', async () => {
  let k = 0; const f = fake(), set = f.files.set.bind(f.files); f.files.set = (p, n) => k++ ? set(p, n) : f.files; const r = await go(f, MB); assert.equal(f.files.size, 1); assert.ok(f.files.has(r.p));
  const g = fake(); g.files.set = () => g.files; await assert.rejects(go(g, MB), { code: 'NET' }); assert.equal(g.log.filter(m => m === 'POST').length, 2);
  let c = 0; const q = fake(undefined, { sign: () => c++ ? '' : 'Object not found' }); await go(q, MB); assert.equal(q.files.size, 1);   // 파일은 있는데 주소만 잠깐 못 찾아도 하나만 남는다
  let n = 0; const h = fake(); h.sb.auth.getSession = async () => ({ data: { session: n++ ? { access_token: 't' } : null } }); await go(h); assert.deepEqual(h.log, ['POST', 'PATCH', 'PATCH']);
});
test('영상: 이어 올리기를 못 쓰면 예전 방식, 저장소가 없으면 바로 알림', async () => {
  for (const o of [{ plan: q => q.m === 'POST' ? 404 : 0 }, { loc: 'https://evil.test/' }]) { const f = fake(o.plan, o); await go(f); assert.deepEqual(f.log, ['POST', 'plain']); assert.equal(f.files.size, 1); }
  const f = fake(() => 403, { noSql: true }); await assert.rejects(go(f), { code: 'NO_SQL' }); assert.equal(f.waits.length, 0);
});
test('영상: 주소 만들기만 실패하면 파일은 다시 올리지 않는다. 계정이 바뀌면 멈춘다', async () => {
  let k = 0; const f = fake(undefined, { sign: () => k++ < 1 }); await go(f, MB); assert.deepEqual(f.log, ['POST', 'PATCH']); assert.equal(f.files.size, 1);
  let n = 0; const g = fake(); await assert.rejects(go(g, 9 * MB, { alive: () => ++n < 3 }), { code: 'GONE' }); assert.equal(g.files.size, 0);
});
