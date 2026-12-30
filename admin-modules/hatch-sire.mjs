// T-0077：出蛋登記選了母蛇之後，照交配紀錄找這一胎的公蛇（老闆 12-25 說「好」）。
// 交配紀錄存基因名稱和所有人（2026-08-19 起另外存公蛇／母蛇所有人），只在對得上「唯一一隻」時才帶入；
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
// 紀錄的「所有人」：一般交配公蛇、母蛇都是這個人的；要跨人配種會勾「內部合作」，那時看公蛇／母蛇所有人（老闆 12-25）
const recordOwner = r => { const o = norm(r?.owner); return o && o !== '內部合作' ? o : ''; };
const isoDay = t => new Date(t).toISOString().slice(0, 10); // t 是 UTC 午夜，這裡轉回日期不會差一天

// dam：選到的母蛇 {_id, gene, owner}
// breeding：交配紀錄 [{male, female, owner, maleOwner?, femaleOwner?, date}]（2026-08-19 起才存公蛇／母蛇所有人）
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
    if (owner) { if (damOwner && owner !== damOwner) return false; }
    // 2026-08-19 以前的紀錄沒存母蛇所有人：這個名字只有一隻母蛇就是牠；有同名的，看紀錄的「所有人」
    else if (!damUnique && !(recordOwner(r) && recordOwner(r) === damOwner)) return false;
    if (end == null) return true;
    const t = breedDay(r.date);
    return t != null && t <= end && t >= start;
  });
  if (!records.length) return { status: 'none' };

  // 每筆紀錄是跟哪隻公蛇配：有寫公蛇所有人看那欄；舊紀錄看「所有人」名下有沒有這個名字的公蛇；
  // 都分不出來就是同名的每一隻。對到同一隻的紀錄合起來算次數，對到不同隻就是配過好幾隻
  const byMale = new Map();
  for (const r of records) {
    const gene = norm(r.male);
    const same = males.filter(m => norm(m.gene) === gene);
    let owner = norm(r.maleOwner);
    let list = owner ? same.filter(m => norm(m.owner) === owner) : [];
    if (!owner) {
      const ro = recordOwner(r);
      const mine = ro ? same.filter(m => norm(m.owner) === ro) : [];
      if (mine.length) { list = mine; owner = ro; } else list = same;
    }
    if (list.length === 1) owner = norm(list[0].owner);
    const key = list.length === 1 ? list[0] : `${gene}|${owner}`;
    const g = byMale.get(key) || { gene, owner, list, last: -Infinity, times: 0 };
    g.last = Math.max(g.last, breedDay(r.date) ?? -Infinity);
    g.times += 1;
    byMale.set(key, g);
  }
  const groups = [...byMale.values()].sort((a, b) => b.last - a.last);
  if (groups.length > 1) {
    // 同名的公蛇不只一隻時，名字後面加所有人才分得出來
    const twin = g => g.owner && groups.some(o => o !== g && o.gene === g.gene);
    return { status: 'many', genes: groups.map(g => (twin(g) ? `${g.gene}（${g.owner}）` : g.gene)) };
  }

  const { gene, list, last, times } = groups[0];
  if (!list.length) return { status: 'missing', gene };
  if (list.length > 1) return { status: 'male-ambiguous', gene };
  return { status: 'one', male: list[0], lastDate: Number.isFinite(last) ? isoDay(last) : '', times };
}
