// T-0077：出蛋登記選了母蛇之後，照交配紀錄找這一胎的公蛇（老闆 12-25 說「好」）。
// 交配紀錄只存基因名稱（新紀錄另外存所有人），所以只在對得上「唯一一隻」時才帶入；
// 這段時間配過兩隻以上的公蛇、或同名的蛇不只一隻，就只提示、不自動選。

const DAY = 86400000;
export const SIRE_LOOKBACK_DAYS = 365; // 出生日往前一年內的交配才算

// 交配紀錄的日期：2026-12-25、2026/12/25；看不懂的回傳 null
export function breedDay(raw) {
  const m = String(raw ?? '').trim().match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(t) ? null : t;
}

const norm = v => String(v ?? '').trim();
const isoDay = t => new Date(t).toISOString().slice(0, 10); // t 是 UTC 午夜，這裡轉回日期不會差一天

// dam：選到的母蛇 {_id, gene, owner}
// breeding：交配紀錄 [{male, female, maleOwner?, femaleOwner?, date}]
// males／females：目前的公、母清單 [{_id, gene, owner}]
// hatchDate：出生日期 YYYY-MM-DD；空白就不限時間
// 回傳 status：
//   one            只有一隻公蛇對得上 → {male, lastDate, times}
//   many           這段時間配過兩隻以上 → {genes}（最近的在前）
//   dam-ambiguous  同所有人有同名的母蛇，分不出是哪一隻
//   male-ambiguous 交配紀錄的公蛇有同名的不只一隻 → {gene}
//   missing        交配紀錄的公蛇不在目前清單（賣掉、封存）→ {gene}
//   none           沒有交配紀錄
export function suggestSire({ dam, breeding = [], males = [], females = [], hatchDate = '' } = {}) {
  const damGene = norm(dam?.gene);
  const damOwner = norm(dam?.owner);
  if (!damGene) return { status: 'none' };

  const sameName = females.filter(f => norm(f.gene) === damGene);
  if (sameName.filter(f => !damOwner || norm(f.owner) === damOwner).length > 1) return { status: 'dam-ambiguous' };
  const damUnique = sameName.length <= 1;

  const end = breedDay(hatchDate);
  const start = end == null ? null : end - SIRE_LOOKBACK_DAYS * DAY;
  const records = breeding.filter(r => {
    if (norm(r?.female) !== damGene || !norm(r?.male)) return false;
    const owner = norm(r.femaleOwner);
    // 舊紀錄沒存母蛇所有人：只有這個名字只有一隻母蛇時才算數
    if (owner ? damOwner && owner !== damOwner : !damUnique) return false;
    if (end == null) return true;
    const t = breedDay(r.date);
    return t != null && t <= end && t >= start;
  });
  if (!records.length) return { status: 'none' };

  // 依公蛇基因分組；同一個基因如果寫了兩個不同所有人，就是兩隻不同的公蛇
  const byGene = new Map();
  for (const r of records) {
    const gene = norm(r.male);
    const g = byGene.get(gene) || { gene, owners: new Set(), last: -Infinity, times: 0 };
    if (norm(r.maleOwner)) g.owners.add(norm(r.maleOwner));
    g.last = Math.max(g.last, breedDay(r.date) ?? -Infinity);
    g.times += 1;
    byGene.set(gene, g);
  }
  const groups = [...byGene.values()].sort((a, b) => b.last - a.last);
  if (groups.length > 1 || groups[0].owners.size > 1) {
    const genes = groups.flatMap(g => (g.owners.size > 1 ? [...g.owners].map(o => `${g.gene}（${o}）`) : [g.gene]));
    return { status: 'many', genes };
  }

  const { gene, owners, last, times } = groups[0];
  const owner = [...owners][0] || '';
  const found = males.filter(m => norm(m.gene) === gene && (!owner || norm(m.owner) === owner));
  if (!found.length) return { status: 'missing', gene };
  if (found.length > 1) return { status: 'male-ambiguous', gene };
  return { status: 'one', male: found[0], lastDate: Number.isFinite(last) ? isoDay(last) : '', times };
}
