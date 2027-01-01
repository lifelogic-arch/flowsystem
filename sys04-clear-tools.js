/**
 * sys04-clear-tools.js — FlowSystem v3.29 SYS_04 三模式清空引擎（單格／整欄／整列）
 * 特性：
 *   - 嚴格保護已結帳月份（已結），無論單格、整欄或整列皆自動跳過絕不刪除。
 *   - 完整整合 SYS_04 既有一鍵復原（pushHistory / undo / Ctrl+Z）。
 *   - 高對比暖白右鍵快捷選單與確認彈窗，嚴禁使用 backdrop-filter: blur。
 *   - 完整支援 IndexedDB（透過 saveToLocalStorage(true)）與雙主題（mist_sage / mist_sakura）。
 */
(function (global) {
    'use strict';

    const EDITABLE_COL_SUFFIXES = [
        'Cat0', 'Cat1', 'Cat2',
        'BudgetLimit',
        'Cat3', 'Cat4', 'Cat5', 'Cat6', 'Cat7', 'Cat8', 'Cat9', 'Cat10',
        'Cat11', 'Cat12', 'Cat13',
        'Cat14', 'Cat15',
        'Cat16', 'Cat17',
        'Cat18',
        'ReserveFund',
        'AssetCost', 'AssetMarket', 'AssetPledge', 'AssetLoan'
    ];

    const EDITABLE_COL_SET = new Set(EDITABLE_COL_SUFFIXES);

    const SPECIAL_COL_NAMES = {
        BudgetLimit: '支出上限',
        ReserveFund: '固定預備金',
        AssetCost: '股票基金成本',
        AssetMarket: '股票基金現值',
        AssetPledge: '質押負債',
        AssetLoan: '借貸負債'
    };

    let activeConfirmState = null;

    function escapeHtml(str) {
        return String(str ?? '').replace(/[&<>"']/g, s => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[s]));
    }

    function getStartYear() {
        const el = document.getElementById('startYear');
        const v = el ? parseInt(el.value, 10) : 2026;
        return isNaN(v) ? 2026 : v;
    }

    function yToCalendarYear(y) {
        return getStartYear() + (Number(y) - 1);
    }

    function getMonthLabel(m) {
        if (typeof MONTHS !== 'undefined' && MONTHS[m]) return MONTHS[m];
        return `${Number(m) + 1}月`;
    }

    function getColDisplayName(colSuffix) {
        if (SPECIAL_COL_NAMES[colSuffix]) return SPECIAL_COL_NAMES[colSuffix];
        const m = String(colSuffix || '').match(/^Cat(\d+)$/);
        if (m) {
            const idx = parseInt(m[1], 10);
            if (typeof getAccountItemDisplayName === 'function') {
                return getAccountItemDisplayName(idx);
            }
            if (typeof CATEGORIES !== 'undefined' && CATEGORIES[idx]) {
                return String(CATEGORIES[idx].name || colSuffix).replace(/<br\s*\/?>/gi, ' ').trim();
            }
        }
        return String(colSuffix || '');
    }

    function parseCellKey(key) {
        const m = String(key || '').match(/^Y(\d+)_M(\d+)_([A-Za-z0-9]+)$/);
        if (!m) return null;
        const y = parseInt(m[1], 10);
        const month = parseInt(m[2], 10);
        const colSuffix = m[3];
        if (!EDITABLE_COL_SET.has(colSuffix)) return null;
        if (month < 0 || month > 11 || y < 1) return null;
        return { y, m: month, colSuffix };
    }

    function isClosed(y, m) {
        if (typeof isMonthClosed === 'function') return !!isMonthClosed(y, m);
        return !!(typeof closedMonths !== 'undefined' && closedMonths && closedMonths[`Y${y}_M${m}`]);
    }

    function isConsolidatedReadOnly() {
        return typeof isViewingConsolidatedFlow === 'function' && isViewingConsolidatedFlow();
    }

    function getDetailsMap() {
        return (typeof detailsData !== 'undefined' && detailsData) ? detailsData : {};
    }

    function getClosedMap() {
        return (typeof closedMonths !== 'undefined' && closedMonths) ? closedMonths : {};
    }

    function sumListAmount(list, useAbs) {
        if (!Array.isArray(list)) return 0;
        let total = 0;
        for (let i = 0; i < list.length; i++) {
            const amt = Math.round(Number(list[i] && list[i].amount) || 0);
            total += useAbs ? Math.abs(amt) : amt;
        }
        return total;
    }

    function formatCurrency(val) {
        const n = Math.round(Number(val) || 0);
        if (n < 0) return `-$${Math.abs(n).toLocaleString('zh-TW')}`;
        return `$${n.toLocaleString('zh-TW')}`;
    }

    /* =============================================================
       試算統計函式（單格 / 整欄 / 整列）
       ============================================================= */
    function computeCellStats(y, m, colSuffix) {
        const key = `Y${y}_M${m}_${colSuffix}`;
        const closed = isClosed(y, m);
        const list = Array.isArray(getDetailsMap()[key]) ? getDetailsMap()[key] : [];
        return {
            key,
            y,
            m,
            colSuffix,
            colName: getColDisplayName(colSuffix),
            calYear: yToCalendarYear(y),
            monthLabel: getMonthLabel(m),
            isClosed: closed,
            recordCount: closed ? 0 : list.length,
            rawRecordCount: list.length,
            totalAmount: closed ? 0 : sumListAmount(list, false)
        };
    }

    function computeColumnStats(targetY, colSuffix, scope) {
        const dMap = getDetailsMap();
        const cMap = getClosedMap();
        const suffixToken = `_${colSuffix}`;
        const matchedKeys = [];
        const openMonthSet = new Set();
        const closedMonthSet = new Set();
        let totalRecords = 0;
        let totalAmount = 0;
        let maxCalYear = yToCalendarYear(targetY);

        // 先統計範圍內的已結帳月份
        if (scope === 'year') {
            for (let m = 0; m < 12; m++) {
                if (isClosed(targetY, m)) {
                    closedMonthSet.add(`Y${targetY}_M${m}`);
                }
            }
        } else {
            Object.keys(cMap).forEach(ck => {
                if (!cMap[ck]) return;
                const mm = ck.match(/^Y(\d+)_M(\d+)$/);
                if (!mm) return;
                const cy = parseInt(mm[1], 10);
                const cm = parseInt(mm[2], 10);
                if (cy >= targetY && cm >= 0 && cm <= 11) {
                    closedMonthSet.add(`Y${cy}_M${cm}`);
                }
            });
        }

        // 掃描 detailsData 內符合該欄位的明細
        Object.keys(dMap).forEach(key => {
            if (!key.endsWith(suffixToken)) return;
            const parsed = parseCellKey(key);
            if (!parsed || parsed.colSuffix !== colSuffix) return;
            if (scope === 'year' && parsed.y !== targetY) return;
            if (scope === 'future' && parsed.y < targetY) return;

            const list = Array.isArray(dMap[key]) ? dMap[key] : [];
            if (list.length === 0) return;

            const ymKey = `Y${parsed.y}_M${parsed.m}`;
            if (isClosed(parsed.y, parsed.m)) {
                closedMonthSet.add(ymKey);
                return;
            }

            matchedKeys.push(key);
            openMonthSet.add(ymKey);
            totalRecords += list.length;
            totalAmount += sumListAmount(list, false);
            const cy = yToCalendarYear(parsed.y);
            if (cy > maxCalYear) maxCalYear = cy;
        });

        return {
            targetY,
            calYear: yToCalendarYear(targetY),
            maxCalYear,
            colSuffix,
            colName: getColDisplayName(colSuffix),
            scope,
            matchedKeys,
            affectedMonths: openMonthSet.size,
            skippedClosedMonths: closedMonthSet.size,
            totalRecords,
            totalAmount
        };
    }

    function computeRowStats(y, m) {
        const dMap = getDetailsMap();
        const closed = isClosed(y, m);
        const matchedKeys = [];
        const breakdown = [];
        let totalRecords = 0;
        let totalAbsAmount = 0;

        if (!closed) {
            EDITABLE_COL_SUFFIXES.forEach(colSuffix => {
                const key = `Y${y}_M${m}_${colSuffix}`;
                const list = Array.isArray(dMap[key]) ? dMap[key] : [];
                if (list.length > 0) {
                    matchedKeys.push(key);
                    totalRecords += list.length;
                    const amtAbs = sumListAmount(list, true);
                    totalAbsAmount += amtAbs;
                    breakdown.push({
                        colSuffix,
                        colName: getColDisplayName(colSuffix),
                        count: list.length,
                        amount: sumListAmount(list, false)
                    });
                }
            });
        }

        return {
            y,
            m,
            calYear: yToCalendarYear(y),
            monthLabel: getMonthLabel(m),
            isClosed: closed,
            matchedKeys,
            affectedCols: breakdown.length,
            totalRecords,
            totalAmount: totalAbsAmount,
            breakdown
        };
    }

    /* =============================================================
       DOM 結構建立（右鍵選單 + 高對比確認視窗）
       ============================================================= */
    function ensureDomElements() {
        if (!document.getElementById('sys04ClearContextMenu')) {
            const menu = document.createElement('div');
            menu.id = 'sys04ClearContextMenu';
            menu.className = 'sys04-clear-ctx-menu';
            menu.setAttribute('role', 'menu');
            menu.style.display = 'none';
            document.body.appendChild(menu);
        }

        if (!document.getElementById('sys04ClearConfirmModal')) {
            const modal = document.createElement('div');
            modal.id = 'sys04ClearConfirmModal';
            modal.className = 'modal sys04-clear-confirm-modal';
            modal.style.display = 'none';
            modal.style.zIndex = '2200';
            modal.innerHTML = `
                <div class="modal-content sys04-clear-modal-box" role="dialog" aria-modal="true" aria-labelledby="sys04ClearModalTitle">
                    <div class="modal-header sys04-clear-modal-header">
                        <h3 id="sys04ClearModalTitle">🗑 確認清空明細</h3>
                        <span class="close-btn" id="sys04ClearModalCloseBtn" title="關閉">&times;</span>
                    </div>
                    <div class="sys04-clear-modal-body" id="sys04ClearModalBody"></div>
                    <div class="sys04-clear-modal-footer">
                        <button type="button" class="btn-sub" id="btnCancelClearExec">取消</button>
                        <button type="button" class="btn-clear-danger" id="btnConfirmClearExec">🗑 確認清空</button>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);

            modal.addEventListener('click', (e) => {
                if (e.target === modal) closeConfirmModal();
            });
            document.getElementById('sys04ClearModalCloseBtn').addEventListener('click', closeConfirmModal);
            document.getElementById('btnCancelClearExec').addEventListener('click', closeConfirmModal);
            document.getElementById('btnConfirmClearExec').addEventListener('click', executeActiveClear);
        }
    }

    function hideContextMenu() {
        const menu = document.getElementById('sys04ClearContextMenu');
        if (menu) {
            menu.style.display = 'none';
            menu.innerHTML = '';
        }
    }

    function closeConfirmModal() {
        const modal = document.getElementById('sys04ClearConfirmModal');
        if (modal) modal.style.display = 'none';
        activeConfirmState = null;
    }

    function isConfirmModalOpen() {
        const modal = document.getElementById('sys04ClearConfirmModal');
        return !!(modal && modal.style.display === 'flex');
    }

    /* =============================================================
       入口 1：明細彈窗內「🗑 清空此格」按鈕狀態同步與觸發
       ============================================================= */
    function updateDetailModalClearButton() {
        const btn = document.getElementById('btnClearCellDetails');
        if (!btn) return;

        const key = (typeof currentActiveKey !== 'undefined') ? currentActiveKey : null;
        if (!key || String(key).startsWith('CAL_DAY_')) {
            btn.style.display = 'none';
            return;
        }
        const parsed = parseCellKey(key);
        if (!parsed) {
            btn.style.display = 'none';
            return;
        }

        btn.style.display = 'inline-flex';
        const closed = isClosed(parsed.y, parsed.m);
        const readOnly = isConsolidatedReadOnly();
        const list = Array.isArray(getDetailsMap()[key]) ? getDetailsMap()[key] : [];
        const hasRecords = list.length > 0;

        if (readOnly) {
            btn.disabled = true;
            btn.title = '多帳本彙整檢視中（唯讀），無法清空';
        } else if (closed) {
            btn.disabled = true;
            btn.title = '本月已結帳鎖定，無法清空此格明細';
        } else if (!hasRecords) {
            btn.disabled = true;
            btn.title = '此格目前無明細可清空';
        } else {
            btn.disabled = false;
            btn.title = `清空此格全部 ${list.length} 筆明細（可按 ↶ 復原）`;
        }
    }

    function openCellClearFromDetailModal() {
        const key = (typeof currentActiveKey !== 'undefined') ? currentActiveKey : null;
        const parsed = parseCellKey(key);
        if (!parsed) return;
        openCellClearModal(parsed.y, parsed.m, parsed.colSuffix);
    }

    /* =============================================================
       確認視窗開啟：單格 / 整欄 / 整列
       ============================================================= */
    function openCellClearModal(y, m, colSuffix) {
        hideContextMenu();
        if (isConsolidatedReadOnly()) {
            if (typeof showToast === 'function') showToast('📊 目前為多帳本彙整檢視（唯讀），請切回單一帳本後再操作！', 'info', 2600);
            return;
        }
        const stats = computeCellStats(y, m, colSuffix);
        if (stats.isClosed) {
            if (typeof showToast === 'function') showToast(`🔒 ${stats.calYear}年 ${stats.monthLabel} 已結帳鎖定，不可清空！`, 'warning', 2600);
            return;
        }
        if (stats.recordCount === 0) {
            if (typeof showToast === 'function') showToast(`${stats.calYear}年 ${stats.monthLabel}【${stats.colName}】目前無明細可清空`, 'info', 2200);
            return;
        }

        ensureDomElements();
        activeConfirmState = { mode: 'cell', y, m, colSuffix };

        document.getElementById('sys04ClearModalTitle').textContent = '🗑 確認清空單一格子明細';
        document.getElementById('sys04ClearModalBody').innerHTML = `
            <div class="sys04-clear-target-pill">
                <span>目標格子：</span>
                <strong>${stats.calYear}年 ${escapeHtml(stats.monthLabel)}・【${escapeHtml(stats.colName)}】</strong>
            </div>
            <div class="sys04-clear-stats-box">
                <div class="sys04-clear-stat-row">
                    <span>影響範圍</span>
                    <strong>1 個月（單一儲存格）</strong>
                </div>
                <div class="sys04-clear-stat-row">
                    <span>將刪除明細</span>
                    <strong class="sys04-clear-danger-num">${stats.recordCount} 筆明細（合計 ${escapeHtml(formatCurrency(stats.totalAmount))}）</strong>
                </div>
            </div>
            <div class="sys04-clear-safety-note">
                <span>↶ 清空後若反悔，可立即點擊工具列 <strong>復原 (Ctrl+Z)</strong> 完整救回。</span>
            </div>
        `;
        const confirmBtn = document.getElementById('btnConfirmClearExec');
        confirmBtn.disabled = false;
        confirmBtn.textContent = `🗑 確認清空 (${stats.recordCount} 筆)`;
        document.getElementById('sys04ClearConfirmModal').style.display = 'flex';
    }

    function renderColumnConfirmBody(targetY, colSuffix, scope) {
        const stats = computeColumnStats(targetY, colSuffix, scope);
        const bodyEl = document.getElementById('sys04ClearModalBody');
        const confirmBtn = document.getElementById('btnConfirmClearExec');
        if (!bodyEl || !confirmBtn) return;

        const yearLabel = `${stats.calYear} 年（1～12 月）`;
        const futureLabel = `${stats.calYear} 年起至未來全部年度`;

        bodyEl.innerHTML = `
            <div class="sys04-clear-target-pill">
                <span>目標科目欄位：</span>
                <strong>【${escapeHtml(stats.colName)}】</strong>
            </div>
            <div class="sys04-clear-scope-group" role="radiogroup" aria-label="整欄清空範圍">
                <label class="sys04-clear-radio-card ${scope === 'year' ? 'is-selected' : ''}">
                    <input type="radio" name="sys04ColClearScope" value="year" ${scope === 'year' ? 'checked' : ''}>
                    <div class="sys04-clear-radio-text">
                        <div class="sys04-clear-radio-title">選項 A（預設）：僅清空 ${escapeHtml(yearLabel)}</div>
                        <div class="sys04-clear-radio-sub">僅清除 ${stats.calYear} 年度該欄所有未結帳月份之明細</div>
                    </div>
                </label>
                <label class="sys04-clear-radio-card ${scope === 'future' ? 'is-selected' : ''}">
                    <input type="radio" name="sys04ColClearScope" value="future" ${scope === 'future' ? 'checked' : ''}>
                    <div class="sys04-clear-radio-text">
                        <div class="sys04-clear-radio-title">選項 B：清空 ${escapeHtml(futureLabel)}</div>
                        <div class="sys04-clear-radio-sub">清除 ${stats.calYear} 年及往後所有年度該欄未結帳月份之明細</div>
                    </div>
                </label>
            </div>
            <div class="sys04-clear-stats-box" id="sys04ColClearLiveSummary">
                <div class="sys04-clear-stat-row">
                    <span>即時試算結果</span>
                    <strong class="${stats.totalRecords > 0 ? 'sys04-clear-danger-num' : ''}">將刪除 ${stats.affectedMonths} 個月、共 ${stats.totalRecords} 筆明細（合計 ${escapeHtml(formatCurrency(stats.totalAmount))}）</strong>
                </div>
                <div class="sys04-clear-stat-row sys04-clear-closed-skip">
                    <span>🔒 已結帳月保護</span>
                    <strong>已自動跳過 ${stats.skippedClosedMonths} 個已結帳月份</strong>
                </div>
            </div>
            ${stats.totalRecords === 0 ? `<div class="sys04-clear-empty-warn">⚠️ 此範圍內沒有可清空的未結帳明細。</div>` : ''}
            <div class="sys04-clear-safety-note">
                <span>↶ 清空後將立即重算期末現金與淨資產，隨時可按 <strong>↶ 復原 (Ctrl+Z)</strong> 100% 救回。</span>
            </div>
        `;

        bodyEl.querySelectorAll('input[name="sys04ColClearScope"]').forEach(radio => {
            radio.addEventListener('change', (e) => {
                const nextScope = e.target.value === 'future' ? 'future' : 'year';
                if (activeConfirmState) activeConfirmState.scope = nextScope;
                renderColumnConfirmBody(targetY, colSuffix, nextScope);
            });
        });

        confirmBtn.disabled = (stats.totalRecords === 0);
        confirmBtn.textContent = stats.totalRecords > 0
            ? `🗑 確認清空 (${stats.totalRecords} 筆)`
            : '無可清空明細';
    }

    function openColumnClearModal(targetY, colSuffix) {
        hideContextMenu();
        if (isConsolidatedReadOnly()) {
            if (typeof showToast === 'function') showToast('📊 目前為多帳本彙整檢視（唯讀），請切回單一帳本後再操作！', 'info', 2600);
            return;
        }
        if (!EDITABLE_COL_SET.has(colSuffix)) return;

        ensureDomElements();
        activeConfirmState = { mode: 'column', targetY: Number(targetY), colSuffix, scope: 'year' };
        document.getElementById('sys04ClearModalTitle').textContent = '🗑 清空單一整欄（直向）';
        renderColumnConfirmBody(Number(targetY), colSuffix, 'year');
        document.getElementById('sys04ClearConfirmModal').style.display = 'flex';
    }

    function openRowClearModal(y, m) {
        hideContextMenu();
        if (isConsolidatedReadOnly()) {
            if (typeof showToast === 'function') showToast('📊 目前為多帳本彙整檢視（唯讀），請切回單一帳本後再操作！', 'info', 2600);
            return;
        }
        const stats = computeRowStats(Number(y), Number(m));
        if (stats.isClosed) {
            if (typeof showToast === 'function') showToast(`🔒 ${stats.calYear}年 ${stats.monthLabel} 已結帳鎖定，不可清空整列！`, 'warning', 2600);
            return;
        }

        ensureDomElements();
        activeConfirmState = { mode: 'row', y: Number(y), m: Number(m) };

        const breakdownHtml = stats.breakdown.length > 0
            ? `<div class="sys04-clear-breakdown">
                ${stats.breakdown.map(b => `<span class="sys04-clear-chip">${escapeHtml(b.colName)} (${b.count}筆)</span>`).join('')}
               </div>`
            : '';

        document.getElementById('sys04ClearModalTitle').textContent = '🗑 清空單一整列（橫向全月）';
        document.getElementById('sys04ClearModalBody').innerHTML = `
            <div class="sys04-clear-target-pill">
                <span>目標月份：</span>
                <strong>${stats.calYear}年 ${escapeHtml(stats.monthLabel)}（全月可編輯欄位）</strong>
            </div>
            <div class="sys04-clear-stats-box">
                <div class="sys04-clear-stat-row">
                    <span>影響欄位數</span>
                    <strong>${stats.affectedCols} 個有明細之可編輯欄位</strong>
                </div>
                <div class="sys04-clear-stat-row">
                    <span>將刪除明細</span>
                    <strong class="${stats.totalRecords > 0 ? 'sys04-clear-danger-num' : ''}">共 ${stats.totalRecords} 筆明細（金額合計 ${escapeHtml(formatCurrency(stats.totalAmount))}）</strong>
                </div>
            </div>
            ${breakdownHtml}
            ${stats.totalRecords === 0 ? `<div class="sys04-clear-empty-warn">⚠️ ${stats.calYear}年 ${escapeHtml(stats.monthLabel)} 目前沒有可清空的明細。</div>` : ''}
            <div class="sys04-clear-safety-note">
                <span>↶ 確認後將一次清空該月所有可編輯科目明細，隨時可按 <strong>↶ 復原 (Ctrl+Z)</strong> 完整救回。</span>
            </div>
        `;

        const confirmBtn = document.getElementById('btnConfirmClearExec');
        confirmBtn.disabled = (stats.totalRecords === 0);
        confirmBtn.textContent = stats.totalRecords > 0
            ? `🗑 確認清空整列 (${stats.totalRecords} 筆)`
            : '無可清空明細';
        document.getElementById('sys04ClearConfirmModal').style.display = 'flex';
    }

    /* =============================================================
       執行清空（整合 pushHistory + calculateAndRender + IndexedDB 持久化）
       ============================================================= */
    function executeActiveClear() {
        if (!activeConfirmState) return;
        const st = activeConfirmState;

        if (isConsolidatedReadOnly()) {
            closeConfirmModal();
            return;
        }

        const dMap = getDetailsMap();
        let toastMsg = '';

        if (st.mode === 'cell') {
            if (isClosed(st.y, st.m)) {
                closeConfirmModal();
                if (typeof showToast === 'function') showToast('🔒 已結帳月份受保護，無法清空！', 'warning', 2600);
                return;
            }
            const stats = computeCellStats(st.y, st.m, st.colSuffix);
            if (stats.recordCount === 0) {
                closeConfirmModal();
                return;
            }
            if (typeof pushHistory === 'function') pushHistory();
            delete dMap[stats.key];
            toastMsg = `已清空 ${stats.calYear}年 ${stats.monthLabel}【${stats.colName}】共 ${stats.recordCount} 筆明細（可按 ↶ 復原）`;
        } else if (st.mode === 'column') {
            const stats = computeColumnStats(st.targetY, st.colSuffix, st.scope);
            if (stats.totalRecords === 0) {
                closeConfirmModal();
                return;
            }
            if (typeof pushHistory === 'function') pushHistory();
            stats.matchedKeys.forEach(k => {
                const p = parseCellKey(k);
                if (p && !isClosed(p.y, p.m)) {
                    delete dMap[k];
                }
            });
            const rangeText = st.scope === 'future'
                ? `${stats.calYear} 年起（未來全部年度）`
                : `${stats.calYear} 年`;
            const skipNote = stats.skippedClosedMonths > 0
                ? `，已跳過 ${stats.skippedClosedMonths} 個已結帳月`
                : '';
            toastMsg = `已清空 ${rangeText}【${stats.colName}】共 ${stats.affectedMonths} 個月、${stats.totalRecords} 筆明細${skipNote}（可按 ↶ 復原）`;
        } else if (st.mode === 'row') {
            if (isClosed(st.y, st.m)) {
                closeConfirmModal();
                if (typeof showToast === 'function') showToast('🔒 已結帳月份受保護，無法清空！', 'warning', 2600);
                return;
            }
            const stats = computeRowStats(st.y, st.m);
            if (stats.totalRecords === 0) {
                closeConfirmModal();
                return;
            }
            if (typeof pushHistory === 'function') pushHistory();
            stats.matchedKeys.forEach(k => {
                delete dMap[k];
            });
            toastMsg = `已清空 ${stats.calYear}年 ${stats.monthLabel} 全月共 ${stats.affectedCols} 個欄位、${stats.totalRecords} 筆明細（可按 ↶ 復原）`;
        }

        closeConfirmModal();

        if (typeof syncActiveLedgerToStore === 'function') syncActiveLedgerToStore();
        if (typeof calculateAndRender === 'function') calculateAndRender(false);
        if (typeof saveToLocalStorage === 'function') saveToLocalStorage(true);

        // 若明細彈窗開著，同步更新清單與按鈕狀態
        const detailModal = document.getElementById('detailModal');
        if (detailModal && detailModal.style.display === 'flex') {
            if (typeof renderDetailList === 'function') renderDetailList();
            if (typeof updateWithholdBannerState === 'function') updateWithholdBannerState();
            updateDetailModalClearButton();
        }

        if (toastMsg && typeof showToast === 'function') {
            showToast(toastMsg, 'success', 3800);
        }
    }

    /* =============================================================
       主表右鍵快捷選單（contextmenu）
       ============================================================= */
    function handleTableContextMenu(e) {
        const td = e.target && e.target.closest ? e.target.closest('table.flow-ledger-table td.blue-cell[data-tip-key]') : null;
        if (!td) {
            hideContextMenu();
            return;
        }
        const key = td.getAttribute('data-tip-key');
        const parsed = parseCellKey(key);
        if (!parsed) return;

        e.preventDefault();
        e.stopPropagation();

        if (isConsolidatedReadOnly()) {
            hideContextMenu();
            if (typeof showToast === 'function') showToast('📊 目前為多帳本彙整檢視（唯讀），請切回單一帳本後再使用清空選單！', 'info', 2600);
            return;
        }

        ensureDomElements();
        const menu = document.getElementById('sys04ClearContextMenu');
        const cellStats = computeCellStats(parsed.y, parsed.m, parsed.colSuffix);
        const rowStats = computeRowStats(parsed.y, parsed.m);

        const cellDisabled = cellStats.isClosed || cellStats.recordCount === 0;
        const rowDisabled = rowStats.isClosed || rowStats.totalRecords === 0;

        const cellSub = cellStats.isClosed
            ? `${cellStats.calYear}年 ${cellStats.monthLabel}・🔒 已結帳鎖定`
            : `${cellStats.calYear}年 ${cellStats.monthLabel}・【${cellStats.colName}】${cellStats.recordCount > 0 ? `（${cellStats.recordCount} 筆）` : '（無明細）'}`;

        const rowSub = rowStats.isClosed
            ? `${rowStats.calYear}年 ${rowStats.monthLabel}・🔒 已結帳鎖定`
            : `${rowStats.calYear}年 ${rowStats.monthLabel} 全月可編輯欄位${rowStats.totalRecords > 0 ? `（${rowStats.totalRecords} 筆）` : '（無明細）'}`;

        menu.innerHTML = `
            <div class="sys04-clear-ctx-header">
                <span>${cellStats.calYear}年 ${escapeHtml(cellStats.monthLabel)}・【${escapeHtml(cellStats.colName)}】</span>
                ${cellStats.isClosed ? '<span class="sys04-clear-ctx-lock">🔒 已結</span>' : ''}
            </div>
            <button type="button" class="sys04-clear-ctx-item" data-action="cell" ${cellDisabled ? 'disabled' : ''}>
                <span class="sys04-clear-ctx-title">🗑 清空此格明細</span>
                <span class="sys04-clear-ctx-sub">${escapeHtml(cellSub)}</span>
            </button>
            <button type="button" class="sys04-clear-ctx-item" data-action="column">
                <span class="sys04-clear-ctx-title">🗑 清空整欄（【${escapeHtml(cellStats.colName)}】）</span>
                <span class="sys04-clear-ctx-sub">${cellStats.calYear} 年或往後全部年度（自動跳過已結帳月）</span>
            </button>
            <button type="button" class="sys04-clear-ctx-item" data-action="row" ${rowDisabled ? 'disabled' : ''}>
                <span class="sys04-clear-ctx-title">🗑 清空整列（${cellStats.calYear}年 ${escapeHtml(cellStats.monthLabel)} 全月可編輯欄位）</span>
                <span class="sys04-clear-ctx-sub">${escapeHtml(rowSub)}</span>
            </button>
        `;

        menu.style.display = 'block';
        menu.style.visibility = 'hidden';
        menu.style.left = '0px';
        menu.style.top = '0px';

        const rect = menu.getBoundingClientRect();
        const pad = 8;
        let left = e.clientX;
        let top = e.clientY;
        if (left + rect.width + pad > window.innerWidth) {
            left = Math.max(pad, window.innerWidth - rect.width - pad);
        }
        if (top + rect.height + pad > window.innerHeight) {
            top = Math.max(pad, window.innerHeight - rect.height - pad);
        }
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
        menu.style.visibility = 'visible';

        menu.querySelectorAll('.sys04-clear-ctx-item').forEach(btn => {
            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                if (btn.disabled) return;
                const action = btn.getAttribute('data-action');
                hideContextMenu();
                if (action === 'cell') openCellClearModal(parsed.y, parsed.m, parsed.colSuffix);
                else if (action === 'column') openColumnClearModal(parsed.y, parsed.colSuffix);
                else if (action === 'row') openRowClearModal(parsed.y, parsed.m);
            });
        });
    }

    /* =============================================================
       事件初始化
       ============================================================= */
    function init() {
        document.addEventListener('contextmenu', handleTableContextMenu);
        document.addEventListener('click', (e) => {
            const menu = document.getElementById('sys04ClearContextMenu');
            if (menu && menu.style.display === 'block' && !menu.contains(e.target)) {
                hideContextMenu();
            }
        });
        window.addEventListener('scroll', hideContextMenu, true);
        window.addEventListener('resize', hideContextMenu);
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                hideContextMenu();
                if (isConfirmModalOpen()) {
                    e.stopImmediatePropagation();
                    closeConfirmModal();
                }
            }
        }, true);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    global.Sys04ClearTools = {
        EDITABLE_COL_SUFFIXES,
        openCellClearModal,
        openCellClearFromDetailModal,
        openColumnClearModal,
        openRowClearModal,
        updateDetailModalClearButton,
        closeConfirmModal,
        hideContextMenu,
        isConfirmModalOpen,
        computeCellStats,
        computeColumnStats,
        computeRowStats
    };
})(window);
