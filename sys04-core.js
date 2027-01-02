/* sys04-core.js — FlowSystem SYS_04 個人現金流流水帳核心邏輯（抽離自 4.個人現金流流水帳系統.html 以加速 V8 磁碟編譯快取） */
const MAX_YEARS = 99;
        const STORAGE_KEY = "cashflow_system_v4_2_catstats";
        const SYNC_CHANNEL_NAME = "LIFESTYLE_SYNC_CHANNEL_V1";

        const LEGACY_STORAGE_KEYS = [
            "cashflow_system_v4_0_pnl",
            "cashflow_system_v4_1_pnl4cols",
            "cashflow_system_v3_8_ultimate",
            "cashflow_system_v3_6_planB"
        ];

        let currentViewMode = "flow";
        let trendChartGranularity = "month";
        let customIncomeName1 = "自訂收入1";
        let customBackupName1 = "預扣支出";
        let customBackupName2 = "備用欄2";

        const DEFAULT_CATEGORIES_LIST = [
            "餐飲飲食", "居住水電", "交通運輸", "娛樂購物", "醫療保健",
            "固定訂閱", "保險稅捐", "借貸還款", "質押利息還款", "質押本金還款", "買股票基金", "投資理財", "教育學習",
            "薪資主動收入", "股利投資收益", "股利收入", "綜所稅收入", "其他綜合"
        ];
        let customCategoryList = [...DEFAULT_CATEGORIES_LIST];
        function ensureBuiltinDividendCategory() {
            if (!Array.isArray(customCategoryList) || customCategoryList.length === 0) {
                customCategoryList = [...DEFAULT_CATEGORIES_LIST];
                return;
            }
            if (!customCategoryList.includes('股利收入')) {
                const idx = customCategoryList.indexOf('股利投資收益');
                if (idx >= 0) customCategoryList.splice(idx + 1, 0, '股利收入');
                else customCategoryList.push('股利收入');
            }
            if (!customCategoryList.includes('質押利息還款')) {
                const idxInt = customCategoryList.indexOf('借貸還款');
                if (idxInt >= 0) customCategoryList.splice(idxInt + 1, 0, '質押利息還款');
                else customCategoryList.push('質押利息還款');
            }
            if (!customCategoryList.includes('質押本金還款')) {
                const idxInt2 = customCategoryList.indexOf('質押利息還款');
                const idx2 = idxInt2 >= 0 ? idxInt2 : customCategoryList.indexOf('借貸還款');
                if (idx2 >= 0) customCategoryList.splice(idx2 + 1, 0, '質押本金還款');
                else customCategoryList.push('質押本金還款');
            }
            if (!customCategoryList.includes('買股票基金')) {
                const idxInv = customCategoryList.indexOf('投資理財');
                if (idxInv >= 0) customCategoryList.splice(idxInv, 0, '買股票基金');
                else customCategoryList.push('買股票基金');
            }
            if (!customCategoryList.includes('綜所稅收入')) {
                const idxDiv = customCategoryList.indexOf('股利收入');
                if (idxDiv >= 0) customCategoryList.splice(idxDiv + 1, 0, '綜所稅收入');
                else customCategoryList.push('綜所稅收入');
            }
        }
        let creditCards = [];
        let transferBanks = [];
        let cashAccounts = [];
        const TAB_INSTANCE_ID = 'SYS04_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        let globalSearchDisplayLimit = 300;
        let hasPendingRemoteSync = false;
        let lastSelfSaveAt = 0;
        let lastSavedDataFingerprint = '';
        let lastKnownExternalSyncAt = 0;
        let isReloadingFromExternalSync = false;

        /* =============================================================
           📚 多帳本核心引擎（Multi-Ledger Engine v5.0）
           - 支援無限帳本；主帳本 (default) 與頂層欄位保持 100% 向下相容
           - 各帳本獨立：detailsData, dailyNotes, closedMonths, monthWithholdOverrides, initialCash, autoRollover, autoWithhold
           - 全系統共用：startYear, customCategoryList, creditCards, transferBanks, cashAccounts, 自訂欄位名稱
           ============================================================= */
        const LEDGER_COLOR_PALETTE = [
            '#2d6a4f', '#0284c7', '#d97706', '#7c3aed', '#e11d48',
            '#0d9488', '#4f46e5', '#b45309', '#be185d', '#475569'
        ];
        const DEFAULT_LEDGER_META = () => ({
            id: 'default',
            name: '主帳本',
            icon: '🏠',
            color: '#2d6a4f',
            note: '預設主要個人現金流帳本',
            isDefault: true,
            syncToExternal: true,
            createdAt: new Date().toISOString().slice(0, 10)
        });

        let ledgers = [DEFAULT_LEDGER_META()];
        let ledgerStore = {};
        let activeLedgerId = 'default';
        let reportScopeMode = 'active'; // 'active' | 'all' | 'custom'
        let reportSelectedLedgerIds = ['default'];
        let flowConsolidatedMode = false;
        let singleActiveYearsData = [];
        let consolidatedYearsData = [];
        let perLedgerCalculatedMap = {};
        let lmNewSelectedColor = LEDGER_COLOR_PALETTE[1];

        function createEmptyLedgerBucket(initialCashVal = 0) {
            return {
                initialCash: Math.round(Number(initialCashVal) || 0),
                autoRollover: true,
                autoWithhold: true,
                closedMonths: {},
                monthWithholdOverrides: {},
                detailsData: {},
                dailyNotes: {},
                dcaPlans: []
            };
        }

        function ensureMultiLedgerInitialized() {
            if (!Array.isArray(ledgers) || ledgers.length === 0) {
                ledgers = [DEFAULT_LEDGER_META()];
            }
            if (!ledgers.some(l => l.id === 'default')) {
                ledgers.unshift(DEFAULT_LEDGER_META());
            }
            ledgers.forEach(l => {
                if (!l.id) l.id = 'ledger_' + Math.random().toString(36).slice(2, 8);
                if (!l.name) l.name = l.id === 'default' ? '主帳本' : '未命名帳本';
                if (!l.icon) l.icon = l.id === 'default' ? '🏠' : '📒';
                if (!l.color) l.color = '#2d6a4f';
                if (typeof l.syncToExternal !== 'boolean') l.syncToExternal = (l.id === 'default');
                if (!ledgerStore[l.id]) {
                    ledgerStore[l.id] = createEmptyLedgerBucket(l.id === 'default' ? 100000 : 0);
                }
            });
            if (!ledgers.some(l => l.id === activeLedgerId)) {
                activeLedgerId = 'default';
            }
            const validIds = new Set(ledgers.map(l => l.id));
            reportSelectedLedgerIds = (Array.isArray(reportSelectedLedgerIds) ? reportSelectedLedgerIds : [])
                .filter(id => validIds.has(id));
            if (reportSelectedLedgerIds.length === 0) {
                reportSelectedLedgerIds = [activeLedgerId];
            }
            if (ledgers.length <= 1) {
                flowConsolidatedMode = false;
                reportScopeMode = 'active';
                reportSelectedLedgerIds = [activeLedgerId];
            }
        }

        function getLedgerMeta(id) {
            ensureMultiLedgerInitialized();
            return ledgers.find(l => l.id === id) || ledgers[0];
        }

        function getLedgerBucket(id) {
            ensureMultiLedgerInitialized();
            if (!ledgerStore[id]) ledgerStore[id] = createEmptyLedgerBucket(0);
            return ledgerStore[id];
        }

        function syncActiveLedgerToStore() {
            ensureMultiLedgerInitialized();
            const bucket = getLedgerBucket(activeLedgerId);
            const initCashEl = document.getElementById('initialCash');
            const rolloverEl = document.getElementById('autoRollover');
            const withholdEl = document.getElementById('autoWithhold');
            if (!isViewingConsolidatedFlow()) {
                if (initCashEl && initCashEl.value !== '') {
                    bucket.initialCash = Math.round(parseFloat(initCashEl.value)) || 0;
                }
                if (rolloverEl) bucket.autoRollover = !!rolloverEl.checked;
                if (withholdEl) bucket.autoWithhold = !!withholdEl.checked;
            }
            bucket.detailsData = detailsData || {};
            bucket.dailyNotes = dailyNotes || {};
            bucket.closedMonths = closedMonths || {};
            bucket.monthWithholdOverrides = monthWithholdOverrides || {};
            bucket.dcaPlans = Array.isArray(dcaPlans) ? dcaPlans : [];
        }

        function loadLedgerIntoActive(targetId, skipFlush = false) {
            ensureMultiLedgerInitialized();
            if (!skipFlush) syncActiveLedgerToStore();
            const validTarget = ledgers.some(l => l.id === targetId) ? targetId : 'default';
            activeLedgerId = validTarget;
            const bucket = getLedgerBucket(activeLedgerId);
            detailsData = bucket.detailsData || {};
            dailyNotes = bucket.dailyNotes || {};
            closedMonths = bucket.closedMonths || {};
            monthWithholdOverrides = bucket.monthWithholdOverrides || {};
            dcaPlans = Array.isArray(bucket.dcaPlans) ? bucket.dcaPlans : [];

            const initCashEl = document.getElementById('initialCash');
            const rolloverEl = document.getElementById('autoRollover');
            const withholdEl = document.getElementById('autoWithhold');
            if (initCashEl) initCashEl.value = bucket.initialCash ?? 0;
            if (rolloverEl) rolloverEl.checked = bucket.autoRollover !== false;
            if (withholdEl) withholdEl.checked = bucket.autoWithhold !== false;

            if (reportScopeMode === 'active') {
                reportSelectedLedgerIds = [activeLedgerId];
            }
        }

        function getEffectiveReportLedgerIds() {
            ensureMultiLedgerInitialized();
            if (reportScopeMode === 'all') return ledgers.map(l => l.id);
            if (reportScopeMode === 'active') return [activeLedgerId];
            const validIds = new Set(ledgers.map(l => l.id));
            const filtered = (reportSelectedLedgerIds || []).filter(id => validIds.has(id));
            return filtered.length > 0 ? filtered : [activeLedgerId];
        }

        function isViewingConsolidatedFlow() {
            return !!flowConsolidatedMode
                && (currentViewMode === 'flow' || currentViewMode === 'risk' || currentViewMode === 'all')
                && ledgers.length > 1;
        }

        function shouldShowLedgerBadges() {
            return Array.isArray(ledgers) && ledgers.length > 1;
        }

        function renderLedgerMiniBadge(ledgerId, compact = false) {
            const meta = getLedgerMeta(ledgerId);
            const label = compact ? (meta.name || '').slice(0, 3) : (meta.name || '');
            return `<span class="ledger-mini-badge ${compact ? 'compact' : ''}" style="--lb-color:${escapeHtml(meta.color || '#2d6a4f')};" title="所屬帳本：${escapeHtml(meta.name)}">${escapeHtml(meta.icon || '📒')} ${escapeHtml(label)}</span>`;
        }

        function isMonthClosedForBucket(bucket, yIdx, mIdx) {
            return !!(bucket && bucket.closedMonths && bucket.closedMonths[`Y${yIdx}_M${mIdx}`]);
        }

        function isAutoWithholdActiveForBucket(bucket, startYear, yIdx, mIdx) {
            if (!bucket || bucket.autoWithhold === false) return false;
            if (isMonthClosedForBucket(bucket, yIdx, mIdx)) return false;
            const ov = bucket.monthWithholdOverrides && bucket.monthWithholdOverrides[`Y${yIdx}_M${mIdx}`];
            if (ov === 'auto') return true;
            if (ov === 'manual') return false;
            const now = new Date();
            const curCalYear = now.getFullYear();
            const curCalMonth = now.getMonth();
            const yr = startYear + (yIdx - 1);
            return (yr > curCalYear) || (yr === curCalYear && mIdx > curCalMonth);
        }

        function switchActiveLedger(targetId) {
            ensureMultiLedgerInitialized();
            if (!ledgers.some(l => l.id === targetId)) return;
            if (flowConsolidatedMode) {
                flowConsolidatedMode = false;
            }
            if (targetId === activeLedgerId) {
                renderLedgerBarsUI();
                calculateAndRender(false);
                return;
            }
            loadLedgerIntoActive(targetId, false);
            expandedDrawerMap = {};
            calculateAndRender(true);
            const meta = getLedgerMeta(targetId);
            showToast(`已切換至帳本：${meta.icon} ${meta.name}`, 'info', 1800);
        }

        function toggleFlowConsolidatedMode(forceVal = null) {
            ensureMultiLedgerInitialized();
            if (ledgers.length <= 1) {
                showToast('目前僅有 1 個帳本，新增第 2 個帳本後即可使用多帳本彙整檢視！', 'info', 2400);
                return;
            }
            syncActiveLedgerToStore();
            flowConsolidatedMode = (forceVal === null) ? !flowConsolidatedMode : !!forceVal;
            if (flowConsolidatedMode && getEffectiveReportLedgerIds().length < 2) {
                reportScopeMode = 'all';
                reportSelectedLedgerIds = ledgers.map(l => l.id);
            }
            if (!flowConsolidatedMode) {
                loadLedgerIntoActive(activeLedgerId, true);
            }
            calculateAndRender(true);
        }

        function setReportScopePreset(mode) {
            ensureMultiLedgerInitialized();
            if (mode === 'all') {
                reportScopeMode = 'all';
                reportSelectedLedgerIds = ledgers.map(l => l.id);
            } else {
                reportScopeMode = 'active';
                reportSelectedLedgerIds = [activeLedgerId];
            }
            calculateAndRender(true);
        }

        function toggleReportScopeLedger(ledgerId) {
            ensureMultiLedgerInitialized();
            let current = getEffectiveReportLedgerIds();
            if (current.includes(ledgerId)) {
                if (current.length <= 1) {
                    showToast('報表彙整範圍至少需保留 1 個帳本！', 'info', 1800);
                    return;
                }
                current = current.filter(id => id !== ledgerId);
            } else {
                current = [...current, ledgerId];
            }
            reportSelectedLedgerIds = current;
            if (current.length === ledgers.length) {
                reportScopeMode = 'all';
            } else if (current.length === 1 && current[0] === activeLedgerId) {
                reportScopeMode = 'active';
            } else {
                reportScopeMode = 'custom';
            }
            calculateAndRender(true);
        }

        function renderLedgerBarsUI() {
            ensureMultiLedgerInitialized();
            const pillsWrap = document.getElementById('sys04LedgerPills');
            if (pillsWrap) {
                pillsWrap.innerHTML = ledgers.map(l => {
                    const isAct = (l.id === activeLedgerId && !isViewingConsolidatedFlow());
                    return `<button type="button" class="sys04-ledger-pill ${isAct ? 'active' : ''}" style="--ledger-color:${escapeHtml(l.color)};" onclick="switchActiveLedger('${escapeJsAttr(l.id)}')" title="${escapeHtml(l.note || l.name)}">
                        <span class="sys04-ledger-dot" style="background:${escapeHtml(l.color)};"></span>
                        <span>${escapeHtml(l.icon)} ${escapeHtml(l.name)}</span>
                    </button>`;
                }).join('');
            }

            const toggleBtn = document.getElementById('btnToggleFlowConsolidated');
            const toggleText = document.getElementById('btnToggleFlowConsolidatedText');
            const isFlowLike = (currentViewMode === 'flow' || currentViewMode === 'risk' || currentViewMode === 'all');
            if (toggleBtn) {
                toggleBtn.style.display = (ledgers.length > 1 && isFlowLike) ? 'inline-flex' : 'none';
                toggleBtn.classList.toggle('on', !!flowConsolidatedMode);
                if (toggleText) toggleText.textContent = flowConsolidatedMode ? '彙整檢視：開' : '彙整檢視：關';
            }

            const scopeBar = document.getElementById('sys04ReportScopeBar');
            const isReportView = (currentViewMode === 'pnl' || currentViewMode === 'multi_pnl' || currentViewMode === 'category_stats' || currentViewMode === 'calendar');
            const showScope = ledgers.length > 1 && (isReportView || (isFlowLike && flowConsolidatedMode));
            if (scopeBar) {
                scopeBar.classList.toggle('visible', showScope);
                if (showScope) {
                    const effIds = getEffectiveReportLedgerIds();
                    const pActive = document.getElementById('scopePresetActive');
                    const pAll = document.getElementById('scopePresetAll');
                    if (pActive) pActive.classList.toggle('active', reportScopeMode === 'active');
                    if (pAll) {
                        pAll.classList.toggle('active', reportScopeMode === 'all');
                        pAll.textContent = `全部帳本 (${ledgers.length})`;
                    }
                    const chipsEl = document.getElementById('sys04ReportScopeChips');
                    if (chipsEl) {
                        chipsEl.innerHTML = ledgers.map(l => {
                            const checked = effIds.includes(l.id);
                            return `<button type="button" class="sys04-scope-chip ${checked ? 'checked' : ''}" style="--chip-color:${escapeHtml(l.color)};" onclick="toggleReportScopeLedger('${escapeJsAttr(l.id)}')">
                                <span class="sys04-scope-chip-check">${checked ? '✓' : ''}</span>
                                <span>${escapeHtml(l.icon)} ${escapeHtml(l.name)}</span>
                            </button>`;
                        }).join('');
                    }
                }
            }

            const consBanner = document.getElementById('sys04ConsolidatedBanner');
            const consText = document.getElementById('sys04ConsolidatedBannerText');
            const inConsFlow = isViewingConsolidatedFlow();
            if (consBanner) {
                consBanner.classList.toggle('visible', inConsFlow);
                if (inConsFlow && consText) {
                    const effIds = getEffectiveReportLedgerIds();
                    const names = effIds.map(id => { const m = getLedgerMeta(id); return `${m.icon}${m.name}`; }).join(' ＋ ');
                    consText.textContent = `📊 目前為「多帳本彙整檢視（唯讀）」：已合併顯示【${names}】（共 ${effIds.length} 本）。欲編輯明細請點選右側切回單一帳本。`;
                }
            }

            // Lock/unlock per-ledger top controls in consolidated flow mode
            const initCashEl = document.getElementById('initialCash');
            const rolloverEl = document.getElementById('autoRollover');
            const withholdEl = document.getElementById('autoWithhold');
            if (inConsFlow) {
                const effIds = getEffectiveReportLedgerIds();
                const sumInit = effIds.reduce((s, id) => s + (Math.round(Number(getLedgerBucket(id).initialCash) || 0)), 0);
                if (initCashEl) { initCashEl.value = sumInit; initCashEl.disabled = true; initCashEl.title = '多帳本彙整檢視中（顯示合併期初現金，唯讀）'; }
                if (rolloverEl) rolloverEl.disabled = true;
                if (withholdEl) withholdEl.disabled = true;
            } else {
                const curB = getLedgerBucket(activeLedgerId);
                if (initCashEl) { initCashEl.disabled = false; initCashEl.title = ''; }
                if (rolloverEl) rolloverEl.disabled = false;
                if (withholdEl) withholdEl.disabled = false;
            }
        }

        function countLedgerRecords(bucket) {
            if (!bucket || !bucket.detailsData) return 0;
            return Object.values(bucket.detailsData).reduce((s, arr) => s + (Array.isArray(arr) ? arr.length : 0), 0);
        }

        function openLedgerManagerModal(focusNew = false) {
            ensureMultiLedgerInitialized();
            syncActiveLedgerToStore();
            renderLedgerManagerSwatches();
            renderLedgerManagerList();
            const modal = document.getElementById('ledgerManagerModal');
            if (modal) modal.style.display = 'flex';
            if (focusNew) {
                setTimeout(() => {
                    const inp = document.getElementById('lmNewName');
                    if (inp) inp.focus();
                }, 60);
            }
        }

        function closeLedgerManagerModal() {
            const modal = document.getElementById('ledgerManagerModal');
            if (modal) modal.style.display = 'none';
        }

        function renderLedgerManagerSwatches() {
            const wrap = document.getElementById('lmNewColorSwatches');
            if (!wrap) return;
            wrap.innerHTML = LEDGER_COLOR_PALETTE.map(c =>
                `<button type="button" class="lm-swatch ${lmNewSelectedColor === c ? 'selected' : ''}" style="background:${c};" onclick="lmNewSelectedColor='${c}'; renderLedgerManagerSwatches();"></button>`
            ).join('');
        }

        function createNewLedgerFromModal() {
            const nameEl = document.getElementById('lmNewName');
            const iconEl = document.getElementById('lmNewIcon');
            const cashEl = document.getElementById('lmNewInitialCash');
            const syncEl = document.getElementById('lmNewSyncExt');
            const name = (nameEl?.value || '').trim();
            if (!name) {
                showToast('請輸入新帳本名稱！', 'error');
                if (nameEl) nameEl.focus();
                return;
            }
            pushHistory();
            syncActiveLedgerToStore();
            const newId = 'ledger_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
            const newMeta = {
                id: newId,
                name,
                icon: iconEl?.value || '📒',
                color: lmNewSelectedColor || LEDGER_COLOR_PALETTE[ledgers.length % LEDGER_COLOR_PALETTE.length],
                note: '',
                isDefault: false,
                syncToExternal: syncEl ? !!syncEl.checked : true,
                createdAt: new Date().toISOString().slice(0, 10)
            };
            ledgers.push(newMeta);
            ledgerStore[newId] = createEmptyLedgerBucket(Math.round(parseFloat(cashEl?.value) || 0));
            if (reportScopeMode === 'all') {
                reportSelectedLedgerIds = ledgers.map(l => l.id);
            }
            if (nameEl) nameEl.value = '';
            if (cashEl) cashEl.value = '0';
            lmNewSelectedColor = LEDGER_COLOR_PALETTE[(ledgers.length) % LEDGER_COLOR_PALETTE.length];
            flowConsolidatedMode = false;
            loadLedgerIntoActive(newId, true);
            renderLedgerManagerSwatches();
            renderLedgerManagerList();
            calculateAndRender(true);
            showToast(`✅ 已建立並切換至新帳本：${newMeta.icon} ${newMeta.name}`, 'success', 2400);
        }

        function renderLedgerManagerList() {
            ensureMultiLedgerInitialized();
            const wrap = document.getElementById('lmLedgerList');
            if (!wrap) return;
            wrap.innerHTML = ledgers.map((l, idx) => {
                const b = getLedgerBucket(l.id);
                const recCnt = countLedgerRecords(b);
                const isAct = (l.id === activeLedgerId);
                const swatches = LEDGER_COLOR_PALETTE.map(c =>
                    `<button type="button" class="lm-swatch ${l.color === c ? 'selected' : ''}" style="background:${c}; width:15px; height:15px;" onclick="updateLedgerField('${escapeJsAttr(l.id)}', 'color', '${c}')"></button>`
                ).join('');
                return `<div class="lm-card ${isAct ? 'is-active' : ''}" style="--lm-color:${escapeHtml(l.color)};">
                    <div class="lm-card-top">
                        <div class="lm-card-fields">
                            <input type="text" value="${escapeHtml(l.icon)}" style="width:42px; text-align:center; padding:4px; border:1px solid var(--border-soft); border-radius:6px;" title="帳本圖示" onchange="updateLedgerField('${escapeJsAttr(l.id)}', 'icon', this.value)">
                            <input type="text" value="${escapeHtml(l.name)}" style="width:155px; font-weight:800; padding:4px 8px; border:1px solid var(--border-soft); border-radius:6px;" title="帳本名稱" onchange="updateLedgerField('${escapeJsAttr(l.id)}', 'name', this.value)">
                            <span style="font-size:11.5px; color:#52665a;">期初現金</span>
                            <input type="number" value="${Math.round(Number(b.initialCash) || 0)}" style="width:100px; padding:4px 6px; border:1px solid var(--border-soft); border-radius:6px;" onchange="updateLedgerInitialCash('${escapeJsAttr(l.id)}', this.value)">
                            ${l.isDefault ? '<span style="font-size:10.5px; font-weight:800; padding:2px 6px; border-radius:999px; background:#e6f4ea; color:#1e5737;">預設主帳</span>' : ''}
                            ${isAct ? '<span style="font-size:10.5px; font-weight:800; padding:2px 6px; border-radius:999px; background:#dbeafe; color:#1e40af;">編輯中</span>' : ''}
                        </div>
                        <div style="display:flex; gap:5px; align-items:center;">
                            <button type="button" class="btn-sub" style="padding:3px 7px; font-size:11px;" ${idx === 0 ? 'disabled' : ''} onclick="moveLedgerOrder('${escapeJsAttr(l.id)}', -1)" title="上移">↑</button>
                            <button type="button" class="btn-sub" style="padding:3px 7px; font-size:11px;" ${idx === ledgers.length - 1 ? 'disabled' : ''} onclick="moveLedgerOrder('${escapeJsAttr(l.id)}', 1)" title="下移">↓</button>
                            <button type="button" class="btn-sub" style="padding:3px 8px; font-size:11px;" onclick="duplicateLedger('${escapeJsAttr(l.id)}')" title="複製此帳本">複製</button>
                            ${!isAct ? `<button type="button" class="btn" style="padding:3px 9px; font-size:11px;" onclick="switchActiveLedger('${escapeJsAttr(l.id)}'); closeLedgerManagerModal();">切換</button>` : ''}
                            ${!l.isDefault ? `<button type="button" class="btn-sub" style="padding:3px 8px; font-size:11px; color:#b91c1c; border-color:#fecaca;" onclick="deleteLedger('${escapeJsAttr(l.id)}')" title="刪除此帳本">刪除</button>` : ''}
                        </div>
                    </div>
                    <div class="lm-card-bottom">
                        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                            <span>📝 ${recCnt.toLocaleString()} 筆明細</span>
                            <label style="display:inline-flex; align-items:center; gap:4px; cursor:pointer; color:#1b4332; font-weight:700;">
                                <input type="checkbox" ${l.syncToExternal ? 'checked' : ''} onchange="updateLedgerField('${escapeJsAttr(l.id)}', 'syncToExternal', this.checked)">
                                <span>🔗 納入跨系統同步</span>
                            </label>
                        </div>
                        <div class="lm-swatches">${swatches}</div>
                    </div>
                </div>`;
            }).join('');
        }

        function updateLedgerField(ledgerId, field, value) {
            const meta = ledgers.find(l => l.id === ledgerId);
            if (!meta) return;
            pushHistory();
            if (field === 'name') {
                const clean = String(value || '').trim();
                if (clean) meta.name = clean;
            } else if (field === 'icon') {
                const clean = String(value || '').trim();
                if (clean) meta.icon = clean;
            } else if (field === 'color') {
                meta.color = value;
            } else if (field === 'syncToExternal') {
                meta.syncToExternal = !!value;
            }
            renderLedgerManagerList();
            calculateAndRender(true);
        }

        function updateLedgerInitialCash(ledgerId, val) {
            const b = getLedgerBucket(ledgerId);
            pushHistory();
            b.initialCash = Math.round(parseFloat(val) || 0);
            if (ledgerId === activeLedgerId && !isViewingConsolidatedFlow()) {
                const el = document.getElementById('initialCash');
                if (el) el.value = b.initialCash;
            }
            calculateAndRender(true);
        }

        function moveLedgerOrder(ledgerId, delta) {
            const idx = ledgers.findIndex(l => l.id === ledgerId);
            const nextIdx = idx + delta;
            if (idx < 0 || nextIdx < 0 || nextIdx >= ledgers.length) return;
            pushHistory();
            const tmp = ledgers[idx];
            ledgers[idx] = ledgers[nextIdx];
            ledgers[nextIdx] = tmp;
            renderLedgerManagerList();
            calculateAndRender(true);
        }

        function duplicateLedger(ledgerId) {
            const srcMeta = getLedgerMeta(ledgerId);
            const srcBucket = getLedgerBucket(ledgerId);
            pushHistory();
            syncActiveLedgerToStore();
            const newId = 'ledger_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
            const copyMeta = Object.assign({}, srcMeta, {
                id: newId,
                name: `${srcMeta.name} (副本)`,
                isDefault: false,
                color: LEDGER_COLOR_PALETTE[ledgers.length % LEDGER_COLOR_PALETTE.length],
                createdAt: new Date().toISOString().slice(0, 10)
            });
            ledgers.push(copyMeta);
            ledgerStore[newId] = JSON.parse(JSON.stringify(srcBucket));
            renderLedgerManagerList();
            calculateAndRender(true);
            showToast(`✅ 已複製帳本：${copyMeta.icon} ${copyMeta.name}`, 'success', 2200);
        }

        async function deleteLedger(ledgerId) {
            const meta = ledgers.find(l => l.id === ledgerId);
            if (!meta || meta.isDefault) {
                showToast('預設主帳本不可刪除！', 'error');
                return;
            }
            const recCnt = countLedgerRecords(getLedgerBucket(ledgerId));
            const ok = await showCustomConfirm(
                `確定要刪除帳本「${meta.icon} ${meta.name}」嗎？（內含 ${recCnt} 筆明細，刪除後可用「上一步」復原）`,
                '刪除帳本確認',
                '確認刪除',
                '取消'
            );
            if (!ok) return;
            pushHistory();
            syncActiveLedgerToStore();
            ledgers = ledgers.filter(l => l.id !== ledgerId);
            delete ledgerStore[ledgerId];
            reportSelectedLedgerIds = reportSelectedLedgerIds.filter(id => id !== ledgerId);
            if (activeLedgerId === ledgerId) {
                loadLedgerIntoActive('default', true);
            }
            ensureMultiLedgerInitialized();
            renderLedgerManagerList();
            calculateAndRender(true);
            showToast(`已刪除帳本「${meta.name}」`, 'info', 2200);
        }

        function populateQuickTargetLedgerOptions() {
            ensureMultiLedgerInitialized();
            const sel = document.getElementById('quickTargetLedger');
            const strip = document.getElementById('quickTargetLedgerStrip');
            if (!sel) return;
            sel.innerHTML = ledgers.map(l =>
                `<option value="${escapeHtml(l.id)}">${escapeHtml(l.icon)} ${escapeHtml(l.name)}${l.id === activeLedgerId ? '（目前）' : ''}</option>`
            ).join('');
            sel.value = activeLedgerId;
            if (strip) strip.style.display = 'flex';
        }

        function onQuickTargetLedgerChange() {
            // Re-sync quick modal hints if needed
        }

        function getQuickTargetLedgerId() {
            const sel = document.getElementById('quickTargetLedger');
            if (sel && ledgers.some(l => l.id === sel.value)) return sel.value;
            return activeLedgerId;
        }

        function populateSearchLedgerOptions() {
            ensureMultiLedgerInitialized();
            const sel = document.getElementById('searchLedgerFilter');
            if (sel) {
                const prev = sel.value;
                sel.innerHTML = `<option value="all">📚 全部帳本 (${ledgers.length})</option>` + ledgers.map(l =>
                    `<option value="${escapeHtml(l.id)}">${escapeHtml(l.icon)} ${escapeHtml(l.name)}</option>`
                ).join('');
                if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
                else sel.value = 'all';
                sel.style.display = ledgers.length > 1 ? '' : 'none';
            }
            const batchSel = document.getElementById('sys04BatchLedger');
            if (batchSel) {
                batchSel.innerHTML = `<option value="__KEEP__">帳本不變</option>` + ledgers.map(l =>
                    `<option value="${escapeHtml(l.id)}">搬移至：${escapeHtml(l.icon)} ${escapeHtml(l.name)}</option>`
                ).join('');
                batchSel.value = '__KEEP__';
                batchSel.style.display = ledgers.length > 1 ? '' : 'none';
            }
        }

        function buildSerializedMultiLedgerPayload() {
            syncActiveLedgerToStore();
            const extraLedgersData = {};
            ledgers.forEach(l => {
                if (l.id !== 'default') {
                    extraLedgersData[l.id] = getLedgerBucket(l.id);
                }
            });
            return {
                version: 1,
                ledgers,
                activeLedgerId,
                reportScopeMode,
                reportSelectedLedgerIds: getEffectiveReportLedgerIds(),
                flowConsolidatedMode: !!flowConsolidatedMode,
                extraLedgersData
            };
        }

        function hydrateMultiLedgerFromParsed(parsed) {
            const topDefaultBucket = {
                initialCash: parsed.initialCash !== undefined ? (Math.round(parseFloat(parsed.initialCash)) || 0) : 100000,
                autoRollover: parsed.autoRollover !== undefined ? !!parsed.autoRollover : true,
                autoWithhold: parsed.autoWithhold !== undefined ? !!parsed.autoWithhold : true,
                closedMonths: parsed.closedMonths || {},
                monthWithholdOverrides: parsed.monthWithholdOverrides || {},
                detailsData: parsed.detailsData || {},
                dailyNotes: parsed.dailyNotes || {},
                dcaPlans: Array.isArray(parsed.dcaPlans) ? parsed.dcaPlans : []
            };

            if (parsed.multiLedger && Array.isArray(parsed.multiLedger.ledgers) && parsed.multiLedger.ledgers.length > 0) {
                const ml = parsed.multiLedger;
                ledgers = ml.ledgers.map(l => Object.assign({}, l));
                ledgerStore = { default: topDefaultBucket };
                const extraMap = ml.extraLedgersData || {};
                ledgers.forEach(l => {
                    if (l.id !== 'default') {
                        const rawB = extraMap[l.id] || {};
                        ledgerStore[l.id] = {
                            initialCash: Math.round(Number(rawB.initialCash) || 0),
                            autoRollover: rawB.autoRollover !== undefined ? !!rawB.autoRollover : true,
                            autoWithhold: rawB.autoWithhold !== undefined ? !!rawB.autoWithhold : true,
                            closedMonths: rawB.closedMonths || {},
                            monthWithholdOverrides: rawB.monthWithholdOverrides || {},
                            detailsData: rawB.detailsData || {},
                            dailyNotes: rawB.dailyNotes || {},
                            dcaPlans: Array.isArray(rawB.dcaPlans) ? rawB.dcaPlans : []
                        };
                    }
                });
                activeLedgerId = ml.activeLedgerId || 'default';
                reportScopeMode = ml.reportScopeMode || 'active';
                reportSelectedLedgerIds = Array.isArray(ml.reportSelectedLedgerIds) ? [...ml.reportSelectedLedgerIds] : [activeLedgerId];
                flowConsolidatedMode = !!ml.flowConsolidatedMode;
            } else {
                // Backward-compatible migration from v4.x single-ledger data
                ledgers = [DEFAULT_LEDGER_META()];
                ledgerStore = { default: topDefaultBucket };
                activeLedgerId = 'default';
                reportScopeMode = 'active';
                reportSelectedLedgerIds = ['default'];
                flowConsolidatedMode = false;
            }
            ensureMultiLedgerInitialized();
            loadLedgerIntoActive(activeLedgerId, true);
        }

        function computeDataFingerprint(obj) {
            try {
                return JSON.stringify({
                    detailsData: obj.detailsData || {},
                    dailyNotes: obj.dailyNotes || {},
                    closedMonths: obj.closedMonths || {},
                    customCategoryList: obj.customCategoryList || [],
                    creditCards: obj.creditCards || [],
                    transferBanks: obj.transferBanks || [],
                cashAccounts: obj.cashAccounts || [],
                    startYear: String(obj.startYear ?? ''),
                    initialCash: String(obj.initialCash ?? ''),
                    monthWithholdOverrides: obj.monthWithholdOverrides || {},
                    dcaPlans: obj.dcaPlans || [],
                    multiLedger: obj.multiLedger || null
                });
            } catch (e) {
                return '';
            }
        }

        function computeCurrentMemoryFingerprint() {
            return computeDataFingerprint({
                detailsData,
                dailyNotes,
                closedMonths,
                customCategoryList,
                creditCards,
                transferBanks,
                cashAccounts,
                startYear: document.getElementById('startYear')?.value,
                initialCash: getLedgerBucket('default').initialCash,
                monthWithholdOverrides: getLedgerBucket('default').monthWithholdOverrides,
                dcaPlans: getLedgerBucket('default').dcaPlans || [],
                multiLedger: buildSerializedMultiLedgerPayload()
            });
        }

        let catStatsTimeFrame = "range"; 
        let catStatsSelectedYear = 1;
        let catStatsSelectedMonth = 0;
        let catStatsRangeStartYear = 1;
        let catStatsRangeEndYear = 1;
        let catStatsCenterYear = 1; 
        let catStatsCenterMonth = 0;
        let targetViewYear = 1;

        // 統計口徑 ('category' | 'account_item' | 'account_group' | 'payment_method')、支付方式篩選 ('all' | 'credit' | 'cash_and_transfer' | 'cash' | 'transfer')、佔比卡片模式 ('two' | 'three')、預扣支出計入狀態 ('exclude' | 'include')
        let catStatsDimension = "category";
        let catStatsPaymentFilter = "all";
        let paySplitCardMode = "two";
        let catStatsWithholdMode = "exclude";
        let monthWithholdOverrides = {};

        // 🗓️ 日曆專用狀態變數與每日多項備註儲存物件
        let calSelectedYear = 1;
        let calSelectedMonth = 0;
        let dailyNotes = {};

        let hiddenExpCategoriesByDim = { category: {}, account_item: {}, account_group: {}, payment_method: {} };
        let hiddenIncCategoriesByDim = { category: {}, account_item: {}, account_group: {}, payment_method: {} };
        let expandedDrawerMap = {};

        /* -------------------------------------------------------------
           Toast 輕提示與非阻塞自訂 Confirm 對話框 + 跨視窗即時廣播
           ------------------------------------------------------------- */
        let syncChannel = null;
        try {
            if (typeof BroadcastChannel !== 'undefined') {
                syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
            }
        } catch (e) {}

        function broadcastDataUpdated() {
            if (!syncChannel) return;
            try {
                syncChannel.postMessage({ type: 'DATA_UPDATED', source: 'SYS_04', senderId: TAB_INSTANCE_ID, timestamp: Date.now() });
            } catch (e) {}
        }

        async function applyExternalSyncReload(sourceLabel = '', silent = false) {
            if (isReloadingFromExternalSync) return false;
            if (saveDebounceTimer) {
                clearTimeout(saveDebounceTimer);
                saveDebounceTimer = null;
            }
            isReloadingFromExternalSync = true;
            hasPendingRemoteSync = false;
            try {
                const banner = document.getElementById('remoteSyncBanner');
                if (banner) banner.style.display = 'none';
                const loaded = await loadFromLocalStorage();
                if (!loaded) return false;
                updateYearOptions();
                updateCategorySelectOptions();
                updatePaymentSelectOptions();
                syncTrendGranularityUI(trendChartGranularity);
                syncViewTabUI(currentViewMode);
                lastSavedDataFingerprint = computeCurrentMemoryFingerprint();
                calculateAndRender(false);
                // 若明細視窗正在開啟中，立即重新繪製清單以反映最新外部同步結果
                const detailModalEl = document.getElementById('detailModal');
                if (detailModalEl && detailModalEl.style.display === 'flex' && typeof renderDetailList === 'function') {
                    renderDetailList();
                }
                if (!silent) {
                    const srcName = sourceLabel === 'SYS_09_SYNC' ? '股票質押系統'
                        : (sourceLabel === 'SYS_08_SYNC' ? 'ETF 配息系統'
                        : (sourceLabel === 'SYS_18_SYNC' ? '水電瓦斯系統' : '其他模組'));
                    showToast(`已即時同步來自${srcName}的最新帳本資料！`, 'success', 2400);
                }
                return true;
            } catch (e) {
                console.warn('[SYS_04] 外部同步即時重載失敗:', e);
                return false;
            } finally {
                isReloadingFromExternalSync = false;
            }
        }

        async function checkExternalSyncFromStorage(silent = true) {
            if (isReloadingFromExternalSync) return false;
            try {
                let latestRaw = null;
                if (window.AppStorage && typeof AppStorage.getItem === 'function') {
                    latestRaw = await AppStorage.getItem(STORAGE_KEY);
                }
                if (latestRaw === null || latestRaw === undefined) {
                    latestRaw = localStorage.getItem(STORAGE_KEY);
                }
                if (!latestRaw) return false;
                const parsedLatest = (typeof latestRaw === 'object') ? latestRaw : JSON.parse(latestRaw);
                const extAt = Number(parsedLatest && parsedLatest._lastExternalSyncAt) || 0;
                const remoteFp = computeDataFingerprint(parsedLatest);
                const fpChanged = !!(remoteFp && lastSavedDataFingerprint && remoteFp !== lastSavedDataFingerprint);
                if ((extAt > 0 && extAt > lastKnownExternalSyncAt) || (extAt > 0 && fpChanged && extAt >= lastSelfSaveAt)) {
                    return await applyExternalSyncReload(parsedLatest._lastExternalSyncSource || 'EXTERNAL', silent);
                }
            } catch (e) {}
            return false;
        }

        window.checkSys04ExternalSync = checkExternalSyncFromStorage;

        if (syncChannel) {
            syncChannel.onmessage = async function(ev) {
                const msg = ev && ev.data;
                if (!msg || msg.senderId === TAB_INSTANCE_ID) return;
                if (msg.type !== 'DATA_UPDATED' && msg.type !== 'BACKUP_RESTORED') return;

                const isExternalModuleSync = !!(msg.type === 'DATA_UPDATED' && msg.source && msg.source !== 'SYS_04');
                if (isExternalModuleSync) {
                    // 外部模組（如 SYS_08_SYNC / SYS_09_SYNC / SYS_18_SYNC）寫入：立即從 AppStorage 無縫重載記憶體並更新畫面，杜絕舊 RAM 覆蓋 IndexedDB
                    await applyExternalSyncReload(msg.source, false);
                    return;
                }

                // 過濾同分頁 storage-core.js 存檔時回彈的自發廣播訊號
                if (Date.now() - lastSelfSaveAt < 2000) return;

                try {
                    if (msg.type !== 'BACKUP_RESTORED') {
                        let latestRaw = null;
                        if (window.AppStorage && typeof AppStorage.getItem === 'function') {
                            latestRaw = await AppStorage.getItem(STORAGE_KEY);
                        }
                        if (latestRaw === null || latestRaw === undefined) {
                            latestRaw = localStorage.getItem(STORAGE_KEY);
                        }
                        if (latestRaw) {
                            const parsedLatest = (typeof latestRaw === 'object') ? latestRaw : JSON.parse(latestRaw);
                            const remoteFp = computeDataFingerprint(parsedLatest);
                            if (remoteFp && remoteFp === lastSavedDataFingerprint) {
                                return;
                            }
                        }
                    }
                } catch (e) {}

                hasPendingRemoteSync = true;
                const banner = document.getElementById('remoteSyncBanner');
                if (banner) banner.style.display = 'flex';
            };
        }

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                checkExternalSyncFromStorage(true);
            }
        });
        window.addEventListener('focus', () => {
            checkExternalSyncFromStorage(true);
        });
        window.addEventListener('storage', (ev) => {
            if (ev && ev.key === STORAGE_KEY) {
                checkExternalSyncFromStorage(true);
            }
        });

        async function reloadFromRemoteSync() {
            await applyExternalSyncReload('', false);
        }

        function dismissRemoteSyncBanner() {
            hasPendingRemoteSync = false;
            const banner = document.getElementById('remoteSyncBanner');
            if (banner) banner.style.display = 'none';
        }

        function showToast(message, type = 'info', duration = 3000) {
            const container = document.getElementById('toastContainer');
            if (!container) return;
            const toast = document.createElement('div');
            toast.className = `toast-item fs-toast-card toast-${type}`;
            toast.setAttribute('data-toast-type', type);
            const iconMap = {
                success: '<i class="fa-solid fa-circle-check" style="color:#15803d; margin-top:2px;"></i>',
                warning: '<i class="fa-solid fa-triangle-exclamation" style="color:#d97706; margin-top:2px;"></i>',
                error: '<i class="fa-solid fa-circle-exclamation" style="color:#dc2626; margin-top:2px;"></i>',
                info: '<i class="fa-solid fa-circle-info" style="color:#2f6f55; margin-top:2px;"></i>'
            };
            toast.innerHTML = `${iconMap[type] || iconMap.info}<div style="flex:1; white-space:pre-line; color:#1f2937;">${escapeHtml(message)}</div>`;
            container.appendChild(toast);
            setTimeout(() => {
                toast.style.opacity = '0';
                toast.style.transition = 'opacity 0.25s ease';
                setTimeout(() => toast.remove(), 260);
            }, duration);
        }

        function showCustomConfirm(message, title = '請確認操作', okText = '確定執行', cancelText = '取消') {
            return new Promise((resolve) => {
                const modal = document.getElementById('customConfirmModal');
                const titleEl = document.getElementById('customConfirmTitle');
                const bodyEl = document.getElementById('customConfirmBody');
                const okBtn = document.getElementById('customConfirmOkBtn');
                const cancelBtn = document.getElementById('customConfirmCancelBtn');

                titleEl.innerText = title;
                bodyEl.innerText = message;
                okBtn.innerText = okText;
                cancelBtn.innerText = cancelText;

                const cleanup = () => {
                    modal.style.display = 'none';
                    okBtn.onclick = null;
                    cancelBtn.onclick = null;
                };

                okBtn.onclick = () => { cleanup(); resolve(true); };
                cancelBtn.onclick = () => { cleanup(); resolve(false); };
                modal.style.display = 'flex';
                setTimeout(() => okBtn.focus(), 50);
            });
        }

        /* -------------------------------------------------------------
           全域單一懸浮 Tooltip 事件委派引擎（大幅減少 DOM 節點與避免裁切）
           ------------------------------------------------------------- */
        (function initGlobalTooltipDelegation() {
            let activeTooltipCell = null;
            document.addEventListener('mouseover', (e) => {
                const cell = e.target.closest('[data-tip-key], [data-tip-html]');
                const tipBox = document.getElementById('globalFloatingTooltip');
                if (!tipBox) return;
                if (!cell) {
                    if (activeTooltipCell) {
                        tipBox.style.display = 'none';
                        activeTooltipCell = null;
                    }
                    return;
                }
                activeTooltipCell = cell;
                let htmlContent = '';
                if (cell.hasAttribute('data-tip-html')) {
                    htmlContent = decodeURIComponent(cell.getAttribute('data-tip-html') || '');
                } else {
                    const key = cell.getAttribute('data-tip-key');
                    const isRoll = cell.getAttribute('data-tip-roll') === '1';
                    htmlContent = getCategoryDetailsHtml(key, isRoll);
                }
                if (!htmlContent) {
                    tipBox.style.display = 'none';
                    return;
                }
                tipBox.innerHTML = htmlContent;
                tipBox.style.display = 'block';

                const rect = cell.getBoundingClientRect();
                const tipRect = tipBox.getBoundingClientRect();
                let left = rect.left + (rect.width / 2) - (tipRect.width / 2);
                left = Math.max(10, Math.min(window.innerWidth - tipRect.width - 10, left));
                let top = rect.top - tipRect.height - 8;
                if (top < 10) top = rect.bottom + 8;
                tipBox.style.left = `${Math.round(left)}px`;
                tipBox.style.top = `${Math.round(top)}px`;
            }, true);

            document.addEventListener('scroll', () => {
                const tipBox = document.getElementById('globalFloatingTooltip');
                if (tipBox && tipBox.style.display !== 'none') {
                    tipBox.style.display = 'none';
                    activeTooltipCell = null;
                }
            }, true);
        })();

        const VIVID_PASTEL_PALETTE = [
            { fill: "hsla(12, 90%, 72%, 0.88)", stroke: "hsl(12, 90%, 48%)" },
            { fill: "hsla(205, 90%, 70%, 0.88)", stroke: "hsl(205, 90%, 46%)" },
            { fill: "hsla(145, 75%, 62%, 0.88)", stroke: "hsl(145, 75%, 36%)" },
            { fill: "hsla(275, 80%, 75%, 0.88)", stroke: "hsl(275, 80%, 50%)" },
            { fill: "hsla(45, 95%, 66%, 0.88)", stroke: "hsl(45, 95%, 42%)" },
            { fill: "hsla(340, 85%, 74%, 0.88)", stroke: "hsl(340, 85%, 50%)" },
            { fill: "hsla(175, 75%, 64%, 0.88)", stroke: "hsl(175, 75%, 40%)" },
            { fill: "hsla(25, 90%, 68%, 0.88)", stroke: "hsl(25, 90%, 44%)" },
            { fill: "hsla(220, 85%, 74%, 0.88)", stroke: "hsl(220, 85%, 50%)" },
            { fill: "hsla(85, 75%, 64%, 0.88)", stroke: "hsl(85, 75%, 38%)" },
            { fill: "hsla(300, 75%, 74%, 0.88)", stroke: "hsl(300, 75%, 48%)" },
            { fill: "hsla(190, 85%, 68%, 0.88)", stroke: "hsl(190, 85%, 42%)" },
            { fill: "hsla(355, 85%, 72%, 0.88)", stroke: "hsl(355, 85%, 46%)" },
            { fill: "hsla(120, 65%, 68%, 0.88)", stroke: "hsl(120, 65%, 40%)" },
            { fill: "hsla(250, 75%, 76%, 0.88)", stroke: "hsl(250, 75%, 52%)" },
            { fill: "hsla(35, 95%, 68%, 0.88)", stroke: "hsl(35, 95%, 42%)" },
            { fill: "hsla(160, 75%, 62%, 0.88)", stroke: "hsl(160, 75%, 36%)" },
            { fill: "hsla(325, 80%, 75%, 0.88)", stroke: "hsl(325, 80%, 50%)" },
            { fill: "hsla(200, 80%, 74%, 0.88)", stroke: "hsl(200, 80%, 48%)" },
            { fill: "hsla(65, 80%, 65%, 0.88)", stroke: "hsl(65, 80%, 38%)" },
            { fill: "hsla(15, 85%, 70%, 0.88)", stroke: "hsl(15, 85%, 45%)" },
            { fill: "hsla(260, 70%, 75%, 0.88)", stroke: "hsl(260, 70%, 50%)" },
            { fill: "hsla(130, 70%, 65%, 0.88)", stroke: "hsl(130, 70%, 40%)" },
            { fill: "hsla(240, 35%, 75%, 0.88)", stroke: "hsl(240, 35%, 50%)" }
        ];

        const MIST_PALE_MINT_GREEN = {
            fill: "hsla(162, 55%, 72%, 0.88)",
            stroke: "hsl(162, 45%, 38%)"
        };

        const CATEGORY_EXACT_COLORS = {
            "餐飲飲食": VIVID_PASTEL_PALETTE[0],
            "居住水電": VIVID_PASTEL_PALETTE[1],
            "交通運輸": VIVID_PASTEL_PALETTE[4],
            "娛樂購物": VIVID_PASTEL_PALETTE[3],
            "醫療保健": VIVID_PASTEL_PALETTE[5],
            "固定訂閱": VIVID_PASTEL_PALETTE[6],
            "保險稅捐": VIVID_PASTEL_PALETTE[7],
            "借貸還款": VIVID_PASTEL_PALETTE[12],
            "投資理財": VIVID_PASTEL_PALETTE[2],
            "教育學習": VIVID_PASTEL_PALETTE[8],
            "薪資主動收入": VIVID_PASTEL_PALETTE[9],
            "股利收入": MIST_PALE_MINT_GREEN,
            "綜所稅收入": "#7ea89b",
            "股利投資收益": MIST_PALE_MINT_GREEN,
            "賣股票基金股利": MIST_PALE_MINT_GREEN,
            "其他綜合": VIVID_PASTEL_PALETTE[23],
            "常規收入": VIVID_PASTEL_PALETTE[9],
            "日常/固定支出": VIVID_PASTEL_PALETTE[0],
            "質押調整": VIVID_PASTEL_PALETTE[7],
            "變動支出": VIVID_PASTEL_PALETTE[2],
            "變動收入": MIST_PALE_MINT_GREEN,
            "💳 信用卡": { fill: "hsla(35, 92%, 62%, 0.88)", stroke: "hsl(30, 90%, 38%)" },
            "💳 信用卡（未指定）": { fill: "hsla(35, 92%, 62%, 0.88)", stroke: "hsl(30, 90%, 38%)" },
            "💵 現金": { fill: "hsla(152, 62%, 58%, 0.88)", stroke: "hsl(152, 65%, 32%)" },
            "💵 現金/轉帳": { fill: "hsla(152, 62%, 58%, 0.88)", stroke: "hsl(152, 65%, 32%)" },
            "🏦 轉帳": { fill: "hsla(200, 82%, 60%, 0.88)", stroke: "hsl(200, 82%, 36%)" },
            "🏦 轉帳（未指定）": { fill: "hsla(200, 82%, 60%, 0.88)", stroke: "hsl(200, 82%, 36%)" },
            "🤖 自動預扣支出": { fill: "hsla(210, 45%, 72%, 0.88)", stroke: "hsl(210, 50%, 40%)" }
        };

        function getCategoryColor(name, isBorder = false) {
            const cleanName = String(name || '').replace(/<br\s*[\/]?>/gi, ' ').replace(/\s+/g, ' ').trim();
            if (CATEGORY_EXACT_COLORS[cleanName]) {
                return isBorder ? CATEGORY_EXACT_COLORS[cleanName].stroke : CATEGORY_EXACT_COLORS[cleanName].fill;
            }
            if (cleanName.includes("股利")) {
                return isBorder ? MIST_PALE_MINT_GREEN.stroke : MIST_PALE_MINT_GREEN.fill;
            }
            let hash = 0;
            for (let i = 0; i < cleanName.length; i++) {
                hash = cleanName.charCodeAt(i) + ((hash << 5) - hash);
            }
            const idx = Math.abs(hash) % VIVID_PASTEL_PALETTE.length;
            const item = VIVID_PASTEL_PALETTE[idx];
            return isBorder ? item.stroke : item.fill;
        }

        let groupCollapseState = {
            inc_reg: false, ple_adj: false, exp_daily: false, exp_var: false,
            inc_var: false, cash_mon: false, asset_calc: false, overview: false
        };

        let collapsedYearsMap = {};
        let archivedLedgerYears = {};

        function archiveLedgerYear(yearNum) {
            archivedLedgerYears[yearNum] = true;
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
            showToast(`已將 ${yearNum} 年流水帳收納至上方收納列`, 'info', 1600);
        }

        function unarchiveLedgerYear(yearNum) {
            delete archivedLedgerYears[yearNum];
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
            setTimeout(() => {
                const target = document.querySelector(`.table-container[data-ledger-year="${yearNum}"]`);
                if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 50);
            showToast(`已展開 ${yearNum} 年流水帳`, 'success', 1500);
        }

        function archivePastLedgerYears() {
            if (!calculatedYearsData || calculatedYearsData.length === 0) return;
            const curCalYear = new Date().getFullYear();
            const startIdx = Math.max(0, Math.min(MAX_YEARS - 1, (targetViewYear || 1) - 1));
            const viewRangeVal = Math.max(1, Math.min(MAX_YEARS, parseInt(document.getElementById('viewRange').value) || 10));
            const yearsToDisplay = calculatedYearsData.slice(startIdx, Math.min(MAX_YEARS, startIdx + viewRangeVal));
            let count = 0;
            yearsToDisplay.forEach(yData => {
                if (yData.yearNum < curCalYear && !archivedLedgerYears[yData.yearNum]) {
                    archivedLedgerYears[yData.yearNum] = true;
                    count++;
                }
            });
            if (count === 0) {
                showToast(`目前顯示範圍內沒有 ${curCalYear} 年以前未收納的過往年度`, 'info', 2000);
                return;
            }
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
            showToast(`已一鍵收納 ${count} 個過往年度（${curCalYear} 年以前）`, 'success', 1800);
        }

        function archiveAllDisplayedLedgerYears() {
            if (!calculatedYearsData || calculatedYearsData.length === 0) return;
            const startIdx = Math.max(0, Math.min(MAX_YEARS - 1, (targetViewYear || 1) - 1));
            const viewRangeVal = Math.max(1, Math.min(MAX_YEARS, parseInt(document.getElementById('viewRange').value) || 10));
            const yearsToDisplay = calculatedYearsData.slice(startIdx, Math.min(MAX_YEARS, startIdx + viewRangeVal));
            yearsToDisplay.forEach(yData => { archivedLedgerYears[yData.yearNum] = true; });
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
            showToast(`已收納目前顯示的 ${yearsToDisplay.length} 個年度`, 'info', 1600);
        }

        function unarchiveAllLedgerYears() {
            if (Object.keys(archivedLedgerYears).length === 0) return;
            archivedLedgerYears = {};
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
            showToast('已展開全部已收納年度', 'success', 1600);
        }

        function renderYearArchiveTray(yearsToDisplay) {
            const tray = document.getElementById('yearArchiveTray');
            if (!tray) return;
            const showTray = (currentViewMode === 'flow' || currentViewMode === 'all' || currentViewMode === 'risk');
            if (!showTray || !Array.isArray(yearsToDisplay) || yearsToDisplay.length === 0) {
                tray.classList.remove('visible');
                tray.innerHTML = '';
                return;
            }
            tray.classList.add('visible');
            const archivedList = yearsToDisplay.filter(yData => !!archivedLedgerYears[yData.yearNum]);
            const totalArchivedAll = Object.keys(archivedLedgerYears).length;
            const curCalYear = new Date().getFullYear();
            const hasPastUnarchived = yearsToDisplay.some(yData => yData.yearNum < curCalYear && !archivedLedgerYears[yData.yearNum]);
            const allDisplayedArchived = archivedList.length === yearsToDisplay.length;

            const chipsHtml = archivedList.length > 0
                ? archivedList.map(yData => `
                    <button type="button" class="archive-year-chip" onclick="unarchiveLedgerYear(${yData.yearNum})" title="點擊展開 ${yData.yearNum} 年（第 ${yData.yearIndex} 年度）流水帳">
                        <span>${yData.yearNum} 年</span>
                        <span class="chip-restore">展開 ▾</span>
                    </button>
                  `).join('')
                : '<span class="year-archive-empty-hint">尚無已收納年度（可點各年度標題列「📦 收納」或右側快捷鍵）</span>';

            tray.innerHTML = `
                <div class="year-archive-left">
                    <span class="year-archive-title">📦 年度收納列</span>
                    <span class="year-archive-count">已收納 ${archivedList.length} / ${yearsToDisplay.length} 年</span>
                    <div class="year-archive-chips">${chipsHtml}</div>
                </div>
                <div class="year-archive-actions">
                    <button type="button" class="btn-archive-action" onclick="archivePastLedgerYears()" ${hasPastUnarchived ? '' : 'disabled'} title="將 ${curCalYear} 年以前的過往年度一次收納">📦 收納過往年度</button>
                    <button type="button" class="btn-archive-action" onclick="archiveAllDisplayedLedgerYears()" ${allDisplayedArchived ? 'disabled' : ''} title="收納目前顯示的所有年度">📦 全部收納</button>
                    <button type="button" class="btn-archive-action" onclick="unarchiveAllLedgerYears()" ${totalArchivedAll > 0 ? '' : 'disabled'} title="展開所有已收納年度">📂 全部展開</button>
                </div>
            `;
        }

        function toggleYearCollapse(yearNum) {
            collapsedYearsMap[yearNum] = !collapsedYearsMap[yearNum];
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function expandCollapsedRange(startYear, endYear) {
            for (let y = startYear; y <= endYear; y++) {
                delete collapsedYearsMap[y];
            }
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function expandAllMultiYears() {
            collapsedYearsMap = {};
            archivedLedgerYears = {};
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function collapseMultiYearsKeepRecent(keepCount = 3) {
            const years = (window.__sys04MultiPnlYears || []).map(y => y.yearNum);
            if (years.length <= keepCount) {
                expandAllMultiYears();
                return;
            }
            collapsedYearsMap = {};
            const cutoffIdx = Math.max(0, years.length - keepCount);
            for (let i = 0; i < cutoffIdx; i++) {
                collapsedYearsMap[years[i]] = true;
            }
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function collapseMultiYearsKeepFirstLast() {
            const years = (window.__sys04MultiPnlYears || []).map(y => y.yearNum);
            if (years.length <= 2) {
                expandAllMultiYears();
                return;
            }
            collapsedYearsMap = {};
            for (let i = 1; i < years.length - 1; i++) {
                collapsedYearsMap[years[i]] = true;
            }
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function drillDownMultiYearToSinglePnL(yr) {
            pnlCollapsedYears.delete(yr);
            switchView('pnl');
            setTimeout(() => {
                jumpToPnLYearCard(yr);
            }, 80);
        }

        let multiPnlSectionMode = (function() {
            try { return localStorage.getItem('sys04_multi_pnl_section_mode') || 'all'; } catch (e) { return 'all'; }
        })();

        function multiPnlModeShowsCharts(mode) {
            const m = mode || multiPnlSectionMode || 'all';
            return m === 'all' || m === 'charts_only';
        }

        function setMultiPnLSectionMode(mode) {
            multiPnlSectionMode = mode || 'all';
            try { localStorage.setItem('sys04_multi_pnl_section_mode', multiPnlSectionMode); } catch (e) {}
            const wrap = document.getElementById('multiPnlBodyWrap');
            if (wrap) wrap.className = `pnl-mode-${multiPnlSectionMode}`;
            document.querySelectorAll('#multiPnlControlBar .pnl-mode-pill').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.mode === multiPnlSectionMode);
            });
            if (multiPnlModeShowsCharts(multiPnlSectionMode) && window.__sys04MultiPnlYears) {
                initMultiPnLChart(window.__sys04MultiPnlYears);
                requestAnimationFrame(() => {
                    [multiPnLChartInstance, multiPnLInvestChartInstance, multiPnLBalanceChartInstance].forEach(inst => {
                        if (inst && typeof inst.resize === 'function') {
                            try { inst.resize(); } catch (e) {}
                        }
                    });
                });
            }
        }

        function toggleGroupCollapse(grpKey) {
            groupCollapseState[grpKey] = !groupCollapseState[grpKey];
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function toggleAllGroups(collapseAll) {
            for (let key in groupCollapseState) {
                groupCollapseState[key] = collapseAll;
            }
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function validateAndRenderViewRange() {
            const input = document.getElementById('viewRange');
            let val = parseInt(input.value);
            if (isNaN(val) || val < 1) val = 1;
            if (val > MAX_YEARS) val = MAX_YEARS;
            input.value = val;
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        let cellClipboard = null;
        let historyStack = [];
        let redoStack = [];
        let closedMonths = {};

        let trendChartInstance = null;
        let pnlChartsInstances = {};
        let multiPnLChartInstance = null;
        let multiPnLInvestChartInstance = null;
        let multiPnLBalanceChartInstance = null;
        let catPieChartInstance = null;
        let catBarChartInstance = null;
        let incPieChartInstance = null;
        let incBarChartInstance = null;

        let tripleChartsMap = {};

        function escapeHtml(str) {
            if (!str) return '';
            return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
        }

        function escapeJsAttr(str) {
            if (!str) return '';
            return String(str)
                .replace(/\\/g, '\\\\')
                .replace(/'/g, "\\'")
                .replace(/"/g, '&quot;')
                .replace(/\r/g, '')
                .replace(/\n/g, ' ')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;');
        }

        const CATEGORIES = [
            { id: "inc_main", name: "薪資主動收入", isExpense: false, groupName: "常規收入" },
            { id: "inc_interest", name: "儲蓄利息<br>回饋/退稅", isExpense: false, groupName: "常規收入" },
            { id: "inc_custom1", name: "自訂收入1", isCustomIncome: true, isExpense: false, groupName: "常規收入" },
            { id: "exp_fixed_monthly", name: "固定支出<br>月費", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
            { id: "exp_fixed_insurance", name: "固定支出<br>保險", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
            { id: "exp_fixed_loan", name: "固定支出<br>借貸", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
            { id: "exp_cc", name: "信用卡日常", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
            { id: "exp_cash", name: "提款轉帳現金", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
            { id: "exp_other", name: "其他支出", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
            { id: "exp_backup1", name: "預扣支出", isBackup: true, backupIdx: 1, isExpense: true, isDaily: true, groupName: "日常/固定支出" },
            { id: "exp_backup2", name: "備用欄2", isBackup: true, backupIdx: 2, isExpense: true, isDaily: true, groupName: "日常/固定支出" },
            { id: "ple_interest", name: "質押利息還款", isExpense: true, groupName: "質押調整" },
            { id: "ple_borrow", name: "質押本金借出<br>(現金流入)", isExpense: false, groupName: "質押調整" },
            { id: "ple_repay", name: "質押本金還款<br>(現金流出)", isExpense: true, groupName: "質押調整" },
            { id: "inv_stock", name: "投資股票基金", isExpense: true, groupName: "變動支出" },
            { id: "inv_other", name: "其他投資", isExpense: true, groupName: "變動支出" },
            { id: "inc_div", name: "賣股票基金股利", isExpense: false, groupName: "變動收入" },
            { id: "inc_other", name: "其他收入", isExpense: false, groupName: "變動收入" },
            { id: "adj_diff", name: "帳差調整 (15號後)<br>(可正可負)", isExpense: false, allowNegative: true, groupName: "月結算" }
        ];

        function supportsPaymentMethod(catObj) {
            return !!(catObj && !catObj.allowNegative);
        }

        function getActiveDetailCategoryObj() {
            if (currentActiveKey && currentActiveKey.startsWith('CAL_DAY_')) {
                const idx = parseInt(document.getElementById('inputSystemCat')?.value, 10);
                return CATEGORIES[idx] || null;
            }
            const m = currentActiveKey ? currentActiveKey.match(/_Cat(\d+)$/) : null;
            return m ? (CATEGORIES[parseInt(m[1], 10)] || null) : null;
        }

        function resolvePaymentMethod(item, catIdx) {
            if (item && (item.paymentMethod === 'credit' || item.paymentMethod === 'cash' || item.paymentMethod === 'transfer')) {
                return item.paymentMethod;
            }
            return Number(catIdx) === 6 ? 'credit' : 'cash';
        }

        function findCreditCardById(cardId) {
            if (!cardId) return null;
            return (creditCards || []).find(c => c.id === cardId) || null;
        }

        function findTransferBankById(bankId) {
            if (!bankId) return null;
            return (transferBanks || []).find(b => b.id === bankId) || null;
        }

        function findCashAccountById(cashId) {
            if (!cashId) return null;
            return (cashAccounts || []).find(c => c.id === cashId) || null;
        }

        function resolvePaymentInfo(item, catIdx) {
            const pm = resolvePaymentMethod(item, catIdx);
            if (pm === 'cash') {
                const cashObj = item && item.bankId ? findCashAccountById(item.bankId) : null;
                const resolvedCashName = (cashObj && cashObj.name) || (item && item.bankName ? String(item.bankName).trim() : '');
                if (resolvedCashName) {
                    return {
                        pm: 'cash',
                        cardId: null,
                        cardName: null,
                        bankId: cashObj ? cashObj.id : (item.bankId || null),
                        bankName: resolvedCashName,
                        label: `💵 ${resolvedCashName}`,
                        shortLabel: `💵 ${resolvedCashName}`,
                        plainText: `現金 - ${resolvedCashName}`
                    };
                }
                return { pm: 'cash', cardId: null, cardName: null, bankId: null, bankName: null, label: '💵 現金', shortLabel: '💵 現金', plainText: '現金' };
            }
            if (pm === 'transfer') {
                const bankObj = item && item.bankId ? findTransferBankById(item.bankId) : null;
                const resolvedBankName = (bankObj && bankObj.name) || (item && item.bankName ? String(item.bankName).trim() : '');
                if (resolvedBankName) {
                    return {
                        pm: 'transfer',
                        cardId: null,
                        cardName: null,
                        bankId: bankObj ? bankObj.id : (item.bankId || null),
                        bankName: resolvedBankName,
                        label: `🏦 ${resolvedBankName}`,
                        shortLabel: `🏦 ${resolvedBankName}`,
                        plainText: `轉帳 - ${resolvedBankName}`
                    };
                }
                return { pm: 'transfer', cardId: null, cardName: null, bankId: null, bankName: null, label: '🏦 轉帳（未指定）', shortLabel: '🏦 轉帳', plainText: '轉帳' };
            }
            const cardObj = item && item.cardId ? findCreditCardById(item.cardId) : null;
            const resolvedName = (cardObj && cardObj.name) || (item && item.cardName ? String(item.cardName).trim() : '');
            if (resolvedName) {
                return {
                    pm: 'credit',
                    cardId: cardObj ? cardObj.id : (item.cardId || null),
                    cardName: resolvedName,
                    bankId: null,
                    bankName: null,
                    label: `💳 ${resolvedName}`,
                    shortLabel: `💳 ${resolvedName}`,
                    plainText: `信用卡 - ${resolvedName}`
                };
            }
            return { pm: 'credit', cardId: null, cardName: null, bankId: null, bankName: null, label: '💳 信用卡（未指定）', shortLabel: '💳 信用卡', plainText: '信用卡' };
        }

        function renderPaymentBadgeHtml(payInfo) {
            if (!payInfo) return '<span class="pay-badge-cash">💵 現金</span>';
            if (payInfo.pm === 'credit') {
                return `<span class="pay-badge-credit">${escapeHtml(payInfo.shortLabel || '💳 信用卡')}</span>`;
            }
            if (payInfo.pm === 'transfer') {
                return `<span class="pay-badge-transfer">${escapeHtml(payInfo.shortLabel || '🏦 轉帳')}</span>`;
            }
            return `<span class="pay-badge-cash">${escapeHtml(payInfo.shortLabel || '💵 現金')}</span>`;
        }

        function getPaymentMethodDisplayLabel(pm) {
            if (pm === 'credit') return '💳 信用卡（未指定）';
            if (pm === 'transfer') return '🏦 轉帳（未指定）';
            return '💵 現金';
        }

        function computeCreditBillingMonth(dateStr, cardId) {
            const card = findCreditCardById(cardId);
            if (!card || !dateStr || dateStr.length < 10) return null;
            const parts = dateStr.slice(0, 10).split('-');
            const y = parseInt(parts[0], 10);
            const m = parseInt(parts[1], 10);
            const d = parseInt(parts[2], 10);
            if (isNaN(y) || isNaN(m) || isNaN(d)) return null;
            const maxDay = new Date(y, m, 0).getDate();
            const closingDay = Math.min(Math.max(1, parseInt(card.closingDay, 10) || 12), maxDay);
            const offset = parseInt(card.billingOffset, 10) || 0;
            const monthShift = (d > closingDay ? 1 : 0) + offset;
            const target = new Date(y, (m - 1) + monthShift, 1);
            return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}`;
        }

        function parsePaymentSelectValue(val) {
            if (!val || val === 'cash') return { paymentMethod: 'cash', cardId: null, cardName: null, bankId: null, bankName: null };
            if (val.startsWith('cash:')) {
                const cid = val.slice(5);
                const cObj = findCashAccountById(cid);
                return { paymentMethod: 'cash', cardId: null, cardName: null, bankId: cid, bankName: cObj ? cObj.name : null };
            }
            if (val === 'transfer') return { paymentMethod: 'transfer', cardId: null, cardName: null, bankId: null, bankName: null };
            if (val.startsWith('bank:')) {
                const bid = val.slice(5);
                const bank = findTransferBankById(bid);
                return { paymentMethod: 'transfer', cardId: null, cardName: null, bankId: bid, bankName: bank ? bank.name : null };
            }
            if (val === 'credit') return { paymentMethod: 'credit', cardId: null, cardName: null, bankId: null, bankName: null };
            if (val.startsWith('card:')) {
                const cid = val.slice(5);
                const card = findCreditCardById(cid);
                return { paymentMethod: 'credit', cardId: cid, cardName: card ? card.name : null, bankId: null, bankName: null };
            }
            return { paymentMethod: 'cash', cardId: null, cardName: null, bankId: null, bankName: null };
        }

        function getPaymentSelectValueForItem(item, catIdx) {
            const info = resolvePaymentInfo(item, catIdx);
            if (info.pm === 'transfer') {
                if (info.bankId && findTransferBankById(info.bankId)) return `bank:${info.bankId}`;
                return 'transfer';
            }
            if (info.pm === 'credit') {
                if (info.cardId && findCreditCardById(info.cardId)) return `card:${info.cardId}`;
                return 'credit';
            }
            if (info.bankId && findCashAccountById(info.bankId)) return `cash:${info.bankId}`;
            return 'cash';
        }

        function buildPaymentSelectHtmlOptions() {
            let opts = '<option value="cash">💵 現金（未指定）</option>';
            (cashAccounts || []).forEach(c => {
                opts += `<option value="cash:${escapeHtml(c.id)}">💵 ${escapeHtml(c.name)}</option>`;
            });
            opts += '<option value="transfer">🏦 轉帳（未指定）</option>';
            (transferBanks || []).forEach(b => {
                opts += `<option value="bank:${escapeHtml(b.id)}">🏦 ${escapeHtml(b.name)}</option>`;
            });
            opts += '<option value="credit">💳 信用卡（未指定）</option>';
            (creditCards || []).forEach(c => {
                const offTxt = Number(c.billingOffset) === 1 ? '+1月' : '當月';
                opts += `<option value="card:${escapeHtml(c.id)}">💳 ${escapeHtml(c.name)} (${c.closingDay}日結/${offTxt})</option>`;
            });
            return opts;
        }

        function updatePaymentSelectOptions() {
            ['inputPaymentMethod', 'quickPaymentMethod'].forEach(elId => {
                const sel = document.getElementById(elId);
                if (!sel) return;
                const prev = sel.value;
                sel.innerHTML = buildPaymentSelectHtmlOptions();
                if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
            });
            updateSearchPayFilterOptions();
        }

        function updateSearchPayFilterOptions() {
            const sel = document.getElementById('searchPayFilter');
            if (!sel) return;
            const prev = sel.value;
            let opts = `
                <option value="all">全部支付方式</option>
                <option value="credit">💳 全部信用卡</option>
                <option value="credit_unassigned">💳 信用卡（未指定）</option>
            `;
            (creditCards || []).forEach(c => {
                opts += `<option value="card:${escapeHtml(c.id)}">💳 ${escapeHtml(c.name)}</option>`;
            });
            opts += `
                <option value="cash_and_transfer">💵 現金＋轉帳</option>
                <option value="cash">💵 全部現金</option>
                <option value="cash_unassigned">💵 現金（未指定）</option>
            `;
            (cashAccounts || []).forEach(c => {
                opts += `<option value="cash:${escapeHtml(c.id)}">💵 ${escapeHtml(c.name)}</option>`;
            });
            opts += `
                <option value="transfer">🏦 全部轉帳</option>
                <option value="transfer_unassigned">🏦 轉帳（未指定）</option>
            `;
            (transferBanks || []).forEach(b => {
                opts += `<option value="bank:${escapeHtml(b.id)}">🏦 ${escapeHtml(b.name)}</option>`;
            });
            sel.innerHTML = opts;
            if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
        }

        function autoUpdateBillingMonthForModal(mode) {
            const dateEl = document.getElementById(mode === 'quick' ? 'quickDate' : 'inputDate');
            const pmEl = document.getElementById(mode === 'quick' ? 'quickPaymentMethod' : 'inputPaymentMethod');
            const bmEl = document.getElementById(mode === 'quick' ? 'quickBillingMonth' : 'inputBillingMonth');
            if (!dateEl || !pmEl || !bmEl) return;
            const dateVal = dateEl.value;
            const pmVal = pmEl.value || 'cash';
            const catObj = mode === 'quick'
                ? (CATEGORIES[parseInt(document.getElementById('quickSystemCat')?.value, 10)] || null)
                : getActiveDetailCategoryObj();
            const isExp = !!(catObj && catObj.isExpense);
            if (isExp && pmVal.startsWith('card:')) {
                const calcYm = computeCreditBillingMonth(dateVal, pmVal.slice(5));
                if (calcYm) {
                    if (![...bmEl.options].some(o => o.value === calcYm)) {
                        const opt = document.createElement('option');
                        opt.value = calcYm;
                        opt.innerText = `${calcYm.replace('-', '/')} 帳期`;
                        bmEl.appendChild(opt);
                    }
                    bmEl.value = calcYm;
                }
            } else if (dateVal && dateVal.length >= 7 && (mode === 'quick' || !isExp)) {
                const sameYm = dateVal.slice(0, 7);
                if (![...bmEl.options].some(o => o.value === sameYm)) {
                    const opt = document.createElement('option');
                    opt.value = sameYm;
                    opt.innerText = `${sameYm.replace('-', '/')} 帳期`;
                    bmEl.appendChild(opt);
                }
                bmEl.value = sameYm;
            }
            if (mode === 'quick') updateQuickInstallmentPreview();
            else if (mode === 'detail') syncDetailInstallmentVisibility();
        }

        /* 💳 多張信用卡與轉帳銀行管理 Modal 邏輯 */
        let activeCardManagerTab = 'credit';

        function switchCardManagerTab(tabName) {
            activeCardManagerTab = (tabName === 'bank' || tabName === 'cash') ? tabName : 'credit';
            const creditPanel = document.getElementById('cardMgrTabCredit');
            const bankPanel = document.getElementById('cardMgrTabBank');
            const cashPanel = document.getElementById('cardMgrTabCash');
            const btnCredit = document.getElementById('tabBtnCardMgrCredit');
            const btnBank = document.getElementById('tabBtnCardMgrBank');
            const btnCash = document.getElementById('tabBtnCardMgrCash');
            if (creditPanel) creditPanel.style.display = activeCardManagerTab === 'credit' ? 'flex' : 'none';
            if (bankPanel) bankPanel.style.display = activeCardManagerTab === 'bank' ? 'flex' : 'none';
            if (cashPanel) cashPanel.style.display = activeCardManagerTab === 'cash' ? 'flex' : 'none';
            if (btnCredit) btnCredit.classList.toggle('active', activeCardManagerTab === 'credit');
            if (btnBank) btnBank.classList.toggle('active', activeCardManagerTab === 'bank');
            if (btnCash) btnCash.classList.toggle('active', activeCardManagerTab === 'cash');
            if (activeCardManagerTab === 'bank') {
                renderBankManagerList();
                const bInp = document.getElementById('newBankNameInput');
                if (bInp) setTimeout(() => bInp.focus(), 50);
            } else if (activeCardManagerTab === 'cash') {
                renderCashManagerList();
                const cashInp = document.getElementById('newCashAccountInput');
                if (cashInp) setTimeout(() => cashInp.focus(), 50);
            } else {
                renderCardManagerList();
                const cInp = document.getElementById('newCardNameInput');
                if (cInp) setTimeout(() => cInp.focus(), 50);
            }
        }

        function openCardManagerModal(initialTab = null) {
            renderCardManagerList();
            renderBankManagerList();
            renderCashManagerList();
            const cInp = document.getElementById('newCardNameInput');
            const bInp = document.getElementById('newBankNameInput');
            const cashInp = document.getElementById('newCashAccountInput');
            if (cInp) cInp.value = '';
            if (bInp) bInp.value = '';
            if (cashInp) cashInp.value = '';
            if (initialTab === 'bank' || initialTab === 'credit' || initialTab === 'cash') {
                activeCardManagerTab = initialTab;
            }
            document.getElementById('cardManagerModal').style.display = 'flex';
            switchCardManagerTab(activeCardManagerTab);
        }

        function renderCashManagerList() {
            const listDiv = document.getElementById('cashManagerList');
            if (!listDiv) return;
            if (!cashAccounts || cashAccounts.length === 0) {
                listDiv.innerHTML = '<div style="padding:18px; text-align:center; color:var(--sage-muted); font-size:12.5px;">尚未建立現金來源，請於上方輸入名稱新增（例如：永豐、台新、皮夾零用金）</div>';
                return;
            }
            listDiv.innerHTML = '';
            cashAccounts.forEach((acc, idx) => {
                const cColor = getCategoryColor(`💵 ${acc.name}`, false);
                const row = document.createElement('div');
                row.className = 'cat-mgr-row';
                row.innerHTML = `
                    <div style="display:flex; align-items:center; gap:6px; flex:1; min-width:0; flex-wrap:wrap;">
                        <span class="cat-color-badge" style="background-color:${cColor};"></span>
                        <input type="text" id="cashEditName_${idx}" value="${escapeHtml(acc.name)}" style="flex:1; min-width:140px; padding:4px 7px; border:1px solid var(--border-soft); border-radius:4px; font-size:12.5px; font-weight:700;">
                    </div>
                    <div style="display:flex; gap:5px; flex-shrink:0;">
                        <button type="button" class="btn-sub" onclick="updateCashAccount(${idx})" title="儲存名稱並同步 99 年歷史現金明細"><i class="fa-solid fa-check"></i> 改名同步</button>
                        <button type="button" class="btn-sub" style="color:#b8334a;" onclick="deleteCashAccount(${idx})" title="刪除現金來源"><i class="fa-solid fa-trash-can"></i></button>
                    </div>
                `;
                listDiv.appendChild(row);
            });
        }

        function addNewCashAccount() {
            const nameEl = document.getElementById('newCashAccountInput');
            const name = (nameEl.value || '').trim();
            if (!name) { showToast('請輸入現金來源或銀行名稱！', 'error'); return; }
            if (cashAccounts.some(c => c.name === name)) { showToast(`現金來源「${name}」已存在！`, 'error'); return; }
            pushHistory();
            const newAcc = { id: 'cash_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), name };
            cashAccounts.push(newAcc);
            nameEl.value = '';
            updatePaymentSelectOptions();
            const pmDetail = document.getElementById('inputPaymentMethod');
            if (pmDetail && document.getElementById('detailModal').style.display === 'flex' && pmDetail.style.display !== 'none') {
                pmDetail.value = `cash:${newAcc.id}`;
                autoUpdateBillingMonthForModal('detail');
            }
            const pmQuick = document.getElementById('quickPaymentMethod');
            if (pmQuick && document.getElementById('quickAddModal').style.display === 'flex') {
                pmQuick.value = `cash:${newAcc.id}`;
                autoUpdateBillingMonthForModal('quick');
            }
            renderCashManagerList();
            scheduleSaveToLocalStorage(true);
            showToast(`已新增現金來源：${name}`, 'success');
        }

        function updateCashAccount(idx) {
            const acc = cashAccounts[idx];
            if (!acc) return;
            const newName = (document.getElementById(`cashEditName_${idx}`)?.value || '').trim();
            if (!newName) { showToast('現金來源名稱不得為空！', 'error'); return; }
            if (cashAccounts.some((c, i) => i !== idx && c.name === newName)) {
                showToast(`現金來源「${newName}」已存在！`, 'error');
                return;
            }
            pushHistory();
            const oldName = acc.name;
            acc.name = newName;
            let synced = 0;
            if (oldName !== newName) {
                Object.values(detailsData || {}).forEach(list => {
                    if (!Array.isArray(list)) return;
                    list.forEach(it => {
                        if (it && it.bankId === acc.id) {
                            it.bankName = newName;
                            synced++;
                        }
                    });
                });
            }
            updatePaymentSelectOptions();
            renderCashManagerList();
            calculateAndRender();
            scheduleSaveToLocalStorage(true);
            showToast(`已更新現金來源「${newName}」${synced > 0 ? `（同步 ${synced} 筆歷史紀錄）` : ''}`, 'success');
        }

        async function deleteCashAccount(idx) {
            const acc = cashAccounts[idx];
            if (!acc) return;
            const ok = await showCustomConfirm(`確定要刪除現金來源「${acc.name}」嗎？
（已記帳的歷史明細會保留「${acc.name}」名稱紀錄不遺失，僅從下拉選單移除）`, '刪除現金來源');
            if (!ok) return;
            pushHistory();
            cashAccounts.splice(idx, 1);
            updatePaymentSelectOptions();
            renderCashManagerList();
            scheduleSaveToLocalStorage(true);
            showToast(`已刪除現金來源：${acc.name}`, 'info');
        }

        function closeCardManagerModal() {
            document.getElementById('cardManagerModal').style.display = 'none';
        }

        function renderBankManagerList() {
            const listDiv = document.getElementById('bankManagerList');
            if (!listDiv) return;
            if (!transferBanks || transferBanks.length === 0) {
                listDiv.innerHTML = '<div style="padding:18px; text-align:center; color:var(--sage-muted); font-size:12.5px;">尚未建立轉帳銀行／帳戶，請於上方輸入名稱新增（例如：永豐、台新、街口）</div>';
                return;
            }
            listDiv.innerHTML = '';
            transferBanks.forEach((bank, idx) => {
                const bColor = getCategoryColor(`🏦 ${bank.name}`, false);
                const row = document.createElement('div');
                row.className = 'cat-mgr-row';
                row.innerHTML = `
                    <div style="display:flex; align-items:center; gap:6px; flex:1; min-width:0; flex-wrap:wrap;">
                        <span class="cat-color-badge" style="background-color:${bColor};"></span>
                        <input type="text" id="bankEditName_${idx}" value="${escapeHtml(bank.name)}" style="flex:1; min-width:140px; padding:4px 7px; border:1px solid var(--border-soft); border-radius:4px; font-size:12.5px; font-weight:700;">
                    </div>
                    <div style="display:flex; gap:5px; flex-shrink:0;">
                        <button type="button" class="btn-sub" onclick="updateTransferBank(${idx})" title="儲存名稱並同步 99 年歷史轉帳明細"><i class="fa-solid fa-check"></i> 改名同步</button>
                        <button type="button" class="btn-sub" style="color:#b8334a;" onclick="deleteTransferBank(${idx})" title="刪除銀行/帳戶"><i class="fa-solid fa-trash-can"></i></button>
                    </div>
                `;
                listDiv.appendChild(row);
            });
        }

        function addNewTransferBank() {
            const nameEl = document.getElementById('newBankNameInput');
            const name = (nameEl.value || '').trim();
            if (!name) { showToast('請輸入轉帳銀行或帳戶名稱！', 'error'); return; }
            if (transferBanks.some(b => b.name === name)) { showToast(`轉帳銀行「${name}」已存在！`, 'error'); return; }
            pushHistory();
            const newBank = { id: 'bank_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), name };
            transferBanks.push(newBank);
            nameEl.value = '';
            updatePaymentSelectOptions();
            const pmDetail = document.getElementById('inputPaymentMethod');
            if (pmDetail && document.getElementById('detailModal').style.display === 'flex' && pmDetail.style.display !== 'none') {
                pmDetail.value = `bank:${newBank.id}`;
                autoUpdateBillingMonthForModal('detail');
            }
            const pmQuick = document.getElementById('quickPaymentMethod');
            if (pmQuick && document.getElementById('quickAddModal').style.display === 'flex') {
                pmQuick.value = `bank:${newBank.id}`;
                autoUpdateBillingMonthForModal('quick');
            }
            renderBankManagerList();
            scheduleSaveToLocalStorage(true);
            showToast(`已新增轉帳銀行：${name}`, 'success');
        }

        function updateTransferBank(idx) {
            const bank = transferBanks[idx];
            if (!bank) return;
            const newName = (document.getElementById(`bankEditName_${idx}`)?.value || '').trim();
            if (!newName) { showToast('銀行或帳戶名稱不得為空！', 'error'); return; }
            if (transferBanks.some((b, i) => i !== idx && b.name === newName)) {
                showToast(`轉帳銀行「${newName}」已存在！`, 'error');
                return;
            }
            pushHistory();
            const oldName = bank.name;
            bank.name = newName;
            let synced = 0;
            if (oldName !== newName) {
                Object.values(detailsData || {}).forEach(list => {
                    if (!Array.isArray(list)) return;
                    list.forEach(it => {
                        if (it && it.bankId === bank.id) {
                            it.bankName = newName;
                            synced++;
                        }
                    });
                });
            }
            updatePaymentSelectOptions();
            renderBankManagerList();
            calculateAndRender();
            scheduleSaveToLocalStorage(true);
            showToast(`已更新轉帳銀行「${newName}」${synced > 0 ? `（同步 ${synced} 筆歷史紀錄）` : ''}`, 'success');
        }

        async function deleteTransferBank(idx) {
            const bank = transferBanks[idx];
            if (!bank) return;
            const ok = await showCustomConfirm(`確定要刪除轉帳銀行「${bank.name}」嗎？
（已記帳的歷史明細會保留「${bank.name}」名稱紀錄不遺失，僅從下拉選單移除）`, '刪除轉帳銀行');
            if (!ok) return;
            pushHistory();
            transferBanks.splice(idx, 1);
            updatePaymentSelectOptions();
            renderBankManagerList();
            scheduleSaveToLocalStorage(true);
            showToast(`已刪除轉帳銀行：${bank.name}`, 'info');
        }

        function renderCardManagerList() {
            const listDiv = document.getElementById('cardManagerList');
            if (!listDiv) return;
            if (!creditCards || creditCards.length === 0) {
                listDiv.innerHTML = '<div style="padding:18px; text-align:center; color:var(--sage-muted); font-size:12.5px;">尚未建立自訂信用卡，請於上方輸入卡片名稱與結帳日新增（例如：台新 12日結帳）</div>';
                return;
            }
            listDiv.innerHTML = '';
            creditCards.forEach((card, idx) => {
                const cColor = getCategoryColor(`💳 ${card.name}`, false);
                const row = document.createElement('div');
                row.className = 'cat-mgr-row';
                row.innerHTML = `
                    <div style="display:flex; align-items:center; gap:6px; flex:1; min-width:0; flex-wrap:wrap;">
                        <span class="cat-color-badge" style="background-color:${cColor};"></span>
                        <input type="text" id="cardEditName_${idx}" value="${escapeHtml(card.name)}" style="flex:1; min-width:110px; padding:4px 7px; border:1px solid var(--border-soft); border-radius:4px; font-size:12.5px; font-weight:700;">
                        <span style="font-size:11.5px; color:var(--sage-muted);">結帳日</span>
                        <input type="number" id="cardEditDay_${idx}" min="1" max="31" value="${card.closingDay || 12}" style="width:54px; padding:4px; border:1px solid var(--border-soft); border-radius:4px; text-align:center; font-weight:700;">
                        <select id="cardEditOffset_${idx}" style="padding:4px 6px; border:1px solid var(--border-soft); border-radius:4px; font-size:12px;">
                            <option value="0" ${Number(card.billingOffset) !== 1 ? 'selected' : ''}>當月入帳 (+0月)</option>
                            <option value="1" ${Number(card.billingOffset) === 1 ? 'selected' : ''}>次月入帳 (+1月)</option>
                        </select>
                    </div>
                    <div style="display:flex; gap:5px; flex-shrink:0;">
                        <button type="button" class="btn-sub" onclick="updateCreditCard(${idx})" title="儲存設定並同步歷史帳目卡名"><i class="fa-solid fa-check"></i> 儲存同步</button>
                        <button type="button" class="btn-sub" style="color:#b8334a;" onclick="deleteCreditCard(${idx})" title="刪除卡片"><i class="fa-solid fa-trash-can"></i></button>
                    </div>
                `;
                listDiv.appendChild(row);
            });
        }

        function addNewCreditCard() {
            const nameEl = document.getElementById('newCardNameInput');
            const dayEl = document.getElementById('newCardClosingDay');
            const offEl = document.getElementById('newCardOffset');
            const name = (nameEl.value || '').trim();
            const closingDay = Math.min(31, Math.max(1, parseInt(dayEl.value, 10) || 12));
            const billingOffset = parseInt(offEl.value, 10) === 1 ? 1 : 0;
            if (!name) { showToast('請輸入信用卡名稱！', 'error'); return; }
            if (creditCards.some(c => c.name === name)) { showToast(`信用卡「${name}」已存在！`, 'error'); return; }
            pushHistory();
            const newCard = { id: 'card_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), name, closingDay, billingOffset };
            creditCards.push(newCard);
            nameEl.value = '';
            updatePaymentSelectOptions();
            const pmDetail = document.getElementById('inputPaymentMethod');
            if (pmDetail && document.getElementById('detailModal').style.display === 'flex' && pmDetail.style.display !== 'none') {
                pmDetail.value = `card:${newCard.id}`;
                autoUpdateBillingMonthForModal('detail');
            }
            const pmQuick = document.getElementById('quickPaymentMethod');
            if (pmQuick && document.getElementById('quickAddModal').style.display === 'flex') {
                pmQuick.value = `card:${newCard.id}`;
                autoUpdateBillingMonthForModal('quick');
            }
            renderCardManagerList();
            scheduleSaveToLocalStorage(true);
            showToast(`已新增信用卡：${name}（每月 ${closingDay} 日結帳）`, 'success');
        }

        function updateCreditCard(idx) {
            const card = creditCards[idx];
            if (!card) return;
            const newName = (document.getElementById(`cardEditName_${idx}`)?.value || '').trim();
            const newDay = Math.min(31, Math.max(1, parseInt(document.getElementById(`cardEditDay_${idx}`)?.value, 10) || 12));
            const newOff = parseInt(document.getElementById(`cardEditOffset_${idx}`)?.value, 10) === 1 ? 1 : 0;
            if (!newName) { showToast('卡片名稱不得為空！', 'error'); return; }
            if (creditCards.some((c, i) => i !== idx && c.name === newName)) {
                showToast(`信用卡「${newName}」已存在！`, 'error');
                return;
            }
            pushHistory();
            const oldName = card.name;
            card.name = newName;
            card.closingDay = newDay;
            card.billingOffset = newOff;

            let synced = 0;
            if (oldName !== newName) {
                Object.values(detailsData || {}).forEach(list => {
                    if (!Array.isArray(list)) return;
                    list.forEach(it => {
                        if (it && it.cardId === card.id) {
                            it.cardName = newName;
                            synced++;
                        }
                    });
                });
            }
            updatePaymentSelectOptions();
            renderCardManagerList();
            calculateAndRender();
            scheduleSaveToLocalStorage(true);
            showToast(`已更新「${newName}」（${newDay}日結帳${synced > 0 ? `，同步 ${synced} 筆歷史紀錄` : ''}）`, 'success');
        }

        async function deleteCreditCard(idx) {
            const card = creditCards[idx];
            if (!card) return;
            const ok = await showCustomConfirm(`確定要刪除信用卡「${card.name}」嗎？
（已記帳的歷史明細會保留「${card.name}」卡名紀錄不遺失，僅從下拉選單移除）`, '刪除信用卡');
            if (!ok) return;
            pushHistory();
            creditCards.splice(idx, 1);
            updatePaymentSelectOptions();
            renderCardManagerList();
            scheduleSaveToLocalStorage(true);
            showToast(`已刪除信用卡：${card.name}`, 'info');
        }

        /* ⚡ 快速記帳 Modal 與 🎯 跳回本月邏輯 */
        function jumpToCurrentMonth() {
            const startYear = parseInt(document.getElementById('startYear').value) || 2026;
            const now = new Date();
            const todayY = Math.max(1, Math.min(MAX_YEARS, now.getFullYear() - startYear + 1));
            const todayM = now.getMonth();

            const todayYearNum = startYear + todayY - 1;
            if (archivedLedgerYears[todayYearNum]) {
                delete archivedLedgerYears[todayYearNum];
            }
            targetViewYear = todayY;
            calSelectedYear = todayY;
            calSelectedMonth = todayM;
            const sel = document.getElementById('viewYearSelect');
            if (sel) sel.value = todayY;
            renderCurrentView();
            scheduleSaveToLocalStorage(true);

            setTimeout(() => {
                const rowEl = document.querySelector(`tr[data-ym-row="Y${todayY}_M${todayM}"]`);
                if (rowEl) {
                    rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    rowEl.classList.remove('row-jump-highlight');
                    void rowEl.offsetWidth;
                    rowEl.classList.add('row-jump-highlight');
                }
            }, 60);
            showToast(`已定位至 ${startYear + todayY - 1} 年 ${MONTHS[todayM]}`, 'info', 1800);
        }

        function openQuickAddModal() {
            populateQuickTargetLedgerOptions();
            const sysSel = document.getElementById('quickSystemCat');
            sysSel.innerHTML = '';
            CATEGORIES.forEach((c, idx) => {
                const opt = document.createElement('option');
                opt.value = String(idx);
                opt.innerText = `${c.isExpense ? '🔴 ' : '🟢 '}${getAccountItemDisplayName(idx)}`;
                sysSel.appendChild(opt);
            });
            sysSel.value = '6';

            const now = new Date();
            const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            const todayYm = todayStr.slice(0, 7);
            document.getElementById('quickDate').value = todayStr;

            populateBillingMonthOptionsForSelect('quickBillingMonth', todayYm);
            updatePaymentSelectOptions();
            syncQuickPaymentVisibility();

            const qCatSel = document.getElementById('quickCategory');
            qCatSel.innerHTML = '';
            customCategoryList.forEach(c => {
                const opt = document.createElement('option');
                opt.value = c;
                opt.innerText = c;
                qCatSel.appendChild(opt);
            });
            qCatSel.value = customCategoryList.includes('餐飲飲食') ? '餐飲飲食' : (customCategoryList[0] || '其他綜合');

            document.getElementById('quickItem').value = '';
            document.getElementById('quickAmount').value = '';
            document.getElementById('quickInstallments').value = 1;
            autoUpdateBillingMonthForModal('quick');
            updateQuickInstallmentPreview();

            document.getElementById('quickAddModal').style.display = 'flex';
            if (typeof SmartImportCenter !== 'undefined') SmartImportCenter.onQuickModalOpen();
            setTimeout(() => document.getElementById('quickItem').focus(), 60);
        }

        function closeQuickAddModal() {
            if (typeof SmartImportCenter !== 'undefined') SmartImportCenter.onQuickModalClose();
            document.getElementById('quickAddModal').style.display = 'none';
        }

        function syncQuickPaymentVisibility() {
            const idx = parseInt(document.getElementById('quickSystemCat')?.value, 10);
            const catObj = CATEGORIES[idx];
            const wrap = document.getElementById('quickPaymentWrap');
            const pmSel = document.getElementById('quickPaymentMethod');
            const instWrap = document.getElementById('quickInstallmentsWrap');
            const instEl = document.getElementById('quickInstallments');
            if (!wrap || !pmSel) return;
            if (!supportsPaymentMethod(catObj)) {
                wrap.style.display = 'none';
                pmSel.value = 'cash';
            } else {
                wrap.style.display = 'block';
                if (idx === 6) {
                    pmSel.value = (creditCards && creditCards.length > 0) ? `card:${creditCards[0].id}` : 'credit';
                } else {
                    pmSel.value = 'cash';
                }
            }
            if (instWrap) {
                if (catObj && catObj.isExpense) {
                    instWrap.style.display = 'block';
                } else {
                    instWrap.style.display = 'none';
                    if (instEl) instEl.value = 1;
                }
            }
            autoUpdateBillingMonthForModal('quick');
        }

        function updateQuickInstallmentPreview() {
            const prevEl = document.getElementById('quickInstallmentPreview');
            if (!prevEl) return;
            const n = Math.min(36, Math.max(1, parseInt(document.getElementById('quickInstallments')?.value, 10) || 1));
            const amt = Math.round(parseFloat(document.getElementById('quickAmount')?.value) || 0);
            const startYm = document.getElementById('quickBillingMonth')?.value || '';
            if (n <= 1) {
                prevEl.innerText = startYm ? `將直接入帳至 ${startYm.replace('-', '/')} 帳期。` : '';
                return;
            }
            const base = Math.floor(Math.abs(amt) / n);
            const rem = Math.abs(amt) - base * n;
            const firstAmt = base + rem;
            const endYm = shiftBillingYm(startYm, n - 1);
            prevEl.innerText = `分 ${n} 期拆帳：首期 $${firstAmt.toLocaleString()}，其餘每期 $${base.toLocaleString()}（帳期 ${startYm.replace('-', '/')} ～ ${endYm.replace('-', '/')}）`;
        }

        function shiftBillingYm(ymStr, monthDelta) {
            if (!ymStr || ymStr.length < 7) return ymStr;
            const [y, m] = ymStr.split('-').map(v => parseInt(v, 10));
            const d = new Date(y, (m - 1) + monthDelta, 1);
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        }

        function writeInstallmentRecords({ catSuffix, date, startBillingMonth, category, item, amount, payObj, installments, targetLedgerId = null }) {
            const n = Math.min(36, Math.max(1, parseInt(installments, 10) || 1));
            const sign = amount < 0 ? -1 : 1;
            const absTotal = Math.abs(Math.round(amount));
            const baseAmt = Math.floor(absTotal / n);
            const remAmt = absTotal - baseAmt * n;

            syncActiveLedgerToStore();
            const lid = (targetLedgerId && ledgers.some(l => l.id === targetLedgerId)) ? targetLedgerId : activeLedgerId;
            const bucket = getLedgerBucket(lid);
            if (!bucket.detailsData) bucket.detailsData = {};
            if (!bucket.monthWithholdOverrides) bucket.monthWithholdOverrides = {};
            const targetDetails = bucket.detailsData;
            const baseStartYear = parseInt(document.getElementById('startYear')?.value, 10) || 2026;

            let writtenCount = 0;
            let skippedClosed = [];
            let skippedOutOfRange = 0;

            for (let k = 0; k < n; k++) {
                const targetYm = shiftBillingYm(startBillingMonth, k);
                const coord = billingYmToCellCoord(targetYm);
                if (!coord) {
                    skippedOutOfRange++;
                    continue;
                }
                if (isMonthClosedForBucket(bucket, coord.yIdx, coord.mIdx)) {
                    skippedClosed.push(`${targetYm.replace('-', '/')}`);
                    continue;
                }
                const targetKey = `Y${coord.yIdx}_M${coord.mIdx}_${catSuffix}`;
                if (targetKey.endsWith('_Cat9') && isAutoWithholdActiveForBucket(bucket, baseStartYear, coord.yIdx, coord.mIdx)) {
                    bucket.monthWithholdOverrides[`Y${coord.yIdx}_M${coord.mIdx}`] = 'manual';
                }
                if (!targetDetails[targetKey]) targetDetails[targetKey] = [];
                const periodAmt = sign * (k === 0 ? (baseAmt + remAmt) : baseAmt);
                const rec = {
                    date,
                    billingMonth: targetYm,
                    category,
                    item: n > 1 ? `${item} (${k + 1}/${n}期)` : item,
                    amount: periodAmt
                };
                if (payObj && payObj.paymentMethod) {
                    rec.paymentMethod = payObj.paymentMethod;
                    if (payObj.cardId) rec.cardId = payObj.cardId;
                    if (payObj.cardName) rec.cardName = payObj.cardName;
                    if (payObj.bankId) rec.bankId = payObj.bankId;
                    if (payObj.bankName) rec.bankName = payObj.bankName;
                }
                targetDetails[targetKey].push(rec);
                writtenCount++;
            }
            if (lid === activeLedgerId) {
                detailsData = bucket.detailsData;
                monthWithholdOverrides = bucket.monthWithholdOverrides;
            }
            return { writtenCount, skippedClosed, skippedOutOfRange, targetLedgerId: lid };
        }

        function saveQuickAddDetail() {
            const catIdx = document.getElementById('quickSystemCat').value;
            const date = document.getElementById('quickDate').value;
            const billingMonth = document.getElementById('quickBillingMonth').value;
            const category = document.getElementById('quickCategory').value;
            const item = document.getElementById('quickItem').value.trim();
            const amount = Math.round(parseFloat(document.getElementById('quickAmount').value));
            const installments = Math.min(36, Math.max(1, parseInt(document.getElementById('quickInstallments').value, 10) || 1));

            if (!item || isNaN(amount)) {
                if (window.Sys04RetroSfx) window.Sys04RetroSfx.play('error');
                showToast('請填寫完整項目說明與有效金額！', 'error');
                return;
            }
            const catObj = CATEGORIES[parseInt(catIdx, 10)];
            const effectiveInstallments = (catObj && catObj.isExpense) ? installments : 1;
            const payObj = supportsPaymentMethod(catObj)
                ? parsePaymentSelectValue(document.getElementById('quickPaymentMethod').value)
                : null;

            pushHistory();
            const targetLid = getQuickTargetLedgerId();
            const res = writeInstallmentRecords({
                catSuffix: `Cat${catIdx}`,
                date,
                startBillingMonth: billingMonth,
                category,
                item,
                amount,
                payObj,
                installments: effectiveInstallments,
                targetLedgerId: targetLid
            });

            if (res.writtenCount === 0) {
                if (window.Sys04RetroSfx) window.Sys04RetroSfx.play('error');
                showToast(`未寫入任何明細（${res.skippedClosed.length > 0 ? '目標帳期已結帳鎖定：' + res.skippedClosed.join('、') : '帳期超出 99 年範圍'}）`, 'error', 3400);
                return;
            }

            calculateAndRender();
            saveToLocalStorage(true);
            document.getElementById('quickItem').value = '';
            document.getElementById('quickAmount').value = '';
            document.getElementById('quickInstallments').value = 1;
            if (typeof SmartImportCenter !== 'undefined' && typeof SmartImportCenter.clearVoiceInput === 'function') SmartImportCenter.clearVoiceInput(false);
            updateQuickInstallmentPreview();
            document.getElementById('quickItem').focus();

            let msg = installments > 1
                ? `已分 ${res.writtenCount} 期寫入：${item}（總額 $${Math.abs(amount).toLocaleString()}）`
                : `已記帳：${item} ($${Math.abs(amount).toLocaleString()}) → ${billingMonth.replace('-', '/')}帳`;
            if (res.skippedClosed.length > 0) msg += `（已略過已結帳：${res.skippedClosed.join('、')}）`;
            if (window.Sys04RetroSfx) window.Sys04RetroSfx.play(window.Sys04RetroSfx.isIncomeCatIdx(catIdx) ? 'rpg_levelup' : 'coin');
            showToast(msg, 'success', 2800);
        }

        function getAccountItemDisplayName(catIdx) {
            const c = CATEGORIES[catIdx];
            if (!c) return '其他綜合';
            if (c.isCustomIncome) return customIncomeName1 || '自訂收入1';
            if (c.isBackup) return c.backupIdx === 1 ? (customBackupName1 || '預扣支出') : (customBackupName2 || '備用欄2');
            return c.name.replace(/<br\s*[\/]?>/gi, ' ').replace(/\s+/g, ' ').trim();
        }

        function getAccountGroupDisplayName(catIdx) {
            const c = CATEGORIES[catIdx];
            return (c && c.groupName) ? c.groupName : '其他綜合';
        }

        const MONTHS = Array.from({length: 12}, (_, i) => `${i + 1}月`);
        
        let detailsData = {
            "Y1_M0_Cat0": [ { date: "2026-01-05", category: "薪資主動收入", item: "基本薪資", amount: 60000 } ],
            "Y1_M0_Cat1": [ { date: "2026-01-10", category: "股利投資收益", item: "數位帳戶活存利息", amount: 250 } ],
            "Y1_M0_Cat3": [ { date: "2026-01-01", category: "居住水電", item: "房租租金", amount: 15000 } ],
            "Y1_M0_Cat5": [ { date: "2026-01-01", category: "借貸還款", item: "房信貸月攤還", amount: 12000 } ],
            "Y1_M0_BudgetLimit": [ { date: "2026-01-01", category: "其他綜合", item: "月支出預算上限", amount: 45000 } ],
            "Y1_M0_ReserveFund": [ { date: "2026-01-01", category: "其他綜合", item: "預設6個月緊急預備金", amount: 300000 } ],
            "Y1_M0_AssetCost": [ { date: "2026-01-01", category: "投資理財", item: "ETF成本", amount: 200000 } ],
            "Y1_M0_AssetMarket": [ { date: "2026-01-01", category: "投資理財", item: "ETF市值", amount: 240000 } ],
            "Y1_M0_AssetLoan": [ { date: "2026-01-01", category: "借貸還款", item: "信貸本金餘額", amount: 100000 } ]
        };
        let calculatedYearsData = [];
        let dcaPlans = [];
        let currentActiveKey = null;
        let currentActiveYear = 1;
        let currentActiveMonth = 0;
        let editingIndex = null;
        let returnToSearchAfterEdit = false;
        let globalSearchSortState = { key: 'date', dir: 'desc' };
        let lastGlobalSearchMatches = [];
        let selectedGlobalSearchIds = new Set();
        let lastGlobalSearchMeta = { filterSummary: '', sortSummary: '', incomeTotal: 0, expenseTotal: 0, netTotal: 0 };

        function updateCategorySelectOptions() {
            ensureBuiltinDividendCategory();
            ['inputCategory', 'quickCategory'].forEach(selId => {
                const select = document.getElementById(selId);
                if (!select) return;
                const curVal = select.value;
                select.innerHTML = '';
                customCategoryList.forEach(cat => {
                    const opt = document.createElement('option');
                    opt.value = cat;
                    opt.innerText = cat;
                    select.appendChild(opt);
                });
                if (curVal && customCategoryList.includes(curVal)) select.value = curVal;
                else select.value = customCategoryList[0] || "其他綜合";
            });
        }

        /* -------------------------------------------------------------
           可視化分類管理視窗邏輯（新增 / 重新命名同步全表 / 刪除）
           ------------------------------------------------------------- */
        function openCategoryManagerModal() {
            renderCategoryManagerList();
            document.getElementById('newCatNameInput').value = '';
            document.getElementById('categoryManagerModal').style.display = 'flex';
            setTimeout(() => document.getElementById('newCatNameInput').focus(), 60);
        }

        function closeCategoryManagerModal() {
            document.getElementById('categoryManagerModal').style.display = 'none';
        }

        function renderCategoryManagerList() {
            const listDiv = document.getElementById('categoryManagerList');
            if (!listDiv) return;
            listDiv.innerHTML = '';
            customCategoryList.forEach((catName, idx) => {
                const cColor = getCategoryColor(catName, false);
                const row = document.createElement('div');
                row.className = 'cat-mgr-row';
                row.innerHTML = `
                    <div style="display:flex; align-items:center; gap:8px; flex:1; min-width:0;">
                        <span class="cat-color-badge" style="background-color:${cColor};"></span>
                        <input type="text" id="catRenameInput_${idx}" value="${escapeHtml(catName)}" style="flex:1; min-width:120px; padding:4px 8px; border:1px solid var(--border-soft); border-radius:4px; font-size:13px; font-weight:600; color:var(--text-title);">
                    </div>
                    <div style="display:flex; gap:6px; flex-shrink:0;">
                        <button type="button" class="btn-sub" onclick="renameCustomCategory(${idx})" title="儲存新名稱並批次更新所有歷史紀錄"><i class="fa-solid fa-check"></i> 改名同步</button>
                        <button type="button" class="btn-sub" style="color:#b8334a;" onclick="deleteCustomCategory(${idx})" title="刪除分類"><i class="fa-solid fa-trash-can"></i></button>
                    </div>
                `;
                listDiv.appendChild(row);
            });
        }

        function addNewCustomCategory() {
            const input = document.getElementById('newCatNameInput');
            const name = (input.value || '').trim();
            if (!name) {
                showToast('請輸入新的分類名稱！', 'error');
                return;
            }
            if (customCategoryList.includes(name)) {
                showToast(`分類「${name}」已存在！`, 'error');
                return;
            }
            pushHistory();
            customCategoryList.push(name);
            input.value = '';
            updateCategorySelectOptions();
            document.getElementById('inputCategory').value = name;
            renderCategoryManagerList();
            scheduleSaveToLocalStorage(true);
            showToast(`已新增自訂分類：${name}`, 'success');
        }

        function renameCustomCategory(idx) {
            const oldName = customCategoryList[idx];
            const inputEl = document.getElementById(`catRenameInput_${idx}`);
            const newName = (inputEl ? inputEl.value : '').trim();
            if (!newName) {
                showToast('分類名稱不得為空！', 'error');
                return;
            }
            if (newName === oldName) {
                showToast('名稱未變更', 'info');
                return;
            }
            if (customCategoryList.includes(newName)) {
                showToast(`分類「${newName}」已存在，請使用其他名稱！`, 'error');
                return;
            }
            pushHistory();
            customCategoryList[idx] = newName;

            // 批次同步所有 99 年歷史帳目中的舊分類名稱
            let updatedRecords = 0;
            Object.values(detailsData).forEach(list => {
                if (!Array.isArray(list)) return;
                list.forEach(item => {
                    if (item && item.category === oldName) {
                        item.category = newName;
                        updatedRecords++;
                    }
                });
            });

            updateCategorySelectOptions();
            renderCategoryManagerList();
            calculateAndRender();
            scheduleSaveToLocalStorage(true);
            showToast(`已將「${oldName}」更名為「${newName}」（同步更新 ${updatedRecords} 筆歷史紀錄）`, 'success');
        }

        async function deleteCustomCategory(idx) {
            if (customCategoryList.length <= 1) {
                showToast('至少須保留一個記帳分類！', 'error');
                return;
            }
            const delCat = customCategoryList[idx];
            const ok = await showCustomConfirm(`確定要刪除分類「${delCat}」嗎？\n（已使用此分類的歷史紀錄仍會保留原名稱，僅從下拉選單移除）`, '刪除記帳分類');
            if (!ok) return;

            pushHistory();
            customCategoryList.splice(idx, 1);
            updateCategorySelectOptions();
            renderCategoryManagerList();
            scheduleSaveToLocalStorage(true);
            showToast(`已刪除分類：${delCat}`, 'info');
        }

        async function resetDefaultCategories() {
            const ok = await showCustomConfirm('確定要將分類清單還原為系統預設的 14 項分類嗎？', '還原預設分類');
            if (!ok) return;
            pushHistory();
            customCategoryList = [...DEFAULT_CATEGORIES_LIST];
            updateCategorySelectOptions();
            renderCategoryManagerList();
            scheduleSaveToLocalStorage(true);
            showToast('已還原系統預設分類清單', 'success');
        }

        /* -------------------------------------------------------------
           Undo / Redo 快照系統
           ------------------------------------------------------------- */
        let historyDebounceTimer = null;
        function debouncedPushHistory() {
            if (historyDebounceTimer) clearTimeout(historyDebounceTimer);
            historyDebounceTimer = setTimeout(() => {
                pushHistory();
            }, 300);
        }

        function buildCurrentStateSnapshot() {
            const multiLedgerPayload = buildSerializedMultiLedgerPayload();
            const defBucket = getLedgerBucket('default');
            return JSON.stringify({
                detailsData: defBucket.detailsData,
                dailyNotes: defBucket.dailyNotes,
                closedMonths: defBucket.closedMonths,
                dcaPlans: defBucket.dcaPlans || [],
                customCategoryList, creditCards, transferBanks, cashAccounts, paySplitCardMode,
                startYear: document.getElementById('startYear').value,
                initialCash: defBucket.initialCash,
                autoRollover: defBucket.autoRollover,
                autoWithhold: defBucket.autoWithhold,
                monthWithholdOverrides: defBucket.monthWithholdOverrides,
                multiLedger: multiLedgerPayload,
                customIncomeName1, customBackupName1, customBackupName2
            });
        }

        function pushHistory() {
            storageLoadCorrupted = false;
            historyStack.push(buildCurrentStateSnapshot());
            if (historyStack.length > 50) historyStack.shift();
            redoStack = [];
            updateUndoRedoButtons();
        }

        function undo() {
            if (historyStack.length === 0) return;
            redoStack.push(buildCurrentStateSnapshot());
            const prev = JSON.parse(historyStack.pop());
            restoreSnapshot(prev);
            updateUndoRedoButtons();
            showToast('已復原上一步操作', 'info', 1800);
        }

        function redo() {
            if (redoStack.length === 0) return;
            historyStack.push(buildCurrentStateSnapshot());
            const next = JSON.parse(redoStack.pop());
            restoreSnapshot(next);
            updateUndoRedoButtons();
            showToast('已重做操作', 'info', 1800);
        }

        function restoreSnapshot(snap) {
            hydrateMultiLedgerFromParsed(snap);
            if (snap.customCategoryList) customCategoryList = snap.customCategoryList;
            ensureBuiltinDividendCategory();
            if (Array.isArray(snap.creditCards)) creditCards = snap.creditCards;
            if (Array.isArray(snap.transferBanks)) transferBanks = snap.transferBanks;
            if (Array.isArray(snap.cashAccounts)) cashAccounts = snap.cashAccounts;
            if (snap.paySplitCardMode) paySplitCardMode = snap.paySplitCardMode;
            if (snap.startYear) document.getElementById('startYear').value = snap.startYear;
            if (snap.viewRange !== undefined) {
                let vr = parseInt(snap.viewRange);
                if (!isNaN(vr) && vr >= 1 && vr <= MAX_YEARS) document.getElementById('viewRange').value = vr;
            }
            loadLedgerIntoActive(activeLedgerId, true);
            if (snap.customIncomeName1) customIncomeName1 = snap.customIncomeName1;
            if (snap.customBackupName1) customBackupName1 = snap.customBackupName1;
            if (snap.customBackupName2) customBackupName2 = snap.customBackupName2;
            if (snap.groupCollapseState) groupCollapseState = Object.assign({}, snap.groupCollapseState);
            if (snap.collapsedYearsMap) collapsedYearsMap = Object.assign({}, snap.collapsedYearsMap);
            if (snap.archivedLedgerYears) archivedLedgerYears = Object.assign({}, snap.archivedLedgerYears);
            if (snap.catStatsTimeFrame) catStatsTimeFrame = snap.catStatsTimeFrame;
            if (snap.catStatsSelectedYear) catStatsSelectedYear = parseInt(snap.catStatsSelectedYear) || 1;
            if (snap.catStatsSelectedMonth !== undefined) catStatsSelectedMonth = parseInt(snap.catStatsSelectedMonth) || 0;
            if (snap.catStatsRangeStartYear) catStatsRangeStartYear = parseInt(snap.catStatsRangeStartYear) || 1;
            if (snap.catStatsRangeEndYear) catStatsRangeEndYear = parseInt(snap.catStatsRangeEndYear) || 1;
            if (snap.catStatsCenterYear) catStatsCenterYear = parseInt(snap.catStatsCenterYear) || 1;
            if (snap.catStatsCenterMonth !== undefined) catStatsCenterMonth = parseInt(snap.catStatsCenterMonth) || 0;
            if (snap.catStatsDimension) catStatsDimension = snap.catStatsDimension;
            if (snap.catStatsPaymentFilter) catStatsPaymentFilter = snap.catStatsPaymentFilter;
            if (snap.catStatsWithholdMode) catStatsWithholdMode = snap.catStatsWithholdMode;
            if (snap.calSelectedYear) calSelectedYear = parseInt(snap.calSelectedYear) || 1;
            if (snap.calSelectedMonth !== undefined) calSelectedMonth = parseInt(snap.calSelectedMonth) || 0;
            if (snap.hiddenExpCategoriesByDim) hiddenExpCategoriesByDim = Object.assign({ category: {}, account_item: {}, account_group: {}, payment_method: {} }, snap.hiddenExpCategoriesByDim);
            else if (snap.hiddenExpCategoriesMap) hiddenExpCategoriesByDim.category = Object.assign({}, snap.hiddenExpCategoriesMap);
            if (snap.hiddenIncCategoriesByDim) hiddenIncCategoriesByDim = Object.assign({ category: {}, account_item: {}, account_group: {}, payment_method: {} }, snap.hiddenIncCategoriesByDim);
            else if (snap.hiddenIncCategoriesMap) hiddenIncCategoriesByDim.category = Object.assign({}, snap.hiddenIncCategoriesMap);
            
            if (snap.viewYearSelect !== undefined) targetViewYear = parseInt(snap.viewYearSelect) || 1;
            updateYearOptions();
            updateCategorySelectOptions();
            updatePaymentSelectOptions();

            if (snap.netWorthLinkConfig && window.Sys04NetWorthSync && typeof window.Sys04NetWorthSync.hydrateConfig === 'function') {
                window.Sys04NetWorthSync.hydrateConfig(snap.netWorthLinkConfig);
            }
            if (snap.trendChartGranularity) trendChartGranularity = snap.trendChartGranularity;
            syncTrendGranularityUI(trendChartGranularity);
            if (snap.currentViewMode) syncViewTabUI(snap.currentViewMode);
            calculateAndRender();
            if (document.getElementById('detailModal')?.style.display === 'flex') {
                renderDetailList();
                updateWithholdBannerState();
    if (window.Sys04ClearTools && typeof Sys04ClearTools.updateDetailModalClearButton === 'function') {
                    Sys04ClearTools.updateDetailModalClearButton();
                }
                if (window.Sys04DcaPlans && typeof Sys04DcaPlans.updateDetailModalToolbarButton === 'function') {
                    Sys04DcaPlans.updateDetailModalToolbarButton(currentActiveKey);
                }
            }
            scheduleSaveToLocalStorage(true);
        }

        function updateUndoRedoButtons() {
            document.getElementById('btnUndo').disabled = (historyStack.length === 0);
            document.getElementById('btnRedo').disabled = (redoStack.length === 0);
        }

        window.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                // 逐層關閉最上層開啟的彈窗，避免誤關底層搜尋器
                if (document.getElementById('customConfirmModal').style.display === 'flex') {
                    document.getElementById('customConfirmCancelBtn').click();
                } else if (document.getElementById('sys04DcaBonusModal') && document.getElementById('sys04DcaBonusModal').style.display === 'flex') {
                    if (window.Sys04DcaPlans) Sys04DcaPlans.closeBonusModal();
                } else if (document.getElementById('sys04DcaActualModal') && document.getElementById('sys04DcaActualModal').style.display === 'flex') {
                    if (window.Sys04DcaPlans) Sys04DcaPlans.closeActualModal();
                } else if (document.getElementById('sys04DcaManagerModal') && document.getElementById('sys04DcaManagerModal').style.display === 'flex') {
                    if (window.Sys04DcaPlans) Sys04DcaPlans.closeManagerModal();
                } else if (document.getElementById('cardManagerModal').style.display === 'flex') {
                    closeCardManagerModal();
                } else if (document.getElementById('categoryManagerModal').style.display === 'flex') {
                    closeCategoryManagerModal();
                } else if (document.getElementById('quickAddModal').style.display === 'flex') {
                    closeQuickAddModal();
                } else if (document.getElementById('detailModal').style.display === 'flex') {
                    closeModal();
                } else if (document.getElementById('catDetailViewModal').style.display === 'flex') {
                    closeCatDetailModal();
                } else if (document.getElementById('globalSearchModal').style.display === 'flex') {
                    closeGlobalSearchModal();
                } else if (document.getElementById('manualModal').style.display === 'flex') {
                    closeManualModal();
                }
            } else if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
                e.preventDefault(); undo();
            } else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
                e.preventDefault(); redo();
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
                // 提供快捷鍵開啟全域搜尋器
                if (document.getElementById('globalSearchModal').style.display !== 'flex') {
                    e.preventDefault();
                    openGlobalSearchModal();
                }
            }
        });

        function syncViewTabUI(mode) {
            currentViewMode = mode;
            document.querySelectorAll('.view-btn').forEach(btn => btn.classList.remove('active'));
            if (mode === 'flow') document.getElementById('btnViewFlow').classList.add('active');
            if (mode === 'risk') document.getElementById('btnViewRisk').classList.add('active');
            if (mode === 'all') document.getElementById('btnViewAll').classList.add('active');
            if (mode === 'pnl') document.getElementById('btnViewPnL').classList.add('active');
            if (mode === 'multi_pnl') document.getElementById('btnViewMultiPnL').classList.add('active');
            if (mode === 'category_stats') document.getElementById('btnViewCategoryStats').classList.add('active');
            if (mode === 'calendar') document.getElementById('btnViewCalendar').classList.add('active');

            const refCard = document.getElementById('riskReferenceCard');
            if (refCard) refCard.style.display = (mode === 'risk' || mode === 'all') ? 'block' : 'none';

            const isFlowLike = !(mode === 'pnl' || mode === 'multi_pnl' || mode === 'category_stats' || mode === 'calendar');
            const trendToggleBtn = document.getElementById('btnToggleTrendChart');
            if (trendToggleBtn) trendToggleBtn.style.display = isFlowLike ? 'inline-flex' : 'none';
            applyTrendChartCollapseUI(isFlowLike);
        }

        let trendChartCollapsed = (function() {
            try {
                const v = localStorage.getItem('sys04_trend_collapsed');
                return v === null ? true : (v === '1');
            } catch (e) { return true; }
        })();

        function applyTrendChartCollapseUI(isFlowLikeOverride = null) {
            const isFlowLike = (isFlowLikeOverride !== null)
                ? !!isFlowLikeOverride
                : !(currentViewMode === 'pnl' || currentViewMode === 'multi_pnl' || currentViewMode === 'category_stats' || currentViewMode === 'calendar');
            const trendCard = document.getElementById('trendChartCard');
            const btn = document.getElementById('btnToggleTrendChart');
            const txt = document.getElementById('btnToggleTrendChartText');
            const icon = document.getElementById('btnToggleTrendChartIcon');
            if (trendCard) {
                trendCard.style.display = (isFlowLike && !trendChartCollapsed) ? 'block' : 'none';
            }
            if (btn) btn.classList.toggle('expanded', !trendChartCollapsed);
            if (txt) txt.textContent = trendChartCollapsed ? '展開走勢圖' : '收合走勢圖';
            if (icon) icon.className = trendChartCollapsed ? 'fa-solid fa-chevron-down' : 'fa-solid fa-chevron-up';
        }

        function toggleTrendChartPanel(forceCollapse = null) {
            trendChartCollapsed = (forceCollapse === null) ? !trendChartCollapsed : !!forceCollapse;
            try { localStorage.setItem('sys04_trend_collapsed', trendChartCollapsed ? '1' : '0'); } catch (e) {}
            applyTrendChartCollapseUI();
            if (!trendChartCollapsed && typeof renderCurrentView === 'function') {
                renderCurrentView();
            }
            if (typeof syncStickyHeaderOffsets === 'function') {
                requestAnimationFrame(syncStickyHeaderOffsets);
            }
        }

        function toggleHeaderMoreMenu(ev) {
            if (ev) ev.stopPropagation();
            const wrap = document.getElementById('hdrMoreToolsWrap');
            if (wrap) wrap.classList.toggle('open');
        }
        function closeHeaderMoreMenu() {
            const wrap = document.getElementById('hdrMoreToolsWrap');
            if (wrap) wrap.classList.remove('open');
        }
        document.addEventListener('click', function(e) {
            const wrap = document.getElementById('hdrMoreToolsWrap');
            if (wrap && !wrap.contains(e.target)) wrap.classList.remove('open');
        });
        (function guardIframeThemePill() {
            try {
                if (window.self !== window.top) {
                    document.documentElement.classList.add('sys04-in-iframe');
                }
            } catch (e) {
                document.documentElement.classList.add('sys04-in-iframe');
            }
        })();

        function switchView(mode) {
            syncViewTabUI(mode);
            calculateAndRender(false);
            scheduleSaveToLocalStorage(true);
        }

        function openManualModal() { document.getElementById('manualModal').style.display = 'flex'; }
        function closeManualModal() { document.getElementById('manualModal').style.display = 'none'; }

        function updateCustomNames(e) {
            debouncedPushHistory();
            const val = e.target.value.trim();
            if (e.target.classList.contains("custom-income-input-1")) {
                customIncomeName1 = val || "自訂收入1";
                document.querySelectorAll(".custom-income-input-1").forEach(el => el.value = customIncomeName1);
            } else if (e.target.classList.contains("backup-input-1")) {
                customBackupName1 = val || "預扣支出";
                document.querySelectorAll(".backup-input-1").forEach(el => el.value = customBackupName1);
            } else {
                customBackupName2 = val || "備用欄2";
                document.querySelectorAll(".backup-input-2").forEach(el => el.value = customBackupName2);
            }
            scheduleSaveToLocalStorage(true);
        }

        function isMonthClosed(y, m) {
            return !!closedMonths[`Y${y}_M${m}`];
        }

        function toggleMonthClose(y, m) {
            pushHistory();
            const key = `Y${y}_M${m}`;
            closedMonths[key] = !closedMonths[key];
            calculateAndRender();
            if (document.getElementById('detailModal')?.style.display === 'flex') {
                updateSys09LinkedRepayBtnState();
                if (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.refreshDetailModalControls === 'function') {
                    Sys04NetWorthSync.refreshDetailModalControls(currentActiveYear, currentActiveMonth, currentActiveKey);
                }
                if (window.Sys04ClearTools && typeof Sys04ClearTools.updateDetailModalClearButton === 'function') {
                    Sys04ClearTools.updateDetailModalClearButton();
                }
            }
            scheduleSaveToLocalStorage(true);
        }

        function togglePnLGroup(groupName) {
            const rows = document.querySelectorAll('.group-' + groupName);
            const btn = document.getElementById('btn-' + groupName);
            let isHidden = false;
            rows.forEach(row => {
                row.classList.toggle('hidden');
                if (row.classList.contains('hidden')) isHidden = true;
            });
            if (btn) {
                if (isHidden) {
                    btn.classList.add('collapsed');
                    btn.innerText = '►';
                } else {
                    btn.classList.remove('collapsed');
                    btn.innerText = '▼';
                }
            }
        }

        /* -------------------------------------------------------------
           🔍 99 年全域流水帳即時搜尋器邏輯（全欄位排序 + 完整明細 + 連續編輯）
           ------------------------------------------------------------- */
        function sortGlobalSearch(sortKey) {
            if (globalSearchSortState.key === sortKey) {
                globalSearchSortState.dir = globalSearchSortState.dir === 'asc' ? 'desc' : 'asc';
            } else {
                globalSearchSortState.key = sortKey;
                globalSearchSortState.dir = (sortKey === 'amount' || sortKey === 'date' || sortKey === 'ym') ? 'desc' : 'asc';
            }
            runGlobalSearch(false);
        }

        function updateGlobalSearchSortHeaders() {
            const keys = ['ym', 'date', 'sysCat', 'itemCat', 'pay', 'item', 'amount'];
            keys.forEach(k => {
                const ind = document.getElementById('gSearchSort_' + k);
                if (!ind) return;
                const th = ind.parentElement;
                if (k === globalSearchSortState.key) {
                    ind.innerText = globalSearchSortState.dir === 'asc' ? '▲' : '▼';
                    if (th) th.classList.add('active-sort');
                } else {
                    ind.innerText = '';
                    if (th) th.classList.remove('active-sort');
                }
            });
        }

        function resetGlobalSearchLimit() {
            globalSearchDisplayLimit = 300;
        }

        function loadMoreGlobalSearch(showAll = false) {
            if (showAll) globalSearchDisplayLimit = Math.max(globalSearchDisplayLimit, lastGlobalSearchMatches.length);
            else globalSearchDisplayLimit += 300;
            runGlobalSearch(true);
        }

        function openGlobalSearchModal() {
            const catSel = document.getElementById('searchCatFilter');
            if (catSel) {
                const prevCat = catSel.value;
                catSel.innerHTML = '<option value="all">全部自訂分類</option>';
                customCategoryList.forEach(c => {
                    const opt = document.createElement('option');
                    opt.value = c;
                    opt.innerText = c;
                    catSel.appendChild(opt);
                });
                if ([...catSel.options].some(o => o.value === prevCat)) catSel.value = prevCat;
            }
            populateSearchLedgerOptions();
            updateSearchPayFilterOptions();
            selectedGlobalSearchIds.clear();
            populateSys04BatchSelectors();
            document.getElementById('globalSearchModal').style.display = 'flex';
            runGlobalSearch(false);
            setTimeout(() => document.getElementById('searchKeywordInput').focus(), 60);
        }

        function closeGlobalSearchModal() {
            document.getElementById('globalSearchModal').style.display = 'none';
        }

        function runGlobalSearch(preserveScroll = true) {
            const wrapEl = document.getElementById('globalSearchTableWrap');
            const prevScrollTop = (preserveScroll && wrapEl) ? wrapEl.scrollTop : 0;

            const kw = (document.getElementById('searchKeywordInput').value || '').trim().toLowerCase();
            const dateFrom = (document.getElementById('searchDateFrom')?.value || '').trim();
            const dateTo = (document.getElementById('searchDateTo')?.value || '').trim();
            const catFilter = document.getElementById('searchCatFilter').value;
            const payFilter = document.getElementById('searchPayFilter').value;
            const flowFilter = document.getElementById('searchFlowFilter').value;
            const minAmt = parseFloat(document.getElementById('searchMinAmt').value);
            const maxAmt = parseFloat(document.getElementById('searchMaxAmt').value);

            const baseStartYear = parseInt(document.getElementById('startYear').value) || 2026;
            const matches = [];
            let totalMatchedAmt = 0;
            let totalMatchedIncome = 0;
            let totalMatchedExpense = 0;

            syncActiveLedgerToStore();
            const ledgerFilter = document.getElementById('searchLedgerFilter')?.value || 'all';
            const searchLedgerIds = (ledgerFilter === 'all') ? ledgers.map(l => l.id) : (ledgers.some(l => l.id === ledgerFilter) ? [ledgerFilter] : [activeLedgerId]);
            const showSearchLedgerBadge = ledgers.length > 1;

            searchLedgerIds.forEach(lid => {
                const bucket = getLedgerBucket(lid);
                const bDetails = bucket.detailsData || {};
                Object.keys(bDetails).forEach(key => {
                    const m = key.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
                    if (!m) return;
                    const yIdx = parseInt(m[1], 10);
                    const mIdx = parseInt(m[2], 10);
                    const catIdx = parseInt(m[3], 10);
                    const catObj = CATEGORIES[catIdx];
                    if (!catObj) return;

                    if (flowFilter === 'exp' && !catObj.isExpense) return;
                    if (flowFilter === 'inc' && (catObj.isExpense || catObj.allowNegative)) return;

                    const sysCatName = getAccountItemDisplayName(catIdx);
                    const yrNum = baseStartYear + (yIdx - 1);
                    const list = bDetails[key] || [];

                list.forEach((item, originalIdx) => {
                    const amt = Math.round(Number(item.amount) || 0);
                    const absAmt = Math.abs(amt);
                    const payInfo = resolvePaymentInfo(item, catIdx);
                    const pm = payInfo.pm;
                    const itemCat = item.category || sysCatName;
                    const itemDate = (item.date || '').slice(0, 10);

                    if (dateFrom && (!itemDate || itemDate < dateFrom)) return;
                    if (dateTo && (!itemDate || itemDate > dateTo)) return;
                    if (catFilter !== 'all' && itemCat !== catFilter) return;
                    if (payFilter !== 'all') {
                        if (!supportsPaymentMethod(catObj)) return;
                        if (payFilter === 'credit' && pm !== 'credit') return;
                        if (payFilter === 'cash_and_transfer' && !(pm === 'cash' || pm === 'transfer')) return;
                        if (payFilter === 'cash' && pm !== 'cash') return;
                        if (payFilter === 'transfer' && pm !== 'transfer') return;
                        if (payFilter === 'credit_unassigned' && !(pm === 'credit' && !payInfo.cardName)) return;
                        if (payFilter === 'cash_unassigned' && !(pm === 'cash' && !payInfo.bankName)) return;
                        if (payFilter === 'transfer_unassigned' && !(pm === 'transfer' && !payInfo.bankName)) return;
                        if (payFilter.startsWith('cash:')) {
                            const targetCashId = payFilter.slice(5);
                            if (pm !== 'cash' || payInfo.bankId !== targetCashId) return;
                        }
                        if (payFilter.startsWith('card:')) {
                            const targetCid = payFilter.slice(5);
                            if (pm !== 'credit' || payInfo.cardId !== targetCid) return;
                        }
                        if (payFilter.startsWith('bank:')) {
                            const targetBid = payFilter.slice(5);
                            if (pm !== 'transfer' || payInfo.bankId !== targetBid) return;
                        }
                    }
                    if (!isNaN(minAmt) && absAmt < minAmt) return;
                    if (!isNaN(maxAmt) && absAmt > maxAmt) return;

                    if (kw) {
                        const hay = `${item.item || ''} ${itemCat} ${sysCatName} ${payInfo.plainText} ${item.date || ''}`.toLowerCase();
                        if (!hay.includes(kw)) return;
                    }

                    const signedAmount = catObj.isExpense ? -absAmt : amt;
                    if (signedAmount >= 0) totalMatchedIncome += signedAmount;
                    else totalMatchedExpense += Math.abs(signedAmount);

                    matches.push({
                        ledgerId: lid, showLedgerBadge: showSearchLedgerBadge,
                        yIdx, mIdx, yrNum, monthName: MONTHS[mIdx],
                        billingMonth: item.billingMonth || cellCoordToBillingYm(yIdx, mIdx),
                        key, originalIdx, sysCatName, itemCat, pm, payInfo,
                        isExpense: catObj.isExpense,
                        hasPayment: supportsPaymentMethod(catObj),
                        allowNegative: catObj.allowNegative,
                        date: item.date || '-',
                        item: item.item || '-',
                        amount: amt,
                        signedAmount
                    });
                    totalMatchedAmt += signedAmount;
                });
                });
            });

            const { key: sKey, dir: sDir } = globalSearchSortState;
            const dirMult = sDir === 'asc' ? 1 : -1;
            matches.sort((a, b) => {
                let cmp = 0;
                if (sKey === 'ym') {
                    cmp = (a.yrNum - b.yrNum) || (a.mIdx - b.mIdx) || (a.date || '').localeCompare(b.date || '');
                } else if (sKey === 'sysCat') {
                    cmp = String(a.sysCatName).localeCompare(String(b.sysCatName), 'zh-Hant');
                } else if (sKey === 'itemCat') {
                    cmp = String(a.itemCat).localeCompare(String(b.itemCat), 'zh-Hant');
                } else if (sKey === 'pay') {
                    const rankPm = (r) => !r.hasPayment ? 4 : (r.pm === 'credit' ? 1 : (r.pm === 'cash' ? 2 : 3));
                    cmp = rankPm(a) - rankPm(b);
                    if (cmp === 0) cmp = String(a.payInfo ? a.payInfo.plainText : '').localeCompare(String(b.payInfo ? b.payInfo.plainText : ''), 'zh-Hant');
                } else if (sKey === 'item') {
                    cmp = String(a.item).localeCompare(String(b.item), 'zh-Hant');
                } else if (sKey === 'amount') {
                    cmp = a.signedAmount - b.signedAmount;
                } else {
                    cmp = String(a.date || '').localeCompare(String(b.date || ''));
                }
                return cmp * dirMult;
            });

            updateGlobalSearchSortHeaders();

            const sortLabelMap = {
                ym: '年度/月份', date: '日期', sysCat: '流水帳科目',
                itemCat: '分類', pay: '支付方式', item: '明細說明', amount: '金額'
            };
            const filterParts = [];
            if (kw) filterParts.push(`關鍵字「${kw}」`);
            if (dateFrom || dateTo) filterParts.push(`日期「${dateFrom || '不限'} ～ ${dateTo || '不限'}」`);
            if (catFilter !== 'all') filterParts.push(`分類「${catFilter}」`);
            if (payFilter === 'credit') filterParts.push('支付「全部信用卡」');
            else if (payFilter === 'credit_unassigned') filterParts.push('支付「信用卡（未指定）」');
            else if (payFilter === 'cash_and_transfer') filterParts.push('支付「現金＋轉帳」');
            else if (payFilter === 'cash') filterParts.push('支付「全部現金」');
            else if (payFilter === 'cash_unassigned') filterParts.push('支付「現金（未指定）」');
            else if (payFilter.startsWith('cash:')) {
                const cashObj = findCashAccountById(payFilter.slice(5));
                filterParts.push(`現金來源「${cashObj ? cashObj.name : payFilter}」`);
            }
            else if (payFilter === 'transfer') filterParts.push('支付「全部轉帳」');
            else if (payFilter === 'transfer_unassigned') filterParts.push('支付「轉帳（未指定）」');
            else if (payFilter.startsWith('card:')) {
                const cObj = findCreditCardById(payFilter.slice(5));
                filterParts.push(`卡片「${cObj ? cObj.name : payFilter}」`);
            } else if (payFilter.startsWith('bank:')) {
                const bObj = findTransferBankById(payFilter.slice(5));
                filterParts.push(`銀行「${bObj ? bObj.name : payFilter}」`);
            }
            if (flowFilter === 'exp') filterParts.push('方向「僅支出」');
            else if (flowFilter === 'inc') filterParts.push('方向「僅收入」');
            if (!isNaN(minAmt)) filterParts.push(`最小金額 $${minAmt.toLocaleString()}`);
            if (!isNaN(maxAmt)) filterParts.push(`最大金額 $${maxAmt.toLocaleString()}`);

            lastGlobalSearchMatches = matches;
            lastGlobalSearchMeta = {
                filterSummary: filterParts.length > 0 ? filterParts.join(' ｜ ') : '無篩選限制（全庫明細）',
                sortSummary: `${sortLabelMap[sKey] || '日期'}（${sDir === 'asc' ? '升冪 ▲' : '降冪 ▼'}）`,
                incomeTotal: totalMatchedIncome,
                expenseTotal: totalMatchedExpense,
                netTotal: totalMatchedAmt
            };

            const summaryEl = document.getElementById('globalSearchSummary');
            const tbody = document.getElementById('globalSearchTbody');
            summaryEl.innerText = `共搜尋到 ${matches.length} 筆符合條件之明細（收入：+$${totalMatchedIncome.toLocaleString()} ｜ 支出：-$${totalMatchedExpense.toLocaleString()} ｜ 淨額合計：${totalMatchedAmt >= 0 ? '+$' : '-$'}${Math.abs(totalMatchedAmt).toLocaleString()}）`;

            const validBatchIds = new Set(matches.filter(r => !isMonthClosedForBucket(getLedgerBucket(r.ledgerId || activeLedgerId), r.yIdx, r.mIdx)).map(r => `${r.ledgerId || activeLedgerId}@@${r.key}::${r.originalIdx}`));
            selectedGlobalSearchIds.forEach(id => { if (!validBatchIds.has(id)) selectedGlobalSearchIds.delete(id); });
            cancelSys04BatchConfirm();

            if (matches.length === 0) {
                tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:18px; color:var(--sage-muted);">無符合條件之流水帳明細</td></tr>';
                updateSys04BatchBarUi();
                return;
            }

            tbody.innerHTML = matches.slice(0, globalSearchDisplayLimit).map(r => {
                const payBadge = r.hasPayment ? renderPaymentBadgeHtml(r.payInfo) : '-';
                const amtStr = r.allowNegative
                    ? `${r.amount >= 0 ? '+$' : '-$'}${Math.abs(r.amount).toLocaleString()}`
                    : `${r.isExpense ? '-$' : '+$'}${Math.abs(r.amount).toLocaleString()}`;
                const amtCls = (r.isExpense || r.amount < 0) ? 'expense-text' : 'profit-text';
                const rowBucket = getLedgerBucket(r.ledgerId || activeLedgerId);
                const rowClosed = isMonthClosedForBucket(rowBucket, r.yIdx, r.mIdx);
                const rowId = `${r.ledgerId || activeLedgerId}@@${r.key}::${r.originalIdx}`;
                const isChecked = !rowClosed && selectedGlobalSearchIds.has(rowId);
                const lBadge = r.showLedgerBadge ? renderLedgerMiniBadge(r.ledgerId, false) : '';
                const checkCell = rowClosed
                    ? '<td style="text-align:center; color:var(--sage-muted);" title="已結帳月份不可批次修改">🔒</td>'
                    : `<td style="text-align:center;"><input type="checkbox" class="sys04-row-check" ${isChecked ? 'checked' : ''} onchange="toggleGlobalSearchRowSelect('${escapeJsAttr(rowId)}', this.checked)"></td>`;
                return `
                    <tr class="${isChecked ? 'sys04-row-selected' : ''}">
                        ${checkCell}
                        <td class="mono">${r.yrNum}年 ${r.monthName}</td>
                        <td class="mono">${escapeHtml(r.date)}</td>
                        <td>${escapeHtml(r.sysCatName)}</td>
                        <td>${escapeHtml(r.itemCat)}</td>
                        <td>${payBadge}</td>
                        <td class="col-search-item">${lBadge}${escapeHtml(r.item)}</td>
                        <td class="mono ${amtCls}" style="text-align:right; font-weight:700;">${amtStr}</td>
                        <td style="text-align:center;">
                            <button type="button" class="btn-jump-edit" onclick="jumpToCellAndEdit(${r.yIdx}, ${r.mIdx}, '${r.key}', '${escapeJsAttr(r.sysCatName)}', ${r.originalIdx}, true, '${escapeJsAttr(r.ledgerId || activeLedgerId)}')">編輯</button>
                        </td>
                    </tr>
                `;
            }).join('') + (matches.length > globalSearchDisplayLimit ? `<tr><td colspan="9" style="text-align:center; color:var(--sage-muted); padding:10px;">目前顯示前 ${globalSearchDisplayLimit} 筆（共 ${matches.length} 筆） <button type="button" class="btn-sub" style="margin-left:8px;" onclick="loadMoreGlobalSearch(false)">載入更多 (+300 筆)</button> <button type="button" class="btn-sub" style="margin-left:4px;" onclick="loadMoreGlobalSearch(true)">顯示全部 (${matches.length} 筆)</button></td></tr>` : '');

            if (preserveScroll && wrapEl) {
                wrapEl.scrollTop = prevScrollTop;
            }
            updateSys04BatchBarUi();
        }


        /* ⚡ 全域搜尋勾選與批次修改引擎（支援主畫面 pushHistory 一鍵上一步還原） */
        function populateSys04BatchSelectors() {
            const paySel = document.getElementById('sys04BatchPay');
            if (paySel) {
                const srcPm = document.getElementById('inputPaymentMethod');
                if (typeof updatePaymentSelectOptions === 'function') updatePaymentSelectOptions();
                paySel.innerHTML = '<option value="__KEEP__">支付／收付方式（不變更）</option>' + (srcPm ? srcPm.innerHTML : '<option value="cash">💵 現金（未指定）</option><option value="transfer">🏦 轉帳（未指定）</option><option value="credit">💳 信用卡（未指定）</option>');
                paySel.value = '__KEEP__';
            }
            const catSel = document.getElementById('sys04BatchCat');
            if (catSel) {
                catSel.innerHTML = '<option value="__KEEP__">自訂分類（不變更）</option>';
                (customCategoryList || []).forEach(c => {
                    const opt = document.createElement('option');
                    opt.value = c;
                    opt.innerText = c;
                    catSel.appendChild(opt);
                });
                catSel.value = '__KEEP__';
            }
            const billSel = document.getElementById('sys04BatchBilling');
            if (billSel) {
                populateBillingMonthOptionsForSelect('sys04BatchBilling', '');
                const keepOpt = document.createElement('option');
                keepOpt.value = '__KEEP__';
                keepOpt.innerText = '歸屬帳期（不變更）';
                billSel.insertBefore(keepOpt, billSel.firstChild);
                billSel.value = '__KEEP__';
            }
            const dateEl = document.getElementById('sys04BatchDate');
            if (dateEl) dateEl.value = '';
        }

        function updateSys04BatchBarUi() {
            const selectableCount = lastGlobalSearchMatches.filter(r => !isMonthClosedForBucket(getLedgerBucket(r.ledgerId || activeLedgerId), r.yIdx, r.mIdx)).length;
            const count = selectedGlobalSearchIds.size;
            const totEl = document.getElementById('sys04BatchSelectableTotal');
            const cntEl = document.getElementById('sys04BatchSelectedCount');
            const appEl = document.getElementById('sys04BatchApplyNum');
            const ctrls = document.getElementById('sys04BatchControls');
            const master = document.getElementById('sys04BatchMasterCheck');
            if (totEl) totEl.innerText = selectableCount;
            if (cntEl) cntEl.innerText = `已勾選 ${count} 筆`;
            if (appEl) appEl.innerText = count;
            if (ctrls) ctrls.classList.toggle('is-visible', count > 0);
            if (master) {
                master.checked = selectableCount > 0 && count === selectableCount;
                master.indeterminate = count > 0 && count < selectableCount;
            }
            if (count === 0) cancelSys04BatchConfirm();
        }

        function toggleGlobalSearchRowSelect(rowId, checked) {
            if (checked) selectedGlobalSearchIds.add(rowId);
            else selectedGlobalSearchIds.delete(rowId);
            cancelSys04BatchConfirm();
            runGlobalSearch(true);
        }

        function toggleMasterGlobalSearchSelect(checked) {
            if (checked) selectAllGlobalSearchRows();
            else clearGlobalSearchSelection();
        }

        function selectAllGlobalSearchRows() {
            selectedGlobalSearchIds.clear();
            lastGlobalSearchMatches.forEach(r => {
                const rb = getLedgerBucket(r.ledgerId || activeLedgerId);
                if (!isMonthClosedForBucket(rb, r.yIdx, r.mIdx)) {
                    selectedGlobalSearchIds.add(`${r.ledgerId || activeLedgerId}@@${r.key}::${r.originalIdx}`);
                }
            });
            cancelSys04BatchConfirm();
            runGlobalSearch(true);
        }

        function clearGlobalSearchSelection() {
            selectedGlobalSearchIds.clear();
            cancelSys04BatchConfirm();
            runGlobalSearch(true);
        }

        function cancelSys04BatchConfirm() {
            const box = document.getElementById('sys04BatchConfirmBox');
            if (box) box.classList.remove('is-visible');
        }

        function requestSys04BatchConfirm() {
            if (selectedGlobalSearchIds.size === 0) {
                showToast('請先勾選至少一筆要修改的明細！', 'error');
                return;
            }
            const ledgerSel = document.getElementById('sys04BatchLedger');
            const paySel = document.getElementById('sys04BatchPay');
            const catSel = document.getElementById('sys04BatchCat');
            const billSel = document.getElementById('sys04BatchBilling');
            const dateEl = document.getElementById('sys04BatchDate');
            const changes = [];
            if (ledgerSel && ledgerSel.value !== '__KEEP__') changes.push(`帳本 → ${ledgerSel.options[ledgerSel.selectedIndex].text}`);
            if (paySel && paySel.value !== '__KEEP__') changes.push(`支付方式 → ${paySel.options[paySel.selectedIndex].text}`);
            if (catSel && catSel.value !== '__KEEP__') changes.push(`分類 → ${catSel.value}`);
            if (billSel && billSel.value !== '__KEEP__') changes.push(`帳期 → ${billSel.value.replace('-', '/')}`);
            if (dateEl && dateEl.value) changes.push(`日期 → ${dateEl.value}`);
            if (changes.length === 0) {
                showToast('請至少選擇一個要批次修改的欄位（目前皆為不變更）！', 'error');
                return;
            }
            const txt = document.getElementById('sys04BatchConfirmText');
            const box = document.getElementById('sys04BatchConfirmBox');
            if (txt) txt.innerText = `即將批次更新 ${selectedGlobalSearchIds.size} 筆明細：【${changes.join(' ｜ ')}】，確定執行？`;
            if (box) box.classList.add('is-visible');
        }

        function executeSys04BatchEdit() {
            if (selectedGlobalSearchIds.size === 0) return;
            syncActiveLedgerToStore();
            const ledgerVal = document.getElementById('sys04BatchLedger')?.value || '__KEEP__';
            const payVal = document.getElementById('sys04BatchPay')?.value || '__KEEP__';
            const catVal = document.getElementById('sys04BatchCat')?.value || '__KEEP__';
            const billVal = document.getElementById('sys04BatchBilling')?.value || '__KEEP__';
            const dateVal = document.getElementById('sys04BatchDate')?.value || '';

            const newCoord = billVal !== '__KEEP__' ? billingYmToCellCoord(billVal) : null;
            if (billVal !== '__KEEP__' && !newCoord) {
                showToast('目標歸屬帳期超出 99 年系統範圍！', 'error');
                return;
            }

            const payObj = payVal !== '__KEEP__' ? parsePaymentSelectValue(payVal) : null;
            const targets = Array.from(selectedGlobalSearchIds).map(id => {
                const atIdx = id.indexOf('@@');
                const lid = atIdx >= 0 ? id.slice(0, atIdx) : activeLedgerId;
                const rest = atIdx >= 0 ? id.slice(atIdx + 2) : id;
                const sep = rest.lastIndexOf('::');
                return { ledgerId: lid, key: rest.slice(0, sep), originalIdx: parseInt(rest.slice(sep + 2), 10) };
            }).filter(t => !isNaN(t.originalIdx)).sort((a, b) => {
                if (a.ledgerId !== b.ledgerId) return a.ledgerId.localeCompare(b.ledgerId);
                if (a.key !== b.key) return a.key.localeCompare(b.key);
                return b.originalIdx - a.originalIdx;
            });

            pushHistory();
            let updatedCount = 0;
            let skippedLocked = 0;
            let skippedAdjPay = 0;

            targets.forEach(({ ledgerId, key, originalIdx }) => {
                const m = key.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
                if (!m) return;
                const oldY = parseInt(m[1], 10);
                const oldM = parseInt(m[2], 10);
                const catIdx = parseInt(m[3], 10);
                const srcBucket = getLedgerBucket(ledgerId);
                if (isMonthClosedForBucket(srcBucket, oldY, oldM)) {
                    skippedLocked++;
                    return;
                }
                const destLedgerId = (ledgerVal !== '__KEEP__' && ledgers.some(l => l.id === ledgerVal)) ? ledgerVal : ledgerId;
                const destBucket = getLedgerBucket(destLedgerId);
                const destY = newCoord ? newCoord.yIdx : oldY;
                const destM = newCoord ? newCoord.mIdx : oldM;
                if (isMonthClosedForBucket(destBucket, destY, destM)) {
                    skippedLocked++;
                    return;
                }

                const list = srcBucket.detailsData && srcBucket.detailsData[key];
                if (!Array.isArray(list) || !list[originalIdx]) return;
                const rec = Object.assign({}, list[originalIdx]);
                const catObj = CATEGORIES[catIdx];

                if (payObj) {
                    if (supportsPaymentMethod(catObj)) {
                        rec.paymentMethod = payObj.paymentMethod;
                        if (payObj.cardId) rec.cardId = payObj.cardId; else delete rec.cardId;
                        if (payObj.cardName) rec.cardName = payObj.cardName; else delete rec.cardName;
                    } else {
                        skippedAdjPay++;
                    }
                }
                if (catVal !== '__KEEP__') rec.category = catVal;
                if (dateVal) rec.date = dateVal;
                if (billVal !== '__KEEP__') rec.billingMonth = billVal;

                const destKey = `Y${destY}_M${destM}_Cat${catIdx}`;
                if (destLedgerId !== ledgerId || destKey !== key) {
                    list.splice(originalIdx, 1);
                    if (list.length === 0) delete srcBucket.detailsData[key];
                    if (!destBucket.detailsData) destBucket.detailsData = {};
                    if (!destBucket.detailsData[destKey]) destBucket.detailsData[destKey] = [];
                    destBucket.detailsData[destKey].push(rec);
                } else {
                    list[originalIdx] = rec;
                }
                updatedCount++;
            });

            loadLedgerIntoActive(activeLedgerId, true);
            selectedGlobalSearchIds.clear();
            cancelSys04BatchConfirm();
            if (document.getElementById('sys04BatchLedger')) document.getElementById('sys04BatchLedger').value = '__KEEP__';
            if (document.getElementById('sys04BatchPay')) document.getElementById('sys04BatchPay').value = '__KEEP__';
            if (document.getElementById('sys04BatchCat')) document.getElementById('sys04BatchCat').value = '__KEEP__';
            if (document.getElementById('sys04BatchBilling')) document.getElementById('sys04BatchBilling').value = '__KEEP__';
            if (document.getElementById('sys04BatchDate')) document.getElementById('sys04BatchDate').value = '';

            calculateAndRender(true);
            runGlobalSearch(true);

            if (updatedCount > 0) {
                let msg = `✅ 已批次更新 ${updatedCount} 筆明細！`;
                if (skippedLocked > 0) msg += `（略過 ${skippedLocked} 筆已結帳）`;
                if (skippedAdjPay > 0) msg += `（${skippedAdjPay} 筆不支援支付方式）`;
                showToast(msg, 'success', 3200);
            } else {
                showToast('未套用任何修改（目標月份可能已結帳鎖定）。', 'error', 2800);
            }
        }

        function printGlobalSearchResults() {
            if (!lastGlobalSearchMatches || lastGlobalSearchMatches.length === 0) {
                showToast('目前沒有可列印的搜尋結果明細！', 'info');
                return;
            }

            const sheet = document.getElementById('searchPrintSheet');
            if (!sheet) return;

            const now = new Date();
            const printTimeStr = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

            const rowsHtml = lastGlobalSearchMatches.map((r, idx) => {
                const payText = r.hasPayment ? (r.payInfo ? r.payInfo.plainText : (r.pm === 'credit' ? '信用卡' : (r.pm === 'transfer' ? '轉帳' : '現金'))) : '-';
                const amtStr = r.allowNegative
                    ? `${r.amount >= 0 ? '+$' : '-$'}${Math.abs(r.amount).toLocaleString()}`
                    : `${r.isExpense ? '-$' : '+$'}${Math.abs(r.amount).toLocaleString()}`;
                const amtColor = (r.isExpense || r.amount < 0) ? '#b8334a' : '#28543d';

                return `
                    <tr>
                        <td style="text-align:center;" class="mono">${idx + 1}</td>
                        <td class="mono">${r.yrNum}/${String(r.mIdx + 1).padStart(2, '0')}</td>
                        <td class="mono">${escapeHtml(r.date)}</td>
                        <td>${escapeHtml(r.sysCatName)}</td>
                        <td>${escapeHtml(r.itemCat)}</td>
                        <td>${payText}</td>
                        <td>${escapeHtml(r.item)}</td>
                        <td class="mono" style="text-align:right; font-weight:700; color:${amtColor};">${amtStr}</td>
                    </tr>
                `;
            }).join('');

            const netSign = lastGlobalSearchMeta.netTotal >= 0 ? '+$' : '-$';
            sheet.innerHTML = `
                <div class="search-print-header">
                    <div class="search-print-title">SYS_04 個人現金流流水帳 — 全域搜尋明細對帳單</div>
                    <div class="search-print-meta">
                        <div><strong>列印時間：</strong>${printTimeStr} ｜ <strong>排序方式：</strong>${escapeHtml(lastGlobalSearchMeta.sortSummary)}</div>
                        <div><strong>篩選條件：</strong>${escapeHtml(lastGlobalSearchMeta.filterSummary)}</div>
                    </div>
                </div>
                <div class="search-print-summary">
                    <span>符合總筆數：${lastGlobalSearchMatches.length} 筆</span>
                    <span style="color:#28543d;">收入合計：+$${lastGlobalSearchMeta.incomeTotal.toLocaleString()}</span>
                    <span style="color:#b8334a;">支出合計：-$${lastGlobalSearchMeta.expenseTotal.toLocaleString()}</span>
                    <span>淨額合計：${netSign}${Math.abs(lastGlobalSearchMeta.netTotal).toLocaleString()}</span>
                </div>
                <table class="search-print-table">
                    <colgroup>
                        <col style="width: 5%;">
                        <col style="width: 9%;">
                        <col style="width: 12%;">
                        <col style="width: 14%;">
                        <col style="width: 12%;">
                        <col style="width: 9%;">
                        <col style="width: 26%;">
                        <col style="width: 13%;">
                    </colgroup>
                    <thead>
                        <tr>
                            <th style="text-align:center;">#</th>
                            <th>帳期</th>
                            <th>消費日期</th>
                            <th>流水帳科目</th>
                            <th>自訂分類</th>
                            <th>支付方式</th>
                            <th>明細說明</th>
                            <th style="text-align:right;">金額</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rowsHtml}
                    </tbody>
                </table>
            `;

            // 動態注入 A4 直式 @page 規則，列印完成後自動還原
            const pageStyleEl = document.createElement('style');
            pageStyleEl.id = 'tempSearchPortraitPageStyle';
            pageStyleEl.textContent = '@page { size: A4 portrait; margin: 12mm 10mm; }';
            document.head.appendChild(pageStyleEl);

            document.body.classList.add('printing-search-results');

            const cleanupPrintState = () => {
                document.body.classList.remove('printing-search-results');
                const st = document.getElementById('tempSearchPortraitPageStyle');
                if (st) st.remove();
                window.removeEventListener('afterprint', cleanupPrintState);
            };
            window.addEventListener('afterprint', cleanupPrintState);

            setTimeout(() => {
                window.print();
                setTimeout(cleanupPrintState, 1000);
            }, 80);
        }

        /* 📥 匯出搜尋結果 .CSV（含 UTF-8 BOM 防亂碼，輸出全部符合紀錄） */
        function exportGlobalSearchCsv() {
            if (!lastGlobalSearchMatches || lastGlobalSearchMatches.length === 0) {
                showToast('目前沒有可匯出的搜尋結果明細！', 'info');
                return;
            }

            const csvRows = [
                ["序號", "西元年", "月份", "消費日期", "歸屬帳期", "流水帳科目", "自訂分類", "支付方式", "明細說明", "金額"]
            ];

            lastGlobalSearchMatches.forEach((r, idx) => {
                const payText = r.hasPayment ? (r.payInfo ? r.payInfo.plainText : (r.pm === 'credit' ? '信用卡' : (r.pm === 'transfer' ? '轉帳' : '現金'))) : '-';
                const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
                csvRows.push([
                    idx + 1,
                    r.yrNum,
                    r.monthName,
                    r.date,
                    r.billingMonth,
                    r.sysCatName,
                    r.itemCat,
                    payText,
                    r.item,
                    r.signedAmount
                ].map(csvEscape));
            });

            const now = new Date();
            const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
            const csvContent = "\uFEFF" + csvRows.map(row => row.join(",")).join("\n");
            const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `SYS04_搜尋結果明細_${stamp}.csv`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            showToast(`已匯出搜尋結果 .CSV（共 ${lastGlobalSearchMatches.length} 筆明細）`, 'success', 2600);
        }

        /* 📋 一鍵複製搜尋結果表格文字（Tab 分隔格式，可直接貼上 Excel / Google 試算表） */
        function copyGlobalSearchTable() {
            if (!lastGlobalSearchMatches || lastGlobalSearchMatches.length === 0) {
                showToast('目前沒有可複製的搜尋結果明細！', 'info');
                return;
            }

            const lines = [
                ["序號", "年度/月份", "消費日期", "流水帳科目", "自訂分類", "支付方式", "明細說明", "金額"].join("\t")
            ];

            lastGlobalSearchMatches.forEach((r, idx) => {
                const payText = r.hasPayment ? (r.payInfo ? r.payInfo.plainText : (r.pm === 'credit' ? '信用卡' : (r.pm === 'transfer' ? '轉帳' : '現金'))) : '-';
                const cleanCell = (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ');
                lines.push([
                    idx + 1,
                    `${r.yrNum}年 ${r.monthName}`,
                    cleanCell(r.date),
                    cleanCell(r.sysCatName),
                    cleanCell(r.itemCat),
                    payText,
                    cleanCell(r.item),
                    r.signedAmount
                ].join("\t"));
            });

            const textPayload = lines.join("\n");
            const fallbackCopy = () => {
                const textarea = document.createElement('textarea');
                textarea.value = textPayload;
                textarea.style.position = 'fixed';
                textarea.style.left = '-9999px';
                document.body.appendChild(textarea);
                textarea.select();
                try {
                    document.execCommand('copy');
                    showToast(`已複製 ${lastGlobalSearchMatches.length} 筆搜尋明細表格（可直接貼上 Excel）`, 'success', 2600);
                } catch (err) {
                    showToast('複製失敗，請改用匯出 .CSV 功能', 'error');
                }
                document.body.removeChild(textarea);
            };
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                navigator.clipboard.writeText(textPayload).then(() => {
                    showToast(`已複製 ${lastGlobalSearchMatches.length} 筆搜尋明細表格（可直接貼上 Excel）`, 'success', 2600);
                }).catch(fallbackCopy);
            } else {
                fallbackCopy();
            }
        }

        function jumpToCellAndEdit(yIdx, mIdx, key, title, itemIndex = null, fromSearch = false, ledgerId = null) {
            if (ledgerId && ledgers.some(l => l.id === ledgerId)) {
                if (flowConsolidatedMode) flowConsolidatedMode = false;
                if (ledgerId !== activeLedgerId) {
                    loadLedgerIntoActive(ledgerId, false);
                    renderLedgerBarsUI();
                }
            } else if (flowConsolidatedMode) {
                flowConsolidatedMode = false;
                loadLedgerIntoActive(activeLedgerId, true);
                renderLedgerBarsUI();
            }
            if (isMonthClosed(yIdx, mIdx)) {
                showToast(`🔒 第 ${yIdx} 年度 ${MONTHS[mIdx]} 已「結帳」鎖定，無法編輯！請先至流水帳解鎖。`, 'error');
                return;
            }
            const startYearVal = parseInt(document.getElementById('startYear').value) || 2026;
            const editYearNum = startYearVal + (Number(yIdx) || 1) - 1;
            if (archivedLedgerYears[editYearNum]) {
                delete archivedLedgerYears[editYearNum];
                renderCurrentView();
            }
            if (!fromSearch) {
                closeGlobalSearchModal();
                closeCatDetailModal();
            }
            openModal(yIdx, mIdx, key, title);
            returnToSearchAfterEdit = !!fromSearch;

            if (itemIndex !== null && detailsData[key] && detailsData[key][itemIndex]) {
                startEdit(itemIndex);
                const amtInput = document.getElementById('inputAmount');
                if (amtInput) {
                    setTimeout(() => {
                        amtInput.focus();
                        amtInput.select();
                    }, 70);
                }
            }
        }

        /* -------------------------------------------------------------
           防抖動自動儲存（避免連續輸入重複序列化 99 年大 JSON）+ 廣播通知首頁
           ------------------------------------------------------------- */
        let storageLoadCorrupted = false;
        let saveDebounceTimer = null;

        function scheduleSaveToLocalStorage(forceSave = false) {
            if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
            saveDebounceTimer = setTimeout(() => {
                saveToLocalStorage(forceSave);
            }, 250);
        }

        function buildAnnualPnlSummaryForHub(bucket, startYr) {
            const out = {};
            try {
                if (typeof computeYearsDataForSingleLedger === 'function' && bucket) {
                    const sy = parseInt(startYr, 10) || new Date().getFullYear();
                    const yrs = computeYearsDataForSingleLedger(bucket, sy) || [];
                    yrs.forEach(y => {
                        const yrKey = y && (y.yearNum || y.year);
                        if (!yrKey) return;
                        out[String(yrKey)] = {
                            net: Math.round(Number(y.pnlYearTotalNet) || 0),
                            income: Math.round(Number(y.pnlYearTotalIncome) || 0),
                            expense: Math.round(Number(y.pnlYearTotalExpense) || 0)
                        };
                    });
                }
            } catch (e) {}
            return out;
        }

        async function saveToLocalStorage(forceSave = false) {
            if (saveDebounceTimer) {
                clearTimeout(saveDebounceTimer);
                saveDebounceTimer = null;
            }
            if (isReloadingFromExternalSync) return;
            if (storageLoadCorrupted && !forceSave) return;
            if (forceSave) storageLoadCorrupted = false;

            if (hasPendingRemoteSync && !forceSave) return;
            const multiLedgerPayload = buildSerializedMultiLedgerPayload();
            const defBucket = getLedgerBucket('default');
            const dataToSave = {
                schemaVersion: "5.0",
                _lastExternalSyncAt: lastKnownExternalSyncAt || 0,
                startYear: document.getElementById('startYear').value,
                initialCash: defBucket.initialCash,
                viewYearSelect: document.getElementById('viewYearSelect') ? document.getElementById('viewYearSelect').value : 1,
                viewRange: document.getElementById('viewRange').value,
                autoRollover: defBucket.autoRollover,
                autoWithhold: defBucket.autoWithhold,
                monthWithholdOverrides: defBucket.monthWithholdOverrides,
                currentViewMode, trendChartGranularity, groupCollapseState, collapsedYearsMap, archivedLedgerYears,
                customIncomeName1, customBackupName1, customBackupName2,
                customCategoryList, creditCards, transferBanks, cashAccounts,
                closedMonths: defBucket.closedMonths,
                detailsData: defBucket.detailsData,
                dailyNotes: defBucket.dailyNotes,
                dcaPlans: defBucket.dcaPlans || [],
                multiLedger: multiLedgerPayload,
                catStatsTimeFrame, catStatsSelectedYear, catStatsSelectedMonth, catStatsRangeStartYear, catStatsRangeEndYear, catStatsCenterYear, catStatsCenterMonth,
                catStatsDimension, catStatsPaymentFilter, paySplitCardMode, catStatsWithholdMode,
                calSelectedYear, calSelectedMonth,
                hiddenExpCategoriesByDim, hiddenIncCategoriesByDim,
                netWorthLinkConfig: (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.exportConfig === 'function') ? Sys04NetWorthSync.exportConfig() : undefined,
                annualPnlSummary: buildAnnualPnlSummaryForHub(defBucket, document.getElementById('startYear').value)
            };
            try {
                const serialized = JSON.stringify(dataToSave);
                let savedToIndexedDB = false;
                const appStorageDualWrite = !!(window.AppStorage && typeof AppStorage.getDualWriteMode === 'function' && AppStorage.getDualWriteMode());

                const curFp = computeDataFingerprint(dataToSave);
                const dataActuallyChanged = (curFp !== lastSavedDataFingerprint);
                lastSelfSaveAt = Date.now();

                if (!appStorageDualWrite) {
                    try { localStorage.setItem(STORAGE_KEY, serialized); } catch (lsErr) {}
                }

                if (window.AppStorage && typeof AppStorage.setItem === 'function') {
                    await AppStorage.setItem(STORAGE_KEY, serialized);
                    savedToIndexedDB = true;
                }

                lastSelfSaveAt = Date.now();
                lastSavedDataFingerprint = curFp;

                // 僅於實際帳務資料異動時通知首頁 index.html 與其他分頁，純切換檢視頁籤不觸發廣播
                if (dataActuallyChanged) {
                    broadcastDataUpdated();
                }

                const badge = document.getElementById('autosaveStatus');
                if (badge) {
                    const now = new Date();
                    const hh = String(now.getHours()).padStart(2, '0');
                    const mm = String(now.getMinutes()).padStart(2, '0');
                    const ss = String(now.getSeconds()).padStart(2, '0');
                    const engineLabel = savedToIndexedDB ? 'IndexedDB ' : '';
                    badge.innerHTML = `<i class="fa-solid fa-check"></i> 已自動儲存 (${engineLabel}${hh}:${mm}:${ss})`;
                    badge.style.color = '#a7f3d0';
                }
            } catch (e) {
                console.error("自動儲存異常：", e);
                const badge = document.getElementById('autosaveStatus');
                if (badge) {
                    badge.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> 儲存空間受限`;
                    badge.style.color = '#fca5a5';
                }
            }
        }

        async function loadFromLocalStorage() {
            const readKey = async (key) => {
                if (window.AppStorage && typeof AppStorage.getItem === 'function') {
                    const val = await AppStorage.getItem(key);
                    if (val !== null && val !== undefined) return val;
                }
                return localStorage.getItem(key);
            };

            let saved = await readKey(STORAGE_KEY);
            if (!saved) {
                for (let oldKey of LEGACY_STORAGE_KEYS) {
                    const oldData = await readKey(oldKey);
                    if (oldData) {
                        saved = oldData;
                        if (window.AppStorage && typeof AppStorage.setItem === 'function') {
                            await AppStorage.setItem(STORAGE_KEY, saved);
                        }
                        try { localStorage.setItem(STORAGE_KEY, saved); } catch (lsErr) {}
                        break;
                    }
                }
            }
            if (!saved) return false;
            try {
                const parsed = (typeof saved === 'object') ? saved : JSON.parse(saved);
                if (parsed && Number(parsed._lastExternalSyncAt) > 0) {
                    lastKnownExternalSyncAt = Math.max(lastKnownExternalSyncAt, Number(parsed._lastExternalSyncAt));
                }
                if (parsed.startYear) document.getElementById('startYear').value = parsed.startYear;
                if (parsed.initialCash !== undefined) document.getElementById('initialCash').value = parsed.initialCash;
                if (parsed.viewRange !== undefined) {
                    let vr = parseInt(parsed.viewRange);
                    if (!isNaN(vr) && vr >= 1 && vr <= MAX_YEARS) document.getElementById('viewRange').value = vr;
                }
                if (parsed.autoRollover !== undefined) document.getElementById('autoRollover').checked = parsed.autoRollover;
                if (parsed.autoWithhold !== undefined) document.getElementById('autoWithhold').checked = parsed.autoWithhold;
                if (parsed.monthWithholdOverrides) monthWithholdOverrides = parsed.monthWithholdOverrides;
                if (parsed.customIncomeName1) customIncomeName1 = parsed.customIncomeName1;
                if (parsed.customBackupName1) customBackupName1 = parsed.customBackupName1;
                if (parsed.customBackupName2) customBackupName2 = parsed.customBackupName2;
                if (parsed.customCategoryList) customCategoryList = parsed.customCategoryList;
                ensureBuiltinDividendCategory();
                if (Array.isArray(parsed.creditCards)) creditCards = parsed.creditCards;
                if (Array.isArray(parsed.transferBanks)) transferBanks = parsed.transferBanks;
                if (Array.isArray(parsed.cashAccounts)) cashAccounts = parsed.cashAccounts;
                if (parsed.closedMonths) closedMonths = parsed.closedMonths;
                if (parsed.groupCollapseState) groupCollapseState = Object.assign({}, parsed.groupCollapseState);
                if (parsed.collapsedYearsMap) collapsedYearsMap = Object.assign({}, parsed.collapsedYearsMap);
                if (parsed.archivedLedgerYears) archivedLedgerYears = Object.assign({}, parsed.archivedLedgerYears);
                if (parsed.currentViewMode) currentViewMode = parsed.currentViewMode;
                if (parsed.trendChartGranularity) trendChartGranularity = parsed.trendChartGranularity;
                if (parsed.catStatsTimeFrame) catStatsTimeFrame = parsed.catStatsTimeFrame;
                if (parsed.catStatsSelectedYear) catStatsSelectedYear = parseInt(parsed.catStatsSelectedYear) || 1;
                if (parsed.catStatsSelectedMonth !== undefined) catStatsSelectedMonth = parseInt(parsed.catStatsSelectedMonth) || 0;
                if (parsed.catStatsRangeStartYear) catStatsRangeStartYear = parseInt(parsed.catStatsRangeStartYear) || 1;
                if (parsed.catStatsRangeEndYear) catStatsRangeEndYear = parseInt(parsed.catStatsRangeEndYear) || 1;
                if (parsed.catStatsCenterYear) catStatsCenterYear = parseInt(parsed.catStatsCenterYear) || 1;
                if (parsed.catStatsCenterMonth !== undefined) catStatsCenterMonth = parseInt(parsed.catStatsCenterMonth) || 0;
                if (parsed.catStatsDimension) catStatsDimension = parsed.catStatsDimension;
                if (parsed.catStatsPaymentFilter) catStatsPaymentFilter = parsed.catStatsPaymentFilter;
                if (parsed.paySplitCardMode) paySplitCardMode = parsed.paySplitCardMode;
                if (parsed.catStatsWithholdMode) catStatsWithholdMode = parsed.catStatsWithholdMode;
                if (parsed.calSelectedYear) calSelectedYear = parseInt(parsed.calSelectedYear) || 1;
                if (parsed.calSelectedMonth !== undefined) calSelectedMonth = parseInt(parsed.calSelectedMonth) || 0;
                if (parsed.hiddenExpCategoriesByDim) hiddenExpCategoriesByDim = Object.assign({ category: {}, account_item: {}, account_group: {}, payment_method: {} }, parsed.hiddenExpCategoriesByDim);
                else if (parsed.hiddenExpCategoriesMap) hiddenExpCategoriesByDim.category = Object.assign({}, parsed.hiddenExpCategoriesMap);
                if (parsed.hiddenIncCategoriesByDim) hiddenIncCategoriesByDim = Object.assign({ category: {}, account_item: {}, account_group: {}, payment_method: {} }, parsed.hiddenIncCategoriesByDim);
                else if (parsed.hiddenIncCategoriesMap) hiddenIncCategoriesByDim.category = Object.assign({}, parsed.hiddenIncCategoriesMap);

                hydrateMultiLedgerFromParsed(parsed);
                if (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.hydrateConfig === 'function') {
                    Sys04NetWorthSync.hydrateConfig(parsed.netWorthLinkConfig || null);
                }
                targetViewYear = parseInt(parsed.viewYearSelect) || 1;
                return true;
            } catch (e) {
                console.error("讀取快取失敗", e);
                storageLoadCorrupted = true;
                return false;
            }
        }

        function updateYearOptions() {
            const startYear = parseInt(document.getElementById('startYear').value) || 2026;
            const select = document.getElementById('viewYearSelect');
            if (select) {
                const currentVal = targetViewYear || parseInt(select.value) || 1;
                select.innerHTML = '';
                for (let y = 1; y <= MAX_YEARS; y++) {
                    const opt = document.createElement('option');
                    opt.value = y;
                    opt.innerText = `${startYear + (y - 1)} 年 (第 ${y} 年)`;
                    select.appendChild(opt);
                }
                select.value = (currentVal && currentVal <= MAX_YEARS) ? currentVal : 1;
                targetViewYear = parseInt(select.value) || 1;
            }
        }

        function getCategoryTotal(key) {
            if (!detailsData || !detailsData[key]) return 0;
            return (detailsData[key] || []).reduce((sum, item) => sum + Math.round(Number(item.amount) || 0), 0);
        }

        function hasCategoryDetails(key) {
            return !!(detailsData && detailsData[key] && detailsData[key].length > 0);
        }

        function getCategoryDetailsHtml(key, isRollover = false) {
            if (isRollover) return "<span style='color:#93c5fd;'>[自動承接上月存量餘額]</span>";
            const matchCat = key ? key.match(/_Cat(\d+)$/) : null;
            const catIdx = matchCat ? parseInt(matchCat[1], 10) : -1;
            const showPayTag = catIdx >= 0 && supportsPaymentMethod(CATEGORIES[catIdx]);

            const entries = [];
            if (isViewingConsolidatedFlow()) {
                const effIds = getEffectiveReportLedgerIds();
                effIds.forEach(lid => {
                    const b = getLedgerBucket(lid);
                    const meta = getLedgerMeta(lid);
                    const arr = (b.detailsData && b.detailsData[key]) ? b.detailsData[key] : [];
                    arr.forEach(item => entries.push({ item, ledgerName: meta.name, ledgerIcon: meta.icon }));
                });
            } else {
                const arr = (detailsData && detailsData[key]) ? detailsData[key] : [];
                arr.forEach(item => entries.push({ item, ledgerName: null, ledgerIcon: null }));
            }
            if (entries.length === 0) return "無明細紀錄";

            return entries.map(({ item, ledgerName, ledgerIcon }) => {
                const amt = Math.round(Number(item.amount) || 0);
                const lTag = ledgerName ? `[${escapeHtml(ledgerIcon || '')}${escapeHtml(ledgerName)}] ` : '';
                const catTag = item.category ? `[${escapeHtml(item.category)}] ` : '';
                const payInfo = showPayTag ? resolvePaymentInfo(item, catIdx) : null;
                const pmTag = payInfo ? (payInfo.pm === 'credit' ? (payInfo.cardName ? `💳${escapeHtml(payInfo.cardName)} ` : '💳') : (payInfo.pm === 'transfer' ? (payInfo.bankName ? `🏦${escapeHtml(payInfo.bankName)} ` : '🏦') : (payInfo.bankName ? `💵${escapeHtml(payInfo.bankName)} ` : '💵'))) : '';
                return `${lTag}${escapeHtml((item.date || '').slice(5))} ${pmTag}${catTag}${escapeHtml(item.item || '')}: ${amt < 0 ? '-$' : '$'}${Math.abs(amt).toLocaleString()}`;
            }).join('<br>');
        }

        /* -------------------------------------------------------------
           🗓️ 農曆轉換與台灣國定/民俗節日計算引擎
           ------------------------------------------------------------- */
        const LUNAR_DAY_NAMES = [
            "", "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
            "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
            "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十"
        ];
        const LUNAR_MONTH_NAMES = [
            "", "正月", "二月", "三月", "四月", "五月", "六月",
            "七月", "八月", "九月", "十月", "十一月", "十二月"
        ];

        const lunarIntlFormatter = new Intl.DateTimeFormat('zh-TW-u-ca-chinese', {
            month: 'numeric',
            day: 'numeric'
        });

        function getLunarInfo(year, monthIdx, day) {
            try {
                const d = new Date(year, monthIdx, day);
                const parts = lunarIntlFormatter.formatToParts(d);
                let rawMonth = '';
                let dayNum = 1;
                parts.forEach(p => {
                    if (p.type === 'month') rawMonth = p.value;
                    if (p.type === 'day') dayNum = parseInt(p.value, 10) || 1;
                });

                const parseChineseLunarMonth = (mStr) => {
                    const clean = String(mStr || '').replace(/閏/g, '').trim();
                    const num = parseInt(clean.replace(/[^0-9]/g, ''), 10);
                    if (!isNaN(num) && num >= 1 && num <= 12) return num;
                    const map = {
                        '正月': 1, '一月': 1, '二月': 2, '三月': 3, '四月': 4,
                        '五月': 5, '六月': 6, '七月': 7, '八月': 8, '九月': 9,
                        '十月': 10, '十一月': 11, '冬月': 11, '十二月': 12, '臘月': 12
                    };
                    return map[clean] || 1;
                };

                const isLeap = rawMonth.includes('閏');
                const monthNum = parseChineseLunarMonth(rawMonth);
                const monthText = (isLeap ? '閏' : '') + (LUNAR_MONTH_NAMES[monthNum] || rawMonth);
                const dayText = LUNAR_DAY_NAMES[dayNum] || String(dayNum);

                const tomorrow = new Date(year, monthIdx, day + 1);
                const tParts = lunarIntlFormatter.formatToParts(tomorrow);
                let tRawMonth = '';
                let tDayNum = 0;
                tParts.forEach(p => {
                    if (p.type === 'month') tRawMonth = p.value;
                    if (p.type === 'day') tDayNum = parseInt(p.value, 10) || 0;
                });
                const tMonthNum = parseChineseLunarMonth(tRawMonth);
                const isEve = (!tRawMonth.includes('閏') && tMonthNum === 1 && tDayNum === 1);

                return {
                    monthNum, dayNum, isLeap, monthText, dayText,
                    displayLabel: dayNum === 1 ? monthText : dayText,
                    fullLabel: `${monthText}${dayText}`,
                    isEve
                };
            } catch (e) {
                return { monthNum: 1, dayNum: 1, isLeap: false, monthText: '', dayText: '', displayLabel: '', fullLabel: '', isEve: false };
            }
        }

        function getQingmingDay(year) {
            const y = year % 100;
            if (year >= 2000 && year <= 2099) {
                return Math.floor(y * 0.2422 + 4.81) - Math.floor(y / 4);
            }
            return 5;
        }

        function getTaiwanHolidays(year, monthIdx, day, lunarInfo) {
            const m = monthIdx + 1;
            const holidays = [];

            if (m === 1 && day === 1) holidays.push({ name: '元旦', isStatutory: true });
            if (m === 2 && day === 28) holidays.push({ name: '和平紀念日', isStatutory: true });
            if (m === 4 && day === 4) holidays.push({ name: '兒童節', isStatutory: true });
            if (m === 4 && day === getQingmingDay(year)) holidays.push({ name: '清明節', isStatutory: true });
            if (m === 5 && day === 1) holidays.push({ name: '勞動節', isStatutory: true });
            if (m === 10 && day === 10) holidays.push({ name: '國慶日', isStatutory: true });

            if (lunarInfo.isEve) holidays.push({ name: '除夕', isStatutory: true });
            if (!lunarInfo.isLeap) {
                if (lunarInfo.monthNum === 1 && lunarInfo.dayNum === 1) holidays.push({ name: '春節', isStatutory: true });
                if (lunarInfo.monthNum === 1 && lunarInfo.dayNum === 2) holidays.push({ name: '初二', isStatutory: true });
                if (lunarInfo.monthNum === 1 && lunarInfo.dayNum === 3) holidays.push({ name: '初三', isStatutory: true });
                if (lunarInfo.monthNum === 1 && lunarInfo.dayNum === 15) holidays.push({ name: '元宵節', isStatutory: false });
                if (lunarInfo.monthNum === 5 && lunarInfo.dayNum === 5) holidays.push({ name: '端午節', isStatutory: true });
                if (lunarInfo.monthNum === 7 && lunarInfo.dayNum === 7) holidays.push({ name: '七夕', isStatutory: false });
                if (lunarInfo.monthNum === 7 && lunarInfo.dayNum === 15) holidays.push({ name: '中元節', isStatutory: false });
                if (lunarInfo.monthNum === 8 && lunarInfo.dayNum === 15) holidays.push({ name: '中秋節', isStatutory: true });
                if (lunarInfo.monthNum === 9 && lunarInfo.dayNum === 9) holidays.push({ name: '重陽節', isStatutory: false });
            }

            if (m === 5) {
                const dow = new Date(year, monthIdx, day).getDay();
                if (dow === 0 && day >= 8 && day <= 14) holidays.push({ name: '母親節', isStatutory: false });
            }
            if (m === 8 && day === 8) holidays.push({ name: '父親節', isStatutory: false });

            return holidays;
        }

        function addDailyNote(dateKey, inputId) {
            const coord = billingYmToCellCoord(dateKey.slice(0, 7));
            if (coord && isMonthClosed(coord.yIdx, coord.mIdx)) {
                showToast(`🔒 第 ${coord.yIdx} 年度 ${MONTHS[coord.mIdx]} 已「結帳」鎖定，無法新增每日備註！`, 'error');
                return;
            }
            const inputEl = document.getElementById(inputId);
            if (!inputEl) return;
            const text = inputEl.value.trim();
            if (!text) return;

            pushHistory();
            if (!dailyNotes[dateKey]) dailyNotes[dateKey] = [];
            dailyNotes[dateKey].push(text);
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function deleteDailyNote(dateKey, noteIdx) {
            const coord = billingYmToCellCoord(dateKey.slice(0, 7));
            if (coord && isMonthClosed(coord.yIdx, coord.mIdx)) {
                showToast(`🔒 第 ${coord.yIdx} 年度 ${MONTHS[coord.mIdx]} 已「結帳」鎖定，無法刪除每日備註！`, 'error');
                return;
            }
            if (!dailyNotes[dateKey]) return;
            pushHistory();
            dailyNotes[dateKey].splice(noteIdx, 1);
            if (dailyNotes[dateKey].length === 0) delete dailyNotes[dateKey];
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function getDailyCalendarData(yIdx, mIdx) {
            const baseStartYear = parseInt(document.getElementById('startYear').value) || 2026;
            const curCalYear = baseStartYear + (yIdx - 1);
            const curBillingYm = `${curCalYear}-${String(mIdx + 1).padStart(2, '0')}`;
            const daysInMonth = new Date(curCalYear, mIdx + 1, 0).getDate();
            const firstDayOfWeek = new Date(curCalYear, mIdx, 1).getDay();

            const dailyMap = {};
            for (let d = 1; d <= daysInMonth; d++) {
                const dateKey = `${curCalYear}-${String(mIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                const lunar = getLunarInfo(curCalYear, mIdx, d);
                const holidays = getTaiwanHolidays(curCalYear, mIdx, d, lunar);
                dailyMap[dateKey] = {
                    dayNum: d, dateStr: dateKey, lunar, holidays,
                    totalExpense: 0, totalIncome: 0, expenseItems: [], incomeItems: []
                };
            }

            let billingMonthTotalExpense = 0;
            let billingMonthTotalIncome = 0;
            let prevMonthCreditTotal = 0;
            const prevMonthCreditItems = [];

            const scopeLedgerIds = getEffectiveReportLedgerIds();
            const showLedgerTag = shouldShowLedgerBadges();

            scopeLedgerIds.forEach(lid => {
                const bucket = getLedgerBucket(lid);
                const bDetails = bucket.detailsData || {};
                Object.keys(bDetails).forEach(key => {
                    const match = key.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
                    if (!match) return;
                    const ty = parseInt(match[1], 10);
                    const tm = parseInt(match[2], 10);
                    const catIdx = parseInt(match[3], 10);
                    const catObj = CATEGORIES[catIdx];
                    if (!catObj) return;
                    if (catIdx === 9 && isAutoWithholdActiveForBucket(bucket, baseStartYear, ty, tm)) return;

                    const tCalYear = baseStartYear + (ty - 1);
                    const defaultBillingYm = `${tCalYear}-${String(tm + 1).padStart(2, '0')}`;
                    const list = bDetails[key] || [];
                    const defaultName = getAccountItemDisplayName(catIdx);

                    list.forEach(item => {
                        const amt = Math.round(Number(item.amount) || 0);
                        const dStr = (item.date || '').slice(0, 10);
                        const itemBillingYm = item.billingMonth || defaultBillingYm;
                        const payInfo = supportsPaymentMethod(catObj) ? resolvePaymentInfo(item, catIdx) : null;

                        if (ty === yIdx && tm === mIdx) {
                            if (catObj.isExpense) {
                                billingMonthTotalExpense += Math.abs(amt);
                                if (!dailyMap[dStr]) {
                                    prevMonthCreditTotal += Math.abs(amt);
                                    prevMonthCreditItems.push({
                                        date: dStr || '未填日期',
                                        category: item.category || defaultName,
                                        sysCatName: defaultName,
                                        item: item.item || '未填寫項目',
                                        amount: Math.abs(amt),
                                        payInfo,
                                        ledgerId: lid,
                                        showLedgerTag
                                    });
                                }
                            } else if (!catObj.allowNegative) {
                                billingMonthTotalIncome += Math.abs(amt);
                            }
                        }

                        if (dailyMap[dStr]) {
                            const isCrossBilling = (itemBillingYm !== curBillingYm);
                            const billingMonthNum = parseInt(itemBillingYm.split('-')[1], 10);
                            const billingYearNum = parseInt(itemBillingYm.split('-')[0], 10);
                            const billingLabel = isCrossBilling
                                ? (billingYearNum !== curCalYear ? `${billingYearNum}/${billingMonthNum}月帳` : `${billingMonthNum}月帳`)
                                : '';

                            const entry = {
                                category: item.category || defaultName,
                                item: item.item || '未填寫項目',
                                amount: Math.abs(amt),
                                catKey: key,
                                catName: defaultName,
                                billingMonth: itemBillingYm,
                                isCrossBilling,
                                billingLabel,
                                payInfo,
                                ledgerId: lid,
                                showLedgerTag
                            };

                            if (catObj.isExpense) {
                                if (!isCrossBilling) dailyMap[dStr].totalExpense += Math.abs(amt);
                                dailyMap[dStr].expenseItems.push(entry);
                            } else if (!catObj.allowNegative) {
                                if (!isCrossBilling) dailyMap[dStr].totalIncome += Math.abs(amt);
                                dailyMap[dStr].incomeItems.push(entry);
                            }
                        }
                    });
                });
            });

            prevMonthCreditItems.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
            return { curCalYear, monthIdx: mIdx, daysInMonth, firstDayOfWeek, dailyMap, billingMonthTotalExpense, billingMonthTotalIncome, prevMonthCreditTotal, prevMonthCreditItems };
        }

        let calDetailMode = (function() {
            try { return localStorage.getItem('sys04_cal_detail_mode') || 'detail'; } catch (e) { return 'detail'; }
        })();
        let calLayoutMode = (function() {
            try {
                const saved = localStorage.getItem('sys04_cal_layout_mode');
                if (saved === 'flow5' || saved === 'grid7') return saved;
                if (saved === 'flow2') {
                    localStorage.setItem('sys04_cal_layout_mode', 'flow5');
                    return 'flow5';
                }
            } catch (e) {}
            return 'flow5';
        })();
        let calOnlySpend = (function() {
            try { return localStorage.getItem('sys04_cal_only_spend') === '1'; } catch (e) { return false; }
        })();
        let pnlUnitWanMode = (function() {
            try { return localStorage.getItem('sys04_pnl_unit_wan') === '1'; } catch (e) { return false; }
        })();
        function toggleCalLayoutMode() {
            calLayoutMode = (calLayoutMode === 'flow5') ? 'grid7' : 'flow5';
            try { localStorage.setItem('sys04_cal_layout_mode', calLayoutMode); } catch (e) {}
            renderCurrentView();
        }
        function toggleCalOnlySpend() {
            calOnlySpend = !calOnlySpend;
            try { localStorage.setItem('sys04_cal_only_spend', calOnlySpend ? '1' : '0'); } catch (e) {}
            renderCurrentView();
        }
        function togglePnlWanUnit() {
            pnlUnitWanMode = !pnlUnitWanMode;
            try { localStorage.setItem('sys04_pnl_unit_wan', pnlUnitWanMode ? '1' : '0'); } catch (e) {}
            renderCurrentView();
            setTimeout(applyPnlWanUnitFormatToTables, 20);
        }
        function applyPnlWanUnitFormatToTables() {
            if (!pnlUnitWanMode) return;
            document.querySelectorAll('.single-pnl-aligned td.mono, .single-assets-aligned td.mono, .multi-pnl-table td.mono').forEach(td => {
                if (td.dataset.wanApplied === '1') return;
                const raw = td.textContent.trim();
                if (!raw || raw === '-' || raw.includes('%') || raw.includes('萬')) return;
                const m = raw.match(/^([+-]?\$?)([\d,]+)$/);
                if (!m) return;
                const num = parseInt(m[2].replace(/,/g, ''), 10);
                if (!isFinite(num) || Math.abs(num) < 10000) return;
                td.title = td.title || raw;
                td.textContent = `${m[1]}${(num / 10000).toLocaleString('zh-TW', { maximumFractionDigits: 1 })}萬`;
                td.dataset.wanApplied = '1';
            });
        }
        function toggleMobParamsPanel() {
            const box = document.getElementById('sys04DockRowParams');
            const icon = document.getElementById('btnMobParamsToggleIcon');
            if (!box) return;
            const collapsed = box.classList.toggle('is-mob-collapsed');
            if (icon) icon.textContent = collapsed ? '▾' : '▴';
            try { localStorage.setItem('sys04_mob_params_collapsed', collapsed ? '1' : '0'); } catch (e) {}
        }
        function toggleCalDetailMode() {
            calDetailMode = (calDetailMode === 'detail') ? 'compact' : 'detail';
            try { localStorage.setItem('sys04_cal_detail_mode', calDetailMode); } catch (e) {}
            renderCurrentView();
        }
        function changeCalMonth(delta) {
            calSelectedMonth += delta;
            if (calSelectedMonth < 0) {
                calSelectedMonth = 11;
                calSelectedYear = Math.max(1, calSelectedYear - 1);
            } else if (calSelectedMonth > 11) {
                calSelectedMonth = 0;
                calSelectedYear = Math.min(MAX_YEARS, calSelectedYear + 1);
            }
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function buildCalKpiPopoverRowsHtml(items, showCard = false, showSrc = false, emptyMsg = '本月尚無歸屬當期之開銷項目') {
            if (!items || items.length === 0) return `<div style="color:var(--sage-muted); padding:4px 0;">${emptyMsg}</div>`;
            const visible = items;
            const rest = 0;
            const rows = visible.map(it => {
                const lPill = (shouldShowLedgerBadges() && it.ledgerId) ? renderLedgerMiniBadge(it.ledgerId, true) : '';
                const srcTag = showSrc && it.srcLabel ? `<span class="kpi-credit-src-tag ${it.srcType}" style="flex-shrink:0;">${it.srcLabel}</span>` : '';
                const cardTag = showCard && it.payInfo && it.payInfo.cardName ? `<span class="pay-badge-credit" style="font-size:9.5px; padding:0 3px; flex-shrink:0;">${escapeHtml(it.payInfo.cardName)}</span>` : '';
                return `
                    <div class="cal-pop-item">
                        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:235px; display:inline-flex; align-items:center; gap:3px;">
                            <span class="mono" style="color:var(--sage-muted); font-size:10.5px; flex-shrink:0;">${escapeHtml((it.date || '').slice(5))}</span>
                            ${lPill}${srcTag}<span class="cat-color-badge" style="background-color:${getCategoryColor(it.category, false)}; flex-shrink:0;"></span>${cardTag}
                            <span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(it.item)}</span>
                        </span>
                        <span class="mono expense-text">-$${(Number(it.amount) || 0).toLocaleString()}</span>
                    </div>
                `;
            }).join('');
            const moreHint = rest > 0 ? `<div class="cal-pop-more-hint">…其餘 ${rest} 筆，點擊卡片展開或放大分頁檢視</div>` : '';
            return rows + moreHint;
        }

        function buildCalKpiDrawerHtml(kind) {
            const store = window.__sys04CalKpiStore && window.__sys04CalKpiStore[kind];
            if (!store || !store.items || store.items.length === 0) {
                return '<div style="color:var(--sage-muted);">本月尚無明細項目</div>';
            }
            const showCard = (kind === 'prev' || kind === 'actual');
            const showSrc = (kind === 'actual');
            const allItems = store.items;
            const filtered = (store.ledgerFilter && store.ledgerFilter !== 'ALL')
                ? allItems.filter(it => (it.ledgerId || activeLedgerId) === store.ledgerFilter)
                : allItems;
            const limit = store.limit || 30;
            const visible = filtered.slice(0, limit);
            const rest = filtered.length - visible.length;

            let toolbarHtml = '';
            const needLedgerPills = shouldShowLedgerBadges() && allItems.length > 20;
            const ledgerCounts = {};
            allItems.forEach(it => {
                const lid = it.ledgerId || activeLedgerId;
                ledgerCounts[lid] = (ledgerCounts[lid] || 0) + 1;
            });
            const distinctLedgers = Object.keys(ledgerCounts);
            if (needLedgerPills || allItems.length > 10) {
                const pills = (needLedgerPills && distinctLedgers.length > 1)
                    ? `<button type="button" class="kpi-drawer-mini-btn ${store.ledgerFilter === 'ALL' ? 'active' : ''}" onclick="setCalKpiDrawerLedger('${kind}','ALL')">全部(${allItems.length})</button>` +
                      distinctLedgers.map(lid => {
                          const lObj = getLedgerMeta(lid);
                          return `<button type="button" class="kpi-drawer-mini-btn ${store.ledgerFilter === lid ? 'active' : ''}" onclick="setCalKpiDrawerLedger('${kind}','${escapeJsAttr(lid)}')">${escapeHtml(lObj ? lObj.name : lid)}(${ledgerCounts[lid]})</button>`;
                      }).join('')
                    : `<span style="font-size:10.5px; color:var(--sage-muted);">共 ${filtered.length} 筆</span>`;
                toolbarHtml = `
                    <div class="kpi-drawer-toolbar">
                        <div style="display:flex; gap:3px; flex-wrap:wrap; align-items:center;">${pills}</div>
                        <button type="button" class="kpi-drawer-mini-btn" onclick="openCalKpiDetailModal('${kind}')" title="開啟寬版分頁明細視窗">🔍 放大分頁</button>
                    </div>
                `;
            }

            const rowsHtml = visible.map(it => {
                const lPill = (shouldShowLedgerBadges() && it.ledgerId) ? renderLedgerMiniBadge(it.ledgerId, true) : '';
                const srcTag = showSrc && it.srcLabel ? `<span class="kpi-credit-src-tag ${it.srcType}" style="flex-shrink:0;">${it.srcLabel}</span>` : '';
                const cardTag = showCard && it.payInfo && it.payInfo.cardName ? `<span class="pay-badge-credit" style="font-size:9.5px; padding:0 3px; flex-shrink:0;">${escapeHtml(it.payInfo.cardName)}</span>` : '';
                const lObj = it.ledgerId ? getLedgerMeta(it.ledgerId) : null;
                const tip = `${lObj ? '[' + lObj.name + '] ' : ''}${it.date || ''} [${it.category || ''}] ${it.item || ''}`;
                return `
                    <div class="kpi-credit-row">
                        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:195px; display:inline-flex; align-items:center; gap:3px;" title="${escapeHtml(tip)}">
                            <span class="mono" style="color:var(--sage-muted); font-size:10px; flex-shrink:0;">${escapeHtml((it.date || '').slice(5))}</span>
                            ${lPill}${srcTag}${cardTag}<span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(it.item)}</span>
                        </span>
                        <span class="mono expense-text" style="font-weight:700; flex-shrink:0;">-$${(Number(it.amount) || 0).toLocaleString()}</span>
                    </div>
                `;
            }).join('');

            const moreBtn = rest > 0
                ? `<button type="button" class="kpi-drawer-more-btn" onclick="loadMoreCalKpiDrawer('${kind}')">載入更多（剩餘 ${rest} 筆，一次 +30 筆）</button>`
                : '';

            return toolbarHtml + rowsHtml + moreBtn;
        }

        function refreshCalKpiDrawerDom(kind) {
            const idMap = { est: 'estExpenseDrawer', prev: 'prevCreditDrawer', actual: 'actualCreditDrawer' };
            const el = document.getElementById(idMap[kind]);
            if (el) el.innerHTML = buildCalKpiDrawerHtml(kind);
        }

        function setCalKpiDrawerLedger(kind, lid) {
            const store = window.__sys04CalKpiStore && window.__sys04CalKpiStore[kind];
            if (!store) return;
            store.ledgerFilter = lid;
            store.limit = 30;
            refreshCalKpiDrawerDom(kind);
        }

        function loadMoreCalKpiDrawer(kind) {
            const store = window.__sys04CalKpiStore && window.__sys04CalKpiStore[kind];
            if (!store) return;
            store.limit = (store.limit || 30) + 30;
            refreshCalKpiDrawerDom(kind);
        }

        function openCalKpiDetailModal(kind) {
            const store = window.__sys04CalKpiStore && window.__sys04CalKpiStore[kind];
            if (!store || !store.items) return;
            const startYearVal = parseInt(document.getElementById('startYear').value) || 2026;
            const mapped = store.items.map(it => {
                const d = it.date || '';
                const parts = d.split('-');
                const yrNum = parseInt(parts[0], 10) || (startYearVal + calSelectedYear - 1);
                const moNum = parseInt(parts[1], 10) || (calSelectedMonth + 1);
                const yIdx = (yrNum - startYearVal) + 1;
                const mIdx = moNum - 1;
                const pm = it.payInfo ? it.payInfo.pm : 'cash';
                const cardName = it.payInfo ? (it.payInfo.cardName || '') : '';
                const bankName = it.payInfo ? (it.payInfo.bankName || '') : '';
                return {
                    yearNum: yrNum,
                    monthNum: moNum,
                    monthName: MONTHS[mIdx] || `${moNum}月`,
                    date: d || '-',
                    item: `${it.srcLabel ? '[' + it.srcLabel + '] ' : ''}${it.category ? '[' + it.category + '] ' : ''}${it.item || '-'}`,
                    amount: Number(it.amount) || 0,
                    pm,
                    cardName,
                    bankName,
                    yIdx: (yIdx >= 1 && yIdx <= MAX_YEARS) ? yIdx : null,
                    mIdx: (mIdx >= 0 && mIdx <= 11) ? mIdx : null,
                    cellKey: it.catKey || null,
                    cellTitle: it.catName || it.category || '',
                    ledgerId: it.ledgerId || activeLedgerId,
                    showLedgerTag: shouldShowLedgerBadges()
                };
            });
            catDetailModalState = {
                type: 'exp',
                catName: store.title,
                items: mapped,
                sortKey: 'date',
                sortDir: 'asc',
                ledgerFilter: store.ledgerFilter || 'ALL',
                keyword: '',
                page: 1,
                pageSize: 30
            };
            renderCatDetailModalTable();
            document.getElementById('catDetailViewModal').style.display = 'flex';
        }

        function toggleEstExpenseDrawer() {
            const drawer = document.getElementById('estExpenseDrawer');
            const arrow = document.getElementById('estExpenseArrow');
            if (!drawer) return;
            drawer.classList.toggle('open');
            if (arrow) arrow.innerText = drawer.classList.contains('open') ? '▲ 收合明細' : '▼ 展開明細';
        }

        function togglePrevCreditDrawer() {
            const drawer = document.getElementById('prevCreditDrawer');
            const arrow = document.getElementById('prevCreditArrow');
            if (!drawer) return;
            drawer.classList.toggle('open');
            if (arrow) arrow.innerText = drawer.classList.contains('open') ? '▲ 收合明細' : '▼ 展開明細';
        }

        function toggleActualCreditDrawer() {
            const drawer = document.getElementById('actualCreditDrawer');
            const arrow = document.getElementById('actualCreditArrow');
            if (!drawer) return;
            drawer.classList.toggle('open');
            if (arrow) arrow.innerText = drawer.classList.contains('open') ? '▲ 收合明細' : '▼ 展開明細';
        }

        function generateCalendarViewHtml() {
            const startYearVal = parseInt(document.getElementById('startYear').value) || 2026;
            const isCalMonthClosed = isMonthClosed(calSelectedYear, calSelectedMonth);
            const { curCalYear, monthIdx, daysInMonth, firstDayOfWeek, dailyMap, billingMonthTotalExpense, billingMonthTotalIncome, prevMonthCreditTotal, prevMonthCreditItems } = getDailyCalendarData(calSelectedYear, calSelectedMonth);

            let mEstExpense = 0;
            const estExpenseItems = [];
            let mTotalIncome = 0;
            let noSpendDays = 0;
            let maxExpenseDay = { day: '-', amount: 0 };

            Object.values(dailyMap).forEach(d => {
                const currentBillingItems = d.expenseItems.filter(it => !it.isCrossBilling);
                currentBillingItems.forEach(it => {
                    estExpenseItems.push({
                        date: d.dateStr,
                        category: it.category,
                        item: it.item,
                        amount: it.amount,
                        payInfo: it.payInfo,
                        ledgerId: it.ledgerId,
                        showLedgerTag: it.showLedgerTag,
                        catKey: it.catKey,
                        catName: it.catName
                    });
                });
                const currentBillingExp = currentBillingItems.reduce((sum, it) => sum + it.amount, 0);
                mEstExpense += currentBillingExp;
                mTotalIncome += d.totalIncome;
                if (d.totalExpense === 0) noSpendDays++;
                if (d.totalExpense > maxExpenseDay.amount) {
                    maxExpenseDay = { day: `${d.dayNum}號`, amount: d.totalExpense };
                }
            });
            estExpenseItems.sort((a, b) => (a.date || '').localeCompare(b.date || ''));

            const mGrandTotalExpense = mEstExpense + prevMonthCreditTotal;
            const currMonthCreditItems = estExpenseItems.filter(it => it.payInfo && it.payInfo.pm === 'credit');
            const currMonthCreditTotal = currMonthCreditItems.reduce((sum, it) => sum + it.amount, 0);
            const actualMonthCreditTotal = prevMonthCreditTotal + currMonthCreditTotal;
            const actualCreditRatioText = mGrandTotalExpense > 0
                ? `${((actualMonthCreditTotal / mGrandTotalExpense) * 100).toFixed(1)}%`
                : '0%';
            const actualMonthCreditItems = [
                ...prevMonthCreditItems.map(it => ({ ...it, srcType: 'prev', srcLabel: '上月' })),
                ...currMonthCreditItems.map(it => ({ ...it, srcType: 'curr', srcLabel: '本月' }))
            ].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
            const avgDailyExp = daysInMonth > 0 ? Math.round(mGrandTotalExpense / daysInMonth) : 0;
            window.__sys04CalKpiStore = {
                est: { title: `${curCalYear}年${monthIdx + 1}月 本月初估開銷明細`, items: estExpenseItems, ledgerFilter: 'ALL', limit: 30 },
                prev: { title: `${curCalYear}年${monthIdx + 1}月 上月信用消費明細`, items: prevMonthCreditItems, ledgerFilter: 'ALL', limit: 30 },
                actual: { title: `${curCalYear}年${monthIdx + 1}月 實際本月信用消費明細`, items: actualMonthCreditItems, ledgerFilter: 'ALL', limit: 30 }
            };
            const weekdays = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"];

            let yearOptions = '';
            for (let y = 1; y <= MAX_YEARS; y++) {
                const yrNum = startYearVal + (y - 1);
                yearOptions += `<option value="${y}" ${y === calSelectedYear ? 'selected' : ''}>${yrNum} 年 (第${y}年)</option>`;
            }

            let monthOptions = MONTHS.map((m, idx) => `<option value="${idx}" ${idx === calSelectedMonth ? 'selected' : ''}>${m}</option>`).join('');

            let daysHtml = '';
            for (let i = 0; i < firstDayOfWeek; i++) {
                daysHtml += `<div class="cal-day-cell other-month"></div>`;
            }

            const today = new Date();
            const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

            for (let d = 1; d <= daysInMonth; d++) {
                const dateKey = `${curCalYear}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                const data = dailyMap[dateKey];
                const hasExp = data.totalExpense > 0;
                const hasInc = data.totalIncome > 0;
                const isToday = (dateKey === todayStr);
                const notesList = dailyNotes[dateKey] || [];
                const noteInputId = `cal_note_input_${dateKey}`;
                const crossBillCount = data.expenseItems.filter(it => it.isCrossBilling).length;

                const holidayBadgesHtml = (data.holidays || []).map(h =>
                    `<span class="cal-holiday-tag ${h.isStatutory ? '' : 'folk'}">${escapeHtml(h.name)}</span>`
                ).join('');

                const holidayTitleText = (data.holidays && data.holidays.length > 0)
                    ? ` · ${data.holidays.map(h => h.name).join('/')}`
                    : '';

                let popoverHtml = '';
                if (hasExp || hasInc || data.expenseItems.length > 0 || data.incomeItems.length > 0 || notesList.length > 0) {
                    const slotIdx = firstDayOfWeek + (d - 1);
                    const popDirCls = slotIdx < 14 ? 'cal-popover-down' : '';
                    popoverHtml = `
                        <div class="cal-popover ${popDirCls}" onclick="event.stopPropagation()">
                            <div class="cal-pop-title">
                                <span>📅 ${curCalYear}年${monthIdx + 1}月${d}日 (${data.lunar.fullLabel}${holidayTitleText})</span>
                                <span class="mono">${hasExp ? '-$' + data.totalExpense.toLocaleString() : (data.expenseItems.length > 0 ? '當期 $0 (僅跨期)' : '無開銷')}</span>
                            </div>
                            ${data.expenseItems.map(it => {
                                const lPill = (shouldShowLedgerBadges() && it.ledgerId) ? renderLedgerMiniBadge(it.ledgerId, true) : '';
                                return `
                                <div class="cal-pop-item">
                                    <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:235px; display:inline-flex; align-items:center; gap:3px;">
                                        ${lPill}<span class="cat-color-badge" style="background-color:${getCategoryColor(it.category, false)}; flex-shrink:0;"></span>
                                        ${it.payInfo && it.payInfo.pm === 'credit' && it.payInfo.cardName ? `<span class="pay-badge-credit" style="font-size:9.5px; padding:0 3px; flex-shrink:0;">${escapeHtml(it.payInfo.cardName)}</span>` : ''}
                                        <span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(it.item)}</span>
                                        ${it.isCrossBilling ? `<span class="cal-billing-badge" style="flex-shrink:0;">💳 ${escapeHtml(it.billingLabel)}</span>` : ''}
                                    </span>
                                    <span class="mono expense-text">-$${it.amount.toLocaleString()}</span>
                                </div>`;
                            }).join('')}
                            ${data.incomeItems.map(it => {
                                const lPill = (shouldShowLedgerBadges() && it.ledgerId) ? renderLedgerMiniBadge(it.ledgerId, true) : '';
                                return `
                                <div class="cal-pop-item" style="border-top:1px dashed #e9edea; margin-top:3px; padding-top:3px;">
                                    <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:230px; display:inline-flex; align-items:center; gap:3px;">
                                        ${lPill}<span class="cat-color-badge" style="background-color:${getCategoryColor(it.category, false)}; flex-shrink:0;"></span>
                                        <span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(it.item)}</span>
                                    </span>
                                    <span class="mono profit-text">+$${it.amount.toLocaleString()}</span>
                                </div>`;
                            }).join('')}
                            ${notesList.length > 0 ? `
                                <div style="border-top:1px dashed #d3ccc0; margin-top:4px; padding-top:4px; font-size:11px; color:var(--text-body);">
                                    <div style="font-weight:700; color:var(--amber-accent); margin-bottom:2px;">📝 當日備註：</div>
                                    ${notesList.map(n => `<div>• ${escapeHtml(n)}</div>`).join('')}
                                </div>
                            ` : ''}
                        </div>
                    `;
                }

                const notesAreaHtml = `
                    <div class="cal-notes-area" onclick="event.stopPropagation()">
                        ${notesList.map((n, nIdx) => `
                            <div class="cal-note-item" title="${escapeHtml(n)}">
                                <span class="cal-note-text">• ${escapeHtml(n)}</span>
                                ${isCalMonthClosed ? '' : `<button type="button" class="cal-note-del" onclick="deleteDailyNote('${dateKey}', ${nIdx})" title="刪除此備註">×</button>`}
                            </div>
                        `).join('')}
                        <div class="cal-note-input-row">
                            ${isCalMonthClosed
                                ? `<input type="text" id="${noteInputId}" class="cal-note-input" placeholder="🔒 已結帳鎖定" disabled title="本月已結帳鎖定，無法編輯備註">`
                                : `<input type="text" id="${noteInputId}" class="cal-note-input" placeholder="+ 備註..." onkeydown="if(event.key==='Enter'){ event.preventDefault(); addDailyNote('${dateKey}', '${noteInputId}'); }">
                                   <button type="button" class="cal-note-add-btn" onclick="addDailyNote('${dateKey}', '${noteInputId}')" title="新增備註">+</button>`
                            }
                        </div>
                    </div>
                `;

                let calRichHtml = '';
                const isHighExpDay = hasExp && avgDailyExp > 0 && data.totalExpense >= avgDailyExp * 2;
                if (calDetailMode === 'detail') {
                    if (hasExp && data.expenseItems.length > 0) {
                        const catTotals = {};
                        data.expenseItems.forEach(it => {
                            const ck = it.category || '其他支出';
                            catTotals[ck] = (catTotals[ck] || 0) + (Number(it.amount) || 0);
                        });
                        const catEntries = Object.entries(catTotals).sort((a, b) => b[1] - a[1]);
                        const barSegs = catEntries.map(([ck, amt]) => {
                            const pct = data.totalExpense > 0 ? Math.max(4, (amt / data.totalExpense) * 100) : 0;
                            const col = getCategoryColor(ck, true);
                            return `<span class="cal-cat-mix-seg" style="width:${pct.toFixed(1)}%;background:${col};" title="${escapeHtml(ck)}: -$${amt.toLocaleString()}"></span>`;
                        }).join('');

                        const sortedExp = [...data.expenseItems].sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0));
                        const topList = sortedExp.slice(0, 2);
                        const restCount = sortedExp.length - topList.length;
                        const topRows = topList.map(it => {
                            const col = getCategoryColor(it.category, true);
                            const label = escapeHtml(it.item || it.category || '支出');
                            const lPill = (it.showLedgerTag && it.ledgerId) ? renderLedgerMiniBadge(it.ledgerId, true) : '';
                            return `<div class="cal-top-item-row" title="${escapeHtml(it.category || '')} · ${label} -$${(Number(it.amount)||0).toLocaleString()}">
                                <span class="cal-top-item-name"><span class="cal-top-dot" style="background:${col};"></span>${lPill}<span class="cal-top-item-text">${label}</span></span>
                                <span class="cal-top-item-amt">-$${(Number(it.amount) || 0).toLocaleString()}</span>
                            </div>`;
                        }).join('');

                        calRichHtml = `
                            <div class="cal-cat-mix-bar">${barSegs}</div>
                            <div class="cal-top-items">
                                ${topRows}
                                ${restCount > 0 ? `<div class="cal-top-more">…其餘 ${restCount} 筆</div>` : ''}
                            </div>
                        `;
                    } else if (!hasExp && !hasInc) {
                        calRichHtml = `<div class="cal-nospend-mark">🌿 無消費</div>`;
                    }
                }

                daysHtml += `
                    <div class="cal-day-cell ${hasExp ? 'has-expense' : ''} ${isToday ? 'today' : ''}" 
                         onclick="openCalendarDayModal(${calSelectedYear}, ${monthIdx}, '${dateKey}')"
                         title="${isCalMonthClosed ? '本月已結帳鎖定，點擊可檢視當日全部分類流水帳明細' : '點擊此日期檢視、編輯或補記當日全部分類流水帳'}">
                        ${popoverHtml}
                        <div class="cal-day-main">
                            <div class="cal-day-top">
                                <div class="cal-date-group">
                                    <span class="cal-day-num">${d}</span>
                                    <span class="cal-weekday-chip ${((firstDayOfWeek + d - 1) % 7 === 0 || (firstDayOfWeek + d - 1) % 7 === 6) ? 'is-weekend' : ''}">${weekdays[(firstDayOfWeek + d - 1) % 7]}</span>
                                    <span class="cal-lunar-tag">${escapeHtml(data.lunar.displayLabel)}</span>
                                    ${holidayBadgesHtml}
                                </div>
                                ${data.expenseItems.length > 0 ? `<span class="cal-day-badge-count">${data.expenseItems.length}筆${crossBillCount > 0 ? `·含${crossBillCount}跨期` : ''}</span>` : ''}
                            </div>
                            <div class="cal-day-body">
                                <div class="cal-day-status-row">
                                    ${isHighExpDay ? `<span class="cal-high-exp-pill" title="當日支出達本月日均 2 倍以上">高支出</span>` : ''}
                                    ${hasExp ? `<span class="cal-amount-tag-exp">-$${data.totalExpense.toLocaleString()}</span>` : ''}
                                </div>
                                ${hasInc ? `<span class="cal-amount-tag-inc">+$${data.totalIncome.toLocaleString()}</span>` : ''}
                            </div>
                            ${calRichHtml}
                        </div>
                        ${notesAreaHtml}
                    </div>
                `;
            }

            const totalSlots = firstDayOfWeek + daysInMonth;
            const remainingSlots = (7 - (totalSlots % 7)) % 7;
            for (let j = 0; j < remainingSlots; j++) {
                daysHtml += `<div class="cal-day-cell other-month"></div>`;
            }

            return `
                <div class="cal-container-card ${calLayoutMode === 'flow5' ? 'is-cal-flow5' : ''} ${calOnlySpend ? 'is-cal-only-spend' : ''}">
                    <div class="cal-toolbar">
                        <div class="cal-nav-group">
                            <button class="cal-btn-nav" onclick="changeCalMonth(-1)"><i class="fa-solid fa-chevron-left"></i> 上個月</button>
                            <button class="cal-btn-nav" onclick="changeCalMonth(1)">下個月 <i class="fa-solid fa-chevron-right"></i></button>
                        </div>

                        <div class="cal-month-title">
                            <span>📅 ${curCalYear} 年 ${monthIdx + 1} 月 每日開銷日曆</span>
                            ${isCalMonthClosed ? `<span class="cal-closed-badge" title="該月份已在流水帳設定為已結帳鎖定，日曆內容僅供檢視">🔒 本月已結帳鎖定（僅供檢視）</span>` : ''}
                        </div>

                        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                            <button type="button" class="cal-mode-toggle-btn btn-cal-portrait-layout" onclick="toggleCalLayoutMode()" title="切換手機直式排版（5 欄卡片 / 7 欄月曆；橫向固定為 7 欄）">
                                ${calLayoutMode === 'flow5' ? '📱 直式 5 欄' : '📅 直式 7 欄'}
                            </button>
                            <button type="button" class="cal-mode-toggle-btn" style="${calOnlySpend ? 'background:#edf5f0;border-color:var(--sage-primary);color:#1f4d36;' : ''}" onclick="toggleCalOnlySpend()" title="只顯示有消費支出的日期，快速略過空白天">
                                ${calOnlySpend ? '✅ 僅有消費日' : '🔍 僅有消費日'}
                            </button>
                            <button type="button" class="cal-mode-toggle-btn" onclick="toggleCalDetailMode()" title="切換每日日曆格子的顯示密度（詳細明細 / 精簡金額）">
                                ${calDetailMode === 'detail' ? '📋 詳細明細' : '🔢 精簡金額'}
                            </button>
                            <select class="select-view-year" onchange="calSelectedYear=parseInt(this.value)||1; renderCurrentView(); scheduleSaveToLocalStorage(true);">
                                ${yearOptions}
                            </select>
                            <select onchange="calSelectedMonth=parseInt(this.value)||0; renderCurrentView(); scheduleSaveToLocalStorage(true);">
                                ${monthOptions}
                            </select>
                        </div>
                    </div>

                    <div class="cal-kpi-grid-7">
                        <div class="kpi-card kpi-card-credit" style="padding: 12px 14px;" onclick="toggleEstExpenseDrawer()" title="懸停可預覽浮凸視窗，點擊可展開/收合明細列表">
                            <div class="kpi-credit-popover" onclick="event.stopPropagation()">
                                <div class="cal-pop-title">
                                    <span>🧾 本月初估開銷明細 (${estExpenseItems.length} 筆)</span>
                                    <span class="mono expense-text">-$${mEstExpense.toLocaleString()}</span>
                                </div>
                                ${buildCalKpiPopoverRowsHtml(estExpenseItems, false)}
                            </div>
                            <div class="title" style="display:flex; justify-content:space-between; align-items:center;">
                                <span>本月初估開銷</span>
                                <span id="estExpenseArrow" style="font-size:10.5px; color:var(--amber-accent); font-weight:700;">${estExpenseItems.length > 0 ? '▼ 展開明細' : ''}</span>
                            </div>
                            <div class="value" style="color: #b8334a; font-size:20px;">$${mEstExpense.toLocaleString()}</div>
                            <div class="sub">單月消費 <strong>${estExpenseItems.length}</strong> 筆 · 收入 $${mTotalIncome.toLocaleString()}</div>
                            <div id="estExpenseDrawer" class="kpi-credit-drawer" onclick="event.stopPropagation()">
                                ${buildCalKpiDrawerHtml('est')}
                            </div>
                        </div>
                        <div class="kpi-card kpi-card-credit" style="padding: 12px 14px;" onclick="togglePrevCreditDrawer()" title="懸停可預覽浮凸視窗，點擊可展開/收合明細列表">
                            <div class="kpi-credit-popover">
                                <div class="cal-pop-title">
                                    <span>💳 上月信用消費明細 (${prevMonthCreditItems.length} 筆)</span>
                                    <span class="mono expense-text">-$${prevMonthCreditTotal.toLocaleString()}</span>
                                </div>
                                ${buildCalKpiPopoverRowsHtml(prevMonthCreditItems, true, false, '本月無上月跨期入帳項目')}
                            </div>
                            <div class="title" style="display:flex; justify-content:space-between; align-items:center;">
                                <span>上月信用消費</span>
                                <span id="prevCreditArrow" style="font-size:10.5px; color:var(--amber-accent); font-weight:700;">${prevMonthCreditItems.length > 0 ? '▼ 展開明細' : ''}</span>
                            </div>
                            <div class="value" style="color: #c86f32; font-size:20px;">$${prevMonthCreditTotal.toLocaleString()}</div>
                            <div class="sub">跨期入帳共 <strong>${prevMonthCreditItems.length}</strong> 筆（懸停/點擊檢視）</div>
                            <div id="prevCreditDrawer" class="kpi-credit-drawer" onclick="event.stopPropagation()">
                                ${buildCalKpiDrawerHtml('prev')}
                            </div>
                        </div>
                        <div class="kpi-card kpi-card-credit" style="padding: 12px 14px; background-color: #fdf9f4; border-color: #e8cfa9;" onclick="toggleActualCreditDrawer()" title="懸停可預覽浮凸視窗，點擊可展開/收合實際本月信用消費明細">
                            <div class="kpi-credit-popover" onclick="event.stopPropagation()">
                                <div class="cal-pop-title">
                                    <span>💳 實際本月信用消費明細 (${actualMonthCreditItems.length} 筆 · 佔總開銷 ${actualCreditRatioText})</span>
                                    <span class="mono expense-text">-$${actualMonthCreditTotal.toLocaleString()}</span>
                                </div>
                                ${buildCalKpiPopoverRowsHtml(actualMonthCreditItems, true, true, '本月尚無歸屬當期之信用消費項目')}
                            </div>
                            <div class="title" style="display:flex; justify-content:space-between; align-items:center;">
                                <span>實際本月信用消費</span>
                                <span id="actualCreditArrow" style="font-size:10.5px; color:var(--amber-accent); font-weight:700;">${actualMonthCreditItems.length > 0 ? '▼ 展開明細' : ''}</span>
                            </div>
                            <div class="value" style="color: #9a3412; font-size:20px; display:flex; align-items:baseline; gap:6px; flex-wrap:wrap;">
                                <span>$${actualMonthCreditTotal.toLocaleString()}</span>
                                <span class="kpi-credit-ratio-badge" title="實際本月信用消費佔本月消費總開銷比例">佔 ${actualCreditRatioText}</span>
                            </div>
                            <div class="sub">上月 $${prevMonthCreditTotal.toLocaleString()} + 本月刷卡 $${currMonthCreditTotal.toLocaleString()}（共 <strong>${actualMonthCreditItems.length}</strong> 筆）</div>
                            <div id="actualCreditDrawer" class="kpi-credit-drawer" onclick="event.stopPropagation()">
                                ${buildCalKpiDrawerHtml('actual')}
                            </div>
                        </div>
                        <div class="kpi-card" style="padding: 12px 14px; background-color: #fffaf8; border-color: #f3d0d7;">
                            <div class="title">本月消費總開銷</div>
                            <div class="value" style="color: #9e253b; font-size:20px;">$${mGrandTotalExpense.toLocaleString()}</div>
                            <div class="sub">初估 $${mEstExpense.toLocaleString()} + 上月信用 $${prevMonthCreditTotal.toLocaleString()}</div>
                        </div>
                        <div class="kpi-card" style="padding: 12px 14px;">
                            <div class="title">日平均開銷金額</div>
                            <div class="value" style="color: #0369a1; font-size:20px;">$${avgDailyExp.toLocaleString()}</div>
                            <div class="sub">本月消費總開銷 ÷ ${daysInMonth} 天</div>
                        </div>
                        <div class="kpi-card" style="padding: 12px 14px;">
                            <div class="title">最高花費日</div>
                            <div class="value" style="color: #8c4e20; font-size:20px;">${maxExpenseDay.day}</div>
                            <div class="sub">當日支出 $${maxExpenseDay.amount.toLocaleString()}</div>
                        </div>
                        <div class="kpi-card" style="padding: 12px 14px;">
                            <div class="title">無消費天數 (No-Spend)</div>
                            <div class="value" style="color: #28543d; font-size:20px;">${noSpendDays} 天</div>
                            <div class="sub">佔全月 ${((noSpendDays / daysInMonth) * 100).toFixed(0)}% 的日子零支出</div>
                        </div>
                    </div>

                    <div style="font-size:12.5px; color:var(--sage-muted); margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
                        <span>💡 提示：點擊日曆方塊可管理收支明細；方塊下方可隨時輸入多項「備註」（按 Enter 或 + 儲存），並已自動顯示農曆與台灣節日。</span>
                        <div style="display:flex; gap:10px; align-items:center;">
                            <span style="display:inline-flex; align-items:center; gap:4px;"><span style="width:12px; height:12px; background:var(--cal-mist-pink); border:1px solid var(--cal-mist-pink-border); border-radius:2px; display:inline-block;"></span> 有消費開銷</span>
                            <span style="display:inline-flex; align-items:center; gap:4px;"><span style="width:12px; height:12px; background:#ffffff; border:1px solid var(--border-soft); border-radius:2px; display:inline-block;"></span> 零支出好習慣</span>
                        </div>
                    </div>

                    <div class="cal-grid-header">
                        ${weekdays.map((w, idx) => `<div class="cal-weekday ${idx === 0 || idx === 6 ? 'weekend' : ''}">${w}</div>`).join('')}
                    </div>
                    <div class="cal-grid-days">
                        ${daysHtml}
                    </div>
                </div>
            `;
        }

        /* -------------------------------------------------------------
           方案 A：跨年度同步自適應欄寬量測引擎
           ------------------------------------------------------------- */
        function computeAdaptiveFlowColWidths(yearsList, includeRisk) {
            const cState = groupCollapseState || {};
            const colKeys = ['month'];

            if (cState.inc_reg) colKeys.push('inc_reg_col');
            else colKeys.push('cat0', 'cat1', 'cat2');

            if (cState.exp_daily) colKeys.push('exp_daily_col');
            else colKeys.push('limit', 'cat3', 'cat4', 'cat5', 'cat6', 'cat7', 'cat8', 'cat9', 'cat10', 'rem');

            if (cState.ple_adj) colKeys.push('cat11', 'ple_flow_col');
            else colKeys.push('cat11', 'cat12', 'cat13');

            if (cState.exp_var) colKeys.push('exp_var_col');
            else colKeys.push('cat14', 'cat15');

            if (cState.inc_var) colKeys.push('inc_var_col');
            else colKeys.push('cat16', 'cat17');

            colKeys.push('cat18');

            if (cState.cash_mon) colKeys.push('cash');
            else colKeys.push('cash', 'reserve', 'investable');

            if (cState.asset_calc) colKeys.push('real_net', 'mom');
            else colKeys.push('acost', 'amarket', 'again', 'apledge', 'aloan', 'est_asset', 'real_net', 'mom', 'unlev');

            if (cState.overview) colKeys.push('net_flow');
            else colKeys.push('ov_inc', 'ov_exp', 'ov_adj', 'net_flow');

            if (includeRisk) colKeys.push('r1', 'r2', 'r3', 'r4', 'r5', 'r6');

            const baseWidths = {
                month: 88,
                inc_reg_col: 135, cat0: 98, cat1: 98, cat2: 105,
                exp_daily_col: 145, limit: 96, cat3: 94, cat4: 94, cat5: 94, cat6: 96, cat7: 96, cat8: 96, cat9: 98, cat10: 94, rem: 98,
                cat11: 98, ple_flow_col: 120, cat12: 102, cat13: 102,
                exp_var_col: 135, cat14: 106, cat15: 106,
                inc_var_col: 135, cat16: 112, cat17: 106,
                cat18: 108,
                cash: 112, reserve: 108, investable: 122,
                acost: 102, amarket: 102, again: 102, apledge: 104, aloan: 104, est_asset: 114, real_net: 114, mom: 98, unlev: 108,
                ov_inc: 104, ov_exp: 104, ov_adj: 100, net_flow: 110,
                r1: 140, r2: 140, r3: 140, r4: 140, r5: 140, r6: 155
            };

            const maxLens = {};
            colKeys.forEach(k => { maxLens[k] = 0; });

            const recordLen = (key, str) => {
                if (!str || str === '-') return;
                const s = String(str);
                let visualUnits = 0;
                for (let ch of s) {
                    visualUnits += (ch.charCodeAt(0) > 255) ? 2.1 : 1.0;
                }
                if (visualUnits > (maxLens[key] || 0)) {
                    maxLens[key] = visualUnits;
                }
            };

            const fmtSigned = (v) => v === 0 ? '' : `${v > 0 ? '+$' : '-$'}${Math.abs(v).toLocaleString()}`;
            const fmtMoney = (v) => v === 0 ? '' : `$${Math.abs(v).toLocaleString()}`;

            (yearsList || []).forEach(yData => {
                yData.monthRows.forEach(row => {
                    const cVals = row.catVals || [];
                    for (let i = 0; i <= 18; i++) {
                        const v = cVals[i] || 0;
                        if (i === 9 && row.isAutoWithhold) {
                            recordLen('cat9', v === 0 ? '🤖$0' : `🤖-$${v.toLocaleString()}`);
                        } else if (i === 18) {
                            recordLen('cat18', fmtSigned(v));
                        } else if (CATEGORIES[i].isExpense) {
                            recordLen(`cat${i}`, v === 0 ? '' : `-$${Math.abs(v).toLocaleString()}`);
                        } else {
                            recordLen(`cat${i}`, fmtMoney(v));
                        }
                    }

                    recordLen('inc_reg_col', fmtMoney((cVals[0] || 0) + (cVals[1] || 0) + (cVals[2] || 0)));
                    recordLen('exp_daily_col', row.dailyExpenseSum === 0 ? '' : `-$${row.dailyExpenseSum.toLocaleString()}`);
                    recordLen('limit', row.hasLimit ? fmtMoney(row.monthBudgetLimit || 0) : '');
                    recordLen('rem', row.hasLimit ? fmtSigned(row.budgetRemaining || 0) : '');
                    recordLen('ple_flow_col', fmtSigned((cVals[12] || 0) - Math.abs(cVals[13] || 0)));
                    recordLen('exp_var_col', (Math.abs(cVals[14] || 0) + Math.abs(cVals[15] || 0)) === 0 ? '' : `-$${(Math.abs(cVals[14] || 0) + Math.abs(cVals[15] || 0)).toLocaleString()}`);
                    recordLen('inc_var_col', fmtMoney((cVals[16] || 0) + (cVals[17] || 0)));

                    recordLen('cash', `$${(Number(row.currentCash) || 0).toLocaleString()}`);
                    recordLen('reserve', (row.monthReserveFund > 0) ? fmtMoney(row.monthReserveFund) : '');
                    recordLen('investable', fmtSigned(Number(row.monthInvestableCash) || 0));

                    recordLen('acost', fmtMoney(row.stockCost || 0));
                    recordLen('amarket', fmtMoney(row.stockMarket || 0));
                    recordLen('again', fmtSigned(row.netStockGainLoss || 0));
                    recordLen('apledge', (row.stockPledge || 0) === 0 ? '' : `-$${(row.stockPledge || 0).toLocaleString()}`);
                    recordLen('aloan', (row.creditLoan || 0) === 0 ? '' : `-$${(row.creditLoan || 0).toLocaleString()}`);
                    recordLen('est_asset', `$${(Number(row.estimatedAssets) || 0).toLocaleString()}`);
                    recordLen('real_net', fmtSigned(Number(row.realNetAsset) || 0));
                    recordLen('mom', row.momGrowthStr || '');

                    recordLen('ov_inc', fmtMoney(row.overviewTotalInc || 0));
                    recordLen('ov_exp', (row.overviewTotalExp || 0) === 0 ? '' : `-$${(row.overviewTotalExp || 0).toLocaleString()}`);
                    recordLen('ov_adj', fmtSigned(row.overviewDiffAdj || 0));
                    recordLen('net_flow', fmtSigned(Number(row.overviewNetFlow) || 0));
                });

                const yTotals = yData.categoryYearTotals || [];
                for (let i = 0; i <= 18; i++) {
                    const v = yTotals[i] || 0;
                    recordLen(`cat${i}`, v === 0 ? '' : `-$${Math.abs(v).toLocaleString()}`);
                }
                recordLen('investable', `🎯${fmtSigned(Number(yData.annualInvestableCash) || 0)}`);
                recordLen('real_net', fmtSigned(Number(yData.decNet) || 0));
                recordLen('net_flow', fmtSigned(Number(yData.overviewYearTotalNetFlow) || 0));
            });

            return colKeys.map(k => {
                const base = baseWidths[k] || 96;
                const needed = Math.ceil((maxLens[k] || 0) * 8.2 + 20);
                return Math.max(base, needed);
            });
        }

        /* 📊 1. 流水帳主表格生成函式（採用跨年度同步自適應欄寬 + 單一懸浮 Tooltip） */
        function generatePlanBTable(yearData, y, includeRisk, sharedColWidths = null) {
            const cState = groupCollapseState || {};

            const spanIncReg = cState.inc_reg ? 1 : 3;
            const spanExpDaily = cState.exp_daily ? 1 : 10;
            const spanPleAdj = cState.ple_adj ? 2 : 3;
            const spanExpVar = cState.exp_var ? 1 : 2;
            const spanIncVar = cState.inc_var ? 1 : 2;
            const spanAdj = 1;
            const spanCashMon = cState.cash_mon ? 1 : 3;
            const spanAssetCalc = cState.asset_calc ? 2 : 9;
            const spanOverview = cState.overview ? 1 : 4;
            const spanRisk = includeRisk ? 6 : 0;

            const totalCols = 1 + spanIncReg + spanExpDaily + spanPleAdj + spanExpVar + spanIncVar + spanAdj + spanCashMon + spanAssetCalc + spanOverview + spanRisk;

            const widths = sharedColWidths || computeAdaptiveFlowColWidths([yearData], includeRisk);
            const colgroupHtml = `<colgroup>${widths.map(w => `<col style="width: ${w}px;">`).join('')}</colgroup>`;
            const thColClear = (colKey, colLabel) => {
                const cleanLabel = escapeHtml(String(colLabel || '').replace(/<br\s*\/?>/gi, ' '));
                return `<button type="button" class="btn-th-col-copy no-print" onclick="event.stopPropagation(); window.Sys04ClearTools && Sys04ClearTools.openColumnCopyModal(${y}, '${colKey}')" title="複製【${cleanLabel}】整欄／指定月份明細">📋</button><button type="button" class="btn-th-col-clear no-print" onclick="event.stopPropagation(); window.Sys04ClearTools && Sys04ClearTools.openColumnClearModal(${y}, '${colKey}')" title="清空【${cleanLabel}】整欄／指定月份明細">🗑</button>`;
            };

            let tableHtml = `
                <table class="flow-ledger-table">
                    ${colgroupHtml}
                    <thead>
                        <tr><th colspan="${totalCols}" class="year-header"><div class="year-header-inner"><span>${yearData.yearNum} 年 (第 ${y} 年度)</span><button type="button" class="btn-year-archive no-print" onclick="archiveLedgerYear(${yearData.yearNum})" title="收納此年度至上方收納列">📦 收納</button></div></th></tr>
                        <tr>
                            <th rowspan="2">
                                <div class="month-col-year-tag">${yearData.yearNum} 年</div>
                                <div>月份</div>
                                <div class="hdr-copy-btn-pair"><button class="btn-header-copy-year" onclick="copyJanToRestOfYear(${y})" title="將第 ${y} 年【1月】所有收支與上限複製至 2~12 月">⚡整年</button><button class="btn-header-copy-month" onclick="openCopyMonthModal(${y})" title="複製指定單一月份的所有數據至其他月份或帳本">📋單月</button></div>
                            </th>

                            <th colspan="${spanIncReg}" class="sec-hdr grp-l grp-r">
                                <div class="sec-hdr-wrap">
                                    <span class="sec-hdr-title">常規收入</span>
                                    <button class="col-toggle-btn ${cState.inc_reg ? 'collapsed' : ''}" onclick="toggleGroupCollapse('inc_reg')">${cState.inc_reg ? '◀展開' : '▼收合'}</button>
                                </div>
                            </th>

                            <th colspan="${spanExpDaily}" class="sec-hdr-budget grp-l grp-r">
                                <div class="sec-hdr-wrap">
                                    <span class="sec-hdr-title">日常/固定支出<br><span style="font-size:11px; font-weight:normal;">(預算控管與扣除)</span></span>
                                    <button class="col-toggle-btn ${cState.exp_daily ? 'collapsed' : ''}" onclick="toggleGroupCollapse('exp_daily')">${cState.exp_daily ? '◀展開' : '▼收合'}</button>
                                </div>
                            </th>

                            <th colspan="${spanPleAdj}" class="sec-hdr grp-l grp-r">
                                <div class="sec-hdr-wrap">
                                    <span class="sec-hdr-title">質押調整</span>
                                    <button class="col-toggle-btn ${cState.ple_adj ? 'collapsed' : ''}" onclick="toggleGroupCollapse('ple_adj')">${cState.ple_adj ? '◀展開' : '▼收合'}</button>
                                </div>
                            </th>

                            <th colspan="${spanExpVar}" class="sec-hdr grp-l grp-r">
                                <div class="sec-hdr-wrap">
                                    <span class="sec-hdr-title">變動支出</span>
                                    <button class="col-toggle-btn ${cState.exp_var ? 'collapsed' : ''}" onclick="toggleGroupCollapse('exp_var')">${cState.exp_var ? '◀展開' : '▼收合'}</button>
                                </div>
                            </th>

                            <th colspan="${spanIncVar}" class="sec-hdr grp-l grp-r">
                                <div class="sec-hdr-wrap">
                                    <span class="sec-hdr-title">變動收入</span>
                                    <button class="col-toggle-btn ${cState.inc_var ? 'collapsed' : ''}" onclick="toggleGroupCollapse('inc_var')">${cState.inc_var ? '◀展開' : '▼收合'}</button>
                                </div>
                            </th>

                            <th class="sec-hdr">
                                <div class="sec-hdr-wrap"><span class="sec-hdr-title">月結算</span></div>
                            </th>

                            <th colspan="${spanCashMon}" class="sec-hdr-reserve grp-l grp-r">
                                <div class="sec-hdr-wrap">
                                    <span class="sec-hdr-title">流動現金與<br>可投資額監控</span>
                                    <button class="col-toggle-btn ${cState.cash_mon ? 'collapsed' : ''}" onclick="toggleGroupCollapse('cash_mon')">${cState.cash_mon ? '◀展開' : '▼收合'}</button>
                                </div>
                            </th>

                            <th colspan="${spanAssetCalc}" class="sec-hdr-asset grp-l grp-r">
                                <div class="sec-hdr-wrap">
                                    <span class="sec-hdr-title">淨資產試算<br><span style="font-size:11px; font-weight:normal;">(負債自動扣除)</span></span>
                                    <div class="nw-hdr-tools-row no-print">
                                        <button type="button" class="nw-hdr-sim-btn" onclick="event.stopPropagation(); window.Sys04DebtSim && Sys04DebtSim.openDebtSimulatorModal(${yearData.yearNum})" title="開啟純沙盒未來負債與淨資產模擬器（不寫入真實帳本）">🔮 負債模擬</button>
                                        <button type="button" class="nw-hdr-rolldown-btn ${(window.Sys04DebtSim && Sys04DebtSim.isFutureDebtRollDownEnabled()) ? 'is-on' : ''}" onclick="event.stopPropagation(); window.Sys04DebtSim && Sys04DebtSim.toggleFutureDebtRollDown()" title="開啟後，未來未結帳月份之質押／借貸負債將自動依還本與 SYS_14 攤還表逐月遞減（純顯示推演，不寫入明細）">遞減：${(window.Sys04DebtSim && Sys04DebtSim.isFutureDebtRollDownEnabled()) ? '開' : '關'}</button>
                                        <button class="col-toggle-btn ${cState.asset_calc ? 'collapsed' : ''}" onclick="toggleGroupCollapse('asset_calc')">${cState.asset_calc ? '◀展開' : '▼收合'}</button>
                                    </div>
                                </div>
                            </th>

                            <th colspan="${spanOverview}" class="sec-hdr-overview grp-l grp-r">
                                <div class="sec-hdr-wrap">
                                    <span class="sec-hdr-title">收支總覽</span>
                                    <button class="col-toggle-btn ${cState.overview ? 'collapsed' : ''}" onclick="toggleGroupCollapse('overview')">${cState.overview ? '◀展開' : '▼收合'}</button>
                                </div>
                            </th>

                            ${includeRisk ? '<th colspan="6" class="sec-hdr-risk grp-l grp-r"><div class="sec-hdr-wrap"><span class="sec-hdr-title">🛡️ 財務風控指標 (三色預警)</span></div></th>' : ''}
                        </tr>

                        <tr>
                            ${cState.inc_reg ? `
                                <th class="col-collapsed-hdr grp-l grp-r">常規收入合計<span class="th-formula-note">(薪資+利息+自訂)</span></th>
                            ` : `
                                <th class="grp-l sys04-col-clearable-th">${CATEGORIES[0].name}${thColClear('Cat0', CATEGORIES[0].name)}</th>
                                <th class="sys04-col-clearable-th">${CATEGORIES[1].name}${thColClear('Cat1', CATEGORIES[1].name)}</th>
                                <th class="grp-r sys04-col-clearable-th"><input type="text" class="editable-header-input custom-income-input-1" value="${escapeHtml(customIncomeName1)}" oninput="updateCustomNames(event)">${thColClear('Cat2', customIncomeName1)}</th>
                            `}

                            ${cState.exp_daily ? `
                                <th class="col-collapsed-hdr grp-l grp-r" style="color:var(--expense-red) !important;">日常固定總支出<span class="th-formula-note">(月費+保險+借貸+日常+其他)</span></th>
                            ` : `
                                <th class="grp-l sys04-col-clearable-th" style="background-color: var(--budget-blue-bg); color: var(--text-title);">支出上限${thColClear('BudgetLimit', '支出上限')}</th>
                                <th class="sys04-col-clearable-th" style="color: var(--expense-red);">${CATEGORIES[3].name}${thColClear('Cat3', CATEGORIES[3].name)}</th>
                                <th class="sys04-col-clearable-th" style="color: var(--expense-red);">${CATEGORIES[4].name}${thColClear('Cat4', CATEGORIES[4].name)}</th>
                                <th class="sys04-col-clearable-th" style="color: var(--expense-red);">${CATEGORIES[5].name}${thColClear('Cat5', CATEGORIES[5].name)}</th>
                                <th class="sys04-col-clearable-th" style="color: var(--expense-red);">${CATEGORIES[6].name}${thColClear('Cat6', CATEGORIES[6].name)}</th>
                                <th class="sys04-col-clearable-th" style="color: var(--expense-red);">${CATEGORIES[7].name}${thColClear('Cat7', CATEGORIES[7].name)}</th>
                                <th class="sys04-col-clearable-th" style="color: var(--expense-red);">${CATEGORIES[8].name}${thColClear('Cat8', CATEGORIES[8].name)}</th>
                                <th class="sys04-col-clearable-th"><input type="text" class="editable-header-input backup-input-1" value="${escapeHtml(customBackupName1)}" oninput="updateCustomNames(event)">${thColClear('Cat9', customBackupName1)}</th>
                                <th class="sys04-col-clearable-th"><input type="text" class="editable-header-input backup-input-2" value="${escapeHtml(customBackupName2)}" oninput="updateCustomNames(event)">${thColClear('Cat10', customBackupName2)}</th>
                                <th class="cell-calc-yellow grp-r">支出餘額</th>
                            `}

                            ${cState.ple_adj ? `
                                <th class="col-collapsed-hdr grp-l sys04-col-clearable-th" style="color:var(--expense-red) !important;">A.質押利息還款${thColClear('Cat11', CATEGORIES[11].name)}</th>
                                <th class="col-collapsed-hdr grp-r">B.質押金流<span class="th-formula-note">(借出 - 還款)</span></th>
                            ` : `
                                <th class="grp-l sys04-col-clearable-th" style="color: var(--expense-red);">${CATEGORIES[11].name}${thColClear('Cat11', CATEGORIES[11].name)}</th>
                                <th class="sys04-col-clearable-th">${CATEGORIES[12].name}${thColClear('Cat12', CATEGORIES[12].name)}</th>
                                <th class="grp-r sys04-col-clearable-th" style="color: var(--expense-red);">${CATEGORIES[13].name}${thColClear('Cat13', CATEGORIES[13].name)}</th>
                            `}

                            ${cState.exp_var ? `
                                <th class="col-collapsed-hdr grp-l grp-r" style="color:var(--expense-red) !important;">變動支出合計<span class="th-formula-note">(股票基金+其他投資)</span></th>
                            ` : `
                                <th class="grp-l sys04-col-clearable-th" style="color: var(--expense-red);">${CATEGORIES[14].name}${thColClear('Cat14', CATEGORIES[14].name)}</th>
                                <th class="grp-r sys04-col-clearable-th" style="color: var(--expense-red);">${CATEGORIES[15].name}${thColClear('Cat15', CATEGORIES[15].name)}</th>
                            `}

                            ${cState.inc_var ? `
                                <th class="col-collapsed-hdr grp-l grp-r">變動收入合計<span class="th-formula-note">(股利+其他收入)</span></th>
                            ` : `
                                <th class="grp-l sys04-col-clearable-th">${CATEGORIES[16].name}${thColClear('Cat16', CATEGORIES[16].name)}</th>
                                <th class="grp-r sys04-col-clearable-th">${CATEGORIES[17].name}${thColClear('Cat17', CATEGORIES[17].name)}</th>
                            `}

                            <th class="sys04-col-clearable-th">${CATEGORIES[18].name}${thColClear('Cat18', CATEGORIES[18].name)}</th>

                            ${cState.cash_mon ? `
                                <th class="cash-col grp-l grp-r">全帳戶總額<br>期末現金</th>
                            ` : `
                                <th class="grp-l" style="background-color: var(--cash-orange); color: #8c4e20;">全帳戶總額<br>期末現金</th>
                                <th class="sys04-col-clearable-th" style="background-color: #e6ece9; color: var(--sage-primary); font-weight: 700;">固定預備金<br>(各月可點擊)${thColClear('ReserveFund', '固定預備金')}</th>
                                <th class="cell-calc-yellow grp-r" style="color:var(--text-title);">可動用/可投資額<br>(現金 - 預備金)</th>
                            `}

                            ${cState.asset_calc ? `
                                <th class="cell-calc-yellow grp-l">A.實際淨資產</th>
                                <th class="cell-calc-yellow grp-r">B.淨資產(MoM)</th>
                            ` : `
                                <th class="grp-l sys04-col-clearable-th">股票基金成本${thColClear('AssetCost', '股票基金成本')}</th><th class="sys04-col-clearable-th">股票基金現值${thColClear('AssetMarket', '股票基金現值')}</th><th class="cell-calc-yellow">即時淨損</th>
                                <th class="sys04-col-clearable-th" style="color: var(--expense-red);">質押負債${thColClear('AssetPledge', '質押負債')}</th><th class="sys04-col-clearable-th" style="color: var(--expense-red);">借貸負債${thColClear('AssetLoan', '借貸負債')}</th>
                                <th class="cell-calc-yellow" style="color:var(--text-title);">初估資產<br>(現金+現值)</th>
                                <th class="cell-calc-yellow">實際淨資產</th>
                                <th class="cell-calc-yellow">淨資產(MoM)</th>
                                <th class="cell-calc-yellow grp-r">無槓桿資產比<br>(淨值÷初估)</th>
                            `}

                            ${cState.overview ? `
                                <th class="cell-net-flow mono flow-cell grp-l grp-r">收支淨額</th>
                            ` : `
                                <th class="grp-l">總收入</th>
                                <th style="color: var(--expense-red);">總支出</th>
                                <th>帳差調整</th>
                                <th class="cell-net-flow grp-r">收支淨額</th>
                            `}

                            ${includeRisk ? `
                                <th class="grp-l">1. 資產負債比<span class="th-formula-note">(總負債 ÷ 總資產)</span></th>
                                <th>2. 淨值槓桿率<span class="th-formula-note">(總負債 ÷ 實際淨資產)</span></th>
                                <th>3. 現金緩衝月<span class="th-formula-note">(期末現金 ÷ 當月支出)</span></th>
                                <th>4. 貸款負擔比<span class="th-formula-note">(借貸支出 ÷ 總收入)</span></th>
                                <th>5. 支出收入比<span class="th-formula-note">(當月支出 ÷ 當月總收入)</span></th>
                                <th class="grp-r">6. 淨資產覆蓋年數<span class="th-formula-note">(實際淨資產 ÷ 真實年化支出)</span></th>
                            ` : ''}
                        </tr>
                    </thead>
                    <tbody>
            `;

            yearData.monthRows.forEach(row => {
                const m = row.monthIndex;
                const getCellHtml = (catIdx, extraBorderCls = "") => {
                    const cat = CATEGORIES[catIdx];
                    const key = `Y${y}_M${m}_Cat${catIdx}`;
                    const val = (row.catVals && row.catVals[catIdx] !== undefined) ? row.catVals[catIdx] : 0;
                    const isAutoWhCell = (catIdx === 9 && row.isAutoWithhold);
                    let displayVal = '-';
                    let expClass = '';

                    if (isAutoWhCell) {
                        displayVal = val === 0 ? '🤖$0' : `🤖-$${val.toLocaleString()}`;
                        expClass = val > 0 ? 'expense-text' : '';
                    } else if (val !== 0) {
                        if (cat.allowNegative) {
                            displayVal = (val > 0 ? '+$' : '-$') + Math.abs(val).toLocaleString();
                            expClass = val < 0 ? 'expense-text' : 'profit-text';
                        } else if (cat.isExpense) {
                            displayVal = `-$${val.toLocaleString()}`;
                            expClass = 'expense-text';
                        } else {
                            displayVal = `$${val.toLocaleString()}`;
                        }
                    }

                    const isOverCell = (cat.isDaily && row.isOverBudget);
                    const displayName = cat.isCustomIncome ? customIncomeName1 : (cat.isBackup ? (cat.backupIdx === 1 ? customBackupName1 : customBackupName2) : cat.name);
                    const cellClickAttr = row.isClosed ? '' : `onclick="openModal(${y}, ${m}, '${key}', '${escapeJsAttr(displayName)}')"`;

                    let tipAttr = `data-tip-key="${key}"`;
                    if (isAutoWhCell) {
                        const autoTip = `<span style='color:#6ee7b7; font-weight:700;'>🤖 [自動預扣支出]</span><br>支出上限 $${(row.monthBudgetLimit || 0).toLocaleString()} − 其餘日常支出 $${(row.otherDailyExpenseSum || 0).toLocaleString()} = $${val.toLocaleString()}<br><span style='color:#cbd5e1; font-size:11px;'>(點擊此格可切換手動/提前歸零，或清除舊手動明細)</span>`;
                        tipAttr = `data-tip-html="${encodeURIComponent(autoTip)}"`;
                    }

                    let sys08BadgeHtml = '';
                    if (catIdx === 16 && !row.isClosed) {
                        const pInfo = getPendingSys08ActualInfoForMonth(y, m);
                        if (pInfo.count > 0) {
                            const bLbl = pInfo.count === 1 ? '🔔實績' : `🔔${pInfo.count}筆實績`;
                            sys08BadgeHtml = `<span class="sys08-pending-badge" style="display:inline-block;margin-left:4px;padding:0 5px;border-radius:999px;font-size:10px;font-weight:800;background:#ffedd5;color:#c2410c;border:1px solid #fb923c;vertical-align:middle;line-height:1.45;" title="${escapeHtml(pInfo.tooltipText)}">${bLbl}</span>`;
                        }
                    }

                    return `<td class="blue-cell flow-cell ${expClass} ${isOverCell ? 'over-budget-cell' : ''} ${isAutoWhCell ? 'auto-withhold-cell' : ''} ${extraBorderCls}" ${cellClickAttr} ${tipAttr}>${displayVal}${sys08BadgeHtml}</td>`;
                };

                const limitKey = `Y${y}_M${m}_BudgetLimit`;
                const limitDisplay = row.hasLimit ? `$${(row.monthBudgetLimit || 0).toLocaleString()}` : '-';

                const reserveKey = `Y${y}_M${m}_ReserveFund`;
                const reserveDisplay = (row.monthReserveFund > 0) ? `$${row.monthReserveFund.toLocaleString()}` : '-';

                const isInvestablePositive = (row.monthInvestableCash || 0) >= 0;
                const investableClass = isInvestablePositive ? 'profit-text' : 'expense-text';
                const investableSign = isInvestablePositive ? '+$' : '-$';

                const unleveragedClass = (row.unleveragedRatio >= 60) ? 'profit-text' : (row.unleveragedRatio < 40 ? 'expense-text' : '');
                const closedClass = row.isClosed ? 'row-closed' : '';

                const cVals = row.catVals || [];
                const collapsedIncRegVal = (cVals[0] || 0) + (cVals[1] || 0) + (cVals[2] || 0);
                const collapsedExpDailyVal = row.dailyExpenseSum || 0;
                const collapsedPledgeFlow = (cVals[12] || 0) - Math.abs(cVals[13] || 0);
                const collapsedExpVarVal = Math.abs(cVals[14] || 0) + Math.abs(cVals[15] || 0);
                const collapsedIncVarVal = (cVals[16] || 0) + (cVals[17] || 0);

                const currentCashSafe = Number(row.currentCash) || 0;
                const monthInvestableCashSafe = Number(row.monthInvestableCash) || 0;
                const realNetAssetSafe = Number(row.realNetAsset) || 0;
                const estimatedAssetsSafe = Number(row.estimatedAssets) || 0;
                const overviewNetFlowSafe = Number(row.overviewNetFlow) || 0;

                tableHtml += `
                    <tr class="${closedClass}" data-ym-row="Y${y}_M${m}">
                        <td style="font-weight: bold;">
                            <div class="month-cell-header-row">
                                <span>${row.monthName}</span>
                                ${row.isClosed ? '' : `<button type="button" class="btn-row-clear no-print" onclick="event.stopPropagation(); window.Sys04ClearTools && Sys04ClearTools.openRowClearModal(${y}, ${m})" title="清空 ${yearData.yearNum}年 ${row.monthName} 整列所有可編輯欄位明細">🗑</button>`}
                            </div>
                            <button class="btn-month-close ${row.isClosed ? 'is-closed' : ''}" onclick="toggleMonthClose(${y}, ${m})" title="每月末確認完畢點擊關帳反灰">${row.isClosed ? '🔒已結' : '結帳'}</button>
                        </td>

                        ${cState.inc_reg ? `
                            <td class="col-collapsed-cell flow-cell grp-l grp-r profit-text">${collapsedIncRegVal === 0 ? '-' : '$' + collapsedIncRegVal.toLocaleString()}</td>
                        ` : `
                            ${getCellHtml(0, 'grp-l')}
                            ${getCellHtml(1)}
                            ${getCellHtml(2, 'grp-r')}
                        `}

                        ${cState.exp_daily ? `
                            <td class="col-collapsed-cell flow-cell grp-l grp-r expense-text">${collapsedExpDailyVal === 0 ? '-' : '-$' + collapsedExpDailyVal.toLocaleString()}</td>
                        ` : `
                            <td class="blue-cell flow-cell grp-l" style="background-color: var(--budget-blue-bg); font-weight: bold;" data-tip-key="${limitKey}" ${row.isClosed ? '' : `onclick="openModal(${y}, ${m}, '${limitKey}', '支出上限')"`}>${limitDisplay}</td>
                            ${getCellHtml(3)}${getCellHtml(4)}${getCellHtml(5)}${getCellHtml(6)}${getCellHtml(7)}${getCellHtml(8)}${getCellHtml(9)}${getCellHtml(10)}
                            <td class="cell-calc-yellow flow-cell grp-r ${row.hasLimit ? ((row.budgetRemaining || 0) >= 0 ? 'profit-text' : 'expense-text') : ''}">${row.hasLimit ? ((row.budgetRemaining || 0) >= 0 ? '+$' : '-$') + Math.abs(row.budgetRemaining || 0).toLocaleString() : '-'}</td>
                        `}

                        ${cState.ple_adj ? `
                            <td class="blue-cell flow-cell grp-l expense-text" data-tip-key="Y${y}_M${m}_Cat11" ${row.isClosed ? '' : `onclick="openModal(${y}, ${m}, 'Y${y}_M${m}_Cat11', '${CATEGORIES[11].name}')"`}>${(cVals[11] || 0) === 0 ? '-' : '-$' + Math.abs(cVals[11] || 0).toLocaleString()}</td>
                            <td class="col-collapsed-cell flow-cell grp-r ${collapsedPledgeFlow > 0 ? 'profit-text' : (collapsedPledgeFlow < 0 ? 'expense-text' : '')}">
                                ${collapsedPledgeFlow === 0 ? '0' : (collapsedPledgeFlow > 0 ? '+$' : '-$') + Math.abs(collapsedPledgeFlow).toLocaleString()}
                            </td>
                        ` : `
                            ${getCellHtml(11, 'grp-l')}
                            ${getCellHtml(12)}
                            ${getCellHtml(13, 'grp-r')}
                        `}

                        ${cState.exp_var ? `
                            <td class="col-collapsed-cell flow-cell grp-l grp-r expense-text">${collapsedExpVarVal === 0 ? '-' : '-$' + collapsedExpVarVal.toLocaleString()}</td>
                        ` : `
                            ${getCellHtml(14, 'grp-l')}
                            ${getCellHtml(15, 'grp-r')}
                        `}

                        ${cState.inc_var ? (() => {
                            const pInfo = row.isClosed ? { count: 0, tooltipText: '' } : getPendingSys08ActualInfoForMonth(y, m);
                            const pBadge = pInfo.count > 0
                                ? `<span class="sys08-pending-badge" style="display:inline-block;margin-left:4px;padding:0 5px;border-radius:999px;font-size:10px;font-weight:800;background:#ffedd5;color:#c2410c;border:1px solid #fb923c;vertical-align:middle;line-height:1.45;" title="${escapeHtml(pInfo.tooltipText)}">${pInfo.count === 1 ? '🔔實績' : `🔔${pInfo.count}筆實績`}</span>`
                                : '';
                            const clickAttr = (!row.isClosed && pInfo.count > 0)
                                ? `style="cursor:pointer;" onclick="openModal(${y}, ${m}, 'Y${y}_M${m}_Cat16', '${escapeJsAttr(CATEGORIES[16].name)}')" title="${escapeHtml(pInfo.tooltipText)}"`
                                : '';
                            return `<td class="col-collapsed-cell flow-cell grp-l grp-r profit-text" ${clickAttr}>${collapsedIncVarVal === 0 ? '-' : '$' + collapsedIncVarVal.toLocaleString()}${pBadge}</td>`;
                        })() : `
                            ${getCellHtml(16, 'grp-l')}
                            ${getCellHtml(17, 'grp-r')}
                        `}

                        ${getCellHtml(18)}

                        ${cState.cash_mon ? `
                            <td class="cash-col flow-cell grp-l grp-r">$${currentCashSafe.toLocaleString()}</td>
                        ` : `
                            <td class="cash-col flow-cell grp-l">$${currentCashSafe.toLocaleString()}</td>
                            <td class="blue-cell flow-cell ${row.isReserveRoll ? 'cell-rollover' : ''}" style="background-color: #eef3ef; color: var(--sage-primary); font-weight: 600;" data-tip-key="${reserveKey}" data-tip-roll="${row.isReserveRoll ? '1' : '0'}" ${row.isClosed ? '' : `onclick="openModal(${y}, ${m}, '${reserveKey}', '固定預備金')"`}>
                                ${reserveDisplay}
                            </td>
                            <td class="cell-calc-yellow flow-cell grp-r ${investableClass}" title="當月期末現金 - 預備金">
                                ${investableSign}${Math.abs(monthInvestableCashSafe).toLocaleString()}
                            </td>
                        `}

                        ${cState.asset_calc ? `
                            <td class="cell-calc-yellow flow-cell grp-l ${realNetAssetSafe >= 0 ? 'profit-text' : 'expense-text'}">${realNetAssetSafe >= 0 ? '+$' : '-$'}${Math.abs(realNetAssetSafe).toLocaleString()}</td>
                            <td class="cell-calc-yellow flow-cell grp-r ${row.momGrowthVal > 0 ? 'profit-text' : (row.momGrowthVal < 0 ? 'expense-text' : '')}">${row.momGrowthStr || '-'}</td>
                        ` : `
                            ${(() => {
                                const nwInfo = (fld) => (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.getCellVisualInfo === 'function')
                                    ? Sys04NetWorthSync.getCellVisualInfo(y, m, fld, detailsData)
                                    : { title: '', isManualOverride: false };
                                const iCost = nwInfo('AssetCost');
                                const iMkt = nwInfo('AssetMarket');
                                const iPledge = nwInfo('AssetPledge');
                                const iLoan = nwInfo('AssetLoan');
                                const tAttr = (info) => info.title ? ` title="${escapeHtml(info.title)}"` : '';
                                const oCls = (info) => info.isManualOverride ? ' cell-nw-manual-override' : '';
                                return `
                            <td class="blue-cell flow-cell grp-l${oCls(iCost)}" data-tip-key="Y${y}_M${m}_AssetCost"${tAttr(iCost)} ${row.isClosed ? '' : `onclick="openModal(${y}, ${m}, 'Y${y}_M${m}_AssetCost', '股票基金成本')"`}>${(row.stockCost || 0) === 0 ? '-' : '$' + (row.stockCost || 0).toLocaleString()}</td>
                            <td class="blue-cell flow-cell${oCls(iMkt)}" data-tip-key="Y${y}_M${m}_AssetMarket"${tAttr(iMkt)} ${row.isClosed ? '' : `onclick="openModal(${y}, ${m}, 'Y${y}_M${m}_AssetMarket', '股票基金現值')"`}>${(row.stockMarket || 0) === 0 ? '-' : '$' + (row.stockMarket || 0).toLocaleString()}</td>
                            <td class="cell-calc-yellow flow-cell ${(row.netStockGainLoss || 0) > 0 ? 'profit-text' : ((row.netStockGainLoss || 0) < 0 ? 'expense-text' : '')}">${(row.netStockGainLoss || 0) === 0 ? '0' : ((row.netStockGainLoss || 0) > 0 ? '+$' : '-$') + Math.abs(row.netStockGainLoss || 0).toLocaleString()}</td>
                            <td class="blue-cell flow-cell expense-text${oCls(iPledge)}${row.isPledgeProjected ? ' cell-debt-projected' : ''}" data-tip-key="Y${y}_M${m}_AssetPledge"${row.pledgeProjNote ? ` title="${escapeHtml((iPledge.title ? iPledge.title + '\n' : '') + row.pledgeProjNote)}"` : tAttr(iPledge)} ${row.isClosed ? '' : `onclick="openModal(${y}, ${m}, 'Y${y}_M${m}_AssetPledge', '質押負債')"`}>${(row.stockPledge || 0) === 0 ? '-' : '-$' + (row.stockPledge || 0).toLocaleString()}</td>
                            <td class="blue-cell flow-cell expense-text${oCls(iLoan)}${row.isLoanProjected ? ' cell-debt-projected' : ''}" data-tip-key="Y${y}_M${m}_AssetLoan"${row.loanProjNote ? ` title="${escapeHtml((iLoan.title ? iLoan.title + '\n' : '') + row.loanProjNote)}"` : tAttr(iLoan)} ${row.isClosed ? '' : `onclick="openModal(${y}, ${m}, 'Y${y}_M${m}_AssetLoan', '借貸負債')"`}>${(row.creditLoan || 0) === 0 ? '-' : '-$' + (row.creditLoan || 0).toLocaleString()}</td>`;
                            })()}
                            <td class="cell-calc-yellow flow-cell" title="期末現金 + 股票基金現值">$${estimatedAssetsSafe.toLocaleString()}</td>
                            <td class="cell-calc-yellow flow-cell ${realNetAssetSafe >= 0 ? 'profit-text' : 'expense-text'}">${realNetAssetSafe >= 0 ? '+$' : '-$'}${Math.abs(realNetAssetSafe).toLocaleString()}</td>
                            <td class="cell-calc-yellow flow-cell ${row.momGrowthVal > 0 ? 'profit-text' : (row.momGrowthVal < 0 ? 'expense-text' : '')}">${row.momGrowthStr || '-'}</td>
                            <td class="cell-calc-yellow flow-cell grp-r ${unleveragedClass}" title="實際淨資產 ÷ 初估資產">${(row.unleveragedRatio || 0).toFixed(1)}%</td>
                        `}

                        ${cState.overview ? `
                            <td class="cell-net-flow mono flow-cell grp-l grp-r ${overviewNetFlowSafe < 0 ? 'expense-text' : 'profit-text'}">${overviewNetFlowSafe === 0 ? '0' : (overviewNetFlowSafe > 0 ? '+$' : '-$') + Math.abs(overviewNetFlowSafe).toLocaleString()}</td>
                        ` : `
                            <td class="mono flow-cell grp-l">${(row.overviewTotalInc || 0) === 0 ? '-' : '$' + (row.overviewTotalInc || 0).toLocaleString()}</td>
                            <td class="expense-text mono flow-cell">${(row.overviewTotalExp || 0) === 0 ? '-' : '-$' + (row.overviewTotalExp || 0).toLocaleString()}</td>
                            <td class="mono ${(row.overviewDiffAdj || 0) < 0 ? 'expense-text' : ((row.overviewDiffAdj || 0) > 0 ? 'profit-text' : '')}">${(row.overviewDiffAdj || 0) === 0 ? '-' : ((row.overviewDiffAdj || 0) > 0 ? '+$' : '-$') + Math.abs(row.overviewDiffAdj || 0).toLocaleString()}</td>
                            <td class="cell-net-flow mono flow-cell grp-r ${overviewNetFlowSafe < 0 ? 'expense-text' : 'profit-text'}">${overviewNetFlowSafe === 0 ? '0' : (overviewNetFlowSafe > 0 ? '+$' : '-$') + Math.abs(overviewNetFlowSafe).toLocaleString()}</td>
                        `}

                        ${includeRisk ? `
                            <td class="risk-cell grp-l">${renderRiskBadge(row.riskMetrics.dtar, (row.riskMetrics.dtar.val || 0).toFixed(1) + '%')}</td>
                            <td class="risk-cell">${renderRiskBadge(row.riskMetrics.netLev, ((row.riskMetrics.netLev.val || 0) > 500 ? '>500%' : (row.riskMetrics.netLev.val || 0).toFixed(1) + '%'))}</td>
                            <td class="risk-cell">${renderRiskBadge(row.riskMetrics.cashBuffer, ((row.riskMetrics.cashBuffer.val || 0) >= 99 ? '>99月' : (row.riskMetrics.cashBuffer.val || 0).toFixed(1) + '月'))}</td>
                            <td class="risk-cell">${renderRiskBadge(row.riskMetrics.dti, (row.riskMetrics.dti.val || 0).toFixed(1) + '%')}</td>
                            <td class="risk-cell">${renderRiskBadge(row.riskMetrics.expInc, (row.riskMetrics.expInc.val || 0).toFixed(1) + '%')}</td>
                            <td class="risk-cell grp-r">${renderRiskBadge(row.riskMetrics.netCoverage, (row.riskMetrics.netCoverage.val || 0).toFixed(1) + ' 年')}</td>
                        ` : ''}
                    </tr>
                `;
            });

            const renderSumCell = (catIdx, extraBorderCls = "") => {
                const cat = CATEGORIES[catIdx];
                const val = (yearData.categoryYearTotals && yearData.categoryYearTotals[catIdx] !== undefined) ? yearData.categoryYearTotals[catIdx] : 0;
                if (val === 0) return `<td class="${extraBorderCls}">-</td>`;
                if (cat.allowNegative) {
                    const cls = val < 0 ? 'expense-text' : 'profit-text';
                    return `<td class="${cls} mono ${extraBorderCls}">${val > 0 ? '+$' : '-$'}${Math.abs(val).toLocaleString()}</td>`;
                }
                const isExp = cat.isExpense;
                const cls = isExp ? 'expense-text' : '';
                return `<td class="${cls} mono ${extraBorderCls}">${isExp ? '-$' : '$'}${val.toLocaleString()}</td>`;
            };

            const annualInvestCashVal = Number(yearData.annualInvestableCash) || 0;
            const annualInvestClass = annualInvestCashVal >= 0 ? 'profit-text' : 'expense-text';
            const annualInvestSign = annualInvestCashVal >= 0 ? '+$' : '-$';

            let yearRemainingHtml = '-';
            let yearRemainingClass = '';
            if (yearData.yearTotalRemaining !== null && yearData.yearTotalRemaining !== undefined && !isNaN(yearData.yearTotalRemaining)) {
                if (yearData.yearTotalRemaining >= 0) {
                    yearRemainingHtml = `+$${yearData.yearTotalRemaining.toLocaleString()}`;
                    yearRemainingClass = 'profit-text';
                } else {
                    yearRemainingHtml = `-$${Math.abs(yearData.yearTotalRemaining).toLocaleString()}`;
                    yearRemainingClass = 'expense-text';
                }
            }

            const decUnleveragedRatioSafe = Number(yearData.decUnleveragedRatio) || 0;
            const decUnleveragedClass = decUnleveragedRatioSafe >= 60 ? 'profit-text' : (decUnleveragedRatioSafe < 40 ? 'expense-text' : '');

            const yTotals = yearData.categoryYearTotals || [];
            const sumIncRegYear = (yTotals[0] || 0) + (yTotals[1] || 0) + (yTotals[2] || 0);
            const sumExpDailyYear = [3,4,5,6,7,8,9,10].reduce((s, idx) => s + (yTotals[idx] || 0), 0);
            const sumPleFlowYear = (yTotals[12] || 0) - Math.abs(yTotals[13] || 0);
            const sumExpVarYear = Math.abs(yTotals[14] || 0) + Math.abs(yTotals[15] || 0);
            const sumIncVarYear = (yTotals[16] || 0) + (yTotals[17] || 0);

            const decNetSafe = Number(yearData.decNet) || 0;
            const annualNetChangeSafe = Number(yearData.annualNetChange) || 0;
            const overviewYearTotalNetFlowSafe = Number(yearData.overviewYearTotalNetFlow) || 0;
            const currentCashYearSafe = Number(yearData.currentCash) || 0;
            const decReserveYearSafe = Number(yearData.decReserve) || 0;
            const decEstimatedAssetsSafe = Number(yearData.decEstimatedAssets) || 0;

            tableHtml += `
                <tr class="annual-summary-row">
                    <td style="font-weight: bold;">年度總結</td>

                    ${cState.inc_reg ? `
                        <td class="col-collapsed-cell grp-l grp-r profit-text mono">$${sumIncRegYear.toLocaleString()}</td>
                    ` : `
                        ${renderSumCell(0, 'grp-l')}
                        ${renderSumCell(1)}
                        ${renderSumCell(2, 'grp-r')}
                    `}

                    ${cState.exp_daily ? `
                        <td class="col-collapsed-cell grp-l grp-r expense-text mono">-$${sumExpDailyYear.toLocaleString()}</td>
                    ` : `
                        <td class="grp-l mono" style="background-color: var(--budget-blue-bg); font-weight: bold;">${(yearData.yearTotalBudgetLimit || 0) > 0 ? '$' + yearData.yearTotalBudgetLimit.toLocaleString() : '-'}</td>
                        ${renderSumCell(3)}${renderSumCell(4)}${renderSumCell(5)}${renderSumCell(6)}${renderSumCell(7)}${renderSumCell(8)}${renderSumCell(9)}${renderSumCell(10)}
                        <td class="cell-calc-yellow grp-r ${yearRemainingClass}">${yearRemainingHtml}</td>
                    `}

                    ${cState.ple_adj ? `
                        <td class="grp-l expense-text mono">${(yTotals[11] || 0) === 0 ? '-' : '-$' + Math.abs(yTotals[11] || 0).toLocaleString()}</td>
                        <td class="col-collapsed-cell grp-r mono ${sumPleFlowYear > 0 ? 'profit-text' : (sumPleFlowYear < 0 ? 'expense-text' : '')}">
                            ${sumPleFlowYear === 0 ? '0' : (sumPleFlowYear > 0 ? '+$' : '-$') + Math.abs(sumPleFlowYear).toLocaleString()}
                        </td>
                    ` : `
                        ${renderSumCell(11, 'grp-l')}
                        ${renderSumCell(12)}
                        ${renderSumCell(13, 'grp-r')}
                    `}

                    ${cState.exp_var ? `
                        <td class="col-collapsed-cell grp-l grp-r expense-text mono">-$${sumExpVarYear.toLocaleString()}</td>
                    ` : `
                        ${renderSumCell(14, 'grp-l')}
                        ${renderSumCell(15, 'grp-r')}
                    `}

                    ${cState.inc_var ? `
                        <td class="col-collapsed-cell grp-l grp-r profit-text mono">$${sumIncVarYear.toLocaleString()}</td>
                    ` : `
                        ${renderSumCell(16, 'grp-l')}
                        ${renderSumCell(17, 'grp-r')}
                    `}

                    ${renderSumCell(18)}

                    ${cState.cash_mon ? `
                        <td class="cash-col grp-l grp-r">$${currentCashYearSafe.toLocaleString()}</td>
                    ` : `
                        <td class="cash-col grp-l">$${currentCashYearSafe.toLocaleString()}</td>
                        <td style="background-color: #eef3ef; color: var(--sage-primary); font-weight: 700;">$${decReserveYearSafe.toLocaleString()}</td>
                        <td class="cell-calc-yellow grp-r ${annualInvestClass}" style="font-size: 13.5px;" title="12月期末現金 - 12月固定預備金 = 年度可投資總額">
                            🎯${annualInvestSign}${Math.abs(annualInvestCashVal).toLocaleString()}
                        </td>
                    `}

                    ${cState.asset_calc ? `
                        <td class="cell-calc-yellow grp-l ${decNetSafe >= 0 ? 'profit-text' : 'expense-text'}" title="12月年末實際淨資產餘額 (全年度淨增減: ${annualNetChangeSafe >= 0 ? '+$' : '-$'}${Math.abs(annualNetChangeSafe).toLocaleString()})">${decNetSafe >= 0 ? '+$' : '-$'}${Math.abs(decNetSafe).toLocaleString()}</td>
                        <td class="cell-calc-yellow grp-r">${yearData.annualGrowthRateStr || '-'}</td>
                    ` : `
                        <td class="grp-l">-</td><td>-</td><td>-</td><td>-</td><td>-</td>
                        <td class="cell-calc-yellow">$${decEstimatedAssetsSafe.toLocaleString()}</td>
                        <td class="cell-calc-yellow ${decNetSafe >= 0 ? 'profit-text' : 'expense-text'}" title="12月年末實際淨資產餘額 (全年度淨增減: ${annualNetChangeSafe >= 0 ? '+$' : '-$'}${Math.abs(annualNetChangeSafe).toLocaleString()})">${decNetSafe >= 0 ? '+$' : '-$'}${Math.abs(decNetSafe).toLocaleString()}</td>
                        <td class="cell-calc-yellow">${yearData.annualGrowthRateStr || '-'}</td>
                        <td class="cell-calc-yellow grp-r ${decUnleveragedClass}">${decUnleveragedRatioSafe.toFixed(1)}%</td>
                    `}

                    ${cState.overview ? `
                        <td class="cell-net-flow mono grp-l grp-r ${overviewYearTotalNetFlowSafe >= 0 ? 'profit-text' : 'expense-text'}">${overviewYearTotalNetFlowSafe === 0 ? '0' : (overviewYearTotalNetFlowSafe > 0 ? '+$' : '-$') + Math.abs(overviewYearTotalNetFlowSafe).toLocaleString()}</td>
                    ` : `
                        <td class="mono grp-l">${(yearData.overviewYearTotalInc || 0) === 0 ? '-' : '$' + (yearData.overviewYearTotalInc || 0).toLocaleString()}</td>
                        <td class="expense-text mono">${(yearData.overviewYearTotalExp || 0) === 0 ? '-' : '-$' + (yearData.overviewYearTotalExp || 0).toLocaleString()}</td>
                        <td class="mono ${(yearData.overviewYearTotalAdj || 0) < 0 ? 'expense-text' : ((yearData.overviewYearTotalAdj || 0) > 0 ? 'profit-text' : '')}">${(yearData.overviewYearTotalAdj || 0) === 0 ? '-' : ((yearData.overviewYearTotalAdj || 0) > 0 ? '+$' : '-$') + Math.abs(yearData.overviewYearTotalAdj || 0).toLocaleString()}</td>
                        <td class="cell-net-flow mono grp-r ${overviewYearTotalNetFlowSafe >= 0 ? 'profit-text' : 'expense-text'}">${overviewYearTotalNetFlowSafe === 0 ? '0' : (overviewYearTotalNetFlowSafe > 0 ? '+$' : '-$') + Math.abs(overviewYearTotalNetFlowSafe).toLocaleString()}</td>
                    `}

                    ${includeRisk ? '<td colspan="6" class="grp-l grp-r" style="color:var(--sage-muted); font-size:12px;">(風控動態監控)</td>' : ''}
                </tr>
            `;

            tableHtml += `</tbody></table>`;
            return tableHtml;
        }

        /* 🔄 上下財報表格左右捲動雙向連動（防回彈抖動） */
        let _pairedScrollLockEl = null;
        let _pairedScrollLockTimer = null;
        function syncPairedHorizontalScroll(srcEl, targetId) {
            if (!srcEl || !targetId) return;
            if (_pairedScrollLockEl === srcEl) return;
            const targetEl = document.getElementById(targetId);
            if (!targetEl) return;
            if (Math.abs(targetEl.scrollLeft - srcEl.scrollLeft) < 1) return;
            _pairedScrollLockEl = targetEl;
            targetEl.scrollLeft = srcEl.scrollLeft;
            if (_pairedScrollLockTimer) clearTimeout(_pairedScrollLockTimer);
            _pairedScrollLockTimer = setTimeout(() => { _pairedScrollLockEl = null; }, 60);
        }

        /* 🛡️ 2. 風控體檢專屬表格生成函式 */
        function generateRiskOnlyTable(yearData, y) {
            let html = `
                <table class="risk-only-table">
                    <colgroup>
                        <col style="width: 64px;">
                        <col style="width: 116px;">
                        <col style="width: 116px;">
                        <col style="width: 126px;">
                        <col style="width: 126px;">
                        <col style="width: 126px;">
                        <col style="width: 126px;">
                        <col style="width: 126px;">
                        <col style="width: 126px;">
                        <col style="width: 116px;">
                    </colgroup>
                    <thead>
                        <tr><th colspan="10" class="year-header" style="background:var(--sage-primary);"><div class="year-header-inner"><span>🛡️ ${yearData.yearNum} 年 (第 ${y} 年度) 財務健康與風控指標體檢</span><button type="button" class="btn-year-archive no-print" onclick="archiveLedgerYear(${yearData.yearNum})" title="收納此年度至上方收納列">📦 收納</button></div></th></tr>
                        <tr>
                            <th>月份</th>
                            <th class="cash-col">期末現金</th>
                            <th class="cell-calc-yellow">實際淨資產</th>
                            <th>1. 資產負債比<span class="th-formula-note">(總負債 ÷ 總資產)</span></th>
                            <th>2. 淨值槓桿率<span class="th-formula-note">(總負債 ÷ 實際淨資產)</span></th>
                            <th>3. 現金緩衝月數<span class="th-formula-note">(期末現金 ÷ 當月支出)</span></th>
                            <th>4. 貸款負擔比<span class="th-formula-note">(固定借貸 ÷ 當月總收入)</span></th>
                            <th>5. 支出收入比<span class="th-formula-note">(當月支出 ÷ 當月總收入)</span></th>
                            <th>6. 淨資產覆蓋年數<span class="th-formula-note">(實際淨資產 ÷ 真實年化支出)</span></th>
                            <th class="cell-net-flow">收支淨額</th>
                        </tr>
                    </thead>
                    <tbody>
            `;
            yearData.monthRows.forEach(row => {
                const r = row.riskMetrics;
                const currentCashSafe = Number(row.currentCash) || 0;
                const realNetAssetSafe = Number(row.realNetAsset) || 0;
                const overviewNetFlowSafe = Number(row.overviewNetFlow) || 0;

                html += `
                    <tr>
                        <td style="font-weight: bold;">${row.monthName}</td>
                        <td class="cash-col">$${currentCashSafe.toLocaleString()}</td>
                        <td class="cell-calc-yellow ${realNetAssetSafe >= 0 ? 'profit-text' : 'expense-text'}">${realNetAssetSafe >= 0 ? '+$' : '-$'}${Math.abs(realNetAssetSafe).toLocaleString()}</td>
                        <td>${renderRiskBadge(r.dtar, (r.dtar.val || 0).toFixed(1) + '%')}</td>
                        <td>${renderRiskBadge(r.netLev, ((r.netLev.val || 0) > 500 ? '>500%' : (r.netLev.val || 0).toFixed(1) + '%'))}</td>
                        <td>${renderRiskBadge(r.cashBuffer, ((r.cashBuffer.val || 0) >= 99 ? '>99月' : (r.cashBuffer.val || 0).toFixed(1) + '月'))}</td>
                        <td>${renderRiskBadge(r.dti, (r.dti.val || 0).toFixed(1) + '%')}</td>
                        <td>${renderRiskBadge(r.expInc, (r.expInc.val || 0).toFixed(1) + '%')}</td>
                        <td>${renderRiskBadge(r.netCoverage, (r.netCoverage.val || 0).toFixed(1) + ' 年')}</td>
                        <td class="cell-net-flow ${overviewNetFlowSafe >= 0 ? 'profit-text' : 'expense-text'}">${overviewNetFlowSafe >= 0 ? '+$' : '-$'}${Math.abs(overviewNetFlowSafe).toLocaleString()}</td>
                    </tr>
                `;
            });
            html += `</tbody></table>`;
            return html;
        }

        /* 📑 3. 單一年度財務損益與資產負債表生成函式 */
        function generatePnLViewHtml(yearData, y) {
            const yr = yearData.yearNum;
            const ym = yearData.monthRows;

            let maxIncomeCatName = "無收入";
            let maxIncomeCatPct = 0;
            if ((yearData.pnlYearTotalIncome || 0) > 0) {
                let maxVal = -1;
                let maxIdx = 0;
                [0, 1, 2, 12, 16, 17].forEach(idx => {
                    const val = (yearData.categoryYearTotals && yearData.categoryYearTotals[idx]) || 0;
                    if (val > maxVal) {
                        maxVal = val;
                        maxIdx = idx;
                    }
                });
                maxIncomeCatName = maxIdx === 2 ? customIncomeName1 : CATEGORIES[maxIdx].name.replace(/<br\s*[\/]?>/gi, ' ');
                maxIncomeCatPct = (((maxVal || 0) / yearData.pnlYearTotalIncome) * 100).toFixed(2);
            }

            const pnlRate = (yearData.pnlYearTotalIncome || 0) > 0 ? (((yearData.pnlYearTotalNet || 0) / yearData.pnlYearTotalIncome) * 100).toFixed(2) : 0;
            const pnlRateSign = pnlRate >= 0 ? '+' : '';

            const renderPnLDataRow = (title, catIdx, totalParent, isExpense = false, isDiffRow = false) => {
                const vals = ym.map(m => (m.catVals && m.catVals[catIdx] !== undefined) ? m.catVals[catIdx] : 0);
                const sum = vals.reduce((a, b) => a + b, 0);
                const pct = totalParent > 0 ? ((sum / totalParent) * 100).toFixed(2) + '%' : '0.00%';
                const highlightClass = isDiffRow ? 'pnl-diff-highlight' : '';

                return `
                    <tr class="child-row group-${isExpense ? 'expense' : 'income'}-${yr} ${highlightClass}">
                        <td style="padding-left: 28px;">${title}</td>
                        ${vals.map(v => {
                            if (v === 0) return '<td class="mono">-</td>';
                            if (catIdx === 18) {
                                const s = v > 0 ? '+$' : '-$';
                                return `<td class="mono ${v < 0 ? 'expense-text' : 'profit-text'}">${s}${Math.abs(v).toLocaleString()}</td>`;
                            }
                            return `<td class="mono">${v.toLocaleString()}</td>`;
                        }).join('')}
                        <td class="mono" style="font-weight:700;">
                            ${sum === 0 ? '-' : (catIdx === 18 ? (sum > 0 ? '+$' : '-$') + Math.abs(sum).toLocaleString() : sum.toLocaleString())}
                        </td>
                        <td class="mono">${pct}</td>
                    </tr>
                `;
            };

            const renderAssetRow = (title, getValFn, isDebt = false) => {
                const vals = ym.map(m => getValFn(m) || 0);
                const firstVal = vals[0] || 0;
                const lastVal = vals[11] || 0;
                const diffAmt = lastVal - firstVal;
                let diffPctStr = "-";
                if (firstVal !== 0) {
                    const pct = ((diffAmt / Math.abs(firstVal)) * 100).toFixed(2);
                    diffPctStr = (pct > 0 ? '+' : '') + pct + '%';
                }

                let amtColorClass = '';
                if (diffAmt !== 0) {
                    if (isDebt) amtColorClass = diffAmt < 0 ? 'profit-text' : 'expense-text';
                    else amtColorClass = diffAmt > 0 ? 'profit-text' : 'expense-text';
                }

                const diffSign = diffAmt > 0 ? '+' : (diffAmt < 0 ? '-' : '');

                return `
                    <tr>
                        <td>${title}</td>
                        ${vals.map(v => `<td class="mono">${v === 0 ? '-' : v.toLocaleString()}</td>`).join('')}
                        <td class="mono ${amtColorClass}" style="font-weight:700;" title="${isDebt ? '負債變動 (負數為減少還款)' : '資產變動'}">
                            ${diffAmt === 0 ? '0' : diffSign + Math.abs(diffAmt).toLocaleString()}
                        </td>
                        <td class="mono ${amtColorClass}">${diffPctStr}</td>
                    </tr>
                `;
            };

            const incSum = yearData.pnlYearTotalIncome || 0;
            const expSum = yearData.pnlYearTotalExpense || 0;
            const netSum = yearData.pnlYearTotalNet || 0;
            const decNetVal = yearData.decNet || 0;
            const netStr = (netSum >= 0 ? '+$' : '-$') + Math.abs(netSum).toLocaleString();
            const isCollapsed = pnlCollapsedYears.has(yr);

            return `
                <div class="pnl-year-header is-collapsible" onclick="togglePnLYearCard(${yr})" title="點擊收合或展開 ${yr} 年度報表">
                    <span class="pnl-year-header-left">
                        <span class="pnl-year-chevron">▼</span>
                        <span>📑 ${yr} 年度財務損益與資產負債表 (第 ${y} 年度)</span>
                    </span>
                    <span class="pnl-year-header-right">
                        <span class="pnl-header-mini-summary mono">
                            <span>收 $${incSum.toLocaleString()}</span>
                            <span style="opacity:0.5;">｜</span>
                            <span>支 $${expSum.toLocaleString()}</span>
                            <span style="opacity:0.5;">｜</span>
                            <span style="color:${netSum >= 0 ? '#a7f3d0' : '#fecdd3'};">結餘 ${netStr}</span>
                            <span style="opacity:0.5;">｜</span>
                            <span style="color:#bae6fd;">淨資產 $${decNetVal.toLocaleString()}</span>
                        </span>
                        <span class="pnl-header-source-tag" style="font-size:12.5px; font-weight:normal; opacity:0.85;">數據來源：流水帳即時連動</span>
                        <button type="button" class="pnl-year-toggle-pill" onclick="event.stopPropagation(); scrollToPnLTop();" title="平滑捲回頂部年度損益總控條">⬆️ 置頂</button>
                        <button type="button" class="pnl-year-toggle-pill" id="pnlTogglePill_${yr}" onclick="event.stopPropagation(); togglePnLYearCard(${yr});">${isCollapsed ? '展開' : '收合'}</button>
                    </span>
                </div>
                <div class="pnl-content">
                    <div class="kpi-grid pnl-sec-kpi">
                        <div class="kpi-card">
                            <div class="title">年度總收入</div>
                            <div class="value" style="color: #1e3a8a;">$${(yearData.pnlYearTotalIncome || 0).toLocaleString()}</div>
                            <div class="sub">主要來源：${maxIncomeCatName} (${maxIncomeCatPct}%)</div>
                        </div>
                        <div class="kpi-card">
                            <div class="title">年度總支出</div>
                            <div class="value" style="color: #b8334a;">$${(yearData.pnlYearTotalExpense || 0).toLocaleString()}</div>
                            <div class="sub">佔總收入 ${(yearData.pnlYearTotalIncome || 0) > 0 ? (((yearData.pnlYearTotalExpense || 0) / yearData.pnlYearTotalIncome) * 100).toFixed(2) : 0}%</div>
                        </div>
                        <div class="kpi-card">
                            <div class="title">年度總損益 (結餘)</div>
                            <div class="value ${(yearData.pnlYearTotalNet || 0) >= 0 ? 'profit-text' : 'expense-text'}">
                                ${(yearData.pnlYearTotalNet || 0) >= 0 ? '+$' : '-$'}${Math.abs(yearData.pnlYearTotalNet || 0).toLocaleString()}
                            </div>
                            <div class="sub ${(yearData.pnlYearTotalNet || 0) >= 0 ? 'positive' : 'negative'}">淨損益率 ${pnlRateSign}${pnlRate}%</div>
                        </div>
                        <div class="kpi-card">
                            <div class="title">年末實際淨資產</div>
                            <div class="value" style="color: #0369a1;">$${(yearData.decNet || 0).toLocaleString()}</div>
                            <div class="sub ${(yearData.annualNetChange || 0) >= 0 ? 'positive' : 'negative'}">年度增減 ${(yearData.annualNetChange || 0) >= 0 ? '+$' : '-$'}${Math.abs(yearData.annualNetChange || 0).toLocaleString()} (${yearData.annualGrowthRateStr || '-'})</div>
                        </div>
                    </div>

                    <div class="pnl-chart-box pnl-sec-topchart">
                        <div class="pnl-chart-title">年度每月收支與損益趨勢比較圖 (${yr})</div>
                        <div class="pnl-chart-container-large">
                            <canvas id="pnl_top_chart_${yr}"></canvas>
                        </div>
                    </div>

                    <div class="pnl-sec-income">
                    <div style="font-size:15px; font-weight:700; color:var(--text-title); margin:20px 0 10px 0; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
                        <span>損益表 (Income Statement - ${yr})</span>
                        <button type="button" class="btn-pnl-unit-toggle ${pnlUnitWanMode ? 'is-wan' : ''}" onclick="togglePnlWanUnit()" title="切換金額顯示單位（原值精準到元 / 萬元精簡格式）">
                            ${pnlUnitWanMode ? '🔢 單位：萬（點切原值）' : '🔢 單位：元（點切萬）'}
                        </button>
                    </div>
                    <div class="pnl-table-wrap" id="single_pnl_wrap1_${yr}" onscroll="syncPairedHorizontalScroll(this, 'single_pnl_wrap2_${yr}')">
                        <table class="pnl-table single-pnl-aligned">
                            <colgroup>
                                <col style="width: 230px;">
                                <col><col><col><col><col><col>
                                <col><col><col><col><col><col>
                                <col style="width: 115px;"><col style="width: 95px;">
                            </colgroup>
                            <thead>
                                <tr>
                                    <th>項目 (${yr})</th>
                                    ${MONTHS.map(m => `<th>${m}</th>`).join('')}
                                    <th>年度累計</th>
                                    <th>佔比</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr class="row-category">
                                    <td>
                                        <button class="toggle-btn" id="btn-income-${yr}" onclick="togglePnLGroup('income-${yr}')">▼</button>
                                        總收入
                                    </td>
                                    ${ym.map(m => `<td class="mono">${(m.pnlIncome || 0) === 0 ? '-' : (m.pnlIncome || 0).toLocaleString()}</td>`).join('')}
                                    <td class="mono" style="font-weight:700;">$${(yearData.pnlYearTotalIncome || 0).toLocaleString()}</td>
                                    <td class="mono">100.00%</td>
                                </tr>
                                ${renderPnLDataRow('薪資主動收入', 0, yearData.pnlYearTotalIncome || 0, false)}
                                ${renderPnLDataRow('儲蓄利息/回饋', 1, yearData.pnlYearTotalIncome || 0, false)}
                                ${renderPnLDataRow(customIncomeName1, 2, yearData.pnlYearTotalIncome || 0, false)}
                                ${renderPnLDataRow('質押本金借出 (現金流入)', 12, yearData.pnlYearTotalIncome || 0, false)}
                                ${renderPnLDataRow('賣股票基金股利', 16, yearData.pnlYearTotalIncome || 0, false)}
                                ${renderPnLDataRow('其他收入', 17, yearData.pnlYearTotalIncome || 0, false)}

                                <tr class="row-category">
                                    <td>
                                        <button class="toggle-btn" id="btn-expense-${yr}" onclick="togglePnLGroup('expense-${yr}')">▼</button>
                                        總支出
                                    </td>
                                    ${ym.map(m => `<td class="mono">${(m.pnlExpense || 0) === 0 ? '-' : (m.pnlExpense || 0).toLocaleString()}</td>`).join('')}
                                    <td class="mono expense-text" style="font-weight:700;">$${(yearData.pnlYearTotalExpense || 0).toLocaleString()}</td>
                                    <td class="mono">${(yearData.pnlYearTotalIncome || 0) > 0 ? (((yearData.pnlYearTotalExpense || 0) / yearData.pnlYearTotalIncome) * 100).toFixed(2) + '%' : '0.00%'}</td>
                                </tr>
                                ${renderPnLDataRow('固定支出 月費', 3, yearData.pnlYearTotalExpense || 0, true)}
                                ${renderPnLDataRow('固定支出 保險', 4, yearData.pnlYearTotalExpense || 0, true)}
                                ${renderPnLDataRow('固定支出 借貸', 5, yearData.pnlYearTotalExpense || 0, true)}
                                ${renderPnLDataRow('信用卡日常', 6, yearData.pnlYearTotalExpense || 0, true)}
                                ${renderPnLDataRow('提款轉帳現金', 7, yearData.pnlYearTotalExpense || 0, true)}
                                ${renderPnLDataRow('其他支出', 8, yearData.pnlYearTotalExpense || 0, true)}
                                ${renderPnLDataRow(customBackupName1, 9, yearData.pnlYearTotalExpense || 0, true)}
                                ${renderPnLDataRow(customBackupName2, 10, yearData.pnlYearTotalExpense || 0, true)}
                                ${renderPnLDataRow('質押利息還款', 11, yearData.pnlYearTotalExpense || 0, true)}
                                ${renderPnLDataRow('質押本金還款 (現金流出)', 13, yearData.pnlYearTotalExpense || 0, true)}
                                ${renderPnLDataRow('投資股票基金', 14, yearData.pnlYearTotalExpense || 0, true)}
                                ${renderPnLDataRow('其他投資', 15, yearData.pnlYearTotalExpense || 0, true)}

                                <tr class="pnl-diff-highlight">
                                    <td style="padding-left: 14px; font-weight:700;">帳差調整 <span style="font-size:10.5px; font-weight:normal;">(正數加計／負數扣除)</span></td>
                                    ${ym.map(m => {
                                        const v = (m.catVals && m.catVals[18]) ? m.catVals[18] : 0;
                                        if (v === 0) return '<td class="mono">-</td>';
                                        return `<td class="mono ${v < 0 ? 'expense-text' : 'profit-text'}">${v > 0 ? '+$' : '-$'}${Math.abs(v).toLocaleString()}</td>`;
                                    }).join('')}
                                    <td class="mono ${(yearData.overviewYearTotalAdj || 0) < 0 ? 'expense-text' : ((yearData.overviewYearTotalAdj || 0) > 0 ? 'profit-text' : '')}" style="font-weight:700;">
                                        ${(yearData.overviewYearTotalAdj || 0) === 0 ? '-' : ((yearData.overviewYearTotalAdj || 0) > 0 ? '+$' : '-$') + Math.abs(yearData.overviewYearTotalAdj || 0).toLocaleString()}
                                    </td>
                                    <td class="mono">-</td>
                                </tr>

                                <tr class="row-summary">
                                    <td style="padding-left: 14px; font-weight:700;">總損益 (結餘)</td>
                                    ${ym.map(m => {
                                        const cls = (m.pnlNet || 0) >= 0 ? 'profit-text' : 'expense-text';
                                        return `<td class="mono ${cls}">${(m.pnlNet || 0) === 0 ? '0' : ((m.pnlNet || 0) > 0 ? '+' : '-') + Math.abs(m.pnlNet || 0).toLocaleString()}</td>`;
                                    }).join('')}
                                    <td class="mono ${(yearData.pnlYearTotalNet || 0) >= 0 ? 'profit-text' : 'expense-text'}" style="font-weight:700;">
                                        ${(yearData.pnlYearTotalNet || 0) >= 0 ? '+$' : '-$'}${Math.abs(yearData.pnlYearTotalNet || 0).toLocaleString()}
                                    </td>
                                    <td class="mono ${(yearData.pnlYearTotalNet || 0) >= 0 ? 'profit-text' : 'expense-text'}">${pnlRateSign}${pnlRate}%</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    </div>
                    <div class="pnl-sec-assets">
                    <div style="font-size:15px; font-weight:700; color:var(--text-title); margin:22px 0 10px 0; display:flex; align-items:center; gap:6px;">
                        <span>資產與負債變動 (Assets & Liabilities - ${yr})</span>
                    </div>
                    <div class="pnl-table-wrap" id="single_pnl_wrap2_${yr}" onscroll="syncPairedHorizontalScroll(this, 'single_pnl_wrap1_${yr}')">
                        <table class="assets-table single-assets-aligned">
                            <colgroup>
                                <col class="col-item">
                                <col class="col-month"><col class="col-month"><col class="col-month">
                                <col class="col-month"><col class="col-month"><col class="col-month">
                                <col class="col-month"><col class="col-month"><col class="col-month">
                                <col class="col-month"><col class="col-month"><col class="col-month">
                                <col class="col-diff-amt">
                                <col class="col-diff-pct">
                            </colgroup>
                            <thead>
                                <tr>
                                    <th>項目 (${yr})</th>
                                    ${MONTHS.map(m => `<th>${m}</th>`).join('')}
                                    <th>年度增減<br><span style="font-size:10px; font-weight:normal;">(年末-年初)</span></th>
                                    <th>成長率<br><span style="font-size:10px; font-weight:normal;">(增額/年初)</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                ${renderAssetRow('股票基金成本', m => m.stockCost, false)}
                                ${renderAssetRow('股票基金現值', m => m.stockMarket, false)}
                                ${renderAssetRow('淨損 (未實現損益)', m => m.netStockGainLoss, false)}
                                ${renderAssetRow('質押負債', m => m.stockPledge, true)}
                                ${renderAssetRow('借貸負債', m => m.creditLoan, true)}
                                <tr class="row-summary">
                                    <td>實際淨資產</td>
                                    ${ym.map(m => `<td class="mono">${(m.realNetAsset || 0) === 0 ? '-' : (m.realNetAsset || 0).toLocaleString()}</td>`).join('')}
                                    <td class="mono ${(yearData.annualNetChange || 0) >= 0 ? 'profit-text' : 'expense-text'}" style="font-weight:700;">
                                        ${(yearData.annualNetChange || 0) >= 0 ? '+' : '-'}${Math.abs(yearData.annualNetChange || 0).toLocaleString()}
                                    </td>
                                    <td class="mono ${(yearData.annualNetChange || 0) >= 0 ? 'profit-text' : 'expense-text'}">${yearData.annualGrowthRateStr || '-'}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    </div>
                    <div class="pnl-bottom-charts pnl-sec-bottomcharts">
                        <div class="pnl-chart-box">
                            <div class="pnl-chart-title">圖表1：股票基金成本、現值與淨損比較圖 (${yr})</div>
                            <div class="pnl-chart-container-small">
                                <canvas id="pnl_invest_chart_${yr}"></canvas>
                            </div>
                        </div>
                        <div class="pnl-chart-box">
                            <div class="pnl-chart-title">圖表2：負債結構與實際淨資產比較圖 (${yr})</div>
                            <div class="pnl-chart-container-small">
                                <canvas id="pnl_balance_chart_${yr}"></canvas>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        }

        /* 📈 4. 連續年度財務損益與資產累積表生成函式 */
        function generateMultiPnLViewHtml(multiYears) {
            if (!multiYears || multiYears.length === 0) return '<div style="padding:20px;">無可顯示之年度資料</div>';

            const startYr = multiYears[0].yearNum;
            const endYr = multiYears[multiYears.length - 1].yearNum;
            const yrSpanStr = startYr === endYr ? `${startYr} 年` : `${startYr} ~ ${endYr} 年 (連續 ${multiYears.length} 年)`;

            const grandTotalInc = multiYears.reduce((s, y) => s + (y.pnlYearTotalIncome || 0), 0);
            const grandTotalExp = multiYears.reduce((s, y) => s + (y.pnlYearTotalExpense || 0), 0);
            const grandTotalNet = multiYears.reduce((s, y) => s + (y.pnlYearTotalNet || 0), 0);
            const lastYearData = multiYears[multiYears.length - 1];
            const endDecNet = lastYearData ? (lastYearData.decNet || 0) : 0;
            const firstJanNet = (multiYears[0] && multiYears[0].monthRows && multiYears[0].monthRows[0]) ? (multiYears[0].monthRows[0].realNetAsset || 0) : 0;
            const periodNetGrowth = endDecNet - firstJanNet;
            const periodGrowthPctStr = firstJanNet !== 0 ? (((endDecNet / firstJanNet) - 1) * 100).toFixed(2) + '%' : '-';
            const yrCount = Math.max(1, multiYears.length);
            let cagrStr = '';
            if (yrCount >= 2 && firstJanNet > 0 && endDecNet > 0) {
                const cagrVal = (Math.pow(endDecNet / firstJanNet, 1 / yrCount) - 1) * 100;
                cagrStr = ` · 年化 CAGR ${cagrVal >= 0 ? '+' : ''}${cagrVal.toFixed(2)}%`;
            }

            const displaySegments = [];
            let ptr = 0;
            while (ptr < multiYears.length) {
                const currentYr = multiYears[ptr].yearNum;
                if (!collapsedYearsMap[currentYr]) {
                    displaySegments.push({ type: 'year', data: multiYears[ptr] });
                    ptr++;
                } else {
                    let rangeYears = [];
                    const rangeStart = currentYr;
                    let rangeEnd = currentYr;
                    while (ptr < multiYears.length && collapsedYearsMap[multiYears[ptr].yearNum]) {
                        rangeYears.push(multiYears[ptr]);
                        rangeEnd = multiYears[ptr].yearNum;
                        ptr++;
                    }
                    displaySegments.push({
                        type: 'collapsedRange',
                        startYear: rangeStart,
                        endYear: rangeEnd,
                        count: rangeYears.length,
                        yearsInRange: rangeYears
                    });
                }
            }

            const multiMinTableWidth = 220 + displaySegments.reduce((acc, seg) => acc + (seg.type === 'year' ? 136 : 112), 0) + 172;
            const generateMultiColgroup = () => {
                return `
                    <colgroup>
                        <col style="width: 230px;">
                        ${displaySegments.map(seg => {
                            if (seg.type === 'year') return `<col>`;
                            return `<col style="width: 94px;">`;
                        }).join('')}
                        <col style="width: 150px;">
                    </colgroup>
                `;
            };

            const renderMultiHeaderTh = () => {
                return displaySegments.map(seg => {
                    if (seg.type === 'year') {
                        const y = seg.data;
                        return `
                            <th class="col-multi-year">
                                <div><button type="button" class="btn-multi-year-drill" onclick="drillDownMultiYearToSinglePnL(${y.yearNum})" title="點擊直接跳轉至 ${y.yearNum} 年度損益表檢視 12 個月明細">${y.yearNum}年</button></div>
                                <button class="btn-year-collapse" onclick="toggleYearCollapse(${y.yearNum})" title="收折此年份">◀收合</button>
                            </th>
                        `;
                    } else {
                        const label = seg.count === 1 ? `${seg.startYear}年` : `${seg.startYear.toString().slice(-2)}~${seg.endYear.toString().slice(-2)}年`;
                        return `
                            <th class="col-year-collapsed-range" onclick="expandCollapsedRange(${seg.startYear}, ${seg.endYear})" title="已收折 ${seg.startYear} ~ ${seg.endYear} 年 (共 ${seg.count} 年累計)，點擊全部展開">
                                <div style="font-size:11px; font-weight:bold; line-height:1.2;">${label}</div>
                                <div class="btn-range-expand">${seg.count}年加總 ►</div>
                            </th>
                        `;
                    }
                }).join('');
            };

            const renderMultiDataRow = (title, catIdx, isExpense = false, isDiffRow = false) => {
                const highlightClass = isDiffRow ? 'pnl-diff-highlight' : '';
                const sum = multiYears.reduce((acc, y) => acc + ((y.categoryYearTotals && y.categoryYearTotals[catIdx]) || 0), 0);

                return `
                    <tr class="child-row group-${isExpense ? 'expense' : 'income'}-multi ${highlightClass}">
                        <td style="padding-left: 28px;">${title}</td>
                        ${displaySegments.map(seg => {
                            if (seg.type === 'year') {
                                const v = (seg.data.categoryYearTotals && seg.data.categoryYearTotals[catIdx]) || 0;
                                if (v === 0) return '<td class="mono col-multi-year">-</td>';
                                if (catIdx === 18) {
                                    const s = v > 0 ? '+$' : '-$';
                                    return `<td class="mono col-multi-year ${v < 0 ? 'expense-text' : 'profit-text'}">${s}${Math.abs(v).toLocaleString()}</td>`;
                                }
                                return `<td class="mono col-multi-year">${v.toLocaleString()}</td>`;
                            } else {
                                const rangeSum = (seg.yearsInRange || []).reduce((acc, y) => acc + ((y.categoryYearTotals && y.categoryYearTotals[catIdx]) || 0), 0);
                                if (rangeSum === 0) {
                                    return `<td class="col-year-collapsed-range mono" onclick="expandCollapsedRange(${seg.startYear}, ${seg.endYear})" title="${seg.startYear}~${seg.endYear} (共${seg.count}年累計): $0 (點擊展開)">-</td>`;
                                }
                                let displayStr = rangeSum.toLocaleString();
                                let colorClass = '';
                                if (catIdx === 18) {
                                    displayStr = (rangeSum > 0 ? '+$' : '-$') + Math.abs(rangeSum).toLocaleString();
                                    colorClass = rangeSum < 0 ? 'expense-text' : 'profit-text';
                                } else if (isExpense) {
                                    displayStr = '-$' + rangeSum.toLocaleString();
                                    colorClass = 'expense-text';
                                }
                                return `<td class="col-year-collapsed-range mono ${colorClass}" onclick="expandCollapsedRange(${seg.startYear}, ${seg.endYear})" title="${seg.startYear}~${seg.endYear} (共${seg.count}年累計): ${displayStr} (點擊展開)">${displayStr}</td>`;
                            }
                        }).join('')}
                        <td class="mono col-multi-total" style="font-weight:700;">
                            ${sum === 0 ? '-' : (catIdx === 18 ? (sum > 0 ? '+$' : '-$') + Math.abs(sum).toLocaleString() : sum.toLocaleString())}
                            ${(sum !== 0 && yrCount >= 2) ? `<span class="multi-total-avg-sub">年均 ${catIdx === 18 ? (sum > 0 ? '+$' : '-$') + Math.abs(Math.round(sum / yrCount)).toLocaleString() : '$' + Math.round(sum / yrCount).toLocaleString()}</span>` : ''}
                        </td>
                    </tr>
                `;
            };

            const renderMultiAssetRow = (title, getValFn, isDebt = false) => {
                const firstVal = getValFn(multiYears[0]) || 0;
                const lastVal = getValFn(multiYears[multiYears.length - 1]) || 0;
                const diffAmt = lastVal - firstVal;
                let amtColorClass = '';
                if (diffAmt !== 0) {
                    if (isDebt) amtColorClass = diffAmt < 0 ? 'profit-text' : 'expense-text';
                    else amtColorClass = diffAmt > 0 ? 'profit-text' : 'expense-text';
                }
                const diffSign = diffAmt > 0 ? '+' : (diffAmt < 0 ? '-' : '');

                return `
                    <tr>
                        <td>${title}</td>
                        ${displaySegments.map(seg => {
                            if (seg.type === 'year') {
                                const v = getValFn(seg.data) || 0;
                                return `<td class="mono col-multi-year">${v === 0 ? '-' : v.toLocaleString()}</td>`;
                            } else {
                                const list = seg.yearsInRange || [];
                                const endValOfRange = list.length > 0 ? (getValFn(list[list.length - 1]) || 0) : 0;
                                const startValOfRange = list.length > 0 ? (getValFn(list[0]) || 0) : 0;
                                const changeVal = endValOfRange - startValOfRange;
                                const changeSign = changeVal > 0 ? '+' : (changeVal < 0 ? '-' : '');
                                return `
                                    <td class="col-year-collapsed-range mono" onclick="expandCollapsedRange(${seg.startYear}, ${seg.endYear})" title="${seg.startYear}~${seg.endYear} (${seg.endYear}年末餘額: $${endValOfRange.toLocaleString()}，區間增減: ${changeSign}$${Math.abs(changeVal).toLocaleString()}) (點擊展開)">
                                        ${endValOfRange === 0 ? '-' : endValOfRange.toLocaleString()}
                                    </td>
                                `;
                            }
                        }).join('')}
                        <td class="mono col-multi-total ${amtColorClass}" style="font-weight:700;">
                            ${diffAmt === 0 ? '0' : diffSign + Math.abs(diffAmt).toLocaleString()}
                        </td>
                    </tr>
                `;
            };

            const colgroupStr = generateMultiColgroup();
            const headerThStr = renderMultiHeaderTh();

            const multiModeDefs = [
                { key: 'all', label: '📋 全部內容' },
                { key: 'income_only', label: '📑 僅損益表' },
                { key: 'assets_only', label: '🏦 僅資產與負債' },
                { key: 'charts_only', label: '📊 僅圖表分析' },
                { key: 'tables_only', label: '🔢 純數字表' }
            ];
            const multiModePills = multiModeDefs.map(m =>
                `<button type="button" class="pnl-mode-pill ${multiPnlSectionMode === m.key ? 'active' : ''}" data-mode="${m.key}" onclick="setMultiPnLSectionMode('${m.key}')">${m.label}</button>`
            ).join('');

            return `
                <div class="pnl-year-header">
                    <span>📈 連續年度財務損益與資產累積表 (${yrSpanStr})</span>
                    <span style="font-size:12.5px; font-weight:normal; opacity:0.9;">點擊表頭年份可直跳該年 12 個月損益明細</span>
                </div>
                <div class="pnl-content">
                    <div id="multiPnlControlBar" class="pnl-control-bar" style="margin-bottom:16px;">
                        <div class="pnl-control-row">
                            <div class="pnl-control-group">
                                <span class="pnl-control-label">👁️ 顯示模組：</span>
                                ${multiModePills}
                            </div>
                            <div class="pnl-control-group">
                                <span class="pnl-control-label">🗜️ 年份折疊：</span>
                                <button type="button" class="pnl-action-pill" onclick="expandAllMultiYears()" title="展開全部年度欄位">📂 全部展開</button>
                                ${yrCount > 3 ? `<button type="button" class="pnl-action-pill" onclick="collapseMultiYearsKeepRecent(3)" title="僅展開最近 3 年，早期年份合併為區間加總">📌 僅留近 3 年</button>` : ''}
                                ${yrCount > 2 ? `<button type="button" class="pnl-action-pill" onclick="collapseMultiYearsKeepFirstLast()" title="僅展開首尾兩年，中段年份合併為區間加總">↔️ 僅留首尾年</button>` : ''}
                            </div>
                        </div>
                    </div>
                    <div id="multiPnlBodyWrap" class="pnl-mode-${multiPnlSectionMode}">
                    <div class="kpi-grid mpnl-sec-kpi">
                        <div class="kpi-card">
                            <div class="title">連續期間總收入合計</div>
                            <div class="value" style="color: #1e3a8a;">$${grandTotalInc.toLocaleString()}</div>
                            <div class="sub">年均收入 $${Math.round(grandTotalInc / (multiYears.length || 1)).toLocaleString()}</div>
                        </div>
                        <div class="kpi-card">
                            <div class="title">連續期間總支出合計</div>
                            <div class="value" style="color: #b8334a;">$${grandTotalExp.toLocaleString()}</div>
                            <div class="sub">佔總收入 ${grandTotalInc > 0 ? ((grandTotalExp / grandTotalInc) * 100).toFixed(2) : 0}%</div>
                        </div>
                        <div class="kpi-card">
                            <div class="title">連續期間總結餘 (儲蓄投資)</div>
                            <div class="value ${grandTotalNet >= 0 ? 'profit-text' : 'expense-text'}">
                                ${grandTotalNet >= 0 ? '+$' : '-$'}${Math.abs(grandTotalNet).toLocaleString()}
                            </div>
                            <div class="sub ${grandTotalNet >= 0 ? 'positive' : 'negative'}">總淨存活率 ${grandTotalInc > 0 ? ((grandTotalNet / grandTotalInc) * 100).toFixed(2) : 0}%</div>
                        </div>
                        <div class="kpi-card">
                            <div class="title">期末年末實際淨資產</div>
                            <div class="value" style="color: #0369a1;">$${endDecNet.toLocaleString()}</div>
                            <div class="sub ${periodNetGrowth >= 0 ? 'positive' : 'negative'}">全期身家增減 ${periodNetGrowth >= 0 ? '+$' : '-$'}${Math.abs(periodNetGrowth).toLocaleString()} (${periodGrowthPctStr}${cagrStr})</div>
                        </div>
                    </div>

                    <div class="pnl-chart-box mpnl-sec-topchart">
                        <div class="pnl-chart-title">連續年度收支與淨資產擴張趨勢圖 (${yrSpanStr})</div>
                        <div class="pnl-chart-container-large">
                            <canvas id="multi_pnl_chart"></canvas>
                        </div>
                    </div>

                    <div class="mpnl-sec-income">
                    <div style="font-size:15px; font-weight:700; color:var(--text-title); margin:20px 0 10px 0; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
                        <span>連續年度損益表 (Multi-Year Income Statement)</span>
                        <button type="button" class="btn-pnl-unit-toggle ${pnlUnitWanMode ? 'is-wan' : ''}" onclick="togglePnlWanUnit()" title="切換金額顯示單位（原值精準到元 / 萬元精簡格式）">
                            ${pnlUnitWanMode ? '🔢 單位：萬（點切原值）' : '🔢 單位：元（點切萬）'}
                        </button>
                    </div>
                    <div class="pnl-table-wrap" id="multi_pnl_wrap1" onscroll="syncPairedHorizontalScroll(this, 'multi_pnl_wrap2')">
                        <table class="pnl-table multi-pnl-table" style="min-width: ${multiMinTableWidth}px;">
                            ${colgroupStr}
                            <thead>
                                <tr>
                                    <th>財務科目</th>
                                    ${headerThStr}
                                    <th class="col-multi-total">期間累計總額</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr class="row-category">
                                    <td>
                                        <button class="toggle-btn" id="btn-income-multi" onclick="togglePnLGroup('income-multi')">▼</button>
                                        總收入
                                    </td>
                                    ${displaySegments.map(seg => {
                                        if (seg.type === 'year') {
                                            return `<td class="mono col-multi-year">$${(seg.data.pnlYearTotalIncome || 0).toLocaleString()}</td>`;
                                        } else {
                                            const rangeInc = (seg.yearsInRange || []).reduce((acc, y) => acc + (y.pnlYearTotalIncome || 0), 0);
                                            return `<td class="col-year-collapsed-range mono" onclick="expandCollapsedRange(${seg.startYear}, ${seg.endYear})" title="${seg.startYear}~${seg.endYear} (共${seg.count}年收入累計): $${rangeInc.toLocaleString()} (點擊展開)">$${rangeInc.toLocaleString()}</td>`;
                                        }
                                    }).join('')}
                                    <td class="mono col-multi-total" style="font-weight:700;">$${grandTotalInc.toLocaleString()}${yrCount >= 2 ? `<span class="multi-total-avg-sub">年均 $${Math.round(grandTotalInc / yrCount).toLocaleString()}</span>` : ''}</td>
                                </tr>
                                ${renderMultiDataRow('薪資主動收入', 0, false)}
                                ${renderMultiDataRow('儲蓄利息/回饋', 1, false)}
                                ${renderMultiDataRow(customIncomeName1, 2, false)}
                                ${renderMultiDataRow('質押本金借出 (現金流入)', 12, false)}
                                ${renderMultiDataRow('賣股票基金股利', 16, false)}
                                ${renderMultiDataRow('其他收入', 17, false)}

                                <tr class="row-category">
                                    <td>
                                        <button class="toggle-btn" id="btn-expense-multi" onclick="togglePnLGroup('expense-multi')">▼</button>
                                        總支出
                                    </td>
                                    ${displaySegments.map(seg => {
                                        if (seg.type === 'year') {
                                            return `<td class="mono col-multi-year expense-text">-$${(seg.data.pnlYearTotalExpense || 0).toLocaleString()}</td>`;
                                        } else {
                                            const rangeExp = (seg.yearsInRange || []).reduce((acc, y) => acc + (y.pnlYearTotalExpense || 0), 0);
                                            return `<td class="col-year-collapsed-range mono expense-text" onclick="expandCollapsedRange(${seg.startYear}, ${seg.endYear})" title="${seg.startYear}~${seg.endYear} (共${seg.count}年支出累計): -$${rangeExp.toLocaleString()} (點擊展開)">-$${rangeExp.toLocaleString()}</td>`;
                                        }
                                    }).join('')}
                                    <td class="mono col-multi-total expense-text" style="font-weight:700;">-$${grandTotalExp.toLocaleString()}${yrCount >= 2 ? `<span class="multi-total-avg-sub">年均 -$${Math.round(grandTotalExp / yrCount).toLocaleString()}</span>` : ''}</td>
                                </tr>
                                ${renderMultiDataRow('固定支出 月費', 3, true)}
                                ${renderMultiDataRow('固定支出 保險', 4, true)}
                                ${renderMultiDataRow('固定支出 借貸', 5, true)}
                                ${renderMultiDataRow('信用卡日常', 6, true)}
                                ${renderMultiDataRow('提款轉帳現金', 7, true)}
                                ${renderMultiDataRow('其他支出', 8, true)}
                                ${renderMultiDataRow(customBackupName1, 9, true)}
                                ${renderMultiDataRow(customBackupName2, 10, true)}
                                ${renderMultiDataRow('質押利息還款', 11, true)}
                                ${renderMultiDataRow('質押本金還款 (現金流出)', 13, true)}
                                ${renderMultiDataRow('投資股票基金', 14, true)}
                                ${renderMultiDataRow('其他投資', 15, true)}

                                <tr class="pnl-diff-highlight">
                                    <td style="padding-left: 14px; font-weight:700;">帳差調整 <span style="font-size:10.5px; font-weight:normal;">(正加負扣)</span></td>
                                    ${displaySegments.map(seg => {
                                        if (seg.type === 'year') {
                                            const v = (seg.data.categoryYearTotals && seg.data.categoryYearTotals[18]) || 0;
                                            if (v === 0) return '<td class="mono col-multi-year">-</td>';
                                            return `<td class="mono col-multi-year ${v < 0 ? 'expense-text' : 'profit-text'}">${v > 0 ? '+$' : '-$'}${Math.abs(v).toLocaleString()}</td>`;
                                        } else {
                                            const rangeSum = (seg.yearsInRange || []).reduce((acc, y) => acc + ((y.categoryYearTotals && y.categoryYearTotals[18]) || 0), 0);
                                            if (rangeSum === 0) return `<td class="col-year-collapsed-range mono" onclick="expandCollapsedRange(${seg.startYear}, ${seg.endYear})">-</td>`;
                                            return `<td class="col-year-collapsed-range mono ${rangeSum < 0 ? 'expense-text' : 'profit-text'}" onclick="expandCollapsedRange(${seg.startYear}, ${seg.endYear})">${rangeSum > 0 ? '+$' : '-$'}${Math.abs(rangeSum).toLocaleString()}</td>`;
                                        }
                                    }).join('')}
                                    <td class="mono col-multi-total" style="font-weight:700;">
                                        ${(() => { const s = multiYears.reduce((a, y) => a + ((y.categoryYearTotals && y.categoryYearTotals[18]) || 0), 0); return s === 0 ? '-' : (s > 0 ? '+$' : '-$') + Math.abs(s).toLocaleString(); })()}
                                    </td>
                                </tr>

                                <tr class="row-summary">
                                    <td style="padding-left: 14px; font-weight:700;">總損益 (結餘)</td>
                                    ${displaySegments.map(seg => {
                                        if (seg.type === 'year') {
                                            const y = seg.data;
                                            const cls = (y.pnlYearTotalNet || 0) >= 0 ? 'profit-text' : 'expense-text';
                                            return `<td class="mono col-multi-year ${cls}">${(y.pnlYearTotalNet || 0) >= 0 ? '+' : '-'}$${Math.abs(y.pnlYearTotalNet || 0).toLocaleString()}</td>`;
                                        } else {
                                            const rangeNet = (seg.yearsInRange || []).reduce((acc, y) => acc + (y.pnlYearTotalNet || 0), 0);
                                            const cls = rangeNet >= 0 ? 'profit-text' : 'expense-text';
                                            return `<td class="col-year-collapsed-range mono ${cls}" onclick="expandCollapsedRange(${seg.startYear}, ${seg.endYear})" title="${seg.startYear}~${seg.endYear} (共${seg.count}年總損益累計): ${rangeNet >= 0 ? '+' : '-'}$${Math.abs(rangeNet).toLocaleString()} (點擊展開)">${rangeNet >= 0 ? '+' : '-'}$${Math.abs(rangeNet).toLocaleString()}</td>`;
                                        }
                                    }).join('')}
                                    <td class="mono col-multi-total ${grandTotalNet >= 0 ? 'profit-text' : 'expense-text'}" style="font-weight:700;">
                                        ${grandTotalNet >= 0 ? '+$' : '-$'}${Math.abs(grandTotalNet).toLocaleString()}
                                        ${yrCount >= 2 ? `<span class="multi-total-avg-sub">年均 ${grandTotalNet >= 0 ? '+$' : '-$'}${Math.abs(Math.round(grandTotalNet / yrCount)).toLocaleString()}</span>` : ''}
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    </div>
                    <div class="mpnl-sec-assets">
                    <div style="font-size:15px; font-weight:700; color:var(--text-title); margin:22px 0 10px 0; display:flex; align-items:center; gap:6px;">
                        <span>年末資產與負債走勢 (Year-End Balance Sheet Trends)</span>
                    </div>
                    <div class="pnl-table-wrap" id="multi_pnl_wrap2" onscroll="syncPairedHorizontalScroll(this, 'multi_pnl_wrap1')">
                        <table class="pnl-table multi-pnl-table" style="min-width: ${multiMinTableWidth}px;">
                            ${colgroupStr}
                            <thead>
                                <tr>
                                    <th>項目</th>
                                    ${headerThStr}
                                    <th class="col-multi-total">全期總變動</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${renderMultiAssetRow('年末期末現金', y => y.currentCash, false)}
                                ${renderMultiAssetRow('年末股票基金成本', y => (y.monthRows && y.monthRows[11]) ? y.monthRows[11].stockCost : 0, false)}
                                ${renderMultiAssetRow('年末股票基金現值', y => (y.monthRows && y.monthRows[11]) ? y.monthRows[11].stockMarket : 0, false)}
                                ${renderMultiAssetRow('年末質押負債餘額', y => (y.monthRows && y.monthRows[11]) ? y.monthRows[11].stockPledge : 0, true)}
                                ${renderMultiAssetRow('年末借貸負債餘額', y => (y.monthRows && y.monthRows[11]) ? y.monthRows[11].creditLoan : 0, true)}
                                <tr class="row-summary">
                                    <td>年末實際淨資產</td>
                                    ${displaySegments.map(seg => {
                                        if (seg.type === 'year') {
                                            return `<td class="mono col-multi-year" style="color:#0369a1; font-weight:700;">$${(seg.data.decNet || 0).toLocaleString()}</td>`;
                                        } else {
                                            const list = seg.yearsInRange || [];
                                            const lastNet = list.length > 0 ? (list[list.length - 1].decNet || 0) : 0;
                                            return `<td class="col-year-collapsed-range mono" style="color:#0369a1; font-weight:700;" onclick="expandCollapsedRange(${seg.startYear}, ${seg.endYear})" title="${seg.startYear}~${seg.endYear} (${seg.endYear}年末實際淨資產: $${lastNet.toLocaleString()}) (點擊展開)">$${lastNet.toLocaleString()}</td>`;
                                        }
                                    }).join('')}
                                    <td class="mono col-multi-total ${periodNetGrowth >= 0 ? 'profit-text' : 'expense-text'}" style="font-weight:700;">
                                        ${periodNetGrowth >= 0 ? '+' : '-'}$${Math.abs(periodNetGrowth).toLocaleString()}
                                    </td>
                                </tr>
                                <tr>
                                    <td>年度淨資產增長率</td>
                                    ${displaySegments.map(seg => {
                                        if (seg.type === 'year') {
                                            return `<td class="mono col-multi-year">${seg.data.annualGrowthRateStr || '-'}</td>`;
                                        } else {
                                            const list = seg.yearsInRange || [];
                                            const firstJan = (list.length > 0 && list[0].monthRows && list[0].monthRows[0]) ? list[0].monthRows[0].realNetAsset : 0;
                                            const lastDec = list.length > 0 ? (list[list.length - 1].decNet || 0) : 0;
                                            let rangePctStr = "-";
                                            if (firstJan !== 0) {
                                                const pct = (((lastDec / firstJan) - 1) * 100).toFixed(2);
                                                rangePctStr = (pct > 0 ? '+' : '') + pct + '%';
                                            }
                                            return `<td class="col-year-collapsed-range mono" onclick="expandCollapsedRange(${seg.startYear}, ${seg.endYear})" title="${seg.startYear}~${seg.endYear} (區間複合增長率: ${rangePctStr}) (點擊展開)">${rangePctStr}</td>`;
                                        }
                                    }).join('')}
                                    <td class="mono col-multi-total ${periodNetGrowth >= 0 ? 'profit-text' : 'expense-text'}">${periodGrowthPctStr}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    </div>
                    <div class="pnl-bottom-charts mpnl-sec-bottomcharts">
                        <div class="pnl-chart-box">
                            <div class="pnl-chart-title">圖表1：股票基金成本、現值與淨損比較圖 (${yrSpanStr})</div>
                            <div class="pnl-chart-container-small">
                                <canvas id="multi_pnl_invest_chart"></canvas>
                            </div>
                        </div>
                        <div class="pnl-chart-box">
                            <div class="pnl-chart-title">圖表2：負債結構與實際淨資產比較圖 (${yrSpanStr})</div>
                            <div class="pnl-chart-container-small">
                                <canvas id="multi_pnl_balance_chart"></canvas>
                            </div>
                        </div>
                    </div>
                    </div>
                </div>
            `;
        }

        function renderTop3Html(categoryArray, totalAmt, colorStyle) {
            if (!categoryArray || categoryArray.length === 0 || totalAmt === 0) return '無紀錄';
            const top3 = categoryArray.filter(c => !c.isHidden).slice(0, 3);
            if (top3.length === 0) return '無紀錄';
            return top3.map((c, i) => {
                const pct = (c.amount / totalAmt * 100).toFixed(1);
                const colorHex = getCategoryColor(c.name, false);
                return `<div class="cat-name-cell-wrap">${i+1}. <span class="cat-color-badge" style="background-color:${colorHex}"></span>${escapeHtml(c.name)}: <span style="font-family:'Space Mono'; font-weight:700; color:${colorStyle}">$${c.amount.toLocaleString()}</span> (${pct}%)</div>`;
            }).join('');
        }

        function setPaySplitCardMode(mode) {
            paySplitCardMode = (mode === 'three') ? 'three' : 'two';
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function renderPaymentSplitCardHtml(creditTotal, cashTotal, transferTotal = 0, compact = false) {
            const combinedCashTotal = cashTotal + transferTotal;
            const sum = creditTotal + combinedCashTotal;
            const creditPct = sum > 0 ? ((creditTotal / sum) * 100).toFixed(1) : '0.0';
            const combinedCashPct = sum > 0 ? ((combinedCashTotal / sum) * 100).toFixed(1) : '0.0';
            const cashOnlyPct = sum > 0 ? ((cashTotal / sum) * 100).toFixed(1) : '0.0';
            const transferPct = sum > 0 ? ((transferTotal / sum) * 100).toFixed(1) : '0.0';
            const isThree = (paySplitCardMode === 'three');

            const toggleHtml = `
                <div class="pay-split-toggle-group" title="切換「合併（信用卡 vs 現金消費）」或「細分（信用卡 / 現金 / 轉帳）」檢視">
                    <button type="button" class="pay-split-toggle-btn ${!isThree ? 'active' : ''}" onclick="setPaySplitCardMode('two')">合併</button>
                    <button type="button" class="pay-split-toggle-btn ${isThree ? 'active' : ''}" onclick="setPaySplitCardMode('three')">細分</button>
                </div>
            `;

            if (!isThree) {
                return `
                    <div class="kpi-card" style="padding:${compact ? '10px 12px' : '16px 18px'};">
                        <div class="title" style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                            <span>💳 信用卡 vs 💵 現金消費佔比</span>
                            ${toggleHtml}
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:baseline; margin-top:6px; gap:8px; flex-wrap:wrap;">
                            <span class="mono" style="font-size:${compact ? '13px' : '15px'}; font-weight:700; color:#b45309;">💳 $${creditTotal.toLocaleString()} <span style="font-size:11px;">(${creditPct}%)</span></span>
                            <span class="mono" style="font-size:${compact ? '13px' : '15px'}; font-weight:700; color:#1e6b43;">💵 $${combinedCashTotal.toLocaleString()} <span style="font-size:11px;">(${combinedCashPct}%)</span></span>
                        </div>
                        <div class="pay-split-bar-track">
                            <div class="pay-split-bar-credit" style="width:${creditPct}%;"></div>
                            <div class="pay-split-bar-cash" style="width:${combinedCashPct}%;"></div>
                        </div>
                        <div class="sub" style="margin-top:5px;">現金消費含現金 $${cashTotal.toLocaleString()} ＋ 轉帳 $${transferTotal.toLocaleString()}</div>
                    </div>
                `;
            }

            return `
                <div class="kpi-card" style="padding:${compact ? '10px 12px' : '16px 18px'};">
                    <div class="title" style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                        <span>💳 信用卡 / 💵 現金 / 🏦 轉帳佔比</span>
                        ${toggleHtml}
                    </div>
                    <div style="display:flex; justify-content:space-between; align-items:baseline; margin-top:6px; gap:6px; flex-wrap:wrap;">
                        <span class="mono" style="font-size:${compact ? '12px' : '13.5px'}; font-weight:700; color:#b45309;">💳 $${creditTotal.toLocaleString()} <span style="font-size:10.5px;">(${creditPct}%)</span></span>
                        <span class="mono" style="font-size:${compact ? '12px' : '13.5px'}; font-weight:700; color:#1e6b43;">💵 $${cashTotal.toLocaleString()} <span style="font-size:10.5px;">(${cashOnlyPct}%)</span></span>
                        <span class="mono" style="font-size:${compact ? '12px' : '13.5px'}; font-weight:700; color:#0369a1;">🏦 $${transferTotal.toLocaleString()} <span style="font-size:10.5px;">(${transferPct}%)</span></span>
                    </div>
                    <div class="pay-split-bar-track">
                        <div class="pay-split-bar-credit" style="width:${creditPct}%;"></div>
                        <div class="pay-split-bar-cash" style="width:${cashOnlyPct}%;"></div>
                        <div class="pay-split-bar-transfer" style="width:${transferPct}%;"></div>
                    </div>
                    <div class="sub" style="margin-top:5px;">可見消費合計 $${sum.toLocaleString()}（隨勾選即時連動）</div>
                </div>
            `;
        }

        function getTripleMonthSlots() {
            const startYearVal = parseInt(document.getElementById('startYear').value) || 2026;
            const centerY = Math.max(1, Math.min(MAX_YEARS, catStatsCenterYear));
            const centerM = Math.max(0, Math.min(11, catStatsCenterMonth));

            let prevM = centerM - 1;
            let prevY = centerY;
            if (prevM < 0) { prevM = 11; prevY = centerY - 1; }
            const prevValid = (prevY >= 1 && prevY <= MAX_YEARS);

            let nextM = centerM + 1;
            let nextY = centerY;
            if (nextM > 11) { nextM = 0; nextY = centerY + 1; }
            const nextValid = (nextY >= 1 && nextY <= MAX_YEARS);

            return [
                {
                    key: 'left', y: prevY, m: prevM, isValid: prevValid,
                    label: prevValid ? `${startYearVal + prevY - 1} 年 ${MONTHS[prevM]} (上月)` : `無上月資料 (已達起始年月)`
                },
                {
                    key: 'center', y: centerY, m: centerM, isValid: true,
                    label: `${startYearVal + centerY - 1} 年 ${MONTHS[centerM]} (當月)`
                },
                {
                    key: 'right', y: nextY, m: nextM, isValid: nextValid,
                    label: nextValid ? `${startYearVal + nextY - 1} 年 ${MONTHS[nextM]} (下月)` : `無下月資料 (已達第99年終點)`
                }
            ];
        }

        function setCatStatsDimension(dim) {
            catStatsDimension = dim;
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function setCatStatsPaymentFilter(pf) {
            catStatsPaymentFilter = pf;
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function setCatStatsWithholdMode(wm) {
            catStatsWithholdMode = wm;
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        /* 🍕 5. 分類消費與收入統計視圖生成函式（4 口徑 × 支付篩選 × 預扣開關） */
        function generateCategoryStatsViewHtml() {
            const startYearVal = parseInt(document.getElementById('startYear').value) || 2026;
            const dimLabelMap = {
                category: '分類',
                account_item: '會計科目',
                account_group: '會計群組',
                payment_method: '支付方式'
            };
            const curDimLabel = dimLabelMap[catStatsDimension] || '分類';

            const buildYearOptions = (selectedVal) => {
                let opts = '';
                for (let y = 1; y <= MAX_YEARS; y++) {
                    const yrNum = startYearVal + (y - 1);
                    const isSel = (y === selectedVal) ? 'selected' : '';
                    opts += `<option value="${y}" ${isSel}>${yrNum} 年 (第${y}年)</option>`;
                }
                return opts;
            };

            const buildMonthOptions = (selectedVal) => {
                return MONTHS.map((m, idx) => {
                    const isSel = (idx === selectedVal) ? 'selected' : '';
                    return `<option value="${idx}" ${isSel}>${m}</option>`;
                }).join('');
            };

            const toolbarHtml = `
                <div class="cat-stats-toolbar">
                    <div class="control-item">
                        <label>統計口徑：</label>
                        <div class="pay-filter-group">
                            <button type="button" class="pay-filter-btn ${catStatsDimension === 'category' ? 'active' : ''}" onclick="setCatStatsDimension('category')">🏷️ 分類</button>
                            <button type="button" class="pay-filter-btn ${catStatsDimension === 'account_item' ? 'active' : ''}" onclick="setCatStatsDimension('account_item')">📒 會計科目(細項)</button>
                            <button type="button" class="pay-filter-btn ${catStatsDimension === 'account_group' ? 'active' : ''}" onclick="setCatStatsDimension('account_group')">🏛️ 會計群組(大類)</button>
                            <button type="button" class="pay-filter-btn ${catStatsDimension === 'payment_method' ? 'active' : ''}" onclick="setCatStatsDimension('payment_method')">💳 支付方式</button>
                        </div>
                    </div>

                    <div class="control-item">
                        <label>支付篩選：</label>
                        <div class="pay-filter-group">
                            <button type="button" class="pay-filter-btn ${catStatsPaymentFilter === 'all' ? 'active' : ''}" onclick="setCatStatsPaymentFilter('all')">全部</button>
                            <button type="button" class="pay-filter-btn ${catStatsPaymentFilter === 'credit' ? 'active' : ''}" onclick="setCatStatsPaymentFilter('credit')">💳 僅信用卡</button>
                            <button type="button" class="pay-filter-btn ${catStatsPaymentFilter === 'cash_and_transfer' ? 'active' : ''}" onclick="setCatStatsPaymentFilter('cash_and_transfer')">💵 現金+轉帳</button>
                            <button type="button" class="pay-filter-btn ${catStatsPaymentFilter === 'cash' ? 'active' : ''}" onclick="setCatStatsPaymentFilter('cash')">💵 僅現金</button>
                            <button type="button" class="pay-filter-btn ${catStatsPaymentFilter === 'transfer' ? 'active' : ''}" onclick="setCatStatsPaymentFilter('transfer')">🏦 僅轉帳</button>
                        </div>
                    </div>

                    <div class="control-item">
                        <label>預扣支出：</label>
                        <div class="pay-filter-group">
                            <button type="button" class="pay-filter-btn ${catStatsWithholdMode === 'exclude' ? 'active' : ''}" onclick="setCatStatsWithholdMode('exclude')" title="僅統計真實已發生的消費">🚫 不計入</button>
                            <button type="button" class="pay-filter-btn ${catStatsWithholdMode === 'include' ? 'active' : ''}" onclick="setCatStatsWithholdMode('include')" title="將未來月自動預扣與手動預扣一併納入統計">✅ 計入</button>
                        </div>
                    </div>

                    <div class="control-item">
                        <label>統計維度：</label>
                        <select id="selectCatTimeFrame" onchange="updateCatStatsTimeFrame(this.value)">
                            <option value="range" ${catStatsTimeFrame === 'range' ? 'selected' : ''}>任意跨年區間 (1~99年)</option>
                            <option value="year" ${catStatsTimeFrame === 'year' ? 'selected' : ''}>單一全年度</option>
                            <option value="triple_year" ${catStatsTimeFrame === 'triple_year' ? 'selected' : ''}>3個年度檢示比較 (左/中/右)</option>
                            <option value="month" ${catStatsTimeFrame === 'month' ? 'selected' : ''}>指定月份明細</option>
                            <option value="triple_month" ${catStatsTimeFrame === 'triple_month' ? 'selected' : ''}>3個月份檢視比較（上月/當月/下月）</option>
                        </select>
                    </div>

                    ${catStatsTimeFrame === 'triple_year' ? `
                        <div class="control-item">
                            <label>🎯 置中年度：</label>
                            <select id="selectCatCenterYear" class="select-view-year" onchange="catStatsCenterYear=parseInt(this.value)||1; renderCurrentView(); scheduleSaveToLocalStorage(true);">
                                ${buildYearOptions(catStatsCenterYear)}
                            </select>
                        </div>
                    ` : ''}

                    ${catStatsTimeFrame === 'triple_month' ? `
                        <div class="control-item">
                            <label>🎯 置中當月：</label>
                            <select id="selectCatCenterMonthYear" class="select-view-year" onchange="catStatsCenterYear=parseInt(this.value)||1; renderCurrentView(); scheduleSaveToLocalStorage(true);">
                                ${buildYearOptions(catStatsCenterYear)}
                            </select>
                            <select id="selectCatCenterMonth" class="select-view-year" onchange="catStatsCenterMonth=parseInt(this.value)||0; renderCurrentView(); scheduleSaveToLocalStorage(true);">
                                ${buildMonthOptions(catStatsCenterMonth)}
                            </select>
                        </div>
                    ` : ''}

                    ${catStatsTimeFrame === 'month' ? `
                        <div class="control-item">
                            <label>選擇年份：</label>
                            <select id="selectCatYear" onchange="catStatsSelectedYear=parseInt(this.value)||1; renderCurrentView(); scheduleSaveToLocalStorage(true);">${buildYearOptions(catStatsSelectedYear)}</select>
                        </div>
                        <div class="control-item">
                            <label>選擇月份：</label>
                            <select id="selectCatMonth" onchange="catStatsSelectedMonth=parseInt(this.value)||0; renderCurrentView(); scheduleSaveToLocalStorage(true);">${buildMonthOptions(catStatsSelectedMonth)}</select>
                        </div>
                    ` : ''}

                    ${catStatsTimeFrame === 'year' ? `
                        <div class="control-item">
                            <label>選擇年份：</label>
                            <select id="selectCatYear" onchange="catStatsSelectedYear=parseInt(this.value)||1; renderCurrentView(); scheduleSaveToLocalStorage(true);">${buildYearOptions(catStatsSelectedYear)}</select>
                        </div>
                    ` : ''}

                    ${catStatsTimeFrame === 'range' ? `
                        <div class="control-item">
                            <label>起始年份：</label>
                            <select id="selectCatRangeStart" onchange="catStatsRangeStartYear=parseInt(this.value)||1; renderCurrentView(); scheduleSaveToLocalStorage(true);">${buildYearOptions(catStatsRangeStartYear)}</select>
                        </div>
                        <div class="control-item">
                            <label>結束年份：</label>
                            <select id="selectCatRangeEnd" onchange="catStatsRangeEndYear=parseInt(this.value)||1; renderCurrentView(); scheduleSaveToLocalStorage(true);">${buildYearOptions(catStatsRangeEndYear)}</select>
                        </div>
                    ` : ''}
                </div>
            `;

            const renderTripleColumnBlock = (slotKey, slotLabel, expRes, incRes) => {
                const { categoryArray: expCatArray, totalExpense, totalDetailsCount: expCount, rawDetailsCount: expRawCount, creditTotal, cashTotal, transferTotal } = expRes;
                const { categoryArray: incCatArray, totalIncome, totalDetailsCount: incCount, rawDetailsCount: incRawCount } = incRes;
                return `
                    <div class="triple-view-column">
                        <div class="triple-col-header">${slotLabel}</div>

                        <div style="font-size:14px; font-weight:700; color:var(--text-title);">🍕 1. ${curDimLabel}消費金額與明細統計</div>
                        <div class="kpi-card" style="padding:10px 12px;">
                            <div class="title">選定區間總消費金額</div>
                            <div class="value" style="color: #b8334a; font-size:20px;">$${totalExpense.toLocaleString()}</div>
                            <div class="sub">目前可見 ${expCount} 筆（全部 ${expRawCount} 筆）</div>
                        </div>
                        ${renderPaymentSplitCardHtml(creditTotal, cashTotal, transferTotal, true)}
                        <div class="kpi-card" style="padding:10px 12px;">
                            <div class="title">最高消費${curDimLabel} (前三名)</div>
                            <div class="sub" style="margin-top:4px;">${renderTop3Html(expCatArray, totalExpense, '#b8334a')}</div>
                        </div>

                        <div style="font-size:14px; font-weight:700; color:var(--text-title); margin-top:6px;">📊 2. 各${curDimLabel}消費佔比圖</div>
                        <div class="cat-chart-box" style="padding:10px;">
                            <div class="pnl-chart-title" style="font-size:12px;">消費佔比 (前3名外推凸顯)</div>
                            <div style="height:260px; position:relative;"><canvas id="triple_exp_pie_${slotKey}"></canvas></div>
                        </div>

                        <div style="font-size:14px; font-weight:700; color:var(--text-title); margin-top:6px;">📋 3. ${curDimLabel}消費金額與筆數清單</div>
                        <div class="pnl-table-wrap" style="max-height:240px; overflow-y:auto;">
                            <table class="pnl-table">
                                <thead>
                                    <tr>
                                        <th style="width: 175px; min-width: 175px; position:sticky; top:0; left:0; z-index:45 !important; background-color:var(--sage-primary) !important;">${curDimLabel}名稱</th>
                                        <th>金額</th>
                                        <th>佔比</th>
                                        <th>單數</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${expCatArray.map(c => {
                                        const cColor = getCategoryColor(c.name, false);
                                        const encItems = encodeURIComponent(JSON.stringify(c.items || []));
                                        return `
                                            <tr style="${c.isHidden ? 'opacity:0.35; text-decoration:line-through; background-color:#f5f5f5;' : ''}">
                                                <td style="font-weight:700; text-align:left; padding-left:6px; position:sticky; left:0; z-index:20; background-color:#faf8f5 !important;" title="${escapeHtml(c.name)}">
                                                    <div class="cat-name-cell-wrap">
                                                        <input type="checkbox" class="cat-checkbox" ${c.isHidden ? '' : 'checked'} onchange="toggleCategoryVisibility('exp', '${escapeJsAttr(c.name)}', this.checked)">
                                                        <span class="cat-color-badge" style="background-color:${cColor};"></span>
                                                        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(c.name)}</span>
                                                        <button type="button" class="btn-cat-modal-open" onclick="openCategoryDetailModal('exp', '${escapeJsAttr(c.name)}', '${encItems}')" title="彈窗放大檢視完整明細"><i class="fa-solid fa-up-right-from-square"></i></button>
                                                    </div>
                                                </td>
                                                <td class="mono expense-text">$${c.amount.toLocaleString()}</td>
                                                <td class="mono">${c.pct.toFixed(1)}%</td>
                                                <td class="mono">${c.count}</td>
                                            </tr>
                                        `;
                                    }).join('')}
                                    ${expCatArray.length === 0 ? '<tr><td colspan="4" style="text-align:center; padding:10px; color:var(--sage-muted);">無消費紀錄</td></tr>' : ''}
                                </tbody>
                            </table>
                        </div>

                        <div style="font-size:14px; font-weight:700; color:var(--text-title); margin-top:10px; padding-top:10px; border-top:1px dashed var(--border-soft);">💰 4. ${curDimLabel}收入金額與明細統計</div>
                        <div class="kpi-card" style="padding:10px 12px;">
                            <div class="title">選定區間總收入金額</div>
                            <div class="value" style="color: #28543d; font-size:20px;">$${totalIncome.toLocaleString()}</div>
                            <div class="sub">目前可見 ${incCount} 筆（全部 ${incRawCount} 筆）</div>
                        </div>
                        <div class="kpi-card" style="padding:10px 12px;">
                            <div class="title">最高收入${curDimLabel} (前三名)</div>
                            <div class="sub" style="margin-top:4px;">${renderTop3Html(incCatArray, totalIncome, '#28543d')}</div>
                        </div>

                        <div style="font-size:14px; font-weight:700; color:var(--text-title); margin-top:6px;">📊 5. 各${curDimLabel}收入佔比圖</div>
                        <div class="cat-chart-box" style="padding:10px;">
                            <div class="pnl-chart-title" style="font-size:12px;">收入佔比 (前3名外推凸顯)</div>
                            <div style="height:260px; position:relative;"><canvas id="triple_inc_pie_${slotKey}"></canvas></div>
                        </div>

                        <div style="font-size:14px; font-weight:700; color:var(--text-title); margin-top:6px;">📋 6. ${curDimLabel}收入金額與筆數清單</div>
                        <div class="pnl-table-wrap" style="max-height:240px; overflow-y:auto;">
                            <table class="pnl-table">
                                <thead>
                                    <tr>
                                        <th style="width: 175px; min-width: 175px; position:sticky; top:0; left:0; z-index:45 !important; background-color:var(--sage-primary) !important;">${curDimLabel}名稱</th>
                                        <th>金額</th>
                                        <th>佔比</th>
                                        <th>單數</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${incCatArray.map(c => {
                                        const cColor = getCategoryColor(c.name, false);
                                        const encItems = encodeURIComponent(JSON.stringify(c.items || []));
                                        return `
                                            <tr style="${c.isHidden ? 'opacity:0.35; text-decoration:line-through; background-color:#f5f5f5;' : ''}">
                                                <td style="font-weight:700; text-align:left; padding-left:6px; position:sticky; left:0; z-index:20; background-color:#faf8f5 !important;" title="${escapeHtml(c.name)}">
                                                    <div class="cat-name-cell-wrap">
                                                        <input type="checkbox" class="cat-checkbox" ${c.isHidden ? '' : 'checked'} onchange="toggleCategoryVisibility('inc', '${escapeJsAttr(c.name)}', this.checked)">
                                                        <span class="cat-color-badge" style="background-color:${cColor};"></span>
                                                        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(c.name)}</span>
                                                        <button type="button" class="btn-cat-modal-open" onclick="openCategoryDetailModal('inc', '${escapeJsAttr(c.name)}', '${encItems}')" title="彈窗放大檢視完整明細"><i class="fa-solid fa-up-right-from-square"></i></button>
                                                    </div>
                                                </td>
                                                <td class="mono profit-text">$${c.amount.toLocaleString()}</td>
                                                <td class="mono">${c.pct.toFixed(1)}%</td>
                                                <td class="mono">${c.count}</td>
                                            </tr>
                                        `;
                                    }).join('')}
                                    ${incCatArray.length === 0 ? '<tr><td colspan="4" style="text-align:center; padding:10px; color:var(--sage-muted);">無收入紀錄</td></tr>' : ''}
                                </tbody>
                            </table>
                        </div>
                    </div>
                `;
            };

            if (catStatsTimeFrame === 'triple_year') {
                const centerY = Math.max(1, Math.min(MAX_YEARS, catStatsCenterYear));
                const leftY = Math.max(1, centerY - 1);
                const rightY = Math.min(MAX_YEARS, centerY + 1);

                const yearsToRender = [
                    { key: 'left', y: leftY, label: `${startYearVal + leftY - 1} 年 (前一年度)` },
                    { key: 'center', y: centerY, label: `${startYearVal + centerY - 1} 年 (置中主年度)` },
                    { key: 'right', y: rightY, label: `${startYearVal + rightY - 1} 年 (下一年度)` }
                ];

                return `
                    <div class="pnl-year-header">
                        <span>🍕 3 個年度比較檢視表 — 依【${curDimLabel}】統計</span>
                        <span style="font-size:13px; font-weight:normal; opacity:0.9;">圓餅圖裂解呈現，前3名外推凸顯</span>
                    </div>
                    <div class="pnl-content">
                        ${toolbarHtml}
                        <div class="triple-view-grid">
                            ${yearsToRender.map(yrObj => renderTripleColumnBlock(
                                yrObj.key, yrObj.label,
                                getAggregatedCategoryStatsCustom('triple_year', yrObj.y, 0, 1, 1),
                                getAggregatedIncomeStatsCustom('triple_year', yrObj.y, 0, 1, 1)
                            )).join('')}
                        </div>
                    </div>
                `;
            }

            if (catStatsTimeFrame === 'triple_month') {
                const monthSlots = getTripleMonthSlots();
                return `
                    <div class="pnl-year-header">
                        <span>🍕 3 個月份比較檢視表 — 依【${curDimLabel}】統計</span>
                        <span style="font-size:13px; font-weight:normal; opacity:0.9;">支援跨年自動銜接上月/當月/下月</span>
                    </div>
                    <div class="pnl-content">
                        ${toolbarHtml}
                        <div class="triple-view-grid">
                            ${monthSlots.map(slot => {
                                if (!slot.isValid) {
                                    return `
                                        <div class="triple-view-column" style="opacity: 0.65;">
                                            <div class="triple-col-header" style="background: var(--sage-muted);">${slot.label}</div>
                                            <div style="padding: 40px 16px; text-align: center; color: var(--sage-muted); font-size: 13px;">已達系統試算邊界，無該月份資料</div>
                                        </div>
                                    `;
                                }
                                return renderTripleColumnBlock(
                                    slot.key, slot.label,
                                    getAggregatedCategoryStatsCustom('month', slot.y, slot.m, 1, 1),
                                    getAggregatedIncomeStatsCustom('month', slot.y, slot.m, 1, 1)
                                );
                            }).join('')}
                        </div>
                    </div>
                `;
            }

            const { categoryArray: expCatArray, totalExpense, totalDetailsCount: expCount, rawDetailsCount: expRawCount, creditTotal, cashTotal, transferTotal } = getAggregatedCategoryStats();
            const { categoryArray: incCatArray, totalIncome, totalDetailsCount: incCount, rawDetailsCount: incRawCount } = getAggregatedIncomeStats();

            return `
                <div class="pnl-year-header">
                    <span>🍕 消費與收入金額統計表 — 依【${curDimLabel}】口徑呈現</span>
                    <span style="font-size:13px; font-weight:normal; opacity:0.9;">支援「分類 / 會計科目 / 會計群組 / 支付方式」四口徑與 1~99 年任意區間</span>
                </div>
                <div class="pnl-content">
                    ${toolbarHtml}

                    <div style="font-size:16px; font-weight:700; color:var(--text-title); margin-bottom:14px; display:flex; align-items:center; gap:6px;">
                        <span>🍕 1. ${curDimLabel}消費金額與明細統計表</span>
                    </div>

                    <div class="kpi-grid">
                        <div class="kpi-card">
                            <div class="title">選定區間總消費金額 (可見)</div>
                            <div class="value" style="color: #b8334a;">$${totalExpense.toLocaleString()}</div>
                            <div class="sub">目前可見 ${expCount} 筆（全部 ${expRawCount} 筆）</div>
                        </div>
                        ${renderPaymentSplitCardHtml(creditTotal, cashTotal, transferTotal, false)}
                        <div class="kpi-card">
                            <div class="title">最高消費${curDimLabel} (前三名)</div>
                            <div class="sub" style="margin-top:6px;">${renderTop3Html(expCatArray, totalExpense, '#b8334a')}</div>
                        </div>
                        <div class="kpi-card">
                            <div class="title">平均單筆消費金額</div>
                            <div class="value" style="color: #0369a1;">$${expCount > 0 ? Math.round(totalExpense / expCount).toLocaleString() : 0}</div>
                            <div class="sub">涵蓋 ${expCatArray.filter(c => !c.isHidden).length} 個可見${curDimLabel}項目</div>
                        </div>
                    </div>

                    <div style="font-size:15px; font-weight:700; color:var(--text-title); margin:18px 0 10px 0;">
                        <span>📊 2. 各${curDimLabel}消費金額排行榜</span>
                    </div>
                    <div class="cat-charts-grid">
                        <div class="cat-chart-box">
                            <div class="pnl-chart-title">各${curDimLabel}消費金額佔比 (裂解呈現，前3名外推凸顯)</div>
                            <div style="height:320px; position:relative;"><canvas id="catPieChart"></canvas></div>
                        </div>
                        <div class="cat-chart-box">
                            <div class="pnl-chart-title">各${curDimLabel}消費金額排行榜 (高至低)</div>
                            <div style="height:320px; position:relative;"><canvas id="catBarChart"></canvas></div>
                        </div>
                    </div>

                    <div style="font-size:15px; font-weight:700; color:var(--text-title); margin:18px 0 10px 0;">
                        <span>📋 3. ${curDimLabel}消費金額與筆數統計清單</span>
                    </div>
                    <div class="pnl-table-wrap" style="margin-bottom:36px; max-height: 520px; overflow-y: auto;">
                        <table class="pnl-table" style="width:100%;">
                            <thead>
                                <tr>
                                    <th style="width: 260px; position:sticky; top:0; left:0; z-index:45 !important; background-color:var(--sage-primary) !important;">${curDimLabel}名稱 (點擊按鈕展開/放大)</th>
                                    <th>總消費金額</th>
                                    <th>佔比 (%)</th>
                                    <th>消費筆數</th>
                                    <th>平均每筆金額</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${expCatArray.map((c, idx) => {
                                    const cColor = getCategoryColor(c.name, false);
                                    const drawerId = `drawer_exp_${idx}`;
                                    const isExpanded = !!expandedDrawerMap[drawerId];
                                    const encItems = encodeURIComponent(JSON.stringify(c.items || []));

                                    return `
                                        <tr style="${c.isHidden ? 'opacity:0.35; text-decoration:line-through; background-color:#f5f5f5;' : ''}">
                                            <td style="font-weight:700; text-align:left; padding-left:14px; position:sticky; left:0; z-index:20; background-color:#faf8f5 !important;">
                                                <div class="cat-name-cell-wrap">
                                                    <input type="checkbox" class="cat-checkbox" ${c.isHidden ? '' : 'checked'} onchange="toggleCategoryVisibility('exp', '${escapeJsAttr(c.name)}', this.checked)">
                                                    <span class="cat-color-badge" style="background-color:${cColor};"></span>
                                                    <span>${escapeHtml(c.name)} ${c.isHidden ? '(已不計入)' : ''}</span>
                                                    <button type="button" id="btn_${drawerId}" class="btn-cat-expand-toggle" onclick="toggleCategoryDrawer('${drawerId}')" title="在下方抽屜展開/收合流水帳明細">
                                                        <i class="fa-solid fa-chevron-${isExpanded ? 'up' : 'down'}"></i> ${isExpanded ? '收合' : '明細'}
                                                    </button>
                                                    <button type="button" class="btn-cat-modal-open" onclick="openCategoryDetailModal('exp', '${escapeJsAttr(c.name)}', '${encItems}')" title="彈窗全景放大檢視完整明細">
                                                        <i class="fa-solid fa-up-right-from-square"></i> 放大
                                                    </button>
                                                </div>
                                            </td>
                                            <td class="mono expense-text">$${c.amount.toLocaleString()}</td>
                                            <td class="mono">${c.pct.toFixed(2)}%</td>
                                            <td class="mono">${c.count} 筆</td>
                                            <td class="mono">$${Math.round(c.amount / (c.count || 1)).toLocaleString()}</td>
                                        </tr>
                                        <tr id="${drawerId}" class="cat-inline-detail-row" style="display:${isExpanded ? 'table-row' : 'none'};">
                                            <td colspan="5">
                                                <div class="cat-inline-drawer-box">
                                                    <div style="font-weight:700; font-size:12px; margin-bottom:6px; color:var(--text-title); display:flex; justify-content:space-between; align-items:center;">
                                                        <span>【${escapeHtml(c.name)}】區間收錄之流水帳紀錄 (${c.items.length} 筆，小計: $${c.amount.toLocaleString()})</span>
                                                        <button type="button" class="btn-sub" style="font-size:11px; padding:2px 6px;" onclick="openCategoryDetailModal('exp', '${escapeJsAttr(c.name)}', '${encItems}')"><i class="fa-solid fa-expand"></i> 彈窗放大檢視</button>
                                                    </div>
                                                    <table class="cat-inline-table" id="table_${drawerId}">
                                                        ${registerDrawerSortData(drawerId, 'exp', c.name, c.items || [])}
                                                    </table>
                                                </div>
                                            </td>
                                        </tr>
                                    `;
                                }).join('')}
                                ${expCatArray.length === 0 ? '<tr><td colspan="5" style="text-align:center; padding:20px; color:var(--sage-muted);">此區間無任何消費紀錄</td></tr>' : ''}
                            </tbody>
                        </table>
                    </div>

                    <div style="font-size:16px; font-weight:700; color:var(--text-title); margin-bottom:14px; padding-top:16px; border-top:1.5px dashed var(--border-soft); display:flex; align-items:center; gap:6px;">
                        <span>💰 4. ${curDimLabel}收入金額與明細統計表</span>
                    </div>

                    <div class="kpi-grid">
                        <div class="kpi-card">
                            <div class="title">選定區間總收入金額 (可見)</div>
                            <div class="value" style="color: #28543d;">$${totalIncome.toLocaleString()}</div>
                            <div class="sub">目前可見 ${incCount} 筆（全部 ${incRawCount} 筆）</div>
                        </div>
                        <div class="kpi-card">
                            <div class="title">最高收入${curDimLabel} (前三名)</div>
                            <div class="sub" style="margin-top:6px;">${renderTop3Html(incCatArray, totalIncome, '#28543d')}</div>
                        </div>
                        <div class="kpi-card">
                            <div class="title">平均單筆收入金額</div>
                            <div class="value" style="color: #0369a1;">$${incCount > 0 ? Math.round(totalIncome / incCount).toLocaleString() : 0}</div>
                            <div class="sub">涵蓋 ${incCatArray.filter(c => !c.isHidden).length} 個可見收入項目</div>
                        </div>
                    </div>

                    <div style="font-size:15px; font-weight:700; color:var(--text-title); margin:18px 0 10px 0;">
                        <span>📊 5. 各${curDimLabel}收入金額排行榜</span>
                    </div>
                    <div class="cat-charts-grid">
                        <div class="cat-chart-box">
                            <div class="pnl-chart-title">各${curDimLabel}收入金額佔比 (裂解呈現，前3名外推凸顯)</div>
                            <div style="height:320px; position:relative;"><canvas id="incPieChart"></canvas></div>
                        </div>
                        <div class="cat-chart-box">
                            <div class="pnl-chart-title">各${curDimLabel}收入金額排行榜 (高至低)</div>
                            <div style="height:320px; position:relative;"><canvas id="incBarChart"></canvas></div>
                        </div>
                    </div>

                    <div style="font-size:15px; font-weight:700; color:var(--text-title); margin:18px 0 10px 0;">
                        <span>📋 6. ${curDimLabel}收入金額與筆數統計清單</span>
                    </div>
                    <div class="pnl-table-wrap" style="max-height: 520px; overflow-y: auto;">
                        <table class="pnl-table" style="width:100%;">
                            <thead>
                                <tr>
                                    <th style="width: 260px; position:sticky; top:0; left:0; z-index:45 !important; background-color:var(--sage-primary) !important;">${curDimLabel}名稱 (點擊按鈕展開/放大)</th>
                                    <th>總收入金額</th>
                                    <th>佔比 (%)</th>
                                    <th>收入筆數</th>
                                    <th>平均每筆金額</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${incCatArray.map((c, idx) => {
                                    const cColor = getCategoryColor(c.name, false);
                                    const drawerId = `drawer_inc_${idx}`;
                                    const isExpanded = !!expandedDrawerMap[drawerId];
                                    const encItems = encodeURIComponent(JSON.stringify(c.items || []));

                                    return `
                                        <tr style="${c.isHidden ? 'opacity:0.35; text-decoration:line-through; background-color:#f5f5f5;' : ''}">
                                            <td style="font-weight:700; text-align:left; padding-left:14px; position:sticky; left:0; z-index:20; background-color:#faf8f5 !important;">
                                                <div class="cat-name-cell-wrap">
                                                    <input type="checkbox" class="cat-checkbox" ${c.isHidden ? '' : 'checked'} onchange="toggleCategoryVisibility('inc', '${escapeJsAttr(c.name)}', this.checked)">
                                                    <span class="cat-color-badge" style="background-color:${cColor};"></span>
                                                    <span>${escapeHtml(c.name)} ${c.isHidden ? '(已不計入)' : ''}</span>
                                                    <button type="button" id="btn_${drawerId}" class="btn-cat-expand-toggle" onclick="toggleCategoryDrawer('${drawerId}')" title="在下方抽屜展開/收合流水帳明細">
                                                        <i class="fa-solid fa-chevron-${isExpanded ? 'up' : 'down'}"></i> ${isExpanded ? '收合' : '明細'}
                                                    </button>
                                                    <button type="button" class="btn-cat-modal-open" onclick="openCategoryDetailModal('inc', '${escapeJsAttr(c.name)}', '${encItems}')" title="彈窗全景放大檢視完整明細">
                                                        <i class="fa-solid fa-up-right-from-square"></i> 放大
                                                    </button>
                                                </div>
                                            </td>
                                            <td class="mono profit-text">$${c.amount.toLocaleString()}</td>
                                            <td class="mono">${c.pct.toFixed(2)}%</td>
                                            <td class="mono">${c.count} 筆</td>
                                            <td class="mono">$${Math.round(c.amount / (c.count || 1)).toLocaleString()}</td>
                                        </tr>
                                        <tr id="${drawerId}" class="cat-inline-detail-row" style="display:${isExpanded ? 'table-row' : 'none'};">
                                            <td colspan="5">
                                                <div class="cat-inline-drawer-box">
                                                    <div style="font-weight:700; font-size:12px; margin-bottom:6px; color:var(--text-title); display:flex; justify-content:space-between; align-items:center;">
                                                        <span>【${escapeHtml(c.name)}】區間收錄之流水帳紀錄 (${c.items.length} 筆，小計: $${c.amount.toLocaleString()})</span>
                                                        <button type="button" class="btn-sub" style="font-size:11px; padding:2px 6px;" onclick="openCategoryDetailModal('inc', '${escapeJsAttr(c.name)}', '${encItems}')"><i class="fa-solid fa-expand"></i> 彈窗放大檢視</button>
                                                    </div>
                                                    <table class="cat-inline-table" id="table_${drawerId}">
                                                        ${registerDrawerSortData(drawerId, 'inc', c.name, c.items || [])}
                                                    </table>
                                                </div>
                                            </td>
                                        </tr>
                                    `;
                                }).join('')}
                                ${incCatArray.length === 0 ? '<tr><td colspan="5" style="text-align:center; padding:20px; color:var(--sage-muted);">此區間無任何收入紀錄</td></tr>' : ''}
                            </tbody>
                        </table>
                    </div>
                </div>
            `;
        }

        function updateCatStatsTimeFrame(val) {
            catStatsTimeFrame = val;
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function buildExplodedOffsets(itemsOrCount, baseOffset = 0, top3Offset = 14) {
            if (Array.isArray(itemsOrCount)) {
                const items = itemsOrCount;
                const total = items.reduce((s, c) => s + (Number(c.amount) || 0), 0);
                const drawableCount = total > 0
                    ? items.filter(c => ((Number(c.amount) || 0) / total) >= 0.005).length
                    : 0;
                if (drawableCount <= 1) return items.map(() => 0);
                return items.map((c, i) => {
                    const ratio = total > 0 ? (Number(c.amount) || 0) / total : 0;
                    if (ratio < 0.02 || ratio >= 0.98) return 0;
                    if (i === 0) return top3Offset;
                    if (i === 1) return Math.max(baseOffset, top3Offset - 4);
                    if (i === 2) return Math.max(baseOffset, top3Offset - 8);
                    return baseOffset;
                });
            }
            const itemsCount = Number(itemsOrCount) || 0;
            if (itemsCount <= 1) return itemsCount === 1 ? [0] : [];
            const offsets = [];
            for (let i = 0; i < itemsCount; i++) {
                if (i === 0) offsets.push(top3Offset);
                else if (i === 1) offsets.push(Math.max(baseOffset, top3Offset - 4));
                else if (i === 2) offsets.push(Math.max(baseOffset, top3Offset - 8));
                else offsets.push(baseOffset);
            }
            return offsets;
        }

        function buildSafePieDatasetConfig(visibleItems, baseOffset = 0, top3Offset = 14) {
            const rawAmounts = visibleItems.map(c => Number(c.amount) || 0);
            const total = rawAmounts.reduce((s, v) => s + v, 0);
            let safeData = rawAmounts.map(v => {
                if (total <= 0 || v <= 0) return 0;
                return (v / total) < 0.005 ? 0 : v;
            });
            if (total > 0 && safeData.every(v => v === 0)) {
                safeData = rawAmounts.slice();
            }
            const safeBorderWidths = rawAmounts.map(v => {
                if (total <= 0 || v <= 0) return 0;
                return (v / total) < 0.01 ? 0 : 1.5;
            });
            return {
                rawAmounts,
                total,
                dataset: {
                    data: safeData,
                    backgroundColor: visibleItems.map(c => getCategoryColor(c.name, false)),
                    borderColor: visibleItems.map(c => getCategoryColor(c.name, true)),
                    borderWidth: safeBorderWidths,
                    borderAlign: 'inner',
                    offset: buildExplodedOffsets(visibleItems, baseOffset, top3Offset),
                    spacing: 0
                }
            };
        }

        function initTripleYearCategoryStatsCharts() {
            const centerY = Math.max(1, Math.min(MAX_YEARS, catStatsCenterYear));
            const leftY = Math.max(1, centerY - 1);
            const rightY = Math.min(MAX_YEARS, centerY + 1);

            const yearsToRender = [
                { key: 'left', y: leftY },
                { key: 'center', y: centerY },
                { key: 'right', y: rightY }
            ];

            yearsToRender.forEach(yrObj => {
                const { categoryArray: expCatArray } = getAggregatedCategoryStatsCustom('triple_year', yrObj.y, 0, 1, 1);
                const { categoryArray: incCatArray } = getAggregatedIncomeStatsCustom('triple_year', yrObj.y, 0, 1, 1);

                const visibleExp = expCatArray.filter(c => !c.isHidden);
                const visibleInc = incCatArray.filter(c => !c.isHidden);

                const ctxExp = document.getElementById(`triple_exp_pie_${yrObj.key}`);
                const ctxInc = document.getElementById(`triple_inc_pie_${yrObj.key}`);

                if (ctxExp) {
                    const expPieCfg = buildSafePieDatasetConfig(visibleExp, 0, 12);
                    tripleChartsMap[`exp_${yrObj.key}`] = new Chart(ctxExp.getContext('2d'), {
                        type: 'pie',
                        data: {
                            labels: visibleExp.map(c => c.name),
                            datasets: [expPieCfg.dataset]
                        },
                        options: {
                            responsive: true, maintainAspectRatio: false, layout: { padding: 14 },
                            plugins: {
                                legend: { display: false },
                                tooltip: {
                                    callbacks: {
                                        label: ctx => {
                                            const val = expPieCfg.rawAmounts[ctx.dataIndex] ?? ctx.raw;
                                            const pct = expPieCfg.total > 0 ? (val / expPieCfg.total * 100).toFixed(1) : '0.0';
                                            return ` $${Number(val).toLocaleString()} (${pct}%)`;
                                        }
                                    }
                                }
                            }
                        }
                    });
                }

                if (ctxInc) {
                    const incPieCfg = buildSafePieDatasetConfig(visibleInc, 0, 12);
                    tripleChartsMap[`inc_${yrObj.key}`] = new Chart(ctxInc.getContext('2d'), {
                        type: 'pie',
                        data: {
                            labels: visibleInc.map(c => c.name),
                            datasets: [incPieCfg.dataset]
                        },
                        options: {
                            responsive: true, maintainAspectRatio: false, layout: { padding: 14 },
                            plugins: {
                                legend: { display: false },
                                tooltip: {
                                    callbacks: {
                                        label: ctx => {
                                            const val = incPieCfg.rawAmounts[ctx.dataIndex] ?? ctx.raw;
                                            const pct = incPieCfg.total > 0 ? (val / incPieCfg.total * 100).toFixed(1) : '0.0';
                                            return ` $${Number(val).toLocaleString()} (${pct}%)`;
                                        }
                                    }
                                }
                            }
                        }
                    });
                }
            });
        }

        function initTripleMonthCategoryStatsCharts() {
            const monthSlots = getTripleMonthSlots();

            monthSlots.forEach(slot => {
                if (!slot.isValid) return;

                const { categoryArray: expCatArray } = getAggregatedCategoryStatsCustom('month', slot.y, slot.m, 1, 1);
                const { categoryArray: incCatArray } = getAggregatedIncomeStatsCustom('month', slot.y, slot.m, 1, 1);

                const visibleExp = expCatArray.filter(c => !c.isHidden);
                const visibleInc = incCatArray.filter(c => !c.isHidden);

                const ctxExp = document.getElementById(`triple_exp_pie_${slot.key}`);
                const ctxInc = document.getElementById(`triple_inc_pie_${slot.key}`);

                if (ctxExp) {
                    const expPieCfg = buildSafePieDatasetConfig(visibleExp, 0, 12);
                    tripleChartsMap[`exp_${slot.key}`] = new Chart(ctxExp.getContext('2d'), {
                        type: 'pie',
                        data: {
                            labels: visibleExp.map(c => c.name),
                            datasets: [expPieCfg.dataset]
                        },
                        options: {
                            responsive: true, maintainAspectRatio: false, layout: { padding: 14 },
                            plugins: {
                                legend: { display: false },
                                tooltip: {
                                    callbacks: {
                                        label: ctx => {
                                            const val = expPieCfg.rawAmounts[ctx.dataIndex] ?? ctx.raw;
                                            const pct = expPieCfg.total > 0 ? (val / expPieCfg.total * 100).toFixed(1) : '0.0';
                                            return ` $${Number(val).toLocaleString()} (${pct}%)`;
                                        }
                                    }
                                }
                            }
                        }
                    });
                }

                if (ctxInc) {
                    const incPieCfg = buildSafePieDatasetConfig(visibleInc, 0, 12);
                    tripleChartsMap[`inc_${slot.key}`] = new Chart(ctxInc.getContext('2d'), {
                        type: 'pie',
                        data: {
                            labels: visibleInc.map(c => c.name),
                            datasets: [incPieCfg.dataset]
                        },
                        options: {
                            responsive: true, maintainAspectRatio: false, layout: { padding: 14 },
                            plugins: {
                                legend: { display: false },
                                tooltip: {
                                    callbacks: {
                                        label: ctx => {
                                            const val = incPieCfg.rawAmounts[ctx.dataIndex] ?? ctx.raw;
                                            const pct = incPieCfg.total > 0 ? (val / incPieCfg.total * 100).toFixed(1) : '0.0';
                                            return ` $${Number(val).toLocaleString()} (${pct}%)`;
                                        }
                                    }
                                }
                            }
                        }
                    });
                }
            });
        }

        function initCategoryStatsCharts() {
            const ctxPie = document.getElementById('catPieChart');
            const ctxBar = document.getElementById('catBarChart');
            const ctxIncPie = document.getElementById('incPieChart');
            const ctxIncBar = document.getElementById('incBarChart');

            const { categoryArray: expCatArray, totalExpense } = getAggregatedCategoryStats();
            const { categoryArray: incCatArray, totalIncome } = getAggregatedIncomeStats();

            const visibleExpArray = expCatArray.filter(c => !c.isHidden);
            const visibleIncArray = incCatArray.filter(c => !c.isHidden);

            try {
                if (ctxPie && ctxBar) {
                    const expPieCfg = buildSafePieDatasetConfig(visibleExpArray, 0, 14);
                    catPieChartInstance = new Chart(ctxPie.getContext('2d'), {
                        type: 'pie',
                        data: {
                            labels: visibleExpArray.map(c => c.name),
                            datasets: [expPieCfg.dataset]
                        },
                        options: {
                            responsive: true, maintainAspectRatio: false, layout: { padding: 16 },
                            plugins: {
                                legend: { position: 'right', labels: { font: { family: 'Inter', size: 11.5 } }, onClick: () => {} },
                                tooltip: {
                                    callbacks: {
                                        label: ctx => {
                                            const val = expPieCfg.rawAmounts[ctx.dataIndex] ?? ctx.raw;
                                            const pct = totalExpense > 0 ? (val / totalExpense * 100).toFixed(1) : '0.0';
                                            return ` $${Number(val).toLocaleString()} (${pct}%)`;
                                        }
                                    }
                                }
                            }
                        }
                    });

                    catBarChartInstance = new Chart(ctxBar.getContext('2d'), {
                        type: 'bar',
                        data: {
                            labels: visibleExpArray.map(c => c.name),
                            datasets: [{
                                label: '消費金額',
                                data: visibleExpArray.map(c => c.amount),
                                backgroundColor: visibleExpArray.map(c => getCategoryColor(c.name, false)),
                                borderColor: visibleExpArray.map(c => getCategoryColor(c.name, true)),
                                borderWidth: 1.5
                            }]
                        },
                        options: {
                            responsive: true, maintainAspectRatio: false, indexAxis: 'y', layout: { padding: { left: 15, right: 15 } },
                            scales: {
                                x: { ticks: { callback: v => '$' + Number(v).toLocaleString(), font: { family: 'Space Mono', size: 10.5 } } },
                                y: { ticks: { font: { family: 'Inter', size: 11.5, weight: '500' }, autoSkip: false } }
                            },
                            plugins: { legend: { display: false } }
                        }
                    });
                }

                if (ctxIncPie && ctxIncBar) {
                    const incPieCfg = buildSafePieDatasetConfig(visibleIncArray, 0, 14);
                    incPieChartInstance = new Chart(ctxIncPie.getContext('2d'), {
                        type: 'pie',
                        data: {
                            labels: visibleIncArray.map(c => c.name),
                            datasets: [incPieCfg.dataset]
                        },
                        options: {
                            responsive: true, maintainAspectRatio: false, layout: { padding: 16 },
                            plugins: {
                                legend: { position: 'right', labels: { font: { family: 'Inter', size: 11.5 } }, onClick: () => {} },
                                tooltip: {
                                    callbacks: {
                                        label: ctx => {
                                            const val = incPieCfg.rawAmounts[ctx.dataIndex] ?? ctx.raw;
                                            const pct = totalIncome > 0 ? (val / totalIncome * 100).toFixed(1) : '0.0';
                                            return ` $${Number(val).toLocaleString()} (${pct}%)`;
                                        }
                                    }
                                }
                            }
                        }
                    });

                    incBarChartInstance = new Chart(ctxIncBar.getContext('2d'), {
                        type: 'bar',
                        data: {
                            labels: visibleIncArray.map(c => c.name),
                            datasets: [{
                                label: '收入金額',
                                data: visibleIncArray.map(c => c.amount),
                                backgroundColor: visibleIncArray.map(c => getCategoryColor(c.name, false)),
                                borderColor: visibleIncArray.map(c => getCategoryColor(c.name, true)),
                                borderWidth: 1.5
                            }]
                        },
                        options: {
                            responsive: true, maintainAspectRatio: false, indexAxis: 'y', layout: { padding: { left: 15, right: 15 } },
                            scales: {
                                x: { ticks: { callback: v => '$' + Number(v).toLocaleString(), font: { family: 'Space Mono', size: 10.5 } } },
                                y: { ticks: { font: { family: 'Inter', size: 11.5, weight: '500' }, autoSkip: false } }
                            },
                            plugins: { legend: { display: false } }
                        }
                    });
                }
            } catch (e) {
                console.error("分類圖表繪製失敗：", e);
            }
        }

        function initMultiPnLChart(multiYears) {
            if (!multiPnlModeShowsCharts()) return;
            const ctx = document.getElementById('multi_pnl_chart');
            if (!ctx) return;
            if (multiPnLChartInstance) { try { multiPnLChartInstance.destroy(); } catch (e) {} multiPnLChartInstance = null; }
            if (multiPnLInvestChartInstance) { try { multiPnLInvestChartInstance.destroy(); } catch (e) {} multiPnLInvestChartInstance = null; }
            if (multiPnLBalanceChartInstance) { try { multiPnLBalanceChartInstance.destroy(); } catch (e) {} multiPnLBalanceChartInstance = null; }
            const labels = multiYears.map(y => `${y.yearNum}年`);

            try {
                multiPnLChartInstance = new Chart(ctx.getContext('2d'), {
                    type: 'bar',
                    data: {
                        labels: labels,
                        datasets: [
                            { label: '年度總收入', data: multiYears.map(y => y.pnlYearTotalIncome || 0), backgroundColor: 'rgba(59, 82, 69, 0.75)', borderColor: '#3b5245', borderWidth: 1, order: 3 },
                            { label: '年度總支出', data: multiYears.map(y => y.pnlYearTotalExpense || 0), backgroundColor: 'rgba(184, 51, 74, 0.75)', borderColor: '#b8334a', borderWidth: 1, order: 3 },
                            { label: '年度總損益 (結餘)', data: multiYears.map(y => y.pnlYearTotalNet || 0), type: 'line', borderColor: '#c86f32', backgroundColor: 'rgba(200, 111, 50, 0.1)', borderWidth: 2.5, pointRadius: 4, fill: false, order: 2 },
                            { label: '年末實際淨資產', data: multiYears.map(y => y.decNet || 0), type: 'line', borderColor: '#2563eb', backgroundColor: 'rgba(37, 99, 235, 0.08)', borderWidth: 2.5, borderDash: [5, 5], pointRadius: 4, fill: false, order: 1 }
                        ]
                    },
                    options: {
                        responsive: true, maintainAspectRatio: false,
                        scales: { x: { ticks: { font: { family: 'Space Mono', size: 11 } } }, y: { ticks: { callback: v => '$' + (v / 10000).toFixed(0) + '萬', font: { family: 'Space Mono', size: 11 } } } }
                    }
                });
            } catch (e) {}

            const ctxInv = document.getElementById('multi_pnl_invest_chart');
            if (ctxInv) {
                try {
                    multiPnLInvestChartInstance = new Chart(ctxInv.getContext('2d'), {
                        type: 'line',
                        data: {
                            labels: labels,
                            datasets: [
                                { label: '股票基金現值', data: multiYears.map(y => (y.monthRows && y.monthRows[11]) ? (y.monthRows[11].stockMarket || 0) : 0), borderColor: '#2563eb', backgroundColor: 'rgba(37, 99, 235, 0.1)', borderWidth: 2, fill: true },
                                { label: '股票基金成本', data: multiYears.map(y => (y.monthRows && y.monthRows[11]) ? (y.monthRows[11].stockCost || 0) : 0), borderColor: '#94a3b8', borderDash: [5, 5], borderWidth: 2, fill: false },
                                { label: '未實現淨損', data: multiYears.map(y => (y.monthRows && y.monthRows[11]) ? (y.monthRows[11].netStockGainLoss || 0) : 0), borderColor: '#28543d', backgroundColor: 'rgba(40, 84, 61, 0.2)', borderWidth: 2, fill: false }
                            ]
                        },
                        options: { responsive: true, maintainAspectRatio: false, scales: { x: { ticks: { font: { family: 'Space Mono', size: 10.5 } } }, y: { ticks: { callback: v => '$' + Number(v).toLocaleString(), font: { family: 'Space Mono', size: 10.5 } } } } }
                    });
                } catch (e) {}
            }

            const ctxBal = document.getElementById('multi_pnl_balance_chart');
            if (ctxBal) {
                try {
                    multiPnLBalanceChartInstance = new Chart(ctxBal.getContext('2d'), {
                        type: 'bar',
                        data: {
                            labels: labels,
                            datasets: [
                                { label: '實際淨資產', data: multiYears.map(y => y.decNet || 0), type: 'line', borderColor: '#c86f32', backgroundColor: 'rgba(200, 111, 50, 0.15)', borderWidth: 2.5, fill: false, order: 1 },
                                { label: '質押負債', data: multiYears.map(y => (y.monthRows && y.monthRows[11]) ? (y.monthRows[11].stockPledge || 0) : 0), backgroundColor: 'rgba(220, 38, 38, 0.7)', order: 2 },
                                { label: '借貸負債', data: multiYears.map(y => (y.monthRows && y.monthRows[11]) ? (y.monthRows[11].creditLoan || 0) : 0), backgroundColor: 'rgba(249, 115, 22, 0.7)', order: 2 }
                            ]
                        },
                        options: { responsive: true, maintainAspectRatio: false, scales: { x: { ticks: { font: { family: 'Space Mono', size: 10.5 } }, stacked: true }, y: { stacked: true, ticks: { callback: v => '$' + Number(v).toLocaleString(), font: { family: 'Space Mono', size: 10.5 } } } } }
                    });
                } catch (e) {}
            }
        }

        let pnlSectionMode = (function() {
            try { return localStorage.getItem('sys04_pnl_section_mode') || 'all'; } catch (e) { return 'all'; }
        })();
        const pnlCollapsedYears = new Set();
        window.__sys04PnlYearsMap = {};

        function pnlModeShowsCharts(mode) {
            const m = mode || pnlSectionMode || 'all';
            return m === 'all' || m === 'charts_only';
        }

        function ensurePnLYearChartsRendered(yr) {
            if (pnlCollapsedYears.has(yr) || !pnlModeShowsCharts()) return;
            const meta = window.__sys04PnlYearsMap && window.__sys04PnlYearsMap[yr];
            if (!meta) return;
            initPnLCharts(meta.yData, meta.yearIndex);
            requestAnimationFrame(() => {
                ['top_', 'inv_', 'bal_'].forEach(prefix => {
                    const inst = pnlChartsInstances[prefix + yr];
                    if (inst && typeof inst.resize === 'function') {
                        try { inst.resize(); } catch (e) {}
                    }
                });
            });
        }

        function refreshPnLControlBarUI() {
            const years = Object.keys(window.__sys04PnlYearsMap || {}).map(Number).sort((a, b) => a - b);
            const expandedCount = years.filter(yr => !pnlCollapsedYears.has(yr)).length;
            const countEl = document.getElementById('pnlExpandedCountLabel');
            if (countEl) countEl.innerText = `已展開 ${expandedCount} / ${years.length} 年`;

            document.querySelectorAll('#pnlViewControlBar .pnl-mode-pill').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.mode === pnlSectionMode);
            });
            document.querySelectorAll('#pnlViewControlBar .pnl-jump-pill').forEach(btn => {
                const yr = parseInt(btn.dataset.yr, 10);
                btn.classList.toggle('is-collapsed-yr', pnlCollapsedYears.has(yr));
            });
        }

        function setPnLSectionMode(mode) {
            pnlSectionMode = mode || 'all';
            try { localStorage.setItem('sys04_pnl_section_mode', pnlSectionMode); } catch (e) {}
            const wrap = document.getElementById('pnlYearsWrapper');
            if (wrap) {
                wrap.className = `pnl-mode-${pnlSectionMode}`;
            }
            refreshPnLControlBarUI();
            if (pnlModeShowsCharts(pnlSectionMode)) {
                Object.keys(window.__sys04PnlYearsMap || {}).forEach(k => ensurePnLYearChartsRendered(Number(k)));
            }
        }

        function togglePnLYearCard(yr, forceExpand = null) {
            const willCollapse = (forceExpand === null) ? !pnlCollapsedYears.has(yr) : !forceExpand;
            if (willCollapse) pnlCollapsedYears.add(yr);
            else pnlCollapsedYears.delete(yr);

            const card = document.getElementById(`pnl_year_card_${yr}`);
            if (card) card.classList.toggle('is-collapsed', willCollapse);
            const pill = document.getElementById(`pnlTogglePill_${yr}`);
            if (pill) pill.innerText = willCollapse ? '展開' : '收合';

            refreshPnLControlBarUI();
            if (!willCollapse) ensurePnLYearChartsRendered(yr);
        }

        function setAllPnLYearsCollapsed(collapseAll) {
            const years = Object.keys(window.__sys04PnlYearsMap || {}).map(Number).sort((a, b) => a - b);
            years.forEach(yr => {
                if (collapseAll) pnlCollapsedYears.add(yr);
                else pnlCollapsedYears.delete(yr);
                const card = document.getElementById(`pnl_year_card_${yr}`);
                if (card) card.classList.toggle('is-collapsed', collapseAll);
                const pill = document.getElementById(`pnlTogglePill_${yr}`);
                if (pill) pill.innerText = collapseAll ? '展開' : '收合';
            });
            refreshPnLControlBarUI();
            if (!collapseAll) {
                years.forEach(yr => ensurePnLYearChartsRendered(yr));
            }
        }

        function expandOnlyFirstPnLYear() {
            const years = Object.keys(window.__sys04PnlYearsMap || {}).map(Number).sort((a, b) => a - b);
            years.forEach((yr, idx) => {
                const collapse = idx > 0;
                if (collapse) pnlCollapsedYears.add(yr);
                else pnlCollapsedYears.delete(yr);
                const card = document.getElementById(`pnl_year_card_${yr}`);
                if (card) card.classList.toggle('is-collapsed', collapse);
                const pill = document.getElementById(`pnlTogglePill_${yr}`);
                if (pill) pill.innerText = collapse ? '展開' : '收合';
            });
            refreshPnLControlBarUI();
            if (years.length > 0) ensurePnLYearChartsRendered(years[0]);
        }

        function scrollToPnLTop() {
            const bar = document.getElementById('pnlViewControlBar');
            if (bar) {
                bar.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } else {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        }

        function jumpToPnLYearCard(yr) {
            togglePnLYearCard(yr, true);
            const card = document.getElementById(`pnl_year_card_${yr}`);
            if (card) {
                card.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        }

        function buildPnLControlBarHtml(yearsToDisplay) {
            const modeDefs = [
                { key: 'all', label: '📋 全部內容' },
                { key: 'income_only', label: '📑 僅損益表' },
                { key: 'assets_only', label: '🏦 僅資產與負債' },
                { key: 'charts_only', label: '📊 僅圖表分析' },
                { key: 'tables_only', label: '🔢 純數字表' }
            ];
            const modePills = modeDefs.map(m =>
                `<button type="button" class="pnl-mode-pill ${pnlSectionMode === m.key ? 'active' : ''}" data-mode="${m.key}" onclick="setPnLSectionMode('${m.key}')">${m.label}</button>`
            ).join('');
            const expandedCount = yearsToDisplay.filter(y => !pnlCollapsedYears.has(y.yearNum)).length;
            const jumpRow = yearsToDisplay.length >= 2 ? `
                <div class="pnl-control-row" style="padding-top:6px; border-top:1px dashed var(--border-soft);">
                    <div class="pnl-control-group">
                        <span class="pnl-control-label">⚡ 快速跳轉年度：</span>
                        ${yearsToDisplay.map(y => `<button type="button" class="pnl-jump-pill ${pnlCollapsedYears.has(y.yearNum) ? 'is-collapsed-yr' : ''}" data-yr="${y.yearNum}" onclick="jumpToPnLYearCard(${y.yearNum})">${y.yearNum}年</button>`).join('')}
                    </div>
                </div>
            ` : '';
            return `
                <div id="pnlViewControlBar" class="pnl-control-bar">
                    <div class="pnl-control-row">
                        <div class="pnl-control-group">
                            <span class="pnl-control-label">👁️ 顯示模組：</span>
                            ${modePills}
                        </div>
                        <div class="pnl-control-group">
                            <span id="pnlExpandedCountLabel" style="font-size:11.5px; color:var(--sage-muted); font-weight:700; margin-right:4px;">已展開 ${expandedCount} / ${yearsToDisplay.length} 年</span>
                            <button type="button" class="pnl-action-pill" onclick="setAllPnLYearsCollapsed(false)" title="展開所有年度報表">📂 全部展開</button>
                            <button type="button" class="pnl-action-pill" onclick="setAllPnLYearsCollapsed(true)" title="收合所有年度報表（標題列仍保留 4 項核心摘要）">📁 全部收合</button>
                            ${yearsToDisplay.length >= 2 ? `<button type="button" class="pnl-action-pill" onclick="expandOnlyFirstPnLYear()" title="僅展開首年，其餘收合">1️⃣ 僅展開首年</button>` : ''}
                        </div>
                    </div>
                    ${jumpRow}
                </div>
            `;
        }

        function initPnLCharts(yearData, y) {
            const yr = yearData.yearNum;
            const ym = yearData.monthRows;
            if (pnlCollapsedYears.has(yr) || !pnlModeShowsCharts()) return;

            const ctxTop = document.getElementById(`pnl_top_chart_${yr}`);
            if (ctxTop && !pnlChartsInstances[`top_${yr}`]) {
                try {
                    pnlChartsInstances[`top_${yr}`] = new Chart(ctxTop.getContext('2d'), {
                        type: 'bar',
                        data: {
                            labels: MONTHS,
                            datasets: [
                                { label: '總收入', data: ym.map(m => m.pnlIncome || 0), backgroundColor: 'rgba(59, 82, 69, 0.75)', borderColor: '#3b5245', borderWidth: 1, order: 2 },
                                { label: '總支出', data: ym.map(m => m.pnlExpense || 0), backgroundColor: 'rgba(184, 51, 74, 0.75)', borderColor: '#b8334a', borderWidth: 1, order: 2 },
                                { label: '總損益 (結餘)', data: ym.map(m => m.pnlNet || 0), type: 'line', borderColor: '#28543d', backgroundColor: 'rgba(40, 84, 61, 0.15)', borderWidth: 2.5, pointRadius: 3, fill: false, tension: 0.15, order: 1 }
                            ]
                        },
                        options: { responsive: true, maintainAspectRatio: false, scales: { x: { ticks: { font: { family: 'Space Mono', size: 11 } } }, y: { ticks: { callback: v => '$' + Number(v).toLocaleString(), font: { family: 'Space Mono', size: 11 } } } } }
                    });
                } catch (e) {}
            }

            const ctxInv = document.getElementById(`pnl_invest_chart_${yr}`);
            if (ctxInv && !pnlChartsInstances[`inv_${yr}`]) {
                try {
                    pnlChartsInstances[`inv_${yr}`] = new Chart(ctxInv.getContext('2d'), {
                        type: 'line',
                        data: {
                            labels: MONTHS,
                            datasets: [
                                { label: '股票基金現值', data: ym.map(m => m.stockMarket || 0), borderColor: '#2563eb', backgroundColor: 'rgba(37, 99, 235, 0.1)', borderWidth: 2, fill: true },
                                { label: '股票基金成本', data: ym.map(m => m.stockCost || 0), borderColor: '#94a3b8', borderDash: [5, 5], borderWidth: 2, fill: false },
                                { label: '未實現淨損', data: ym.map(m => m.netStockGainLoss || 0), borderColor: '#28543d', backgroundColor: 'rgba(40, 84, 61, 0.2)', borderWidth: 2, fill: false }
                            ]
                        },
                        options: { responsive: true, maintainAspectRatio: false, scales: { x: { ticks: { font: { family: 'Space Mono', size: 10.5 } } }, y: { ticks: { callback: v => '$' + Number(v).toLocaleString(), font: { family: 'Space Mono', size: 10.5 } } } } }
                    });
                } catch (e) {}
            }

            const ctxBal = document.getElementById(`pnl_balance_chart_${yr}`);
            if (ctxBal && !pnlChartsInstances[`bal_${yr}`]) {
                try {
                    pnlChartsInstances[`bal_${yr}`] = new Chart(ctxBal.getContext('2d'), {
                        type: 'bar',
                        data: {
                            labels: MONTHS,
                            datasets: [
                                { label: '實際淨資產', data: ym.map(m => m.realNetAsset || 0), type: 'line', borderColor: '#c86f32', backgroundColor: 'rgba(200, 111, 50, 0.15)', borderWidth: 2.5, fill: false, order: 1 },
                                { label: '質押負債', data: ym.map(m => m.stockPledge || 0), backgroundColor: 'rgba(220, 38, 38, 0.7)', order: 2 },
                                { label: '借貸負債', data: ym.map(m => m.creditLoan || 0), backgroundColor: 'rgba(249, 115, 22, 0.7)', order: 2 }
                            ]
                        },
                        options: { responsive: true, maintainAspectRatio: false, scales: { x: { ticks: { font: { family: 'Space Mono', size: 10.5 } }, stacked: true }, y: { stacked: true, ticks: { callback: v => '$' + Number(v).toLocaleString(), font: { family: 'Space Mono', size: 10.5 } } } } }
                    });
                } catch (e) {}
            }
        }

        function syncTrendGranularityUI(granularity) {
            trendChartGranularity = granularity || 'month';
            const mapIds = {
                month: 'btnTrendMonth',
                quarter: 'btnTrendQuarter',
                halfyear: 'btnTrendHalfYear',
                year: 'btnTrendYear'
            };
            Object.entries(mapIds).forEach(([key, elId]) => {
                const btn = document.getElementById(elId);
                if (btn) btn.classList.toggle('active', key === trendChartGranularity);
            });
        }

        function setTrendChartGranularity(granularity) {
            syncTrendGranularityUI(granularity);
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function updateTrendChart(yearsToDisplay) {
            const ctx = document.getElementById('trendChart');
            if (!ctx || !yearsToDisplay || yearsToDisplay.length === 0) return;
            syncTrendGranularityUI(trendChartGranularity);

            const labels = [];
            const cashPoints = [];
            const netAssetPoints = [];
            yearsToDisplay.forEach(yData => {
                yData.monthRows.forEach((m, idx) => {
                    let includePoint = false;
                    let pointLabel = '';
                    if (trendChartGranularity === 'month') {
                        includePoint = true;
                        pointLabel = `${yData.yearNum}/${idx + 1}`;
                    } else if (trendChartGranularity === 'quarter') {
                        if (idx === 2 || idx === 5 || idx === 8 || idx === 11) {
                            includePoint = true;
                            pointLabel = `${yData.yearNum} Q${Math.floor(idx / 3) + 1}`;
                        }
                    } else if (trendChartGranularity === 'halfyear') {
                        if (idx === 5 || idx === 11) {
                            includePoint = true;
                            pointLabel = `${yData.yearNum} ${idx === 5 ? 'H1' : 'H2'}`;
                        }
                    } else if (trendChartGranularity === 'year') {
                        if (idx === 11) {
                            includePoint = true;
                            pointLabel = `${yData.yearNum}年`;
                        }
                    }
                    if (includePoint) {
                        labels.push(pointLabel);
                        cashPoints.push(m.currentCash || 0);
                        netAssetPoints.push(m.realNetAsset || 0);
                    }
                });
            });

            if (trendChartInstance) { trendChartInstance.destroy(); trendChartInstance = null; }
            try {
                trendChartInstance = new Chart(ctx.getContext('2d'), {
                    type: 'line',
                    data: {
                        labels: labels,
                        datasets: [
                            { label: '期末現金餘額', data: cashPoints, borderColor: '#c86f32', backgroundColor: 'rgba(200, 111, 50, 0.12)', borderWidth: 2, fill: true, tension: 0.2 },
                            { label: '實際淨資產 (Net Worth)', data: netAssetPoints, borderColor: '#28543d', backgroundColor: 'rgba(40, 84, 61, 0.1)', borderWidth: 2.5, fill: true, tension: 0.2 }
                        ]
                    },
                    options: {
                        responsive: true, maintainAspectRatio: false,
                        plugins: { legend: { labels: { font: { family: 'Inter', size: 12 } } } },
                        scales: {
                            x: { ticks: { font: { family: 'Space Mono', size: 10.5 } } },
                            y: { ticks: { callback: val => '$' + (val / 10000).toFixed(0) + '萬', font: { family: 'Space Mono', size: 11 } } }
                        }
                    }
                });
            } catch (e) {}
        }

        function populateBillingMonthOptionsForSelect(selectId, defaultYm) {
            const sel = document.getElementById(selectId);
            if (!sel) return;
            const startYear = parseInt(document.getElementById('startYear').value) || 2026;
            sel.innerHTML = '';
            for (let y = 1; y <= MAX_YEARS; y++) {
                const yrNum = startYear + (y - 1);
                for (let m = 0; m < 12; m++) {
                    const ymVal = `${yrNum}-${String(m + 1).padStart(2, '0')}`;
                    const opt = document.createElement('option');
                    opt.value = ymVal;
                    opt.innerText = `${yrNum}/${String(m + 1).padStart(2, '0')} 帳期`;
                    sel.appendChild(opt);
                }
            }
            if (defaultYm) {
                if (![...sel.options].some(o => o.value === defaultYm)) {
                    const opt = document.createElement('option');
                    opt.value = defaultYm;
                    opt.innerText = `${defaultYm.replace('-', '/')} 帳期`;
                    sel.appendChild(opt);
                }
                sel.value = defaultYm;
            }
        }

        function populateBillingMonthOptions(defaultYm) {
            populateBillingMonthOptionsForSelect('inputBillingMonth', defaultYm);
        }

        function billingYmToCellCoord(billingYm) {
            const startYear = parseInt(document.getElementById('startYear').value) || 2026;
            const parts = (billingYm || '').split('-');
            if (parts.length < 2) return null;
            const yrNum = parseInt(parts[0], 10);
            const mNum = parseInt(parts[1], 10);
            if (isNaN(yrNum) || isNaN(mNum) || mNum < 1 || mNum > 12) return null;
            const yIdx = yrNum - startYear + 1;
            const mIdx = mNum - 1;
            if (yIdx < 1 || yIdx > MAX_YEARS) return null;
            return { yIdx, mIdx };
        }

        function cellCoordToBillingYm(yIdx, mIdx) {
            const startYear = parseInt(document.getElementById('startYear').value) || 2026;
            const yrNum = startYear + (yIdx - 1);
            return `${yrNum}-${String(mIdx + 1).padStart(2, '0')}`;
        }

        function isDetailPaymentCreditSelected() {
            const pmGroup = document.getElementById('detailPaymentGroup');
            const pmSel = document.getElementById('inputPaymentMethod');
            if (!pmSel || pmSel.style.display === 'none') return false;
            if (pmGroup && pmGroup.style.display === 'none') return false;
            const val = pmSel.value || 'cash';
            return val === 'credit' || val.startsWith('card:');
        }

        function updateDetailInstallmentPreview() {
            const prevEl = document.getElementById('detailInstallmentPreview');
            const instWrap = document.getElementById('detailInstallmentWrap');
            const instEl = document.getElementById('inputInstallments');
            if (!prevEl) return;
            if (!instWrap || instWrap.style.display === 'none' || !instEl) {
                prevEl.style.display = 'none';
                prevEl.innerText = '';
                return;
            }
            const n = Math.min(36, Math.max(1, parseInt(instEl.value, 10) || 1));
            if (n <= 1) {
                prevEl.style.display = 'none';
                prevEl.innerText = '';
                return;
            }
            const amt = Math.round(parseFloat(document.getElementById('inputAmount')?.value) || 0);
            const startYm = document.getElementById('inputBillingMonth')?.value || cellCoordToBillingYm(currentActiveYear, currentActiveMonth);
            const endYm = shiftBillingYm(startYm, n - 1);
            if (amt !== 0) {
                const base = Math.floor(Math.abs(amt) / n);
                const rem = Math.abs(amt) - base * n;
                const firstAmt = base + rem;
                prevEl.innerText = `💳 分 ${n} 期拆帳：首期 $${firstAmt.toLocaleString()}，其餘每期 $${base.toLocaleString()}（帳期 ${startYm.replace('-', '/')} ～ ${endYm.replace('-', '/')}）`;
            } else {
                prevEl.innerText = `💳 將分 ${n} 期寫入帳期 ${startYm.replace('-', '/')} ～ ${endYm.replace('-', '/')}（請輸入總金額以試算每期金額）`;
            }
            prevEl.style.display = 'block';
        }

        function syncDetailInstallmentVisibility() {
            const instWrap = document.getElementById('detailInstallmentWrap');
            const instEl = document.getElementById('inputInstallments');
            if (!instWrap) return;
            const activeCat = getActiveDetailCategoryObj();
            const isExpCat = !!(activeCat && activeCat.isExpense);
            const supportsInstallment = !!(isExpCat && editingIndex === null && currentActiveKey && (currentActiveKey.startsWith('CAL_DAY_') || /_Cat\d+$/.test(currentActiveKey)));
            const showInst = supportsInstallment && isDetailPaymentCreditSelected();
            if (showInst) {
                instWrap.style.display = 'inline-flex';
            } else {
                instWrap.style.display = 'none';
                if (instEl) instEl.value = 1;
            }
            updateDetailInstallmentPreview();
        }

        function syncPaymentDefaultForSysCat(catIdxStr) {
            const pmGroup = document.getElementById('detailPaymentGroup');
            const pmSel = document.getElementById('inputPaymentMethod');
            const cardBtn = document.getElementById('btnManageCardDetail');
            if (!pmSel) return;
            updatePaymentSelectOptions();
            const idx = parseInt(catIdxStr, 10);
            const catObj = CATEGORIES[idx];
            if (!supportsPaymentMethod(catObj)) {
                if (pmGroup) pmGroup.style.display = 'none';
                pmSel.style.display = 'none';
                if (cardBtn) cardBtn.style.display = 'none';
                pmSel.value = 'cash';
            } else {
                if (pmGroup) pmGroup.style.display = 'inline-flex';
                pmSel.style.display = 'inline-block';
                if (cardBtn) cardBtn.style.display = 'inline-flex';
                if (idx === 6) {
                    pmSel.value = (creditCards && creditCards.length > 0) ? `card:${creditCards[0].id}` : 'credit';
                } else {
                    pmSel.value = 'cash';
                }
            }
            syncDetailInstallmentVisibility();
        }

        function updateWithholdBannerState() {
            const banner = document.getElementById('withholdModeBanner');
            if (!banner) return;
            const isWithholdCell = currentActiveKey && currentActiveKey.endsWith('_Cat9');
            const autoGlobal = document.getElementById('autoWithhold') && document.getElementById('autoWithhold').checked;
            if (!isWithholdCell || !autoGlobal || isMonthClosed(currentActiveYear, currentActiveMonth)) {
                banner.style.display = 'none';
                return;
            }
            banner.style.display = 'flex';
            const isAuto = isAutoWithholdActiveForMonth(currentActiveYear, currentActiveMonth);
            const descEl = document.getElementById('withholdModeDesc');
            const toggleBtn = document.getElementById('btnToggleMonthWithhold');
            const clearOldBtn = document.getElementById('btnClearOldManualWithhold');
            const hasManualList = hasCategoryDetails(currentActiveKey);

            if (isAuto) {
                descEl.innerHTML = '🤖 本月目前為<strong>「自動預扣模式」</strong>（自動以支出上限扣除其餘日常/固定支出，使支出餘額維持 $0）';
                toggleBtn.innerText = '✋ 切換為手動 / 提前歸零';
                clearOldBtn.style.display = hasManualList ? 'inline-block' : 'none';
            } else {
                descEl.innerHTML = '✋ 本月目前為<strong>「手動 / 提前歸零模式」</strong>（不再自動預扣，直接呈現真實支出餘額）';
                toggleBtn.innerText = '🤖 恢復本月自動預扣';
                clearOldBtn.style.display = 'none';
            }
        }

        function toggleCurrentMonthWithholdOverride() {
            pushHistory();
            const mKey = `Y${currentActiveYear}_M${currentActiveMonth}`;
            const curIsAuto = isAutoWithholdActiveForMonth(currentActiveYear, currentActiveMonth);
            monthWithholdOverrides[mKey] = curIsAuto ? 'manual' : 'auto';
            updateWithholdBannerState();
            renderDetailList();
            calculateAndRender();
            scheduleSaveToLocalStorage(true);
            showToast(curIsAuto ? '已將本月切換為手動 / 提前歸零模式' : '已恢復本月自動預扣計算', 'info', 2200);
        }

        function clearCurrentCellManualDetails() {
            if (!currentActiveKey || !detailsData[currentActiveKey]) return;
            pushHistory();
            delete detailsData[currentActiveKey];
            updateWithholdBannerState();
            renderDetailList();
            calculateAndRender();
            scheduleSaveToLocalStorage(true);
            showToast('已清除此格舊手動明細', 'success', 2000);
        }

        /* 🗓️ 6. 點擊日曆格開啟「全能當日全分類記帳視窗」 */
        let calDayModalLedgerFilter = 'ALL';
        let calDayModalPage = 1;
        const CAL_DAY_PAGE_SIZE = 30;

        function populateDetailTargetLedgerSelect(selectedLid) {
            const sel = document.getElementById('inputDetailTargetLedger');
            if (!sel) return;
            const isCalDay = currentActiveKey && currentActiveKey.startsWith('CAL_DAY_');
            if (!isCalDay || !shouldShowLedgerBadges()) {
                sel.style.display = 'none';
                return;
            }
            sel.style.display = 'inline-block';
            const pick = selectedLid || activeLedgerId;
            sel.innerHTML = ledgers.map(l => `<option value="${escapeHtml(l.id)}" ${l.id === pick ? 'selected' : ''}>${escapeHtml(l.icon || '📒')} ${escapeHtml(l.name)}</option>`).join('');
        }

        function setCalDayModalLedgerFilter(lid) {
            calDayModalLedgerFilter = lid;
            calDayModalPage = 1;
            renderDetailList();
        }

        function setCalDayModalPage(page) {
            calDayModalPage = Math.max(1, page);
            renderDetailList();
        }

        function openCalendarDayModal(y, m, dateStr) {
            currentActiveYear = y;
            currentActiveMonth = m;
            currentActiveKey = `CAL_DAY_${dateStr}`;
            editingIndex = null;
            calDayModalLedgerFilter = 'ALL';
            calDayModalPage = 1;
            const scopeIds = getEffectiveReportLedgerIds();
            const allClosed = scopeIds.every(lid => isMonthClosedForBucket(getLedgerBucket(lid), y, m));
            const isClosed = scopeIds.length === 1 ? isMonthClosedForBucket(getLedgerBucket(scopeIds[0]), y, m) : allClosed;

            const defaultYm = cellCoordToBillingYm(y, m);
            populateBillingMonthOptions(defaultYm);
            const defaultTargetLid = scopeIds.includes(activeLedgerId) ? activeLedgerId : (scopeIds[0] || activeLedgerId);
            populateDetailTargetLedgerSelect(defaultTargetLid);

            const sysCatSelect = document.getElementById('inputSystemCat');
            sysCatSelect.style.display = 'inline-block';
            sysCatSelect.innerHTML = '';
            CATEGORIES.forEach((c, idx) => {
                const name = getAccountItemDisplayName(idx);
                const opt = document.createElement('option');
                opt.value = String(idx);
                opt.innerText = name;
                sysCatSelect.appendChild(opt);
            });
            sysCatSelect.value = '6';
            syncPaymentDefaultForSysCat('6');

            const formPanelEl = document.getElementById('detailFormPanel');
            const closedBannerEl = document.getElementById('modalClosedBanner');
            if (formPanelEl) formPanelEl.style.display = isClosed ? 'none' : 'flex';
            if (closedBannerEl) closedBannerEl.style.display = isClosed ? 'flex' : 'none';
            updateWithholdBannerState();

            document.getElementById('modalTitle').innerText = isClosed
                ? `🔒 ${dateStr} 每日明細檢視（本月已結帳鎖定）`
                : `📅 ${dateStr} 每日明細管理 (支援跨月信用卡帳期)`;
            document.getElementById('inputDate').value = dateStr;
            updateCategorySelectOptions();
            document.getElementById('inputItem').value = '';
            document.getElementById('inputAmount').value = '';
            const instEl = document.getElementById('inputInstallments');
            if (instEl) instEl.value = 1;
            autoUpdateBillingMonthForModal('detail');
            syncDetailInstallmentVisibility();
            document.getElementById('saveBtn').innerText = '新增當日項目';
            document.getElementById('saveBtn').className = 'btn';
            document.getElementById('cancelEditBtn').style.display = 'none';
            document.getElementById('repeatYearBtn').style.display = 'none';
            updatePasteButtonState();
            updateSys09LinkedRepayBtnState();
            if (window.Sys04DcaPlans && typeof Sys04DcaPlans.updateDetailModalToolbarButton === 'function') {
                Sys04DcaPlans.updateDetailModalToolbarButton('');
            }
            if (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.hideDetailModalControls === 'function') {
                Sys04NetWorthSync.hideDetailModalControls();
            }
            const debtSimBtnHide = document.getElementById('btnNwModalDebtSim');
            if (debtSimBtnHide) debtSimBtnHide.style.display = 'none';
            if (window.Sys04ClearTools && typeof Sys04ClearTools.updateDetailModalClearButton === 'function') {
                Sys04ClearTools.updateDetailModalClearButton();
            }

            renderDetailList();
            document.getElementById('detailModal').style.display = 'flex';
            if (!isClosed) setTimeout(() => document.getElementById('inputItem').focus(), 60);
        }

        function getCurrentActiveCatIdx() {
            if (!currentActiveKey || typeof currentActiveKey !== 'string') return -1;
            const m = currentActiveKey.match(/_Cat(\d+)$/);
            return m ? parseInt(m[1], 10) : -1;
        }

        function updateSys09LinkedRepayBtnState() {
            const currentActiveCatIdx = getCurrentActiveCatIdx();
            const isClosedNow = isMonthClosed(currentActiveYear, currentActiveMonth);
            const btn = document.getElementById('btnSys09LinkedRepay');
            if (btn) {
                if (currentActiveCatIdx !== 13) {
                    btn.style.display = 'none';
                    btn.disabled = false;
                } else {
                    btn.style.display = 'inline-flex';
                    btn.disabled = !!isClosedNow;
                    btn.title = isClosedNow
                        ? '本月已結帳，解除結帳後方可入帳'
                        : '新增質押還本並即時回寫 SYS_09 單筆實際還款';
                }
            }
            const intBtn = document.getElementById('btnSys09LinkedInterest');
            if (intBtn) {
                if (currentActiveCatIdx !== 11) {
                    intBtn.style.display = 'none';
                    intBtn.disabled = false;
                } else {
                    intBtn.style.display = 'inline-flex';
                    intBtn.disabled = !!isClosedNow;
                    intBtn.title = isClosedNow
                        ? '本月已結帳，解除結帳後方可入帳'
                        : '辦理提前展延結息（自動順延 180 天）或期中預繳利息（自動扣抵到期尾款）並雙向同步 SYS_09';
                }
            }
            const inpItem = document.getElementById('inputItem');
            if (inpItem) {
                if (currentActiveCatIdx === 13) {
                    inpItem.placeholder = '純流水帳手記（不連動 SYS_09；加碼還本請點上方「＋ 連動 SYS_09 還本入帳」）';
                } else if (currentActiveCatIdx === 11) {
                    inpItem.placeholder = '純流水帳手記（不連動 SYS_09；提前展延／預繳息請點上方綠色連動鈕）';
                } else {
                    inpItem.placeholder = '項目說明 (按 Enter 快速儲存)';
                }
            }
        }

        /* 7. 點擊一般流水帳儲存格開啟 Modal */
        function openModal(y, m, key, title) {
            if (isViewingConsolidatedFlow()) {
                showToast('📊 目前為「多帳本彙整檢視（唯讀）」，請點擊上方帳本頁籤或關閉彙整檢視後再編輯明細！', 'info', 2800);
                return;
            }
            const isClosedNow = isMonthClosed(y, m);
            returnToSearchAfterEdit = false;
            currentActiveYear = y; currentActiveMonth = m; currentActiveKey = key; editingIndex = null;
            const startYear = parseInt(document.getElementById('startYear').value) || 2026;
            const curYear = startYear + (y - 1);
            const cleanTitle = title.replace(/<br\s*[\/]?>/gi, ' ');

            const defaultYm = cellCoordToBillingYm(y, m);
            populateBillingMonthOptions(defaultYm);

            const formPanelEl = document.getElementById('detailFormPanel');
            const closedBannerEl = document.getElementById('modalClosedBanner');
            if (formPanelEl) formPanelEl.style.display = isClosedNow ? 'none' : 'flex';
            if (closedBannerEl) closedBannerEl.style.display = isClosedNow ? 'flex' : 'none';
            updateWithholdBannerState();

            const targetLedgerSel = document.getElementById('inputDetailTargetLedger');
            if (targetLedgerSel) targetLedgerSel.style.display = 'none';
            const calFilterBar = document.getElementById('calDayFilterBar');
            if (calFilterBar) calFilterBar.style.display = 'none';
            const calPagerBar = document.getElementById('calDayPagerBar');
            if (calPagerBar) calPagerBar.style.display = 'none';
            const sysCatSelect = document.getElementById('inputSystemCat');
            sysCatSelect.style.display = 'none';

            const matchCat = key.match(/_Cat(\d+)$/);
            const instEl = document.getElementById('inputInstallments');
            if (instEl) instEl.value = 1;
            if (matchCat) {
                syncPaymentDefaultForSysCat(matchCat[1]);
            } else {
                const pmGroup = document.getElementById('detailPaymentGroup');
                const pmSel = document.getElementById('inputPaymentMethod');
                const cardBtn = document.getElementById('btnManageCardDetail');
                if (pmGroup) pmGroup.style.display = 'none';
                if (pmSel) { pmSel.style.display = 'none'; pmSel.value = 'cash'; }
                if (cardBtn) cardBtn.style.display = 'none';
            }
            syncDetailInstallmentVisibility();

            document.getElementById('modalTitle').innerText = isClosedNow
                ? `🔒 ${curYear}年 ${MONTHS[m]} - 【${cleanTitle}】明細檢視（已結帳）`
                : `${curYear}年 ${MONTHS[m]} - 【${cleanTitle}】明細管理`;
            document.getElementById('inputDate').value = `${String(curYear).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-01`;
            
            ensureBuiltinDividendCategory();
            updateCategorySelectOptions();
            const catSelect = document.getElementById('inputCategory');
            if (catSelect) { catSelect.disabled = false; catSelect.title = ''; }
            if (cleanTitle.includes("薪資")) catSelect.value = "薪資主動收入";
            else if (cleanTitle.includes("月費")) catSelect.value = "居住水電";
            else if (cleanTitle.includes("保險")) catSelect.value = "保險稅捐";
            else if (cleanTitle.includes("質押利息還款") || key.endsWith("_Cat11")) catSelect.value = "質押利息還款";
            else if (cleanTitle.includes("質押本金還款") || key.endsWith("_Cat13")) catSelect.value = "質押本金還款";
            else if (cleanTitle.includes("借貸") || cleanTitle.includes("負債") || cleanTitle.includes("還款")) catSelect.value = "借貸還款";
            else if (cleanTitle.includes("股利")) catSelect.value = "股利收入";
            else if (cleanTitle.includes("投資股票基金") || key.endsWith("_Cat14")) catSelect.value = "買股票基金";
            else if (cleanTitle.includes("股票") || cleanTitle.includes("投資")) catSelect.value = "投資理財";
            else if (cleanTitle.includes("利息")) catSelect.value = "股利投資收益";
            else if (cleanTitle.includes("信用卡")) catSelect.value = "餐飲飲食";
            else catSelect.value = customCategoryList[0] || "其他綜合";

            document.getElementById('inputItem').value = '';
            document.getElementById('inputAmount').value = '';
            document.getElementById('saveBtn').innerText = '新增';
            document.getElementById('saveBtn').className = 'btn';
            document.getElementById('cancelEditBtn').style.display = 'none';
            document.getElementById('repeatYearBtn').style.display = isClosedNow ? 'none' : 'inline-block';

            updatePasteButtonState();
            updateSys09LinkedRepayBtnState();
            if (window.Sys04DcaPlans && typeof Sys04DcaPlans.updateDetailModalToolbarButton === 'function') {
                Sys04DcaPlans.updateDetailModalToolbarButton(currentActiveKey);
            }
            if (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.refreshDetailModalControls === 'function') {
                Sys04NetWorthSync.refreshDetailModalControls(y, m, key);
            }
            const debtSimBtn = document.getElementById('btnNwModalDebtSim');
            if (debtSimBtn) {
                const isDebtField = (typeof key === 'string') && (key.endsWith('_AssetPledge') || key.endsWith('_AssetLoan'));
                debtSimBtn.style.display = isDebtField ? 'inline-flex' : 'none';
            }
            if (window.Sys04TaxSync && typeof Sys04TaxSync.refreshDetailModalControls === 'function') {
                Sys04TaxSync.refreshDetailModalControls(y, m, key);
            }
            if (window.Sys04DivSync && typeof Sys04DivSync.refreshDetailModalControls === 'function') {
                Sys04DivSync.refreshDetailModalControls(y, m, key);
            }
            if (window.Sys04ClearTools && typeof Sys04ClearTools.updateDetailModalClearButton === 'function') {
                Sys04ClearTools.updateDetailModalClearButton();
            }

            renderDetailList();
            document.getElementById('detailModal').style.display = 'flex';
            if (!isClosedNow) setTimeout(() => document.getElementById('inputItem').focus(), 60);
        }

        function renderDetailList() {
            const listDiv = document.getElementById('detailList');
            listDiv.innerHTML = '';
            let total = 0;

            if (currentActiveKey && currentActiveKey.startsWith('CAL_DAY_')) {
                syncActiveLedgerToStore();
                const targetDate = currentActiveKey.replace('CAL_DAY_', '');
                const baseStartYear = parseInt(document.getElementById('startYear').value) || 2026;
                const scopeLedgerIds = getEffectiveReportLedgerIds();
                let allDayEntries = [];

                scopeLedgerIds.forEach(lid => {
                    const bucket = getLedgerBucket(lid);
                    const bDetails = bucket.detailsData || {};
                    Object.keys(bDetails).forEach(cKey => {
                        const m = cKey.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
                        if (!m) return;
                        const ty = parseInt(m[1], 10);
                        const tm = parseInt(m[2], 10);
                        const catIdx = parseInt(m[3], 10);
                        const cObj = CATEGORIES[catIdx];
                        if (!cObj) return;
                        if (catIdx === 9 && isAutoWithholdActiveForBucket(bucket, baseStartYear, ty, tm)) return;
                        const cName = getAccountItemDisplayName(catIdx);
                        const defaultYm = cellCoordToBillingYm(ty, tm);
                        const list = bDetails[cKey] || [];
                        list.forEach((item, idx) => {
                            if ((item.date || '').slice(0, 10) === targetDate) {
                                const bYm = item.billingMonth || defaultYm;
                                allDayEntries.push({
                                    ledgerId: lid,
                                    sourceKey: cKey, originalIdx: idx, catIdx, catName: cName,
                                    isExpense: cObj.isExpense, billingMonth: bYm,
                                    isCrossBilling: bYm !== targetDate.slice(0, 7), item
                                });
                            }
                        });
                    });
                });

                const filterBar = document.getElementById('calDayFilterBar');
                const pagerBar = document.getElementById('calDayPagerBar');

                if (calDayModalLedgerFilter !== 'ALL' && !scopeLedgerIds.includes(calDayModalLedgerFilter)) {
                    calDayModalLedgerFilter = 'ALL';
                }

                if (filterBar) {
                    if (shouldShowLedgerBadges() && scopeLedgerIds.length > 1 && allDayEntries.length > 0) {
                        const countsByLid = {};
                        allDayEntries.forEach(e => { countsByLid[e.ledgerId] = (countsByLid[e.ledgerId] || 0) + 1; });
                        const pillsHtml = `<button type="button" class="detail-filter-pill ${calDayModalLedgerFilter === 'ALL' ? 'active' : ''}" onclick="setCalDayModalLedgerFilter('ALL')">全部帳本 (${allDayEntries.length})</button>` +
                            scopeLedgerIds.map(lid => {
                                const lObj = getLedgerMeta(lid);
                                const cnt = countsByLid[lid] || 0;
                                return `<button type="button" class="detail-filter-pill ${calDayModalLedgerFilter === lid ? 'active' : ''}" onclick="setCalDayModalLedgerFilter('${escapeJsAttr(lid)}')">${escapeHtml(lObj ? (lObj.icon || '📒') + ' ' + lObj.name : lid)} (${cnt})</button>`;
                            }).join('');
                        filterBar.innerHTML = `<div class="detail-filter-pills">${pillsHtml}</div><span style="font-size:11.5px; color:var(--sage-muted);">跨帳本同步管理</span>`;
                        filterBar.style.display = 'flex';
                    } else {
                        filterBar.style.display = 'none';
                    }
                }

                const filteredEntries = calDayModalLedgerFilter === 'ALL'
                    ? allDayEntries
                    : allDayEntries.filter(e => e.ledgerId === calDayModalLedgerFilter);

                filteredEntries.forEach(entry => {
                    const amt = Math.round(Number(entry.item.amount) || 0);
                    total += entry.isExpense ? -Math.abs(amt) : amt;
                });

                const totalCount = filteredEntries.length;
                const totalPages = Math.max(1, Math.ceil(totalCount / CAL_DAY_PAGE_SIZE));
                if (calDayModalPage > totalPages) calDayModalPage = totalPages;
                const startIdx = (calDayModalPage - 1) * CAL_DAY_PAGE_SIZE;
                const pageEntries = filteredEntries.slice(startIdx, startIdx + CAL_DAY_PAGE_SIZE);

                if (pagerBar) {
                    if (totalCount > CAL_DAY_PAGE_SIZE) {
                        pagerBar.innerHTML = `
                            <span>顯示第 <strong>${startIdx + 1}–${Math.min(startIdx + CAL_DAY_PAGE_SIZE, totalCount)}</strong> 筆 / 共 <strong>${totalCount}</strong> 筆（每頁 ${CAL_DAY_PAGE_SIZE} 筆）</span>
                            <div class="detail-pager-btns">
                                <button type="button" class="detail-pager-btn" ${calDayModalPage <= 1 ? 'disabled' : ''} onclick="setCalDayModalPage(1)">«</button>
                                <button type="button" class="detail-pager-btn" ${calDayModalPage <= 1 ? 'disabled' : ''} onclick="setCalDayModalPage(${calDayModalPage - 1})">‹ 上頁</button>
                                <span style="padding:0 6px; font-weight:700;">${calDayModalPage} / ${totalPages}</span>
                                <button type="button" class="detail-pager-btn" ${calDayModalPage >= totalPages ? 'disabled' : ''} onclick="setCalDayModalPage(${calDayModalPage + 1})">下頁 ›</button>
                                <button type="button" class="detail-pager-btn" ${calDayModalPage >= totalPages ? 'disabled' : ''} onclick="setCalDayModalPage(${totalPages})">»</button>
                            </div>
                        `;
                        pagerBar.style.display = 'flex';
                    } else {
                        pagerBar.style.display = 'none';
                    }
                }

                if (pageEntries.length === 0) {
                    listDiv.innerHTML = '<div style="padding:14px; color:var(--sage-muted); text-align:center;">今日尚無明細紀錄，請於上方填寫並按 Enter 或點擊新增</div>';
                } else {
                    const showBadge = shouldShowLedgerBadges();
                    pageEntries.forEach(entry => {
                        const amt = Math.round(Number(entry.item.amount) || 0);
                        const lBadge = showBadge ? renderLedgerMiniBadge(entry.ledgerId, false) : '';
                        const catBadge = entry.item.category ? `<span style="background:var(--amber-bg); color:var(--amber-accent); padding:1px 5px; border-radius:3px; font-size:11px; font-weight:600; margin-right:4px;">${escapeHtml(entry.item.category)}</span>` : '';
                        const sysBadge = `<span style="background:#eef3ef; color:var(--sage-primary); padding:1px 5px; border-radius:3px; font-size:11px; font-weight:700; margin-right:4px;">[${escapeHtml(entry.catName)}]</span>`;
                        const payInfo = resolvePaymentInfo(entry.item, entry.catIdx);
                        const payBadge = supportsPaymentMethod(CATEGORIES[entry.catIdx]) ? renderPaymentBadgeHtml(payInfo) : '';
                        const billingBadge = entry.isCrossBilling ? `<span class="cal-billing-badge" title="實際入帳/扣款帳期">💳 ${escapeHtml(entry.billingMonth.replace('-', '/'))}帳</span>` : '';
                        const signChar = entry.isExpense ? '-$' : '+$';
                        const colorCls = entry.isExpense ? 'expense-text' : 'profit-text';
                        const bucket = getLedgerBucket(entry.ledgerId);
                        const srcMatch = entry.sourceKey ? entry.sourceKey.match(/^Y(\d+)_M(\d+)_/) : null;
                        const isEntryClosed = isMonthClosedForBucket(bucket, currentActiveYear, currentActiveMonth) ||
                            (srcMatch && isMonthClosedForBucket(bucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10)));
                        const lidArg = escapeJsAttr(entry.ledgerId);
                        const s09Badges = renderSys09SyncBadgesHtml(entry.item);
                        const s09Btns = isEntryClosed ? '' : renderSys09SyncActionButtonsHtml(entry.item, entry.sourceKey, entry.originalIdx, entry.ledgerId);

                        listDiv.innerHTML += `
                            <div class="detail-item">
                                <div>
                                    <span style="color:var(--sage-muted); font-size:12px;" class="mono">${escapeHtml(entry.item.date || '')}</span>
                                    ${lBadge}${sysBadge}${payBadge}${catBadge}
                                    <strong>${escapeHtml(entry.item.item || '')}</strong>${billingBadge}${s09Badges}${renderSys08SyncBadgesHtml(entry.item)}
                                </div>
                                <div class="detail-actions">
                                    <span class="mono ${colorCls}" style="font-weight:bold; margin-right:6px;">${signChar}${Math.abs(amt).toLocaleString()}</span>
                                    ${s09Btns}${isEntryClosed ? '' : renderSys08SyncActionButtonsHtml(entry.item, entry.sourceKey, entry.originalIdx, entry.ledgerId)}
                                    ${isEntryClosed ? '' : `<button class="btn-icon" onclick="startEditDayItem('${entry.sourceKey}', ${entry.originalIdx}, '${lidArg}')" title="編輯">✏️</button>`}
                                    ${isEntryClosed ? '' : `<button class="btn-icon" onclick="deleteDayItem('${entry.sourceKey}', ${entry.originalIdx}, '${lidArg}')" title="刪除">❌</button>`}
                                    <button class="btn-icon" onclick="copySingleDayItem('${entry.sourceKey}', ${entry.originalIdx}, '${lidArg}')" title="複製此筆明細">📋</button>
                                </div>
                            </div>
                        `;
                    });
                }
                document.getElementById('modalTotal').innerText = (total >= 0 ? '+$' : '-$') + Math.abs(total).toLocaleString();
                return;
            }

            // 若目前開啟的是「自動預扣模式」下的預扣支出儲存格，顯示自動公式試算卡片
            if (currentActiveKey && currentActiveKey.endsWith('_Cat9') && isAutoWithholdActiveForMonth(currentActiveYear, currentActiveMonth)) {
                const yObj = calculatedYearsData[currentActiveYear - 1];
                const mRow = yObj && yObj.monthRows ? yObj.monthRows[currentActiveMonth] : null;
                const autoVal = mRow ? (mRow.catVals[9] || 0) : 0;
                const limVal = mRow ? (mRow.monthBudgetLimit || 0) : 0;
                const otherExp = mRow ? (mRow.otherDailyExpenseSum || 0) : 0;
                const oldManualList = detailsData[currentActiveKey] || [];
                listDiv.innerHTML = `
                    <div style="padding:14px; background:#f4f7f2; border-radius:4px; line-height:1.6;">
                        <div style="font-weight:700; color:var(--sage-primary); margin-bottom:4px;">🤖 自動預扣支出試算結果：-$${autoVal.toLocaleString()}</div>
                        <div style="font-size:12px; color:var(--sage-muted);">
                            計算明細：支出上限 $${limVal.toLocaleString()} − 其餘日常/固定支出 $${otherExp.toLocaleString()} = $${autoVal.toLocaleString()}
                        </div>
                        ${oldManualList.length > 0 ? `<div style="font-size:11.5px; color:#b8334a; margin-top:6px;">⚠️ 偵測到此格尚有 ${oldManualList.length} 筆舊手動預扣明細（目前自動預扣開啟時已忽略不重複扣款）。</div>` : ''}
                    </div>
                `;
                document.getElementById('modalTotal').innerText = autoVal.toLocaleString();
                if (window.Sys04ClearTools && typeof Sys04ClearTools.updateDetailModalClearButton === 'function') {
                    Sys04ClearTools.updateDetailModalClearButton();
                }
                return;
            }

            const defaultCellYm = cellCoordToBillingYm(currentActiveYear, currentActiveMonth);
            const matchCat = currentActiveKey ? currentActiveKey.match(/_Cat(\d+)$/) : null;
            const curCatIdx = matchCat ? parseInt(matchCat[1], 10) : -1;
            const isExpCat = curCatIdx >= 0 && supportsPaymentMethod(CATEGORIES[curCatIdx]);

            const list = detailsData[currentActiveKey] || [];
            const isCellClosedNowAll = isMonthClosed(currentActiveYear, currentActiveMonth);
            if (curCatIdx === 16 && !isCellClosedNowAll && list.length > 0) {
                const pendingCount = list.filter(it => hasSys08PendingActual(it)).length;
                if (pendingCount >= 2) {
                    const keyArgAll = escapeJsAttr(currentActiveKey);
                    const lidArgAll = escapeJsAttr(activeLedgerId);
                    listDiv.innerHTML += `
                        <div class="sys08-batch-actual-bar" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:9px 12px;margin-bottom:8px;border-radius:7px;background:#fff7ed;border:1.5px solid #fb923c;color:#9a3412;font-size:12px;">
                            <span style="font-weight:700;">🔔 本月共有 <strong>${pendingCount}</strong> 筆 ETF 配息已有 SYS_08 實際入帳紀錄待切換</span>
                            <button type="button" class="btn-icon" style="padding:4px 10px;border-radius:6px;border:none;background:#c2410c;color:#fff;font-size:11.5px;font-weight:700;cursor:pointer;" onclick="switchAllSys08PendingInCell('${keyArgAll}', '${lidArgAll}')">✓ 一鍵將本月 ${pendingCount} 筆配息全部切換為實績</button>
                        </div>
                    `;
                }
            }
            if (list.length === 0) {
                listDiv.innerHTML = '<div style="padding:14px; color:var(--sage-muted); text-align:center;">尚無明細紀錄，請於上方填寫並按 Enter 或點擊新增</div>';
            } else {
                list.forEach((item, index) => {
                    const amt = Math.round(Number(item.amount) || 0);
                    total += amt;
                    const itemDateYm = (item.date || '').slice(0, 7);
                    const bYm = item.billingMonth || defaultCellYm;
                    const isCrossDate = (itemDateYm && itemDateYm !== bYm);
                    const payInfo = resolvePaymentInfo(item, curCatIdx);
                    const payBadge = isExpCat ? renderPaymentBadgeHtml(payInfo) : '';
                    const catBadge = item.category ? `<span style="background:var(--amber-bg); color:var(--amber-accent); padding:1px 6px; border-radius:3px; font-size:11px; font-weight:600; margin-right:4px;">${escapeHtml(item.category)}</span>` : '';
                    const crossBadge = isCrossDate ? `<span class="cal-billing-badge" title="跨月刷卡入帳明細">💳 ${escapeHtml(bYm.replace('-', '/'))}帳</span>` : '';
                    const isCellClosedNow = isCellClosedNowAll;
                    const s09Badges = renderSys09SyncBadgesHtml(item);
                    const s08Badges = renderSys08SyncBadgesHtml(item);
                    const s05Badges = (window.Sys04TaxSync && typeof Sys04TaxSync.renderDetailBadgesHtml === 'function') ? Sys04TaxSync.renderDetailBadgesHtml(item) : '';
                    const dcaBadges = (window.Sys04DcaPlans && typeof Sys04DcaPlans.renderDetailBadgesHtml === 'function')
                        ? Sys04DcaPlans.renderDetailBadgesHtml(item) : '';
                    const s09Btns = isCellClosedNow ? '' : renderSys09SyncActionButtonsHtml(item, currentActiveKey, index, activeLedgerId);
                    const s08Btns = isCellClosedNow ? '' : renderSys08SyncActionButtonsHtml(item, currentActiveKey, index, activeLedgerId);
                    const s05Btns = (isCellClosedNow || !window.Sys04TaxSync || typeof Sys04TaxSync.renderDetailActionButtonHtml !== 'function') ? '' : Sys04TaxSync.renderDetailActionButtonHtml(item, currentActiveKey, index);
                    const dcaBtns = (isCellClosedNow || !window.Sys04DcaPlans || typeof Sys04DcaPlans.renderDetailActionButtonHtml !== 'function')
                        ? '' : Sys04DcaPlans.renderDetailActionButtonHtml(item, currentActiveKey, index);
                    const s08AlertRow = isCellClosedNow ? '' : renderSys08PendingAlertRowHtml(item, currentActiveKey, index, activeLedgerId);
                    listDiv.innerHTML += `
                        <div class="detail-item" style="${s08AlertRow ? 'flex-wrap:wrap;' : ''}">
                            <div>
                                <span style="color:var(--sage-muted); font-size:12px;" class="mono">${escapeHtml(item.date || '')}</span>
                                ${payBadge}${catBadge}
                                <strong>${escapeHtml(item.item || '')}</strong>${crossBadge}${s09Badges}${s08Badges}${dcaBadges}${s05Badges}
                            </div>
                            <div class="detail-actions">
                                <span class="mono" style="font-weight:bold; margin-right:6px;">${amt < 0 ? '-$' : '$'}${Math.abs(amt).toLocaleString()}</span>
                                ${s09Btns}${s08Btns}${dcaBtns}${s05Btns}
                                ${isCellClosedNow ? '' : `<button class="btn-icon" onclick="startEdit(${index})" title="編輯">✏️</button>`}
                                ${isCellClosedNow ? '' : `<button class="btn-icon" onclick="deleteDetail(${index})" title="刪除">❌</button>`}
                                <button class="btn-icon" onclick="copySingleDetail(${index})" title="複製此筆明細">📋</button>
                            </div>
                            ${s08AlertRow}
                        </div>
                    `;
                });
            }
            document.getElementById('modalTotal').innerText = (total < 0 ? '-' : '') + Math.abs(total).toLocaleString();
            if (window.Sys04ClearTools && typeof Sys04ClearTools.updateDetailModalClearButton === 'function') {
                Sys04ClearTools.updateDetailModalClearButton();
            }
        }

        function startEditDayItem(sourceKey, originalIdx, ledgerId) {
            syncActiveLedgerToStore();
            const lid = ledgerId || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const srcMatch = sourceKey ? sourceKey.match(/^Y(\d+)_M(\d+)_/) : null;
            if (isMonthClosedForBucket(bucket, currentActiveYear, currentActiveMonth) || (srcMatch && isMonthClosedForBucket(bucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10)))) {
                showToast("🔒 該明細所屬帳本的月份已「結帳」鎖定，無法編輯！", 'error');
                return;
            }
            const bDetails = bucket.detailsData || {};
            const item = bDetails[sourceKey] && bDetails[sourceKey][originalIdx];
            if (!item) return;
            editingIndex = { sourceKey, originalIdx, ledgerId: lid };
            populateDetailTargetLedgerSelect(lid);

            const matchCat = sourceKey.match(/_Cat(\d+)$/);
            const sysCatSelect = document.getElementById('inputSystemCat');
            const cIdx = matchCat ? parseInt(matchCat[1], 10) : 6;
            if (matchCat) sysCatSelect.value = matchCat[1];
            syncPaymentDefaultForSysCat(String(cIdx));
            const pmSel = document.getElementById('inputPaymentMethod');
            if (pmSel && pmSel.style.display !== 'none') {
                pmSel.value = getPaymentSelectValueForItem(item, cIdx);
            }
            syncDetailInstallmentVisibility();

            const matchYm = sourceKey.match(/^Y(\d+)_M(\d+)_/);
            const fallbackYm = matchYm ? cellCoordToBillingYm(parseInt(matchYm[1], 10), parseInt(matchYm[2], 10)) : cellCoordToBillingYm(currentActiveYear, currentActiveMonth);
            populateBillingMonthOptions(item.billingMonth || fallbackYm);

            document.getElementById('inputDate').value = item.date || '';
            updateCategorySelectOptions();
            const editCatEl = document.getElementById('inputCategory');
            if (editCatEl) {
                editCatEl.disabled = false;
                editCatEl.title = '';
                const isLockedTaxIncome = (item.source === 'SYS_05_TAX' || item.taxActualLocked) && (item.taxType === 'refund' || cIdx === 1);
                const isLockedSys08Div = !!(item.sourceRef && String(item.sourceRef).startsWith('SYS_08:'));
                if (isLockedTaxIncome) {
                    ensureBuiltinDividendCategory();
                    updateCategorySelectOptions();
                    editCatEl.value = '綜所稅收入';
                    editCatEl.disabled = true;
                    editCatEl.title = '🔒 綜所稅收入分類已鎖定（不可更改）';
                } else if (isLockedSys08Div) {
                    ensureBuiltinDividendCategory();
                    updateCategorySelectOptions();
                    editCatEl.value = '股利收入';
                    editCatEl.disabled = true;
                    editCatEl.title = '🔒 SYS_08 連動股利分類已鎖定為「股利收入」（不可更改）';
                } else if (item.category && customCategoryList.includes(item.category)) {
                    editCatEl.value = item.category;
                }
            }
            document.getElementById('inputItem').value = item.item || '';
            document.getElementById('inputAmount').value = item.amount || 0;
            document.getElementById('saveBtn').innerText = '更新修改';
            document.getElementById('saveBtn').className = 'btn btn-edit';
            document.getElementById('cancelEditBtn').style.display = 'inline-block';
            document.getElementById('inputItem').focus();
        }

        function deleteDayItem(sourceKey, originalIdx, ledgerId) {
            syncActiveLedgerToStore();
            const lid = ledgerId || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const srcMatch = sourceKey ? sourceKey.match(/^Y(\d+)_M(\d+)_/) : null;
            if (srcMatch && isMonthClosedForBucket(bucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10))) {
                showToast("🔒 該明細所屬帳本的月份已「結帳」鎖定，無法刪除！", 'error');
                return;
            }
            const bDetails = bucket.detailsData || {};
            if (!bDetails[sourceKey] || !bDetails[sourceKey][originalIdx]) return;
            const deletedItem = bDetails[sourceKey][originalIdx];
            const s09RepayInfo = /_Cat13$/.test(String(sourceKey || '')) ? parseSys09RepayRef(deletedItem && deletedItem.sourceRef) : null;
            const s09IntInfo = (/_Cat11$/.test(String(sourceKey || '')) && deletedItem && deletedItem.syncStatus === 'actual')
                ? parseSys09InterestRef(deletedItem.sourceRef)
                : null;
            pushHistory();
            bDetails[sourceKey].splice(originalIdx, 1);
            if (bDetails[sourceKey].length === 0) delete bDetails[sourceKey];
            if (lid === activeLedgerId) detailsData = bDetails;
            if (s09RepayInfo) {
                syncSys09RepayEditOrDeleteFromSys04({
                    action: 'delete',
                    loanId: s09RepayInfo.loanId,
                    repayId: s09RepayInfo.repayId,
                    ledgerId: lid
                });
                return;
            }
            if (s09IntInfo) {
                syncSys09InterestEditOrDeleteFromSys04({
                    action: 'delete',
                    loanId: s09IntInfo.loanId,
                    cycleNum: s09IntInfo.cycleNum,
                    ledgerId: lid
                });
                return;
            }
            renderDetailList();
            calculateAndRender();
            saveToLocalStorage(true);
            if (window.Sys04RetroSfx) window.Sys04RetroSfx.play('error');
            showToast('已刪除明細', 'info', 1600);
        }

        function startEdit(index) {
            const item = detailsData[currentActiveKey][index];
            editingIndex = index;
            const defaultCellYm = cellCoordToBillingYm(currentActiveYear, currentActiveMonth);
            populateBillingMonthOptions(item.billingMonth || defaultCellYm);

            const matchCat = currentActiveKey ? currentActiveKey.match(/_Cat(\d+)$/) : null;
            const cIdx = matchCat ? parseInt(matchCat[1], 10) : -1;
            const pmSel = document.getElementById('inputPaymentMethod');
            if (pmSel && pmSel.style.display !== 'none' && cIdx >= 0) {
                pmSel.value = getPaymentSelectValueForItem(item, cIdx);
            }
            syncDetailInstallmentVisibility();

            document.getElementById('inputDate').value = item.date || '';
            updateCategorySelectOptions();
            if (item.category && customCategoryList.includes(item.category)) {
                document.getElementById('inputCategory').value = item.category;
            }
            document.getElementById('inputItem').value = item.item || '';
            document.getElementById('inputAmount').value = item.amount || 0;
            document.getElementById('saveBtn').innerText = '更新';
            document.getElementById('saveBtn').className = 'btn btn-edit';
            document.getElementById('cancelEditBtn').style.display = 'inline-block';
            document.getElementById('inputItem').focus();
        }

        function cancelEdit() {
            editingIndex = null;
            const _catEl = document.getElementById('inputCategory');
            if (_catEl) { _catEl.disabled = false; _catEl.title = ''; }
            document.getElementById('inputItem').value = '';
            document.getElementById('inputAmount').value = '';
            const defaultYm = cellCoordToBillingYm(currentActiveYear, currentActiveMonth);
            populateBillingMonthOptions(defaultYm);
            document.getElementById('saveBtn').innerText = (currentActiveKey && currentActiveKey.startsWith('CAL_DAY_')) ? '新增當日項目' : '新增';
            document.getElementById('saveBtn').className = 'btn';
            document.getElementById('cancelEditBtn').style.display = 'none';
            const instEl = document.getElementById('inputInstallments');
            if (instEl) instEl.value = 1;
            syncDetailInstallmentVisibility();
        }

        function saveDetail() {
            const date = document.getElementById('inputDate').value;
            const billingMonth = document.getElementById('inputBillingMonth').value || cellCoordToBillingYm(currentActiveYear, currentActiveMonth);
            let category = document.getElementById('inputCategory').value;
            if (typeof editingIndex === 'number' && detailsData[currentActiveKey] && detailsData[currentActiveKey][editingIndex]) {
                const _edItem = detailsData[currentActiveKey][editingIndex];
                if ((_edItem.source === 'SYS_05_TAX' || _edItem.taxActualLocked) && (_edItem.taxType === 'refund' || String(currentActiveKey || '').endsWith('_Cat1'))) {
                    category = '綜所稅收入';
                } else if (_edItem.sourceRef && String(_edItem.sourceRef).startsWith('SYS_08:')) {
                    category = '股利收入';
                }
            }
            const item = document.getElementById('inputItem').value.trim();
            const amount = Math.round(parseFloat(document.getElementById('inputAmount').value));
            if (!item || isNaN(amount)) {
                if (window.Sys04RetroSfx) window.Sys04RetroSfx.play('error');
                showToast("請填寫完整項目說明與有效金額！", 'error');
                return;
            }

            const isCalDayMode = !!(currentActiveKey && currentActiveKey.startsWith('CAL_DAY_'));
            const targetLedgerSel = document.getElementById('inputDetailTargetLedger');
            const calTargetLid = (isCalDayMode && targetLedgerSel && targetLedgerSel.style.display !== 'none' && targetLedgerSel.value)
                ? targetLedgerSel.value
                : activeLedgerId;
            const targetBucketForCheck = isCalDayMode ? getLedgerBucket(calTargetLid) : null;

            const targetCoord = billingYmToCellCoord(billingMonth) || { yIdx: currentActiveYear, mIdx: currentActiveMonth };
            const isTargetClosed = isCalDayMode
                ? isMonthClosedForBucket(targetBucketForCheck, targetCoord.yIdx, targetCoord.mIdx)
                : isMonthClosed(targetCoord.yIdx, targetCoord.mIdx);
            if (isTargetClosed) {
                showToast(`🔒 目標帳期（第 ${targetCoord.yIdx} 年度 ${MONTHS[targetCoord.mIdx]}）已「結帳」鎖定！`, 'error');
                return;
            }
            if (editingIndex !== null && typeof editingIndex === 'object' && editingIndex.sourceKey) {
                const srcBucket = getLedgerBucket(editingIndex.ledgerId || activeLedgerId);
                const srcMatch = editingIndex.sourceKey.match(/^Y(\d+)_M(\d+)_/);
                if (srcMatch && isMonthClosedForBucket(srcBucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10))) {
                    showToast("🔒 原始明細所屬帳本的月份已「結帳」鎖定，無法修改！", 'error');
                    return;
                }
            } else if (!isCalDayMode && isMonthClosed(currentActiveYear, currentActiveMonth)) {
                showToast(`🔒 第 ${currentActiveYear} 年度 ${MONTHS[currentActiveMonth]} 已「結帳」鎖定，無法修改！`, 'error');
                return;
            }

            const pmSel = document.getElementById('inputPaymentMethod');
            const payObj = (pmSel && pmSel.style.display !== 'none') ? parsePaymentSelectValue(pmSel.value) : null;
            const recordObj = { date, billingMonth, category, item, amount };
            if (payObj && payObj.paymentMethod) {
                recordObj.paymentMethod = payObj.paymentMethod;
                if (payObj.cardId) recordObj.cardId = payObj.cardId;
                if (payObj.cardName) recordObj.cardName = payObj.cardName;
                if (payObj.bankId) recordObj.bankId = payObj.bankId;
                if (payObj.bankName) recordObj.bankName = payObj.bankName;
            }
            const instEl = document.getElementById('inputInstallments');
            const instWrap = document.getElementById('detailInstallmentWrap');
            const activeCatForInst = getActiveDetailCategoryObj();
            const installments = (activeCatForInst && activeCatForInst.isExpense && editingIndex === null && instEl && instWrap && instWrap.style.display !== 'none' && isDetailPaymentCreditSelected())
                ? Math.min(36, Math.max(1, parseInt(instEl.value, 10) || 1))
                : 1;

            pushHistory();

            if (currentActiveKey && currentActiveKey.startsWith('CAL_DAY_')) {
                syncActiveLedgerToStore();
                const catIdx = document.getElementById('inputSystemCat').value;
                const targetSysKey = `Y${targetCoord.yIdx}_M${targetCoord.mIdx}_Cat${catIdx}`;
                const dstBucket = getLedgerBucket(calTargetLid);
                if (!dstBucket.detailsData) dstBucket.detailsData = {};
                const dstDetails = dstBucket.detailsData;

                if (editingIndex !== null && typeof editingIndex === 'object') {
                    const { sourceKey, originalIdx } = editingIndex;
                    const srcLid = editingIndex.ledgerId || activeLedgerId;
                    const srcBucket = getLedgerBucket(srcLid);
                    const srcDetails = srcBucket.detailsData || {};
                    const origItem = (srcDetails[sourceKey] && srcDetails[sourceKey][originalIdx]) ? srcDetails[sourceKey][originalIdx] : null;
                    const s09RepayInfo = /_Cat13$/.test(String(sourceKey || '')) ? parseSys09RepayRef(origItem && origItem.sourceRef) : null;
                    if (s09RepayInfo) {
                        editingIndex = null;
                        cancelEdit();
                        syncSys09RepayEditOrDeleteFromSys04({
                            action: 'edit',
                            loanId: s09RepayInfo.loanId,
                            repayId: s09RepayInfo.repayId,
                            date,
                            amount,
                            itemText: item,
                            ledgerId: srcLid
                        });
                        return;
                    }
                    const s09IntInfo = (/_Cat11$/.test(String(sourceKey || '')) && origItem && origItem.syncStatus === 'actual')
                        ? parseSys09InterestRef(origItem.sourceRef)
                        : null;
                    if (s09IntInfo) {
                        editingIndex = null;
                        cancelEdit();
                        syncSys09InterestEditOrDeleteFromSys04({
                            action: 'edit',
                            loanId: s09IntInfo.loanId,
                            cycleNum: s09IntInfo.cycleNum,
                            date,
                            amount,
                            ledgerId: srcLid
                        });
                        return;
                    }
                    const lockedByEdit = preserveSourceRefWithManualLock(recordObj, origItem);
                if (origItem && origItem.dcaPlanId) {
                    recordObj.dcaPlanId = origItem.dcaPlanId;
                    recordObj.dcaPeriodNo = origItem.dcaPeriodNo;
                    recordObj.dcaPlanName = origItem.dcaPlanName;
                    recordObj.dcaSymbol = origItem.dcaSymbol;
                    recordObj.dcaEndPeriodNo = origItem.dcaEndPeriodNo;
                    recordObj.isDcaActual = !!origItem.isDcaActual;
                    if (origItem.actualShares !== undefined) recordObj.actualShares = origItem.actualShares;
                    if (origItem.cumShares !== undefined) recordObj.cumShares = origItem.cumShares;
                }
                if (origItem && origItem.isDcaBonus) {
                    ['isDcaBonus', 'dcaPlanId', 'dcaPlanName', 'bonusSymbol', 'bonusShares', 'bonusQty', 'bonusUnit', 'bonusNote', 'bonusPaymentVal', 'bonusCreatedAt', 'cumShares'].forEach(f => {
                        if (origItem[f] !== undefined) recordObj[f] = origItem[f];
                    });
                    recordObj.category = '買股票基金';
                }
                const dcaRecalcOldPid = (origItem && origItem.dcaPlanId && (origItem.isDcaActual || origItem.isDcaBonus)) ? origItem.dcaPlanId : null;
                    if (srcLid === calTargetLid && sourceKey === targetSysKey) {
                        srcDetails[sourceKey][originalIdx] = recordObj;
                    } else {
                        if (srcDetails[sourceKey]) {
                            srcDetails[sourceKey].splice(originalIdx, 1);
                            if (srcDetails[sourceKey].length === 0) delete srcDetails[sourceKey];
                        }
                        if (!dstDetails[targetSysKey]) dstDetails[targetSysKey] = [];
                        dstDetails[targetSysKey].push(recordObj);
                    }
                    if (srcLid === activeLedgerId) detailsData = srcDetails;
                    if (calTargetLid === activeLedgerId) detailsData = dstDetails;
                    editingIndex = null;
                    showToast(lockedByEdit ? '已更新當日明細（已自動標記「手動鎖定」，避免外部模組同步覆寫）' : '已更新當日明細', 'success', lockedByEdit ? 2600 : 1600);
                } else if (installments > 1) {
                    const res = writeInstallmentRecords({
                        catSuffix: `Cat${catIdx}`,
                        date,
                        startBillingMonth: billingMonth,
                        category,
                        item,
                        amount,
                        payObj,
                        installments,
                        targetLedgerId: calTargetLid
                    });
                    if (calTargetLid === activeLedgerId) detailsData = dstBucket.detailsData;
                    showToast(`已分 ${res.writtenCount} 期寫入：${item}（總額 $${Math.abs(amount).toLocaleString()}）${res.skippedClosed.length > 0 ? '，略過已結帳：' + res.skippedClosed.join('、') : ''}`, 'success', 2800);
                } else {
                    if (!dstDetails[targetSysKey]) dstDetails[targetSysKey] = [];
                    dstDetails[targetSysKey].push(recordObj);
                    if (calTargetLid === activeLedgerId) detailsData = dstDetails;
                    const lObj = getLedgerMeta(calTargetLid);
                    const lPrefix = shouldShowLedgerBadges() && lObj ? `[${lObj.name}] ` : '';
                    showToast(`已新增：${lPrefix}${item} ($${Math.abs(amount).toLocaleString()})`, 'success', 1600);
                }

                if (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.markManualOverrideIfCurrentMonth === 'function') {
                    Sys04NetWorthSync.markManualOverrideIfCurrentMonth(targetKey);
                    if (typeof Sys04NetWorthSync.refreshDetailModalControls === 'function') {
                        Sys04NetWorthSync.refreshDetailModalControls(currentActiveYear, currentActiveMonth, currentActiveKey);
                    }
                }
                cancelEdit();
                renderDetailList();
                calculateAndRender();
                saveToLocalStorage(true);
                if (window.Sys04RetroSfx) window.Sys04RetroSfx.play(window.Sys04RetroSfx.isIncomeCatIdx(catIdx) ? 'rpg_levelup' : 'coin');
                document.getElementById('inputItem').focus();
                return;
            }

            const suffixMatch = currentActiveKey.match(/^Y\d+_M\d+_(.+)$/);
            const suffixStr = suffixMatch ? suffixMatch[1] : null;
            const targetKey = suffixStr ? `Y${targetCoord.yIdx}_M${targetCoord.mIdx}_${suffixStr}` : currentActiveKey;

            if (targetKey.endsWith('_Cat9') && isAutoWithholdActiveForMonth(targetCoord.yIdx, targetCoord.mIdx)) {
                monthWithholdOverrides[`Y${targetCoord.yIdx}_M${targetCoord.mIdx}`] = 'manual';
                updateWithholdBannerState();
            }

            if (editingIndex !== null && typeof editingIndex === 'number') {
                const origItem = (detailsData[currentActiveKey] && detailsData[currentActiveKey][editingIndex]) ? detailsData[currentActiveKey][editingIndex] : null;
                const s09RepayInfo = /_Cat13$/.test(String(currentActiveKey || '')) ? parseSys09RepayRef(origItem && origItem.sourceRef) : null;
                if (s09RepayInfo) {
                    cancelEdit();
                    syncSys09RepayEditOrDeleteFromSys04({
                        action: 'edit',
                        loanId: s09RepayInfo.loanId,
                        repayId: s09RepayInfo.repayId,
                        date,
                        amount,
                        itemText: item,
                        ledgerId: activeLedgerId
                    });
                    document.getElementById('inputItem').focus();
                    return;
                }
                const s09IntInfo = (/_Cat11$/.test(String(currentActiveKey || '')) && origItem && origItem.syncStatus === 'actual')
                    ? parseSys09InterestRef(origItem.sourceRef)
                    : null;
                if (s09IntInfo) {
                    cancelEdit();
                    syncSys09InterestEditOrDeleteFromSys04({
                        action: 'edit',
                        loanId: s09IntInfo.loanId,
                        cycleNum: s09IntInfo.cycleNum,
                        date,
                        amount,
                        ledgerId: activeLedgerId
                    });
                    document.getElementById('inputItem').focus();
                    return;
                }
                const s09IntPrepayInfo = /_Cat11$/.test(String(currentActiveKey || ''))
                    ? parseSys09InterestPrepayRef(origItem && origItem.sourceRef)
                    : null;
                if (s09IntPrepayInfo) {
                    cancelEdit();
                    syncSys09InterestPrepayEditOrDeleteFromSys04({
                        action: 'edit',
                        loanId: s09IntPrepayInfo.loanId,
                        prepayId: s09IntPrepayInfo.prepayId,
                        date,
                        amount,
                        itemText: item,
                        ledgerId: activeLedgerId
                    });
                    document.getElementById('inputItem').focus();
                    return;
                }
                const lockedByEdit = preserveSourceRefWithManualLock(recordObj, origItem);
                if (origItem && origItem.dcaPlanId) {
                    recordObj.dcaPlanId = origItem.dcaPlanId;
                    recordObj.dcaPeriodNo = origItem.dcaPeriodNo;
                    recordObj.dcaPlanName = origItem.dcaPlanName;
                    recordObj.dcaSymbol = origItem.dcaSymbol;
                    recordObj.dcaEndPeriodNo = origItem.dcaEndPeriodNo;
                    recordObj.isDcaActual = !!origItem.isDcaActual;
                    if (origItem.actualShares !== undefined) recordObj.actualShares = origItem.actualShares;
                    if (origItem.cumShares !== undefined) recordObj.cumShares = origItem.cumShares;
                }
                if (origItem && origItem.isDcaBonus) {
                    ['isDcaBonus', 'dcaPlanId', 'dcaPlanName', 'bonusSymbol', 'bonusShares', 'bonusQty', 'bonusUnit', 'bonusNote', 'bonusPaymentVal', 'bonusCreatedAt', 'cumShares'].forEach(f => {
                        if (origItem[f] !== undefined) recordObj[f] = origItem[f];
                    });
                    recordObj.category = '買股票基金';
                }
                const dcaRecalcOldPid = (origItem && origItem.dcaPlanId && (origItem.isDcaActual || origItem.isDcaBonus)) ? origItem.dcaPlanId : null;
                if (targetKey === currentActiveKey) {
                    detailsData[currentActiveKey][editingIndex] = recordObj;
                } else {
                    detailsData[currentActiveKey].splice(editingIndex, 1);
                    if (detailsData[currentActiveKey].length === 0) delete detailsData[currentActiveKey];
                    if (!detailsData[targetKey]) detailsData[targetKey] = [];
                    detailsData[targetKey].push(recordObj);
                }
                if (dcaRecalcOldPid && window.Sys04DcaPlans && typeof Sys04DcaPlans.recomputePlanCumulativeShares === 'function') {
                    Sys04DcaPlans.recomputePlanCumulativeShares(dcaRecalcOldPid);
                }
                if (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.markManualOverrideIfCurrentMonth === 'function') {
                    Sys04NetWorthSync.markManualOverrideIfCurrentMonth(targetKey);
                    if (typeof Sys04NetWorthSync.refreshDetailModalControls === 'function') {
                        Sys04NetWorthSync.refreshDetailModalControls(currentActiveYear, currentActiveMonth, currentActiveKey);
                    }
                }
                cancelEdit();
                renderDetailList();
                calculateAndRender();
                saveToLocalStorage(true);
                if (document.getElementById('globalSearchModal').style.display === 'flex') {
                    runGlobalSearch(true);
                }
                if (window.Sys04RetroSfx) window.Sys04RetroSfx.play(window.Sys04RetroSfx.isIncomeKey(targetKey) ? 'rpg_levelup' : 'coin');
                showToast(lockedByEdit ? '已更新明細（已自動標記「手動鎖定」，避免外部模組同步覆寫）' : '已更新明細', 'success', lockedByEdit ? 2600 : 1600);
                document.getElementById('inputItem').focus();
                return;
            } else if (installments > 1 && suffixStr && /^Cat\d+$/.test(suffixStr)) {
                const res = writeInstallmentRecords({
                    catSuffix: suffixStr,
                    date,
                    startBillingMonth: billingMonth,
                    category,
                    item,
                    amount,
                    payObj,
                    installments
                });
                document.getElementById('inputItem').value = '';
                document.getElementById('inputAmount').value = '';
                if (instEl) instEl.value = 1;
                showToast(`已分 ${res.writtenCount} 期寫入：${item}（總額 $${Math.abs(amount).toLocaleString()}）${res.skippedClosed.length > 0 ? '，略過已結帳：' + res.skippedClosed.join('、') : ''}`, 'success', 2800);
            } else {
                if (!detailsData[targetKey]) detailsData[targetKey] = [];
                detailsData[targetKey].push(recordObj);
                if (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.markManualOverrideIfCurrentMonth === 'function') {
                    Sys04NetWorthSync.markManualOverrideIfCurrentMonth(targetKey);
                    if (typeof Sys04NetWorthSync.refreshDetailModalControls === 'function') {
                        Sys04NetWorthSync.refreshDetailModalControls(currentActiveYear, currentActiveMonth, currentActiveKey);
                    }
                }
                document.getElementById('inputItem').value = '';
                document.getElementById('inputAmount').value = '';
                if (instEl) instEl.value = 1;
                showToast(`已新增：${item} ($${Math.abs(amount).toLocaleString()})`, 'success', 1600);
            }
            updateDetailInstallmentPreview();
            renderDetailList(); calculateAndRender(); saveToLocalStorage(true);
            if (window.Sys04RetroSfx) window.Sys04RetroSfx.play(window.Sys04RetroSfx.isIncomeKey(targetKey) ? 'rpg_levelup' : 'coin');
            if (document.getElementById('globalSearchModal').style.display === 'flex') {
                runGlobalSearch(true);
            }
            document.getElementById('inputItem').focus();
        }

        function deleteDetail(index) {
            if (isMonthClosed(currentActiveYear, currentActiveMonth)) {
                if (window.Sys04RetroSfx) window.Sys04RetroSfx.play('error');
                showToast("🔒 該月份已「結帳」鎖定，無法刪除！", 'error');
                return;
            }
            const deletedItem = (detailsData[currentActiveKey] && detailsData[currentActiveKey][index]) ? detailsData[currentActiveKey][index] : null;
            const s09RepayInfo = /_Cat13$/.test(String(currentActiveKey || '')) ? parseSys09RepayRef(deletedItem && deletedItem.sourceRef) : null;
            const s09IntInfo = (/_Cat11$/.test(String(currentActiveKey || '')) && deletedItem && deletedItem.syncStatus === 'actual')
                ? parseSys09InterestRef(deletedItem.sourceRef)
                : null;
            const s09IntPrepayInfo = /_Cat11$/.test(String(currentActiveKey || ''))
                ? parseSys09InterestPrepayRef(deletedItem && deletedItem.sourceRef)
                : null;
            pushHistory();
            if (editingIndex === index) cancelEdit();
            detailsData[currentActiveKey].splice(index, 1);
            if (detailsData[currentActiveKey].length === 0) delete detailsData[currentActiveKey];
            if (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.markManualOverrideIfCurrentMonth === 'function') {
                Sys04NetWorthSync.markManualOverrideIfCurrentMonth(currentActiveKey);
                if (typeof Sys04NetWorthSync.refreshDetailModalControls === 'function') {
                    Sys04NetWorthSync.refreshDetailModalControls(currentActiveYear, currentActiveMonth, currentActiveKey);
                }
            }
            if (s09RepayInfo) {
                syncSys09RepayEditOrDeleteFromSys04({
                    action: 'delete',
                    loanId: s09RepayInfo.loanId,
                    repayId: s09RepayInfo.repayId,
                    ledgerId: activeLedgerId
                });
                return;
            }
            if (s09IntInfo) {
                syncSys09InterestEditOrDeleteFromSys04({
                    action: 'delete',
                    loanId: s09IntInfo.loanId,
                    cycleNum: s09IntInfo.cycleNum,
                    ledgerId: activeLedgerId
                });
                return;
            }
            if (s09IntPrepayInfo) {
                syncSys09InterestPrepayEditOrDeleteFromSys04({
                    action: 'delete',
                    loanId: s09IntPrepayInfo.loanId,
                    prepayId: s09IntPrepayInfo.prepayId,
                    ledgerId: activeLedgerId
                });
                return;
            }
            let dcaSkipRes = null;
            if (deletedItem && deletedItem.dcaPlanId && window.Sys04DcaPlans) {
                if (deletedItem.isDcaBonus) {
                    if (typeof Sys04DcaPlans.recomputePlanCumulativeShares === 'function') {
                        Sys04DcaPlans.recomputePlanCumulativeShares(deletedItem.dcaPlanId);
                    }
                } else if (typeof Sys04DcaPlans.handleDcaItemDeleted === 'function') {
                    dcaSkipRes = Sys04DcaPlans.handleDcaItemDeleted(deletedItem, currentActiveKey);
                } else if (deletedItem.isDcaActual && typeof Sys04DcaPlans.recomputePlanCumulativeShares === 'function') {
                    Sys04DcaPlans.recomputePlanCumulativeShares(deletedItem.dcaPlanId);
                }
            }
            renderDetailList(); calculateAndRender(); saveToLocalStorage(true);
            if (document.getElementById('globalSearchModal').style.display === 'flex') {
                runGlobalSearch(true);
            }
            if (dcaSkipRes && dcaSkipRes.handled) {
                const tailTxt = dcaSkipRes.extendEndOnSkip ? '（末尾順延 1 期）' : '（有效總期數同步遞減）';
                showToast(`已略過「${dcaSkipRes.planName}」${dcaSkipRes.ym} 並重排後續期數${tailTxt}，可按 ↶ 復原或點上方恢復`, 'info', 3400);
            } else {
                showToast('已刪除明細', 'info', 1600);
            }
        }

        function parseSys09RepayRef(sourceRef) {
            if (!sourceRef || typeof sourceRef !== 'string') return null;
            const m = sourceRef.match(/^SYS_09:([^:]+):repay:(.+)$/);
            if (!m) return null;
            return { loanId: m[1], repayId: m[2] };
        }

        function parseSys09InterestRef(sourceRef) {
            if (!sourceRef || typeof sourceRef !== 'string') return null;
            const m = sourceRef.match(/^SYS_09:([^:]+):interest:cycle_(\d+)$/);
            if (!m) return null;
            return { loanId: m[1], cycleNum: parseInt(m[2], 10) };
        }

        function parseSys09InterestPrepayRef(sourceRef) {
            if (!sourceRef || typeof sourceRef !== 'string') return null;
            const m = sourceRef.match(/^SYS_09:([^:]+):interestPrepay:(.+)$/);
            if (!m) return null;
            return { loanId: m[1], prepayId: m[2] };
        }

        function upsertSys09InterestEntryDirectInBucket(bucket, entryObj) {
            if (!bucket || !entryObj || !entryObj.sourceRef) return;
            if (!bucket.detailsData) bucket.detailsData = {};
            const bDetails = bucket.detailsData;
            const targetYm = String(entryObj.billingMonth || (entryObj.date || '').slice(0, 7));
            const targetCoord = billingYmToCellCoord(targetYm);
            if (!targetCoord) return;
            const targetKey = `Y${targetCoord.yIdx}_M${targetCoord.mIdx}_Cat11`;
            let existingPrev = null;
            Object.keys(bDetails).forEach(k => {
                if (!/_Cat11$/.test(k) || !Array.isArray(bDetails[k])) return;
                const idx = bDetails[k].findIndex(x => x && x.sourceRef === entryObj.sourceRef);
                if (idx >= 0) {
                    existingPrev = bDetails[k][idx];
                    bDetails[k].splice(idx, 1);
                    if (bDetails[k].length === 0) delete bDetails[k];
                }
            });
            const merged = Object.assign({}, existingPrev || {}, entryObj, {
                category: '質押利息還款',
                sourceModule: 'SYS_09',
                manualLocked: false
            });
            if (!bDetails[targetKey]) bDetails[targetKey] = [];
            bDetails[targetKey].push(merged);
        }

        function ensurePledgeScheduleRowAt(pledge, idx, scheduleRule) {
            if (!pledge) return null;
            if (!Array.isArray(pledge.schedule)) pledge.schedule = [];
            const rule = scheduleRule || { dayMode: 'inclusive', weekendRule: 'prev_biz' };
            while (pledge.schedule.length <= idx) {
                const i = pledge.schedule.length;
                let estDateStr = '2025-01-01';
                if (i > 0) {
                    const prev = pledge.schedule[i - 1];
                    const base = (prev && prev.actualDate && String(prev.actualDate).trim()) ? String(prev.actualDate).trim() : (prev && prev.estDate ? String(prev.estDate).trim() : '2025-01-01');
                    if (window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.calcNextDateBySys09Rule === 'function') {
                        estDateStr = window.Sys09Sys04Sync.calcNextDateBySys09Rule(base, rule) || base;
                    } else {
                        estDateStr = base;
                    }
                }
                pledge.schedule.push({
                    period: i + 1,
                    estDate: estDateStr,
                    actualDate: i === 0 ? estDateStr : '',
                    actualBalance: '',
                    actualInterest: '',
                    note: ''
                });
            }
            return pledge.schedule[idx];
        }

        async function syncSys09InterestEditOrDeleteFromSys04(opts) {
            const { action, loanId, cycleNum, date, amount, actualBalance, ledgerId } = opts || {};
            const lid = ledgerId || activeLedgerId;
            syncActiveLedgerToStore();
            const bucket = getLedgerBucket(lid);
            ensureBuiltinDividendCategory();

            const freshSys09 = await loadSys09StateForRepayModal();
            const targetPledge = (freshSys09 && Array.isArray(freshSys09.pledges))
                ? freshSys09.pledges.find(p => String(p.id) === String(loanId))
                : null;

            if (!targetPledge) {
                renderDetailList();
                calculateAndRender(false);
                await saveToLocalStorage(true);
                showToast('⚠️ 找不到對應 SYS_09 合約，僅更新流水帳紀錄', 'info', 2400);
                return;
            }

            const idx = Math.max(0, parseInt(cycleNum, 10) || 0);
            const row = ensurePledgeScheduleRowAt(targetPledge, idx, freshSys09.scheduleRule);
            if (!row) return;

            const startYrVal = String(document.getElementById('startYear')?.value || new Date().getFullYear());
            const buildWorkSys04 = () => (lid === 'default'
                ? { startYear: startYrVal, detailsData: bucket.detailsData, closedMonths: bucket.closedMonths, customCategoryList }
                : {
                    startYear: startYrVal,
                    detailsData: {},
                    closedMonths: {},
                    customCategoryList,
                    multiLedger: {
                        ledgers: [{ id: lid, syncToExternal: true }],
                        extraLedgersData: { [lid]: { detailsData: bucket.detailsData, closedMonths: bucket.closedMonths } }
                    }
                });

            const targetRef = `SYS_09:${loanId}:interest:cycle_${idx}`;
            const phaseLbl = (window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.getCyclePhaseInfo === 'function')
                ? window.Sys09Sys04Sync.getCyclePhaseInfo(targetPledge, idx).label
                : `第${idx}期 展延`;
            const chosenTitle = targetPledge.title || loanId;

            if (action === 'delete') {
                // 嚴格清除實績欄位、保留原有備註（note 絕對不動）
                if (idx > 0) row.actualDate = '';
                row.actualBalance = '';
                row.actualInterest = '';
                delete row.settled;
            } else {
                // actual / edit：寫入實際日期、實際金額、（選填）實際餘額；嚴格保留 row.note 原樣不覆蓋
                const snapBefore = (window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.getPeriodSnapshotForSys04 === 'function')
                    ? window.Sys09Sys04Sync.getPeriodSnapshotForSys04(freshSys09, buildWorkSys04(), loanId, idx)
                    : null;
                if (!row.origEstimatedDate) row.origEstimatedDate = (snapBefore && snapBefore.estDate) || row.estDate || String(date || '').trim();
                if (!row.origEstimatedAmount && snapBefore && snapBefore.estInterest > 0) row.origEstimatedAmount = snapBefore.estInterest;
                if (/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) row.actualDate = String(date).trim();
                const newAmt = Math.abs(Math.round(Number(amount) || 0));
                if (newAmt > 0) row.actualInterest = newAmt;
                if (actualBalance !== undefined && actualBalance !== null && actualBalance !== '' && !isNaN(Number(actualBalance)) && Number(actualBalance) >= 0) {
                    row.actualBalance = Math.round(Number(actualBalance));
                }
                row.settled = true;
            }

            if (window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.recalculatePledgeScheduleDates === 'function') {
                window.Sys09Sys04Sync.recalculatePledgeScheduleDates(targetPledge, freshSys09.scheduleRule);
            }

            const syncTs = await saveSys09StateFromRepayModal(freshSys09, 'SYS_04_TO_SYS09_INTEREST');
            const isSys09AutoSyncOn = !!(freshSys09 && freshSys09.sys04SyncConfig && freshSys09.sys04SyncConfig.syncToSys04Enabled);

            if (window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.syncFromExternalSys09State === 'function') {
                // 即使使用者尚未開啟背景自動模式，只要有既有 SYS_09 連動項，即透過全鏈條重算順移後續 +180 天日期
                const syncStateClone = isSys09AutoSyncOn
                    ? freshSys09
                    : Object.assign({}, freshSys09, {
                        sys04SyncConfig: Object.assign({}, freshSys09.sys04SyncConfig || {}, {
                            syncToSys04Enabled: true,
                            syncInterest: true,
                            autoForecast180Enabled: true
                        })
                    });
                window.Sys09Sys04Sync.syncFromExternalSys09State(syncStateClone, buildWorkSys04(), {
                    forceSettleRef: targetRef,
                    conflictStrategy: 'append'
                });
            }

            if (action !== 'delete') {
                const effDate = String(row.actualDate || date || '').trim();
                const effAmt = Math.abs(Math.round(Number(row.actualInterest || amount) || 0));
                const foundNow = findSys09RefInBucket(bucket, targetRef);
                const needsDirectUpdate = !foundNow ||
                    Number(foundNow.entry.amount) !== effAmt ||
                    String(foundNow.entry.date || '') !== effDate ||
                    String(foundNow.entry.category || '') !== '質押利息還款' ||
                    foundNow.entry.syncStatus !== 'actual' ||
                    foundNow.entry.manualLocked === true;
                if (needsDirectUpdate && /^\d{4}-\d{2}-\d{2}$/.test(effDate) && effAmt > 0) {
                    upsertSys09InterestEntryDirectInBucket(bucket, {
                        date: effDate,
                        billingMonth: effDate.slice(0, 7),
                        category: '質押利息還款',
                        item: `【質押利息】${chosenTitle} · ${phaseLbl} (實績)`,
                        amount: effAmt,
                        sourceRef: targetRef,
                        sourceModule: 'SYS_09',
                        syncStatus: 'actual',
                        manualLocked: false,
                        estimatedDate: row.origEstimatedDate || effDate,
                        estimatedAmount: Number(row.origEstimatedAmount) > 0 ? Math.round(Number(row.origEstimatedAmount)) : effAmt
                    });
                }
            }

            if (lid === activeLedgerId) detailsData = bucket.detailsData;
            renderDetailList();
            calculateAndRender(false);
            await saveToLocalStorage(true);
            if (document.getElementById('globalSearchModal')?.style.display === 'flex') {
                runGlobalSearch(true);
            }
            try {
                if (typeof BroadcastChannel !== 'undefined') {
                    const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
                    ch.postMessage({ type: 'DATA_UPDATED', source: 'SYS_04_TO_SYS09_INTEREST', syncAt: syncTs, timestamp: syncTs });
                    ch.close();
                }
            } catch (e) {}

            if (action === 'delete') {
                if (window.Sys04RetroSfx) window.Sys04RetroSfx.play('error');
                showToast(`✅ 已清除 SYS_09「${chosenTitle} · ${phaseLbl}」實績（保留原備註）並還原後續 +180 天預估日期`, 'success', 3200);
            } else {
                const nextRow = (Array.isArray(targetPledge.schedule) && targetPledge.schedule[idx + 1]) ? targetPledge.schedule[idx + 1] : null;
                const nextHint = (nextRow && nextRow.estDate) ? `；下期已順移至 ${nextRow.estDate}` : '';
                showToast(`✅ 已回寫 SYS_09「${chosenTitle} · ${phaseLbl}」繳息實績（${row.actualDate} · $${Math.round(Number(row.actualInterest) || 0).toLocaleString()}）${nextHint}`, 'success', 3400);
            }
        }

        function upsertSys09RepayEntryDirectInBucket(bucket, entryObj) {
            if (!bucket || !entryObj || !entryObj.sourceRef) return;
            if (!bucket.detailsData) bucket.detailsData = {};
            const bDetails = bucket.detailsData;
            const targetYm = String(entryObj.billingMonth || (entryObj.date || '').slice(0, 7));
            const targetCoord = billingYmToCellCoord(targetYm);
            if (!targetCoord) return;
            const targetKey = `Y${targetCoord.yIdx}_M${targetCoord.mIdx}_Cat13`;
            let existingPrev = null;
            Object.keys(bDetails).forEach(k => {
                if (!/_Cat13$/.test(k) || !Array.isArray(bDetails[k])) return;
                const idx = bDetails[k].findIndex(x => x && x.sourceRef === entryObj.sourceRef);
                if (idx >= 0) {
                    existingPrev = bDetails[k][idx];
                    bDetails[k].splice(idx, 1);
                    if (bDetails[k].length === 0) delete bDetails[k];
                }
            });
            const merged = Object.assign({}, existingPrev || {}, entryObj, {
                category: '質押本金還款',
                sourceModule: 'SYS_09',
                syncStatus: 'actual',
                manualLocked: false
            });
            if (!bDetails[targetKey]) bDetails[targetKey] = [];
            bDetails[targetKey].push(merged);
        }

        function findSys09RefInBucket(bucket, sourceRef) {
            if (!bucket || !bucket.detailsData || !sourceRef) return null;
            const bDetails = bucket.detailsData;
            const keys = Object.keys(bDetails);
            for (let i = 0; i < keys.length; i++) {
                const k = keys[i];
                const arr = bDetails[k];
                if (!Array.isArray(arr)) continue;
                const idx = arr.findIndex(x => x && x.sourceRef === sourceRef);
                if (idx >= 0) return { key: k, idx, entry: arr[idx] };
            }
            return null;
        }

        async function syncSys09RepayEditOrDeleteFromSys04(opts) {
            const { action, loanId, repayId, date, amount, itemText, ledgerId } = opts || {};
            const lid = ledgerId || activeLedgerId;
            syncActiveLedgerToStore();
            const bucket = getLedgerBucket(lid);
            ensureBuiltinDividendCategory();
            const freshSys09 = await loadSys09StateForRepayModal();
            const targetPledge = (freshSys09 && Array.isArray(freshSys09.pledges))
                ? freshSys09.pledges.find(p => String(p.id) === String(loanId))
                : null;

            if (targetPledge && Array.isArray(targetPledge.repayRecords)) {
                let updatedRec = null;
                if (action === 'delete') {
                    targetPledge.repayRecords = targetPledge.repayRecords.filter(r => String(r.id) !== String(repayId));
                } else if (action === 'edit') {
                    const rec = targetPledge.repayRecords.find(r => String(r.id) === String(repayId));
                    if (rec) {
                        if (/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) rec.date = String(date).trim();
                        const newAmt = Math.abs(Math.round(Number(amount) || 0));
                        if (newAmt > 0) rec.amount = newAmt;
                        const cleanTitlePrefix = `【質押還本】${targetPledge.title || loanId}`;
                        let noteClean = String(itemText || '').trim();
                        if (noteClean.startsWith(cleanTitlePrefix)) {
                            noteClean = noteClean.slice(cleanTitlePrefix.length).replace(/^[\s·\-]+/, '').trim();
                        } else if (noteClean.startsWith('【質押還本】')) {
                            const parts = noteClean.split(' · ');
                            noteClean = parts.length > 1 ? parts.slice(1).join(' · ').trim() : '';
                        }
                        if (noteClean) rec.title = noteClean;
                        updatedRec = rec;
                    }
                }
                const syncTs = await saveSys09StateFromRepayModal(freshSys09);
                const isSys09AutoSyncOn = !!(freshSys09 && freshSys09.sys04SyncConfig && freshSys09.sys04SyncConfig.syncToSys04Enabled);
                const targetRef = `SYS_09:${loanId}:repay:${repayId}`;

                if (isSys09AutoSyncOn && window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.syncFromExternalSys09State === 'function') {
                    const startYrVal = String(document.getElementById('startYear')?.value || new Date().getFullYear());
                    const workSys04 = (lid === 'default')
                        ? { startYear: startYrVal, detailsData: bucket.detailsData, closedMonths: bucket.closedMonths }
                        : {
                            startYear: startYrVal,
                            detailsData: {},
                            closedMonths: {},
                            multiLedger: {
                                ledgers: [{ id: lid, syncToExternal: true }],
                                extraLedgersData: { [lid]: { detailsData: bucket.detailsData, closedMonths: bucket.closedMonths } }
                            }
                        };
                    window.Sys09Sys04Sync.syncFromExternalSys09State(freshSys09, workSys04, { conflictStrategy: 'append' });
                }

                // 無論 SYS_09 自動同步是否開啟（或 syncRepay / 起始日門檻濾除），編輯時一律確保 SYS_04 端立即反映最新值
                if (action === 'edit') {
                    const effDate = (updatedRec && updatedRec.date) ? updatedRec.date : String(date || '').trim();
                    const effAmt = Math.abs(Math.round(Number(updatedRec ? updatedRec.amount : amount) || 0));
                    const effNote = updatedRec ? String(updatedRec.title || '').trim() : '';
                    const chosenTitle = targetPledge.title || loanId;
                    const effItem = `【質押還本】${chosenTitle}${effNote ? ` · ${effNote}` : ''}`;
                    const foundNow = findSys09RefInBucket(bucket, targetRef);
                    const needsDirectUpdate = !isSys09AutoSyncOn || !foundNow ||
                        Number(foundNow.entry.amount) !== effAmt ||
                        String(foundNow.entry.date || '') !== effDate ||
                        String(foundNow.entry.category || '') !== '質押本金還款';
                    if (needsDirectUpdate && /^\d{4}-\d{2}-\d{2}$/.test(effDate) && effAmt > 0) {
                        upsertSys09RepayEntryDirectInBucket(bucket, {
                            date: effDate,
                            billingMonth: effDate.slice(0, 7),
                            category: '質押本金還款',
                            item: effItem,
                            amount: effAmt,
                            sourceRef: targetRef,
                            sourceModule: 'SYS_09',
                            plannedLoanId: String(loanId),
                            syncStatus: 'actual',
                            manualLocked: false,
                            estimatedDate: effDate,
                            estimatedAmount: effAmt
                        });
                    }
                }

                if (lid === activeLedgerId) detailsData = bucket.detailsData;
                renderDetailList();
                calculateAndRender(false);
                await saveToLocalStorage(true);
                if (document.getElementById('globalSearchModal')?.style.display === 'flex') {
                    runGlobalSearch(true);
                }
                try {
                    if (typeof BroadcastChannel !== 'undefined') {
                        const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
                        ch.postMessage({ type: 'DATA_UPDATED', source: 'SYS_04_TO_SYS09_REPAY', syncAt: syncTs, timestamp: syncTs });
                        ch.close();
                    }
                } catch (e) {}
                if (action === 'delete') {
                    if (window.Sys04RetroSfx) window.Sys04RetroSfx.play('error');
                    showToast(
                        isSys09AutoSyncOn
                            ? `✅ 已同步刪除 SYS_09「${targetPledge.title || loanId}」對應實績還款並重算降息`
                            : `✅ 已同步刪除 SYS_09「${targetPledge.title || loanId}」對應實績還款`,
                        'info',
                        2800
                    );
                } else {
                    if (window.Sys04RetroSfx) window.Sys04RetroSfx.play('coin');
                    showToast(
                        isSys09AutoSyncOn
                            ? `✅ 已同步更新 SYS_09「${targetPledge.title || loanId}」實績還款為 $${Math.abs(Math.round(Number(amount) || 0)).toLocaleString()} 並重算降息`
                            : `✅ 已同步更新 SYS_09「${targetPledge.title || loanId}」實績還款為 $${Math.abs(Math.round(Number(amount) || 0)).toLocaleString()}`,
                        'success',
                        2800
                    );
                }
                return true;
            }

            // 若 SYS_09 資料不存在則退回一般本地更新
            renderDetailList();
            calculateAndRender();
            await saveToLocalStorage(true);
            showToast(action === 'delete' ? '已刪除明細' : '已更新明細', 'info', 1800);
            return false;
        }

        // ==================== SYS_08 / SYS_09 單向串接：無侵入明細標籤、手動鎖定保護與實績切換提醒 ====================
        function preserveSourceRefWithManualLock(recordObj, origItem) {
            if (!recordObj || !origItem || !origItem.sourceRef) return false;
            const ref = String(origItem.sourceRef);
            recordObj.sourceRef = origItem.sourceRef;
            if (origItem.sourceModule) recordObj.sourceModule = origItem.sourceModule;
            recordObj.syncStatus = origItem.syncStatus || 'forecast';
            if (ref.startsWith('SYS_08:')) {
                recordObj.tag = origItem.tag || recordObj.category || '股利收入';
                if (origItem.estAmount !== undefined) recordObj.estAmount = origItem.estAmount;
                if (origItem.sys08ActualAmount !== undefined) recordObj.sys08ActualAmount = origItem.sys08ActualAmount;
                recordObj.actualSwitchDismissedFor = origItem.actualSwitchDismissedFor ?? null;
                recordObj.manualLocked = true;
                return true;
            }
            recordObj.estimatedDate = origItem.estimatedDate || origItem.date || recordObj.date || '';
            if (origItem.estimatedAmount !== undefined && origItem.estimatedAmount !== null) {
                recordObj.estimatedAmount = origItem.estimatedAmount;
            } else if (origItem.amount !== undefined && origItem.amount !== null) {
                recordObj.estimatedAmount = Math.round(Number(origItem.amount) || 0);
            }
            recordObj.manualLocked = true;
            return ref.startsWith('SYS_09:');
        }

        function hasSys08PendingActual(entry) {
            return !!(entry
                && typeof entry.sourceRef === 'string'
                && entry.sourceRef.startsWith('SYS_08:')
                && !entry.manualLocked
                && Number(entry.sys08ActualAmount) > 0
                && Math.round(Number(entry.sys08ActualAmount)) !== Math.round(Number(entry.amount))
                && Number(entry.actualSwitchDismissedFor) !== Math.round(Number(entry.sys08ActualAmount)));
        }
        window.hasSys08PendingActual = hasSys08PendingActual;

        function getPendingSys08ActualInfoForMonth(y, m) {
            const key = `Y${y}_M${m}_Cat16`;
            const pendingItems = [];
            if (isViewingConsolidatedFlow()) {
                const effIds = getEffectiveReportLedgerIds();
                effIds.forEach(lid => {
                    const b = getLedgerBucket(lid);
                    if (isMonthClosedForBucket(b, y, m)) return;
                    const arr = (b && b.detailsData && b.detailsData[key]) || [];
                    arr.forEach(it => { if (hasSys08PendingActual(it)) pendingItems.push(it); });
                });
            } else {
                const arr = (detailsData && detailsData[key]) || [];
                arr.forEach(it => { if (hasSys08PendingActual(it)) pendingItems.push(it); });
            }
            if (pendingItems.length === 0) return { count: 0, tooltipText: '' };
            const lines = pendingItems.slice(0, 6).map(it => {
                const act = Math.round(Number(it.sys08ActualAmount) || 0);
                const cur = Math.round(Number(it.amount) || 0);
                return `${it.item || it.sourceRef}：實績 $${act.toLocaleString()}（目前 $${cur.toLocaleString()}）`;
            });
            if (pendingItems.length > 6) lines.push(`…等共 ${pendingItems.length} 筆`);
            return {
                count: pendingItems.length,
                tooltipText: `SYS_08 有 ${pendingItems.length} 筆配息實際入帳待切換（點擊開啟明細）：\n` + lines.join('\n')
            };
        }

        function renderSys08SyncBadgesHtml(item) {
            if (!item || !item.sourceRef || !String(item.sourceRef).startsWith('SYS_08:')) return '';
            const isActual = item.syncStatus === 'actual';
            const isLocked = item.manualLocked === true;
            const tipParts = [];
            if (Number(item.estAmount) > 0) tipParts.push(`稅後預估：$${Math.round(Number(item.estAmount)).toLocaleString()}`);
            if (Number(item.sys08ActualAmount) > 0) tipParts.push(`SYS_08 實績：$${Math.round(Number(item.sys08ActualAmount)).toLocaleString()}`);
            const tipText = tipParts.length > 0 ? tipParts.join(' ｜ ') : '由 SYS_08 ETF 配息系統同步';
            const statusPill = isActual
                ? `<span class="sys08-status-pill is-actual" style="display:inline-block;margin-left:5px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:700;background:#dcfce7;color:#166534;border:1px solid #86efac;" title="${escapeHtml(tipText)}">SYS_08 實績</span>`
                : `<span class="sys08-status-pill is-forecast" style="display:inline-block;margin-left:5px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:700;background:#fef3c7;color:#92400e;border:1px solid #fcd34d;" title="${escapeHtml(tipText)}">SYS_08 預估</span>`;
            const lockPill = isLocked
                ? `<span class="sys08-lock-pill" style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:700;background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;" title="已鎖定，SYS_08 同步將自動跳過不覆寫">🔒 手動鎖定</span>`
                : '';
            return statusPill + lockPill;
        }

        function renderSys08SyncActionButtonsHtml(item, sourceKey, idx, ledgerId) {
            if (!item || !item.sourceRef || !String(item.sourceRef).startsWith('SYS_08:')) return '';
            const keyArg = escapeJsAttr(sourceKey);
            const lidArg = escapeJsAttr(ledgerId || activeLedgerId);
            const parts = [];
            if (item.manualLocked === true) {
                parts.push(`<button type="button" class="btn-icon" style="font-size:10.5px;padding:2px 6px;border-radius:4px;border:1px solid #cbd5e1;background:#f8fafc;color:#475569;font-weight:700;white-space:nowrap;" onclick="unlockSys08Entry('${keyArg}', ${idx}, '${lidArg}')" title="解除手動鎖定，下次 SYS_08 同步時恢復自動跟隨">🔓 解除鎖定</button>`);
            } else if (item.syncStatus === 'actual' && Number(item.estAmount) > 0 && Math.round(Number(item.estAmount)) !== Math.round(Number(item.amount))) {
                parts.push(`<button type="button" class="btn-icon" style="font-size:10.5px;padding:2px 6px;border-radius:4px;border:1px solid #fcd34d;background:#fffbeb;color:#92400e;font-weight:700;white-space:nowrap;" onclick="revertSys08EntryToForecast('${keyArg}', ${idx}, '${lidArg}')" title="將此筆金額還原為 SYS_08 稅後預估金額 $${Math.round(Number(item.estAmount)).toLocaleString()}">切回預估</button>`);
            }
            return parts.join('');
        }

        function renderSys08PendingAlertRowHtml(item, sourceKey, idx, ledgerId) {
            if (!hasSys08PendingActual(item)) return '';
            const actual = Math.round(Number(item.sys08ActualAmount) || 0);
            const current = Math.round(Number(item.amount) || 0);
            const diff = actual - current;
            const diffText = (diff >= 0 ? '+$' : '-$') + Math.abs(diff).toLocaleString();
            const keyArg = escapeJsAttr(sourceKey);
            const lidArg = escapeJsAttr(ledgerId || activeLedgerId);
            return `
                <div class="sys08-pending-alert-row" style="flex-basis:100%;margin-top:6px;padding:7px 10px;border-radius:6px;background:#fff7ed;border:1px solid #fdba74;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;color:#9a3412;">
                    <span>🔔 SYS_08 已登錄實際入帳 <strong class="mono">$${actual.toLocaleString()}</strong>（目前 <span class="mono">$${current.toLocaleString()}</span>，差額 <strong class="mono">${diffText}</strong>）</span>
                    <div style="display:flex;flex-wrap:wrap;gap:6px;">
                        <button type="button" class="sys08-btn-switch-actual" style="padding:3px 9px;border-radius:5px;border:none;background:#15803d;color:#fff;font-size:11px;font-weight:700;cursor:pointer;" onclick="switchSys08EntryToActual('${keyArg}', ${idx}, '${lidArg}')">✓ 切換為實績 $${actual.toLocaleString()}</button>
                        <button type="button" class="sys08-btn-keep-est" style="padding:3px 8px;border-radius:5px;border:1px solid #cbd5e1;background:#fff;color:#475569;font-size:11px;font-weight:700;cursor:pointer;" onclick="dismissSys08ActualSwitch('${keyArg}', ${idx}, '${lidArg}')">維持目前金額</button>
                    </div>
                </div>
            `;
        }

        function switchSys08EntryToActual(sourceKey, idx, ledgerId) {
            syncActiveLedgerToStore();
            const lid = ledgerId || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const bDetails = bucket.detailsData || {};
            const arr = bDetails[sourceKey];
            if (!Array.isArray(arr) || !arr[idx]) return;
            const srcMatch = sourceKey.match(/^Y(\d+)_M(\d+)_/);
            if (srcMatch && isMonthClosedForBucket(bucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10))) {
                showToast('🔒 該月份已「結帳」鎖定，無法切換實績！', 'error');
                return;
            }
            const actualAmt = Math.round(Number(arr[idx].sys08ActualAmount) || 0);
            if (actualAmt <= 0) return;
            pushHistory();
            arr[idx].amount = actualAmt;
            arr[idx].syncStatus = 'actual';
            arr[idx].actualSwitchDismissedFor = null;
            if (lid === activeLedgerId) detailsData = bDetails;
            renderDetailList();
            calculateAndRender();
            saveToLocalStorage(true);
            showToast(`✅ 已切換為 SYS_08 實績金額 $${actualAmt.toLocaleString()}`, 'success', 2200);
        }

        function dismissSys08ActualSwitch(sourceKey, idx, ledgerId) {
            syncActiveLedgerToStore();
            const lid = ledgerId || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const bDetails = bucket.detailsData || {};
            const arr = bDetails[sourceKey];
            if (!Array.isArray(arr) || !arr[idx]) return;
            const actualAmt = Math.round(Number(arr[idx].sys08ActualAmount) || 0);
            pushHistory();
            arr[idx].actualSwitchDismissedFor = actualAmt;
            if (lid === activeLedgerId) detailsData = bDetails;
            renderDetailList();
            calculateAndRender();
            saveToLocalStorage(true);
            showToast('已維持目前金額並收合此筆實績提醒', 'info', 2000);
        }

        function revertSys08EntryToForecast(sourceKey, idx, ledgerId) {
            syncActiveLedgerToStore();
            const lid = ledgerId || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const bDetails = bucket.detailsData || {};
            const arr = bDetails[sourceKey];
            if (!Array.isArray(arr) || !arr[idx]) return;
            const srcMatch = sourceKey.match(/^Y(\d+)_M(\d+)_/);
            if (srcMatch && isMonthClosedForBucket(bucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10))) {
                showToast('🔒 該月份已「結帳」鎖定，無法切回預估！', 'error');
                return;
            }
            const estAmt = Math.round(Number(arr[idx].estAmount) || 0);
            if (estAmt <= 0) return;
            pushHistory();
            arr[idx].amount = estAmt;
            arr[idx].syncStatus = 'forecast';
            if (lid === activeLedgerId) detailsData = bDetails;
            renderDetailList();
            calculateAndRender();
            saveToLocalStorage(true);
            showToast(`已切回 SYS_08 稅後預估金額 $${estAmt.toLocaleString()}`, 'info', 2200);
        }

        function switchAllSys08PendingInCell(sourceKey, ledgerId) {
            syncActiveLedgerToStore();
            const lid = ledgerId || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const bDetails = bucket.detailsData || {};
            const arr = bDetails[sourceKey];
            if (!Array.isArray(arr)) return;
            const srcMatch = sourceKey.match(/^Y(\d+)_M(\d+)_/);
            if (srcMatch && isMonthClosedForBucket(bucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10))) {
                showToast('🔒 該月份已「結帳」鎖定，無法批次切換實績！', 'error');
                return;
            }
            let switched = 0;
            pushHistory();
            arr.forEach(it => {
                if (!hasSys08PendingActual(it)) return;
                it.amount = Math.round(Number(it.sys08ActualAmount) || 0);
                it.syncStatus = 'actual';
                it.actualSwitchDismissedFor = null;
                switched++;
            });
            if (switched === 0) return;
            if (lid === activeLedgerId) detailsData = bDetails;
            renderDetailList();
            calculateAndRender();
            saveToLocalStorage(true);
            showToast(`✅ 已一鍵將本月 ${switched} 筆 ETF 配息全部切換為實績！`, 'success', 2400);
        }

        function unlockSys08Entry(sourceKey, idx, ledgerId) {
            syncActiveLedgerToStore();
            const lid = ledgerId || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const bDetails = bucket.detailsData || {};
            const arr = bDetails[sourceKey];
            if (!Array.isArray(arr) || !arr[idx]) return;
            const srcMatch = sourceKey.match(/^Y(\d+)_M(\d+)_/);
            if (srcMatch && isMonthClosedForBucket(bucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10))) {
                showToast('🔒 該月份已「結帳」鎖定，無法解除鎖定！', 'error');
                return;
            }
            pushHistory();
            arr[idx].manualLocked = false;
            if (lid === activeLedgerId) detailsData = bDetails;
            renderDetailList();
            calculateAndRender();
            saveToLocalStorage(true);
            showToast('🔓 已解除手動鎖定，下次 SYS_08 同步時將恢復自動跟隨', 'success', 2400);
        }

        function renderSys09SyncBadgesHtml(item) {
            if (!item || !item.sourceRef || !String(item.sourceRef).startsWith('SYS_09:')) return '';
            const isActual = item.syncStatus === 'actual';
            const isLocked = item.manualLocked === true;
            const estTip = (item.estimatedDate || item.estimatedAmount)
                ? `原預估：${item.estimatedDate || '—'} / $${Math.abs(Math.round(Number(item.estimatedAmount) || 0)).toLocaleString()}`
                : '由 SYS_09 股票質押同步';
            const isPrepay = /:interestPrepay:/.test(String(item.sourceRef || ''));
            const statusPill = isPrepay
                ? `<span style="display:inline-block;margin-left:5px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:700;background:#e0f2fe;color:#075985;border:1px solid #7dd3fc;" title="期中預繳／部分繳息實績（已自動扣抵該期到期尾款，修改或刪除皆雙向同步 SYS_09）">SYS_09 預繳息</span>`
                : (isActual
                    ? `<span style="display:inline-block;margin-left:5px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:700;background:#dcfce7;color:#166534;border:1px solid #86efac;" title="${escapeHtml(estTip)}">SYS_09 實績</span>`
                    : `<span style="display:inline-block;margin-left:5px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:700;background:#fef3c7;color:#92400e;border:1px solid #fcd34d;" title="${escapeHtml(estTip)}">SYS_09 預估</span>`);
            const lockPill = isLocked
                ? `<span style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:700;background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;" title="已鎖定，SYS_09 同步將自動跳過不覆寫">🔒 手動鎖定</span>`
                : '';
            return statusPill + lockPill;
        }

        function renderSys09SyncActionButtonsHtml(item, sourceKey, idx, ledgerId) {
            if (!item || !item.sourceRef || !String(item.sourceRef).startsWith('SYS_09:')) return '';
            const keyArg = escapeJsAttr(sourceKey);
            const lidArg = escapeJsAttr(ledgerId || activeLedgerId);
            const parts = [];
            if (item.syncStatus !== 'actual') {
                parts.push(`<button type="button" class="btn-icon" style="font-size:10.5px;padding:2px 6px;border-radius:4px;border:1px solid #86efac;background:#f0fdf4;color:#166534;font-weight:700;white-space:nowrap;" onclick="openSys09ActualModalFromSys04('${keyArg}', ${idx}, '${lidArg}')" title="填入實際日期與扣款金額，原地搬移轉為實績並上鎖">✓ 轉為實績</button>`);
            }
            if (item.manualLocked === true) {
                parts.push(`<button type="button" class="btn-icon" style="font-size:10.5px;padding:2px 6px;border-radius:4px;border:1px solid #cbd5e1;background:#f8fafc;color:#475569;font-weight:700;white-space:nowrap;" onclick="unlockSys09Entry('${keyArg}', ${idx}, '${lidArg}')" title="解除手動鎖定，下次 SYS_09 同步時恢復自動跟隨">🔓 解除鎖定</button>`);
            }
            return parts.join('');
        }

        function unlockSys09Entry(sourceKey, idx, ledgerId) {
            syncActiveLedgerToStore();
            const lid = ledgerId || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const bDetails = bucket.detailsData || {};
            const arr = bDetails[sourceKey];
            if (!Array.isArray(arr) || !arr[idx]) return;
            const srcMatch = sourceKey.match(/^Y(\d+)_M(\d+)_/);
            if (srcMatch && isMonthClosedForBucket(bucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10))) {
                showToast('🔒 該月份已「結帳」鎖定，無法解除鎖定！', 'error');
                return;
            }
            pushHistory();
            arr[idx].manualLocked = false;
            arr[idx].syncStatus = 'forecast';
            if (lid === activeLedgerId) detailsData = bDetails;
            renderDetailList();
            calculateAndRender();
            saveToLocalStorage(true);
            showToast('🔓 已解除鎖定，下次 SYS_09 同步時將恢復自動跟隨最新試算', 'success', 2400);
        }

        function openSys09ActualModalFromSys04(sourceKey, idx, ledgerId) {
            if (/_Cat13$/.test(String(sourceKey || ''))) {
                openSys09RepayActualModalFromSys04(sourceKey, idx, ledgerId);
                return;
            }
            if (/_Cat11$/.test(String(sourceKey || ''))) {
                openSys09InterestActualModalFromSys04(sourceKey, idx, ledgerId);
                return;
            }
            syncActiveLedgerToStore();
            const lid = ledgerId || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const bDetails = bucket.detailsData || {};
            const arr = bDetails[sourceKey];
            if (!Array.isArray(arr) || !arr[idx]) return;
            const item = arr[idx];

            let backdrop = document.getElementById('sys04Sys09ActualModal');
            if (!backdrop) {
                backdrop = document.createElement('div');
                backdrop.id = 'sys04Sys09ActualModal';
                backdrop.style.cssText = 'position:fixed;inset:0;z-index:10050;background:rgba(15,23,18,0.56);display:flex;align-items:center;justify-content:center;padding:16px;';
                document.body.appendChild(backdrop);
            }
            const todayStr = new Date().toISOString().slice(0, 10);
            const defaultDate = item.date || todayStr;
            const defaultAmt = Math.abs(Math.round(Number(item.amount) || 0));

            backdrop.innerHTML = `
                <div style="width:min(440px,100%);background:#faf8f5;border:1.5px solid #d3ccc0;border-radius:10px;box-shadow:0 16px 36px rgba(15,23,18,0.28);overflow:hidden;color:#222e27;" role="dialog" aria-modal="true" aria-label="SYS_09 預估轉為實績">
                    <div style="padding:12px 15px;background:#2d3e34;color:#fff;display:flex;align-items:center;justify-content:space-between;">
                        <strong style="font-size:13.5px;">🧾 登記實繳／轉為實績（SYS_09）</strong>
                        <button type="button" id="s04S09ActCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                    </div>
                    <div style="padding:14px 15px;font-size:12.5px;display:flex;flex-direction:column;gap:10px;">
                        <div style="background:#fff;border:1px solid #dfd8cc;border-radius:7px;padding:8px 10px;font-size:11.5px;color:#475569;">
                            <div>項目：<strong>${escapeHtml(item.item || '')}</strong></div>
                            <div>原預估：<span class="mono">${escapeHtml(item.estimatedDate || item.date || '')}</span> ／ <strong class="mono">$${Math.abs(Math.round(Number(item.estimatedAmount || item.amount) || 0)).toLocaleString()}</strong></div>
                        </div>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                            <div>
                                <label for="s04S09ActDate" style="display:block;font-weight:700;margin-bottom:4px;">實際發生日期</label>
                                <input type="date" id="s04S09ActDate" value="${escapeHtml(defaultDate)}" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;font-family:monospace;font-size:12.5px;" />
                            </div>
                            <div>
                                <label for="s04S09ActAmt" style="display:block;font-weight:700;margin-bottom:4px;">實際扣款金額 (元)</label>
                                <input type="number" id="s04S09ActAmt" value="${defaultAmt}" min="1" step="1" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;font-family:monospace;font-size:12.5px;font-weight:700;text-align:right;" />
                            </div>
                        </div>
                        <div style="font-size:11px;color:#64748b;line-height:1.45;">
                            💡 若實際日期跨月或跨年，系統將自動把原預估從舊月份原地搬移至新月份並標記「SYS_09 實績＋手動鎖定」。
                        </div>
                    </div>
                    <div style="padding:10px 15px;background:#f1ede6;border-top:1px solid #dfd8cc;display:flex;justify-content:flex-end;gap:8px;">
                        <button type="button" id="s04S09ActCancel" class="btn" style="background:#fff;color:#334155;border:1px solid #cbd5e1;">取消</button>
                        <button type="button" id="s04S09ActConfirm" class="btn" style="background:#2d6a4f;color:#fff;">✅ 確認轉為實績</button>
                    </div>
                </div>
            `;
            backdrop.style.display = 'flex';
            const close = () => { backdrop.style.display = 'none'; };
            document.getElementById('s04S09ActCloseX').onclick = close;
            document.getElementById('s04S09ActCancel').onclick = close;
            document.getElementById('s04S09ActConfirm').onclick = () => {
                const actDate = String(document.getElementById('s04S09ActDate').value || '').trim();
                const actAmt = Math.round(Number(document.getElementById('s04S09ActAmt').value) || 0);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(actDate) || actAmt <= 0) {
                    showToast('請輸入有效的實際日期與大於 0 的金額！', 'error');
                    return;
                }
                const targetYm = actDate.slice(0, 7);
                const targetCoord = billingYmToCellCoord(targetYm);
                if (!targetCoord) {
                    showToast('目標日期超出 SYS_04 99 年範圍！', 'error');
                    return;
                }
                const srcMatch = sourceKey.match(/^Y(\d+)_M(\d+)_(.+)$/);
                if (!srcMatch) return;
                if (isMonthClosedForBucket(bucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10)) ||
                    isMonthClosedForBucket(bucket, targetCoord.yIdx, targetCoord.mIdx)) {
                    showToast('🔒 原始月份或目標月份已「結帳」鎖定，無法搬移轉正！', 'error');
                    return;
                }
                const targetKey = `Y${targetCoord.yIdx}_M${targetCoord.mIdx}_${srcMatch[3]}`;
                pushHistory();
                const updated = Object.assign({}, item, {
                    date: actDate,
                    billingMonth: targetYm,
                    amount: actAmt,
                    item: String(item.item || '').replace(/\s*\(預估\)$/, ' (實績)'),
                    syncStatus: 'actual',
                    manualLocked: true,
                    estimatedDate: item.estimatedDate || item.date || actDate,
                    estimatedAmount: item.estimatedAmount || item.amount || actAmt
                });
                if (targetKey === sourceKey) {
                    bDetails[sourceKey][idx] = updated;
                } else {
                    bDetails[sourceKey].splice(idx, 1);
                    if (bDetails[sourceKey].length === 0) delete bDetails[sourceKey];
                    if (!bDetails[targetKey]) bDetails[targetKey] = [];
                    bDetails[targetKey].push(updated);
                }
                if (lid === activeLedgerId) detailsData = bDetails;
                close();
                renderDetailList();
                calculateAndRender();
                saveToLocalStorage(true);
                showToast(`✅ 已轉為實績並鎖定（${actDate} · $${actAmt.toLocaleString()}）`, 'success', 2400);
            };
        }

        async function openSys09InterestActualModalFromSys04(sourceKey, idx, ledgerId) {
            syncActiveLedgerToStore();
            const lid = ledgerId || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const bDetails = bucket.detailsData || {};
            const arr = bDetails[sourceKey];
            if (!Array.isArray(arr) || !arr[idx]) return;
            const item = arr[idx];
            const intRef = parseSys09InterestRef(item.sourceRef);
            if (!intRef) return;

            const freshSys09 = await loadSys09StateForRepayModal();
            const startYrVal = String(document.getElementById('startYear')?.value || new Date().getFullYear());
            const workSys04 = (lid === 'default')
                ? { startYear: startYrVal, detailsData: bucket.detailsData, closedMonths: bucket.closedMonths }
                : { startYear: startYrVal, detailsData: {}, closedMonths: {}, multiLedger: { ledgers: [{ id: lid, syncToExternal: true }], extraLedgersData: { [lid]: { detailsData: bucket.detailsData, closedMonths: bucket.closedMonths } } } };

            const snap = (freshSys09 && window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.getPeriodSnapshotForSys04 === 'function')
                ? window.Sys09Sys04Sync.getPeriodSnapshotForSys04(freshSys09, workSys04, intRef.loanId, intRef.cycleNum)
                : null;

            let backdrop = document.getElementById('sys04Sys09ActualModal');
            if (!backdrop) {
                backdrop = document.createElement('div');
                backdrop.id = 'sys04Sys09ActualModal';
                backdrop.style.cssText = 'position:fixed;inset:0;z-index:10050;background:rgba(15,23,18,0.56);display:flex;align-items:center;justify-content:center;padding:16px;';
                document.body.appendChild(backdrop);
            }

            const origEstDate = item.estimatedDate || item.date || (snap && snap.estDate) || new Date().toISOString().slice(0, 10);
            const origEstAmt = Math.abs(Math.round(Number(item.estimatedAmount || item.amount || (snap && snap.estInterest)) || 0));
            const defaultDate = item.date || origEstDate;
            const defaultAmt = Math.abs(Math.round(Number(item.amount) || origEstAmt || 0));
            const defaultBal = (snap && isFinite(snap.estBalance)) ? Math.max(0, Math.round(snap.estBalance)) : 0;
            const headerDesc = snap
                ? `${snap.loanTitle}・${snap.phaseLabel}｜原預估 ${origEstDate} / $${origEstAmt.toLocaleString()}`
                : `${item.item || '質押利息'}｜原預估 ${origEstDate} / $${origEstAmt.toLocaleString()}`;

            backdrop.innerHTML = `
                <div style="width:min(480px,100%);background:#fffdf9;border:1.5px solid #d3ccc0;border-radius:12px;box-shadow:0 18px 40px rgba(15,23,18,0.28);overflow:hidden;color:#1f2937;" role="dialog" aria-modal="true" aria-label="確認質押繳息實績並回寫 SYS_09">
                    <div style="padding:12px 16px;background:#222e27;color:#ffffff;display:flex;align-items:center;justify-content:space-between;">
                        <strong style="font-size:13.5px;">🧾 確認質押繳息實績並回寫 SYS_09</strong>
                        <button type="button" id="s04S09IntCloseX" style="background:none;border:none;color:#ffffff;font-size:18px;cursor:pointer;">&times;</button>
                    </div>
                    <div style="padding:14px 16px;font-size:12.5px;display:flex;flex-direction:column;gap:11px;">
                        <div id="s04S09IntOrigInfo" style="background:#eef2ef;border:1px solid #86b59c;border-radius:8px;padding:9px 11px;font-size:12px;color:#1f4d36;font-weight:700;line-height:1.5;">
                            ${escapeHtml(headerDesc)}
                        </div>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                            <div>
                                <label for="s04S09IntActDate" style="display:block;font-weight:700;color:#1f2937;margin-bottom:4px;">實際展延／繳息日期</label>
                                <input type="date" id="s04S09IntActDate" value="${escapeHtml(defaultDate)}" style="width:100%;padding:7px 9px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12.5px;" />
                            </div>
                            <div>
                                <label for="s04S09IntActAmt" style="display:block;font-weight:700;color:#1f2937;margin-bottom:4px;">實際利息金額 (元)</label>
                                <input type="number" id="s04S09IntActAmt" value="${defaultAmt}" min="1" step="1" style="width:100%;padding:7px 9px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12.5px;font-weight:700;text-align:right;" />
                            </div>
                        </div>
                        <div>
                            <label for="s04S09IntActBal" style="display:block;font-weight:700;color:#1f2937;margin-bottom:4px;">實際質押餘額 (元)</label>
                            <input type="number" id="s04S09IntActBal" value="${defaultBal}" min="0" step="1" style="width:100%;padding:7px 9px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12.5px;font-weight:700;text-align:right;" />
                            <div style="font-size:11px;color:#475569;margin-top:3px;">自動帶入當期剩餘質押淨借款，可依對帳單檢視或微調。</div>
                        </div>
                        <div style="font-size:11.5px;color:#334155;background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;padding:8px 10px;line-height:1.5;">
                            ✓ 確認後將精準回寫至 <strong>SYS_09</strong> 對應期別（嚴格保留原券商備註），並以實際日期重新起算後續所有 <strong>+180 天</strong> 展延／換約預估日期（跨月自動搬移無重複）。
                        </div>
                    </div>
                    <div style="padding:10px 16px;background:#f4f1ea;border-top:1px solid #dfd8cc;display:flex;justify-content:flex-end;gap:8px;">
                        <button type="button" id="s04S09IntCancel" class="btn" style="background:#ffffff;color:#1f2937;border:1px solid #cbd5e1;">取消</button>
                        <button type="button" id="s04S09IntConfirm" class="btn" style="background:#1f5c44;color:#ffffff;border:1px solid #164432;font-weight:700;">✅ 確認入帳並回寫 SYS_09</button>
                    </div>
                </div>
            `;
            backdrop.style.display = 'flex';
            const close = () => { backdrop.style.display = 'none'; };
            document.getElementById('s04S09IntCloseX').onclick = close;
            document.getElementById('s04S09IntCancel').onclick = close;
            backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

            document.getElementById('s04S09IntConfirm').onclick = async () => {
                const actDate = String(document.getElementById('s04S09IntActDate').value || '').trim();
                const actAmt = Math.round(Number(document.getElementById('s04S09IntActAmt').value) || 0);
                const actBalRaw = String(document.getElementById('s04S09IntActBal').value || '').trim();
                const actBal = actBalRaw !== '' ? Math.max(0, Math.round(Number(actBalRaw) || 0)) : undefined;
                if (!/^\d{4}-\d{2}-\d{2}$/.test(actDate) || actAmt <= 0) {
                    showToast('請輸入有效的實際日期與大於 0 的利息金額！', 'error');
                    return;
                }
                const targetCoord = billingYmToCellCoord(actDate.slice(0, 7));
                if (!targetCoord) {
                    showToast('目標日期超出 SYS_04 99 年範圍！', 'error');
                    return;
                }
                const srcMatch = sourceKey.match(/^Y(\d+)_M(\d+)_/);
                if (srcMatch && (isMonthClosedForBucket(bucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10)) ||
                    isMonthClosedForBucket(bucket, targetCoord.yIdx, targetCoord.mIdx))) {
                    showToast('🔒 原始月份或目標月份已「結帳」鎖定，無法入帳！', 'error');
                    return;
                }
                pushHistory();
                close();
                await syncSys09InterestEditOrDeleteFromSys04({
                    action: 'actual',
                    loanId: intRef.loanId,
                    cycleNum: intRef.cycleNum,
                    date: actDate,
                    amount: actAmt,
                    actualBalance: actBal,
                    ledgerId: lid
                });
            };
        }

        function readSys09NativeIdbRaw(key, timeoutMs = 2500) {
            return new Promise((resolve) => {
                if (typeof indexedDB === 'undefined') { resolve(null); return; }
                let settled = false;
                let dbRef = null;
                const done = (v) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    try { if (dbRef) dbRef.close(); } catch (e) {}
                    resolve(v);
                };
                const timer = setTimeout(() => done(null), timeoutMs);
                try {
                    const req = indexedDB.open('LifeStyleArchitectureDB');
                    req.onerror = () => done(null);
                    req.onblocked = () => done(null);
                    req.onsuccess = () => {
                        dbRef = req.result;
                        if (!dbRef || !dbRef.objectStoreNames || !dbRef.objectStoreNames.contains('financial_modules_store')) {
                            done(null);
                            return;
                        }
                        try {
                            const tx = dbRef.transaction('financial_modules_store', 'readonly');
                            const getReq = tx.objectStore('financial_modules_store').get(key);
                            getReq.onsuccess = () => done(getReq.result !== undefined ? getReq.result : null);
                            getReq.onerror = () => done(null);
                            tx.onerror = () => done(null);
                        } catch (e) { done(null); }
                    };
                } catch (e) { done(null); }
            });
        }

        function writeSys09NativeIdbRaw(key, val, timeoutMs = 2500) {
            return new Promise((resolve) => {
                if (typeof indexedDB === 'undefined') { resolve(false); return; }
                let settled = false;
                let dbRef = null;
                const done = (ok) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    try { if (dbRef) dbRef.close(); } catch (e) {}
                    resolve(ok);
                };
                const timer = setTimeout(() => done(false), timeoutMs);
                try {
                    const req = indexedDB.open('LifeStyleArchitectureDB');
                    req.onerror = () => done(false);
                    req.onblocked = () => done(false);
                    req.onsuccess = () => {
                        dbRef = req.result;
                        if (!dbRef || !dbRef.objectStoreNames || !dbRef.objectStoreNames.contains('financial_modules_store')) {
                            done(false);
                            return;
                        }
                        try {
                            const tx = dbRef.transaction('financial_modules_store', 'readwrite');
                            tx.objectStore('financial_modules_store').put(val, key);
                            tx.oncomplete = () => done(true);
                            tx.onerror = () => done(false);
                        } catch (e) { done(false); }
                    };
                } catch (e) { done(false); }
            });
        }

        async function loadSys09StateForRepayModal() {
            const KEY = 'pledge_calculator_state_v8';
            let raw = null;
            try {
                if (window.AppStorage && typeof AppStorage.getItem === 'function') {
                    raw = await AppStorage.getItem(KEY);
                }
            } catch (e) {}
            if (raw === null || raw === undefined || raw === '') {
                try { raw = await readSys09NativeIdbRaw(KEY); } catch (e) {}
            }
            if (raw === null || raw === undefined || raw === '') {
                try { raw = localStorage.getItem(KEY); } catch (e) {}
            }
            if (!raw) return null;
            try {
                const parsed = (typeof raw === 'string') ? JSON.parse(raw) : raw;
                return (parsed && typeof parsed === 'object') ? parsed : null;
            } catch (e) {
                return null;
            }
        }

        async function saveSys09StateFromRepayModal(sys09State, sourceTag) {
            const KEY = 'pledge_calculator_state_v8';
            const syncAt = Date.now();
            sys09State._lastExternalSyncAt = syncAt;
            sys09State._lastExternalSyncSource = sourceTag || 'SYS_04_TO_SYS09_REPAY';
            const ser = JSON.stringify(sys09State);
            let idbOk = false;
            try {
                if (window.AppStorage && typeof AppStorage.setItem === 'function') {
                    await AppStorage.setItem(KEY, ser);
                    idbOk = true;
                }
            } catch (e) {}
            if (!idbOk) {
                try { idbOk = await writeSys09NativeIdbRaw(KEY, ser); } catch (e) {}
            }
            try {
                const isDual = !(window.AppStorage && typeof AppStorage.getDualWriteMode === 'function' && !AppStorage.getDualWriteMode());
                if (isDual || !idbOk) localStorage.setItem(KEY, ser);
            } catch (e) {}
            return syncAt;
        }

        async function syncSys09InterestPrepayEditOrDeleteFromSys04(opts) {
            const { action, loanId, prepayId, date, amount, itemText, ledgerId } = opts || {};
            const lid = ledgerId || activeLedgerId;
            syncActiveLedgerToStore();
            const bucket = getLedgerBucket(lid);
            ensureBuiltinDividendCategory();

            const freshSys09 = await loadSys09StateForRepayModal();
            const targetPledge = (freshSys09 && Array.isArray(freshSys09.pledges))
                ? freshSys09.pledges.find(p => String(p.id) === String(loanId))
                : null;
            if (!targetPledge || !Array.isArray(targetPledge.interestPrepayments)) {
                renderDetailList(); calculateAndRender(false); await saveToLocalStorage(true);
                showToast('⚠️ 找不到對應 SYS_09 預繳息紀錄，僅更新流水帳', 'info', 2400);
                return;
            }
            const idx = targetPledge.interestPrepayments.findIndex(x => String(x && x.id) === String(prepayId));
            if (idx < 0) {
                renderDetailList(); calculateAndRender(false); await saveToLocalStorage(true);
                showToast('⚠️ SYS_09 中已無該筆預繳息紀錄，僅更新流水帳', 'info', 2400);
                return;
            }
            if (action === 'delete') {
                targetPledge.interestPrepayments.splice(idx, 1);
            } else {
                const rec = targetPledge.interestPrepayments[idx];
                if (/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) rec.date = String(date).trim();
                const newAmt = Math.abs(Math.round(Number(amount) || 0));
                if (newAmt > 0) rec.amount = newAmt;
                if (typeof itemText === 'string' && itemText.trim()) {
                    const parts = itemText.split('·');
                    const tail = parts.length >= 3 ? parts.slice(2).join('·').trim() : itemText.trim();
                    if (tail) rec.note = tail;
                }
            }

            await saveSys09StateFromRepayModal(freshSys09, 'SYS_04_TO_SYS09_INT_PREPAY');

            const startYrVal = String(document.getElementById('startYear')?.value || new Date().getFullYear());
            const buildWorkSys04 = () => (lid === 'default'
                ? { startYear: startYrVal, detailsData: bucket.detailsData, closedMonths: bucket.closedMonths, customCategoryList }
                : {
                    startYear: startYrVal, detailsData: {}, closedMonths: {}, customCategoryList,
                    multiLedger: {
                        ledgers: [{ id: lid, syncToExternal: true }],
                        extraLedgersData: { [lid]: { detailsData: bucket.detailsData, closedMonths: bucket.closedMonths } }
                    }
                });

            if (window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.syncFromExternalSys09State === 'function') {
                const isAutoOn = !!(freshSys09 && freshSys09.sys04SyncConfig && freshSys09.sys04SyncConfig.syncToSys04Enabled);
                const syncStateClone = isAutoOn
                    ? freshSys09
                    : Object.assign({}, freshSys09, {
                        sys04SyncConfig: Object.assign({}, freshSys09.sys04SyncConfig || {}, {
                            syncToSys04Enabled: true, syncInterest: true, autoForecast180Enabled: true
                        })
                    });
                window.Sys09Sys04Sync.syncFromExternalSys09State(syncStateClone, buildWorkSys04(), { conflictStrategy: 'append' });
            }

            if (lid === activeLedgerId) detailsData = bucket.detailsData;
            syncActiveLedgerToStore();
            renderDetailList();
            calculateAndRender(false);
            await saveToLocalStorage(true);
            if (document.getElementById('globalSearchModal')?.style.display === 'flex') runGlobalSearch(true);
            showToast(
                action === 'delete'
                    ? '✅ 已刪除預繳息並同步回寫 SYS_09，該期到期尾款已自動加回還原'
                    : '✅ 已更新預繳息並同步回寫 SYS_09，該期到期尾款已即時重算',
                'success',
                3400
            );
        }

        async function openSys09LinkedInterestModalFromSys04() {
            syncActiveLedgerToStore();
            if (isMonthClosed(currentActiveYear, currentActiveMonth)) {
                showToast('🔒 本月已「結帳」鎖定，無法入帳！', 'error');
                return;
            }
            const sys09State = await loadSys09StateForRepayModal();
            const pledges = (sys09State && Array.isArray(sys09State.pledges))
                ? sys09State.pledges.filter(p => p && p.id)
                : [];
            if (pledges.length === 0) {
                showToast('⚠️ 尚未在 SYS_09 建立任何質押合約，請先至 SYS_09 新增合約。', 'error', 3200);
                return;
            }

            const lid = activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const startYrVal = String(document.getElementById('startYear')?.value || new Date().getFullYear());
            const buildWorkSys04 = () => (lid === 'default'
                ? { startYear: startYrVal, detailsData: bucket.detailsData, closedMonths: bucket.closedMonths, customCategoryList }
                : {
                    startYear: startYrVal, detailsData: {}, closedMonths: {}, customCategoryList,
                    multiLedger: {
                        ledgers: [{ id: lid, syncToExternal: true }],
                        extraLedgersData: { [lid]: { detailsData: bucket.detailsData, closedMonths: bucket.closedMonths } }
                    }
                });

            const cellYm = cellCoordToBillingYm(currentActiveYear, currentActiveMonth);
            const todayStr = new Date().toISOString().slice(0, 10);
            const defaultDate = todayStr.startsWith(cellYm) ? todayStr : `${cellYm}-01`;

            let backdrop = document.getElementById('sys04Sys09LinkedInterestModal');
            if (!backdrop) {
                backdrop = document.createElement('div');
                backdrop.id = 'sys04Sys09LinkedInterestModal';
                backdrop.style.cssText = 'position:fixed;inset:0;z-index:10065;background:rgba(15,23,18,0.58);display:flex;align-items:center;justify-content:center;padding:16px;';
                document.body.appendChild(backdrop);
            }

            const loanOpts = pledges.map(p => {
                const ttl = (p.title && String(p.title).trim()) ? String(p.title).trim() : String(p.id);
                const rate = Number(p.rate) || 0;
                return `<option value="${escapeHtml(String(p.id))}">${escapeHtml(ttl)}（利率 ${rate.toFixed(2)}%）</option>`;
            }).join('');

            backdrop.innerHTML = `
                <div style="width:min(520px,100%);max-height:92vh;overflow-y:auto;background:#fffdf9;border:1.5px solid #d3ccc0;border-radius:12px;box-shadow:0 20px 44px rgba(15,23,18,0.32);color:#1f2937;" role="dialog" aria-modal="true" aria-label="連動 SYS_09 繳息與提前展延">
                    <div style="padding:12px 16px;background:#222e27;color:#ffffff;display:flex;align-items:center;justify-content:space-between;">
                        <strong style="font-size:13.5px;">💰 連動 SYS_09 繳息／提前展延（雙向即時重算）</strong>
                        <button type="button" id="s04S09IntCloseX" style="background:none;border:none;color:#ffffff;font-size:18px;cursor:pointer;">&times;</button>
                    </div>
                    <div style="padding:14px 16px;display:flex;flex-direction:column;gap:11px;font-size:12.5px;">
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                            <button type="button" id="s04S09IntTabPrepay" style="padding:8px 10px;border-radius:8px;border:2px solid #1f5c44;background:#eef2ef;color:#1f4d36;font-size:12px;font-weight:800;cursor:pointer;text-align:left;">
                                <div>💰 期中預繳／部分繳息</div>
                                <div style="font-size:10.5px;font-weight:600;color:#3b5245;margin-top:2px;">到期日不變・自動扣抵到期尾款</div>
                            </button>
                            <button type="button" id="s04S09IntTabRollover" style="padding:8px 10px;border-radius:8px;border:1.5px solid #cbd5e1;background:#ffffff;color:#334155;font-size:12px;font-weight:800;cursor:pointer;text-align:left;">
                                <div>⚡ 提前展延／換約結息</div>
                                <div style="font-size:10.5px;font-weight:600;color:#64748b;margin-top:2px;">結清截至今日息・後續順延 180 天</div>
                            </button>
                        </div>

                        <div style="display:grid;grid-template-columns:1.3fr 1fr;gap:9px;">
                            <div>
                                <label for="s04S09IntLoanSel" style="display:block;font-weight:700;margin-bottom:4px;">選擇質押合約</label>
                                <select id="s04S09IntLoanSel" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-size:12.5px;font-weight:600;">${loanOpts}</select>
                            </div>
                            <div>
                                <label for="s04S09IntDate" style="display:block;font-weight:700;margin-bottom:4px;">實際繳息／展延日期</label>
                                <input type="date" id="s04S09IntDate" value="${escapeHtml(defaultDate)}" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12.5px;" />
                            </div>
                        </div>

                        <div id="s04S09IntLiveCard" style="padding:10px 12px;border-radius:8px;background:#f4f7f5;border:1px solid #86b59c;font-size:11.5px;line-height:1.6;color:#1f4d36;"></div>

                        <div style="display:grid;grid-template-columns:1fr 1.2fr;gap:9px;">
                            <div>
                                <label for="s04S09IntAmt" style="display:block;font-weight:700;margin-bottom:4px;">本次實際繳息金額 (元)</label>
                                <input type="number" id="s04S09IntAmt" min="1" step="1" placeholder="輸入金額" style="width:100%;padding:7px 9px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:13px;font-weight:800;text-align:right;" />
                            </div>
                            <div id="s04S09IntNoteWrap">
                                <label for="s04S09IntNote" style="display:block;font-weight:700;margin-bottom:4px;">備註（選填）</label>
                                <input type="text" id="s04S09IntNote" value="期中預繳利息" maxlength="36" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-size:12.5px;" />
                            </div>
                        </div>

                        <div id="s04S09IntQuickNotes" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;">
                            <span style="color:#475569;font-weight:700;">快捷備註：</span>
                            <button type="button" class="s04-int-qnote" data-note="期中預繳利息" style="padding:2px 8px;border-radius:999px;border:1px solid #86b59c;background:#ffffff;color:#1f4d36;font-weight:700;cursor:pointer;">期中預繳利息</button>
                            <button type="button" class="s04-int-qnote" data-note="部分還本隨付利息" style="padding:2px 8px;border-radius:999px;border:1px solid #86b59c;background:#ffffff;color:#1f4d36;font-weight:700;cursor:pointer;">部分還本隨付利息</button>
                        </div>

                        <div id="s04S09IntAfterPreview" style="padding:8px 11px;border-radius:7px;background:#fffbeb;border:1px solid #fcd34d;color:#78350f;font-size:11.5px;font-weight:700;line-height:1.5;"></div>
                    </div>
                    <div style="padding:10px 16px;background:#f4f1ea;border-top:1px solid #dfd8cc;display:flex;justify-content:flex-end;gap:8px;">
                        <button type="button" id="s04S09IntCancel" style="padding:6px 14px;border-radius:7px;border:1px solid #cbd5e1;background:#ffffff;color:#1f2937;font-size:12px;font-weight:700;cursor:pointer;">取消</button>
                        <button type="button" id="s04S09IntConfirm" style="padding:6px 16px;border-radius:7px;border:1px solid #164432;background:#1f5c44;color:#ffffff;font-size:12px;font-weight:700;cursor:pointer;">✅ 確認入帳並雙向同步 SYS_09</button>
                    </div>
                </div>
            `;
            backdrop.style.display = 'flex';

            let activeMode = 'prepay'; // 'prepay' | 'rollover'
            let currentEst = null;

            const tabPrepay = document.getElementById('s04S09IntTabPrepay');
            const tabRollover = document.getElementById('s04S09IntTabRollover');
            const loanSel = document.getElementById('s04S09IntLoanSel');
            const dateInp = document.getElementById('s04S09IntDate');
            const amtInp = document.getElementById('s04S09IntAmt');
            const noteInp = document.getElementById('s04S09IntNote');
            const noteWrap = document.getElementById('s04S09IntNoteWrap');
            const quickNotes = document.getElementById('s04S09IntQuickNotes');
            const liveCard = document.getElementById('s04S09IntLiveCard');
            const afterPrev = document.getElementById('s04S09IntAfterPreview');

            const applyTabStyle = () => {
                const isPre = activeMode === 'prepay';
                tabPrepay.style.border = isPre ? '2px solid #1f5c44' : '1.5px solid #cbd5e1';
                tabPrepay.style.background = isPre ? '#eef2ef' : '#ffffff';
                tabPrepay.style.color = isPre ? '#1f4d36' : '#334155';
                tabRollover.style.border = !isPre ? '2px solid #1f5c44' : '1.5px solid #cbd5e1';
                tabRollover.style.background = !isPre ? '#eef2ef' : '#ffffff';
                tabRollover.style.color = !isPre ? '#1f4d36' : '#334155';
                noteWrap.style.display = isPre ? 'block' : 'none';
                quickNotes.style.display = isPre ? 'flex' : 'none';
            };

            const refreshPreview = (autoFillAmt) => {
                const pid = String(loanSel.value || '');
                const dt = String(dateInp.value || defaultDate).trim();
                const workS04 = buildWorkSys04();
                let est = null;
                if (window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.findActiveCycleForLoanAtDate === 'function' && typeof window.Sys09Sys04Sync.estimateAccruedInterestAtDate === 'function') {
                    const cNum = window.Sys09Sys04Sync.findActiveCycleForLoanAtDate(sys09State, workS04, pid, dt);
                    if (cNum) est = window.Sys09Sys04Sync.estimateAccruedInterestAtDate(sys09State, workS04, pid, cNum, dt);
                }
                currentEst = est;
                if (!est) {
                    liveCard.innerHTML = '⚠️ 無法取得該合約計息週期，請確認 SYS_09 合約設定。';
                    afterPrev.innerHTML = '';
                    return;
                }
                if (autoFillAmt) {
                    amtInp.value = activeMode === 'rollover'
                        ? (est.remainingAtDate > 0 ? est.remainingAtDate : est.grossAccruedAtDate)
                        : (est.remainingAtMaturity > 0 ? Math.min(10000, est.remainingAtMaturity) : '');
                }
                const enteredAmt = Math.max(0, Math.round(Number(amtInp.value) || 0));
                if (activeMode === 'prepay') {
                    liveCard.innerHTML = `
                        <div><strong>歸屬週期：</strong>${escapeHtml(est.phaseLabel)}（起息 <span class="mono">${escapeHtml(est.prevDate)}</span> ～ 到期 <span class="mono">${escapeHtml(est.estDate)}</span>，到期日不變）</div>
                        <div><strong>本期預估總息：</strong><span class="mono">$${est.fullGrossEstInterest.toLocaleString()}</span> ｜ <strong>已預繳：</strong><span class="mono">$${est.prepaidTotal.toLocaleString()}</span> ｜ <strong>目前到期尾款：</strong><span class="mono" style="color:#b8334a;">$${est.remainingAtMaturity.toLocaleString()}</span></div>
                    `;
                    const nextRem = Math.max(0, est.remainingAtMaturity - enteredAmt);
                    afterPrev.innerHTML = enteredAmt > 0
                        ? (nextRem === 0
                            ? `✅ 本次預繳 $${enteredAmt.toLocaleString()} 後，${escapeHtml(est.estDate)} 到期預估尾款將<strong>歸零結清（$0）</strong>，不會重複扣款！`
                            : `📊 本次預繳 $${enteredAmt.toLocaleString()} 後，${escapeHtml(est.estDate)} 到期預估尾款將自動降為 <strong class="mono">$${nextRem.toLocaleString()}</strong>（並標註已扣預繳）。`)
                        : '請輸入本次預繳利息金額，系統將自動扣抵該期到期月之預估尾款。';
                } else {
                    const nextRollDate = (window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.calcNextDateBySys09Rule === 'function')
                        ? window.Sys09Sys04Sync.calcNextDateBySys09Rule(dt, sys09State.scheduleRule || { dayMode: 'inclusive', weekendRule: 'prev_biz' })
                        : '';
                    liveCard.innerHTML = `
                        <div><strong>提前結算週期：</strong>${escapeHtml(est.phaseLabel)}（原定到期 <span class="mono">${escapeHtml(est.estDate)}</span>・原 ${est.fullEstDays} 天）</div>
                        <div><strong>截至 <span class="mono">${escapeHtml(dt)}</span> 計息天數：</strong><span class="mono">${est.daysElapsed}</span> 天 ｜ 累計應計息 <span class="mono">$${est.grossAccruedAtDate.toLocaleString()}</span>${est.prepaidTotal > 0 ? ` − 已預繳 <span class="mono">$${est.prepaidTotal.toLocaleString()}</span> ＝ <strong>建議補繳 <span class="mono">$${est.remainingAtDate.toLocaleString()}</span></strong>` : ''}</div>
                    `;
                    afterPrev.innerHTML = `⚡ 確認後將把 ${escapeHtml(est.phaseLabel)} 轉為實績並移至 <strong class="mono">${escapeHtml(dt)}</strong>，下一次展延／換約日將自動重算為 <strong class="mono">${escapeHtml(nextRollDate || '新日期 +180 天')}</strong>（後續所有期數同步順延）。`;
                }
            };

            applyTabStyle();
            refreshPreview(true);

            tabPrepay.onclick = () => { activeMode = 'prepay'; applyTabStyle(); refreshPreview(true); };
            tabRollover.onclick = () => { activeMode = 'rollover'; applyTabStyle(); refreshPreview(true); };
            loanSel.onchange = () => refreshPreview(true);
            dateInp.onchange = () => refreshPreview(true);
            amtInp.oninput = () => refreshPreview(false);
            backdrop.querySelectorAll('.s04-int-qnote').forEach(b => {
                b.onclick = () => { noteInp.value = b.getAttribute('data-note') || ''; };
            });

            const close = () => { backdrop.style.display = 'none'; };
            document.getElementById('s04S09IntCloseX').onclick = close;
            document.getElementById('s04S09IntCancel').onclick = close;
            backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

            document.getElementById('s04S09IntConfirm').onclick = async () => {
                const chosenLoanId = String(loanSel.value || '').trim();
                const actDate = String(dateInp.value || '').trim();
                const actAmt = Math.round(Number(amtInp.value) || 0);
                if (!chosenLoanId || !/^\d{4}-\d{2}-\d{2}$/.test(actDate) || actAmt <= 0 || !currentEst) {
                    showToast('請確認合約、實際日期與大於 0 的繳息金額！', 'error');
                    return;
                }
                const targetYm = actDate.slice(0, 7);
                const targetCoord = billingYmToCellCoord(targetYm);
                if (!targetCoord) {
                    showToast('目標日期超出 SYS_04 99 年範圍！', 'error');
                    return;
                }
                if (isMonthClosedForBucket(bucket, targetCoord.yIdx, targetCoord.mIdx)) {
                    showToast(`🔒 目標月份（${targetYm}）已「結帳」鎖定，無法入帳！`, 'error');
                    return;
                }

                if (activeMode === 'rollover') {
                    close();
                    pushHistory();
                    await syncSys09InterestEditOrDeleteFromSys04({
                        action: 'actual',
                        loanId: chosenLoanId,
                        cycleNum: currentEst.cycleNum,
                        date: actDate,
                        amount: actAmt,
                        actualBalance: currentEst.endBalanceAtDate,
                        ledgerId: lid
                    });
                    return;
                }

                // 模式二：期中預繳／部分繳息
                const freshSys09 = await loadSys09StateForRepayModal();
                const targetPledge = freshSys09 && Array.isArray(freshSys09.pledges)
                    ? freshSys09.pledges.find(p => String(p.id) === chosenLoanId)
                    : null;
                if (!targetPledge) {
                    showToast('❌ 在 SYS_09 中找不到選定的質押合約！', 'error');
                    return;
                }
                if (!Array.isArray(targetPledge.interestPrepayments)) targetPledge.interestPrepayments = [];
                const newPrepayId = 'ip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
                const noteText = String(noteInp.value || '').trim() || '期中預繳利息';
                targetPledge.interestPrepayments.push({
                    id: newPrepayId,
                    cycleNum: currentEst.cycleNum,
                    date: actDate,
                    amount: actAmt,
                    note: noteText,
                    fromSys04Actual: true
                });
                await saveSys09StateFromRepayModal(freshSys09, 'SYS_04_TO_SYS09_INT_PREPAY');

                pushHistory();
                ensureBuiltinDividendCategory();
                const newRef = `SYS_09:${chosenLoanId}:interestPrepay:${newPrepayId}`;
                const workS04 = buildWorkSys04();
                if (window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.syncFromExternalSys09State === 'function') {
                    const isAutoOn = !!(freshSys09 && freshSys09.sys04SyncConfig && freshSys09.sys04SyncConfig.syncToSys04Enabled);
                    const syncStateClone = isAutoOn
                        ? freshSys09
                        : Object.assign({}, freshSys09, {
                            sys04SyncConfig: Object.assign({}, freshSys09.sys04SyncConfig || {}, {
                                syncToSys04Enabled: true, syncInterest: true, autoForecast180Enabled: true
                            })
                        });
                    window.Sys09Sys04Sync.syncFromExternalSys09State(syncStateClone, workS04, { conflictStrategy: 'append' });
                }

                // 防呆保底：確保預繳息實績必定寫入目標月 Cat11
                if (!findSys09RefInBucket(bucket, newRef)) {
                    const targetKey = `Y${targetCoord.yIdx}_M${targetCoord.mIdx}_Cat11`;
                    if (!bucket.detailsData[targetKey]) bucket.detailsData[targetKey] = [];
                    bucket.detailsData[targetKey].push({
                        date: actDate,
                        billingMonth: targetYm,
                        category: '質押利息還款',
                        item: `【質押預繳息】${currentEst.loanTitle} · ${currentEst.phaseLabel} · ${noteText}`,
                        amount: actAmt,
                        paymentMethod: 'cash',
                        sourceRef: newRef,
                        syncStatus: 'actual',
                        estimatedDate: actDate,
                        estimatedAmount: actAmt
                    });
                }

                if (lid === activeLedgerId) detailsData = bucket.detailsData;
                syncActiveLedgerToStore();
                close();
                renderDetailList();
                calculateAndRender(false);
                await saveToLocalStorage(true);
                const nextRem = Math.max(0, currentEst.remainingAtMaturity - actAmt);
                showToast(`✅ 已記錄預繳息 $${actAmt.toLocaleString()} 並同步 SYS_09，${currentEst.estDate} 到期尾款已降為 $${nextRem.toLocaleString()}`, 'success', 3800);
            };
        }

        async function openSys09LinkedRepayModalFromSys04() {
            if (getCurrentActiveCatIdx() !== 13) return;
            if (isMonthClosed(currentActiveYear, currentActiveMonth)) {
                showToast('🔒 本月已結帳，解除結帳後方可入帳！', 'error', 2600);
                return;
            }
            return openSys09RepayActualModalCore({
                mode: 'create',
                yIdx: currentActiveYear,
                mIdx: currentActiveMonth,
                ledgerId: activeLedgerId
            });
        }

        async function openSys09RepayActualModalFromSys04(sourceKey, idx, ledgerId) {
            return openSys09RepayActualModalCore({
                mode: 'convert',
                sourceKey,
                idx,
                ledgerId
            });
        }

        async function openSys09RepayActualModalCore(opts) {
            const mode = (opts && opts.mode === 'create') ? 'create' : 'convert';
            syncActiveLedgerToStore();
            const lid = (opts && opts.ledgerId) || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            if (!bucket.detailsData) bucket.detailsData = {};
            const bDetails = bucket.detailsData;

            let sourceKey = opts && opts.sourceKey ? opts.sourceKey : '';
            let idx = (opts && typeof opts.idx === 'number') ? opts.idx : -1;
            let item = null;
            if (mode === 'convert') {
                const arr = bDetails[sourceKey];
                if (!Array.isArray(arr) || !arr[idx]) return;
                item = arr[idx];
            }

            const sys09State = await loadSys09StateForRepayModal();
            const pledges = (sys09State && Array.isArray(sys09State.pledges)) ? sys09State.pledges : [];
            if (pledges.length === 0) {
                showToast('SYS_09 尚未建立質押合約，請先至 SYS_09 建立合約', 'warning', 3200);
                return;
            }

            // 推斷預設 loan.id
            let defaultLoanId = '';
            if (mode === 'convert' && item) {
                if (item.plannedLoanId && pledges.some(p => String(p.id) === String(item.plannedLoanId))) {
                    defaultLoanId = String(item.plannedLoanId);
                }
                if (!defaultLoanId && item.sourceRef) {
                    const mRef = String(item.sourceRef).match(/^SYS_09:([^:]+):repay:/);
                    if (mRef && pledges.some(p => String(p.id) === mRef[1])) defaultLoanId = mRef[1];
                }
                if (!defaultLoanId && item.item) {
                    const matched = pledges.find(p => p && p.title && String(item.item).includes(String(p.title)));
                    if (matched) defaultLoanId = String(matched.id);
                }
            }
            if (!defaultLoanId && pledges[0]) defaultLoanId = String(pledges[0].id);

            const buildLoanOptionLabel = (p) => {
                const borrow = Math.max(0, Number(p.borrow) || 0);
                const initRepay = Math.max(0, Number(p.repay) || 0);
                const recs = Array.isArray(p.repayRecords) ? p.repayRecords : [];
                const sumRecs = recs.reduce((s, r) => s + Math.max(0, Number(r && r.amount) || 0), 0);
                const netDebt = Math.max(0, Math.round(borrow - initRepay - sumRecs));
                const mktVal = (Array.isArray(p.items) ? p.items : []).reduce((s, it) => {
                    const sh = Math.max(0, Number(it && it.shares) || 0);
                    const pr = (Number(it && it.currentPrice) > 0) ? Number(it.currentPrice) : (Number(it && it.initPrice) || 0);
                    return s + sh * pr * 1000;
                }, 0);
                const ratioStr = netDebt > 0
                    ? `${((mktVal / netDebt) * 100).toFixed(1)}%`
                    : (mktVal > 0 ? '已還清' : '--');
                return `${p.title || p.id}（淨借款 $${netDebt.toLocaleString()} · 維持率 ${ratioStr}）`;
            };

            const todayStr = new Date().toISOString().slice(0, 10);
            const modalY = (opts && opts.yIdx) ? opts.yIdx : currentActiveYear;
            const modalM = (opts && typeof opts.mIdx === 'number') ? opts.mIdx : currentActiveMonth;
            const modalDefaultYm = cellCoordToBillingYm(modalY, modalM);

            const defaultDate = (mode === 'create')
                ? `${modalDefaultYm}-15`
                : (item.date || todayStr);
            const defaultAmt = (mode === 'create')
                ? ''
                : Math.abs(Math.round(Number(item.amount) || 0));
            const rawItemTxt = (mode === 'convert' && item)
                ? String(item.item || '').replace(/^【質押還本】/, '').replace(/\s*\(預估\)$/, '').trim()
                : '';
            const defaultNote = (mode === 'create')
                ? '主動還本'
                : (rawItemTxt ? rawItemTxt.split(' · ')[0].trim() : '股息主動還款');

            const modalHeading = (mode === 'create')
                ? '💰 新增質押還本並回寫 SYS_09'
                : '💰 確認質押還本入帳並回寫 SYS_09';
            const topInfoHtml = (mode === 'create')
                ? `<div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:7px;padding:8px 10px;font-size:11.5px;color:#166534;font-weight:600;">
                       此筆將直接寫入 SYS_09「單筆實際還款」，並與流水帳雙向即時同步。
                   </div>`
                : `<div style="background:#fff;border:1px solid #dfd8cc;border-radius:7px;padding:8px 10px;font-size:11.5px;color:#475569;">
                       <div>原預估項目：<strong>${escapeHtml(item.item || '')}</strong></div>
                       <div>原預估金額：<strong class="mono">$${Number(defaultAmt).toLocaleString()}</strong>（日期 <span class="mono">${escapeHtml(defaultDate)}</span>）</div>
                   </div>`;

            let backdrop = document.getElementById('sys04Sys09RepayActualModal');
            if (!backdrop) {
                backdrop = document.createElement('div');
                backdrop.id = 'sys04Sys09RepayActualModal';
                backdrop.style.cssText = 'position:fixed;inset:0;z-index:10055;background:rgba(15,23,18,0.56);display:flex;align-items:center;justify-content:center;padding:16px;';
                document.body.appendChild(backdrop);
            }

            const optionsHtml = pledges.map(p =>
                `<option value="${escapeHtml(String(p.id))}" ${String(p.id) === defaultLoanId ? 'selected' : ''}>${escapeHtml(buildLoanOptionLabel(p))}</option>`
            ).join('');

            backdrop.innerHTML = `
                <div style="width:min(490px,100%);background:#faf8f5;border:1.5px solid #d3ccc0;border-radius:10px;box-shadow:0 16px 36px rgba(15,23,18,0.28);overflow:hidden;color:#222e27;" role="dialog" aria-modal="true" aria-label="${escapeHtml(modalHeading)}">
                    <div style="padding:12px 15px;background:#2d3e34;color:#fff;display:flex;align-items:center;justify-content:space-between;">
                        <strong style="font-size:13.5px;">${escapeHtml(modalHeading)}</strong>
                        <button type="button" id="s04S09RepayCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                    </div>
                    <div style="padding:14px 15px;font-size:12.5px;display:flex;flex-direction:column;gap:10px;">
                        ${topInfoHtml}
                        <div>
                            <label for="s04S09RepayLoanSel" style="display:block;font-weight:700;margin-bottom:4px;">實際還款合約${mode === 'convert' ? '（可臨時改選其他質押合約）' : ''}</label>
                            <select id="s04S09RepayLoanSel" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;font-size:12.5px;font-weight:700;color:#222e27;">
                                ${optionsHtml}
                            </select>
                        </div>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                            <div>
                                <label for="s04S09RepayDate" style="display:block;font-weight:700;margin-bottom:4px;">實際還款日期</label>
                                <input type="date" id="s04S09RepayDate" value="${escapeHtml(defaultDate)}" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;font-family:monospace;font-size:12.5px;background:#fff;" />
                            </div>
                            <div>
                                <label for="s04S09RepayAmt" style="display:block;font-weight:700;margin-bottom:4px;">實際還款金額 (元)</label>
                                <input type="number" id="s04S09RepayAmt" value="${defaultAmt}" placeholder="請輸入正整數金額" min="1" step="1000" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;font-family:monospace;font-size:12.5px;font-weight:700;text-align:right;background:#fff;" />
                            </div>
                        </div>
                        <div>
                            <label for="s04S09RepayNote" style="display:block;font-weight:700;margin-bottom:4px;">備註（選填，同步寫入 SYS_09 單筆實際還款）</label>
                            <input type="text" id="s04S09RepayNote" value="${escapeHtml(defaultNote)}" placeholder="例如：主動還本" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:12.5px;background:#fff;" />
                        </div>
                        <div style="font-size:11px;color:#5e7568;line-height:1.5;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;padding:7px 9px;">
                            ✓ 確認後將自動回寫至 <strong>SYS_09</strong> 選定合約的「單筆實際還款」，並以「質押本金還款」分類寫入流水帳；若同月有定期還本預估將自動沖銷不重複記帳。
                        </div>
                    </div>
                    <div style="padding:10px 15px;background:#f1ede6;border-top:1px solid #dfd8cc;display:flex;justify-content:flex-end;gap:8px;">
                        <button type="button" id="s04S09RepayCancel" class="btn" style="background:#fff;color:#334155;border:1px solid #cbd5e1;">取消</button>
                        <button type="button" id="s04S09RepayConfirm" class="btn" style="background:#2d6a4f;color:#fff;font-weight:700;">✅ 確認入帳並回寫 SYS_09</button>
                    </div>
                </div>
            `;
            backdrop.style.display = 'flex';
            const close = () => { backdrop.style.display = 'none'; };
            document.getElementById('s04S09RepayCloseX').onclick = close;
            document.getElementById('s04S09RepayCancel').onclick = close;
            if (mode === 'create') {
                setTimeout(() => {
                    const amtEl = document.getElementById('s04S09RepayAmt');
                    if (amtEl) amtEl.focus();
                }, 40);
            }

            document.getElementById('s04S09RepayConfirm').onclick = async () => {
                const chosenLoanId = String(document.getElementById('s04S09RepayLoanSel').value || '').trim();
                const actDate = String(document.getElementById('s04S09RepayDate').value || '').trim();
                const rawAmtStr = String(document.getElementById('s04S09RepayAmt').value || '').trim();
                const rawAmtNum = Number(rawAmtStr);
                const actAmt = Number.isFinite(rawAmtNum) ? Math.round(rawAmtNum) : 0;
                const noteText = String(document.getElementById('s04S09RepayNote').value || '').trim() || (mode === 'create' ? '主動還本' : '股息主動還款');

                if (!chosenLoanId || !/^\d{4}-\d{2}-\d{2}$/.test(actDate) || !rawAmtStr || !Number.isFinite(rawAmtNum) || actAmt <= 0 || rawAmtNum !== actAmt) {
                    showToast('請確認合約、實際日期與正整數還款金額（須大於 0）！', 'error');
                    return;
                }
                const targetYm = actDate.slice(0, 7);
                const targetCoord = billingYmToCellCoord(targetYm);
                if (!targetCoord) {
                    showToast('目標日期超出 SYS_04 99 年範圍！', 'error');
                    return;
                }
                if (mode === 'convert') {
                    const srcMatch = sourceKey.match(/^Y(\d+)_M(\d+)_(.+)$/);
                    if (!srcMatch) return;
                    if (isMonthClosedForBucket(bucket, parseInt(srcMatch[1], 10), parseInt(srcMatch[2], 10)) ||
                        isMonthClosedForBucket(bucket, targetCoord.yIdx, targetCoord.mIdx)) {
                        showToast('🔒 原始月份或目標月份已「結帳」鎖定，無法入帳！', 'error');
                        return;
                    }
                } else {
                    if (isMonthClosedForBucket(bucket, targetCoord.yIdx, targetCoord.mIdx)) {
                        showToast(`🔒 目標月份（${targetYm}）已「結帳」鎖定，無法入帳！`, 'error');
                        return;
                    }
                }

                // 步驟 1：重新讀取最新 SYS_09 狀態並寫入新實績還款
                const freshSys09 = await loadSys09StateForRepayModal();
                const targetPledge = freshSys09 && Array.isArray(freshSys09.pledges)
                    ? freshSys09.pledges.find(p => String(p.id) === chosenLoanId)
                    : null;
                if (!targetPledge) {
                    showToast('❌ 在 SYS_09 中找不到選定的質押合約！', 'error');
                    return;
                }
                if (!Array.isArray(targetPledge.repayRecords)) targetPledge.repayRecords = [];
                const newRepayId = 'rr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
                targetPledge.repayRecords.push({
                    id: newRepayId,
                    date: actDate,
                    title: noteText,
                    amount: actAmt,
                    fromSys04Actual: true
                });
                const syncTs = await saveSys09StateFromRepayModal(freshSys09);

                // 步驟 2：寫回 SYS_04（同步開關開啟時呼叫共用引擎自動沖銷＋降息；未開啟或未命中時直接寫入 Cat13 確保立即生效）
                pushHistory();
                ensureBuiltinDividendCategory();
                const targetKey = `Y${targetCoord.yIdx}_M${targetCoord.mIdx}_Cat13`;
                const chosenTitle = targetPledge.title || chosenLoanId;
                const newRef = `SYS_09:${chosenLoanId}:repay:${newRepayId}`;
                const isSys09AutoSyncOn = !!(freshSys09 && freshSys09.sys04SyncConfig && freshSys09.sys04SyncConfig.syncToSys04Enabled);

                if (isSys09AutoSyncOn && window.Sys09Sys04Sync && typeof window.Sys09Sys04Sync.syncFromExternalSys09State === 'function') {
                    const startYrVal = String(document.getElementById('startYear')?.value || new Date().getFullYear());
                    const workSys04 = (lid === 'default')
                        ? { startYear: startYrVal, detailsData: bucket.detailsData, closedMonths: bucket.closedMonths }
                        : {
                            startYear: startYrVal,
                            detailsData: {},
                            closedMonths: {},
                            multiLedger: {
                                ledgers: [{ id: lid, syncToExternal: true }],
                                extraLedgersData: { [lid]: { detailsData: bucket.detailsData, closedMonths: bucket.closedMonths } }
                            }
                        };
                    window.Sys09Sys04Sync.syncFromExternalSys09State(freshSys09, workSys04, { conflictStrategy: 'append' });
                }

                // 防呆保底：若 SYS_09 自動同步關閉，或因 syncRepay 關閉／起始日篩選導致引擎未寫入，仍直接寫入目標月 Cat13
                const writtenRef = findSys09RefInBucket(bucket, newRef);
                if (!writtenRef) {
                    if (mode === 'convert' && Array.isArray(bDetails[sourceKey]) && bDetails[sourceKey][idx] === item) {
                        bDetails[sourceKey].splice(idx, 1);
                        if (bDetails[sourceKey].length === 0) delete bDetails[sourceKey];
                    }
                    upsertSys09RepayEntryDirectInBucket(bucket, {
                        date: actDate,
                        billingMonth: targetYm,
                        category: '質押本金還款',
                        item: `【質押還本】${chosenTitle}${noteText ? ` · ${noteText}` : ''}`,
                        amount: actAmt,
                        sourceRef: newRef,
                        sourceModule: 'SYS_09',
                        plannedLoanId: chosenLoanId,
                        syncStatus: 'actual',
                        manualLocked: false,
                        estimatedDate: actDate,
                        estimatedAmount: actAmt
                    });
                }

                if (lid === activeLedgerId) detailsData = bDetails;
                close();
                renderDetailList();
                calculateAndRender(false);
                await saveToLocalStorage(true);

                // 步驟 3：廣播喚醒開啟中的 SYS_09 即時無縫重載
                try {
                    if (typeof BroadcastChannel !== 'undefined') {
                        const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
                        ch.postMessage({ type: 'DATA_UPDATED', source: 'SYS_04_TO_SYS09_REPAY', syncAt: syncTs, timestamp: syncTs });
                        ch.close();
                    }
                } catch (e) {}

                const isCrossMonth = (mode === 'create') && (targetCoord.yIdx !== modalY || targetCoord.mIdx !== modalM);
                if (isCrossMonth) {
                    showToast(`✅ 已寫入目標月份 ${targetYm}「質押本金還款」$${actAmt.toLocaleString()} 並回寫 SYS_09「${chosenTitle}」，主表已同步更新`, 'success', 3400);
                } else {
                    showToast(`✅ 已回寫 SYS_09「${chosenTitle}」實績還款 $${actAmt.toLocaleString()}，並同步更新流水帳`, 'success', 3000);
                }
            };
        }

        function updatePasteButtonState() {
            const btnOverwrite = document.getElementById('btnPasteOverwrite');
            const btnAppend = document.getElementById('btnPasteAppend');
            if (!btnOverwrite && !btnAppend) return;
            if (isMonthClosed(currentActiveYear, currentActiveMonth)) {
                if (btnOverwrite) btnOverwrite.style.display = 'none';
                if (btnAppend) btnAppend.style.display = 'none';
                return;
            }
            if (cellClipboard && cellClipboard.length > 0) {
                const cnt = cellClipboard.length;
                if (btnOverwrite) {
                    btnOverwrite.style.display = 'inline-block';
                    btnOverwrite.innerHTML = `<i class="fa-solid fa-file-import"></i> 覆蓋貼上 (${cnt}筆)`;
                }
                if (btnAppend) {
                    btnAppend.style.display = 'inline-block';
                    btnAppend.innerHTML = `<i class="fa-regular fa-paste"></i> 附加貼上 (${cnt}筆)`;
                }
            } else {
                if (btnOverwrite) {
                    btnOverwrite.style.display = 'none';
                    btnOverwrite.innerHTML = `<i class="fa-solid fa-file-import"></i> 覆蓋貼上`;
                }
                if (btnAppend) {
                    btnAppend.style.display = 'none';
                    btnAppend.innerHTML = `<i class="fa-regular fa-paste"></i> 附加貼上`;
                }
            }
        }

        function closeModal() {
            document.getElementById('detailModal').style.display = 'none';
            if (window.Sys04DcaPlans && typeof Sys04DcaPlans.updateDetailModalToolbarButton === 'function') {
                Sys04DcaPlans.updateDetailModalToolbarButton('');
            }
            if (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.hideDetailModalControls === 'function') {
                Sys04NetWorthSync.hideDetailModalControls();
            }
            const debtSimBtnHide = document.getElementById('btnNwModalDebtSim');
            if (debtSimBtnHide) debtSimBtnHide.style.display = 'none';
            editingIndex = null;
            returnToSearchAfterEdit = false;
            if (document.getElementById('globalSearchModal').style.display === 'flex') {
                runGlobalSearch(true);
            }
        }

        function copySingleDetail(index) {
            const list = detailsData[currentActiveKey] || [];
            const item = list[index];
            if (!item) return;
            const cloned = JSON.parse(JSON.stringify(item));
            const matchCat = currentActiveKey ? currentActiveKey.match(/_Cat(\d+)$/) : null;
            if (matchCat) cloned._sourceCatIdx = matchCat[1];
            cellClipboard = [cloned];
            updatePasteButtonState();
            showToast(`已複製單筆：「${item.item || '未命名'}」 ($${Math.abs(Math.round(Number(item.amount) || 0)).toLocaleString()})`, 'success', 2400);
        }

        function copySingleDayItem(sourceKey, originalIdx, ledgerId) {
            syncActiveLedgerToStore();
            const lid = ledgerId || activeLedgerId;
            const bucket = getLedgerBucket(lid);
            const list = (bucket.detailsData && bucket.detailsData[sourceKey]) || [];
            const item = list[originalIdx];
            if (!item) return;
            const cloned = JSON.parse(JSON.stringify(item));
            const matchCat = sourceKey ? sourceKey.match(/_Cat(\d+)$/) : null;
            if (matchCat) cloned._sourceCatIdx = matchCat[1];
            cellClipboard = [cloned];
            updatePasteButtonState();
            showToast(`已複製單筆：「${item.item || '未命名'}」 ($${Math.abs(Math.round(Number(item.amount) || 0)).toLocaleString()})`, 'success', 2400);
        }

        function copyCellDetails() {
            if (currentActiveKey && currentActiveKey.startsWith('CAL_DAY_')) {
                const targetDate = currentActiveKey.replace('CAL_DAY_', '');
                const dayItems = [];
                for (let delta = -1; delta <= 1; delta++) {
                    let ty = currentActiveYear;
                    let tm = currentActiveMonth + delta;
                    if (tm < 0) { tm = 11; ty = currentActiveYear - 1; }
                    else if (tm > 11) { tm = 0; ty = currentActiveYear + 1; }
                    if (ty >= 1 && ty <= MAX_YEARS) {
                        for (let catIdx = 0; catIdx < CATEGORIES.length; catIdx++) {
                            const cKey = `Y${ty}_M${tm}_Cat${catIdx}`;
                            (detailsData[cKey] || []).forEach(it => {
                                if ((it.date || '').slice(0, 10) === targetDate) {
                                    const cloned = JSON.parse(JSON.stringify(it));
                                    cloned._sourceCatIdx = String(catIdx);
                                    dayItems.push(cloned);
                                }
                            });
                        }
                    }
                }
                if (dayItems.length === 0) { showToast("此日目前沒有明細可複製！", 'info'); return; }
                cellClipboard = dayItems;
                updatePasteButtonState();
                showToast(`已複製 ${cellClipboard.length} 筆當日明細！`, 'success', 2400);
                return;
            }
            const list = detailsData[currentActiveKey] || [];
            if (list.length === 0) { showToast("此格目前沒有明細可複製！", 'info'); return; }
            const matchCat = currentActiveKey ? currentActiveKey.match(/_Cat(\d+)$/) : null;
            cellClipboard = JSON.parse(JSON.stringify(list)).map(it => {
                if (matchCat) it._sourceCatIdx = matchCat[1];
                return it;
            });
            updatePasteButtonState();
            showToast(`已複製 ${cellClipboard.length} 筆明細！`, 'success', 2400);
        }

        function pasteCellDetails(mode = 'append') {
            if (!cellClipboard || cellClipboard.length === 0) return;
            if (isMonthClosed(currentActiveYear, currentActiveMonth)) {
                showToast(`🔒 第 ${currentActiveYear} 年度 ${MONTHS[currentActiveMonth]} 已「結帳」鎖定！`, 'error');
                return;
            }
            const isOverwrite = (mode === 'overwrite');
            pushHistory();
            if (editingIndex !== null) cancelEdit();

            if (currentActiveKey && currentActiveKey.startsWith('CAL_DAY_')) {
                const targetDate = currentActiveKey.replace('CAL_DAY_', '');
                const targetYm = targetDate.slice(0, 7);
                const targetCoord = billingYmToCellCoord(targetYm) || { yIdx: currentActiveYear, mIdx: currentActiveMonth };
                const fallbackCatIdx = document.getElementById('inputSystemCat').value || '6';

                if (isOverwrite) {
                    Object.keys(detailsData || {}).forEach(cKey => {
                        const m = cKey.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
                        if (!m) return;
                        const ty = parseInt(m[1], 10);
                        const tm = parseInt(m[2], 10);
                        if (isMonthClosed(ty, tm)) return;
                        const list = detailsData[cKey];
                        if (!Array.isArray(list)) return;
                        const kept = list.filter(it => (it.date || '').slice(0, 10) !== targetDate);
                        if (kept.length !== list.length) {
                            if (kept.length === 0) delete detailsData[cKey];
                            else detailsData[cKey] = kept;
                        }
                    });
                }

                cellClipboard.forEach(item => {
                    const catIdx = (item._sourceCatIdx !== undefined && item._sourceCatIdx !== null) ? String(item._sourceCatIdx) : fallbackCatIdx;
                    const targetSysKey = `Y${targetCoord.yIdx}_M${targetCoord.mIdx}_Cat${catIdx}`;
                    if (targetSysKey.endsWith('_Cat9') && isAutoWithholdActiveForMonth(targetCoord.yIdx, targetCoord.mIdx)) {
                        monthWithholdOverrides[`Y${targetCoord.yIdx}_M${targetCoord.mIdx}`] = 'manual';
                    }
                    if (!detailsData[targetSysKey]) detailsData[targetSysKey] = [];
                    const entry = {
                        date: targetDate,
                        billingMonth: targetYm,
                        category: item.category || "其他綜合",
                        item: item.item,
                        amount: item.amount
                    };
                    if (item.paymentMethod) entry.paymentMethod = item.paymentMethod;
                    if (item.cardId) entry.cardId = item.cardId;
                    if (item.cardName) entry.cardName = item.cardName;
                    if (item.bankId) entry.bankId = item.bankId;
                    if (item.bankName) entry.bankName = item.bankName;
                    detailsData[targetSysKey].push(entry);
                });
                renderDetailList(); calculateAndRender(); scheduleSaveToLocalStorage(true);
                showToast(
                    isOverwrite
                        ? `已覆蓋貼上 ${cellClipboard.length} 筆當日明細（按 Ctrl+Z 可還原）`
                        : `已附加貼上 ${cellClipboard.length} 筆當日明細`,
                    'success',
                    2200
                );
                return;
            }

            if (currentActiveKey && currentActiveKey.endsWith('_Cat9') && isAutoWithholdActiveForMonth(currentActiveYear, currentActiveMonth)) {
                monthWithholdOverrides[`Y${currentActiveYear}_M${currentActiveMonth}`] = 'manual';
                updateWithholdBannerState();
            }

            if (isOverwrite) {
                detailsData[currentActiveKey] = [];
            } else if (!detailsData[currentActiveKey]) {
                detailsData[currentActiveKey] = [];
            }

            const startYear = parseInt(document.getElementById('startYear').value) || 2026;
            const targetYear = startYear + (currentActiveYear - 1);
            const targetMonthStr = String(currentActiveMonth + 1).padStart(2, '0');
            const maxDaysInMonth = new Date(targetYear, currentActiveMonth + 1, 0).getDate();

            cellClipboard.forEach(item => {
                let dayNum = (item.date && item.date.length >= 10) ? parseInt(item.date.slice(8, 10), 10) : 1;
                if (isNaN(dayNum) || dayNum < 1) dayNum = 1;
                if (dayNum > maxDaysInMonth) dayNum = maxDaysInMonth;
                const dayStr = String(dayNum).padStart(2, '0');
                const entry = {
                    date: `${targetYear}-${targetMonthStr}-${dayStr}`,
                    billingMonth: `${targetYear}-${targetMonthStr}`,
                    category: item.category || "其他綜合",
                    item: item.item,
                    amount: item.amount
                };
                if (item.paymentMethod) entry.paymentMethod = item.paymentMethod;
                if (item.cardId) entry.cardId = item.cardId;
                if (item.cardName) entry.cardName = item.cardName;
                if (item.bankId) entry.bankId = item.bankId;
                if (item.bankName) entry.bankName = item.bankName;
                detailsData[currentActiveKey].push(entry);
            });
            renderDetailList(); calculateAndRender(); scheduleSaveToLocalStorage(true);
            showToast(
                isOverwrite
                    ? `已覆蓋貼上 ${cellClipboard.length} 筆明細（按 Ctrl+Z 可還原）`
                    : `已附加貼上 ${cellClipboard.length} 筆明細`,
                'success',
                2200
            );
        }

        function sortDetailsByDate() {
            if (!detailsData[currentActiveKey] || detailsData[currentActiveKey].length < 2) return;
            pushHistory();
            detailsData[currentActiveKey].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
            renderDetailList(); scheduleSaveToLocalStorage(true);
            showToast('已按日期由舊到新排序', 'info', 1600);
        }

        function repeatToRemainingMonths() {
            const currentItems = detailsData[currentActiveKey] || [];
            if (currentItems.length === 0) { showToast("目前月份尚無任何項目可以複製！", 'info'); return; }
            pushHistory();
            const startYear = parseInt(document.getElementById('startYear').value) || 2026;
            const curYear = startYear + (currentActiveYear - 1);
            const suffix = currentActiveKey.split(`Y${currentActiveYear}_M${currentActiveMonth}_`)[1];

            let skippedClosed = [];
            for (let nextM = currentActiveMonth + 1; nextM < 12; nextM++) {
                if (isMonthClosed(currentActiveYear, nextM)) {
                    skippedClosed.push(MONTHS[nextM]);
                    continue;
                }
                const targetKey = `Y${currentActiveYear}_M${nextM}_${suffix}`;
                const nextYm = `${curYear}-${String(nextM + 1).padStart(2, '0')}`;
                const maxDays = new Date(curYear, nextM + 1, 0).getDate();
                detailsData[targetKey] = currentItems.map(obj => {
                    let dNum = (obj.date && obj.date.length >= 10) ? parseInt(obj.date.slice(8, 10), 10) : 1;
                    if (isNaN(dNum) || dNum < 1) dNum = 1;
                    if (dNum > maxDays) dNum = maxDays;
                    const dayStr = String(dNum).padStart(2, '0');
                    const copyObj = {
                        date: `${nextYm}-${dayStr}`,
                        billingMonth: nextYm,
                        category: obj.category || "其他綜合",
                        item: obj.item,
                        amount: obj.amount
                    };
                    if (obj.paymentMethod) copyObj.paymentMethod = obj.paymentMethod;
                    if (obj.cardId) copyObj.cardId = obj.cardId;
                    if (obj.cardName) copyObj.cardName = obj.cardName;
                    if (obj.bankId) copyObj.bankId = obj.bankId;
                    if (obj.bankName) copyObj.bankName = obj.bankName;
                    return copyObj;
                });
            }
            calculateAndRender();
            scheduleSaveToLocalStorage(true);
            if (skippedClosed.length > 0) {
                showToast(`已套用至未鎖定之剩餘月份！（已略過已結帳月份：${skippedClosed.join('、')}）`, 'success', 3200);
            } else {
                showToast("已將本項目複製套用至當年剩餘月份！", 'success', 2400);
            }
        }

        let cmSelectedDestMonths = new Set();

        function openCopyMonthModal(defaultYearIdx = 1) {
            if (isViewingConsolidatedFlow()) {
                showToast('📊 目前為「多帳本彙整檢視（唯讀）」，請先切換回單一帳本再複製單月數據！', 'info', 2800);
                return;
            }
            ensureMultiLedgerInitialized();
            syncActiveLedgerToStore();
            const startYear = parseInt(document.getElementById('startYear').value, 10) || 2026;
            const srcMeta = getLedgerMeta(activeLedgerId);
            const nameEl = document.getElementById('cmSrcLedgerName');
            if (nameEl) nameEl.textContent = `${srcMeta.icon} ${srcMeta.name}`;

            const srcYSel = document.getElementById('cmSrcYear');
            const dstYSel = document.getElementById('cmDestYear');
            const yearOpts = Array.from({ length: MAX_YEARS }, (_, i) => {
                const yIdx = i + 1;
                return `<option value="${yIdx}">${startYear + i} 年 (第 ${yIdx} 年)</option>`;
            }).join('');
            if (srcYSel) { srcYSel.innerHTML = yearOpts; srcYSel.value = String(defaultYearIdx || 1); }
            if (dstYSel) { dstYSel.innerHTML = yearOpts; dstYSel.value = String(defaultYearIdx || 1); }

            const srcMSel = document.getElementById('cmSrcMonth');
            if (srcMSel) {
                srcMSel.innerHTML = MONTHS.map((mName, mIdx) => `<option value="${mIdx}">${mName}</option>`).join('');
                // Auto-pick the latest month in defaultYearIdx that has data, else current month or Jan
                let pickedM = 0;
                const y = parseInt(defaultYearIdx, 10) || 1;
                for (let m = 11; m >= 0; m--) {
                    let hasAny = hasCategoryDetails(`Y${y}_M${m}_BudgetLimit`);
                    for (let c = 0; !hasAny && c < CATEGORIES.length; c++) {
                        if (hasCategoryDetails(`Y${y}_M${m}_Cat${c}`)) hasAny = true;
                    }
                    if (hasAny) { pickedM = m; break; }
                }
                srcMSel.value = String(pickedM);
            }

            const dstLSel = document.getElementById('cmDestLedger');
            if (dstLSel) {
                dstLSel.innerHTML = ledgers.map(l =>
                    `<option value="${escapeHtml(l.id)}">${escapeHtml(l.icon)} ${escapeHtml(l.name)}${l.id === activeLedgerId ? '（目前）' : ''}</option>`
                ).join('');
                dstLSel.value = activeLedgerId;
            }

            // Default select next month (if Dec, jump destYear + 1 and Jan)
            const sM = parseInt(srcMSel?.value, 10) || 0;
            cmSelectedDestMonths = new Set();
            if (sM < 11) {
                cmSelectedDestMonths.add(sM + 1);
            } else if ((parseInt(defaultYearIdx, 10) || 1) < MAX_YEARS) {
                if (dstYSel) dstYSel.value = String((parseInt(defaultYearIdx, 10) || 1) + 1);
                cmSelectedDestMonths.add(0);
            }

            updateCopyMonthPreview();
            const modal = document.getElementById('copyMonthModal');
            if (modal) modal.style.display = 'flex';
        }

        function closeCopyMonthModal() {
            const modal = document.getElementById('copyMonthModal');
            if (modal) modal.style.display = 'none';
        }

        function updateCopyMonthPreview() {
            const y = parseInt(document.getElementById('cmSrcYear')?.value, 10) || 1;
            const m = parseInt(document.getElementById('cmSrcMonth')?.value, 10) || 0;
            let catRecs = 0;
            for (let c = 0; c < CATEGORIES.length; c++) {
                const list = detailsData[`Y${y}_M${m}_Cat${c}`];
                if (Array.isArray(list)) catRecs += list.length;
            }
            const hasLimit = hasCategoryDetails(`Y${y}_M${m}_BudgetLimit`);
            const stockKeys = ['ReserveFund', 'AssetCost', 'AssetMarket', 'AssetPledge', 'AssetLoan'];
            let stockCnt = 0;
            stockKeys.forEach(sk => { if (hasCategoryDetails(`Y${y}_M${m}_${sk}`)) stockCnt++; });

            const prevEl = document.getElementById('cmSrcPreview');
            if (prevEl) {
                if (catRecs === 0 && !hasLimit && stockCnt === 0) {
                    prevEl.innerHTML = `<span style="color:#b45309;">⚠️ 來源月份目前尚無明細或預算資料。</span>`;
                } else {
                    prevEl.textContent = `📦 來源月共 ${catRecs} 筆收支明細` + (hasLimit ? ' ＋ 預算上限' : '') + (stockCnt > 0 ? `（另有 ${stockCnt} 項存量欄位）` : '');
                }
            }
            renderCopyMonthDestGrid();
        }

        function renderCopyMonthDestGrid() {
            const grid = document.getElementById('cmDestMonthsGrid');
            if (!grid) return;
            const srcY = parseInt(document.getElementById('cmSrcYear')?.value, 10) || 1;
            const srcM = parseInt(document.getElementById('cmSrcMonth')?.value, 10) || 0;
            const dstY = parseInt(document.getElementById('cmDestYear')?.value, 10) || 1;
            const dstLid = document.getElementById('cmDestLedger')?.value || activeLedgerId;
            const dstBucket = getLedgerBucket(dstLid);

            grid.innerHTML = MONTHS.map((mName, mIdx) => {
                const isLocked = isMonthClosedForBucket(dstBucket, dstY, mIdx);
                const isSameSrc = (dstLid === activeLedgerId && dstY === srcY && mIdx === srcM);
                if (isLocked || isSameSrc) cmSelectedDestMonths.delete(mIdx);
                const isSel = cmSelectedDestMonths.has(mIdx);
                const cls = ['cm-month-pill', isSel ? 'selected' : '', isLocked ? 'locked' : '', isSameSrc ? 'is-src' : ''].filter(Boolean).join(' ');
                const title = isLocked ? '此月份已結帳鎖定' : (isSameSrc ? '此為來源月份' : `點擊選取 ${mName}`);
                return `<button type="button" class="${cls}" title="${title}" ${(isLocked || isSameSrc) ? 'disabled' : `onclick="toggleCmDestMonth(${mIdx})"`}>${isLocked ? '🔒' : ''}${mName}</button>`;
            }).join('');
        }

        function toggleCmDestMonth(mIdx) {
            if (cmSelectedDestMonths.has(mIdx)) cmSelectedDestMonths.delete(mIdx);
            else cmSelectedDestMonths.add(mIdx);
            renderCopyMonthDestGrid();
        }

        function cmQuickSelectMonths(mode) {
            const srcY = parseInt(document.getElementById('cmSrcYear')?.value, 10) || 1;
            const srcM = parseInt(document.getElementById('cmSrcMonth')?.value, 10) || 0;
            const dstY = parseInt(document.getElementById('cmDestYear')?.value, 10) || 1;
            const dstLid = document.getElementById('cmDestLedger')?.value || activeLedgerId;
            const dstBucket = getLedgerBucket(dstLid);
            cmSelectedDestMonths.clear();

            if (mode === 'next') {
                if (srcM < 11) {
                    document.getElementById('cmDestYear').value = String(srcY);
                    if (!isMonthClosedForBucket(dstBucket, srcY, srcM + 1)) cmSelectedDestMonths.add(srcM + 1);
                } else if (srcY < MAX_YEARS) {
                    document.getElementById('cmDestYear').value = String(srcY + 1);
                    if (!isMonthClosedForBucket(dstBucket, srcY + 1, 0)) cmSelectedDestMonths.add(0);
                }
            } else if (mode === 'rest') {
                const startM = (dstLid === activeLedgerId && dstY === srcY) ? (srcM + 1) : 0;
                for (let m = startM; m < 12; m++) {
                    if (!isMonthClosedForBucket(dstBucket, dstY, m)) cmSelectedDestMonths.add(m);
                }
            } else if (mode === 'all') {
                for (let m = 0; m < 12; m++) {
                    const isSame = (dstLid === activeLedgerId && dstY === srcY && m === srcM);
                    if (!isSame && !isMonthClosedForBucket(dstBucket, dstY, m)) cmSelectedDestMonths.add(m);
                }
            }
            renderCopyMonthDestGrid();
        }

        function executeCopySingleMonth() {
            const srcY = parseInt(document.getElementById('cmSrcYear')?.value, 10) || 1;
            const srcM = parseInt(document.getElementById('cmSrcMonth')?.value, 10) || 0;
            const dstY = parseInt(document.getElementById('cmDestYear')?.value, 10) || 1;
            const dstLid = document.getElementById('cmDestLedger')?.value || activeLedgerId;
            const writeMode = document.querySelector('input[name="cmWriteMode"]:checked')?.value || 'overwrite';
            const includeStocks = !!document.getElementById('cmIncludeStocks')?.checked;

            const destMonths = Array.from(cmSelectedDestMonths).sort((a, b) => a - b);
            if (destMonths.length === 0) {
                showToast('請至少選擇 1 個目標月份！', 'error');
                return;
            }

            syncActiveLedgerToStore();
            const srcBucket = getLedgerBucket(activeLedgerId);
            const dstBucket = getLedgerBucket(dstLid);
            if (!dstBucket.detailsData) dstBucket.detailsData = {};
            const startYear = parseInt(document.getElementById('startYear').value, 10) || 2026;
            const dstCalYear = startYear + (dstY - 1);

            pushHistory();
            let copiedMonthCount = 0;
            let copiedItemCount = 0;
            const skippedLocked = [];

            const suffixes = [];
            for (let c = 0; c < CATEGORIES.length; c++) suffixes.push(`Cat${c}`);
            suffixes.push('BudgetLimit');
            if (includeStocks) {
                suffixes.push('ReserveFund', 'AssetCost', 'AssetMarket', 'AssetPledge', 'AssetLoan');
            }

            destMonths.forEach(dm => {
                if (isMonthClosedForBucket(dstBucket, dstY, dm)) {
                    skippedLocked.push(MONTHS[dm]);
                    return;
                }
                const targetYm = `${dstCalYear}-${String(dm + 1).padStart(2, '0')}`;
                const maxDays = new Date(dstCalYear, dm + 1, 0).getDate();

                const mapEntries = (list) => list.map(obj => {
                    let dNum = (obj.date && obj.date.length >= 10) ? parseInt(obj.date.slice(8, 10), 10) : 1;
                    if (isNaN(dNum) || dNum < 1) dNum = 1;
                    if (dNum > maxDays) dNum = maxDays;
                    const copyObj = {
                        date: `${targetYm}-${String(dNum).padStart(2, '0')}`,
                        billingMonth: targetYm,
                        category: obj.category || '其他綜合',
                        item: obj.item,
                        amount: obj.amount
                    };
                    if (obj.paymentMethod) copyObj.paymentMethod = obj.paymentMethod;
                    if (obj.cardId) copyObj.cardId = obj.cardId;
                    if (obj.cardName) copyObj.cardName = obj.cardName;
                    if (obj.bankId) copyObj.bankId = obj.bankId;
                    if (obj.bankName) copyObj.bankName = obj.bankName;
                    return copyObj;
                });

                suffixes.forEach(sfx => {
                    const srcKey = `Y${srcY}_M${srcM}_${sfx}`;
                    const dstKey = `Y${dstY}_M${dm}_${sfx}`;
                    const srcList = (srcBucket.detailsData && Array.isArray(srcBucket.detailsData[srcKey])) ? srcBucket.detailsData[srcKey] : [];
                    if (srcList.length > 0) {
                        const mapped = mapEntries(srcList);
                        if (writeMode === 'append' && Array.isArray(dstBucket.detailsData[dstKey]) && sfx !== 'BudgetLimit') {
                            dstBucket.detailsData[dstKey] = dstBucket.detailsData[dstKey].concat(mapped);
                        } else {
                            dstBucket.detailsData[dstKey] = mapped;
                        }
                        copiedItemCount += mapped.length;
                    } else if (writeMode === 'overwrite') {
                        delete dstBucket.detailsData[dstKey];
                    }
                });
                copiedMonthCount++;
            });

            loadLedgerIntoActive(activeLedgerId, true);
            closeCopyMonthModal();
            calculateAndRender(true);

            const dstMeta = getLedgerMeta(dstLid);
            const srcYrNum = startYear + (srcY - 1);
            let msg = `✅ 已將 ${srcYrNum} 年 ${MONTHS[srcM]} 複製至【${dstMeta.icon}${dstMeta.name}】${dstCalYear} 年共 ${copiedMonthCount} 個月份（${copiedItemCount} 筆資料）！`;
            if (skippedLocked.length > 0) msg += `（略過已結帳：${skippedLocked.join('、')}）`;
            showToast(msg, 'success', 3600);
        }

        async function copyJanToRestOfYear(targetYearIdx) {
            if (isViewingConsolidatedFlow()) {
                showToast('📊 目前為「多帳本彙整檢視（唯讀）」，請先切換回單一帳本再複製整年！', 'info', 2800);
                return;
            }
            const ok = await showCustomConfirm(`確定要將第 ${targetYearIdx} 年度【1月】所有收支項目與上限，一鍵複製覆蓋至該年 2~12 月嗎？`, '一鍵複製整年');
            if (!ok) return;
            pushHistory();
            const startYear = parseInt(document.getElementById('startYear').value) || 2026;
            const curYear = startYear + (targetYearIdx - 1);

            let skippedClosedMonths = [];
            for (let m = 1; m < 12; m++) {
                if (isMonthClosed(targetYearIdx, m)) {
                    skippedClosedMonths.push(MONTHS[m]);
                    continue;
                }
                const monthStr = String(m + 1).padStart(2, '0');
                const targetYm = `${curYear}-${monthStr}`;
                const maxDays = new Date(curYear, m + 1, 0).getDate();
                const mapCopiedEntries = (list) => list.map(obj => {
                    let dNum = (obj.date && obj.date.length >= 10) ? parseInt(obj.date.slice(8, 10), 10) : 1;
                    if (isNaN(dNum) || dNum < 1) dNum = 1;
                    if (dNum > maxDays) dNum = maxDays;
                    const dStr = String(dNum).padStart(2, '0');
                    const copyObj = {
                        date: `${targetYm}-${dStr}`,
                        billingMonth: targetYm,
                        category: obj.category || "其他綜合",
                        item: obj.item,
                        amount: obj.amount
                    };
                    if (obj.paymentMethod) copyObj.paymentMethod = obj.paymentMethod;
                    if (obj.cardId) copyObj.cardId = obj.cardId;
                    if (obj.cardName) copyObj.cardName = obj.cardName;
                    if (obj.bankId) copyObj.bankId = obj.bankId;
                    if (obj.bankName) copyObj.bankName = obj.bankName;
                    return copyObj;
                });

                for (let c = 0; c < CATEGORIES.length; c++) {
                    const janKey = `Y${targetYearIdx}_M0_Cat${c}`;
                    const targetKey = `Y${targetYearIdx}_M${m}_Cat${c}`;
                    if (detailsData[janKey] && detailsData[janKey].length > 0) {
                        detailsData[targetKey] = mapCopiedEntries(detailsData[janKey]);
                    } else delete detailsData[targetKey];
                }
                const janLimitKey = `Y${targetYearIdx}_M0_BudgetLimit`;
                const targetLimitKey = `Y${targetYearIdx}_M${m}_BudgetLimit`;
                if (detailsData[janLimitKey] && detailsData[janLimitKey].length > 0) {
                    detailsData[targetLimitKey] = mapCopiedEntries(detailsData[janLimitKey]);
                } else delete detailsData[targetLimitKey];
            }
            calculateAndRender();
            scheduleSaveToLocalStorage(true);
            if (skippedClosedMonths.length > 0) {
                showToast(`已完成複製！（已自動略過「已結」鎖定月份：${skippedClosedMonths.join('、')}）`, 'success', 3200);
            } else {
                showToast(`已將第 ${targetYearIdx} 年度 1 月項目複製套用至全年！`, 'success', 2400);
            }
        }

        function exportData() {
            const multiLedgerPayload = buildSerializedMultiLedgerPayload();
            const defBucket = getLedgerBucket('default');
            const dataToExport = {
                schemaVersion: "5.0",
                startYear: document.getElementById('startYear').value,
                initialCash: defBucket.initialCash,
                viewYearSelect: document.getElementById('viewYearSelect').value,
                viewRange: document.getElementById('viewRange').value,
                autoRollover: defBucket.autoRollover,
                autoWithhold: defBucket.autoWithhold,
                monthWithholdOverrides: defBucket.monthWithholdOverrides,
                currentViewMode, trendChartGranularity, groupCollapseState, collapsedYearsMap, archivedLedgerYears,
                customIncomeName1, customBackupName1, customBackupName2,
                customCategoryList, creditCards, transferBanks, cashAccounts,
                closedMonths: defBucket.closedMonths,
                detailsData: defBucket.detailsData,
                dailyNotes: defBucket.dailyNotes,
                dcaPlans: defBucket.dcaPlans || [],
                multiLedger: multiLedgerPayload,
                catStatsTimeFrame, catStatsSelectedYear, catStatsSelectedMonth, catStatsRangeStartYear, catStatsRangeEndYear, catStatsCenterYear, catStatsCenterMonth,
                catStatsDimension, catStatsPaymentFilter, paySplitCardMode, catStatsWithholdMode,
                calSelectedYear, calSelectedMonth,
                hiddenExpCategoriesByDim, hiddenIncCategoriesByDim,
                netWorthLinkConfig: (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.exportConfig === 'function') ? Sys04NetWorthSync.exportConfig() : undefined
            };
            const blob = new Blob([JSON.stringify(dataToExport, null, 2)], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = `SYS04_Flow_v4.6_${document.getElementById('startYear').value}.flow`;
            document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
            showToast('已匯出 .FLOW 完整備份檔', 'success', 2200);
        }

        /* 📥 匯出 Excel 相容 .CSV 報表（含 UTF-8 BOM 防亂碼） */
        function exportCsvData() {
            const baseStartYear = parseInt(document.getElementById('startYear').value) || 2026;
            const rows = [
                ["西元年", "年度序號", "月份", "消費日期", "歸屬帳期", "收支方向", "會計群組", "會計科目", "自訂分類", "支付方式", "項目說明", "金額"]
            ];

            const keys = Object.keys(detailsData || {}).filter(k => /^Y\d+_M\d+_Cat\d+$/.test(k)).sort();
            keys.forEach(key => {
                const m = key.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
                const yIdx = parseInt(m[1], 10);
                const mIdx = parseInt(m[2], 10);
                const catIdx = parseInt(m[3], 10);
                const catObj = CATEGORIES[catIdx];
                if (!catObj) return;

                const yrNum = baseStartYear + (yIdx - 1);
                const sysCatName = getAccountItemDisplayName(catIdx);
                const grpName = getAccountGroupDisplayName(catIdx);
                const flowType = catObj.allowNegative ? "帳差調整" : (catObj.isExpense ? "支出" : "收入");

                (detailsData[key] || []).forEach(it => {
                    const amt = Math.round(Number(it.amount) || 0);
                    const signedAmt = catObj.isExpense ? -Math.abs(amt) : amt;
                    const pmLabel = supportsPaymentMethod(catObj) ? resolvePaymentInfo(it, catIdx).plainText : '-';
                    const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

                    rows.push([
                        yrNum,
                        `第${yIdx}年`,
                        MONTHS[mIdx],
                        it.date || '',
                        it.billingMonth || cellCoordToBillingYm(yIdx, mIdx),
                        flowType,
                        grpName,
                        sysCatName,
                        it.category || sysCatName,
                        pmLabel,
                        it.item || '',
                        signedAmt
                    ].map(csvEscape));
                });
            });

            const csvContent = "\uFEFF" + rows.map(r => r.join(",")).join("\n");
            const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `SYS04_流水帳明細報表_${baseStartYear}.csv`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            showToast(`已匯出 Excel 相容 .CSV 報表（共 ${rows.length - 1} 筆明細）`, 'success', 2600);
        }

        function importData() {
            const input = document.createElement('input'); input.type = 'file'; input.accept = '.flow,.json';
            input.onchange = e => {
                const file = e.target.files[0]; if (!file) return;
                const reader = new FileReader();
                reader.onload = event => {
                    try {
                        const parsed = JSON.parse(event.target.result);
                        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.detailsData || typeof parsed.detailsData !== 'object' || Array.isArray(parsed.detailsData)) {
                            showToast("匯入已攔截：此檔案並非有效的 SYS_04 個人現金流 .flow 備份檔（缺少 detailsData 結構）。", 'error', 4000);
                            return;
                        }
                        pushHistory();
                        restoreSnapshot(parsed);
                        showToast("✅ .FLOW 檔案匯入成功！99 年所有收支、資產、信用卡與分類統計已完整還原。", 'success', 3200);
                    } catch (err) {
                        showToast("匯入失敗：檔案格式有誤！請確認選擇正確的 .flow 檔案。", 'error', 3200);
                    }
                };
                reader.readAsText(file);
            };
            input.click();
        }

        async function clearData() {
            const ok = await showCustomConfirm("⚠️ 警告：確定要清空目前所有資料並還原系統初始狀態嗎？", "清空重來確認", "確認清空", "取消");
            if (!ok) return;

            pushHistory();
            ledgers = [DEFAULT_LEDGER_META()];
            ledgerStore = { default: createEmptyLedgerBucket(100000) };
            activeLedgerId = 'default';
            reportScopeMode = 'active';
            reportSelectedLedgerIds = ['default'];
            flowConsolidatedMode = false;
            loadLedgerIntoActive('default', true);
            customCategoryList = [...DEFAULT_CATEGORIES_LIST];
            creditCards = [];
            transferBanks = [];
            cashAccounts = [];
            paySplitCardMode = "two";
            collapsedYearsMap = {};
            hiddenExpCategoriesByDim = { category: {}, account_item: {}, account_group: {}, payment_method: {} };
            hiddenIncCategoriesByDim = { category: {}, account_item: {}, account_group: {}, payment_method: {} };
            expandedDrawerMap = {};
            storageLoadCorrupted = false;

            if (window.AppStorage && typeof AppStorage.removeItem === 'function') {
                await AppStorage.removeItem(STORAGE_KEY);
                for (const k of LEGACY_STORAGE_KEYS) {
                    await AppStorage.removeItem(k);
                }
            }
            localStorage.removeItem(STORAGE_KEY);
            LEGACY_STORAGE_KEYS.forEach(k => localStorage.removeItem(k));

            document.getElementById('startYear').value = 2026; document.getElementById('initialCash').value = 100000;
            document.getElementById('viewRange').value = 10; document.getElementById('autoRollover').checked = true;
            document.getElementById('autoWithhold').checked = true;
            customIncomeName1 = "自訂收入1"; customBackupName1 = "預扣支出"; customBackupName2 = "備用欄2";
            targetViewYear = 1;
            catStatsCenterYear = 1;
            catStatsCenterMonth = 0;
            calSelectedYear = 1;
            calSelectedMonth = 0;
            updateYearOptions();
            updateCategorySelectOptions();
            updatePaymentSelectOptions();
            calculateAndRender();
            await saveToLocalStorage(true);
            updateUndoRedoButtons();
            showToast("已清空資料並還原系統初始狀態", 'info', 2400);
        }

        /* =========================================================================
           核心計算引擎、視圖路由、風控徽章與 4 口徑分類聚合互動函式
           ========================================================================= */

        function renderRiskBadge(metricObj, textStr) {
            if (!metricObj) return '-';
            const level = metricObj.level || 'green';
            const badgeClass = level === 'red' ? 'badge-red' : (level === 'yellow' ? 'badge-yellow' : 'badge-green');
            const icon = level === 'red' ? '🔴' : (level === 'yellow' ? '🟡' : '🟢');
            return `<span class="metric-badge ${badgeClass}">${icon} ${textStr}</span>`;
        }

        function isAutoWithholdActiveForMonth(y, m) {
            const autoGlobalEl = document.getElementById('autoWithhold');
            if (!autoGlobalEl || !autoGlobalEl.checked) return false;
            if (isMonthClosed(y, m)) return false;

            const ov = monthWithholdOverrides[`Y${y}_M${m}`];
            if (ov === 'auto') return true;
            if (ov === 'manual') return false;

            const startYear = parseInt(document.getElementById('startYear').value) || 2026;
            const curCalYear = startYear + (y - 1);
            const now = new Date();
            const nowYear = now.getFullYear();
            const nowMonth = now.getMonth();

            return (curCalYear > nowYear) || (curCalYear === nowYear && m > nowMonth);
        }

        function computeYearsDataForSingleLedger(bucket, startYear) {
            const initialCash = Math.round(Number(bucket?.initialCash) || 0);
            const autoRollover = bucket?.autoRollover !== false;
            const bDetails = (bucket && bucket.detailsData) ? bucket.detailsData : {};
            const bClosed = (bucket && bucket.closedMonths) ? bucket.closedMonths : {};

            const getSum = (key) => {
                const list = bDetails[key];
                if (!Array.isArray(list) || list.length === 0) return 0;
                return list.reduce((sum, item) => sum + Math.round(Number(item.amount) || 0), 0);
            };
            const hasDet = (key) => !!(bDetails[key] && bDetails[key].length > 0);

            const yearsData = [];
            let runningCash = initialCash;
            let prevStockCost = 0;
            let prevStockMarket = 0;
            let prevStockPledge = 0;
            let prevCreditLoan = 0;
            let prevReserveFund = 0;
            let prevNetAsset = initialCash;

            for (let y = 1; y <= MAX_YEARS; y++) {
                const yearNum = startYear + (y - 1);
                const monthRows = [];
                const categoryYearTotals = new Array(CATEGORIES.length).fill(0);

                let yearTotalBudgetLimit = 0;
                let yearTotalRemaining = 0;
                let hasAnyBudgetLimitInYear = false;

                let pnlYearTotalIncome = 0;
                let pnlYearTotalExpense = 0;
                let pnlYearTotalNet = 0;

                let overviewYearTotalInc = 0;
                let overviewYearTotalExp = 0;
                let overviewYearTotalAdj = 0;
                let overviewYearTotalNetFlow = 0;

                const janStartNetAsset = prevNetAsset;

                for (let m = 0; m < 12; m++) {
                    const catVals = new Array(CATEGORIES.length).fill(0);
                    for (let c = 0; c < CATEGORIES.length; c++) {
                        catVals[c] = getSum(`Y${y}_M${m}_Cat${c}`);
                    }

                    const limitKey = `Y${y}_M${m}_BudgetLimit`;
                    const hasLimit = hasDet(limitKey);
                    const monthBudgetLimit = hasLimit ? getSum(limitKey) : 0;

                    const otherDailyExpenseSum = [3, 4, 5, 6, 7, 8, 10].reduce((sum, idx) => sum + Math.abs(catVals[idx]), 0);
                    const isAutoWithhold = isAutoWithholdActiveForBucket(bucket, startYear, y, m);
                    if (isAutoWithhold) {
                        catVals[9] = hasLimit ? Math.max(0, monthBudgetLimit - otherDailyExpenseSum) : 0;
                    }

                    for (let c = 0; c < CATEGORIES.length; c++) {
                        categoryYearTotals[c] += catVals[c];
                    }

                    const regIncome = catVals[0] + catVals[1] + catVals[2];
                    const varIncome = catVals[16] + catVals[17];
                    const pledgeBorrow = catVals[12];
                    const totalIncome = regIncome + varIncome + pledgeBorrow;

                    const dailyExpenseSum = otherDailyExpenseSum + Math.abs(catVals[9]);
                    const pledgeInterest = Math.abs(catVals[11]);
                    const pledgeRepay = Math.abs(catVals[13]);
                    const varExpense = Math.abs(catVals[14]) + Math.abs(catVals[15]);
                    const totalExpense = dailyExpenseSum + pledgeInterest + pledgeRepay + varExpense;

                    const adjDiff = catVals[18];
                    const overviewNetFlow = totalIncome - totalExpense + adjDiff;

                    runningCash += overviewNetFlow;

                    const budgetRemaining = hasLimit ? (monthBudgetLimit - dailyExpenseSum) : 0;
                    const isOverBudget = hasLimit && (dailyExpenseSum > monthBudgetLimit);

                    if (hasLimit) {
                        hasAnyBudgetLimitInYear = true;
                        yearTotalBudgetLimit += monthBudgetLimit;
                        yearTotalRemaining += budgetRemaining;
                    }

                    const reserveKey = `Y${y}_M${m}_ReserveFund`;
                    const hasReserve = hasDet(reserveKey);
                    let monthReserveFund = 0;
                    let isReserveRoll = false;
                    if (hasReserve) {
                        monthReserveFund = getSum(reserveKey);
                        prevReserveFund = monthReserveFund;
                    } else if (autoRollover && prevReserveFund > 0) {
                        monthReserveFund = prevReserveFund;
                        isReserveRoll = true;
                    } else {
                        prevReserveFund = 0;
                    }

                    const monthInvestableCash = runningCash - monthReserveFund;

                    const costKey = `Y${y}_M${m}_AssetCost`;
                    let stockCost = hasDet(costKey) ? getSum(costKey) : (autoRollover ? prevStockCost : 0);
                    if (hasDet(costKey) || !autoRollover) prevStockCost = stockCost;

                    const marketKey = `Y${y}_M${m}_AssetMarket`;
                    let stockMarket = hasDet(marketKey) ? getSum(marketKey) : (autoRollover ? prevStockMarket : 0);
                    if (hasDet(marketKey) || !autoRollover) prevStockMarket = stockMarket;

                    const pledgeKey = `Y${y}_M${m}_AssetPledge`;
                    const loanKey = `Y${y}_M${m}_AssetLoan`;
                    const hasPledgeDet = hasDet(pledgeKey);
                    const hasLoanDet = hasDet(loanKey);
                    const isMonthClosedHere = !!bClosed[`Y${y}_M${m}`];
                    let stockPledge = hasPledgeDet ? Math.abs(getSum(pledgeKey)) : (autoRollover ? prevStockPledge : 0);
                    let creditLoan = hasLoanDet ? Math.abs(getSum(loanKey)) : (autoRollover ? prevCreditLoan : 0);
                    let isPledgeProjected = false;
                    let isLoanProjected = false;
                    let pledgeProjNote = '';
                    let loanProjNote = '';

                    if ((!hasPledgeDet || !hasLoanDet) && window.Sys04DebtSim && typeof Sys04DebtSim.projectFutureMonthDebts === 'function') {
                        const proj = Sys04DebtSim.projectFutureMonthDebts({
                            yearNum,
                            monthIndex: m,
                            isClosed: isMonthClosedHere,
                            autoRollover,
                            hasPledgeDet,
                            hasLoanDet,
                            prevStockPledge,
                            prevCreditLoan,
                            pledgeBorrow,
                            pledgeRepay
                        });
                        if (!hasPledgeDet) {
                            stockPledge = proj.stockPledge;
                            isPledgeProjected = proj.isPledgeProjected;
                            pledgeProjNote = proj.pledgeNote;
                        }
                        if (!hasLoanDet) {
                            creditLoan = proj.creditLoan;
                            isLoanProjected = proj.isLoanProjected;
                            loanProjNote = proj.loanNote;
                        }
                    }
                    if (hasPledgeDet || isPledgeProjected || !autoRollover) prevStockPledge = stockPledge;
                    if (hasLoanDet || isLoanProjected || !autoRollover) prevCreditLoan = creditLoan;

                    const netStockGainLoss = stockMarket - stockCost;
                    const estimatedAssets = runningCash + stockMarket;
                    const totalDebt = stockPledge + creditLoan;
                    const realNetAsset = estimatedAssets - totalDebt;
                    const unleveragedRatio = estimatedAssets > 0 ? (realNetAsset / estimatedAssets) * 100 : (realNetAsset >= 0 ? 100 : 0);

                    let momDiff = 0;
                    let momGrowthStr = '-';
                    if (!(y === 1 && m === 0)) {
                        momDiff = realNetAsset - prevNetAsset;
                        if (prevNetAsset !== 0) {
                            const pct = ((momDiff / Math.abs(prevNetAsset)) * 100).toFixed(1);
                            momGrowthStr = `${momDiff >= 0 ? '+' : ''}${pct}%`;
                        }
                    }
                    prevNetAsset = realNetAsset;

                    const dtarVal = estimatedAssets > 0 ? (totalDebt / estimatedAssets) * 100 : 0;
                    const dtarLevel = dtarVal > 50 ? 'red' : (dtarVal >= 40 ? 'yellow' : 'green');

                    const netLevVal = realNetAsset > 0 ? (totalDebt / realNetAsset) * 100 : (totalDebt > 0 ? 999 : 0);
                    const netLevLevel = netLevVal > 120 ? 'red' : (netLevVal >= 80 ? 'yellow' : 'green');

                    const livingAndFixedExp = dailyExpenseSum + pledgeInterest;
                    const cashBufferVal = livingAndFixedExp > 0 ? (runningCash / livingAndFixedExp) : 99;
                    const cashBufferLevel = cashBufferVal < 3 ? 'red' : (cashBufferVal <= 6 ? 'yellow' : 'green');

                    const loanPayment = Math.abs(catVals[5]) + pledgeInterest;
                    const dtiVal = totalIncome > 0 ? (loanPayment / totalIncome) * 100 : (loanPayment > 0 ? 100 : 0);
                    const dtiLevel = dtiVal > 30 ? 'red' : (dtiVal >= 20 ? 'yellow' : 'green');

                    const expIncVal = totalIncome > 0 ? (livingAndFixedExp / totalIncome) * 100 : (livingAndFixedExp > 0 ? 100 : 0);
                    const expIncLevel = expIncVal > 70 ? 'red' : (expIncVal >= 50 ? 'yellow' : 'green');

                    const annualizedExp = livingAndFixedExp * 12;
                    const netCoverageVal = annualizedExp > 0 ? (realNetAsset / annualizedExp) : (realNetAsset > 0 ? 99 : 0);
                    const netCoverageLevel = netCoverageVal < 5 ? 'red' : (netCoverageVal <= 15 ? 'yellow' : 'green');

                    const riskMetrics = {
                        dtar: { val: dtarVal, level: dtarLevel },
                        netLev: { val: netLevVal, level: netLevLevel },
                        cashBuffer: { val: cashBufferVal, level: cashBufferLevel },
                        dti: { val: dtiVal, level: dtiLevel },
                        expInc: { val: expIncVal, level: expIncLevel },
                        netCoverage: { val: netCoverageVal, level: netCoverageLevel }
                    };

                    const pnlIncome = totalIncome;
                    const pnlExpense = totalExpense;
                    const pnlNet = pnlIncome - pnlExpense + adjDiff;

                    pnlYearTotalIncome += pnlIncome;
                    pnlYearTotalExpense += pnlExpense;
                    pnlYearTotalNet += pnlNet;

                    overviewYearTotalInc += totalIncome;
                    overviewYearTotalExp += totalExpense;
                    overviewYearTotalAdj += adjDiff;
                    overviewYearTotalNetFlow += overviewNetFlow;

                    monthRows.push({
                        monthIndex: m,
                        monthName: MONTHS[m],
                        isClosed: !!bClosed[`Y${y}_M${m}`],
                        catVals,
                        otherDailyExpenseSum,
                        isAutoWithhold,
                        dailyExpenseSum,
                        hasLimit,
                        monthBudgetLimit,
                        budgetRemaining,
                        isOverBudget,
                        currentCash: runningCash,
                        monthReserveFund,
                        isReserveRoll,
                        monthInvestableCash,
                        stockCost,
                        stockMarket,
                        netStockGainLoss,
                        stockPledge,
                        creditLoan,
                        isPledgeProjected,
                        isLoanProjected,
                        pledgeProjNote,
                        loanProjNote,
                        estimatedAssets,
                        realNetAsset,
                        momGrowthVal: momDiff,
                        momGrowthStr,
                        unleveragedRatio,
                        overviewTotalInc: totalIncome,
                        overviewTotalExp: totalExpense,
                        overviewDiffAdj: adjDiff,
                        overviewNetFlow,
                        pnlIncome,
                        pnlExpense,
                        pnlNet,
                        riskMetrics
                    });
                }

                const decRow = monthRows[11];
                const yearBaseNetAsset = (y === 1) ? monthRows[0].realNetAsset : janStartNetAsset;
                const annualNetChange = decRow.realNetAsset - yearBaseNetAsset;
                let annualGrowthRateStr = '-';
                if (yearBaseNetAsset !== 0) {
                    const pct = ((annualNetChange / Math.abs(yearBaseNetAsset)) * 100).toFixed(2);
                    annualGrowthRateStr = `${annualNetChange >= 0 ? '+' : ''}${pct}%`;
                }

                yearsData.push({
                    yearIndex: y,
                    yearNum,
                    monthRows,
                    categoryYearTotals,
                    yearTotalBudgetLimit,
                    yearTotalRemaining: hasAnyBudgetLimitInYear ? yearTotalRemaining : null,
                    currentCash: decRow.currentCash,
                    decReserve: decRow.monthReserveFund,
                    decInvestableCash: decRow.monthInvestableCash,
                    decStockCost: decRow.stockCost,
                    decStockMarket: decRow.stockMarket,
                    decStockGainLoss: decRow.netStockGainLoss,
                    decPledge: decRow.stockPledge,
                    decLoan: decRow.creditLoan,
                    decAssets: decRow.estimatedAssets,
                    decNet: decRow.realNetAsset,
                    decRealNetAsset: decRow.realNetAsset,
                    annualNetChange,
                    annualGrowthRateStr,
                    decUnleveragedRatio: decRow.unleveragedRatio,
                    overviewYearTotalInc,
                    overviewYearTotalExp,
                    overviewYearTotalAdj,
                    overviewYearTotalNetFlow,
                    pnlYearTotalIncome,
                    pnlYearTotalExpense,
                    pnlYearTotalNet,
                    decRiskMetrics: decRow.riskMetrics
                });
            }
            return yearsData;
        }

        function computeConsolidatedYearsData(ledgerIds, startYear) {
            const ids = (Array.isArray(ledgerIds) && ledgerIds.length > 0) ? ledgerIds : [activeLedgerId];
            if (ids.length === 1) {
                return perLedgerCalculatedMap[ids[0]] || computeYearsDataForSingleLedger(getLedgerBucket(ids[0]), startYear);
            }
            const perList = ids.map(id => perLedgerCalculatedMap[id] || computeYearsDataForSingleLedger(getLedgerBucket(id), startYear));
            const sumInitialCash = ids.reduce((s, id) => s + (Math.round(Number(getLedgerBucket(id).initialCash) || 0)), 0);

            const yearsData = [];
            let prevNetAsset = sumInitialCash;

            for (let y = 1; y <= MAX_YEARS; y++) {
                const yearNum = startYear + (y - 1);
                const monthRows = [];
                const categoryYearTotals = new Array(CATEGORIES.length).fill(0);

                let yearTotalBudgetLimit = 0;
                let yearTotalRemaining = 0;
                let hasAnyBudgetLimitInYear = false;
                let pnlYearTotalIncome = 0;
                let pnlYearTotalExpense = 0;
                let pnlYearTotalNet = 0;
                let overviewYearTotalInc = 0;
                let overviewYearTotalExp = 0;
                let overviewYearTotalAdj = 0;
                let overviewYearTotalNetFlow = 0;

                const janStartNetAsset = prevNetAsset;

                for (let m = 0; m < 12; m++) {
                    const catVals = new Array(CATEGORIES.length).fill(0);
                    let hasLimit = false;
                    let monthBudgetLimit = 0;
                    let isAutoWithhold = false;
                    let allClosed = true;
                    let currentCash = 0;
                    let monthReserveFund = 0;
                    let isReserveRoll = false;
                    let stockCost = 0;
                    let stockMarket = 0;
                    let stockPledge = 0;
                    let creditLoan = 0;

                    perList.forEach(ydArr => {
                        const row = ydArr[y - 1].monthRows[m];
                        for (let c = 0; c < CATEGORIES.length; c++) {
                            catVals[c] += (row.catVals[c] || 0);
                        }
                        if (row.hasLimit) {
                            hasLimit = true;
                            monthBudgetLimit += (row.monthBudgetLimit || 0);
                        }
                        if (row.isAutoWithhold) isAutoWithhold = true;
                        if (!row.isClosed) allClosed = false;
                        currentCash += (row.currentCash || 0);
                        monthReserveFund += (row.monthReserveFund || 0);
                        if (row.isReserveRoll) isReserveRoll = true;
                        stockCost += (row.stockCost || 0);
                        stockMarket += (row.stockMarket || 0);
                        stockPledge += (row.stockPledge || 0);
                        creditLoan += (row.creditLoan || 0);
                    });

                    for (let c = 0; c < CATEGORIES.length; c++) {
                        categoryYearTotals[c] += catVals[c];
                    }

                    const otherDailyExpenseSum = [3, 4, 5, 6, 7, 8, 10].reduce((sum, idx) => sum + Math.abs(catVals[idx]), 0);
                    const dailyExpenseSum = otherDailyExpenseSum + Math.abs(catVals[9]);
                    const regIncome = catVals[0] + catVals[1] + catVals[2];
                    const varIncome = catVals[16] + catVals[17];
                    const pledgeBorrow = catVals[12];
                    const totalIncome = regIncome + varIncome + pledgeBorrow;

                    const pledgeInterest = Math.abs(catVals[11]);
                    const pledgeRepay = Math.abs(catVals[13]);
                    const varExpense = Math.abs(catVals[14]) + Math.abs(catVals[15]);
                    const totalExpense = dailyExpenseSum + pledgeInterest + pledgeRepay + varExpense;

                    const adjDiff = catVals[18];
                    const overviewNetFlow = totalIncome - totalExpense + adjDiff;

                    const budgetRemaining = hasLimit ? (monthBudgetLimit - dailyExpenseSum) : 0;
                    const isOverBudget = hasLimit && (dailyExpenseSum > monthBudgetLimit);
                    if (hasLimit) {
                        hasAnyBudgetLimitInYear = true;
                        yearTotalBudgetLimit += monthBudgetLimit;
                        yearTotalRemaining += budgetRemaining;
                    }

                    const monthInvestableCash = currentCash - monthReserveFund;
                    const netStockGainLoss = stockMarket - stockCost;
                    const estimatedAssets = currentCash + stockMarket;
                    const totalDebt = stockPledge + creditLoan;
                    const realNetAsset = estimatedAssets - totalDebt;
                    const unleveragedRatio = estimatedAssets > 0 ? (realNetAsset / estimatedAssets) * 100 : (realNetAsset >= 0 ? 100 : 0);

                    let momDiff = 0;
                    let momGrowthStr = '-';
                    if (!(y === 1 && m === 0)) {
                        momDiff = realNetAsset - prevNetAsset;
                        if (prevNetAsset !== 0) {
                            const pct = ((momDiff / Math.abs(prevNetAsset)) * 100).toFixed(1);
                            momGrowthStr = `${momDiff >= 0 ? '+' : ''}${pct}%`;
                        }
                    }
                    prevNetAsset = realNetAsset;

                    const dtarVal = estimatedAssets > 0 ? (totalDebt / estimatedAssets) * 100 : 0;
                    const dtarLevel = dtarVal > 50 ? 'red' : (dtarVal >= 40 ? 'yellow' : 'green');
                    const netLevVal = realNetAsset > 0 ? (totalDebt / realNetAsset) * 100 : (totalDebt > 0 ? 999 : 0);
                    const netLevLevel = netLevVal > 120 ? 'red' : (netLevVal >= 80 ? 'yellow' : 'green');
                    const livingAndFixedExp = dailyExpenseSum + pledgeInterest;
                    const cashBufferVal = livingAndFixedExp > 0 ? (currentCash / livingAndFixedExp) : 99;
                    const cashBufferLevel = cashBufferVal < 3 ? 'red' : (cashBufferVal <= 6 ? 'yellow' : 'green');
                    const loanPayment = Math.abs(catVals[5]) + pledgeInterest;
                    const dtiVal = totalIncome > 0 ? (loanPayment / totalIncome) * 100 : (loanPayment > 0 ? 100 : 0);
                    const dtiLevel = dtiVal > 30 ? 'red' : (dtiVal >= 20 ? 'yellow' : 'green');
                    const expIncVal = totalIncome > 0 ? (livingAndFixedExp / totalIncome) * 100 : (livingAndFixedExp > 0 ? 100 : 0);
                    const expIncLevel = expIncVal > 70 ? 'red' : (expIncVal >= 50 ? 'yellow' : 'green');
                    const annualizedExp = livingAndFixedExp * 12;
                    const netCoverageVal = annualizedExp > 0 ? (realNetAsset / annualizedExp) : (realNetAsset > 0 ? 99 : 0);
                    const netCoverageLevel = netCoverageVal < 5 ? 'red' : (netCoverageVal <= 15 ? 'yellow' : 'green');

                    const riskMetrics = {
                        dtar: { val: dtarVal, level: dtarLevel },
                        netLev: { val: netLevVal, level: netLevLevel },
                        cashBuffer: { val: cashBufferVal, level: cashBufferLevel },
                        dti: { val: dtiVal, level: dtiLevel },
                        expInc: { val: expIncVal, level: expIncLevel },
                        netCoverage: { val: netCoverageVal, level: netCoverageLevel }
                    };

                    const pnlIncome = totalIncome;
                    const pnlExpense = totalExpense;
                    const pnlNet = pnlIncome - pnlExpense + adjDiff;

                    pnlYearTotalIncome += pnlIncome;
                    pnlYearTotalExpense += pnlExpense;
                    pnlYearTotalNet += pnlNet;

                    overviewYearTotalInc += totalIncome;
                    overviewYearTotalExp += totalExpense;
                    overviewYearTotalAdj += adjDiff;
                    overviewYearTotalNetFlow += overviewNetFlow;

                    monthRows.push({
                        monthIndex: m,
                        monthName: MONTHS[m],
                        isClosed: allClosed,
                        catVals,
                        otherDailyExpenseSum,
                        isAutoWithhold,
                        dailyExpenseSum,
                        hasLimit,
                        monthBudgetLimit,
                        budgetRemaining,
                        isOverBudget,
                        currentCash,
                        monthReserveFund,
                        isReserveRoll,
                        monthInvestableCash,
                        stockCost,
                        stockMarket,
                        netStockGainLoss,
                        stockPledge,
                        creditLoan,
                        estimatedAssets,
                        realNetAsset,
                        momGrowthVal: momDiff,
                        momGrowthStr,
                        unleveragedRatio,
                        overviewTotalInc: totalIncome,
                        overviewTotalExp: totalExpense,
                        overviewDiffAdj: adjDiff,
                        overviewNetFlow,
                        pnlIncome,
                        pnlExpense,
                        pnlNet,
                        riskMetrics
                    });
                }

                const decRow = monthRows[11];
                const yearBaseNetAsset = (y === 1) ? monthRows[0].realNetAsset : janStartNetAsset;
                const annualNetChange = decRow.realNetAsset - yearBaseNetAsset;
                let annualGrowthRateStr = '-';
                if (yearBaseNetAsset !== 0) {
                    const pct = ((annualNetChange / Math.abs(yearBaseNetAsset)) * 100).toFixed(2);
                    annualGrowthRateStr = `${annualNetChange >= 0 ? '+' : ''}${pct}%`;
                }

                yearsData.push({
                    yearIndex: y,
                    yearNum,
                    monthRows,
                    categoryYearTotals,
                    yearTotalBudgetLimit,
                    yearTotalRemaining: hasAnyBudgetLimitInYear ? yearTotalRemaining : null,
                    currentCash: decRow.currentCash,
                    decReserve: decRow.monthReserveFund,
                    decInvestableCash: decRow.monthInvestableCash,
                    decStockCost: decRow.stockCost,
                    decStockMarket: decRow.stockMarket,
                    decStockGainLoss: decRow.netStockGainLoss,
                    decPledge: decRow.stockPledge,
                    decLoan: decRow.creditLoan,
                    decAssets: decRow.estimatedAssets,
                    decNet: decRow.realNetAsset,
                    decRealNetAsset: decRow.realNetAsset,
                    annualNetChange,
                    annualGrowthRateStr,
                    decUnleveragedRatio: decRow.unleveragedRatio,
                    overviewYearTotalInc,
                    overviewYearTotalExp,
                    overviewYearTotalAdj,
                    overviewYearTotalNetFlow,
                    pnlYearTotalIncome,
                    pnlYearTotalExpense,
                    pnlYearTotalNet,
                    decRiskMetrics: decRow.riskMetrics
                });
            }
            return yearsData;
        }

        function calculateAndRender(shouldSave = true) {
            ensureMultiLedgerInitialized();
            syncActiveLedgerToStore();
            const startYear = parseInt(document.getElementById('startYear').value) || 2026;

            perLedgerCalculatedMap = {};
            const effIds = getEffectiveReportLedgerIds();
            const idsToCompute = Array.from(new Set([activeLedgerId, ...effIds]));
            idsToCompute.forEach(id => {
                perLedgerCalculatedMap[id] = computeYearsDataForSingleLedger(getLedgerBucket(id), startYear);
            });

            singleActiveYearsData = perLedgerCalculatedMap[activeLedgerId];
            consolidatedYearsData = computeConsolidatedYearsData(effIds, startYear);

            const isFlowLike = (currentViewMode === 'flow' || currentViewMode === 'risk' || currentViewMode === 'all');
            calculatedYearsData = (isFlowLike && !flowConsolidatedMode) ? singleActiveYearsData : consolidatedYearsData;

            renderLedgerBarsUI();
            renderCurrentView();
            if (shouldSave) scheduleSaveToLocalStorage(true);
        }

        function syncStickyHeaderOffsets() {
            document.querySelectorAll('table.flow-ledger-table').forEach(tbl => {
                const r1 = tbl.querySelector('thead tr:nth-child(1)');
                const r2 = tbl.querySelector('thead tr:nth-child(2)');
                if (r1) {
                    const h1 = Math.floor(r1.getBoundingClientRect().height) || 38;
                    tbl.style.setProperty('--thead-r1-h', `${h1}px`);
                    if (r2) {
                        // 必須量測非 rowspan="2" 的群組表頭 th，避免受左側「月份(rowspan=2)」拉高而產生縫隙
                        const groupTh = r2.querySelector('th:not([rowspan])');
                        const rawH2 = groupTh ? groupTh.getBoundingClientRect().height : r2.getBoundingClientRect().height;
                        const h2 = Math.floor(rawH2) || 50;
                        tbl.style.setProperty('--thead-r12-h', `${Math.max(h1 + 36, h1 + h2 - 1)}px`);
                    }
                }
            });
        }
        window.addEventListener('resize', syncStickyHeaderOffsets);

        let isSyncingTableScroll = false;
        function bindTableHorizontalSync() {
            const tables = Array.from(document.querySelectorAll('#tablesContainer .table-container'));
            if (tables.length <= 1) return;
            tables.forEach(tbl => {
                tbl.addEventListener('scroll', function() {
                    if (isSyncingTableScroll) return;
                    isSyncingTableScroll = true;
                    const targetLeft = this.scrollLeft;
                    tables.forEach(other => {
                        if (other !== this && other.scrollLeft !== targetLeft) {
                            other.scrollLeft = targetLeft;
                        }
                    });
                    requestAnimationFrame(() => {
                        isSyncingTableScroll = false;
                    });
                }, { passive: true });
            });
        }

        function renderCurrentView() {
            setTimeout(() => { if (typeof applyPnlWanUnitFormatToTables === 'function') applyPnlWanUnitFormatToTables(); }, 30);
            const container = document.getElementById('tablesContainer');
            if (!container || !calculatedYearsData || calculatedYearsData.length === 0) return;

            const prevWinScrollX = window.scrollX || window.pageXOffset || 0;
            const prevWinScrollY = window.scrollY || window.pageYOffset || 0;
            const existingContainers = Array.from(container.querySelectorAll('.table-container'));
            const prevTableScrollLeft = existingContainers.length > 0 ? existingContainers[0].scrollLeft : 0;
            const prevTableScrollTops = existingContainers.map(el => el.scrollTop);

            Object.values(pnlChartsInstances).forEach(chart => { if (chart && typeof chart.destroy === 'function') chart.destroy(); });
            pnlChartsInstances = {};
            if (multiPnLChartInstance) { multiPnLChartInstance.destroy(); multiPnLChartInstance = null; }
            if (multiPnLInvestChartInstance) { multiPnLInvestChartInstance.destroy(); multiPnLInvestChartInstance = null; }
            if (multiPnLBalanceChartInstance) { multiPnLBalanceChartInstance.destroy(); multiPnLBalanceChartInstance = null; }
            if (catPieChartInstance) { catPieChartInstance.destroy(); catPieChartInstance = null; }
            if (catBarChartInstance) { catBarChartInstance.destroy(); catBarChartInstance = null; }
            if (incPieChartInstance) { incPieChartInstance.destroy(); incPieChartInstance = null; }
            if (incBarChartInstance) { incBarChartInstance.destroy(); incBarChartInstance = null; }
            Object.values(tripleChartsMap).forEach(chart => { if (chart && typeof chart.destroy === 'function') chart.destroy(); });
            tripleChartsMap = {};

            const startIdx = Math.max(0, Math.min(MAX_YEARS - 1, (targetViewYear || 1) - 1));
            const viewRangeVal = Math.max(1, Math.min(MAX_YEARS, parseInt(document.getElementById('viewRange').value) || 10));
            const endIdx = Math.min(MAX_YEARS, startIdx + viewRangeVal);
            const yearsToDisplay = calculatedYearsData.slice(startIdx, endIdx);

            renderYearArchiveTray(yearsToDisplay);

            if (currentViewMode === 'flow' || currentViewMode === 'all') {
                updateTrendChart(yearsToDisplay);
                const includeRisk = (currentViewMode === 'all');
                const visibleYears = yearsToDisplay.filter(yData => !archivedLedgerYears[yData.yearNum]);
                if (visibleYears.length === 0) {
                    container.innerHTML = `<div class="all-archived-placeholder">📦 目前顯示範圍內的 ${yearsToDisplay.length} 個年度均已收納至上方收納列；點擊任一年份膠囊或「📂 全部展開」即可檢視。</div>`;
                } else {
                    const sharedColWidths = computeAdaptiveFlowColWidths(visibleYears, includeRisk);
                    let html = '';
                    visibleYears.forEach(yData => {
                        html += `<div class="table-container" data-ledger-year="${yData.yearNum}">${generatePlanBTable(yData, yData.yearIndex, includeRisk, sharedColWidths)}</div>`;
                    });
                    container.innerHTML = html;
                }
            } else if (currentViewMode === 'risk') {
                updateTrendChart(yearsToDisplay);
                const visibleYears = yearsToDisplay.filter(yData => !archivedLedgerYears[yData.yearNum]);
                if (visibleYears.length === 0) {
                    container.innerHTML = `<div class="all-archived-placeholder">📦 目前顯示範圍內的 ${yearsToDisplay.length} 個年度均已收納至上方收納列；點擊任一年份膠囊或「📂 全部展開」即可檢視。</div>`;
                } else {
                    let html = '';
                    visibleYears.forEach(yData => {
                        html += `<div class="table-container" data-ledger-year="${yData.yearNum}">${generateRiskOnlyTable(yData, yData.yearIndex)}</div>`;
                    });
                    container.innerHTML = html;
                }
            } else if (currentViewMode === 'pnl') {
                window.__sys04PnlYearsMap = {};
                let cardsHtml = '';
                yearsToDisplay.forEach(yData => {
                    window.__sys04PnlYearsMap[yData.yearNum] = { yData, yearIndex: yData.yearIndex };
                    const colCls = pnlCollapsedYears.has(yData.yearNum) ? ' is-collapsed' : '';
                    cardsHtml += `<div id="pnl_year_card_${yData.yearNum}" class="pnl-year-card${colCls}">${generatePnLViewHtml(yData, yData.yearIndex)}</div>`;
                });
                container.innerHTML = buildPnLControlBarHtml(yearsToDisplay) + `<div id="pnlYearsWrapper" class="pnl-mode-${pnlSectionMode}">${cardsHtml}</div>`;
                yearsToDisplay.forEach(yData => ensurePnLYearChartsRendered(yData.yearNum));
            } else if (currentViewMode === 'multi_pnl') {
                window.__sys04MultiPnlYears = yearsToDisplay;
                container.innerHTML = `<div class="pnl-year-card">${generateMultiPnLViewHtml(yearsToDisplay)}</div>`;
                initMultiPnLChart(yearsToDisplay);
            } else if (currentViewMode === 'category_stats') {
                container.innerHTML = `<div class="cat-stats-card">${generateCategoryStatsViewHtml()}</div>`;
                if (catStatsTimeFrame === 'triple_year') {
                    initTripleYearCategoryStatsCharts();
                } else if (catStatsTimeFrame === 'triple_month') {
                    initTripleMonthCategoryStatsCharts();
                } else {
                    initCategoryStatsCharts();
                }
            } else if (currentViewMode === 'calendar') {
                container.innerHTML = generateCalendarViewHtml();
            }

            bindTableHorizontalSync();
            syncStickyHeaderOffsets();
            requestAnimationFrame(syncStickyHeaderOffsets);
            setTimeout(syncStickyHeaderOffsets, 120);
            const restoreScrollPositions = () => {
                const newContainers = Array.from(container.querySelectorAll('.table-container'));
                if (newContainers.length > 0 && prevTableScrollLeft > 0) {
                    isSyncingTableScroll = true;
                    newContainers.forEach((el, idx) => {
                        el.scrollLeft = prevTableScrollLeft;
                        if (prevTableScrollTops[idx] !== undefined) {
                            el.scrollTop = prevTableScrollTops[idx];
                        }
                    });
                    requestAnimationFrame(() => {
                        isSyncingTableScroll = false;
                    });
                }
                if (prevWinScrollX > 0 || prevWinScrollY > 0) {
                    window.scrollTo(prevWinScrollX, prevWinScrollY);
                }
            };
            restoreScrollPositions();
            requestAnimationFrame(restoreScrollPositions);
        }

        function aggregateStatsHelper(isExpenseTarget, timeFrame, selYear, selMonth, rangeStart, rangeEnd) {
            const baseStartYear = parseInt(document.getElementById('startYear').value) || 2026;
            let startY = 1, endY = 1, startM = 0, endM = 11;

            if (timeFrame === 'month') {
                startY = endY = Math.max(1, Math.min(MAX_YEARS, selYear));
                startM = endM = Math.max(0, Math.min(11, selMonth));
            } else if (timeFrame === 'year' || timeFrame === 'triple_year') {
                startY = endY = Math.max(1, Math.min(MAX_YEARS, selYear));
            } else {
                const s = Math.max(1, Math.min(MAX_YEARS, rangeStart));
                const e = Math.max(1, Math.min(MAX_YEARS, rangeEnd));
                startY = Math.min(s, e);
                endY = Math.max(s, e);
            }

            const catMap = {};
            const dimKey = catStatsDimension || 'category';
            const hiddenMap = isExpenseTarget ? (hiddenExpCategoriesByDim[dimKey] || {}) : (hiddenIncCategoriesByDim[dimKey] || {});
            let rawDetailsCount = 0;

            const addEntryToMap = (groupLabel, amt, entryObj) => {
                if (!catMap[groupLabel]) {
                    catMap[groupLabel] = {
                        name: groupLabel,
                        amount: 0,
                        count: 0,
                        items: [],
                        isHidden: !!hiddenMap[groupLabel]
                    };
                }
                catMap[groupLabel].amount += amt;
                catMap[groupLabel].count += 1;
                catMap[groupLabel].items.push(entryObj);
                rawDetailsCount++;
            };

            const scopeLedgerIds = getEffectiveReportLedgerIds();
            const showLedgerTag = shouldShowLedgerBadges();

            scopeLedgerIds.forEach(lid => {
                const bucket = getLedgerBucket(lid);
                const bDetails = bucket.detailsData || {};
                const ledgerCalc = perLedgerCalculatedMap[lid] || computeYearsDataForSingleLedger(bucket, baseStartYear);

                for (let y = startY; y <= endY; y++) {
                    const yrNum = baseStartYear + (y - 1);
                    for (let m = startM; m <= endM; m++) {
                        const isMonthAutoWh = isAutoWithholdActiveForBucket(bucket, baseStartYear, y, m);
                        for (let c = 0; c < CATEGORIES.length; c++) {
                            const catObj = CATEGORIES[c];
                            if (catObj.allowNegative) continue;
                            if (Boolean(catObj.isExpense) !== isExpenseTarget) continue;

                            if (c === 9) {
                                if (catStatsWithholdMode === 'exclude') continue;
                                if (isMonthAutoWh) {
                                    const yDataObj = ledgerCalc[y - 1];
                                    const mRowObj = yDataObj && yDataObj.monthRows ? yDataObj.monthRows[m] : null;
                                    const autoAmt = mRowObj ? Math.abs(Math.round(Number(mRowObj.catVals[9]) || 0)) : 0;
                                    if (autoAmt > 0 && (catStatsPaymentFilter === 'all' || catStatsPaymentFilter === 'cash' || catStatsPaymentFilter === 'cash_and_transfer')) {
                                        const label = dimKey === 'account_group' ? '日常/固定支出'
                                            : (dimKey === 'payment_method' ? '💵 現金'
                                                : (dimKey === 'account_item' ? getAccountItemDisplayName(9) : '🤖 自動預扣支出'));
                                        addEntryToMap(label, autoAmt, {
                                            yearNum: yrNum,
                                            monthName: MONTHS[m],
                                            date: `${yrNum}-${String(m + 1).padStart(2, '0')}-01`,
                                            item: `🤖 自動預扣支出 (預算差額)`,
                                            amount: autoAmt,
                                            pm: 'cash',
                                            yIdx: y,
                                            mIdx: m,
                                            cellKey: `Y${y}_M${m}_Cat9`,
                                            cellTitle: getAccountItemDisplayName(9),
                                            ledgerId: lid,
                                            showLedgerTag
                                        });
                                    }
                                    continue;
                                }
                            }

                            const key = `Y${y}_M${m}_Cat${c}`;
                            const list = bDetails[key] || [];
                            list.forEach(it => {
                                const amt = Math.abs(Math.round(Number(it.amount) || 0));
                                if (amt === 0) return;

                                const payInfo = resolvePaymentInfo(it, c);
                                const pm = payInfo.pm;
                                if (isExpenseTarget && catStatsPaymentFilter !== 'all') {
                                    if (catStatsPaymentFilter === 'cash_and_transfer') {
                                        if (pm !== 'cash' && pm !== 'transfer') return;
                                    } else if (pm !== catStatsPaymentFilter) {
                                        return;
                                    }
                                }

                                const sysItemName = getAccountItemDisplayName(c);
                                const sysGroupName = getAccountGroupDisplayName(c);
                                const userCatName = (it.category || sysItemName).trim();

                                let groupLabel = userCatName;
                                if (dimKey === 'account_item') groupLabel = sysItemName;
                                else if (dimKey === 'account_group') groupLabel = sysGroupName;
                                else if (dimKey === 'payment_method') groupLabel = isExpenseTarget ? payInfo.label : sysGroupName;

                                const prefixNote = dimKey === 'category'
                                    ? `[${sysItemName}] ${it.item || ''}`
                                    : `[${userCatName}] ${it.item || ''}`;

                                addEntryToMap(groupLabel, amt, {
                                    yearNum: yrNum,
                                    monthName: MONTHS[m],
                                    date: it.date || '',
                                    item: prefixNote.trim(),
                                    amount: amt,
                                    pm,
                                    cardName: payInfo.cardName || null,
                                    bankName: payInfo.bankName || null,
                                    yIdx: y,
                                    mIdx: m,
                                    cellKey: key,
                                    cellTitle: sysItemName,
                                    ledgerId: lid,
                                    showLedgerTag
                                });
                            });
                        }
                    }
                }
            });

            const categoryArray = Object.values(catMap).sort((a, b) => b.amount - a.amount);
            const totalVisibleAmount = categoryArray.filter(c => !c.isHidden).reduce((sum, c) => sum + c.amount, 0);
            const totalDetailsCount = categoryArray.filter(c => !c.isHidden).reduce((sum, c) => sum + c.count, 0);

            let creditTotal = 0;
            let cashTotal = 0;
            let transferTotal = 0;
            if (isExpenseTarget) {
                categoryArray.filter(c => !c.isHidden).forEach(c => {
                    (c.items || []).forEach(it => {
                        if (it.pm === 'credit') creditTotal += it.amount;
                        else if (it.pm === 'transfer') transferTotal += it.amount;
                        else cashTotal += it.amount;
                    });
                });
            }

            categoryArray.forEach(c => {
                c.pct = (!c.isHidden && totalVisibleAmount > 0) ? (c.amount / totalVisibleAmount) * 100 : 0;
            });

            if (isExpenseTarget) {
                return { categoryArray, totalExpense: totalVisibleAmount, totalDetailsCount, rawDetailsCount, creditTotal, cashTotal, transferTotal };
            } else {
                return { categoryArray, totalIncome: totalVisibleAmount, totalDetailsCount, rawDetailsCount };
            }
        }

        function getAggregatedCategoryStats() {
            return aggregateStatsHelper(true, catStatsTimeFrame, catStatsSelectedYear, catStatsSelectedMonth, catStatsRangeStartYear, catStatsRangeEndYear);
        }

        function getAggregatedCategoryStatsCustom(timeFrame, selYear, selMonth, rangeStart, rangeEnd) {
            return aggregateStatsHelper(true, timeFrame, selYear, selMonth, rangeStart, rangeEnd);
        }

        function getAggregatedIncomeStats() {
            return aggregateStatsHelper(false, catStatsTimeFrame, catStatsSelectedYear, catStatsSelectedMonth, catStatsRangeStartYear, catStatsRangeEndYear);
        }

        function getAggregatedIncomeStatsCustom(timeFrame, selYear, selMonth, rangeStart, rangeEnd) {
            return aggregateStatsHelper(false, timeFrame, selYear, selMonth, rangeStart, rangeEnd);
        }

        function toggleCategoryVisibility(type, catName, isChecked) {
            const dimKey = catStatsDimension || 'category';
            if (type === 'exp') {
                if (!hiddenExpCategoriesByDim[dimKey]) hiddenExpCategoriesByDim[dimKey] = {};
                if (isChecked) delete hiddenExpCategoriesByDim[dimKey][catName];
                else hiddenExpCategoriesByDim[dimKey][catName] = true;
            } else {
                if (!hiddenIncCategoriesByDim[dimKey]) hiddenIncCategoriesByDim[dimKey] = {};
                if (isChecked) delete hiddenIncCategoriesByDim[dimKey][catName];
                else hiddenIncCategoriesByDim[dimKey][catName] = true;
            }
            renderCurrentView();
            scheduleSaveToLocalStorage(true);
        }

        function toggleCategoryDrawer(drawerId) {
            expandedDrawerMap[drawerId] = !expandedDrawerMap[drawerId];
            const row = document.getElementById(drawerId);
            const btn = document.getElementById('btn_' + drawerId);
            if (row) row.style.display = expandedDrawerMap[drawerId] ? 'table-row' : 'none';
            if (btn) {
                btn.innerHTML = expandedDrawerMap[drawerId]
                    ? '<i class="fa-solid fa-chevron-up"></i> 收合'
                    : '<i class="fa-solid fa-chevron-down"></i> 明細';
            }
        }

        let catDetailModalState = {
            type: 'exp',
            catName: '',
            items: [],
            sortKey: 'date',
            sortDir: 'asc'
        };

        let drawerDetailStore = {};

        function parseMonthSortValue(monthName) {
            const num = parseInt(String(monthName || '').replace(/[^0-9]/g, ''), 10);
            return isNaN(num) ? 0 : num;
        }

        function sortCategoryDetailItems(items, sortKey, sortDir) {
            const dir = sortDir === 'desc' ? -1 : 1;
            return [...(items || [])].sort((a, b) => {
                let cmp = 0;
                if (sortKey === 'yearNum') {
                    cmp = (Number(a.yearNum) || 0) - (Number(b.yearNum) || 0);
                    if (cmp === 0) cmp = parseMonthSortValue(a.monthName) - parseMonthSortValue(b.monthName);
                    if (cmp === 0) cmp = (a.date || '').localeCompare(b.date || '');
                } else if (sortKey === 'monthNum') {
                    cmp = parseMonthSortValue(a.monthName) - parseMonthSortValue(b.monthName);
                    if (cmp === 0) cmp = (Number(a.yearNum) || 0) - (Number(b.yearNum) || 0);
                    if (cmp === 0) cmp = (a.date || '').localeCompare(b.date || '');
                } else if (sortKey === 'amount') {
                    cmp = (Number(a.amount) || 0) - (Number(b.amount) || 0);
                } else if (sortKey === 'item') {
                    cmp = String(a.item || '').localeCompare(String(b.item || ''), 'zh-Hant');
                } else {
                    cmp = String(a.date || '').localeCompare(String(b.date || ''));
                }
                return cmp * dir;
            });
        }

        function buildDrawerTableInnerHtml(drawerId) {
            const entry = drawerDetailStore[drawerId];
            if (!entry) return '';
            const { type, catName, items, sortKey, sortDir } = entry;
            const sortedItems = sortCategoryDetailItems(items, sortKey, sortDir);
            const totalAmt = sortedItems.reduce((s, it) => s + (Number(it.amount) || 0), 0);
            const isExp = (type === 'exp');
            const colorCls = isExp ? 'expense-text' : 'profit-text';
            const signChar = isExp ? '-$' : '+$';
            const cColor = getCategoryColor(catName, false);
            const arrow = sortDir === 'asc' ? '▲' : '▼';

            const cols = [
                { key: 'yearNum', label: '西元年', style: '', cls: 'col-drawer-year' },
                { key: 'monthNum', label: '月份', style: '', cls: 'col-drawer-month' },
                { key: 'date', label: '日期', style: '', cls: 'col-drawer-date' },
                { key: 'item', label: '明細說明', style: '', cls: 'col-drawer-item' },
                { key: 'amount', label: '金額', style: '', cls: 'col-drawer-amount' }
            ];

            const thColsHtml = cols.map(col => {
                const isActive = (sortKey === col.key);
                return `<th class="sortable-th ${col.cls} ${isActive ? 'active-sort' : ''}" style="${col.style}" onclick="sortCategoryDrawer('${drawerId}', '${col.key}')" title="點擊依「${col.label}」切換升冪/降冪排序">${col.label}<span class="sort-indicator">${isActive ? arrow : ''}</span></th>`;
            }).join('') + `<th class="col-drawer-action">定位</th>`;

            const visibleLimit = entry.visibleLimit || 30;
            const visibleItems = sortedItems.slice(0, visibleLimit);
            const hiddenCount = sortedItems.length - visibleItems.length;
            const tbodyRowsHtml = sortedItems.length === 0
                ? '<tr><td colspan="6" style="text-align:center; padding:8px;">無明細</td></tr>'
                : visibleItems.map(it => {
                    const lBadge = (shouldShowLedgerBadges() && it.ledgerId) ? renderLedgerMiniBadge(it.ledgerId, false) : '';
                    const payBadge = isExp ? (it.pm === 'credit' ? `<span class="pay-badge-credit">${it.cardName ? '💳 ' + escapeHtml(it.cardName) : '💳'}</span>` : (it.pm === 'transfer' ? `<span class="pay-badge-transfer">${it.bankName ? '🏦 ' + escapeHtml(it.bankName) : '🏦'}</span>` : `<span class="pay-badge-cash">${it.bankName ? '💵 ' + escapeHtml(it.bankName) : '💵'}</span>`)) : '';
                    const jumpBtn = (it.yIdx && it.cellKey)
                        ? `<button type="button" class="btn-jump-edit" onclick="jumpToCellAndEdit(${it.yIdx}, ${it.mIdx}, '${it.cellKey}', '${escapeJsAttr(it.cellTitle || '')}', null, false, '${escapeJsAttr(it.ledgerId || activeLedgerId)}')">編輯</button>`
                        : '-';
                    return `
                        <tr>
                            <td class="mono col-drawer-year">${escapeHtml(it.yearNum || '')}年</td>
                            <td class="mono col-drawer-month">${escapeHtml(it.monthName || '')}</td>
                            <td class="mono col-drawer-date">${escapeHtml(it.date || '-')}</td>
                            <td class="col-drawer-item">${lBadge}${payBadge}${escapeHtml(it.item || '-')}</td>
                            <td class="mono col-drawer-amount ${colorCls}">${signChar}${Number(it.amount || 0).toLocaleString()}</td>
                            <td class="col-drawer-action">${jumpBtn}</td>
                        </tr>
                    `;
                }).join('') + (hiddenCount > 0 ? `
                    <tr>
                        <td colspan="6" style="text-align:center; padding:8px 10px; background:#f8faf8;">
                            <span style="font-size:12px; color:var(--sage-muted); margin-right:10px;">目前顯示前 ${visibleItems.length} 筆（尚餘 ${hiddenCount} 筆）</span>
                            <button type="button" class="btn-sub" style="padding:3px 10px; font-size:11.5px; margin-right:6px;" onclick="expandCategoryDrawerMore('${drawerId}')">載入更多 (+30 筆)</button>
                            <button type="button" class="btn-sub" style="padding:3px 10px; font-size:11.5px;" onclick="openCategoryDetailModalFromDrawer('${drawerId}')">🔍 開啟全景分頁檢視</button>
                        </td>
                    </tr>
                ` : '');

            return `
                <thead>
                    <tr class="cat-detail-top-title-row">
                        <th colspan="6">
                            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:nowrap; white-space:nowrap; gap:12px;">
                                <span><span class="cat-color-badge" style="background-color:${cColor}; border-color:rgba(255,255,255,0.5);"></span>${isExp ? '🍕 消費' : '💰 收入'}項目：【${escapeHtml(catName)}】明細表（點擊欄位表頭可排序）</span>
                                <span class="mono" style="font-size:11.5px; opacity:0.95;">共 ${sortedItems.length} 筆｜小計 ${signChar}${totalAmt.toLocaleString()}</span>
                            </div>
                        </th>
                    </tr>
                    <tr class="cat-detail-col-row">
                        ${thColsHtml}
                    </tr>
                </thead>
                <tbody>
                    ${tbodyRowsHtml}
                </tbody>
            `;
        }

        function registerDrawerSortData(drawerId, type, catName, items) {
            const prev = drawerDetailStore[drawerId];
            drawerDetailStore[drawerId] = {
                type, catName, items: items || [],
                sortKey: prev ? prev.sortKey : 'date',
                sortDir: prev ? prev.sortDir : 'asc'
            };
            return buildDrawerTableInnerHtml(drawerId);
        }

        function expandCategoryDrawerMore(drawerId) {
            const entry = drawerDetailStore[drawerId];
            if (!entry) return;
            entry.visibleLimit = (entry.visibleLimit || 30) + 30;
            const tableEl = document.getElementById('table_' + drawerId);
            if (tableEl) tableEl.innerHTML = buildDrawerTableInnerHtml(drawerId);
        }

        function openCategoryDetailModalFromDrawer(drawerId) {
            const entry = drawerDetailStore[drawerId];
            if (!entry) return;
            catDetailModalState = {
                type: entry.type,
                catName: entry.catName,
                items: entry.items || [],
                sortKey: entry.sortKey || 'date',
                sortDir: entry.sortDir || 'asc',
                ledgerFilter: 'ALL',
                keyword: '',
                page: 1,
                pageSize: 30
            };
            renderCatDetailModalTable();
            document.getElementById('catDetailViewModal').style.display = 'flex';
        }

        function sortCategoryDrawer(drawerId, sortKey) {
            const entry = drawerDetailStore[drawerId];
            if (!entry) return;
            if (entry.sortKey === sortKey) {
                entry.sortDir = entry.sortDir === 'asc' ? 'desc' : 'asc';
            } else {
                entry.sortKey = sortKey;
                entry.sortDir = (sortKey === 'amount') ? 'desc' : 'asc';
            }
            const tableEl = document.getElementById('table_' + drawerId);
            if (tableEl) tableEl.innerHTML = buildDrawerTableInnerHtml(drawerId);
        }

        function setCatDetailModalLedgerFilter(lid) {
            catDetailModalState.ledgerFilter = lid;
            catDetailModalState.page = 1;
            renderCatDetailModalTable();
        }

        function setCatDetailModalKeyword(val) {
            catDetailModalState.keyword = val || '';
            catDetailModalState.page = 1;
            renderCatDetailModalTable(true);
        }

        function setCatDetailModalPageSize(val) {
            catDetailModalState.pageSize = val === 'ALL' ? 999999 : (parseInt(val, 10) || 30);
            catDetailModalState.page = 1;
            renderCatDetailModalTable();
        }

        function setCatDetailModalPage(p) {
            catDetailModalState.page = Math.max(1, p);
            renderCatDetailModalTable();
        }

        function renderCatDetailModalTable(preserveInputFocus = false) {
            const { type, catName, items, sortKey, sortDir } = catDetailModalState;
            const ledgerFilter = catDetailModalState.ledgerFilter || 'ALL';
            const keyword = (catDetailModalState.keyword || '').trim().toLowerCase();
            const pageSize = catDetailModalState.pageSize || 30;
            const isExp = (type === 'exp');
            const colorCls = isExp ? 'expense-text' : 'profit-text';
            const signChar = isExp ? '-$' : '+$';
            const cColor = getCategoryColor(catName, false);

            // 帳本計數與小計
            const ledgerStats = {};
            (items || []).forEach(it => {
                const lid = it.ledgerId || activeLedgerId;
                if (!ledgerStats[lid]) ledgerStats[lid] = { count: 0, sum: 0 };
                ledgerStats[lid].count += 1;
                ledgerStats[lid].sum += (Number(it.amount) || 0);
            });
            const distinctLids = Object.keys(ledgerStats);

            // 渲染篩選列
            const filterBar = document.getElementById('catDetailModalFilterBar');
            if (filterBar && !preserveInputFocus) {
                const showToolbar = (items && items.length > 10) || (shouldShowLedgerBadges() && distinctLids.length > 1);
                if (showToolbar) {
                    const ledgerPillsHtml = (shouldShowLedgerBadges() && distinctLids.length > 1)
                        ? `<div class="detail-filter-pills">
                                <button type="button" class="detail-filter-pill ${ledgerFilter === 'ALL' ? 'active' : ''}" onclick="setCatDetailModalLedgerFilter('ALL')">全部 (${items.length})</button>
                                ${distinctLids.map(lid => {
                                    const lObj = getLedgerMeta(lid);
                                    const st = ledgerStats[lid];
                                    return `<button type="button" class="detail-filter-pill ${ledgerFilter === lid ? 'active' : ''}" onclick="setCatDetailModalLedgerFilter('${escapeJsAttr(lid)}')" title="小計 ${signChar}${st.sum.toLocaleString()}">${escapeHtml(lObj ? (lObj.icon || '📒') + ' ' + lObj.name : lid)} (${st.count})</button>`;
                                }).join('')}
                           </div>`
                        : `<div class="detail-filter-pills"><span style="font-size:12px; color:var(--sage-muted); font-weight:600;">快速篩選與分頁</span></div>`;
                    const pageSizeVal = pageSize >= 999999 ? 'ALL' : String(pageSize);
                    filterBar.innerHTML = `
                        ${ledgerPillsHtml}
                        <div class="detail-filter-controls">
                            <input type="text" id="catDetailKeywordInput" placeholder="🔍 篩選項目／卡片..." value="${escapeHtml(catDetailModalState.keyword || '')}" oninput="setCatDetailModalKeyword(this.value)">
                            <select onchange="setCatDetailModalPageSize(this.value)" title="每頁顯示筆數">
                                <option value="30" ${pageSizeVal === '30' ? 'selected' : ''}>30 筆/頁</option>
                                <option value="50" ${pageSizeVal === '50' ? 'selected' : ''}>50 筆/頁</option>
                                <option value="100" ${pageSizeVal === '100' ? 'selected' : ''}>100 筆/頁</option>
                                <option value="ALL" ${pageSizeVal === 'ALL' ? 'selected' : ''}>顯示全部</option>
                            </select>
                        </div>
                    `;
                    filterBar.style.display = 'flex';
                } else {
                    filterBar.style.display = 'none';
                }
            }

            // 篩選 -> 排序 -> 分頁
            const filteredItems = (items || []).filter(it => {
                if (ledgerFilter !== 'ALL' && (it.ledgerId || activeLedgerId) !== ledgerFilter) return false;
                if (keyword) {
                    const hay = `${it.item || ''} ${it.cardName || ''} ${it.bankName || ''} ${it.date || ''}`.toLowerCase();
                    if (!hay.includes(keyword)) return false;
                }
                return true;
            });
            const sortedItems = sortCategoryDetailItems(filteredItems, sortKey, sortDir);
            const totalAmt = sortedItems.reduce((s, it) => s + (Number(it.amount) || 0), 0);

            const totalCount = sortedItems.length;
            const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
            let curPage = catDetailModalState.page || 1;
            if (curPage > totalPages) curPage = totalPages;
            catDetailModalState.page = curPage;
            const startIdx = (curPage - 1) * pageSize;
            const pageItems = sortedItems.slice(startIdx, startIdx + pageSize);

            const sortFieldNames = { yearNum: '西元年', monthNum: '月份', date: '日期', item: '明細說明', amount: '金額' };
            const dirLabel = sortDir === 'asc' ? '由小到大 / 由舊到新' : '由大到小 / 由新到舊';

            document.getElementById('catDetailModalTitle').innerText = `${isExp ? '🍕 消費' : '💰 收入'}統計全景明細：【${catName}】`;
            const filterHint = (totalCount !== (items || []).length) ? `（已篩選 ${totalCount} / ${(items || []).length} 筆）` : '';
            document.getElementById('catDetailModalSummary').innerText = `共計 ${totalCount} 筆流水帳紀錄${filterHint}（目前依「${sortFieldNames[sortKey] || '日期'}」${dirLabel}排序，點擊表頭可切換）`;
            document.getElementById('catDetailModalTotal').innerText = `${signChar}${totalAmt.toLocaleString()}`;

            const topHeaderEl = document.getElementById('catDetailModalTableTopHeader');
            if (topHeaderEl) {
                topHeaderEl.innerHTML = `
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:nowrap; white-space:nowrap; gap:12px;">
                        <span><span class="cat-color-badge" style="background-color:${cColor}; border-color:rgba(255,255,255,0.5);"></span>${isExp ? '🍕 消費' : '💰 收入'}項目：【${escapeHtml(catName)}】</span>
                        <span class="mono" style="font-size:11.5px; opacity:0.95;">共 ${totalCount} 筆｜合計 ${signChar}${totalAmt.toLocaleString()}</span>
                    </div>
                `;
            }

            ['yearNum', 'monthNum', 'date', 'item', 'amount'].forEach(k => {
                const ind = document.getElementById('modalSort_' + k);
                if (ind) {
                    const th = ind.parentElement;
                    if (k === sortKey) {
                        ind.innerText = sortDir === 'asc' ? '▲' : '▼';
                        if (th) th.classList.add('active-sort');
                    } else {
                        ind.innerText = '';
                        if (th) th.classList.remove('active-sort');
                    }
                }
            });

            const tbody = document.getElementById('catDetailModalTbody');
            if (pageItems.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:16px; color:var(--sage-muted);">無符合條件的明細紀錄</td></tr>';
            } else {
                const showBadge = shouldShowLedgerBadges();
                tbody.innerHTML = pageItems.map(it => {
                    const lBadge = (showBadge && it.ledgerId) ? renderLedgerMiniBadge(it.ledgerId, false) : '';
                    const payBadge = isExp ? (it.pm === 'credit' ? `<span class="pay-badge-credit">${it.cardName ? '💳 ' + escapeHtml(it.cardName) : '💳'}</span>` : (it.pm === 'transfer' ? `<span class="pay-badge-transfer">${it.bankName ? '🏦 ' + escapeHtml(it.bankName) : '🏦'}</span>` : `<span class="pay-badge-cash">${it.bankName ? '💵 ' + escapeHtml(it.bankName) : '💵'}</span>`)) : '';
                    const jumpBtn = (it.yIdx && it.cellKey)
                        ? `<button type="button" class="btn-jump-edit" onclick="jumpToCellAndEdit(${it.yIdx}, ${it.mIdx}, '${it.cellKey}', '${escapeJsAttr(it.cellTitle || '')}', null, false, '${escapeJsAttr(it.ledgerId || activeLedgerId)}')">編輯</button>`
                        : '-';
                    return `
                        <tr>
                            <td class="mono col-drawer-year">${escapeHtml(it.yearNum || '')}年</td>
                            <td class="mono col-drawer-month">${escapeHtml(it.monthName || '')}</td>
                            <td class="mono col-drawer-date">${escapeHtml(it.date || '-')}</td>
                            <td class="col-drawer-item">${lBadge}${payBadge}${escapeHtml(it.item || '-')}</td>
                            <td class="mono col-drawer-amount ${colorCls}" style="font-weight:700;">${signChar}${Number(it.amount || 0).toLocaleString()}</td>
                            <td class="col-drawer-action">${jumpBtn}</td>
                        </tr>
                    `;
                }).join('');
            }

            const pagerEl = document.getElementById('catDetailModalPager');
            if (pagerEl) {
                if (totalCount > pageSize) {
                    pagerEl.innerHTML = `
                        <span>顯示第 <strong>${startIdx + 1}–${Math.min(startIdx + pageSize, totalCount)}</strong> 筆 / 共 <strong>${totalCount}</strong> 筆</span>
                        <div class="detail-pager-btns">
                            <button type="button" class="detail-pager-btn" ${curPage <= 1 ? 'disabled' : ''} onclick="setCatDetailModalPage(1)">«</button>
                            <button type="button" class="detail-pager-btn" ${curPage <= 1 ? 'disabled' : ''} onclick="setCatDetailModalPage(${curPage - 1})">‹ 上一頁</button>
                            <span style="padding:0 8px; font-weight:700;">第 ${curPage} / ${totalPages} 頁</span>
                            <button type="button" class="detail-pager-btn" ${curPage >= totalPages ? 'disabled' : ''} onclick="setCatDetailModalPage(${curPage + 1})">下一頁 ›</button>
                            <button type="button" class="detail-pager-btn" ${curPage >= totalPages ? 'disabled' : ''} onclick="setCatDetailModalPage(${totalPages})">»</button>
                        </div>
                    `;
                    pagerEl.style.display = 'flex';
                } else {
                    pagerEl.style.display = 'none';
                }
            }
        }

        function sortCatDetailModal(sortKey) {
            if (catDetailModalState.sortKey === sortKey) {
                catDetailModalState.sortDir = catDetailModalState.sortDir === 'asc' ? 'desc' : 'asc';
            } else {
                catDetailModalState.sortKey = sortKey;
                catDetailModalState.sortDir = (sortKey === 'amount') ? 'desc' : 'asc';
            }
            catDetailModalState.page = 1;
            renderCatDetailModalTable();
        }

        function openCategoryDetailModal(type, catName, encodedItems) {
            let items = [];
            try { items = JSON.parse(decodeURIComponent(encodedItems)); } catch (e) { items = []; }

            catDetailModalState = {
                type, catName, items, sortKey: 'date', sortDir: 'asc',
                ledgerFilter: 'ALL', keyword: '', page: 1, pageSize: 30
            };
            renderCatDetailModalTable();
            document.getElementById('catDetailViewModal').style.display = 'flex';
        }

        function closeCatDetailModal() {
            document.getElementById('catDetailViewModal').style.display = 'none';
        }

        /* -------------------------------------------------------------
           🖱️ 全站彈出視窗拖曳移動與位置記憶引擎（GPU transform、零背景耗能）
           ------------------------------------------------------------- */
        const MODAL_POS_STORAGE_KEY = 'SYS04_MODAL_POSITIONS_V1';
        let lastModalDragEndAt = 0;

        function loadModalPositions() {
            try {
                const raw = localStorage.getItem(MODAL_POS_STORAGE_KEY);
                const parsed = raw ? JSON.parse(raw) : {};
                return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
            } catch (e) {
                return {};
            }
        }

        function saveModalPositions(posMap) {
            try {
                localStorage.setItem(MODAL_POS_STORAGE_KEY, JSON.stringify(posMap));
            } catch (e) {}
        }

        const modalPositionState = loadModalPositions();

        function clampModalOffset(dialog, dx, dy) {
            const curX = Number(dialog.dataset.dragX) || 0;
            const curY = Number(dialog.dataset.dragY) || 0;
            const rect = dialog.getBoundingClientRect();
            if (!rect.width || !rect.height) return { x: dx, y: dy };

            const baseLeft = rect.left - curX;
            const baseTop = rect.top - curY;
            const vw = window.innerWidth;
            const vh = window.innerHeight;

            const keepVisibleX = Math.min(180, Math.max(80, Math.round(rect.width * 0.25)));
            const minX = keepVisibleX - rect.width - baseLeft;
            const maxX = vw - keepVisibleX - baseLeft;
            const minY = 8 - baseTop;
            const maxY = Math.max(minY, vh - 56 - baseTop);

            return {
                x: Math.round(Math.min(maxX, Math.max(minX, dx))),
                y: Math.round(Math.min(maxY, Math.max(minY, dy)))
            };
        }

        function applyModalOffset(modalId, dialog, dx, dy, persist = false) {
            const clamped = clampModalOffset(dialog, dx, dy);
            dialog.dataset.dragX = String(clamped.x);
            dialog.dataset.dragY = String(clamped.y);
            dialog.style.transform = (clamped.x === 0 && clamped.y === 0)
                ? ''
                : `translate3d(${clamped.x}px, ${clamped.y}px, 0)`;
            if (persist && modalId) {
                modalPositionState[modalId] = { x: clamped.x, y: clamped.y };
                saveModalPositions(modalPositionState);
            }
        }

        function restoreModalSavedPosition(modalEl) {
            if (!modalEl || !modalEl.id) return;
            const dialog = modalEl.querySelector('.modal-content, .manual-modal-content');
            if (!dialog) return;
            const saved = modalPositionState[modalEl.id];
            if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') {
                applyModalOffset(modalEl.id, dialog, saved.x, saved.y, false);
            }
        }

        function initDraggableModals() {
            const modals = document.querySelectorAll('.modal');
            modals.forEach(modalEl => {
                const dialog = modalEl.querySelector('.modal-content, .manual-modal-content');
                const header = dialog ? dialog.querySelector('.modal-header') : null;
                if (!dialog || !header || header.dataset.dragInit === '1') return;
                header.dataset.dragInit = '1';
                if (!header.getAttribute('title')) {
                    header.setAttribute('title', '按住拖曳移動視窗，雙擊標題列恢復置中');
                }

                let dragging = false;
                let moved = false;
                let startPointerX = 0;
                let startPointerY = 0;
                let startOffsetX = 0;
                let startOffsetY = 0;
                let activePointerId = null;

                header.addEventListener('pointerdown', e => {
                    if (e.button !== 0 && e.pointerType === 'mouse') return;
                    if (e.target.closest('.close-btn, button, input, select, textarea, a')) return;
                    dragging = true;
                    moved = false;
                    activePointerId = e.pointerId;
                    startPointerX = e.clientX;
                    startPointerY = e.clientY;
                    startOffsetX = Number(dialog.dataset.dragX) || 0;
                    startOffsetY = Number(dialog.dataset.dragY) || 0;
                    header.classList.add('is-dragging');
                    dialog.classList.add('is-dragging');
                    if (header.setPointerCapture) {
                        try { header.setPointerCapture(e.pointerId); } catch (err) {}
                    }
                });

                header.addEventListener('pointermove', e => {
                    if (!dragging || e.pointerId !== activePointerId) return;
                    const deltaX = e.clientX - startPointerX;
                    const deltaY = e.clientY - startPointerY;
                    if (!moved && (Math.abs(deltaX) > 2 || Math.abs(deltaY) > 2)) {
                        moved = true;
                    }
                    if (moved) {
                        applyModalOffset(modalEl.id, dialog, startOffsetX + deltaX, startOffsetY + deltaY, false);
                    }
                });

                const finishDrag = e => {
                    if (!dragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
                    dragging = false;
                    activePointerId = null;
                    header.classList.remove('is-dragging');
                    dialog.classList.remove('is-dragging');
                    if (header.releasePointerCapture) {
                        try { header.releasePointerCapture(e.pointerId); } catch (err) {}
                    }
                    if (moved) {
                        lastModalDragEndAt = Date.now();
                        const finalX = Number(dialog.dataset.dragX) || 0;
                        const finalY = Number(dialog.dataset.dragY) || 0;
                        applyModalOffset(modalEl.id, dialog, finalX, finalY, true);
                    }
                };

                header.addEventListener('pointerup', finishDrag);
                header.addEventListener('pointercancel', finishDrag);

                header.addEventListener('dblclick', e => {
                    if (e.target.closest('.close-btn, button, input, select, textarea, a')) return;
                    applyModalOffset(modalEl.id, dialog, 0, 0, true);
                });

                const observer = new MutationObserver(() => {
                    if (window.getComputedStyle(modalEl).display !== 'none') {
                        requestAnimationFrame(() => restoreModalSavedPosition(modalEl));
                    }
                });
                observer.observe(modalEl, { attributes: true, attributeFilter: ['style'] });
            });

            window.addEventListener('resize', () => {
                document.querySelectorAll('.modal').forEach(modalEl => {
                    if (window.getComputedStyle(modalEl).display !== 'none') {
                        const dialog = modalEl.querySelector('.modal-content, .manual-modal-content');
                        if (dialog) {
                            const curX = Number(dialog.dataset.dragX) || 0;
                            const curY = Number(dialog.dataset.dragY) || 0;
                            applyModalOffset(modalEl.id, dialog, curX, curY, false);
                        }
                    }
                });
            });
        }

        window.onclick = function(event) {
            if (Date.now() - lastModalDragEndAt < 250) return;
            if (event.target == document.getElementById('detailModal')) closeModal();
            if (event.target == document.getElementById('manualModal')) closeManualModal();
            if (event.target == document.getElementById('catDetailViewModal')) closeCatDetailModal();
            if (event.target == document.getElementById('categoryManagerModal')) closeCategoryManagerModal();
            if (event.target == document.getElementById('cardManagerModal')) closeCardManagerModal();
            if (event.target == document.getElementById('quickAddModal')) closeQuickAddModal();
            if (event.target == document.getElementById('globalSearchModal')) closeGlobalSearchModal();
        };

        window.addEventListener('pagehide', function() { if (!hasPendingRemoteSync) saveToLocalStorage(true); });
        window.addEventListener('beforeunload', function() { if (!hasPendingRemoteSync) saveToLocalStorage(true); });
        document.addEventListener('visibilitychange', function() {
            if (document.visibilityState === 'hidden' && !hasPendingRemoteSync) saveToLocalStorage(true);
        });

        window.onload = async function() {
            await loadFromLocalStorage();
            updateYearOptions();
            updateCategorySelectOptions();
            updatePaymentSelectOptions();
            syncTrendGranularityUI(trendChartGranularity);
            syncViewTabUI(currentViewMode);
            lastSavedDataFingerprint = computeCurrentMemoryFingerprint();
            if (window.Sys04DcaPlans && typeof Sys04DcaPlans.init === 'function') {
                Sys04DcaPlans.init({
                    getDcaPlans: () => dcaPlans,
                    setDcaPlans: (arr) => {
                        dcaPlans = Array.isArray(arr) ? arr : [];
                        syncActiveLedgerToStore();
                    },
                    getDetailsData: () => detailsData,
                    getStartYear: () => parseInt(document.getElementById('startYear')?.value, 10) || new Date().getFullYear(),
                    isMonthClosed: (y, m) => isMonthClosed(y, m),
                    billingYmToCellCoord: (ym) => billingYmToCellCoord(ym),
                    parsePaymentSelectValue: (v) => parsePaymentSelectValue(v),
                    buildPaymentSelectHtmlOptions: () => buildPaymentSelectHtmlOptions(),
                    getCurrentActiveKey: () => currentActiveKey,
                    pushHistory: () => pushHistory(),
                    showToast: (msg, type, dur) => showToast(msg, type, dur),
                    onAfterDcaChange: async (pushUndo) => {
                        if (pushUndo) pushHistory();
                        ensureBuiltinDividendCategory();
                        updateCategorySelectOptions();
                        syncActiveLedgerToStore();
                        calculateAndRender(false);
                        const dm = document.getElementById('detailModal');
                        if (dm && dm.style.display === 'flex' && typeof renderDetailList === 'function') {
                            renderDetailList();
                        }
                        await saveToLocalStorage(true);
                    }
                });
            }
            if (window.Sys04NetWorthSync && typeof Sys04NetWorthSync.init === 'function') {
                await Sys04NetWorthSync.init({
                    getStartYear: () => parseInt(document.getElementById('startYear')?.value, 10) || new Date().getFullYear(),
                    isMonthClosed: (y, m) => isMonthClosed(y, m),
                    getDetailsData: () => detailsData,
                    showToast: (msg, type, dur) => showToast(msg, type, dur),
                    onAfterSync: async (shouldSave) => {
                        syncActiveLedgerToStore();
                        calculateAndRender(false);
                        const dm = document.getElementById('detailModal');
                        if (dm && dm.style.display === 'flex' && typeof renderDetailList === 'function') {
                            renderDetailList();
                        }
                        await saveToLocalStorage(true);
                    }
                });
                if (Sys04NetWorthSync.getEnabledCount() > 0) {
                    await Sys04NetWorthSync.syncEnabledColumns({ silent: true });
                }
            }
            if (window.Sys04DebtSim && typeof Sys04DebtSim.init === 'function') {
                await Sys04DebtSim.init({
                    getYearsData: () => perLedgerCalculatedMap[activeLedgerId] || [],
                    showToast: (msg, type, dur) => showToast(msg, type, dur),
                    onRollDownToggled: () => calculateAndRender(false),
                    onExternalDataReady: () => calculateAndRender(false)
                });
            }
            calculateAndRender(false);
            updateUndoRedoButtons();
            initDraggableModals();
        };

/* === SmartImportCenter === */
const SmartImportCenter = {
        MEMORY_KEY: 'sys04_smart_merchant_memory_v1',
        TEMPLATE_KEY: 'sys04_smart_csv_templates_v1',
        activeTab: 'single',
        pending: [],
        qrScanner: null,
        qrScanning: false,
        qrJsQrTimer: null,
        torchOn: false,
        zoomOn: false,
        lastScannedQrText: '',
        lastScannedAt: 0,
        pendingRightQrItems: [],
        pendingRightQrAt: 0,
        speechRec: null,
        voiceActive: false,
        voiceAccumulated: '',
        voiceSessionFinal: '',
        voiceSessionInterim: '',
        pdfPendingBuffer: null,
        pdfPendingFileName: '',
        pdfExtractedRows: [],
        // 第二軌互動式欄位對應暫存狀態
        csvState: {
            fileName: '',
            workbook: null,
            sheetNames: [],
            activeSheet: '',
            rawRows: [],
            headerRowIdx: 0,
            headers: []
        },

        // ---------- 初始化與整合視窗控制 ----------
        onQuickModalOpen() {
            this.populatePaymentDropdowns();
            this.updateMemoryBadge();
            this.switchTab('single');
            this.renderPendingList();
        },

        onQuickModalClose() {
            this.stopCameraScan();
            if (this.voiceActive) {
                this.voiceActive = false;
                if (this.speechRec) { try { this.speechRec.stop(); } catch (e) {} }
            }
        },

        syncModalLayout() {
            const content = document.getElementById('quickAddModalContent');
            const pendingSec = document.getElementById('siPendingSection');
            const hasPending = this.pending.length > 0;
            const showPending = hasPending || this.activeTab === 'qr' || this.activeTab === 'csv';
            if (pendingSec) pendingSec.style.display = showPending ? 'block' : 'none';
            if (content) {
                const needWide = this.activeTab !== 'single' || hasPending;
                content.classList.toggle('si-wide', needWide);
            }
        },

        switchTab(tab) {
            this.activeTab = tab;
            if (tab !== 'qr') this.stopCameraScan();
            document.querySelectorAll('#quickAddModal .si-tab-btn').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.tab === tab);
            });
            document.querySelectorAll('#quickAddModal .si-panel').forEach(p => p.classList.remove('active'));
            const map = { single: 'siPanelSingle', qr: 'siPanelQr', csv: 'siPanelCsv', memory: 'siPanelMemory' };
            const target = document.getElementById(map[tab]);
            if (target) target.classList.add('active');
            if (tab === 'memory') {
                this.renderMemoryList();
                this.renderTemplateList();
            }
            this.syncModalLayout();
        },

        populatePaymentDropdowns() {
            const optsHtml = (typeof buildPaymentSelectHtmlOptions === 'function')
                ? buildPaymentSelectHtmlOptions()
                : '<option value="cash">💵 現金（未指定）</option>';
            ['siQrDefaultPay', 'siCsvDefaultPay'].forEach(id => {
                const sel = document.getElementById(id);
                if (!sel) return;
                const prev = sel.value;
                sel.innerHTML = optsHtml;
                if (prev && Array.from(sel.options).some(o => o.value === prev)) sel.value = prev;
            });
        },

        // ---------- 商家記憶庫（底層統編/原始摘要 → 自訂乾淨項目說明 + 分類 + 卡片） ----------
        loadMemory() {
            try {
                const raw = localStorage.getItem(this.MEMORY_KEY);
                return raw ? JSON.parse(raw) : {};
            } catch (e) { return {}; }
        },

        saveMemory(memObj) {
            try { localStorage.setItem(this.MEMORY_KEY, JSON.stringify(memObj)); } catch (e) {}
            this.updateMemoryBadge();
        },

        updateMemoryBadge() {
            const mem = this.loadMemory();
            const cnt = Object.keys(mem).length;
            const el = document.getElementById('siMemoryCountBadge');
            if (el) el.textContent = `🧠 已記憶 ${cnt} 家商家`;
        },

        normalizeRawKey(str) {
            return String(str || '').replace(/\s+/g, ' ').trim().slice(0, 24);
        },

        lookupMerchantMemory(taxId, rawMerchant) {
            const mem = this.loadMemory();
            if (taxId && mem[`tax:${taxId}`]) return { key: `tax:${taxId}`, rule: mem[`tax:${taxId}`] };
            const norm = this.normalizeRawKey(rawMerchant);
            if (norm && mem[`raw:${norm}`]) return { key: `raw:${norm}`, rule: mem[`raw:${norm}`] };
            if (norm && mem[`kw:${norm.slice(0, 14)}`]) return { key: `kw:${norm.slice(0, 14)}`, rule: mem[`kw:${norm.slice(0, 14)}`] };
            const lower = norm.toLowerCase();
            if (lower) {
                for (const k of Object.keys(mem)) {
                    if (k.startsWith('raw:') || k.startsWith('kw:')) {
                        const kw = k.replace(/^(raw:|kw:)/, '').toLowerCase();
                        if (kw.length >= 2 && lower.includes(kw)) return { key: k, rule: mem[k] };
                    }
                }
            }
            return null;
        },

        // ---------- 銀行/卡片 CSV・Excel 欄位範本記憶 ----------
        loadCsvTemplates() {
            try {
                const raw = localStorage.getItem(this.TEMPLATE_KEY);
                return raw ? JSON.parse(raw) : {};
            } catch (e) { return {}; }
        },

        saveCsvTemplates(obj) {
            try { localStorage.setItem(this.TEMPLATE_KEY, JSON.stringify(obj)); } catch (e) {}
        },

        buildHeaderSignature(headers) {
            return (headers || []).map(h => String(h || '').replace(/\s+/g, '')).filter(Boolean).join('|');
        },

        // ---------- 智慧規則推斷與 SYS_04 帳期連動 ----------
        inferCategoryByText(text, isIncome = false) {
            const s = String(text || '').toLowerCase();
            if (isIncome) {
                if (/薪|salary|獎金|年終/.test(s)) return { catIdx: 0, category: this.pickCustomCategory('薪資主動收入') };
                if (/股利|配息|ach|etf|基金|證券/.test(s)) return { catIdx: 16, category: this.pickCustomCategory('股利投資收益') };
                if (/利息|回饋|現金回饋|活存息/.test(s)) return { catIdx: 1, category: this.pickCustomCategory('其他綜合') };
                return { catIdx: 17, category: this.pickCustomCategory('其他綜合') };
            }
            if (/7-11|統一超商|全家|萊爾富|ok超商|星巴克|路易莎|早餐|午餐|晚餐|便當|餐|咖啡|飲料|麥當勞|肯德基|全聯|家樂福|好市多|costco|ubereats|foodpanda|夜市|小吃|買菜|壽司|拉麵|火鍋|牛排|麵包/.test(s)) {
                return { catIdx: null, category: this.pickCustomCategory('餐飲飲食') };
            }
            if (/中油|台塑|加油|高鐵|台鐵|捷運|悠遊卡|一卡通|停車|etag|uber|計程車|客運|機票|單車|機車/.test(s)) {
                return { catIdx: null, category: this.pickCustomCategory('交通運輸') };
            }
            if (/水費|自來水|電費|台電|瓦斯|房租|管理費|中華電信|遠傳|台灣大|寬頻|網路費/.test(s)) {
                return { catIdx: 3, category: this.pickCustomCategory('居住水電') };
            }
            if (/netflix|spotify|youtube|icloud|chatgpt|訂閱|月費|健身房|會員/.test(s)) {
                return { catIdx: 3, category: this.pickCustomCategory('固定訂閱') };
            }
            if (/保險|保費|產險|壽險|健保|稅|牌照稅|燃料稅|所得稅/.test(s)) {
                return { catIdx: 4, category: this.pickCustomCategory('保險稅捐') };
            }
            if (/房貸|信貸|車貸|貸款|還款|卡費/.test(s)) {
                return { catIdx: 5, category: this.pickCustomCategory('借貸還款') };
            }
            if (/醫院|診所|藥局|掛號|牙醫|屈臣氏|康是美|保健|眼鏡/.test(s)) {
                return { catIdx: null, category: this.pickCustomCategory('醫療保健') };
            }
            if (/蝦皮|momo|pchome|網購|百貨|電影|遊戲|steam|uniqlo|衣|鞋|3c|音響|電器|ikea|特力屋/.test(s)) {
                return { catIdx: null, category: this.pickCustomCategory('娛樂購物') };
            }
            if (/書|博客來|誠品|課程|學費|補習/.test(s)) {
                return { catIdx: null, category: this.pickCustomCategory('教育學習') };
            }
            return { catIdx: null, category: this.pickCustomCategory('其他綜合') };
        },

        pickCustomCategory(preferred) {
            if (Array.isArray(customCategoryList)) {
                if (customCategoryList.includes(preferred)) return preferred;
                const fuzzy = customCategoryList.find(c => c.includes(preferred.slice(0, 2)));
                if (fuzzy) return fuzzy;
                if (customCategoryList.length > 0) return customCategoryList[0];
            }
            return preferred || '其他綜合';
        },

        computeAutoBillingMonth(dateStr, paymentVal) {
            const safeDate = (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) ? dateStr : new Date().toISOString().slice(0, 10);
            if (paymentVal && paymentVal.startsWith('card:') && typeof computeCreditBillingMonth === 'function') {
                return computeCreditBillingMonth(safeDate, paymentVal.slice(5));
            }
            return safeDate.slice(0, 7);
        },

        inferCatIdxByPayment(paymentVal) {
            if (paymentVal && paymentVal.startsWith('card:')) return 6;
            return 7;
        },

        isDuplicateItem(dateStr, amount, invNo) {
            const amt = Math.round(Number(amount) || 0);
            if (invNo) {
                if (this.pending.some(p => p.invNo && p.invNo === invNo)) return true;
                if (typeof detailsData === 'object' && detailsData) {
                    for (const k of Object.keys(detailsData)) {
                        const list = detailsData[k];
                        if (Array.isArray(list) && list.some(it => String(it.item || '').includes(invNo))) return true;
                    }
                }
            }
            if (this.pending.some(p => p.date === dateStr && Math.round(Number(p.amount)) === amt)) return true;
            if (typeof detailsData === 'object' && detailsData) {
                for (const k of Object.keys(detailsData)) {
                    const list = detailsData[k];
                    if (Array.isArray(list) && list.some(it => it.date === dateStr && Math.round(Number(it.amount)) === amt)) return true;
                }
            }
            return false;
        },

        pushPendingRow(raw) {
            const isIncome = !!raw.isIncome;
            const dateStr = raw.date || new Date().toISOString().slice(0, 10);
            const taxId = raw.taxId || '';
            const rawMerchant = raw.rawMerchant || raw.merchant || raw.item || '';
            const memHit = this.lookupMerchantMemory(taxId, rawMerchant);
            const memRule = memHit ? memHit.rule : null;
            const inferred = this.inferCategoryByText(`${rawMerchant} ${raw.item || ''}`, isIncome);

            const paymentVal = isIncome
                ? (raw.defaultPayVal || 'cash')
                : ((memRule && memRule.paymentVal) ? memRule.paymentVal : (raw.defaultPayVal || 'cash'));

            let catIdx;
            if (memRule && typeof memRule.catIdx === 'number') {
                catIdx = memRule.catIdx;
            } else if (typeof raw.catIdx === 'number') {
                catIdx = raw.catIdx;
            } else if (inferred.catIdx !== null) {
                catIdx = inferred.catIdx;
            } else {
                catIdx = this.inferCatIdxByPayment(paymentVal);
            }

            const category = (memRule && memRule.category) ? memRule.category : (raw.category || inferred.category);
            const billingMonth = this.computeAutoBillingMonth(dateStr, paymentVal);

            // 若商家記憶庫已存有使用者自訂的「乾淨項目說明」，直接自動套用！
            let cleanItem = (memRule && memRule.displayName)
                ? memRule.displayName
                : (raw.item || rawMerchant || '未命名消費');

            const isDup = this.isDuplicateItem(dateStr, raw.amount, raw.invNo);

            this.pending.unshift({
                id: 'si_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                checked: !isDup,
                source: raw.source || 'qr',
                date: dateStr,
                billingMonth,
                billingAuto: true,
                catIdx,
                category,
                paymentVal,
                item: cleanItem,
                rawMerchant: rawMerchant,
                rawItemsDetail: raw.rawItemsDetail || '',
                amount: Math.round(Number(raw.amount) || 0),
                invNo: raw.invNo || '',
                taxId,
                memMatchedName: (memRule && memRule.displayName) ? memRule.displayName : '',
                isDup,
                remember: !!(taxId || rawMerchant)
            });
            this.renderPendingList();
        },

        // ---------- 第二軌：離線台灣電子發票 QR Code 高容錯解碼 ----------
        parseTaiwanEinvoiceQr(qrText) {
            const raw = String(qrText || '').replace(/[\r\n]+/g, '').trim();
            if (!raw) return null;

            if (raw.startsWith('**')) {
                const items = this.parseQrItemsSegment(raw.slice(2));
                return { type: 'right', items };
            }

            // 寬容處理：允許小寫字軌、前後雜訊字元（直接從中定位 2英+8數+7數）
            const headMatch = raw.match(/([A-Za-z]{2}\d{8}\d{7})/);
            if (!headMatch) return null;
            const s = raw.slice(headMatch.index);
            if (s.length < 53) return null;

            const invNo = s.slice(0, 10).toUpperCase();
            const rocY = parseInt(s.slice(10, 13), 10);
            const mm = s.slice(13, 15);
            const dd = s.slice(15, 17);
            const adYear = rocY + 1911;
            const dateStr = `${adYear}-${mm}-${dd}`;
            const salesHex = s.slice(21, 29);
            const totalHex = s.slice(29, 37);
            let totalAmt = parseInt(totalHex, 16);
            if (!isFinite(totalAmt) || totalAmt <= 0) totalAmt = parseInt(salesHex, 16) || 0;
            const sellerTaxId = /^\d{8}$/.test(s.slice(45, 53)) ? s.slice(45, 53) : '';

            let items = [];
            if (s.length > 77) {
                const extra = s.slice(77);
                const colonParts = extra.split(':');
                // 財政部規範：第 78 碼後為 :**********:總品項數:已列品項數:編碼方式:品名:數量:單價...
                // 部分 POS 機可能省略開頭冒號，自動定位第一個非星號的品項區
                if (colonParts.length >= 5) {
                    const encIdx = colonParts.findIndex((p, idx) => idx >= 2 && idx <= 6 && /^[012]$/.test(p.trim()));
                    const encFlag = encIdx >= 0 ? colonParts[encIdx].trim() : '';
                    const startIdx = encIdx >= 0 ? encIdx + 1 : 5;
                    items = this.parseQrItemsSegment(colonParts.slice(startIdx).join(':'), encFlag);
                }
            }
            return { type: 'left', invNo, date: dateStr, amount: totalAmt, taxId: sellerTaxId, items };
        },

        parseQrItemsSegment(seg, encFlag = '') {
            const parts = String(seg || '').split(':').map(x => x.trim()).filter(x => x !== '');
            const names = [];
            for (let i = 0; i < parts.length; i += 3) {
                let candidate = parts[i];
                if (encFlag === '2' || (/^[A-Za-z0-9+/=]{8,}$/.test(candidate) && candidate.includes('='))) {
                    candidate = this.decodeBase64InvoiceField(candidate);
                }
                if (candidate && !/^\d+(\.\d+)?$/.test(candidate) && !/^\*+$/.test(candidate) && !this.isGarbledInvoiceText(candidate)) {
                    names.push(candidate);
                }
            }
            return names;
        },

        handleDecodedQrText(qrText, fromRawBytes = false) {
            let effectiveText = String(qrText || '');
            if (!fromRawBytes) {
                const flag = this.extractTwInvoiceEncFlag(effectiveText);
                if (effectiveText.includes('\uFFFD') || flag === '0') {
                    const rescued = this.tryRescanVideoFrameForBig5();
                    if (rescued && this.countReplacementChars(rescued) <= this.countReplacementChars(effectiveText)) {
                        effectiveText = rescued;
                    }
                }
            }
            qrText = effectiveText;
            const now = Date.now();
            if (qrText === this.lastScannedQrText && now - this.lastScannedAt < 2500) return;
            this.lastScannedQrText = qrText;
            this.lastScannedAt = now;

            const parsed = this.parseTaiwanEinvoiceQr(qrText);
            const statusEl = document.getElementById('siQrStatusMsg');
            if (!parsed) {
                const snippet = String(qrText || '').replace(/\s+/g, ' ').slice(0, 32);
                if (statusEl) statusEl.textContent = `⚠️ 掃到非台灣電子發票格式（讀到：「${snippet}${qrText.length > 32 ? '...' : ''}」），請對準左邊 QR Code。`;
                return;
            }
            if (parsed.type === 'right') {
                const latest = this.pending.find(p => p.source === 'qr');
                if (latest && (now - (latest._createdAt || 0) < 15000) && parsed.items.length > 0) {
                    const addNames = parsed.items.join('、');
                    latest.rawItemsDetail = latest.rawItemsDetail ? `${latest.rawItemsDetail}、${addNames}` : addNames;
                    if (!latest.memMatchedName) {
                        latest.item = latest.item.includes('統編') ? addNames : `${latest.item}、${addNames}`;
                    }
                    this.renderPendingList();
                    if (statusEl) statusEl.textContent = `✅ 已補齊右邊 QR 品項：${addNames}`;
                    showToast(`已補齊發票品項：${addNames}`, 'success');
                } else {
                    // 先掃到右邊 QR 時暫存 12 秒，接著掃左邊 QR 會自動合併！
                    this.pendingRightQrItems = parsed.items || [];
                    this.pendingRightQrAt = now;
                    if (statusEl) statusEl.textContent = '📌 偵測到「右邊品項 QR」，請稍微往左移對準「左邊 QR Code」即可自動合併金額與日期！';
                    showToast('偵測到右邊 QR，請往左移掃「左邊 QR Code」', 'info', 2400);
                }
                return;
            }

            // 若 12 秒內剛掃過右邊 QR，自動合併品項
            let mergedItems = [...(parsed.items || [])];
            if (this.pendingRightQrItems.length > 0 && (now - this.pendingRightQrAt < 12000)) {
                mergedItems = [...mergedItems, ...this.pendingRightQrItems];
                this.pendingRightQrItems = [];
            }

            // 同一張發票號碼已在待確認清單時，直接忽略不重複連掃！
            if (parsed.invNo && this.pending.some(p => p.invNo === parsed.invNo)) {
                if (statusEl) statusEl.textContent = `ℹ️ 發票 ${parsed.invNo} 已在待確認清單中（自動略過重複掃描，請換下一張）。`;
                return;
            }

            const defaultPay = document.getElementById('siQrDefaultPay')?.value || 'cash';
            const itemsText = mergedItems.length > 0 ? mergedItems.join('、') : '';
            const initialItem = itemsText || (parsed.taxId ? `統編 ${parsed.taxId}` : `發票 ${parsed.invNo}`);
            this.pushPendingRow({
                source: 'qr',
                date: parsed.date,
                amount: parsed.amount,
                item: initialItem,
                rawMerchant: parsed.taxId ? `統編 ${parsed.taxId}` : parsed.invNo,
                rawItemsDetail: itemsText,
                invNo: parsed.invNo,
                taxId: parsed.taxId,
                defaultPayVal: defaultPay
            });
            if (this.pending[0]) this.pending[0]._createdAt = now;
            if (navigator.vibrate) { try { navigator.vibrate(40); } catch (e) {} }
            if (statusEl) statusEl.textContent = `✅ 掃碼成功：${parsed.invNo}｜${parsed.date}｜$${parsed.amount.toLocaleString()}（可在下方直接修改項目名稱並記憶）`;
            showToast(`📷 已掃入發票 ${parsed.invNo} ($${parsed.amount.toLocaleString()})`, 'success');
        },

        parseManualQrInput() {
            const ta = document.getElementById('siQrManualInput');
            if (!ta || !ta.value.trim()) {
                showToast('請先貼上 QR Code 內容或按「填入範例發票測試」', 'error');
                return;
            }
            this.handleDecodedQrText(ta.value.trim());
        },

        fillDemoQr() {
            const today = new Date();
            const rocY = String(today.getFullYear() - 1911).padStart(3, '0');
            const mm = String(today.getMonth() + 1).padStart(2, '0');
            const dd = String(today.getDate()).padStart(2, '0');
            const randInv = 'AB' + String(Math.floor(10000000 + Math.random() * 89999999));
            const salesHex = (138).toString(16).padStart(8, '0');
            const totalHex = (145).toString(16).padStart(8, '0');
            const demoQr = `${randInv}${rocY}${mm}${dd}1234${salesHex}${totalHex}0000000022555003${'A'.repeat(24)}:**********:2:2:1:拿鐵咖啡:1:65:雞胸肉沙拉:1:80`;
            const ta = document.getElementById('siQrManualInput');
            if (ta) ta.value = demoQr;
            this.handleDecodedQrText(demoQr);
        },

        ensureHtml5QrLib() {
            return new Promise((resolve, reject) => {
                if (typeof Html5Qrcode !== 'undefined') return resolve();
                const sc = document.createElement('script');
                sc.src = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
                sc.onload = () => resolve();
                sc.onerror = () => reject(new Error('無法載入掃碼套件（離線環境下仍可使用手動貼上）'));
                document.head.appendChild(sc);
            });
        },

        ensureJsQrLib() {
            return new Promise((resolve) => {
                if (typeof jsQR !== 'undefined') return resolve(true);
                const sc = document.createElement('script');
                sc.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';
                sc.onload = () => resolve(true);
                sc.onerror = () => resolve(false);
                document.head.appendChild(sc);
            });
        },

        countReplacementChars(str) {
            const m = String(str || '').match(/\uFFFD/g);
            return m ? m.length : 0;
        },

        extractTwInvoiceEncFlag(text) {
            const s = String(text || '').trim();
            const head = s.match(/([A-Za-z]{2}\d{8}\d{7})/);
            if (!head) return '';
            const body = s.slice(head.index);
            if (body.length <= 77) return '';
            const parts = body.slice(77).split(':');
            for (let i = 2; i <= Math.min(6, parts.length - 1); i++) {
                const p = parts[i].trim();
                if (/^[012]$/.test(p)) return p;
            }
            return '';
        },

        decodeQrResultBytes(res) {
            if (!res) return '';
            if (res.binaryData && res.binaryData.length) {
                const bytes = new Uint8Array(res.binaryData);
                let utf8Text = '';
                try {
                    utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
                } catch (e) {
                    utf8Text = res.data || '';
                }
                const encFlag = this.extractTwInvoiceEncFlag(utf8Text);
                const utf8Bad = this.countReplacementChars(utf8Text);
                if (encFlag === '0' || utf8Bad > 0) {
                    try {
                        const big5Text = new TextDecoder('big5', { fatal: false }).decode(bytes);
                        const big5Bad = this.countReplacementChars(big5Text);
                        if (encFlag === '0' || big5Bad < utf8Bad) {
                            return big5Text;
                        }
                    } catch (e) {}
                }
                return utf8Text || res.data || '';
            }
            return res.data || '';
        },

        decodeBase64InvoiceField(b64) {
            const raw = String(b64 || '').trim();
            if (!raw || !/^[A-Za-z0-9+/=]{4,}$/.test(raw)) return raw;
            try {
                const bin = atob(raw);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                const u8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
                if (this.countReplacementChars(u8) === 0) return u8.trim();
                try {
                    const b5 = new TextDecoder('big5', { fatal: false }).decode(bytes);
                    if (this.countReplacementChars(b5) < this.countReplacementChars(u8)) return b5.trim();
                } catch (e) {}
                return u8.trim();
            } catch (e) {
                return raw;
            }
        },

        isGarbledInvoiceText(str) {
            const s = String(str || '').trim();
            if (!s) return true;
            if (s.includes('\uFFFD')) return true;
            if (/[\x00-\x08\x0E-\x1F]/.test(s)) return true;
            if (/[\uFF61-\uFF9F]/.test(s) && s.length >= 2) return true;
            return false;
        },

        tryRescanVideoFrameForBig5() {
            if (typeof jsQR === 'undefined') return '';
            const video = document.querySelector('#siQrReaderBox video');
            if (!video || video.readyState < 2 || !video.videoWidth) return '';
            const vw = video.videoWidth, vh = video.videoHeight;
            const workCanvas = document.createElement('canvas');
            const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });
            const cropSize = Math.min(vw, vh, 900);
            const sx = Math.floor((vw - cropSize) / 2);
            const sy = Math.floor((vh - cropSize) / 2);
            workCanvas.width = cropSize;
            workCanvas.height = cropSize;
            workCtx.drawImage(video, sx, sy, cropSize, cropSize, 0, 0, cropSize, cropSize);
            const hit = this.decodeImageDataWithJsQr(workCanvas, workCtx, false)
                || this.decodeImageDataWithJsQr(workCanvas, workCtx, true);
            if (hit && this.countReplacementChars(hit) === 0) return hit;
            return '';
        },

        decodeImageDataWithJsQr(canvas, ctx, boostContrast = false) {
            if (typeof jsQR === 'undefined') return '';
            const w = canvas.width, h = canvas.height;
            const imgData = ctx.getImageData(0, 0, w, h);
            if (boostContrast) {
                const d = imgData.data;
                // 簡易自適應對比拉升，專治淡色感熱紙
                for (let i = 0; i < d.length; i += 4) {
                    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                    const v = lum < 138 ? 0 : 255;
                    d[i] = d[i + 1] = d[i + 2] = v;
                }
            }
            const res = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
            return this.decodeQrResultBytes(res);
        },

        async toggleCameraScan() {
            if (this.qrScanning) {
                this.stopCameraScan();
                return;
            }
            const statusEl = document.getElementById('siQrStatusMsg');
            const btn = document.getElementById('siBtnStartCam');
            const torchBtn = document.getElementById('siBtnTorch');
            const box = document.getElementById('siQrReaderBox');
            try {
                if (statusEl) statusEl.textContent = '⏳ 正在啟動高解析度 QR 掃碼鏡頭...';
                await this.ensureHtml5QrLib();
                if (box) box.style.display = 'block';

                const formats = (typeof Html5QrcodeSupportedFormats !== 'undefined')
                    ? [Html5QrcodeSupportedFormats.QR_CODE]
                    : undefined;
                this.qrScanner = new Html5Qrcode('siQrReaderBox', {
                    formatsToSupport: formats,
                    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
                    verbose: false
                });

                const scanConfig = {
                    fps: 15,
                    qrbox: (vw, vh) => {
                        const edge = Math.min(vw, vh);
                        const size = Math.max(210, Math.min(310, Math.floor(edge * 0.78)));
                        return { width: size, height: size };
                    },
                    videoConstraints: {
                        facingMode: { ideal: 'environment' },
                        width: { ideal: 1920 },
                        height: { ideal: 1080 },
                        focusMode: { ideal: 'continuous' }
                    }
                };

                try {
                    await this.qrScanner.start(
                        { facingMode: 'environment' },
                        scanConfig,
                        (decodedText) => this.handleDecodedQrText(decodedText),
                        () => {}
                    );
                } catch (e1) {
                    // 部分機型不支援高解析 videoConstraints 時自動退回相容模式
                    await this.qrScanner.start(
                        { facingMode: 'environment' },
                        { fps: 12, qrbox: { width: 250, height: 250 } },
                        (decodedText) => this.handleDecodedQrText(decodedText),
                        () => {}
                    );
                }

                this.qrScanning = true;
                this.torchOn = false;
                this.zoomOn = false;
                if (btn) btn.innerHTML = '<i class="fa-solid fa-stop"></i> 停止掃碼鏡頭';
                // 同步啟動 jsQR 雙引擎備援取樣（對細密感熱紙 QR 辨識率更高）
                this.ensureJsQrLib().then((ok) => {
                    if (!ok || !this.qrScanning) return;
                    if (this.qrJsQrTimer) clearInterval(this.qrJsQrTimer);
                    const workCanvas = document.createElement('canvas');
                    const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });
                    this.qrJsQrTimer = setInterval(() => {
                        if (!this.qrScanning) return;
                        const video = document.querySelector('#siQrReaderBox video');
                        if (!video || video.readyState < 2 || !video.videoWidth) return;
                        const vw = video.videoWidth, vh = video.videoHeight;
                        const cropSize = Math.min(vw, vh, 900);
                        const sx = Math.floor((vw - cropSize) / 2);
                        const sy = Math.floor((vh - cropSize) / 2);
                        workCanvas.width = cropSize;
                        workCanvas.height = cropSize;
                        workCtx.drawImage(video, sx, sy, cropSize, cropSize, 0, 0, cropSize, cropSize);
                        const hit = this.decodeImageDataWithJsQr(workCanvas, workCtx, false)
                            || this.decodeImageDataWithJsQr(workCanvas, workCtx, true);
                        if (hit) this.handleDecodedQrText(hit, true);
                    }, 420);
                });
                const zoomBtn = document.getElementById('siBtnZoom');
                try {
                    const caps = this.qrScanner.getRunningTrackCameraCapabilities?.();
                    if (torchBtn) torchBtn.style.display = (caps && caps.torchFeature && caps.torchFeature().isSupported()) ? 'inline-flex' : 'none';
                    if (zoomBtn) zoomBtn.style.display = (caps && caps.zoomFeature && caps.zoomFeature().isSupported()) ? 'inline-flex' : 'none';
                } catch (e) {
                    if (torchBtn) torchBtn.style.display = 'none';
                    if (zoomBtn) zoomBtn.style.display = 'none';
                }
                if (statusEl) statusEl.textContent = '🟢 鏡頭已啟動！保持約 12～18 公分對準「左邊 QR Code」（已過濾上方條碼干擾）。';
            } catch (err) {
                if (box) box.style.display = 'none';
                if (statusEl) statusEl.textContent = `⚠️ 無法啟動鏡頭：${err.message || err}（請確認 HTTPS 權限，或改用「拍照 / 選圖掃 QR」）。`;
            }
        },

        async toggleCameraTorch() {
            if (!this.qrScanner || !this.qrScanning) return;
            const torchBtn = document.getElementById('siBtnTorch');
            try {
                const next = !this.torchOn;
                await this.qrScanner.applyVideoConstraints({ advanced: [{ torch: next }] });
                this.torchOn = next;
                if (torchBtn) torchBtn.innerHTML = next ? '<i class="fa-solid fa-bolt"></i> 關手電筒' : '<i class="fa-solid fa-bolt"></i> 手電筒';
            } catch (e) {
                showToast('此裝置鏡頭不支援網頁開啟手電筒', 'info');
            }
        },

        async toggleCameraZoom() {
            if (!this.qrScanner || !this.qrScanning) return;
            const zoomBtn = document.getElementById('siBtnZoom');
            try {
                const caps = this.qrScanner.getRunningTrackCameraCapabilities?.();
                const zf = caps?.zoomFeature?.();
                if (!zf || !zf.isSupported()) return;
                const minZ = zf.min?.() ?? 1;
                const maxZ = zf.max?.() ?? 3;
                const nextOn = !this.zoomOn;
                const targetZ = nextOn ? Math.min(2, maxZ) : minZ;
                await zf.apply(targetZ);
                this.zoomOn = nextOn;
                if (zoomBtn) zoomBtn.innerHTML = nextOn
                    ? '<i class="fa-solid fa-magnifying-glass-minus"></i> 1x 原比例'
                    : '<i class="fa-solid fa-magnifying-glass-plus"></i> 2x 放大';
            } catch (e) {
                showToast('此鏡頭不支援變焦調整', 'info');
            }
        },

        async stopCameraScan() {
            const btn = document.getElementById('siBtnStartCam');
            const torchBtn = document.getElementById('siBtnTorch');
            const zoomBtn = document.getElementById('siBtnZoom');
            const box = document.getElementById('siQrReaderBox');
            if (this.qrJsQrTimer) {
                clearInterval(this.qrJsQrTimer);
                this.qrJsQrTimer = null;
            }
            if (this.qrScanner && this.qrScanning) {
                try { await this.qrScanner.stop(); } catch (e) {}
                try { await this.qrScanner.clear(); } catch (e) {}
            }
            this.qrScanning = false;
            this.torchOn = false;
            this.zoomOn = false;
            this.qrScanner = null;
            if (box) box.style.display = 'none';
            if (torchBtn) torchBtn.style.display = 'none';
            if (zoomBtn) zoomBtn.style.display = 'none';
            if (btn) btn.innerHTML = '<i class="fa-solid fa-camera"></i> 啟動鏡頭連掃';
        },

        async enhanceImageForQrRetry(file) {
            // 針對高像素或偏淡感熱紙發票：縮放至 1280px 並拉高灰階對比後重試
            const url = URL.createObjectURL(file);
            try {
                const img = await new Promise((resolve, reject) => {
                    const el = new Image();
                    el.onload = () => resolve(el);
                    el.onerror = reject;
                    el.src = url;
                });
                const maxSide = 1280;
                const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
                const w = Math.max(1, Math.round(img.width * scale));
                const h = Math.max(1, Math.round(img.height * scale));
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.filter = 'grayscale(100%) contrast(175%) brightness(108%)';
                ctx.drawImage(img, 0, 0, w, h);
                const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
                return new File([blob], 'enhanced_qr.png', { type: 'image/png' });
            } finally {
                URL.revokeObjectURL(url);
            }
        },

        async scanQrImageWithJsQrMultiPass(file) {
            const ok = await this.ensureJsQrLib();
            if (!ok) return '';
            const url = URL.createObjectURL(file);
            try {
                const img = await new Promise((resolve, reject) => {
                    const el = new Image();
                    el.onload = () => resolve(el);
                    el.onerror = reject;
                    el.src = url;
                });
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                // 多區域多尺度嘗試：全圖(1400px) -> 中央區域 -> 下半部左QR區域 -> 高對比二值化
                const passes = [
                    { sx: 0, sy: 0, sw: img.width, sh: img.height, max: 1400, boost: false },
                    { sx: 0, sy: 0, sw: img.width, sh: img.height, max: 1400, boost: true },
                    { sx: img.width * 0.1, sy: img.height * 0.25, sw: img.width * 0.8, sh: img.height * 0.7, max: 1200, boost: false },
                    { sx: img.width * 0.1, sy: img.height * 0.25, sw: img.width * 0.8, sh: img.height * 0.7, max: 1200, boost: true },
                    { sx: 0, sy: img.height * 0.35, sw: img.width * 0.58, sh: img.height * 0.65, max: 1000, boost: true }
                ];
                for (const p of passes) {
                    const scale = Math.min(1, p.max / Math.max(p.sw, p.sh));
                    canvas.width = Math.max(1, Math.round(p.sw * scale));
                    canvas.height = Math.max(1, Math.round(p.sh * scale));
                    ctx.drawImage(img, p.sx, p.sy, p.sw, p.sh, 0, 0, canvas.width, canvas.height);
                    const hit = this.decodeImageDataWithJsQr(canvas, ctx, p.boost);
                    if (hit && this.parseTaiwanEinvoiceQr(hit)?.type === 'left') return hit;
                    if (hit && !p.boost) {
                        // 若先掃到右邊 QR 暫記著，繼續找有沒有左邊 QR
                        this._lastRightFallback = hit;
                    }
                }
                return this._lastRightFallback || '';
            } finally {
                URL.revokeObjectURL(url);
                this._lastRightFallback = '';
            }
        },

        async scanQrImageFile(inputEl) {
            const file = inputEl?.files?.[0];
            if (!file) return;
            const statusEl = document.getElementById('siQrStatusMsg');
            try {
                if (statusEl) statusEl.textContent = '⏳ 正在以雙引擎（原生 + 多區高對比）解析圖片 QR Code...';
                let decoded = await this.scanQrImageWithJsQrMultiPass(file);
                if (!decoded) {
                    await this.ensureHtml5QrLib();
                    const tmpId = 'siQrTmpFileScanDiv';
                    let tmp = document.getElementById(tmpId);
                    if (!tmp) {
                        tmp = document.createElement('div');
                        tmp.id = tmpId;
                        tmp.style.display = 'none';
                        document.body.appendChild(tmp);
                    }
                    const formats = (typeof Html5QrcodeSupportedFormats !== 'undefined')
                        ? [Html5QrcodeSupportedFormats.QR_CODE]
                        : undefined;
                    const html5Qr = new Html5Qrcode(tmpId, {
                        formatsToSupport: formats,
                        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
                        verbose: false
                    });
                    try {
                        decoded = await html5Qr.scanFile(file, true);
                    } catch (firstErr) {
                        const enhancedFile = await this.enhanceImageForQrRetry(file);
                        decoded = await html5Qr.scanFile(enhancedFile, true);
                    }
                }
                this.handleDecodedQrText(decoded);
            } catch (err) {
                if (statusEl) statusEl.textContent = '⚠️ 圖片中未能解碼 QR Code（這類感熱紙可能油墨過淡或印刷過密）。';
            } finally {
                inputEl.value = '';
            }
        },

        // ---------- 第二軌：通用銀行 / 信用卡 / 雲端發票 Excel & CSV 互動式匯入 ----------
        ensureSheetJsLib() {
            return new Promise((resolve, reject) => {
                if (typeof XLSX !== 'undefined') return resolve();
                const sc = document.createElement('script');
                sc.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
                sc.onload = () => resolve();
                sc.onerror = () => reject(new Error('無法載入 Excel 解析套件（請檢查網路或改存成 CSV 匯入）'));
                document.head.appendChild(sc);
            });
        },

        handleCsvDrop(ev) {
            ev.preventDefault();
            ev.currentTarget.classList.remove('dragover');
            if (ev.dataTransfer && ev.dataTransfer.files) {
                this.handleCsvFiles(ev.dataTransfer.files);
            }
        },

        async readTextAutoEncoding(file) {
            const buf = await file.arrayBuffer();
            const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
            const badCnt = (utf8Text.match(/\uFFFD/g) || []).length;
            if (badCnt >= 2) {
                try { return new TextDecoder('big5').decode(buf); } catch (e) {}
            }
            return utf8Text;
        },

        parseCsvMatrix(rawText) {
            const s = String(rawText || '').replace(/^\uFEFF/, '');
            // 自動偵測分隔符（逗號或 Tab）
            const firstLines = s.split(/\r?\n/).slice(0, 10).join('\n');
            const commaCnt = (firstLines.match(/,/g) || []).length;
            const tabCnt = (firstLines.match(/\t/g) || []).length;
            const sep = (tabCnt > commaCnt && tabCnt >= 3) ? '\t' : ',';

            const rows = [];
            let cur = [], val = '', inQ = false;
            for (let i = 0; i < s.length; i++) {
                const ch = s[i];
                if (inQ) {
                    if (ch === '"' && s[i + 1] === '"') { val += '"'; i++; }
                    else if (ch === '"') { inQ = false; }
                    else { val += ch; }
                } else {
                    if (ch === '"') { inQ = true; }
                    else if (ch === sep) { cur.push(val.trim()); val = ''; }
                    else if (ch === '\r') {}
                    else if (ch === '\n') { cur.push(val.trim()); if (cur.some(x => x !== '')) rows.push(cur); cur = []; val = ''; }
                    else { val += ch; }
                }
            }
            if (val !== '' || cur.length > 0) { cur.push(val.trim()); if (cur.some(x => x !== '')) rows.push(cur); }
            return rows;
        },

        normalizeDateStr(raw) {
            if (raw === null || raw === undefined || raw === '') return '';
            // 支援 Excel 序號日期（例如 46000）
            if (typeof raw === 'number' && raw > 25000 && raw < 65000) {
                const utcMs = Math.round((raw - 25569) * 86400 * 1000);
                const d = new Date(utcMs);
                if (!isNaN(d.getTime())) {
                    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
                }
            }
            const s = String(raw).trim().replace(/\./g, '/').replace(/-/g, '/');
            // 支援 "2026/11/13 10:04" 或 "2026/1/5"
            let m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
            if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
            // 支援民國 "115/11/13"
            m = s.match(/^(\d{2,3})\/(\d{1,2})\/(\d{1,2})/);
            if (m) return `${parseInt(m[1], 10) + 1911}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
            m = s.match(/^(\d{4})(\d{2})(\d{2})(?:\s|$)/);
            if (m) return `${m[1]}-${m[2]}-${m[3]}`;
            m = s.match(/^(\d{3})(\d{2})(\d{2})(?:\s|$)/);
            if (m) return `${parseInt(m[1], 10) + 1911}-${m[2]}-${m[3]}`;
            return '';
        },

        parseAmountNum(raw) {
            if (raw === null || raw === undefined || raw === '') return NaN;
            if (typeof raw === 'number') return raw;
            const cleaned = String(raw).replace(/[$,NT\s，]/gi, '');
            if (!cleaned) return NaN;
            return parseFloat(cleaned);
        },

        ensurePdfJsLib() {
            return new Promise((resolve, reject) => {
                if (typeof pdfjsLib !== 'undefined') return resolve();
                const sc = document.createElement('script');
                sc.src = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
                sc.onload = () => {
                    try {
                        if (window.pdfjsLib) {
                            window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
                        }
                    } catch (e) {}
                    resolve();
                };
                sc.onerror = () => reject(new Error('無法載入 PDF 解析套件（請檢查網路連線）'));
                document.head.appendChild(sc);
            });
        },

        async handlePdfArrayBuffer(buf, fileName, password = '') {
            const st = document.getElementById('siCsvStatusMsg');
            const pwdBox = document.getElementById('siPdfPwdBox');
            const previewBox = document.getElementById('siPdfPreviewBox');
            const mapperBox = document.getElementById('siCsvMapperBox');
            if (mapperBox) mapperBox.style.display = 'none';

            await this.ensurePdfJsLib();
            try {
                const loadingTask = pdfjsLib.getDocument({ data: buf.slice(0), password: password || undefined });
                const pdf = await loadingTask.promise;
                if (pwdBox) pwdBox.style.display = 'none';

                const allLines = [];
                for (let p = 1; p <= pdf.numPages; p++) {
                    const page = await pdf.getPage(p);
                    const content = await page.getTextContent();
                    // 依 Y 座標分群還原成每一列文字
                    const lineBuckets = [];
                    for (const item of (content.items || [])) {
                        const str = String(item.str || '').trim();
                        if (!str) continue;
                        const x = item.transform ? item.transform[4] : 0;
                        const y = item.transform ? item.transform[5] : 0;
                        let bucket = lineBuckets.find(b => Math.abs(b.y - y) <= 4);
                        if (!bucket) {
                            bucket = { y, items: [] };
                            lineBuckets.push(bucket);
                        }
                        bucket.items.push({ x, str });
                    }
                    lineBuckets.sort((a, b) => b.y - a.y);
                    for (const b of lineBuckets) {
                        b.items.sort((a, c) => a.x - c.x);
                        allLines.push(b.items.map(i => i.str).join(' '));
                    }
                }

                const extracted = this.extractTransactionsFromPdfLines(allLines, fileName);
                this.pdfExtractedRows = extracted;
                if (extracted.length === 0) {
                    if (previewBox) previewBox.style.display = 'none';
                    const hasAnyText = allLines.join('').trim().length > 20;
                    if (st) st.textContent = hasAnyText
                        ? `⚠️ 已讀取「${fileName}」（共 ${pdf.numPages} 頁），但未偵測到「日期＋金額」交易列。`
                        : `⚠️ 「${fileName}」疑似為純圖片/掃描版 PDF（無文字層），請改用截圖＋第三軌 AI 拍照辨識。`;
                    return;
                }
                if (previewBox) previewBox.style.display = 'block';
                this.renderPdfPreviewList();
                if (st) st.textContent = `✅ 已從 PDF「${fileName}」（${pdf.numPages} 頁）擷取 ${extracted.length} 筆候選項目，請核對勾選後加入待確認清單。`;
                showToast(`📄 已從 PDF 擷取 ${extracted.length} 筆候選項目！`, 'success');
            } catch (err) {
                if (err && (err.name === 'PasswordException' || /password/i.test(String(err.message || '')))) {
                    this.pdfPendingBuffer = buf;
                    this.pdfPendingFileName = fileName;
                    if (pwdBox) pwdBox.style.display = 'block';
                    if (previewBox) previewBox.style.display = 'none';
                    if (st) st.textContent = password
                        ? '⚠️ 密碼錯誤，請重新輸入 PDF 開啟密碼。'
                        : `🔒 「${fileName}」設有密碼保護，請在下方輸入密碼本機解鎖。`;
                    return;
                }
                if (st) st.textContent = `⚠️ PDF 解析失敗：${err.message || err}`;
            }
        },

        unlockPendingPdf() {
            if (!this.pdfPendingBuffer) return;
            const pwd = document.getElementById('siPdfPwdInput')?.value || '';
            this.handlePdfArrayBuffer(this.pdfPendingBuffer, this.pdfPendingFileName, pwd);
        },

        extractTransactionsFromPdfLines(lines, fileName) {
            const out = [];
            const skipRegex = /應繳總金額|本期應繳|最低應繳|信用額度|循環信用|上期餘額|前期餘額|結帳日|繳款截止|小計|總計|合計|頁次|Page/i;
            const dateRegex = /(\d{2,4}[\/\.\-]\d{1,2}[\/\.\-]\d{1,2})/;

            for (const rawLine of lines) {
                const line = String(rawLine || '').replace(/\s+/g, ' ').trim();
                if (!line || line.length < 8) continue;
                const dm = line.match(dateRegex);
                if (!dm) continue;
                const dateStr = this.normalizeDateStr(dm[1]);
                if (!dateStr) continue;

                // 抓取該列尾端或獨立的金額數字（排除年份、發票號或卡號）
                const afterDate = line.slice(dm.index + dm[0].length);
                const amtMatches = [...afterDate.matchAll(/(?:NT\$|TWD|\$)?\s*(-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|-?\d+)\s*(?:元)?(?=$|\s)/g)];
                if (amtMatches.length === 0) continue;

                // 取最後一個合理金額（常見帳單格式：消費日 入帳日 商家 幣別 臺幣金額）
                let chosenAmt = NaN;
                let chosenMatch = null;
                for (let i = amtMatches.length - 1; i >= 0; i--) {
                    const num = parseFloat(amtMatches[i][1].replace(/,/g, ''));
                    if (isFinite(num) && Math.abs(num) >= 1 && Math.abs(num) < 10000000) {
                        chosenAmt = num;
                        chosenMatch = amtMatches[i];
                        break;
                    }
                }
                if (!isFinite(chosenAmt) || chosenAmt === 0) continue;

                let desc = afterDate;
                if (chosenMatch) {
                    desc = afterDate.slice(0, chosenMatch.index).trim();
                }
                // 去除重複的第二個入帳日與常見幣別字樣
                desc = desc.replace(/^\d{2,4}[\/\.\-]\d{1,2}[\/\.\-]\d{1,2}\s*/, '');
                desc = desc.replace(/\b(?:TWD|NT\$|USD|JPY)\b/gi, '').replace(/\s+/g, ' ').trim();
                if (!desc) desc = fileName.replace(/\.pdf$/i, '');

                const isSummary = skipRegex.test(line);
                const isIncome = chosenAmt < 0;
                out.push({
                    checked: !isSummary,
                    date: dateStr,
                    desc,
                    amount: Math.round(Math.abs(chosenAmt)),
                    isIncome,
                    isSummary
                });
            }
            return out;
        },

        renderPdfPreviewList() {
            const box = document.getElementById('siPdfRowsList');
            const badge = document.getElementById('siPdfSummaryBadge');
            if (!box) return;
            const checkedCnt = this.pdfExtractedRows.filter(r => r.checked).length;
            if (badge) badge.textContent = `已勾選 ${checkedCnt} / 共 ${this.pdfExtractedRows.length} 筆`;
            box.innerHTML = this.pdfExtractedRows.map((r, i) => `
                <label style="display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:7px;border:1px solid ${r.isSummary ? '#fde68a' : '#e2dcd0'};background:${r.checked ? '#ffffff' : '#f8f6f2'};cursor:pointer;font-size:12px;">
                    <input type="checkbox" ${r.checked ? 'checked' : ''} style="width:16px;height:16px;" onchange="SmartImportCenter.togglePdfRow(${i}, this.checked)">
                    <span style="font-family:monospace;color:#4a5e52;white-space:nowrap;">${escapeHtml(r.date)}</span>
                    <span style="flex:1;font-weight:700;color:#222e27;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(r.desc)}</span>
                    ${r.isSummary ? '<span class="si-badge si-badge-mem">疑帳單彙總</span>' : ''}
                    <span style="font-family:monospace;font-weight:800;color:${r.isIncome ? '#21613e' : '#b8334a'};white-space:nowrap;">${r.isIncome ? '+' : '-'}$${r.amount.toLocaleString()}</span>
                </label>`).join('');
        },

        togglePdfRow(idx, val) {
            if (this.pdfExtractedRows[idx]) this.pdfExtractedRows[idx].checked = !!val;
            const badge = document.getElementById('siPdfSummaryBadge');
            if (badge) {
                const checkedCnt = this.pdfExtractedRows.filter(r => r.checked).length;
                badge.textContent = `已勾選 ${checkedCnt} / 共 ${this.pdfExtractedRows.length} 筆`;
            }
        },

        toggleAllPdfRows(val) {
            this.pdfExtractedRows.forEach(r => { r.checked = !!val; });
            this.renderPdfPreviewList();
        },

        importSelectedPdfRows() {
            const picked = this.pdfExtractedRows.filter(r => r.checked);
            if (picked.length === 0) {
                showToast('請至少勾選 1 筆 PDF 交易項目再加入！', 'error');
                return;
            }
            const defaultPay = document.getElementById('siCsvDefaultPay')?.value || 'cash';
            for (let i = picked.length - 1; i >= 0; i--) {
                const r = picked[i];
                this.pushPendingRow({
                    source: 'csv',
                    date: r.date,
                    amount: r.amount,
                    isIncome: r.isIncome,
                    item: r.desc,
                    rawMerchant: r.desc,
                    defaultPayVal: defaultPay
                });
            }
            showToast(`📄 已將 ${picked.length} 筆 PDF 明細加入待確認清單！`, 'success');
        },

        async handleCsvFiles(fileList) {
            if (!fileList || fileList.length === 0) return;
            const file = fileList[0];
            const st = document.getElementById('siCsvStatusMsg');
            const lowerName = file.name.toLowerCase();
            const pwdBox = document.getElementById('siPdfPwdBox');
            const previewBox = document.getElementById('siPdfPreviewBox');
            if (pwdBox) pwdBox.style.display = 'none';
            if (previewBox) previewBox.style.display = 'none';

            try {
                if (lowerName.endsWith('.pdf')) {
                    if (st) st.textContent = `⏳ 正在本機讀取 PDF 檔案「${file.name}」...`;
                    const buf = await file.arrayBuffer();
                    await this.handlePdfArrayBuffer(buf, file.name, '');
                    return;
                }
                if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
                    if (st) st.textContent = `⏳ 正在本機解析 Excel 檔案「${file.name}」...`;
                    await this.ensureSheetJsLib();
                    const buf = await file.arrayBuffer();
                    const wb = XLSX.read(buf, { type: 'array', cellDates: false });
                    this.csvState.fileName = file.name;
                    this.csvState.workbook = wb;
                    this.csvState.sheetNames = wb.SheetNames || [];
                    const sheetSel = document.getElementById('siCsvSheetSelect');
                    const sheetWrap = document.getElementById('siCsvSheetWrap');
                    if (sheetSel && sheetWrap) {
                        sheetSel.innerHTML = this.csvState.sheetNames.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
                        sheetWrap.style.display = this.csvState.sheetNames.length > 1 ? 'inline-block' : 'none';
                    }
                    this.loadSheetMatrix(this.csvState.sheetNames[0]);
                } else {
                    const txt = await this.readTextAutoEncoding(file);
                    const rows = this.parseCsvMatrix(txt);
                    this.csvState.fileName = file.name;
                    this.csvState.workbook = null;
                    this.csvState.sheetNames = [];
                    const sheetWrap = document.getElementById('siCsvSheetWrap');
                    if (sheetWrap) sheetWrap.style.display = 'none';
                    this.openCsvMapperWithRows(rows, file.name);
                }
            } catch (err) {
                if (st) st.textContent = `⚠️ 無法讀取檔案：${err.message || err}`;
            }
        },

        onSheetChange(sheetName) {
            this.loadSheetMatrix(sheetName);
        },

        loadSheetMatrix(sheetName) {
            if (!this.csvState.workbook || !sheetName) return;
            this.csvState.activeSheet = sheetName;
            const ws = this.csvState.workbook.Sheets[sheetName];
            const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
            // 保留原始列但過濾全空列，避免表頭列偵測失真
            const nonEmpty = rows
                .map(r => (Array.isArray(r) ? r.map(c => (c === null || c === undefined) ? '' : String(c).trim()) : []))
                .filter(r => r.some(c => c !== ''));
            this.openCsvMapperWithRows(nonEmpty, this.csvState.fileName);
        },

        detectBestHeaderRow(rows) {
            const limit = Math.min(25, rows.length);
            for (let i = 0; i < limit; i++) {
                const joined = rows[i].join(' ');
                const hasDate = /交易日|記帳日|入帳日|消費日|發票日|日期|Date/i.test(joined);
                const hasAmt = /支出|存入|提款|存款|金額|台幣|臺幣|總計|Amount|Debit|Credit/i.test(joined);
                if (hasDate && hasAmt) return i;
            }
            for (let i = 0; i < limit; i++) {
                if (rows[i].filter(x => x !== '').length >= 3) return i;
            }
            return 0;
        },

        openCsvMapperWithRows(rows, fileName) {
            const st = document.getElementById('siCsvStatusMsg');
            const mapperBox = document.getElementById('siCsvMapperBox');
            if (!rows || rows.length < 2) {
                if (st) st.textContent = '⚠️ 檔案內有效資料不足 2 列，請確認檔案內容。';
                if (mapperBox) mapperBox.style.display = 'none';
                return;
            }
            this.csvState.rawRows = rows;
            const autoHeaderIdx = this.detectBestHeaderRow(rows);

            const hdrSel = document.getElementById('siCsvHeaderRowSelect');
            if (hdrSel) {
                const maxOpt = Math.min(20, rows.length - 1);
                hdrSel.innerHTML = Array.from({ length: maxOpt }, (_, i) => {
                    const preview = rows[i].filter(Boolean).slice(0, 4).join(' / ').slice(0, 36);
                    return `<option value="${i}">第 ${i + 1} 列：${escapeHtml(preview || '(空)')}</option>`;
                }).join('');
                hdrSel.value = String(autoHeaderIdx);
            }

            const fileTag = document.getElementById('siCsvFileTag');
            if (fileTag) fileTag.textContent = `📄 ${fileName}（共 ${rows.length} 列）`;

            const tplInput = document.getElementById('siCsvTemplateNameInput');
            if (tplInput) tplInput.value = fileName.replace(/\.(xlsx|xls|csv|txt)$/i, '').slice(0, 18);

            if (mapperBox) mapperBox.style.display = 'block';
            this.applyHeaderRow(autoHeaderIdx);
            if (st) st.textContent = `✅ 已讀取「${fileName}」，請確認下方欄位對應後按「加入待確認清單」。`;
        },

        onHeaderRowChange(idx) {
            this.applyHeaderRow(idx);
        },

        applyHeaderRow(headerIdx) {
            this.csvState.headerRowIdx = headerIdx;
            const rawHdr = this.csvState.rawRows[headerIdx] || [];
            const maxCols = Math.max(rawHdr.length, ...this.csvState.rawRows.slice(headerIdx + 1, headerIdx + 6).map(r => r.length));
            const headers = Array.from({ length: maxCols }, (_, i) => (rawHdr[i] && String(rawHdr[i]).trim()) ? String(rawHdr[i]).trim() : `第 ${i + 1} 欄`);
            this.csvState.headers = headers;

            const optsRequired = headers.map((h, i) => `<option value="${i}">[${i + 1}] ${escapeHtml(h)}</option>`).join('');
            const optsOptional = `<option value="-1">（不使用）</option>` + optsRequired;

            const setOpts = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
            setOpts('siMapDateCol', optsOptional);
            setOpts('siMapDescCol', optsOptional);
            setOpts('siMapNoteCol', optsOptional);
            setOpts('siMapExpCol', optsOptional);
            setOpts('siMapIncCol', optsOptional);
            setOpts('siMapSingleAmtCol', optsOptional);
            setOpts('siMapInvCol', optsOptional);
            setOpts('siMapTaxCol', optsOptional);

            // 檢查是否有已記憶的銀行欄位範本完全吻合
            const sig = this.buildHeaderSignature(headers);
            const templates = this.loadCsvTemplates();
            const matchedTpl = templates[sig];
            const matchedTag = document.getElementById('siCsvTemplateMatchedTag');

            if (matchedTpl) {
                if (matchedTag) {
                    matchedTag.style.display = 'inline-flex';
                    matchedTag.textContent = `✨ 已自動套用記憶範本：${matchedTpl.name}`;
                }
                const setV = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined) el.value = String(v); };
                setV('siMapDateCol', matchedTpl.dateCol);
                setV('siMapDescCol', matchedTpl.descCol);
                setV('siMapNoteCol', matchedTpl.noteCol);
                setV('siMapAmtMode', matchedTpl.amtMode);
                setV('siMapExpCol', matchedTpl.expenseCol);
                setV('siMapIncCol', matchedTpl.incomeCol);
                setV('siMapSingleAmtCol', matchedTpl.singleAmtCol);
                setV('siMapFlowFilter', matchedTpl.importFlow);
                setV('siMapInvCol', matchedTpl.invCol);
                setV('siMapTaxCol', matchedTpl.taxCol);
                if (matchedTpl.defaultPayVal) {
                    const paySel = document.getElementById('siCsvDefaultPay');
                    if (paySel && Array.from(paySel.options).some(o => o.value === matchedTpl.defaultPayVal)) {
                        paySel.value = matchedTpl.defaultPayVal;
                    }
                }
            } else {
                if (matchedTag) matchedTag.style.display = 'none';
                const cleanH = headers.map(h => h.replace(/\s+/g, ''));
                const findCol = (regex, excludeIdx = -1) => cleanH.findIndex((h, i) => i !== excludeIdx && regex.test(h));

                const dateCol = findCol(/交易日|消費日|發票日|記帳日|入帳日|日期|Date/i);
                const descCol = findCol(/摘要|商店名稱|特約商店|賣方名稱|消費說明|交易說明|品名|項目|商店/i);
                const noteCol = findCol(/備註|資金用途|附言|明細|說明/i, descCol);
                const expCol = findCol(/^支出$|支出金額|提款|轉出|借方|扣款|Debit/i);
                const incCol = findCol(/^存入$|存入金額|存款|轉入|貸方|入帳金額|Credit/i);
                const singleAmtCol = findCol(/新臺幣|台幣|消費金額|總金額|發票金額|金額|Amount/i);
                const invCol = findCol(/發票號碼|發票字軌/i);
                const taxCol = findCol(/賣方統編|統一編號|統編/i);

                const isDual = (expCol >= 0 && incCol >= 0) || (expCol >= 0 && singleAmtCol < 0);
                const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };

                setV('siMapDateCol', dateCol >= 0 ? dateCol : 0);
                setV('siMapDescCol', descCol >= 0 ? descCol : (headers.length > 1 ? 1 : 0));
                setV('siMapNoteCol', noteCol);
                setV('siMapAmtMode', isDual ? 'dual' : 'single');
                setV('siMapExpCol', expCol >= 0 ? expCol : singleAmtCol);
                setV('siMapIncCol', incCol);
                setV('siMapSingleAmtCol', singleAmtCol >= 0 ? singleAmtCol : (expCol >= 0 ? expCol : -1));
                setV('siMapFlowFilter', isDual ? 'expense' : 'expense');
                setV('siMapInvCol', invCol);
                setV('siMapTaxCol', taxCol);
            }

            this.onAmtModeChange();
            this.renderCsvPreviewTable();
        },

        onAmtModeChange() {
            const mode = document.getElementById('siMapAmtMode')?.value || 'dual';
            const expW = document.getElementById('siMapExpColWrap');
            const incW = document.getElementById('siMapIncColWrap');
            const sinW = document.getElementById('siMapSingleAmtWrap');
            if (expW) expW.style.display = mode === 'dual' ? 'block' : 'none';
            if (incW) incW.style.display = mode === 'dual' ? 'block' : 'none';
            if (sinW) sinW.style.display = mode === 'single' ? 'block' : 'none';
            this.updateCsvPreviewStats();
        },

        renderCsvPreviewTable() {
            const wrap = document.getElementById('siCsvPreviewWrap');
            if (!wrap) return;
            const headers = this.csvState.headers;
            const sampleRows = this.csvState.rawRows.slice(this.csvState.headerRowIdx + 1, this.csvState.headerRowIdx + 6);
            const thHtml = headers.map((h, i) => `<th>[${i + 1}] ${escapeHtml(h)}</th>`).join('');
            const trHtml = sampleRows.map(r => `<tr>${headers.map((_, i) => `<td>${escapeHtml(r[i] ?? '')}</td>`).join('')}</tr>`).join('');
            wrap.innerHTML = `<table class="si-preview-tbl"><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table>`;
        },

        extractMappedRecords() {
            const rows = this.csvState.rawRows;
            const start = this.csvState.headerRowIdx + 1;
            const dateCol = Number(document.getElementById('siMapDateCol')?.value ?? -1);
            const descCol = Number(document.getElementById('siMapDescCol')?.value ?? -1);
            const noteCol = Number(document.getElementById('siMapNoteCol')?.value ?? -1);
            const amtMode = document.getElementById('siMapAmtMode')?.value || 'dual';
            const expCol = Number(document.getElementById('siMapExpCol')?.value ?? -1);
            const incCol = Number(document.getElementById('siMapIncCol')?.value ?? -1);
            const singleAmtCol = Number(document.getElementById('siMapSingleAmtCol')?.value ?? -1);
            const flowFilter = document.getElementById('siMapFlowFilter')?.value || 'expense';
            const invCol = Number(document.getElementById('siMapInvCol')?.value ?? -1);
            const taxCol = Number(document.getElementById('siMapTaxCol')?.value ?? -1);

            const out = [];
            for (let r = start; r < rows.length; r++) {
                const cols = rows[r];
                const dateStr = dateCol >= 0 ? this.normalizeDateStr(cols[dateCol]) : '';
                if (!dateStr) continue;

                let amount = NaN;
                let isIncome = false;
                if (amtMode === 'dual') {
                    const expVal = expCol >= 0 ? this.parseAmountNum(cols[expCol]) : NaN;
                    const incVal = incCol >= 0 ? this.parseAmountNum(cols[incCol]) : NaN;
                    if (isFinite(expVal) && expVal > 0) {
                        amount = expVal;
                        isIncome = false;
                    } else if (isFinite(incVal) && incVal > 0) {
                        amount = incVal;
                        isIncome = true;
                    } else {
                        continue;
                    }
                } else {
                    const rawVal = singleAmtCol >= 0 ? this.parseAmountNum(cols[singleAmtCol]) : NaN;
                    if (!isFinite(rawVal) || rawVal === 0) continue;
                    if (rawVal < 0) {
                        amount = Math.abs(rawVal);
                        isIncome = true;
                    } else {
                        amount = rawVal;
                        isIncome = false;
                    }
                }

                if (flowFilter === 'expense' && isIncome) continue;
                if (flowFilter === 'income' && !isIncome) continue;

                const mainDesc = descCol >= 0 ? String(cols[descCol] || '').trim() : '';
                const extraNote = noteCol >= 0 ? String(cols[noteCol] || '').trim() : '';
                const combinedDesc = (mainDesc && extraNote && extraNote !== mainDesc)
                    ? `${mainDesc} — ${extraNote}`
                    : (mainDesc || extraNote || this.csvState.fileName.replace(/\.(xlsx|xls|csv|txt)$/i, ''));

                out.push({
                    date: dateStr,
                    amount: Math.round(amount),
                    isIncome,
                    item: combinedDesc,
                    rawMerchant: mainDesc || combinedDesc,
                    invNo: invCol >= 0 ? String(cols[invCol] || '').trim() : '',
                    taxId: taxCol >= 0 ? String(cols[taxCol] || '').trim() : ''
                });
            }
            return out;
        },

        updateCsvPreviewStats() {
            const recs = this.extractMappedRecords();
            const expCnt = recs.filter(r => !r.isIncome).length;
            const incCnt = recs.filter(r => r.isIncome).length;
            const msgEl = document.getElementById('siCsvPreviewCountMsg');
            if (msgEl) {
                msgEl.textContent = recs.length > 0
                    ? `預覽可匯入：${recs.length} 筆（支出 ${expCnt} / 存入 ${incCnt}）`
                    : '⚠️ 目前欄位設定下為 0 筆（請檢查日期欄與金額欄是否選對）';
                msgEl.style.color = recs.length > 0 ? '#21613e' : '#b8334a';
            }
        },

        saveCurrentCsvTemplate() {
            const sig = this.buildHeaderSignature(this.csvState.headers);
            if (!sig) return;
            const nameInput = document.getElementById('siCsvTemplateNameInput');
            const name = (nameInput?.value || '').trim() || this.csvState.fileName || '自訂銀行範本';
            const tpls = this.loadCsvTemplates();
            tpls[sig] = {
                name,
                headerSig: sig,
                dateCol: Number(document.getElementById('siMapDateCol')?.value ?? -1),
                descCol: Number(document.getElementById('siMapDescCol')?.value ?? -1),
                noteCol: Number(document.getElementById('siMapNoteCol')?.value ?? -1),
                amtMode: document.getElementById('siMapAmtMode')?.value || 'dual',
                expenseCol: Number(document.getElementById('siMapExpCol')?.value ?? -1),
                incomeCol: Number(document.getElementById('siMapIncCol')?.value ?? -1),
                singleAmtCol: Number(document.getElementById('siMapSingleAmtCol')?.value ?? -1),
                importFlow: document.getElementById('siMapFlowFilter')?.value || 'expense',
                invCol: Number(document.getElementById('siMapInvCol')?.value ?? -1),
                taxCol: Number(document.getElementById('siMapTaxCol')?.value ?? -1),
                defaultPayVal: document.getElementById('siCsvDefaultPay')?.value || 'cash',
                updatedAt: new Date().toISOString().slice(0, 10)
            };
            this.saveCsvTemplates(tpls);
            const matchedTag = document.getElementById('siCsvTemplateMatchedTag');
            if (matchedTag) {
                matchedTag.style.display = 'inline-flex';
                matchedTag.textContent = `✨ 已記憶範本：${name}`;
            }
            showToast(`💾 已記住銀行欄位範本「${name}」，下次拖同銀行檔案自動套用！`, 'success', 3200);
        },

        importMappedCsvToPending() {
            const recs = this.extractMappedRecords();
            if (recs.length === 0) {
                showToast('目前欄位設定下沒有可匯入的有效列，請檢查日期欄與金額欄。', 'error');
                return;
            }
            const defaultPay = document.getElementById('siCsvDefaultPay')?.value || 'cash';
            // 反向加入讓最新或第一筆維持順序
            for (let i = recs.length - 1; i >= 0; i--) {
                const r = recs[i];
                this.pushPendingRow({
                    source: 'csv',
                    date: r.date,
                    amount: r.amount,
                    isIncome: r.isIncome,
                    item: r.item,
                    rawMerchant: r.rawMerchant,
                    invNo: r.invNo,
                    taxId: r.taxId,
                    defaultPayVal: defaultPay
                });
            }
            const st = document.getElementById('siCsvStatusMsg');
            if (st) st.textContent = `✅ 已成功匯入 ${recs.length} 筆明細至下方待確認清單！`;
            showToast(`📥 已加入 ${recs.length} 筆明細至待確認清單！`, 'success');
        },

        loadDemoBankCsv() {
            const sample = [
                '帳號,00000012345678【活期儲蓄存款】新台幣',
                '查詢日期,2026/11/01~2026/12/11',
                '交易日,記帳日,摘要,支出,存入,餘額,匯率,備註/資金用途',
                '2026/11/13 10:04,2026/11/13,ACH代付,,3736,930107,,BOSFUND',
                '2026/11/14 10:27,2026/11/14,ATM現金,3000,,920992,,國泰世華商業銀行',
                '2026/11/15 12:15,2026/11/15,自來水費,1017,,919975,,台水扣繳',
                '2026/11/16 10:03,2026/11/16,卡費轉帳,11156,,908819,,信用卡繳款'
            ].join('\n');
            const rows = this.parseCsvMatrix(sample);
            this.csvState.fileName = '範例_銀行活存明細.csv';
            this.csvState.workbook = null;
            this.openCsvMapperWithRows(rows, '範例_銀行活存明細.csv');
            showToast('✅ 已載入銀行活存雙欄範例，可檢視欄位對應並按「加入待確認清單」', 'info', 3000);
        },

        loadDemoCsv() {
            const sample = [
                '發票日期,發票號碼,賣方統編,商店名稱,總金額',
                '115/12/08,CD88123456,16740494,全聯福利中心高雄鼓山店,642',
                '115/12/09,CD88123999,22555003,統一超商門市,145',
                '2026/12/10,,03707901,台灣中油自助加油站,920',
                '2026/12/11,,,Netflix月費訂閱,390'
            ].join('\n');
            const rows = this.parseCsvMatrix(sample);
            this.csvState.fileName = '範例_雲端發票.csv';
            this.csvState.workbook = null;
            this.openCsvMapperWithRows(rows, '範例_雲端發票.csv');
            showToast('✅ 已載入雲端發票範例，可檢視欄位對應並按「加入待確認清單」', 'info', 3000);
        },

        // ---------- 第一軌：語音 / 一句話極速記帳（自動續接不斷訊 + 即時上字 + 中文數字轉換） ----------
        chineseNumToArabic(text) {
            const dMap = { '零': 0, '〇': 0, '一': 1, '壹': 1, '二': 2, '兩': 2, '貳': 2, '三': 3, '參': 3, '四': 4, '肆': 4, '五': 5, '伍': 5, '六': 6, '陸': 6, '七': 7, '柒': 7, '八': 8, '捌': 8, '九': 9, '玖': 9 };
            const uMap = { '十': 10, '拾': 10, '百': 100, '佰': 100, '千': 1000, '仟': 1000, '萬': 10000 };
            return String(text || '').replace(/[零〇一壹二兩貳三參四肆五伍六陸七柒八捌九玖十拾百佰千仟萬]+/g, (token) => {
                if (!/[十拾百佰千仟萬]/.test(token) && token.length === 1) return token;
                let total = 0, section = 0, num = 0, lastUnit = 1;
                for (let i = 0; i < token.length; i++) {
                    const ch = token[i];
                    if (ch in dMap) {
                        num = dMap[ch];
                    } else if (ch in uMap) {
                        const unit = uMap[ch];
                        if (unit === 10000) {
                            section = (section + num) * 10000;
                            total += section;
                            section = 0;
                        } else {
                            if (num === 0 && unit === 10 && section === 0) num = 1;
                            section += num * unit;
                        }
                        num = 0;
                        lastUnit = unit;
                    }
                }
                if (num > 0 && lastUnit >= 100) {
                    section += num * (lastUnit / 10);
                } else {
                    section += num;
                }
                const val = total + section;
                return val > 0 ? String(val) : token;
            });
        },

        toggleVoiceMic() {
            const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
            const stEl = document.getElementById('siVoiceStatusMsg');
            if (!SR) {
                if (stEl) {
                    stEl.style.display = 'block';
                    stEl.textContent = '⚠️ 此瀏覽器不支援網頁麥克風 API，請直接點下方輸入框並按手機鍵盤的麥克風圖示！';
                }
                showToast('建議直接點輸入框並使用手機鍵盤麥克風！', 'info', 3000);
                return;
            }
            if (this.voiceActive) {
                // 使用者主動按下停止：結束收音並立即拆解累積的整段話
                this.voiceActive = false;
                if (this.speechRec) {
                    try { this.speechRec.stop(); } catch (e) {}
                }
                return;
            }
            // 全新開始一次口語輸入
            const inp = document.getElementById('siVoiceInput');
            this.voiceActive = true;
            this.voiceAccumulated = '';
            this.voiceSessionFinal = '';
            this.voiceSessionInterim = '';
            if (inp) inp.value = '';
            this.startVoiceSession();
        },

        clearVoiceInput(shouldFocus = true) {
            const inp = document.getElementById('siVoiceInput');
            const fb = document.getElementById('siVoiceFeedback');
            this.voiceAccumulated = '';
            this.voiceSessionFinal = '';
            this.voiceSessionInterim = '';
            if (inp) inp.value = '';
            if (fb) { fb.style.display = 'none'; fb.textContent = ''; }
            if (shouldFocus && inp) inp.focus();
        },

        startVoiceSession() {
            const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
            if (!SR || !this.voiceActive) return;
            const btn = document.getElementById('siBtnMic');
            const lbl = document.getElementById('siBtnMicText');
            const stEl = document.getElementById('siVoiceStatusMsg');
            const inp = document.getElementById('siVoiceInput');

            this.voiceSessionFinal = '';
            this.voiceSessionInterim = '';

            const rec = new SR();
            rec.lang = 'zh-TW';
            rec.interimResults = true;
            rec.continuous = true;
            rec.maxAlternatives = 1;

            rec.onstart = () => {
                if (btn) btn.classList.add('recording');
                if (lbl) lbl.textContent = '🔴 聆聽中... 講完再按一下結束並拆解';
                if (stEl) {
                    stEl.style.display = 'block';
                    stEl.textContent = this.voiceAccumulated
                        ? `🎙️ 持續收音中（已記：「${this.voiceAccumulated}」）...`
                        : '🎙️ 麥克風已開啟，請直接講出消費項目與金額...';
                }
            };

            rec.onresult = (ev) => {
                let finalStr = '';
                let interimStr = '';
                for (let i = 0; i < ev.results.length; i++) {
                    const res = ev.results[i];
                    const t = res[0]?.transcript || '';
                    if (res.isFinal) finalStr += t;
                    else interimStr += t;
                }
                this.voiceSessionFinal = finalStr;
                this.voiceSessionInterim = interimStr;
                const fullLive = [this.voiceAccumulated, finalStr + interimStr].filter(Boolean).join(' ').trim();
                if (inp) inp.value = fullLive;
                if (stEl && fullLive) stEl.textContent = `🗣️ 即時辨識：「${fullLive}」`;
            };

            rec.onerror = (ev) => {
                // 手機環境靜音超時 (no-speech) 或 aborted 不直接放棄，交給 onend 決定是否續接
                if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed' || ev.error === 'audio-capture') {
                    this.voiceActive = false;
                    const errMap = {
                        'not-allowed': '麥克風權限被拒絕，請在瀏覽器網址列允許麥克風權限（或改用手機鍵盤麥克風）。',
                        'service-not-allowed': '系統阻擋了語音服務，請改用手機鍵盤麥克風輸入。',
                        'audio-capture': '找不到可用的麥克風裝置。'
                    };
                    if (stEl) {
                        stEl.style.display = 'block';
                        stEl.textContent = `⚠️ ${errMap[ev.error] || ev.error}`;
                    }
                }
            };

            rec.onend = () => {
                const seg = (this.voiceSessionFinal || this.voiceSessionInterim || '').trim();
                if (seg) {
                    this.voiceAccumulated = [this.voiceAccumulated, seg].filter(Boolean).join(' ').trim();
                    if (inp) inp.value = this.voiceAccumulated;
                }
                this.speechRec = null;

                if (this.voiceActive) {
                    // 手機瀏覽器中途自動斷開時，無縫自動重啟繼續聽下一句，直到使用者按下停止！
                    setTimeout(() => {
                        if (this.voiceActive) this.startVoiceSession();
                    }, 120);
                    return;
                }

                if (btn) btn.classList.remove('recording');
                if (lbl) lbl.textContent = '按一下開始口語記帳';
                const finalText = (this.voiceAccumulated || inp?.value || '').trim();
                if (finalText) {
                    if (inp) inp.value = finalText;
                    if (stEl) stEl.textContent = `✅ 已收音完成：「${finalText}」`;
                    this.parseQuickLine();
                } else if (stEl && !stEl.textContent.startsWith('⚠️')) {
                    stEl.textContent = 'ℹ️ 本次未收到語音文字，可再試一次或直接點輸入框用手機鍵盤麥克風。';
                }
            };

            this.speechRec = rec;
            try {
                rec.start();
            } catch (err) {
                this.voiceActive = false;
                this.speechRec = null;
                if (btn) btn.classList.remove('recording');
                if (lbl) lbl.textContent = '按一下開始口語記帳';
                if (stEl) {
                    stEl.style.display = 'block';
                    stEl.textContent = `⚠️ 無法啟動麥克風：${err.message || err}`;
                }
            }
        },

        parseSingleQuickSegment(seg, fallbackDateStr) {
            let work = this.chineseNumToArabic(String(seg || '').trim());
            if (!work) return null;

            const now = new Date();
            let targetDate = fallbackDateStr
                ? new Date(fallbackDateStr + 'T00:00:00')
                : new Date(now.getFullYear(), now.getMonth(), now.getDate());
            if (/昨天|昨日/.test(work)) {
                targetDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
                work = work.replace(/昨天|昨日/g, '');
            } else if (/前天|前日/.test(work)) {
                targetDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2);
                work = work.replace(/前天|前日/g, '');
            } else if (/今天|今日/.test(work)) {
                targetDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
                work = work.replace(/今天|今日/g, '');
            } else {
                const dm = work.match(/(\d{1,2})[\/月](\d{1,2})日?/);
                if (dm) {
                    targetDate = new Date(now.getFullYear(), parseInt(dm[1], 10) - 1, parseInt(dm[2], 10));
                    work = work.replace(dm[0], '');
                }
            }
            const dateStr = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}-${String(targetDate.getDate()).padStart(2, '0')}`;

            let payVal = 'cash';
            if (Array.isArray(creditCards)) {
                for (const card of creditCards) {
                    if (card.name && work.includes(card.name)) {
                        payVal = `card:${card.id}`;
                        work = work.replace(card.name, '');
                        break;
                    }
                    const shortName = (card.name || '').slice(0, 2);
                    if (shortName.length === 2 && work.includes(shortName)) {
                        payVal = `card:${card.id}`;
                        work = work.replace(new RegExp(shortName + '卡?'), '');
                        break;
                    }
                }
            }
            if (payVal === 'cash' && /刷卡|信用卡/.test(work) && Array.isArray(creditCards) && creditCards.length > 0) {
                payVal = `card:${creditCards[0].id}`;
                work = work.replace(/刷卡|信用卡/g, '');
            }
            work = work.replace(/現金|付現|轉帳|用/g, ' ');

            // 直接比對使用者自訂分類名稱（例如口語直接說「餐飲」「交通」「醫療」）
            let explicitCategory = '';
            if (Array.isArray(customCategoryList)) {
                for (const c of customCategoryList) {
                    if (c && work.includes(c)) {
                        explicitCategory = c;
                        break;
                    }
                }
            }

            const amtMatch = work.match(/(?:\$|NT\$?)?\s*(\d+(?:\.\d+)?)\s*(?:元|塊)?/);
            if (!amtMatch) return null;
            const amount = parseFloat(amtMatch[1]);
            work = work.replace(amtMatch[0], '').replace(/\s+/g, ' ').trim();
            const itemName = work || '日常消費';

            return {
                source: 'voice',
                date: dateStr,
                amount,
                item: itemName,
                rawMerchant: itemName,
                category: explicitCategory || undefined,
                defaultPayVal: payVal
            };
        },

        parseQuickLine() {
            const inp = document.getElementById('siVoiceInput');
            const raw = (inp?.value || '').trim();
            if (!raw) {
                showToast('請說出或輸入一筆消費，例如「午餐便當 120 現金」', 'error');
                return;
            }
            // 支援一次說多筆（用逗號、頓號、分號、換行或「還有」分隔）
            const segments = raw.split(/[，,、;；\n]+|還有/).map(s => s.trim()).filter(Boolean);
            let added = 0;
            let lastDateStr = '';
            const parsedList = [];
            for (const seg of segments) {
                const parsed = this.parseSingleQuickSegment(seg, lastDateStr);
                if (parsed) {
                    lastDateStr = parsed.date;
                    parsedList.push(parsed);
                }
            }
            if (parsedList.length === 0) {
                showToast('未偵測到金額數字，請加上金額（例：午餐 120）', 'error');
                return;
            }
            if (inp) inp.value = '';
            const directCommit = !!document.getElementById('siVoiceDirectCommit')?.checked;

            if (parsedList.length === 1 && this.activeTab === 'single') {
                // 單筆：直接自動填入下方原生「快速記帳」表單！
                const p = parsedList[0];
                const memHit = this.lookupMerchantMemory(p.taxId, p.rawMerchant);
                const memRule = memHit ? memHit.rule : null;
                const inferred = this.inferCategoryByText(p.item, false);
                const payVal = (p.defaultPayVal && p.defaultPayVal !== 'cash')
                    ? p.defaultPayVal
                    : ((memRule && memRule.paymentVal) ? memRule.paymentVal : 'cash');
                const catIdx = (memRule && typeof memRule.catIdx === 'number')
                    ? memRule.catIdx
                    : (inferred.catIdx !== null ? inferred.catIdx : this.inferCatIdxByPayment(payVal));
                const subCat = p.category || (memRule && memRule.category) || inferred.category;
                const cleanItem = (memRule && memRule.displayName) ? memRule.displayName : p.item;

                const sysSel = document.getElementById('quickSystemCat');
                const dateEl = document.getElementById('quickDate');
                const paySel = document.getElementById('quickPaymentMethod');
                const catSel = document.getElementById('quickCategory');
                const itemEl = document.getElementById('quickItem');
                const amtEl = document.getElementById('quickAmount');

                if (sysSel) {
                    sysSel.value = String(catIdx);
                    if (typeof syncQuickPaymentVisibility === 'function') syncQuickPaymentVisibility();
                }
                if (dateEl) dateEl.value = p.date;
                if (paySel && Array.from(paySel.options).some(o => o.value === payVal)) {
                    paySel.value = payVal;
                }
                if (typeof autoUpdateBillingMonthForModal === 'function') autoUpdateBillingMonthForModal('quick');
                if (catSel && Array.from(catSel.options).some(o => o.value === subCat)) {
                    catSel.value = subCat;
                }
                if (itemEl) itemEl.value = cleanItem;
                if (amtEl) amtEl.value = String(Math.round(p.amount));
                if (typeof updateQuickInstallmentPreview === 'function') updateQuickInstallmentPreview();

                if (directCommit && typeof saveQuickAddDetail === 'function') {
                    saveQuickAddDetail();
                } else {
                    const stEl = document.getElementById('siVoiceStatusMsg');
                    if (stEl) {
                        stEl.style.display = 'block';
                        stEl.textContent = `✅ 已自動填入下方表單：「${cleanItem}」$${Math.round(p.amount).toLocaleString()}，確認後按「儲存此筆記帳」即可！`;
                    }
                    showToast(`🎙️ 已自動填入表單：${cleanItem} $${Math.round(p.amount).toLocaleString()}`, 'success');
                }
                return;
            }

            // 多筆：展開下方批次待確認清單一次確認寫入
            parsedList.forEach(p => {
                this.pushPendingRow(p);
                added++;
            });
            if (directCommit && added > 0) {
                this.commitPending();
            } else {
                showToast(`🎙️ 已一次拆解 ${added} 筆消費至下方批次待確認清單！`, 'success');
            }
        },



        // ---------- 共用待確認清單（雙排卡片式，完全對齊 SYS_04 記帳模式） ----------
        renderPendingList() {
            this.syncModalLayout();
            const wrap = document.getElementById('siPendingListWrap');
            const sumEl = document.getElementById('siPendingSummary');
            if (!wrap) return;

            const checkedRows = this.pending.filter(r => r.checked);
            const totalAmt = checkedRows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
            if (sumEl) sumEl.textContent = `已勾選 ${checkedRows.length} / 共 ${this.pending.length} 筆｜總金額 $${Math.round(totalAmt).toLocaleString()}`;

            if (this.pending.length === 0) {
                wrap.innerHTML = `<div style="text-align:center;padding:24px;color:#7c8c82;font-size:12.5px;">目前尚無待確認項目，請使用上方三軌任一方式掃描、匯入或輸入。</div>`;
                return;
            }

            const payOptsHtml = (typeof buildPaymentSelectHtmlOptions === 'function') ? buildPaymentSelectHtmlOptions() : '<option value="cash">💵 現金</option>';
            const sysCatOpts = CATEGORIES.map((c, idx) => `<option value="${idx}">${escapeHtml(getAccountItemDisplayName(idx))}</option>`).join('');
            const subCatOpts = customCategoryList.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

            const srcBadgeMap = {
                qr: '<span class="si-badge si-badge-qr">📷 QR</span>',
                csv: '<span class="si-badge si-badge-csv">📥 銀行/CSV</span>',
                voice: '<span class="si-badge si-badge-voice">🎙️ 快記</span>',
                ai: '<span class="si-badge si-badge-ai">✨ AI</span>'
            };

            const batchBarHtml = this.pending.length >= 2 ? `
                <div class="si-batch-bar">
                    <div class="si-batch-title"><i class="fa-solid fa-wand-magic-sparkles"></i> 批次統一套用至所有已勾選明細（${checkedRows.length} 筆）</div>
                    <div class="si-batch-controls">
                        <select id="siBatchSysCat" aria-label="批次套用系統帳務項目">
                            <option value="">— 系統帳務項目（不變更）—</option>
                            ${sysCatOpts}
                        </select>
                        <select id="siBatchPayVal" aria-label="批次套用支付方式">
                            <option value="">— 支付方式（不變更）—</option>
                            ${payOptsHtml}
                        </select>
                        <button type="button" class="si-btn si-btn-primary" style="min-height:40px;padding:6px 14px;" onclick="SmartImportCenter.applyBatchPending()">套用全部</button>
                    </div>
                </div>` : '';

            wrap.innerHTML = batchBarHtml + this.pending.map((row, idx) => {
                const cardCls = `si-pending-card${row.isDup ? ' is-dup' : ''}${!row.checked ? ' is-unchecked' : ''}`;
                const dupTag = row.isDup ? `<span class="si-badge si-badge-dup" title="流水帳或清單中已有相同發票號或同日同額紀錄">⚠️ 疑重複</span>` : '';
                const memTag = row.memMatchedName ? `<span class="si-badge si-badge-mem">🧠 已套用記憶名稱</span>` : '';

                const metaParts = [];
                if (row.taxId) metaParts.push(`賣方統編：${escapeHtml(row.taxId)}`);
                if (row.invNo) metaParts.push(`發票：${escapeHtml(row.invNo)}`);
                if (row.rawItemsDetail) metaParts.push(`QR品項：${escapeHtml(row.rawItemsDetail)}`);
                else if (row.rawMerchant && row.rawMerchant !== row.item) metaParts.push(`原始摘要：${escapeHtml(row.rawMerchant)}`);
                const metaHtml = metaParts.length > 0
                    ? `<div class="si-raw-meta"><i class="fa-solid fa-circle-info" style="color:#8b9b91;"></i><span>${metaParts.join(' ｜ ')}</span></div>`
                    : '';

                const billingHint = row.paymentVal.startsWith('card:')
                    ? `<span style="font-size:11px;color:${row.billingAuto ? '#21613e' : '#c86f32'};">${row.billingAuto ? '✓ 結帳日自動' : '✎ 手動'}</span>`
                    : '';

                return `
                    <div class="${cardCls}">
                        <!-- 標題列：勾選 + 序號 + 來源標籤 + 移除 -->
                        <div class="si-row-top">
                            <div class="si-row-top-left">
                                <input type="checkbox" style="width:18px;height:18px;cursor:pointer;" ${row.checked ? 'checked' : ''} onchange="SmartImportCenter.updatePendingField(${idx},'checked',this.checked)">
                                <span class="si-row-index">#${idx + 1} 待入帳明細</span>
                                ${srcBadgeMap[row.source] || srcBadgeMap.qr}
                                ${dupTag}
                                ${memTag}
                            </div>
                            <button type="button" class="si-btn si-btn-danger" style="padding:5px 10px;min-height:32px;font-size:12px;" title="刪除此列" onclick="SmartImportCenter.deletePendingRow(${idx})"><i class="fa-solid fa-trash-can"></i> 移除</button>
                        </div>

                        <!-- 比照單筆快速記帳格式：完整標籤＋手機單欄大字／桌機雙欄 -->
                        <div class="si-row-bottom">
                            <div class="si-field-box">
                                <div class="si-field-lbl"><span>系統帳務項目</span></div>
                                <select class="si-select" data-val="${row.catIdx}" onchange="SmartImportCenter.updatePendingField(${idx},'catIdx',Number(this.value))">${sysCatOpts}</select>
                            </div>
                            <div class="si-field-box">
                                <div class="si-field-lbl"><span>消費 / 發生日期</span></div>
                                <input type="date" class="si-input" value="${row.date}" onchange="SmartImportCenter.updatePendingField(${idx},'date',this.value)">
                            </div>
                            <div class="si-field-box">
                                <div class="si-field-lbl"><span>支付方式（現金／銀行／信用卡）</span></div>
                                <select class="si-select" data-val="${escapeHtml(row.paymentVal)}" onchange="SmartImportCenter.updatePendingField(${idx},'paymentVal',this.value)">${payOptsHtml}</select>
                            </div>
                            <div class="si-field-box">
                                <div class="si-field-lbl"><span>歸屬入帳帳期</span>${billingHint}</div>
                                <input type="month" class="si-input" value="${row.billingMonth}" onchange="SmartImportCenter.updatePendingField(${idx},'billingMonth',this.value)">
                            </div>
                            <div class="si-field-box">
                                <div class="si-field-lbl"><span>消費 / 收支分類</span></div>
                                <select class="si-select" data-val="${escapeHtml(row.category)}" onchange="SmartImportCenter.updatePendingField(${idx},'category',this.value)">${subCatOpts}</select>
                            </div>
                            <div class="si-field-box">
                                <div class="si-field-lbl"><span>金額（新台幣）</span></div>
                                <input type="number" class="si-input si-amt-input" inputmode="numeric" value="${row.amount}" onchange="SmartImportCenter.updatePendingField(${idx},'amount',Number(this.value))">
                            </div>
                            <div class="si-field-box is-full">
                                <div class="si-field-lbl"><span>項目說明</span></div>
                                <input type="text" class="si-input" style="font-weight:700;background:#fffdf9;" placeholder="修改成你在 SYS_04 習慣的項目名稱（例：7-11 咖啡、台水費）" value="${escapeHtml(row.item)}" onchange="SmartImportCenter.updatePendingField(${idx},'item',this.value)">
                            </div>
                            <div class="si-field-box is-full" style="flex-direction:row;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
                                <label style="display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border-radius:8px;background:#f4f0e8;font-size:12.5px;font-weight:700;color:#3b5245;cursor:pointer;" title="寫入時記住：下次遇到相同統編或原始摘要，自動換成你改好的『項目說明』、分類與卡片">
                                    <input type="checkbox" ${row.remember ? 'checked' : ''} onchange="SmartImportCenter.updatePendingField(${idx},'remember',this.checked)">
                                    <span>🧠 記憶此商家規則（下次自動套用名稱與分類）</span>
                                </label>
                            </div>
                        </div>
                        ${metaHtml}
                    </div>`;
            }).join('');

            wrap.querySelectorAll('select[data-val]').forEach(sel => {
                sel.value = sel.getAttribute('data-val');
            });
        },

        applyBatchPending() {
            const sysVal = document.getElementById('siBatchSysCat')?.value;
            const payVal = document.getElementById('siBatchPayVal')?.value;
            if ((sysVal === '' || sysVal == null) && !payVal) return;
            this.pending.forEach(row => {
                if (!row.checked) return;
                if (payVal) {
                    row.paymentVal = payVal;
                    row.billingMonth = this.computeAutoBillingMonth(row.date, payVal);
                    row.billingAuto = true;
                    if ((sysVal === '' || sysVal == null) && (row.catIdx === 6 || row.catIdx === 7)) {
                        row.catIdx = this.inferCatIdxByPayment(payVal);
                    }
                }
                if (sysVal !== '' && sysVal != null) {
                    row.catIdx = Number(sysVal);
                }
            });
            this.renderPendingList();
            showToast('✅ 已批次套用至所有已勾選明細', 'success');
        },

        updatePendingField(idx, field, val) {
            const row = this.pending[idx];
            if (!row) return;
            row[field] = val;
            if (field === 'paymentVal') {
                row.billingMonth = this.computeAutoBillingMonth(row.date, val);
                row.billingAuto = true;
                if (row.catIdx === 6 || row.catIdx === 7) {
                    row.catIdx = this.inferCatIdxByPayment(val);
                }
                this.renderPendingList();
                return;
            }
            if (field === 'date') {
                if (row.billingAuto) {
                    row.billingMonth = this.computeAutoBillingMonth(val, row.paymentVal);
                }
                this.renderPendingList();
                return;
            }
            if (field === 'billingMonth') {
                row.billingAuto = false;
                this.renderPendingList();
                return;
            }
            if (field === 'checked') {
                this.renderPendingList();
                return;
            }
            if (field === 'amount') {
                const checkedRows = this.pending.filter(r => r.checked);
                const totalAmt = checkedRows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
                const sumEl = document.getElementById('siPendingSummary');
                if (sumEl) sumEl.textContent = `已勾選 ${checkedRows.length} / 共 ${this.pending.length} 筆｜總金額 $${Math.round(totalAmt).toLocaleString()}`;
            }
        },

        toggleAllPending(checked) {
            this.pending.forEach(r => { r.checked = !!checked; });
            this.renderPendingList();
        },

        deletePendingRow(idx) {
            this.pending.splice(idx, 1);
            this.renderPendingList();
        },

        removeDuplicatePending() {
            const before = this.pending.length;
            this.pending = this.pending.filter(r => !r.isDup);
            const removed = before - this.pending.length;
            this.renderPendingList();
            showToast(removed > 0 ? `已移除 ${removed} 筆疑似重複項目` : '目前清單沒有疑似重複項目', 'info');
        },

        clearPending() {
            this.pending = [];
            this.renderPendingList();
        },

        commitPending() {
            const targets = this.pending.filter(r => r.checked && Number(r.amount) > 0 && String(r.item || '').trim());
            if (targets.length === 0) {
                if (window.Sys04RetroSfx) window.Sys04RetroSfx.play('error');
                showToast('請至少勾選 1 筆有效項目（含項目說明與金額）再寫入流水帳！', 'error');
                return;
            }
            pushHistory();
            const mem = this.loadMemory();
            let writtenTotal = 0;
            let memUpdated = 0;
            const skippedMonths = new Set();

            targets.forEach(row => {
                const catObj = CATEGORIES[row.catIdx];
                const payObj = supportsPaymentMethod(catObj) ? parsePaymentSelectValue(row.paymentVal) : null;
                const cleanEditedItem = String(row.item || '').trim();
                const res = writeInstallmentRecords({
                    catSuffix: `Cat${row.catIdx}`,
                    date: row.date,
                    startBillingMonth: row.billingMonth,
                    category: row.category,
                    item: cleanEditedItem,
                    amount: Math.round(Number(row.amount)),
                    payObj,
                    installments: 1,
                    targetLedgerId: (typeof getQuickTargetLedgerId === 'function' ? getQuickTargetLedgerId() : null)
                });
                if (res && res.writtenCount > 0) {
                    writtenTotal += res.writtenCount;
                    if (row.remember) {
                        // 用「統編」或「原始商家摘要」作為辨識鍵，記住使用者改好的「乾淨項目說明」！
                        const rawNorm = this.normalizeRawKey(row.rawMerchant || cleanEditedItem);
                        const memKey = row.taxId ? `tax:${row.taxId}` : (rawNorm ? `raw:${rawNorm}` : '');
                        if (memKey) {
                            mem[memKey] = {
                                displayName: cleanEditedItem.slice(0, 32),
                                catIdx: row.catIdx,
                                category: row.category,
                                paymentVal: row.paymentVal,
                                updatedAt: new Date().toISOString().slice(0, 10)
                            };
                            memUpdated++;
                        }
                    }
                } else if (res && Array.isArray(res.skippedClosed)) {
                    res.skippedClosed.forEach(m => skippedMonths.add(m));
                }
            });

            if (memUpdated > 0) this.saveMemory(mem);
            const committedIds = new Set(targets.map(t => t.id));
            this.pending = this.pending.filter(r => !committedIds.has(r.id));
            this.renderPendingList();

            if (writtenTotal > 0) {
                calculateAndRender();
                saveToLocalStorage(true);
                if (window.Sys04RetroSfx) {
                    const _hasInc = targets.some(r => window.Sys04RetroSfx.isIncomeCatIdx(r.catIdx));
                    window.Sys04RetroSfx.play(_hasInc ? 'rpg_levelup' : 'coin');
                }
                let msg = `✅ 已批次寫入 ${writtenTotal} 筆明細！`;
                if (memUpdated > 0) msg += `（同步記憶 ${memUpdated} 家商家規則）`;
                if (skippedMonths.size > 0) msg += `，略過已結帳月份：${Array.from(skippedMonths).join('、')}`;
                showToast(msg, 'success', 3600);
            } else {
                showToast(`未寫入任何資料（目標月份可能已結帳鎖定：${Array.from(skippedMonths).join('、')}）`, 'error', 3600);
            }
        },

        // ---------- 商家記憶庫與銀行範本管理 ----------
        renderMemoryList() {
            const box = document.getElementById('siMemoryListContainer');
            if (!box) return;
            const mem = this.loadMemory();
            const keys = Object.keys(mem);
            if (keys.length === 0) {
                box.innerHTML = '<div style="padding:16px;text-align:center;color:#7c8c82;font-size:12.5px;">目前尚未記憶任何商家。只要在待確認清單把「項目說明」改成你習慣的名稱並勾選「🧠 記憶商家」寫入，就會自動累積在這裡！</div>';
                return;
            }
            const getPayName = (val) => {
                if (!val || val === 'cash') return '💵 現金';
                if (val.startsWith('card:') && Array.isArray(creditCards)) {
                    const c = creditCards.find(x => x.id === val.slice(5));
                    return c ? `💳 ${c.name}` : '💳 信用卡';
                }
                return val;
            };
            box.innerHTML = keys.map(k => {
                const r = mem[k];
                const keyLabel = k.startsWith('tax:') ? `🏢 統編 ${k.slice(4)}` : `🔑 ${k.replace(/^(raw:|kw:)/, '')}`;
                const catName = (typeof getAccountItemDisplayName === 'function' && CATEGORIES[r.catIdx]) ? getAccountItemDisplayName(r.catIdx) : `Cat${r.catIdx}`;
                return `
                    <div class="si-mem-card">
                        <div style="font-family:monospace;font-weight:700;color:#4a5e52;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(keyLabel)}">${escapeHtml(keyLabel)}</div>
                        <input type="text" class="si-input" value="${escapeHtml(r.displayName || '')}" placeholder="自訂顯示項目名稱" onchange="SmartImportCenter.renameMemoryItem('${escapeHtml(k)}', this.value)">
                        <div>${escapeHtml(catName)}</div>
                        <div><span class="si-badge si-badge-csv">${escapeHtml(r.category || '')}</span></div>
                        <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(getPayName(r.paymentVal))}</div>
                        <button type="button" class="si-btn si-btn-danger" style="padding:4px 8px;justify-content:center;" onclick="SmartImportCenter.deleteMemoryItem('${escapeHtml(k)}')"><i class="fa-solid fa-trash-can"></i></button>
                    </div>`;
            }).join('');
        },

        renameMemoryItem(key, newName) {
            const mem = this.loadMemory();
            if (!mem[key]) return;
            mem[key].displayName = String(newName || '').trim().slice(0, 32);
            this.saveMemory(mem);
            showToast(`已更新記憶名稱為「${mem[key].displayName}」`, 'success');
        },

        deleteMemoryItem(key) {
            const mem = this.loadMemory();
            delete mem[key];
            this.saveMemory(mem);
            this.renderMemoryList();
        },

        clearAllMemory() {
            if (!confirm('確定要清空所有已記憶的商家改名與分類規則嗎？')) return;
            this.saveMemory({});
            this.renderMemoryList();
            showToast('已清空商家記憶庫', 'info');
        },

        renderTemplateList() {
            const box = document.getElementById('siTemplateListContainer');
            if (!box) return;
            const tpls = this.loadCsvTemplates();
            const keys = Object.keys(tpls);
            if (keys.length === 0) {
                box.innerHTML = '<div style="padding:14px;text-align:center;color:#7c8c82;font-size:12px;">目前尚未儲存任何銀行欄位範本。在第二軌拖入銀行明細並按「記住此銀行範本」後就會顯示在這裡。</div>';
                return;
            }
            box.innerHTML = keys.map(sig => {
                const t = tpls[sig];
                return `
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:#faf8f4;border:1px solid #e2dcd0;border-radius:8px;padding:8px 12px;font-size:12px;">
                        <div>
                            <div style="font-weight:800;color:#222e27;">🏦 ${escapeHtml(t.name)} <span class="si-badge si-badge-qr">${t.amtMode === 'dual' ? '支出/存入雙欄' : '單一金額欄'}</span></div>
                            <div style="font-size:11px;color:#627469;margin-top:2px;">表頭特徵：${escapeHtml(sig.slice(0, 80))}${sig.length > 80 ? '...' : ''}</div>
                        </div>
                        <button type="button" class="si-btn si-btn-danger" style="padding:4px 8px;" onclick="SmartImportCenter.deleteTemplateItem('${escapeHtml(sig)}')"><i class="fa-solid fa-trash-can"></i></button>
                    </div>`;
            }).join('');
        },

        deleteTemplateItem(sig) {
            const tpls = this.loadCsvTemplates();
            delete tpls[sig];
            this.saveCsvTemplates(tpls);
            this.renderTemplateList();
        }
    };