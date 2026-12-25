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

// T-0076：有單選題的視窗。groups 每組預設選第一個；按確定回傳 { key: value }，取消回傳 null。
// 用法：const pick = await askChoices({ message, notes: ['特價：1,500 → 1,300'], groups: [{ key, label, options: [{ value, text }] }] });
export function askChoices({ message = '', notes = [], groups = [], ok = '確定', cancel = '取消' } = {}) {
  const defaults = () => Object.fromEntries(groups.map(g => [g.key, g.options?.[0]?.value]));
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    if (typeof d.showModal !== 'function') { resolve(window.confirm(String(message)) ? defaults() : null); return; }
    const n = ++seq;
    d.className = 'ui-dialog ui-dialog-choices';
    d.setAttribute('aria-describedby', 'ui-dialog-msg-' + n);
    const form = document.createElement('form');
    form.method = 'dialog';
    const p = document.createElement('p');
    p.className = 'ui-dialog-msg';
    p.id = 'ui-dialog-msg-' + n;
    p.textContent = String(message ?? '');
    form.append(p);
    if (notes.length) {
      const list = document.createElement('ul');
      list.className = 'ui-dialog-notes';
      notes.forEach(text => { const li = document.createElement('li'); li.textContent = text; list.append(li); });
      form.append(list);
    }
    groups.forEach((g, gi) => {
      const set = document.createElement('fieldset');
      set.className = 'ui-dialog-choice';
      const legend = document.createElement('legend');
      legend.textContent = g.label;
      set.append(legend);
      (g.options || []).forEach((o, oi) => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'radio'; input.name = `ui-choice-${n}-${gi}`; input.value = o.value; input.checked = oi === 0;
        const span = document.createElement('span');
        span.textContent = o.text;
        label.append(input, span);
        set.append(label);
      });
      form.append(set);
    });
    const row = document.createElement('div');
    row.className = 'ui-dialog-btns';
    const button = (label, value, cls) => {
      const b = document.createElement('button');
      b.type = 'submit'; b.value = value; b.className = cls; b.textContent = label;
      return b;
    };
    const okBtn = button(ok, 'ok', 'ui-dialog-ok');
    row.append(button(cancel, 'cancel', 'ui-dialog-cancel'), okBtn);
    form.append(row);
    d.append(form);
    d.addEventListener('close', () => {
      const picked = d.returnValue === 'ok' ? Object.fromEntries(groups.map((g, gi) => [g.key,
        form.querySelector(`input[name="ui-choice-${n}-${gi}"]:checked`)?.value ?? g.options?.[0]?.value])) : null;
      d.remove();
      resolve(picked);
    }, { once: true });
    document.body.append(d);
    d.showModal();
    okBtn.focus();
  });
}
