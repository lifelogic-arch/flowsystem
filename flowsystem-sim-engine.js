/**
 * FlowSystem Time Machine Simulation Engine (v1.0 - Phase 1)
 * Pure offline JavaScript engine for multi-year (5-30 yr) full-suite simulation
 * across SYS_01 - SYS_15, with native Web Crypto AES-GCM-256 backup import/export.
 */
(function (global) {
  'use strict';

  const MODULE_STORAGE_KEYS = {
    sys01_data: 'lifestyle_v4_data',
    sys01_meta: 'lifestyle_v4_meta',
    sys01_map: 'financial_map_data_v9',
    sys01_catalog: 'CATALOG_MAP_V1_0_DATA',
    sys01_catalog_ext: 'CATALOG_MAP_V1_0_EXT_DATA',
    sys01_goals: 'GOAL_SETTING_MAP_V1_0_DATA',
    sys02: 'labor_oldage_pension_calc_data_v2_0',
    sys03: 'labor_pension_calc_data_v2_0',
    sys04: 'cashflow_system_v4_2_catstats',
    sys05: 'TAX_ESTIMATE_SYSTEM_DATA_V2',
    sys06: 'cashflow_calculator_data_v2',
    sys06_compound: 'COMPOUND_CALCULATOR_FINANCIAL_SYSTEM_V4',
    sys06_amort: 'amortization_calc_data_v3',
    sys07: 'ETF_PORTFOLIO_MULTI_ACCOUNT_DATA_V2',
    sys07_ui: 'ETF_PORTFOLIO_UI_COLLAPSED_STATE_V2',
    sys07_flow_list: 'etf_eval_list_v4',
    sys07_flow_ym: 'etf_eval_ym_v4',
    sys07_flow_config: 'etf_eval_config_v4',
    sys07_scale_data: 'etf_records_app_v4',
    sys07_scale_ui: 'etf_scale_ui_state_v4',
    sys07_scale_splits: 'etf_scale_custom_splits_v5',
    sys07_scale_ignored_splits: 'etf_scale_ignored_splits_v1',
    sys07_rank_theme: 'etf_rank_pf_theme_v2',
    sys07_watchlist: 'etf_portfolio_watchlist_v1',
    sys08: 'ETF_DISTRIBUTION_CALCULATOR_DATA_V8',
    sys09: 'pledge_calculator_state_v8',
    sys10: 'annual_asset_data_fmt_v5',
    sys10_cfg: 'annual_asset_cfg_fmt_v5',
    sys10_collapsed: 'annual_asset_collapsed_fmt_v5',
    sys11_gantt_data: 'FINANCIAL_GANTT_DATA_V1',
    sys11_gantt_cfg: 'FINANCIAL_GANTT_CONFIG_V1',
    sys12_asset_alloc: 'ASSET_ALLOCATION_DATA_V2',
    sys12_scenarios: 'ASSET_ALLOCATION_SCENARIOS_V1',
    sys13_goals_tracker: 'annual_goals_app_db_v3',
    sys13_dark_mode: 'annual_goals_dark_mode',
    sys14_real_estate: 'REAL_ESTATE_PORTFOLIO_DATA_V1',
    sys14_ui: 'REAL_ESTATE_UI_STATE_V1',
    sys15_insurance: 'INSURANCE_PORTFOLIO_DATA_V1',
    sys15_ui: 'INSURANCE_UI_STATE_V1',
    shared_gas_proxy_url: 'LIFESTYLE_SHARED_GAS_PROXY_URL_V1'
  };

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function u8ToB64(u8) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function b64ToU8(b64) {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  async function deriveKey(password, saltU8) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw', enc.encode(String(password)), { name: 'PBKDF2' }, false, ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltU8, iterations: 100000, hash: 'SHA-256' },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptBackupObject(plainObj, password) {
    const dataU8 = new TextEncoder().encode(JSON.stringify(plainObj));
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt);
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, dataU8);
    return {
      brand: 'Personal LifeStyle',
      architectureVersion: 'SYS_01-15_FullSuite',
      isEncrypted: true,
      algo: 'AES-GCM-256',
      salt: u8ToB64(salt),
      iv: u8ToB64(iv),
      ciphertext: u8ToB64(new Uint8Array(cipherBuf))
    };
  }

  async function decryptBackupObject(encObj, password) {
    if (!encObj || !encObj.isEncrypted) return encObj;
    const salt = b64ToU8(encObj.salt);
    const iv = b64ToU8(encObj.iv);
    const ct = b64ToU8(encObj.ciphertext);
    const key = await deriveKey(password, salt);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  async function readSingleKey(storageKey) {
    // 1. 優先讀取 FlowSystem 原生 storage-core.js 匯出的 window.AppStorage（IndexedDB 專屬實例）
    try {
      if (global.AppStorage && typeof global.AppStorage.getItem === 'function') {
        const val = await global.AppStorage.getItem(storageKey);
        if (val !== null && val !== undefined) return typeof val === 'string' ? tryParse(val) : val;
      }
    } catch (_) {}
    // 2. 相容備援：FlowStorage / 預設 localforage
    try {
      if (global.FlowStorage && typeof global.FlowStorage.getItem === 'function') {
        const val = await global.FlowStorage.getItem(storageKey);
        if (val !== null && val !== undefined) return typeof val === 'string' ? tryParse(val) : val;
      }
    } catch (_) {}
    try {
      if (global.localforage && typeof global.localforage.getItem === 'function') {
        const val = await global.localforage.getItem(storageKey);
        if (val !== null && val !== undefined) return typeof val === 'string' ? tryParse(val) : val;
      }
    } catch (_) {}
    // 3. 最後回退 localStorage
    try {
      const raw = global.localStorage ? global.localStorage.getItem(storageKey) : null;
      if (raw !== null && raw !== undefined) return tryParse(raw);
    } catch (_) {}
    return null;
  }

  function tryParse(str) {
    if (typeof str !== 'string') return str;
    try { return JSON.parse(str); } catch (_) { return str; }
  }

  async function loadLiveSnapshot() {
    const modules = {};
    let loadedCount = 0;
    await Promise.all(
      Object.entries(MODULE_STORAGE_KEYS).map(async ([modKey, storageKey]) => {
        const val = await readSingleKey(storageKey);
        modules[modKey] = val;
        if (val !== null && val !== undefined) loadedCount++;
      })
    );

    // 若單獨開啟頁面時即時鍵尚未載入，嘗試從當前啟用身分快照回填
    let profileName = null;
    try {
      const meta = await readSingleKey('LIFESTYLE_PROFILES_META_V1');
      if (meta && meta.currentProfileId && Array.isArray(meta.profiles)) {
        const cur = meta.profiles.find(p => p.id === meta.currentProfileId);
        if (cur && cur.name) profileName = cur.name.replace(/(_臨時匯入|_匯入)+$/g, '').trim();
        if (loadedCount === 0) {
          const snap = await readSingleKey('LIFESTYLE_PROFILE_DATA_' + meta.currentProfileId);
          if (snap && typeof snap === 'object') {
            for (const modKey of Object.keys(MODULE_STORAGE_KEYS)) {
              if (snap[modKey] !== null && snap[modKey] !== undefined) {
                modules[modKey] = snap[modKey];
                loadedCount++;
              }
            }
          }
        }
      }
    } catch (_) {}

    const clientName = profileName || (modules.sys01_meta && modules.sys01_meta.clientName) || '使用者';
    return {
      loadedCount,
      snapshot: {
        brand: 'Personal LifeStyle',
        architectureVersion: 'SYS_01-15_FullSuite',
        exportDate: new Date().toISOString(),
        clientName,
        profileSettings: {},
        themeSettings: {},
        customStickers: [],
        modules
      }
    };
  }

  function sumDetails(dd, key) {
    const arr = dd && dd[key];
    if (!Array.isArray(arr)) return 0;
    return arr.reduce((acc, x) => acc + (Number(x && x.amount) || 0), 0);
  }

  function computeSys04EndingCash(s4) {
    if (!s4 || !s4.detailsData) return 0;
    const dd = s4.detailsData;
    const incCats = ['Cat1', 'Cat2', 'Cat12', 'Cat16', 'Cat17', 'Cat18'];
    const expCats = ['Cat3', 'Cat4', 'Cat5', 'Cat6', 'Cat7', 'Cat8', 'Cat9', 'Cat11', 'Cat13', 'Cat14', 'Cat15'];
    let cash = Number(s4.initialCash || 0);
    for (let mo = 0; mo < 12; mo++) {
      let inc = 0, exp = 0;
      for (const c of incCats) inc += sumDetails(dd, `Y1_M${mo}_${c}`);
      for (const c of expCats) exp += sumDetails(dd, `Y1_M${mo}_${c}`);
      cash += (inc - exp);
    }
    return Math.round(cash);
  }

  function extractBaselineSummary(snapshot) {
    const m = (snapshot && snapshot.modules) || {};
    const s4 = m.sys04 || {};
    const s7 = m.sys07 || {};
    const s9 = m.sys09 || {};
    const s10 = Array.isArray(m.sys10) ? m.sys10 : [];
    const s10Cfg = m.sys10_cfg || {};
    const s3 = m.sys03 || {};

    const startYear = Number(s10Cfg.startYear || s4.startYear || 2026);
    const startAge = Number(s10Cfg.startAge || 48);

    const accounts = s7.accounts || {};
    const accKey = Object.keys(accounts)[0];
    const acc = accKey ? accounts[accKey] : null;
    const symbols = (acc && acc.symbols) || {};

    let stockMarketVal = 0;
    const holdings = {};
    for (const [sym, sd] of Object.entries(symbols)) {
      const trades = Array.isArray(sd.trades) ? sd.trades : [];
      const sh = trades.reduce((a, t) => a + (Number(t.shares) || 0) * ((String(t.type || 'BUY').toUpperCase() === 'SELL') ? -1 : 1), 0);
      const px = Number(sd.currentPrice || 0);
      holdings[sym] = { shares: Math.round(sh), price: px, value: Math.round(sh * px) };
      stockMarketVal += Math.round(sh * px);
    }

    const cashComputed = computeSys04EndingCash(s4);
    const cash = cashComputed > 0 ? cashComputed : Number((s10[0] && s10[0].cash) || (acc && acc.availableCash) || 638634);
    const loan90 = Math.round(sumDetails(s4.detailsData || {}, 'Y1_M11_AssetLoan')) || Number((s10[0] && s10[0].debt1) || 0);
    const pledges = Array.isArray(s9.pledges) ? s9.pledges : [];
    const pledgeTotal = pledges.reduce((a, p) => a + Math.max(0, Math.round((Number(p.borrow) || 0) - (Number(p.repay) || 0))), 0);
    const laborPension = Number(s3.principalM3 || 1210286);
    const livingBase = Number((s10[0] && s10[0].livingExpense) || 482000);

    return {
      clientName: snapshot.clientName || '使用者',
      startYear,
      startAge,
      stockMarketVal,
      cash,
      loan90,
      pledgeTotal,
      pledgeCount: pledges.length,
      totalAsset: stockMarketVal + cash,
      totalDebt: loan90 + pledgeTotal,
      netAsset: stockMarketVal + cash - loan90 - pledgeTotal,
      laborPension,
      livingBase,
      holdings
    };
  }

  function calibrateReturns(rawList, targetCagr) {
    let prod = 1.0;
    for (const r of rawList) prod *= (1.0 + r);
    const targetProd = Math.pow(1.0 + targetCagr, rawList.length);
    const scale = Math.pow(targetProd / prod, 1.0 / rawList.length);
    return rawList.map(r => (1.0 + r) * scale - 1.0);
  }

  function buildRawCycle(n, mode, crashY1Offset, crashY2Offset, crashDepthPct) {
    const arr = [];
    const depth = Math.abs(crashDepthPct || 16) / 100.0;
    if (mode === 'smooth') {
      for (let i = 0; i < n; i++) arr.push(0.05);
      return arr;
    }
    if (mode === 'stress') {
      for (let i = 0; i < n; i++) {
        if (i === crashY1Offset || i === crashY1Offset + 1) arr.push(-depth);
        else if (i === crashY2Offset) arr.push(-depth * 0.9);
        else if (i === crashY1Offset + 2 || i === crashY2Offset + 1) arr.push(0.20);
        else arr.push(0.06);
      }
      return arr;
    }
    // Realistic cycle (default)
    for (let i = 0; i < n; i++) {
      if (i === crashY1Offset) arr.push(-depth);
      else if (i === crashY1Offset + 1) arr.push(depth * 1.45);
      else if (i === crashY2Offset) arr.push(-depth * 1.05);
      else if (i === crashY2Offset + 1) arr.push(depth * 1.50);
      else if (i % 4 === 0) arr.push(0.11);
      else if (i % 4 === 1) arr.push(0.06);
      else if (i % 4 === 2) arr.push(0.09);
      else arr.push(0.03);
    }
    return arr;
  }

  function getDefaultConfig() {
    return {
      scenarioName: '現金恆正護欄版',
      horizonYears: 12,
      returnSource: 'sys12',        // 'sys12' | 'sys10' | 'custom'
      customDivPriceRet: 1.0,       // %
      customDivYield: 9.0,          // %
      customCapRet: 8.0,            // %
      volatilityMode: 'realistic',  // 'smooth' | 'realistic' | 'stress'
      crashYear1: 2029,
      crashYear2: 2034,
      crashDepthPct: 16,            // % for cap ETF (~70% of this for high-div)
      cashMode: 'guardrail',        // 'raw' | 'guardrail'
      safeCashBuffer: 550000,
      dcaHalfThreshold: 220000,
      dcaPauseThreshold: 140000,
      loan90Mode: 'twostage',       // 'oneshot' | 'twostage' | 'annual_quota'
      pledgeRepayOrder: 'proportional', // 'proportional' | 'smallest' | 'interest_only'
      annualDebtRepay: 200000,      // 總負債每年本金攤還金額（元），信貸優先、餘額攤還質押
      debtRepayMode: 'guardrail',   // 'guardrail' (依護欄彈性攤還) | 'fixed' (每年固定強制攤還)
      annualPledgeCap: 200000,
      laborInsYear: 2029,
      laborInsAmount: 1840000,
      laborInsPledgeAmt: 800000,    // Out of 1,840,000, how much goes to pledge repayment
      annualDca: 330000,
      continueDcaAfter10Yr: true,
      rebalanceSellDiv: false,
      laborPensionAge: 60,
      laborPensionMode: 'lumpsum_invest', // 'lumpsum_invest' | 'lumpsum_cash' | 'keep'
      activeIncomeAnnual: 0,
      inflationRate: 2.0,
      dependents: 1,
      taxable54cRatio: 20,
      backfillSys15: true
    };
  }

  function runSimulation(baseSnapshot, userConfig) {
    const cfg = Object.assign(getDefaultConfig(), userConfig || {});
    const sim = deepClone(baseSnapshot);
    const m = sim.modules;

    const baseInfo = extractBaselineSummary(baseSnapshot);
    const startYear = baseInfo.startYear;
    const startAge = baseInfo.startAge;
    const N = Math.max(5, Math.min(30, parseInt(cfg.horizonYears, 10) || 12));
    const YEARS = Array.from({ length: N }, (_, i) => startYear + 1 + i);

    const accKey = Object.keys((m.sys07 && m.sys07.accounts) || {})[0];
    if (!accKey) throw new Error('備份檔或本機資料中找不到 SYS_07 投資帳戶資料。');
    const acc = m.sys07.accounts[accKey];
    const symbolsObj = acc.symbols || {};

    // Determine target CAGRs per symbol
    const divPriceTarget = cfg.returnSource === 'custom' ? (cfg.customDivPriceRet / 100) : 0.01;
    const divYieldTarget = cfg.returnSource === 'sys10' ? 0.098 : (cfg.returnSource === 'custom' ? (cfg.customDivYield / 100) : 0.09);
    const capTarget9816 = cfg.returnSource === 'sys10' ? 0.08 : (cfg.returnSource === 'custom' ? (cfg.customCapRet / 100) : 0.09);
    const capTarget9826 = cfg.returnSource === 'sys10' ? 0.08 : (cfg.returnSource === 'custom' ? (cfg.customCapRet / 100) : 0.06);
    const capTarget0052 = cfg.returnSource === 'sys10' ? 0.08 : (cfg.returnSource === 'custom' ? (cfg.customCapRet / 100) : 0.11);

    const c1Idx = Math.max(0, Math.min(N - 1, cfg.crashYear1 - (startYear + 1)));
    const c2Idx = Math.max(0, Math.min(N - 1, cfg.crashYear2 - (startYear + 1)));
    const rawCap = buildRawCycle(N, cfg.volatilityMode, c1Idx, c2Idx, cfg.crashDepthPct);
    const rawDiv = buildRawCycle(N, cfg.volatilityMode, c1Idx, c2Idx, cfg.crashDepthPct * 0.72);
    const rawLab = buildRawCycle(N, cfg.volatilityMode, c1Idx, c2Idx, cfg.crashDepthPct * 0.30);

    const RET = {};
    for (const sym of Object.keys(symbolsObj)) {
      if (sym === '00919') RET[sym] = calibrateReturns(rawDiv, divPriceTarget);
      else if (sym === '009816') RET[sym] = calibrateReturns(rawCap, capTarget9816);
      else if (sym === '009826') RET[sym] = calibrateReturns(rawCap, capTarget9826);
      else if (sym === '0052') RET[sym] = calibrateReturns(rawCap, capTarget0052);
      else if (sym === '0056' || sym === '00878') RET[sym] = calibrateReturns(rawDiv, 0.015);
      else RET[sym] = calibrateReturns(rawCap, 0.03);
    }
    const LABOR_YIELDS = calibrateReturns(rawLab, 0.054);

    // Build monthly price tables
    const INTRA_WAVE = [0.008, 0.012, -0.005, -0.012, 0.004, 0.010, 0.006, -0.015, -0.010, 0.002, 0.006, 0.0];
    const monthPrice = {};
    const yearStartPrice = {};
    const yearEndPrice = {};
    const shares = {};

    for (const [sym, sd] of Object.entries(symbolsObj)) {
      const p0 = Number(sd.currentPrice || 10);
      const trades = Array.isArray(sd.trades) ? sd.trades : [];
      shares[sym] = Math.round(trades.reduce((a, t) => a + (Number(t.shares) || 0) * (String(t.type || 'BUY').toUpperCase() === 'SELL' ? -1 : 1), 0));
      monthPrice[sym] = {};
      yearStartPrice[sym] = {};
      yearEndPrice[sym] = {};
      let prevP = p0;
      for (let i = 0; i < N; i++) {
        const yr = YEARS[i];
        const r = RET[sym][i];
        const endP = prevP * (1 + r);
        yearStartPrice[sym][yr] = Math.round(prevP * 100) / 100;
        yearEndPrice[sym][yr] = Math.round(endP * 100) / 100;
        monthPrice[sym][yr] = {};
        for (let mo = 1; mo <= 12; mo++) {
          const baseP = prevP * Math.pow(1 + r, mo / 12);
          const w = mo < 12 ? INTRA_WAVE[mo - 1] : 0;
          monthPrice[sym][yr][mo] = Math.round(baseP * (1 + w) * 100) / 100;
        }
        prevP = endP;
      }
    }

    // Initial state
    const s4 = m.sys04 || { startYear, initialCash: baseInfo.cash, detailsData: {}, closedMonths: {} };
    m.sys04 = s4;
    if (!s4.detailsData) s4.detailsData = {};
    if (!s4.closedMonths) s4.closedMonths = {};
    const dd = s4.detailsData;

    let runningCash = baseInfo.cash;
    let loan90Bal = baseInfo.loan90;
    const pledges = (m.sys09 && Array.isArray(m.sys09.pledges)) ? m.sys09.pledges : [];
    const pledgeBal = pledges.map(p => Math.max(0, Math.round((Number(p.borrow) || 0) - (Number(p.repay) || 0))));
    const pledgeRepayCum = pledges.map(p => Math.round(Number(p.repay) || 0));
    const pledgeIntAccrual = pledges.map(() => 0);

    let laborPensionBal = baseInfo.laborPension;
    let laborPensionLumpSum = 0;
    let prevYearTaxRefund = 20997;
    let totalCostBasis = Math.round(sumDetails(dd, 'Y1_M11_AssetCost')) || 10175000;
    let prevDecDivNet919 = 517490; // 2026-12 ex-div paid 2027-01
    let pendingQDiv919 = [0, 0];
    let pending52 = [0, 0];

    const BANK_ID = 'bank_1796560859680_rkgs';
    const BANK_NAME = '永豐';
    const CARD_ID = 'card_1796307978651_asps';
    const CARD_NAME = '台新';
    let uid = 2000000000000;
    const nextId = (p) => `${p}_${++uid}`;

    const addS4 = (yrIdx, moIdx, catKey, entry) => {
      const k = `Y${yrIdx}_M${moIdx}_${catKey}`;
      if (!dd[k]) dd[k] = [];
      dd[k].push(entry);
    };
    const mkTr = (d, bm, cat, item, amt) => ({ date: d, billingMonth: bm, category: cat, item, amount: Math.round(amt), paymentMethod: 'transfer', bankId: BANK_ID, bankName: BANK_NAME });
    const mkCc = (d, bm, cat, item, amt) => ({ date: d, billingMonth: bm, category: cat, item, amount: Math.round(amt), paymentMethod: 'credit', cardId: CARD_ID, cardName: CARD_NAME });
    const mkCa = (d, bm, cat, item, amt) => ({ date: d, billingMonth: bm, category: cat, item, amount: Math.round(amt), paymentMethod: 'cash' });

    function repayPledges(amount, dateStr, noteStr) {
      const totalP = pledgeBal.reduce((a, b) => a + b, 0);
      if (totalP <= 0 || amount <= 0 || cfg.pledgeRepayOrder === 'interest_only') return 0;
      const repayAmt = Math.min(Math.round(amount), totalP);
      let rem = repayAmt;
      if (cfg.pledgeRepayOrder === 'smallest') {
        const order = pledgeBal.map((b, i) => ({ i, b })).sort((a, b) => a.b - b.b);
        for (const o of order) {
          if (rem <= 0) break;
          const part = Math.min(rem, pledgeBal[o.i]);
          if (part > 0) {
            pledgeBal[o.i] -= part;
            pledgeRepayCum[o.i] += part;
            rem -= part;
            if (!Array.isArray(pledges[o.i].repayRecords)) pledges[o.i].repayRecords = [];
            pledges[o.i].repayRecords.push({ date: dateStr, amount: part, note: noteStr });
          }
        }
      } else {
        for (let i = 0; i < pledgeBal.length; i++) {
          const part = (i < pledgeBal.length - 1)
            ? Math.min(Math.round(repayAmt * (pledgeBal[i] / totalP)), pledgeBal[i])
            : Math.min(rem, pledgeBal[i]);
          if (part > 0) {
            pledgeBal[i] -= part;
            pledgeRepayCum[i] += part;
            rem -= part;
            if (!Array.isArray(pledges[i].repayRecords)) pledges[i].repayRecords = [];
            pledges[i].repayRecords.push({ date: dateStr, amount: part, note: noteStr });
          }
        }
      }
      return repayAmt - rem;
    }

    const monthlyPoints = [];
    const yearlyRows = [];
    const laborPensionByYear = {};
    const ganttQ = {};

    let globalMinCash = runningCash;
    let globalMinCashYM = `${startYear}-12`;
    let globalMinMR = 999;
    let globalMinMRYM = `${startYear}-12`;
    let negCashMonths = 0;

    // Push baseline year row (startYear)
    const baseDivVal = ['00919', '0056', '00878', '2889'].reduce((a, s) => a + ((baseInfo.holdings[s] && baseInfo.holdings[s].value) || 0), 0);
    const baseCapVal = baseInfo.stockMarketVal - baseDivVal;
    yearlyRows.push({
      year: startYear, age: startAge,
      divEtfVal: baseDivVal, capEtfVal: baseCapVal,
      endCash: runningCash, minCash: runningCash,
      totalAsset: baseInfo.totalAsset, totalDebt: baseInfo.totalDebt, netAsset: baseInfo.netAsset,
      annualDividend: 1486394, investExp: 330000, pledgePrinExp: 0, pledgeIntExp: 180608,
      livingExp: baseInfo.livingBase, insExp: 95244, minMaintRatio: 227.1
    });

    const inflRate = (Number(cfg.inflationRate) || 2.0) / 100.0;
    const tax54cRatio = (Number(cfg.taxable54cRatio) || 20) / 100.0;

    for (let yOff = 0; yOff < N; yOff++) {
      const yr = YEARS[yOff];
      const yrIdx = yOff + 2;
      const age = startAge + yOff + 1;
      const inflFactor = Math.pow(1 + inflRate, yOff + 1);
      const annualLiving = Math.round(baseInfo.livingBase * inflFactor);
      const annualOther = (yr === startYear + 1) ? 150000 : 100000;
      const annualIns = (yr === startYear + 1) ? 95244 : (yr === startYear + 2 ? 82296 : 31728);

      // Labor pension compounding
      const ly = LABOR_YIELDS[yOff];
      const lpGain = Math.round(laborPensionBal * ly);
      laborPensionBal += lpGain;
      laborPensionByYear[yr] = { yield: Math.round(ly * 10000) / 100, gain: lpGain, balance: Math.round(laborPensionBal) };

      let yDiv = 0, yDiv54c = 0, yInt = 0, yTaxRef = 0, yOtherInc = 0, yActiveInc = 0;
      let yLiving = 0, yIns = 0, yOtherExp = 0, yInvest = 0, yPldInt = 0, yPldPrin = 0, yLoanRepay = 0;
      let yrMinCash = Infinity, yrMinMR = 999;

      // Adjust 00919 yield slightly in crash years (realistic dividend dip)
      let yld919 = divYieldTarget;
      if (cfg.volatilityMode !== 'smooth') {
        if (RET['00919'][yOff] < -0.05) yld919 = Math.max(0.065, divYieldTarget * 0.88);
        else if (cfg.volatilityMode === 'stress' && yOff >= c1Idx && yOff <= c1Idx + 1) yld919 = Math.max(0.06, divYieldTarget * 0.80);
      }
      const p919Avg = (yearStartPrice['00919'][yr] + yearEndPrice['00919'][yr]) / 2;
      const qDiv919 = Math.round((p919Avg * yld919 / 4) * 100) / 100;

      const subMo = Math.round(600 * inflFactor);
      const remLivMo = (annualLiving - subMo * 12) / 12;
      const ccMo = Math.round(remLivMo * 0.58);
      const caMo = Math.round(remLivMo * 0.42);
      const insMo = Math.round(annualIns / 12);
      const actMo = Math.round((Number(cfg.activeIncomeAnnual) || 0) / 12);

      for (let mo = 1; mo <= 12; mo++) {
        const moIdx = mo - 1;
        const bm = `${yr}-${String(mo).padStart(2, '0')}`;
        const d01 = `${bm}-01`, d15 = `${bm}-15`, d20 = `${bm}-20`;
        s4.closedMonths[`Y${yrIdx}_M${moIdx}`] = true;

        addS4(yrIdx, moIdx, 'BudgetLimit', {
          date: d01, billingMonth: bm, category: '支出月預算', item: '生活總預算金額',
          amount: Math.round((annualLiving + annualIns + annualOther) / 12)
        });

        // Active income (if any)
        if (actMo > 0) {
          addS4(yrIdx, moIdx, 'Cat17', mkTr(d01, bm, '薪資主動收入', '主動/兼職收入', actMo));
          yActiveInc += actMo;
          runningCash += actMo;
        }

        // 00919 dividends (paid Jan, Apr, Jul, Oct)
        if (mo === 1 && shares['00919'] > 0) {
          const netD = prevDecDivNet919;
          addS4(yrIdx, moIdx, 'Cat16', mkTr(`${bm}-13`, bm, '股利收入', '00919季配息入帳', netD));
          yDiv += netD;
          if (yr > startYear + 1) yDiv54c += Math.round(netD * tax54cRatio);
          runningCash += netD;
        }
        if ((mo === 3 || mo === 6 || mo === 9 || mo === 12) && shares['00919'] > 0) {
          const gross = Math.round(shares['00919'] * qDiv919);
          const c54 = Math.round(gross * tax54cRatio);
          const nhid = c54 >= 20000 ? Math.round(c54 * 0.0211) : 0;
          const netD = gross - nhid - 10;
          const payYr = mo === 12 ? yr + 1 : yr;
          const payMo = mo === 12 ? 1 : mo + 1;
          symbolsObj['00919'].dividends.push({
            id: nextId('div'), exDate: `${bm}-16`, payDate: `${payYr}-${String(payMo).padStart(2, '0')}-13`,
            amountPerShare: qDiv919, shares: shares['00919'], wireFee: 10, nhidFee: nhid,
            code54c: c54, code76: gross - c54, equalFund: 0, otherIncome: 0
          });
          if (mo === 12) prevDecDivNet919 = netD;
          else pendingQDiv919 = [netD, c54];
        }
        if ((mo === 4 || mo === 7 || mo === 10) && pendingQDiv919[0] > 0) {
          addS4(yrIdx, moIdx, 'Cat16', mkTr(`${bm}-13`, bm, '股利收入', '00919季配息入帳', pendingQDiv919[0]));
          yDiv += pendingQDiv919[0];
          yDiv54c += pendingQDiv919[1];
          runningCash += pendingQDiv919[0];
        }

        // 0052 annual dividend
        if (mo === 4 && shares['0052'] > 0) {
          const dps52 = Math.round(monthPrice['0052'][yr][4] * 0.02 * 100) / 100;
          const g52 = Math.round(shares['0052'] * dps52);
          const c54 = Math.round(g52 * 0.4);
          const nhid = c54 >= 20000 ? Math.round(c54 * 0.0211) : 0;
          symbolsObj['0052'].dividends.push({
            id: nextId('div'), exDate: `${bm}-18`, payDate: `${yr}-05-15`,
            amountPerShare: dps52, shares: shares['0052'], wireFee: 10, nhidFee: nhid,
            code54c: c54, code76: g52 - c54, equalFund: 0, otherIncome: 0
          });
          pending52 = [g52 - nhid - 10, c54];
        }
        if (mo === 5 && pending52[0] > 0) {
          addS4(yrIdx, moIdx, 'Cat16', mkTr(d15, bm, '股利收入', '0052年度配息入帳', pending52[0]));
          yDiv += pending52[0];
          yDiv54c += pending52[1];
          runningCash += pending52[0];
        }

        // Minor 1-lot dividends in Aug
        if (mo === 8) {
          for (const [ms, my] of [['0056', 0.075], ['00878', 0.07], ['2889', 0.045]]) {
            if (shares[ms] > 0) {
              const dps = Math.round(monthPrice[ms][yr][8] * my * 100) / 100;
              const gm = Math.round(shares[ms] * dps);
              const netm = Math.max(0, gm - 10);
              symbolsObj[ms].dividends.push({
                id: nextId('div'), exDate: `${bm}-15`, payDate: `${bm}-28`,
                amountPerShare: dps, shares: shares[ms], wireFee: 10, nhidFee: 0,
                code54c: Math.round(gm * 0.3), code76: gm - Math.round(gm * 0.3), equalFund: 0, otherIncome: 0
              });
              addS4(yrIdx, moIdx, 'Cat16', mkTr(`${bm}-28`, bm, '股利收入', `${ms}配息入帳`, netm));
              yDiv += netm;
              yDiv54c += Math.round(gm * 0.3);
              runningCash += netm;
            }
          }
        }

        // Tax refund in July
        if (mo === 7 && prevYearTaxRefund > 0) {
          addS4(yrIdx, moIdx, 'Cat2', mkTr(`${bm}-31`, bm, '退稅收入', `${yr - 1}年度綜所稅退稅入帳`, prevYearTaxRefund));
          yTaxRef += prevYearTaxRefund;
          runningCash += prevYearTaxRefund;
        }

        // Living expenses
        const caActual = (mo === 12) ? Math.max(1000, caMo + (annualLiving - (yLiving + subMo + ccMo + caMo))) : caMo;
        addS4(yrIdx, moIdx, 'Cat3', mkCc(`${bm}-03`, bm, '固定訂閱', '固定訂閱服務 - 信用卡 - 台新', subMo));
        addS4(yrIdx, moIdx, 'Cat6', mkCc(d15, bm, '餐飲飲食', '信用卡日常支出 - 台新', ccMo));
        addS4(yrIdx, moIdx, 'Cat7', mkCa(d20, bm, '餐飲飲食', '現金生活日常支出', caActual));
        const mLiv = subMo + ccMo + caActual;
        yLiving += mLiv;
        runningCash -= mLiv;

        // Insurance
        const insAct = (mo === 12) ? (annualIns - yIns) : insMo;
        if (insAct > 0) {
          addS4(yrIdx, moIdx, 'Cat4', mkCc(`${bm}-10`, bm, '保險費用', yr <= startYear + 2 ? '勞保與醫療險保費' : '重大傷病醫療險保費', insAct));
          yIns += insAct;
          runningCash -= insAct;
        }

        // Other expenses
        if (mo === 2) {
          const ao = Math.round(annualOther * 0.25);
          addS4(yrIdx, moIdx, 'Cat8', mkCa(`${bm}-10`, bm, '其他支出', '過年紅包與年節支出', ao));
          yOtherExp += ao; runningCash -= ao;
        } else if (mo === 8) {
          const ao = Math.round(annualOther * 0.45);
          addS4(yrIdx, moIdx, 'Cat8', mkCc(`${bm}-18`, bm, '旅行住宿', '年度旅遊與休閒支出', ao));
          yOtherExp += ao; runningCash -= ao;
        } else if (mo === 11) {
          const ao = Math.max(0, annualOther - yOtherExp);
          if (ao > 0) {
            addS4(yrIdx, moIdx, 'Cat8', mkCc(d15, bm, '其他支出', '年度雜支與家電維護', ao));
            yOtherExp += ao; runningCash -= ao;
          }
        }

        // 90萬信貸結清
        if (yr === startYear + 1 && loan90Bal > 0) {
          if (cfg.loan90Mode === 'oneshot' && mo === 1) {
            addS4(yrIdx, moIdx, 'Cat15', mkTr(d15, bm, '信貸結清', '信貸90萬提前全額結清', loan90Bal));
            yLoanRepay += loan90Bal; runningCash -= loan90Bal; loan90Bal = 0;
          } else if (cfg.loan90Mode === 'twostage') {
            if (mo === 1) {
              const p1 = Math.min(350000, loan90Bal);
              addS4(yrIdx, moIdx, 'Cat15', mkTr(d15, bm, '信貸結清', '信貸90萬第一階段還款(保留現金緩衝)', p1));
              yLoanRepay += p1; runningCash -= p1; loan90Bal -= p1;
            } else if (mo === 10) {
              const p2 = loan90Bal;
              addS4(yrIdx, moIdx, 'Cat15', mkTr(d15, bm, '信貸結清', '信貸90萬第二階段全額結清', p2));
              yLoanRepay += p2; runningCash -= p2; loan90Bal = 0;
            }
          }
        }

        // Labor Insurance lump sum (default 2029-04, 184萬)
        if (yr === Number(cfg.laborInsYear) && mo === 4 && Number(cfg.laborInsAmount) > 0) {
          const lump = Number(cfg.laborInsAmount);
          addS4(yrIdx, moIdx, 'Cat17', mkTr(d15, bm, '其他收入', '勞保老年給付一次領入帳', lump));
          yOtherInc += lump; runningCash += lump;

          const toPledge = Math.min(lump, Math.max(0, Number(cfg.laborInsPledgeAmt)));
          if (toPledge > 0) {
            const paid = repayPledges(toPledge, `${bm}-16`, `勞保一次領提撥${Math.round(toPledge / 10000)}萬還質押`);
            if (paid > 0) {
              addS4(yrIdx, moIdx, 'Cat13', mkTr(`${bm}-16`, bm, '質押本金還款', `勞保一次領提撥還質押`, paid));
              yPldPrin += paid; runningCash -= paid;
            }
          }
        }

        // Pledge interest accrual & settlement (May / Nov)
        for (let i = 0; i < pledgeBal.length; i++) {
          const rate = (Number(pledges[i].rate) || 4) / 100;
          pledgeIntAccrual[i] += pledgeBal[i] * (rate / 12);
        }
        if (mo === 5 || mo === 11) {
          let totInt = 0;
          for (let i = 0; i < pledgeBal.length; i++) {
            const ii = Math.round(pledgeIntAccrual[i]);
            pledgeIntAccrual[i] = 0;
            if (ii > 0) {
              totInt += ii;
              const sched = pledges[i].schedule || (pledges[i].schedule = []);
              const slot = sched.find(r => !r.actualDate);
              if (slot) {
                slot.actualDate = d15; slot.actualBalance = pledgeBal[i]; slot.actualInterest = ii; slot.note = `模擬結息(${bm})`;
              } else {
                sched.push({ period: sched.length + 1, estDate: d15, actualDate: d15, actualBalance: pledgeBal[i], actualInterest: ii, note: `模擬結息(${bm})` });
              }
            }
          }
          if (totInt > 0) {
            addS4(yrIdx, moIdx, 'Cat11', mkTr(d15, bm, '質押利息還款', `股票質押半年結息(${bm})`, totInt));
            yPldInt += totInt; runningCash -= totInt;
          }
        }

        // Annual total debt principal repayment (總負債每年本金攤還：信貸優先，餘額攤還質押)
        const annualQuota = Math.max(0, Number(cfg.annualDebtRepay !== undefined ? cfg.annualDebtRepay : cfg.annualPledgeCap) || 0);
        const repayMode = cfg.debtRepayMode || (cfg.cashMode === 'raw' ? 'fixed' : 'guardrail');
        if (mo === 7 && annualQuota > 0 && (loan90Bal > 0 || cfg.pledgeRepayOrder !== 'interest_only')) {
          let wantRepay = 0;
          if (repayMode === 'fixed' || cfg.cashMode === 'raw') {
            wantRepay = annualQuota;
          } else {
            const canRepayNow = (cfg.loan90Mode === 'annual_quota') || (loan90Bal === 0);
            if (canRepayNow) {
              const surplus = runningCash - Number(cfg.safeCashBuffer);
              if (surplus >= 50000) {
                wantRepay = Math.min(annualQuota, Math.floor(surplus / 10000) * 10000);
              }
            }
          }
          if (wantRepay > 0) {
            let remQuota = wantRepay;
            // 優先攤還剩餘信貸本金
            if (loan90Bal > 0 && remQuota > 0) {
              const loanPaid = Math.min(remQuota, loan90Bal);
              addS4(yrIdx, moIdx, 'Cat15', mkTr(d20, bm, '信貸本金攤還', `${yr}年度信貸本金攤還`, loanPaid));
              yLoanRepay += loanPaid; runningCash -= loanPaid; loan90Bal -= loanPaid;
              remQuota -= loanPaid;
            }
            // 剩餘額度攤還質押本金
            if (remQuota > 0 && cfg.pledgeRepayOrder !== 'interest_only') {
              const paid = repayPledges(remQuota, d20, `${yr}年度質押還本`);
              if (paid > 0) {
                addS4(yrIdx, moIdx, 'Cat13', mkTr(d20, bm, '質押本金還款', `${yr}年度質押本金還款`, paid));
                yPldPrin += paid; runningCash -= paid;
              }
            }
          }
        }

        // Monthly DCA (009816 60%, 009826 40%)
        const allowDca = cfg.continueDcaAfter10Yr || (yr <= startYear + 10);
        if (allowDca && Number(cfg.annualDca) > 0) {
          let dcaScale = 1.0;
          if (cfg.cashMode === 'guardrail') {
            if (runningCash < Number(cfg.dcaPauseThreshold)) dcaScale = 0.0;
            else if (runningCash < Number(cfg.dcaHalfThreshold)) dcaScale = 0.5;
          }
          if (dcaScale > 0) {
            const moDca = (Number(cfg.annualDca) / 12) * dcaScale;
            for (const [sym, w] of [['009816', 0.6], ['009826', 0.4]]) {
              if (!symbolsObj[sym]) continue;
              const bud = Math.round(moDca * w);
              const px = monthPrice[sym][yr][mo];
              const shBuy = Math.max(1, Math.round(bud / px));
              const costRaw = Math.round(shBuy * px);
              const fee = Math.max(1, Math.round(costRaw * 0.001425));
              const totBuy = costRaw + fee;
              shares[sym] = (shares[sym] || 0) + shBuy;
              totalCostBasis += totBuy;
              symbolsObj[sym].trades.push({ id: nextId('tr'), date: d15, type: 'BUY', price: px, shares: shBuy, fee, tax: 0 });
              addS4(yrIdx, moIdx, 'Cat14', mkTr(d15, bm, '買股票基金', `定期定額${dcaScale < 1 ? '(護欄減半)' : ''} - ${sym} (${shBuy}股@${px})`, totBuy));
              yInvest += totBuy; runningCash -= totBuy;
            }
          }
        }

        // 60yo Labor Pension lump sum (Oct of age == laborPensionAge)
        if (age === Number(cfg.laborPensionAge) && mo === 10 && cfg.laborPensionMode !== 'keep') {
          laborPensionLumpSum = Math.round(laborPensionBal);
          addS4(yrIdx, moIdx, 'Cat17', mkTr(d15, bm, '其他收入', `${age}歲勞工退休金個人專戶一次領`, laborPensionLumpSum));
          yOtherInc += laborPensionLumpSum; runningCash += laborPensionLumpSum;

          if (cfg.laborPensionMode === 'lumpsum_invest') {
            const invBudget = (cfg.cashMode === 'guardrail')
              ? Math.max(0, Math.min(laborPensionLumpSum, runningCash - 350000))
              : laborPensionLumpSum;
            for (const [sym, w] of [['009816', 0.6], ['009826', 0.4]]) {
              if (!symbolsObj[sym]) continue;
              const alloc = Math.round(invBudget * w);
              if (alloc < 10000) continue;
              const px = monthPrice[sym][yr][mo];
              const shBuy = Math.floor(alloc / (px * 1.001425));
              const costRaw = Math.round(shBuy * px);
              const fee = Math.max(20, Math.round(costRaw * 0.001425));
              const totBuy = costRaw + fee;
              shares[sym] = (shares[sym] || 0) + shBuy;
              totalCostBasis += totBuy;
              symbolsObj[sym].trades.push({ id: nextId('tr'), date: `${bm}-18`, type: 'BUY', price: px, shares: shBuy, fee, tax: 0 });
              addS4(yrIdx, moIdx, 'Cat14', mkTr(`${bm}-18`, bm, '買股票基金', `${age}歲勞退一次領投入 - ${sym}`, totBuy));
              yInvest += totBuy; runningCash -= totBuy;
            }
          }
        }

        // Savings interest
        if (runningCash > 0) {
          const mi = Math.max(1, Math.round(runningCash * (0.008 / 12)));
          addS4(yrIdx, moIdx, 'Cat1', mkTr(`${bm}-21`, bm, '利息/回饋收入', '活儲利息', mi));
          yInt += mi; runningCash += mi;
        }

        // Track monthly cash & maintenance ratio
        if (runningCash < 0) negCashMonths++;
        if (runningCash < yrMinCash) yrMinCash = runningCash;
        if (runningCash < globalMinCash) { globalMinCash = runningCash; globalMinCashYM = bm; }

        let curMkt = 0;
        for (const s of Object.keys(shares)) curMkt += Math.round(shares[s] * monthPrice[s][yr][mo]);
        const curPld = pledgeBal.reduce((a, b) => a + b, 0);

        addS4(yrIdx, moIdx, 'AssetCost', { date: d01, billingMonth: bm, item: '組合配置成本', amount: totalCostBasis });
        addS4(yrIdx, moIdx, 'AssetMarket', { date: d20, billingMonth: bm, category: '投資理財', item: '組合現值', amount: curMkt });
        addS4(yrIdx, moIdx, 'AssetPledge', { date: d20, billingMonth: bm, category: '質押負債', item: '質押組合', amount: curPld });
        if (loan90Bal > 0) addS4(yrIdx, moIdx, 'AssetLoan', { date: d20, billingMonth: bm, category: '信貸負債', item: '90萬信貸', amount: loan90Bal });

        const collatShares = pledges.reduce((a, p) => a + ((p.items && p.items[0] && Number(p.items[0].shares)) || 0) * 1000, 0) || 400000;
        const collatVal = collatShares * (monthPrice['00919'] ? monthPrice['00919'][yr][mo] : 25);
        const mr = curPld > 0 ? (collatVal / curPld) * 100 : 999;
        if (mr < yrMinMR) yrMinMR = mr;
        if (mr < globalMinMR) { globalMinMR = mr; globalMinMRYM = bm; }

        monthlyPoints.push({
          ym: bm, year: yr, month: mo,
          cash: runningCash,
          netAsset: curMkt + runningCash - curPld - loan90Bal,
          maintRatio: Math.min(999, Math.round(mr * 10) / 10)
        });

        if (mo % 3 === 0) {
          const qKey = `${yr}_Q${mo / 3}`;
          ganttQ[qKey] = {
            pledgeCollatW: (collatVal / 10000).toFixed(1),
            pledgeDebtW: (curPld / 10000).toFixed(1),
            pledgeIntW: ((curPld * 0.04) / 10000).toFixed(1),
            mr: Math.min(999, Math.round(mr)),
            totAssetW: ((curMkt + runningCash) / 10000).toFixed(1),
            netAssetW: ((curMkt + runningCash - curPld - loan90Bal) / 10000).toFixed(1),
            v919W: (((shares['00919'] || 0) * (monthPrice['00919'] ? monthPrice['00919'][yr][mo] : 0)) / 10000).toFixed(1),
            v9816W: (((shares['009816'] || 0) * (monthPrice['009816'] ? monthPrice['009816'][yr][mo] : 0)) / 10000).toFixed(1),
            v9826W: (((shares['009826'] || 0) * (monthPrice['009826'] ? monthPrice['009826'][yr][mo] : 0)) / 10000).toFixed(1),
            v0052W: (((shares['0052'] || 0) * (monthPrice['0052'] ? monthPrice['0052'][yr][mo] : 0)) / 10000).toFixed(1)
          };
        }
      }

      // Annual Tax (SYS_05)
      const deps = Math.max(0, parseInt(cfg.dependents, 10) || 0);
      const exTot = 101000 * (1 + deps);
      const stdDed = 136000;
      const blTot = 220000 * (1 + deps);
      const depDiv = deps > 0 ? 20000 : 0;
      const grossTax = yActiveInc + yDiv54c + depDiv + yInt;
      const salDed = Math.min(227000, yActiveInc);
      const savDed = Math.min(270000, yInt);
      const totDed = exTot + stdDed + salDed + savDed + Math.max(0, blTot - (exTot + stdDed + savDed));
      const netTaxable = Math.max(0, grossTax - totDed);
      const taxDue = Math.round(netTaxable * 0.05);
      const divCredit = Math.min(80000, Math.round((yDiv54c + depDiv) * 0.085));
      prevYearTaxRefund = Math.max(0, divCredit - taxDue);

      if (m.sys05 && m.sys05.store && m.sys05.store[String(startYear)]) {
        const rec5 = deepClone(m.sys05.store[String(startYear)]);
        rec5.dependents = deps;
        rec5.salary = yActiveInc;
        rec5.interest = yInt;
        rec5.dividend = yDiv54c;
        rec5.withholding = 0;
        if (rec5.customIncomes && typeof rec5.customIncomes === 'object') rec5.customIncomes.col_other1 = depDiv;
        m.sys05.store[String(yr)] = rec5;
      }

      // Yearly valuation summary
      const divEtfVal = ['00919', '0056', '00878', '2889'].reduce((a, s) => a + Math.round((shares[s] || 0) * ((yearEndPrice[s] && yearEndPrice[s][yr]) || 0)), 0);
      const capEtfVal = ['009816', '009826', '0052'].reduce((a, s) => a + Math.round((shares[s] || 0) * ((yearEndPrice[s] && yearEndPrice[s][yr]) || 0)), 0);
      const totAsset = divEtfVal + capEtfVal + runningCash;
      const totDebt = pledgeBal.reduce((a, b) => a + b, 0) + loan90Bal;
      const netAsset = totAsset - totDebt;

      yearlyRows.push({
        year: yr, age,
        divEtfVal, capEtfVal,
        endCash: runningCash, minCash: yrMinCash,
        totalAsset: totAsset, totalDebt: totDebt, netAsset,
        annualDividend: yDiv, investExp: yInvest, pledgePrinExp: yPldPrin, pledgeIntExp: yPldInt,
        livingExp: yLiving, insExp: yIns, otherExp: yOtherExp, otherInc: yOtherInc + yTaxRef + yInt + yActiveInc,
        minMaintRatio: Math.min(999, Math.round(yrMinMR * 10) / 10)
      });
    }

    // Sync final state across SYS_01..SYS_15
    const endYr = YEARS[N - 1];
    const endAge = startAge + N;
    const endRow = yearlyRows[yearlyRows.length - 1];

    sim.exportDate = `${endYr}-12-31T16:00:00.000Z`;
    if (m.sys01_meta) m.sys01_meta.evalDate = `${endYr}-12-31`;
    if (Array.isArray(m.sys01_goals)) m.sys01_goals.forEach(g => { g.isCompleted = true; });

    if (m.sys03 && Array.isArray(m.sys03.rows)) {
      m.sys03.calcDate = `${endYr}/10/15`;
      for (const r of m.sys03.rows) {
        const ad = parseInt(r.ad, 10);
        if (laborPensionByYear[ad]) {
          r.yield = String(laborPensionByYear[ad].yield);
          r.empGainCum = String(laborPensionByYear[ad].gain);
          r.estPrincipalManual = true;
          r.estPrincipalOverride = String(laborPensionByYear[ad].balance);
        }
      }
    }

    s4.viewYearSelect = N + 1;
    s4.viewRange = 5;
    s4.catStatsSelectedYear = endYr;
    s4.catStatsSelectedMonth = 12;
    s4.calSelectedYear = endYr;
    s4.calSelectedMonth = 12;
    s4.annualPnlSummary = {};
    for (const r of yearlyRows.slice(1)) {
      const inc = r.annualDividend + r.otherInc;
      const exp = r.livingExp + r.insExp + r.otherExp + r.investExp + r.pledgeIntExp + r.pledgePrinExp;
      s4.annualPnlSummary[String(r.year)] = { income: inc, expense: exp, net: inc - exp };
    }

    if (m.sys05) {
      m.sys05.viewStartYear = Math.max(startYear, endYr - 2);
      m.sys05.activeDiagYear = endYr;
      m.sys05.waterfallYear = endYr;
      m.sys05.modeCompareYear = endYr;
    }

    acc.availableCash = runningCash;
    for (const [sym, sd] of Object.entries(symbolsObj)) {
      sd.currentPrice = yearEndPrice[sym][endYr];
      if (!sd.yearlyPrices) sd.yearlyPrices = {};
      for (const yr of YEARS) sd.yearlyPrices[String(yr)] = { startPrice: yearStartPrice[sym][yr], endPrice: yearEndPrice[sym][yr] };
    }
    m.sys07.lastPriceUpdate = `${endYr}-12-31 13:30 (${cfg.scenarioName})`;

    if (m.sys09) {
      m.sys09.lastPriceUpdate = `${endYr}-12-31 13:30 (${cfg.scenarioName})`;
      pledges.forEach((p, i) => {
        p.repay = pledgeRepayCum[i];
        if (Array.isArray(p.items)) p.items.forEach(it => { it.currentPrice = yearEndPrice['00919'][endYr]; });
      });
      if (m.sys09.repayParams) {
        m.sys09.repayParams.f5 = Math.round(400000 * yearEndPrice['00919'][endYr]);
        m.sys09.repayParams.g5 = pledgeBal.reduce((a, b) => a + b, 0);
      }
    }

    if (Array.isArray(m.sys10)) {
      const byYr = Object.fromEntries(yearlyRows.map(r => [r.year, r]));
      let prevNet = m.sys10[0] ? m.sys10[0].netAsset : baseInfo.netAsset;
      for (const row of m.sys10) {
        const r = byYr[row.year];
        if (r && row.year > startYear) {
          row.divEtfVal = r.divEtfVal;
          row.capEtfVal = r.capEtfVal;
          row.cash = r.endCash;
          row.debt1 = 0;
          row.debt2 = r.totalDebt;
          row.annualDividend = r.annualDividend;
          row.livingExpense = r.livingExp;
          row.insurance = r.insExp;
          row.investExpense = r.investExp;
          row.marginInterest = r.pledgeIntExp;
          row.totalAsset = r.totalAsset;
          row.totalDebt = r.totalDebt;
          row.netAsset = r.netAsset;
          row.netAssetYoY = prevNet ? (r.netAsset - prevNet) / prevNet : null;
          prevNet = r.netAsset;
        }
      }
    }

    if (Array.isArray(m.sys11_gantt_data)) {
      const gMap = Object.fromEntries(m.sys11_gantt_data.map(it => [it.name, it.values]));
      for (const [qk, snap] of Object.entries(ganttQ)) {
        const pairs = [
          ['股票質押現值', snap.pledgeCollatW], ['股票質押未還款金額', snap.pledgeDebtW],
          ['股票質押現值利息/年', snap.pledgeIntW], ['股票質押整戶維持率%', String(snap.mr)],
          ['資產現況(含現金)', snap.totAssetW], ['淨資產累進現況', snap.netAssetW],
          ['00919--現值累進', snap.v919W], ['009816--現值累進', snap.v9816W],
          ['009826--現值累進', snap.v9826W], ['0052--現值累進', snap.v0052W]
        ];
        for (const [k, v] of pairs) if (gMap[k]) gMap[k][qk] = { val: v, note: '' };
      }
    }

    if (m.sys12_asset_alloc && Array.isArray(m.sys12_asset_alloc.currentAssets)) {
      m.sys12_asset_alloc.startYear = endYr;
      m.sys12_asset_alloc.startAge = endAge;
      for (const ca of m.sys12_asset_alloc.currentAssets) {
        if (shares[ca.name] !== undefined) ca.value = Math.round(shares[ca.name] * yearEndPrice[ca.name][endYr]);
      }
    }

    if (cfg.backfillSys15 && !m.sys15_insurance) {
      m.sys15_insurance = {
        members: [{ id: 'self', name: '本人' }],
        activeMember: 'ALL',
        annualIncome: endRow.annualDividend,
        currentAge: endAge,
        targetsByMember: { self: { life: 100, accident: 300, medical: 30, cancer: 200, critical: 200 } },
        policies: [
          { id: 'pol_sim_1', memberId: 'self', company: '既有人壽保單', name: '新防癌醫療險', type: 'cancer', status: 'paidup', receiptType: 'lumpsum', startYear: 2003, payYears: 20, freq: 'annual', billMonth: 1, annualPremium: 0, rateGrowth: 0, coverage: { life: 0, accident: 0, medical: 10, cancer: 150, critical: 0 }, note: '終身防癌醫療保障（已繳清）。' },
          { id: 'pol_sim_2', memberId: 'self', company: '新光人壽', name: '久久終身醫療險', type: 'medical', status: 'paidup', receiptType: 'daily', startYear: 2008, payYears: 20, freq: 'annual', billMonth: 1, annualPremium: 12000, rateGrowth: 0, coverage: { life: 0, accident: 0, medical: 30, cancer: 0, critical: 0 }, note: '2027 Q4 結清期滿，2028 Q1 起終身保障。' },
          { id: 'pol_sim_3', memberId: 'self', company: '既有人壽保單', name: '重大傷病醫療險', type: 'critical', status: 'active', receiptType: 'lumpsum', startYear: 2023, payYears: 20, freq: 'annual', billMonth: 6, annualPremium: 31728, rateGrowth: 0, coverage: { life: 0, accident: 0, medical: 0, cancer: 0, critical: 150 }, note: '持續保障中，年繳約 31,728 元。' }
        ]
      };
    }

    const holdingsEnd = Object.keys(shares).map(sym => ({
      symbol: sym,
      shares: shares[sym],
      lots: Math.round((shares[sym] / 1000) * 10) / 10,
      price: yearEndPrice[sym][endYr],
      value: Math.round(shares[sym] * yearEndPrice[sym][endYr])
    })).sort((a, b) => b.value - a.value);

    const pledgesEnd = pledges.map((p, i) => ({
      title: p.title || `質押 ${i + 1}`,
      balance: pledgeBal[i],
      rate: Number(p.rate) || 4,
      annualInterest: Math.round(pledgeBal[i] * ((Number(p.rate) || 4) / 100))
    }));

    const endCoreExp = endRow.livingExp + endRow.insExp + endRow.pledgeIntExp;
    const divCoveragePct = endCoreExp > 0 ? Math.round((endRow.annualDividend / endCoreExp) * 1000) / 10 : 999;

    return {
      config: cfg,
      simulatedSnapshot: sim,
      yearlyRows,
      monthlyPoints,
      holdingsEnd,
      pledgesEnd,
      kpis: {
        startYear, endYear: endYr, endAge,
        startNetAsset: baseInfo.netAsset,
        endNetAsset: endRow.netAsset,
        netAssetMultiple: baseInfo.netAsset > 0 ? Math.round((endRow.netAsset / baseInfo.netAsset) * 100) / 100 : 0,
        endStockValue: endRow.divEtfVal + endRow.capEtfVal,
        endCash: endRow.endCash,
        endDebt: endRow.totalDebt,
        endAnnualDiv: endRow.annualDividend,
        divCoveragePct,
        globalMinCash,
        globalMinCashYM,
        negCashMonths,
        totalMonths: N * 12,
        globalMinMR: Math.min(999, Math.round(globalMinMR * 10) / 10),
        globalMinMRYM,
        laborPensionLumpSum
      }
    };
  }

  global.FlowSimEngine = {
    version: '1.0.0',
    MODULE_STORAGE_KEYS,
    getDefaultConfig,
    loadLiveSnapshot,
    extractBaselineSummary,
    encryptBackupObject,
    decryptBackupObject,
    runSimulation
  };
})(typeof window !== 'undefined' ? window : globalThis);