/* ============================================================================
 * SYS_08 通用財報已實現資本利得水庫追蹤與配息組成引擎 (sys08-reservoir.js v2.2.1)
 * - 方案 A（共享中央財報庫）：自動讀取 GitHub 上的 etf_financial_reservoir_db.json，
 *   全站使用者點開熱門 ETF 即自動載入已驗算 audit_diff = $0 的財報水庫（0 操作門檻）
 * - 方案 B（萬能 AI 讀表 JSON 匯入）：內建「📋 複製 AI 讀表指令」與「⚡ 貼上 JSON 一鍵匯入」
 *   （支援單期物件、多期陣列、整份 DB JSON，自動剝離 Markdown 區塊並跑勾稽驗算）
 * - 支援全系統所有 ETF 代號（不限 00919），資料獨立儲存於各標的 target.capReservoir
 * - 內建 5 步會計恆等式防呆 (audit_diff === 0)、FY - H1 單期還原、雙口徑滾存 (A 保守 / B 中性)
 *   與信託契約未實現虧損強制扣抵防呆 (distributable = max(0, realized + min(0, unrealized)))
 * - 自動讀取 GitHub Actions 產出之 etf_div_composition_db.json (54C / 76W / 收益平準金)
 * - 一鍵反算「已實現佔資本損益平準金實際比例 %」與「近 12 月 54C 實證比例 %」覆寫 SYS_08
 * ============================================================================ */
(function (global) {
  'use strict';

  const DIV_COMP_DB_URL = './etf_div_composition_db.json';
  const RESERVOIR_DB_URL = './etf_financial_reservoir_db.json';
  const SCALE_DB_URL = './etf_scale_db.json';
  const NAV_HISTORY_DB_URL = './etf_nav_history.json';
  const DIV_CALENDAR_DB_URL = './etf_div_calendar.json';
  const PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  const PDFJS_WORKER_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const HTML2CANVAS_CDN_PRIMARY = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
  const HTML2CANVAS_CDN_FALLBACK = 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';

  // 萬能 AI 讀表 Prompt（使用者一鍵複製，搭配 MOPS PDF 或截圖丟給任何多模態 AI）
  const AI_EXTRACT_PROMPT = `請閱讀這份台灣 ETF 基金財務報告（MOPS 半年報或年報的《淨資產價值報告書》與《淨資產價值變動表》），只擷取「最新一期（最左欄）」的精準數字，並直接輸出標準 JSON（不要額外說明）。

重要規則：
1. 所有總金額欄位一律換算為「新台幣元」（若報表標示「單位：新台幣仟元」，請全部乘以 1000）。
2. raw_dist_total（收益分配／本期已發放淨投資收益）請填「正數」；raw_redemption（買回價款）請填「負數」。
3. 若報表沒有印出「資本帳戶淨變動」小計列（如元大、國泰），請精確計算：
   raw_cap_acct_net = 發行價款 + 買回價款(負) + 已實現資本損益 + 未實現資本損益變動 + 未實現兌換損益變動
4. 輸出前請務必自行驗算會計恆等式必須完全歸零：
   beg_nav_total + raw_net_inv_inc - raw_dist_total + raw_cap_acct_net == end_nav_total
5. end_units_lots = 發行在外受益權單位 ÷ 1000（張數）。

請嚴格照以下 JSON 格式輸出（半年報 period_id 填 YYYYH1、report_type 填 "H1"；年報填 YYYYH2 與 "FY"）：
\`\`\`json
{
  "period_id": "2026H1",
  "report_type": "H1",
  "par_value": 15,
  "beg_nav_total": 0,
  "raw_net_inv_inc": 0,
  "raw_dist_total": 0,
  "raw_realized_gain": 0,
  "raw_unrealized_chg": 0,
  "raw_redemption": 0,
  "raw_cap_acct_net": 0,
  "end_nav_total": 0,
  "end_nav_unit": 0,
  "end_units_lots": 0,
  "note": "115年上半年度核閱財報"
}
\`\`\``;

  // 內建 00919 上市以來全部 15 期官方配息組成基準（離線備援）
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

  // 內建離線基準（當外部 etf_financial_reservoir_db.json 尚未上傳或離線時自動回退）
  const BUILTIN_RESERVOIR_SEEDS = {
    '00919': {
      name: '群益台灣精選高息',
      parValue: 15.0,
      targetQCapDist: 0.60,
      records: [
        {
          period_id: '2022H2', report_type: 'FY', par_value: 15.0,
          beg_nav_total: 0, raw_net_inv_inc: -1073683, raw_dist_total: 0,
          raw_realized_gain: 118205754, raw_unrealized_chg: 96667498,
          raw_redemption: -1781376320, raw_cap_acct_net: 1979157985,
          end_nav_total: 1978084302, end_nav_unit: 16.33, end_units_lots: 121135,
          official_b_unit: '', qA_amt: 0, qA_cap_pct: 0, qB_amt: 0, qB_cap_pct: 0,
          init_realized_twd: 0, target_q_cap_dist: 0.60,
          note: '111年10月13日(成立日)至12月31日查核財報'
        },
        {
          period_id: '2023H1', report_type: 'H1', par_value: 15.0,
          beg_nav_total: 1978084302, raw_net_inv_inc: 1182899016, raw_dist_total: 358092900,
          raw_realized_gain: 183156038, raw_unrealized_chg: -861640135,
          raw_redemption: -161701416, raw_cap_acct_net: 11791932233,
          end_nav_total: 14594822651, end_nav_unit: 19.30, end_units_lots: 756135,
          official_b_unit: '', qA_amt: 0.54, qA_cap_pct: 0, qB_amt: 0, qB_cap_pct: 0,
          init_realized_twd: 0, target_q_cap_dist: 0.60,
          note: '112年上半年度核閱財報'
        },
        {
          period_id: '2023H2', report_type: 'FY', par_value: 15.0,
          beg_nav_total: 1978084302, raw_net_inv_inc: 2118546202, raw_dist_total: 3347006419,
          raw_realized_gain: 365335356, raw_unrealized_chg: 5890868739,
          raw_redemption: -4636126573, raw_cap_acct_net: 95908034257,
          end_nav_total: 96657658342, end_nav_unit: 22.23, end_units_lots: 4347135,
          official_b_unit: '', qA_amt: 0.54, qA_cap_pct: 0, qB_amt: 0.55, qB_cap_pct: 7,
          init_realized_twd: 0, target_q_cap_dist: 0.60,
          note: '112年度查核財報（自動扣減 2023H1）'
        },
        {
          period_id: '2024H1', report_type: 'H1', par_value: 15.0,
          beg_nav_total: 96657658342, raw_net_inv_inc: 2714711683, raw_dist_total: 10554890692,
          raw_realized_gain: 10628332673, raw_unrealized_chg: 18272622379,
          raw_redemption: -5523858271, raw_cap_acct_net: 133695562501,
          end_nav_total: 222513041834, end_nav_unit: 25.81, end_units_lots: 8622135,
          official_b_unit: '', qA_amt: 0.66, qA_cap_pct: 13.6, qB_amt: 0.70, qB_cap_pct: 23,
          init_realized_twd: 0, target_q_cap_dist: 0.60,
          note: '113年上半年度核閱財報'
        },
        {
          period_id: '2024H2', report_type: 'FY', par_value: 15.0,
          beg_nav_total: 96657658342, raw_net_inv_inc: 9547608048, raw_dist_total: 27950296388,
          raw_realized_gain: 8323896811, raw_unrealized_chg: 6993386854,
          raw_redemption: -5523858271, raw_cap_acct_net: 226861119717,
          end_nav_total: 305116089719, end_nav_unit: 23.30, end_units_lots: 13094135,
          official_b_unit: '', qA_amt: 0.72, qA_cap_pct: 54.86, qB_amt: 0.72, qB_cap_pct: 33.33,
          init_realized_twd: 0, target_q_cap_dist: 0.60,
          note: '113年度查核財報（自動扣減 2024H1）'
        },
        {
          period_id: '2025H1', report_type: 'H1', par_value: 15.0,
          beg_nav_total: 305116089719, raw_net_inv_inc: 13423136290, raw_dist_total: 23527993441,
          raw_realized_gain: 9915038788, raw_unrealized_chg: -29632408333,
          raw_redemption: -151110541, raw_cap_acct_net: 107472719797,
          end_nav_total: 402483952365, end_nav_unit: 21.42, end_units_lots: 18793135,
          official_b_unit: '', qA_amt: 0.72, qA_cap_pct: 63.89, qB_amt: 0.72, qB_cap_pct: 17.64,
          init_realized_twd: 0, target_q_cap_dist: 0.60,
          note: '114年上半年度核閱財報'
        },
        {
          period_id: '2025H2', report_type: 'FY', par_value: 15.0,
          beg_nav_total: 305116089719, raw_net_inv_inc: 25595138288, raw_dist_total: 44190434356,
          raw_realized_gain: 19466952101, raw_unrealized_chg: -10322908196,
          raw_redemption: -28449370644, raw_cap_acct_net: 128752664013,
          end_nav_total: 415273457664, end_nav_unit: 22.49, end_units_lots: 18468635,
          official_b_unit: '', qA_amt: 0.54, qA_cap_pct: 0, qB_amt: 0.54, qB_cap_pct: 0,
          init_realized_twd: 0, target_q_cap_dist: 0.60,
          note: '114年度查核財報（自動扣減 2025H1）'
        },
        {
          period_id: '2026H1', report_type: 'H1', par_value: 15.0,
          beg_nav_total: 415273457664, raw_net_inv_inc: 7328239923, raw_dist_total: 32422809828,
          raw_realized_gain: 84887710412, raw_unrealized_chg: 70510987714,
          raw_redemption: -91550065307, raw_cap_acct_net: 145552641721,
          end_nav_total: 535731529480, end_nav_unit: 29.66, end_units_lots: 18063635,
          official_b_unit: 1.70, qA_amt: 0.78, qA_cap_pct: 100, qB_amt: 1.00, qB_cap_pct: 100,
          init_realized_twd: 0, target_q_cap_dist: 0.60,
          note: '115年上半年度核閱財報（精準到元）'
        }
      ]
    },
    '00713': {
      name: '元大台灣高息低波',
      parValue: 30.0,
      targetQCapDist: 0.60,
      records: [
        {
          period_id: '2026H1', report_type: 'H1', par_value: 30.0,
          beg_nav_total: 131383931343, raw_net_inv_inc: 722402032, raw_dist_total: 3526518321,
          raw_realized_gain: 13202866613, raw_unrealized_chg: 8980383161,
          raw_redemption: -47209365368, raw_cap_acct_net: -23581810934,
          end_nav_total: 104998004120, end_nav_unit: 60.19, end_units_lots: 1744512,
          official_b_unit: '', qA_amt: 0.78, qA_cap_pct: 0, qB_amt: 1.00, qB_cap_pct: 0,
          init_realized_twd: 0, target_q_cap_dist: 0.60,
          note: '115年上半年度核閱財報（資本帳戶淨變動已自動加總勾稽）'
        }
      ]
    },
    '00878': {
      name: '國泰永續高股息',
      parValue: 15.0,
      targetQCapDist: 0.40,
      records: [
        {
          period_id: '2026H1', report_type: 'H1', par_value: 15.0,
          beg_nav_total: 460232649903, raw_net_inv_inc: 3397482727, raw_dist_total: 20873754857,
          raw_realized_gain: 108013222953, raw_unrealized_chg: 134490232122,
          raw_redemption: -72827874918, raw_cap_acct_net: 171966826482,
          end_nav_total: 614723204255, end_nav_unit: 33.50, end_units_lots: 18347790,
          official_b_unit: '', qA_amt: 0, qA_cap_pct: 0, qB_amt: 0, qB_cap_pct: 0,
          init_realized_twd: 0, target_q_cap_dist: 0.40,
          note: '115年上半年度核閱財報（安永格式含未實現兌換損益 -640,987）'
        }
      ]
    }
  };

  let divCompDb = null;
  let divCompLoaded = false;
  let divCompUpdatedAt = '';
  let reservoirDb = null;
  let reservoirDbLoaded = false;
  let scaleDb = null;
  let scaleDbLoaded = false;
  let navHistoryDb = null;
  let navHistoryLoaded = false;
  let divCalendarDb = null;
  let divCalendarLoaded = false;
  let reservoirDbUpdatedAt = '';
  let runwayBasisMode = (() => {
    try {
      const saved = (typeof localStorage !== 'undefined') ? localStorage.getItem('sys08_runway_basis_mode') : '';
      return (saved === 'latest' || saved === 'avg1y' || saved === 'custom') ? saved : 'custom';
    } catch (_) { return 'custom'; }
  })();
  let editorState = { open: false, editIndex: -1, parseStatus: '', parseTone: 'info', showFallback: false };
  let compTableExpanded = false;
  let sourceInfoExpanded = false;
  let sourceFilterMode = 'all'; // 'all' | 'both' | 'report_only' | 'nav_only'
  let sourceSearchQuery = '';
  let sourceExpandedProviders = {}; // { providerName: true/false }
  let sourceProvidersInited = false;
  let lastSourceData = null; // { includedList, navInv }
  let sourceSearchComposing = false;
  let liveNoteExpanded = false;
  let activeTab = 'single'; // 'single' | 'compare'
  let compareMode = 'live'; // 'live' | 'total'
  let compareSort = { key: 'default', dir: -1 };
  let lastExportCtx = null;

  function ensureReservoirStyles() {
    if (typeof document === 'undefined') return;
    if (document.getElementById('sys08ReservoirPastelStyle')) return;
    const st = document.createElement('style');
    st.id = 'sys08ReservoirPastelStyle';
    st.textContent = `
      .res-pastel-header { background: linear-gradient(135deg, #eef5fb 0%, #f5f0fa 100%) !important; color: #243447 !important; border-bottom: 1px solid #d7e3ee !important; }
      .res-pastel-tfoot { background-color: #eef4f8 !important; color: #1e293b !important; border-top: 2px solid #93c5fd !important; }
      .res-pastel-tfoot td { color: #1e293b !important; }
      .res-sticky-head {
      position: sticky;
      top: 0;
      z-index: 30;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.06);
      border-top-left-radius: 0.45rem;
      border-top-right-radius: 0.45rem;
    }
    .res-switcher {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      background: rgba(255, 255, 255, 0.92);
      border: 1px solid #cbd5e1;
      border-radius: 9999px;
      padding: 2px 5px;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
    }
    .res-sw-btn {
      width: 24px;
      height: 24px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 9999px;
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      color: #1e293b;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
      transition: background 0.15s, border-color 0.15s, color 0.15s;
    }
    .res-sw-btn:hover {
      background: #fff7ed;
      border-color: #fdba74;
      color: #c2410c;
    }
    .res-sw-select {
      background: transparent;
      border: none;
      color: #0f172a;
      font-weight: 800;
      font-size: 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      padding: 1px 4px;
      cursor: pointer;
      outline: none;
      max-width: 210px;
    }
    .res-sw-count {
      font-size: 10.5px;
      font-weight: 700;
      color: #64748b;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      padding: 0 4px 0 2px;
      white-space: nowrap;
    }
    .res-badge-code { background-color: #e0f2fe !important; color: #0369a1 !important; border: 1px solid #bae6fd !important; }
      .res-badge-sum { background-color: #fff3e6 !important; color: #b45309 !important; border: 1px solid #fed7aa !important; }
      .res-pill-mint { background-color: #dcfce7 !important; color: #15803d !important; border: 1px solid #86efac !important; }
      .res-pill-peach { background-color: #fef3c7 !important; color: #b45309 !important; border: 1px solid #fcd34d !important; }
      .res-pill-rose { background-color: #ffe4e6 !important; color: #be123c !important; border: 1px solid #fda4af !important; }
      .res-pill-sky { background-color: #e0f2fe !important; color: #0369a1 !important; border: 1px solid #bae6fd !important; }
      .res-btn-sky { background-color: #e0f2fe !important; color: #0369a1 !important; border: 1px solid #bae6fd !important; }
      .res-btn-sky:hover { background-color: #bae6fd !important; }
      .res-btn-lavender { background-color: #f3e8ff !important; color: #6b21a8 !important; border: 1px solid #e9d5ff !important; }
      .res-btn-lavender:hover { background-color: #e9d5ff !important; }
      .res-btn-peach { background-color: #ffedd5 !important; color: #c2410c !important; border: 1px solid #fed7aa !important; }
            .res-kpi-grid5 { display:grid; grid-template-columns:repeat(5, minmax(0, 1fr)); gap:9px; }
      @media (max-width: 1080px) { .res-kpi-grid5 { grid-template-columns:repeat(2, minmax(0, 1fr)); } }
      @media (max-width: 600px) { .res-kpi-grid5 { grid-template-columns:1fr; } }
      .res-k-card {
        background:#faf8f5; border:1px solid #ddd6ca; border-radius:9px;
        padding:9px 11px; display:flex; flex-direction:column; justify-content:space-between; gap:4px;
      }
      .res-k-card.is-live  { background:linear-gradient(135deg,#f8fbf9 0%,#f1f7f3 100%); border-color:#bfd7c6; }
      .res-k-card.is-focus { background:linear-gradient(135deg,#fdf9f5 0%,#faf2ea 100%); border-color:#e4c6ad; }
      .res-k-card.is-slate { background:linear-gradient(135deg,#f7f9fb 0%,#eef3f7 100%); border-color:#c8d5e2; }
      .res-runway-bar { height:5px; border-radius:999px; background:rgba(148,163,184,0.24); overflow:hidden; margin-top:2px; }
      .res-runway-fill { height:100%; border-radius:999px; background:rgba(92,184,130,0.72); }
      .res-btn-peach:hover { background-color: #fed7aa !important; }
      .res-btn-mint { background-color: #dcfce7 !important; color: #15803d !important; border: 1px solid #bbf7d0 !important; }
      .res-btn-mint:hover { background-color: #bbf7d0 !important; }
      .res-btn-rose { background-color: #fce7f3 !important; color: #9d174d !important; border: 1px solid #fbcfe8 !important; }
      .res-btn-rose:hover { background-color: #fbcfe8 !important; }
      .res-verdict-ok { background-color: #f0fdf4 !important; border: 1px solid #bbf7d0 !important; color: #1e3a2f !important; }
      .res-verdict-warn { background-color: #fffbeb !important; border: 1px solid #fde68a !important; color: #78350f !important; }
      .res-verdict-risk { background-color: #fff1f2 !important; border: 1px solid #fecdd3 !important; color: #881337 !important; }
      .res-table-scroll {
        max-height: 495px;
        overflow: auto;
        border: 1px solid #dbe4ee;
        border-radius: 0.375rem;
        background: #ffffff;
        position: relative;
      }
      .res-table-scroll table {
        border-collapse: separate;
        border-spacing: 0;
        width: 100%;
      }
      .res-table-scroll thead th {
        position: sticky;
        top: 0;
        z-index: 20;
        border-bottom: 1px solid #cbd5e1;
      }
      .res-table-scroll tbody td {
        border-bottom: 1px solid #e2e8f0;
      }
      .res-table-scroll tfoot {
        position: sticky;
        bottom: 0;
        z-index: 20;
      }
      .res-table-scroll tfoot tr.res-row-total td {
        background-color: #eef4f8;
        color: #1e293b;
        border-top: 2px solid #93c5fd;
        border-bottom: 1px solid #cbd5e1;
      }
      .res-table-scroll tfoot tr.res-row-total td.res-warm-cell { background-color: #fdebd0; }
      .res-table-scroll tfoot tr.res-row-total td.res-warm-hi { background-color: #fed7aa; }
      .res-table-scroll tfoot tr.res-row-live td {
        background-color: #eaf5ef;
        color: #14532d;
        border-top: 2px solid #6ee7b7;
      }
      .res-table-scroll tfoot tr.res-row-live td.res-warm-cell { background-color: #fef3c7; }
      .res-table-scroll tfoot tr.res-row-live td.res-warm-hi { background-color: #fde68a; }
      .res-info-bang {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 17px;
        height: 17px;
        border-radius: 9999px;
        background: #fee2e2;
        border: 1px solid #fca5a5;
        color: #b91c1c;
        font-size: 10.5px;
        font-weight: 900;
        line-height: 1;
        cursor: pointer;
        vertical-align: middle;
        transition: transform 0.12s, background 0.12s;
      }
      .res-info-bang:hover { background: #fecaca; transform: scale(1.08); }
      .res-live-note-box {
        background: #f0f9ff;
        border: 1px solid #bae6fd;
        border-radius: 0.5rem;
        padding: 11px 14px;
        color: #1e293b;
      }
      .res-target-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        background: #fff7ed;
        border: 1px solid #fdba74;
        border-radius: 9999px;
        padding: 2px 8px;
        color: #9a3412;
        font-size: 11px;
        font-weight: 700;
      }
      .res-target-pill input {
        width: 54px;
        padding: 1px 4px;
        border: 1px solid #fb923c;
        border-radius: 4px;
        background: #ffffff;
        color: #0f172a;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11px;
        font-weight: 800;
        text-align: right;
      }
      .res-tab-bar {
        background: #f8fafc;
        border-bottom: 1px solid #dbe4ee;
        padding: 0 16px;
        display: flex;
        flex-wrap: wrap;
        align-items: flex-end;
        justify-content: space-between;
        gap: 8px;
      }
      .res-tabs { display: flex; align-items: flex-end; gap: 4px; padding-top: 7px; }
      .res-tab-btn {
        border: 1px solid transparent;
        border-bottom: none;
        background: transparent;
        color: #64748b;
        padding: 6px 13px;
        border-top-left-radius: 8px;
        border-top-right-radius: 8px;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        position: relative;
        top: 1px;
        transition: color 0.12s, background 0.12s;
      }
      .res-tab-btn:hover { color: #1e293b; background: rgba(255,255,255,0.65); }
      .res-tab-btn.is-active {
        background: #ffffff;
        color: #0f172a;
        border-color: #dbe4ee;
        box-shadow: 0 -2px 0 #4f46e5 inset;
      }
      .res-tab-count {
        font-size: 10px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        padding: 1px 6px;
        border-radius: 9999px;
        background: #e0e7ff;
        color: #3730a3;
        font-weight: 800;
      }
      .res-seg-switch {
        display: inline-flex;
        background: #e0e7ff;
        border: 1px solid #a5b4fc;
        border-radius: 9999px;
        padding: 2px;
        gap: 2px;
      }
      .res-seg-btn {
        border: none;
        background: transparent;
        cursor: pointer;
        padding: 3px 11px;
        border-radius: 9999px;
        font-size: 11px;
        font-weight: 800;
        color: #4338ca;
        transition: all 0.12s;
      }
      .res-seg-btn.is-live { background: #15803d; color: #ffffff; }
      .res-seg-btn.is-total { background: #0369a1; color: #ffffff; }
      .res-freq-m { background: #fce7f3; color: #9d174d; border: 1px solid #fbcfe8; border-radius: 4px; padding: 1px 5px; font-size: 9.5px; font-weight: 800; }
      .res-freq-q { background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd; border-radius: 4px; padding: 1px 5px; font-size: 9.5px; font-weight: 800; }
      .res-freq-s { background: #fef3c7; color: #b45309; border: 1px solid #fcd34d; border-radius: 4px; padding: 1px 5px; font-size: 9.5px; font-weight: 800; }
      .res-freq-y { background: #ede9fe; color: #6b21a8; border: 1px solid #ddd6fe; border-radius: 4px; padding: 1px 5px; font-size: 9.5px; font-weight: 800; }
      .res-freq-n { background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; border-radius: 4px; padding: 1px 5px; font-size: 9.5px; font-weight: 800; }
      .res-cmp-sortable { cursor: pointer; user-select: none; }
      .res-cmp-sortable:hover { filter: brightness(0.96); }
      .res-cmp-row { cursor: pointer; }
      .res-cmp-row.is-current td { background-color: #eef2ff !important; }
      .res-cmp-row.is-current td.res-warm-cell { background-color: #ffedd5 !important; }
      .res-cmp-row.is-current td.res-warm-hi { background-color: #fed7aa !important; }
    `;
    document.head.appendChild(st);
  }

  function getAllIncludedEtfSummary(opts) {
    const includeDelisted = !!(opts && opts.includeDelisted);
    const map = new Map();
    const ingest = (items, srcLabel) => {
      if (!items || typeof items !== 'object') return;
      Object.keys(items).forEach(rawKey => {
        const c = normCode(rawKey);
        const entry = items[rawKey];
        if (!c || !entry || !Array.isArray(entry.records) || entry.records.length === 0) return;
        if (!includeDelisted && isDelistedCode(c)) return;
        const pids = entry.records.map(r => String(r.period_id || '').toUpperCase()).filter(Boolean).sort();
        map.set(c, {
          code: c,
          name: entry.name || '',
          parValue: num(entry.parValue, 15),
          count: pids.length,
          firstPeriod: pids[0] || '--',
          lastPeriod: pids[pids.length - 1] || '--',
          source: srcLabel
        });
      });
    };
    ingest(BUILTIN_RESERVOIR_SEEDS, '內建基準');
    if (reservoirDb && reservoirDb.items) ingest(reservoirDb.items, '共享財報庫');
    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
  }

  function evaluateMopsReminder(nowDate = new Date()) {
    const y = nowDate.getFullYear();
    const m = nowDate.getMonth() + 1;
    const d = nowDate.getDate();
    const md = m * 100 + d;

    let isDueWindow = false;
    let expectedPeriod = '';
    let reportLabel = '';
    let deadlineText = '';

    if (md >= 221 && md <= 315) {
      isDueWindow = true;
      expectedPeriod = `${y - 1}H2`;
      reportLabel = `${y - 1} 年度財報 (H2)`;
      deadlineText = `${y}/02 底前公布`;
    } else if (md >= 815 && md <= 910) {
      isDueWindow = true;
      expectedPeriod = `${y}H1`;
      reportLabel = `${y} 上半年度財報 (H1)`;
      deadlineText = `${y}/08 底前公布`;
    }

    const summaryList = getAllIncludedEtfSummary();
    const alreadyUpdated = isDueWindow && summaryList.some(item => item.lastPeriod >= expectedPeriod);

    let nextLabel = '';
    if (md < 221) nextLabel = `${y}/02 年報`;
    else if (md < 815) nextLabel = `${y}/08 半年報`;
    else nextLabel = `${y + 1}/02 年報`;

    return { isDueWindow, expectedPeriod, reportLabel, deadlineText, alreadyUpdated, nextLabel };
  }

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

  // 全系統單單位配息金額統一格式化：至少顯示小數點後 3 位，第 4 位非 0 保留 4 位（絕不截成 2 位）
  function fmtDivUnit(v, withDollar = true) {
    const n = Number(v);
    if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return '--';
    const abs = Math.abs(n);
    const s4 = abs.toFixed(4);
    const formatted = s4.endsWith('0') ? abs.toFixed(3) : s4;
    const sign = n < 0 ? '-' : '';
    return (withDollar ? `${sign}$` : sign) + formatted;
  }

  const FALLBACK_DELISTED_CODES = { '00986B': '2026-12-18', '00790B': '2025-04-16' };

  function isDelistedCode(code) {
    const c = normCode(code);
    if (!c) return false;
    if (typeof global !== 'undefined' && global.EtfNavCompPlugin && typeof global.EtfNavCompPlugin.isDelisted === 'function') {
      if (global.EtfNavCompPlugin.isDelisted(c)) return true;
    }
    const rawDb = (typeof global !== 'undefined' && global.__SYS08_NAV_COMP_DB) ? global.__SYS08_NAV_COMP_DB : null;
    if (rawDb) {
      if (rawDb.delisted && rawDb.delisted[c]) return true;
      if (rawDb.items && rawDb.items[c] && rawDb.items[c].delisted) return true;
    }
    return !!FALLBACK_DELISTED_CODES[c];
  }

  function isActiveEtfCode(code) {
    return /[AD]$/i.test(normCode(code));
  }

  function hasOptionPremiumStrategy(code) {
    const list = getDivCompositionList(code);
    return list.some(r => r && num(r.optPremiumPct, 0) > 0);
  }

  function renderActiveStrategyBadges(isActive, hasOpt) {
    if (hasOpt) {
      return '<span class="px-1.5 py-0.2 rounded-full text-[9.5px] font-bold bg-[#fff7ed] text-[#c2410c] border border-[#fdba74] whitespace-nowrap" title="本檔歷次配息含賣出選擇權權利金來源（掩護性買權策略）">⚡權利金策略</span>';
    }
    if (isActive) {
      return '<span class="px-1.5 py-0.2 rounded-full text-[9.5px] font-bold bg-[#eef2ff] text-[#4338ca] border border-[#c7d2fe] whitespace-nowrap" title="主動式 ETF：經理人動態換股停利，已實現(A)與未實現(C-A)會頻繁轉換">⚡主動動態</span>';
    }
    return '';
  }

  function renderActiveVerdictNoteHtml(isActive, hasOpt) {
    if (!isActive && !hasOpt) return '';
    const notes = [];
    if (isActive) {
      notes.push('<strong>⚡ 主動動態備註：</strong>主動式 ETF 採經理人動態換股與停利操作，已實現資本利得 (A) 與未實現損益 (C−A) 會頻繁轉換，保守續航僅計入已實現，建議併看投信官方資本損益平準金 (C)。');
    }
    if (hasOpt) {
      notes.push('<strong>⚡ 權利金策略備註：</strong>賣出選擇權權利金屬於獨立衍生性收益來源，不受淨值跌破面額之限制；建議同步追蹤除息後淨值填息與含息總報酬，避免賺息賠價差。');
    }
    return `<div class="mt-1.5 pt-1.5 border-t border-current/15 text-[11px] leading-relaxed text-[#475569] space-y-0.5">${notes.map(t => `<div>${t}</div>`).join('')}</div>`;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // 取得某標的的共享財報庫（外部 etf_financial_reservoir_db.json 優先，離線回退 BUILTIN_RESERVOIR_SEEDS）
  function getSharedReservoirPack(code) {
    const c = normCode(code);
    if (!c) return null;
    if (reservoirDb && reservoirDb.items && reservoirDb.items[c] && Array.isArray(reservoirDb.items[c].records)) {
      return {
        ...reservoirDb.items[c],
        source: 'shared_db',
        updatedAt: reservoirDbUpdatedAt || ''
      };
    }
    if (BUILTIN_RESERVOIR_SEEDS[c]) {
      return {
        ...BUILTIN_RESERVOIR_SEEDS[c],
        source: 'builtin',
        updatedAt: ''
      };
    }
    return null;
  }

  function ensureTargetReservoir(target) {
    if (!target) return null;
    const code = normCode(target.code);
    const shared = getSharedReservoirPack(code);
    const defaultPar = shared ? num(shared.parValue, 15.0) : 15.0;
    const defaultTargetQ = shared ? num(shared.targetQCapDist, 0.60) : 0.60;
    if (!target.capReservoir || typeof target.capReservoir !== 'object') {
      target.capReservoir = {
        collapsed: false,
        parValue: defaultPar,
        targetQCapDist: defaultTargetQ,
        targetQUserSet: false,
        records: [],
        userCleared: false
      };
    }
    if (!Array.isArray(target.capReservoir.records)) target.capReservoir.records = [];
    if (!Number.isFinite(Number(target.capReservoir.parValue)) || Number(target.capReservoir.parValue) <= 0) {
      target.capReservoir.parValue = defaultPar;
    }
    if (!Number.isFinite(Number(target.capReservoir.targetQCapDist)) || Number(target.capReservoir.targetQCapDist) <= 0) {
      target.capReservoir.targetQCapDist = defaultTargetQ;
    }
    return target.capReservoir;
  }

  // 取得某標的歷次配息組成（優先讀取外部 etf_div_composition_db.json，再回退內建基準）
  function lookupDivEventMeta(code, compItem, target) {
    const c = normCode(code);
    const ex = String((compItem && compItem.exDate) || '').trim();
    let payDate = String((compItem && (compItem.payDate || compItem.paymentDate || compItem.pay)) || '').trim();
    let preExClose = num(compItem && (compItem.preExClose || compItem.exRefBasePrice));

    const exMatch = ex.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const exYr = exMatch ? parseInt(exMatch[1], 10) : 0;
    const exM = exMatch ? parseInt(exMatch[2], 10) : 0;

    if (ex) {
      // 1) FinMind 官方除息前一日收盤價快取 (index.html 真正 Key: LIFESTYLE_EXDIV_PRECLOSE_V1)
      if (!(preExClose > 0) && typeof localStorage !== 'undefined') {
        try {
          const pcRaw = localStorage.getItem('LIFESTYLE_EXDIV_PRECLOSE_V1');
          if (pcRaw) {
            const pcMap = JSON.parse(pcRaw);
            const hit = pcMap && pcMap[`${c}@${ex}`];
            const val = typeof hit === 'object' ? num(hit.close || hit.price || hit.preExClose) : num(hit);
            if (val > 0) preExClose = val;
          }
        } catch (e) {}
      }

      // 2) SYS_08 歷年除息紀錄表 target.dividendHistory[YYYY][M].prePrice
      if (!(preExClose > 0) && target && target.dividendHistory && exYr > 0 && exM > 0) {
        const yObj = target.dividendHistory[String(exYr)];
        const rec = yObj && yObj[String(exM)];
        const val = num(rec && (rec.prePrice ?? rec.price ?? rec.preExClose));
        if (val > 0) preExClose = val;
      }

      // 3) SYS_08 年度試算卡片 target.years[].quarters[].preExPrice（含跨年發放月對齊：12月除息 → 次年1月發）
      if (!(preExClose > 0) && target && Array.isArray(target.years) && exYr > 0 && exM > 0) {
        const payYr = exM === 12 ? exYr + 1 : exYr;
        const payM = (exM % 12) + 1;
        const yEntry = target.years.find(y => y && Number(y.year) === payYr);
        if (yEntry && Array.isArray(yEntry.quarters)) {
          const q = yEntry.quarters.find(item => item && Number(item.payMonth) === payM);
          const val = num(q && (q.preExPrice ?? q.preExClose ?? q.price));
          if (val > 0) preExClose = val;
        }
      }

      // 4) target.exDivPreClose map
      if (!(preExClose > 0) && target && target.exDivPreClose && num(target.exDivPreClose[ex]) > 0) {
        preExClose = num(target.exDivPreClose[ex]);
      }

      // 5) static & FinMind dividend calendar caches (payDate & fallback preExClose)
      if ((!payDate || !(preExClose > 0)) && typeof localStorage !== 'undefined') {
        ['etf_rank_div_cal_static_v1', 'etf_rank_div_cal_fm_cache_v1'].forEach(lsKey => {
          try {
            const raw = localStorage.getItem(lsKey);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            const entry = parsed && parsed.items ? parsed.items[c] : (parsed ? parsed[c] : null);
            const evs = entry && Array.isArray(entry.events) ? entry.events : [];
            const ev = evs.find(x => x && String(x.ex || x.exDate || '').trim() === ex);
            if (ev) {
              if (!payDate) payDate = String(ev.pay || ev.payDate || ev.paymentDate || '').trim();
              if (!(preExClose > 0)) preExClose = num(ev.preExClose || ev.preClose || ev.closeBeforeEx);
            }
          } catch (e) {}
        });
      }
    }
    return { payDate, preExClose };
  }

  function getDivCompositionList(code) {
    const c = normCode(code);
    if (!c) return [];
    const ext = (divCompDb && divCompDb.items && Array.isArray(divCompDb.items[c])) ? divCompDb.items[c] : [];
    const seed = Array.isArray(BUILTIN_DIV_COMP_SEED[c]) ? BUILTIN_DIV_COMP_SEED[c] : [];
    const calSrc = divCalendarDb || (typeof global !== 'undefined' ? global.__SYS08_DIV_CALENDAR : null);
    const calNode = calSrc && calSrc.items ? calSrc.items[c] : null;
    const calEvents = Array.isArray(calNode) ? calNode : (calNode && Array.isArray(calNode.events) ? calNode.events : []);
    if (ext.length === 0 && calEvents.length === 0) return seed.map(x => ({ ...x }));
    const map = new Map();
    // 優先順序（後蓋前）：etf_div_calendar.json (265檔) < 內建 seed < etf_div_composition_db.json (官方 TWSE 112檔)
    calEvents.forEach(ev => {
      if (!ev || !ev.ex || ev.pending) return;
      const amt = num(ev.div, 0);
      if (amt <= 0) return;
      const p54c = num(ev.c54, 0);
      const pCap = num(ev.cap, 0);
      const pEq = num(ev.eq, 0);
      const optPrem = num(ev.optPremiumPct, 0);
      const hasComp = (p54c + pCap + pEq) > 0;
      const calRec = {
        exDate: ev.ex,
        payDate: ev.pay || '',
        amt,
        p54c: hasComp ? p54c : 0,
        pCap: hasComp ? pCap : 0,
        pEq: hasComp ? pEq : 0,
        fromCalendar: true
      };
      if (optPrem > 0) calRec.optPremiumPct = optPrem;
      map.set(ev.ex, calRec);
    });
    seed.forEach(x => { if (x && x.exDate) map.set(x.exDate, { ...x }); });
    ext.forEach(x => {
      if (!x || !x.exDate) return;
      const prev = map.get(x.exDate);
      const merged = { ...x };
      if (!(num(merged.optPremiumPct, 0) > 0) && prev && num(prev.optPremiumPct, 0) > 0) {
        merged.optPremiumPct = num(prev.optPremiumPct, 0);
      }
      map.set(x.exDate, merged);
    });
    return Array.from(map.values()).sort((a, b) => String(a.exDate).localeCompare(String(b.exDate)));
  }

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
    const eqPct  = totAmt > 0 ? (eqAmt / totAmt) * 100 : 0;
    return { count: list.length, totAmt, capAmt, capPct, c54Pct, eqPct, rows: list };
  }

  // 若財報紀錄尚未填入該期配息組成，自動從 etf_div_composition_db.json 補齊
  function enrichRecordWithDivComp(code, rec) {
    if (!rec || !rec.period_id) return rec;
    const hasCapInfo = (num(rec.qA_amt, 0) > 0 && num(rec.qA_cap_pct, 0) > 0) || (num(rec.qB_amt, 0) > 0 && num(rec.qB_cap_pct, 0) > 0);
    if (hasCapInfo) return rec;
    const sum = summarizeDivCompForPeriod(code, rec.period_id);
    if (!sum) return rec;
    const copy = { ...rec };
    if (sum.rows.length === 2) {
      copy.qA_amt = Number(num(sum.rows[0].amt).toFixed(4));
      copy.qA_cap_pct = Number(num(sum.rows[0].pCap).toFixed(2));
      copy.qB_amt = Number(num(sum.rows[1].amt).toFixed(4));
      copy.qB_cap_pct = Number(num(sum.rows[1].pCap).toFixed(2));
    } else {
      copy.qA_amt = Number(sum.totAmt.toFixed(4));
      copy.qA_cap_pct = Number(sum.capPct.toFixed(2));
      copy.qB_amt = 0;
      copy.qB_cap_pct = 0;
    }
    return copy;
  }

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

  // 核心 5 步水庫時間軸計算引擎
  // 從 SYS_08 各年度卡片的「平準金(收益) incomeBuf / 平準金(資本) capBuf」與 8/31 淨值組成
  // 自動依半年度對齊建立各期 { b, c, source } 對應表（支援所有歷史列，不再限最新一列）
  function buildSys08PeriodBufferMap(target) {
    const map = {};
    if (!target || !Array.isArray(target.years) || target.years.length === 0) return map;

    const byYear = {};
    target.years.forEach(y => {
      if (y && Number(y.year) > 0) byYear[Number(y.year)] = y;
    });

    const pickQuarter = (yObj, preferredPayMonths) => {
      if (!yObj || !Array.isArray(yObj.quarters)) return null;
      for (const pm of preferredPayMonths) {
        const hit = yObj.quarters.find(q => q && Number(q.payMonth) === pm && (num(q.incomeBuf, 0) > 0 || num(q.capBuf, 0) > 0));
        if (hit) return hit;
      }
      return null;
    };

    const allYears = Object.keys(byYear).map(Number);
    const minY = Math.min(...allYears) - 1;
    const maxY = Math.max(...allYears);

    for (let yr = minY; yr <= maxY; yr++) {
      // H1（上半年 6/30 財報）：優先取當年 7月發(6月除) → 6月發 → 8月發 → 5月發 → 4月發；次取當年 8/31 淨值組成
      const yCur = byYear[yr];
      if (yCur) {
        const qH1 = pickQuarter(yCur, [7, 6, 8, 5, 4]);
        if (qH1) {
          map[`${yr}H1`] = {
            b: num(qH1.incomeBuf, 0),
            c: num(qH1.capBuf, 0),
            source: 'sys08'
          };
        } else if (num(yCur.incomeSmoothing, 0) > 0 || num(yCur.capitalGainSmoothing, 0) > 0) {
          map[`${yr}H1`] = {
            b: num(yCur.incomeSmoothing, 0),
            c: num(yCur.capitalGainSmoothing, 0),
            source: 'sys08'
          };
        }
      }

      // H2（下半年 12/31 財報）：優先取次年 1月發(上年12除) → 當年 12月發 → 11月發 → 10月發
      const yNext = byYear[yr + 1];
      const qNextJan = yNext ? pickQuarter(yNext, [1, 2]) : null;
      const qCurEnd = yCur ? pickQuarter(yCur, [12, 11, 10]) : null;
      const qH2 = qNextJan || qCurEnd;
      if (qH2) {
        map[`${yr}H2`] = {
          b: num(qH2.incomeBuf, 0),
          c: num(qH2.capBuf, 0),
          source: 'sys08'
        };
      }
    }
    return map;
  }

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

    return sorted.map((rawRec, idx) => {
      const rec = opts.code ? enrichRecordWithDivComp(opts.code, rawRec) : rawRec;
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

      const auditDiff = begNav + rawNetInv - rawDist + rawCapAcctNet - endNav;
      const auditTol = Math.max(1000, Math.abs(endNav) * 0.00001);
      const auditOk = Math.abs(auditDiff) <= auditTol;

      let endLots = num(rec.end_units_lots, 0);
      if (endLots <= 0 && endNav > 0 && endNavUnit > 0) {
        endLots = endNav / (endNavUnit * 1000);
      }
      const U_t = endLots * 1000;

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
          pairedH1Found = (begNav === 0);
        }
      }

      const qA_amt = Math.max(0, num(rec.qA_amt, 0));
      const qA_pct = Math.max(0, Math.min(100, num(rec.qA_cap_pct, 0))) / 100;
      const qB_amt = Math.max(0, num(rec.qB_amt, 0));
      const qB_pct = Math.max(0, Math.min(100, num(rec.qB_cap_pct, 0))) / 100;
      const distTotalUnit = qA_amt + qB_amt;
      const distCapUnit = (qA_amt * qA_pct) + (qB_amt * qB_pct);
      const capDistRatio = distTotalUnit > 0 ? (distCapUnit / distTotalUnit) : 0;

      const pDistCapTwd = pDist * capDistRatio;
      const pNetRealizedTwd = pRealized - pDistCapTwd;
      const pDistDivTwd = pDist * (1 - capDistRatio);
      const pNetDivTwd = pNetInv - pDistDivTwd;
      const distDivUnit = Math.max(0, distTotalUnit - distCapUnit);
      const compPeriodSum = opts.code ? summarizeDivCompForPeriod(opts.code, pid) : null;
      const p54cPct = compPeriodSum ? compPeriodSum.c54Pct : null;
      const pEqPct = compPeriodSum ? compPeriodSum.eqPct : null;

      const initTwd = (idx === 0) ? num(rec.init_realized_twd, 0) : prevEndRealizedTwd;
      const endRealizedTwd = initTwd + pNetRealizedTwd;
      const estRealizedUnitA = U_t > 0 ? (endRealizedTwd / U_t) : 0;

      const initUnitB = (idx === 0) ? (U_t > 0 ? (num(rec.init_realized_twd, 0) / U_t) : 0) : prevUnitB;
      const pRealizedUnit = U_t > 0 ? (pRealized / U_t) : 0;
      const estRealizedUnitB = initUnitB + pRealizedUnit - distCapUnit;

      const unitDilutionRatio = (idx > 0 && prevUnits > 0 && U_t > 0) ? ((U_t / prevUnits) - 1) : null;

      const isLatestRow = (idx === sorted.length - 1);
      const hasOfficialB = rec.official_b_unit !== '' && rec.official_b_unit !== null && rec.official_b_unit !== undefined && Number.isFinite(Number(rec.official_b_unit));
      const pBuf = (opts.periodBufMap && opts.periodBufMap[pid]) ? opts.periodBufMap[pid] : null;

      // 將期別轉換為期末年月（YYYYH1 -> YYYY-06；YYYYH2 / YYYYFY -> YYYY-12）以對接外掛 history[ym]
      const pmYm = (() => {
        const m = String(pid || '').toUpperCase().match(/^(20\d{2})(H1|H2|FY)$/);
        if (!m) return '';
        return `${m[1]}-${m[2] === 'H1' ? '06' : '12'}`;
      })();
      const histSnap = (pmYm && opts.pluginHistoryMap && opts.pluginHistoryMap[pmYm]) ? opts.pluginHistoryMap[pmYm] : null;

      // v2.2：歷史財報列只採該期財報／該期末歷史快照／淨值恆等式反算，絕不將今日即時 plugin B/C 倒灌進過往財報期別
      let officialB = null;
      let officialBSource = '';
      if (hasOfficialB) {
        officialB = num(rec.official_b_unit, 0);
        officialBSource = 'period';
      } else if (histSnap && Number.isFinite(histSnap.b) && histSnap.b >= 0 && histSnap.b < 10 && (endNavUnit <= 0 || histSnap.b < endNavUnit * 0.5)) {
        // 防呆：過濾爬蟲/回補誤抓之離群值（例如 cathay_backfill 誤抓 50.0 或發行面額 15.0）
        officialB = histSnap.b;
        officialBSource = 'plugin_hist';
      } else if (pBuf && Number.isFinite(pBuf.b) && pBuf.b > 0) {
        officialB = pBuf.b;
        officialBSource = 'sys08';
      }

      let officialC = null;
      let officialCSource = '';
      if (histSnap && Number.isFinite(histSnap.c)) {
        officialC = histSnap.c;
        officialCSource = 'plugin_hist';
      } else if (pBuf && Number.isFinite(pBuf.c) && pBuf.c > 0) {
        officialC = pBuf.c;
        officialCSource = 'sys08';
      } else if (endNavUnit > 0 && officialB !== null) {
        officialC = endNavUnit - par - officialB;
        officialCSource = hasOfficialB ? 'period' : 'nav_identity';
      }
      const estUnrealizedUnitA = (officialC !== null) ? (officialC - estRealizedUnitA) : null;
      const estUnrealizedUnitB = (officialC !== null) ? (officialC - estRealizedUnitB) : null;

      const lockDeductionA = (estUnrealizedUnitA !== null && estUnrealizedUnitA < 0) ? estUnrealizedUnitA : 0;
      const lockDeductionB = (estUnrealizedUnitB !== null && estUnrealizedUnitB < 0) ? estUnrealizedUnitB : 0;
      const distributableCapA = Math.max(0, estRealizedUnitA + lockDeductionA);
      const distributableCapB = Math.max(0, estRealizedUnitB + lockDeductionB);

      const pNetInvUnit = U_t > 0 ? (pNetInv / U_t) : 0;
      const totalDistributableUnit = (officialB !== null) ? (distributableCapA + officialB) : null;

      const targetQ = (opts.targetQCapDist > 0 ? num(opts.targetQCapDist, defaultTargetQ) : num(rec.target_q_cap_dist, defaultTargetQ)) || 0.60;
      const runwayQA = targetQ > 0 ? (distributableCapA / targetQ) : 0;
      const runwayQB = targetQ > 0 ? (distributableCapB / targetQ) : 0;
      const totalRunwayQ = (totalDistributableUnit !== null && targetQ > 0) ? (totalDistributableUnit / targetQ) : null;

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
        endNavTotal: endNav,
        endNavUnit,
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
        pDistDivTwd,
        distDivUnit,
        p54cPct,
        pEqPct,
        pNetRealizedTwd,
        pNetDivTwd,
        endRealizedTwd,
        estRealizedUnitA,
        estRealizedUnitB,
        unitDilutionRatio,
        pNetInvUnit,
        officialB,
        officialBSource,
        officialC,
        officialCSource,
        estUnrealizedUnitA,
        estUnrealizedUnitB,
        isLockedByUnrealizedLoss: lockDeductionA < 0,
        distributableCapA,
        distributableCapB,
        totalDistributableUnit,
        targetQ,
        runwayQA,
        runwayQB,
        totalRunwayQ,
        impliedCapRatioA,
        impliedCapRatioB
      };
    });
  }

  // 解析 AI 產出的 JSON（支援單期物件、多期陣列、整份 etf_financial_reservoir_db.json、含 ```json 標記）
  function parseImportedJsonPayload(rawInput, targetCode = '') {
    let cleaned = String(rawInput || '').trim();
    if (!cleaned) throw new Error('請先貼上 JSON 內容');
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
    if (fence) cleaned = fence[1].trim();
    const parsed = JSON.parse(cleaned);

    let list = [];
    const normTarget = normCode(targetCode);
    if (Array.isArray(parsed)) {
      list = parsed;
    } else if (parsed && parsed.items && typeof parsed.items === 'object') {
      const entry = (normTarget && parsed.items[normTarget])
        ? parsed.items[normTarget]
        : Object.values(parsed.items)[0];
      if (!entry || !Array.isArray(entry.records)) {
        throw new Error('共享財報庫 JSON 中找不到對應標的的 records 陣列');
      }
      list = entry.records;
    } else if (parsed && Array.isArray(parsed.records)) {
      list = parsed.records;
    } else if (parsed && typeof parsed === 'object' && parsed.period_id) {
      list = [parsed];
    } else {
      throw new Error('JSON 格式不符：請確認包含 period_id 或 records 陣列');
    }

    return list.map(item => {
      const pid = String(item.period_id || '').trim().toUpperCase();
      const rType = String(item.report_type || '').toUpperCase() === 'FY' || pid.endsWith('H2') ? 'FY' : 'H1';
      const issue = Math.abs(num(item.raw_issue, 0));
      const redemp = -Math.abs(num(item.raw_redemption, 0));
      const realized = num(item.raw_realized_gain, 0);
      const unreal = num(item.raw_unrealized_chg, 0);
      const fx = num(item.raw_fx_unrealized_chg, 0);
      let capNet = (item.raw_cap_acct_net !== undefined && item.raw_cap_acct_net !== null && item.raw_cap_acct_net !== '')
        ? num(item.raw_cap_acct_net, 0)
        : (issue + redemp + realized + unreal + fx);

      const rec = {
        period_id: pid,
        report_type: rType,
        par_value: num(item.par_value, 15.0),
        beg_nav_total: Math.round(num(item.beg_nav_total, 0)),
        raw_net_inv_inc: Math.round(num(item.raw_net_inv_inc, 0)),
        raw_dist_total: Math.round(Math.abs(num(item.raw_dist_total, 0))),
        raw_realized_gain: Math.round(realized),
        raw_unrealized_chg: Math.round(unreal),
        raw_redemption: Math.round(redemp),
        raw_cap_acct_net: Math.round(capNet),
        end_nav_total: Math.round(num(item.end_nav_total, 0)),
        end_nav_unit: num(item.end_nav_unit, 0),
        end_units_lots: Math.round(num(item.end_units_lots, 0)),
        official_b_unit: (item.official_b_unit !== undefined && item.official_b_unit !== null && item.official_b_unit !== '') ? num(item.official_b_unit, 0) : '',
        qA_amt: num(item.qA_amt, 0),
        qA_cap_pct: num(item.qA_cap_pct, 0),
        qB_amt: num(item.qB_amt, 0),
        qB_cap_pct: num(item.qB_cap_pct, 0),
        init_realized_twd: num(item.init_realized_twd, 0),
        target_q_cap_dist: num(item.target_q_cap_dist, 0.60),
        note: String(item.note || '').trim()
      };

      // 張數防呆
      if (rec.end_nav_total > 0 && rec.end_nav_unit > 0) {
        const expectedLots = Math.round(rec.end_nav_total / (rec.end_nav_unit * 1000));
        if (expectedLots > 0 && (rec.end_units_lots <= 0 || Math.abs(rec.end_units_lots - expectedLots) / expectedLots > 0.05)) {
          rec.end_units_lots = expectedLots;
        }
      }
      return enrichRecordWithDivComp(normTarget, rec);
    });
  }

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
    } catch (e) {}
    divCompLoaded = true;
    return divCompDb;
  }

  async function loadSharedReservoirDb(force = false) {
    if (reservoirDbLoaded && !force) return reservoirDb;
    try {
      const resp = await fetch(`${RESERVOIR_DB_URL}?_t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        const parsed = await resp.json();
        if (parsed && parsed.items) {
          reservoirDb = parsed;
          reservoirDbUpdatedAt = parsed.updatedAt || '';
        }
      }
    } catch (e) {}
    reservoirDbLoaded = true;
    return reservoirDb;
  }

  async function loadScaleDb(force = false) {
    if (scaleDbLoaded && !force) return scaleDb;
    try {
      const resp = await fetch(`${SCALE_DB_URL}?_t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        const parsed = await resp.json();
        if (parsed && (parsed.months || parsed.items || parsed.catalog)) {
        scaleDb = parsed;
        if (parsed.catalog && typeof global !== 'undefined') {
          global.__SYS08_SCALE_CATALOG = parsed.catalog;
        }
      }
      }
    } catch (e) {}
    scaleDbLoaded = true;
    return scaleDb;
  }

  async function loadNavHistoryDb(force = false) {
    if (navHistoryLoaded && !force) return navHistoryDb;
    if (!force && typeof global !== 'undefined' && global.__SYS08_NAV_HISTORY) {
      navHistoryDb = global.__SYS08_NAV_HISTORY;
      navHistoryLoaded = true;
      return navHistoryDb;
    }
    try {
      const resp = await fetch(`${NAV_HISTORY_DB_URL}?_t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        const parsed = await resp.json();
        if (parsed && parsed.items) {
          navHistoryDb = parsed;
          if (typeof global !== 'undefined') global.__SYS08_NAV_HISTORY = parsed;
        }
      }
    } catch (e) {}
    navHistoryLoaded = true;
    return navHistoryDb;
  }

  async function loadDivCalendarDb(force = false) {
    if (divCalendarLoaded && !force) return divCalendarDb;
    if (!force && typeof global !== 'undefined' && global.__SYS08_DIV_CALENDAR) {
      divCalendarDb = global.__SYS08_DIV_CALENDAR;
      divCalendarLoaded = true;
      return divCalendarDb;
    }
    try {
      const resp = await fetch(`${DIV_CALENDAR_DB_URL}?_t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        const parsed = await resp.json();
        if (parsed && parsed.items) {
          divCalendarDb = parsed;
          if (typeof global !== 'undefined') global.__SYS08_DIV_CALENDAR = parsed;
        }
      }
    } catch (e) {}
    divCalendarLoaded = true;
    return divCalendarDb;
  }

  function getLatestNavHistorySnapshot(code) {
    const c = normCode(code);
    const db = navHistoryDb || (typeof global !== 'undefined' ? global.__SYS08_NAV_HISTORY : null);
    if (!c || !db || !db.items || !Array.isArray(db.items[c]) || db.items[c].length === 0) return null;
    const arr = db.items[c];
    for (let i = arr.length - 1; i >= 0; i--) {
      const row = arr[i];
      if (!Array.isArray(row) || row.length < 2) continue;
      const dt = String(row[0] || '').trim();
      const price = num(row[1], 0);
      const nav = num(row[2] ?? row[1], 0);
      if (nav > 0 || price > 0) {
        return { date: dt, price: price > 0 ? price : nav, nav: nav > 0 ? nav : price };
      }
    }
    return null;
  }

  function getLatestScaleSnapshot(code) {
    const c = normCode(code);
    if (!c || !scaleDb || typeof scaleDb !== 'object') return null;
    const parseEntry = (it, ym) => {
      if (!it || typeof it !== 'object') return null;
      const rawScale = num(it.scale ?? it.aum ?? it.fundSize ?? it.navTotal, 0);
      const scaleYi = rawScale > 1e6 ? (rawScale / 1e8) : rawScale;
      const nav = num(it.nav ?? it.price ?? it.close, 0);
      const lots = num(it.lots ?? it.unitsLots, 0);
      if (scaleYi > 0 || nav > 0) return { scaleYi, nav, lots, ym: ym || it.date || it.ym || '' };
      return null;
    };
    if (scaleDb.months && typeof scaleDb.months === 'object') {
      const yms = Object.keys(scaleDb.months).filter(k => /^\d{4}-\d{2}/.test(k)).sort();
      for (let i = yms.length - 1; i >= 0; i--) {
        const ym = yms[i];
        const items = scaleDb.months[ym] && scaleDb.months[ym].items;
        const hit = parseEntry(items && items[c], ym);
        if (hit) return hit;
      }
    }
    if (scaleDb.items && typeof scaleDb.items === 'object' && scaleDb.items[c]) {
      const hit = parseEntry(scaleDb.items[c], scaleDb.updatedAt || '');
      if (hit) return hit;
    }
    return null;
  }

  // 取得 SYS_08 最新一季手填的收益/資本平準金，供頂部 KPI 卡片呈現「最新現況」
  function getLatestSys08LiveSnapshot(target) {
    if (!target || !Array.isArray(target.years) || target.years.length === 0) return null;
    const sortedYears = [...target.years].filter(y => y && Number(y.year) > 0).sort((a, b) => Number(a.year) - Number(b.year));
    for (let yi = sortedYears.length - 1; yi >= 0; yi--) {
      const yObj = sortedYears[yi];
      const qs = Array.isArray(yObj.quarters) ? yObj.quarters : [];
      for (let qi = qs.length - 1; qi >= 0; qi--) {
        const q = qs[qi];
        if (!q) continue;
        const b = num(q.incomeBuf, 0);
        const c = num(q.capBuf, 0);
        if (b > 0 || c > 0) {
          const qTag = qs.length === 4 ? `Q${qi + 1}` : (q.payMonth ? `${q.payMonth}月` : `第${qi + 1}期`);
          return {
            b: b > 0 ? b : null,
            c: c > 0 ? c : null,
            price: num(q.price ?? q.preExPrice, 0),
            label: `${yObj.year} ${qTag}`
          };
        }
      }
      const inc = num(yObj.incomeSmoothing, 0);
      const cg = num(yObj.capitalGainSmoothing, 0);
      if (inc > 0 || cg > 0) {
        return {
          b: inc > 0 ? inc : null,
          c: cg > 0 ? cg : null,
          price: 0,
          label: `${yObj.year} 8/31`
        };
      }
    }
    return null;
  }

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
      s.onerror = () => reject(new Error('無法連線載入 pdf.js，請改用 AI 讀表 JSON 匯入'));
      document.head.appendChild(s);
    });
  }

  function normalizeChineseRocYears(str) {
    const digitMap = { '零': '0', '〇': '0', '○': '0', '一': '1', '二': '2', '三': '3', '四': '4', '五': '5', '六': '6', '七': '7', '八': '8', '九': '9' };
    return String(str || '').replace(/民國\s*([零〇○一二三四五六七八九]{2,3})\s*年/g, (m, zh) => {
      const digits = zh.split('').map(ch => digitMap[ch] || ch).join('');
      return `民國${digits}年`;
    });
  }

  // 備援純文字解析器（相容 Chrome OCR 斷字/斷逗號＋勤業/安永/元大）
  function parseFinancialReportText(rawText) {
    let pre = normalizeChineseRocYears(String(rawText || '').replace(/\r/g, '\n'));
    pre = pre.replace(/(\d),\s+(\d{3})/g, '$1,$2').replace(/(\d),\s+(\d{3})/g, '$1,$2');
    const cleanLines = pre.split('\n').map(l => {
      let s = l.replace(/\s+/g, ' ').trim();
      s = s.replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2')
           .replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2');
      return s;
    }).filter(Boolean);
    const fullStr = cleanLines.join('\n');

    const isThousand = /單位\s*[:：]?\s*(?:除[^，。\n]*外[，,]?\s*)?(?:餘金額為)?新[臺台]幣\s*[仟千]元/i.test(fullStr);
    const unitMult = isThousand ? 1000 : 1;

    let periodId = '';
    let reportType = 'H1';
    const rocHalf = /民國\s*(\d{2,3})\s*(?:及\s*\d{2,3}\s*)?年(?:\s*上半年度|[\s\S]{0,18}1\s*月\s*1\s*日[\s\S]{0,10}6\s*月\s*30\s*日|一月一日至六月三十日)/.exec(fullStr);
    const rocFull = /民國\s*(\d{2,3})\s*(?:及\s*\d{2,3}\s*)?年度/.exec(fullStr);
    const rocDecEnd = /民國\s*(\d{2,3})\s*年[\s\S]{0,40}(?:至\s*12\s*月\s*31\s*日|至十二月三十一日)/.exec(fullStr);
    const rocJunEnd = /民國\s*(\d{2,3})\s*年[\s\S]{0,40}(?:至\s*6\s*月\s*30\s*日|至六月三十日)/.exec(fullStr);
    if (rocHalf || rocJunEnd) {
      const m = rocHalf || rocJunEnd;
      periodId = `${Number(m[1]) + 1911}H1`;
      reportType = 'H1';
    } else if (rocFull || rocDecEnd) {
      const m = rocFull || rocDecEnd;
      periodId = `${Number(m[1]) + 1911}H2`;
      reportType = 'FY';
    }

    let par_value = null;
    const parMatch = /(?:每受益權單位)?(?:發行價格|發行面額|面額)(?:為)?(?:新[臺台]幣)?\s*\$?\s*(\d{1,3}(?:\.\d{1,2})?)\s*元/.exec(fullStr);
    if (parMatch) {
      const pv = Number(parMatch[1]);
      if (Number.isFinite(pv) && pv >= 5 && pv <= 200) par_value = pv;
    }

    const NUM_TOKEN_RE = /[\(（]\s*-?\d{1,3}(?:,\d{3})+(?:\.\d+)?\s*[\)）]|[\(（]\s*-?\d{4,}(?:\.\d+)?\s*[\)）]|-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d{5,}(?:\.\d+)?/g;
    const parseSignedNum = (token) => {
      if (!token) return null;
      const t = token.trim();
      const isNeg = /^[\(（].*[\)）]$/.test(t) || /^-/.test(t);
      const cleaned = t.replace(/[()（）,$\s]/g, '');
      const val = Number(cleaned);
      if (!Number.isFinite(val)) return null;
      return isNeg ? -Math.abs(val) : val;
    };

    const findAmountByRegex = (regexList) => {
      for (const re of regexList) {
        for (let i = 0; i < cleanLines.length; i++) {
          const ln = cleanLines[i];
          if (re.test(ln)) {
            const after = ln.replace(re, '');
            const mSame = after.match(NUM_TOKEN_RE);
            if (mSame && mSame.length > 0) {
              const v = parseSignedNum(mSame[0]);
              if (v !== null) return v * unitMult;
            }
            if (i + 1 < cleanLines.length) {
              const nextLn = cleanLines[i + 1];
              const looksLikeNewItem = /^(?:期初|年初|期末|年底|本期|本年度|發行|買回|已實現|未實現|收益分配|收入|費用)/.test(nextLn);
              if (!looksLikeNewItem) {
                const mNext = nextLn.match(NUM_TOKEN_RE);
                if (mNext && mNext.length > 0) {
                  const v = parseSignedNum(mNext[0]);
                  if (v !== null) return v * unitMult;
                }
              }
            }
          }
        }
      }
      return null;
    };

    const beg_nav_total = findAmountByRegex([/(?:期初|年初)淨資產(?:總額)?/]);
    const raw_net_inv_inc = findAmountByRegex([/(?:本期|本年度)淨投資(?:利益|損失|損益|收益)/, /淨投資(?:利益|損失|損益|收益)/]);
    const raw_dist_total_signed = findAmountByRegex([
      /(?:本期|本年度)?已發放淨投資收益/,
      /^(?:本期|本年度)?收益分配(?:\s*[-－（(]|\s|$)/,
      /(?:本期|本年度)?收益分配(?:（附註|\(附註|\s*[-－（(]|\s+$)/
    ]);
    const raw_issue_signed = findAmountByRegex([/發行受益權單位(?:價款)?/]);
    const raw_redemption_signed = findAmountByRegex([/買回受益權單位(?:價款)?/]);
    const raw_realized_gain = findAmountByRegex([/(?:本期|本年度)?已實現資本(?:利得|損失|損益)(?!平準)/, /已實現資本(?:利得|損失|損益)/]);
    const raw_unrealized_chg = findAmountByRegex([
      /(?:本期|本年度)?未實現資本(?:利得|損失|損益)(?:或損失)?(?:之)?(?:淨)?(?:變動|增加|減少)/,
      /未實現資本(?:利得|損失|損益)(?:或損失)?(?:之)?(?:淨)?(?:變動|增加|減少)/
    ]);
    const raw_fx_unrealized_chg = findAmountByRegex([/未實現兌換損益(?:之)?(?:淨)?(?:變動|增加|減少)/]);
    let raw_cap_acct_net = findAmountByRegex([/(?:本期|本年度)?資本帳戶(?:淨)?變動/, /資本帳戶合計/]);
    const end_nav_total = findAmountByRegex([/(?:期末|年底)淨資產(?:總額)?/]);

    let capAcctAutoComputed = false;
    if (raw_cap_acct_net === null && (raw_issue_signed !== null || raw_redemption_signed !== null) && raw_realized_gain !== null) {
      raw_cap_acct_net = (raw_issue_signed !== null ? Math.abs(raw_issue_signed) : 0)
        + (raw_redemption_signed !== null ? -Math.abs(raw_redemption_signed) : 0)
        + (raw_realized_gain || 0)
        + (raw_unrealized_chg || 0)
        + (raw_fx_unrealized_chg || 0);
      capAcctAutoComputed = true;
    }

    let end_nav_unit = null;
    let end_units_lots = null;
    for (let i = 0; i < cleanLines.length; i++) {
      const ln = cleanLines[i];
      if (end_nav_unit === null && /每(?:受益權)?單位(?:平均)?淨資產/.test(ln)) {
        const m = ln.match(/(\d{1,4}\.\d{2,4})/);
        if (m) end_nav_unit = Number(m[1]);
      }
      if (end_units_lots === null && /發行在外受益權單位/.test(ln)) {
        const m = ln.match(/(\d{1,3}(?:,\d{3})+)/);
        if (m) {
          const units = Number(m[1].replace(/,/g, ''));
          if (Number.isFinite(units) && units >= 1000) end_units_lots = Math.round(units / 1000);
        }
      }
    }
    if (end_nav_total > 0 && end_nav_unit > 0) {
      const expectedLots = Math.round(end_nav_total / (end_nav_unit * 1000));
      if (expectedLots > 0 && (end_units_lots === null || Math.abs(end_units_lots - expectedLots) / expectedLots > 0.05)) {
        end_units_lots = expectedLots;
      }
    }

    const foundCount = [
      beg_nav_total !== null || (end_nav_total !== null && raw_cap_acct_net !== null),
      raw_net_inv_inc !== null,
      raw_dist_total_signed !== null || (end_nav_total !== null && beg_nav_total === null),
      raw_realized_gain !== null,
      raw_cap_acct_net !== null,
      end_nav_total !== null
    ].filter(Boolean).length;

    return {
      isThousand, capAcctAutoComputed, par_value,
      period_id: periodId, report_type: reportType,
      beg_nav_total: beg_nav_total !== null ? beg_nav_total : 0,
      raw_net_inv_inc,
      raw_dist_total: raw_dist_total_signed !== null ? Math.abs(raw_dist_total_signed) : 0,
      raw_realized_gain, raw_unrealized_chg, raw_fx_unrealized_chg,
      raw_redemption: raw_redemption_signed !== null ? -Math.abs(raw_redemption_signed) : null,
      raw_cap_acct_net, end_nav_total, end_nav_unit, end_units_lots, foundCount
    };
  }

  async function extractPdfText(file) {
    const pdfjs = await ensurePdfJs();
    const buf = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: buf }).promise;
    const maxPages = Math.min(doc.numPages, 25);
    const parts = [];
    for (let p = 1; p <= maxPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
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
    return { text: parts.join('\n'), numPages: doc.numPages };
  }

  function getHostTarget() {
    if (typeof global.getCurrentTarget === 'function') return global.getCurrentTarget();
    return null;
  }

  function saveHostState() {
    if (typeof global.scheduleSaveToLocalStorage === 'function') global.scheduleSaveToLocalStorage();
    else if (typeof global.saveToLocalStorage === 'function') global.saveToLocalStorage();
  }

  function getHostTargetsInfo() {
    // 注意：宿主頁面以 `let appState = ...` 宣告，瀏覽器中不會掛在 window.appState，須直接讀取詞法全域 appState
    let st = null;
    try {
      st = (typeof appState !== 'undefined' && appState) ? appState : ((typeof global.appState !== 'undefined' && global.appState) ? global.appState : null);
    } catch (_) {
      st = (typeof global.appState !== 'undefined' && global.appState) ? global.appState : null;
    }
    if (st && Array.isArray(st.targets) && st.targets.length > 0) {
      const idx = Math.max(0, Math.min(st.targets.length - 1, Number(st.activeTargetIndex) || 0));
      return { state: st, targets: st.targets, index: idx };
    }
    const t = getHostTarget();
    return { state: st, targets: t ? [t] : [], index: 0 };
  }

  function getTargetShortLabel(t) {
    if (!t) return 'ETF';
    const c = normCode(t.code) || 'ETF';
    const nm = String(t.name || t.title || '').trim();
    if (nm && nm.toUpperCase() !== c) {
      return `${c} · ${nm.slice(0, 10)}`;
    }
    // 若標的本身沒存 name，自動從外掛庫或共享財報庫補齊簡稱
    try {
      const navPlugin = global.EtfNavCompPlugin || null;
      const snap = navPlugin && typeof navPlugin.getLatest === 'function' ? navPlugin.getLatest(c) : null;
      const shared = (reservoirDb && reservoirDb.items && reservoirDb.items[c]) || null;
      const extraName = (snap && snap.name) || (shared && shared.name) || '';
      if (extraName && extraName.toUpperCase() !== c) {
        return `${c} · ${String(extraName).trim().slice(0, 10)}`;
      }
    } catch (_) {}
    return c;
  }

  function switchHostTarget(newIndex) {
    const info = getHostTargetsInfo();
    if (!info.state || info.targets.length <= 1) return;
    const len = info.targets.length;
    const targetIdx = ((Number(newIndex) % len) + len) % len;
    if (targetIdx === info.index) return;

    // 鎖定目前捲動位置，讓使用者連續左右切換比較各檔水庫時不跳回頁頂
    const keepY = (typeof global.scrollY === 'number') ? global.scrollY : 0;
    const keepX = (typeof global.scrollX === 'number') ? global.scrollX : 0;

    info.state.activeTab = String(targetIdx);
    info.state.activeTargetIndex = targetIdx;
    if (typeof global.saveToLocalStorage === 'function') {
      try { global.saveToLocalStorage(); } catch (_) {}
    } else {
      saveHostState();
    }
    if (typeof global.renderAll === 'function') {
      global.renderAll();
    } else {
      renderTargetReservoirPanel();
    }
    if (typeof global.requestAnimationFrame === 'function') {
      global.requestAnimationFrame(() => {
        try { global.scrollTo(keepX, keepY); } catch (_) {}
      });
    }
  }

  function stepHostTarget(delta) {
    const info = getHostTargetsInfo();
    if (info.targets.length <= 1) return;
    switchHostTarget(info.index + delta);
  }

  // 支援鍵盤 ← / → 快速切換標的（在未輸入文字框、非編輯器開啟時生效）
  if (global.document && typeof global.document.addEventListener === 'function' && !global.__sys08ResKeyBound) {
    global.__sys08ResKeyBound = true;
    global.document.addEventListener('keydown', (e) => {
      if (!e || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (editorState && editorState.open) return;
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      const info = getHostTargetsInfo();
      if (info.targets.length <= 1) return;
      const mount = global.document.getElementById('targetReservoirPanel');
      if (!mount || mount.offsetParent === null) return;
      e.preventDefault();
      stepHostTarget(e.key === 'ArrowRight' ? 1 : -1);
    });
  }

  // 將共享財報庫無損增量合併寫入 target.capReservoir（保留使用者自填的 official_b_unit、自訂 targetQCapDist 與 isManual 手動編輯期別）
  function mergeSharedPackIntoTarget(target, sharedPack, opts) {
    if (!target || !sharedPack || !Array.isArray(sharedPack.records)) return 0;
    const incrementalOnly = !!(opts && opts.incrementalOnly);
    const code = normCode(target.code);
    const res = ensureTargetReservoir(target);
    const sharedDefaultTargetQ = num(sharedPack.targetQCapDist, 0.60);
    const curTargetQ = Number(res.targetQCapDist);
    const hasCustomTarget = res.targetQUserSet === true
      || (Number.isFinite(curTargetQ) && curTargetQ > 0 && Math.abs(curTargetQ - sharedDefaultTargetQ) >= 0.001);
    const preservedTargetQ = (hasCustomTarget && Number.isFinite(curTargetQ) && curTargetQ > 0)
      ? Math.round(curTargetQ * 100) / 100
      : sharedDefaultTargetQ;

    const newPar = num(sharedPack.parValue, res.parValue || 15.0);
    let changed = 0;
    if (!incrementalOnly || !res.parValue) {
      if (res.parValue !== newPar) { res.parValue = newPar; if (!incrementalOnly) changed++; }
    }
    res.targetQCapDist = preservedTargetQ;
    if (hasCustomTarget) res.targetQUserSet = true;
    if (!incrementalOnly) res.userCleared = false;

    const CORE_FIELDS = [
      'beg_nav_total', 'end_nav_total', 'end_nav_unit', 'end_units_lots',
      'raw_net_inv_inc', 'raw_dist_total', 'raw_cap_acct_net',
      'dist_cap_twd', 'dist_div_twd', 'init_realized_twd', 'official_c_unit'
    ];
    sharedPack.records.forEach(rawRec => {
      const sRec = enrichRecordWithDivComp(code, { ...rawRec });
      if (hasCustomTarget) sRec.target_q_cap_dist = preservedTargetQ;
      const dupIdx = res.records.findIndex(r => String(r.period_id).toUpperCase() === sRec.period_id);
      if (dupIdx >= 0) {
        const prev = res.records[dupIdx];
        if (incrementalOnly && prev && prev.isManual === true) return;
        const mergedRec = {
          ...sRec,
          official_b_unit: (prev.official_b_unit !== '' && prev.official_b_unit !== undefined && prev.official_b_unit !== null) ? prev.official_b_unit : sRec.official_b_unit,
          target_q_cap_dist: hasCustomTarget ? preservedTargetQ : sRec.target_q_cap_dist
        };
        if (incrementalOnly) {
          const isDiff = CORE_FIELDS.some(k => {
            const a = prev[k];
            const b = mergedRec[k];
            if ((a === undefined || a === null || a === '') && (b === undefined || b === null || b === '')) return false;
            return String(a) !== String(b);
          });
          if (!isDiff) return;
        }
        res.records[dupIdx] = mergedRec;
        changed++;
      } else {
        res.records.push(sRec);
        changed++;
      }
    });
    return changed;
  }

  // 啟動與資料庫載入後：自動掃描全部投資組合（既有持股＋所有模擬組合），無損補齊共享財報新期別
  function syncAllTargetsWithSharedDb() {
    if (!reservoirDb || !reservoirDb.items) return 0;
    const info = getHostTargetsInfo();
    const st = info && info.state;
    if (!st) return 0;
    const seen = new Set();
    const allTargets = [];
    const pushList = (arr) => {
      if (!Array.isArray(arr)) return;
      arr.forEach(t => {
        if (t && typeof t === 'object' && !seen.has(t)) {
          seen.add(t);
          allTargets.push(t);
        }
      });
    };
    pushList(st.targets);
    if (Array.isArray(st.portfolios)) {
      st.portfolios.forEach(pf => pushList(pf && pf.targets));
    }
    let totalChanged = 0;
    allTargets.forEach(t => {
      const code = normCode(t && t.code);
      if (!code) return;
      const sharedPack = getSharedReservoirPack(code);
      if (!sharedPack) return;
      const res = ensureTargetReservoir(t);
      if (res.userCleared) return;
      const c = mergeSharedPackIntoTarget(t, sharedPack, { incrementalOnly: true });
      if (c > 0) totalChanged += c;
    });
    if (totalChanged > 0) {
      saveHostState();
    }
    return totalChanged;
  }

  // 全投信／全標的 3 層平準金與淨值防呆驗證（保留使用者手動覆蓋 isManual）
  function sanitizeNavCompSnap(code, rawSnap, navHistSnap, isNoDiv) {
    if (!rawSnap || typeof rawSnap !== 'object') return null;
    if (rawSnap.isManual === true) return rawSnap;
    const rawNav = num(rawSnap.nav ?? rawSnap.price, 0);
    const rawFace = (rawSnap.face !== null && rawSnap.face !== undefined && rawSnap.face !== '' && Number.isFinite(Number(rawSnap.face)))
      ? Number(rawSnap.face) : null;
    const rawB = rawSnap.b !== undefined ? rawSnap.b : rawSnap.incomeBuf;
    const rawC = rawSnap.c !== undefined ? rawSnap.c : rawSnap.capBuf;
    const bVal = (rawB !== null && rawB !== undefined && rawB !== '' && Number.isFinite(Number(rawB))) ? Number(rawB) : null;
    const cVal = (rawC !== null && rawC !== undefined && rawC !== '' && Number.isFinite(Number(rawC))) ? Number(rawC) : null;
    const refNav = (navHistSnap && num(navHistSnap.nav, 0) > 0) ? num(navHistSnap.nav, 0) : 0;

    // Layer 1：與官方歷史淨值庫交叉比對（偏差 > ±15% 判定爬蟲錯置，整筆丟棄改回退真實淨值）
    if (refNav > 0 && rawNav > 0 && Math.abs(rawNav - refNav) / refNav > 0.15) {
      return null;
    }
    // Layer 2：會計恆等式與數值合理性防呆
    const chkNav = refNav > 0 ? refNav : rawNav;
    if (rawFace !== null && rawFace <= 0) return null;
    if (bVal !== null && (bVal <= -10 || bVal >= 10 || (chkNav > 0 && Math.abs(bVal) > chkNav * 0.5))) {
      return null;
    }
    if (rawFace !== null && bVal !== null && cVal !== null && chkNav > 0) {
      if (Math.abs((rawFace + bVal + cVal) - chkNav) > Math.max(1.5, chkNav * 0.10)) {
        return null;
      }
    }
    // Layer 3：不配息 ETF 強制隔離外掛自動抓到的收益平準金 B（避免雜訊污染 A+B）
    if (isNoDiv && bVal !== null) {
      return { ...rawSnap, b: null, incomeBuf: null };
    }
    return rawSnap;
  }

  // 主渲染入口：掛載於 SYS_08 單一標的頁面 #targetReservoirPanel
  function summarizePostReportCapDist(code, latestPeriodId) {
    const pid = String(latestPeriodId || '').toUpperCase().trim();
    const m = pid.match(/^(\d{4})(H1|H2|FY)$/);
    let cutoffDate = '';
    let nextReportHint = '下期財報';
    let postHalfLabel = '後續';
    if (m) {
      const y = Number(m[1]);
      if (m[2] === 'H1') {
        cutoffDate = `${y}-06-30`;
        nextReportHint = `${y + 1}/02 年報`;
        postHalfLabel = 'H2';
      } else {
        cutoffDate = `${y}-12-31`;
        nextReportHint = `${y + 1}/08 半年報`;
        postHalfLabel = 'H1';
      }
    }
    const list = getDivCompositionList(code);
    let count = 0;
    let capUnit = 0;
    let totalUnit = 0;
    if (cutoffDate && Array.isArray(list)) {
      list.forEach(item => {
        const ex = String((item && item.exDate) || '').trim();
        if (!ex || ex <= cutoffDate) return;
        const amt = num(item.amt, 0);
        const pCap = num(item.pCap, 0);
        if (amt > 0) {
          count += 1;
          totalUnit += amt;
          capUnit += amt * (pCap / 100);
        }
      });
    }
    const capRatio = totalUnit > 0 ? (capUnit / totalUnit) : 0;
    const divUnit = Math.max(0, totalUnit - capUnit);
    const divRatio = totalUnit > 0 ? (divUnit / totalUnit) : 0;
    return { cutoffDate, nextReportHint, postHalfLabel, count, capUnit, divUnit, totalUnit, capRatio, divRatio };
  }

  let html2canvasPromise = null;
  function loadHtml2Canvas() {
    if (typeof global.html2canvas === 'function') return Promise.resolve(global.html2canvas);
    if (html2canvasPromise) return html2canvasPromise;
    const loadScript = (url) => new Promise((resolve, reject) => {
      const sc = document.createElement('script');
      sc.src = url;
      sc.async = true;
      sc.onload = () => {
        if (typeof global.html2canvas === 'function') resolve(global.html2canvas);
        else reject(new Error('html2canvas 載入後未註冊全域函式'));
      };
      sc.onerror = () => reject(new Error('無法載入 ' + url));
      (document.head || document.documentElement).appendChild(sc);
    });
    html2canvasPromise = loadScript(HTML2CANVAS_CDN_PRIMARY)
      .catch(() => loadScript(HTML2CANVAS_CDN_FALLBACK))
      .catch((err) => { html2canvasPromise = null; throw err; });
    return html2canvasPromise;
  }

  // 全市場主要 ETF 與收錄標的配息屬性對照表（0=不配息累積型, 1=年配, 2=半年配, 4=季配, 6=雙月配, 12=月配）
  const KNOWN_ETF_FREQ = {
    // 累積型・不配息
    '00407A': 0, '00418A': 0, '00646': 0, '00662': 0, '00757': 0, '00924': 0, '009816': 0, '009826': 0,
    // 年配 (1次/年)
    '0052': 1, '0053': 1, '0055': 1, '0057': 1, '006203': 1, '006204': 1,
    '00830': 1, '00916': 1, '00951': 1, '009806': 1, '009807': 1, '00987A': 1,
    // 半年配 (2次/年)
    '0050': 2, '006208': 2, '00692': 2, '00701': 2, '00733': 2, '00881': 2,
    '00892': 2, '00922': 2, '00923': 2, '00935': 2, '009804': 2, '00991A': 2,
    // 季配 (4次/年)
    '00405A': 4, '00416A': 4, '0056': 4, '00712': 4, '00713': 4, '00731': 4,
    '00850': 4, '00878': 4, '00888': 4, '00891': 4, '00894': 4, '00896': 4,
    '00904': 4, '00905': 4, '00912': 4, '00915': 4, '00918': 4, '00919': 4,
    '00921': 4, '00927': 4, '00938': 4, '00947': 4, '00960': 4, '00972': 4,
    '009802': 4, '009803': 4, '009809': 4, '009814': 4, '00998A': 4,
    '00679B': 4, '00687B': 4, '00696B': 4, '00720B': 4, '00724B': 4, '00725B': 4,
    '00726B': 4, '00740B': 4, '00741B': 4, '00749B': 4, '00750B': 4, '00751B': 4,
    '00756B': 4, '00758B': 4, '00760B': 4, '00761B': 4, '00768B': 4, '00777B': 4,
    '00778B': 4, '00779B': 4, '00789B': 4, '00791B': 4, '00840B': 4, '00841B': 4,
    '00890B': 4, '00931B': 4,
    // 雙月配 (6次/年)
    '00907': 6, '00930': 6,
    // 月配 (12次/年)
    '00730': 12, '00900': 12, '00929': 12, '00934': 12, '00936': 12, '00939': 12,
    '00940': 12, '00944': 12, '00946': 12, '00952': 12, '00961': 12, '00962': 12,
    '00981T': 12, '00982D': 12, '00983D': 12,
    '00933B': 12, '00937B': 12, '00942B': 12, '00945B': 12, '00948B': 12, '00950B': 12,
    '00959B': 12, '00967B': 12, '00970B': 12, '00980B': 12, '00981B': 12, '00983B': 12,
    '00984B': 12, '00989B': 12
  };

  function parseFreqValue(rawFreq) {
    if (typeof rawFreq === 'number') {
      if (rawFreq === 0) return 0;
      if (rawFreq > 0) return rawFreq;
      return null;
    }
    if (typeof rawFreq === 'string') {
      const s = rawFreq.toLowerCase().trim();
      if (!s) return null;
      if (s === '0' || s === 'none' || s === 'nodist' || s.includes('不配') || s.includes('累積') || s === 'acc') return 0;
      if (s.includes('雙月') || s.includes('bimonth') || s === '6') return 6;
      if (s.includes('月') || s.includes('month') || s === '12') return 12;
      if (s.includes('半年') || s.includes('semi') || s === '2') return 2;
      if (s.includes('年') || s.includes('year') || s.includes('annual') || s === '1') return 1;
      if (s.includes('季') || s.includes('quarter') || s === '4') return 4;
    }
    return null;
  }

  function getTargetFreqMeta(target, code) {
    const c = normCode(code || (target && target.code));
    let freq = null;

    // 0. 若已知為累積型不配息 ETF，直接回傳不配息（避免舊存檔殘留預設季配/月份干擾）
    const hasKnown = Object.prototype.hasOwnProperty.call(KNOWN_ETF_FREQ, c);
    if (hasKnown && KNOWN_ETF_FREQ[c] === 0) {
      return { freq: 0, isNoDiv: true, freqLabel: '不配息', unit: '', periodAdj: '', badgeClass: 'res-freq-n' };
    }

    // 1. 優先打通 SYS_07 共享全市場資料庫（etf_scale_db.json 的 catalog，涵蓋全市場 360+ 檔含最新 ETF）
    const scaleCat = (scaleDb && scaleDb.catalog && c && scaleDb.catalog[c]) ? scaleDb.catalog[c] : null;
    const scaleCatFreq = scaleCat
      ? parseFreqValue(scaleCat.dist && scaleCat.dist !== 'DIST' ? scaleCat.dist : scaleCat.distLabel)
      : null;
    if (scaleCatFreq === 0) {
      return { freq: 0, isNoDiv: true, freqLabel: '不配息', unit: '', periodAdj: '', badgeClass: 'res-freq-n' };
    }

    // 1b. 檢查主程式預設庫 SYS08_ETF_PRESET_DB 是否明確標示累積型不配息（frequency='custom' 且 exMonths=[]）
    const presetDb = (typeof global !== 'undefined' && global.SYS08_ETF_PRESET_DB) ? global.SYS08_ETF_PRESET_DB : null;
    const preset = (presetDb && c && presetDb[c]) ? presetDb[c] : null;
    if (preset && preset.frequency === 'custom' && Array.isArray(preset.exMonths) && preset.exMonths.length === 0) {
      return { freq: 0, isNoDiv: true, freqLabel: '不配息', unit: '', periodAdj: '', badgeClass: 'res-freq-n' };
    }

    // 2. 優先採用標的明確設定之 frequency 欄位
    if (target && typeof target === 'object') {
      if (target.frequency === 'custom' && Array.isArray(target.exMonths) && target.exMonths.length === 0 && Array.isArray(target.payMonths) && target.payMonths.length === 0) {
        return { freq: 0, isNoDiv: true, freqLabel: '不配息', unit: '', periodAdj: '', badgeClass: 'res-freq-n' };
      }
      const explicitFreq = parseFreqValue(
        target.frequency ?? target.divFreq ?? target.freq ?? target.payoutFreq ?? target.payoutsPerYear
      );
      if (explicitFreq !== null) {
        freq = explicitFreq;
      }
    }

    // 3. 若主程式有 SYS08_ETF_PRESET_DB，且 target 尚未明確設或仍停在預設季配但與預設庫不符，優先參考官方預設頻率
    const presetFreq = preset ? parseFreqValue(preset.frequency) : null;
    if (presetFreq !== null && (freq === null || (freq === 4 && presetFreq !== 4))) {
      freq = presetFreq;
    }

    // 4. 檢查內建已知 ETF 頻率修正表（處理特例覆寫，如 00930 雙月配、00730 月配）
    if (hasKnown && (freq === null || (freq === 4 && KNOWN_ETF_FREQ[c] !== 4))) {
      freq = KNOWN_ETF_FREQ[c];
    }

    // 4b. 若尚未命中特例，採用 SYS_07 共享全市場 catalog（360+ 檔）之配息頻率（自動涵蓋未來新增 ETF）
    if (scaleCatFreq !== null && (freq === null || (freq === 4 && scaleCatFreq !== 4))) {
      freq = scaleCatFreq;
    }

    // 5. 若仍無結果，再依實際配息組成歷史近一年次數判斷
    if (freq === null) {
      const list = getDivCompositionList(c);
      if (Array.isArray(list) && list.length > 0) {
        const latestEx = String(list[list.length - 1].exDate || '');
        const m = latestEx.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (m) {
          const cutoffYear = Number(m[1]) - 1;
          const cutoff = `${cutoffYear}-${m[2]}-${m[3]}`;
          const recentCount = list.filter(x => String(x.exDate || '') > cutoff).length;
          if (recentCount >= 9) freq = 12;
          else if (recentCount >= 5) freq = 6;
          else if (recentCount >= 3) freq = 4;
          else if (recentCount === 2) freq = 2;
          else if (recentCount === 1) freq = 1;
        }
      }
    }

    // 6. 最後才回退到 target.exMonths / payMonths 長度
    if (freq === null && target && typeof target === 'object') {
      if (Array.isArray(target.exMonths) && target.exMonths.length > 0) {
        freq = target.exMonths.length;
      } else if (Array.isArray(target.payMonths) && target.payMonths.length > 0) {
        freq = target.payMonths.length;
      }
    }

    if (freq === 0) return { freq: 0, isNoDiv: true, freqLabel: '不配息', unit: '', periodAdj: '', badgeClass: 'res-freq-n' };
    if (freq >= 10) return { freq: 12, isNoDiv: false, freqLabel: '月配', unit: '月', periodAdj: '每月', badgeClass: 'res-freq-m' };
    if (freq === 6) return { freq: 6, isNoDiv: false, freqLabel: '雙月配', unit: '期', periodAdj: '每期', badgeClass: 'res-freq-m' };
    if (freq === 2) return { freq: 2, isNoDiv: false, freqLabel: '半年配', unit: '半年', periodAdj: '每半年', badgeClass: 'res-freq-s' };
    if (freq === 1) return { freq: 1, isNoDiv: false, freqLabel: '年配', unit: '年', periodAdj: '每年', badgeClass: 'res-freq-y' };
    return { freq: 4, isNoDiv: false, freqLabel: '季配', unit: '季', periodAdj: '每季', badgeClass: 'res-freq-q' };
  }

  // 五級水庫水位評級（以換算續航年數 runwayY 為統一跨頻率標準）
  function getReservoirGrade(runwayY, totalDistUnit) {
    const dist = Number(totalDistUnit);
    const ry = Number(runwayY) || 0;
    if ((Number.isFinite(dist) && dist <= 0) || ry < 0.25) {
      return {
        tier: 1,
        label: '快枯竭',
        icon: '🔴',
        desc: '不足 1 季（< 0.25 年）',
        boxTone: 'res-verdict-risk',
        pillClass: 'res-pill-rose',
        inlineStyle: ''
      };
    }
    if (ry < 0.5) {
      return {
        tier: 2,
        label: '水庫偏緊',
        icon: '🟠',
        desc: '約 1～2 季（0.25～0.5 年）',
        boxTone: 'res-verdict-risk',
        pillClass: 'res-pill-peach',
        inlineStyle: ''
      };
    }
    if (ry < 1.0) {
      return {
        tier: 3,
        label: '水庫中等',
        icon: '🟡',
        desc: '約 2～4 季（0.5～1 年）',
        boxTone: 'res-verdict-warn',
        pillClass: '',
        inlineStyle: 'background:#fef9c3;color:#854d0e;border:1px solid #fde047;'
      };
    }
    if (ry < 2.0) {
      return {
        tier: 4,
        label: '水庫充裕',
        icon: '🟢',
        desc: '1～2 年',
        boxTone: 'res-verdict-ok',
        pillClass: 'res-pill-mint',
        inlineStyle: ''
      };
    }
    return {
      tier: 5,
      label: '水庫極充裕',
      icon: '💎',
      desc: '2 年以上',
      boxTone: 'res-verdict-ok',
      pillClass: '',
      inlineStyle: 'background:#e0f2fe;color:#0369a1;border:1px solid #7dd3fc;'
    };
  }

  function renderGradePill(grade) {
    if (!grade) return '';
    const styleAttr = grade.inlineStyle ? ` style="${grade.inlineStyle}"` : '';
    const cls = grade.pillClass ? ` ${grade.pillClass}` : '';
    return `<span class="px-2 py-0.5 rounded-full${cls} text-[10px] font-bold whitespace-nowrap"${styleAttr} title="五級水位標準（依換算續航年數）：${escapeHtml(grade.desc)}｜🔴快枯竭(<0.25年) 🟠偏緊(0.25~0.5年) 🟡中等(0.5~1年) 🟢充裕(1~2年) 💎極充裕(≥2年)">${grade.icon} ${grade.label}</span>`;
  }

  function computeTargetSnapshot(target, navPlugin) {
    const code = normCode(target && target.code);
    const res = ensureTargetReservoir(target);
    const sharedPack = getSharedReservoirPack(code);
    if (sharedPack && !res.userCleared) {
      const syncedCount = mergeSharedPackIntoTarget(target, sharedPack, { incrementalOnly: true });
      if (syncedCount > 0 && !(target && target._ephemeral)) {
        saveHostState();
      }
    }
    const freqMeta = getTargetFreqMeta(target, code);
    const navHistSnapEarly = getLatestNavHistorySnapshot(code);
    const sys08LiveSnap = getLatestSys08LiveSnapshot(target);
    const rawPluginSnap = navPlugin ? navPlugin.getLatest(code) : null;
    const pluginSnap = sanitizeNavCompSnap(code, rawPluginSnap, navHistSnapEarly, !!(freqMeta && freqMeta.isNoDiv));
    const liveSnap = (pluginSnap && pluginSnap.isManual)
      ? pluginSnap
      : (pluginSnap || sys08LiveSnap || null);
    const liveSourceTag = (pluginSnap && pluginSnap.isManual)
      ? 'manual'
      : (pluginSnap ? 'plugin' : 'sys08');

    const periodBufMap = buildSys08PeriodBufferMap(target);
    const pluginHistoryMap = (navPlugin && typeof navPlugin.getHistoryMap === 'function')
      ? navPlugin.getHistoryMap(code)
      : {};
    const compList = getDivCompositionList(code);
    const t12 = calcTrailing12m54c(code);
    const posAmts = compList.map(r => num(r && r.amt, 0)).filter(v => v > 0);
    const latestCompAmt = posAmts.length > 0 ? posAmts[posAmts.length - 1] : null;
    const trailingN = Math.max(1, num(freqMeta && freqMeta.freq, 4));
    const recentAmts = posAmts.slice(-trailingN);
    const avg1yCompAmt = recentAmts.length > 0
      ? (recentAmts.reduce((a, b) => a + b, 0) / recentAmts.length)
      : null;

    // 依全域「續航配息基準」解析本次試算使用的每期配息額（無損切換，絕不覆蓋自訂值）
    const rawCustomQ = num(res.targetQCapDist, 0.60);
    const hasExplicitTargetQ = !!res.userCustomTargetQ
      || (sharedPack && num(sharedPack.targetQCapDist, 0) > 0 && Math.abs(num(sharedPack.targetQCapDist, 0.60) - 0.60) > 0.001)
      || Math.abs(rawCustomQ - 0.60) > 0.001;

    let effectiveTargetQ = rawCustomQ > 0 ? rawCustomQ : 0.60;
    let targetQSourceLabel = res.userCustomTargetQ ? '自訂' : '預設';
    if (runwayBasisMode === 'latest') {
      if (latestCompAmt !== null && latestCompAmt > 0) {
        effectiveTargetQ = latestCompAmt;
        targetQSourceLabel = '最新';
      } else if (avg1yCompAmt !== null && avg1yCompAmt > 0) {
        effectiveTargetQ = avg1yCompAmt;
        targetQSourceLabel = '均';
      }
    } else if (runwayBasisMode === 'avg1y') {
      if (avg1yCompAmt !== null && avg1yCompAmt > 0) {
        effectiveTargetQ = avg1yCompAmt;
        targetQSourceLabel = '均';
      } else if (latestCompAmt !== null && latestCompAmt > 0) {
        effectiveTargetQ = latestCompAmt;
        targetQSourceLabel = '最新';
      }
    } else {
      // custom / default: 有明確自訂或共享基準用原值；未設定過的觀察標的自動改用近 1 年平均（避免誤用 $0.60）
      if (!hasExplicitTargetQ) {
        if (avg1yCompAmt !== null && avg1yCompAmt > 0) {
          effectiveTargetQ = avg1yCompAmt;
          targetQSourceLabel = '均';
        } else if (latestCompAmt !== null && latestCompAmt > 0) {
          effectiveTargetQ = latestCompAmt;
          targetQSourceLabel = '最新';
        }
      }
    }

    const timeline = computeReservoirTimeline(res.records, {
      code,
      parValue: res.parValue,
      targetQCapDist: effectiveTargetQ,
      pluginHistoryMap,
      periodBufMap
    });
    const latest = timeline.length > 0 ? timeline[timeline.length - 1] : null;

    const totalRealizedTwd = timeline.reduce((s, r) => s + r.pRealized, 0);
    const totalDistCapTwd = timeline.reduce((s, r) => s + r.pDistCapTwd, 0);
    const totalDistDivTwd = timeline.reduce((s, r) => s + (r.pDistDivTwd || 0), 0);
    const totalInitTwd = timeline.length > 0 ? num(timeline[0].raw.init_realized_twd, 0) : 0;
    const scaleSnap = getLatestScaleSnapshot(code);
    const todayDt = new Date();
    const todayIso = `${todayDt.getFullYear()}-${String(todayDt.getMonth() + 1).padStart(2, '0')}-${String(todayDt.getDate()).padStart(2, '0')}`;

    const postDist = latest
      ? summarizePostReportCapDist(code, latest.period_id)
      : { cutoffDate: '', nextReportHint: '下期財報', postHalfLabel: '後續', count: 0, capUnit: 0, totalUnit: 0, capRatio: 0 };

    const navHistSnap = getLatestNavHistorySnapshot(code);
    const hasLiveScale = !!(scaleSnap && scaleSnap.scaleYi > 0);
    const liveSnapNav = (liveSnap && num(liveSnap.price || liveSnap.nav, 0) > 0) ? num(liveSnap.price || liveSnap.nav, 0) : 0;
    const histNav = (navHistSnap && navHistSnap.nav > 0) ? navHistSnap.nav : 0;
    const liveNavUnit = latest
      ? (liveSnapNav > 0 ? liveSnapNav : (histNav > 0 ? histNav : ((scaleSnap && scaleSnap.nav > 0) ? scaleSnap.nav : latest.endNavUnit)))
      : (liveSnapNav > 0 ? liveSnapNav : histNav);

    // v2.2 規模防呆：有規模庫時以最新規模除以最新淨值求張數；缺規模庫時沿用最新已知張數並以新淨值估算規模（避免假性稀釋）
    let liveScaleTwd = 0;
    let liveUnits = 0;
    let liveLots = 0;
    let liveDilutionRatio = 0;
    if (latest) {
      if (hasLiveScale) {
        liveScaleTwd = scaleSnap.scaleYi * 1e8;
        if (scaleSnap.lots > 0) {
          liveLots = scaleSnap.lots;
          liveUnits = liveLots * 1000;
        } else {
          liveUnits = liveNavUnit > 0 ? (liveScaleTwd / liveNavUnit) : (latest.endLots * 1000);
          liveLots = liveUnits / 1000;
        }
        liveDilutionRatio = latest.endLots > 0 ? ((liveLots / latest.endLots) - 1) : 0;
      } else {
        liveLots = latest.endLots;
        liveUnits = liveLots * 1000;
        liveScaleTwd = liveNavUnit > 0 ? (liveUnits * liveNavUnit) : latest.endNavTotal;
        liveDilutionRatio = 0;
      }
    }

    const postDistCapUnit = postDist.capUnit;
    const postDistCapTwd = postDistCapUnit * liveUnits;
    const postDistDivUnit = postDist.divUnit || 0;
    const postDistDivTwd = postDistDivUnit * liveUnits;
    const liveEndRealizedTwd = latest ? (latest.endRealizedTwd - postDistCapTwd) : 0;
    const liveRealizedUnit = (latest && liveUnits > 0) ? (liveEndRealizedTwd / liveUnits) : 0;

    const liveDateStr = (liveSnap && liveSnap.date) ? liveSnap.date : ((navHistSnap && navHistSnap.date) ? navHistSnap.date : ((scaleSnap && scaleSnap.ym) ? scaleSnap.ym : todayIso));
    const liveShortDate = /^\d{4}-\d{2}-\d{2}$/.test(liveDateStr) ? liveDateStr.slice(5).replace('-', '/') : liveDateStr;
    const liveLabel = (liveSnap && liveSnap.label) ? `${liveSnap.label} 現況` : (latest ? `${latest.period_id} 財報` : '');

    // v2.7 全標的通用誠實來源標記（區分當日淨額／手動／沿用財報；不配息標的隔離自動收益平準金 B）
    const isNoDivTarget = !!(freqMeta && freqMeta.isNoDiv);
    const hasLiveSnapB = !!(liveSnap && liveSnap.b !== null && liveSnap.b !== undefined && Number.isFinite(Number(liveSnap.b)) && (!isNoDivTarget || liveSourceTag === 'manual'));
    const hasLiveSnapC = !!(liveSnap && liveSnap.c !== null && liveSnap.c !== undefined && Number.isFinite(Number(liveSnap.c)));
    const liveB = hasLiveSnapB ? Number(liveSnap.b) : ((!isNoDivTarget && latest) ? latest.officialB : null);
    const liveC = hasLiveSnapC ? Number(liveSnap.c) : (latest ? latest.officialC : null);
    const liveBSourceLabel = hasLiveSnapB
      ? (liveSourceTag === 'manual' ? '手動' : `${liveShortDate}淨額`)
      : (latest && latest.officialB !== null ? `沿用${latest.period_id}` : '');
    const liveCSourceLabel = hasLiveSnapC
      ? ''
      : (latest && latest.officialC !== null ? ` (沿用${latest.period_id})` : '');

    const liveUnrealized = (latest && liveC !== null) ? (liveC - liveRealizedUnit) : (latest ? latest.estUnrealizedUnitA : null);
    const liveLocked = (liveUnrealized !== null && liveUnrealized < 0);
    const liveDistCapA = latest ? Math.max(0, liveRealizedUnit + (liveLocked ? liveUnrealized : 0)) : 0;
    const liveDistCapATwd = liveDistCapA * liveUnits;
    const liveBTwd = (latest && liveB !== null) ? (liveB * liveUnits) : null;
    const liveTotalDist = (latest && liveB !== null) ? (liveDistCapA + liveB) : (latest ? liveDistCapA : null);
    const liveTotalDistTwd = latest ? ((liveTotalDist !== null ? liveTotalDist : liveDistCapA) * liveUnits) : 0;
    const liveCTwd = (latest && liveC !== null) ? (liveC * liveUnits) : null;
    const liveTargetQ = latest ? latest.targetQ : (res.targetQCapDist || 0.6);
    const livePureRunway = (latest && liveTargetQ > 0) ? (liveDistCapA / liveTargetQ) : 0;
    const liveTotalRunway = (latest && liveB !== null && liveTargetQ > 0) ? (liveTotalDist / liveTargetQ) : null;
    const liveImpliedCapRatio = (latest && liveC !== null && liveC > 0) ? Math.max(0, Math.min(100, (liveDistCapA / liveC) * 100)) : null;
    const primaryRunway = latest ? (liveTotalRunway !== null ? liveTotalRunway : livePureRunway) : 0;
    const primaryRunwayYears = freqMeta.freq > 0 ? (primaryRunway / freqMeta.freq) : 0;
    const isActiveEtf = isActiveEtfCode(code);
    const hasOptPremium = compList.some(r => r && num(r.optPremiumPct, 0) > 0);
    const liveRunwayWithUnrealized = (latest && !isNoDivTarget && liveUnrealized !== null && liveUnrealized > 0 && liveC !== null && liveTargetQ > 0)
      ? Math.max(0, (liveC + (liveB !== null ? liveB : 0)) / liveTargetQ)
      : null;

    return {
      target, code,
      name: (target && target.name) ? target.name : (sharedPack && sharedPack.name ? sharedPack.name : ''),
      isActiveEtf, hasOptPremium, liveRunwayWithUnrealized,
      res, sharedPack, freqMeta, sys08LiveSnap, pluginSnap, liveSnap, liveSourceTag,
      timeline, latest, compList, t12, latestCompAmt,
      totalRealizedTwd, totalDistCapTwd, totalDistDivTwd, totalInitTwd, scaleSnap, todayIso,
      postDist, hasLiveScale, liveScaleTwd, liveNavUnit, liveUnits, liveLots, liveDilutionRatio,
      postDistCapUnit, postDistCapTwd, postDistDivUnit, postDistDivTwd, liveEndRealizedTwd, liveRealizedUnit,
      liveDateStr, liveShortDate, liveLabel,
      hasLiveSnapB, hasLiveSnapC, liveB, liveC, liveBSourceLabel, liveCSourceLabel,
      liveUnrealized, liveLocked, liveDistCapA, liveDistCapATwd, liveBTwd,
      liveTotalDist, liveTotalDistTwd, liveCTwd, liveTargetQ,
      livePureRunway, liveTotalRunway, liveImpliedCapRatio, primaryRunway, primaryRunwayYears,
      avg1yCompAmt, targetQSourceLabel, runwayBasisMode
    };
  }

  function renderTargetReservoirPanel() {
    if (typeof document === 'undefined') return;
    ensureReservoirStyles();
    const mount = document.getElementById('targetReservoirPanel') || document.getElementById('sys08ReservoirPanel');
    if (!mount) return;
    const target = getHostTarget();
    if (!target) {
      mount.innerHTML = '';
      return;
    }

    const navPlugin = global.EtfNavCompPlugin || null;
    if (navPlugin && !navPlugin._autoLoadedOnce) {
      navPlugin._autoLoadedOnce = true;
      navPlugin.load(false).then(() => {
        try { renderTargetReservoirPanel(); } catch (_) {} try { if (typeof global.onSys08CatalogDataUpdated === 'function') global.onSys08CatalogDataUpdated(); } catch (_) {}
      });
    }

    const snap = computeTargetSnapshot(target, navPlugin);
    const {
      code, name, isActiveEtf, hasOptPremium, liveRunwayWithUnrealized, res, sharedPack, freqMeta, sys08LiveSnap, pluginSnap,
      timeline, latest, compList, t12, latestCompAmt,
      totalRealizedTwd, totalDistCapTwd, totalDistDivTwd, totalInitTwd,
      postDist, hasLiveScale, liveScaleTwd, liveNavUnit, liveLots, liveDilutionRatio,
      postDistCapUnit, postDistCapTwd, postDistDivUnit, postDistDivTwd, liveEndRealizedTwd, liveRealizedUnit,
      liveDateStr, liveShortDate, liveLabel,
      liveB, liveC, liveBSourceLabel, liveCSourceLabel,
      liveUnrealized, liveLocked, liveDistCapA, liveDistCapATwd, liveBTwd,
      liveTotalDist, liveTotalDistTwd, liveCTwd, liveTargetQ,
      livePureRunway, liveTotalRunway, liveImpliedCapRatio, primaryRunway
    } = snap;

    const isNoDiv = !!freqMeta.isNoDiv;
    const unitLabel = freqMeta.unit;
    const periodAdj = freqMeta.periodAdj;
    const canSyncMore = !!(sharedPack && res.records.length < sharedPack.records.length);
    const navPluginStatus = navPlugin ? navPlugin.getStatus(code, !!sys08LiveSnap) : null;
    const navInv = (navPlugin && typeof navPlugin.getInventory === 'function') ? navPlugin.getInventory() : null;
    const mopsReminder = evaluateMopsReminder();
    const includedList = getAllIncludedEtfSummary();
    const hostInfo = getHostTargetsInfo();

    const headerSummaryBadge = latest
      ? `<span class="px-2 py-0.5 rounded-full bg-white/80 border border-[#d3ccc0] text-[#5e7568] text-[10.5px] font-mono font-bold">📅 ${escapeHtml(liveDateStr)} 現況</span>
         ${renderActiveStrategyBadges(isActiveEtf, hasOptPremium)}
         <span class="px-2 py-0.5 rounded res-badge-sum text-[11px] font-mono font-bold">保守已實現(A) ${fmtUnit(liveDistCapA)}${liveB !== null ? ` ＋ 現金股利(B) ${fmtUnit(liveB)} ＝ 現況可分配 ${fmtUnit(liveTotalDist)}` : ''}${isNoDiv ? ' ｜ 累積型不配息' : ` ｜ ${liveTotalRunway !== null ? '總續航' : '續航'} ${primaryRunway.toFixed(1)} ${unitLabel} (目標 ${fmtDivUnit(liveTargetQ)})`} ｜ 水庫餘額 ${fmtMoneyYiUnsigned(liveTotalDistTwd)}</span>`
      : `${renderActiveStrategyBadges(isActiveEtf, hasOptPremium)}<span class="px-2 py-0.5 rounded res-pill-sky text-[11px] font-mono">尚無共享財報（支援 AI 讀表 JSON 一鍵匯入）</span>`;

    const bodyHidden = res.collapsed ? 'hidden' : '';

    const reminderBannerHtml = (mopsReminder.isDueWindow && !mopsReminder.alreadyUpdated) ? `
      <div class="rounded-md px-3 py-2 res-pill-peach text-xs flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 font-semibold">
          <span>📢</span>
          <span><strong>基金財報更新期（${escapeHtml(mopsReminder.reportLabel)}）</strong>：MOPS 法定 ${escapeHtml(mopsReminder.deadlineText)}，建議下載最新 PDF 並執行轉檔工具更新水庫資料庫。</span>
        </div>
        <button type="button" onclick="Sys08Reservoir.openEditor(-1)" class="px-2 py-0.5 rounded bg-white/80 hover:bg-white text-[#b45309] border border-[#f59e0b]/40 text-[11px] font-bold">立即匯入 JSON</button>
      </div>` : '';

    let verdictHtml = '';
    let verdictPlainText = '';
    if (latest) {
      const runwayY = (!isNoDiv && freqMeta.freq > 0) ? (primaryRunway / freqMeta.freq) : 0;
      const grade = isNoDiv ? null : getReservoirGrade(runwayY, liveTotalDist);
      const boxTone = liveLocked ? 'res-verdict-risk' : (isNoDiv ? 'res-verdict-ok' : grade.boxTone);
      const statusPill = (isNoDiv ? '' : renderGradePill(grade))
        + (liveLocked ? ' <span class="px-2 py-0.5 rounded-full res-pill-rose text-[10px] font-bold">⚠ 未實現虧損扣抵</span>' : '');

      const postDeductNote = postDistCapUnit > 0
        ? ` − 財報後已配資本利得 <strong class="font-mono text-[#b45309]">${fmtMoneyYiUnsigned(postDistCapTwd)}</strong>（名目 ${fmtUnit(postDistCapUnit)}）＝ 保守現況水庫 <strong class="font-mono text-[#15803d]">${fmtMoneyYiUnsigned(liveEndRealizedTwd)}</strong>`
        : '';

      const totalDistSummary = liveB !== null
        ? `（每單位保守已實現 <strong>${fmtUnit(liveDistCapA)}</strong> ＋ 收益平準金 B <strong>${fmtUnit(liveB)}</strong>${liveBSourceLabel ? ` [${escapeHtml(liveBSourceLabel)}]` : ''} ＝ <strong class="text-[#c2410c]">現況可分配 ${fmtUnit(liveTotalDist)}</strong>）`
        : `（每單位保守已實現 <strong>${fmtUnit(liveDistCapA)}</strong>）`;

      const runwaySummary = liveTotalRunway !== null
        ? `現況可續航 <strong class="text-[#c2410c]">${liveTotalRunway.toFixed(1)} ${unitLabel}</strong>（純已實現 <strong>${livePureRunway.toFixed(1)} ${unitLabel}</strong>）`
        : `純已實現可續航 <strong>${livePureRunway.toFixed(1)} ${unitLabel}</strong>`;

      const recText = isNoDiv
        ? `本標的為累積型不配息 ETF，已實現損益與收益皆保留於淨值內複利累積，不適用配息續航與水位評級。`
        : (liveLocked
          ? `反推未實現為負（<strong>${fmtUnit(liveUnrealized)}</strong>），依信託契約須先扣抵可配額度，實質已實現可配降為 <strong>${fmtUnit(liveDistCapA)}</strong>${hasOptPremium ? '（屬滾動權利金現金流策略）' : ''}。`
          : (liveImpliedCapRatio !== null
            ? `未實現獲利為正（<strong>${fmtUnit(liveUnrealized)}</strong>，未觸發扣抵）；若${periodAdj}目標配息 ${fmtDivUnit(liveTargetQ)}，${runwaySummary}${isActiveEtf && liveRunwayWithUnrealized !== null ? `（含未實現(C+B) 約 <strong>${liveRunwayWithUnrealized.toFixed(1)} ${unitLabel}</strong>）` : ''}。`
            : `若${periodAdj}目標配息 ${fmtDivUnit(liveTargetQ)}，${runwaySummary}。`));

      verdictPlainText = isNoDiv
        ? `財報至 ${latest.period_id}（實存 ${fmtMoneyYiUnsigned(latest.endRealizedTwd)}）；現況每單位已實現 ${fmtUnit(liveDistCapA)}${liveB !== null ? ` + 收益平準金 B ${fmtUnit(liveB)} = 可分配 ${fmtUnit(liveTotalDist)}` : ''}（累積型不配息，無續航估算）。`
        : `財報至 ${latest.period_id}（實存 ${fmtMoneyYiUnsigned(latest.endRealizedTwd)}）${postDistCapUnit > 0 ? `，扣除財報後已配資本利得 ${fmtMoneyYiUnsigned(postDistCapTwd)}（名目 ${fmtDivUnit(postDistCapUnit)}）得保守水庫 ${fmtMoneyYiUnsigned(liveEndRealizedTwd)}` : ''}；現況每單位已實現 ${fmtUnit(liveDistCapA)}${liveB !== null ? ` + 收益平準金 B ${fmtUnit(liveB)} = 可分配 ${fmtUnit(liveTotalDist)}` : ''}（${periodAdj}目標 ${fmtDivUnit(liveTargetQ)} 可續航 ${primaryRunway.toFixed(1)} ${unitLabel}）。`;

      verdictHtml = `
        <div class="rounded-md px-3 py-2.5 ${boxTone} text-xs space-y-1">
          <div class="flex flex-wrap items-center justify-between gap-2 font-bold">
            <div class="flex flex-wrap items-center gap-2">
              <span>🎯 水庫體檢結論（${escapeHtml(code)}・財報至 ${escapeHtml(latest.period_id)}，對照 ${escapeHtml(liveDateStr)} 現況）</span>
              <span class="${freqMeta.badgeClass}">${freqMeta.freqLabel}</span>
              ${renderActiveStrategyBadges(isActiveEtf, hasOptPremium)}
              ${statusPill}
            </div>
            <span class="font-mono text-[10.5px] font-semibold text-[#5e7568]">財報 ${escapeHtml(latest.period_id)} (${timeline.length}期) ｜ ${escapeHtml(liveLabel)}</span>
          </div>
          <div class="text-[11.5px] leading-relaxed">
            <strong>現況總帳：</strong>財報實存 <strong class="font-mono text-[#1e293b]">${fmtMoneyYiUnsigned(latest.endRealizedTwd)}</strong>${postDeductNote}${totalDistSummary}。${recText}
          </div>
          ${renderActiveVerdictNoteHtml(isActiveEtf, hasOptPremium)}
        </div>`;
    }

    const navCompAlertHtml = (navPluginStatus && navPluginStatus.needsAttention) ? `
      <div class="mb-2 p-2.5 rounded-xl border ${navPluginStatus.level === 'error' ? 'bg-[#fff1f2] border-[#fecdd3] text-[#9f1239]' : 'bg-[#fffbeb] border-[#fde68a] text-[#92400e]'} flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex items-start gap-2 min-w-0">
          <span class="text-sm leading-tight mt-0.5">${navPluginStatus.level === 'error' ? '🚨' : '⚠️'}</span>
          <div class="leading-snug">
            <div class="font-bold">${escapeHtml(navPluginStatus.title)}</div>
            <div class="text-[11px] opacity-90 mt-0.5">${escapeHtml(navPluginStatus.detail)}</div>
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" onclick="Sys08Reservoir.openManualNavComp()" class="px-2.5 py-1 rounded-lg bg-white border border-current/25 font-bold text-[11px] hover:opacity-90 transition cursor-pointer">
            ✏️ 手動更新現況
          </button>
          <button type="button" onclick="Sys08Reservoir.refreshNavCompDb()" class="px-2 py-1 rounded-lg bg-white/70 border border-current/20 font-semibold text-[11px] hover:opacity-90 transition cursor-pointer" title="重新抓取最新 etf_nav_comp_db.json">
            🔄 重試抓檔
          </button>
        </div>
      </div>` : '';

    const kpiHtml = latest ? `
      ${navCompAlertHtml}
      ${reminderBannerHtml}
      ${verdictHtml}` : `
      ${navCompAlertHtml}
      ${reminderBannerHtml}
      ${(pluginSnap && (pluginSnap.b !== null || pluginSnap.c !== null)) ? `
      <div class="rounded-md p-3 bg-[#f0f9ff] border border-[#bae6fd] text-xs text-[#0c4a6e] space-y-1.5">
        <div class="flex flex-wrap items-center justify-between gap-2 font-bold">
          <span class="flex items-center gap-1.5 flex-wrap">🌐 平準金外掛庫現況（${escapeHtml(code)}・${escapeHtml(pluginSnap.providerName || '投信官網')}） ${renderActiveStrategyBadges(isActiveEtf, hasOptPremium)}</span>
          <span class="font-mono text-[11px] font-normal text-[#0369a1]">基準日 ${escapeHtml(pluginSnap.date || '--')}</span>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
          <div class="bg-white/80 rounded px-2.5 py-1.5 border border-[#e0f2fe]">
            <div class="text-[10px] text-[#64748b]">基本面額 (A)</div>
            <div class="text-[14px] font-extrabold text-[#1e293b]">${pluginSnap.face !== null && pluginSnap.face !== undefined ? '$' + Number(pluginSnap.face).toFixed(2) : '--'}</div>
          </div>
          <div class="bg-white/80 rounded px-2.5 py-1.5 border border-[#e0f2fe]">
            <div class="text-[10px] text-[#64748b]">收益平準金 (B)</div>
            <div class="text-[14px] font-extrabold text-[#047857]">${pluginSnap.b !== null && pluginSnap.b !== undefined ? '$' + Number(pluginSnap.b).toFixed(2) : '--'}</div>
          </div>
          <div class="bg-white/80 rounded px-2.5 py-1.5 border border-[#e0f2fe]">
            <div class="text-[10px] text-[#64748b]">資本損益平準金 (C)</div>
            <div class="text-[14px] font-extrabold ${Number(pluginSnap.c) < 0 ? 'text-[#be123c]' : 'text-[#1d4ed8]'}">${pluginSnap.c !== null && pluginSnap.c !== undefined ? '$' + Number(pluginSnap.c).toFixed(2) : '--'}</div>
          </div>
          <div class="bg-white/80 rounded px-2.5 py-1.5 border border-[#e0f2fe]">
            <div class="text-[10px] text-[#64748b]">官方淨值</div>
            <div class="text-[14px] font-extrabold text-[#1e293b]">${(pluginSnap.price || pluginSnap.nav) ? '$' + Number(pluginSnap.price || pluginSnap.nav).toFixed(2) : '--'}</div>
          </div>
        </div>
        ${renderActiveVerdictNoteHtml(isActiveEtf, hasOptPremium)}
      </div>` : ''}
      <div class="bg-[#f8fafc] rounded-md p-4 border border-dashed border-[#cbd5e1] text-xs text-[#475569] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div class="font-bold text-[#1e293b] mb-1">共享財報庫目前尚未收錄 <span class="font-mono text-[#c2410c]">${escapeHtml(code || '此標的')}</span></div>
          <div>點右側「新增／匯入財報 JSON」，複製內建 AI 讀表指令搭配 MOPS 財報 PDF（或截圖），15 秒即可貼上標準 JSON 完成建檔。</div>
        </div>
        <div class="flex flex-wrap gap-2 shrink-0">
          ${sharedPack ? `<button type="button" onclick="Sys08Reservoir.loadSeedForCurrentCode()" class="px-3 py-1.5 rounded res-btn-peach font-bold text-xs transition">☁ 同步共享財報 (${sharedPack.records.length} 期)</button>` : ''}
          <button type="button" onclick="Sys08Reservoir.openEditor(-1)" class="px-3 py-1.5 rounded res-btn-sky font-bold text-xs transition">➕ 新增／匯入財報 JSON</button>
        </div>
      </div>`;

    const applyCapPctDisplay = liveImpliedCapRatio !== null ? liveImpliedCapRatio : (latest ? latest.impliedCapRatioA : null);

    const actionBarHtml = `
      <div class="flex flex-wrap items-center justify-between gap-2 pt-0.5 no-print">
        <div class="flex flex-wrap items-center gap-1.5">
          <button type="button" onclick="Sys08Reservoir.openEditor(-1)" class="px-2.5 py-1 rounded res-btn-sky text-xs font-bold transition inline-flex items-center gap-1">
            <i class="fa-solid fa-file-import"></i> 新增／匯入財報 JSON
          </button>
          ${sharedPack ? `
            <button type="button" onclick="Sys08Reservoir.loadSeedForCurrentCode()" class="px-2.5 py-1 rounded res-btn-lavender text-xs font-bold transition" title="重新載入共享財報庫最新期別（會保留你自訂的目標配息與平準金 B）">
              ☁ ${canSyncMore ? `同步共享財報庫 (${sharedPack.records.length} 期)` : `重載共享基準 (${sharedPack.records.length} 期)`}
            </button>` : ''}
          ${t12 ? `
            <button type="button" onclick="Sys08Reservoir.applyTrailing54c()" class="px-2.5 py-1 rounded res-btn-mint text-xs font-bold transition" title="依近 12 個月實證配息組成 (${t12.count} 期加權)，將 54C 佔比 (${t12.p54c.toFixed(1)}%) 寫入「單標的 54C 佔比覆寫 (%)」">
              ⚡ 套用近 12 月 54C (${t12.p54c.toFixed(1)}%)
            </button>` : ''}
          ${navPlugin ? `<button type="button" onclick="Sys08Reservoir.openManualNavComp()" class="px-2.5 py-1 rounded res-btn-sky text-xs font-bold transition" title="手動補登或修改此標的的收益平準金 (B) 與資本損益平準金 (C) 現況">✏️ 手動更新平準金</button>` : ''}
          <button type="button" onclick="Sys08Reservoir.toggleSourceInfo()" class="px-2.5 py-1 rounded res-btn-rose text-xs font-bold transition" title="檢視財報資料來源出處與目前已收錄的 ETF 清單">
            ℹ️ 資料來源 (財報 ${includedList.length} / 平準金 ${navInv ? navInv.items.length : 0})
          </button>
          ${timeline.length > 0 ? `
            <button type="button" onclick="Sys08Reservoir.exportPrintOrPdf()" class="px-2.5 py-1 rounded bg-[#f1f5f9] hover:bg-[#e2e8f0] text-[#334155] border border-[#cbd5e1] text-xs font-bold transition" title="開啟完整水庫報表（不截斷所有期別）進行列印或另存 PDF">
              🖨️ 列印 / PDF
            </button>
            <button type="button" onclick="Sys08Reservoir.exportPng()" class="px-2.5 py-1 rounded bg-[#ecfdf5] hover:bg-[#d1fae5] text-[#065f46] border border-[#a7f3d0] text-xs font-bold transition" title="將完整水庫報表（含現況列與口徑說明）匯出為高解析 PNG 圖片">
              🖼️ 匯出 PNG
            </button>` : ''}
        </div>
        <div class="flex flex-wrap items-center gap-2 text-[11px] text-[#64748b]">
          ${latest && !isNoDiv ? `
            <div class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#f5f1ea] border border-[#d6d0c4]" title="全域切換續航力評估基準（同步連動單標的與水庫整合總覽，無損保留自訂值）">
              <span class="text-[10px] font-bold text-[#5e7568] px-1">續航基準</span>
              <button type="button" onclick="Sys08Reservoir.setRunwayBasisMode('custom')" class="px-2 py-0.5 rounded-full text-[10px] font-bold transition" style="${runwayBasisMode === 'custom' ? 'background:#e6efe9;color:#1f4230;border:1px solid #8eb59f;' : 'background:#fff;color:#64748b;border:1px solid transparent;'}">⚙️ 自訂/預設</button>
              <button type="button" onclick="Sys08Reservoir.setRunwayBasisMode('latest')" class="px-2 py-0.5 rounded-full text-[10px] font-bold transition" style="${runwayBasisMode === 'latest' ? 'background:#ffedd5;color:#9a3412;border:1px solid #fdba74;' : 'background:#fff;color:#64748b;border:1px solid transparent;'}">⚡ 最近一次</button>
              <button type="button" onclick="Sys08Reservoir.setRunwayBasisMode('avg1y')" class="px-2 py-0.5 rounded-full text-[10px] font-bold transition" style="${runwayBasisMode === 'avg1y' ? 'background:#e0f2fe;color:#0369a1;border:1px solid #7dd3fc;' : 'background:#fff;color:#64748b;border:1px solid transparent;'}">📊 近1年均</button>
            </div>
            <div class="res-target-pill" title="${runwayBasisMode === 'custom' ? `輸入${periodAdj}預估配息金額（元），即時重算所有續航${unitLabel}數；按「重載共享基準」不會被覆蓋` : `目前為「${runwayBasisMode === 'latest' ? '最近一次配息' : '近 1 年平均配息'}」全域模式；切回「自訂/預設」即可恢復手動編輯`}">
              <label for="resTargetQInput" class="whitespace-nowrap">🎯 ${periodAdj}${runwayBasisMode === 'latest' ? '最新配息' : (runwayBasisMode === 'avg1y' ? '年均配息' : '目標配息')} $</label>
              <input id="resTargetQInput" type="number" step="0.001" min="0.001" value="${fmtDivUnit(liveTargetQ, false)}" ${runwayBasisMode !== 'custom' ? 'disabled style="opacity:.75;background:#f8fafc;cursor:not-allowed;"' : ''} onchange="Sys08Reservoir.setTargetQDist(this.value)" onkeydown="if(event.key==='Enter'){this.blur();}">
              ${latestCompAmt !== null && Math.abs(latestCompAmt - liveTargetQ) >= 0.0005 ? `<button type="button" onclick="Sys08Reservoir.setTargetQDist(${latestCompAmt})" class="px-1.5 py-0.5 rounded bg-[#ffedd5] hover:bg-[#fed7aa] text-[#c2410c] text-[10px] font-bold whitespace-nowrap" title="一鍵帶入最近一期實際配息金額">最新${fmtDivUnit(latestCompAmt)}</button>` : ''}
              ${sharedPack && Math.abs(num(sharedPack.targetQCapDist, 0.60) - liveTargetQ) >= 0.0005 ? `<button type="button" onclick="Sys08Reservoir.resetTargetQDist()" class="px-1.5 py-0.5 rounded bg-[#f1f5f9] hover:bg-[#e2e8f0] text-[#475569] text-[10px] font-bold whitespace-nowrap" title="目前為自訂值（重載共享基準會保留）；點此還原回共享預設值">預設${fmtDivUnit(num(sharedPack.targetQCapDist, 0.60))}</button>` : ''}
            </div>` : ''}
          <span class="px-1.5 py-0.5 rounded-full ${mopsReminder.isDueWindow && !mopsReminder.alreadyUpdated ? 'res-pill-peach' : 'res-pill-sky'} font-mono text-[10px] font-bold" title="台灣基金法定財報公告期為每年 2 月底（年報）與 8 月底（半年報）">📅 ${mopsReminder.isDueWindow ? (mopsReminder.alreadyUpdated ? `${escapeHtml(mopsReminder.expectedPeriod)} 已更新` : `${escapeHtml(mopsReminder.reportLabel)} 更新期`) : `下次財報 ${escapeHtml(mopsReminder.nextLabel)}`}</span>
          <span>配息組成：${compList.length > 0 ? `<strong class="text-[#15803d] font-mono">${compList.length} 期</strong>` : '無紀錄'}</span>
          <button type="button" onclick="Sys08Reservoir.toggleCompTable()" class="underline hover:text-[#c2410c] font-semibold">
            ${compTableExpanded ? '收合配息組成' : '檢視歷次配息組成'}
          </button>
        </div>
      </div>`;

    const inferProviderName = (code, name, navProviderName) => {
      if (navProviderName && String(navProviderName).trim()) return String(navProviderName).trim();
      const s = String(name || '').replace(/^主動/, '').trim();
      const rules = [
        ['元大', '元大投信'],
        ['富邦', '富邦投信'],
        ['國泰', '國泰投信'],
        ['群益', '群益投信'],
        ['凱基', '凱基投信'],
        ['復華', '復華投信'],
        ['統一', '統一投信'],
        ['中國信託', '中信投信'],
        ['中信', '中信投信'],
        ['台新', '台新投信 (含原新光)'],
        ['新光', '台新投信 (含原新光)'],
        ['大華', '大華銀投信'],
        ['永豐', '永豐投信'],
        ['野村', '野村投信'],
        ['聯邦', '聯邦投信'],
        ['玉山', '玉山投信'],
        ['保德信', '玉山投信'],
        ['兆豐', '兆豐投信'],
        ['第一金', '第一金投信'],
        ['合庫', '合庫投信'],
        ['安聯', '安聯投信'],
        ['貝萊德', '貝萊德投信'],
        ['摩根', '摩根投信']
      ];
      for (const [kw, label] of rules) {
        if (s.includes(kw)) return label;
      }
      return '其他投信';
    };

    const buildSourceCardsData = (incList, nInv) => {
      const mergedMap = {};
      (incList || []).forEach(it => {
        const c = normCode(it.code);
        mergedMap[c] = {
          code: c, name: it.name || '', hasReport: true,
          firstPeriod: it.firstPeriod || '', lastPeriod: it.lastPeriod || '', reportCount: it.count || 0,
          hasNav: false, providerName: '', incomeBuf: null, capBuf: null, navDate: '', isManual: false
        };
      });
      ((nInv && nInv.items) || []).forEach(it => {
        const c = normCode(it.code);
        if (!mergedMap[c]) {
          mergedMap[c] = {
            code: c, name: it.name || '', hasReport: false,
            firstPeriod: '', lastPeriod: '', reportCount: 0,
            hasNav: true, providerName: it.providerName || '',
            faceVal: (it.face !== null && it.face !== undefined && Number.isFinite(Number(it.face))) ? Number(it.face) : null,
            navVal: (it.nav !== null && it.nav !== undefined && Number.isFinite(Number(it.nav))) ? Number(it.nav) : null,
            incomeBuf: it.incomeBuf, capBuf: it.capBuf, navDate: it.date || '', isManual: !!it.isManual
          };
        } else {
          mergedMap[c].hasNav = true;
          if (!mergedMap[c].name && it.name) mergedMap[c].name = it.name;
          mergedMap[c].providerName = it.providerName || mergedMap[c].providerName;
          if (it.face !== null && it.face !== undefined && Number.isFinite(Number(it.face))) mergedMap[c].faceVal = Number(it.face);
          if (it.nav !== null && it.nav !== undefined && Number.isFinite(Number(it.nav))) mergedMap[c].navVal = Number(it.nav);
          mergedMap[c].incomeBuf = it.incomeBuf;
          mergedMap[c].capBuf = it.capBuf;
          mergedMap[c].navDate = it.date || '';
          mergedMap[c].isManual = !!it.isManual;
        }
      });
      const hostNow = getHostTargetsInfo();
      const trackedSet = new Set((hostNow.targets || []).map(t => normCode(t && t.code)));
      const rawNavCompItems = (typeof global !== 'undefined' && global.__SYS08_NAV_COMP_DB && global.__SYS08_NAV_COMP_DB.items) ? global.__SYS08_NAV_COMP_DB.items : {};
      const allUnified = Object.values(mergedMap).map(it => {
        const rawNc = rawNavCompItems[it.code] || null;
        const sp = getSharedReservoirPack(it.code);
        const nh = getLatestNavHistorySnapshot(it.code);
        // 補齊最新淨值（優先順序：平準金庫 nav -> 每日淨值歷史庫 377 檔 -> 財報期末淨值）
        let navV = (it.navVal !== null && it.navVal !== undefined && Number(it.navVal) > 0) ? Number(it.navVal) : null;
        if (navV === null && rawNc && Number(rawNc.nav) > 0) navV = Number(rawNc.nav);
        if (navV === null && nh && Number(nh.nav) > 0) navV = Number(nh.nav);
        if (navV === null && sp && Array.isArray(sp.records) && sp.records.length > 0) {
          const lastRec = sp.records[sp.records.length - 1];
          if (lastRec && Number(lastRec.end_nav_unit) > 0) navV = Number(lastRec.end_nav_unit);
        }
        it.navVal = navV;
        // 補齊基本面額 A（優先順序：平準金庫 face -> 財報庫 parValue -> nav - B - C 反推）
        let faceV = (it.faceVal !== null && it.faceVal !== undefined && Number(it.faceVal) > 0) ? Number(it.faceVal) : null;
        if (faceV === null && rawNc && Number(rawNc.face) > 0) faceV = Number(rawNc.face);
        if (faceV === null && sp && Number(sp.parValue) > 0) faceV = Number(sp.parValue);
        if (faceV === null && navV !== null && it.incomeBuf !== null && it.incomeBuf !== undefined && it.capBuf !== null && it.capBuf !== undefined) {
          const calcFace = Math.round((navV - Number(it.incomeBuf) - Number(it.capBuf)) * 100) / 100;
          if (calcFace > 0) faceV = calcFace;
        }
        it.faceVal = faceV;
        if (!it.navDate && nh && nh.date) it.navDate = nh.date;
        it.isTracked = trackedSet.has(it.code);
        it.providerName = inferProviderName(it.code, it.name, it.providerName);
        it.statusKey = (it.hasReport && it.hasNav) ? 'both' : (it.hasReport ? 'report_only' : 'nav_only');
        return it;
      });
      const cntAll = allUnified.length;
      const cntBoth = allUnified.filter(x => x.statusKey === 'both').length;
      const cntRepOnly = allUnified.filter(x => x.statusKey === 'report_only').length;
      const cntNavOnly = allUnified.filter(x => x.statusKey === 'nav_only').length;
      const q = String(sourceSearchQuery || '').trim().toLowerCase();
      const filteredUnified = allUnified.filter(it => {
        if (sourceFilterMode !== 'all' && it.statusKey !== sourceFilterMode) return false;
        if (!q) return true;
        return it.code.toLowerCase().includes(q)
          || String(it.name || '').toLowerCase().includes(q)
          || String(it.providerName || '').toLowerCase().includes(q);
      });
      const groupMap = {};
      filteredUnified.forEach(it => {
        const p = it.providerName || '其他投信';
        if (!groupMap[p]) groupMap[p] = { name: p, items: [], both: 0, reportOnly: 0, navOnly: 0 };
        groupMap[p].items.push(it);
        if (it.statusKey === 'both') groupMap[p].both++;
        else if (it.statusKey === 'report_only') groupMap[p].reportOnly++;
        else groupMap[p].navOnly++;
      });
      const groups = Object.values(groupMap).sort((a, b) => {
        if (b.items.length !== a.items.length) return b.items.length - a.items.length;
        return a.name.localeCompare(b.name, 'zh-Hant');
      });
      groups.forEach(g => g.items.sort((a, b) => a.code.localeCompare(b.code)));
      if (!sourceProvidersInited && groups.length > 0) {
        groups.forEach((g, idx) => { sourceExpandedProviders[g.name] = idx < 3; });
        sourceProvidersInited = true;
      }
      const statusBadge = (k) => {
        if (k === 'both') return '<span class="px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-[#dcfce7] text-[#15803d] border border-[#86efac] whitespace-nowrap">財報＋平準金</span>';
        if (k === 'report_only') return '<span class="px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-[#e0f2fe] text-[#0369a1] border border-[#7dd3fc] whitespace-nowrap">僅財報</span>';
        return '<span class="px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-[#fef3c7] text-[#b45309] border border-[#fcd34d] whitespace-nowrap">僅平準金</span>';
      };
      const cardsHtml = groups.length === 0
        ? `<div class="bg-white/90 rounded p-4 border border-dashed border-[#cbd5e1] text-center text-[11.5px] text-[#64748b]">查無符合條件的投信或標的</div>`
        : groups.map(g => {
          const isOpen = !!q || sourceFilterMode !== 'all' || !!sourceExpandedProviders[g.name];
          const encodedName = escapeHtml(g.name).replace(/'/g, '&#39;');
          return `
            <div class="bg-white/95 rounded border border-[#e2e8f0] overflow-hidden">
              <button type="button" onclick="Sys08Reservoir.toggleSourceProvider('${encodedName}')" class="w-full px-2.5 py-1.5 bg-[#f8fafc] hover:bg-[#f1f5f9] flex flex-wrap items-center justify-between gap-2 text-left transition">
                <div class="flex items-center gap-1.5 min-w-0">
                  <span class="text-[10px] text-[#64748b] w-3 text-center">${isOpen ? '▼' : '▶'}</span>
                  <strong class="text-[11.5px] text-[#0f172a]">${escapeHtml(g.name)}</strong>
                  <span class="text-[10.5px] font-mono text-[#64748b]">(${g.items.length} 檔)</span>
                </div>
                <div class="flex flex-wrap items-center gap-1 text-[9.5px] font-bold">
                  ${g.both > 0 ? `<span class="px-1.5 py-0.2 rounded-full bg-[#dcfce7] text-[#15803d]">完整 ${g.both}</span>` : ''}
                  ${g.reportOnly > 0 ? `<span class="px-1.5 py-0.2 rounded-full bg-[#e0f2fe] text-[#0369a1]">僅財報 ${g.reportOnly}</span>` : ''}
                  ${g.navOnly > 0 ? `<span class="px-1.5 py-0.2 rounded-full bg-[#fef3c7] text-[#b45309]">僅平準金 ${g.navOnly}</span>` : ''}
                </div>
              </button>
              ${isOpen ? `
              <div class="overflow-x-auto border-t border-[#e2e8f0]">
                <table class="w-full text-left border-collapse text-[10.5px]" style="table-layout:fixed;min-width:940px;">
                  <colgroup>
                    <col style="width:23%;">
                    <col style="width:10%;">
                    <col style="width:15%;">
                    <col style="width:8%;">
                    <col style="width:9%;">
                    <col style="width:9%;">
                    <col style="width:8%;">
                    <col style="width:10%;">
                    <col style="width:8%;">
                  </colgroup>
                  <thead class="bg-[#fcfdff] text-[#64748b] border-b border-[#f1f5f9]">
                    <tr>
                      <th class="py-1.5 px-2 whitespace-nowrap">標的</th>
                      <th class="py-1.5 px-2 text-center whitespace-nowrap">收錄狀態</th>
                      <th class="py-1.5 px-2 whitespace-nowrap">財報期別 / 期數</th>
                      <th class="py-1.5 px-2 text-right whitespace-nowrap">基本面額 A</th>
                      <th class="py-1.5 px-2 text-right whitespace-nowrap">收益平準金 B</th>
                      <th class="py-1.5 px-2 text-right whitespace-nowrap">資本平準金 C</th>
                      <th class="py-1.5 px-2 text-right whitespace-nowrap">最新淨值</th>
                      <th class="py-1.5 px-2 text-right whitespace-nowrap">基準日 / 來源</th>
                      <th class="py-1.5 px-2 text-center whitespace-nowrap">水庫觀察</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[#f1f5f9]">
                    ${g.items.map(it => `
                    <tr class="hover:bg-[#f8fafc]">
                      <td class="py-1 px-2 overflow-hidden text-ellipsis whitespace-nowrap" title="${escapeHtml(it.code)}${it.name ? ' ' + escapeHtml(it.name) : ''}"><strong class="font-mono text-[#0369a1]">${escapeHtml(it.code)}</strong>${it.name ? ` <span class="text-[#334155]">${escapeHtml(it.name)}</span>` : ''}</td>
                      <td class="py-1 px-2 text-center">${statusBadge(it.statusKey)}</td>
                      <td class="py-1 px-2 font-mono text-[10px] text-[#475569] whitespace-nowrap">${it.hasReport ? `${escapeHtml(it.firstPeriod)}～${escapeHtml(it.lastPeriod)} (<strong>${it.reportCount}</strong> 期)` : '<span class="text-[#94a3b8]">--</span>'}</td>
                      <td class="py-1 px-2 font-mono text-right whitespace-nowrap ${it.faceVal !== null ? 'text-[#475569] font-semibold' : 'text-[#94a3b8]'}">${it.faceVal !== null ? fmtUnit(it.faceVal) : '--'}</td>
                      <td class="py-1 px-2 font-mono text-right font-bold whitespace-nowrap ${it.incomeBuf !== null && it.incomeBuf !== undefined ? 'text-[#15803d]' : 'text-[#94a3b8]'}">${it.hasNav && it.incomeBuf !== null && it.incomeBuf !== undefined ? fmtUnit(it.incomeBuf) : '--'}</td>
                      <td class="py-1 px-2 font-mono text-right font-bold whitespace-nowrap ${it.capBuf !== null && it.capBuf !== undefined ? (Number(it.capBuf) < 0 ? 'text-[#be123c]' : 'text-[#334155]') : 'text-[#94a3b8]'}">${it.hasNav && it.capBuf !== null && it.capBuf !== undefined ? fmtUnit(it.capBuf) : '--'}</td>
                      <td class="py-1 px-2 font-mono text-right font-bold whitespace-nowrap ${it.navVal !== null ? 'text-[#0f172a]' : 'text-[#94a3b8]'}">${it.navVal !== null ? fmtUnit(it.navVal) : '--'}</td>
                      <td class="py-1 px-2 text-right whitespace-nowrap">
                        ${it.hasNav
                          ? `<span class="font-mono text-[10px] text-[#64748b]">${escapeHtml(it.navDate || '--')}</span> <span class="ml-1 px-1.5 py-0.2 rounded-full text-[9px] font-bold ${it.isManual ? 'bg-[#fef3c7] text-[#b45309]' : 'bg-[#dcfce7] text-[#15803d]'}">${it.isManual ? '手動' : '共享庫'}</span>`
                          : (it.navDate ? `<span class="font-mono text-[10px] text-[#64748b]">${escapeHtml(it.navDate)}</span> <span class="ml-1 px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-[#e0f2fe] text-[#0369a1]">淨值庫</span>` : '<span class="text-[#94a3b8]">--</span>')}
                      </td>
                      <td class="py-1 px-2 text-center whitespace-nowrap">
                        <button type="button" onclick="Sys08Reservoir.watchOrJumpFromSource('${escapeHtml(it.code)}')" class="px-2 py-0.5 rounded-full text-[10px] font-bold transition hover:opacity-85" style="${it.isTracked ? 'background:#eef2f6;color:#334155;border:1px solid #cbd5e1;' : 'background:#f3e8ee;color:#6b2146;border:1px solid #d4a5bd;'}" title="${it.isTracked ? '已在上方觀察清單中，點此直接切換查看水庫' : '一鍵加入 SYS_08 觀察清單並立即查看水庫明細'}">${it.isTracked ? '👁 檢視' : '＋ 加入觀察'}</button>
                      </td>
                    </tr>`).join('')}
                  </tbody>
                </table>
              </div>` : ''}
            </div>`;
        }).join('');
      return { cntAll, cntBoth, cntRepOnly, cntNavOnly, groupCount: groups.length, cardsHtml };
    };
    global._sys08BuildSourceCardsData = buildSourceCardsData;

    let sourceInfoHtml = '';
    if (sourceInfoExpanded) {
      lastSourceData = { includedList, navInv };
      const srcBuilt = buildSourceCardsData(includedList, navInv);
      const { cntAll, cntBoth, cntRepOnly, cntNavOnly, groupCount: _srcGroupCnt, cardsHtml: providerCardsHtml } = srcBuilt;
      const groups = { length: _srcGroupCnt };

      const fBtn = (mode, label, count) => {
        const active = sourceFilterMode === mode;
        const styleStr = active
          ? 'background:#f3e8ee;color:#6b2146;border:1.5px solid #c084a0;box-shadow:0 1px 2px rgba(107,33,70,0.08);'
          : 'background:#ffffff;color:#475569;border:1px solid #d6dce5;';
        return `<button type="button" onclick="Sys08Reservoir.setSourceFilter('${mode}')" class="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold transition hover:opacity-90" style="${styleStr}">${label} <span class="font-mono">${count}</span></button>`;
      };

      sourceInfoHtml = `
      <div class="bg-[#fdf8fb] rounded-md p-3 border border-[#fbcfe8] space-y-2.5 text-xs text-[#334155]">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#f5d0e6] pb-1.5">
          <div class="font-bold text-[#9d174d] flex flex-wrap items-center gap-1.5">
            <span>📚 資料來源出處與投信收錄總覽</span>
            <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-white border border-[#f5d0e6] text-[#475569]">共 ${cntAll} 檔 / ${groups.length} 家投信</span>
            ${navInv ? `<span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono ${navInv.okProviderCount > 0 ? 'bg-[#dcfce7] text-[#15803d]' : 'bg-[#fef3c7] text-[#b45309]'}">官網成功 ${navInv.okProviderCount}/${navInv.totalProviderCount}</span>` : ''}
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" onclick="Sys08Reservoir.refreshNavCompDb()" class="px-2 py-0.5 rounded bg-[#eff6ff] border border-[#bfdbfe] text-[#1d4ed8] text-[10.5px] font-bold hover:opacity-90">🔄 重試抓檔</button>
            <button type="button" onclick="Sys08Reservoir.openManualNavComp()" class="px-2 py-0.5 rounded bg-[#ecfdf5] border border-[#a7f3d0] text-[#047857] text-[10.5px] font-bold hover:opacity-90">✏️ 手動補登</button>
            <button type="button" onclick="Sys08Reservoir.toggleSourceInfo()" class="text-[11px] text-[#9d174d] hover:underline font-bold ml-1">✕ 收合</button>
          </div>
        </div>

        <div class="bg-white/85 rounded px-2.5 py-2 border border-[#f5d0e6]/80 text-[11px] text-[#475569] flex flex-col sm:flex-row sm:items-center justify-between gap-2 leading-relaxed">
          <div class="space-y-0.5">
            <div><strong>財報資料庫：</strong>公開資訊觀測站（MOPS）經會計師查核／核閱之半年度（H1）與年度（FY）財報，新收錄全數誤差 <code>$0</code>（法定更新：每年 <strong>2 月底</strong>年報／<strong>8 月底</strong>半年報）。</div>
            <div><strong>平準金外掛庫：</strong>各投信官網公告之每日淨值組成（<code>etf_nav_comp_db.json</code>），含收益平準金 B 與資本損益平準金 C。</div>
          </div>
          <div class="font-mono text-[10px] text-[#64748b] shrink-0 sm:text-right space-y-0.5">
            ${reservoirDbUpdatedAt ? `<div>財報更新：${escapeHtml(reservoirDbUpdatedAt)}</div>` : ''}
            ${navInv && navInv.dbUpdatedAt ? `<div>平準金更新：${escapeHtml(navInv.dbUpdatedAt)}</div>` : ''}
          </div>
        </div>

        ${navInv && navInv.dbLoadError ? `<div class="text-[11px] text-[#be123c] bg-[#fff1f2] border border-[#fecdd3] rounded px-2 py-1">🚨 共享庫讀取失敗：${escapeHtml(navInv.dbLoadError)}</div>` : ''}

        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5">
            ${fBtn('all', '全部', cntAll)}
            ${fBtn('both', '財報＋平準金', cntBoth)}
            ${fBtn('report_only', '僅財報', cntRepOnly)}
            ${fBtn('nav_only', '僅平準金', cntNavOnly)}
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <input id="resSourceSearchInput" type="text" value="${escapeHtml(sourceSearchQuery)}" oninput="Sys08Reservoir.setSourceSearch(this.value)" oncompositionstart="Sys08Reservoir.setSourceComposing(true)" oncompositionend="Sys08Reservoir.setSourceComposing(false, this.value)" placeholder="搜尋代號 / 名稱 / 投信..." class="px-2 py-0.5 rounded border border-[#cbd5e1] bg-white text-[11px] text-[#1e293b] w-44 focus:outline-none focus:border-[#9d174d]">
            <button type="button" onclick="Sys08Reservoir.setAllSourceProviders(true)" class="px-2 py-0.5 rounded bg-white border border-[#cbd5e1] text-[10.5px] font-bold text-[#475569] hover:bg-[#f1f5f9]">全部展開</button>
            <button type="button" onclick="Sys08Reservoir.setAllSourceProviders(false)" class="px-2 py-0.5 rounded bg-white border border-[#cbd5e1] text-[10.5px] font-bold text-[#475569] hover:bg-[#f1f5f9]">全部收合</button>
          </div>
        </div>

        <div id="resSourceProviderScroll" class="max-h-[420px] overflow-y-auto space-y-1.5 pr-0.5">
          ${providerCardsHtml}
        </div>
      </div>`;
    }

    const fmtSignedUnit = (v, digits = 2) => {
      if (v === null || v === undefined || !Number.isFinite(v)) return '--';
      const sign = v > 0 ? '+' : (v < 0 ? '-' : '');
      return `${sign}$${Math.abs(v).toFixed(digits)}`;
    };
    const shortBSrc = (src) => {
      if (src === 'plugin_hist') return '外掛期末';
      if (src === 'period') return '財報期末';
      if (src === 'plugin') return '官網';
      if (src === 'manual') return '手動';
      if (src === 'sys08') return 'SYS_08';
      return '投信';
    };
    const latestUnits = latest ? latest.endLots * 1000 : 0;

    const liveExampleLine = latest
      ? (postDistCapUnit > 0
        ? `以目前 <strong>${escapeHtml(code)}</strong> 為例：${escapeHtml(latest.period_id)} 財報實存 <strong class="font-mono">${fmtMoneyYiUnsigned(latest.endRealizedTwd)}</strong> − 財報後已配資本利得 <strong class="font-mono text-[#b45309]">-${fmtMoneyYiUnsigned(postDistCapTwd)}</strong>（名目 ${fmtUnit(postDistCapUnit)} × ${(liveLots / 10000).toFixed(2)} 萬張）＝ 保守下限 <strong class="font-mono text-[#15803d]">${fmtMoneyYiUnsigned(liveEndRealizedTwd)}</strong>（<strong>${fmtUnit(liveRealizedUnit)}/單位</strong>）；再加計收益平準金 B ${liveB !== null ? `<strong>${fmtUnit(liveB)}</strong>${liveBSourceLabel ? ` (${escapeHtml(liveBSourceLabel)})` : ''}` : '--'} ＝ 現況可分配 <strong>${fmtUnit(liveTotalDist)}/單位</strong>（待 ${escapeHtml(postDist.nextReportHint)} 出爐後再補進當期新實現價差）。`
        : `以目前 <strong>${escapeHtml(code)}</strong> 為例：${escapeHtml(latest.period_id)} 財報截止日後尚無資本利得除息紀錄，水庫實存維持 <strong class="font-mono text-[#15803d]">${fmtMoneyYiUnsigned(latest.endRealizedTwd)}</strong>，依最新張數 ${(liveLots / 10000).toFixed(2)} 萬張換算，每單位已實現為 <strong>${fmtUnit(liveRealizedUnit)}/單位</strong>${liveB !== null ? `；加計收益平準金 B <strong>${fmtUnit(liveB)}</strong>${liveBSourceLabel ? ` (${escapeHtml(liveBSourceLabel)})` : ''} ＝ 現況可分配 <strong>${fmtUnit(liveTotalDist)}/單位</strong>` : ''}。`)
      : '';

    const liveNoteHtml = (latest && liveNoteExpanded) ? `
      <div class="res-live-note-box text-xs space-y-1.5">
        <div class="flex items-center justify-between gap-2 border-b border-[#bae6fd] pb-1">
          <div class="font-bold text-[#0c4a6e] flex items-center gap-1.5">
            <span class="res-info-bang" style="cursor:default;">!</span>
            <span>最底列「ETF 現況」扣息與稀釋口徑說明（適用所有標的）</span>
          </div>
          <button type="button" onclick="Sys08Reservoir.toggleLiveNote()" class="text-[11px] text-[#0369a1] hover:underline font-bold">✕ 收合</button>
        </div>
        <ol class="list-decimal pl-4 space-y-1 text-[11.5px] leading-relaxed text-[#334155]">
          <li><strong>已實現資本利得水庫（保守先扣制）：</strong>以最新一期財報實存為基準，<strong>先扣除「財報截止日後已除息」之名目資本利得總額</strong>（名目資本利得 × 最新發行單位數），得出尚未計入下期新實現價差前的<strong>保守下限</strong>；待下期財報公告後，再補進當期實際賺賠。</li>
          <li><strong>規模變動與張數稀釋效應：</strong>每單位已實現 ＝ 保守水庫餘額 ÷ 最新發行單位數。當 ETF 規模擴張、總張數增加時，既有已實現水庫會由更多單位共同分攤，每單位水位自然隨之稀釋（反之張數縮減時則上升）。</li>
          <li><strong>現金股利（收益平準金 B）與官方 C（資本損益平準金）：</strong>直接採用投信官網最新即時淨額（<code>etf_nav_comp_db.json</code>），因官網每日結算已自動扣除除息並計入最新股息，<strong>不重複扣款</strong>；若某投信當日未提供 B 或 C，系統會明確標註沿用期別。未實現係以 <code>官方 C − 現況每單位已實現</code> 反推。</li>
        </ol>
        ${liveExampleLine ? `<div class="bg-white/85 rounded px-2.5 py-1.5 border border-[#e0f2fe] text-[11px] text-[#334155] leading-relaxed">💡 <strong>即時試算範例：</strong>${liveExampleLine}</div>` : ''}
      </div>` : '';

    // v2.2：移除表格右上角重複的「❗ 檢視 ETF 現況口徑說明」，只保留左下角「代碼 現況 ❗」
    const tableHtml = timeline.length > 0 ? `
      <div class="space-y-1.5">
        ${timeline.length > 10 ? `<div class="text-[10.5px] text-[#64748b] px-0.5 no-print">↕ 表格已收錄 <strong>${timeline.length} 期</strong>（視窗預設顯示最新 5 年／10 列，向上捲動可檢視更早期歷史；表頭與底部現況列全程固定）</div>` : ''}
        <div class="res-table-scroll" id="resMainTableScroll">
          <table class="w-full text-left text-xs" id="resMainTable">
            <thead class="bg-[#f1f5f9] text-[#334155]">
              <tr>
                <th class="py-2 px-2 whitespace-nowrap bg-[#f1f5f9]">期別 / 類型</th>
                <th class="py-2 px-1.5 text-center whitespace-nowrap bg-[#f1f5f9]">財報勾稽</th>
                <th class="py-2 px-2 text-right whitespace-nowrap bg-[#f1f5f9]">資金規模 / 淨值<div class="text-[9.5px] font-normal text-[#64748b]">(總額 / 單位淨值)</div></th>
                <th class="py-2 px-2 text-right whitespace-nowrap bg-[#f1f5f9]">當期已實現<div class="text-[9.5px] font-normal text-[#64748b]">(總額 / 單位)</div></th>
                <th class="py-2 px-2 text-right whitespace-nowrap bg-[#f1f5f9]">當期資本配出<div class="text-[9.5px] font-normal text-[#64748b]">(76W 總額 / 名目)</div></th>
                <th class="py-2 px-2 text-right whitespace-nowrap bg-[#f1f5f9]">當期現金股利配出<div class="text-[9.5px] font-normal text-[#64748b]">(54C+平準金 / 拆比)</div></th>
                <th class="py-2 px-2 text-right whitespace-nowrap bg-[#f1f5f9]">期末張數 / 稀釋<div class="text-[9.5px] font-normal text-[#64748b]">(張數 / 變動%)</div></th>
                <th class="py-2 px-2 text-right whitespace-nowrap bg-[#fff7ed] text-[#9a3412]">已實現資本利得 (A)<div class="text-[9.5px] font-normal text-[#c2410c]">(實存總額 / 單位·佔C)</div></th>
                <th class="py-2 px-2 text-right whitespace-nowrap bg-[#fff7ed] text-[#9a3412]">現金股利 (收益 B)<div class="text-[9.5px] font-normal text-[#c2410c]">(含平準金實存 / 單位)</div></th>
                <th class="py-2 px-2 text-right whitespace-nowrap bg-[#ffedd5] text-[#9a3412]">水庫可分配總額<div class="text-[9.5px] font-normal text-[#c2410c]">(A+B 總額 / 單位公式)</div></th>
                <th class="py-2 px-2 text-right whitespace-nowrap bg-[#fff7ed] text-[#9a3412]">官方 C / 未實現<div class="text-[9.5px] font-normal text-[#c2410c]">(上:C總額 / 下:未實現)</div></th>
                <th class="py-2 px-2 text-right whitespace-nowrap bg-[#f1f5f9]">${isNoDiv ? '續航能力' : `續航${unitLabel}數`}<div class="text-[9.5px] font-normal text-[#64748b]">${isNoDiv ? '(不配息)' : '(總續航 / 純已實現)'}</div></th>
                <th class="py-2 px-2 text-center whitespace-nowrap bg-[#f1f5f9] res-col-action">操作</th>
              </tr>
            </thead>
            <tbody>
              ${timeline.map((row, rIdx) => {
                const rowUnits = row.endLots * 1000;
                const isLatestRow = rIdx === timeline.length - 1;
                const capATotalTwd = row.distributableCapA * rowUnits;
                const bTotalTwd = row.officialB !== null ? row.officialB * rowUnits : null;
                const distTotalTwd = (row.totalDistributableUnit !== null ? row.totalDistributableUnit : row.distributableCapA) * rowUnits;
                const cTotalTwd = row.officialC !== null ? row.officialC * rowUnits : null;
                return `
                <tr class="${isLatestRow ? 'bg-[#f0fdf4]/70 hover:bg-[#ecfdf5]' : 'hover:bg-[#f8fafc]'}">
                  <td class="py-1.5 px-2 font-mono font-bold text-[#1e293b] whitespace-nowrap">
                    ${escapeHtml(row.period_id)}<span class="ml-1 px-1 py-0.2 rounded text-[9.5px] ${row.report_type === 'FY' ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' : 'bg-sky-50 text-sky-700 border border-sky-200'}">${row.report_type}</span>
                    ${row.report_type === 'FY' && !row.pairedH1Found ? '<div class="text-[9.5px] font-sans font-normal text-amber-700">⚠ 未配對同年 H1</div>' : ''}
                  </td>
                  <td class="py-1.5 px-1.5 text-center whitespace-nowrap">
                    ${row.auditOk
                      ? '<span class="px-1.5 py-0.5 rounded-full res-pill-mint text-[10px] font-bold">✓ $0</span>'
                      : `<span class="px-1.5 py-0.5 rounded-full res-pill-rose text-[10px] font-bold" title="勾稽誤差 ${fmtMoneyYi(row.auditDiff)}">✕ 誤差</span>`}
                  </td>
                  <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                    <div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(row.endNavTotal)}</div>
                    <div class="text-[10px] text-[#64748b]">淨值 ${fmtUnit(row.endNavUnit)}</div>
                  </td>
                  <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                    <div class="font-bold ${row.pRealized >= 0 ? 'text-[#15803d]' : 'text-[#be123c]'}">${fmtMoneyYi(row.pRealized)}</div>
                    <div class="text-[10px] text-[#64748b]">${fmtUnit(row.pRealizedUnit)}/單位</div>
                  </td>
                  <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                    <div>${fmtMoneyYiUnsigned(row.pDistCapTwd)}</div>
                    <div class="text-[10px] text-[#64748b]">名目 ${fmtUnit(row.distCapUnit)} (${(row.capDistRatio * 100).toFixed(0)}%)</div>
                  </td>
                  <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                    <div class="${row.pDistDivTwd > 0 ? 'text-[#0369a1] font-semibold' : 'text-[#64748b]'}">${fmtMoneyYiUnsigned(row.pDistDivTwd || 0)}</div>
                    <div class="text-[10px] text-[#64748b]">${row.p54cPct !== null && row.pEqPct !== null
                      ? `54C ${row.p54cPct.toFixed(0)}% · 平準金 ${row.pEqPct.toFixed(0)}%`
                      : `名目 ${fmtUnit(row.distDivUnit || 0)} (${((1 - row.capDistRatio) * 100).toFixed(0)}%)`}</div>
                  </td>
                  <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                    <div>${(row.endLots / 10000).toFixed(2)} 萬張</div>
                    <div class="text-[10px] ${row.unitDilutionRatio > 0 ? 'text-amber-700' : 'text-[#64748b]'}">${row.unitDilutionRatio !== null ? `${row.unitDilutionRatio >= 0 ? '+' : ''}${(row.unitDilutionRatio * 100).toFixed(1)}%` : '--'}</div>
                  </td>
                  <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap ${isLatestRow ? 'bg-[#ffedd5]/60' : 'bg-[#fff7ed]/45'}">
                    <div class="font-bold ${isLatestRow && row.distributableCapA > 0 ? 'text-[#15803d]' : 'text-[#1e293b]'}">${fmtMoneyYiUnsigned(capATotalTwd)}</div>
                    <div class="text-[10px] text-[#64748b]">${row.endRealizedTwd < 0
                      ? `實存 ${fmtMoneyYiUnsigned(row.endRealizedTwd)} · ${fmtUnit(row.distributableCapA)}`
                      : `${fmtUnit(row.distributableCapA)}${row.impliedCapRatioA !== null ? ` · 佔 C ${row.impliedCapRatioA.toFixed(1)}%` : '/單位'}`}</div>
                  </td>
                  <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap ${isLatestRow ? 'bg-[#ffedd5]/60' : 'bg-[#fff7ed]/45'}">
                    ${bTotalTwd !== null
                      ? `<div class="font-bold text-[#0369a1]">${fmtMoneyYiUnsigned(bTotalTwd)}</div>
                         <div class="text-[10px] text-[#64748b]">${fmtUnit(row.officialB)}/單位 (${shortBSrc(row.officialBSource)})</div>`
                      : `<div class="text-[#64748b]">--</div>
                         <div class="text-[10px] text-[#64748b]" title="該半年財報淨投資利益 / 期末單位數">財報股息 ${fmtUnit(row.pNetInvUnit)}</div>`}
                  </td>
                  <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap ${isLatestRow ? 'bg-[#ffedd5]/80' : 'bg-[#fff7ed]/60'}">
                    ${row.totalDistributableUnit !== null
                      ? `<div class="font-bold text-[#c2410c]">${fmtMoneyYiUnsigned(distTotalTwd)}</div>
                         <div class="text-[10px] text-[#9a3412]">${fmtUnit(row.distributableCapA)}+${fmtUnit(row.officialB)} = ${fmtUnit(row.totalDistributableUnit)}</div>`
                      : `<div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(distTotalTwd)}</div>
                         <div class="text-[10px] text-[#64748b]">僅 A ${fmtUnit(row.distributableCapA)}</div>`}
                  </td>
                  <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap ${isLatestRow ? 'bg-[#ffedd5]/60' : 'bg-[#fff7ed]/45'}">
                    ${cTotalTwd !== null
                      ? `<div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(cTotalTwd)}</div>
                         <div class="text-[10px] ${row.estUnrealizedUnitA !== null && row.estUnrealizedUnitA < 0 ? 'text-[#be123c] font-bold' : 'text-[#64748b]'}">C ${fmtUnit(row.officialC)} · 未 ${fmtSignedUnit(row.estUnrealizedUnitA)}</div>`
                      : `<div class="text-[#64748b]">--</div>
                         <div class="text-[10px] text-[#64748b]">未實現 --</div>`}
                  </td>
                  <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                    ${isNoDiv
                      ? `<div class="text-[#94a3b8]">—</div>`
                      : (row.totalRunwayQ !== null
                        ? `<div class="font-bold text-[#c2410c]">${row.totalRunwayQ.toFixed(1)} ${unitLabel}</div>
                           <div class="text-[10px] text-[#64748b]">純已實現 ${row.runwayQA.toFixed(1)} ${unitLabel}</div>`
                        : `<div class="font-bold text-[#475569]">${row.runwayQA.toFixed(1)} ${unitLabel}</div>
                           <div class="text-[10px] text-[#94a3b8]">僅已實現</div>`)}
                  </td>
                  <td class="py-1.5 px-2 text-center whitespace-nowrap res-col-action">
                    <button type="button" onclick="Sys08Reservoir.openEditor(${row.idx})" class="px-1.5 py-0.5 rounded res-btn-sky text-[10px] font-bold mr-1">編輯</button>
                    <button type="button" onclick="Sys08Reservoir.deleteRecord(${row.idx})" class="px-1.5 py-0.5 rounded res-pill-rose text-[10px] font-bold">刪</button>
                  </td>
                </tr>`;
              }).join('')}
            </tbody>
            <tfoot class="font-mono text-xs">
              <tr class="res-row-total">
                <td class="py-1.5 px-2 font-sans font-bold whitespace-nowrap leading-tight">
                  <div>累計總帳</div>
                  <div class="text-[10px] font-normal text-[#64748b]">財報 ${timeline.length} 期</div>
                </td>
                <td class="py-1.5 px-1.5 text-center text-[10.5px] font-bold whitespace-nowrap"><span class="${timeline.every(r => r.auditOk) ? 'text-[#15803d]' : 'text-[#be123c]'}">${timeline.every(r => r.auditOk) ? '全數 $0' : '有誤差'}</span></td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  <div class="font-bold">${fmtMoneyYiUnsigned(latest.endNavTotal)}</div>
                  <div class="text-[10px] font-normal text-[#64748b]">淨值 ${fmtUnit(latest.endNavUnit)}</div>
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  <div class="font-bold text-[#15803d]">${fmtMoneyYi(totalRealizedTwd)}</div>
                  <div class="text-[10px] font-normal text-[#64748b]">累計實賺</div>
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  <div class="font-bold text-[#b45309]">-${fmtMoneyYiUnsigned(totalDistCapTwd)}</div>
                  <div class="text-[10px] font-normal text-[#64748b]">累計資本配出</div>
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  <div class="font-bold text-[#0369a1]">-${fmtMoneyYiUnsigned(totalDistDivTwd)}</div>
                  <div class="text-[10px] font-normal text-[#64748b]">累計 54C+平準金配出</div>
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  <div class="font-bold text-[#475569]">${(latest.endLots / 10000).toFixed(2)} 萬張</div>
                  <div class="text-[10px] font-normal text-[#64748b]">財報期末張數</div>
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-cell">
                  <div class="font-bold ${latest.endRealizedTwd >= 0 ? 'text-[#15803d]' : 'text-[#be123c]'}">${fmtMoneyYiUnsigned(latest.distributableCapA * latestUnits)}</div>
                  <div class="text-[10px] font-normal text-[#64748b]">${latest.endRealizedTwd < 0 ? `實存 ${fmtMoneyYiUnsigned(latest.endRealizedTwd)} · ${fmtUnit(latest.distributableCapA)}` : `${fmtUnit(latest.distributableCapA)}/單位 (實賺−資本配)`}</div>
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-cell">
                  ${latest.officialB !== null
                    ? `<div class="font-bold text-[#0369a1]">${fmtMoneyYiUnsigned(latest.officialB * latestUnits)}</div>
                       <div class="text-[10px] font-normal text-[#64748b]">${fmtUnit(latest.officialB)}/單位</div>`
                    : `<div class="text-[#64748b]">--</div>
                       <div class="text-[10px] font-normal text-[#64748b]">--</div>`}
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-hi">
                  ${latest.totalDistributableUnit !== null
                    ? `<div class="font-bold text-[#c2410c]">${fmtMoneyYiUnsigned(latest.totalDistributableUnit * latestUnits)}</div>
                       <div class="text-[10px] font-normal text-[#9a3412]">${fmtUnit(latest.distributableCapA)}+${fmtUnit(latest.officialB)} = ${fmtUnit(latest.totalDistributableUnit)}</div>`
                    : `<div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(latest.distributableCapA * latestUnits)}</div>
                       <div class="text-[10px] font-normal text-[#64748b]">僅 A ${fmtUnit(latest.distributableCapA)}</div>`}
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-cell">
                  ${latest.officialC !== null
                    ? `<div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(latest.officialC * latestUnits)}</div>
                       <div class="text-[10px] font-normal ${latest.estUnrealizedUnitA !== null && latest.estUnrealizedUnitA < 0 ? 'text-[#be123c] font-bold' : 'text-[#64748b]'}">C ${fmtUnit(latest.officialC)} · 未 ${fmtSignedUnit(latest.estUnrealizedUnitA)}</div>`
                    : `<div class="text-[#64748b]">--</div>
                       <div class="text-[10px] font-normal text-[#64748b]">未實現 --</div>`}
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  ${isNoDiv
                    ? `<div class="text-[#94a3b8]">—</div>`
                    : (latest.totalRunwayQ !== null
                      ? `<div class="font-bold text-[#c2410c]">${latest.totalRunwayQ.toFixed(1)} ${unitLabel}</div>
                         <div class="text-[10px] font-normal text-[#64748b]">純已實現 ${latest.runwayQA.toFixed(1)} ${unitLabel}</div>`
                      : `<div class="font-bold text-[#475569]">${latest.runwayQA.toFixed(1)} ${unitLabel}</div>`)}
                </td>
                <td class="py-1.5 px-2 text-center text-[10px] font-sans font-bold text-[#475569] res-col-action">財報結餘</td>
              </tr>
              <tr class="res-row-live">
                <td class="py-1.5 px-2 font-sans font-bold whitespace-nowrap leading-tight">
                  <div class="flex items-center gap-1 text-[#14532d]">
                    <span>${escapeHtml(code)} 現況</span>
                    <button type="button" onclick="Sys08Reservoir.toggleLiveNote()" class="res-info-bang no-print" title="點此展開／收合「ETF 現況」扣息與稀釋口徑說明">!</button>
                  </div>
                  <div class="text-[10px] font-mono font-normal text-[#15803d]">${escapeHtml(liveDateStr)}</div>
                </td>
                <td class="py-1.5 px-1.5 text-center whitespace-nowrap">
                  <span class="px-1.5 py-0.5 rounded-full bg-[#15803d] text-white text-[9.5px] font-sans font-bold">即時對照</span>
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  <div class="font-bold text-[#14532d]">${fmtMoneyYiUnsigned(liveScaleTwd)}</div>
                  <div class="text-[10px] font-normal text-[#15803d]">${hasLiveScale ? `最新淨值 ${fmtUnit(liveNavUnit)}` : `估算規模 · 淨值 ${fmtUnit(liveNavUnit)}`}</div>
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  <div class="font-sans font-semibold text-[#475569]">待下期財報</div>
                  <div class="text-[10px] font-sans font-normal text-[#64748b]">${escapeHtml(postDist.nextReportHint)}</div>
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  ${postDistCapUnit > 0
                    ? `<div class="font-bold text-[#b45309]">-${fmtMoneyYiUnsigned(postDistCapTwd)}</div>
                       <div class="text-[10px] font-normal text-[#9a3412]">財報後名目 ${fmtUnit(postDistCapUnit)} (${(postDist.capRatio * 100).toFixed(0)}%)</div>`
                    : `<div class="text-[#64748b]">$0.00 億</div>
                       <div class="text-[10px] font-normal text-[#64748b]">財報後無資本配出</div>`}
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  ${postDistDivUnit > 0
                    ? `<div class="font-bold text-[#0369a1]">-${fmtMoneyYiUnsigned(postDistDivTwd)}</div>
                       <div class="text-[10px] font-normal text-[#0369a1]">財報後名目 ${fmtUnit(postDistDivUnit)} (${(postDist.divRatio * 100).toFixed(0)}%)</div>`
                    : `<div class="text-[#64748b]">$0.00 億</div>
                       <div class="text-[10px] font-normal text-[#64748b]">財報後無股利配出</div>`}
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  <div class="font-bold text-[#14532d]">${(liveLots / 10000).toFixed(2)} 萬張</div>
                  <div class="text-[10px] font-normal ${liveDilutionRatio > 0.005 ? 'text-[#b45309]' : 'text-[#15803d]'}">${hasLiveScale ? `較財報 ${liveDilutionRatio >= 0 ? '+' : ''}${(liveDilutionRatio * 100).toFixed(1)}%` : '待補規模庫'}</div>
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-cell">
                  <div class="font-bold ${liveDistCapA > 0 ? 'text-[#15803d]' : 'text-[#be123c]'}">${fmtMoneyYiUnsigned(liveDistCapATwd)}</div>
                  <div class="text-[10px] font-normal text-[#475569]">${liveEndRealizedTwd < 0
                    ? `實存 ${fmtMoneyYiUnsigned(liveEndRealizedTwd)} · ${fmtUnit(liveDistCapA)}`
                    : `${fmtUnit(liveDistCapA)}${liveImpliedCapRatio !== null ? ` · 佔 C ${liveImpliedCapRatio.toFixed(1)}%` : '/單位'}`}</div>
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-cell">
                  ${liveBTwd !== null
                    ? `<div class="font-bold text-[#0369a1]">${fmtMoneyYiUnsigned(liveBTwd)}</div>
                       <div class="text-[10px] font-normal text-[#475569]">${fmtUnit(liveB)}/單位${liveBSourceLabel ? ` (${escapeHtml(liveBSourceLabel)})` : ''}</div>`
                    : `<div class="text-[#64748b]">--</div>
                       <div class="text-[10px] font-normal text-[#64748b]">待補官網 B</div>`}
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-hi">
                  ${liveB !== null
                    ? `<div class="font-bold text-[#c2410c]">${fmtMoneyYiUnsigned(liveTotalDistTwd)}</div>
                       <div class="text-[10px] font-normal text-[#9a3412]">${fmtUnit(liveDistCapA)}+${fmtUnit(liveB)} = ${fmtUnit(liveTotalDist)}</div>`
                    : `<div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(liveDistCapATwd)}</div>
                       <div class="text-[10px] font-normal text-[#64748b]">僅 A ${fmtUnit(liveDistCapA)}</div>`}
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-cell">
                  ${liveCTwd !== null
                    ? `<div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(liveCTwd)}</div>
                       <div class="text-[10px] font-normal ${liveUnrealized !== null && liveUnrealized < 0 ? 'text-[#be123c] font-bold' : 'text-[#475569]'}">C ${fmtUnit(liveC)} · 未 ${fmtSignedUnit(liveUnrealized)}${escapeHtml(liveCSourceLabel)}</div>`
                    : `<div class="text-[#64748b]">--</div>
                       <div class="text-[10px] font-normal text-[#64748b]">待補官網 C</div>`}
                </td>
                <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">
                  ${isNoDiv
                    ? `<div class="text-[#94a3b8]">—</div>`
                    : `<div class="font-bold text-[#c2410c]">${primaryRunway.toFixed(1)} ${unitLabel}</div>
                       <div class="text-[10px] font-normal text-[#475569]">純已實現 ${livePureRunway.toFixed(1)} ${unitLabel}</div>
                       ${isActiveEtf && liveUnrealized !== null && liveUnrealized > 0 && liveRunwayWithUnrealized !== null ? `<div class="text-[9.5px] font-semibold text-[#4338ca]">含未實現(C+B) 約 ${liveRunwayWithUnrealized.toFixed(1)} ${unitLabel}</div>` : (hasOptPremium && liveUnrealized !== null && liveUnrealized < 0 ? `<div class="text-[9.5px] font-semibold text-[#c2410c]">滾動權利金現金流</div>` : '')}`}
                </td>
                <td class="py-1.5 px-2 text-center text-[10px] font-sans font-bold text-[#15803d] res-col-action">保守現況</td>
              </tr>
            </tfoot>
          </table>
        </div>
        ${liveNoteHtml}
      </div>` : '';

    // 頁籤 ②：全標的總覽比對（零額外高度，內建 現況總覽 / 累計總帳 雙切換與排序）
    let comparePaneHtml = '';
    if (activeTab === 'compare') {
      const isLiveMode = compareMode === 'live';
      const allTargets = hostInfo.targets || [];
      const cmpRows = allTargets.map((t, idx) => {
        const s = (idx === hostInfo.index) ? snap : computeTargetSnapshot(t, navPlugin);
        const hasRep = !!s.latest;
        const lUnits = hasRep ? (s.latest.endLots * 1000) : 0;
        const scale = hasRep ? (isLiveMode ? s.liveScaleTwd : s.latest.endNavTotal) : 0;
        const nav = isLiveMode ? s.liveNavUnit : (hasRep ? s.latest.endNavUnit : 0);
        const mid1 = hasRep ? (isLiveMode ? -s.postDistCapTwd : s.totalRealizedTwd) : 0;
        const resTwd = hasRep ? (isLiveMode ? s.liveEndRealizedTwd : s.latest.endRealizedTwd) : 0;
        const lots = hasRep ? (isLiveMode ? s.liveLots : s.latest.endLots) : 0;
        const capA = hasRep ? (isLiveMode ? s.liveDistCapA : s.latest.distributableCapA) : 0;
        const capATwd = hasRep ? (isLiveMode ? s.liveDistCapATwd : s.latest.distributableCapA * lUnits) : 0;
        const incB = isLiveMode ? s.liveB : (hasRep ? s.latest.officialB : null);
        const incBTwd = hasRep && incB !== null ? (isLiveMode ? s.liveBTwd : incB * lUnits) : null;
        const distU = hasRep ? (isLiveMode ? (s.liveTotalDist !== null ? s.liveTotalDist : s.liveDistCapA) : (s.latest.totalDistributableUnit !== null ? s.latest.totalDistributableUnit : s.latest.distributableCapA)) : 0;
        const distTwd = hasRep ? (isLiveMode ? s.liveTotalDistTwd : distU * lUnits) : 0;
        const capC = isLiveMode ? s.liveC : (hasRep ? s.latest.officialC : null);
        const capCTwd = hasRep && capC !== null ? (isLiveMode ? s.liveCTwd : capC * lUnits) : null;
        const unr = isLiveMode ? s.liveUnrealized : (hasRep ? s.latest.estUnrealizedUnitA : null);
        const isRowNoDiv = !!s.freqMeta.isNoDiv;
        const runNative = (hasRep && !isRowNoDiv) ? (isLiveMode ? s.primaryRunway : (s.latest.totalRunwayQ !== null ? s.latest.totalRunwayQ : s.latest.runwayQA)) : 0;
        const runPure = (hasRep && !isRowNoDiv) ? (isLiveMode ? s.livePureRunway : s.latest.runwayQA) : 0;
        const runY = (hasRep && !isRowNoDiv && s.freqMeta.freq > 0) ? (runNative / s.freqMeta.freq) : (isRowNoDiv ? -1e18 : 0);
        return { idx, s, hasRep, scale, nav, mid1, resTwd, lots, capA, capATwd, incB, incBTwd, distU, distTwd, capC, capCTwd, unr, runNative, runPure, runY };
      });

      if (compareSort.key !== 'default') {
        const k = compareSort.key;
        const d = compareSort.dir;
        cmpRows.sort((a, b) => {
          if (k === 'code') return d * a.s.code.localeCompare(b.s.code);
          const map = { scale: 'scale', mid1: 'mid1', res: 'resTwd', lots: 'lots', capA: 'capA', incB: 'incB', dist: 'distU', capC: 'capC', runwayY: 'runY' };
          const f = map[k];
          return d * ((num(a[f], -1e18)) - (num(b[f], -1e18)));
        });
      }

      const arrow = (k) => compareSort.key === k ? (compareSort.dir > 0 ? ' ▲' : ' ▼') : '';
      comparePaneHtml = `
        <div class="space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 no-print">
            <div class="flex flex-wrap items-center gap-2">
              <div class="res-seg-switch">
                <button type="button" onclick="Sys08Reservoir.setCompareMode('live')" class="res-seg-btn ${isLiveMode ? 'is-live' : ''}">🟢 現況總覽（保守現況）</button>
                <button type="button" onclick="Sys08Reservoir.setCompareMode('total')" class="res-seg-btn ${!isLiveMode ? 'is-total' : ''}">🔵 累計總帳（最新財報）</button>
              </div>
              <span class="text-[11px] text-[#4338ca] font-semibold">點欄位標題可排序 · 點任一列自動跳回單標的明細</span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" onclick="Sys08Reservoir.exportComparePrintOrPdf()" class="px-2.5 py-1 rounded bg-[#f1f5f9] hover:bg-[#e2e8f0] text-[#334155] border border-[#cbd5e1] text-xs font-bold transition">🖨️ 列印總表 / PDF</button>
              <button type="button" onclick="Sys08Reservoir.exportComparePng()" class="px-2.5 py-1 rounded bg-[#ecfdf5] hover:bg-[#d1fae5] text-[#065f46] border border-[#a7f3d0] text-xs font-bold transition">🖼️ 匯出總表 PNG</button>
            </div>
          </div>
          <div class="res-table-scroll" style="max-height:520px;">
            <table class="w-full text-left text-xs" id="resCompareTable">
              <thead class="bg-[#f1f5f9] text-[#334155]">
                <tr>
                  <th class="py-2 px-2 whitespace-nowrap bg-[#f1f5f9] res-cmp-sortable" onclick="Sys08Reservoir.setCompareSort('code')">ETF 標的 / 配息屬性${arrow('code')}</th>
                  <th class="py-2 px-1.5 text-center whitespace-nowrap bg-[#f1f5f9]">${isLiveMode ? '對照日期' : '最新財報'}</th>
                  <th class="py-2 px-2 text-right whitespace-nowrap bg-[#f1f5f9] res-cmp-sortable" onclick="Sys08Reservoir.setCompareSort('scale')">資金規模 / 淨值${arrow('scale')}<div class="text-[9.5px] font-normal text-[#64748b]">(總額 / 單位淨值)</div></th>
                  <th class="py-2 px-2 text-right whitespace-nowrap bg-[#f1f5f9] res-cmp-sortable" onclick="Sys08Reservoir.setCompareSort('mid1')">${isLiveMode ? '財報後資本配出' : '累計已實現實賺'}${arrow('mid1')}<div class="text-[9.5px] font-normal text-[#64748b]">${isLiveMode ? '(先扣總額 / 名目)' : '(歷期實賺 / 累計配出)'}</div></th>
                  <th class="py-2 px-2 text-right whitespace-nowrap bg-[#f1f5f9] res-cmp-sortable" onclick="Sys08Reservoir.setCompareSort('res')">${isLiveMode ? '保守水庫餘額' : '財報水庫實存'}${arrow('res')}<div class="text-[9.5px] font-normal text-[#64748b]">${isLiveMode ? '(先扣已配下限)' : '(實賺−配出)'}</div></th>
                  <th class="py-2 px-2 text-right whitespace-nowrap bg-[#f1f5f9] res-cmp-sortable" onclick="Sys08Reservoir.setCompareSort('lots')">發行張數${arrow('lots')}<div class="text-[9.5px] font-normal text-[#64748b]">${isLiveMode ? '(最新張數 / 稀釋%)' : '(財報期末張數)'}</div></th>
                  <th class="py-2 px-2 text-right whitespace-nowrap bg-[#fff7ed] text-[#9a3412] res-cmp-sortable" onclick="Sys08Reservoir.setCompareSort('capA')">已實現資本利得${arrow('capA')}<div class="text-[9.5px] font-normal text-[#c2410c]">(上:總額 / 下:單位)</div></th>
                  <th class="py-2 px-2 text-right whitespace-nowrap bg-[#fff7ed] text-[#9a3412] res-cmp-sortable" onclick="Sys08Reservoir.setCompareSort('incB')">現金股利 (收益 B)${arrow('incB')}<div class="text-[9.5px] font-normal text-[#c2410c]">(上:總額 / 下:單位)</div></th>
                  <th class="py-2 px-2 text-right whitespace-nowrap bg-[#ffedd5] text-[#9a3412] res-cmp-sortable" onclick="Sys08Reservoir.setCompareSort('dist')">可分配總額${arrow('dist')}<div class="text-[9.5px] font-normal text-[#c2410c]">(上:總額 / 下:A+B)</div></th>
                  <th class="py-2 px-2 text-right whitespace-nowrap bg-[#fff7ed] text-[#9a3412] res-cmp-sortable" onclick="Sys08Reservoir.setCompareSort('capC')">官方 C / 未實現${arrow('capC')}<div class="text-[9.5px] font-normal text-[#c2410c]">(上:C總額 / 下:未實現)</div></th>
                  <th class="py-2 px-2 text-right whitespace-nowrap bg-[#f1f5f9] res-cmp-sortable" onclick="Sys08Reservoir.setCompareSort('runwayY')">續航能力${arrow('runwayY')}<div class="text-[9.5px] font-normal text-[#64748b]">(原生週期 / 換算年數)</div></th>
                </tr>
              </thead>
              <tbody>
                ${cmpRows.map(r => {
                  const s = r.s;
                  const isCur = r.idx === hostInfo.index;
                  if (!r.hasRep) {
                    return `
                      <tr class="res-cmp-row hover:bg-[#f8fafc] ${isCur ? 'is-current' : ''}" onclick="Sys08Reservoir.jumpToTargetFromCompare(${r.idx})">
                        <td class="py-1.5 px-2 whitespace-nowrap">
                          <div class="flex items-center gap-1.5"><strong class="font-mono text-[#0f172a]">${escapeHtml(s.code)}</strong><span class="${s.freqMeta.badgeClass}">${s.freqMeta.freqLabel}</span></div>
                          <div class="text-[10px] text-[#64748b]">${escapeHtml(s.name || '未命名標的')}</div>
                        </td>
                        <td class="py-1.5 px-1.5 text-center whitespace-nowrap"><span class="px-1.5 py-0.5 rounded-full res-pill-sky text-[9.5px] font-bold">尚無財報</span></td>
                        <td class="py-1.5 px-2 text-right font-mono text-[#64748b]">${r.nav > 0 ? `淨值 ${fmtUnit(r.nav)}` : '--'}</td>
                        <td class="py-1.5 px-2 text-right font-mono text-[#64748b]">--</td>
                        <td class="py-1.5 px-2 text-right font-mono text-[#64748b]">--</td>
                        <td class="py-1.5 px-2 text-right font-mono text-[#64748b]">--</td>
                        <td class="py-1.5 px-2 text-right font-mono bg-[#fff7ed]/45 text-[#64748b]">--</td>
                        <td class="py-1.5 px-2 text-right font-mono bg-[#fff7ed]/45 text-[#0369a1]">${r.incB !== null ? `${fmtUnit(r.incB)}/單位` : '--'}</td>
                        <td class="py-1.5 px-2 text-right font-mono bg-[#fff7ed]/60 text-[#64748b]">--</td>
                        <td class="py-1.5 px-2 text-right font-mono bg-[#fff7ed]/45 text-[#334155]">${r.capC !== null ? `C ${fmtUnit(r.capC)}` : '--'}</td>
                        <td class="py-1.5 px-2 text-right font-mono text-[#64748b]">點此建檔</td>
                      </tr>`;
                  }
                  const impliedPct = (r.capC !== null && r.capC > 0) ? Math.max(0, Math.min(100, (r.capA / r.capC) * 100)) : null;
                  return `
                    <tr class="res-cmp-row hover:bg-[#f8fafc] ${isCur ? 'is-current' : ''}" onclick="Sys08Reservoir.jumpToTargetFromCompare(${r.idx})">
                      <td class="py-1.5 px-2 whitespace-nowrap">
                        <div class="flex items-center gap-1.5 flex-wrap"><strong class="font-mono text-[#0f172a]">${escapeHtml(s.code)}</strong><span class="${s.freqMeta.badgeClass}">${s.freqMeta.freqLabel}</span>${renderActiveStrategyBadges(s.isActiveEtf, s.hasOptPremium)}${(isLiveMode && !s.freqMeta.isNoDiv) ? renderGradePill(getReservoirGrade(r.runY, s.liveTotalDist)) : ''}</div>
                        <div class="text-[10px] text-[#64748b]">${escapeHtml(s.name)}${s.freqMeta.isNoDiv ? '（累積型不配息）' : `（目標 ${fmtDivUnit(s.liveTargetQ)}/${s.freqMeta.unit}）`}</div>
                      </td>
                      <td class="py-1.5 px-1.5 text-center whitespace-nowrap">
                        ${isLiveMode
                          ? `<div class="text-[10.5px] font-mono font-bold text-[#15803d]">${escapeHtml(s.liveDateStr)}</div><div class="text-[9.5px] text-[#64748b]">保守現況</div>`
                          : `<div class="text-[10.5px] font-mono font-bold text-[#0369a1]">${escapeHtml(s.latest.period_id)}</div><div class="text-[9.5px] text-[#64748b]">累計 ${s.timeline.length} 期</div>`}
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                        <div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(r.scale)}</div>
                        <div class="text-[10px] text-[#64748b]">${isLiveMode && !s.hasLiveScale ? '估算 · ' : ''}淨值 ${fmtUnit(r.nav)}</div>
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                        ${isLiveMode
                          ? (s.postDistCapUnit > 0
                              ? `<div class="font-bold text-[#b45309]">-${fmtMoneyYiUnsigned(s.postDistCapTwd)}</div><div class="text-[10px] text-[#9a3412]">名目 ${fmtUnit(s.postDistCapUnit)} (${(s.postDist.capRatio * 100).toFixed(0)}%)</div>`
                              : `<div class="text-[#64748b]">$0.00 億</div><div class="text-[10px] text-[#64748b]">無資本配出</div>`)
                          : `<div class="font-bold text-[#15803d]">${fmtMoneyYi(s.totalRealizedTwd)}</div><div class="text-[10px] text-[#b45309]">配出 -${fmtMoneyYiUnsigned(s.totalDistCapTwd)}</div>`}
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                        <div class="font-bold ${r.resTwd >= 0 ? (isLiveMode ? 'text-[#15803d]' : 'text-[#1e293b]') : 'text-[#be123c]'}">${fmtMoneyYiUnsigned(r.resTwd)}</div>
                        <div class="text-[10px] text-[#64748b]">${isLiveMode ? '保守下限' : '財報實存'}</div>
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                        <div class="font-bold text-[#1e293b]">${(r.lots / 10000).toFixed(2)} 萬張</div>
                        <div class="text-[10px] ${isLiveMode && s.hasLiveScale && s.liveDilutionRatio > 0.005 ? 'text-[#b45309]' : 'text-[#64748b]'}">${isLiveMode ? (s.hasLiveScale ? `較財報 ${s.liveDilutionRatio >= 0 ? '+' : ''}${(s.liveDilutionRatio * 100).toFixed(1)}%` : '待補規模庫') : '財報期末'}</div>
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap bg-[#fff7ed]/45 res-warm-cell">
                        <div class="font-bold ${r.capA > 0 ? 'text-[#15803d]' : 'text-[#1e293b]'}">${fmtMoneyYiUnsigned(r.capATwd)}</div>
                        <div class="text-[10px] text-[#64748b]">${fmtUnit(r.capA)}${impliedPct !== null ? ` · 佔 C ${impliedPct.toFixed(1)}%` : '/單位'}</div>
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap bg-[#fff7ed]/45 res-warm-cell">
                        ${r.incBTwd !== null
                          ? `<div class="font-bold text-[#0369a1]">${fmtMoneyYiUnsigned(r.incBTwd)}</div><div class="text-[10px] text-[#64748b]">${fmtUnit(r.incB)}/單位${isLiveMode && s.liveBSourceLabel ? ` (${escapeHtml(s.liveBSourceLabel)})` : ''}</div>`
                          : `<div class="text-[#64748b]">--</div><div class="text-[10px] text-[#64748b]">待補官網 B</div>`}
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap bg-[#fff7ed]/65 res-warm-hi">
                        ${r.incB !== null
                          ? `<div class="font-bold text-[#c2410c]">${fmtMoneyYiUnsigned(r.distTwd)}</div><div class="text-[10px] text-[#9a3412]">${fmtUnit(r.capA)}+${fmtUnit(r.incB)} = ${fmtUnit(r.distU)}</div>`
                          : `<div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(r.distTwd)}</div><div class="text-[10px] text-[#64748b]">僅 A ${fmtUnit(r.capA)}</div>`}
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap bg-[#fff7ed]/45 res-warm-cell">
                        ${r.capCTwd !== null
                          ? `<div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(r.capCTwd)}</div><div class="text-[10px] ${r.unr !== null && r.unr < 0 ? 'text-[#be123c] font-bold' : 'text-[#64748b]'}">C ${fmtUnit(r.capC)} · 未 ${fmtSignedUnit(r.unr)}${isLiveMode ? escapeHtml(s.liveCSourceLabel) : ''}</div>`
                          : `<div class="text-[#64748b]">--</div><div class="text-[10px] text-[#64748b]">待補官網 C</div>`}
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                        ${s.freqMeta.isNoDiv
                          ? `<div class="text-[#94a3b8]">—</div>`
                          : `<div class="font-bold text-[#c2410c]">${r.runNative.toFixed(1)} ${s.freqMeta.unit} <span class="text-[10px] text-[#4338ca] font-semibold">(約 ${r.runY.toFixed(2)} 年)</span></div>
                             <div class="text-[10px] text-[#64748b]">純已實現 ${r.runPure.toFixed(1)} ${s.freqMeta.unit}</div>
                             ${isLiveMode && s.isActiveEtf && s.liveUnrealized !== null && s.liveUnrealized > 0 && s.liveRunwayWithUnrealized !== null ? `<div class="text-[9.5px] font-semibold text-[#4338ca]">含未實現(C+B) 約 ${s.liveRunwayWithUnrealized.toFixed(1)} ${s.freqMeta.unit}</div>` : (isLiveMode && s.hasOptPremium && s.liveUnrealized !== null && s.liveUnrealized < 0 ? `<div class="text-[9.5px] font-semibold text-[#c2410c]">滾動權利金現金流</div>` : '')}`}
                      </td>
                    </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
          <div class="text-[11px] text-[#475569] flex flex-wrap items-center justify-between gap-2">
            <span>${isLiveMode
              ? '🟢 <strong>現況總覽：</strong>彙整各檔最底列保守現況（已先扣財報後資本利得並反映最新規模張數；B 與 C 採投信官網即時淨額，缺漏欄會誠實標註沿用期別）。'
              : '🔵 <strong>累計總帳：</strong>彙整各檔截至最新財報的歷期實賺、累計資本配出與財報水庫實存，方便橫向對照長期造血力。'}</span>
            <span>💡 跨月／季／半年／年配比對時，點「續航能力」欄頭會依<strong>換算年數</strong>統一排序。</span>
          </div>
        </div>`;
    }

    lastExportCtx = latest ? {
      code,
      name,
      latestPeriod: latest.period_id,
      liveDateStr,
      verdictPlainText,
      liveExampleText: liveExampleLine.replace(/<[^>]+>/g, ''),
      targetQ: liveTargetQ,
      isNoDiv,
      periodAdj,
      compareCount: hostInfo.targets.length,
      compareMode
    } : {
      code,
      name,
      latestPeriod: '',
      liveDateStr,
      verdictPlainText: '',
      liveExampleText: '',
      targetQ: liveTargetQ,
      periodAdj,
      compareCount: hostInfo.targets.length,
      compareMode
    };

    const compTableHtml = compTableExpanded ? `
      <div class="bg-[#f8fafc] rounded-md p-3 border border-[#dbe4ee] space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="font-bold text-[#1e293b]">📊 ${escapeHtml(code)} 歷次配息組成（54C 股利 / 收益平準金 / 76W 資本利得）</span>
          ${t12 ? `<span class="font-mono text-[11px] text-[#475569]">近 12 個月加權：54C <strong>${t12.p54c.toFixed(1)}%</strong> ｜ 資本利得 <strong>${t12.pCap.toFixed(1)}%</strong> ｜ 平準金 <strong>${t12.pEq.toFixed(1)}%</strong></span>` : ''}
        </div>
        ${compList.length > 0 ? `
          <div class="overflow-x-auto max-h-56 overflow-y-auto rounded border border-[#dbe4ee] bg-white">
            <table class="w-full text-left border-collapse text-[11px] font-mono">
              <thead class="bg-[#f1f5f9] text-[#475569] sticky top-0 border-b border-[#dbe4ee]">
                <tr>
                  <th class="py-1.5 px-2">除息日</th>
                  <th class="py-1.5 px-2">發放日</th>
                  <th class="py-1.5 px-2 text-right">除息前一日收盤</th>
                  <th class="py-1.5 px-2 text-right">配息金額</th>
                  <th class="py-1.5 px-2 text-right">54C 股利所得</th>
                  <th class="py-1.5 px-2 text-right">收益平準金</th>
                  <th class="py-1.5 px-2 text-right">已實現資本利得</th>
                  <th class="py-1.5 px-2">備註</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-[#e2e8f0]">
                ${[...compList].reverse().map(c => {
                  const meta = lookupDivEventMeta(code, c, target);
                  const payStr = meta.payDate ? escapeHtml(meta.payDate) : '—';
                  const preStr = meta.preExClose > 0 ? `${meta.preExClose.toFixed(2)}` : '—';
                  return `
                  <tr class="hover:bg-[#f8fafc]">
                    <td class="py-1 px-2">${escapeHtml(c.exDate)}</td>
                    <td class="py-1 px-2 text-[#64748b]">${payStr}</td>
                    <td class="py-1 px-2 text-right text-[#475569]">${preStr}</td>
                    <td class="py-1 px-2 text-right font-bold">${fmtDivUnit(c.amt)}</td>
                    <td class="py-1 px-2 text-right ${num(c.p54c) >= 50 ? 'text-[#be123c] font-bold' : ''}">${num(c.p54c).toFixed(2)}%</td>
                    <td class="py-1 px-2 text-right">${num(c.pEq).toFixed(2)}%</td>
                    <td class="py-1 px-2 text-right ${num(c.pCap) >= 50 ? 'text-[#15803d] font-bold' : ''}">
                      <div>${num(c.pCap).toFixed(2)}%</div>
                      ${num(c.optPremiumPct, 0) > 0 ? `<div class="text-[9.5px] font-bold text-[#ea580c]">含權利金 ${num(c.optPremiumPct).toFixed(1)}%</div>` : ''}
                    </td>
                    <td class="py-1 px-2 font-sans text-[#64748b]">${escapeHtml(c.note || '')}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>` : `<div class="text-xs text-[#64748b] py-2">目前 <code>etf_div_composition_db.json</code> 尚無 ${escapeHtml(code)} 的歷史配息組成資料；執行 GitHub Actions <code>DIV_COMP</code> 後將自動同步。</div>`}
      </div>` : '';

    const editorHtml = editorState.open ? buildEditorHtml(target, res) : '';

    if (mount.classList && mount.classList.contains('overflow-hidden')) {
      mount.classList.remove('overflow-hidden');
    }

    const hasMulti = hostInfo.targets.length > 1;
    const switcherOptions = hostInfo.targets.map((t, i) => {
      const lbl = getTargetShortLabel(t);
      return `<option value="${i}" ${i === hostInfo.index ? 'selected' : ''}>${escapeHtml(lbl)}</option>`;
    }).join('');
    const activeTargetLabel = getTargetShortLabel(target);
    const switcherHtml = hasMulti
      ? `<div class="res-switcher no-print" onclick="event.stopPropagation()" title="快速切換標的（亦可直接按鍵盤 ← / →，維持目前捲動高度）">
           <button type="button" class="res-sw-btn" onclick="Sys08Reservoir.stepTarget(-1)" title="上一檔標的 (←)">◀</button>
           <select class="res-sw-select" aria-label="切換標的" onchange="Sys08Reservoir.switchTarget(Number(this.value))">${switcherOptions}</select>
           <span class="res-sw-count">${hostInfo.index + 1}/${hostInfo.targets.length}</span>
           <button type="button" class="res-sw-btn" onclick="Sys08Reservoir.stepTarget(1)" title="下一檔標的 (→)">▶</button>
         </div>`
      : `<span class="px-2 py-0.5 rounded res-badge-code text-[11px] font-mono font-bold">${escapeHtml(activeTargetLabel)}</span>`;

    const tabBarHtml = `
      <div class="res-tab-bar no-print">
        <div class="res-tabs" role="tablist">
          <button type="button" onclick="Sys08Reservoir.setActiveTab('single')" class="res-tab-btn ${activeTab === 'single' ? 'is-active' : ''}">
            🏦 單標的水庫明細
          </button>
          <button type="button" onclick="Sys08Reservoir.setActiveTab('compare')" class="res-tab-btn ${activeTab === 'compare' ? 'is-active' : ''}">
            📊 全標的總覽比對 <span class="res-tab-count">${hostInfo.targets.length} 檔</span>
          </button>
        </div>
        <div class="py-1.5 text-[11px] text-[#64748b]">
          ${activeTab === 'single'
            ? `目前檢視：<strong class="text-[#0f172a]">${escapeHtml(code)} ${escapeHtml(name)}</strong>（${isNoDiv ? '累積型 · 不配息' : `${freqMeta.freqLabel}息 · 每年 ${freqMeta.freq} 次`}）`
            : `<span class="text-[#4338ca] font-bold">已自動彙整 SYS_08 上方全部 ${hostInfo.targets.length} 檔追蹤標的</span>`}
        </div>
      </div>`;

    mount.innerHTML = `
      <div class="res-pastel-header res-sticky-head px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none" onclick="Sys08Reservoir.toggleCollapse()">
        <div class="flex items-center gap-2 flex-wrap">
          <i class="fa-solid fa-vault text-[#c2410c]"></i>
          <span class="text-sm font-bold text-[#1e293b]">財報已實現資本利得水庫追蹤與配息組成</span>
          ${switcherHtml}
          ${headerSummaryBadge}
        </div>
        <div class="flex items-center gap-2 text-xs text-[#475569] font-semibold no-print">
          <span>${res.collapsed ? '展開水庫模組' : '收合水庫模組'}</span>
          <i class="fa-solid ${res.collapsed ? 'fa-chevron-down' : 'fa-chevron-up'}"></i>
        </div>
      </div>
      <div class="${bodyHidden} bg-[#ffffff]">
        ${tabBarHtml}
        <div class="p-4 space-y-3">
          ${activeTab === 'compare' ? comparePaneHtml : `
            ${kpiHtml}
            ${actionBarHtml}
            ${sourceInfoHtml}
            ${editorHtml}
            ${tableHtml}
            ${compTableHtml}
          `}
        </div>
      </div>`;

    if (activeTab === 'single' && editorState.open) {
      updateLiveAuditPreview();
    }
    const scrollWrap = mount.querySelector('#resMainTableScroll');
    if (scrollWrap) {
      scrollWrap.scrollTop = scrollWrap.scrollHeight;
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

    const statusToneClass = editorState.parseTone === 'warn'
      ? 'bg-amber-50 border border-amber-300 text-amber-900 p-2 rounded'
      : 'bg-emerald-50 border border-emerald-200 text-[#21613e] p-2 rounded';

    return `
      <div class="bg-[#f2eee8] rounded-lg p-4 border border-[#c86f32]/50 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#d3ccc0] pb-2">
          <div class="font-bold text-xs text-[#222e27] flex items-center gap-1.5">
            <i class="fa-solid fa-file-import text-[#c86f32]"></i>
            ${isEdit ? `編輯財報紀錄：${escapeHtml(r.period_id)}` : '新增／匯入半年期財報紀錄'}
          </div>
          <button type="button" onclick="Sys08Reservoir.closeEditor()" class="text-xs text-[#5e7568] hover:text-[#222e27]">✕ 關閉</button>
        </div>

        <!-- 方案 B 主路徑：AI 讀表標準 JSON 一鍵匯入 -->
        <div class="bg-white rounded-md p-3 border border-[#c86f32]/60 space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-bold text-[#222e27]">⚡ 推薦（15 秒萬能法）：AI 讀表 → 貼上標準 JSON 一鍵匯入</span>
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" onclick="Sys08Reservoir.copyAiPrompt()" class="px-2.5 py-1 rounded bg-[#eef4f0] hover:bg-[#dce8e0] text-[#21613e] border border-[#3b5245]/30 text-[11px] font-bold transition">📋 複製 AI 讀表指令</button>
              <button type="button" onclick="Sys08Reservoir.importJsonFromTextarea()" class="px-2.5 py-1 rounded bg-[#c86f32] hover:bg-[#a95a25] text-white text-[11px] font-bold transition">⚡ 匯入 JSON（單期／多期）</button>
            </div>
          </div>
          <div class="text-[11px] text-[#5e7568]">
            點「複製 AI 讀表指令」→ 把 MOPS 財報 PDF（或《淨資產價值變動表》截圖）丟給 Gemini → 把回傳的 JSON 貼在下方按「匯入 JSON」，支援單期預填、多期批次匯入，或直接貼入外部小工具產出的 JSON。
          </div>
          <textarea id="resJsonInput" rows="3" placeholder='貼上 AI 回傳的 JSON（例如 {"period_id":"2026H1", ...} 或多期陣列 [...]）...' class="w-full text-[11px] p-2 rounded border border-[#d3ccc0] bg-[#faf8f5] font-mono"></textarea>
          <div class="flex items-center justify-between pt-0.5">
            <button type="button" onclick="Sys08Reservoir.toggleFallbackTools()" class="text-[11px] text-[#5e7568] hover:text-[#c86f32] underline font-semibold">
              ${editorState.showFallback ? '▲ 收合進階備援（PDF 檔案／純文字解析）' : '▼ 展開進階備援（本地文字型 PDF 拖拉／純文字貼上）'}
            </button>
          </div>
        </div>

        ${editorState.showFallback ? `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div class="bg-white rounded-md p-3 border border-dashed border-[#3b5245]/50 flex flex-col justify-between gap-2"
               ondragover="event.preventDefault(); this.classList.add('bg-amber-50')"
               ondragleave="this.classList.remove('bg-amber-50')"
               ondrop="event.preventDefault(); this.classList.remove('bg-amber-50'); Sys08Reservoir.handlePdfDrop(event)">
            <div class="text-xs font-bold text-[#222e27]">備援 A：拖拉文字型 PDF 或匯入 .json 檔案</div>
            <div class="text-[11px] text-[#5e7568]">支援直接選取外部小工具產出的 <code>.json</code> 檔，或投信官網文字型 PDF。</div>
            <input type="file" id="resPdfFileInput" accept=".pdf,.json,application/pdf,application/json" onchange="Sys08Reservoir.handleUploadedFile(this.files[0])" class="text-[11px] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-bold file:bg-[#3b5245] file:text-white hover:file:bg-[#222e27] cursor-pointer">
          </div>
          <div class="bg-white rounded-md p-3 border border-[#d3ccc0] flex flex-col gap-1.5">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold text-[#222e27]">備援 B：貼上報表純文字解析</span>
              <button type="button" onclick="Sys08Reservoir.parsePastedText()" class="px-2 py-0.5 rounded bg-[#3b5245] text-white text-[10.5px] font-bold hover:bg-[#222e27]">解析文字</button>
            </div>
            <textarea id="resPasteText" rows="2" placeholder="貼上《淨資產價值變動表》文字..." class="w-full text-[11px] p-1.5 rounded border border-[#d3ccc0] bg-[#faf8f5] font-mono"></textarea>
          </div>
        </div>` : ''}

        <div id="resParseStatus" class="text-[11px] font-semibold ${statusToneClass} ${editorState.parseStatus ? '' : 'hidden'}">${escapeHtml(editorState.parseStatus)}</div>

        <!-- 基本欄位 -->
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
          ${f('par_value', '發行面額 (元)', r.par_value, '15 / 30', '0.01')}
          ${f('end_nav_unit', '期末每單位淨值', r.end_nav_unit, '29.66', '0.01')}
          ${f('end_units_lots', '期末流通張數 (留空反推)', r.end_units_lots, '選填', '1')}
          ${f('official_b_unit', '官網收益平準金 B', r.official_b_unit, '1.70', '0.01')}
        </div>

        <!-- 財報原文累計數 (新台幣元) -->
        <div class="pt-1">
          <div class="text-[11px] font-bold text-[#3b5245] mb-1.5">MOPS《淨資產價值變動表》原始累計金額（單位：新台幣「元」）</div>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            ${f('beg_nav_total', '期初／年初淨資產 (1/1)', r.beg_nav_total, '如 415273457664', '1')}
            ${f('raw_net_inv_inc', '累計淨投資利益／收益', r.raw_net_inv_inc, '獲利正/虧損負', '1')}
            ${f('raw_dist_total', '累計收益分配 (填正數)', r.raw_dist_total, '如 32422809828', '1')}
            ${f('raw_cap_acct_net', '累計資本帳戶淨變動', r.raw_cap_acct_net, '無小計會自動加總', '1')}
            ${f('end_nav_total', '期末／年底淨資產總額', r.end_nav_total, '如 535731529480', '1')}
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

  function setParseStatus(msg, tone = 'info') {
    editorState.parseStatus = msg;
    editorState.parseTone = tone;
    const st = document.getElementById('resParseStatus');
    if (!st) return;
    st.textContent = msg;
    st.className = 'text-[11px] font-semibold ' + (tone === 'warn'
      ? 'bg-amber-50 border border-amber-300 text-amber-900 p-2 rounded'
      : 'bg-emerald-50 border border-emerald-200 text-[#21613e] p-2 rounded');
    st.classList.remove('hidden');
  }

  function applyParsedFieldsToEditor(parsed, sourceLabel) {
    const setVal = (id, val) => {
      if (val === null || val === undefined || val === '') return;
      const el = document.getElementById(`resIn_${id}`);
      if (el) el.value = val;
    };
    setVal('period_id', parsed.period_id);
    setVal('report_type', parsed.report_type);
    setVal('par_value', parsed.par_value);
    setVal('beg_nav_total', parsed.beg_nav_total);
    setVal('raw_net_inv_inc', parsed.raw_net_inv_inc);
    setVal('raw_dist_total', parsed.raw_dist_total);
    setVal('raw_realized_gain', parsed.raw_realized_gain);
    setVal('raw_unrealized_chg', parsed.raw_unrealized_chg);
    setVal('raw_redemption', parsed.raw_redemption);
    setVal('raw_cap_acct_net', parsed.raw_cap_acct_net);
    setVal('end_nav_total', parsed.end_nav_total);
    setVal('end_nav_unit', parsed.end_nav_unit);
    setVal('end_units_lots', parsed.end_units_lots);
    setVal('official_b_unit', parsed.official_b_unit);
    if (parsed.qA_amt > 0) setVal('qA_amt', parsed.qA_amt);
    if (parsed.qA_cap_pct > 0) setVal('qA_cap_pct', parsed.qA_cap_pct);
    if (parsed.qB_amt > 0) setVal('qB_amt', parsed.qB_amt);
    if (parsed.qB_cap_pct > 0) setVal('qB_cap_pct', parsed.qB_cap_pct);

    if (parsed.period_id && !(parsed.qA_amt > 0 && parsed.qA_cap_pct > 0)) {
      autoFillCompForEditorPeriod();
    }
    updateLiveAuditPreview();

    const extraNote = parsed.capAcctAutoComputed ? '；此份財報無資本帳戶小計列，已自動加總還原' : '';
    const msg = `✅ ${sourceLabel}完成${parsed.foundCount ? `（擷取 ${parsed.foundCount}/6 核心科目）` : ''}${extraNote}。請確認下方綠燈後按「儲存」。`;
    setParseStatus(msg, 'info');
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
      set('qA_amt', sum.totAmt.toFixed(4).replace(/\.?0+$/, ''));
      set('qA_cap_pct', sum.capPct.toFixed(2));
      set('qB_amt', '0');
      set('qB_cap_pct', '0');
    }
  }

  const Sys08Reservoir = {
    BUILTIN_RESERVOIR_SEEDS,
    AI_EXTRACT_PROMPT,
    computeReservoirTimeline,
    parseFinancialReportText,
    parseImportedJsonPayload,
    getDivCompositionList,
    calcTrailing12m54c,
    render: renderTargetReservoirPanel,
    updateLiveAuditPreview,
    autoFillCompForEditorPeriod,

    async init() {
      await Promise.all([loadDivCompositionDb(false), loadSharedReservoirDb(false), loadScaleDb(false), loadNavHistoryDb(false), loadDivCalendarDb(false)]);
      syncAllTargetsWithSharedDb();
      renderTargetReservoirPanel();
    },

    switchTarget: switchHostTarget,
    stepTarget: stepHostTarget,

    toggleCollapse() {
      const target = getHostTarget();
      if (!target) return;
      const res = ensureTargetReservoir(target);
      res.collapsed = !res.collapsed;
      saveHostState();
      renderTargetReservoirPanel();
    },

    toggleSourceInfo() {
      sourceInfoExpanded = !sourceInfoExpanded;
      renderTargetReservoirPanel();
    },

    _rerenderSourcePreservingScroll(restoreSearchCaret = null) {
      const scrollEl = document.getElementById('resSourceProviderScroll');
      const savedScrollTop = scrollEl ? scrollEl.scrollTop : 0;
      const savedWinY = global.scrollY || global.pageYOffset || 0;
      renderTargetReservoirPanel();
      const newScrollEl = document.getElementById('resSourceProviderScroll');
      if (newScrollEl) newScrollEl.scrollTop = savedScrollTop;
      if (typeof global.scrollTo === 'function') global.scrollTo(global.scrollX || 0, savedWinY);
      if (restoreSearchCaret !== null) {
        const inp = document.getElementById('resSourceSearchInput');
        if (inp) {
          inp.focus();
          try { inp.setSelectionRange(restoreSearchCaret, restoreSearchCaret); } catch (_) {}
        }
      }
    },

    setSourceFilter(mode) {
      sourceFilterMode = mode || 'all';
      this._rerenderSourcePreservingScroll();
    },

    _patchSourceListOnly() {
      const scrollEl = document.getElementById('resSourceProviderScroll');
      if (!scrollEl || !lastSourceData || typeof global._sys08BuildSourceCardsData !== 'function') {
        this._rerenderSourcePreservingScroll();
        return;
      }
      const savedTop = scrollEl.scrollTop;
      const built = global._sys08BuildSourceCardsData(lastSourceData.includedList, lastSourceData.navInv);
      scrollEl.innerHTML = built.cardsHtml;
      scrollEl.scrollTop = savedTop;
    },

    setSourceComposing(flag, finalVal) {
      sourceSearchComposing = !!flag;
      if (!flag && finalVal !== undefined) {
        sourceSearchQuery = String(finalVal || '');
        this._patchSourceListOnly();
      }
    },

    watchOrJumpFromSource(rawCode) {
      const c = normCode(rawCode);
      if (!c) return;
      sourceInfoExpanded = false;
      activeTab = 'single';
      if (typeof global.sys08QuickWatchOrAddTarget === 'function') {
        global.sys08QuickWatchOrAddTarget(c);
      } else {
        renderReservoirPanel();
      }
    },

    setSourceSearch(val) {
      sourceSearchQuery = String(val || '');
      if (sourceSearchComposing) return;
      this._patchSourceListOnly();
    },

    toggleSourceProvider(name) {
      const key = String(name || '');
      sourceExpandedProviders[key] = !sourceExpandedProviders[key];
      this._rerenderSourcePreservingScroll();
    },

    setAllSourceProviders(open) {
      Object.keys(sourceExpandedProviders).forEach(k => { sourceExpandedProviders[k] = !!open; });
      const nodes = document.querySelectorAll('#targetReservoirPanel button[onclick*="toggleSourceProvider"]');
      nodes.forEach(btn => {
        const m = String(btn.getAttribute('onclick') || '').match(/toggleSourceProvider\('([^']+)'\)/);
        if (m && m[1]) sourceExpandedProviders[m[1].replace(/&#39;/g, "'")] = !!open;
      });
      this._rerenderSourcePreservingScroll();
    },

    evaluateMopsReminder,
    getAllIncludedEtfSummary,

    toggleCompTable() {
      compTableExpanded = !compTableExpanded;
      renderTargetReservoirPanel();
    },

    toggleFallbackTools() {
      editorState.showFallback = !editorState.showFallback;
      renderTargetReservoirPanel();
    },

    openEditor(idx) {
      editorState = { open: true, editIndex: idx, parseStatus: '', parseTone: 'info', showFallback: false };
      renderTargetReservoirPanel();
    },

    closeEditor() {
      editorState = { open: false, editIndex: -1, parseStatus: '', parseTone: 'info', showFallback: false };
      renderTargetReservoirPanel();
    },

    async copyAiPrompt() {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(AI_EXTRACT_PROMPT);
        } else {
          const tmp = document.createElement('textarea');
          tmp.value = AI_EXTRACT_PROMPT;
          document.body.appendChild(tmp);
          tmp.select();
          document.execCommand('copy');
          document.body.removeChild(tmp);
        }
        setParseStatus('✅ 已複製「AI 讀表指令」！請開啟 Gemini 上傳 MOPS 財報 PDF（或變動表截圖）並貼上指令，再把回傳的 JSON 貼回上方框框。', 'info');
      } catch (e) {
        setParseStatus('⚠️ 瀏覽器阻擋自動複製，請手動確認權限後重試。', 'warn');
      }
    },

    importJsonFromTextarea() {
      const ta = document.getElementById('resJsonInput');
      if (!ta || !ta.value.trim()) {
        setParseStatus('⚠️ 請先在上方貼上 AI 回傳的 JSON 內容。', 'warn');
        return;
      }
      this.importJsonString(ta.value);
    },

    importJsonString(rawJson) {
      const target = getHostTarget();
      if (!target) return;
      try {
        const records = parseImportedJsonPayload(rawJson, target.code);
        if (records.length === 1) {
          applyParsedFieldsToEditor(records[0], `JSON (${records[0].period_id}) 匯入`);
          return;
        }
        // 多期批次匯入
        const res = ensureTargetReservoir(target);
        res.userCleared = false;
        let okCount = 0;
        let warnCount = 0;
        records.forEach(rec => {
          const diff = rec.beg_nav_total + rec.raw_net_inv_inc - rec.raw_dist_total + rec.raw_cap_acct_net - rec.end_nav_total;
          if (Math.abs(diff) <= Math.max(1000, Math.abs(rec.end_nav_total) * 0.00001)) okCount++;
          else warnCount++;
          const dupIdx = res.records.findIndex(r => String(r.period_id).toUpperCase() === rec.period_id);
          if (dupIdx >= 0) res.records[dupIdx] = rec;
          else res.records.push(rec);
        });
        if (records[0] && records[0].par_value > 0) res.parValue = records[0].par_value;
        editorState = { open: false, editIndex: -1, parseStatus: '', parseTone: 'info', showFallback: false };
        saveHostState();
        renderTargetReservoirPanel();
        alert(`✅ 已批次匯入 ${records.length} 期財報（勾稽通過 ${okCount} 期${warnCount > 0 ? `、有誤差 ${warnCount} 期，請於列表檢查` : ''}）！`);
      } catch (err) {
        setParseStatus(`⚠️ JSON 解析失敗：${err && err.message ? err.message : err}`, 'warn');
      }
    },

    loadSeedForCurrentCode() {
      const target = getHostTarget();
      if (!target) return;
      const shared = getSharedReservoirPack(target.code);
      if (!shared) return;
      mergeSharedPackIntoTarget(target, shared);
      const res = ensureTargetReservoir(target);
      res.collapsed = false;
      saveHostState();
      renderTargetReservoirPanel();
    },

    loadSeed00919() {
      this.loadSeedForCurrentCode();
    },

    saveEditorRecord() {
      const target = getHostTarget();
      if (!target) return;
      const res = ensureTargetReservoir(target);
      const p = readEditorPayload();
      p.isManual = true;
      if (!p.period_id) {
        alert('請填寫期別代號（例如 2026H1 或 2026H2）');
        return;
      }
      res.parValue = p.par_value || 15.0;
      if (p.target_q_cap_dist > 0) {
        res.targetQCapDist = Math.round(p.target_q_cap_dist * 100) / 100;
        res.targetQUserSet = true;
      }
      res.userCleared = false;
      if (editorState.editIndex >= 0 && res.records[editorState.editIndex]) {
        res.records[editorState.editIndex] = p;
      } else {
        const dupIdx = res.records.findIndex(r => String(r.period_id).toUpperCase() === p.period_id);
        if (dupIdx >= 0) res.records[dupIdx] = p;
        else res.records.push(p);
      }
      editorState = { open: false, editIndex: -1, parseStatus: '', parseTone: 'info', showFallback: false };
      saveHostState();
      renderTargetReservoirPanel();
    },

    deleteRecord(idx) {
      const target = getHostTarget();
      if (!target) return;
      const res = ensureTargetReservoir(target);
      if (!confirm('確定刪除此期財報水庫紀錄？')) return;
      res.records.splice(idx, 1);
      if (res.records.length === 0) res.userCleared = true;
      saveHostState();
      renderTargetReservoirPanel();
    },

    async handleUploadedFile(file) {
      if (!file) return;
      if (/\.json$/i.test(file.name)) {
        const txt = await file.text();
        this.importJsonString(txt);
        return;
      }
      await this.handlePdfFile(file);
    },

    async handlePdfFile(file) {
      if (!file) return;
      setParseStatus(`⏳ 正在本地解析 PDF：${file.name}...`, 'info');
      try {
        const { text, numPages } = await extractPdfText(file);
        if (!text || text.trim().length < 30) {
          setParseStatus(
            `⚠️ 「${file.name}」（共 ${numPages} 頁）為掃描圖片 PDF（無文字層）。建議點上方「📋 複製 AI 讀表指令」搭配此 PDF 丟給 Gemini，15 秒貼回 JSON 最準！`,
            'warn'
          );
          return;
        }
        const parsed = parseFinancialReportText(text);
        applyParsedFieldsToEditor(parsed, `PDF (${file.name}) 解析`);
      } catch (err) {
        setParseStatus(`⚠️ PDF 解析失敗：${err && err.message ? err.message : err}（請改用上方 AI 讀表 JSON 匯入）`, 'warn');
      }
    },

    handlePdfDrop(evt) {
      const files = evt && evt.dataTransfer && evt.dataTransfer.files;
      if (files && files.length > 0) this.handleUploadedFile(files[0]);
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

    setTargetQDist(rawVal) {
      const val = Number(rawVal);
      if (!Number.isFinite(val) || val <= 0) return;
      const target = getHostTarget();
      if (!target) return;
      const res = ensureTargetReservoir(target);
      const rounded = Math.round(val * 100) / 100;
      res.targetQCapDist = rounded;
      res.targetQUserSet = true;
      if (Array.isArray(res.records)) {
        res.records.forEach(r => { if (r) r.target_q_cap_dist = rounded; });
      }
      saveHostState();
      renderTargetReservoirPanel();
    },

    resetTargetQDist() {
      const target = getHostTarget();
      if (!target) return;
      const res = ensureTargetReservoir(target);
      const shared = getSharedReservoirPack(target.code);
      const defVal = Math.round(num(shared && shared.targetQCapDist, 0.60) * 100) / 100;
      res.targetQCapDist = defVal;
      res.targetQUserSet = false;
      if (Array.isArray(res.records)) {
        res.records.forEach(r => { if (r) r.target_q_cap_dist = defVal; });
      }
      saveHostState();
      renderTargetReservoirPanel();
    },

    applyImpliedCapRatio(basis = 'A') {
      const target = getHostTarget();
      if (!target) return;
      const res = ensureTargetReservoir(target);
      let fallbackLatestC = null, fallbackLatestB = null;
      if (Array.isArray(target.years)) {
        for (let yi = target.years.length - 1; yi >= 0; yi--) {
          const yObj = target.years[yi];
          if (num(yObj && yObj.capitalGainSmoothing, 0) > 0) {
            fallbackLatestC = num(yObj.capitalGainSmoothing, 0);
            fallbackLatestB = num(yObj.incomeSmoothing, 0);
            break;
          }
        }
      }
      const periodBufMap = buildSys08PeriodBufferMap(target);
      const timeline = computeReservoirTimeline(res.records, { code: normCode(target.code), parValue: res.parValue, targetQCapDist: res.targetQCapDist, fallbackLatestC, fallbackLatestB, periodBufMap });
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
    },
    openManualNavComp() {
      const target = getHostTarget();
      if (!target || !global.EtfNavCompPlugin) return;
      const code = normCode(target.code);
      const curSnap = getLatestSys08LiveSnapshot(target);
      global.EtfNavCompPlugin.openManualModal(code, curSnap || {}, () => {
        renderTargetReservoirPanel();
      });
    },
    async refreshNavCompDb() {
      if (!global.EtfNavCompPlugin) return;
      await global.EtfNavCompPlugin.load(true);
      renderTargetReservoirPanel();
    },

    toggleLiveNote() {
      liveNoteExpanded = !liveNoteExpanded;
      renderTargetReservoirPanel();
    },

    setActiveTab(tab) {
      activeTab = (tab === 'compare') ? 'compare' : 'single';
      renderTargetReservoirPanel();
    },

    setCompareMode(mode) {
      compareMode = (mode === 'total') ? 'total' : 'live';
      renderTargetReservoirPanel();
    },

    setCompareSort(key) {
      if (compareSort.key === key) {
        compareSort.dir = -compareSort.dir;
      } else {
        compareSort = { key, dir: -1 };
      }
      renderTargetReservoirPanel();
    },

    jumpToTargetFromCompare(idx) {
      activeTab = 'single';
      switchHostTarget(idx);
    },

    _buildCleanCompareExportFragment() {
      const tbl = document.getElementById('resCompareTable');
      if (!tbl || !lastExportCtx) return null;
      const clone = tbl.cloneNode(true);
      clone.removeAttribute('id');
      const isLive = compareMode === 'live';
      const title = `全標的財報水庫總覽比對（${isLive ? '現況總覽' : '累計總帳'}・共 ${lastExportCtx.compareCount || 0} 檔）`;
      const subtitle = `對照基準日 ${lastExportCtx.liveDateStr || ''} ｜ 模式：${isLive ? '保守現況（先扣財報後資本配出）' : '最新財報累計總帳'}`;
      const noteHtml = `
        <div style="margin-top:12px;padding:10px 12px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:6px;font-size:11px;line-height:1.55;color:#334155;">
          <div style="font-weight:700;color:#0c4a6e;margin-bottom:4px;">❗ 總覽比對口徑說明</div>
          <div>1. <strong>現況總覽：</strong>各檔以最新一期財報實存先扣除財報截止日後已配名目資本利得，並依最新規模與淨值換算張數與稀釋後水位；B 與 C 採投信官網即時淨額（缺漏欄標註沿用期別）。</div>
          <div>2. <strong>跨頻率續航對照：</strong>每檔皆依各自配息屬性（月／季／半年／年）計算原生續航期數，並同步換算為「約 X.XX 年」供橫向比對。</div>
        </div>`;
      return { clone, title, subtitle, verdict: '', noteHtml, ctx: lastExportCtx, isLive };
    },

    exportComparePrintOrPdf() {
      const frag = this._buildCleanCompareExportFragment();
      if (!frag) {
        alert('目前尚無可列印的總覽比對表。');
        return;
      }
      const win = window.open('', '_blank', 'width=1360,height=860');
      if (!win) {
        alert('瀏覽器封鎖了彈出視窗，請允許本站彈出視窗後再點「列印總表 / PDF」。');
        return;
      }
      const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(frag.title)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; padding: 14px; font-family: "Microsoft JhengHei", "Noto Sans TC", system-ui, sans-serif; color: #1e293b; background: #ffffff; }
    .exp-head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #cbd5e1; padding-bottom: 8px; margin-bottom: 10px; }
    .exp-title { font-size: 16px; font-weight: 800; color: #0f172a; }
    .exp-sub { font-size: 11px; color: #475569; font-family: ui-monospace, Consolas, monospace; }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
    th, td { border: 1px solid #dbe4ee; padding: 5px 6px; vertical-align: middle; }
    th { background: #f1f5f9; color: #334155; font-weight: 700; text-align: right; }
    th:first-child, td:first-child { text-align: left; }
    th:nth-child(2), td:nth-child(2) { text-align: center; }
    td { text-align: right; font-family: ui-monospace, Consolas, monospace; }
    td:first-child, td:nth-child(2) { font-family: inherit; }
  </style>
</head>
<body>
  <div class="exp-head">
    <div class="exp-title">${escapeHtml(frag.title)}</div>
    <div class="exp-sub">${escapeHtml(frag.subtitle)}</div>
  </div>
  ${frag.clone.outerHTML}
  ${frag.noteHtml}
  <script>window.onload = function() { setTimeout(function() { window.print(); }, 250); };<\/script>
</body>
</html>`;
      win.document.open();
      win.document.write(html);
      win.document.close();
    },

    async exportComparePng() {
      const frag = this._buildCleanCompareExportFragment();
      if (!frag) {
        alert('目前尚無可匯出的總覽比對表。');
        return;
      }
      let offscreen = null;
      try {
        const h2c = await loadHtml2Canvas();
        offscreen = document.createElement('div');
        offscreen.style.cssText = 'position:fixed;left:-99999px;top:0;width:1380px;background:#ffffff;padding:20px 22px;font-family:"Microsoft JhengHei","Noto Sans TC",system-ui,sans-serif;color:#1e293b;z-index:-1;';
        offscreen.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:baseline;border-bottom:2px solid #cbd5e1;padding-bottom:8px;margin-bottom:10px;">
            <div style="font-size:18px;font-weight:800;color:#0f172a;">${escapeHtml(frag.title)}</div>
            <div style="font-size:12px;color:#475569;font-family:ui-monospace,Consolas,monospace;">${escapeHtml(frag.subtitle)}</div>
          </div>
          <div class="res-exp-tbl-wrap"></div>
          ${frag.noteHtml}
        `;
        const wrap = offscreen.querySelector('.res-exp-tbl-wrap');
        frag.clone.style.cssText = 'width:100%;border-collapse:collapse;font-size:11.5px;border:1px solid #dbe4ee;';
        frag.clone.querySelectorAll('th, td').forEach(cell => {
          cell.style.position = 'static';
          cell.style.borderBottom = '1px solid #dbe4ee';
        });
        wrap.appendChild(frag.clone);
        document.body.appendChild(offscreen);

        const canvas = await h2c(offscreen, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
        const link = document.createElement('a');
        link.download = `全標的_水庫總覽_${frag.isLive ? '現況' : '累計總帳'}_${frag.ctx.liveDateStr || 'export'}.png`;
        link.href = canvas.toDataURL('image/png');
        document.body.appendChild(link);
        link.click();
        link.remove();
      } catch (err) {
        alert(`⚠️ PNG 匯出失敗：${err && err.message ? err.message : err}（若為離線環境，可改用「列印總表 / PDF」功能）`);
      } finally {
        if (offscreen && offscreen.parentNode) offscreen.parentNode.removeChild(offscreen);
      }
    },

    _buildCleanExportFragment() {
      const tbl = document.getElementById('resMainTable');
      if (!tbl || !lastExportCtx) return null;
      const clone = tbl.cloneNode(true);
      clone.removeAttribute('id');
      clone.querySelectorAll('.res-col-action, .no-print').forEach(el => el.remove());
      const ctx = lastExportCtx;
      const title = `${ctx.code}${ctx.name ? ' ' + ctx.name : ''} 財報已實現資本利得水庫報表`;
      const subtitle = `財報至 ${ctx.latestPeriod} ｜ 對照現況日 ${ctx.liveDateStr} ｜ ${ctx.isNoDiv ? '累積型不配息' : `${ctx.periodAdj || '每期'}目標配息 ${fmtDivUnit(Number(ctx.targetQ || 0))}`}`;
      const noteHtml = `
        <div style="margin-top:12px;padding:10px 12px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:6px;font-size:11px;line-height:1.55;color:#334155;">
          <div style="font-weight:700;color:#0c4a6e;margin-bottom:4px;">❗ 最底列「ETF 現況」扣息與稀釋口徑說明（適用所有標的）</div>
          <div>1. <strong>已實現資本利得水庫（保守先扣制）：</strong>以最新一期財報實存為基準，先扣除「財報截止日後已除息」之名目資本利得總額（名目資本利得 × 最新發行單位數），得出保守下限；當規模擴張、總張數增加時，每單位水位自然隨之稀釋，待下期財報公告後再補進新實現損益。</div>
          <div>2. <strong>現金股利 (B) 與官方 C：</strong>直接採用投信官網最新即時淨額（已自動扣除除息並計入新股息，不重複扣款）；未實現以「官方 C − 現況每單位已實現」反推。</div>
          ${ctx.liveExampleText ? `<div style="margin-top:4px;color:#0f172a;">💡 ${escapeHtml(ctx.liveExampleText)}</div>` : ''}
        </div>`;
      return { clone, title, subtitle, verdict: ctx.verdictPlainText || '', noteHtml, ctx };
    },

    exportPrintOrPdf() {
      const frag = this._buildCleanExportFragment();
      if (!frag) {
        alert('目前尚無可列印的水庫報表資料。');
        return;
      }
      const win = window.open('', '_blank', 'width=1320,height=860');
      if (!win) {
        alert('瀏覽器封鎖了彈出視窗，請允許本站彈出視窗後再點「列印 / PDF」。');
        return;
      }
      const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(frag.title)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; padding: 14px; font-family: "Microsoft JhengHei", "Noto Sans TC", system-ui, sans-serif; color: #1e293b; background: #ffffff; }
    .exp-head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #cbd5e1; padding-bottom: 8px; margin-bottom: 8px; }
    .exp-title { font-size: 16px; font-weight: 800; color: #0f172a; }
    .exp-sub { font-size: 11px; color: #475569; font-family: ui-monospace, Consolas, monospace; }
    .exp-verdict { background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; padding: 7px 10px; font-size: 11px; color: #1e3a2f; margin-bottom: 10px; line-height: 1.5; }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
    th, td { border: 1px solid #dbe4ee; padding: 5px 6px; vertical-align: middle; }
    th { background: #f1f5f9; color: #334155; font-weight: 700; text-align: right; }
    th:first-child, td:first-child { text-align: left; }
    th:nth-child(2), td:nth-child(2) { text-align: center; }
    td { text-align: right; font-family: ui-monospace, Consolas, monospace; }
    td:first-child, td:nth-child(2) { font-family: inherit; }
    tr.res-row-total td { background: #eef4f8 !important; border-top: 2px solid #93c5fd !important; font-weight: 700; }
    tr.res-row-total td.res-warm-cell { background: #fdebd0 !important; }
    tr.res-row-total td.res-warm-hi { background: #fed7aa !important; }
    tr.res-row-live td { background: #eaf5ef !important; border-top: 2px solid #6ee7b7 !important; color: #14532d !important; font-weight: 700; }
    tr.res-row-live td.res-warm-cell { background: #fef3c7 !important; }
    tr.res-row-live td.res-warm-hi { background: #fde68a !important; }
    .text-\[10px\], .text-\[9\.5px\] { font-size: 9px; color: #64748b; font-weight: 400; }
    .font-bold { font-weight: 700; }
  </style>
</head>
<body>
  <div class="exp-head">
    <div class="exp-title">${escapeHtml(frag.title)}</div>
    <div class="exp-sub">${escapeHtml(frag.subtitle)}</div>
  </div>
  ${frag.verdict ? `<div class="exp-verdict">🎯 <strong>體檢摘要：</strong>${escapeHtml(frag.verdict)}</div>` : ''}
  ${frag.clone.outerHTML}
  ${frag.noteHtml}
  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 250);
    };
  <\/script>
</body>
</html>`;
      win.document.open();
      win.document.write(html);
      win.document.close();
    },

    async exportPng() {
      const frag = this._buildCleanExportFragment();
      if (!frag) {
        alert('目前尚無可匯出的水庫報表資料。');
        return;
      }
      let offscreen = null;
      try {
        const h2c = await loadHtml2Canvas();
        offscreen = document.createElement('div');
        offscreen.style.cssText = 'position:fixed;left:-99999px;top:0;width:1360px;background:#ffffff;padding:20px 22px;font-family:"Microsoft JhengHei","Noto Sans TC",system-ui,sans-serif;color:#1e293b;z-index:-1;';
        offscreen.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:baseline;border-bottom:2px solid #cbd5e1;padding-bottom:8px;margin-bottom:10px;">
            <div style="font-size:18px;font-weight:800;color:#0f172a;">${escapeHtml(frag.title)}</div>
            <div style="font-size:12px;color:#475569;font-family:ui-monospace,Consolas,monospace;">${escapeHtml(frag.subtitle)}</div>
          </div>
          ${frag.verdict ? `<div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;padding:8px 12px;font-size:12px;color:#1e3a2f;margin-bottom:10px;line-height:1.5;">🎯 <strong>體檢摘要：</strong>${escapeHtml(frag.verdict)}</div>` : ''}
          <div class="res-exp-tbl-wrap"></div>
          ${frag.noteHtml}
        `;
        const wrap = offscreen.querySelector('.res-exp-tbl-wrap');
        frag.clone.style.cssText = 'width:100%;border-collapse:collapse;font-size:11.5px;border:1px solid #dbe4ee;';
        frag.clone.querySelectorAll('th, td').forEach(cell => {
          cell.style.position = 'static';
          cell.style.borderBottom = '1px solid #dbe4ee';
        });
        const tfoot = frag.clone.querySelector('tfoot');
        if (tfoot) tfoot.style.position = 'static';
        wrap.appendChild(frag.clone);
        document.body.appendChild(offscreen);

        const canvas = await h2c(offscreen, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
        const link = document.createElement('a');
        link.download = `${frag.ctx.code}_水庫報表_${frag.ctx.liveDateStr || 'export'}.png`;
        link.href = canvas.toDataURL('image/png');
        document.body.appendChild(link);
        link.click();
        link.remove();
      } catch (err) {
        alert(`⚠️ PNG 匯出失敗：${err && err.message ? err.message : err}（若為離線環境，可改用「列印 / PDF」功能）`);
      } finally {
        if (offscreen && offscreen.parentNode) offscreen.parentNode.removeChild(offscreen);
      }
    },

    getRunwayBasisMode() {
      return runwayBasisMode;
    },

    setRunwayBasisMode(mode) {
      const m = (mode === 'latest' || mode === 'avg1y') ? mode : 'custom';
      runwayBasisMode = m;
      try { if (typeof localStorage !== 'undefined') localStorage.setItem('sys08_runway_basis_mode', m); } catch (_) {}
      try { renderTargetReservoirPanel(); } catch (_) {}
      try { if (typeof global !== 'undefined' && typeof global.onSys08CatalogDataUpdated === 'function') global.onSys08CatalogDataUpdated(); } catch (_) {}
      return m;
    },

    async ensureCatalogLoaded() {
      const navPlugin = (typeof global !== 'undefined' && global.EtfNavCompPlugin) ? global.EtfNavCompPlugin : null;
      await Promise.all([
        loadDivCompositionDb(false),
        loadSharedReservoirDb(false),
        loadScaleDb(false),
        loadNavHistoryDb(false),
        (navPlugin && typeof navPlugin.load === 'function') ? navPlugin.load().catch(() => null) : Promise.resolve(null)
      ]);
      syncAllTargetsWithSharedDb();
      const data = this.getQualifiedCatalog();
      if (typeof global !== 'undefined' && typeof global.onSys08CatalogDataUpdated === 'function') {
        try { global.onSys08CatalogDataUpdated(); } catch (_) {}
      }
      return data;
    },

    getQualifiedCatalog() {
      const navPlugin = (typeof global !== 'undefined' && global.EtfNavCompPlugin) ? global.EtfNavCompPlugin : null;
      const navInv = (navPlugin && typeof navPlugin.getInventory === 'function') ? navPlugin.getInventory() : null;
      const includedList = getAllIncludedEtfSummary();
      const rawNavCompItems = (typeof global !== 'undefined' && global.__SYS08_NAV_COMP_DB && global.__SYS08_NAV_COMP_DB.items)
        ? global.__SYS08_NAV_COMP_DB.items : {};
      const hostInfo = getHostTargetsInfo();
      const hostTargetMap = {};
      (hostInfo.targets || []).forEach(t => {
        const c = normCode(t && t.code);
        if (c) hostTargetMap[c] = t;
      });

      const inferProv = (code, name, navProv) => {
        if (navProv && String(navProv).trim()) return String(navProv).trim();
        const s = String(name || '').replace(/^主動/, '').trim();
        const rules = [
          ['元大', '元大投信'], ['富邦', '富邦投信'], ['國泰', '國泰投信'],
          ['群益', '群益投信'], ['凱基', '凱基投信'], ['復華', '復華投信'],
          ['統一', '統一投信'], ['中國信託', '中國信託投信'], ['中信', '中國信託投信'],
          ['台新', '台新投信（含原新光）'], ['新光', '台新投信（含原新光）'],
          ['大華', '大華銀投信'], ['永豐', '永豐投信'], ['野村', '野村投信'],
          ['聯邦', '聯邦投信'], ['玉山', '玉山投信（原保德信）'], ['保德信', '玉山投信（原保德信）'],
          ['兆豐', '兆豐投信'], ['第一金', '第一金投信'], ['富蘭克林華美', '富蘭克林華美投信'],
          ['FT', '富蘭克林華美投信'], ['合庫', '合庫投信'], ['安聯', '安聯投信'],
          ['貝萊德', '貝萊德投信'], ['摩根', '摩根投信']
        ];
        for (const [kw, label] of rules) {
          if (s.includes(kw)) return label;
        }
        return '其他投信';
      };

      const classifyType = (code, name) => {
        const c = String(code || '').toUpperCase();
        const n = String(name || '');
        if (c.endsWith('A')) return { key: 'active', label: '主動式 (A)' };
        if (c.endsWith('D') || c.endsWith('B')) return { key: 'bond', label: '債券型 (B/D)' };
        if (c.endsWith('T') || c.endsWith('L') || c.endsWith('R') || c.endsWith('U')) {
          return { key: 'other', label: '平衡／槓反' };
        }
        if (/高息|高股息|高填息|優息|息收|股利精選|低波高息|高息低波|永續高息/.test(n)) {
          return { key: 'high_div', label: '高股息股票' };
        }
        if (/債|美債|公司債|投等債|非投等|金融債|公債/.test(n)) {
          return { key: 'bond', label: '債券型 (B/D)' };
        }
        return { key: 'equity', label: '市值／主題／海外' };
      };

      const merged = {};
      (includedList || []).forEach(it => {
        const c = normCode(it.code);
        if (!c || isDelistedCode(c)) return;
        merged[c] = {
          code: c, name: it.name || '', hasReport: true,
          firstPeriod: it.firstPeriod || '', lastPeriod: it.lastPeriod || '', reportCount: it.count || 0,
          hasNav: false, providerName: '', faceVal: null, navVal: null,
          incomeBuf: null, capBuf: null, navDate: '', isManual: false
        };
      });
      ((navInv && navInv.items) || []).forEach(it => {
        const c = normCode(it.code);
        if (!c || isDelistedCode(c)) return;
        if (!merged[c]) {
          merged[c] = {
            code: c, name: it.name || '', hasReport: false,
            firstPeriod: '', lastPeriod: '', reportCount: 0,
            hasNav: true, providerName: it.providerName || '',
            faceVal: (it.face !== null && it.face !== undefined && Number.isFinite(Number(it.face))) ? Number(it.face) : null,
            navVal: (it.nav !== null && it.nav !== undefined && Number.isFinite(Number(it.nav))) ? Number(it.nav) : null,
            incomeBuf: (it.incomeBuf !== null && it.incomeBuf !== undefined && Number.isFinite(Number(it.incomeBuf))) ? Number(it.incomeBuf) : null,
            capBuf: (it.capBuf !== null && it.capBuf !== undefined && Number.isFinite(Number(it.capBuf))) ? Number(it.capBuf) : null,
            navDate: it.date || '', isManual: !!it.isManual
          };
        } else {
          merged[c].hasNav = true;
          if (!merged[c].name && it.name) merged[c].name = it.name;
          merged[c].providerName = it.providerName || merged[c].providerName;
          if (it.face !== null && it.face !== undefined && Number.isFinite(Number(it.face))) merged[c].faceVal = Number(it.face);
          if (it.nav !== null && it.nav !== undefined && Number.isFinite(Number(it.nav))) merged[c].navVal = Number(it.nav);
          if (it.incomeBuf !== null && it.incomeBuf !== undefined && Number.isFinite(Number(it.incomeBuf))) merged[c].incomeBuf = Number(it.incomeBuf);
          if (it.capBuf !== null && it.capBuf !== undefined && Number.isFinite(Number(it.capBuf))) merged[c].capBuf = Number(it.capBuf);
          merged[c].navDate = it.date || merged[c].navDate;
          merged[c].isManual = !!it.isManual;
        }
      });

      const items = Object.values(merged).map(it => {
        const scCat = (scaleDb && scaleDb.catalog && scaleDb.catalog[it.code]) ? scaleDb.catalog[it.code] : null;
        if ((!it.name || it.name === it.code) && scCat && scCat.name) it.name = scCat.name;
        const rawNc = rawNavCompItems[it.code] || null;
        const sp = getSharedReservoirPack(it.code);
        const nh = getLatestNavHistorySnapshot(it.code);
        const scSnap = getLatestScaleSnapshot(it.code);

        const fm = getTargetFreqMeta(hostTargetMap[it.code] || null, it.code);
        it.isNoDiv = !!(fm && fm.isNoDiv);
        it.isActiveEtf = isActiveEtfCode(it.code);
        it.hasOptPremium = hasOptionPremiumStrategy(it.code);

        // 全投信 3 層平準金防呆：先驗證外掛淨值組成是否異常，異常則清掉改由真實淨值庫補回
        const safeNavComp = sanitizeNavCompSnap(it.code, {
          nav: it.navVal !== null ? it.navVal : (rawNc ? rawNc.nav : null),
          face: it.faceVal !== null ? it.faceVal : (rawNc ? rawNc.face : null),
          incomeBuf: it.incomeBuf !== null ? it.incomeBuf : (rawNc ? rawNc.incomeBuf : null),
          capBuf: it.capBuf !== null ? it.capBuf : (rawNc ? rawNc.capBuf : null),
          isManual: !!it.isManual
        }, nh, it.isNoDiv);
        if (!safeNavComp) {
          it.navVal = null;
          it.faceVal = null;
          it.incomeBuf = null;
          it.capBuf = null;
        } else {
          it.incomeBuf = (safeNavComp.incomeBuf !== null && safeNavComp.incomeBuf !== undefined && Number.isFinite(Number(safeNavComp.incomeBuf)))
            ? Number(safeNavComp.incomeBuf) : null;
          it.capBuf = (safeNavComp.capBuf !== null && safeNavComp.capBuf !== undefined && Number.isFinite(Number(safeNavComp.capBuf)))
            ? Number(safeNavComp.capBuf) : null;
        }

        let navV = (it.navVal !== null && it.navVal > 0) ? it.navVal : null;
        if (navV === null && nh && Number(nh.nav) > 0) navV = Number(nh.nav);
        if (navV === null && sp && Array.isArray(sp.records) && sp.records.length > 0) {
          const lastRec = sp.records[sp.records.length - 1];
          if (lastRec && Number(lastRec.end_nav_unit) > 0) navV = Number(lastRec.end_nav_unit);
        }
        it.navVal = navV;

        let faceV = (it.faceVal !== null && it.faceVal > 0) ? it.faceVal : null;
        if (faceV === null && safeNavComp && Number(safeNavComp.face) > 0) faceV = Number(safeNavComp.face);
        if (faceV === null && sp && Number(sp.parValue) > 0) faceV = Number(sp.parValue);
        if (faceV === null && navV !== null && it.incomeBuf !== null && it.capBuf !== null) {
          const calcFace = Math.round((navV - it.incomeBuf - it.capBuf) * 100) / 100;
          if (calcFace > 0) faceV = calcFace;
        }
        it.faceVal = faceV;
        if (!it.navDate && nh && nh.date) it.navDate = nh.date;

        it.scaleYi = (scSnap && scSnap.scaleYi > 0) ? scSnap.scaleYi : null;
        it.providerName = inferProv(it.code, it.name, it.providerName);
        it.statusKey = (it.hasReport && it.hasNav) ? 'both' : (it.hasReport ? 'report_only' : 'nav_only');

        const typeInfo = classifyType(it.code, it.name);
        it.etfTypeKey = typeInfo.key;
        it.etfTypeLabel = typeInfo.label;
        it.freqLabel = (fm && fm.freqLabel) ? fm.freqLabel : '季配';
        it.unitLabel = (fm && (fm.unit || fm.unitLabel)) ? (fm.unit || fm.unitLabel) : '季';
        it.freqPerYear = (fm && fm.freq) ? fm.freq : 4;
        it.freqKey = it.isNoDiv ? 'nodiv'
          : (it.freqLabel === '月配' ? 'monthly'
          : (it.freqLabel === '雙月配' ? 'bimonthly'
          : (it.freqLabel === '半年配' ? 'semiannual'
          : (it.freqLabel === '年配' ? 'annual' : 'quarterly'))));

        // 完整水庫引擎試算（與單標的水庫明細 100% 同源口徑）
        if (it.hasReport) {
          const targetObj = hostTargetMap[it.code] || { code: it.code, name: it.name, years: [], _ephemeral: true };
          const s = computeTargetSnapshot(targetObj, navPlugin);
          const latest = s.latest;
          const lUnits = latest ? (latest.endLots * 1000) : 0;
          const runwayY = (!it.isNoDiv && it.freqPerYear > 0 && s.primaryRunway !== null) ? (s.primaryRunway / it.freqPerYear) : null;
          const grade = (!it.isNoDiv && latest) ? getReservoirGrade(runwayY || 0, s.liveTotalDist) : null;

          it.grade = grade;
          it.waterLevelGroup = it.isNoDiv ? 'nodiv'
            : (!grade ? 'nav_only' : (grade.tier >= 4 ? 'ok' : (grade.tier === 3 ? 'mid' : 'low')));
          it.liveLocked = !!s.liveLocked;

          it.live = {
            dateStr: s.liveDateStr || it.navDate || '--',
            shortDate: s.liveShortDate || (it.navDate ? it.navDate.slice(5) : '--'),
            scaleTwd: s.liveScaleTwd || 0,
            navUnit: s.liveNavUnit || navV || 0,
            hasLiveScale: !!s.hasLiveScale,
            postDistCapTwd: s.postDistCapTwd || 0,
            postDistCapUnit: s.postDistCapUnit || 0,
            postDistCapRatio: (s.postDist && s.postDist.capRatio) ? s.postDist.capRatio : 0,
            lots: s.liveLots || 0,
            dilutionRatio: s.liveDilutionRatio || 0,
            endRealizedTwd: s.liveEndRealizedTwd || 0,
            distCapATwd: s.liveDistCapATwd || 0,
            distCapAUnit: s.liveDistCapA || 0,
            impliedCapRatio: s.liveImpliedCapRatio,
            incBTwd: s.liveBTwd,
            incBUnit: s.liveB,
            incBSourceLabel: s.liveBSourceLabel || '',
            totalDistTwd: s.liveB !== null ? (s.liveTotalDistTwd || 0) : (s.liveDistCapATwd || 0),
            totalDistUnit: s.liveB !== null ? (s.liveTotalDist || 0) : (s.liveDistCapA || 0),
            officialCTwd: s.liveCTwd,
            officialCUnit: s.liveC,
            unrealizedUnit: s.liveUnrealized,
            targetQ: s.liveTargetQ || 0,
            targetQSourceLabel: s.targetQSourceLabel || '預設',
            runwayPrimary: it.isNoDiv ? null : s.primaryRunway,
            runwayPure: it.isNoDiv ? null : s.livePureRunway,
            runwayYears: runwayY,
            runwayWithUnrealized: it.isNoDiv ? null : s.liveRunwayWithUnrealized
          };

          it.report = latest ? {
            periodId: latest.period_id || it.lastPeriod || '--',
            scaleTwd: latest.endNavTotal || 0,
            navUnit: latest.endNavUnit || 0,
            totalRealizedTwd: s.totalRealizedTwd || 0,
            totalDistCapTwd: s.totalDistCapTwd || 0,
            lots: latest.endLots || 0,
            endRealizedTwd: latest.endRealizedTwd || 0,
            distCapATwd: latest.distributableCapA * lUnits,
            distCapAUnit: latest.distributableCapA,
            incBTwd: latest.officialB !== null ? (latest.officialB * lUnits) : null,
            incBUnit: latest.officialB,
            totalDistTwd: latest.totalDistributableUnit !== null ? (latest.totalDistributableUnit * lUnits) : (latest.distributableCapA * lUnits),
            totalDistUnit: latest.totalDistributableUnit !== null ? latest.totalDistributableUnit : latest.distributableCapA,
            officialCTwd: latest.officialC !== null ? (latest.officialC * lUnits) : null,
            officialCUnit: latest.officialC,
            unrealizedUnit: latest.estUnrealizedUnitA,
            targetQ: s.liveTargetQ || 0,
            targetQSourceLabel: s.targetQSourceLabel || '預設',
            runwayPrimary: it.isNoDiv ? null : (latest.totalRunwayQ !== null ? latest.totalRunwayQ : latest.runwayQA),
            runwayPure: it.isNoDiv ? null : latest.runwayQA,
            runwayYears: (!it.isNoDiv && it.freqPerYear > 0) ? ((latest.totalRunwayQ !== null ? latest.totalRunwayQ : latest.runwayQA) / it.freqPerYear) : null
          } : null;
        } else {
          // 僅平準金標的（無財報拆帳，仍計算規模、估算張數、收益 B、官方 C）
          const scaleTwd = it.scaleYi ? (it.scaleYi * 1e8) : 0;
          const estLots = (scaleTwd > 0 && navV > 0) ? (scaleTwd / (navV * 1000)) : ((scSnap && scSnap.lots > 0) ? scSnap.lots : 0);
          const estUnits = estLots * 1000;
          const bTwd = (it.incomeBuf !== null && estUnits > 0) ? (it.incomeBuf * estUnits) : null;
          const cTwd = (it.capBuf !== null && estUnits > 0) ? (it.capBuf * estUnits) : null;
          it.grade = null;
          it.waterLevelGroup = it.isNoDiv ? 'nodiv' : 'nav_only';
          it.liveLocked = false;
          it.live = {
            dateStr: it.navDate || '--',
            shortDate: it.navDate ? it.navDate.slice(5) : '--',
            scaleTwd,
            navUnit: navV || 0,
            hasLiveScale: scaleTwd > 0,
            postDistCapTwd: null,
            postDistCapUnit: null,
            postDistCapRatio: 0,
            lots: estLots,
            dilutionRatio: null,
            endRealizedTwd: null,
            distCapATwd: null,
            distCapAUnit: null,
            impliedCapRatio: null,
            incBTwd: bTwd,
            incBUnit: it.incomeBuf,
            incBSourceLabel: '',
            totalDistTwd: bTwd,
            totalDistUnit: it.incomeBuf,
            officialCTwd: cTwd,
            officialCUnit: it.capBuf,
            unrealizedUnit: null,
            targetQ: null,
            runwayPrimary: null,
            runwayPure: null,
            runwayYears: null
          };
          it.report = null;
        }

        return it;
      }).sort((a, b) => a.code.localeCompare(b.code));

      return {
        items,
        reservoirUpdatedAt: reservoirDbUpdatedAt || '',
        navCompUpdatedAt: (navInv && navInv.updatedAt) ? navInv.updatedAt : '',
        ready: reservoirDbLoaded || (items.length > 0)
      };
    },

    renderDetailModalHtml(rawCode) {
      ensureReservoirStyles();
      const fmtSignedUnit = (v) => (v === null || v === undefined || !Number.isFinite(Number(v))) ? '--' : `${Number(v) >= 0 ? '+' : '-'}$${Math.abs(Number(v)).toFixed(2)}`;
      const code = normCode(rawCode);
      if (!code) return '<div class="p-6 text-center text-xs text-[#64748b]">無效的標的代號</div>';
      const navPlugin = (typeof global !== 'undefined' && global.EtfNavCompPlugin) ? global.EtfNavCompPlugin : null;
      const hostInfo = getHostTargetsInfo();
      const realTarget = (hostInfo.targets || []).find(t => normCode(t && t.code) === code) || null;
      const scCat = (scaleDb && scaleDb.catalog && scaleDb.catalog[code]) ? scaleDb.catalog[code] : null;
      const targetObj = realTarget || { code, name: (scCat && scCat.name) ? scCat.name : code, years: [] };
      const snap = computeTargetSnapshot(targetObj, navPlugin);
      const {
        name, isActiveEtf, hasOptPremium, liveRunwayWithUnrealized, freqMeta, timeline, latest, compList,
        totalRealizedTwd, totalDistCapTwd, totalDistDivTwd,
        postDist, hasLiveScale, liveScaleTwd, liveNavUnit, liveLots, liveDilutionRatio,
        postDistCapUnit, postDistCapTwd, postDistDivUnit, postDistDivTwd, liveEndRealizedTwd,
        liveDateStr, liveB, liveC, liveBSourceLabel, liveCSourceLabel,
        liveUnrealized, liveLocked, liveDistCapA, liveDistCapATwd, liveBTwd,
        liveTotalDist, liveTotalDistTwd, liveCTwd, liveTargetQ,
        livePureRunway, liveTotalRunway, liveImpliedCapRatio, primaryRunway
      } = snap;
      const isNoDiv = !!(freqMeta && freqMeta.isNoDiv);
      const unitLabel = (freqMeta && (freqMeta.unit || freqMeta.unitLabel)) ? (freqMeta.unit || freqMeta.unitLabel) : '季';
      const periodAdj = (freqMeta && freqMeta.periodAdj) ? freqMeta.periodAdj : '每季';
      const displayName = (name && name !== code) ? name : ((scCat && scCat.name) ? scCat.name : '');

      // 歷次配息組成明細（最多近 16 期；僅平準金標的預設展開以便直接檢視）
      const compHtml = compList.length > 0 ? `
        <details ${!latest ? 'open ' : ''}class="bg-[#faf8f5] rounded-lg border border-[#d3ccc0] overflow-hidden">
          <summary class="px-3.5 py-2 cursor-pointer text-xs font-bold text-[#3b5245] hover:bg-[#f2ede4] flex items-center justify-between">
            <span>📊 歷次官方配息組成明細（共 ${compList.length} 期，點此展開／收合）</span>
            <span class="text-[10.5px] font-normal text-[#64748b]">54C 股利所得 / 收益平準金 / 76W 資本利得</span>
          </summary>
          <div class="overflow-x-auto border-t border-[#e5dfd5] bg-white">
            <table class="w-full text-left text-[11px] font-mono">
              <thead class="bg-[#f1f5f9] text-[#475569] border-b border-[#cbd5e1]">
                <tr>
                  <th class="py-1.5 px-2.5">除息日</th>
                  <th class="py-1.5 px-2.5 text-right">配息金額</th>
                  <th class="py-1.5 px-2.5 text-right">54C 股利 (%)</th>
                  <th class="py-1.5 px-2.5 text-right">收益平準金 (%)</th>
                  <th class="py-1.5 px-2.5 text-right">76W 資本利得 (%)</th>
                  <th class="py-1.5 px-2.5 text-right">其他 (%)</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-[#f1f5f9]">
                ${[...compList].reverse().slice(0, 16).map(r => {
                  const pCapVal = (r.pCap !== null && r.pCap !== undefined) ? r.pCap : r.p76w;
                  const optPct = num(r.optPremiumPct, 0);
                  return `
                  <tr class="hover:bg-[#f8fafc]">
                    <td class="py-1 px-2.5 font-semibold text-[#334155]">${escapeHtml(r.exDate || r.date || '--')}</td>
                    <td class="py-1 px-2.5 text-right font-bold text-[#0f172a]">${fmtDivUnit(r.amt)}</td>
                    <td class="py-1 px-2.5 text-right text-[#0369a1]">${r.p54c !== null && r.p54c !== undefined ? Number(r.p54c).toFixed(1) + '%' : '--'}</td>
                    <td class="py-1 px-2.5 text-right text-[#15803d]">${r.pEq !== null && r.pEq !== undefined ? Number(r.pEq).toFixed(1) + '%' : '--'}</td>
                    <td class="py-1 px-2.5 text-right text-[#b45309]">
                      <div>${pCapVal !== null && pCapVal !== undefined ? Number(pCapVal).toFixed(1) + '%' : '--'}</div>
                      ${optPct > 0 ? `<div class="text-[9.5px] font-bold text-[#ea580c] leading-tight">含權利金 ${optPct.toFixed(1)}%</div>` : ''}
                    </td>
                    <td class="py-1 px-2.5 text-right text-[#64748b]">${r.pOther !== null && r.pOther !== undefined ? Number(r.pOther).toFixed(1) + '%' : '--'}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </details>` : '';

      if (!latest) {
        const pluginSnap = navPlugin ? navPlugin.getLatest(code) : null;
        const rawNc = (typeof global !== 'undefined' && global.__SYS08_NAV_COMP_DB && global.__SYS08_NAV_COMP_DB.items) ? global.__SYS08_NAV_COMP_DB.items[code] : null;
        const scSnap = getLatestScaleSnapshot(code);
        const nh = getLatestNavHistorySnapshot(code);
        const pickNum = (...vals) => {
          for (const v of vals) {
            if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) return Number(v);
          }
          return null;
        };
        const navV = pickNum(pluginSnap && pluginSnap.price > 0 ? pluginSnap.price : null, pluginSnap && pluginSnap.nav > 0 ? pluginSnap.nav : null, rawNc && rawNc.nav > 0 ? rawNc.nav : null, nh && nh.nav > 0 ? nh.nav : null);
        const faceV = pickNum(pluginSnap && pluginSnap.face > 0 ? pluginSnap.face : null, rawNc && rawNc.face > 0 ? rawNc.face : null);
        const incB = pickNum(pluginSnap ? pluginSnap.b : null, pluginSnap ? pluginSnap.incomeBuf : null, rawNc ? rawNc.incomeBuf : null);
        const capC = pickNum(pluginSnap ? pluginSnap.c : null, pluginSnap ? pluginSnap.capBuf : null, rawNc ? rawNc.capBuf : null);
        const dStr = (pluginSnap && pluginSnap.date) || (rawNc && rawNc.date) || (nh && nh.date) || '--';
        return `
          <div class="space-y-3">
            <div class="rounded-lg p-3.5 bg-[#fffbeb] border border-[#fcd34d] text-xs text-[#92400e] space-y-1">
              <div class="font-bold flex flex-wrap items-center gap-1.5">
                <span>⚠️ ${escapeHtml(code)} ${escapeHtml(displayName)} 目前僅收錄投信每日平準金（尚無 MOPS 歷期財報水庫）</span>
                ${renderActiveStrategyBadges(isActiveEtf, hasOptPremium)}
              </div>
              <div class="text-[11px] leading-relaxed">因此無法拆分「已實現資本利得 A」與「未實現損益」，以下呈現投信官網最新淨值組成與歷次配息組成；若日後補進財報 JSON，即自動啟用完整歷期水庫表與續航試算。</div>
              ${renderActiveVerdictNoteHtml(isActiveEtf, hasOptPremium)}
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
              <div class="p-3 rounded-lg bg-[#faf8f5] border border-[#d3ccc0]">
                <div class="text-[10.5px] text-[#5e7568] font-bold">基準日 / 規模</div>
                <div class="font-mono font-extrabold text-sm text-[#0f172a] mt-0.5">${scSnap && scSnap.scaleYi > 0 ? Math.round(scSnap.scaleYi).toLocaleString() + ' 億' : '--'}</div>
                <div class="text-[10px] font-mono text-[#64748b]">${escapeHtml(dStr)}</div>
              </div>
              <div class="p-3 rounded-lg bg-[#faf8f5] border border-[#d3ccc0]">
                <div class="text-[10.5px] text-[#5e7568] font-bold">最新淨值</div>
                <div class="font-mono font-extrabold text-sm text-[#0f172a] mt-0.5">${navV !== null ? fmtUnit(navV) : '--'}</div>
              </div>
              <div class="p-3 rounded-lg bg-[#faf8f5] border border-[#d3ccc0]">
                <div class="text-[10.5px] text-[#5e7568] font-bold">基本面額 A</div>
                <div class="font-mono font-extrabold text-sm text-[#475569] mt-0.5">${faceV !== null ? fmtUnit(faceV) : '--'}</div>
              </div>
              <div class="p-3 rounded-lg bg-[#f0fdf4] border border-[#bbf7d0]">
                <div class="text-[10.5px] text-[#15803d] font-bold">收益平準金 B</div>
                <div class="font-mono font-extrabold text-sm text-[#15803d] mt-0.5">${incB !== null ? fmtUnit(incB) : '--'}</div>
              </div>
              <div class="p-3 rounded-lg bg-[#fff7ed] border border-[#fed7aa]">
                <div class="text-[10.5px] text-[#9a3412] font-bold">資本損益平準金 C</div>
                <div class="font-mono font-extrabold text-sm ${capC !== null && capC < 0 ? 'text-[#be123c]' : 'text-[#9a3412]'} mt-0.5">${capC !== null ? fmtUnit(capC) : '--'}</div>
                ${hasOptPremium && capC !== null && capC < 0 ? '<div class="text-[9.5px] font-bold text-[#c2410c] mt-0.5">滾動權利金現金流</div>' : ''}
              </div>
            </div>
            ${compHtml}
          </div>`;
      }

      const runwayY = (!isNoDiv && freqMeta.freq > 0) ? (primaryRunway / freqMeta.freq) : 0;
      const grade = isNoDiv ? null : getReservoirGrade(runwayY, liveTotalDist);
      const boxTone = liveLocked ? 'res-verdict-risk' : (isNoDiv ? 'res-verdict-ok' : grade.boxTone);
      const statusPill = (isNoDiv ? '' : renderGradePill(grade))
        + (liveLocked ? ' <span class="px-2 py-0.5 rounded-full res-pill-rose text-[10px] font-bold">⚠ 未實現虧損扣抵</span>' : '');
      const latestUnits = latest.endLots * 1000;

      const rowsHtml = timeline.map(r => {
        const units = r.endLots * 1000;
        const capAmtYi = fmtMoneyYiUnsigned(r.distributableCapA * units);
        const capUnitLine = r.endRealizedTwd < 0
          ? `實存 ${fmtMoneyYiUnsigned(r.endRealizedTwd)} · ${fmtUnit(r.distributableCapA)}`
          : `${fmtUnit(r.distributableCapA)}/單位`;
        const bCell = r.officialB !== null
          ? `<div class="font-bold text-[#0369a1]">${fmtMoneyYiUnsigned(r.officialB * units)}</div><div class="text-[10px] font-normal text-[#64748b]">${fmtUnit(r.officialB)}/單位</div>`
          : `<div class="text-[#64748b]">--</div><div class="text-[10px] font-normal text-[#64748b]">財報股息 ${fmtUnit(r.pDivIncomeUnit)}</div>`;
        const totalDistCell = r.totalDistributableUnit !== null
          ? `<div class="font-bold text-[#c2410c]">${fmtMoneyYiUnsigned(r.totalDistributableUnit * units)}</div><div class="text-[10px] font-normal text-[#9a3412]">${fmtUnit(r.distributableCapA)}+${fmtUnit(r.officialB)} = ${fmtUnit(r.totalDistributableUnit)}</div>`
          : `<div class="font-bold text-[#1e293b]">${capAmtYi}</div><div class="text-[10px] font-normal text-[#64748b]">僅 A ${fmtUnit(r.distributableCapA)}</div>`;
        const cCell = r.officialC !== null
          ? `<div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(r.officialC * units)}</div><div class="text-[10px] font-normal ${r.estUnrealizedUnitA !== null && r.estUnrealizedUnitA < 0 ? 'text-[#be123c] font-bold' : 'text-[#64748b]'}">C ${fmtUnit(r.officialC)} · 未 ${fmtSignedUnit(r.estUnrealizedUnitA)}</div>`
          : `<div class="text-[#64748b]">--</div><div class="text-[10px] font-normal text-[#64748b]">未實現 --</div>`;
        const rwCell = isNoDiv
          ? `<div class="text-[#94a3b8]">—</div>`
          : (r.totalRunwayQ !== null
            ? `<div class="font-bold text-[#c2410c]">${r.totalRunwayQ.toFixed(1)} ${unitLabel}</div><div class="text-[10px] font-normal text-[#64748b]">純已實現 ${r.runwayQA.toFixed(1)} ${unitLabel}</div>`
            : `<div class="font-bold text-[#475569]">${r.runwayQA.toFixed(1)} ${unitLabel}</div><div class="text-[10px] font-normal text-[#64748b]">僅已實現</div>`);
        return `
          <tr class="hover:bg-[#f8fafc] border-b border-[#edf2f7]">
            <td class="py-1.5 px-2 font-sans font-bold whitespace-nowrap">${escapeHtml(r.period_id)} <span class="px-1 py-0.2 rounded bg-[#e0f2fe] text-[#0369a1] text-[9px]">${escapeHtml(r.period_type || 'H1')}</span></td>
            <td class="py-1.5 px-1.5 text-center whitespace-nowrap"><span class="px-1.5 py-0.5 rounded-full bg-[#dcfce7] text-[#15803d] text-[9.5px] font-bold">✓$0</span></td>
            <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight"><div class="font-bold text-[#0f172a]">${fmtMoneyYiUnsigned(r.endNavTotal)}</div><div class="text-[10px] text-[#64748b]">淨值 ${fmtUnit(r.endNavUnit)}</div></td>
            <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight"><div class="font-bold ${r.pRealized >= 0 ? 'text-[#15803d]' : 'text-[#be123c]'}">${fmtMoneyYi(r.pRealized)}</div><div class="text-[10px] text-[#64748b]">${fmtUnit(r.pRealizedUnit)}/單位</div></td>
            <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight"><div class="font-bold text-[#b45309]">${fmtMoneyYiUnsigned(r.pDistCapTwd)}</div><div class="text-[10px] text-[#64748b]">名目 ${fmtUnit(r.pDistCapNominal)}</div></td>
            <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight"><div class="font-bold text-[#0369a1]">${fmtMoneyYiUnsigned(r.pDistDivTwd)}</div><div class="text-[10px] text-[#64748b]">54C+平準金</div></td>
            <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight"><div class="font-bold text-[#334155]">${(r.endLots / 10000).toFixed(2)} 萬張</div><div class="text-[10px] text-[#64748b]">${Number.isFinite(r.dilutionPct) ? (r.dilutionPct >= 0 ? '+' : '') + r.dilutionPct.toFixed(1) + '%' : (Number.isFinite(r.lotsGrowthPct) ? (r.lotsGrowthPct >= 0 ? '+' : '') + r.lotsGrowthPct.toFixed(1) + '%' : '--')}</div></td>
            <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-cell"><div class="font-bold ${r.endRealizedTwd >= 0 ? 'text-[#15803d]' : 'text-[#be123c]'}">${capAmtYi}</div><div class="text-[10px] text-[#64748b]">${capUnitLine}</div></td>
            <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-cell">${bCell}</td>
            <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-hi">${totalDistCell}</td>
            <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight res-warm-cell">${cCell}</td>
            <td class="py-1.5 px-2 text-right whitespace-nowrap leading-tight">${rwCell}</td>
          </tr>`;
      }).join('');

      return `
        <div class="space-y-3">
          <!-- 水庫體檢結論 -->
          <div class="rounded-lg px-3.5 py-2.5 ${boxTone} text-xs space-y-1">
            <div class="flex flex-wrap items-center justify-between gap-2 font-bold">
              <div class="flex flex-wrap items-center gap-2">
                <span>🎯 水庫體檢結論（${escapeHtml(code)} ${escapeHtml(displayName)}・財報至 ${escapeHtml(latest.period_id)}，對照 ${escapeHtml(liveDateStr)} 現況）</span>
                <span class="${freqMeta.badgeClass}">${freqMeta.freqLabel}</span>
                ${renderActiveStrategyBadges(isActiveEtf, hasOptPremium)}
                ${statusPill}
              </div>
              <span class="font-mono text-[10.5px] font-semibold text-[#5e7568]">共 ${timeline.length} 期財報 ｜ ${isNoDiv ? '累積型不配息' : `${periodAdj}目標配息 ${fmtDivUnit(liveTargetQ)}`}</span>
            </div>
            <div class="text-[11.5px] leading-relaxed">
              <strong>現況總帳：</strong>財報實存 <strong class="font-mono text-[#1e293b]">${fmtMoneyYiUnsigned(latest.endRealizedTwd)}</strong>${postDistCapUnit > 0 ? ` − 財報後已配資本利得 <strong class="font-mono text-[#b45309]">${fmtMoneyYiUnsigned(postDistCapTwd)}</strong>（名目 ${fmtDivUnit(postDistCapUnit)}）＝ 保守現況水庫 <strong class="font-mono text-[#15803d]">${fmtMoneyYiUnsigned(liveEndRealizedTwd)}</strong>` : ''}（每單位保守已實現 <strong>${fmtUnit(liveDistCapA)}</strong>${liveB !== null ? ` ＋ 收益平準金 B <strong>${fmtUnit(liveB)}</strong> ＝ <strong class="text-[#c2410c]">現況可分配 ${fmtUnit(liveTotalDist)}</strong>` : ''}）${!isNoDiv ? `，總續航 <strong class="text-[#c2410c]">${primaryRunway.toFixed(1)} ${unitLabel}</strong>（純已實現 <strong>${livePureRunway.toFixed(1)} ${unitLabel}</strong>${isActiveEtf && liveUnrealized !== null && liveUnrealized > 0 && liveRunwayWithUnrealized !== null ? `；含未實現(C+B) 約 <strong class="text-[#4338ca]">${liveRunwayWithUnrealized.toFixed(1)} ${unitLabel}</strong>` : (hasOptPremium && liveUnrealized !== null && liveUnrealized < 0 ? `；<strong class="text-[#c2410c]">滾動權利金現金流</strong>` : '')}）。` : '。'}
            </div>
            ${renderActiveVerdictNoteHtml(isActiveEtf, hasOptPremium)}
          </div>

          <!-- 完整歷期水庫表 ＋ 累計總帳 ＋ 保守現況列 -->
          <div class="rounded-lg border border-[#cbd5e1] overflow-hidden bg-white">
            <div class="overflow-x-auto">
              <table class="w-full text-left text-[11px] font-mono border-collapse" style="min-width:1160px;">
                <thead class="bg-[#f1f5f9] text-[#334155] border-b-2 border-[#cbd5e1]">
                  <tr>
                    <th class="py-2 px-2 whitespace-nowrap font-sans">期別 / 類型</th>
                    <th class="py-2 px-1.5 text-center whitespace-nowrap font-sans">勾稽</th>
                    <th class="py-2 px-2 text-right whitespace-nowrap font-sans">資金規模 / 淨值</th>
                    <th class="py-2 px-2 text-right whitespace-nowrap font-sans">當期已實現</th>
                    <th class="py-2 px-2 text-right whitespace-nowrap font-sans">當期資本配出</th>
                    <th class="py-2 px-2 text-right whitespace-nowrap font-sans">當期現金股利配出</th>
                    <th class="py-2 px-2 text-right whitespace-nowrap font-sans">期末張數 / 稀釋</th>
                    <th class="py-2 px-2 text-right whitespace-nowrap font-sans bg-[#fff7ed] text-[#9a3412]">已實現資本利得 (A)</th>
                    <th class="py-2 px-2 text-right whitespace-nowrap font-sans bg-[#fff7ed] text-[#9a3412]">現金股利 (收益 B)</th>
                    <th class="py-2 px-2 text-right whitespace-nowrap font-sans bg-[#ffedd5] text-[#9a3412]">水庫可分配總額</th>
                    <th class="py-2 px-2 text-right whitespace-nowrap font-sans bg-[#fff7ed] text-[#9a3412]">官方 C / 未實現</th>
                    <th class="py-2 px-2 text-right whitespace-nowrap font-sans">續航能力</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
                <tfoot class="border-t-2 border-[#94a3b8]">
                  <tr class="bg-[#f8fafc] font-bold">
                    <td class="py-1.5 px-2 font-sans text-[#1e293b]">累計總帳<div class="text-[10px] font-normal text-[#64748b]">財報 ${timeline.length} 期</div></td>
                    <td class="py-1.5 px-1.5 text-center"><span class="px-1.5 py-0.5 rounded-full bg-[#dcfce7] text-[#15803d] text-[9.5px] font-sans">全數 $0</span></td>
                    <td class="py-1.5 px-2 text-right leading-tight"><div>${fmtMoneyYiUnsigned(latest.endNavTotal)}</div><div class="text-[10px] font-normal text-[#64748b]">淨值 ${fmtUnit(latest.endNavUnit)}</div></td>
                    <td class="py-1.5 px-2 text-right leading-tight ${totalRealizedTwd >= 0 ? 'text-[#15803d]' : 'text-[#be123c]'}"><div>${fmtMoneyYi(totalRealizedTwd)}</div><div class="text-[10px] font-normal text-[#64748b]">累計實賺</div></td>
                    <td class="py-1.5 px-2 text-right leading-tight text-[#b45309]"><div>-${fmtMoneyYiUnsigned(totalDistCapTwd)}</div><div class="text-[10px] font-normal text-[#64748b]">累計資本配出</div></td>
                    <td class="py-1.5 px-2 text-right leading-tight text-[#0369a1]"><div>-${fmtMoneyYiUnsigned(totalDistDivTwd)}</div><div class="text-[10px] font-normal text-[#64748b]">累計 54C+平準金</div></td>
                    <td class="py-1.5 px-2 text-right leading-tight text-[#475569]"><div>${(latest.endLots / 10000).toFixed(2)} 萬張</div><div class="text-[10px] font-normal text-[#64748b]">財報期末</div></td>
                    <td class="py-1.5 px-2 text-right leading-tight res-warm-cell"><div class="${latest.endRealizedTwd >= 0 ? 'text-[#15803d]' : 'text-[#be123c]'}">${fmtMoneyYiUnsigned(latest.distributableCapA * latestUnits)}</div><div class="text-[10px] font-normal text-[#64748b]">${fmtUnit(latest.distributableCapA)}/單位</div></td>
                    <td class="py-1.5 px-2 text-right leading-tight res-warm-cell">${latest.officialB !== null ? `<div class="text-[#0369a1]">${fmtMoneyYiUnsigned(latest.officialB * latestUnits)}</div><div class="text-[10px] font-normal text-[#64748b]">${fmtUnit(latest.officialB)}/單位</div>` : '<span class="text-[#64748b]">--</span>'}</td>
                    <td class="py-1.5 px-2 text-right leading-tight res-warm-hi">${latest.totalDistributableUnit !== null ? `<div class="text-[#c2410c]">${fmtMoneyYiUnsigned(latest.totalDistributableUnit * latestUnits)}</div><div class="text-[10px] font-normal text-[#9a3412]">${fmtUnit(latest.distributableCapA)}+${fmtUnit(latest.officialB)} = ${fmtUnit(latest.totalDistributableUnit)}</div>` : `<div>${fmtMoneyYiUnsigned(latest.distributableCapA * latestUnits)}</div>`}</td>
                    <td class="py-1.5 px-2 text-right leading-tight res-warm-cell">${latest.officialC !== null ? `<div>${fmtMoneyYiUnsigned(latest.officialC * latestUnits)}</div><div class="text-[10px] font-normal ${latest.estUnrealizedUnitA !== null && latest.estUnrealizedUnitA < 0 ? 'text-[#be123c]' : 'text-[#64748b]'}">C ${fmtUnit(latest.officialC)} · 未 ${fmtSignedUnit(latest.estUnrealizedUnitA)}</div>` : '<span class="text-[#64748b]">--</span>'}</td>
                    <td class="py-1.5 px-2 text-right leading-tight">${isNoDiv ? '<span class="text-[#94a3b8]">—</span>' : `<div class="text-[#c2410c]">${(latest.totalRunwayQ !== null ? latest.totalRunwayQ : latest.runwayQA).toFixed(1)} ${unitLabel}</div><div class="text-[10px] font-normal text-[#64748b]">純已實現 ${latest.runwayQA.toFixed(1)} ${unitLabel}</div>`}</td>
                  </tr>
                  <tr class="res-row-live">
                    <td class="py-1.5 px-2 font-sans font-bold text-[#14532d]">${escapeHtml(code)} 現況<div class="text-[10px] font-mono font-normal text-[#15803d]">${escapeHtml(liveDateStr)}</div></td>
                    <td class="py-1.5 px-1.5 text-center"><span class="px-1.5 py-0.5 rounded-full bg-[#15803d] text-white text-[9.5px] font-sans font-bold">即時對照</span></td>
                    <td class="py-1.5 px-2 text-right leading-tight"><div class="font-bold text-[#14532d]">${fmtMoneyYiUnsigned(liveScaleTwd)}</div><div class="text-[10px] text-[#15803d]">淨值 ${fmtUnit(liveNavUnit)}</div></td>
                    <td class="py-1.5 px-2 text-right leading-tight"><div class="font-sans font-semibold text-[#475569]">待下期財報</div><div class="text-[10px] font-sans text-[#64748b]">${escapeHtml(postDist.nextReportHint)}</div></td>
                    <td class="py-1.5 px-2 text-right leading-tight">${postDistCapUnit > 0 ? `<div class="font-bold text-[#b45309]">-${fmtMoneyYiUnsigned(postDistCapTwd)}</div><div class="text-[10px] text-[#9a3412]">名目 ${fmtUnit(postDistCapUnit)} (${(postDist.capRatio * 100).toFixed(0)}%)</div>` : '<div class="text-[#64748b]">$0.00 億</div>'}</td>
                    <td class="py-1.5 px-2 text-right leading-tight">${postDistDivUnit > 0 ? `<div class="font-bold text-[#0369a1]">-${fmtMoneyYiUnsigned(postDistDivTwd)}</div><div class="text-[10px] text-[#0369a1]">名目 ${fmtUnit(postDistDivUnit)}</div>` : '<div class="text-[#64748b]">$0.00 億</div>'}</td>
                    <td class="py-1.5 px-2 text-right leading-tight"><div class="font-bold text-[#14532d]">${(liveLots / 10000).toFixed(2)} 萬張</div><div class="text-[10px] ${liveDilutionRatio > 0.005 ? 'text-[#b45309]' : 'text-[#15803d]'}">${hasLiveScale ? `較財報 ${liveDilutionRatio >= 0 ? '+' : ''}${(liveDilutionRatio * 100).toFixed(1)}%` : '待補規模庫'}</div></td>
                    <td class="py-1.5 px-2 text-right leading-tight res-warm-cell"><div class="font-bold ${liveDistCapA > 0 ? 'text-[#15803d]' : 'text-[#be123c]'}">${fmtMoneyYiUnsigned(liveDistCapATwd)}</div><div class="text-[10px] text-[#475569]">${liveEndRealizedTwd < 0 ? `實存 ${fmtMoneyYiUnsigned(liveEndRealizedTwd)} · ${fmtUnit(liveDistCapA)}` : `${fmtUnit(liveDistCapA)}${liveImpliedCapRatio !== null ? ` · 佔 C ${liveImpliedCapRatio.toFixed(1)}%` : '/單位'}`}</div></td>
                    <td class="py-1.5 px-2 text-right leading-tight res-warm-cell">${liveBTwd !== null ? `<div class="font-bold text-[#0369a1]">${fmtMoneyYiUnsigned(liveBTwd)}</div><div class="text-[10px] text-[#475569]">${fmtUnit(liveB)}/單位${liveBSourceLabel ? ` (${escapeHtml(liveBSourceLabel)})` : ''}</div>` : '<div class="text-[#64748b]">--</div>'}</td>
                    <td class="py-1.5 px-2 text-right leading-tight res-warm-hi">${liveB !== null ? `<div class="font-bold text-[#c2410c]">${fmtMoneyYiUnsigned(liveTotalDistTwd)}</div><div class="text-[10px] text-[#9a3412]">${fmtUnit(liveDistCapA)}+${fmtUnit(liveB)} = ${fmtUnit(liveTotalDist)}</div>` : `<div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(liveDistCapATwd)}</div><div class="text-[10px] text-[#64748b]">僅 A ${fmtUnit(liveDistCapA)}</div>`}</td>
                    <td class="py-1.5 px-2 text-right leading-tight res-warm-cell">${liveCTwd !== null ? `<div class="font-bold text-[#1e293b]">${fmtMoneyYiUnsigned(liveCTwd)}</div><div class="text-[10px] ${liveUnrealized !== null && liveUnrealized < 0 ? 'text-[#be123c] font-bold' : 'text-[#475569]'}">C ${fmtUnit(liveC)} · 未 ${fmtSignedUnit(liveUnrealized)}${escapeHtml(liveCSourceLabel)}</div>` : '<div class="text-[#64748b]">--</div>'}</td>
                    <td class="py-1.5 px-2 text-right leading-tight">${isNoDiv ? '<span class="text-[#94a3b8]">—</span>' : `<div class="font-bold text-[#c2410c]">${primaryRunway.toFixed(1)} ${unitLabel}</div><div class="text-[10px] text-[#475569]">純已實現 ${livePureRunway.toFixed(1)} ${unitLabel}</div>${isActiveEtf && liveUnrealized !== null && liveUnrealized > 0 && liveRunwayWithUnrealized !== null ? `<div class="text-[9.5px] font-semibold text-[#4338ca]">含未實現(C+B) 約 ${liveRunwayWithUnrealized.toFixed(1)} ${unitLabel}</div>` : (hasOptPremium && liveUnrealized !== null && liveUnrealized < 0 ? `<div class="text-[9.5px] font-semibold text-[#c2410c]">滾動權利金現金流</div>` : '')}`}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
          ${compHtml}
        </div>`;
    }
  };


  // 若外部 HTML 因快取尚未載入 etf-nav-comp-plugin.js，由水庫模組自動補載並重繪
  if (typeof document !== 'undefined' && !global.EtfNavCompPlugin && !document.getElementById('auto-etf-nav-comp-plugin')) {
    try {
      const sc = document.createElement('script');
      sc.id = 'auto-etf-nav-comp-plugin';
      sc.src = './etf-nav-comp-plugin.js?v=1.1';
      sc.async = true;
      sc.onload = () => {
        if (global.EtfNavCompPlugin && typeof global.EtfNavCompPlugin.load === 'function') {
          global.EtfNavCompPlugin.load().then(() => {
            try { renderTargetReservoirPanel(); } catch (_) {}
          });
        }
      };
      (document.head || document.documentElement).appendChild(sc);
    } catch (_) {}
  }

  global.Sys08Reservoir = Sys08Reservoir;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Sys08Reservoir;
  }
})(typeof window !== 'undefined' ? window : globalThis);