// T-0078：單隻個體的官網連結。貼到 LINE、FB 會出現照片和名字（那一頁是 netlify/functions/snake-share.mjs）
import { IS_PREVIEW } from './environment.mjs';
import { showAlert } from './ui-dialog.mjs';

export const shareUrl = (id, origin = IS_PREVIEW ? location.origin : 'https://hmpythons.com') => `${origin}/s/${encodeURIComponent(String(id))}`;
// 跟官網 isPublic 同一套規則；空字串就是客人看得到，不然回傳原因
export function shareProblem(snake) {
  if (!snake) return '找不到這隻的官網資料';
  if (snake.status === 'ready') return '這隻還在「準備上架」，改成待售後客人才打得開連結';
  if (snake.publicVisible === false || snake.adminHidden === true) return '這隻設定成不在官網顯示，客人打不開連結';
  return ['sale', 'reserved', 'auction', 'sold'].includes(snake.status) ? '' : '這隻的狀態不會在官網顯示，客人打不開連結';
}
export async function copyText(value) {
  try { await navigator.clipboard.writeText(value); return true; } catch { /* LINE 內建瀏覽器或舊瀏覽器走下面 */ }
  const field = document.createElement('textarea');
  field.value = value; field.readOnly = true; field.style.cssText = 'position:fixed;top:0;opacity:0';
  document.body.append(field); field.select(); field.setSelectionRange(0, value.length);
  try { return document.execCommand('copy'); } catch { return false; } finally { field.remove(); }
}
export async function copySnakeLink(snake) {
  const problem = shareProblem(snake);
  if (problem) { window.showToast('⚠️ ' + problem); return false; }
  const url = shareUrl(snake.id ?? snake._id);
  if (!await copyText(url)) { await showAlert('這個瀏覽器不能自動複製，請長按選取連結：\n' + url); return false; }
  window.showToast(snake.imgUrl ? '✅ 連結已複製，貼到 LINE 會出現照片和名字' : '✅ 連結已複製（還沒放照片，預覽會是官網的圖）');
  return true;
}
