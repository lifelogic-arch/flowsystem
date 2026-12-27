/* ============================================================================
 * etf-ma-radar.js (v1.0)
 * INDEX 第三頁籤：ETF 年線股價落點與買點雷達（MA240 / MA200 / MA120）
 * - 自動連動 SYS_07 實際庫存（含個人真實持股均價）＋ 支援自選觀察名單
 * - 透過 FinMind TaiwanStockPrice 抓取近 1.5 年每日收盤價並每日快取於 localStorage
 * - 呈現：一列一檔（1, 2, 3, 4）、52 週×年線落點軌道尺、個人均價菱形與攤平提示、
 *   近 240 日收盤 vs 年線 SVG 迷你折線圖、年線斜率箭頭與點擊展開買點價格區間
 * ============================================================================ */
(function (global) {
  'use strict';

  const CACHE_KEY = 'FLOWSYSTEM_ETF_MA_RADAR_CACHE_V1';
  const WATCH_KEY = 'FLOWSYSTEM_ETF_MA_RADAR_WATCHLIST_V1';
  const PREF_KEY  = 'FLOWSYSTEM_ETF_MA_RADAR_PREF_V1';
  const FINMIND_URL = 'https://api.finmindtrade.com/api/v4/data';
  const COMMON_NAME_MAP = {
    '0050': '元大台灣50', '0052': '富邦科技', '0056': '元大高股息', '006208': '富邦台50',
    '00713': '元大台灣高息低波', '00850': '元大臺灣ESG永續', '00878': '國泰永續高股息',
    '00881': '國泰台灣5G+', '00891': '中信關鍵半導體', '00900': '富邦特選高股息30',
    '00915': '凱基優選高股息30', '00918': '大華優利高填息30', '00919': '群益台灣精選高息',
    '00922': '國泰台灣領袖50', '00923': '群益台ESG低碳50', '00927': '群益半導體收益',
    '00929': '復華台灣科技優息', '00934': '中信成長高股息', '00935': '野村臺灣新科技50',
    '00936': '台新永續高息中小', '00939': '統一台灣高息動能', '00940': '元大台灣價值高息',
    '00946': '群益科技高息成長', '009816': '凱基台灣TOP50', '009826': '凱基美國TOP',
    '00679B': '元大美債20年', '00687B': '國泰20年美債', '00937B': '群益ESG投等債20+',
    '2330': '台積電', '2881': '富邦金', '2882': '國泰金', '2884': '玉山金',
    '2885': '元大金', '2886': '兆豐金', '2889': '國票金', '2890': '永豐金', '2891': '中信金', '2892': '第一金'
  };

  let state = {
    maKey: 'ma240',
    sort: 'bias_asc',
    filter: 'all',
    openCode: '',
    loading: false,
    progressText: '',
    rows: []
  };

  function normCode(raw) {
    return String(raw || '').trim().toUpperCase().replace(/\.(TW|TWO)$/i, '');
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function readLs(key, fallback) {
    try {
      const raw = global.localStorage && global.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeLs(key, val) {
    try {
      if (global.localStorage) global.localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {}
  }

  function loadPrefs() {
    const p = readLs(PREF_KEY, null);
    if (p && typeof p === 'object') {
      if (['ma240', 'ma200', 'ma120'].includes(p.maKey)) state.maKey = p.maKey;
      if (['bias_asc', 'pr_asc', 'code_asc'].includes(p.sort)) state.sort = p.sort;
    }
  }

  function savePrefs() {
    writeLs(PREF_KEY, { maKey: state.maKey, sort: state.sort });
  }

  function getWatchlist() {
    const arr = readLs(WATCH_KEY, []);
    return Array.isArray(arr) ? arr.map(normCode).filter(Boolean) : [];
  }

  function saveWatchlist(arr) {
    const uniq = Array.from(new Set((arr || []).map(normCode).filter(Boolean)));
    writeLs(WATCH_KEY, uniq);
  }

  function ensureStyles() {
    if (typeof document === 'undefined') return;
    if (document.getElementById('etfMaRadarStyles')) return;
    const st = document.createElement('style');
    st.id = 'etfMaRadarStyles';
    st.textContent = `
      .ma-radar-subbar {
        display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between;
        gap:8px; padding:8px 12px; margin-bottom:10px;
        background:#f8fafc; border:1px solid #e2e8f0; border-radius:9px; font-size:11.5px;
      }
      .ma-pill-group {
        display:inline-flex; background:#eef2f6; padding:2px; border-radius:7px; border:1px solid #d7e0ea;
      }
      .ma-pill-btn {
        border:none; background:transparent; padding:3px 8px; border-radius:5px;
        font-size:11px; font-weight:700; color:#64748b; cursor:pointer;
      }
      .ma-pill-btn.active { background:#ffffff; color:#0369a1; box-shadow:0 1px 2px rgba(0,0,0,0.08); }
      .ma-f-btn {
        padding:3px 9px; border-radius:999px; border:1px solid #cbd5e1;
        background:#ffffff; color:#475569; font-size:11px; font-weight:700; cursor:pointer;
      }
      .ma-f-btn.active { background:#1e293b; color:#ffffff; border-color:#1e293b; }
      .ma-list { display:flex; flex-direction:column; gap:9px; }
      .ma-row {
        border:1px solid #e2e8f0; border-radius:10px; background:#ffffff;
        transition:all .15s; overflow:hidden;
      }
      .ma-row:hover { border-color:#93c5fd; box-shadow:0 3px 10px rgba(37,99,235,0.07); }
      .ma-row-main {
        display:grid; grid-template-columns:200px 1fr 215px; gap:14px;
        align-items:center; padding:10px 13px; cursor:pointer;
      }
      @media (max-width: 860px) { .ma-row-main { grid-template-columns:1fr; gap:10px; } }
      .ma-rank {
        width:19px; height:19px; border-radius:5px; background:#eef4f8; color:#475569;
        font-family:'Space Mono',monospace; font-size:10.5px; font-weight:700;
        display:inline-flex; align-items:center; justify-content:center;
      }
      .ma-zone-pill {
        display:inline-flex; align-items:center; gap:3px; width:fit-content;
        padding:2px 7px; border-radius:999px; font-size:10.5px; font-weight:700;
      }
      .ma-z-deep  { background:#dcfce7; color:#15803d; border:1px solid #86efac; }
      .ma-z-cheap { background:#ecfdf5; color:#047857; border:1px solid #6ee7b7; }
      .ma-z-fair  { background:#fef9c3; color:#a16207; border:1px solid #fde047; }
      .ma-z-high  { background:#ffedd5; color:#c2410c; border:1px solid #fdba74; }
      .ma-z-hot   { background:#ffe4e6; color:#be123c; border:1px solid #fda4af; }
      .ma-ruler-track {
        position:relative; height:14px; border-radius:999px; border:1px solid #cbd5e1;
        background:linear-gradient(90deg,
          #bbf7d0 0%, #bbf7d0 18%,
          #d1fae5 18%, #d1fae5 42%,
          #fef08a 42%, #fef08a 64%,
          #fed7aa 64%, #fed7aa 84%,
          #fecdd3 84%, #fecdd3 100%);
      }
      .ma-m-line {
        position:absolute; top:-4px; bottom:-4px; width:3px; background:#2563eb;
        border-radius:2px; transform:translateX(-50%);
      }
      .ma-m-lbl {
        position:absolute; top:-17px; transform:translateX(-50%);
        font-size:10px; font-family:'Space Mono',monospace; font-weight:700; color:#1d4ed8; white-space:nowrap;
      }
      .ma-m-cost {
        position:absolute; top:50%; width:11px; height:11px; background:#7c3aed;
        border:2px solid #fff; transform:translate(-50%,-50%) rotate(45deg);
        box-shadow:0 0 0 2px rgba(124,58,237,0.28), 0 2px 4px rgba(15,23,42,0.28);
        z-index:2;
      }
      .ma-m-now {
        position:absolute; top:50%; width:15px; height:15px; border-radius:999px;
        border:2.5px solid #fff; transform:translate(-50%,-50%);
        box-shadow:0 2px 5px rgba(15,23,42,0.32);
      }
      .ma-spark-box {
        background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:6px 9px;
      }
      .ma-detail {
        display:none; background:#f8fafc; border-top:1px dashed #cbd5e1; padding:10px 14px; font-size:11.5px;
      }
      .ma-row.open .ma-detail { display:block; }
      .ma-detail-grid {
        display:grid; grid-template-columns:repeat(4,1fr); gap:8px;
      }
      @media (max-width: 720px) { .ma-detail-grid { grid-template-columns:repeat(2,1fr); } }
      .ma-d-box { background:#fff; border:1px solid #e2e8f0; border-radius:7px; padding:7px 9px; }
    `;
    document.head.appendChild(st);
  }

  function getZone(biasPct) {
    if (biasPct <= -8) return { key: 'below', cls: 'ma-z-deep',  dot: '#15803d', label: '💎 黃金超跌區' };
    if (biasPct < 0)   return { key: 'below', cls: 'ma-z-cheap', dot: '#059669', label: '🟢 便宜佈局區' };
    if (biasPct <= 6)  return { key: 'fair',  cls: 'ma-z-fair',  dot: '#b45309', label: '🟡 年線合理區' };
    if (biasPct <= 14) return { key: 'above', cls: 'ma-z-high',  dot: '#c2410c', label: '🟠 偏高警戒區' };
    return { key: 'above', cls: 'ma-z-hot', dot: '#be123c', label: '🔴 過熱乖離區' };
  }

  // 純計算引擎：從每日收盤價陣列 [{date, close}] 算出 MA240/MA200/MA120、52W高低、斜率與縮點折線
  function computeMaMetricsFromHistory(historyArr, fallbackClose = 0) {
    const clean = (historyArr || [])
      .filter(x => x && Number.isFinite(Number(x.close)) && Number(x.close) > 0)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));

    if (clean.length === 0) return null;
    const closes = clean.map(x => Number(x.close));
    const latestDate = clean[clean.length - 1].date;
    const close = (fallbackClose > 0 && Math.abs(fallbackClose - closes[closes.length - 1]) / closes[closes.length - 1] < 0.15)
      ? fallbackClose
      : closes[closes.length - 1];

    const sma = (arr, n) => {
      if (arr.length === 0) return 0;
      const slice = arr.slice(-Math.min(n, arr.length));
      return slice.reduce((a, b) => a + b, 0) / slice.length;
    };

    const ma240 = sma(closes, 240);
    const ma200 = sma(closes, 200);
    const ma120 = sma(closes, 120);

    // 計算 MA240 近 20 交易日斜率（判斷年線上揚 / 走平 / 下彎）
    const prevSlice = closes.length > 25 ? closes.slice(0, -20) : closes.slice(0, Math.max(1, closes.length - 5));
    const prevMa240 = sma(prevSlice, 240);
    const slopePct = prevMa240 > 0 ? ((ma240 - prevMa240) / prevMa240) * 100 : 0;
    let slope = 'flat', slopeText = '→ 年線走平';
    if (slopePct > 0.35) { slope = 'up'; slopeText = '↗ 年線上揚'; }
    else if (slopePct < -0.35) { slope = 'down'; slopeText = '↘ 年線下彎'; }

    const win240 = closes.slice(-Math.min(240, closes.length));
    const low52 = Math.min(...win240, close);
    const high52 = Math.max(...win240, close);

    // 縮點為最多 26 點供輕量 SVG 折線圖繪製
    const step = Math.max(1, Math.floor(win240.length / 25));
    const series = [];
    for (let i = 0; i < win240.length; i += step) series.push(win240[i]);
    if (series[series.length - 1] !== close) series.push(close);

    return {
      close,
      latestDate,
      tradingDaysCount: closes.length,
      ma240,
      ma200,
      ma120,
      low52,
      high52,
      slope,
      slopeText,
      slopePct,
      series
    };
  }

  async function readSys07HoldingsMap() {
    let data = (typeof global._lastSys07ForDivCal !== 'undefined' && global._lastSys07ForDivCal) ? global._lastSys07ForDivCal : null;
    if (!data) {
      try {
        if (typeof global.readStorage === 'function') {
          const raw = await global.readStorage('ETF_PORTFOLIO_MULTI_ACCOUNT_DATA_V2');
          data = typeof raw === 'string' ? JSON.parse(raw) : raw;
        }
      } catch (e) {}
    }
    if (!data) data = readLs('ETF_PORTFOLIO_MULTI_ACCOUNT_DATA_V2', null);

    const map = {};
    if (data && data.accounts && typeof data.accounts === 'object') {
      Object.values(data.accounts).forEach(acc => {
        if (!acc || !acc.symbols || typeof acc.symbols !== 'object') return;
        Object.entries(acc.symbols).forEach(([rawCode, symObj]) => {
          if (!symObj || typeof symObj !== 'object') return;
          const code = normCode(rawCode);
          if (!code) return;
          let shares = 0, cost = 0;
          const trades = [...(symObj.trades || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
          trades.forEach(t => {
            const s = parseFloat(t.shares) || 0;
            const pr = parseFloat(t.price) || 0;
            const fee = parseFloat(t.fee) || 0;
            if (t.type === 'BUY' && s > 0) {
              shares += s;
              cost += s * pr + fee;
            } else if (s > 0 && shares > 0) {
              const avg = cost / shares;
              const sold = Math.min(shares, s);
              shares = Math.max(0, shares - sold);
              cost = Math.max(0, cost - avg * sold);
            }
          });
          if (shares > 0.0001) {
            if (!map[code]) map[code] = { code, name: symObj.name || '', shares: 0, grossCost: 0, currentPrice: 0, isWatch: false };
            map[code].shares += shares;
            map[code].grossCost += Math.max(0, cost);
            if (symObj.name && (!map[code].name || map[code].name === code)) map[code].name = symObj.name;
            if (parseFloat(symObj.currentPrice) > 0) map[code].currentPrice = parseFloat(symObj.currentPrice);
          }
        });
      });
    }
    Object.values(map).forEach(it => {
      it.myAvg = it.shares > 0 ? (it.grossCost / it.shares) : 0;
    });
    return map;
  }

  async function fetchFinMindHistory(code) {
    const startDt = new Date();
    startDt.setDate(startDt.getDate() - 420); // ~280 交易日，確保完整 240 日年線＋斜率
    const startIso = `${startDt.getFullYear()}-${String(startDt.getMonth() + 1).padStart(2, '0')}-${String(startDt.getDate()).padStart(2, '0')}`;
    const url = `${FINMIND_URL}?dataset=TaiwanStockPrice&data_id=${encodeURIComponent(code)}&start_date=${startIso}`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    if (!json || !Array.isArray(json.data) || json.data.length === 0) return null;
    return json.data.map(r => ({ date: r.date, close: Number(r.close) })).filter(x => x.close > 0);
  }

  function buildSparkSvg(series, maVal) {
    if (!Array.isArray(series) || series.length < 2) return '';
    const w = 195, h = 40, pad = 4;
    const all = [...series, maVal];
    const lo = Math.min(...all), hi = Math.max(...all);
    const span = Math.max(0.01, hi - lo);
    const x = i => pad + (i / (series.length - 1)) * (w - pad * 2);
    const y = v => (h - pad) - ((v - lo) / span) * (h - pad * 2);
    const pts = series.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const maY = y(maVal).toFixed(1);
    const lastX = x(series.length - 1).toFixed(1);
    const lastY = y(series[series.length - 1]).toFixed(1);
    return `
      <svg style="width:100%;height:40px;display:block;" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
        <line x1="${pad}" y1="${maY}" x2="${w - pad}" y2="${maY}" stroke="#2563eb" stroke-width="1.3" stroke-dasharray="3,3" />
        <polyline fill="none" stroke="#334155" stroke-width="1.8" points="${pts}" />
        <circle cx="${lastX}" cy="${lastY}" r="3" fill="#c2410c" stroke="#fff" stroke-width="1" />
      </svg>`;
  }

  function updateTabBadge() {
    const badge = document.getElementById('etfMaTabBadge');
    if (!badge) return;
    if (state.rows.length === 0) {
      badge.textContent = '年線';
      return;
    }
    const maKey = state.maKey;
    const cheapCnt = state.rows.filter(r => r.metrics && r.metrics[maKey] > 0 && r.metrics.close < r.metrics[maKey]).length;
    badge.textContent = cheapCnt > 0 ? `${cheapCnt} 便宜` : `${state.rows.length} 檔`;
  }

  function render() {
    ensureStyles();
    updateTabBadge();
    const mount = document.getElementById('kpiEtfMaRadarBody');
    if (!mount) return;

    const maLabel = state.maKey === 'ma240' ? 'MA240' : (state.maKey === 'ma200' ? 'MA200' : 'MA120');

    const enriched = state.rows
      .filter(r => r.metrics && r.metrics[state.maKey] > 0)
      .map(r => {
        const m = r.metrics;
        const ma = m[state.maKey];
        const bias = ((m.close - ma) / ma) * 100;
        const pr = Math.max(0, Math.min(100, ((m.close - m.low52) / Math.max(0.01, m.high52 - m.low52)) * 100));
        const zone = getZone(bias);
        return { ...r, ma, bias, pr, zone };
      });

    const belowCnt = enriched.filter(x => x.zone.key === 'below').length;
    const fairCnt  = enriched.filter(x => x.zone.key === 'fair').length;
    const aboveCnt = enriched.filter(x => x.zone.key === 'above').length;

    let visible = enriched.filter(x => state.filter === 'all' || x.zone.key === state.filter);
    if (state.sort === 'bias_asc') visible.sort((a, b) => a.bias - b.bias);
    else if (state.sort === 'pr_asc') visible.sort((a, b) => a.pr - b.pr);
    else visible.sort((a, b) => a.code.localeCompare(b.code));

    const rowsHtml = state.loading && visible.length === 0
      ? `<div style="padding:20px;text-align:center;color:#64748b;font-size:12px;">⏳ ${escHtml(state.progressText || '正在同步 FinMind 近 240 日收盤價...')}</div>`
      : (visible.length === 0
        ? `<div style="padding:20px;text-align:center;color:#64748b;font-size:12px;">目前條件下無符合標的（可點「更新收盤」或於右側新增觀察標的）。</div>`
        : visible.map((it, idx) => {
            const m = it.metrics;
            const rawPos = v => Math.max(0, Math.min(100, ((v - m.low52) / Math.max(0.01, m.high52 - m.low52)) * 100));
            const pos = v => Math.max(3, Math.min(97, rawPos(v)));
            const pMa = pos(it.ma);
            const pNow = pos(m.close);
            const b2 = pMa;
            const b1 = Math.min(b2, rawPos(it.ma * 0.92));
            const b3 = Math.max(b2, rawPos(it.ma * 1.06));
            const b4 = Math.max(b3, rawPos(it.ma * 1.14));
            const trackBg = `linear-gradient(90deg, #bbf7d0 0%, #bbf7d0 ${b1.toFixed(1)}%, #d1fae5 ${b1.toFixed(1)}%, #d1fae5 ${b2.toFixed(1)}%, #fef08a ${b2.toFixed(1)}%, #fef08a ${b3.toFixed(1)}%, #fed7aa ${b3.toFixed(1)}%, #fed7aa ${b4.toFixed(1)}%, #fecdd3 ${b4.toFixed(1)}%, #fecdd3 100%)`;
            const hasAvg = it.myAvg > 0;
            const pAvg = hasAvg ? pos(it.myAvg) : null;
            const isLowerAvg = hasAvg && m.close < it.myAvg;
            const isOpen = state.openCode === it.code;
            const slopeColor = m.slope === 'up' ? '#15803d' : (m.slope === 'down' ? '#be123c' : '#b45309');

            const buyDeep = (it.ma * 0.92).toFixed(2);
            const buyCheap = it.ma.toFixed(2);
            const buyFairHi = (it.ma * 1.06).toFixed(2);
            const buyHighHi = (it.ma * 1.14).toFixed(2);

            const noteText = it.bias <= -8
              ? `深度跌破 ${maLabel}（${it.bias.toFixed(1)}%），已進入黃金超跌帶，若年線未急彎可分批積極佈局。`
              : (it.bias < 0
                ? `位於 ${maLabel} 下方（${it.bias.toFixed(1)}%），屬相對便宜區；${hasAvg ? (isLowerAvg ? '現在加碼可同時攤平均價。' : '雖在年線下但仍高於你的低成本均價。') : '適合分批建立基本倉位。'}`
                : (it.bias <= 6
                  ? `貼近 ${maLabel} 上方（+${it.bias.toFixed(1)}%），屬多頭合理區；拉回至 $${buyCheap} 附近為理想買點。`
                  : `年線正乖離偏高（+${it.bias.toFixed(1)}%），建議續抱不追高，靜待除息或回測 ${maLabel}（$${buyCheap}）。`));

            return `
              <div class="ma-row ${isOpen ? 'open' : ''}">
                <div class="ma-row-main" onclick="window.EtfMaRadar.toggleRow('${escHtml(it.code)}')">
                  <div style="display:flex;flex-direction:column;gap:4px;">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <span class="ma-rank">${idx + 1}</span>
                      <span class="mono" style="font-size:14px;font-weight:800;color:#0f172a;">${escHtml(it.code)}</span>
                      ${(it.name && normCode(it.name) !== normCode(it.code)) ? `<span style="font-size:11.5px;color:#475569;font-weight:600;">${escHtml(it.name)}</span>` : ''}
                      ${it.isWatch ? `<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:#f3e8ff;color:#6b21a8;border:1px solid #e9d5ff;font-weight:700;">觀察 <button type="button" onclick="event.stopPropagation();window.EtfMaRadar.removeWatch('${escHtml(it.code)}')" style="border:none;background:none;color:#9333ea;cursor:pointer;font-weight:800;margin-left:2px;" title="移除觀察">×</button></span>` : ''}
                    </div>
                    <div class="mono" style="display:flex;align-items:baseline;gap:7px;">
                      <span style="font-size:18px;font-weight:800;color:${it.zone.dot};letter-spacing:-0.02em;">$${m.close.toFixed(2)}</span>
                      <span style="font-size:11.5px;font-weight:700;color:#64748b;">${it.bias >= 0 ? '+' : ''}${it.bias.toFixed(1)}% vs ${maLabel}</span>
                    </div>
                    <span class="ma-zone-pill ${it.zone.cls}">${it.zone.label}</span>
                  </div>

                  <div style="display:flex;flex-direction:column;gap:5px;">
                    <div class="mono" style="display:flex;justify-content:space-between;font-size:10.5px;color:#64748b;">
                      <span>52W 低 $${m.low52.toFixed(2)}</span>
                      <span>52W 位階 PR ${it.pr.toFixed(0)}</span>
                      <span>52W 高 $${m.high52.toFixed(2)}</span>
                    </div>
                    <div style="padding-top:15px;">
                      <div class="ma-ruler-track" style="background:${trackBg};">
                        <div class="ma-m-lbl" style="left:${pMa.toFixed(1)}%;">${maLabel} $${it.ma.toFixed(2)}</div>
                        <div class="ma-m-line" style="left:${pMa.toFixed(1)}%;"></div>
                        ${pAvg !== null ? `<div class="ma-m-cost" style="left:${pAvg.toFixed(1)}%;" title="你的持股均價 $${it.myAvg.toFixed(2)}"></div>` : ''}
                        <div class="ma-m-now" style="left:${pNow.toFixed(1)}%;background:${it.zone.dot};" title="最新收盤 $${m.close.toFixed(2)}（${escHtml(m.latestDate)}）"></div>
                      </div>
                    </div>
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:10.5px;color:#475569;gap:6px;flex-wrap:wrap;">
                      <span>${hasAvg ? `你的均價 <strong class="mono">$${it.myAvg.toFixed(2)}</strong>` : '尚未建倉（觀察名單）'}</span>
                      ${hasAvg
                        ? `<span style="padding:1px 7px;border-radius:999px;font-size:10px;font-weight:700;background:${isLowerAvg ? '#dcfce7' : '#f1f5f9'};color:${isLowerAvg ? '#15803d' : '#475569'};">${isLowerAvg ? '📉 現在買可攤平降均價' : '📈 高於均價（加碼會墊高成本）'}</span>`
                        : `<span style="padding:1px 7px;border-radius:999px;font-size:10px;font-weight:700;background:#eef4f8;color:#0369a1;">收盤日 ${escHtml(m.latestDate)}</span>`}
                    </div>
                  </div>

                  <div class="ma-spark-box">
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:10px;font-weight:700;color:#475569;margin-bottom:2px;">
                      <span>近 ${Math.min(240, m.tradingDaysCount)} 日 vs ${maLabel}</span>
                      <span style="color:${slopeColor};">${m.slopeText}</span>
                    </div>
                    ${buildSparkSvg(m.series, it.ma)}
                  </div>
                </div>

                <div class="ma-detail">
                  <div class="ma-detail-grid">
                    <div class="ma-d-box">
                      <div style="font-size:10px;color:#64748b;font-weight:600;">💎 黃金超跌／便宜買點</div>
                      <div class="mono" style="font-size:13.5px;font-weight:800;color:#15803d;margin-top:2px;">≤ $${buyCheap}</div>
                      <div style="font-size:10px;color:#64748b;">超跌加碼 ≤ $${buyDeep}（-8%）</div>
                    </div>
                    <div class="ma-d-box">
                      <div style="font-size:10px;color:#64748b;font-weight:600;">🟡 年線合理區間</div>
                      <div class="mono" style="font-size:13.5px;font-weight:800;color:#a16207;margin-top:2px;">$${buyCheap} ～ $${buyFairHi}</div>
                      <div style="font-size:10px;color:#64748b;">年線 0% ～ +6%（定期定額）</div>
                    </div>
                    <div class="ma-d-box">
                      <div style="font-size:10px;color:#64748b;font-weight:600;">🟠 偏高警戒／過熱停買</div>
                      <div class="mono" style="font-size:13.5px;font-weight:800;color:#c2410c;margin-top:2px;">≥ $${buyHighHi}</div>
                      <div style="font-size:10px;color:#64748b;">年線 +14% 以上過熱區</div>
                    </div>
                    <div class="ma-d-box">
                      <div style="font-size:10px;color:#64748b;font-weight:600;">🧭 落點操作解讀（收盤 ${escHtml(m.latestDate)}）</div>
                      <div style="font-size:10.5px;color:#1e293b;font-weight:600;margin-top:3px;">${escHtml(noteText)}</div>
                    </div>
                  </div>
                </div>
              </div>`;
          }).join(''));

    mount.innerHTML = `
      <div class="ma-radar-subbar">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
          <button type="button" class="ma-f-btn ${state.filter === 'all' ? 'active' : ''}" onclick="window.EtfMaRadar.setFilter('all')">全部 (${enriched.length})</button>
          <button type="button" class="ma-f-btn ${state.filter === 'below' ? 'active' : ''}" onclick="window.EtfMaRadar.setFilter('below')">便宜區 (${belowCnt})</button>
          <button type="button" class="ma-f-btn ${state.filter === 'fair' ? 'active' : ''}" onclick="window.EtfMaRadar.setFilter('fair')">合理區 (${fairCnt})</button>
          <button type="button" class="ma-f-btn ${state.filter === 'above' ? 'active' : ''}" onclick="window.EtfMaRadar.setFilter('above')">偏高 (${aboveCnt})</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
          <div class="ma-pill-group">
            <button type="button" class="ma-pill-btn ${state.maKey === 'ma240' ? 'active' : ''}" onclick="window.EtfMaRadar.setMaKey('ma240')">MA240 年線</button>
            <button type="button" class="ma-pill-btn ${state.maKey === 'ma200' ? 'active' : ''}" onclick="window.EtfMaRadar.setMaKey('ma200')">MA200</button>
            <button type="button" class="ma-pill-btn ${state.maKey === 'ma120' ? 'active' : ''}" onclick="window.EtfMaRadar.setMaKey('ma120')">MA120</button>
          </div>
          <select onchange="window.EtfMaRadar.setSort(this.value)" style="padding:3px 7px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;font-size:11px;font-weight:600;color:#334155;">
            <option value="bias_asc" ${state.sort === 'bias_asc' ? 'selected' : ''}>乖離率 低→高（最便宜優先）</option>
            <option value="pr_asc" ${state.sort === 'pr_asc' ? 'selected' : ''}>52週位階 低→高</option>
            <option value="code_asc" ${state.sort === 'code_asc' ? 'selected' : ''}>標的代號</option>
          </select>
          <div style="display:inline-flex;align-items:center;gap:3px;">
            <input id="maRadarWatchInput" type="text" placeholder="加觀察如 00713" onkeydown="if(event.key==='Enter'){window.EtfMaRadar.addWatchFromInput();}" style="width:105px;padding:3px 7px;border:1px solid #cbd5e1;border-radius:6px;font-size:11px;font-family:'Space Mono',monospace;text-transform:uppercase;background:#fff;">
            <button type="button" onclick="window.EtfMaRadar.addWatchFromInput()" style="padding:3px 8px;border-radius:6px;background:#f3e8ff;color:#6b21a8;border:1px solid #e9d5ff;font-size:11px;font-weight:700;cursor:pointer;">+ 觀察</button>
          </div>
          <button type="button" onclick="window.EtfMaRadar.refresh(true)" style="padding:3px 8px;border-radius:6px;background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;font-size:11px;font-weight:700;cursor:pointer;" ${state.loading ? 'disabled' : ''}>${state.loading ? '⏳ 更新中' : '🔄 更新收盤'}</button>
        </div>
      </div>
      ${state.loading && state.progressText ? `<div style="font-size:11px;color:#0369a1;margin-bottom:6px;padding-left:4px;">⏳ ${escHtml(state.progressText)}</div>` : ''}
      <div class="ma-list">${rowsHtml}</div>
      <div style="margin-top:8px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:10.5px;color:#64748b;padding:0 2px;">
        <span>圖例：<strong style="color:#2563eb;">▮</strong> 年線基準 ｜ <strong style="color:#7c3aed;">◆</strong> 你的持股均價 ｜ <strong style="color:#0f172a;">●</strong> 最新收盤價（點擊任一列展開買點價位區間）</span>
        <span class="mono">資料來源：FinMind 近 240 日收盤快取</span>
      </div>`;
  }

  async function refresh(forceFetch = false) {
    if (state.loading) return;
    loadPrefs();
    state.loading = true;
    state.progressText = '讀取持股與觀察名單...';
    render();

    try {
      const heldMap = await readSys07HoldingsMap();
      const watchList = getWatchlist();
      const targetList = [];

      Object.values(heldMap).forEach(h => targetList.push({ ...h, isWatch: false }));
      watchList.forEach(code => {
        if (!heldMap[code]) {
          targetList.push({ code, name: '', shares: 0, myAvg: 0, currentPrice: 0, isWatch: true });
        }
      });

      const cache = readLs(CACHE_KEY, {});
      const today = todayStr();
      const closeCacheRaw = readLs('etf_rank_close_prices_v1', {});
      const closeCache = (closeCacheRaw && closeCacheRaw.prices) ? closeCacheRaw.prices : closeCacheRaw;

      const results = [];
      for (let i = 0; i < targetList.length; i++) {
        const t = targetList[i];
        let name = (t.name && normCode(t.name) !== normCode(t.code)) ? t.name : '';
        if (!name && global.EtfFillGapMonitor && typeof global.EtfFillGapMonitor.getLatestItems === 'function') {
          const hit = global.EtfFillGapMonitor.getLatestItems().find(x => normCode(x && x.code) === t.code);
          if (hit && hit.name && normCode(hit.name) !== t.code) name = hit.name;
        }
        if (!name && typeof global.resolveEtfChineseName === 'function') {
          const rName = global.resolveEtfChineseName(t.code, '', {}, {}, {}, closeCache[t.code] || {});
          if (rName && normCode(rName) !== t.code) name = rName;
        }
        if (!name && COMMON_NAME_MAP[t.code]) name = COMMON_NAME_MAP[t.code];
        const liveFallback = parseFloat((closeCache[t.code] && (closeCache[t.code].close || closeCache[t.code].price)) || t.currentPrice || 0) || 0;
        let cached = cache[t.code];
        let metrics = (cached && cached.metrics) ? cached.metrics : null;

        const isFresh = cached && cached.fetchedDate === today && metrics;
        if (forceFetch || !isFresh) {
          state.progressText = `正在抓取 ${t.code} 收盤歷史 (${i + 1}/${targetList.length})...`;
          render();
          try {
            const hist = await fetchFinMindHistory(t.code);
            if (hist && hist.length > 0) {
              metrics = computeMaMetricsFromHistory(hist, liveFallback);
              if (metrics) {
                cache[t.code] = { fetchedDate: today, metrics };
                writeLs(CACHE_KEY, cache);
              }
            }
          } catch (err) {
            console.warn('[EtfMaRadar] FinMind fetch failed for', t.code, err);
          }
        }
        results.push({ ...t, name: name || '', metrics });
      }
      state.rows = results;
    } finally {
      state.loading = false;
      state.progressText = '';
      render();
    }
  }

  let _initialized = false;
  async function ensureLoaded() {
    if (_initialized && state.rows.length > 0) {
      render();
      return;
    }
    _initialized = true;
    await refresh(false);
  }

  const EtfMaRadar = {
    computeMaMetricsFromHistory,
    getZone,
    ensureLoaded,
    refresh,
    render,
    setMaKey(k) { state.maKey = k; savePrefs(); render(); },
    setSort(s) { state.sort = s; savePrefs(); render(); },
    setFilter(f) { state.filter = f; render(); },
    toggleRow(code) { state.openCode = (state.openCode === code) ? '' : code; render(); },
    addWatchFromInput() {
      const inp = document.getElementById('maRadarWatchInput');
      if (!inp) return;
      const code = normCode(inp.value);
      if (!code || !/^[0-9A-Z]{4,6}$/.test(code)) {
        alert('請輸入正確的台灣 ETF 代號（例如 00713 或 0050）');
        return;
      }
      const list = getWatchlist();
      if (!list.includes(code)) {
        list.push(code);
        saveWatchlist(list);
      }
      inp.value = '';
      refresh(false);
    },
    removeWatch(code) {
      const c = normCode(code);
      saveWatchlist(getWatchlist().filter(x => x !== c));
      state.rows = state.rows.filter(r => !(r.isWatch && r.code === c));
      render();
    }
  };

  global.EtfMaRadar = EtfMaRadar;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EtfMaRadar;
  }
})(typeof window !== 'undefined' ? window : globalThis);