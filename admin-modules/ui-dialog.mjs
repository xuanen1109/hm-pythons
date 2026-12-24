// T-0074：後台自己的確認視窗，取代瀏覽器跳出來的 confirm()／alert()。
// 用 <dialog>：按 Esc 等於取消，鍵盤焦點會留在視窗裡。
// 訊息提到刪除、移除、清除、永久、解除、取代時，確定鈕變紅、預設停在「取消」，按 Enter 不會誤按到確定。
// 用法：if (!await askConfirm('確定刪除？')) return;　showAlert('複製失敗');
const DANGER = /刪除|移除|清除|永久|解除|取代/;
let seq = 0;

function open(message, { ok = '確定', cancel = '取消', danger, alertOnly = false } = {}) {
  const text = String(message ?? '');
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    if (typeof d.showModal !== 'function') {   // 很舊的瀏覽器沒有 <dialog>，退回瀏覽器原本的視窗
      if (alertOnly) { window.alert(text); resolve(true); } else resolve(window.confirm(text));
      return;
    }
    const risky = !alertOnly && (danger ?? DANGER.test(text));
    const id = 'ui-dialog-msg-' + (++seq);
    d.className = 'ui-dialog' + (risky ? ' danger' : '');
    d.setAttribute('aria-describedby', id);
    const form = document.createElement('form');
    form.method = 'dialog';
    const p = document.createElement('p');
    p.className = 'ui-dialog-msg';
    p.id = id;
    p.textContent = text;
    const row = document.createElement('div');
    row.className = 'ui-dialog-btns';
    const button = (label, value, cls) => {
      const b = document.createElement('button');
      b.type = 'submit'; b.value = value; b.className = cls; b.textContent = label;
      return b;
    };
    const okBtn = button(ok, 'ok', 'ui-dialog-ok');
    const cancelBtn = alertOnly ? null : button(cancel, 'cancel', 'ui-dialog-cancel');
    if (cancelBtn) row.append(cancelBtn);
    row.append(okBtn);
    form.append(p, row);
    d.append(form);
    d.addEventListener('close', () => { resolve(d.returnValue === 'ok'); d.remove(); }, { once: true });
    document.body.append(d);
    d.showModal();
    (risky ? cancelBtn : okBtn).focus();
  });
}

export const askConfirm = (message, options) => open(message, options);
export const showAlert = (message, options) => open(message, { ...options, alertOnly: true }).then(() => undefined);

// T-0075：照片放大預覽。看到的就是官網會顯示的那張（含浮水印）。點旁邊、按 Esc 或「關閉」都能關。
export function showPhoto(url, caption = '') {
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    if (typeof d.showModal !== 'function') { window.open(url, '_blank', 'noopener'); resolve(); return; }
    d.className = 'ui-dialog ui-dialog-photo';
    const form = document.createElement('form');
    form.method = 'dialog';
    const img = document.createElement('img');
    img.src = url;
    img.alt = caption || '照片預覽';
    form.append(img);
    if (caption) {
      const p = document.createElement('p');
      p.className = 'ui-dialog-msg';
      p.textContent = caption;
      form.append(p);
    }
    const row = document.createElement('div');
    row.className = 'ui-dialog-btns';
    const close = document.createElement('button');
    close.type = 'submit'; close.value = 'ok'; close.className = 'ui-dialog-ok'; close.textContent = '關閉';
    row.append(close);
    form.append(row);
    d.append(form);
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => { d.remove(); resolve(); }, { once: true });
    document.body.append(d);
    d.showModal();
    close.focus();
  });
}
