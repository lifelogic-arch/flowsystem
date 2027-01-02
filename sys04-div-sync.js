/**
 * sys04-div-sync.js — FlowSystem v3.46
 * SYS_04「賣股票基金股利 (Cat16)」⇄ SYS_08「ETF 未來配息與收益試算系統」股利收入連動管理模組
 * 特性：
 *   - 膠囊入口直接置於 Cat16「賣股票基金股利」明細管理工具列（附綠／灰狀態燈號）
 *   - 鎖定讀取 SYS_08「既有持股／主組合」全年度配息（含實績與預估），分類鎖定為「股利收入」
 *   - 可選「SYS_08 未填股數的未來年度自動沿用最後一個有效年度配息」（預設關閉，需要時再勾選）
 *   - 100% 向下相容既有 SYS_08: sourceRef、🔔實績切換提醒、🔒手動鎖定與已結帳月份保護
 *   - 預覽表即時標示同月舊手寫「股利收入」，提供一鍵安全清理舊手寫股利預估（不動賣股其他分類）
 */
(function (global) {
    'use strict';

    const SYS08_STORAGE_KEY = 'ETF_DISTRIBUTION_CALCULATOR_DATA_V8';
    const CFG_KEY = 'sys04_div_sync_cfg_v1';

    const DEFAULT_CFG = {
        enabled: false,
        mainLedgerOnly: true,
        carryForwardBlankYears: false // 預設關閉：需要時再勾選沿用最後一個有效年度
    };

    let cfg = loadCfg();
    let cachedSys08 = null;
    let inited = false;
    let divBc = null;

    function escapeHtml(str) {
        return String(str ?? '').replace(/[&<>"']/g, s => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[s]));
    }

    function loadCfg() {
        try {
            const raw = localStorage.getItem(CFG_KEY);
            if (!raw) return { ...DEFAULT_CFG };
            const parsed = JSON.parse(raw);
            return {
                ...DEFAULT_CFG,
                ...parsed,
                enabled: !!parsed.enabled,
                mainLedgerOnly: parsed.mainLedgerOnly !== false,
                carryForwardBlankYears: !!parsed.carryForwardBlankYears
            };
        } catch (e) {
            return { ...DEFAULT_CFG };
        }
    }

    function saveCfg() {
        try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) {}
        if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
            try { global.AppStorage.setItem(CFG_KEY, cfg); } catch (e) {}
        }
    }

    async function loadSys08State() {
        let data = null;
        try {
            if (global.AppStorage && typeof global.AppStorage.getItem === 'function') {
                const raw = await global.AppStorage.getItem(SYS08_STORAGE_KEY);
                if (raw) data = (typeof raw === 'object') ? raw : JSON.parse(raw);
            }
        } catch (e) {}
        if (!data) {
            try {
                const rawLs = localStorage.getItem(SYS08_STORAGE_KEY);
                if (rawLs) data = JSON.parse(rawLs);
            } catch (e) {}
        }
        cachedSys08 = (data && typeof data === 'object') ? data : null;
        return cachedSys08;
    }

    function getPrimaryTargets(state) {
        if (!state) return [];
        if (Array.isArray(state.portfolios) && state.portfolios.length > 0) {
            const primary = state.portfolios.find(p => p && p.isPrimary) || state.portfolios[0];
            if (primary && Array.isArray(primary.targets)) return primary.targets;
        }
        if (Array.isArray(state.targets)) return state.targets;
        return [];
    }

    function getStartYear() {
        const el = document.getElementById('startYear');
        const v = el ? parseInt(el.value, 10) : 2026;
        return isNaN(v) ? 2026 : v;
    }

    function getDisplayYearCount() {
        const el = document.getElementById('viewRange') || document.getElementById('displayYears');
        const v = el ? parseInt(el.value, 10) : 4;
        return Math.max(4, Math.min(20, isNaN(v) ? 4 : v));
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

    function isSys08Item(item) {
        return !!(item && item.sourceRef && String(item.sourceRef).startsWith('SYS_08:'));
    }

    function resolvePeriodPayoutRate(target, yIdx, pIdx) {
        const yrObj = target.years && target.years[yIdx];
        const q = yrObj && yrObj.quarters ? yrObj.quarters[pIdx] : null;
        if (!q) return 0;
        if (q.estPayoutExplicitZero) return 0;
        const estRaw = q.estPayoutPerShare;
        if (estRaw !== '' && estRaw !== null && estRaw !== undefined && !isNaN(Number(estRaw)) && Number(estRaw) > 0) {
            return Number(estRaw);
        }
        if (Number(q.perSharePayout) > 0) return Number(q.perSharePayout);
        // 向下沿用同年度前一期或前一年同期的每股預估
        if (yrObj && Array.isArray(yrObj.quarters)) {
            for (let i = pIdx - 1; i >= 0; i--) {
                const pq = yrObj.quarters[i];
                if (pq && !pq.estPayoutExplicitZero && Number(pq.estPayoutPerShare) > 0) return Number(pq.estPayoutPerShare);
                if (pq && Number(pq.perSharePayout) > 0) return Number(pq.perSharePayout);
            }
        }
        for (let py = yIdx - 1; py >= 0; py--) {
            const pyObj = target.years[py];
            const pq = pyObj && pyObj.quarters ? pyObj.quarters[pIdx] : null;
            if (pq && !pq.estPayoutExplicitZero && Number(pq.estPayoutPerShare) > 0) return Number(pq.estPayoutPerShare);
            if (pq && Number(pq.perSharePayout) > 0) return Number(pq.perSharePayout);
        }
        return 0;
    }

    function calcNetPayout(state, target, shares, payoutRate) {
        const gross = (Number(shares) || 0) * (Number(payoutRate) || 0);
        if (gross <= 0) return 0;
        const taxableRatioPct = (target && target.taxableRatio !== undefined && target.taxableRatio !== null && target.taxableRatio !== '')
            ? Number(target.taxableRatio)
            : (state.dividendTaxableRatio ?? 20);
        const taxRate = (state.healthTaxRate ?? 2.11) / 100;
        const threshold = state.healthTaxThreshold ?? 20000;
        const fee = Math.max(0, state.remittanceFee ?? 10);
        const taxableAmt = gross * (taxableRatioPct / 100);
        const tax = taxableAmt >= threshold ? Math.round(taxableAmt * taxRate) : 0;
        return Math.max(0, Math.round(gross - tax - fee));
    }

    function formatPeriodLabel(pIdx, payMonth, exMonths) {
        const qNum = `Q${pIdx + 1}`;
        if (!payMonth) return qNum;
        if (Array.isArray(exMonths) && exMonths.length > 0) {
            const exSet = new Set(exMonths.map(Number));
            const prevM = payMonth === 1 ? 12 : (payMonth - 1);
            if (exSet.has(payMonth)) return `${qNum} (${payMonth}月發・同月除)`;
            if (exSet.has(prevM)) return `${qNum} (${payMonth}月發・${prevM === 12 && payMonth === 1 ? '上年12除' : `${prevM}除`})`;
        }
        return `${qNum} (${payMonth}月發)`;
    }

    /**
     * 從 SYS_08 萃取所有年度預計寫入 SYS_04 Cat16 的配息項目
     * 回傳：{ byYear: Map<yearNum, { items: [], isCarriedForward: boolean, carriedFromYear: number|null, rawHasShares: boolean }>, allYears: number[] }
     */
    function buildPlanFromSys08(state) {
        const targets = getPrimaryTargets(state);
        const startY = getStartYear();
        const displayEndY = startY + getDisplayYearCount() - 1;

        const yearSet = new Set();
        for (let y = startY; y <= displayEndY; y++) yearSet.add(y);

        // 先收錄每個標的在 SYS_08 裡真實存在的年度資料
        const targetYearRecords = new Map(); // targetKey -> Map<yearNum, Array<record>>
        const targetMeta = new Map();

        targets.forEach((t, tIdx) => {
            if (!t || !Array.isArray(t.years) || t.years.length === 0) return;
            const code = String(t.code || t.symbol || t.id || `ETF${tIdx + 1}`).trim();
            const name = String(t.name || '').trim();
            const tKey = String(t.id || code);
            targetMeta.set(tKey, { code, name, t });
            const ymMap = new Map();
            const payMonths = Array.isArray(t.payMonths) && t.payMonths.length > 0
                ? t.payMonths.map(Number)
                : [1, 4, 7, 10];

            t.years.forEach((yrObj, yIdx) => {
                if (!yrObj || !yrObj.year) return;
                const yrNum = parseInt(yrObj.year, 10);
                if (isNaN(yrNum)) return;
                yearSet.add(yrNum);
                const recs = [];
                const quarters = Array.isArray(yrObj.quarters) ? yrObj.quarters : [];
                quarters.forEach((q, pIdx) => {
                    if (!q) return;
                    const pm = Number(q.payMonth) || payMonths[pIdx] || 0;
                    if (pm < 1 || pm > 12) return;
                    const shares = Number(q.shares) || 0;
                    const actualAmt = Math.round(Number(q.actualAmount) || 0);
                    const rate = resolvePeriodPayoutRate(t, yIdx, pIdx);
                    const estNet = calcNetPayout(state, t, shares, rate);
                    if (actualAmt <= 0 && estNet <= 0) return;

                    const label = q.q || formatPeriodLabel(pIdx, pm, t.exMonths);
                    const displayLabel = label.includes('月') ? label : formatPeriodLabel(pIdx, pm, t.exMonths);
                    const titleParts = [`【ETF配息】${code}`];
                    if (name && !name.includes(code)) titleParts.push(name);
                    const itemTitle = `${titleParts.join(' ')}・${displayLabel}`;
                    recs.push({
                        code,
                        tKey,
                        year: yrNum,
                        payMonth: pm,
                        estNet,
                        actualAmt,
                        amount: actualAmt > 0 ? actualAmt : estNet,
                        isActual: actualAmt > 0,
                        itemTitle,
                        sourceRef: `SYS_08:${code}:${yrNum}:${pm}`
                    });
                });
                if (recs.length > 0) ymMap.set(yrNum, recs);
            });
            targetYearRecords.set(tKey, ymMap);
        });

        const allYears = Array.from(yearSet).filter(y => y >= startY && y <= startY + 98).sort((a, b) => a - b);
        const byYear = new Map();

        allYears.forEach(yrNum => {
            const items = [];
            let rawHasData = false;
            let carriedFromYear = null;

            targetYearRecords.forEach((ymMap, tKey) => {
                const direct = ymMap.get(yrNum);
                if (direct && direct.length > 0) {
                    rawHasData = true;
                    direct.forEach(r => items.push({ ...r, isCarriedForward: false }));
                } else if (cfg.carryForwardBlankYears) {
                    // 尋找該標的在 yrNum 之前最近一個有效年度
                    const prevYears = Array.from(ymMap.keys()).filter(y => y < yrNum).sort((a, b) => b - a);
                    if (prevYears.length > 0) {
                        const srcYr = prevYears[0];
                        carriedFromYear = carriedFromYear ? Math.max(carriedFromYear, srcYr) : srcYr;
                        (ymMap.get(srcYr) || []).forEach(r => {
                            const amt = r.estNet > 0 ? r.estNet : r.amount;
                            if (amt <= 0) return;
                            items.push({
                                ...r,
                                year: yrNum,
                                actualAmt: 0,
                                estNet: amt,
                                amount: amt,
                                isActual: false,
                                isCarriedForward: true,
                                itemTitle: `${r.itemTitle}（沿用${srcYr}）`,
                                sourceRef: `SYS_08:${r.code}:${yrNum}:${r.payMonth}`
                            });
                        });
                    }
                }
            });

            byYear.set(yrNum, {
                year: yrNum,
                items,
                rawHasData,
                isCarriedForward: !rawHasData && items.length > 0,
                carriedFromYear
            });
        });

        return { byYear, allYears, targetCount: targets.length };
    }

    function buildEntryObj(rec) {
        const dateStr = `${String(rec.year).padStart(4, '0')}-${String(rec.payMonth).padStart(2, '0')}-15`;
        return {
            date: dateStr,
            category: '股利收入',
            item: rec.itemTitle,
            amount: rec.amount,
            sourceRef: rec.sourceRef,
            syncStatus: rec.isActual ? 'actual' : 'forecast',
            sys08EstAmount: rec.estNet,
            sys08ActualAmount: rec.actualAmt,
            sys08CarriedForward: !!rec.isCarriedForward,
            syncedAt: Date.now()
        };
    }

    async function applySyncToLedger(options) {
        const opts = options || {};
        const silent = !!opts.silent;
        const recordUndo = opts.recordUndo !== false;

        if (typeof isViewingConsolidatedFlow === 'function' && isViewingConsolidatedFlow()) {
            if (!silent && typeof showToast === 'function') {
                showToast('📊 目前為多帳本彙整檢視（唯讀），請切回單一帳本後再同步股利！', 'info', 2800);
            }
            return { ok: false, reason: 'consolidated' };
        }
        if (cfg.mainLedgerOnly && !isMainLedgerActive()) {
            if (!silent && typeof showToast === 'function') {
                showToast('ℹ️ 股利連動已設定「僅同步主帳本」，目前帳本未異動。', 'info', 2500);
            }
            return { ok: false, reason: 'not_main_ledger' };
        }

        const state = await loadSys08State();
        if (!state) {
            if (!silent && typeof showToast === 'function') {
                showToast('⚠️ 尚未偵測到 SYS_08 配息資料，請先開啟一次「8.ETF 未來配息與收益試算系統」！', 'info', 3400);
            }
            return { ok: false, reason: 'no_sys08' };
        }

        if (typeof ensureBuiltinDividendCategory === 'function') ensureBuiltinDividendCategory();
        const details = getDetailsRef();
        if (!details) return { ok: false, reason: 'no_details' };

        const startY = getStartYear();
        const plan = buildPlanFromSys08(state);
        const desiredByCell = new Map(); // cellKey -> Array<entry>

        let totalEntries = 0;
        let skippedClosed = 0;
        let preservedLocked = 0;

        plan.allYears.forEach(yrNum => {
            const yInfo = plan.byYear.get(yrNum);
            if (!yInfo || !yInfo.items.length) return;
            const yIdx = yrNum - startY + 1;
            if (yIdx < 1 || yIdx > 99) return;
            yInfo.items.forEach(rec => {
                const mIdx = rec.payMonth - 1;
                if (isClosedSafe(yIdx, mIdx)) {
                    skippedClosed++;
                    return;
                }
                const cellKey = `Y${yIdx}_M${mIdx}_Cat16`;
                if (!desiredByCell.has(cellKey)) desiredByCell.set(cellKey, []);
                desiredByCell.get(cellKey).push(buildEntryObj(rec));
                totalEntries++;
            });
        });

        let changed = false;
        const candidateKeys = new Set();
        Object.keys(details).forEach(k => { if (/_Cat16$/.test(k)) candidateKeys.add(k); });
        desiredByCell.forEach((_, k) => candidateKeys.add(k));

        const updates = new Map();
        candidateKeys.forEach(cellKey => {
            const m = cellKey.match(/^Y(\d+)_M(\d+)_Cat16$/);
            if (!m) return;
            const yIdx = parseInt(m[1], 10);
            const mIdx = parseInt(m[2], 10);
            if (isClosedSafe(yIdx, mIdx)) return;

            const existing = Array.isArray(details[cellKey]) ? details[cellKey] : [];
            const manualItems = existing.filter(it => !isSys08Item(it));
            const oldSys08 = existing.filter(it => isSys08Item(it));
            const desiredList = desiredByCell.get(cellKey) || [];

            if (oldSys08.length === 0 && desiredList.length === 0) return;

            // 依 sourceRef 對齊：保留既有 manualLocked 與 paymentMethod 等使用者屬性
            const oldByRef = new Map();
            oldSys08.forEach(it => oldByRef.set(String(it.sourceRef), it));

            const nextSys08 = [];
            const usedRefs = new Set();
            desiredList.forEach(newIt => {
                const ref = String(newIt.sourceRef);
                usedRefs.add(ref);
                const prev = oldByRef.get(ref);
                if (prev && prev.manualLocked) {
                    preservedLocked++;
                    // 保留手動鎖定金額，但更新背景實績提示欄位
                    nextSys08.push({
                        ...prev,
                        category: '股利收入',
                        sys08EstAmount: newIt.sys08EstAmount,
                        sys08ActualAmount: newIt.sys08ActualAmount
                    });
                } else if (prev) {
                    // 若之前為 forecast、現有新實績，保留既有付款方式並維持實績或切換提醒相容
                    const keepForecastForPrompt = (prev.syncStatus === 'forecast' && newIt.sys08ActualAmount > 0 && Math.round(Number(prev.amount) || 0) !== newIt.sys08ActualAmount);
                    nextSys08.push({
                        ...prev,
                        date: newIt.date,
                        category: '股利收入',
                        item: newIt.item,
                        amount: keepForecastForPrompt ? Math.round(Number(prev.amount) || newIt.sys08EstAmount) : newIt.amount,
                        syncStatus: keepForecastForPrompt ? 'forecast' : newIt.syncStatus,
                        sys08EstAmount: newIt.sys08EstAmount,
                        sys08ActualAmount: newIt.sys08ActualAmount,
                        sys08CarriedForward: newIt.sys08CarriedForward
                    });
                } else {
                    nextSys08.push(newIt);
                }
            });

            // 保留已被使用者手動鎖定、但新計畫中不再出現的舊 SYS_08 筆
            oldSys08.forEach(prev => {
                if (prev.manualLocked && !usedRefs.has(String(prev.sourceRef))) {
                    preservedLocked++;
                    nextSys08.push(prev);
                }
            });

            const sig = arr => arr.map(it => `${it.sourceRef}|${it.category}|${it.amount}|${it.syncStatus}|${it.sys08ActualAmount}|${it.item}`).join(';;');
            if (sig(oldSys08) !== sig(nextSys08)) {
                changed = true;
                updates.set(cellKey, manualItems.concat(nextSys08));
            }
        });

        if (!changed) {
            if (!silent && typeof showToast === 'function') {
                showToast(`✅ SYS_08 股利收入已是最新狀態（共 ${totalEntries} 筆${skippedClosed ? `・已結保護 ${skippedClosed} 筆` : ''}）`, 'success', 2600);
            }
            return { ok: true, changed: false, totalEntries, skippedClosed, preservedLocked };
        }

        if (recordUndo && typeof pushHistory === 'function') {
            try { pushHistory(); } catch (e) {}
        }
        updates.forEach((arr, cellKey) => {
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
            const notes = [`同步 ${totalEntries} 筆`];
            if (skippedClosed > 0) notes.push(`已結保護 ${skippedClosed} 筆`);
            if (preservedLocked > 0) notes.push(`手動鎖定 ${preservedLocked} 筆`);
            showToast(`📈 已同步 SYS_08 股利收入至流水帳（${notes.join('・')}）`, 'success', 3200);
        }
        return { ok: true, changed: true, totalEntries, skippedClosed, preservedLocked };
    }

    function clearOldManualDividendEstimates() {
        if (typeof isViewingConsolidatedFlow === 'function' && isViewingConsolidatedFlow()) return 0;
        const details = getDetailsRef();
        if (!details) return 0;

        let removed = 0;
        const touched = [];
        Object.keys(details).forEach(cellKey => {
            const m = cellKey.match(/^Y(\d+)_M(\d+)_Cat16$/);
            if (!m) return;
            if (isClosedSafe(parseInt(m[1], 10), parseInt(m[2], 10))) return;
            const list = details[cellKey];
            if (!Array.isArray(list)) return;
            const kept = list.filter(it => {
                if (isSys08Item(it)) return true;
                // 只清理未結帳月份、Cat16 中分類為「股利收入」的舊手寫筆（不動賣股其他分類）
                if (it && it.category === '股利收入') return false;
                return true;
            });
            if (kept.length !== list.length) {
                removed += (list.length - kept.length);
                touched.push({ cellKey, kept });
            }
        });

        if (removed === 0) {
            if (typeof showToast === 'function') {
                showToast('目前未結帳月份中，沒有多餘的手寫「股利收入」舊預估筆。', 'info', 2500);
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
        renderSettingsModalBody();

        if (typeof showToast === 'function') {
            showToast(`🧹 已清理 ${removed} 筆舊手寫「股利收入」（賣股其他分類與 SYS_08 連動均完整保留，可按 ↶ 復原）`, 'success', 3400);
        }
        return removed;
    }

    function clearAllUnlockedSyncItems() {
        if (typeof isViewingConsolidatedFlow === 'function' && isViewingConsolidatedFlow()) return 0;
        const details = getDetailsRef();
        if (!details) return 0;

        let removed = 0;
        const touched = [];
        Object.keys(details).forEach(cellKey => {
            const m = cellKey.match(/^Y(\d+)_M(\d+)_Cat16$/);
            if (!m) return;
            if (isClosedSafe(parseInt(m[1], 10), parseInt(m[2], 10))) return;
            const list = details[cellKey];
            if (!Array.isArray(list)) return;
            const kept = list.filter(it => !(isSys08Item(it) && !it.manualLocked));
            if (kept.length !== list.length) {
                removed += (list.length - kept.length);
                touched.push({ cellKey, kept });
            }
        });

        if (removed === 0) {
            if (typeof showToast === 'function') showToast('目前沒有可清除的未鎖定 SYS_08 連動明細。', 'info', 2200);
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
        renderSettingsModalBody();

        if (typeof showToast === 'function') {
            showToast(`🧹 已清除 ${removed} 筆未鎖定 SYS_08 連動明細（可按 ↶ 復原）`, 'info', 2800);
        }
        return removed;
    }

    function refreshDetailModalControls(y, m, key) {
        const btn = document.getElementById('btnDetailDivSync');
        if (!btn) return;
        const show = String(key || '').endsWith('_Cat16');
        btn.style.display = show ? 'inline-flex' : 'none';
        if (show) {
            const dot = btn.querySelector('.sys05-status-dot');
            const lbl = btn.querySelector('.sys05-btn-label');
            if (dot) dot.style.background = cfg.enabled ? '#15803d' : '#94a3b8';
            if (lbl) lbl.textContent = cfg.enabled ? '📈 股利收入連動：開' : '📈 股利收入連動：關';
            btn.classList.toggle('is-active', !!cfg.enabled);
            btn.title = cfg.enabled
                ? 'SYS_08 股利收入連動：已開啟（點擊檢視各年度同步狀態與設定）'
                : '設定與啟用 SYS_08 ETF 配息自動串接至「賣股票基金股利」';
        }
    }

    function ensureSettingsModal() {
        let modal = document.getElementById('sys04DivSyncModal');
        if (modal) return modal;

        modal = document.createElement('div');
        modal.id = 'sys04DivSyncModal';
        modal.className = 'sys05-tax-modal-overlay';
        modal.style.display = 'none';
        modal.innerHTML = `
            <div class="sys05-tax-modal-card" role="dialog" aria-modal="true" aria-labelledby="sys08DivModalTitle">
                <div class="sys05-tax-modal-header">
                    <h3 id="sys08DivModalTitle">📈 SYS_08 股利收入連動設定（賣股票基金股利）</h3>
                    <button type="button" class="sys05-tax-close" onclick="window.Sys04DivSync && Sys04DivSync.closeSettingsModal()" title="關閉">&times;</button>
                </div>
                <div id="sys04DivSyncModalBody" class="sys05-tax-modal-body"></div>
                <div class="sys05-tax-modal-footer">
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        <button type="button" class="btn-sub" style="color:#b45309;" onclick="window.Sys04DivSync && Sys04DivSync.clearOldManualDividendEstimates()" title="僅清理未結帳月份中分類為「股利收入」的舊手寫預估，不動賣股其他分類與連動筆">🧹 清理舊手寫股利預估</button>
                        <button type="button" class="btn-sub" style="color:#b8334a;" onclick="window.Sys04DivSync && Sys04DivSync.clearAllUnlockedSyncItems()">清除連動筆</button>
                    </div>
                    <div style="display:flex; gap:8px; align-items:center;">
                        <button type="button" class="btn-sub" onclick="window.Sys04DivSync && Sys04DivSync.closeSettingsModal()">關閉</button>
                        <button type="button" class="btn" onclick="window.Sys04DivSync && Sys04DivSync.saveSettingsAndSync()">💾 儲存並立即同步</button>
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

    async function renderSettingsModalBody() {
        const body = document.getElementById('sys04DivSyncModalBody');
        if (!body) return;

        const state = await loadSys08State();
        const details = getDetailsRef() || {};
        const startY = getStartYear();

        let previewHtml = '';
        if (!state) {
            previewHtml = `
                <div class="sys05-tax-warn-box">
                    <strong>⚠️ 尚未偵測到 SYS_08 ETF 配息資料</strong>
                    <div style="margin-top:4px;">請先開啟一次「<b>8.ETF 未來配息與收益試算系統</b>」並確認既有持股／主組合資料已存檔，再回來同步即可。</div>
                </div>
            `;
        } else {
            const plan = buildPlanFromSys08(state);
            const rows = plan.allYears.slice(0, 12).map(yrNum => {
                const info = plan.byYear.get(yrNum);
                const yIdx = yrNum - startY + 1;
                const items = info ? info.items : [];
                const totalAmt = items.reduce((s, r) => s + r.amount, 0);

                // 檢查該年度 Cat16 內已同步數、待更新數、已結數與舊手寫股利數
                let syncedCnt = 0;
                let updateCnt = 0;
                let closedCnt = 0;
                let manualDivCnt = 0;
                for (let mIdx = 0; mIdx < 12; mIdx++) {
                    const ck = `Y${yIdx}_M${mIdx}_Cat16`;
                    const arr = Array.isArray(details[ck]) ? details[ck] : [];
                    arr.forEach(it => {
                        if (!isSys08Item(it) && it && it.category === '股利收入') manualDivCnt++;
                    });
                }
                items.forEach(rec => {
                    const mIdx = rec.payMonth - 1;
                    if (isClosedSafe(yIdx, mIdx)) {
                        closedCnt++;
                        return;
                    }
                    const ck = `Y${yIdx}_M${mIdx}_Cat16`;
                    const arr = Array.isArray(details[ck]) ? details[ck] : [];
                    const matched = arr.find(it => isSys08Item(it) && String(it.sourceRef) === rec.sourceRef);
                    if (matched) {
                        const mAmt = Math.round(Number(matched.amount) || 0);
                        if (mAmt === rec.amount || matched.manualLocked) syncedCnt++;
                        else updateCnt++;
                    }
                });

                let amtHtml = '<span style="color:#64748b;">尚無股數 ($0)</span>';
                if (items.length > 0) {
                    const cfTag = info.isCarriedForward ? ` <span style="font-size:10.5px; color:#0369a1;">(沿用${info.carriedFromYear})</span>` : '';
                    amtHtml = `<span style="color:#15803d; font-weight:700;">+$${totalAmt.toLocaleString()}</span> <span style="color:#64748b; font-size:11px;">(${items.length}筆)</span>${cfTag}`;
                }

                const manualHtml = manualDivCnt > 0
                    ? `<span style="color:#b45309; font-weight:600;">⚠️ 另有 ${manualDivCnt} 筆手寫股利</span>`
                    : `<span style="color:#64748b;">無重複手寫</span>`;

                let statusHtml = '<span class="sys05-preview-pill is-none">— 尚無資料</span>';
                if (items.length > 0) {
                    if (closedCnt === items.length) {
                        statusHtml = '<span class="sys05-preview-pill is-closed">🔒 全年已結</span>';
                    } else if (syncedCnt + closedCnt === items.length) {
                        statusHtml = '<span class="sys05-preview-pill is-synced">✅ 已同步</span>';
                    } else if (updateCnt > 0 || syncedCnt > 0) {
                        statusHtml = `<span class="sys05-preview-pill is-update">🔄 待補齊 (${syncedCnt}/${items.length - closedCnt})</span>`;
                    } else {
                        statusHtml = '<span class="sys05-preview-pill">⏳ 待同步</span>';
                    }
                }

                return `
                    <tr>
                        <td class="mono">${yrNum}（${yrNum - 1911}年）</td>
                        <td class="mono">${amtHtml}</td>
                        <td>${manualHtml}</td>
                        <td>${statusHtml}</td>
                    </tr>
                `;
            }).join('');

            previewHtml = `
                <div class="sys05-tax-preview-wrap">
                    <div class="sys05-tax-preview-head">
                        <span>📊 SYS_08 主組合各年度配息對照（共 ${plan.targetCount} 檔標的）</span>
                        <span style="font-size:11px; color:#64748b;">分類自動鎖定為「股利收入」</span>
                    </div>
                    <div class="sys05-tax-table-scroll">
                        <table class="sys05-tax-preview-table">
                            <thead>
                                <tr><th>年度</th><th>SYS_08 配息預估／實績</th><th>同年度手寫股利檢查</th><th>狀態</th></tr>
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
                    <input type="checkbox" id="sys08DivEnabledChk" ${cfg.enabled ? 'checked' : ''}>
                    <span><b>啟用 SYS_08 股利收入自動串接</b>（既有持股／主組合 → 賣股票基金股利，保留同格賣股等手寫明細）</span>
                </label>
                <label class="sys05-tax-toggle-label" style="margin-top:6px; font-size:12px; color:#334155;">
                    <input type="checkbox" id="sys08DivCarryChk" ${cfg.carryForwardBlankYears ? 'checked' : ''}>
                    <span><b>SYS_08 尚未填股數的未來年度，自動沿用最後一個有效年度配息</b>（預設關閉，需要時再勾選）</span>
                </label>
                <label class="sys05-tax-toggle-label" style="margin-top:6px; font-size:12px; color:#475569;">
                    <input type="checkbox" id="sys08DivMainLedgerChk" ${cfg.mainLedgerOnly ? 'checked' : ''}>
                    <span>僅同步至「主帳本」（防止誤寫入備用／模擬帳本）</span>
                </label>
            </div>

            ${previewHtml}

            <div class="sys05-tax-hint">
                💡 <b>防呆保護：</b>已按「<b>已結</b>」鎖定的歷史月份與手動鎖定筆絕不覆寫；若某年度（如 2028 年）先前有手寫舊的「股利收入」預估，可先點左下角「🧹 清理舊手寫股利預估」再按「儲存並立即同步」，即可乾淨切換、不重複加總。
            </div>
        `;
    }

    async function openSettingsModal() {
        const modal = ensureSettingsModal();
        modal.style.display = 'flex';
        await renderSettingsModalBody();
    }

    function closeSettingsModal() {
        const modal = document.getElementById('sys04DivSyncModal');
        if (modal) modal.style.display = 'none';
    }

    async function saveSettingsAndSync() {
        const enEl = document.getElementById('sys08DivEnabledChk');
        const cfEl = document.getElementById('sys08DivCarryChk');
        const mainEl = document.getElementById('sys08DivMainLedgerChk');

        if (enEl) cfg.enabled = !!enEl.checked;
        if (cfEl) cfg.carryForwardBlankYears = !!cfEl.checked;
        if (mainEl) cfg.mainLedgerOnly = !!mainEl.checked;
        saveCfg();

        if (cfg.enabled) {
            await applySyncToLedger({ silent: false, recordUndo: true });
        } else if (typeof showToast === 'function') {
            showToast('ℹ️ 已關閉 SYS_04 端股利收入自動串接（既有明細保留）', 'info', 2600);
        }

        const dm = document.getElementById('detailModal');
        if (dm && dm.style.display === 'flex' && typeof currentActiveKey !== 'undefined') {
            refreshDetailModalControls(currentActiveYear, currentActiveMonth, currentActiveKey);
        }
        await renderSettingsModalBody();
    }

    function initCrossTabListeners() {
        if (inited) return;
        inited = true;

        try {
            if (typeof BroadcastChannel !== 'undefined') {
                divBc = new BroadcastChannel('FLOWSYSTEM_SYNC');
                divBc.onmessage = async ev => {
                    const msg = ev && ev.data;
                    if (!msg) return;
                    if (msg.source === 'SYS_08' || msg.source === 'SYS_08_SYNC') {
                        await loadSys08State();
                        if (cfg.enabled) await applySyncToLedger({ silent: true, recordUndo: false });
                        const modal = document.getElementById('sys04DivSyncModal');
                        if (modal && modal.style.display === 'flex') renderSettingsModalBody();
                    }
                };
            }
        } catch (e) {}

        window.addEventListener('storage', async ev => {
            if (ev && ev.key === SYS08_STORAGE_KEY) {
                await loadSys08State();
                if (cfg.enabled) await applySyncToLedger({ silent: true, recordUndo: false });
                const modal = document.getElementById('sys04DivSyncModal');
                if (modal && modal.style.display === 'flex') renderSettingsModalBody();
            }
        });
    }

    async function init() {
        initCrossTabListeners();
        await loadSys08State();
        if (cfg.enabled) {
            setTimeout(() => applySyncToLedger({ silent: true, recordUndo: false }), 750);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => setTimeout(init, 300));
    } else {
        setTimeout(init, 300);
    }

    global.Sys04DivSync = {
        VERSION: '3.46',
        init,
        openSettingsModal,
        closeSettingsModal,
        saveSettingsAndSync,
        applySyncToLedger,
        clearOldManualDividendEstimates,
        clearAllUnlockedSyncItems,
        refreshDetailModalControls
    };
})(window);
