/* ============================================================================
 * etf-ma-radar.js (v1.2)
 * INDEX 第三／第四頁籤：
 *   - Tab 3：🎯 年線股價落點雷達（MA240 / MA200 / MA120 + 買賣紀律與時間停損 + 加碼攤平試算）
 *   - Tab 4：🛡️ 波動回撤與抗跌健檢（最大回撤 MDD / 目前回檔 / 年化波動率 / 回撤曲線）
 * 資料來源：FinMind TaiwanStockPrice 每日收盤快取於 localStorage + SYS_07 持股與交易明細
 * ============================================================================ */
(function (global) {
  'use strict';

  const CACHE_KEY = 'FLOWSYSTEM_ETF_MA_RADAR_CACHE_V1';
  const WATCH_KEY = 'FLOWSYSTEM_ETF_MA_RADAR_WATCHLIST_V1';
  const PREF_KEY  = 'FLOWSYSTEM_ETF_MA_RADAR_PREF_V1';
  const RULES_KEY = 'FLOWSYSTEM_ETF_MA_RADAR_RULES_V1';
  const RISK_THRESH_KEY = 'FLOWSYSTEM_ETF_RISK_THRESHOLDS_V1';
  const PORT_MODE_KEY   = 'FLOWSYSTEM_ETF_MA_RADAR_PORT_MODE_V1';
  const SIM_PORT_KEY    = 'FLOWSYSTEM_ETF_MA_RADAR_SIM_PORT_V1';
  const SIM_DEBT_KEY    = 'FLOWSYSTEM_ETF_MA_RADAR_SIM_DEBT_V1';
  const RISK_PRESETS = {
    dividend: { label: '台股高息', t1: -12, t2: -20, t3: -26, t4: -32 },
    bond:     { label: '防禦債券', t1: -6,  t2: -12, t3: -18, t4: -25 },
    growth:   { label: '科技成長', t1: -15, t2: -25, t3: -35, t4: -45 }
  };
  const FINMIND_URL = 'https://api.finmindtrade.com/api/v4/data';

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

  let state = {
    maKey: 'ma240',
    sort: 'bias_asc',
    filter: 'all',
    riskFilter: 'all',
    riskSort: 'mdd_asc',
    showRiskThresh: false,
    stressScenario: 0, // -50..+50 (from today), 'peak' (前高還原), 'trough' (MDD 谷底)
    portMode: 'actual', // 'actual' | 'sim'
    openCode: '',
    loading: false,
    progressText: '',
    rows: [],
    simLotsByCode: {}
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
      const raw = JSON.stringify(val);
      if (global.localStorage) global.localStorage.setItem(key, raw);
      if (key !== CACHE_KEY && global.AppStorage && typeof global.AppStorage.setItem === 'function') {
        Promise.resolve(global.AppStorage.setItem(key, raw)).catch(() => {});
      }
    } catch (e) {}
  }

  function loadPrefs() {
    const p = readLs(PREF_KEY, null);
    if (p && typeof p === 'object') {
      if (['ma240', 'ma200', 'ma120'].includes(p.maKey)) state.maKey = p.maKey;
      if (['bias_asc', 'pr_asc', 'code_asc'].includes(p.sort)) state.sort = p.sort;
      if (['mdd_asc', 'cur_dd_asc', 'vol_desc', 'code_asc'].includes(p.riskSort)) state.riskSort = p.riskSort;
      const pm = readLs(PORT_MODE_KEY, 'actual');
      if (pm === 'actual' || pm === 'sim') state.portMode = pm;
    }
  }

  function savePrefs() {
    writeLs(PREF_KEY, { maKey: state.maKey, sort: state.sort, riskSort: state.riskSort });
  }

  function getWatchlist() {
    const arr = readLs(WATCH_KEY, []);
    return Array.isArray(arr) ? arr.map(normCode).filter(Boolean) : [];
  }

  function saveWatchlist(arr) {
    const uniq = Array.from(new Set((arr || []).map(normCode).filter(Boolean)));
    writeLs(WATCH_KEY, uniq);
  }

  function getAllRules() {
    const r = readLs(RULES_KEY, {});
    return (r && typeof r === 'object') ? r : {};
  }

  function getRule(code) {
    const all = getAllRules();
    const r = all[normCode(code)];
    return (r && typeof r === 'object') ? r : { buyTarget: '', takeProfit: '', stopLoss: '', maxHoldDays: 0 };
  }

  function saveRulePatch(code, patch) {
    const c = normCode(code);
    const all = getAllRules();
    all[c] = { ...(all[c] || {}), ...patch };
    writeLs(RULES_KEY, all);
  }

  function getRiskThresholds() {
    const saved = readLs(RISK_THRESH_KEY, null);
    if (saved && Number.isFinite(Number(saved.t1)) && Number.isFinite(Number(saved.t2)) && Number.isFinite(Number(saved.t3)) && Number.isFinite(Number(saved.t4))) {
      return {
        preset: saved.preset || 'custom',
        t1: Number(saved.t1), t2: Number(saved.t2), t3: Number(saved.t3), t4: Number(saved.t4)
      };
    }
    return { preset: 'dividend', ...RISK_PRESETS.dividend };
  }

  function saveRiskThresholds(obj) {
    writeLs(RISK_THRESH_KEY, obj);
  }

  function getSimPortfolio() {
    const arr = readLs(SIM_PORT_KEY, []);
    if (!Array.isArray(arr)) return [];
    return arr
      .map(x => ({
        code: normCode(x && x.code),
        lots: Math.max(0, parseFloat(x && x.lots) || 0),
        avgPrice: Math.max(0, parseFloat(x && x.avgPrice) || 0)
      }))
      .filter(x => x.code);
  }

  function saveSimPortfolio(arr) {
    const map = {};
    (arr || []).forEach(x => {
      const c = normCode(x && x.code);
      if (!c) return;
      map[c] = {
        code: c,
        lots: Math.max(0, parseFloat(x && x.lots) || 0),
        avgPrice: Math.max(0, parseFloat(x && x.avgPrice) || 0)
      };
    });
    writeLs(SIM_PORT_KEY, Object.values(map));
  }

  function getSimDebtWan() {
    const v = readLs(SIM_DEBT_KEY, 0);
    const n = parseFloat(v);
    return (Number.isFinite(n) && n > 0) ? n : 0;
  }

  function saveSimDebtWan(val) {
    const n = parseFloat(val);
    writeLs(SIM_DEBT_KEY, (Number.isFinite(n) && n > 0) ? n : 0);
  }

  function buildPortToggleHtml() {
    const isAct = state.portMode !== 'sim';
    return `<div class="ma-pill-group" title="切換「實際庫存（SYS_07）」或「獨立模擬組合（與 SYS_07 脫鉤）」">
      <button type="button" class="ma-pill-btn ${isAct ? 'active' : ''}" onclick="window.EtfMaRadar.setPortMode('actual')">實際庫存</button>
      <button type="button" class="ma-pill-btn ${!isAct ? 'active' : ''}" onclick="window.EtfMaRadar.setPortMode('sim')">模擬組合</button>
    </div>`;
  }

  function buildSimEditorHtml(prefix) {
    if (state.portMode !== 'sim') return '';
    const list = getSimPortfolio();
    return `<div style="margin-bottom:10px;padding:8px 11px;background:#faf5ff;border:1px dashed #c084fc;border-radius:9px;font-size:11px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
        <span style="font-weight:800;color:#6b21a8;">🧪 獨立模擬組合（與 SYS_07 脫鉤 · 共 ${list.length} 檔）</span>
        <input id="${prefix}SimCode" type="text" placeholder="代號 如 00713" style="width:92px;padding:2px 6px;border:1px solid #cbd5e1;border-radius:5px;font-family:'Space Mono',monospace;font-size:11px;text-transform:uppercase;background:#fff;">
        <input id="${prefix}SimLots" type="number" min="0" step="1" value="10" placeholder="張數" style="width:54px;padding:2px 5px;border:1px solid #cbd5e1;border-radius:5px;font-family:'Space Mono',monospace;font-size:11px;background:#fff;">
        <span style="color:#64748b;">張</span>
        <input id="${prefix}SimAvg" type="number" min="0" step="0.01" placeholder="均價(選填)" style="width:78px;padding:2px 5px;border:1px solid #cbd5e1;border-radius:5px;font-family:'Space Mono',monospace;font-size:11px;background:#fff;">
        <button type="button" onclick="window.EtfMaRadar.addSimItem('${prefix}')" style="padding:2px 8px;border-radius:5px;background:#7e22ce;color:#fff;border:none;font-size:11px;font-weight:700;cursor:pointer;">+ 加入</button>
      </div>
      <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
        <button type="button" onclick="window.EtfMaRadar.cloneActualToSim()" style="padding:2px 8px;border-radius:5px;background:#fff;color:#6b21a8;border:1px solid #c084fc;font-size:10.5px;font-weight:700;cursor:pointer;">📋 帶入實際持股</button>
        ${list.length > 0 ? `<button type="button" onclick="window.EtfMaRadar.clearSimPortfolio()" style="padding:2px 7px;border-radius:5px;background:#fff;color:#be123c;border:1px solid #fda4af;font-size:10.5px;font-weight:700;cursor:pointer;">清空</button>` : ''}
      </div>
    </div>`;
  }

  function parseTaiwanMoneyText(txt) {
    const s = String(txt || '').replace(/[,$\s元]/g, '');
    if (!s || s === '--') return 0;
    const m = s.match(/^(-?\d+(?:\.\d+)?)(億|萬)?$/);
    if (!m) return 0;
    const num = parseFloat(m[1]);
    if (!Number.isFinite(num)) return 0;
    if (m[2] === '億') return num * 1e8;
    if (m[2] === '萬') return num * 1e4;
    return num;
  }

  function readSys09PledgeSnapshot() {
    if (typeof document === 'undefined') return null;
    const mktEl = document.getElementById('kpiPledgeMktVal');
    const debtEl = document.getElementById('kpiPledgeDebtVal');
    const ratioEl = document.getElementById('kpiPledgeVal');
    const mktVal = mktEl ? parseTaiwanMoneyText(mktEl.textContent) : 0;
    const debtVal = debtEl ? parseTaiwanMoneyText(debtEl.textContent) : 0;
    const curRatio = ratioEl ? parseFloat(String(ratioEl.textContent || '').replace(/[% ,]/g, '')) : 0;
    if (mktVal <= 0 || debtVal <= 0) return null;
    return {
      mktVal,
      debtVal,
      curRatio: (Number.isFinite(curRatio) && curRatio > 0) ? curRatio : ((mktVal / debtVal) * 100)
    };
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
        font-family:inherit; padding:3px 10px; border-radius:999px; border:1px solid rgba(100,116,139,0.28);
        background:rgba(255,255,255,0.68); color:#475569; font-size:11px; font-weight:700; cursor:pointer;
        line-height:1.4;
      }
      .ma-f-btn.active { background:#334155; color:#f8fafc; border-color:#334155; }
      .ma-f-btn.is-alert { border-color:#fca5a5; color:#b91c1c; background:#fef2f2; }
      .ma-f-btn.is-alert.active { background:#dc2626; color:#ffffff; border-color:#dc2626; }
      .ma-list { display:flex; flex-direction:column; gap:9px; }
      .ma-row {
        border:1px solid rgba(100,116,139,0.22); border-radius:10px; background:rgba(255,255,255,0.52);
        transition:all .15s; overflow:hidden;
      }
      .ma-row:hover { border-color:#93c5fd; box-shadow:0 3px 10px rgba(37,99,235,0.07); }
      .ma-row.has-alert { border-color:#fed7aa; }
      .ma-row-main {
        display:grid; grid-template-columns:205px 1fr 215px; gap:14px;
        align-items:center; padding:10px 13px; cursor:pointer;
      }
      .risk-row-main {
        display:grid; grid-template-columns:205px 1fr 225px; gap:14px;
        align-items:center; padding:10px 13px;
      }
      @media (max-width: 860px) {
        .ma-row-main, .risk-row-main { grid-template-columns:1fr; gap:10px; }
      }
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
      .ma-trig-pill {
        display:inline-flex; align-items:center; gap:2px; padding:1px 6px; border-radius:999px;
        font-size:10px; font-weight:700; white-space:nowrap;
      }
      .ma-trig-buy  { background:#dcfce7; color:#15803d; border:1px solid #86efac; }
      .ma-trig-tp   { background:#dbeafe; color:#1d4ed8; border:1px solid #93c5fd; }
      .ma-trig-sl   { background:#fee2e2; color:#b91c1c; border:1px solid #fca5a5; }
      .ma-trig-time { background:#ffedd5; color:#c2410c; border:1px solid #fdba74; }
      .ma-ruler-track {
        position:relative; height:14px; border-radius:999px; border:1px solid #cbd5e1;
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
        position:absolute; top:50%; width:8px; height:8px; background:#7c3aed;
        border:1.5px solid #fff; transform:translate(-50%,-50%) rotate(45deg);
        box-shadow:0 0 0 1px rgba(124,58,237,0.28), 0 1px 3px rgba(15,23,42,0.22);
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
      .ma-rule-bar {
        margin-top:8px; padding:8px 10px; background:#ffffff; border:1px solid #cbd5e1;
        border-radius:8px; display:flex; flex-direction:column; gap:7px; font-size:11px;
      }
      .ma-rule-grid {
        display:grid; grid-template-columns:repeat(4,1fr); gap:8px; align-items:end;
      }
      @media (max-width: 760px) { .ma-rule-grid { grid-template-columns:repeat(2,1fr); } }
      .ma-rule-inp {
        width:100%; padding:3px 6px; border:1px solid #cbd5e1; border-radius:5px;
        font-family:'Space Mono',monospace; font-size:11px; font-weight:700; color:#0f172a; background:#fff;
        box-sizing:border-box;
      }
      .ma-q-btn {
        border:1px solid #cbd5e1; background:#f1f5f9; color:#475569; border-radius:4px;
        padding:1px 4px; font-size:9.5px; font-weight:700; cursor:pointer;
      }
      .ma-q-btn:hover { background:#e2e8f0; color:#0f172a; }
      .rk-tier-1 { background:rgba(111,158,128,0.16); color:#2f5d43; border:1px solid rgba(111,158,128,0.38); }
      .rk-tier-2 { background:rgba(122,163,138,0.14); color:#35634a; border:1px solid rgba(122,163,138,0.34); }
      .rk-tier-3 { background:rgba(196,170,120,0.18); color:#7a5e2b; border:1px solid rgba(196,170,120,0.4); }
      .rk-tier-4 { background:rgba(196,143,124,0.18); color:#7f4b38; border:1px solid rgba(196,143,124,0.42); }
      .rk-tier-5 { background:rgba(196,130,136,0.2); color:#823a41; border:1px solid rgba(196,130,136,0.44); }
      .rk-stress-bar {
        display:grid; grid-template-columns:0.82fr 1.45fr; gap:10px;
        margin-bottom:10px; font-size:11px;
      }
      @media (max-width: 860px) { .rk-stress-bar { grid-template-columns:1fr; } }
      .rk-top-card {
        display:flex; flex-direction:column; justify-content:space-between; gap:8px;
        padding:10px 12px; border-radius:10px; border:1px solid rgba(100,116,139,0.22);
        background:rgba(255,255,255,0.48);
      }
      .rk-top-card.is-stress {
        background:rgba(255,255,255,0.48);
        border-color:rgba(196,143,124,0.38);
      }
      .rk-kpi-grid {
        display:grid; grid-template-columns:repeat(3,1fr); gap:6px;
      }
      @media (max-width: 560px) { .rk-kpi-grid { grid-template-columns:1fr; } }
      .rk-kpi-cell {
        background:rgba(255,255,255,0.62); border:1px solid rgba(100,116,139,0.18); border-radius:7px;
        padding:6px 8px; display:flex; flex-direction:column; gap:2px;
      }
      .rk-kpi-cell .k-lbl { font-size:10px; color:#64748b; font-weight:600; }
      .rk-kpi-cell .k-val { font-size:12.5px; font-weight:800; color:#0f172a; }
      .rk-kpi-cell .k-sub { font-size:9.5px; color:#64748b; }
      .rk-s-btn {
        border:1px solid #cbd5e1; background:#fff; color:#475569; border-radius:6px;
        padding:2px 8px; font-size:10.5px; font-weight:700; cursor:pointer;
      }
      .rk-s-btn.active { background:#9b6553; color:#fff; border-color:#9b6553; }
      .rk-s-btn.is-base.active { background:#1e293b; color:#fff; border-color:#1e293b; }
      .rk-s-btn.is-dn.active { background:#9d555c; color:#fff; border-color:#9d555c; }
      .rk-s-btn.is-up.active { background:#4f7d61; color:#fff; border-color:#4f7d61; }
      .rk-shock-row { display:flex; flex-wrap:wrap; align-items:center; gap:3px; }
      .rk-thresh-panel {
        margin-bottom:10px; padding:9px 12px; background:#f8fafc;
        border:1px dashed #94a3b8; border-radius:9px; font-size:11px;
        display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px;
      }
      .rk-bar-track {
        position:relative; height:14px; border-radius:999px; background:rgba(255,255,255,0.44); border:1px solid rgba(100,116,139,0.16); overflow:visible;
      }
      .rk-bar-mdd {
        position:absolute; top:0; bottom:0; right:0; border-radius:999px;
        background:linear-gradient(90deg, rgba(235,130,140,0.58) 0%, rgba(242,175,180,0.48) 62%, rgba(245,212,165,0.44) 100%);
      }
      .rk-bar-cur {
        position:absolute; top:50%; width:13px; height:13px; border-radius:999px;
        background:#1e293b; border:2px solid #fff; transform:translate(50%,-50%);
        box-shadow:0 2px 4px rgba(15,23,42,0.3);
      }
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

  function getRiskTier(maxDrawdownPct, annVolPct, customThresh) {
    const mdd = Number(maxDrawdownPct) || 0; // negative number, e.g. -24.8
    const th = customThresh || getRiskThresholds();
    if (mdd >= th.t1) return { key: 't1', cls: 'rk-tier-1', label: '🛡️ 極穩防禦', rank: 1 };
    if (mdd >= th.t2) return { key: 't2', cls: 'rk-tier-2', label: '🟢 溫和抗跌', rank: 2 };
    if (mdd >= th.t3) return { key: 't3', cls: 'rk-tier-3', label: '🟡 穩健中性', rank: 3 };
    if (mdd >= th.t4) return { key: 't4', cls: 'rk-tier-4', label: '🟠 波動偏高', rank: 4 };
    return { key: 't5', cls: 'rk-tier-5', label: '🔴 劇烈破洞', rank: 5 };
  }

  function evaluateDiscipline(item, rule) {
    const triggers = [];
    const close = Number(item && item.metrics && item.metrics.close) || 0;
    if (close <= 0 || !rule) return triggers;

    const buyT = parseFloat(rule.buyTarget);
    const tp = parseFloat(rule.takeProfit);
    const sl = parseFloat(rule.stopLoss);
    const maxDays = parseInt(rule.maxHoldDays, 10) || 0;
    const isHeld = !item.isWatch && Number(item.myAvg) > 0 && Number(item.shares) > 0;
    const retPct = isHeld ? ((close - item.myAvg) / item.myAvg) * 100 : 0;

    if (buyT > 0 && close <= buyT) {
      triggers.push({ key: 'buy', cls: 'ma-trig-buy', label: '🎯 到買價' });
    }
    if (isHeld && tp > 0 && close >= tp) {
      triggers.push({ key: 'tp', cls: 'ma-trig-tp', label: '💰 觸停利' });
    }
    if (isHeld && sl > 0 && close <= sl) {
      triggers.push({ key: 'sl', cls: 'ma-trig-sl', label: '🛑 觸停損' });
    }
    if (isHeld && maxDays > 0 && Number(item.heldDays) >= maxDays && retPct < 0) {
      triggers.push({ key: 'time', cls: 'ma-trig-time', label: '⏳ 超時檢視' });
    }
    return triggers;
  }

  // 純計算引擎：MA240/MA200/MA120、52W 高低、斜率、MDD 最大回撤、目前回檔與年化波動率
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

    const prevSlice = closes.length > 25 ? closes.slice(0, -20) : closes.slice(0, Math.max(1, closes.length - 5));
    const prevMa240 = sma(prevSlice, 240);
    const slopePct = prevMa240 > 0 ? ((ma240 - prevMa240) / prevMa240) * 100 : 0;
    let slope = 'flat', slopeText = '→ 年線走平';
    if (slopePct > 0.35) { slope = 'up'; slopeText = '↗ 年線上揚'; }
    else if (slopePct < -0.35) { slope = 'down'; slopeText = '↘ 年線下彎'; }

    const win240 = closes.slice(-Math.min(240, closes.length));
    const low52 = Math.min(...win240, close);
    const high52 = Math.max(...win240, close);

    // 風險與回撤計算（以近 240 個交易日計算）
    let peak = -Infinity;
    let maxDrawdownPct = 0;
    const ddAll = [];
    for (let i = 0; i < win240.length; i++) {
      if (win240[i] > peak) peak = win240[i];
      const dd = peak > 0 ? ((win240[i] - peak) / peak) * 100 : 0;
      ddAll.push(dd);
      if (dd < maxDrawdownPct) maxDrawdownPct = dd;
    }
    const peakFinal = Math.max(peak, close);
    const curDrawdownPct = peakFinal > 0 ? ((close - peakFinal) / peakFinal) * 100 : 0;
    if (curDrawdownPct < maxDrawdownPct) maxDrawdownPct = curDrawdownPct;
    let peakIdx = 0;
    for (let i = 0; i < win240.length; i++) {
      if (win240[i] >= peak - 1e-9) peakIdx = i;
    }
    const drawdownDays = (close >= peakFinal - 1e-9) ? 0 : Math.max(0, (win240.length - 1) - peakIdx);
    const reboundNeedPct = close > 0 ? Math.max(0, ((peakFinal - close) / close) * 100) : 0;

    // 日報酬年化波動率 (%)
    let annVolPct = 0;
    if (win240.length >= 2) {
      const rets = [];
      for (let i = 1; i < win240.length; i++) {
        if (win240[i - 1] > 0) rets.push((win240[i] - win240[i - 1]) / win240[i - 1]);
      }
      if (rets.length >= 2) {
        const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
        const variance = rets.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / (rets.length - 1);
        annVolPct = Math.sqrt(variance) * Math.sqrt(252) * 100;
      }
    }

    // 縮點為最多 26 點供輕量 SVG 繪製
    const step = Math.max(1, Math.floor(win240.length / 25));
    const series = [];
    const ddSeries = [];
    for (let i = 0; i < win240.length; i += step) {
      series.push(win240[i]);
      ddSeries.push(ddAll[i]);
    }
    if (series[series.length - 1] !== close) {
      series.push(close);
      ddSeries.push(curDrawdownPct);
    }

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
      maxDrawdownPct,
      curDrawdownPct,
      annVolPct,
      drawdownDays,
      reboundNeedPct,
      series,
      ddSeries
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

    const nowMs = Date.now();
    const map = {};
    if (data && data.accounts && typeof data.accounts === 'object') {
      Object.values(data.accounts).forEach(acc => {
        if (!acc || !acc.symbols || typeof acc.symbols !== 'object') return;
        Object.entries(acc.symbols).forEach(([rawCode, symObj]) => {
          if (!symObj || typeof symObj !== 'object') return;
          const code = normCode(rawCode);
          if (!code) return;
          let shares = 0, cost = 0;
          const fifoLots = [];
          const trades = [...(symObj.trades || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
          trades.forEach(t => {
            const s = parseFloat(t.shares) || 0;
            const pr = parseFloat(t.price) || 0;
            const fee = parseFloat(t.fee) || 0;
            if (t.type === 'BUY' && s > 0) {
              shares += s;
              cost += s * pr + fee;
              fifoLots.push({ date: t.date, shares: s });
            } else if (s > 0 && shares > 0) {
              const avg = cost / shares;
              let sold = Math.min(shares, s);
              shares = Math.max(0, shares - sold);
              cost = Math.max(0, cost - avg * sold);
              while (sold > 0.0001 && fifoLots.length > 0) {
                if (fifoLots[0].shares <= sold + 0.0001) {
                  sold -= fifoLots[0].shares;
                  fifoLots.shift();
                } else {
                  fifoLots[0].shares -= sold;
                  sold = 0;
                }
              }
            }
          });
          if (shares > 0.0001) {
            const firstDate = fifoLots.length > 0 ? fifoLots[0].date : '';
            if (!map[code]) {
              map[code] = { code, name: symObj.name || '', shares: 0, grossCost: 0, currentPrice: 0, firstBuyDate: firstDate, isWatch: false };
            }
            map[code].shares += shares;
            map[code].grossCost += Math.max(0, cost);
            if (firstDate && (!map[code].firstBuyDate || new Date(firstDate) < new Date(map[code].firstBuyDate))) {
              map[code].firstBuyDate = firstDate;
            }
            if (symObj.name && (!map[code].name || normCode(map[code].name) === code)) map[code].name = symObj.name;
            if (parseFloat(symObj.currentPrice) > 0) map[code].currentPrice = parseFloat(symObj.currentPrice);
          }
        });
      });
    }
    Object.values(map).forEach(it => {
      it.myAvg = it.shares > 0 ? (it.grossCost / it.shares) : 0;
      if (it.firstBuyDate) {
        const dt = new Date(it.firstBuyDate);
        it.heldDays = Number.isFinite(dt.getTime()) ? Math.max(1, Math.floor((nowMs - dt.getTime()) / 86400000)) : 0;
      } else {
        it.heldDays = 0;
      }
    });
    return map;
  }

  async function fetchFinMindHistory(code) {
    const startDt = new Date();
    startDt.setDate(startDt.getDate() - 420);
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

  function buildDrawdownSvg(ddSeries) {
    if (!Array.isArray(ddSeries) || ddSeries.length < 2) return '';
    const w = 205, h = 38, pad = 3;
    const minDd = Math.min(-5, ...ddSeries);
    const x = i => pad + (i / (ddSeries.length - 1)) * (w - pad * 2);
    const y = v => pad + (v / minDd) * (h - pad * 2); // 0% at top, minDd at bottom
    const linePts = ddSeries.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const areaPts = `${pad},${pad} ${linePts} ${w - pad},${pad}`;
    const lastX = x(ddSeries.length - 1).toFixed(1);
    const lastY = y(ddSeries[ddSeries.length - 1]).toFixed(1);
    return `
      <svg style="width:100%;height:38px;display:block;" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
        <line x1="${pad}" y1="${pad}" x2="${w - pad}" y2="${pad}" stroke="#94a3b8" stroke-width="1" stroke-dasharray="2,2" />
        <polygon fill="rgba(244,63,94,0.16)" points="${areaPts}" />
        <polyline fill="none" stroke="#e11d48" stroke-width="1.5" points="${linePts}" />
        <circle cx="${lastX}" cy="${lastY}" r="2.8" fill="#be123c" stroke="#fff" stroke-width="1" />
      </svg>`;
  }

  function updateTabBadge() {
    const badge = document.getElementById('etfMaTabBadge');
    const rkBadge = document.getElementById('etfRiskTabBadge');
    if (badge) {
      if (state.rows.length === 0) {
        badge.textContent = '年線';
      } else {
        const maKey = state.maKey;
        const cheapCnt = state.rows.filter(r => r.metrics && r.metrics[maKey] > 0 && r.metrics.close < r.metrics[maKey]).length;
        const alertCnt = state.rows.filter(r => r.metrics && evaluateDiscipline(r, getRule(r.code)).length > 0).length;
        if (alertCnt > 0) {
          badge.textContent = `${cheapCnt}便宜 · ${alertCnt}觸警`;
        } else {
          badge.textContent = cheapCnt > 0 ? `${cheapCnt} 便宜` : `${state.rows.length} 檔`;
        }
      }
    }
    if (rkBadge) {
      if (state.rows.length === 0) {
        rkBadge.textContent = '回撤';
      } else {
        const th = getRiskThresholds();
        const t5Cnt = state.rows.filter(r => r.metrics && getRiskTier(r.metrics.maxDrawdownPct, r.metrics.annVolPct, th).key === 't5').length;
        const t12Cnt = state.rows.filter(r => r.metrics && ['t1','t2'].includes(getRiskTier(r.metrics.maxDrawdownPct, r.metrics.annVolPct, th).key)).length;
        rkBadge.textContent = t5Cnt > 0 ? `${t5Cnt} 破洞` : (t12Cnt > 0 ? `${t12Cnt} 抗跌` : `${state.rows.length} 檔`);
      }
    }
  }

  function renderMaTab(enriched) {
    const mount = document.getElementById('kpiEtfMaRadarBody');
    if (!mount) return;
    const maLabel = state.maKey === 'ma240' ? 'MA240' : (state.maKey === 'ma200' ? 'MA200' : 'MA120');

    const belowCnt = enriched.filter(x => x.zone.key === 'below').length;
    const fairCnt  = enriched.filter(x => x.zone.key === 'fair').length;
    const aboveCnt = enriched.filter(x => x.zone.key === 'above').length;
    const alertCnt = enriched.filter(x => x.triggers.length > 0).length;

    let visible = enriched.filter(x => {
      if (state.filter === 'all') return true;
      if (state.filter === 'alert') return x.triggers.length > 0;
      return x.zone.key === state.filter;
    });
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
            const trackBg = `linear-gradient(90deg, rgba(110,200,150,0.44) 0%, rgba(110,200,150,0.44) ${b1.toFixed(1)}%, rgba(155,218,178,0.38) ${b1.toFixed(1)}%, rgba(155,218,178,0.38) ${b2.toFixed(1)}%, rgba(245,220,130,0.40) ${b2.toFixed(1)}%, rgba(245,220,130,0.40) ${b3.toFixed(1)}%, rgba(242,175,132,0.42) ${b3.toFixed(1)}%, rgba(242,175,132,0.42) ${b4.toFixed(1)}%, rgba(238,145,155,0.44) ${b4.toFixed(1)}%, rgba(238,145,155,0.44) 100%)`;

            const hasAvg = it.myAvg > 0 && !it.isWatch;
            const pAvg = hasAvg ? pos(it.myAvg) : null;
            const isLowerAvg = hasAvg && m.close < it.myAvg;
            const isOpen = state.openCode === it.code;
            const slopeColor = m.slope === 'up' ? '#15803d' : (m.slope === 'down' ? '#be123c' : '#b45309');

            const buyDeep = (it.ma * 0.92).toFixed(2);
            const buyCheap = it.ma.toFixed(2);
            const buyFairHi = (it.ma * 1.06).toFixed(2);
            const buyHighHi = (it.ma * 1.14).toFixed(2);

            const noteText = it.bias <= -8
              ? `深度跌破 ${maLabel}（${it.bias.toFixed(1)}%），已進入黃金超跌帶，若均線未急彎可分批積極佈局。`
              : (it.bias < 0
                ? `位於 ${maLabel} 下方（${it.bias.toFixed(1)}%），屬相對便宜區；${hasAvg ? (isLowerAvg ? '現在加碼可同時攤平均價。' : '雖在年線下但仍高於你的低成本均價。') : '適合分批建立基本倉位。'}`
                : (it.bias <= 6
                  ? `貼近 ${maLabel} 上方（+${it.bias.toFixed(1)}%），屬多頭合理區；拉回至 $${buyCheap} 附近為理想買點。`
                  : `年線正乖離偏高（+${it.bias.toFixed(1)}%），建議續抱不追高，靜待除息或回測 ${maLabel}（$${buyCheap}）。`));

            const rule = it.rule;
            const tpVal = parseFloat(rule.takeProfit) || 0;
            const slVal = parseFloat(rule.stopLoss) || 0;
            const buyTVal = parseFloat(rule.buyTarget) || 0;
            const maxDays = parseInt(rule.maxHoldDays, 10) || 0;
            const distBuy = buyTVal > 0 ? `${(((m.close - buyTVal) / buyTVal) * 100 >= 0 ? '+' : '')}${(((m.close - buyTVal) / buyTVal) * 100).toFixed(1)}%` : '未設';
            const distTp  = tpVal > 0 ? `${(((tpVal - m.close) / m.close) * 100 >= 0 ? '+' : '')}${(((tpVal - m.close) / m.close) * 100).toFixed(1)}%` : '未設';
            const distSl  = slVal > 0 ? `${(((slVal - m.close) / m.close) * 100 >= 0 ? '+' : '')}${(((slVal - m.close) / m.close) * 100).toFixed(1)}%` : '未設';
            const timeInfo = (hasAvg && it.heldDays > 0)
              ? (maxDays > 0
                ? (it.heldDays >= maxDays ? `已持 ${it.heldDays} 天（超上限 ${it.heldDays - maxDays} 天）` : `已持 ${it.heldDays} 天（距上限剩 ${maxDays - it.heldDays} 天）`)
                : `已持 ${it.heldDays} 天（未設上限）`)
              : '未建倉';

            const trigHtml = it.triggers.map(t => `<span class="ma-trig-pill ${t.cls}">${t.label}</span>`).join('');

            return `
              <div class="ma-row ${isOpen ? 'open' : ''} ${it.triggers.length > 0 ? 'has-alert' : ''}">
                <div class="ma-row-main" onclick="window.EtfMaRadar.toggleRow('${escHtml(it.code)}')">
                  <div style="display:flex;flex-direction:column;gap:4px;">
                    <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                      <span class="ma-rank">${idx + 1}</span>
                      <span class="mono" style="font-size:14px;font-weight:800;color:#0f172a;">${escHtml(it.code)}</span>
                      ${(it.name && normCode(it.name) !== normCode(it.code)) ? `<span style="font-size:11.5px;color:#475569;font-weight:600;">${escHtml(it.name)}</span>` : ''}
                      ${it.isWatch ? `<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:#f3e8ff;color:#6b21a8;border:1px solid #e9d5ff;font-weight:700;">觀察 <button type="button" onclick="event.stopPropagation();window.EtfMaRadar.removeWatch('${escHtml(it.code)}')" style="border:none;background:none;color:#9333ea;cursor:pointer;font-weight:800;margin-left:2px;" title="移除觀察">×</button></span>` : ''}
                      ${it.isSim ? `<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:#fae8ff;color:#86198f;border:1px solid #f0abfc;font-weight:700;">模擬 ${Math.round((it.shares||0)/1000)}張 <button type="button" onclick="event.stopPropagation();window.EtfMaRadar.removeSimItem('${escHtml(it.code)}')" style="border:none;background:none;color:#a21caf;cursor:pointer;font-weight:800;margin-left:2px;" title="從模擬組合移除">×</button></span>` : ''}
                    </div>
                    <div class="mono" style="display:flex;align-items:baseline;gap:7px;">
                      <span style="font-size:18px;font-weight:800;color:${it.zone.dot};letter-spacing:-0.02em;">$${m.close.toFixed(2)}</span>
                      <span style="font-size:11.5px;font-weight:700;color:#64748b;">${it.bias >= 0 ? '+' : ''}${it.bias.toFixed(1)}% vs ${maLabel}</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
                      <span class="ma-zone-pill ${it.zone.cls}">${it.zone.label}</span>
                      ${trigHtml}
                    </div>
                  </div>

                  <div style="display:flex;flex-direction:column;gap:5px;">
                    <div class="mono" style="display:flex;justify-content:space-between;font-size:10.5px;color:#64748b;">
                      <span>52W 低 $${m.low52.toFixed(2)}</span>
                      <span title="52週高低位階百分位 = (收盤 $${m.close.toFixed(2)} − 最低 $${m.low52.toFixed(2)}) ÷ (最高 $${m.high52.toFixed(2)} − 最低 $${m.low52.toFixed(2)}) × 100；PR 0 貼近最低點，PR 100 貼近最高點。" style="cursor:help;border-bottom:1px dotted #94a3b8;">52W 位階 PR ${it.pr.toFixed(0)}</span>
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
                      <span>${hasAvg ? `你的均價 <strong class="mono">$${it.myAvg.toFixed(2)}</strong>${it.heldDays > 0 ? ` · 持 ${it.heldDays} 天` : ''}` : '尚未建倉（觀察名單）'}</span>
                      ${hasAvg
                        ? `<span style="padding:1px 7px;border-radius:999px;font-size:10px;font-weight:700;background:${isLowerAvg ? '#dcfce7' : '#f1f5f9'};color:${isLowerAvg ? '#15803d' : '#475569'};">${isLowerAvg ? '📉 現在買可攤平降均價' : '📈 高於均價（加碼會墊高成本）'}</span>`
                        : `<span style="padding:1px 7px;border-radius:999px;font-size:10px;font-weight:700;background:#eef4f8;color:#0369a1;">收盤日 ${escHtml(m.latestDate)}</span>`}
                    </div>
                  </div>

                  <div class="ma-spark-box">
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:10px;font-weight:700;color:#475569;margin-bottom:2px;gap:4px;">
                      <span>${(state.maKey === 'ma240' && m.tradingDaysCount < 240) ? `近 ${m.tradingDaysCount} 日 <em style="font-style:normal;color:#b45309;">(未滿1年)</em>` : `近 ${Math.min(240, m.tradingDaysCount)} 日 vs ${maLabel}`}</span>
                      <span style="color:${slopeColor};white-space:nowrap;">${(state.maKey === 'ma240' && m.tradingDaysCount < 240) ? m.slopeText.replace('年線', '均線') : m.slopeText}</span>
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

                  <div class="ma-rule-bar" onclick="event.stopPropagation();">
                    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
                      <span style="font-weight:800;color:#1e293b;">🎯 買賣紀律與時間停損（留空即不啟用）</span>
                      <span class="mono" style="font-size:10.5px;color:#475569;">
                        距買價 <strong>${distBuy}</strong>
                        ${hasAvg ? ` ｜ 距停利 <strong style="color:#1d4ed8;">${distTp}</strong> ｜ 距停損 <strong style="color:#b91c1c;">${distSl}</strong> ｜ ${timeInfo}` : ''}
                      </span>
                    </div>
                    <div class="ma-rule-grid">
                      <div>
                        <label style="display:block;font-size:10px;color:#15803d;font-weight:700;margin-bottom:2px;">🎯 理想買價 ($)</label>
                        <input class="ma-rule-inp" type="number" step="0.01" min="0" placeholder="例 ${buyCheap}" value="${escHtml(rule.buyTarget || '')}" onchange="window.EtfMaRadar.setRuleField('${escHtml(it.code)}','buyTarget',this.value)">
                      </div>
                      ${hasAvg ? `
                      <div>
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px;">
                          <label style="font-size:10px;color:#1d4ed8;font-weight:700;">💰 停利賣價 ($)</label>
                          <span style="display:inline-flex;gap:2px;">
                            <button type="button" class="ma-q-btn" onclick="window.EtfMaRadar.applyQuickPct('${escHtml(it.code)}','takeProfit',${it.myAvg},15)">+15%</button>
                            <button type="button" class="ma-q-btn" onclick="window.EtfMaRadar.applyQuickPct('${escHtml(it.code)}','takeProfit',${it.myAvg},20)">+20%</button>
                          </span>
                        </div>
                        <input class="ma-rule-inp" type="number" step="0.01" min="0" placeholder="例 ${(it.myAvg * 1.15).toFixed(2)}" value="${escHtml(rule.takeProfit || '')}" onchange="window.EtfMaRadar.setRuleField('${escHtml(it.code)}','takeProfit',this.value)">
                      </div>
                      <div>
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px;">
                          <label style="font-size:10px;color:#b91c1c;font-weight:700;">🛑 停損賣價 ($)</label>
                          <span style="display:inline-flex;gap:2px;">
                            <button type="button" class="ma-q-btn" onclick="window.EtfMaRadar.applyQuickPct('${escHtml(it.code)}','stopLoss',${it.myAvg},-10)">-10%</button>
                            <button type="button" class="ma-q-btn" onclick="window.EtfMaRadar.applyQuickPct('${escHtml(it.code)}','stopLoss',${it.myAvg},-15)">-15%</button>
                          </span>
                        </div>
                        <input class="ma-rule-inp" type="number" step="0.01" min="0" placeholder="例 ${(it.myAvg * 0.90).toFixed(2)}" value="${escHtml(rule.stopLoss || '')}" onchange="window.EtfMaRadar.setRuleField('${escHtml(it.code)}','stopLoss',this.value)">
                      </div>
                      <div>
                        <label style="display:block;font-size:10px;color:#c2410c;font-weight:700;margin-bottom:2px;">⏳ 時間檢視上限</label>
                        <select class="ma-rule-inp" onchange="window.EtfMaRadar.setRuleField('${escHtml(it.code)}','maxHoldDays',this.value)">
                          <option value="0" ${maxDays === 0 ? 'selected' : ''}>不設限</option>
                          <option value="90" ${maxDays === 90 ? 'selected' : ''}>90 天（約 1 季）</option>
                          <option value="180" ${maxDays === 180 ? 'selected' : ''}>180 天（半年）</option>
                          <option value="365" ${maxDays === 365 ? 'selected' : ''}>365 天（1 年）</option>
                          <option value="730" ${maxDays === 730 ? 'selected' : ''}>730 天（2 年）</option>
                        </select>
                      </div>` : `<div style="grid-column:span 3;font-size:10.5px;color:#64748b;padding-bottom:4px;">觀察名單僅啟用「理想買價」提醒；建倉後自動解鎖停利、停損與時間檢視上限。</div>`}
                    </div>
                  </div>

                  ${hasAvg && it.shares > 0 ? (() => {
                    const lots = (state.simLotsByCode[it.code] !== undefined) ? state.simLotsByCode[it.code] : 1;
                    const addShares = Math.max(0, Number(lots) || 0) * 1000;
                    const addCost = addShares * m.close;
                    const curCost = it.myAvg * it.shares;
                    const newShares = it.shares + addShares;
                    const newAvg = newShares > 0 ? ((curCost + addCost) / newShares) : it.myAvg;
                    const diffAvg = newAvg - it.myAvg;
                    const diffPct = it.myAvg > 0 ? (diffAvg / it.myAvg) * 100 : 0;
                    const heldLotsStr = (it.shares / 1000).toFixed(it.shares % 1000 === 0 ? 0 : 1);
                    const clr = diffAvg <= 0 ? '#15803d' : '#b45309';
                    return `<div style="margin-top:8px;padding:7px 10px;background:#ffffff;border:1px solid #e2e8f0;border-radius:7px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:11px;" onclick="event.stopPropagation();">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span style="font-weight:700;color:#334155;">🧮 加碼攤平試算</span>
                        <span style="color:#64748b;">目前 ${heldLotsStr} 張 · 均價 <strong class="mono">$${it.myAvg.toFixed(2)}</strong></span>
                        <span style="color:#64748b;">｜以收盤 $${m.close.toFixed(2)} 再買</span>
                        <input type="number" min="0" step="1" value="${escHtml(lots)}" oninput="window.EtfMaRadar.setSimLots('${escHtml(it.code)}', this.value)" style="width:52px;padding:2px 5px;border:1px solid #cbd5e1;border-radius:5px;text-align:center;font-family:'Space Mono',monospace;font-size:11px;font-weight:700;color:#0f172a;">
                        <span style="color:#64748b;">張</span>
                      </div>
                      <div class="mono" style="font-weight:700;color:#334155;">
                        投入約 <span style="color:#0369a1;">$${Math.round(addCost).toLocaleString()}</span> → 新均價 <span style="color:${clr};">$${newAvg.toFixed(2)}</span>
                        <span style="font-size:10px;color:${clr};">(${diffAvg >= 0 ? '+' : ''}${diffAvg.toFixed(2)} / ${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%)</span>
                      </div>
                    </div>`;
                  })() : ''}
                </div>
              </div>`;
          }).join(''));

    const ds = enriched.map(x => x.metrics && x.metrics.latestDate).filter(Boolean).sort();
    const latestStr = ds.length ? `最新收盤 ${escHtml(ds[ds.length - 1])}` : '近 240 日收盤快取';

    mount.innerHTML = `
      ${buildSimEditorHtml('ma')}
      <div class="ma-radar-subbar">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
          ${buildPortToggleHtml()}
          <button type="button" class="ma-f-btn ${state.filter === 'all' ? 'active' : ''}" onclick="window.EtfMaRadar.setFilter('all')">全部 (${enriched.length})</button>
          <button type="button" class="ma-f-btn ${state.filter === 'below' ? 'active' : ''}" onclick="window.EtfMaRadar.setFilter('below')">便宜區 (${belowCnt})</button>
          <button type="button" class="ma-f-btn ${state.filter === 'fair' ? 'active' : ''}" onclick="window.EtfMaRadar.setFilter('fair')">合理區 (${fairCnt})</button>
          <button type="button" class="ma-f-btn ${state.filter === 'above' ? 'active' : ''}" onclick="window.EtfMaRadar.setFilter('above')">偏高 (${aboveCnt})</button>
          ${alertCnt > 0 || state.filter === 'alert' ? `<button type="button" class="ma-f-btn is-alert ${state.filter === 'alert' ? 'active' : ''}" onclick="window.EtfMaRadar.setFilter('alert')">觸發紀律 (${alertCnt})</button>` : ''}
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
        <span>圖例：<strong style="color:#2563eb;">▮</strong> 年線基準 ｜ <strong style="color:#7c3aed;">◆</strong> 你的持股均價 ｜ <strong style="color:#0f172a;">●</strong> 最新收盤價（點擊任一列展開買賣紀律、時間停損與攤平試算）</span>
        <span class="mono">資料來源：FinMind（${latestStr}）</span>
      </div>`;
  }

  function renderRiskTab(enriched) {
    const mount = document.getElementById('kpiEtfRiskBody');
    if (!mount) return;

    const th = getRiskThresholds();
    const withRisk = enriched.map(it => {
      const m = it.metrics;
      const tier = getRiskTier(m.maxDrawdownPct, m.annVolPct, th);
      return { ...it, riskTier: tier };
    });

    const cnts = {
      t1: withRisk.filter(x => x.riskTier.key === 't1').length,
      t2: withRisk.filter(x => x.riskTier.key === 't2').length,
      t3: withRisk.filter(x => x.riskTier.key === 't3').length,
      t4: withRisk.filter(x => x.riskTier.key === 't4').length,
      t5: withRisk.filter(x => x.riskTier.key === 't5').length
    };

    // Portfolio market-value weighted metrics (strictly decoupled in 'sim' mode)
    const isSimMode = state.portMode === 'sim';
    let totMkt = 0, wMdd = 0, wCurDd = 0, wVol = 0, heldCount = 0;
    withRisk.forEach(it => {
      if (!it.isWatch && it.shares > 0 && it.metrics.close > 0) {
        const mv = it.shares * it.metrics.close;
        totMkt += mv;
        heldCount++;
        wMdd += mv * (Number(it.metrics.maxDrawdownPct) || 0);
        wCurDd += mv * (Number(it.metrics.curDrawdownPct) || 0);
        wVol += mv * (Number(it.metrics.annVolPct) || 0);
      }
    });
    const avgMdd = totMkt > 0 ? wMdd / totMkt : 0;
    const avgCurDd = totMkt > 0 ? wCurDd / totMkt : 0;
    const avgVol = totMkt > 0 ? wVol / totMkt : 0;
    const portTier = getRiskTier(avgMdd, avgVol, th);
    const fmtWan = v => `${(Math.abs(v) / 10000).toFixed(1)} 萬`;

    // Left card HTML (always symmetric 2-row, 3-cell KPI grid)
    const leftCardHtml = `
      <div class="rk-top-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span style="font-weight:800;color:#0f172a;">${isSimMode ? '🧪 模擬組合加權體質' : '📊 整戶持股加權體質'}</span>
            ${totMkt > 0 ? `<span class="ma-zone-pill ${portTier.cls}" style="font-size:10px;">${portTier.label}</span>` : ''}
          </div>
          <span class="mono" style="font-size:10.5px;color:#475569;font-weight:700;">
            ${totMkt > 0 ? `總市值 $${fmtWan(totMkt)} · ${heldCount} 檔` : (isSimMode ? '尚無模擬標的' : '尚無持股')}
          </span>
        </div>
        <div class="rk-kpi-grid">
          <div class="rk-kpi-cell">
            <span class="k-lbl">加權最大回撤</span>
            <span class="k-val mono" style="color:${totMkt > 0 ? '#be123c' : '#94a3b8'};">${totMkt > 0 ? `${avgMdd.toFixed(1)}%` : '--'}</span>
            <span class="k-sub">${totMkt > 0 ? '近 240 日歷史最大' : '加入標的後計算'}</span>
          </div>
          <div class="rk-kpi-cell">
            <span class="k-lbl">目前加權回檔</span>
            <span class="k-val mono" style="color:${totMkt > 0 ? '#0f172a' : '#94a3b8'};">${totMkt > 0 ? `${avgCurDd.toFixed(1)}%` : '--'}</span>
            <span class="k-sub">${totMkt > 0 ? '相對期間高點' : '獨立於 SYS_07'}</span>
          </div>
          <div class="rk-kpi-cell">
            <span class="k-lbl">加權年化波動</span>
            <span class="k-val mono" style="color:${totMkt > 0 ? '#0369a1' : '#94a3b8'};">${totMkt > 0 ? `${avgVol.toFixed(1)}%` : '--'}</span>
            <span class="k-sub">${totMkt > 0 ? '依市值加權估算' : '預設全為零'}</span>
          </div>
        </div>
      </div>`;

    // Right card HTML (Real SYS_09 in actual mode; 100% standalone simulation in sim mode)
    const simDebtWan = getSimDebtWan();
    const pledge = isSimMode
      ? ((totMkt > 0 && simDebtWan > 0) ? { mktVal: totMkt, debtVal: simDebtWan * 10000, curRatio: (totMkt / (simDebtWan * 10000)) * 100 } : null)
      : readSys09PledgeSnapshot();

    const sc = state.stressScenario;
    const curDdFactor = Math.max(0.05, 1 + avgCurDd / 100);
    const mddFactor = Math.max(0.05, 1 + avgMdd / 100);

    let rightBodyHtml = '';
    let scTitle = '今日現況 0%';
    let scSubNote = '固定以今日為 0% 基準';
    if (pledge) {
      let simMkt = pledge.mktVal;
      if (sc === 'peak') {
        simMkt = pledge.mktVal / curDdFactor;
        scTitle = `前高還原（回檔 ${avgCurDd.toFixed(1)}% 反推）`;
        scSubNote = '還原前一波高點估值基準';
      } else if (sc === 'trough') {
        const peakMkt = pledge.mktVal / curDdFactor;
        simMkt = peakMkt * mddFactor;
        scTitle = `MDD 谷底（前高 − ${Math.abs(avgMdd).toFixed(1)}%）`;
        scSubNote = '前高往下扣過去一年最大回撤';
      } else {
        const pct = Number(sc) || 0;
        simMkt = pledge.mktVal * (1 + pct / 100);
        scTitle = pct === 0 ? '今日現況 0%' : (pct > 0 ? `自今日上漲 +${pct}%` : `自今日下跌 ${pct}%`);
        scSubNote = pct === 0 ? '基準：今日真實市值' : '從今日真實市值推算';
      }

      const totalDiffAmt = simMkt - pledge.mktVal;
      const totalPct = pledge.mktVal > 0 ? ((simMkt - pledge.mktVal) / pledge.mktVal) * 100 : 0;
      const simRatio = (simMkt / pledge.debtVal) * 100;
      const buf130 = simRatio - 130;
      const maxDropTo130 = (1 - (1.30 * pledge.debtVal) / pledge.mktVal) * 100;
      const callLine130 = pledge.debtVal * 1.30;
      const safeLine166 = pledge.debtVal * 1.66;
      const diff130Amt = simMkt - callLine130;
      const cashRepay130 = Math.max(0, pledge.debtVal - (simMkt / 1.30));
      const ratioClr = simRatio < 130 ? '#be123c' : (simRatio < 166 ? '#c2410c' : '#15803d');
      const diffClr = totalDiffAmt > 0.5 ? '#15803d' : (totalDiffAmt < -0.5 ? '#be123c' : '#64748b');
      const diffText = totalDiffAmt > 0.5
        ? `高於今日 +$${fmtWan(totalDiffAmt)}`
        : (totalDiffAmt < -0.5 ? `低於今日 -$${fmtWan(totalDiffAmt)}` : '變動 $0.0 萬');

      rightBodyHtml = `
        <div class="rk-kpi-grid">
          <div class="rk-kpi-cell">
            <span class="k-lbl">維持率（${totalPct >= 0 ? '+' : ''}${totalPct.toFixed(1)}%）</span>
            <span class="k-val mono" style="color:${ratioClr};">${pledge.curRatio.toFixed(1)}% → ${simRatio.toFixed(1)}%</span>
            <span class="k-sub mono">距130%：${buf130 >= 0 ? '+' : ''}${buf130.toFixed(1)}%｜耐跌 ${maxDropTo130.toFixed(1)}%</span>
          </div>
          <div class="rk-kpi-cell">
            <span class="k-lbl">擔保品市值變化</span>
            <span class="k-val mono" style="font-size:11.5px;color:#0f172a;white-space:nowrap;">$${fmtWan(pledge.mktVal)} → $${fmtWan(simMkt)}</span>
            <span class="k-sub mono" style="display:flex;flex-wrap:wrap;column-gap:6px;line-height:1.25;">
              <span style="color:${diffClr};white-space:nowrap;">${diffText}</span>
              <span style="color:#64748b;white-space:nowrap;">門檻 $${fmtWan(callLine130)}</span>
            </span>
          </div>
          <div class="rk-kpi-cell">
            <span class="k-lbl">${diff130Amt >= 0 ? '安全庫存餘額' : '追繳補救試算'}</span>
            ${diff130Amt >= 0
              ? `<span class="k-val mono" style="color:#15803d;">+$${fmtWan(diff130Amt)}</span>
                 <span class="k-sub mono">${simMkt < safeLine166 ? `距166%安全差 $${fmtWan(safeLine166 - simMkt)}` : '高於 166% 安全水位'}</span>`
              : `<span class="k-val mono" style="color:#be123c;">缺 $${fmtWan(diff130Amt)}</span>
                 <span class="k-sub mono" style="color:#9a3412;">還款降債約 $${fmtWan(cashRepay130)}</span>`}
          </div>
        </div>`;
    } else {
      rightBodyHtml = `
        <div class="rk-kpi-grid">
          <div class="rk-kpi-cell">
            <span class="k-lbl">維持率模擬</span>
            <span class="k-val mono" style="color:#94a3b8;">--</span>
            <span class="k-sub">${isSimMode ? '需有模擬標的＋借款' : '未偵測到 SYS_09'}</span>
          </div>
          <div class="rk-kpi-cell">
            <span class="k-lbl">擔保品市值變化</span>
            <span class="k-val mono" style="color:#94a3b8;">${isSimMode && totMkt > 0 ? `$${fmtWan(totMkt)}` : '--'}</span>
            <span class="k-sub">${isSimMode ? '與 SYS_09 完全脫鉤' : '解鎖 SYS_09 後連動'}</span>
          </div>
          <div class="rk-kpi-cell">
            <span class="k-lbl">安全餘額 / 缺口</span>
            <span class="k-val mono" style="color:#94a3b8;">--</span>
            <span class="k-sub">${isSimMode ? '輸入上方模擬借款啟用' : '唯讀讀取'}</span>
          </div>
        </div>`;
    }

    const shocks = [-50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50];
    const shockBtnsHtml = shocks.map(v => {
      const cls = v < 0 ? 'is-dn' : (v > 0 ? 'is-up' : 'is-base');
      const lbl = v > 0 ? `+${v}%` : `${v}%`;
      const isAct = (typeof sc === 'number' && sc === v);
      return `<button type="button" class="rk-s-btn ${cls} ${isAct ? 'active' : ''}" onclick="window.EtfMaRadar.setStressScenario(${v})">${lbl}</button>`;
    }).join('');

    const anchorTag = pledge
      ? `基準：$${fmtWan(pledge.mktVal)} · ${pledge.curRatio.toFixed(1)}%`
      : (isSimMode ? '基準：模擬沙盒' : '基準：今日現況');

    const pledgeHtml = `
      <div class="rk-top-card is-stress">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span style="font-weight:800;color:#9a3412;">${isSimMode ? '🧪 模擬質押壓力測試' : '🏦 SYS_09 質押壓力測試'}</span>
            <span class="mono" style="font-size:10px;padding:1px 6px;border-radius:999px;background:#fff;border:1px solid #fed7aa;color:#7c2d12;font-weight:700;">${escHtml(anchorTag)}</span>
            ${isSimMode ? `<label style="display:inline-flex;align-items:center;gap:3px;font-size:10px;color:#7c2d12;font-weight:700;">借款<input type="number" min="0" step="10" value="${simDebtWan > 0 ? simDebtWan : ''}" placeholder="0" onchange="window.EtfMaRadar.setSimDebtWan(this.value)" style="width:50px;padding:1px 4px;border:1px solid #fdba74;border-radius:4px;font-family:'Space Mono',monospace;font-size:10.5px;background:#fff;text-align:right;">萬</label>` : ''}
          </div>
          <span class="mono" style="font-size:10px;color:#7c2d12;font-weight:700;" title="${escHtml(scSubNote)}">${escHtml(scTitle)}</span>
        </div>
        <div class="rk-shock-row">
          ${shockBtnsHtml}
          <span style="display:inline-block;width:1px;height:14px;background:#fdba74;margin:0 3px;"></span>
          <button type="button" class="rk-s-btn is-up ${sc === 'peak' ? 'active' : ''}" onclick="window.EtfMaRadar.setStressScenario('peak')" title="依目前加權回檔反推前一波高點市值">🏔️ 前高還原</button>
          <button type="button" class="rk-s-btn is-dn ${sc === 'trough' ? 'active' : ''}" onclick="window.EtfMaRadar.setStressScenario('trough')" title="從前高還原市值往下扣過去一年真實最大回撤 MDD">📉 MDD 谷底</button>
        </div>
        ${rightBodyHtml}
      </div>`;

    let visible = withRisk.filter(x => state.riskFilter === 'all' || x.riskTier.key === state.riskFilter);
    if (state.riskSort === 'mdd_asc') visible.sort((a, b) => b.metrics.maxDrawdownPct - a.metrics.maxDrawdownPct);
    else if (state.riskSort === 'mdd_desc') visible.sort((a, b) => a.metrics.maxDrawdownPct - b.metrics.maxDrawdownPct);
    else if (state.riskSort === 'cur_dd_asc') visible.sort((a, b) => a.metrics.curDrawdownPct - b.metrics.curDrawdownPct);
    else if (state.riskSort === 'vol_desc') visible.sort((a, b) => b.metrics.annVolPct - a.metrics.annVolPct);
    else visible.sort((a, b) => a.code.localeCompare(b.code));

    const scaleMin = Math.min(-35, ...withRisk.map(x => Number(x.metrics.maxDrawdownPct) || 0));

    const rowsHtml = state.loading && visible.length === 0
      ? `<div style="padding:20px;text-align:center;color:#64748b;font-size:12px;">⏳ ${escHtml(state.progressText || '正在計算近 240 日波動與最大回撤...')}</div>`
      : (visible.length === 0
        ? `<div style="padding:20px;text-align:center;color:#64748b;font-size:12px;">目前條件下無符合標的。</div>`
        : visible.map((it, idx) => {
            const m = it.metrics;
            const mdd = Number(m.maxDrawdownPct) || 0;
            const curDd = Number(m.curDrawdownPct) || 0;
            const vol = Number(m.annVolPct) || 0;
            const ddDays = Number(m.drawdownDays) || 0;
            const rebound = Number(m.reboundNeedPct) || 0;
            const mddWidth = Math.min(100, Math.max(4, (mdd / scaleMin) * 100));
            const curRightPct = Math.min(98, Math.max(2, (curDd / scaleMin) * 100));
            const isShort = m.tradingDaysCount < 240;
            const hasAvg = !it.isWatch && it.myAvg > 0;
            const costCushionPct = hasAvg ? ((m.close - it.myAvg) / it.myAvg) * 100 : 0;
            const cushClr = costCushionPct >= 0 ? '#15803d' : '#be123c';

            return `
              <div class="ma-row">
                <div class="risk-row-main">
                  <div style="display:flex;flex-direction:column;gap:4px;">
                    <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                      <span class="ma-rank">${idx + 1}</span>
                      <span class="mono" style="font-size:14px;font-weight:800;color:#0f172a;">${escHtml(it.code)}</span>
                      ${(it.name && normCode(it.name) !== normCode(it.code)) ? `<span style="font-size:11.5px;color:#475569;font-weight:600;">${escHtml(it.name)}</span>` : ''}
                      ${it.isWatch ? `<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:#f3e8ff;color:#6b21a8;border:1px solid #e9d5ff;font-weight:700;">觀察 <button type="button" onclick="window.EtfMaRadar.removeWatch('${escHtml(it.code)}')" style="border:none;background:none;color:#9333ea;cursor:pointer;font-weight:800;margin-left:2px;" title="移除觀察">×</button></span>` : ''}
                      ${it.isSim ? `<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:#fae8ff;color:#86198f;border:1px solid #f0abfc;font-weight:700;">模擬 ${Math.round((it.shares||0)/1000)}張 <button type="button" onclick="window.EtfMaRadar.removeSimItem('${escHtml(it.code)}')" style="border:none;background:none;color:#a21caf;cursor:pointer;font-weight:800;margin-left:2px;" title="從模擬組合移除">×</button></span>` : ''}
                    </div>
                    <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                      <span class="ma-zone-pill ${it.riskTier.cls}">${it.riskTier.label}</span>
                      ${isShort ? `<span style="font-size:10px;color:#b45309;font-weight:700;">(上市 ${m.tradingDaysCount} 日)</span>` : ''}
                    </div>
                    ${hasAvg ? `<div class="mono" style="font-size:10.5px;color:${cushClr};font-weight:700;">距均價安全墊 ${costCushionPct >= 0 ? '+' : ''}${costCushionPct.toFixed(1)}%</div>` : `<div style="font-size:10.5px;color:#64748b;">尚未建倉</div>`}
                  </div>

                  <div style="display:flex;flex-direction:column;gap:5px;">
                    <div class="mono" style="display:flex;justify-content:space-between;font-size:10.5px;color:#64748b;gap:6px;flex-wrap:wrap;">
                      <span>最大回撤 <strong style="color:#be123c;">${mdd.toFixed(1)}%</strong></span>
                      <span>目前回檔 <strong>${curDd.toFixed(1)}%</strong>${ddDays > 0 ? `（${ddDays} 日）` : '（新高）'}</span>
                      <span>回前高需 <strong>+${rebound.toFixed(1)}%</strong></span>
                    </div>
                    <div class="rk-bar-track" title="粉紅長條為近一年最大回撤幅度，黑點為目前收盤價相對期間高點的回檔位置">
                      <div class="rk-bar-mdd" style="width:${mddWidth.toFixed(1)}%;"></div>
                      <div class="rk-bar-cur" style="right:${curRightPct.toFixed(1)}%;"></div>
                    </div>
                    <div style="display:flex;justify-content:space-between;font-size:10.5px;color:#475569;gap:6px;flex-wrap:wrap;">
                      <span>年化波動率 <strong class="mono">${vol.toFixed(1)}%</strong></span>
                      <span>${curDd <= -20 ? (hasAvg && costCushionPct >= 0 ? '🟡 距高點較深，但仍在獲利墊上' : '📉 深回檔且承壓') : (curDd >= -3 ? '🏔️ 貼近近一年高點' : '↔️ 正常波段震盪')}</span>
                    </div>
                  </div>

                  <div class="ma-spark-box">
                    <div style="display:flex;justify-content:space-between;font-size:10px;font-weight:700;color:#475569;margin-bottom:2px;">
                      <span>回撤曲線（${Math.min(240, m.tradingDaysCount)} 日）</span>
                      <span class="mono" style="color:#be123c;">MDD ${mdd.toFixed(1)}%</span>
                    </div>
                    ${buildDrawdownSvg(m.ddSeries)}
                  </div>
                </div>
              </div>`;
          }).join(''));

    const ds = enriched.map(x => x.metrics && x.metrics.latestDate).filter(Boolean).sort();
    const latestStr = ds.length ? `最新收盤 ${escHtml(ds[ds.length - 1])}` : '近 240 日收盤快取';

    mount.innerHTML = `
      <div class="rk-stress-bar">
        ${leftCardHtml}
        ${pledgeHtml}
      </div>

      ${buildSimEditorHtml('rk')}
      <div class="ma-radar-subbar">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;">
          ${buildPortToggleHtml()}
          <button type="button" class="ma-f-btn ${state.riskFilter === 'all' ? 'active' : ''}" onclick="window.EtfMaRadar.setRiskFilter('all')">全部 (${withRisk.length})</button>
          <button type="button" class="ma-f-btn ${state.riskFilter === 't1' ? 'active' : ''}" onclick="window.EtfMaRadar.setRiskFilter('t1')">極穩 (${cnts.t1})</button>
          <button type="button" class="ma-f-btn ${state.riskFilter === 't2' ? 'active' : ''}" onclick="window.EtfMaRadar.setRiskFilter('t2')">溫和 (${cnts.t2})</button>
          <button type="button" class="ma-f-btn ${state.riskFilter === 't3' ? 'active' : ''}" onclick="window.EtfMaRadar.setRiskFilter('t3')">穩健 (${cnts.t3})</button>
          <button type="button" class="ma-f-btn ${state.riskFilter === 't4' ? 'active' : ''}" onclick="window.EtfMaRadar.setRiskFilter('t4')">偏高 (${cnts.t4})</button>
          <button type="button" class="ma-f-btn is-alert ${state.riskFilter === 't5' ? 'active' : ''}" onclick="window.EtfMaRadar.setRiskFilter('t5')">破洞 (${cnts.t5})</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
          <select onchange="window.EtfMaRadar.setRiskSort(this.value)" style="padding:3px 7px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;font-size:11px;font-weight:600;color:#334155;">
            <option value="mdd_asc" ${state.riskSort === 'mdd_asc' ? 'selected' : ''}>最抗跌優先（MDD 小→大）</option>
            <option value="mdd_desc" ${state.riskSort === 'mdd_desc' ? 'selected' : ''}>破洞最大優先（MDD 大→小）</option>
            <option value="cur_dd_asc" ${state.riskSort === 'cur_dd_asc' ? 'selected' : ''}>目前回檔最深優先</option>
            <option value="vol_desc" ${state.riskSort === 'vol_desc' ? 'selected' : ''}>年化波動 高→低</option>
            <option value="code_asc" ${state.riskSort === 'code_asc' ? 'selected' : ''}>標的代號</option>
          </select>
          <div style="display:inline-flex;align-items:center;gap:3px;">
            <input id="rkRadarWatchInput" type="text" placeholder="加觀察如 00713" onkeydown="if(event.key==='Enter'){window.EtfMaRadar.addWatchFromInput('rkRadarWatchInput');}" style="width:105px;padding:3px 7px;border:1px solid #cbd5e1;border-radius:6px;font-size:11px;font-family:'Space Mono',monospace;text-transform:uppercase;background:#fff;">
            <button type="button" onclick="window.EtfMaRadar.addWatchFromInput('rkRadarWatchInput')" style="padding:3px 8px;border-radius:6px;background:#f3e8ff;color:#6b21a8;border:1px solid #e9d5ff;font-size:11px;font-weight:700;cursor:pointer;">+ 觀察</button>
          </div>
          <button type="button" onclick="window.EtfMaRadar.toggleRiskThresh()" style="padding:3px 8px;border-radius:6px;background:${state.showRiskThresh ? '#1e293b' : '#fff'};color:${state.showRiskThresh ? '#fff' : '#334155'};border:1px solid #cbd5e1;font-size:11px;font-weight:700;cursor:pointer;">⚙ 門檻</button>
          <button type="button" onclick="window.EtfMaRadar.refresh(true)" style="padding:3px 8px;border-radius:6px;background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;font-size:11px;font-weight:700;cursor:pointer;" ${state.loading ? 'disabled' : ''}>${state.loading ? '⏳ 更新中' : '🔄 更新收盤'}</button>
        </div>
      </div>

      ${state.showRiskThresh ? `
      <div class="rk-thresh-panel">
        <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
          <span style="font-weight:800;color:#334155;">預設組：</span>
          ${Object.entries(RISK_PRESETS).map(([k, v]) => `<button type="button" class="rk-s-btn ${th.preset === k ? 'active' : ''}" onclick="window.EtfMaRadar.applyRiskPreset('${k}')">${v.label}</button>`).join('')}
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;" class="mono">
          <span>極穩≥ <input type="number" step="1" value="${th.t1}" onchange="window.EtfMaRadar.setRiskThreshField('t1',this.value)" style="width:46px;padding:1px 4px;border:1px solid #cbd5e1;border-radius:4px;">%</span>
          <span>溫和≥ <input type="number" step="1" value="${th.t2}" onchange="window.EtfMaRadar.setRiskThreshField('t2',this.value)" style="width:46px;padding:1px 4px;border:1px solid #cbd5e1;border-radius:4px;">%</span>
          <span>穩健≥ <input type="number" step="1" value="${th.t3}" onchange="window.EtfMaRadar.setRiskThreshField('t3',this.value)" style="width:46px;padding:1px 4px;border:1px solid #cbd5e1;border-radius:4px;">%</span>
          <span>偏高≥ <input type="number" step="1" value="${th.t4}" onchange="window.EtfMaRadar.setRiskThreshField('t4',this.value)" style="width:46px;padding:1px 4px;border:1px solid #cbd5e1;border-radius:4px;">%</span>
          <span style="color:#be123c;font-weight:700;">(低於為破洞)</span>
        </div>
      </div>` : ''}

      <div class="ma-list">${rowsHtml}</div>
      <div style="margin-top:8px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:10.5px;color:#64748b;padding:0 2px;">
        <span class="mono">目前門檻：極穩 ≥ ${th.t1}% ｜ 溫和 ≥ ${th.t2}% ｜ 穩健 ≥ ${th.t3}% ｜ 偏高 ≥ ${th.t4}% ｜ 破洞 &lt; ${th.t4}%</span>
        <span class="mono">資料來源：FinMind（${latestStr} · 共用年線快取）</span>
      </div>`;
  }

  function render() {
    ensureStyles();
    updateTabBadge();

    const enriched = state.rows
      .filter(r => r.metrics && r.metrics[state.maKey] > 0)
      .map(r => {
        const m = r.metrics;
        const ma = m[state.maKey];
        const bias = ((m.close - ma) / ma) * 100;
        const pr = Math.max(0, Math.min(100, ((m.close - m.low52) / Math.max(0.01, m.high52 - m.low52)) * 100));
        const zone = getZone(bias);
        const rule = getRule(r.code);
        const triggers = evaluateDiscipline(r, rule);
        return { ...r, ma, bias, pr, zone, rule, triggers };
      });

    renderMaTab(enriched);
    renderRiskTab(enriched);
  }

  async function refresh(forceFetch = false) {
    if (state.loading) return;
    loadPrefs();
    state.loading = true;
    state.progressText = '讀取持股與觀察名單...';
    render();

    try {
      const watchList = getWatchlist();
      const targetList = [];
      const seenCodes = new Set();

      if (state.portMode === 'sim') {
        const simList = getSimPortfolio();
        simList.forEach(s => {
          seenCodes.add(s.code);
          targetList.push({
            code: s.code, name: '', shares: s.lots * 1000,
            myAvg: s.avgPrice || 0, heldDays: 0, firstBuyDate: '',
            currentPrice: 0, isWatch: false, isSim: true
          });
        });
      } else {
        const heldMap = await readSys07HoldingsMap();
        Object.values(heldMap).forEach(h => {
          seenCodes.add(h.code);
          targetList.push({ ...h, isWatch: false, isSim: false });
        });
      }
      watchList.forEach(code => {
        if (!seenCodes.has(code)) {
          targetList.push({ code, name: '', shares: 0, myAvg: 0, heldDays: 0, firstBuyDate: '', currentPrice: 0, isWatch: true, isSim: false });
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
        let metrics = (cached && cached.metrics && cached.metrics.reboundNeedPct !== undefined) ? cached.metrics : null;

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
    getRiskTier,
    evaluateDiscipline,
    ensureLoaded,
    refresh,
    render,
    setMaKey(k) { state.maKey = k; savePrefs(); render(); },
    setSort(s) { state.sort = s; savePrefs(); render(); },
    setFilter(f) { state.filter = f; render(); },
    setRiskFilter(f) { state.riskFilter = f; render(); },
    setRiskSort(s) { state.riskSort = s; savePrefs(); render(); },
    toggleRiskThresh() { state.showRiskThresh = !state.showRiskThresh; render(); },
    applyRiskPreset(presetKey) {
      const pr = RISK_PRESETS[presetKey];
      if (!pr) return;
      saveRiskThresholds({ preset: presetKey, t1: pr.t1, t2: pr.t2, t3: pr.t3, t4: pr.t4 });
      render();
    },
    setRiskThreshField(field, val) {
      const cur = getRiskThresholds();
      let num = Number(val);
      if (!Number.isFinite(num)) return;
      if (num > 0) num = -num; // force drawdown thresholds negative
      saveRiskThresholds({ ...cur, preset: 'custom', [field]: num });
      render();
    },
    setStressScenario(v) {
      state.stressScenario = (v === 'peak' || v === 'trough') ? v : (Number(v) || 0);
      render();
    },
    setSimDebtWan(v) { saveSimDebtWan(v); render(); },
    parseTaiwanMoneyText,
    toggleRow(code) { state.openCode = (state.openCode === code) ? '' : code; render(); },
    setRuleField(code, field, val) {
      const cleaned = field === 'maxHoldDays' ? (parseInt(val, 10) || 0) : (String(val).trim() === '' ? '' : Number(val));
      saveRulePatch(code, { [field]: cleaned });
      render();
    },
    applyQuickPct(code, field, avg, pct) {
      const v = Number((avg * (1 + pct / 100)).toFixed(2));
      saveRulePatch(code, { [field]: v });
      render();
    },
    setSimLots(code, val) {
      const c = normCode(code);
      const n = Math.max(0, Number(val) || 0);
      state.simLotsByCode[c] = n;
      render();
      const el = document.querySelector(`.ma-row.open input[type="number"][min="0"][step="1"]`);
      if (el) { el.focus(); const len = el.value.length; try { el.setSelectionRange(len, len); } catch(e){} }
    },
    addWatchFromInput(inputId) {
      const inp = document.getElementById(inputId || 'maRadarWatchInput');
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
    setPortMode(mode) {
      state.portMode = (mode === 'sim') ? 'sim' : 'actual';
      writeLs(PORT_MODE_KEY, state.portMode);
      state.openCode = '';
      refresh(false);
    },
    addSimItem(prefix) {
      const cEl = document.getElementById(`${prefix}SimCode`);
      const lEl = document.getElementById(`${prefix}SimLots`);
      const aEl = document.getElementById(`${prefix}SimAvg`);
      const code = normCode(cEl && cEl.value);
      if (!code || !/^[0-9A-Z]{4,6}$/.test(code)) {
        alert('請輸入正確的台灣 ETF / 股票代號（例如 00713 或 0050）');
        return;
      }
      const lots = Math.max(0, parseFloat(lEl && lEl.value) || 0);
      const avgPrice = Math.max(0, parseFloat(aEl && aEl.value) || 0);
      const cur = getSimPortfolio().filter(x => x.code !== code);
      cur.push({ code, lots, avgPrice });
      saveSimPortfolio(cur);
      if (cEl) cEl.value = '';
      if (aEl) aEl.value = '';
      refresh(false);
    },
    removeSimItem(code) {
      const c = normCode(code);
      saveSimPortfolio(getSimPortfolio().filter(x => x.code !== c));
      refresh(false);
    },
    async cloneActualToSim() {
      const heldMap = await readSys07HoldingsMap();
      const cloned = Object.values(heldMap).map(h => ({
        code: h.code,
        lots: Math.max(0, Math.round((h.shares || 0) / 1000)),
        avgPrice: Number((h.myAvg || 0).toFixed(2))
      }));
      if (cloned.length === 0) {
        alert('目前 SYS_07 尚未偵測到實際庫存持股。');
        return;
      }
      saveSimPortfolio(cloned);
      refresh(false);
    },
    clearSimPortfolio() {
      saveSimPortfolio([]);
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