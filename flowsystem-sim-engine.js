/**
 * flowsystem-sim-engine.js — FlowSystem 全系統時光機模擬核心引擎 (v2.0 通用多使用者版)
 *
 * 設計原則（兩者並行）：
 * 1. 自動連動全子系統基準（SYS_01 ~ SYS_15）：不寫死任何個人標的、信貸或勞保數字，
 *    任何使用者開啟皆自動讀取自己的持股、SYS_12 報酬率、SYS_02 勞保、SYS_03 勞退、
 *    SYS_04 現金流、SYS_05 稅務、SYS_09 質押、SYS_14 房貸與 SYS_15 保單作為 T+0 基準。
 * 2. 模擬中心內即時覆寫（What-If）：所有連動參數皆可在記憶體沙盒中覆寫微調，
 *    絕不修改本機真實 IndexedDB / localStorage，支援一鍵沙盒預覽與 AES-GCM-256 備份匯出。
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
  const PROFILES_META_KEY = 'LIFESTYLE_MULTI_PROFILES_META_V1';
  const PROFILE_STORE_PREFIX = 'LIFESTYLE_PROFILE_STORE_';

  // 常見台灣高股息 ETF 識別清單（僅作為 SYS_12 與 SYS_08 均未設定時的分類參考）
  const KNOWN_HIGH_DIV_CODES = new Set([
    '0056', '00878', '00919', '00929', '00713', '00915', '00918',
    '00939', '00940', '00900', '00882', '00731', '00934', '00936'
  ]);

  function deepClone(obj) {
    return obj === undefined ? undefined : JSON.parse(JSON.stringify(obj));
  }

  function tryParse(str) {
    if (typeof str !== 'string') return str;
    try { return JSON.parse(str); } catch (_) { return str; }
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  function bytesToB64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  // ============================================================================
  // 1. Web Crypto API — PBKDF2 + AES-GCM-256（100% 相容 index.html 原生格式）
  // ============================================================================
  async function deriveAesKey(password, saltBytes) {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      'raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptBackupObject(plainObj, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(password, salt);
    const data = new TextEncoder().encode(JSON.stringify(plainObj));
    const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
    return {
      brand: 'Personal LifeStyle',
      architectureVersion: 'SYS_01-15_FullSuite',
      isEncrypted: true,
      algo: 'AES-GCM-256',
      salt: bytesToB64(salt),
      iv: bytesToB64(iv),
      ciphertext: bytesToB64(new Uint8Array(ctBuf))
    };
  }

  async function decryptBackupObject(encObj, password) {
    if (!encObj || !encObj.isEncrypted) return encObj;
    const salt = b64ToBytes(encObj.salt);
    const iv = b64ToBytes(encObj.iv);
    const ct = b64ToBytes(encObj.ciphertext);
    const key = await deriveAesKey(password, salt);
    const ptBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return JSON.parse(new TextDecoder().decode(ptBuf));
  }

  // ============================================================================
  // 2. 本機即時資料讀取（優先 parent.AppStorage / AppStorage / LifeStyleArchitectureDB）
  // ============================================================================
  let _cachedLfInstance = null;
  function getLifeStyleLfInstance() {
    if (_cachedLfInstance) return _cachedLfInstance;
    try {
      const lf = global.localforage || (global.parent && global.parent !== global && global.parent.localforage);
      if (lf && typeof lf.createInstance === 'function') {
        _cachedLfInstance = lf.createInstance({
          name: 'LifeStyleArchitectureDB',
          storeName: 'financial_modules_store',
          description: '生活型態財務邏輯規劃系統大容量資料庫'
        });
        return _cachedLfInstance;
      }
    } catch (_) {}
    return null;
  }

  async function readSingleKey(storageKey) {
    // 1) 若在 index.html iframe 內，優先共用父視窗已連線的 AppStorage
    try {
      if (global.parent && global.parent !== global && global.parent.AppStorage && typeof global.parent.AppStorage.getItem === 'function') {
        const val = await global.parent.AppStorage.getItem(storageKey);
        if (val !== null && val !== undefined && val !== '' && val !== 'null') {
          return typeof val === 'string' ? tryParse(val) : val;
        }
      }
    } catch (_) {}
    // 2) 本視窗 AppStorage（storage-core.js）
    try {
      if (global.AppStorage && typeof global.AppStorage.getItem === 'function') {
        const val = await global.AppStorage.getItem(storageKey);
        if (val !== null && val !== undefined && val !== '' && val !== 'null') {
          return typeof val === 'string' ? tryParse(val) : val;
        }
      }
    } catch (_) {}
    // 3) 直連 FlowSystem 專用 IndexedDB (LifeStyleArchitectureDB / financial_modules_store)
    try {
      const lfInst = getLifeStyleLfInstance();
      if (lfInst && typeof lfInst.getItem === 'function') {
        const val = await lfInst.getItem(storageKey);
        if (val !== null && val !== undefined && val !== '' && val !== 'null') {
          return typeof val === 'string' ? tryParse(val) : val;
        }
      }
    } catch (_) {}
    // 4) localStorage 備援
    try {
      const raw = global.localStorage ? global.localStorage.getItem(storageKey) : null;
      if (raw !== null && raw !== undefined && raw !== '' && raw !== 'null') return tryParse(raw);
    } catch (_) {}
    return null;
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

    let profileName = null;
    try {
      const meta = await readSingleKey(PROFILES_META_KEY);
      if (meta && Array.isArray(meta.profiles)) {
        const activeId = meta.activeProfileId || meta.currentProfileId || (meta.profiles[0] && meta.profiles[0].id);
        const cur = meta.profiles.find(p => p.id === activeId) || meta.profiles[0];
        if (cur && cur.name) profileName = cur.name.replace(/(_臨時匯入|_匯入|_\d{4}模擬)+$/g, '').trim();
        if (activeId && (!modules.sys07 && !modules.sys04 && !modules.sys10)) {
          const snap = await readSingleKey(PROFILE_STORE_PREFIX + activeId);
          if (snap && typeof snap === 'object') {
            for (const modKey of Object.keys(MODULE_STORAGE_KEYS)) {
              if (snap[modKey] !== null && snap[modKey] !== undefined) {
                modules[modKey] = typeof snap[modKey] === 'string' ? tryParse(snap[modKey]) : snap[modKey];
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

  // ============================================================================
  // 3. 通用子系統基準萃取（SYS_02 / 03 / 04 / 05 / 07 / 08 / 09 / 12 / 14 / 15）
  // ============================================================================
  function sumDetails(dd, key) {
    const arr = dd && dd[key];
    if (!Array.isArray(arr)) return 0;
    return arr.reduce((acc, x) => acc + (Number(x && x.amount) || 0), 0);
  }

  function computeSys04Stats(s4) {
    if (!s4 || !s4.detailsData) {
      return { endingCash: Number(s4 && s4.initialCash) || 0, livingBase: 480000, activeIncome: 0, annualDca: 0, loanBal: 0 };
    }
    const dd = s4.detailsData;
    const incCats = ['Cat1', 'Cat2', 'Cat12', 'Cat16', 'Cat17', 'Cat18'];
    const expCats = ['Cat3', 'Cat4', 'Cat5', 'Cat6', 'Cat7', 'Cat8', 'Cat9', 'Cat11', 'Cat13', 'Cat14', 'Cat15'];
    // 日常經常性生活費：Cat3(固定訂閱) + Cat6(信用卡日常) + Cat7(現金日常) + Cat9(其他日常)
    // 排除 Cat4(保險另計)、Cat5(借貸還款另由負債引擎計算)、Cat8(非經常性大額支出)
    const livingCats = ['Cat3', 'Cat6', 'Cat7', 'Cat9'];

    let cash = Number(s4.initialCash || 0);
    let totalLiving = 0;
    let totalInsurance = 0;
    let totalActiveInc = 0;
    let totalInvestOut = 0;
    for (let mo = 0; mo < 12; mo++) {
      let inc = 0, exp = 0;
      for (const c of incCats) inc += sumDetails(dd, `Y1_M${mo}_${c}`);
      for (const c of expCats) exp += sumDetails(dd, `Y1_M${mo}_${c}`);
      for (const c of livingCats) totalLiving += sumDetails(dd, `Y1_M${mo}_${c}`);
      totalInsurance += sumDetails(dd, `Y1_M${mo}_Cat4`);
      // Cat1 為主動/薪資收入（排除 Cat2 退稅，退稅由 SYS_05 稅務引擎推演）
      totalActiveInc += sumDetails(dd, `Y1_M${mo}_Cat1`);
      totalInvestOut += sumDetails(dd, `Y1_M${mo}_Cat14`);
      cash += (inc - exp);
    }

    let loanBal = 0;
    for (let mo = 11; mo >= 0; mo--) {
      const a = dd[`Y1_M${mo}_AssetLoan`];
      if (Array.isArray(a) && a.length) {
        loanBal = a.reduce((acc, x) => acc + (Number(x && x.amount) || 0), 0);
        break;
      }
    }

    return {
      endingCash: Math.round(cash),
      livingBase: totalLiving > 60000 ? Math.round(totalLiving) : 480000,
      insuranceOut: Math.round(totalInsurance),
      activeIncome: totalActiveInc >= 36000 ? Math.round(totalActiveInc) : 0,
      annualDca: Math.round(totalInvestOut),
      loanBal: Math.round(loanBal)
    };
  }

  function computeSys02Defaults(s2, startYear, startAge) {
    if (!s2 || typeof s2 !== 'object') {
      return {
        hasSys02: false,
        mode: 'none',
        claimAge: Math.max(startAge + 2, 60),
        lumpSumAmt: 0,
        monthlyAmt: 0,
        laborYears: 0,
        avgSalary36: 45800,
        avgSalary60: 45800
      };
    }
    const years = Math.max(0, Number(s2.trackA_laborYears) || 0);
    const avg36 = Number(s2.avgSalary36) || 45800;
    const avg60 = Number(s2.avgSalary60) || avg36;
    const trackAAge = Number(s2.trackA_retireAge) || Math.max(startAge + 2, 50);
    const trackBAge = Number(s2.trackB_retireAge) || 60;
    const legalAge = Number(s2.legalAge) || 65;

    // 一次請領基數：前 15 年每年 1 基數，第 16 年起每年 2 基數（60 歲前上限 45 基數）
    let baseUnits = years <= 15 ? years : (15 + (years - 15) * 2);
    if (trackAAge < 60) baseUnits = Math.min(45, baseUnits);
    else baseUnits = Math.min(50, baseUnits);
    const estLumpSum = Math.round((baseUnits * avg36) / 10000) * 10000;

    // 老年年金月領：平均月投保薪資 × 年資 × 1.55% × (1 ± 展減率，上限 ±20%)
    const diffYrs = Math.max(-5, Math.min(5, trackBAge - legalAge));
    const estMonthly = Math.round(avg60 * years * 0.0155 * (1 + diffYrs * 0.04));

    const hasPre2009 = s2.hasPre2009Seniority !== false;
    const defaultMode = hasPre2009 && estLumpSum > 0 ? 'lumpsum' : (estMonthly > 0 ? 'annuity' : 'none');
    const claimAge = defaultMode === 'lumpsum'
      ? Math.max(startAge + 1, trackAAge)
      : Math.max(startAge + 1, trackBAge);

    return {
      hasSys02: true,
      mode: defaultMode,
      claimAge,
      lumpSumAge: Math.max(startAge + 1, trackAAge),
      annuityAge: Math.max(startAge + 1, trackBAge),
      lumpSumAmt: estLumpSum,
      monthlyAmt: estMonthly,
      laborYears: years,
      avgSalary36: avg36,
      avgSalary60: avg60
    };
  }

  function computeSys03Defaults(s3, startAge) {
    if (!s3 || typeof s3 !== 'object') {
      return {
        hasSys03: false,
        balance: 0,
        latestYear: null,
        yieldPct: 5.0,
        claimAge: Math.max(startAge + 1, 60),
        lifeExpectancy: 23,
        mode: 'keep'
      };
    }
    let bal = 0;
    let latestHistYear = null;

    // 1) 優先依 SYS_03 表格明細逐列重算「實際合計(含自提累計)」（含手動覆寫本金／收益欄位）
    if (Array.isArray(s3.rows) && s3.rows.length > 0) {
      let histEmpGainRunningSum = 0;
      let selfPrincipalCum = 0;
      let selfGainCum = 0;
      let prevTotalPrincipal = 0;
      let prevTotalGain = 0;
      let prevTotalBalance = 0;
      const fallbackYieldPct = Number(s3.customYield) || 5.0;
      const stopAgeVal = (s3.stopAge !== '' && s3.stopAge !== null && s3.stopAge !== undefined) ? Number(s3.stopAge) : null;

      for (let i = 0; i < s3.rows.length; i++) {
        const r = s3.rows[i];
        if (!r || typeof r !== 'object') continue;
        const empAmtCumRaw = (r.empAmtCum !== undefined && r.empAmtCum !== null) ? String(r.empAmtCum).trim() : '';
        const empGainCumRaw = (r.empGainCum !== undefined && r.empGainCum !== null) ? String(r.empGainCum).trim() : '';
        const hasHist = (empAmtCumRaw !== '' || empGainCumRaw !== '');
        const isPrincipalManual = !!r.estPrincipalManual && String(r.estPrincipalOverride ?? '').trim() !== '';
        const isGainManual = !!r.estGainManual && String(r.estGainOverride ?? '').trim() !== '';

        const wage = parseFloat(r.wage) || 0;
        const selfRatePct = parseFloat(r.selfRate) || 0;
        const curAge = parseFloat(r.age) || (startAge + i);
        const isStopped = (!hasHist && stopAgeVal !== null && !isNaN(stopAgeVal) && curAge >= stopAgeVal);
        const empAmtMonth = (r.empAmt !== '' && r.empAmt !== undefined && r.empAmt !== null && !isNaN(parseFloat(r.empAmt)))
          ? parseFloat(r.empAmt)
          : (wage > 0 ? Math.round(wage * 0.06) : 0);
        const effWage = isStopped ? 0 : wage;
        const effSelfRate = isStopped ? 0 : (selfRatePct / 100);
        const effEmpMonth = isStopped ? 0 : empAmtMonth;
        const selfAmtYear = Math.round(effWage * effSelfRate * 12);
        const empAmtYear = effEmpMonth * 12;

        const yieldRaw = (r.yield !== undefined && r.yield !== null) ? String(r.yield).trim() : '';
        const hasYearYield = (yieldRaw !== '' && !isNaN(parseFloat(yieldRaw)));
        const yearYieldRate = hasYearYield ? (parseFloat(yieldRaw) / 100) : 0;

        let autoPrincipal = 0;
        let autoGain = 0;
        if (hasHist) {
          const preDivEmpBalance = parseFloat(empAmtCumRaw) || 0;
          const singleYearEmpGain = parseFloat(empGainCumRaw) || 0;
          histEmpGainRunningSum += singleYearEmpGain;

          const prevSelfTotalBalance = selfPrincipalCum + selfGainCum;
          const singleYearSelfGain = hasYearYield
            ? Math.round((prevSelfTotalBalance + selfAmtYear * 0.5) * yearYieldRate)
            : 0;
          selfPrincipalCum += selfAmtYear;
          selfGainCum += singleYearSelfGain;

          const yearEndEmpTotal = preDivEmpBalance + singleYearEmpGain;
          const yearEndFullBalance = yearEndEmpTotal + selfPrincipalCum + selfGainCum;
          autoGain = histEmpGainRunningSum + selfGainCum;
          autoPrincipal = yearEndFullBalance - autoGain;
        } else {
          const rateForYear = hasYearYield ? yearYieldRate : (fallbackYieldPct / 100);
          const annualSingleGain = Math.round(prevTotalBalance * rateForYear);
          selfPrincipalCum += selfAmtYear;
          autoPrincipal = prevTotalPrincipal + empAmtYear + selfAmtYear;
          autoGain = prevTotalGain + annualSingleGain;
        }

        const curTotalPrincipal = isPrincipalManual ? (parseFloat(r.estPrincipalOverride) || 0) : autoPrincipal;
        const curTotalGain = isGainManual ? (parseFloat(r.estGainOverride) || 0) : autoGain;
        const curTotalBalance = curTotalPrincipal + curTotalGain;

        prevTotalPrincipal = curTotalPrincipal;
        prevTotalGain = curTotalGain;
        prevTotalBalance = curTotalBalance;

        if (hasHist && curTotalBalance > 0) {
          bal = Math.round(curTotalBalance);
          const adNum = parseInt(r.ad, 10);
          if (!isNaN(adNum)) latestHistYear = adNum;
        }
      }
    }

    // 2) 若 rows 無歷史實證列，才退回使用頂部快照 principalM3
    if (bal <= 0) {
      bal = Math.max(0, Number(s3.principalM3) || 0);
    }

    // 3) 若 SYS_03 有直接寫入 latestActualBalance 欄位且比 rows 還新，保留相容
    if (Number(s3.latestActualBalance) > 0 && bal <= 0) {
      bal = Math.round(Number(s3.latestActualBalance));
    }

    let yieldPct = Number(s3.customYield) || 5.0;
    if (s3.yieldMode === 'avg' && Array.isArray(s3.rows) && s3.rows.length > 0) {
      const ys = s3.rows.map(r => Number(r && r.yield)).filter(v => !isNaN(v) && v !== 0);
      if (ys.length > 0) {
        yieldPct = Number((ys.reduce((a, b) => a + b, 0) / ys.length).toFixed(2));
      }
    }
    const lifeExp = Math.max(10, Number(s3.lifeExpectancy) || 23);
    return {
      hasSys03: bal > 0,
      balance: Math.round(bal),
      latestYear: latestHistYear,
      yieldPct,
      claimAge: Math.max(startAge + 1, 60),
      lifeExpectancy: lifeExp,
      mode: bal > 0 ? 'lumpsum_invest' : 'keep'
    };
  }

  function computeSys14Defaults(s14) {
    if (!s14 || typeof s14 !== 'object') {
      return { hasSys14: false, propertyValue: 0, mortgageBalance: 0, annualMortgagePay: 0, count: 0 };
    }
    const list = Array.isArray(s14.properties) ? s14.properties : (Array.isArray(s14.items) ? s14.items : []);
    let propVal = 0, mortBal = 0, annPay = 0;
    for (const p of list) {
      propVal += Number(p.marketValue || p.currentValue || p.price || 0);
      mortBal += Number(p.loanBalance || p.remainingLoan || p.mortgageBalance || 0);
      const mPay = Number(p.monthlyPayment || p.monthlyMortgage || 0);
      annPay += mPay * 12;
    }
    return {
      hasSys14: list.length > 0,
      propertyValue: Math.round(propVal),
      mortgageBalance: Math.round(mortBal),
      annualMortgagePay: Math.round(annPay),
      count: list.length
    };
  }

  function computeSys15Defaults(s15) {
    if (!s15 || typeof s15 !== 'object') {
      return { hasSys15: false, annualPremium: 0, count: 0 };
    }
    const list = Array.isArray(s15.policies) ? s15.policies : [];
    let annPrem = 0;
    for (const p of list) {
      if (p.status === 'expired' || p.status === 'cancelled') continue;
      annPrem += Number(p.annualPremium || p.premium || 0);
    }
    return {
      hasSys15: list.length > 0,
      annualPremium: Math.round(annPrem),
      count: list.length
    };
  }

  function extractBaselineSummary(snapshot) {
    const m = (snapshot && snapshot.modules) || {};
    const s2 = m.sys02 || null;
    const s3 = m.sys03 || null;
    const s4 = m.sys04 || {};
    const s5 = m.sys05 || {};
    const s7 = m.sys07 || {};
    const s8 = m.sys08 || {};
    const s9 = m.sys09 || {};
    const s10Cfg = m.sys10_cfg || {};
    const s12 = m.sys12_asset_alloc || {};
    const s14 = m.sys14_realestate || m.sys14_real_estate || null;
    const s15 = m.sys15_insurance || null;

    const nowYear = new Date().getFullYear();
    const startYear = Number(s10Cfg.startYear || s4.startYear || nowYear);
    let startAge = Number(s10Cfg.startAge || 0);
    if (!startAge && s5.startAge && s5.baseStartYear) {
      startAge = Number(s5.startAge) + (startYear - Number(s5.baseStartYear));
    }
    if (!startAge && s2 && s2.birthYear) {
      startAge = startYear - Number(s2.birthYear);
    }
    if (!startAge) startAge = 40;

    // 1. 解析 SYS_12 個別標的年化設定
    const sys12Map = {};
    let sys12TotalDca = 0;
    const sys12Assets = Array.isArray(s12.currentAssets) ? s12.currentAssets : [];
    for (const a of sys12Assets) {
      const code = String(a.name || a.code || '').trim();
      if (!code) continue;
      const dca = Number(a.periodicDCA || 0);
      sys12TotalDca += dca;
      sys12Map[code] = {
        divRate: Number(a.curDivRate) || 0,
        capRate: Number(a.curCapRate) || 0,
        periodicDCA: dca
      };
    }

    // 2. 解析 SYS_08 配息月份
    const sys08Map = {};
    const s8Targets = Array.isArray(s8.targets) ? s8.targets : [];
    for (const t of s8Targets) {
      if (t && t.code) {
        sys08Map[String(t.code).trim()] = {
          payMonths: Array.isArray(t.payMonths) && t.payMonths.length ? t.payMonths.map(Number) : [1, 4, 7, 10],
          frequency: t.frequency || 'quarterly'
        };
      }
    }

    // 3. 彙整 SYS_07 全部帳戶持股
    const accounts = s7.accounts || {};
    const holdings = {};
    let stockMarketVal = 0;
    for (const acc of Object.values(accounts)) {
      const symbols = (acc && acc.symbols) || {};
      for (const [codeRaw, info] of Object.entries(symbols)) {
        const code = String(codeRaw).trim();
        let sh = 0;
        if (Array.isArray(info.trades) && info.trades.length > 0) {
          for (const t of info.trades) {
            const q = Number(t && t.shares) || 0;
            const typ = String((t && t.type) || 'BUY').toUpperCase();
            if (typ === 'SELL' || typ === 'OUT') sh -= q;
            else sh += q;
          }
        } else {
          sh = Number(info.shares || info.qty || 0);
        }
        const px = Number(info.currentPrice || info.price || info.avgCost || 0);
        if (sh <= 0) continue;
        if (!holdings[code]) {
          const s12Info = sys12Map[code];
          const s8Info = sys08Map[code];
          const isHighDiv = s12Info
            ? (s12Info.divRate >= 4.5)
            : KNOWN_HIGH_DIV_CODES.has(code);
          const divRate = s12Info ? s12Info.divRate : (isHighDiv ? 7.0 : 2.0);
          const capRate = s12Info ? s12Info.capRate : (isHighDiv ? 1.0 : 7.0);
          const payMonths = s8Info ? s8Info.payMonths : (isHighDiv ? [1, 4, 7, 10] : (divRate > 0 ? [4, 10] : []));
          holdings[code] = {
            code,
            name: info.name || code,
            shares: 0,
            price: px,
            value: 0,
            category: isHighDiv ? 'dividend' : 'growth',
            divRate,
            capRate,
            payMonths,
            periodicDCA: s12Info ? s12Info.periodicDCA : 0,
            fromSys12: !!s12Info
          };
        }
        holdings[code].shares += sh;
        if (px > 0) holdings[code].price = px;
        holdings[code].value = Math.round(holdings[code].shares * holdings[code].price);
      }
    }
    for (const h of Object.values(holdings)) stockMarketVal += h.value;

    const holdingList = Object.values(holdings).sort((a, b) => b.value - a.value);
    const hasSys12Rates = holdingList.some(h => h.fromSys12);

    // 4. SYS_04 現金流統計
    const s4Stats = computeSys04Stats(s4);

    // 5. SYS_09 全部質押（相容 s9.pledges 原生結構與 s9.loans 簡化結構）
    const rawPledges = Array.isArray(s9.pledges) ? s9.pledges : (Array.isArray(s9.loans) ? s9.loans : []);
    const pledges = rawPledges.map((l, idx) => {
      let net = 0;
      if (l.borrow !== undefined) {
        const recSum = Array.isArray(l.repayRecords)
          ? l.repayRecords.reduce((a, r) => a + (Number(r && r.amount) || 0), 0)
          : 0;
        const repaid = Number(l.repay || 0) > 0 ? Number(l.repay || 0) : recSum;
        net = Number(l.borrow || 0) - repaid;
      } else {
        net = Number(l.netBalance !== undefined ? l.netBalance : (l.amount || l.loanAmount || 0));
      }
      const rate = Number(l.interestRate || l.rate || 4.0);
      let colCode = String(l.collateralSymbol || l.symbol || l.code || '').trim();
      let colShares = Number(l.collateralShares || (Number(l.collateralLots || l.lots || 0) * 1000) || 0);
      if (Array.isArray(l.items) && l.items.length > 0) {
        const it = l.items[0];
        if (!colCode && it.name) colCode = String(it.name).trim();
        const rawLots = l.items.reduce((a, x) => a + (Number(x && x.shares) || 0), 0);
        colShares = rawLots > 0 ? (rawLots < 5000 ? rawLots * 1000 : rawLots) : colShares;
      }
      if (!colCode && holdingList[0]) colCode = holdingList[0].code;
      return {
        id: l.id || ('pledge_' + (idx + 1)),
        name: (l.title || l.name || `質押 ${idx + 1}`).trim(),
        netBalance: Math.max(0, Math.round(net)),
        rate: rate > 0 ? rate : 4.0,
        collateralCode: colCode,
        collateralShares: colShares
      };
    }).filter(p => p.netBalance > 0);
    const pledgeTotal = pledges.reduce((acc, p) => acc + p.netBalance, 0);

    // 6. 其他子系統連動
    const sys02Info = computeSys02Defaults(s2, startYear, startAge);
    const sys03Info = computeSys03Defaults(s3, startAge);
    const sys14Info = computeSys14Defaults(s14);
    const sys15Info = computeSys15Defaults(s15);

    // 7. SYS_05 稅務預設
    const s5StoreYear = (s5.store && (s5.store[String(startYear)] || s5.store[String(startYear - 1)] || Object.values(s5.store)[0])) || {};
    const dependents = Number(s5StoreYear.dependents !== undefined ? s5StoreYear.dependents : 0);
    const maritalStatus = s5.maritalStatus || 'single';
    const taxable54cRatio = Number(s8.dividendTaxableRatio !== undefined ? s8.dividendTaxableRatio : 20);

    const totalAsset = stockMarketVal + s4Stats.endingCash + sys14Info.propertyValue;
    const totalDebt = s4Stats.loanBal + pledgeTotal + sys14Info.mortgageBalance;
    const netAsset = totalAsset - totalDebt;

    const annualDcaDefault = sys12TotalDca > 0
      ? Math.round(sys12TotalDca)
      : (s4Stats.annualDca > 0 ? Math.min(s4Stats.annualDca, 600000) : (stockMarketVal > 0 ? 120000 : 0));

    return {
      clientName: snapshot.clientName || '使用者',
      startYear,
      startAge,
      stockMarketVal: Math.round(stockMarketVal),
      holdingCount: holdingList.length,
      holdings,
      holdingList,
      hasSys12Rates,
      cash: s4Stats.endingCash,
      livingBase: s4Stats.livingBase,
      sys04Insurance: s4Stats.insuranceOut || 0,
      activeIncomeBase: s4Stats.activeIncome,
      annualDcaDefault,
      loanBal: s4Stats.loanBal,
      pledges,
      pledgeTotal,
      pledgeCount: pledges.length,
      sys02: sys02Info,
      sys03: sys03Info,
      sys14: sys14Info,
      sys15: sys15Info,
      dependents,
      maritalStatus,
      taxable54cRatio,
      totalAsset: Math.round(totalAsset),
      totalDebt: Math.round(totalDebt),
      netAsset: Math.round(netAsset)
    };
  }

  // 標準銀行本息平均攤還月付金計算 (PMT)
  function computeMonthlyPMT(principal, annualRatePct, months) {
    const P = Math.max(0, Number(principal) || 0);
    const n = Math.max(0, Math.round(Number(months) || 0));
    if (P <= 0 || n <= 0) return 0;
    const r = Math.max(0, Number(annualRatePct) || 0) / 100 / 12;
    if (r === 0) return Math.round(P / n);
    const factor = Math.pow(1 + r, n);
    return Math.round((P * r * factor) / (factor - 1));
  }

  // 依據任意使用者的實際基準，自動產生零硬編碼的預設推演設定 (v2.1)
  function buildConfigFromBaseline(base) {
    const b = base || {};
    const s2 = b.sys02 || {};
    const s3 = b.sys03 || {};
    const s14 = b.sys14 || {};
    const s15 = b.sys15 || {};
    const startAge = b.startAge || 40;
    const defaultHorizon = Math.max(10, Math.min(25, (60 - startAge) >= 8 ? (60 - startAge) : 12));
    const hasPledge = (b.pledgeTotal || 0) > 0;
    const hasLoan = (b.loanBal || 0) > 0;
    const defaultPledgeAnnualRepay = hasPledge ? Math.min(200000, Math.ceil((b.pledgeTotal || 0) / 100000) * 10000) : 0;

    return {
      scenarioName: '現金恆正護欄版',
      horizonYears: defaultHorizon,
      returnSource: b.hasSys12Rates ? 'sys12' : 'custom',
      customDivPriceRet: 1,
      customDivYield: 7,
      customCapRet: 7,
      customCapYield: 2,
      volatilityMode: 'realistic', // 'smooth' | 'realistic' | 'stress'
      crashYear1: (b.startYear || 2026) + 3,
      crashYear2: (b.startYear || 2026) + 8,
      crashDepthPct: 16,

      // 現金護欄與定期定額
      cashMode: 'guardrail',       // 'guardrail' | 'raw'
      safeCashBuffer: Math.max(200000, Math.min(400000, Math.round((b.livingBase || 480000) / 2 / 50000) * 50000)),
      dcaHalfThreshold: 220000,
      dcaPauseThreshold: 140000,
      annualDca: b.annualDcaDefault || 0,
      dcaTargetMode: 'growth_first', // 'growth_first' | 'all_proportional'

      // 全負債清償總控台 — 1) 信貸（標準剩餘期數本息攤還 + 選填提前還款）
      loanBalance: b.loanBal || 0,
      loanRemainingMonths: hasLoan ? 60 : 0,
      loanRatePct: 2.5,
      loanExtraPayoffYear: 0,      // 0 = 不提前，按期攤還
      loanExtraPayoffAmount: 0,
      loanExtraPayoffFull: false,

      // 全負債清償總控台 — 2) 股票質押
      pledgeAnnualRepay: defaultPledgeAnnualRepay,
      debtRepayMode: 'guardrail',  // 'guardrail' | 'fixed'
      pledgeRepayOrder: 'proportional', // 'proportional' | 'smallest' | 'interest_only'

      // 全負債清償總控台 — 3) 房貸（連動 SYS_14）
      mortgageBalance: s14.mortgageBalance || 0,
      annualMortgagePay: s14.annualMortgagePay || 0,
      mortgageRatePct: 2.2,
      mortgageExtraAnnualRepay: 0,

      // 跨負債彈性還本目標勾選
      flexRepayPledge: hasPledge,
      flexRepayLoan: false,
      flexRepayMortgage: false,

      // 勞保老年給付（連動 SYS_02，三向自由配比：還債% + 投資% + 現金% = 100%）
      laborInsMode: s2.mode || 'none', // 'none' | 'lumpsum' | 'annuity'
      laborInsAge: s2.claimAge || Math.max(startAge + 2, 60),
      laborInsLumpSum: s2.lumpSumAmt || 0,
      laborInsMonthly: s2.monthlyAmt || 0,
      laborInsDebtPct: (hasPledge || hasLoan) ? 75 : 0,
      laborInsInvestPct: (hasPledge || hasLoan) ? 0 : 70,
      laborInsAnnuityReinvestPct: 0,

      // 勞退個人專戶（連動 SYS_03，三向自由配比：還債% + 投資% + 現金% = 100%）
      laborPensionMode: s3.hasSys03 ? 'lumpsum' : 'keep', // 'lumpsum' | 'annuity' | 'keep'
      laborPensionAge: s3.claimAge || Math.max(startAge + 1, 60),
      laborPensionYield: s3.yieldPct || 5.0,
      laborPensionDebtPct: 0,
      laborPensionInvestPct: 100,
      laborPensionAnnuityReinvestPct: 0,

      // 主動收入、生活費、保單與稅務
      activeIncomeAnnual: b.activeIncomeBase || 0,
      retireAge: Math.max(startAge, 60),
      livingBaseAnnual: b.livingBase || 480000,
      inflationRate: 2.0,
      stagRateHikePct: 1.5,
      stagExtraInfPct: 3.0,
      dependents: b.dependents || 0,
      maritalStatus: b.maritalStatus || 'single',
      taxable54cRatio: b.taxable54cRatio !== undefined ? b.taxable54cRatio : 20,
      annualPremium: s15.annualPremium || b.sys04Insurance || 0
    };
  }

  function getDefaultConfig(base) {
    return buildConfigFromBaseline(base);
  }

  // ============================================================================
  // 4. 市場波動曲線產生器
  // ============================================================================
  function buildMarketMultipliers(startYear, horizonYears, cfg) {
    const mult = {};
    const c1 = Number(cfg.crashYear1) || (startYear + 3);
    const c2 = Number(cfg.crashYear2) || (startYear + 8);
    const depth = Math.max(0, Math.min(50, Number(cfg.crashDepthPct) || 16)) / 100;

    for (let i = 1; i <= horizonYears; i++) {
      const yr = startYear + i;
      const stagHike = Math.max(0, Math.min(8, Number(cfg.stagRateHikePct ?? 1.5)));
      const stagInf = Math.max(0, Math.min(12, Number(cfg.stagExtraInfPct ?? 3.0))) / 100;
      if (cfg.volatilityMode === 'smooth') {
        mult[yr] = { capShock: 0, divShock: 0, yieldMult: 1.0, rateHikePct: 0, extraInfPct: 0 };
      } else if (cfg.volatilityMode === 'stagflation') {
        if (yr === c1 || yr === c2) {
          mult[yr] = { capShock: -depth * 1.15, divShock: -depth * 0.65, yieldMult: 0.88, rateHikePct: stagHike, extraInfPct: stagInf };
        } else if (yr === c1 + 1 || yr === c2 + 1) {
          mult[yr] = { capShock: -depth * 0.30, divShock: -depth * 0.18, yieldMult: 0.92, rateHikePct: stagHike * 0.65, extraInfPct: stagInf * 0.65 };
        } else {
          mult[yr] = { capShock: -0.01, divShock: -0.005, yieldMult: 0.96, rateHikePct: stagHike * 0.2, extraInfPct: stagInf * 0.15 };
        }
      } else if (cfg.volatilityMode === 'stress') {
        if (yr === c1 || yr === c2) {
          mult[yr] = { capShock: -depth * 1.25, divShock: -depth * 0.75, yieldMult: 0.85 };
        } else if (yr === c1 + 1 || yr === c2 + 1) {
          mult[yr] = { capShock: depth * 0.55, divShock: depth * 0.30, yieldMult: 0.92 };
        } else {
          mult[yr] = { capShock: -0.015, divShock: -0.01, yieldMult: 0.94 };
        }
      } else {
        // realistic: 兩次修正與反彈
        if (yr === c1 || yr === c2) {
          mult[yr] = { capShock: -depth, divShock: -depth * 0.5, yieldMult: 0.92 };
        } else if (yr === c1 + 1 || yr === c2 + 1) {
          mult[yr] = { capShock: depth * 0.85, divShock: depth * 0.4, yieldMult: 1.02 };
        } else {
          mult[yr] = { capShock: 0.01, divShock: 0.005, yieldMult: 1.0 };
        }
      }
    }
    return mult;
  }

  // 台灣綜所稅試算（支援單身／已婚、扶養人數、股利 8.5% 抵減上限 8 萬）
  function calcTaiwanIncomeTax(activeInc, taxableDiv, cfg) {
    const isMarried = cfg.maritalStatus === 'married';
    const deps = Math.max(0, Number(cfg.dependents) || 0);
    const exemption = (1 + (isMarried ? 1 : 0) + deps) * 97000;
    const stdDed = isMarried ? 262000 : 131000;
    const salDed = Math.min(activeInc, 218000);
    const gross = activeInc + taxableDiv;
    const netTaxable = Math.max(0, gross - exemption - stdDed - salDed);

    let tax = 0;
    if (netTaxable <= 590000) tax = netTaxable * 0.05;
    else if (netTaxable <= 1330000) tax = netTaxable * 0.12 - 41300;
    else if (netTaxable <= 2660000) tax = netTaxable * 0.20 - 147700;
    else if (netTaxable <= 4980000) tax = netTaxable * 0.30 - 413700;
    else tax = netTaxable * 0.40 - 911700;

    const divCredit = Math.min(80000, Math.round(taxableDiv * 0.085));
    return Math.round(tax - divCredit); // 負數代表可退稅
  }

  // ============================================================================
  // 5. 核心月度全系統推演引擎（100% 通用多使用者）
  // ============================================================================
  function runSimulation(baseSnapshot, userConfig) {
    const base = extractBaselineSummary(baseSnapshot);
    const cfg = Object.assign(buildConfigFromBaseline(base), userConfig || {});

    const startYear = base.startYear;
    const startAge = base.startAge;
    const horizon = Math.max(3, Math.min(35, Number(cfg.horizonYears) || 12));
    const endYear = startYear + horizon;
    const endAge = startAge + horizon;

    // 深拷貝持股狀態
    const holdings = {};
    for (const h of base.holdingList) {
      holdings[h.code] = {
        code: h.code,
        name: h.name,
        shares: h.shares,
        price: h.price,
        category: h.category,
        divRate: h.divRate,
        capRate: h.capRate,
        payMonths: h.payMonths && h.payMonths.length ? h.payMonths.slice() : (h.divRate > 0 ? [1, 4, 7, 10] : []),
        periodicDCA: h.periodicDCA || 0
      };
    }
    const holdingCodes = Object.keys(holdings);

    // 決定定期定額目標權重（完全依據使用者自身持股，不寫死任何代號）
    function getDcaWeights() {
      if (holdingCodes.length === 0) return [];
      const withSys12Dca = holdingCodes.filter(c => holdings[c].periodicDCA > 0);
      if (cfg.dcaTargetMode === 'growth_first') {
        if (withSys12Dca.length > 0) {
          const sum = withSys12Dca.reduce((a, c) => a + holdings[c].periodicDCA, 0);
          return withSys12Dca.map(c => ({ code: c, weight: holdings[c].periodicDCA / sum }));
        }
        const growthCodes = holdingCodes.filter(c => holdings[c].category === 'growth');
        if (growthCodes.length > 0) {
          const sum = growthCodes.reduce((a, c) => a + (holdings[c].shares * holdings[c].price || 1), 0);
          return growthCodes.map(c => ({ code: c, weight: (holdings[c].shares * holdings[c].price || 1) / sum }));
        }
      }
      const totalV = holdingCodes.reduce((a, c) => a + (holdings[c].shares * holdings[c].price || 1), 0);
      return holdingCodes.map(c => ({ code: c, weight: (holdings[c].shares * holdings[c].price || 1) / totalV }));
    }

    const dcaWeights = getDcaWeights();

    // 深拷貝質押清單（支援 0 ~ N 筆）
    const pledges = base.pledges.map(p => ({ ...p }));
    let loanBal = cfg.loanBalance !== undefined ? Math.max(0, Number(cfg.loanBalance) || 0) : base.loanBal;
    let loanRemMonths = Math.max(0, Math.round(Number(cfg.loanRemainingMonths) || 0));
    const loanRateMonthly = Math.max(0, Number(cfg.loanRatePct) || 2.5) / 100 / 12;
    const loanFixedPmt = (loanBal > 0 && loanRemMonths > 0)
      ? computeMonthlyPMT(loanBal, Number(cfg.loanRatePct) || 2.5, loanRemMonths)
      : 0;
    let mortgageBal = cfg.mortgageBalance !== undefined ? Math.max(0, Number(cfg.mortgageBalance) || 0) : (base.sys14.mortgageBalance || 0);
    const mortgageRateMonthly = Math.max(0, Number(cfg.mortgageRatePct) || 2.2) / 100 / 12;
    const propertyVal = base.sys14.propertyValue || 0;
    let runningCash = base.cash;
    let laborPensionBal = base.sys03.balance || 0;
    let laborPensionClaimed = false;
    let laborPensionMonthly = 0;
    let laborPensionLumpSum = 0;
    let laborInsClaimed = false;
    const retireAllocAudit = { ins: null, pen: null };

    const marketMult = buildMarketMultipliers(startYear, horizon, cfg);
    const inflation = (Number(cfg.inflationRate) || 0) / 100;
    let cumInfMult = 1.0;
    const taxable54c = (Number(cfg.taxable54cRatio) || 0) / 100;

    function calcStockValue() {
      let tot = 0;
      for (const c of holdingCodes) tot += holdings[c].shares * holdings[c].price;
      return Math.round(tot);
    }

    function calcPledgeTotal() {
      return Math.round(pledges.reduce((a, p) => a + p.netBalance, 0));
    }

    function calcMaintRatio() {
      const pTot = calcPledgeTotal();
      if (pTot <= 0) return null;
      let colVal = 0;
      for (const p of pledges) {
        const h = holdings[p.collateralCode];
        if (h && p.collateralShares > 0) colVal += p.collateralShares * h.price;
      }
      if (colVal <= 0) colVal = calcStockValue();
      return Number(((colVal / pTot) * 100).toFixed(1));
    }

    function repayPledges(amount) {
      const pTot = calcPledgeTotal();
      if (pTot <= 0 || amount <= 0 || cfg.pledgeRepayOrder === 'interest_only') return 0;
      const repayAmt = Math.min(Math.round(amount), pTot);
      let rem = repayAmt;
      if (cfg.pledgeRepayOrder === 'smallest') {
        const order = pledges.map((p, i) => ({ i, b: p.netBalance })).sort((a, b) => a.b - b.b);
        for (const o of order) {
          if (rem <= 0) break;
          const part = Math.min(rem, pledges[o.i].netBalance);
          pledges[o.i].netBalance -= part;
          rem -= part;
        }
      } else {
        for (let i = 0; i < pledges.length; i++) {
          const share = i === pledges.length - 1
            ? rem
            : Math.min(rem, Math.round((pledges[i].netBalance / pTot) * repayAmt));
          const part = Math.min(share, pledges[i].netBalance);
          pledges[i].netBalance -= part;
          rem -= part;
        }
      }
      return repayAmt - rem;
    }

    function investCashIntoPortfolio(amount) {
      if (amount <= 0 || dcaWeights.length === 0) return 0;
      let spent = 0;
      for (const w of dcaWeights) {
        const h = holdings[w.code];
        if (!h || h.price <= 0) continue;
        const alloc = amount * w.weight;
        const buyShares = Math.floor(alloc / h.price);
        if (buyShares > 0) {
          h.shares += buyShares;
          spent += buyShares * h.price;
        }
      }
      return Math.round(spent);
    }

    // 準備模擬快照輸出（複製基準並更新各模組）
    const outSnap = deepClone(baseSnapshot);
    outSnap.exportDate = `${endYear}-12-31T15:59:59.000Z`;
    const outM = outSnap.modules || (outSnap.modules = {});

    // 起始年度列 (T+0)
    const yearlyRows = [{
      year: startYear,
      age: startAge,
      stockValue: base.stockMarketVal,
      cash: base.cash,
      debt: base.totalDebt,
      netAsset: base.netAsset,
      annualDiv: 0,
      annualLiving: base.livingBase,
      annualInterest: 0,
      annualDebtRepay: 0,
      annualDca: 0,
      minMaintRatio: calcMaintRatio()
    }];

    const monthlyPoints = [];
    let globalMinCash = base.cash;
    let globalMinCashYM = `${startYear}-12`;
    let negCashMonths = 0;
    let globalMinMR = calcMaintRatio();
    let globalMinMRYM = globalMinMR !== null ? `${startYear}-12` : '--';
    let lastYearDiv = 0;
    let lastYearLiving = base.livingBase;
    let lastYearInterest = 0;
    let prevYearTaxableDiv = 0;
    let prevYearActiveInc = base.activeIncomeBase || 0;

    for (let yrIdx = 1; yrIdx <= horizon; yrIdx++) {
      const yr = startYear + yrIdx;
      const age = startAge + yrIdx;
      const shock = marketMult[yr] || { capShock: 0, divShock: 0, yieldMult: 1.0 };

      // 1. 年度目標股價報酬率（拆月平滑反映）
      const monthlyPriceFactor = {};
      for (const c of holdingCodes) {
        const h = holdings[c];
        let baseCap = cfg.returnSource === 'sys12'
          ? (h.capRate / 100)
          : (h.category === 'dividend' ? (Number(cfg.customDivPriceRet) || 0) / 100 : (Number(cfg.customCapRet) || 0) / 100);
        const effCap = baseCap + (h.category === 'dividend' ? shock.divShock : shock.capShock);
        monthlyPriceFactor[c] = Math.pow(Math.max(0.4, 1 + effCap), 1 / 12);
      }

      // 2. 勞退個人專戶年度生息
      if (!laborPensionClaimed && laborPensionBal > 0) {
        laborPensionBal = Math.round(laborPensionBal * (1 + (Number(cfg.laborPensionYield) || 5.0) / 100));
      }

      const yrShock = marketMult[yr] || { capShock: 0, divShock: 0, yieldMult: 1.0, rateHikePct: 0, extraInfPct: 0 };
      const yrRateHikePct = Number(yrShock.rateHikePct) || 0;
      const yrExtraInfPct = Number(yrShock.extraInfPct) || 0;
      if (yrIdx > 0) cumInfMult *= (1 + inflation + yrExtraInfPct);
      const yearLiving = Math.round((Number(cfg.livingBaseAnnual) || 480000) * cumInfMult);
      const monthlyLiving = Math.round(yearLiving / 12);
      const monthlyActiveInc = (age < (Number(cfg.retireAge) || 60)) ? Math.round((Number(cfg.activeIncomeAnnual) || 0) / 12) : 0;
      const extraMortMonthly = (mortgageBal > 0 && yrRateHikePct > 0) ? Math.round(mortgageBal * (yrRateHikePct / 100) / 12) : 0;
      const monthlyMortgage = mortgageBal > 0 ? (Math.round((Number(cfg.annualMortgagePay) || 0) / 12) + extraMortMonthly) : 0;
      const monthlyPremium = Math.round((Number(cfg.annualPremium) || 0) / 12);

      let yDiv = 0;
      let yActiveInc = 0;
      let yInterest = 0;
      let yDebtRepay = 0;
      let yDca = 0;
      let yMinMR = null;

      for (let mo = 1; mo <= 12; mo++) {
        const ym = `${yr}-${String(mo).padStart(2, '0')}`;

        // 股價更新
        for (const c of holdingCodes) {
          holdings[c].price = Number((holdings[c].price * monthlyPriceFactor[c]).toFixed(2));
        }

        // 主動收入
        if (monthlyActiveInc > 0) {
          runningCash += monthlyActiveInc;
          yActiveInc += monthlyActiveInc;
        }

        // 股息發放
        for (const c of holdingCodes) {
          const h = holdings[c];
          if (!h.payMonths || h.payMonths.indexOf(mo) === -1) continue;
          const baseYield = cfg.returnSource === 'sys12'
            ? (h.divRate / 100)
            : (h.category === 'dividend' ? (Number(cfg.customDivYield) || 0) / 100 : (Number(cfg.customCapYield) || 0) / 100);
          if (baseYield <= 0) continue;
          const effYield = baseYield * shock.yieldMult;
          const divAmt = Math.round((h.shares * h.price * effYield) / h.payMonths.length);
          if (divAmt > 0) {
            runningCash += divAmt;
            yDiv += divAmt;
          }
        }

        // 共用函式：三向資金分配（還債 % + 投入投組 % + 保留現金 %；超額還債自動返還現金）
        function applyThreeWayAllocation(totalAmt, debtPctRaw, investPctRaw) {
          if (totalAmt <= 0) return null;
          const dPct = Math.max(0, Math.min(100, Number(debtPctRaw) || 0));
          const iPct = Math.max(0, Math.min(100 - dPct, Number(investPctRaw) || 0));
          const plannedDebtAmt = Math.round(totalAmt * (dPct / 100));
          const plannedInvestAmt = Math.round(totalAmt * (iPct / 100));
          const debtBeforeClaim = Math.round(loanBal + calcPledgeTotal() + mortgageBal);
          let toDebt = plannedDebtAmt;
          let actualDebtPaid = 0;
          let actualInvestAmt = 0;
          runningCash += totalAmt;

          // 1) 還債（依序清償信貸 -> 質押 -> 房貸；溢額自動留於 runningCash 不會變成呆帳）
          if (toDebt > 0) {
            if (loanBal > 0) {
              const lp = Math.min(toDebt, loanBal);
              loanBal -= lp; runningCash -= lp; yDebtRepay += lp; toDebt -= lp; actualDebtPaid += lp;
            }
            if (toDebt > 0 && calcPledgeTotal() > 0) {
              const pp = repayPledges(toDebt);
              runningCash -= pp; yDebtRepay += pp; toDebt -= pp; actualDebtPaid += pp;
            }
            if (toDebt > 0 && mortgageBal > 0) {
              const mp = Math.min(toDebt, mortgageBal);
              mortgageBal -= mp; runningCash -= mp; yDebtRepay += mp; toDebt -= mp; actualDebtPaid += mp;
            }
          }
          // 2) 投入投組
          if (plannedInvestAmt > 0) {
            const spent = investCashIntoPortfolio(plannedInvestAmt);
            runningCash -= spent;
            yDca += spent;
            actualInvestAmt = spent;
          }
          // 3) 其餘保留於現金水位（含還債溢額與未買滿整股的零頭）
          const debtOverflowAmt = Math.max(0, plannedDebtAmt - actualDebtPaid);
          const actualCashKept = Math.max(0, totalAmt - actualDebtPaid - actualInvestAmt);
          return {
            totalAmt,
            plannedDebtAmt,
            debtBeforeClaim,
            actualDebtPaid,
            debtOverflowAmt,
            plannedInvestAmt,
            actualInvestAmt,
            actualCashKept
          };
        }

        // 勞保老年給付（SYS_02 連動：三向配比 / 月領再投資比例）
        if (cfg.laborInsMode === 'lumpsum' && !laborInsClaimed && age >= Number(cfg.laborInsAge) && mo === 6) {
          const lumpAmt = Math.max(0, Number(cfg.laborInsLumpSum) || 0);
          if (lumpAmt > 0) {
            laborInsClaimed = true;
            const audit = applyThreeWayAllocation(lumpAmt, cfg.laborInsDebtPct, cfg.laborInsInvestPct);
            if (audit) retireAllocAudit.ins = { claimedAge: age, claimedYear: yr, ...audit };
          }
        } else if (cfg.laborInsMode === 'annuity' && age >= Number(cfg.laborInsAge)) {
          const mIns = Math.max(0, Number(cfg.laborInsMonthly) || 0);
          if (mIns > 0) {
            const rePct = Math.max(0, Math.min(100, Number(cfg.laborInsAnnuityReinvestPct) || 0)) / 100;
            const toInv = Math.round(mIns * rePct);
            runningCash += mIns;
            if (toInv > 0) {
              const spent = investCashIntoPortfolio(toInv);
              runningCash -= spent; yDca += spent;
            }
          }
        }

        // 勞退個人專戶（SYS_03 連動：三向配比 / 月領再投資比例 / 續存生息）
        const lpMode = cfg.laborPensionMode === 'lumpsum_invest' || cfg.laborPensionMode === 'lumpsum_cash'
          ? 'lumpsum'
          : cfg.laborPensionMode;
        if (!laborPensionClaimed && laborPensionBal > 0 && age >= Number(cfg.laborPensionAge) && mo === 6) {
          if (lpMode === 'lumpsum') {
            laborPensionClaimed = true;
            laborPensionLumpSum = laborPensionBal;
            const lpDebtPct = cfg.laborPensionMode === 'lumpsum_cash' ? 0 : (cfg.laborPensionDebtPct || 0);
            const lpInvPct = cfg.laborPensionMode === 'lumpsum_cash' ? 0 : (cfg.laborPensionMode === 'lumpsum_invest' ? 100 : (cfg.laborPensionInvestPct !== undefined ? cfg.laborPensionInvestPct : 100));
            const penAudit = applyThreeWayAllocation(laborPensionBal, lpDebtPct, lpInvPct);
            if (penAudit) retireAllocAudit.pen = { claimedAge: age, claimedYear: yr, ...penAudit };
            laborPensionBal = 0;
          } else if (lpMode === 'annuity') {
            laborPensionClaimed = true;
            laborPensionLumpSum = laborPensionBal;
            const months = Math.max(120, (base.sys03.lifeExpectancy || 23) * 12);
            laborPensionMonthly = Math.round(laborPensionBal / months);
            laborPensionBal = 0;
          }
        }
        if (laborPensionMonthly > 0) {
          const lpRePct = Math.max(0, Math.min(100, Number(cfg.laborPensionAnnuityReinvestPct) || 0)) / 100;
          const toInv = Math.round(laborPensionMonthly * lpRePct);
          runningCash += laborPensionMonthly;
          if (toInv > 0) {
            const spent = investCashIntoPortfolio(toInv);
            runningCash -= spent; yDca += spent;
          }
        }

        // 生活費與保費
        runningCash -= (monthlyLiving + monthlyPremium);

        // 房貸每月本息攤還（依房貸年利率精算本金／利息）
        if (monthlyMortgage > 0 && mortgageBal > 0) {
          const mInt = Math.round(mortgageBal * mortgageRateMonthly);
          const mPrin = Math.min(mortgageBal, Math.max(0, monthlyMortgage - mInt));
          const actualPay = mInt + mPrin;
          runningCash -= actualPay;
          mortgageBal = Math.max(0, mortgageBal - mPrin);
          yInterest += mInt;
          yDebtRepay += mPrin;
        }

        // 信貸每月標準本息攤還（PMT）
        if (loanBal > 0 && loanFixedPmt > 0 && loanRemMonths > 0) {
          const lInt = Math.round(loanBal * loanRateMonthly);
          const lPrin = loanRemMonths === 1 ? loanBal : Math.min(loanBal, Math.max(0, loanFixedPmt - lInt));
          const actualLPay = lInt + lPrin;
          runningCash -= actualLPay;
          loanBal = Math.max(0, loanBal - lPrin);
          loanRemMonths = Math.max(0, loanRemMonths - 1);
          yInterest += lInt;
          yDebtRepay += lPrin;
        }

        // 信貸指定年度提前還款／一次結清（選填加碼）
        if (mo === 1 && loanBal > 0 && Number(cfg.loanExtraPayoffYear) === yr) {
          const extraWant = cfg.loanExtraPayoffFull
            ? loanBal
            : Math.min(loanBal, Math.max(0, Number(cfg.loanExtraPayoffAmount) || 0));
          if (extraWant > 0) {
            runningCash -= extraWant;
            loanBal = Math.max(0, loanBal - extraWant);
            yDebtRepay += extraWant;
          }
        }

        // 5 月綜所稅結算（含退稅）
        if (mo === 5) {
          const taxDue = calcTaiwanIncomeTax(prevYearActiveInc, prevYearTaxableDiv, cfg);
          runningCash -= taxDue;
        }

        // 質押利息（每年 5 月與 11 月計息，相容台灣券商半年換約繳息）
        if ((mo === 5 || mo === 11) && pledges.length > 0) {
          let halfInt = 0;
          for (const p of pledges) {
            if (p.netBalance > 0) halfInt += Math.round(p.netBalance * (((p.rate || 0) + yrRateHikePct) / 100) / 2);
          }
          if (halfInt > 0) {
            runningCash -= halfInt;
            yInterest += halfInt;
          }
        }

        // 每年 7 月彈性還本執行（依勾選目標：股票質押 / 信貸提前還本 / 房貸額外還本）
        const pledgeTarget = Math.max(0, Number(cfg.pledgeAnnualRepay) || 0);
        const mortExtraTarget = Math.max(0, Number(cfg.mortgageExtraAnnualRepay) || 0);
        const totalFlexWant = (cfg.flexRepayPledge !== false ? pledgeTarget : 0) + (cfg.flexRepayMortgage ? mortExtraTarget : 0);
        if (mo === 7 && (pledgeTarget > 0 || mortExtraTarget > 0)) {
          let availBudget = 0;
          if (cfg.debtRepayMode === 'fixed' || cfg.cashMode === 'raw') {
            availBudget = totalFlexWant > 0 ? totalFlexWant : pledgeTarget + mortExtraTarget;
          } else {
            const surplus = runningCash - (Number(cfg.safeCashBuffer) || 0);
            if (surplus >= 30000) {
              availBudget = Math.min(totalFlexWant > 0 ? totalFlexWant : pledgeTarget + mortExtraTarget, Math.floor(surplus / 10000) * 10000);
            }
          }
          if (availBudget > 0) {
            let rem = availBudget;
            // 若勾選信貸提前還本，優先額外清償信貸
            if (cfg.flexRepayLoan && loanBal > 0 && rem > 0) {
              const lp = Math.min(rem, loanBal);
              loanBal -= lp; runningCash -= lp; yDebtRepay += lp; rem -= lp;
            }
            // 若勾選股票質押，依策略攤還質押本金
            if (cfg.flexRepayPledge !== false && calcPledgeTotal() > 0 && cfg.pledgeRepayOrder !== 'interest_only' && rem > 0) {
              const pCap = pledgeTarget > 0 ? Math.min(rem, pledgeTarget) : rem;
              const pp = repayPledges(pCap);
              runningCash -= pp; yDebtRepay += pp; rem -= pp;
            }
            // 若勾選房貸額外還本，清償房貸本金
            if (cfg.flexRepayMortgage && mortgageBal > 0 && rem > 0) {
              const mCap = mortExtraTarget > 0 ? Math.min(rem, mortExtraTarget) : rem;
              const mp = Math.min(mCap, mortgageBal);
              mortgageBal -= mp; runningCash -= mp; yDebtRepay += mp; rem -= mp;
            }
          }
        }

        // 每月定期定額（自動依使用者自身標的權重買進）
        const baseMonthlyDca = Math.round((Number(cfg.annualDca) || 0) / 12);
        if (baseMonthlyDca > 0 && dcaWeights.length > 0) {
          let effDca = baseMonthlyDca;
          if (cfg.cashMode === 'guardrail') {
            if (runningCash < (Number(cfg.dcaPauseThreshold) || 0)) effDca = 0;
            else if (runningCash < (Number(cfg.dcaHalfThreshold) || 0)) effDca = Math.round(baseMonthlyDca * 0.5);
          }
          if (effDca > 0) {
            const spent = investCashIntoPortfolio(effDca);
            runningCash -= spent;
            yDca += spent;
          }
        }

        // 月度追蹤指標
        if (runningCash < globalMinCash) {
          globalMinCash = Math.round(runningCash);
          globalMinCashYM = ym;
        }
        if (runningCash < 0) negCashMonths++;

        const mr = calcMaintRatio();
        if (mr !== null) {
          if (yMinMR === null || mr < yMinMR) yMinMR = mr;
          if (globalMinMR === null || mr < globalMinMR) {
            globalMinMR = mr;
            globalMinMRYM = ym;
          }
        }

        monthlyPoints.push({
          ym,
          year: yr,
          month: mo,
          cash: Math.round(runningCash),
          maintRatio: mr
        });
      }

      prevYearTaxableDiv = Math.round(yDiv * taxable54c);
      prevYearActiveInc = yActiveInc;
      lastYearDiv = yDiv;
      lastYearLiving = yearLiving;
      lastYearInterest = yInterest;

      const endStockVal = calcStockValue();
      const endDebt = Math.round(loanBal + calcPledgeTotal() + mortgageBal);
      const endNet = Math.round(endStockVal + runningCash + propertyVal - endDebt);

      yearlyRows.push({
        year: yr,
        age,
        stockValue: endStockVal,
        cash: Math.round(runningCash),
        debt: endDebt,
        netAsset: endNet,
        annualDiv: Math.round(yDiv),
        annualLiving: yearLiving,
        annualInterest: Math.round(yInterest),
        annualDebtRepay: Math.round(yDebtRepay),
        annualDca: Math.round(yDca),
        minMaintRatio: yMinMR
      });
    }

    // 寫回模擬後的 SYS_07 / SYS_09 / SYS_04 / SYS_10 供沙盒預覽與匯出
    if (outM.sys07 && outM.sys07.accounts) {
      const firstAccKey = Object.keys(outM.sys07.accounts)[0];
      if (firstAccKey && outM.sys07.accounts[firstAccKey] && outM.sys07.accounts[firstAccKey].symbols) {
        const syms = outM.sys07.accounts[firstAccKey].symbols;
        for (const c of holdingCodes) {
          if (syms[c]) {
            const origShares = base.holdings[c] ? base.holdings[c].shares : 0;
            const addedShares = Math.round(holdings[c].shares - origShares);
            syms[c].currentPrice = holdings[c].price;
            if (syms[c].price !== undefined) syms[c].price = holdings[c].price;
            if (Array.isArray(syms[c].trades)) {
              if (addedShares > 0) {
                syms[c].trades.push({
                  id: Date.now() + Math.floor(Math.random() * 100000),
                  date: `${endYear}-12-20`,
                  type: 'BUY',
                  price: holdings[c].price,
                  shares: addedShares,
                  fee: 0,
                  tax: 0,
                  note: `SYS_17 時光機模擬累計買進 (${startYear + 1}-${endYear})`
                });
              }
            } else {
              syms[c].shares = holdings[c].shares;
            }
          }
        }
      }
    }
    if (outM.sys09 && Array.isArray(outM.sys09.pledges)) {
      outM.sys09.pledges.forEach((pObj) => {
        const simP = pledges.find(x => x.id === pObj.id);
        if (simP) {
          const borrow = Number(pObj.borrow || 0);
          pObj.repay = Math.max(0, Math.round(borrow - simP.netBalance));
          pObj.repayRecords = [];
          if (Array.isArray(pObj.items)) {
            pObj.items.forEach(it => {
              const h = holdings[String(it.name || '').trim()];
              if (h) it.currentPrice = h.price;
            });
          }
        }
      });
    } else if (outM.sys09 && Array.isArray(outM.sys09.loans)) {
      outM.sys09.loans.forEach((l, idx) => {
        if (pledges[idx]) {
          l.netBalance = Math.round(pledges[idx].netBalance);
          if (l.amount !== undefined) l.amount = Math.round(pledges[idx].netBalance);
        }
      });
    }
    if (outM.sys04 && typeof outM.sys04 === 'object') {
      outM.sys04.startYear = endYear;
      outM.sys04.initialCash = Math.round(runningCash);
    }
    if (outM.sys10_cfg && typeof outM.sys10_cfg === 'object') {
      outM.sys10_cfg.startYear = endYear;
      outM.sys10_cfg.startAge = endAge;
    }

    const lastRow = yearlyRows[yearlyRows.length - 1];
    const totalOutflowLastYr = lastYearLiving + lastYearInterest + (Number(cfg.annualPremium) || 0);
    const divCoveragePct = totalOutflowLastYr > 0
      ? Number(((lastYearDiv / totalOutflowLastYr) * 100).toFixed(1))
      : 0;

    return {
      config: cfg,
      baseline: base,
      simulatedSnapshot: outSnap,
      yearlyRows,
      monthlyPoints,
      holdingsEnd: holdings,
      pledgesEnd: pledges,
      retireAllocAudit,
      kpis: {
        startYear,
        endYear,
        endAge,
        startNetAsset: base.netAsset,
        endNetAsset: lastRow.netAsset,
        netAssetMultiple: base.netAsset > 0 ? Number((lastRow.netAsset / base.netAsset).toFixed(2)) : 0,
        endStockValue: lastRow.stockValue,
        endCash: lastRow.cash,
        endDebt: lastRow.debt,
        endAnnualDiv: lastYearDiv,
        divCoveragePct,
        globalMinCash: Math.round(globalMinCash),
        globalMinCashYM,
        negCashMonths,
        totalMonths: horizon * 12,
        globalMinMR,
        globalMinMRYM,
        laborPensionLumpSum,
        laborPensionMonthly
      }
    };
  }

  global.FlowSimEngine = {
    version: '2.1.2',
    computeMonthlyPMT,
    MODULE_STORAGE_KEYS,
    getDefaultConfig,
    buildConfigFromBaseline,
    loadLiveSnapshot,
    extractBaselineSummary,
    encryptBackupObject,
    decryptBackupObject,
    runSimulation
  };
})(typeof window !== 'undefined' ? window : globalThis);