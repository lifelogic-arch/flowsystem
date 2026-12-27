/* ============================================================================
 * etf-allocation-hub.js (v1.0)
 * INDEX 第五頁籤：🧩 持股去向與息債稅務總覽（整合 Tab 5 + 輕量 Tab 6）
 * - 唯讀整合 SYS_07（總張數／市值）、SYS_09（質押擔保張數／質押年息）、SYS_08（預估年股息／54C%）
 * - 不修改任何既有系統結構；借券出借張數獨立儲存於 localStorage
 * ============================================================================ */
(function (global) {
  'use strict';

  const LEND_KEY = 'FLOWSYSTEM_ETF_ALLOC_LENDING_V1';
  const MA_CACHE_KEY = 'FLOWSYSTEM_ETF_MA_RADAR_CACHE_V1';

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
  const NON_DIV_CODES = new Set(['009816', '009826']);

  let state = {
    filter: 'all', // all | pledged | free | lent
    sort: 'weight_desc',
    rows: [],
    totalAnnualInt: 0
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
      if (global.localStorage) global.localStorage.setItem(key, JSON.stringify(val));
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

  function parseTaiwanMoneyText(txt) {
    const s = String(txt || '').replace(/[,$\s元約]/g, '');
    if (!s || s === '--') return 0;
    const m = s.match(/^(-?\d+(?:\.\d+)?)(億|萬)?$/);
    if (!m) return 0;
    const num = parseFloat(m[1]);
    if (!Number.isFinite(num)) return 0;
    if (m[2] === '億') return num * 1e8;
    if (m[2] === '萬') return num * 1e4;
    return num;
  }

  function fmtWan(v) {
    const abs = Math.abs(Number(v) || 0);
    if (abs >= 10000) return `${(abs / 10000).toFixed(1)} 萬`;
    return Math.round(abs).toLocaleString();
  }

  function ensureStyles() {
    if (typeof document === 'undefined' || document.getElementById('etfAllocHubStyles')) return;
    const st = document.createElement('style');
    st.id = 'etfAllocHubStyles';
    st.textContent = `
      .al-top-grid {
        display:grid; grid-template-columns:repeat(3,1fr); gap:10px; margin-bottom:10px;
      }
      @media (max-width: 860px) { .al-top-grid { grid-template-columns:1fr; } }
      .al-kpi-card {
        padding:10px 12px; border-radius:10px; border:1px solid #e2e8f0;
        background:#f8fafc; display:flex; flex-direction:column; gap:6px; font-size:11px;
      }
      .al-kpi-card.is-blue { background:linear-gradient(135deg,#f8fafc 0%,#eff6ff 100%); border-color:#bfdbfe; }
      .al-kpi-card.is-green { background:linear-gradient(135deg,#f8fafc 0%,#f0fdf4 100%); border-color:#bbf7d0; }
      .al-stack-bar {
        display:flex; height:14px; border-radius:999px; overflow:hidden;
        background:#e2e8f0; border:1px solid #cbd5e1; width:100%;
      }
      .al-seg-free   { background:#86efac; }
      .al-seg-pledge { background:#fdba74; }
      .al-seg-lent   { background:#93c5fd; }
      .al-row-main {
        display:grid; grid-template-columns:210px 1fr 235px; gap:14px;
        align-items:center; padding:10px 13px;
      }
      @media (max-width: 860px) { .al-row-main { grid-template-columns:1fr; gap:10px; } }
      .al-pill {
        display:inline-flex; align-items:center; gap:3px; padding:1px 7px; border-radius:999px;
        font-size:10px; font-weight:700; white-space:nowrap;
      }
      .al-p-ok   { background:#dcfce7; color:#15803d; border:1px solid #86efac; }
      .al-p-warn { background:#fee2e2; color:#b91c1c; border:1px solid #fca5a5; }
      .al-p-free { background:#ecfdf5; color:#047857; border:1px solid #6ee7b7; }
      .al-p-nodv { background:#f1f5f9; color:#475569; border:1px solid #cbd5e1; }
      .al-lend-inp {
        width:46px; padding:1px 4px; border:1px solid #93c5fd; border-radius:5px;
        font-family:'Space Mono',monospace; font-size:10.5px; font-weight:700;
        color:#1d4ed8; background:#fff; text-align:center;
      }
    `;
    document.head.appendChild(st);
  }

  // 純函式：計算單檔持股去向（自由現股 / 質押 / 借券）
  function computeAllocation(totalLots, pledgedLots, lentLots) {
    const tot = Math.max(0, Number(totalLots) || 0);
    const p = Math.max(0, Math.min(tot, Number(pledgedLots) || 0));
    const l = Math.max(0, Math.min(Math.max(0, tot - p), Number(lentLots) || 0));
    const free = Math.max(0, tot - p - l);
    return { totalLots: tot, freeLots: free, pledgedLots: p, lentLots: l };
  }

  // 唯讀解析 SYS_09 DOM 或 localStorage，抓出各標的質押張數與年息
  function readSys09PledgeByCode() {
    const byCode = {};
    let totalAnnualInt = 0;

    if (typeof document !== 'undefined') {
      const pill = document.getElementById('kpiPledgeAnnualIntPill');
      if (pill) {
        const m = String(pill.textContent || '').match(/\$([\d,]+(?:\.\d+)?)/);
        if (m) totalAnnualInt = parseFloat(m[1].replace(/,/g, '')) || 0;
      }
      const card = document.getElementById('kpiCardPledge');
      if (card) {
        const text = card.innerText || card.textContent || '';
        // 匹配如「質押 2 (00919-75張)」並嘗試擷取該區塊之預估年息
        const re = /\(([0-9A-Z]{4,6})\s*[-－]\s*(\d+(?:\.\d+)?)\s*張\)/gi;
        const hits = [];
        let m;
        while ((m = re.exec(text)) !== null) {
          hits.push({ code: normCode(m[1]), lots: parseFloat(m[2]) || 0, idx: m.index });
        }
        hits.forEach((h, i) => {
          const nextIdx = (i + 1 < hits.length) ? hits[i + 1].idx : text.length;
          const chunk = text.slice(h.idx, Math.min(text.length, nextIdx, h.idx + 350));
          const intMatch = chunk.match(/預估年息[^\d$]*\$?([\d,]+(?:\.\d+)?)/);
          const annInt = intMatch ? (parseFloat(intMatch[1].replace(/,/g, '')) || 0) : 0;
          if (!byCode[h.code]) byCode[h.code] = { lots: 0, annualInt: 0 };
          byCode[h.code].lots += h.lots;
          byCode[h.code].annualInt += annInt;
        });
      }
    }

    const sumByCodeInt = Object.values(byCode).reduce((a, b) => a + b.annualInt, 0);
    if (totalAnnualInt <= 0 && sumByCodeInt > 0) totalAnnualInt = sumByCodeInt;
    return { byCode, totalAnnualInt };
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

  function buildSys08DivMap(sys08) {
    const out = {};
    const src = sys08 || (typeof global._lastSys08ForDivCal !== 'undefined' ? global._lastSys08ForDivCal : null);
    if (src && Array.isArray(src.targets)) {
      src.targets.forEach(t => {
        if (!t) return;
        const c = normCode(t.code || t.symbol);
        if (!c) return;
        const freq = parseFloat(t.freq || t.frequency) || (Array.isArray(t.payMonths) && t.payMonths.length ? t.payMonths.length : 4);
        const perShare = parseFloat(t.estDivPerShare || t.dividendPerShare || t.latestDiv || 0) || 0;
        const pct54C = parseFloat(t.ratio54C || t.pct54C || t.dividend54CRatio || 0) || 0;
        out[c] = { freq, perShare, annualPerShare: perShare * freq, pct54C };
      });
    }
    // Complement from EtfFillGapMonitor if available
    if (global.EtfFillGapMonitor && typeof global.EtfFillGapMonitor.getLatestItems === 'function') {
      global.EtfFillGapMonitor.getLatestItems().forEach(it => {
        const c = normCode(it && it.code);
        if (!c) return;
        if (!out[c] && parseFloat(it.divAmount) > 0) {
          const freq = parseFloat(it.freq) || 4;
          out[c] = { freq, perShare: parseFloat(it.divAmount), annualPerShare: parseFloat(it.divAmount) * freq, pct54C: 0 };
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

      const isNonDiv = NON_DIV_CODES.has(code);
      const dInfo = divMap[code] || null;
      const annualDiv = (!isNonDiv && dInfo && dInfo.annualPerShare > 0) ? (h.shares * dInfo.annualPerShare) : 0;
      const tax54C = (!isNonDiv && dInfo && dInfo.pct54C > 0) ? dInfo.pct54C : 0;
      const tax54CAmt = annualDiv * (tax54C / 100);

      return {
        code,
        name,
        price,
        shares: h.shares,
        mktVal,
        alloc,
        pledgeAnnualInt: pInfo.annualInt,
        isNonDiv,
        annualDiv,
        tax54C,
        tax54CAmt
      };
    });

    state.rows = rows;
    state.totalAnnualInt = totalAnnualInt;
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
    const totalLotsAll = state.rows.reduce((a, b) => a + b.alloc.totalLots, 0);
    const freeLotsAll = state.rows.reduce((a, b) => a + b.alloc.freeLots, 0);
    const pledgeLotsAll = state.rows.reduce((a, b) => a + b.alloc.pledgedLots, 0);
    const lentLotsAll = state.rows.reduce((a, b) => a + b.alloc.lentLots, 0);
    const totalDiv = state.rows.reduce((a, b) => a + b.annualDiv, 0);
    const total54C = state.rows.reduce((a, b) => a + b.tax54CAmt, 0);
    const totalInt = state.totalAnnualInt || state.rows.reduce((a, b) => a + b.pledgeAnnualInt, 0);
    const covRatio = totalInt > 0 ? (totalDiv / totalInt) : 0;

    const sortedByMkt = [...state.rows].sort((a, b) => b.mktVal - a.mktVal);
    const top1 = sortedByMkt[0];
    const top1Pct = (top1 && totalMkt > 0) ? (top1.mktVal / totalMkt) * 100 : 0;

    const freePctAll = totalLotsAll > 0 ? (freeLotsAll / totalLotsAll) * 100 : 0;
    const pledgePctAll = totalLotsAll > 0 ? (pledgeLotsAll / totalLotsAll) * 100 : 0;
    const lentPctAll = totalLotsAll > 0 ? (lentLotsAll / totalLotsAll) * 100 : 0;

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

          let statusHtml = '';
          if (r.isNonDiv) {
            statusHtml = `<span class="al-pill al-p-nodv">累積型不配息</span>`;
          } else if (r.alloc.pledgedLots <= 0) {
            statusHtml = `<span class="al-pill al-p-free">🌱 純現股無負擔</span>`;
          } else if (r.annualDiv > 0 && r.pledgeAnnualInt > 0 && r.annualDiv >= r.pledgeAnnualInt) {
            statusHtml = `<span class="al-pill al-p-ok">✅ 息可抵債</span>`;
          } else if (r.pledgeAnnualInt > 0 && r.annualDiv < r.pledgeAnnualInt) {
            statusHtml = `<span class="al-pill al-p-warn">⚠️ 息不抵債</span>`;
          } else {
            statusHtml = `<span class="al-pill al-p-nodv">質押擔保中</span>`;
          }

          return `
            <div class="ma-row">
              <div class="al-row-main">
                <div style="display:flex;flex-direction:column;gap:3px;">
                  <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                    <span class="ma-rank">${idx + 1}</span>
                    <span class="mono" style="font-size:14px;font-weight:800;color:#0f172a;">${escHtml(r.code)}</span>
                    ${r.name ? `<span style="font-size:11.5px;color:#475569;font-weight:600;">${escHtml(r.name)}</span>` : ''}
                  </div>
                  <div class="mono" style="font-size:12px;font-weight:700;color:#1e293b;">
                    $${fmtWan(r.mktVal)} <span style="font-size:10.5px;color:#64748b;">(${wt.toFixed(1)}%)</span>
                  </div>
                  <div class="mono" style="font-size:10.5px;color:#64748b;">
                    共 ${r.alloc.totalLots.toFixed(r.alloc.totalLots % 1 === 0 ? 0 : 1)} 張 · 現價 $${r.price.toFixed(2)}
                  </div>
                </div>

                <div style="display:flex;flex-direction:column;gap:5px;">
                  <div class="al-stack-bar" title="綠色：自由現股｜橘色：質押擔保｜藍色：借券出借">
                    <div class="al-seg-free" style="width:${fW.toFixed(1)}%;"></div>
                    <div class="al-seg-pledge" style="width:${pW.toFixed(1)}%;"></div>
                    <div class="al-seg-lent" style="width:${lW.toFixed(1)}%;"></div>
                  </div>
                  <div class="mono" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;font-size:10.5px;color:#475569;">
                    <span>
                      <strong style="color:#15803d;">自由 ${r.alloc.freeLots.toFixed(0)}</strong> ｜
                      <strong style="color:#c2410c;">質押 ${r.alloc.pledgedLots.toFixed(0)}</strong> ｜
                      <strong style="color:#1d4ed8;">借券 ${r.alloc.lentLots.toFixed(0)}</strong>
                    </span>
                    <label style="display:inline-flex;align-items:center;gap:4px;font-size:10px;color:#1d4ed8;font-weight:700;">
                      記借券
                      <input type="number" min="0" step="1" max="${Math.max(0, Math.floor(r.alloc.totalLots - r.alloc.pledgedLots))}" value="${r.alloc.lentLots > 0 ? r.alloc.lentLots : ''}" placeholder="0" class="al-lend-inp" onchange="window.EtfAllocationHub.updateLending('${escHtml(r.code)}', this.value)">
                      張
                    </label>
                  </div>
                </div>

                <div style="display:flex;flex-direction:column;gap:3px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:6px 9px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                    ${statusHtml}
                    <span class="mono" style="font-size:10px;color:#64748b;">${r.isNonDiv ? '免稅' : (r.tax54C > 0 ? `54C ${r.tax54C.toFixed(0)}%` : '配息試算')}</span>
                  </div>
                  <div class="mono" style="font-size:10.5px;color:#334155;display:flex;justify-content:space-between;">
                    <span>年股息 <strong>$${fmtWan(r.annualDiv)}</strong></span>
                    <span>質押息 <strong style="color:#c2410c;">$${fmtWan(r.pledgeAnnualInt)}</strong></span>
                  </div>
                  <div class="mono" style="font-size:10px;color:${netCf >= 0 ? '#15803d' : '#b91c1c'};font-weight:700;">
                    年度淨息差：${netCf >= 0 ? '+' : '-'}$${fmtWan(netCf)}
                  </div>
                </div>
              </div>
            </div>`;
        }).join('');

    mount.innerHTML = `
      <div class="al-top-grid">
        <div class="al-kpi-card is-blue">
          <div style="font-weight:800;color:#1e3a8a;">📊 總資產與集中度</div>
          <div class="mono" style="font-size:17px;font-weight:800;color:#0f172a;">$${fmtWan(totalMkt)}</div>
          <div class="mono" style="font-size:10.5px;color:#475569;">
            共 ${state.rows.length} 檔 ｜ 最大持股：<strong>${top1 ? `${escHtml(top1.code)} (${top1Pct.toFixed(1)}%)` : '--'}</strong>
          </div>
        </div>

        <div class="al-kpi-card">
          <div style="font-weight:800;color:#0f172a;">📦 持股去向總比例（共 ${totalLotsAll.toFixed(0)} 張）</div>
          <div class="al-stack-bar">
            <div class="al-seg-free" style="width:${freePctAll.toFixed(1)}%;"></div>
            <div class="al-seg-pledge" style="width:${pledgePctAll.toFixed(1)}%;"></div>
            <div class="al-seg-lent" style="width:${lentPctAll.toFixed(1)}%;"></div>
          </div>
          <div class="mono" style="font-size:10.5px;color:#475569;display:flex;flex-wrap:wrap;gap:8px;">
            <span><strong style="color:#15803d;">🟩 自由 ${freeLotsAll.toFixed(0)}張</strong> (${freePctAll.toFixed(0)}%)</span>
            <span><strong style="color:#c2410c;">🟧 質押 ${pledgeLotsAll.toFixed(0)}張</strong> (${pledgePctAll.toFixed(0)}%)</span>
            <span><strong style="color:#1d4ed8;">🟦 借券 ${lentLotsAll.toFixed(0)}張</strong> (${lentPctAll.toFixed(0)}%)</span>
          </div>
        </div>

        <div class="al-kpi-card is-green">
          <div style="font-weight:800;color:#14532d;">💰 年度息債與稅務概況</div>
          <div class="mono" style="font-size:12px;font-weight:800;color:#0f172a;">
            年息 $${fmtWan(totalDiv)} ／ 質押息 $${fmtWan(totalInt)}
          </div>
          <div class="mono" style="font-size:10.5px;color:#475569;">
            息債覆蓋率：<strong style="color:${covRatio >= 1 ? '#15803d' : '#b91c1c'};">${totalInt > 0 ? `${(covRatio * 100).toFixed(0)}%` : '無負債'}</strong>
            ${total54C > 0 ? ` ｜ 預估 54C <strong>$${fmtWan(total54C)}</strong>` : ' ｜ 累積型免配息稅'}
          </div>
        </div>
      </div>

      <div class="ma-radar-subbar">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
          <button type="button" class="ma-f-btn ${state.filter === 'all' ? 'active' : ''}" onclick="window.EtfAllocationHub.setFilter('all')">全部 (${state.rows.length})</button>
          <button type="button" class="ma-f-btn ${state.filter === 'pledged' ? 'active' : ''}" onclick="window.EtfAllocationHub.setFilter('pledged')">質押中 (${pledgedCnt})</button>
          <button type="button" class="ma-f-btn ${state.filter === 'free' ? 'active' : ''}" onclick="window.EtfAllocationHub.setFilter('free')">純自由現股 (${freeOnlyCnt})</button>
          <button type="button" class="ma-f-btn ${state.filter === 'lent' ? 'active' : ''}" onclick="window.EtfAllocationHub.setFilter('lent')">借券中 (${lentCnt})</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
          <select onchange="window.EtfAllocationHub.setSort(this.value)" style="padding:3px 7px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;font-size:11px;font-weight:600;color:#334155;">
            <option value="weight_desc" ${state.sort === 'weight_desc' ? 'selected' : ''}>市值比重 高→低</option>
            <option value="pledge_desc" ${state.sort === 'pledge_desc' ? 'selected' : ''}>質押張數 高→低</option>
            <option value="div_desc" ${state.sort === 'div_desc' ? 'selected' : ''}>年股息貢獻 高→低</option>
            <option value="code_asc" ${state.sort === 'code_asc' ? 'selected' : ''}>標的代號</option>
          </select>
          <button type="button" onclick="window.EtfAllocationHub.refresh()" style="padding:3px 8px;border-radius:6px;background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;font-size:11px;font-weight:700;cursor:pointer;">🔄 重新整理</button>
        </div>
      </div>

      <div class="ma-list">${rowsHtml}</div>
      <div style="margin-top:8px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:10.5px;color:#64748b;padding:0 2px;">
        <span>資料來源：唯讀整合 SYS_07 持股、SYS_08 配息預估、SYS_09 質押合約（不動任何既有系統資料）</span>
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