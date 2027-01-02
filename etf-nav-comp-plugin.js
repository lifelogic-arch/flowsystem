/**
 * FlowSystem 外掛模組：ETF 淨值組成共享庫與失敗手動補登引擎 (Stage 1 v1.1)
 * 檔名：etf-nav-comp-plugin.js
 * 功能：
 *   1. 獨立讀取 ./etf_nav_comp_db.json（不佔用 SYS_08 核心容量與初始化效能）
 *   2. 自動偵測：檔案讀取失敗 / 該標的投信爬蟲失敗 / 標的尚未收錄 / 資料超過 14 天過期
 *   3. 提供一鍵「手動更新平準金現況」彈窗（寫入 localStorage 即時覆寫並觸發水庫看板重算）
 *   4. v1.1 新增 getInventory()：提供「資料來源與收錄清單」顯示資料庫 ②（9 大投信狀態＋已收錄 ETF 清單）
 */
(function (global) {
  'use strict';

  const DB_URL = './etf_nav_comp_db.json';
  const MANUAL_STORAGE_KEY = 'LIFESTYLE_NAV_COMP_MANUAL_V1';
  const STALE_DAYS_THRESHOLD = 14;

  const STAGE1_PROVIDER_ORDER = [
    'yuanta', 'cathay', 'capital', 'fhtrust', 'fubon', 'ctbc', 'kgi', 'ezmoney', 'uob'
  ];

  // 階段一 9 大投信常見標的對照（用於尚未抓到資料時精準提示所屬投信）
  const CODE_TO_PROVIDER = {
    '0050': 'yuanta', '0056': 'yuanta', '00713': 'yuanta', '00850': 'yuanta', '00940': 'yuanta',
    '00679B': 'yuanta', '00720B': 'yuanta', '00751B': 'yuanta',
    '00878': 'cathay', '00881': 'cathay', '00922': 'cathay', '00687B': 'cathay', '00725B': 'cathay',
    '00933B': 'cathay', '00830': 'cathay',
    '00919': 'capital', '00923': 'capital', '00946': 'capital', '00937B': 'capital', '00724B': 'capital', '00756B': 'capital',
    '00929': 'fhtrust', '00712': 'fhtrust', '00768B': 'fhtrust', '00758B': 'fhtrust', '00759B': 'fhtrust',
    '006208': 'fubon', '00692': 'fubon', '00900': 'fubon', '00740B': 'fubon', '00696B': 'fubon', '00662': 'fubon',
    '00891': 'ctbc', '00921': 'ctbc', '00934': 'ctbc', '00772B': 'ctbc', '00773B': 'ctbc', '00795B': 'ctbc', '00948B': 'ctbc',
    '00915': 'kgi', '00938': 'kgi', '00945B': 'kgi', '00950B': 'kgi', '00777B': 'kgi', '009816': 'kgi',
    '00939': 'ezmoney', '00757': 'ezmoney', '00931B': 'ezmoney', '00966B': 'ezmoney', '00981A': 'ezmoney',
    '00918': 'uob', '00959B': 'uob', '00953B': 'uob'
  };

  const PROVIDER_NAMES = {
    yuanta: '元大投信',
    cathay: '國泰投信',
    capital: '群益投信',
    fhtrust: '復華投信',
    fubon: '富邦投信',
    ctbc: '中國信託投信',
    kgi: '凱基投信',
    ezmoney: '統一投信',
    uob: '大華銀投信'
  };

  // 已下市／下櫃清算 ETF 預設基準（與 etf_nav_comp_db.json 頂層 delisted 合併）
  const BUILTIN_DELISTED_MAP = {
    '00986B': { date: '2026-12-18', name: 'FT金融債10+' },
    '00790B': { date: '2025-04-16', name: '復華次順位金融債' }
  };

  let dbCache = null;
  let dbLoadingPromise = null;
  let dbLoadError = null;
  let lastFetchTs = 0;

  function normCode(code) {
    return String(code || '').trim().toUpperCase();
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function daysBetween(isoDateStr) {
    if (!isoDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(isoDateStr)) return null;
    const t = new Date(isoDateStr + 'T00:00:00').getTime();
    if (!Number.isFinite(t)) return null;
    return Math.floor((Date.now() - t) / 86400000);
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function loadManualMap() {
    try {
      const raw = global.localStorage && global.localStorage.getItem(MANUAL_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveManualMap(map) {
    try {
      const raw = JSON.stringify(map || {});
      if (global.localStorage) {
        global.localStorage.setItem(MANUAL_STORAGE_KEY, raw);
      }
      if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
        Promise.resolve(global.AppStorage.setItem(MANUAL_STORAGE_KEY, raw)).catch(() => {});
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  async function load(forceRefresh) {
    if (dbCache && !forceRefresh) return dbCache;
    if (dbLoadingPromise && !forceRefresh) return dbLoadingPromise;

    const url = forceRefresh ? `${DB_URL}?t=${Date.now()}` : DB_URL;
    dbLoadingPromise = (async () => {
      try {
        const res = await fetch(url, { cache: forceRefresh ? 'no-store' : 'no-cache' });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} (${res.statusText || '讀取失敗'})`);
        }
        const json = await res.json();
        if (!json || typeof json !== 'object' || !json.items) {
          throw new Error('JSON 結構異常（缺少 items 欄位）');
        }
        dbCache = json;
        dbLoadError = null;
        lastFetchTs = Date.now();
        return dbCache;
      } catch (err) {
        dbLoadError = (err && err.message) ? err.message : '無法連線至 etf_nav_comp_db.json';
        return null;
      } finally {
        dbLoadingPromise = null;
      }
    })();

    return dbLoadingPromise;
  }

  function getManualOverride(code) {
    const c = normCode(code);
    if (!c) return null;
    const map = loadManualMap();
    const rec = map[c];
    if (!rec || typeof rec !== 'object') return null;
    return rec;
  }

  function setManualOverride(code, payload) {
    const c = normCode(code);
    if (!c) return false;
    const map = loadManualMap();
    const bVal = (payload.incomeBuf !== '' && payload.incomeBuf != null && Number.isFinite(Number(payload.incomeBuf))) ? Number(payload.incomeBuf) : null;
    const cVal = (payload.capBuf !== '' && payload.capBuf != null && Number.isFinite(Number(payload.capBuf))) ? Number(payload.capBuf) : null;
    const faceVal = (payload.face !== '' && payload.face != null && Number.isFinite(Number(payload.face))) ? Number(payload.face) : null;
    const navVal = (payload.nav !== '' && payload.nav != null && Number.isFinite(Number(payload.nav))) ? Number(payload.nav) : null;
    const dt = (payload.date && /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date).trim())) ? String(payload.date).trim() : todayIso();

    map[c] = {
      code: c,
      incomeBuf: bVal,
      capBuf: cVal,
      face: faceVal,
      nav: navVal,
      date: dt,
      updatedAt: new Date().toISOString(),
      source: 'manual_override'
    };
    return saveManualMap(map);
  }

  function clearManualOverride(code) {
    const c = normCode(code);
    if (!c) return false;
    const map = loadManualMap();
    if (map[c]) {
      delete map[c];
      return saveManualMap(map);
    }
    return true;
  }

  function getDelistedMap() {
    const out = {};
    Object.keys(BUILTIN_DELISTED_MAP).forEach((k) => {
      out[k] = Object.assign({}, BUILTIN_DELISTED_MAP[k]);
    });
    if (dbCache && dbCache.delisted && typeof dbCache.delisted === 'object') {
      Object.keys(dbCache.delisted).forEach((rawCode) => {
        const c = normCode(rawCode);
        const v = dbCache.delisted[rawCode];
        if (!c || !v) return;
        out[c] = typeof v === 'string'
          ? { date: v, name: '' }
          : { date: String(v.date || v.delistedDate || ''), name: String(v.name || '') };
      });
    }
    if (dbCache && dbCache.items && typeof dbCache.items === 'object') {
      Object.keys(dbCache.items).forEach((rawCode) => {
        const it = dbCache.items[rawCode];
        if (!it || !it.delisted) return;
        const c = normCode(it.code || rawCode);
        if (!c) return;
        out[c] = {
          date: String(it.delistedDate || (out[c] && out[c].date) || ''),
          name: String(it.name || (out[c] && out[c].name) || '')
        };
      });
    }
    return out;
  }

  function isDelisted(code) {
    const c = normCode(code);
    if (!c) return false;
    return !!getDelistedMap()[c];
  }

  function getDelistedInfo(code) {
    const c = normCode(code);
    if (!c) return null;
    return getDelistedMap()[c] || null;
  }

  function getDbItem(code) {
    const c = normCode(code);
    if (!c || !dbCache || !dbCache.items) return null;
    return dbCache.items[c] || null;
  }

  function getLatest(code) {
    const c = normCode(code);
    if (!c) return null;
    const manual = getManualOverride(c);
    const dbItem = getDbItem(c);

    if (manual && (manual.incomeBuf !== null || manual.capBuf !== null)) {
      return {
        code: c,
        b: manual.incomeBuf,
        c: manual.capBuf,
        face: manual.face,
        price: manual.nav || (dbItem ? dbItem.nav : 0) || 0,
        date: manual.date || todayIso(),
        label: `手動補登 ${manual.date || todayIso()}`,
        isManual: true,
        source: 'manual_override'
      };
    }

    const parseOptNum = (v) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) ? Number(v) : null;
    if (dbItem && (parseOptNum(dbItem.incomeBuf) !== null || parseOptNum(dbItem.capBuf) !== null)) {
      const bVal = parseOptNum(dbItem.incomeBuf);
      const cVal = parseOptNum(dbItem.capBuf);
      const navVal = parseOptNum(dbItem.nav) || 0;
      const dt = dbItem.date || (dbCache && dbCache.updatedAt) || '';
      return {
        code: c,
        b: bVal,
        c: cVal,
        face: parseOptNum(dbItem.face),
        price: navVal,
        date: dt,
        label: `外掛共享庫 ${dt || '現況'}`,
        providerName: dbItem.providerName || PROVIDER_NAMES[dbItem.provider] || '',
        isManual: false,
        source: dbItem.source || 'nav_comp_db'
      };
    }

    return null;
  }

  /**
   * 回傳「資料庫 ②：平準金與淨值組成外掛庫」完整收錄清單與 9 大投信即時狀態
   */

  function getHistoryMap(code) {
    const dbItem = getDbItem(code);
    if (!dbItem || !dbItem.history || typeof dbItem.history !== 'object') return {};
    const out = {};
    Object.keys(dbItem.history).forEach(ym => {
      const h = dbItem.history[ym];
      if (!h || typeof h !== 'object') return;
      const bVal = (h.incomeBuf !== null && h.incomeBuf !== undefined && h.incomeBuf !== '' && Number.isFinite(Number(h.incomeBuf))) ? Number(h.incomeBuf) : null;
      const cVal = (h.capBuf !== null && h.capBuf !== undefined && h.capBuf !== '' && Number.isFinite(Number(h.capBuf))) ? Number(h.capBuf) : null;
      if (bVal === null && cVal === null) return;
      out[ym] = {
        ym,
        date: h.date || '',
        b: bVal,
        c: cVal,
        face: Number.isFinite(Number(h.face)) ? Number(h.face) : null,
        nav: Number.isFinite(Number(h.nav)) ? Number(h.nav) : null,
        source: h.source || 'nav_comp_history'
      };
    });
    return out;
  }

  function getHistorySnapshot(code, ym) {
    const map = getHistoryMap(code);
    return map[String(ym || '').trim()] || null;
  }

  function getInventory(opts) {
    const includeDelisted = !!(opts && opts.includeDelisted);
    const delistedMap = getDelistedMap();
    const manualMap = loadManualMap();
    const dbProviders = (dbCache && dbCache.providers) || {};
    const providers = STAGE1_PROVIDER_ORDER.map((pid) => {
      const p = dbProviders[pid] || {};
      return {
        id: pid,
        name: p.name || PROVIDER_NAMES[pid] || pid,
        status: p.status || (dbLoadError ? 'error' : 'pending'),
        updatedAt: p.updatedAt || '',
        count: Number(p.count || 0),
        error: p.error || ''
      };
    });

    const mergedMap = {};
    if (dbCache && dbCache.items) {
      Object.keys(dbCache.items).forEach((rawCode) => {
        const it = dbCache.items[rawCode];
        if (!it) return;
        const c = normCode(it.code || rawCode);
        const dlInfo = delistedMap[c] || null;
        if (dlInfo && !includeDelisted) return;
        mergedMap[c] = {
          code: c,
          name: it.name || '',
          provider: it.provider || CODE_TO_PROVIDER[c] || '',
          providerName: it.providerName || PROVIDER_NAMES[it.provider || CODE_TO_PROVIDER[c]] || '共享庫',
          date: it.date || (dbCache && dbCache.updatedAt) || '',
          incomeBuf: (it.incomeBuf !== null && it.incomeBuf !== undefined && Number.isFinite(Number(it.incomeBuf))) ? Number(it.incomeBuf) : null,
          capBuf: (it.capBuf !== null && it.capBuf !== undefined && Number.isFinite(Number(it.capBuf))) ? Number(it.capBuf) : null,
          nav: (it.nav !== null && it.nav !== undefined && Number.isFinite(Number(it.nav))) ? Number(it.nav) : null,
          isManual: false,
          delisted: !!dlInfo,
          delistedDate: dlInfo ? (dlInfo.date || '') : '',
          source: it.source || 'nav_comp_db'
        };
      });
    }

    Object.keys(manualMap).forEach((rawCode) => {
      const m = manualMap[rawCode];
      if (!m || (m.incomeBuf == null && m.capBuf == null)) return;
      const c = normCode(m.code || rawCode);
      const base = mergedMap[c] || {};
      const pid = base.provider || CODE_TO_PROVIDER[c] || '';
      mergedMap[c] = {
        code: c,
        name: base.name || '',
        provider: pid,
        providerName: base.providerName || PROVIDER_NAMES[pid] || '手動補登',
        date: m.date || todayIso(),
        incomeBuf: m.incomeBuf,
        capBuf: m.capBuf,
        nav: m.nav != null ? m.nav : (base.nav != null ? base.nav : null),
        isManual: true,
        source: 'manual_override'
      };
    });

    const items = Object.values(mergedMap).sort((a, b) => a.code.localeCompare(b.code));
    const okProviderCount = providers.filter(p => p.status === 'ok').length;
    return {
      dbLoaded: !!dbCache,
      dbUpdatedAt: (dbCache && dbCache.updatedAt) || '',
      dbLoadError,
      providers,
      okProviderCount,
      totalProviderCount: providers.length,
      items,
      manualCount: items.filter(it => it.isManual).length
    };
  }

  function getStatus(code, hasSys08ManualCards) {
    const c = normCode(code);
    const manual = getManualOverride(c);
    const dbItem = getDbItem(c);
    const pid = (dbItem && dbItem.provider) || CODE_TO_PROVIDER[c] || null;
    const providerObj = (pid && dbCache && dbCache.providers) ? dbCache.providers[pid] : null;
    const providerName = (providerObj && providerObj.name) || (pid && PROVIDER_NAMES[pid]) || '該標的投信';

    if (manual && (manual.incomeBuf !== null || manual.capBuf !== null)) {
      return {
        level: 'manual',
        needsAttention: false,
        title: `已套用手動補登現況（${manual.date}）`,
        detail: `收益平準金 B $${manual.incomeBuf ?? '--'} / 資本損益平準金 C $${manual.capBuf ?? '--'}`,
        dbUpdatedAt: (dbCache && dbCache.updatedAt) || '',
        providerName
      };
    }

    if (dbLoadError) {
      return {
        level: 'error',
        needsAttention: true,
        title: '淨值組成共享庫（etf_nav_comp_db.json）讀取失敗',
        detail: `原因：${dbLoadError}。你可以先點右側「手動更新現況」立即補登 ${c} 的 B / C 數值。`,
        dbUpdatedAt: '',
        providerName
      };
    }

    if (!dbCache) {
      return {
        level: 'loading',
        needsAttention: false,
        title: '正在載入淨值組成共享庫…',
        detail: '',
        dbUpdatedAt: '',
        providerName
      };
    }

    if (providerObj && (providerObj.status === 'error' || providerObj.status === 'pending')) {
      const isPending = providerObj.status === 'pending';
      return {
        level: 'warn',
        needsAttention: !hasSys08ManualCards || !dbItem,
        title: isPending
          ? `${providerName} 尚未執行首次自動抓取`
          : `${providerName} 最近一次自動抓取失敗`,
        detail: providerObj.error || `請先點「手動更新現況」補登 ${c} 的最新 B / C，或至 GitHub Actions 手動觸發 NAV_COMP。`,
        dbUpdatedAt: dbCache.updatedAt || '',
        providerName
      };
    }

    if (!dbItem && !hasSys08ManualCards) {
      return {
        level: 'warn',
        needsAttention: true,
        title: `外掛共享庫尚未收錄 ${c} 的淨值組成`,
        detail: `目前無法自動帶入收益平準金 (B) 與資本損益平準金 (C)，建議先點「手動更新現況」直接輸入最新官網數字。`,
        dbUpdatedAt: dbCache.updatedAt || '',
        providerName
      };
    }

    const refDate = (dbItem && dbItem.date) || dbCache.updatedAt || '';
    const ageDays = daysBetween(refDate);
    if (ageDays !== null && ageDays > STALE_DAYS_THRESHOLD && !hasSys08ManualCards) {
      return {
        level: 'warn',
        needsAttention: true,
        title: `外掛共享庫資料已超過 ${ageDays} 天未更新（基準日 ${refDate}）`,
        detail: `可能因投信官網改版或排程未執行，建議先手動更新 ${c} 現況或至 GitHub Actions 檢查 NAV_COMP。`,
        dbUpdatedAt: dbCache.updatedAt || '',
        providerName
      };
    }

    return {
      level: 'ok',
      needsAttention: false,
      title: `外掛共享庫正常（${dbCache.updatedAt || refDate}）`,
      detail: '',
      dbUpdatedAt: dbCache.updatedAt || '',
      providerName
    };
  }

  function openManualModal(code, defaults, onSaved) {
    const c = normCode(code);
    if (!c || typeof document === 'undefined') return;

    const existing = document.getElementById('etfNavCompManualModal');
    if (existing) existing.remove();

    const manual = getManualOverride(c);
    const dbItem = getDbItem(c);
    const initB = (manual && manual.incomeBuf != null) ? manual.incomeBuf : ((defaults && defaults.b != null) ? defaults.b : (dbItem && dbItem.incomeBuf != null ? dbItem.incomeBuf : ''));
    const initC = (manual && manual.capBuf != null) ? manual.capBuf : ((defaults && defaults.c != null) ? defaults.c : (dbItem && dbItem.capBuf != null ? dbItem.capBuf : ''));
    const initFace = (manual && manual.face != null) ? manual.face : (dbItem && dbItem.face != null ? dbItem.face : '15');
    const initNav = (manual && manual.nav != null) ? manual.nav : ((defaults && defaults.price > 0) ? defaults.price : (dbItem && dbItem.nav != null ? dbItem.nav : ''));
    const initDate = (manual && manual.date) ? manual.date : todayIso();
    const hasManual = !!manual;

    const wrap = document.createElement('div');
    wrap.id = 'etfNavCompManualModal';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.48);backdrop-filter:blur(2px);display:flex;align-items:center;justify-content:center;padding:16px;';
    wrap.innerHTML = `
      <div style="width:100%;max-width:440px;background:#ffffff;border-radius:14px;border:1px solid #d5e2da;box-shadow:0 18px 42px rgba(15,23,42,0.22);overflow:hidden;font-family:system-ui,-apple-system,sans-serif;">
        <div style="padding:14px 18px;background:linear-gradient(135deg,#f4faf6,#eef4f8);border-bottom:1px solid #d9e6df;display:flex;align-items:center;justify-content:space-between;">
          <div>
            <div style="font-size:14px;font-weight:800;color:#1e293b;">✏️ 手動更新淨值組成現況（${escapeHtml(c)}）</div>
            <div style="font-size:11px;color:#64748b;margin-top:2px;">抓檔失敗或尚未收錄時，可在此直接補登官網 B / C 數字並即時套用</div>
          </div>
          <button type="button" id="ncmCloseBtn" style="border:none;background:transparent;font-size:18px;color:#64748b;cursor:pointer;padding:2px 6px;">✕</button>
        </div>
        <div style="padding:16px 18px;display:flex;flex-direction:column;gap:11px;">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:700;color:#24573b;">
              <span>收益平準金 B（元）</span>
              <input id="ncmInputB" type="number" step="0.01" placeholder="例如 1.68" value="${escapeHtml(initB)}" style="padding:7px 10px;border:1px solid #b9d9c6;border-radius:8px;font-family:monospace;font-size:13px;font-weight:700;color:#1e293b;">
            </label>
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:700;color:#334155;">
              <span>資本損益平準金 C（元）</span>
              <input id="ncmInputC" type="number" step="0.01" placeholder="例如 15.93" value="${escapeHtml(initC)}" style="padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;font-family:monospace;font-size:13px;font-weight:700;color:#1e293b;">
            </label>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr 1.2fr;gap:10px;">
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:600;color:#475569;">
              <span>基本面額 A</span>
              <input id="ncmInputFace" type="number" step="0.01" placeholder="15" value="${escapeHtml(initFace)}" style="padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px;font-family:monospace;font-size:12px;">
            </label>
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:600;color:#475569;">
              <span>參考淨值（選填）</span>
              <input id="ncmInputNav" type="number" step="0.01" placeholder="自動" value="${escapeHtml(initNav)}" style="padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px;font-family:monospace;font-size:12px;">
            </label>
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:600;color:#475569;">
              <span>資料日期</span>
              <input id="ncmInputDate" type="date" value="${escapeHtml(initDate)}" style="padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px;font-family:monospace;font-size:11.5px;">
            </label>
          </div>
          <div style="font-size:11px;color:#64748b;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;line-height:1.5;">
            儲存後會存在本機瀏覽器並<strong>優先套用至上方 10 張 KPI 看板</strong>；日後 GitHub Actions 抓檔恢復正常時，可隨時按「清除手動覆寫」切回自動更新。
          </div>
        </div>
        <div style="padding:12px 18px;background:#f8fafc;border-top:1px solid #e2e8f0;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
          <div style="display:flex;gap:6px;">
            ${hasManual ? '<button type="button" id="ncmClearBtn" style="padding:6px 10px;border-radius:8px;border:1px solid #fecdd3;background:#fff1f2;color:#be123c;font-size:11.5px;font-weight:700;cursor:pointer;">🗑️ 清除手動覆寫</button>' : ''}
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" id="ncmCancelBtn" style="padding:6px 12px;border-radius:8px;border:1px solid #cbd5e1;background:#ffffff;color:#475569;font-size:12px;font-weight:700;cursor:pointer;">取消</button>
            <button type="button" id="ncmSaveBtn" style="padding:6px 14px;border-radius:8px;border:1px solid #86efac;background:#dcfce7;color:#166534;font-size:12px;font-weight:800;cursor:pointer;">💾 儲存並立即套用</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    document.getElementById('ncmCloseBtn').onclick = close;
    document.getElementById('ncmCancelBtn').onclick = close;

    const clearBtn = document.getElementById('ncmClearBtn');
    if (clearBtn) {
      clearBtn.onclick = () => {
        clearManualOverride(c);
        close();
        if (typeof onSaved === 'function') onSaved();
      };
    }

    document.getElementById('ncmSaveBtn').onclick = () => {
      const bVal = document.getElementById('ncmInputB').value.trim();
      const cVal = document.getElementById('ncmInputC').value.trim();
      if (bVal === '' && cVal === '') {
        alert('請至少輸入「收益平準金 B」或「資本損益平準金 C」其中一項。');
        return;
      }
      setManualOverride(c, {
        incomeBuf: bVal,
        capBuf: cVal,
        face: document.getElementById('ncmInputFace').value.trim(),
        nav: document.getElementById('ncmInputNav').value.trim(),
        date: document.getElementById('ncmInputDate').value.trim()
      });
      close();
      if (typeof onSaved === 'function') onSaved();
    };
  }

  const EtfNavCompPlugin = {
    version: '1.3',
    load,
    getLatest,
    getStatus,
    getInventory,
    getDelistedMap,
    isDelisted,
    getDelistedInfo,
    getHistoryMap,
    getHistorySnapshot,
    getManualOverride,
    setManualOverride,
    clearManualOverride,
    openManualModal,
    getDbMeta: () => ({
      loaded: !!dbCache,
      updatedAt: (dbCache && dbCache.updatedAt) || '',
      error: dbLoadError,
      itemCount: (dbCache && dbCache.items) ? Object.keys(dbCache.items).length : 0,
      delistedCount: Object.keys(getDelistedMap()).length,
      lastFetchTs
    })
  };

  global.EtfNavCompPlugin = EtfNavCompPlugin;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EtfNavCompPlugin;
  }
})(typeof window !== 'undefined' ? window : globalThis);