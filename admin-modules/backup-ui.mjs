import * as sdk from './firebase-bridge.mjs';
import { IS_PREVIEW } from './environment.mjs';
import { captureBackup, parseBackup, restoreWithBackup } from './backup-restore.mjs';
import { askConfirm } from './ui-dialog.mjs';
export function installBackupUI(db, afterRestore) {
  let entries = null, backup = null, busy = false;
  const byId = id => document.getElementById(id);
  const status = text => { byId('im-seed-status').textContent = text; byId('im-seed-progress').style.display = 'block'; };
  const update = () => { byId('im-seed-btn').disabled = busy || !entries || !backup || !byId('im-backup-confirmed').checked; };
  byId('im-restore-file').addEventListener('change', async event => {
    entries = null; backup = null; byId('im-backup-confirmed').checked = false; update();
    try {
      const file = event.target.files[0];
      if (!file || file.size > 5 * 1024 * 1024) throw new Error('請選擇5MB以內的JSON備份');
      entries = parseBackup(JSON.parse(await file.text()));
      status(`已檢查 ${entries.length} 筆，請下載目前資料備份，再確認還原。`);
    } catch (error) { status('❌ ' + error.message); }
    update();
  });
  byId('im-backup-confirmed').addEventListener('change', update);
  byId('im-export-backup').addEventListener('click', async () => {
    if (busy) return;
    busy = true; backup = null; byId('im-backup-confirmed').checked = false; update();
    try {
      const captured = await captureBackup({ sdk, db });
      const blob = new Blob([JSON.stringify(captured, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob), anchor = document.createElement('a');
      anchor.href = url; anchor.download = `hm-backup-${IS_PREVIEW ? 'TEST-' : ''}${Date.now()}.json`;
      document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
      backup = captured;
      status('備份下載已啟動。請確認下載成功並保存檔案後，勾選下方確認；尚未還原任何資料。');
    } catch (error) { status('❌ 備份失敗，已停止：' + error.message); }
    finally { busy = false; update(); }
  });
  window.imRunSeed = async () => {
    if (busy || !entries || !backup || !byId('im-backup-confirmed').checked) return;
    if (!await askConfirm(`確定合併還原 ${entries.length} 筆文件？\n同ID文件將以備份內容取代；備份外的現有文件不會刪除。\n${IS_PREVIEW ? '目前為離線測試資料。' : '目前為正式資料。'}`)) return;
    busy = true; update();
    try {
      const count = await restoreWithBackup({ sdk, db, entries, backup, confirmed: true });
      status(`✅ 已還原 ${count} 筆；以原文件ID寫入，重試不會新增重複文件。`);
      backup = null; byId('im-backup-confirmed').checked = false;
      await afterRestore?.();
    } catch (error) { status('❌ 還原停止：' + error.message); backup = null; byId('im-backup-confirmed').checked = false; }
    finally { busy = false; update(); }
  };
}
