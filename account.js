// 매치업 — 기기 저장을 계정별로 나누기 (docs/spec/sync.md 코치님 결정 8)
// 화면·네트워크 없이 판단만 해요. 저장소는 { get(k), set(k, v), remove(k), keys() } 모양(브라우저에서는 localStorage를 감싼 것)으로 받아요.
// 원칙: 어떤 경우에도 회원 데이터를 지우지 않는다. 옮길 때는 먼저 복사하고, 다시 읽어 같은지 확인한 뒤에만 옛 키를 비운다.

import { isEmptyData, ownerCheck } from './sync.js';

export const LEGACY = 'coachApp';                  // 옛 버전의 기기 데이터 키 (계정 구분 없음)
export const LEGACY_BAK = 'coachApp:legacy-backup';   // IndexedDB에 못 남길 때만 (공간이 되면) 기기 저장소에
export const GUEST = 'guest';
export const LEGACY_TO = 'coachApp:legacy-to';     // 옛 데이터를 처음에 누구 것으로 정했는지 (작은 값). 다음 실행부터는 이 대상에만
// 계정별 키. 로그인하지 않았으면 guest
export const acctOf = uid => uid ? String(uid) : GUEST;
export const dataKey = uid => 'coachApp:' + acctOf(uid);
export const syncKey = uid => 'coachSync:' + acctOf(uid);
export const bakKey = uid => 'coachBak:' + acctOf(uid);

// 이 기기에 남은 Supabase 로그인 정보에서 계정 id (앱을 켜자마자, 네트워크 없이). 모르면 null
export function sessionUid(store) {
  try {
    for (const k of store.keys()) {
      if (!/^sb-.*-auth-token$/.test(k)) continue;
      const v = JSON.parse(store.get(k) || 'null');
      const id = v?.user?.id || v?.currentSession?.user?.id;
      if (id) return String(id);
    }
  } catch (e) { }
  return null;
}

const parse = raw => { try { const d = JSON.parse(raw); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; } catch (e) { return null; } };
// 쓰고 다시 읽어 같은지 확인
function put(store, k, raw) {
  try { store.set(k, raw); } catch (e) { return false; }
  try { return store.get(k) === raw; } catch (e) { return false; }
}

// 옛 키 데이터를 계정 키로 옮기기 (새 버전 첫 실행 때, 그 뒤에는 할 일 없음)
// 1단계(이 함수, 동기): 계정 키에 쓰고 다시 읽어 확인만 한다. 옛 키는 아직 지우지 않는다.
//   옛 키를 비우는 것은 앱이 복사본을 IndexedDB(또는 공간이 되면 기기 저장소)에 남기고 확인한 뒤 finishLegacy로.
//   (복사본을 먼저 기기 저장소에 만들면 같은 데이터가 2~3배 공간을 먹어 옮기기 자체가 실패하므로)
// uid: 지금 로그인한 계정(모르면 null)
// 돌려주는 값: { status, to?, raw?, data? }
//   none    옛 키 없음 (이미 옮겼거나 새 기기)
//   copied  계정 키에 써서 확인함 → 복사본을 남긴 뒤 finishLegacy
//   same    옮길 곳에 이미 같은 데이터 (전에 옮기다 멈춤) → 복사본을 남긴 뒤 finishLegacy
//   kept    옮길 곳에 다른 데이터가 있어 덮지 않음 (data: 옛 데이터 → 보관본으로 보여 주고, 복사본을 남긴 뒤 finishLegacy)
//   failed  쓰기·확인 실패(공간 부족 등) → 옛 키 그대로. 앱은 이 계정(to)에서 옛 키를 그대로 읽고 저장한다
//   bad     옛 키 내용을 읽을 수 없음 → 그대로 둠
export function migrateLegacy(store, uid) {
  let raw;
  try { raw = store.get(LEGACY); } catch (e) { return { status: 'failed' }; }
  if (raw == null) return { status: 'none' };
  const d = parse(raw); if (!d) return { status: 'bad', raw };
  // 옮길 곳은 처음 실행 때 한 번만 정한다 (그 뒤 다른 계정으로 실행해도 바뀌지 않게)
  //   처음: 로그인 중이면 주인이 비었거나 같으면 그 계정, 주인이 다르면 그 주인 계정. 로그인 전이면 주인 계정 또는 guest
  //   기억: LEGACY_TO 키, 못 남겼으면 옛 키 모드에서 데이터에 적어 둔 legacyTo
  const to = legacyTarget(store, d, uid);
  let there; try { there = store.get(to); } catch (e) { return { status: 'failed', to, raw, data: d }; }
  if (there === raw) return { status: 'same', to, raw };
  if (there != null) {
    const t = parse(there);                         // 옮길 곳에 내용이 있으면(또는 읽을 수 없으면) 덮지 않는다
    if (!t || !isEmptyData(t) || (t.products || []).length) return { status: 'kept', to, raw, data: d };
  }
  if (!put(store, to, raw)) {
    try { if (there == null) store.remove(to); else store.set(to, there); } catch (e) { }   // 반쯤 쓴 것을 되돌림 (옛 키는 그대로)
    return { status: 'failed', to, raw, data: d };
  }
  return { status: 'copied', to, raw };
}
function legacyTarget(store, d, uid) {
  let k = null; try { k = store.get(LEGACY_TO); } catch (e) { }
  if (typeof k === 'string' && k.startsWith('coachApp:') && k !== LEGACY && k !== LEGACY_TO && k !== LEGACY_BAK) return k;
  const to = d.legacyTo ? dataKey(d.legacyTo === GUEST ? null : d.legacyTo) : d.owner ? dataKey(d.owner) : dataKey(uid);
  try { store.set(LEGACY_TO, to); } catch (e) { }
  return to;
}
// 옛 키 모드에서 저장할 때 데이터에 적어 둘 대상 표시 (LEGACY_TO가 없어져도 같은 대상을 찾게)
export const legacyMark = to => to === dataKey(null) ? GUEST : to.slice('coachApp:'.length);
// 2단계: 복사본을 남긴 것을 확인한 뒤 옛 키를 비운다. 옛 키가 그사이 바뀌었거나 계정 키가 다르면 비우지 않는다
export function finishLegacy(store, res) {
  if (!res || !['copied', 'same', 'kept'].includes(res.status)) return false;
  try {
    if (store.get(LEGACY) !== res.raw) return false;
    if (res.status !== 'kept' && store.get(res.to) == null) return false;   // 계정 키는 옮길 때 확인함 (그 뒤 앱이 저장해 내용이 달라질 수 있음)
    store.remove(LEGACY);
    if (store.get(LEGACY) != null) return false;
    try { store.remove(LEGACY_TO); } catch (e) { }
    return true;
  } catch (e) { return false; }
}
// 이 계정에서 실제로 읽고 쓸 키: 옮기기에 실패한 계정은 옛 키를 그대로 쓴다 (데이터가 사라져 보이지 않게)
export const activeKey = (uid, mig) => mig && mig.status === 'failed' && mig.to && mig.to === dataKey(uid) ? LEGACY : dataKey(uid);

// 로그인 직후 로그인 전(guest) 데이터를 이 계정으로 가져올지 물을지 (8-3·8-4). 자동으로 섞지 않는다
// guest: 로그인 전 데이터, local: 이 계정의 기기 데이터, server: 이 계정 서버 데이터(없으면 null)
// 돌려주는 값: 'ask' (물어봄) | 'none' (묻지 않음, guest 데이터는 그대로 둠)
export function guestOffer({ guest, local, server, uid }) {
  if (!guest || isEmptyData(guest)) return 'none';
  if (guest.owner && guest.owner !== uid) return 'none';          // 다른 계정 데이터는 가져오지 않음
  if (local && !isEmptyData(local)) return 'none';                 // 이 계정 데이터가 이미 기기에 있음
  if (!server || !(server.members || []).length) return 'ask';     // 새 계정(서버 비어 있음)
  return ownerCheck({ ...guest, owner: undefined }, server, uid) === 'merge' ? 'ask' : 'none';   // 같은 코치(겹치는 회원)일 때만
}

// guest 데이터를 계정 키로 옮기기: 계정 키에 쓰고 확인한 뒤 guest를 비움. 실패하면 guest 그대로
export function moveGuest(store, uid, data) {
  const raw = JSON.stringify(data), to = dataKey(uid);
  if (!put(store, to, raw)) return false;
  try { store.remove(dataKey(null)); } catch (e) { }
  return true;
}

// 조건이 참이 될 때까지 기다리되 timeout을 넘기지 않는다 (로그아웃 전 올리기가 느린 망에서 끝없이 기다리지 않게)
// 돌려주는 값: 참이 됐으면 true, 시간이 다 됐으면 false
export async function waitUntil(cond, { timeout = 8000, step = 100, sleep = ms => new Promise(r => setTimeout(r, ms)), now = () => Date.now() } = {}) {
  const end = now() + timeout;
  while (!cond()) { if (now() >= end) return false; await sleep(step); }
  return true;
}
// 계정이 바뀔 때마다 올라가는 번호. 받기·올리기를 시작할 때 받아 두고, 응답이 왔을 때 번호가 다르면 결과를 버린다
export function epochs() {
  let n = 0;
  return { bump: () => ++n, take: () => n, ok: e => e === n };
}
