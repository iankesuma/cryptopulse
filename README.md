# CryptoPulse

**Live:** https://iankesuma.github.io/cryptopulse/ · **Repo:** https://github.com/iankesuma/cryptopulse

![CryptoPulse](docs/preview.png)

Dashboard sinyal + prediksi harga (23 instrumen crypto & emas XAUT), semua indikator
dihitung sendiri dari data Binance publik. Ada dua bentuk:

| versi | isi | jalankan |
|---|---|---|
| **Statis** (`docs/`) | 12 indikator dihitung di browser, data langsung dari Binance (REST+WS), ML = regresi logistik dilatih in-browser (AUC ~0.45, info-only), riwayat prediksi di localStorage. Ini yang jalan di GitHub Pages. | buka URL live, atau `cd docs && python -m http.server 8100` |
| **Python** (`app.py`) | sama + LightGBM asli + SQLite + WebSocket hub sendiri. Untuk lokal/backend. | `python app.py --open` → http://127.0.0.1:8099 |

Dashboard sinyal + prediksi harga kripto live, dibuat mirip tampilan bot di video
(10 panel indikator, ringkasan sinyal, panel prediksi 15 menit). Semua angka
dihitung dari data pasar asli Binance — tidak ada angka hardcode.

**Lokal (versi Python):** http://127.0.0.1:8099

## Jalanin

```bash
# cara cepat (Windows)
start.bat

# manual
cd C:\Users\Evaluation Software\Projects\cryptopulse
python app.py --open        # --open = langsung buka browser
```

Butuh: `fastapi`, `uvicorn`, `websockets`, `numpy`, `lightgbm`.
Kalau ada yang hilang: `python -m pip install fastapi uvicorn websockets numpy lightgbm`

Port lain: `CRYPTOPULSE_PORT=8123 python app.py`

## Instrumen (23)

**Crypto (Binance USDT, 22):** BTC, ETH, BNB, SOL, XRP, ADA, DOGE, TRX, AVAX, LINK, DOT,
LTC, BCH, SUI, NEAR, APT, ATOM, UNI, INJ, HBAR, XLM, ARB

**Gold:** XAUT/USDT (Tether Gold di Binance spot — harga mengikuti XAU/USD, tapi punya
order book + volume asli). Sebelumnya pakai XAU/USD dari gold-api/Twelve Data; diganti
karena XAUT memberi depth & volume nyata sehingga 10 panel semuanya terisi.

Tambah/hapus cukup edit `INSTRUMENTS` di `engine.py` (field `source`: `binance` atau `gold`).
Cek dulu status pair di `https://data-api.binance.vision/api/v3/exchangeInfo` — pair yang
`status: BREAK` (mis. TONUSDT) akan gagal bootstrap.

## Modul POSISI & LIKUIDASI (baru)

Panel yang memakai data derivatif **asli**, bukan proxy spot:

| panel | isi | sumber |
|---|---|---|
| FUNDING 8 JAM | funding Binance + persentil 30 hari + z-score + median lintas venue | perpfinder (13–25 venue) + swolecharts (seri 30d 1h) |
| OPEN INTEREST | OI USD + Δ1h / 4h / 24h + label long build-up / deleveraging | swolecharts (seri 7d 1h) |
| LIKUIDASI 24 JAM | total long vs short, bucket 1 jam | swolecharts |
| PETA LIKUIDASI | histogram harga: estimasi model (batang berongga) vs likuidasi aktual yang tertangkap (batang solid) | model sendiri + feed perpfinder |

Catatan kejujuran yang tertulis di UI:

- Peta likuidasi = **estimasi model** (leverage 10/25/50/100×, mm 0.5%, volume-at-price 10 hari
  dari kline 15m), **bukan nominal likuidasi exchange** — aturan yang sama dipakai CoinGlass.
- Batang "aktual" hanya berisi event yang benar-benar tertangkap sejak halaman dibuka
  (feed perpfinder, disimpan di localStorage). Kosong berarti belum ada yang tertangkap.
- Feed hanya memakai venue yang ukurannya bisa divalidasi silang (Binance / Bybit / OKX).
  Gate.io dibuang: satu print dilaporkan $64M saat total likuidasi pasar 24 jam ~$59M.
- Uji akurasi model (porsi volume aktual yang jatuh di cluster teratas model vs baseline acak)
  baru ditampilkan setelah ≥150 event terkumpul. Di bawah itu, tidak ada klaim.
- Panel kartu **FUNDING & OI** kini diisi funding + OI asli begitu sumbernya hidup; label
  "proxy spot" hanya muncul kalau seluruh sumber derivatif gagal.
- **Peta likuidasi digambar di bin harga sekarang** (bukan di dasar chart) dan label harga diberi
  latar supaya tidak menabrak skala sumbu.
- **ML logit tidak lagi memamerkan AUC dari holdout timpang.** Holdout dibuang `horizon` bar di
  batas split (purged), dan AUC hanya dilaporkan kalau kedua kelas ≥25 sampel; kalau tidak,
  panel menulis `AUC n/a (kelas timpang)` + `prob belum terkalibrasi`. Contoh nyata: 4 sampel naik
  vs 172 turun memberi AUC 0.997 — artefak, bukan edge.

## Sumber data (semua live)

| Data | Sumber |
|---|---|
| Crypto: harga, klines 1m, 24h ticker | `data-api.binance.vision` (REST) |
| Crypto: stream realtime kline + order book depth20@1000ms | `wss://data-stream.binance.vision` |
| XAU/USD: tick harga tiap 5 detik | `api.gold-api.com/price/XAU` (tanpa API key) |
| XAU/USD: OHLC 1m (480 bar, refresh 5 menit) | Twelve Data `time_series` (API key di `engine.py`) |
| Fear & Greed index (global) | `api.alternative.me/fng` |
| Funding multi-venue, feed likuidasi, IV Deribit | `perpfinder.com/api/data` (keyless, CORS) |
| Seri OI/funding/likuidasi per koin | `swolecharts.com/api/series` (keyless, CORS) |

`api.binance.com` dan `fapi.binance.com` diblokir dari mesin ini, jadi dipakai
mirror market-data resmi Binance (`data-*.binance.vision`). Endpoint futures Binance juga
tertutup (fapi/Bybit/OKX/Deribit timeout), karena itu data derivatif diambil dari perpfinder +
swolecharts (keyless, CORS terbuka). Kalau keduanya mati, panel **FUNDING & OI** jatuh kembali
ke proxy spot dan label "proxy spot" muncul lagi — bukan angka karangan.

XAU/USD tidak ada di Binance spot: harga live dari gold-api.com, candle 1m dari
Twelve Data (kuota basic 8 req/menit — 800/hari; app pakai ~288/hari). Karena
gold tidak punya order book & volume per-tick, panel **ORDER BOOK IMBALANCE** dan
**FUNDING & OI** tampil `n/a` untuk XAU/USD, dan volume dihitung 1 per tick
(dipakai VWAP/OBV, bukan volume kontrak asli).

## 10 indikator (semua dihitung sendiri)

| # | Panel | Indikator | Kategori |
|---|---|---|---|
| 1 | EMA RIBBON | EMA 9/21/55 + posisi harga vs EMA21 | Tren |
| 2 | SUPERTREND | ATR(10) × 3, arah flip | Tren/Vol |
| 3 | RSI DIVERGENCE | RSI14 + deteksi pivot low/high (divergence) | Momentum |
| 4 | BOLLINGER BANDS | BB 20/2, %B, squeeze | Momentum |
| 5 | VWAP | VWAP sesi (mulai 00:00 UTC) + deviasi | Order Flow |
| 6 | CVD / OBV | volume delta taker (2·takerBuy − vol) + slope OBV | Order Flow |
| 7 | FUNDING & OI | funding 8 jam + OI 24 jam dari futures asli (perpfinder/swolecharts); proxy spot hanya fallback | Derivatif |
| 8 | ORDER BOOK IMBALANCE | total bid vs ask dari depth20 realtime | Mikro |
| 9 | LIGHTGBM MODEL | LightGBM binary classifier: P(harga naik 15 menit) — dilatih ulang tiap 4 menit dari 1000 kline 1m | ML |
| 10 | SENTIMENT INDEX | Fear & Greed (ekstrem dipakai contrarian) | Alternatif |
| 11 | MACD HISTOGRAM | (EMA12−EMA26) − EMA9, dinormalisasi ATR — IC +0.098 @60m | Momentum |
| 12 | ATR MOMENTUM | return 10 bar / (3 × ATR%) — IC +0.069 @60m | Tren/Vol |

Bobot tiap sinyal ada di `PRIORS` (`engine.py`). Skor agregat ∈ [−1, 1]:

**Bobot = bukti, bukan selera.** Hasil audit (`audit/REPORT.md`) dipakai langsung:

- `bobot = |IC| × 12` (cap 1.8), `arah = sign(IC)` per horizon, dari tabel `ic_table.json`
- aturan dengan |IC| < 0.010 otomatis **info-only** (tampil, bobot 0)
- bobot bisa diskalakan IC pair itu sendiri (±0.35–1.3×) tapi **tidak boleh membalik arah**
- LightGBM: AUC out-of-sample 0.499 → info-only (bukan voter)

**Horizon menentukan segalanya.** Default **60 menit**, bisa diganti 5/15/30/60 di header:

| horizon | temuan audit | perilaku app |
|---|---|---|
| 5m | semua indikator IC negatif, kontrarian pun cuma 49.5% | hampir selalu WAIT (ambang 0.25) |
| 15m | momentum 46.5% (salah arah), kontrarian 51.2% tapi edge 0.004% | voter kontrarian, ambang 0.22 → mayoritas WAIT |
| 30m | campuran, IC kecil positif | ambang 0.18 |
| 60m | MACD+ATR-momentum: hit 51.6%, edge +0.109% (net +0.009% setelah fee) | mode utama |

**Gate sinyal:** `|skor| > ambang` **dan** ≥2 dari 3 keluarga (tren / momentum / flow)
sepakat **dan** filter rezim lolos (tren 15m & 1h searah, ATR% 0.005–0.9). Kalau gagal →
WAIT dengan alasan tertulis, plus angka backtest + edge setelah fee ditampilkan di UI.

## Prediksi 15 menit

```
sigma      = ATR(1m, 14) × √15
target     = harga + skor × sigma × 1.35
band       = sigma × (1.05 + 0.45 × (1 − |skor|)) × faktor_volatilitas
confidence = 34 + 26×|skor| + 18×(kategori sepakat/3) + 8×kualitas_IC   (clamp 30–86%)
expected   = skor × sigma × 0.9   (sebelumnya 1.35 — dikurangi karena IC rendah)
```

Setiap prediksi ber-arah dicatat ke SQLite (`data/cryptopulse.db`) dan
di-resolve otomatis 15 menit kemudian dengan harga penutupan candle 1m →
hit rate di panel "AKURASI PREDIKSI" itu hasil nyata, bukan hiasan.
Prediksi berkondisi WAIT tidak dicatat (bukan prediksi).

## Cold start

23 instrumen × (1000 kline + latih LightGBM) ≈ 30–45 detik. Jangan buka browser
sebelum `[boot]` semua simbol selesai, atau halaman tampil kosong/refused.

## Struktur

```
cryptopulse/
  app.py            FastAPI: REST + WebSocket hub + client Binance WS
  engine.py         sinyal, agregasi, prediksi, model LightGBM, SQLite
  indicators.py     EMA/ATR/RSI/BB/SuperTrend/OBV/VWAP/pivot (numpy murni)
  static/index.html layout dashboard
  static/style.css  tema gelap navy + neon green
  static/app.js     live update, render kartu, chart candlestick (canvas)
  docs/deriv.js     modul POSISI & LIKUIDASI (funding/OI/likuidasi + peta model)
  data/cryptopulse.db  riwayat prediksi & hit rate
```

## APK Android

Web app yang sama dibungkus Capacitor (`mobile/`) → APK debug, dibangun di GitHub Actions
(`.github/workflows/android.yml`) setiap ada perubahan `docs/**` atau `mobile/**`.

- `appId`: `id.iankesuma.cryptopulse` · nama: CryptoPulse · minSdk 24, target 36 · Java 21
- Web root APK = `docs/` yang disalin ke `mobile/www` lalu ke `android/app/src/main/assets/public`
  (dokumen riset & `preview.png` sengaja tidak ikut ke dalam APK)
- Ikon launcher sendiri (5 dpi + adaptif vektor), splash/window background navy — bukan putih
- Layout HP: `@media(max-width:520px)` + `env(safe-area-inset-*)` untuk edge-to-edge Android 15+,
  tab 23 pair jadi satu baris yang bisa di-scroll horizontal
- Ambil APK: tab **Releases** repo (`apk-v1.0.0-rN`). Tiap release berisi dua file:
  `CryptoPulse-1.0.0-rN.apk` (**release, bertanda tangan** — pasang ini) dan `CryptoPulse-debug-rN.apk`.
- **Signing**: APK release ditandatangani keystore sendiri (PKCS12, alias `cryptopulse`, cert
  `CN=CryptoPulse, O=iankesuma`, berlaku 30 tahun). Keystore **tidak** ada di repo — hanya di
  `keys/` (lokal, gitignored) dan GitHub Secrets `KEYSTORE_B64` / `KEYSTORE_PASSWORD` /
  `KEY_ALIAS` / `KEY_PASSWORD`. **Backup `keys/` offline**; kalau hilang, aplikasi yang sudah
  terpasang tidak bisa di-update (harus uninstall → package baru → data hilang).
- Verifikasi tanda tangan dilakukan CI (`apksigner verify --print-certs`), bukan diasumsikan.
- Build lokal (butuh JDK 21 + Android SDK): `cd mobile && npm install && npm run sync && cd android && ./gradlew assembleDebug`

Catatan: APK ini butuh internet (data dari Binance/perpfinder/swolecharts), dan ini build **debug**
(belum ditandatangani untuk Play Store).

## Audit

`audit/REPORT.md` — validasi rumus vs pandas, uji look-ahead, backtest 14 hari × 12
instrumen non-overlapping, uji 13 fitur di 4 horizon, walk-forward LightGBM.
Jalankan ulang: `python audit/run_audit.py` (data cache di `audit/cache/`), probe
kontrarian: `python audit/probe.py`.

## Catatan

Ini alat analisis, bukan jaminan profit. Skor sinyal ≠ hasil trading.
