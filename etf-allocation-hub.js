/* ============================================================================
 * etf-allocation-hub.js (v1.5)
 * INDEX 第五頁籤：🧩 持股去向、真實息債與回本總覽
 * - v1.2：全面統一柔霧單色系配色（與個人財務總覽、Tab 3、Tab 4 一致）、
 *         獨立自包含樣式（修正按鈕字體/無格線）、新增欄位細隔線、修正第 3 格頂部算式換行
 * ============================================================================ */
(function (global) {
  'use strict';

  const LEND_KEY = 'FLOWSYSTEM_ETF_ALLOC_LENDING_V1';
  const MA_CACHE_KEY = 'FLOWSYSTEM_ETF_MA_RADAR_CACHE_V1';
  const SYS04_KEY = 'cashflow_system_v4_2_catstats';

  const COMMON_NAME_MAP = {
    '0050': '元大台灣50', '0052': '富邦科技', '0056': '元大高股息', '006208': '富邦台50',
    '00713': '元大台灣高息低波', '00850': '元大臺灣ESG永續', '00878': '國泰永續高股息',
    '00881': '國泰台灣5G+', '00891': '中信關鍵半導體', '00900': '富邦特選高股息30',
    '00915': '凱基優選高股息30', '00918': '大華優利高填息30', '00919': '群益台灣精選高息',
    '00922': '國泰台灣領袖50', '00923': '群益台ESG低碳50', '00927': '群益半導體收益',
    '00929': '復華台灣科技優息', '00934': '中信成長高股息', '00935': '野村臺灣新科技50',
    '00936': '台新永續高息中小', '00939': '統一台灣高息動能', '00940': '元大台灣價值高息',
    '00946': '群益科技高息成長', '009816': '凱基台灣TOP50', '009826': '貝萊德世界股票',
    '00679B': '元大美債20年', '00687B': '國泰20年美債', '00937B': '群益ESG投等債20+',
    '2330': '台積電', '2881': '富邦金', '2882': '國泰金', '2884': '玉山金',
    '2885': '元大金', '2886': '兆豐金', '2889': '國票金', '2890': '永豐金', '2891': '中信金', '2892': '第一金'
  };

  const DEFAULT_FREQ_MAP = {
    '00919': 4, '00878': 4, '0056': 4, '00713': 4, '00915': 4, '00918': 4, '00900': 4, '00927': 4, '00891': 4,
    '00679B': 4, '00687B': 4,
    '00929': 12, '00934': 12, '00936': 12, '00939': 12, '00940': 12, '00946': 12, '00937B': 12,
    '0050': 2, '006208': 2, '00850': 2, '00881': 2, '00922': 2, '00923': 2,
    '0052': 1, '00935': 1, '2330': 4, '2881': 1, '2882': 1, '2884': 1, '2885': 1, '2886': 1, '2889': 1, '2890': 1, '2891': 1, '2892': 1,
    '009816': 0, '009826': 0
  };

  const NON_DIV_CODES = new Set(['009816', '009826']);

  let state = {
    filter: 'all', // all | pledged | free | lent
    sort: 'weight_desc',
    rows: [],
    totalAnnualInt: 0,
    monthlyExpense: 0,
    monthlyExpenseLabel: ''
  };

  function normCode(raw) {
    return String(raw || '').trim().toUpperCase().replace(/\.(TW|TWO)$/i, '');
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function readLs(key, fallback) {
    try {
      const raw = global.localStorage && global.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }

  function writeLs(key, val) {
    try {
      const raw = JSON.stringify(val);
      if (global.localStorage) global.localStorage.setItem(key, raw);
      if (key === LEND_KEY && global.AppStorage && typeof global.AppStorage.setItem === 'function') {
        Promise.resolve(global.AppStorage.setItem(key, raw)).catch(() => {});
      }
    } catch (e) {}
  }

  function getLendingMap() {
    const m = readLs(LEND_KEY, {});
    return (m && typeof m === 'object') ? m : {};
  }

  function setLendingLots(code, lots) {
    const c = normCode(code);
    const m = getLendingMap();
    const n = Math.max(0, parseFloat(lots) || 0);
    if (n <= 0) delete m[c];
    else m[c] = n;
    writeLs(LEND_KEY, m);
  }

  function fmtWan(v) {
    const abs = Math.abs(Number(v) || 0);
    if (abs >= 10000) return `${(abs / 10000).toFixed(1)} 萬`;
    return Math.round(abs).toLocaleString();
  }

  function fmtSignedWan(v) {
    const n = Number(v) || 0;
    const sign = n > 0 ? '+' : (n < 0 ? '-' : '');
    return `${sign}$${fmtWan(n)}`;
  }

  function ensureStyles() {
    if (typeof document === 'undefined' || document.getElementById('etfAllocHubStyles')) return;
    const st = document.createElement('style');
    st.id = 'etfAllocHubStyles';
    st.textContent = `
      /* 統一柔霧低飽和配色（與個人財務總覽、Tab 3、Tab 4 和諧一致） */
      .al-top-grid {
        display:grid; grid-template-columns:0.92fr 1.02fr 1.34fr; gap:10px; margin-bottom:10px;
      }
      @media (max-width: 1080px) { .al-top-grid { grid-template-columns:1fr; } }
      .al-kpi-card {
        padding:10px 13px; border-radius:10px;
        border:1px solid rgba(100,116,139,0.22);
        background:rgba(255,255,255,0.48);
        display:flex; flex-direction:column; gap:5px; font-size:11px;
        color:#334155;
      }
      .al-kpi-title { font-size:11.5px; font-weight:800; color:#334155; letter-spacing:0.2px; }
      .al-cov-row {
        display:flex; align-items:center; justify-content:space-between; gap:8px;
        white-space:nowrap; font-size:10.5px; color:#475569;
      }
      .al-cov-pct {
        font-size:11.5px; font-weight:800; color:#2f5d43;
        background:rgba(111,158,128,0.16); border:1px solid rgba(111,158,128,0.38);
        border-radius:999px; padding:1px 7px; flex-shrink:0;
      }
      .al-cov-pct.is-mid {
        color:#3e5770; background:rgba(126,150,173,0.16); border-color:rgba(126,150,173,0.38);
      }
      .al-stack-bar {
        display:flex; height:12px; border-radius:999px; overflow:hidden;
        background:rgba(255,255,255,0.44); border:1px solid rgba(100,116,139,0.16); width:100%;
      }
      /* 柔霧單色調和血條（去螢光橘／螢光綠） */
      .al-seg-free   { background:rgba(92,184,130,0.62); }
      .al-seg-pledge { background:rgba(232,150,118,0.62); }
      .al-seg-lent   { background:rgba(120,165,208,0.62); }
      .al-dot {
        display:inline-block; width:8px; height:8px; border-radius:2px; vertical-align:middle; margin-right:3px;
      }
      .al-dot.is-free   { background:rgba(92,184,130,0.72); }
      .al-dot.is-pledge { background:rgba(232,150,118,0.72); }
      .al-dot.is-lent   { background:rgba(120,165,208,0.72); }

      .al-subbar {
        display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between;
        gap:8px; margin-bottom:9px; padding:0 1px;
      }
      .al-f-btn {
        font-family:inherit; padding:3px 10px; border-radius:999px;
        border:1px solid rgba(100,116,139,0.28); background:rgba(255,255,255,0.68);
        color:#475569; font-size:11px; font-weight:700; cursor:pointer;
        line-height:1.4; transition:all .15s;
      }
      .al-f-btn:hover { background:rgba(255,255,255,0.92); color:#1e293b; }
      .al-f-btn.active {
        background:#334155; color:#f8fafc; border-color:#334155;
      }
      .al-select {
        font-family:inherit; padding:3px 8px; border-radius:999px;
        border:1px solid rgba(100,116,139,0.28); background:rgba(255,255,255,0.72);
        font-size:11px; font-weight:700; color:#334155; cursor:pointer;
      }
      .al-refresh-btn {
        font-family:inherit; padding:3px 10px; border-radius:999px;
        background:rgba(126,150,173,0.14); color:#3e5770;
        border:1px solid rgba(126,150,173,0.36); font-size:11px; font-weight:700; cursor:pointer;
      }
      .al-refresh-btn:hover { background:rgba(126,150,173,0.24); }

      .al-list {
        display:flex; flex-direction:column;
        border:1px solid rgba(100,116,139,0.24); border-radius:10px;
        background:rgba(255,255,255,0.44); overflow:hidden;
      }
      .al-row {
        border-bottom:1px solid rgba(100,116,139,0.18);
        transition:background .12s;
      }
      .al-row:last-child { border-bottom:none; }
      .al-row:hover { background:rgba(255,255,255,0.66); }
      .al-row-main {
        display:grid; grid-template-columns:225px 1fr 270px; gap:0;
        align-items:stretch;
      }
      .al-col {
        padding:10px 13px; display:flex; flex-direction:column; justify-content:center; gap:4px;
      }
      .al-col + .al-col {
        border-left:1px solid rgba(100,116,139,0.16);
      }
      @media (max-width: 960px) {
        .al-row-main { grid-template-columns:1fr; }
        .al-col + .al-col { border-left:none; border-top:1px solid rgba(100,116,139,0.14); }
      }
      .al-rank {
        display:inline-flex; align-items:center; justify-content:center;
        min-width:17px; height:17px; padding:0 4px; border-radius:5px;
        font-size:10px; font-weight:800; color:#475569;
        background:rgba(100,116,139,0.12);
      }
      .al-pill {
        display:inline-flex; align-items:center; gap:3px; padding:1px 7px; border-radius:999px;
        font-size:10px; font-weight:700; white-space:nowrap;
      }
      .al-p-ok   { background:rgba(111,158,128,0.15); color:#2f5d43; border:1px solid rgba(111,158,128,0.38); }
      .al-p-warn { background:rgba(196,143,124,0.2);  color:#7f3f30; border:1px solid rgba(196,143,124,0.48); }
      .al-p-free { background:rgba(111,158,128,0.12); color:#35634a; border:1px solid rgba(111,158,128,0.32); }
      .al-p-nodv { background:rgba(148,163,184,0.16); color:#475569; border:1px solid rgba(148,163,184,0.35); }
      .al-lend-inp {
        width:44px; padding:1px 4px; border:1px solid rgba(126,150,173,0.45); border-radius:5px;
        font-family:'Space Mono',monospace; font-size:10.5px; font-weight:700;
        color:#3e5770; background:rgba(255,255,255,0.85); text-align:center;
      }
      .al-cov-bar { height:6px; border-radius:999px; background:rgba(255,255,255,0.46); border:1px solid rgba(100,116,139,0.14); overflow:hidden; width:100%; }
      .al-cov-fill { height:100%; border-radius:999px; background:rgba(92,184,130,0.66); }
    `;
    document.head.appendChild(st);
  }

  function computeAllocation(totalLots, pledgedLots, lentLots) {
    const tot = Math.max(0, Number(totalLots) || 0);
    const p = Math.max(0, Math.min(tot, Number(pledgedLots) || 0));
    const l = Math.max(0, Math.min(Math.max(0, tot - p), Number(lentLots) || 0));
    const free = Math.max(0, tot - p - l);
    return { totalLots: tot, freeLots: free, pledgedLots: p, lentLots: l };
  }

  function parseSys09PledgeText(cardText, pillText) {
    const byCode = {};
    let totalAnnualInt = 0;

    if (pillText) {
      const m = String(pillText).match(/\$\s*([\d,]+(?:\.\d+)?)/);
      if (m) totalAnnualInt = parseFloat(m[1].replace(/,/g, '')) || 0;
    }

    const text = String(cardText || '');
    if (text) {
      const re = /\(([0-9A-Z]{4,6})\s*[-－]\s*(\d+(?:\.\d+)?)\s*張\)/gi;
      const hits = [];
      let m;
      while ((m = re.exec(text)) !== null) {
        hits.push({ code: normCode(m[1]), lots: parseFloat(m[2]) || 0, idx: m.index });
      }
      hits.forEach((h, i) => {
        const nextIdx = (i + 1 < hits.length) ? hits[i + 1].idx : text.length;
        const chunk = text.slice(h.idx, Math.min(text.length, nextIdx, h.idx + 380));
        const intMatch = chunk.match(/預估年息(?:\s*[\(（][^\)）]*[\)）])?\s*(?:約)?\s*\$?\s*([\d,]+(?:\.\d+)?)/);
        const annInt = intMatch ? (parseFloat(intMatch[1].replace(/,/g, '')) || 0) : 0;
        if (!byCode[h.code]) byCode[h.code] = { lots: 0, annualInt: 0 };
        byCode[h.code].lots += h.lots;
        byCode[h.code].annualInt += annInt;
      });
    }

    const entries = Object.values(byCode);
    const totalLots = entries.reduce((a, b) => a + b.lots, 0);
    const sumByCodeInt = entries.reduce((a, b) => a + b.annualInt, 0);

    if (totalAnnualInt > 0 && totalLots > 0 && sumByCodeInt < totalAnnualInt * 0.5) {
      Object.values(byCode).forEach(info => {
        info.annualInt = totalAnnualInt * (info.lots / totalLots);
      });
    } else if (totalAnnualInt <= 0 && sumByCodeInt > 0) {
      totalAnnualInt = sumByCodeInt;
    }

    return { byCode, totalAnnualInt };
  }

  function readSys09PledgeByCode() {
    if (typeof document === 'undefined') return { byCode: {}, totalAnnualInt: 0 };
    const pill = document.getElementById('kpiPledgeAnnualIntPill');
    const card = document.getElementById('kpiCardPledge');
    return parseSys09PledgeText(
      card ? (card.innerText || card.textContent || '') : '',
      pill ? (pill.textContent || '') : ''
    );
  }

  function parseMonthlyExpenseFromText(txt) {
    const s = String(txt || '');
    const m = s.match(/支\s*\$?\s*([\d,]+(?:\.\d+)?)/);
    if (!m) return 0;
    return parseFloat(m[1].replace(/,/g, '')) || 0;
  }

  function getSys08Source() {
    let src = (typeof global._lastSys08ForDivCal !== 'undefined' && global._lastSys08ForDivCal) ? global._lastSys08ForDivCal : null;
    if (!src && global.EtfFillGapMonitor && typeof global.EtfFillGapMonitor.getLastSys08 === 'function') {
      src = global.EtfFillGapMonitor.getLastSys08();
    }
    return src || null;
  }

  // 從 SYS_08 financeMetricsByYear 計算年度月均支出（與當月區分，並標註是否含質押息避免重複扣）
  function computeSys08MonthlyExpense(sys08) {
    const src = sys08 || getSys08Source();
    if (src && src.financeMetricsByYear) {
      const now = new Date();
      const targetYear = now.getFullYear();
      const fm = src.financeMetricsByYear[String(targetYear)];
      if (fm) {
        const includeInvest = src.includeInvestmentInExpense !== false;
        let annualSum = 0;
        let activeMonths = 0;
        let annualPledgeInExp = 0;
        for (let i = 0; i < 12; i++) {
          const living = Number(fm.monthlyExpense?.[i]) || 0;
          const pInt = Number(fm.pledgeInterest?.[i]) || 0;
          const loan = Number(fm.loanPayment?.[i]) || 0;
          const inv = includeInvest ? (Number(fm.monthlyInvestment?.[i]) || 0) : 0;
          const oth = Number(fm.otherExpense?.[i]) || 0;
          const mTotal = living + pInt + loan + inv + oth;
          if (mTotal > 0) {
            activeMonths++;
            annualSum += mTotal;
            annualPledgeInExp += pInt;
          }
        }
        if (activeMonths > 0 && annualSum > 0) {
          return {
            amount: annualSum / activeMonths,
            label: activeMonths === 12 ? '年均月支' : `${activeMonths}月均支`,
            includesPledgeInterest: annualPledgeInExp > 0
          };
        }
      }
    }
    return null;
  }

  function readSys04MonthlyExpense(sys08) {
    const s08Exp = computeSys08MonthlyExpense(sys08);
    if (s08Exp && s08Exp.amount > 0) return s08Exp;

    if (typeof document !== 'undefined') {
      const sub = document.getElementById('kpiDivCovSub');
      if (sub) {
        const txt = String(sub.textContent || '');
        const exp = parseMonthlyExpenseFromText(txt);
        if (exp > 0) {
          const mLabel = txt.match(/(\d{1,2}月)/);
          return { amount: exp, label: mLabel ? `${mLabel[1]}支` : '當月支', includesPledgeInterest: false };
        }
      }
    }
    const raw = readLs(SYS04_KEY, null);
    if (raw && typeof raw === 'object') {
      const exp = parseFloat(raw.monthlyExpense || raw.currentMonthExpense || 0) || 0;
      if (exp > 0) return { amount: exp, label: '當月支', includesPledgeInterest: false };
    }
    return { amount: 0, label: '', includesPledgeInterest: false };
  }

  async function readSys07Holdings() {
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
        if (!acc || !acc.symbols) return;
        Object.entries(acc.symbols).forEach(([rawCode, symObj]) => {
          if (!symObj) return;
          const code = normCode(rawCode);
          if (!code) return;
          let shares = 0, cost = 0;
          const trades = [...(symObj.trades || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
          trades.forEach(t => {
            const s = parseFloat(t.shares) || 0;
            const pr = parseFloat(t.price) || 0;
            const fee = parseFloat(t.fee) || 0;
            if (t.type === 'BUY' && s > 0) { shares += s; cost += s * pr + fee; }
            else if (s > 0 && shares > 0) {
              const avg = cost / shares;
              const sold = Math.min(shares, s);
              shares = Math.max(0, shares - sold);
              cost = Math.max(0, cost - avg * sold);
            }
          });
          if (shares > 0.0001) {
            if (!map[code]) map[code] = { code, name: symObj.name || '', shares: 0, grossCost: 0, currentPrice: 0 };
            map[code].shares += shares;
            map[code].grossCost += Math.max(0, cost);
            if (symObj.name && normCode(symObj.name) !== code) map[code].name = symObj.name;
            if (parseFloat(symObj.currentPrice) > 0) map[code].currentPrice = parseFloat(symObj.currentPrice);
          }
        });
      });
    }
    return map;
  }

  function inferFreq(code, rawFreq, payMonths) {
    const f = parseFloat(rawFreq);
    if (f > 0) return f;
    if (Array.isArray(payMonths) && payMonths.length > 0) return payMonths.length;
    if (Object.prototype.hasOwnProperty.call(DEFAULT_FREQ_MAP, code)) return DEFAULT_FREQ_MAP[code];
    return 4;
  }

  // 核心修正：優先讀 SYS_08 同年度 quarters[] 的 actualAmount（實際已領），
  // 僅在無實際資料時才退回預估值，避免「divAmt × 4」重複乘頻率膨脹！
  function buildSys08DivMap(sys08, targetYearOpt) {
    const out = {};
    const src = sys08 || getSys08Source();
    const targetYear = targetYearOpt || new Date().getFullYear();

    if (src && Array.isArray(src.targets)) {
      const capGainDefault = (src.capGainRatio ?? 20) / 100;
      const taxableDefault = (src.dividendTaxableRatio ?? 30) / 100;
      const taxRate = (src.healthTaxRate ?? 2.11) / 100;
      const threshold = src.healthTaxThreshold ?? 20000;
      const remFee = Math.max(0, Number(src.remittanceFee ?? 10) || 0);

      src.targets.forEach(t => {
        if (!t) return;
        const c = normCode(t.code || t.symbol);
        if (!c) return;
        const payMonths = (Array.isArray(t.payMonths) && t.payMonths.length > 0) ? t.payMonths.map(Number) : [];
        const freq = inferFreq(c, t.freq || t.frequency, payMonths);
        const years = Array.isArray(t.years) ? t.years : [];
        const yIdx = years.findIndex(y => Number(y && y.year) === targetYear);

        if (yIdx !== -1) {
          const customCap = t.customCapGainRatio !== undefined ? t.customCapGainRatio : t.capGainRatioOverride;
          const capGainRatio = (customCap !== null && customCap !== undefined && customCap !== '')
            ? (Number(customCap) || 0) / 100 : capGainDefault;
          const customTax = t.customTaxableRatio !== undefined ? t.customTaxableRatio : t.taxableRatioOverride;
          const taxableRatio = (customTax !== null && customTax !== undefined && customTax !== '')
            ? (Number(customTax) || 0) / 100 : taxableDefault;

          const periodsCount = payMonths.length > 0 ? payMonths.length : Math.max(1, freq);
          const estimates = years.map(yData => ((Number(yData?.incomeSmoothing) || 0) + ((Number(yData?.capitalGainSmoothing) || 0) * capGainRatio)) / periodsCount);
          const quarters = Array.isArray(years[yIdx].quarters) ? years[yIdx].quarters : [];
          const halfPeriod = Math.floor(quarters.length / 2);

          let actualTotal = 0;
          let actualCount = 0;
          let estFallbackTotal = 0;
          let estCount = 0;
          let maxSingleGross = 0;

          quarters.forEach((q, pIdx) => {
            if (!q) return;
            const act = Number(q.actualAmount) || 0;
            if (act > 0) {
              actualTotal += act;
              actualCount++;
              if (act > maxSingleGross) maxSingleGross = act;
            } else {
              let rate = 0;
              if (q.estPayoutExplicitZero === true && Number(q.estPayoutPerShare) === 0) {
                rate = 0;
              } else if (q.estPayoutPerShare !== '' && q.estPayoutPerShare !== null && q.estPayoutPerShare !== undefined && Number(q.estPayoutPerShare) > 0) {
                rate = Number(q.estPayoutPerShare);
              } else {
                const fb = pIdx < halfPeriod ? (yIdx > 0 ? (estimates[yIdx - 1] || 0) : 0) : (estimates[yIdx] || 0);
                rate = fb > 0 ? fb : (Number(q.perSharePayout) || 0);
              }
              const gross = (Number(q.shares) || 0) * rate;
              if (gross > 0) {
                const taxableAmt = gross * taxableRatio;
                const tax = taxableAmt >= threshold ? Math.round(taxableAmt * taxRate) : 0;
                const estNet = Math.max(0, Math.round(gross - tax - remFee));
                estFallbackTotal += estNet;
                estCount++;
                if (gross > maxSingleGross) maxSingleGross = gross;
              }
            }
          });

          if (actualTotal > 0 || estFallbackTotal > 0) {
            out[c] = {
              source: actualCount > 0 && estCount === 0 ? 'actual' : (actualCount > 0 ? 'mixed' : 'est'),
              actualTotal,
              actualCount,
              estCount,
              totalAnnualAmt: actualTotal + estFallbackTotal,
              maxSingleGross,
              freq,
              perShare: 0,
              annualPerShare: 0,
              pct54C: taxableRatio * 100,
              baseCost: 0,
              receivedPerShare: 0
            };
          }
        }
      });
    }

    // 從 EtfFillGapMonitor 補齊 baseCost / receivedPerShare（以及僅在 SYS_08 完全無該檔資料時才作預估備援）
    if (global.EtfFillGapMonitor && typeof global.EtfFillGapMonitor.getLatestItems === 'function') {
      global.EtfFillGapMonitor.getLatestItems().forEach(it => {
        const c = normCode(it && it.code);
        if (!c) return;
        const amt = parseFloat(it.divAmt != null ? it.divAmt : it.divAmount) || 0;
        const baseCost = parseFloat(it.baseCost) || 0;
        const recPerShare = parseFloat(it.receivedPerShare) || 0;
        if (!out[c]) {
          const freq = inferFreq(c, it.freq, it.payMonths);
          out[c] = {
            source: 'est_fallback',
            actualTotal: 0,
            actualCount: 0,
            estCount: amt > 0 ? freq : 0,
            totalAnnualAmt: 0,
            maxSingleGross: 0,
            freq,
            perShare: amt,
            annualPerShare: amt > 0 ? amt * freq : 0,
            pct54C: 0,
            baseCost,
            receivedPerShare: recPerShare
          };
        } else {
          if (baseCost > 0) out[c].baseCost = baseCost;
          if (recPerShare > 0) out[c].receivedPerShare = recPerShare;
        }
      });
    }
    return out;
  }

  async function refresh() {
    const heldMap = await readSys07Holdings();
    const { byCode: pledgeMap, totalAnnualInt } = readSys09PledgeByCode();
    const divMap = buildSys08DivMap();
    const lendMap = getLendingMap();
    const maCache = readLs(MA_CACHE_KEY, {});
    const closeCacheRaw = readLs('etf_rank_close_prices_v1', {});
    const closeCache = (closeCacheRaw && closeCacheRaw.prices) ? closeCacheRaw.prices : closeCacheRaw;
    const sys08Src = getSys08Source();
    const expInfo = readSys04MonthlyExpense(sys08Src);

    const rows = Object.values(heldMap).map(h => {
      const code = h.code;
      let name = (h.name && normCode(h.name) !== code) ? h.name : '';
      if (!name && COMMON_NAME_MAP[code]) name = COMMON_NAME_MAP[code];
      const cachedPrice = (maCache[code] && maCache[code].metrics && maCache[code].metrics.close) ||
                          (closeCache[code] && (closeCache[code].close || closeCache[code].price)) || 0;
      const price = parseFloat(cachedPrice) || h.currentPrice || (h.shares > 0 ? h.grossCost / h.shares : 0);
      const totalLots = h.shares / 1000;
      const mktVal = h.shares * price;
      const pInfo = pledgeMap[code] || { lots: 0, annualInt: 0 };
      const lLots = parseFloat(lendMap[code]) || 0;
      const alloc = computeAllocation(totalLots, pInfo.lots, lLots);

      const freeVal = alloc.freeLots * 1000 * price;
      const pledgeVal = alloc.pledgedLots * 1000 * price;
      const lentVal = alloc.lentLots * 1000 * price;

      const isNonDiv = NON_DIV_CODES.has(code);
      const dInfo = divMap[code] || null;
      const freq = (!isNonDiv && dInfo) ? (dInfo.freq || 0) : 0;
      const perShareDiv = (!isNonDiv && dInfo) ? (dInfo.perShare || 0) : 0;
      const useDirectAmt = !isNonDiv && dInfo && dInfo.totalAnnualAmt > 0;
      const annualDiv = useDirectAmt
        ? dInfo.totalAnnualAmt
        : ((!isNonDiv && dInfo && dInfo.annualPerShare > 0) ? (h.shares * dInfo.annualPerShare) : 0);
      const singlePayoutEst = useDirectAmt ? (dInfo.maxSingleGross || 0) : (perShareDiv * h.shares);
      const tax54C = (!isNonDiv && dInfo && dInfo.pct54C > 0) ? dInfo.pct54C : 0;
      const nhisWarn = !isNonDiv && singlePayoutEst >= 20000;
      let divSourceLabel = '配息試算';
      if (isNonDiv) divSourceLabel = '免配息稅';
      else if (dInfo && dInfo.source === 'actual') divSourceLabel = `實領 ${dInfo.actualCount} 期`;
      else if (dInfo && dInfo.source === 'mixed') divSourceLabel = `實${dInfo.actualCount}+估${dInfo.estCount}期`;
      else if (dInfo && dInfo.source === 'est') divSourceLabel = `預估 ${dInfo.estCount} 期`;
      else if (dInfo && dInfo.source === 'est_fallback' && annualDiv > 0) divSourceLabel = `未入SYS_08·估 $${perShareDiv.toFixed(2)}×${freq}`;

      const totalCost = h.grossCost > 0 ? h.grossCost : ((dInfo && dInfo.baseCost > 0) ? dInfo.baseCost * h.shares : 0);
      const receivedDiv = (dInfo && dInfo.receivedPerShare > 0) ? (dInfo.receivedPerShare * h.shares) : 0;
      const totalReturnPnl = totalCost > 0 ? ((mktVal + receivedDiv) - totalCost) : 0;
      const totalReturnPct = totalCost > 0 ? (totalReturnPnl / totalCost) * 100 : 0;
      const paybackPct = totalCost > 0 ? (receivedDiv / totalCost) * 100 : 0;

      return {
        code, name, price, shares: h.shares,
        mktVal, freeVal, pledgeVal, lentVal, alloc,
        pledgeAnnualInt: pInfo.annualInt,
        isNonDiv, freq, perShareDiv, singlePayoutEst,
        annualDiv, tax54C, nhisWarn, divSourceLabel,
        totalCost, receivedDiv, totalReturnPnl, totalReturnPct, paybackPct
      };
    });

    state.rows = rows;
    state.totalAnnualInt = totalAnnualInt;
    state.monthlyExpense = expInfo.amount;
    state.monthlyExpenseLabel = expInfo.label;
    state.expIncludesPledgeInt = !!expInfo.includesPledgeInterest;
    render();
  }

  function render() {
    ensureStyles();
    const mount = document.getElementById('kpiEtfAllocBody');
    const badge = document.getElementById('etfAllocTabBadge');
    if (badge) {
      badge.textContent = state.rows.length > 0 ? `${state.rows.length} 檔` : '去向';
    }
    if (!mount) return;

    const totalMkt = state.rows.reduce((a, b) => a + b.mktVal, 0);
    const totalFreeVal = state.rows.reduce((a, b) => a + b.freeVal, 0);
    const totalPledgeVal = state.rows.reduce((a, b) => a + b.pledgeVal, 0);
    const totalLentVal = state.rows.reduce((a, b) => a + b.lentVal, 0);

    const totalLotsAll = state.rows.reduce((a, b) => a + b.alloc.totalLots, 0);
    const freeLotsAll = state.rows.reduce((a, b) => a + b.alloc.freeLots, 0);
    const pledgeLotsAll = state.rows.reduce((a, b) => a + b.alloc.pledgedLots, 0);
    const lentLotsAll = state.rows.reduce((a, b) => a + b.alloc.lentLots, 0);

    const totalDiv = state.rows.reduce((a, b) => a + b.annualDiv, 0);
    const totalInt = state.totalAnnualInt || state.rows.reduce((a, b) => a + b.pledgeAnnualInt, 0);
    const netAnnualDiv = totalDiv - totalInt;
    const netMonthlyDiv = netAnnualDiv / 12;
    const covRatio = totalInt > 0 ? (totalDiv / totalInt) : 0;

    const totalCostAll = state.rows.reduce((a, b) => a + b.totalCost, 0);
    const totalRecAll = state.rows.reduce((a, b) => a + b.receivedDiv, 0);
    const totalPaybackPct = totalCostAll > 0 ? (totalRecAll / totalCostAll) * 100 : 0;

    const expAmt = state.monthlyExpense || 0;
    const grossMonthlyDiv = totalDiv / 12;
    const expCovPct = expAmt > 0 ? ((state.expIncludesPledgeInt ? grossMonthlyDiv : netMonthlyDiv) / expAmt) * 100 : 0;
    const covMonthlyNumerator = state.expIncludesPledgeInt ? grossMonthlyDiv : netMonthlyDiv;
    const anyNhisWarn = state.rows.some(r => r.nhisWarn);

    const sortedByMkt = [...state.rows].sort((a, b) => b.mktVal - a.mktVal);
    const top1 = sortedByMkt[0];
    const top1Pct = (top1 && totalMkt > 0) ? (top1.mktVal / totalMkt) * 100 : 0;

    const freeValPct = totalMkt > 0 ? (totalFreeVal / totalMkt) * 100 : 0;
    const pledgeValPct = totalMkt > 0 ? (totalPledgeVal / totalMkt) * 100 : 0;
    const lentValPct = totalMkt > 0 ? (totalLentVal / totalMkt) * 100 : 0;

    const pledgedCnt = state.rows.filter(r => r.alloc.pledgedLots > 0).length;
    const freeOnlyCnt = state.rows.filter(r => r.alloc.pledgedLots === 0 && r.alloc.lentLots === 0).length;
    const lentCnt = state.rows.filter(r => r.alloc.lentLots > 0).length;

    let visible = state.rows.filter(r => {
      if (state.filter === 'pledged') return r.alloc.pledgedLots > 0;
      if (state.filter === 'free') return r.alloc.pledgedLots === 0 && r.alloc.lentLots === 0;
      if (state.filter === 'lent') return r.alloc.lentLots > 0;
      return true;
    });
    if (state.sort === 'weight_desc') visible.sort((a, b) => b.mktVal - a.mktVal);
    else if (state.sort === 'pledge_desc') visible.sort((a, b) => b.alloc.pledgedLots - a.alloc.pledgedLots);
    else if (state.sort === 'div_desc') visible.sort((a, b) => b.annualDiv - a.annualDiv);
    else if (state.sort === 'payback_desc') visible.sort((a, b) => b.paybackPct - a.paybackPct);
    else visible.sort((a, b) => a.code.localeCompare(b.code));

    const rowsHtml = visible.length === 0
      ? `<div style="padding:20px;text-align:center;color:#64748b;font-size:12px;">目前篩選條件下無符合持股。</div>`
      : visible.map((r, idx) => {
          const wt = totalMkt > 0 ? (r.mktVal / totalMkt) * 100 : 0;
          const tot = Math.max(0.0001, r.alloc.totalLots);
          const fW = (r.alloc.freeLots / tot) * 100;
          const pW = (r.alloc.pledgedLots / tot) * 100;
          const lW = (r.alloc.lentLots / tot) * 100;
          const netCf = r.annualDiv - r.pledgeAnnualInt;
          const rowCov = r.pledgeAnnualInt > 0 ? (r.annualDiv / r.pledgeAnnualInt) : 0;

          let statusHtml = '';
          if (r.isNonDiv) {
            statusHtml = `<span class="al-pill al-p-nodv">累積型不配息</span>`;
          } else if (r.alloc.pledgedLots <= 0) {
            statusHtml = `<span class="al-pill al-p-free">純現股無負擔</span>`;
          } else if (r.annualDiv > 0 && r.pledgeAnnualInt > 0 && r.annualDiv >= r.pledgeAnnualInt) {
            statusHtml = `<span class="al-pill al-p-ok">息可抵債 ${rowCov.toFixed(1)}x</span>`;
          } else if (r.pledgeAnnualInt > 0 && r.annualDiv > 0 && r.annualDiv < r.pledgeAnnualInt) {
            statusHtml = `<span class="al-pill al-p-warn">息不抵債 ${rowCov.toFixed(1)}x</span>`;
          } else {
            statusHtml = `<span class="al-pill al-p-nodv">質押擔保中</span>`;
          }

          const rightNote = r.isNonDiv
            ? '免配息稅'
            : `${r.divSourceLabel}${r.nhisWarn ? ' · 留意2.11%' : ''}`;

          return `
            <div class="al-row">
              <div class="al-row-main">
                <div class="al-col">
                  <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                    <span class="al-rank">${idx + 1}</span>
                    <span class="mono" style="font-size:13.5px;font-weight:800;color:#1e293b;">${escHtml(r.code)}</span>
                    ${r.name ? `<span style="font-size:11.5px;color:#475569;font-weight:600;">${escHtml(r.name)}</span>` : ''}
                  </div>
                  <div class="mono" style="font-size:12px;font-weight:700;color:#1e293b;">
                    $${fmtWan(r.mktVal)} <span style="font-size:10.5px;color:#64748b;">(${wt.toFixed(1)}%)</span>
                  </div>
                  <div class="mono" style="font-size:10.5px;color:#64748b;">
                    共 ${r.alloc.totalLots.toFixed(r.alloc.totalLots % 1 === 0 ? 0 : 1)} 張 · 現價 $${r.price.toFixed(2)}
                  </div>
                  ${r.totalCost > 0 ? `
                    <div class="mono" style="font-size:10px;color:#475569;">
                      含息損益 <strong style="color:${r.totalReturnPnl >= 0 ? '#2f5d43' : '#7f3f30'};">${fmtSignedWan(r.totalReturnPnl)} (${r.totalReturnPct >= 0 ? '+' : ''}${r.totalReturnPct.toFixed(1)}%)</strong>
                    </div>
                  ` : ''}
                </div>

                <div class="al-col">
                  <div class="al-stack-bar" title="柔霧綠：自由可動用｜柔霧暖橘：質押鎖定｜柔霧藍灰：借券出借">
                    <div class="al-seg-free" style="width:${fW.toFixed(1)}%;"></div>
                    <div class="al-seg-pledge" style="width:${pW.toFixed(1)}%;"></div>
                    <div class="al-seg-lent" style="width:${lW.toFixed(1)}%;"></div>
                  </div>
                  <div class="mono" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;font-size:10.5px;color:#475569;">
                    <span>
                      <span class="al-dot is-free"></span><strong style="color:#2f5d43;">自由 ${r.alloc.freeLots.toFixed(0)}張 ($${fmtWan(r.freeVal)})</strong> ｜
                      <span class="al-dot is-pledge"></span><strong style="color:#7f4b38;">質押 ${r.alloc.pledgedLots.toFixed(0)}張 ($${fmtWan(r.pledgeVal)})</strong>
                      ${r.alloc.lentLots > 0 ? ` ｜ <span class="al-dot is-lent"></span><strong style="color:#3e5770;">借券 ${r.alloc.lentLots.toFixed(0)}張 ($${fmtWan(r.lentVal)})</strong>` : ''}
                    </span>
                    <label style="display:inline-flex;align-items:center;gap:4px;font-size:10px;color:#3e5770;font-weight:700;">
                      記借券
                      <input type="number" min="0" step="1" max="${Math.max(0, Math.floor(r.alloc.totalLots - r.alloc.pledgedLots))}" value="${r.alloc.lentLots > 0 ? r.alloc.lentLots : ''}" placeholder="0" class="al-lend-inp" onchange="window.EtfAllocationHub.updateLending('${escHtml(r.code)}', this.value)">
                      張
                    </label>
                  </div>
                  ${r.receivedDiv > 0 ? `
                    <div class="mono" style="font-size:10px;color:#64748b;">
                      已領股息 <strong style="color:#3e5770;">$${fmtWan(r.receivedDiv)}</strong> ｜ 回本進度 <strong style="color:#334155;">${r.paybackPct.toFixed(1)}%</strong>（投入 $${fmtWan(r.totalCost)}）
                    </div>
                  ` : ''}
                </div>

                <div class="al-col" style="gap:4px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;flex-wrap:wrap;">
                    ${statusHtml}
                    <span class="mono" style="font-size:9.5px;color:${r.nhisWarn ? '#7f4b38' : '#64748b'};font-weight:${r.nhisWarn ? '700' : '500'};">${rightNote}</span>
                  </div>
                  <div class="mono" style="font-size:10.5px;color:#334155;display:flex;justify-content:space-between;gap:8px;">
                    <span>年股息 <strong>$${fmtWan(r.annualDiv)}</strong></span>
                    <span>質押息 <strong style="color:#7f4b38;">$${fmtWan(r.pledgeAnnualInt)}</strong></span>
                  </div>
                  <div class="mono" style="font-size:10.5px;color:${netCf >= 0 ? '#2f5d43' : '#7f3f30'};font-weight:700;">
                    年度淨息：${fmtSignedWan(netCf)}${netCf > 0 ? `（約 $${Math.round(netCf / 12).toLocaleString()}/月）` : ''}
                  </div>
                </div>
              </div>
            </div>`;
        }).join('');

    mount.innerHTML = `
      <div class="al-top-grid">
        <div class="al-kpi-card">
          <div class="al-kpi-title">💰 總資產與自由彈藥（${state.rows.length} 檔）</div>
          <div class="mono" style="font-size:17px;font-weight:800;color:#1e293b;">$${fmtWan(totalMkt)}</div>
          <div class="mono" style="font-size:10.5px;color:#475569;display:flex;flex-direction:column;gap:2px;">
            <span style="color:#2f5d43;font-weight:700;">可動用 ${fmtWan(totalFreeVal)} (${freeValPct.toFixed(0)}%)</span>
            <span style="color:#7f4b38;font-weight:700;">質押鎖定 ${fmtWan(totalPledgeVal)} (${pledgeValPct.toFixed(0)}%)</span>
          </div>
          <div class="mono" style="font-size:10px;color:#64748b;">
            最大持股：<strong>${top1 ? `${escHtml(top1.code)} (${top1Pct.toFixed(1)}%)` : '--'}</strong>
            ${totalRecAll > 0 ? ` ｜ 整體回本 <strong>${totalPaybackPct.toFixed(1)}%</strong>` : ''}
          </div>
        </div>

        <div class="al-kpi-card">
          <div class="al-kpi-title">📦 持股去向總比例（共 ${totalLotsAll.toFixed(0)} 張）</div>
          <div class="al-stack-bar">
            <div class="al-seg-free" style="width:${freeValPct.toFixed(1)}%;"></div>
            <div class="al-seg-pledge" style="width:${pledgeValPct.toFixed(1)}%;"></div>
            <div class="al-seg-lent" style="width:${lentValPct.toFixed(1)}%;"></div>
          </div>
          <div class="mono" style="font-size:10.5px;color:#475569;display:flex;flex-wrap:wrap;gap:8px;">
            <span><span class="al-dot is-free"></span><strong style="color:#2f5d43;">自由 ${freeLotsAll.toFixed(0)}張</strong> ($${fmtWan(totalFreeVal)})</span>
            <span><span class="al-dot is-pledge"></span><strong style="color:#7f4b38;">質押 ${pledgeLotsAll.toFixed(0)}張</strong> ($${fmtWan(totalPledgeVal)})</span>
            <span><span class="al-dot is-lent"></span><strong style="color:#3e5770;">借券 ${lentLotsAll.toFixed(0)}張</strong>${totalLentVal > 0 ? ` ($${fmtWan(totalLentVal)})` : ''}</span>
          </div>
          <div style="font-size:10px;color:#64748b;">質押與借券股息皆照領；比例條依市值權重顯示</div>
        </div>

        <div class="al-kpi-card">
          <div class="al-kpi-title">🌊 淨股息現金流 &amp; 支出覆蓋（SYS_08−09 ÷ SYS_04）</div>
          <div class="mono" style="font-size:11.5px;font-weight:800;color:#1e293b;white-space:nowrap;">
            年息 $${fmtWan(totalDiv)} − 質押 $${fmtWan(totalInt)} ＝ <span style="color:${netAnnualDiv >= 0 ? '#2f5d43' : '#7f3f30'};">${fmtSignedWan(netAnnualDiv)}</span>
          </div>
          <div class="al-cov-row mono">
            <span>
              覆蓋 <strong style="color:${covRatio >= 1 ? '#2f5d43' : '#7f3f30'};">${totalInt > 0 ? `${covRatio.toFixed(2)}x` : '無負債'}</strong>
              ${expAmt > 0 ? ` · ${state.expIncludesPledgeInt ? '月息' : '月淨'} <strong>$${Math.round(covMonthlyNumerator).toLocaleString()}</strong> ÷ ${escHtml(state.monthlyExpenseLabel)} <strong>$${Math.round(expAmt).toLocaleString()}</strong>` : ''}
            </span>
            ${expAmt > 0 ? `<span class="al-cov-pct ${expCovPct >= 50 ? '' : 'is-mid'}">${expCovPct.toFixed(0)}%</span>` : ''}
          </div>
          ${expAmt > 0 ? `<div class="al-cov-bar"><div class="al-cov-fill" style="width:${Math.max(0, Math.min(100, expCovPct)).toFixed(1)}%;"></div></div>` : ''}
          ${anyNhisWarn ? `<div style="font-size:9.5px;color:#64748b;">註：單期估逾 $2 萬時，視 54C 與稅況留意二代健保 2.11%（非必然扣除）。</div>` : ''}
        </div>
      </div>

      <div class="al-subbar">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
          <button type="button" class="al-f-btn ${state.filter === 'all' ? 'active' : ''}" onclick="window.EtfAllocationHub.setFilter('all')">全部 (${state.rows.length})</button>
          <button type="button" class="al-f-btn ${state.filter === 'pledged' ? 'active' : ''}" onclick="window.EtfAllocationHub.setFilter('pledged')">質押中 (${pledgedCnt})</button>
          <button type="button" class="al-f-btn ${state.filter === 'free' ? 'active' : ''}" onclick="window.EtfAllocationHub.setFilter('free')">純自由現股 (${freeOnlyCnt})</button>
          <button type="button" class="al-f-btn ${state.filter === 'lent' ? 'active' : ''}" onclick="window.EtfAllocationHub.setFilter('lent')">借券中 (${lentCnt})</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
          <select class="al-select" onchange="window.EtfAllocationHub.setSort(this.value)">
            <option value="weight_desc" ${state.sort === 'weight_desc' ? 'selected' : ''}>市值比重 高→低</option>
            <option value="pledge_desc" ${state.sort === 'pledge_desc' ? 'selected' : ''}>質押張數 高→低</option>
            <option value="div_desc" ${state.sort === 'div_desc' ? 'selected' : ''}>年股息貢獻 高→低</option>
            <option value="payback_desc" ${state.sort === 'payback_desc' ? 'selected' : ''}>回本進度 高→低</option>
            <option value="code_asc" ${state.sort === 'code_asc' ? 'selected' : ''}>標的代號</option>
          </select>
          <button type="button" class="al-refresh-btn" onclick="window.EtfAllocationHub.refresh()">🔄 重新整理</button>
        </div>
      </div>

      <div class="al-list">${rowsHtml}</div>
      <div style="margin-top:8px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:10.5px;color:#64748b;padding:0 2px;">
        <span>資料來源：唯讀整合 SYS_07 持股與含息成本、SYS_08 配息預估、SYS_09 質押年息、SYS_04 當月支出（不動任何既有系統資料）</span>
        <span>借券張數僅存於本機瀏覽器，預設為 0</span>
      </div>`;
  }

  let _loaded = false;
  async function ensureLoaded() {
    if (_loaded && state.rows.length > 0) {
      render();
      return;
    }
    _loaded = true;
    await refresh();
  }

  const EtfAllocationHub = {
    computeAllocation,
    parseSys09PledgeText,
    parseMonthlyExpenseFromText,
    buildSys08DivMap,
    computeSys08MonthlyExpense,
    ensureLoaded,
    refresh,
    render,
    setFilter(f) { state.filter = f; render(); },
    setSort(s) { state.sort = s; render(); },
    updateLending(code, val) {
      setLendingLots(code, val);
      refresh();
    }
  };

  global.EtfAllocationHub = EtfAllocationHub;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EtfAllocationHub;
  }
})(typeof window !== 'undefined' ? window : globalThis);