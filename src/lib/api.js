/* =====================================================================
   api.js — 编排层
   主数据 ← Bitget (REST 播种, 实时由 ws.js 推送);
   恐惧贪婪 ← alternative.me; 多空持仓人数比 ← Binance (散户/大户, 降级);
   多时间级别背离 ← 各级别小K线集 + divergenceOf。
   主数据失败抛错, 其余全部静默降级。
   ===================================================================== */
import { fetchBitgetSeed, fetchBitgetCandles, SYMBOL } from "./bitget.js";
import { fetchFearGreed } from "./sentiment.js";
import { fetchBinanceLS } from "./binance.js";
import { divergenceOf, trendOf } from "./indicators.js";

const TFS = ["15m", "1h", "4h", "1D", "1W"];

async function fetchTFExtras(currentTf, seedCandles) {
  const others = TFS.filter((t) => t !== currentTf);
  const results = await Promise.allSettled(others.map((t) => fetchBitgetCandles(t, 80)));
  const divMap = {}, trendMap = {};
  divMap[currentTf] = divergenceOf(seedCandles);
  trendMap[currentTf] = trendOf(seedCandles);
  others.forEach((t, i) => {
    const ck = results[i].status === "fulfilled" ? results[i].value : null;
    divMap[t] = ck ? divergenceOf(ck) : "无";
    trendMap[t] = ck ? trendOf(ck) : null;
  });
  return { divMap, trendMap };
}

export async function fetchAll(tf) {
  const [seedR, fgR, lsR] = await Promise.allSettled([
    fetchBitgetSeed(tf), fetchFearGreed(), fetchBinanceLS(tf),
  ]);
  if (seedR.status !== "fulfilled") throw seedR.reason || new Error("行情获取失败");
  const seed = seedR.value;
  const fearGreed = fgR.status === "fulfilled" ? fgR.value : null;
  const ls = lsR.status === "fulfilled" ? lsR.value : null;
  let divMap = null, trendMap = null;
  try { const ex = await fetchTFExtras(tf, seed.candles); divMap = ex.divMap; trendMap = ex.trendMap; } catch { /* 降级 */ }
  const ticker = { ...seed.ticker };
  const funding = ticker.funding; delete ticker.funding;
  return {
    ticker, candles: seed.candles, book: seed.book,
    derivs: { funding, taker: seed.taker, ls },
    sentiment: { fearGreed },
    divMap, trendMap,
  };
}

export { SYMBOL };
