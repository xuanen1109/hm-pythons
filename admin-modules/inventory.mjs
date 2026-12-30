import './catalog.mjs'; // Initialize the shared app and page helpers before inventory.
import * as inventorySDK from './firebase-bridge.mjs';
import { createHatchOnce } from './reliability.mjs';
import { saleFund, saleMoney, saveSalesEdit } from './sale-pricing.mjs';
import { readFundEntries, changeFundEntry, fundTotals } from './fund-ledger.mjs';
import { syncWebsiteProjection, websiteStateToken } from './website-projection.mjs';
import { salesStage, SALES_STAGES, nextSalesEdit } from './sales-workflow.mjs';
import { askConfirm, showAlert } from './ui-dialog.mjs';
import { withPrintBar } from './print-window.mjs';
import { autoLabelTables } from './table-labels.mjs';
import { SS_EXPORTS_DOC, cleanMarks, planExportSync } from './scaleswap-sync.mjs';
import { MAX_PHOTOS, labelGeneLine, autoLogoFor, cleanLabelOptions, labelFor, labelIsStale, keepLabelsFor, logoMatch, LOGO_MATCH_MIN, labelCropRect, panCrop, zoomCrop, cropZoom, labelSourceFor } from './photo-label.mjs'; // T-0075：照片自動做成標籤圖
import { setupAdminWorkspace, organizeSalesForm } from './admin-workspace.mjs';
import { installBackupUI } from './backup-ui.mjs';
import { todayTW } from './tw-date.mjs'; // T-0077：台灣日期，凌晨不會變成前一天
import { copySnakeLink } from './share-link.mjs';
import { installTodayList } from './today-ui.mjs';
import { looseDay } from './today-list.mjs';
import { readBackupStatus } from './backup-restore.mjs';
import { eggRecords, legacyEggs, damClutches, statusText, eggChoices, hatchTotals, hatchWindow, laysEggs, INCUBATION, speciesKey,
  eggDay, daysBetween, shortDay, sameYearRecord, saveHatchToDam, saveEggEdits } from './egg-hatch.mjs'; // T-0078：產蛋連出蛋
import { suggestSire } from './hatch-sire.mjs'; // T-0077：出蛋登記依交配紀錄帶入公蛇
import { getFirestore, collection, addDoc, getDocs, getDoc, doc, updateDoc, deleteDoc, query, orderBy, serverTimestamp, onSnapshot, setDoc, where } from "./firebase-bridge.mjs";
import { getApp } from "./firebase-bridge.mjs";

autoLabelTables(); // T-0076：手機上表格卡片每格前面補欄位名稱
// Reuse the already-initialized app from the first script block
const db2 = getFirestore(getApp('admin-app'));

// ────────────────────────────────────────────────
// COLLECTIONS: males, females, im_sales, breeding, food_rows, food_params
// ────────────────────────────────────────────────
const COL = {
  males:    'im_males',
  females:  'im_females',
  sales:    'im_sales',
  breeding: 'im_breeding',
  foodRows: 'im_food_rows',
  foodParams:'im_food_params',
  site:     'snakes',
};

let IM = { animals:[], males:[], females:[], sales:[], breeding:[], foodRows:[], foodParams:{}, siteSnakes:[], dataCenterMode:'compat' };
let IM_DC_ARCHIVE_MODE = false;
let IM_LOAD_PROMISE = null;
let IM_SALES_LOAD_PROMISE = null;
let IM_BREEDERS_LOAD_PROMISE = null;
let IM_BREEDING_LOAD_PROMISE = null;
let IM_FOOD_LOAD_PROMISE = null;
let IM_LAST_FULL_LOAD = 0;
let IM_LAST_SALES_LOAD = 0;
let IM_LAST_BREEDERS_LOAD = 0;
let IM_LAST_BREEDING_LOAD = 0;
let IM_LAST_FOOD_LOAD = 0;
const IM_SALES_CACHE_MS = 15000;
const IM_SECTION_CACHE_MS = 20000;

// ── DATA CENTER COMPATIBILITY LAYER / LOAD ALL ─────────────
function imDcCodeOf(r){ return String(r?.code || r?.saleId || r?.selfBreedId || '').trim(); }
function imDcMergeMissing(master, src){
  const keys=['owner','species','gene','nameZh','sex','birth','year','arrivalDate','cost','source','status','sireA','damB','sireId','damId','sireOwner','damOwner','frozen','nature','weight','note','photos','imgUrl','labelImageUrl','labelUpdatedAt','labelSource','eggRecords','totalEggs','deadFetus','pairPri','pairAlt','pairCount'];
  keys.forEach(k=>{
    const empty = master[k]===undefined || master[k]===null || master[k]==='' || (Array.isArray(master[k])&&master[k].length===0);
    if(empty && src[k]!==undefined && src[k]!==null && src[k]!=='') master[k]=src[k];
  });
  return master;
}
function imBuildVirtualDataCenter(males=[],females=[],sales=[]){
  const animals=[];
  const byCode=new Map();
  const addBreeder=(r,type,sex)=>{
    const code=imDcCodeOf(r);
    const a={...r,sex:sex||r.sex||'U',_sourceType:type,_sourceId:r._id,_saleIds:[],inBreederList:true,_dcKey:`${type}:${r._id}`};
    animals.push(a);
    if(code) byCode.set(code.toLowerCase(),a);
  };
  males.forEach(r=>addBreeder(r,'males','M'));
  females.forEach(r=>addBreeder(r,'females','F'));

  sales.forEach(s=>{
    const code=imDcCodeOf(s);
    let a=code?byCode.get(code.toLowerCase()):null;
    if(a){
      a._saleIds.push(s._id);
      imDcMergeMissing(a,s);
      // 顯示型欄位由「待售個體」維護，銷售快照有值時優先覆蓋種蛇舊值。
      for(const k of ['nameZh','weight','frozen']) if(s[k]!==undefined) a[k]=s[k];
    }else{
      a={...s,archived:s.individualArchived===true,archiveReason:s.individualArchiveReason||'',archiveDate:s.individualArchivedAt||'',_sourceType:'sales',_sourceId:s._id,_saleIds:[s._id],inBreederList:false,_dcKey:`sales:${s._id}`};
      animals.push(a);
      if(code) byCode.set(code.toLowerCase(),a);
    }
  });
  return animals;
}
function imDcIndex(){
  const byCode=new Map();
  (IM.animals||[]).forEach(a=>{const c=imDcCodeOf(a);if(c)byCode.set(c.toLowerCase(),a);});
  return {byCode};
}
function imDcMasterByCode(code=''){
  const key=String(code||'').trim().toLowerCase();
  if(!key)return null;
  return (IM.animals||[]).find(a=>a.inBreederList===true&&imDcCodeOf(a).toLowerCase()===key)||null;
}

// 提供給第一個 module 的「所有個體 → 編輯」視窗使用。
// 透過 window 橋接，避免 ES module 彼此 scope 隔離造成 ReferenceError。
window.imGetLabelImageUrlForSnake = (snake = {}) => {
  const code = String(snake?.code || '').trim();
  const master = code ? imDcMasterByCode(code) : null;
  const sale = snake?.imSaleId
    ? (IM.sales || []).find(r => String(r._id) === String(snake.imSaleId))
    : (IM.sales || []).find(r => String(r.saleId || '').trim() === code);
  return master?.labelImageUrl || sale?.labelImageUrl || snake?.labelImageUrl || '';
};
window.imGetSaleDocIdForSnake = (snake = {}) => {
  const direct = String(snake?.imSaleId || '').trim();
  if (direct) return direct;
  const code = String(snake?.code || '').trim();
  if (!code) return '';
  return ((IM.sales || []).find(r => String(r.saleId || '').trim() === code)?._id) || '';
};
window.imUpdateSaleDisplayName = async (saleDocId, nameZh) => {
  const id = String(saleDocId || '').trim();
  if (!id) return false;
  const clean = String(nameZh || '').trim();

  // 中文名稱以「所有個體／待售」編輯器為來源：先寫回銷售紀錄。
  await updateDoc(doc(db2, COL.sales, id), { nameZh: clean, updatedAt: serverTimestamp() });

  let idx = (IM.sales || []).findIndex(r => String(r._id) === id);
  let sale = idx >= 0 ? IM.sales[idx] : null;
  if (!sale) {
    try {
      const snap = await getDoc(doc(db2, COL.sales, id));
      if (snap.exists()) sale = { _id:id, ...snap.data(), nameZh:clean };
    } catch (_e) {}
  }
  if (idx >= 0) IM.sales[idx] = { ...IM.sales[idx], nameZh: clean };

  // 同編號若有公／母主檔，也把中文名稱寫進資料中心主檔。
  const code = String(sale?.saleId || '').trim();
  const master = code ? imDcMasterByCode(code) : null;
  if (master && (master._sourceType === 'males' || master._sourceType === 'females')) {
    await updateDoc(doc(db2, COL[master._sourceType], master._sourceId), {
      nameZh: clean,
      updatedAt: serverTimestamp()
    });
    master.nameZh = clean;
    const arr = master._sourceType === 'males' ? IM.males : IM.females;
    const mi = (arr || []).findIndex(x => String(x._id) === String(master._sourceId));
    if (mi >= 0) arr[mi] = { ...arr[mi], nameZh: clean };
  }

  // sale-only 個體的資料中心來源就是銷售紀錄；更新 virtual cache 讓畫面立即同步。
  (IM.animals || []).forEach(a => {
    const sameSale = a._sourceType === 'sales' && String(a._sourceId) === id;
    const sameCode = code && imDcCodeOf(a).toLowerCase() === code.toLowerCase();
    if (sameSale || sameCode) a.nameZh = clean;
  });

  if (sale) {
    sale = { ...sale, nameZh: clean };
    await imSyncWebsiteProjectionForSale(sale, { createIfMissing: true });
  }
  if (document.getElementById('page-im-data-center')?.classList.contains('active') && typeof imRenderDataCenter === 'function') {
    imRenderDataCenter();
  }
  return true;
};

// 以個體編號查詢真正的公／母主檔，不要求手機先開資料中心。
async function imResolveBreederMasterByCode(code=''){
  code=String(code||'').trim();
  if(!code)return null;
  const cached=imDcMasterByCode(code);
  if(cached)return cached;
  const [males,females]=await Promise.all([
    getDocs(query(collection(db2,COL.males),where('saleId','==',code))),
    getDocs(query(collection(db2,COL.females),where('saleId','==',code)))
  ]);
  const found=!males.empty?{doc:males.docs[0],type:'males'}:
              !females.empty?{doc:females.docs[0],type:'females'}:null;
  return found?{...found.doc.data(),_sourceType:found.type,
     _sourceId:found.doc.id, inBreederList:true, saleId:code}:null;
}

// 唯一編輯入口：待售個體（官網後台）→ 銷售紀錄 → 資料中心主檔。
// 單筆寫入而不下載整份銷售資料；沒有對應銷售案件的獨立個體只寫個體主檔。
window.imSyncEditableSnakeFields = async ({saleDocId='',code='',nameZh='',weight='',frozen=''}) => {
  code=String(code||'').trim();
  nameZh=String(nameZh||'').trim();
  weight=String(weight??'').trim();
  frozen=String(frozen||'');
  const patch={nameZh,weight,frozen};
  let sale=(IM.sales||[]).find(r=>String(r._id)===String(saleDocId));
  let id=String(saleDocId||'').trim();
  if(id && !sale){
    const snap=await getDoc(doc(db2,COL.sales,id));
    if(snap.exists()) sale={_id:snap.id,...snap.data()};
    else id='';
  }
  if(!id && code){
    const known=(IM.sales||[]).find(r=>String(r.saleId||'').trim().toLowerCase()===code.toLowerCase());
    if(known){sale=known;id=known._id;}
    else{
      const snap=await getDocs(query(collection(db2,COL.sales),where('saleId','==',code)));
      if(!snap.empty){const d=snap.docs[0];sale={_id:d.id,...d.data()};id=d.id;}
    }
  }
  if(id){
    await updateDoc(doc(db2,COL.sales,id),{...patch,updatedAt:serverTimestamp()});
    const idx=(IM.sales||[]).findIndex(x=>String(x._id)===id);
    if(idx>=0) IM.sales[idx]={...IM.sales[idx],...patch};
    if(sale) Object.assign(sale,patch);
  }
  const master=code?await imResolveBreederMasterByCode(code):null;
  if(master && ['males','females'].includes(master._sourceType)){
    await updateDoc(doc(db2,COL[master._sourceType],master._sourceId),{...patch,updatedAt:serverTimestamp()});
    Object.assign(master,patch);
    const arr=master._sourceType==='males'?IM.males:IM.females;
    const mi=(arr||[]).findIndex(x=>String(x._id)===String(master._sourceId));
    if(mi>=0) arr[mi]={...arr[mi],...patch};
  }
  (IM.animals||[]).forEach(a=>{
    if((id&&String(a._sourceId)===id&&a._sourceType==='sales')||
       (code&&imDcCodeOf(a).toLowerCase()===code.toLowerCase())) Object.assign(a,patch);
  });
  // 官網蛇隻本身已經由 saveEdit 更新，不做整份鏡像重建以免覆蓋特價／狀態／照片。
  if(document.getElementById('page-im-data-center')?.classList.contains('active')) imRenderDataCenter();
  return {updatedSale:!!id,updatedMaster:!!master};
};

function imSiteProjectionBySaleId(id=''){
  return (IM.siteSnakes||[]).find(s=>String(s.imSaleId||'')===String(id))||null;
}
function imSiteStatusInfo(r){
  const s=imSiteProjectionBySaleId(r?._id);
  if(!s || s.publicVisible===false || s.status==='ready') return {label:'🌐 官網：隱藏',visible:false,status:'ready'};
  const map={sale:'待售',reserved:'保留中',auction:'競標',sold:'售出'};
  return {label:`🌐 官網：${map[s.status]||'顯示'}`,visible:true,status:s.status||'sale'};
}
window.imOpenMasterRecord=(type,id)=>{
  imCloseModal();
  setTimeout(()=>imOpenForm(type,id),0);
};

function imDcHydrateSale(s,idx){
  const a=s.saleId?idx.byCode.get(String(s.saleId).toLowerCase()):null;
  if(!a || a._sourceType==='sales') return s;
  return {...s,
    owner:a.owner||s.owner, species:a.species||s.species, gene:a.gene||s.gene,
    nameZh:s.nameZh!==undefined?s.nameZh:(a.nameZh||''), sex:a.sex||s.sex,
    birth:a.birth||s.birth, source:a.source||s.source, sireA:a.sireA||s.sireA, damB:a.damB||s.damB,
    sireId:a.sireId||s.sireId, damId:a.damId||s.damId,
    frozen:s.frozen!==undefined?s.frozen:(a.frozen||''), nature:a.nature||s.nature,
    weight:s.weight!==undefined?s.weight:(a.weight||''), _dcKey:a._dcKey
  };
}

function imArchiveDateText(v){
  if(!v) return '—';
  try{
    if(typeof v?.toDate==='function') return v.toDate().toLocaleDateString('zh-TW');
    const d=new Date(v); return Number.isNaN(d.getTime())?String(v):d.toLocaleDateString('zh-TW');
  }catch(_){return String(v||'—');}
}
function imArchiveReasonText(v){
  return ({sold:'已售出',transferred:'已轉讓',retired:'退役',deceased:'死亡',duplicate:'重複資料',other:'其他'}[v]||v||'封存');
}
async function imArchiveMasterByCode(code='', when=''){
  const master=imDcMasterByCode(code);
  if(!master || !['males','females'].includes(master._sourceType)) return false;
  await updateDoc(doc(db2,COL[master._sourceType],master._sourceId),{
    archived:true, archiveReason:'sold', archiveDate:when||new Date().toISOString(), updatedAt:new Date().toISOString()
  });
  return true;
}
async function imMarkIndividualSoldArchive(sale, when=''){
  if(!sale?._id) return;
  const at=when||new Date().toISOString();
  await updateDoc(doc(db2,COL.sales,sale._id),{
    individualArchived:true, individualArchiveReason:'sold', individualArchivedAt:at
  });
  await imArchiveMasterByCode(sale.saleId||'',at);
}
async function imArchiveSaleCaseIfSettled(sale, when=''){
  if(!sale?._id || sale.status!=='到貨、結案') return false;
  const fund=Number(sale.fund)||0;
  const settled=fund<=0 || sale.fundPaid===true;
  if(!settled) return false;
  const at=when||new Date().toISOString();
  await updateDoc(doc(db2,COL.sales,sale._id),{
    archived:true, archiveReason:'sold', archivedAt:at
  });
  return true;
}
window.imSetDataCenterArchiveMode=(flag)=>{
  IM_DC_ARCHIVE_MODE=!!flag;
  imRenderDataCenter();
};
// T-0076：資料中心上方數字卡片的快速篩選。
window.imDcQuickFilter=key=>{
  const sex=document.getElementById('im-dc-sex'), kind=document.getElementById('im-dc-kind');
  IM_DC_ARCHIVE_MODE=key==='archive';
  if(sex) sex.value=(key==='M'||key==='F')?key:'';
  if(kind) kind.value=key==='breeder'?'breeder':'';
  imRenderDataCenter();
};
window.imClearDataCenterFilters=()=>{
  ['im-dc-q','im-dc-sex','im-dc-kind'].forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});
  imRenderDataCenter();   // 留在目前的現役／封存庫，只清搜尋和篩選
};
window.imArchiveHistoricalSold=async()=>{
  try{
    await imLoadSalesFast(false);
    const sold=(IM.sales||[]).filter(r=>r.status==='到貨、結案');
    if(!sold.length){window.showToast('沒有需要整理的歷史已售出資料');return;}
    const unsettled=sold.filter(r=>(Number(r.fund)||0)>0 && r.fundPaid!==true).length;
    if(!await askConfirm(`找到 ${sold.length} 筆「到貨、結案」紀錄。\n\n將會：\n1. 把對應個體移到資料中心封存庫（不刪除任何原始資料）\n2. 公基金已繳或免繳的交易移到「已歸檔」\n3. 尚未繳公基金的 ${unsettled} 筆仍留在銷售工作區\n\n確定整理？`)) return;
    const now=new Date().toISOString();
    let individuals=0,cases=0;
    for(const s of sold){
      if(s.individualArchived!==true){await imMarkIndividualSoldArchive(s,now); individuals++;}
      if(s.archived!==true && await imArchiveSaleCaseIfSettled(s,now)) cases++;
    }
    await imLoadSalesFast(true);
    IM_DC_ARCHIVE_MODE=true;
    imRenderDataCenter();
    window.showToast(`✅ 已整理：${individuals} 隻已售出個體進封存庫；${cases} 筆交易完成歸檔`);
  }catch(e){console.error('[archive historical sold]',e);window.showToast('❌ 整理失敗：'+e.message);}
};

window.imOpenArchiveAnimal=(type,id)=>{
  const a=(IM.animals||[]).find(x=>x._sourceType===type&&x._sourceId===id);
  if(!a)return;
  document.getElementById('im-modal-body').innerHTML=`<div class="im-modal-title">🗃️ 封存個體</div>
    <div style="padding:10px 12px;background:#f7f2e9;border:1px solid rgba(181,115,58,.2);border-radius:7px;margin-bottom:14px;font-size:11px;color:var(--muted);line-height:1.7">
      封存不是刪除。個體會離開現役清單與配種選單，但親代、後代、銷售與歷史資料仍保留。
    </div>
    <div class="form-group"><label class="form-label">個體</label><div class="form-input" style="background:#f3f1ed">${esc(imDcCodeOf(a)||'—')}｜${esc(a.gene||'—')}</div></div>
    <div class="form-group"><label class="form-label">封存原因</label><select class="form-select" id="dc-archive-reason">
      <option value="sold">已售出</option><option value="transferred">已轉讓</option><option value="retired">退役</option><option value="deceased">死亡</option><option value="duplicate">重複資料</option><option value="other">其他</option>
    </select></div>
    <div class="im-form-actions"><button class="im-btn-cancel" onclick="imCloseModal()">取消</button><button class="submit-btn" style="width:auto;padding:8px 24px" onclick="imArchiveAnimal('${type}','${id}')">確認封存</button></div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};
window.imArchiveAnimal=async(type,id)=>{
  try{
    const reason=document.getElementById('dc-archive-reason')?.value||'other';
    const at=new Date().toISOString();
    if(type==='males'||type==='females'){
      await updateDoc(doc(db2,COL[type],id),{archived:true,archiveReason:reason,archiveDate:at,updatedAt:at});
    }else if(type==='sales'){
      await updateDoc(doc(db2,COL.sales,id),{individualArchived:true,individualArchiveReason:reason,individualArchivedAt:at,updatedAt:at});
    }
    await imLoadSalesFast(true);
    imCloseModal();
    imRenderDataCenter();
    window.showToast('🗃️ 已封存，資料仍完整保留');
  }catch(e){window.showToast('❌ 封存失敗：'+e.message);}
};

window.imRestoreArchivedAnimal=async(type,id)=>{
  try{
    if(!await askConfirm('確定把這隻個體還原到現役資料？歷史銷售案件仍會保留在歸檔中。')) return;
    if(type==='males'||type==='females'){
      await updateDoc(doc(db2,COL[type],id),{archived:false,archiveReason:'',archiveDate:'',restoredAt:new Date().toISOString()});
    }else if(type==='sales'){
      await updateDoc(doc(db2,COL.sales,id),{individualArchived:false,individualArchiveReason:'',individualArchivedAt:'',restoredAt:new Date().toISOString()});
    }
    await imLoadSalesFast(true); imRenderDataCenter(); window.showToast('✅ 個體已還原到現役資料');
  }catch(e){window.showToast('❌ 還原失敗：'+e.message);}
};
window.imRestoreArchivedSale=async(id)=>{
  try{
    if(!await askConfirm('確定把這筆交易移回銷售工作區？這不會自動把已售出個體還原成現役種蛇。')) return;
    await updateDoc(doc(db2,COL.sales,id),{archived:false,archiveReason:'',archivedAt:'',restoredAt:new Date().toISOString()});
    await imLoadSalesFast(true); imRenderTable('sales'); window.showToast('✅ 交易已移回工作區');
  }catch(e){window.showToast('❌ 還原失敗：'+e.message);}
};
window.imOpenArchivedAnimal=(type,id)=>{
  const a=(IM.animals||[]).find(x=>x._sourceType===type&&x._sourceId===id);
  if(!a)return;
  const code=imDcCodeOf(a).toLowerCase();
  const sales=(IM.sales||[]).filter(s=>imDcCodeOf(s).toLowerCase()===code);
  document.getElementById('im-modal-body').innerHTML=`<div class="im-modal-title">🗃️ 封存個體</div>
    <div style="padding:10px 12px;background:#f7f2e9;border:1px solid rgba(181,115,58,.2);border-radius:7px;margin-bottom:14px;font-size:11px;color:var(--muted);line-height:1.7">封存資料預設唯讀。個體不會出現在現役公／母與配種選單，但後代、親代與歷史交易仍可正常引用。</div>
    <div class="im-form-grid">
      <div class="form-group"><label class="form-label">產品編號</label><div class="form-input" style="background:#f3f1ed">${esc(imDcCodeOf(a)||'—')}</div></div>
      <div class="form-group"><label class="form-label">性別</label><div class="form-input" style="background:#f3f1ed">${a.sex==='M'?'♂ 公':a.sex==='F'?'♀ 母':'未知'}</div></div>
      <div class="form-group im-form-full"><label class="form-label">中文名稱</label><div class="form-input" style="background:#f3f1ed">${esc(a.nameZh||'—')}</div></div>
      <div class="form-group im-form-full"><label class="form-label">基因／品系</label><div class="form-input" style="background:#f3f1ed">${esc(a.gene||'—')}</div></div>
      <div class="form-group"><label class="form-label">所有人</label><div class="form-input" style="background:#f3f1ed">${esc(a.owner||'—')}</div></div>
      <div class="form-group"><label class="form-label">來源</label><div class="form-input" style="background:#f3f1ed">${esc(a.source||'—')}</div></div>
      <div class="form-group"><label class="form-label">封存原因</label><div class="form-input" style="background:#f3f1ed">${esc(imArchiveReasonText(a.archiveReason||a.individualArchiveReason))}</div></div>
      <div class="form-group"><label class="form-label">封存日期</label><div class="form-input" style="background:#f3f1ed">${esc(imArchiveDateText(a.archiveDate||a.individualArchivedAt))}</div></div>
      <div class="form-group im-form-full"><label class="form-label">親代</label><div class="form-input" style="background:#f3f1ed">A：${esc(a.sireA||'—')}　／　B：${esc(a.damB||'—')}</div></div>
    </div>
    <div style="margin-top:14px;font-size:11px;color:var(--muted)">歷史銷售：${sales.length? sales.map(s=>`${esc(s.status||'')} · ${fmtMoney(s.price)} · ${esc(s.buyer||'—')}`).join('<br>'):'無'}</div>
    <div class="im-form-actions"><button class="im-btn-cancel" onclick="imCloseModal()">關閉</button><button class="action-btn" onclick="imRestoreArchivedAnimal('${type}','${id}')">↩ 還原為現役</button></div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};

async function imLoadAll(force=false) {
  if (IM_LOAD_PROMISE) return IM_LOAD_PROMISE;
  IM_LOAD_PROMISE = (async () => {
    const load = async (col) => {
      const snap = await getDocs(collection(db2, col));
      return snap.docs.map(d => ({ _id: d.id, ...d.data() }));
    };
    const [rawMales,rawFemales,rawSales,breeding,foodRows,siteRows,pSnap] = await Promise.all([
      load(COL.males), load(COL.females), load(COL.sales), load(COL.breeding), load(COL.foodRows), load(COL.site).catch(()=>[]),
      getDocs(collection(db2, COL.foodParams)).catch(()=>null)
    ]);

    IM.animals=imBuildVirtualDataCenter(rawMales,rawFemales,rawSales);
    IM.males=IM.animals.filter(a=>a._sourceType==='males'&&a.archived!==true).map(a=>({...a,_id:a._sourceId}));
    IM.females=IM.animals.filter(a=>a._sourceType==='females'&&a.archived!==true).map(a=>({...a,_id:a._sourceId}));
    const idx=imDcIndex();
    IM.sales=rawSales.map(s=>imDcHydrateSale(s,idx));
    IM.breeding=breeding;
    IM.foodRows=foodRows;
    IM.siteSnakes=(siteRows||[]).filter(s=>s.fromIM===true || s.imSaleId);

    IM.foodParams = {};
    if (pSnap) pSnap.docs.forEach(d => { IM.foodParams[d.id] = d.data(); });
    ['宣恩','有剛','Neil'].forEach(o => {
      if (!IM.foodParams[o]) IM.foodParams[o] = {保險庫存週:4, 多叫數量週:3, 冰箱容量:30, 盤點日期:''};
    });
    IM_LAST_FULL_LOAD = Date.now();
    IM_LAST_SALES_LOAD = IM_LAST_FULL_LOAD;
    IM_LAST_BREEDERS_LOAD = IM_LAST_FULL_LOAD;
    IM_LAST_BREEDING_LOAD = IM_LAST_FULL_LOAD;
    IM_LAST_FOOD_LOAD = IM_LAST_FULL_LOAD;
  })();
  try {
    await IM_LOAD_PROMISE;
  } finally {
    IM_LOAD_PROMISE = null;
  }
  window.imTodayRefresh?.();
}

// 手機最常用的銷售頁只讀真正需要的 4 個 collection，
// 不再每次連鼠量、交配、公基金參數一起抓。
// knownSite：官網個體剛讀過的話直接用，不再讀一次
async function imLoadSalesFast(force=false, knownSite=null) {
  if (!force && IM.sales.length && (Date.now() - IM_LAST_SALES_LOAD) < IM_SALES_CACHE_MS) return;
  if (IM_SALES_LOAD_PROMISE) return IM_SALES_LOAD_PROMISE;
  IM_SALES_LOAD_PROMISE = (async () => {
    const load = async (col) => {
      const snap = await getDocs(collection(db2, col));
      return snap.docs.map(d => ({ _id: d.id, ...d.data() }));
    };
    const [rawMales,rawFemales,rawSales,siteRows] = await Promise.all([
      load(COL.males), load(COL.females), load(COL.sales), knownSite || load(COL.site).catch(()=>[])
    ]);
    IM.animals=imBuildVirtualDataCenter(rawMales,rawFemales,rawSales);
    IM.males=IM.animals.filter(a=>a._sourceType==='males'&&a.archived!==true).map(a=>({...a,_id:a._sourceId}));
    IM.females=IM.animals.filter(a=>a._sourceType==='females'&&a.archived!==true).map(a=>({...a,_id:a._sourceId}));
    const idx=imDcIndex();
    IM.sales=rawSales.map(s=>imDcHydrateSale(s,idx));
    IM.siteSnakes=(siteRows||[]).filter(s=>s.fromIM===true || s.imSaleId);
    IM_LAST_SALES_LOAD = Date.now();
    IM_LAST_BREEDERS_LOAD = IM_LAST_SALES_LOAD;
  })();
  try {
    await IM_SALES_LOAD_PROMISE;
  } finally {
    IM_SALES_LOAD_PROMISE = null;
  }
  window.imTodayRefresh?.();
}
window.imLoadSalesFast = imLoadSalesFast;

async function imLoadBreedersFast(force=false) {
  if (IM_LOAD_PROMISE) { await IM_LOAD_PROMISE; return; }
  if (!force && IM_LAST_BREEDERS_LOAD && (Date.now()-IM_LAST_BREEDERS_LOAD)<IM_SECTION_CACHE_MS) return;
  if (IM_BREEDERS_LOAD_PROMISE) return IM_BREEDERS_LOAD_PROMISE;
  IM_BREEDERS_LOAD_PROMISE=(async()=>{
    const load=async col=>{ const snap=await getDocs(collection(db2,col)); return snap.docs.map(d=>({_id:d.id,...d.data()})); };
    const [rawMales,rawFemales]=await Promise.all([load(COL.males),load(COL.females)]);
    // 保留已在記憶體中的銷售，避免快速載入公／母時把 sales-only 個體清掉。
    IM.animals=imBuildVirtualDataCenter(rawMales,rawFemales,IM.sales||[]);
    IM.males=IM.animals.filter(a=>a._sourceType==='males'&&a.archived!==true).map(a=>({...a,_id:a._sourceId}));
    IM.females=IM.animals.filter(a=>a._sourceType==='females'&&a.archived!==true).map(a=>({...a,_id:a._sourceId}));
    IM_LAST_BREEDERS_LOAD=Date.now();
  })();
  try{ await IM_BREEDERS_LOAD_PROMISE; } finally { IM_BREEDERS_LOAD_PROMISE=null; }
  window.imTodayRefresh?.();
}
window.imLoadBreedersFast=imLoadBreedersFast;

async function imLoadBreedingFast(force=false) {
  if (IM_LOAD_PROMISE) { await IM_LOAD_PROMISE; return; }
  if (!force && IM_LAST_BREEDING_LOAD && (Date.now()-IM_LAST_BREEDING_LOAD)<IM_SECTION_CACHE_MS) return;
  if (IM_BREEDING_LOAD_PROMISE) return IM_BREEDING_LOAD_PROMISE;
  IM_BREEDING_LOAD_PROMISE=(async()=>{
    const load=async col=>{ const snap=await getDocs(collection(db2,col)); return snap.docs.map(d=>({_id:d.id,...d.data()})); };
    const [rawMales,rawFemales,breeding]=await Promise.all([load(COL.males),load(COL.females),load(COL.breeding)]);
    IM.animals=imBuildVirtualDataCenter(rawMales,rawFemales,IM.sales||[]);
    IM.males=IM.animals.filter(a=>a._sourceType==='males'&&a.archived!==true).map(a=>({...a,_id:a._sourceId}));
    IM.females=IM.animals.filter(a=>a._sourceType==='females'&&a.archived!==true).map(a=>({...a,_id:a._sourceId}));
    IM.breeding=breeding;
    const now=Date.now(); IM_LAST_BREEDERS_LOAD=now; IM_LAST_BREEDING_LOAD=now;
  })();
  try{ await IM_BREEDING_LOAD_PROMISE; } finally { IM_BREEDING_LOAD_PROMISE=null; }
  window.imTodayRefresh?.();
}
window.imLoadBreedingFast=imLoadBreedingFast;

async function imLoadFoodFast(force=false) {
  if (IM_LOAD_PROMISE) { await IM_LOAD_PROMISE; return; }
  if (!force && IM_LAST_FOOD_LOAD && (Date.now()-IM_LAST_FOOD_LOAD)<IM_SECTION_CACHE_MS) return;
  if (IM_FOOD_LOAD_PROMISE) return IM_FOOD_LOAD_PROMISE;
  IM_FOOD_LOAD_PROMISE=(async()=>{
    const [rowSnap,paramSnap]=await Promise.all([
      getDocs(collection(db2,COL.foodRows)),
      getDocs(collection(db2,COL.foodParams)).catch(()=>null)
    ]);
    IM.foodRows=rowSnap.docs.map(d=>({_id:d.id,...d.data()}));
    IM.foodParams={};
    if(paramSnap) paramSnap.docs.forEach(d=>{ IM.foodParams[d.id]=d.data(); });
    ['宣恩','有剛','Neil'].forEach(o=>{ if(!IM.foodParams[o]) IM.foodParams[o]={保險庫存週:4,多叫數量週:3,冰箱容量:30,盤點日期:''}; });
    IM_LAST_FOOD_LOAD=Date.now();
  })();
  try{ await IM_FOOD_LOAD_PROMISE; } finally { IM_FOOD_LOAD_PROMISE=null; }
  window.imTodayRefresh?.();
}
window.imLoadFoodFast=imLoadFoodFast;

window.imLoadAndRender = async (section) => {
  if (section === 'sales') await imLoadSalesFast(false);
  else if (section === 'males' || section === 'females') await imLoadBreedersFast(false);
  else if (section === 'breeding') await imLoadBreedingFast(false);
  else await imLoadAll();
  if (section === 'males') imRenderTable('males');
  else if (section === 'females') imRenderTable('females');
  else if (section === 'sales') imRenderTable('sales');
  else if (section === 'breeding') imRenderTable('breeding');
};

window.imLoadDataCenterPage=async(showToastMsg=false)=>{
  const status=document.getElementById('im-data-center-status');
  try{
    if(status) status.textContent='正在重新讀取現有資料…';
    await imLoadSalesFast(!!showToastMsg);
    imRenderDataCenter();
    if(showToastMsg && typeof window.showToast==='function') window.showToast('✅ 資料中心已重新整理');
  }catch(e){
    console.error('[data-center compat]',e);
    if(status) status.textContent='❌ 同步失敗：'+e.message;
  }
};
window.imRenderDataCenter=()=>{
  const status=document.getElementById('im-data-center-status');
  const table=document.getElementById('im-data-center-table');
  const kpi=document.getElementById('im-data-center-kpi');
  if(!table||!kpi)return;

  const saleMap=new Map();
  (IM.sales||[]).forEach(s=>{const code=imDcCodeOf(s).toLowerCase();if(code){const arr=saleMap.get(code)||[];arr.push(s);saleMap.set(code,arr);}});
  const activeAnimals=(IM.animals||[]).filter(a=>a.archived!==true);
  const archivedAnimals=(IM.animals||[]).filter(a=>a.archived===true);
  // T-0076：上面的數字直接當篩選：點「公蛇」只看公蛇、點「封存庫」切到封存庫。
  const sexNow=document.getElementById('im-dc-sex')?.value||'';
  const kindNow=document.getElementById('im-dc-kind')?.value||'';
  const cards=[
    ['all','現役個體',activeAnimals.length,!IM_DC_ARCHIVE_MODE&&!sexNow&&!kindNow],
    ['M','公蛇',activeAnimals.filter(a=>normalizeSnakeSex(a)==='M').length,!IM_DC_ARCHIVE_MODE&&sexNow==='M'&&!kindNow],
    ['F','母蛇',activeAnimals.filter(a=>normalizeSnakeSex(a)==='F').length,!IM_DC_ARCHIVE_MODE&&sexNow==='F'&&!kindNow],
    ['breeder','種蛇主檔',activeAnimals.filter(a=>a.inBreederList).length,!IM_DC_ARCHIVE_MODE&&kindNow==='breeder'&&!sexNow],
    ['archive','🗃️ 封存庫',archivedAnimals.length,IM_DC_ARCHIVE_MODE]
  ];
  kpi.innerHTML=cards.map(([key,l,v,on])=>`<button type="button" class="im-kpi im-dc-kpi" aria-pressed="${on}" onclick="imDcQuickFilter('${key}')" title="只看${l.replace('🗃️ ','')}"><div class="im-kpi-label">${l}</div><div class="im-kpi-value">${v}</div></button>`).join('');
  const actBtn=document.getElementById('im-dc-active-btn'), arcBtn=document.getElementById('im-dc-archive-btn');
  if(actBtn){actBtn.style.background=IM_DC_ARCHIVE_MODE?'':'#fff4e9';actBtn.style.fontWeight=IM_DC_ARCHIVE_MODE?'':'700';}
  if(arcBtn){arcBtn.style.background=IM_DC_ARCHIVE_MODE?'#fff4e9':'';arcBtn.style.fontWeight=IM_DC_ARCHIVE_MODE?'700':'';}
  if(status) status.innerHTML=IM_DC_ARCHIVE_MODE
    ?`🗃️ <b>封存庫</b>：共 <b>${archivedAnimals.length}</b> 隻。這些個體不會出現在現役公／母與配種選單，但血統與歷史紀錄仍保留。`
    :`✅ <b>現役資料中心</b>：共 <b>${activeAnimals.length}</b> 隻。已售出個體會移到封存庫；交易則等公基金已繳／免繳後再歸檔。`;

  const q=(document.getElementById('im-dc-q')?.value||'').toLowerCase();
  const sex=document.getElementById('im-dc-sex')?.value||'';
  const kind=document.getElementById('im-dc-kind')?.value||'';
  const base=IM_DC_ARCHIVE_MODE?archivedAnimals:activeAnimals;
  const rows=base.filter(a=>{
    const code=imDcCodeOf(a).toLowerCase();
    const hasSale=!!(code&&saleMap.has(code));
    const txt=[imDcCodeOf(a),a.nameZh,a.gene,a.owner,a.source,a.species,a.weight,a.frozen,imArchiveReasonText(a.archiveReason||a.individualArchiveReason)].join(' ').toLowerCase();
    if(q&&!txt.includes(q))return false;
    if(sex&&normalizeSnakeSex(a)!==sex)return false;
    if(kind==='breeder'&&!a.inBreederList)return false;
    if(kind==='sale'&&!hasSale)return false;
    if(kind==='saleOnly'&&a._sourceType!=='sales')return false;
    return true;
  }).sort((a,b)=>(imDcCodeOf(a)||a.gene||'').localeCompare(imDcCodeOf(b)||b.gene||''));
  if(status&&(q||sex||kind)) status.insertAdjacentHTML('beforeend',` <span class="im-dc-showing">目前顯示 <b>${rows.length}</b> 隻<button type="button" class="im-dc-clear" onclick="imClearDataCenterFilters()">清除篩選</button></span>`);
  // T-0076：點整列（按鈕以外的地方）就打開這隻的主資料；手機上點卡片也一樣。
  if(!table.dataset.rowOpen){
    table.dataset.rowOpen='1';
    table.addEventListener('click',e=>{
      if(e.target.closest('button,a,input,select,textarea,label')||String(window.getSelection?.()||''))return;
      const tr=e.target.closest('tr.im-dc-row');
      const type=tr?.dataset.openType, id=tr?.dataset.openId;
      if(!type||!id)return;
      if(IM_DC_ARCHIVE_MODE)imOpenArchivedAnimal(type,id);else imOpenForm(type,id);
    });
  }

  table.innerHTML=`<thead><tr>
    <th>編號</th><th>中文名稱</th><th>基因／品系</th><th>性別</th><th>體重 (g)</th><th>接受冷凍</th><th>所有人</th><th>出生</th><th>來源</th><th>標籤圖</th><th>${IM_DC_ARCHIVE_MODE?'封存資訊':'資料來源'}</th><th>銷售紀錄</th><th>操作</th>
  </tr></thead><tbody>${rows.map(a=>{
    const code=imDcCodeOf(a).toLowerCase();
    const sales=code?(saleMap.get(code)||[]):[];
    const latest=sales[sales.length-1];
    const srcLabel=a._sourceType==='males'?'公蛇':a._sourceType==='females'?'母蛇':'銷售';
    const saleDeleteId=a._sourceType==='sales'?a._sourceId:(latest?latest._id:'');
    const saleDeleteBtn=saleDeleteId
      ?`<button class="action-btn danger" onclick="imConfirmDeleteSale('${saleDeleteId}')" title="永久刪除銷售案件，並同步移除所有個體鏡像">永久刪除案件</button>`
      :'';
    const ops=IM_DC_ARCHIVE_MODE
      ?`<button class="action-btn" onclick="imOpenArchivedAnimal('${a._sourceType}','${a._sourceId}')">查看</button><button class="action-btn" onclick="imRestoreArchivedAnimal('${a._sourceType}','${a._sourceId}')">↩ 還原</button>${saleDeleteBtn}`
      :`<button class="action-btn" onclick="imOpenForm('${a._sourceType}','${a._sourceId}')">編輯主資料</button>${latest&&a._sourceType!=='sales'?`<button class="action-btn" onclick="imOpenForm('sales','${latest._id}')">銷售</button>`:''}<button class="action-btn" style="color:#7a4a18;border-color:rgba(181,115,58,.35)" onclick="imOpenArchiveAnimal('${a._sourceType}','${a._sourceId}')">封存</button>${saleDeleteBtn}`;
    return `<tr class="im-dc-row" data-open-type="${esc(a._sourceType)}" data-open-id="${esc(a._sourceId)}" title="點一下打開主資料">
      <td style="font-family:monospace;font-size:11px">${esc(imDcCodeOf(a)||'—')}</td>
      <td style="max-width:250px"><b>${esc(a.nameZh||'—')}</b></td>
      <td style="max-width:320px"><b>${esc(a.gene||'—')}</b><div style="font-size:9px;color:var(--muted)">${esc(a.species||'')}</div></td>
      <td>${sexSpan(a)}</td>
      <td>${esc(a.weight??'—')}</td>
      <td>${esc(a.frozen||'—')}</td>
      <td>${a.owner?ownerSpan(a.owner):'—'}</td>
      <td>${esc(a.birth||a.year||'—')}</td>
      <td style="font-size:10px;color:var(--muted)">${esc(a.source||'—')}</td>
      <td>${a.labelImageUrl?`<a href="${esc(a.labelImageUrl)}" target="_blank" title="${a.labelSource?.plain&&a.labelSource.url===a.labelImageUrl?'目前用原圖（沒有標籤）':'查看已存標籤圖'}"><img loading="lazy" decoding="async" src="${esc(a.labelImageUrl)}" style="width:46px;height:46px;object-fit:cover;border-radius:5px;border:1px solid rgba(181,115,58,.18)"></a>`:'<span style="font-size:10px;color:var(--muted)">—</span>'}</td>
      <td>${IM_DC_ARCHIVE_MODE?`<span class="im-tag im-tag-sold">${esc(imArchiveReasonText(a.archiveReason||a.individualArchiveReason))}</span><div style="font-size:9px;color:var(--muted);margin-top:3px">${esc(imArchiveDateText(a.archiveDate||a.individualArchivedAt))}</div>`:`<span class="im-tag ${a.inBreederList?'im-tag-safe':'im-tag-avail'}">${srcLabel}</span>`}</td>
      <td>${sales.length?`${sales.length} 筆 · ${latest?saleStatusSpan(latest.status):''}`:'—'}</td>
      <td style="white-space:nowrap">${ops}</td>
    </tr>`;
  }).join('')||'<tr><td colspan="13" style="padding:26px;text-align:center;color:var(--muted)">沒有符合條件的個體</td></tr>'}</tbody>`;
};

// ── HELPERS ──────────────────────────────────────
function ownerSpan(o) {
  const cls = {有剛:'im-owner-yg', 宣恩:'im-owner-xe', Neil:'im-owner-neil'}[o]||'';
  return `<span class="im-owner ${cls}">${o}</span>`;
}
function sexSpan(snake) {
  const sex = normalizeSnakeSex(snake);
  const label = { M:'♂ 公', F:'♀ 母', U:'未知' }[sex];
  return `<span class="im-tag im-tag-${sex.toLowerCase()}">${label}</span>`;
}
function statusSpan(s) {
  if (s==='安全穩定') return `<span class="im-tag im-tag-safe">安全穩定</span>`;
  if (s==='隔離中') return `<span class="im-tag im-tag-iso">隔離中</span>`;
  return `<span class="im-tag im-tag-sold">${s||''}</span>`;
}
function saleStatusSpan(s) {
  if (s==='待售') return `<span class="im-tag im-tag-avail">待售</span>`;
  if (s==='到貨、結案') return `<span class="im-tag im-tag-sold">結案</span>`;
  if (s==='出貨中、面交 (已收款)') return `<span class="im-tag im-tag-ship">出貨中</span>`;
  return `<span class="im-tag im-tag-sold">${s||''}</span>`;
}
window.imCopyFundAccount = async () => {
  const account = '116-0004-68035';
  try {
    await navigator.clipboard.writeText(account);
    if (typeof showToast === 'function') showToast('✅ 已複製公基金帳號');
  } catch (e) {
    try {
      const ta = document.createElement('textarea');
      ta.value = account;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      if (typeof showToast === 'function') showToast('✅ 已複製公基金帳號');
    } catch (_) {
      showAlert('公基金友感帳戶：' + account);
    }
  }
};

function fundPaidSpan(r) {
  if (r?.status !== '到貨、結案') return '<span style="color:var(--muted);font-size:10px">—</span>';
  if (!(Number(r?.fund)||0)) return '<span class="im-tag" style="background:#f4f1eb;color:#7A6A5A">免繳</span>';
  return r?.fundPaid === true
    ? '<span class="im-tag im-tag-safe">已繳納</span>'
    : '<span class="im-tag im-tag-iso">未繳納</span>';
}
function imFundSalesStats() {
  const owners=['有剛','宣恩','Neil'];
  const closed=(IM.sales||[]).filter(r=>r.status==='到貨、結案');
  const byOwner={};
  owners.forEach(owner=>{
    const rows=closed.filter(r=>r.owner===owner);
    const due=rows.reduce((s,r)=>s+(Number(r.fund)||0),0);
    const paid=rows.filter(r=>r.fundPaid===true).reduce((s,r)=>s+(Number(r.fund)||0),0);
    byOwner[owner]={due,paid,unpaid:Math.max(0,due-paid)};
  });
  const due=owners.reduce((s,o)=>s+byOwner[o].due,0);
  const paid=owners.reduce((s,o)=>s+byOwner[o].paid,0);
  const unpaid=owners.reduce((s,o)=>s+byOwner[o].unpaid,0);
  return {byOwner,due,paid,unpaid};
}
function imFundOwnerSummaryHtml() {
  const st=imFundSalesStats();
  return `<div style="background:white;border:1px solid rgba(181,115,58,0.12);border-radius:8px;padding:14px 16px">
    <div style="font-size:12px;font-weight:700;color:var(--brown);margin-bottom:10px">公基金繳納總表</div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">${['有剛','宣恩','Neil'].map(o=>{const x=st.byOwner[o];return `<div style="border:1px solid rgba(181,115,58,0.12);border-radius:6px;padding:10px 12px">
      <div style="margin-bottom:6px">${ownerSpan(o)}</div>
      <div style="font-size:11px;line-height:1.8">應繳 <b>${fmtMoney(x.due)}</b><br><span style="color:#2a6b3a">已繳 <b>${fmtMoney(x.paid)}</b></span><br><span style="color:#8b5e10">未繳 <b>${fmtMoney(x.unpaid)}</b></span></div>
    </div>`}).join('')}</div>
  </div>`;
}
function fmtMoney(n) { return n!=null&&n!==''?'NT$'+Number(n).toLocaleString():'—'; }
function esc(s) { return String(s||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;'); }
function isLow(r, p) { return r.weeklyUse>0 && r.stock < p.保險庫存週*r.weeklyUse; }
function needQty(r, p) {
  if (r.weeklyUse<=0) return 0;
  return Math.max(0, Math.ceil(p.保險庫存週*r.weeklyUse + p.多叫數量週*r.weeklyUse - r.stock));
}

// T-0078：解除隔離日期用日期欄位，到期提醒才算得準。以前打成別的文字、看不懂的就照原樣留著
function imIsoEndInput(value) {
  const day = looseDay(value, todayTW());
  return !value || day ? `<input class="form-input" id="im-f-isoEnd" type="date" value="${day}">`
    : `<input class="form-input" id="im-f-isoEnd" value="${esc(value)}" placeholder="例：2026/12/31">`;
}

// ── RENDER TABLES ────────────────────────────────
window.imRenderTable = (section) => {
  if (section === 'males') {
    const q = (document.getElementById('im-q-males')||{}).value?.toLowerCase()||'';
    const sp = (document.getElementById('im-f-males-species')||{}).value||'';
    const ow = (document.getElementById('im-f-males-owner')||{}).value||'';
    const st = (document.getElementById('im-f-males-status')||{}).value||'';
    const OWNER_ORDER = {'有剛':0,'宣恩':1,'Neil':2};
    const rows = IM.males.filter(r => {
      const txt = (r.gene+r.species+r.owner+r.source+(r.selfBreedId||'')+(r.saleId||'')+'').toLowerCase(); // T-0077：也能用編號找
      return (!q||txt.includes(q))&&(!sp||r.species===sp)&&(!ow||r.owner===ow)&&(!st||r.status===st);
    }).sort((a,b) => {
      if (!ow) {
        const od = (OWNER_ORDER[a.owner]??9) - (OWNER_ORDER[b.owner]??9);
        if (od !== 0) return od;
      }
      const ay = parseInt((a.year||a.birth||'0').toString().slice(0,4))||0;
      const by = parseInt((b.year||b.birth||'0').toString().slice(0,4))||0;
      return ay - by;
    });
    document.getElementById('im-males-sub').textContent = `共 ${rows.length} 筆`;
    document.getElementById('im-table-males').innerHTML = `<thead><tr>
      <th>基因/品系</th><th>物種</th><th>出生年</th><th>進貨日期</th><th>成本</th><th>來源</th><th>狀態</th><th>操作</th>
    </tr></thead><tbody>${rows.map(r=>`<tr>
      <td style="max-width:280px">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          ${ownerSpan(r.owner)}
          <span style="font-size:12px;font-weight:500;color:var(--brown)">${r.gene||''}</span>
        </div>
      </td>
      <td style="color:var(--muted)">${r.species||''}</td>
      <td>${(r.year||String(r.birth||'').match(/(?:19|20)\d{2}/)?.[0]||'')}</td>
      <td>${r.arrivalDate ? esc(String(r.arrivalDate).replace(/-/g,'/')) : '—'}</td>
      <td>${fmtMoney(r.cost)}</td>
      <td style="color:var(--muted);font-size:11px">${r.source||''}</td>
      <td>${statusSpan(r.status)}</td>
      <td style="white-space:nowrap">
        <button class="action-btn" onclick="imOpenForm('males','${r._id}')">編輯</button>
        <button class="action-btn" style="background:rgba(181,115,58,0.12);color:var(--copper)" onclick="imClearOut('males','${r._id}')">出清</button>
        <button class="action-btn danger" onclick="imConfirmDelete('males','${r._id}','${esc(r.gene)}')">刪除</button>
      </td>
    </tr>`).join('')||'<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--muted)">沒有資料</td></tr>'}</tbody>`;
  }
  else if (section === 'females') {
    const q = (document.getElementById('im-q-females')||{}).value?.toLowerCase()||'';
    const sp = (document.getElementById('im-f-females-species')||{}).value||'';
    const ow = (document.getElementById('im-f-females-owner')||{}).value||'';
    const OWNER_ORDER_F = {'有剛':0,'宣恩':1,'Neil':2};
    const rows = IM.females.filter(r => {
      const txt = (r.gene+r.species+r.owner+r.source+(r.pairPri||'')+(r.selfBreedId||'')+(r.saleId||'')+'').toLowerCase(); // T-0077：也能用編號找
      return (!q||txt.includes(q))&&(!sp||r.species===sp)&&(!ow||r.owner===ow);
    }).sort((a,b) => {
      if (!ow) {
        const od = (OWNER_ORDER_F[a.owner]??9) - (OWNER_ORDER_F[b.owner]??9);
        if (od !== 0) return od;
      }
      const ay = parseInt((a.year||a.birth||'0').toString().slice(0,4))||0;
      const by = parseInt((b.year||b.birth||'0').toString().slice(0,4))||0;
      return ay - by;
    });
    document.getElementById('im-females-sub').textContent = `共 ${rows.length} 筆`;
    document.getElementById('im-table-females').innerHTML = `<thead><tr>
      <th>基因/品系</th><th>物種</th><th>出生年</th><th>進貨日期</th><th>成本</th><th>來源</th><th>優先配對公蛇</th><th>狀態</th><th>操作</th>
    </tr></thead><tbody>${rows.map(r=>`<tr>
      <td style="max-width:260px">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          ${ownerSpan(r.owner)}
          <span style="font-size:12px;font-weight:500;color:var(--brown)">${r.gene||''}</span>
        </div>
      </td>
      <td style="color:var(--muted)">${r.species||''}</td>
      <td>${(r.year||String(r.birth||'').match(/(?:19|20)\d{2}/)?.[0]||'')}</td>
      <td>${r.arrivalDate ? esc(String(r.arrivalDate).replace(/-/g,'/')) : '—'}</td>
      <td>${fmtMoney(r.cost)}</td>
      <td style="color:var(--muted);font-size:11px">${r.source||''}</td>
      <td style="color:var(--copper);font-size:11px;max-width:180px">${r.pairPri||'—'}</td>
      <td>${statusSpan(r.status)}</td>
      <td style="white-space:nowrap">
        <button class="action-btn" onclick="imOpenForm('females','${r._id}')">編輯</button>
        <button class="action-btn" style="background:rgba(181,115,58,0.12);color:var(--copper)" onclick="imClearOut('females','${r._id}')">出清</button>
        <button class="action-btn danger" onclick="imConfirmDelete('females','${r._id}','${esc(r.gene)}')">刪除</button>
      </td>
    </tr>`).join('')||'<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--muted)">沒有資料</td></tr>'}</tbody>`;
  }
  else if (section === 'sales') {
    const q = (document.getElementById('im-q-sales')||{}).value?.toLowerCase()||'';
    const archiveMode = (document.getElementById('im-f-sales-archive')||{}).value||'active';
    const st = (document.getElementById('im-f-sales-status')||{}).value||'';
    const ow = (document.getElementById('im-f-sales-owner')||{}).value||'';
    const yr = (document.getElementById('im-f-sales-year')||{}).value||'';
    const stageFilter = document.getElementById('im-f-sales-stage')?.value || 'all';
    const countRows = IM.sales.filter(r => archiveMode==='all' || (archiveMode==='archived' ? r.archived===true : r.archived!==true));
    const stageCounts = Object.fromEntries(SALES_STAGES.map(stage => [stage.key, countRows.filter(r=>salesStage(r,imSiteProjectionBySaleId(r._id)).key===stage.key).length]));
    const queue = document.getElementById('im-sales-queue');
    if (queue) queue.innerHTML = [{key:'all',label:'全部案件'}, ...SALES_STAGES.filter(stage=>!['complete','archived'].includes(stage.key)&&(stage.key!=='needs_price'||stageCounts.needs_price>0))].map(stage=>`<button type="button" class="sales-queue-item ${stageFilter===stage.key?'selected':''}" aria-pressed="${stageFilter===stage.key}" onclick="imFilterSalesStage('${stage.key}')"><span>${stage.label}</span><strong>${stage.key==='all'?countRows.length:stageCounts[stage.key]}</strong></button>`).join('');

    // 從出生日期萃取年份（支援 20260806、2026/08/06、2026-08-06、2026）；沒有出生日期才退回出貨日
    const extractSalesYear = (value) => {
      const m = String(value || '').match(/(?:19|20)\d{2}/);
      return m ? m[0] : '';
    };
    const getSalesRowYear = (r) => extractSalesYear(r.birth) || extractSalesYear(r.ship);

    const years = [...new Set(IM.sales.map(getSalesRowYear).filter(Boolean))].sort((a,b) => Number(b) - Number(a));
    const yrSel = document.getElementById('im-f-sales-year');
    if (yrSel) {
      const curYr = yrSel.value;
      yrSel.innerHTML = '<option value="">全部年份</option>' + years.map(y=>`<option ${y===curYr?'selected':''}>${y}</option>`).join('');
    }

    const displayStatus = r => r.salePriceCapturedAt && r.status==='待售' ? 'sold_pending' : r.status;
    const STATUS_ORDER = {'出貨中、面交 (已收款)':0,sold_pending:1,'待售':2,'到貨、結案':3};
    const OWNER_ORDER_S = {'有剛':0,'宣恩':1,'Neil':2};
    const rows = IM.sales.filter(r => {
      const txt = [r.saleId,r.nameZh,r.gene,r.owner,r.buyer].filter(Boolean).join(' ').toLowerCase();
      const rowYear = getSalesRowYear(r);
      const archiveOk=archiveMode==='all' || (archiveMode==='archived'?r.archived===true:r.archived!==true);
      return archiveOk&&(!q||txt.includes(q))&&(!st||displayStatus(r)===st)&&(!ow||r.owner===ow)&&(!yr||rowYear===yr)&&(stageFilter==='all'||salesStage(r,imSiteProjectionBySaleId(r._id)).key===stageFilter);
    }).sort((a,b) => {
      const sd = (STATUS_ORDER[displayStatus(a)]??1) - (STATUS_ORDER[displayStatus(b)]??1);
      if (sd !== 0) return sd;
      return (OWNER_ORDER_S[a.owner]??9) - (OWNER_ORDER_S[b.owner]??9);
    });
    document.getElementById('im-sales-sub').textContent = `${archiveMode==='archived'?'📁 已歸檔':archiveMode==='all'?'全部案件':'待處理／進行中'} · 共 ${rows.length} 筆`;
    const total = rows.reduce((s,r)=>s+(r.price||0),0);
    const profit = rows.reduce((s,r)=>s+(r.price||0)-(r.cost||0),0);
    const funds = rows.reduce((s,r)=>s+(r.fund||0),0);
    const avail = rows.filter(r=>displayStatus(r)==='待售').length;
    const salesFundStats = imFundSalesStats();
    document.getElementById('im-sales-kpi').innerHTML = [
      {l:'篩選總售額', v:fmtMoney(total)},
      {l:'毛利合計', v:fmtMoney(profit), c:profit>=0?'#2a6b3a':'#8b0000'},
      {l:'公基金已繳實收', v:fmtMoney(salesFundStats.paid), c:'#2a6b3a'},
      {l:'待售筆數', v:avail+' 筆'},
    ].map(k=>`<div class="im-kpi"><div class="im-kpi-label">${k.l}</div><div class="im-kpi-value" style="font-size:18px;${k.c?'color:'+k.c:''}">${k.v}</div></div>`).join('');
    const salesFundSummary=document.getElementById('im-sales-fund-summary');
    if(salesFundSummary) salesFundSummary.innerHTML=imFundOwnerSummaryHtml();

    document.getElementById('im-table-sales').innerHTML = `<thead><tr>
      <th style="width:38px"><input type="checkbox" title="全選目前列表個體" ${rows.length && rows.every(r=>window._purchaseCertSelected?.has(r._id))?'checked':''} onchange="imPurchaseCertSelectVisible(this.checked)"></th><th>個體</th><th>金額</th><th>案件狀態</th><th>買家／交付</th><th>下一步</th>
    </tr></thead><tbody>${rows.map(r=>{
      const stage = salesStage(r,imSiteProjectionBySaleId(r._id));
      const arg = esc(JSON.stringify(r._id));
      return `<tr class="sales-workspace-row">
        <td data-label="勾選"><input type="checkbox" ${window._purchaseCertSelected?.has(r._id)?'checked':''} onchange="imPurchaseCertToggle(${arg},this.checked)" title="勾選個體，可開購買證明或建立寄賣單"></td>
        <td data-label="個體"><button class="sales-case-link" onclick="imOpenSaleCase(${arg},this)">${esc(r.nameZh||r.gene||'未命名個體')}</button><span class="sales-secondary">${esc(r.saleId||'未填編號')} · ${esc(r.owner||'')} ${normalizeSnakeSex(r)==='M'?'♂':normalizeSnakeSex(r)==='F'?'♀':''}</span></td>
        <td data-label="金額"><strong class="sales-price">${fmtMoney(r.price)}</strong><span class="sales-secondary">${r.salePriceCapturedAt||['出貨中、面交 (已收款)','到貨、結案'].includes(r.status)?'成交價':'原訂售價'}</span></td>
        <td data-label="案件狀態"><span class="sales-stage ${stage.tone}">${stage.label}</span></td>
        <td data-label="買家／交付">${esc(r.buyer||'尚未填寫')}<span class="sales-secondary">${r.ship?'出貨 '+esc(r.ship):'未登記出貨'}</span></td>
        <td data-label="下一步"><div class="sales-row-actions"><button class="sales-next-btn" onclick="imSaleNextAction(${arg})">${stage.action}</button><button class="action-btn" onclick="imOpenSaleCase(${arg},this)">明細</button></div></td>
      </tr>`;
    }).join('')||'<tr><td colspan="6" class="sales-empty">這個分類沒有案件，可切換上方分類或調整搜尋條件。</td></tr>'}</tbody>`;
    const selectAll = document.querySelector('#im-table-sales thead input[type=checkbox]');
    if(selectAll) selectAll.indeterminate = rows.some(r=>window._purchaseCertSelected?.has(r._id)) && !selectAll.checked;
  }
  else if (section === 'breeding') {
    const q = (document.getElementById('im-q-breeding')||{}).value?.toLowerCase()||'';
    const ow = (document.getElementById('im-f-breeding-owner')||{}).value||'';
    const yr = (document.getElementById('im-f-breeding-year')||{}).value||'';

    // 交配統計依繁殖季：每年 10 月 1 日至隔年 9 月 30 日，例如 2025/10～2026/9 = 2025–2026 繁殖季
    const seasons = [...new Set(IM.breeding.map(r => imBreedSeasonKey(r.date)).filter(Boolean))]
      .sort((a,b)=>Number(b.slice(0,4))-Number(a.slice(0,4)));
    const yrSel = document.getElementById('im-f-breeding-year');
    if (yrSel) {
      const curYr = yrSel.value;
      yrSel.innerHTML = '<option value="">全部繁殖季</option>' + seasons.map(season=>`<option value="${season}" ${season===curYr?'selected':''}>${season} 繁殖季</option>`).join('');
    }

    const rows = IM.breeding.filter(r => {
      const txt = (r.male+r.female+'').toLowerCase();
      const rowSeason = imBreedSeasonKey(r.date);
      return (!q||txt.includes(q)) && (!ow||r.owner===ow) && (!yr||rowSeason===yr);
    }).sort((a,b) => {
      const ad = imBreedDateParts(a.date)?.date?.getTime() || 0;
      const bd = imBreedDateParts(b.date)?.date?.getTime() || 0;
      return bd-ad;
    });
    document.getElementById('im-breeding-sub').textContent = `共 ${rows.length} 筆`;
    document.getElementById('im-table-breeding').innerHTML = `<thead><tr>
      <th>#</th><th>所有人</th><th>日期</th><th>公蛇</th><th></th><th>母蛇</th><th>備注</th><th>操作</th>
    </tr></thead><tbody>${rows.map((r,i)=>`<tr>
      <td class="im-breed-index" style="color:var(--muted)">${String(i+1).padStart(2,'0')}</td>
      <td>${r.owner?ownerSpan(r.owner):'—'}</td>
      <td style="white-space:nowrap;font-size:12px">${r.date||''}</td>
      <td style="color:#4a7fb5;font-size:12px">${r.male||''}</td>
      <td class="im-breed-x" style="color:var(--copper)">×</td>
      <td style="color:#b54a7f;font-size:12px">${r.female||''}</td>
      <td style="color:var(--muted);font-size:11px">${r.note||''}</td>
      <td style="white-space:nowrap">
        <button class="action-btn" onclick="imOpenForm('breeding','${r._id}')">編輯</button>
        <button class="action-btn danger" onclick="imConfirmDelete('breeding','${r._id}','${esc((r.male||'')+'×'+(r.female||''))}')">刪除</button>
      </td>
    </tr>`).join('')||'<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--muted)">沒有資料</td></tr>'}</tbody>`;
  }
};



// ── PURCHASE CERTIFICATE ────────────────────────────────────────────────
window._purchaseCertSelected = window._purchaseCertSelected || new Set();
window.imPurchaseCertToggle = (id, checked) => {
  if (checked) window._purchaseCertSelected.add(id); else window._purchaseCertSelected.delete(id);
};
window.imPurchaseCertSelectVisible = (checked) => {
  const q = (document.getElementById('im-q-sales')||{}).value?.toLowerCase()||'';
  const st = (document.getElementById('im-f-sales-status')||{}).value||'';
  const ow = (document.getElementById('im-f-sales-owner')||{}).value||'';
  const yr = (document.getElementById('im-f-sales-year')||{}).value||'';
  (IM.sales||[]).filter(r=>{
    const txt=((r.saleId||'')+(r.gene||'')+(r.owner||'')+(r.buyer||'')).toLowerCase();
    return (!q||txt.includes(q)) && (!st||r.status===st) && (!ow||r.owner===ow) && (!yr||String(getSalesRowYear(r))===String(yr));
  }).forEach(r=> checked ? window._purchaseCertSelected.add(r._id) : window._purchaseCertSelected.delete(r._id));
  imRenderTable('sales');
};
window.imPrintSelectedPurchaseCertificates = () => {
  const ids=[...(window._purchaseCertSelected||[])];
  if(!ids.length){ window.showToast('請先勾選要開立購買證明的個體'); return; }
  imPrintPurchaseCertificates(ids);
};
function imCertDate(v){
  if(!v) return '';
  const s=String(v).trim().replace(/\//g,'-');
  const m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  return m ? `${m[1]}/${String(m[2]).padStart(2,'0')}/${String(m[3]).padStart(2,'0')}` : String(v);
}
function imCertSex(v){ return v==='M'?'公 Male':v==='F'?'母 Female':'未知 Unknown'; }
window.imPrintPurchaseCertificates = (ids) => {
  const rows=(ids||[]).map(id=>(IM.sales||[]).find(r=>r._id===id)).filter(Boolean);
  if(!rows.length){ window.showToast('找不到勾選的個體資料'); return; }
  const logo=document.querySelector('.login-logo')?.src||'';
  const today=todayTW();
  const pages=rows.map((r,i)=>{
    const pd=imCertDate(r.purchaseDate || r.ship || today);
    const buyer=(r.buyer||'').trim() || '—';
    const price=Number(r.price)||0;
    return `<section class="cert-page">
      <div class="cert-frame">
        <header class="cert-head">
          ${logo?`<img src="${logo}" class="cert-logo">`:''}
          <div><div class="brand">hm.pythons</div><div class="brand-sub">TAIWAN BALL PYTHON BREEDER</div></div>
          <div class="cert-title"><strong>購買證明書</strong><span>PURCHASE CERTIFICATE</span></div>
        </header>
        <div class="rule"></div>
        <div class="cert-grid">
          <div><label>購買日期</label><b>${esc(pd||'—')}</b></div>
          <div><label>個體編號</label><b>${esc(r.saleId||'—')}</b></div>
          <div><label>物種</label><b>${esc(r.species||'—')}</b></div>
          <div><label>性別</label><b>${esc(imCertSex(r.sex))}</b></div>
          <div class="wide"><label>基因 / 品系</label><b>${esc(r.gene||'—')}</b></div>
          <div class="wide"><label>買家</label><b>${esc(buyer)}</b></div>
          ${price?`<div><label>購買金額</label><b>NT$${price.toLocaleString('zh-TW')}</b></div>`:''}
          <div><label>賣家</label><b>hm.pythons</b></div>
        </div>
        <div class="note"><label>備註</label><div>${esc(r.certificateNote||'本證明用於確認上述個體之購買紀錄。')}</div></div>
        <footer>hm.pythons · Taiwan Ball Python Breeder</footer>
      </div>
    </section>`;
  }).join('');
  const w=window.open('','_blank');
  if(!w){ window.showToast('瀏覽器阻擋了列印視窗，請允許彈出式視窗'); return; }
  w.document.open();
  w.document.write(withPrintBar(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>hm.pythons 購買證明</title><style>
    @page{size:A4 portrait;margin:0}*{box-sizing:border-box}body{margin:0;background:#eee;font-family:"Noto Sans TC","Microsoft JhengHei",Arial,sans-serif;color:#35170e}.cert-page{width:210mm;height:297mm;padding:18mm;background:#f8f2e8;page-break-after:always}.cert-page:last-child{page-break-after:auto}.cert-frame{height:100%;background:#fff;border:1px solid #d8b992;padding:15mm;position:relative}.cert-head{display:grid;grid-template-columns:24mm 1fr auto;gap:6mm;align-items:center}.cert-logo{width:22mm;height:22mm;object-fit:contain}.brand{font-family:Georgia,serif;font-size:22px;font-weight:700}.brand-sub{font-size:8px;letter-spacing:3px;color:#b5733a;margin-top:3px}.cert-title{text-align:right}.cert-title strong{display:block;font-size:26px;font-weight:700}.cert-title span{display:block;font-size:9px;letter-spacing:3px;color:#a66532;margin-top:5px}.rule{height:1px;background:#c98d58;margin:10mm 0}.cert-grid{display:grid;grid-template-columns:1fr 1fr;gap:7mm 12mm}.cert-grid>div{border-bottom:1px solid #e4d4c1;padding-bottom:4mm;min-height:18mm}.cert-grid .wide{grid-column:1/-1}.cert-grid label,.note label{display:block;font-size:10px;letter-spacing:1.5px;color:#9a6b49;margin-bottom:2mm}.cert-grid b{font-size:17px;line-height:1.5;font-weight:600}.note{margin-top:9mm;border:1px solid #eadcca;background:#fcf8f2;padding:6mm;min-height:32mm}.note div{font-size:13px;line-height:1.8;color:#6b5344}footer{position:absolute;left:15mm;right:15mm;bottom:12mm;border-top:1px solid #e4d4c1;padding-top:4mm;text-align:center;font-size:9px;letter-spacing:1.5px;color:#a17b61}@media print{body{background:#fff}.cert-page{padding:18mm}}
  </style></head><body>${pages}<script>window.onload=()=>{setTimeout(()=>window.print(),250)}<\/script></body></html>`));
  w.document.close();
};


// ── CONSIGNMENT / DISPLAY MANAGEMENT ───────────────────────────────────
let _consignmentBatches = [];
let _consignmentDraftRows = [];
let _consignmentAppendTargetId = null;
const _consignmentLabelSelected = new Set();
const CONSIGNMENT_DOC_ID = 'consignment_management';

function imConsignmentUid(){ return 'con_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,7); }
function imConsignmentToday(){ const d=new Date(),p=n=>String(n).padStart(2,'0'); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`; }
function imConsignmentSex(v){ return v==='M'?'♂ 公':v==='F'?'♀ 母':'—'; }
function imConsignmentMoney(n){ return `NT$${Math.round(Number(n)||0).toLocaleString('zh-TW')}`; }
function imConsignmentEsc(v=''){ return esc(String(v??'')); }

async function imLoadConsignmentData(){
  try{
    const snap=await getDoc(doc(db2,'im_cost_params',CONSIGNMENT_DOC_ID));
    const data=snap.exists()?snap.data():{};
    _consignmentBatches=Array.isArray(data.batches)?data.batches:[];
  }catch(e){
    console.error('[consignment] load failed',e);
    _consignmentBatches=[];
    window.showToast?.('⚠️ 寄賣資料讀取失敗：'+e.message);
  }
}
async function imPersistConsignmentData(){
  await setDoc(doc(db2,'im_cost_params',CONSIGNMENT_DOC_ID),{batches:_consignmentBatches,updatedAt:serverTimestamp()},{merge:true});
}

window.imLoadConsignmentPage=async()=>{ await imLoadSalesFast(false); await imLoadConsignmentData(); imRenderConsignmentPage(); };


function imConsignmentParsePrice(v){
  const n = Number(String(v ?? '').replace(/[^\d.]/g,''));
  return Number.isFinite(n) ? n : 0;
}
function imConsignmentSnakeGene(s){
  const tags = Array.isArray(s?.tags) ? s.tags.filter(Boolean) : [];
  if(tags.length) return tags.join(' / ');
  return String(s?.morph || s?.nameEn || '').trim();
}
window.imOpenConsignmentFromSaleSnakes=async()=>{
  let rows = window.getSelectedConsignmentSaleSnakes ? window.getSelectedConsignmentSaleSnakes() : [];
  if(!rows.length){ window.showToast('請先到「待售中」勾選要寄賣的個體'); return; }
  let targetBatch = null;
  if (_consignmentAppendTargetId) {
    await imLoadConsignmentData();
    targetBatch = _consignmentBatches.find(b=>b.id===_consignmentAppendTargetId) || null;
    if (!targetBatch) { _consignmentAppendTargetId = null; window.showToast('找不到原本的寄賣單，請重新操作'); return; }
    const existingIds = new Set((targetBatch.items||[]).map(x=>String(x.sourceId||'')));
    const before = rows.length;
    rows = rows.filter(s=>!existingIds.has(String(s.id)));
    if (!rows.length) { window.showToast('你勾選的個體都已經在這張寄賣單裡'); return; }
    if (rows.length < before) window.showToast('已略過原本就在寄賣單裡的個體');
  }
  _consignmentDraftRows = rows.map(s=>{
    const originalPrice = imConsignmentParsePrice(s.price);
    return {sourceId:String(s.id),saleId:String(s.code||''),nameZh:String(s.nameZh||''),nameEn:String(s.nameEn||s.morph||''),species:String(s.species||''),sex:String(s.sex||''),gene:imConsignmentSnakeGene(s),owner:'',originalPrice,consignmentPrice:Math.round(originalPrice),note:'',status:'寄賣中'};
  });
  const titleEl=document.getElementById('consign-modal-title');
  const saveEl=document.getElementById('consign-save-btn');
  if(targetBatch){
    document.getElementById('consign-recipient').value=targetBatch.recipient||'蒼汰';
    document.getElementById('consign-date').value=targetBatch.handoffDate||imConsignmentToday();
    if(titleEl) titleEl.textContent=`新增個體到寄賣單｜${targetBatch.recipient||'寄賣'}`;
    if(saveEl) saveEl.textContent='➕ 加入這張寄賣單';
  }else{
    document.getElementById('consign-recipient').value='蒼汰';
    document.getElementById('consign-date').value=imConsignmentToday();
    if(titleEl) titleEl.textContent='建立寄賣／展示交接單';
    if(saveEl) saveEl.textContent='💾 儲存交接單';
  }
  imRenderConsignmentDraftRows();
  document.getElementById('im-consignment-modal-overlay').classList.add('show');
};

window.imOpenConsignmentFromSelected=async()=>{
  const ids=[...(window._purchaseCertSelected||[])];
  if(!ids.length){ window.showToast('請先勾選要寄賣／展示的個體'); return; }
  await imLoadSalesFast(false);
  const rows=ids.map(id=>(IM.sales||[]).find(r=>r._id===id)).filter(Boolean);
  if(!rows.length){ window.showToast('找不到勾選的個體資料'); return; }
  _consignmentDraftRows=rows.map(r=>({
    sourceId:r._id,saleId:r.saleId||'',nameZh:r.nameZh||'',nameEn:r.nameEn||'',species:r.species||'',sex:r.sex||'',gene:r.gene||'',owner:r.owner||'',
    originalPrice:Number(r.price)||0,consignmentPrice:Math.round(Number(r.price)||0),note:'',status:'寄賣中'
  }));
  document.getElementById('consign-recipient').value='蒼汰';
  document.getElementById('consign-date').value=imConsignmentToday();
  imRenderConsignmentDraftRows();
  document.getElementById('im-consignment-modal-overlay').classList.add('show');
};
window.imCloseConsignmentModal=()=>{
  document.getElementById('im-consignment-modal-overlay')?.classList.remove('show');
  _consignmentAppendTargetId=null;
  const titleEl=document.getElementById('consign-modal-title');
  const saveEl=document.getElementById('consign-save-btn');
  if(titleEl) titleEl.textContent='建立寄賣／展示交接單';
  if(saveEl) saveEl.textContent='💾 儲存交接單';
};

window.imConsignmentMultiplierChanged=()=>{
  const sel=document.getElementById('consign-multiplier'),wrap=document.getElementById('consign-custom-wrap');
  if(!sel||!wrap)return;
  wrap.style.display=sel.value==='custom'?'block':'none';
  imConsignmentApplyMultiplier();
};
window.imConsignmentApplyMultiplier=()=>{
  const sel=document.getElementById('consign-multiplier');
  let mult=sel?.value==='custom'?Number(document.getElementById('consign-custom-multiplier')?.value||1):Number(sel?.value||1);
  if(!Number.isFinite(mult)||mult<=0)mult=1;
  _consignmentDraftRows.forEach(r=>r.consignmentPrice=Math.round((Number(r.originalPrice)||0)*mult));
  imRenderConsignmentDraftRows();
};
window.imConsignmentDraftPrice=(i,v)=>{
  if(_consignmentDraftRows[i])_consignmentDraftRows[i].consignmentPrice=Math.max(0,Number(v)||0);
  const r=_consignmentDraftRows[i],el=document.getElementById(`consign-row-mult-${i}`);
  if(r&&el){ const m=r.originalPrice>0?r.consignmentPrice/r.originalPrice:0; el.textContent=m?`${m.toFixed(2)}×`:'—'; }
};
window.imConsignmentDraftNote=(i,v)=>{ if(_consignmentDraftRows[i])_consignmentDraftRows[i].note=v; };

function imRenderConsignmentDraftRows(){
  const tb=document.getElementById('consign-item-rows'); if(!tb)return;
  tb.innerHTML=_consignmentDraftRows.map((r,i)=>`<tr>
      <td data-label="編號" style="font-size:10px;white-space:nowrap">${imConsignmentEsc(r.saleId||'—')}</td>
      <td data-label="中文名稱" style="font-weight:700">${imConsignmentEsc(r.nameZh||'—')}</td>
      <td data-label="性別">${imConsignmentSex(r.sex)}</td>
      <td data-label="基因" style="min-width:180px">${imConsignmentEsc(r.gene||'—')}</td>
      <td data-label="官網售價" style="white-space:nowrap;font-weight:700">${imConsignmentMoney(r.originalPrice)}</td>
      <td data-label="備註"><input class="consign-note-input" value="${imConsignmentEsc(r.note||'')}" oninput="imConsignmentDraftNote(${i},this.value)" placeholder="可留空"></td>
    </tr>`).join('');
}

window.imSaveConsignmentBatch=async()=>{
  const recipient=(document.getElementById('consign-recipient')?.value||'').trim();
  const handoffDate=document.getElementById('consign-date')?.value||imConsignmentToday();
  if(!recipient){ window.showToast('請填寫交付對象'); return; }
  if(!_consignmentDraftRows.length){ window.showToast('沒有可儲存的個體'); return; }
  try{
    await imLoadConsignmentData();
    if(_consignmentAppendTargetId){
      const target=_consignmentBatches.find(b=>b.id===_consignmentAppendTargetId);
      if(!target){ window.showToast('找不到原本的寄賣單'); return; }
      const existingIds=new Set((target.items||[]).map(x=>String(x.sourceId||'')));
      const adding=_consignmentDraftRows.filter(r=>!existingIds.has(String(r.sourceId||'')));
      if(!adding.length){ window.showToast('沒有新的個體可以加入'); return; }
      target.items=[...(target.items||[]),...adding.map(r=>({...r}))];
      target.recipient=recipient; target.handoffDate=handoffDate; target.updatedAt=new Date().toISOString();
      await imPersistConsignmentData();
      _consignmentAppendTargetId=null;
      window.showToast(`✅ 已新增 ${adding.length} 隻到原寄賣單`);
    }else{
      const batch={id:imConsignmentUid(),recipient,handoffDate,createdAt:new Date().toISOString(),items:_consignmentDraftRows.map(r=>({...r}))};
      _consignmentBatches.unshift(batch);
      await imPersistConsignmentData();
      window.showToast('✅ 寄賣／展示交接單已儲存');
    }
    document.getElementById('im-consignment-modal-overlay')?.classList.remove('show');
    window.clearSelectedConsignmentSaleSnakes?.();
    const titleEl=document.getElementById('consign-modal-title'); const saveEl=document.getElementById('consign-save-btn');
    if(titleEl) titleEl.textContent='建立寄賣／展示交接單';
    if(saveEl) saveEl.textContent='💾 儲存交接單';
    showPage('im-consignment'); imRenderConsignmentPage();
  }catch(e){ console.error(e); window.showToast('❌ 儲存失敗：'+e.message); }
};

window.imRenderConsignmentPage=()=>{
  const sum=document.getElementById('im-consignment-summary'),hist=document.getElementById('im-consignment-history');
  if(!sum||!hist)return;
  const all=_consignmentBatches.flatMap(b=>Array.isArray(b.items)?b.items:[]);
  const active=all.filter(x=>x.status==='寄賣中').length,sold=all.filter(x=>x.status==='蒼汰賣出'||x.status==='HM.PYTHON賣出').length,settled=all.filter(x=>x.status==='已結清').length;
  sum.innerHTML=[['寄賣批次',`${_consignmentBatches.length} 批`],['目前寄賣中',`${active} 隻`],['已售出',`${sold} 隻`],['已結清',`${settled} 隻`]]
    .map(([l,v])=>`<div class="im-kpi"><div class="im-kpi-label">${l}</div><div class="im-kpi-value" style="font-size:18px">${v}</div></div>`).join('');

  hist.innerHTML=_consignmentBatches.map(b=>{
    const items=b.items||[], total=items.reduce((s,x)=>s+(Number(x.consignmentPrice)||0),0);
    return `<div class="consign-batch-card">
      <div class="consign-batch-head">
        <div><div style="font-size:15px;font-weight:700">${imConsignmentEsc(b.recipient||'未命名寄賣方')}</div><div class="consign-batch-meta">${imConsignmentEsc(b.handoffDate||'—')} · ${items.length} 隻 · 寄賣總價 ${imConsignmentMoney(total)}</div></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="action-btn" style="color:#2a6b3a;border-color:rgba(42,107,58,.35)" onclick="imAddSnakesToConsignment('${b.id}')">＋ 新增蛇隻</button>
          <button class="action-btn" onclick="imPrintConsignmentHandoff('${b.id}')">🧾 一式兩份交接單</button>
          <button class="action-btn" onclick="imPrintSelectedConsignmentLabels('${b.id}')">🏷️ 列印勾選盒標 <span id="consign-label-count-${b.id}">${items.filter((_,i)=>_consignmentLabelSelected.has(`${b.id}::${i}`)).length}</span></button>
          <button class="action-btn" onclick="imPrintConsignmentLabels('${b.id}')">全部盒標</button>
          <button class="action-btn danger" onclick="imDeleteConsignmentBatch('${b.id}')">刪除</button>
        </div>
      </div>
      <div style="overflow:auto"><table class="im-table"><thead><tr><th>盒標</th><th>編號</th><th>中文名稱</th><th>性別</th><th>基因</th><th>官網售價</th><th>狀態</th><th>備註</th><th>操作</th></tr></thead><tbody>
      ${items.map((r,i)=>{const m=(Number(r.originalPrice)||0)>0?(Number(r.consignmentPrice)||0)/(Number(r.originalPrice)||1):0;const labelKey=`${b.id}::${i}`;return `<tr>
        <td data-label="盒標" style="text-align:center"><input type="checkbox" ${_consignmentLabelSelected.has(labelKey)?'checked':''} onchange="imToggleConsignmentLabel('${b.id}',${i},this.checked)" style="width:18px;height:18px;accent-color:var(--copper)"></td>
        <td data-label="編號">${imConsignmentEsc(r.saleId||'—')}</td><td data-label="中文名稱" style="font-weight:700">${imConsignmentEsc(r.nameZh||'—')}</td><td data-label="性別">${imConsignmentSex(r.sex)}</td><td data-label="基因">${imConsignmentEsc(r.gene||'—')}</td>
        <td data-label="官網售價" style="font-weight:700">${imConsignmentMoney(r.originalPrice)}</td>
        <td data-label="狀態"><select class="consign-status" onchange="imConsignmentUpdateItemStatus('${b.id}',${i},this.value)">${['寄賣中','我方取回','蒼汰賣出','HM.PYTHON賣出','已結清'].map(s=>`<option ${r.status===s?'selected':''}>${s}</option>`).join('')}</select></td>
        <td data-label="備註">
          <input class="consign-note-input" style="width:180px" value="${imConsignmentEsc(r.note||'')}" placeholder="輸入備註" onchange="imConsignmentUpdateItemNote('${b.id}',${i},this.value)">
        </td>
        <td data-label="操作"><button class="action-btn danger" style="white-space:nowrap" onclick="imRemoveConsignmentItem('${b.id}',${i})">移除</button></td>
        </tr>`;}).join('')}
      </tbody></table></div>
    </div>`;
  }).join('') || `<div style="padding:36px;text-align:center;background:white;border:1px dashed rgba(181,115,58,.25);border-radius:8px;color:var(--muted)">尚未建立寄賣／展示交接單</div>`;
};

window.imAddSnakesToConsignment=async(batchId)=>{
  await imLoadConsignmentData();
  const b=_consignmentBatches.find(x=>x.id===batchId);
  if(!b){ window.showToast('找不到這張寄賣單'); return; }
  _consignmentAppendTargetId=batchId;
  window.clearSelectedConsignmentSaleSnakes?.();
  filterSnakes('sale');
  showPage('list', document.querySelector('[data-snake-filter="sale"]'));
  window.showToast(`請勾選要新增到「${b.recipient||'寄賣'}」的蛇，再按上方「建立寄賣單」`);
};

window.imRemoveConsignmentItem=async(batchId,index)=>{
  const b=_consignmentBatches.find(x=>x.id===batchId);
  if(!b||!b.items?.[index])return;
  const item=b.items[index];
  if(!await askConfirm(`確定從這張寄賣單移除「${item.nameZh||item.saleId||'這隻個體'}」？`))return;
  b.items.splice(index,1);
  try{ await imPersistConsignmentData(); imRenderConsignmentPage(); window.showToast('已從寄賣單移除'); }
  catch(e){ window.showToast('❌ 移除失敗：'+e.message); }
};

window.imConsignmentUpdateItemStatus=async(batchId,index,status)=>{
  const b=_consignmentBatches.find(x=>x.id===batchId); if(!b||!b.items?.[index])return;
  b.items[index].status=status;
  try{ await imPersistConsignmentData(); imRenderConsignmentPage(); }catch(e){ window.showToast('❌ 狀態儲存失敗：'+e.message); }
};

window.imConsignmentUpdateItemNote=async(batchId,index,note)=>{
  const b=_consignmentBatches.find(x=>x.id===batchId); if(!b||!b.items?.[index])return;
  b.items[index].note=String(note||'');
  try{
    await imPersistConsignmentData();
    window.showToast?.('✅ 備註已儲存');
  }catch(e){
    window.showToast?.('❌ 備註儲存失敗：'+e.message);
  }
};
window.imDeleteConsignmentBatch=async(id)=>{
  const b=_consignmentBatches.find(x=>x.id===id); if(!b)return;
  if(!await askConfirm(`確定刪除「${b.recipient||''}」這筆寄賣交接單？`))return;
  _consignmentBatches=_consignmentBatches.filter(x=>x.id!==id);
  try{ await imPersistConsignmentData(); imRenderConsignmentPage(); window.showToast('已刪除寄賣交接單'); }catch(e){ window.showToast('❌ 刪除失敗：'+e.message); }
};

window.imPrintConsignmentHandoff=(batchId)=>{
  const b=_consignmentBatches.find(x=>x.id===batchId); if(!b)return;
  const copy=(name)=>`<section class="sheet"><div class="frame">
    <header><div><h1>寄賣／展示交接單</h1><small>CONSIGNMENT HANDOVER</small></div><strong>${name}</strong></header>
    <div class="meta"><span>交付對象：<b>${imConsignmentEsc(b.recipient||'')}</b></span><span>交付日期：<b>${imConsignmentEsc(b.handoffDate||'')}</b></span><span>數量：<b>${(b.items||[]).length} 隻</b></span></div>
    <table><thead><tr><th>#</th><th>編號</th><th>中文名稱</th><th>性別</th><th>基因</th><th>官網售價</th><th>售出方式</th><th>備註</th></tr></thead><tbody>
    ${(b.items||[]).map((r,i)=>{const m=(Number(r.originalPrice)||0)>0?(Number(r.consignmentPrice)||0)/(Number(r.originalPrice)||1):0;return `<tr><td>${i+1}</td><td>${imConsignmentEsc(r.saleId||'')}</td><td><b>${imConsignmentEsc(r.nameZh||'—')}</b></td><td>${imConsignmentEsc(imConsignmentSex(r.sex))}</td><td>${imConsignmentEsc(r.gene||'')}</td><td><b>${imConsignmentMoney(r.originalPrice)}</b></td><td class="sell-check">□ 蒼汰賣出<br>□ HM.PYTHON賣出</td><td>${imConsignmentEsc(r.note||'')}</td></tr>`;}).join('')}
    </tbody></table><div class="sign"><div>交付人簽收：________________________</div><div>收件人簽收：________________________</div><div>日期：________________________</div></div>
  </div></section>`;
  const w=window.open('','_blank'); if(!w){window.showToast('請允許彈出式視窗');return;}
  w.document.write(withPrintBar(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>寄賣展示交接單</title><style>
  @page{size:A4 portrait;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#eee;font-family:"Noto Sans TC","Microsoft JhengHei",sans-serif;color:#35170e}.sheet{width:210mm;height:297mm;padding:8mm 10mm;background:#f8f2e8;page-break-after:always;overflow:hidden}.sheet:last-child{page-break-after:auto}.frame{height:281mm;background:#fff;border:1px solid #d8b992;padding:7mm 8mm;overflow:hidden}header{display:grid;grid-template-columns:1fr auto;align-items:center;gap:4mm;border-bottom:1px solid #c98d58;padding-bottom:3mm}h1{margin:0;font-size:18px;font-weight:700;line-height:1.15}header small{display:block;color:#a66532;letter-spacing:1.4px;margin-top:1.5px;font-size:8.5px}header>strong{font-size:11px;color:#7a4a18}.meta{display:flex;gap:7mm;flex-wrap:wrap;padding:3mm 0;font-size:9px;line-height:1.2}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:7.4px;line-height:1.22}th,td{border:1px solid #dfd0be;padding:1.35mm 1.1mm;text-align:left;vertical-align:top;word-break:break-word;overflow-wrap:anywhere}th{background:#fbf5ed;font-size:7.2px;white-space:nowrap}.sell-check{white-space:nowrap;line-height:1.45;font-size:7.1px}.sign{display:grid;grid-template-columns:1fr 1fr;column-gap:10mm;row-gap:4mm;margin-top:5mm;font-size:9px}.sign div:last-child{grid-column:1/-1}.sheet table th:nth-child(1),.sheet table td:nth-child(1){width:4.5%}.sheet table th:nth-child(2),.sheet table td:nth-child(2){width:12.5%}.sheet table th:nth-child(3),.sheet table td:nth-child(3){width:15%}.sheet table th:nth-child(4),.sheet table td:nth-child(4){width:5.5%}.sheet table th:nth-child(5),.sheet table td:nth-child(5){width:24%}.sheet table th:nth-child(6),.sheet table td:nth-child(6){width:11%}.sheet table th:nth-child(7),.sheet table td:nth-child(7){width:15%}.sheet table th:nth-child(8),.sheet table td:nth-child(8){width:12.5%}@media print{html,body{background:#fff}.sheet{break-after:page}.sheet:last-child{break-after:auto}}</style></head><body>${copy('我方留存')}${copy('寄賣方留存')}<script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>`));
  w.document.close();
};


window.imToggleConsignmentLabel=(batchId,index,checked)=>{
  const key=`${batchId}::${index}`;
  if(checked) _consignmentLabelSelected.add(key);
  else _consignmentLabelSelected.delete(key);
  const countEl=document.getElementById(`consign-label-count-${batchId}`);
  if(countEl){
    let n=0;
    const b=_consignmentBatches.find(x=>x.id===batchId);
    (b?.items||[]).forEach((_,i)=>{ if(_consignmentLabelSelected.has(`${batchId}::${i}`)) n++; });
    countEl.textContent=String(n);
  }
};

function imOpenConsignmentLabelPrint(items){
  const labels=(items||[]).map(r=>`<section class="label"><div class="code">${imConsignmentEsc(r.saleId||'—')} · ${imConsignmentEsc(imConsignmentSex(r.sex))}</div><div class="zh">${imConsignmentEsc(r.nameZh||'—')}</div><div class="gene">${imConsignmentEsc(r.nameEn||r.gene||'—')}</div><div class="price">${imConsignmentMoney(r.originalPrice)}</div></section>`).join('');
  const w=window.open('','_blank');
  if(!w){window.showToast('請允許彈出式視窗');return;}
  w.document.write(withPrintBar(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>寄賣盒標</title><style>@page{size:60mm 40mm;margin:0}*{box-sizing:border-box}body{margin:0;font-family:"Noto Sans TC","Microsoft JhengHei",sans-serif;color:#35170e}.label{width:60mm;height:40mm;padding:4mm 5mm;page-break-after:always;position:relative;border:.3mm solid #d8b992}.label:last-child{page-break-after:auto}.code{font-size:10px;font-weight:700}.zh{font-size:12px;font-weight:800;margin-top:2mm}.gene{font-size:8.5px;line-height:1.3;margin-top:1.5mm;max-height:10mm;overflow:hidden}.price{position:absolute;right:5mm;bottom:4mm;font-size:16px;font-weight:800;color:#b5733a}</style></head><body>${labels}<script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>`));
  w.document.close();
}

window.imPrintSelectedConsignmentLabels=(batchId)=>{
  const b=_consignmentBatches.find(x=>x.id===batchId); if(!b)return;
  const selected=(b.items||[]).filter((_,i)=>_consignmentLabelSelected.has(`${batchId}::${i}`));
  if(!selected.length){ window.showToast('請先勾選要列印盒標的蛇隻'); return; }
  imOpenConsignmentLabelPrint(selected);
};

window.imPrintConsignmentLabels=(batchId)=>{
  const b=_consignmentBatches.find(x=>x.id===batchId); if(!b)return;
  imOpenConsignmentLabelPrint(b.items||[]);
};


// ── FUND MANAGEMENT (isolated; never blocks sales loading) ───────────────
const fundDb = { sdk: inventorySDK, db: db2 };
const fundNames = { income: '收入', expense: '支出' };
let fundRows = { income: null, expense: null };
let fundFilter = 'all', fundLoading = 0, fundBusy = false, fundSalesReady = false;

window.imLoadFundPage = async () => {
  const load = ++fundLoading;
  const warn = document.getElementById('im-fund-load-warning');
  warn.hidden = true;
  document.getElementById('im-add-income').disabled = true;
  document.getElementById('im-add-expense').disabled = true;
  document.getElementById('im-table-fund').innerHTML = '<tbody><tr><td colspan="6">讀取中…</td></tr></tbody>';
  document.getElementById('im-fund-balance-summary').replaceChildren();
  const [sales, income, expense] = await Promise.allSettled([
    imLoadSalesFast(false),
    readFundEntries({ ...fundDb, kind: 'income' }),
    readFundEntries({ ...fundDb, kind: 'expense' })
  ]);
  if (load !== fundLoading) return;
  fundSalesReady = sales.status === 'fulfilled';
  fundRows = { income: income.value ?? null, expense: expense.value ?? null };
  const failed = [!fundSalesReady && '銷售繳款', !fundRows.income && '收入', !fundRows.expense && '支出'].filter(Boolean);
  warn.hidden = !failed.length;
  warn.querySelector('span').textContent = failed.join('、') + '讀取失敗，暫不顯示餘額。';
  imRenderFundPage();
};

window.imRenderFundPage = () => {
  const sales = fundSalesReady ? imFundSalesStats() : null;
  const st = fundTotals(sales?.paid, fundRows.income, fundRows.expense);
  document.getElementById('im-fund-owner-summary').innerHTML = sales ? imFundOwnerSummaryHtml() : '';
  document.getElementById('im-fund-balance-summary').innerHTML = [
    ['銷售應繳', sales?.due],
    ['銷售已繳', sales?.paid, 'fund-in'],
    ['其他收入', st.other, 'fund-in'],
    ['支出總額', st.spent, 'fund-out'],
    ['目前餘額', st.balance, st.balance < 0 ? 'fund-negative' : '']
  ].map(([label, value, tone = '']) => `<div class="im-kpi">
    <div class="im-kpi-label">${label}</div><div class="im-kpi-value ${tone}">${fmtMoney(value)}</div>
    ${label === '目前餘額' && st.received !== null ? `<div class="im-kpi-sub">總收入 ${fmtMoney(st.received)}</div>` : ''}
  </div>`).join('');
  for (const kind of Object.keys(fundNames)) {
    document.getElementById('im-add-' + kind).disabled = fundBusy || !fundRows[kind];
  }
  renderFundEntries();
};

function renderFundEntries() {
  const entries = Object.keys(fundNames)
    .filter(kind => fundFilter === 'all' || kind === fundFilter)
    .flatMap(kind => (fundRows[kind] || []).map(row => ({ kind, row })))
    .sort((a, b) => String(b.row.date).localeCompare(String(a.row.date)) ||
      String(b.row.createdAt || '').localeCompare(String(a.row.createdAt || '')));
  const missing = fundFilter === 'all' ? !fundRows.income || !fundRows.expense : !fundRows[fundFilter];
  document.getElementById('im-fund-count').textContent = missing ? '' : entries.length + ' 筆';
  document.querySelectorAll('[data-fund-filter]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.fundFilter === fundFilter));
    button.onclick = () => { fundFilter = button.dataset.fundFilter; renderFundEntries(); };
  });
  const table = document.getElementById('im-table-fund');
  const empty = missing ? '明細尚未完整載入' : '尚無' + (fundNames[fundFilter] || '手動收支') + '紀錄';
  table.innerHTML = `<thead><tr><th>日期</th><th>金額</th><th>來源／用途</th><th>經手人</th><th>備註</th><th>操作</th></tr></thead>
    <tbody>${entries.map(({kind, row}, index) => `<tr>
      <td>${esc(row.date || '—')}</td>
      <td class="${kind === 'income' ? 'fund-in' : 'fund-out'}"><strong>${fundNames[kind]} ${kind === 'income' ? '+' : '−'}${fmtMoney(row.amount)}</strong></td>
      <td>${esc(row.purpose)}</td><td>${row.handler ? ownerSpan(esc(row.handler)) : '—'}</td>
      <td>${esc(row.note || '—')}</td>
      <td><button type="button" class="action-btn" data-edit="${index}">編輯</button>
        <button type="button" class="action-btn danger" data-remove="${index}">刪除</button></td></tr>`).join('') ||
      `<tr><td class="fund-empty" colspan="6">${empty}</td></tr>`}</tbody>`;
  table.onclick = event => {
    const button = event.target.closest('button');
    if (!button || fundBusy) return;
    const { kind, row } = entries[button.dataset.edit ?? button.dataset.remove];
    if (button.hasAttribute('data-edit')) openFundForm(kind, row);
    else deleteFundRow(kind, row);
  };
}

window.imToggleFundPaid=async(id)=>{
  const r=(IM.sales||[]).find(x=>x._id===id); if(!r||r.status!=='到貨、結案')return;
  const next=r.fundPaid!==true;
  try{
    const now=new Date().toISOString();
    await updateDoc(doc(db2,COL.sales,id),{fundPaid:next,fundPaidAt:next?now:'',...(next?{}:{archived:false,archiveReason:'',archivedAt:''})});
    if(next){
      await imMarkIndividualSoldArchive({...r,fundPaid:true});
      await imArchiveSaleCaseIfSettled({...r,fundPaid:true});
      window.showToast('✅ 公基金已繳，交易已自動歸檔');
    }else{
      window.showToast('↩ 已改為未繳，交易回到銷售工作區');
    }
    await imLoadSalesFast(true);
    if(document.getElementById('page-im-sales')?.classList.contains('active')) imRenderTable('sales');
    if(document.getElementById('page-im-fund')?.classList.contains('active')) imRenderFundPage();
  }catch(e){window.showToast('❌ 更新失敗：'+e.message);}
};
window.imOpenFundIncome = () => openFundForm('income');
window.imOpenFundExpense = () => openFundForm('expense');
function openFundForm(kind, original) { const today=todayTW();
  if (fundBusy || !fundRows[kind]) return;
  const row = original || {};
  const label = fundNames[kind];
  const income = kind === 'income';
  const id = original ? row._id : 'fund_' + crypto.randomUUID();
  const body = document.getElementById('im-modal-body');
  body.innerHTML = `<form id="fund-entry-form">
    <div class="im-modal-title">${original ? '編輯' : '新增'}公基金${label}</div>
    ${income ? '<p class="fund-hint">已在銷售紀錄標記「已繳」的款項會自動計入，請勿重複登記。</p>' : ''}
    <div class="im-form-grid">
      <div class="form-group"><label class="form-label" for="fund-date">日期 *</label>
        <input class="form-input" id="fund-date" name="date" type="date" required value="${esc(row.date || today)}"></div>
      <div class="form-group"><label class="form-label" for="fund-amount">金額（NT$）*</label>
        <input class="form-input" id="fund-amount" name="amount" type="number" inputmode="numeric" min="1" step="1" required value="${esc(row.amount)}"></div>
      <div class="form-group"><label class="form-label" for="fund-purpose">${income ? '收入來源' : '支出用途'} *</label>
        <input class="form-input" id="fund-purpose" name="purpose" required value="${esc(row.purpose)}" placeholder="${income ? '例如 贊助款、利息' : '例如 耗材、運費'}"></div>
      <div class="form-group"><label class="form-label" for="fund-handler">經手人</label>
        <select class="form-select" id="fund-handler" name="handler"><option value="">未指定</option>
        ${['有剛','宣恩','Neil'].map(o => `<option ${row.handler === o ? 'selected' : ''}>${o}</option>`).join('')}</select></div>
      <div class="form-group im-form-full"><label class="form-label" for="fund-note">備註</label>
        <input class="form-input" id="fund-note" name="note" value="${esc(row.note)}"></div>
    </div>
    <div role="alert" class="fund-negative"></div>
    <div class="im-form-actions">
      <button type="button" class="im-btn-cancel" onclick="imCloseModal()">取消</button>
      <button type="submit" class="submit-btn ${income ? 'fund-income-btn' : ''}">儲存</button>
    </div>
  </form>`;
  const form = body.querySelector('form');
  form.onsubmit = async event => {
    event.preventDefault();
    if (fundBusy) return;
    const input = Object.fromEntries(new FormData(form));
    form.querySelector('[role=alert]').textContent = '';
    form.querySelectorAll('button').forEach(btn => btn.disabled = true);
    try {
      await writeFundRow({ kind, id, original, input });
      if (form.isConnected) imCloseModal();
      window.showToast('✅ ' + label + '已儲存');
    } catch (error) {
      form.querySelector('[role=alert]').textContent = error.message;
      form.querySelectorAll('button').forEach(btn => btn.disabled = false);
    }
  };
  document.getElementById('im-modal-overlay').classList.add('show');
}

async function writeFundRow(change) {
  fundBusy = true;
  try {
    fundRows[change.kind] = await changeFundEntry({ ...fundDb, ...change });
    if (!change.remove && fundFilter !== change.kind) fundFilter = 'all';
  } finally {
    fundBusy = false;
    imRenderFundPage();
  }
}

async function deleteFundRow(kind, original) {
  const label = fundNames[kind];
  if (!await askConfirm(`確定刪除這筆${label}？\n${original.date}　${original.purpose}\n${fmtMoney(original.amount)}`,
    { ok: '刪除' })) return;
  try {
    await writeFundRow({ kind, id: original._id, original, remove: true });
    window.showToast('✅ ' + label + '已刪除');
  } catch (error) { await showAlert('刪除失敗，' + error.message); }
}

// ── FOOD DRAG MODE ───────────────────────────────
window._imFoodDragMode = false;

window.imToggleFoodDragMode = () => {
  window._imFoodDragMode = !window._imFoodDragMode;
  const btn = document.getElementById('im-food-drag-toggle');
  if (btn) {
    btn.textContent = window._imFoodDragMode ? '🔓 拖移開啟' : '🔒 拖移關閉';
    btn.style.background = window._imFoodDragMode ? 'var(--copper)' : '#777';
  }
  window._dragFoodId = null;
  imRenderFood();
};

// ── FOOD SHARED CATALOG ──────────────────────────
// 第一個「宣恩」作為鼠量品項主表。
// 品項資料與價格同步給「有剛 / Neil」；每週用量、庫存、實際訂購量各自獨立。
const FOOD_MASTER_OWNER = '宣恩';
const FOOD_FOLLOWER_OWNERS = ['有剛','Neil'];
const FOOD_SHARED_FIELDS = ['type','size','grams','perPkg','unitPrice','price','sortOrder'];

function imFoodSpecKey(r) {
  return `${String(r?.type||'').trim()}|${String(r?.size||'').trim()}`;
}

function imFoodSharedData(r) {
  const out = {};
  FOOD_SHARED_FIELDS.forEach(k => {
    if (r && r[k] !== undefined) out[k] = r[k];
  });
  return out;
}

async function imSyncFoodCatalogFromMaster() {
  const masters = IM.foodRows
    .filter(r => r.owner === FOOD_MASTER_OWNER)
    .sort((a,b)=>(a.sortOrder??999)-(b.sortOrder??999));

  if (!masters.length) return;

  for (const owner of FOOD_FOLLOWER_OWNERS) {
    const followers = IM.foodRows.filter(r => r.owner === owner);
    const followerMap = new Map(followers.map(r => [imFoodSpecKey(r), r]));

    for (const master of masters) {
      const key = imFoodSpecKey(master);
      const shared = imFoodSharedData(master);
      const follower = followerMap.get(key);

      if (follower) {
        const patch = {};
        let changed = false;
        FOOD_SHARED_FIELDS.forEach(field => {
          const next = shared[field] ?? null;
          const cur = follower[field] ?? null;
          if (String(cur) !== String(next)) {
            patch[field] = shared[field] ?? '';
            changed = true;
          }
        });
        if (changed) {
          await updateDoc(doc(db2, COL.foodRows, follower._id), patch);
          Object.assign(follower, patch);
        }
      } else {
        const data = {
          owner,
          ...shared,
          weeklyUse: 0,
          stock: 0,
          actualOrder: 0,
          createdAt: serverTimestamp()
        };
        const ref = await addDoc(collection(db2, COL.foodRows), data);
        IM.foodRows.push({_id: ref.id, ...data});
      }
    }
  }
}

async function imPropagateFoodSharedFields(masterRow, oldKey='') {
  if (!masterRow || masterRow.owner !== FOOD_MASTER_OWNER) return;

  const shared = imFoodSharedData(masterRow);
  const newKey = imFoodSpecKey(masterRow);

  for (const owner of FOOD_FOLLOWER_OWNERS) {
    let follower = IM.foodRows.find(r =>
      r.owner === owner &&
      (imFoodSpecKey(r) === oldKey || imFoodSpecKey(r) === newKey)
    );

    if (follower) {
      await updateDoc(doc(db2, COL.foodRows, follower._id), shared);
      Object.assign(follower, shared);
    } else {
      const data = {
        owner,
        ...shared,
        weeklyUse: 0,
        stock: 0,
        actualOrder: 0,
        createdAt: serverTimestamp()
      };
      const ref = await addDoc(collection(db2, COL.foodRows), data);
      IM.foodRows.push({_id: ref.id, ...data});
    }
  }
}

// ── FOOD RENDER ──────────────────────────────────
window.imRenderFood = async () => {
  await imLoadFoodFast(false);
  window.imTodayRefresh?.(); // 改庫存、用量後會重畫這頁；「今天要處理」的鼠量跟著更新（T-0078）
  await imSyncFoodCatalogFromMaster();
  const owners = ['宣恩','有剛','Neil'];
  let html = '';
  owners.forEach(name => {
    const p = IM.foodParams[name] || {保險庫存週:4,多叫數量週:3,冰箱容量:30,盤點日期:''};
    const rows = IM.foodRows.filter(r => r.owner === name).sort((a,b)=>(a.sortOrder??999)-(b.sortOrder??999));
    const lowRows = rows.filter(r => isLow(r, p));
    const totalNeed = rows.reduce((s,r)=>s+needQty(r,p)*r.price,0);
    html += `<div class="im-food-block">
      <div class="im-food-header">
        <span style="font-size:11px;letter-spacing:2px;color:var(--muted);text-transform:uppercase">${ownerSpan(name)} 鼠量庫存</span>
        <span style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:11px;color:var(--muted)">
          <span>盤點：<b style="color:var(--brown)">${p.盤點日期||'—'}</b></span>
          <span>冰箱：<b style="color:var(--brown)">${p.冰箱容量}包</b></span>
          <span>保險庫存：<b style="color:var(--brown)">${p.保險庫存週}週</b></span>
          ${totalNeed>0?`<span style="color:#8b5e10">需叫：<b>${fmtMoney(totalNeed)}</b></span>`:''}
          <button class="action-btn" style="padding:3px 10px;font-size:11px" onclick="imOpenFoodParams('${name}')">調整參數</button>
          ${name===FOOD_MASTER_OWNER
            ? `<button class="action-btn" style="padding:3px 10px;font-size:11px" onclick="imOpenFoodForm('${name}',null)">＋ 新增品項</button>`
            : `<span style="font-size:10px;color:var(--muted);padding:3px 6px;">品項／價格同步自宣恩</span>`}
        </span>
      </div>
      ${lowRows.length?`<div class="im-alert" style="margin:10px 14px 0">⚠️ ${lowRows.map(r=>r.type+' '+r.size).join('、')} 低於保險庫存</div>`:''}
      <div style="overflow-x:auto">
      <table class="im-table">
        <thead><tr><th style="width:28px"></th><th>種類</th><th>規格</th><th>重量(g)</th><th>每週用量(包)</th><th>目前庫存(包)</th><th>可用週數</th><th>單包金額(NT$)</th><th>狀態</th><th>建議訂購(包)</th><th>實際訂購(包)</th><th>操作</th></tr></thead>
        <tbody id="food-tbody-${name}">${rows.map(r=>{
          const low = isLow(r,p);
          const need = needQty(r,p);
          const weeks = r.weeklyUse>0?(r.stock/r.weeklyUse).toFixed(1):'∞';
          const pct = r.weeklyUse>0?Math.min(100,(r.stock/(p.保險庫存週*r.weeklyUse))*100):100;
          const bc = low?'#c0392b':'#2a6b3a';
          const actualOrder = r.actualOrder!=null ? r.actualOrder : need;
          const canDrag = window._imFoodDragMode && name===FOOD_MASTER_OWNER;
          return `<tr draggable="${canDrag ? 'true' : 'false'}" data-id="${r._id}" data-owner="${name}">
            <td style="cursor:${canDrag ? 'grab' : 'default'};color:var(--copper);padding-left:10px;font-size:16px;opacity:${canDrag ? '1' : '.20'}" title="${canDrag ? '拖拉調整順序（後兩組會同步）' : (name===FOOD_MASTER_OWNER ? '請先開啟拖移模式' : '順序同步自宣恩')}">⠿</td>
            <td>${r.type||''}</td>
            <td>${r.size||''}</td>
            <td style="color:var(--muted)">${r.grams||''}</td>
            <td><input type="number" min="0" step="0.1" class="im-num" value="${r.weeklyUse||0}" onchange="imUpdateFoodField('${r._id}','weeklyUse',parseFloat(this.value)||0)"></td>
            <td>
              <input type="number" min="0" class="im-num" value="${r.stock||0}" onchange="imUpdateFoodField('${r._id}','stock',parseInt(this.value)||0)">
              <span class="im-prog"><span class="im-prog-fill" style="width:${pct}%;background:${bc};display:block"></span></span>
            </td>
            <td style="color:${low?'#c0392b':'#2a6b3a'};font-weight:600">${weeks}週</td>
            <td>
              ${name===FOOD_MASTER_OWNER
                ? `<input type="number" min="0" class="im-num" value="${r.price||0}" onchange="imUpdateFoodField('${r._id}','price',parseInt(this.value)||0)">`
                : `<div title="價格同步自宣恩" style="display:inline-flex;align-items:center;gap:4px;">
                    <span style="font-weight:600;color:var(--brown)">${r.price||0}</span>
                    <span style="font-size:9px;color:var(--muted)">🔗</span>
                  </div>`}
            </td>
            <td>${low?`<span class="im-tag im-tag-iso">低庫存</span>`:`<span class="im-tag im-tag-safe">正常</span>`}</td>
            <td style="color:${need>0?'#8b5e10':'var(--muted);'};font-weight:600">${need>0?need:'—'}</td>
            <td>
              <input type="number" min="0" class="im-num" style="width:60px" value="${actualOrder}"
                onchange="imUpdateFoodField('${r._id}','actualOrder',parseInt(this.value)||0)"
                title="可修改實際要訂的數量">
              ${actualOrder>0?`<span style="font-size:10px;color:var(--muted);display:block;margin-top:2px">${fmtMoney(actualOrder*(r.price||0))}</span>`:''}
            </td>
            <td style="white-space:nowrap">
              <button class="action-btn" onclick="imOpenFoodForm('${name}','${r._id}')">${name===FOOD_MASTER_OWNER?'編輯':'調整用量'}</button>
              ${name===FOOD_MASTER_OWNER
                ? `<button class="action-btn danger" onclick="imConfirmDeleteFood('${r._id}','${esc(r.type+' '+r.size)}')">刪除</button>`
                : ''}
            </td>
          </tr>`;
        }).join('')||`<tr><td colspan="11" style="text-align:center;padding:20px;color:var(--muted)">沒有資料</td></tr>`}
        </tbody>
      </table>
      </div>
      <!-- 報表區 -->
      <div style="padding:14px 16px;border-top:1px solid rgba(181,115,58,0.12);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div style="font-size:12px;color:var(--muted)">
          本次訂購總金額：<strong style="color:var(--brown)">${fmtMoney(rows.reduce((s,r)=>{const a=r.actualOrder!=null?r.actualOrder:needQty(r,p);return s+a*(r.price||0);},0))}</strong>
        </div>
      </div>
    </div>`;
  });
  document.getElementById('im-food-panels').innerHTML = html;

  // 只有在拖移模式開啟時才綁定 drag & drop，避免輸入數字時誤拖動整列
  if (window._imFoodDragMode) {
    document.querySelectorAll('#im-food-panels tbody[id^="food-tbody-"]').forEach(tbody => {
      const owner = tbody.id.replace('food-tbody-', '');
      tbody.addEventListener('dragover', e => e.preventDefault());
      tbody.addEventListener('drop', e => imFoodDrop(e, owner));
      tbody.querySelectorAll('tr[data-id]').forEach(tr => {
        tr.addEventListener('dragstart', e => {
          if (!window._imFoodDragMode) { e.preventDefault(); return; }
          _dragFoodId = tr.dataset.id;
          e.dataTransfer.effectAllowed = 'move';
        });
        tr.addEventListener('dragover', e => {
          if (!window._imFoodDragMode) return;
          e.preventDefault();
          tr.style.outline = '2px solid var(--copper)';
        });
        tr.addEventListener('dragleave', () => { tr.style.outline = ''; });
        tr.addEventListener('drop', e => {
          if (!window._imFoodDragMode) return;
          tr.style.outline = '';
          imFoodDrop(e, owner);
        });
      });
    });
  }
};

window.imUpdateFoodField = async (id, field, val) => {
  const r = IM.foodRows.find(x => x._id===id);
  const sharedField = FOOD_SHARED_FIELDS.includes(field);

  if (r && sharedField && r.owner !== FOOD_MASTER_OWNER) {
    showToast('ℹ️ 品項與價格請在宣恩那一組修改，後兩組會自動同步');
    imRenderFood();
    return;
  }

  await updateDoc(doc(db2, COL.foodRows, id), { [field]: val });
  if (r) {
    const oldKey = imFoodSpecKey(r);
    r[field] = val;
    if (sharedField && r.owner === FOOD_MASTER_OWNER) {
      await imPropagateFoodSharedFields(r, oldKey);
    }
  }
  imRenderFood();
  if(document.getElementById('page-im-dashboard')?.classList.contains('active')) imRenderDashboard();
};

window.imOpenCombinedFoodReport = () => {
  // 收集所有規格，合併三人的訂購量
  const OWNERS = ['宣恩','有剛','Neil'];
  const SYMBOLS = { '宣恩':'□', '有剛':'○', 'Neil':'△' };

  // 建立規格主表（type + size + grams + price）
  const allRows = IM.foodRows;
  const specMap = {}; // key: type+size
  allRows.forEach(r => {
    const key = r.type + '|' + r.size;
    if (!specMap[key]) specMap[key] = { type:r.type, size:r.size, grams:r.grams, price:r.price, orders:{} };
    const p = IM.foodParams[r.owner] || {保險庫存週:4,多叫數量週:3};
    const qty = r.actualOrder!=null ? r.actualOrder : needQty(r,p);
    if (qty > 0) specMap[key].orders[r.owner] = (specMap[key].orders[r.owner]||0) + qty;
  });

  // 排序：小白鼠先，大白鼠後，依規格大小
  const sizeOrder = ['跳跳','亞成','成體','大成體','24+','36+','51+','71+','91+','121+','151+','201+','276+','350+'];
  const specs = Object.values(specMap).sort((a,b) => {
    const ta = a.type==='小白鼠'?0:1, tb = b.type==='小白鼠'?0:1;
    if (ta!==tb) return ta-tb;
    return (sizeOrder.indexOf(a.size)||99) - (sizeOrder.indexOf(b.size)||99);
  });

  // Calculate totals per owner
  const ownerTotals = {};
  OWNERS.forEach(o => {
    ownerTotals[o] = specs.reduce((s,r) => s + (r.orders[o]||0)*(r.price||0), 0);
  });
  const grandTotal = Object.values(ownerTotals).reduce((a,b)=>a+b,0);

  const today = new Date().toLocaleDateString('zh-TW');

  document.getElementById('im-modal-body').innerHTML = `
    <div class="im-modal-title">📋 合併訂購報表</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:16px">
      ${today} · □ 宣恩 · ○ 有剛 · △ Neil
    </div>

    <div style="overflow-x:auto;margin-bottom:16px">
    <table style="width:100%;border-collapse:collapse;font-size:12px">
      <thead>
        <tr style="background:var(--cream)">
          <th style="padding:8px 10px;text-align:left;border-bottom:2px solid var(--copper);color:var(--muted)">種類</th>
          <th style="padding:8px 10px;text-align:left;border-bottom:2px solid var(--copper);color:var(--muted)">規格</th>
          <th style="padding:8px 10px;text-align:right;border-bottom:2px solid var(--copper);color:var(--muted)">金額(包/元)</th>
          <th style="padding:8px 10px;text-align:center;border-bottom:2px solid var(--copper);color:#8b4ab5;font-size:16px">□</th>
          <th style="padding:8px 10px;text-align:center;border-bottom:2px solid var(--copper);color:#4a7fb5;font-size:16px">○</th>
          <th style="padding:8px 10px;text-align:center;border-bottom:2px solid var(--copper);color:#2a6b3a;font-size:16px">△</th>
          <th style="padding:8px 10px;text-align:right;border-bottom:2px solid var(--copper);color:var(--muted)">金額</th>
        </tr>
      </thead>
      <tbody>
        ${specs.map((r,i) => {
          const prevType = i>0?specs[i-1].type:'';
          const rowTotal = OWNERS.reduce((s,o)=>s+(r.orders[o]||0)*(r.price||0),0);
          const isHighlight = Object.values(r.orders).some(q=>q>0);
          return `<tr style="background:${isHighlight?'white':'#fafafa'};border-bottom:1px solid #eee">
            <td style="padding:7px 10px;color:var(--muted)">${r.type!==prevType?r.type:''}</td>
            <td style="padding:7px 10px;font-weight:${isHighlight?'600':'400'};color:${isHighlight?'var(--brown)':'var(--muted)'}">${r.size}</td>
            <td style="padding:7px 10px;text-align:right;color:var(--muted)">${r.price}</td>
            <td style="padding:7px 10px;text-align:center;font-weight:700;color:#8b4ab5">${r.orders['宣恩']||''}</td>
            <td style="padding:7px 10px;text-align:center;font-weight:700;color:#4a7fb5">${r.orders['有剛']||''}</td>
            <td style="padding:7px 10px;text-align:center;font-weight:700;color:#2a6b3a">${r.orders['Neil']||''}</td>
            <td style="padding:7px 10px;text-align:right;font-weight:${rowTotal>0?'700':'400'};color:${rowTotal>0?'var(--brown)':'var(--muted)'}">${rowTotal>0?rowTotal:'0'}</td>
          </tr>`;
        }).join('')}
      </tbody>
      <tfoot>
        <tr style="background:var(--cream);border-top:2px solid var(--copper)">
          <td colspan="3" style="padding:8px 10px;font-size:11px;color:var(--muted)">加總</td>
          <td style="padding:8px 10px;text-align:center;font-weight:700;color:#8b4ab5">${fmtMoney(ownerTotals['宣恩'])}</td>
          <td style="padding:8px 10px;text-align:center;font-weight:700;color:#4a7fb5">${fmtMoney(ownerTotals['有剛'])}</td>
          <td style="padding:8px 10px;text-align:center;font-weight:700;color:#2a6b3a">${fmtMoney(ownerTotals['Neil'])}</td>
          <td style="padding:8px 10px;text-align:right;font-weight:700;font-size:14px;color:var(--brown)">${fmtMoney(grandTotal)}</td>
        </tr>
        ${grandTotal>=8000?`<tr style="background:#fdf5e0">
          <td colspan="6" style="padding:6px 10px;text-align:right;font-size:11px;color:#8b5e10">${grandTotal>=15000?'滿15000九折':'滿8000九五折'}</td>
          <td style="padding:6px 10px;text-align:right;font-weight:700;color:#8b5e10">${grandTotal>=15000?fmtMoney(Math.round(grandTotal*0.9)):fmtMoney(Math.round(grandTotal*0.95))}</td>
        </tr>`:''}
      </tfoot>
    </table>
    </div>

    <div class="im-form-actions">
      <button class="im-btn-cancel" onclick="imCloseModal()">關閉</button>
      <button class="submit-btn" style="width:auto;padding:8px 20px;background:#4a7fb5;border:none" onclick="imPrintCombinedReport()">🖨️ 列印 / 截圖</button>
    </div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};

window.imPrintCombinedReport = () => {
  const OWNERS = ['宣恩','有剛','Neil'];
  const sizeOrder = ['跳跳','亞成','成體','大成體','24+','36+','51+','71+','91+','121+','151+','201+','276+','350+'];
  const specMap = {};
  IM.foodRows.forEach(r => {
    const key = r.type+'|'+r.size;
    if (!specMap[key]) specMap[key]={type:r.type,size:r.size,grams:r.grams,price:r.price,orders:{}};
    const p=IM.foodParams[r.owner]||{保險庫存週:4,多叫數量週:3};
    const qty=r.actualOrder!=null?r.actualOrder:needQty(r,p);
    if(qty>0) specMap[key].orders[r.owner]=(specMap[key].orders[r.owner]||0)+qty;
  });
  const specs=Object.values(specMap).sort((a,b)=>{
    const ta=a.type==='小白鼠'?0:1,tb=b.type==='小白鼠'?0:1;
    if(ta!==tb)return ta-tb;
    return(sizeOrder.indexOf(a.size)||99)-(sizeOrder.indexOf(b.size)||99);
  });
  const ownerTotals={};
  OWNERS.forEach(o=>{ownerTotals[o]=specs.reduce((s,r)=>s+(r.orders[o]||0)*(r.price||0),0);});
  const grand=Object.values(ownerTotals).reduce((a,b)=>a+b,0);
  const today=new Date().toLocaleDateString('zh-TW');

  const win=window.open('','_blank');
  win.document.write(withPrintBar(`<html><head><title>hm.pythons 訂購單 ${today}</title>
  <style>
    body{font-family:'Noto Sans TC',sans-serif;padding:24px;max-width:700px;margin:0 auto;font-size:13px}
    h2{color:#3B1A10;margin-bottom:4px}
    .sub{color:#7A6A5A;font-size:12px;margin-bottom:16px}
    table{width:100%;border-collapse:collapse}
    th{background:#F5EFE4;padding:8px 10px;border-bottom:2px solid #B5733A;font-size:12px}
    td{padding:7px 10px;border-bottom:1px solid #eee}
    .sym-xe{color:#8b4ab5;font-weight:700;text-align:center}
    .sym-yg{color:#4a7fb5;font-weight:700;text-align:center}
    .sym-neil{color:#2a6b3a;font-weight:700;text-align:center}
    .total-row{background:#F5EFE4;border-top:2px solid #B5733A;font-weight:700}
    .disc{background:#fdf5e0;color:#8b5e10;font-size:11px}
    .right{text-align:right}
    .muted{color:#7A6A5A}
    @media print{button{display:none}}
  </style>
<style id="mobile-polish-v46">
@media (max-width:768px){
  /* mobile dock: consistent finger targets and allow long labels */
  .mobile-bottom-nav{min-height:70px;padding-top:7px}
  .mobile-bottom-nav button{min-height:54px;font-size:9px;line-height:1.15;padding:5px 1px}
  .mobile-bottom-nav button span:last-child{display:block;max-width:100%;white-space:normal;text-align:center}
  .mobile-bottom-nav .mb-icon{font-size:20px;margin-bottom:1px}

  /* all-individual cards */
  .snake-grid{gap:16px}
  .snake-card{overflow:hidden;border-radius:15px}
  .snake-card-img{width:100%;aspect-ratio:4/3;object-fit:cover;background:#efebe5}
  .snake-card-body{padding:15px 14px 16px}
  .snake-card-name{font-size:17px;line-height:1.42}
  .snake-card-code{font-size:11px;line-height:1.45}
  .snake-card-tags{margin-top:2px;margin-bottom:12px}
  .card-actions{gap:9px}
  .card-actions .action-btn,.card-actions button{min-height:46px;font-size:13px;border-radius:11px}

  /* common top actions */
  #page-list > div:first-child > div:last-child .submit-btn,
  #page-im-data-center > div:first-child > div:last-child > button{min-height:48px;border-radius:12px;font-size:12px!important}

  /* label camera becomes an app-like full-screen sheet */
  #label-camera-overlay{padding:0!important;background:#000!important;align-items:stretch!important;justify-content:stretch!important}
  #label-camera-overlay > div{width:100%!important;max-width:none!important;height:100dvh!important;border-radius:0!important;padding:calc(12px + env(safe-area-inset-top)) 14px calc(14px + env(safe-area-inset-bottom))!important;display:flex;flex-direction:column;box-shadow:none!important}
  #label-camera-overlay #label-camera-video{display:block}
  #label-camera-overlay [style*="aspect-ratio:1/1"]{margin:auto 0;flex:0 0 auto;width:100%!important;aspect-ratio:1/1!important;border-radius:16px!important}
  #label-camera-exposure-wrap{margin-top:14px!important;padding:0 4px}
  #label-camera-exposure{height:32px}
  #label-camera-overlay > div > div:last-child{margin-top:auto!important;padding-top:14px}
  #label-camera-overlay > div > div:last-child button{min-height:50px;border-radius:13px;font-size:14px;font-weight:800}
}
</style>
</head><body>
  <h2>hm.pythons 鼠量訂購單</h2>
  <div class="sub">日期：${today} &nbsp;·&nbsp; □ 宣恩 &nbsp;·&nbsp; ○ 有剛 &nbsp;·&nbsp; △ Neil</div>
  <table>
    <thead><tr>
      <th style="text-align:left">種類</th>
      <th style="text-align:left">規格</th>
      <th class="right">金額(包/元)</th>
      <th style="text-align:center;font-size:16px;color:#8b4ab5">□</th>
      <th style="text-align:center;font-size:16px;color:#4a7fb5">○</th>
      <th style="text-align:center;font-size:16px;color:#2a6b3a">△</th>
      <th class="right">金額</th>
    </tr></thead>
    <tbody>
    ${specs.map((r,i)=>{
      const prev=i>0?specs[i-1].type:'';
      const rowTotal=OWNERS.reduce((s,o)=>s+(r.orders[o]||0)*(r.price||0),0);
      const hi=Object.values(r.orders).some(q=>q>0);
      return`<tr style="${hi?'':'color:#bbb'}">
        <td class="muted">${r.type!==prev?r.type:''}</td>
        <td style="font-weight:${hi?'600':'400'}">${r.size}</td>
        <td class="right muted">${r.price}</td>
        <td class="sym-xe">${r.orders['宣恩']||''}</td>
        <td class="sym-yg">${r.orders['有剛']||''}</td>
        <td class="sym-neil">${r.orders['Neil']||''}</td>
        <td class="right" style="font-weight:${rowTotal>0?'700':'400'}">${rowTotal||0}</td>
      </tr>`;
    }).join('')}
    </tbody>
    <tfoot>
      <tr class="total-row">
        <td colspan="3" class="muted" style="font-size:11px">加總</td>
        <td class="sym-xe">${ownerTotals['宣恩']?'NT$'+ownerTotals['宣恩'].toLocaleString():''}</td>
        <td class="sym-yg">${ownerTotals['有剛']?'NT$'+ownerTotals['有剛'].toLocaleString():''}</td>
        <td class="sym-neil">${ownerTotals['Neil']?'NT$'+ownerTotals['Neil'].toLocaleString():''}</td>
        <td class="right" style="font-size:15px">NT$${grand.toLocaleString()}</td>
      </tr>
      ${grand>=15000?`<tr class="disc"><td colspan="6" class="right">滿15000九折</td><td class="right">NT$${Math.round(grand*0.9).toLocaleString()}</td></tr>`:
        grand>=8000?`<tr class="disc"><td colspan="6" class="right">滿8000九五折</td><td class="right">NT$${Math.round(grand*0.95).toLocaleString()}</td></tr>`:''}
    </tfoot>
  </table>
  <br>
  <button onclick="window.print()" style="padding:8px 20px;background:#3B1A10;color:#EDD4A8;border:none;border-radius:4px;cursor:pointer;font-size:13px">🖨️ 列印 / 存 PDF</button>
  </body></html>`));
  win.document.close();
};

// ── DASHBOARD ────────────────────────────────────
window.imRenderDashboard = async () => {
  window.imTodayRefresh?.();
  // 只看過銷售或公母頁的話，交配和鼠量還沒讀，這裡要整批讀過才算（T-0078）
  if (Date.now() - IM_LAST_FULL_LOAD > IM_SECTION_CACHE_MS) await imLoadAll();
  const isoAll = [...IM.males.map(r=>({...r,_kind:'males'})),...IM.females.map(r=>({...r,_kind:'females'}))].filter(r=>r.status==='隔離中');
  const sold = IM.sales.filter(r=>r.status==='到貨、結案');
  const avail = IM.sales.filter(r=>r.status==='待售');
  const rev = sold.reduce((s,r)=>s+(r.price||0),0);
  const fund = IM.sales.reduce((s,r)=>s+(r.fund||0),0);

  document.getElementById('im-kpi-row').innerHTML = [
    {l:'公蛇',v:IM.males.length,s:'隻'},
    {l:'母蛇',v:IM.females.length,s:'隻'},
    {l:'隔離中',v:isoAll.length,s:'等待解除'},
    {l:'已結案銷售額',v:fmtMoney(rev),s:`公基金累計 ${fmtMoney(fund)}`},
  ].map(k=>`<div class="im-kpi"><div class="im-kpi-label">${k.l}</div><div class="im-kpi-value">${k.v}</div><div class="im-kpi-sub">${k.s}</div></div>`).join('');

  document.getElementById('im-dash-avail').innerHTML = `<thead><tr style="background:var(--cream)"><th style="padding:8px 12px;color:var(--muted);font-size:11px">所有人</th><th style="padding:8px 12px;color:var(--muted);font-size:11px">基因</th><th style="padding:8px 12px;color:var(--muted);font-size:11px">售價</th></tr></thead>
  <tbody>${avail.map(r=>`<tr style="border-bottom:1px solid rgba(181,115,58,0.07)">
    <td style="padding:8px 12px">${ownerSpan(r.owner)}</td>
    <td style="padding:8px 12px;font-size:11px;max-width:140px;overflow:hidden">${r.gene||''}</td>
    <td style="padding:8px 12px;color:var(--copper);font-weight:600">${fmtMoney(r.price)}</td>
  </tr>`).join('')||'<tr><td colspan="3" style="padding:16px;text-align:center;color:var(--muted)">無</td></tr>'}</tbody>`;

  document.getElementById('im-dash-iso').innerHTML = `<thead><tr style="background:var(--cream)"><th style="padding:8px 12px;color:var(--muted);font-size:11px">所有人</th><th style="padding:8px 12px;color:var(--muted);font-size:11px">基因</th><th style="padding:8px 12px;color:var(--muted);font-size:11px">解隔日</th></tr></thead>
  <tbody>${isoAll.map(r=>`<tr style="border-bottom:1px solid rgba(181,115,58,0.07)">
    <td style="padding:8px 12px">${ownerSpan(r.owner)}</td>
    <td style="padding:8px 12px;font-size:11px"><button type="button" class="today-link" style="padding:4px 0;font-size:12px;text-align:left" onclick="imOpenForm('${r._kind}','${esc(r._id)}')">${esc(r.nameZh||r.gene||'未命名個體')}</button></td>
    <td style="padding:8px 12px;font-size:11px;color:#8b5e10">${esc(r.isoEnd||'沒填')}</td>
  </tr>`).join('')||'<tr><td colspan="3" style="padding:16px;text-align:center;color:var(--muted)">無</td></tr>'}</tbody>`;

  const recent = [...IM.breeding].reverse().slice(0,8);
  document.getElementById('im-dash-breed').innerHTML = `<thead><tr style="background:var(--cream)"><th style="padding:8px 12px;color:var(--muted);font-size:11px">日期</th><th style="padding:8px 12px;color:var(--muted);font-size:11px">公</th><th style="padding:8px 12px;color:var(--muted);font-size:11px">母</th></tr></thead>
  <tbody>${recent.map(r=>`<tr style="border-bottom:1px solid rgba(181,115,58,0.07)">
    <td style="padding:8px 12px;font-size:11px;white-space:nowrap">${r.date||''}</td>
    <td style="padding:8px 12px;font-size:11px;color:#4a7fb5">${(r.male||'').substring(0,16)}${(r.male||'').length>16?'…':''}</td>
    <td style="padding:8px 12px;font-size:11px;color:#b54a7f">${(r.female||'').substring(0,16)}${(r.female||'').length>16?'…':''}</td>
  </tr>`).join('')}</tbody>`;
};

// ── PHOTO UPLOADER (個體照片 + 親代照片建檔) ──────────
// 個體照片：陣列（可單張可多張）。親代照片：單張 sireAImg / damBImg
window._imPhotos = [];      // 個體照片陣列
window._imLabelImageUrl = ''; // 已存的標籤圖，可直接當個體主圖
window._imPhotoLabels = []; // T-0075：自動做的標籤圖 {url 標籤圖, src 原圖, strip, logo, text, code, gene}
window._imPhotoSex = 'U';
window._imParentImg = { sireAImg:'', damBImg:'' };

// 個體照片：產生 HTML
function imPhotosHtml() {
  const labelUrl=window._imLabelImageUrl||'';
  return `
  <div class="form-group im-form-full">
    <label class="form-label">個體照片（最多 ${MAX_PHOTOS} 張，第一張是主圖；上傳後會自動做成標籤圖：右邊色條、logo、編號和英文名。點照片可以放大，也能拖曳調整正方形範圍、換色條、logo 和字的顏色）</label>
    ${labelUrl?`<div style="display:flex;align-items:center;gap:10px;padding:8px 10px;margin-bottom:8px;background:#faf7f2;border:1px solid rgba(181,115,58,.18);border-radius:7px">
      <img loading="lazy" decoding="async" src="${esc(labelUrl)}" style="width:54px;height:54px;object-fit:cover;border-radius:6px;border:1px solid rgba(181,115,58,.22)">
      <div style="flex:1"><div style="font-size:11px;font-weight:700;color:var(--brown)">🎨 已有標籤圖</div><div style="font-size:10px;color:var(--muted);margin-top:2px">可直接拿這張當個體主圖，不用再下載後重新上傳。</div></div>
      <button type="button" class="action-btn" onclick="imUseLabelAsPhoto()">設為主圖</button>
    </div>`:''}
    <div id="im-photos-grid" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px"></div>
    <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;padding:8px 14px;border:1px dashed var(--copper);border-radius:8px;font-size:13px;color:var(--copper)">
      ＋ 新增照片
      <input type="file" accept="image/*" multiple style="display:none" onchange="imAddPhotos(this)">
    </label>
    <span id="im-photos-status" style="font-size:12px;color:var(--copper);margin-left:10px"></span>
  </div>`;
}

window.imUseLabelAsPhoto=()=>{
  const url=window._imLabelImageUrl||'';
  if(!url){ window.showToast('目前沒有已儲存的標籤圖'); return; }
  window._imPhotos=(window._imPhotos||[]).filter(x=>x!==url);
  window._imPhotos.unshift(url);
  imRenderPhotos();
  window.showToast('✅ 已將標籤圖設為個體主圖，儲存主檔後生效');
};

// 親代照片：產生 HTML
function imParentImgHtml() {
  const cell = (key,label,val) => `
    <div class="form-group">
      <label class="form-label">${label}照片（建檔用）</label>
      <div style="display:flex;align-items:center;gap:10px">
        <div id="im-${key}-thumb" style="width:64px;height:64px;border-radius:8px;border:1px solid var(--line,#ddd);background:#f3f0ea center/cover no-repeat;${val?`background-image:url('${esc(val)}')`:''};flex-shrink:0"></div>
        <div style="display:flex;flex-direction:column;gap:4px">
          <label style="cursor:pointer;padding:6px 10px;border:1px dashed var(--copper);border-radius:6px;font-size:12px;color:var(--copper);white-space:nowrap">
            ${val?'更換':'上傳'}
            <input type="file" accept="image/*" style="display:none" onchange="imUploadParentImg('${key}',this)">
          </label>
          <button type="button" onclick="imClearParentImg('${key}')" style="background:none;border:none;color:#c0392b;font-size:11px;cursor:pointer;padding:0;text-align:left">移除</button>
        </div>
      </div>
    </div>`;
  return `
    ${cell('sireAImg','親代A',window._imParentImg.sireAImg)}
    ${cell('damBImg','親代B',window._imParentImg.damBImg)}`;
}

// 渲染個體照片縮圖列
function imRenderPhotos() {
  const grid = document.getElementById('im-photos-grid');
  if (!grid) return;
  if (!window._imPhotos.length) { grid.innerHTML = '<span style="font-size:12px;color:#999">尚無照片</span>'; return; }
  grid.innerHTML = window._imPhotos.map((url,i)=>`
    <div class="im-photo-cell" draggable="true" data-idx="${i}"
      style="position:relative;width:96px;height:96px;border-radius:8px;overflow:hidden;border:${i===0?'2px solid var(--copper)':'1px solid #ddd'};cursor:grab">
      <img src="${esc(url)}" style="width:100%;height:100%;object-fit:cover;cursor:zoom-in" draggable="false" loading="lazy" decoding="async" alt="第 ${i+1} 張照片" title="點一下放大，看官網的樣子" onclick="imPreviewPhoto(${i})">
      ${i===0?'<span style="position:absolute;top:0;left:0;background:var(--copper);color:#fff;font-size:9px;padding:1px 5px;border-bottom-right-radius:6px">主圖</span>':`<button type="button" class="im-photo-tag" onclick="imMakeMainPhoto(${i})" title="改成第一張（主圖）">設主圖</button>`}
      <button type="button" onclick="imRemovePhoto(${i})" style="position:absolute;top:2px;right:2px;width:18px;height:18px;border-radius:50%;border:none;background:rgba(0,0,0,0.6);color:#fff;font-size:12px;line-height:1;cursor:pointer">×</button>
      ${imIsLabelPhoto(url)?`<button type="button" class="im-photo-wm on" onclick="imPreviewPhoto(${i})" title="已經是標籤圖，點一下放大，可以調整正方形範圍、換色條、logo 和字的顏色">✓ 標籤圖</button>`:`<button type="button" class="im-photo-wm" onclick="imMakePhotoLabel(${i})" title="這張是原圖，點一下做成標籤圖">＋ 標籤圖</button>`}
    </div>`).join('');
  // 拖曳排序
  let dragIdx = null;
  grid.querySelectorAll('.im-photo-cell').forEach(cell=>{
    cell.addEventListener('dragstart', ()=>{ dragIdx = +cell.dataset.idx; cell.style.opacity='0.4'; });
    cell.addEventListener('dragend', ()=>{ cell.style.opacity='1'; });
    cell.addEventListener('dragover', e=>e.preventDefault());
    cell.addEventListener('drop', e=>{
      e.preventDefault();
      const to = +cell.dataset.idx;
      if (dragIdx===null || dragIdx===to) return;
      const moved = window._imPhotos.splice(dragIdx,1)[0];
      window._imPhotos.splice(to,0,moved);
      dragIdx = null;
      imRenderPhotos();
    });
  });
}

// 上傳個體照片（支援多選）
// T-0075：每張照片上傳時自動做成標籤圖（右邊色條、logo、編號、英文名），跟「生成標籤圖」同一套畫法。
// 原圖也一起存起來；之後換色條、logo、字的顏色，或編號、英文名改了，都用原圖重做。
function imPhotoLabelMeta() {
  const code = (document.getElementById('im-f-saleId')?.value || '').trim();
  const gene = labelGeneLine(document.getElementById('im-f-gene')?.value || '', window._imPhotoSex);
  return { code, gene };
}
// 用「生成標籤圖」做的那張也算標籤圖，不要再疊一次
const imIsLabelPhoto = url => !!labelFor(window._imPhotoLabels, url) || (!!url && url === window._imLabelImageUrl);

function imLoadImage(src) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    if (/^https?:/i.test(src)) im.crossOrigin = 'anonymous'; // Cloudinary 允許跨站讀圖，畫進 canvas 後才能存成新圖
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('照片載入失敗'));
    im.src = src;
  });
}
// 本來就是標籤圖的照片（左下角已經有 HM logo）不要再做一次，不然會疊兩層字
let _labelLogoMask = null;
async function imLooksLikeLabel(img) {
  const N = 24;
  if (!_labelLogoMask) {
    const logo = await labelLogoImage('gray');
    const c = document.createElement('canvas'); c.width = c.height = N;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(logo, 0, 0, N, N);
    const d = x.getImageData(0, 0, N, N).data;
    _labelLogoMask = Array.from({ length: N * N }, (_, k) => d[k * 4 + 3] / 255);
  }
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, S = Math.min(w, h);
  if (!S) return false;
  const c = document.createElement('canvas'); c.width = c.height = N;
  const x = c.getContext('2d', { willReadFrequently: true });
  // 跟 labelRenderTo 一樣：照片從下面裁成正方形，logo 在左下角
  x.drawImage(img, S * 10 / 1280, h - S + S * 1057 / 1280, S * 221 / 1280, S * 221 / 1280, 0, 0, N, N);
  const d = x.getImageData(0, 0, N, N).data;
  const b = Array.from({ length: N * N }, (_, k) => (d[k * 4] + d[k * 4 + 1] + d[k * 4 + 2]) / 3);
  return Math.abs(logoMatch(_labelLogoMask, b)) >= LOGO_MATCH_MIN;
}
async function imDrawPhotoLabel(img, meta, options) {
  const canvas = document.createElement('canvas');
  await labelRenderTo(canvas, img, { ...cleanLabelOptions(options), code: meta.code, gene: meta.gene, sampleMax: 1600 });
  return canvas;
}
async function imUploadLabelCanvas(canvas, code) {
  const blob = await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('無法產生圖片')), 'image/jpeg', 0.92));
  const safeCode = String(code || 'hm_pythons').replace(/[^0-9A-Za-z_-]+/g, '_');
  const url = await imUploadToCloudinary(new File([blob], `${safeCode}_labeled.jpg`, { type: 'image/jpeg' }));
  if (!url) throw new Error('標籤圖上傳失敗');
  return url;
}
// 一張照片：先在瀏覽器畫好標籤圖，再把原圖和標籤圖一起上傳
async function imAddOnePhoto(file, meta) {
  const local = URL.createObjectURL(file);
  try {
    const img = await imLoadImage(local).catch(e => { console.warn('[T-0075] 照片讀不出來', e); return null; });
    // 本來就是標籤圖（左下已經有 logo）：照原樣放，不再疊一次
    const already = img ? await imLooksLikeLabel(img).catch(() => false) : false;
    const canvas = img && !already ? await imDrawPhotoLabel(img, meta).catch(e => { console.warn('[T-0075] 標籤圖畫不出來', e); return null; }) : null;
    const [src, url] = await Promise.all([
      imUploadToCloudinary(file),
      canvas ? imUploadLabelCanvas(canvas, meta.code).catch(e => { console.warn('[T-0075]', e); return ''; }) : '',
    ]);
    if (!src) return null;
    if (already) return { url: src, already: true, label: { url: src, src: '', ...cleanLabelOptions(), code: meta.code, gene: meta.gene } };
    if (!url) return { url: src, label: null };
    return { url, label: { url, src, ...cleanLabelOptions(), code: meta.code, gene: meta.gene } };
  } finally {
    URL.revokeObjectURL(local);
  }
}
window.imAddPhotos = async (input) => {
  const picked = Array.from(input.files||[]);
  input.value = '';
  if (!picked.length) return;
  const files = picked.slice(0, Math.max(0, MAX_PHOTOS - (window._imPhotos||[]).length));
  if (!files.length) { window.showToast(`❌ 一隻最多 ${MAX_PHOTOS} 張照片，請先移除不要的再上傳`); return; }
  const meta = imPhotoLabelMeta();
  if (!meta.code) window.showToast('⚠️ 編號還沒填，標籤圖上先不會有編號；填好再按儲存，會自動補上');
  const status = document.getElementById('im-photos-status');
  let ok = 0, fail = 0, plain = 0, already = 0;
  for (let i=0;i<files.length;i++) {
    if (status) status.textContent = `做標籤圖、上傳中… (${i+1}/${files.length})`;
    const r = await imAddOnePhoto(files[i], meta);
    if (!r) { fail++; continue; }
    window._imPhotos.push(r.url);
    if (r.label) window._imPhotoLabels.push(r.label); else plain++;
    if (r.already) already++;
    imRenderPhotos(); ok++;
  }
  const extra = picked.length - files.length;
  if (status) status.textContent = (fail ? `⚠️ 成功 ${ok} 張，失敗 ${fail} 張` : '✅ 完成')
    + (plain ? `；${plain} 張標籤圖沒做成，先放原圖` : '')
    + (already ? `；${already} 張本來就是標籤圖，照原樣放` : '')
    + (extra ? `；一隻最多 ${MAX_PHOTOS} 張，另外 ${extra} 張沒有上傳` : '');
  setTimeout(()=>{ if(status) status.textContent=''; }, (extra || plain || already) ? 6000 : 3000);
};

// 儲存前：編號或英文名改過的標籤圖，用原圖重做，官網上的字才會對
// T-0076：照片格裡「生成標籤圖」那張換成新標籤圖或改回原圖時記下來，存檔時官網封面（labelImageUrl）跟著換
function imMakerChainMoved(from, to, reverted) {
  const ch = window._imMakerChain;
  if (!ch || ch.url !== from) return;
  ch.url = to;
  ch.plain = !!reverted;
  ch.source = reverted ? { src: reverted.src, ...cleanLabelOptions(reverted), code: String(reverted.code || ''), gene: String(reverted.gene || '') } : null;
}
function imMakerLabelPatch() {
  const ch = window._imMakerChain, photos = window._imPhotos || [];
  if (!ch || ch.url === ch.start || !photos.includes(ch.url)) return {};
  if (ch.plain && ch.source) return { labelImageUrl: ch.url, labelSource: { url: ch.url, ...ch.source, plain: true }, labelUpdatedAt: serverTimestamp() };
  const e = labelFor(window._imPhotoLabels, ch.url);
  if (!e || !e.src) return {};
  return { labelImageUrl: e.url, labelSource: { url: e.url, src: e.src, ...cleanLabelOptions(e), code: String(e.code || ''), gene: String(e.gene || '') }, labelUpdatedAt: serverTimestamp() };
}
async function imRefreshStaleLabels() {
  const meta = imPhotoLabelMeta();
  const stale = (window._imPhotoLabels || []).filter(e => e.src && window._imPhotos.includes(e.url) && labelIsStale(e, meta.code, meta.gene));
  if (!stale.length) return true;
  let failed = 0;
  for (let k = 0; k < stale.length; k++) {
    const e = stale[k];
    window.showToast(`更新標籤圖上的編號和英文名… (${k+1}/${stale.length})`);
    try {
      const url = await imUploadLabelCanvas(await imDrawPhotoLabel(await imLoadImage(e.src), meta, e), meta.code);
      const idx = window._imPhotos.indexOf(e.url);
      if (idx >= 0) window._imPhotos[idx] = url;
      imMakerChainMoved(e.url, url, null);
      Object.assign(e, { url, code: meta.code, gene: meta.gene });
    } catch (err) {
      console.warn('[T-0075] 標籤圖重做失敗', err);
      failed++;
    }
  }
  imRenderPhotos();
  if (!failed) return true;
  return askConfirm(`有 ${failed} 張標籤圖沒更新成功，上面還是舊的編號或英文名。還是要儲存嗎？`, { ok: '還是儲存', cancel: '先不要' });
}

window.imRemovePhoto = (i) => { window._imPhotos.splice(i,1); imRenderPhotos(); };
// T-0075：點照片放大，看到的就是官網會顯示的那張。標籤圖可以拖曳、放大調整正方形範圍，也能換色條（從照片取色）、logo 和字的顏色；原圖可以做成標籤圖。
window.imPreviewPhoto = (i) => imOpenLabelEditor(i, false);
window.imMakePhotoLabel = (i) => imOpenLabelEditor(i, true);
const IM_LABEL_CHOICES = {
  logo: [['auto','自動'],['black','黑'],['white','白'],['gray','灰']],
  text: [['auto','自動'],['white','白'],['black','黑'],['gray','灰']],
};
function imOpenLabelEditor(i, makeNow) {
  const url = window._imPhotos?.[i];
  if (!url) return;
  const d = document.createElement('dialog');
  if (typeof d.showModal !== 'function') { window.open(url, '_blank', 'noopener'); return; }
  const entry = labelFor(window._imPhotoLabels, url);
  const manual = !entry && url === window._imLabelImageUrl;
  const fixed = !!entry && !entry.src; // 上傳時本來就是標籤圖，沒有原圖
  const meta = imPhotoLabelMeta();
  const stale = labelIsStale(entry, meta.code, meta.gene);
  const st = { ...cleanLabelOptions(entry || {}), img: null, editing: false, dirty: false, busy: false, picking: false, autoStrip: '' };
  const name = `第 ${i+1} 張${i===0?'（主圖）':''}`;
  const row = (key, label, items) => `<div class="im-le-row" data-key="${key}"><span class="im-le-k">${label}</span>${items}</div>`;
  const choices = list => list.map(([v,t]) => `<button type="button" data-v="${v}">${t}</button>`).join('');
  d.className = 'ui-dialog ui-dialog-photo im-label-editor';
  d.innerHTML = `<form method="dialog">
    <img alt="${esc(name)}" src="${esc(url)}">
    <canvas hidden title="拖曳照片可以移動範圍"></canvas>
    <p class="ui-dialog-msg"></p>
    <div class="im-le-opts" hidden>
      ${row('crop', '範圍', '<button type="button" data-v="">自動</button><small>放大</small><input type="range" class="im-le-zoom" min="1" max="4" step="0.05" value="1" aria-label="放大"><small>拖曳照片可以移動</small>')}
      ${row('strip', '色條', '<button type="button" data-v="">自動</button><i class="im-le-swatch"></i><button type="button" data-act="pick">從照片取色</button>')}
      ${row('logo', 'Logo', choices(IM_LABEL_CHOICES.logo))}
      ${row('text', '字', choices(IM_LABEL_CHOICES.text))}
    </div>
    <div class="ui-dialog-btns">
      ${entry && !fixed ? '<button type="button" class="ui-dialog-cancel" data-act="plain">改回原圖</button>' : ''}
      ${entry ? '' : '<button type="button" class="ui-dialog-cancel" data-act="mark" hidden>標成標籤圖</button>'}
      <button type="submit" value="close" class="ui-dialog-cancel">關閉</button>
      ${manual || fixed ? '' : `<button type="button" class="ui-dialog-ok" data-act="go">${entry ? '套用' : '做成標籤圖'}</button>`}
    </div>
  </form>`;
  const img = d.querySelector('img'), canvas = d.querySelector('canvas'), msg = d.querySelector('.ui-dialog-msg');
  const opts = d.querySelector('.im-le-opts'), go = d.querySelector('[data-act="go"]');
  const pick = d.querySelector('[data-act="pick"]'), zoomEl = d.querySelector('.im-le-zoom');
  const dims = () => [st.img.naturalWidth || st.img.width, st.img.naturalHeight || st.img.height];
  const syncZoom = () => { zoomEl.value = String(cropZoom(st.crop)); };
  let hint = '', raf = 0, drag = null, lastDragEnd = 0;
  const say = t => { msg.textContent = `${name}：${t}`; };
  const sync = () => {
    opts.querySelectorAll('.im-le-row').forEach(r => r.querySelectorAll('button[data-v]')
      .forEach(b => b.setAttribute('aria-pressed', String(r.dataset.key === 'crop' ? !st.crop : b.dataset.v === st[r.dataset.key]))));
    pick.setAttribute('aria-pressed', String(st.picking));
    canvas.classList.toggle('is-picking', st.picking);
    if (go) go.disabled = st.busy || (st.editing && (!st.img || (!!entry && !st.dirty && !stale)));
  };
  const render = async () => {
    if (!st.img) return null;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    const o = cleanLabelOptions(st);
    // 自動色條只看整張原圖，跟範圍無關；記下來，拖曳時不用每次重算
    const used = await labelRenderTo(canvas, st.img, { ...o, strip: o.strip || st.autoStrip, code: meta.code, gene: meta.gene, sampleMax: 1600 });
    if (!used) return null; // 有更新的一次在畫
    if (!o.strip) st.autoStrip = used.strip;
    d.querySelector('.im-le-swatch').style.background = used.strip;
    img.hidden = true; canvas.hidden = false;
    sync();
    return used;
  };
  const queueRender = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); };
  const start = async () => {
    const mark = d.querySelector('[data-act="mark"]');
    if (mark) mark.hidden = true;
    st.editing = true;
    opts.hidden = false;
    if (go) go.textContent = '套用';
    sync();
    say('載入原圖中…');
    try {
      st.img = await imLoadImage(entry ? entry.src : url);
      if (!entry && !st.forced && await imLooksLikeLabel(st.img)) {
        st.forced = true; st.editing = false; opts.hidden = true;
        if (go) go.textContent = '還是要做';
        if (mark) mark.hidden = false;
        say('這張看起來本來就是標籤圖（左下已經有 logo），再做一次會疊兩層字。按「標成標籤圖」就好；真的要重做再按「還是要做」。');
        sync();
        return;
      }
      syncZoom();
      hint = !entry ? '這是做好的樣子。可以拖曳照片、調整放大，按「套用」才會換掉原圖。'
        : stale ? '編號或英文名改過了，按「套用」換成現在的字（按儲存時也會自動換）。'
        : '官網會顯示這張標籤圖。可以拖曳照片、調整放大，也能換色條、logo 和字的顏色，改好按「套用」。';
      await render();
      say(hint);
    } catch (e) {
      say('原圖載入失敗，不能重做這張。');
    }
    sync();
  };
  const apply = async () => {
    if (st.busy || !st.img) return;
    st.busy = true; st.picking = false; if (go) go.textContent = '上傳中…'; sync();
    try {
      if (!(await render())) throw new Error('畫面還在更新，請再按一次');
      const newUrl = await imUploadLabelCanvas(canvas, meta.code);
      const idx = window._imPhotos.indexOf(url);
      if (idx < 0) throw new Error('這張照片已經不在清單裡');
      window._imPhotos[idx] = newUrl;
      imMakerChainMoved(url, newUrl, null);
      window._imPhotoLabels = window._imPhotoLabels.filter(e => e !== entry)
        .concat({ url: newUrl, src: entry ? entry.src : url, ...cleanLabelOptions(st), code: meta.code, gene: meta.gene });
      imRenderPhotos();
      d.close();
      window.showToast('✅ 標籤圖換好了，記得按儲存');
    } catch (e) {
      st.busy = false; if (go) go.textContent = '套用'; sync();
      say('上傳失敗：' + (e.message || e));
    }
  };
  d.addEventListener('click', e => {
    const b = e.target.closest('button');
    const r = b?.closest('.im-le-row');
    if (b?.dataset.act === 'pick') {
      if (st.img && !st.busy) { st.picking = !st.picking; say(st.picking ? '點照片上想要的顏色，當右邊色條。' : hint); sync(); }
      return;
    }
    if (r && b.dataset.v !== undefined) {
      if (st.busy) return;
      if (r.dataset.key === 'crop') { st.crop = null; syncZoom(); } else st[r.dataset.key] = b.dataset.v;
      st.dirty = true; render(); return;
    }
    if (b?.dataset.act === 'go') { st.editing ? apply() : start(); return; }
    if (b?.dataset.act === 'mark') {
      if (window._imPhotos.includes(url) && !labelFor(window._imPhotoLabels, url)) {
        window._imPhotoLabels.push({ url, src: '', ...cleanLabelOptions(), code: meta.code, gene: meta.gene });
        imRenderPhotos();
        window.showToast('已標成標籤圖，記得按儲存');
      }
      d.close();
      return;
    }
    if (b?.dataset.act === 'plain') {
      const idx = window._imPhotos.indexOf(url);
      if (idx >= 0 && entry) {
        window._imPhotos[idx] = entry.src;
        imMakerChainMoved(url, entry.src, entry);
        window._imPhotoLabels = window._imPhotoLabels.filter(x => x !== entry);
        imRenderPhotos();
        window.showToast('已改回原圖，記得按儲存');
      }
      d.close();
      return;
    }
    if (e.target === d && performance.now() - lastDragEnd > 300) { // 點視窗外面才關；點到視窗邊緣的留白、拖曳照片拖到外面放開都不算
      const box = d.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) d.close();
    }
  });
  // 範圍：拖曳照片移動、滑桿放大；按「從照片取色」以後，點一下照片取色
  zoomEl.addEventListener('input', () => {
    if (!st.img || st.busy) return;
    const [w, h] = dims();
    st.crop = zoomCrop(w, h, st.crop, Number(zoomEl.value));
    st.dirty = true; queueRender();
  });
  canvas.addEventListener('pointerdown', e => {
    if (!st.img || st.busy || e.button > 0) return;
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, crop: st.crop, moved: false };
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    if (st.picking) return;
    canvas.classList.add('is-dragging');
    const [w, h] = dims();
    const k = labelCropRect(w, h, drag.crop).size / (canvas.getBoundingClientRect().width || 1); // 螢幕上 1px 等於原圖幾 px
    st.crop = panCrop(w, h, drag.crop, dx * k, dy * k);
    st.dirty = true; queueRender();
  });
  const endDrag = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const click = !drag.moved;
    drag = null;
    canvas.classList.remove('is-dragging');
    if (!click) lastDragEnd = performance.now();
    if (e.type !== 'pointerup' || !click || !st.picking || st.busy) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.min(canvas.width - 1, Math.max(0, Math.floor((e.clientX - rect.left) * canvas.width / rect.width)));
    const y = Math.min(canvas.height - 1, Math.max(0, Math.floor((e.clientY - rect.top) * canvas.height / rect.height)));
    const px = canvas.getContext('2d').getImageData(x, y, 1, 1).data;
    st.strip = `rgb(${px[0]},${px[1]},${px[2]})`; st.picking = false; st.dirty = true;
    say(hint); render();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  d.addEventListener('close', () => { if (raf) cancelAnimationFrame(raf); d.remove(); }, { once: true });
  say(fixed ? '這張上傳時本來就是標籤圖，沒有原圖，所以不能換色條、logo 或字。'
    : entry ? '載入原圖中…'
    : manual ? '這張是用「生成標籤圖」做的。要改請到「編輯個體」按「點擊重新生成標籤圖」。'
    : '這張是原圖，官網會直接顯示。按「做成標籤圖」會加上右邊色條、logo、編號和英文名。');
  document.body.append(d);
  d.showModal();
  d.querySelector('button[value="close"]').focus();
  if ((entry && !fixed) || (makeNow && !manual)) start();
}
window.imMakeMainPhoto = (i) => {
  if (!(i > 0) || !window._imPhotos?.[i]) return;
  window._imPhotos.unshift(window._imPhotos.splice(i, 1)[0]);
  imRenderPhotos();
};

// 上傳親代照片
window.imUploadParentImg = async (key, input) => {
  const file = input.files[0];
  if (!file) return;
  const thumb = document.getElementById('im-'+key+'-thumb');
  if (thumb) thumb.style.opacity = '0.5';
  const url = await imUploadToCloudinary(file);
  if (url) {
    window._imParentImg[key] = url;
    if (thumb) { thumb.style.backgroundImage = `url('${url}')`; thumb.style.opacity='1'; }
  } else if (thumb) thumb.style.opacity='1';
  input.value = '';
};

window.imClearParentImg = (key) => {
  window._imParentImg[key] = '';
  const thumb = document.getElementById('im-'+key+'-thumb');
  if (thumb) thumb.style.backgroundImage = '';
};

// 共用 Cloudinary 上傳，回傳 secure_url 或 null（失敗會顯示實際錯誤）
async function imUploadToCloudinary(file) {
  const CLOUD = 'dzfnc1h7k', PRESET = 'hm_pythons';
  const fd = new FormData();
  fd.append('file', file);
  fd.append('upload_preset', PRESET);
  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD}/image/upload`, { method:'POST', body:fd });
    const data = await res.json();
    if (data.secure_url) return data.secure_url;
    // Cloudinary 回了錯誤（401/400 等）
    const msg = data?.error?.message || `HTTP ${res.status}`;
    console.error('[Cloudinary] upload failed:', data);
    window.showToast('❌ 照片上傳失敗：' + msg);
    return null;
  } catch(e) {
    console.error('[Cloudinary]', e);
    window.showToast('❌ 照片上傳失敗（網路或 CORS）：' + (e.message||e));
    return null;
  }
}

// ── FORMS ─────────────────────────────────────────
window.imOpenForm = async (section, id) => {
  // 列表頁已經把資料載進 IM；編輯時直接用記憶體資料，手機不再重新下載整個後台。
  // 只有直接開啟、快取不存在或找不到該筆時才補抓。
  const cachedRows = Array.isArray(IM[section]) ? IM[section] : [];
  const cachedRecord = id ? cachedRows.find(x=>x._id===id) : null;
  if (id && !cachedRecord) {
    if (section === 'sales') await imLoadSalesFast(true);
    else if (section === 'males' || section === 'females') await imLoadBreedersFast(true);
    else if (section === 'breeding') await imLoadBreedingFast(true);
    else await imLoadAll(true);
  } else if (!id && section === 'sales' && !IM.sales.length) {
    await imLoadSalesFast(false);
  } else if (!id && (section === 'males' || section === 'females') && !cachedRows.length) {
    await imLoadBreedersFast(false);
  } else if (!id && section === 'breeding' && !cachedRows.length) {
    await imLoadBreedingFast(false);
  } else if (!id && section !== 'sales' && !cachedRows.length) {
    await imLoadAll();
  }
  window._imEditingId = id || '';
  const isNew = !id;
  let r = {};
  if (!isNew) {
    r = (IM[section] || []).find(x=>x._id===id) || {};
  }

  // 初始化照片狀態（公/母蛇用）
  if (section === 'males' || section === 'females') {
    // T-0076：「生成標籤圖」改回原圖後，labelImageUrl 放的是原圖，不能再當成標籤圖
    window._imLabelImageUrl = r.labelSource?.plain && r.labelSource.url === r.labelImageUrl ? '' : (r.labelImageUrl || '');
    window._imPhotoLabels = Array.isArray(r.photoLabels) ? r.photoLabels.filter(e => e && typeof e.url === 'string').map(e => ({ ...e })) : [];
    // T-0076：「生成標籤圖」有存原圖的那張，照片格也當成標籤圖：可以改回原圖、重新套用；存檔時官網封面跟著換
    const madeLabel = labelSourceFor(r.labelImageUrl, r.labelSource);
    window._imMakerChain = madeLabel && !madeLabel.plain ? { start: madeLabel.url, url: madeLabel.url, plain: false, source: null } : null;
    if (window._imMakerChain && !labelFor(window._imPhotoLabels, madeLabel.url)) {
      const { url, src, strip, logo, text, crop, code, gene } = madeLabel;
      window._imPhotoLabels.push({ url, src, strip, logo, text, crop, code, gene });
    }
    window._imPhotoSex = section === 'males' ? 'M' : 'F';
    window._imPhotos = Array.isArray(r.photos) ? [...r.photos] : (r.imgUrl ? [r.imgUrl] : []);
    // 尚未另外上傳個體照片時，直接沿用已存的標籤圖作為主圖。
    if (!window._imPhotos.length && r.labelImageUrl) window._imPhotos = [r.labelImageUrl];
    window._imParentImg = { sireAImg: r.sireAImg || '', damBImg: r.damBImg || '' };
  }

  let html = '';
  if (section === 'males') {
    html = `<div class="im-modal-title">${isNew?'新增公蛇':'編輯公蛇'}</div>
    <div class="im-form-grid">
      <div class="form-group"><label class="form-label">所有人 *</label><select class="form-select" id="im-f-owner" onchange="imGenCode()">${['有剛','宣恩','Neil'].map(x=>`<option ${r.owner===x?'selected':''}>${x}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">物種 *</label><select class="form-select" id="im-f-species" onchange="imGenCode()">${['球蟒','紅尾蚺','玉米蛇','王蛇','豹紋守宮'].map(x=>`<option ${(r.species||'球蟒')===x?'selected':''}>${x}</option>`).join('')}</select></div>
      <div class="form-group im-form-full"><label class="form-label">基因/品系 *</label><input class="form-input" id="im-f-gene" value="${esc(r.gene||'')}"></div>
      <div class="form-group im-form-full"><label class="form-label">中文名稱 <span style="font-size:10px;color:var(--muted)">（由待售個體同步）</span></label><input class="form-input" value="${esc(r.nameZh||'')}" readonly style="background:#f2f0ec;color:#80766d" placeholder="尚未設定"></div>
      <div class="form-group"><label class="form-label">出生年份</label><input class="form-input" id="im-f-year" type="number" min="1900" max="2099" placeholder="例：2022" value="${esc(String(r.year || String(r.birth||'').match(/(?:19|20)\d{2}/)?.[0] || ''))}"></div>
      <div class="form-group"><label class="form-label">進貨日期</label><input class="form-input" id="im-f-arrivalDate" type="date" value="${esc((r.arrivalDate||'').toString().replace(/\//g,'-'))}" oninput="imGenCode()"></div>
      <input type="hidden" id="im-f-birth" value="${esc(r.birth||'')}">
      <div class="form-group"><label class="form-label">進貨成本 (NT$)</label><input class="form-input" id="im-f-cost" type="number" value="${r.cost||0}"></div>
      <div class="form-group"><label class="form-label">當天第幾胎 #</label><input class="form-input" id="im-f-litter" type="number" min="0" placeholder="例：1" value="${r.litter??1}" oninput="imGenCode()"></div>
      <div class="form-group"><label class="form-label">胎內序號</label><input class="form-input" id="im-f-seq" type="number" min="1" placeholder="例：1（空白=自動）" value="${r.seq||''}" oninput="imGenCode()"></div>
      <div class="form-group im-form-full">
        <label class="form-label">產品編號</label>
        <div style="display:flex;gap:8px;align-items:center">
          <input class="form-input" id="im-f-saleId" value="${esc(r.saleId||'')}" data-own-id="${r._id||''}" style="flex:1" placeholder="填入或按右側產生">
          <button type="button" class="im-btn-cancel" style="white-space:nowrap;padding:7px 14px" onclick="imGenCode(true)">⚙ 產生</button>
        </div>
        <div id="im-code-preview" style="font-size:11px;color:var(--copper);margin-top:4px"></div>
      </div>
      <div class="form-group"><label class="form-label">來源</label><input class="form-input" id="im-f-source" value="${esc(r.source||'')}"></div>
      <div class="form-group"><label class="form-label">飼養狀況</label><select class="form-select" id="im-f-status"><option ${(r.status||'安全穩定')==='安全穩定'?'selected':''}>安全穩定</option><option ${r.status==='隔離中'?'selected':''}>隔離中</option></select></div>
      <div class="form-group"><label class="form-label">解除隔離日期</label>${imIsoEndInput(r.isoEnd)}</div>
      ${imPhotosHtml()}
      <div class="form-group im-form-full"><label class="form-label">親代A</label><input class="form-input" id="im-f-sireA" value="${esc(r.sireA||'')}"></div>
      <div class="form-group im-form-full"><label class="form-label">親代B</label><input class="form-input" id="im-f-damB" value="${esc(r.damB||'')}"></div>
      ${imParentImgHtml()}
      <div class="form-group"><label class="form-label">優先配對母數</label><input class="form-input" id="im-f-pairCount" type="number" value="${r.pairCount||0}"></div>
      <div class="form-group"><label class="form-label">備注</label><input class="form-input" id="im-f-note" value="${esc(r.note||'')}"></div>
            <div class="form-group im-form-full"><label class="form-label">是否接受冷凍</label>
        <select class="form-select" id="im-f-frozen">
          <option value="" ${!r.frozen?'selected':''}>未填寫</option>
          <option value="是" ${r.frozen==='是'?'selected':''}>✅ 接受冷凍</option>
          <option value="否" ${r.frozen==='否'?'selected':''}>❌ 不接受冷凍</option>
          <option value="看心情" ${r.frozen==='看心情'?'selected':''}>😏 看心情</option>
        </select>
      </div>
      <div class="form-group im-form-full"><label class="form-label">個性 🎮</label>
        <select class="form-select" id="im-f-nature">
          <option value="">未填寫</option>
          <optgroup label="── 不影響能力值 ──">
            <option ${(r.nature||'')==='勤奮'?'selected':''}>勤奮</option>
            <option ${(r.nature||'')==='坦率'?'selected':''}>坦率</option>
            <option ${(r.nature||'')==='認真'?'selected':''}>認真</option>
            <option ${(r.nature||'')==='溫順'?'selected':''}>溫順</option>
            <option ${(r.nature||'')==='慎重'?'selected':''}>慎重</option>
          </optgroup>
          <optgroup label="── 活潑系 ──">
            <option ${(r.nature||'')==='活潑'?'selected':''}>活潑</option>
            <option ${(r.nature||'')==='爽朗'?'selected':''}>爽朗</option>
            <option ${(r.nature||'')==='天真'?'selected':''}>天真</option>
            <option ${(r.nature||'')==='浮躁'?'selected':''}>浮躁</option>
            <option ${(r.nature||'')==='頑皮'?'selected':''}>頑皮</option>
          </optgroup>
          <optgroup label="── 固執系 ──">
            <option ${(r.nature||'')==='固執'?'selected':''}>固執</option>
            <option ${(r.nature||'')==='勇敢'?'selected':''}>勇敢</option>
            <option ${(r.nature||'')==='大膽'?'selected':''}>大膽</option>
            <option ${(r.nature||'')==='樂天'?'selected':''}>樂天</option>
            <option ${(r.nature||'')==='淘氣'?'selected':''}>淘氣</option>
          </optgroup>
          <optgroup label="── 內斂系 ──">
            <option ${(r.nature||'')==='內斂'?'selected':''}>內斂</option>
            <option ${(r.nature||'')==='冷靜'?'selected':''}>冷靜</option>
            <option ${(r.nature||'')==='溫和'?'selected':''}>溫和</option>
            <option ${(r.nature||'')==='悠閒'?'selected':''}>悠閒</option>
            <option ${(r.nature||'')==='馬虎'?'selected':''}>馬虎</option>
          </optgroup>
          <optgroup label="── 害羞系 ──">
            <option ${(r.nature||'')==='害羞'?'selected':''}>害羞</option>
            <option ${(r.nature||'')==='慢吞吞'?'selected':''}>慢吞吞</option>
            <option ${(r.nature||'')==='自大'?'selected':''}>自大</option>
            <option ${(r.nature||'')==='急躁'?'selected':''}>急躁</option>
            <option ${(r.nature||'')==='膽小'?'selected':''}>膽小</option>
          </optgroup>
          <optgroup label="── 怕寂寞系 ──">
            <option ${(r.nature||'')==='怕寂寞'?'selected':''}>怕寂寞</option>
            <option ${(r.nature||'')==='開朗'?'selected':''}>開朗</option>
          </optgroup>
        </select>
      </div>
    </div>
    <div class="im-form-actions">
      <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
      <button class="submit-btn" style="width:auto;padding:8px 24px" onclick="imSave('males','${id||''}')">儲存</button>
    </div>`;
  }
  else if (section === 'females') {
    const maleGenes = [...new Set(IM.males.map(m=>m.gene))].sort();
    html = `<div class="im-modal-title">${isNew?'新增母蛇':'編輯母蛇'}</div>
    <div class="im-form-grid">
      <div class="form-group"><label class="form-label">所有人 *</label><select class="form-select" id="im-f-owner" onchange="imGenCode()">${['有剛','宣恩','Neil'].map(x=>`<option ${r.owner===x?'selected':''}>${x}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">物種 *</label><select class="form-select" id="im-f-species" onchange="imGenCode()">${['球蟒','紅尾蚺','玉米蛇','王蛇','豹紋守宮'].map(x=>`<option ${(r.species||'球蟒')===x?'selected':''}>${x}</option>`).join('')}</select></div>
      <div class="form-group im-form-full"><label class="form-label">基因/品系 *</label><input class="form-input" id="im-f-gene" value="${esc(r.gene||'')}"></div>
      <div class="form-group im-form-full"><label class="form-label">中文名稱 <span style="font-size:10px;color:var(--muted)">（由待售個體同步）</span></label><input class="form-input" value="${esc(r.nameZh||'')}" readonly style="background:#f2f0ec;color:#80766d" placeholder="尚未設定"></div>
      <div class="form-group"><label class="form-label">出生年份</label><input class="form-input" id="im-f-year" type="number" min="1900" max="2099" placeholder="例：2022" value="${esc(String(r.year || String(r.birth||'').match(/(?:19|20)\d{2}/)?.[0] || ''))}"></div>
      <div class="form-group"><label class="form-label">進貨日期</label><input class="form-input" id="im-f-arrivalDate" type="date" value="${esc((r.arrivalDate||'').toString().replace(/\//g,'-'))}" oninput="imGenCode()"></div>
      <input type="hidden" id="im-f-birth" value="${esc(r.birth||'')}">
      <div class="form-group"><label class="form-label">進貨成本 (NT$)</label><input class="form-input" id="im-f-cost" type="number" value="${r.cost||0}"></div>
      <div class="form-group"><label class="form-label">當天第幾胎 #</label><input class="form-input" id="im-f-litter" type="number" min="0" placeholder="例：1" value="${r.litter??1}" oninput="imGenCode()"></div>
      <div class="form-group"><label class="form-label">胎內序號</label><input class="form-input" id="im-f-seq" type="number" min="1" placeholder="例：1（空白=自動）" value="${r.seq||''}" oninput="imGenCode()"></div>
      <div class="form-group im-form-full">
        <label class="form-label">產品編號</label>
        <div style="display:flex;gap:8px;align-items:center">
          <input class="form-input" id="im-f-saleId" value="${esc(r.saleId||'')}" data-own-id="${r._id||''}" style="flex:1" placeholder="填入或按右側產生">
          <button type="button" class="im-btn-cancel" style="white-space:nowrap;padding:7px 14px" onclick="imGenCode(true)">⚙ 產生</button>
        </div>
        <div id="im-code-preview" style="font-size:11px;color:var(--copper);margin-top:4px"></div>
      </div>
      <div class="form-group"><label class="form-label">來源</label><input class="form-input" id="im-f-source" value="${esc(r.source||'')}"></div>
      <div class="form-group"><label class="form-label">飼養狀況</label><select class="form-select" id="im-f-status"><option ${(r.status||'安全穩定')==='安全穩定'?'selected':''}>安全穩定</option><option ${r.status==='隔離中'?'selected':''}>隔離中</option></select></div>
      <div class="form-group"><label class="form-label">解除隔離日期</label>${imIsoEndInput(r.isoEnd)}</div>
      ${imPhotosHtml()}
      <div class="form-group im-form-full"><label class="form-label">親代A</label><input class="form-input" id="im-f-sireA" value="${esc(r.sireA||'')}"></div>
      <div class="form-group im-form-full"><label class="form-label">親代B</label><input class="form-input" id="im-f-damB" value="${esc(r.damB||'')}"></div>
      ${imParentImgHtml()}
      <div class="form-group im-form-full"><label class="form-label">優先配對公蛇</label>
        <input class="form-input" id="im-f-pairPri" value="${esc(r.pairPri||'')}" list="im-male-list" placeholder="輸入或選擇">
        <datalist id="im-male-list">${maleGenes.map(g=>`<option value="${esc(g)}">`).join('')}</datalist>
      </div>
      <div class="form-group im-form-full"><label class="form-label">備用配對公蛇</label><input class="form-input" id="im-f-pairAlt" value="${esc(r.pairAlt||'')}"></div>
      <div class="form-group im-form-full"><label class="form-label">備注</label><input class="form-input" id="im-f-note" value="${esc(r.note||'')}"></div>
            <div class="form-group im-form-full"><label class="form-label">是否接受冷凍</label>
        <select class="form-select" id="im-f-frozen">
          <option value="" ${!r.frozen?'selected':''}>未填寫</option>
          <option value="是" ${r.frozen==='是'?'selected':''}>✅ 接受冷凍</option>
          <option value="否" ${r.frozen==='否'?'selected':''}>❌ 不接受冷凍</option>
          <option value="看心情" ${r.frozen==='看心情'?'selected':''}>😏 看心情</option>
        </select>
      </div>
      <div class="form-group im-form-full"><label class="form-label">個性 🎮</label>
        <select class="form-select" id="im-f-nature">
          <option value="">未填寫</option>
          <optgroup label="── 不影響能力值 ──">
            <option ${(r.nature||'')==='勤奮'?'selected':''}>勤奮</option>
            <option ${(r.nature||'')==='坦率'?'selected':''}>坦率</option>
            <option ${(r.nature||'')==='認真'?'selected':''}>認真</option>
            <option ${(r.nature||'')==='溫順'?'selected':''}>溫順</option>
            <option ${(r.nature||'')==='慎重'?'selected':''}>慎重</option>
          </optgroup>
          <optgroup label="── 活潑系 ──">
            <option ${(r.nature||'')==='活潑'?'selected':''}>活潑</option>
            <option ${(r.nature||'')==='爽朗'?'selected':''}>爽朗</option>
            <option ${(r.nature||'')==='天真'?'selected':''}>天真</option>
            <option ${(r.nature||'')==='浮躁'?'selected':''}>浮躁</option>
            <option ${(r.nature||'')==='頑皮'?'selected':''}>頑皮</option>
          </optgroup>
          <optgroup label="── 固執系 ──">
            <option ${(r.nature||'')==='固執'?'selected':''}>固執</option>
            <option ${(r.nature||'')==='勇敢'?'selected':''}>勇敢</option>
            <option ${(r.nature||'')==='大膽'?'selected':''}>大膽</option>
            <option ${(r.nature||'')==='樂天'?'selected':''}>樂天</option>
            <option ${(r.nature||'')==='淘氣'?'selected':''}>淘氣</option>
          </optgroup>
          <optgroup label="── 內斂系 ──">
            <option ${(r.nature||'')==='內斂'?'selected':''}>內斂</option>
            <option ${(r.nature||'')==='冷靜'?'selected':''}>冷靜</option>
            <option ${(r.nature||'')==='溫和'?'selected':''}>溫和</option>
            <option ${(r.nature||'')==='悠閒'?'selected':''}>悠閒</option>
            <option ${(r.nature||'')==='馬虎'?'selected':''}>馬虎</option>
          </optgroup>
          <optgroup label="── 害羞系 ──">
            <option ${(r.nature||'')==='害羞'?'selected':''}>害羞</option>
            <option ${(r.nature||'')==='慢吞吞'?'selected':''}>慢吞吞</option>
            <option ${(r.nature||'')==='自大'?'selected':''}>自大</option>
            <option ${(r.nature||'')==='急躁'?'selected':''}>急躁</option>
            <option ${(r.nature||'')==='膽小'?'selected':''}>膽小</option>
          </optgroup>
          <optgroup label="── 怕寂寞系 ──">
            <option ${(r.nature||'')==='怕寂寞'?'selected':''}>怕寂寞</option>
            <option ${(r.nature||'')==='開朗'?'selected':''}>開朗</option>
          </optgroup>
        </select>
      </div>
    </div>
    <div class="im-form-actions">
      <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
      <button class="submit-btn" style="width:auto;padding:8px 24px" onclick="imSave('females','${id||''}')">儲存</button>
    </div>`;
  }
  else if (section === 'sales') {
    const pre = window._imClearOutPrefill || {};
    window._imClearOutPrefill = null;
    if (!isNew) {} else { Object.assign(r, pre); }
    const saleMaster=imDcMasterByCode(r.saleId||'');
    const saleSex=normalizeSnakeSex(saleMaster || r);
    const dcLocked=!!saleMaster;
    const dcRO=dcLocked?'readonly style="background:#f2f0ec;color:#80766d"':'';
    const dcDIS=dcLocked?'disabled style="background:#f2f0ec;color:#80766d"':'';
    html = `<div class="im-modal-title">${isNew?'新增銷售':'編輯銷售'}</div>
    ${r.archived===true?`<div style="margin-bottom:13px;padding:10px 12px;background:#f2f0ec;border:1px solid rgba(120,110,100,.2);border-radius:7px;font-size:11px;line-height:1.65;color:var(--muted)">📁 <b>此交易已歸檔</b>。仍可更正交易資料；若要重新回到工作區，請在「已歸檔」列表按還原。</div>`:''}
    ${dcLocked?`<div style="margin-bottom:13px;padding:10px 12px;background:#f7f2e9;border:1px solid rgba(181,115,58,.25);border-radius:7px;font-size:11px;line-height:1.65;color:var(--muted)">🔒 <b style="color:var(--brown)">個體主資料由資料中心控制</b>。灰色欄位不能在銷售紀錄修改；中文名稱請到「待售個體 → 編輯」修改，會同步回銷售紀錄與資料中心。<button type="button" class="action-btn" style="margin-left:8px;padding:4px 8px" onclick="imOpenMasterRecord('${saleMaster._sourceType}','${saleMaster._sourceId}')">前往主檔修改</button></div>`:''}
    <div class="im-form-grid">
      <div class="form-group"><label class="form-label">所有人 *</label><select class="form-select" id="im-f-owner">${['有剛','宣恩','Neil'].map(x=>`<option ${r.owner===x?'selected':''}>${x}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">產品編號</label><input class="form-input" id="im-f-saleId" value="${esc(r.saleId||'')}" ${dcRO}></div>
      <div class="form-group"><label class="form-label">物種</label><select class="form-select" id="im-f-species" ${dcDIS}>${['球蟒','紅尾蚺','玉米蛇','王蛇','豹紋守宮'].map(x=>`<option ${(r.species||'球蟒')===x?'selected':''}>${x}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label" for="im-f-sex">性別</label><select class="form-select" id="im-f-sex" ${dcDIS}><option value="U" ${saleSex==='U'?'selected':''}>未知</option><option value="M" ${saleSex==='M'?'selected':''}>♂ 公</option><option value="F" ${saleSex==='F'?'selected':''}>♀ 母</option></select></div>
      <div class="form-group im-form-full"><label class="form-label">基因/品系 *</label><input class="form-input" id="im-f-gene" value="${esc(r.gene||'')}" ${dcRO}></div>
      <div class="form-group im-form-full"><label class="form-label">中文名稱 <span style="font-size:10px;color:var(--muted)">（由待售個體同步）</span></label><input class="form-input" id="im-f-nameZh" value="${esc(r.nameZh||saleMaster?.nameZh||'')}" readonly style="background:#f2f0ec;color:#80766d" placeholder="請到待售個體 → 編輯 填寫"></div>
      <div class="form-group"><label class="form-label">進貨成本 (NT$)</label><input class="form-input" id="im-f-cost" type="number" value="${r.cost||0}" oninput="imAutoFund()"></div>
      <div class="form-group"><label class="form-label" for="im-f-price">${r.salePriceCapturedAt?'成交價':'售價'} (NT$) *</label><input class="form-input" id="im-f-price" type="number" min="0" step="1" value="${r.price??''}" oninput="imAutoFund()">${r.salePriceCapturedAt?`<div style="font-size:11px;color:var(--muted);margin-top:5px">已保存成交價，結案沿用此金額。原訂價：${r.saleListPrice===null?'未設定':fmtMoney(r.saleListPrice)}</div>`:''}</div>
      <div class="form-group"><label class="form-label">公基金10% (NT$)</label><input class="form-input" id="im-f-fund" type="number" value="${r.fund||0}"></div>
      <div class="form-group"><label class="form-label">公基金繳納狀態</label><select class="form-select" id="im-f-fund-paid"><option value="unpaid" ${r.fundPaid===true?'':'selected'}>未繳納</option><option value="paid" ${r.fundPaid===true?'selected':''}>已繳納</option></select></div>
      <div class="form-group"><label class="form-label">交付狀態</label><select class="form-select" id="im-f-delivery" onchange="imAutoFundDelivery()">${['','免交付','未交付','已交付'].map(x=>`<option ${(r.delivery||'')==x?'selected':''}>${x}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">銷售狀態</label><select class="form-select" id="im-f-status">${['待售','出貨中、面交 (已收款)','到貨、結案'].map(x=>`<option ${(r.status||'待售')===x?'selected':''}>${x}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">來源</label><select class="form-select" id="im-f-source">${['品牌自繁','內部出清','外部代售'].map(x=>`<option ${(r.source||'品牌自繁')===x?'selected':''}>${x}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">銷售管道</label><input class="form-input" id="im-f-channel" value="${esc(r.channel||'')}"></div>
      <div class="form-group im-form-full"><label class="form-label">買家資訊</label><input class="form-input" id="im-f-buyer" value="${esc(r.buyer||'')}"></div>
      <div class="form-group"><label class="form-label">購買日期</label><input class="form-input" id="im-f-purchaseDate" type="date" value="${esc((r.purchaseDate||'').toString().replace(/\//g,'-'))}"></div>
      <div class="form-group"><label class="form-label">出貨日期</label><input class="form-input" id="im-f-ship" value="${esc(r.ship||'')}"></div>
      <div class="form-group"><label class="form-label">出生/進貨日期</label><input class="form-input" id="im-f-birth" value="${esc(r.birth||'')}" ${dcRO}></div>
      <div class="form-group"><label class="form-label">體重 (g) <span style="font-size:10px;color:var(--muted)">（由待售個體同步）</span></label><input class="form-input" id="im-f-weight" type="number" min="0" placeholder="由待售個體同步" value="${esc(r.weight??'')}" readonly style="background:#f2f0ec;color:#80766d"></div>
      <div class="form-group im-form-full"><label class="form-label">親代A</label><input class="form-input" id="im-f-sireA" value="${esc(r.sireA||'')}" ${dcRO}></div>
      <div class="form-group im-form-full"><label class="form-label">親代B</label><input class="form-input" id="im-f-damB" value="${esc(r.damB||'')}" ${dcRO}></div>
      <div class="form-group im-form-full"><label class="form-label">是否接受冷凍 <span style="font-size:10px;color:var(--muted)">（由待售個體同步）</span></label>
        <select class="form-select" id="im-f-frozen" disabled style="background:#f2f0ec;color:#80766d">
          <option value="" ${!r.frozen?'selected':''}>未填寫</option>
          <option value="是" ${r.frozen==='是'?'selected':''}>✅ 接受冷凍</option>
          <option value="否" ${r.frozen==='否'?'selected':''}>❌ 不接受冷凍</option>
          <option value="看心情" ${r.frozen==='看心情'?'selected':''}>😏 看心情</option>
        </select>
      </div>
            <div class="form-group im-form-full"><label class="form-label">個性 🎮</label>
        <select class="form-select" id="im-f-nature" ${dcDIS}>
          <option value="">未填寫</option>
          <optgroup label="── 不影響能力值 ──">
            <option ${(r.nature||'')==='勤奮'?'selected':''}>勤奮</option>
            <option ${(r.nature||'')==='坦率'?'selected':''}>坦率</option>
            <option ${(r.nature||'')==='認真'?'selected':''}>認真</option>
            <option ${(r.nature||'')==='溫順'?'selected':''}>溫順</option>
            <option ${(r.nature||'')==='慎重'?'selected':''}>慎重</option>
          </optgroup>
          <optgroup label="── 活潑系 ──">
            <option ${(r.nature||'')==='活潑'?'selected':''}>活潑</option>
            <option ${(r.nature||'')==='爽朗'?'selected':''}>爽朗</option>
            <option ${(r.nature||'')==='天真'?'selected':''}>天真</option>
            <option ${(r.nature||'')==='浮躁'?'selected':''}>浮躁</option>
            <option ${(r.nature||'')==='頑皮'?'selected':''}>頑皮</option>
          </optgroup>
          <optgroup label="── 固執系 ──">
            <option ${(r.nature||'')==='固執'?'selected':''}>固執</option>
            <option ${(r.nature||'')==='勇敢'?'selected':''}>勇敢</option>
            <option ${(r.nature||'')==='大膽'?'selected':''}>大膽</option>
            <option ${(r.nature||'')==='樂天'?'selected':''}>樂天</option>
            <option ${(r.nature||'')==='淘氣'?'selected':''}>淘氣</option>
          </optgroup>
          <optgroup label="── 內斂系 ──">
            <option ${(r.nature||'')==='內斂'?'selected':''}>內斂</option>
            <option ${(r.nature||'')==='冷靜'?'selected':''}>冷靜</option>
            <option ${(r.nature||'')==='溫和'?'selected':''}>溫和</option>
            <option ${(r.nature||'')==='悠閒'?'selected':''}>悠閒</option>
            <option ${(r.nature||'')==='馬虎'?'selected':''}>馬虎</option>
          </optgroup>
          <optgroup label="── 害羞系 ──">
            <option ${(r.nature||'')==='害羞'?'selected':''}>害羞</option>
            <option ${(r.nature||'')==='慢吞吞'?'selected':''}>慢吞吞</option>
            <option ${(r.nature||'')==='自大'?'selected':''}>自大</option>
            <option ${(r.nature||'')==='急躁'?'selected':''}>急躁</option>
            <option ${(r.nature||'')==='膽小'?'selected':''}>膽小</option>
          </optgroup>
          <optgroup label="── 怕寂寞系 ──">
            <option ${(r.nature||'')==='怕寂寞'?'selected':''}>怕寂寞</option>
            <option ${(r.nature||'')==='開朗'?'selected':''}>開朗</option>
          </optgroup>
        </select>
      </div>
      <!-- 跨人配種分潤 -->
      <div class="form-group im-form-full" style="background:rgba(181,115,58,0.05);border:1px solid rgba(181,115,58,0.15);border-radius:6px;padding:12px;margin-top:4px">
        <label class="form-label" style="margin-bottom:8px;display:block">🔀 跨人配種分潤設定</label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div class="form-group" style="margin:0">
            <label class="form-label">是否跨人配種</label>
            <select class="form-select" id="im-f-crossbreed" onchange="imToggleCrossbreed()">
              <option value="no" ${!r.crossbreed?'selected':''}>否（同一人）</option>
              <option value="yes" ${r.crossbreed?'selected':''}>是（分潤）</option>
            </select>
          </div>
          <div class="form-group" id="im-f-sire-owner-wrap" style="margin:0;display:${r.crossbreed?'block':'none'}">
            <label class="form-label">公蛇所有人</label>
            <select class="form-select" id="im-f-sire-owner" onchange="imCalcSplit()">
              <option value="">選擇</option>
              ${['有剛','宣恩','Neil'].map(x=>`<option ${(r.sireOwner||'')==x?'selected':''}>${x}</option>`).join('')}
            </select>
          </div>
        </div>
        <div id="im-f-split-preview" style="margin-top:10px;font-size:12px;color:var(--muted)"></div>
      </div>
    </div>
    <div class="im-form-actions">
      <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
      <button class="submit-btn" style="width:auto;padding:8px 24px" onclick="imSave('sales','${id||''}')">儲存</button>
    </div>`;
  }
  else if (section === 'breeding') {
    const animalOwners = ['有剛','宣恩','Neil'];
    const recordOwners = ['有剛','宣恩','Neil','內部合作'];
    // 依所有人分組
    const malesByOwner  = {};
    const femalesByOwner = {};
    animalOwners.forEach(o => {
      malesByOwner[o]   = IM.males.filter(m=>m.owner===o).map(m=>m.gene).sort();
      femalesByOwner[o] = IM.females.filter(f=>f.owner===o).map(f=>f.gene).sort();
    });
    const maleOwner = r.maleOwner || (r.male ? (IM.males.find(m=>m.gene===r.male)?.owner || animalOwners[0]) : animalOwners[0]);
    const femOwner  = r.femaleOwner || (r.female ? (IM.females.find(f=>f.gene===r.female)?.owner || animalOwners[0]) : animalOwners[0]);
    html = `<div class="im-modal-title">${isNew?'新增交配紀錄':'編輯交配紀錄'}</div>
    <div id="im-breed-stats" style="margin:-4px 0 18px;padding:13px 14px;border:1px solid rgba(181,115,58,.20);border-radius:7px;background:rgba(181,115,58,.055);font-size:12px;line-height:1.65;color:var(--brown)"></div>
    <div class="im-form-grid">
      <div class="form-group"><label class="form-label">所有人 *</label>
        <select class="form-select" id="im-f-owner" onchange="imBreedOwnerMode()">${recordOwners.map(x=>`<option ${(r.owner||'宣恩')===x?'selected':''}>${x}</option>`).join('')}</select>
      </div>
      <div class="form-group"><label class="form-label">日期 *</label><input class="form-input" id="im-f-date" type="date" value="${esc(imBreedDateInputValue(r.date||'') || (isNew ? todayTW() : ''))}" onchange="imUpdateBreedStats()" oninput="imUpdateBreedStats()"></div>
      <div class="form-group"><label class="form-label">公蛇所有人</label>
        <select class="form-select" id="im-f-male-owner" onchange="imBreedFilterMales()">${animalOwners.map(x=>`<option ${maleOwner===x?'selected':''}>${x}</option>`).join('')}</select>
      </div>
      <div class="form-group"><label class="form-label">公蛇基因 *</label>
        <select class="form-select" id="im-f-male" onchange="imUpdateBreedStats()">${(malesByOwner[maleOwner]||[]).map(g=>`<option ${r.male===g?'selected':''}>${esc(g)}</option>`).join('')}</select>
      </div>
      <div class="form-group"><label class="form-label">母蛇所有人</label>
        <select class="form-select" id="im-f-female-owner" onchange="imBreedFilterFemales()">${animalOwners.map(x=>`<option ${femOwner===x?'selected':''}>${x}</option>`).join('')}</select>
      </div>
      <div class="form-group"><label class="form-label">母蛇基因 *</label>
        <select class="form-select" id="im-f-female" onchange="imUpdateBreedStats()">${(femalesByOwner[femOwner]||[]).map(g=>`<option ${r.female===g?'selected':''}>${esc(g)}</option>`).join('')}</select>
      </div>
      <div class="form-group im-form-full"><label class="form-label">備注</label><input class="form-input" id="im-f-note" value="${esc(r.note||'')}"></div>
    </div>
    <div style="font-size:10px;color:var(--muted);line-height:1.6;margin-top:2px">交配守則：以每年 10 月～隔年 9 月為一個繁殖季，10 月起重新計算。母蛇每季建議 3 次即可；距上次交配未滿 30 天暫不需追加。公蛇每季最多 30 次。全年皆可新增交配紀錄。每一筆交配紀錄視為一次實際交配。</div>
    <div class="im-form-actions">
      <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
      <button class="submit-btn" style="width:auto;padding:8px 24px" onclick="imSave('breeding','${id||''}')">儲存</button>
    </div>`;
  }

  document.getElementById('im-modal-body').innerHTML = html;
  if (section === 'sales') organizeSalesForm(document.getElementById('im-modal-body'), isNew);
  document.getElementById('im-modal-overlay').classList.add('show');
  if (section === 'breeding') setTimeout(()=>{ imBreedOwnerMode(true); imUpdateBreedStats(); }, 0);

  // 渲染個體照片縮圖（公/母蛇）
  if (section === 'males' || section === 'females') {
    imRenderPhotos();
  }

  // 為產品編號設置 baseline：目前值（資料庫原值或空）視為「未手動修改」
  const saleIdInput = document.getElementById('im-f-saleId');
  if (saleIdInput) {
    saleIdInput.dataset.lastAuto = saleIdInput.value;
  }
};

// ── CROSS-BREED PROFIT SPLIT ─────────────────────
window.imToggleCrossbreed = () => {
  const isCross = document.getElementById('im-f-crossbreed')?.value === 'yes';
  const wrap = document.getElementById('im-f-sire-owner-wrap');
  if (wrap) wrap.style.display = isCross ? 'block' : 'none';
  imCalcSplit();
};

window.imCalcSplit = () => {
  const isCross = document.getElementById('im-f-crossbreed')?.value === 'yes';
  const preview = document.getElementById('im-f-split-preview');
  if (!preview) return;
  if (!isCross) { preview.innerHTML = ''; return; }

  const price = parseInt(document.getElementById('im-f-price')?.value)||0;
  const delivery = document.getElementById('im-f-delivery')?.value||'';
  const damOwner = document.getElementById('im-f-owner')?.value||'';
  const sireOwner = document.getElementById('im-f-sire-owner')?.value||'';
  if (!price || !sireOwner) { preview.innerHTML = '<span style="color:#bbb">填入售價和公蛇所有人後自動計算</span>'; return; }

  const fund = delivery === '免交付' ? 0 : Math.round(price * 0.1);
  const remaining = price - fund;
  const damAmt = Math.round(remaining * 0.7);
  const sireAmt = remaining - damAmt;

  preview.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:4px">
      <div style="background:white;border-radius:4px;padding:8px;text-align:center">
        <div style="font-size:10px;color:var(--muted)">公基金</div>
        <div style="font-weight:700;color:var(--copper)">${fmtMoney(fund)}</div>
        <div style="font-size:10px;color:var(--muted)">${delivery==='免交付'?'免交付':'10%'}</div>
      </div>
      <div style="background:white;border-radius:4px;padding:8px;text-align:center">
        <div style="font-size:10px;color:var(--muted)">母蛇方（${damOwner}）</div>
        <div style="font-weight:700;color:#b54a7f">${fmtMoney(damAmt)}</div>
        <div style="font-size:10px;color:var(--muted)">70%</div>
      </div>
      <div style="background:white;border-radius:4px;padding:8px;text-align:center">
        <div style="font-size:10px;color:var(--muted)">公蛇方（${sireOwner}）</div>
        <div style="font-weight:700;color:#4a7fb5">${fmtMoney(sireAmt)}</div>
        <div style="font-size:10px;color:var(--muted)">30%</div>
      </div>
    </div>`;
};

function calcFund(price, cost, delivery) {
  return saleFund(price, cost, delivery);
}
window.imAutoFund = () => {
  const p = parseFloat(document.getElementById('im-f-price').value)||0;
  const c = parseFloat(document.getElementById('im-f-cost').value)||0;
  const d = document.getElementById('im-f-delivery')?.value||'';
  document.getElementById('im-f-fund').value = calcFund(p, c, d);
  imCalcSplit();
};
window.imAutoFundDelivery = () => {
  const d = document.getElementById('im-f-delivery').value;
  const p = parseFloat(document.getElementById('im-f-price')?.value)||0;
  const c = parseFloat(document.getElementById('im-f-cost')?.value)||0;
  document.getElementById('im-f-fund').value = calcFund(p, c, d);
  imCalcSplit();
};

window.imSave = async (section, id) => {
  const g = elId => document.getElementById(elId);
  let data = {};
  // T-0075：編號或英文名改過，先把標籤圖上的字換成新的再存
  if ((section==='males'||section==='females') && g('im-f-gene')?.value.trim() && !(await imRefreshStaleLabels())) return;

  if (section==='males') {
    const gene = g('im-f-gene').value.trim();
    if (!gene) { window.showToast('❌ 請填寫基因/品系'); return; }
    data = { owner:g('im-f-owner').value, species:g('im-f-species').value, gene, sex:'M',
      birth:g('im-f-birth').value, year:parseInt(g('im-f-year')?.value)||'', arrivalDate:g('im-f-arrivalDate')?.value||'', litter:parseInt(g('im-f-litter')?.value)||1, seq:parseInt(g('im-f-seq')?.value)||1,
      cost:parseInt(g('im-f-cost').value)||0,
      saleId:g('im-f-saleId').value,
      source:g('im-f-source').value, status:g('im-f-status').value,
      isoEnd:g('im-f-isoEnd').value, sireA:g('im-f-sireA').value, damB:g('im-f-damB').value,
      pairCount:parseInt(g('im-f-pairCount').value)||0, note:g('im-f-note').value,
      frozen:g('im-f-frozen')?.value||'',
      nature:g('im-f-nature')?.value||'',
      photos:[...(window._imPhotos||[])], imgUrl:(window._imPhotos||[])[0]||'', photoLabels:keepLabelsFor(window._imPhotos, window._imPhotoLabels), ...imMakerLabelPatch(),
      sireAImg:window._imParentImg?.sireAImg||'', damBImg:window._imParentImg?.damBImg||'' };
  }
  else if (section==='females') {
    const gene = g('im-f-gene').value.trim();
    if (!gene) { window.showToast('❌ 請填寫基因/品系'); return; }
    data = { owner:g('im-f-owner').value, species:g('im-f-species').value, gene, sex:'F',
      birth:g('im-f-birth').value, year:parseInt(g('im-f-year')?.value)||'', arrivalDate:g('im-f-arrivalDate')?.value||'', litter:parseInt(g('im-f-litter')?.value)||1, seq:parseInt(g('im-f-seq')?.value)||1,
      cost:parseInt(g('im-f-cost').value)||0,
      saleId:g('im-f-saleId').value,
      source:g('im-f-source').value, status:g('im-f-status').value,
      isoEnd:g('im-f-isoEnd').value, sireA:g('im-f-sireA')?.value||'', damB:g('im-f-damB')?.value||'',
      pairPri:g('im-f-pairPri')?.value||'', pairAlt:g('im-f-pairAlt')?.value||'', note:g('im-f-note')?.value||'',
      frozen:g('im-f-frozen')?.value||'',
      nature:g('im-f-nature')?.value||'',
      photos:[...(window._imPhotos||[])], imgUrl:(window._imPhotos||[])[0]||'', photoLabels:keepLabelsFor(window._imPhotos, window._imPhotoLabels), ...imMakerLabelPatch(),
      sireAImg:window._imParentImg?.sireAImg||'', damBImg:window._imParentImg?.damBImg||'' };
  }
  else if (section==='sales') {
    const gene = g('im-f-gene').value.trim();
    if (!gene) { window.showToast('❌ 請填寫基因/品系'); return; }
    const delivery = g('im-f-delivery').value;
    const price = saleMoney(g('im-f-price').value);
    if (price === null) { window.showToast('❌ 請填寫有效售價（整數元，可填0）'); return; }
    const cost = parseInt(g('im-f-cost').value)||0;
    data = { owner:g('im-f-owner').value, saleId:g('im-f-saleId').value,
      species:g('im-f-species').value, gene, nameZh:g('im-f-nameZh')?.value.trim()||'', sex:g('im-f-sex').value,
      birth:g('im-f-birth').value, cost,
      weight:g('im-f-weight')?.value||'',
      price, fund: delivery==='免交付'?0:parseInt(g('im-f-fund').value)||0,
      fundPaid: g('im-f-fund-paid')?.value==='paid',
      source:g('im-f-source').value, status:g('im-f-status').value,
      channel:g('im-f-channel').value, buyer:g('im-f-buyer').value,
      purchaseDate:g('im-f-purchaseDate')?.value||'',
      ship:g('im-f-ship').value, delivery, sireA:g('im-f-sireA').value, damB:g('im-f-damB').value,
      frozen:g('im-f-frozen')?.value||'',
      nature:g('im-f-nature')?.value||'',
      crossbreed: g('im-f-crossbreed')?.value==='yes',
      sireOwner: g('im-f-crossbreed')?.value==='yes' ? (g('im-f-sire-owner')?.value||'') : '',
    };
  }
  else if (section==='breeding') {
    const male=g('im-f-male').value.trim(), female=g('im-f-female').value.trim(), date=g('im-f-date').value.trim();
    const maleOwner=g('im-f-male-owner')?.value||'', femaleOwner=g('im-f-female-owner')?.value||'';
    if (!male||!female||!date) { window.showToast('❌ 請填寫日期、公蛇和母蛇'); return; }
    const season = imBreedSeasonKey(date);
    const maleCount = imBreedCountFor('male', male, maleOwner, season, id||'');
    if (!id && maleCount >= 30) {
      window.showToast('❌ 此公蛇本繁殖季已達 30 次交配上限');
      return;
    }
    data = {
      owner:g('im-f-owner').value, maleOwner, femaleOwner, male, female, date, note:g('im-f-note').value,
    };
  }

  try {
    const col = COL[section];
    console.log('[imSave] section:', section, 'id:', id, 'col:', col, 'data:', data);
    let savedId=id||'';
    if (section==='sales' && id) {
      delete data.nameZh;
      delete data.weight;
      delete data.frozen;
    }
    if (id) {
      if (section === 'sales') data = await saveSalesEdit({ sdk: inventorySDK, db: db2, id, data, expectedPrice: saleMoney(g('im-f-price').defaultValue) });
      else await updateDoc(doc(db2, col, id), data);
    } else {
      const ref = await addDoc(collection(db2, col), {...data, createdAt: serverTimestamp()});
      savedId=ref.id;
    }

    // 已有銷售紀錄的個體：名稱／體重／冷凍只能從待售端管理。
    // 送出的表單雖是唯讀值，但不能在此把較新的後端資料蓋回舊值。
    // (在 updateDoc 之前會移除受保護欄位；此註解保留作流程提醒。)
    // 銷售結案：個體立即進資料中心封存庫；交易則等公基金已繳／免繳後歸檔。
    if(section==='sales' && data.status==='到貨、結案'){
      const saleForArchive={...data,_id:savedId};
      await imMarkIndividualSoldArchive(saleForArchive);
      await imArchiveSaleCaseIfSettled(saleForArchive);
    }

    // 公／母主檔是個體資料的唯一編輯來源：改完同步到同編號銷售快照與官網鏡像。
    if(section==='males'||section==='females'){
      await imDcSyncSalesFromMaster({...data,_id:savedId,_sourceType:section,_sourceId:savedId,inBreederList:true});
    }

    if(section==='sales') await imLoadSalesFast(true);
    else if(section==='males'||section==='females') await imLoadSalesFast(true);
    else if(section==='breeding') await imLoadBreedingFast(true);
    else await imLoadAll(true);

    // 銷售紀錄永遠有一份「隱藏中的官網鏡像」；是否顯示只是狀態，不再是另外新增一筆資料的工作流程。
    if(section==='sales'){
      const saved=IM.sales.find(x=>x._id===savedId);
      if(saved) await imSyncWebsiteProjectionForSale(saved,{createIfMissing:true});
      await imLoadSalesFast(true);
      // 銷售新增／編輯後直接刷新「所有個體」使用的 snakes 快取，
      // 不需要等使用者重新整理整個網頁。
      await loadSnakes(true);
    }

    // T-0077：交配紀錄不會同步到官網，提示照實說
    window.showToast(section==='breeding' ? '✅ 交配紀錄已存好' : '✅ 儲存成功！資料中心、官網鏡像與所有個體已同步');
    imCloseModal();
    imRenderTable(section);
    if(document.getElementById('page-im-data-center')?.classList.contains('active') && typeof imRenderDataCenter==='function') imRenderDataCenter();
    if(document.getElementById('page-im-dashboard')?.classList.contains('active')) imRenderDashboard();
  } catch(e) {
    console.error('[imSave] error:', e);
    window.showToast('❌ 儲存失敗：' + e.code + ' / ' + e.message);
  }
};

// ── FOOD FORMS ────────────────────────────────────
window.imOpenFoodForm = (owner, id) => {
  const r = id ? IM.foodRows.find(x=>x._id===id) : {};
  const isNew = !id;
  const ownerOpts = ['宣恩','有剛','Neil'];
  const sharedLocked = !!id && (r?.owner || owner) !== FOOD_MASTER_OWNER;
  document.getElementById('im-modal-body').innerHTML = `<div class="im-modal-title">${isNew?'新增鼠種規格':(sharedLocked?'調整個人用量／庫存':'編輯鼠種規格')}</div>
  ${sharedLocked?`<div style="margin-bottom:12px;padding:9px 11px;background:#f7f1e7;border:1px solid rgba(181,115,58,.2);border-radius:6px;font-size:11px;color:var(--muted);">🔗 品項、規格、重量、每包隻數與價格由「宣恩」主表同步；這裡只調整你自己的每週用量與庫存。</div>`:''}
  <div class="im-form-grid">
    ${isNew?`<div class="form-group"><label class="form-label">所有人 *</label><select class="form-select" id="im-f-food-owner">${ownerOpts.map(x=>`<option ${x===owner?'selected':''}>${x}</option>`).join('')}</select></div>`:''}
    <div class="form-group"><label class="form-label">種類</label><select class="form-select" id="im-f-food-type" ${sharedLocked?'disabled':''}><option ${(r?.type||'小白鼠')==='小白鼠'?'selected':''}>小白鼠</option><option ${r?.type==='大白鼠'?'selected':''}>大白鼠</option><option ${r?.type==='其他'?'selected':''}>其他</option></select></div>
    <div class="form-group"><label class="form-label">規格名稱 *</label><input class="form-input" id="im-f-food-size" value="${esc(r?.size||'')}" ${sharedLocked?'readonly':''}></div>
    <div class="form-group"><label class="form-label">重量範圍(g)</label><input class="form-input" id="im-f-food-grams" value="${esc(r?.grams||'')}" ${sharedLocked?'readonly':''}></div>
    <div class="form-group"><label class="form-label">每包隻數</label><div class="im-stepper"><button type="button" ${sharedLocked?'disabled':''} onclick="imStep('im-f-food-perPkg',-1,1)">−</button><input class="form-input" id="im-f-food-perPkg" type="number" min="1" value="${r?.perPkg||10}" ${sharedLocked?'readonly':''}><button type="button" ${sharedLocked?'disabled':''} onclick="imStep('im-f-food-perPkg',1,1)">＋</button></div></div>
    <div class="form-group"><label class="form-label">每週用量(包)</label><div class="im-stepper"><button type="button" onclick="imStep('im-f-food-weeklyUse',-0.5,0,0.5)">−</button><input class="form-input" id="im-f-food-weeklyUse" type="number" step="0.5" min="0" value="${r?.weeklyUse||0}"><button type="button" onclick="imStep('im-f-food-weeklyUse',0.5,0,0.5)">＋</button></div></div>
    <div class="form-group"><label class="form-label">目前庫存(包)</label><div class="im-stepper"><button type="button" onclick="imStep('im-f-food-stock',-1,0)">−</button><input class="form-input" id="im-f-food-stock" type="number" min="0" value="${r?.stock||0}"><button type="button" onclick="imStep('im-f-food-stock',1,0)">＋</button></div></div>
    <div class="form-group"><label class="form-label">單包金額(NT$)</label><div class="im-stepper"><button type="button" ${sharedLocked?'disabled':''} onclick="imStep('im-f-food-price',-10,0)">−</button><input class="form-input" id="im-f-food-price" type="number" min="0" value="${r?.price||0}" ${sharedLocked?'readonly':''}><button type="button" ${sharedLocked?'disabled':''} onclick="imStep('im-f-food-price',10,0)">＋</button></div></div>
  </div>
  <div class="im-form-actions">
    <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
    <button class="submit-btn" style="width:auto;padding:8px 24px" onclick="imSaveFoodRow('${owner||''}','${id||''}')">儲存</button>
  </div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};

window.imSaveFoodRow = async (owner, id) => {
  const g = x => document.getElementById(x);
  const ownerVal = owner || g('im-f-food-owner')?.value || FOOD_MASTER_OWNER;
  const existing = id ? IM.foodRows.find(x=>x._id===id) : null;
  const oldKey = existing ? imFoodSpecKey(existing) : '';

  let data = {
    owner: ownerVal,
    type: g('im-f-food-type').value,
    size: g('im-f-food-size').value,
    grams: g('im-f-food-grams').value,
    perPkg: parseInt(g('im-f-food-perPkg').value)||10,
    weeklyUse: parseFloat(g('im-f-food-weeklyUse').value)||0,
    stock: parseInt(g('im-f-food-stock').value)||0,
    price: parseInt(g('im-f-food-price').value)||0,
  };

  // 後兩組的共用品項欄位永遠以宣恩主表為準，只保留自己的用量 / 庫存。
  if (ownerVal !== FOOD_MASTER_OWNER && existing) {
    const master = IM.foodRows.find(r =>
      r.owner === FOOD_MASTER_OWNER && imFoodSpecKey(r) === imFoodSpecKey(existing)
    );
    if (master) {
      data = {
        ...data,
        ...imFoodSharedData(master),
        weeklyUse: parseFloat(g('im-f-food-weeklyUse').value)||0,
        stock: parseInt(g('im-f-food-stock').value)||0,
        owner: ownerVal
      };
    }
  }

  try {
    let savedRow;
    if (id) {
      await updateDoc(doc(db2, COL.foodRows, id), data);
      const idx = IM.foodRows.findIndex(x=>x._id===id);
      if (idx>-1) {
        IM.foodRows[idx] = {...IM.foodRows[idx], ...data};
        savedRow = IM.foodRows[idx];
      }
    } else {
      if (ownerVal !== FOOD_MASTER_OWNER) {
        showToast('ℹ️ 新品項請在宣恩那一組新增，後兩組會自動建立');
        return;
      }
      const ref = await addDoc(collection(db2, COL.foodRows), {...data, createdAt: serverTimestamp()});
      savedRow = {_id: ref.id, ...data};
      IM.foodRows.push(savedRow);
    }

    if (savedRow && savedRow.owner === FOOD_MASTER_OWNER) {
      await imPropagateFoodSharedFields(savedRow, oldKey);
    }

    window.showToast(savedRow?.owner === FOOD_MASTER_OWNER ? '✅ 已儲存，品項與價格已同步另外兩組' : '✅ 個人用量／庫存已儲存');
    imCloseModal();
    imRenderFood();
  } catch(e) { window.showToast('❌ 儲存失敗：'+e.message); }
};

window.imOpenFoodParams = (owner) => {
  const p = IM.foodParams[owner] || {保險庫存週:4,多叫數量週:3,冰箱容量:30,盤點日期:''};
  document.getElementById('im-modal-body').innerHTML = `<div class="im-modal-title">${owner} — 庫存參數</div>
  <div class="im-form-grid">
    <div class="form-group"><label class="form-label">保險庫存(週)</label><input class="form-input" id="im-fp-safe" type="number" value="${p.保險庫存週}"></div>
    <div class="form-group"><label class="form-label">多叫數量(週)</label><input class="form-input" id="im-fp-extra" type="number" value="${p.多叫數量週}"></div>
    <div class="form-group"><label class="form-label">冰箱容量(包)</label><input class="form-input" id="im-fp-fridge" type="number" value="${p.冰箱容量}"></div>
    <div class="form-group"><label class="form-label">盤點日期</label><input class="form-input" id="im-fp-date" value="${p.盤點日期||''}"></div>
  </div>
  <div class="im-form-actions">
    <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
    <button class="submit-btn" style="width:auto;padding:8px 24px" onclick="imSaveFoodParams('${owner}')">儲存</button>
  </div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};

window.imSaveFoodParams = async (owner) => {
  const g = x => document.getElementById(x);
  const data = { 保險庫存週:parseInt(g('im-fp-safe').value)||4, 多叫數量週:parseInt(g('im-fp-extra').value)||3, 冰箱容量:parseInt(g('im-fp-fridge').value)||30, 盤點日期:g('im-fp-date').value };
  try {
    // 庫存參數與舊公基金支出共用文件，保留不屬於這份表單的欄位。
    await setDoc(doc(db2, COL.foodParams, owner), data, { merge: true });
    IM.foodParams[owner] = { ...IM.foodParams[owner], ...data };
    window.showToast('✅ 儲存成功！');
    imCloseModal();
    imRenderFood();
  } catch(e) { window.showToast('❌ 儲存失敗：'+e.message); }
};

// ── PHOTO LABEL GENERATOR ────────────────────────
const LABEL_LOGO_GRAY = new URL('./label-logo-gray.png', import.meta.url).href; // T-0074：圖檔拆出去，開後台不用先下載
const LABEL_LOGO_BLACK = new URL('./label-logo-black.png', import.meta.url).href; // T-0074：圖檔拆出去，開後台不用先下載
const LABEL_LOGO_WHITE = new URL('./label-logo-white.png', import.meta.url).href; // T-0074：圖檔拆出去，開後台不用先下載
const HM_LOGO_SRC = LABEL_LOGO_GRAY;

// 待售頁獨立載入，銷售快取可能是空的：點標籤圖才查單筆。
// 純官網個體無銷售案件時也能建立標籤圖，但不會憑空建立銷售案件。
let IM_LABEL_STANDALONE = null;
window.imResolveLabelTarget = async ({saleDocId='',code='',siteId='',morph='',sex=''}) => {
  code=String(code||'').trim();
  const id=String(saleDocId||'').trim();
  let sale=id?(IM.sales||[]).find(x=>String(x._id)===id):null;
  if(!sale && id){
    const snap=await getDoc(doc(db2,COL.sales,id));
    if(snap.exists()) sale={_id:snap.id,...snap.data()};
  }
  if(!sale && code){
    sale=(IM.sales||[]).find(x=>String(x.saleId||'').trim().toLowerCase()===code.toLowerCase());
    if(!sale){
      const snap=await getDocs(query(collection(db2,COL.sales),where('saleId','==',code)));
      if(!snap.empty){const d=snap.docs[0];sale={_id:d.id,...d.data()};}
    }
  }
  if(sale){
    const idx=(IM.sales||[]).findIndex(x=>String(x._id)===String(sale._id));
    if(idx<0) IM.sales.push(sale); else IM.sales[idx]={...IM.sales[idx],...sale};
    IM_LABEL_STANDALONE=null;
    return sale;
  }
  if(!siteId) return null;
  IM_LABEL_STANDALONE={_id:'site:'+String(siteId),_siteId:String(siteId),
    saleId:code||String(siteId),gene:String(morph||''),sex:String(sex||'U'),labelImageUrl:''};
  return IM_LABEL_STANDALONE;
};

window.imOpenPhotoLabel = async (id) => {
  let r=(IM.sales||[]).find(x=>String(x._id)===String(id));
  if(!r && IM_LABEL_STANDALONE && IM_LABEL_STANDALONE._id===id) r=IM_LABEL_STANDALONE;
  if(!r && id && !String(id).startsWith('site:')){
    const snap=await getDoc(doc(db2,COL.sales,id));
    if(snap.exists()){
      r={_id:snap.id,...snap.data()};
      IM.sales.push(r);
    }
  }
  if(!r){
    window.showToast('❌ 找不到此個體的標籤圖資料，請重新開啟編輯');
    return false;
  }
  _labelImg=null;
  _labelStripColor=null;
  const labelSex = { M:'Male', F:'Female', U:'Unknown' }[normalizeSnakeSex(r)];
  const _lc = imLabelCurrent(r); // T-0076：現在的標籤圖有沒有存原圖
  _labelSrc = { file: null, url: '' }; _labelLoadToken++;
  document.getElementById('im-modal-body').innerHTML = `
    <div class="im-modal-title">🎨 生成標籤圖</div>
    <p style="font-size:12px;color:var(--muted);margin-bottom:10px">
      上傳蛇的原始照片，或直接用手機正方形拍照，系統會自動取色並合成編號、基因標籤。完成後可直接存進資料中心，不必先下載再上傳。
    </p>
    ${(imDcMasterByCode(r.saleId||'')?.labelImageUrl || r.labelImageUrl)?`
      <div style="display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:9px 10px;background:#f8f5f0;border:1px solid rgba(181,115,58,.18);border-radius:7px;margin-bottom:12px">
        <img src="${esc(imDcMasterByCode(r.saleId||'')?.labelImageUrl || r.labelImageUrl)}" style="width:58px;height:58px;object-fit:cover;border-radius:5px">
        <div style="flex:1;min-width:150px"><div style="font-size:11px;font-weight:700;color:var(--brown)">${_lc.source?.plain ? '✅ 官網現在用原圖（沒有標籤）' : '✅ 資料中心已有標籤圖'}</div><div style="font-size:10px;color:var(--muted);margin-top:3px">${_lc.source ? '原圖有存：已經幫你載入下面，可以直接調整再按「覆蓋資料中心」。' : '重新產生後按「覆蓋資料中心」即可更新；官網鏡像也會自動使用最新版。'}</div></div>
        <div style="display:flex;gap:6px;flex:none;margin-left:auto">
          <a class="action-btn" href="${esc(imDcMasterByCode(r.saleId||'')?.labelImageUrl || r.labelImageUrl)}" target="_blank" style="white-space:nowrap;text-decoration:none">查看</a>${_lc.source && !_lc.source.plain ? `<button type="button" class="action-btn" style="white-space:nowrap" onclick="labelRevertToOriginal('${r._id}','${esc(r.saleId||'')}')">改回原圖</button>` : ''}
        </div>
      </div>`:''}
    <div style="background:var(--cream);border:2px dashed rgba(181,115,58,0.3);border-radius:8px;padding:24px;text-align:center;cursor:pointer;margin-bottom:10px" onclick="document.getElementById('label-img-input').click()">
      <div id="label-upload-placeholder">
        <div style="font-size:28px;margin-bottom:6px">📷</div>
        <div style="font-size:13px;color:var(--muted)">點擊選擇照片</div>
        <div style="font-size:11px;color:#bbb;margin-top:4px">JPG / PNG</div>
      </div>
      <img id="label-preview" style="max-width:100%;max-height:200px;border-radius:4px;display:none">
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
      <button type="button" class="action-btn" style="flex:1;min-width:150px" onclick="document.getElementById('label-img-input').click()">🖼️ 從相簿選擇</button>
      <button type="button" class="action-btn" style="flex:1;min-width:150px" onclick="labelOpenCamera('${esc(r.saleId||'')}','${esc(r.gene||'')}','${labelSex}')">📷 直接拍照</button>
    </div>
    <input type="file" id="label-img-input" accept="image/*" style="display:none" onchange="labelLoadImage(this,'${esc(r.saleId||'')}','${esc(r.gene||'')}','${labelSex}')">
    <input type="file" id="label-img-camera-input" accept="image/*" capture="environment" style="display:none" onchange="labelLoadImage(this,'${esc(r.saleId||'')}','${esc(r.gene||'')}','${labelSex}')">
    <div id="label-camera-overlay" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.82);z-index:3000;align-items:center;justify-content:center;padding:18px">
      <div style="width:min(92vw,520px);background:#111;border-radius:18px;padding:14px;box-shadow:0 18px 50px rgba(0,0,0,.35)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;color:#fff">
          <div style="font-size:18px;font-weight:800">正方形拍照</div>
          <button type="button" onclick="labelCloseCamera()" style="background:rgba(255,255,255,.12);border:none;color:#fff;width:34px;height:34px;border-radius:50%;font-size:20px;cursor:pointer">×</button>
        </div>
        <div style="color:rgba(255,255,255,.78);font-size:12px;line-height:1.6;margin-bottom:10px">會以正方形畫面拍攝並直接做成標籤圖；若裝置支援，也可調整曝光。</div>
        <div style="position:relative;width:100%;aspect-ratio:1/1;background:#000;border-radius:16px;overflow:hidden">
          <video id="label-camera-video" playsinline autoplay muted style="width:100%;height:100%;object-fit:cover"></video>
          <div style="position:absolute;inset:0;border:2px solid rgba(255,255,255,.65);border-radius:16px;box-shadow:0 0 0 9999px rgba(0,0,0,.08) inset;pointer-events:none"></div>
        </div>
        <div id="label-camera-exposure-wrap" style="display:none;margin-top:12px">
          <div style="display:flex;justify-content:space-between;align-items:center;color:#fff;font-size:12px;margin-bottom:6px">
            <span>曝光</span><span id="label-camera-exposure-value">0</span>
          </div>
          <input type="range" id="label-camera-exposure" min="-2" max="2" step="0.1" value="0" oninput="labelUpdateExposure(this.value)" style="width:100%">
        </div>
        <div id="label-camera-exposure-note" style="display:none;margin-top:10px;color:rgba(255,255,255,.6);font-size:11px">此裝置瀏覽器不支援手動曝光，請直接調整拍攝角度或光線。</div>
        <div style="display:flex;gap:10px;margin-top:14px">
          <button type="button" class="action-btn" style="flex:1;background:#fff;color:#222;border:none" onclick="labelCloseCamera()">取消</button>
          <button type="button" class="submit-btn" style="flex:1;width:auto;padding:12px 16px" onclick="labelCaptureCamera()">使用照片</button>
        </div>
      </div>
    </div>

    <div class="form-row" style="margin-bottom:12px">
      <div class="form-group">
        <label class="form-label">產品編號</label>
        <input class="form-input" id="label-code" value="${esc(r.saleId||'')}" oninput="labelRedraw()">
      </div>
      <div class="form-group">
        <label class="form-label">基因品系</label>
        <input class="form-input" id="label-gene" value="${esc(r.gene||'')} ${labelSex}" oninput="labelRedraw()">
      </div>
    </div>

    <div class="form-group" style="margin-bottom:14px">
      <label class="form-label">Logo 樣式</label>
      <div style="display:flex;gap:12px;margin-top:6px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="radio" name="label-logo" value="auto" checked onchange="labelRedraw()">
          自動
        </label>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="radio" name="label-logo" value="black" onchange="labelRedraw()">
          <img id="label-logo-black-img" src="" style="width:32px;height:32px;border-radius:50%;background:#fff;object-fit:contain">
          黑色
        </label>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="radio" name="label-logo" value="white" onchange="labelRedraw()">
          <img id="label-logo-white-img" src="" style="width:32px;height:32px;border-radius:50%;background:#333;object-fit:contain">
          白色
        </label>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="radio" name="label-logo" value="gray" onchange="labelRedraw()">
          <img id="label-logo-gray-img" src="" style="width:32px;height:32px;border-radius:50%;background:#555;object-fit:contain">
          灰色
        </label>
      </div>
    </div>

    <div class="form-group" style="margin-bottom:14px">
      <label class="form-label">文字顏色</label>
      <div style="display:flex;gap:12px;margin-top:6px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px">
          <input type="radio" name="label-text" value="auto" checked onchange="labelRedraw()">
          自動偵測
        </label>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px">
          <input type="radio" name="label-text" value="white" onchange="labelRedraw()">
          <span style="display:inline-block;width:16px;height:16px;background:#fff;border:1px solid #ccc;border-radius:3px"></span>白色
        </label>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px">
          <input type="radio" name="label-text" value="black" onchange="labelRedraw()">
          <span style="display:inline-block;width:16px;height:16px;background:#111;border-radius:3px"></span>黑色
        </label>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px">
          <input type="radio" name="label-text" value="gray" onchange="labelRedraw()">
          <span style="display:inline-block;width:16px;height:16px;background:#888;border-radius:3px"></span>灰色
        </label>
      </div>
    </div>

    <div style="margin-bottom:14px">
      <label class="form-label" style="margin-bottom:6px;display:block">預覽 <span id="label-pick-hint" style="font-size:11px;color:#B5733A;font-weight:400">（點擊照片取色→右邊色條）</span></label>
      <canvas id="label-canvas" style="width:100%;border-radius:6px;display:none;border:1px solid rgba(181,115,58,0.15);cursor:crosshair" onclick="labelPickColor(event)" title="點擊取色"></canvas>
      <div id="label-canvas-placeholder" style="background:#f5f5f5;border-radius:6px;padding:32px;text-align:center;color:#bbb;font-size:12px">上傳照片後顯示預覽</div>
    </div>

    <div class="im-form-actions" style="flex-wrap:wrap">
      <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
      <button class="action-btn" style="padding:8px 16px" id="label-download-btn" onclick="labelDownload('${esc(r.saleId||'')}')">⬇ 下載</button>
      <button class="submit-btn" style="width:auto;padding:8px 18px;background:#8b4ab5;border:none" id="label-save-center-btn" onclick="labelSaveToDataCenter('${r._id}','${esc(r.saleId||'')}')">${(imDcMasterByCode(r.saleId||'')?.labelImageUrl || r.labelImageUrl)?'♻️ 覆蓋資料中心':'💾 存到資料中心'}</button>
    </div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
  // 填入三個 logo 圖片
  const _gi = document.getElementById('label-logo-gray-img');
  const _bi = document.getElementById('label-logo-black-img');
  const _wi = document.getElementById('label-logo-white-img');
  if (_gi) _gi.src = LABEL_LOGO_GRAY;
  if (_bi) _bi.src = LABEL_LOGO_BLACK;
  if (_wi) _wi.src = LABEL_LOGO_WHITE;
  if (_lc.source) labelLoadStoredSource(_lc.source); // T-0076：原圖有存就直接載入，不用再找照片
  return true;
};

let _labelStripColor = null; // 手動取色，null = 自動
// T-0076：「生成標籤圖」也把原圖一起存（跟照片格的新標籤圖一樣），之後可以直接重做或改回原圖。
let _labelSrc = { file: null, url: '' }; // 這次用的原圖：剛選的檔案（存檔時上傳）或已存的原圖網址
let _labelLoadToken = 0;
function imLabelCurrent(r) {
  const master = imDcMasterByCode(r?.saleId || '');
  const url = master?.labelImageUrl || r?.labelImageUrl || '';
  return { url, source: labelSourceFor(url, master?.labelImageUrl ? master.labelSource : r?.labelSource) };
}
async function labelLoadStoredSource(source) {
  const token = ++_labelLoadToken;
  const note = document.getElementById('label-pick-hint');
  try {
    const img = await imLoadImage(source.src);
    if (token !== _labelLoadToken || !document.getElementById('label-canvas')) return; // 已經換了照片或關了視窗
    _labelImg = img;
    _labelSrc = { file: null, url: source.src };
    _labelStripColor = source.strip || null;
    const pick = (name, v) => { const el = document.querySelector(`input[name="${name}"][value="${v}"]`); if (el) el.checked = true; };
    pick('label-logo', source.logo || 'auto');
    pick('label-text', source.text || 'auto');
    const preview = document.getElementById('label-preview');
    if (preview) { preview.src = source.src; preview.style.display = 'block'; }
    const ph = document.getElementById('label-upload-placeholder');
    if (ph) ph.style.display = 'none';
    if (note) note.textContent = source.strip ? '（已載入上次的原圖和色條；點照片可以重新取色）' : '（已載入上次的原圖；點照片可以取色→右邊色條）';
    labelDraw(img, document.getElementById('label-code').value, document.getElementById('label-gene').value);
  } catch (e) {
    console.warn('[label] 原圖載入失敗', e);
    if (token === _labelLoadToken && note) note.textContent = '（上次的原圖載入失敗，請重新選照片）';
  }
}

window.labelPickColor = (e) => {
  const canvas = document.getElementById('label-canvas');
  if (!canvas || canvas.style.display === 'none') return;
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const x = Math.floor((e.clientX - rect.left) * scaleX);
  const y = Math.floor((e.clientY - rect.top) * scaleY);
  const ctx = canvas.getContext('2d');
  const px = ctx.getImageData(x, y, 1, 1).data;
  _labelStripColor = `rgb(${px[0]},${px[1]},${px[2]})`;
  const hint = document.getElementById('label-pick-hint');
  if (hint) hint.innerHTML = `（已取色 <span style="display:inline-block;width:12px;height:12px;border-radius:2px;background:${_labelStripColor};border:1px solid #ccc;vertical-align:middle"></span> 再點換色）`;
  if (_labelImg) labelRedraw();
};

let _labelImg = null;
let _labelCameraStream = null;
let _labelCameraTrack = null;
let _labelCameraMeta = { code:'', gene:'', sex:'' };

window.labelLoadFile = (file, code, gene, sex) => {
  if (!file) return;
  _labelSrc = { file, url: '' }; _labelLoadToken++; // 換新照片：存檔時原圖也上傳
  _labelCameraMeta = { code, gene, sex };
  _labelStripColor = null; // 重置手動取色
  const hint = document.getElementById('label-pick-hint');
  if (hint) hint.innerHTML = '（點擊照片取色→右邊色條）';
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      _labelImg = img;
      document.getElementById('label-preview').src = e.target.result;
      document.getElementById('label-preview').style.display = 'block';
      document.getElementById('label-upload-placeholder').style.display = 'none';
      labelDraw(img,
        document.getElementById('label-code').value,
        document.getElementById('label-gene').value
      );
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
};

window.labelLoadImage = (input, code, gene, sex) => {
  const file = input.files && input.files[0];
  if (!file) return;
  labelLoadFile(file, code, gene, sex);
  input.value = '';
};

window.labelOpenCamera = async (code, gene, sex) => {
  const overlay = document.getElementById('label-camera-overlay');
  const video = document.getElementById('label-camera-video');
  const wrap = document.getElementById('label-camera-exposure-wrap');
  const note = document.getElementById('label-camera-exposure-note');
  const slider = document.getElementById('label-camera-exposure');
  const valueEl = document.getElementById('label-camera-exposure-value');
  if (!overlay || !video) return;
  _labelCameraMeta = { code, gene, sex };
  overlay.style.display = 'flex';
  wrap.style.display = 'none';
  note.style.display = 'none';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1600 },
        height: { ideal: 1600 },
        aspectRatio: { ideal: 1 }
      }
    });
    _labelCameraStream = stream;
    _labelCameraTrack = stream.getVideoTracks()[0] || null;
    video.srcObject = stream;
    await video.play().catch(() => {});
    if (_labelCameraTrack && typeof _labelCameraTrack.getCapabilities === 'function') {
      const caps = _labelCameraTrack.getCapabilities();
      const exp = caps?.exposureCompensation;
      if (exp) {
        const min = Number(exp.min ?? -2);
        const max = Number(exp.max ?? 2);
        const step = Number(exp.step ?? 0.1);
        slider.min = String(min);
        slider.max = String(max);
        slider.step = String(step);
        slider.value = '0';
        valueEl.textContent = '0';
        wrap.style.display = 'block';
      } else {
        note.style.display = 'block';
      }
    } else {
      note.style.display = 'block';
    }
  } catch (err) {
    console.error('[labelOpenCamera]', err);
    overlay.style.display = 'none';
    showToast('❌ 無法開啟相機，請確認相機權限或改用相簿選擇');
  }
};

window.labelUpdateExposure = async (value) => {
  const valueEl = document.getElementById('label-camera-exposure-value');
  if (valueEl) valueEl.textContent = String(value);
  if (!_labelCameraTrack || typeof _labelCameraTrack.applyConstraints !== 'function') return;
  try {
    await _labelCameraTrack.applyConstraints({ advanced: [{ exposureCompensation: Number(value) }] });
  } catch (err) {
    console.warn('[labelUpdateExposure]', err);
  }
};

window.labelCloseCamera = () => {
  const overlay = document.getElementById('label-camera-overlay');
  const video = document.getElementById('label-camera-video');
  if (_labelCameraStream) {
    _labelCameraStream.getTracks().forEach(t => t.stop());
  }
  _labelCameraStream = null;
  _labelCameraTrack = null;
  if (video) video.srcObject = null;
  if (overlay) overlay.style.display = 'none';
};

window.labelCaptureCamera = () => {
  const video = document.getElementById('label-camera-video');
  if (!video || !video.videoWidth || !video.videoHeight) {
    showToast('❌ 相機尚未準備完成');
    return;
  }
  const side = Math.min(video.videoWidth, video.videoHeight);
  const sx = Math.max(0, Math.floor((video.videoWidth - side) / 2));
  const sy = Math.max(0, Math.floor((video.videoHeight - side) / 2));
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, sx, sy, side, side, 0, 0, side, side);
  canvas.toBlob(blob => {
    if (!blob) {
      showToast('❌ 拍照失敗，請再試一次');
      return;
    }
    const file = new File([blob], `label-${Date.now()}.jpg`, { type: 'image/jpeg' });
    labelLoadFile(file, _labelCameraMeta.code, _labelCameraMeta.gene, _labelCameraMeta.sex);
    labelCloseCamera();
  }, 'image/jpeg', 0.95);
};

window.labelRedraw = () => {
  if (!_labelImg) return;
  labelDraw(_labelImg,
    document.getElementById('label-code').value,
    document.getElementById('label-gene').value
  );
};

// T-0075：標籤圖的畫法抽成 labelRenderTo，「生成標籤圖」和照片自動做標籤圖共用，兩邊樣子一模一樣。
const LABEL_LOGO_URLS = { black: LABEL_LOGO_BLACK, white: LABEL_LOGO_WHITE, gray: LABEL_LOGO_GRAY };
const _labelLogoImgs = {};
function labelLogoImage(kind) {
  const src = LABEL_LOGO_URLS[kind] || LABEL_LOGO_GRAY;
  return _labelLogoImgs[src] ||= new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => { delete _labelLogoImgs[src]; reject(new Error('logo 載入失敗')); };
    im.src = src;
  });
}

function labelTextColorsFor(ctx, SIZE, v) {
  if (v === 'white') return { main: 'rgba(255,255,255,0.95)', sub: 'rgba(220,220,220,0.85)' };
  if (v === 'black') return { main: 'rgba(20,10,5,0.92)', sub: 'rgba(50,35,15,0.80)' };
  if (v === 'gray')  return { main: 'rgba(140,140,140,0.95)', sub: 'rgba(120,120,120,0.85)' };
  // auto: detect brightness of text area
  const REF = 1200;
  const LY = Math.round(SIZE * (1057/REF));
  const LS = Math.round(SIZE * (221/REF));
  const TX = Math.round(SIZE * (170/REF));
  const TY = LY + Math.round(LS * 0.52);
  const region = ctx.getImageData(TX, TY - 20, Math.min(700, SIZE - TX), 40);
  let sum = 0;
  for (let i=0; i<region.data.length; i+=4) sum += (region.data[i]+region.data[i+1]+region.data[i+2])/3;
  const brightness = sum / (region.data.length/4);
  return brightness < 140
    ? { main: 'rgba(210,210,210,0.95)', sub: 'rgba(170,170,170,0.85)' }
    : { main: 'rgba(20,10,5,0.92)',     sub: 'rgba(50,35,15,0.80)' };
}

// 色條自動取色：「生成標籤圖」照舊用整張原圖；自動做標籤圖時先縮到 sampleMax 再取，手機上比較快
function labelAutoStrip(img, sampleMax = Infinity) {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
  const k = Math.min(1, sampleMax / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
  const sc = document.createElement('canvas');
  sc.width = w; sc.height = h;
  const sCtx = sc.getContext('2d', { willReadFrequently: true });
  sCtx.drawImage(img, 0, 0, w, h);
  return getSnakeBodyColor(sCtx, w, h);
}

function labelAreaBrightness(ctx, x, y, w, h) {
  const d = ctx.getImageData(x, y, w, h).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i+1] + d[i+2]) / 3;
  return sum / (d.length / 4);
}

// 畫一張標籤圖：正方形照片（預設從下面裁，可以調）＋右邊色條＋左下 logo＋編號＋英文名
async function labelRenderTo(canvas, img, { code = '', gene = '', strip = '', logo = 'gray', text = 'auto', sampleMax = Infinity, crop = null } = {}) {
  const seq = canvas._labelSeq = (canvas._labelSeq || 0) + 1;
  const SIZE = 1200;
  const REF = 1280;
  const STRIP_W = Math.round(SIZE * (47/REF));
  const STRIP_X = SIZE - STRIP_W;
  const LX = Math.round(SIZE * (10/REF));
  const LY = Math.round(SIZE * (1057/REF));
  const LS = Math.round(SIZE * (221/REF));
  const TX = LX + LS + Math.round(SIZE * 0.012);
  const TY = LY + Math.round(LS * 0.52);
  const FONT_SIZE = Math.round(SIZE * 0.026);

  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');

  // 1. Draw snake photo（正方形：沒調過就左右置中、從下面裁，跟以前一樣；有調過就照調的範圍）
  const srcW = img.naturalWidth || img.width, srcH = img.naturalHeight || img.height;
  const src = labelCropRect(srcW, srcH, crop);
  ctx.drawImage(img, src.x, src.y, src.size, src.size, 0, 0, SIZE, SIZE);

  // 2–3. Color strip（手動取色優先，否則自動）
  const stripColor = strip || labelAutoStrip(img, sampleMax);
  ctx.fillStyle = stripColor;
  ctx.fillRect(STRIP_X, 0, STRIP_W, SIZE);

  // 4. Logo（自動：logo 那一塊偏暗用灰色，偏亮用黑色）
  const kind = logo === 'auto' ? autoLogoFor(labelAreaBrightness(ctx, LX, LY, LS, LS)) : (LABEL_LOGO_URLS[logo] ? logo : 'gray');
  const logoImg = await labelLogoImage(kind);
  if (canvas._labelSeq !== seq) return null; // 已經有新的一次在畫
  if (kind === 'black' || kind === 'white') {
    // 黑色和白色直接畫
    ctx.drawImage(logoImg, LX, LY, LS, LS);
  } else {
    // 灰色：alpha 全設 255 確保清晰
    const lc = document.createElement('canvas');
    lc.width = LS; lc.height = LS;
    const lCtx = lc.getContext('2d');
    lCtx.drawImage(logoImg, 0, 0, LS, LS);
    const logoData = lCtx.getImageData(0, 0, LS, LS);
    const d = logoData.data;
    for (let i = 0; i < d.length; i += 4) d[i+3] = d[i+3] > 10 ? 255 : 0;
    lCtx.putImageData(logoData, 0, 0);
    ctx.drawImage(lc, LX, LY, LS, LS);
  }

  // 5. Text
  const colors = labelTextColorsFor(ctx, SIZE, text);
  ctx.font = `bold ${FONT_SIZE}px "Courier New", monospace`;
  ctx.fillStyle = colors.main;
  ctx.fillText(code, TX, TY);
  ctx.font = `${Math.round(FONT_SIZE*0.85)}px Arial, sans-serif`;
  ctx.fillStyle = colors.sub;
  ctx.fillText(gene, TX, TY + Math.round(FONT_SIZE * 1.2));
  return { strip: stripColor, logo: kind, text };
}

function labelDraw(img, code, gene) {
  const canvas = document.getElementById('label-canvas');
  const placeholder = document.getElementById('label-canvas-placeholder');
  canvas.style.display = 'block';
  if (placeholder) placeholder.style.display = 'none';
  labelRenderTo(canvas, img, {
    code, gene, strip: _labelStripColor || '',
    logo: document.querySelector('input[name="label-logo"]:checked')?.value || 'auto',
    text: document.querySelector('input[name="label-text"]:checked')?.value || 'auto',
  }).catch(e => { console.error('[labelDraw]', e); window.showToast('❌ 標籤圖畫不出來：' + (e.message || e)); });
}

function getSnakeBodyColor(ctx, w, h) {
  const samples = [];
  const step = 8;
  for (let y=0; y<h; y+=step) {
    for (let x=0; x<w; x+=step) {
      const px = ctx.getImageData(x, y, 1, 1).data;
      const r=px[0], g=px[1], b=px[2];
      const brightness = (r+g+b)/3;
      if (brightness < 50 || brightness > 220) continue;
      const mx=Math.max(r,g,b), mn=Math.min(r,g,b);
      const sat = mx===0 ? 0 : (mx-mn)/mx;
      if (sat > 0.1) samples.push([r,g,b,sat]);
    }
  }
  if (!samples.length) return '#8B6914';
  let wr=0,wg=0,wb=0,ws=0;
  for (const [r,g,b,s] of samples) { wr+=r*s; wg+=g*s; wb+=b*s; ws+=s; }
  return `rgb(${Math.round(wr/ws)},${Math.round(wg/ws)},${Math.round(wb/ws)})`;
}

function getDominantColor(ctx, w, h) {
  // 從圖片正中間取樣（中心 30% 範圍）
  const samples = [];
  const cx = w / 2, cy = h / 2;
  const range = Math.min(w, h) * 0.15; // 中心15%半徑
  const cols = 8, rows = 8;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = Math.floor(cx - range + (range * 2 * c / (cols - 1)));
      const y = Math.floor(cy - range + (range * 2 * r / (rows - 1)));
      const px = ctx.getImageData(Math.max(0,Math.min(w-1,x)), Math.max(0,Math.min(h-1,y)), 1, 1).data;
      const brightness = (px[0] + px[1] + px[2]) / 3;
      if (brightness > 30 && brightness < 240) {
        samples.push([px[0], px[1], px[2]]);
      }
    }
  }
  if (!samples.length) return '#B5733A';
  const avg = samples.reduce((a,b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]], [0,0,0]);
  const r = Math.round(avg[0]/samples.length);
  const g = Math.round(avg[1]/samples.length);
  const b = Math.round(avg[2]/samples.length);
  return `rgb(${r},${g},${b})`;
}

function wrapText(ctx, text, x, y, maxW, lineH) {
  const words = text.split(' ');
  let line = '';
  let lineCount = 0;
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, y + lineCount * lineH);
      line = word;
      lineCount++;
      if (lineCount >= 2) break; // max 2 lines
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, x, y + lineCount * lineH);
}

window.labelDownload = (code) => {
  const canvas = document.getElementById('label-canvas');
  if (!canvas || canvas.style.display === 'none') {
    window.showToast('❌ 請先上傳照片');
    return;
  }
  const link = document.createElement('a');
  link.download = `${code||'hm_pythons'}_labeled.jpg`;
  link.href = canvas.toDataURL('image/jpeg', 0.92);
  link.click();
};

window.labelSaveToDataCenter = async (saleDocId, code) => {
  const canvas = document.getElementById('label-canvas');
  if (!canvas || canvas.style.display === 'none') {
    window.showToast('❌ 請先上傳照片並產生標籤圖');
    return;
  }
  const btn=document.getElementById('label-save-center-btn');
  const oldText=btn?.textContent||'';
  try {
    if(btn){btn.disabled=true;btn.textContent='上傳中…';}
    const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('無法產生圖片')),'image/jpeg',0.92));
    const safeCode=String(code||'hm_pythons').replace(/[^0-9A-Za-z_-]+/g,'_');
    const file=new File([blob],`${safeCode}_labeled.jpg`,{type:'image/jpeg'});
    // T-0076：原圖也一起存（剛選的照片才上傳；用上次存的原圖重做就沿用），跟照片格的新標籤圖一樣
    const keepSrc=!String(saleDocId||'').startsWith('site:')||!!imDcMasterByCode(code||''); // 官網個體是公開資料，原圖只存在後台
    const srcFile=keepSrc?_labelSrc.file:null;
    const [url,src]=await Promise.all([
      imUploadToCloudinary(file),
      srcFile?imUploadToCloudinary(srcFile).catch(e=>{console.warn('[label] 原圖上傳失敗',e);return '';}):Promise.resolve(keepSrc?_labelSrc.url||'':''),
    ]);
    if(!url) throw new Error('Cloudinary 上傳失敗');
    if(srcFile&&src) _labelSrc={file:null,url:src};
    const source=src?{url,src,...cleanLabelOptions({
      strip:_labelStripColor||'',
      logo:document.querySelector('input[name="label-logo"]:checked')?.value||'auto',
      text:document.querySelector('input[name="label-text"]:checked')?.value||'auto',
    }),code:document.getElementById('label-code')?.value||'',gene:document.getElementById('label-gene')?.value||''}:null;
    const where=await labelPersist(saleDocId,code,url,source);
    window.showToast((where.standalone&&!where.master?'✅ 標籤圖已存到個體照片':'✅ 標籤圖已存到資料中心並同步個體照片')
      +(source&&where.keptSource?'；原圖也存好了，之後可以重做或改回原圖':(srcFile&&!src?'；⚠️ 原圖沒存到，之後不能改回原圖':'')));
    imCloseModal();
  } catch(e) {
    console.error('[labelSaveToDataCenter]',e);
    window.showToast('❌ 儲存標籤圖失敗：'+(e.message||e));
    if(btn){btn.disabled=false;btn.textContent=oldText||'💾 存到資料中心';}
  }
};

// T-0076：改回原圖——官網和資料中心改用沒有標籤的原圖；原圖和設定留著，之後打開「生成標籤圖」會自動載入
window.labelRevertToOriginal = async (saleDocId, code) => {
  const r=(IM.sales||[]).find(x=>String(x._id)===String(saleDocId))
    || (IM_LABEL_STANDALONE&&IM_LABEL_STANDALONE._id===saleDocId?IM_LABEL_STANDALONE:null);
  const cur=r?imLabelCurrent(r):{source:null};
  if(!cur.source?.src||cur.source.plain){window.showToast('❌ 這張標籤圖沒有存原圖，不能改回');return;}
  if(!await askConfirm('官網和資料中心改用原圖（不加標籤）嗎？\n之後要再做標籤圖，打開「生成標籤圖」原圖會自動載入。',{ok:'改回原圖',cancel:'先不要'}))return;
  try{
    await labelPersist(saleDocId,code,cur.source.src,{...cur.source,url:cur.source.src,plain:true});
    window.showToast('✅ 已改回原圖，官網會顯示沒有標籤的照片');
    imCloseModal();
  }catch(e){
    console.error('[labelRevertToOriginal]',e);
    window.showToast('❌ 改回原圖失敗：'+(e.message||e));
  }
};

// 把標籤圖（或改回的原圖）存到銷售紀錄／官網個體、種蛇主檔，並同步官網
async function labelPersist(saleDocId,code,url,source){
  const stamp=serverTimestamp();
  const standalone=String(saleDocId||'').startsWith('site:');
  if(standalone){
    const siteId=String(saleDocId).slice(5);
    if(!siteId) throw new Error('找不到官網個體 ID');
    // 官網個體是公開資料：原圖只存在後台，這裡不寫 labelSource
    await updateDoc(doc(db2,COL.site,siteId),{
      imgUrl:url,labelImageUrl:url,labelUpdatedAt:stamp,updatedAt:serverTimestamp()
    });
  }else{
    // 銷售紀錄才是資料中心的案件來源，不新增重複案件。
    await updateDoc(doc(db2,COL.sales,saleDocId),{labelImageUrl:url,labelSource:source,labelUpdatedAt:stamp});
  }

  // 種蛇主檔若存在也更新；在官網鏡像生成前先更新記憶體，避免舊圖優先蓋掉新圖。
  const master=await imResolveBreederMasterByCode(code||'');
  if(master && (master._sourceType==='males'||master._sourceType==='females')){
    const ref=doc(db2,COL[master._sourceType],master._sourceId);
    // T-0076：舊的標籤圖已經放進主檔照片格（設為主圖）的話一起換掉，官網相簿才不會留著舊的
    const moved=await inventorySDK.runTransaction(db2,async tx=>{
      const cur=(await tx.get(ref)).data()||{};
      const prev=String(cur.labelImageUrl||'');
      const photos=Array.isArray(cur.photos)?cur.photos:[];
      const patch={labelImageUrl:url,labelSource:source,labelUpdatedAt:serverTimestamp()};
      if(prev&&prev!==url&&photos.includes(prev)){
        const next=[...new Set(photos.map(p=>p===prev?url:p))];
        const labels=(Array.isArray(cur.photoLabels)?cur.photoLabels:[]).filter(e=>e&&e.url!==prev);
        if(source&&!source.plain){
          const {url:u,src,strip,logo,text,crop,code:c,gene}=source;
          labels.push({url:u,src,strip,logo,text,crop,code:c,gene});
        }
        Object.assign(patch,{photos:next,imgUrl:next[0]||'',photoLabels:keepLabelsFor(next,labels)});
      }
      tx.update(ref,patch);
      return patch.photos?{photos:patch.photos,imgUrl:patch.imgUrl,photoLabels:patch.photoLabels}:null;
    });
    Object.assign(master,{labelImageUrl:url,labelSource:source},moved||{});
    // 公／母蛇表單用的是另一份記憶體資料，也一起更新，馬上打開表單才不會看到舊的
    const own=(IM[master._sourceType]||[]).find(x=>String(x._id)===String(master._sourceId));
    if(own&&own!==master) Object.assign(own,{labelImageUrl:url,labelSource:source},moved||{});
  }
  const sale=!standalone?(IM.sales||[]).find(x=>String(x._id)===String(saleDocId)):null;
  if(sale){
    sale.labelImageUrl=url;
    sale.labelSource=source;
    await imSyncWebsiteProjectionForSale({...sale},{createIfMissing:false});
  }
  (IM.animals||[]).forEach(a=>{
    if((saleDocId && a._sourceType==='sales'&&String(a._sourceId)===String(saleDocId)) ||
       (code&&imDcCodeOf(a).toLowerCase()===String(code).toLowerCase())){a.labelImageUrl=url;a.labelSource=source;}
  });
  if(document.getElementById('page-im-data-center')?.classList.contains('active')) imRenderDataCenter();
  if(document.getElementById('page-im-sales')?.classList.contains('active')) imRenderTable('sales');
  window._imLabelImageUrl=source?.plain?'':url;
  if (window._editLabelGeneratorContext && String(window._editLabelGeneratorContext.saleDocId||'') === String(saleDocId||'') && typeof window.imApplyGeneratedLabelToEdit === 'function') {
    try {
      window.imApplyGeneratedLabelToEdit(url, { saleDocId, code });
    } catch (syncErr) {
      console.warn('[labelSaveToDataCenter] edit modal sync failed', syncErr);
    }
  }
  const masterSaved=!!(master && (master._sourceType==='males'||master._sourceType==='females'));
  return { standalone, master: masterSaved, keptSource: !!source && (!standalone || masterSaved) };
}


// ── DATA CENTER DEPENDENT SYNC ───────────────────
function imDcIdentityPatch(master){
  return {
    species:master.species||'', gene:master.gene||'', sex:master.sex||'U', birth:master.birth||'',
    sireA:master.sireA||'', damB:master.damB||'', nature:master.nature||''
  };
}
async function imDcSyncSalesFromMaster(master){
  const code=imDcCodeOf(master);
  if(!code)return 0;
  // T-0075：官網鏡像是從快取找主檔照片；先換成剛存的照片，鏡像才不會拿到舊的
  const cached=imDcMasterByCode(code);
  if(cached&&Array.isArray(master.photos)) Object.assign(cached,{photos:[...master.photos],imgUrl:master.imgUrl||'',
    ...(Array.isArray(master.photoLabels)?{photoLabels:master.photoLabels.map(e=>({...e}))}:{}),
    ...(typeof master.labelImageUrl==='string'?{labelImageUrl:master.labelImageUrl,labelSource:master.labelSource||null}:{})});
  const snap=await getDocs(query(collection(db2,COL.sales),where('saleId','==',code)));
  let count=0;
  for(const d of snap.docs){
    const patch=imDcIdentityPatch(master);
    await updateDoc(doc(db2,COL.sales,d.id),patch);
    const merged={_id:d.id,...d.data(),...patch};
    await imSyncWebsiteProjectionForSale(merged,{createIfMissing:false});
    count++;
  }
  return count;
}
function imPublicBasePrice(r){
  const n=Number(r?.saleListPrice ?? r?.price)||0;
  return n>0?`NT$${n.toLocaleString('en-US')}`:'洽詢';
}
async function imWebsiteDocsForSale(id){
  const snap=await getDocs(query(collection(db2,COL.site),where('imSaleId','==',id)));
  return snap.docs.map(d=>({_id:d.id,...d.data()}));
}
function imBuildWebsiteProjection(r,existing={},settings={}){
  const speciesKey=(typeof SPECIES_MAP_PUSH!=='undefined'&&SPECIES_MAP_PUSH[r.species])||'ball_python';
  const basePrice=imPublicBasePrice(r);
  const oldBase=existing.price||'';
  let special=settings.specialPrice!==undefined?settings.specialPrice:(existing.specialPrice||basePrice);
  if(!existing.specialPrice || existing.specialPrice===oldBase) special=basePrice;
  const visible=settings.visible!==undefined?settings.visible:(existing.publicVisible!==false&&existing.status!=='ready'&&!!existing.status);
  const publicStatus=settings.status||(existing.status==='ready'?existing.publicStatus:existing.status)||'ready';
  const sex=normalizeSnakeSex(r);
  const sexEn={ M:' Male', F:' Female', U:'' }[sex];
  const sexSuffixZh={ M:'（公）', F:'（母）', U:'' };
  const fallbackNameZh=(r.gene||'')+sexSuffixZh[sex];
  const existingName=String(existing.nameZh||'').trim();
  const previousSex=normalizeSnakeSex(existing);
  const previousFallbackName=(existing.morph||'')+sexSuffixZh[previousSex];
  const keepExistingName=sex===previousSex || existingName!==previousFallbackName;
  const nameZh=String(r.nameZh||'').trim() || (keepExistingName ? existingName : '') || fallbackNameZh;
  const master=imDcMasterByCode(r.saleId||'');
  const img=(master?.labelImageUrl || r.labelImageUrl || master?.imgUrl || (Array.isArray(master?.photos)&&master.photos[0]) || existing.imgUrl || '');
  // T-0075：官網詳細頁的多張照片；主圖（通常是標籤圖）排第一張
  const gallery=[...new Set([img,...(Array.isArray(master?.photos)?master.photos:[]),...(Array.isArray(r.photos)?r.photos:[])]
    .filter(u=>typeof u==='string'&&/^https:\/\//.test(u)))].slice(0,MAX_PHOTOS+1);
  return {
    code:r.saleId||'', morph:r.gene||'', species:speciesKey,
    nameZh, nameEn:(r.gene||'')+sexEn,
    tags:(r.gene||'').split(' ').filter(t=>t.length>1&&t.length<30),
    price:basePrice, specialPrice:special,
    status:(publicStatus==='ready'||!visible)?'ready':publicStatus, publicVisible:publicStatus==='ready'?false:!!visible, publicStatus,
    auctionUrl:settings.auctionUrl!==undefined?settings.auctionUrl:(existing.auctionUrl||''),
    auctionEnd:settings.auctionEnd!==undefined?settings.auctionEnd:(existing.auctionEnd||''),
    auctionDescription:settings.auctionDescription!==undefined?settings.auctionDescription:(existing.auctionDescription||''),
    imgUrl:img, photos:gallery,
    year:String(r.birth||'').match(/(?:19|20)\d{2}/)?.[0]||'', birth:r.birth||'',
    frozen:r.frozen||'', weight:r.weight||'', sire:r.sireA||'', dam:r.damB||'', nature:r.nature||'', sex,
    showOnSota:existing.showOnSota===true, sotaDescription:existing.sotaDescription||'',
    fromIM:true, dataCenterManaged:true, imSaleId:r._id, updatedAt:serverTimestamp()
  };
}
async function imSyncWebsiteProjectionForSale(r,{createIfMissing=false,settings={},expectedState}={}){
  if(!r?._id)return null;
  const docs=await imWebsiteDocsForSale(r._id);
  // 使用者若從「所有個體」永久刪除鏡像，就不要在銷售儲存／批次同步時自動重建。
  if(r.siteSuppressed===true && settings.forceRestore!==true){
    for(const d of docs) await deleteDoc(doc(db2,COL.site,d._id));
    return null;
  }
  if(!docs.length&&!createIfMissing)return null;
  if(docs.length){
    const main=docs[0];
    if (settings.status === 'sold' && main.status !== 'sold') {
      const latestSale=await getDoc(doc(db2,COL.sales,r._id));
      if(!latestSale.exists())throw new Error('銷售紀錄已不存在，未同步官網');
      const payload=imBuildWebsiteProjection({...r,...latestSale.data()},main,settings);
      const saved = await window.saveCatalogChange(main._id, payload, expectedState);
      if (!saved) throw new Error('已取消成交確認，狀態未變更');
    } else await syncWebsiteProjection({sdk:inventorySDK,db:db2,snakeId:main._id,saleId:r._id,source:r,buildProjection:imBuildWebsiteProjection,settings,expectedState});
    // 若舊流程曾重複推送，額外鏡像一律隱藏，避免前台重複顯示。
    for(const extra of docs.slice(1)){
      await updateDoc(doc(db2,COL.site,extra._id),{publicVisible:false,updatedAt:serverTimestamp()});
    }
    return main._id;
  }
  const stableId=`im_sale_${String(r._id).replace(/[^0-9A-Za-z_-]/g,'_')}`;
  if (settings.status === 'sold') throw new Error('請先儲存官網個體，再確認成交價並切換已售出');
  await syncWebsiteProjection({sdk:inventorySDK,db:db2,snakeId:stableId,saleId:r._id,source:r,buildProjection:imBuildWebsiteProjection,settings,expectedState,createIfMissing:true});
  return stableId;
}
window.imSyncAllWebsiteMirrors=async()=>{
  if(!await askConfirm(`會把目前 ${IM.sales.length} 筆銷售紀錄建立／更新成官網鏡像。尚未公開的個體會保持「隱藏」，不會突然出現在前台。確定？`))return;
  try{
    await imLoadSalesFast(false);
    let done=0;
    for(const r of IM.sales){
      await imSyncWebsiteProjectionForSale(r,{createIfMissing:true});
      done++;
    }
    await imLoadSalesFast(true);
    await loadSnakes(true);
    imRenderTable('sales');
    window.showToast(`✅ 已同步 ${done} 筆官網鏡像；所有個體已立即更新`);
  }catch(e){console.error(e);window.showToast('❌ 官網鏡像同步失敗：'+e.message);}
};

// ── PUSH TO WEBSITE ──────────────────────────────
const SPECIES_MAP_PUSH = {
  '球蟒':'ball_python', '紅尾蚺':'boa', '玉米蛇':'corn_snake',
  '王蛇':'king_snake', '豹紋守宮':'leopard_gecko'
};

let pushExpectedState;
window.imPushToSite = async (id) => {
  const r=IM.sales.find(x=>x._id===id);
  if(!r)return;
  const docs=await imWebsiteDocsForSale(id);
  const existing=docs[0]||{};
  pushExpectedState=websiteStateToken(docs[0]);
  const visible=!!(existing._id && existing.publicVisible!==false && existing.status!=='ready');
  const pstatus=(existing.status==='ready'?existing.publicStatus:existing.status)||'ready';
  const special=existing.specialPrice||imPublicBasePrice(r);
  document.getElementById('im-modal-body').innerHTML=`
    <div class="im-modal-title">🌐 官網顯示設定</div>
    <div style="margin-bottom:14px;padding:10px 12px;background:#f7f2e9;border:1px solid rgba(181,115,58,.22);border-radius:7px;font-size:11px;line-height:1.7;color:var(--muted)">
      🔒 <b style="color:var(--brown)">${esc(r.gene||'')}</b> 的編號、基因、公母、出生、親代、體重與售價會從資料中心／銷售紀錄自動同步。這裡只控制公開狀態與展示設定。
    </div>
    <div class="im-form-grid">
      <div class="form-group"><label class="form-label">公開狀態</label><select class="form-select" id="push-status" onchange="imPushStatusChanged()"><option value="ready" ${pstatus==='ready'?'selected':''}>⏳ 準備上架</option><option value="sale" ${pstatus==='sale'?'selected':''}>待售中</option><option value="reserved" ${pstatus==='reserved'?'selected':''}>保留中</option><option value="auction" ${pstatus==='auction'?'selected':''}>競標中</option><option value="sold" ${pstatus==='sold'?'selected':''}>已售出</option></select><div style="font-size:9px;color:var(--muted);margin-top:5px">準備上架＝先存資料、不公開顯示。</div></div>
      <div class="form-group"><label class="form-label">官網顯示</label><select class="form-select" id="push-visible" ${pstatus==='ready'?'disabled':''}><option value="hidden" ${(pstatus==='ready'||!visible)?'selected':''}>🔒 隱藏</option><option value="visible" ${(pstatus!=='ready'&&visible)?'selected':''}>🟢 顯示</option></select></div>
      <div class="form-group"><label class="form-label">同步售價</label><input class="form-input" value="${esc(imPublicBasePrice(r))}" readonly style="background:#f2f0ec;color:#80766d"></div>
      <div class="form-group"><label class="form-label">特價（展示專用）</label><input class="form-input" id="push-special-price" value="${esc(special)}" placeholder="例如 NT$1,800"></div>
      <div class="form-group im-form-full"><label class="form-label">競標連結</label><input class="form-input" id="push-auction-url" value="${esc(existing.auctionUrl||'')}" placeholder="未填預設：https://www.auc-tion.com/users/e0pgQhNyizaq9SrTgFSSe4AFDCm1"></div>
      <div class="form-group im-form-full"><label class="form-label">結標時間（台灣時間；未填或超過 7 天不出現在官網競標區）</label><input class="form-input" id="push-auction-end" type="datetime-local" value="${esc(existing.auctionEnd||'')}"></div>
      <div class="form-group im-form-full"><label class="form-label">競標敘述（僅後台使用，可複製）</label><textarea class="form-input" id="push-auction-description" rows="4" style="resize:vertical;min-height:98px">${esc(existing.auctionDescription||'')}</textarea><button type="button" class="action-btn" style="margin-top:8px" onclick="auctionCopyText(document.getElementById('push-auction-description').value)">📋 複製敘述</button></div>
    </div>
    <div class="im-form-actions"><button class="im-btn-cancel" onclick="imCloseModal()">取消</button><button class="submit-btn" style="width:auto;padding:8px 24px" onclick="imDoPush('${id}')">儲存官網設定</button></div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};

window.imPushStatusChanged=()=>{
  const status=document.getElementById('push-status');
  const visible=document.getElementById('push-visible');
  if(!status||!visible)return;
  if(status.value==='ready'){
    visible.value='hidden';
    visible.disabled=true;
  }else{
    visible.disabled=false;
    // 從準備上架切到正式公開狀態時，預設直接顯示。
    if(visible.value==='hidden') visible.value='visible';
  }
};

window.imDoPush = async (id) => {
  const r=IM.sales.find(x=>x._id===id);
  if(!r)return;
  try{
    const settings={
      status:document.getElementById('push-status').value,
      visible:document.getElementById('push-status').value==='ready'?false:document.getElementById('push-visible').value==='visible',
      specialPrice:document.getElementById('push-special-price').value.trim()||imPublicBasePrice(r),
      auctionUrl:document.getElementById('push-auction-url').value.trim(),
      auctionEnd:document.getElementById('push-auction-end').value||'',
      auctionDescription:document.getElementById('push-auction-description').value.trim()
    };
    if(r.siteSuppressed===true){
      await updateDoc(doc(db2,COL.sales,id),{siteSuppressed:false,updatedAt:serverTimestamp()});
      r.siteSuppressed=false;
    }
    await imSyncWebsiteProjectionForSale(r,{createIfMissing:true,settings:{...settings,forceRestore:true},expectedState:pushExpectedState});
    if(typeof loadSnakes==='function')await loadSnakes(true);
    await imLoadSalesFast(true);
    imRenderTable('sales');
    imCloseModal();
    window.showToast(settings.status==='ready'?'✅ 已設為準備上架：資料已保存，但不會出現在官網':settings.visible?'✅ 官網已顯示，個體資料會持續自動同步':'✅ 官網已隱藏，資料仍保留並持續同步');
  }catch(e){console.error(e);window.showToast('❌ 官網設定儲存失敗：'+e.message);}
};


// ── DELETE ────────────────────────────────────────
window.imConfirmDelete = (section, id, label) => {
  document.getElementById('im-modal-body').innerHTML = `<div class="im-modal-title" style="color:#8b0000">確認刪除</div>
  <p class="im-confirm-msg">確定要刪除 <strong>${label}</strong> 嗎？<br>此動作無法復原。</p>
  <div class="im-form-actions">
    <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
    <button class="submit-btn" style="width:auto;padding:8px 24px;background:#8b0000" onclick="imDoDelete('${section}','${id}')">確認刪除</button>
  </div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};

window.imConfirmDeleteSale = (id) => {
  const r=(IM.sales||[]).find(x=>String(x._id)===String(id));
  if(!r)return;
  const label=esc([r.saleId,r.gene].filter(Boolean).join('｜')||'這筆銷售紀錄');
  document.getElementById('im-modal-body').innerHTML=`
    <div class="im-modal-title" style="color:#8b0000">永久刪除銷售紀錄</div>
    <p class="im-confirm-msg">
      確定要永久刪除 <strong>${label}</strong> 嗎？<br>
      這會刪除這筆銷售紀錄，並同步移除由它建立的「所有個體／官網鏡像」。<br>
      <b style="color:#8b0000">此動作無法復原。</b>
    </p>
    <div style="padding:10px 12px;background:#fff5ef;border:1px solid #e9c7b5;border-radius:6px;font-size:11px;line-height:1.7;color:#7b3a20;margin-bottom:14px">
      若這個編號另外存在公蛇／母蛇主檔，主檔不會因此刪除；只刪除這筆銷售交易與其同步鏡像。
    </div>
    <div class="im-form-actions">
      <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
      <button class="submit-btn" style="width:auto;padding:8px 24px;background:#8b0000" onclick="imDoDelete('sales','${id}')">永久刪除</button>
    </div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};

window.imDoDelete = async (section, id) => {
  try {
    if(section==='sales'){
      const siteDocs=await imWebsiteDocsForSale(id);
      for(const s of siteDocs) await deleteDoc(doc(db2,COL.site,s._id));
    }
    await deleteDoc(doc(db2, COL[section], id));
    if(section==='sales'){
      if(window._purchaseCertSelected) window._purchaseCertSelected.delete(id);
      if(typeof loadSnakes==='function') await loadSnakes(true);
    }
    if(section==='sales'||section==='males'||section==='females') await imLoadSalesFast(true);
    else if(section==='breeding') await imLoadBreedingFast(true);
    else await imLoadAll(true);
    // 刪除後立即重繪所有可能受影響的畫面，避免資料中心要手動重新整理才消失。
    if(document.getElementById('page-im-data-center')?.classList.contains('active') && typeof imRenderDataCenter==='function') imRenderDataCenter();
    if(document.getElementById('page-im-'+section)?.classList.contains('active') && typeof imRenderTable==='function') imRenderTable(section);
    if(document.getElementById('page-im-dashboard')?.classList.contains('active') && typeof imRenderDashboard==='function') imRenderDashboard();
    window.showToast(section==='sales'?'🗑️ 已永久刪除銷售紀錄，資料中心與所有個體已立即同步':'🗑️ 已刪除，資料中心已立即同步');
    imCloseModal();
  } catch(e) { window.showToast('❌ 刪除失敗：'+e.message); }
};

window.imConfirmDeleteFood = (id, label) => {
  document.getElementById('im-modal-body').innerHTML = `<div class="im-modal-title" style="color:#8b0000">確認刪除</div>
  <p class="im-confirm-msg">確定要刪除 <strong>${label}</strong> 嗎？</p>
  <div class="im-form-actions">
    <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
    <button class="submit-btn" style="width:auto;padding:8px 24px;background:#8b0000" onclick="imDoDeleteFood('${id}')">確認刪除</button>
  </div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};
window.imDoDeleteFood = async (id) => {
  try {
    const target = IM.foodRows.find(x=>x._id===id);
    if (!target) return;

    if (target.owner !== FOOD_MASTER_OWNER) {
      showToast('ℹ️ 品項請從宣恩主表刪除');
      imCloseModal();
      return;
    }

    const key = imFoodSpecKey(target);
    const sameItems = IM.foodRows.filter(r =>
      r.owner === FOOD_MASTER_OWNER || FOOD_FOLLOWER_OWNERS.includes(r.owner)
    ).filter(r => imFoodSpecKey(r) === key);

    await Promise.all(sameItems.map(r => deleteDoc(doc(db2, COL.foodRows, r._id))));
    const ids = new Set(sameItems.map(r=>r._id));
    IM.foodRows = IM.foodRows.filter(x=>!ids.has(x._id));

    window.showToast(`🗑️ 已刪除「${target.type} ${target.size}」，三組同步移除`);
    imCloseModal();
    imRenderFood();
  } catch(e) { window.showToast('❌ 刪除失敗：'+e.message); }
};

// Backups are selected explicitly from a local file; no private seed data is shipped.
installBackupUI(db2, async () => { await imLoadAll(); await loadSnakes(true); });

window.imFillMissingFood = async () => {
  const TEMPLATES = [
    {type:"小白鼠",size:"跳跳",grams:"10-15",perPkg:10,unitPrice:1.4,price:135},
    {type:"小白鼠",size:"亞成", grams:"16-23",perPkg:10,unitPrice:1.1,price:180},
    {type:"小白鼠",size:"成體", grams:"24-32",perPkg:10,unitPrice:1.0,price:240},
    {type:"大白鼠",size:"24+",  grams:"24-35", perPkg:10,unitPrice:1.0,price:240},
    {type:"大白鼠",size:"36+",  grams:"36-50", perPkg:10,unitPrice:0.9,price:320},
    {type:"大白鼠",size:"51+",  grams:"51-70", perPkg:5, unitPrice:0.8,price:200},
    {type:"大白鼠",size:"71+",  grams:"71-90", perPkg:5, unitPrice:0.8,price:270},
    {type:"大白鼠",size:"91+",  grams:"91-120",perPkg:5, unitPrice:0.7,price:330},
    {type:"大白鼠",size:"121+", grams:"121-150",perPkg:5,unitPrice:0.6,price:380},
    {type:"大白鼠",size:"151+", grams:"151-200",perPkg:5,unitPrice:0.6,price:430},
    {type:"大白鼠",size:"201+", grams:"201-275",perPkg:1,unitPrice:0.5,price:96},
    {type:"大白鼠",size:"276+", grams:"276-350",perPkg:1,unitPrice:0.4,price:105},
    {type:"大白鼠",size:"350+", grams:"350+",   perPkg:1,unitPrice:0.3,price:110},
  ];
  const owners = [...new Set(IM.foodRows.map(r=>r.owner))];
  if (!owners.length) { showAlert('尚未載入鼠量資料，請先進入鼠量庫存頁面再試'); return; }
  const btn = document.querySelector('[onclick="imFillMissingFood()"]');
  if (btn) { btn.disabled = true; btn.textContent = '處理中…'; }
  let added = 0, skipped = 0;
  for (const owner of owners) {
    const existing = IM.foodRows.filter(r=>r.owner===owner);
    for (let i=0; i<TEMPLATES.length; i++) {
      const t = TEMPLATES[i];
      const exists = existing.some(r=>r.type===t.type && r.size===t.size);
      if (exists) { skipped++; continue; }
      const data = {...t, owner, weeklyUse:0, stock:0, sortOrder:i, createdAt:serverTimestamp()};
      const ref = await addDoc(collection(db2, COL.foodRows), data);
      IM.foodRows.push({_id:ref.id, ...data});
      added++;
    }
  }
  const el = document.getElementById('im-fill-result');
  if (el) {
    el.style.display = 'block';
    el.textContent = added > 0
      ? `✅ 已新增 ${added} 筆缺少的規格（跳過 ${skipped} 筆已存在）`
      : `✅ 所有規格都已存在（共 ${skipped} 筆），無需補齊`;
  }
  if (btn) { btn.disabled = false; btn.textContent = '🔍 檢查並補齊缺少的規格'; }
  if (added > 0) imRenderFood();
};

let _dragFoodId = null;
window.imFoodDragStart = (e) => {
  _dragFoodId = e.currentTarget.dataset.id;
  e.dataTransfer.effectAllowed = 'move';
};
window.imFoodDrop = async (e, owner) => {
  if (!window._imFoodDragMode) return;
  e.preventDefault();
  const targetRow = e.target.closest('tr[data-id]');
  if (!targetRow || !_dragFoodId || targetRow.dataset.id === _dragFoodId) return;
  targetRow.style.outline = '';

  // 直接操作 DOM：把 dragged row 插到 target 前面
  const tbody = document.getElementById(`food-tbody-${owner}`);
  if (!tbody) return;
  const draggedRow = tbody.querySelector(`tr[data-id="${_dragFoodId}"]`);
  if (!draggedRow) return;
  tbody.insertBefore(draggedRow, targetRow);

  // 讀取 DOM 現在的順序，寫入 Firestore
  const allTrs = [...tbody.querySelectorAll('tr[data-id]')];
  const writes = allTrs.map((tr, i) => {
    const r = IM.foodRows.find(x => x._id === tr.dataset.id);
    if (r) r.sortOrder = i;
    return updateDoc(doc(db2, COL.foodRows, tr.dataset.id), { sortOrder: i });
  });
  await Promise.all(writes);

  // 宣恩主表重新排序後，另外兩組依相同品項同步順序。
  if (owner === FOOD_MASTER_OWNER) {
    const masterRows = IM.foodRows.filter(r=>r.owner===FOOD_MASTER_OWNER);
    const syncWrites = [];
    masterRows.forEach(master => {
      const key = imFoodSpecKey(master);
      FOOD_FOLLOWER_OWNERS.forEach(followerOwner => {
        const follower = IM.foodRows.find(r=>r.owner===followerOwner && imFoodSpecKey(r)===key);
        if (follower) {
          follower.sortOrder = master.sortOrder;
          syncWrites.push(updateDoc(doc(db2, COL.foodRows, follower._id), {sortOrder: master.sortOrder}));
        }
      });
    });
    await Promise.all(syncWrites);
  }

  _dragFoodId = null;
  imRenderFood();
};

window.imStep = (id, delta, min=0, step=1) => {
  const el = document.getElementById(id);
  if (!el) return;
  const cur = parseFloat(el.value) || 0;
  const next = Math.max(min, Math.round((cur + delta) / step) * step);
  el.value = Number.isInteger(step) ? next : next.toFixed(1);
};

function imBreedDateParts(raw) {
  const m = String(raw||'').trim().match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2])-1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  return {year:Number(m[1]), date:d};
}

function imBreedDateInputValue(raw) {
  const p = imBreedDateParts(raw);
  if (!p) return '';
  const y = p.date.getFullYear();
  const m = String(p.date.getMonth()+1).padStart(2,'0');
  const d = String(p.date.getDate()).padStart(2,'0');
  return `${y}-${m}-${d}`;
}

function imBreedLegacyOwner(rec, sex) {
  const key = sex === 'male' ? 'male' : 'female';
  const explicit = rec?.[sex+'Owner'];
  if (explicit) return explicit;
  const pool = sex === 'male' ? IM.males : IM.females;
  const matches = pool.filter(x=>x.gene===rec?.[key]);
  if (matches.length === 1) return matches[0].owner || '';
  if (rec?.owner && rec.owner !== '內部合作' && matches.some(x=>x.owner===rec.owner)) return rec.owner;
  return '';
}

function imBreedSeasonKey(raw) {
  const p = imBreedDateParts(raw);
  if (!p) return '';
  const y = p.date.getFullYear();
  const m = p.date.getMonth()+1;
  // 繁殖季固定為每年 10/1 ～隔年 9/30；全年紀錄都會歸入某一繁殖季。
  return m >= 10 ? `${y}-${y+1}` : `${y-1}-${y}`;
}

function imBreedCountFor(sex, gene, owner, season, excludeId='') {
  if (!gene || !season) return 0;
  const key = sex === 'male' ? 'male' : 'female';
  return IM.breeding.filter(r=>{
    if (excludeId && r._id===excludeId) return false;
    if (imBreedSeasonKey(r.date)!==season || r[key]!==gene) return false;
    const ro = imBreedLegacyOwner(r, sex);
    return !owner || !ro || ro===owner;
  }).length;
}

function imBreedLastDateForFemale(gene, owner, season, excludeId='') {
  const dates = IM.breeding.filter(r=>{
    if (excludeId && r._id===excludeId) return false;
    if (imBreedSeasonKey(r.date)!==season || r.female!==gene) return false;
    const ro = imBreedLegacyOwner(r, 'female');
    return !owner || !ro || ro===owner;
  }).map(r=>imBreedDateParts(r.date)?.date).filter(Boolean).sort((a,b)=>b-a);
  return dates[0] || null;
}

window.imUpdateBreedStats = () => {
  const box = document.getElementById('im-breed-stats');
  if (!box) return;
  const dateRaw = document.getElementById('im-f-date')?.value||'';
  const p = imBreedDateParts(dateRaw);
  const male = document.getElementById('im-f-male')?.value||'';
  const female = document.getElementById('im-f-female')?.value||'';
  const maleOwner = document.getElementById('im-f-male-owner')?.value||'';
  const femaleOwner = document.getElementById('im-f-female-owner')?.value||'';
  if (!p) {
    box.innerHTML = '<b>交配次數監控</b><div style="color:var(--muted);margin-top:3px">選擇日期後會依每年 10 月～隔年 9 月的繁殖季自動計算；每年 10 月重新開始。</div>';
    return;
  }
  const season = imBreedSeasonKey(dateRaw);
  const maleCount = imBreedCountFor('male', male, maleOwner, season);
  const femaleCount = imBreedCountFor('female', female, femaleOwner, season);
  const last = imBreedLastDateForFemale(female, femaleOwner, season);
  let days = null;
  if (last) days = Math.floor((p.date-last)/(1000*60*60*24));
  const malePct = Math.min(100, Math.round(maleCount/30*100));
  const femalePct = Math.min(100, Math.round(femaleCount/3*100));
  let femaleMsg = femaleCount >= 3 ? '<b style="color:#8b0000">已達 3 次，建議本季停止追加</b>' : `<span style="color:#2a6b3a">尚可安排 ${3-femaleCount} 次</span>`;
  if (days !== null && days >= 0 && days < 30) femaleMsg += ` · <b style="color:#8b5e10">距上次 ${days} 天，未滿 30 天</b>`;
  else if (days !== null && days >= 30) femaleMsg += ` · 距上次 ${days} 天`;
  else if (days !== null && days < 0) femaleMsg += ' · <span style="color:#8b5e10">日期早於既有紀錄，請確認日期</span>';
  const maleMsg = maleCount >= 30 ? '<b style="color:#8b0000">已達 30 次上限，不可再新增</b>' : maleCount >= 25 ? `<b style="color:#8b5e10">接近上限，剩 ${30-maleCount} 次</b>` : `<span style="color:#2a6b3a">剩 ${30-maleCount} 次</span>`;
  box.innerHTML = `<b>交配次數監控｜${season} 繁殖季</b>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px">
      <div style="background:white;border:1px solid rgba(74,127,181,.18);border-radius:6px;padding:10px">
        <div style="font-size:10px;color:var(--muted)">公蛇｜${esc(male||'尚未選擇')}</div>
        <div style="font-size:20px;font-weight:700;color:#4a7fb5;margin:2px 0">${maleCount} / 30</div>
        <div style="height:5px;background:#eee;border-radius:3px;overflow:hidden;margin:5px 0 6px"><div style="height:100%;width:${malePct}%;background:#4a7fb5"></div></div>
        <div style="font-size:11px">${maleMsg}</div>
      </div>
      <div style="background:white;border:1px solid rgba(181,74,127,.18);border-radius:6px;padding:10px">
        <div style="font-size:10px;color:var(--muted)">母蛇｜${esc(female||'尚未選擇')}</div>
        <div style="font-size:20px;font-weight:700;color:#b54a7f;margin:2px 0">${femaleCount} / 3</div>
        <div style="height:5px;background:#eee;border-radius:3px;overflow:hidden;margin:5px 0 6px"><div style="height:100%;width:${femalePct}%;background:#b54a7f"></div></div>
        <div style="font-size:11px">${femaleMsg}</div>
      </div>
    </div>`;
};

window.imBreedOwnerMode = (initial=false) => {
  const recordOwner = document.getElementById('im-f-owner')?.value || '';
  const maleOwnerSel = document.getElementById('im-f-male-owner');
  const femaleOwnerSel = document.getElementById('im-f-female-owner');
  if (!maleOwnerSel || !femaleOwnerSel) return;

  const internal = recordOwner === '內部合作';
  maleOwnerSel.disabled = !internal;
  femaleOwnerSel.disabled = !internal;
  maleOwnerSel.style.background = internal ? 'white' : 'var(--silver)';
  femaleOwnerSel.style.background = internal ? 'white' : 'var(--silver)';
  maleOwnerSel.title = internal ? '內部合作：可選擇公蛇所有人' : '一般交配會自動跟隨「所有人」';
  femaleOwnerSel.title = internal ? '內部合作：可選擇母蛇所有人' : '一般交配會自動跟隨「所有人」';

  if (!internal) {
    const changedMale = maleOwnerSel.value !== recordOwner;
    const changedFemale = femaleOwnerSel.value !== recordOwner;
    maleOwnerSel.value = recordOwner;
    femaleOwnerSel.value = recordOwner;
    if (changedMale || !initial) imBreedFilterMales();
    if (changedFemale || !initial) imBreedFilterFemales();
  } else {
    // 編輯舊紀錄時保留原本雙方所有人；新紀錄則沿用目前選項。
    if (!maleOwnerSel.value) maleOwnerSel.value = '宣恩';
    if (!femaleOwnerSel.value) femaleOwnerSel.value = '宣恩';
    if (!initial) {
      imBreedFilterMales();
      imBreedFilterFemales();
    }
  }
  imUpdateBreedStats();
};

window.imBreedFilterMales = () => {
  const owner = document.getElementById('im-f-male-owner')?.value;
  const sel = document.getElementById('im-f-male');
  if (!sel || !owner) return;
  const genes = IM.males.filter(m=>m.owner===owner).map(m=>m.gene).sort();
  sel.innerHTML = genes.map(g=>`<option>${g}</option>`).join('');
  imUpdateBreedStats();
};
window.imBreedFilterFemales = () => {
  const owner = document.getElementById('im-f-female-owner')?.value;
  const sel = document.getElementById('im-f-female');
  if (!sel || !owner) return;
  const genes = IM.females.filter(f=>f.owner===owner).map(f=>f.gene).sort();
  sel.innerHTML = genes.map(g=>`<option>${g}</option>`).join('');
  imUpdateBreedStats();
};

// 產品編號輔助產生器
window.imGenCode = (apply=false) => {
  const OWNER_CODE = {'有剛':'G','宣恩':'C','Neil':'N'};
  const SPECIES_CODE = {'球蟒':'PR','紅尾蚺':'BC','玉米蛇':'PG','王蛇':'KS','豹紋守宮':'EM'};
  const owner = (document.getElementById('im-f-owner')||{}).value||'';
  const species = (document.getElementById('im-f-species')||{}).value||'';
  const arrivalDate = (document.getElementById('im-f-arrivalDate')||{}).value?.trim()||'';
  const legacyBirth = (document.getElementById('im-f-birth')||{}).value?.trim()||'';
  const birthYear = (document.getElementById('im-f-year')||{}).value?.trim()||'';
  const birth = arrivalDate || legacyBirth || birthYear;
  const litterRaw = (document.getElementById('im-f-litter')||{}).value||'';
  const seqInput = (document.getElementById('im-f-seq')||{}).value.trim();
  const ownerCode = OWNER_CODE[owner]||'?';
  const speciesCode = SPECIES_CODE[species]||'??';

  // 日期：取純數字，YYYYMMDD → YYMMDD，沒填補000000
  const digits = birth.replace(/\D/g,'');
  let dateCode;
  if (digits.length === 8) dateCode = digits.slice(2);       // 20251109 → 251109
  else if (digits.length === 6) dateCode = digits;            // 251109
  else if (digits.length === 4) dateCode = digits.slice(2) + '0000'; // 2025 → 250000
  else if (digits.length === 0) dateCode = '000000';
  else dateCode = digits.padEnd(6,'0').slice(0,6);

  const litter = litterRaw === '' ? 0 : (parseInt(litterRaw)||0);
  const prefix = `${ownerCode}${speciesCode}${dateCode}#${litter}-`;

  // 序號邏輯：按產生(apply=true)時，若使用者有手動填序號就尊重，空白才自動算最大+1
  let seq;
  if (apply) {
    if (seqInput !== '') {
      // 使用者已手動輸入序號，照填
      seq = String(parseInt(seqInput)||1).padStart(2,'0');
    } else {
      // 空白才自動算
      const currentId = window._imEditingId || '';
      const allRecords = [...(IM.males||[]), ...(IM.females||[])];
      console.log('editingId:', currentId);
      console.log('all saleIds:', allRecords.map(r=>r.saleId+' ('+r._id+')'));
      const existing = allRecords
        .filter(r => r._id !== currentId)
        .map(r => r.saleId||'')
        .filter(id => id.startsWith(prefix))
        .map(id => parseInt(id.slice(prefix.length))||0);
      console.log('prefix:', prefix, 'existing:', existing);
      const autoSeq = existing.length > 0 ? Math.max(...existing) + 1 : 1;
      seq = String(autoSeq).padStart(2,'0');
    }
  } else {
    seq = String(parseInt(seqInput)||1).padStart(2,'0');
  }
  const code = `${prefix}${seq}`;
  const preview = document.getElementById('im-code-preview');
  const input = document.getElementById('im-f-saleId');

  if (apply) {
    // 按下「⚙ 產生」按鈕：強制覆蓋
    if (input) {
      input.value = code;
      input.dataset.lastAuto = code;  // 記錄這是自動產生的值
    }
    if (preview) preview.textContent = '';
  } else {
    // 即時更新：只在「使用者沒手動改過產品編號」時自動填入
    if (input) {
      const currentVal = input.value;
      const lastAuto = input.dataset.lastAuto || '';

      // 如果目前的值就是上次自動產生／表單初始值，代表使用者沒手改 → 可覆蓋
      if (currentVal === lastAuto || currentVal === '') {
        input.value = code;
        input.dataset.lastAuto = code;
        if (preview) preview.textContent = '';
      } else {
        // 使用者已手動改過，只更新預覽，不覆蓋輸入框
        if (preview) preview.textContent = `預覽：${code}（按「⚙ 產生」可套用）`;
      }
    }
  }
};

window.imClearOut = async (section, id) => {
  await imLoadBreedersFast(false);
  const r = IM[section].find(x => x._id === id);
  if (!r) return;
  window._imEditingId = '';
  window._imClearOutPrefill = {
    owner: r.owner, species: r.species, gene: r.gene,
    sex: section === 'males' ? 'M' : 'F',
    saleId: r.saleId || '', cost: r.cost || 0,
    birth: r.birth || (r.year ? String(r.year) : ''),
    sireA: r.sireA || '', damB: r.damB || '',
    frozen: r.frozen || '',
    nature: r.nature || '', source: '內部出清',
  };
  await imOpenForm('sales', null);
};


// Hatch V2 safety init: 若重新整理時剛好停在出蛋頁，也主動載入親代下拉。
document.addEventListener('DOMContentLoaded', () => {
  setTimeout(async () => {
    const page = document.getElementById('page-im-hatch');
    // 原本這裡不管在哪一頁都會把整個後台 7 個 collection 抓一遍，是手機啟動變慢的主要來源之一。
    if (!page || !page.classList.contains('active')) return;
    try {
      await imLoadBreedersFast(false);
      hatchRefreshParentOptions();
    } catch (e) {
      console.error('[hatch] V2 initial parent load failed', e);
    }
  }, 250);
});
window.imCloseModal = () => {
  try { if(typeof labelCloseCamera==='function') labelCloseCamera(); } catch(_e){}
  const overlay=document.getElementById('im-modal-overlay');
  const body=document.getElementById('im-modal-body');
  if(overlay) overlay.classList.remove('show');
  if(body) body.innerHTML='';
  if(window._editLabelGeneratorContext?.snakeId){
    document.getElementById('edit-modal-overlay')?.classList.add('show');
    window._editLabelGeneratorContext=null;
  }
};

// ── PROFIT SETTLEMENT ────────────────────────────
window.imRenderProfit = async () => {
  await imLoadSalesFast(false);
  const ownerF = document.getElementById('profit-f-owner')?.value||'';
  const yearF  = document.getElementById('profit-f-year')?.value||'';
  const statusF= document.getElementById('profit-f-status')?.value||'';

  // populate year dropdown
  const years = [...new Set(IM.sales.map(r=>(r.ship||r.birth||'').split('/')[0]).filter(y=>y&&y.length===4))].sort().reverse();
  const yrSel = document.getElementById('profit-f-year');
  if (yrSel) { const cur=yrSel.value; yrSel.innerHTML='<option value="">全部年份</option>'+years.map(y=>`<option ${y===cur?'selected':''}>${y}</option>`).join(''); }

  // filter: only crossbreed sales
  const rows = IM.sales.filter(r => {
    if (!r.crossbreed) return false;
    const yr = (r.ship||r.birth||'').split('/')[0];
    const involvedOwner = !ownerF || r.owner===ownerF || r.sireOwner===ownerF;
    return involvedOwner && (!yearF||yr===yearF) && (!statusF||r.status===statusF);
  });

  if (!rows.length) {
    document.getElementById('im-profit-panels').innerHTML = '<div style="padding:24px;color:var(--muted);text-align:center">沒有跨人配種的銷售記錄<br><span style="font-size:12px">在銷售記錄編輯時，勾選「跨人配種」並填入公蛇所有人</span></div>';
    return;
  }

  // Per-person summary
  const OWNERS = ['有剛','宣恩','Neil'];
  const summary = {};
  OWNERS.forEach(o => { summary[o] = { damAmt:0, sireAmt:0, fund:0, count:0 }; });

  rows.forEach(r => {
    const price = r.price||0;
    const delivery = r.delivery||'';
    const fund = delivery==='免交付'?0:Math.round(price*0.1);
    const remaining = price - fund;
    const damAmt = Math.round(remaining*0.7);
    const sireAmt = remaining - damAmt;
    if (summary[r.owner]) { summary[r.owner].damAmt+=damAmt; summary[r.owner].fund+=fund; summary[r.owner].count++; }
    if (r.sireOwner && summary[r.sireOwner]) { summary[r.sireOwner].sireAmt+=sireAmt; }
  });

  // Summary cards
  let html = `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:20px">
    ${OWNERS.map(o=>{
      const s=summary[o];
      const total=s.damAmt+s.sireAmt;
      return`<div class="im-kpi">
        <div class="im-kpi-label">${ownerSpan(o)}</div>
        <div class="im-kpi-value" style="font-size:20px">${fmtMoney(total)}</div>
        <div style="font-size:11px;color:var(--muted);margin-top:4px">
          母蛇方：${fmtMoney(s.damAmt)}<br>
          公蛇方：${fmtMoney(s.sireAmt)}<br>
          公基金：${fmtMoney(s.fund)}
        </div>
      </div>`;
    }).join('')}
  </div>`;

  // Detail table
  html += `<div style="background:white;border:1px solid rgba(181,115,58,0.12);border-radius:8px;overflow:auto">
  <table class="im-table">
    <thead><tr>
      <th>產品編號</th><th>基因</th><th>售價</th><th>公基金</th>
      <th>母蛇方</th><th>公蛇方</th><th>狀態</th>
    </tr></thead>
    <tbody>${rows.map(r=>{
      const price=r.price||0;
      const delivery=r.delivery||'';
      const fund=delivery==='免交付'?0:Math.round(price*0.1);
      const remaining=price-fund;
      const damAmt=Math.round(remaining*0.7);
      const sireAmt=remaining-damAmt;
      return`<tr>
        <td style="font-size:10px;color:var(--muted)">${r.saleId||''}</td>
        <td style="font-size:11px">${r.gene||''}</td>
        <td style="font-weight:600;color:var(--copper)">${fmtMoney(price)}</td>
        <td style="color:var(--muted)">${fund?fmtMoney(fund):'免'}</td>
        <td>${ownerSpan(r.owner)} <span style="color:#b54a7f;font-weight:600">${fmtMoney(damAmt)}</span></td>
        <td>${ownerSpan(r.sireOwner||'')} <span style="color:#4a7fb5;font-weight:600">${fmtMoney(sireAmt)}</span></td>
        <td>${saleStatusSpan(r.status)}</td>
      </tr>`;
    }).join('')}
    </tbody>
  </table>
  </div>`;

  document.getElementById('im-profit-panels').innerHTML = html;
};

// ── EGG KPI (即時) ───────────────────────────────
window.hatchNormalizeDeadFetus = () => {
  const totalEl = document.getElementById('hatch-count');
  const deadEl = document.getElementById('hatch-dead-fetus');
  if (!totalEl || !deadEl) return;
  const total = Math.max(0, parseInt(totalEl.value) || 0);
  let dead = Math.max(0, parseInt(deadEl.value) || 0);
  if (dead > total) {
    dead = total;
    deadEl.value = String(dead);
  }
  deadEl.max = String(total);
};

window.hatchGetLiveCount = () => {
  const total = Math.max(0, parseInt(document.getElementById('hatch-count')?.value) || 0);
  const dead = Math.min(total, Math.max(0, parseInt(document.getElementById('hatch-dead-fetus')?.value) || 0));
  return Math.max(0, total - dead);
};

window.hatchCalcEggKPI = () => {
  const total = Math.max(0, parseInt(document.getElementById('hatch-count')?.value) || 0);
  const dead = Math.min(total, Math.max(0, parseInt(document.getElementById('hatch-dead-fetus')?.value) || 0));
  const live = Math.max(0, total - dead);
  const ratioEl = document.getElementById('hatch-egg-ratio');
  const gradeEl = document.getElementById('hatch-egg-grade');
  if (!ratioEl) return;
  if (!total) { ratioEl.textContent = '—'; gradeEl.textContent = ''; return; }
  const pct = Math.round(live / total * 100);
  ratioEl.textContent = `${pct}% (${live}/${total}，死胎 ${dead})`;
  if (pct > 80) {
    ratioEl.style.color = '#2a6b3a';
    gradeEl.textContent = '🟢 優秀';
    gradeEl.style.background = '#edf7f0'; gradeEl.style.color = '#2a6b3a';
  } else if (pct >= 50) {
    ratioEl.style.color = '#8b5e10';
    gradeEl.textContent = '🟡 觀察區';
    gradeEl.style.background = '#fdf5e0'; gradeEl.style.color = '#8b5e10';
  } else {
    ratioEl.style.color = '#8b0000';
    gradeEl.textContent = '🔴 汰除紅線';
    gradeEl.style.background = '#fff0f0'; gradeEl.style.color = '#8b0000';
  }
};

// ── BREEDING FORM — add lock/ovulation/reject fields ──
// Override imSave for breeding to include new fields
const _origImSaveBreeding = null; // handled inside imSave

// ── COST PARAMS ──────────────────────────────────
const MONTHS_LABEL = ['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月'];
const OWNERS_LIST = ['宣恩','有剛','Neil'];
let _costParams = {}; // { '2025': { 宣恩: { elec:[12] }, 有剛: {...}, Neil: {...} } }

async function imLoadCostParams() {
  try {
    const snap = await getDocs(collection(db2, 'im_cost_params'));
    snap.forEach(d => { _costParams[d.id] = d.data(); });
  } catch(e) { console.error('載入成本參數失敗', e); }
}

function calcOwnerFoodCost(owner) {
  // 週用量 × 單包價 × 52週
  return Math.round(
    IM.foodRows
      .filter(r => r.owner === owner)
      .reduce((s,r) => s + (r.weeklyUse||0)*(r.price||0)*52, 0)
  );
}

function calcOwnerSnakeCount(owner) {
  return IM.males.filter(r=>r.owner===owner).length + IM.females.filter(r=>r.owner===owner).length;
}

function calcOwnerAnnualCost(owner, year) {
  const p = (_costParams[year]||{})[owner] || {};
  const elec = p.elec || Array(12).fill(0);
  const snakeCount = calcOwnerSnakeCount(owner) || 1;
  const elecTotal = elec.reduce((s,v)=>s+(v||0),0);
  const foodTotal = calcOwnerFoodCost(owner);
  const femaleCount = IM.females.filter(r=>r.owner===owner).length || 1;
  const elecPerFemale = Math.round(elecTotal / femaleCount);
  return {
    elecTotal, elecPerSnake: elecPerFemale, foodTotal,
    annualCost: elecPerFemale + Math.round(foodTotal / femaleCount),
    femaleCount, snakeCount,
  };
}

window.imRenderCostPage = async () => {
  await imLoadAll();
  await imLoadCostParams();

  const yearSel = document.getElementById('cost-year-sel');
  if (!yearSel) return;
  if (!yearSel.value) yearSel.value = new Date().getFullYear();
  renderCostGrids();
};

window.renderCostGrids = function() {
  const year = document.getElementById('cost-year-sel')?.value || new Date().getFullYear();
  const yearData = _costParams[year] || {};

  let html = '';
  OWNERS_LIST.forEach(owner => {
    const p = yearData[owner] || {};
    const elec = p.elec || Array(12).fill(0);
    const snakeCount = calcOwnerSnakeCount(owner);
    const foodAnnual = calcOwnerFoodCost(owner);
    const femaleCount = IM.females.filter(r=>r.owner===owner).length;
    const elecTotal = elec.reduce((s,v)=>s+(v||0),0);
    const elecPerFemale = femaleCount > 0 ? Math.round(elecTotal / femaleCount) : 0;
    const costPerFemale = femaleCount > 0 ? Math.round((elecPerFemale + Math.round(foodAnnual/femaleCount))) : 0;

    html += `<div style="background:white;border:1px solid rgba(181,115,58,0.12);border-radius:8px;padding:16px;margin-bottom:16px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
        <div style="font-size:14px;font-weight:600;color:var(--brown)">${ownerSpan(owner)} 電費設定</div>
        <div style="font-size:11px;color:var(--muted)">蛇口：${snakeCount}隻（公${IM.males.filter(r=>r.owner===owner).length}+母${femaleCount}）</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px">
        ${MONTHS_LABEL.map((m,i)=> i%2!==0 ? '' : `
          <div>
            <div style="font-size:10px;color:var(--muted);margin-bottom:3px">${m}</div>
            <input class="form-input" style="padding:6px 8px;font-size:12px" type="number" min="0"
              id="cost-elec-${owner}-${i}" value="${elec[i]||0}"
              oninput="recalcCostPreview('${owner}','${year}')">
          </div>`).join('')}
      </div>
      <div style="background:var(--cream);border-radius:6px;padding:10px 14px;font-size:12px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
        <div><span style="color:var(--muted)">年度電費</span><br><strong>${fmtMoney(elecTotal)}</strong></div>
        <div><span style="color:var(--muted)">食物支出（自動）</span><br><strong>${fmtMoney(foodAnnual)}</strong></div>
        <div><span style="color:var(--muted)">每隻母蛇年度成本</span><br><strong style="color:var(--copper)">${fmtMoney(costPerFemale)}</strong></div>
      </div>
    </div>`;
  });

  const grid = document.getElementById('cost-elec-grid');
  if (grid) grid.innerHTML = html;

  // hide unused sections
  ['cost-food-grid','cost-snake-grid','cost-preview','cost-preview-detail'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
};

window.recalcCostPreview = function(owner, year) {
  const elec = MONTHS_LABEL.map((_,i) => i%2!==0 ? 0 : parseInt(document.getElementById(`cost-elec-${owner}-${i}`)?.value)||0);
  const snakeCount = calcOwnerSnakeCount(owner) || 1;
  const femaleCount = IM.females.filter(r=>r.owner===owner).length || 1;
  const foodAnnual = calcOwnerFoodCost(owner);
  const elecTotal = elec.reduce((s,v)=>s+v,0);
  const elecPerFemale = Math.round(elecTotal / femaleCount);
  const costPerFemale = elecPerFemale + Math.round(foodAnnual / femaleCount);

  // update summary row
  const card = document.getElementById(`cost-elec-${owner}-0`)?.closest('div[style*="background:white"]');
  if (!card) return;
  const summaryDivs = card.querySelectorAll('div[style*="background:var(--cream)"] strong');
  if (summaryDivs[0]) summaryDivs[0].textContent = fmtMoney(elecTotal);
  if (summaryDivs[2]) summaryDivs[2].textContent = fmtMoney(costPerFemale);
};

window.imSaveCostParams = async () => {
  const year = document.getElementById('cost-year-sel')?.value || new Date().getFullYear();
  const data = {};
  OWNERS_LIST.forEach(owner => {
    data[owner] = {
      elec: MONTHS_LABEL.map((_,i) => i%2!==0 ? 0 : parseInt(document.getElementById(`cost-elec-${owner}-${i}`)?.value)||0)
    };
  });
  try {
    await setDoc(doc(db2, 'im_cost_params', String(year)), data);
    _costParams[String(year)] = data;
    const msg = document.getElementById('cost-save-msg');
    if (msg) { msg.style.display = 'block'; setTimeout(()=>msg.style.display='none', 3000); }
    window.showToast('✅ 成本參數已儲存！');
  } catch(e) {
    window.showToast('❌ 儲存失敗：'+e.message);
  }
};

// ── IMPORT MANAGEMENT ─────────────────────────────
let _importBatches = [];
let _importFixedCosts = [];
let _importVariableCosts = [];
const IMPORT_DOC_ID = 'import_management';

function imImportEsc(v='') {
  return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function imImportNum(id) { return Number(document.getElementById(id)?.value || 0) || 0; }
function imImportCurrencyLabel() { return (document.getElementById('import-currency')?.value || '外幣').trim().toUpperCase(); }
function imImportMoney(n) { return `NT$${Math.round(Number(n)||0).toLocaleString('zh-TW')}`; }
function imImportForeign(n) { return `${imImportCurrencyLabel()} ${(Number(n)||0).toLocaleString('en-US',{maximumFractionDigits:2})}`; }
function imImportUid() { return 'imp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,7); }


const IM_IMPORT_MARKETS = {
  JP: {country:'日本', currency:'JPY', flag:'🇯🇵'},
  US: {country:'美國', currency:'USD', flag:'🇺🇸'},
  CA: {country:'加拿大', currency:'CAD', flag:'🇨🇦'},
  EU: {country:'歐洲', currency:'EUR', flag:'🇪🇺'}
};
let _importFxLoading = false;

function imImportMarketByCountryValue(v) {
  const raw=String(v||'').trim();
  if (IM_IMPORT_MARKETS[raw]) return IM_IMPORT_MARKETS[raw];
  const byName=Object.values(IM_IMPORT_MARKETS).find(x=>x.country===raw || x.currency===raw.toUpperCase());
  return byName || IM_IMPORT_MARKETS.JP;
}
function imImportCountryCodeFromSaved(v,currency) {
  const raw=String(v||'').trim();
  if (IM_IMPORT_MARKETS[raw]) return raw;
  const found=Object.entries(IM_IMPORT_MARKETS).find(([k,x])=>x.country===raw || x.currency===String(currency||'').toUpperCase());
  return found ? found[0] : 'JP';
}
window.imImportCountryChanged = async function(code) {
  const m=imImportMarketByCountryValue(code);
  const cur=document.getElementById('import-currency');
  if(cur) cur.value=m.currency;
  imImportRenderCostRows('fixed');
  imImportRenderCostRows('variable');
  imImportRecalc();
  await imImportRefreshFx(false);
};
window.imImportRefreshFx = async function(showToast=false) {
  if (_importFxLoading) return;
  const code=document.getElementById('import-country')?.value || 'JP';
  const m=imImportMarketByCountryValue(code);
  const status=document.getElementById('import-fx-status');
  const rateEl=document.getElementById('import-rate');
  _importFxLoading=true;
  if(status) status.textContent=`${m.flag} ${m.currency} → TWD 匯率更新中…`;
  try {
    let rate=0, source='';
    try {
      const r=await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(m.currency)}`, {cache:'no-store'});
      if(!r.ok) throw new Error('ER API '+r.status);
      const j=await r.json();
      rate=Number(j?.rates?.TWD)||0;
      if(rate>0) source='ExchangeRate-API';
    } catch(e1) {
      const r2=await fetch(`https://api.frankfurter.app/latest?from=${encodeURIComponent(m.currency)}&to=TWD`, {cache:'no-store'});
      if(!r2.ok) throw new Error('Frankfurter '+r2.status);
      const j2=await r2.json();
      rate=Number(j2?.rates?.TWD)||0;
      if(rate>0) source='Frankfurter';
    }
    if(!(rate>0)) throw new Error('沒有取得有效匯率');
    if(rateEl) rateEl.value = rate < 1 ? rate.toFixed(4) : rate.toFixed(3);
    imImportRecalc();
    const now=new Date();
    if(status) status.textContent=`${m.flag} 目前參考：1 ${m.currency} ≈ ${Number(rateEl?.value||rate).toLocaleString('zh-TW',{maximumFractionDigits:4})} TWD · ${now.toLocaleString('zh-TW')} · ${source} · 可手動覆寫`;
    if(showToast && window.showToast) window.showToast('✅ 匯率已更新');
  } catch(e) {
    console.warn('自動匯率取得失敗',e);
    if(status) status.textContent=`⚠️ 無法自動取得 ${m.currency}/TWD，請手動輸入匯率。`;
    if(showToast && window.showToast) window.showToast('⚠️ 匯率連線失敗，請手動輸入');
  } finally { _importFxLoading=false; }
};

function imImportDefaultCosts() {
  _importFixedCosts = [
    {id:imImportUid(), name:'國際運費', amount:0, currency:'foreign'},
    {id:imImportUid(), name:'報關 / 關稅', amount:0, currency:'twd'},
    {id:imImportUid(), name:'手續費 / 代辦費', amount:0, currency:'twd'}
  ];
  _importVariableCosts = [
    {id:imImportUid(), name:'境內運輸 / 接送', amount:0, currency:'foreign', calcMode:'total', quantity:0},
    {id:imImportUid(), name:'檢疫 / 文件', amount:0, currency:'foreign', calcMode:'total', quantity:0}
  ];
}

function imImportRenderCostRows(type) {
  const arr = type === 'fixed' ? _importFixedCosts : _importVariableCosts;
  const el = document.getElementById(type === 'fixed' ? 'import-fixed-costs' : 'import-variable-costs');
  if (!el) return;
  if (!arr.length) { el.innerHTML = '<div style="font-size:12px;color:var(--muted);padding:8px 0">尚未新增成本</div>'; return; }
  const rate = imImportNum('import-rate');
  const importQty = Math.max(1, Math.floor(imImportNum('import-qty') || 1));
  if (type === 'fixed') {
    el.innerHTML = arr.map((r,i)=>`<div style="display:grid;grid-template-columns:minmax(140px,1.4fr) minmax(100px,.8fr) 120px 36px;gap:8px;margin-bottom:8px;align-items:center">
      <input class="form-input" style="padding:8px 10px" value="${imImportEsc(r.name)}" placeholder="成本名稱" oninput="imImportUpdateCost('${type}',${i},'name',this.value)">
      <input class="form-input" style="padding:8px 10px" type="number" min="0" step="0.01" value="${Number(r.amount)||0}" oninput="imImportUpdateCost('${type}',${i},'amount',this.value)">
      <select class="form-select" style="padding:8px 8px" onchange="imImportUpdateCost('${type}',${i},'currency',this.value)">
        <option value="foreign" ${r.currency==='foreign'?'selected':''}>${imImportCurrencyLabel()}</option>
        <option value="twd" ${r.currency==='twd'?'selected':''}>TWD</option>
      </select>
      <button class="btn-small" style="padding:7px 8px;color:#a11;border-color:#e0b8b8" onclick="imImportRemoveCost('${type}',${i})">×</button>
    </div>`).join('');
    return;
  }
  el.innerHTML = arr.map((r,i)=>{
    const mode = r.calcMode || 'total';
    const qty = Number(r.quantity)||importQty;
    const raw = (Number(r.amount)||0) * (mode === 'multiply' ? qty : 1);
    const twd = r.currency === 'foreign' ? raw * rate : raw;
    return `<div style="border:1px solid rgba(181,115,58,.16);border-radius:8px;padding:9px 10px;margin-bottom:9px;background:rgba(255,255,255,.42)">
      <div style="display:grid;grid-template-columns:minmax(180px,1fr) 150px;gap:8px;margin-bottom:8px">
        <input class="form-input" style="padding:8px 10px;min-width:0" value="${imImportEsc(r.name)}" placeholder="成本名稱" oninput="imImportUpdateCost('variable',${i},'name',this.value)">
        <select class="form-select" style="padding:8px 7px;min-width:0" onchange="imImportUpdateCost('variable',${i},'calcMode',this.value)">
          <option value="total" ${mode==='total'?'selected':''}>直接金額</option>
          <option value="multiply" ${mode==='multiply'?'selected':''}>單價 × 數量</option>
        </select>
      </div>
      <div style="display:grid;grid-template-columns:${mode==='multiply'?'minmax(100px,1fr) 20px minmax(70px,.65fr)':'minmax(150px,1fr)'} 105px minmax(105px,.8fr) 38px;gap:8px;align-items:center">
        <input class="form-input" style="padding:8px 9px;min-width:0" type="number" min="0" step="0.01" value="${Number(r.amount)||0}" placeholder="${mode==='multiply'?'單價':'金額'}" oninput="imImportUpdateCost('variable',${i},'amount',this.value)">
        ${mode==='multiply'?`<div style="text-align:center;color:var(--muted);font-size:14px">×</div><input class="form-input" style="padding:8px 8px;min-width:0" type="number" min="0" step="1" value="${qty}" title="數量" placeholder="數量" oninput="imImportUpdateCost('variable',${i},'quantity',this.value)">`:''}
        <select class="form-select" style="padding:8px 7px;min-width:0" onchange="imImportUpdateCost('variable',${i},'currency',this.value)">
          <option value="foreign" ${r.currency==='foreign'?'selected':''}>${imImportCurrencyLabel()}</option>
          <option value="twd" ${r.currency==='twd'?'selected':''}>TWD</option>
        </select>
        <div style="font-size:10px;color:var(--muted);line-height:1.3;white-space:nowrap"><span style="display:block">小計</span><strong id="import-var-subtotal-${i}" style="font-size:12px;color:var(--brown)">${imImportMoney(twd)}</strong></div>
        <button class="btn-small" style="padding:7px 8px;color:#a11;border-color:#e0b8b8" onclick="imImportRemoveCost('variable',${i})">×</button>
      </div>
    </div>`;
  }).join('');
}

window.imImportAddCost = function(type) {
  const arr = type === 'fixed' ? _importFixedCosts : _importVariableCosts;
  arr.push(type === 'variable' ? {id:imImportUid(), name:'', amount:0, currency:'twd', calcMode:'total', quantity:0} : {id:imImportUid(), name:'', amount:0, currency:'twd'});
  imImportRenderCostRows(type); imImportRecalc();
};
window.imImportRemoveCost = function(type,index) {
  const arr = type === 'fixed' ? _importFixedCosts : _importVariableCosts;
  arr.splice(index,1); imImportRenderCostRows(type); imImportRecalc();
};
window.imImportUpdateCost = function(type,index,key,value) {
  const arr = type === 'fixed' ? _importFixedCosts : _importVariableCosts;
  if (!arr[index]) return;
  arr[index][key] = (key === 'amount' || key === 'quantity') ? (Number(value)||0) : value;
  if (type === 'variable' && key === 'calcMode' && value === 'multiply' && !Number(arr[index].quantity)) arr[index].quantity = Math.max(1, Math.floor(imImportNum('import-qty') || 1));
  if (type === 'variable' && key === 'calcMode') imImportRenderCostRows('variable');
  imImportRecalc();
};

function imImportCostTwd(row, rate, importQty=1) {
  const amount = Number(row?.amount)||0;
  const qty = Number(row?.quantity)||Math.max(1,Number(importQty)||1);
  const n = row?.calcMode === 'multiply' ? amount * qty : amount;
  return row?.currency === 'foreign' ? n*rate : n;
}
function imImportCalc() {
  const rate = imImportNum('import-rate');
  const qty = Math.max(1, Math.floor(imImportNum('import-qty') || 1));
  const purchaseForeign = imImportNum('import-purchase');
  const purchaseTwd = purchaseForeign * rate;
  const fixedTwd = _importFixedCosts.reduce((s,r)=>s+imImportCostTwd(r,rate,qty),0);
  const variableTwd = _importVariableCosts.reduce((s,r)=>s+imImportCostTwd(r,rate,qty),0);
  const landedTotal = purchaseTwd + fixedTwd + variableTwd;
  const landedPerHead = qty ? landedTotal / qty : 0;
  // 實際成本匯率：把所有固定／浮動進口成本攤回蛇隻原始外幣貨款。
  // 例如總落地成本 NT$72,387、蛇款 US$1,100 => 65.81 TWD/USD。
  const effectiveRate = purchaseForeign > 0 ? landedTotal / purchaseForeign : 0;
  const costMultiplier = purchaseTwd > 0 ? landedTotal / purchaseTwd : 0;
  const rateIncreasePct = rate > 0 && effectiveRate > 0 ? (effectiveRate / rate - 1) * 100 : 0;
  return {rate,qty,purchaseForeign,purchaseTwd,fixedTwd,variableTwd,landedTotal,landedPerHead,effectiveRate,costMultiplier,rateIncreasePct};
}

window.imImportRecalc = function() {
  // 輸入數字時不要重新 render 成本列，否則 input DOM 會被重建而失去焦點。
  // 只有新增/刪除、切換算法、切換國家時才重畫成本列。
  const c = imImportCalc();
  const _rateNow = c.rate;
  const _qtyNow = c.qty;
  _importVariableCosts.forEach((r,i)=>{
    const sub = document.getElementById(`import-var-subtotal-${i}`);
    if (sub) sub.textContent = imImportMoney(imImportCostTwd(r,_rateNow,_qtyNow));
  });
  const el = document.getElementById('import-summary');
  if (!el) return;
  el.innerHTML = `
    <div style="display:grid;gap:9px">
      <div style="background:var(--cream);border-radius:7px;padding:12px 14px"><div style="font-size:10px;color:var(--muted)">蛇隻貨款</div><div style="font-size:18px;font-weight:700;color:var(--brown)">${imImportMoney(c.purchaseTwd)}</div><div style="font-size:10px;color:var(--muted);margin-top:2px">${imImportForeign(c.purchaseForeign)}</div></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div style="background:white;border:1px solid rgba(181,115,58,.15);border-radius:7px;padding:11px"><div style="font-size:10px;color:var(--muted)">固定成本</div><strong>${imImportMoney(c.fixedTwd)}</strong></div><div style="background:white;border:1px solid rgba(181,115,58,.15);border-radius:7px;padding:11px"><div style="font-size:10px;color:var(--muted)">浮動成本</div><strong>${imImportMoney(c.variableTwd)}</strong></div></div>
      <div style="border-top:1px solid rgba(181,115,58,.18);padding-top:12px"><div style="font-size:10px;color:var(--muted)">整批落地成本</div><div style="font-size:24px;font-weight:700;color:var(--brown)">${imImportMoney(c.landedTotal)}</div></div>
      <div style="background:#fff7ed;border:1px solid rgba(181,115,58,.28);border-radius:8px;padding:14px">
        <div style="font-size:10px;color:var(--copper);font-weight:700;letter-spacing:1px">實際成本匯率</div>
        <div style="font-size:26px;font-weight:800;color:var(--brown);margin-top:3px">${c.effectiveRate>0?c.effectiveRate.toFixed(c.effectiveRate<1?4:2):'—'}</div>
        <div style="font-size:10px;color:var(--muted);margin-top:3px">1 ${imImportCurrencyLabel()} = ${c.effectiveRate>0?c.effectiveRate.toFixed(c.effectiveRate<1?4:2):'—'} TWD（已含全部成本）</div>
        <div style="display:flex;justify-content:space-between;gap:8px;margin-top:8px;padding-top:8px;border-top:1px solid rgba(181,115,58,.15);font-size:10px;color:var(--muted)">
          <span>市場匯率 ${c.rate>0?c.rate.toFixed(c.rate<1?4:2):'—'}</span>
          <span>成本倍率 ${c.costMultiplier>0?c.costMultiplier.toFixed(3):'—'}x</span>
          <span>墊高 ${c.rateIncreasePct>0?c.rateIncreasePct.toFixed(1):'0.0'}%</span>
        </div>
      </div>
    </div>`;

  // 清除舊版殘留的銷售預估卡片：進口管理只保留成本與實際成本匯率。
  const legacyLabels = ['預估可售數','預估可售隻數','損益兩平需售','預估整批毛利'];
  Array.from(el.querySelectorAll('div')).forEach(node => {
    const t = (node.textContent || '').trim();
    if (legacyLabels.some(label => t.startsWith(label))) {
      const card = node.closest('[data-import-forecast-card]') || node.parentElement;
      if (card && card !== el) card.remove();
    }
  });
};

async function imImportLoadBatches() {
  try {
    const snap = await getDoc(doc(db2,'im_cost_params',IMPORT_DOC_ID));
    _importBatches = snap.exists() && Array.isArray(snap.data().batches) ? snap.data().batches : [];
  } catch(e) { console.error('載入進口批次失敗',e); _importBatches=[]; }
}
async function imImportPersist() {
  await setDoc(doc(db2,'im_cost_params',IMPORT_DOC_ID), {batches:_importBatches, updatedAt:new Date().toISOString()}, {merge:true});
}
function imImportCurrentPayload() {
  const c = imImportCalc();
  return {
    id: imImportUid(),
    name: document.getElementById('import-batch-name')?.value?.trim() || `進口批次 ${new Date().toLocaleDateString('zh-TW')}`,
    country: imImportMarketByCountryValue(document.getElementById('import-country')?.value).country,
    countryCode: document.getElementById('import-country')?.value || 'JP',
    currency: imImportCurrencyLabel(), rate:c.rate, qty:c.qty,
    purchaseForeign:c.purchaseForeign,
    fixedCosts: JSON.parse(JSON.stringify(_importFixedCosts)),
    variableCosts: JSON.parse(JSON.stringify(_importVariableCosts)),
    calc:c, createdAt:new Date().toISOString()
  };
}
window.imImportSaveBatch = async function() {
  try {
    const p = imImportCurrentPayload();
    _importBatches.unshift(p);
    await imImportPersist();
    imImportRenderHistory();
    window.showToast('✅ 進口批次已儲存');
  } catch(e) { window.showToast('❌ 儲存失敗：'+e.message); }
};
window.imImportLoadBatch = function(id) {
  const b=_importBatches.find(x=>x.id===id); if(!b) return;
  document.getElementById('import-batch-name').value=b.name||'';
  const savedCountryCode=b.countryCode || imImportCountryCodeFromSaved(b.country,b.currency);
  document.getElementById('import-country').value=savedCountryCode;
  document.getElementById('import-currency').value=imImportMarketByCountryValue(savedCountryCode).currency;
  document.getElementById('import-rate').value=b.rate||0;
  document.getElementById('import-qty').value=b.qty||1;
  document.getElementById('import-purchase').value=b.purchaseForeign||0;
  _importFixedCosts=JSON.parse(JSON.stringify(b.fixedCosts||[]));
  _importVariableCosts=JSON.parse(JSON.stringify(b.variableCosts||[]));
  imImportRenderCostRows('fixed'); imImportRenderCostRows('variable'); imImportRecalc();
  document.getElementById('page-im-import')?.scrollIntoView({behavior:'smooth',block:'start'});
};
window.imImportDeleteBatch = async function(id) {
  if(!await askConfirm('確定刪除這筆進口批次？')) return;
  _importBatches=_importBatches.filter(x=>x.id!==id);
  try { await imImportPersist(); imImportRenderHistory(); window.showToast('已刪除'); }
  catch(e){ window.showToast('❌ 刪除失敗：'+e.message); }
};
function imImportRenderHistory() {
  const el=document.getElementById('import-batch-history'); if(!el) return;
  if(!_importBatches.length){ el.innerHTML='<div style="background:white;border:1px solid rgba(181,115,58,.12);border-radius:8px;padding:18px;color:var(--muted);font-size:12px">尚未儲存進口批次。</div>'; return; }
  el.innerHTML=`<div style="background:white;border:1px solid rgba(181,115,58,.12);border-radius:8px;overflow:hidden"><div style="display:grid;grid-template-columns:1.3fr .65fr .55fr .8fr .75fr .75fr 120px;gap:8px;padding:10px 12px;background:var(--cream);font-size:10px;color:var(--muted)"><div>批次</div><div>來源</div><div>隻數</div><div>落地總成本</div><div>單隻成本</div><div>實際匯率</div><div>操作</div></div>${_importBatches.map(b=>{const c=b.calc||{};return `<div style="display:grid;grid-template-columns:1.3fr .65fr .55fr .8fr .75fr .75fr 120px;gap:8px;padding:12px;border-top:1px solid rgba(181,115,58,.1);align-items:center;font-size:12px"><div><strong>${imImportEsc(b.name)}</strong><div style="font-size:10px;color:var(--muted);margin-top:2px">${b.createdAt?new Date(b.createdAt).toLocaleDateString('zh-TW'):''}</div></div><div>${imImportEsc(b.country||'—')}</div><div>${b.qty||0}</div><div>${imImportMoney(c.landedTotal||0)}</div><div>${imImportMoney(c.landedPerHead||0)}</div><div>${c.effectiveRate?Number(c.effectiveRate).toFixed(Number(c.effectiveRate)<1?4:2):'—'}</div><div style="display:flex;gap:5px"><button class="btn-small" onclick="imImportLoadBatch('${b.id}')">載入</button><button class="btn-small" style="color:#a11" onclick="imImportDeleteBatch('${b.id}')">刪除</button></div></div>`}).join('')}</div>`;
}
window.imImportResetForm = function() {
  ['import-batch-name'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='';});
  document.getElementById('import-country').value='JP'; document.getElementById('import-currency').value='JPY'; document.getElementById('import-rate').value='0.22'; document.getElementById('import-qty').value='1'; document.getElementById('import-purchase').value='0';
  imImportDefaultCosts(); imImportRenderCostRows('fixed'); imImportRenderCostRows('variable'); imImportRecalc(); imImportRefreshFx(false);
};
window.imRenderImportPage = async function() {
  if(!_importFixedCosts.length && !_importVariableCosts.length) imImportDefaultCosts();
  await imImportLoadBatches();
  imImportRenderCostRows('fixed'); imImportRenderCostRows('variable'); imImportRecalc(); imImportRenderHistory();
  imImportRefreshFx(false);
};


// ── IMPORT / EXPORT MANAGEMENT ─────────────────────
const TRADE_DOC_ID = 'trade_management';
const TRADE_SEED = [{"code":"F4735C","sex":"F","morph":"Blackhead Lavender Het Pied"},{"code":"F4736C","sex":"F","morph":"Blackhead Lavender Het Pied"},{"code":"F4737C","sex":"M","morph":"Blackhead Lavender Het Pied"},{"code":"F4738C","sex":"F","morph":"Confusion Blackhead Lavender Het Pied"},{"code":"F4739C","sex":"F","morph":"Confusion Blackhead Lavender Het Pied"},{"code":"F4740C","sex":"M","morph":"DG Het Clown"},{"code":"F4741C","sex":"F","morph":"YB DG Het Clown"},{"code":"F4742C","sex":"F","morph":"YB DG Het Clown"},{"code":"F4743C","sex":"F","morph":"Redstripe Spotnose YB DH DG Clown"},{"code":"F4744C","sex":"F","morph":"Redstripe DG Het Clown"},{"code":"F4745C","sex":"M","morph":"Banana Leopard Pastel YB or Specter"},{"code":"F4746C","sex":"M","morph":"Banana Pastel YB or Specter"},{"code":"F4747C","sex":"F","morph":"Leopard Pastel YB or Specter"},{"code":"F4748C","sex":"F","morph":"Leopard Pastel YB or Specter"},{"code":"F4749C","sex":"M","morph":"Banana Leopard Pastel YB or Specter"},{"code":"F4750C","sex":"M","morph":"Banana Leopard Pastel YB or Specter"},{"code":"F4751C","sex":"F","morph":"Leopard Mahogany DH DG Pied"},{"code":"F4752C","sex":"F","morph":"Leopard Mahogany DH DG Pied"},{"code":"F4753C","sex":"F","morph":"Leopard Mahogany DH DG Pied"},{"code":"F4754C","sex":"F","morph":"Leopard Mahogany Pied Het DG"},{"code":"F4755C","sex":"M","morph":"Hurricane 66%TH MJ Axanthic Clown Pied"},{"code":"F4756C","sex":"M","morph":"Hurricane 66%TH MJ Axanthic Clown Pied"},{"code":"F4757C","sex":"F","morph":"Hurricane Clown 66%DH MJ Axanthic Pied"},{"code":"F4758C","sex":"M","morph":"Hurricane Clown Pied 66%MJ Axanthic"},{"code":"F4759C","sex":"F","morph":"Lightning 66%Clown"},{"code":"F4760C","sex":"F","morph":"Leopard Enchi Het Clown"},{"code":"F4761C","sex":"M","morph":"OD Leopard Enchi Het Clown"},{"code":"F4762C","sex":"F","morph":"Banana Enchi Fire Het Clown"},{"code":"F4763C","sex":"M","morph":"66%TH MJ Axanthic Clown Pied"},{"code":"F4764C","sex":"M","morph":"Hurricane Pied 66%DH MJ Axanthic Clown"},{"code":"F4765C","sex":"M","morph":"Hurricane Clown 66%DH MJ Axanthic Pied"},{"code":"F4766C","sex":"M","morph":"Hurricane YB Clown 66%DH MJ Axanthic Pied"},{"code":"F4767C","sex":"F","morph":"Hurricane MJ Axanthic DH Clown Pied"},{"code":"F4768C","sex":"F","morph":"Wookie Pixel Het Clown"},{"code":"F4769C","sex":"M","morph":"Wookie Blackpastel Het Clown Pos Pixel"},{"code":"F4770C","sex":"F","morph":"Blackpastel Mojave Redstripe YB or Gravel Het Clown 50%DG"},{"code":"F4771C","sex":"F","morph":"Mojave Redstripe Highway Het Clown 50%DG"},{"code":"F4773C","sex":"M","morph":"GHI Blackpastel Highway Het Clown 50%DG"},{"code":"F4774C","sex":"F","morph":"Blackpastel Redstripe Spotnose YB or Gravel Het Clown 50%DG"},{"code":"F4775C","sex":"M","morph":"Mojave Redstripe Clown 50%DG"},{"code":"F4776C","sex":"F","morph":"Mojave Redstripe YB or Gravel Clown 50%DG"},{"code":"F4777C","sex":"F","morph":"Confusion Lavender Het Pied"},{"code":"F4778C","sex":"M","morph":"Blackhead Lavender Het Pied"},{"code":"F4779C","sex":"M","morph":"Confusion Lavender Het Pied"},{"code":"F4780C","sex":"M","morph":"Wookie Mojave YB Het Clown"},{"code":"F4781C","sex":"M","morph":"Wookie Mojave YB Pinstripe Het Clown"},{"code":"F4782C","sex":"M","morph":"Wookie YB Pinstripe Clown"},{"code":"F4783C","sex":"F","morph":"Mojave YB Pinstripe Clown"},{"code":"F4784C","sex":"M","morph":"Wookie Mojave YB Clown"},{"code":"F4785C","sex":"F","morph":"Wookie Mojave YB Pinstripe Clown"},{"code":"F4786C","sex":"M","morph":"Chocolate Het Clown 50%Albino"},{"code":"F4787C","sex":"M","morph":"Cinnamon Chocolate Het Clown 50%Albino"},{"code":"F4788C","sex":"M","morph":"Confusion Leopard Spotnose Het Clown 50%Albino"},{"code":"F4789C","sex":"F","morph":"Confusion Chocolate Leopard Clown 50%Albino"},{"code":"F4790C","sex":"M","morph":"Confusion Lavender"},{"code":"F4791C","sex":"M","morph":"Confusion Lavender"},{"code":"F4792C","sex":"F","morph":"Lavender"},{"code":"F4793C","sex":"F","morph":"Confusion Blackhead Lavender"},{"code":"F4794C","sex":"F","morph":"Leopard DH DG Pied"},{"code":"F4795C","sex":"F","morph":"Leopard DH DG Pied"},{"code":"F4796C","sex":"F","morph":"Blackpastel Leopard DH DG Pied"},{"code":"F4797C","sex":"M","morph":"Blackpastel Leopard Pied Het DG"},{"code":"F4798C","sex":"M","morph":"Leopard Pied Het DG"},{"code":"F4799C","sex":"M","morph":"Leopard Pied Het DG"},{"code":"F4801C","sex":"M","morph":"YB Het Pied"},{"code":"F4802C","sex":"F","morph":"OD Ivory Pied Pos Calico"},{"code":"F4803C","sex":"M","morph":"Ivory Pied"},{"code":"F4804C","sex":"F","morph":"Enchi Spotnose Het Clown 50%Albino"},{"code":"F4805C","sex":"F","morph":"Banana Confusion Spotnose Het Clown 50%Albino"},{"code":"F4806C","sex":"F","morph":"Chocolate Confusion Leopard Lesser Clown 50%Albino"},{"code":"F4807C","sex":"M","morph":"Enchi Spotnose Clown 50%Albino"},{"code":"F4808C","sex":"F","morph":"Banana Lesser Chocolate Confusion Clown 50%Albino"},{"code":"F4809C","sex":"F","morph":"Enchi DH DG Clown 66%Hypo 50%Pied"},{"code":"F4810C","sex":"F","morph":"Enchi Super Pastel DG Het Clown 66%Hypo 50%Pied"},{"code":"F4811C","sex":"F","morph":"Leopard Butter Enchi Pastel Hypo DH DG Clown 50%Pied"},{"code":"F4812C","sex":"M","morph":"Leopard Butter DG Het Clown 66%Hypo 50%Pied"},{"code":"F4813C","sex":"F","morph":"Leopard Butter Enchi Pastel Hypo DG Het Clown 50%Pied"},{"code":"F4814C","sex":"F","morph":"Enchi Pastel DH DG Clown 66%Hypo 50%Pied"},{"code":"F4815C","sex":"F","morph":"Leopard Butter Pastel DG Het Clown 66%Hypo 50%Pied"},{"code":"F4816C","sex":"M","morph":"Leopard Enchi Pastel DH DG Clown 66%Hypo 50%Pied"},{"code":"F4817C","sex":"F","morph":"Chocolate Confusion Leopard Lesser Het Clown 66%Albino"},{"code":"F4818C","sex":"F","morph":"Confusion Leopard Spotnose Het Clown 66%Albino"},{"code":"F4819C","sex":"M","morph":"Confusion Batman 66%Albino"},{"code":"F4820C","sex":"F","morph":"Leopard Chocolate Albino Clown"},{"code":"F4823C","sex":"F","morph":"Confusion Chocolate Leopard Albino Clown"},{"code":"F4824C","sex":"F","morph":"Leopard Enchi Calico YB Het Clown"},{"code":"F4825C","sex":"F","morph":"Leopard YB Calico Het Clown"},{"code":"F4826C","sex":"M","morph":"Banana Enchi Calico Het Clown"},{"code":"F4827C","sex":"M","morph":"Banana Leopard Enchi YB Het Clown"},{"code":"F4828C","sex":"M","morph":"Banana Leopard Enchi Calico YB Het Clown"},{"code":"F4829C","sex":"M","morph":"Banana Enchi Calico YB Het Clown"},{"code":"F4830C","sex":"F","morph":"Pied Het MJ Axanthic"},{"code":"F4831C","sex":"F","morph":"Pied Het MJ Axanthic"},{"code":"F4833C","sex":"F","morph":"Lightning"},{"code":"F4834C","sex":"M","morph":"Pastel DH Clown Pied 66%DG"},{"code":"F4835C","sex":"F","morph":"OD Leopard DH Clown Pied 66%DG"},{"code":"F4836C","sex":"M","morph":"Pastel Pied Het Clown 66%DG"},{"code":"F4837C","sex":"F","morph":"Pastel Pied Het Clown 66%DG"},{"code":"F4838C","sex":"F","morph":"Leopard Pastel Pied Het Clown 66%DG"},{"code":"F4839C","sex":"M","morph":"Leopard Pied Het Clown 66%DG"},{"code":"F4840C","sex":"M","morph":"Blackhead Lavender"},{"code":"F4841C","sex":"F","morph":"Confusion Lavender"},{"code":"F4842C","sex":"F","morph":"Lavender"},{"code":"F4843C","sex":"M","morph":"Blackpastel Ultramel"},{"code":"F4844C","sex":"F","morph":"Blackpastel Ultramel"},{"code":"F4845C","sex":"F","morph":"Blackhead Leopard Mojave Ultramel"},{"code":"F4846C","sex":"M","morph":"Leopard YB DH DG Clown 66%Pied 50%Hypo"},{"code":"F4847C","sex":"M","morph":"Pinstripe DH DG Clown 66%Pied 50%Hypo"},{"code":"F4848C","sex":"F","morph":"Leopard Pinstripe DH DG Clown 66%Pied 50%Hypo"},{"code":"F4849C","sex":"F","morph":"Pinstripe Clown Het DG 66%Pied 50%Hypo"},{"code":"F4850C","sex":"F","morph":"Leopard YB Clown Het DG 66%Pied 50%Hypo"},{"code":"F4851C","sex":"M","morph":"Clown Pied Het DG 50%Hypo"},{"code":"F4852C","sex":"F","morph":"Leopard Pinstripe Clown Pied Het DG 50%Hypo"},{"code":"F4854C","sex":"F","morph":"Chocolate DH Lavender Clown 50%Albino"},{"code":"F4855C","sex":"M","morph":"Chocolate DH Lavender Clown 50%Albino"},{"code":"F4856C","sex":"M","morph":"Confusion Chocolate DH Lavender Clown 50%Albino"},{"code":"F4857C","sex":"F","morph":"Confusion Chocolate Leopard DH Lavender Clown 50%Albino"},{"code":"F4858C","sex":"F","morph":"Spotnose Clown Het Lavender 50%Albino"},{"code":"F4859C","sex":"F","morph":"Spotnose Clown Het Lavender 50%Albino"},{"code":"F4860C","sex":"F","morph":"Spotnose Clown Het Lavender 50%Albino"},{"code":"F4861C","sex":"F","morph":"Spotnose Clown Het Lavender 50%Albino"},{"code":"F4862C","sex":"M","morph":"Leopard Spotnose Redstripe DH DG Clown"},{"code":"F4863C","sex":"M","morph":"Leopard Spotnose Redstripe YB DH DG Clown"},{"code":"F4864C","sex":"F","morph":"Leopard Spotnose Redstripe YB DG Het Clown"},{"code":"F4865C","sex":"M","morph":"Spotnose YB DG Het Clown"},{"code":"F4866C","sex":"F","morph":"Redstripe Spotnose YB DG Het Clown"},{"code":"F4867C","sex":"F","morph":"Spotnose YB Clown Het DG"},{"code":"F4868C","sex":"F","morph":"Spotnose YB DG Clown"},{"code":"F4869C","sex":"F","morph":"Blackhead Phantom 66%Clown"},{"code":"F4870C","sex":"F","morph":"Blackhead Phantom Leopard 66%Clown"},{"code":"F4871C","sex":"F","morph":"Blackhead Phantom Leopard 66%Clown"},{"code":"F4872C","sex":"F","morph":"Blackhead Phantom Pastel Clown"},{"code":"F4873C","sex":"M","morph":"Blackhead Phantom Clown"},{"code":"F4874C","sex":"M","morph":"Blackhead Phantom Leopard Clown"},{"code":"F4875C","sex":"M","morph":"Enchi Het Pied"},{"code":"F4876C","sex":"F","morph":"OD Enchi Phantom YB Het Pied"},{"code":"F4877C","sex":"M","morph":"OD Enchi YB Het Pied"},{"code":"F4878C","sex":"F","morph":"Phantom Enchi YB Pied"},{"code":"F4879C","sex":"M","morph":"Blackhead Chocolate Clown 50%Albino"},{"code":"F4880C","sex":"M","morph":"Confusion Chocolate Clown 50%Albino"},{"code":"F4881C","sex":"F","morph":"Confusion Blackhead Spotnose Clown 50%Albino"},{"code":"F4882C","sex":"M","morph":"Confusion Chocolate Leopard Clown 50%Albino"},{"code":"F4883C","sex":"M","morph":"Confusion Chocolate Leopard Blackhead Clown 50%Albino"},{"code":"F4884C","sex":"M","morph":"Enchi YB Het Pied"},{"code":"F4885C","sex":"F","morph":"Ivory Pied"}];
let _tradeItems = [];
let _tradeExpenses = [];
let _tradeSaveTimer = null;
let _tradeLoaded = false;
let _tradeGradeParams = {sMin:0,aMin:0,bMin:0};

function imTradeMoney(n, currency='TWD') {
  const v = Number(n)||0;
  if (currency === 'JPY') return '¥' + Math.round(v).toLocaleString('ja-JP');
  if (currency === 'USD') return 'US$' + v.toLocaleString('en-US', {maximumFractionDigits:2});
  if (currency === 'KRW') return '₩' + Math.round(v).toLocaleString('ko-KR');
  return 'NT$' + Math.round(v).toLocaleString('zh-TW');
}
function imTradeEsc(s) {
  return String(s??'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function imTradeSeedItems() {
  return TRADE_SEED.map(s => ({...s, grade:'', cost:0, retail:0, japanWholesale:0, morphMarket:0, scaleSwap:0, note:''}));
}
function imTradeExpenseId() {
  return 'te_' + Date.now().toString(36) + Math.random().toString(36).slice(2,7);
}
function imTradeDefaultExpenses() {
  return [
    {id:imTradeExpenseId(), name:'國際運費', amount:0, currency:'TWD', rate:1},
    {id:imTradeExpenseId(), name:'檢疫／報關', amount:0, currency:'TWD', rate:1},
    {id:imTradeExpenseId(), name:'代購／貿易商費用', amount:0, currency:'TWD', rate:1},
    {id:imTradeExpenseId(), name:'國內運費', amount:0, currency:'TWD', rate:1}
  ];
}
function imTradeMergeSavedItems(saved) {
  const map = new Map((Array.isArray(saved)?saved:[]).map(x=>[String(x.code||''),x]));
  return TRADE_SEED.map(base => {
    const old = map.get(base.code) || {};
    return {
      ...base,
      grade:String(old.grade||''),
      cost:Number(old.cost)||0,
      retail:Number(old.retail)||0,
      japanWholesale:Number(old.japanWholesale)||0,
      morphMarket:Number(old.morphMarket)||0,
      scaleSwap:Number(old.scaleSwap)||0,
      note:String(old.note||'')
    };
  });
}
async function imTradeLoadData() {
  try {
    const snap = await getDoc(doc(db2,'im_cost_params',TRADE_DOC_ID));
    const d = snap.exists() ? (snap.data()||{}) : {};
    _tradeItems = imTradeMergeSavedItems(d.items);
    _tradeExpenses = Array.isArray(d.expenses) && d.expenses.length ? d.expenses.map(x=>{
      const amount = Number(x.amount)||0;
      const currency = String(x.currency||'TWD');
      const rate = Number(x.rate)||1;
      return {
        id:String(x.id||imTradeExpenseId()),
        name:String(x.name||''),
        amount: currency === 'TWD' ? amount : Math.round(amount * rate),
        currency:'TWD',
        rate:1
      };
    }) : imTradeDefaultExpenses();
    _tradeLoaded = true;
    const n=document.getElementById('trade-batch-name'); if(n) n.value=d.batchName||'2026-09-29 球蟒批次';
    const r=document.getElementById('trade-route'); if(r) r.value=d.route||'';
    const b=document.getElementById('trade-base-cost'); if(b) b.value=Number(d.baseCost)||0;
    const note=document.getElementById('trade-batch-note'); if(note) note.value=d.batchNote||'';
    _tradeGradeParams = {
      sMin:Number(d.gradeParams?.sMin)||0,
      aMin:Number(d.gradeParams?.aMin)||0,
      bMin:Number(d.gradeParams?.bMin)||0
    };
    const gs=document.getElementById('trade-grade-s-min'); if(gs) gs.value=_tradeGradeParams.sMin||'';
    const ga=document.getElementById('trade-grade-a-min'); if(ga) ga.value=_tradeGradeParams.aMin||'';
    const gb=document.getElementById('trade-grade-b-min'); if(gb) gb.value=_tradeGradeParams.bMin||'';
  } catch(e) {
    console.error('進出口管理載入失敗',e);
    _tradeItems = imTradeSeedItems();
    _tradeExpenses = imTradeDefaultExpenses();
    _tradeLoaded = true;
    window.showToast?.('⚠️ 進出口資料載入失敗，先顯示預設清單');
  }
}
function imTradePayload() {
  return {
    items:_tradeItems.map(x=>({
      code:x.code, sex:x.sex, morph:x.morph, grade:x.grade||'',
      cost:Number(x.cost)||0, retail:Number(x.retail)||0,
      japanWholesale:Number(x.japanWholesale)||0, morphMarket:Number(x.morphMarket)||0,
      scaleSwap:Number(x.scaleSwap)||0,
      note:String(x.note||'')
    })),
    expenses:_tradeExpenses,
    batchName:document.getElementById('trade-batch-name')?.value?.trim() || '2026-09-29 球蟒批次',
    route:document.getElementById('trade-route')?.value?.trim() || '',
    baseCost:Number(document.getElementById('trade-base-cost')?.value)||0,
    batchNote:document.getElementById('trade-batch-note')?.value || '',
    gradeParams:{
      sMin:Number(_tradeGradeParams.sMin)||0,
      aMin:Number(_tradeGradeParams.aMin)||0,
      bMin:Number(_tradeGradeParams.bMin)||0
    },
    updatedAt:new Date().toISOString()
  };
}
async function imTradePersist(showMessage=false) {
  if(!_tradeLoaded) return;
  try {
    await setDoc(doc(db2,'im_cost_params',TRADE_DOC_ID), imTradePayload(), {merge:true});
    if(showMessage) window.showToast?.('✅ 進出口管理已儲存');
  } catch(e) {
    console.error('進出口管理儲存失敗',e);
    if(showMessage) window.showToast?.('❌ 儲存失敗：'+e.message);
  }
}
window.imTradeScheduleSave = function() {
  clearTimeout(_tradeSaveTimer);
  _tradeSaveTimer=setTimeout(()=>imTradePersist(false),600);
};
window.imTradeSaveNow = async function() {
  clearTimeout(_tradeSaveTimer);
  await imTradePersist(true);
};
function imTradeGradeParamsValid() {
  const {sMin,aMin,bMin} = _tradeGradeParams;
  return sMin>0 && aMin>0 && bMin>0 && sMin>aMin && aMin>bMin;
}
function imTradeGradeForTarget(target) {
  target = Number(target)||0;
  if(!imTradeGradeParamsValid() || target<=0) return '';
  if(target >= _tradeGradeParams.sMin) return 'S';
  if(target >= _tradeGradeParams.aMin) return 'A';
  if(target >= _tradeGradeParams.bMin) return 'B';
  return 'C';
}
function imTradeApplyAutoGrades() {
  if(!imTradeGradeParamsValid()) return false;
  _tradeItems.forEach(x => {
    x.grade = imTradeGradeForTarget(imTradeTargetPrice(x));
  });
  return true;
}
window.imTradeGradeSettingsChanged = function() {
  _tradeGradeParams = {
    sMin:Number(document.getElementById('trade-grade-s-min')?.value)||0,
    aMin:Number(document.getElementById('trade-grade-a-min')?.value)||0,
    bMin:Number(document.getElementById('trade-grade-b-min')?.value)||0
  };
  if(_tradeGradeParams.sMin || _tradeGradeParams.aMin || _tradeGradeParams.bMin) {
    if(!imTradeGradeParamsValid()) {
      window.showToast?.('⚠️ 分級門檻需符合 S > A > B，且都大於 0');
      imTradeScheduleSave();
      return;
    }
    imTradeApplyAutoGrades();
    imTradeRenderTable();
    imTradeUpdateSummary();
    window.showToast?.('✅ 已依目標價自動分級');
  }
  imTradeScheduleSave();
};
window.imTradeAutoGradeAll = function() {
  _tradeGradeParams = {
    sMin:Number(document.getElementById('trade-grade-s-min')?.value)||0,
    aMin:Number(document.getElementById('trade-grade-a-min')?.value)||0,
    bMin:Number(document.getElementById('trade-grade-b-min')?.value)||0
  };
  if(!imTradeGradeParamsValid()) {
    window.showToast?.('⚠️ 請先設定有效門檻：S > A > B > 0');
    return;
  }
  imTradeApplyAutoGrades();
  imTradeRenderTable();
  imTradeUpdateSummary();
  imTradeScheduleSave();
  window.showToast?.('✅ 145 隻已依目標價重新分級');
};

window.imTradeSetGrade = function(code, grade) {
  const row=_tradeItems.find(x=>x.code===code); if(!row)return;
  row.grade = row.grade===grade ? '' : grade;
  imTradeRenderTable();
  imTradeUpdateSummary();
  imTradeScheduleSave();
};
window.imTradeUpdateField = function(code,key,value) {
  const row=_tradeItems.find(x=>x.code===code); if(!row)return;
  row[key] = ['cost','japanWholesale','morphMarket','scaleSwap'].includes(key) ? (Number(value)||0) : value;
  if(key==='cost') {
    imTradeRecalculateTargets();
    imTradeRenderTable();
  }
  imTradeUpdateSummary();
  imTradeScheduleSave();
};
function imTradeExtraTotal() {
  return _tradeExpenses.reduce((sum,x)=>sum+(Number(x.amount)||0),0);
}
function imTradeMarketTotal() {
  return _tradeItems.reduce((sum,x)=>sum+(Number(x.cost)||0),0);
}
function imTradeAllocatedExtra(item) {
  const market = Number(item?.cost)||0;
  const totalMarket = imTradeMarketTotal();
  const extra = imTradeExtraTotal();
  if(market <= 0 || totalMarket <= 0 || extra <= 0) return 0;
  return extra * (market / totalMarket);
}
function imTradeTargetPrice(item) {
  const market = Number(item?.cost)||0;
  if(market <= 0) return 0;
  return Math.round(market + imTradeAllocatedExtra(item));
}
function imTradeRecalculateTargets() {
  _tradeItems.forEach(x => { x.retail = imTradeTargetPrice(x); });
  imTradeApplyAutoGrades();
}

window.imTradeRenderTable = function() {
  const body=document.getElementById('trade-table-body'); if(!body)return;
  const q=(document.getElementById('trade-search')?.value||'').trim().toLowerCase();
  const sex=document.getElementById('trade-sex-filter')?.value||'';
  const grade=document.getElementById('trade-grade-filter')?.value||'';
  const rows=_tradeItems.filter(x=>{
    const okQ=!q || (x.code+' '+x.morph).toLowerCase().includes(q);
    const okSex=!sex || x.sex===sex;
    const okGrade=!grade || (grade==='none' ? !x.grade : x.grade===grade);
    return okQ && okSex && okGrade;
  });
  const count=document.getElementById('trade-filter-count'); if(count)count.textContent=rows.length+' 隻';
  body.innerHTML=rows.map(x=>`<tr>
    <td><strong>${imTradeEsc(x.code)}</strong></td>
    <td>${x.sex==='F'?'♀ 母':'♂ 公'}</td>
    <td class="trade-morph">${imTradeEsc(x.morph)}</td>
    <td><div class="grade-group">${['S','A','B','C'].map(g=>`<button class="grade-btn ${x.grade===g?'active':''}" onclick="imTradeSetGrade('${x.code}','${g}')">${g}</button>`).join('')}</div></td>
    <td><input class="trade-input" type="number" min="0" step="1" value="${Number(x.cost)||''}" placeholder="0" title="市場價（NT$）" onchange="imTradeUpdateField('${x.code}','cost',this.value)"></td>
    <td><input class="trade-input" type="number" min="0" step="1" value="${imTradeTargetPrice(x)||''}" placeholder="自動" readonly title="目標價 = 市場價 + 額外費用按市場價占比攤提"></td>
    <td><input class="trade-input" type="number" min="0" step="1" value="${Number(x.japanWholesale)||''}" placeholder="0" title="日本批發價（JPY）" oninput="imTradeUpdateField('${x.code}','japanWholesale',this.value)"></td>
    <td><input class="trade-input" type="number" min="0" step="0.01" value="${Number(x.morphMarket)||''}" placeholder="0" title="MorphMarket 市場價（USD）" oninput="imTradeUpdateField('${x.code}','morphMarket',this.value)"></td>
    <td><input class="trade-input" type="number" min="0" step="1" value="${Number(x.scaleSwap)||''}" placeholder="0" title="ScaleSwap 價格（NT$）" oninput="imTradeUpdateField('${x.code}','scaleSwap',this.value)"></td>
    <td><input class="trade-input" value="${imTradeEsc(x.note)}" placeholder="備註" oninput="imTradeUpdateField('${x.code}','note',this.value)"></td>
  </tr>`).join('');
};
function imTradeExpenseTwd(x) {
  return Number(x.amount)||0;
}
window.imTradeRenderExpenses = function() {
  const el=document.getElementById('trade-expenses'); if(!el)return;
  el.innerHTML=_tradeExpenses.map((x,i)=>`<div class="expense-row">
    <input class="form-input" style="padding:8px" value="${imTradeEsc(x.name)}" placeholder="費用名稱" oninput="imTradeUpdateExpense(${i},'name',this.value)">
    <input class="form-input" style="padding:8px" type="number" min="0" step="1" value="${Number(x.amount)||''}" placeholder="0" title="金額一律以新台幣記錄" oninput="imTradeUpdateExpense(${i},'amount',this.value)">
    <button class="btn-small" style="color:#a11;padding:7px" onclick="imTradeRemoveExpense(${i})">×</button>
  </div>`).join('') || '<div style="font-size:11px;color:var(--muted);padding:8px 0">尚無額外支出。</div>';
};
window.imTradeAddExpense = function() {
  _tradeExpenses.push({id:imTradeExpenseId(),name:'',amount:0,currency:'TWD',rate:1});
  imTradeRecalculateTargets();
  imTradeRenderExpenses(); imTradeRenderTable(); imTradeUpdateSummary(); imTradeScheduleSave();
};
window.imTradeRemoveExpense = function(i) {
  _tradeExpenses.splice(i,1);
  imTradeRecalculateTargets();
  imTradeRenderExpenses(); imTradeRenderTable(); imTradeUpdateSummary(); imTradeScheduleSave();
};
window.imTradeUpdateExpense = function(i,key,value) {
  if(!_tradeExpenses[i])return;
  _tradeExpenses[i][key]= key==='amount' ? (Number(value)||0) : value;
  _tradeExpenses[i].currency='TWD';
  _tradeExpenses[i].rate=1;
  imTradeRecalculateTargets();
  imTradeRenderTable(); imTradeUpdateSummary(); imTradeScheduleSave();
};
window.imTradeLedgerChanged = function() {
  imTradeUpdateSummary(); imTradeScheduleSave();
};
window.imTradeUpdateSummary = function() {
  const totalCost=imTradeMarketTotal();
  const extra=imTradeExtraTotal();
  imTradeRecalculateTargets();
  const totalRetail=_tradeItems.reduce((s,x)=>s+imTradeTargetPrice(x),0);
  const graded=_tradeItems.filter(x=>x.grade).length;
  const base=Number(document.getElementById('trade-base-cost')?.value)||0;
  const batch=base+extra;

  const byGrade={S:0,A:0,B:0,C:0};
  _tradeItems.forEach(x=>{if(byGrade[x.grade]!==undefined)byGrade[x.grade]++;});

  const set=(id,v)=>{const e=document.getElementById(id);if(e)e.textContent=v;};
  set('trade-sum-count',String(_tradeItems.length));
  set('trade-sum-graded',`${graded} / ${_tradeItems.length}`);
  set('trade-sum-cost',imTradeMoney(totalCost));
  set('trade-sum-retail',imTradeMoney(totalRetail));
  set('trade-sum-batch',imTradeMoney(batch));

  const el=document.getElementById('trade-ledger-summary');
  if(el) el.innerHTML=`
    <div style="display:grid;gap:9px">
      <div style="background:var(--cream);padding:12px;border-radius:7px"><small style="color:var(--muted)">基礎貨款</small><div style="font-size:20px;font-weight:800;color:var(--brown)">${imTradeMoney(base)}</div></div>
      <div style="display:flex;justify-content:space-between;font-size:12px"><span>額外支出</span><strong>${imTradeMoney(extra)}</strong></div>
      <div style="border-top:1px solid rgba(181,115,58,.18);padding-top:10px"><small style="color:var(--muted)">本批總成本</small><div style="font-size:26px;font-weight:800;color:var(--brown)">${imTradeMoney(batch)}</div></div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin-top:4px">
        ${['S','A','B','C'].map(g=>`<div style="text-align:center;background:#faf7f2;border-radius:6px;padding:8px 4px"><div style="font-size:10px;color:var(--muted)">${g}級</div><strong>${byGrade[g]}</strong></div>`).join('')}
      </div>
      <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin-top:2px"><span>市場價合計</span><span>${imTradeMoney(totalCost)}</span></div>
      <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--muted)"><span>目標價合計</span><span>${imTradeMoney(totalRetail)}</span></div>
    </div>`;
};
window.imTradeLoadPage = async function() {
  if(!_tradeLoaded) await imTradeLoadData();
  const gs=document.getElementById('trade-grade-s-min'); if(gs && !gs.value) gs.value=_tradeGradeParams.sMin||'';
  const ga=document.getElementById('trade-grade-a-min'); if(ga && !ga.value) ga.value=_tradeGradeParams.aMin||'';
  const gb=document.getElementById('trade-grade-b-min'); if(gb && !gb.value) gb.value=_tradeGradeParams.bMin||'';
  imTradeRecalculateTargets();
  imTradeRenderTable();
  imTradeRenderExpenses();
  imTradeUpdateSummary();
};

// ── FEMALE KPI PAGE ───────────────────────────────
const BALL_PYTHON_AVG_EGGS = 6;

function imKpiSpeciesType(f) {
  const s = String(f?.species || '').toLowerCase().trim();
  if (s === '球蟒' || s === 'ball_python' || s.includes('ball python')) return 'ball_python';
  if (s === '豹紋守宮' || s === 'leopard_gecko' || s.includes('leopard')) return 'leopard_gecko';
  return 'other';
}

function imKpiNormalizeDate(v) {
  const raw = String(v || '').trim();
  if (!raw) return '';
  const m = raw.match(/((?:19|20)\d{2})[\/-](\d{1,2})[\/-](\d{1,2})/);
  if (!m) return '';
  return `${m[1]}-${String(m[2]).padStart(2,'0')}-${String(m[3]).padStart(2,'0')}`;
}

function imKpiYearOf(date) {
  return imKpiNormalizeDate(date).slice(0,4);
}

// T-0078：產蛋紀錄的格式和規則都在 egg-hatch.mjs（多了孵化結果 hatches）
const imKpiRecords = f => eggRecords(f);

function imKpiSummary(records) {
  const totalEggs = records.reduce((a,r)=>a+r.totalEggs,0);
  const badEggs = records.reduce((a,r)=>a+Math.min(r.badEggs,r.totalEggs),0);
  const goodEggs = Math.max(0,totalEggs-badEggs);
  const quality = totalEggs > 0 ? (goodEggs/totalEggs)*100 : 0;
  return {totalEggs,badEggs,goodEggs,quality,clutches:records.length};
}

function imBallPythonKpi(summary) {
  if (!summary.totalEggs) return {score:null, grade:'—', quantityScore:0};
  // 100 代表達到球蟒平均產蛋基準，不是滿分。
  // 低於平均：按比例計分；高於平均：仍可持續加分，但超額部分採 50% 斜率，避免分數失真暴衝。
  const ratio = summary.totalEggs / BALL_PYTHON_AVG_EGGS;
  const quantityScore = ratio <= 1
    ? ratio * 100
    : 100 + (ratio - 1) * 50;
  const score = Math.round(quantityScore * 0.60 + summary.quality * 0.40);
  const grade = score >= 120 ? 'S+' : score >= 100 ? 'S' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : 'D';
  return {score,grade,quantityScore};
}

window.imRenderKPI = async () => {
  await imLoadSalesFast(false); // T-0078：連銷售一起讀，以前登記過的小蛇才對得回產蛋紀錄
  const ownerF = document.getElementById('kpi-f-owner')?.value||'';
  const yearF = document.getElementById('kpi-f-year')?.value||'';
  const q = (document.getElementById('kpi-q')?.value||'').trim().toLowerCase();
  const today = todayTW(), rows = [...(IM.sales||[]), ...(IM.animals||[])];

  const years = [...new Set(IM.females.flatMap(f=>imKpiRecords(f).map(r=>imKpiYearOf(r.date))).filter(Boolean))].sort().reverse();
  const yrSel = document.getElementById('kpi-f-year');
  if (yrSel) {
    const cur = yrSel.value;
    yrSel.innerHTML = '<option value="">全部年份</option>'+years.map(y=>`<option value="${y}" ${y===cur?'selected':''}>${y}</option>`).join('');
    if (cur && !years.includes(cur)) yrSel.value = '';
  }

  const females = IM.females.filter(r => (!ownerF||r.owner===ownerF) && (!q||[r.gene,r.nameZh,r.selfBreedId,r.saleId,r.owner].join(' ').toLowerCase().includes(q))).sort((a,b) => {
    const aAll = imKpiRecords(a);
    const bAll = imKpiRecords(b);
    const aRecords = yearF ? aAll.filter(r=>imKpiYearOf(r.date)===yearF) : aAll;
    const bRecords = yearF ? bAll.filter(r=>imKpiYearOf(r.date)===yearF) : bAll;
    const aLegacy = !aAll.length && ((Math.max(0, Number(a.totalEggs||0)||0) > 0) || (Math.max(0, Number(a.deadFetus ?? a.slugs ?? 0)||0) > 0));
    const bLegacy = !bAll.length && ((Math.max(0, Number(b.totalEggs||0)||0) > 0) || (Math.max(0, Number(b.deadFetus ?? b.slugs ?? 0)||0) > 0));
    const aHasData = aRecords.length > 0 || (!yearF && aLegacy);
    const bHasData = bRecords.length > 0 || (!yearF && bLegacy);
    if (aHasData !== bHasData) return aHasData ? -1 : 1;

    // 同一資料狀態下依年齡由大到小：優先從 birth 萃取年份，沒有才讀 year。
    const ageYear = (row) => {
      const raw = String(row?.year || row?.birth || '').trim();
      const m = raw.match(/(?:19|20)\d{2}/);
      return m ? Number(m[0]) : null;
    };
    const ay = ageYear(a);
    const by = ageYear(b);
    const aHasYear = ay !== null;
    const bHasYear = by !== null;
    if (aHasYear !== bHasYear) return aHasYear ? -1 : 1;
    if (aHasYear && bHasYear && ay !== by) return ay - by; // 出生年份越早＝年紀越大＝排前面
    return String(a.gene||'').localeCompare(String(b.gene||''), 'en', {sensitivity:'base'});
  });
  if (!females.length) {
    document.getElementById('im-kpi-panels').innerHTML = `<div style="padding:24px;color:var(--muted)">${q||ownerF?'沒有符合的母蛇':'沒有母蛇資料'}</div>`;
    return;
  }

  let html = '<div style="display:flex;flex-direction:column;gap:10px;align-items:stretch">';
  females.forEach(f => {
    const type = imKpiSpeciesType(f);
    const allRecords = imKpiRecords(f);
    const records = yearF ? allRecords.filter(r=>imKpiYearOf(r.date)===yearF) : allRecords;
    const sum = imKpiSummary(records);
    const ball = type === 'ball_python' ? imBallPythonKpi(sum) : null;
    const legacyTotal = Math.max(0, Number(f.totalEggs||0)||0);
    const legacyBad = Math.max(0, Number(f.deadFetus ?? f.slugs ?? 0)||0);
    const hasLegacy = !allRecords.length && (legacyTotal>0 || legacyBad>0);
    // T-0078：每次產蛋一行，寫預計哪幾天孵化、或孵出幾隻
    const clutches = damClutches(f, { today, rows }).filter(c=>!yearF||imKpiYearOf(c.record.date)===yearF);
    const clutchLines = clutches.slice(0,4).map(({record:r,status})=>`<div class="kpi-clutch" data-state="${status.state==='hatched'&&!status.hatched?'none':status.state}"><b>${r.date?r.date.replace(/-/g,'/'):'日期沒填'}</b> 產蛋${r.totalEggs?` ${r.totalEggs} 顆`:''}${statusText(status)?`<span>${statusText(status)}</span>`:''}</div>`).join('')
      + (clutches.length>4?`<div class="kpi-clutch">還有 ${clutches.length-4} 筆，按「產蛋紀錄」看全部</div>`:'');

    let kpiBlock = '';
    if (type === 'ball_python') {
      kpiBlock = `<div class="kpi-score">
        <div style="font-size:10px;color:var(--muted)">KPI（100 = 標準）</div>
        <div style="font-size:25px;font-weight:800;color:${ball?.score>=120?'#126b38':ball?.score>=100?'#2a6b3a':ball?.score>=85?'var(--copper)':'var(--brown)'}">${ball?.score ?? '—'} <span style="font-size:13px">${ball?.grade||'—'}</span></div>
        <div style="font-size:10px;color:var(--muted)">球蟒平均基準 ${BALL_PYTHON_AVG_EGGS} 顆</div>
      </div>`;
    } else if (type === 'leopard_gecko') {
      kpiBlock = `<div class="kpi-score"><div style="font-size:10px;color:var(--muted)">本期產蛋次數</div><div style="font-size:25px;font-weight:800">${sum.clutches}</div></div>`;
    }

    const num = (label,value,color='') => `<div class="kpi-num"><small>${label}</small><b${color?` style="color:${color}"`:''}>${value}</b></div>`;
    html += `<div class="kpi-dam">
      <div class="kpi-dam-top">
        <div class="kpi-dam-name"><b>${esc(f.gene||'')}</b><small>${ownerSpan(f.owner)} · ${esc(f.species||'')}${f.year?' · '+esc(f.year)+'年':''}</small></div>
        ${num('總蛋數',sum.totalEggs)}${num('有效蛋',sum.goodEggs,'#2a6b3a')}${num('廢蛋',sum.badEggs,sum.badEggs?'#8b0000':'')}${num('有效率',sum.totalEggs?sum.quality.toFixed(1)+'%':'—')}
        ${kpiBlock || '<div></div>'}
      </div>
      <div class="kpi-dam-foot">
        <div class="kpi-clutches">${clutchLines || `<div class="kpi-clutch">${hasLegacy?'舊資料待補產蛋日期':'尚無產蛋紀錄'}</div>`}</div>
        <button class="action-btn" onclick="imOpenKPIEdit('${esc(f._id)}')">產蛋紀錄</button>
      </div>
    </div>`;
  });
  html += '</div>';
  document.getElementById('im-kpi-panels').innerHTML = html;
};

// 一筆產蛋紀錄的編輯列；孵過的在下面寫孵化結果，記錯了可以清掉
function imKpiEditRow(r, status) {
  const line = status ? statusText(status) : '';
  return `<div class="kpi-rec" data-kpi-row data-id="${esc(r.id)}">
      <div><label class="form-label">產蛋日期</label><input class="form-input kpi-rec-date" type="date" value="${r.date}" aria-label="產蛋日期"></div>
      <div><label class="form-label">總蛋數</label><input class="form-input kpi-rec-total" type="number" min="0" inputmode="numeric" value="${r.totalEggs}" aria-label="總蛋數"></div>
      <div><label class="form-label">廢蛋數</label><input class="form-input kpi-rec-bad" type="number" min="0" inputmode="numeric" value="${r.badEggs}" aria-label="廢蛋數"></div>
      <button type="button" class="action-btn danger" onclick="this.closest('[data-kpi-row]').remove()">刪除</button>
      ${line?`<div class="kpi-rec-hatch"><span>${line}</span>${r.hatches?.length?`<button type="button" onclick="imKPIClearHatch(this)">清掉孵化紀錄</button>`:''}</div>`:''}
    </div>`;
}
window.imKPIClearHatch = (btn) => {
  const row = btn.closest('[data-kpi-row]');
  row.dataset.clearHatch = '1';
  btn.closest('.kpi-rec-hatch').textContent = '孵化紀錄會在儲存後清掉';
};

window.imOpenKPIEdit = (femaleId) => {
  const f = IM.females.find(x=>x._id===femaleId);
  if (!f) return;
  const type = imKpiSpeciesType(f);
  const clutches = damClutches(f, { today: todayTW(), rows: [...(IM.sales||[]), ...(IM.animals||[])] });
  const legacy = legacyEggs(f);
  const days = INCUBATION[speciesKey(f.species)];
  const intro = [type==='ball_python'?'球蟒：同一年度最多一筆產蛋紀錄。':type==='leopard_gecko'?'豹紋守宮：同一年可記錄多次產蛋。':'',
    days?`填了產蛋日期會算大約哪幾天孵化（${days.min}～${days.max} 天）。`:''].filter(Boolean).join('');

  document.getElementById('im-modal-body').innerHTML = `
    <div class="im-modal-title">產蛋紀錄 — ${esc((f.gene||'').substring(0,38))}</div>
    <div style="font-size:11px;color:var(--muted);margin:-10px 0 14px">${intro}</div>
    ${legacy?`<div class="im-alert" style="margin-bottom:12px">⚠️ 這隻有舊 KPI 數字：總蛋 ${legacy.totalEggs}、廢蛋 ${legacy.badEggs}。請補上產蛋日期後儲存，系統會轉成正式年度紀錄。</div>`:''}
    <div id="kpi-record-list" data-opened="${esc(JSON.stringify(clutches.map(c=>c.record.id)))}">${clutches.map(c=>imKpiEditRow(c.record,c.status)).join('')}</div>
    <div class="kpi-new">
      <div style="font-size:12px;font-weight:700;margin-bottom:9px">新增產蛋紀錄</div>
      <div class="kpi-rec kpi-rec-new">
        <div><label class="form-label" for="kpi-new-date">產蛋日期</label><input class="form-input" id="kpi-new-date" type="date"></div>
        <div><label class="form-label" for="kpi-new-total">總蛋數</label><input class="form-input" id="kpi-new-total" type="number" min="0" inputmode="numeric" value="${legacy?.totalEggs||0}"></div>
        <div><label class="form-label" for="kpi-new-bad">廢蛋數</label><input class="form-input" id="kpi-new-bad" type="number" min="0" inputmode="numeric" value="${legacy?.badEggs||0}"></div>
      </div>
      <button type="button" class="action-btn" style="margin-top:9px;width:100%" onclick="imKPIAddRecord('${esc(femaleId)}')">＋ 再加一筆</button>
    </div>
    <div class="im-form-actions">
      <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
      <button class="submit-btn" id="kpi-save-btn" style="width:auto;padding:8px 24px" onclick="imSaveKPIData('${esc(femaleId)}')">儲存</button>
    </div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};

// 把「新增」那排搬進清單；日期沒填或不對就回傳 false
window.imKPIAddRecord = (femaleId) => {
  const f = IM.females.find(x=>x._id===femaleId);
  if (!f) return false;
  const date = eggDay(document.getElementById('kpi-new-date')?.value);
  const totalEggs = Math.max(0, parseInt(document.getElementById('kpi-new-total')?.value)||0);
  const badEggs = Math.max(0, parseInt(document.getElementById('kpi-new-bad')?.value)||0);
  if (!date) { window.showToast('❌ 請選擇產蛋日期'); return false; }
  if (badEggs > totalEggs) { window.showToast('❌ 廢蛋數不能大於總蛋數'); return false; }
  const existingRows = [...document.querySelectorAll('#kpi-record-list [data-kpi-row]')];
  if (imKpiSpeciesType(f)==='ball_python') {
    const y = date.slice(0,4);
    if (existingRows.some(row=>String(row.querySelector('.kpi-rec-date')?.value||'').slice(0,4)===y)) {
      window.showToast(`❌ 球蟒 ${y} 年已經有產蛋紀錄，請直接修改原紀錄`); return false;
    }
  }
  const id = `egg_${Date.now()}_${Math.random().toString(36).slice(2,7)}`;
  document.getElementById('kpi-record-list').insertAdjacentHTML('beforeend', imKpiEditRow({ id, date, totalEggs, badEggs }));
  document.getElementById('kpi-new-date').value='';
  document.getElementById('kpi-new-total').value='0';
  document.getElementById('kpi-new-bad').value='0';
  return true;
};

window.imSaveKPIData = async (femaleId) => {
  const f = IM.females.find(x=>x._id===femaleId);
  const list = document.getElementById('kpi-record-list'), btn = document.getElementById('kpi-save-btn');
  if (!f || !list || btn?.disabled) return;
  // T-0078：新增那排填了日期、忘了按「再加一筆」也一起存；只填蛋數沒填日期就提醒
  const newDate = document.getElementById('kpi-new-date')?.value;
  if (newDate) { if (!imKPIAddRecord(femaleId)) return; }
  else if (parseInt(document.getElementById('kpi-new-total')?.value) > 0) { window.showToast('❌ 新增的那筆還沒選產蛋日期'); document.getElementById('kpi-new-date')?.focus(); return; }
  const edited = [];
  const seenYears = new Set();
  for (const row of list.querySelectorAll('[data-kpi-row]')) {
    const date = eggDay(row.querySelector('.kpi-rec-date')?.value);
    const totalEggs = Math.max(0, parseInt(row.querySelector('.kpi-rec-total')?.value)||0);
    const badEggs = Math.max(0, parseInt(row.querySelector('.kpi-rec-bad')?.value)||0);
    if (!date) { window.showToast('❌ 每筆產蛋紀錄都必須有日期'); return; }
    if (badEggs > totalEggs) { window.showToast('❌ 廢蛋數不能大於總蛋數'); return; }
    if (imKpiSpeciesType(f)==='ball_python') {
      const y = date.slice(0,4);
      if (seenYears.has(y)) { window.showToast(`❌ 球蟒 ${y} 年只能有一筆產蛋紀錄`); return; }
      seenYears.add(y);
    }
    edited.push({ id: row.dataset.id || `egg_${Date.now()}`, date, totalEggs, badEggs, clearHatch: row.dataset.clearHatch === '1' });
  }
  if (btn) { btn.disabled = true; btn.textContent = '儲存中…'; }
  try {
    // 孵化結果照原本的留著（egg-hatch.mjs 的 mergeEggEdits）
    const data = await saveEggEdits({ sdk: inventorySDK, db: db2, damId: femaleId, edited, openedIds: JSON.parse(list.dataset.opened || '[]') });
    const idx = IM.females.findIndex(x=>x._id===femaleId);
    if (idx>-1) IM.females[idx] = {...IM.females[idx], ...data};
    const latest = data.eggRecords.at(-1), due = latest && !latest.hatches ? hatchWindow(latest.date, f.species) : null;
    const soon = due && daysBetween(todayTW(), due.to) >= 0 ? `，大約 ${shortDay(due.from)}～${shortDay(due.to)} 孵化` : '';
    window.showToast(`✅ 產蛋紀錄已存${soon}`);
    imCloseModal();
    imRenderKPI();
    hatchEggRefresh();
    window.imTodayRefresh?.();
  } catch(e) {
    window.showToast('❌ 儲存失敗：'+e.message);
    if (btn) { btn.disabled = false; btn.textContent = '儲存'; }
  }
};

// ── HATCH REGISTRATION ───────────────────────────
console.log('[HM HATCH] parent-source build: IM-MALES-FEMALES v3');
console.log('[HM HATCH] PARENT SELECT V4 FIXED - internal module active');
const OWNER_MAP = { G:'有剛', C:'宣恩', N:'Neil', X:'內部合作', O:'外部寄售' };
const SPECIES_MAP_HATCH = { PR:'球蟒', BC:'紅尾蚺', LG:'豹紋守宮', PG:'玉米蛇', KS:'王蛇' };
const SPECIES_FULL = { PR:'ball_python', BC:'boa', LG:'leopard_gecko', PG:'corn_snake', KS:'king_snake' };

function hatchParentDisplay(r) {
  const owner = String(r?.owner || '').trim();
  const species = String(r?.species || '').trim();
  const gene = String(r?.gene || '(未填基因)').trim();
  const rawYear = String(r?.birth || r?.year || '');
  const year = rawYear.match(/(?:19|20)\d{2}/)?.[0] || '';
  const code = String(r?.saleId || r?.selfBreedId || '').trim();
  return [owner, species, year ? `${year}年` : '', gene, code].filter(Boolean).join('｜');
}

window.hatchParentSelectionChanged = (which) => {
  const sel = document.getElementById(which === 'sire' ? 'hatch-sire' : 'hatch-dam');
  if (!sel) return;
  const opt = sel.options?.[sel.selectedIndex];
  console.log(`[hatch] ${which} selected`, {
    id: sel.value,
    owner: opt?.dataset?.owner || '',
    species: opt?.dataset?.species || '',
    gene: opt?.dataset?.gene || '',
    code: opt?.dataset?.code || ''
  });
  // T-0077：選了母蛇 → 照交配紀錄帶入公蛇；自己改了公蛇 → 之後換母蛇就不再幫忙換掉
  if (which === 'sire') delete sel.dataset.autoSire;
  hatchParentHints(which === 'dam');
};
// 母蛇、出生日、編號有變：公蛇提示（T-0077）和這胎的產蛋紀錄（T-0078）都重算
function hatchParentHints(fill = false) {
  hatchApplySireSuggestion(fill);
  hatchEggRefresh();
}

// T-0077：出蛋登記依交配紀錄帶入公蛇（規則在 hatch-sire.mjs：只在對得上唯一一隻時才帶）。
// 提示寫在母蛇下面，因為是選了母蛇才帶的。
function hatchSireHintEl() {
  let el = document.getElementById('hatch-sire-hint');
  if (el) return el;
  const group = document.getElementById('hatch-dam')?.closest('.form-group');
  if (!group) return null;
  el = document.createElement('div');
  el.id = 'hatch-sire-hint';
  el.className = 'hatch-sire-hint';
  el.setAttribute('aria-live', 'polite');
  el.hidden = true;
  group.appendChild(el);
  return el;
}
function hatchFlashSire(sel) {
  sel.classList.remove('hatch-filled');
  void sel.offsetWidth;
  sel.classList.add('hatch-filled');
  setTimeout(() => sel.classList.remove('hatch-filled'), 2400);
}
// fill=true：剛選了母蛇，可以幫忙選公蛇；false：只更新提示（換日期、換所有人、選公蛇時）
window.hatchApplySireSuggestion = (fill = false) => {
  const hint = hatchSireHintEl();
  const damSel = document.getElementById('hatch-dam');
  const sireSel = document.getElementById('hatch-sire');
  if (!hint || !damSel || !sireSel) return;
  const say = (text, tone = '') => { hint.textContent = text; hint.dataset.tone = tone; hint.hidden = !text; };
  // 公蛇是上次幫忙帶的、使用者沒自己改過（autoActive）：跟著交配紀錄換；自己選的不動
  const auto = sireSel.dataset.autoSire || '';
  const autoActive = !!auto && sireSel.value === auto;
  if (auto && !autoActive) delete sireSel.dataset.autoSire;
  const opt = damSel.options?.[damSel.selectedIndex];
  const s = damSel.value && opt ? suggestSire({
    dam: { _id: damSel.value, gene: opt.dataset.gene || '', owner: opt.dataset.owner || '' },
    breeding: IM.breeding || [], males: IM.males || [], females: IM.females || [],
    hatchDate: document.getElementById('hatch-date')?.value || '',
  }) : { status: 'none' };
  // 換了母蛇或出生日，原本幫忙帶的公蛇已經對不上：清掉，不留一個沒根據的選擇
  if (autoActive && s.status !== 'one') {
    sireSel.value = '';
    delete sireSel.dataset.autoSire;
  }
  if (s.status === 'one') {
    const id = String(s.male._id);
    const name = s.male.gene + (s.male.owner ? `（${s.male.owner}）` : '');
    const when = s.lastDate ? `最近一次 ${s.lastDate}，共 ${s.times} 次` : `共 ${s.times} 次`;
    const listed = () => [...sireSel.options].some(o => o.value === id);
    // 剛選母蛇而公蛇是空的、或公蛇是上次幫忙帶的，才幫忙選；使用者清空的不會在換日期時又被填回去
    if (autoActive || (fill && !sireSel.value)) {
      const ownerSel = document.getElementById('hatch-sire-owner');
      if (!listed() && ownerSel && !ownerSel.disabled) { ownerSel.value = s.male.owner || ''; hatchRefreshParentOptions('sire'); }
      if (listed()) {
        sireSel.value = id;
        sireSel.dataset.autoSire = id;
        hatchFlashSire(sireSel);
        return say(`🔗 公蛇已照交配紀錄帶入：${name}。${when}；不對可以在上面改`, 'ok');
      }
      sireSel.value = '';
      delete sireSel.dataset.autoSire;
      return say(`交配紀錄是跟 ${name} 配；牠是別人的公蛇，要選牠請把最上面的所有人改成「內部合作」`, 'warn');
    }
    if (!sireSel.value) return say(`交配紀錄是跟 ${name} 配。${when}`);
    if (sireSel.value === id) return say(`${sireSel.dataset.autoSire === id ? '🔗 公蛇已照交配紀錄帶入' : '✓ 公蛇跟交配紀錄一樣'}：${name}。${when}`, 'ok');
    return say(`⚠ 交配紀錄是跟 ${name} 配，跟上面選的公蛇不一樣，請再確認`, 'warn');
  }
  if (s.status === 'many') return say(`這段時間跟 ${s.genes.length} 隻公蛇配過：${s.genes.join('、')}。請在上面自己選`, 'warn');
  if (s.status === 'dam-ambiguous') return say('有同名的母蛇，交配紀錄分不出是哪一隻，請在上面自己選公蛇');
  if (s.status === 'male-ambiguous') return say(`交配紀錄的公蛇「${s.gene}」有同名的不只一隻，請在上面自己選`);
  if (s.status === 'missing') return say(`交配紀錄的公蛇「${s.gene}」不在目前的公蛇清單（可能已賣出或封存），請在上面自己選`);
  return say('');
};

// T-0078：出蛋登記連到母蛇的產蛋紀錄（規則在 egg-hatch.mjs）。選了母蛇就列出牠的產蛋紀錄，
// 天數對得上的先幫忙選；沒有紀錄可以在這裡補產蛋日期。存檔後孵出幾隻、死胎記回母蛇 KPI。
function hatchEggContext() {
  const damSel = document.getElementById('hatch-dam');
  const dam = damSel?.value ? (IM.females || []).find(f => String(f._id) === damSel.value) : null;
  const species = String(dam?.species || '').trim() || SPECIES_MAP_HATCH[document.getElementById('hatch-species')?.value] || '';
  return { dam, species, born: eggDay(document.getElementById('hatch-date')?.value), sel: document.getElementById('hatch-egg-record'), dateEl: document.getElementById('hatch-egg-date') };
}
function hatchEggRefresh() {
  const group = document.getElementById('hatch-dam')?.closest('.form-group');
  if (!group) return;
  let box = document.getElementById('hatch-egg-box');
  if (!box) {
    box = document.createElement('div');
    box.id = 'hatch-egg-box';
    box.className = 'hatch-egg-box';
    box.hidden = true;
    box.innerHTML = `<div class="hatch-egg-head"><label class="form-label" for="hatch-egg-record">這胎是哪一次產的蛋</label><button type="button" id="hatch-egg-open">看產蛋紀錄</button></div>
      <select class="form-select" id="hatch-egg-record"></select>
      <input class="form-input" type="date" id="hatch-egg-date" aria-label="產蛋日期" hidden>
      <div class="hatch-egg-note" id="hatch-egg-note" aria-live="polite"></div>`;
    group.appendChild(box);
    box.querySelector('#hatch-egg-record').addEventListener('change', e => { e.target.dataset.mine = '1'; hatchEggNote(); });
    box.querySelector('#hatch-egg-date').addEventListener('change', hatchEggNote);
    box.querySelector('#hatch-egg-open').addEventListener('click', () => imOpenKPIEdit(document.getElementById('hatch-dam').value));
  }
  const { dam, species, born, sel, dateEl } = hatchEggContext();
  box.hidden = !dam || !laysEggs(species); // 紅尾蚺直接生小蛇，沒有蛋
  if (box.hidden) { delete sel.dataset.dam; return; }
  const sameDam = sel.dataset.dam === String(dam._id);
  if (!sameDam) { dateEl.value = ''; delete sel.dataset.mine; sel.dataset.dam = String(dam._id); }
  const mine = sel.dataset.mine === '1' ? sel.value : '';
  const { options, pick } = eggChoices({ records: eggRecords(dam), species, hatchDate: born, code: hatchGetCode() || '' });
  const label = o => [`${o.record.date.replace(/-/g, '/')} 產${o.record.totalEggs ? ` ${o.record.totalEggs} 顆` : ''}`, `孵了 ${o.days} 天`,
    o.linked ? '這胎已經記過' : o.used ? `已記孵出 ${hatchTotals(o.record).hatched} 隻` : ''].filter(Boolean).join('・');
  sel.innerHTML = options.map(o => `<option value="${esc(o.id)}">${esc(label(o))}</option>`).join('')
    + (legacyEggs(dam) ? '' : '<option value="new">還沒有這次的紀錄，補產蛋日期</option>') + '<option value="none">不用記到母蛇 KPI</option>';
  const wanted = mine || pick || 'new';
  sel.value = [...sel.options].some(o => o.value === wanted) ? wanted : 'none';
  hatchEggNote();
}
// 現在選的這一筆要怎麼記；回傳 null 就是不記，error 是要先改的地方
function hatchEggSelection() {
  const box = document.getElementById('hatch-egg-box'), { dam, species, born, sel, dateEl } = hatchEggContext();
  if (!box || box.hidden || !dam || sel.value === 'none' || (sel.value === 'new' && !dateEl.value)) return null;
  const link = { damId: String(dam._id), species };
  if (sel.value !== 'new') {
    const record = eggRecords(dam).find(r => r.id === sel.value);
    return record ? { ...link, recordId: record.id, laid: record.date, record } : null;
  }
  const laid = eggDay(dateEl.value), same = laid && sameYearRecord(eggRecords(dam), laid, species);
  if (!laid) return { error: '產蛋日期看不懂，請重新選' };
  if (born && daysBetween(laid, born) < 0) return { error: '產蛋日期不能比出生日期晚' };
  if (same && same.date !== laid) return { error: `球蟒 ${laid.slice(0, 4)} 年已經有一筆產蛋紀錄（${same.date.replace(/-/g, '/')}），請直接選那一筆` };
  return { ...link, recordId: '', laidDate: laid, laid };
}
function hatchEggNote() {
  const note = document.getElementById('hatch-egg-note'), { dam, species, born, sel, dateEl } = hatchEggContext();
  if (!note || !dam) return;
  dateEl.hidden = sel.value !== 'new';
  const say = (text, tone = '') => { note.textContent = text; note.dataset.tone = tone; };
  const old = legacyEggs(dam), known = INCUBATION[speciesKey(species)], link = hatchEggSelection();
  if (old) return say(`這隻有以前的蛋數（總蛋 ${old.totalEggs}、廢蛋 ${old.badEggs}）還沒填日期，按「看產蛋紀錄」補上，這胎才能一起記。`, 'warn');
  if (link?.error) return say('⚠ ' + link.error, 'warn');
  if (!link) return say(sel.value === 'new' ? '填產蛋日期，存檔時會一起記到母蛇 KPI；不記得可以空著。' : '');
  if (!born) return say('');
  const days = daysBetween(link.laid, born), odd = known && (days < known.min - 12 || days > known.max + 25);
  if (odd) return say(`⚠ 從產蛋到出生是 ${days} 天，一般是 ${known.min}～${known.max} 天，請確認是不是這一次`, 'warn');
  const others = (link.record?.hatches || []).filter(h => h.code !== hatchGetCode());
  if (others.length) return say(`這次產蛋已經記過孵出 ${hatchTotals({ hatches: others }).hatched} 隻。同一窩分批出殼就這樣存；如果是別胎，請換一筆或換母蛇。`, 'warn');
  return say(`🥚 孵了 ${days} 天${known ? `（一般 ${known.min}～${known.max} 天）` : ''}。存檔後，孵出幾隻和死胎會記到這一筆。`, 'ok');
}
// 寫回母蛇 KPI。小蛇已經建好了，這裡失敗只提醒，再按一次存入就會補記
async function hatchSaveEggs(link, { code, date, hatched, dead }) {
  try {
    const { damId, recordId, laidDate, species } = link;
    const record = await saveHatchToDam({ sdk: inventorySDK, db: db2, damId, recordId, laidDate, species, code, date, hatched, dead });
    const total = hatchTotals(record), short = total.hatched + total.dead > record.totalEggs;
    return { ok: true, text: `🥚 母蛇 KPI 已更新（${record.date.replace(/-/g, '/')} 產蛋那一筆）：總蛋 ${record.totalEggs}、廢蛋 ${record.badEggs}、孵出 ${total.hatched} 隻。${short ? '孵出加死胎比原本填的總蛋數多，請到母蛇 KPI 確認。' : ''}` };
  } catch (e) {
    console.error('[hatch egg link]', e);
    return { ok: false, text: `⚠ 母蛇 KPI 沒記到：${e.message}。再按一次「存入系統」就會補記，不會重複建立小蛇。` };
  }
}

function hatchForceParentSelectUI() {
  const makeSide = (which, label, sexLabel) => {
    const parent = document.getElementById(which === 'sire' ? 'hatch-sire' : 'hatch-dam');
    if (!parent) return;
    if (parent.tagName === 'SELECT' && document.getElementById(which === 'sire' ? 'hatch-sire-owner' : 'hatch-dam-owner')) return;

    const group = parent.closest('.form-group');
    if (!group) return;
    const ownerId = which === 'sire' ? 'hatch-sire-owner' : 'hatch-dam-owner';
    const selectId = which === 'sire' ? 'hatch-sire' : 'hatch-dam';
    group.innerHTML = `
      <label class="form-label">${label} <span style="font-size:9px;color:var(--copper)">下拉選擇</span></label>
      <div style="display:grid;grid-template-columns:120px minmax(0,1fr);gap:8px">
        <select class="form-select" id="${ownerId}" onchange="hatchRefreshParentOptions('${which}')">
          <option value="">全部所有人</option>
          <option value="有剛">有剛</option>
          <option value="宣恩">宣恩</option>
          <option value="Neil">Neil</option>
        </select>
        <select class="form-select" id="${selectId}" onchange="hatchParentSelectionChanged('${which}')">
          <option value="">— 從「${sexLabel}」清單選擇 —</option>
        </select>
      </div>
      <div style="font-size:10px;color:var(--muted);margin-top:4px">一般模式自動跟隨上方所有人；只有「內部合作」可分別指定公／母蛇所有人</div>`;
  };
  makeSide('sire', '親代公蛇', '公');
  makeSide('dam', '親代母蛇', '母');
  try {
    if (typeof hatchSyncParentOwnersFromMain === 'function') hatchSyncParentOwnersFromMain();
    else { hatchRefreshParentOptions('sire'); hatchRefreshParentOptions('dam'); }
  } catch(e) { console.warn('[hatch parent] refresh', e); }
}

window.hatchForceParentSelectUI = hatchForceParentSelectUI;

function hatchSyncParentOwnersFromMain() {
  const mainOwnerCode = document.getElementById('hatch-owner')?.value || 'G';
  const sireOwnerEl = document.getElementById('hatch-sire-owner');
  const damOwnerEl = document.getElementById('hatch-dam-owner');
  if (!sireOwnerEl || !damOwnerEl) return;

  const ownerName = OWNER_MAP[mainOwnerCode] || '';
  const isInternalCollab = mainOwnerCode === 'X';
  const isDirectInternalOwner = ['G','C','N'].includes(mainOwnerCode);

  if (isDirectInternalOwner) {
    sireOwnerEl.disabled = true;
    damOwnerEl.disabled = true;
    sireOwnerEl.value = ownerName;
    damOwnerEl.value = ownerName;
  } else {
    sireOwnerEl.disabled = false;
    damOwnerEl.disabled = false;
    if (isInternalCollab) {
      // 內部合作需自行指定雙方，避免誤沿用上一位所有人。
      sireOwnerEl.value = '';
      damOwnerEl.value = '';
    } else if (mainOwnerCode === 'O') {
      // 外部寄售沒有固定內部所有人，保留人工選擇。
      sireOwnerEl.value = '';
      damOwnerEl.value = '';
    }
  }

  hatchRefreshParentOptions();
}

window.hatchSyncParentOwnersFromMain = hatchSyncParentOwnersFromMain;
window.hatchOwnerChanged = () => {
  hatchSyncParentOwnersFromMain();
  hatchUpdateCode();
};

window.addEventListener('load', () => {
  setTimeout(() => { hatchForceParentSelectUI(); hatchSyncParentOwnersFromMain(); }, 100);
  setTimeout(() => { hatchForceParentSelectUI(); hatchSyncParentOwnersFromMain(); }, 800);
});

window.hatchRefreshParentOptions = (only = '') => {
  // T-0077：拿掉這裡原本每次都加一個的 document 點擊監聽——它找的 page-hatch／view-hatch 不存在，
  // 從來沒作用，只會越加越多（選單每次 focus 都會呼叫這裡）。
  const sireOwner = document.getElementById('hatch-sire-owner')?.value || '';
  const damOwner = document.getElementById('hatch-dam-owner')?.value || '';
  const sireSel = document.getElementById('hatch-sire');
  const damSel = document.getElementById('hatch-dam');
  if (!sireSel || !damSel) return;

  const malesSource = Array.isArray(IM?.males) ? IM.males : [];
  const femalesSource = Array.isArray(IM?.females) ? IM.females : [];
  const norm = v => String(v ?? '').trim().toLowerCase();

  const sortParents = (a,b) => {
    const ownerCmp = String(a?.owner || '').localeCompare(String(b?.owner || ''), 'zh-Hant');
    if (ownerCmp !== 0) return ownerCmp;
    const ay = parseInt(String(a?.birth || a?.year || '').match(/(?:19|20)\d{2}/)?.[0] || '0');
    const by = parseInt(String(b?.birth || b?.year || '').match(/(?:19|20)\d{2}/)?.[0] || '0');
    if (by !== ay) return by - ay;
    return String(a?.gene || '').localeCompare(String(b?.gene || ''), 'zh-Hant');
  };

  const filterOwner = (rows, owner) => rows
    .filter(r => !owner || norm(r?.owner) === norm(owner))
    .sort(sortParents);

  const makeOptions = (rows, sexLabel, owner) => {
    if (!rows.length) {
      return `<option value="">— ${owner || '全部所有人'}目前沒有${sexLabel}資料 —</option>`;
    }
    return `<option value="">— 從「${sexLabel === '公蛇' ? '公' : '母'}」清單選擇 —</option>` + rows.map(r =>
      `<option value="${esc(r._id)}" data-owner="${esc(r.owner || '')}" data-species="${esc(r.species || '')}" data-gene="${esc(r.gene || '')}" data-code="${esc(r.saleId || r.selfBreedId || '')}">${esc(hatchParentDisplay(r))}</option>`
    ).join('');
  };

  if (!only || only === 'sire') {
    const prev = sireSel.value;
    const rows = filterOwner(malesSource, sireOwner);
    sireSel.innerHTML = makeOptions(rows, '公蛇', sireOwner);
    if (rows.some(r => String(r._id) === String(prev))) sireSel.value = prev;
  }

  if (!only || only === 'dam') {
    const prev = damSel.value;
    const rows = filterOwner(femalesSource, damOwner);
    damSel.innerHTML = makeOptions(rows, '母蛇', damOwner);
    if (rows.some(r => String(r._id) === String(prev))) damSel.value = prev;
  }

  console.log('[hatch] parent dropdown from IM lists', {
    sireOwner: sireOwner || '全部所有人',
    damOwner: damOwner || '全部所有人',
    maleCount: filterOwner(malesSource, sireOwner).length,
    femaleCount: filterOwner(femalesSource, damOwner).length
  });
  hatchParentHints(); // 選單重建後更新提示
};

window.hatchSyncArrivalDate = () => {
  const birthEl = document.getElementById('hatch-date');
  const arrivalEl = document.getElementById('hatch-arrival-date');
  if (birthEl && arrivalEl && birthEl.value && !arrivalEl.value) arrivalEl.value = birthEl.value;
};

function hatchGetCode() {
  const owner = document.getElementById('hatch-owner')?.value||'G';
  const species = document.getElementById('hatch-species')?.value||'PR';
  const dateVal = document.getElementById('hatch-arrival-date')?.value || document.getElementById('hatch-date')?.value || '';
  const litter = document.getElementById('hatch-litter')?.value||'1';
  if (!dateVal) return null;
  const d = new Date(dateVal);
  const yy = String(d.getFullYear()).slice(2);
  const mm = String(d.getMonth()+1).padStart(2,'0');
  const dd = String(d.getDate()).padStart(2,'0');
  return `${owner}${species}${yy}${mm}${dd}#${litter}`;
}

window.hatchUpdateCode = () => {
  hatchNormalizeDeadFetus();
  const code = hatchGetCode();
  const liveCount = hatchGetLiveCount();
  const el = document.getElementById('hatch-code-preview');
  if (el) {
    if (!code) el.textContent = '請填寫進貨日期';
    else if (liveCount <= 0) el.textContent = '無存活個體，不產生編碼';
    else if (liveCount === 1) el.textContent = `${code}-01`;
    else el.textContent = `${code}-01 ~ -${String(liveCount).padStart(2,'0')}`;
  }
  hatchGenRows();
  hatchParentHints(); // 出生日改了，交配紀錄和產蛋紀錄的範圍跟著變
};

window.hatchGenRows = () => {
  hatchNormalizeDeadFetus();
  const total = Math.max(0, parseInt(document.getElementById('hatch-count')?.value) || 0);
  const dead = Math.min(total, Math.max(0, parseInt(document.getElementById('hatch-dead-fetus')?.value) || 0));
  const count = Math.max(0, total - dead);
  const code = hatchGetCode();
  const container = document.getElementById('hatch-rows');
  if (!container) return;

  // 重新產生列之前先保留已輸入內容，避免調整蛋數／日期時全部被清空。
  const previous = {};
  container.querySelectorAll('[data-hatch-index]').forEach(row => {
    const i = row.dataset.hatchIndex;
    previous[i] = {
      gene: document.getElementById(`hatch-gene-${i}`)?.value || '',
      sex: document.getElementById(`hatch-sex-${i}`)?.value || '',
      dest: document.getElementById(`hatch-dest-${i}`)?.value || 'sales',
      note: document.getElementById(`hatch-note-${i}`)?.value || ''
    };
  });

  if (!code) { container.innerHTML = '<div style="color:var(--muted);font-size:12px">請先填寫進貨日期和胎次</div>'; hatchUpdateDestSummary(); return; }
  if (count <= 0) {
    container.innerHTML = `<div style="background:rgba(139,0,0,.05);border:1px solid rgba(139,0,0,.15);border-radius:6px;padding:12px 14px;color:#8b0000;font-size:12px">總蛋 ${total} 顆，死胎 ${dead} 顆，沒有需要建立的小蛇資料。</div>`;
    hatchUpdateDestSummary();
    return;
  }

  let html = `<div style="font-size:11px;color:var(--muted);margin-bottom:8px">總蛋 ${total} 顆 · 死胎 ${dead} 顆 · 建立小蛇 ${count} 條</div>
  <div class="hatch-row-grid hatch-row-head">
    <div>編碼</div>
    <div>基因表現（可留空稍後填）</div>
    <div>性別</div>
    <div>去向</div>
    <div>備注</div>
  </div>`;

  for (let i = 1; i <= count; i++) {
    const id = String(i).padStart(2,'0');
    const prev = previous[String(i)] || {};
    const sex = ['M','F'].includes(prev.sex) ? prev.sex : '';
    const dest = prev.dest === 'breeder' ? 'breeder' : 'sales';
    html += `<div class="hatch-row-grid hatch-animal-row" data-hatch-index="${i}">
      <div class="hatch-code-cell" style="font-family:monospace;font-size:12px;color:var(--copper);background:var(--cream);padding:8px;border-radius:4px">${code}-${id}</div>
      <div class="hatch-gene-cell"><textarea class="form-input hatch-gene-input" id="hatch-gene-${i}" rows="1" placeholder="輸入這隻小蛇的基因" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-form-type="other" data-lpignore="true" data-1p-ignore="true" style="font-size:12px;resize:none;overflow:hidden;min-height:38px;line-height:20px;padding-top:8px;padding-bottom:8px">${esc(prev.gene || '')}</textarea></div>
      <div class="hatch-sex-cell"><select class="form-select" id="hatch-sex-${i}" style="font-size:12px" onchange="hatchUpdateDestSummary()">
        <option value="" ${sex===''?'selected':''}>未知</option>
        <option value="M" ${sex==='M'?'selected':''}>♂ 公</option>
        <option value="F" ${sex==='F'?'selected':''}>♀ 母</option>
      </select></div>
      <div class="hatch-dest-cell"><select class="form-select hatch-dest-select" id="hatch-dest-${i}" data-dest="${dest}" style="font-size:12px" onchange="hatchDestinationChanged(${i})">
        <option value="sales" ${dest==='sales'?'selected':''}>💰 銷售／出清</option>
        <option value="breeder" ${dest==='breeder'?'selected':''}>🐍 自留種蛇</option>
      </select></div>
      <div class="hatch-note-cell"><input class="form-input" id="hatch-note-${i}" value="${esc(prev.note || '')}" placeholder="備注" style="font-size:12px"></div>
    </div>`;
  }
  container.innerHTML = html;
  hatchUpdateDestSummary();
};

window.hatchDestinationChanged = (i) => {
  const el = document.getElementById(`hatch-dest-${i}`);
  if (el) el.dataset.dest = el.value;
  hatchUpdateDestSummary();
};

window.hatchSetAllDestinations = (dest) => {
  document.querySelectorAll('#hatch-rows .hatch-dest-select').forEach(el => {
    el.value = dest === 'breeder' ? 'breeder' : 'sales';
    el.dataset.dest = el.value;
  });
  hatchUpdateDestSummary();
};

window.hatchUpdateDestSummary = () => {
  const rows = [...document.querySelectorAll('#hatch-rows [data-hatch-index]')];
  const sales = rows.filter(row => document.getElementById(`hatch-dest-${row.dataset.hatchIndex}`)?.value !== 'breeder').length;
  const breeder = rows.length - sales;
  const unknownBreeder = rows.filter(row => {
    const i = row.dataset.hatchIndex;
    return document.getElementById(`hatch-dest-${i}`)?.value === 'breeder' && !document.getElementById(`hatch-sex-${i}`)?.value;
  }).length;
  const el = document.getElementById('hatch-dest-summary');
  if (!el) return;
  if (!rows.length) { el.textContent = '—'; return; }
  el.innerHTML = `本胎去向：<b style="color:#7a4a18">💰 銷售 ${sales} 隻</b>　<b style="color:#3f6f9f">🐍 自留 ${breeder} 隻</b>${unknownBreeder?`　<span style="color:#8b0000">⚠ 自留有 ${unknownBreeder} 隻尚未選性別</span>`:''}`;
};

// T-0077：出蛋登記存好後，一鍵到清單看這一胎（搜尋帶好編號、其他篩選清掉）。
// 搜尋用「編號-」：CPR261225#1- 不會連 #10、#11 胎一起找出來。
function hatchClutchLinks(code, items) {
  const q = `${code}-`;
  const links = [];
  if (items.some(x => x.dest === 'sales')) links.push(['im-sales', '💰 到銷售記錄看這一胎']);
  if (items.some(x => x.dest === 'breeder' && x.sex === 'F')) links.push(['im-females', '🐍 到母蛇清單看自留']);
  if (items.some(x => x.dest === 'breeder' && x.sex === 'M')) links.push(['im-males', '🐍 到公蛇清單看自留']);
  return links.length ? `<div class="hatch-clutch-links">${links.map(([page, label]) =>
    `<button type="button" class="action-btn" onclick="hatchShowClutch('${page}', this.dataset.q)" data-q="${esc(q)}">${label}</button>`).join('')}</div>` : '';
}
const imSetField = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
// 銷售記錄換成只看某一胎或某個階段，其他篩選先清掉
function imSetSalesFilter({ q = '', stage = 'all' } = {}) {
  imSetField('im-q-sales', q);
  ['im-f-sales-status', 'im-f-sales-owner', 'im-f-sales-year'].forEach(id => imSetField(id, ''));
  imSetField('im-f-sales-archive', 'active');
  imSetField('im-f-sales-stage', stage);
}
window.hatchShowClutch = (page, q) => {
  const set = imSetField;
  if (page === 'im-sales') imSetSalesFilter({ q });
  else {
    const kind = page === 'im-males' ? 'males' : 'females';
    set(`im-q-${kind}`, q);
    [`im-f-${kind}-species`, `im-f-${kind}-owner`, `im-f-${kind}-status`].forEach(id => set(id, ''));
  }
  if (typeof window.mobileAdminGo === 'function') window.mobileAdminGo(page);
  else window.showPage?.(page, null);
};

// 從「今天要處理」過來：打開出蛋登記並選好這隻母蛇
window.hatchOpenForDam = async id => {
  window.mobileAdminGo('im-hatch');
  await imLoadBreedingFast(false);
  const dam = IM.females.find(f => f._id === id), codeOf = (map, name) => Object.keys(map).find(code => map[code] === name);
  if (!dam) { window.showToast('❌ 找不到這隻母蛇，可能已經封存'); return; }
  // 編號看所有人和物種，先換成這隻母蛇的；跨人配種的再自己改成內部合作
  imSetField('hatch-owner', codeOf(OWNER_MAP, dam.owner) || 'X');
  const species = codeOf(SPECIES_FULL, speciesKey(dam.species));
  if (species) imSetField('hatch-species', species);
  hatchOwnerChanged();
  imSetField('hatch-dam', id);
  hatchParentSelectionChanged('dam');
  document.getElementById('hatch-dam')?.scrollIntoView({ block: 'center', behavior: 'instant' });
};

// 這胎記好了：下一胎重新幫忙選產蛋紀錄
function hatchEggDone() {
  const { sel, dateEl } = hatchEggContext();
  if (sel) { delete sel.dataset.mine; dateEl.value = ''; }
  hatchEggRefresh();
}

window.hatchSave = async (legacyTarget='') => {
  hatchNormalizeDeadFetus();
  const total = Math.max(0, parseInt(document.getElementById('hatch-count')?.value) || 0);
  const dead = Math.min(total, Math.max(0, parseInt(document.getElementById('hatch-dead-fetus')?.value) || 0));
  const count = Math.max(0, total - dead);
  const code = hatchGetCode();
  if (!code) { window.showToast('❌ 請填寫完整基本資訊'); return; }
  const eggLink = hatchEggSelection();
  if (eggLink?.error) { window.showToast('❌ ' + eggLink.error); document.getElementById('hatch-egg-box')?.scrollIntoView({ block: 'center' }); return; }
  if (count <= 0) {
    if (!eggLink || !total) { window.showToast('❌ 沒有存活小蛇可以建立'); return; }
    // 整胎都沒孵出來：不建立小蛇，只把結果記到母蛇 KPI
    if (!await askConfirm(`這胎 ${total} 顆都是死胎，不會建立小蛇。\n要把結果記到母蛇 KPI（${eggLink.laid.replace(/-/g,'/')} 產蛋那一筆）嗎？`)) return;
    const saved = await hatchSaveEggs(eggLink, { code, date: document.getElementById('hatch-date').value, hatched: 0, dead });
    const box = document.getElementById('hatch-result');
    box.style.display = 'block';
    box.innerHTML = `<div class="hatch-egg-note" data-tone="${saved.ok?'ok':'warn'}">${esc(saved.text)}</div>`;
    if (saved.ok) { await imLoadSalesFast(true).catch(e=>console.warn('[hatch] refresh', e)); hatchEggDone(); }
    return;
  }

  // 舊按鈕／舊呼叫仍相容；若傳入 sales/snakes，就視為整胎指定去向。
  if (legacyTarget === 'sales') hatchSetAllDestinations('sales');
  if (legacyTarget === 'snakes') hatchSetAllDestinations('breeder');

  const owner = document.getElementById('hatch-owner').value;
  const ownerName = OWNER_MAP[owner];
  const speciesCode = document.getElementById('hatch-species').value;
  const speciesName = SPECIES_MAP_HATCH[speciesCode];
  const dateVal = document.getElementById('hatch-date').value;
  const arrivalDate = document.getElementById('hatch-arrival-date')?.value || dateVal;
  const sireSel = document.getElementById('hatch-sire');
  const damSel = document.getElementById('hatch-dam');
  const sireOpt = sireSel?.options?.[sireSel.selectedIndex];
  const damOpt = damSel?.options?.[damSel.selectedIndex];
  const sire = (sireOpt?.dataset?.gene || '').trim();
  const dam = (damOpt?.dataset?.gene || '').trim();
  const sireId = sireSel?.value || '';
  const damId = damSel?.value || '';
  const sireOwner = (sireOpt?.dataset?.owner || '').trim();
  const damOwner = (damOpt?.dataset?.owner || '').trim();
  const sireSpecies = (sireOpt?.dataset?.species || '').trim();
  const damSpecies = (damOpt?.dataset?.species || '').trim();

  // 先完整驗證，再開始寫入，避免寫到一半才發現自留個體沒有性別。
  const items = [];
  for (let i = 1; i <= count; i++) {
    const id = String(i).padStart(2,'0');
    const saleId = `${code}-${id}`;
    const gene = document.getElementById(`hatch-gene-${i}`)?.value.trim()||'';
    const sex = document.getElementById(`hatch-sex-${i}`)?.value||'';
    const note = document.getElementById(`hatch-note-${i}`)?.value.trim()||'';
    const dest = document.getElementById(`hatch-dest-${i}`)?.value === 'breeder' ? 'breeder' : 'sales';
    if (dest === 'breeder' && !['M','F'].includes(sex)) {
      window.showToast(`❌ ${saleId} 要自留種蛇，請先選擇公／母`);
      document.getElementById(`hatch-sex-${i}`)?.focus();
      return;
    }
    items.push({i,saleId,gene,sex,note,dest});
  }

  const salesCount = items.filter(x=>x.dest==='sales').length;
  const breederCount = items.length - salesCount;
  if (!await askConfirm(`確定建立本胎 ${items.length} 隻小蛇？\n\n💰 銷售／出清：${salesCount} 隻\n🐍 自留種蛇：${breederCount} 隻${eggLink?`\n🥚 母蛇 KPI：記到 ${eggLink.laid.replace(/-/g,'/')} 產蛋那一筆`:''}\n\n建立後會分別進入對應清單。`)) return;

  const resultEl = document.getElementById('hatch-result');
  const saveBtn = document.getElementById('hatch-save-mixed-btn');
  resultEl.style.display = 'block';
  resultEl.innerHTML = `<div style="color:var(--muted);font-size:12px">存入中...</div>`;
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '存入中…'; }

  let saved = 0, savedSales = 0, savedBreeders = 0, skipped = 0;
  try {
    const entries = items.map(({saleId,gene,sex,note,dest}) => {
      const common = { owner: ownerName, species: speciesName, gene: gene || '(待確認)', sex: sex || 'U', birth: dateVal, arrivalDate,
        sireA: sire, damB: dam, sireId, damId, sireOwner, damOwner, sireSpecies, damSpecies, cost: 0, source: '品牌自繁', note };
      const data = dest === 'sales' ? { ...common, saleId, price: 0, fund: 0, status: '待售', channel: '', buyer: '', ship: '', delivery: '' }
        : { ...common, year: new Date(dateVal).getFullYear(), status: '安全穩定', selfBreedId: saleId };
      return { code: saleId, collection: dest === 'sales' ? COL.sales : (sex === 'F' ? COL.females : COL.males),
        inputKey: JSON.stringify({ saleId, gene, sex, note, dest, ownerName, speciesName, dateVal, arrivalDate, sireId, damId, sire, dam }), data };
    });
    const result = await createHatchOnce({ sdk: inventorySDK, db: db2, entries });
    saved = result.created; savedSales = result.createdSales; savedBreeders = result.createdBreeders; skipped = result.skipped;
    const eggs = eggLink ? await hatchSaveEggs(eggLink, { code, date: dateVal, hatched: count, dead }) : null;

    // 一次重新抓銷售＋種蛇核心資料，避免手機為了出蛋登記連鼠量／交配都重抓。
    await imLoadSalesFast(true);
    if (document.getElementById('page-im-sales')?.classList.contains('active') && typeof imRenderTable === 'function') imRenderTable('sales');
    if (document.getElementById('page-im-data-center')?.classList.contains('active') && typeof imRenderDataCenter === 'function') imRenderDataCenter();
    if (document.getElementById('page-im-dashboard')?.classList.contains('active') && typeof imRenderDashboard === 'function') imRenderDashboard();

    resultEl.innerHTML = `<div style="background:rgba(42,107,58,0.08);border:1px solid rgba(42,107,58,0.2);border-radius:8px;padding:14px 16px">
      <div style="font-size:14px;font-weight:700;color:#2a6b3a;margin-bottom:5px">✅ 成功建立 ${saved} 筆，略過已存在 ${skipped} 筆</div>
      <div style="font-size:12px;color:var(--muted);line-height:1.8">
        本胎總蛋 ${total} 顆，死胎 ${dead} 顆，存活 ${count} 隻。<br>
        💰 ${savedSales} 隻已進入「銷售記錄」；🐍 ${savedBreeders} 隻已進入「公蛇／母蛇」種蛇清單。
      </div>
      ${eggs?`<div class="hatch-egg-note" data-tone="${eggs.ok?'ok':'warn'}">${esc(eggs.text)}</div>`:''}
      ${hatchClutchLinks(code, items)}
    </div>`;
    window.showToast(eggs && !eggs.ok ? '⚠️ 小蛇已建立，但母蛇 KPI 沒記到' : `✅ 已建立 ${saved} 隻：銷售 ${savedSales}／自留 ${savedBreeders}`);
    if (!eggs || eggs.ok) hatchEggDone();
  } catch(e) {
    resultEl.innerHTML = `<div style="color:#8b0000;font-size:12px">❌ 儲存未完成，這一批未寫入。${e.message}</div>`;
    window.showToast('❌ 儲存失敗：'+e.message);
    console.error(e);
  } finally {
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '💾 依各隻去向存入系統'; }
  }
};

// Init hatch page — 親代直接讀取「內部管理 → 公／母」清單；上方所有人／物種只負責編碼
const origShowPage2 = window.showPage;
window.showPage = (page, btn) => {
  origShowPage2(page, btn);
  if (page === 'im-hatch') {
    (async () => {
      // Set today's date as default（T-0077：用台灣日期；原本凌晨 0～8 點會帶成前一天，編號跟著錯）
      const today = todayTW();
      const dateEl = document.getElementById('hatch-date');
      const arrivalEl = document.getElementById('hatch-arrival-date');
      if (dateEl && !dateEl.value) dateEl.value = today;
      if (arrivalEl && !arrivalEl.value) arrivalEl.value = dateEl?.value || today;
      try {
        await imLoadBreedingFast(false); // T-0077：公、母之外也載入交配紀錄，用來帶入公蛇
        hatchRefreshParentOptions();
      } catch (e) {
        console.error('[hatch] parent dropdown load failed', e);
        window.showToast('❌ 親代資料載入失敗：' + e.message);
      }
      hatchUpdateCode();
    })();
  }
};

window.imCloseModal = () => {
  try { if(typeof labelCloseCamera==='function') labelCloseCamera(); } catch(_e){}
  const overlay=document.getElementById('im-modal-overlay');
  const body=document.getElementById('im-modal-body');
  if(overlay) overlay.classList.remove('show');
  if(body) body.innerHTML='';
  if(window._editLabelGeneratorContext?.snakeId){
    document.getElementById('edit-modal-overlay')?.classList.add('show');
    window._editLabelGeneratorContext=null;
  }
};
window.toggleSidebar = () => {
  document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('sidebar-overlay').classList.toggle('show');
};
window.closeSidebar = () => {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.remove('show');
};

// Auto-close sidebar when a page is selected on mobile
const origShowPage = window.showPage;
window.showPage = (page, btn) => {
  origShowPage(page, btn);
  if (window.innerWidth <= 768) closeSidebar();
  if (page === 'im-data-center') imLoadDataCenterPage();
  if (page === 'im-dashboard') imRenderDashboard();
};

// ===========================================
// ScaleSwap 刊登包匯出
// ===========================================

// 物種對應（hm.pythons → ScaleSwap 常見英文名）
const SS_SPECIES_MAP = {
  '球蟒': 'Ball Python',
  'ball_python': 'Ball Python',
  '紅尾蚺': 'Boa Constrictor',
  'boa': 'Boa Constrictor',
  '玉米蛇': 'Corn Snake',
  'corn_snake': 'Corn Snake',
  '王蛇': 'King Snake',
  'king_snake': 'King Snake',
  '豹紋守宮': 'Leopard Gecko',
  'leopard_gecko': 'Leopard Gecko'
};

// 直接讀 snake.sex（M/F/U/空字串）
function ssGetSex(snake) {
  const s = (snake.sex || '').toUpperCase();
  if (s === 'M') return 'male';
  if (s === 'F') return 'female';
  if (s === 'U') return 'unknown';
  return 'unset';  // 完全沒設過（舊資料）
}

// 從 birth 萃取年份（支援 2025/06/04、20250604、2025-06-04、2025）
function ssExtractYear(birthStr) {
  if (!birthStr) return new Date().getFullYear();
  const match = String(birthStr).match(/\b(20\d{2})\b/);
  return match ? parseInt(match[1]) : new Date().getFullYear();
}

// 從 price 萃取數字（"NT$8,500" → 8500，"洽詢" → null）
function ssExtractPrice(priceStr) {
  if (!priceStr) return null;
  const cleaned = String(priceStr).replace(/[,\s]/g, '');
  const match = cleaned.match(/(\d+)/);
  return match ? parseInt(match[1]) : null;
}

// 自動產生 ScaleSwap 描述
function ssBuildDescription(snake) {
  const lines = [];
  if (snake.morph) lines.push(`Morph: ${snake.morph}`);
  if (snake.sire) lines.push(`Sire: ${snake.sire}`);
  if (snake.dam) lines.push(`Dam: ${snake.dam}`);
  if (snake.birth) lines.push(`Hatched: ${snake.birth}`);
  if (snake.frozen === '是') lines.push('Feeding: Accepting frozen/thawed prey');
  else if (snake.frozen === '否') lines.push('Feeding: Live prey only');
  if (snake.nature) lines.push(`Temperament: ${snake.nature}`);
  lines.push('');
  lines.push('Bred by hm.pythons (Taiwan)');
  lines.push('Healthy, well-handled individual.');
  return lines.join('\n');
}

// 把一隻蛇的資料整理成 ScaleSwap 欄位
function ssBuildPackage(snake) {
  return {
    species: SS_SPECIES_MAP[snake.species] || snake.species || 'Ball Python',
    title: snake.nameZh || snake.nameEn || snake.morph || snake.code || '(請填寫標題)',
    morph: snake.morph || '',
    sire: snake.sire || '',
    dam: snake.dam || '',
    description: ssBuildDescription(snake),
    sex: ssGetSex(snake),
    birthYear: ssExtractYear(snake.birth),
    weight: snake.weight || '',
    source: 'CB',  // 預設自繁
    frozen: snake.frozen === '是' ? 'yes' : (snake.frozen === '否' ? 'no' : ''),
    price: ssExtractPrice(snake.price),
    imgUrl: snake.imgUrl || '',
    photos: ssPhotoUrls(snake)
  };
}

// T-0076：ScaleSwap 刊登要上傳照片——封面加上其他照片（官網上就是標籤圖），去掉重複。
function ssPhotoUrls(snake) {
  const list = [snake?.imgUrl, ...(Array.isArray(snake?.photos) ? snake.photos : [])]
    .map(u => String(u || '').trim()).filter(u => /^(https?:|\/|data:image\/)/i.test(u));
  return [...new Set(list)].slice(0, 12);
}
function ssPhotoFileName(snake, i, type) {
  const base = String(snake?.code || snake?.nameEn || 'hm_pythons').replace(/[^0-9A-Za-z_-]+/g, '_').replace(/^_+|_+$/g, '') || 'hm_pythons';
  const ext = /png/i.test(type) ? 'png' : /webp/i.test(type) ? 'webp' : /svg/i.test(type) ? 'svg' : 'jpg';
  return `${base}-${i + 1}.${ext}`;
}
async function ssFetchPhoto(url) {
  try {
    const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const b = await r.blob();
    if (!/^image\//i.test(b.type)) throw new Error('不是圖片');
    return b;
  } catch (err) {
    // 讀不到原檔時，改用畫面上的圖重新存一份（畫質幾乎一樣）
    const img = await new Promise((resolve, reject) => {
      const im = new Image(); im.crossOrigin = 'anonymous';
      im.onload = () => resolve(im); im.onerror = () => reject(err); im.src = url;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    return await new Promise((resolve, reject) => c.toBlob(b => b ? resolve(b) : reject(err), 'image/jpeg', 0.95));
  }
}
// 手機（觸控）用分享面板一次存進相簿；電腦直接下載。
const ssPreferShare = () => typeof navigator.share === 'function' && !!window.matchMedia?.('(pointer: coarse)').matches;
const SS_PHOTO_FILES = new Map(); // 準備好的照片檔：手機要再按一次時直接叫出分享
window.ssSavePhotos = async (key, btn) => {
  const snake = (window.allSnakes || []).find(s => ssSnakeKey(s) === key);
  const urls = ssPhotoUrls(snake);
  if (!snake || !urls.length) { showToast('❌ 這隻還沒有照片'); return; }
  if (btn && !btn.dataset.label) btn.dataset.label = btn.textContent;
  const done = text => { if (btn) { btn.disabled = false; btn.textContent = text || btn.dataset.label; } };
  const share = async files => {
    try {
      await navigator.share({ files, title: snake.code || snake.nameZh || 'HM Pythons' });
      SS_PHOTO_FILES.delete(key); done(); showToast(`✅ 好了，共 ${files.length} 張照片`);
    } catch (err) {
      if (err?.name === 'AbortError') { done(); return; }
      if (err?.name === 'NotAllowedError') { done('📲 照片準備好了，再按一次'); return; } // 準備太久，手機要再按一次
      throw err;
    }
  };
  try {
    const ready = SS_PHOTO_FILES.get(key);
    if (ready && ssPreferShare() && navigator.canShare?.({ files: ready })) { await share(ready); return; }
    if (btn) { btn.disabled = true; btn.textContent = `準備 ${urls.length} 張照片…`; }
    const blobs = await Promise.all(urls.map(ssFetchPhoto));
    const files = blobs.map((b, i) => new File([b], ssPhotoFileName(snake, i, b.type), { type: b.type || 'image/jpeg' }));
    if (ssPreferShare() && navigator.canShare?.({ files })) { SS_PHOTO_FILES.set(key, files); await share(files); return; }
    for (const file of files) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file); a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      await new Promise(r => setTimeout(r, 300));
    }
    done(); showToast(`✅ 已下載 ${files.length} 張照片（${files[0].name} 起）`);
  } catch (err) {
    console.warn('[ssSavePhotos]', err);
    done(); showToast('❌ 照片存不下來：' + (err?.message || err) + '；可以點小圖打開後長按存檔');
  }
};

// 複製到剪貼簿
window.ssCopy = (text, btn) => {
  navigator.clipboard.writeText(text).then(() => {
    const orig = btn.innerHTML;
    btn.innerHTML = '✅ 已複製';
    btn.style.background = '#4a7fb5';
    setTimeout(() => {
      btn.innerHTML = orig;
      btn.style.background = '';
    }, 1500);
  }).catch(err => {
    showAlert('複製失敗：' + err.message);
  });
};


// ScaleSwap 官方 Ball Python CSV 欄位（依使用者下載的官方範本，順序不可改）
const SS_CSV_HEADERS = [
  'category','ID','title','internationalTitle','morph','parent1','parent2',
  'sexM','sexF','sexU','bornYear','weight','frozenThawed','origin',
  'description','price','currency','acceptOffers','inquireOnly',
  'exportPossible','localShipping','localPickup'
];

const SS_EXPORTED_STORAGE_KEY = 'hm_scaleswap_exported_ball_pythons_v1';
const ssSelectedIds = new Set();

function ssSnakeKey(snake) {
  return String(snake.id || snake.code || '');
}

function ssIsBallPython(snake) {
  const species = String(snake.species || '').toLowerCase();
  return species === 'ball_python' || species === '球蟒' || species === 'ball python' || species === 'ball-python' || species === 'ball-pythons';
}

// T-0076：「已匯出」標記手機和電腦同步（存在後台設定，不動蛇的資料）；這台也記一份，連不上時照樣能用。
const SS_EXPORT_MARKS_KEY = 'hm_scaleswap_export_marks_v2';
let ssSyncState = '', ssSyncedAt = 0, ssSyncPromise = null;
function ssReadExportMarks() {
  try {
    const v2 = localStorage.getItem(SS_EXPORT_MARKS_KEY);
    if (v2 !== null) return cleanMarks(JSON.parse(v2));
    return cleanMarks(JSON.parse(localStorage.getItem(SS_EXPORTED_STORAGE_KEY) || '[]')); // 舊版只記代號
  } catch (_) {
    return {};
  }
}
function ssWriteExportMarks(marks) {
  localStorage.setItem(SS_EXPORT_MARKS_KEY, JSON.stringify(cleanMarks(marks)));
  localStorage.removeItem(SS_EXPORTED_STORAGE_KEY);
}
function ssGetExportedSet() {
  return new Set(Object.keys(ssReadExportMarks()));
}
const ssExportsRef = () => doc(db2, ...SS_EXPORTS_DOC);
// 跟雲端對一次：雲端有的補到這台、這台新標的傳上去；回傳這台的標記有沒有變
async function ssSyncExportMarks() {
  const local = ssReadExportMarks();
  const plan = await inventorySDK.runTransaction(db2, async tx => {
    const snap = await tx.get(ssExportsRef());
    const remote = snap.exists() ? (snap.data() || {}) : {};
    const p = planExportSync(local, remote);
    if (p.uploadCount) tx.set(ssExportsRef(), { marks: p.cloud, clearedAt: typeof remote.clearedAt === 'string' ? remote.clearedAt : '', updatedAt: serverTimestamp() });
    return p;
  });
  ssWriteExportMarks(plan.merged);
  return plan.changed;
}
// 打開 ScaleSwap 頁時在背景同步（20 秒內不重複）；不會丟出錯誤，失敗時記在 ssSyncState
function ssSyncInBackground(force = false) {
  if (ssSyncPromise || (!force && Date.now() - ssSyncedAt < 20000)) return ssSyncPromise;
  ssSyncPromise = ssSyncExportMarks()
    .then(changed => { ssSyncState = 'ok'; return changed; })
    .catch(err => { console.warn('[ScaleSwap 已匯出同步]', err); ssSyncState = 'failed'; return false; })
    .finally(() => { ssSyncedAt = Date.now(); ssSyncPromise = null; });
  return ssSyncPromise;
}
async function ssMarkExported(keys) {
  if (ssSyncPromise) await ssSyncPromise; // 等正在跑的同步做完，免得蓋掉剛標的
  const marks = ssReadExportMarks(), now = new Date().toISOString();
  keys.forEach(k => { if (k) marks[k] = now; });
  ssWriteExportMarks(marks);
  await ssSyncInBackground(true);
}
const SS_SYNC_FAILED_NOTE = '（現在連不上，標記先記在這台，下次打開會自動補同步）';

function ssExtractYearStrict(birthStr) {
  if (!birthStr) return '';
  const match = String(birthStr).match(/(?:19|20)\d{2}/);
  return match ? match[0] : '';
}

function ssExtractWeight(weightStr) {
  if (weightStr === null || weightStr === undefined || weightStr === '') return '';
  const match = String(weightStr).replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  return match ? match[1] : '';
}

function ssFrozenValue(snake) {
  const v = String(snake.frozen || '').trim().toLowerCase();
  if (['是','yes','y','true','1'].includes(v)) return 'Yes';
  if (['否','no','n','false','0'].includes(v)) return 'No';
  return '';
}

function ssCsvRowFromSnake(snake) {
  const sex = ssGetSex(snake);
  const price = ssExtractPrice(snake.price);
  const title = snake.nameZh || snake.nameEn || snake.morph || snake.code || '';
  const internationalTitle = snake.nameEn || snake.morph || '';

  return {
    category: 'ball-pythons',
    ID: snake.code || '',
    title,
    internationalTitle,
    morph: snake.morph || '',
    parent1: snake.sire || '',
    parent2: snake.dam || '',
    sexM: sex === 'male' ? '1' : '0',
    sexF: sex === 'female' ? '1' : '0',
    sexU: (sex === 'unknown' || sex === 'unset') ? '1' : '0',
    bornYear: ssExtractYearStrict(snake.birth),
    weight: ssExtractWeight(snake.weight),
    frozenThawed: ssFrozenValue(snake),
    origin: 'CB',
    description: ssBuildDescription(snake),
    price: price === null ? '' : String(price),
    currency: 'TWD',
    acceptOffers: '',
    inquireOnly: price === null ? 'true' : '',
    exportPossible: '',
    localShipping: '',
    localPickup: ''
  };
}

function ssCsvEscape(value) {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function ssUpdateSelectionUi() {
  const count = ssSelectedIds.size;
  const label = document.getElementById('ss-selected-count');
  const btn = document.getElementById('ss-export-csv-btn');
  if (label) label.textContent = `已選 ${count} 隻`;
  if (btn) {
    btn.disabled = count === 0;
    btn.style.opacity = count === 0 ? '.45' : '1';
    btn.textContent = count === 0 ? '⬇️ 匯出已選 CSV' : `⬇️ 匯出已選 ${count} 隻 CSV`;
  }
}

window.ssToggleSelect = (id, checked) => {
  id = String(id);
  if (checked) ssSelectedIds.add(id);
  else ssSelectedIds.delete(id);
  ssUpdateSelectionUi();
};

window.ssSelectVisible = () => {
  document.querySelectorAll('.ss-select-checkbox:not(:disabled)').forEach(cb => {
    cb.checked = true;
    ssSelectedIds.add(String(cb.dataset.snakeId || ''));
  });
  ssSelectedIds.delete('');
  ssUpdateSelectionUi();
};

window.ssClearSelection = () => {
  ssSelectedIds.clear();
  document.querySelectorAll('.ss-select-checkbox').forEach(cb => cb.checked = false);
  ssUpdateSelectionUi();
};

window.ssClearExportedMarks = async () => {
  if (!await askConfirm('要清除 ScaleSwap 的「已匯出」標記嗎？\n手機和電腦會一起清掉，不會刪除任何蛇的資料。', { ok: '清除標記', cancel: '先不要' })) return;
  if (ssSyncPromise) await ssSyncPromise; // 等正在跑的同步做完，免得把標記又寫回來
  ssWriteExportMarks({});
  try {
    await setDoc(ssExportsRef(), { marks: {}, clearedAt: new Date().toISOString(), updatedAt: serverTimestamp() });
    ssSyncState = 'ok'; ssSyncedAt = Date.now();
    showToast('✅ 已清除 ScaleSwap 已匯出標記（手機和電腦都清掉了）');
  } catch (err) {
    console.warn('[ScaleSwap 清除標記]', err);
    showToast('⚠️ 只清了這台，雲端沒清到：' + (err?.message || err));
  }
  ssRender();
};

window.ssExportSelectedCsv = async () => {
  const all = window.allSnakes || [];
  const selected = all.filter(s => ssSelectedIds.has(ssSnakeKey(s)));

  if (!selected.length) {
    showToast('❌ 請先勾選要匯出的球蟒');
    return;
  }

  const nonBall = selected.filter(s => !ssIsBallPython(s));
  if (nonBall.length) {
    showToast('❌ 官方範本是 Ball Python，只能匯出球蟒');
    return;
  }

  // ScaleSwap 說明中 frozenThawed 為必填；缺少時先阻止匯出，避免整批上傳失敗。
  const missingFrozen = selected.filter(s => !ssFrozenValue(s));
  if (missingFrozen.length) {
    const names = missingFrozen.slice(0, 8).map(s => s.code || s.nameZh || s.morph || '未命名').join('\n');
    showAlert(`以下 ${missingFrozen.length} 隻尚未設定「接受冷凍食物」，請先到編輯個體補上：\n\n${names}${missingFrozen.length > 8 ? '\n…' : ''}`);
    return;
  }

  const exported = ssGetExportedSet();
  const repeated = selected.filter(s => exported.has(ssSnakeKey(s)));
  if (repeated.length) {
    const names = repeated.slice(0, 8).map(s => s.code || s.nameZh || s.morph || '未命名').join('\n');
    if (!await askConfirm(`⚠️ 你選的個體中有 ${repeated.length} 隻曾經匯出過：\n\n${names}${repeated.length > 8 ? '\n…' : ''}\n\n仍要再次匯出嗎？`)) return;
  }

  const rows = selected.map(ssCsvRowFromSnake);
  const csv = [
    SS_CSV_HEADERS.join(','),
    ...rows.map(row => SS_CSV_HEADERS.map(h => ssCsvEscape(row[h])).join(','))
  ].join('\n');

  // UTF-8 BOM：避免 Excel / Numbers 開啟中文字亂碼
  const blob = new Blob(['\uFEFF' + csv], { type:'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}-${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}`;

  const a = document.createElement('a');
  a.href = url;
  a.download = `scaleswap-ball-pythons-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  await ssMarkExported(selected.map(ssSnakeKey));

  const exportedCount = selected.length;
  ssSelectedIds.clear();
  showToast(`✅ 已匯出 ${exportedCount} 隻 ScaleSwap CSV，並標記為已匯出${ssSyncState === 'failed' ? '（現在連不上，先記在這台）' : '（手機和電腦都看得到）'}`);
  ssRender();
};

// 切換展開/收合
window.ssToggle = (id) => {
  const el = document.getElementById('ss-detail-' + id);
  const arrow = document.getElementById('ss-arrow-' + id);
  if (!el) return;
  if (el.style.display === 'block') {
    el.style.display = 'none';
    arrow.textContent = '▼';
  } else {
    el.style.display = 'block';
    arrow.textContent = '▲';
  }
};

// 渲染清單
window.ssRender = () => {
  const filter = document.getElementById('ss-filter')?.value || 'sale';
  const search = (document.getElementById('ss-search')?.value || '').toLowerCase();
  const list = document.getElementById('ss-list');
  if (!list) return;
  // T-0076：打開時在背景跟手機／電腦同步「已匯出」標記，有新的就重畫
  const syncNote = document.getElementById('ss-sync-state');
  if (syncNote) syncNote.textContent = ssSyncState === 'failed' ? SS_SYNC_FAILED_NOTE : '';
  ssSyncInBackground()?.then(changed => {
    if ((changed || ssSyncState === 'failed') && document.getElementById('page-scaleswap')?.classList.contains('active')) ssRender();
  });

  // window.allSnakes 是 Module 1 暴露的全域變數
  const snakesData = window.allSnakes;
  if (!snakesData || snakesData.length === 0) {
    document.getElementById('ss-count').textContent = '—';
    list.innerHTML = '<div style="text-align:center;padding:48px;color:var(--muted);font-size:14px;">資料還在載入中...請稍等幾秒後重新點擊側邊欄按鈕<br><br><button class="action-btn" onclick="ssRender()" style="margin-top:12px">🔄 重新載入</button></div>';
    return;
  }

  let snakes = snakesData.filter(s => {
    if (filter === 'sale') return s.status === 'sale' || s.status === '待售' || s.status === 'available';
    if (filter === 'auction') return s.status === 'auction' || s.status === '競標';
    if (filter === 'all') return s.status !== 'sold' && s.status !== '已售出';
    return true;
  });

  if (search) {
    snakes = snakes.filter(s => {
      const blob = ((s.code||'') + (s.morph||'') + (s.nameZh||'') + (s.nameEn||'')).toLowerCase();
      return blob.includes(search);
    });
  }

  const exportedSet = ssGetExportedSet();
  const hideExported = document.getElementById('ss-hide-exported')?.checked;
  if (hideExported) {
    snakes = snakes.filter(s => !exportedSet.has(ssSnakeKey(s)));
  }

  document.getElementById('ss-count').textContent = `共 ${snakes.length} 隻`;
  ssUpdateSelectionUi();

  if (snakes.length === 0) {
    list.innerHTML = '<div style="text-align:center;padding:48px;color:var(--muted);font-size:14px;">沒有符合條件的個體</div>';
    return;
  }

  list.innerHTML = snakes.map((snake, idx) => {
    const pkg = ssBuildPackage(snake);
    const id = snake.id || ('idx' + idx);
    const snakeKey = ssSnakeKey(snake);
    const isBallPython = ssIsBallPython(snake);
    const isSelected = ssSelectedIds.has(snakeKey);
    const isExported = exportedSet.has(snakeKey);
    const sexLabel = pkg.sex === 'male' ? '♂ 雄' : (pkg.sex === 'female' ? '♀ 雌' : (pkg.sex === 'unknown' ? '？ 未知' : '⚠️ 未填'));
    const sexColor = pkg.sex === 'male' ? '#4a7fb5' : (pkg.sex === 'female' ? '#c97090' : (pkg.sex === 'unknown' ? '#888' : '#c45'));

    return `
      <div style="background:white; border:1px solid rgba(181,115,58,0.18); border-radius:10px; margin-bottom:12px; overflow:hidden;">
        <div onclick="ssToggle('${id}')" style="display:flex; align-items:center; gap:12px; padding:12px 16px; cursor:pointer; user-select:none;">
          <div onclick="event.stopPropagation()" style="width:24px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">
            ${isBallPython ? `<input class="ss-select-checkbox" type="checkbox" data-snake-id="${esc(snakeKey)}" ${isSelected ? 'checked' : ''} onchange="ssToggleSelect('${snakeKey.replace(/'/g,"\'")}', this.checked)" style="width:18px;height:18px;accent-color:var(--copper);cursor:pointer;">` : `<span title="目前只有 Ball Python 官方範本" style="font-size:10px;color:var(--muted);">—</span>`}
          </div>
          <img src="${snake.imgUrl}" style="width:56px; height:56px; object-fit:cover; border-radius:6px; flex-shrink:0;" onerror="this.style.display='none'">
          <div style="flex:1; min-width:0;">
            <div style="font-weight:600; color:var(--brown); font-size:14px; margin-bottom:2px;">
              ${esc(snake.nameZh || snake.morph || snake.code)}
            </div>
            <div style="font-size:11px; color:var(--muted); display:flex; gap:8px; flex-wrap:wrap;">
              <span>${esc(snake.code || '')}</span>
              <span style="color:${sexColor}; font-weight:600">${sexLabel}</span>
              <span>${esc(pkg.species)}</span>
              <span>${pkg.price ? 'NT$' + pkg.price.toLocaleString() : esc(snake.price || '—')}</span>
            </div>
          </div>
          ${isExported ? '<span style="font-size:10px;color:#2e7d32;background:#edf7ee;border:1px solid #b9dfbe;border-radius:4px;padding:3px 6px;white-space:nowrap;">✓ 已匯出</span>' : ''}
          <span id="ss-arrow-${id}" style="color:var(--copper); font-size:14px;">▼</span>
        </div>

        <div id="ss-detail-${id}" style="display:none; padding:16px; border-top:1px solid rgba(181,115,58,0.12); background:var(--cream);">
          ${ssRenderField('物種 Species', pkg.species, id+'-species')}
          ${ssRenderField('刊登標題 Title', pkg.title, id+'-title')}
          ${ssRenderField('品系 Morph', pkg.morph, id+'-morph')}
          ${ssRenderField('親本 1 Sire (♂)', pkg.sire, id+'-sire')}
          ${ssRenderField('親本 2 Dam (♀)', pkg.dam, id+'-dam')}
          ${ssRenderField('描述 Description', pkg.description, id+'-desc', true)}

          <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:10px; margin-bottom:10px;">
            <div>
              <div style="font-size:11px; color:var(--muted); margin-bottom:4px;">性別 Sex</div>
              <div style="font-size:13px; font-weight:600; color:${sexColor}; padding:6px 10px; background:white; border-radius:5px; border:1px solid rgba(181,115,58,0.15);">${sexLabel}</div>
              ${pkg.sex === 'unset' ? '<div style="font-size:10px; color:#c45; margin-top:3px;">⚠️ 請去「編輯個體」設定性別</div>' : ''}
            </div>
            <div>
              <div style="font-size:11px; color:var(--muted); margin-bottom:4px;">出生年份 Year</div>
              <div style="font-size:13px; font-weight:600; padding:6px 10px; background:white; border-radius:5px; border:1px solid rgba(181,115,58,0.15);">${pkg.birthYear}</div>
            </div>
            <div>
              <div style="font-size:11px; color:var(--muted); margin-bottom:4px;">來源 Source</div>
              <div style="font-size:13px; font-weight:600; padding:6px 10px; background:white; border-radius:5px; border:1px solid rgba(181,115,58,0.15);">CB（自繁）</div>
            </div>
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
            <div>
              <div style="font-size:11px; color:var(--muted); margin-bottom:4px;">接受冷凍食物</div>
              <div style="font-size:13px; font-weight:600; padding:6px 10px; background:white; border-radius:5px; border:1px solid rgba(181,115,58,0.15);">
                ${pkg.frozen === 'yes' ? '✅ 是' : (pkg.frozen === 'no' ? '❌ 否' : '⚠️ 未填')}
              </div>
            </div>
            <div>
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                <div style="font-size:11px; color:var(--muted);">體重 Weight (g)</div>
                ${pkg.weight ? `<button onclick="ssCopy('${pkg.weight}', this)" style="font-size:10px; padding:2px 8px; background:var(--copper); color:white; border:none; border-radius:3px; cursor:pointer;">📋</button>` : ''}
              </div>
              <div style="font-size:13px; font-weight:600; padding:6px 10px; background:white; border-radius:5px; border:1px solid rgba(181,115,58,0.15); ${pkg.weight ? '' : 'color:#c45;'}">${pkg.weight ? pkg.weight + ' g' : '⚠️ 未填'}</div>
            </div>
          </div>

          ${ssRenderField('要價 Price (NT$)', pkg.price ? String(pkg.price) : '(請手動填寫)', id+'-price')}

          <div style="margin-top:14px; padding:12px; background:white; border-radius:6px; border:1px solid rgba(181,115,58,0.15);">
            <div style="font-size:11px; color:var(--muted); margin-bottom:8px; font-weight:600;">📷 照片（${pkg.photos.length} 張，第一張是封面）</div>
            ${pkg.photos.length ? `<div class="ss-photo-strip">${pkg.photos.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener" title="打開第 ${i + 1} 張（可長按存檔）"><img src="${esc(u)}" alt="第 ${i + 1} 張" loading="lazy" onerror="this.parentElement.style.display='none'"></a>`).join('')}</div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
              <button type="button" class="ss-save-photos" data-ss-key="${esc(snakeKey)}" onclick="ssSavePhotos(this.dataset.ssKey, this)">📥 存下全部照片（${pkg.photos.length} 張）</button>
              <button type="button" class="ss-copy-cover" data-url="${esc(pkg.photos[0])}" onclick="ssCopy(this.dataset.url, this)">📋 複製封面網址</button>
            </div>
            <div style="font-size:11px; color:var(--muted); margin-top:6px; line-height:1.6;">手機：按「存下全部照片」→ 選「儲存影像」，一次存進相簿。電腦：存到「下載」資料夾。</div>` : '<div style="font-size:12px; color:#c45;">⚠️ 這隻還沒有照片，先按「編輯」加照片</div>'}
          </div>
        </div>
      </div>
    `;
  }).join('');
};

// 單一欄位渲染（含複製按鈕）
function ssRenderField(label, value, fieldId, multiline) {
  const safeValue = String(value || '');
  // 為 inline onclick 安全處理：先 \ 再 ' 再 \n（順序很重要）
  const escaped = safeValue
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '');
  const display = multiline
    ? `<textarea readonly style="width:100%; min-height:90px; padding:8px 10px; font-size:12px; font-family:inherit; border:1px solid rgba(181,115,58,0.2); border-radius:5px; background:white; resize:vertical;">${esc(safeValue)}</textarea>`
    : `<input readonly value="${esc(safeValue)}" style="width:100%; padding:6px 10px; font-size:13px; border:1px solid rgba(181,115,58,0.2); border-radius:5px; background:white;">`;

  return `
    <div style="margin-bottom:10px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
        <div style="font-size:11px; color:var(--muted); font-weight:600;">${label}</div>
        <button onclick="ssCopy('${escaped}', this)" style="font-size:10px; padding:3px 10px; background:var(--copper); color:white; border:none; border-radius:4px; cursor:pointer; letter-spacing:0.5px;">📋 複製</button>
      </div>
      ${display}
    </div>
  `;
}


// ── T-0078：今天要處理（規則在 today-list.mjs，畫面在 today-ui.mjs）──
let imBackupStatus; // undefined：還沒讀；null：沒有備份過
const todayList = installTodayList({
  data: () => ({
    now: Date.now(), snakes: window.allSnakes || null,
    core: IM_LAST_SALES_LOAD ? { sales: IM.sales, males: IM.males, females: IM.females, animals: IM.animals, siteOf: imSiteProjectionBySaleId } : null,
    food: IM_LAST_FOOD_LOAD ? { rows: IM.foodRows, params: IM.foodParams, isLow } : null,
    backup: imBackupStatus, loadedAt: Math.min(IM_LAST_SALES_LOAD, IM_LAST_FOOD_LOAD)
  }),
  load: async () => {
    if (IM_LOAD_PROMISE) await IM_LOAD_PROMISE; // 總覽正在整批讀，等它就好
    await Promise.all([
      imLoadSalesFast(false, (window.allSnakes || []).map(s => ({ ...s, _id: s._docId || s.id }))),
      imLoadFoodFast(false),
      readBackupStatus({ sdk: inventorySDK, db: db2 }).then(status => { imBackupStatus = status; })
    ]);
  },
  openKind: key => {
    const go = page => window.mobileAdminGo(page);
    if (['awaiting_payment', 'awaiting_delivery', 'fund_due'].includes(key)) { imSetSalesFilter({ stage: key }); go('im-sales'); }
    else if (key === 'auction_today') { imSetField('auction-schedule-search', ''); imSetField('auction-schedule-filter', 'soon'); go('auction-schedule'); }
    else if (key === 'auction_over') window.mobileFilterSnakes('auction');
    else if (key === 'food') go('im-food');
    else if (key === 'backup') go('im-seed');
    else if (key === 'eggs' && document.getElementById('page-im-dashboard').classList.contains('active')) go('im-kpi');
    else { todayList.focus(key); go('im-dashboard'); }
  },
  openRow: (key, row, line) => {
    if (['awaiting_payment', 'awaiting_delivery', 'fund_due'].includes(key)) imOpenSaleCase(row.id, line);
    else if (key === 'isolation') imOpenForm(row.kind, row.id);
    else if (key === 'eggs') { if (row.state === 'waiting') imOpenKPIEdit(row.id); else hatchOpenForDam(row.id); }
    else if (key === 'auction_over') openStatusModal(row.id, row.title, row.status);
    else if (key === 'auction_today') { imSetField('auction-schedule-filter', 'all'); imSetField('auction-schedule-search', row.code || row.title); window.mobileAdminGo('auction-schedule'); }
    else window.mobileAdminGo(key === 'food' ? 'im-food' : 'im-seed');
  }
});
window.imTodayRefresh = todayList.refresh;
window.imTodayBackup = status => { imBackupStatus = status; todayList.refresh(); }; // 備份頁讀到或存好備份時間
todayList.refresh();

// Sales workspace: viewing a case never writes to its record.
window.imFilterSalesStage = key => {
  if (key !== 'all' && !SALES_STAGES.some(stage=>stage.key===key)) return;
  document.getElementById('im-f-sales-stage').value = key;
  document.getElementById('im-f-sales-status').value = '';
  imRenderTable('sales');
};
let saleCaseReturnFocus = null;
window.imCloseSaleCase = (restoreFocus = true) => {
  document.getElementById('im-sale-case-overlay').hidden = true;
  if (restoreFocus && saleCaseReturnFocus?.isConnected) saleCaseReturnFocus.focus();
};
window.imOpenSaleCase = async (id, trigger = null) => {
  await imLoadSalesFast(false);
  const r = IM.sales.find(row=>row._id===id); if (!r) return;
  const site = imSiteProjectionBySaleId(id);
  const stage = salesStage(r, site);
  const arg = esc(JSON.stringify(id));
  const detail = (label, value) => `<div><dt>${label}</dt><dd>${esc(value||'未填寫')}</dd></div>`;
  const price = Number(r.price)||0, cost = Number(r.cost)||0;
  const name = r.nameZh||r.gene||'未命名個體';
  document.getElementById('im-sale-case-title').textContent = name;
  document.getElementById('im-sale-case-body').innerHTML = `
    <div class="sales-case-identity"><span>${esc(r.saleId||'未填編號')}</span><span class="sales-stage ${stage.tone}">${stage.label}</span></div>
    <section class="sales-case-section sales-case-next"><span class="sales-eyebrow">下一步</span><h3>${stage.action}</h3><p>${stage.key==='awaiting_payment'?'成交價已保存，請確認收款後再登記。':stage.key==='reserved'?'保留不等於已付款；確認售出時再保存成交價。':stage.key==='needs_price'?'官網已標示售出，請核對當時實收金額，完成成交資料。':'確認資料後再儲存，查看案件不會改變狀態。'}</p><button class="sales-next-btn" onclick="imSaleNextAction(${arg})">${stage.action}</button></section>
    <section class="sales-case-section"><h3>金額摘要</h3><dl class="sales-case-facts">${detail(r.salePriceCapturedAt||r.status!=='待售'?'成交價':'售價',fmtMoney(price))}${detail('原訂價',fmtMoney(r.saleListPrice??r.price))}${detail('進貨成本',fmtMoney(cost))}${detail('毛利',fmtMoney(price-cost))}${detail('公基金',fmtMoney(r.fund))}${detail('公基金繳納',Number(r.fund)>0?(r.fundPaid?'已繳納':'未繳納'):'免繳')}</dl></section>
    <section class="sales-case-section"><h3>買家與交付</h3><dl class="sales-case-facts">${detail('買家',r.buyer)}${detail('銷售管道',r.channel)}${detail('購買日期',r.purchaseDate)}${detail('出貨日期',r.ship)}${detail('交付狀態',r.delivery)}${detail('成交確認',r.salePriceCapturedAt?imArchiveDateText(r.salePriceCapturedAt):'尚未確認')}</dl></section>
    <section class="sales-case-section"><h3>個體資料</h3><dl class="sales-case-facts">${detail('所有人',r.owner)}${detail('物種',r.species)}${detail('基因／品系',r.gene)}${detail('性別',normalizeSnakeSex(r)==='M'?'公':normalizeSnakeSex(r)==='F'?'母':'未知')}${detail('出生日期',r.birth)}${detail('個性',r.nature)}${detail('接受冷凍',r.frozen)}${detail('體重',r.weight?String(r.weight)+' g':'未填寫')}</dl></section>
    <div class="sales-case-edit"><button class="sales-next-btn" onclick="imSaleCaseAction('edit',${arg})">編輯交易資料</button></div>
    <details class="sales-case-tools"><summary>其他工具與案件管理</summary><div class="sales-case-tool-grid">
      ${r.archived?'':`<button class="action-btn" onclick="imSaleCaseAction('site',${arg})">${imSiteStatusInfo(r).label}</button>`}
      ${site?._id?`<button class="action-btn" onclick="imSaleCaseShare(${arg})">🔗 複製官網連結</button>`:''}
      <button class="action-btn" onclick="imSaleCaseAction('label',${arg})">生成標籤圖</button><button class="action-btn" onclick="imSaleCaseAction('certificate',${arg})">購買證明</button>
      ${r.archived?`<button class="action-btn" onclick="imSaleCaseAction('restore',${arg})">還原案件</button>`:''}
      <button class="action-btn danger" onclick="imSaleCaseAction('delete',${arg})">永久刪除案件</button>
    </div></details>`;
  saleCaseReturnFocus = trigger || document.activeElement;
  document.getElementById('im-sale-case-overlay').hidden = false;
  document.getElementById('im-sale-case-close').focus();
};
window.imSaleCaseShare = id => copySnakeLink(imSiteProjectionBySaleId(id)); // 視窗不關，複製完可以繼續看
window.imSaleCaseAction = async (action, id) => {
  if (!IM.sales.some(row=>row._id===id)) return;
  imCloseSaleCase(false);
  if (action==='edit') await imOpenForm('sales',id);
  else if (action==='site') await imPushToSite(id);
  else if (action==='label') await imOpenPhotoLabel(id);
  else if (action==='certificate') imPrintPurchaseCertificates([id]);
  else if (action==='restore') await imRestoreArchivedSale(id);
  else if (action==='delete') imConfirmDeleteSale(id);
};
window.imSaleNextAction = async id => {
  await imLoadSalesFast(false);
  const r=IM.sales.find(row=>row._id===id); if(!r)return;
  const site=imSiteProjectionBySaleId(id), stage=salesStage(r,site);
  imCloseSaleCase(false);
  if (['complete','archived'].includes(stage.key)) { await imOpenSaleCase(id); return; }
  if (stage.key==='reserved' && site?._id) {
    try {
      const saved=await window.saveCatalogChange(site._id,{status:'sold',publicStatus:'sold',publicVisible:site.publicVisible!==false});
      if(saved){await imLoadSalesFast(true);imRenderTable('sales');window.showToast('✅ 成交價已保存，下一步可登記收款');}
    } catch(error){window.showToast('❌ 未變更案件：'+error.message);}
    return;
  }
  if(stage.key==='sale' && site?._id){openStatusModal(site._id,site.nameZh||r.gene,site.status);return;}
  await imOpenForm('sales',id);
  const next=nextSalesEdit(stage.key);
  if(next.status)document.getElementById('im-f-status').value=next.status;
  if(next.fundPaid)document.getElementById('im-f-fund-paid').value=next.fundPaid;
  const notice=document.createElement('p');notice.className='sales-edit-notice';
  notice.textContent=stage.key==='awaiting_payment'?'請確認已收款，再按儲存完成登記。':stage.key==='fund_due'?'請確認公基金已繳納，再按儲存完成登記。':'資料確認後按儲存，才會更新案件。';
  document.getElementById('im-modal-body').querySelector('.im-modal-title').after(notice);
  const target=document.getElementById(next.focus);
  if(target){const group=target.closest('details');if(group)group.open=true;target.focus();}
};
document.getElementById('im-sale-case-overlay').addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();imCloseSaleCase();return;}
  if(event.key!=='Tab')return;
  const items=[...event.currentTarget.querySelectorAll('button,summary,a[href],input,select')].filter(el=>!el.disabled&&el.getClientRects().length);
  const first=items[0],last=items.at(-1);
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
});
setupAdminWorkspace();
