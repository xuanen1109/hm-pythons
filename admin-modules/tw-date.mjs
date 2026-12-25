// T-0077：台灣的「今天」（YYYY-MM-DD）。
// 原本用 new Date().toISOString()，那是國際標準時間，台灣凌晨 0～8 點會變成前一天；
// 出蛋登記的編號用這個日期，就會整胎差一天。
export function todayTW(now = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(now).map(x => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day}`;
}
