/* ============================================================================
 * SYS_08 通用財報已實現資本利得水庫追蹤與配息組成引擎 (sys08-reservoir.js v1.0)
 * - 支援全系統所有 ETF 代號（不限 00919），資料獨立儲存於各標的 target.capReservoir
 * - 內建 5 步會計恆等式防呆 (audit_diff === 0)、FY - H1 單期還原、雙口徑滾存 (A 保守 / B 中性)
 *   與信託契約未實現虧損強制扣抵防呆 (distributable = max(0, realized + min(0, unrealized)))
 * - 內建瀏覽器本地 MOPS 財報 PDF 拖拉解析 (lazy-load pdf.js) 與文字貼上備援
 * - 自動讀取 GitHub Actions 產出之 etf_div_composition_db.json (54C / 76W / 收益平準金)
 * - 一鍵反算「已實現佔資本損益平準金實際比例 %」與「近 12 月 54C 實證比例 %」覆寫 SYS_08
 * ============================================================================ */
(function (global) {
  'use strict';

  const DIV_COMP_DB_URL = './etf_div_composition_db.json';
  const PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  const PDFJS_WORKER_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

  // 內建 00919 上市以來全部 15 期官方配息組成基準（若尚未上傳 etf_div_composition_db.json 亦可即時啟用）
  const BUILTIN_DIV_COMP_SEED = {
    '00919': [
      { exDate: '2023-06-16', amt: 0.54, p54c: 4.00,  pEq: 96.00, pCap: 0.00,   pOther: 0.00, note: '2023 Q2' },
      { exDate: '2023-09-18', amt: 0.54, p54c: 41.00, pEq: 59.00, pCap: 0.00,   pOther: 0.00, note: '2023 Q3' },
      { exDate: '2023-12-18', amt: 0.55, p54c: 15.00, pEq: 78.00, pCap: 7.00,   pOther: 0.00, note: '2023 Q4' },
      { exDate: '2024-03-18', amt: 0.66, p54c: 6.10,  pEq: 80.30, pCap: 13.60,  pOther: 0.00, note: '2024 Q1' },
      { exDate: '2024-06-24', amt: 0.70, p54c: 35.00, pEq: 42.00, pCap: 23.00,  pOther: 0.00, note: '2024 Q2' },
      { exDate: '2024-09-23', amt: 0.72, p54c: 7.50,  pEq: 37.64, pCap: 54.86,  pOther: 0.00, note: '2024 Q3' },
      { exDate: '2024-12-20', amt: 0.72, p54c: 25.00, pEq: 41.67, pCap: 33.33,  pOther: 0.00, note: '2024 Q4' },
      { exDate: '2025-03-18', amt: 0.72, p54c: 36.11, pEq: 0.00,  pCap: 63.89,  pOther: 0.00, note: '2025 Q1' },
      { exDate: '2025-06-17', amt: 0.72, p54c: 13.47, pEq: 68.89, pCap: 17.64,  pOther: 0.00, note: '2025 Q2' },
      { exDate: '2025-09-16', amt: 0.54, p54c: 89.07, pEq: 10.93, pCap: 0.00,   pOther: 0.00, note: '2025 Q3' },
      { exDate: '2025-12-16', amt: 0.54, p54c: 100.00,pEq: 0.00,  pCap: 0.00,   pOther: 0.00, note: '2025 Q4' },
      { exDate: '2026-03-17', amt: 0.78, p54c: 0.00,  pEq: 0.00,  pCap: 100.00, pOther: 0.00, note: '2026 Q1' },
      { exDate: '2026-06-16', amt: 1.00, p54c: 0.00,  pEq: 0.00,  pCap: 100.00, pOther: 0.00, note: '2026 Q2' },
      { exDate: '2026-09-16', amt: 1.10, p54c: 0.00,  pEq: 0.00,  pCap: 100.00, pOther: 0.00, note: '2026 Q3' },
      { exDate: '2026-12-16', amt: 1.25, p54c: 0.00,  pEq: 0.00,  pCap: 100.00, pOther: 0.00, note: '2026 Q4 預估' }
    ]
  };

  // 00919 115 年上半年度（2026H1）官方會計師核閱財報真實基準（單位：新台幣元）
  const SEED_00919_2026H1 = {
    period_id: '2026H1',
    report_type: 'H1',
    par_value: 15.0,
    end_nav_total: 535732000000,
    end_nav_unit: 29.66,
    end_units_lots: 18062441,
    official_b_unit: 1.70,
    beg_nav_total: 415273000000,
    raw_net_inv_inc: 7328000000,
    raw_dist_total: 32423000000,
    raw_realized_gain: 84888000000,
    raw_unrealized_chg: 70511000000,
    raw_redemption: -91550000000,
    raw_cap_acct_net: 145554000000, // 4152.73 + 73.28 - 324.23 + 1455.54 = 5357.32 億 (audit_diff = 0)
    qA_amt: 0.78,
    qA_cap_pct: 100,
    qB_amt: 1.00,
    qB_cap_pct: 100,
    init_realized_twd: 0,
    target_q_cap_dist: 0.60,
    note: '115年上半年度會計師核閱財報（官方基準）'
  };

  let divCompDb = null;
  let divCompLoaded = false;
  let divCompUpdatedAt = '';
  let editorState = { open: false, editIndex: -1, parseStatus: '' };
  let compTableExpanded = false;

  function normCode(raw) {
    return String(raw || '').trim().toUpperCase().replace(/\.(TW|TWO)$/i, '');
  }

  function num(v, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function fmtMoneyYi(twd) {
    if (!Number.isFinite(twd)) return '--';
    const yi = twd / 1e8;
    const sign = yi > 0 ? '+' : (yi < 0 ? '-' : '');
    return `${sign}$${Math.abs(yi).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 億`;
  }

  function fmtMoneyYiUnsigned(twd) {
    if (!Number.isFinite(twd)) return '--';
    const yi = twd / 1e8;
    return `$${yi.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 億`;
  }

  function fmtUnit(v, digits = 2) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '--';
    return `$${v.toFixed(digits)}`;
  }

  function fmtPct(v, digits = 1) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '--';
    return `${v.toFixed(digits)}%`;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function ensureTargetReservoir(target) {
    if (!target) return null;
    if (!target.capReservoir || typeof target.capReservoir !== 'object') {
      target.capReservoir = {
        collapsed: false,
        parValue: 15.0,
        targetQCapDist: 0.60,
        records: []
      };
    }
    if (!Array.isArray(target.capReservoir.records)) target.capReservoir.records = [];
    if (!Number.isFinite(Number(target.capReservoir.parValue)) || Number(target.capReservoir.parValue) <= 0) {
      target.capReservoir.parValue = 15.0;
    }
    if (!Number.isFinite(Number(target.capReservoir.targetQCapDist)) || Number(target.capReservoir.targetQCapDist) <= 0) {
      target.capReservoir.targetQCapDist = 0.60;
    }
    return target.capReservoir;
  }

  // 取得某標的歷次配息組成（優先讀取外部 etf_div_composition_db.json，再回退內建基準）
  function getDivCompositionList(code) {
    const c = normCode(code);
    if (!c) return [];
    const ext = (divCompDb && divCompDb.items && Array.isArray(divCompDb.items[c])) ? divCompDb.items[c] : [];
    const seed = Array.isArray(BUILTIN_DIV_COMP_SEED[c]) ? BUILTIN_DIV_COMP_SEED[c] : [];
    if (ext.length === 0) return seed.map(x => ({ ...x }));
    // 以 exDate 合併去重（外部 JSON 優先）
    const map = new Map();
    seed.forEach(x => { if (x && x.exDate) map.set(x.exDate, { ...x }); });
    ext.forEach(x => { if (x && x.exDate) map.set(x.exDate, { ...x }); });
    return Array.from(map.values()).sort((a, b) => String(a.exDate).localeCompare(String(b.exDate)));
  }

  // 計算某期別 (如 2026H1 / 2026H2) 的加權配息組成摘要（支援月配/雙月/季配/半年配）
  function summarizeDivCompForPeriod(code, periodId) {
    const m = /^(\d{4})H([12])$/i.exec(String(periodId || '').trim());
    if (!m) return null;
    const yr = Number(m[1]);
    const half = Number(m[2]);
    const list = getDivCompositionList(code).filter(row => {
      const dm = /^(\d{4})-(\d{2})/.exec(String(row.exDate || ''));
      if (!dm) return false;
      const ry = Number(dm[1]);
      const rm = Number(dm[2]);
      return ry === yr && (half === 1 ? rm <= 6 : rm >= 7);
    });
    if (list.length === 0) return null;
    let totAmt = 0, capAmt = 0, c54Amt = 0, eqAmt = 0;
    list.forEach(r => {
      const a = Math.max(0, num(r.amt, 0));
      totAmt += a;
      capAmt += a * (num(r.pCap, 0) / 100);
      c54Amt += a * (num(r.p54c, 0) / 100);
      eqAmt  += a * (num(r.pEq, 0) / 100);
    });
    const capPct = totAmt > 0 ? (capAmt / totAmt) * 100 : 0;
    const c54Pct = totAmt > 0 ? (c54Amt / totAmt) * 100 : 0;
    return {
      count: list.length,
      totAmt,
      capAmt,
      capPct,
      c54Pct,
      rows: list
    };
  }

  // 計算近 12 個月加權 54C 比例（供一鍵覆寫 SYS_08 單標的 54C 佔比）
  function calcTrailing12m54c(code) {
    const list = getDivCompositionList(code);
    if (list.length === 0) return null;
    const latestDate = list[list.length - 1].exDate;
    const latestMs = Date.parse(latestDate);
    const cutoffMs = Number.isFinite(latestMs) ? (latestMs - 366 * 86400 * 1000) : 0;
    const recent = list.filter(r => {
      const ms = Date.parse(r.exDate);
      return Number.isFinite(ms) ? ms >= cutoffMs : true;
    });
    let tot = 0, c54 = 0, cap = 0, eq = 0;
    recent.forEach(r => {
      const a = Math.max(0, num(r.amt, 0));
      tot += a;
      c54 += a * (num(r.p54c, 0) / 100);
      cap += a * (num(r.pCap, 0) / 100);
      eq  += a * (num(r.pEq, 0) / 100);
    });
    if (tot <= 0) return null;
    return {
      count: recent.length,
      totAmt: tot,
      p54c: (c54 / tot) * 100,
      pCap: (cap / tot) * 100,
      pEq:  (eq / tot) * 100,
      latestDate
    };
  }

  // 核心 5 步水庫時間軸計算引擎（完全對齊《已實現資本利得預估.txt》）
  function computeReservoirTimeline(records, opts = {}) {
    const defaultPar = num(opts.parValue, 15.0);
    const defaultTargetQ = num(opts.targetQCapDist, 0.60);
    const sorted = [...(records || [])]
      .filter(r => r && r.period_id)
      .sort((a, b) => String(a.period_id).localeCompare(String(b.period_id)));

    const h1ByYear = new Map();
    let prevEndRealizedTwd = 0;
    let prevUnitB = 0;
    let prevUnits = 0;

    return sorted.map((rec, idx) => {
      const pid = String(rec.period_id || '').trim().toUpperCase();
      const ym = /^(\d{4})H([12])$/.exec(pid);
      const yr = ym ? ym[1] : pid.slice(0, 4);
      const rType = (String(rec.report_type || '').toUpperCase() === 'FY' || (ym && ym[2] === '2')) ? 'FY' : 'H1';
      const par = num(rec.par_value, defaultPar);

      const begNav = num(rec.beg_nav_total, 0);
      const endNav = num(rec.end_nav_total, 0);
      const endNavUnit = num(rec.end_nav_unit, 0);
      const rawNetInv = num(rec.raw_net_inv_inc, 0);
      const rawDist = Math.abs(num(rec.raw_dist_total, 0));
      const rawRealized = num(rec.raw_realized_gain, 0);
      const rawUnrealChg = num(rec.raw_unrealized_chg, 0);
      const rawRedemp = num(rec.raw_redemption, 0);
      const rawCapAcctNet = num(rec.raw_cap_acct_net, 0);

      // Step 1: 財報勾稽防呆
      // audit_diff = beg_nav_total + raw_net_inv_inc - raw_dist_total + raw_cap_acct_net - end_nav_total
      const auditDiff = begNav + rawNetInv - rawDist + rawCapAcctNet - endNav;
      // 允許極小四捨五入容忍度（如億元單位換算到小數第二位時 <= 0.005% 或 <= 1000 元）
      const auditTol = Math.max(1000, Math.abs(endNav) * 0.00001);
      const auditOk = Math.abs(auditDiff) <= auditTol;

      // 流通張數與總單位數 U_t
      let endLots = num(rec.end_units_lots, 0);
      if (endLots <= 0 && endNav > 0 && endNavUnit > 0) {
        endLots = endNav / (endNavUnit * 1000);
      }
      const U_t = endLots * 1000;

      // Step 2: 單期流量還原 (H1 直接採用；FY 減去同年 H1)
      let pNetInv = rawNetInv;
      let pDist = rawDist;
      let pRealized = rawRealized;
      let pUnrealChg = rawUnrealChg;
      let pairedH1Found = true;

      if (rType === 'H1') {
        h1ByYear.set(yr, {
          raw_net_inv_inc: rawNetInv,
          raw_dist_total: rawDist,
          raw_realized_gain: rawRealized,
          raw_unrealized_chg: rawUnrealChg
        });
      } else if (rType === 'FY') {
        const h1 = h1ByYear.get(yr);
        if (h1) {
          pNetInv = rawNetInv - h1.raw_net_inv_inc;
          pDist = rawDist - h1.raw_dist_total;
          pRealized = rawRealized - h1.raw_realized_gain;
          pUnrealChg = rawUnrealChg - h1.raw_unrealized_chg;
        } else {
          pairedH1Found = false;
        }
      }

      // Step 3: 拆出當期資本利得配息流出
      const qA_amt = Math.max(0, num(rec.qA_amt, 0));
      const qA_pct = Math.max(0, Math.min(100, num(rec.qA_cap_pct, 0))) / 100;
      const qB_amt = Math.max(0, num(rec.qB_amt, 0));
      const qB_pct = Math.max(0, Math.min(100, num(rec.qB_cap_pct, 0))) / 100;
      const distTotalUnit = qA_amt + qB_amt;
      const distCapUnit = (qA_amt * qA_pct) + (qB_amt * qB_pct);
      const capDistRatio = distTotalUnit > 0 ? (distCapUnit / distTotalUnit) : 0;

      const pDistCapTwd = pDist * capDistRatio;
      const pNetRealizedTwd = pRealized - pDistCapTwd;
      // 同步檢核：股息水庫 (B / 54C) 單期淨增減
      const pDistDivTwd = pDist * (1 - capDistRatio);
      const pNetDivTwd = pNetInv - pDistDivTwd;

      // Step 4: 雙口徑滾存
      const initTwd = (idx === 0) ? num(rec.init_realized_twd, 0) : prevEndRealizedTwd;
      const endRealizedTwd = initTwd + pNetRealizedTwd;
      const estRealizedUnitA = U_t > 0 ? (endRealizedTwd / U_t) : 0;

      const initUnitB = (idx === 0) ? (U_t > 0 ? (num(rec.init_realized_twd, 0) / U_t) : 0) : prevUnitB;
      const pRealizedUnit = U_t > 0 ? (pRealized / U_t) : 0;
      const estRealizedUnitB = initUnitB + pRealizedUnit - distCapUnit;

      const unitDilutionRatio = (idx > 0 && prevUnits > 0 && U_t > 0) ? ((U_t / prevUnits) - 1) : null;

      // Step 5: 對照官方 C 反推未實現 ＋ 契約防呆
      const hasOfficialB = rec.official_b_unit !== '' && rec.official_b_unit !== null && rec.official_b_unit !== undefined && Number.isFinite(Number(rec.official_b_unit));
      const officialB = hasOfficialB ? num(rec.official_b_unit, 0) : null;
      const officialC = (endNavUnit > 0 && officialB !== null) ? (endNavUnit - par - officialB) : null;
      const estUnrealizedUnitA = (officialC !== null) ? (officialC - estRealizedUnitA) : null;
      const estUnrealizedUnitB = (officialC !== null) ? (officialC - estRealizedUnitB) : null;

      const lockDeductionA = (estUnrealizedUnitA !== null && estUnrealizedUnitA < 0) ? estUnrealizedUnitA : 0;
      const lockDeductionB = (estUnrealizedUnitB !== null && estUnrealizedUnitB < 0) ? estUnrealizedUnitB : 0;
      const distributableCapA = Math.max(0, estRealizedUnitA + lockDeductionA);
      const distributableCapB = Math.max(0, estRealizedUnitB + lockDeductionB);

      const targetQ = num(rec.target_q_cap_dist, defaultTargetQ) || 0.60;
      const runwayQA = targetQ > 0 ? (distributableCapA / targetQ) : 0;
      const runwayQB = targetQ > 0 ? (distributableCapB / targetQ) : 0;

      // 反算「實質可配已實現佔官方 C 的實際比例 %」（供覆寫 SYS_08 資本損益採計 %）
      const impliedCapRatioA = (officialC !== null && officialC > 0)
        ? Math.max(0, Math.min(100, (distributableCapA / officialC) * 100))
        : null;
      const impliedCapRatioB = (officialC !== null && officialC > 0)
        ? Math.max(0, Math.min(100, (distributableCapB / officialC) * 100))
        : null;

      prevEndRealizedTwd = endRealizedTwd;
      prevUnitB = estRealizedUnitB;
      prevUnits = U_t;

      return {
        raw: rec,
        idx,
        period_id: pid,
        report_type: rType,
        pairedH1Found,
        auditDiff,
        auditOk,
        endLots,
        U_t,
        pNetInv,
        pDist,
        pRealized,
        pRealizedUnit,
        pUnrealChg,
        rawRedemp,
        distTotalUnit,
        distCapUnit,
        capDistRatio,
        pDistCapTwd,
        pNetRealizedTwd,
        pNetDivTwd,
        endRealizedTwd,
        estRealizedUnitA,
        estRealizedUnitB,
        unitDilutionRatio,
        officialB,
        officialC,
        estUnrealizedUnitA,
        estUnrealizedUnitB,
        isLockedByUnrealizedLoss: lockDeductionA < 0,
        distributableCapA,
        distributableCapB,
        targetQ,
        runwayQA,
        runwayQB,
        impliedCapRatioA,
        impliedCapRatioB
      };
    });
  }

  // 載入外部 etf_div_composition_db.json
  async function loadDivCompositionDb(force = false) {
    if (divCompLoaded && !force) return divCompDb;
    try {
      const resp = await fetch(`${DIV_COMP_DB_URL}?_t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        const parsed = await resp.json();
        if (parsed && parsed.items) {
          divCompDb = parsed;
          divCompUpdatedAt = parsed.updatedAt || '';
        }
      }
    } catch (e) {
      // 離線或尚未上傳 JSON 時安靜回退內建基準
    }
    divCompLoaded = true;
    return divCompDb;
  }

  // Lazy-load pdf.js (只在拖拉或上傳 PDF 時載入)
  function ensurePdfJs() {
    if (global.pdfjsLib) return Promise.resolve(global.pdfjsLib);
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = PDFJS_CDN;
      s.async = true;
      s.onload = () => {
        if (global.pdfjsLib) {
          global.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
          resolve(global.pdfjsLib);
        } else {
          reject(new Error('pdf.js 載入失敗'));
        }
      };
      s.onerror = () => reject(new Error('無法連線載入 pdf.js，請改用下方文字貼上解析'));
      document.head.appendChild(s);
    });
  }

  // 解析財報文字（支援 MOPS 台灣基金《淨資產價值變動表》各種會計師排版與元/仟元自動偵測）
  function parseFinancialReportText(rawText) {
    const text = String(rawText || '').replace(/\r/g, '\n');
    const cleanLines = text.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const fullStr = cleanLines.join('\n');

    // 偵測金額單位（仟元 / 千元 vs. 新台幣元）
    const isThousand = /單位\s*[:：]?\s*新[臺台]幣\s*[仟千]元/i.test(fullStr);
    const unitMult = isThousand ? 1000 : 1;

    // 偵測年度與半年度
    let periodId = '';
    let reportType = 'H1';
    const rocHalf = /民國\s*(\d{2,3})\s*(?:及\s*\d{2,3}\s*)?年(?:上半年度|1月1日至6月30日|一月一日至六月三十日)/.exec(fullStr);
    const rocFull = /民國\s*(\d{2,3})\s*(?:及\s*\d{2,3}\s*)?年度/.exec(fullStr);
    if (rocHalf) {
      periodId = `${Number(rocHalf[1]) + 1911}H1`;
      reportType = 'H1';
    } else if (rocFull) {
      periodId = `${Number(rocFull[1]) + 1911}H2`;
      reportType = 'FY';
    }

    // 擷取數字工具（抓該列第一個金額欄位：財報通常左側是本期、右側是去年同期）
    const parseSignedNum = (token) => {
      if (!token) return null;
      const isNeg = /^\(.*\)$/.test(token) || /^-/.test(token);
      const cleaned = token.replace(/[(),$\s]/g, '');
      const val = Number(cleaned);
      if (!Number.isFinite(val)) return null;
      return isNeg ? -Math.abs(val) : val;
    };

    const findAmountByRegex = (regexList) => {
      for (const re of regexList) {
        for (const ln of cleanLines) {
          if (re.test(ln)) {
            const after = ln.replace(re, '');
            const matches = after.match(/\(?-?\d{1,3}(?:,\d{3})+(?:\.\d+)?\)?|\(?-?\d{5,}(?:\.\d+)?\)?/g);
            if (matches && matches.length > 0) {
              const v = parseSignedNum(matches[0]);
              if (v !== null) return v * unitMult;
            }
          }
        }
      }
      return null;
    };

    const beg_nav_total = findAmountByRegex([/期初淨資產(?:總額)?/]);
    const raw_net_inv_inc = findAmountByRegex([/本期淨投資(?:利益|損益|收益)/, /淨投資(?:利益|損益)/]);
    const raw_dist_total_signed = findAmountByRegex([/(?:本期)?收益分配(?:\s*[-－]|\s|$)/, /分配收益/]);
    const raw_realized_gain = findAmountByRegex([/(?:本期)?已實現資本(?:利得|損益)(?!平準)/, /已實現資本(?:利得|損益)/]);
    const raw_unrealized_chg = findAmountByRegex([/(?:本期)?未實現資本(?:利得|損益)變動/, /未實現資本(?:利得|損益)(?:淨)?變動/]);
    const raw_redemption_signed = findAmountByRegex([/買回受益權單位(?:價款)?/]);
    const raw_cap_acct_net = findAmountByRegex([/(?:本期)?資本帳戶(?:淨)?變動/, /資本帳戶合計/]);
    const end_nav_total = findAmountByRegex([/期末淨資產(?:總額)?/]);

    // 抓取每單位淨資產（小數點數字如 29.66）
    let end_nav_unit = null;
    for (const ln of cleanLines) {
      if (/每單位(?:平均)?淨資產|每受益權單位淨資產/.test(ln)) {
        const m = ln.match(/(\d{1,4}\.\d{2,4})/);
        if (m) { end_nav_unit = Number(m[1]); break; }
      }
    }

    const foundCount = [beg_nav_total, raw_net_inv_inc, raw_dist_total_signed, raw_realized_gain, raw_cap_acct_net, end_nav_total]
      .filter(v => v !== null).length;

    return {
      isThousand,
      period_id: periodId,
      report_type: reportType,
      beg_nav_total,
      raw_net_inv_inc,
      raw_dist_total: raw_dist_total_signed !== null ? Math.abs(raw_dist_total_signed) : null,
      raw_realized_gain,
      raw_unrealized_chg,
      raw_redemption: raw_redemption_signed !== null ? -Math.abs(raw_redemption_signed) : null,
      raw_cap_acct_net,
      end_nav_total,
      end_nav_unit,
      foundCount
    };
  }

  async function extractPdfText(file) {
    const pdfjs = await ensurePdfJs();
    const buf = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: buf }).promise;
    const maxPages = Math.min(doc.numPages, 25); // 淨資產價值變動表通常在前 15 頁內
    const parts = [];
    for (let p = 1; p <= maxPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      // 依 Y 座標群組同一列文字，避免表格數字與科目錯行
      const rowsByY = new Map();
      tc.items.forEach(it => {
        const y = Math.round((it.transform && it.transform[5]) ? it.transform[5] / 3 : 0);
        if (!rowsByY.has(y)) rowsByY.set(y, []);
        rowsByY.get(y).push({ x: (it.transform && it.transform[4]) || 0, str: it.str || '' });
      });
      const ys = Array.from(rowsByY.keys()).sort((a, b) => b - a);
      ys.forEach(y => {
        const row = rowsByY.get(y).sort((a, b) => a.x - b.x).map(i => i.str).join(' ');
        if (row.trim()) parts.push(row.trim());
      });
    }
    return parts.join('\n');
  }

  function getHostTarget() {
    if (typeof global.getCurrentTarget === 'function') return global.getCurrentTarget();
    return null;
  }

  function saveHostState() {
    if (typeof global.scheduleSaveToLocalStorage === 'function') global.scheduleSaveToLocalStorage();
    else if (typeof global.saveToLocalStorage === 'function') global.saveToLocalStorage();
  }

  // 主渲染入口：掛載於 SYS_08 單一標的頁面 #targetReservoirPanel
  function renderTargetReservoirPanel() {
    const mount = document.getElementById('targetReservoirPanel');
    const target = getHostTarget();
    if (!mount || !target) return;

    const code = normCode(target.code);
    const res = ensureTargetReservoir(target);
    const timeline = computeReservoirTimeline(res.records, {
      parValue: res.parValue,
      targetQCapDist: res.targetQCapDist
    });
    const latest = timeline.length > 0 ? timeline[timeline.length - 1] : null;
    const compList = getDivCompositionList(code);
    const t12 = calcTrailing12m54c(code);

    const headerSummaryBadge = latest
      ? `<span class="px-2 py-0.5 rounded bg-amber-900/60 text-amber-200 border border-amber-500/40 text-[11px] font-mono font-bold">口徑A ${fmtUnit(latest.distributableCapA)} ｜ 口徑B ${fmtUnit(latest.distributableCapB)} ｜ 續航 ${latest.runwayQA.toFixed(1)} 季</span>`
      : `<span class="px-2 py-0.5 rounded bg-[#3b5245] text-stone-200 border border-[#5e7568] text-[11px] font-mono">尚未建立財報基準（支援 PDF 拖拉解析）</span>`;

    const bodyHidden = res.collapsed ? 'hidden' : '';

    // KPI 4 格總覽
    const kpiHtml = latest ? `
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="bg-[#f2eee8] rounded-md p-3 border border-[#d3ccc0]">
          <div class="flex items-center justify-between text-[11px] text-[#5e7568] font-semibold">
            <span>口徑 A：保守稀釋地板 (${latest.period_id})</span>
            <span class="px-1.5 py-0.2 rounded text-[10px] font-mono ${latest.auditOk ? 'bg-emerald-100 text-[#21613e]' : 'bg-rose-100 text-[#b8334a]'}">${latest.auditOk ? '勾稽 $0' : '有誤差'}</span>
          </div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-xl font-bold font-mono text-[#222e27]">${fmtUnit(latest.distributableCapA)}</span>
            <span class="text-[11px] text-[#5e7568] font-mono">餘 ${fmtMoneyYiUnsigned(latest.endRealizedTwd)}</span>
          </div>
          <div class="mt-1 text-[10.5px] text-[#5e7568]">
            ${latest.impliedCapRatioA !== null ? `實質已實現佔官方 C 約 <strong class="text-[#c86f32] font-mono">${latest.impliedCapRatioA.toFixed(1)}%</strong>` : '補填官方 B 後自動反算佔比'}
          </div>
        </div>

        <div class="bg-[#f2eee8] rounded-md p-3 border border-[#d3ccc0]">
          <div class="text-[11px] text-[#5e7568] font-semibold">口徑 B：每單位中性平準</div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-xl font-bold font-mono text-[#3b5245]">${fmtUnit(latest.distributableCapB)}</span>
            <span class="text-[11px] text-[#5e7568] font-mono">${latest.unitDilutionRatio !== null ? `張數 ${latest.unitDilutionRatio >= 0 ? '+' : ''}${(latest.unitDilutionRatio * 100).toFixed(1)}%` : '首期基準'}</span>
          </div>
          <div class="mt-1 text-[10.5px] text-[#5e7568]">
            單期新實現 ${fmtMoneyYi(latest.pRealized)}（${fmtUnit(latest.pRealizedUnit)}/單位）
          </div>
        </div>

        <div class="bg-[#f2eee8] rounded-md p-3 border border-[#d3ccc0]">
          <div class="flex items-center justify-between text-[11px] text-[#5e7568] font-semibold">
            <span>官方 C vs. 反推未實現</span>
            <span class="px-1.5 py-0.2 rounded text-[10px] font-bold ${latest.isLockedByUnrealizedLoss ? 'bg-rose-100 text-[#b8334a]' : 'bg-emerald-100 text-[#21613e]'}">${latest.isLockedByUnrealizedLoss ? '觸發扣抵鎖死' : '未觸發扣抵'}</span>
          </div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-xl font-bold font-mono text-[#222e27]">${fmtUnit(latest.estUnrealizedUnitA)}</span>
            <span class="text-[11px] text-[#5e7568] font-mono">官方 C ${fmtUnit(latest.officialC)}</span>
          </div>
          <div class="mt-1 text-[10.5px] text-[#5e7568]">
            契約防呆：未實現 &lt; 0 時強制扣抵可配額度
          </div>
        </div>

        <div class="bg-[#fcf3eb]/80 rounded-md p-3 border border-[#c86f32]/40">
          <div class="flex items-center justify-between text-[11px] text-[#8c4e20] font-bold">
            <span>資本利得續航力 (目標 $${latest.targetQ.toFixed(2)}/季)</span>
          </div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-xl font-bold font-mono text-[#c86f32]">${latest.runwayQA.toFixed(1)}～${latest.runwayQB.toFixed(1)} 季</span>
          </div>
          <div class="mt-1 text-[10.5px] text-[#8c4e20]">
            股息水庫(B)當期淨變動：${fmtMoneyYi(latest.pNetDivTwd)}
          </div>
        </div>
      </div>` : `
      <div class="bg-[#f2eee8] rounded-md p-4 border border-dashed border-[#c5bba9] text-xs text-[#4e5f56] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div class="font-bold text-[#222e27] mb-1">尚未為 <span class="font-mono text-[#c86f32]">${escapeHtml(code || '此標的')}</span> 建立半年期財報水庫紀錄</div>
          <div>點右側「新增／上傳財報 PDF」即可拖拉 MOPS 基金年報／半年報自動擷取欄位並跑 <span class="font-mono font-bold">audit_diff = 0</span> 防呆驗算，算出真實已實現比例取代盲猜 20%。</div>
        </div>
        <div class="flex flex-wrap gap-2 shrink-0">
          ${code === '00919' ? `<button type="button" onclick="Sys08Reservoir.loadSeed00919()" class="px-3 py-1.5 rounded bg-[#c86f32] hover:bg-[#b05d24] text-white font-bold text-xs transition">📥 載入 00919 115H1 官方基準</button>` : ''}
          <button type="button" onclick="Sys08Reservoir.openEditor(-1)" class="px-3 py-1.5 rounded bg-[#3b5245] hover:bg-[#222e27] text-white font-bold text-xs transition">➕ 新增／上傳財報 PDF</button>
        </div>
      </div>`;

    // 工具列 + 一鍵覆寫 SYS_08 按鈕
    const actionBarHtml = `
      <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" onclick="Sys08Reservoir.openEditor(-1)" class="px-2.5 py-1 rounded bg-[#3b5245] hover:bg-[#222e27] text-white text-xs font-bold transition inline-flex items-center gap-1">
            <i class="fa-solid fa-file-pdf"></i> 新增／上傳財報 PDF
          </button>
          ${code === '00919' && timeline.length === 0 ? `
            <button type="button" onclick="Sys08Reservoir.loadSeed00919()" class="px-2.5 py-1 rounded bg-[#fcf3eb] hover:bg-[#f5e3d1] text-[#8c4e20] border border-[#c86f32]/40 text-xs font-bold transition">
              📥 載入 00919 115H1 基準
            </button>` : ''}
          ${latest && latest.impliedCapRatioA !== null ? `
            <button type="button" onclick="Sys08Reservoir.applyImpliedCapRatio('A')" class="px-2.5 py-1 rounded bg-[#c86f32] hover:bg-[#a95a25] text-white text-xs font-bold transition" title="將口徑 A 保守已實現佔官方 C 比例 (${latest.impliedCapRatioA.toFixed(1)}%) 一鍵寫入上方「單標的資本損益採計覆寫 (%)」">
              ⚡ 套用口徑 A 比例 (${latest.impliedCapRatioA.toFixed(1)}%) 至配息預估
            </button>` : ''}
          ${t12 ? `
            <button type="button" onclick="Sys08Reservoir.applyTrailing54c()" class="px-2.5 py-1 rounded bg-[#eef4f0] hover:bg-[#dce8e0] text-[#21613e] border border-[#3b5245]/30 text-xs font-bold transition" title="依近 12 個月實證配息組成 (${t12.count} 期加權)，將 54C 佔比 (${t12.p54c.toFixed(1)}%) 寫入「單標的 54C 佔比覆寫 (%)」">
              ⚡ 套用近 12 月 54C (${t12.p54c.toFixed(1)}%)
            </button>` : ''}
        </div>
        <div class="flex items-center gap-2 text-[11px] text-[#5e7568]">
          <span>配息組成庫：${compList.length > 0 ? `<strong class="text-[#21613e] font-mono">${compList.length} 期</strong>` : '無紀錄'}${divCompUpdatedAt ? ` (${escapeHtml(divCompUpdatedAt)})` : ''}</span>
          <button type="button" onclick="Sys08Reservoir.toggleCompTable()" class="underline hover:text-[#c86f32] font-semibold">
            ${compTableExpanded ? '收合配息組成明細' : '檢視歷次配息組成'}
          </button>
        </div>
      </div>`;

    // 半年期財報水庫紀錄表
    const tableHtml = timeline.length > 0 ? `
      <div class="overflow-x-auto rounded-md border border-[#d3ccc0] bg-white">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-[#f2eee8] text-[#3b5245] border-b border-[#d3ccc0]">
            <tr>
              <th class="py-2 px-2.5 whitespace-nowrap">期別 / 類型</th>
              <th class="py-2 px-2 text-center whitespace-nowrap">財報勾稽</th>
              <th class="py-2 px-2 text-right whitespace-nowrap">單期已實現</th>
              <th class="py-2 px-2 text-right whitespace-nowrap">資本利得配息</th>
              <th class="py-2 px-2 text-right whitespace-nowrap">期末張數 / 稀釋</th>
              <th class="py-2 px-2 text-right whitespace-nowrap">口徑 A (保守)</th>
              <th class="py-2 px-2 text-right whitespace-nowrap">口徑 B (中性)</th>
              <th class="py-2 px-2 text-right whitespace-nowrap">官方 C / 未實現</th>
              <th class="py-2 px-2 text-right whitespace-nowrap">續航季數</th>
              <th class="py-2 px-2 text-center whitespace-nowrap">操作</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#e6e1d8]">
            ${timeline.map(row => `
              <tr class="hover:bg-[#faf8f5]">
                <td class="py-2 px-2.5 font-mono font-bold text-[#222e27] whitespace-nowrap">
                  ${escapeHtml(row.period_id)}
                  <span class="ml-1 px-1 py-0.2 rounded text-[10px] ${row.report_type === 'FY' ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' : 'bg-stone-100 text-stone-700 border border-stone-300'}">${row.report_type}</span>
                  ${row.report_type === 'FY' && !row.pairedH1Found ? '<div class="text-[9.5px] font-sans font-normal text-amber-700">⚠ 未配對同年 H1</div>' : ''}
                </td>
                <td class="py-2 px-2 text-center whitespace-nowrap">
                  ${row.auditOk
                    ? '<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-[#21613e] border border-emerald-200 text-[10px] font-bold">✓ $0</span>'
                    : `<span class="px-1.5 py-0.5 rounded bg-rose-50 text-[#b8334a] border border-rose-200 text-[10px] font-bold" title="勾稽誤差 ${fmtMoneyYi(row.auditDiff)}">✕ 誤差</span>`}
                </td>
                <td class="py-2 px-2 text-right font-mono whitespace-nowrap">
                  <div class="font-bold ${row.pRealized >= 0 ? 'text-[#21613e]' : 'text-[#b8334a]'}">${fmtMoneyYi(row.pRealized)}</div>
                  <div class="text-[10px] text-[#5e7568]">${fmtUnit(row.pRealizedUnit)}/單位</div>
                </td>
                <td class="py-2 px-2 text-right font-mono whitespace-nowrap">
                  <div>${fmtMoneyYiUnsigned(row.pDistCapTwd)}</div>
                  <div class="text-[10px] text-[#5e7568]">名目 ${fmtUnit(row.distCapUnit)} (${(row.capDistRatio * 100).toFixed(0)}%)</div>
                </td>
                <td class="py-2 px-2 text-right font-mono whitespace-nowrap">
                  <div>${(row.endLots / 10000).toFixed(2)} 萬張</div>
                  <div class="text-[10px] ${row.unitDilutionRatio > 0 ? 'text-amber-700' : 'text-[#5e7568]'}">${row.unitDilutionRatio !== null ? `${row.unitDilutionRatio >= 0 ? '+' : ''}${(row.unitDilutionRatio * 100).toFixed(1)}%` : '--'}</div>
                </td>
                <td class="py-2 px-2 text-right font-mono whitespace-nowrap">
                  <div class="font-bold text-[#222e27]">${fmtUnit(row.distributableCapA)}</div>
                  <div class="text-[10px] text-[#5e7568]">${row.impliedCapRatioA !== null ? `佔 C ${row.impliedCapRatioA.toFixed(1)}%` : '--'}</div>
                </td>
                <td class="py-2 px-2 text-right font-mono whitespace-nowrap">
                  <div class="font-bold text-[#3b5245]">${fmtUnit(row.distributableCapB)}</div>
                  <div class="text-[10px] text-[#5e7568]">${row.impliedCapRatioB !== null ? `佔 C ${row.impliedCapRatioB.toFixed(1)}%` : '--'}</div>
                </td>
                <td class="py-2 px-2 text-right font-mono whitespace-nowrap">
                  <div>C: ${fmtUnit(row.officialC)}</div>
                  <div class="text-[10px] ${row.estUnrealizedUnitA !== null && row.estUnrealizedUnitA < 0 ? 'text-[#b8334a] font-bold' : 'text-[#5e7568]'}">未實現: ${fmtUnit(row.estUnrealizedUnitA)}</div>
                </td>
                <td class="py-2 px-2 text-right font-mono font-bold text-[#c86f32] whitespace-nowrap">
                  ${row.runwayQA.toFixed(1)}～${row.runwayQB.toFixed(1)} 季
                </td>
                <td class="py-2 px-2 text-center whitespace-nowrap">
                  <button type="button" onclick="Sys08Reservoir.openEditor(${row.idx})" class="px-1.5 py-0.5 rounded bg-[#f2eee8] hover:bg-[#d3ccc0] text-[#222e27] text-[10px] font-bold mr-1">編輯</button>
                  <button type="button" onclick="Sys08Reservoir.deleteRecord(${row.idx})" class="px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-200 text-[#b8334a] text-[10px] font-bold">刪</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>` : '';

    // 歷次配息組成明細（可展開）
    const compTableHtml = compTableExpanded ? `
      <div class="bg-[#f2eee8]/70 rounded-md p-3 border border-[#d3ccc0] space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="font-bold text-[#222e27]">📊 ${escapeHtml(code)} 歷次配息組成（54C 股利 / 收益平準金 / 76W 資本利得）</span>
          ${t12 ? `<span class="font-mono text-[11px] text-[#3b5245]">近 12 個月加權：54C <strong>${t12.p54c.toFixed(1)}%</strong> ｜ 資本利得 <strong>${t12.pCap.toFixed(1)}%</strong> ｜ 平準金 <strong>${t12.pEq.toFixed(1)}%</strong></span>` : ''}
        </div>
        ${compList.length > 0 ? `
          <div class="overflow-x-auto max-h-56 overflow-y-auto rounded border border-[#d3ccc0] bg-white">
            <table class="w-full text-left border-collapse text-[11px] font-mono">
              <thead class="bg-[#f2eee8] text-[#5e7568] sticky top-0 border-b border-[#d3ccc0]">
                <tr>
                  <th class="py-1.5 px-2">除息日</th>
                  <th class="py-1.5 px-2 text-right">配息金額</th>
                  <th class="py-1.5 px-2 text-right">54C 股利所得</th>
                  <th class="py-1.5 px-2 text-right">收益平準金</th>
                  <th class="py-1.5 px-2 text-right">已實現資本利得</th>
                  <th class="py-1.5 px-2">備註</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-[#ece7df]">
                ${[...compList].reverse().map(c => `
                  <tr class="hover:bg-[#faf8f5]">
                    <td class="py-1 px-2">${escapeHtml(c.exDate)}</td>
                    <td class="py-1 px-2 text-right font-bold">$${num(c.amt).toFixed(3).replace(/0$/, '')}</td>
                    <td class="py-1 px-2 text-right ${num(c.p54c) >= 50 ? 'text-[#b8334a] font-bold' : ''}">${num(c.p54c).toFixed(2)}%</td>
                    <td class="py-1 px-2 text-right">${num(c.pEq).toFixed(2)}%</td>
                    <td class="py-1 px-2 text-right ${num(c.pCap) >= 50 ? 'text-[#21613e] font-bold' : ''}">${num(c.pCap).toFixed(2)}%</td>
                    <td class="py-1 px-2 font-sans text-[#5e7568]">${escapeHtml(c.note || '')}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>` : `<div class="text-xs text-[#5e7568] py-2">目前 <code>etf_div_composition_db.json</code> 尚無 ${escapeHtml(code)} 的歷史配息組成資料；執行 GitHub Actions <code>DIV_COMP</code> 後將自動同步。</div>`}
      </div>` : '';

    // 新增／編輯＋PDF 拖拉解析表單
    const editorHtml = editorState.open ? buildEditorHtml(target, res) : '';

    mount.innerHTML = `
      <div class="bg-[#222e27] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-white cursor-pointer select-none" onclick="Sys08Reservoir.toggleCollapse()">
        <div class="flex items-center gap-2 flex-wrap">
          <i class="fa-solid fa-vault text-[#c86f32]"></i>
          <span class="text-sm font-bold">財報已實現資本利得水庫追蹤與配息組成</span>
          <span class="px-2 py-0.5 rounded bg-[#3b5245] text-amber-200 text-[11px] font-mono font-bold border border-[#5e7568]">${escapeHtml(code || 'ETF')}</span>
          ${headerSummaryBadge}
        </div>
        <div class="flex items-center gap-2 text-xs text-stone-300 no-print">
          <span>${res.collapsed ? '展開水庫模組' : '收合水庫模組'}</span>
          <i class="fa-solid ${res.collapsed ? 'fa-chevron-down' : 'fa-chevron-up'}"></i>
        </div>
      </div>
      <div class="${bodyHidden} p-4 space-y-3 bg-[#faf8f5]">
        ${kpiHtml}
        ${actionBarHtml}
        ${editorHtml}
        ${tableHtml}
        ${compTableHtml}
      </div>`;

    if (editorState.open) {
      updateLiveAuditPreview();
    }
  }

  function buildEditorHtml(target, res) {
    const isEdit = editorState.editIndex >= 0 && res.records[editorState.editIndex];
    const r = isEdit ? res.records[editorState.editIndex] : {
      period_id: '2026H2',
      report_type: 'FY',
      par_value: res.parValue || 15.0,
      end_nav_total: '',
      end_nav_unit: '',
      end_units_lots: '',
      official_b_unit: '',
      beg_nav_total: '',
      raw_net_inv_inc: '',
      raw_dist_total: '',
      raw_realized_gain: '',
      raw_unrealized_chg: '',
      raw_redemption: '',
      raw_cap_acct_net: '',
      qA_amt: '',
      qA_cap_pct: '',
      qB_amt: '',
      qB_cap_pct: '',
      init_realized_twd: 0,
      target_q_cap_dist: res.targetQCapDist || 0.60,
      note: ''
    };
    const f = (id, lbl, val, ph = '', step = 'any') => `
      <div>
        <label class="block text-[10.5px] text-[#5e7568] font-semibold mb-0.5">${lbl}</label>
        <input type="number" step="${step}" id="resIn_${id}" value="${val !== undefined && val !== null ? escapeHtml(val) : ''}" placeholder="${escapeHtml(ph)}" oninput="Sys08Reservoir.updateLiveAuditPreview()" class="w-full input-blue text-[#222e27] py-1 px-2 text-xs font-mono text-right">
      </div>`;

    return `
      <div class="bg-[#f2eee8] rounded-lg p-4 border border-[#c86f32]/50 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#d3ccc0] pb-2">
          <div class="font-bold text-xs text-[#222e27] flex items-center gap-1.5">
            <i class="fa-solid fa-file-arrow-up text-[#c86f32]"></i>
            ${isEdit ? `編輯財報紀錄：${escapeHtml(r.period_id)}` : '新增半年期財報紀錄（支援 MOPS PDF 本地自動解析）'}
          </div>
          <button type="button" onclick="Sys08Reservoir.closeEditor()" class="text-xs text-[#5e7568] hover:text-[#222e27]">✕ 關閉</button>
        </div>

        <!-- PDF 上傳與文字貼上區 -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div class="bg-white rounded-md p-3 border border-dashed border-[#3b5245]/50 flex flex-col justify-between gap-2"
               ondragover="event.preventDefault(); this.classList.add('bg-amber-50')"
               ondragleave="this.classList.remove('bg-amber-50')"
               ondrop="event.preventDefault(); this.classList.remove('bg-amber-50'); Sys08Reservoir.handlePdfDrop(event)">
            <div class="text-xs font-bold text-[#222e27]">① 拖拉或選取 MOPS 基金年報／半年報 PDF</div>
            <div class="text-[11px] text-[#5e7568]">純瀏覽器本地解析，檔案不上傳任何伺服器；自動偵測「新台幣元／仟元」並預填下方欄位。</div>
            <div class="flex items-center gap-2">
              <input type="file" id="resPdfFileInput" accept=".pdf,application/pdf" onchange="Sys08Reservoir.handlePdfFile(this.files[0])" class="text-[11px] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-bold file:bg-[#3b5245] file:text-white hover:file:bg-[#222e27] cursor-pointer">
            </div>
          </div>
          <div class="bg-white rounded-md p-3 border border-[#d3ccc0] flex flex-col gap-1.5">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold text-[#222e27]">② 備援：直接貼上《淨資產價值變動表》文字</span>
              <button type="button" onclick="Sys08Reservoir.parsePastedText()" class="px-2 py-0.5 rounded bg-[#c86f32] text-white text-[10.5px] font-bold hover:bg-[#a95a25]">解析貼上文字</button>
            </div>
            <textarea id="resPasteText" rows="2" placeholder="若 PDF 有加密或掃描，可從財報複製整張《淨資產價值變動表》貼在這裡點「解析貼上文字」..." class="w-full text-[11px] p-1.5 rounded border border-[#d3ccc0] bg-[#faf8f5] font-mono"></textarea>
          </div>
        </div>
        <div id="resParseStatus" class="text-[11px] font-semibold text-[#3b5245] ${editorState.parseStatus ? '' : 'hidden'}">${escapeHtml(editorState.parseStatus)}</div>

        <!-- 基本欄位與自動帶入配息組成 -->
        <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
          <div>
            <label class="block text-[10.5px] text-[#5e7568] font-semibold mb-0.5">期別代號 (如 2026H1)</label>
            <input type="text" id="resIn_period_id" value="${escapeHtml(r.period_id)}" onchange="Sys08Reservoir.autoFillCompForEditorPeriod()" class="w-full input-blue text-[#222e27] py-1 px-2 text-xs font-mono uppercase">
          </div>
          <div>
            <label class="block text-[10.5px] text-[#5e7568] font-semibold mb-0.5">財報類型</label>
            <select id="resIn_report_type" class="w-full input-blue text-[#222e27] py-1 px-2 text-xs font-mono">
              <option value="H1" ${r.report_type === 'H1' ? 'selected' : ''}>H1 (半年報 1-6月)</option>
              <option value="FY" ${r.report_type === 'FY' ? 'selected' : ''}>FY (年報 1-12月累計)</option>
            </select>
          </div>
          ${f('par_value', '發行面額 (元)', r.par_value, '15.00', '0.01')}
          ${f('end_nav_unit', '期末每單位淨值', r.end_nav_unit, '29.66', '0.01')}
          ${f('end_units_lots', '期末流通張數 (留空反推)', r.end_units_lots, '選填', '1')}
          ${f('official_b_unit', '官網收益平準金 B', r.official_b_unit, '1.70', '0.01')}
        </div>

        <!-- 財報原文累計數 (新台幣元) -->
        <div class="pt-1">
          <div class="text-[11px] font-bold text-[#3b5245] mb-1.5">MOPS《淨資產價值變動表》原始累計金額（單位：新台幣「元」）</div>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            ${f('beg_nav_total', '期初淨資產總額 (1/1)', r.beg_nav_total, '如 415273000000', '1')}
            ${f('raw_net_inv_inc', '累計淨投資利益', r.raw_net_inv_inc, '正數', '1')}
            ${f('raw_dist_total', '累計收益分配總額 (填正數)', r.raw_dist_total, '如 32423000000', '1')}
            ${f('raw_cap_acct_net', '累計資本帳戶淨變動', r.raw_cap_acct_net, '勾稽小計', '1')}
            ${f('end_nav_total', '期末淨資產總額', r.end_nav_total, '如 535732000000', '1')}
            ${f('raw_realized_gain', '累計已實現資本損益', r.raw_realized_gain, '獲利正/虧損負', '1')}
            ${f('raw_unrealized_chg', '累計未實現資本損益變動', r.raw_unrealized_chg, '增加正/減少負', '1')}
            ${f('raw_redemption', '累計買回價款 (負數)', r.raw_redemption, '選填', '1')}
          </div>
        </div>

        <!-- 當期配息組成與壓力測試 -->
        <div class="pt-1">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <span class="text-[11px] font-bold text-[#3b5245]">該半年配息組成與壓力測試參數</span>
            <button type="button" onclick="Sys08Reservoir.autoFillCompForEditorPeriod()" class="text-[10.5px] px-2 py-0.5 rounded bg-[#eef4f0] text-[#21613e] border border-[#3b5245]/30 font-bold hover:bg-[#dce8e0]">🔄 從配息組成庫自動帶入本期</button>
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            ${f('qA_amt', '第1次除息金額 (或本期合計)', r.qA_amt, '0.78', '0.001')}
            ${f('qA_cap_pct', '第1次資本利得占比 (%)', r.qA_cap_pct, '100', '0.01')}
            ${f('qB_amt', '第2次除息金額 (無則填0)', r.qB_amt, '1.00', '0.001')}
            ${f('qB_cap_pct', '第2次資本利得占比 (%)', r.qB_cap_pct, '100', '0.01')}
            ${f('init_realized_twd', '首期期初結轉 (元，保守0)', r.init_realized_twd, '0', '1')}
            ${f('target_q_cap_dist', '壓力測試目標單季資本配息', r.target_q_cap_dist, '0.60', '0.01')}
          </div>
        </div>

        <!-- 即時勾稽燈號 + 儲存按鈕 -->
        <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#d3ccc0]">
          <div id="resLiveAuditBox" class="text-xs font-mono font-bold">請輸入財報金額以檢核勾稽誤差</div>
          <div class="flex items-center gap-2">
            <button type="button" onclick="Sys08Reservoir.closeEditor()" class="px-3 py-1.5 rounded bg-white border border-[#d3ccc0] text-xs font-bold text-[#5e7568]">取消</button>
            <button type="button" onclick="Sys08Reservoir.saveEditorRecord()" class="px-4 py-1.5 rounded bg-[#222e27] hover:bg-[#3b5245] text-white text-xs font-bold">💾 儲存此期財報並重算水庫</button>
          </div>
        </div>
      </div>`;
  }

  function readEditorPayload() {
    const g = (id) => {
      const el = document.getElementById(`resIn_${id}`);
      return el ? el.value : '';
    };
    return {
      period_id: String(g('period_id') || '').trim().toUpperCase(),
      report_type: String(g('report_type') || 'H1').toUpperCase(),
      par_value: num(g('par_value'), 15.0),
      end_nav_total: num(g('end_nav_total'), 0),
      end_nav_unit: num(g('end_nav_unit'), 0),
      end_units_lots: g('end_units_lots') !== '' ? num(g('end_units_lots'), 0) : 0,
      official_b_unit: g('official_b_unit') !== '' ? num(g('official_b_unit'), 0) : '',
      beg_nav_total: num(g('beg_nav_total'), 0),
      raw_net_inv_inc: num(g('raw_net_inv_inc'), 0),
      raw_dist_total: Math.abs(num(g('raw_dist_total'), 0)),
      raw_realized_gain: num(g('raw_realized_gain'), 0),
      raw_unrealized_chg: num(g('raw_unrealized_chg'), 0),
      raw_redemption: num(g('raw_redemption'), 0),
      raw_cap_acct_net: num(g('raw_cap_acct_net'), 0),
      qA_amt: num(g('qA_amt'), 0),
      qA_cap_pct: num(g('qA_cap_pct'), 0),
      qB_amt: num(g('qB_amt'), 0),
      qB_cap_pct: num(g('qB_cap_pct'), 0),
      init_realized_twd: num(g('init_realized_twd'), 0),
      target_q_cap_dist: num(g('target_q_cap_dist'), 0.60)
    };
  }

  function updateLiveAuditPreview() {
    const box = document.getElementById('resLiveAuditBox');
    if (!box) return;
    const p = readEditorPayload();
    if (p.end_nav_total <= 0 && p.beg_nav_total <= 0) {
      box.className = 'text-xs font-mono text-[#5e7568]';
      box.textContent = '尚未填入期初／期末淨資產總額';
      return;
    }
    const diff = p.beg_nav_total + p.raw_net_inv_inc - p.raw_dist_total + p.raw_cap_acct_net - p.end_nav_total;
    const tol = Math.max(1000, Math.abs(p.end_nav_total) * 0.00001);
    if (Math.abs(diff) <= tol) {
      box.className = 'text-xs font-mono font-bold text-[#21613e] bg-emerald-50 px-2.5 py-1 rounded border border-emerald-300';
      box.textContent = `🟢 財報勾稽通過：audit_diff = $0（誤差在容許值內，可直接儲存）`;
    } else {
      box.className = 'text-xs font-mono font-bold text-[#b8334a] bg-rose-50 px-2.5 py-1 rounded border border-rose-300';
      box.textContent = `🔴 財報勾稽有誤差：${fmtMoneyYi(diff)}（$${Math.round(diff).toLocaleString()} 元），請核對期初/淨投資/配息/資本帳戶/期末`;
    }
  }

  function applyParsedFieldsToEditor(parsed, sourceLabel) {
    const setVal = (id, val) => {
      if (val === null || val === undefined || val === '') return;
      const el = document.getElementById(`resIn_${id}`);
      if (el) el.value = val;
    };
    setVal('period_id', parsed.period_id);
    setVal('report_type', parsed.report_type);
    setVal('beg_nav_total', parsed.beg_nav_total);
    setVal('raw_net_inv_inc', parsed.raw_net_inv_inc);
    setVal('raw_dist_total', parsed.raw_dist_total);
    setVal('raw_realized_gain', parsed.raw_realized_gain);
    setVal('raw_unrealized_chg', parsed.raw_unrealized_chg);
    setVal('raw_redemption', parsed.raw_redemption);
    setVal('raw_cap_acct_net', parsed.raw_cap_acct_net);
    setVal('end_nav_total', parsed.end_nav_total);
    setVal('end_nav_unit', parsed.end_nav_unit);

    if (parsed.period_id) autoFillCompForEditorPeriod();
    updateLiveAuditPreview();

    const st = document.getElementById('resParseStatus');
    const msg = `✅ ${sourceLabel}完成：擷取到 ${parsed.foundCount} / 6 個核心勾稽科目（偵測單位：${parsed.isThousand ? '新台幣仟元，已自動 ×1000' : '新台幣元'}）。請看下方紅綠燈確認無誤後儲存。`;
    editorState.parseStatus = msg;
    if (st) { st.textContent = msg; st.classList.remove('hidden'); }
  }

  function autoFillCompForEditorPeriod() {
    const target = getHostTarget();
    const pidEl = document.getElementById('resIn_period_id');
    if (!target || !pidEl) return;
    const sum = summarizeDivCompForPeriod(target.code, pidEl.value);
    if (!sum) return;
    const set = (id, v) => { const el = document.getElementById(`resIn_${id}`); if (el) el.value = v; };
    if (sum.rows.length === 2) {
      set('qA_amt', num(sum.rows[0].amt).toFixed(4).replace(/\.?0+$/, ''));
      set('qA_cap_pct', num(sum.rows[0].pCap).toFixed(2));
      set('qB_amt', num(sum.rows[1].amt).toFixed(4).replace(/\.?0+$/, ''));
      set('qB_cap_pct', num(sum.rows[1].pCap).toFixed(2));
    } else {
      // 月配/雙月/半年配：將該半年全部配息加權彙整填入 qA、qB 歸零
      set('qA_amt', sum.totAmt.toFixed(4).replace(/\.?0+$/, ''));
      set('qA_cap_pct', sum.capPct.toFixed(2));
      set('qB_amt', '0');
      set('qB_cap_pct', '0');
    }
  }

  const Sys08Reservoir = {
    computeReservoirTimeline,
    parseFinancialReportText,
    getDivCompositionList,
    calcTrailing12m54c,
    render: renderTargetReservoirPanel,
    updateLiveAuditPreview,
    autoFillCompForEditorPeriod,

    async init() {
      await loadDivCompositionDb(false);
      renderTargetReservoirPanel();
    },

    toggleCollapse() {
      const target = getHostTarget();
      if (!target) return;
      const res = ensureTargetReservoir(target);
      res.collapsed = !res.collapsed;
      saveHostState();
      renderTargetReservoirPanel();
    },

    toggleCompTable() {
      compTableExpanded = !compTableExpanded;
      renderTargetReservoirPanel();
    },

    openEditor(idx) {
      editorState = { open: true, editIndex: idx, parseStatus: '' };
      renderTargetReservoirPanel();
    },

    closeEditor() {
      editorState = { open: false, editIndex: -1, parseStatus: '' };
      renderTargetReservoirPanel();
    },

    loadSeed00919() {
      const target = getHostTarget();
      if (!target) return;
      const res = ensureTargetReservoir(target);
      if (!res.records.some(r => r.period_id === '2026H1')) {
        res.records.push({ ...SEED_00919_2026H1 });
      }
      res.collapsed = false;
      saveHostState();
      renderTargetReservoirPanel();
    },

    saveEditorRecord() {
      const target = getHostTarget();
      if (!target) return;
      const res = ensureTargetReservoir(target);
      const p = readEditorPayload();
      if (!p.period_id) {
        alert('請填寫期別代號（例如 2026H1 或 2026H2）');
        return;
      }
      res.parValue = p.par_value || 15.0;
      res.targetQCapDist = p.target_q_cap_dist || 0.60;
      if (editorState.editIndex >= 0 && res.records[editorState.editIndex]) {
        res.records[editorState.editIndex] = p;
      } else {
        const dupIdx = res.records.findIndex(r => String(r.period_id).toUpperCase() === p.period_id);
        if (dupIdx >= 0) res.records[dupIdx] = p;
        else res.records.push(p);
      }
      editorState = { open: false, editIndex: -1, parseStatus: '' };
      saveHostState();
      renderTargetReservoirPanel();
    },

    deleteRecord(idx) {
      const target = getHostTarget();
      if (!target) return;
      const res = ensureTargetReservoir(target);
      if (!confirm('確定刪除此期財報水庫紀錄？')) return;
      res.records.splice(idx, 1);
      saveHostState();
      renderTargetReservoirPanel();
    },

    async handlePdfFile(file) {
      if (!file) return;
      const st = document.getElementById('resParseStatus');
      if (st) { st.textContent = `⏳ 正在本地解析 PDF：${file.name}...`; st.classList.remove('hidden'); }
      try {
        const txt = await extractPdfText(file);
        const parsed = parseFinancialReportText(txt);
        applyParsedFieldsToEditor(parsed, `PDF (${file.name}) 解析`);
      } catch (err) {
        const msg = `⚠️ PDF 解析失敗：${err && err.message ? err.message : err}（可改用右側文字貼上備援）`;
        editorState.parseStatus = msg;
        if (st) { st.textContent = msg; st.classList.remove('hidden'); }
      }
    },

    handlePdfDrop(evt) {
      const files = evt && evt.dataTransfer && evt.dataTransfer.files;
      if (files && files.length > 0) this.handlePdfFile(files[0]);
    },

    parsePastedText() {
      const ta = document.getElementById('resPasteText');
      if (!ta || !ta.value.trim()) {
        alert('請先貼上財報《淨資產價值變動表》文字內容');
        return;
      }
      const parsed = parseFinancialReportText(ta.value);
      applyParsedFieldsToEditor(parsed, '貼上文字解析');
    },

    applyImpliedCapRatio(basis = 'A') {
      const target = getHostTarget();
      if (!target) return;
      const res = ensureTargetReservoir(target);
      const timeline = computeReservoirTimeline(res.records, { parValue: res.parValue, targetQCapDist: res.targetQCapDist });
      if (timeline.length === 0) return;
      const latest = timeline[timeline.length - 1];
      const pct = basis === 'B' ? latest.impliedCapRatioB : latest.impliedCapRatioA;
      if (pct === null || !Number.isFinite(pct)) return;
      const rounded = Math.round(pct * 10) / 10;
      const inp = document.getElementById('targetCapGainInput');
      if (inp) inp.value = rounded;
      if (typeof global.updateTargetOverride === 'function') {
        global.updateTargetOverride('customCapGainRatio', rounded);
      }
    },

    applyTrailing54c() {
      const target = getHostTarget();
      if (!target) return;
      const t12 = calcTrailing12m54c(target.code);
      if (!t12) return;
      const rounded = Math.round(t12.p54c * 10) / 10;
      const inp = document.getElementById('target54cInput');
      if (inp) inp.value = rounded;
      if (typeof global.updateTargetOverride === 'function') {
        global.updateTargetOverride('customTaxableRatio', rounded);
      }
    }
  };

  global.Sys08Reservoir = Sys08Reservoir;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Sys08Reservoir;
  }
})(typeof window !== 'undefined' ? window : globalThis);