import * as reliabilitySDK from './firebase-bridge.mjs';
import { IS_PREVIEW } from './environment.mjs';
import { savePair, unlinkPair, updateTogether, runMarkdownRound, saveMarkdownSettings, saveQuickPrice, restoreOriginalPrices } from './reliability.mjs';
import { readSaleQuote, saveCatalogSale, saleMoney, effectiveSalePrice } from './sale-pricing.mjs';
import { AMOUNT_FIELDS, hasPublicAmounts, realCost, moveAmounts, saveAmounts, readAmounts, amountsText } from './private-amounts.mjs';
import { websiteStateToken, isWebsiteStateConflict } from './website-projection.mjs';
import { planEditConflict, resolveEditConflict, describeStateChanges, websiteStateChanges, parseWebsiteStateToken, formatStateValue } from './save-conflict.mjs';
import { askConfirm, showAlert, askChoices } from './ui-dialog.mjs';
import { withPrintBar } from './print-window.mjs';
import { copySnakeLink } from './share-link.mjs';
import { twTimeMs as auctionScheduleEndMs } from './tw-date.mjs'; // 沒寫時區的結標時間一律當台灣時間；「今天要處理」用同一套
import { initializeApp } from "./firebase-bridge.mjs";
import { getAuth, signInWithPopup, GoogleAuthProvider, signOut, onAuthStateChanged } from "./firebase-bridge.mjs";
import { getFirestore, collection, addDoc, getDocs, getDoc, doc, setDoc, updateDoc, deleteDoc, query, orderBy, runTransaction, serverTimestamp } from "./firebase-bridge.mjs";

console.log('[HM ADMIN] BG build 2026-08-14 18:34 | no breedingGroups collection | fallback enabled');
console.log('[HM ADMIN] BG-PARTNER3 loaded | partner fields are primary; group doc optional');
console.log('[HM ADMIN] HATCH-DEADFETUS build loaded');
console.log('[HM ADMIN] SOTA FEED controls v1 loaded');
console.log('[hatch] gene input suggestions disabled via textarea v2');
const ADMIN_EMAILS = ['jim540888894@gmail.com', 'neilchen03@gmail.com', 'lin19880209@gmail.com', 'huangxianen614@gmail.com',
  'a128434363@gmail.com']; // 在這裡新增管理員 email
const CLOUDINARY_CLOUD = 'dzfnc1h7k';
const CLOUDINARY_PRESET = 'hm_pythons';

const firebaseConfig = {
  apiKey: "AIzaSyAnH6a_WrFdVlSEWvW-jLq2cTQElrQ4po0",
  authDomain: "hm-pythons-5ecff.firebaseapp.com",
  projectId: "hm-pythons-5ecff",
  storageBucket: "hm-pythons-5ecff.firebasestorage.app",
  messagingSenderId: "883526808218",
  appId: "1:883526808218:web:72d5b49e4dd9296e222523"
};

const app = initializeApp(firebaseConfig, 'admin-app');
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();

let allSnakes = [];
let specialConfig = { enabled: false, year: 'all', quantity: 6, selectedSlots: [] }; // 舊資料相容，不再顯示
let autoMarkdownConfig = {
  enabled:false, intervalValue:7, intervalUnit:'days', quantity:3,
  minPct:5, maxPct:15, floorPrice:1000, onceOnly:true,
  nextRunAt:'', lastRunAt:'', history:[]
};
let autoMarkdownLoaded = false;
let autoMarkdownRunning = false;
let homeImageSettingsLoaded = false;
let currentFilter = 'all';
// 60×40 mm 標籤列印選取（僅個體，不含繁殖組）
const labelPrintIds = new Set();
const consignmentSnakeIds = new Set();
let editingId = null;
let statusExpectedState;
let newStatus = null;
let currentTags = [];

// Auth
onAuthStateChanged(auth, user => {
  if (user && (IS_PREVIEW || ADMIN_EMAILS.includes(user.email))) {
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('admin-ui').style.display = 'block';
    document.getElementById('user-name').textContent = user.displayName;
    loadSnakes();
  } else if (user) {
    signOut(auth);
    document.getElementById('access-denied').style.display = 'block';
  }
});

function isLineInAppBrowser() {
  const ua = navigator.userAgent || '';
  return /Line\//i.test(ua) || /\bLIFF\b/i.test(ua);
}

function updateLoginBrowserWarning() {
  const warning = document.getElementById('inapp-warning');
  const loginBtn = document.querySelector('#login-screen .google-btn');
  if (!warning || !loginBtn) return;

  if (isLineInAppBrowser()) {
    warning.style.display = 'block';
    loginBtn.style.display = 'none';
    const denied = document.getElementById('access-denied');
    if (denied) denied.style.display = 'none';
  } else {
    warning.style.display = 'none';
    loginBtn.style.display = 'flex';
  }
}

window.copyAdminUrl = async () => {
  const url = 'https://hmpython.netlify.app/admin.html';
  try {
    await navigator.clipboard.writeText(url);
    window.showToast?.('✅ 後台網址已複製');
  } catch (_) {
    window.prompt('請複製後台網址：', url);
  }
};

window.doLogin = async () => {
  if (isLineInAppBrowser()) {
    updateLoginBrowserWarning();
    return;
  }
  try {
    await signInWithPopup(auth, provider);
  } catch(e) {
    console.error(e);
    const denied = document.getElementById('access-denied');
    if (denied) {
      denied.textContent = '⚠️ 登入失敗，請重新整理後再試';
      denied.style.display = 'block';
    }
  }
};

document.addEventListener('DOMContentLoaded', updateLoginBrowserWarning);

window.doLogout = async () => {
  await signOut(auth);
  document.getElementById('login-screen').style.display = 'flex';
  document.getElementById('admin-ui').style.display = 'none';
  updateLoginBrowserWarning();
};


// Homepage feature image -------------------------------------------------------
const HOME_IMAGE_REF = doc(db, 'snakes', 'site_home_image');
const HOLIDAY_EFFECTS = ['snow', 'pumpkins', 'lanterns', 'blossoms', 'hearts', 'moon', 'confetti'];
let homeImageLoadRequest = 0;
let holidayPromotionSaving = false;

function setHomeImagePreview(url) {
  const img = document.getElementById('home-image-preview');
  const empty = document.getElementById('home-image-empty');
  const siteImg = document.getElementById('home-image-site-preview-img');
  const siteEmpty = document.getElementById('home-image-site-preview-empty');
  if (!img || !empty) return;

  if (url) {
    img.src = url;
    img.style.display = 'block';
    empty.style.display = 'none';
    if (siteImg) {
      siteImg.src = url;
      siteImg.style.display = 'block';
    }
    if (siteEmpty) siteEmpty.style.display = 'none';
  } else {
    img.removeAttribute('src');
    img.style.display = 'none';
    empty.style.display = 'block';
    if (siteImg) {
      siteImg.removeAttribute('src');
      siteImg.style.display = 'none';
    }
    if (siteEmpty) siteEmpty.style.display = 'inline';
  }
}

window.previewHomeImageFromUrl = () => {
  const url = document.getElementById('home-image-url')?.value.trim() || '';
  setHomeImagePreview(url);
};

function holidayImageUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch (_) {
    return '';
  }
}

window.previewHolidayImage = () => {
  const url = holidayImageUrl(document.getElementById('holiday-image-url').value.trim());
  const img = document.getElementById('holiday-image-preview');
  if (url) img.src = url;
  else img.removeAttribute('src');
  img.style.display = url ? 'block' : 'none';
};

window.clearHolidayImage = () => {
  document.getElementById('holiday-image-url').value = '';
  document.getElementById('holiday-image-upload-status').style.display = 'none';
  window.previewHolidayImage();
};

function holidayTimeInput(timestamp) {
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return '';
  // datetime-local 顯示台灣時間，即使管理員的裝置使用其他時區。
  const taipeiTime = new Date(timestamp + 8 * 60 * 60 * 1000);
  return Number.isFinite(taipeiTime.getTime()) ? taipeiTime.toISOString().slice(0,16) : '';
}

function showHolidayPromotionStatus(promotion) {
  const now = Date.now();
  let status = '節慶活動未啟用';
  if (promotion.enabled && promotion.startsAt > 0 && promotion.endsAt > promotion.startsAt) {
    if (promotion.endsAt <= now) status = '節慶活動已結束';
    else status = promotion.startsAt <= now ? '節慶活動進行中' : '節慶活動已排程';
  }
  document.getElementById('holiday-settings-status').textContent = status;
}

function fillHolidayPromotionForm(promotion) {
  document.getElementById('holiday-enabled').checked = promotion.enabled === true;
  document.getElementById('holiday-title').value = String(promotion.title || '');
  document.getElementById('holiday-effect').value = HOLIDAY_EFFECTS.includes(promotion.effect) ? promotion.effect : '';
  document.getElementById('holiday-image-url').value = String(promotion.imageUrl || '');
  document.getElementById('holiday-start').value = holidayTimeInput(promotion.startsAt);
  document.getElementById('holiday-end').value = holidayTimeInput(promotion.endsAt);
  document.getElementById('holiday-discount').value = Number.isInteger(promotion.discountPct) ? promotion.discountPct : 0;
  window.previewHolidayImage();
  showHolidayPromotionStatus(promotion);
}

window.loadHomeImageSettings = async function() {
  if (holidayPromotionSaving) return;
  const request = ++homeImageLoadRequest;
  const fields = document.getElementById('holiday-settings-fields');
  const status = document.getElementById('holiday-settings-status');
  fields.disabled = true;
  status.textContent = '載入節慶設定中…';
  try {
    const snap = await getDoc(HOME_IMAGE_REF);
    if (request !== homeImageLoadRequest) return;
    const data = snap.exists() ? snap.data() : {};
    const url = String(data?.imageUrl || '');
    const input = document.getElementById('home-image-url');
    if (input) input.value = url;
    setHomeImagePreview(url);
    fillHolidayPromotionForm(data?.holidayPromotion || {});
    fields.disabled = false;
    homeImageSettingsLoaded = true;
  } catch (e) {
    if (request !== homeImageLoadRequest) return;
    status.textContent = '設定載入失敗，請重新開啟「首頁圖片與節慶」。';
    console.error('[homeImage] load failed', e);
    window.showToast?.('❌ 首頁圖片設定載入失敗');
  }
};

window.saveHolidayPromotion = async function() {
  const fields = document.getElementById('holiday-settings-fields');
  if (fields.disabled || holidayPromotionSaving) return;
  const btn = document.getElementById('holiday-settings-save');
  const enabled = document.getElementById('holiday-enabled').checked;
  const title = document.getElementById('holiday-title').value.trim();
  const effectInput = document.getElementById('holiday-effect').value;
  const effect = HOLIDAY_EFFECTS.includes(effectInput) ? effectInput : '';
  const imageInput = document.getElementById('holiday-image-url').value.trim();
  const imageUrl = holidayImageUrl(imageInput);
  const startInput = document.getElementById('holiday-start').value;
  const endInput = document.getElementById('holiday-end').value;
  const startsAt = startInput ? auctionScheduleEndMs(startInput) : 0;
  const endsAt = endInput ? auctionScheduleEndMs(endInput) : 0;
  const discountInput = document.getElementById('holiday-discount');
  const discountPct = Number(discountInput.value);

  if (imageInput && !imageUrl) {
    window.showToast?.('❌ 請輸入有效的 HTTPS 圖片網址');
    return;
  }
  if (discountInput.validity.badInput || !Number.isInteger(discountPct) || discountPct < 0 || discountPct > 99) {
    window.showToast?.('❌ 折扣請輸入 0 至 99 的整數');
    return;
  }
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || (enabled && !(startsAt > 0 && endsAt > startsAt))) {
    window.showToast?.('❌ 請填寫有效的活動開始與結束時間，結束時間須晚於開始時間');
    return;
  }
  if (enabled && !effect && !imageUrl && discountPct === 0) {
    window.showToast?.('❌ 請設定節慶特效、背景或折扣，再啟用活動');
    return;
  }

  holidayPromotionSaving = true;
  fields.disabled = true;
  btn.textContent = '儲存中…';
  try {
    const holidayPromotion = { enabled, title, imageUrl, startsAt, endsAt, discountPct, effect };
    await setDoc(HOME_IMAGE_REF, {
      itemType:'site_home_image',
      holidayPromotion,
      updatedAt:serverTimestamp()
    }, {merge:true});
    showHolidayPromotionStatus(holidayPromotion);
    window.showToast?.('✅ 節慶設定已儲存');
  } catch (e) {
    console.error('[holidayPromotion] save failed', e);
    window.showToast?.('❌ 儲存節慶設定失敗：' + e.message);
  } finally {
    holidayPromotionSaving = false;
    fields.disabled = false;
    btn.textContent = '儲存節慶設定';
  }
};


let homeCropImage = null;
let homeCropObjectUrl = '';
let homeCropTarget = 'home';
let homeCropState = {x:0,y:0,zoom:1,baseScale:1,ratio:16/9};
let homeCropDragging = false;
let homeCropLast = {x:0,y:0};

function homeCropStageSize() {
  const stage = document.getElementById('home-crop-stage');
  const ratio = homeCropState.ratio || (16/9);
  const w = Math.max(320, stage?.clientWidth || 720);
  return {w, h:w/ratio};
}

function homeCropFitScale(img, w, h) {
  return Math.max(w / img.naturalWidth, h / img.naturalHeight);
}

function homeCropClamp() {
  if (!homeCropImage) return;
  const {w,h} = homeCropStageSize();
  const scale = homeCropState.baseScale * homeCropState.zoom;
  const iw = homeCropImage.naturalWidth * scale;
  const ih = homeCropImage.naturalHeight * scale;
  const minX = Math.min(0, w - iw);
  const minY = Math.min(0, h - ih);
  homeCropState.x = Math.min(0, Math.max(minX, homeCropState.x));
  homeCropState.y = Math.min(0, Math.max(minY, homeCropState.y));
}

function drawHomeCrop() {
  if (!homeCropImage) return;
  const canvas = document.getElementById('home-crop-canvas');
  const result = document.getElementById('home-crop-result-canvas');
  if (!canvas || !result) return;

  const {w,h} = homeCropStageSize();
  canvas.width = Math.round(w * devicePixelRatio);
  canvas.height = Math.round(h * devicePixelRatio);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(devicePixelRatio,0,0,devicePixelRatio,0,0);
  ctx.clearRect(0,0,w,h);

  homeCropClamp();
  const scale = homeCropState.baseScale * homeCropState.zoom;
  ctx.drawImage(
    homeCropImage,
    homeCropState.x,
    homeCropState.y,
    homeCropImage.naturalWidth * scale,
    homeCropImage.naturalHeight * scale
  );

  // live output preview at moderate resolution
  const previewW = 960;
  const previewH = Math.max(1, Math.round(previewW / homeCropState.ratio));
  result.width = previewW;
  result.height = previewH;
  const rctx = result.getContext('2d');
  rctx.clearRect(0,0,previewW,previewH);

  const sx = (-homeCropState.x) / scale;
  const sy = (-homeCropState.y) / scale;
  const sw = w / scale;
  const sh = h / scale;
  rctx.drawImage(homeCropImage, sx, sy, sw, sh, 0, 0, previewW, previewH);

  const stage = document.getElementById('home-crop-stage');
  const preview = document.getElementById('home-crop-result-preview');
  if (stage) stage.style.aspectRatio = String(homeCropState.ratio);
  if (preview) preview.style.aspectRatio = String(homeCropState.ratio);
}

function resetHomeCropState() {
  if (!homeCropImage) return;
  const {w,h} = homeCropStageSize();
  homeCropState.baseScale = homeCropFitScale(homeCropImage,w,h);
  homeCropState.zoom = 1;
  const scale = homeCropState.baseScale;
  homeCropState.x = (w - homeCropImage.naturalWidth*scale)/2;
  homeCropState.y = (h - homeCropImage.naturalHeight*scale)/2;
  const zoom = document.getElementById('home-crop-zoom');
  if (zoom) zoom.value = '1';
  const label = document.getElementById('home-crop-zoom-label');
  if (label) label.textContent = '100%';
  drawHomeCrop();
}

window.openHomeImageCropper = function(input, target='home') {
  const file = input?.files?.[0];
  if (!file) return;

  if (homeCropObjectUrl) URL.revokeObjectURL(homeCropObjectUrl);
  const objectUrl = URL.createObjectURL(file);
  homeCropObjectUrl = objectUrl;

  const img = new Image();
  img.onload = () => {
    if (homeCropObjectUrl !== objectUrl) return;
    homeCropImage = img;
    homeCropTarget = target;
    homeCropState.ratio = Number(document.getElementById('home-crop-ratio')?.value || (16/9));
    document.getElementById('home-crop-title').textContent = target === 'holiday' ? '✂️ 裁切節慶背景' : '✂️ 裁切首頁圖片';
    document.getElementById('home-crop-overlay')?.classList.add('show');
    requestAnimationFrame(resetHomeCropState);
  };
  img.onerror = () => {
    if (homeCropObjectUrl === objectUrl) window.showToast?.('❌ 無法讀取這張圖片');
  };
  img.src = objectUrl;

  input.value = '';
};

window.closeHomeCropper = function() {
  document.getElementById('home-crop-overlay')?.classList.remove('show');
};

window.homeCropRatioChanged = function() {
  homeCropState.ratio = Number(document.getElementById('home-crop-ratio')?.value || (16/9));
  requestAnimationFrame(resetHomeCropState);
};

window.homeCropZoomChanged = function() {
  if (!homeCropImage) return;
  const oldZoom = homeCropState.zoom;
  const newZoom = Number(document.getElementById('home-crop-zoom')?.value || 1);
  const {w,h} = homeCropStageSize();

  // zoom around crop-frame center
  const oldScale = homeCropState.baseScale * oldZoom;
  const imageCenterX = (w/2 - homeCropState.x) / oldScale;
  const imageCenterY = (h/2 - homeCropState.y) / oldScale;

  homeCropState.zoom = newZoom;
  const newScale = homeCropState.baseScale * newZoom;
  homeCropState.x = w/2 - imageCenterX*newScale;
  homeCropState.y = h/2 - imageCenterY*newScale;

  const label = document.getElementById('home-crop-zoom-label');
  if (label) label.textContent = `${Math.round(newZoom*100)}%`;
  drawHomeCrop();
};

window.resetHomeCrop = function() {
  resetHomeCropState();
};

(function installHomeCropDrag(){
  document.addEventListener('pointerdown', e => {
    const stage = e.target?.closest?.('#home-crop-stage');
    if (!stage || !homeCropImage) return;
    homeCropDragging = true;
    homeCropLast = {x:e.clientX,y:e.clientY};
    stage.setPointerCapture?.(e.pointerId);
    stage.style.cursor = 'grabbing';
  });
  document.addEventListener('pointermove', e => {
    if (!homeCropDragging || !homeCropImage) return;
    const dx = e.clientX - homeCropLast.x;
    const dy = e.clientY - homeCropLast.y;
    homeCropLast = {x:e.clientX,y:e.clientY};
    homeCropState.x += dx;
    homeCropState.y += dy;
    drawHomeCrop();
  });
  document.addEventListener('pointerup', e => {
    if (!homeCropDragging) return;
    homeCropDragging = false;
    const stage = document.getElementById('home-crop-stage');
    if (stage) stage.style.cursor = 'grab';
  });
  window.addEventListener('resize', () => {
    if (document.getElementById('home-crop-overlay')?.classList.contains('show') && homeCropImage) {
      resetHomeCropState();
    }
  });
})();

async function homeCropBlob() {
  if (!homeCropImage) throw new Error('沒有可裁切的圖片');
  const outputW = Math.max(800, Number(document.getElementById('home-crop-width')?.value || 1920));
  const outputH = Math.max(1, Math.round(outputW / homeCropState.ratio));
  const {w,h} = homeCropStageSize();
  const scale = homeCropState.baseScale * homeCropState.zoom;

  const sx = (-homeCropState.x) / scale;
  const sy = (-homeCropState.y) / scale;
  const sw = w / scale;
  const sh = h / scale;

  const canvas = document.createElement('canvas');
  canvas.width = outputW;
  canvas.height = outputH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(homeCropImage, sx, sy, sw, sh, 0, 0, outputW, outputH);

  return await new Promise((resolve,reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('圖片裁切失敗')), 'image/jpeg', 0.92);
  });
}

window.uploadCroppedHomeImage = async function() {
  const holiday = homeCropTarget === 'holiday';
  const activeObjectUrl = homeCropObjectUrl;
  const status = document.getElementById(holiday ? 'holiday-image-upload-status' : 'home-image-upload-status');
  const btn = document.getElementById('home-crop-upload-btn');
  if (status) {
    status.style.display = 'block';
    status.textContent = '裁切並上傳中...';
  }
  if (btn) {
    btn.disabled = true;
    btn.textContent = '上傳中...';
  }

  try {
    const blob = await homeCropBlob();
    const formData = new FormData();
    formData.append('file', blob, holiday ? 'hm-holiday-cropped.jpg' : 'hm-home-cropped.jpg');
    formData.append('upload_preset', CLOUDINARY_PRESET);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/image/upload`, {
      method:'POST',
      body:formData
    });
    const data = await res.json();
    if (!res.ok || !data.secure_url) throw new Error(data?.error?.message || 'Cloudinary 上傳失敗');

    const url = data.secure_url;
    const urlInput = document.getElementById(holiday ? 'holiday-image-url' : 'home-image-url');
    if (urlInput) urlInput.value = url;
    if (holiday) window.previewHolidayImage();
    else setHomeImagePreview(url);
    if (homeCropObjectUrl === activeObjectUrl) closeHomeCropper();
    if (status) status.textContent = '✅ 裁切圖片已上傳，請按「' + (holiday ? '儲存節慶設定' : '儲存首頁圖片') + '」套用到前台';
    window.showToast?.('✅ 裁切圖片已上傳');
  } catch (e) {
    console.error('[homeCrop] upload failed', e);
    if (status) status.textContent = '❌ 裁切／上傳失敗：' + e.message;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '✅ 使用裁切結果並上傳';
    }
  }
};

window.clearHomeFeatureImage = function() {
  const input = document.getElementById('home-image-url');
  if (input) input.value = '';
  setHomeImagePreview('');
};

window.saveHomeImageSettings = async function() {
  const btn = document.getElementById('home-image-save-btn');
  const imageUrl = document.getElementById('home-image-url')?.value.trim() || '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '儲存中...';
  }

  try {
    await setDoc(HOME_IMAGE_REF, {
      itemType:'site_home_image',
      imageUrl,
      updatedAt:serverTimestamp()
    }, {merge:true});
    window.showToast?.(imageUrl ? '✅ 首頁圖片已更新' : '✅ 首頁圖片已清除');
  } catch (e) {
    console.error('[homeImage] save failed', e);
    window.showToast?.('❌ 儲存失敗：' + e.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '儲存首頁圖片';
    }
  }
};


// Load snakes
const BG_LOCAL_KEY = 'hm_breeding_groups_v2';

function bgLoadLocalPairs() {
  try {
    const rows = JSON.parse(localStorage.getItem(BG_LOCAL_KEY) || '[]');
    return Array.isArray(rows) ? rows : [];
  } catch (_) {
    return [];
  }
}

function bgSaveLocalPairs(rows) {
  localStorage.setItem(BG_LOCAL_KEY, JSON.stringify(rows));
}

function bgCloudDocId(maleId, femaleId) {
  const key = [String(maleId), String(femaleId)].sort().join('_').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `breeding_${key}`;
}

function bgPriceNumber(s) {
  const raw = String(s?.price ?? '').trim();
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, '');
  return digits ? Number(digits) : null;
}

function bgGroupPriceNumber(group) {
  const male = bgResolveSide(group, 'male');
  const female = bgResolveSide(group, 'female');
  const mp = bgPriceNumber(male);
  const fp = bgPriceNumber(female);
  return mp === null || fp === null ? null : mp + fp;
}

function bgGroupPriceText(group) {
  const total = bgGroupPriceNumber(group);
  return total === null ? '價格未填' : `NT$${total.toLocaleString('en-US')}`;
}

async function bgUpsertCloudPair(maleId, femaleId, oldGroup = null) {
  return savePair({ sdk: reliabilitySDK, db, maleId: String(maleId), femaleId: String(femaleId), groupId: bgCloudDocId(maleId, femaleId), oldGroup });
}

function snakeLocalUpsert(id, patch={}, options={}) {
  const sid=String(id||'');
  if(!sid) return;
  const idx=allSnakes.findIndex(s=>String(s.id)===sid);
  const next={id:sid,_docId:sid,...(idx>=0?allSnakes[idx]:{}),...patch};
  if(idx>=0) allSnakes.splice(idx,1,next);
  else if(options.prepend===false) allSnakes.push(next);
  else allSnakes.unshift(next);
  window.allSnakes=allSnakes;
  renderSnakes();
}

function snakeLocalPatch(id, patch={}) {
  const sid=String(id||'');
  const idx=allSnakes.findIndex(s=>String(s.id)===sid);
  if(idx<0) return;
  allSnakes[idx]={...allSnakes[idx],...patch};
  window.allSnakes=allSnakes;
  renderSnakes();
}

function snakeShowAllListNow(){
  currentFilter='all';
  document.querySelectorAll('[data-snake-filter]').forEach(b=>b.classList.remove('active'));
  const allBtn=document.querySelector('[data-snake-filter="all"]');
  if(allBtn) allBtn.classList.add('active');
  renderSnakes();
}

// T-0079：官網個體誰都讀得到。舊分頁或還原舊備份又把成本、成交價寫回來的話，打開後台就搬走
let amountsMoving = false;
async function moveLeftoverAmounts() {
  const ids = allSnakes.filter(hasPublicAmounts).map(s => String(s.id));
  if (!ids.length || amountsMoving) return;
  amountsMoving = true;
  try {
    const moved = await moveAmounts({ sdk: reliabilitySDK, db, ids });
    for (const s of allSnakes) if (ids.includes(String(s.id))) AMOUNT_FIELDS.forEach(key => delete s[key]);
    if (moved.length) window.showToast(`✅ 已把 ${moved.length} 隻的成本或成交價移到只有後台看得到的地方`);
  } catch (error) { console.warn('[amounts] move failed', error); }
  finally { amountsMoving = false; }
}

let SNAKES_LOAD_PROMISE = null;
let SNAKES_LAST_LOAD = 0;
const SNAKES_CACHE_MS = 15000;
let BG_LEGACY_SYNC_DONE = false;

async function loadSnakes(force=false) {
  if (!force && SNAKES_LAST_LOAD && (Date.now() - SNAKES_LAST_LOAD) < SNAKES_CACHE_MS && allSnakes.length) {
    return allSnakes;
  }
  if (SNAKES_LOAD_PROMISE) return SNAKES_LOAD_PROMISE;
  SNAKES_LOAD_PROMISE = (async () => {
  const snakeSnap = await getDocs(query(collection(db, 'snakes'), orderBy('createdAt', 'desc')));
  const rawItems = snakeSnap.docs.map(d => ({ id: d.id, _docId: d.id, ...d.data() }));


  const cloudGroups = rawItems
    .filter(x => x.itemType === 'breeding_group' && x.maleId && x.femaleId)
    .map(x => ({
      id: [String(x.maleId), String(x.femaleId)].sort().join('|'),
      maleId: x.maleId,
      femaleId: x.femaleId,
      _docId: x._docId,
      _storage: 'cloud'
    }));

  allSnakes = rawItems.filter(x =>
    x.itemType !== 'breeding_group' &&
    x.itemType !== 'special_config' &&
    x.itemType !== 'site_home_image' &&
    x.id !== 'special_config' &&
    x.id !== 'site_home_image'
  );
  window.allSnakes = allSnakes;
  moveLeftoverAmounts(); // 不等它，畫面先出來
  await maybeRunAutoMarkdown();

  // fallback：若舊版只留下公母個體上的 partner 欄位，也把它還原成繁殖組。
  const cloudKeys = new Set(cloudGroups.map(g => [String(g.maleId), String(g.femaleId)].sort().join('|')));
  allSnakes.forEach(s => {
    if (!s.breedingPartnerId) return;
    const partner = allSnakes.find(x => String(x.id) === String(s.breedingPartnerId));
    if (!partner) return;
    const role = s.breedingRole || (s.sex === 'M' ? 'male' : s.sex === 'F' ? 'female' : '');
    const maleId = role === 'female' ? partner.id : s.id;
    const femaleId = role === 'female' ? s.id : partner.id;
    const key = [String(maleId), String(femaleId)].sort().join('|');
    if (cloudKeys.has(key)) return;
    cloudGroups.push({
      id: key,
      maleId,
      femaleId,
      _docId: s.breedingGroupId || partner.breedingGroupId || bgCloudDocId(maleId, femaleId),
      _storage: 'cloud-field-fallback'
    });
    cloudKeys.add(key);
  });

  // 舊版 localStorage 配對會自動同步到 Firestore，讓 INDEX 也能讀到。
  const localRows = bgLoadLocalPairs()
    .filter(g => g?.maleId && g?.femaleId)
    .filter(g => allSnakes.some(s => String(s.id) === String(g.maleId)))
    .filter(g => allSnakes.some(s => String(s.id) === String(g.femaleId)));

  if (!BG_LEGACY_SYNC_DONE) {
    // Legacy pairs remain visible locally. Use the explicit save action to migrate.
    BG_LEGACY_SYNC_DONE = true;
  }

  const dedup = new Map();
  [...cloudGroups, ...localRows.map(g => ({ ...g, _storage: 'local' }))].forEach(g => {
    const id = [String(g.maleId), String(g.femaleId)].sort().join('|');
    const prev = dedup.get(id);
    if (!prev || g._storage === 'cloud') dedup.set(id, { ...g, id });
  });
  breedingGroups = [...dedup.values()];

  SNAKES_LAST_LOAD = Date.now();
  renderSnakes();
  if(document.getElementById('page-auction-schedule')?.classList.contains('active')) auctionScheduleRender();
  return allSnakes;
  })();
  try {
    return await SNAKES_LOAD_PROMISE;
  } finally {
    SNAKES_LOAD_PROMISE = null;
  }
}

// 給側欄／其他模組使用：短時間切換篩選直接用快取；需要最新資料的寫入流程會 force 重抓。
window.imRefreshAllIndividuals = async ({showAll=false,force=false}={}) => {
  if(showAll){
    currentFilter='all';
    document.querySelectorAll('[data-snake-filter]').forEach(b=>b.classList.remove('active'));
    document.querySelector('[data-snake-filter="all"]')?.classList.add('active');
    renderSnakes();
  }
  await loadSnakes(force);
};
window.loadSnakes = loadSnakes;

function renderSnakes() {
  window.imTodayRefresh?.(); // T-0078：個體有變，「今天要處理」跟著更新
  const grid = document.getElementById('snake-grid');
  const listTitle = document.getElementById('list-title');
  if (listTitle) {
    const titleMap = {
      all: '所有個體',
      ready: '準備上架',
      sale: '待售中',
      reserved: '保留中',
      auction: '競標中',
      sold: '已售出'
    };
    listTitle.textContent = titleMap[currentFilter] || '所有個體';
  }
  const statusOrder = { ready: 0, auction: 1, sale: 2, reserved: 3, sold: 4 };
  // 「所有個體」直接依銷售紀錄／官網鏡像同步，不再另外維護「已隱藏」狀態。
  const filtered = (
    currentFilter === 'all'
      ? [...allSnakes]
      : allSnakes.filter(s => s.status === currentFilter)
  ).sort((a, b) => (statusOrder[a.status] ?? 99) - (statusOrder[b.status] ?? 99));

  const groups = (currentFilter === 'all' && !bgSelectionMode) ? breedingGroups : [];

  const groupedIds = bgReferencedIds(bgSelectionEditingId);
  const visibleSnakes = (currentFilter === 'all' && !bgSelectionMode)
    ? filtered.filter(s => !groupedIds.has(String(s.id)))
    : filtered.filter(s => {
        // 選取模式：已屬於其他繁殖組的個體不可再重複加入
        if (!bgSelectionMode) return true;
        return !groupedIds.has(String(s.id));
      });

  if (bgSelectionMode) {
    document.getElementById('list-sub').textContent = `選取模式｜共 ${visibleSnakes.length} 隻可選個體`;
  } else if (currentFilter === 'all') {
    document.getElementById('list-sub').textContent =
      `共 ${visibleSnakes.length + groups.length} 個品項｜${allSnakes.length} 隻個體｜${groups.length} 組繁殖組`;
  } else {
    document.getElementById('list-sub').textContent = `共 ${filtered.length} 隻個體`;
  }

  if (visibleSnakes.length === 0 && groups.length === 0) {
    grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:48px;color:var(--muted);font-size:14px;">沒有個體</div>';
    return;
  }

  const groupCards = groups.map(g => {
    const male = bgResolveSide(g, 'male');
    const female = bgResolveSide(g, 'female');

    const makeView = (s, fallbackName) => {
      const year = String(s.birth || '').match(/(?:19|20)\d{2}/)?.[0] || '';
      return {
        imgUrl: s.imgUrl || '',
        name: `${year ? year + ' ' : ''}${s.nameZh || s.morph || fallbackName}`,
        code: s.code || '',
        tags: Array.isArray(s.tags) ? s.tags : []
      };
    };

    const maleView = makeView(male, '公蛇');
    const femaleView = makeView(female, '母蛇');
    const dataId = 'bg_' + String(g.id).replace(/[^a-zA-Z0-9_-]/g, '_');

    // encodeURIComponent 後放在 data-*，避免額外 script 標籤影響主程式。
    const maleData = encodeURIComponent(JSON.stringify(maleView)).replace(/'/g, '%27');
    const femaleData = encodeURIComponent(JSON.stringify(femaleView)).replace(/'/g, '%27');
    const maleTags = maleView.tags.map(t => `<span class="tag">${bgEsc(t)}</span>`).join('');

    return `
    <div
      class="snake-card breeding-group-card-switch"
      id="${dataId}"
      data-male="${maleData}"
      data-female="${femaleData}"
      style="position:relative;"
    >
      <div class="breeding-switch-wrap">
        <img
          loading="lazy" decoding="async"
          class="snake-card-img"
          id="${dataId}_img"
          src="${bgEsc(maleView.imgUrl)}"
          onerror="this.style.background='#111';"
        >
        <div class="breeding-group-badge">🧬 繁殖組</div>
        <div class="breeding-switcher">
          <button
            type="button"
            class="breeding-switch-btn active"
            id="${dataId}_male_btn"
            onclick="switchBreedingGroupCard('${dataId}','male')"
          >♂ 公</button>
          <button
            type="button"
            class="breeding-switch-btn"
            id="${dataId}_female_btn"
            onclick="switchBreedingGroupCard('${dataId}','female')"
          >♀ 母</button>
        </div>
      </div>

      <div class="snake-card-body">
        <div class="snake-card-name" id="${dataId}_name">${bgEsc(maleView.name)}</div>
        <div class="snake-card-code" id="${dataId}_code">${bgEsc(maleView.code)}</div>
        <div class="snake-card-tags" id="${dataId}_tags">${maleTags}</div>
        <div style="font-size:12px;color:var(--copper);font-weight:700;margin-top:10px;">繁殖組合價：${bgGroupPriceText(g)}</div>
        ${male.species === 'ball_python' && female.species === 'ball_python' ? `
        <label onclick="event.stopPropagation()" style="margin:10px 0 8px;padding:7px 9px;border:1px solid rgba(36,61,49,.22);border-radius:5px;background:${male.showOnSota === true && female.showOnSota === true && male.sotaAsBreedingGroup === true && female.sotaAsBreedingGroup === true ? '#edf7f0' : '#f5f5f5'};display:flex;align-items:center;gap:7px;font-size:11px;font-weight:700;color:${male.showOnSota === true && female.showOnSota === true && male.sotaAsBreedingGroup === true && female.sotaAsBreedingGroup === true ? '#243d31' : 'var(--muted)'};cursor:pointer;">
          <input type="checkbox" ${male.showOnSota === true && female.showOnSota === true && male.sotaAsBreedingGroup === true && female.sotaAsBreedingGroup === true ? 'checked' : ''} onchange="toggleSotaBreedingGroup('${g.id}', this.checked)" style="width:16px;height:16px;accent-color:#243d31;">
          SOTA｜繁殖組一起販售
        </label>` : ''}

        <div class="card-actions">
          <button class="action-btn" onclick="editBreedingGroupSelection('${g.id}')">編輯</button>
          <button class="action-btn danger" onclick="deleteBreedingGroup('${g.id}')">解除</button>
        </div>
      </div>
    </div>`;
  }).join('');

  const snakeCards = visibleSnakes.map(s => {
    const badgeClass = s.status === 'ready' ? 'status-ready' : ['sale','reserved'].includes(s.status) ? 'status-sale' : s.status === 'auction' ? 'status-auction' : 'status-sold';
    const badgeText = s.status === 'ready' ? '準備上架' : s.status === 'reserved' ? '保留中' : s.status === 'sale' ? '待售中' : s.status === 'auction' ? '競標中' : '已售出';
    const tags = (s.tags || []).map(t => `<span class="tag">${t}</span>`).join('');
    const selectedForGroup = bgSelectionIds.has(String(s.id));
    return `
    <div class="snake-card" style="position:relative;">
      ${!bgSelectionMode ? `
        <label onclick="event.stopPropagation()" style="position:absolute;left:10px;top:10px;z-index:8;background:rgba(255,255,255,.96);border:1px solid rgba(59,26,16,.18);border-radius:6px;padding:6px 8px;display:flex;align-items:center;gap:6px;font-size:11px;font-weight:700;color:var(--brown);cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.12);">
          <input type="checkbox" ${labelPrintIds.has(String(s.id)) ? 'checked' : ''} onchange="toggleLabelPrintSnake('${s.id}', this.checked)" style="width:17px;height:17px;accent-color:var(--copper);">
          貼紙
        </label>` : ''}
      ${!bgSelectionMode && currentFilter === 'sale' ? `
        <label onclick="event.stopPropagation()" style="position:absolute;left:10px;top:52px;z-index:8;background:rgba(247,251,247,.97);border:1px solid rgba(42,107,58,.28);border-radius:6px;padding:6px 8px;display:flex;align-items:center;gap:6px;font-size:11px;font-weight:700;color:#2a6b3a;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.10);">
          <input type="checkbox" ${consignmentSnakeIds.has(String(s.id)) ? 'checked' : ''} onchange="toggleConsignmentSnake('${s.id}', this.checked)" style="width:17px;height:17px;accent-color:#2a6b3a;">
          寄賣
        </label>` : ''}
      ${bgSelectionMode ? `
        <label onclick="event.stopPropagation()" style="position:absolute;left:10px;top:10px;z-index:8;background:rgba(255,255,255,.94);border:1px solid rgba(59,26,16,.18);border-radius:6px;padding:6px 8px;display:flex;align-items:center;gap:6px;font-size:11px;font-weight:700;color:var(--brown);cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.12);">
          <input type="checkbox" ${selectedForGroup ? 'checked' : ''} onchange="toggleBreedingGroupSnake('${s.id}', this.checked)" style="width:17px;height:17px;accent-color:var(--copper);">
          ${bgSnakeSex(s)==='M'?'♂ 公':bgSnakeSex(s)==='F'?'♀ 母':'性別未填'}
        </label>` : ''}
      <img loading="lazy" decoding="async" class="snake-card-img ${s.status === 'sold' ? 'sold' : ''}" src="${s.imgUrl}" onerror="this.style.background='#eee';this.style.height='200px'">
      <div class="status-badge ${badgeClass}">${badgeText}</div>
      <div class="snake-card-body">
        <div class="snake-card-name">${(() => { const m = String(s.birth || '').match(/(?:19|20)\d{2}/); return m ? m[0] + ' ' : ''; })()}${s.nameZh || ''}</div>
        <div class="snake-card-code">${s.code || ''}</div>
        ${s.status === 'sale' ? `<div class="snake-card-code">性別 ${SNAKE_SEX_LABELS[normalizeSnakeSex(s)]}</div>` : ''}
        ${s.showOnSota === true && s.species === 'ball_python' ? '<div style="display:inline-block;margin:6px 0 2px;padding:3px 7px;border-radius:3px;background:#243d31;color:#dff3e8;font-size:9px;font-weight:700;letter-spacing:1px;">SOTA</div>' : ''}
        <div class="snake-card-tags">${tags}</div>
        <button class="action-btn" type="button" onclick="openQuickPrice('${s.id}')" style="width:100%;text-align:left;margin-top:8px;padding:9px">售價：${saleMoney(s.price) === null ? '未設定' : 'NT$' + saleMoney(s.price).toLocaleString()}${saleMoney(s.specialPrice) !== null && saleMoney(s.specialPrice) !== saleMoney(s.price) ? '　特價：NT$' + saleMoney(s.specialPrice).toLocaleString() : ''}　✎</button>
        ${s.autoMarkdownExcluded === true ? '<div class="snake-card-code">已排除自動降價</div>' : ''}
        ${s.species === 'ball_python' ? `
        <label onclick="event.stopPropagation()" style="margin:8px 0;padding:7px 9px;border:1px solid rgba(36,61,49,.22);border-radius:5px;background:${s.showOnSota === true ? '#edf7f0' : '#f5f5f5'};display:flex;align-items:center;gap:7px;font-size:11px;font-weight:700;color:${s.showOnSota === true ? '#243d31' : 'var(--muted)'};cursor:pointer;">
          <input type="checkbox" ${s.showOnSota === true ? 'checked' : ''} onchange="toggleSotaSnake('${s.id}', this.checked)" style="width:16px;height:16px;accent-color:#243d31;">
          顯示於 SOTA
        </label>` : ''}
        <div class="card-actions">
          <button class="action-btn" onclick="openEditModal('${s.id}')">編輯</button>
          <button class="action-btn" onclick="openStatusModal('${s.id}', '${(s.nameZh||'').replace(/'/g,'&apos;')}', '${s.status}')">狀態</button>
          <button class="action-btn" onclick="openPostModal('${s.id}')" style="color:var(--copper);border-color:rgba(181,115,58,0.4)">📢 貼文</button>
          <button class="action-btn" onclick="copySnakeShareLink('${s.id}')">🔗 複製連結</button>
        </div>
      </div>
    </div>`;
  }).join('');

  grid.innerHTML = groupCards + snakeCards;
  bgUpdateSelectionBar();
  updateLabelPrintCount();
  updateConsignmentSelectCount();
}

function updateLabelPrintCount() {
  // 清掉已不存在的個體 id，避免刪除個體後還留在選取集合。
  const validIds = new Set(allSnakes.map(s => String(s.id)));
  [...labelPrintIds].forEach(id => { if (!validIds.has(String(id))) labelPrintIds.delete(id); });
  const countEl = document.getElementById('label-print-count');
  if (countEl) countEl.textContent = String(labelPrintIds.size);
}

window.copySnakeShareLink = id => copySnakeLink(allSnakes.find(s => String(s.id) === String(id)));

window.toggleLabelPrintSnake = (id, checked) => {
  if (checked) labelPrintIds.add(String(id));
  else labelPrintIds.delete(String(id));
  updateLabelPrintCount();
};

function updateConsignmentSelectCount() {
  const validSaleIds = new Set(allSnakes.filter(s => s.status === 'sale').map(s => String(s.id)));
  [...consignmentSnakeIds].forEach(id => { if (!validSaleIds.has(String(id))) consignmentSnakeIds.delete(id); });
  const el = document.getElementById('consignment-select-count');
  if (el) el.textContent = String(consignmentSnakeIds.size);
}

window.toggleConsignmentSnake = (id, checked) => {
  if (checked) consignmentSnakeIds.add(String(id));
  else consignmentSnakeIds.delete(String(id));
  updateConsignmentSelectCount();
};

window.getSelectedConsignmentSaleSnakes = () =>
  allSnakes.filter(s => s.status === 'sale' && consignmentSnakeIds.has(String(s.id)));

window.clearSelectedConsignmentSaleSnakes = () => {
  consignmentSnakeIds.clear();
  updateConsignmentSelectCount();
  renderSnakes();
};

function labelEsc(v) {
  return String(v ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

window.printSelectedLabels = () => {
  const selected = allSnakes.filter(s => labelPrintIds.has(String(s.id)));
  if (!selected.length) {
    showToast('請先勾選要列印貼紙的個體');
    return;
  }

  const sexText = s => {
    const raw = String(s?.sex || s?.gender || '').trim().toUpperCase();
    return raw === 'M' ? '公' : raw === 'F' ? '母' : '未填';
  };
  const labels = selected.map(s => {
    const name = (String(s?.nameZh || '').trim() || String(s?.nameEn || '').trim()).replace(/[（(]\s*(?:公|母|男生|女生|Male|Female|M|F)\s*[）)]\s*$/i, '').trim();
    const code = String(s?.code || '').trim();
    const price = effectiveSalePrice(s);
    const priceText = price === null ? '價格未填' : `NT$${price.toLocaleString('zh-TW')}`;
    return `<section class="label">
      <div class="code">${labelEsc(code || '—')}</div>
      <div class="zh">${labelEsc(name || '名稱未填')}</div>
      <div class="meta"><span>${labelEsc(sexText(s))}</span><strong>${labelEsc(priceText)}</strong></div>
    </section>`;
  }).join('');

  const w = window.open('', '_blank');
  if (!w) {
    showToast('瀏覽器阻擋了列印視窗，請允許彈出視窗');
    return;
  }
  w.document.open();
  w.document.write(withPrintBar(`<!doctype html><html lang="zh-TW"><head><meta charset="utf-8"><title>60×40 mm 個體貼紙</title><style>
    @page { size: 60mm 40mm; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin:0; padding:0; font-family: Arial, "Noto Sans TC", sans-serif; color:#111; background:#fff; }
    .label { width:60mm; height:40mm; padding:3mm 4mm; page-break-after:always; break-after:page; display:flex; flex-direction:column; }
    .label:last-child { page-break-after:auto; break-after:auto; }
    .code { font-size:10pt; font-weight:700; line-height:1.15; white-space:nowrap; }
    .zh { font-size:14pt; font-weight:800; line-height:1.15; flex:1; min-height:0; margin:1.5mm 0; overflow-wrap:anywhere; }
    .meta { font-size:10pt; font-weight:700; border-top:.25mm solid #222; padding-top:1.5mm; display:flex; justify-content:space-between; align-items:baseline; gap:2mm; }
    .meta strong { font-size:12pt; white-space:nowrap; }
    @media screen { body { background:#ddd; } .label { margin:8px auto; background:white; box-shadow:0 1px 6px rgba(0,0,0,.18); } }
    @media print { body { background:white; } }
  </style></head><body>${labels}<script>window.onload=async()=>{if(document.fonts)await document.fonts.ready;document.querySelectorAll('.zh').forEach(el=>{let size=14;while((el.scrollHeight>el.clientHeight||el.scrollWidth>el.clientWidth)&&size>3){size-=0.25;el.style.fontSize=size+'pt';}});setTimeout(()=>window.print(),150)}<\/script></body></html>`));
  w.document.close();
};

window.switchBreedingGroupCard = (cardId, side) => {
  const card = document.getElementById(cardId);
  if (!card) return;

  const raw = side === 'female' ? card.dataset.female : card.dataset.male;
  if (!raw) return;

  let view;
  try {
    view = JSON.parse(decodeURIComponent(raw));
  } catch (e) {
    console.error('[breedingGroups] display switch parse error', e);
    return;
  }

  const img = document.getElementById(cardId + '_img');
  const name = document.getElementById(cardId + '_name');
  const code = document.getElementById(cardId + '_code');
  const tags = document.getElementById(cardId + '_tags');
  const maleBtn = document.getElementById(cardId + '_male_btn');
  const femaleBtn = document.getElementById(cardId + '_female_btn');

  if (img) img.src = view.imgUrl || '';
  if (name) name.textContent = view.name || '';
  if (code) code.textContent = view.code || '';

  if (tags) {
    tags.innerHTML = '';
    (view.tags || []).forEach(tagText => {
      const span = document.createElement('span');
      span.className = 'tag';
      span.textContent = tagText;
      tags.appendChild(span);
    });
  }

  maleBtn?.classList.toggle('active', side === 'male');
  femaleBtn?.classList.toggle('active', side === 'female');
};

window.filterSnakes = filter => {
  currentFilter = filter;
  if (filter !== 'all' && bgSelectionMode) cancelBreedingGroupSelection();
  else renderSnakes();
};

// 一鍵複製所有「待售中」個體：年份｜物種｜基因｜性別
function buildSaleExportEntries() {
  const speciesMap = {
    ball_python:'球蟒', boa:'紅尾蚺', leopard_gecko:'豹紋守宮',
    corn_snake:'玉米蛇', king_snake:'王蛇', other:'其他'
  };
  const getYear = s => {
    const m = String(s?.birth || '').match(/(?:19|20)\d{2}/);
    return m ? Number(m[0]) : null;
  };
  const getSpecies = s => speciesMap[s?.species] || s?.speciesRaw || s?.species || '物種未填';
  const getPriceNumber = (s, key='price') => {
    const raw = String(s?.[key] ?? '').trim();
    if (!raw) return null;
    const digits = raw.replace(/[^0-9]/g, '');
    return digits ? Number(digits) : null;
  };
  const getExportPriceText = s => {
    const base = getPriceNumber(s, 'price');
    const special = getPriceNumber(s, 'specialPrice');

    if (base === null && special === null) return '價格未填';
    if (base === null) return `特價 NT$${special.toLocaleString('en-US')}`;
    if (special !== null && special < base) {
      return `原價 NT$${base.toLocaleString('en-US')} → 特價 NT$${special.toLocaleString('en-US')}`;
    }
    return `NT$${base.toLocaleString('en-US')}`;
  };
  // 待售文字匯出：名稱以後台「中文名稱 nameZh」為準，不再優先讀色型標籤 morph。
  // 因匯出格式後方會另外附上性別，這裡只去除中文名稱末尾重複的（公）／（母）。
  const getGene = s => {
    let n = String(s?.nameZh || '').trim();
    if (n) {
      n = n.replace(/[（(]\s*(?:公|母|男生|女生|Male|Female|M|F)\s*[）)]\s*$/i, '').trim();
      if (n) return n;
    }
    // 舊資料若尚未填中文名稱，才保留舊欄位作相容 fallback。
    if (s?.morph && String(s.morph).trim()) return String(s.morph).trim();
    return (Array.isArray(s?.tags) ? s.tags.join(' ') : '') || '中文名稱未填';
  };
  const getSex = s => SNAKE_SEX_LABELS[normalizeSnakeSex(s)];

  const activeGroups = breedingGroups.map(g => {
    const male = bgResolveSide(g, 'male');
    const female = bgResolveSide(g, 'female');
    if (!male?.id || !female?.id || male.status !== 'sale' || female.status !== 'sale') return null;
    const maleYear = getYear(male);
    const femaleYear = getYear(female);
    const maleBase = getPriceNumber(male, 'price');
    const femaleBase = getPriceNumber(female, 'price');
    const maleSpecial = getPriceNumber(male, 'specialPrice');
    const femaleSpecial = getPriceNumber(female, 'specialPrice');
    const total = (maleBase === null || femaleBase === null) ? null : maleBase + femaleBase;
    const currentTotal =
      (maleBase === null || femaleBase === null) ? null :
      (maleSpecial !== null && maleSpecial < maleBase ? maleSpecial : maleBase) +
      (femaleSpecial !== null && femaleSpecial < femaleBase ? femaleSpecial : femaleBase);
    const groupPriceText =
      total === null ? '價格未填' :
      (currentTotal !== null && currentTotal < total
        ? `原價 NT$${total.toLocaleString('en-US')} → 特價 NT$${currentTotal.toLocaleString('en-US')}`
        : `NT$${total.toLocaleString('en-US')}`);
    return {
      kind: 'group',
      group: g,
      male,
      female,
      species: getSpecies(male),
      year: Math.max(maleYear || 0, femaleYear || 0) || null,
      sortName: `${getGene(male)} ${getGene(female)}`,
      priceNumber: currentTotal ?? total,
      pricedLine: `${maleYear ? maleYear + ' ' : ''}${getGene(male)}（公） × ${femaleYear ? femaleYear + ' ' : ''}${getGene(female)}（母）\n${groupPriceText}`,
      noPriceLine: `${maleYear ? maleYear + ' ' : ''}${getGene(male)}（公） × ${femaleYear ? femaleYear + ' ' : ''}${getGene(female)}（母）`
    };
  }).filter(Boolean);

  const groupedIds = new Set();
  activeGroups.forEach(x => {
    groupedIds.add(String(x.male.id));
    groupedIds.add(String(x.female.id));
  });

  const individualEntries = allSnakes
    .filter(s => s.status === 'sale' && !groupedIds.has(String(s.id)))
    .map(s => {
      const year = getYear(s);
      const priceText = getExportPriceText(s);
      return {
        kind: 'snake',
        species: getSpecies(s),
        year,
        sortName: getGene(s),
        pricedLine: `${getGene(s)}（${getSex(s)}）\n${priceText}`,
        noPriceLine: `${getGene(s)}（${getSex(s)}）`
      };
    });

  return { entries: [...individualEntries, ...activeGroups], groupCount: activeGroups.length };
}

function makeSaleExportSections(entries, noPrice=false) {
  const speciesOrder = ['球蟒','紅尾蚺','豹紋守宮','玉米蛇','王蛇','其他','物種未填'];
  const groups = {};
  entries.forEach(item => (groups[item.species] ||= []).push(item));

  const orderedSpecies = Object.keys(groups).sort((a,b) => {
    const ai = speciesOrder.indexOf(a), bi = speciesOrder.indexOf(b);
    const av = ai === -1 ? 999 : ai, bv = bi === -1 ? 999 : bi;
    return av - bv || a.localeCompare(b, 'zh-TW');
  });

  return orderedSpecies.flatMap(species => {
    const sorted = groups[species].sort((a,b) => {
      if (a.year === null && b.year !== null) return 1;
      if (a.year !== null && b.year === null) return -1;
      if (a.year !== b.year) return (b.year || 0) - (a.year || 0);
      return String(a.sortName || '').localeCompare(String(b.sortName || ''), 'en', {sensitivity:'base'});
    });
    const years = new Map();
    const pairs = [];
    for (const item of sorted) {
      if (item.kind === 'group') { pairs.push(item); continue; }
      if (!years.has(item.year)) years.set(item.year, []);
      years.get(item.year).push(item);
    }
    const block = (title, rows) => `【${title}】\n\n${rows.map(x => noPrice ? x.noPriceLine : x.pricedLine).join('\n\n')}`;
    return [
      ...Array.from(years, ([year, rows]) => block(`${species}｜${year ? year + ' 年' : '年份未填'}`, rows)),
      ...(pairs.length ? [block(`${species}｜繁殖組`, pairs)] : [])
    ];
  });
}

function saleExportUpdatedAt(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map(part => [part.type, part.value]));
  return `${parts.year}/${parts.month}/${parts.day} ${parts.hour}:${parts.minute}`;
}

window.exportSaleText = async () => {
  const { entries, groupCount } = buildSaleExportEntries();
  if (!entries.length) { showToast('目前沒有待售中的個體或繁殖組'); return; }
  const sections = makeSaleExportSections(entries, false);
  const text = `待售清單｜照片參照官網\n更新時間：${saleExportUpdatedAt()}\n\n${sections.join('\n\n')}\n\n社群:\nhttps://reurl.cc/YmDWga\n\n官網:\nhttps://hmpythons.com/`;

  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  showToast(`✅ 已複製 ${entries.length} 個待售品項，已套用目前特價${groupCount ? `（含 ${groupCount} 組繁殖組）` : ''}`);
};

window.exportSaleTextNoPrice = async () => {
  const { entries, groupCount } = buildSaleExportEntries();
  if (!entries.length) { showToast('目前沒有待售中的個體或繁殖組'); return; }
  const sections = makeSaleExportSections(entries, true);
  const text = `待售清單｜照片參照官網\n更新時間：${saleExportUpdatedAt()}\n\n${sections.join('\n\n')}`;

  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  showToast(`✅ 已複製 ${entries.length} 個待售品項（無售價）${groupCount ? `，含 ${groupCount} 組繁殖組` : ''}`);
};

  const SHEET_ID = '1_--bMZA1rkg5Is7oOP9sJh3RSjYtNU2P0oF5kqFZX50';
  const SHEET_GID = '419301412';
  let previewData = [];

  const SPECIES_MAP_IMPORT = {
    '球蟒': 'ball_python', '紅尾蚺': 'boa', '豹紋守宮': 'leopard_gecko',
    '玉米蛇': 'corn_snake', '王蛇': 'king_snake',
  };

  window.previewImport = async () => {
    const btn = document.getElementById('preview-btn');
    btn.textContent = '載入中...'; btn.disabled = true;

    try {
      const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&gid=${SHEET_GID}`;
      const res = await fetch(url);
      const text = await res.text();
      const json = JSON.parse(text.match(/google\.visualization\.Query\.setResponse\(([\s\S]*)\)/)[1]);

      const cols = json.table.cols.map(c => c.label);
      console.log('Columns:', cols);

      previewData = json.table.rows
        .filter(row => row && row.c && row.c[1] && row.c[1].v) // filter empty rows
        .map(row => {
          const get = (i) => (row.c[i] && row.c[i].v != null) ? String(row.c[i].v).trim() : '';
          // Columns from screenshot: 所有人, 產品編號, 物種, 基因, 性別, 出生日期/進貨日期, 親代A, 親代B, 進貨成本, 售價/利潤, 來源, 銷售狀態, 銷售管道, 買家資料, 出貨日期, 公基金10%, 交付狀態
          return {
            code: get(1),
            speciesRaw: get(2),
            species: SPECIES_MAP_IMPORT[get(2)] || 'ball_python',
            morph: get(3),
            nameZh: get(3) + '（' + (get(4) === 'F' ? '女生' : get(4) === 'M' ? '男生' : get(4)) + '）',
            nameEn: get(3) + ' ' + (get(4) === 'F' ? 'Female' : get(4) === 'M' ? 'Male' : get(4)),
            gender: get(4),
            birthYear: get(5),
            parentA: get(6),
            parentB: get(7),
            cost: get(8),
            price: get(9) ? 'NT$' + get(9) : '',
            source: get(10),
            tags: get(3).split(' ').filter(t => t.length > 1 && t.length < 30),
            status: 'sold',
            imgUrl: '',
          };
        });

      // Render preview table
      const tbody = document.getElementById('preview-table-body');
      tbody.innerHTML = previewData.map((s,i) => `
        <tr style="border-bottom:1px solid rgba(181,115,58,0.08);${i%2===0?'background:white;':'background:var(--cream);'}">
          <td style="padding:8px 12px;color:var(--brown);font-family:monospace;">${s.code}</td>
          <td style="padding:8px 12px;color:var(--brown);">${s.morph}</td>
          <td style="padding:8px 12px;color:var(--muted);">${s.speciesRaw||'球蟒'}</td>
          <td style="padding:8px 12px;color:var(--muted);">${s.gender}</td>
          <td style="padding:8px 12px;color:var(--copper);">${s.price||'-'}</td>
          <td style="padding:8px 12px;"><span style="background:rgba(139,0,0,0.1);color:#8B0000;padding:2px 8px;border-radius:2px;font-size:10px;letter-spacing:1px;">SOLD</span></td>
        </tr>`).join('');

      document.getElementById('preview-count').textContent = `找到 ${previewData.length} 筆資料，確認後點下方按鈕匯入`;
      document.getElementById('import-preview').style.display = 'block';
      document.getElementById('import-result').style.display = 'none';

    } catch(e) {
      showToast('❌ 讀取失敗：' + e.message);
      console.error(e);
    }
    btn.textContent = '📋 預覽試算表資料'; btn.disabled = false;
  };

  window.doImport = async () => {
    const btn = document.getElementById('import-btn');
    btn.disabled = true; btn.textContent = '匯入中...';

    // Get existing codes to avoid duplicates
    const existing = await getDocs(collection(db, 'snakes'));
    const existingCodes = new Set(existing.docs.map(d => d.data().code));

    let imported = 0, skipped = 0;
    for (const { cost, ...s } of previewData) {
      if (existingCodes.has(s.code)) { skipped++; continue; }
      const ref = await addDoc(collection(db, 'snakes'), { ...s, createdAt: serverTimestamp() });
      if (realCost(cost)) await saveAmounts({ sdk: reliabilitySDK, db, snakeId: ref.id, patch: { code: s.code, cost } }); // 進貨成本只放後台
      imported++;
    }

    const result = document.getElementById('import-result');
    result.style.display = 'block';
    result.innerHTML = `
      <div style="background:rgba(42,61,46,0.08);border:1px solid rgba(42,61,46,0.2);border-radius:6px;padding:16px 20px;text-align:center;">
        <div style="font-size:20px;margin-bottom:8px;">✅</div>
        <div style="font-size:14px;font-weight:500;color:var(--brown);">匯入完成！</div>
        <div style="font-size:13px;color:var(--muted);margin-top:4px;">成功匯入 <strong>${imported}</strong> 筆 · 跳過重複 <strong>${skipped}</strong> 筆</div>
        <div style="font-size:11px;color:var(--muted);margin-top:8px;">⚠️ 照片需在「所有個體」頁面另外上傳</div>
      </div>`;

    document.getElementById('import-preview').style.display = 'none';
    showToast(`✅ 成功匯入 ${imported} 筆！`);
    await loadSnakes(true);
    btn.disabled = false; btn.textContent = '✅ 確認匯入到 Firestore';
  };


// Image upload to Cloudinary
window.handleImageUpload = async (input) => {
  const file = input.files[0];
  if (!file) return;
  const preview = document.getElementById('upload-preview');
  const placeholder = document.getElementById('upload-placeholder');
  const progress = document.getElementById('upload-progress');
  const fill = document.getElementById('progress-fill');
  const status = document.getElementById('upload-status');

  preview.style.display = 'none';
  placeholder.style.display = 'none';
  progress.style.display = 'block';
  status.textContent = '上傳中...';
  fill.style.width = '30%';

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', CLOUDINARY_PRESET);

  try {
    fill.style.width = '60%';
    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/image/upload`, {
      method:'POST', body:formData
    });
    const data = await res.json();
    fill.style.width = '100%';
    status.textContent = '✅ 上傳成功！';
    document.getElementById('img-url').value = data.secure_url;
    preview.src = data.secure_url;
    preview.style.display = 'block';
    setTimeout(() => { progress.style.display = 'none'; }, 1000);
  } catch(e) {
    status.textContent = '❌ 上傳失敗，請重試';
    console.error(e);
  }
};

// Tags
// 修飾詞前綴清單：遇到這些詞時，等下一個詞一起組成標籤
const TAG_PREFIXES = ['Super','Pos','pos','Het','het','66%het','66%','50%het','50%','dh','DH','th','TH','ph','PH'];

function shouldWaitForNext(word) {
  return TAG_PREFIXES.includes(word);
}

// 拖曳排序共用邏輯
let dragSrcIdx = null;

function makeDraggable(chip, idx, tagsArr, rerenderFn) {
  chip.draggable = true;
  chip.dataset.idx = idx;
  chip.style.cursor = 'grab';
  chip.addEventListener('dragstart', e => {
    dragSrcIdx = idx;
    chip.style.opacity = '0.5';
    e.dataTransfer.effectAllowed = 'move';
  });
  chip.addEventListener('dragend', () => { chip.style.opacity = '1'; });
  chip.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; });
  chip.addEventListener('drop', e => {
    e.preventDefault();
    if (dragSrcIdx === null || dragSrcIdx === idx) return;
    const moved = tagsArr.splice(dragSrcIdx, 1)[0];
    tagsArr.splice(idx, 0, moved);
    dragSrcIdx = null;
    rerenderFn();
  });
}

window.handleTagInput = (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const val = e.target.value.trim();
    if (!val) return;
    // 如果上一個標籤是修飾詞前綴，合併
    if (currentTags.length > 0 && shouldWaitForNext(currentTags[currentTags.length-1])) {
      currentTags[currentTags.length-1] = currentTags[currentTags.length-1] + ' ' + val;
    } else {
      currentTags.push(val);
    }
    renderTags();
    e.target.value = '';
  }
};

function renderTags() {
  const wrap = document.getElementById('tags-wrap');
  const input = document.getElementById('tags-input');
  wrap.innerHTML = '';
  currentTags.forEach((t, i) => {
    const chip = document.createElement('div');
    chip.className = 'tag-chip';
    chip.style.userSelect = 'none';
    const isPending = shouldWaitForNext(t);
    chip.innerHTML = `<span style="${isPending?'color:#8b5e10;font-style:italic':''}">${t}</span> <span class="tag-chip-x" onclick="removeTag(${i})">×</span>`;
    if (isPending) chip.title = '等待下一個詞合併...';
    makeDraggable(chip, i, currentTags, renderTags);
    wrap.appendChild(chip);
  });
  wrap.appendChild(input);
  input.focus();
}

window.removeTag = (i) => { currentTags.splice(i,1); renderTags(); };

// Edit modal tags - same logic
window.handleEditTagInput = (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const val = e.target.value.trim();
    if (!val) return;
    if (editTags.length > 0 && shouldWaitForNext(editTags[editTags.length-1])) {
      editTags[editTags.length-1] = editTags[editTags.length-1] + ' ' + val;
    } else {
      editTags.push(val);
    }
    renderEditTags();
    e.target.value = '';
  }
};

function renderEditTags() {
  const wrap = document.getElementById('edit-tags-wrap');
  const input = document.getElementById('edit-tags-input');
  wrap.innerHTML = '';
  editTags.forEach((t, i) => {
    const chip = document.createElement('div');
    chip.className = 'tag-chip';
    chip.style.userSelect = 'none';
    const isPending = shouldWaitForNext(t);
    chip.innerHTML = `<span style="${isPending?'color:#8b5e10;font-style:italic':''}">${t}</span> <span class="tag-chip-x" onclick="removeEditTag(${i})">×</span>`;
    if (isPending) chip.title = '等待下一個詞合併...';
    makeDraggable(chip, i, editTags, renderEditTags);
    wrap.appendChild(chip);
  });
  wrap.appendChild(input);
}

window.removeEditTag = (i) => { editTags.splice(i,1); renderEditTags(); };


let newSpecialPriceManual = false;
window.syncNewSpecialPrice = () => {
  if (newSpecialPriceManual) return;
  const base = document.getElementById('f-price');
  const special = document.getElementById('f-special-price');
  if (base && special) special.value = base.value;
};
window.markNewSpecialPriceManual = () => {
  newSpecialPriceManual = true;
};

// Submit new snake
window.submitSnake = async () => {
  const imgUrl = document.getElementById('img-url').value;
  const code = document.getElementById('f-code').value.trim();
  const morph = document.getElementById('f-morph').value.trim();
  const nameZh = document.getElementById('f-name-zh').value.trim();
  const nameEn = document.getElementById('f-name-en').value.trim();
  const status = document.getElementById('f-status').value;
  const auctionUrl = document.getElementById('f-auction-url').value.trim();
  const auctionEnd = document.getElementById('f-auction-end').value || '';
  const auctionDescription = document.getElementById('f-auction-description').value.trim();
  const price = document.getElementById('f-price').value.trim();
  const specialPriceInput = document.getElementById('f-special-price').value.trim();
  const specialPrice = specialPriceInput || price;
  const autoMarkdownExcluded = document.getElementById('f-auto-markdown-excluded').checked;
  const species = document.getElementById('f-species').value;
  const birth = document.getElementById('f-birth').value.trim();
  const frozen = document.getElementById('f-frozen').value;
  const weight = document.getElementById('f-weight').value.trim();
  const sire = document.getElementById('f-sire').value.trim();
  const dam = document.getElementById('f-dam').value.trim();
  const nature = document.getElementById('f-nature').value;
  const sex = document.getElementById('f-sex').value;
  const showOnSota = species === 'ball_python' && document.getElementById('f-show-sota').checked;
  const sotaDescription = document.getElementById('f-sota-description').value.trim();

  if (!imgUrl) { showToast('❌ 請先上傳照片'); return; }
  if (!code || !nameZh) { showToast('❌ 請填寫編號和名稱'); return; }

  const btn = document.getElementById('submit-btn');
  btn.disabled = true; btn.textContent = '儲存中...';

  try {
    const payload = {
      imgUrl, code, morph, nameZh, nameEn,
      tags: [...currentTags], status, auctionUrl, auctionEnd, auctionDescription, price, specialPrice, autoMarkdownExcluded, species,
      birth, frozen, sire, dam, nature, sex, weight,
      showOnSota, sotaDescription,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    const ref = await addDoc(collection(db, 'snakes'), payload);

    // Firestore 寫入成功後直接更新目前畫面，不需要使用者再手動重新整理。
    snakeLocalUpsert(ref.id, {
      ...payload,
      createdAt: new Date(),
      updatedAt: new Date()
    }, {prepend:true});
    snakeShowAllListNow();

    showToast('✅ 新增成功！已立即顯示於所有個體');
    // Reset form
    document.getElementById('img-url').value = '';
    document.getElementById('upload-preview').style.display = 'none';
    document.getElementById('upload-placeholder').style.display = 'block';
    ['f-code','f-morph','f-name-zh','f-name-en','f-auction-url','f-auction-end','f-auction-description','f-price','f-special-price','f-birth','f-sire','f-dam','f-weight'].forEach(id => document.getElementById(id).value = '');
    newSpecialPriceManual = false;
    document.getElementById('f-auto-markdown-excluded').checked = false;
    document.getElementById('f-frozen').value = '';
    document.getElementById('f-nature').value = '';
    document.getElementById('f-sex').value = '';
    document.getElementById('f-show-sota').checked = false;
    document.getElementById('f-sota-description').value = '';
    currentTags = [];
    renderTags();
    showPage('list', document.querySelector('.sidebar-btn'));
    // 背景再與 Firestore 對一次；畫面已先更新，不需要等待。
    loadSnakes(true).catch(e=>console.warn('[snakes] background reconcile failed',e));
  } catch(e) {
    showToast('❌ 儲存失敗：' + e.message);
    console.error(e);
  }
  btn.disabled = false; btn.textContent = '新增個體';
};

// Status modal
window.openStatusModal = (id, name, status) => {
  editingId = id; newStatus = status;
  statusExpectedState = websiteStateToken(allSnakes.find(s => s.id === id));
  document.getElementById('modal-snake-name').textContent = name;
  document.querySelectorAll('.modal-option').forEach(btn => {
    btn.classList.remove('selected');
    if ((btn.textContent.includes('準備') && status==='ready') ||
        (btn.textContent.includes('待售') && status==='sale') ||
        (btn.textContent.includes('保留') && status==='reserved') ||
        (btn.textContent.includes('競標') && status==='auction') ||
        (btn.textContent.includes('已售') && status==='sold')) {
      btn.classList.add('selected');
    }
  });
  document.getElementById('modal-overlay').classList.add('show');
};

window.selectStatus = (s, btn) => {
  newStatus = s;
  document.querySelectorAll('.modal-option').forEach(b => b.classList.remove('selected'));
  btn.classList.add('selected');
};

let saleConfirmationPending = false;
async function confirmCatalogSale(id, patch) {
  const quote = await readSaleQuote({ sdk: reliabilitySDK, db, snakeId: id });
  if (quote.alreadySold) return null;
  if (saleConfirmationPending) throw new Error('請先完成目前的成交確認');
  saleConfirmationPending = true;
  const overlay = document.getElementById('sale-confirm-overlay');
  const form = document.getElementById('sale-confirm-form');
  const input = document.getElementById('sale-confirm-price');
  const error = document.getElementById('sale-confirm-error');
  const money = value => value === null ? '未設定' : 'NT$' + value.toLocaleString('en-US');
  const editedPrice = Object.hasOwn(patch, 'specialPrice') ? saleMoney(patch.specialPrice) : quote.price;
  input.value = (quote.locked ? quote.price : quote.needsManual ? null : editedPrice) ?? '';
  input.readOnly = quote.locked;
  document.getElementById('sale-confirm-name').textContent = [quote.code, quote.name].filter(Boolean).join(' · ');
  document.getElementById('sale-confirm-reference').textContent = `原訂價 ${money(quote.listPrice)}　目前售價 ${money(quote.currentPrice)}`;
  document.getElementById('sale-confirm-note').textContent = quote.locked
    ? '已有確認的成交紀錄，本次沿用該金額；如需更正，請到銷售紀錄修改。'
    : quote.needsManual ? '此個體屬於繁殖組，請填寫分配給此個體的實際成交價，勿重複填入整組總價。'
    : quote.linked ? '可修改為實際成交金額。確認後同步銷售紀錄，稍後結案仍沿用此價。'
    : '此個體尚未連結銷售案件，不會自動新增案件。成交價只存在後台，之後按這隻的「編輯」就看得到。';
  error.textContent = '';
  overlay.classList.add('show');
  input.focus();
  input.select();
  return new Promise(resolve => {
    const finish = result => {
      overlay.classList.remove('show');
      form.onsubmit = null;
      document.getElementById('sale-confirm-cancel').onclick = null;
      overlay.onkeydown = null;
      saleConfirmationPending = false;
      resolve(result);
    };
    form.onsubmit = event => {
      event.preventDefault();
      const price = saleMoney(input.value);
      if (price === null) { error.textContent = '請填寫有效成交價，才能切換為已售出。'; input.focus(); return; }
      finish({ price, fingerprint: quote.fingerprint });
    };
    document.getElementById('sale-confirm-cancel').onclick = () => finish(false);
    overlay.onkeydown = event => { if (event.key === 'Escape') { event.preventDefault(); finish(false); } };
  });
}

window.saveCatalogChange = async (id, patch, expectedState = websiteStateToken(allSnakes.find(s => s.id === id))) => {
  const confirmation = patch.status === 'sold' ? await confirmCatalogSale(id, patch) : null;
  if (confirmation === false) return false;
  let result;
  try {
    result = await saveCatalogSale({ sdk: reliabilitySDK, db, snakeId: id, patch, confirmation, expectedState });
  } catch (error) {
    // Reopening after a conflict must show fresh data, not the same stale cache.
    try { await loadSnakes(true); } catch (refreshError) { console.warn('[snakes] conflict refresh failed', refreshError); }
    throw error;
  }
  snakeLocalPatch(id, { ...result.snakePatch, updatedAt: new Date() });
  return result;
};

let quickPriceContext = null;
window.openQuickPrice = async id => {
  try {
    const [snakeSnap, configSnap] = await Promise.all([getDoc(doc(db, 'snakes', id)), getDoc(doc(db, 'im_cost_params', 'auto_markdown'))]);
    if (!snakeSnap.exists()) throw new Error('個體已不存在，請重新載入');
    const snake = snakeSnap.data();
    const floor = configSnap.data()?.individualFloors?.[id] ?? null;
    quickPriceContext = { id, expectedState: websiteStateToken(snake), expectedFloor: floor, managed: snake.fromIM === true || snake.dataCenterManaged === true, rawPrice: String(snake.price ?? '') };
    document.getElementById('quick-price-name').textContent = snake.nameZh || snake.code || '個體';
    const original = document.getElementById('quick-price-original');
    original.value = saleMoney(snake.price) ?? ''; original.readOnly = quickPriceContext.managed;
    document.getElementById('quick-price-managed').style.display = quickPriceContext.managed ? 'block' : 'none';
    document.getElementById('quick-price-special').value = saleMoney(snake.specialPrice) ?? '';
    document.getElementById('quick-price-floor').value = floor ?? '';
    document.getElementById('quick-price-error').textContent = '';
    document.getElementById('quick-price-overlay').classList.add('show');
    (quickPriceContext.managed ? document.getElementById('quick-price-special') : original).focus();
  } catch (error) { showToast('❌ 無法開啟價格：' + error.message); }
};
window.closeQuickPrice = () => { document.getElementById('quick-price-overlay').classList.remove('show'); quickPriceContext = null; };
document.getElementById('quick-price-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!quickPriceContext) return;
  const context = quickPriceContext;
  const original = document.getElementById('quick-price-original').value;
  const special = document.getElementById('quick-price-special').value;
  const floorText = document.getElementById('quick-price-floor').value;
  const floor = floorText === '' ? null : saleMoney(floorText);
  const error = document.getElementById('quick-price-error');
  if (saleMoney(original) === null || (special !== '' && saleMoney(special) === null) || (floorText !== '' && floor === null)) { error.textContent = '請輸入有效的整數金額。'; return; }
  const effective = saleMoney(special === '' ? original : special);
  if (floor !== null && floor > effective) { error.textContent = '底價不能高於目前售價或特價。'; return; }
  const button = document.getElementById('quick-price-save'); button.disabled = true;
  try {
    const patch = await saveQuickPrice({ sdk: reliabilitySDK, db, snakeId: context.id, expectedState: context.expectedState, expectedFloor: context.expectedFloor, price: context.managed ? context.rawPrice : original, specialPrice: special, floor });
    snakeLocalPatch(context.id, { ...patch, updatedAt: new Date() });
    autoMarkdownLoaded = false;
    closeQuickPrice(); showToast('✅ 價格已儲存');
  } catch (e) { error.textContent = '儲存失敗：' + e.message; }
  finally { button.disabled = false; }
});

let restorePricesItems = [];
window.openRestorePrices = async () => {
  try {
    const snapshot = await getDocs(collection(db, 'snakes'));
    const latestSnakes = snapshot.docs.map(record => ({ ...record.data(), id: record.id })).filter(snake => !['breeding_group', 'special_config', 'site_home_image'].includes(snake.itemType));
    restorePricesItems = latestSnakes.filter(snake => {
      const base = saleMoney(snake.price), special = saleMoney(snake.specialPrice);
      return ['ready', 'sale', 'reserved', 'auction'].includes(snake.status) && base !== null && special !== null && base !== special;
    }).map(snake => ({ id: String(snake.id), expectedState: websiteStateToken(snake), name: snake.nameZh || snake.code || '未命名個體', oldPrice: saleMoney(snake.specialPrice), price: saleMoney(snake.price) }));
    document.getElementById('restore-prices-summary').textContent = `將恢復 ${restorePricesItems.length} 隻個體的原價：`;
    const list = document.getElementById('restore-prices-list'); list.replaceChildren();
    for (const item of restorePricesItems) {
      const row = document.createElement('div');
      row.textContent = `${item.name}：NT$${item.oldPrice.toLocaleString()} → NT$${item.price.toLocaleString()}`;
      list.appendChild(row);
    }
    if (!restorePricesItems.length) list.textContent = '目前沒有需要恢復的個體。';
    document.getElementById('restore-prices-error').textContent = '';
    document.getElementById('restore-prices-save').disabled = !restorePricesItems.length || restorePricesItems.length > 400;
    if (restorePricesItems.length > 400) document.getElementById('restore-prices-error').textContent = '個體超過 400 隻，請聯絡管理員處理。';
    document.getElementById('restore-prices-overlay').classList.add('show');
  } catch (error) { showToast('❌ 無法讀取價格：' + error.message); }
};
window.closeRestorePrices = () => { document.getElementById('restore-prices-overlay').classList.remove('show'); restorePricesItems = []; };
window.confirmRestorePrices = async () => {
  if (!restorePricesItems.length) return;
  const button = document.getElementById('restore-prices-save'); button.disabled = true;
  const items = restorePricesItems;
  let count;
  try {
    count = await restoreOriginalPrices({ sdk: reliabilitySDK, db, items });
  } catch (error) {
    document.getElementById('restore-prices-error').textContent = '未變更價格，請關閉後重新開啟：' + error.message;
    button.disabled = false;
    return;
  }
  closeRestorePrices();
  try {
    const restored = new Map(items.map(item => [item.id, item.price]));
    allSnakes = allSnakes.map(snake => restored.has(String(snake.id)) ? { ...snake, specialPrice: String(restored.get(String(snake.id))) } : snake);
    window.allSnakes = allSnakes; renderSnakes();
    showToast(`✅ 已將 ${count} 隻個體恢復原價`);
  } catch (error) {
    showToast(`✅ 已將 ${count} 隻個體恢復原價，請重新整理畫面`);
  }
};

// T-0076：存檔撞到「別處剛改過」時，直接從資料庫拿這隻最新的資料。
async function readLatestSnake(id) {
  try {
    const snap = await getDoc(doc(db, 'snakes', id));
    if (snap.exists()) return { id, ...snap.data() };
  } catch (error) { console.warn('[snakes] latest read failed', error); }
  return allSnakes.find(s => String(s.id) === String(id)) || null;
}

let statusSaving = false;
window.saveStatus = async () => {
  if (!editingId || !newStatus || statusSaving) return;
  statusSaving = true;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const result = await window.saveCatalogChange(editingId, { status: newStatus, publicStatus: newStatus, publicVisible: newStatus !== 'ready' }, statusExpectedState);
        if (!result) return;
        closeModal();
        showToast(result.soldPrice !== null ? '✅ 已售出，成交價已保存' : '✅ 狀態已更新，畫面已同步');
        if (typeof window.imLoadSalesFast === 'function') await window.imLoadSalesFast(true);
        loadSnakes(true).catch(e=>console.warn('[snakes] status reconcile failed',e));
        return;
      } catch (e) {
        if (!isWebsiteStateConflict(e)) throw e;
        // 這裡只改狀態：別處改的是價格或競標資料就直接重存；別處也改了狀態才問。
        const latest = await readLatestSnake(editingId);
        if (!latest) throw new Error('找不到這隻最新的資料，請重新整理');
        const wanted = formatStateValue('status', newStatus);
        if ((latest.status || 'sale') === newStatus) {
          closeModal();
          showToast(`✅ 這隻已經是「${wanted}」了`);
          loadSnakes(true).catch(err=>console.warn('[snakes] status reconcile failed',err));
          return;
        }
        const opened = parseWebsiteStateToken(statusExpectedState);
        if (!opened || (opened.status || 'sale') !== (latest.status || 'sale')) {
          const now = formatStateValue('status', latest.status || 'sale');
          if (!await askConfirm(`這隻剛在別處被改成「${now}」。\n還是要改成「${wanted}」嗎？`, { ok: `改成「${wanted}」`, cancel: '先不要' })) {
            closeModal();
            return;
          }
        }
        statusExpectedState = websiteStateToken(latest);
      }
    }
    throw new Error('這隻一直在別處被改，請稍後再試一次');
  } catch (e) { showToast('❌ 儲存失敗：' + e.message); }
  finally { statusSaving = false; }
};

// SOTA quick toggles
window.toggleSotaSnake = async (id, checked) => {
  const snake = allSnakes.find(s => String(s.id) === String(id));
  if (!snake || snake.species !== 'ball_python') return;
  try {
    await updateDoc(doc(db, 'snakes', id), {
      showOnSota: !!checked,
      sotaAsBreedingGroup: false,
      updatedAt: serverTimestamp()
    });
    showToast(checked ? '✅ 已顯示於 SOTA' : '✅ 已從 SOTA 移除');
    await loadSnakes(true);
  } catch (e) {
    console.error('[SOTA] quick toggle failed', e);
    showToast('❌ SOTA 設定失敗：' + e.message);
    await loadSnakes(true);
  }
};

window.toggleSotaBreedingGroup = async (groupId, checked) => {
  const group = breedingGroups.find(g => String(g.id) === String(groupId));
  if (!group) return;
  const male = bgResolveSide(group, 'male');
  const female = bgResolveSide(group, 'female');
  if (!male?.id || !female?.id || male.species !== 'ball_python' || female.species !== 'ball_python') {
    showToast('❌ 只有球蟒繁殖組可同步 SOTA');
    return;
  }
  try {
    await updateTogether({ sdk: reliabilitySDK, db, updates: [male, female].map(snake => ({
      ref: doc(db, 'snakes', snake.id),
      patch: { showOnSota: !!checked, sotaAsBreedingGroup: !!checked, updatedAt: serverTimestamp() }
    })) });
    showToast(checked ? '✅ 繁殖組已同步至 SOTA（單一品項）' : '✅ 繁殖組已從 SOTA 移除');
    await loadSnakes(true);
  } catch (e) {
    console.error('[SOTA] breeding group toggle failed', e);
    showToast('❌ SOTA 繁殖組設定失敗：' + e.message);
    await loadSnakes(true);
  }
};

window.closeModal = () => { document.getElementById('modal-overlay').classList.remove('show'); };

  let editingSnakeId = null;
  let editExpectedState;
  let editFormOpened = null;   // T-0076：表單剛打開時狀態／價格／競標欄的值，用來分辨「你改的」和「別處改的」
  let editSaving = false;
  let editingSnakeManaged = false;
  let editingSnakeSaleId = '';
  let editingSnakeCode = '';
  let editingLinkedLabelUrl = '';
  let editTags = [];

  function getEditLinkedLabelImageUrl(snake = {}) {
    // IM / imDcMasterByCode 位於另一個 <script type="module">，
    // 不能直接跨 module scope 呼叫；改走掛在 window 上的安全橋接函式。
    try {
      if (typeof window.imGetLabelImageUrlForSnake === 'function') {
        return window.imGetLabelImageUrlForSnake(snake) || '';
      }
    } catch (e) {
      console.warn('[edit] label image lookup failed', e);
    }
    return snake.labelImageUrl || '';
  }

  function refreshEditLabelImageBox(url = '') {
    // 編輯視窗不再顯示額外的標籤圖資訊卡；標籤圖直接由照片區生成。
  }

  function applyEditPhotoUrl(url, mode = 'upload') {
    const preview = document.getElementById('edit-upload-preview');
    const placeholder = document.getElementById('edit-upload-placeholder');
    const statusEl = document.getElementById('edit-upload-status');
    document.getElementById('edit-img-url').value = url || '';
    if (preview && url) {
      preview.src = url;
      preview.style.display = 'block';
    } else if (preview) {
      preview.removeAttribute('src');
      preview.style.display = 'none';
    }
    if (placeholder) {
      placeholder.textContent = url ? '🎨 點擊重新生成標籤圖' : '🎨 點擊生成標籤圖';
    }
    if (statusEl) {
      statusEl.style.display = 'block';
      statusEl.textContent = '✅ 標籤圖已更新，記得按下儲存變更';
      setTimeout(() => { statusEl.style.display = 'none'; }, 2200);
    }
  }

  window.imApplyGeneratedLabelToEdit = (url, meta = {}) => {
    if (!url) return;
    editingLinkedLabelUrl = url;
    refreshEditLabelImageBox(url);
    applyEditPhotoUrl(url, 'label');
    if (meta?.saleDocId) editingSnakeSaleId = meta.saleDocId;
    if (meta?.code) editingSnakeCode = meta.code;
  };

  window.openEditLabelGenerator = async () => {
    if (!editingSnakeId) return;
    const editOverlay=document.getElementById('edit-modal-overlay');
    const openArea=document.getElementById('edit-label-generator-entry');
    if (openArea?.dataset.busy==='1') return;
    if (openArea) openArea.dataset.busy='1';
    const ctx={snakeId:editingSnakeId, saleDocId:editingSnakeSaleId, code:editingSnakeCode};
    try {
      if (typeof window.imResolveLabelTarget !== 'function' || typeof window.imOpenPhotoLabel !== 'function') {
        throw new Error('標籤圖工具尚未完成載入，請重新開啟編輯視窗');
      }
      // 快取沒有銷售記錄時僅讀取此單筆，避免手機全表重新下載。
      const target=await window.imResolveLabelTarget({
        saleDocId:ctx.saleDocId,code:ctx.code,siteId:ctx.snakeId,
        morph:document.getElementById('edit-morph')?.value||'',
        sex:document.getElementById('edit-sex')?.value||'',
      });
      if(!target) throw new Error('找不到此個體的標籤圖資料');
      ctx.saleDocId=target._id;
      window._editLabelGeneratorContext=ctx;
      if (editOverlay) editOverlay.classList.remove('show');
      const ok=await window.imOpenPhotoLabel(target._id);
      if(!ok) throw new Error('標籤圖視窗無法開啟');
    }catch(e){
      console.error('[openEditLabelGenerator]',e);
      if(editOverlay) editOverlay.classList.add('show');
      window._editLabelGeneratorContext=null;
      showToast('❌ '+(e.message||e));
    }finally{
      if(openArea) openArea.dataset.busy='0';
    }
  };

  window.useEditLabelImage = () => {
    if (!editingLinkedLabelUrl) {
      showToast('❌ 目前沒有可用的標籤圖');
      return;
    }
    applyEditPhotoUrl(editingLinkedLabelUrl, 'label');
  };

  window.openEditModal = async (id) => {
    const snake = allSnakes.find(s => s.id === id);
    if (!snake) return;
    editingSnakeId = id;
    editExpectedState = websiteStateToken(snake);
    editingSnakeManaged = snake.fromIM === true || snake.dataCenterManaged === true;
    editingSnakeSaleId = snake.imSaleId || (typeof window.imGetSaleDocIdForSnake === 'function' ? window.imGetSaleDocIdForSnake(snake) : '');
    editingSnakeCode = snake.code || '';
    editTags = [...(snake.tags || [])];

    document.getElementById('edit-code').value = snake.code || '';
    document.getElementById('edit-morph').value = snake.morph || '';
    document.getElementById('edit-species').value = snake.species || 'ball_python';
    document.getElementById('edit-name-zh').value = snake.nameZh || '';
    document.getElementById('edit-name-en').value = snake.nameEn || '';
    const priceInput = document.getElementById('edit-price');
    priceInput.value = priceInput.defaultValue = snake.price || '';
    const specialPriceInput = document.getElementById('edit-special-price');
    specialPriceInput.value = specialPriceInput.defaultValue = snake.specialPrice || snake.price || '';
    const exclusionInput = document.getElementById('edit-auto-markdown-excluded');
    exclusionInput.checked = exclusionInput.defaultChecked = snake.autoMarkdownExcluded === true;
    document.getElementById('edit-status').value = snake.status || 'sale';
    document.getElementById('edit-auction-url').value = snake.auctionUrl || '';
    document.getElementById('edit-auction-end').value = snake.auctionEnd || '';
    document.getElementById('edit-auction-description').value = snake.auctionDescription || '';
    document.getElementById('edit-birth').value = snake.birth || '';
    document.getElementById('edit-frozen').value = snake.frozen || '';
    const hasSex = String(snake.sex ?? '').trim() || String(snake.gender ?? '').trim();
    document.getElementById('edit-sex').value = hasSex ? normalizeSnakeSex(snake) : '';
    document.getElementById('edit-weight').value = snake.weight || '';
    document.getElementById('edit-sire').value = snake.sire || '';
    document.getElementById('edit-dam').value = snake.dam || '';
    document.getElementById('edit-nature').value = snake.nature || '';
    document.getElementById('edit-img-url').value = snake.imgUrl || '';
    document.getElementById('edit-show-sota').checked = snake.showOnSota === true;
    document.getElementById('edit-sota-description').value = snake.sotaDescription || '';
    editingLinkedLabelUrl = getEditLinkedLabelImageUrl(snake);

    const dcNote=document.getElementById('edit-data-center-note');
    if(dcNote)dcNote.style.display=editingSnakeManaged?'block':'none';
    const lockInputIds=['edit-code','edit-morph','edit-name-en','edit-price','edit-birth','edit-sire','edit-dam'];
    const lockSelectIds=['edit-species','edit-sex','edit-nature'];
    lockInputIds.forEach(fid=>{const el=document.getElementById(fid);if(el){el.readOnly=editingSnakeManaged;el.style.background=editingSnakeManaged?'#f2f0ec':'';el.style.color=editingSnakeManaged?'#80766d':'';}});
    lockSelectIds.forEach(fid=>{const el=document.getElementById(fid);if(el){el.disabled=editingSnakeManaged;el.style.background=editingSnakeManaged?'#f2f0ec':'';el.style.color=editingSnakeManaged?'#80766d':'';}});
    const tagWrap=document.getElementById('edit-tags-wrap'), tagInput=document.getElementById('edit-tags-input');
    if(tagWrap){tagWrap.style.pointerEvents=editingSnakeManaged?'none':'';tagWrap.style.opacity=editingSnakeManaged?'.55':'1';}
    if(tagInput)tagInput.disabled=editingSnakeManaged;
    ['edit-name-zh','edit-weight'].forEach(fid=>{const el=document.getElementById(fid);if(el){el.readOnly=false;el.disabled=false;el.style.background='';el.style.color='';}});
    const frozenEdit=document.getElementById('edit-frozen');
    if(frozenEdit){frozenEdit.disabled=false;frozenEdit.style.background='';frozenEdit.style.color='';}

    if (snake.imgUrl) {
      applyEditPhotoUrl(snake.imgUrl, 'upload');
    } else if (editingLinkedLabelUrl) {
      applyEditPhotoUrl(editingLinkedLabelUrl, 'label');
    } else {
      const statusEl = document.getElementById('edit-upload-status');
      if (statusEl) statusEl.style.display = 'none';
      applyEditPhotoUrl('', 'upload');
    }

    refreshEditLabelImageBox(editingLinkedLabelUrl);
    const imgStatus=document.getElementById('edit-upload-status');
    if(imgStatus) imgStatus.style.display='none';
    renderEditTags();
    editFormOpened = readEditStateForm();
    document.getElementById('edit-modal-overlay').classList.add('show');
    showPrivateAmounts(snake);
  };

  // 有銷售紀錄的看銷售紀錄就好；沒有的，在這裡顯示存在後台的成本和成交價
  async function showPrivateAmounts(snake) {
    const box = document.getElementById('edit-private-amounts');
    box.hidden = true;
    if (snake.imSaleId) return;
    try {
      const text = amountsText(await readAmounts({ sdk: reliabilitySDK, db, snakeId: String(snake.id) }));
      if (editingSnakeId !== snake.id || !text) return; // 等資料的時候可能已經換一隻
      box.textContent = `🔒 只有後台看得到：${text}`;
      box.hidden = false;
    } catch (error) { console.warn('[amounts] read failed', error); }
  }

  // T-0076：表單上跟「官網狀態或價格」有關的欄位。
  const EDIT_STATE_INPUTS = { status: 'edit-status', price: 'edit-price', specialPrice: 'edit-special-price',
    auctionUrl: 'edit-auction-url', auctionEnd: 'edit-auction-end', auctionDescription: 'edit-auction-description' };
  function readEditStateForm() {
    return Object.fromEntries(Object.entries(EDIT_STATE_INPUTS).map(([key, id]) => [key, document.getElementById(id)?.value ?? '']));
  }

  // 存檔時發現別處剛改過：你沒動的欄位換成最新的，你也改了的才問。
  // 回傳 { merged: 用了別處最新值的說明, kept: 你選擇保留自己的說明 }；取消或擋下回傳 null。
  async function mergeEditConflict() {
    const latest = await readLatestSnake(editingSnakeId);
    const formNow = readEditStateForm();
    const plan = planEditConflict({ openedToken: editExpectedState, latest, formOpened: editFormOpened || {}, formNow, managed: editingSnakeManaged });
    if (plan.blocked) { await showAlert(plan.blocked); return null; }
    const changes = describeStateChanges(plan.rows);
    let choices = {};
    if (plan.conflicts.length) {
      choices = await askChoices({
        message: `這隻剛在別處被改過，${plan.conflicts.length > 1 ? '這幾欄' : '這一欄'}你也改了，要用哪個？\n你改的其他內容會照樣存。`,
        notes: changes.map(text => '別處改的：' + text),
        groups: plan.conflicts.map(c => ({ key: c.key, label: c.label, options: [
          { value: 'latest', text: '用最新的：' + formatStateValue(c.key, c.latest) },
          { value: 'mine', text: '用我改的：' + formatStateValue(c.key, c.mine) }
        ] })),
        ok: '存檔', cancel: '回到表單'
      });
      if (!choices) return null;
    }
    const values = resolveEditConflict(plan, choices, formNow);
    for (const [key, id] of Object.entries(EDIT_STATE_INPUTS)) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.value = values[key];
      // 價格欄只在「跟最新的不一樣」時才會送出，所以把比較基準換成最新的價格。
      if (key === 'price' || key === 'specialPrice') el.defaultValue = plan.latestForm[key];
    }
    editExpectedState = plan.token;
    editFormOpened = { ...plan.latestForm };
    const mine = plan.conflicts.filter(c => choices[c.key] === 'mine');
    return {
      merged: describeStateChanges(plan.rows.filter(r => !mine.some(c => c.key === r.key))),
      kept: mine.map(c => `${c.label}用你改的 ${formatStateValue(c.key, c.mine)}`)
    };
  }

  window.closeEditModal = () => {
    const closingId = editingSnakeId;
    document.getElementById('edit-modal-overlay').classList.remove('show');
    editingSnakeId = null;
    editingSnakeManaged = false;
    editingSnakeSaleId = '';
    editingSnakeCode = '';
    editingLinkedLabelUrl = '';
    if (window._editLabelGeneratorContext?.snakeId === closingId) window._editLabelGeneratorContext = null;
  };

  window.handleEditImageUpload = async (input) => {
    const file = input.files[0];
    if (!file) return;
    const statusEl = document.getElementById('edit-upload-status');
    const preview = document.getElementById('edit-upload-preview');
    const placeholder = document.getElementById('edit-upload-placeholder');
    statusEl.style.display = 'block';
    statusEl.textContent = '上傳中...';
    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', CLOUDINARY_PRESET);
    try {
      const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/image/upload`, { method:'POST', body:formData });
      const data = await res.json();
      document.getElementById('edit-img-url').value = data.secure_url;
      preview.src = data.secure_url;
      preview.style.display = 'block';
      placeholder.textContent = '點擊更換照片';
      statusEl.textContent = '✅ 上傳成功！';
      setTimeout(() => { statusEl.style.display = 'none'; }, 2000);
    } catch(e) {
      statusEl.textContent = '❌ 上傳失敗';
    }
  };

  function buildEditPayload() {
      const updatePayload = editingSnakeManaged ? {
        nameZh: document.getElementById('edit-name-zh').value.trim(),
        weight: document.getElementById('edit-weight').value.trim(),
        frozen: document.getElementById('edit-frozen').value,
        status: document.getElementById('edit-status').value,
        publicVisible: document.getElementById('edit-status').value !== 'ready',
        publicStatus: document.getElementById('edit-status').value === 'ready' ? 'sale' : document.getElementById('edit-status').value,
        auctionUrl: document.getElementById('edit-auction-url').value.trim(),
        auctionEnd: document.getElementById('edit-auction-end').value || '',
        auctionDescription: document.getElementById('edit-auction-description').value.trim(),
        imgUrl: document.getElementById('edit-img-url').value,
        showOnSota: document.getElementById('edit-species').value === 'ball_python' && document.getElementById('edit-show-sota').checked,
        sotaDescription: document.getElementById('edit-sota-description').value.trim(),
        updatedAt: serverTimestamp(),
      } : {
        code: document.getElementById('edit-code').value.trim(),
        morph: document.getElementById('edit-morph').value.trim(),
        species: document.getElementById('edit-species').value,
        nameZh: document.getElementById('edit-name-zh').value.trim(),
        nameEn: document.getElementById('edit-name-en').value.trim(),
        tags: editTags,
        status: document.getElementById('edit-status').value,
        auctionUrl: document.getElementById('edit-auction-url').value.trim(),
        auctionEnd: document.getElementById('edit-auction-end').value || '',
        auctionDescription: document.getElementById('edit-auction-description').value.trim(),
        birth: document.getElementById('edit-birth').value.trim(),
        frozen: document.getElementById('edit-frozen').value,
        sex: document.getElementById('edit-sex').value,
        weight: document.getElementById('edit-weight').value.trim(),
        sire: document.getElementById('edit-sire').value.trim(),
        dam: document.getElementById('edit-dam').value.trim(),
        nature: document.getElementById('edit-nature').value,
        imgUrl: document.getElementById('edit-img-url').value,
        showOnSota: document.getElementById('edit-species').value === 'ball_python' && document.getElementById('edit-show-sota').checked,
        sotaDescription: document.getElementById('edit-sota-description').value.trim(),
        updatedAt: serverTimestamp(),
      };
      const priceInput = document.getElementById('edit-price');
      const specialPriceInput = document.getElementById('edit-special-price');
      const basePriceChanged = !editingSnakeManaged && priceInput.value !== priceInput.defaultValue;
      if (basePriceChanged) updatePayload.price = priceInput.value.trim();
      if (basePriceChanged || specialPriceInput.value !== specialPriceInput.defaultValue) {
        updatePayload.specialPrice = specialPriceInput.value.trim() || priceInput.value.trim();
      }
      const exclusionInput = document.getElementById('edit-auto-markdown-excluded');
      if (exclusionInput.checked !== exclusionInput.defaultChecked) {
        updatePayload.autoMarkdownExcluded = exclusionInput.checked;
      }
      return updatePayload;
  }

  window.saveEdit = async () => {
    if (!editingSnakeId || editSaving) return;
    editSaving = true;
    const btn = document.getElementById('edit-save-btn');
    btn.disabled = true; btn.textContent = '儲存中...';
    const merged = new Set(), kept = new Set();
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const updatePayload = buildEditPayload();
        let saved;
        try {
          saved = await window.saveCatalogChange(editingSnakeId, updatePayload, editExpectedState);
        } catch (e) {
          // T-0076：別處剛改過 → 合併後自動再存一次，不用關掉表單重填。
          if (!isWebsiteStateConflict(e)) throw e;
          const result = await mergeEditConflict();
          if (!result) return;
          result.merged.forEach(text => merged.add(text));
          result.kept.forEach(text => kept.add(text));
          continue;
        }
        if (!saved) return;
        if (editingSnakeManaged && typeof window.imSyncEditableSnakeFields === 'function') {
          await window.imSyncEditableSnakeFields({
            saleDocId: editingSnakeSaleId,
            code: editingSnakeCode,
            nameZh: updatePayload.nameZh,
            weight: updatePayload.weight,
            frozen: updatePayload.frozen,
          });
        }
        const notes = [];
        if (merged.size) notes.push(`也合併了別處剛改的：${[...merged].join('、')}`);
        if (kept.size) notes.push([...kept].join('、'));
        showToast(notes.length ? `✅ 已儲存，${notes.join('；')}` : '✅ 已儲存！名稱、體重、冷凍設定已同步至相關紀錄');
        closeEditModal();
        loadSnakes(true).catch(e=>console.warn('[snakes] edit reconcile failed',e));
        return;
      }
      throw new Error('這隻一直在別處被改，請稍後再試一次');
    } catch(e) {
      showToast('❌ 儲存失敗：' + e.message);
    }
    finally { editSaving = false; btn.disabled = false; btn.textContent = '儲存變更'; }
  };


// 「所有個體」不再提供獨立隱藏／還原；顯示狀態由銷售紀錄與官網設定統一管理。

window.goToSaleRecordFromSnake = async (saleDocId, searchText='') => {
  closeModal();
  const salesBtn=[...document.querySelectorAll('.sidebar-btn')].find(b=>(b.getAttribute('onclick')||'').includes("showPage('im-sales'"));
  showPage('im-sales', salesBtn || null);
  const archiveSel=document.getElementById('im-f-sales-archive');
  if(archiveSel) archiveSel.value='all';
  const q=document.getElementById('im-q-sales');
  if(q) q.value=searchText||'';
  await imLoadAndRender('sales');
  if(q && !q.value){
    const r=(IM.sales||[]).find(x=>String(x._id)===String(saleDocId));
    if(r){
      q.value=r.saleId||r.gene||'';
      imRenderTable('sales');
    }
  }
};

window.confirmPermanentSnakeDelete = (id) => {
  const s=allSnakes.find(x=>String(x.id)===String(id));
  if(!s)return;
  const linked=!!(s.fromIM===true && s.imSaleId);
  const safeName=(s.nameZh||s.morph||s.code||'這筆個體').replace(/</g,'&lt;');
  if(linked){
    document.getElementById('modal-body').innerHTML=`
      <div class="modal-title" style="color:#8b0000">請從銷售紀錄刪除</div>
      <p style="font-size:13px;line-height:1.8;color:var(--text)">
        <b>${safeName}</b> 是由「銷售紀錄」同步建立的個體資料。<br>
        要把這筆資料完整拿掉，必須從銷售紀錄永久刪除；刪除後，「所有個體」中的同步資料也會一起移除。
      </p>
      <div style="padding:10px 12px;background:#fff5ef;border:1px solid #e9c7b5;border-radius:6px;font-size:11px;line-height:1.7;color:#7b3a20;margin-bottom:14px">
        ⚠️ 這裡不再提供直接刪除同步鏡像，避免銷售紀錄仍存在時資料被重新建立。
      </div>
      <div class="modal-actions" style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
        <button class="cancel-btn" onclick="closeModal()">取消</button>
        <button class="confirm-btn" onclick="goToSaleRecordFromSnake('${String(s.imSaleId).replace(/'/g,"\\'")}','${String(s.code||'').replace(/'/g,"\\'")}')">前往銷售紀錄</button>
      </div>`;
    document.getElementById('modal-overlay').classList.add('show');
    return;
  }
  document.getElementById('modal-body').innerHTML=`
    <div class="modal-title" style="color:#8b0000">永久刪除</div>
    <p style="font-size:13px;line-height:1.8;color:var(--text)">
      確定永久刪除 <b>${safeName}</b> 嗎？<br>
      此操作無法復原。
    </p>
    <div class="modal-actions" style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
      <button class="cancel-btn" onclick="closeModal()">取消</button>
      <button class="confirm-btn" style="background:#8b0000" onclick="permanentDeleteSnake('${id}')">永久刪除</button>
    </div>`;
  document.getElementById('modal-overlay').classList.add('show');
};

window.permanentDeleteSnake = async (id) => {
  const s=allSnakes.find(x=>String(x.id)===String(id));
  if(!s)return;
  if(s.fromIM===true && s.imSaleId){
    showToast('⚠️ 同步個體請從「銷售紀錄」永久刪除');
    return;
  }
  try{
    await deleteDoc(doc(db,'snakes',id));
    allSnakes=allSnakes.filter(x=>String(x.id)!==String(id));
    window.allSnakes=allSnakes;
    closeModal();
    renderSnakes();
    showToast('🗑️ 已永久刪除這筆所有個體資料');
  }catch(e){
    console.error(e);
    showToast('❌ 永久刪除失敗：'+e.message);
  }
};

// ── POST MODAL ─────────────────────────────────────
const LINE_INVITE = 'https://line.me/ti/g2/snAAggkOml4oh5TqqSyDUiN6yVpuIjB6-BDUkA?utm_source=invitation&utm_medium=link_copy&utm_campaign=default';
let _postSnake = null;

window.openPostModal = (id) => {
  _postSnake = allSnakes.find(s => s.id === id);
  if (!_postSnake) return;

  // 預帶結標時間（若有）
  const auctionEnd = _postSnake.auctionEnd || '';
  let endText = '';
  if (auctionEnd) {
    const d = new Date(auctionEnd);
    const weekdays = ['日','一','二','三','四','五','六'];
    endText = `${d.getMonth()+1}/${d.getDate()}（週${weekdays[d.getDay()]}）${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
  }
  document.getElementById('post-start-price').value = '';
  document.getElementById('post-end-time').value = endText;
  document.getElementById('post-platform').value = 'line';
  document.getElementById('post-copy-msg').style.display = 'none';

  refreshPostDraft();
  document.getElementById('post-modal-overlay').classList.add('show');
};

window.refreshPostDraft = () => {
  if (!_postSnake) return;
  const s = _postSnake;
  const startPrice = document.getElementById('post-start-price').value || '0';
  const endTime = document.getElementById('post-end-time').value || '（待公告）';
  const platform = document.getElementById('post-platform').value;

  // 年份
  const year = s.birth ? s.birth.split('/')[0] : (s.year || new Date().getFullYear());
  // 冷凍描述
  const frozenMap = {'是':'活體及冷凍都接受', '否':'只接受活體', '看心情':'活體及冷凍都吃的乖寶寶'};
  const frozenText = frozenMap[s.frozen] || '活體及冷凍都吃的乖寶寶';
  // 基因標籤文字
  const tagsText = (s.tags||[]).join(' ');

  let draft = '';

  if (platform === 'line') {
    draft = `${year}年${s.nameZh || s.morph}
基因名：
${year} ${s.morph || tagsText}
${frozenText}
適合當寵物或是未來有興趣走繁殖的新手
(${Number(startPrice).toLocaleString()})元起標
結標時間：${endTime}
喜歡可以入群參與競標唷
您已被邀請加入「hm.pythons 球蟒」！請點選以下連結加入社群！
${LINE_INVITE}`;
  } else if (platform === 'ig') {
    const hashtags = '#球蟒 #ballpython #競標 #hmpythons #reptile #爬蟲 #' + (s.tags||[]).join(' #');
    draft = `🐍【競標開跑】${s.nameZh || s.morph}

編號｜${s.code || '—'}
基因｜${s.morph || tagsText}
${frozenText}

⏳ 結標：${endTime}
💰 起標：NT$${Number(startPrice).toLocaleString()}

連結在限動 👆

${hashtags}`;
  } else {
    // Facebook
    draft = `🐍 【競標中】${s.nameZh || s.morph}

編號：${s.code || '—'}
基因：${year} ${s.morph || tagsText}
${frozenText}，適合寵物或育種新手 🌱

💰 起標：${Number(startPrice).toLocaleString()} 元
⏰ 結標：${endTime}

想參與競標，歡迎加入我們的 Line 社群：
${LINE_INVITE}

有問題歡迎私訊 👋 hm.pythons`;
  }

  document.getElementById('post-draft-text').value = draft;
};

window.copyPostDraft = () => {
  const text = document.getElementById('post-draft-text').value;
  navigator.clipboard.writeText(text).then(() => {
    const msg = document.getElementById('post-copy-msg');
    msg.style.display = 'block';
    setTimeout(() => { msg.style.display = 'none'; }, 2500);
  }).catch(() => {
    // fallback
    const ta = document.getElementById('post-draft-text');
    ta.select(); document.execCommand('copy');
    showToast('✅ 已複製！');
  });
};

window.closePostModal = () => {
  document.getElementById('post-modal-overlay').classList.remove('show');
  _postSnake = null;
};


// ===========================================
// 繁殖組：兩份「一般個體資料」放在同一張卡
// ===========================================
let breedingGroups = [];
let editingBreedingGroupId = null;
let bgTags = { male: [], female: [] };

function bgEsc(v) {
  return String(v ?? '')
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#039;');
}


let bgSelectionMode = false;
let bgSelectionIds = new Set();
let bgSelectionEditingId = null;

function bgSnakeSex(s) {
  const raw = String(s?.sex || s?.gender || '').trim().toUpperCase();
  if (['M','MALE','公','男生'].includes(raw)) return 'M';
  if (['F','FEMALE','母','女生'].includes(raw)) return 'F';

  const name = String(s?.nameZh || '');
  if (/[（(]\s*(公|男生)\s*[）)]\s*$/.test(name)) return 'M';
  if (/[（(]\s*(母|女生)\s*[）)]\s*$/.test(name)) return 'F';
  return '';
}

function bgResolveSide(group, side) {
  const refId = group?.[`${side}Id`];
  if (refId) {
    const snake = allSnakes.find(s => s.id === refId);
    if (snake) return {...snake, sex: side === 'male' ? 'M' : 'F'};
  }
  return bgNormalizeSide(group, side);
}

function bgReferencedIds(exceptGroupId=null) {
  const ids = new Set();
  breedingGroups.forEach(g => {
    if (exceptGroupId && g.id === exceptGroupId) return;
    if (g.maleId) ids.add(String(g.maleId));
    if (g.femaleId) ids.add(String(g.femaleId));
  });
  return ids;
}

function bgUpdateSelectionBar() {
  const bar = document.getElementById('bg-selection-bar');
  const count = document.getElementById('bg-selection-count');
  const btn = document.getElementById('bg-merge-btn');
  if (!bar) return;

  bar.style.display = bgSelectionMode ? 'flex' : 'none';
  if (count) count.textContent = `已選 ${bgSelectionIds.size} / 2`;
  if (btn) {
    btn.disabled = bgSelectionIds.size !== 2;
    btn.style.opacity = bgSelectionIds.size === 2 ? '1' : '.45';
    btn.textContent = bgSelectionEditingId ? '更新繁殖組' : '合併成繁殖組';
  }
}

window.startBreedingGroupSelection = () => {
  currentFilter = 'all';
  bgSelectionMode = true;
  bgSelectionEditingId = null;
  bgSelectionIds = new Set();
  bgUpdateSelectionBar();
  renderSnakes();
};

window.editBreedingGroupSelection = (groupId) => {
  const g = breedingGroups.find(x => x.id === groupId);
  if (!g) return;

  // 舊版不是用個體 ID 建立的繁殖組，仍可使用原本完整編輯畫面。
  if (!g.maleId || !g.femaleId) {
    openBreedingGroupModal(groupId);
    return;
  }

  currentFilter = 'all';
  bgSelectionMode = true;
  bgSelectionEditingId = groupId;
  bgSelectionIds = new Set([String(g.maleId), String(g.femaleId)]);
  bgUpdateSelectionBar();
  renderSnakes();
};

window.cancelBreedingGroupSelection = () => {
  bgSelectionMode = false;
  bgSelectionEditingId = null;
  bgSelectionIds.clear();
  bgUpdateSelectionBar();
  renderSnakes();
};

window.toggleBreedingGroupSnake = (id, checked) => {
  id = String(id);

  if (checked) {
    if (bgSelectionIds.size >= 2 && !bgSelectionIds.has(id)) {
      showToast('❌ 一個繁殖組只能選 2 隻');
      renderSnakes();
      return;
    }
    bgSelectionIds.add(id);
  } else {
    bgSelectionIds.delete(id);
  }

  bgUpdateSelectionBar();
};

window.saveBreedingGroupSelection = async () => {
  if (bgSelectionIds.size !== 2) {
    showToast('❌ 請選 2 隻個體');
    return;
  }

  const selected = [...bgSelectionIds]
    .map(id => allSnakes.find(s => String(s.id) === String(id)))
    .filter(Boolean);

  if (selected.length !== 2) {
    showToast('❌ 找不到選取的個體，請重新選擇');
    return;
  }

  const male = selected.find(s => bgSnakeSex(s) === 'M');
  const female = selected.find(s => bgSnakeSex(s) === 'F');

  if (!male || !female) {
    showToast('❌ 請選 1 隻公蛇＋1 隻母蛇；個體性別需先在編輯資料中設定');
    return;
  }

  const alreadyGrouped = bgReferencedIds(bgSelectionEditingId);
  if (alreadyGrouped.has(String(male.id)) || alreadyGrouped.has(String(female.id))) {
    showToast('❌ 其中一隻已經在其他繁殖組裡');
    return;
  }

  const pairKey = [String(male.id), String(female.id)].sort().join('|');
  const oldGroup = bgSelectionEditingId ? breedingGroups.find(g => g.id === bgSelectionEditingId) : null;
  let rows = bgLoadLocalPairs();

  if (bgSelectionEditingId) {
    rows = rows.filter(g => {
      const id = g.id || [String(g.maleId), String(g.femaleId)].sort().join('|');
      return id !== bgSelectionEditingId;
    });
  }

  rows = rows.filter(g => {
    const id = g.id || [String(g.maleId), String(g.femaleId)].sort().join('|');
    return id !== pairKey;
  });

  try {
    const cloudId = await bgUpsertCloudPair(male.id, female.id, oldGroup);

    rows.push({
      id: pairKey,
      maleId: male.id,
      femaleId: female.id,
      savedAt: new Date().toISOString(),
      _docId: cloudId
    });
    bgSaveLocalPairs(rows);
  } catch (e) {
    console.error('[breedingGroups] cloud save error', e);
    showToast('❌ 繁殖組無法同步到官網：' + e.message);
    return;
  }

  const wasEditing = !!bgSelectionEditingId;
  bgSelectionMode = false;
  bgSelectionEditingId = null;
  bgSelectionIds.clear();
  bgUpdateSelectionBar();

  showToast(wasEditing ? '✅ 繁殖組已更新並同步官網' : '✅ 已合併成繁殖組並同步官網');
  await loadSnakes(true);
};

function bgNormalizeSide(group, side) {
  const fixedSex = side === 'male' ? 'M' : 'F';
  if (group?.[side] && typeof group[side] === 'object') {
    return { sex: fixedSex, tags: [], ...group[side] };
  }
  // 相容前一版已經建立的簡易繁殖組資料
  if (side === 'male') {
    return {
      imgUrl: group?.maleImgUrl || '', code:'', morph:'', species:'ball_python',
      nameZh: group?.maleName || '', nameEn:'', tags:[], status:'sale', price:'',
      auctionUrl:'', auctionEnd:'', sex:'M', birth:'', weight:'', frozen:'', sire:'', dam:'', nature:''
    };
  }
  return {
    imgUrl: group?.femaleImgUrl || '', code:'', morph:'', species:'ball_python',
    nameZh: group?.femaleName || '', nameEn:'', tags:[], status:'sale', price:'',
    auctionUrl:'', auctionEnd:'', sex:'F', birth:'', weight:'', frozen:'', sire:'', dam:'', nature:''
  };
}

window.loadBreedingGroups = async () => {
  await loadSnakes();
};

function bgRenderTags(side) {
  const wrap = document.getElementById(`bg-${side}-tags-wrap`);
  const input = document.getElementById(`bg-${side}-tags-input`);
  if (!wrap || !input) return;
  wrap.querySelectorAll('.tag-chip').forEach(el => el.remove());
  bgTags[side].forEach((tag, idx) => {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    chip.innerHTML = `${bgEsc(tag)} <span onclick="event.stopPropagation();bgRemoveTag('${side}',${idx})">×</span>`;
    wrap.insertBefore(chip, input);
  });
}

window.bgHandleTagInput = (e, side) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const value = e.target.value.trim();
  if (!value) return;
  if (!bgTags[side].includes(value)) bgTags[side].push(value);
  e.target.value = '';
  bgRenderTags(side);
};

window.bgRemoveTag = (side, idx) => {
  bgTags[side].splice(idx, 1);
  bgRenderTags(side);
};

function bgSetPreview(side, url) {
  const preview = document.getElementById(`bg-${side}-preview`);
  const placeholder = document.getElementById(`bg-${side}-placeholder`);
  const hidden = document.getElementById(`bg-${side}-imgUrl`);
  if (hidden) hidden.value = url || '';
  if (preview) {
    if (url) {
      preview.src = url;
      preview.style.display = 'block';
      if (placeholder) placeholder.style.display = 'none';
    } else {
      preview.removeAttribute('src');
      preview.style.display = 'none';
      if (placeholder) placeholder.style.display = 'block';
    }
  }
}

function bgFillSide(side, data) {
  const fields = ['code','morph','species','nameZh','nameEn','status','price','auctionUrl','auctionEnd','birth','weight','frozen','sire','dam','nature'];
  fields.forEach(field => {
    const el = document.getElementById(`bg-${side}-${field}`);
    if (el) el.value = data?.[field] ?? (field === 'species' ? 'ball_python' : field === 'status' ? 'sale' : '');
  });
  bgTags[side] = Array.isArray(data?.tags) ? [...data.tags] : [];
  bgRenderTags(side);
  bgSetPreview(side, data?.imgUrl || '');
}

function bgReadSide(side) {
  const get = field => document.getElementById(`bg-${side}-${field}`)?.value ?? '';
  return {
    imgUrl: get('imgUrl').trim(),
    code: get('code').trim(),
    morph: get('morph').trim(),
    species: get('species') || 'ball_python',
    nameZh: get('nameZh').trim(),
    nameEn: get('nameEn').trim(),
    tags: [...bgTags[side]],
    status: get('status') || 'sale',
    price: get('price').trim(),
    auctionUrl: get('auctionUrl').trim(),
    auctionEnd: get('auctionEnd') || '',
    sex: side === 'male' ? 'M' : 'F',
    birth: get('birth').trim(),
    weight: get('weight').trim(),
    frozen: get('frozen'),
    sire: get('sire').trim(),
    dam: get('dam').trim(),
    nature: get('nature')
  };
}

window.openBreedingGroupModal = (id=null) => {
  editingBreedingGroupId = id;
  const group = id ? breedingGroups.find(x => x.id === id) : null;
  const male = bgNormalizeSide(group, 'male');
  const female = bgNormalizeSide(group, 'female');

  document.getElementById('breeding-group-modal-title').textContent = id ? '編輯繁殖組' : '新增繁殖組';
  bgFillSide('male', male);
  bgFillSide('female', female);

  ['male','female'].forEach(side => {
    const status = document.getElementById(`bg-${side}-upload-status`);
    if (status) { status.style.display='none'; status.textContent=''; }
    const input = document.getElementById(`bg-${side}-input`);
    if (input) input.value='';
  });

  document.getElementById('breeding-group-modal-overlay').classList.add('show');
};

window.closeBreedingGroupModal = () => {
  document.getElementById('breeding-group-modal-overlay').classList.remove('show');
  editingBreedingGroupId = null;
};

window.bgUploadImage = async (input, side) => {
  const file = input.files?.[0];
  if (!file) return;
  const status = document.getElementById(`bg-${side}-upload-status`);
  if (status) { status.style.display='block'; status.textContent='上傳中...'; }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', CLOUDINARY_PRESET);
  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/image/upload`, {method:'POST', body:formData});
    const data = await res.json();
    if (!res.ok || !data.secure_url) throw new Error(data?.error?.message || 'Cloudinary 上傳失敗');
    bgSetPreview(side, data.secure_url);
    if (status) status.textContent='✅ 上傳成功';
  } catch (e) {
    console.error('[breedingGroups] upload error', e);
    if (status) status.textContent='❌ 上傳失敗：' + e.message;
  }
};

window.saveBreedingGroup = async () => {
  const male = bgReadSide('male');
  const female = bgReadSide('female');

  const missing = [];
  if (!male.imgUrl) missing.push('公蛇照片');
  if (!male.nameZh) missing.push('公蛇中文名稱');
  if (!female.imgUrl) missing.push('母蛇照片');
  if (!female.nameZh) missing.push('母蛇中文名稱');
  if (missing.length) {
    showToast('❌ 請補上：' + missing.join('、'));
    return;
  }

  const btn = document.getElementById('bg-save-btn');
  btn.disabled = true;
  btn.textContent = '儲存中...';
  const data = { male, female, updatedAt: serverTimestamp() };

  try {
    if (editingBreedingGroupId) {
      throw new Error('請使用「從現有個體勾選合併」功能');
      showToast('✅ 繁殖組已更新');
    } else {
      throw new Error('請使用「從現有個體勾選合併」功能');
      showToast('✅ 繁殖組已新增');
    }
    closeBreedingGroupModal();
    await loadSnakes(true);
  } catch (e) {
    console.error('[breedingGroups] save error', e);
    showToast('❌ 儲存失敗：' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '儲存繁殖組';
  }
};

window.deleteBreedingGroup = async (id) => {
  const g = breedingGroups.find(x => x.id === id);
  if (!g) return;

  const male = allSnakes.find(s => String(s.id) === String(g.maleId));
  const female = allSnakes.find(s => String(s.id) === String(g.femaleId));
  const name = `${male?.nameZh || male?.morph || '公蛇'} × ${female?.nameZh || female?.morph || '母蛇'}`;

  if (!await askConfirm(`確定解除繁殖組「${name}」嗎？\n只解除組合，不會刪除任何個體。`)) return;

  const rows = bgLoadLocalPairs().filter(x => {
    const rowId = x.id || [String(x.maleId), String(x.femaleId)].sort().join('|');
    return rowId !== id;
  });

  try {
    await unlinkPair({ sdk: reliabilitySDK, db, group: g });
    bgSaveLocalPairs(rows);
    showToast('✅ 已解除繁殖組，官網同步完成');
    await loadSnakes(true);
  } catch (e) {
    console.error('[breedingGroups] remove error', e);
    showToast('❌ 解除失敗：' + e.message);
  }
};


// Permanent automatic markdown ------------------------------------------------
const AUTO_MARKDOWN_REF = doc(db, 'im_cost_params', 'auto_markdown');

function amdPriceNumber(s) {
  return effectiveSalePrice(s || {});
}
function amdNowIso() { return new Date().toISOString(); }
function amdMsFromConfig(cfg) {
  const value = Math.max(1, Number(cfg.intervalValue || 1));
  return value * (cfg.intervalUnit === 'hours' ? 3600000 : 86400000);
}
function amdFormatTime(v) {
  if (!v) return '尚未排程';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone:'Asia/Taipei', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hour12:false
  }).format(d);
}
function amdCountdownText(v) {
  if (!v) return '尚未排程';
  const target = new Date(v).getTime();
  if (!Number.isFinite(target)) return '—';
  let diff = target - Date.now();
  if (diff <= 0) return '即將執行…';

  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  const hh = String(hours).padStart(2,'0');
  const mm = String(mins).padStart(2,'0');
  const ss = String(secs).padStart(2,'0');
  return days > 0 ? `${days}天 ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`;
}
function amdUpdateCountdownDisplay() {
  const countdown = document.getElementById('amd-next-run');
  const absolute = document.getElementById('amd-next-run-at');
  if (!countdown) return;

  if (!autoMarkdownConfig.enabled) {
    countdown.textContent = '未啟用';
    if (absolute) absolute.textContent = '—';
    return;
  }
  countdown.textContent = amdCountdownText(autoMarkdownConfig.nextRunAt);
  if (absolute) {
    absolute.textContent = autoMarkdownConfig.nextRunAt
      ? `預定：${amdFormatTime(autoMarkdownConfig.nextRunAt)}`
      : '尚未排程';
  }
}
function amdRoundTo10(n) {
  return Math.max(0, Math.round((Number(n) || 0) / 10) * 10);
}
function amdEsc(s) {
  return String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}
function amdIsCandidate(s) {
  if (s.status !== 'sale' || s.breedingPartnerId || s.autoMarkdownExcluded === true) return false;
  const price = amdPriceNumber(s);
  const individualFloor = autoMarkdownConfig.individualFloors?.[String(s.id)];
  if (individualFloor != null && (!Number.isSafeInteger(individualFloor) || individualFloor < 0)) return false;
  if (price === null || price <= Math.max(0, Number(autoMarkdownConfig.floorPrice || 0), individualFloor ?? 0)) return false;
  return !autoMarkdownConfig.onceOnly || !(Number(s.autoMarkdownCount || 0) > 0);
}
function amdCandidates() {
  return allSnakes.filter(amdIsCandidate);
}
function amdShuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
async function loadAutoMarkdownConfig(force=false) {
  if (autoMarkdownLoaded && !force) return autoMarkdownConfig;
  try {
    const snap = await getDoc(AUTO_MARKDOWN_REF);
    if (snap.exists()) {
      const d = snap.data() || {};
      autoMarkdownConfig = {
        enabled:!!d.enabled,
        intervalValue:Math.max(1, Number(d.intervalValue || 7)),
        intervalUnit:d.intervalUnit === 'hours' ? 'hours' : 'days',
        quantity:Math.max(1, Math.min(50, Number(d.quantity || 3))),
        minPct:Math.max(1, Math.min(90, Number(d.minPct || 5))),
        maxPct:Math.max(1, Math.min(90, Number(d.maxPct || 15))),
        floorPrice:Math.max(0, Number(d.floorPrice || 0)),
        individualFloors: d.individualFloors || {},
        onceOnly:d.onceOnly !== false,
        nextRunAt:String(d.nextRunAt || ''),
        lastRunAt:String(d.lastRunAt || ''),
        history:Array.isArray(d.history) ? d.history.slice(0,100) : [],
        lastResult: d.lastResult || null
      };
    }
  } catch(e) {
    console.warn('[autoMarkdown] load failed', e);
  }
  autoMarkdownLoaded = true;
  return autoMarkdownConfig;
}

async function persistAutoMarkdownConfig(settings = null) {
  autoMarkdownConfig = await saveMarkdownSettings({ sdk: reliabilitySDK, db, configRef: AUTO_MARKDOWN_REF, settings });
}

async function executeAutoMarkdown(reason='scheduled') {
  if (autoMarkdownRunning) return false;
  autoMarkdownRunning = true;
  try {
    await loadAutoMarkdownConfig();
    const result = await runMarkdownRound({
      sdk: reliabilitySDK, db, configRef: AUTO_MARKDOWN_REF,
      expectedNextRunAt: autoMarkdownConfig.nextRunAt,
      overrides: autoMarkdownConfig, reason, candidates: amdShuffle(allSnakes), priceOf: amdPriceNumber,
      eligible: (snake, config) => snake.status === 'sale' && !snake.breedingPartnerId && snake.autoMarkdownExcluded !== true &&
        amdPriceNumber(snake) > config.floorPrice && (!config.onceOnly || !(Number(snake.autoMarkdownCount || 0) > 0))
    });
    autoMarkdownConfig = result.config;
    for (const row of result.rows) {
      const snake = allSnakes.find(item => String(item.id) === row.id);
      if (snake) Object.assign(snake, { specialPrice: String(row.newPrice), autoMarkdownCount: (Number(snake.autoMarkdownCount) || 0) + 1 });
    }
    if (result.skipped) window.showToast?.('ℹ️ ' + result.skipped);
    return result.changed;
  } catch (error) {
    console.error('[autoMarkdown] atomic round failed', error);
    window.showToast?.('❌ 自動降價失敗，這一輪沒有套用：' + error.message);
    return false;
  } finally { autoMarkdownRunning = false; }
}

async function maybeRunAutoMarkdown() {
  await loadAutoMarkdownConfig();
  if (!autoMarkdownConfig.enabled) return false;

  const next = autoMarkdownConfig.nextRunAt ? new Date(autoMarkdownConfig.nextRunAt).getTime() : 0;
  if (!next) {
    await persistAutoMarkdownConfig();
    return false;
  }
  if (Date.now() >= next) {
    const changed = await executeAutoMarkdown('scheduled');
    if (changed) window.showToast?.('📉 已自動完成一輪永久降價');
    return changed;
  }
  return false;
}

window.renderAutoMarkdownPage = async function() {
  await loadAutoMarkdownConfig(true);
  const c = autoMarkdownConfig;
  const byId = id => document.getElementById(id);
  if (byId('amd-enabled')) byId('amd-enabled').checked = !!c.enabled;
  if (byId('amd-interval-value')) byId('amd-interval-value').value = c.intervalValue;
  if (byId('amd-interval-unit')) byId('amd-interval-unit').value = c.intervalUnit;
  if (byId('amd-quantity')) byId('amd-quantity').value = c.quantity;
  if (byId('amd-min-pct')) byId('amd-min-pct').value = c.minPct;
  if (byId('amd-max-pct')) byId('amd-max-pct').value = c.maxPct;
  if (byId('amd-floor-price')) byId('amd-floor-price').value = c.floorPrice;
  if (byId('amd-once-only')) byId('amd-once-only').checked = !!c.onceOnly;
  if (byId('amd-status')) byId('amd-status').textContent = c.enabled ? '啟用中' : '未啟用';
  amdUpdateCountdownDisplay();
  let resultBox = byId('amd-reliability-status');
  if (!resultBox) { resultBox = document.createElement('div'); resultBox.id = 'amd-reliability-status'; resultBox.style.cssText = 'margin:12px 0;padding:12px;background:#f3eee4;font-size:12px;line-height:1.8'; byId('amd-history')?.before(resultBox); }
  resultBox.textContent = (IS_PREVIEW ? '離線測試資料。' : '正式資料。') + '排程由已開啟且登入的後台頁面檢查；關閉全部後台後不會準時執行，下次開啟時補檢查。每輪價格與紀錄整批寫入，跨分頁不重複。最後成功：' + (c.lastResult ? amdFormatTime(c.lastResult.at) + '，完成 ' + c.lastResult.count + ' 隻' : (c.lastRunAt ? amdFormatTime(c.lastRunAt) : '尚無紀錄'));
  if (byId('amd-candidate-count')) byId('amd-candidate-count').textContent = `${amdCandidates().length} 隻`;

  const history = byId('amd-history');
  if (history) {
    const rows = c.history || [];
    if (!rows.length) {
      history.innerHTML = '<div style="padding:24px;text-align:center;color:var(--muted);font-size:12px;">尚無降價紀錄</div>';
    } else {
      history.innerHTML = `<table class="im-table" style="width:100%"><thead><tr><th>時間</th><th>個體</th><th>原價</th><th>降幅</th><th>新價格</th></tr></thead><tbody>${
        rows.map(r => r.type === 'empty'
          ? `<tr><td>${amdFormatTime(r.at)}</td><td colspan="4" style="color:var(--muted)">${amdEsc(r.note || '無符合條件個體')}</td></tr>`
          : `<tr><td>${amdFormatTime(r.at)}</td><td><strong>${amdEsc(r.name || '-')}</strong><div style="font-size:10px;color:var(--muted)">${amdEsc(r.code || r.id || '')}</div></td><td>NT$${Number(r.oldPrice||0).toLocaleString()}</td><td><strong style="color:#a84a24">-${Number(r.pct||0)}%</strong></td><td><strong style="color:#8b1e12">NT$${Number(r.newPrice||0).toLocaleString()}</strong></td></tr>`
        ).join('')
      }</tbody></table>`;
    }
  }
};

window.saveAutoMarkdownConfig = async function() {
  const enabled = !!document.getElementById('amd-enabled')?.checked;
  const intervalValue = Math.max(1, Number(document.getElementById('amd-interval-value')?.value || 1));
  const intervalUnit = document.getElementById('amd-interval-unit')?.value === 'hours' ? 'hours' : 'days';
  const quantity = Math.max(1, Math.min(50, Number(document.getElementById('amd-quantity')?.value || 1)));
  const minPct = Math.max(1, Math.min(90, Number(document.getElementById('amd-min-pct')?.value || 1)));
  const maxPct = Math.max(1, Math.min(90, Number(document.getElementById('amd-max-pct')?.value || 1)));
  const floorPrice = Math.max(0, Number(document.getElementById('amd-floor-price')?.value || 0));
  const onceOnly = !!document.getElementById('amd-once-only')?.checked;

  if (minPct > maxPct) {
    window.showToast?.('⚠️ 最低降幅不能大於最高降幅');
    return;
  }

  try {
    await persistAutoMarkdownConfig({ enabled, intervalValue, intervalUnit, quantity, minPct, maxPct, floorPrice, onceOnly });
    window.showToast?.('✅ 自動永久降價設定已儲存');
    await renderAutoMarkdownPage();
  } catch(e) {
    console.error('[autoMarkdown] save failed', e);
    window.showToast?.('❌ 儲存失敗：' + e.message);
  }
};

window.runAutoMarkdownNow = async function() {
  if (!await askConfirm('確定立即隨機挑選待售個體並永久降價？這次修改不會自動恢復。')) return;
  await loadAutoMarkdownConfig(true);
  // 先讀畫面上的參數，方便測試尚未另外按儲存的設定
  const minPct = Math.max(1, Math.min(90, Number(document.getElementById('amd-min-pct')?.value || autoMarkdownConfig.minPct)));
  const maxPct = Math.max(1, Math.min(90, Number(document.getElementById('amd-max-pct')?.value || autoMarkdownConfig.maxPct)));
  if (minPct > maxPct) { window.showToast?.('⚠️ 最低降幅不能大於最高降幅'); return; }
  autoMarkdownConfig = {
    ...autoMarkdownConfig,
    intervalValue:Math.max(1, Number(document.getElementById('amd-interval-value')?.value || autoMarkdownConfig.intervalValue)),
    intervalUnit:document.getElementById('amd-interval-unit')?.value === 'hours' ? 'hours' : 'days',
    quantity:Math.max(1, Math.min(50, Number(document.getElementById('amd-quantity')?.value || autoMarkdownConfig.quantity))),
    minPct, maxPct,
    floorPrice:Math.max(0, Number(document.getElementById('amd-floor-price')?.value || autoMarkdownConfig.floorPrice)),
    onceOnly:!!document.getElementById('amd-once-only')?.checked
  };
  const changed = await executeAutoMarkdown('manual');
  renderSnakes();
  await renderAutoMarkdownPage();
  window.showToast?.(changed ? '✅ 已完成一輪永久降價' : 'ℹ️ 本次沒有可降價的個體');
};

// 後台倒數每秒更新。
setInterval(() => {
  amdUpdateCountdownDisplay();
}, 1000);

// 後台保持開啟時，每分鐘檢查一次排程。
setInterval(async () => {
  if (document.getElementById('admin-ui')?.style.display === 'block') {
    const changed = await maybeRunAutoMarkdown();
    if (changed) {
      renderSnakes();
      if (document.getElementById('page-specials')?.classList.contains('active')) renderAutoMarkdownPage();
    }
  }
}, 60000);


// Weekly specials ----------------------------------------------------------
function specialPriceNumber(s) {
  const raw = String(s?.price ?? '').trim();
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, '');
  return digits ? Number(digits) : null;
}
function specialBirthYear(s) {
  return String(s?.birth || '').match(/(?:19|20)\d{2}/)?.[0] || '';
}
function specialTaipeiWeek() {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'})
    .formatToParts(new Date()).reduce((a,p)=>(a[p.type]=p.value,a),{});
  const d = new Date(Date.UTC(Number(parts.year), Number(parts.month)-1, Number(parts.day)));
  const diff = (d.getUTCDay()+6)%7;
  d.setUTCDate(d.getUTCDate()-diff);
  const monday = d.toISOString().slice(0,10);
  const end = new Date(d); end.setUTCDate(end.getUTCDate()+6);
  return {key:monday,label:`${monday.replaceAll('-','/')} ～ ${end.toISOString().slice(0,10).replaceAll('-','/')}`};
}
function specialHash(str) {
  let h = 2166136261 >>> 0;
  for (let i=0;i<str.length;i++) { h ^= str.charCodeAt(i); h = Math.imul(h,16777619); }
  return h >>> 0;
}
const SPECIAL_FACTORS=[0.70,0.75,0.80,0.85];
function specialDiscountFor(id, weekKey) {
  return SPECIAL_FACTORS[specialHash(`${weekKey}|discount|${id}`)%SPECIAL_FACTORS.length];
}
function specialDiscountLabel(f) { return f===.7?'7 折':f===.75?'7.5 折':f===.8?'8 折':'8.5 折'; }
function specialGroupKey(g) {
  const raw = String(g?.id || [String(g?.maleId||''), String(g?.femaleId||'')].sort().join('|'));
  return `bg:${raw}`;
}
function specialGroupEntry(g) {
  const male = bgResolveSide(g, 'male');
  const female = bgResolveSide(g, 'female');
  if (!male?.id || !female?.id) return null;
  const mp = specialPriceNumber(male), fp = specialPriceNumber(female);
  const total = mp === null || fp === null ? null : mp + fp;
  const my = specialBirthYear(male), fy = specialBirthYear(female);
  return {
    id: specialGroupKey(g),
    itemType: 'breeding_group',
    group: g, male, female,
    status: (male.status === 'sale' && female.status === 'sale') ? 'sale' : 'inactive',
    price: total === null ? '' : String(total),
    species: male.species || female.species || 'ball_python',
    birth: my || fy || '',
    _specialYearLabel: [my,fy].filter(Boolean).join(' / '),
    _specialYears: [my,fy].filter(Boolean),
    nameZh: `繁殖組｜${male.nameZh||male.morph||'公蛇'}（公） × ${female.nameZh||female.morph||'母蛇'}（母）`,
    nameEn: 'Breeding Pair'
  };
}
function specialCandidatePool(snakes, config) {
  const year=String(config?.year||'all');
  const groupedIds=new Set();
  (breedingGroups||[]).forEach(g=>{
    if(g?.maleId) groupedIds.add(String(g.maleId));
    if(g?.femaleId) groupedIds.add(String(g.femaleId));
  });
  const individuals=snakes.filter(s=>
    s.status==='sale' && !groupedIds.has(String(s.id)) && !s.breedingPartnerId &&
    specialPriceNumber(s)!==null && (year==='all'||specialBirthYear(s)===year)
  );
  const groups=(breedingGroups||[]).map(specialGroupEntry).filter(Boolean).filter(g=>
    g.status==='sale' && specialPriceNumber(g)!==null && (year==='all'||g._specialYears.includes(year))
  );
  return [...individuals,...groups];
}
function specialResolveSelected(id, snakes) {
  const sid=String(id);
  if(sid.startsWith('bg:')) {
    const g=(breedingGroups||[]).find(x=>specialGroupKey(x)===sid);
    return g ? specialGroupEntry(g) : null;
  }
  return snakes.find(s=>String(s.id)===sid)||null;
}
function buildWeeklySpecialSnapshot(snakes, config) {
  const week=specialTaipeiWeek();
  const quantity=Math.max(1,Math.min(30,Number(config?.quantity||6)));
  const picks=specialCandidatePool(snakes,config)
    .map(s=>({s,rank:specialHash(`${week.key}|pick|${s.id}`)})).sort((a,b)=>a.rank-b.rank).slice(0,quantity).map(x=>x.s);
  const factors={}; picks.forEach(s=>factors[s.id]=specialDiscountFor(s.id,week.key));
  return {week,picks,factors};
}
function specialSlotFromItem(s, factor){
  if(!s) return null;
  if(s.itemType==='breeding_group') return {type:'breeding_group',id:String(s.id),maleId:String(s.male?.id||s.group?.maleId||''),femaleId:String(s.female?.id||s.group?.femaleId||''),factor:Number(factor)||null};
  return {type:'individual',id:String(s.id),factor:Number(factor)||null};
}
function specialResolveSlot(slot,snakes){
  if(!slot) return null;
  if(slot.type==='breeding_group'){
    const male=snakes.find(s=>String(s.id)===String(slot.maleId));
    const female=snakes.find(s=>String(s.id)===String(slot.femaleId));
    if(!male?.id||!female?.id) return null;
    const total=(specialPriceNumber(male)===null||specialPriceNumber(female)===null)?null:specialPriceNumber(male)+specialPriceNumber(female);
    const my=specialBirthYear(male),fy=specialBirthYear(female);
    return {id:String(slot.id||`bg:${[slot.maleId,slot.femaleId].sort().join('|')}`),itemType:'breeding_group',male,female,group:{maleId:slot.maleId,femaleId:slot.femaleId},status:(male.status==='sale'&&female.status==='sale')?'sale':'inactive',price:total===null?'':String(total),species:male.species||female.species||'ball_python',_specialYearLabel:[my,fy].filter(Boolean).join(' / '),_specialYears:[my,fy].filter(Boolean),nameZh:`繁殖組｜${male.nameZh||male.morph||'公蛇'}（公） × ${female.nameZh||female.morph||'母蛇'}（母）`,nameEn:'Breeding Pair'};
  }
  return snakes.find(s=>String(s.id)===String(slot.id))||null;
}
function computeWeeklySpecials(snakes, config) {
  if(!config?.enabled) return [];
  const week=specialTaipeiWeek();
  if(config.selectedWeekKey===week.key && Number(config.selectionVersion||0)>=3 && Array.isArray(config.selectedSlots)){
    return config.selectedSlots.map(slot=>{
      const s=specialResolveSlot(slot,snakes);
      if(!s) return {...slot,id:String(slot.id||''),_specialFactor:Number(slot.factor)||specialDiscountFor(String(slot.id||''),week.key),_specialSold:true,_missing:true};
      return {...s,_specialFactor:Number(slot.factor)||specialDiscountFor(s.id,week.key),_specialSold:(s.itemType==='breeding_group'?s.status!=='sale':(s.status!=='sale'||!!s.breedingPartnerId))};
    });
  }
  if(config.selectedWeekKey===week.key && Array.isArray(config.selectedIds) && Number(config.selectionVersion||0)===2){
    const factors=config.selectedFactors||{};
    return config.selectedIds.map(id=>specialResolveSelected(id,snakes)).filter(Boolean)
      .map(s=>({...s,_specialFactor:Number(factors[s.id])||specialDiscountFor(s.id,week.key),_specialSold:(s.itemType==='breeding_group'?s.status!=='sale':(s.status!=='sale'||!!s.breedingPartnerId))}));
  }
  const snap=buildWeeklySpecialSnapshot(snakes,config);
  return snap.picks.map(s=>({...s,_specialFactor:snap.factors[s.id],_specialSold:false}));
}
async function ensureWeeklySpecialSnapshot(){
  if(!specialConfig?.enabled) return;
  const week=specialTaipeiWeek();
  if(specialConfig.selectedWeekKey===week.key && Number(specialConfig.selectionVersion||0)>=3 && Array.isArray(specialConfig.selectedSlots)) return;
  if(specialConfig.selectedWeekKey===week.key && Number(specialConfig.selectionVersion||0)===2 && Array.isArray(specialConfig.selectedIds)){
    const factors=specialConfig.selectedFactors||{};
    const selectedSlots=specialConfig.selectedIds.map(id=>{
      const s=specialResolveSelected(id,allSnakes);
      if(!s) return {type:String(id).startsWith('bg:')?'breeding_group':'individual',id:String(id),factor:Number(factors[id])||specialDiscountFor(String(id),week.key)};
      return specialSlotFromItem(s,Number(factors[s.id])||specialDiscountFor(s.id,week.key));
    }).filter(Boolean);
    await setDoc(doc(db,'snakes','special_config'),{itemType:'special_config',selectedSlots,selectionVersion:3,updatedAt:serverTimestamp()},{merge:true});
    specialConfig={...specialConfig,selectedSlots,selectionVersion:3};
    return;
  }
  const snap=buildWeeklySpecialSnapshot(allSnakes,specialConfig);
  const selectedIds=snap.picks.map(s=>s.id);
  const selectedSlots=snap.picks.map(s=>specialSlotFromItem(s,snap.factors[s.id])).filter(Boolean);
  await setDoc(doc(db,'snakes','special_config'),{itemType:'special_config',selectedWeekKey:week.key,selectedIds,selectedSlots,selectedFactors:snap.factors,selectionVersion:3,weekGeneratedAt:serverTimestamp(),updatedAt:serverTimestamp()},{merge:true});
  specialConfig={...specialConfig,selectedWeekKey:week.key,selectedIds,selectedSlots,selectedFactors:snap.factors,selectionVersion:3};
}
window.renderSpecialAdminPage = function() {
  const yearEl=document.getElementById('special-year');
  const qtyEl=document.getElementById('special-quantity');
  const enabledEl=document.getElementById('special-enabled');
  if (!yearEl || !qtyEl || !enabledEl) return;
  const years=[...new Set(allSnakes.map(s=>specialBirthYear(s)).filter(Boolean))].sort((a,b)=>Number(b)-Number(a));
  const current=String(specialConfig.year||'all');
  yearEl.innerHTML='<option value="all">全部年份</option>'+years.map(y=>`<option value="${y}">${y} 年</option>`).join('');
  yearEl.value=years.includes(current)?current:'all';
  qtyEl.value=Math.max(1,Math.min(30,Number(specialConfig.quantity||6)));
  enabledEl.checked=!!specialConfig.enabled;
  const previewCfg={...specialConfig,enabled:enabledEl.checked,year:yearEl.value,quantity:Number(qtyEl.value||6)};
  const picks=computeWeeklySpecials(allSnakes,previewCfg);
  const week=specialTaipeiWeek();
  document.getElementById('special-week-label').textContent=`本週週期：${week.label}｜下週一自動重新抽選`;
  const activeCount=picks.filter(s=>!s._specialSold).length; document.getElementById('special-preview-count').textContent=previewCfg.enabled?`本週固定 ${picks.length} 個名額｜尚有 ${activeCount} 個品項`:'目前未啟用';
  const box=document.getElementById('special-preview');
  if (!previewCfg.enabled) { box.innerHTML='<div style="padding:26px;text-align:center;color:var(--muted);font-size:12px;">特價專區目前關閉</div>'; return; }
  if (!picks.length) { box.innerHTML='<div style="padding:26px;text-align:center;color:var(--muted);font-size:12px;">這個年份目前沒有符合條件的待售個體或繁殖組</div>'; return; }
  box.innerHTML=`<table class="im-table" style="width:100%"><thead><tr><th>品項</th><th>年份</th><th>原價</th><th>折扣</th><th>本週特價</th></tr></thead><tbody>${picks.map(s=>{const p=specialPriceNumber(s),sp=p===null?null:Math.round(p*s._specialFactor);const isGroup=s.itemType==='breeding_group';const label=isGroup?s.nameZh:(s.nameZh||s.morph||'-');const yr=isGroup?(s._specialYearLabel||'-'):(specialBirthYear(s)||'-');return `<tr style="${s._specialSold?'opacity:.48':''}"><td><strong>${isGroup?'🧬 ':''}${label}</strong><div style="font-size:10px;color:var(--muted);margin-top:2px">${isGroup?'整組販售・不可拆售':(s.code||'')}${s._specialSold?' · 已離開本週特價':''}</div></td><td>${yr}</td><td>${p===null?'—':'NT$'+p.toLocaleString()}</td><td><strong style="color:#a84a24">${specialDiscountLabel(s._specialFactor)}</strong></td><td><strong style="color:#8b1e12">${s._specialSold||sp===null?'—':'NT$'+sp.toLocaleString()}</strong></td></tr>`}).join('')}</tbody></table>`;
};
['special-year','special-quantity','special-enabled'].forEach(id=>document.addEventListener('change',e=>{if(e.target?.id===id){const year=document.getElementById('special-year')?.value||'all';const quantity=Number(document.getElementById('special-quantity')?.value||6);const enabled=!!document.getElementById('special-enabled')?.checked;const old=specialConfig;specialConfig={...old,enabled,year,quantity,selectedWeekKey:'',selectedIds:[],selectedSlots:[],selectedFactors:{},selectionVersion:3};renderSpecialAdminPage();specialConfig=old;}}));
window.saveSpecialConfig = async function() {
  const enabled=!!document.getElementById('special-enabled')?.checked;
  const year=String(document.getElementById('special-year')?.value||'all');
  const quantity=Math.max(1,Math.min(30,Number(document.getElementById('special-quantity')?.value||6)));
  try {
    const base={enabled,year,quantity};
    const snap=enabled?buildWeeklySpecialSnapshot(allSnakes,base):{week:specialTaipeiWeek(),picks:[],factors:{}};
    const selectedIds=snap.picks.map(s=>s.id);
    const selectedSlots=snap.picks.map(s=>specialSlotFromItem(s,snap.factors[s.id])).filter(Boolean);
    await setDoc(doc(db,'snakes','special_config'),{itemType:'special_config',enabled,year,quantity,selectedWeekKey:snap.week.key,selectedIds,selectedSlots,selectedFactors:snap.factors,selectionVersion:3,weekGeneratedAt:serverTimestamp(),updatedAt:serverTimestamp(),createdAt:serverTimestamp()},{merge:true});
    specialConfig={enabled,year,quantity,selectedWeekKey:snap.week.key,selectedIds,selectedSlots,selectedFactors:snap.factors,selectionVersion:3};
    showToast('✅ 特價專區設定已儲存，本週名單已鎖定（繁殖組整組計算）');
    renderSpecialAdminPage();
  } catch(e) { console.error('[specials] save failed',e); showToast('❌ 儲存失敗：'+e.message); }
};


const AUCTION_PROFILE_URL = 'https://www.auc-tion.com/users/e0pgQhNyizaq9SrTgFSSe4AFDCm1';

function formatAuctionPromoEnd(value) {
  if (!value) return '';
  const d = new Date(auctionScheduleEndMs(value));
  if (Number.isNaN(d.getTime())) return '';
  const taipeiDate = new Date(d.toLocaleString('en-US',{timeZone:'Asia/Taipei'}));
  const weekday = ['日','一','二','三','四','五','六'][taipeiDate.getDay()];
  const mm = taipeiDate.getMonth() + 1;
  const dd = taipeiDate.getDate();
  const hh = String(taipeiDate.getHours()).padStart(2,'0');
  const mi = String(taipeiDate.getMinutes()).padStart(2,'0');
  return `${mm}/${dd}（週${weekday}）${hh}:${mi}`;
}

function auctionPromoSex(s) {
  const sex = String(s?.sex || '').toUpperCase();
  return sex === 'M' ? '♂ 公' : sex === 'F' ? '♀ 母' : '';
}

function auctionPromoYear(s) {
  const m = String(s?.birth || '').match(/(?:19|20)\d{2}/);
  return m ? m[0] : '';
}

function buildAuctionPromoText() {
  const now=Date.now();
  const auctions = allSnakes
    .filter(s => s.status==='auction' && (s.species||'ball_python')==='ball_python' && s.publicVisible!==false
      && Number.isFinite(auctionScheduleEndMs(s.auctionEnd)) && auctionScheduleEndMs(s.auctionEnd)>now
      && auctionScheduleEndMs(s.auctionEnd)<=now+AUCTION_WINDOW_MS)
    .slice()
    .sort((a,b) => {
      const ta = a.auctionEnd ? new Date(a.auctionEnd).getTime() : Number.MAX_SAFE_INTEGER;
      const tb = b.auctionEnd ? new Date(b.auctionEnd).getTime() : Number.MAX_SAFE_INTEGER;
      return ta - tb;
    });

  if (!auctions.length) return '';

  const lines = [];
  lines.push(`🔨 HM.PYTHONS 競標中`);
  lines.push(`這次共有 ${auctions.length} 隻個體同步競標，有興趣可以直接到競標頁面查看 👇`);
  lines.push('');

  auctions.forEach((s, i) => {
    const year = auctionPromoYear(s);
    const sex = auctionPromoSex(s);
    const name = s.nameZh || s.morph || '未命名個體';
    const morph = s.morph || (s.tags || []).join(' ') || '—';
    const end = formatAuctionPromoEnd(s.auctionEnd);

    lines.push(`${i + 1}. ${year ? year + ' ' : ''}${name}${sex ? `｜${sex}` : ''}`);
    if (s.code) lines.push(`編號：${s.code}`);
    lines.push(`Morph：${morph}`);
    if (end) lines.push(`結標：${end}`);
    lines.push('');
  });

  lines.push(`🔗 競標頁面`);
  lines.push(AUCTION_PROFILE_URL);
  lines.push('');
  lines.push(`喜歡的個體歡迎直接進去參與競標 🙌`);
  return lines.join('\n');
}

window.openAuctionPromoModal = () => {
  const now=Date.now();
  const auctions = allSnakes.filter(s=> s.status==='auction' && (s.species||'ball_python')==='ball_python'
    && s.publicVisible!==false && Number.isFinite(auctionScheduleEndMs(s.auctionEnd))
    && auctionScheduleEndMs(s.auctionEnd)>now && auctionScheduleEndMs(s.auctionEnd)<=now+AUCTION_WINDOW_MS);
  if (!auctions.length) {
    window.showToast?.('未來 7 天內沒有可宣傳的競標個體');
    return;
  }
  const countEl = document.getElementById('auction-promo-count');
  if (countEl) countEl.textContent = `${auctions.length} 隻｜7 天內結標`;
  const ta = document.getElementById('auction-promo-text');
  if (ta) ta.value = buildAuctionPromoText();
  const msg = document.getElementById('auction-promo-copy-msg');
  if (msg) msg.style.display = 'none';
  document.getElementById('auction-promo-modal-overlay')?.classList.add('show');
};

window.closeAuctionPromoModal = () => {
  document.getElementById('auction-promo-modal-overlay')?.classList.remove('show');
};

window.refreshAuctionPromoText = () => {
  const ta = document.getElementById('auction-promo-text');
  if (ta) ta.value = buildAuctionPromoText();
};

window.copyAuctionPromoText = async () => {
  const ta = document.getElementById('auction-promo-text');
  if (!ta) return;
  const text = ta.value || '';
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    ta.focus();
    ta.select();
    document.execCommand('copy');
  }
  const msg = document.getElementById('auction-promo-copy-msg');
  if (msg) {
    msg.style.display = 'block';
    setTimeout(() => { msg.style.display = 'none'; }, 2500);
  }
};


// FABULOUS selection management -----------------------------------------------
const FABULOUS_SEED = [{"code":"F3667","sex":"F","morph":"Acid Redhead DH DG Clown","usd":800,"year":2026,"key":"F3667__0","usd70":560.0,"twd":18010},{"code":"F3668","sex":"M","morph":"Acid Redhead Enchi DH DG Clown","usd":500,"year":2026,"key":"F3668__1","usd70":350.0,"twd":11256},{"code":"F3671","sex":"F","morph":"Leopard Redstripe TH Hypo DG Clown","usd":500,"year":2026,"key":"F3671__2","usd70":350.0,"twd":11256},{"code":"F3673","sex":"F","morph":"Leopard Hypo Clown Pied Het DG","usd":3000,"year":2026,"key":"F3673__3","usd70":2100.0,"twd":67536},{"code":"F3674","sex":"F","morph":"Leopard YB Clown Pied Het DG","usd":700,"year":2026,"key":"F3674__4","usd70":490.0,"twd":15758},{"code":"F3675","sex":"F","morph":"Leopard YB Clown Pied Het DG","usd":700,"year":2026,"key":"F3675__5","usd70":490.0,"twd":15758},{"code":"F3680","sex":"M","morph":"Leopard Black Pastel Redstripe Copper YB DG Clown","usd":5000,"year":2026,"key":"F3680__6","usd70":3500.0,"twd":112560},{"code":"F3681","sex":"M","morph":"Leopard Redstripe Copper DG Clown","usd":3000,"year":2026,"key":"F3681__7","usd70":2100.0,"twd":67536},{"code":"F3682","sex":"M","morph":"Leopard Black Pastel YB Clown Het DG","usd":500,"year":2026,"key":"F3682__8","usd70":350.0,"twd":11256},{"code":"F3683","sex":"M","morph":"Redstripe YB Clown DH DG VPI Axanthic","usd":1500,"year":2026,"key":"F3683__9","usd70":1050.0,"twd":33768},{"code":"F3686","sex":"F","morph":"Acid Mojave Clown Het DG","usd":1200,"year":2026,"key":"F3686__10","usd70":840.0,"twd":27014},{"code":"F3688","sex":"M","morph":"Acid Blackpastel Mojave Clown Het DG","usd":1000,"year":2026,"key":"F3688__11","usd70":700.0,"twd":22512},{"code":"F3692","sex":"F","morph":"Black Pastel Acid YB DH DG Clown 66% Het Pied","usd":700,"year":2026,"key":"F3692__12","usd70":490.0,"twd":15758},{"code":"F3693","sex":"M","morph":"Acid YB DG Pied Het Clown","usd":2000,"year":2026,"key":"F3693__13","usd70":1400.0,"twd":45024},{"code":"F3694","sex":"F","morph":"Pixel TH DG VPI Axanthic Clown","usd":4000,"year":2026,"key":"F3694__14","usd70":2800.0,"twd":90048},{"code":"F3695","sex":"M","morph":"Pixel YB TH DG VPI Axanthic Clown","usd":2000,"year":2026,"key":"F3695__15","usd70":1400.0,"twd":45024},{"code":"F3699","sex":"M","morph":"Leopard Copper DG Clown Het Hypo","usd":3500,"year":2026,"key":"F3699__16","usd70":2450.0,"twd":78792},{"code":"F3826","sex":"F","morph":"Leopard Confusion 66%TH Hypo DG Clown","usd":400,"year":2026,"key":"F3826__17","usd70":280.0,"twd":9005},{"code":"F3839","sex":"F","morph":"Ultramel Pompeii","usd":6000,"year":2026,"key":"F3839__18","usd70":4200.0,"twd":135072},{"code":"F4000","sex":"M","morph":"Leopard Copper YB Clown TH Hypo DG VPI Axanthic","usd":3500,"year":2026,"key":"F4000__19","usd70":2450.0,"twd":78792},{"code":"F4001","sex":"M","morph":"Leopard Copper Clown Het VPI Axanthic 66% Het DG","usd":700,"year":2026,"key":"F4001__20","usd70":490.0,"twd":15758},{"code":"F4002","sex":"F","morph":"Cypress Redstripe Enchi Redhead YB Clown","usd":2800,"year":2026,"key":"F4002__21","usd70":1960.0,"twd":63034},{"code":"F4003","sex":"F","morph":"Cypress Redhead Batman Het DG","usd":3000,"year":2026,"key":"F4003__22","usd70":2100.0,"twd":67536},{"code":"F4005","sex":"M","morph":"Cypress Redhead Enchi Clown Het DG","usd":1200,"year":2026,"key":"F4005__23","usd70":840.0,"twd":27014},{"code":"F4007","sex":"M","morph":"Cypress Redhead Leopard Het Clown 50%DG","usd":400,"year":2026,"key":"F4007__24","usd70":280.0,"twd":9005},{"code":"F4008","sex":"F","morph":"OD YB Redstripe Clown DH DG VPI Axanthic","usd":4000,"year":2026,"key":"F4008__25","usd70":2800.0,"twd":90048},{"code":"F4011","sex":"M","morph":"OD Redstripe Black Pastel Clown Het DG","usd":500,"year":2026,"key":"F4011__26","usd70":350.0,"twd":11256},{"code":"F4013","sex":"F","morph":"Leopard YB TH DG VPI Axanthic Cryptic","usd":400,"year":2026,"key":"F4013__27","usd70":280.0,"twd":9005},{"code":"F4015","sex":"F","morph":"YB TH DG VPI Axanthic Cryptic","usd":300,"year":2026,"key":"F4015__28","usd70":210.0,"twd":6754},{"code":"F4017","sex":"M","morph":"Leopard Cinnamon YB Crypton DH DG VPI Axanthic","usd":1000,"year":2026,"key":"F4017__29","usd70":700.0,"twd":22512},{"code":"F4018","sex":"M","morph":"Leopard YB Crypton DH DG VPI Axanthic","usd":800,"year":2026,"key":"F4018__30","usd70":560.0,"twd":18010},{"code":"F3979","sex":"F","morph":"Chocolate DH Hypo Monsoon 50%DG","usd":500,"year":2026,"key":"F3979__31","usd70":350.0,"twd":11256},{"code":"F4026","sex":"F","morph":"GHI Bongo Blackpastel YB Clown Het Sunset Pos Redstripe","usd":3500,"year":2026,"key":"F4026__32","usd70":2450.0,"twd":78792},{"code":"F4064","sex":"M","morph":"Lesser Fire YB Pinstripe Het Clown 50%Ultramel","usd":100,"year":2026,"key":"F4064__33","usd70":70.0,"twd":2251},{"code":"F4106","sex":"M","morph":"Stranger Redstripe YB Het Clown 50%DH Hypo DG","usd":500,"year":2026,"key":"F4106__34","usd70":350.0,"twd":11256},{"code":"F4107","sex":"F","morph":"Stranger Mojave Cinnamon Spotnose YB Het Clown","usd":700,"year":2026,"key":"F4107__35","usd70":490.0,"twd":15758},{"code":"F4108","sex":"M","morph":"GHI Mojave Cinnamon Clown 50%DH Hypo DG","usd":700,"year":2026,"key":"F4108__36","usd70":490.0,"twd":15758},{"code":"F4114","sex":"M","morph":"Clown Het DG","usd":70,"year":2026,"key":"F4114__37","usd70":49.0,"twd":1576},{"code":"F4115","sex":"F","morph":"Wookie Clown DH Hypo DG","usd":4000,"year":2026,"key":"F4115__38","usd70":2800.0,"twd":90048},{"code":"F4117","sex":"F","morph":"Wookie Clown Het DG","usd":1000,"year":2026,"key":"F4117__39","usd70":700.0,"twd":22512},{"code":"F4118","sex":"M","morph":"Wookie Clown Het DG","usd":700,"year":2026,"key":"F4118__40","usd70":490.0,"twd":15758},{"code":"F4119","sex":"M","morph":"Wookie YB Clown Het DG","usd":1200,"year":2026,"key":"F4119__41","usd70":840.0,"twd":27014},{"code":"F4121","sex":"F","morph":"Redstripe Spotnose Clown DH Hypo DG","usd":2500,"year":2026,"key":"F4121__42","usd70":1750.0,"twd":56280},{"code":"F4123","sex":"F","morph":"Redstripe YB Spotnose Clown Het DG","usd":2500,"year":2026,"key":"F4123__43","usd70":1750.0,"twd":56280},{"code":"F4124","sex":"M","morph":"Wookie Spotnose Redstripe YB Clown Het DG","usd":4500,"year":2026,"key":"F4124__44","usd70":3150.0,"twd":101304},{"code":"F4129SH","sex":"M","morph":"Super OD YB DG Het Pied","usd":400,"year":2026,"key":"F4129SH__45","usd70":280.0,"twd":9005},{"code":"F4130SH","sex":"F","morph":"Super OD Leopard Enchi DG Het Pied","usd":700,"year":2026,"key":"F4130SH__46","usd70":490.0,"twd":15758},{"code":"F4132SH","sex":"M","morph":"OD Enchi YB Leopard Pied Het DG","usd":800,"year":2026,"key":"F4132SH__47","usd70":560.0,"twd":18010},{"code":"F4145","sex":"M","morph":"Blackpastel Bongo Clown Het Sunset","usd":1250,"year":2026,"key":"F4145__48","usd70":875.0,"twd":28140},{"code":"F4156","sex":"F","morph":"Mojave Marvel Spotnose Het Clown","usd":800,"year":2026,"key":"F4156__49","usd70":560.0,"twd":18010},{"code":"F4158","sex":"M","morph":"Marvel Mojave Cinnamon YB Spotnose Het Clown","usd":800,"year":2026,"key":"F4158__50","usd70":560.0,"twd":18010},{"code":"F4164","sex":"M","morph":"Blackpastel Calico Gravel Clown","usd":500,"year":2026,"key":"F4164__51","usd70":350.0,"twd":11256},{"code":"F4188C","sex":"F","morph":"Fire YB Het Pied","usd":50,"year":2026,"key":"F4188C__52","usd70":35.0,"twd":1126},{"code":"F4203C","sex":"M","morph":"OD Leopard Enchi Fire Clown","usd":250,"year":2026,"key":"F4203C__53","usd70":175.0,"twd":5628},{"code":"F4205C","sex":"M","morph":"Leopard Pastel TH DG Clown Pied 66%Hypo","usd":100,"year":2026,"key":"F4205C__54","usd70":70.0,"twd":2251},{"code":"F4208C","sex":"F","morph":"Pastel Pied DH DG Clown 66%Hypo","usd":400,"year":2026,"key":"F4208C__55","usd70":280.0,"twd":9005},{"code":"F4209C","sex":"F","morph":"Pastel Mojave Pied DH DG Clown 66%Hypo","usd":500,"year":2026,"key":"F4209C__56","usd70":350.0,"twd":11256},{"code":"F4210C","sex":"F","morph":"Leopard Mojave Pied DH DG Clown 66%Hypo","usd":800,"year":2026,"key":"F4210C__57","usd70":560.0,"twd":18010},{"code":"F4211C","sex":"M","morph":"YB Clown 50%DG","usd":80,"year":2026,"key":"F4211C__58","usd70":56.0,"twd":1801},{"code":"F4215C","sex":"F","morph":"Ivory Het Clown 50%DG (Redstripe Spotnose Blackpastel Clown(Visual)","usd":500,"year":2026,"key":"F4215C__59","usd70":350.0,"twd":11256},{"code":"F4260C","sex":"M","morph":"Pixel YB Het Monsoon","usd":400,"year":2026,"key":"F4260C__60","usd70":280.0,"twd":9005},{"code":"F4264C","sex":"M","morph":"Pixel YB Het Monsoon","usd":400,"year":2026,"key":"F4264C__61","usd70":280.0,"twd":9005},{"code":"F4265C","sex":"M","morph":"Pixel YB Het Monsoon","usd":400,"year":2026,"key":"F4265C__62","usd70":280.0,"twd":9005},{"code":"F4269C","sex":"F","morph":"Enchi YB Het Pied","usd":80,"year":2026,"key":"F4269C__63","usd70":56.0,"twd":1801},{"code":"F4277C","sex":"M","morph":"Wookie Calico Redstripe YB Clown","usd":1500,"year":2026,"key":"F4277C__64","usd70":1050.0,"twd":33768},{"code":"F4295C","sex":"F","morph":"Pastel Hypo DH DG Clown 50%Pied","usd":400,"year":2026,"key":"F4295C__65","usd70":280.0,"twd":9005},{"code":"F4336","sex":"F","morph":"Chocolate 66%DH Monsoon Clown","usd":300,"year":2026,"key":"F4336__66","usd70":210.0,"twd":6754},{"code":"F4337","sex":"F","morph":"Stranger Chocolate DH Monsoon Clown","usd":1800,"year":2026,"key":"F4337__67","usd70":1260.0,"twd":40522},{"code":"F4341","sex":"F","morph":"Stranger Monsoon Het Clown","usd":6000,"year":2026,"key":"F4341__68","usd70":4200.0,"twd":135072},{"code":"F4346","sex":"F","morph":"Russo Leopard Spotnose QH Hypo Ultramel DG Clown","usd":1500,"year":2026,"key":"F4346__69","usd70":1050.0,"twd":33768},{"code":"F4350","sex":"M","morph":"Leopard Russo Hypo DH DG Clown","usd":500,"year":2026,"key":"F4350__70","usd70":350.0,"twd":11256},{"code":"F4351","sex":"M","morph":"Blackhead Russo Hypo TH Ultramel DG Clown","usd":1800,"year":2026,"key":"F4351__71","usd70":1260.0,"twd":40522},{"code":"F4353","sex":"F","morph":"Stranger Spotnose Hypo DH Ultramel Clown","usd":2200,"year":2026,"key":"F4353__72","usd70":1540.0,"twd":49526},{"code":"F4360","sex":"F","morph":"Cypress Spotnose YB Het Clown","usd":500,"year":2026,"key":"F4360__73","usd70":350.0,"twd":11256},{"code":"F4386","sex":"F","morph":"Redstripe YB DG Clown","usd":1800,"year":2026,"key":"F4386__74","usd70":1260.0,"twd":40522},{"code":"F4393SH","sex":"F","morph":"Leopard Calico","usd":80,"year":2026,"key":"F4393SH__75","usd70":56.0,"twd":1801},{"code":"F4423","sex":"M","morph":"Redstripe DG Het Clown","usd":250,"year":2026,"key":"F4423__76","usd70":175.0,"twd":5628},{"code":"F4463SH","sex":"F","morph":"Pastel YB Tri-Stripe","usd":400,"year":2026,"key":"F4463SH__77","usd70":280.0,"twd":9005},{"code":"F4464SH","sex":"F","morph":"Pastel Calico YB Tri-Stripe","usd":700,"year":2026,"key":"F4464SH__78","usd70":490.0,"twd":15758},{"code":"F4466SS","sex":"M","morph":"Stranger Enchi Het Clown","usd":150,"year":2026,"key":"F4466SS__79","usd70":105.0,"twd":3377},{"code":"F4482","sex":"M","morph":"Mahogany Chocolate Het Clown 50%Sunset","usd":100,"year":2026,"key":"F4482__80","usd70":70.0,"twd":2251},{"code":"F4488","sex":"F","morph":"Enchi YB Spotnose 66%Clown","usd":100,"year":2026,"key":"F4488__81","usd70":70.0,"twd":2251},{"code":"F4489","sex":"M","morph":"Lace YB 66%Clown","usd":150,"year":2026,"key":"F4489__82","usd70":105.0,"twd":3377},{"code":"F4493","sex":"M","morph":"Ivory 66%Clown Pos OD Enchi Cypress Lace Spotnose Clown","usd":500,"year":2026,"key":"F4493__83","usd70":350.0,"twd":11256},{"code":"F4496","sex":"M","morph":"Wookie Redstripe YB Het Clown","usd":300,"year":2026,"key":"F4496__84","usd70":210.0,"twd":6754},{"code":"F4498","sex":"M","morph":"Wookie YB DH Monsoon Clown","usd":800,"year":2026,"key":"F4498__85","usd70":560.0,"twd":18010},{"code":"F4516","sex":"M","morph":"66%DH Monsoon Sunset","usd":100,"year":2026,"key":"F4516__86","usd70":70.0,"twd":2251},{"code":"F4522","sex":"M","morph":"DG Het Hypo 50%Clown","usd":80,"year":2026,"key":"F4522__87","usd70":56.0,"twd":1801},{"code":"F4523","sex":"F","morph":"Leopard YB DG Het Hypo","usd":300,"year":2026,"key":"F4523__88","usd70":210.0,"twd":6754},{"code":"F4524","sex":"F","morph":"Leopard YB DG DH Hypo Clown","usd":1000,"year":2026,"key":"F4524__89","usd70":700.0,"twd":22512},{"code":"F4525","sex":"F","morph":"YB Hypo DG (Chocolate)","usd":500,"year":2026,"key":"F4525__90","usd70":350.0,"twd":11256},{"code":"F4526","sex":"F","morph":"Leopard Spotnose YB Hypo DG (Chocolate)","usd":1000,"year":2026,"key":"F4526__91","usd70":700.0,"twd":22512},{"code":"F4527","sex":"F","morph":"Leopard Enchi YB Hypo DG Het Clown","usd":2000,"year":2026,"key":"F4527__92","usd70":1400.0,"twd":45024},{"code":"F4529","sex":"F","morph":"Enchi Spotnose Hypo DG Het Clown (Chocolate)","usd":2000,"year":2026,"key":"F4529__93","usd70":1400.0,"twd":45024},{"code":"F4530","sex":"M","morph":"Dinker Het Hypo Clown 50%TH VPI Axanthic DG Pied","usd":100,"year":2026,"key":"F4530__94","usd70":70.0,"twd":2251},{"code":"F4531","sex":"F","morph":"Dinker PH Hypo VPI Axanthic DG Clown Pied","usd":3000,"year":2026,"key":"F4531__95","usd70":2100.0,"twd":67536},{"code":"F4533","sex":"F","morph":"Redstipe Clown Het Hypo","usd":400,"year":2026,"key":"F4533__96","usd70":280.0,"twd":9005},{"code":"F4534","sex":"M","morph":"Redstripe Dinker Clown TH Hypo VPI Axanthic Pied","usd":800,"year":2026,"key":"F4534__97","usd70":560.0,"twd":18010},{"code":"F4536","sex":"M","morph":"Enchi Fire Redstripe Batman","usd":500,"year":2026,"key":"F4536__98","usd70":350.0,"twd":11256},{"code":"F4537","sex":"F","morph":"Enchi Redstripe Batman","usd":800,"year":2026,"key":"F4537__99","usd70":560.0,"twd":18010},{"code":"F4538","sex":"M","morph":"Enchi Redstripe YB Batman Clown","usd":700,"year":2026,"key":"F4538__100","usd70":490.0,"twd":15758},{"code":"F4542","sex":"M","morph":"Cypress Het Clown Pos Lace","usd":150,"year":2026,"key":"F4542__101","usd70":105.0,"twd":3377},{"code":"F4545","sex":"F","morph":"Cypress Lace Het Clown","usd":800,"year":2026,"key":"F4545__102","usd70":560.0,"twd":18010},{"code":"F4549","sex":"M","morph":"Ivory Het Clown Pos Banana Hurricane Cypress Lace Cinnamon Spotnose Clown","usd":600,"year":2026,"key":"F4549__103","usd70":420.0,"twd":13507},{"code":"F4552","sex":"F","morph":"Het DG 66%Hypo 50%Clown","usd":80,"year":2026,"key":"F4552__104","usd70":56.0,"twd":1801},{"code":"F4553","sex":"M","morph":"Spotnose DG Het Clown","usd":200,"year":2026,"key":"F4553__105","usd70":140.0,"twd":4502},{"code":"F4554","sex":"M","morph":"Redstripe Spotnose DG DH Hypo Clown","usd":1000,"year":2026,"key":"F4554__106","usd70":700.0,"twd":22512},{"code":"F4555","sex":"F","morph":"Spotnose YB DG Het Hypo","usd":400,"year":2026,"key":"F4555__107","usd70":280.0,"twd":9005},{"code":"F4556","sex":"F","morph":"Spotnose DG Het Hypo","usd":300,"year":2026,"key":"F4556__108","usd70":210.0,"twd":6754},{"code":"F4557","sex":"F","morph":"Stranger YB DG Het Clown","usd":1200,"year":2026,"key":"F4557__109","usd70":840.0,"twd":27014},{"code":"F4558","sex":"F","morph":"Spotnose Hypo DG","usd":700,"year":2026,"key":"F4558__110","usd70":490.0,"twd":15758},{"code":"F4559","sex":"M","morph":"Spotnose DH Hypo DG","usd":100,"year":2026,"key":"F4559__111","usd70":70.0,"twd":2251},{"code":"F4561","sex":"M","morph":"Mojave YB Het Clown Pos Hurricane","usd":80,"year":2026,"key":"F4561__112","usd70":56.0,"twd":1801},{"code":"F4569","sex":"M","morph":"Redhead Leopard Enchi Crypton Het DG","usd":600,"year":2026,"key":"F4569__113","usd70":420.0,"twd":13507},{"code":"F4571","sex":"F","morph":"Redhead Leopard Crypton Het DG","usd":1000,"year":2026,"key":"F4571__114","usd70":700.0,"twd":22512},{"code":"F4577","sex":"F","morph":"Enchi DG Clown Het VPI Axanthic","usd":4000,"year":2026,"key":"F4577__115","usd70":2800.0,"twd":90048},{"code":"F4579","sex":"F","morph":"Het Clown 66%Sunset","usd":100,"year":2026,"key":"F4579__116","usd70":70.0,"twd":2251},{"code":"F4582","sex":"F","morph":"Spotnose Clown 66%Sunset","usd":500,"year":2026,"key":"F4582__117","usd70":350.0,"twd":11256},{"code":"F4583","sex":"F","morph":"Spotnose Clown 66%Sunset","usd":500,"year":2026,"key":"F4583__118","usd70":350.0,"twd":11256},{"code":"F4585","sex":"M","morph":"Hurricane Jaguar Clown","usd":2000,"year":2026,"key":"F4585__119","usd70":1400.0,"twd":45024},{"code":"F4586","sex":"M","morph":"Spotnose Jaguar Clown","usd":1500,"year":2026,"key":"F4586__120","usd70":1050.0,"twd":33768},{"code":"F4587","sex":"F","morph":"Cinnamon Spotnose Jaguar Clown","usd":2500,"year":2026,"key":"F4587__121","usd70":1750.0,"twd":56280},{"code":"F4588","sex":"M","morph":"GHI Hurricane Jaguar Clown","usd":3500,"year":2026,"key":"F4588__122","usd70":2450.0,"twd":78792},{"code":"F4589","sex":"F","morph":"GHI Cinnamon Spotnose Jaguar Clown","usd":3500,"year":2026,"key":"F4589__123","usd70":2450.0,"twd":78792},{"code":"F4593","sex":"M","morph":"Leopard Lace DH Zebra Clown","usd":1500,"year":2026,"key":"F4593__124","usd70":1050.0,"twd":33768},{"code":"F4594","sex":"M","morph":"Spotnose Lace DH Zebra Clown","usd":1800,"year":2026,"key":"F4594__125","usd70":1260.0,"twd":40522},{"code":"F4596","sex":"M","morph":"Leopard Spotnose DH Zebra Clown","usd":800,"year":2026,"key":"F4596__126","usd70":560.0,"twd":18010},{"code":"F4605SH","sex":"F","morph":"OD Pastel DH DG Pied","usd":80,"year":2026,"key":"F4605SH__127","usd70":56.0,"twd":1801},{"code":"F4609SH","sex":"F","morph":"OD Enchi Pastel DG Het Pied","usd":400,"year":2026,"key":"F4609SH__128","usd70":280.0,"twd":9005},{"code":"F4625","sex":"F","morph":"Ivory Het Ultramel 50%Clown Pos GHI Cypress Fire","usd":200,"year":2026,"key":"F4625__129","usd70":140.0,"twd":4502},{"code":"F4626","sex":"F","morph":"Enchi Ivory Het Ultramel 50%Clown Pos GHI Cypress Fire","usd":250,"year":2026,"key":"F4626__130","usd70":175.0,"twd":5628},{"code":"F4627","sex":"M","morph":"Spotnose DH Sunset Clown","usd":200,"year":2026,"key":"F4627__131","usd70":140.0,"twd":4502},{"code":"F4628","sex":"M","morph":"Cinnamon Spotnose DH Sunset Clown","usd":250,"year":2026,"key":"F4628__132","usd70":175.0,"twd":5628},{"code":"F4630","sex":"M","morph":"Chocolate Enchi DH Hypo Clown 50%DG","usd":100,"year":2026,"key":"F4630__133","usd70":70.0,"twd":2251},{"code":"F4631","sex":"M","morph":"Bongo Enchi DH Hypo Clown 50%DG","usd":100,"year":2026,"key":"F4631__134","usd70":70.0,"twd":2251},{"code":"F4632","sex":"M","morph":"Bongo DH Hypo Clown 50%DG Pos Chocolate","usd":100,"year":2026,"key":"F4632__135","usd70":70.0,"twd":2251},{"code":"F4634","sex":"M","morph":"GHI Bongo DH Hypo Clown","usd":250,"year":2026,"key":"F4634__136","usd70":175.0,"twd":5628},{"code":"F4641","sex":"M","morph":"Wookie YB Clown Het DG","usd":1500,"year":2026,"key":"F4641__137","usd70":1050.0,"twd":33768},{"code":"F4648","sex":"M","morph":"Redhead Leopard Spotnose Enchi YB DH DG Clown","usd":800,"year":2026,"key":"F4648__138","usd70":560.0,"twd":18010},{"code":"F4649","sex":"M","morph":"Redhead Leopard Spotnose YB Clown DH DG VPI Axanthic","usd":5000,"year":2026,"key":"F4649__139","usd70":3500.0,"twd":112560},{"code":"F4651","sex":"M","morph":"Redhead Enchi Leopard Spotnose DG Clown Het VPI Axanthic","usd":12000,"year":2026,"key":"F4651__140","usd70":8400.0,"twd":270144},{"code":"F4658","sex":"F","morph":"Leopard Spotnose 66% Monsoon","usd":500,"year":2026,"key":"F4658__141","usd70":350.0,"twd":11256},{"code":"F4660","sex":"F","morph":"Chocolate Leopard Spotnose Het Clown 66%Monsoon","usd":1200,"year":2026,"key":"F4660__142","usd70":840.0,"twd":27014},{"code":"F4661","sex":"M","morph":"Mojave Clown 66%Monsoon","usd":300,"year":2026,"key":"F4661__143","usd70":210.0,"twd":6754},{"code":"F4662","sex":"M","morph":"Stranger Mojave Spotnose Clown 66%Monsoon","usd":1500,"year":2026,"key":"F4662__144","usd70":1050.0,"twd":33768},{"code":"F4663","sex":"F","morph":"Chocolate Monsoon Het Clown","usd":6000,"year":2026,"key":"F4663__145","usd70":4200.0,"twd":135072},{"code":"F4664","sex":"F","morph":"OD Leopard Mojave Monsoon Het Clown","usd":7500,"year":2026,"key":"F4664__146","usd70":5250.0,"twd":168840},{"code":"F4666","sex":"F","morph":"Stranger Mojave Chocolate Leopard Monsoon Clown","usd":15000,"year":2026,"key":"F4666__147","usd70":10500.0,"twd":337680},{"code":"F4667","sex":"F","morph":"Enchi Het Clown 50%Sunset","usd":80,"year":2026,"key":"F4667__148","usd70":56.0,"twd":1801},{"code":"F4668","sex":"F","morph":"Blackpastel Bongo Enchi Het Clown 50%Sunset","usd":200,"year":2026,"key":"F4668__149","usd70":140.0,"twd":4502},{"code":"F4669","sex":"F","morph":"Cypress Leopard Enchi Het Clown 50%Sunset","usd":300,"year":2026,"key":"F4669__150","usd70":210.0,"twd":6754},{"code":"F4670","sex":"M","morph":"Leopard Bongo Blackpastel Het Clown 50%Sunset","usd":250,"year":2026,"key":"F4670__151","usd70":175.0,"twd":5628},{"code":"F4671","sex":"F","morph":"Bongo Leopard Clown 50%Sunset Pos Cypress","usd":1000,"year":2026,"key":"F4671__152","usd70":700.0,"twd":22512},{"code":"F4672","sex":"M","morph":"Gravel Clown","usd":150,"year":2026,"key":"F4672__153","usd70":105.0,"twd":3377},{"code":"F4676","sex":"M","morph":"Redstripe Spotnose YB Het Clown","usd":150,"year":2026,"key":"F4676__154","usd70":105.0,"twd":3377},{"code":"F4679","sex":"M","morph":"Super Fire Het Clown Pos GHI Enchi Leopard Spotnose Redstripe YB Clown","usd":350,"year":2026,"key":"F4679__155","usd70":245.0,"twd":7879},{"code":"F4681","sex":"M","morph":"Cypress Het Clown","usd":100,"year":2026,"key":"F4681__156","usd70":70.0,"twd":2251},{"code":"F4683","sex":"M","morph":"Hurricane Redstripe Pixel Het Clown","usd":800,"year":2026,"key":"F4683__157","usd70":560.0,"twd":18010},{"code":"F4684","sex":"F","morph":"Hurricane Pixel YB Het Clown","usd":1000,"year":2026,"key":"F4684__158","usd70":700.0,"twd":22512},{"code":"F4685","sex":"M","morph":"Cypress Pixel Het Clown","usd":500,"year":2026,"key":"F4685__159","usd70":350.0,"twd":11256},{"code":"F4686","sex":"M","morph":"Redstripe Het Clown","usd":80,"year":2026,"key":"F4686__160","usd70":56.0,"twd":1801},{"code":"F4687","sex":"M","morph":"Cypress Hurricane Pixel YB Het Clown","usd":1500,"year":2026,"key":"F4687__161","usd70":1050.0,"twd":33768},{"code":"F4688","sex":"M","morph":"Cypress Redstripe Het Clown Pos Pixel","usd":200,"year":2026,"key":"F4688__162","usd70":140.0,"twd":4502},{"code":"F4705","sex":"F","morph":"OD Mojave Pinstripe DH Monsoon Pied","usd":250,"year":2026,"key":"F4705__163","usd70":175.0,"twd":5628},{"code":"F4706","sex":"F","morph":"Enchi Mojave Pinstripe DH Monsoon Pied","usd":250,"year":2026,"key":"F4706__164","usd70":175.0,"twd":5628},{"code":"F4707","sex":"M","morph":"66%DH Monsoon Sunset","usd":100,"year":2026,"key":"F4707__165","usd70":70.0,"twd":2251},{"code":"F4708","sex":"M","morph":"66%DH Monsoon Sunset","usd":100,"year":2026,"key":"F4708__166","usd70":70.0,"twd":2251},{"code":"F4726","sex":"M","morph":"Wookie Redstripe YB Clown","usd":800,"year":2026,"key":"F4726__167","usd70":560.0,"twd":18010},{"code":"F4727","sex":"M","morph":"Wookie Clown","usd":200,"year":2026,"key":"F4727__168","usd70":140.0,"twd":4502},{"code":"F4729","sex":"F","morph":"Wookie Blackpastel Mojave Clown Pos Gravel","usd":900,"year":2026,"key":"F4729__169","usd70":630.0,"twd":20261},{"code":"F4730","sex":"F","morph":"GHI Mojave Wookie Clown","usd":1000,"year":2026,"key":"F4730__170","usd70":700.0,"twd":22512},{"code":"F4731","sex":"F","morph":"GHI Mojave Wookie YB Clown","usd":1200,"year":2026,"key":"F4731__171","usd70":840.0,"twd":27014},{"code":"F4732","sex":"M","morph":"GHI Mojave Spotnose Redstripe YB Clown","usd":800,"year":2026,"key":"F4732__172","usd70":560.0,"twd":18010},{"code":"F4737C","sex":"M","morph":"Blackhead Lavender Het Pied","usd":400,"year":2026,"key":"F4737C__173","usd70":280.0,"twd":9005},{"code":"F4741C","sex":"F","morph":"YB DG Het Clown","usd":300,"year":2026,"key":"F4741C__174","usd70":210.0,"twd":6754},{"code":"F4747C","sex":"F","morph":"Pastel YB or Spector Het Clown","usd":80,"year":2026,"key":"F4747C__175","usd70":56.0,"twd":1801},{"code":"F4751C","sex":"F","morph":"Leopard Mahogany DH DG Pied","usd":150,"year":2026,"key":"F4751C__176","usd70":105.0,"twd":3377},{"code":"F4755C","sex":"M","morph":"Hurricane 66%TH MJ Axanthic Clown Pied","usd":200,"year":2026,"key":"F4755C__177","usd70":140.0,"twd":4502},{"code":"F4756C","sex":"M","morph":"Hurricane 66%TH MJ Axanthic Clown Pied","usd":200,"year":2026,"key":"F4756C__178","usd70":140.0,"twd":4502},{"code":"F4757C","sex":"F","morph":"Hurricane Clown 66%DH MJ Axanthic Pied","usd":700,"year":2026,"key":"F4757C__179","usd70":490.0,"twd":15758},{"code":"F4758C","sex":"M","morph":"Hurricane Clown Pied 66%MJ Axanthic","usd":1800,"year":2026,"key":"F4758C__180","usd70":1260.0,"twd":40522},{"code":"F4763C","sex":"M","morph":"66%TH MJ Axanthic Clown Pied","usd":100,"year":2026,"key":"F4763C__181","usd70":70.0,"twd":2251},{"code":"F4764C","sex":"M","morph":"Hurricane Pied 66%DH MJ Axanthic Clown","usd":500,"year":2026,"key":"F4764C__182","usd70":350.0,"twd":11256},{"code":"F4766C","sex":"M","morph":"Hurricane YB Clown 66%DH MJ Axanthic Pied","usd":1000,"year":2026,"key":"F4766C__183","usd70":700.0,"twd":22512},{"code":"F4768C","sex":"F","morph":"Wookie Pixel Het Clown","usd":1200,"year":2026,"key":"F4768C__184","usd70":840.0,"twd":27014},{"code":"F4771C","sex":"F","morph":"Mojave Redstripe Highway Het Clown 50%DG","usd":800,"year":2026,"key":"F4771C__185","usd70":560.0,"twd":18010},{"code":"F4773C","sex":"M","morph":"GHI Blackpastel Highway Het Clown 50%DG","usd":800,"year":2026,"key":"F4773C__186","usd70":560.0,"twd":18010},{"code":"F4774C","sex":"F","morph":"Blackpastel Redstripe Spotnose YB or Gravel Het Clown 50%DG","usd":800,"year":2026,"key":"F4774C__187","usd70":560.0,"twd":18010},{"code":"F4775C","sex":"M","morph":"Mojave Redstripe Clown 50%DG","usd":150,"year":2026,"key":"F4775C__188","usd70":105.0,"twd":3377},{"code":"F4776C","sex":"F","morph":"Mojave Redstripe YB or Gravel Clown 50%DG","usd":800,"year":2026,"key":"F4776C__189","usd70":560.0,"twd":18010},{"code":"F4778C","sex":"M","morph":"Blackhead Lavender Het Pied","usd":500,"year":2026,"key":"F4778C__190","usd70":350.0,"twd":11256},{"code":"F4780C","sex":"M","morph":"Wookie Mojave YB Het Clown","usd":200,"year":2026,"key":"F4780C__191","usd70":140.0,"twd":4502},{"code":"F4781C","sex":"M","morph":"Wookie Mojave YB Pinstripe Het Clown","usd":250,"year":2026,"key":"F4781C__192","usd70":175.0,"twd":5628},{"code":"F4782C","sex":"M","morph":"Wookie YB Pinstripe Clown","usd":400,"year":2026,"key":"F4782C__193","usd70":280.0,"twd":9005},{"code":"F4785C","sex":"F","morph":"Wookie Mojave YB Pinstripe Clown","usd":800,"year":2026,"key":"F4785C__194","usd70":560.0,"twd":18010},{"code":"F4790C","sex":"M","morph":"Confusion Lavender","usd":400,"year":2026,"key":"F4790C__195","usd70":280.0,"twd":9005},{"code":"F4791C","sex":"M","morph":"Confusion Lavender","usd":400,"year":2026,"key":"F4791C__196","usd70":280.0,"twd":9005},{"code":"F4794C","sex":"F","morph":"Leopard DH DG Pied","usd":100,"year":2026,"key":"F4794C__197","usd70":70.0,"twd":2251},{"code":"F4796C","sex":"F","morph":"Blackpastel Leopard DH DG Pied","usd":200,"year":2026,"key":"F4796C__198","usd70":140.0,"twd":4502},{"code":"F4797C","sex":"M","morph":"Blackpastel Leopard Pied Het DG","usd":400,"year":2026,"key":"F4797C__199","usd70":280.0,"twd":9005},{"code":"F4798C","sex":"M","morph":"Leopard Pied Het DG","usd":200,"year":2026,"key":"F4798C__200","usd70":140.0,"twd":4502},{"code":"F4799C","sex":"M","morph":"Leopard Pied Het DG","usd":200,"year":2026,"key":"F4799C__201","usd70":140.0,"twd":4502},{"code":"F4806C","sex":"F","morph":"Chocolate Confusion Leopard Lesser Clown 50%Albino","usd":1200,"year":2026,"key":"F4806C__202","usd70":840.0,"twd":27014},{"code":"F4807C","sex":"M","morph":"Enchi Spotnose Clown 50%Albino","usd":150,"year":2026,"key":"F4807C__203","usd70":105.0,"twd":3377},{"code":"F4809C","sex":"F","morph":"Enchi DH DG Clown 66%Hypo 50%Pied","usd":100,"year":2026,"key":"F4809C__204","usd70":70.0,"twd":2251},{"code":"F4812C","sex":"M","morph":"Leopard Butter DG Het Clown 66%Hypo 50%Pied","usd":400,"year":2026,"key":"F4812C__205","usd70":280.0,"twd":9005},{"code":"F4817C","sex":"F","morph":"Chocolate Confusion Leopard Lesser Het Clown 66%Albino","usd":800,"year":2026,"key":"F4817C__206","usd70":560.0,"twd":18010},{"code":"F4819C","sex":"M","morph":"Confusion Batman 66%Albino","usd":800,"year":2026,"key":"F4819C__207","usd70":560.0,"twd":18010},{"code":"F4820C","sex":"F","morph":"Leopard Chocolate Albino Clown","usd":1000,"year":2026,"key":"F4820C__208","usd70":700.0,"twd":22512},{"code":"F4823C","sex":"F","morph":"Confusion Chocolate Leopard Albino Clown","usd":1800,"year":2026,"key":"F4823C__209","usd70":1260.0,"twd":40522},{"code":"F4827C","sex":"M","morph":"Banana Leopard Enchi YB Het Clown","usd":200,"year":2026,"key":"F4827C__210","usd70":140.0,"twd":4502},{"code":"F4828C","sex":"M","morph":"Banana Leopard Enchi Calico YB Het Clown","usd":250,"year":2026,"key":"F4828C__211","usd70":175.0,"twd":5628},{"code":"F4829C","sex":"M","morph":"Banana Enchi Calico YB Het Clown","usd":250,"year":2026,"key":"F4829C__212","usd70":175.0,"twd":5628},{"code":"F4830C","sex":"F","morph":"Pied Het MJ Axanthic","usd":150,"year":2026,"key":"F4830C__213","usd70":105.0,"twd":3377},{"code":"F4831C","sex":"F","morph":"Pied Het MJ Axanthic","usd":150,"year":2026,"key":"F4831C__214","usd70":105.0,"twd":3377},{"code":"F4833C","sex":"F","morph":"Lightning","usd":400,"year":2026,"key":"F4833C__215","usd70":280.0,"twd":9005},{"code":"F4834C","sex":"M","morph":"Pastel DH Clown Pied 66%DG","usd":30,"year":2026,"key":"F4834C__216","usd70":21.0,"twd":675},{"code":"F4835C","sex":"F","morph":"OD Leopard DH Clown Pied 66%DG","usd":150,"year":2026,"key":"F4835C__217","usd70":105.0,"twd":3377},{"code":"F4836C","sex":"M","morph":"Pastel Pied Het Clown 66%DG","usd":100,"year":2026,"key":"F4836C__218","usd70":70.0,"twd":2251},{"code":"F4837C","sex":"F","morph":"Pastel Pied Het Clown 66%DG","usd":150,"year":2026,"key":"F4837C__219","usd70":105.0,"twd":3377},{"code":"F4838C","sex":"F","morph":"Leopard Pastel Pied Het Clown 66%DG","usd":200,"year":2026,"key":"F4838C__220","usd70":140.0,"twd":4502},{"code":"F4839C","sex":"M","morph":"Leopard Pied Het Clown 66%DG","usd":200,"year":2026,"key":"F4839C__221","usd70":140.0,"twd":4502},{"code":"F4840C","sex":"M","morph":"Blackhead Lavender","usd":300,"year":2026,"key":"F4840C__222","usd70":210.0,"twd":6754},{"code":"F4841C","sex":"F","morph":"Confusion Lavender","usd":500,"year":2026,"key":"F4841C__223","usd70":350.0,"twd":11256},{"code":"F4842C","sex":"F","morph":"Lavender","usd":150,"year":2026,"key":"F4842C__224","usd70":105.0,"twd":3377},{"code":"F4843C","sex":"M","morph":"Blackpastel Ultramel","usd":300,"year":2026,"key":"F4843C__225","usd70":210.0,"twd":6754},{"code":"F4844C","sex":"F","morph":"Blackpastel Ultramel","usd":400,"year":2026,"key":"F4844C__226","usd70":280.0,"twd":9005},{"code":"F4845C","sex":"F","morph":"Blackhead Mojave Black Pastel Ultramel","usd":700,"year":2026,"key":"F4845C__227","usd70":490.0,"twd":15758},{"code":"F4846C","sex":"M","morph":"Leopard YB DH DG Clown 66%Pied 50%Hypo","usd":80,"year":2026,"key":"F4846C__228","usd70":56.0,"twd":1801},{"code":"F4847C","sex":"M","morph":"Pinstripe DH DG Clown 66%Pied 50%Hypo","usd":80,"year":2026,"key":"F4847C__229","usd70":56.0,"twd":1801},{"code":"F4848C","sex":"F","morph":"Leopard Pinstripe DH DG Clown 66%Pied 50%Hypo","usd":150,"year":2026,"key":"F4848C__230","usd70":105.0,"twd":3377},{"code":"F4849C","sex":"F","morph":"Pinstripe Clown Het DG 66%Pied 50%Hypo","usd":300,"year":2026,"key":"F4849C__231","usd70":210.0,"twd":6754},{"code":"F4850C","sex":"F","morph":"Leopard YB Clown Het DG 66%Pied 50%Hypo","usd":400,"year":2026,"key":"F4850C__232","usd70":280.0,"twd":9005},{"code":"F4851C","sex":"M","morph":"Clown Pied Het DG 50%Hypo","usd":600,"year":2026,"key":"F4851C__233","usd70":420.0,"twd":13507},{"code":"F4852C","sex":"F","morph":"Leopard Pinstripe Clown Pied Het DG 50%Hypo","usd":800,"year":2026,"key":"F4852C__234","usd70":560.0,"twd":18010},{"code":"F4853C","sex":"F","morph":"Leopard Pinstripe Clown Pied Het DG 50%Hypo","usd":800,"year":2026,"key":"F4853C__235","usd70":560.0,"twd":18010},{"code":"F4855C","sex":"M","morph":"Chocolate DH Lavender Albino Clown 50%Albino","usd":50,"year":2026,"key":"F4855C__236","usd70":35.0,"twd":1126},{"code":"F4856C","sex":"M","morph":"Confusion Chocolate DH Lavender Albino Clown 50%Albino","usd":300,"year":2026,"key":"F4856C__237","usd70":210.0,"twd":6754},{"code":"F4858C","sex":"F","morph":"Spotnose Clown Het Lavender Albino 50%Albino","usd":300,"year":2026,"key":"F4858C__238","usd70":210.0,"twd":6754},{"code":"F4859C","sex":"F","morph":"Spotnose Clown Het Lavender Albino 50%Albino","usd":300,"year":2026,"key":"F4859C__239","usd70":210.0,"twd":6754},{"code":"F4860C","sex":"F","morph":"Spotnose Clown Het Lavender Albino 50%Albino","usd":300,"year":2026,"key":"F4860C__240","usd70":210.0,"twd":6754},{"code":"F4861C","sex":"F","morph":"Spotnose Clown Het Lavender Albino 50%Albino","usd":300,"year":2026,"key":"F4861C__241","usd70":210.0,"twd":6754},{"code":"F4862C","sex":"M","morph":"Leopard Spotnose Redstripe DH DG Clown","usd":200,"year":2026,"key":"F4862C__242","usd70":140.0,"twd":4502},{"code":"F4863C","sex":"M","morph":"Leopard Spotnose Redstripe YB DH DG Clown","usd":300,"year":2026,"key":"F4863C__243","usd70":210.0,"twd":6754},{"code":"F4864C","sex":"F","morph":"Leopard Spotnose Redstripe YB DG Het Clown","usd":1800,"year":2026,"key":"F4864C__244","usd70":1260.0,"twd":40522},{"code":"F4865C","sex":"M","morph":"Spotnose YB DG Het Clown","usd":300,"year":2026,"key":"F4865C__245","usd70":210.0,"twd":6754},{"code":"F4866C","sex":"F","morph":"Redstripe Spotnose YB DG Het Clown","usd":1800,"year":2026,"key":"F4866C__246","usd70":1260.0,"twd":40522},{"code":"F4867C","sex":"F","morph":"Spotnose YB Clown Het DG","usd":700,"year":2026,"key":"F4867C__247","usd70":490.0,"twd":15758},{"code":"F4868C","sex":"F","morph":"Spotnose YB DG Clown","usd":2000,"year":2026,"key":"F4868C__248","usd70":1400.0,"twd":45024},{"code":"F4869C","sex":"F","morph":"Blackhead Phantom 66%Clown","usd":150,"year":2026,"key":"F4869C__249","usd70":105.0,"twd":3377},{"code":"F4870C","sex":"F","morph":"Blackhead Phantom Leopard 66%Clown","usd":200,"year":2026,"key":"F4870C__250","usd70":140.0,"twd":4502},{"code":"F4871C","sex":"F","morph":"Blackhead Phantom Leopard 66%Clown","usd":200,"year":2026,"key":"F4871C__251","usd70":140.0,"twd":4502},{"code":"F4873C","sex":"M","morph":"Blackhead Phantom Clown","usd":500,"year":2026,"key":"F4873C__252","usd70":350.0,"twd":11256},{"code":"F4874C","sex":"M","morph":"Blackhead Phantom Leopard Clown","usd":700,"year":2026,"key":"F4874C__253","usd70":490.0,"twd":15758},{"code":"F4875C","sex":"M","morph":"Enchi Het Pied","usd":30,"year":2026,"key":"F4875C__254","usd70":21.0,"twd":675},{"code":"F4876C","sex":"F","morph":"OD Enchi Phantom YB Het Pied","usd":200,"year":2026,"key":"F4876C__255","usd70":140.0,"twd":4502},{"code":"F4877C","sex":"M","morph":"OD Enchi YB Het Pied","usd":100,"year":2026,"key":"F4877C__256","usd70":70.0,"twd":2251},{"code":"F4878C","sex":"F","morph":"Phantom Enchi YB pied","usd":300,"year":2026,"key":"F4878C__257","usd70":210.0,"twd":6754},{"code":"F4879C","sex":"M","morph":"Blackhead Clown","usd":200,"year":2026,"key":"F4879C__258","usd70":140.0,"twd":4502},{"code":"F4880C","sex":"M","morph":"Confusion Clown","usd":300,"year":2026,"key":"F4880C__259","usd70":210.0,"twd":6754},{"code":"F4881C","sex":"F","morph":"Confusion Pastel Clown","usd":400,"year":2026,"key":"F4881C__260","usd70":280.0,"twd":9005},{"code":"F4882C","sex":"M","morph":"Confusion Clown","usd":300,"year":2026,"key":"F4882C__261","usd70":210.0,"twd":6754},{"code":"F4883C","sex":"M","morph":"Confusion Blackhead Clown","usd":800,"year":2026,"key":"F4883C__262","usd70":560.0,"twd":18010},{"code":"F4884C","sex":"M","morph":"Enchi YB Het Pied","usd":50,"year":2026,"key":"F4884C__263","usd70":35.0,"twd":1126},{"code":"F4885C","sex":"F","morph":"Ivory Pied","usd":200,"year":2026,"key":"F4885C__264","usd70":140.0,"twd":4502},{"code":"F4886C","sex":"M","morph":"Redstripe YB DG Het Clown","usd":500,"year":2026,"key":"F4886C__265","usd70":350.0,"twd":11256},{"code":"F4887C","sex":"F","morph":"Enchi Pastel Clown","usd":150,"year":2026,"key":"F4887C__266","usd70":105.0,"twd":3377},{"code":"F4888C","sex":"M","morph":"Leopard Pastel Clown","usd":100,"year":2026,"key":"F4888C__267","usd70":70.0,"twd":2251},{"code":"F4889C","sex":"M","morph":"Pewter Clown","usd":100,"year":2026,"key":"F4889C__268","usd70":70.0,"twd":2251},{"code":"F4890C","sex":"M","morph":"Leopard Pewter Clown","usd":150,"year":2026,"key":"F4890C__269","usd70":105.0,"twd":3377},{"code":"F4891C","sex":"M","morph":"Leopard Enchi Cinnamon Clown","usd":150,"year":2026,"key":"F4891C__270","usd70":105.0,"twd":3377},{"code":"F4892C","sex":"F","morph":"Enchi Spotnose Clown","usd":250,"year":2026,"key":"F4892C__271","usd70":175.0,"twd":5628},{"code":"F4893C","sex":"M","morph":"Spotnose YB Clown","usd":200,"year":2026,"key":"F4893C__272","usd70":140.0,"twd":4502},{"code":"F4894C","sex":"M","morph":"Enchi YB Batman","usd":300,"year":2026,"key":"F4894C__273","usd70":210.0,"twd":6754},{"code":"F4895C","sex":"F","morph":"Het Clown","usd":30,"year":2026,"key":"F4895C__274","usd70":21.0,"twd":675},{"code":"F4896C","sex":"M","morph":"Pastel Hurricane Clown","usd":200,"year":2026,"key":"F4896C__275","usd70":140.0,"twd":4502},{"code":"F4897C","sex":"F","morph":"Leopard Pastel Clown","usd":150,"year":2026,"key":"F4897C__276","usd70":105.0,"twd":3377},{"code":"F4898C","sex":"F","morph":"Hurricane Clown","usd":300,"year":2026,"key":"F4898C__277","usd70":210.0,"twd":6754},{"code":"F4899C","sex":"M","morph":"Hurricane Clown","usd":200,"year":2026,"key":"F4899C__278","usd70":140.0,"twd":4502},{"code":"F4900C","sex":"F","morph":"Pastel DH Clown Pied 66%DG","usd":50,"year":2026,"key":"F4900C__279","usd70":35.0,"twd":1126},{"code":"F4901C","sex":"M","morph":"Leopard Pastel DH Clown Pied 66%DG","usd":70,"year":2026,"key":"F4901C__280","usd70":49.0,"twd":1576},{"code":"F4902C","sex":"F","morph":"Pastel DG DH Clown Pied","usd":400,"year":2026,"key":"F4902C__281","usd70":280.0,"twd":9005},{"code":"F4903C","sex":"F","morph":"Pastel DG Pied Het Clown","usd":800,"year":2026,"key":"F4903C__282","usd70":560.0,"twd":18010},{"code":"F4904C","sex":"M","morph":"DG DH Clown Pied","usd":200,"year":2026,"key":"F4904C__283","usd70":140.0,"twd":4502},{"code":"F4905C","sex":"M","morph":"Pied Het Clown 66%DG","usd":100,"year":2026,"key":"F4905C__284","usd70":70.0,"twd":2251},{"code":"F4906C","sex":"F","morph":"Pied Het Clown 66%DG","usd":150,"year":2026,"key":"F4906C__285","usd70":105.0,"twd":3377},{"code":"F4907C","sex":"F","morph":"Hurricane Clown","usd":300,"year":2026,"key":"F4907C__286","usd70":210.0,"twd":6754},{"code":"F4908C","sex":"F","morph":"Cinnamon Clown Pos Hurricane","usd":150,"year":2026,"key":"F4908C__287","usd70":105.0,"twd":3377},{"code":"F4909C","sex":"F","morph":"Hurricane Spotnose Clown","usd":800,"year":2026,"key":"F4909C__288","usd70":560.0,"twd":18010},{"code":"F4911C","sex":"F","morph":"Chocolate Spotnose Het Clown","usd":150,"year":2026,"key":"F4911C__289","usd70":105.0,"twd":3377},{"code":"F4912C","sex":"F","morph":"Chocolate Cinnamon Clown","usd":200,"year":2026,"key":"F4912C__290","usd70":140.0,"twd":4502},{"code":"F4913C","sex":"F","morph":"Chocolate Cinnamon Clown","usd":200,"year":2026,"key":"F4913C__291","usd70":140.0,"twd":4502},{"code":"F4914C","sex":"M","morph":"Chocolate Cinnamon Clown","usd":150,"year":2026,"key":"F4914C__292","usd70":105.0,"twd":3377},{"code":"F4915C","sex":"F","morph":"Cinnamon Spotnose Clown","usd":200,"year":2026,"key":"F4915C__293","usd70":140.0,"twd":4502},{"code":"F4916C","sex":"M","morph":"Leopard Spotnose Het Clown 66%DG","usd":100,"year":2026,"key":"F4916C__294","usd70":70.0,"twd":2251},{"code":"F4917C","sex":"M","morph":"Redstripe Spotnose YB Het Clown 66%DG","usd":300,"year":2026,"key":"F4917C__295","usd70":210.0,"twd":6754},{"code":"F4918C","sex":"F","morph":"Redstripe Spotnose YB Het Clown 66%DG","usd":500,"year":2026,"key":"F4918C__296","usd70":350.0,"twd":11256},{"code":"F4919C","sex":"F","morph":"Leopard Redstripe YB Het Clown 66%DG","usd":300,"year":2026,"key":"F4919C__297","usd70":210.0,"twd":6754},{"code":"F4920C","sex":"F","morph":"Redstripe YB DG Crypton","usd":1000,"year":2026,"key":"F4920C__298","usd70":700.0,"twd":22512},{"code":"F4921C","sex":"M","morph":"Redstripe DG Crypton","usd":500,"year":2026,"key":"F4921C__299","usd70":350.0,"twd":11256},{"code":"F4922C","sex":"F","morph":"Leopard Redstripe YB DG Het Clown","usd":900,"year":2026,"key":"F4922C__300","usd70":630.0,"twd":20261},{"code":"F4923C","sex":"F","morph":"Leopard Spotnose Redstripe YB DG Het Clown","usd":1800,"year":2026,"key":"F4923C__301","usd70":1260.0,"twd":40522},{"code":"F4924","sex":"F","morph":"GHI Hypo","usd":200,"year":2026,"key":"F4924__302","usd70":140.0,"twd":4502},{"code":"F4925","sex":"F","morph":"GHI Mojave Hypo","usd":700,"year":2026,"key":"F4925__303","usd70":490.0,"twd":15758},{"code":"F4927","sex":"M","morph":"GHI Mojave Hypo","usd":500,"year":2026,"key":"F4927__304","usd70":350.0,"twd":11256},{"code":"F1687","sex":"F","morph":"Mojave DH Monsoon Sunset","usd":1000,"year":2025,"key":"F1687__305","usd70":700.0,"twd":22512},{"code":"F1690","sex":"F","morph":"DH Monsoon Sunset","usd":1000,"year":2025,"key":"F1690__306","usd70":700.0,"twd":22512},{"code":"F1691","sex":"F","morph":"DH Monsoon Sunset","usd":1000,"year":2025,"key":"F1691__307","usd70":700.0,"twd":22512},{"code":"F2597","sex":"M","morph":"Monsoon Pied","usd":3000,"year":2025,"key":"F2597__308","usd70":2100.0,"twd":67536},{"code":"F2724","sex":"F","morph":"Enchi Pixel Het Clown","usd":500,"year":2025,"key":"F2724__309","usd70":350.0,"twd":11256},{"code":"F2725","sex":"M","morph":"Redhead Pixel Het Clown","usd":1000,"year":2025,"key":"F2725__310","usd70":700.0,"twd":22512},{"code":"F2775","sex":"M","morph":"Redstripe Pixel","usd":200,"year":2025,"key":"F2775__311","usd70":140.0,"twd":4502},{"code":"F2776","sex":"M","morph":"Redstripe Pixel","usd":200,"year":2025,"key":"F2776__312","usd70":140.0,"twd":4502},{"code":"F2840","sex":"F","morph":"Leopard Pixel Het Clown","usd":500,"year":2025,"key":"F2840__313","usd70":350.0,"twd":11256},{"code":"F2842","sex":"F","morph":"Leopard YB Pixel Het Clown","usd":600,"year":2025,"key":"F2842__314","usd70":420.0,"twd":13507},{"code":"F2844","sex":"M","morph":"Leopard Redstripe Pixel Het Clown","usd":600,"year":2025,"key":"F2844__315","usd70":420.0,"twd":13507},{"code":"F2847","sex":"M","morph":"Stranger Redstripe Pixel Het Clown","usd":1000,"year":2025,"key":"F2847__316","usd70":700.0,"twd":22512},{"code":"F3245","sex":"F","morph":"Stranger YB DH Clown Pied","usd":600,"year":2025,"key":"F3245__317","usd70":420.0,"twd":13507},{"code":"F3255","sex":"F","morph":"Cypress Redstripe Leopard Clown","usd":1200,"year":2025,"key":"F3255__318","usd70":840.0,"twd":27014},{"code":"F3289","sex":"M","morph":"GHI Vanilla Pastel Het Pied 50%Sunset","usd":50,"year":2025,"key":"F3289__319","usd70":35.0,"twd":1126},{"code":"F3521","sex":"M","morph":"OD Spotnose TH DG VPI Axanthic Clown","usd":150,"year":2025,"key":"F3521__320","usd70":105.0,"twd":3377},{"code":"F3525","sex":"F","morph":"Enchi YB Clown TH Hypo DG Pied","usd":1200,"year":2025,"key":"F3525__321","usd70":840.0,"twd":27014},{"code":"F3534","sex":"M","morph":"Redstripe YB Spotnose TH DG VPI Axanthic Clown","usd":300,"year":2025,"key":"F3534__322","usd70":210.0,"twd":6754},{"code":"F3537","sex":"F","morph":"Mojave Fire Clown TH Hypo DG Pied","usd":1000,"year":2025,"key":"F3537__323","usd70":700.0,"twd":22512},{"code":"F3541","sex":"M","morph":"YB Pied TH Hypo DG Clown","usd":500,"year":2025,"key":"F3541__324","usd70":350.0,"twd":11256},{"code":"F3555","sex":"F","morph":"Acid OD YB DH DG Clown","usd":600,"year":2025,"key":"F3555__325","usd70":420.0,"twd":13507},{"code":"F3562","sex":"F","morph":"Copper YB Pied DH DG Clown Pos Pixel Leopard","usd":900,"year":2025,"key":"F3562__326","usd70":630.0,"twd":20261},{"code":"F3587","sex":"M","morph":"DG QH Hypo VPI Axanthic Clown Pied","usd":2500,"year":2025,"key":"F3587__327","usd70":1750.0,"twd":56280},{"code":"F3607","sex":"M","morph":"Redstripe Leopard Mojave Clown DH VPI Axanthic DG","usd":500,"year":2025,"key":"F3607__328","usd70":350.0,"twd":11256},{"code":"F3625","sex":"M","morph":"Copper Enchi YB QH VPI Axanthic DG Clown Pied","usd":1000,"year":2025,"key":"F3625__329","usd70":700.0,"twd":22512},{"code":"F3626","sex":"M","morph":"Copper Redstripe Enchi YB TH DG Clown Pied","usd":400,"year":2025,"key":"F3626__330","usd70":280.0,"twd":9005},{"code":"F3650","sex":"M","morph":"Acid YB DG Clown (PB)","usd":2500,"year":2025,"key":"F3650__331","usd70":1750.0,"twd":56280},{"code":"F3653","sex":"F","morph":"Pastel Spotnose Clown DH DG VPI Axanthic","usd":2000,"year":2025,"key":"F3653__332","usd70":1400.0,"twd":45024},{"code":"F3658","sex":"F","morph":"Black Pastel Fire YB Redstripe Clown Het DG","usd":1500,"year":2025,"key":"F3658__333","usd70":1050.0,"twd":33768},{"code":"F3661","sex":"F","morph":"Acid TH DG VPI Axanthic Clown","usd":2000,"year":2025,"key":"F3661__334","usd70":1400.0,"twd":45024},{"code":"F3663","sex":"M","morph":"Enchi DG TH Hypo VPI Axanthic Clown Pos Redhead","usd":800,"year":2025,"key":"F3663__335","usd70":560.0,"twd":18010},{"code":"F3664","sex":"M","morph":"Black Pastel Acid Redhead QH DG Clown VPI Axanthic Pied","usd":1800,"year":2025,"key":"F3664__336","usd70":1260.0,"twd":40522},{"code":"F1505","sex":"M","morph":"Redhead Leopard Spotnose Enchi TH DG VPI Axanthic Clown (PB)","usd":1200,"year":2024,"key":"F1505__337","usd70":840.0,"twd":27014},{"code":"F2307","sex":"F","morph":"Pastel DH Sunset VPI Axanthic","usd":500,"year":2024,"key":"F2307__338","usd70":350.0,"twd":11256},{"code":"F2309","sex":"F","morph":"Pastel QH Sunset VPI Axanthic Clown Pied","usd":3000,"year":2024,"key":"F2309__339","usd70":2100.0,"twd":67536},{"code":"F3419","sex":"F","morph":"Mojave TH Axanthic(Black&TSK) Hypo Pied (PB)","usd":300,"year":2024,"key":"F3419__340","usd70":210.0,"twd":6754},{"code":"F3422","sex":"F","morph":"Confusion Het Axanthic(Black&TSK)","usd":500,"year":2024,"key":"F3422__341","usd70":350.0,"twd":11256},{"code":"F2410","sex":"F","morph":"QH Axanthic(Black&TSK) DG Clown Pied","usd":1500,"year":2024,"key":"F2410__342","usd70":1050.0,"twd":33768},{"code":"F2409","sex":"F","morph":"QH Axanthic(Black&TSK) DG Clown Pied (PB)","usd":1800,"year":2024,"key":"F2409__343","usd70":1260.0,"twd":40522},{"code":"F2408","sex":"F","morph":"QH Axanthic(Black&TSK) DG Clown Pied","usd":1500,"year":2024,"key":"F2408__344","usd70":1050.0,"twd":33768},{"code":"F3309","sex":"F","morph":"OD YB Enchi Pied 50%Black & TSK Axanthic","usd":500,"year":2023,"key":"F3309__345","usd70":350.0,"twd":11256},{"code":"F3717","sex":"M","morph":"Blackhead Pastel Pied Het MJ Axanthic (PB)","usd":300,"year":2023,"key":"F3717__346","usd70":210.0,"twd":6754},{"code":"F2449","sex":"M","morph":"Cypress Lace YB Het Clown (PB)","usd":1500,"year":2023,"key":"F2449__347","usd70":1050.0,"twd":33768},{"code":"F3665","sex":"M","morph":"VPI Axanthic DG Clown (PB)","usd":17500,"year":2023,"key":"F3665__348","usd70":12250.0,"twd":393960},{"code":"F1897","sex":"M","morph":"Enchi Pompeii (PB)","usd":1800,"year":2022,"key":"F1897__349","usd70":1260.0,"twd":40522},{"code":"F3738","sex":"F","morph":"Blackhead Mojave Enchi Pastel Pied  (PB)","usd":500,"year":2020,"key":"F3738__350","usd70":350.0,"twd":11256},{"code":"F1979","sex":"F","morph":"Axanthic(Black&TSK) GS (PB)","usd":500,"year":2020,"key":"F1979__351","usd70":350.0,"twd":11256},{"code":"F1996","sex":"F","morph":"Fire Enchi Het Tri-Stripe (PB)","usd":300,"year":2020,"key":"F1996__352","usd70":210.0,"twd":6754},{"code":"F2453","sex":"M","morph":"Lace Fire YB Spotnose Het Clown (PB)","usd":1000,"year":2020,"key":"F2453__353","usd70":700.0,"twd":22512},{"code":"F2421","sex":"F","morph":"OD Enchi Butter Clown","usd":400,"year":2020,"key":"F2421__354","usd70":280.0,"twd":9005},{"code":"F3902SH","sex":"M","morph":"Blackhead Pastel Mojave Enchi YB Pied (PB)","usd":300,"year":2022,"key":"F3902SH__355","usd70":210.0,"twd":6754},{"code":"F3915SH","sex":"F","morph":"Clown (PB)","usd":200,"year":2020,"key":"F3915SH__356","usd70":140.0,"twd":4502}];
const FABULOUS_DOC = doc(db, 'im_cost_params', 'fabulous_selection');
const FABULOUS_VERSION_PREFIX = 'fabulous_version_';
let fabulousVersions = [];
let fabulousSelected = new Set(), fabulousRate = 32.16, fabulousMarket = {}, fabulousExpenses = [], fabulousLoaded = false, fabulousSaveTimer = null;
const FABULOUS_MIN_ORDER_USD = 35000;
function fabulousDefaultExpenses(){return [{id:'shipping',name:'國際運費',amount:0},{id:'agent',name:'代辦／貿易商費用',amount:0},{id:'domestic',name:'國內運費',amount:0}];}
function fabulousEsc(v){return String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));}
function fabulous70Usd(r){return Number(r.usd)*.70;}
function fabulousTwd(r){return Math.round(fabulous70Usd(r)*1.15*fabulousRate);}
function fabulousMarketValue(r){return Math.max(0,Number(fabulousMarket[r.key])||0);}
function fabulousMarketUsd(r){const twd=fabulousMarketValue(r);return twd>0&&fabulousRate>0?Math.round((twd/fabulousRate)/50)*50:0;}
function fabulousSelectedRows(){return FABULOUS_SEED.filter(r=>fabulousSelected.has(r.key));}
function fabulousExtraTotal(){return fabulousExpenses.reduce((s,x)=>s+(Number(x.amount)||0),0);}
function fabulousSelectedImportTotal(){return fabulousSelectedRows().reduce((s,r)=>s+fabulousTwd(r),0);}
function fabulousAllocatedExtra(r){
  if(!fabulousSelected.has(r.key)) return 0;
  const base=fabulousTwd(r), total=fabulousSelectedImportTotal(), extra=fabulousExtraTotal();
  if(base<=0 || total<=0 || extra<=0) return 0;
  return extra*(base/total);
}
function fabulousActualCost(r){
  if(!fabulousSelected.has(r.key)) return 0;
  return Math.round(fabulousTwd(r)+fabulousAllocatedExtra(r));
}
function fabulousRowProfit(r){
  if(!fabulousSelected.has(r.key)) return 0;
  const market=fabulousMarketValue(r);
  const actual=fabulousActualCost(r);
  return market>0 ? Math.round(market-actual) : 0;
}
function fabulousVisibleRows(){const q=(document.getElementById('fab-search')?.value||'').trim().toLowerCase(),year=document.getElementById('fab-year')?.value||'all',sex=document.getElementById('fab-sex')?.value||'all';return FABULOUS_SEED.filter(r=>(!q||(`${r.code} ${r.morph}`.toLowerCase().includes(q)))&&(year==='all'||String(r.year)===year)&&(sex==='all'||r.sex===sex));}
window.fabulousRenderTable=function(){const body=document.getElementById('fab-table-body');if(!body)return;const rows=fabulousVisibleRows();body.innerHTML=rows.map(r=>{const checked=fabulousSelected.has(r.key),usd70=fabulous70Usd(r),twd=fabulousTwd(r),actual=fabulousActualCost(r),market=fabulousMarketValue(r),profit=fabulousRowProfit(r);return `<tr class="${checked?'fab-selected':''}"><td><input type="checkbox" ${checked?'checked':''} onchange="fabulousToggle('${r.key}',this.checked)"></td><td><strong>${fabulousEsc(r.code)}</strong></td><td>${r.sex==='F'?'♀ 母':'♂ 公'}</td><td>${r.year}</td><td>${fabulousEsc(r.morph)}</td><td class="fab-price">$${Number(r.usd).toLocaleString('en-US')}</td><td class="fab-price">$${usd70.toLocaleString('en-US',{maximumFractionDigits:2})}</td><td class="fab-price fab-twd">NT$${twd.toLocaleString('en-US')}</td><td class="fab-price fab-twd">${checked?'NT$'+actual.toLocaleString('en-US'):'—'}</td><td><input class="fab-market-input" type="number" min="0" step="1" value="${market||''}" placeholder="0" onchange="fabulousSetMarket('${r.key}',this.value)"></td><td class="fab-price">${market>0?'US$'+fabulousMarketUsd(r).toLocaleString('en-US',{maximumFractionDigits:2}):'—'}</td><td class="fab-price" style="${profit<0?'color:#a11':'color:#27703e'}">${checked&&market>0?(profit<0?'-NT$':'NT$')+Math.abs(profit).toLocaleString('en-US'):'—'}</td></tr>`;}).join('');const vc=document.getElementById('fab-visible-count');if(vc)vc.textContent=`目前顯示 ${rows.length} 筆`;fabulousUpdateSummary();};
window.fabulousSetMarket=function(key,value){fabulousMarket[key]=Math.max(0,Number(value)||0);fabulousRenderTable();fabulousScheduleSave();};
window.fabulousToggle=function(key,checked){checked?fabulousSelected.add(key):fabulousSelected.delete(key);fabulousRenderTable();fabulousScheduleSave();};
window.fabulousSelectVisible=function(checked){fabulousVisibleRows().forEach(r=>checked?fabulousSelected.add(r.key):fabulousSelected.delete(r.key));fabulousRenderTable();fabulousScheduleSave();};
window.fabulousSelectAll=function(){
  FABULOUS_SEED.forEach(r=>fabulousSelected.add(r.key));
  fabulousRenderTable();
  fabulousScheduleSave();
  window.showToast?.(`✅ 已全選 ${FABULOUS_SEED.length} 筆`);
};
window.fabulousClearSelection=function(){fabulousSelected.clear();fabulousRenderTable();fabulousScheduleSave();};
window.fabulousRateChanged=function(){fabulousRate=Math.max(0,Number(document.getElementById('fab-rate')?.value||0));fabulousRenderTable();fabulousScheduleSave();};
function fabulousUpdateSummary(){
  const selected=fabulousSelectedRows();
  const snakeCost=selected.reduce((s,r)=>s+fabulousTwd(r),0);
  const selected70Usd=selected.reduce((s,r)=>s+fabulous70Usd(r),0);
  const extra=fabulousExtraTotal();
  const actualTotal=snakeCost+extra;
  const marketTotal=selected.reduce((s,r)=>s+fabulousMarketValue(r),0);
  const profit=marketTotal-actualTotal;
  const marketFilled=selected.filter(r=>fabulousMarketValue(r)>0).length;
  const set=(id,txt)=>{const el=document.getElementById(id);if(el)el.textContent=txt;};

  set('fab-selected-count',String(selected.length));
  set('fab-selected-twd','NT$'+snakeCost.toLocaleString('en-US'));
  set('fab-market-filled',`${marketFilled} / ${selected.length}`);
  set('fab-sum-snake-cost','NT$'+snakeCost.toLocaleString('en-US'));
  set('fab-sum-extra','NT$'+extra.toLocaleString('en-US'));
  set('fab-sum-import-total','NT$'+snakeCost.toLocaleString('en-US'));
  set('fab-sum-market','NT$'+marketTotal.toLocaleString('en-US'));
  set('fab-sum-actual-total','NT$'+actualTotal.toLocaleString('en-US'));
  set('fab-sum-profit',(profit<0?'-NT$':'NT$')+Math.abs(profit).toLocaleString('en-US'));

  const progress=Math.min(100,(selected70Usd/FABULOUS_MIN_ORDER_USD)*100);
  const remain=Math.max(0,FABULOUS_MIN_ORDER_USD-selected70Usd);
  set('fab-min-order-current','$'+selected70Usd.toLocaleString('en-US',{maximumFractionDigits:2}));
  set('fab-min-order-percent',progress.toFixed(1)+'%');

  const status=document.getElementById('fab-min-order-status');
  const remaining=document.getElementById('fab-min-order-remaining');
  const bar=document.getElementById('fab-min-order-bar');
  if(status){
    status.textContent=selected70Usd>=FABULOUS_MIN_ORDER_USD?'✅ 已達起貨門檻':'尚未達標';
    status.style.color=selected70Usd>=FABULOUS_MIN_ORDER_USD?'#27703e':'#a65d2b';
  }
  if(remaining){
    remaining.textContent=selected70Usd>=FABULOUS_MIN_ORDER_USD
      ? `已超過 $${(selected70Usd-FABULOUS_MIN_ORDER_USD).toLocaleString('en-US',{maximumFractionDigits:2})}`
      : `還差 $${remain.toLocaleString('en-US',{maximumFractionDigits:2})}`;
  }
  if(bar) bar.style.width=progress+'%';
}
function fabulousRenderExpenses(){const el=document.getElementById('fab-expenses');if(!el)return;el.innerHTML=fabulousExpenses.map((x,i)=>`<div class="fab-expense-row"><input class="form-input" style="padding:8px" value="${fabulousEsc(x.name)}" placeholder="費用名稱" oninput="fabulousUpdateExpense(${i},'name',this.value)"><input class="form-input" style="padding:8px" type="number" min="0" step="1" value="${Number(x.amount)||''}" placeholder="0" oninput="fabulousUpdateExpense(${i},'amount',this.value)"><button class="btn-small" style="color:#a11;padding:7px" onclick="fabulousRemoveExpense(${i})">×</button></div>`).join('');}
window.fabulousAddExpense=function(){fabulousExpenses.push({id:'e'+Date.now(),name:'',amount:0});fabulousRenderExpenses();fabulousUpdateSummary();fabulousScheduleSave();};
window.fabulousRemoveExpense=function(i){fabulousExpenses.splice(i,1);fabulousRenderExpenses();fabulousRenderTable();fabulousScheduleSave();};
window.fabulousUpdateExpense=function(i,key,value){if(!fabulousExpenses[i])return;fabulousExpenses[i][key]=key==='amount'?(Number(value)||0):value;fabulousRenderTable();fabulousScheduleSave();};
function fabulousScheduleSave(){clearTimeout(fabulousSaveTimer);fabulousSaveTimer=setTimeout(()=>fabulousSave(true),600);}
window.fabulousScheduleSave=fabulousScheduleSave; // T-0078：批次名稱、來源目的地、備註的欄位要呼叫得到，不然改了不會自動存
function fabulousSelectedExportRows(){
  return fabulousSelectedRows().map(r=>{
    const listUsd=Number(r.usd)||0, usd70=fabulous70Usd(r), importTwd=fabulousTwd(r), actualTwd=fabulousActualCost(r), marketTwd=fabulousMarketValue(r);
    const marketUsd=fabulousMarketUsd(r);
    const saleUsd=marketUsd>0?marketUsd:listUsd;
    return {code:r.code,sex:r.sex,year:r.year,morph:r.morph,listUsd,usd70,importTwd,actualTwd,marketTwd,marketUsd,saleUsd,profit:marketTwd>0?Math.round(marketTwd-actualTwd):null};
  });
}
window.fabulousCopySelected=async function(){
  const rows=fabulousSelectedExportRows();
  if(!rows.length){window.showToast?.('目前沒有勾選任何品項');return;}
  const total70=rows.reduce((s,r)=>s+r.usd70,0), totalImport=rows.reduce((s,r)=>s+r.importTwd,0), totalActual=rows.reduce((s,r)=>s+r.actualTwd,0), totalMarket=rows.reduce((s,r)=>s+(r.marketTwd||0),0), totalProfit=totalMarket-totalActual;
  const lines=[
    'FABULOUS 選貨清單',
    `已選：${rows.length} 隻`,
    `7折後總額：US$${total70.toLocaleString('en-US',{maximumFractionDigits:2})} / 最低起貨 US$35,000`,
    `進口成本（含15%關稅）：NT$${totalImport.toLocaleString('en-US')}`,
    `實際總成本：NT$${totalActual.toLocaleString('en-US')}`,
    `市場價合計：NT$${totalMarket.toLocaleString('en-US')}`,
    `預估可賺：${totalProfit<0?'-NT$':'NT$'}${Math.abs(totalProfit).toLocaleString('en-US')}`,
    '',
    ...rows.map((r,i)=>`${i+1}. ${r.code}｜${r.sex}｜${r.year}｜${r.morph}｜清單 US$${r.listUsd.toLocaleString('en-US')}｜7折 US$${r.usd70.toLocaleString('en-US',{maximumFractionDigits:2})}｜進口成本 NT$${r.importTwd.toLocaleString('en-US')}｜實際成本 NT$${r.actualTwd.toLocaleString('en-US')}${r.marketTwd>0?`｜市場價 NT$${r.marketTwd.toLocaleString('en-US')}｜毛利 ${r.profit<0?'-NT$':'NT$'}${Math.abs(r.profit).toLocaleString('en-US')}`:''}`)
  ];
  const text=lines.join('\n');
  try{await navigator.clipboard.writeText(text);}catch(e){const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();}
  window.showToast?.(`✅ 已複製 ${rows.length} 隻選貨清單`);
};
window.fabulousExportSelectedPDF=function(){
  const rows=fabulousSelectedExportRows();
  if(!rows.length){window.showToast?.('目前沒有勾選任何品項');return;}

  const total70=rows.reduce((s,r)=>s+r.usd70,0);
  const totalImport=rows.reduce((s,r)=>s+r.importTwd,0);
  const totalActual=rows.reduce((s,r)=>s+r.actualTwd,0);
  const totalMarket=rows.reduce((s,r)=>s+(r.marketTwd||0),0);
  const totalProfit=totalMarket-totalActual;
  const reached=total70>=FABULOUS_MIN_ORDER_USD;
  const remain=Math.max(0,FABULOUS_MIN_ORDER_USD-total70);
  const progress=Math.min(100,(total70/FABULOUS_MIN_ORDER_USD)*100);
  const batchName=document.getElementById('fab-batch-name')?.value?.trim()||'FABULOUS 選貨批次';
  const route=document.getElementById('fab-route')?.value?.trim()||'美國 → 台灣';
  const note=document.getElementById('fab-note')?.value?.trim()||'';
  const now=new Date();
  const created=`${now.getFullYear()}/${String(now.getMonth()+1).padStart(2,'0')}/${String(now.getDate()).padStart(2,'0')} ${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
  const esc=v=>String(v??'').replace(/[&<>\"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[m]));
  const money=v=>'NT$'+Math.round(Number(v)||0).toLocaleString('en-US');
  const usd=v=>'US$'+Number(v||0).toLocaleString('en-US',{maximumFractionDigits:2});

  const rowHtml=rows.map((r,i)=>{
    const profit=r.profit;
    return `<tr>
      <td class="num">${i+1}</td>
      <td class="code">${esc(r.code)}</td>
      <td class="center">${esc(r.sex)}</td>
      <td class="center">${esc(r.year)}</td>
      <td class="morph">${esc(r.morph)}</td>
      <td class="money">${usd(r.usd70)}</td>
      <td class="money">${money(r.importTwd)}</td>
      <td class="money">${money(r.actualTwd)}</td>
      <td class="money">${r.marketTwd>0?money(r.marketTwd):'—'}</td>
      <td class="money ${profit!=null?(profit>=0?'positive':'negative'):''}">${profit==null?'—':(profit<0?'-':'')+money(Math.abs(profit))}</td>
    </tr>`;
  }).join('');

  const w=window.open('','_blank');
  if(!w){window.showToast?.('瀏覽器阻擋了 PDF 視窗，請允許彈出視窗');return;}
  w.document.write(withPrintBar(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${esc(batchName)} - FABULOUS 選貨清單</title>
  <style>
    @page{size:A4 landscape;margin:10mm}
    *{box-sizing:border-box}
    html,body{margin:0;padding:0;background:#f3f0eb;color:#2c211b;font-family:"Noto Sans TC","Microsoft JhengHei","PingFang TC",Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .page{width:100%;background:#fff;padding:10mm 10mm 8mm;min-height:190mm}
    .top{display:flex;justify-content:space-between;align-items:flex-start;gap:18px;border-bottom:2px solid #9d6238;padding-bottom:5mm;margin-bottom:5mm}
    .brand{font-size:10px;letter-spacing:3px;color:#9d6238;font-weight:800;margin-bottom:3px}.title{font-size:24px;font-weight:900;letter-spacing:.5px}.sub{font-size:10px;color:#796b61;margin-top:5px}
    .badge{padding:7px 11px;border-radius:999px;font-size:10px;font-weight:800;white-space:nowrap}.ok{background:#e9f5ed;color:#25633a;border:1px solid #b7d9c1}.no{background:#fff1e5;color:#a25720;border:1px solid #efd0b5}
    .meta{display:grid;grid-template-columns:1.2fr .9fr .9fr;gap:8px;margin-bottom:4mm}.meta div{background:#faf7f3;border:1px solid #eadfd5;border-radius:8px;padding:8px 10px}.meta small{display:block;font-size:8px;color:#8c7b70;margin-bottom:3px}.meta strong{font-size:11px}
    .summary{display:grid;grid-template-columns:repeat(6,1fr);gap:7px;margin-bottom:4mm}.card{border:1px solid #eadfd5;border-radius:8px;padding:8px 9px;background:#fff}.card small{display:block;font-size:7.5px;color:#85766b;margin-bottom:3px}.card strong{font-size:12px}.card.profit strong{color:${totalProfit>=0?'#25633a':'#9b2c2c'}}
    .threshold{border:1px solid #eadfd5;border-radius:8px;padding:8px 10px;margin-bottom:4mm;background:#fcfaf7}.threshold-line{display:flex;justify-content:space-between;font-size:8.5px;margin-bottom:5px}.track{height:6px;background:#eee7e1;border-radius:999px;overflow:hidden}.fill{height:100%;width:${progress}%;background:#9d6238}.threshold-note{font-size:7.5px;color:#85766b;margin-top:4px}
    table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:7px}th{background:#4f3627;color:#fff;font-weight:700;padding:5px 4px;border:1px solid #4f3627}td{padding:4px;border:1px solid #e5ddd6;vertical-align:top;line-height:1.25}tbody tr:nth-child(even){background:#fcfaf8}.num{width:3%;text-align:center}.code{width:7%;font-weight:800}.center{text-align:center}.morph{width:28%;word-break:break-word}.money{text-align:right;white-space:nowrap}.positive{color:#25633a;font-weight:700}.negative{color:#9b2c2c;font-weight:700}
    th:nth-child(1){width:3%}th:nth-child(2){width:7%}th:nth-child(3){width:4%}th:nth-child(4){width:5%}th:nth-child(5){width:28%}th:nth-child(6){width:9%}th:nth-child(7){width:10%}th:nth-child(8){width:10%}th:nth-child(9){width:10%}th:nth-child(10){width:10%}
    .note{margin-top:4mm;padding:8px 10px;background:#faf7f3;border-left:3px solid #9d6238;font-size:8px;line-height:1.55;color:#6e6056}.footer{margin-top:4mm;display:flex;justify-content:space-between;font-size:7.5px;color:#9a8c82}
    @media print{body{background:#fff}.page{padding:0;min-height:auto}.no-print{display:none}thead{display:table-header-group}tr{page-break-inside:avoid}}
  </style></head><body><div class="page">
    <div class="top"><div><div class="brand">HM.PYTHONS</div><div class="title">FABULOUS 選貨清單</div><div class="sub">${esc(batchName)} · ${esc(route)} · 匯出時間 ${created}</div></div><div class="badge ${reached?'ok':'no'}">${reached?'✓ 已達最低起貨量':'尚未達最低起貨量'}</div></div>
    <div class="meta"><div><small>已挑選數量</small><strong>${rows.length} 隻</strong></div><div><small>7折後累積</small><strong>${usd(total70)}</strong></div><div><small>最低起貨門檻</small><strong>US$35,000</strong></div></div>
    <div class="threshold"><div class="threshold-line"><strong>${usd(total70)} / US$35,000</strong><span>${reached?'超過 '+usd(total70-FABULOUS_MIN_ORDER_USD):'還差 '+usd(remain)}</span></div><div class="track"><div class="fill"></div></div><div class="threshold-note">起貨門檻只計算供應商 7 折後 USD，不含 15% 關稅與其他進口費用。</div></div>
    <div class="summary"><div class="card"><small>進口成本（含15%關稅）</small><strong>${money(totalImport)}</strong></div><div class="card"><small>實際總成本</small><strong>${money(totalActual)}</strong></div><div class="card"><small>市場價合計</small><strong>${money(totalMarket)}</strong></div><div class="card profit"><small>預估可賺</small><strong>${totalProfit<0?'-':''}${money(Math.abs(totalProfit))}</strong></div><div class="card"><small>USD/TWD 匯率</small><strong>${Number(fabulousRate).toFixed(2)}</strong></div><div class="card"><small>供應商折扣</small><strong>70%</strong></div></div>
    <table><thead><tr><th>#</th><th>編號</th><th>性別</th><th>年份</th><th>Morph</th><th>7折 USD</th><th>進口成本</th><th>實際成本</th><th>市場價</th><th>預估毛利</th></tr></thead><tbody>${rowHtml}</tbody></table>
    ${note?`<div class="note"><strong>批次備註：</strong>${esc(note).replace(/\n/g,'<br>')}</div>`:''}
    <div class="footer"><span>關稅固定以 15% 計入進口成本；其他費用依已勾選個體進口成本比例攤提。</span><span>HM.PYTHONS · FABULOUS Selection</span></div>
  </div><script>window.onload=()=>setTimeout(()=>window.print(),350)<\/script></body></html>`));
  w.document.close();
};

window.fabulousExportSelectedCSV=function(){
  const rows=fabulousSelectedExportRows();
  if(!rows.length){window.showToast?.('目前沒有勾選任何品項');return;}
  const esc=v=>`"${String(v??'').replace(/"/g,'""')}"`;
  const header=['編號','性別','年份','Morph','清單USD','7折USD','進口成本TWD(含15%關稅)','實際成本TWD(含攤提)','市場價TWD','預估毛利TWD'];
  const body=rows.map(r=>[r.code,r.sex,r.year,r.morph,r.listUsd,r.usd70,r.importTwd,r.actualTwd,r.marketTwd||'',r.profit??''].map(esc).join(','));
  const total70=rows.reduce((s,r)=>s+r.usd70,0), totalImport=rows.reduce((s,r)=>s+r.importTwd,0), totalActual=rows.reduce((s,r)=>s+r.actualTwd,0), totalMarket=rows.reduce((s,r)=>s+(r.marketTwd||0),0), totalProfit=totalMarket-totalActual;
  body.push('',[esc('已選數量'),esc(rows.length)].join(','),[esc('7折後總額USD'),esc(total70)].join(','),[esc('最低起貨門檻USD'),esc(35000)].join(','),[esc('進口成本合計TWD'),esc(totalImport)].join(','),[esc('實際總成本TWD'),esc(totalActual)].join(','),[esc('市場價合計TWD'),esc(totalMarket)].join(','),[esc('預估可賺TWD'),esc(totalProfit)].join(','));
  const blob=new Blob(['\uFEFF'+header.map(esc).join(',')+'\n'+body.join('\n')],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a'),now=new Date();
  const stamp=`${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}_${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}`;
  a.href=url;a.download=`FABULOUS_selected_${stamp}.csv`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  window.showToast?.(`✅ 已匯出 ${rows.length} 隻 CSV`);
};



window.fabulousExportCustomerPDF=function(){
  const rows=fabulousSelectedExportRows();
  if(!rows.length){window.showToast?.('目前沒有勾選任何品項');return;}
  const esc=s=>String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
  const tableRows=rows.map((r,i)=>`<tr>
    <td>${i+1}</td>
    <td class="code">${esc(r.code)}</td>
    <td class="year">${esc(r.year)}</td>
    <td class="morph">${esc(r.morph)}</td>
    <td>${r.sex==='F'?'F':'M'}</td>
    <td class="num price">US$${r.saleUsd.toLocaleString('en-US',{maximumFractionDigits:0})}</td>
  </tr>`).join('');

  const html=`<!doctype html><html><head><meta charset="utf-8"><title>FABULOUS PARK | Ball Python Price List</title><style>
  @page{size:A4 portrait;margin:0}
  *{box-sizing:border-box}
  body{font-family:Arial,"Noto Sans KR",sans-serif;color:#201812;margin:0;background:#fff;padding:12mm}
  .head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #6f3f20;padding-bottom:10px;margin-bottom:12px}
  .brand{font-size:20px;font-weight:800;letter-spacing:.025em}
  .sub{font-size:10px;color:#7d6d61;margin-top:4px}
  .count{text-align:right;font-size:9px;color:#7d6d61;line-height:1.5}
  table{width:100%;border-collapse:collapse;font-size:9.4px}
  th{background:#6f3f20;color:#fff;text-align:left;padding:7px 6px}
  td{padding:6px;border-bottom:1px solid #e8e1da;vertical-align:top}
  tr:nth-child(even) td{background:#fbfaf8}
  .code{font-weight:700;white-space:nowrap}
  .year{white-space:nowrap}
  .morph{width:48%}
  .num{text-align:right;white-space:nowrap}
  .price{font-weight:800;color:#6f3f20}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body>
    <div class="head">
      <div>
        <div class="brand">FABULOUS PARK</div>
        <div class="sub">Ball Python Price List</div>
      </div>
      <div class="count">Selected: ${rows.length}</div>
    </div>

    <table>
      <thead><tr>
        <th>#</th>
        <th>Code</th>
        <th>Year</th>
        <th>Genetics / Morph</th>
        <th>Sex</th>
        <th style="text-align:right">Price (USD)</th>
      </tr></thead>
      <tbody>${tableRows}</tbody>
    </table>

    <script>window.onload=()=>setTimeout(()=>window.print(),350);<\/script>
  </body></html>`;
  const w=window.open('','_blank');
  if(!w){window.showToast?.('瀏覽器封鎖了彈出視窗，請允許後再試');return;}
  w.document.open();w.document.write(withPrintBar(html));w.document.close();
};

window.fabulousExportKoreaPDF=function(){
  const rows=fabulousSelectedExportRows();
  if(!rows.length){window.showToast?.('目前沒有勾選任何品項');return;}
  const totalList=rows.reduce((s,r)=>s+r.listUsd,0);
  const total70=rows.reduce((s,r)=>s+r.usd70,0);
  const reached=total70>=35000;
  const batch=(document.getElementById('fab-batch-name')?.value||'FABULOUS Selection').trim();
  const esc=s=>String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
  const tableRows=rows.map((r,i)=>`
    <tr>
      <td>${i+1}</td>
      <td class="code">${esc(r.code)}</td>
      <td>${r.sex==='F'?'F':'M'}</td>
      <td>${esc(r.year)}</td>
      <td class="morph">${esc(r.morph)}</td>
      <td class="num">$${Number(r.listUsd).toLocaleString('en-US',{maximumFractionDigits:2})}</td>
      <td class="num strong">$${Number(r.usd70).toLocaleString('en-US',{maximumFractionDigits:2})}</td>
    </tr>`).join('');
  const html=`<!doctype html><html><head><meta charset="utf-8"><title>FABULOUS Korea Selection</title>
  <style>
  @page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}
  body{font-family:Arial,"Noto Sans KR","Malgun Gothic",sans-serif;color:#241a13;margin:0;background:#fff}
  .head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #7d4a27;padding-bottom:10px;margin-bottom:14px}
  .brand{font-size:24px;font-weight:800;letter-spacing:.05em}.sub,.meta{font-size:10px;color:#79675a;line-height:1.6}.meta{text-align:right}
  .summary{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:14px}.box{border:1px solid #ddd3ca;border-radius:8px;padding:10px 12px;background:#faf8f5}
  .box small{display:block;font-size:9px;color:#7d6d61;margin-bottom:4px;text-transform:uppercase}.box strong{font-size:18px;color:#6f3f20}.ok{color:#2d6b3f!important}.warn{color:#a55b2d!important}
  table{width:100%;border-collapse:collapse;font-size:9.2px}th{background:#6f3f20;color:#fff;padding:7px 6px;text-align:left}td{padding:6px;border-bottom:1px solid #e8e1da;vertical-align:top}
  tr:nth-child(even) td{background:#fbfaf8}.num{text-align:right;white-space:nowrap}.strong{font-weight:700;color:#6f3f20}.code{font-weight:700;white-space:nowrap}.morph{min-width:360px}
  .footer{margin-top:12px;font-size:9px;color:#78695f;display:flex;justify-content:space-between}.note{margin-top:10px;padding:9px 11px;border:1px solid #e0d7cf;border-radius:7px;font-size:9px;line-height:1.6;color:#66574c}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body>
  <div class="head"><div><div class="brand">HM.PYTHONS × FABULOUS</div><div class="sub">Korea Selection List / 한국 전달용 선택 목록</div></div><div class="meta">Batch: ${esc(batch)}</div></div>
  <div class="summary">
    <div class="box"><small>Selected</small><strong>${rows.length}</strong></div>
    <div class="box"><small>Original USD Total</small><strong>$${totalList.toLocaleString('en-US',{maximumFractionDigits:2})}</strong></div>
    <div class="box"><small>70% USD Total</small><strong>$${total70.toLocaleString('en-US',{maximumFractionDigits:2})}</strong></div>
    <div class="box"><small>Minimum Order</small><strong class="${reached?'ok':'warn'}">${reached?'Reached':'Not Reached'} / $35,000</strong></div>
  </div>
  <table><thead><tr><th>#</th><th>Code</th><th>Sex</th><th>Year</th><th>Morph / Genetics</th><th style="text-align:right">Original USD</th><th style="text-align:right">70% USD</th></tr></thead><tbody>${tableRows}</tbody></table>
  <div class="note">Supplier-facing version. Only selected animals and USD pricing are shown. Internal Taiwan costs, market prices, margins, and profit are excluded.</div>
  <div class="footer"><span>HM.PYTHONS</span><span>Selected total after discount: US$${total70.toLocaleString('en-US',{maximumFractionDigits:2})}</span></div>
  <script>window.onload=()=>setTimeout(()=>window.print(),250);<\/script>
  </body></html>`;
  const w=window.open('','_blank');
  if(!w){window.showToast?.('瀏覽器封鎖了彈出視窗，請允許後再試');return;}
  w.document.open();w.document.write(withPrintBar(html));w.document.close();
};

function fabulousStatePayload(){
  return {
    rate:fabulousRate,
    discount:.70,
    tariffRate:.15,
    minOrderUsd:FABULOUS_MIN_ORDER_USD,
    selected:[...fabulousSelected],
    selectedCodes:fabulousSelectedRows().map(r=>r.code),
    selectionSnapshot:fabulousSelectedRows().map(r=>({
      code:r.code, sex:r.sex, year:r.year, morph:r.morph, usd:Number(r.usd)||0
    })),
    marketPrices:fabulousMarket,
    marketPricesByCode:Object.fromEntries(FABULOUS_SEED.map(r=>[r.code,fabulousMarketValue(r)]).filter(([,v])=>v>0)),
    expenses:fabulousExpenses,
    batchName:document.getElementById('fab-batch-name')?.value||'',
    route:document.getElementById('fab-route')?.value||'',
    note:document.getElementById('fab-note')?.value||''
  };
}
function fabulousApplyState(d){
  d=d||{};
  fabulousRate=Number(d.rate)||32.16;
  const savedCodes=new Set(Array.isArray(d.selectedCodes)&&d.selectedCodes.length?d.selectedCodes:(Array.isArray(d.selected)?d.selected.map(x=>String(x).split('__')[0]):[]));
  fabulousSelected=new Set(FABULOUS_SEED.filter(r=>savedCodes.has(r.code)).map(r=>r.key));
  const legacyMarket=d.marketPrices&&typeof d.marketPrices==='object'?d.marketPrices:{};
  const byCode=d.marketPricesByCode&&typeof d.marketPricesByCode==='object'?d.marketPricesByCode:{};
  fabulousMarket={};
  FABULOUS_SEED.forEach(r=>{const v=Number(byCode[r.code]??legacyMarket[r.key]??0)||0;if(v>0)fabulousMarket[r.key]=v;});
  fabulousExpenses=Array.isArray(d.expenses)&&d.expenses.length?d.expenses.map(x=>({id:String(x.id||('e'+Math.random())),name:String(x.name||''),amount:Number(x.amount)||0})).filter(x=>!(x.name==='檢疫／報關'&&x.amount===0)):fabulousDefaultExpenses();
  if(!fabulousExpenses.length) fabulousExpenses=fabulousDefaultExpenses();
  const bn=document.getElementById('fab-batch-name');if(bn)bn.value=d.batchName||'';
  const rt=document.getElementById('fab-route');if(rt)rt.value=d.route||'';
  const nt=document.getElementById('fab-note');if(nt)nt.value=d.note||'';
  const rateInput=document.getElementById('fab-rate');if(rateInput)rateInput.value=fabulousRate.toFixed(2);
  fabulousRenderExpenses();
  fabulousRenderTable();
}
window.fabulousSave=async function(silent=false){
  try{
    await setDoc(FABULOUS_DOC,{...fabulousStatePayload(),updatedAt:serverTimestamp()},{merge:true});
    if(!silent) window.showToast?.('✅ 目前狀態已儲存');
  }catch(e){
    console.error('[fabulous] save failed',e);
    if(!silent) window.showToast?.('❌ 儲存失敗：'+e.message);
  }
};
window.fabulousSaveVersion=async function(){
  try{
    await fabulousSave(true);
    const now=new Date();
    const input=document.getElementById('fab-version-name');
    const batch=(document.getElementById('fab-batch-name')?.value||'').trim();
    const defaultName=batch||`${now.getFullYear()}/${String(now.getMonth()+1).padStart(2,'0')}/${String(now.getDate()).padStart(2,'0')} ${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
    const versionName=(input?.value||'').trim()||defaultName;
    const id=FABULOUS_VERSION_PREFIX+Date.now();
    await setDoc(doc(db,'im_cost_params',id),{
      ...fabulousStatePayload(),
      itemType:'fabulous_version',
      versionName,
      createdAtMs:Date.now(),
      createdAt:serverTimestamp()
    });
    if(input) input.value='';
    await fabulousRefreshVersions(id);
    window.showToast?.(`✅ 已建立版本：${versionName}`);
  }catch(e){
    console.error('[fabulous] version save failed',e);
    window.showToast?.('❌ 版本存檔失敗：'+e.message);
  }
};
window.fabulousRefreshVersions=async function(selectId=''){
  const sel=document.getElementById('fab-version-select');
  const status=document.getElementById('fab-version-status');
  try{
    if(sel) sel.innerHTML='<option value="">載入中...</option>';
    const snap=await getDocs(collection(db,'im_cost_params'));
    fabulousVersions=snap.docs
      .filter(x=>{
        const d=x.data()||{};
        return x.id.startsWith(FABULOUS_VERSION_PREFIX) ||
          d.itemType==='fabulous_version' ||
          (d.versionName && (Array.isArray(d.selectedCodes) || Array.isArray(d.selected)));
      })
      .map(x=>({id:x.id,...x.data()}))
      .sort((a,b)=>(Number(b.createdAtMs)||0)-(Number(a.createdAtMs)||0));
    if(sel){
      sel.innerHTML='<option value="">選擇已存版本...</option>'+fabulousVersions.map(v=>{
        const d=v.createdAtMs?new Date(v.createdAtMs):null;
        const when=d?`${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`:'';
        const savedCodes=Array.isArray(v.selectedCodes)&&v.selectedCodes.length
          ? v.selectedCodes
          : (Array.isArray(v.selected)?v.selected.map(x=>String(x).split('__')[0]):[]);
        const currentCodes=new Set(FABULOUS_SEED.map(r=>r.code));
        const matched=savedCodes.filter(c=>currentCodes.has(c)).length;
        const countText=savedCodes.length?` · ${matched}/${savedCodes.length} 隻可對應`:'';
        return `<option value="${fabulousEsc(v.id)}">${fabulousEsc(v.versionName||when||v.id)}${when&&v.versionName?' · '+fabulousEsc(when):''}${countText}</option>`;
      }).join('');
      if(selectId&&fabulousVersions.some(v=>v.id===selectId)) sel.value=selectId;
    }
    if(status) status.textContent=`目前共有 ${fabulousVersions.length} 個版本。修改中的內容仍會自動存到「目前狀態」。`;
  }catch(e){
    console.error('[fabulous] versions load failed',e);
    if(sel) sel.innerHTML='<option value="">版本讀取失敗</option>';
    if(status) status.textContent='版本讀取失敗：'+e.message;
  }
};
window.fabulousLoadSelectedVersion=async function(){
  const sel=document.getElementById('fab-version-select');
  const id=sel?.value||'';
  if(!id){window.showToast?.('請先選擇一個版本');return;}
  try{
    const snap=await getDoc(doc(db,'im_cost_params',id));
    if(!snap.exists()){window.showToast?.('找不到這個版本');await fabulousRefreshVersions();return;}
    const d=snap.data()||{};
    fabulousApplyState(d);
    const input=document.getElementById('fab-version-name');if(input)input.value=d.versionName||'';
    const savedCodes=Array.isArray(d.selectedCodes)&&d.selectedCodes.length
      ? d.selectedCodes
      : (Array.isArray(d.selected)?d.selected.map(x=>String(x).split('__')[0]):[]);
    const currentCodes=new Set(FABULOUS_SEED.map(r=>r.code));
    const missing=savedCodes.filter(c=>!currentCodes.has(c));
    const status=document.getElementById('fab-version-status');
    if(status) status.textContent=missing.length
      ? `已載入版本：${d.versionName||id}。原存 ${savedCodes.length} 隻，目前新版清單可對應 ${savedCodes.length-missing.length} 隻；另有 ${missing.length} 隻已不在目前供應商清單。`
      : `已載入版本：${d.versionName||id}。若要保留修改結果，請再按「存成新版本」。`;
    window.showToast?.(missing.length
      ? `⚠️ 已載入 ${d.versionName||id}，有 ${missing.length} 隻不在目前新版清單`
      : `✅ 已載入版本：${d.versionName||id}`);
  }catch(e){
    console.error('[fabulous] version load failed',e);
    window.showToast?.('❌ 載入版本失敗：'+e.message);
  }
};
window.fabulousDeleteSelectedVersion=async function(){
  const sel=document.getElementById('fab-version-select');
  const id=sel?.value||'';
  if(!id){window.showToast?.('請先選擇一個版本');return;}
  const v=fabulousVersions.find(x=>x.id===id);
  const name=v?.versionName||id;
  if(!await askConfirm(`確定刪除版本「${name}」？`)) return;
  try{
    await deleteDoc(doc(db,'im_cost_params',id));
    await fabulousRefreshVersions();
    window.showToast?.(`🗑 已刪除版本：${name}`);
  }catch(e){
    console.error('[fabulous] version delete failed',e);
    window.showToast?.('❌ 刪除版本失敗：'+e.message);
  }
};
window.fabulousLoadPage=async function(){
  if(!fabulousLoaded){
    fabulousExpenses=fabulousDefaultExpenses();
    try{
      const snap=await getDoc(FABULOUS_DOC);
      if(snap.exists()) fabulousApplyState(snap.data()||{});
      else fabulousApplyState({});
    }catch(e){
      console.warn('[fabulous] load failed',e);
      fabulousApplyState({});
    }
    fabulousLoaded=true;
  }else{
    const rateInput=document.getElementById('fab-rate');if(rateInput)rateInput.value=fabulousRate.toFixed(2);
    fabulousRenderExpenses();
    fabulousRenderTable();
  }
  await fabulousRefreshVersions();
};


// ── 競標排程表：只儲存在既有 snakes 文件，不需新增 collection ──
const AUCTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
let auctionScheduleRows = [];
let auctionScheduleEditingId = '';
const auctionScheduleEsc = v => String(v ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
function auctionScheduleCategory(s,now=Date.now()) {
  const end = auctionScheduleEndMs(s.auctionEnd);
  if (s.status !== 'auction' || s.publicVisible===false) return 'inactive';
  if (!Number.isFinite(end)) return 'undated';
  if (end <= now) return 'expired';
  return end <= now + AUCTION_WINDOW_MS ? 'soon' : 'later';
}
function auctionScheduleFormat(raw) {
  const t = auctionScheduleEndMs(raw);
  if (!Number.isFinite(t)) return '尚未設定結標時間';
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hour12:false
  }).format(new Date(t)) + '（台灣）';
}
window.auctionCopyText = async text => {
  const value = String(text||'').trim();
  if (!value) { window.showToast('請先填寫競標敘述'); return; }
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
    else {
      const temp=document.createElement('textarea');
      temp.value=value;temp.setAttribute('readonly','');temp.style.position='fixed';temp.style.opacity='0';
      document.body.appendChild(temp);temp.select();
      const copied=document.execCommand('copy');temp.remove();
      if(!copied) throw new Error('瀏覽器禁止複製');
    }
    window.showToast('✅ 競標敘述已複製');
  }catch(e){ console.warn(e);window.showToast('❌ 無法複製，請選取文字手動複製'); }
};
window.auctionScheduleRefresh = async (force=false) => {
  const grid=document.getElementById('auction-schedule-grid');
  if(grid && !allSnakes.length) grid.innerHTML='<div class="page-sub">載入中…</div>';
  try { await loadSnakes(force);auctionScheduleRender(); }
  catch(e) {console.error('[auction schedule]',e);if(grid)grid.textContent='無法載入排程：'+e.message;}
};
window.auctionScheduleRender = () => {
  const root=document.getElementById('auction-schedule-grid');
  if(!root) return;
  const all=(allSnakes||[]).filter(s => (s.species||'ball_python')==='ball_python' && s.status!=='sold'
    && (s.status==='auction' || String(s.auctionEnd||'').trim() || String(s.auctionDescription||'').trim()));
  const now=Date.now();
  const score={soon:0,later:1,undated:2,inactive:3,expired:4};
  all.sort((a,b)=>{
    const aCat=auctionScheduleCategory(a,now),bCat=auctionScheduleCategory(b,now);
    if(score[aCat]!==score[bCat])return score[aCat]-score[bCat];
    const ea=auctionScheduleEndMs(a.auctionEnd),eb=auctionScheduleEndMs(b.auctionEnd);
    if(Number.isFinite(ea)&&Number.isFinite(eb))return ea-eb;
    return (a.code||'').localeCompare(b.code||'');
  });
  auctionScheduleRows=all;
  const labels={soon:'官網顯示｜7天內',later:'7天後結標',undated:'未填結標時間',inactive:'未啟用競標',expired:'已過期'};
  const counts={soon:0,later:0,undated:0,inactive:0,expired:0};
  all.forEach(s=>counts[auctionScheduleCategory(s,now)]++);
  const summary=document.getElementById('auction-schedule-summary');
  if(summary)summary.innerHTML=[['soon','7 天內（官網）'],['later','7 天後'],['undated','未填時間'],['inactive','未啟用']]
    .map(([key,label])=>`<div class="auction-schedule-metric"><span>${label}</span><strong>${counts[key]}</strong></div>`).join('');
  const q=String(document.getElementById('auction-schedule-search')?.value||'').trim().toLowerCase();
  const filter=document.getElementById('auction-schedule-filter')?.value||'all';
  const filtered=all.map((s,i)=>({s,i,cat:auctionScheduleCategory(s,now)}))
    .filter(x=>(filter==='all'||x.cat===filter) && (!q || [x.s.code,x.s.nameZh,x.s.nameEn,x.s.morph,x.s.auctionDescription].filter(Boolean).join(' ').toLowerCase().includes(q)));
  if(!filtered.length){root.innerHTML='<div class="page-sub" style="grid-column:1/-1;padding:40px;text-align:center">目前沒有符合條件的競標排程。可先到「所有個體 → 編輯」設定競標狀態、結標時間或敘述。</div>';return;}
  root.innerHTML=filtered.map(({s,i,cat})=>`
    <article class="auction-schedule-card">
      <img src="${auctionScheduleEsc(s.imgUrl||'')}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
      <div style="min-width:0">
        <div class="asc-title">${auctionScheduleEsc(s.nameZh||s.morph||'未命名')}</div>
        <div class="asc-small">${auctionScheduleEsc(s.code||'')} · ${s.status==='auction'?'競標中':s.status==='ready'?'準備上架':'待售中'}</div>
        <div class="asc-small">結標：${auctionScheduleEsc(auctionScheduleFormat(s.auctionEnd))}</div>
        <span class="auction-schedule-state ${cat}">${labels[cat]}</span>
        <div class="asc-description" style="margin-top:7px">${auctionScheduleEsc(s.auctionDescription||'尚未填寫競標敘述')}</div>
      </div>
      <div class="asc-actions">
        <button class="action-btn" onclick="auctionScheduleEdit(${i})">編輯排程</button>
        <button class="action-btn" onclick="auctionScheduleCopy(${i})">📋 複製敘述</button>
      </div>
    </article>`).join('');
};
window.auctionScheduleCopy = (index) => auctionCopyText(auctionScheduleRows[index]?.auctionDescription||'');
window.auctionScheduleEdit = index => {
  const s=auctionScheduleRows[index];if(!s)return;
  auctionScheduleEditingId=String(s.id);
  const modal=document.getElementById('auction-schedule-modal');
  document.getElementById('auction-schedule-edit-title').textContent=`編輯競標排程｜${s.code||s.nameZh||''}`;
  document.getElementById('auction-schedule-edit-status').value=['auction','ready','sale'].includes(s.status)?s.status:'ready';
  document.getElementById('auction-schedule-edit-end').value=String(s.auctionEnd||'').slice(0,16);
  document.getElementById('auction-schedule-edit-url').value=s.auctionUrl||'';
  document.getElementById('auction-schedule-edit-description').value=s.auctionDescription||'';
  modal.classList.add('show');
};
window.auctionScheduleClose = () => {
  document.getElementById('auction-schedule-modal')?.classList.remove('show');
  auctionScheduleEditingId='';
};
window.auctionScheduleSave = async () => {
  if(!auctionScheduleEditingId)return;
  const btn=document.getElementById('auction-schedule-save');
  if(btn){btn.disabled=true;btn.textContent='儲存中…';}
  const data={
    status:document.getElementById('auction-schedule-edit-status').value,
    publicStatus:document.getElementById('auction-schedule-edit-status').value,
    publicVisible:document.getElementById('auction-schedule-edit-status').value !== 'ready',
    auctionEnd:document.getElementById('auction-schedule-edit-end').value||'',
    auctionUrl:document.getElementById('auction-schedule-edit-url').value.trim(),
    auctionDescription:document.getElementById('auction-schedule-edit-description').value.trim(),
    updatedAt:serverTimestamp()
  };
  try {
    await updateDoc(doc(db,'snakes',auctionScheduleEditingId),data);
    snakeLocalPatch(auctionScheduleEditingId,{...data,updatedAt:new Date()});
    auctionScheduleClose();auctionScheduleRender();
    const cat=auctionScheduleCategory(data);
    window.showToast(cat==='soon'?'✅ 排程已儲存，符合官網 7 天內顯示條件':'✅ 排程已儲存；尚不符合官網顯示條件');
  }catch(e){console.error('[auctionScheduleSave]',e);window.showToast('❌ 儲存失敗：'+e.message);}
  finally{if(btn){btn.disabled=false;btn.textContent='儲存排程';}}
};

// UI helpers
window.showPage = (page, btn) => {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.getElementById('page-' + page).classList.add('active');
  document.querySelectorAll('.sidebar-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
};

// T-0076：連續跳兩則時，前一則的計時不會把後一則提早收掉；字多、錯誤訊息停久一點；點一下就收起來。
let toastTimer = 0;
window.showToast = function showToast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  const text = String(msg ?? '');
  t.textContent = text; t.style.display = 'block';
  t.setAttribute('role', 'status');
  t.onclick = () => { clearTimeout(toastTimer); t.style.display = 'none'; };
  clearTimeout(toastTimer);
  const ms = Math.min(9000, Math.max(3000, 1500 + text.length * 80) + (text.startsWith('❌') ? 2000 : 0));
  toastTimer = setTimeout(() => { t.style.display = 'none'; }, ms);
}

