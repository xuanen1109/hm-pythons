// 既有支出沿用原文件。額外收入獨立儲存，不更動銷售的繳款或結案狀態。
const sources = {
  income: { path: ['im_cost_params', 'fund_incomes'], field: 'fundIncomes' },
  expense: { path: ['im_food_params', '宣恩'], field: 'fundExpenses' }
};

function fundSource(sdk, db, kind) {
  if (!Object.hasOwn(sources, kind)) throw new Error('收支類別不正確');
  const { path, field } = sources[kind];
  return { ref: sdk.doc(db, ...path), field };
}

function rowsOf(snapshot, field) {
  const rows = snapshot.data()?.[field] ?? [];
  if (!Array.isArray(rows)) throw new Error('收支明細格式異常，請先核對備份');
  return rows;
}

export async function readFundEntries({ sdk, db, kind }) {
  const { ref, field } = fundSource(sdk, db, kind);
  const snap = await sdk.getDoc(ref);
  if (snap.metadata?.fromCache) throw new Error('連線後請重新讀取收支明細');
  return rowsOf(snap, field);
}

export function fundTotals(paid, income, expense) {
  const sum = rows => rows?.reduce((total, row) => total + Number(row.amount), 0) ?? null;
  const other = sum(income), spent = sum(expense);
  const received = paid == null || other == null ? null : paid + other;
  const balance = received == null || spent == null ? null : received - spent;
  return { other, spent, received, balance };
}

function entryData(kind, input) {
  const date = String(input.date || '');
  const amount = String(input.amount ?? '').trim();
  const purpose = String(input.purpose || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date) throw new Error('請填寫有效日期');
  if (!/^\d+$/.test(amount) || !Number.isSafeInteger(Number(amount)) || Number(amount) < 1) {
    throw new Error('金額請填大於 0 的整數');
  }
  if (!purpose) throw new Error(kind === 'income' ? '請填寫收入來源' : '請填寫支出用途');
  return { date, amount: Number(amount), purpose, handler: String(input.handler || ''), note: String(input.note || '').trim() };
}

const version = row => JSON.stringify([row.date, row.amount, row.purpose, row.handler, row.note, row.updatedAt, row.createdAt]);

// 每次重讀最新清單，只調整選定的一筆，避免不同裝置互相覆蓋。
export async function changeFundEntry({ sdk, db, kind, id, original, input, remove = false }) {
  const { ref, field } = fundSource(sdk, db, kind);
  if (!id || (original && original._id !== id) || (remove && !original)) throw new Error('請重新選取明細');
  const patch = remove ? null : entryData(kind, input);
  const now = new Date().toISOString();
  return sdk.runTransaction(db, async tx => {
    const rows = [...rowsOf(await tx.get(ref), field)];
    const i = rows.findIndex(row => row._id === id);
    if (original) {
      if (i < 0 || version(original) !== version(rows[i]) || rows.some((row, j) => j !== i && row._id === id)) {
        throw new Error('這筆明細已變動，請重新整理再核對');
      }
      if (remove) rows.splice(i, 1);
      else rows[i] = { ...rows[i], ...patch, updatedAt: now };
    } else {
      if (i >= 0) throw new Error('這筆已儲存，請重新整理核對');
      rows.push({ _id: id, ...patch, createdAt: now, updatedAt: now });
    }
    tx.set(ref, { [field]: rows, [field + 'UpdatedAt']: now }, { merge: true });
    return rows;
  });
}
