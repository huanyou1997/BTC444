import { useState, useEffect, useCallback, useRef } from "react";
import {
  Activity, RefreshCw, AlertTriangle, Layers, Zap, ShieldAlert,
  Bell, Brain, Signal, Gauge, Maximize2, Crosshair, Flame, Users, Radar,
} from "lucide-react";
import { fetchAll } from "./lib/api.js";
import { analyze } from "./lib/indicators.js";
import { createBitgetWS } from "./lib/ws.js";
import { diffNotifications, fire, requestPermission, supported } from "./lib/notify.js";

/* BTCUSDT 永续 · 纯规则实时信号 (Bybit WS 推送 + Binance 多空交叉验证 + 本地通知) */

const C = {
  bg: "#0A0D13", bg2: "#0E121B", panel: "#121826", panelHi: "#161D2C",
  border: "#1F2738", txt: "#E7ECF5", sub: "#8B95A9", faint: "#5C6679",
  green: "#0ECB81", red: "#F6465D", gold: "#F0B90B", goldD: "#A9810A", blue: "#4F9DFF",
};
const nf0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const fmt = (v) => (typeof v === "number" && isFinite(v) ? nf0.format(v) : "—");
const fmtRange = (a, b) => (typeof a === "number" && typeof b === "number" ? `${fmt(a)} – ${fmt(b)}` : "—");
const pctStr = (v) => (typeof v === "number" ? `${v > 0 ? "+" : ""}${v}%` : "—");

const INITIAL = {
  price: 0, ts: "", change24h: 0, high24h: 0, low24h: 0,
  regime: "—", trend: "—", rsi: 50, rsiZone: "—", atrPct: 0, divergence: "无",
  macd: null, kdj: null, vp: null, fearGreed: null,
  taker: null, support: [0, 0, 0], resistance: [0, 0, 0],
  boll: null, vwap: null, liq: null, ls: null, divTF: null, adx: null, mtf: null, rating: { overall: 0, category: "—", osc: { buy: 0, sell: 0, neutral: 0, score: 0 }, ma: { buy: 0, sell: 0, neutral: 0, score: 0 } },
  smc: { structure: "—", event: { type: "—", dir: "", level: null }, zone: "—", zonePct: 0, demandOB: null, supplyOB: null, bullFVG: null, bearFVG: null, bsl: null, ssl: null, sweep: "无", bias: "—", score: 0 },
  spark: [], signal: {
    dir: "观望", dirType: "flat", label: "加载中", confidence: 1, timeframe: "—",
    entryLow: 0, entryHigh: 0, sl: null, tp1: null, tp2: null, rr1: 0, rr2: 0,
    tpBasis: null, slBasis: null, tp1Pct: 50, tp2Pct: 50, tp1Str: null, tp2Str: null,
    leverage: "—", position: "—", trigger: "正在获取实时行情并计算…", invalidation: "—", altPlan: "", cappedNote: "",
  },
};

const dirMeta = (t) =>
  t === "long" ? { c: C.green, label: "做多 LONG", arrow: "▲" }
  : t === "short" ? { c: C.red, label: "做空 SHORT", arrow: "▼" }
  : { c: C.gold, label: "观望 WAIT", arrow: "■" };
const biasColor = (s) => (s && s.includes("偏空") ? C.red : s && s.includes("偏多") ? C.green : C.txt);
const structColor = (s) => (s && s.includes("上升") ? C.green : s && s.includes("下降") ? C.red : C.txt);
const zoneColor = (z) => (z === "折价区" ? C.green : z === "溢价区" ? C.red : C.txt);
const biasC = (b) => (b === "看多" ? C.green : b === "看空" ? C.red : C.txt);
const TF_SHORT = { "15m": "15m", "1h": "1h", "4h": "4h", "1D": "日", "1W": "周" };
const divTFText = (m, cur) => {
  if (!m) return cur && cur !== "无" ? (cur.includes("涨") ? "底背离" : "顶背离") : "无";
  const parts = ["15m", "1h", "4h", "1D", "1W"].filter((k) => m[k] === "顶背离" || m[k] === "底背离").map((k) => `${TF_SHORT[k]}${m[k] === "顶背离" ? "顶" : "底"}`);
  return parts.length ? parts.join("·") : "无";
};
const divTFColor = (m, cur) => {
  if (!m) return cur && cur.includes("涨") ? C.green : cur && cur.includes("跌") ? C.red : C.faint;
  let top = 0, bot = 0;
  for (const k of Object.keys(m)) { if (m[k] === "顶背离") top++; if (m[k] === "底背离") bot++; }
  return top && bot ? C.gold : top ? C.red : bot ? C.green : C.faint;
};
const fgColor = (v) => (v < 25 ? "#F6465D" : v < 45 ? "#F6925D" : v <= 55 ? C.gold : v <= 75 ? "#7BC86C" : C.green);
function FgGauge({ value }) {
  const x = Math.max(0, Math.min(100, value));
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ position: "relative", height: 8, borderRadius: 4, background: "linear-gradient(90deg,#F6465D,#F0B90B,#0ECB81)" }}>
        <div style={{ position: "absolute", left: `${x}%`, top: -3, transform: "translateX(-50%)", width: 3, height: 14, borderRadius: 2, background: C.txt, boxShadow: "0 0 0 2px rgba(0,0,0,.45)" }} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: C.faint, marginTop: 3 }}>
        <span>恐惧</span><span>中性</span><span>贪婪</span>
      </div>
    </div>
  );
}
const agreeColor = (a) => (a === "一致" ? C.green : a === "略有分歧" ? C.gold : a === "分歧" ? C.red : C.faint);
const wsMeta = (s) =>
  s === "open" ? { label: "⚡ 实时推送", color: C.green }
  : s === "connecting" ? { label: "连接中…", color: C.gold }
  : s === "reconnecting" ? { label: "重连中…", color: C.gold }
  : { label: "REST 轮询", color: C.faint };

function liveCandles(base, price) {
  if (!base || !base.length || !isFinite(price)) return base;
  const arr = base.slice();
  const lc = { ...arr[arr.length - 1] };
  lc.c = price; lc.h = Math.max(lc.h, price); lc.l = Math.min(lc.l, price);
  arr[arr.length - 1] = lc;
  return arr;
}

/* ---------- 小组件 ---------- */
function Stars({ n }) {
  return <span style={{ letterSpacing: 1 }}>{[1, 2, 3, 4, 5].map((i) =>
    <span key={i} style={{ color: i <= n ? C.gold : "#39414F", fontSize: 15 }}>★</span>)}</span>;
}
function Spark({ data, up }) {
  if (!data || data.length < 2) return null;
  const w = 280, h = 50, p = 3;
  const min = Math.min(...data), max = Math.max(...data), rng = max - min || 1;
  const pts = data.map((v, i) => [p + (i / (data.length - 1)) * (w - 2 * p), p + (1 - (v - min) / rng) * (h - 2 * p)]);
  const line = pts.map((pt, i) => (i ? "L" : "M") + pt[0].toFixed(1) + " " + pt[1].toFixed(1)).join(" ");
  const area = `M${pts[0][0].toFixed(1)} ${h - p} ` + pts.map((pt) => "L" + pt[0].toFixed(1) + " " + pt[1].toFixed(1)).join(" ") + ` L${pts[pts.length - 1][0].toFixed(1)} ${h - p} Z`;
  const col = up ? C.green : C.red;
  return (
    <svg width="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ display: "block" }}>
      <defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={col} stopOpacity="0.30" /><stop offset="100%" stopColor={col} stopOpacity="0" />
      </linearGradient></defs>
      <path d={area} fill="url(#sg)" /><path d={line} fill="none" stroke={col} strokeWidth="1.5" />
    </svg>
  );
}
function Panel({ icon: Icon, title, accent, children }) {
  return (
    <div style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 12, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Icon size={15} color={accent || C.sub} strokeWidth={2.2} />
        <span style={{ fontSize: 12, letterSpacing: 1.2, color: C.sub, fontWeight: 600 }}>{title}</span>
      </div>
      {children}
    </div>
  );
}
function KV({ k, v, vc }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
      <span style={{ fontSize: 12.5, color: C.sub }}>{k}</span>
      <span style={{ fontSize: 13.5, color: vc || C.txt, fontFamily: "ui-monospace, Menlo, monospace", fontWeight: 600 }}>{v}</span>
    </div>
  );
}
function Chip({ label, value, color }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, background: C.bg2, border: `1px solid ${C.border}`, borderRadius: 7, padding: "3px 9px", fontSize: 11.5 }}>
      <span style={{ color: C.faint }}>{label}</span>
      <span style={{ color: color || C.txt, fontWeight: 700, fontFamily: "ui-monospace, monospace" }}>{value}</span>
    </span>
  );
}
function Badge({ text, color }) {
  return <span style={{ fontSize: 10, fontWeight: 700, color, border: `1px solid ${color}66`, borderRadius: 5, padding: "1px 6px" }}>{text}</span>;
}
function Bar({ ratio }) {
  const longPct = Math.max(8, Math.min(92, (ratio / (ratio + 1)) * 100));
  return <div style={{ display: "flex", height: 6, borderRadius: 4, overflow: "hidden", background: C.red, marginTop: 2 }}>
    <div style={{ width: `${longPct}%`, background: C.green }} />
  </div>;
}
function Level({ color, tag, v }) {
  return <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
    <span style={{ fontSize: 10.5, fontWeight: 700, color, border: `1px solid ${color}55`, borderRadius: 5, padding: "1px 6px" }}>{tag}</span>
    <span style={{ fontSize: 14, fontWeight: 700, color: C.txt, fontFamily: "ui-monospace, Menlo, monospace" }}>{fmt(v)}</span>
  </div>;
}
function Ladder({ sig }) {
  const { sl, entryLow, entryHigh, tp1, tp2 } = sig;
  const vals = [sl, entryLow, entryHigh, tp1, tp2].filter((v) => typeof v === "number");
  if (vals.length < 4) return null;
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const padv = (hi - lo) * 0.08 || 1; lo -= padv; hi += padv;
  const pct = (v) => ((hi - v) / (hi - lo)) * 100;
  const entryMid = (entryLow + entryHigh) / 2, risk = Math.abs(entryMid - sl);
  const rr = (tp) => (risk ? (Math.abs(entryMid - tp) / risk).toFixed(1) : "—");
  const Line = ({ v, color, label }) => (
    <div style={{ position: "absolute", left: 0, right: 0, top: `${pct(v)}%` }}>
      <div style={{ borderTop: `1.5px solid ${color}`, opacity: 0.9 }} />
      <div style={{ position: "absolute", right: 0, top: -11, background: C.bg2, border: `1px solid ${color}`, borderRadius: 6, padding: "2px 7px", fontSize: 11, color, fontFamily: "ui-monospace, monospace", fontWeight: 700, whiteSpace: "nowrap" }}>{label}</div>
    </div>
  );
  return (
    <div style={{ position: "relative", height: 230, margin: "6px 4px 2px 4px" }}>
      <div style={{ position: "absolute", left: 0, right: 0, top: `${pct(entryHigh)}%`, height: `${pct(entryLow) - pct(entryHigh)}%`, background: "rgba(240,185,11,0.10)", borderTop: `1px dashed ${C.gold}`, borderBottom: `1px dashed ${C.gold}` }}>
        <div style={{ position: "absolute", left: 0, top: "50%", transform: "translateY(-50%)", background: C.bg2, border: `1px solid ${C.gold}`, borderRadius: 6, padding: "2px 7px", fontSize: 11, color: C.gold, fontFamily: "ui-monospace, monospace", fontWeight: 700, whiteSpace: "nowrap" }}>入场 {fmtRange(entryLow, entryHigh)}</div>
      </div>
      <Line v={sl} color={C.red} label={`止损 ${fmt(sl)}${sig.slBasis === "liq" ? " 🛡避池" : ""}`} />
      <Line v={tp1} color={C.green} label={`止盈1 ${fmt(tp1)}${sig.tpBasis === "liq" ? " 减半" : ""} · 1:${rr(tp1)}`} />
      <Line v={tp2} color={C.green} label={`止盈2 ${fmt(tp2)}${sig.tpBasis === "liq" ? " 清仓" : ""} · 1:${rr(tp2)}`} />
    </div>
  );
}
function Field({ e, k, v, mono, vc }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
      <span style={{ width: 18, fontSize: 13 }}>{e}</span>
      <span style={{ fontSize: 12.5, color: C.sub, width: 78, flexShrink: 0 }}>{k}</span>
      <span style={{ fontSize: 14, color: vc || C.txt, fontWeight: 700, fontFamily: mono ? "ui-monospace, Menlo, monospace" : "inherit" }}>{v}</span>
    </div>
  );
}
function Note({ color, label, text }) {
  if (!text || text === "—") return null;
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
      <span style={{ flexShrink: 0, fontSize: 10.5, fontWeight: 700, color, border: `1px solid ${color}66`, borderRadius: 5, padding: "1px 6px", marginTop: 1 }}>{label}</span>
      <span style={{ fontSize: 12.5, color: C.sub, lineHeight: 1.5 }}>{text}</span>
    </div>
  );
}
function Group({ label, children }) {
  return <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
    <span style={{ fontSize: 11, color: C.faint, letterSpacing: 1 }}>{label}</span>{children}
  </div>;
}
function WsPill({ status }) {
  const m = wsMeta(status), live = status === "open";
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 10, fontWeight: 700, color: m.color, border: `1px solid ${m.color}66`, borderRadius: 20, padding: "1px 8px" }}>
    <span style={{ width: 6, height: 6, borderRadius: 6, background: m.color, animation: live ? "pulse 1.2s infinite" : "none" }} />{m.label}
  </span>;
}

const TF_ORDER = ["15m", "1h", "4h", "1D", "1W"];
function TrendCard({ data }) {
  const m = data.mtf, a = data.adx;
  const biasCol = m ? (m.bias === "多头共振" ? C.green : m.bias === "空头共振" ? C.red : C.gold) : C.faint;
  const adxPct = a ? Math.min(100, (a.adx / 60) * 100) : 0;
  return (
    <div style={{ background: `linear-gradient(180deg, ${C.panelHi}, ${C.panel})`, border: `1px solid ${C.border}`, borderRadius: 14, padding: "12px 14px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <Radar size={14} color={C.gold} strokeWidth={2.2} />
          <span style={{ fontSize: 11.5, letterSpacing: 1, color: C.sub, fontWeight: 600 }}>趋势雷达 · 多级别共振</span>
        </span>
        {m ? <span style={{ fontSize: 12.5, fontWeight: 800, color: biasCol }}>{m.bias} {m.bias !== "分歧/混合" ? `${Math.max(m.bullN, m.bearN)}/${m.n}` : ""}</span> : <span style={{ fontSize: 11, color: C.faint }}>加载中…</span>}
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        {TF_ORDER.map((k) => {
          const t = m && m.map ? m.map[k] : null;
          const col = t === "多头" ? C.green : t === "空头" ? C.red : t === "震荡" ? C.faint : "#2A3140";
          const lab = k === "1D" ? "日" : k === "1W" ? "周" : k;
          return (
            <div key={k} style={{ flex: 1, textAlign: "center", padding: "5px 0", borderRadius: 8, background: `${col}1c`, border: `1px solid ${col}55` }}>
              <div style={{ fontSize: 10, color: C.sub }}>{lab}</div>
              <div style={{ fontSize: 11, fontWeight: 700, color: col }}>{t === "多头" ? "多" : t === "空头" ? "空" : t === "震荡" ? "荡" : "—"}</div>
            </div>
          );
        })}
      </div>
      {a ? (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginBottom: 3 }}>
            <span style={{ color: C.sub }}>ADX 趋势强度 <b style={{ color: a.adx >= 22 ? C.gold : C.faint }}>{a.adx}</b> · {a.strength}</span>
            <span style={{ fontFamily: "ui-monospace, monospace" }}>
              <span style={{ color: C.green }}>+DI {a.pdi}</span> / <span style={{ color: C.red }}>−DI {a.mdi}</span>
              <b style={{ marginLeft: 6, color: a.dir === "多头" ? C.green : C.red }}>{a.dir}</b>
            </span>
          </div>
          <div style={{ height: 5, borderRadius: 3, background: C.bg2, overflow: "hidden" }}>
            <div style={{ width: `${adxPct}%`, height: "100%", background: a.adx >= 35 ? C.gold : a.adx >= 22 ? "#8a7a2e" : "#39414F" }} />
          </div>
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: 10.5, color: C.faint, marginTop: 7 }}>
        {data.ls ? <span>大户 <b style={{ color: data.ls.bias === "偏多" ? C.green : data.ls.bias === "偏空" ? C.red : C.txt }}>{data.ls.bias}</b></span> : null}
        <span>SMC <b style={{ color: biasC(data.smc.bias) }}>{data.smc.bias}</b></span>
        {data.liq && data.liq.magnet ? <span>磁吸 <b style={{ color: data.liq.magnet.dir.includes("上") ? C.green : data.liq.magnet.dir.includes("下") ? C.red : C.txt }}>{data.liq.magnet.dir.slice(0, 2)}</b></span> : null}
        {data.divTF ? <span>背离 <b style={{ color: divTFColor(data.divTF, data.divergence) }}>{divTFText(data.divTF, data.divergence)}</b></span> : null}
      </div>
    </div>
  );
}
function LiqRow({ c, up, strongest }) {
  const isTop = strongest != null && c.price === strongest;
  const dot = isTop ? C.gold : up ? C.red : C.green;
  const sz = 6 + Math.round((c.strength / 100) * 8);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 7, padding: "2px 0" }}>
      <span style={{ width: 16, display: "flex", justifyContent: "center" }}>
        <span style={{ width: sz, height: sz, borderRadius: "50%", background: dot, boxShadow: isTop ? `0 0 6px ${C.gold}` : "none" }} />
      </span>
      <span style={{ fontFamily: "ui-monospace, monospace", fontSize: 12.5, color: C.txt, minWidth: 52 }}>{fmt(c.price)}</span>
      <span style={{ fontSize: 10.5, color: C.sub, minWidth: 44 }}>{c.distPct > 0 ? "+" : ""}{c.distPct}%</span>
      <span style={{ fontSize: 10, color: up ? C.red : C.green, minWidth: 52 }}>{c.label}</span>
      <span style={{ flex: 1, height: 4, background: C.bg2, borderRadius: 2, overflow: "hidden" }}>
        <span style={{ display: "block", height: "100%", width: `${c.strength}%`, background: dot }} />
      </span>
    </div>
  );
}
function SignalCard({ data }) {
  const sig = data.signal, m = dirMeta(sig.dirType), flat = sig.dirType === "flat";
  const rsiColor = data.rsi < 35 ? C.green : data.rsi > 65 ? C.red : C.txt;
  return (
    <div style={{ background: `linear-gradient(180deg, ${C.panelHi}, ${C.panel})`, border: `1px solid ${m.c}55`, borderRadius: 14, overflow: "hidden", boxShadow: `0 0 0 1px ${m.c}18, 0 18px 40px -24px ${m.c}` }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", borderBottom: `1px solid ${C.border}`, background: `${m.c}10` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: m.c, fontWeight: 800, fontSize: 17 }}><span style={{ fontSize: 13 }}>{m.arrow}</span>{m.label}</span>
          <span style={{ fontSize: 12, color: C.sub }}>{sig.label}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 11, color: C.faint }}>信心</span><Stars n={sig.confidence} />
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 7, padding: "10px 16px 0" }}>
        <Chip label="评级" value={data.rating.category} color={data.rating.category.includes("买入") ? C.green : data.rating.category.includes("卖出") ? C.red : C.gold} />
        <Chip label="RSI" value={`${data.rsi} ${data.rsiZone}`} color={rsiColor} />
        <Chip label="ATR" value={`${data.atrPct}%`} />
        <Chip label="MACD" value={data.macd ? data.macd.state.split(" · ")[0] : "—"} color={data.macd ? (data.macd.hist >= 0 ? C.green : C.red) : C.faint} />
        <Chip label="KDJ" value={data.kdj ? data.kdj.bias : "—"} color={data.kdj ? (data.kdj.bias === "偏多" ? C.green : data.kdj.bias === "偏空" ? C.red : C.sub) : C.faint} />
        <Chip label="BOLL" value={data.boll ? `${data.boll.pctB}%` : "—"} color={data.boll ? (data.boll.pctB > 100 ? C.red : data.boll.pctB < 0 ? C.green : C.txt) : C.faint} />
        <Chip label="VWAP" value={data.vwap ? `${data.vwap.dist > 0 ? "+" : ""}${data.vwap.dist}%` : "—"} color={data.vwap ? (data.vwap.dist >= 0 ? C.green : C.red) : C.faint} />
        <Chip label="清算" value={data.liq ? fmt(data.liq.strongest.price) : "—"} color={C.gold} />
        <Chip label="恐贪" value={data.fearGreed ? data.fearGreed.value : "—"} color={data.fearGreed ? fgColor(data.fearGreed.value) : C.faint} />
        <Chip label="SMC" value={data.smc.bias} color={biasC(data.smc.bias)} />
        <Chip label="状态" value={data.regime} color={C.blue} />
        <Chip label="背离" value={divTFText(data.divTF, data.divergence)} color={divTFColor(data.divTF, data.divergence)} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1.05fr 0.95fr", gap: 0 }}>
        <div style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: 9, borderRight: `1px solid ${C.border}` }}>
          <Field e="⏱" k="时间级别" v={sig.timeframe} />
          <Field e="🎯" k={flat ? "参考区间" : "开仓区间"} v={fmtRange(sig.entryLow, sig.entryHigh)} mono />
          <Field e="💔" k={sig.slBasis === "liq" ? "止损·避池🛡" : "止损位"} v={fmt(sig.sl)} mono vc={C.red} />
          <Field e="❤️" k={sig.tpBasis === "liq" ? "止盈·清算池🎯" : "止盈位"} v={sig.tp1 ? (sig.tpBasis === "liq" ? `${fmt(sig.tp1)}减半 / ${fmt(sig.tp2)}清仓` : `${fmt(sig.tp1)}  /  ${fmt(sig.tp2)}`) : "—"} mono vc={C.green} />
          <Field e="⚖️" k="收益风险比" v={flat ? "—" : `1:${sig.rr1}  /  1:${sig.rr2}`} mono vc={C.gold} />
          <Field e="✖️" k="建议杠杆" v={sig.leverage} mono />
          <Field e="🔶" k="仓位占比" v={sig.position} mono />
        </div>
        <div style={{ padding: "8px 12px 6px" }}>
          {flat ? (
            <div style={{ height: 230, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, color: C.gold, textAlign: "center" }}>
              <Zap size={26} /><span style={{ fontSize: 13, fontWeight: 700 }}>观望 · 等待触发</span>
              <span style={{ fontSize: 11.5, color: C.sub, padding: "0 10px" }}>当前价非优势位</span>
            </div>
          ) : <Ladder sig={sig} />}
        </div>
      </div>

      <div style={{ padding: "12px 16px", borderTop: `1px solid ${C.border}`, display: "flex", flexDirection: "column", gap: 8 }}>
        <Note color={C.blue} label="触发条件" text={sig.trigger} />
        <Note color={C.red} label="失效条件" text={sig.invalidation} />
        <Note color={C.sub} label="备选方案" text={sig.altPlan} />
        {sig.cappedNote ? <Note color={C.gold} label="风控" text={sig.cappedNote} /> : null}
        {(sig.tpBasis === "liq" || sig.slBasis === "liq") ? <Note color={C.gold} label="清算池策略" text={`${sig.tpBasis === "liq" ? `分批止盈: TP1 近池减半(强度${sig.tp1Str})、TP2 ${sig.tp2Str ? `强池(强度${sig.tp2Str})` : "延伸位"}清仓` : ""}${sig.tpBasis === "liq" && sig.slBasis === "liq" ? " · " : ""}${sig.slBasis === "liq" ? "止损已移至反向清算池之外, 防磁吸位前被扫损" : ""}`} /> : null}
      </div>
    </div>
  );
}

/* ---------- 主体 ---------- */
export default function App() {
  const [data, setData] = useState(INITIAL);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState(null);
  const [tf, setTf] = useState("4h");
  const [risk, setRisk] = useState("均衡");
  const [notifyOn, setNotifyOn] = useState(false);
  const [wsStatus, setWsStatus] = useState("connecting");

  const tfRef = useRef(tf), riskRef = useRef(risk), ndRef = useRef(null);
  const wsRef = useRef(null), busy = useRef(false);
  const notifyOnRef = useRef(false), prevSignalRef = useRef(null), firedKeysRef = useRef(new Set());

  useEffect(() => { tfRef.current = tf; riskRef.current = risk; }, [tf, risk]);

  const runNotifications = useCallback((out, price) => {
    if (!notifyOnRef.current) return;
    if (!supported() || Notification.permission !== "granted") return;
    const events = diffNotifications(prevSignalRef.current, out, price);
    for (const ev of events) {
      if (!firedKeysRef.current.has(ev.key)) { firedKeysRef.current.add(ev.key); fire(ev); }
    }
    prevSignalRef.current = out.signal;
    if (firedKeysRef.current.size > 300) firedKeysRef.current.clear();
  }, []);

  // REST 播种 / 重新播种 (K线 + 多所多空比 + 资金费率)
  const seed = useCallback(async () => {
    if (busy.current) return;
    busy.current = true; setLoading(true); setError("");
    try {
      const nd = await fetchAll(tf);
      ndRef.current = nd;
      const out = analyze(nd, tf, risk);
      setData(out); setUpdated(new Date());
      runNotifications(out, out.price);
    } catch (e) {
      setError((e && e.message) || "刷新失败");
    } finally { busy.current = false; setLoading(false); }
  }, [tf, risk, runNotifications]);

  // WS 实时叠加 (价格/盘口/资金/主动成交) → 即时重算
  const applyLive = useCallback((state) => {
    const base = ndRef.current;
    if (!base) return;
    const price = state.price || base.ticker.last;
    if (!price) return;
    const merged = {
      ticker: {
        ...base.ticker, last: price,
        high: state.high24h || base.ticker.high, low: state.low24h || base.ticker.low,
        change: state.change24h || base.ticker.change, vol: state.vol || base.ticker.vol,
        volVal: state.volVal || base.ticker.volVal, oi: state.oi || base.ticker.oi,
        bid: state.bid || base.ticker.bid, ask: state.ask || base.ticker.ask, t: Date.now(),
      },
      candles: liveCandles(base.candles, price),
      book: (state.book && state.book.bids.length && state.book.asks.length) ? state.book : base.book,
      derivs: { funding: state.funding || base.derivs.funding, taker: state.taker || base.derivs.taker, ls: base.derivs.ls },
      sentiment: base.sentiment,                          // 恐惧贪婪/人数比/多级别背离来自 REST, 实时叠加时保留
      divMap: base.divMap, trendMap: base.trendMap,
    };
    const out = analyze(merged, tfRef.current, riskRef.current);
    setData(out); setUpdated(new Date());
    runNotifications(out, price);
  }, [runNotifications]);

  useEffect(() => { seed(); }, [seed]);                                  // 挂载 + 级别/风险变化
  useEffect(() => { const id = setInterval(seed, 60000); return () => clearInterval(id); }, [seed]); // 60s 滚动 K线/比率
  useEffect(() => {                                                       // WS 创建一次
    const ws = createBitgetWS({ onStatus: setWsStatus, onState: applyLive });
    wsRef.current = ws;
    return () => ws.close();
  }, [applyLive]);
  useEffect(() => {                                                       // WS 未连通时 5s REST 兜底
    if (wsStatus === "open") return;
    const id = setInterval(seed, 5000);
    return () => clearInterval(id);
  }, [wsStatus, seed]);

  async function toggleNotify() {
    if (notifyOn) { setNotifyOn(false); notifyOnRef.current = false; return; }
    if (!supported()) { setError("当前环境不支持本地通知"); return; }
    const perm = await requestPermission();
    if (perm !== "granted") { setError("通知权限未授予, 请在浏览器/系统设置中允许"); return; }
    prevSignalRef.current = null; firedKeysRef.current = new Set();
    setNotifyOn(true); notifyOnRef.current = true;
  }

  const up = data.change24h >= 0;
  const sparkUp = data.spark && data.spark.length > 1 && data.spark[data.spark.length - 1] >= data.spark[0];
  const btn = (active) => ({ padding: "5px 11px", fontSize: 12.5, borderRadius: 7, cursor: "pointer", border: `1px solid ${active ? C.gold : C.border}`, background: active ? "rgba(240,185,11,0.12)" : "transparent", color: active ? C.gold : C.sub, fontWeight: 600 });

  return (
    <div style={{ background: `radial-gradient(900px 500px at 80% -10%, #131A2A, ${C.bg})`, minHeight: "100vh", padding: 16, color: C.txt, fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'PingFang SC', 'Microsoft YaHei', sans-serif" }}>
      <div style={{ maxWidth: 940, margin: "0 auto", display: "flex", flexDirection: "column", gap: 14, paddingBottom: "env(safe-area-inset-bottom)" }}>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12, background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14, padding: "14px 18px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div style={{ width: 40, height: 40, borderRadius: 10, background: "rgba(240,185,11,0.12)", border: `1px solid ${C.gold}55`, display: "flex", alignItems: "center", justifyContent: "center" }}><Activity size={20} color={C.gold} /></div>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 17, fontWeight: 800 }}>BTCUSDT 永续</span><WsPill status={wsStatus} />
              </div>
              <div style={{ fontSize: 11.5, color: C.faint, marginTop: 1 }}>Bitget 推送 · 多指标量化信号 · 🟢多/涨 🔴空/跌</div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
            <div style={{ minWidth: 110 }}><Spark data={data.spark} up={sparkUp} /></div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 26, fontWeight: 800, fontFamily: "ui-monospace, Menlo, monospace", lineHeight: 1.1 }}>{fmt(data.price)}</div>
              <div style={{ fontSize: 13, fontWeight: 700, color: up ? C.green : C.red, fontFamily: "ui-monospace, monospace" }}>
                {up ? "▲" : "▼"} {Math.abs(data.change24h).toFixed(2)}%
                <span style={{ color: C.faint, fontWeight: 400, marginLeft: 8 }}>H {fmt(data.high24h)} · L {fmt(data.low24h)}</span>
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 14, background: C.panel, border: `1px solid ${C.border}`, borderRadius: 12, padding: "10px 16px" }}>
          <Group label="级别">{[["15m","15m"],["1h","1h"],["4h","4h"],["1D","日线"],["1W","周线"]].map(([v,lab]) => <button key={v} style={btn(tf === v)} onClick={() => setTf(v)}>{lab}</button>)}</Group>
          <Group label="风险">{["保守", "均衡", "进取"].map((x) => <button key={x} style={btn(risk === x)} onClick={() => setRisk(x)}>{x}</button>)}</Group>
          <button onClick={toggleNotify} style={{ ...btn(notifyOn), display: "inline-flex", alignItems: "center", gap: 5 }}>
            <Bell size={13} />{notifyOn ? "通知 开" : "通知 关"}
          </button>
          <div style={{ flex: 1 }} />
          <button onClick={seed} disabled={loading} style={{ display: "flex", alignItems: "center", gap: 7, padding: "8px 18px", borderRadius: 9, border: "none", cursor: loading ? "wait" : "pointer", fontWeight: 800, fontSize: 13.5, background: loading ? C.goldD : C.gold, color: "#1A1205", boxShadow: `0 6px 18px -8px ${C.gold}` }}>
            <RefreshCw size={15} style={{ animation: loading ? "spin 0.9s linear infinite" : "none" }} />{loading ? "刷新中…" : "刷新"}
          </button>
        </div>

        {error ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(246,70,93,0.10)", border: `1px solid ${C.red}55`, borderRadius: 10, padding: "10px 14px", color: C.red, fontSize: 13 }}>
            <AlertTriangle size={15} /> {error}
          </div>
        ) : null}

        <SignalCard data={data} />

        <TrendCard data={data} />

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
          <Panel icon={Flame} title="清算热区 LIQUIDATION" accent={C.gold}>
            {data.liq ? (<>
              {data.liq.oi ? <div style={{ fontSize: 10.5, color: C.faint, marginBottom: 4 }}>持仓量 OI {fmt(data.liq.oi)} BTC{data.liq.inflow ? <span style={{ color: data.liq.inflow.side.includes("多") ? C.green : C.red, marginLeft: 6 }}>⚡{data.liq.inflow.side}(放量z{data.liq.inflow.volZ})</span> : null}</div> : null}
              {data.liq.above.length ? data.liq.above.slice().reverse().map((c, i) => <LiqRow key={`a${i}`} c={c} up strongest={data.liq.strongest.price} />) : <div style={{ fontSize: 11, color: C.faint, padding: "2px 0" }}>上方暂无显著清算簇</div>}
              <div style={{ borderTop: `1px dashed ${C.gold}66`, margin: "5px 0", position: "relative", height: 0 }}>
                <span style={{ position: "absolute", right: 0, top: -7, fontSize: 9.5, color: C.gold, background: C.panel, padding: "0 4px" }}>现价 {fmt(data.price)}</span>
              </div>
              {data.liq.below.length ? data.liq.below.map((c, i) => <LiqRow key={`b${i}`} c={c} strongest={data.liq.strongest.price} />) : <div style={{ fontSize: 11, color: C.faint, padding: "2px 0" }}>下方暂无显著清算簇</div>}
              {data.liq.magnet ? <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginTop: 5 }}><span style={{ color: C.sub }}>磁吸偏向</span><span style={{ fontFamily: "ui-monospace, monospace" }}><span style={{ color: C.red }}>上{data.liq.magnet.upPct}%</span> / <span style={{ color: C.green }}>下{data.liq.magnet.downPct}%</span> <b style={{ color: data.liq.magnet.dir.includes("上") ? C.green : data.liq.magnet.dir.includes("下") ? C.red : C.txt, fontSize: 10.5 }}>{data.liq.magnet.dir}</b></span></div> : null}
              <div style={{ fontSize: 10.5, color: C.faint, lineHeight: 1.5, marginTop: 4 }}>金点=最强清算磁吸位 · 上方=空头清算(轧空燃料), 下方=多头清算(支撑) · 已被价格穿越的池自动剔除 · 到位易反转: ATR 止损、磁吸位止盈</div>
            </>) : <div style={{ fontSize: 12, color: C.faint }}>数据不足</div>}
          </Panel>

          <Panel icon={Users} title="多空持仓人数比" accent={C.blue}>
            {data.ls ? (<>
              {[["散户人数比", data.ls.retail], ["大户人数比", data.ls.topAcct], ["大户持仓比", data.ls.topPos]].map(([name, r]) => r ? (
                <div key={name} style={{ padding: "2px 0" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, marginBottom: 3 }}>
                    <span style={{ color: C.sub }}>{name}</span>
                    <span style={{ fontFamily: "ui-monospace, monospace", color: C.txt }}>
                      <span style={{ color: C.green }}>{r.longPct}%</span> / <span style={{ color: C.red }}>{r.shortPct}%</span>
                      <span style={{ color: r.slope > 0 ? C.green : r.slope < 0 ? C.red : C.faint, marginLeft: 5, fontSize: 10 }}>{r.slope > 0 ? "↗" : r.slope < 0 ? "↘" : "→"}{Math.abs(r.slope)}</span>
                    </span>
                  </div>
                  <div style={{ display: "flex", height: 5, borderRadius: 3, overflow: "hidden", background: C.bg2 }}>
                    <div style={{ width: `${r.longPct}%`, background: C.green }} />
                    <div style={{ width: `${r.shortPct}%`, background: C.red }} />
                  </div>
                </div>
              ) : null)}
              <div style={{ fontSize: 11, color: C.faint, lineHeight: 1.5, marginTop: 4 }}>
                趋势判读 <b style={{ color: data.ls.bias === "偏多" ? C.green : data.ls.bias === "偏空" ? C.red : C.txt }}>{data.ls.bias}</b> · 大户=聪明钱顺势参考, 散户极端(&gt;62%)反向警示
              </div>
            </>) : <div style={{ fontSize: 12, color: C.faint }}>该数据源暂不可用 (Binance 受限地区自动降级)</div>}
          </Panel>

          <Panel icon={Brain} title="SMC 聪明钱" accent={C.gold}>
            <KV k="市场结构" v={data.smc.structure} vc={structColor(data.smc.structure)} />
            <KV k="结构突破" v={data.smc.event.type === "—" ? "—" : `${data.smc.event.type} · ${data.smc.event.dir === "bull" ? "看涨" : "看跌"} ${fmt(data.smc.event.level)}`} vc={data.smc.event.dir === "bull" ? C.green : data.smc.event.dir === "bear" ? C.red : C.txt} />
            <KV k="溢价/折价" v={`${data.smc.zone} ${data.smc.zonePct}%`} vc={zoneColor(data.smc.zone)} />
            {data.smc.demandOB ? <KV k="需求 OB" v={fmtRange(data.smc.demandOB[0], data.smc.demandOB[1])} vc={C.green} /> : null}
            {data.smc.supplyOB ? <KV k="供给 OB" v={fmtRange(data.smc.supplyOB[0], data.smc.supplyOB[1])} vc={C.red} /> : null}
            {data.smc.bullFVG ? <KV k="看涨 FVG" v={fmtRange(data.smc.bullFVG[0], data.smc.bullFVG[1])} vc={C.green} /> : null}
            {data.smc.bearFVG ? <KV k="看跌 FVG" v={fmtRange(data.smc.bearFVG[0], data.smc.bearFVG[1])} vc={C.red} /> : null}
            {data.smc.sweep !== "无" ? <KV k="流动性扫荡" v={data.smc.sweep} vc={data.smc.sweep.includes("涨") ? C.green : C.red} /> : null}
            <div style={{ fontSize: 11, color: C.faint, lineHeight: 1.5, marginTop: 2 }}>
              偏向 <b style={{ color: biasC(data.smc.bias) }}>{data.smc.bias}</b> · 上方流动性 {fmt(data.smc.bsl)} / 下方 {fmt(data.smc.ssl)}
            </div>
          </Panel>

          <Panel icon={Maximize2} title="BOLL (20,2)" accent={C.blue}>
            {data.boll ? (<>
              <KV k="上轨" v={fmt(data.boll.upper)} vc={C.red} />
              <KV k="中轨" v={fmt(data.boll.basis)} />
              <KV k="下轨" v={fmt(data.boll.lower)} vc={C.green} />
              <KV k="%B / 带宽" v={`${data.boll.pctB}% / ${data.boll.bandwidth}%`} vc={data.boll.pctB > 100 ? C.red : data.boll.pctB < 0 ? C.green : C.txt} />
              <div style={{ fontSize: 11.5, color: C.faint, lineHeight: 1.5, marginTop: 2 }}>{data.boll.pos} · {data.boll.bwTrend}</div>
            </>) : <div style={{ fontSize: 12, color: C.faint }}>数据不足</div>}
          </Panel>

          <Panel icon={Crosshair} title="VWAP (滚动20)" accent={C.gold}>
            {data.vwap ? (<>
              <KV k="VWAP" v={fmt(data.vwap.vwap)} vc={data.price > data.vwap.vwap ? C.green : C.red} />
              <KV k="偏离" v={`${data.vwap.dist > 0 ? "+" : ""}${data.vwap.dist}%`} vc={data.vwap.dist >= 0 ? C.green : C.red} />
              <KV k="上轨 +2σ" v={fmt(data.vwap.upper2)} vc={C.red} />
              <KV k="下轨 −2σ" v={fmt(data.vwap.lower2)} vc={C.green} />
              <div style={{ fontSize: 11.5, color: C.faint, lineHeight: 1.5, marginTop: 2 }}>{data.vwap.pos}</div>
            </>) : <div style={{ fontSize: 12, color: C.faint }}>数据不足</div>}
          </Panel>

          <Panel icon={Signal} title="量价关系 VPA" accent={C.blue}>
            {data.vp ? (<>
              <KV k="量价形态" v={data.vp.label} vc={data.vp.score >= 0 ? C.green : C.red} />
              <KV k="OBV 趋势" v={data.vp.obvBias} vc={data.vp.obvBias.includes("上升") ? C.green : data.vp.obvBias.includes("下降") ? C.red : C.txt} />
              <KV k="量比" v={data.vp.volRatio} vc={C.txt} />
              {data.taker ? <KV k="主动买盘" v={`${data.taker.buyPct}%`} vc={data.taker.buyPct >= 50 ? C.green : C.red} /> : null}
              <div style={{ fontSize: 11, color: C.faint, lineHeight: 1.5, marginTop: 2 }}>{data.vp.detail}</div>
            </>) : <div style={{ fontSize: 12, color: C.faint }}>数据不足</div>}
          </Panel>

          <Panel icon={Gauge} title="恐惧贪婪指数" accent={C.gold}>
            {data.fearGreed ? (<>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
                <span style={{ fontSize: 30, fontWeight: 800, fontFamily: "ui-monospace, monospace", color: fgColor(data.fearGreed.value) }}>{data.fearGreed.value}</span>
                <span style={{ fontSize: 13, fontWeight: 700, color: fgColor(data.fearGreed.value) }}>{data.fearGreed.zh}</span>
              </div>
              <FgGauge value={data.fearGreed.value} />
              <div style={{ fontSize: 11, color: C.faint, lineHeight: 1.5, marginTop: 2 }}>逆向情绪: {data.fearGreed.bias} (极度恐惧偏多 / 极度贪婪偏空)</div>
            </>) : <div style={{ fontSize: 12, color: C.faint }}>该数据源暂不可用 (已降级)</div>}
          </Panel>

          <Panel icon={Layers} title="支撑 / 压力" accent={C.green}>
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              {data.resistance.map((r, i) => <Level key={"r" + i} color={C.red} tag={`R${data.resistance.length - i}`} v={r} />)}
              <div style={{ borderTop: `1px dashed ${C.border}`, margin: "2px 0" }} />
              {data.support.map((s, i) => <Level key={"s" + i} color={C.green} tag={`S${i + 1}`} v={s} />)}
            </div>
          </Panel>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between", fontSize: 12, color: C.faint }}>
          <span><span style={{ color: C.sub }}>状态:</span> {data.regime} · <span style={{ color: C.sub }}>趋势:</span> {data.trend}</span>
          <span>{updated ? `更新于 ${updated.toLocaleTimeString("zh-CN")}` : "加载中…"}</span>
        </div>

        <div style={{ display: "flex", gap: 9, alignItems: "flex-start", background: C.panel, border: `1px solid ${C.border}`, borderRadius: 10, padding: "11px 14px" }}>
          <ShieldAlert size={15} color={C.gold} style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ fontSize: 11.5, color: C.sub, lineHeight: 1.55 }}>
            价格/盘口来自 Bitget WebSocket 实时推送; 多指标量化汇总 RSI·MACD·KDJ·CCI·动量·威廉·BOLL·VWAP 与 SMA/EMA 均线组, 并含量价关系·SMC 结构·恐惧贪婪(逆向)。本工具为算法分析与可视化, 所有信号为客观推演, <b style={{ color: C.txt }}>非投资建议</b>。合约具高杠杆<b style={{ color: C.red }}>爆仓风险</b>, 请独立决策、严格风控。
          </span>
        </div>
      </div>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}@keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}
        select option{background:${C.panel};color:${C.txt}} *{-webkit-tap-highlight-color:transparent}
        button:active{transform:scale(.97)}`}</style>
    </div>
  );
}
