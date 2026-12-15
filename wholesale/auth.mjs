// HM wholesale preview: reuse the existing admin Firebase Google sign-in.
// Authentication gate is not server authorization. Firestore rules must restrict wholesale_quotes_v1.
import {
  initializeApp, getAuth, GoogleAuthProvider, onAuthStateChanged,
  signInWithPopup, signOut
} from '../admin-modules/firebase-bridge.mjs';
import {
  connectWholesaleCloud, disconnectWholesaleCloud, saveWholesaleQuote,
  removeWholesaleQuote, importWholesaleQuotes
} from './cloud-store.mjs';

const ADMIN_EMAILS = new Set([
  'jim540888894@gmail.com',
  'neilchen03@gmail.com',
  'lin19880209@gmail.com',
  'huangxianen614@gmail.com',
  'a128434363@gmail.com'
]); // Matches admin-modules/catalog.mjs. Keep in sync when admins change.

const app = initializeApp({
  apiKey: 'AIzaSyAnH6a_WrFdVlSEWvW-jLq2cTQElrQ4po0',
  authDomain: 'hm-pythons-5ecff.firebaseapp.com',
  projectId: 'hm-pythons-5ecff',
  storageBucket: 'hm-pythons-5ecff.firebasestorage.app',
  messagingSenderId: '883526808218',
  appId: '1:883526808218:web:72d5b49e4dd9296e222523'
}, 'admin-app');
const auth = getAuth(app);
const provider = new GoogleAuthProvider();
const root = document.documentElement;
const signInButton = document.getElementById('hm-google-login');
const signOutButton = document.getElementById('hm-logout');
const status = document.getElementById('hm-auth-status');
const userLabel = document.getElementById('hm-auth-user');
let appStarted = false;
let rejectingUser = false;
let connectingUid = null;
let acceptedUid = null;
let requestId = 0;

function isLineBrowser() {
  const ua = (navigator.userAgent || '').toLowerCase();
  return ua.includes('line/') || ua.includes('liff');
}
function showGate(message, allowLogin = true) {
  requestId++;
  acceptedUid = null;
  connectingUid = null;
  window.__hmWholesaleCloud = null;
  disconnectWholesaleCloud();
  window.__hmWholesaleClear?.();
  root.classList.add('hm-auth-locked');
  status.textContent = message;
  signInButton.disabled = !allowLogin || isLineBrowser();
  signOutButton.disabled = true;
  userLabel.textContent = '';
  const dialog = document.getElementById('editDialog');
  if (dialog?.open) dialog.close();
}
async function unlock(user) {
  if (acceptedUid === user.uid && !root.classList.contains('hm-auth-locked')) return;
  if (connectingUid === user.uid) return;
  connectingUid = user.uid;
  const currentRequest = ++requestId;
  status.textContent = '正在讀取 HM Firebase 雲端報價…';
  signInButton.disabled = true;
  try {
    await connectWholesaleCloud(app, user, {
      onRecords: items => {
        if (currentRequest !== requestId) return;
        window.__hmWholesaleSetRecords?.(items);
      },
      onError: error => {
        console.error('[HM wholesale] Firestore realtime read failed', error);
        showGate('雲端同步中斷，無法安全讀取資料。請確認 Firestore 管理員規則已部署。', false);
      }
    });
    if (currentRequest !== requestId || auth.currentUser?.uid !== user.uid) {
      disconnectWholesaleCloud();
      return;
    }
    acceptedUid = user.uid;
    connectingUid = null;
    window.__hmWholesaleCloud = {
      save: saveWholesaleQuote, remove: removeWholesaleQuote, importMany: importWholesaleQuotes
    };
    root.classList.remove('hm-auth-locked');
    userLabel.textContent = user.displayName || user.email || '管理員';
    signOutButton.disabled = false;
    signInButton.disabled = false;
    if (!appStarted) {
      appStarted = true;
      window.__hmWholesaleBoot?.();
    }
  } catch (error) {
    if (currentRequest !== requestId) return;
    console.error('[HM wholesale] Firestore access unavailable', error);
    showGate('Google 登入成功，但 Firebase 報價集合無法讀取。請先部署僅限管理員的 Firestore 規則。', false);
  }
}
signInButton.addEventListener('click', async () => {
  if (isLineBrowser()) {
    showGate('LINE 內建瀏覽器不支援 Google 登入，請用 Chrome 或 Safari 開啟此網址。', false);
    return;
  }
  signInButton.disabled = true;
  status.textContent = '正在開啟 Google 登入…';
  try {
    await signInWithPopup(auth, provider);
  } catch (error) {
    console.error('[HM wholesale] Google sign in failed', error);
    showGate('Google 登入未完成，請重試或確認瀏覽器允許彈出式視窗。');
  }
});
signOutButton.addEventListener('click', async () => {
  showGate('正在登出…', false);
  try {
    await signOut(auth);
  } catch (error) {
    console.error('[HM wholesale] Sign out failed', error);
    showGate('登出失敗，請重新整理後確認帳號狀態。', false);
  }
});

if (isLineBrowser()) {
  showGate('請使用 Chrome 或 Safari 開啟，LINE 內建瀏覽器不支援 Google 登入。', false);
}

onAuthStateChanged(auth, async user => {
  if (user && user.emailVerified && ADMIN_EMAILS.has((user.email || '').toLowerCase())) {
    rejectingUser = false;
    void unlock(user);
  } else if (user) {
    showGate('此 Google 帳號沒有 HM 管理員權限，請改用原本的後台管理員帳號。', false);
    if (!rejectingUser) {
      rejectingUser = true;
      try {
        await signOut(auth);
      } catch (error) {
        console.error('[HM wholesale] Unauthorized sign out failed', error);
        showGate('此帳號無權限，請先到原 HM 後台登出。', false);
      }
    }
  } else {
    const denied = rejectingUser;
    rejectingUser = false;
    showGate(denied
      ? '此帳號無權限，請使用原本 HM 後台的 Google 管理員帳號登入。'
      : isLineBrowser()
        ? '請使用 Chrome 或 Safari 開啟，LINE 內建瀏覽器不支援 Google 登入。'
        : '請使用 HM.PYTHONS 原後台的 Google 管理員帳號登入。');
  }
}, error => {
  console.error('[HM wholesale] Auth initialization failed', error);
  showGate('無法驗證登入狀態，請重新整理或稍後重試。', false);
});
