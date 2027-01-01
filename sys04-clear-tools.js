/**
 * sys04-clear-tools.js — FlowSystem v3.30 SYS_04 批次清空與複製引擎（單格／整欄／整列＋自選月份與年度）
 * 特性：
 *   - 支援「清空單一格子」、「清空單一整欄（本年／未來全部／自選月份與年度）」、「清空單一整列」。
 *   - 支援「複製單一整欄（單月複製到多月／整年 1～12 月對位複製到多年度）」，自動更新日期與帳期並防月底溢位。
 *   - 嚴格保護已結帳月份（已結），無論清空或複製皆自動跳過絕不覆蓋。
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

    const MAX_LEDGER_Y = 99;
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

    function getDisplayEndY() {
        const dEl = document.getElementById('displayYears');
        const span = dEl ? parseInt(dEl.value, 10) : 4;
        const base = isNaN(span) ? 4 : Math.max(1, Math.min(MAX_LEDGER_Y, span));
        return Math.max(base, 10);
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

    function daysInMonth(calYear, month1Based) {
        return new Date(calYear, month1Based, 0).getDate();
    }

    function clampY(y) {
        const n = parseInt(y, 10);
        if (isNaN(n) || n < 1) return 1;
        if (n > MAX_LEDGER_Y) return MAX_LEDGER_Y;
        return n;
    }

    function cloneItemForTargetYM(item, targetCalYear, targetM0) {
        const cloned = JSON.parse(JSON.stringify(item || {}));
        const mm = String(targetM0 + 1).padStart(2, '0');
        const maxDay = daysInMonth(targetCalYear, targetM0 + 1);
        let day = 1;
        if (cloned.date) {
            const dm = String(cloned.date).match(/^\d{4}[-/]\d{1,2}[-/](\d{1,2})/);
            if (dm) {
                const parsedDay = parseInt(dm[1], 10);
                if (!isNaN(parsedDay) && parsedDay >= 1) {
                    day = Math.min(parsedDay, maxDay);
                }
            }
        }
        cloned.date = `${targetCalYear}-${mm}-${String(day).padStart(2, '0')}`;
        cloned.billingMonth = `${targetCalYear}/${mm}`;
        cloned.id = `copy_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        // 移除跨系統自動連動唯一識別碼，避免複製出的紀錄與自動同步衝突
        delete cloned.externalId;
        delete cloned.sys09Synced;
        delete cloned.sys08Synced;
        delete cloned.sys18Synced;
        delete cloned.isEstimated;
        return cloned;
    }

    function buildYearOptionsHtml(selectedY, minY) {
        const startCal = getStartYear();
        const lo = clampY(minY || 1);
        const hi = Math.max(getDisplayEndY(), clampY(selectedY) + 5, 30);
        const cap = Math.min(MAX_LEDGER_Y, hi);
        let html = '';
        for (let y = lo; y <= cap; y++) {
            const cal = startCal + (y - 1);
            html += `<option value="${y}" ${y === selectedY ? 'selected' : ''}>${cal} 年 (第 ${y} 年)</option>`;
        }
        return html;
    }

    /* =============================================================
       試算統計函式（單格 / 整欄清空 / 整列清空 / 整欄複製）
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

    function computeColumnStats(targetY, colSuffix, scope, customOpts) {
        const dMap = getDetailsMap();
        const cMap = getClosedMap();
        const suffixToken = `_${colSuffix}`;
        const matchedKeys = [];
        const openMonthSet = new Set();
        const closedMonthSet = new Set();
        let totalRecords = 0;
        let totalAmount = 0;
        let maxCalYear = yToCalendarYear(targetY);

        if (scope === 'custom' && customOpts) {
            const yStart = clampY(customOpts.startY ?? targetY);
            const yEnd = Math.max(yStart, clampY(customOpts.endY ?? targetY));
            const monthsArr = Array.isArray(customOpts.months) ? customOpts.months : [];
            const monthSet = new Set(monthsArr.map(n => Number(n)).filter(n => n >= 0 && n <= 11));

            for (let y = yStart; y <= yEnd; y++) {
                monthSet.forEach(m => {
                    const ymKey = `Y${y}_M${m}`;
                    if (isClosed(y, m)) {
                        closedMonthSet.add(ymKey);
                        return;
                    }
                    const key = `Y${y}_M${m}_${colSuffix}`;
                    const list = Array.isArray(dMap[key]) ? dMap[key] : [];
                    if (list.length === 0) return;
                    matchedKeys.push(key);
                    openMonthSet.add(ymKey);
                    totalRecords += list.length;
                    totalAmount += sumListAmount(list, false);
                    const cy = yToCalendarYear(y);
                    if (cy > maxCalYear) maxCalYear = cy;
                });
            }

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

    function computeColumnCopyStats(st) {
        const dMap = getDetailsMap();
        const yStart = clampY(st.targetStartY);
        const yEnd = Math.max(yStart, clampY(st.targetEndY));
        const months = Array.from(st.targetMonths || []).map(Number).filter(n => n >= 0 && n <= 11).sort((a, b) => a - b);

        const plan = [];
        let totalCopiedRecords = 0;
        let totalAmount = 0;
        let skippedClosedMonths = 0;
        let skippedSelfCount = 0;
        let sourceEmptyMonths = 0;

        if (st.copyMode === 'single_month') {
            const srcKey = `Y${st.sourceY}_M${st.sourceM}_${st.colSuffix}`;
            const srcList = Array.isArray(dMap[srcKey]) ? dMap[srcKey] : [];
            const srcCount = srcList.length;
            const srcAmt = sumListAmount(srcList, false);

            for (let y = yStart; y <= yEnd; y++) {
                months.forEach(m => {
                    if (y === st.sourceY && m === st.sourceM) {
                        skippedSelfCount++;
                        return;
                    }
                    if (isClosed(y, m)) {
                        skippedClosedMonths++;
                        return;
                    }
                    if (srcCount === 0) {
                        sourceEmptyMonths++;
                        return;
                    }
                    plan.push({
                        destKey: `Y${y}_M${m}_${st.colSuffix}`,
                        destY: y,
                        destM: m,
                        destCalYear: yToCalendarYear(y),
                        sourceItems: srcList
                    });
                    totalCopiedRecords += srcCount;
                    totalAmount += srcAmt;
                });
            }
        } else {
            // full_year：依月份對位複製（1月→1月、2月→2月...）
            for (let y = yStart; y <= yEnd; y++) {
                if (y === st.sourceY) {
                    skippedSelfCount += months.length;
                    continue;
                }
                months.forEach(m => {
                    if (isClosed(y, m)) {
                        skippedClosedMonths++;
                        return;
                    }
                    const srcKey = `Y${st.sourceY}_M${m}_${st.colSuffix}`;
                    const srcList = Array.isArray(dMap[srcKey]) ? dMap[srcKey] : [];
                    if (srcList.length === 0) {
                        sourceEmptyMonths++;
                        return;
                    }
                    plan.push({
                        destKey: `Y${y}_M${m}_${st.colSuffix}`,
                        destY: y,
                        destM: m,
                        destCalYear: yToCalendarYear(y),
                        sourceItems: srcList
                    });
                    totalCopiedRecords += srcList.length;
                    totalAmount += sumListAmount(srcList, false);
                });
            }
        }

        return {
            colName: getColDisplayName(st.colSuffix),
            sourceCalYear: yToCalendarYear(st.sourceY),
            targetStartCal: yToCalendarYear(yStart),
            targetEndCal: yToCalendarYear(yEnd),
            plan,
            affectedMonths: plan.length,
            totalCopiedRecords,
            totalAmount,
            skippedClosedMonths,
            skippedSelfCount,
            sourceEmptyMonths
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
                <div class="modal-content sys04-clear-modal-box" id="sys04ClearModalBox" role="dialog" aria-modal="true" aria-labelledby="sys04ClearModalTitle">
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
            document.getElementById('btnConfirmClearExec').addEventListener('click', executeActiveAction);
        }
    }

    function setModalThemeMode(isCopy) {
        const box = document.getElementById('sys04ClearModalBox');
        const btn = document.getElementById('btnConfirmClearExec');
        if (box) box.classList.toggle('is-copy-mode', !!isCopy);
        if (btn) {
            btn.classList.toggle('btn-clear-primary', !!isCopy);
            btn.classList.toggle('btn-clear-danger', !isCopy);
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
       共用 UI 元件：月份多選膠囊 + 年度起迄選擇器
       ============================================================= */
    function renderBatchPickerHtml(opts) {
        const {
            prefix,
            selectedMonthsSet,
            startY,
            endY,
            minY,
            isCopy,
            excludeSelfM,
            sourceY
        } = opts;

        const singleYear = (startY === endY);
        const chipsHtml = [];
        for (let m = 0; m < 12; m++) {
            const lockedClosed = singleYear && isClosed(startY, m);
            const isSelf = isCopy && singleYear && sourceY === startY && excludeSelfM === m;
            const disabled = lockedClosed || isSelf;
            const checked = !disabled && selectedMonthsSet.has(m);
            const label = lockedClosed ? `🔒${m + 1}月` : (isSelf ? `${m + 1}月(來源)` : `${m + 1}月`);
            chipsHtml.push(
                `<button type="button" class="sys04-month-chip ${checked ? 'is-checked' : ''} ${isCopy ? 'is-copy' : ''}" data-month="${m}" ${disabled ? 'disabled' : ''}>${label}</button>`
            );
        }

        return `
            <div class="sys04-batch-picker-box" id="${prefix}PickerBox">
                <div class="sys04-batch-picker-top">
                    <span class="sys04-batch-picker-label">勾選目標月份</span>
                    <div class="sys04-batch-quick-btns">
                        <button type="button" class="sys04-quick-chip" data-preset="all">全選未結</button>
                        <button type="button" class="sys04-quick-chip" data-preset="h1">上半年</button>
                        <button type="button" class="sys04-quick-chip" data-preset="h2">下半年</button>
                        <button type="button" class="sys04-quick-chip" data-preset="qtr">季月(1/4/7/10)</button>
                        <button type="button" class="sys04-quick-chip" data-preset="none">清除</button>
                    </div>
                </div>
                <div class="sys04-month-grid">${chipsHtml.join('')}</div>
                <div class="sys04-year-range-row">
                    <span class="sys04-batch-picker-label">目標年度範圍</span>
                    <div class="sys04-year-select-pair">
                        <select id="${prefix}StartY" class="sys04-batch-select">${buildYearOptionsHtml(startY, minY || 1)}</select>
                        <span class="sys04-year-tilde">～</span>
                        <select id="${prefix}EndY" class="sys04-batch-select">${buildYearOptionsHtml(endY, startY)}</select>
                    </div>
                    <div class="sys04-batch-quick-btns">
                        <button type="button" class="sys04-quick-chip" data-ypreset="1">單年</button>
                        <button type="button" class="sys04-quick-chip" data-ypreset="3">3年</button>
                        <button type="button" class="sys04-quick-chip" data-ypreset="5">5年</button>
                        <button type="button" class="sys04-quick-chip" data-ypreset="10">10年</button>
                    </div>
                </div>
            </div>
        `;
    }

    function bindBatchPickerEvents(container, prefix, stateAccessor, onChange) {
        const box = container.querySelector(`#${prefix}PickerBox`);
        if (!box) return;

        box.querySelectorAll('.sys04-month-chip').forEach(btn => {
            btn.addEventListener('click', () => {
                if (btn.disabled) return;
                const m = parseInt(btn.getAttribute('data-month'), 10);
                const s = stateAccessor();
                if (s.monthsSet.has(m)) s.monthsSet.delete(m);
                else s.monthsSet.add(m);
                onChange();
            });
        });

        box.querySelectorAll('.sys04-quick-chip[data-preset]').forEach(btn => {
            btn.addEventListener('click', () => {
                const preset = btn.getAttribute('data-preset');
                const s = stateAccessor();
                s.monthsSet.clear();
                const singleYear = (s.getStartY() === s.getEndY());
                const canPick = (m) => {
                    if (singleYear && isClosed(s.getStartY(), m)) return false;
                    if (s.isCopy && singleYear && s.sourceY === s.getStartY() && s.excludeSelfM === m) return false;
                    return true;
                };
                if (preset === 'all') {
                    for (let m = 0; m < 12; m++) if (canPick(m)) s.monthsSet.add(m);
                } else if (preset === 'h1') {
                    for (let m = 0; m < 6; m++) if (canPick(m)) s.monthsSet.add(m);
                } else if (preset === 'h2') {
                    for (let m = 6; m < 12; m++) if (canPick(m)) s.monthsSet.add(m);
                } else if (preset === 'qtr') {
                    [0, 3, 6, 9].forEach(m => { if (canPick(m)) s.monthsSet.add(m); });
                }
                onChange();
            });
        });

        const startSel = box.querySelector(`#${prefix}StartY`);
        const endSel = box.querySelector(`#${prefix}EndY`);
        if (startSel) {
            startSel.addEventListener('change', () => {
                const s = stateAccessor();
                const ny = clampY(startSel.value);
                s.setStartY(ny);
                if (s.getEndY() < ny) s.setEndY(ny);
                onChange();
            });
        }
        if (endSel) {
            endSel.addEventListener('change', () => {
                const s = stateAccessor();
                const ny = Math.max(s.getStartY(), clampY(endSel.value));
                s.setEndY(ny);
                onChange();
            });
        }

        box.querySelectorAll('.sys04-quick-chip[data-ypreset]').forEach(btn => {
            btn.addEventListener('click', () => {
                const span = parseInt(btn.getAttribute('data-ypreset'), 10) || 1;
                const s = stateAccessor();
                const sy = s.getStartY();
                s.setEndY(clampY(sy + span - 1));
                onChange();
            });
        });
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
       確認視窗開啟：單格清空 / 整欄清空 / 整列清空 / 整欄複製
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
        setModalThemeMode(false);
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

    function renderColumnConfirmBody() {
        const st = activeConfirmState;
        if (!st || st.mode !== 'column') return;
        const customOpts = {
            months: Array.from(st.customMonths || []),
            startY: st.customStartY,
            endY: st.customEndY
        };
        const stats = computeColumnStats(st.targetY, st.colSuffix, st.scope, customOpts);
        const bodyEl = document.getElementById('sys04ClearModalBody');
        const confirmBtn = document.getElementById('btnConfirmClearExec');
        if (!bodyEl || !confirmBtn) return;

        const yearLabel = `${stats.calYear} 年（1～12 月）`;
        const futureLabel = `${stats.calYear} 年起至未來全部年度`;
        const customPickerHtml = st.scope === 'custom'
            ? renderBatchPickerHtml({
                prefix: 'sys04ClearCustom',
                selectedMonthsSet: st.customMonths,
                startY: st.customStartY,
                endY: st.customEndY,
                minY: 1,
                isCopy: false
            })
            : '';

        bodyEl.innerHTML = `
            <div class="sys04-clear-target-pill">
                <span>目標科目欄位：</span>
                <strong>【${escapeHtml(stats.colName)}】</strong>
            </div>
            <div class="sys04-clear-scope-group" role="radiogroup" aria-label="整欄清空範圍">
                <label class="sys04-clear-radio-card ${st.scope === 'year' ? 'is-selected' : ''}">
                    <input type="radio" name="sys04ColClearScope" value="year" ${st.scope === 'year' ? 'checked' : ''}>
                    <div class="sys04-clear-radio-text">
                        <div class="sys04-clear-radio-title">選項 A（預設）：僅清空 ${escapeHtml(yearLabel)}</div>
                        <div class="sys04-clear-radio-sub">僅清除 ${stats.calYear} 年度該欄所有未結帳月份之明細</div>
                    </div>
                </label>
                <label class="sys04-clear-radio-card ${st.scope === 'future' ? 'is-selected' : ''}">
                    <input type="radio" name="sys04ColClearScope" value="future" ${st.scope === 'future' ? 'checked' : ''}>
                    <div class="sys04-clear-radio-text">
                        <div class="sys04-clear-radio-title">選項 B：清空 ${escapeHtml(futureLabel)}</div>
                        <div class="sys04-clear-radio-sub">清除 ${stats.calYear} 年及往後所有年度該欄未結帳月份之明細</div>
                    </div>
                </label>
                <label class="sys04-clear-radio-card ${st.scope === 'custom' ? 'is-selected' : ''}">
                    <input type="radio" name="sys04ColClearScope" value="custom" ${st.scope === 'custom' ? 'checked' : ''}>
                    <div class="sys04-clear-radio-text">
                        <div class="sys04-clear-radio-title">選項 C：自選指定月份與年度（批次勾選）</div>
                        <div class="sys04-clear-radio-sub">精準勾選要清空的特定月份（如季月、下半年）與年度區間</div>
                    </div>
                </label>
            </div>
            ${customPickerHtml}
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
                const v = e.target.value;
                st.scope = (v === 'future' || v === 'custom') ? v : 'year';
                renderColumnConfirmBody();
            });
        });

        if (st.scope === 'custom') {
            bindBatchPickerEvents(bodyEl, 'sys04ClearCustom', () => ({
                monthsSet: st.customMonths,
                getStartY: () => st.customStartY,
                setStartY: (v) => { st.customStartY = v; },
                getEndY: () => st.customEndY,
                setEndY: (v) => { st.customEndY = v; },
                isCopy: false
            }), renderColumnConfirmBody);
        }

        confirmBtn.disabled = (stats.totalRecords === 0);
        confirmBtn.textContent = stats.totalRecords > 0
            ? `🗑 確認清空 (${stats.totalRecords} 筆)`
            : '無可清空明細';
    }

    function openColumnClearModal(targetY, colSuffix, initialScope) {
        hideContextMenu();
        if (isConsolidatedReadOnly()) {
            if (typeof showToast === 'function') showToast('📊 目前為多帳本彙整檢視（唯讀），請切回單一帳本後再操作！', 'info', 2600);
            return;
        }
        if (!EDITABLE_COL_SET.has(colSuffix)) return;

        ensureDomElements();
        setModalThemeMode(false);
        const yNum = clampY(targetY);
        const defaultMonths = new Set();
        for (let m = 0; m < 12; m++) {
            if (!isClosed(yNum, m)) defaultMonths.add(m);
        }
        activeConfirmState = {
            mode: 'column',
            targetY: yNum,
            colSuffix,
            scope: (initialScope === 'future' || initialScope === 'custom') ? initialScope : 'year',
            customMonths: defaultMonths,
            customStartY: yNum,
            customEndY: yNum
        };
        document.getElementById('sys04ClearModalTitle').textContent = '🗑 清空單一整欄（直向）';
        renderColumnConfirmBody();
        document.getElementById('sys04ClearConfirmModal').style.display = 'flex';
    }

    function renderColumnCopyBody() {
        const st = activeConfirmState;
        if (!st || st.mode !== 'column_copy') return;
        const bodyEl = document.getElementById('sys04ClearModalBody');
        const confirmBtn = document.getElementById('btnConfirmClearExec');
        if (!bodyEl || !confirmBtn) return;

        const dMap = getDetailsMap();
        const srcCalYear = yToCalendarYear(st.sourceY);
        const stats = computeColumnCopyStats(st);

        // 來源月份下拉選單（含筆數與金額預覽）
        let srcMonthOptsHtml = '';
        for (let m = 0; m < 12; m++) {
            const list = Array.isArray(dMap[`Y${st.sourceY}_M${m}_${st.colSuffix}`])
                ? dMap[`Y${st.sourceY}_M${m}_${st.colSuffix}`] : [];
            const cnt = list.length;
            const amtText = cnt > 0 ? `（${cnt}筆・${formatCurrency(sumListAmount(list, false))}）` : '（無明細）';
            srcMonthOptsHtml += `<option value="${m}" ${m === st.sourceM ? 'selected' : ''}>${srcCalYear}年 ${m + 1}月 ${escapeHtml(amtText)}</option>`;
        }

        const pickerHtml = renderBatchPickerHtml({
            prefix: 'sys04CopyTarget',
            selectedMonthsSet: st.targetMonths,
            startY: st.targetStartY,
            endY: st.targetEndY,
            minY: 1,
            isCopy: true,
            excludeSelfM: st.copyMode === 'single_month' ? st.sourceM : -1,
            sourceY: st.sourceY
        });

        bodyEl.innerHTML = `
            <div class="sys04-clear-target-pill">
                <span>目標科目欄位：</span>
                <strong>【${escapeHtml(stats.colName)}】</strong>
            </div>
            <div class="sys04-clear-scope-group" role="radiogroup" aria-label="整欄複製模式">
                <label class="sys04-clear-radio-card is-copy-card ${st.copyMode === 'single_month' ? 'is-selected' : ''}">
                    <input type="radio" name="sys04ColCopyMode" value="single_month" ${st.copyMode === 'single_month' ? 'checked' : ''}>
                    <div class="sys04-clear-radio-text">
                        <div class="sys04-clear-radio-title">模式 A：單月明細複製到指定月份／年度</div>
                        <div class="sys04-clear-radio-sub">將指定來源月份的該欄明細，批次貼到下方勾選的月份與年度</div>
                    </div>
                </label>
                <label class="sys04-clear-radio-card is-copy-card ${st.copyMode === 'full_year' ? 'is-selected' : ''}">
                    <input type="radio" name="sys04ColCopyMode" value="full_year" ${st.copyMode === 'full_year' ? 'checked' : ''}>
                    <div class="sys04-clear-radio-text">
                        <div class="sys04-clear-radio-title">模式 B：${srcCalYear} 年整欄（1～12 月）對位複製到其他年度</div>
                        <div class="sys04-clear-radio-sub">依 1月→1月、2月→2月…對位複製到目標年度勾選月份</div>
                    </div>
                </label>
            </div>
            ${st.copyMode === 'single_month' ? `
                <div class="sys04-copy-source-row">
                    <span class="sys04-batch-picker-label">複製來源月份</span>
                    <select id="sys04CopySourceMonthSel" class="sys04-batch-select" style="flex:1;">${srcMonthOptsHtml}</select>
                </div>
            ` : ''}
            ${pickerHtml}
            <div class="sys04-copy-write-row" role="radiogroup" aria-label="寫入方式">
                <span class="sys04-batch-picker-label">目標格寫入方式</span>
                <label class="sys04-inline-radio"><input type="radio" name="sys04CopyWriteMode" value="overwrite" ${st.writeMode === 'overwrite' ? 'checked' : ''}> 覆蓋原有明細（預設）</label>
                <label class="sys04-inline-radio"><input type="radio" name="sys04CopyWriteMode" value="append" ${st.writeMode === 'append' ? 'checked' : ''}> 附加保留原有明細</label>
            </div>
            <div class="sys04-clear-stats-box" id="sys04ColCopyLiveSummary">
                <div class="sys04-clear-stat-row">
                    <span>即時試算結果</span>
                    <strong class="${stats.totalCopiedRecords > 0 ? 'sys04-copy-accent-num' : ''}">將寫入 ${stats.affectedMonths} 個月、共 ${stats.totalCopiedRecords} 筆明細（合計 ${escapeHtml(formatCurrency(stats.totalAmount))}）</strong>
                </div>
                <div class="sys04-clear-stat-row sys04-clear-closed-skip">
                    <span>🔒 已結帳月保護</span>
                    <strong>已自動跳過 ${stats.skippedClosedMonths} 個已結帳月份</strong>
                </div>
            </div>
            ${stats.totalCopiedRecords === 0 ? `<div class="sys04-clear-empty-warn">⚠️ 來源無明細，或尚未勾選有效的未結帳目標月份／年度。</div>` : ''}
            <div class="sys04-clear-safety-note">
                <span>📅 複製後會自動改寫為目標年月的日期與帳期，隨時可按 <strong>↶ 復原 (Ctrl+Z)</strong> 100% 還原。</span>
            </div>
        `;

        bodyEl.querySelectorAll('input[name="sys04ColCopyMode"]').forEach(radio => {
            radio.addEventListener('change', (e) => {
                const nextMode = e.target.value === 'full_year' ? 'full_year' : 'single_month';
                st.copyMode = nextMode;
                if (nextMode === 'full_year') {
                    if (st.targetStartY === st.sourceY && st.targetEndY === st.sourceY) {
                        st.targetStartY = clampY(st.sourceY + 1);
                        st.targetEndY = st.targetStartY;
                    }
                    st.targetMonths = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
                } else {
                    st.targetStartY = st.sourceY;
                    st.targetEndY = st.sourceY;
                    const ms = new Set();
                    for (let m = 0; m < 12; m++) {
                        if (m !== st.sourceM && !isClosed(st.sourceY, m)) ms.add(m);
                    }
                    st.targetMonths = ms;
                }
                renderColumnCopyBody();
            });
        });

        const srcSel = bodyEl.querySelector('#sys04CopySourceMonthSel');
        if (srcSel) {
            srcSel.addEventListener('change', () => {
                st.sourceM = parseInt(srcSel.value, 10) || 0;
                if (st.targetStartY === st.sourceY && st.targetEndY === st.sourceY) {
                    st.targetMonths.delete(st.sourceM);
                }
                renderColumnCopyBody();
            });
        }

        bodyEl.querySelectorAll('input[name="sys04CopyWriteMode"]').forEach(radio => {
            radio.addEventListener('change', (e) => {
                st.writeMode = e.target.value === 'append' ? 'append' : 'overwrite';
                renderColumnCopyBody();
            });
        });

        bindBatchPickerEvents(bodyEl, 'sys04CopyTarget', () => ({
            monthsSet: st.targetMonths,
            getStartY: () => st.targetStartY,
            setStartY: (v) => { st.targetStartY = v; },
            getEndY: () => st.targetEndY,
            setEndY: (v) => { st.targetEndY = v; },
            isCopy: true,
            sourceY: st.sourceY,
            excludeSelfM: st.copyMode === 'single_month' ? st.sourceM : -1
        }), renderColumnCopyBody);

        confirmBtn.disabled = (stats.totalCopiedRecords === 0);
        confirmBtn.textContent = stats.totalCopiedRecords > 0
            ? `📋 確認複製 (${stats.affectedMonths} 個月・${stats.totalCopiedRecords} 筆)`
            : '無可複製項目';
    }

    function openColumnCopyModal(targetY, colSuffix, initialSourceM) {
        hideContextMenu();
        if (isConsolidatedReadOnly()) {
            if (typeof showToast === 'function') showToast('📊 目前為多帳本彙整檢視（唯讀），請切回單一帳本後再操作！', 'info', 2600);
            return;
        }
        if (!EDITABLE_COL_SET.has(colSuffix)) return;

        ensureDomElements();
        setModalThemeMode(true);
        const yNum = clampY(targetY);
        const dMap = getDetailsMap();

        // 若未指定來源月，自動尋找該年第一個有明細的月份
        let srcM = (typeof initialSourceM === 'number' && initialSourceM >= 0 && initialSourceM <= 11)
            ? initialSourceM : -1;
        if (srcM < 0) {
            for (let m = 0; m < 12; m++) {
                const list = dMap[`Y${yNum}_M${m}_${colSuffix}`];
                if (Array.isArray(list) && list.length > 0) {
                    srcM = m;
                    break;
                }
            }
            if (srcM < 0) srcM = 0;
        }

        const targetMonths = new Set();
        for (let m = 0; m < 12; m++) {
            if (m !== srcM && !isClosed(yNum, m)) targetMonths.add(m);
        }

        activeConfirmState = {
            mode: 'column_copy',
            sourceY: yNum,
            sourceM: srcM,
            colSuffix,
            copyMode: 'single_month',
            targetMonths,
            targetStartY: yNum,
            targetEndY: yNum,
            writeMode: 'overwrite'
        };

        document.getElementById('sys04ClearModalTitle').textContent = '📋 複製單一整欄（直向批次）';
        renderColumnCopyBody();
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
        setModalThemeMode(false);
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
       執行清空／複製（整合 pushHistory + calculateAndRender + IndexedDB 持久化）
       ============================================================= */
    function executeActiveAction() {
        if (!activeConfirmState) return;
        const st = activeConfirmState;

        if (isConsolidatedReadOnly()) {
            closeConfirmModal();
            return;
        }

        const dMap = getDetailsMap();
        let toastMsg = '';
        const deletedDcaRecords = [];
        const collectDcaBeforeDelete = (k) => {
            if (!/_Cat14$/.test(String(k || ''))) return;
            const arr = dMap[k];
            if (!Array.isArray(arr)) return;
            arr.forEach(it => {
                if (it && it.dcaPlanId) deletedDcaRecords.push({ cellKey: k, item: it });
            });
        };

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
            collectDcaBeforeDelete(stats.key);
            delete dMap[stats.key];
            toastMsg = `已清空 ${stats.calYear}年 ${stats.monthLabel}【${stats.colName}】共 ${stats.recordCount} 筆明細（可按 ↶ 復原）`;
        } else if (st.mode === 'column') {
            const customOpts = {
                months: Array.from(st.customMonths || []),
                startY: st.customStartY,
                endY: st.customEndY
            };
            const stats = computeColumnStats(st.targetY, st.colSuffix, st.scope, customOpts);
            if (stats.totalRecords === 0) {
                closeConfirmModal();
                return;
            }
            if (typeof pushHistory === 'function') pushHistory();
            stats.matchedKeys.forEach(k => {
                const p = parseCellKey(k);
                if (p && !isClosed(p.y, p.m)) {
                    collectDcaBeforeDelete(k);
                    delete dMap[k];
                }
            });
            const rangeText = st.scope === 'future'
                ? `${stats.calYear} 年起（未來全部年度）`
                : (st.scope === 'custom'
                    ? `${yToCalendarYear(st.customStartY)}${st.customEndY > st.customStartY ? `～${yToCalendarYear(st.customEndY)}` : ''} 年自選月份`
                    : `${stats.calYear} 年`);
            const skipNote = stats.skippedClosedMonths > 0
                ? `，已跳過 ${stats.skippedClosedMonths} 個已結帳月`
                : '';
            toastMsg = `已清空 ${rangeText}【${stats.colName}】共 ${stats.affectedMonths} 個月、${stats.totalRecords} 筆明細${skipNote}（可按 ↶ 復原）`;
        } else if (st.mode === 'column_copy') {
            const stats = computeColumnCopyStats(st);
            if (stats.totalCopiedRecords === 0) {
                closeConfirmModal();
                return;
            }
            if (typeof pushHistory === 'function') pushHistory();
            stats.plan.forEach(step => {
                if (isClosed(step.destY, step.destM)) return;
                const clonedList = step.sourceItems.map(it => cloneItemForTargetYM(it, step.destCalYear, step.destM));
                if (st.writeMode === 'append' && Array.isArray(dMap[step.destKey])) {
                    dMap[step.destKey] = dMap[step.destKey].concat(clonedList);
                } else {
                    dMap[step.destKey] = clonedList;
                }
            });
            const modeLabel = st.writeMode === 'append' ? '附加複製' : '覆蓋複製';
            const skipNote = stats.skippedClosedMonths > 0
                ? `，已跳過 ${stats.skippedClosedMonths} 個已結帳月`
                : '';
            toastMsg = `已${modeLabel}【${stats.colName}】至 ${stats.affectedMonths} 個月（共 ${stats.totalCopiedRecords} 筆明細${skipNote}，可按 ↶ 復原）`;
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
                collectDcaBeforeDelete(k);
                delete dMap[k];
            });
            toastMsg = `已清空 ${stats.calYear}年 ${stats.monthLabel} 全月共 ${stats.affectedCols} 個欄位、${stats.totalRecords} 筆明細（可按 ↶ 復原）`;
        }

        if (deletedDcaRecords.length > 0 && window.Sys04DcaPlans && typeof Sys04DcaPlans.handleBulkDcaItemsDeleted === 'function') {
            const dcaBulkRes = Sys04DcaPlans.handleBulkDcaItemsDeleted(deletedDcaRecords);
            if (dcaBulkRes && dcaBulkRes.skippedCount > 0 && toastMsg) {
                toastMsg = toastMsg.replace('（可按 ↶ 復原）', `；已同步略過 ${dcaBulkRes.skippedCount} 期並自動重排定期定額（可按 ↶ 復原）`);
            }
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
            if (window.Sys04DcaPlans && typeof Sys04DcaPlans.updateDetailModalToolbarButton === 'function') {
                Sys04DcaPlans.updateDetailModalToolbarButton();
            }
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
            if (typeof showToast === 'function') showToast('📊 目前為多帳本彙整檢視（唯讀），請切回單一帳本後再使用右鍵工具！', 'info', 2600);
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
            <button type="button" class="sys04-clear-ctx-item is-copy-item" data-action="copy_column">
                <span class="sys04-clear-ctx-title">📋 複製單一整欄（【${escapeHtml(cellStats.colName)}】）</span>
                <span class="sys04-clear-ctx-sub">可自選指定月份／年度批次複製，自動改寫日期帳期</span>
            </button>
            <button type="button" class="sys04-clear-ctx-item" data-action="cell" ${cellDisabled ? 'disabled' : ''}>
                <span class="sys04-clear-ctx-title">🗑 清空此格明細</span>
                <span class="sys04-clear-ctx-sub">${escapeHtml(cellSub)}</span>
            </button>
            <button type="button" class="sys04-clear-ctx-item" data-action="column">
                <span class="sys04-clear-ctx-title">🗑 清空單一整欄（【${escapeHtml(cellStats.colName)}】）</span>
                <span class="sys04-clear-ctx-sub">支援本年、未來全部或自選月份／年度批次清空</span>
            </button>
            <button type="button" class="sys04-clear-ctx-item" data-action="row" ${rowDisabled ? 'disabled' : ''}>
                <span class="sys04-clear-ctx-title">🗑 清空單一整列（${cellStats.calYear}年 ${escapeHtml(cellStats.monthLabel)} 全月可編輯欄位）</span>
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
                if (action === 'copy_column') openColumnCopyModal(parsed.y, parsed.colSuffix, parsed.m);
                else if (action === 'cell') openCellClearModal(parsed.y, parsed.m, parsed.colSuffix);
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
        openColumnCopyModal,
        openRowClearModal,
        updateDetailModalClearButton,
        closeConfirmModal,
        hideContextMenu,
        isConfirmModalOpen,
        computeCellStats,
        computeColumnStats,
        computeColumnCopyStats,
        computeRowStats,
        cloneItemForTargetYM
    };
})(window);
