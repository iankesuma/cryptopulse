# Riset: fitur berikutnya untuk CryptoPulse

Tanggal: 2026-11-29 · status: riset, belum dibangun

## 1. Kondisi sekarang (baseline)

23 instrumen, 12 panel, horizon 5/15/30/60m, gate 2-dari-3 keluarga, prediksi tercatat +
auto-resolve. Kelemahan yang sudah diakui di README:

- Panel **FUNDING & OI** = proxy spot (rasio taker buy + ekspansi volume), bukan funding/OI asli.
- Panel **ORDER BOOK IMBALANCE** hanya spot depth.
- Tidak ada data posisi (long/short), tidak ada likuidasi, tidak ada volatilitas implisit.

## 2. Yang pasar bayar (bukti)

| tool | gratis | berbayar |
|---|---|---|
| CoinGlass | funding/OI/LSR semua koin; heatmap likuidasi **hanya BTC/ETH, 6–12 bulan** | **Prime $28/bln**: heatmap semua koin + 3 model + range 24 bulan |
| The Terminal | gratis penuh: OI cross-exchange, funding percentile, liquidation clusters, confluence, cascade probability — tapi **cuma BTC/ETH/XRP** | – |
| PerpFinder / Swolecharts / MarginPad | API keyless, CORS-open: funding, OI, likuidasi, IV Deribit | atribusi |

Kesimpulan: yang orang bayar bukan "indikator", tapi **data posisi & likuidasi per koin**.
Celah yang terverifikasi: **peta likuidasi untuk 23 instrumen, gratis** — CoinGlass membatasinya
ke BTC/ETH, The Terminal ke 3 koin.

## 3. Kelayakan data (diuji langsung dari jaringan user, 2026-11-29)

| host | status | isi |
|---|---|---|
| `data-api.binance.vision` | 200, ACAO `*` | klines, depth, aggTrades (spot) |
| `data.binance.vision` (S3 dump) | 200 | `.../um/daily/metrics/BTCUSDT/` → 288 baris/hari: `sum_open_interest`, `count_toptrader_long_short_ratio`, `sum_taker_long_short_vol_ratio`; `um/monthly/fundingRate/` → funding settlement 8 jam |
| `perpfinder.com/api/data/*` | 200, ACAO `*` | `funding-rates` (2322 baris, 25 venue, **23/23 instrumen kita ada**), `open-interest`, `liquidations` (event per eksekusi: exchange, symbol, side, sizeUsd, price, ts), `oi-long-short`, `options` (Deribit DVOL/IV), `fear-greed` |
| `swolecharts.com/api/series/*` | 200, ACAO `*` | `funding` (1h, 30 hari, 721 titik), `oi` (7–30 hari), `liquidations` (bucket 1h–4h, 7 hari, long & short USD) — BTC/ETH/SUI/ARB/XAUT tersedia |
| `marginpad.io/api/v1/*` | 200, ACAO `*` | price, klines, funding, screener (cadangan) |
| `api.coingecko.com` | 200, ACAO `*` | global, dominance, market cap |
| `fapi.binance.com`, `api.bybit.com`, `www.okx.com`, `deribit.com`, `kraken`, `coinbase` | **timeout** | tidak bisa dipakai dari jaringan ini |

Kualitas silang: OI Binance dari PerpFinder $5.90B vs dump resmi Binance $6.02B (20 Nov) — cocok
dalam ±2%; ETH OI swolecharts $9.47B; funding median 0.0057%/8h — wajar.

## 4. Kandidat fitur (skor)

| # | fitur | dampak | biaya | bukti/risiko |
|---|---|---|---|---|
| A | Panel derivatif asli: funding (8h + percentile), OI Δ1h/4h/24h, LSR top-trader, taker ratio | tinggi | 1 hari | menghapus 2 panel proxy; data 23/23 koin |
| B | **Peta likuidasi per instrumen** (model leverage × volume-at-price, divalidasi ke event nyata) | **tertinggi** | 2–3 hari | moat CoinGlass $28/bln; altcoin paywalled |
| C | Funding exhaustion: z-score funding vs 30 hari + label ekstrem | sedang | 0.5 hari | data 721 titik sudah tersedia |
| D | Expected move dari IV Deribit (DVOL) | sedang | 0.5 hari | hanya BTC/ETH, label jelas |
| E | Volume profile POC/VAH/VAL sebagai peta | rendah | 1 hari | bukti: POC disentuh 69.4% vs kontrol acak 71.5% → bukan magnet |
| F | Backtest lab in-browser (uji konfigurasi + fee 0.10%) | tinggi (kepercayaan) | 1 hari | bukan fitur harian |
| G | Alert event (funding ekstrem, OI flush, cascade) → Telegram via GitHub Action | tinggi (retensi) | 1–2 hari | butuh 24/7; engine Python sudah ada |
| H | Matriks multi-timeframe / korelasi antar koin | rendah | 0.5 hari | korelasi indikator sejenis 0.5–0.7 |
| I | Tambah indikator (Ichimoku, Stoch, ADX) | negatif | – | tidak menambah informasi, IC TF pendek negatif |

## 5. Rekomendasi (satu, bukan menu)

**Bangun modul "POSISI & LIKUIDASI" = B + A + C.**

Alasannya: tiga-tiganya memakai jalur data yang sama (funding/OI/LSR/likuidasi), menutup
kelemahan yang sudah diakui (proxy), dan menyerang satu-satunya fitur yang benar-benar
dibayar orang — sementara kompetitor gratis membatasinya ke BTC/ETH.

Rencana:
1. Layer data + cache (`deriv.js`): fetch PerpFinder/Swolecharts, cache localStorage 60 detik,
   fallback berurutan, `n/a` jujur kalau semua gagal.
2. Panel baru: FUNDING (rate + percentile 30 hari + z-score), OPEN INTEREST (USD + Δ1h/4h/24h +
   arah harga → "long build-up / short squeeze"), POSISI (LSR top trader + taker buy/sell).
3. Peta likuidasi: untuk tiap level harga dari volume-at-price 7 hari, hitung harga likuidasi
   untuk leverage 10/25/50/100× (`long ≈ p(1 − 1/L + mm)`, `short ≈ p(1 + 1/L − mm)`),
   agregasi jadi pita intensitas di sekitar harga sekarang. Label wajib:
   **"estimasi model, bukan jumlah likuidasi aktual"** (aturan yang sama dengan CoinGlass).
4. Validasi: bandingkan cluster prediksi vs event likuidasi nyata 7 hari; laporkan berapa persen
   volume likuidasi aktual jatuh dalam ±0.5% dari cluster terdekat vs baseline acak. Kalau tidak
   lebih baik dari baseline → turunkan jadi info-only, jangan dipamerkan sebagai fitur utama.
5. Fase 2 (kalau dipakai harian): alert event ke Telegram lewat GitHub Action memakai `engine.py`
   yang sudah ada — event (funding ekstrem, OI flush >3%, cascade), bukan ramalan arah.

Jangan dibangun sekarang: E (volume profile, terbukti bukan magnet), H, I.

## 6. Sumber

- CoinGlass pricing & batas heatmap gratis: cryptoscanx.com/coinglass-pricing, cryptoticker.io/en/coinglass/reviews
- CoinGlass heatmap = output model, bukan nominal USD: docs.coinglass.com/reference/liquidation-heatmap
- Volume profile POC bukan magnet (50 sesi, kontrol acak): proea.app/en/blog/volume-profile-map-not-magnet
- The Terminal (baseline gratis, 3 koin): theterminal.cc
- PerpFinder API (keyless, CORS): perpfinder.com/docs/api · Swolecharts: swolecharts.com/developers
- Binance public data dumps (metrics/funding): data.binance.vision
