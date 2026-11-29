/* CryptoPulse — modul POSISI & LIKUIDASI (statis, tanpa server).
   Sumber: perpfinder.com (funding multi-venue + feed likuidasi), swolecharts.com
   (seri OI/funding/likuidasi historis). Keduanya keyless + CORS terbuka.
   Aturan proyek: angka n/a kalau sumber mati, dan peta likuidasi = estimasi model,
   BUKAN jumlah likuidasi aktual. */

const PF = "https://perpfinder.com/api/data";
const SW = "https://swolecharts.com/api/series";
const CACHE_MS = 120000;          // funding/OI di-cache 2 menit
const LIQ_KEY = "cp.liq.v2";
const LIQ_TTL = 7 * 864e5;        // simpan event 7 hari
const LIQ_MAX = 4000;             // per simbol
/* Hanya venue yang ukurannya bisa divalidasi silang. Feed mentah Gate.io dkk.
   mengirim notional yang tidak wajar (mis. satu print $64M saat total 24 jam
   seluruh pasar ~$59M), jadi tidak dipakai — bukan dibulatkan, tapi dibuang. */
const LIQ_VENUES = new Set(["Binance", "Bybit", "OKX"]);

const $ = (id) => document.getElementById(id);
const num = (v, d = 2) => (v == null || Number.isNaN(v) ? "—"
  : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const usd = (v) => {
  if (v == null || Number.isNaN(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1e12) return (v / 1e12).toFixed(2) + "T";
  if (a >= 1e9) return (v / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return (v / 1e3).toFixed(1) + "K";
  return v.toFixed(0);
};
const signPct = (v, d = 2) => {
  if (v == null || Number.isNaN(v)) return "—";
  const x = Number(v.toFixed(d)) || 0;      // hindari "-0.0%"
  return `${x >= 0 ? "+" : ""}${x.toFixed(d)}%`;
};

async function jget(url, ms = 9000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { cache: "no-store", signal: ctl.signal });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

/* ---------------- feed likuidasi: kumpulkan di localStorage ---------------- */

function readLiqStore() {
  try { return JSON.parse(localStorage.getItem(LIQ_KEY) || "{}"); } catch (e) { return {}; }
}
function writeLiqStore(o) {
  try { localStorage.setItem(LIQ_KEY, JSON.stringify(o)); } catch (e) { /* quota */ }
}

export async function pollLiquidations() {
  let data;
  try { data = await jget(`${PF}/liquidations`); } catch (e) { return null; }
  const events = data.events || [];
  const store = readLiqStore();
  const cutoff = Date.now() - LIQ_TTL;
  let added = 0, skipped = 0;
  for (const e of events) {
    const base = e.symbol;
    if (!base || !e.price || !e.sizeUsd) continue;
    if (!LIQ_VENUES.has(e.exchange)) { skipped++; continue; }
    const arr = store[base] || (store[base] = []);
    const key = `${e.exchange}|${e.timestamp}|${e.price}|${e.sizeUsd}`;
    if (arr.some((x) => x.k === key)) continue;
    arr.push({ k: key, p: +e.price, usd: +e.sizeUsd, s: e.side, ts: +e.timestamp, x: e.exchange });
    added++;
  }
  for (const base of Object.keys(store)) {
    store[base] = store[base].filter((x) => x.ts > cutoff).slice(-LIQ_MAX);
    if (!store[base].length) delete store[base];
  }
  if (added) writeLiqStore(store);
  return { added, skipped, total: events.length, updatedAt: data.updatedAt || null, summary: data.summary || null };
}

/* ---------------- model peta likuidasi ---------------- */

const LEV = [[10, 0.28], [25, 0.32], [50, 0.25], [100, 0.15]]; // leverage → porsi
const MM = 0.005;      // maintenance margin kasar
export const SPAN = 0.15;   // tampil ±15% dari harga (10× liq ≈ 9%)
const BINS = 54;

export function emptyGrid(price) {
  const lo = price * (1 - SPAN), hi = price * (1 + SPAN);
  const step = (hi - lo) / BINS;
  return { lo, hi, step, price,
           rows: Array.from({ length: BINS }, (_, i) => ({ p: lo + step * (i + 0.5), long: 0, short: 0 })) };
}

function addTo(grid, p, side, v) {
  if (!(p > grid.lo && p < grid.hi)) return;
  const i = Math.min(BINS - 1, Math.max(0, Math.floor((p - grid.lo) / grid.step)));
  grid.rows[i][side] += v;
}

/** Estimasi: tiap bar 15m dianggap entry, lalu dilempar ke harga likuidasi per tier leverage. */
export function modelGrid(kl15, price) {
  const g = emptyGrid(price);
  if (!kl15 || !kl15.length) return g;
  for (const b of kl15) {
    const tp = (b.h + b.l + b.c) / 3;
    const usdVol = b.q || b.v * tp;
    if (!usdVol) continue;
    for (const [L, w] of LEV) {
      addTo(g, tp * (1 - 1 / L + MM), "long", usdVol * w);
      addTo(g, tp * (1 + 1 / L - MM), "short", usdVol * w);
    }
  }
  norm(g);
  return g;
}

function norm(g) {
  const ml = Math.max(...g.rows.map((r) => r.long), 1e-9);
  const ms = Math.max(...g.rows.map((r) => r.short), 1e-9);
  g.rows.forEach((r) => { r.longN = r.long / ml; r.shortN = r.short / ms; });
}

/** Aktual: event likuidasi yang benar-benar terkumpul (bukan model). */
export function actualGrid(events, price) {
  const g = emptyGrid(price);
  if (!events) return g;
  for (const e of events) addTo(g, e.p, e.s === "short" ? "short" : "long", e.usd);
  g.totalLong = events.filter((e) => e.s !== "short").reduce((a, b) => a + b.usd, 0);
  g.totalShort = events.filter((e) => e.s === "short").reduce((a, b) => a + b.usd, 0);
  g.n = events.length;
  g.since = events.length ? Math.min(...events.map((e) => e.ts)) : null;
  norm(g);
  return g;
}

/** Uji model: berapa porsi volume likuidasi AKTUAL yang jatuh di cluster teratas model. */
export function modelAccuracy(model, actual, topK = 8) {
  if (!actual || actual.n < 150) return null;   // butuh sampel cukup, jangan klaim dari 20 event
  const total = actual.rows.reduce((a, r) => a + r.long + r.short, 0);
  if (!total) return null;
  const top = new Set(model.rows
    .map((r, i) => ({ i, v: r.long + r.short }))
    .sort((a, b) => b.v - a.v).slice(0, topK).map((x) => x.i));
  let inside = 0;
  actual.rows.forEach((r, i) => { if (top.has(i)) inside += r.long + r.short; });
  return { hit: (inside / total) * 100, base: (topK / model.rows.length) * 100, n: actual.n, topUsd: inside };
}

/* ---------------- fetch data derivatif ---------------- */

const cache = new Map();   // base → {ts, data}

export async function fetchDeriv(base) {
  const hit = cache.get(base);
  if (hit && Date.now() - hit.ts < CACHE_MS) return hit.data;
  const data = { base, ts: Date.now(), sources: {}, errors: [] };

  const [swOi, swFund, swLiq, pfFund] = await Promise.allSettled([
    jget(`${SW}/oi?base=${base}&range=7d&step=1h`),
    jget(`${SW}/funding?base=${base}&range=30d&step=1h`),
    jget(`${SW}/liquidations?base=${base}&range=7d&step=1h`),
    jget(`${PF}/funding-rates?asset=${base}`),
  ]);

  /* open interest + delta */
  if (swOi.status === "fulfilled" && swOi.value && Array.isArray(swOi.value.v)) {
    const { t, v } = swOi.value;
    const last = v.length - 1;
    const now = v[last];
    const back = (hours) => {
      for (let i = last; i >= 0; i--) if (t[i] <= t[last] - hours * 3600e3) return v[i];
      return null;
    };
    const d = (h) => (back(h) == null || !back(h) ? null : (now / back(h) - 1) * 100);
    data.oi = { usd: now, d1h: d(1), d4h: d(4), d24h: d(24), series: { t, v } };
    data.sources.oi = "swolecharts · 7d 1h";
  }

  /* funding sekarang + percentile 30 hari */
  if (swFund.status === "fulfilled" && swFund.value && Array.isArray(swFund.value.v)) {
    const v = swFund.value.v.filter((x) => x != null);
    if (v.length > 20) {
      const cur = v[v.length - 1];
      const sorted = [...v].sort((a, b) => a - b);
      const rank = sorted.filter((x) => x <= cur).length;
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
      data.fundingHist = {
        pct: (rank / sorted.length) * 100,       // percentile 0–100
        z: sd ? (cur - mean) / sd : null,
        cur8h: cur * 100,                        // fraksi → %
        min: sorted[0] * 100, max: sorted[sorted.length - 1] * 100,
        n: v.length,
      };
      data.sources.fundingHist = "swolecharts · 30d 1h";
    }
  }

  if (pfFund.status === "fulfilled" && pfFund.value && Array.isArray(pfFund.value.rows)) {
    const row = pfFund.value.rows.find((r) => r.symbol === base);
    if (row && row.exchanges) {
      const per = Object.entries(row.exchanges)
        .filter(([, x]) => x && x.rawRate != null && x.intervalHours)
        .map(([venue, x]) => ({
          venue,
          rate8h: x.rawRate * (8 / x.intervalHours) * 100,   // % per 8 jam
          oi: x.oi ?? null, price: x.price ?? null,
        }))
        .sort((a, b) => b.rate8h - a.rate8h);
      const bin = per.find((x) => x.venue === "Binance");
      const median = per.length ? per[Math.floor(per.length / 2)].rate8h : null;
      data.funding = {
        binance8h: bin ? bin.rate8h : null,
        median8h: median,
        venues: per.length,
        top: per[0], bottom: per[per.length - 1],
        binanceOi: bin ? bin.oi : null,
      };
      data.sources.funding = `perpfinder · ${per.length} venue`;
    }
  }

  /* likuidasi historis (bucket jam) */
  if (swLiq.status === "fulfilled" && swLiq.value && Array.isArray(swLiq.value.t)) {
    const { t, long = [], short = [] } = swLiq.value;
    const sumLast = (hours) => {
      const cut = t[t.length - 1] - hours * 3600e3;
      let L = 0, S = 0;
      for (let i = 0; i < t.length; i++) if (t[i] >= cut) { L += long[i] || 0; S += short[i] || 0; }
      return { long: L, short: S };
    };
    data.liqHist = { h1: sumLast(1), h4: sumLast(4), h24: sumLast(24) };
    data.sources.liqHist = "swolecharts · bucket 1h";
  }

  const ok = data.oi || data.funding || data.liqHist;
  if (!ok) data.errors.push("semua sumber derivatif tidak merespons");
  cache.set(base, { ts: Date.now(), data });
  return data;
}

/* ---------------- render ---------------- */

let CUR = { base: null, price: null, deriv: null, model: null, actual: null, kl15: null, note: "" };

export function derivSnapshot() { return CUR.deriv; }

export function setDerivContext({ base, price, kl15 }) {
  CUR.base = base;
  if (price) CUR.price = price;
  if (kl15 && kl15.length) CUR.kl15 = kl15;
}

export async function derivRefresh({ base, price, kl15 }) {
  setDerivContext({ base, price, kl15 });
  try { CUR.deriv = await fetchDeriv(base); } catch (e) { CUR.deriv = null; }
  rebuildGrids();
  renderStats();
  drawMap();
}

export function derivPollLiq() {
  return pollLiquidations().then((r) => { if (r && r.added) { rebuildGrids(); drawMap(); } return r; });
}

function rebuildGrids() {
  if (!CUR.price) return;
  const events = (readLiqStore()[CUR.base] || []).filter((e) => LIQ_VENUES.has(e.x));
  CUR.actual = actualGrid(events, CUR.price);
  CUR.model = modelGrid(CUR.kl15, CUR.price);
  const acc = modelAccuracy(CUR.model, CUR.actual);
  CUR.acc = acc;
}

function renderStats() {
  const d = CUR.deriv;
  const set = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };

  /* funding */
  const f = d && d.funding, fh = d && d.fundingHist;
  const rate8h = f ? f.binance8h : (fh ? fh.cur8h : null);
  set("fundVal", rate8h == null ? "—" : `${rate8h >= 0 ? "+" : ""}${rate8h.toFixed(4)}%`);
  const fEl = $("fundVal");
  if (fEl) fEl.className = "dval " + (rate8h == null ? "" : rate8h > 0.0001 ? "red" : rate8h < -0.0001 ? "green" : "yellow");
  const bar = $("fundBar");
  if (bar) {
    const pct = fh ? Math.max(0, Math.min(100, fh.pct)) : 50;
    bar.style.width = pct + "%";
    bar.className = fh ? (fh.pct > 85 ? "hot" : fh.pct < 15 ? "cold" : "") : "";
  }
  const parts = [];
  if (fh) parts.push(`persentil ${fh.pct.toFixed(0)}/100 (30 hari)`, `z ${fh.z == null ? "—" : fh.z.toFixed(2)}`);
  if (f) parts.push(`median ${f.venues} venue ${f.median8h == null ? "—" : f.median8h.toFixed(4)}%`);
  set("fundSub", parts.length ? parts.join(" · ") : "n/a · sumber funding tidak merespons");

  /* open interest */
  const oi = d && d.oi;
  set("oiVal", oi ? "$" + usd(oi.usd) : "—");
  const oiEl = $("oiSub");
  if (oiEl) {
    const seg = [];
    for (const [lab, v] of [["1h", oi.d1h], ["4h", oi.d4h], ["24h", oi.d24h]]) {
      if (v == null) continue;
      seg.push(`<span class="${v >= 0 ? "green" : "red"}">${lab} ${signPct(v, 1)}</span>`);
    }
    oiEl.innerHTML = seg.length ? seg.join(" · ") : "n/a · seri OI tidak merespons";
    if (oi) {
      const d = oi.d24h || 0;
      const dir = Math.abs(d) < 1 ? "posisi datar" : d > 0 ? "long build-up" : "deleveraging";
      oiEl.innerHTML += ` <span class="muted">· ${dir}</span>`;
    }
  }

  /* likuidasi */
  const lh = d && d.liqHist;
  const act = CUR.actual;
  if (lh) {
    set("liqVal", "$" + usd(lh.h24.long + lh.h24.short));
    const el = $("liqSub");
    if (el) el.innerHTML = `long $${usd(lh.h24.long)} · short $${usd(lh.h24.short)} ` +
      `<span class="muted">· 1h $${usd(lh.h1.long + lh.h1.short)}</span>`;
  } else {
    set("liqVal", "—");
    set("liqSub", "n/a · feed likuidasi tidak merespons");
  }

  /* catatan kejujuran + akurasi model */
  const notes = [];
  if (act && act.n) {
    notes.push(`aktual: ${act.n} event ($${usd(act.totalLong + act.totalShort)}) dari feed Binance/Bybit/OKX sejak ${new Date(act.since).toLocaleString("id-ID")}`);
  } else {
    notes.push("event likuidasi di bawah = 0 karena belum ada yang tertangkap sejak halaman dibuka");
  }
  if (CUR.acc && CUR.acc.hit != null) {
    notes.push(`uji model: ${CUR.acc.hit.toFixed(0)}% volume aktual jatuh di cluster teratas model (baseline ${(CUR.acc.base * 100).toFixed(0)}%)`);
  }
  notes.push("peta likuidasi = estimasi model leverage 10–100× dari volume-at-price 10 hari, bukan nominal likuidasi exchange");
  set("derivNote", notes.join(" · "));
  renderClusters();
  const srcEl = $("derivSrc");
  if (srcEl) {
    const f2 = d && d.funding;
    srcEl.textContent = d && Object.keys(d.sources || {}).length
      ? `perpfinder + swolecharts · funding ${f2 ? f2.venues + " venue" : "n/a"} · OI 7d · likuidasi 24j`
      : "sumber derivatif: n/a";
  }
}

/* ---------------- cluster terdekat ---------------- */

function clustersOf(grid, price, minFrac = 0.55) {
  const rows = grid.rows;
  const mx = Math.max(...rows.map((r) => Math.max(r.longN || 0, r.shortN || 0)), 1e-9);
  const out = [];
  let cur = null;
  rows.forEach((r, i) => {
    const v = Math.max(r.longN || 0, r.shortN || 0);
    if (v >= minFrac * mx) {
      if (!cur) cur = { i0: i, i1: i, v, side: (r.shortN || 0) > (r.longN || 0) ? "short" : "long" };
      else { cur.i1 = i; cur.v = Math.max(cur.v, v); }
    } else if (cur) { out.push(cur); cur = null; }
  });
  if (cur) out.push(cur);
  return out.map((c) => {
    const p = (rows[c.i0].p + rows[c.i1].p) / 2;
    return { p, side: c.side, dist: (p / price - 1) * 100, v: c.v };
  }).sort((a, b) => Math.abs(a.dist) - Math.abs(b.dist)).slice(0, 4);
}

function renderClusters() {
  const el = $("liqClusters");
  if (!el || !CUR.price || !CUR.model) return;
  const dec = CUR.price >= 100 ? 2 : CUR.price >= 1 ? 4 : 6;
  const cl = clustersOf(CUR.model, CUR.price);
  if (!cl.length) { el.textContent = "—"; return; }
  el.innerHTML = "cluster terdekat (estimasi): " + cl.map((c) => {
    const cls = c.side === "short" ? "green" : "red";
    const dist = Number(c.dist.toFixed(1)) || 0;   // hindari "-0.0%"
    const near = Math.abs(dist) < 0.4 ? " · <b>di harga</b>" : "";
    return `<span class="${cls}">$${Number(c.p).toLocaleString("en-US", { maximumFractionDigits: dec })}` +
           ` likuidasi ${c.side} ${dist >= 0 ? "+" : ""}${dist.toFixed(1)}%</span>${near}`;
  }).join(" &nbsp;·&nbsp; ");
}

/* ---------------- canvas ---------------- */

export function drawMap() {
  const cv = $("liqmap");
  if (!cv || !CUR.price) return;
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, h = 236;
  if (!w || w < 40) return;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const model = CUR.model || modelGrid(CUR.kl15, CUR.price);
  const actual = CUR.actual || actualGrid([], CUR.price);
  const rows = Math.min(model.rows.length, actual.rows.length);
  const padT = 18, padB = 18, padL = 82, padR = 96;
  const ch = h - padT - padB, bh = ch / rows;
  const midX = padL + (w - padL - padR) / 2;
  const halfW = (w - padL - padR) / 2 - 4;

  const dec = CUR.price >= 100 ? 2 : CUR.price >= 1 ? 4 : 6;
  const fp = (v) => Number(v).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  ctx.font = "10px JetBrains Mono, monospace";
  ctx.textBaseline = "middle";

  for (let i = rows - 1; i >= 0; i--) {
    const y = padT + (rows - 1 - i) * bh;
    const m = model.rows[i], a = actual.rows[i];
    if (i % 4 === 0) {
      ctx.strokeStyle = "rgba(22,39,63,.7)";
      ctx.beginPath(); ctx.moveTo(padL, y + bh / 2); ctx.lineTo(w - padR, y + bh / 2); ctx.stroke();
      ctx.fillStyle = "#5b6982"; ctx.textAlign = "right";
      ctx.fillText(fp(m.p), padL - 8, y + bh / 2);
    }
    const hh = Math.max(1, bh * 0.62);

    /* model — batang berongga: kiri = likuidasi long, kanan = short */
    if ((m.longN || 0) > 0.02) {
      const len = Math.max(2, m.longN * halfW);
      ctx.fillStyle = "rgba(255,92,122,.13)";
      ctx.fillRect(midX - len, y + bh * 0.19, len, hh);
      ctx.strokeStyle = "rgba(255,92,122,.45)"; ctx.lineWidth = 1;
      ctx.strokeRect(midX - len + 0.5, y + bh * 0.19 + 0.5, len, hh);
    }
    if ((m.shortN || 0) > 0.02) {
      const len = Math.max(2, m.shortN * halfW);
      ctx.fillStyle = "rgba(44,228,164,.13)";
      ctx.fillRect(midX, y + bh * 0.19, len, hh);
      ctx.strokeStyle = "rgba(44,228,164,.45)"; ctx.lineWidth = 1;
      ctx.strokeRect(midX + 0.5, y + bh * 0.19 + 0.5, len, hh);
    }

    /* aktual — batang solid, digambar lebih tebal supaya beda jelas */
    if ((a.longN || 0) > 0.02) {
      const len = Math.max(2, a.longN * halfW);
      ctx.fillStyle = "rgba(255,92,122,.9)";
      ctx.fillRect(midX - len, y + bh * 0.34, len, Math.max(1, bh * 0.32));
    }
    if ((a.shortN || 0) > 0.02) {
      const len = Math.max(2, a.shortN * halfW);
      ctx.fillStyle = "rgba(44,228,164,.9)";
      ctx.fillRect(midX, y + bh * 0.34, len, Math.max(1, bh * 0.32));
    }
  }

  /* garis harga sekarang — digambar di bin harga, bukan di dasar chart */
  const iPrice = Math.max(0, Math.min(rows - 1, Math.floor((CUR.price - model.lo) / model.step)));
  const yc = padT + (rows - 1 - iPrice) * bh + bh / 2;
  ctx.strokeStyle = "rgba(232,238,251,.65)";
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(padL, yc); ctx.lineTo(w - padR, yc); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#e8eefb"; ctx.textAlign = "right";
  const lbl = fp(CUR.price), lw = ctx.measureText(lbl).width;
  ctx.fillStyle = "#081422";
  ctx.fillRect(padL - 8 - lw - 3, yc - 7, lw + 6, 14);
  ctx.fillStyle = "#e8eefb";
  ctx.fillText(lbl, padL - 8, yc);

  /* keterangan sumbu */
  ctx.font = "9px JetBrains Mono, monospace";
  ctx.fillStyle = "#5b6982"; ctx.textAlign = "left";
  ctx.fillText("← estimasi long liq", padL + 2, padT - 6);
  ctx.textAlign = "right";
  ctx.fillText("estimasi short liq →", w - padR - 2, padT - 6);
  ctx.strokeStyle = "rgba(125,140,166,.5)";
  ctx.beginPath(); ctx.moveTo(midX, padT - 4); ctx.lineTo(midX, padT + ch); ctx.stroke();

  /* ringkasan sisi aktual */
  const upUsd = actual.rows.reduce((a, r) => a + (r.p > CUR.price ? r.short : 0), 0);
  const dnUsd = actual.rows.reduce((a, r) => a + (r.p <= CUR.price ? r.long : 0), 0);
  ctx.textAlign = "left";
  ctx.fillStyle = "rgba(44,228,164,.9)";
  ctx.fillText("short", w - padR + 10, padT + 10);
  ctx.fillStyle = "rgba(255,92,122,.9)";
  ctx.fillText("long", w - padR + 10, padT + ch - 10);
  if (actual.n) {
    ctx.fillStyle = "#5b6982";
    ctx.fillText("$" + usd(upUsd), w - padR + 10, Math.max(padT + 10, yc - 12));
    ctx.fillText("$" + usd(dnUsd), w - padR + 10, Math.min(padT + ch - 10, yc + 12));
  }
}

if (window.ResizeObserver) {
  const cv = document.getElementById("liqmap");
  if (cv) new ResizeObserver(() => drawMap()).observe(cv);
}
window.addEventListener("resize", drawMap);
setInterval(drawMap, 2000);
