// 備份與還原頁（T-0078：先看少了什麼、勾要補回的；整批蓋回收在進階）
import * as sdk from './firebase-bridge.mjs';
import { IS_PREVIEW } from './environment.mjs';
import { captureBackup, parseBackup, planRestore, missingRows, restoreMissing, restoreWithBackup, backupCount,
  recordBackup, readBackupStatus, backupAge, COLLECTION_LABELS } from './backup-restore.mjs';
import { askConfirm } from './ui-dialog.mjs';

const MAX_FILE_MB = 50;
const twTime = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function lastBackupText(status, now = Date.now()) {
  const { days, due } = backupAge(status, now);
  if (days === null) return { text: '還沒有備份過。建議現在就下載一份存起來。', due };
  const when = days === 0 ? '今天' : `${days} 天前`;
  return { text: `上次備份：${when}（${twTime.format(new Date(status.lastAt))}），共 ${Number(status.count) || 0} 筆${due ? '。已經有一陣子了，建議再下載一份' : ''}`, due };
}
export const backupFileName = (now = new Date(), test = IS_PREVIEW) => {
  const p = Object.fromEntries(twTime.formatToParts(now).map(x => [x.type, x.value]));
  return `hm-backup-${test ? 'TEST-' : ''}${p.year}-${p.month}-${p.day}-${p.hour}${p.minute}.json`;
};

export function installBackupUI(db, afterRestore) {
  let entries = null, backup = null, rows = [], busy = false;
  const picked = new Set();
  const byId = id => document.getElementById(id);
  const status = message => { byId('im-seed-status').textContent = message; byId('im-seed-progress').hidden = !message; };
  const pickedEntries = () => rows.filter(row => picked.has(row.key)).flatMap(row => row.entries);
  const update = () => {
    const chosen = rows.filter(row => picked.has(row.key)).length;
    const missingBtn = byId('im-restore-missing-btn');
    missingBtn.disabled = busy || !chosen;
    missingBtn.textContent = chosen ? `補回勾選的 ${chosen} 筆` : '先勾選要補回的資料';
    byId('im-seed-btn').disabled = busy || !entries || !backup || !byId('im-backup-confirmed').checked;
    for (const id of ['im-export-backup', 'im-restore-safety', 'im-restore-file']) byId(id).disabled = busy;
  };
  const setBusy = value => { busy = value; update(); };

  async function refreshStatus() {
    const line = byId('im-backup-last');
    try {
      const saved = await readBackupStatus({ sdk, db }), { text, due } = lastBackupText(saved);
      window.imTodayBackup?.(saved);
      line.textContent = text; line.dataset.due = due ? '1' : '';
    } catch (error) { line.textContent = '讀不到上次備份的時間：' + error.message; line.dataset.due = ''; }
  }
  window.imRefreshBackupStatus = refreshStatus;

  async function download() {
    if (busy) return;
    setBusy(true); backup = null; byId('im-backup-confirmed').checked = false;
    status('正在整理資料…');
    try {
      const captured = await captureBackup({ sdk, db });
      const url = URL.createObjectURL(new Blob([JSON.stringify(captured, null, 2)], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = backupFileName();
      document.body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      backup = captured;
      const count = backupCount(captured);
      let note = '';
      // 檔案已經給了；只是記時間失敗的話，不要讓人以為備份沒成功
      try { await recordBackup({ sdk, db, count }); } catch (error) { note = `（備份時間沒記到：${error.message}）`; }
      status(`✅ 已開始下載 ${anchor.download}，共 ${count} 筆。請確認檔案有存好。${note}`);
      await refreshStatus();
    } catch (error) { status('❌ 備份失敗，已停止：' + error.message); }
    finally { setBusy(false); }
  }

  function renderRows() {
    const box = byId('im-restore-list'), search = byId('im-restore-search').value.trim().toLowerCase();
    box.replaceChildren();
    let lastCollection = '';
    for (const row of rows) {
      if (search && !`${row.title} ${row.note}`.toLowerCase().includes(search)) continue;
      if (row.collection !== lastCollection) {
        const head = document.createElement('div');
        head.className = 'restore-head';
        head.textContent = `${COLLECTION_LABELS[row.collection]}（${rows.filter(other => other.collection === row.collection).length} 筆）`;
        box.append(head); lastCollection = row.collection;
      }
      const label = document.createElement('label');
      label.className = 'restore-row';
      const box2 = document.createElement('input');
      box2.type = 'checkbox'; box2.checked = picked.has(row.key);
      box2.addEventListener('change', () => { if (box2.checked) picked.add(row.key); else picked.delete(row.key); update(); });
      const body = document.createElement('span'), title = document.createElement('b'), note = document.createElement('small');
      title.textContent = row.title;
      note.textContent = [row.note, row.withSite ? '連同官網個體一起補' : '', row.codeInUse ? '⚠ 現在已有同編號的資料，補回會變成兩筆' : ''].filter(Boolean).join('・');
      if (row.codeInUse) note.className = 'warn';
      body.append(title, note); label.append(box2, body); box.append(label);
    }
    if (!box.children.length) box.textContent = '沒有符合的資料';
  }

  async function compare() {
    const names = [...new Set(entries.map(entry => entry.collection))];
    const plan = planRestore(entries, await captureBackup({ sdk, db, collections: names }));
    rows = missingRows(plan.missing); picked.clear();
    byId('im-restore-search').value = '';
    byId('im-restore-missing').hidden = !rows.length;
    byId('im-restore-all').hidden = false;
    byId('im-restore-all-note').textContent = `備份檔有 ${entries.length} 筆：${plan.same} 筆跟現在一樣、${plan.changed.length} 筆內容不同、${plan.missing.length} 筆現在沒有。整批蓋回會把內容不同的都換成備份那時候的樣子，備份之後改過的會退回去；備份裡沒有的資料不會刪。`;
    renderRows();
    return plan;
  }

  byId('im-restore-file').addEventListener('change', async event => {
    entries = null; rows = []; picked.clear(); byId('im-backup-confirmed').checked = false;
    byId('im-restore-missing').hidden = true; byId('im-restore-all').hidden = true;
    const file = event.target.files[0];
    if (!file) { status(''); update(); return; }
    setBusy(true); status('正在比對…');
    try {
      if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`檔案超過 ${MAX_FILE_MB}MB，請確認選的是備份檔`);
      let parsed;
      try { parsed = JSON.parse(await file.text()); } catch { throw new Error('這不是備份檔，請選下載下來的 .json 檔'); }
      entries = parseBackup(parsed);
      const plan = await compare();
      status(plan.missing.length ? `備份裡有 ${rows.length} 筆是現在沒有的，在下面勾選要補回的。`
        : `✅ 備份裡的資料現在都還在，沒有不見的${plan.changed.length ? `（有 ${plan.changed.length} 筆後來改過內容）` : ''}。`);
    } catch (error) { entries = null; status('❌ ' + error.message); }
    finally { setBusy(false); }
  });
  byId('im-restore-search').addEventListener('input', renderRows);
  // 同編號已經有資料的不會被全選，免得變成兩筆；要補還是可以自己勾
  byId('im-restore-pick-all').addEventListener('click', () => { rows.filter(row => !row.codeInUse).forEach(row => picked.add(row.key)); renderRows(); update(); });
  byId('im-restore-pick-none').addEventListener('click', () => { picked.clear(); renderRows(); update(); });
  byId('im-restore-missing-btn').addEventListener('click', async () => {
    const chosen = pickedEntries(), count = rows.filter(row => picked.has(row.key)).length;
    if (busy || !chosen.length) return;
    if (!await askConfirm(`要補回勾選的 ${count} 筆嗎？\n只會加回現在沒有的，現有的資料不會動。\n${IS_PREVIEW ? '目前是離線測試資料。' : '會寫進正式資料。'}`, { ok: '補回' })) return;
    setBusy(true); status('正在補回…');
    try {
      const { restored, skipped } = await restoreMissing({ sdk, db, entries: chosen, onProgress: (done, total) => status(`正在補回… ${done}／${total}`) });
      await afterRestore?.();
      await compare();
      status(`✅ 已補回 ${count} 筆${restored > count ? `（連同官網個體共 ${restored} 份資料）` : ''}${skipped ? `，${skipped} 份現在已經有了所以跳過` : ''}。`);
    } catch (error) {
      status('❌ 補回停止：' + error.message);
      if (error.done) await compare().catch(() => {});
    } finally { setBusy(false); }
  });

  byId('im-backup-confirmed').addEventListener('change', update);
  byId('im-export-backup').addEventListener('click', download);
  byId('im-restore-safety').addEventListener('click', download);
  window.imRunSeed = async () => {
    if (busy || !entries || !backup || !byId('im-backup-confirmed').checked) return;
    // 跟剛存好的那份比：只寫真的不一樣的和不見的，一樣的不用動
    const { missing, changed } = planRestore(entries, backup), targets = [...changed, ...missing];
    if (!targets.length) { status('✅ 現在的資料跟備份一樣，沒有需要蓋回的。'); return; }
    const parts = [changed.length ? `${changed.length} 筆換成備份的內容` : '', missing.length ? `${missing.length} 筆補回來` : ''].filter(Boolean).join('、');
    if (!await askConfirm(`確定整批蓋回？\n會有 ${parts}。\n備份之後改過的會退回去；備份裡沒有的資料不會動。\n${IS_PREVIEW ? '目前是離線測試資料。' : '會寫進正式資料。'}`, { ok: '整批蓋回', danger: true })) return;
    setBusy(true); status('正在還原…');
    try {
      const count = await restoreWithBackup({ sdk, db, entries: targets, backup, confirmed: true, onProgress: (done, total) => status(`正在還原… ${done}／${total}`) });
      await afterRestore?.();
      await compare();
      status(`✅ 已還原 ${count} 筆。`);
    } catch (error) {
      status('❌ 還原停止：' + error.message);
      if (error.done) await compare().catch(() => {});
    }
    finally { backup = null; byId('im-backup-confirmed').checked = false; setBusy(false); }
  };
  update();
}
