// 기기 저장 계정 분리 (docs/spec/sync.md 코치님 결정 8) — node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../account.js';

// localStorage 흉내. fail: 이 키에 쓰기 실패 / lie: 이 키는 써도 다르게 읽힘
function mem(init = {}, { fail = [], lie = [] } = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    get: k => m.has(k) ? (lie.includes(k) ? m.get(k) + ' ' : m.get(k)) : null,
    set: (k, v) => { if (fail.includes(k)) throw new Error('quota'); m.set(k, String(v)); },
    remove: k => { m.delete(k); },
    keys: () => [...m.keys()],
  };
}
const data = (extra = {}) => ({ coach: '코치', members: [{ id: 'm1', name: '가짜A', phone: '01000000000', total: 4 }], lessons: [], payments: [], hist: [{ t: 1, ev: 'st' }], ...extra });
const J = x => JSON.stringify(x);
const read = (s, k) => JSON.parse(s.get(k));

test('키 이름: 계정별, 로그인 전은 guest', () => {
  assert.equal(A.dataKey('u1'), 'coachApp:u1');
  assert.equal(A.dataKey(null), 'coachApp:guest');
  assert.equal(A.syncKey('u1'), 'coachSync:u1');
  assert.equal(A.bakKey(undefined), 'coachBak:guest');
});

test('기기에 남은 로그인 정보에서 계정 id를 읽는다 (없거나 깨졌으면 null)', () => {
  assert.equal(A.sessionUid(mem({ 'sb-abc-auth-token': J({ access_token: 'x', user: { id: 'u9' } }) })), 'u9');
  assert.equal(A.sessionUid(mem({ 'sb-abc-auth-token': '{깨짐' })), null);
  assert.equal(A.sessionUid(mem({ other: '1' })), null);
});

// 옛 데이터 owner 없음/같음/다름 × 로그인/비로그인
const CASES = [
  ['owner 없음 · 로그인 u1', undefined, 'u1', 'coachApp:u1'],
  ['owner 같음 · 로그인 u1', 'u1', 'u1', 'coachApp:u1'],
  ['owner 다름(u2) · 로그인 u1', 'u2', 'u1', 'coachApp:u2'],
  ['owner 없음 · 로그인 전', undefined, null, 'coachApp:guest'],
  ['owner u1 · 로그인 전', 'u1', null, 'coachApp:u1'],
];
for (const [name, owner, uid, to] of CASES) {
  test(`옛 데이터 옮기기: ${name} → ${to}, 복사본 확인 뒤에만 옛 키 비움`, () => {
    const d = data(owner ? { owner } : {}), raw = J(d), s = mem({ coachApp: raw });
    const r = A.migrateLegacy(s, uid);
    assert.equal(r.status, 'copied'); assert.equal(r.to, to);
    assert.equal(s.get(to), raw);                              // 그대로 (전화번호·기록 포함)
    assert.equal(s.get('coachApp'), raw);                      // 아직 옛 키 그대로 (복사본 확인 전)
    assert.equal(s.get(A.LEGACY_BAK), null);                   // 기기 저장소에 복사본을 먼저 만들지 않음 (공간 2~3배 방지)
    assert.equal(A.activeKey(uid, r), A.dataKey(uid));
    // 앱이 IndexedDB에 복사본을 남긴 뒤 → 옛 키 비움
    assert.equal(A.finishLegacy(s, r), true); assert.equal(s.get('coachApp'), null); assert.equal(s.get(to), raw);
    // 다시 실행해도 한 번만 (할 일 없음, 아무것도 바뀌지 않음)
    const before = J([...s.m]);
    assert.equal(A.migrateLegacy(s, uid).status, 'none');
    assert.equal(J([...s.m]), before);
  });
}

test('옮기기 중 실패(공간 부족·다시 읽기 불일치) → 옛 키 그대로, 이 계정은 옛 키를 읽고 씀, 데이터 삭제 없음', () => {
  const raw = J(data());
  for (const opt of [{ fail: ['coachApp:u1'] }, { lie: ['coachApp:u1'] }]) {
    const s = mem({ coachApp: raw }, opt);
    const r = A.migrateLegacy(s, 'u1');
    assert.equal(r.status, 'failed', JSON.stringify(opt)); assert.equal(r.to, 'coachApp:u1');
    assert.equal(s.m.get('coachApp'), raw);
    assert.ok(!s.m.has('coachApp:u1'));                        // 반쯤 쓴 것은 되돌림
    assert.equal(A.activeKey('u1', r), 'coachApp');            // 화면·저장은 옛 키 (빈 시작 화면이 아님)
    assert.equal(A.activeKey('u2', r), 'coachApp:u2');         // 다른 계정에는 보이지 않음
    assert.equal(A.activeKey(null, r), 'coachApp:guest');
    assert.equal(A.finishLegacy(s, r), false); assert.equal(s.m.get('coachApp'), raw);
  }
  // 공간이 생긴 뒤 다시 실행 → 옮겨짐
  const s2 = mem({ coachApp: raw });
  const r2 = A.migrateLegacy(s2, 'u1');
  assert.equal(r2.status, 'copied'); assert.equal(A.finishLegacy(s2, r2), true);
  // 1단계 뒤 멈췄다가 다시 실행 → same → 복사본 확인 뒤 비움
  const s3 = mem({ coachApp: raw, 'coachApp:u1': raw });
  const r3 = A.migrateLegacy(s3, 'u1'); assert.equal(r3.status, 'same');
  assert.equal(A.finishLegacy(s3, r3), true); assert.equal(s3.get('coachApp:u1'), raw);
  // 옮긴 뒤 앱이 계정 키에 저장해 내용이 달라져도 비움 (계정 키는 옮길 때 확인함). 계정 키가 없어졌으면 비우지 않음
  const s5 = mem({ coachApp: raw }); const r5 = A.migrateLegacy(s5, 'u1'); s5.set('coachApp:u1', J(data({ coach: '저장함' })));
  assert.equal(A.finishLegacy(s5, r5), true);
  const s6 = mem({ coachApp: raw }); const r6 = A.migrateLegacy(s6, 'u1'); s6.remove('coachApp:u1');
  assert.equal(A.finishLegacy(s6, r6), false); assert.equal(s6.get('coachApp'), raw);
  // 그사이 옛 키가 바뀌었으면(옛 앱 탭이 저장) 비우지 않음
  const s4 = mem({ coachApp: raw }); const r4 = A.migrateLegacy(s4, 'u1'); s4.set('coachApp', J(data({ coach: '바뀜' })));
  assert.equal(A.finishLegacy(s4, r4), false); assert.ok(s4.get('coachApp'));
});

test('옮길 곳에 다른 데이터가 이미 있으면 덮지 않음 (kept, 옛 데이터를 보관본으로). 빈 시작 데이터면 옮김. 깨진 데이터는 그대로', () => {
  const raw = J(data()), other = J(data({ members: [{ id: 'x', name: '다른' }] }));
  const s = mem({ coachApp: raw, 'coachApp:u1': other });
  const r = A.migrateLegacy(s, 'u1');
  assert.equal(r.status, 'kept'); assert.equal(s.get('coachApp:u1'), other); assert.equal(s.get('coachApp'), raw);
  assert.equal(r.data.members[0].id, 'm1');
  assert.equal(A.finishLegacy(s, r), true); assert.equal(s.get('coachApp:u1'), other);   // 보관본을 남긴 뒤에만 부르는 함수
  const s3 = mem({ coachApp: raw, 'coachApp:u1': J({ members: [], lessons: [], products: [] }) });
  assert.equal(A.migrateLegacy(s3, 'u1').status, 'copied'); assert.equal(s3.get('coachApp:u1'), raw);
  const s4 = mem({ coachApp: raw, 'coachApp:u1': '{깨짐' });
  assert.equal(A.migrateLegacy(s4, 'u1').status, 'kept'); assert.equal(s4.get('coachApp:u1'), '{깨짐');
  const s5 = mem({ coachApp: '{깨짐' });
  const r5 = A.migrateLegacy(s5, 'u1');
  assert.equal(r5.status, 'bad'); assert.equal(s5.get('coachApp'), '{깨짐'); assert.equal(A.finishLegacy(s5, r5), false);
});

test('옮길 곳은 처음 실행 때 한 번만 정함: 로그인 전 실패 → B 가입 뒤 B로 다시 실행해도 B 것이 되지 않음 (4차 검수 MC)', () => {
  const raw = J(data());
  const s = mem({ coachApp: raw }, { fail: ['coachApp:guest', 'coachApp:u-b'] });
  const r1 = A.migrateLegacy(s, null);
  assert.equal(r1.status, 'failed'); assert.equal(r1.to, 'coachApp:guest');
  assert.equal(s.get(A.LEGACY_TO), 'coachApp:guest');
  assert.equal(A.activeKey(null, r1), 'coachApp');            // 로그인 전 화면에서는 옛 데이터
  // B 가입 → 다음 실행은 B 세션
  const r2 = A.migrateLegacy(s, 'u-b');
  assert.equal(r2.to, 'coachApp:guest');
  assert.equal(A.activeKey('u-b', r2), 'coachApp:u-b');        // B에는 안 보임 (guest 가져오기 질문으로만)
  assert.ok(!s.m.has('coachApp:u-b')); assert.equal(s.m.get('coachApp'), raw);
  // 대상 표시 키가 사라져도 데이터에 적힌 legacyTo로 같은 대상
  const s2 = mem({ coachApp: J({ ...data(), legacyTo: A.legacyMark('coachApp:guest') }) }, { fail: ['coachApp:guest', 'coachApp:u-b'] });
  assert.equal(A.migrateLegacy(s2, 'u-b').to, 'coachApp:guest');
  // 공간이 생긴 뒤에는 처음 정한 대상(guest)으로 옮겨지고 표시 키도 정리
  const s3 = mem({ coachApp: raw, [A.LEGACY_TO]: 'coachApp:guest' });
  const r3 = A.migrateLegacy(s3, 'u-b');
  assert.equal(r3.status, 'copied'); assert.equal(r3.to, 'coachApp:guest'); assert.ok(!s3.m.has('coachApp:u-b'));
  assert.equal(A.finishLegacy(s3, r3), true); assert.equal(s3.get(A.LEGACY_TO), null);
});

test('A 로그인·받기 전(주인 기록 없음) 실패 → 로그아웃 → B로 다시 실행: 옛 데이터는 A 것으로만', () => {
  const raw = J(data());
  const s = mem({ coachApp: raw }, { fail: ['coachApp:u-a', 'coachApp:u-b'] });
  const r1 = A.migrateLegacy(s, 'u-a');
  assert.equal(r1.status, 'failed'); assert.equal(A.activeKey('u-a', r1), 'coachApp');
  for (const uid of ['u-b', null]) {
    const r = A.migrateLegacy(s, uid);
    assert.equal(r.to, 'coachApp:u-a');
    assert.equal(A.activeKey(uid, r), A.dataKey(uid));
  }
  assert.equal(A.activeKey('u-a', A.migrateLegacy(s, 'u-a')), 'coachApp');
  assert.equal(s.m.get('coachApp'), raw);
  assert.equal(A.legacyMark('coachApp:u-a'), 'u-a'); assert.equal(A.legacyMark('coachApp:guest'), 'guest');
});

test('로그아웃 전 기다리기 상한: 끝나면 true, 상한(8초)을 넘으면 false (가짜 시계)', async () => {
  let t = 0; const sleep = async ms => { t += ms; };
  let busy = true;
  assert.equal(await A.waitUntil(() => !busy, { timeout: 8000, sleep, now: () => t }), false);
  assert.ok(t >= 8000 && t < 8200);
  t = 0; let n = 0;
  assert.equal(await A.waitUntil(() => ++n > 3, { timeout: 8000, sleep, now: () => t }), true);
  assert.equal(t, 300);
});

test('늦은 응답 버리기: 계정이 바뀌면 그 전에 시작한 받기·올리기 결과는 무효', () => {
  const E = A.epochs();
  const a = E.take(); assert.equal(E.ok(a), true);
  E.bump();                                                    // 로그아웃·다른 계정 로그인
  assert.equal(E.ok(a), false);
  const b = E.take(); assert.equal(E.ok(b), true);
});

test('guest 데이터 가져오기 묻기: 새 계정(서버 비어 있음)이면 묻고, 남의 데이터·이미 계정 데이터 있음·겹치는 회원 없는 서버면 묻지 않음', () => {
  const g = data();
  assert.equal(A.guestOffer({ guest: g, local: null, server: null, uid: 'u1' }), 'ask');
  assert.equal(A.guestOffer({ guest: g, local: { members: [], lessons: [] }, server: { members: [] }, uid: 'u1' }), 'ask');
  assert.equal(A.guestOffer({ guest: { members: [], lessons: [] }, server: null, uid: 'u1' }), 'none');
  assert.equal(A.guestOffer({ guest: data({ owner: 'u2' }), server: null, uid: 'u1' }), 'none');
  assert.equal(A.guestOffer({ guest: g, local: data(), server: null, uid: 'u1' }), 'none');
  assert.equal(A.guestOffer({ guest: g, server: { members: [{ id: 'zz' }] }, uid: 'u1' }), 'none');
  assert.equal(A.guestOffer({ guest: g, server: { members: [{ id: 'm1' }] }, uid: 'u1' }), 'ask');   // 같은 코치
});

// 앱이 계정마다 읽는 키를 따라간 흐름 (app.js의 switchAccount와 같은 규칙)
function device(s) {
  let uid = null;
  const load = () => JSON.parse(s.get(A.dataKey(uid)) || '{"members":[],"lessons":[]}');
  return {
    login(u, server) {
      uid = u;
      const local = load();
      const offer = A.guestOffer({ guest: JSON.parse(s.get(A.dataKey(null)) || 'null'), local, server, uid });
      return { shown: load(), offer };
    },
    logout() { uid = null; return load(); },
    edit(d) { s.set(A.dataKey(uid), J(d)); },
  };
}
test('계정 A → 로그아웃 → B 가입: A 회원이 보이지 않고 묻지도 않음. B → A 다시 로그인: A 데이터 그대로', () => {
  const s = mem(), dv = device(s);
  dv.login('A', null);
  const aData = data({ owner: 'A' }); dv.edit(aData);
  const out = dv.logout();
  assert.equal(out.members.length, 0);                          // 로그아웃 화면은 빈 상태
  const b = dv.login('B', null);
  assert.equal(b.shown.members.length, 0); assert.equal(b.offer, 'none');
  dv.edit({ owner: 'B', members: [{ id: 'b1', name: '가짜B' }], lessons: [] });
  dv.logout();
  const a = dv.login('A', { members: aData.members });
  assert.deepEqual(a.shown, aData);
  assert.equal(JSON.parse(s.get('coachApp:B')).members[0].id, 'b1');
});

test('옛 버전에서 쓰던 기기: 로그인 전 첫 실행 → guest → 그 코치 계정으로 로그인하면 가져올지 물음, 다른 새 계정이면 서버가 비어 있을 때만 물음', () => {
  const s = mem({ coachApp: J(data()) });
  { const r = A.migrateLegacy(s, null); assert.equal(r.to, 'coachApp:guest'); A.finishLegacy(s, r); }
  const dv = device(s);
  assert.equal(dv.login('A', { members: [{ id: 'm1' }] }).offer, 'ask');
  assert.equal(dv.login('B', { members: [{ id: 'other' }] }).offer, 'none');
  // 가져오기: 계정 키에 쓰고 guest 비움 (확인 실패면 guest 그대로)
  assert.equal(A.moveGuest(s, 'A', { ...data(), owner: 'A' }), true);
  assert.equal(s.get('coachApp:guest'), null); assert.equal(JSON.parse(s.get('coachApp:A')).owner, 'A');
  const s2 = mem({ 'coachApp:guest': J(data()) }, { lie: ['coachApp:A'] });
  assert.equal(A.moveGuest(s2, 'A', data()), false); assert.ok(s2.get('coachApp:guest'));
});
