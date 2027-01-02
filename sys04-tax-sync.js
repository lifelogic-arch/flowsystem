/**
 * sys04-tax-sync.js — FlowSystem v3.45
 * 1. SYS_04 #detailModal 雙角拖曳縮放引擎（左上角 NW 錨定右下角 ＋ 右下角 SE 錨定左上角，含尺寸記憶與一鍵還原）
 * 2. SYS_04 ⇄ SYS_05 綜合所得稅雙欄位自動串接引擎：
 *    - 退稅（cashflowAmount > 0）→ 常規收入「儲蓄利息/回饋/退稅 (Cat1)」（預設 7 月，可選 10 月／次年 1 月／自訂月）
 *    - 繳稅（cashflowAmount < 0）→ 日常/固定支出「其他支出 (Cat8)」或「信用卡日常 (Cat6)」（預設 5 月，可選 6–8 月／自訂月）
 *    - 完整保留同一格內手寫明細、自動清除舊位置防重複、嚴格保護已結帳月（已結）與「轉實績鎖定」
 */
(function (global) {
    'use strict';

    const BRIDGE_KEY = 'SYS05_TO_SYS04_TAX_BRIDGE_V1';
    const CFG_KEY = 'sys04_tax_sync_cfg_v1';
    const MODAL_SIZE_KEY = 'sys04_detail_modal_size_v1';
    const SOURCE_TAG = 'SYS_05_TAX';

    const DEFAULT_CFG = {
        enabled: false,
        refundMonth: 7,       // 1..12, or 13 = 次年1月(第3批)
        payMonth: 5,          // 1..12
        payTargetCat: 'Cat8', // 'Cat8' (其他支出) | 'Cat6' (信用卡日常)
        mainLedgerOnly: true,
        lockedYears: {}       // { "2026": true }
    };

    let syncCfg = loadCfg();
    let cachedBridge = null;
    let resizeInited = false;
    let syncInited = false;
    let taxBc = null;

    function escapeHtml(str) {
        return String(str ?? '').replace(/[&<>"']/g, s => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[s]));
    }

    function loadCfg() {
        try {
            const raw = localStorage.getItem(CFG_KEY);
            if (!raw) return { ...DEFAULT_CFG, lockedYears: {} };
            const parsed = JSON.parse(raw);
            return {
                ...DEFAULT_CFG,
                ...parsed,
                refundMonth: Number(parsed.refundMonth) || 7,
                payMonth: Number(parsed.payMonth) || 5,
                payTargetCat: parsed.payTargetCat === 'Cat6' ? 'Cat6' : 'Cat8',
                lockedYears: (parsed.lockedYears && typeof parsed.lockedYears === 'object') ? { ...parsed.lockedYears } : {}
            };
        } catch (e) {
            return { ...DEFAULT_CFG, lockedYears: {} };
        }
    }

    function saveCfg() {
        try {
            localStorage.setItem(CFG_KEY, JSON.stringify(syncCfg));
        } catch (e) {}
        if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
            try { global.AppStorage.setItem(CFG_KEY, syncCfg); } catch (e) {}
        }
        updateTopToolbarBadge();
    }

    async function loadBridgeData() {
        let data = null;
        try {
            if (global.AppStorage && typeof global.AppStorage.getItem === 'function') {
                const raw = await global.AppStorage.getItem(BRIDGE_KEY);
                if (raw) data = (typeof raw === 'object') ? raw : JSON.parse(raw);
            }
        } catch (e) {}
        if (!data) {
            try {
                const rawLs = localStorage.getItem(BRIDGE_KEY);
                if (rawLs) data = JSON.parse(rawLs);
            } catch (e) {}
        }
        if (data && data.years && typeof data.years === 'object') {
            cachedBridge = data;
            return data;
        }
        cachedBridge = null;
        return null;
    }

    function getStartYear() {
        const el = document.getElementById('startYear');
        const v = el ? parseInt(el.value, 10) : 2026;
        return isNaN(v) ? 2026 : v;
    }

    function isMainLedgerActive() {
        if (typeof activeLedgerId === 'undefined' || !activeLedgerId) return true;
        if (activeLedgerId === 'default' || activeLedgerId === 'ledger_main' || activeLedgerId === 'main') return true;
        if (typeof MAIN_LEDGER_ID !== 'undefined' && activeLedgerId === MAIN_LEDGER_ID) return true;
        if (typeof ledgers !== 'undefined' && Array.isArray(ledgers) && ledgers.length > 0) {
            return activeLedgerId === ledgers[0].id;
        }
        return false;
    }

    function isClosedSafe(y, m) {
        if (typeof isMonthClosed === 'function') return !!isMonthClosed(y, m);
        return !!(typeof closedMonths !== 'undefined' && closedMonths && closedMonths[`Y${y}_M${m}`]);
    }

    function getDetailsRef() {
        return (typeof detailsData !== 'undefined' && detailsData) ? detailsData : null;
    }

    function computeTargetCoord(rec) {
        const startY = getStartYear();
        const cf = Math.round(Number(rec.cashflowAmount) || 0);
        if (cf === 0) return null;

        const isRefund = cf > 0;
        let calYear = Number(rec.payYear) || (Number(rec.incomeYear) + 1);
        let month1Based;
        let dayStr;

        if (isRefund) {
            if (Number(syncCfg.refundMonth) === 13) {
                calYear += 1;
                month1Based = 1;
                dayStr = '20';
            } else {
                month1Based = Math.max(1, Math.min(12, Number(syncCfg.refundMonth) || 7));
                dayStr = (month1Based === 7 || month1Based === 10) ? '31' : '15';
            }
        } else {
            month1Based = Math.max(1, Math.min(12, Number(syncCfg.payMonth) || 5));
            dayStr = (month1Based === 5) ? '31' : '15';
        }

        const yIdx = calYear - startY + 1;
        const mIdx = month1Based - 1;
        if (yIdx < 1 || yIdx > 99) return null;

        const catSuffix = isRefund ? 'Cat1' : (syncCfg.payTargetCat === 'Cat6' ? 'Cat6' : 'Cat8');
        const cellKey = `Y${yIdx}_M${mIdx}_${catSuffix}`;
        const dateStr = `${String(calYear).padStart(4, '0')}-${String(month1Based).padStart(2, '0')}-${dayStr}`;
        return {
            isRefund,
            calYear,
            month1Based,
            yIdx,
            mIdx,
            catSuffix,
            cellKey,
            dateStr,
            amount: Math.abs(cf)
        };
    }

    function formatRefundMonthLabel(rm) {
        const n = Number(rm);
        if (n === 7) return '7月（第1批網路報稅）';
        if (n === 10) return '10月（第2批）';
        if (n === 13) return '次年1月（第3批）';
        return `${n}月`;
    }

    function formatPayMonthLabel(pm) {
        const n = Number(pm);
        if (n === 5) return '5月（申報直繳）';
        if (n === 6) return '6月（刷卡請款）';
        if (n === 7) return '7月（刷卡帳單）';
        if (n === 8) return '8月（刷卡帳單）';
        return `${n}月`;
    }

    function isSys05TaxItem(item) {
        return !!(item && item.source === SOURCE_TAG);
    }

    function buildSyncEntry(rec, target) {
        const incYr = Number(rec.incomeYear);
        const rocYr = Number(rec.rocYear) || (incYr - 1911);
        const marriedTag = rec.isMarried ? '・合併申報' : '';
        const batchTag = target.isRefund
            ? (Number(syncCfg.refundMonth) === 7 ? '第1批退稅' : Number(syncCfg.refundMonth) === 10 ? '第2批退稅' : Number(syncCfg.refundMonth) === 13 ? '第3批退稅' : '退稅')
            : '綜所稅應繳';

        const entry = {
            date: target.dateStr,
            category: target.isRefund ? '綜所稅收入' : '保險稅捐',
            item: `${rocYr}年度${batchTag}（${incYr}所得${marriedTag}）`,
            amount: target.amount,
            source: SOURCE_TAG,
            taxIncomeYear: incYr,
            taxType: target.isRefund ? 'refund' : 'pay',
            syncedAt: Date.now()
        };
        if (!target.isRefund && target.catSuffix === 'Cat6') {
            entry.paymentMethod = 'card';
            entry.billingMonth = `${String(target.calYear).padStart(4, '0')}-${String(target.month1Based).padStart(2, '0')}`;
        }
        return entry;
    }

    async function applySyncToLedger(options) {
        const opts = options || {};
        const silent = !!opts.silent;
        const recordUndo = opts.recordUndo !== false;

        if (typeof isViewingConsolidatedFlow === 'function' && isViewingConsolidatedFlow()) {
            if (!silent && typeof showToast === 'function') {
                showToast('📊 目前為多帳本彙整檢視（唯讀），請切回單一帳本後再同步綜所稅！', 'info', 2800);
            }
            return { ok: false, reason: 'consolidated' };
        }
        if (syncCfg.mainLedgerOnly && !isMainLedgerActive()) {
            if (!silent && typeof showToast === 'function') {
                showToast('ℹ️ 綜所稅連動已設定「僅同步主帳本」，目前帳本未異動。', 'info', 2500);
            }
            return { ok: false, reason: 'not_main_ledger' };
        }

        const bridge = await loadBridgeData();
        if (!bridge || !bridge.years || Object.keys(bridge.years).length === 0) {
            if (!silent && typeof showToast === 'function') {
                showToast('⚠️ 尚未偵測到 SYS_05 稅額摘要，請先開啟一次「5.綜合所得稅預估與試算系統」！', 'info', 3600);
            }
            return { ok: false, reason: 'no_bridge' };
        }

        if (typeof ensureBuiltinDividendCategory === 'function') ensureBuiltinDividendCategory();
        const details = getDetailsRef();
        if (!details) return { ok: false, reason: 'no_details' };

        const desiredByCell = new Map(); // cellKey -> Array<entry>
        let skippedClosed = 0;
        let skippedLocked = 0;
        let refundCount = 0;
        let payCount = 0;
        let firstTargetYm = '';

        Object.keys(bridge.years).sort().forEach(yrKey => {
            const rec = bridge.years[yrKey];
            if (!rec) return;
            const incYrStr = String(rec.incomeYear || yrKey);
            if (syncCfg.lockedYears && syncCfg.lockedYears[incYrStr]) {
                skippedLocked++;
                return;
            }
            const target = computeTargetCoord(rec);
            if (!target) return;
            if (isClosedSafe(target.yIdx, target.mIdx)) {
                skippedClosed++;
                return;
            }
            const entry = buildSyncEntry(rec, target);
            if (!desiredByCell.has(target.cellKey)) desiredByCell.set(target.cellKey, []);
            desiredByCell.get(target.cellKey).push(entry);
            if (!firstTargetYm) firstTargetYm = `${target.calYear}/${String(target.month1Based).padStart(2, '0')}`;
            if (target.isRefund) refundCount++;
            else payCount++;
        });

        // 檢查是否有實質變更，避免無意義寫入與汙染 Undo 堆疊
        let changed = false;
        const candidateKeys = new Set(Object.keys(details));
        desiredByCell.forEach((_, k) => candidateKeys.add(k));

        const nextCellUpdates = new Map();
        candidateKeys.forEach(cellKey => {
            const m = cellKey.match(/^Y(\d+)_M(\d+)_(Cat\d+)$/);
            if (!m) return;
            const yIdx = parseInt(m[1], 10);
            const mIdx = parseInt(m[2], 10);
            // 已結帳月份絕對不異動
            if (isClosedSafe(yIdx, mIdx)) return;

            const existing = Array.isArray(details[cellKey]) ? details[cellKey] : [];
            const manualItems = existing.filter(it => !isSys05TaxItem(it));
            const oldTaxItems = existing.filter(it => isSys05TaxItem(it));
            const newTaxItems = desiredByCell.get(cellKey) || [];

            if (oldTaxItems.length === 0 && newTaxItems.length === 0) return;

            const sig = arr => arr.map(it => `${it.taxIncomeYear}|${it.taxType}|${it.category}|${it.amount}|${it.date}|${it.item}`).join(';;');
            if (sig(oldTaxItems) !== sig(newTaxItems)) {
                changed = true;
                nextCellUpdates.set(cellKey, manualItems.concat(newTaxItems));
            }
        });

        if (!changed) {
            if (!silent && typeof showToast === 'function') {
                showToast(`✅ 綜所稅連動已是最新狀態（退稅 ${refundCount} 筆・繳稅 ${payCount} 筆${skippedClosed ? `・略過已結 ${skippedClosed} 筆` : ''}）`, 'success', 2600);
            }
            return { ok: true, changed: false, refundCount, payCount, skippedClosed, skippedLocked };
        }

        if (recordUndo && typeof pushHistory === 'function') {
            try { pushHistory(); } catch (e) {}
        }

        nextCellUpdates.forEach((arr, cellKey) => {
            if (arr.length === 0) delete details[cellKey];
            else details[cellKey] = arr;
        });

        if (typeof syncActiveLedgerToStore === 'function') syncActiveLedgerToStore();
        if (typeof calculateAndRender === 'function') calculateAndRender(false);
        if (typeof saveToLocalStorage === 'function') saveToLocalStorage(true);

        const dm = document.getElementById('detailModal');
        if (dm && dm.style.display === 'flex' && typeof renderDetailList === 'function') {
            renderDetailList();
        }

        if (!silent && typeof showToast === 'function') {
            const notes = [];
            if (refundCount > 0) notes.push(`退稅 ${refundCount} 筆`);
            if (payCount > 0) notes.push(`繳稅 ${payCount} 筆`);
            if (skippedClosed > 0) notes.push(`已結保護 ${skippedClosed} 筆`);
            if (skippedLocked > 0) notes.push(`實績鎖定 ${skippedLocked} 筆`);
            if (firstTargetYm) notes.push(`首筆落於 ${firstTargetYm}`);
            showToast(`🧾 已同步 SYS_05 綜所稅至流水帳（${notes.join('・') || '無異動'}）`, 'success', 3400);
        }
        return { ok: true, changed: true, refundCount, payCount, skippedClosed, skippedLocked };
    }

    function clearAllUnlockedSyncItems(silent) {
        if (typeof isViewingConsolidatedFlow === 'function' && isViewingConsolidatedFlow()) return 0;
        const details = getDetailsRef();
        if (!details) return 0;

        let removed = 0;
        const touched = [];
        Object.keys(details).forEach(cellKey => {
            const m = cellKey.match(/^Y(\d+)_M(\d+)_(Cat\d+)$/);
            if (!m) return;
            if (isClosedSafe(parseInt(m[1], 10), parseInt(m[2], 10))) return;
            const list = details[cellKey];
            if (!Array.isArray(list)) return;
            const kept = list.filter(it => !isSys05TaxItem(it));
            if (kept.length !== list.length) {
                removed += (list.length - kept.length);
                touched.push({ cellKey, kept });
            }
        });

        if (removed === 0) {
            if (!silent && typeof showToast === 'function') {
                showToast('目前沒有可清除的未結帳 SYS_05 連動明細。', 'info', 2200);
            }
            return 0;
        }

        if (typeof pushHistory === 'function') {
            try { pushHistory(); } catch (e) {}
        }
        touched.forEach(({ cellKey, kept }) => {
            if (kept.length === 0) delete details[cellKey];
            else details[cellKey] = kept;
        });

        if (typeof syncActiveLedgerToStore === 'function') syncActiveLedgerToStore();
        if (typeof calculateAndRender === 'function') calculateAndRender(false);
        if (typeof saveToLocalStorage === 'function') saveToLocalStorage(true);
        const dm = document.getElementById('detailModal');
        if (dm && dm.style.display === 'flex' && typeof renderDetailList === 'function') renderDetailList();

        if (!silent && typeof showToast === 'function') {
            showToast(`🧹 已清除 ${removed} 筆 SYS_05 連動明細（手寫與已結帳明細均完整保留，可按 ↶ 復原）`, 'info', 3000);
        }
        return removed;
    }

    function lockDetailItemAsActual(cellKey, idx) {
        const details = getDetailsRef();
        if (!details || !Array.isArray(details[cellKey])) return;
        const item = details[cellKey][idx];
        if (!item || !isSys05TaxItem(item)) return;

        if (typeof pushHistory === 'function') {
            try { pushHistory(); } catch (e) {}
        }

        const incYr = item.taxIncomeYear ? String(item.taxIncomeYear) : '';
        delete item.source;
        item.taxActualLocked = true;
        if (item.taxType === 'refund' || String(cellKey || '').endsWith('_Cat1')) item.category = '綜所稅收入';
        item.lockedFromSys05At = Date.now();
        if (incYr) {
            if (!syncCfg.lockedYears) syncCfg.lockedYears = {};
            syncCfg.lockedYears[incYr] = true;
            saveCfg();
        }

        if (typeof syncActiveLedgerToStore === 'function') syncActiveLedgerToStore();
        if (typeof calculateAndRender === 'function') calculateAndRender(false);
        if (typeof saveToLocalStorage === 'function') saveToLocalStorage(true);
        if (typeof renderDetailList === 'function') renderDetailList();
        if (typeof showToast === 'function') {
            showToast(`🔒 已將 ${incYr || ''} 年度綜所稅轉為「實績鎖定」，之後 SYS_05 試算調整將不再覆寫此筆（仍可隨時手動編輯金額）`, 'success', 3400);
        }
    }

    function unlockIncomeYear(incYrStr) {
        if (!syncCfg.lockedYears) return;
        delete syncCfg.lockedYears[String(incYrStr)];
        saveCfg();
        renderSettingsModalBody();
        if (syncCfg.enabled) {
            applySyncToLedger({ silent: false, recordUndo: true });
        }
    }

    function renderDetailBadgesHtml(item) {
        if (isSys05TaxItem(item)) {
            const cls = item.taxType === 'refund' ? 'sys05-sync-badge-refund' : 'sys05-sync-badge-pay';
            return `<span class="sys05-sync-badge ${cls}" title="由 SYS_05 綜所稅試算自動連動；可點右側 🔒 轉為實績鎖定">🧾 SYS_05 連動</span>`;
        }
        if (item && item.taxActualLocked) {
            return `<span class="sys05-sync-badge sys05-sync-badge-locked" title="已從 SYS_05 轉為實績鎖定，不再隨試算變動">🔒 綜所稅實績</span>`;
        }
        return '';
    }

    function renderDetailActionButtonHtml(item, cellKey, idx) {
        if (!isSys05TaxItem(item)) return '';
        const safeKey = String(cellKey || '').replace(/'/g, "\\'");
        return `<button type="button" class="btn-icon sys05-lock-btn" onclick="window.Sys04TaxSync && Sys04TaxSync.lockDetailItemAsActual('${safeKey}', ${Number(idx)})" title="轉為實績鎖定（鎖定後 SYS_05 調整不再覆寫，並可自由微調金額）">🔒</button>`;
    }

    function updateTopToolbarBadge() {
        const btn = document.getElementById('btnSys04TaxSync');
        if (!btn) return;
        const dot = btn.querySelector('.sys05-status-dot');
        if (syncCfg.enabled) {
            btn.classList.add('is-active');
            if (dot) dot.style.background = '#15803d';
            btn.title = `SYS_05 綜所稅連動：已開啟（退稅→${formatRefundMonthLabel(syncCfg.refundMonth)}、繳稅→${formatPayMonthLabel(syncCfg.payMonth)}）`;
        } else {
            btn.classList.remove('is-active');
            if (dot) dot.style.background = '#94a3b8';
            btn.title = '設定與啟用 SYS_05 綜合所得稅（退稅／應繳）雙欄位自動串接';
        }
    }

    function refreshDetailModalControls(y, m, key) {
        const btn = document.getElementById('btnDetailTaxSync');
        if (!btn) return;
        const k = String(key || '');
        const show = k.endsWith('_Cat1');
        btn.style.display = show ? 'inline-flex' : 'none';
        if (show) {
            const dot = btn.querySelector('.sys05-status-dot');
            const lbl = btn.querySelector('.sys05-btn-label');
            if (dot) dot.style.background = syncCfg.enabled ? '#15803d' : '#94a3b8';
            if (lbl) lbl.textContent = syncCfg.enabled ? '🧾 綜所稅連動：開' : '🧾 綜所稅連動：關';
            btn.classList.toggle('is-active', !!syncCfg.enabled);
            btn.title = syncCfg.enabled
                ? `SYS_05 綜所稅連動：已開啟（退稅→${formatRefundMonthLabel(syncCfg.refundMonth)}、繳稅→${formatPayMonthLabel(syncCfg.payMonth)}）`
                : '設定與啟用 SYS_05 綜合所得稅（退稅／應繳）雙欄位自動串接';
        }
    }

    function ensureSettingsModal() {
        let modal = document.getElementById('sys04TaxSyncModal');
        if (modal) return modal;

        modal = document.createElement('div');
        modal.id = 'sys04TaxSyncModal';
        modal.className = 'sys05-tax-modal-overlay';
        modal.style.display = 'none';
        modal.innerHTML = `
            <div class="sys05-tax-modal-card" role="dialog" aria-modal="true" aria-labelledby="sys05TaxModalTitle">
                <div class="sys05-tax-modal-header">
                    <h3 id="sys05TaxModalTitle">🧾 SYS_05 綜合所得稅串接設定</h3>
                    <button type="button" class="sys05-tax-close" onclick="window.Sys04TaxSync && Sys04TaxSync.closeSettingsModal()" title="關閉">&times;</button>
                </div>
                <div id="sys04TaxSyncModalBody" class="sys05-tax-modal-body"></div>
                <div class="sys05-tax-modal-footer">
                    <button type="button" class="btn-sub" style="color:#b8334a;" onclick="window.Sys04TaxSync && Sys04TaxSync.clearAllUnlockedSyncItems(false)">🧹 清除未鎖定連動筆</button>
                    <div style="display:flex; gap:8px; align-items:center;">
                        <button type="button" class="btn-sub" onclick="window.Sys04TaxSync && Sys04TaxSync.closeSettingsModal()">關閉</button>
                        <button type="button" class="btn" id="btnSys05TaxSaveAndSync" onclick="window.Sys04TaxSync && Sys04TaxSync.saveSettingsAndSync()">💾 儲存並立即同步</button>
                    </div>
                </div>
            </div>
        `;
        modal.addEventListener('click', e => {
            if (e.target === modal) closeSettingsModal();
        });
        document.body.appendChild(modal);
        return modal;
    }

    function buildMonthOptions(selectedVal, mode) {
        const opts = [];
        if (mode === 'refund') {
            opts.push({ v: 7, l: '7 月（第 1 批網路／手機報稅，預設）' });
            opts.push({ v: 10, l: '10 月（第 2 批人工／逾期紙本）' });
            opts.push({ v: 13, l: '次年 1 月（第 3 批逾期／核定改退）' });
            for (let m = 1; m <= 12; m++) {
                if (m === 7 || m === 10) continue;
                opts.push({ v: m, l: `${m} 月（自訂入帳月）` });
            }
        } else {
            opts.push({ v: 5, l: '5 月（法定申報直繳，預設）' });
            opts.push({ v: 6, l: '6 月（信用卡 6 月上旬請款）' });
            opts.push({ v: 7, l: '7 月（信用卡結帳延至 7 月帳單）' });
            opts.push({ v: 8, l: '8 月（信用卡結帳延至 8 月帳單）' });
            for (let m = 1; m <= 12; m++) {
                if (m >= 5 && m <= 8) continue;
                opts.push({ v: m, l: `${m} 月（自訂出帳月）` });
            }
        }
        return opts.map(o => `<option value="${o.v}" ${Number(selectedVal) === o.v ? 'selected' : ''}>${o.l}</option>`).join('');
    }

    async function renderSettingsModalBody() {
        const body = document.getElementById('sys04TaxSyncModalBody');
        if (!body) return;

        const bridge = await loadBridgeData();
        const updatedText = bridge && bridge.updatedAt
            ? new Date(bridge.updatedAt).toLocaleString('zh-TW', { hour12: false })
            : '尚未偵測到摘要';

        let previewHtml = '';
        if (!bridge || !bridge.years || Object.keys(bridge.years).length === 0) {
            previewHtml = `
                <div class="sys05-tax-warn-box">
                    <strong>⚠️ 尚未偵測到 SYS_05 稅額橋接摘要</strong>
                    <div style="margin-top:4px;">請先開啟一次「<b>5.綜合所得稅預估與試算系統</b>」，頁面載入或存檔後即會自動寫入各年度退稅／應繳摘要；回來再按「儲存並立即同步」即可。</div>
                </div>
            `;
        } else {
            const yrKeys = Object.keys(bridge.years).sort().slice(0, 12);
            const rows = yrKeys.map(k => {
                const rec = bridge.years[k];
                const incYr = String(rec.incomeYear || k);
                const rocYr = rec.rocYear || (Number(incYr) - 1911);
                const cf = Math.round(Number(rec.cashflowAmount) || 0);
                const target = computeTargetCoord(rec);
                const isLocked = !!(syncCfg.lockedYears && syncCfg.lockedYears[incYr]);
                const isClosed = target ? isClosedSafe(target.yIdx, target.mIdx) : false;

                let amtHtml = '<span style="color:#64748b;">兩平 $0</span>';
                let targetText = '不寫入';
                if (cf > 0 && target) {
                    amtHtml = `<span style="color:#15803d; font-weight:700;">退稅 +$${cf.toLocaleString()}</span>`;
                    targetText = `${target.calYear}/${String(target.month1Based).padStart(2, '0')} → 儲蓄利息/回饋/退稅`;
                } else if (cf < 0 && target) {
                    amtHtml = `<span style="color:#b8334a; font-weight:700;">繳稅 -$${Math.abs(cf).toLocaleString()}</span>`;
                    const colName = target.catSuffix === 'Cat6' ? '信用卡日常' : '其他支出';
                    targetText = `${target.calYear}/${String(target.month1Based).padStart(2, '0')} → ${colName}`;
                }

                let statusHtml = '<span class="sys05-preview-pill is-none">— 無需寫入</span>';
                if (cf !== 0 && target) {
                    if (isLocked) {
                        statusHtml = `<span class="sys05-preview-pill is-locked">🔒 實績鎖定</span> <button type="button" class="sys05-mini-link" onclick="window.Sys04TaxSync && Sys04TaxSync.unlockIncomeYear('${incYr}')">解除</button>`;
                    } else if (isClosed) {
                        statusHtml = '<span class="sys05-preview-pill is-closed">🔒 月份已結</span>';
                    } else {
                        const detailsMap = getDetailsRef() || {};
                        const cellList = Array.isArray(detailsMap[target.cellKey]) ? detailsMap[target.cellKey] : [];
                        const matched = cellList.find(it => isSys05TaxItem(it) && String(it.taxIncomeYear) === incYr);
                        if (matched) {
                            const matchedAmt = Math.round(Number(matched.amount) || 0);
                            if (matchedAmt === target.amount) {
                                statusHtml = '<span class="sys05-preview-pill is-synced">✅ 已同步</span>';
                            } else {
                                statusHtml = '<span class="sys05-preview-pill is-update">🔄 待更新</span>';
                            }
                        } else {
                            statusHtml = '<span class="sys05-preview-pill">⏳ 待同步</span>';
                        }
                    }
                }

                return `
                    <tr>
                        <td class="mono">${incYr}（${rocYr}年）</td>
                        <td class="mono">${amtHtml}</td>
                        <td>${escapeHtml(targetText)}</td>
                        <td>${statusHtml}</td>
                    </tr>
                `;
            }).join('');

            previewHtml = `
                <div class="sys05-tax-preview-wrap">
                    <div class="sys05-tax-preview-head">
                        <span>📊 SYS_05 各年度試算預覽（前 12 年・更新於 ${escapeHtml(updatedText)}）</span>
                        <span style="font-size:11px; color:#64748b;">所得年度 Y → 對應次年 Y+1 報稅／退稅</span>
                    </div>
                    <div class="sys05-tax-table-scroll">
                        <table class="sys05-tax-preview-table">
                            <thead>
                                <tr><th>所得年度</th><th>報稅季單筆現金流</th><th>對應 SYS_04 入帳位置</th><th>狀態</th></tr>
                            </thead>
                            <tbody>${rows}</tbody>
                        </table>
                    </div>
                </div>
            `;
        }

        body.innerHTML = `
            <div class="sys05-tax-switch-card">
                <label class="sys05-tax-toggle-label">
                    <input type="checkbox" id="sys05TaxEnabledChk" ${syncCfg.enabled ? 'checked' : ''}>
                    <span><b>啟用 SYS_05 綜所稅雙欄位自動串接</b>（退稅入「儲蓄利息/回饋/退稅」、繳稅入「其他支出／信用卡」，並完整保留同格手寫明細）</span>
                </label>
                <label class="sys05-tax-toggle-label" style="margin-top:6px; font-size:12px; color:#475569;">
                    <input type="checkbox" id="sys05TaxMainLedgerChk" ${syncCfg.mainLedgerOnly ? 'checked' : ''}>
                    <span>僅同步至「主帳本」（防止誤寫入備用／模擬帳本）</span>
                </label>
            </div>

            <div class="sys05-tax-grid">
                <div class="sys05-tax-field">
                    <label for="sys05RefundMonthSel">💚 退稅入帳月份（常規收入 → 儲蓄利息/回饋/退稅）</label>
                    <select id="sys05RefundMonthSel">${buildMonthOptions(syncCfg.refundMonth, 'refund')}</select>
                </div>
                <div class="sys05-tax-field">
                    <label for="sys05PayMonthSel">❤️ 繳稅出帳月份（日常/固定支出）</label>
                    <select id="sys05PayMonthSel">${buildMonthOptions(syncCfg.payMonth, 'pay')}</select>
                </div>
                <div class="sys05-tax-field" style="grid-column: 1 / -1;">
                    <label for="sys05PayTargetCatSel">🧾 應繳稅額寫入欄位（避免與信用卡手寫帳單重複記帳）</label>
                    <select id="sys05PayTargetCatSel">
                        <option value="Cat8" ${syncCfg.payTargetCat === 'Cat8' ? 'selected' : ''}>日常/固定支出 → 其他支出（預設）</option>
                        <option value="Cat6" ${syncCfg.payTargetCat === 'Cat6' ? 'selected' : ''}>日常/固定支出 → 信用卡日常（刷卡繳稅時適用）</option>
                    </select>
                </div>
            </div>

            ${previewHtml}

            <div class="sys05-tax-hint">
                💡 <b>防呆保護：</b>已按「<b>已結</b>」鎖定的歷史月份絕不覆寫；退稅／繳稅實際入帳後，可在明細內點擊「🔒」轉為實績鎖定，後續在 SYS_05 做情境試算也不會更動該筆實績。
            </div>
        `;
    }

    async function openSettingsModal() {
        const modal = ensureSettingsModal();
        modal.style.display = 'flex';
        await renderSettingsModalBody();
    }

    function closeSettingsModal() {
        const modal = document.getElementById('sys04TaxSyncModal');
        if (modal) modal.style.display = 'none';
    }

    async function saveSettingsAndSync() {
        const enEl = document.getElementById('sys05TaxEnabledChk');
        const mainEl = document.getElementById('sys05TaxMainLedgerChk');
        const refEl = document.getElementById('sys05RefundMonthSel');
        const payEl = document.getElementById('sys05PayMonthSel');
        const catEl = document.getElementById('sys05PayTargetCatSel');

        if (enEl) syncCfg.enabled = !!enEl.checked;
        if (mainEl) syncCfg.mainLedgerOnly = !!mainEl.checked;
        if (refEl) syncCfg.refundMonth = Number(refEl.value) || 7;
        if (payEl) syncCfg.payMonth = Number(payEl.value) || 5;
        if (catEl) syncCfg.payTargetCat = (catEl.value === 'Cat6') ? 'Cat6' : 'Cat8';
        saveCfg();

        if (syncCfg.enabled) {
            await applySyncToLedger({ silent: false, recordUndo: true });
        } else if (typeof showToast === 'function') {
            showToast('ℹ️ 已關閉 SYS_05 綜所稅自動串接（既有明細保留，如需移除請點「清除未鎖定連動筆」）', 'info', 2800);
        }

        const dm = document.getElementById('detailModal');
        if (dm && dm.style.display === 'flex' && typeof currentActiveKey !== 'undefined') {
            refreshDetailModalControls(currentActiveYear, currentActiveMonth, currentActiveKey);
        }
        await renderSettingsModalBody();
    }

    /* =========================================================================
       Part A: #detailModal 雙角拖曳縮放（左上角 NW ＋ 右下角 SE）
    ========================================================================= */
    function loadSavedModalSize() {
        try {
            const raw = localStorage.getItem(MODAL_SIZE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed && Number(parsed.width) >= 520 && Number(parsed.height) >= 360) {
                return { width: Number(parsed.width), height: Number(parsed.height) };
            }
        } catch (e) {}
        return null;
    }

    function saveModalSize(w, h) {
        try {
            localStorage.setItem(MODAL_SIZE_KEY, JSON.stringify({ width: Math.round(w), height: Math.round(h) }));
        } catch (e) {}
    }

    function clearSavedModalSize() {
        try { localStorage.removeItem(MODAL_SIZE_KEY); } catch (e) {}
    }

    function applySavedSizeToDetailModal(dialog) {
        if (!dialog) return;
        const resetBtn = document.getElementById('btnDetailModalResetSize');
        if (window.innerWidth < 768) {
            dialog.classList.remove('is-custom-sized');
            dialog.style.width = '';
            dialog.style.height = '';
            if (resetBtn) resetBtn.style.display = 'none';
            return;
        }
        const saved = loadSavedModalSize();
        if (!saved) {
            dialog.classList.remove('is-custom-sized');
            dialog.style.width = '';
            dialog.style.height = '';
            if (resetBtn) resetBtn.style.display = 'none';
            return;
        }
        const maxW = Math.max(640, Math.floor(window.innerWidth * 0.96));
        const maxH = Math.max(420, Math.floor(window.innerHeight * 0.94));
        const w = Math.max(640, Math.min(maxW, saved.width));
        const h = Math.max(420, Math.min(maxH, saved.height));
        dialog.style.width = `${w}px`;
        dialog.style.height = `${h}px`;
        dialog.classList.add('is-custom-sized');
        if (resetBtn) resetBtn.style.display = 'inline-flex';
    }

    function resetDetailModalSize() {
        const modalEl = document.getElementById('detailModal');
        const dialog = modalEl ? modalEl.querySelector('.modal-content') : null;
        clearSavedModalSize();
        if (dialog) {
            dialog.classList.remove('is-custom-sized');
            dialog.style.width = '';
            dialog.style.height = '';
            if (typeof applyModalOffset === 'function') {
                applyModalOffset('detailModal', dialog, 0, 0, true);
            }
        }
        const resetBtn = document.getElementById('btnDetailModalResetSize');
        if (resetBtn) resetBtn.style.display = 'none';
        if (typeof showToast === 'function') {
            showToast('↺ 明細視窗已還原為預設大小與置中位置', 'info', 1800);
        }
    }

    function initDetailModalResize() {
        if (resizeInited) return;
        const modalEl = document.getElementById('detailModal');
        const dialog = modalEl ? modalEl.querySelector('.modal-content') : null;
        const header = dialog ? dialog.querySelector('.modal-header') : null;
        if (!modalEl || !dialog || !header) return;
        resizeInited = true;

        // 1. 標題列右側加入「↺ 還原大小」精簡按鈕（置於關閉按鈕左側，僅在調整大小後顯示）
        const closeBtn = header.querySelector('.close-btn');
        if (closeBtn && !document.getElementById('btnDetailModalResetSize')) {
            const rightWrap = document.createElement('div');
            rightWrap.style.cssText = 'display:flex; align-items:center; gap:8px;';
            const resetBtn = document.createElement('button');
            resetBtn.type = 'button';
            resetBtn.id = 'btnDetailModalResetSize';
            resetBtn.className = 'sys04-modal-reset-size-btn';
            resetBtn.title = '還原明細視窗預設大小（也可雙擊左上或右下縮放角）';
            resetBtn.textContent = '↺ 還原大小';
            resetBtn.style.display = 'none';
            resetBtn.addEventListener('click', e => {
                e.stopPropagation();
                resetDetailModalSize();
            });
            closeBtn.parentNode.insertBefore(rightWrap, closeBtn);
            rightWrap.appendChild(resetBtn);
            rightWrap.appendChild(closeBtn);
        }

        // 2. 注入左上角（NW）與右下角（SE）縮放握把
        ['nw', 'se'].forEach(corner => {
            if (dialog.querySelector(`.sys04-resize-handle-${corner}`)) return;
            const handle = document.createElement('div');
            handle.className = `sys04-resize-handle sys04-resize-handle-${corner}`;
            handle.dataset.corner = corner;
            handle.title = corner === 'nw'
                ? '按住左上角拖曳放大／縮小視窗（雙擊還原預設大小）'
                : '按住右下角拖曳放大／縮小視窗（雙擊還原預設大小）';
            dialog.appendChild(handle);

            let resizing = false;
            let activePid = null;
            let startX = 0, startY = 0;
            let startW = 0, startH = 0;
            let startOffX = 0, startOffY = 0;

            handle.addEventListener('pointerdown', e => {
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                if (window.innerWidth < 768) return;
                e.preventDefault();
                e.stopPropagation();
                resizing = true;
                activePid = e.pointerId;
                const rect = dialog.getBoundingClientRect();
                startX = e.clientX;
                startY = e.clientY;
                startW = rect.width;
                startH = rect.height;
                startOffX = Number(dialog.dataset.dragX) || 0;
                startOffY = Number(dialog.dataset.dragY) || 0;
                dialog.classList.add('is-resizing', 'is-custom-sized');
                dialog.style.width = `${Math.round(startW)}px`;
                dialog.style.height = `${Math.round(startH)}px`;
                if (handle.setPointerCapture) {
                    try { handle.setPointerCapture(e.pointerId); } catch (err) {}
                }
            });

            handle.addEventListener('pointermove', e => {
                if (!resizing || e.pointerId !== activePid) return;
                e.preventDefault();
                const dx = e.clientX - startX;
                const dy = e.clientY - startY;
                const minW = 640;
                const minH = 420;
                const maxW = Math.max(minW, Math.floor(window.innerWidth * 0.96));
                const maxH = Math.max(minH, Math.floor(window.innerHeight * 0.94));

                const rawW = corner === 'se' ? (startW + dx) : (startW - dx);
                const rawH = corner === 'se' ? (startH + dy) : (startH - dy);
                const newW = Math.max(minW, Math.min(maxW, rawW));
                const newH = Math.max(minH, Math.min(maxH, rawH));

                const actualDW = newW - startW;
                const actualDH = newH - startH;

                // Flex 置中座標系下，寬高增減會向兩側各擴展 1/2，因此同步偏移 ±dW/2、±dH/2 以精準鎖定對角錨點
                const newOffX = corner === 'se' ? (startOffX + actualDW / 2) : (startOffX - actualDW / 2);
                const newOffY = corner === 'se' ? (startOffY + actualDH / 2) : (startOffY - actualDH / 2);

                dialog.style.width = `${Math.round(newW)}px`;
                dialog.style.height = `${Math.round(newH)}px`;
                if (typeof applyModalOffset === 'function') {
                    applyModalOffset('detailModal', dialog, newOffX, newOffY, false);
                }
            });

            const finishResize = e => {
                if (!resizing || (activePid !== null && e.pointerId !== activePid)) return;
                resizing = false;
                activePid = null;
                dialog.classList.remove('is-resizing');
                if (handle.releasePointerCapture) {
                    try { handle.releasePointerCapture(e.pointerId); } catch (err) {}
                }
                const rect = dialog.getBoundingClientRect();
                saveModalSize(rect.width, rect.height);
                const resetBtn = document.getElementById('btnDetailModalResetSize');
                if (resetBtn) resetBtn.style.display = 'inline-flex';
                if (typeof applyModalOffset === 'function') {
                    const fx = Number(dialog.dataset.dragX) || 0;
                    const fy = Number(dialog.dataset.dragY) || 0;
                    applyModalOffset('detailModal', dialog, fx, fy, true);
                }
                if (typeof lastModalDragEndAt !== 'undefined') {
                    try { lastModalDragEndAt = Date.now(); } catch (err) {}
                }
            };

            handle.addEventListener('pointerup', finishResize);
            handle.addEventListener('pointercancel', finishResize);
            handle.addEventListener('dblclick', e => {
                e.stopPropagation();
                resetDetailModalSize();
            });
        });

        // 每次開啟 #detailModal 時自動套用記憶尺寸
        const observer = new MutationObserver(() => {
            if (window.getComputedStyle(modalEl).display !== 'none') {
                applySavedSizeToDetailModal(dialog);
            }
        });
        observer.observe(modalEl, { attributes: true, attributeFilter: ['style'] });

        window.addEventListener('resize', () => {
            if (window.getComputedStyle(modalEl).display !== 'none') {
                applySavedSizeToDetailModal(dialog);
            }
        });
    }

    function initCrossTabListeners() {
        if (syncInited) return;
        syncInited = true;

        try {
            if (typeof BroadcastChannel !== 'undefined') {
                taxBc = new BroadcastChannel('FLOWSYSTEM_SYNC');
                taxBc.onmessage = async ev => {
                    const msg = ev && ev.data;
                    if (!msg) return;
                    if (msg.type === 'SYS05_TAX_BRIDGE_UPDATED') {
                        await loadBridgeData();
                        if (syncCfg.enabled) {
                            await applySyncToLedger({ silent: true, recordUndo: false });
                        }
                        const modal = document.getElementById('sys04TaxSyncModal');
                        if (modal && modal.style.display === 'flex') renderSettingsModalBody();
                    }
                };
            }
        } catch (e) {}

        window.addEventListener('storage', async ev => {
            if (ev && ev.key === BRIDGE_KEY) {
                await loadBridgeData();
                if (syncCfg.enabled) {
                    await applySyncToLedger({ silent: true, recordUndo: false });
                }
                const modal = document.getElementById('sys04TaxSyncModal');
                if (modal && modal.style.display === 'flex') renderSettingsModalBody();
            }
        });
    }

    async function init() {
        initDetailModalResize();
        initCrossTabListeners();
        updateTopToolbarBadge();
        await loadBridgeData();
        if (syncCfg.enabled) {
            setTimeout(() => {
                applySyncToLedger({ silent: true, recordUndo: false });
            }, 600);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => setTimeout(init, 250));
    } else {
        setTimeout(init, 250);
    }

    global.Sys04TaxSync = {
        VERSION: '3.45.4',
        init,
        openSettingsModal,
        closeSettingsModal,
        saveSettingsAndSync,
        applySyncToLedger,
        clearAllUnlockedSyncItems,
        lockDetailItemAsActual,
        unlockIncomeYear,
        renderDetailBadgesHtml,
        renderDetailActionButtonHtml,
        refreshDetailModalControls,
        resetDetailModalSize
    };
})(window);
