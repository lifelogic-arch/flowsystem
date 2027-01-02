/* ============================================================================
 * etf-true-fill-engine.js (v1.0)
 * 個人實質填息體檢與 5 階段自訂健康度引擎（INDEX 封面 ＋ SYS_08 共用）
 * - 核心指標：
 *   1. 真填息留存率 (True Fill Ratio) = (現價 - 剩餘成本) / 累計已領股息
 *      （若為不配息或尚未領息標的，自動隱藏留存率並改採純價差＋年化評級）
 *   2. 抗跌安全邊際 (Cost Buffer %) = (現價 - 剩餘成本) / 現價
 *   3. 含息年化報酬率（持有滿 90 天年化；未滿 90 天改採累計報酬防呆）
 * - 5 階段健康度（S / A / B / C / D），支援 3 組預設模板＋單標的獨立微調
 * ============================================================================ */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'FLOWSYSTEM_ETF_TRUE_FILL_THRESHOLDS_V1';

  const PRESETS = {
    dividend: {
      key: 'dividend',
      label: '高股息型',
      desc: '重視穩健息收與守住本金（0% 為警戒線）',
      s: 12, a: 8, b: 4, c: 0
    },
    growth: {
      key: 'growth',
      label: '市值／不配息型',
      desc: '重視長期複利成長（不配息亦可精準評級）',
      s: 15, a: 10, b: 5, c: 0
    },
    bond: {
      key: 'bond',
      label: '債券／防禦型',
      desc: '重視低波動息收（5% 以上即屬健康達標）',
      s: 7, a: 5, b: 2.5, c: -2
    }
  };

  const GRADE_META = {
    S: { grade: 'S', icon: '💎', label: 'S 級・超標領跑', bg: '#dcfce7', color: '#15803d', border: '#86efac' },
    A: { grade: 'A', icon: '🟢', label: 'A 級・健康達標', bg: '#ecfdf5', color: '#047857', border: '#6ee7b7' },
    B: { grade: 'B', icon: '🟡', label: 'B 級・穩健緩衝', bg: '#fef9c3', color: '#a16207', border: '#fde047' },
    C: { grade: 'C', icon: '🟠', label: 'C 級・貼息警戒', bg: '#ffedd5', color: '#c2410c', border: '#fdba74' },
    D: { grade: 'D', icon: '🔴', label: 'D 級・破防套牢', bg: '#ffe4e6', color: '#be123c', border: '#fda4af' }
  };

  function normCode(raw) {
    return String(raw || '').trim().toUpperCase().replace(/\.(TW|TWO)$/i, '');
  }

  function guessDefaultPresetKey(code) {
    const c = normCode(code);
    if (/B$/.test(c)) return 'bond';
    if (['0050', '0052', '006208', '00757', '00830', '00662', '00646', '00924', '009800'].includes(c)) return 'growth';
    return 'dividend';
  }

  function loadAllCustomConfigs() {
    try {
      const raw = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveAllCustomConfigs(map) {
    try {
      const raw = JSON.stringify(map || {});
      if (global.localStorage) {
        global.localStorage.setItem(STORAGE_KEY, raw);
      }
      if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
        Promise.resolve(global.AppStorage.setItem(STORAGE_KEY, raw)).catch(() => {});
      }
    } catch (e) {}
  }

  function getConfigForCode(code) {
    const c = normCode(code);
    const all = loadAllCustomConfigs();
    if (c && all[c] && typeof all[c] === 'object') {
      const cfg = all[c];
      return {
        preset: cfg.preset || 'custom',
        s: Number.isFinite(Number(cfg.s)) ? Number(cfg.s) : 12,
        a: Number.isFinite(Number(cfg.a)) ? Number(cfg.a) : 8,
        b: Number.isFinite(Number(cfg.b)) ? Number(cfg.b) : 4,
        c: Number.isFinite(Number(cfg.c)) ? Number(cfg.c) : 0,
        isCustom: true
      };
    }
    const pKey = guessDefaultPresetKey(c);
    const p = PRESETS[pKey] || PRESETS.dividend;
    return { preset: p.key, s: p.s, a: p.a, b: p.b, c: p.c, isCustom: false };
  }

  function saveConfigForCode(code, cfg) {
    const c = normCode(code);
    if (!c) return;
    const all = loadAllCustomConfigs();
    all[c] = {
      preset: cfg.preset || 'custom',
      s: Number(cfg.s),
      a: Number(cfg.a),
      b: Number(cfg.b),
      c: Number(cfg.c)
    };
    saveAllCustomConfigs(all);
  }

  function resetConfigForCode(code) {
    const c = normCode(code);
    if (!c) return;
    const all = loadAllCustomConfigs();
    delete all[c];
    saveAllCustomConfigs(all);
  }

  // 從 SYS_07 交易明細計算加權平均持有天數（精準反映分批加碼後的平均持有時間）
  function computeWeightedHoldingDays(trades, nowDate = new Date()) {
    if (!Array.isArray(trades) || trades.length === 0) return 0;
    const nowMs = nowDate.getTime();
    let totalWeight = 0;
    let totalShares = 0;
    const sorted = [...trades].sort((a, b) => new Date(a.date) - new Date(b.date));
    const lots = [];
    sorted.forEach(t => {
      const sh = parseFloat(t.shares) || 0;
      const dt = Date.parse(t.date);
      if (!Number.isFinite(dt) || sh <= 0) return;
      if (t.type === 'BUY') {
        lots.push({ shares: sh, ms: dt });
      } else if (t.type === 'SELL') {
        let rem = sh;
        while (rem > 0 && lots.length > 0) {
          if (lots[0].shares <= rem) {
            rem -= lots[0].shares;
            lots.shift();
          } else {
            lots[0].shares -= rem;
            rem = 0;
          }
        }
      }
    });
    lots.forEach(l => {
      const days = Math.max(1, (nowMs - l.ms) / 86400000);
      totalWeight += l.shares * days;
      totalShares += l.shares;
    });
    return totalShares > 0 ? Math.round(totalWeight / totalShares) : 0;
  }

  // 核心量化評估引擎
  function evaluateTrueFill(params) {
    const code = normCode(params && params.code);
    const baseCost = Number(params && params.baseCost) || 0;
    const receivedPerShare = Math.max(0, Number(params && params.receivedPerShare) || 0);
    const currentPrice = Number(params && params.currentPrice) || 0;
    const holdingDays = Math.max(0, Number(params && params.holdingDays) || 0);
    const cfg = getConfigForCode(code);

    if (baseCost <= 0 || currentPrice <= 0) {
      return {
        valid: false,
        code,
        cfg,
        baseCost,
        receivedPerShare,
        currentPrice,
        holdingDays
      };
    }

    const remainingCost = Math.max(0, baseCost - receivedPerShare);
    const isZeroCost = remainingCost <= 0.0001;
    const totalReturnPerShare = currentPrice - remainingCost; // (P - P0) + D
    const cumReturnPct = (totalReturnPerShare / baseCost) * 100;

    // 持有未滿 90 天防呆：採累計報酬判定，避免短期波動被放大成誇張年化
    const isShortHold = holdingDays > 0 && holdingDays < 90;
    const hasHoldingTime = holdingDays >= 90;
    const evalRatePct = hasHoldingTime
      ? (cumReturnPct / (holdingDays / 365))
      : cumReturnPct;

    // 真填息留存率（不配息或尚未領息時為 null，自動不顯示）
    const trueFillRatioPct = receivedPerShare > 0.0001
      ? (totalReturnPerShare / receivedPerShare) * 100
      : null;

    // 抗跌安全邊際 %
    const safetyBufferPct = isZeroCost
      ? 100
      : ((currentPrice - remainingCost) / currentPrice) * 100;

    // 5 階段健康度判定
    let gradeKey = 'D';
    if (isZeroCost || evalRatePct >= cfg.s) gradeKey = 'S';
    else if (evalRatePct >= cfg.a) gradeKey = 'A';
    else if (evalRatePct >= cfg.b) gradeKey = 'B';
    else if (evalRatePct >= cfg.c) gradeKey = 'C';
    else gradeKey = 'D';

    const gradeMeta = GRADE_META[gradeKey];

    // 實質填息狀態文字
    let fillStateText = '';
    if (isZeroCost) fillStateText = '零成本印鈔';
    else if (receivedPerShare <= 0.0001) fillStateText = currentPrice >= baseCost ? '價差正報酬' : '價差回檔';
    else if (currentPrice >= baseCost) fillStateText = '真填息';
    else if (currentPrice >= remainingCost) fillStateText = '護城河撐住';
    else fillStateText = '實質貼息';

    return {
      valid: true,
      code,
      cfg,
      baseCost,
      receivedPerShare,
      remainingCost,
      currentPrice,
      holdingDays,
      isZeroCost,
      isShortHold,
      hasHoldingTime,
      totalReturnPerShare,
      cumReturnPct,
      evalRatePct,
      trueFillRatioPct,
      safetyBufferPct,
      gradeKey,
      gradeMeta,
      fillStateText
    };
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // 渲染迷你三點位階尺（剩餘成本 / 原始均價 / 目前現價）
  function renderThreePointBarHtml(res) {
    if (!res || !res.valid) return '';
    const vals = [res.remainingCost, res.baseCost, res.currentPrice];
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(0.01, maxV - minV);
    const pad = span * 0.12;
    const lo = Math.max(0, minV - pad);
    const hi = maxV + pad;
    const pos = (v) => Math.max(2, Math.min(98, ((v - lo) / Math.max(0.01, hi - lo)) * 100));

    const pRem = pos(res.remainingCost);
    const pBase = pos(res.baseCost);
    const pNow = pos(res.currentPrice);
    const nowColor = res.currentPrice >= res.baseCost ? '#15803d'
      : (res.currentPrice >= res.remainingCost ? '#b45309' : '#be123c');

    return `
      <div style="margin-top:6px;">
        <div style="position:relative;height:8px;border-radius:999px;background:#e2e8f0;overflow:visible;">
          <div style="position:absolute;top:0;bottom:0;left:${Math.min(pRem, pBase).toFixed(1)}%;width:${Math.max(2, Math.abs(pBase - pRem)).toFixed(1)}%;background:#fde68a;border-radius:999px;" title="股息護城河區間（剩餘成本 $${res.remainingCost.toFixed(2)} ～ 原始均價 $${res.baseCost.toFixed(2)}）"></div>
          <div style="position:absolute;top:-2px;left:${pRem.toFixed(1)}%;width:3px;height:12px;background:#0284c7;border-radius:2px;transform:translateX(-50%);" title="剩餘成本 $${res.remainingCost.toFixed(2)}"></div>
          <div style="position:absolute;top:-2px;left:${pBase.toFixed(1)}%;width:3px;height:12px;background:#64748b;border-radius:2px;transform:translateX(-50%);" title="原始均價 $${res.baseCost.toFixed(2)}"></div>
          <div style="position:absolute;top:-3px;left:${pNow.toFixed(1)}%;width:12px;height:12px;background:${nowColor};border:2px solid #fff;border-radius:999px;box-shadow:0 1px 3px rgba(0,0,0,0.28);transform:translateX(-50%);" title="目前現價 $${res.currentPrice.toFixed(2)}"></div>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:10px;color:#64748b;margin-top:3px;font-family:'Space Mono',monospace;gap:6px;flex-wrap:wrap;">
          <span><span style="color:#0284c7;">▮</span> 剩餘 $${res.remainingCost.toFixed(2)}</span>
          <span><span style="color:#64748b;">▮</span> 均價 $${res.baseCost.toFixed(2)}</span>
          <span style="font-weight:700;color:${nowColor};">● 現價 $${res.currentPrice.toFixed(2)}</span>
        </div>
      </div>`;
  }

  // 渲染 INDEX 填息卡片下方的「個人實質體檢列」
  function renderCardAuditBlockHtml(res, onGearClickExpr) {
    if (!res || !res.valid) return '';
    const g = res.gradeMeta;
    const rateLabel = res.hasHoldingTime
      ? `含息年化 ${res.evalRatePct >= 0 ? '+' : ''}${res.evalRatePct.toFixed(1)}%`
      : `累計含息 ${res.evalRatePct >= 0 ? '+' : ''}${res.evalRatePct.toFixed(1)}%${res.isShortHold ? ' (未滿3月)' : ''}`;
    const ratioHtml = res.trueFillRatioPct !== null
      ? `<span>真填息留存 <strong style="color:${res.trueFillRatioPct >= 100 ? '#15803d' : (res.trueFillRatioPct >= 0 ? '#b45309' : '#be123c')};">${res.trueFillRatioPct >= 0 ? '+' : ''}${res.trueFillRatioPct.toFixed(0)}%</strong></span>`
      : `<span>無息／尚未領息</span>`;
    const bufHtml = `<span>安全邊際 <strong style="color:${res.safetyBufferPct >= 0 ? '#15803d' : '#be123c'};">${res.safetyBufferPct >= 0 ? '+' : ''}${res.safetyBufferPct.toFixed(1)}%</strong></span>`;

    return `
      <div style="margin-top:8px;padding:7px 9px;border-radius:8px;background:#f8fafc;border:1px solid #e2e8f0;font-size:11px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span style="display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border-radius:999px;font-size:10.5px;font-weight:700;background:${g.bg};color:${g.color};border:1px solid ${g.border};" title="${escHtml(res.fillStateText)}｜門檻 S≥${res.cfg.s}% A≥${res.cfg.a}% B≥${res.cfg.b}% C≥${res.cfg.c}%">${g.icon} ${escHtml(g.label)}</span>
            <span style="font-family:'Space Mono',monospace;font-weight:700;color:#334155;">${rateLabel}</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;font-family:'Space Mono',monospace;font-size:10.5px;color:#475569;flex-wrap:wrap;">
            ${ratioHtml}
            <span>｜</span>
            ${bufHtml}
            <button type="button" onclick="${onGearClickExpr}" style="padding:1px 6px;border-radius:5px;background:#eef4f8;color:#334155;border:1px solid #cbd5e1;font-size:10px;font-weight:700;cursor:pointer;" title="設定 ${escHtml(res.code)} 的 5 階段年化門檻">⚙ 門檻</button>
          </div>
        </div>
        ${renderThreePointBarHtml(res)}
      </div>`;
  }

  // 共用輕量 5 階段門檻設定彈窗
  let _activeModalCallback = null;
  let _activeModalCode = '';

  function ensureModalElement() {
    if (typeof document === 'undefined') return null;
    let el = document.getElementById('etfTrueFillThresholdModal');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'etfTrueFillThresholdModal';
    el.style.cssText = 'display:none;position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,0.45);align-items:center;justify-content:center;padding:16px;';
    el.innerHTML = `
      <div style="background:#ffffff;border-radius:12px;max-width:440px;width:100%;box-shadow:0 20px 45px rgba(15,23,42,0.25);border:1px solid #dbe4ee;overflow:hidden;font-family:inherit;">
        <div style="background:linear-gradient(135deg,#eef5fb 0%,#f5f0fa 100%);padding:12px 16px;border-bottom:1px solid #dbe4ee;display:flex;align-items:center;justify-content:space-between;">
          <div style="font-weight:700;font-size:13.5px;color:#1e293b;">⚙ 個人實質填息 5 階段門檻設定 — <span id="tfModalCode" style="color:#0369a1;font-family:'Space Mono',monospace;"></span></div>
          <button type="button" id="tfModalCloseBtn" style="background:none;border:none;font-size:16px;color:#64748b;cursor:pointer;">✕</button>
        </div>
        <div style="padding:14px 16px;font-size:12px;color:#334155;display:flex;flex-direction:column;gap:12px;">
          <div>
            <div style="font-weight:700;font-size:11.5px;color:#475569;margin-bottom:6px;">一鍵套用標的類型模板：</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" data-preset="dividend" style="padding:4px 9px;border-radius:6px;background:#ffedd5;color:#c2410c;border:1px solid #fed7aa;font-size:11px;font-weight:700;cursor:pointer;">高股息型 (12/8/4/0%)</button>
              <button type="button" data-preset="growth" style="padding:4px 9px;border-radius:6px;background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;font-size:11px;font-weight:700;cursor:pointer;">市值／不配息 (15/10/5/0%)</button>
              <button type="button" data-preset="bond" style="padding:4px 9px;border-radius:6px;background:#f3e8ff;color:#6b21a8;border:1px solid #e9d5ff;font-size:11px;font-weight:700;cursor:pointer;">債券／防禦 (7/5/2.5/-2%)</button>
            </div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;">
            <label style="display:flex;flex-direction:column;gap:3px;font-size:11px;font-weight:700;color:#15803d;">
              <span>💎 S 級・超標領跑 (≥ %)</span>
              <input id="tfInS" type="number" step="0.5" style="padding:5px 8px;border:1px solid #86efac;border-radius:6px;font-family:'Space Mono',monospace;text-align:right;background:#f0fdf4;">
            </label>
            <label style="display:flex;flex-direction:column;gap:3px;font-size:11px;font-weight:700;color:#047857;">
              <span>🟢 A 級・健康達標 (≥ %)</span>
              <input id="tfInA" type="number" step="0.5" style="padding:5px 8px;border:1px solid #6ee7b7;border-radius:6px;font-family:'Space Mono',monospace;text-align:right;background:#ecfdf5;">
            </label>
            <label style="display:flex;flex-direction:column;gap:3px;font-size:11px;font-weight:700;color:#a16207;">
              <span>🟡 B 級・穩健緩衝 (≥ %)</span>
              <input id="tfInB" type="number" step="0.5" style="padding:5px 8px;border:1px solid #fde047;border-radius:6px;font-family:'Space Mono',monospace;text-align:right;background:#fefce8;">
            </label>
            <label style="display:flex;flex-direction:column;gap:3px;font-size:11px;font-weight:700;color:#c2410c;">
              <span>🟠 C 級・貼息警戒 (≥ %)</span>
              <input id="tfInC" type="number" step="0.5" style="padding:5px 8px;border:1px solid #fdba74;border-radius:6px;font-family:'Space Mono',monospace;text-align:right;background:#fff7ed;">
            </label>
          </div>
          <div style="font-size:11px;color:#64748b;background:#f8fafc;padding:7px 9px;border-radius:6px;border:1px solid #e2e8f0;">
            🔴 <strong>D 級・破防套牢</strong>：自動判定為低於 C 級門檻。此設定僅套用於本檔標的，並於 INDEX 與 SYS_08 雙邊同步。
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;padding-top:4px;border-top:1px solid #e2e8f0;">
            <button type="button" id="tfModalResetBtn" style="padding:5px 10px;border-radius:6px;background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;font-size:11px;font-weight:700;cursor:pointer;">還原預設</button>
            <div style="display:flex;gap:8px;">
              <button type="button" id="tfModalCancelBtn" style="padding:5px 12px;border-radius:6px;background:#ffffff;color:#475569;border:1px solid #cbd5e1;font-size:11.5px;font-weight:700;cursor:pointer;">取消</button>
              <button type="button" id="tfModalSaveBtn" style="padding:5px 14px;border-radius:6px;background:#e0f2fe;color:#0369a1;border:1px solid #7dd3fc;font-size:11.5px;font-weight:700;cursor:pointer;">💾 儲存設定</button>
            </div>
          </div>
        </div>
      </div>`;
    document.body.appendChild(el);

    const closeFn = () => { el.style.display = 'none'; };
    el.addEventListener('click', (e) => { if (e.target === el) closeFn(); });
    el.querySelector('#tfModalCloseBtn').onclick = closeFn;
    el.querySelector('#tfModalCancelBtn').onclick = closeFn;

    el.querySelectorAll('button[data-preset]').forEach(btn => {
      btn.onclick = () => {
        const p = PRESETS[btn.getAttribute('data-preset')];
        if (!p) return;
        el.querySelector('#tfInS').value = p.s;
        el.querySelector('#tfInA').value = p.a;
        el.querySelector('#tfInB').value = p.b;
        el.querySelector('#tfInC').value = p.c;
      };
    });

    el.querySelector('#tfModalResetBtn').onclick = () => {
      resetConfigForCode(_activeModalCode);
      closeFn();
      if (typeof _activeModalCallback === 'function') _activeModalCallback();
    };

    el.querySelector('#tfModalSaveBtn').onclick = () => {
      const s = parseFloat(el.querySelector('#tfInS').value);
      const a = parseFloat(el.querySelector('#tfInA').value);
      const b = parseFloat(el.querySelector('#tfInB').value);
      const c = parseFloat(el.querySelector('#tfInC').value);
      if (![s, a, b, c].every(Number.isFinite)) {
        alert('請輸入有效的百分比數字');
        return;
      }
      if (!(s >= a && a >= b && b >= c)) {
        alert('門檻需由高至低排列（S ≥ A ≥ B ≥ C）');
        return;
      }
      saveConfigForCode(_activeModalCode, { preset: 'custom', s, a, b, c });
      closeFn();
      if (typeof _activeModalCallback === 'function') _activeModalCallback();
    };

    return el;
  }

  function openModal(code, onSaved) {
    const el = ensureModalElement();
    if (!el) return;
    _activeModalCode = normCode(code);
    _activeModalCallback = onSaved;
    const cfg = getConfigForCode(_activeModalCode);
    el.querySelector('#tfModalCode').textContent = _activeModalCode;
    el.querySelector('#tfInS').value = cfg.s;
    el.querySelector('#tfInA').value = cfg.a;
    el.querySelector('#tfInB').value = cfg.b;
    el.querySelector('#tfInC').value = cfg.c;
    el.style.display = 'flex';
  }

  const EtfTrueFillEngine = {
    PRESETS,
    GRADE_META,
    getConfigForCode,
    saveConfigForCode,
    resetConfigForCode,
    computeWeightedHoldingDays,
    evaluateTrueFill,
    renderThreePointBarHtml,
    renderCardAuditBlockHtml,
    openModal
  };

  global.EtfTrueFillEngine = EtfTrueFillEngine;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EtfTrueFillEngine;
  }
})(typeof window !== 'undefined' ? window : globalThis);