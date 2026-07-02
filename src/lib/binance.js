/* =====================================================================
   binance.js — 多空持仓人数比 (Binance 合约公开数据, 经 /binance 代理)
   三路: 散户人数比(全市场账户) · 大户人数比(顶级交易者账户) ·
        大户持仓比(顶级交易者持仓)。取 12 期历史算变化斜率。
   用途: 趋势判断参考 — 大户方向=聪明钱顺势, 散户极端=逆向警示。
   失败静默降级 (美区 Binance 常受限, 缺失不影响核心信号)。
   ===================================================================== */
const BIN_PERIOD = { "15m": "15m", "1h": "1h", "4h": "4h", "1D": "1d", "1W": "1d" }; // 无周线粒度, 周线沿用日线近似

async function series(url) {
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const j = await res.json();
    if (!Array.isArray(j) || !j.length) return null;
    const pts = j.map((d) => {
      const L = +d.longAccount, S = +d.shortAccount;
      return isFinite(L) && isFinite(S) && L + S > 0 ? L / (L + S) : null;
    }).filter((x) => x != null);
    if (!pts.length) return null;
    const cur = pts[pts.length - 1], first = pts[0];
    return {
      longPct: +(cur * 100).toFixed(1), shortPct: +((1 - cur) * 100).toFixed(1),
      ratio: +((1 - cur) ? cur / (1 - cur) : 99).toFixed(2),
      slope: +((cur - first) * 100).toFixed(1),          // 12期内 多头人数占比 变化 (百分点)
    };
  } catch { return null; }
}

export async function fetchBinanceLS(tf) {
  const p = BIN_PERIOD[tf] || "4h";
  const q = `symbol=BTCUSDT&period=${p}&limit=12`;
  const [retail, topAcct, topPos] = await Promise.all([
    series(`/binance/futures/data/globalLongShortAccountRatio?${q}`),
    series(`/binance/futures/data/topLongShortAccountRatio?${q}`),
    series(`/binance/futures/data/topLongShortPositionRatio?${q}`),
  ]);
  return retail || topAcct || topPos ? { retail, topAcct, topPos } : null;
}
