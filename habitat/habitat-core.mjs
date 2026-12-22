// 棲所 HABITAT — shared data layer for the public site (habitat/) and its admin (habitat/admin/).
// Runs on the HM Firebase project; all data lives in separate habitat_* collections.
// On preview hosts (localhost, Netlify deploy previews) firebase-bridge swaps in the offline store
// and environment.mjs turns uploads into local data URLs, so nothing touches production.
//
// Who may use the admin is decided only by the Firestore rules (habitat/firestore.rules.snippet),
// which reuse the HM admin check. There is deliberately no copy of the admin list in this folder.
import {
  initializeApp, getApps, getFirestore, collection, doc, getDoc, getDocs, query, where, onSnapshot,
  setDoc, deleteDoc, serverTimestamp
} from '../admin-modules/firebase-bridge.mjs';
import { IS_PREVIEW } from '../admin-modules/environment.mjs';
import { COL, mergeSettings, publicSupplies, normEmail, wholesaleRow, sortWholesale } from './habitat-data.mjs';

export * from './habitat-data.mjs';
export { IS_PREVIEW };
export { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from '../admin-modules/firebase-bridge.mjs';

export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAnH6a_WrFdVlSEWvW-jLq2cTQElrQ4po0',
  authDomain: 'hm-pythons-5ecff.firebaseapp.com',
  projectId: 'hm-pythons-5ecff',
  storageBucket: 'hm-pythons-5ecff.firebasestorage.app',
  messagingSenderId: '883526808218',
  appId: '1:883526808218:web:72d5b49e4dd9296e222523'
};

// Photos go to the existing HM Cloudinary account, in their own folder.
export const CLOUDINARY = { cloud: 'dzfnc1h7k', preset: 'hm_pythons', folder: 'habitat' };

export function habitatApp(name = 'habitat-public') {
  return getApps().find(app => app.name === name) || initializeApp(FIREBASE_CONFIG, name);
}

export function db(app) { return getFirestore(app); }

// ---------- public reads ----------
export async function loadSettings(database) {
  const snap = await getDoc(doc(database, COL.settings, 'site'));
  return mergeSettings(snap.exists() ? snap.data() : {});
}
export async function loadPublicAnimals(database) {
  const snap = await getDocs(query(collection(database, COL.animals), where('web', '==', true)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .filter(a => a.status === 'avail' || a.status === 'res')
    .sort((a, b) => String(b.arrive || '').localeCompare(String(a.arrive || '')) || String(b.code).localeCompare(String(a.code)));
}

// 飼育用品（T-0068）：只讀「在前台顯示」的用品。查詢一定要帶 web == true，規則才會放行。
export async function loadPublicSupplies(database) {
  const snap = await getDocs(query(collection(database, COL.supplies), where('web', '==', true)));
  return publicSupplies(snap.docs.map(d => ({ id: d.id, ...d.data() })));
}

// ---------- 店家登入（T-0070） ----------
// 登入的 Google 帳號有開通（habitat_dealers 有這個信箱）才回傳 { name }，沒開通回傳 null。
// 規則還沒發布或網路有問題時會丟出錯誤，前台就顯示「暫時不能用」。
export async function loadDealer(database, email) {
  const id = normEmail(email);
  if (!id) return null;
  const snap = await getDoc(doc(database, COL.dealers, id));
  return snap.exists() ? { name: String(snap.data().name || '') } : null;
}
// 店家價目表：只有開通的店家讀得到。每一列都重新整理欄位，不直接相信存進來的格式。
export async function loadWholesale(database) {
  const snap = await getDoc(doc(database, COL.wholesale, 'list'));
  const rows = snap.exists() && Array.isArray(snap.data().rows) ? snap.data().rows : [];
  return sortWholesale(rows.filter(r => r && typeof r === 'object' && r.code).map(r => wholesaleRow(r, r.price)));
}

// ---------- public form: dealer application ----------
// Anyone may create one pending application (see habitat_shops in firestore.rules.snippet).
// Nobody outside the admin can read it back, change it or delete it.
export function newShopId() {
  return 'SHOP-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();
}
export async function sendApplication(database, value) {
  const id = newShopId();
  await setDoc(doc(database, COL.shops, id), { ...value, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  return id;
}

// ---------- admin helpers ----------
export function watch(database, name, onData, onError) {
  return onSnapshot(collection(database, name), snap => onData(snap.docs.map(d => ({ id: d.id, ...d.data() }))), onError);
}
export function watchDoc(database, name, id, onData, onError) {
  return onSnapshot(doc(database, name, id), snap => onData(snap.exists() ? snap.data() : null), onError);
}
export async function getPrivate(database, id) {
  const snap = await getDoc(doc(database, COL.animalsPrivate, id));
  return snap.exists() ? snap.data() : {};
}
export function save(database, name, id, data) {
  return setDoc(doc(database, name, id), { ...data, updatedAt: serverTimestamp() }, { merge: true });
}
export function remove(database, name, id) { return deleteDoc(doc(database, name, id)); }

export async function uploadPhoto(file) {
  const form = new FormData();
  form.append('file', file);
  form.append('upload_preset', CLOUDINARY.preset);
  form.append('folder', CLOUDINARY.folder);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY.cloud}/image/upload`, { method: 'POST', body: form });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.secure_url) throw new Error(json.error?.message || '照片上傳失敗');
  return json.secure_url;
}

// ---------- offline preview examples (preview hosts only) ----------
// Each collection gets the made-up examples once, the first time it is empty in this browser.
export async function seedPreview(database) {
  if (!IS_PREVIEW) return;
  const { previewData } = await import('./preview-data.mjs');
  for (const [name, docs] of Object.entries(previewData())) {
    if (!(await getDocs(collection(database, name))).empty) continue;
    for (const [id, value] of Object.entries(docs)) await setDoc(doc(database, name, id), value);
  }
}
