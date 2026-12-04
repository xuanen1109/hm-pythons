import { IS_PREVIEW } from './environment.mjs';
let api;
if (IS_PREVIEW) {
  const { createOfflineSDK, previewFixtures } = await import('./offline-store.mjs');
  api = createOfflineSDK({ storage: globalThis.localStorage, key: 'hm-admin-preview-workspace-v3', fixtures: previewFixtures({ withSaleExample: true, withWorkspaceExamples: true }), lock: globalThis.navigator?.locks });
} else {
  const modules = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js')
  ]);
  api = Object.assign({}, ...modules);
}
export const { initializeApp, getApp, getApps, getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, getFirestore, collection, doc, addDoc, setDoc, updateDoc, deleteDoc, getDoc, getDocs, query, orderBy, where, onSnapshot, runTransaction, writeBatch, serverTimestamp } = api;
