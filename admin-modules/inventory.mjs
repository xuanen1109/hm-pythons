import './catalog.mjs'; // Initialize the shared app and page helpers before inventory.
import * as inventorySDK from './firebase-bridge.mjs';
import { createHatchOnce } from './reliability.mjs';
import { saleFund, saleMoney, saveSalesEdit } from './sale-pricing.mjs';
import { syncWebsiteProjection, websiteStateToken } from './website-projection.mjs';
import { salesStage, SALES_STAGES, nextSalesEdit } from './sales-workflow.mjs';
import { setupAdminWorkspace, organizeSalesForm } from './admin-workspace.mjs';
import { installBackupUI } from './backup-ui.mjs';
import { getFirestore, collection, addDoc, getDocs, getDoc, doc, updateDoc, deleteDoc, query, orderBy, serverTimestamp, onSnapshot, setDoc, where } from "./firebase-bridge.mjs";
import { getApp } from "./firebase-bridge.mjs";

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
  const keys=['owner','species','gene','nameZh','sex','birth','year','arrivalDate','cost','source','status','sireA','damB','sireId','damId','sireOwner','damOwner','frozen','nature','weight','note','photos','imgUrl','labelImageUrl','labelUpdatedAt','eggRecords','totalEggs','deadFetus','pairPri','pairAlt','pairCount'];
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
window.imArchiveHistoricalSold=async()=>{
  try{
    await imLoadSalesFast(false);
    const sold=(IM.sales||[]).filter(r=>r.status==='到貨、結案');
    if(!sold.length){window.showToast('沒有需要整理的歷史已售出資料');return;}
    const unsettled=sold.filter(r=>(Number(r.fund)||0)>0 && r.fundPaid!==true).length;
    if(!confirm(`找到 ${sold.length} 筆「到貨、結案」紀錄。\n\n將會：\n1. 把對應個體移到資料中心封存庫（不刪除任何原始資料）\n2. 公基金已繳或免繳的交易移到「已歸檔」\n3. 尚未繳公基金的 ${unsettled} 筆仍留在銷售工作區\n\n確定整理？`)) return;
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
    if(!confirm('確定把這隻個體還原到現役資料？歷史銷售案件仍會保留在歸檔中。')) return;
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
    if(!confirm('確定把這筆交易移回銷售工作區？這不會自動把已售出個體還原成現役種蛇。')) return;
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
}

// 手機最常用的銷售頁只讀真正需要的 4 個 collection，
// 不再每次連鼠量、交配、公基金參數一起抓。
async function imLoadSalesFast(force=false) {
  if (!force && IM.sales.length && (Date.now() - IM_LAST_SALES_LOAD) < IM_SALES_CACHE_MS) return;
  if (IM_SALES_LOAD_PROMISE) return IM_SALES_LOAD_PROMISE;
  IM_SALES_LOAD_PROMISE = (async () => {
    const load = async (col) => {
      const snap = await getDocs(collection(db2, col));
      return snap.docs.map(d => ({ _id: d.id, ...d.data() }));
    };
    const [rawMales,rawFemales,rawSales,siteRows] = await Promise.all([
      load(COL.males), load(COL.females), load(COL.sales), load(COL.site).catch(()=>[])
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
  const cards=[
    ['現役個體',activeAnimals.length],
    ['公蛇',activeAnimals.filter(a=>a.sex==='M').length],
    ['母蛇',activeAnimals.filter(a=>a.sex==='F').length],
    ['種蛇主檔',activeAnimals.filter(a=>a.inBreederList).length],
    ['🗃️ 封存庫',archivedAnimals.length]
  ];
  kpi.innerHTML=cards.map(([l,v])=>`<div class="im-kpi"><div class="im-kpi-label">${l}</div><div class="im-kpi-value">${v}</div></div>`).join('');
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
    return `<tr>
      <td style="font-family:monospace;font-size:11px">${esc(imDcCodeOf(a)||'—')}</td>
      <td style="max-width:250px"><b>${esc(a.nameZh||'—')}</b></td>
      <td style="max-width:320px"><b>${esc(a.gene||'—')}</b><div style="font-size:9px;color:var(--muted)">${esc(a.species||'')}</div></td>
      <td>${sexSpan(a)}</td>
      <td>${esc(a.weight??'—')}</td>
      <td>${esc(a.frozen||'—')}</td>
      <td>${a.owner?ownerSpan(a.owner):'—'}</td>
      <td>${esc(a.birth||a.year||'—')}</td>
      <td style="font-size:10px;color:var(--muted)">${esc(a.source||'—')}</td>
      <td>${a.labelImageUrl?`<a href="${esc(a.labelImageUrl)}" target="_blank" title="查看已存標籤圖"><img loading="lazy" decoding="async" src="${esc(a.labelImageUrl)}" style="width:46px;height:46px;object-fit:cover;border-radius:5px;border:1px solid rgba(181,115,58,.18)"></a>`:'<span style="font-size:10px;color:var(--muted)">—</span>'}</td>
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
      alert('公基金友感帳戶：' + account);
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
let IM_FUND_EXPENSES=[];
function fmtMoney(n) { return n!=null&&n!==''?'NT$'+Number(n).toLocaleString():'—'; }
function esc(s) { return String(s||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;'); }
function isLow(r, p) { return r.weeklyUse>0 && r.stock < p.保險庫存週*r.weeklyUse; }
function needQty(r, p) {
  if (r.weeklyUse<=0) return 0;
  return Math.max(0, Math.ceil(p.保險庫存週*r.weeklyUse + p.多叫數量週*r.weeklyUse - r.stock));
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
      const txt = (r.gene+r.species+r.owner+r.source+'').toLowerCase();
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
      const txt = (r.gene+r.species+r.owner+r.source+(r.pairPri||'')+'').toLowerCase();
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
      <td style="color:var(--muted)">${String(i+1).padStart(2,'0')}</td>
      <td>${r.owner?ownerSpan(r.owner):'—'}</td>
      <td style="white-space:nowrap;font-size:12px">${r.date||''}</td>
      <td style="color:#4a7fb5;font-size:12px">${r.male||''}</td>
      <td style="color:var(--copper)">×</td>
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
  const today=new Date().toISOString().slice(0,10);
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
  w.document.write(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>hm.pythons 購買證明</title><style>
    @page{size:A4 portrait;margin:0}*{box-sizing:border-box}body{margin:0;background:#eee;font-family:"Noto Sans TC","Microsoft JhengHei",Arial,sans-serif;color:#35170e}.cert-page{width:210mm;height:297mm;padding:18mm;background:#f8f2e8;page-break-after:always}.cert-page:last-child{page-break-after:auto}.cert-frame{height:100%;background:#fff;border:1px solid #d8b992;padding:15mm;position:relative}.cert-head{display:grid;grid-template-columns:24mm 1fr auto;gap:6mm;align-items:center}.cert-logo{width:22mm;height:22mm;object-fit:contain}.brand{font-family:Georgia,serif;font-size:22px;font-weight:700}.brand-sub{font-size:8px;letter-spacing:3px;color:#b5733a;margin-top:3px}.cert-title{text-align:right}.cert-title strong{display:block;font-size:26px;font-weight:700}.cert-title span{display:block;font-size:9px;letter-spacing:3px;color:#a66532;margin-top:5px}.rule{height:1px;background:#c98d58;margin:10mm 0}.cert-grid{display:grid;grid-template-columns:1fr 1fr;gap:7mm 12mm}.cert-grid>div{border-bottom:1px solid #e4d4c1;padding-bottom:4mm;min-height:18mm}.cert-grid .wide{grid-column:1/-1}.cert-grid label,.note label{display:block;font-size:10px;letter-spacing:1.5px;color:#9a6b49;margin-bottom:2mm}.cert-grid b{font-size:17px;line-height:1.5;font-weight:600}.note{margin-top:9mm;border:1px solid #eadcca;background:#fcf8f2;padding:6mm;min-height:32mm}.note div{font-size:13px;line-height:1.8;color:#6b5344}footer{position:absolute;left:15mm;right:15mm;bottom:12mm;border-top:1px solid #e4d4c1;padding-top:4mm;text-align:center;font-size:9px;letter-spacing:1.5px;color:#a17b61}@media print{body{background:#fff}.cert-page{padding:18mm}}
  </style></head><body>${pages}<script>window.onload=()=>{setTimeout(()=>window.print(),250)}<\/script></body></html>`);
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
  if(!confirm(`確定從這張寄賣單移除「${item.nameZh||item.saleId||'這隻個體'}」？`))return;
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
  if(!confirm(`確定刪除「${b.recipient||''}」這筆寄賣交接單？`))return;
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
  w.document.write(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>寄賣展示交接單</title><style>
  @page{size:A4 portrait;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#eee;font-family:"Noto Sans TC","Microsoft JhengHei",sans-serif;color:#35170e}.sheet{width:210mm;height:297mm;padding:8mm 10mm;background:#f8f2e8;page-break-after:always;overflow:hidden}.sheet:last-child{page-break-after:auto}.frame{height:281mm;background:#fff;border:1px solid #d8b992;padding:7mm 8mm;overflow:hidden}header{display:grid;grid-template-columns:1fr auto;align-items:center;gap:4mm;border-bottom:1px solid #c98d58;padding-bottom:3mm}h1{margin:0;font-size:18px;font-weight:700;line-height:1.15}header small{display:block;color:#a66532;letter-spacing:1.4px;margin-top:1.5px;font-size:8.5px}header>strong{font-size:11px;color:#7a4a18}.meta{display:flex;gap:7mm;flex-wrap:wrap;padding:3mm 0;font-size:9px;line-height:1.2}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:7.4px;line-height:1.22}th,td{border:1px solid #dfd0be;padding:1.35mm 1.1mm;text-align:left;vertical-align:top;word-break:break-word;overflow-wrap:anywhere}th{background:#fbf5ed;font-size:7.2px;white-space:nowrap}.sell-check{white-space:nowrap;line-height:1.45;font-size:7.1px}.sign{display:grid;grid-template-columns:1fr 1fr;column-gap:10mm;row-gap:4mm;margin-top:5mm;font-size:9px}.sign div:last-child{grid-column:1/-1}.sheet table th:nth-child(1),.sheet table td:nth-child(1){width:4.5%}.sheet table th:nth-child(2),.sheet table td:nth-child(2){width:12.5%}.sheet table th:nth-child(3),.sheet table td:nth-child(3){width:15%}.sheet table th:nth-child(4),.sheet table td:nth-child(4){width:5.5%}.sheet table th:nth-child(5),.sheet table td:nth-child(5){width:24%}.sheet table th:nth-child(6),.sheet table td:nth-child(6){width:11%}.sheet table th:nth-child(7),.sheet table td:nth-child(7){width:15%}.sheet table th:nth-child(8),.sheet table td:nth-child(8){width:12.5%}@media print{html,body{background:#fff}.sheet{break-after:page}.sheet:last-child{break-after:auto}}</style></head><body>${copy('我方留存')}${copy('寄賣方留存')}<script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>`);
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
  w.document.write(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>寄賣盒標</title><style>@page{size:60mm 40mm;margin:0}*{box-sizing:border-box}body{margin:0;font-family:"Noto Sans TC","Microsoft JhengHei",sans-serif;color:#35170e}.label{width:60mm;height:40mm;padding:4mm 5mm;page-break-after:always;position:relative;border:.3mm solid #d8b992}.label:last-child{page-break-after:auto}.code{font-size:10px;font-weight:700}.zh{font-size:12px;font-weight:800;margin-top:2mm}.gene{font-size:8.5px;line-height:1.3;margin-top:1.5mm;max-height:10mm;overflow:hidden}.price{position:absolute;right:5mm;bottom:4mm;font-size:16px;font-weight:800;color:#b5733a}</style></head><body>${labels}<script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>`);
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
async function imLoadFundExpensesOnly() {
  IM_FUND_EXPENSES=[];
  const warn=document.getElementById('im-fund-load-warning');
  try {
    const d=await getDoc(doc(db2,COL.foodParams,'宣恩'));
    // 沿用既有可讀寫的成員文件，避免建立新的 Firestore document ID 被規則擋下。
    const data=d.exists()?d.data():{};
    IM_FUND_EXPENSES=Array.isArray(data?.fundExpenses)?data.fundExpenses:[];
    if(warn){warn.style.display='none';warn.textContent='';}
  } catch(e) {
    console.error('[fund] expense load failed',e);
    if(warn){warn.style.display='block';warn.textContent='⚠️ 支出資料暫時無法讀取，但銷售紀錄與繳納狀態不受影響：'+e.message;}
  }
}
function imFundFullStats(){
  const s=imFundSalesStats();
  const expenses=(IM_FUND_EXPENSES||[]).reduce((n,r)=>n+(Number(r.amount)||0),0);
  return {...s,expenses,balance:s.paid-expenses};
}
window.imLoadFundPage=async()=>{
  try { await imLoadSalesFast(false); } catch(e) { console.error('[fund] core load failed',e); window.showToast('❌ 公基金頁銷售資料載入失敗：'+e.message); }
  await imLoadFundExpensesOnly();
  imRenderFundPage();
};
window.imRenderFundPage=()=>{
  const st=imFundFullStats();
  const ownerWrap=document.getElementById('im-fund-owner-summary');
  if(ownerWrap) ownerWrap.innerHTML=imFundOwnerSummaryHtml();
  const bal=document.getElementById('im-fund-balance-summary');
  if(bal) bal.innerHTML=[
    {l:'應繳總額',v:fmtMoney(st.due)},
    {l:'實收總額',v:fmtMoney(st.paid),c:'#2a6b3a'},
    {l:'支出總額',v:fmtMoney(st.expenses),c:'#8b5e10'},
    {l:'目前餘額',v:fmtMoney(st.balance),c:st.balance>=0?'#2a6b3a':'#8b0000'},
  ].map(k=>`<div class="im-kpi"><div class="im-kpi-label">${k.l}</div><div class="im-kpi-value" style="font-size:18px;${k.c?'color:'+k.c:''}">${k.v}</div></div>`).join('');
  const rows=[...(IM_FUND_EXPENSES||[])].sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
  const count=document.getElementById('im-fund-expense-count'); if(count) count.textContent=`共 ${rows.length} 筆支出`;
  const table=document.getElementById('im-table-fund-expenses');
  if(table) table.innerHTML=`<thead><tr><th>日期</th><th>金額</th><th>用途</th><th>經手人</th><th>備註</th><th>操作</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.date||'—')}</td><td style="font-weight:700;color:#8b5e10">${fmtMoney(r.amount)}</td><td>${esc(r.purpose||'')}</td><td>${r.handler?ownerSpan(r.handler):'—'}</td><td style="font-size:11px;color:var(--muted)">${esc(r.note||'—')}</td><td><button class="action-btn" onclick="imOpenFundExpense('${r._id}')">編輯</button><button class="action-btn danger" onclick="imDeleteFundExpense('${r._id}')">刪除</button></td></tr>`).join('')||'<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--muted)">尚無支出紀錄</td></tr>'}</tbody>`;
};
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
window.imOpenFundExpense=(id='')=>{
  const r=(IM_FUND_EXPENSES||[]).find(x=>x._id===id)||{}; const today=new Date().toISOString().slice(0,10);
  document.getElementById('im-modal-body').innerHTML=`<div class="im-modal-title">${id?'編輯':'新增'}公基金支出</div><div class="im-form-grid"><div class="form-group"><label class="form-label">日期 *</label><input class="form-input" type="date" id="im-f-fund-exp-date" value="${esc(r.date||today)}"></div><div class="form-group"><label class="form-label">金額 (NT$) *</label><input class="form-input" type="number" min="1" id="im-f-fund-exp-amount" value="${r.amount||''}"></div><div class="form-group im-form-full"><label class="form-label">用途 *</label><input class="form-input" id="im-f-fund-exp-purpose" value="${esc(r.purpose||'')}"></div><div class="form-group"><label class="form-label">經手人</label><select class="form-select" id="im-f-fund-exp-handler"><option value="">未指定</option>${['有剛','宣恩','Neil'].map(o=>`<option ${r.handler===o?'selected':''}>${o}</option>`).join('')}</select></div><div class="form-group im-form-full"><label class="form-label">備註</label><input class="form-input" id="im-f-fund-exp-note" value="${esc(r.note||'')}"></div></div><div class="im-form-actions"><button class="im-btn-cancel" onclick="imCloseModal()">取消</button><button class="submit-btn" style="width:auto;padding:8px 24px" onclick="imSaveFundExpense('${id}')">儲存</button></div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};
window.imSaveFundExpense=async(id='')=>{
  const date=document.getElementById('im-f-fund-exp-date')?.value||''; const amount=parseInt(document.getElementById('im-f-fund-exp-amount')?.value)||0; const purpose=document.getElementById('im-f-fund-exp-purpose')?.value.trim()||''; const handler=document.getElementById('im-f-fund-exp-handler')?.value||''; const note=document.getElementById('im-f-fund-exp-note')?.value.trim()||'';
  if(!date||amount<=0||!purpose){window.showToast('❌ 請填日期、金額與用途');return;}
  const old=[...(IM_FUND_EXPENSES||[])];
  const data={date,amount,purpose,handler,note,updatedAt:new Date().toISOString()};
  if(id){const i=IM_FUND_EXPENSES.findIndex(x=>x._id===id);if(i>=0)IM_FUND_EXPENSES[i]={...IM_FUND_EXPENSES[i],...data};}
  else IM_FUND_EXPENSES.push({_id:'fund_'+Date.now().toString(36),...data,createdAt:new Date().toISOString()});
  try{
    await setDoc(doc(db2,COL.foodParams,'宣恩'),{
      fundExpenses:IM_FUND_EXPENSES,
      fundExpensesUpdatedAt:new Date().toISOString()
    },{merge:true});
    imCloseModal(); imRenderFundPage(); window.showToast('✅ 支出已儲存');
  }catch(e){
    IM_FUND_EXPENSES=old;
    console.error('[fund] expense save failed',e);
    window.showToast('❌ 支出儲存失敗：'+e.message);
  }
};
window.imDeleteFundExpense=async(id)=>{
  if(!confirm('確定刪除此筆支出？'))return;
  const old=[...(IM_FUND_EXPENSES||[])];
  IM_FUND_EXPENSES=IM_FUND_EXPENSES.filter(x=>x._id!==id);
  try{
    await setDoc(doc(db2,COL.foodParams,'宣恩'),{
      fundExpenses:IM_FUND_EXPENSES,
      fundExpensesUpdatedAt:new Date().toISOString()
    },{merge:true});
    imRenderFundPage(); window.showToast('✅ 支出已刪除');
  }catch(e){
    IM_FUND_EXPENSES=old;
    console.error('[fund] expense delete failed',e);
    window.showToast('❌ 刪除失敗：'+e.message);
  }
};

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
  win.document.write(`<html><head><title>hm.pythons 訂購單 ${today}</title>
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
  </body></html>`);
  win.document.close();
};

// ── DASHBOARD ────────────────────────────────────
window.imRenderDashboard = async () => {
  if (!IM.males.length && !IM.females.length) await imLoadAll();
  const isoAll = [...IM.males,...IM.females].filter(r=>r.status==='隔離中');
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

  // alerts
  const lowAlerts = [];
  Object.entries(IM.foodParams).forEach(([owner,p]) => {
    IM.foodRows.filter(r=>r.owner===owner).forEach(r=>{ if(isLow(r,p)) lowAlerts.push(`${owner}：${r.type} ${r.size}`); });
  });
  document.getElementById('im-dash-alerts').innerHTML = lowAlerts.length
    ? `<div class="im-alert">⚠️ 低庫存：${lowAlerts.join('、')}</div>` : '';

  document.getElementById('im-dash-avail').innerHTML = `<thead><tr style="background:var(--cream)"><th style="padding:8px 12px;color:var(--muted);font-size:11px">所有人</th><th style="padding:8px 12px;color:var(--muted);font-size:11px">基因</th><th style="padding:8px 12px;color:var(--muted);font-size:11px">售價</th></tr></thead>
  <tbody>${avail.map(r=>`<tr style="border-bottom:1px solid rgba(181,115,58,0.07)">
    <td style="padding:8px 12px">${ownerSpan(r.owner)}</td>
    <td style="padding:8px 12px;font-size:11px;max-width:140px;overflow:hidden">${r.gene||''}</td>
    <td style="padding:8px 12px;color:var(--copper);font-weight:600">${fmtMoney(r.price)}</td>
  </tr>`).join('')||'<tr><td colspan="3" style="padding:16px;text-align:center;color:var(--muted)">無</td></tr>'}</tbody>`;

  document.getElementById('im-dash-iso').innerHTML = `<thead><tr style="background:var(--cream)"><th style="padding:8px 12px;color:var(--muted);font-size:11px">所有人</th><th style="padding:8px 12px;color:var(--muted);font-size:11px">基因</th><th style="padding:8px 12px;color:var(--muted);font-size:11px">解隔日</th></tr></thead>
  <tbody>${isoAll.map(r=>`<tr style="border-bottom:1px solid rgba(181,115,58,0.07)">
    <td style="padding:8px 12px">${ownerSpan(r.owner)}</td>
    <td style="padding:8px 12px;font-size:11px">${r.gene||''}</td>
    <td style="padding:8px 12px;font-size:11px;color:#8b5e10">${r.isoEnd||'—'}</td>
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
window._imParentImg = { sireAImg:'', damBImg:'' };

// 個體照片：產生 HTML
function imPhotosHtml() {
  const labelUrl=window._imLabelImageUrl||'';
  return `
  <div class="form-group im-form-full">
    <label class="form-label">個體照片（可上傳多張，拖曳可排序，第一張為主圖）</label>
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
      style="position:relative;width:80px;height:80px;border-radius:8px;overflow:hidden;border:${i===0?'2px solid var(--copper)':'1px solid #ddd'};cursor:grab">
      <img src="${esc(url)}" style="width:100%;height:100%;object-fit:cover" draggable="false">
      ${i===0?'<span style="position:absolute;top:0;left:0;background:var(--copper);color:#fff;font-size:9px;padding:1px 5px;border-bottom-right-radius:6px">主圖</span>':''}
      <button type="button" onclick="imRemovePhoto(${i})" style="position:absolute;top:2px;right:2px;width:18px;height:18px;border-radius:50%;border:none;background:rgba(0,0,0,0.6);color:#fff;font-size:12px;line-height:1;cursor:pointer">×</button>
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
window.imAddPhotos = async (input) => {
  const files = Array.from(input.files||[]);
  if (!files.length) return;
  const status = document.getElementById('im-photos-status');
  let ok = 0, fail = 0;
  for (let i=0;i<files.length;i++) {
    if (status) status.textContent = `上傳中… (${i+1}/${files.length})`;
    const url = await imUploadToCloudinary(files[i]);
    if (url) { window._imPhotos.push(url); imRenderPhotos(); ok++; }
    else fail++;
  }
  if (status) status.textContent = fail ? `⚠️ 成功 ${ok} 張，失敗 ${fail} 張` : '✅ 完成';
  setTimeout(()=>{ if(status) status.textContent=''; }, 3000);
  input.value = '';
};

window.imRemovePhoto = (i) => { window._imPhotos.splice(i,1); imRenderPhotos(); };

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
    window._imLabelImageUrl = r.labelImageUrl || '';
    window._imPhotos = Array.isArray(r.photos) ? [...r.photos] : (r.imgUrl ? [r.imgUrl] : []);
    // 尚未另外上傳個體照片時，直接沿用已存的標籤圖作為主圖。
    if (!window._imPhotos.length && window._imLabelImageUrl) window._imPhotos = [window._imLabelImageUrl];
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
      <div class="form-group"><label class="form-label">解除隔離日期</label><input class="form-input" id="im-f-isoEnd" value="${esc(r.isoEnd||'')}"></div>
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
      <div class="form-group"><label class="form-label">解除隔離日期</label><input class="form-input" id="im-f-isoEnd" value="${esc(r.isoEnd||'')}"></div>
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
      <div class="form-group"><label class="form-label">日期 *</label><input class="form-input" id="im-f-date" type="date" value="${esc(imBreedDateInputValue(r.date||''))}" onchange="imUpdateBreedStats()" oninput="imUpdateBreedStats()"></div>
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
      photos:[...(window._imPhotos||[])], imgUrl:(window._imPhotos||[])[0]||'',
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
      photos:[...(window._imPhotos||[])], imgUrl:(window._imPhotos||[])[0]||'',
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

    window.showToast('✅ 儲存成功！資料中心、官網鏡像與所有個體已同步');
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
    await setDoc(doc(db2, COL.foodParams, owner), data);
    IM.foodParams[owner] = data;
    window.showToast('✅ 儲存成功！');
    imCloseModal();
    imRenderFood();
  } catch(e) { window.showToast('❌ 儲存失敗：'+e.message); }
};

// ── PHOTO LABEL GENERATOR ────────────────────────
const LABEL_LOGO_GRAY = 'data:image/png;base64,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';
const LABEL_LOGO_BLACK = 'data:image/png;base64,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';
const LABEL_LOGO_WHITE = 'data:image/png;base64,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';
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
  document.getElementById('im-modal-body').innerHTML = `
    <div class="im-modal-title">🎨 生成標籤圖</div>
    <p style="font-size:12px;color:var(--muted);margin-bottom:10px">
      上傳蛇的原始照片，或直接用手機正方形拍照，系統會自動取色並合成編號、基因標籤。完成後可直接存進資料中心，不必先下載再上傳。
    </p>
    ${(imDcMasterByCode(r.saleId||'')?.labelImageUrl || r.labelImageUrl)?`
      <div style="display:flex;align-items:center;gap:10px;padding:9px 10px;background:#f8f5f0;border:1px solid rgba(181,115,58,.18);border-radius:7px;margin-bottom:12px">
        <img src="${esc(imDcMasterByCode(r.saleId||'')?.labelImageUrl || r.labelImageUrl)}" style="width:58px;height:58px;object-fit:cover;border-radius:5px">
        <div style="flex:1"><div style="font-size:11px;font-weight:700;color:var(--brown)">✅ 資料中心已有標籤圖</div><div style="font-size:10px;color:var(--muted);margin-top:3px">重新產生後按「覆蓋資料中心」即可更新；官網鏡像也會自動使用最新版。</div></div>
        <a class="action-btn" href="${esc(imDcMasterByCode(r.saleId||'')?.labelImageUrl || r.labelImageUrl)}" target="_blank" style="text-decoration:none">查看</a>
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
      <div style="display:flex;gap:12px;margin-top:6px">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="radio" name="label-logo" value="black" checked onchange="labelRedraw()">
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
  return true;
};

let _labelStripColor = null; // 手動取色，null = 自動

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

function getSelectedLogoSrc() {
  const sel = document.querySelector('input[name="label-logo"]:checked');
  if (sel?.value === 'black') return LABEL_LOGO_BLACK;
  if (sel?.value === 'white') return LABEL_LOGO_WHITE;
  return LABEL_LOGO_GRAY;
}

function getSelectedTextColor(ctx, SIZE) {
  const sel = document.querySelector('input[name="label-text"]:checked');
  const v = sel?.value || 'auto';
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

function labelDraw(img, code, gene) {
  const canvas = document.getElementById('label-canvas');
  const placeholder = document.getElementById('label-canvas-placeholder');
  canvas.style.display = 'block';
  if (placeholder) placeholder.style.display = 'none';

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

  // 1. Draw snake photo (square crop from bottom)
  const srcW = img.width, srcH = img.height;
  const srcSize = Math.min(srcW, srcH);
  const srcX = (srcW - srcSize) / 2;
  const srcY = srcH - srcSize; // bottom crop
  ctx.drawImage(img, srcX, srcY, srcSize, srcSize, 0, 0, SIZE, SIZE);

  // 2. Extract snake body color for strip
  const sc = document.createElement('canvas');
  sc.width = srcW; sc.height = srcH;
  const sCtx = sc.getContext('2d');
  sCtx.drawImage(img, 0, 0);
  const autoColor = getSnakeBodyColor(sCtx, srcW, srcH);
  const stripColor = _labelStripColor || autoColor;

  // 3. Draw color strip（手動取色優先，否則自動）
  ctx.fillStyle = stripColor;
  ctx.fillRect(STRIP_X, 0, STRIP_W, SIZE);

  // 4. Logo
  const logo = new Image();
  logo.onload = () => {
    const sel = document.querySelector('input[name="label-logo"]:checked')?.value || 'gray';
    if (sel === 'black' || sel === 'white') {
      // 黑色和白色直接畫
      ctx.drawImage(logo, LX, LY, LS, LS);
    } else {
      // 白色/灰色：alpha 全設 255 確保清晰
      const lc = document.createElement('canvas');
      lc.width = LS; lc.height = LS;
      const lCtx = lc.getContext('2d');
      lCtx.drawImage(logo, 0, 0, LS, LS);
      const logoData = lCtx.getImageData(0, 0, LS, LS);
      const d = logoData.data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i+3] > 10) {
          if (sel === 'white') { d[i]=255; d[i+1]=255; d[i+2]=255; }
          d[i+3] = 255;
        } else {
          d[i+3] = 0;
        }
      }
      lCtx.putImageData(logoData, 0, 0);
      ctx.drawImage(lc, LX, LY, LS, LS);
    }

    // 5. Text
    const colors = getSelectedTextColor(ctx, SIZE);
    ctx.font = `bold ${FONT_SIZE}px "Courier New", monospace`;
    ctx.fillStyle = colors.main;
    ctx.fillText(code, TX, TY);
    ctx.font = `${Math.round(FONT_SIZE*0.85)}px Arial, sans-serif`;
    ctx.fillStyle = colors.sub;
    ctx.fillText(gene, TX, TY + Math.round(FONT_SIZE * 1.2));
  };
  logo.src = getSelectedLogoSrc();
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
    const url=await imUploadToCloudinary(file);
    if(!url) throw new Error('Cloudinary 上傳失敗');

    const stamp=serverTimestamp();
    const standalone=String(saleDocId||'').startsWith('site:');
    if(standalone){
      const siteId=String(saleDocId).slice(5);
      if(!siteId) throw new Error('找不到官網個體 ID');
      await updateDoc(doc(db2,COL.site,siteId),{
        imgUrl:url,labelImageUrl:url,labelUpdatedAt:stamp,updatedAt:serverTimestamp()
      });
    }else{
      // 銷售紀錄才是資料中心的案件來源，不新增重複案件。
      await updateDoc(doc(db2,COL.sales,saleDocId),{labelImageUrl:url,labelUpdatedAt:stamp});
    }

    // 種蛇主檔若存在也更新；在官網鏡像生成前先更新記憶體，避免舊圖優先蓋掉新圖。
    const master=await imResolveBreederMasterByCode(code||'');
    if(master && (master._sourceType==='males'||master._sourceType==='females')){
      await updateDoc(doc(db2,COL[master._sourceType],master._sourceId),{labelImageUrl:url,labelUpdatedAt:serverTimestamp()});
      master.labelImageUrl=url;
    }
    const sale=!standalone?(IM.sales||[]).find(x=>String(x._id)===String(saleDocId)):null;
    if(sale){
      sale.labelImageUrl=url;
      await imSyncWebsiteProjectionForSale({...sale},{createIfMissing:false});
    }
    (IM.animals||[]).forEach(a=>{
      if((saleDocId && a._sourceType==='sales'&&String(a._sourceId)===String(saleDocId)) ||
         (code&&imDcCodeOf(a).toLowerCase()===String(code).toLowerCase()))a.labelImageUrl=url;
    });
    if(document.getElementById('page-im-data-center')?.classList.contains('active')) imRenderDataCenter();
    if(document.getElementById('page-im-sales')?.classList.contains('active')) imRenderTable('sales');
    window._imLabelImageUrl=url;
    if (window._editLabelGeneratorContext && String(window._editLabelGeneratorContext.saleDocId||'') === String(saleDocId||'') && typeof window.imApplyGeneratedLabelToEdit === 'function') {
      try {
        window.imApplyGeneratedLabelToEdit(url, { saleDocId, code });
      } catch (syncErr) {
        console.warn('[labelSaveToDataCenter] edit modal sync failed', syncErr);
      }
    }
    window.showToast(standalone&&!master?'✅ 標籤圖已存到個體照片':'✅ 標籤圖已存到資料中心並同步個體照片');
    imCloseModal();
  } catch(e) {
    console.error('[labelSaveToDataCenter]',e);
    window.showToast('❌ 儲存標籤圖失敗：'+(e.message||e));
    if(btn){btn.disabled=false;btn.textContent=oldText||'💾 存到資料中心';}
  }
};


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
  return {
    code:r.saleId||'', morph:r.gene||'', species:speciesKey,
    nameZh, nameEn:(r.gene||'')+sexEn,
    tags:(r.gene||'').split(' ').filter(t=>t.length>1&&t.length<30),
    price:basePrice, specialPrice:special,
    ...(r.salePriceCapturedAt ? { soldPrice: r.price } : {}),
    status:(publicStatus==='ready'||!visible)?'ready':publicStatus, publicVisible:publicStatus==='ready'?false:!!visible, publicStatus,
    auctionUrl:settings.auctionUrl!==undefined?settings.auctionUrl:(existing.auctionUrl||''),
    auctionEnd:settings.auctionEnd!==undefined?settings.auctionEnd:(existing.auctionEnd||''),
    auctionDescription:settings.auctionDescription!==undefined?settings.auctionDescription:(existing.auctionDescription||''),
    imgUrl:img,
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
  if(!confirm(`會把目前 ${IM.sales.length} 筆銷售紀錄建立／更新成官網鏡像。尚未公開的個體會保持「隱藏」，不會突然出現在前台。確定？`))return;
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
installBackupUI(db2, async () => { await imLoadSalesFast(true); await loadSnakes(true); });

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
  if (!owners.length) { alert('尚未載入鼠量資料，請先進入鼠量庫存頁面再試'); return; }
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
  if(!confirm('確定刪除這筆進口批次？')) return;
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

function imKpiRecords(f) {
  if (Array.isArray(f?.eggRecords)) {
    return f.eggRecords.map((r,i)=>({
      id: String(r.id || `egg_${i}`),
      date: imKpiNormalizeDate(r.date),
      totalEggs: Math.max(0, Number(r.totalEggs || 0) || 0),
      badEggs: Math.max(0, Number(r.badEggs ?? r.deadFetus ?? r.slugs ?? 0) || 0)
    })).filter(r=>r.date || r.totalEggs || r.badEggs);
  }
  return [];
}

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
  await imLoadBreedersFast(false);
  const ownerF = document.getElementById('kpi-f-owner')?.value||'';
  const yearF = document.getElementById('kpi-f-year')?.value||'';

  const years = [...new Set(IM.females.flatMap(f=>imKpiRecords(f).map(r=>imKpiYearOf(r.date))).filter(Boolean))].sort().reverse();
  const yrSel = document.getElementById('kpi-f-year');
  if (yrSel) {
    const cur = yrSel.value;
    yrSel.innerHTML = '<option value="">全部年份</option>'+years.map(y=>`<option value="${y}" ${y===cur?'selected':''}>${y}</option>`).join('');
    if (cur && !years.includes(cur)) yrSel.value = '';
  }

  const females = IM.females.filter(r => (!ownerF||r.owner===ownerF)).sort((a,b) => {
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
    document.getElementById('im-kpi-panels').innerHTML = '<div style="padding:24px;color:var(--muted)">沒有母蛇資料</div>';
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
    const dateText = records.length ? records.map(r=>r.date.replace(/-/g,'/')).join('、') : (hasLegacy ? '舊資料待補產蛋日期' : '尚無產蛋紀錄');

    let kpiBlock = '';
    if (type === 'ball_python') {
      kpiBlock = `<div style="min-width:95px;text-align:right">
        <div style="font-size:10px;color:var(--muted)">KPI（100 = 標準）</div>
        <div style="font-size:25px;font-weight:800;color:${ball?.score>=120?'#126b38':ball?.score>=100?'#2a6b3a':ball?.score>=85?'var(--copper)':'var(--brown)'}">${ball?.score ?? '—'} <span style="font-size:13px">${ball?.grade||'—'}</span></div>
        <div style="font-size:10px;color:var(--muted)">球蟒平均基準 ${BALL_PYTHON_AVG_EGGS} 顆</div>
      </div>`;
    } else if (type === 'leopard_gecko') {
      kpiBlock = `<div style="min-width:95px;text-align:right"><div style="font-size:10px;color:var(--muted)">本期產蛋次數</div><div style="font-size:25px;font-weight:800">${sum.clutches}</div></div>`;
    }

    html += `<div style="background:white;border:1px solid rgba(181,115,58,.14);border-radius:8px;padding:14px 16px;box-shadow:0 1px 5px rgba(59,26,16,.03)">
      <div style="display:grid;grid-template-columns:minmax(220px,1.5fr) repeat(4,minmax(90px,.55fr)) minmax(115px,.65fr);gap:16px;align-items:center">
        <div style="min-width:0">
          <div style="font-size:14px;font-weight:700;color:var(--brown);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(f.gene||'')}</div>
          <div style="font-size:10px;color:var(--muted);margin-top:4px">${ownerSpan(f.owner)} · ${f.species||''}${f.year?' · '+f.year+'年':''}</div>
          <div style="font-size:10px;color:var(--muted);margin-top:5px">產蛋日期：${dateText}</div>
        </div>
        <div><div style="font-size:10px;color:var(--muted)">總蛋數</div><div style="font-size:23px;font-weight:700">${sum.totalEggs}</div></div>
        <div><div style="font-size:10px;color:var(--muted)">有效蛋</div><div style="font-size:23px;font-weight:700;color:#2a6b3a">${sum.goodEggs}</div></div>
        <div><div style="font-size:10px;color:var(--muted)">廢蛋</div><div style="font-size:23px;font-weight:700;color:${sum.badEggs?'#8b0000':'var(--brown)'}">${sum.badEggs}</div></div>
        <div><div style="font-size:10px;color:var(--muted)">有效率</div><div style="font-size:19px;font-weight:700">${sum.totalEggs?sum.quality.toFixed(1)+'%':'—'}</div></div>
        ${kpiBlock || '<div></div>'}
      </div>
      <div style="margin-top:10px;display:flex;justify-content:flex-end"><button class="action-btn" style="max-width:150px;padding:7px 12px" onclick="imOpenKPIEdit(\'${f._id}\')">產蛋紀錄</button></div>
    </div>`;
  });
  html += '</div>';
  document.getElementById('im-kpi-panels').innerHTML = html;
};

window.imOpenKPIEdit = (femaleId) => {
  const f = IM.females.find(x=>x._id===femaleId);
  if (!f) return;
  const type = imKpiSpeciesType(f);
  const records = imKpiRecords(f).sort((a,b)=>b.date.localeCompare(a.date));
  const legacyTotal = Math.max(0, Number(f.totalEggs||0)||0);
  const legacyBad = Math.max(0, Number(f.deadFetus ?? f.slugs ?? 0)||0);
  const rows = records.length ? records.map(r=>`<div style="display:grid;grid-template-columns:1fr 90px 90px auto;gap:8px;align-items:end;margin-bottom:8px" data-kpi-row data-id="${r.id}">
      <div><label class="form-label">產蛋日期</label><input class="form-input kpi-rec-date" type="date" value="${r.date}"></div>
      <div><label class="form-label">總蛋數</label><input class="form-input kpi-rec-total" type="number" min="0" value="${r.totalEggs}"></div>
      <div><label class="form-label">廢蛋數</label><input class="form-input kpi-rec-bad" type="number" min="0" value="${r.badEggs}"></div>
      <button class="action-btn danger" style="height:38px" onclick="this.closest('[data-kpi-row]').remove()">刪除</button>
    </div>`).join('') : '';

  const legacyNote = (!records.length && (legacyTotal||legacyBad)) ? `<div class="im-alert" style="margin-bottom:12px">⚠️ 這隻有舊 KPI 數字：總蛋 ${legacyTotal}、廢蛋 ${legacyBad}。請補上產蛋日期後儲存，系統會轉成正式年度紀錄。</div>` : '';
  const defaultTotal = (!records.length ? legacyTotal : 0);
  const defaultBad = (!records.length ? legacyBad : 0);

  document.getElementById('im-modal-body').innerHTML = `
    <div class="im-modal-title">產蛋紀錄 — ${esc((f.gene||'').substring(0,38))}</div>
    <div style="font-size:11px;color:var(--muted);margin:-10px 0 14px">${type==='ball_python'?'球蟒：同一年度最多一筆產蛋紀錄。':'豹紋守宮：同一年可記錄多次產蛋。'}</div>
    ${legacyNote}
    <div id="kpi-record-list">${rows}</div>
    <div style="border-top:1px solid rgba(181,115,58,.12);padding-top:14px;margin-top:10px">
      <div style="font-size:12px;font-weight:700;margin-bottom:9px">新增產蛋紀錄</div>
      <div style="display:grid;grid-template-columns:1fr 100px 100px;gap:8px">
        <div><label class="form-label">產蛋日期</label><input class="form-input" id="kpi-new-date" type="date"></div>
        <div><label class="form-label">總蛋數</label><input class="form-input" id="kpi-new-total" type="number" min="0" value="${defaultTotal}"></div>
        <div><label class="form-label">廢蛋數</label><input class="form-input" id="kpi-new-bad" type="number" min="0" value="${defaultBad}"></div>
      </div>
      <button class="action-btn" style="margin-top:9px;width:100%" onclick="imKPIAddRecord('${femaleId}')">＋ 加入這次產蛋</button>
    </div>
    <div class="im-form-actions">
      <button class="im-btn-cancel" onclick="imCloseModal()">取消</button>
      <button class="submit-btn" style="width:auto;padding:8px 24px" onclick="imSaveKPIData('${femaleId}')">儲存全部紀錄</button>
    </div>`;
  document.getElementById('im-modal-overlay').classList.add('show');
};

window.imKPIAddRecord = (femaleId) => {
  const f = IM.females.find(x=>x._id===femaleId);
  if (!f) return;
  const date = imKpiNormalizeDate(document.getElementById('kpi-new-date')?.value);
  const total = Math.max(0, parseInt(document.getElementById('kpi-new-total')?.value)||0);
  const bad = Math.max(0, parseInt(document.getElementById('kpi-new-bad')?.value)||0);
  if (!date) { window.showToast('❌ 請選擇產蛋日期'); return; }
  if (bad > total) { window.showToast('❌ 廢蛋數不能大於總蛋數'); return; }
  const existingRows = [...document.querySelectorAll('#kpi-record-list [data-kpi-row]')];
  if (imKpiSpeciesType(f)==='ball_python') {
    const y = date.slice(0,4);
    if (existingRows.some(row=>String(row.querySelector('.kpi-rec-date')?.value||'').slice(0,4)===y)) {
      window.showToast(`❌ 球蟒 ${y} 年已經有產蛋紀錄，請直接修改原紀錄`); return;
    }
  }
  const id = `egg_${Date.now()}_${Math.random().toString(36).slice(2,7)}`;
  document.getElementById('kpi-record-list').insertAdjacentHTML('beforeend', `<div style="display:grid;grid-template-columns:1fr 90px 90px auto;gap:8px;align-items:end;margin-bottom:8px" data-kpi-row data-id="${id}">
    <div><label class="form-label">產蛋日期</label><input class="form-input kpi-rec-date" type="date" value="${date}"></div>
    <div><label class="form-label">總蛋數</label><input class="form-input kpi-rec-total" type="number" min="0" value="${total}"></div>
    <div><label class="form-label">廢蛋數</label><input class="form-input kpi-rec-bad" type="number" min="0" value="${bad}"></div>
    <button class="action-btn danger" style="height:38px" onclick="this.closest('[data-kpi-row]').remove()">刪除</button>
  </div>`);
  document.getElementById('kpi-new-date').value='';
  document.getElementById('kpi-new-total').value='0';
  document.getElementById('kpi-new-bad').value='0';
};

window.imSaveKPIData = async (femaleId) => {
  const f = IM.females.find(x=>x._id===femaleId);
  if (!f) return;
  const rows = [...document.querySelectorAll('#kpi-record-list [data-kpi-row]')];
  const eggRecords = [];
  const seenYears = new Set();
  for (const row of rows) {
    const date = imKpiNormalizeDate(row.querySelector('.kpi-rec-date')?.value);
    const totalEggs = Math.max(0, parseInt(row.querySelector('.kpi-rec-total')?.value)||0);
    const badEggs = Math.max(0, parseInt(row.querySelector('.kpi-rec-bad')?.value)||0);
    if (!date) { window.showToast('❌ 每筆產蛋紀錄都必須有日期'); return; }
    if (badEggs > totalEggs) { window.showToast('❌ 廢蛋數不能大於總蛋數'); return; }
    if (imKpiSpeciesType(f)==='ball_python') {
      const y = date.slice(0,4);
      if (seenYears.has(y)) { window.showToast(`❌ 球蟒 ${y} 年只能有一筆產蛋紀錄`); return; }
      seenYears.add(y);
    }
    eggRecords.push({ id: row.dataset.id || `egg_${Date.now()}`, date, totalEggs, badEggs });
  }
  eggRecords.sort((a,b)=>a.date.localeCompare(b.date));
  const latest = eggRecords[eggRecords.length-1];
  const data = {
    eggRecords,
    totalEggs: latest?.totalEggs || 0,
    deadFetus: latest?.badEggs || 0,
  };
  try {
    await updateDoc(doc(db2, COL.females, femaleId), data);
    const idx = IM.females.findIndex(x=>x._id===femaleId);
    if (idx>-1) IM.females[idx] = {...IM.females[idx], ...data};
    window.showToast('✅ 產蛋紀錄與 KPI 已更新！');
    imCloseModal();
    imRenderKPI();
  } catch(e) { window.showToast('❌ 儲存失敗：'+e.message); }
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
};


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
document.addEventListener('click', (e) => {
  const hatchPage = document.getElementById('page-hatch') || document.getElementById('view-hatch');
  if (hatchPage && hatchPage.contains(e.target)) {
    hatchForceParentSelectUI();
  }
}, true);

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

window.hatchSave = async (legacyTarget='') => {
  hatchNormalizeDeadFetus();
  const total = Math.max(0, parseInt(document.getElementById('hatch-count')?.value) || 0);
  const dead = Math.min(total, Math.max(0, parseInt(document.getElementById('hatch-dead-fetus')?.value) || 0));
  const count = Math.max(0, total - dead);
  const code = hatchGetCode();
  if (!code) { window.showToast('❌ 請填寫完整基本資訊'); return; }
  if (count <= 0) { window.showToast('❌ 沒有存活小蛇可以建立'); return; }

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
  if (!confirm(`確定建立本胎 ${items.length} 隻小蛇？\n\n💰 銷售／出清：${salesCount} 隻\n🐍 自留種蛇：${breederCount} 隻\n\n建立後會分別進入對應清單。`)) return;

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
    </div>`;
    window.showToast(`✅ 已建立 ${saved} 隻：銷售 ${savedSales}／自留 ${savedBreeders}`);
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
      // Set today's date as default
      const today = new Date().toISOString().split('T')[0];
      const dateEl = document.getElementById('hatch-date');
      const arrivalEl = document.getElementById('hatch-arrival-date');
      if (dateEl && !dateEl.value) dateEl.value = today;
      if (arrivalEl && !arrivalEl.value) arrivalEl.value = dateEl?.value || today;
      try {
        await imLoadBreedersFast(false);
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
    imgUrl: snake.imgUrl || ''
  };
}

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
    alert('複製失敗：' + err.message);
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

function ssGetExportedSet() {
  try {
    const raw = JSON.parse(localStorage.getItem(SS_EXPORTED_STORAGE_KEY) || '[]');
    return new Set(Array.isArray(raw) ? raw.map(String) : []);
  } catch (_) {
    return new Set();
  }
}

function ssSaveExportedSet(set) {
  localStorage.setItem(SS_EXPORTED_STORAGE_KEY, JSON.stringify([...set]));
}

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

window.ssClearExportedMarks = () => {
  if (!confirm('要清除這台瀏覽器上的 ScaleSwap「已匯出」標記嗎？\\n不會刪除任何蛇的資料。')) return;
  localStorage.removeItem(SS_EXPORTED_STORAGE_KEY);
  showToast('✅ 已清除 ScaleSwap 已匯出標記');
  ssRender();
};

window.ssExportSelectedCsv = () => {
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
    const names = missingFrozen.slice(0, 8).map(s => s.code || s.nameZh || s.morph || '未命名').join('\\n');
    alert(`以下 ${missingFrozen.length} 隻尚未設定「接受冷凍食物」，請先到編輯個體補上：\\n\\n${names}${missingFrozen.length > 8 ? '\\n…' : ''}`);
    return;
  }

  const exported = ssGetExportedSet();
  const repeated = selected.filter(s => exported.has(ssSnakeKey(s)));
  if (repeated.length) {
    const names = repeated.slice(0, 8).map(s => s.code || s.nameZh || s.morph || '未命名').join('\\n');
    if (!confirm(`⚠️ 你選的個體中有 ${repeated.length} 隻曾在這台瀏覽器匯出過：\\n\\n${names}${repeated.length > 8 ? '\\n…' : ''}\\n\\n仍要再次匯出嗎？`)) return;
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

  selected.forEach(s => exported.add(ssSnakeKey(s)));
  ssSaveExportedSet(exported);

  const exportedCount = selected.length;
  ssSelectedIds.clear();
  showToast(`✅ 已匯出 ${exportedCount} 隻 ScaleSwap CSV，並標記為已匯出`);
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
            <div style="font-size:11px; color:var(--muted); margin-bottom:8px; font-weight:600;">📷 圖片（封面）</div>
            <div style="display:flex; gap:10px; align-items:flex-start;">
              <img src="${pkg.imgUrl}" style="width:80px; height:80px; object-fit:cover; border-radius:5px;" onerror="this.style.display='none'">
              <div style="flex:1;">
                <div style="font-size:10px; color:var(--muted); word-break:break-all; margin-bottom:6px;">${esc(pkg.imgUrl)}</div>
                <button onclick="ssCopy('${pkg.imgUrl.replace(/'/g, "\\'")}', this)" style="font-size:11px; padding:4px 10px; background:var(--copper); color:white; border:none; border-radius:4px; cursor:pointer;">📋 複製網址</button>
                <a href="${pkg.imgUrl}" download target="_blank" style="font-size:11px; padding:4px 10px; background:#4a7fb5; color:white; border:none; border-radius:4px; text-decoration:none; margin-left:6px;">⬇️ 下載</a>
              </div>
            </div>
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
      <button class="action-btn" onclick="imSaleCaseAction('label',${arg})">生成標籤圖</button><button class="action-btn" onclick="imSaleCaseAction('certificate',${arg})">購買證明</button>
      ${r.archived?`<button class="action-btn" onclick="imSaleCaseAction('restore',${arg})">還原案件</button>`:''}
      <button class="action-btn danger" onclick="imSaleCaseAction('delete',${arg})">永久刪除案件</button>
    </div></details>`;
  saleCaseReturnFocus = trigger || document.activeElement;
  document.getElementById('im-sale-case-overlay').hidden = false;
  document.getElementById('im-sale-case-close').focus();
};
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
