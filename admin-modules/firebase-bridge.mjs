import * as firebaseApp from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import * as firebaseAuth from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import * as firebaseFirestore from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { IS_PREVIEW } from './environment.mjs';
import { createOfflineSDK, previewFixtures } from './offline-store.mjs';

// No top-level await: WebKit/Safari skips later module scripts that import a TLA module
// when more than one script on the page imports it (iPhone sale list stayed on 載入中).
const api = IS_PREVIEW
  ? createOfflineSDK({
      storage: globalThis.localStorage,
      key: 'hm-admin-preview-workspace-v3',
      fixtures: previewFixtures({ withSaleExample: true, withWorkspaceExamples: true }),
      lock: globalThis.navigator?.locks
    })
  : Object.assign({}, firebaseApp, firebaseAuth, firebaseFirestore);

export const {
  initializeApp,
  getApp,
  getApps,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  getFirestore,
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  query,
  orderBy,
  where,
  onSnapshot,
  runTransaction,
  writeBatch,
  serverTimestamp,
  deleteField
} = api;
