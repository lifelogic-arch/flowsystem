// ==================== 首頁集保 TDCC 持股 PR 迷你徽章引擎 (共讀 etf_holdings_db.json) ====================
(function () {
    if (window.FlowHubTdccPr) return;
    const LS_KEY = 'FLOWSYSTEM_HUB_TDCC_COMPACT_V1';
    const MAX_SHARES_15 = [999, 5000, 10000, 15000, 20000, 30000, 40000, 50000, 100000, 200000, 400000, 600000, 800000, 1000000, Infinity];
    const SHORT_15 = ['0~1張', '1~5張', '5~10張', '10~15張', '15~20張', '20~30張', '30~40張', '40~50張', '50~100張', '100~200張', '200~400張', '400~600張', '600~800張', '800~1000張', '1000張+'];
    let tdccMap = null;
    let tdccDate = '';
    let loading = false;
    let loadedRemote = false;

    try {
        const cached = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
        if (cached && cached.tdcc && typeof cached.tdcc === 'object') {
            tdccMap = cached.tdcc;
            tdccDate = cached.tdccDate || '';
        }
    } catch (_) {}

    function computePr(code, shares) {
        const c = String(code || '').trim().toUpperCase();
        const sh = Number(shares) || 0;
        if (!c || sh <= 0 || !tdccMap || !tdccMap[c]) return null;
        const row = tdccMap[c];
        const has15 = Array.isArray(row.levels) && row.levels.length === 15;
        let ppls = null;
        let maxArr = MAX_SHARES_15;
        let shortArr = SHORT_15;
        if (has15) {
            ppls = row.levels.map(x => Number(x && x[0]) || 0);
        } else {
            ppls = [Number(row.b0Ppl)||0, Number(row.b1Ppl)||0, Number(row.b2Ppl)||0, Number(row.b3Ppl)||0, Number(row.b4Ppl)||0, Number(row.b5Ppl)||0];
            maxArr = [999, 5000, 50000, 400000, 1000000, Infinity];
            shortArr = ['0~1張', '1~5張', '5~50張', '50~400張', '400~1000張', '1000張+'];
        }
        const sum = ppls.reduce((a, b) => a + b, 0);
        const total = (Number(row.totalPpl) || 0) > 0 ? Number(row.totalPpl) : sum;
        if (total <= 0) return null;
        let idx = maxArr.findIndex(mx => sh <= mx);
        if (idx === -1) idx = maxArr.length - 1;
        let cum = 0;
        for (let i = 0; i <= idx; i++) cum += ppls[i];
        const pr = Math.min(100, (cum / total) * 100);
        return { pr, tierShort: shortArr[idx], tierNum: idx + 1, totalPpl: total, tdccDate };
    }

    function ensureLoaded(onReady) {
        if (loadedRemote || loading) return;
        loading = true;
        fetch(`./etf_holdings_db.json?_t=${Math.floor(Date.now() / 300000)}`)
            .then(r => r.ok ? r.json() : null)
            .then(db => {
                loadedRemote = true;
                loading = false;
                const ins = db && db.insights;
                if (ins && ins.tdcc && typeof ins.tdcc === 'object') {
                    tdccMap = ins.tdcc;
                    tdccDate = ins.tdccDate || ins.updatedAt || '';
                    try {
                        // 僅精簡快取 tdcc，避免塞爆 localStorage
                        localStorage.setItem(LS_KEY, JSON.stringify({ tdccDate, tdcc: tdccMap }));
                    } catch (_) {}
                    if (typeof onReady === 'function') onReady();
                }
            })
            .catch(() => { loading = false; });
    }

    window.FlowHubTdccPr = { computePr, ensureLoaded };
})();

// ==================== 台股國定假日與交易日曆 (TWSE 2026–2027 官方休市表 + 2028+ 固定假日保底) ====================
(function () {
    if (window.FlowTwseCalendar) return;
    const HOLIDAYS = new Set([
        // 2026 台股休市日（含春節前僅交割無交易日）
        '2026-01-01',
        '2026-02-12', '2026-02-13',
        '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20',
        '2026-02-27',
        '2026-04-03', '2026-04-06',
        '2026-05-01',
        '2026-06-19',
        '2026-09-25', '2026-09-28',
        '2026-10-09', '2026-10-26',
        '2026-12-25',
        // 2027 台股休市日（依臺灣證券交易所 2027 開休市日期表）
        '2027-01-01',
        '2027-02-02', '2027-02-03',
        '2027-02-04', '2027-02-05', '2027-02-08', '2027-02-09', '2027-02-10',
        '2027-03-01',
        '2027-04-05', '2027-04-06',
        '2027-04-30',
        '2027-06-09',
        '2027-09-15', '2027-09-28',
        '2027-10-11', '2027-10-25',
        '2027-12-24', '2027-12-31'
    ]);
    const FIXED_MD_FALLBACK = new Set([
        '01-01', '02-28', '04-04', '04-05', '05-01', '09-28', '10-10', '10-25', '12-25'
    ]);
    const fmtYmd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    const isTwseClosed = (dt) => {
        if (!dt || isNaN(dt.getTime())) return false;
        const dw = dt.getDay();
        if (dw === 0 || dw === 6) return true;
        const ymd = fmtYmd(dt);
        if (HOLIDAYS.has(ymd)) return true;
        if (dt.getFullYear() >= 2028 && FIXED_MD_FALLBACK.has(ymd.slice(5))) return true;
        return false;
    };
    const adjustToPrevTradingDay = (dt) => {
        if (!dt || isNaN(dt.getTime())) return null;
        const d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
        let guard = 0;
        while (isTwseClosed(d) && guard < 25) {
            d.setDate(d.getDate() - 1);
            guard++;
        }
        return d;
    };
    const adjustToNextTradingDay = (dt) => {
        if (!dt || isNaN(dt.getTime())) return null;
        const d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
        let guard = 0;
        while (isTwseClosed(d) && guard < 25) {
            d.setDate(d.getDate() + 1);
            guard++;
        }
        return d;
    };
    const getPrevTradingDay = (exDt) => {
        if (!exDt || isNaN(exDt.getTime())) return null;
        const d = new Date(exDt.getFullYear(), exDt.getMonth(), exDt.getDate() - 1);
        return adjustToPrevTradingDay(d);
    };
    const countTradingDaysBetween = (startDt, endDt) => {
        if (!startDt || !endDt) return 0;
        let cnt = 0;
        const cur = new Date(startDt.getFullYear(), startDt.getMonth(), startDt.getDate() + 1);
        const end = new Date(endDt.getFullYear(), endDt.getMonth(), endDt.getDate());
        let guard = 0;
        while (cur <= end && guard < 120) {
            if (!isTwseClosed(cur)) cnt++;
            cur.setDate(cur.getDate() + 1);
            guard++;
        }
        return cnt;
    };
    window.FlowTwseCalendar = {
        HOLIDAYS,
        isTwseClosed,
        adjustToPrevTradingDay,
        adjustToNextTradingDay,
        getPrevTradingDay,
        countTradingDaysBetween
    };
})();

/* index-core.js — FlowSystem 主控台核心引擎（抽離自 index.html 以加速 V8 編譯快取與維護） */
function safeLocalGet(key) {
            try { return localStorage.getItem(key); } catch (e) { return null; }
        }
        function safeLocalSet(key, val) {
            try { localStorage.setItem(key, val); } catch (e) {}
        }
        function safeLocalRemove(key) {
            try { localStorage.removeItem(key); } catch (e) {}
        }

        function raceTimeout(promise, ms = 1500, fallbackValue = null) {
            let timerId = null;
            const timeoutPromise = new Promise((resolve) => {
                timerId = setTimeout(() => resolve(fallbackValue), ms);
            });
            return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
                if (timerId) clearTimeout(timerId);
            });
        }

        function showNotice(message, title = "系統提示", type = "info") {
            return new Promise((resolve) => {
                const modal = document.getElementById('systemMessageModal');
                const iconWrap = document.getElementById('sysMsgIconWrap');
                const titleEl = document.getElementById('sysMsgTitle');
                const bodyEl = document.getElementById('sysMsgBody');
                const promptWrap = document.getElementById('sysMsgPromptWrap');
                const cancelBtn = document.getElementById('sysMsgCancelBtn');
                const okBtn = document.getElementById('sysMsgOkBtn');

                titleEl.innerText = title;
                bodyEl.innerText = message;
                promptWrap.style.display = 'none';
                cancelBtn.style.display = 'none';
                okBtn.innerText = '確定';

                if (type === 'error') {
                    iconWrap.style.background = '#fde8e8';
                    iconWrap.style.color = '#a33535';
                    iconWrap.innerHTML = '<i class="fa-solid fa-circle-exclamation"></i>';
                } else if (type === 'success') {
                    iconWrap.style.background = '#deeee3';
                    iconWrap.style.color = '#21613e';
                    iconWrap.innerHTML = '<i class="fa-solid fa-circle-check"></i>';
                } else {
                    iconWrap.style.background = '#eef3ef';
                    iconWrap.style.color = 'var(--sage-dark)';
                    iconWrap.innerHTML = '<i class="fa-solid fa-circle-info"></i>';
                }

                const cleanup = () => {
                    modal.classList.remove('show');
                    okBtn.onclick = null;
                };

                okBtn.onclick = () => { cleanup(); resolve(true); };
                modal.classList.add('show');
                setTimeout(() => okBtn.focus(), 50);
            });
        }

        function showConfirm(message, title = "請確認操作", okText = "確定", cancelText = "取消") {
            return new Promise((resolve) => {
                const modal = document.getElementById('systemMessageModal');
                const iconWrap = document.getElementById('sysMsgIconWrap');
                const titleEl = document.getElementById('sysMsgTitle');
                const bodyEl = document.getElementById('sysMsgBody');
                const promptWrap = document.getElementById('sysMsgPromptWrap');
                const cancelBtn = document.getElementById('sysMsgCancelBtn');
                const okBtn = document.getElementById('sysMsgOkBtn');

                iconWrap.style.background = '#fdf5ea';
                iconWrap.style.color = 'var(--coffee-accent)';
                iconWrap.innerHTML = '<i class="fa-solid fa-circle-question"></i>';

                titleEl.innerText = title;
                bodyEl.innerText = message;
                promptWrap.style.display = 'none';
                cancelBtn.style.display = 'inline-flex';
                okBtn.innerText = okText;
                cancelBtn.innerText = cancelText;

                const cleanup = () => {
                    modal.classList.remove('show');
                    okBtn.onclick = null;
                    cancelBtn.onclick = null;
                };

                okBtn.onclick = () => { cleanup(); resolve(true); };
                cancelBtn.onclick = () => { cleanup(); resolve(false); };
                modal.classList.add('show');
                setTimeout(() => okBtn.focus(), 50);
            });
        }

        function showPrompt(message, defaultVal = "", isPassword = false, title = "請輸入資訊") {
            return new Promise((resolve) => {
                const modal = document.getElementById('systemMessageModal');
                const iconWrap = document.getElementById('sysMsgIconWrap');
                const titleEl = document.getElementById('sysMsgTitle');
                const bodyEl = document.getElementById('sysMsgBody');
                const promptWrap = document.getElementById('sysMsgPromptWrap');
                const promptInput = document.getElementById('sysMsgPromptInput');
                const cancelBtn = document.getElementById('sysMsgCancelBtn');
                const okBtn = document.getElementById('sysMsgOkBtn');

                iconWrap.style.background = '#eef3ef';
                iconWrap.style.color = 'var(--sage-dark)';
                iconWrap.innerHTML = '<i class="fa-solid fa-pen-to-square"></i>';

                titleEl.innerText = title;
                bodyEl.innerText = message;
                promptWrap.style.display = 'block';
                promptInput.type = isPassword ? 'password' : 'text';
                promptInput.value = defaultVal || '';
                cancelBtn.style.display = 'inline-flex';
                okBtn.innerText = '確認';
                cancelBtn.innerText = '取消';

                const cleanup = () => {
                    modal.classList.remove('show');
                    okBtn.onclick = null;
                    cancelBtn.onclick = null;
                    promptInput.onkeydown = null;
                };

                okBtn.onclick = () => { const val = promptInput.value; cleanup(); resolve(val); };
                cancelBtn.onclick = () => { cleanup(); resolve(null); };
                promptInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); okBtn.click(); } };
                modal.classList.add('show');
                setTimeout(() => promptInput.focus(), 80);
            });
        }

        /* =============================================================
           單一資料驅動模組清單（同時驅動精簡列選單與 15 張卡片網格）
           ============================================================= */
        const MODULES_CATALOG = [
            {
                id: 'sys01', code: 'SYS_01', winName: 'WIN_SYS_01', category: 'retire',
                href: '1.lifestyle_生活型態軌跡評估表.html',
                shortTitle: 'SYS_01 生活型態×財務邏輯 指引地圖',
                title: '生活型態x財務邏輯 指引地圖',
                tag: 'v5.0 六合一', tagClass: 'tag-navy', accent: '#2c4456',
                desc: '整合「指引思維躍遷 × 轉變因應流程 × 目錄地圖 × 目標設定地圖 × 年度財務地圖 × 生活型態轉換軌跡評估」。結合多目標決策分析、全展延現金流桑基圖、預備金滾存扣減與完整 PDF 報告輸出。'
            },
            {
                id: 'sys02', code: 'SYS_02', winName: 'WIN_SYS_02', category: 'retire',
                href: '2.勞保老年給付試算表.html',
                shortTitle: 'SYS_02 勞保老年給付通用試算系統',
                title: '勞保老年給付通用試算系統',
                tag: 'v2.0 雙軌版', tagClass: 'tag-blue', accent: '#1e527a',
                desc: '提供「一次請領 vs 老年年金月領」優劣分析、展延與減給比例計算、投資殖利率再投入本息試算與 30 年黃金交叉兩平分析。'
            },
            {
                id: 'sys03', code: 'SYS_03', winName: 'WIN_SYS_03', category: 'retire',
                href: '3.勞工退休金個人專戶金額試算與紀錄表.html',
                shortTitle: 'SYS_03 勞工退休金個人專戶試算系統',
                title: '勞工退休金個人專戶試算系統',
                tag: 'v2.0 複利版', tagClass: 'tag-amber', accent: '#8e4d1b',
                desc: '支援雇主提繳與自願提繳累計、歷年公告收益計算、預估收益誤差調整與長達 41 年複利滾存試算。'
            },
            {
                id: 'sys04', code: 'SYS_04', winName: 'WIN_SYS_04', category: 'cashflow',
                href: '4.個人現金流流水帳系統.html',
                shortTitle: 'SYS_04 個人現金流流水帳系統',
                title: '個人現金流流水帳系統',
                tag: 'v1.20 長遠版', tagClass: 'tag-green', accent: '#1e5737',
                desc: '提供長達 99 年全景收支流水帳與淨資產即時試算，支援多類別記帳、每月固定預備金連動與 6 大財務風控指標監控。'
            },
            {
                id: 'sys05', code: 'SYS_05', winName: 'WIN_SYS_05', category: 'cashflow',
                href: '5.綜合所得稅預估與試算系統.html',
                shortTitle: 'SYS_05 綜合所得稅預估與試算系統',
                title: '綜合所得稅預估與試算系統',
                tag: 'v1.7 通膨版', tagClass: 'tag-purple', accent: '#523177',
                desc: '包含獨立稅率級距隔離維護、完整特扣額試算、長線通膨推估、股利 28% 分開計稅比對，以及夫妻申報 5 軌最佳化比較引擎。'
            },
            {
                id: 'sys06', code: 'SYS_06', winName: 'WIN_SYS_06', category: 'cashflow',
                href: '6.現金流量收支平衡表.html',
                shortTitle: 'SYS_06 現金流量收支平衡與質押套利',
                title: '現金流收支平衡與質押套利系統',
                tag: 'v2.0 三核心', tagClass: 'tag-teal', accent: '#155c59',
                desc: '三核心整合：25 階息收收支平衡表（二代健保扣繳與兩平點）、複利推估與資產配置規劃，以及等額本息還款連動股票套利質押 3 層維持率動態模擬。'
            },
            {
                id: 'sys07', code: 'SYS_07', winName: 'WIN_SYS_07', category: 'invest',
                href: '7.ETF 投資組合與單筆明細追蹤系統.html',
                shortTitle: 'SYS_07 ETF 投資組合與單筆明細追蹤',
                title: 'ETF 投資組合與單筆明細追蹤系統',
                tag: 'v5.0 旗艦版', tagClass: 'tag-sky', accent: '#16567d',
                desc: '五合一整合：投資組合 XIRR 與單筆明細、配息規模階梯、歷年規模分析、ETF 戰力排行榜，以及進階風險實驗室（相關係數矩陣、歷史崩盤壓力測試與觀察名單換股模擬）。'
            },
            {
                id: 'sys08', code: 'SYS_08', winName: 'WIN_SYS_08', category: 'invest',
                href: '8.ETF 未來配息與收益試算系統.html',
                shortTitle: 'SYS_08 ETF 未來配息與收益試算系統',
                title: 'ETF 未來配息與收益試算系統',
                tag: 'v1.6 配息版', tagClass: 'tag-indigo', accent: '#31377e',
                desc: '依 8/31 淨值組成推估各標的季度配息，自動判斷二代健保補充保費扣繳門檻，並提供多標的 1～12 月除息與發放月份現金流總覽。'
            },
            {
                id: 'sys09', code: 'SYS_09', winName: 'WIN_SYS_09', category: 'invest',
                href: '9.股票質押試算與動態管理系統.html',
                shortTitle: 'SYS_09 股票質押試算與動態管理系統',
                title: '股票質押試算與動態管理系統',
                tag: 'v1.0 動態版', tagClass: 'tag-rose', accent: '#912437',
                desc: '具備全域即時維持率安全監控、多合約頁籤管理、再投資收益利差推估、定期/不定期還款記帳自動扣減，以及自訂年限 180 天換約繳息推估歷程。'
            },
            {
                id: 'sys10', code: 'SYS_10', winName: 'WIN_SYS_10', category: 'plan',
                href: '10.年度資產明細整合試算系統.html',
                shortTitle: 'SYS_10 年度資產明細整合試算系統',
                title: '年度資產明細整合試算系統',
                tag: 'v8.0 整合版', tagClass: 'tag-emerald', accent: '#14532d',
                desc: '支援多維度資產與負債獨立推演、ETF 複利與配息自動連動遞推、質押維持率即時安全監控、一鍵向下填滿與 A4 橫式兩頁 PDF 精準列印。'
            },
            {
                id: 'sys11', code: 'SYS_11', winName: 'WIN_SYS_11', category: 'plan',
                href: '11.年度財務規劃甘特圖.html',
                shortTitle: 'SYS_11 年度財務規劃甘特圖',
                title: '年度財務規劃甘特圖',
                tag: 'v1.0 排程版', tagClass: 'tag-orange', accent: '#9a3412',
                desc: '提供長達 1~99 年全生命週期甘特排程視覺化。結合 7 大關鍵指標儀表板、當前季度智能優先追蹤、千分位格式化與淡黃區間薄霧時程導航。'
            },
            {
                id: 'sys12', code: 'SYS_12', winName: 'WIN_SYS_12', category: 'plan',
                href: '12.資產配置比例調整與年化報酬試算.html',
                shortTitle: 'SYS_12 資產配置比例調整與年化報酬',
                title: '資產配置比例調整與年化報酬試算',
                tag: 'v2.0 配置版', tagClass: 'tag-sage', accent: '#264332',
                desc: '專業資產重組與多重錨定建倉模型。支援總資產不變與錨定增資雙重模式、1~99 年價差配息獨立拆解推演、自適應配置雙環圖與長程終值曲線。'
            },
            {
                id: 'sys13', code: 'SYS_13', winName: 'WIN_SYS_13', category: 'plan',
                href: '13.年度目標記錄規劃系統.html',
                shortTitle: 'SYS_13 年度目標記錄規劃系統',
                title: '年度目標記錄規劃系統',
                tag: 'v3.0 覆盤版', tagClass: 'tag-amber', accent: '#8e4d1b',
                desc: '整合多年度全景總覽、三年度並列對照視角、雙向進度滑桿控制、甘特圖當月直式外框定位、覆盤檢視時間軸歷程與分類別達成率統計看板。'
            },
            {
                id: 'sys14', code: 'SYS_14', winName: 'WIN_SYS_14', category: 'plan',
                href: '14.不動產與房貸現金流管理系統.html',
                shortTitle: 'SYS_14 房貸與信貸現金流管理系統',
                title: '房貸與信貸現金流管理系統',
                tag: 'v2.0 房貸信貸版', tagClass: 'tag-teal', accent: '#155c59',
                desc: '整合全負債合計總覽、房貸多物件淨值追蹤、本息/本金攤還與寬限期衝擊、升息壓力測試，以及信貸／車貸／保單借款多筆試算與提前還本省息追蹤。'
            },
            {
                id: 'sys15', code: 'SYS_15', winName: 'WIN_SYS_15', category: 'plan',
                href: '15.保險保障缺口與保費現金流系統.html',
                shortTitle: 'SYS_15 保險保障缺口與保費現金流系統',
                title: '保險保障缺口與保費現金流系統',
                tag: 'v1.0 保單版', tagClass: 'tag-rose', accent: '#912437',
                desc: '涵蓋家庭成員保單庫與繳費狀態管理、壽險/醫療/癌症/意外/失能五大保障缺口雷達體檢、30 年保費現金流結構預估與續保提醒清單。'
            },
            {
                id: 'sys16', code: 'SYS_16', winName: 'WIN_SYS_16', category: 'plan', isReferenceOnly: true,
                href: '16.個人財務規劃系統完整使用說明書.html',
                shortTitle: 'SYS_16 個人財務規劃系統完整使用說明書',
                title: '個人財務規劃系統完整使用說明書',
                tag: 'v1.3 指南版', tagClass: 'tag-teal', accent: '#2c5e4f',
                desc: '完整收錄系統理財哲學、18 模組全景資料流、三階段上手步驟、全模組操作指南、16 項專業術語白話辭典、7 大計算公式教導、常見問題 FAQ 與版本更新紀錄。'
            },
            {
                id: 'sys17', code: 'SYS_17', winName: 'WIN_SYS_17', category: 'plan', isSimCenter: true,
                href: '17.全系統時光機模擬中心.html',
                shortTitle: 'SYS_17 全系統時光機模擬中心',
                title: '全系統時光機模擬中心',
                tag: 'v1.0 時光機', tagClass: 'tag-teal', accent: '#2c5e4f',
                desc: '跨核心資料模組 12 年以上全系統動態推演引擎：支援現金恆正護欄、市場股災波動、質押還款策略、多情境 A/B 對照、一鍵進入全系統沙盒預覽與 AES-GCM-256 備份匯出。'
            },
            {
                id: 'sys18', code: 'SYS_18', winName: 'WIN_SYS_18', category: 'cashflow',
                href: '18.99年家庭水電瓦斯追蹤與規劃系統.html',
                shortTitle: 'SYS_18 99年家庭水電瓦斯追蹤與規劃',
                title: '99年家庭水電瓦斯追蹤與規劃系統',
                tag: 'v1.0 99年版', tagClass: 'tag-amber', accent: '#c86f32',
                desc: '橫跨 2025–2124 的家庭水電瓦斯帳單追蹤、三軌官方費率試算、漏水異常偵測、節能設備 CapEx 回本、99 年通膨壓力測試、4 層彈性匯入與一鍵拋轉 SYS_04 流水帳。'
            }
        ];

        const MODULE_STORAGE_KEYS = {
            sys01_data: 'lifestyle_v4_data',
            sys01_meta: 'lifestyle_v4_meta',
            sys01_map: 'financial_map_data_v9',
            sys01_catalog: 'CATALOG_MAP_V1_0_DATA',
            sys01_catalog_ext: 'CATALOG_MAP_V1_0_EXT_DATA',
            sys01_goals: 'GOAL_SETTING_MAP_V1_0_DATA',
            sys02: 'labor_oldage_pension_calc_data_v2_0',
            sys03: 'labor_pension_calc_data_v2_0',
            sys04: 'cashflow_system_v4_2_catstats',
            sys05: 'TAX_ESTIMATE_SYSTEM_DATA_V2',
            sys06: 'cashflow_calculator_data_v2',
            sys06_compound: 'COMPOUND_CALCULATOR_FINANCIAL_SYSTEM_V4',
            sys06_amort: 'amortization_calc_data_v3',
            sys07: 'ETF_PORTFOLIO_MULTI_ACCOUNT_DATA_V2',
            sys07_ui: 'ETF_PORTFOLIO_UI_COLLAPSED_STATE_V2',
            sys07_flow_list: 'etf_eval_list_v4',
            sys07_flow_ym: 'etf_eval_ym_v4',
            sys07_flow_config: 'etf_eval_config_v4',
            sys07_scale_data: 'etf_records_app_v4',
            sys07_scale_ui: 'etf_scale_ui_state_v4',
            sys07_scale_splits: 'etf_scale_custom_splits_v5',
            sys07_scale_ignored_splits: 'etf_scale_ignored_splits_v1',
            sys07_rank_theme: 'etf_rank_pf_theme_v2',
            sys07_watchlist: 'etf_portfolio_watchlist_v1',
            sys08: 'ETF_DISTRIBUTION_CALCULATOR_DATA_V8',
            sys09: 'pledge_calculator_state_v8',
            sys10: 'annual_asset_data_fmt_v5',
            sys10_cfg: 'annual_asset_cfg_fmt_v5',
            sys10_collapsed: 'annual_asset_collapsed_fmt_v5',
            sys11_gantt_data: 'FINANCIAL_GANTT_DATA_V1',
            sys11_gantt_cfg: 'FINANCIAL_GANTT_CONFIG_V1',
            sys12_asset_alloc: 'ASSET_ALLOCATION_DATA_V2',
            sys12_scenarios: 'ASSET_ALLOCATION_SCENARIOS_V1',
            sys13_goals_tracker: 'annual_goals_app_db_v3',
            sys13_dark_mode: 'annual_goals_dark_mode',
            sys14_real_estate: 'REAL_ESTATE_PORTFOLIO_DATA_V1',
            sys14_ui: 'REAL_ESTATE_UI_STATE_V1',
            sys15_insurance: 'INSURANCE_PORTFOLIO_DATA_V1',
            sys15_ui: 'INSURANCE_UI_STATE_V1',
            sys17_sim_center: 'FLOWSYSTEM_SYS17_CONFIG_V1',
            sys18_utility_99yr: 'sys18_utility_99yr_v1',
            hero_gcal_cfg: 'FLOWSYSTEM_GCAL_CFG_V1',
            todo_sticky: 'FLOWSYSTEM_TODO_STICKY_V1',
            shared_gas_proxy_url: 'LIFESTYLE_SHARED_GAS_PROXY_URL_V1',
            // v3.51: 補齊全系統遺漏之設定、試算器、外掛與備份同步鍵值
            sys04_debt_sim: 'SYS04_DEBT_SIM_STATE_V1',
            sys04_div_sync_cfg: 'sys04_div_sync_cfg_v1',
            sys04_tax_sync_cfg: 'sys04_tax_sync_cfg_v1',
            sys04_networth_link_cfg: 'sys04_networth_link_cfg_v1',
            sys04_import_bank_tpl: 'SYS04_SMART_IMPORT_BANK_TPL_V1',
            sys04_import_merchant_mem: 'SYS04_SMART_IMPORT_MERCHANT_MEM_V1',
            sys06_ui_tabs: 'SYS06_UI_TABS_V1',
            sys07_ui_tabs: 'SYS07_UI_TABS_V1',
            sys07_ma_watchlist: 'FLOWSYSTEM_ETF_MA_RADAR_WATCHLIST_V1',
            sys07_ma_pref: 'FLOWSYSTEM_ETF_MA_RADAR_PREF_V1',
            sys07_ma_rules: 'FLOWSYSTEM_ETF_MA_RADAR_RULES_V1',
            sys07_ma_risk_thresh: 'FLOWSYSTEM_ETF_RISK_THRESHOLDS_V1',
            sys07_ma_port_mode: 'FLOWSYSTEM_ETF_MA_RADAR_PORT_MODE_V1',
            sys07_ma_sim_port: 'FLOWSYSTEM_ETF_MA_RADAR_SIM_PORT_V1',
            sys07_ma_sim_debt: 'FLOWSYSTEM_ETF_MA_RADAR_SIM_DEBT_V1',
            sys07_alloc_lending: 'FLOWSYSTEM_ETF_ALLOC_LENDING_V1',
            sys07_true_fill_thresh: 'FLOWSYSTEM_ETF_TRUE_FILL_THRESHOLDS_V1',
            sys07_nav_comp_manual: 'LIFESTYLE_NAV_COMP_MANUAL_V1',
            sys07_div_comp_overrides: 'etf_rank_div_comp_overrides_v1',
            sys07_div_weave_plans: 'etf_rank_div_weave_plans_v1',
            sys07_manual_val: 'etf_rank_manual_val_v1',
            sys08_radar_ui: 'SYS08_RADAR_UI_STATE_V1',
            sys16_checklist: 'SYS16_MANUAL_CHECKLIST_V1',
            index_family_handover: 'FLOWSYSTEM_FAMILY_HANDOVER_META_V1',
            index_ms_ticker_owners: 'FLOWSYSTEM_MS_TICKER_OWNERS_V1',
            index_exdiv_manual: 'LIFESTYLE_EXDIV_MANUAL_OVERRIDES_V1',
            index_fx_alerts: 'FLOWSYSTEM_FX_ALERTS_V1',
            index_edu_pins: 'FLOWSYSTEM_EDU_PINS_V1'
        };
        const DEFAULT_SHARED_GAS_PROXY_URL = 'https://script.google.com/macros/s/AKfycbx4fBnc3TloYSCo3QSz2_215d7wKolVlknp6bxcXNUXSR4fZYCZyO9NrYHJBKjteoMS/exec';
        const LEGACY_SHARED_GAS_PROXY_URLS = [
            'https://script.google.com/macros/s/AKfycbwCJiwuKPmPsE-kR2tmNPMYuIHGoj2EhB3HZ8rgnSGP-EzcIElJhUPEJQWWyIIVTFhSWA/exec',
            'https://script.google.com/macros/s/AKfycbwbSqI8BPHEmA7J53Jjo5KF1dRMPOWF9z4DAPKmQgniQ43DTlGriWsLjoW3PdH7lggLVg/exec'
        ];
        try {
            const _curSharedGas = (localStorage.getItem(MODULE_STORAGE_KEYS.shared_gas_proxy_url) || '').trim();
            if (!_curSharedGas || LEGACY_SHARED_GAS_PROXY_URLS.includes(_curSharedGas)) {
                localStorage.setItem(MODULE_STORAGE_KEYS.shared_gas_proxy_url, DEFAULT_SHARED_GAS_PROXY_URL);
            }
        } catch (e) {}

        const SYS04_ALIASES = [
            'cashflow_system_v4_2_catstats',
            'cashflow_system_v4_1_pnl4cols',
            'cashflow_system_v4_0_pnl',
            'cashflow_system_v3_8_ultimate',
            'cashflow_system_v3_6_planB',
            'cashflow_system_v1_20',
            'cashflow_system_v3_6'
        ];

        const PROFILES_META_KEY = 'LIFESTYLE_MULTI_PROFILES_META_V1';
        const PROFILE_STORE_PREFIX = 'LIFESTYLE_PROFILE_STORE_';
        const THEME_SETTINGS_KEY = 'LIFESTYLE_INDEX_THEME_SETTINGS_V1';
        const CUSTOM_STICKERS_DB_KEY = 'LIFESTYLE_INDEX_CUSTOM_STICKERS_V1';
        const CUSTOM_STICKERS_CACHE_KEY = 'LIFESTYLE_INDEX_CUSTOM_STICKERS_CACHE_V1';
        const DEDICATED_STICKER_IDB_NAME = 'LifeStyleCustomStickersDB_V1';
        const DEDICATED_STICKER_STORE_NAME = 'stickers_store';
        const MAX_CUSTOM_STICKERS = 99;
        const MULTI_WINDOW_MODE_KEY = 'LIFESTYLE_MULTI_WINDOW_MODE_V1';
        const ACTIVE_MODULE_CATEGORY_KEY = 'LIFESTYLE_ACTIVE_MODULE_CATEGORY_V1';
        const VALID_MODULE_CATEGORIES = ['all', 'pinned', 'retire', 'cashflow', 'invest', 'plan'];
        const GLOBAL_MINIMIZED_KEY = 'LIFESTYLE_GLOBAL_MINIMIZED_V1';
        const SYNC_CHANNEL_NAME = 'LIFESTYLE_SYNC_CHANNEL_V1';
        const DEFAULT_HERO_POEM = '以結構築底氣，循軌跡致自由';
        const DEFAULT_ACCENT_COLOR = '#3b5245';
        const PROFILE_ACCENT_SWATCHES = [
            { color: '#3b5245', name: '結構墨綠' },
            { color: '#c86f32', name: '琥珀焦糖橘' },
            { color: '#2c5282', name: '深海藍' },
            { color: '#8c3b4a', name: '沉穩酒紅' },
            { color: '#6b4c7a', name: '典雅紫羅蘭' },
            { color: '#2f6b55', name: '翡翠森林綠' }
        ];

        const HERO_FONT_MAP = {
            serif: "'Noto Serif TC', serif",
            sans: "'Noto Sans TC', 'Inter', -apple-system, sans-serif",
            wenkai: "'LXGW WenKai TC', 'KaiTi', 'DFKai-SB', serif",
            maru: "'Zen Maru Gothic', 'Noto Sans TC', sans-serif",
            mincho: "'Shippori Mincho', 'Noto Serif TC', serif",
            editorial: "'Playfair Display', 'Noto Serif TC', serif",
            mono: "'Space Mono', 'Noto Sans TC', monospace"
        };

        const DEFAULT_HERO_CUSTOM_STYLE = {
            enabled: false,
            titleColor: '#222e27',
            accentColor: '#8c5028',
            subLineColor: '#4e5f56',
            brightness: 100,
            textShadow: 40,
            titleFont: 'serif',
            poemFont: 'sans',
            letterSpacing: 2,
            fontEffect: 'shadow'
        };

        const HERO_QUICK_PRESETS = {
            dark_gold: {
                enabled: true, titleColor: '#fff6d6', accentColor: '#ffd166', subLineColor: '#f3f6f4',
                brightness: 110, textShadow: 65, titleFont: 'serif', poemFont: 'wenkai', letterSpacing: 3, fontEffect: 'shadow'
            },
            classic_sage: {
                enabled: true, titleColor: '#222e27', accentColor: '#8c5028', subLineColor: '#4e5f56',
                brightness: 100, textShadow: 0, titleFont: 'serif', poemFont: 'sans', letterSpacing: 2, fontEffect: 'none'
            },
            warm_amber: {
                enabled: true, titleColor: '#3b1d1a', accentColor: '#d97706', subLineColor: '#5c4332',
                brightness: 100, textShadow: 35, titleFont: 'mincho', poemFont: 'wenkai', letterSpacing: 3, fontEffect: 'gradient_gold'
            },
            aurora_neon: {
                enabled: true, titleColor: '#dbeafe', accentColor: '#5eead4', subLineColor: '#d9e8f5',
                brightness: 115, textShadow: 75, titleFont: 'sans', poemFont: 'mono', letterSpacing: 3, fontEffect: 'glow'
            },
            sakura_outline: {
                enabled: true, titleColor: '#ffffff', accentColor: '#f43f5e', subLineColor: '#fffbeb',
                brightness: 105, textShadow: 70, titleFont: 'maru', poemFont: 'wenkai', letterSpacing: 2, fontEffect: 'outline'
            }
        };

        let profilesMeta = { currentProfileId: null, adminProfileId: null, profiles: [] };
        let pendingProfileIdToUnlock = null;
        let pendingProfileIdToDelete = null;
        let pendingEncryptedFilePayload = null;
        let editProfileDraftAvatar = null;
        let editProfileDraftColor = DEFAULT_ACCENT_COLOR;
        let editProfileDraftFrame = 'classic';
        let previewHeroStyleWhenLocked = { ...DEFAULT_HERO_CUSTOM_STYLE };
        let isMandatoryBackupLocked = false;
        let mandatoryBackupLockDays = 0;
        let mandatoryBackupMutationCount = 0;
        let hasShownMandatoryLockModalForProfileId = null;
        let isBackupLoginFlow = false;
        let pendingTempModeOnBackupLogin = true;
        let lastDecryptedFilePassword = null;
        let isNavigatingToInternalModule = false;
        const PENDING_TEMP_WIPE_IDS_KEY = 'LIFESTYLE_PENDING_TEMP_WIPE_IDS_V1';

        function isTempImportedProfile(profileObj) {
            if (!profileObj) return false;
            return profileObj.isTempImported === true || (typeof profileObj.name === 'string' && profileObj.name.endsWith('_臨時匯入'));
        }

        function getRegularProfiles() {
            return (profilesMeta.profiles || []).filter(p => !isTempImportedProfile(p));
        }

        function getAdminProfileObj() {
            if (!profilesMeta.adminProfileId) return null;
            return (profilesMeta.profiles || []).find(p => p.id === profilesMeta.adminProfileId && !isTempImportedProfile(p)) || null;
        }

        function isProfileAdmin(profileObj) {
            if (!profileObj || isTempImportedProfile(profileObj)) return false;
            return !!(profilesMeta.adminProfileId && profileObj.id === profilesMeta.adminProfileId);
        }

        function isCurrentUserAdmin() {
            return isSessionVerifiedUnlocked() && isProfileAdmin(getActiveProfileObj());
        }

        function hasEstablishedDeviceOwner() {
            const regs = getRegularProfiles();
            if (!regs || regs.length === 0) return false;
            return regs.some(p => !!p.passwordHash || (p.name && !p.name.startsWith('既有帳戶')));
        }

        function updateBackupLoginButtonState() {
            const cb = document.getElementById('modalTempDeviceCheckbox');
            const hintEl = document.getElementById('modalTempModeHintBadge');
            const checked = !!(cb && cb.checked);
            if (hintEl) {
                if (checked) {
                    hintEl.textContent = hasEstablishedDeviceOwner()
                        ? '💡 已偵測到本機已有正式帳戶，自動預設開啟臨時防護（長期共用可取消勾選）'
                        : '🛡️ 目前為臨時模式：關閉視窗時將自動清除本次還原的本機資料';
                } else {
                    hintEl.textContent = hasEstablishedDeviceOwner()
                        ? '📌 取消勾選將建立正式身分並長期保留於本機（受您的密碼保護）'
                        : '✨ 全新裝置預設關閉：還原後將直接保留為本機常用身分';
                }
            }
        }

        function handleBackupLoginLabelClick(e) {
            // 雙軌快速登入不再強制鎖定按鈕，保留函式相容性
        }

        async function loginFromGoogleDriveModal() {
            if (!window.FlowGDriveSync || typeof window.FlowGDriveSync.quickRestoreLogin !== 'function') {
                await showNotice("雲端同步模組尚未就緒，請稍候或重新整理頁面後再試。", "雲端模組未就緒", "info");
                return;
            }
            const tempCb = document.getElementById('modalTempDeviceCheckbox');
            const tempMode = !!(tempCb && tempCb.checked);
            await window.FlowGDriveSync.quickRestoreLogin({ tempMode });
        }

        function startBackupLoginWithFile(blobFile, tempMode) {
            if (!blobFile) return;
            isBackupLoginFlow = true;
            pendingTempModeOnBackupLogin = !!tempMode;
            importAnyBackup({ target: { files: [blobFile], value: '' } });
        }
        window.startBackupLoginWithFile = startBackupLoginWithFile;

        function markInternalModuleNavigation() {
            isNavigatingToInternalModule = true;
            setTimeout(() => { isNavigatingToInternalModule = false; }, 2500);
        }
        const bioUserCollapsedMap = {};
        const CUSTOM_BG_IDB_PREFIX = 'LIFESTYLE_INDEX_CUSTOM_BG_V1_';

        const AVATAR_FRAME_DEFS = [
            { id: 'classic', label: '經典圓環', icon: '⭕' },
            { id: 'double_gold', label: '雙環鎏金', icon: '🏅' },
            { id: 'squircle', label: '圓角方框', icon: '🟦' },
            { id: 'hexagon', label: '六角徽章', icon: '⬡' },
            { id: 'octagon', label: '八角幾何', icon: '🛑' },
            { id: 'polaroid', label: '拍立得相框', icon: '🖼️' },
            { id: 'blueprint_crosshair', label: '藍圖準星框', icon: '📐' },
            { id: 'gradient_glow', label: '漸層柔光環', icon: '✨' },
            { id: 'rotating_halo', label: '流光旋轉環', icon: '🌀' },
            { id: 'auto_season', label: '跟隨季節節慶', icon: '🗓️' },
            { id: 'fest_cny', label: '新春燈籠雲紋', icon: '🏮' },
            { id: 'fest_sakura', label: '春日櫻花環', icon: '🌸' },
            { id: 'fest_dragon', label: '端午青竹葉', icon: '🐉' },
            { id: 'fest_midautumn', label: '中秋金月桂', icon: '🌕' },
            { id: 'fest_national', label: '雙十星芒框', icon: '🎆' },
            { id: 'fest_christmas', label: '聖誕松枝雪花', icon: '🎄' },
            { id: 'fest_shinchan', label: '小新幾何積木', icon: '🖍️' }
        ];

        function resolveEffectiveAvatarFrame(frameId) {
            const raw = frameId || 'classic';
            if (raw !== 'auto_season') return raw;
            const k = currentResolvedThemeKey || detectTaiwanSeasonOrFestival(new Date());
            if (k === 'fest_cny') return 'fest_cny';
            if (k === 'fest_dragon') return 'fest_dragon';
            if (k === 'fest_midautumn') return 'fest_midautumn';
            if (k === 'fest_national') return 'fest_national';
            if (k === 'fest_christmas') return 'fest_christmas';
            if (k === 'shinchan_pajama' || k === 'shinchan_kasukabe') return 'fest_shinchan';
            if (k === 'spring_sakura' || k === 'month_2' || k === 'month_3') return 'fest_sakura';
            if (k === 'month_5' || k === 'month_6') return 'fest_dragon';
            if (k === 'month_9' || k === 'month_10') return 'fest_midautumn';
            if (k === 'month_12' || k === 'month_1') return 'fest_christmas';
            return 'double_gold';
        }

        function getAvatarFrameSvgOverlay(frameKey, accentColor) {
            const c = accentColor || DEFAULT_ACCENT_COLOR;
            switch (frameKey) {
                case 'hexagon':
                    return `<svg class="avatar-frame-svg-overlay" viewBox="0 0 100 100" fill="none"><polygon points="50,4 93,27 93,73 50,96 7,73 7,27" stroke="${c}" stroke-width="3.5" fill="none"/><polygon points="50,9 88,30 88,70 50,91 12,70 12,30" stroke="${c}" stroke-width="1" stroke-dasharray="3 3" opacity="0.65" fill="none"/></svg>`;
                case 'octagon':
                    return `<svg class="avatar-frame-svg-overlay" viewBox="0 0 100 100" fill="none"><polygon points="31,4 69,4 96,31 96,69 69,96 31,96 4,69 4,31" stroke="${c}" stroke-width="3.5" fill="none"/></svg>`;
                case 'blueprint_crosshair':
                    return `<svg class="avatar-frame-svg-overlay" viewBox="0 0 100 100" fill="none"><path d="M16 4 H4 V16 M84 4 H96 V16 M16 96 H4 V84 M84 96 H96 V84" stroke="${c}" stroke-width="3.2" stroke-linecap="square"/><circle cx="50" cy="4" r="2.2" fill="${c}"/><circle cx="50" cy="96" r="2.2" fill="${c}"/></svg>`;
                case 'fest_cny':
                    return `<svg class="avatar-frame-svg-overlay" viewBox="0 0 100 100" fill="none"><circle cx="50" cy="50" r="45" stroke="#c82828" stroke-width="3.4"/><circle cx="50" cy="50" r="41" stroke="#eab308" stroke-width="1.6" stroke-dasharray="4 3"/><ellipse cx="14" cy="24" rx="6" ry="8" fill="#d92b2b" stroke="#facc15" stroke-width="1.5"/><line x1="14" y1="32" x2="14" y2="39" stroke="#facc15" stroke-width="1.6"/><ellipse cx="86" cy="24" rx="6" ry="8" fill="#d92b2b" stroke="#facc15" stroke-width="1.5"/><line x1="86" y1="32" x2="86" y2="39" stroke="#facc15" stroke-width="1.6"/><circle cx="50" cy="6" r="4" fill="#facc15" stroke="#b91c1c" stroke-width="1.2"/></svg>`;
                case 'fest_sakura':
                    return `<svg class="avatar-frame-svg-overlay" viewBox="0 0 100 100" fill="none"><circle cx="50" cy="50" r="45" stroke="#e89bb2" stroke-width="2.6"/><g fill="#fbcfe8" stroke="#db2777" stroke-width="1.1"><circle cx="18" cy="18" r="5"/><circle cx="24" cy="13" r="4.5"/><circle cx="82" cy="80" r="5"/><circle cx="76" cy="86" r="4.5"/><circle cx="84" cy="20" r="4"/></g><circle cx="21" cy="16" r="1.8" fill="#f59e0b"/><circle cx="79" cy="83" r="1.8" fill="#f59e0b"/></svg>`;
                case 'fest_dragon':
                    return `<svg class="avatar-frame-svg-overlay" viewBox="0 0 100 100" fill="none"><circle cx="50" cy="50" r="45" stroke="#1d6f52" stroke-width="3.2"/><path d="M10 34 Q18 14 36 10" stroke="#34d399" stroke-width="3" stroke-linecap="round"/><path d="M90 66 Q82 86 64 90" stroke="#34d399" stroke-width="3" stroke-linecap="round"/><ellipse cx="16" cy="20" rx="6" ry="3" transform="rotate(-35 16 20)" fill="#10b981"/><ellipse cx="84" cy="80" rx="6" ry="3" transform="rotate(-35 84 80)" fill="#10b981"/><circle cx="84" cy="18" r="3.5" fill="#f59e0b"/></svg>`;
                case 'fest_midautumn':
                    return `<svg class="avatar-frame-svg-overlay" viewBox="0 0 100 100" fill="none"><circle cx="50" cy="50" r="45" stroke="#b8781d" stroke-width="3"/><circle cx="82" cy="18" r="9" fill="#fde047" stroke="#ca8a04" stroke-width="1.6"/><circle cx="18" cy="82" r="3" fill="#facc15"/><circle cx="26" cy="88" r="2.2" fill="#facc15"/><path d="M12 68 Q16 84 32 88" stroke="#ca8a04" stroke-width="2" stroke-linecap="round"/></svg>`;
                case 'fest_national':
                    return `<svg class="avatar-frame-svg-overlay" viewBox="0 0 100 100" fill="none"><circle cx="50" cy="50" r="45" stroke="#2563eb" stroke-width="3" stroke-dasharray="14 4"/><circle cx="50" cy="50" r="42" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="6 12"/><polygon points="84,8 86,14 92,14 87,18 89,24 84,20 79,24 81,18 76,14 82,14" fill="#f59e0b"/><polygon points="15,76 17,80 21,80 18,83 19,87 15,84 11,87 12,83 9,80 13,80" fill="#ef4444"/></svg>`;
                case 'fest_christmas':
                    return `<svg class="avatar-frame-svg-overlay" viewBox="0 0 100 100" fill="none"><circle cx="50" cy="50" r="45" stroke="#1f6f43" stroke-width="3.6" stroke-dasharray="9 3"/><circle cx="50" cy="6" r="4.5" fill="#dc2626"/><circle cx="43" cy="8" r="3" fill="#dc2626"/><circle cx="57" cy="8" r="3" fill="#dc2626"/><circle cx="16" cy="80" r="3" fill="#e0f2fe" stroke="#38bdf8" stroke-width="1.2"/><circle cx="84" cy="78" r="3" fill="#e0f2fe" stroke="#38bdf8" stroke-width="1.2"/><polygon points="82,14 84,19 89,19 85,22 86,27 82,24 78,27 79,22 75,19 80,19" fill="#facc15"/></svg>`;
                case 'fest_shinchan':
                    return `<svg class="avatar-frame-svg-overlay" viewBox="0 0 100 100" fill="none"><circle cx="50" cy="50" r="45" stroke="#2e7d67" stroke-width="3"/><circle cx="15" cy="18" r="6" fill="#ff758f"/><polygon points="85,10 93,24 77,24" fill="#ffd166"/><rect x="76" y="75" width="12" height="12" rx="2" transform="rotate(14 82 81)" fill="#72b8e5"/><circle cx="17" cy="82" r="4.5" fill="#ffd166"/></svg>`;
                default:
                    return '';
            }
        }
        let multiWindowMode = false;
        let isGlobalMinimized = false;
        let savedExpandedWindowSize = null;
        let openedWindowOffsetStep = 0;
        let syncChannel = null;
        let isSavingSnapshot = false;
        let isRefreshingHub = false;
        let activeModuleCategory = 'all';
        let latestModuleReadyMap = {};
        let latestModuleMetaMap = {};
        let syncReturnDebounceTimer = null;

        function hexToRgba(hex, alpha = 1) {
            if (!hex || typeof hex !== 'string') return `rgba(34, 46, 39, ${alpha})`;
            let clean = hex.replace('#', '').trim();
            if (clean.length === 3) clean = clean.split('').map(ch => ch + ch).join('');
            if (clean.length !== 6) return `rgba(34, 46, 39, ${alpha})`;
            const r = parseInt(clean.slice(0, 2), 16) || 0;
            const g = parseInt(clean.slice(2, 4), 16) || 0;
            const b = parseInt(clean.slice(4, 6), 16) || 0;
            return `rgba(${r}, ${g}, ${b}, ${alpha})`;
        }

        function isLightHexColor(hex) {
            if (!hex || typeof hex !== 'string') return false;
            let clean = hex.replace('#', '').trim();
            if (clean.length === 3) clean = clean.split('').map(ch => ch + ch).join('');
            if (clean.length !== 6) return false;
            const r = parseInt(clean.slice(0, 2), 16) || 0;
            const g = parseInt(clean.slice(2, 4), 16) || 0;
            const b = parseInt(clean.slice(4, 6), 16) || 0;
            return ((0.299 * r + 0.587 * g + 0.114 * b) / 255) > 0.58;
        }

        function getActiveProfileObj() {
            return profilesMeta.profiles.find(p => p.id === profilesMeta.currentProfileId) || null;
        }

        function getCurrentHeroStyleConfig() {
            const current = getActiveProfileObj();
            if (current && current.heroCustomStyle) {
                return Object.assign({}, DEFAULT_HERO_CUSTOM_STYLE, current.heroCustomStyle);
            }
            return Object.assign({}, DEFAULT_HERO_CUSTOM_STYLE, previewHeroStyleWhenLocked);
        }

        function applyProfileAccentVars(accentColor) {
            const color = accentColor || DEFAULT_ACCENT_COLOR;
            const root = document.documentElement;
            root.style.setProperty('--profile-accent', color);
            root.style.setProperty('--profile-accent-soft', hexToRgba(color, 0.14));
            root.style.setProperty('--profile-accent-glow', hexToRgba(color, 0.28));
            root.style.setProperty('--profile-accent-border', hexToRgba(color, 0.52));
        }

        function applyHeroCustomStyle(styleObj) {
            const heroEl = document.getElementById('hero-cover');
            if (!heroEl) return;

            const cfg = Object.assign({}, DEFAULT_HERO_CUSTOM_STYLE, styleObj || {});
            heroEl.classList.remove('hero-fx-gradient-gold', 'hero-fx-gradient-aurora');

            if (!cfg.enabled) {
                heroEl.classList.remove('has-custom-hero-style');
                const props = [
                    '--hero-el-title', '--hero-el-badge-text', '--hero-el-badge-border',
                    '--hero-el-btn-text', '--hero-el-btn-border', '--hero-el-accent',
                    '--hero-el-accent-line', '--hero-el-poem', '--hero-el-desc',
                    '--hero-el-line-axis', '--hero-el-line-grid', '--hero-el-mono',
                    '--hero-el-node-sage', '--hero-el-brightness', '--hero-el-text-shadow',
                    '--hero-el-svg-filter', '--hero-title-font', '--hero-poem-font',
                    '--hero-letter-spacing', '--hero-stroke-width', '--hero-stroke-color'
                ];
                props.forEach(p => heroEl.style.removeProperty(p));
                return;
            }

            const titleColor = cfg.titleColor || DEFAULT_HERO_CUSTOM_STYLE.titleColor;
            const accentColor = cfg.accentColor || DEFAULT_HERO_CUSTOM_STYLE.accentColor;
            const subLineColor = cfg.subLineColor || DEFAULT_HERO_CUSTOM_STYLE.subLineColor;
            const brightnessPct = Math.max(50, Math.min(200, parseInt(cfg.brightness, 10) || 100));
            const strengthPct = Math.max(0, Math.min(100, isNaN(parseInt(cfg.textShadow, 10)) ? 40 : parseInt(cfg.textShadow, 10)));
            const letterSpacingPx = Math.max(0, Math.min(8, isNaN(parseInt(cfg.letterSpacing, 10)) ? 2 : parseInt(cfg.letterSpacing, 10)));
            const titleFontCss = HERO_FONT_MAP[cfg.titleFont] || HERO_FONT_MAP.serif;
            const poemFontCss = HERO_FONT_MAP[cfg.poemFont] || HERO_FONT_MAP.sans;
            const fx = cfg.fontEffect || (strengthPct > 0 ? 'shadow' : 'none');

            heroEl.classList.add('has-custom-hero-style');
            heroEl.style.setProperty('--hero-el-title', titleColor);
            heroEl.style.setProperty('--hero-el-badge-text', titleColor);
            heroEl.style.setProperty('--hero-el-badge-border', hexToRgba(titleColor, 0.42));
            heroEl.style.setProperty('--hero-el-btn-text', titleColor);
            heroEl.style.setProperty('--hero-el-btn-border', hexToRgba(titleColor, 0.48));
            heroEl.style.setProperty('--hero-el-accent', accentColor);
            heroEl.style.setProperty('--hero-el-accent-line', hexToRgba(accentColor, 0.68));
            heroEl.style.setProperty('--hero-el-poem', subLineColor);
            heroEl.style.setProperty('--hero-el-desc', subLineColor);
            heroEl.style.setProperty('--hero-el-line-axis', hexToRgba(subLineColor, 0.45));
            heroEl.style.setProperty('--hero-el-line-grid', hexToRgba(subLineColor, 0.22));
            heroEl.style.setProperty('--hero-el-mono', subLineColor);
            heroEl.style.setProperty('--hero-el-node-sage', subLineColor);
            heroEl.style.setProperty('--hero-el-brightness', (brightnessPct / 100).toFixed(2));
            heroEl.style.setProperty('--hero-title-font', titleFontCss);
            heroEl.style.setProperty('--hero-poem-font', poemFontCss);
            heroEl.style.setProperty('--hero-letter-spacing', `${letterSpacingPx}px`);
            heroEl.style.setProperty('--hero-stroke-width', '0px');
            heroEl.style.setProperty('--hero-stroke-color', 'transparent');

            const isLightText = isLightHexColor(titleColor);
            const shadowBase = isLightText ? '12, 18, 15' : '255, 255, 255';
            const k = strengthPct / 100;

            if (fx === 'gradient_gold') {
                heroEl.classList.add('hero-fx-gradient-gold');
                heroEl.style.setProperty('--hero-el-text-shadow', k > 0 ? `0 2px 12px rgba(180, 115, 32, ${(0.45 * k).toFixed(2)})` : 'none');
                heroEl.style.setProperty('--hero-el-svg-filter', 'none');
            } else if (fx === 'gradient_aurora') {
                heroEl.classList.add('hero-fx-gradient-aurora');
                heroEl.style.setProperty('--hero-el-text-shadow', k > 0 ? `0 2px 14px rgba(56, 189, 248, ${(0.48 * k).toFixed(2)})` : 'none');
                heroEl.style.setProperty('--hero-el-svg-filter', 'none');
            } else if (fx === 'glow') {
                const glowClr = hexToRgba(accentColor, Math.min(0.95, 0.35 + 0.6 * k).toFixed(2));
                const softClr = hexToRgba(titleColor, Math.min(0.85, 0.25 + 0.55 * k).toFixed(2));
                const r1 = Math.round(6 + 10 * k);
                const r2 = Math.round(14 + 22 * k);
                heroEl.style.setProperty('--hero-el-text-shadow', `0 0 ${r1}px ${softClr}, 0 0 ${r2}px ${glowClr}`);
                heroEl.style.setProperty('--hero-el-svg-filter', `drop-shadow(0 0 ${Math.round(4 + 6 * k)}px ${glowClr})`);
            } else if (fx === 'outline') {
                const strokePx = (0.8 + 1.6 * k).toFixed(1);
                const strokeColor = isLightText ? 'rgba(18, 26, 22, 0.88)' : 'rgba(255, 255, 255, 0.92)';
                heroEl.style.setProperty('--hero-stroke-width', `${strokePx}px`);
                heroEl.style.setProperty('--hero-stroke-color', strokeColor);
                heroEl.style.setProperty('--hero-el-text-shadow', `0 2px 6px rgba(${shadowBase}, ${(0.55 * k).toFixed(2)})`);
                heroEl.style.setProperty('--hero-el-svg-filter', `drop-shadow(0 1px 3px rgba(${shadowBase}, ${(0.45 * k).toFixed(2)}))`);
            } else if (fx === 'emboss') {
                const hi = `rgba(255, 255, 255, ${(0.35 + 0.5 * k).toFixed(2)})`;
                const lo = `rgba(18, 26, 22, ${(0.28 + 0.45 * k).toFixed(2)})`;
                heroEl.style.setProperty('--hero-el-text-shadow', `-1px -1px 0 ${hi}, 1px 2px 3px ${lo}`);
                heroEl.style.setProperty('--hero-el-svg-filter', 'none');
            } else if (fx === 'shadow' && strengthPct > 0) {
                const alphaStrong = Math.min(0.92, k * 0.88).toFixed(2);
                const alphaSoft = Math.min(0.68, k * 0.60).toFixed(2);
                heroEl.style.setProperty('--hero-el-text-shadow', `0 1px 4px rgba(${shadowBase}, ${alphaStrong}), 0 0 14px rgba(${shadowBase}, ${alphaSoft})`);
                heroEl.style.setProperty('--hero-el-svg-filter', `drop-shadow(0 1px 3px rgba(${shadowBase}, ${alphaSoft}))`);
            } else {
                heroEl.style.setProperty('--hero-el-text-shadow', 'none');
                heroEl.style.setProperty('--hero-el-svg-filter', 'none');
            }
        }

        function syncHeroStyleEditorUI() {
            const current = getActiveProfileObj();
            const isUnlocked = isSessionVerifiedUnlocked();
            const bannerLabel = document.getElementById('heroStyleAccountLabel');
            if (bannerLabel) {
                bannerLabel.textContent = (current && isUnlocked)
                    ? `目前綁定帳號：【${current.name}】｜設定自動寫入此個人帳號`
                    : '目前為未解鎖預覽模式｜解鎖個人帳號後即可專屬保存';
            }

            const cfg = getCurrentHeroStyleConfig();
            const enabledCb = document.getElementById('themeHeroStyleEnabled');
            const controlsWrap = document.getElementById('heroStyleControlsWrap');
            const titleInput = document.getElementById('themeHeroTitleColor');
            const titleHex = document.getElementById('themeHeroTitleColorHex');
            const accentInput = document.getElementById('themeHeroAccentColor');
            const accentHex = document.getElementById('themeHeroAccentColorHex');
            const subLineInput = document.getElementById('themeHeroSubLineColor');
            const subLineHex = document.getElementById('themeHeroSubLineColorHex');
            const titleFontSel = document.getElementById('themeHeroTitleFont');
            const poemFontSel = document.getElementById('themeHeroPoemFont');
            const spacingRange = document.getElementById('themeHeroLetterSpacing');
            const spacingText = document.getElementById('themeHeroLetterSpacingText');
            const brightRange = document.getElementById('themeHeroBrightnessRange');
            const brightText = document.getElementById('themeHeroBrightnessText');
            const shadowRange = document.getElementById('themeHeroShadowRange');
            const shadowText = document.getElementById('themeHeroShadowText');

            if (enabledCb) enabledCb.checked = !!cfg.enabled;
            if (controlsWrap) {
                controlsWrap.style.opacity = cfg.enabled ? '1' : '0.48';
                controlsWrap.style.pointerEvents = cfg.enabled ? 'auto' : 'none';
            }
            if (titleInput) titleInput.value = cfg.titleColor;
            if (titleHex) titleHex.textContent = (cfg.titleColor || '#222e27').toUpperCase();
            if (accentInput) accentInput.value = cfg.accentColor;
            if (accentHex) accentHex.textContent = (cfg.accentColor || '#8c5028').toUpperCase();
            if (subLineInput) subLineInput.value = cfg.subLineColor;
            if (subLineHex) subLineHex.textContent = (cfg.subLineColor || '#4e5f56').toUpperCase();
            if (titleFontSel) titleFontSel.value = cfg.titleFont || 'serif';
            if (poemFontSel) poemFontSel.value = cfg.poemFont || 'sans';
            if (spacingRange) spacingRange.value = cfg.letterSpacing ?? 2;
            if (spacingText) spacingText.textContent = `${cfg.letterSpacing ?? 2}px`;
            if (brightRange) brightRange.value = cfg.brightness ?? 100;
            if (brightText) brightText.textContent = `${cfg.brightness ?? 100}%`;
            if (shadowRange) shadowRange.value = cfg.textShadow ?? 40;
            if (shadowText) shadowText.textContent = `${cfg.textShadow ?? 40}%`;

            const activeFx = cfg.fontEffect || 'shadow';
            document.querySelectorAll('[data-hero-fx]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-hero-fx') === activeFx);
            });
        }

        async function commitHeroStyleConfig(nextCfg) {
            const merged = Object.assign({}, DEFAULT_HERO_CUSTOM_STYLE, nextCfg);
            const current = getActiveProfileObj();
            if (current && isSessionVerifiedUnlocked()) {
                current.heroCustomStyle = merged;
                current.updatedAt = new Date().toISOString();
                await persistProfilesMeta();
            } else {
                previewHeroStyleWhenLocked = merged;
            }
            syncHeroStyleEditorUI();
            applyHeroCustomStyle(merged);
        }

        function handleHeroStyleChange() {
            const cur = getCurrentHeroStyleConfig();
            const enabledCb = document.getElementById('themeHeroStyleEnabled');
            const titleInput = document.getElementById('themeHeroTitleColor');
            const accentInput = document.getElementById('themeHeroAccentColor');
            const subLineInput = document.getElementById('themeHeroSubLineColor');
            const titleFontSel = document.getElementById('themeHeroTitleFont');
            const poemFontSel = document.getElementById('themeHeroPoemFont');
            const spacingRange = document.getElementById('themeHeroLetterSpacing');
            const brightRange = document.getElementById('themeHeroBrightnessRange');
            const shadowRange = document.getElementById('themeHeroShadowRange');

            const nextCfg = {
                enabled: enabledCb ? !!enabledCb.checked : false,
                titleColor: titleInput ? titleInput.value : cur.titleColor,
                accentColor: accentInput ? accentInput.value : cur.accentColor,
                subLineColor: subLineInput ? subLineInput.value : cur.subLineColor,
                titleFont: titleFontSel ? titleFontSel.value : cur.titleFont,
                poemFont: poemFontSel ? poemFontSel.value : cur.poemFont,
                letterSpacing: spacingRange ? (parseInt(spacingRange.value, 10) || 0) : cur.letterSpacing,
                brightness: brightRange ? (parseInt(brightRange.value, 10) || 100) : cur.brightness,
                textShadow: shadowRange ? (parseInt(shadowRange.value, 10) || 0) : cur.textShadow,
                fontEffect: cur.fontEffect || 'shadow'
            };
            commitHeroStyleConfig(nextCfg);
        }

        function handleHeroFontEffectChange(fxName) {
            const cur = getCurrentHeroStyleConfig();
            cur.enabled = true;
            cur.fontEffect = fxName || 'none';
            if (fxName !== 'none' && (!cur.textShadow || cur.textShadow === 0)) {
                cur.textShadow = 55;
            }
            commitHeroStyleConfig(cur);
        }

        function setHeroColorField(inputId, hexColor) {
            const el = document.getElementById(inputId);
            if (!el) return;
            el.value = hexColor;
            const enabledCb = document.getElementById('themeHeroStyleEnabled');
            if (enabledCb && !enabledCb.checked) enabledCb.checked = true;
            handleHeroStyleChange();
        }

        function applyHeroQuickPreset(presetKey) {
            const preset = HERO_QUICK_PRESETS[presetKey];
            if (!preset) return;
            commitHeroStyleConfig({ ...preset });
        }

        function resetHeroStyleToDefault() {
            commitHeroStyleConfig({ ...DEFAULT_HERO_CUSTOM_STYLE });
        }

        const SVG_STICKER_DEFS = {
            shiro_disguise: `<svg viewBox="0 0 120 96" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M27 33 C15 28, 12 13, 25 10 C32 8, 35 13, 30 17 C24 21, 25 27, 32 30 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="3.2" stroke-linejoin="round"/><path d="M25 38 L15 38 L22 44 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="3" stroke-linejoin="round"/><path d="M25 34 C33 34, 43 36, 48 39 L44 59 L25 57 L6 70 C3 72, 1 68, 5 64 L22 48 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="3.2" stroke-linejoin="round"/><path d="M51 34 C37 22, 26 17, 24 23 C22 29, 34 36, 46 41 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="3.2" stroke-linejoin="round"/><path d="M97 22 C93 11, 93 3, 101 3 C109 3, 111 13, 108 25 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="3.2" stroke-linejoin="round"/><path d="M44 43 C44 26, 61 19, 82 18 C102 17, 116 27, 115 44 C114 60, 102 68, 86 67 C82 69, 77 69, 73 67 C68 69, 62 68, 57 65 C47 61, 44 53, 44 43 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="3.4" stroke-linejoin="round"/><path d="M77 67 L78 90 L69 75 L46 61" fill="#ffffff" stroke="#1f1c1b" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M107 60 L118 71 L98 67" fill="#ffffff" stroke="#1f1c1b" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M51 45 C51 33, 66 32, 68 43" stroke="#1f1c1b" stroke-width="2.7" stroke-linecap="round"/><path d="M92 37 C94 25, 110 24, 111 35" stroke="#1f1c1b" stroke-width="2.7" stroke-linecap="round"/><circle cx="60" cy="49" r="2.7" fill="#1f1c1b"/><circle cx="105" cy="42" r="2.7" fill="#1f1c1b"/><path d="M81 56 C85 54, 88 55, 90 53 C93 51, 96 53, 95 56 C94 59, 90 59, 88 58 C85 60, 81 60, 80 58 C79 57, 80 56, 81 56 Z" fill="#1f1c1b"/></svg>`,
            shiro_muscle: `<svg viewBox="0 0 120 130" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M35 16 C22 10, 12 12, 13 19 C14 25, 25 26, 36 22 Z" fill="#ffffff" stroke="#221e1f" stroke-width="2.6" stroke-linejoin="round"/><path d="M85 17 C98 11, 108 14, 107 21 C106 27, 94 27, 84 23 Z" fill="#ffffff" stroke="#221e1f" stroke-width="2.6" stroke-linejoin="round"/><path d="M81 95 C90 92, 95 82, 91 75 C87 70, 82 76, 83 84 C84 89, 80 91, 77 92 Z" fill="#ffffff" stroke="#221e1f" stroke-width="2.6" stroke-linejoin="round"/><path d="M36 47 C26 45, 22 36, 22 28 C22 23, 16 23, 14 28 C10 38, 12 52, 23 58 C28 61, 35 61, 39 60 L44 76 C45 84, 42 96, 36 108 C34 113, 39 116, 44 111 L58 99 L63 99 L76 112 C81 116, 86 113, 83 107 C78 96, 76 84, 77 75 L82 60 C87 61, 94 60, 99 56 C108 49, 110 36, 105 27 C103 22, 97 23, 97 28 C98 35, 93 44, 84 46" fill="#ffffff" stroke="#221e1f" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M33 34 C31 23, 38 15, 48 13 C54 11, 65 11, 72 13 C82 15, 89 23, 87 34 C89 43, 81 51, 70 52 C64 54, 56 54, 50 52 C39 51, 31 43, 33 34 Z" fill="#ffffff" stroke="#221e1f" stroke-width="2.8" stroke-linejoin="round"/><path d="M40 23 L51 28 M80 23 L69 28" stroke="#221e1f" stroke-width="2.4" stroke-linecap="round"/><circle cx="43" cy="31" r="2.6" fill="#221e1f"/><circle cx="77" cy="31" r="2.6" fill="#221e1f"/><path d="M54 34 C57 32, 60 33, 62 32 C64 31, 67 33, 66 35 C65 37, 62 37, 60 36 C57 38, 53 37, 53 35 C52 34, 53 34, 54 34 Z" fill="#221e1f"/><path d="M52 43 L68 41 L61 56 Z" fill="#8f2d34" stroke="#221e1f" stroke-width="2.2" stroke-linejoin="round"/><path d="M45 64 C50 69, 56 69, 59 65 M75 64 C70 69, 64 69, 61 65 M60 59 L60 66" stroke="#221e1f" stroke-width="1.9" stroke-linecap="round"/><path d="M53 74 L58 74 M62 74 L67 74 M53 81 L58 81 M62 81 L67 81 M60 72 L60 85" stroke="#221e1f" stroke-width="1.8" stroke-linecap="round"/></svg>`,
            shiro_super: `<svg viewBox="0 0 120 132" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M38 56 L11 72 L27 89 L42 84 Z" fill="#d94f26" stroke="#1f1c1b" stroke-width="2.6" stroke-linejoin="round"/><path d="M82 56 L110 73 L93 90 L78 84 Z" fill="#d94f26" stroke="#1f1c1b" stroke-width="2.6" stroke-linejoin="round"/><path d="M78 96 C88 94, 96 92, 98 96 C100 100, 91 105, 79 104 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="2.6" stroke-linejoin="round"/><path d="M42 56 L39 103 C38 112, 37 120, 43 121 C48 122, 51 114, 54 107 L66 107 C69 114, 72 122, 77 121 C83 120, 82 112, 81 103 L80 86 C89 86, 95 81, 93 73 C91 66, 84 64, 79 65 L78 56 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="2.8" stroke-linejoin="round"/><path d="M77 71 C83 71, 86 74, 85 78 C84 81, 79 81, 76 79" stroke="#1f1c1b" stroke-width="2.4" stroke-linecap="round"/><path d="M44 54 C53 58, 67 58, 76 54 L73 61 C65 63, 55 63, 47 61 Z" fill="#d94f26" stroke="#1f1c1b" stroke-width="2.2" stroke-linejoin="round"/><circle cx="60" cy="76" r="12.5" fill="#70dce3" stroke="#1f1c1b" stroke-width="2.4"/><path d="M65 70 C62 68, 55 68, 55 72 C55 76, 65 75, 65 80 C65 84, 57 84, 54 81" stroke="#1f1c1b" stroke-width="3.6" stroke-linecap="round"/><path d="M35 24 C23 19, 11 21, 12 27 C13 33, 24 33, 35 29 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="2.6" stroke-linejoin="round"/><path d="M36 22 C33 11, 33 4, 38 4 C43 4, 44 11, 42 20 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="2.6" stroke-linejoin="round"/><path d="M85 24 C97 19, 109 21, 108 27 C107 33, 96 33, 85 29 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="2.6" stroke-linejoin="round"/><path d="M27 36 C25 22, 41 13, 60 13 C79 13, 95 22, 93 36 C95 49, 81 58, 60 58 C39 58, 25 49, 27 36 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="2.9" stroke-linejoin="round"/><path d="M34 34 C34 23, 48 22, 50 32" stroke="#1f1c1b" stroke-width="2.3" stroke-linecap="round"/><path d="M70 32 C72 22, 86 23, 86 34" stroke="#1f1c1b" stroke-width="2.3" stroke-linecap="round"/><circle cx="39" cy="38" r="2.4" fill="#1f1c1b"/><circle cx="81" cy="38" r="2.4" fill="#1f1c1b"/><path d="M51 45 C55 43, 58 44, 60 43 C62 42, 66 43, 68 45 C70 47, 67 49, 64 48 C61 47, 59 47, 56 48 C53 49, 50 47, 51 45 Z" fill="#1f1c1b"/></svg>`,
            shiro_collar: `<svg viewBox="0 0 120 112" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M75 94 C87 96, 101 92, 102 82 C103 74, 94 74, 92 81 C90 86, 82 87, 75 86 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="2.8" stroke-linejoin="round"/><path d="M40 67 C34 76, 31 88, 33 96 C34 100, 41 101, 44 97 L47 97 C49 101, 56 101, 58 97 L73 97 C79 97, 82 91, 79 84 L71 67 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="2.8" stroke-linejoin="round"/><path d="M59 89 C54 85, 50 88, 53 93 C56 97, 64 98, 70 96" stroke="#1f1c1b" stroke-width="2.4" stroke-linecap="round"/><path d="M44 87 L44 96 M52 88 L52 96" stroke="#1f1c1b" stroke-width="2.2" stroke-linecap="round"/><path d="M42 63 C49 67, 61 68, 68 65 L66 72 C58 75, 48 74, 41 70 Z" fill="#2b75b8" stroke="#1f1c1b" stroke-width="2.4" stroke-linejoin="round"/><path d="M35 28 C26 17, 13 13, 11 21 C9 29, 21 34, 31 35 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="2.8" stroke-linejoin="round"/><path d="M84 42 C95 36, 107 40, 106 48 C105 55, 93 54, 83 49 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="2.8" stroke-linejoin="round"/><path d="M25 38 C29 22, 47 18, 66 23 C85 28, 95 42, 90 57 C86 71, 69 75, 50 70 C31 65, 21 53, 25 38 Z" fill="#ffffff" stroke="#1f1c1b" stroke-width="3" stroke-linejoin="round"/><path d="M32 37 C36 27, 50 29, 49 40" stroke="#1f1c1b" stroke-width="2.4" stroke-linecap="round"/><path d="M68 45 C73 36, 86 40, 84 51" stroke="#1f1c1b" stroke-width="2.4" stroke-linecap="round"/><circle cx="37" cy="43" r="2.5" fill="#1f1c1b"/><circle cx="77" cy="52" r="2.5" fill="#1f1c1b"/><path d="M47 52 C51 51, 54 53, 56 53 C59 52, 62 54, 63 56 C64 59, 60 60, 57 58 C54 57, 52 57, 49 57 C46 57, 45 53, 47 52 Z" fill="#1f1c1b"/></svg>`,
            chocobi: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg"><polygon points="32,4 56,18 56,46 32,60 8,46 8,18" fill="#52b788" stroke="#2d6a4f" stroke-width="3"/><polygon points="32,12 37,25 51,25 40,33 44,46 32,38 20,46 24,33 13,25 27,25" fill="#ff758f" stroke="#c9184a" stroke-width="2"/></svg>`,
            pajama_shapes: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="20" cy="22" r="11" fill="#ff758f"/><polygon points="46,12 58,34 34,34" fill="#ffd166"/><rect x="22" y="38" width="20" height="20" rx="3" transform="rotate(12 32 48)" fill="#83c5be"/></svg>`,
            shin_brows: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8 38 C10 24, 24 22, 28 34 C29 37, 24 39, 22 35 C20 30, 14 31, 13 38 C12 41, 7 41, 8 38 Z" fill="#222222"/><path d="M36 34 C40 22, 54 24, 56 38 C57 41, 52 41, 51 38 C50 31, 44 30, 42 35 C40 39, 35 37, 36 34 Z" fill="#222222"/></svg>`,
            shiro_bone: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M16 24 C11 24, 8 28, 10 32 C8 36, 11 40, 16 40 C19 40, 21 38, 22 36 L42 36 C43 38, 45 40, 48 40 C53 40, 56 36, 54 32 C56 28, 53 24, 48 24 C45 24, 43 26, 42 28 L22 28 C21 26, 19 24, 16 24 Z" fill="#ffffff" stroke="#5e7568" stroke-width="3"/></svg>`,
            crayon: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg"><g transform="rotate(-35 32 32)"><rect x="24" y="16" width="16" height="36" rx="2" fill="#e63946" stroke="#9b2226" stroke-width="2.5"/><polygon points="24,16 32,4 40,16" fill="#ff758f" stroke="#9b2226" stroke-width="2.5"/><rect x="24" y="24" width="16" height="6" fill="#ffd166"/><rect x="24" y="40" width="16" height="6" fill="#ffd166"/></g></svg>`,
            action_mask: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="32" cy="32" r="26" fill="#3a86ff" stroke="#1d3557" stroke-width="3"/><polygon points="34,12 20,34 31,34 27,52 44,29 33,29" fill="#ffd166" stroke="#d97706" stroke-width="2"/></svg>`
        };

        const SEASON_FESTIVAL_THEMES = {
            classic_blueprint: {
                icon: '📐', label: '經典建築藍圖', bgBlueprint: '#dfe5e1', bgCards: '#e6e1d8', cardSurface: '#faf8f5',
                gridLine: 'rgba(70, 95, 80, 0.08)', axisLine: 'rgba(70, 95, 80, 0.22)', sageDark: '#3b5245', sageMuted: '#5e7568',
                coffeeAccent: '#8c5028', coffeeLine: 'rgba(135, 75, 35, 0.42)', amberAccent: '#c86f32',
                textTitle: '#222e27', textBody: '#4e5f56', textMono: '#6b7f73', borderSoft: '#d3ccc0',
                overlayRgba: 'rgba(223, 229, 225, ', particles: ['📐', '✨', '🧭', '🌿']
            },
            shinchan_pajama: {
                icon: '🖍️', label: '蠟筆小新 · 幾何睡衣風', bodyClass: 'theme-shinchan-pajama', bgBlueprint: '#dff0e8', bgCards: '#e3ece6', cardSurface: '#fcfdfb',
                gridLine: 'rgba(46, 125, 103, 0.08)', axisLine: 'rgba(46, 125, 103, 0.24)', sageDark: '#2e7d67', sageMuted: '#52786c',
                coffeeAccent: '#d95b7a', coffeeLine: 'rgba(217, 91, 122, 0.44)', amberAccent: '#e08b2e',
                textTitle: '#1e352e', textBody: '#415c54', textMono: '#618076', borderSoft: '#c4d9cf',
                overlayRgba: 'rgba(223, 240, 232, ', particles: ['[svg:shiro_disguise]']
            },
            shinchan_kasukabe: {
                icon: '🌻', label: '蠟筆小新 · 春日部暖陽風', bodyClass: 'theme-shinchan-kasukabe', bgBlueprint: '#f5eed8', bgCards: '#ede6d3', cardSurface: '#fffdf8',
                gridLine: 'rgba(58, 124, 178, 0.08)', axisLine: 'rgba(58, 124, 178, 0.22)', sageDark: '#3373a8', sageMuted: '#5e7382',
                coffeeAccent: '#d9483b', coffeeLine: 'rgba(217, 72, 59, 0.44)', amberAccent: '#e39822',
                textTitle: '#2b251c', textBody: '#52493b', textMono: '#786e5e', borderSoft: '#dbd1b8',
                overlayRgba: 'rgba(245, 238, 216, ', particles: ['[svg:shiro_disguise]']
            },
            warm_journal: {
                icon: '📔', label: '溫潤手帳米棕', bgBlueprint: '#ece4d7', bgCards: '#e3d9c8', cardSurface: '#fcfaf6',
                gridLine: 'rgba(135, 95, 60, 0.08)', axisLine: 'rgba(135, 95, 60, 0.24)', sageDark: '#594230', sageMuted: '#7a6352',
                coffeeAccent: '#a35424', coffeeLine: 'rgba(163, 84, 36, 0.42)', amberAccent: '#c86f32',
                textTitle: '#2e2118', textBody: '#544337', textMono: '#7d6b5d', borderSoft: '#cfc2ae',
                overlayRgba: 'rgba(236, 228, 215, ', particles: ['✒️', '📜', '☕', '🍂']
            },
            spring_sakura: {
                icon: '🌸', label: '春和櫻花薄霧', bgBlueprint: '#f3e5e8', bgCards: '#ebdce0', cardSurface: '#fdfafb',
                gridLine: 'rgba(168, 70, 96, 0.07)', axisLine: 'rgba(168, 70, 96, 0.22)', sageDark: '#7a3b4e', sageMuted: '#8f5c6b',
                coffeeAccent: '#b84a68', coffeeLine: 'rgba(184, 74, 104, 0.40)', amberAccent: '#c95d79',
                textTitle: '#361b23', textBody: '#5c3c46', textMono: '#8c6470', borderSoft: '#dec7ce',
                overlayRgba: 'rgba(243, 229, 232, ', particles: ['🌸', '🌷', '🦋', '✨']
            },
            morning_indigo: {
                icon: '🌊', label: '晨霧海風靛藍', bgBlueprint: '#dce5ed', bgCards: '#d4dfe8', cardSurface: '#f8fafc',
                gridLine: 'rgba(44, 77, 110, 0.08)', axisLine: 'rgba(44, 77, 110, 0.22)', sageDark: '#2c4d6e', sageMuted: '#53708c',
                coffeeAccent: '#b8642b', coffeeLine: 'rgba(44, 77, 110, 0.42)', amberAccent: '#c86f32',
                textTitle: '#1b2d40', textBody: '#3d5266', textMono: '#5e768c', borderSoft: '#c4d2de',
                overlayRgba: 'rgba(220, 229, 237, ', particles: ['🌊', '⛵', '🐚', '☁️']
            },
            deep_forest: {
                icon: '🌲', label: '靜謐深夜墨綠', isDark: true, bgBlueprint: '#19241e', bgCards: '#141d18', cardSurface: '#1f2d25',
                gridLine: 'rgba(164, 196, 177, 0.08)', axisLine: 'rgba(164, 196, 177, 0.24)', sageDark: '#7fa88e', sageMuted: '#9db5a6',
                coffeeAccent: '#e28d54', coffeeLine: 'rgba(226, 141, 84, 0.45)', amberAccent: '#e28d54',
                textTitle: '#eef5f0', textBody: '#c9d9cf', textMono: '#8ea898', borderSoft: '#34473c',
                overlayRgba: 'rgba(25, 36, 30, ', particles: ['✨', '🌲', '🌙', '🍃']
            },
            fest_cny: {
                icon: '🏮', label: '農曆春節・迎春納福', bgBlueprint: '#f5e4df', bgCards: '#ede0d4', cardSurface: '#fdf9f5',
                gridLine: 'rgba(175, 56, 48, 0.08)', axisLine: 'rgba(175, 56, 48, 0.22)', sageDark: '#8f2d28', sageMuted: '#7d524c',
                coffeeAccent: '#b87621', coffeeLine: 'rgba(184, 118, 33, 0.46)', amberAccent: '#c97c1e',
                textTitle: '#381614', textBody: '#5c3430', textMono: '#8c5c56', borderSoft: '#dfc8be',
                overlayRgba: 'rgba(245, 228, 223, ', particles: ['🏮', '🧧', '✨', '🍊', '🧨']
            },
            fest_dragon: {
                icon: '🐉', label: '農曆端午・艾草青碧', bgBlueprint: '#d6e6df', bgCards: '#dde3d8', cardSurface: '#f9fbf8',
                gridLine: 'rgba(34, 102, 76, 0.09)', axisLine: 'rgba(34, 102, 76, 0.24)', sageDark: '#22664c', sageMuted: '#4e7866',
                coffeeAccent: '#a86425', coffeeLine: 'rgba(34, 102, 76, 0.42)', amberAccent: '#c47427',
                textTitle: '#18362a', textBody: '#39574a', textMono: '#5b7d6e', borderSoft: '#c3d6cc',
                overlayRgba: 'rgba(214, 230, 223, ', particles: ['🐉', '🎋', '🍃', '🚣', '🌿']
            },
            fest_midautumn: {
                icon: '🌕', label: '農曆中秋・月桂金秋', bgBlueprint: '#eee6d3', bgCards: '#e6decb', cardSurface: '#fcfaf2',
                gridLine: 'rgba(156, 108, 36, 0.08)', axisLine: 'rgba(156, 108, 36, 0.24)', sageDark: '#6b4f26', sageMuted: '#826b49',
                coffeeAccent: '#b8781d', coffeeLine: 'rgba(184, 120, 29, 0.45)', amberAccent: '#cc8621',
                textTitle: '#332510', textBody: '#57462d', textMono: '#806d50', borderSoft: '#d6cab2',
                overlayRgba: 'rgba(238, 230, 211, ', particles: ['🌕', '🐇', '🌾', '🏮', '🥮']
            },
            fest_national: {
                icon: '🎆', label: '雙十國慶・秋陽璀璨', bgBlueprint: '#e2e6ef', bgCards: '#e6e0dc', cardSurface: '#faf9f7',
                gridLine: 'rgba(42, 68, 118, 0.08)', axisLine: 'rgba(42, 68, 118, 0.22)', sageDark: '#2a4476', sageMuted: '#56688a',
                coffeeAccent: '#b53b3b', coffeeLine: 'rgba(181, 59, 59, 0.42)', amberAccent: '#c44545',
                textTitle: '#1b2842', textBody: '#3e4c66', textMono: '#63728c', borderSoft: '#c8cfde',
                overlayRgba: 'rgba(226, 230, 239, ', particles: ['🎆', '✨', '🎊', '🎈']
            },
            fest_christmas: {
                icon: '🎄', label: '聖誕跨年・冬夜松金', bgBlueprint: '#dce5df', bgCards: '#e5dfd6', cardSurface: '#faf8f4',
                gridLine: 'rgba(42, 79, 58, 0.09)', axisLine: 'rgba(42, 79, 58, 0.24)', sageDark: '#2a4f3a', sageMuted: '#557362',
                coffeeAccent: '#a83838', coffeeLine: 'rgba(168, 56, 56, 0.42)', amberAccent: '#b88228',
                textTitle: '#1c3326', textBody: '#3f5749', textMono: '#617a6b', borderSoft: '#c6d1ca',
                overlayRgba: 'rgba(220, 229, 223, ', particles: ['🎄', '❄️', '✨', '🎁', '🔔']
            },
            month_1:  { icon: '❄️', label: '1月 · 寒梅冬藏',     bgBlueprint: '#dfe5e8', bgCards: '#e4e6e8', cardSurface: '#fafbfc', gridLine: 'rgba(65, 85, 98, 0.08)',  axisLine: 'rgba(65, 85, 98, 0.22)',  sageDark: '#3c5261', sageMuted: '#5f7482', coffeeAccent: '#8c5338', coffeeLine: 'rgba(140, 83, 56, 0.40)',  amberAccent: '#b86b43', textTitle: '#202c33', textBody: '#485863', textMono: '#697b87', borderSoft: '#cdd5da', overlayRgba: 'rgba(223, 229, 232, ', particles: ['❄️', '🌸', '🍵', '✨'] },
            month_2:  { icon: '🌸', label: '2月 · 早春山櫻',     bgBlueprint: '#f1e4e7', bgCards: '#e8dde0', cardSurface: '#fcf9fa', gridLine: 'rgba(158, 72, 95, 0.07)', axisLine: 'rgba(158, 72, 95, 0.22)', sageDark: '#703b4a', sageMuted: '#8a5b68', coffeeAccent: '#b34b67', coffeeLine: 'rgba(179, 75, 103, 0.40)', amberAccent: '#c45c78', textTitle: '#331b22', textBody: '#593b44', textMono: '#85626d', borderSoft: '#dcc7cd', overlayRgba: 'rgba(241, 228, 231, ', particles: ['🌸', '🌺', '🦋', '🌿'] },
            month_3:  { icon: '🌱', label: '3月 · 春分新芽',     bgBlueprint: '#e0eadf', bgCards: '#e5e6dc', cardSurface: '#fafbf8', gridLine: 'rgba(62, 105, 68, 0.08)', axisLine: 'rgba(62, 105, 68, 0.22)', sageDark: '#38633e', sageMuted: '#5b8060', coffeeAccent: '#99622e', coffeeLine: 'rgba(153, 98, 46, 0.40)',  amberAccent: '#bd7836', textTitle: '#1e3321', textBody: '#445c47', textMono: '#66826a', borderSoft: '#cad6c9', overlayRgba: 'rgba(224, 234, 223, ', particles: ['🌱', '🌿', '🍀', '🌼'] },
            month_4:  { icon: '🌧️', label: '4月 · 清明春雨青綠', bgBlueprint: '#dbe6e2', bgCards: '#e1e5df', cardSurface: '#f9fbfa', gridLine: 'rgba(54, 97, 86, 0.08)',  axisLine: 'rgba(54, 97, 86, 0.22)',  sageDark: '#325c51', sageMuted: '#567a71', coffeeAccent: '#8c5a32', coffeeLine: 'rgba(140, 90, 50, 0.40)',  amberAccent: '#b8733b', textTitle: '#1c302b', textBody: '#415953', textMono: '#637d76', borderSoft: '#c5d4cf', overlayRgba: 'rgba(219, 230, 226, ', particles: ['🍃', '💧', '🌿', '🌂'] },
            month_5:  { icon: '🌼', label: '5月 · 桐花初夏',     bgBlueprint: '#e6eadf', bgCards: '#e8e5da', cardSurface: '#fbfbf7', gridLine: 'rgba(82, 99, 62, 0.08)',  axisLine: 'rgba(82, 99, 62, 0.22)',  sageDark: '#4a5c38', sageMuted: '#6a7a59', coffeeAccent: '#a66529', coffeeLine: 'rgba(166, 101, 41, 0.42)', amberAccent: '#c47933', textTitle: '#26301d', textBody: '#4d5940', textMono: '#6f7d61', borderSoft: '#d1d4c5', overlayRgba: 'rgba(230, 234, 223, ', particles: ['🌼', '🤍', '🍃', '🦋'] },
            month_6:  { icon: '☀️', label: '6月 · 芒種盛夏',     bgBlueprint: '#e8e7da', bgCards: '#e8e2d3', cardSurface: '#fcfbf6', gridLine: 'rgba(112, 98, 52, 0.08)', axisLine: 'rgba(112, 98, 52, 0.22)', sageDark: '#59502d', sageMuted: '#786f4d', coffeeAccent: '#b56a24', coffeeLine: 'rgba(181, 106, 36, 0.42)', amberAccent: '#cf7c2d', textTitle: '#2e2917', textBody: '#544e36', textMono: '#787155', borderSoft: '#d6d1be', overlayRgba: 'rgba(232, 231, 218, ', particles: ['☀️', '🌾', '🍋', '🌿'] },
            month_7:  { icon: '🌊', label: '7月 · 盛夏太平洋藍', bgBlueprint: '#dae5ec', bgCards: '#dfe3e6', cardSurface: '#f8fbfc', gridLine: 'rgba(46, 86, 115, 0.08)', axisLine: 'rgba(46, 86, 115, 0.22)', sageDark: '#2c5370', sageMuted: '#52748c', coffeeAccent: '#b86828', coffeeLine: 'rgba(184, 104, 40, 0.42)', amberAccent: '#cf7730', textTitle: '#192e3d', textBody: '#3d5566', textMono: '#5e788a', borderSoft: '#c3d2dc', overlayRgba: 'rgba(218, 229, 236, ', particles: ['🌊', '⛵', '🐚', '🌴'] },
            month_8:  { icon: '🌻', label: '8月 · 仲夏暖陽金',   bgBlueprint: '#ede6d8', bgCards: '#e8dfd1', cardSurface: '#fcfaf5', gridLine: 'rgba(133, 94, 44, 0.08)', axisLine: 'rgba(133, 94, 44, 0.22)', sageDark: '#694b24', sageMuted: '#856843', coffeeAccent: '#bd6c20', coffeeLine: 'rgba(189, 108, 32, 0.44)', amberAccent: '#d47c28', textTitle: '#332411', textBody: '#57452e', textMono: '#7d694f', borderSoft: '#d6cab8', overlayRgba: 'rgba(237, 230, 216, ', particles: ['🌻', '☀️', '✨', '🌾'] },
            month_9:  { icon: '🌾', label: '9月 · 白露秋風',     bgBlueprint: '#e6e4d8', bgCards: '#e5e0d3', cardSurface: '#fbfaf5', gridLine: 'rgba(94, 92, 62, 0.08)',  axisLine: 'rgba(94, 92, 62, 0.22)',  sageDark: '#525036', sageMuted: '#737056', coffeeAccent: '#a36127', coffeeLine: 'rgba(163, 97, 39, 0.42)',  amberAccent: '#bf7330', textTitle: '#29281b', textBody: '#4f4e3b', textMono: '#73715c', borderSoft: '#d1cec0', overlayRgba: 'rgba(230, 228, 216, ', particles: ['🌾', '🍃', '☁️', '🍂'] },
            month_10: { icon: '🍁', label: '10月 · 秋分楓紅',    bgBlueprint: '#ede2dc', bgCards: '#e8ddd5', cardSurface: '#fcf9f7', gridLine: 'rgba(143, 66, 46, 0.08)', axisLine: 'rgba(143, 66, 46, 0.22)', sageDark: '#733829', sageMuted: '#8c5547', coffeeAccent: '#b85328', coffeeLine: 'rgba(184, 83, 40, 0.44)',  amberAccent: '#cf6232', textTitle: '#361a13', textBody: '#5c3c34', textMono: '#825e55', borderSoft: '#d9c6be', overlayRgba: 'rgba(237, 226, 220, ', particles: ['🍁', '🍂', '🌰', '🌾'] },
            month_11: { icon: '🍂', label: '11月 · 立冬暖焙秋韻', bgBlueprint: '#e4e2d8', bgCards: '#e6dfd3', cardSurface: '#faf8f4', gridLine: 'rgba(92, 78, 56, 0.08)',  axisLine: 'rgba(92, 78, 56, 0.22)',  sageDark: '#475242', sageMuted: '#666e5e', coffeeAccent: '#995426', coffeeLine: 'rgba(153, 84, 38, 0.44)',  amberAccent: '#c86f32', textTitle: '#242921', textBody: '#4b5245', textMono: '#6e7567', borderSoft: '#d3ccc0', overlayRgba: 'rgba(228, 226, 216, ', particles: ['🍂', '🍁', '🌰', '☕'] },
            month_12: { icon: '🕯️', label: '12月 · 冬至歲末暖茶', bgBlueprint: '#dfe3de', bgCards: '#e5dfd7', cardSurface: '#faf8f5', gridLine: 'rgba(66, 84, 72, 0.08)',  axisLine: 'rgba(66, 84, 72, 0.22)',  sageDark: '#384d40', sageMuted: '#5b7063', coffeeAccent: '#964b28', coffeeLine: 'rgba(150, 75, 40, 0.44)',  amberAccent: '#c46831', textTitle: '#202b24', textBody: '#48574e', textMono: '#6a7a70', borderSoft: '#cfc9bf', overlayRgba: 'rgba(223, 227, 222, ', particles: ['🕯️', '❄️', '🍵', '✨'] }
        };

        const DEFAULT_THEME_SETTINGS = {
            autoSeason: true,
            previewKey: 'today',
            manualPreset: 'classic_blueprint',
            customBgImage: null,
            customBgOpacity: 84,
            particleCount: 12,
            particleOpacity: 24,
            animationMode: 'fall',
            animationSpeed: 100,
            transitionMode: 'fade',
            transitionBurst: true,
            extendToCards: true,
            customParticleMode: 'auto',
            customParticlesText: '',
            customStickerScale: 100,
            /* 第二層卡片區背景、特效與個人識別設定 */
            level2BgPattern: 'aurora',
            l2ExtBgBlur: 14,
            l2ExtBgOverlay: 72,
            cardStyle: 'classic',
            cardDensity: 'comfortable',
            cardSpotlight: true,
            cardSheen: true,
            cardStaggerAnim: true,
            accentSync: true,
            personalGreeting: true,
            personalWatermark: true,
            watermarkMode: 'corner',
            customWatermarkText: '',
            showModuleStatusDot: true,
            /* 隱藏側邊功能設定 (左 / 最左上 / 上 / 最右上 / 右) */
            edgeDockEnabled: true,
            edgeDockPosition: 'right',
            edgeDockPinned: false,
            /* 封面財務節點跑馬燈底色與翻牌特效 */
            heroTickerTint: 'smoke',
            heroTickerAnim: 'type',
            heroMarketTickerEnabled: true,
            heroMarketPollSec: 30,
            heroMarketAutoNightSwitch: true,
            heroMarketAnchorSymbol: 'AUTO',
            heroMarketGlobalSymbols: ['TAIEX', 'TXF', 'NQ=F', 'ES=F', '^SOX', 'TSM', '^N225'],
            heroMarketPinnedSymbols: [],
            heroMarketAutoDayHoldings: true,
            heroMarketForceHoldingsMode: false,
            heroTickerFontSize: 'md',
            heroTickerStaySec: 6.5,
            heroTickerPrivacyMask: false,
            heroTickerAmbientMode: false,
            heroTickerWrapMode: 'auto',
            heroTickerItems: { due: true, fill: true, cash: true, pace: true, flow: true, asset: true, custom: true, topMover: true },
            heroTickerCustomQuotes: '',
            multiScreenConfig: {
                preset: 'triple_stack_r',
                leftWidget: 'finance',
                rightWidget: 'market',
                rightRegion: 'bottom',
                bgMode: 'smart',
                spanBg: false,
                syncAmbient: true,
                closeWithMain: true,
                detectedBounds: null
            },
            heroTickerPos: null,
            heroMarketPos: null,
            heroTickerMobY: null,
            heroMarketMobY: null,
        };

        let themeSettings = { ...DEFAULT_THEME_SETTINGS };

        let customStickersList = [];
        let currentResolvedThemeKey = 'classic_blueprint';

        function detectTaiwanSeasonOrFestival(dateObj = new Date()) {
            const gMonth = dateObj.getMonth() + 1;
            const gDay = dateObj.getDate();

            try {
                const fmt = new Intl.DateTimeFormat('zh-TW-u-ca-chinese', { month: 'numeric', day: 'numeric' });
                const parts = fmt.formatToParts(dateObj);
                let lMonthStr = '', lDay = 0;
                parts.forEach(p => {
                    if (p.type === 'month') lMonthStr = p.value;
                    if (p.type === 'day') lDay = parseInt(p.value, 10) || 0;
                });

                const parseChineseMonth = (mStr) => {
                    const clean = String(mStr || '').replace(/閏/g, '').trim();
                    const num = parseInt(clean.replace(/[^0-9]/g, ''), 10);
                    if (!isNaN(num) && num >= 1 && num <= 12) return num;
                    const map = { '正月': 1, '一月': 1, '二月': 2, '三月': 3, '四月': 4, '五月': 5, '六月': 6, '七月': 7, '八月': 8, '九月': 9, '十月': 10, '十一月': 11, '冬月': 11, '十二月': 12, '臘月': 12 };
                    return map[clean] || 0;
                };

                const isLeap = lMonthStr.includes('閏');
                const lMonth = parseChineseMonth(lMonthStr);

                if (!isLeap) {
                    if ((lMonth === 12 && lDay >= 25) || (lMonth === 1 && lDay <= 15)) return 'fest_cny';
                    if (lMonth === 5 && lDay >= 1 && lDay <= 7) return 'fest_dragon';
                    if (lMonth === 8 && lDay >= 10 && lDay <= 18) return 'fest_midautumn';
                }
            } catch (e) {}

            if (gMonth === 10 && gDay >= 7 && gDay <= 12) return 'fest_national';
            if ((gMonth === 12 && gDay >= 20) || (gMonth === 1 && gDay <= 3)) return 'fest_christmas';
            return `month_${gMonth}`;
        }

        function findStickerById(id) {
            if (!id) return null;
            return customStickersList.find(s => s.id === id) || null;
        }

        function parseParticlesInput(rawText) {
            if (!rawText || typeof rawText !== 'string') return [];
            const tokens = [];
            const tagRegex = /\[(svg:[a-z0-9_]+|img:sticker_[a-z0-9_]+|img:custom_sticker)\]/gi;
            let lastIdx = 0, match;

            const pushEmojiChunk = (chunk) => {
                const cleaned = chunk.replace(/[\s,，、;；]+/g, '');
                if (!cleaned) return;
                if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
                    const segmenter = new Intl.Segmenter('zh-TW', { granularity: 'grapheme' });
                    Array.from(segmenter.segment(cleaned), s => s.segment).filter(Boolean).forEach(seg => tokens.push(seg));
                } else {
                    Array.from(cleaned).filter(ch => ch.trim() && ch !== '\uFE0F' && ch !== '\u200D').forEach(ch => tokens.push(ch));
                }
            };

            while ((match = tagRegex.exec(rawText)) !== null) {
                if (match.index > lastIdx) pushEmojiChunk(rawText.slice(lastIdx, match.index));
                const tagInner = match[1].toLowerCase();
                if (tagInner === 'img:custom_sticker') {
                    if (customStickersList.length > 0) tokens.push(`[img:sticker_${customStickersList[0].id}]`);
                } else if (tagInner.startsWith('img:sticker_')) {
                    const stkId = match[1].slice(12);
                    const found = findStickerById(stkId) || findStickerById(stkId.toLowerCase());
                    if (found) tokens.push(`[img:sticker_${found.id}]`);
                } else if (tagInner.startsWith('svg:')) {
                    const svgKey = tagInner.slice(4);
                    if (SVG_STICKER_DEFS[svgKey]) tokens.push(`[svg:${svgKey}]`);
                }
                lastIdx = match.index + match[0].length;
            }
            if (lastIdx < rawText.length) pushEmojiChunk(rawText.slice(lastIdx));
            return tokens;
        }

        function applyParticleTokenToElement(el, token) {
            if (!el || !token) return;
            const trimmed = token.trim();

            const stickerMatch = /^\[img:sticker_([a-z0-9_]+)\]$/i.exec(trimmed);
            if (stickerMatch) {
                const stk = findStickerById(stickerMatch[1]);
                if (stk && stk.dataUrl) {
                    el.innerHTML = '';
                    const itemScale = Math.max(0.4, Math.min(3.0, (parseInt(stk.sizeScale, 10) || 100) / 100));
                    el.style.setProperty('--item-sticker-scale', itemScale.toFixed(2));
                    const img = document.createElement('img');
                    img.src = stk.dataUrl;
                    img.alt = stk.name || '自訂去背貼圖';
                    el.appendChild(img);
                    return;
                }
            }

            if (/^\[img:custom_sticker\]$/i.test(trimmed) && customStickersList.length > 0) {
                const stk = customStickersList[0];
                el.innerHTML = '';
                const itemScale = Math.max(0.4, Math.min(3.0, (parseInt(stk.sizeScale, 10) || 100) / 100));
                el.style.setProperty('--item-sticker-scale', itemScale.toFixed(2));
                const img = document.createElement('img');
                img.src = stk.dataUrl;
                img.alt = stk.name || '自訂去背貼圖';
                el.appendChild(img);
                return;
            }

            const svgMatch = /^\[svg:([a-z0-9_]+)\]$/i.exec(trimmed);
            if (svgMatch && SVG_STICKER_DEFS[svgMatch[1].toLowerCase()]) {
                el.innerHTML = SVG_STICKER_DEFS[svgMatch[1].toLowerCase()];
            } else {
                el.textContent = token;
            }
        }

        function initShinchanSvgChipIcons() {
            document.querySelectorAll('[data-svg-chip]').forEach(holder => {
                const key = holder.getAttribute('data-svg-chip');
                if (key && SVG_STICKER_DEFS[key]) holder.innerHTML = SVG_STICKER_DEFS[key];
            });
        }

        function getEffectiveParticlesList(theme) {
            const defaultList = (theme && Array.isArray(theme.particles)) ? theme.particles.filter(p => p && p.trim()) : [];
            if (themeSettings.customParticleMode === 'custom') {
                const customList = parseParticlesInput(themeSettings.customParticlesText);
                return customList.length > 0 ? customList : defaultList;
            }
            return defaultList;
        }

        function getScopedStickerKey(profileId = null) {
            const pid = profileId || (isSessionVerifiedUnlocked() ? profilesMeta.currentProfileId : null);
            return pid ? `${CUSTOM_STICKERS_DB_KEY}_${pid}` : CUSTOM_STICKERS_DB_KEY;
        }

        function getScopedBgKey(profileId = null) {
            const pid = profileId || (isSessionVerifiedUnlocked() ? profilesMeta.currentProfileId : null);
            return pid ? `${CUSTOM_BG_IDB_PREFIX}${pid}` : `${CUSTOM_BG_IDB_PREFIX}GLOBAL`;
        }

        function normalizeThemeSettingsObj(rawObj) {
            const parsed = (rawObj && typeof rawObj === 'object') ? { ...rawObj } : {};
            if (parsed.extendToLevel2 !== undefined && parsed.extendToCards === undefined) parsed.extendToCards = parsed.extendToLevel2;
            if (parsed.customParticlesMode !== undefined && parsed.customParticleMode === undefined) parsed.customParticleMode = parsed.customParticlesMode;
            if (parsed.watermarkMode === undefined) {
                parsed.watermarkMode = (parsed.personalWatermark === false) ? 'off' : 'corner';
            }
            return Object.assign({}, DEFAULT_THEME_SETTINGS, parsed);
        }

        function loadThemeSettings() {
            try {
                const raw = safeLocalGet(THEME_SETTINGS_KEY);
                if (raw) {
                    themeSettings = normalizeThemeSettingsObj(JSON.parse(raw));
                } else {
                    themeSettings = { ...DEFAULT_THEME_SETTINGS };
                }
            } catch (e) {
                themeSettings = { ...DEFAULT_THEME_SETTINGS };
            }
        }

        async function loadAccountThemeAndAssets(profileId = null) {
            const pid = profileId || (isSessionVerifiedUnlocked() ? profilesMeta.currentProfileId : null);
            const target = pid ? profilesMeta.profiles.find(p => p.id === pid) : null;

            if (target) {
                if (target.themeSettings && typeof target.themeSettings === 'object') {
                    themeSettings = normalizeThemeSettingsObj(target.themeSettings);
                } else {
                    loadThemeSettings();
                    const slim = { ...themeSettings };
                    delete slim.customBgImage;
                    delete slim.customStickerDataUrl;
                    target.themeSettings = slim;
                    if (themeSettings.customBgImage) {
                        await raceTimeout(writeToDedicatedStickerIDB(themeSettings.customBgImage, getScopedBgKey(pid)), 4000, false).catch(() => {});
                    }
                    await persistProfilesMeta();
                }

                try {
                    const bgFromIdb = await raceTimeout(readFromDedicatedStickerIDB(getScopedBgKey(pid)), 3500, null);
                    if (bgFromIdb && typeof bgFromIdb === 'string') {
                        themeSettings.customBgImage = bgFromIdb;
                    } else if (!themeSettings.customBgImage) {
                        themeSettings.customBgImage = null;
                    }
                } catch (e) {}

                await loadCustomStickersFromStorage(pid);
            } else {
                loadThemeSettings();
                try {
                    const globalBg = await raceTimeout(readFromDedicatedStickerIDB(getScopedBgKey(null)), 2500, null);
                    if (globalBg && typeof globalBg === 'string') themeSettings.customBgImage = globalBg;
                } catch (e) {}
                await loadCustomStickersFromStorage(null);
            }

            applyActiveTheme();
            applyEdgeDockSettings();
        }

        function saveThemeSettings() {
            const slimCopy = Object.assign({}, themeSettings);
            const bgData = slimCopy.customBgImage || null;
            delete slimCopy.customStickerDataUrl;
            delete slimCopy.customBgImage;

            const current = getActiveProfileObj();
            const isUnlocked = isSessionVerifiedUnlocked();

            if (current && isUnlocked) {
                current.themeSettings = slimCopy;
                current.updatedAt = new Date().toISOString();
                persistProfilesMeta().catch(() => {});
                if (bgData) {
                    writeToDedicatedStickerIDB(bgData, getScopedBgKey(current.id)).catch(() => {});
                } else {
                    deleteFromDedicatedStickerIDB(getScopedBgKey(current.id)).catch(() => {});
                }
            } else {
                if (bgData) {
                    writeToDedicatedStickerIDB(bgData, getScopedBgKey(null)).catch(() => {});
                } else {
                    deleteFromDedicatedStickerIDB(getScopedBgKey(null)).catch(() => {});
                }
            }

            safeLocalSet(THEME_SETTINGS_KEY, JSON.stringify(slimCopy));
        }

        function renderTiledWatermarkSvg(textStr, accentColor) {
            const el = document.getElementById('l2TiledWatermark');
            if (!el) return;
            const safeText = String(textStr || 'OWNER // LIFESTYLE').replace(/[<>&"']/g, '');
            const c = accentColor || DEFAULT_ACCENT_COLOR;
            const svgStr = `<svg xmlns='http://www.w3.org/2000/svg' width='340' height='210'><text x='20' y='125' fill='${c}' font-family='Space Mono, Noto Sans TC, sans-serif' font-size='14' font-weight='700' letter-spacing='2.5' transform='rotate(-22 170 105)'>${safeText}</text></svg>`;
            el.style.backgroundImage = `url("data:image/svg+xml;utf8,${encodeURIComponent(svgStr)}")`;
            el.style.backgroundRepeat = 'repeat';
        }

        function applyLevel2VisualSettings() {
            const body = document.body;
            ['solid', 'blueprint', 'dots', 'aurora', 'breathing_aurora', 'topo_radar', 'extend_bg'].forEach(p => body.classList.remove(`l2-bg-${p}`));
            ['classic', 'glass', 'blueprint_frame', 'tilt', 'shimmer_border', 'neumorphism'].forEach(s => body.classList.remove(`l2-card-${s}`));

            const bgPat = themeSettings.level2BgPattern || 'aurora';
            const cardStyle = themeSettings.cardStyle || 'classic';
            const density = themeSettings.cardDensity || 'comfortable';
            const wmMode = themeSettings.watermarkMode || (themeSettings.personalWatermark === false ? 'off' : 'corner');

            body.classList.add(`l2-bg-${bgPat}`);
            body.classList.add(`l2-card-${cardStyle}`);
            body.classList.toggle('l2-density-compact', density === 'compact');
            body.classList.toggle('l2-card-spotlight', themeSettings.cardSpotlight !== false);
            body.classList.toggle('l2-card-sheen', themeSettings.cardSheen !== false);
            body.classList.toggle('l2-stagger-anim', themeSettings.cardStaggerAnim !== false);
            body.classList.toggle('l2-accent-sync', themeSettings.accentSync !== false);
            body.classList.toggle('l2-greeting-on', themeSettings.personalGreeting !== false);
            body.classList.toggle('l2-watermark-corner', wmMode === 'corner');
            body.classList.toggle('l2-watermark-tiled', wmMode === 'tiled');
            body.classList.toggle('l2-status-dot-on', themeSettings.showModuleStatusDot !== false);

            const blurPx = Math.max(0, Math.min(28, parseInt(themeSettings.l2ExtBgBlur, 10) ?? 14));
            const ovPct = Math.max(20, Math.min(92, parseInt(themeSettings.l2ExtBgOverlay, 10) ?? 72));
            document.documentElement.style.setProperty('--l2-ext-blur', `${blurPx}px`);
            document.documentElement.style.setProperty('--l2-ext-overlay', (ovPct / 100).toFixed(2));
        }

        function applyEdgeDockSettings() {
            const enabled = themeSettings.edgeDockEnabled !== false;
            const validPositions = ['left', 'top-left', 'top', 'top-right', 'right'];
            const pos = validPositions.includes(themeSettings.edgeDockPosition) ? themeSettings.edgeDockPosition : 'right';
            const pinned = !!themeSettings.edgeDockPinned;

            document.body.classList.toggle('edge-dock-enabled', enabled);
            const dock = document.getElementById('edgeDockContainer');
            if (dock) {
                validPositions.forEach(p => dock.classList.remove(`pos-${p}`));
                dock.classList.add(`pos-${pos}`);
                dock.classList.toggle('is-pinned', pinned);
            }

            const pinBtn = document.getElementById('edgeDockPinBtn');
            if (pinBtn) pinBtn.classList.toggle('active', pinned);

            document.querySelectorAll('[data-dock-pos]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-dock-pos') === pos);
            });
            document.querySelectorAll('[data-dock-opt]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-dock-opt') === pos);
            });

            const enCb = document.getElementById('edgeDockEnabledCheckbox');
            const pinCb = document.getElementById('edgeDockPinnedCheckbox');
            if (enCb) enCb.checked = enabled;
            if (pinCb) pinCb.checked = pinned;
        }

        function handleEdgeDockEnabledChange(checked) {
            themeSettings.edgeDockEnabled = !!checked;
            saveThemeSettings();
            applyEdgeDockSettings();
        }

        function setEdgeDockPosition(pos) {
            const validPositions = ['left', 'top-left', 'top', 'top-right', 'right'];
            themeSettings.edgeDockPosition = validPositions.includes(pos) ? pos : 'right';
            saveThemeSettings();
            applyEdgeDockSettings();
        }

        function handleEdgeDockPinnedChange(checked) {
            themeSettings.edgeDockPinned = !!checked;
            saveThemeSettings();
            applyEdgeDockSettings();
        }

        function toggleEdgeDockPin() {
            handleEdgeDockPinnedChange(!themeSettings.edgeDockPinned);
        }

        function toggleEdgeDockOpen() {
            const dock = document.getElementById('edgeDockContainer');
            if (dock) dock.classList.toggle('is-open');
            if (window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx('click');
        }

        function closeEdgeDockPanel() {
            const dock = document.getElementById('edgeDockContainer');
            if (dock) dock.classList.remove('is-open');
            if (themeSettings.edgeDockPinned) handleEdgeDockPinnedChange(false);
        }

        async function launchSelectedFromEdgeDock(selectEl) {
            if (!selectEl || !selectEl.value) return;
            const [url, winName, modId] = selectEl.value.split('|');
            selectEl.value = '';
            closeEdgeDockPanel();
            if (url) await openModuleUrl(url, winName || 'WIN_SYS_MODULE', !isMobileDevice() && multiWindowMode, modId || null);
        }

        function openDedicatedStickerIDB() {
            return new Promise((resolve, reject) => {
                if (typeof indexedDB === 'undefined') { reject(new Error('瀏覽器不支援 IndexedDB')); return; }
                try {
                    const req = indexedDB.open(DEDICATED_STICKER_IDB_NAME, 1);
                    req.onupgradeneeded = (e) => {
                        const db = e.target.result;
                        if (!db.objectStoreNames.contains(DEDICATED_STICKER_STORE_NAME)) db.createObjectStore(DEDICATED_STICKER_STORE_NAME);
                    };
                    req.onsuccess = (e) => resolve(e.target.result);
                    req.onerror = () => reject(req.error || new Error('開啟獨立貼圖資料庫失敗'));
                    req.onblocked = () => reject(new Error('獨立貼圖資料庫被其他分頁鎖定'));
                } catch (err) { reject(err); }
            });
        }

        async function readFromDedicatedStickerIDB(storageKey = CUSTOM_STICKERS_DB_KEY) {
            let db = null;
            try {
                db = await openDedicatedStickerIDB();
                return await new Promise((resolve, reject) => {
                    const tx = db.transaction(DEDICATED_STICKER_STORE_NAME, 'readonly');
                    const store = tx.objectStore(DEDICATED_STICKER_STORE_NAME);
                    const req = store.get(storageKey);
                    req.onsuccess = () => resolve(req.result || null);
                    req.onerror = () => reject(req.error || new Error('讀取貼圖失敗'));
                });
            } finally {
                if (db) { try { db.close(); } catch (e) {} }
            }
        }

        async function writeToDedicatedStickerIDB(valueData, storageKey = CUSTOM_STICKERS_DB_KEY) {
            let db = null;
            try {
                db = await openDedicatedStickerIDB();
                await new Promise((resolve, reject) => {
                    const tx = db.transaction(DEDICATED_STICKER_STORE_NAME, 'readwrite');
                    const store = tx.objectStore(DEDICATED_STICKER_STORE_NAME);
                    store.put(valueData, storageKey);
                    tx.oncomplete = () => resolve(true);
                    tx.onerror = () => reject(tx.error || new Error('寫入交易失敗'));
                    tx.onabort = () => reject(tx.error || new Error('寫入交易已中止'));
                });
                return true;
            } finally {
                if (db) { try { db.close(); } catch (e) {} }
            }
        }

        async function deleteFromDedicatedStickerIDB(storageKey) {
            if (!storageKey) return;
            let db = null;
            try {
                db = await openDedicatedStickerIDB();
                await new Promise((resolve) => {
                    const tx = db.transaction(DEDICATED_STICKER_STORE_NAME, 'readwrite');
                    tx.objectStore(DEDICATED_STICKER_STORE_NAME).delete(storageKey);
                    tx.oncomplete = () => resolve(true);
                    tx.onerror = () => resolve(false);
                });
            } catch (e) {} finally {
                if (db) { try { db.close(); } catch (e) {} }
            }
        }

        function syncStickerLocalCache(list, profileId = null) {
            const cacheKey = profileId ? `${CUSTOM_STICKERS_CACHE_KEY}_${profileId}` : CUSTOM_STICKERS_CACHE_KEY;
            if (!Array.isArray(list) || list.length === 0) {
                safeLocalRemove(cacheKey);
                return;
            }
            try {
                const jsonStr = JSON.stringify(list);
                if (jsonStr.length < 1200000) safeLocalSet(cacheKey, jsonStr);
                else safeLocalRemove(cacheKey);
            } catch (e) { safeLocalRemove(cacheKey); }
        }

        async function loadCustomStickersFromStorage(profileId = null) {
            const pid = profileId || (isSessionVerifiedUnlocked() ? profilesMeta.currentProfileId : null);
            const scopedKey = getScopedStickerKey(pid);
            let loaded = [];

            try {
                const dedicatedRaw = await raceTimeout(readFromDedicatedStickerIDB(scopedKey), 4500, null);
                if (dedicatedRaw) {
                    const parsed = (typeof dedicatedRaw === 'string') ? JSON.parse(dedicatedRaw) : dedicatedRaw;
                    if (Array.isArray(parsed)) loaded = parsed;
                }
            } catch (e) {}

            if (loaded.length === 0 && scopedKey !== CUSTOM_STICKERS_DB_KEY) {
                try {
                    const legacyDedicated = await raceTimeout(readFromDedicatedStickerIDB(CUSTOM_STICKERS_DB_KEY), 3000, null);
                    if (legacyDedicated) {
                        const parsed = (typeof legacyDedicated === 'string') ? JSON.parse(legacyDedicated) : legacyDedicated;
                        if (Array.isArray(parsed) && parsed.length > 0) {
                            loaded = parsed.slice(0, MAX_CUSTOM_STICKERS);
                            await writeToDedicatedStickerIDB(loaded, scopedKey).catch(() => {});
                        }
                    }
                } catch (e) {}
            }

            if (loaded.length === 0) {
                try {
                    const cacheKey = pid ? `${CUSTOM_STICKERS_CACHE_KEY}_${pid}` : CUSTOM_STICKERS_CACHE_KEY;
                    const cacheRaw = safeLocalGet(cacheKey) || safeLocalGet(CUSTOM_STICKERS_CACHE_KEY);
                    if (cacheRaw) {
                        const parsed = JSON.parse(cacheRaw);
                        if (Array.isArray(parsed) && parsed.length > 0) {
                            loaded = parsed.slice(0, MAX_CUSTOM_STICKERS);
                            await writeToDedicatedStickerIDB(loaded, scopedKey).catch(() => {});
                        }
                    }
                } catch (e) {}
            }

            customStickersList = loaded.slice(0, MAX_CUSTOM_STICKERS);
            syncStickerLocalCache(customStickersList, pid);
        }

        async function saveCustomStickersToStorage(profileId = null) {
            const pid = profileId || (isSessionVerifiedUnlocked() ? profilesMeta.currentProfileId : null);
            const scopedKey = getScopedStickerKey(pid);
            const capped = customStickersList.slice(0, MAX_CUSTOM_STICKERS);
            customStickersList = capped;
            syncStickerLocalCache(capped, pid);

            let savedOk = false;
            try {
                await raceTimeout(writeToDedicatedStickerIDB(capped, scopedKey), 5000, false);
                savedOk = true;
            } catch (e) {}

            return savedOk;
        }

        /* =============================================================
           極速單層 Canvas 粒子動畫引擎：
           1. 全螢幕單一 <canvas> 2D 繪製（零大量 DOM 節點與 GPU 圖層開銷）
           2. 去背貼圖自動預縮至 160px 以內離屏快取（零每幀重解碼）
           3. 史萊姆果凍落地壓扁回彈（Squash & Stretch）物理彈性動畫
           4. 第二層自動減壓（毛玻璃自動轉半透明霧面 + 粒子數量自動減半）
           ============================================================= */
        const VALID_ANIMATION_MODES = ['fall', 'float', 'rise', 'diagonal', 'bounce', 'cruise', 'twinkle', 'swirl', 'still', 'mix'];
        const SINGLE_ANIMATION_MODES = ['fall', 'float', 'rise', 'diagonal', 'bounce', 'cruise', 'twinkle', 'swirl'];
        const VALID_TRANSITION_MODES = ['fade', 'curtain', 'zoom', 'slide', 'blur', 'iris', 'none'];
        const MAX_ANIMATED_DOM_SPRITES = 15;
        let ambienceEngineState = {
            domLayer: null,
            rafId: null,
            lastTs: 0,
            particles: [],
            activeSignature: '',
            burst: null,
            canvas: null,
            ctx: null,
            dpr: 1
        };
        let cachedViewport = { vw: 1280, vh: 800, heroH: 800, isInLayer2: false };
        const ambienceSpriteCache = new Map();
        const MAX_SPRITE_CACHE_PX = 160;
        const DEG2RAD = Math.PI / 180;

        function clearAmbienceSpriteCache() {
            ambienceSpriteCache.clear();
        }

        function syncAmbienceCanvasSize() {
            const canvas = ambienceEngineState.canvas;
            if (!canvas) return;
            const extendToCards = themeSettings.extendToCards !== false;
            const vw = Math.max(320, cachedViewport.vw);
            const vh = Math.max(320, extendToCards ? cachedViewport.vh : cachedViewport.heroH);
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            ambienceEngineState.dpr = dpr;
            const targetW = Math.round(vw * dpr);
            const targetH = Math.round(vh * dpr);
            if (canvas.width !== targetW || canvas.height !== targetH) {
                canvas.width = targetW;
                canvas.height = targetH;
            }
            if (ambienceEngineState.ctx) {
                ambienceEngineState.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            }
        }

        function updateLayer2ScrollState() {
            const heroEl = document.getElementById('hero-cover');
            if (!heroEl) {
                cachedViewport.isInLayer2 = false;
                return;
            }
            const rect = heroEl.getBoundingClientRect();
            cachedViewport.isInLayer2 = rect.bottom < (cachedViewport.vh * 0.38);
        }

        function updateCachedViewport() {
            cachedViewport.vw = window.innerWidth || 1280;
            cachedViewport.vh = window.innerHeight || 800;
            const heroEl = document.getElementById('hero-cover');
            cachedViewport.heroH = Math.max(480, (heroEl && heroEl.offsetHeight) || cachedViewport.vh);
            updateLayer2ScrollState();
            syncAmbienceCanvasSize();
        }

        window.addEventListener('scroll', updateLayer2ScrollState, { passive: true });

        function buildDownscaledOffscreen(img) {
            const nw = img.naturalWidth || img.width || 128;
            const nh = img.naturalHeight || img.height || 128;
            const scale = Math.min(1, MAX_SPRITE_CACHE_PX / Math.max(nw, nh));
            const w = Math.max(16, Math.round(nw * scale));
            const h = Math.max(16, Math.round(nh * scale));
            const off = document.createElement('canvas');
            off.width = w;
            off.height = h;
            const octx = off.getContext('2d');
            if (octx) {
                octx.imageSmoothingEnabled = true;
                octx.imageSmoothingQuality = 'high';
                octx.drawImage(img, 0, 0, w, h);
            }
            return { canvas: off, w, h };
        }

        function getOrCreateSpriteForToken(token) {
            const trimmed = (token || '').trim();
            if (!trimmed) return null;

            const stickerMatch = /^\[img:sticker_([a-z0-9_]+)\]$/i.exec(trimmed);
            const isLegacyCustom = !stickerMatch && /^\[img:custom_sticker\]$/i.test(trimmed);
            let stk = null;
            if (stickerMatch) stk = findStickerById(stickerMatch[1]);
            else if (isLegacyCustom && customStickersList.length > 0) stk = customStickersList[0];

            if (stk && stk.dataUrl) {
                const cacheKey = `stk:${stk.id}:${stk.dataUrl.length}`;
                let entry = ambienceSpriteCache.get(cacheKey);
                const liveScale = Math.max(0.4, Math.min(3.0, (parseInt(stk.sizeScale, 10) || 100) / 100));
                if (entry) {
                    entry.itemScale = liveScale;
                    return entry;
                }
                const isAnimated = !!(stk.isAnimated || /^data:image\/gif/i.test(stk.dataUrl));
                entry = {
                    ready: false,
                    canvas: null,
                    w: 64,
                    h: 64,
                    isSticker: true,
                    isAnimated,
                    dataUrl: isAnimated ? stk.dataUrl : null,
                    itemScale: liveScale
                };
                ambienceSpriteCache.set(cacheKey, entry);
                const img = new Image();
                img.onload = () => {
                    if (isAnimated) {
                        entry.w = img.naturalWidth || img.width || 128;
                        entry.h = img.naturalHeight || img.height || 128;
                        entry.ready = true;
                    } else {
                        const built = buildDownscaledOffscreen(img);
                        entry.canvas = built.canvas;
                        entry.w = built.w;
                        entry.h = built.h;
                        entry.ready = true;
                    }
                };
                img.src = stk.dataUrl;
                return entry;
            }

            const svgMatch = /^\[svg:([a-z0-9_]+)\]$/i.exec(trimmed);
            if (svgMatch && SVG_STICKER_DEFS[svgMatch[1].toLowerCase()]) {
                const svgKey = svgMatch[1].toLowerCase();
                const cacheKey = `svg:${svgKey}`;
                let entry = ambienceSpriteCache.get(cacheKey);
                if (entry) return entry;
                entry = { ready: false, canvas: null, w: 96, h: 96, isSticker: false, itemScale: 1 };
                ambienceSpriteCache.set(cacheKey, entry);
                let svgMarkup = SVG_STICKER_DEFS[svgKey];
                if (!svgMarkup.includes('xmlns=')) {
                    svgMarkup = svgMarkup.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
                }
                const img = new Image();
                img.onload = () => {
                    const off = document.createElement('canvas');
                    off.width = 96;
                    off.height = 96;
                    const octx = off.getContext('2d');
                    if (octx) octx.drawImage(img, 0, 0, 96, 96);
                    entry.canvas = off;
                    entry.w = 96;
                    entry.h = 96;
                    entry.ready = true;
                };
                img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgMarkup);
                return entry;
            }

            // Emoji / text particle pre-rendered once onto an offscreen canvas
            const cacheKey = `txt:${trimmed}`;
            let entry = ambienceSpriteCache.get(cacheKey);
            if (entry) return entry;
            const off = document.createElement('canvas');
            off.width = 96;
            off.height = 96;
            const octx = off.getContext('2d');
            if (octx) {
                octx.font = '64px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
                octx.textAlign = 'center';
                octx.textBaseline = 'middle';
                octx.fillText(trimmed, 48, 52);
            }
            entry = { ready: true, canvas: off, w: 96, h: 96, isSticker: false, itemScale: 1 };
            ambienceSpriteCache.set(cacheKey, entry);
            return entry;
        }

        function stopAmbienceLoop() {
            if (ambienceEngineState.rafId !== null) {
                cancelAnimationFrame(ambienceEngineState.rafId);
                ambienceEngineState.rafId = null;
            }
            ambienceEngineState.lastTs = 0;
        }

        function isModuleWorkspaceOpen() {
            return document.body.classList.contains('is-module-workspace-open');
        }

        function resumeAmbienceLoopIfNeeded() {
            if (isGlobalMinimized || document.hidden || isModuleWorkspaceOpen()) {
                stopAmbienceLoop();
                return;
            }
            if (ambienceEngineState.particles.length > 0 && ambienceEngineState.rafId === null) {
                ambienceEngineState.lastTs = 0;
                ambienceEngineState.rafId = requestAnimationFrame(stepAmbienceLoop);
            }
        }

        function randRange(min, max) { return min + Math.random() * (max - min); }

        function pickRandomSafePosition(vw, vh, extendToCards) {
            const marginX = 36, marginY = 36;
            let x = randRange(marginX, Math.max(marginX + 10, vw - marginX));
            let y = randRange(marginY, Math.max(marginY + 10, vh - marginY));
            if (!extendToCards) {
                for (let tries = 0; tries < 8; tries++) {
                    const rx = x / Math.max(1, vw), ry = y / Math.max(1, vh);
                    if (!(rx > 0.28 && rx < 0.72 && ry > 0.26 && ry < 0.74)) break;
                    x = randRange(marginX, Math.max(marginX + 10, vw - marginX));
                    y = randRange(marginY, Math.max(marginY + 10, vh - marginY));
                }
            }
            return { x, y };
        }

        function createOrganicParticle(token, fontSize, mode, vw, vh, extendToCards, initialSpread = true) {
            const pos = pickRandomSafePosition(vw, vh, extendToCards);
            const scaleJitter = randRange(0.82, 1.24);
            const p = {
                token, fontSize, mode, x: pos.x, y: pos.y, vx: 0, vy: 0,
                rot: randRange(-25, 25), vRot: randRange(-38, 38),
                scaleX: scaleJitter, scaleY: scaleJitter, baseScale: scaleJitter, alphaMult: 1,
                phase: randRange(0, Math.PI * 2), freq: randRange(0.7, 1.65), amp: randRange(14, 42),
                hopState: Math.random() < 0.5 ? 'air' : 'rest',
                hopTimer: randRange(0.1, 1.1), hopDuration: randRange(0.65, 1.05), hopHeight: randRange(34, 72),
                hopStartX: pos.x, hopStartY: pos.y, hopDx: randRange(-65, 65), hopDy: randRange(-26, 26), squishTimer: 0,
                twinklePeriod: randRange(2.8, 5.4), twinklePhase: randRange(0, Math.PI * 2), twinkleCanTeleport: false,
                centerX: pos.x, centerY: pos.y, orbitRadius: randRange(18, 48), orbitAngle: randRange(0, Math.PI * 2),
                orbitSpeed: (Math.random() < 0.5 ? 1 : -1) * randRange(0.85, 1.75),
                driftVx: randRange(-14, 14), driftVy: randRange(-10, 10)
            };

            if (mode === 'fall') {
                p.x = randRange(16, Math.max(20, vw - 16));
                p.y = initialSpread ? randRange(-60, vh) : randRange(-110, -40);
                p.vy = randRange(36, 78); p.vx = randRange(-10, 10);
            } else if (mode === 'rise') {
                p.x = randRange(16, Math.max(20, vw - 16));
                p.y = initialSpread ? randRange(0, vh + 60) : randRange(vh + 40, vh + 110);
                p.vy = -randRange(34, 72); p.vx = randRange(-8, 8); p.vRot = randRange(-12, 12);
            } else if (mode === 'diagonal') {
                p.x = initialSpread ? randRange(-40, vw + 140) : randRange(vw * 0.15, vw + 180);
                p.y = initialSpread ? randRange(-60, vh) : randRange(-110, -40);
                p.vy = randRange(46, 92); p.vx = -p.vy * randRange(0.45, 0.85);
            } else if (mode === 'cruise') {
                p.x = initialSpread ? randRange(-60, vw) : randRange(-120, -45);
                p.y = pos.y; p.vx = randRange(42, 88); p.vRot = randRange(-14, 14);
            } else if (mode === 'float') {
                p.vx = randRange(-18, 18); p.vy = randRange(-15, 15); p.vRot = randRange(-16, 16);
            } else if (mode === 'still') {
                p.vx = 0; p.vy = 0; p.rot = 0; p.vRot = 0;
            }
            return p;
        }

        function triggerParticleGatherAndRelease(direction = 'enter') {
            if (isGlobalMinimized || document.hidden) return;
            const list = ambienceEngineState.particles;
            if (!list || list.length === 0) return;

            updateCachedViewport();
            const extendToCards = themeSettings.extendToCards !== false;
            const vw = cachedViewport.vw;
            const vh = extendToCards ? cachedViewport.vh : cachedViewport.heroH;
            const cx = vw * 0.5, cy = vh * 0.48, total = list.length;

            list.forEach((p, idx) => {
                p.burstStartX = p.x; p.burstStartY = p.y;
                const ringAngle = (idx / Math.max(1, total)) * Math.PI * 2;
                const ringR = Math.min(22, 4 + (idx % 5) * 4);
                p.burstClusterX = cx + Math.cos(ringAngle) * ringR;
                p.burstClusterY = cy + Math.sin(ringAngle) * ringR;

                const baseAngle = (idx / Math.max(1, total)) * Math.PI * 2 + randRange(-0.24, 0.24);
                const maxRx = Math.max(140, vw * 0.44), maxRy = Math.max(120, vh * 0.42);
                const distRatio = randRange(0.45, 0.96);
                let tx = cx + Math.cos(baseAngle) * maxRx * distRatio;
                let ty = cy + Math.sin(baseAngle) * maxRy * distRatio;

                if (!extendToCards) {
                    const rx = tx / Math.max(1, vw), ry = ty / Math.max(1, vh);
                    if (rx > 0.28 && rx < 0.72 && ry > 0.26 && ry < 0.74) {
                        const safe = pickRandomSafePosition(vw, vh, false);
                        tx = safe.x; ty = safe.y;
                    }
                }

                p.burstTargetX = Math.max(24, Math.min(vw - 48, tx));
                p.burstTargetY = Math.max(24, Math.min(vh - 48, ty));
                p.burstStartRot = p.rot;
                p.burstSpinOffset = (idx % 2 === 0 ? 1 : -1) * randRange(220, 420);
            });

            ambienceEngineState.burst = { phase: 'gather', elapsed: 0, gatherDuration: 0.32, releaseDuration: 0.46, direction };
            resumeAmbienceLoopIfNeeded();
        }

        function drawAmbienceParticlesToCanvas(ctx, list, drawLimit, baseOpacity, globalStickerScale, overrideOpacity) {
            const extendToCards = themeSettings.extendToCards !== false;
            const vw = cachedViewport.vw;
            const vh = extendToCards ? cachedViewport.vh : cachedViewport.heroH;
            ctx.clearRect(0, 0, vw, vh);

            const l2OpacityMult = (extendToCards && cachedViewport.isInLayer2) ? 0.85 : 1;
            const domLayer = ambienceEngineState.domLayer;
            let animatedShown = 0;

            for (let i = 0; i < list.length; i++) {
                const p = list[i];
                if (i >= drawLimit) {
                    if (p._domImg) p._domImg.style.display = 'none';
                    continue;
                }
                const sprite = getOrCreateSpriteForToken(p.token);
                if (!sprite || !sprite.ready) {
                    if (p._domImg) p._domImg.style.display = 'none';
                    continue;
                }

                const alpha = overrideOpacity !== null
                    ? overrideOpacity
                    : (p.mode === 'twinkle' ? Math.min(0.99, baseOpacity * p.alphaMult) : baseOpacity);
                const finalAlpha = Math.max(0, Math.min(0.99, alpha * l2OpacityMult));
                if (finalAlpha <= 0.005) {
                    if (p._domImg) p._domImg.style.display = 'none';
                    continue;
                }

                const baseBox = p.fontSize * 1.45 * (sprite.isSticker ? (globalStickerScale * sprite.itemScale) : 1);
                const aspect = sprite.w / Math.max(1, sprite.h);
                let drawW = baseBox, drawH = baseBox;
                if (aspect > 1) drawH = baseBox / aspect;
                else if (aspect < 1) drawW = baseBox * aspect;

                if (sprite.isAnimated && sprite.dataUrl && domLayer) {
                    if (animatedShown >= MAX_ANIMATED_DOM_SPRITES) {
                        if (p._domImg) p._domImg.style.display = 'none';
                        continue;
                    }
                    animatedShown++;
                    if (!p._domImg) {
                        const el = document.createElement('img');
                        el.className = 'ambience-dom-sprite';
                        el.alt = '';
                        el.decoding = 'async';
                        el.src = sprite.dataUrl;
                        domLayer.appendChild(el);
                        p._domImg = el;
                    } else if (p._domImg.src !== sprite.dataUrl) {
                        p._domImg.src = sprite.dataUrl;
                    }
                    const el = p._domImg;
                    el.style.display = 'block';
                    el.style.width = `${drawW.toFixed(1)}px`;
                    el.style.height = `${drawH.toFixed(1)}px`;
                    el.style.opacity = finalAlpha.toFixed(3);
                    const tx = (p.x - drawW * 0.5).toFixed(1);
                    const ty = (p.y - drawH * 0.5).toFixed(1);
                    const rotStr = Math.abs(p.rot) > 0.05 ? ` rotate(${p.rot.toFixed(1)}deg)` : '';
                    el.style.transform = `translate3d(${tx}px, ${ty}px, 0)${rotStr} scale(${p.scaleX.toFixed(3)}, ${p.scaleY.toFixed(3)})`;
                    continue;
                }

                if (!sprite.canvas) continue;
                ctx.save();
                ctx.globalAlpha = finalAlpha;
                ctx.translate(p.x, p.y);
                if (p.rot !== 0) ctx.rotate(p.rot * DEG2RAD);
                ctx.scale(p.scaleX, p.scaleY);
                ctx.drawImage(sprite.canvas, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
                ctx.restore();
            }
        }

        function stepAmbienceLoop(nowTs) {
            if (isGlobalMinimized || document.hidden || isModuleWorkspaceOpen() || ambienceEngineState.particles.length === 0) {
                stopAmbienceLoop();
                return;
            }
            // 第二層卡片區（無轉場爆發時）降為 ~20fps 省電減壓，大幅降低三螢幕／高解析度 GPU 合成負擔
            if (cachedViewport.isInLayer2 && !ambienceEngineState.burst && ambienceEngineState.lastTs && (nowTs - ambienceEngineState.lastTs) < 48) {
                ambienceEngineState.rafId = requestAnimationFrame(stepAmbienceLoop);
                return;
            }

            const ctx = ambienceEngineState.ctx;
            if (!ctx) {
                stopAmbienceLoop();
                return;
            }

            const rawDt = ambienceEngineState.lastTs ? (nowTs - ambienceEngineState.lastTs) / 1000 : 0.016;
            ambienceEngineState.lastTs = nowTs;
            const dt = Math.min(0.08, Math.max(0.001, rawDt));

            const extendToCards = themeSettings.extendToCards !== false;
            const vw = cachedViewport.vw;
            const vh = extendToCards ? cachedViewport.vh : cachedViewport.heroH;
            const rawOpacityPct = parseInt(themeSettings.particleOpacity, 10);
            const baseOpacity = Math.max(0.01, Math.min(0.99, (isNaN(rawOpacityPct) ? 24 : rawOpacityPct) / 100));
            const globalStickerScale = Math.max(0.4, Math.min(3.0, (parseInt(themeSettings.customStickerScale, 10) || 100) / 100));
            const list = ambienceEngineState.particles;
            // 第二層自動減半渲染數量，維持極致流暢並降低閱讀干擾
            const drawLimit = (extendToCards && cachedViewport.isInLayer2 && list.length > 8 && !ambienceEngineState.burst)
                ? Math.ceil(list.length * 0.5)
                : list.length;

            const burst = ambienceEngineState.burst;
            if (burst) {
                burst.elapsed += dt;
                if (burst.phase === 'gather') {
                    const t = Math.min(1, burst.elapsed / burst.gatherDuration);
                    const ease = t * t * (2.6 - 1.6 * t);
                    const scaleFactor = 1 - 0.25 * Math.sin(t * Math.PI);

                    for (let i = 0; i < list.length; i++) {
                        const p = list[i];
                        p.x = p.burstStartX + (p.burstClusterX - p.burstStartX) * ease;
                        p.y = p.burstStartY + (p.burstClusterY - p.burstStartY) * ease;
                        p.rot = p.burstStartRot + p.burstSpinOffset * 0.45 * ease;
                        const s = p.baseScale * scaleFactor;
                        p.scaleX = s; p.scaleY = s;
                    }
                    drawAmbienceParticlesToCanvas(ctx, list, list.length, baseOpacity, globalStickerScale, Math.min(0.99, baseOpacity * (1 + 0.35 * t)));

                    if (t >= 1) { burst.phase = 'release'; burst.elapsed = 0; }
                    ambienceEngineState.rafId = requestAnimationFrame(stepAmbienceLoop);
                    return;
                } else if (burst.phase === 'release') {
                    const t = Math.min(1, burst.elapsed / burst.releaseDuration);
                    const c1 = 1.45, c3 = c1 + 1, u = t - 1;
                    const ease = 1 + c3 * u * u * u + c1 * u * u;
                    const popScale = 1 + 0.32 * Math.sin(t * Math.PI);

                    for (let i = 0; i < list.length; i++) {
                        const p = list[i];
                        p.x = p.burstClusterX + (p.burstTargetX - p.burstClusterX) * ease;
                        p.y = p.burstClusterY + (p.burstTargetY - p.burstClusterY) * ease;
                        p.rot = p.burstStartRot + p.burstSpinOffset * (0.45 + 0.55 * ease);
                        const s = p.baseScale * popScale;
                        p.scaleX = s; p.scaleY = s;
                    }
                    drawAmbienceParticlesToCanvas(ctx, list, list.length, baseOpacity, globalStickerScale, Math.min(0.99, baseOpacity * (1 + 0.25 * (1 - t))));

                    if (t >= 1) {
                        for (let i = 0; i < list.length; i++) {
                            const p = list[i];
                            p.scaleX = p.baseScale; p.scaleY = p.baseScale;
                            p.centerX = p.x; p.centerY = p.y;
                            p.hopStartX = p.x; p.hopStartY = p.y;
                            p.hopState = 'rest'; p.hopTimer = randRange(0.05, 0.35);
                        }
                        ambienceEngineState.burst = null;
                    }
                    ambienceEngineState.rafId = requestAnimationFrame(stepAmbienceLoop);
                    return;
                }
            }

            const speedPct = Math.max(30, Math.min(300, parseInt(themeSettings.animationSpeed, 10) || 100));
            const stepDt = dt * (speedPct / 100);

            for (let i = 0; i < drawLimit; i++) {
                const p = list[i];
                p.phase += stepDt * p.freq;

                if (p.mode === 'fall') {
                    const sway = Math.sin(p.phase) * p.amp * 0.65;
                    p.x += (p.vx + sway * 0.45) * stepDt;
                    p.y += p.vy * stepDt;
                    p.rot += p.vRot * stepDt;
                    if (p.y > vh + 80) Object.assign(p, createOrganicParticle(p.token, p.fontSize, 'fall', vw, vh, extendToCards, false));
                } else if (p.mode === 'rise') {
                    const sway = Math.sin(p.phase) * p.amp * 0.55;
                    p.x += (p.vx + sway * 0.4) * stepDt;
                    p.y += p.vy * stepDt;
                    p.rot = Math.sin(p.phase * 0.8) * 6;
                    const wobble = Math.sin(p.phase * 1.4) * 0.04;
                    p.scaleX = p.baseScale * (1 + wobble);
                    p.scaleY = p.baseScale * (1 - wobble);
                    if (p.y < -90) Object.assign(p, createOrganicParticle(p.token, p.fontSize, 'rise', vw, vh, extendToCards, false));
                } else if (p.mode === 'diagonal') {
                    const flutter = Math.cos(p.phase * 1.2) * p.amp * 0.4;
                    p.x += (p.vx + flutter) * stepDt;
                    p.y += p.vy * stepDt;
                    p.rot += p.vRot * stepDt;
                    if (p.y > vh + 80 || p.x < -110) Object.assign(p, createOrganicParticle(p.token, p.fontSize, 'diagonal', vw, vh, extendToCards, false));
                } else if (p.mode === 'cruise') {
                    p.x += p.vx * stepDt;
                    p.y += Math.sin(p.phase) * p.amp * 0.75 * stepDt;
                    p.rot = Math.cos(p.phase) * 7;
                    const wobble = Math.sin(p.phase * 1.5) * 0.04;
                    p.scaleX = p.baseScale * (1 + wobble);
                    p.scaleY = p.baseScale * (1 - wobble);
                    if (p.x > vw + 95) Object.assign(p, createOrganicParticle(p.token, p.fontSize, 'cruise', vw, vh, extendToCards, false));
                } else if (p.mode === 'float') {
                    p.x += (p.vx + Math.sin(p.phase) * 14) * stepDt;
                    p.y += (p.vy + Math.cos(p.phase * 0.85) * 14) * stepDt;
                    p.rot += p.vRot * 0.45 * stepDt;
                    const breath = Math.sin(p.phase * 1.3) * 0.045;
                    p.scaleX = p.baseScale * (1 + breath);
                    p.scaleY = p.baseScale * (1 - breath);
                    if (p.x < 24) { p.x = 24; p.vx = Math.abs(p.vx); }
                    if (p.x > vw - 48) { p.x = vw - 48; p.vx = -Math.abs(p.vx); }
                    if (p.y < 24) { p.y = 24; p.vy = Math.abs(p.vy); }
                    if (p.y > vh - 48) { p.y = vh - 48; p.vy = -Math.abs(p.vy); }
                } else if (p.mode === 'bounce') {
                    // 史萊姆果凍落地壓扁回彈（阻尼 Q 彈波形）
                    if (p.hopState === 'rest') {
                        p.hopTimer -= stepDt;
                        if (p.squishTimer > 0) {
                            p.squishTimer = Math.max(0, p.squishTimer - stepDt);
                            const u = 1 - (p.squishTimer / 0.34);
                            const sq = Math.exp(-4.2 * u) * Math.sin(u * Math.PI * 2.1);
                            p.scaleX = p.baseScale * (1 + 0.24 * sq);
                            p.scaleY = p.baseScale * (1 - 0.22 * sq);
                        } else {
                            const idle = Math.sin(p.phase * 1.6) * 0.035;
                            p.scaleX = p.baseScale * (1 + idle);
                            p.scaleY = p.baseScale * (1 - idle);
                        }
                        if (p.hopTimer <= 0) {
                            p.hopState = 'air'; p.hopTimer = 0; p.hopDuration = randRange(0.62, 1.02); p.hopHeight = randRange(32, 74);
                            p.hopStartX = p.x; p.hopStartY = p.y;
                            let dx = randRange(-78, 78), dy = randRange(-34, 34);
                            if (p.x + dx < 32) dx = Math.abs(dx) + 24;
                            if (p.x + dx > vw - 56) dx = -Math.abs(dx) - 24;
                            if (p.y + dy < 72) dy = Math.abs(dy) + 18;
                            if (p.y + dy > vh - 48) dy = -Math.abs(dy) - 18;
                            p.hopDx = dx; p.hopDy = dy;
                        }
                    } else {
                        p.hopTimer += stepDt;
                        const t = Math.min(1, p.hopTimer / p.hopDuration);
                        const arc = 4 * t * (1 - t);
                        p.x = p.hopStartX + p.hopDx * t;
                        p.y = p.hopStartY + p.hopDy * t - p.hopHeight * arc;
                        p.scaleX = p.baseScale * (1 - 0.11 * arc);
                        p.scaleY = p.baseScale * (1 + 0.14 * arc);
                        p.rot = (p.hopDx >= 0 ? 1 : -1) * Math.sin(t * Math.PI) * 11;
                        if (t >= 1) {
                            p.x = p.hopStartX + p.hopDx; p.y = p.hopStartY + p.hopDy; p.rot = 0;
                            p.hopState = 'rest'; p.hopTimer = randRange(0.24, 0.95); p.squishTimer = 0.34;
                        }
                    }
                } else if (p.mode === 'twinkle') {
                    p.twinklePhase += (stepDt * Math.PI * 2) / p.twinklePeriod;
                    const wave = (Math.sin(p.twinklePhase) + 1) * 0.5;
                    p.alphaMult = 0.06 + 0.94 * Math.pow(wave, 1.35);
                    const s = p.baseScale * (0.72 + 0.44 * wave);
                    p.scaleX = s; p.scaleY = s; p.rot = Math.sin(p.phase * 0.7) * 12; p.y -= 5 * stepDt;
                    if (wave < 0.04) {
                        if (p.twinkleCanTeleport) {
                            const nextPos = pickRandomSafePosition(vw, vh, extendToCards);
                            p.x = nextPos.x; p.y = nextPos.y; p.twinklePeriod = randRange(2.8, 5.4); p.twinkleCanTeleport = false;
                        }
                    } else if (wave > 0.35) p.twinkleCanTeleport = true;
                } else if (p.mode === 'swirl') {
                    p.orbitAngle += p.orbitSpeed * stepDt;
                    p.centerX += p.driftVx * stepDt; p.centerY += p.driftVy * stepDt;
                    if (p.centerX < 55) { p.centerX = 55; p.driftVx = Math.abs(p.driftVx); }
                    if (p.centerX > vw - 75) { p.centerX = vw - 75; p.driftVx = -Math.abs(p.driftVx); }
                    if (p.centerY < 55) { p.centerY = 55; p.driftVy = Math.abs(p.driftVy); }
                    if (p.centerY > vh - 75) { p.centerY = vh - 75; p.driftVy = -Math.abs(p.driftVy); }
                    const rPulse = p.orbitRadius * (0.85 + 0.25 * Math.sin(p.phase));
                    p.x = p.centerX + Math.cos(p.orbitAngle) * rPulse;
                    p.y = p.centerY + Math.sin(p.orbitAngle) * rPulse;
                    p.rot += p.vRot * 1.4 * stepDt;
                } else if (p.mode === 'still') {
                    // 原地原動畫：不額外旋轉、彈跳或位移，完整呈現 GIF / WebP 自身動作
                    p.rot = 0;
                    p.scaleX = p.baseScale;
                    p.scaleY = p.baseScale;
                }
            }

            drawAmbienceParticlesToCanvas(ctx, list, drawLimit, baseOpacity, globalStickerScale, null);
            ambienceEngineState.rafId = requestAnimationFrame(stepAmbienceLoop);
        }

        function renderAmbienceParticles(theme, forceRebuild = false) {
            const globalLayer = document.getElementById('globalSeasonalAmbienceLayer');
            const heroLayer = document.getElementById('heroSeasonalAmbienceLayer');
            if (!globalLayer || !heroLayer) return;

            const count = Math.max(0, Math.min(99, parseInt(themeSettings.particleCount, 10) || 0));
            const particles = getEffectiveParticlesList(theme);

            const previewBadge = document.getElementById('activeParticlesPreviewBadge');
            if (previewBadge) {
                previewBadge.innerHTML = '';
                if (count === 0) previewBadge.textContent = '目前特效：已關閉';
                else {
                    const prefix = document.createElement('span');
                    prefix.textContent = '目前圖案：';
                    previewBadge.appendChild(prefix);
                    particles.slice(0, 12).forEach(tok => {
                        const itemSpan = document.createElement('span');
                        itemSpan.style.display = 'inline-flex';
                        itemSpan.style.alignItems = 'center';
                        applyParticleTokenToElement(itemSpan, tok);
                        previewBadge.appendChild(itemSpan);
                    });
                    if (particles.length > 12) {
                        const moreSpan = document.createElement('span');
                        moreSpan.textContent = `+${particles.length - 12}`;
                        previewBadge.appendChild(moreSpan);
                    }
                }
            }

            const extendToCards = themeSettings.extendToCards !== false;
            // 第二層毛玻璃自動減壓：延伸至第二層且粒子開啟時自動轉半透明霧面
            document.body.classList.toggle('ambience-l2-relief', extendToCards && count > 0);

            const selectedMode = VALID_ANIMATION_MODES.includes(themeSettings.animationMode) ? themeSettings.animationMode : 'fall';
            const nextSignature = `${count}|${selectedMode}|${extendToCards}|${particles.join(',')}`;

            if (forceRebuild) {
                clearAmbienceSpriteCache();
            }

            if (!forceRebuild && ambienceEngineState.activeSignature === nextSignature && ambienceEngineState.particles.length === count && ambienceEngineState.canvas) {
                resumeAmbienceLoopIfNeeded();
                return;
            }

            stopAmbienceLoop();
            ambienceEngineState.burst = null;
            globalLayer.innerHTML = '';
            heroLayer.innerHTML = '';
            ambienceEngineState.particles = [];
            ambienceEngineState.canvas = null;
            ambienceEngineState.ctx = null;
            ambienceEngineState.domLayer = null;
            ambienceEngineState.activeSignature = nextSignature;

            if (count === 0 || particles.length === 0) return;

            const targetLayer = extendToCards ? globalLayer : heroLayer;
            const canvas = document.createElement('canvas');
            canvas.className = 'ambience-canvas';
            targetLayer.appendChild(canvas);
            const domLayer = document.createElement('div');
            domLayer.className = 'ambience-dom-layer';
            targetLayer.appendChild(domLayer);
            ambienceEngineState.canvas = canvas;
            ambienceEngineState.ctx = canvas.getContext('2d', { alpha: true });
            ambienceEngineState.domLayer = domLayer;

            updateCachedViewport();
            const vw = cachedViewport.vw;
            const vh = extendToCards ? cachedViewport.vh : cachedViewport.heroH;

            // Pre-warm sprite cache for unique tokens
            const uniqueTokens = Array.from(new Set(particles));
            uniqueTokens.forEach(tok => getOrCreateSpriteForToken(tok));

            for (let i = 0; i < count; i++) {
                const itemMode = selectedMode === 'mix'
                    ? SINGLE_ANIMATION_MODES[Math.floor(Math.random() * SINGLE_ANIMATION_MODES.length)]
                    : selectedMode;
                const tok = particles[i % particles.length];
                const fontSize = Math.round(randRange(16, 27));
                const pObj = createOrganicParticle(tok, fontSize, itemMode, vw, vh, extendToCards, true);
                ambienceEngineState.particles.push(pObj);
            }

            resumeAmbienceLoopIfNeeded();
        }

        function renderCustomStickerGallery() {
            const countBadge = document.getElementById('customStickerCountBadge');
            const clearAllBtn = document.getElementById('btnClearAllCustomStickers');
            const galleryContainer = document.getElementById('customStickerGalleryContainer');
            const gridEl = document.getElementById('customStickerGrid');

            const total = customStickersList.length;
            if (countBadge) countBadge.textContent = `目前圖庫：${total} / ${MAX_CUSTOM_STICKERS} 個（已存於 IndexedDB 大容量空間）`;
            if (clearAllBtn) clearAllBtn.style.display = total > 0 ? 'inline-flex' : 'none';
            if (!galleryContainer || !gridEl) return;

            if (total === 0) {
                galleryContainer.style.display = 'none';
                gridEl.innerHTML = '';
                return;
            }

            galleryContainer.style.display = 'flex';
            gridEl.innerHTML = '';
            const currentSeqText = themeSettings.customParticlesText || '';

            customStickersList.forEach((stk, idx) => {
                const token = `[img:sticker_${stk.id}]`;
                const isInSeq = currentSeqText.includes(token);
                const itemScale = Math.max(40, Math.min(300, parseInt(stk.sizeScale, 10) || 100));

                const card = document.createElement('div');
                card.className = 'sticker-thumb-card' + (isInSeq ? ' is-in-sequence' : '');
                card.title = `${stk.name || ('去背貼圖 #' + (idx + 1))}（點擊加入飄落序列）`;
                card.onclick = () => appendCustomParticle(token);

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'sticker-thumb-del';
                delBtn.title = '刪除此去背圖案';
                delBtn.innerHTML = '&times;';
                delBtn.onclick = (e) => { e.stopPropagation(); deleteSingleCustomSticker(stk.id); };

                const img = document.createElement('img');
                img.className = 'sticker-thumb-img';
                img.src = stk.dataUrl;
                img.alt = stk.name || `去背貼圖 #${idx + 1}`;

                const scaleRow = document.createElement('div');
                scaleRow.className = 'sticker-thumb-scale-row';
                scaleRow.onclick = (e) => e.stopPropagation();

                const minusBtn = document.createElement('button');
                minusBtn.type = 'button';
                minusBtn.className = 'sticker-scale-mini-btn';
                minusBtn.textContent = '-';
                minusBtn.onclick = () => adjustSingleStickerScale(stk.id, -15);

                const scaleVal = document.createElement('span');
                scaleVal.textContent = `${itemScale}%`;

                const plusBtn = document.createElement('button');
                plusBtn.type = 'button';
                plusBtn.className = 'sticker-scale-mini-btn';
                plusBtn.textContent = '+';
                plusBtn.onclick = () => adjustSingleStickerScale(stk.id, 15);

                scaleRow.appendChild(minusBtn);
                scaleRow.appendChild(scaleVal);
                scaleRow.appendChild(plusBtn);

                const isAnimStk = !!(stk.isAnimated || /^data:image\/gif/i.test(stk.dataUrl || ''));
                if (isAnimStk) {
                    const animBadge = document.createElement('span');
                    animBadge.className = 'sticker-thumb-anim-badge';
                    animBadge.textContent = /^data:image\/gif/i.test(stk.dataUrl || '') ? 'GIF' : '動態';
                    card.appendChild(animBadge);
                }
                card.appendChild(delBtn);
                card.appendChild(img);
                card.appendChild(scaleRow);
                gridEl.appendChild(card);
            });
        }

        function applyActiveTheme() {
            let activeKey = 'classic_blueprint';
            if (themeSettings.autoSeason) {
                if (themeSettings.previewKey && themeSettings.previewKey !== 'today' && SEASON_FESTIVAL_THEMES[themeSettings.previewKey]) {
                    activeKey = themeSettings.previewKey;
                } else {
                    activeKey = detectTaiwanSeasonOrFestival(new Date());
                }
            } else {
                activeKey = SEASON_FESTIVAL_THEMES[themeSettings.manualPreset] ? themeSettings.manualPreset : 'classic_blueprint';
            }

            currentResolvedThemeKey = activeKey;
            const theme = SEASON_FESTIVAL_THEMES[activeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            const root = document.documentElement;

            root.style.setProperty('--bg-blueprint', theme.bgBlueprint);
            root.style.setProperty('--bg-cards-section', theme.bgCards);
            root.style.setProperty('--card-surface', theme.cardSurface);
            root.style.setProperty('--grid-line', theme.gridLine);
            root.style.setProperty('--axis-line', theme.axisLine);
            root.style.setProperty('--sage-dark', theme.sageDark);
            root.style.setProperty('--sage-muted', theme.sageMuted);
            root.style.setProperty('--coffee-accent', theme.coffeeAccent);
            root.style.setProperty('--coffee-line', theme.coffeeLine);
            root.style.setProperty('--amber-accent', theme.amberAccent);
            root.style.setProperty('--text-title', theme.textTitle);
            root.style.setProperty('--text-body', theme.textBody);
            root.style.setProperty('--text-mono', theme.textMono);
            root.style.setProperty('--border-soft', theme.borderSoft);

            const parsedPOpacity = parseInt(themeSettings.particleOpacity, 10);
            const pOpacity = Math.max(0.01, Math.min(0.99, (isNaN(parsedPOpacity) ? 24 : parsedPOpacity) / 100));
            root.style.setProperty('--ambience-opacity', pOpacity.toFixed(2));

            const stickerScalePct = Math.max(40, Math.min(300, parseInt(themeSettings.customStickerScale, 10) || 100));
            root.style.setProperty('--custom-sticker-scale', (stickerScalePct / 100).toFixed(2));

            document.body.classList.toggle('theme-deep-forest', !!theme.isDark);
            document.body.classList.toggle('theme-shinchan-pajama', activeKey === 'shinchan_pajama');
            document.body.classList.toggle('theme-shinchan-kasukabe', activeKey === 'shinchan_kasukabe');

            const parsedFogPct = parseInt(themeSettings.customBgOpacity, 10);
            const clampedFogPct = isNaN(parsedFogPct) ? 84 : Math.max(1, Math.min(99, parsedFogPct));
            root.style.setProperty('--custom-bg-overlay', `${theme.overlayRgba}${(clampedFogPct / 100).toFixed(2)})`);

            if (themeSettings.customBgImage) {
                root.style.setProperty('--custom-bg-image', `url("${themeSettings.customBgImage}")`);
                document.body.classList.add('has-custom-bg-image');
            } else {
                root.style.setProperty('--custom-bg-image', 'none');
                document.body.classList.remove('has-custom-bg-image');
            }

            applyLevel2VisualSettings();
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.applyAppearance === 'function') {
                window.HeroTickerEngine.applyAppearance(themeSettings.heroTickerTint || 'smoke', themeSettings.heroTickerAnim || 'type');
            }
            if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.applySettings === 'function') {
                window.HeroMarketTickerEngine.applySettings(themeSettings.heroTickerTint || 'smoke', themeSettings.heroMarketTickerEnabled !== false, themeSettings.heroMarketPollSec ?? 30);
            }
            if (typeof applyHeroTickerFontSize === 'function') {
                applyHeroTickerFontSize(themeSettings.heroTickerFontSize || 'md');
            }
            if (window.HeroTopDragManager && typeof window.HeroTopDragManager.applySavedPositions === 'function') {
                window.HeroTopDragManager.applySavedPositions();
            }

            const suffix = themeSettings.autoSeason
                ? (themeSettings.previewKey !== 'today' ? ' (預覽)' : ' · 自動')
                : ' · 自訂';
            const heroIcon = document.getElementById('heroSeasonIcon');
            const heroText = document.getElementById('heroSeasonText');
            const gmbIcon = document.getElementById('gmbSeasonIcon');
            const gmbLabel = document.getElementById('gmbSeasonLabel');
            const refTag = document.getElementById('heroRefTag');

            if (heroIcon) heroIcon.textContent = theme.icon;
            if (heroText) heroText.textContent = `${theme.label}${suffix}`;
            if (gmbIcon) gmbIcon.textContent = theme.icon;
            if (gmbLabel) gmbLabel.textContent = theme.label;
            if (refTag) refTag.textContent = `REF // ${new Date().getFullYear()}`;

            renderAmbienceParticles(theme);
            syncThemeModalUI();

            // 若頭像外框設為「跟隨季節節慶」，切換或預覽節慶主題時即時同步外框
            const curProf = (typeof getActiveProfileObj === 'function') ? getActiveProfileObj() : null;
            if (curProf && curProf.avatarFrame === 'auto_season' && typeof renderAvatarVisual === 'function') {
                const acc = curProf.accentColor || DEFAULT_ACCENT_COLOR;
                const isUnl = isSessionVerifiedUnlocked();
                renderAvatarVisual(document.getElementById('profileAvatarCircle'), curProf.name, curProf.avatarDataUrl || null, acc, isUnl, 'auto_season');
                renderAvatarVisual(document.getElementById('gmbAvatarCircle'), curProf.name, curProf.avatarDataUrl || null, acc, false, 'auto_season');
            }
        }

        function switchThemeModalTab(tabKey) {
            const validTabs = ['season', 'particles', 'cards_style', 'edge_dock'];
            const target = validTabs.includes(tabKey) ? tabKey : 'season';
            document.querySelectorAll('.theme-tab-btn').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-theme-tab') === target);
            });
            document.querySelectorAll('#themeSettingsModal .theme-tab-panel').forEach(panel => {
                panel.classList.toggle('active', panel.id === `themeTabPanel_${target}`);
            });
            if (window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx('click');
        }

        function syncThemeModalUI() {
            const autoCb = document.getElementById('themeAutoSeasonCheckbox');
            const previewRow = document.getElementById('seasonPreviewRow');
            const previewSel = document.getElementById('seasonPreviewSelect');
            const removeBgBtn = document.getElementById('btnRemoveCustomBg');
            const opacityRange = document.getElementById('customBgOpacityRange');
            const opacityText = document.getElementById('customBgOpacityText');
            const pCountRange = document.getElementById('particleCountRange');
            const pCountText = document.getElementById('particleCountText');
            const pOpacityRange = document.getElementById('particleOpacityRange');
            const pOpacityText = document.getElementById('particleOpacityText');
            const speedRange = document.getElementById('animationSpeedRange');
            const speedText = document.getElementById('animationSpeedText');
            const burstCb = document.getElementById('transitionBurstCheckbox');
            const extendCb = document.getElementById('extendToCardsCheckbox');
            const btnParticlesAuto = document.getElementById('btnParticlesAuto');
            const btnParticlesCustom = document.getElementById('btnParticlesCustom');
            const customEditorWrap = document.getElementById('customParticlesEditorWrap');
            const customParticlesInput = document.getElementById('customParticlesInput');
            const stickerScaleRange = document.getElementById('customStickerScaleRange');
            const stickerScaleText = document.getElementById('customStickerScaleText');

            if (autoCb) autoCb.checked = !!themeSettings.autoSeason;
            if (previewRow) previewRow.style.opacity = themeSettings.autoSeason ? '1' : '0.45';
            if (previewSel) {
                previewSel.disabled = !themeSettings.autoSeason;
                previewSel.value = themeSettings.previewKey || 'today';
            }

            const countVal = Math.max(0, Math.min(99, parseInt(themeSettings.particleCount, 10) ?? 12));
            if (pCountRange) pCountRange.value = countVal;
            if (pCountText) pCountText.textContent = countVal === 0 ? '已關閉' : `${countVal} 個`;

            const parsedPOpVal = parseInt(themeSettings.particleOpacity, 10);
            const pOpVal = Math.max(1, Math.min(99, isNaN(parsedPOpVal) ? 24 : parsedPOpVal));
            if (pOpacityRange) pOpacityRange.value = pOpVal;
            if (pOpacityText) pOpacityText.textContent = `${pOpVal}%`;

            const speedVal = Math.max(30, Math.min(300, parseInt(themeSettings.animationSpeed, 10) || 100));
            if (speedRange) speedRange.value = speedVal;
            if (speedText) speedText.textContent = `${(speedVal / 100).toFixed(1)}x`;

            const stickerScaleVal = Math.max(40, Math.min(300, parseInt(themeSettings.customStickerScale, 10) || 100));
            if (stickerScaleRange) stickerScaleRange.value = stickerScaleVal;
            if (stickerScaleText) stickerScaleText.textContent = `${stickerScaleVal}%`;

            const activeAnimMode = VALID_ANIMATION_MODES.includes(themeSettings.animationMode) ? themeSettings.animationMode : 'fall';
            document.querySelectorAll('[data-anim-mode]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-anim-mode') === activeAnimMode);
            });

            const activeTransMode = VALID_TRANSITION_MODES.includes(themeSettings.transitionMode) ? themeSettings.transitionMode : 'fade';
            document.querySelectorAll('[data-trans-mode]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-trans-mode') === activeTransMode);
            });

            if (burstCb) burstCb.checked = themeSettings.transitionBurst !== false;
            if (extendCb) extendCb.checked = themeSettings.extendToCards !== false;

            const isCustomParticles = themeSettings.customParticleMode === 'custom';
            if (btnParticlesAuto) btnParticlesAuto.classList.toggle('active', !isCustomParticles);
            if (btnParticlesCustom) btnParticlesCustom.classList.toggle('active', isCustomParticles);
            if (customEditorWrap) customEditorWrap.style.display = isCustomParticles ? 'flex' : 'none';
            if (customParticlesInput && document.activeElement !== customParticlesInput) {
                customParticlesInput.value = themeSettings.customParticlesText || '';
            }

            renderCustomStickerGallery();

            document.querySelectorAll('#manualThemePresetsGrid .theme-preset-card').forEach(card => {
                const key = card.getAttribute('data-preset');
                card.classList.toggle('active', !themeSettings.autoSeason && themeSettings.manualPreset === key);
            });

            if (removeBgBtn) removeBgBtn.style.display = themeSettings.customBgImage ? 'inline-flex' : 'none';
            const parsedFogPct = parseInt(themeSettings.customBgOpacity, 10);
            const clampedFogPct = isNaN(parsedFogPct) ? 84 : Math.max(1, Math.min(99, parsedFogPct));
            if (opacityRange) opacityRange.value = clampedFogPct;
            if (opacityText) opacityText.textContent = `${clampedFogPct}%`;

            // 同步帳號綁定橫幅
            const currentAcc = getActiveProfileObj();
            const isAccUnlocked = isSessionVerifiedUnlocked();
            const globalAccLabel = document.getElementById('themeGlobalAccountLabel');
            if (globalAccLabel) {
                globalAccLabel.textContent = (currentAcc && isAccUnlocked)
                    ? `目前綁定帳號：【${currentAcc.name}】｜全部主題、特效、卡片與側邊設定皆獨立保存`
                    : '未解鎖預覽模式｜解鎖帳號後，全部設定將自動綁定個人帳號並隨備份保存';
            }

            // 同步第二層卡片風格頁籤 UI
            const bgPat = themeSettings.level2BgPattern || 'aurora';
            const cardSt = themeSettings.cardStyle || 'classic';
            const cardDen = themeSettings.cardDensity || 'comfortable';
            const wmMode = themeSettings.watermarkMode || (themeSettings.personalWatermark === false ? 'off' : 'corner');

            document.querySelectorAll('[data-l2-bg]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-l2-bg') === bgPat);
            });
            document.querySelectorAll('[data-card-style]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-card-style') === cardSt);
            });
            document.querySelectorAll('[data-card-density]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-card-density') === cardDen);
            });
            document.querySelectorAll('[data-wm-mode]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-wm-mode') === wmMode);
            });

            const extWrap = document.getElementById('l2ExtendBgSlidersWrap');
            if (extWrap) extWrap.style.display = (bgPat === 'extend_bg') ? 'flex' : 'none';
            const blurVal = Math.max(0, Math.min(28, parseInt(themeSettings.l2ExtBgBlur, 10) ?? 14));
            const ovVal = Math.max(20, Math.min(92, parseInt(themeSettings.l2ExtBgOverlay, 10) ?? 72));
            const blurEl = document.getElementById('l2ExtBgBlurRange');
            const blurTx = document.getElementById('l2ExtBgBlurText');
            const ovEl = document.getElementById('l2ExtBgOverlayRange');
            const ovTx = document.getElementById('l2ExtBgOverlayText');
            if (blurEl) blurEl.value = blurVal;
            if (blurTx) blurTx.textContent = `${blurVal}px`;
            if (ovEl) ovEl.value = ovVal;
            if (ovTx) ovTx.textContent = `${ovVal}%`;

            const wmInput = document.getElementById('l2CustomWatermarkInput');
            if (wmInput && document.activeElement !== wmInput) {
                wmInput.value = themeSettings.customWatermarkText || '';
            }

            const cbMap = {
                l2CardSpotlightCheckbox: themeSettings.cardSpotlight !== false,
                l2CardSheenCheckbox: themeSettings.cardSheen !== false,
                l2CardStaggerCheckbox: themeSettings.cardStaggerAnim !== false,
                l2AccentSyncCheckbox: themeSettings.accentSync !== false,
                l2PersonalGreetingCheckbox: themeSettings.personalGreeting !== false,
                l2StatusDotCheckbox: themeSettings.showModuleStatusDot !== false
            };
            Object.entries(cbMap).forEach(([id, val]) => {
                const el = document.getElementById(id);
                if (el) el.checked = val;
            });

            const activeTickerTint = ['smoke', 'amber', 'sage', 'indigo'].includes(themeSettings.heroTickerTint) ? themeSettings.heroTickerTint : 'smoke';
            document.querySelectorAll('[data-hero-ticker-tint]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-hero-ticker-tint') === activeTickerTint);
            });
            const activeTickerAnim = ['type', 'flip', 'glide', 'cube', 'depth'].includes(themeSettings.heroTickerAnim) ? themeSettings.heroTickerAnim : 'type';
            document.querySelectorAll('[data-hero-ticker-anim]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-hero-ticker-anim') === activeTickerAnim);
            });
            const mktCb = document.getElementById('themeHeroMarketEnabledCheckbox');
            if (mktCb) mktCb.checked = themeSettings.heroMarketTickerEnabled !== false;
            const activeMktPoll = [0, 30, 60, 180, 300].includes(parseInt(themeSettings.heroMarketPollSec, 10)) ? String(parseInt(themeSettings.heroMarketPollSec, 10)) : '30';
            document.querySelectorAll('[data-hero-market-poll]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-hero-market-poll') === activeMktPoll);
            });
            const autoNightCb = document.getElementById('themeHeroMarketAutoNightChk');
            if (autoNightCb) autoNightCb.checked = themeSettings.heroMarketAutoNightSwitch !== false;
            if (typeof renderHeroGlobalMarketPicker === 'function') renderHeroGlobalMarketPicker();
            const activeTkFs = ['sm', 'md', 'lg', 'xl'].includes(themeSettings.heroTickerFontSize) ? themeSettings.heroTickerFontSize : 'md';
            document.querySelectorAll('[data-hero-ticker-fs]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-hero-ticker-fs') === activeTkFs);
            });

            const activeStay = [3, 5, 6.5, 8].includes(Number(themeSettings.heroTickerStaySec)) ? Number(themeSettings.heroTickerStaySec) : 6.5;
            document.querySelectorAll('[data-hero-ticker-stay]').forEach(btn => {
                btn.classList.toggle('active', Number(btn.getAttribute('data-hero-ticker-stay')) === activeStay);
            });
            const stayBadge = document.getElementById('heroTickerStayBadge');
            if (stayBadge) stayBadge.textContent = `停留 ${activeStay} 秒 · 純 GPU 零負擔`;

            const activeWrap = themeSettings.heroTickerWrapMode === 'single' ? 'single' : 'auto';
            document.querySelectorAll('[data-hero-ticker-wrap]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-hero-ticker-wrap') === activeWrap);
            });

            const ambBtn = document.getElementById('btnHeroAmbientMode');
            if (ambBtn) ambBtn.classList.toggle('active', !!themeSettings.heroTickerAmbientMode);
            const privBtn = document.getElementById('btnHeroPrivacyMask');
            if (privBtn) privBtn.classList.toggle('active', !!themeSettings.heroTickerPrivacyMask);

            const tkItems = Object.assign({ due: true, fill: true, cash: true, pace: true, flow: true, asset: true, custom: true, topMover: true }, themeSettings.heroTickerItems || {});
            document.querySelectorAll('[data-hero-tk-item]').forEach(cb => {
                const k = cb.getAttribute('data-hero-tk-item');
                cb.checked = tkItems[k] !== false;
            });
            const qArea = document.getElementById('heroTickerCustomQuotesInput');
            if (qArea && document.activeElement !== qArea) {
                qArea.value = String(themeSettings.heroTickerCustomQuotes || '');
            }

            applyHeroTickerV4Prefs();
            if (typeof syncMultiScreenModalUI === 'function') syncMultiScreenModalUI();
            applyEdgeDockSettings();
            syncHeroStyleEditorUI();
        }

        function handleHeroTickerTintChange(tint) {
            const validTints = ['smoke', 'amber', 'sage', 'indigo'];
            themeSettings.heroTickerTint = validTints.includes(tint) ? tint : 'smoke';
            saveThemeSettings();
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.applyAppearance === 'function') {
                window.HeroTickerEngine.applyAppearance(themeSettings.heroTickerTint, themeSettings.heroTickerAnim || 'type');
            }
            if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.applySettings === 'function') {
                window.HeroMarketTickerEngine.applySettings(themeSettings.heroTickerTint, themeSettings.heroMarketTickerEnabled !== false, themeSettings.heroMarketPollSec ?? 30);
            }
            if (window.FlowMultiScreenEngine && typeof window.FlowMultiScreenEngine.broadcastSnapshot === 'function') {
                window.FlowMultiScreenEngine.broadcastSnapshot();
            }
            syncThemeModalUI();
        }

        function handleHeroTickerAnimChange(anim) {
            const validAnims = ['type', 'flip', 'glide', 'cube', 'depth'];
            themeSettings.heroTickerAnim = validAnims.includes(anim) ? anim : 'type';
            saveThemeSettings();
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.applyAppearance === 'function') {
                window.HeroTickerEngine.applyAppearance(themeSettings.heroTickerTint || 'smoke', themeSettings.heroTickerAnim);
            }
            syncThemeModalUI();
        }

        function handleHeroMarketEnabledChange(checked) {
            themeSettings.heroMarketTickerEnabled = !!checked;
            saveThemeSettings();
            if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.applySettings === 'function') {
                window.HeroMarketTickerEngine.applySettings(themeSettings.heroTickerTint || 'smoke', themeSettings.heroMarketTickerEnabled, themeSettings.heroMarketPollSec ?? 30);
            }
            syncThemeModalUI();
        }

        const HERO_GLOBAL_MARKET_DEFS = [
            { id: 'TAIEX',   label: '台股加權', short: '加權',     group: '台灣', decimals: 0 },
            { id: 'TXF',     label: '台指期夜盤', short: '台指期', group: '台灣', decimals: 0, isFutures: true },
            { id: 'NQ=F',    label: '小那指(24H)', short: '小那指', group: '美股', decimals: 1, isGlobal: true },
            { id: 'ES=F',    label: '小標普(24H)', short: '小標普', group: '美股', decimals: 1, isGlobal: true },
            { id: 'YM=F',    label: '小道瓊(24H)', short: '小道瓊', group: '美股', decimals: 0, isGlobal: true },
            { id: '^SOX',    label: '費城半導體', short: '費半',   group: '美股', decimals: 1, isGlobal: true },
            { id: 'SPY',     label: 'SPY (23H)',  short: 'SPY',    group: '美股', decimals: 2, isGlobal: true },
            { id: 'QQQ',     label: 'QQQ (23H)',  short: 'QQQ',    group: '美股', decimals: 2, isGlobal: true },
            { id: 'TSM',     label: '台積ADR(23H)', short: '台積ADR', group: '美股', decimals: 2, isGlobal: true },
            { id: '^N225',   label: '日經225',    short: '日經',   group: '國際', decimals: 0, isGlobal: true },
            { id: '^KS11',   label: '韓國KOSPI',  short: '韓股',   group: '國際', decimals: 1, isGlobal: true },
            { id: '^HSI',    label: '香港恆生',   short: '恆生',   group: '國際', decimals: 0, isGlobal: true },
            { id: '^GDAXI',  label: '德國DAX',    short: '德指',   group: '國際', decimals: 0, isGlobal: true },
            { id: 'TWD=X',   label: '美元台幣',   short: '美元/台', group: '商品', decimals: 3, isGlobal: true },
            { id: 'GC=F',    label: '黃金期貨',   short: '黃金期', group: '商品', decimals: 1, isGlobal: true },
            { id: 'BTC-USD', label: '比特幣(24/7)', short: 'BTC',  group: '商品', decimals: 0, isGlobal: true }
        ];

        function getEnabledHeroGlobalMarkets() {
            const raw = Array.isArray(themeSettings.heroMarketGlobalSymbols)
                ? themeSettings.heroMarketGlobalSymbols
                : ['TAIEX', 'TXF', 'NQ=F', 'ES=F', '^SOX', 'TSM', '^N225'];
            const validIds = new Set(HERO_GLOBAL_MARKET_DEFS.map(d => d.id));
            const filtered = raw.filter(id => validIds.has(id));
            return filtered.length ? filtered : ['TAIEX'];
        }

        function renderHeroGlobalMarketPicker() {
            const box = document.getElementById('heroGlobalMarketPicker');
            if (!box) return;
            const enabledSet = new Set(getEnabledHeroGlobalMarkets());
            box.innerHTML = HERO_GLOBAL_MARKET_DEFS.map(d => {
                const active = enabledSet.has(d.id);
                return `<button type="button" class="ambience-mode-btn${active ? ' active' : ''}" style="padding:3px 9px; font-size:11px;" onclick="toggleHeroGlobalMarketSymbol('${d.id}')">${active ? '✓ ' : ''}${d.label}</button>`;
            }).join('');
        }

        function toggleHeroGlobalMarketSymbol(symId) {
            const cur = getEnabledHeroGlobalMarkets();
            const idx = cur.indexOf(symId);
            if (idx >= 0) {
                if (cur.length <= 1) return; // 至少保留 1 個市場
                cur.splice(idx, 1);
            } else {
                cur.push(symId);
            }
            themeSettings.heroMarketGlobalSymbols = cur;
            saveThemeSettings();
            renderHeroGlobalMarketPicker();
            if (window.HeroMarketTickerEngine) {
                window.HeroMarketTickerEngine.refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
                window.HeroMarketTickerEngine.pollNow(false);
            }
        }

        function applyHeroGlobalMarketPreset(preset) {
            if (preset === 'all') themeSettings.heroMarketGlobalSymbols = HERO_GLOBAL_MARKET_DEFS.map(d => d.id);
            else if (preset === 'tw') themeSettings.heroMarketGlobalSymbols = ['TAIEX', 'TXF'];
            else themeSettings.heroMarketGlobalSymbols = ['TAIEX', 'TXF', 'NQ=F', 'ES=F', '^SOX', 'TSM', '^N225'];
            saveThemeSettings();
            renderHeroGlobalMarketPicker();
            if (window.HeroMarketTickerEngine) {
                window.HeroMarketTickerEngine.refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
                window.HeroMarketTickerEngine.pollNow(false);
            }
        }

        function handleHeroMarketAutoNightChange(checked) {
            themeSettings.heroMarketAutoNightSwitch = !!checked;
            saveThemeSettings();
            if (window.HeroMarketTickerEngine) {
                window.HeroMarketTickerEngine.refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
            }
        }

        function handleHeroMarketPollChange(sec) {
            const valid = [0, 30, 60, 180, 300];
            const n = parseInt(sec, 10);
            themeSettings.heroMarketPollSec = valid.includes(n) ? n : 30;
            saveThemeSettings();
            if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.applySettings === 'function') {
                window.HeroMarketTickerEngine.applySettings(themeSettings.heroTickerTint || 'smoke', themeSettings.heroMarketTickerEnabled !== false, themeSettings.heroMarketPollSec);
            }
            syncThemeModalUI();
        }

        function applyHeroTickerFontSize(sizeKey) {
            const map = { sm: '12.5px', md: '14px', lg: '15.5px', xl: '17px' };
            const mobMap = { sm: '12px', md: '13px', lg: '14.5px', xl: '15.5px' };
            const finWMap = { sm: '680px', md: '780px', lg: '880px', xl: '960px' };
            const mktWMap = { sm: '740px', md: '840px', lg: '940px', xl: '1040px' };
            const k = map[sizeKey] ? sizeKey : 'md';
            document.documentElement.style.setProperty('--hero-tk-fs', map[k]);
            document.documentElement.style.setProperty('--hero-tk-fs-mob', mobMap[k]);
            document.documentElement.style.setProperty('--hero-fin-w', finWMap[k]);
            document.documentElement.style.setProperty('--hero-mkt-w', mktWMap[k]);
            if (window.HeroTopDragManager && typeof window.HeroTopDragManager.applySavedPositions === 'function') {
                requestAnimationFrame(() => window.HeroTopDragManager.applySavedPositions());
            }
        }

        function handleHeroTickerFontSizeChange(sizeKey) {
            const valid = ['sm', 'md', 'lg', 'xl'];
            themeSettings.heroTickerFontSize = valid.includes(sizeKey) ? sizeKey : 'md';
            saveThemeSettings();
            applyHeroTickerFontSize(themeSettings.heroTickerFontSize);
            syncThemeModalUI();
        }

        function resetHeroTickersPosition() {
            themeSettings.heroTickerPos = null;
            themeSettings.heroMarketPos = null;
            themeSettings.heroTickerMobY = null;
            themeSettings.heroMarketMobY = null;
            saveThemeSettings();
            if (window.HeroTopDragManager && typeof window.HeroTopDragManager.applySavedPositions === 'function') {
                window.HeroTopDragManager.applySavedPositions();
            }
        }

        // ====== 雙引擎螢幕防休眠管理（Desktop + iPadOS / iOS Safari & Standalone PWA） ======
        window.FlowWakeLockManager = (function() {
            const TINY_MP4_DATA_URI = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMrbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAlV0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAAAAABAAAAAAHNbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABeG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAThzdGJsAAAAuHN0c2QAAAAAAAAAAQAAAKhhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM1OS4zNy4xMDAgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALmF2Y0MBQsAe/+EAFmdCwB7ZHsBEAAADAAQAAAMACDxYuSABAAVoy4PLIAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAApAAAAKQAAAABhzdHRzAAAAAAAAAAEAAAACAABAAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAACAAAAAQAAABxzdHN6AAAAAAAAAAAAAAACAAAChgAAAAoAAAAUc3RjbwAAAAAAAAABAAADWwAAAGJ1ZHRhAAAAWm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALWlsc3QAAAAlqXRvbwAAAB1kYXRhAAAAAQAAAABMYXZmNTkuMjcuMTAwAAAACGZyZWUAAAKYbWRhdAAAAnAGBf//bNxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjQgcjMwOTUgYmFlZTQwMCAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjIgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0zIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDE6MHgxMTEgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTI1MCBrZXlpbnRfbWluPTEgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAAOZYiEBb///w9FAAFPf4AAAAAGQZo4CvqA';
            let _wanted = false;
            let _sentinel = null;
            let _videoEl = null;
            let _videoActive = false;
            let _gestureArmed = false;

            function isAppleTouchDevice() {
                const ua = navigator.userAgent || '';
                const plat = navigator.platform || '';
                return /iPad|iPhone|iPod/i.test(ua) || (plat === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
            }

            function isStandalonePWA() {
                return !!(window.navigator && window.navigator.standalone) ||
                    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
            }

            function ensureVideoEl() {
                if (_videoEl && document.body && document.body.contains(_videoEl)) return _videoEl;
                const v = document.createElement('video');
                v.id = 'flowWakeLockVideo';
                v.setAttribute('playsinline', '');
                v.setAttribute('webkit-playsinline', '');
                v.setAttribute('muted', '');
                v.setAttribute('loop', '');
                v.setAttribute('disablepictureinpicture', '');
                v.setAttribute('disableremoteplayback', '');
                v.setAttribute('aria-hidden', 'true');
                v.playsInline = true;
                v.muted = true;
                v.loop = true;
                v.preload = 'auto';
                v.src = TINY_MP4_DATA_URI;
                v.style.cssText = 'position:fixed;right:0;bottom:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;';
                (document.body || document.documentElement).appendChild(v);
                _videoEl = v;
                return v;
            }

            function updateHintText() {
                const hint = document.getElementById('heroAmbientHint');
                if (!hint) return;
                if (!_wanted) {
                    hint.textContent = '純粹桌布模式 · 點擊背景空白處或按 Esc 還原封面';
                    return;
                }
                const locked = !!(_sentinel || _videoActive);
                if (locked) {
                    hint.textContent = '純粹桌布模式 · ☀️ 螢幕防休眠已啟動 · 點擊背景空白處或按 Esc 還原';
                } else {
                    hint.textContent = '純粹桌布模式 · 輕點螢幕任意處可啟用螢幕防休眠';
                }
            }

            function armUserGestureRetry() {
                if (_gestureArmed) return;
                _gestureArmed = true;
                const onGesture = () => {
                    _gestureArmed = false;
                    document.removeEventListener('pointerdown', onGesture, true);
                    document.removeEventListener('touchstart', onGesture, true);
                    document.removeEventListener('keydown', onGesture, true);
                    if (_wanted) enable(true);
                };
                document.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
                document.addEventListener('touchstart', onGesture, { capture: true, passive: true });
                document.addEventListener('keydown', onGesture, { capture: true, passive: true });
            }

            function startVideoKeepAwake() {
                try {
                    const v = ensureVideoEl();
                    v.muted = true;
                    const p = v.play();
                    if (p && typeof p.then === 'function') {
                        p.then(() => {
                            _videoActive = true;
                            updateHintText();
                        }).catch(() => {
                            _videoActive = false;
                            if (_wanted) armUserGestureRetry();
                            updateHintText();
                        });
                    } else {
                        _videoActive = !v.paused;
                        updateHintText();
                    }
                } catch (_) {
                    _videoActive = false;
                }
            }

            function stopVideoKeepAwake() {
                _videoActive = false;
                if (_videoEl) {
                    try {
                        _videoEl.pause();
                        _videoEl.currentTime = 0;
                    } catch (_) {}
                }
            }

            function requestNativeWakeLock(useVideoAlso) {
                if (!('wakeLock' in navigator) || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
                    if (!useVideoAlso) startVideoKeepAwake();
                    return;
                }
                if (_sentinel) {
                    updateHintText();
                    return;
                }
                navigator.wakeLock.request('screen').then((sentinel) => {
                    if (!_wanted) {
                        try { sentinel.release(); } catch (_) {}
                        return;
                    }
                    _sentinel = sentinel;
                    sentinel.addEventListener('release', () => {
                        if (_sentinel === sentinel) _sentinel = null;
                        updateHintText();
                    });
                    updateHintText();
                }).catch(() => {
                    _sentinel = null;
                    if (!useVideoAlso) startVideoKeepAwake();
                    if (_wanted) armUserGestureRetry();
                    updateHintText();
                });
            }

            function enable(fromUserGesture) {
                _wanted = true;
                const appleTouch = isAppleTouchDevice();
                // iPadOS / iOS（含加入主畫面 PWA）同時啟用原生 Wake Lock 與微型靜音影片雙重防休眠
                const useVideoAlso = appleTouch || isStandalonePWA();
                if (useVideoAlso) {
                    startVideoKeepAwake();
                }
                requestNativeWakeLock(useVideoAlso);
                if (!fromUserGesture && !_sentinel && !_videoActive) {
                    armUserGestureRetry();
                }
                updateHintText();
            }

            function disable() {
                _wanted = false;
                if (_sentinel) {
                    const s = _sentinel;
                    _sentinel = null;
                    try { s.release(); } catch (_) {}
                }
                stopVideoKeepAwake();
                updateHintText();
            }

            function handleVisibilityRestore() {
                if (document.visibilityState === 'visible' && _wanted) {
                    enable(false);
                }
            }

            document.addEventListener('visibilitychange', handleVisibilityRestore);
            window.addEventListener('pageshow', handleVisibilityRestore);

            return {
                enable,
                disable,
                isActive: () => !!(_wanted && (_sentinel || _videoActive)),
                isWanted: () => _wanted,
                getStatus: () => ({
                    wanted: _wanted,
                    nativeLock: !!_sentinel,
                    videoFallback: !!_videoActive,
                    appleTouch: isAppleTouchDevice(),
                    standalone: isStandalonePWA()
                })
            };
        })();

        let _heroAmbientHintTimer = null;
        function applyHeroTickerV4Prefs() {
            const wrapMode = themeSettings.heroTickerWrapMode === 'single' ? 'single' : 'auto';
            document.body.classList.toggle('ht-wrap-auto', wrapMode === 'auto');
            const isAmb = !!themeSettings.heroTickerAmbientMode && !document.body.classList.contains('view-modules-active');
            document.body.classList.toggle('hero-ambient-mode', isAmb);
            if (window.FlowWakeLockManager) {
                if (isAmb) {
                    if (!window.FlowWakeLockManager.isWanted()) window.FlowWakeLockManager.enable(false);
                } else {
                    if (window.FlowWakeLockManager.isWanted()) window.FlowWakeLockManager.disable();
                }
            }
        }

        function setHeroAmbientMode(enabled, persist = true) {
            const next = !!enabled;
            themeSettings.heroTickerAmbientMode = next;
            if (persist) saveThemeSettings();
            if (window.FlowWakeLockManager) {
                if (next && !document.body.classList.contains('view-modules-active')) {
                    window.FlowWakeLockManager.enable(true);
                } else {
                    window.FlowWakeLockManager.disable();
                }
            }
            applyHeroTickerV4Prefs();
            const hint = document.getElementById('heroAmbientHint');
            if (hint) {
                if (_heroAmbientHintTimer) { clearTimeout(_heroAmbientHintTimer); _heroAmbientHintTimer = null; }
                if (next) {
                    hint.classList.add('is-visible');
                    _heroAmbientHintTimer = setTimeout(() => hint.classList.remove('is-visible'), 3600);
                } else {
                    hint.classList.remove('is-visible');
                }
            }
            if (next) {
                if (typeof closeHeroTypoModal === 'function') closeHeroTypoModal();
                if (typeof closeEdgeDockPanel === 'function') closeEdgeDockPanel();
            }
            const ambBtn = document.getElementById('btnHeroAmbientMode');
            if (ambBtn) ambBtn.classList.toggle('active', next);
            const cornerBtn = document.getElementById('heroAmbientCornerBtn');
            if (cornerBtn) cornerBtn.classList.toggle('is-active', next);
            if (window.FlowMultiScreenEngine && typeof window.FlowMultiScreenEngine.broadcastAmbient === 'function') {
                window.FlowMultiScreenEngine.broadcastAmbient(next);
            }
        }

        function toggleHeroAmbientMode() {
            setHeroAmbientMode(!themeSettings.heroTickerAmbientMode, true);
        }

        function toggleHeroPrivacyMask() {
            themeSettings.heroTickerPrivacyMask = !themeSettings.heroTickerPrivacyMask;
            saveThemeSettings();
            const privBtn = document.getElementById('btnHeroPrivacyMask');
            if (privBtn) privBtn.classList.toggle('active', !!themeSettings.heroTickerPrivacyMask);
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.refresh === 'function') {
                window.HeroTickerEngine.refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
            }
            if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.refresh === 'function') {
                window.HeroMarketTickerEngine.refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
            }
            if (window.FlowMultiScreenEngine && typeof window.FlowMultiScreenEngine.broadcastSnapshot === 'function') {
                window.FlowMultiScreenEngine.broadcastSnapshot();
            }
        }

        function handleHeroTickerStayChange(sec) {
            const valid = [3, 5, 6.5, 8];
            const n = Number(sec);
            themeSettings.heroTickerStaySec = valid.includes(n) ? n : 6.5;
            saveThemeSettings();
            syncThemeModalUI();
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.refresh === 'function') {
                window.HeroTickerEngine.refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
            }
            if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.refresh === 'function') {
                window.HeroMarketTickerEngine.refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
            }
        }

        function handleHeroTickerWrapChange(mode) {
            themeSettings.heroTickerWrapMode = mode === 'single' ? 'single' : 'auto';
            saveThemeSettings();
            syncThemeModalUI();
        }

        function handleHeroTickerItemToggle(key, checked) {
            const base = Object.assign({ due: true, fill: true, cash: true, pace: true, flow: true, asset: true, custom: true, topMover: true }, themeSettings.heroTickerItems || {});
            base[key] = !!checked;
            themeSettings.heroTickerItems = base;
            saveThemeSettings();
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.refresh === 'function') {
                window.HeroTickerEngine.refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
            }
            if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.refresh === 'function') {
                window.HeroMarketTickerEngine.refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
            }
        }

        let _heroQuotesDebounce = null;
        function handleHeroTickerCustomQuotesChange(val) {
            themeSettings.heroTickerCustomQuotes = String(val || '');
            if (_heroQuotesDebounce) clearTimeout(_heroQuotesDebounce);
            _heroQuotesDebounce = setTimeout(() => {
                saveThemeSettings();
                if (window.HeroTickerEngine && typeof window.HeroTickerEngine.refresh === 'function') {
                    window.HeroTickerEngine.refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
                }
            }, 350);
        }

        window.HeroTickerJumpToSystem = async function(sysCode) {
            if (sysCode === 'ETF_FILL_MONITOR' || sysCode === 'ETF_DIV_MONITOR') {
                if (window.HeroTickerEngine && typeof window.HeroTickerEngine.closeDrawer === 'function') window.HeroTickerEngine.closeDrawer();
                if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.closeDrawer === 'function') window.HeroMarketTickerEngine.closeDrawer();
                if (typeof switchToModulesView === 'function') switchToModulesView();
                setTimeout(() => {
                    if (window.EtfFillGapMonitor && typeof window.EtfFillGapMonitor.setBoardTab === 'function') {
                        window.EtfFillGapMonitor.setBoardTab(sysCode === 'ETF_FILL_MONITOR' ? 'fill' : 'div');
                    }
                    const card = document.getElementById('kpiCardEtfDivCal');
                    if (card) {
                        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        card.style.transition = 'box-shadow 0.35s ease';
                        card.style.boxShadow = '0 0 0 3px rgba(33, 97, 62, 0.45)';
                        setTimeout(() => { card.style.boxShadow = ''; }, 1800);
                    }
                }, 140);
                return;
            }
            const map = {
                SYS_04: { url: '4.個人現金流流水帳系統.html', win: 'WIN_SYS_04', id: 'SYS_04' },
                SYS_05: { url: '5.綜合所得稅預估與試算系統.html', win: 'WIN_SYS_05', id: 'SYS_05' },
                SYS_07: { url: '7.ETF 投資組合與單筆明細追蹤系統.html', win: 'WIN_SYS_07', id: 'SYS_07' },
                SYS_08: { url: '8.ETF 未來配息與收益試算系統.html', win: 'WIN_SYS_08', id: 'SYS_08' },
                SYS_09: { url: '9.股票質押試算與動態管理系統.html', win: 'WIN_SYS_09', id: 'SYS_09' },
                SYS_13: { url: '13.年度目標記錄規劃系統.html', win: 'WIN_SYS_13', id: 'SYS_13' }
            };
            const target = map[sysCode];
            if (!target) return;
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.closeDrawer === 'function') window.HeroTickerEngine.closeDrawer();
            if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.closeDrawer === 'function') window.HeroMarketTickerEngine.closeDrawer();
            if (typeof openModuleUrl === 'function') {
                const useNewWin = (typeof isMobileDevice === 'function' && !isMobileDevice()) && (typeof multiWindowMode !== 'undefined' && multiWindowMode);
                await openModuleUrl(target.url, target.win, useNewWin, target.id);
            } else {
                window.open(target.url, target.win);
            }
        };

        window.HeroTickerMaskMoney = function(str) {
            if (!(typeof themeSettings === 'object' && themeSettings && themeSettings.heroTickerPrivacyMask)) return str;
            return String(str == null ? '' : str).replace(/(\$\s?[\d,]+(?:\.\d+)?(?:萬|億|元)?)/g, '$****');
        };

        async function openThemeModal(initialTab = 'season') {
            if (initialTab === 'hero_typo') { openHeroTypoModal(); return; }
            if (initialTab === 'retro_audio') { openAudioModal(); return; }
            if (customStickersList.length === 0 && /\[img:(sticker_|custom_sticker)/i.test(themeSettings.customParticlesText || '')) {
                await loadCustomStickersFromStorage();
                const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
                renderAmbienceParticles(theme);
            }
            switchThemeModalTab(initialTab);
            syncThemeModalUI();
            document.getElementById('themeSettingsModal').classList.add('show');
        }

        function closeThemeModal() { document.getElementById('themeSettingsModal').classList.remove('show'); }

        function openHeroTypoModal() {
            if (typeof syncHeroStyleEditorUI === 'function') syncHeroStyleEditorUI();
            if (typeof syncThemeModalUI === 'function') syncThemeModalUI();
            const el = document.getElementById('heroTypoModal');
            if (el) el.classList.add('show');
            if (window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx('open');
        }
        function closeHeroTypoModal() {
            const el = document.getElementById('heroTypoModal');
            if (el) el.classList.remove('show');
        }

        function openAudioModal() {
            const el = document.getElementById('audioSettingsModal');
            if (el) el.classList.add('show');
            if (window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx('open');
        }
        function closeAudioModal() {
            const el = document.getElementById('audioSettingsModal');
            if (el) el.classList.remove('show');
        }

        function handleToggleAutoSeason(checked) { themeSettings.autoSeason = !!checked; saveThemeSettings(); applyActiveTheme(); }
        function handleSeasonPreviewChange(val) { themeSettings.previewKey = val || 'today'; saveThemeSettings(); applyActiveTheme(); }
        function selectManualThemePreset(presetKey) { themeSettings.autoSeason = false; themeSettings.manualPreset = presetKey; saveThemeSettings(); applyActiveTheme(); }

        function handleLevel2BgPatternChange(pat) {
            themeSettings.level2BgPattern = pat || 'solid';
            saveThemeSettings();
            applyLevel2VisualSettings();
            syncThemeModalUI();
        }

        function handleCardStyleChange(styleKey) {
            themeSettings.cardStyle = styleKey || 'classic';
            saveThemeSettings();
            applyLevel2VisualSettings();
            syncThemeModalUI();
        }

        function handleLevel2ToggleChange(propKey, checked) {
            themeSettings[propKey] = !!checked;
            saveThemeSettings();
            applyLevel2VisualSettings();
            syncThemeModalUI();
        }

        function handleCardDensityChange(density) {
            themeSettings.cardDensity = (density === 'compact') ? 'compact' : 'comfortable';
            saveThemeSettings();
            applyLevel2VisualSettings();
            syncThemeModalUI();
        }

        function handleL2ExtBgSliderChange() {
            const blurEl = document.getElementById('l2ExtBgBlurRange');
            const ovEl = document.getElementById('l2ExtBgOverlayRange');
            if (blurEl) themeSettings.l2ExtBgBlur = parseInt(blurEl.value, 10) || 0;
            if (ovEl) themeSettings.l2ExtBgOverlay = parseInt(ovEl.value, 10) || 72;
            saveThemeSettings();
            applyLevel2VisualSettings();
            syncThemeModalUI();
        }

        function handleWatermarkModeChange(mode) {
            themeSettings.watermarkMode = ['off', 'corner', 'tiled'].includes(mode) ? mode : 'corner';
            themeSettings.personalWatermark = themeSettings.watermarkMode !== 'off';
            saveThemeSettings();
            applyLevel2VisualSettings();
            syncThemeModalUI();
            refreshWatermarkVisuals();
        }

        function handleCustomWatermarkTextInput(val) {
            themeSettings.customWatermarkText = (val || '').slice(0, 36);
            saveThemeSettings();
            refreshWatermarkVisuals();
        }

        function refreshWatermarkVisuals() {
            const current = getActiveProfileObj();
            const isUnlocked = isSessionVerifiedUnlocked();
            const accent = (current && current.accentColor) ? current.accentColor : DEFAULT_ACCENT_COLOR;
            let text = (themeSettings.customWatermarkText || '').trim();
            if (!text) {
                if (current && isUnlocked) {
                    const subTag = (current.subtitle && current.subtitle.trim()) ? ` · ${current.subtitle.trim().slice(0, 18)}` : '';
                    text = `OWNER // ${current.name}${subTag}`;
                } else {
                    text = 'OWNER // LIFESTYLE ARCHITECTURE';
                }
            }
            const wmTextEl = document.getElementById('l2WatermarkText');
            if (wmTextEl) wmTextEl.textContent = text;
            renderTiledWatermarkSvg(text, accent);
        }

        function handleParticleCountChange(val) {
            const parsed = parseInt(val, 10);
            themeSettings.particleCount = Math.max(0, Math.min(99, isNaN(parsed) ? 0 : parsed));
            saveThemeSettings();
            const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            renderAmbienceParticles(theme, true);
            syncThemeModalUI();
        }

        function handleParticleOpacityChange(val) {
            const parsed = parseInt(val, 10);
            const clamped = Math.max(1, Math.min(99, isNaN(parsed) ? 24 : parsed));
            themeSettings.particleOpacity = clamped;
            saveThemeSettings();
            document.documentElement.style.setProperty('--ambience-opacity', (clamped / 100).toFixed(2));
            const pOpacityText = document.getElementById('particleOpacityText');
            if (pOpacityText) pOpacityText.textContent = `${clamped}%`;
        }

        function handleAnimationSpeedChange(val) {
            themeSettings.animationSpeed = Math.max(30, Math.min(300, parseInt(val, 10) || 100));
            saveThemeSettings();
            syncThemeModalUI();
        }

        function handleAnimationModeChange(mode) {
            themeSettings.animationMode = VALID_ANIMATION_MODES.includes(mode) ? mode : 'fall';
            saveThemeSettings();
            const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            renderAmbienceParticles(theme, true);
            syncThemeModalUI();
        }

        function handleTransitionModeChange(mode) {
            themeSettings.transitionMode = VALID_TRANSITION_MODES.includes(mode) ? mode : 'fade';
            saveThemeSettings();
            syncThemeModalUI();
        }

        function handleTransitionBurstChange(checked) { themeSettings.transitionBurst = !!checked; saveThemeSettings(); syncThemeModalUI(); }

        function handleExtendToCardsChange(checked) {
            themeSettings.extendToCards = !!checked;
            saveThemeSettings();
            const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            renderAmbienceParticles(theme, true);
            syncThemeModalUI();
        }

        function handleCustomStickerScaleChange(val) {
            const pct = Math.max(40, Math.min(300, parseInt(val, 10) || 100));
            themeSettings.customStickerScale = pct;
            saveThemeSettings();
            document.documentElement.style.setProperty('--custom-sticker-scale', (pct / 100).toFixed(2));
            const scaleText = document.getElementById('customStickerScaleText');
            const scaleRange = document.getElementById('customStickerScaleRange');
            if (scaleText) scaleText.textContent = `${pct}%`;
            if (scaleRange) scaleRange.value = pct;
        }

        async function adjustSingleStickerScale(stickerId, delta) {
            const stk = findStickerById(stickerId);
            if (!stk) return;
            const cur = parseInt(stk.sizeScale, 10) || 100;
            const next = Math.max(40, Math.min(300, cur + delta));
            if (next === cur) return;
            stk.sizeScale = next;
            await saveCustomStickersToStorage();
            const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            renderAmbienceParticles(theme, true);
            renderCustomStickerGallery();
        }

        function handleParticlesSourceChange(sourceMode) {
            themeSettings.customParticleMode = (sourceMode === 'custom') ? 'custom' : 'auto';
            if (themeSettings.customParticleMode === 'custom' && !themeSettings.customParticlesText) {
                const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
                themeSettings.customParticlesText = (theme.particles || []).join('');
            }
            saveThemeSettings();
            const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            renderAmbienceParticles(theme);
            syncThemeModalUI();
        }

        function handleCustomParticlesInput(val) {
            themeSettings.customParticlesText = val;
            saveThemeSettings();
            const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            renderAmbienceParticles(theme);
            renderCustomStickerGallery();
        }

        function appendCustomParticle(emojiChar) {
            const input = document.getElementById('customParticlesInput');
            const nextVal = (themeSettings.customParticlesText || '') + emojiChar;
            themeSettings.customParticlesText = nextVal;
            if (input) input.value = nextVal;
            saveThemeSettings();
            const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            renderAmbienceParticles(theme);
            renderCustomStickerGallery();
        }

        function fillCurrentThemeDefaultParticles() {
            const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            const defaultStr = (theme.particles || []).join('');
            themeSettings.customParticlesText = defaultStr;
            const input = document.getElementById('customParticlesInput');
            if (input) input.value = defaultStr;
            saveThemeSettings();
            renderAmbienceParticles(theme);
            renderCustomStickerGallery();
        }

        function clearCustomParticlesInput() {
            themeSettings.customParticlesText = '';
            const input = document.getElementById('customParticlesInput');
            if (input) input.value = '';
            saveThemeSettings();
            const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            renderAmbienceParticles(theme);
            renderCustomStickerGallery();
        }

        function removeBackgroundFromStickerImage(img) {
            const maxDim = 256;
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
            const w = Math.max(16, Math.round(img.width * scale));
            const h = Math.max(16, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);

            const imgData = ctx.getImageData(0, 0, w, h);
            const data = imgData.data;

            const borderSamples = [];
            const pushSample = (x, y) => {
                const idx = (y * w + x) * 4;
                if (data[idx + 3] < 30) return;
                borderSamples.push([data[idx], data[idx + 1], data[idx + 2]]);
            };
            const stepX = Math.max(1, Math.floor(w / 24));
            const stepY = Math.max(1, Math.floor(h / 24));
            for (let x = 0; x < w; x += stepX) { pushSample(x, 0); pushSample(x, h - 1); }
            for (let y = 0; y < h; y += stepY) { pushSample(0, y); pushSample(w - 1, y); }

            const palette = [];
            borderSamples.forEach(([r, g, b]) => {
                let matched = null;
                for (let p of palette) {
                    if (Math.hypot(r - p.r, g - p.g, b - p.b) < 42) { matched = p; break; }
                }
                if (matched) {
                    matched.r = (matched.r * matched.count + r) / (matched.count + 1);
                    matched.g = (matched.g * matched.count + g) / (matched.count + 1);
                    matched.b = (matched.b * matched.count + b) / (matched.count + 1);
                    matched.count++;
                } else palette.push({ r, g, b, count: 1 });
            });

            palette.sort((a, b) => b.count - a.count);
            const bgColors = palette.slice(0, 3).filter(p => p.count >= Math.max(2, borderSamples.length * 0.08));

            if (bgColors.length > 0) {
                const visited = new Uint8Array(w * h);
                const queue = new Int32Array(w * h);
                let head = 0, tail = 0;

                const minBgDist = (r, g, b) => {
                    let best = 9999;
                    for (let i = 0; i < bgColors.length; i++) {
                        const c = bgColors[i];
                        const d = Math.hypot(r - c.r, g - c.g, b - c.b);
                        if (d < best) best = d;
                    }
                    return best;
                };

                const hardTolerance = 56, softTolerance = 84;
                const tryEnqueue = (x, y) => {
                    if (x < 0 || x >= w || y < 0 || y >= h) return;
                    const pIdx = y * w + x;
                    if (visited[pIdx]) return;
                    visited[pIdx] = 1;
                    const dIdx = pIdx * 4;
                    if (data[dIdx + 3] === 0) { queue[tail++] = pIdx; return; }
                    const dist = minBgDist(data[dIdx], data[dIdx + 1], data[dIdx + 2]);
                    if (dist <= hardTolerance) { data[dIdx + 3] = 0; queue[tail++] = pIdx; }
                    else if (dist <= softTolerance) {
                        const ratio = (dist - hardTolerance) / (softTolerance - hardTolerance);
                        data[dIdx + 3] = Math.round(data[dIdx + 3] * ratio);
                    }
                };

                for (let x = 0; x < w; x++) { tryEnqueue(x, 0); tryEnqueue(x, h - 1); }
                for (let y = 0; y < h; y++) { tryEnqueue(0, y); tryEnqueue(w - 1, y); }

                while (head < tail) {
                    const curr = queue[head++];
                    const cx = curr % w, cy = (curr - cx) / w;
                    tryEnqueue(cx - 1, cy); tryEnqueue(cx + 1, cy); tryEnqueue(cx, cy - 1); tryEnqueue(cx, cy + 1);
                }
            }

            ctx.putImageData(imgData, 0, 0);
            try {
                const webpUrl = canvas.toDataURL('image/webp', 0.88);
                if (webpUrl && webpUrl.startsWith('data:image/webp')) return webpUrl;
            } catch (e) {}
            return canvas.toDataURL('image/png');
        }

        async function detectAnimatedStickerFile(file) {
            if (!file) return false;
            const type = (file.type || '').toLowerCase();
            const name = (file.name || '').toLowerCase();
            if (type === 'image/gif' || name.endsWith('.gif')) return true;
            if (type === 'image/webp' || name.endsWith('.webp')) {
                try {
                    const buf = await file.slice(0, 65536).arrayBuffer();
                    const bytes = new Uint8Array(buf);
                    // 檢查 WebP RIFF 標頭中的 ANIM / ANMF 區塊
                    for (let i = 12; i < bytes.length - 4; i++) {
                        if (bytes[i] === 0x41 && bytes[i + 1] === 0x4E &&
                            ((bytes[i + 2] === 0x49 && bytes[i + 3] === 0x4D) ||
                             (bytes[i + 2] === 0x4D && bytes[i + 3] === 0x46))) {
                            return true;
                        }
                    }
                } catch (_) {}
            }
            return false;
        }

        async function processSingleStickerFile(file) {
            if (!file || !file.type.startsWith('image/')) {
                throw new Error('不支援的檔案格式');
            }
            const cleanName = file.name ? file.name.replace(/\.[^.]+$/, '') : '自訂貼圖';
            const isAnimated = await detectAnimatedStickerFile(file);

            if (isAnimated && file.size > 3 * 1024 * 1024) {
                throw new Error(`「${cleanName}」超過 3 MB（動態貼圖建議 3 MB 以內以維持同步流暢）`);
            }

            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onerror = () => reject(new Error('讀取圖片失敗'));
                reader.onload = (evt) => {
                    const rawDataUrl = evt.target.result;
                    if (isAnimated) {
                        // 動態 GIF / 動態 WebP 直接保留原檔與透明底，避免經 Canvas 壓成靜態第 1 格
                        resolve({ dataUrl: rawDataUrl, name: cleanName, isAnimated: true });
                        return;
                    }
                    const img = new Image();
                    img.onerror = () => reject(new Error('解析圖片失敗'));
                    img.onload = () => {
                        try {
                            resolve({ dataUrl: removeBackgroundFromStickerImage(img), name: cleanName, isAnimated: false });
                        } catch (err) { reject(err); }
                    };
                    img.src = rawDataUrl;
                };
                reader.readAsDataURL(file);
            });
        }

        async function handleCustomStickerUpload(event) {
            const files = event.target.files ? Array.from(event.target.files) : [];
            event.target.value = '';
            if (files.length === 0) return;

            const remainingSlots = MAX_CUSTOM_STICKERS - customStickersList.length;
            if (remainingSlots <= 0) {
                await showNotice(`自訂圖庫已達上限（${MAX_CUSTOM_STICKERS} 個），請先刪除部分舊圖案後再新增！`, '圖庫數量已達上限', 'error');
                return;
            }

            const filesToProcess = files.slice(0, remainingSlots);
            let addedCount = 0;
            let animatedAdded = 0;
            const failedReasons = [];
            const newTokens = [];

            for (let i = 0; i < filesToProcess.length; i++) {
                try {
                    const processed = await processSingleStickerFile(filesToProcess[i]);
                    const newId = 'stk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
                    customStickersList.push({
                        id: newId,
                        dataUrl: processed.dataUrl,
                        name: processed.name,
                        sizeScale: 100,
                        isAnimated: !!processed.isAnimated
                    });
                    newTokens.push(`[img:sticker_${newId}]`);
                    addedCount++;
                    if (processed.isAnimated) animatedAdded++;
                } catch (err) {
                    if (err && err.message) failedReasons.push(err.message);
                }
            }

            if (addedCount > 0) {
                themeSettings.customParticleMode = 'custom';
                themeSettings.customParticlesText = (themeSettings.customParticlesText || '') + newTokens.join('');
                if ((parseInt(themeSettings.particleCount, 10) || 0) === 0) themeSettings.particleCount = animatedAdded > 0 ? 6 : 12;

                const input = document.getElementById('customParticlesInput');
                if (input) input.value = themeSettings.customParticlesText;

                const isPersisted = await saveCustomStickersToStorage();
                saveThemeSettings();

                const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
                renderAmbienceParticles(theme, true);
                syncThemeModalUI();

                const skippedMsg = files.length > filesToProcess.length
                    ? `\n（已達上限 ${MAX_CUSTOM_STICKERS} 個，超出部分 ${files.length - filesToProcess.length} 張未匯入）`
                    : '';
                const failNote = failedReasons.length > 0 ? `\n⚠️ 未匯入：${failedReasons.join('；')}` : '';
                const animHint = animatedAdded > 0
                    ? `（含 ${animatedAdded} 個動態 GIF/WebP，已保留原動畫；可搭配「原地原動畫」模式）`
                    : '';
                const persistNote = isPersisted ? '' : '\n⚠️ 提醒：瀏覽器資料庫寫入延遲，若重開後未顯示請確認瀏覽器未開啟無痕模式或封鎖網站儲存空間。';
                await showNotice(`✅ 已成功加入 ${addedCount} 個圖案至特效序列${animHint}！（目前圖庫共 ${customStickersList.length} / ${MAX_CUSTOM_STICKERS} 個）${skippedMsg}${failNote}${persistNote}`, '貼圖加入成功', 'success');
            } else if (failedReasons.length > 0) {
                await showNotice(`⚠️ 無法匯入所選檔案：\n${failedReasons.join('\n')}`, '匯入失敗', 'error');
            }
        }

        async function deleteSingleCustomSticker(stickerId) {
            const idx = customStickersList.findIndex(s => s.id === stickerId);
            if (idx === -1) return;
            customStickersList.splice(idx, 1);

            const escapedId = stickerId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            themeSettings.customParticlesText = (themeSettings.customParticlesText || '').replace(new RegExp(`\\[img:sticker_${escapedId}\\]`, 'gi'), '');

            const input = document.getElementById('customParticlesInput');
            if (input) input.value = themeSettings.customParticlesText;

            await saveCustomStickersToStorage();
            saveThemeSettings();

            const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            renderAmbienceParticles(theme);
            syncThemeModalUI();
        }

        async function clearAllUploadedCustomStickers() {
            if (customStickersList.length === 0) return;
            const ok = await showConfirm(`確定要清空圖庫中全部 ${customStickersList.length} 個自訂去背圖案嗎？`, '清空自訂去背圖庫', '確認清空', '取消');
            if (!ok) return;

            customStickersList = [];
            themeSettings.customParticlesText = (themeSettings.customParticlesText || '').replace(/\[img:(sticker_[a-z0-9_]+|custom_sticker)\]/gi, '');
            const input = document.getElementById('customParticlesInput');
            if (input) input.value = themeSettings.customParticlesText;

            await saveCustomStickersToStorage();
            saveThemeSettings();

            const theme = SEASON_FESTIVAL_THEMES[currentResolvedThemeKey] || SEASON_FESTIVAL_THEMES.classic_blueprint;
            renderAmbienceParticles(theme);
            syncThemeModalUI();
        }

        function handleCustomBgOpacityChange(val) {
            const parsed = parseInt(val, 10);
            themeSettings.customBgOpacity = isNaN(parsed) ? 84 : Math.max(1, Math.min(99, parsed));
            saveThemeSettings();
            applyActiveTheme();
        }

        function handleCustomBgUpload(event) {
            const file = event.target.files && event.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (evt) => {
                const img = new Image();
                img.onload = async () => {
                    const maxW = 1600;
                    const scale = img.width > maxW ? (maxW / img.width) : 1;
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.round(img.width * scale);
                    canvas.height = Math.round(img.height * scale);
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    themeSettings.customBgImage = canvas.toDataURL('image/jpeg', 0.8);
                    saveThemeSettings();
                    applyActiveTheme();
                    await showNotice('✅ 已成功套用自訂背景圖片！', '背景更新成功', 'success');
                };
                img.src = evt.target.result;
            };
            reader.readAsDataURL(file);
            event.target.value = '';
        }

        async function removeCustomBgImage() {
            themeSettings.customBgImage = null;
            saveThemeSettings();
            applyActiveTheme();
            await showNotice('已移除自訂背景圖片，恢復純淨主題背景。', '已移除背景圖', 'info');
        }

        /* =============================================================
           資料驅動渲染：精簡棒狀列下拉選單 & 全系統卡片網格（含釘選/篩選/追光/3D傾斜）
           ============================================================= */
        function syncDynamicModuleCountUI() {
            const totalModules = MODULES_CATALOG.length;
            const totalPad = String(totalModules).padStart(2, '0');
            const countAllEl = document.getElementById('filterCountAll');
            if (countAllEl) countAllEl.textContent = `(${totalModules})`;
            const heroSysBadge = document.querySelector('.sys-badge');
            if (heroSysBadge) heroSysBadge.textContent = `LIFESTYLE ARCHITECTURE // 01 - ${totalPad} SYSTEMS`;
            const cockpitBrandTag = document.getElementById('cockpitBrandTag') || document.querySelector('.cockpit-brand-tag');
            if (cockpitBrandTag) cockpitBrandTag.textContent = `01—${totalPad} MODULES`;
        }

        function populateQuickLaunchSelect() {
            const totalPad = String(MODULES_CATALOG.length).padStart(2, '0');
            syncDynamicModuleCountUI();
            const targets = [
                { id: 'gmbQuickLaunchSelect', placeholder: `選擇並開啟模組 (01 ~ ${totalPad})...` },
                { id: 'edgeDockModuleSelect', placeholder: `快速開啟模組 (01~${totalPad})...` }
            ];
            targets.forEach(t => {
                const sel = document.getElementById(t.id);
                if (!sel) return;
                sel.innerHTML = `<option value="">${t.placeholder}</option>`;
                MODULES_CATALOG.forEach(mod => {
                    const opt = document.createElement('option');
                    opt.value = `${mod.href}|${mod.winName}|${mod.id}`;
                    opt.textContent = mod.shortTitle;
                    sel.appendChild(opt);
                });
            });
        }

        async function editModuleNote(modId, event) {
            if (event) { event.preventDefault(); event.stopPropagation(); }
            const current = getActiveProfileObj();
            if (!current || !isSessionVerifiedUnlocked()) return;
            if (!current.moduleNotes || typeof current.moduleNotes !== 'object') current.moduleNotes = {};
            const mod = MODULES_CATALOG.find(m => m.id === modId);
            const curNote = current.moduleNotes[modId] || '';
            const nextNote = await showPrompt(`為【${mod ? mod.title : modId}】輸入個人短備註（留空可清除）：`, curNote, false, '模組個人備註');
            if (nextNote === null) return;
            const trimmed = nextNote.trim().slice(0, 80);
            if (trimmed) current.moduleNotes[modId] = trimmed;
            else delete current.moduleNotes[modId];
            current.updatedAt = new Date().toISOString();
            await persistProfilesMeta();
            renderModuleCardsGrid(false);
        }

        function getPinnedModulesSet() {
            const current = getActiveProfileObj();
            const arr = (current && Array.isArray(current.pinnedModules)) ? current.pinnedModules : [];
            return new Set(arr);
        }

        async function togglePinModule(modId, event) {
            if (event) { event.preventDefault(); event.stopPropagation(); }
            const current = getActiveProfileObj();
            if (!current || !isSessionVerifiedUnlocked()) return;
            if (!Array.isArray(current.pinnedModules)) current.pinnedModules = [];
            const idx = current.pinnedModules.indexOf(modId);
            if (idx === -1) current.pinnedModules.push(modId);
            else current.pinnedModules.splice(idx, 1);
            current.updatedAt = new Date().toISOString();
            await persistProfilesMeta();
            renderModuleCardsGrid(false);
        }

        function syncModuleCategoryPillsUI() {
            document.querySelectorAll('#moduleFilterPills .card-toolbar-pill').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-filter') === activeModuleCategory);
            });
        }

        function getSavedModuleCategory(profileObj = null) {
            if (profileObj && VALID_MODULE_CATEGORIES.includes(profileObj.lastModuleCategory)) {
                return profileObj.lastModuleCategory;
            }
            if (profileObj && profileObj.id) {
                const scoped = safeLocalGet(`${ACTIVE_MODULE_CATEGORY_KEY}_${profileObj.id}`);
                if (VALID_MODULE_CATEGORIES.includes(scoped)) return scoped;
            }
            const globalSaved = safeLocalGet(ACTIVE_MODULE_CATEGORY_KEY);
            if (VALID_MODULE_CATEGORIES.includes(globalSaved)) return globalSaved;
            return 'all';
        }

        function restoreSavedModuleCategory(profileObj = null) {
            activeModuleCategory = getSavedModuleCategory(profileObj);
            syncModuleCategoryPillsUI();
        }

        function setModuleCategoryFilter(cat) {
            const nextCat = VALID_MODULE_CATEGORIES.includes(cat) ? cat : 'all';
            activeModuleCategory = nextCat;
            safeLocalSet(ACTIVE_MODULE_CATEGORY_KEY, nextCat);
            const current = getActiveProfileObj();
            if (current && isSessionVerifiedUnlocked()) {
                safeLocalSet(`${ACTIVE_MODULE_CATEGORY_KEY}_${current.id}`, nextCat);
                if (current.lastModuleCategory !== nextCat) {
                    current.lastModuleCategory = nextCat;
                    persistProfilesMeta().catch(() => {});
                }
            }
            syncModuleCategoryPillsUI();
            renderModuleCardsGrid(false);
        }

        function attachCardPointerEffects(cardEl) {
            let cachedRect = null;
            let rafId = null;
            let lastX = 0;
            let lastY = 0;

            cardEl.addEventListener('mouseenter', () => {
                cachedRect = cardEl.getBoundingClientRect();
            }, { passive: true });

            cardEl.addEventListener('mousemove', (e) => {
                lastX = e.clientX;
                lastY = e.clientY;
                if (rafId !== null) return;
                rafId = requestAnimationFrame(() => {
                    rafId = null;
                    const rect = cachedRect || cardEl.getBoundingClientRect();
                    if (!rect || !rect.width || !rect.height) return;
                    const x = lastX - rect.left;
                    const y = lastY - rect.top;
                    cardEl.style.setProperty('--mx', `${x.toFixed(1)}px`);
                    cardEl.style.setProperty('--my', `${y.toFixed(1)}px`);

                    if (themeSettings.cardStyle === 'tilt' && !isMobileDevice()) {
                        const rx = ((y / rect.height) - 0.5) * -6;
                        const ry = ((x / rect.width) - 0.5) * 6;
                        cardEl.style.transform = `translateY(-4px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
                    }
                });
            }, { passive: true });

            cardEl.addEventListener('mouseleave', () => {
                cachedRect = null;
                if (rafId !== null) {
                    cancelAnimationFrame(rafId);
                    rafId = null;
                }
                if (themeSettings.cardStyle === 'tilt') {
                    cardEl.style.transform = '';
                }
            }, { passive: true });
        }

        function renderModuleCardsGrid(triggerStagger = false) {
            const grid = document.getElementById('mainCardsGrid');
            if (!grid) return;

            const pinnedSet = getPinnedModulesSet();
            syncDynamicModuleCountUI();
            const countPinnedEl = document.getElementById('filterCountPinned');
            if (countPinnedEl) countPinnedEl.textContent = `(${pinnedSet.size})`;

            let items = [...MODULES_CATALOG];
            if (activeModuleCategory === 'pinned') {
                items = items.filter(m => pinnedSet.has(m.id));
            } else if (activeModuleCategory !== 'all') {
                items = items.filter(m => m.category === activeModuleCategory);
            }

            // 全部與各分類維持 MODULES_CATALOG 原始編號順序；僅在「常用釘選」頁籤篩出已釘選項目
            if (activeModuleCategory !== 'all' && activeModuleCategory !== 'pinned') {
                items.sort((a, b) => {
                    const pa = pinnedSet.has(a.id) ? 0 : 1;
                    const pb = pinnedSet.has(b.id) ? 0 : 1;
                    return pa - pb;
                });
            }

            grid.innerHTML = '';

            if (items.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'empty-filter-state';
                empty.innerHTML = activeModuleCategory === 'pinned'
                    ? '<i class="fa-regular fa-star" style="font-size:22px; margin-bottom:8px; display:block; color:var(--amber-accent);"></i>尚未釘選任何常用模組，點擊任一卡片右上角的星號即可置頂收藏。'
                    : '<i class="fa-solid fa-magnifying-glass" style="font-size:20px; margin-bottom:8px; display:block;"></i>找不到符合條件的系統模組，請調整篩選或關鍵字。';
                grid.appendChild(empty);
                return;
            }

            const frag = document.createDocumentFragment();
            items.forEach((mod, idx) => {
                const isPinned = pinnedSet.has(mod.id);
                const isReady = (mod.isReferenceOnly || mod.isSimCenter) ? true : !!latestModuleReadyMap[mod.id];

                const card = document.createElement('div');
                card.className = `card${isPinned ? ' is-pinned' : ''}${triggerStagger ? ' is-stagger-animate' : ''}`;
                card.style.setProperty('--card-accent', mod.accent);
                if (triggerStagger) card.style.setProperty('--stagger-delay', `${Math.min(idx * 38, 420)}ms`);

                const activeProf = getActiveProfileObj();
                const modNote = (activeProf && isSessionVerifiedUnlocked() && activeProf.moduleNotes && activeProf.moduleNotes[mod.id]) ? activeProf.moduleNotes[mod.id] : '';
                const safeNoteHtml = modNote ? `<div class="card-personal-note"><i class="fa-solid fa-note-sticky" style="margin-top:2px; opacity:0.75;"></i><span>${modNote.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</span></div>` : '';

                card.innerHTML = `
                    <div class="card-top-strip"></div>
                    <div class="card-spotlight-layer"></div>
                    <div class="card-sheen-layer"></div>
                    <div>
                        <div class="card-meta">
                            <div class="card-meta-left">
                                <span class="card-status-dot${isReady ? ' is-ready' : ''}" title="${mod.isReferenceOnly ? '官方使用說明書與知識庫（免建檔即開即用）' : (mod.isSimCenter ? '跨核心模組全系統時光機模擬引擎（即開即用，不影響真實資料）' : (isReady ? ('此模組已有資料就緒' + (latestModuleMetaMap[mod.id] ? ' · ' + latestModuleMetaMap[mod.id] : '')) : '尚未建立資料'))}"></span>
                                <span class="card-code mono">${mod.code}</span>
                            </div>
                            <div class="card-meta-right">
                                <span class="card-tag ${mod.tagClass}">${mod.tag}</span>
                                <button type="button" class="card-note-btn${modNote ? ' has-note' : ''}" title="${modNote ? '編輯個人備註' : '新增個人短備註'}" onclick="editModuleNote('${mod.id}', event)">
                                    <i class="fa-regular fa-note-sticky"></i>
                                </button>
                                <button type="button" class="card-pin-btn${isPinned ? ' is-pinned' : ''}" title="${isPinned ? '取消釘選常用' : '釘選為常用模組（置頂顯示）'}" onclick="togglePinModule('${mod.id}', event)">
                                    <i class="${isPinned ? 'fa-solid' : 'fa-regular'} fa-star"></i>
                                </button>
                            </div>
                        </div>
                        <h3 class="card-title" title="${mod.title}">${mod.title}</h3>
                        <p class="card-desc">${mod.desc}</p>
                        ${safeNoteHtml}
                    </div>
                    <div class="card-btn-group">
                        <a href="${mod.href}" class="card-btn" data-win-name="${mod.winName}" data-mod-id="${mod.id}">
                            <span>${mod.isReferenceOnly ? '閱讀使用說明書' : (mod.isSimCenter ? '啟動時光機模擬' : '開啟試算系統')}</span>
                            <span class="mono">➔</span>
                        </a>
                        <button type="button" class="card-btn-new-win" title="以獨立新視窗開啟" onclick="openModuleUrl('${mod.href}', '${mod.winName}', true, '${mod.id}')">
                            <i class="fa-solid fa-up-right-from-square"></i>
                        </button>
                    </div>
                `;

                const link = card.querySelector('.card-btn');
                if (link) bindSingleLinkInterceptor(link);
                attachCardPointerEffects(card);
                frag.appendChild(card);
            });

            grid.appendChild(frag);
        }

        function isStandaloneOrPopupWindow() {
            if (isMobileDevice()) return false;
            const isPwaStandalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
            const hasOpener = !!(window.opener && !window.opener.closed);
            const isPopupNamed = window.name === 'WIN_LIFESTYLE_HUB_FLOAT';
            const lacksBrowserChrome = (window.outerWidth > 0 && window.innerWidth > 0) &&
                ((window.outerHeight - window.innerHeight) < 115) &&
                (!window.menubar || !window.menubar.visible);
            return isPwaStandalone || hasOpener || isPopupNamed || lacksBrowserChrome;
        }

        function syncWindowHeightForMinimize(minimized) {
            if (isMobileDevice() || typeof window.resizeTo !== 'function') return;
            try {
                if (minimized) {
                    const curOuterW = window.outerWidth || 1240;
                    const curOuterH = window.outerHeight || 820;
                    const chromeH = Math.max(32, curOuterH - (window.innerHeight || curOuterH));
                    if (curOuterH > 260) savedExpandedWindowSize = { width: curOuterW, height: curOuterH };
                    const barEl = document.getElementById('globalMinimalBar');
                    const barContentH = barEl ? Math.max(56, barEl.offsetHeight) : 60;
                    window.resizeTo(curOuterW, Math.max(115, barContentH + chromeH + 4));
                } else {
                    if (!savedExpandedWindowSize) return;
                    window.resizeTo(savedExpandedWindowSize.width, savedExpandedWindowSize.height);
                }
            } catch (e) {}
        }

        async function detachHubAsFloatingBar(startMinimized = true) {
            if (isMobileDevice()) return;
            const availW = (window.screen && window.screen.availWidth) ? window.screen.availWidth : 1280;
            const availH = (window.screen && window.screen.availHeight) ? window.screen.availHeight : 840;
            const availLeft = (window.screen && typeof window.screen.availLeft === 'number') ? window.screen.availLeft : 0;
            const availTop = (window.screen && typeof window.screen.availTop === 'number') ? window.screen.availTop : 0;

            const width = Math.min(1260, Math.max(980, availW - 40));
            const height = startMinimized ? 132 : Math.min(840, Math.max(700, availH - 60));
            const left = availLeft + Math.max(10, Math.floor((availW - width) / 2));
            const top = availTop + 12;

            safeLocalSet(GLOBAL_MINIMIZED_KEY, startMinimized ? 'true' : 'false');

            const url = new URL(window.location.href);
            url.searchParams.set('float', startMinimized ? 'min' : 'full');

            const features = `popup=yes,resizable=yes,scrollbars=yes,width=${width},height=${height},left=${left},top=${top}`;
            const floatWin = window.open(url.toString(), 'WIN_LIFESTYLE_HUB_FLOAT', features);

            if (!floatWin) {
                await showNotice("瀏覽器已攔截獨立浮動視窗！\n請在網址列右側點選「允許此網站顯示彈出式視窗」，即可啟動可自動縮高的精簡浮動導覽列。", "彈出視窗受阻", "info");
                return;
            }
            try { floatWin.focus(); } catch (e) {}
        }

        function applyGlobalMinimizedState(minimized, persist = true, resizeWindow = true) {
            isGlobalMinimized = !!minimized;
            document.body.classList.toggle('is-global-minimized', isGlobalMinimized);
            if (persist) safeLocalSet(GLOBAL_MINIMIZED_KEY, isGlobalMinimized ? 'true' : 'false');
            if (isGlobalMinimized) stopAmbienceLoop();
            else resumeAmbienceLoopIfNeeded();
            if (resizeWindow) requestAnimationFrame(() => syncWindowHeightForMinimize(isGlobalMinimized));
        }

        function initGlobalMinimizedState() {
            const urlParams = new URLSearchParams(window.location.search);
            const floatMode = urlParams.get('float');
            let saved = false;
            if (floatMode === 'min') saved = true;
            else if (floatMode === 'full') saved = false;
            else saved = safeLocalGet(GLOBAL_MINIMIZED_KEY) === 'true';
            applyGlobalMinimizedState(saved, true, false);
        }

        function toggleGlobalMinimize(forceState) {
            const nextState = (typeof forceState === 'boolean') ? forceState : !isGlobalMinimized;
            if (nextState === isGlobalMinimized) return;
            applyGlobalMinimizedState(nextState, true, true);
        }

        async function handleGmbSelectChange(selectEl) {
            if (!selectEl || !selectEl.value) return;
            await launchSelectedFromGmb();
        }

        async function launchSelectedFromGmb() {
            const selectEl = document.getElementById('gmbQuickLaunchSelect');
            if (!selectEl || !selectEl.value) {
                await showNotice("請先從下拉選單中選擇要開啟的試算模組！", "尚未選擇模組", "info");
                return;
            }
            const [url, winName, modId] = selectEl.value.split('|');
            selectEl.value = '';
            if (url) await openModuleUrl(url, winName || 'WIN_SYS_MODULE', !isMobileDevice() && multiWindowMode, modId || null);
        }

        function isMobileDevice() {
            const uaMatch = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '');
            const coarseSmallScreen = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches && window.innerWidth <= 1024);
            return uaMatch || coarseSmallScreen;
        }

        function applyDeviceModeClass() {
            updateCachedViewport();
            if (isMobileDevice()) {
                document.body.classList.add('is-mobile-device');
                document.body.classList.remove('is-standalone-win');
            } else {
                document.body.classList.remove('is-mobile-device');
                document.body.classList.toggle('is-standalone-win', isStandaloneOrPopupWindow());
            }
        }

        function updateMultiWindowUI() {
            const toggleEl = document.getElementById('multiWindowToggle');
            const labelEl = document.getElementById('multiWindowToggleLabel');
            const gmbBtn = document.getElementById('gmbMultiWinBtn');
            const gmbText = document.getElementById('gmbMultiWinText');

            if (toggleEl) toggleEl.checked = multiWindowMode;
            if (labelEl) labelEl.classList.toggle('is-active', multiWindowMode);
            if (gmbBtn) gmbBtn.classList.toggle('is-active', multiWindowMode);
            if (gmbText) gmbText.innerText = multiWindowMode ? '多視窗：開' : '多視窗：關';
            const dockCb = document.getElementById('edgeDockMultiWinCheckbox');
            const dockRow = document.getElementById('edgeDockMultiWinRow');
            if (dockCb) dockCb.checked = !!multiWindowMode;
            if (dockRow) dockRow.classList.toggle('is-active', !!multiWindowMode);
        }

        function initMultiWindowMode() {
            applyDeviceModeClass();
            if (isMobileDevice()) {
                multiWindowMode = false;
                updateMultiWindowUI();
                return;
            }
            multiWindowMode = safeLocalGet(MULTI_WINDOW_MODE_KEY) === 'true';
            updateMultiWindowUI();
        }

        function toggleMultiWindowMode(enabled) {
            if (isMobileDevice()) { multiWindowMode = false; updateMultiWindowUI(); return; }
            multiWindowMode = !!enabled;
            safeLocalSet(MULTI_WINDOW_MODE_KEY, multiWindowMode ? 'true' : 'false');
            updateMultiWindowUI();
        }

        function expandLevel2Overview() {
            if (isGlobalMinimized) applyGlobalMinimizedState(false, true, false);
            switchToModulesView(null, true);
        }

        let viewTransitionTimer = null;
        const TRANSITION_DURATIONS_MS = { fade: 520, curtain: 580, zoom: 560, slide: 540, blur: 560, iris: 620, none: 0 };

        function clearViewTransitionClasses() {
            document.body.classList.remove('is-view-transitioning', 'trans-dir-enter', 'trans-dir-leave', 'trans-fade', 'trans-curtain', 'trans-zoom', 'trans-slide', 'trans-blur', 'trans-iris');
        }

        function switchToModulesView(e, skipAnimation = false) {
            if (e && !skipAnimation && window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx('rpg_boot');
            if (e && typeof e.preventDefault === 'function') e.preventDefault();
            if (isGlobalMinimized) applyGlobalMinimizedState(false, true, true);

            const alreadyInModules = document.body.classList.contains('view-modules-active') && !document.body.classList.contains('is-view-transitioning');
            const mode = VALID_TRANSITION_MODES.includes(themeSettings.transitionMode) ? themeSettings.transitionMode : 'fade';
            const duration = skipAnimation ? 0 : (TRANSITION_DURATIONS_MS[mode] || 0);

            if (viewTransitionTimer) { clearTimeout(viewTransitionTimer); viewTransitionTimer = null; }
            clearViewTransitionClasses();

            document.body.classList.add('view-modules-active');
            const mainEl = document.getElementById('modules-overview');
            if (mainEl) mainEl.scrollTop = 0;

            if (!alreadyInModules && !skipAnimation) {
                if (themeSettings.transitionBurst !== false) triggerParticleGatherAndRelease('enter');
                if (themeSettings.cardStaggerAnim !== false) renderModuleCardsGrid(true);
                if (duration > 0 && mode !== 'none') {
                    document.body.classList.add('is-view-transitioning', 'trans-dir-enter', `trans-${mode}`);
                    viewTransitionTimer = setTimeout(() => { clearViewTransitionClasses(); viewTransitionTimer = null; }, duration + 30);
                }
            }
            try { history.replaceState(null, '', '#modules-overview'); } catch (err) {}
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.setHeroActive === 'function') {
                window.HeroTickerEngine.setHeroActive(false);
            }
            if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.setHubView === 'function') {
                window.HubRetroAudioEngine.setHubView('hub_overview');
            }
        }

        function switchToHeroView(e, skipAnimation = false) {
            if (e && typeof e.preventDefault === 'function') e.preventDefault();
            if (isGlobalMinimized) applyGlobalMinimizedState(false, true, true);

            const alreadyInHero = !document.body.classList.contains('view-modules-active') && !document.body.classList.contains('is-view-transitioning');
            const mode = VALID_TRANSITION_MODES.includes(themeSettings.transitionMode) ? themeSettings.transitionMode : 'fade';
            const duration = skipAnimation ? 0 : (TRANSITION_DURATIONS_MS[mode] || 0);

            if (viewTransitionTimer) { clearTimeout(viewTransitionTimer); viewTransitionTimer = null; }
            clearViewTransitionClasses();

            document.body.classList.remove('view-modules-active');

            if (!alreadyInHero && !skipAnimation) {
                if (themeSettings.transitionBurst !== false) triggerParticleGatherAndRelease('leave');
                if (duration > 0 && mode !== 'none') {
                    document.body.classList.add('is-view-transitioning', 'trans-dir-leave', `trans-${mode}`);
                    viewTransitionTimer = setTimeout(() => { clearViewTransitionClasses(); viewTransitionTimer = null; }, duration + 30);
                }
            }
            try { history.replaceState(null, '', '#hero-cover'); } catch (err) {}
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.setHeroActive === 'function') {
                window.HeroTickerEngine.setHeroActive(true);
            }
            if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.setHubView === 'function') {
                window.HubRetroAudioEngine.setHubView('hub_cover');
            }
        }

        function resolveWinNameForLink(el) {
            const explicitName = el.getAttribute('data-win-name');
            const href = el.getAttribute('href') || '';
            if (el.id === 'kpiCardNetWorth') return href.includes('10.') ? 'WIN_SYS_10' : 'WIN_SYS_04';
            return explicitName || 'WIN_SYS_MODULE';
        }

        async function promptMandatoryBackupLockNotice() {
            const doBackup = await showConfirm(
                `您已連續 ${mandatoryBackupLockDays} 天未執行加密備份（目前未備份異動 ${mandatoryBackupMutationCount} 次）。\n\n為保障財務資料安全，未備份達 14 天時系統會自動鎖定全部模組功能；完成一次 AES-GCM 256-bit 加密備份後即立即解除鎖定。`,
                '已達 14 天強制備份門檻',
                '立即執行加密備份',
                '稍後再說'
            );
            if (doBackup) await promptExportSingleProfile();
        }

        function bindSingleLinkInterceptor(link) {
            link.addEventListener('click', (e) => {
                if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                const href = link.getAttribute('href');
                if (!href) return;
                if (!isSessionVerifiedUnlocked()) {
                    e.preventDefault();
                    openProfileModal();
                    return;
                }
                if (isMandatoryBackupLocked) {
                    e.preventDefault();
                    promptMandatoryBackupLockNotice();
                    return;
                }
                const cleanHref = String(href || '').split('#')[0];
                const modId = link.getAttribute('data-mod-id') || (MODULES_CATALOG.find(m => m.href === cleanHref)?.id || null);

                if (!isMobileDevice() && multiWindowMode) {
                    e.preventDefault();
                    const winName = resolveWinNameForLink(link);
                    openModuleUrl(href, winName, true, modId);
                } else if (window.HubRetroAudioEngine && window.HubRetroAudioEngine.isSeamlessWorkspaceEnabled()) {
                    e.preventDefault();
                    openModuleInWorkspace(href, modId);
                } else {
                    markInternalModuleNavigation();
                }
            });
        }

        function bindMultiWindowInterceptors() {
            document.querySelectorAll('a[href$=".html"]:not(.is-monthly-drill), a[href*=".html#"]:not(.is-monthly-drill)').forEach((link) => {
                const rawHref = (link.getAttribute('href') || '').trim();
                if (!rawHref || /^https?:\/\//i.test(rawHref) || rawHref === 'index.html') return;
                bindSingleLinkInterceptor(link);
            });
        }

        let activeWorkspaceModId = null;
        let activeWorkspaceHref = null;
        let activeWorkspaceKey = null;
        const workspaceFramePool = new Map();
        const TOP_MODS_USAGE_KEY = 'flowsystem_top_mods_v1';

        function computeFlowStorageSignature() {
            try {
                const keys = (typeof MODULE_STORAGE_KEYS !== 'undefined' && MODULE_STORAGE_KEYS)
                    ? Object.values(MODULE_STORAGE_KEYS)
                    : [];
                const parts = [];
                for (let i = 0; i < keys.length; i++) {
                    const v = localStorage.getItem(keys[i]);
                    if (v === null) {
                        parts.push('0');
                    } else {
                        const len = v.length;
                        parts.push(len + ':' + v.slice(0, 16) + ':' + v.slice(-16));
                    }
                }
                return parts.join('|');
            } catch (e) {
                return '';
            }
        }

        function recordWorkspaceModuleUsage(modId) {
            if (!modId) return;
            try {
                const raw = localStorage.getItem(TOP_MODS_USAGE_KEY);
                const stats = raw ? JSON.parse(raw) : {};
                stats[modId] = (Number(stats[modId]) || 0) + 1;
                localStorage.setItem(TOP_MODS_USAGE_KEY, JSON.stringify(stats));
            } catch (e) {}
        }

        function getTopUsedModuleIds(count) {
            const fallback = ['sys04', 'sys07'];
            try {
                const raw = localStorage.getItem(TOP_MODS_USAGE_KEY);
                if (!raw) return fallback.slice(0, count);
                const stats = JSON.parse(raw);
                const sorted = Object.entries(stats)
                    .filter(([id]) => id !== 'sys16')
                    .sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0))
                    .map(([id]) => id);
                for (const fb of fallback) {
                    if (!sorted.includes(fb)) sorted.push(fb);
                }
                return sorted.slice(0, count);
            } catch (e) {
                return fallback.slice(0, count);
            }
        }

        function isTabletOrMobileForCache() {
            if (typeof isMobileDevice === 'function' && isMobileDevice()) return true;
            const ua = navigator.userAgent || '';
            const isIPadOS = (navigator.platform === 'MacIntel' || /Macintosh/i.test(ua)) && (navigator.maxTouchPoints || 0) > 1;
            return isIPadOS;
        }

        function getWorkspaceKeepAliveLimit() {
            if (isTabletOrMobileForCache()) return 0; // 手機與 iPad：關閉即釋放，維持零額外記憶體負擔
            const mem = Number(navigator.deviceMemory || 0);
            if (mem >= 8) return 8; // 高記憶體桌機（含 16G/32G/64G）：自動常駐最近 8 個子系統
            return 4; // 一般桌機 / MacBook Safari：自動常駐最近 4 個子系統
        }

        let desktopIdlePreloadStarted = false;
        function scheduleDesktopWorkspaceIdlePreload() {
            if (desktopIdlePreloadStarted) return;
            if (getWorkspaceKeepAliveLimit() < 4) return; // 僅桌機執行閒置預熱，手機／iPad 完全略過
            desktopIdlePreloadStarted = true;
            const runPreloadStep = (modIds, idx) => {
                if (idx >= modIds.length) return;
                const task = () => {
                    try {
                        const overlay = document.getElementById('hubModuleWorkspaceOverlay');
                        const pool = document.getElementById('hubModuleWorkspacePool');
                        const unlocked = (typeof isSessionVerifiedUnlocked === 'function') ? isSessionVerifiedUnlocked() : true;
                        if (!pool || !unlocked || (overlay && overlay.classList.contains('is-open'))) {
                            setTimeout(() => runPreloadStep(modIds, idx), 4000);
                            return;
                        }
                        if (typeof MODULES_CATALOG !== 'undefined') {
                            const mod = MODULES_CATALOG.find(m => m.id === modIds[idx]);
                            if (mod && mod.href) {
                                const cleanUrl = String(mod.href).split('#')[0];
                                if (!workspaceFramePool.has(cleanUrl) && workspaceFramePool.size < getWorkspaceKeepAliveLimit()) {
                                    const iframe = document.createElement('iframe');
                                    iframe.className = 'hub-ws-frame';
                                    iframe.title = 'FlowSystem 子系統工作區';
                                    iframe.src = mod.href;
                                    pool.appendChild(iframe);
                                    workspaceFramePool.set(cleanUrl, {
                                        iframe,
                                        url: mod.href,
                                        modId: mod.id,
                                        lastUsed: Date.now() - 100000,
                                        storageSignature: computeFlowStorageSignature()
                                    });
                                }
                            }
                        }
                    } catch (e) {}
                    setTimeout(() => runPreloadStep(modIds, idx + 1), 3500);
                };
                if (typeof window.requestIdleCallback === 'function') {
                    window.requestIdleCallback(task, { timeout: 3000 });
                } else {
                    setTimeout(task, 500);
                }
            };
            setTimeout(() => {
                runPreloadStep(getTopUsedModuleIds(2), 0);
            }, 4500);
        }
        window.addEventListener('load', scheduleDesktopWorkspaceIdlePreload);

        function getActiveWorkspaceFrame() {
            if (activeWorkspaceKey && workspaceFramePool.has(activeWorkspaceKey)) {
                return workspaceFramePool.get(activeWorkspaceKey).iframe;
            }
            return document.getElementById('hubModuleWorkspaceFrame');
        }

        function destroyWorkspacePoolEntry(key) {
            const entry = workspaceFramePool.get(key);
            if (!entry) return;
            try {
                if (entry.iframe) {
                    if (entry.iframe.id === 'hubModuleWorkspaceFrame') entry.iframe.removeAttribute('id');
                    entry.iframe.src = 'about:blank';
                    if (entry.iframe.parentNode) entry.iframe.parentNode.removeChild(entry.iframe);
                }
            } catch (e) {}
            workspaceFramePool.delete(key);
        }

        function evictWorkspacePoolIfNeeded(maxCount, keepKey) {
            const cap = Math.max(0, Number(maxCount) || 0);
            while (workspaceFramePool.size > cap) {
                let oldestKey = null;
                let oldestTime = Infinity;
                for (const [k, entry] of workspaceFramePool.entries()) {
                    if (keepKey && k === keepKey) continue;
                    if (entry.lastUsed < oldestTime) {
                        oldestTime = entry.lastUsed;
                        oldestKey = k;
                    }
                }
                if (!oldestKey) break;
                destroyWorkspacePoolEntry(oldestKey);
            }
        }

        function clearWorkspaceKeepAliveCache() {
            for (const key of Array.from(workspaceFramePool.keys())) {
                destroyWorkspacePoolEntry(key);
            }
            activeWorkspaceKey = null;
        }
        window.clearWorkspaceKeepAliveCache = clearWorkspaceKeepAliveCache;

        function populateWorkspaceSwitcher(selectedModId) {
            const sel = document.getElementById('hubWsQuickSwitch');
            if (!sel || typeof MODULES_CATALOG === 'undefined') return;
            if (sel.options.length === 0) {
                MODULES_CATALOG.forEach((m) => {
                    const opt = document.createElement('option');
                    opt.value = m.id;
                    opt.textContent = m.shortTitle || `${m.code} ${m.title}`;
                    sel.appendChild(opt);
                });
            }
            if (selectedModId) sel.value = selectedModId;
        }

        function openModuleInWorkspace(url, modId) {
            const overlay = document.getElementById('hubModuleWorkspaceOverlay');
            const pool = document.getElementById('hubModuleWorkspacePool');
            if (!overlay || !pool) {
                markInternalModuleNavigation();
                window.location.href = url;
                return;
            }
            const cleanUrl = String(url || '').split('#')[0];
            const resolvedMod = modId || (typeof MODULES_CATALOG !== 'undefined' ? (MODULES_CATALOG.find(m => m.href === cleanUrl)?.id || null) : null);

            // 若正在子系統內直接透過下拉選單切換，先嘗試觸發前一個子系統存檔
            const prevFrame = getActiveWorkspaceFrame();
            if (prevFrame && activeWorkspaceKey && activeWorkspaceKey !== cleanUrl) {
                try {
                    if (prevFrame.contentWindow && typeof prevFrame.contentWindow.saveToLocalStorage === 'function') {
                        Promise.resolve(prevFrame.contentWindow.saveToLocalStorage(true)).catch(() => {});
                    }
                } catch (e) {}
            }

            // 隱藏所有已快取的 iframe
            for (const entry of workspaceFramePool.values()) {
                if (entry.iframe) {
                    entry.iframe.classList.remove('is-active');
                    if (entry.iframe.id === 'hubModuleWorkspaceFrame') entry.iframe.removeAttribute('id');
                }
            }

            const currentSig = computeFlowStorageSignature();
            let entry = workspaceFramePool.get(cleanUrl);
            if (entry && entry.iframe) {
                entry.lastUsed = Date.now();
                entry.modId = resolvedMod;
                const isDirty = !!(entry.storageSignature && currentSig && entry.storageSignature !== currentSig);
                if (url !== entry.url) {
                    entry.url = url;
                    entry.iframe.src = url;
                    entry.storageSignature = currentSig;
                } else if (isDirty) {
                    // 偵測到其他模組或快速記帳已更新底層資料，優先無縫重載（如 SYS_04 內建即時同步），否則靜默重整
                    entry.storageSignature = currentSig;
                    try {
                        if (entry.iframe.contentWindow && typeof entry.iframe.contentWindow.checkSys04ExternalSync === 'function') {
                            Promise.resolve(entry.iframe.contentWindow.checkSys04ExternalSync(true)).catch(() => {});
                        } else if (entry.iframe.contentWindow && typeof entry.iframe.contentWindow.checkSys09ExternalSync === 'function') {
                            Promise.resolve(entry.iframe.contentWindow.checkSys09ExternalSync(true)).catch(() => {});
                        } else if (entry.iframe.contentWindow && entry.iframe.contentWindow.location) {
                            entry.iframe.contentWindow.location.reload();
                        } else {
                            entry.iframe.src = url;
                        }
                    } catch (e) {
                        entry.iframe.src = url;
                    }
                } else {
                    // 即使 localStorage 簽章未變（如純 IndexedDB 寫入），切回快取 iframe 時仍主動檢核外部同步時間戳
                    try {
                        if (entry.iframe.contentWindow && typeof entry.iframe.contentWindow.checkSys04ExternalSync === 'function') {
                            Promise.resolve(entry.iframe.contentWindow.checkSys04ExternalSync(true)).catch(() => {});
                        } else if (entry.iframe.contentWindow && typeof entry.iframe.contentWindow.checkSys09ExternalSync === 'function') {
                            Promise.resolve(entry.iframe.contentWindow.checkSys09ExternalSync(true)).catch(() => {});
                        }
                    } catch (e) {}
                }
            } else {
                const iframe = document.createElement('iframe');
                iframe.className = 'hub-ws-frame';
                iframe.title = 'FlowSystem 子系統工作區';
                iframe.src = url;
                pool.appendChild(iframe);
                entry = { iframe, url, modId: resolvedMod, lastUsed: Date.now(), storageSignature: currentSig };
                workspaceFramePool.set(cleanUrl, entry);
            }
            recordWorkspaceModuleUsage(resolvedMod);

            entry.iframe.classList.add('is-active');
            entry.iframe.id = 'hubModuleWorkspaceFrame';

            activeWorkspaceModId = resolvedMod;
            activeWorkspaceHref = url;
            activeWorkspaceKey = cleanUrl;
            populateWorkspaceSwitcher(resolvedMod);

            // 依據裝置自動控制常駐上限（開啟中至少保留當前 1 個）
            const liveCap = Math.max(1, getWorkspaceKeepAliveLimit());
            evictWorkspacePoolIfNeeded(liveCap, cleanUrl);

            if (!overlay.classList.contains('is-open')) {
                overlay.classList.add('is-open');
                document.body.classList.add('is-module-workspace-open');
                document.body.style.overflow = 'hidden';
                stopAmbienceLoop();
                try { window.dispatchEvent(new CustomEvent('flowsystem:workspace-state', { detail: { open: true, modId: resolvedMod } })); } catch (e) {}
                try { history.pushState({ hubWorkspace: true, modId: resolvedMod }, ''); } catch (e) {}
            }

            if (window.HubRetroAudioEngine) {
                window.HubRetroAudioEngine.playSfx('open');
                window.HubRetroAudioEngine.enterModule(resolvedMod);
            }
        }

        function reloadCurrentWorkspaceModule() {
            const frame = getActiveWorkspaceFrame();
            if (!frame || !activeWorkspaceHref) return;
            if (activeWorkspaceKey && workspaceFramePool.has(activeWorkspaceKey)) {
                workspaceFramePool.get(activeWorkspaceKey).storageSignature = computeFlowStorageSignature();
            }
            try {
                if (frame.contentWindow && frame.contentWindow.location) {
                    frame.contentWindow.location.reload();
                } else {
                    frame.src = activeWorkspaceHref;
                }
            } catch (e) {
                frame.src = activeWorkspaceHref;
            }
            if (window.HubRetroAudioEngine) {
                window.HubRetroAudioEngine.playSfx('refresh');
            }
        }

        async function closeModuleWorkspace(fromPopState) {
            const overlay = document.getElementById('hubModuleWorkspaceOverlay');
            const frame = getActiveWorkspaceFrame();
            if (!overlay || !overlay.classList.contains('is-open')) return;
            try {
                if (frame && frame.contentWindow && typeof frame.contentWindow.saveToLocalStorage === 'function') {
                    await raceTimeout(Promise.resolve(frame.contentWindow.saveToLocalStorage(true)), 450, null);
                }
            } catch (e) {}
            overlay.classList.remove('is-open');
            document.body.classList.remove('is-module-workspace-open');
            document.body.style.overflow = '';
            resumeAmbienceLoopIfNeeded();
            try { window.dispatchEvent(new CustomEvent('flowsystem:workspace-state', { detail: { open: false } })); } catch (e) {}

            const keepLimit = getWorkspaceKeepAliveLimit();
            if (keepLimit <= 0) {
                clearWorkspaceKeepAliveCache();
            } else {
                if (activeWorkspaceKey && workspaceFramePool.has(activeWorkspaceKey)) {
                    // 更新剛關閉模組本身的簽章（避免重開自己時多餘重載；其他常駐模組保留舊簽章，下次切過去才會自動重整）
                    workspaceFramePool.get(activeWorkspaceKey).storageSignature = computeFlowStorageSignature();
                }
                if (frame) {
                    frame.classList.remove('is-active');
                    if (frame.id === 'hubModuleWorkspaceFrame') frame.removeAttribute('id');
                }
                evictWorkspacePoolIfNeeded(keepLimit, null);
            }

            try {
                if (typeof saveCurrentProfileSnapshot === 'function') {
                    await saveCurrentProfileSnapshot(null, false);
                }
            } catch (e) {}
            activeWorkspaceModId = null;
            activeWorkspaceHref = null;
            activeWorkspaceKey = null;
            if (window.HubRetroAudioEngine) {
                window.HubRetroAudioEngine.playSfx('click');
                window.HubRetroAudioEngine.leaveModule();
            }
            try {
                if (typeof invalidateHealthReportCache === 'function') invalidateHealthReportCache();
                if (typeof renderHealthQuickReport === 'function') renderHealthQuickReport(null, true);
            } catch (e) {}
            if (!fromPopState && history.state && history.state.hubWorkspace) {
                try { history.back(); } catch (e) {}
            }
        }

        function switchModuleFromWorkspaceBar(modId) {
            if (!modId || typeof MODULES_CATALOG === 'undefined') return;
            const mod = MODULES_CATALOG.find(m => m.id === modId);
            if (mod && mod.href) openModuleInWorkspace(mod.href, mod.id);
        }

        function popOutCurrentWorkspaceModule() {
            if (!activeWorkspaceHref) return;
            const url = activeWorkspaceHref;
            const modId = activeWorkspaceModId;
            const keyToDrop = activeWorkspaceKey;
            const mod = (typeof MODULES_CATALOG !== 'undefined' && modId) ? MODULES_CATALOG.find(m => m.id === modId) : null;
            closeModuleWorkspace(true);
            if (keyToDrop) destroyWorkspacePoolEntry(keyToDrop);
            openModuleUrl(url, (mod && mod.winName) || 'WIN_SYS_MODULE', true, modId);
        }

        window.addEventListener('popstate', () => {
            const overlay = document.getElementById('hubModuleWorkspaceOverlay');
            if (overlay && overlay.classList.contains('is-open')) {
                closeModuleWorkspace(true);
            }
        });

        window.addEventListener('message', (ev) => {
            if (ev && ev.data && ev.data.type === 'FLOWSYSTEM_CLOSE_WORKSPACE') {
                closeModuleWorkspace(false);
            }
        });

        window.addEventListener('storage', (ev) => {
            if (ev && ev.key === 'SYS08_ZERO_COST_PREF_V1') {
                try {
                    if (typeof invalidateHealthReportCache === 'function') invalidateHealthReportCache();
                    if (typeof renderHealthQuickReport === 'function') renderHealthQuickReport(null, true);
                } catch (e) {}
            }
        });

        async function openModuleUrl(url, winName, forceNewWindow = false, modId = null) {
            if (window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx('open');
            if (!isSessionVerifiedUnlocked()) {
                expandLevel2Overview();
                openProfileModal();
                await showNotice("進入系統前，請先選取操作身分並完成密碼驗證！", "強制身分驗證", "info");
                return;
            }
            if (isMandatoryBackupLocked) {
                expandLevel2Overview();
                await promptMandatoryBackupLockNotice();
                return;
            }

            if (!forceNewWindow && !multiWindowMode) {
                if (window.HubRetroAudioEngine && window.HubRetroAudioEngine.isSeamlessWorkspaceEnabled()) {
                    openModuleInWorkspace(url, modId);
                    return;
                }
                markInternalModuleNavigation();
                window.location.href = url;
                return;
            }
            if (isMobileDevice() && !forceNewWindow) {
                if (window.HubRetroAudioEngine && window.HubRetroAudioEngine.isSeamlessWorkspaceEnabled()) {
                    openModuleInWorkspace(url, modId);
                    return;
                }
                markInternalModuleNavigation();
                window.location.href = url;
                return;
            }
            if (modId && window.HubRetroAudioEngine) {
                window.HubRetroAudioEngine.enterModule(modId);
            }

            const availW = (window.screen && screen.availWidth) ? screen.availWidth : 1280;
            const availH = (window.screen && screen.availHeight) ? screen.availHeight : 840;
            const availLeft = (window.screen && typeof window.screen.availLeft === 'number') ? window.screen.availLeft : 0;
            const availTop = (window.screen && typeof window.screen.availTop === 'number') ? window.screen.availTop : 0;

            const width = Math.min(1280, Math.max(960, availW - 60));
            const height = Math.min(840, Math.max(680, availH - 60));

            const step = openedWindowOffsetStep % 6;
            openedWindowOffsetStep++;

            const baseLeft = availLeft + Math.max(20, Math.floor((availW - width) / 2) - 60);
            const baseTop = availTop + Math.max(20, Math.floor((availH - height) / 2) - 40);
            const maxLeft = availLeft + Math.max(0, availW - width);
            const maxTop = availTop + Math.max(0, availH - height);
            const left = Math.min(maxLeft, baseLeft + step * 36);
            const top = Math.min(maxTop, baseTop + step * 28);

            const features = `popup=yes,resizable=yes,scrollbars=yes,width=${width},height=${height},left=${left},top=${top}`;
            const childWin = window.open(url, winName || 'WIN_SYS_MODULE', features);

            if (!childWin) {
                await showNotice("瀏覽器已攔截彈出式視窗！\n請在網址列右側點選「允許此網站顯示彈出式視窗」，即可同時開啟 2~4 份報表並排檢視。", "彈出視窗受阻", "info");
                return;
            }
            try { childWin.focus(); } catch (err) {}
        }

        function initSyncChannel() {
            if (typeof BroadcastChannel === 'undefined') return;
            try {
                syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
                syncChannel.onmessage = async (event) => {
                    const msg = event && event.data;
                    if (!msg || typeof msg !== 'object') return;
                    if (msg.type === 'DATA_UPDATED') {
                        const sharedSnapshot = await readAllModulesSnapshotOnce();
                        await saveCurrentProfileSnapshot(sharedSnapshot, false);
                        await refreshHubStatus(sharedSnapshot);
                        await renderHealthQuickReport(sharedSnapshot);
                    }
                };
            } catch (e) {}
        }

        function broadcastProfileChanged(profileId) {
            if (!syncChannel) return;
            try { syncChannel.postMessage({ type: 'PROFILE_CHANGED', profileId: profileId || null, timestamp: Date.now() }); } catch (e) {}
        }

        function broadcastDataUpdated(sourceTag = 'INDEX_HUB') {
            if (!syncChannel) return;
            try { syncChannel.postMessage({ type: 'DATA_UPDATED', source: sourceTag, timestamp: Date.now() }); } catch (e) {}
        }

        /* =============================================================
           中樞跨模組自動報價同步引擎 (整合 SYS_07 ETF + SYS_09 股票質押與大盤)
           ============================================================= */
        const QUOTE_SYNC_COOLDOWN_MS = 10 * 60 * 1000;
        const MARKET_CLOSE_PRICES_KEY = 'etf_rank_close_prices_v1';
        let hubQuoteSyncInFlight = false;

        const HubAutoQuoteEngine = {
            twseDailyCache: null,
            taiexCache: null,

            extractStockCode(rawStr) {
                if (!rawStr || typeof rawStr !== 'string') return null;
                const cleaned = rawStr.trim().toUpperCase();
                const twMatch = cleaned.match(/\b\d{4,6}[A-Z]{0,2}\b/);
                if (twMatch) return twMatch[0];
                const usMatch = cleaned.match(/\b[A-Z]{1,5}(?:\.[A-Z]{1,2})?\b/);
                if (usMatch) return usMatch[0];
                return null;
            },

            isTaiwanTicker(code) {
                return /^\d{4,6}[A-Z]{0,2}$/.test(String(code || '').trim().toUpperCase());
            },

            async fetchBatchFromCustomGas(gasUrl, codes, timeoutMs = 9500) {
                const prices = {};
                const prevCloses = {};
                const sources = {};
                const sep = gasUrl.includes('?') ? '&' : '?';
                const wantIndex = codes.some(c => c === 'TAIEX' || c === 'TPEX');
                const wantFutures = codes.includes('TXF');
                const isTwStock = (c) => /^\d{4,6}[A-Z]?$/i.test(String(c || ''));
                const stockCodes = codes.filter(c => isTwStock(c));
                const globalCodes = codes.filter(c => c !== 'TAIEX' && c !== 'TPEX' && c !== 'TXF' && !isTwStock(c));
                const idxParam = wantIndex ? '&includeIndex=1' : '';
                const futParam = wantFutures ? '&includeFutures=1' : '';
                const glbParam = globalCodes.length ? `&globalSymbols=${encodeURIComponent(globalCodes.join(','))}` : '';
                const target = `${gasUrl}${sep}symbols=${encodeURIComponent(stockCodes.join(','))}${idxParam}${futParam}${glbParam}&_t=${Date.now()}`;
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), timeoutMs);
                try {
                    const res = await fetch(target, { signal: controller.signal, redirect: 'follow' });
                    clearTimeout(timer);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const data = await res.json();
                    if (data && data.prices) {
                        codes.forEach(c => {
                            const val = parseFloat(data.prices[c]);
                            if (!isNaN(val) && val > 0) {
                                prices[c] = parseFloat(val.toFixed(2));
                                sources[c] = (data.sources && data.sources[c]) ? data.sources[c] : 'TWSE_MIS';
                                const rawPrev = data.prevCloses ? parseFloat(data.prevCloses[c]) : NaN;
                                if (!isNaN(rawPrev) && rawPrev > 0) {
                                    prevCloses[c] = parseFloat(rawPrev.toFixed(2));
                                } else if (data.changes && !isNaN(parseFloat(data.changes[c]))) {
                                    const pPrev = val - parseFloat(data.changes[c]);
                                    if (pPrev > 0) prevCloses[c] = parseFloat(pPrev.toFixed(2));
                                }
                            }
                        });
                    }
                    if (data && data.indices && typeof data.indices === 'object') {
                        Object.keys(data.indices).forEach(k => {
                            const idxObj = data.indices[k];
                            if (!idxObj || typeof idxObj !== 'object') return;
                            const val = parseFloat(idxObj.price);
                            if (!isNaN(val) && val > 0) {
                                prices[k] = parseFloat(val.toFixed(2));
                                sources[k] = idxObj.source || 'TWSE_MIS';
                                const rawPrev = parseFloat(idxObj.prevClose);
                                if (!isNaN(rawPrev) && rawPrev > 0) {
                                    prevCloses[k] = parseFloat(rawPrev.toFixed(2));
                                } else if (!isNaN(parseFloat(idxObj.change))) {
                                    const pPrev = val - parseFloat(idxObj.change);
                                    if (pPrev > 0) prevCloses[k] = parseFloat(pPrev.toFixed(2));
                                }
                            }
                        });
                    }
                    return { prices, prevCloses, sources };
                } catch (e) {
                    clearTimeout(timer);
                    throw e;
                }
            },

            async fetchPriceFromFinMind(code, timeoutMs = 6500) {
                const isIndex = code === 'TAIEX';
                if (!isIndex && !this.isTaiwanTicker(code)) return null;
                const startDt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
                const url = `https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockPrice&data_id=${encodeURIComponent(code)}&start_date=${startDt}`;
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), timeoutMs);
                try {
                    const res = await fetch(url, { signal: controller.signal });
                    clearTimeout(timer);
                    if (!res.ok) return null;
                    const json = await res.json();
                    if (json && Array.isArray(json.data) && json.data.length > 0) {
                        for (let i = json.data.length - 1; i >= 0; i--) {
                            const closeVal = parseFloat(json.data[i].close);
                            if (!isNaN(closeVal) && closeVal > 0) {
                                let prevClose = null;
                                for (let j = i - 1; j >= 0; j--) {
                                    const pv = parseFloat(json.data[j].close);
                                    if (!isNaN(pv) && pv > 0) {
                                        prevClose = isIndex ? Math.round(pv) : parseFloat(pv.toFixed(2));
                                        break;
                                    }
                                }
                                if (prevClose === null && json.data[i].spread !== undefined) {
                                    const sp = parseFloat(json.data[i].spread);
                                    if (!isNaN(sp) && (closeVal - sp) > 0) {
                                        prevClose = isIndex ? Math.round(closeVal - sp) : parseFloat((closeVal - sp).toFixed(2));
                                    }
                                }
                                return {
                                    price: isIndex ? Math.round(closeVal) : parseFloat(closeVal.toFixed(2)),
                                    prevClose,
                                    source: `FinMind收盤(${json.data[i].date || '最新'})`
                                };
                            }
                        }
                    }
                } catch (e) {
                    clearTimeout(timer);
                }
                return null;
            },

            parseOfficialTradeDate(raw) {
                const s = String(raw || '').trim();
                if (!s) return '';
                let m = s.match(/^(\d{4})[\/\-]?(\d{2})[\/\-]?(\d{2})$/);
                if (m) return `${m[1]}-${m[2]}-${m[3]}`;
                m = s.match(/^(\d{2,3})[\/\-]?(\d{2})[\/\-]?(\d{2})$/);
                if (m) return `${parseInt(m[1], 10) + 1911}-${m[2]}-${m[3]}`;
                return '';
            },

            async fetchJsonWithCorsFallback(url, timeoutMs = 15000) {
                const routes = [
                    { u: url, ms: Math.min(4000, timeoutMs) },
                    { u: `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`, ms: timeoutMs },
                    { u: `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`, ms: timeoutMs },
                    { u: `https://corsproxy.io/?${encodeURIComponent(url)}`, ms: Math.min(12000, timeoutMs) }
                ];
                const attempts = routes.map(r => (async () => {
                    const controller = new AbortController();
                    const timer = setTimeout(() => controller.abort(), r.ms);
                    try {
                        const res = await fetch(r.u, { signal: controller.signal });
                        clearTimeout(timer);
                        if (!res.ok) throw new Error('HTTP ' + res.status);
                        const txt = await res.text();
                        if (!txt || txt.trim().length < 2) throw new Error('empty');
                        const data = JSON.parse(txt);
                        if (!data || (Array.isArray(data) && data.length === 0)) throw new Error('no data');
                        return data;
                    } catch (e) {
                        clearTimeout(timer);
                        throw e;
                    }
                })());
                try {
                    return await Promise.any(attempts);
                } catch (e) {
                    return null;
                }
            },

            async fetchAllMarketClosePrices(timeoutMs = 15000, gasUrl = '') {
                if (this.twseDailyCache && Object.keys(this.twseDailyCache).length >= 100) {
                    return { pricesMap: { ...this.twseDailyCache }, tradeDate: this.twseTradeDate || '' };
                }
                const cleanGas = (gasUrl || '').trim();
                if (cleanGas && cleanGas.startsWith('http')) {
                    const controller = new AbortController();
                    const timer = setTimeout(() => controller.abort(), timeoutMs);
                    try {
                        const sep = cleanGas.includes('?') ? '&' : '?';
                        const res = await fetch(`${cleanGas}${sep}action=all_market_close&_t=${Date.now()}`, {
                            signal: controller.signal,
                            redirect: 'follow'
                        });
                        clearTimeout(timer);
                        if (res.ok) {
                            const data = await res.json();
                            if (data && data.prices && typeof data.prices === 'object' && Object.keys(data.prices).length >= 50) {
                                const gasMap = {};
                                let gasDate = this.parseOfficialTradeDate(data.asOf) || (data.asOf || '');
                                Object.keys(data.prices).forEach(k => {
                                    const entry = data.prices[k];
                                    const p = (typeof entry === 'object' && entry !== null) ? parseFloat(entry.price) : parseFloat(entry);
                                    if (!isNaN(p) && p > 0) {
                                        const c = String(k).trim().toUpperCase();
                                        const d = (entry && entry.date) ? (this.parseOfficialTradeDate(entry.date) || entry.date) : gasDate;
                                        if (d && d > gasDate) gasDate = d;
                                        gasMap[c] = {
                                            price: parseFloat(p.toFixed(2)),
                                            source: (entry && entry.source) ? entry.source : 'GAS盤後總表',
                                            date: d || ''
                                        };
                                    }
                                });
                                if (Object.keys(gasMap).length >= 50) {
                                    this.twseDailyCache = gasMap;
                                    this.twseTradeDate = gasDate;
                                    return { pricesMap: gasMap, tradeDate: gasDate };
                                }
                            }
                        }
                    } catch (e) {
                        clearTimeout(timer);
                    }
                }
                const endpoints = [
                    { url: 'https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL', codeKey: 'Code', priceKey: 'ClosingPrice', dateKey: 'Date', tag: 'TWSE盤後' },
                    { url: 'https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes', codeKey: 'SecuritiesCompanyCode', priceKey: 'Close', dateKey: 'Date', tag: 'TPEX盤後' }
                ];
                const map = {};
                let latestDate = '';
                let twseCount = 0;
                await Promise.all(endpoints.map(async (ep) => {
                    const arr = await this.fetchJsonWithCorsFallback(ep.url, timeoutMs);
                    if (Array.isArray(arr)) {
                        arr.forEach(row => {
                            const c = String(row[ep.codeKey] || '').trim().toUpperCase();
                            const p = parseFloat(String(row[ep.priceKey] || '').replace(/,/g, ''));
                            const d = this.parseOfficialTradeDate(row[ep.dateKey]);
                            if (d && d > latestDate) latestDate = d;
                            if (c && !isNaN(p) && p > 0) {
                                const rawChg = parseFloat(String(row.Change ?? row.change ?? '').replace(/[,+]/g, ''));
                                const prevC = (!isNaN(rawChg) && (p - rawChg) > 0) ? parseFloat((p - rawChg).toFixed(2)) : null;
                                map[c] = { price: parseFloat(p.toFixed(2)), prevClose: prevC, source: ep.tag, date: d || '' };
                                if (ep.tag === 'TWSE盤後') twseCount++;
                            }
                        });
                    }
                }));

                // 若 1.2MB 的 STOCK_DAY_ALL 逾時，自動啟用 60KB 超輕量 TWSE MIS all_etf.txt 補齊全上市 ETF 市價
                if (twseCount < 50) {
                    const misJson = await this.fetchJsonWithCorsFallback('https://mis.twse.com.tw/stock/data/all_etf.txt', 12000);
                    if (misJson && Array.isArray(misJson.a1)) {
                        misJson.a1.forEach(grp => {
                            if (!grp || !Array.isArray(grp.msgArray)) return;
                            grp.msgArray.forEach(row => {
                                const c = String(row.a || '').trim().toUpperCase();
                                const p = parseFloat(String(row.e || '').replace(/,/g, ''));
                                const d = this.parseOfficialTradeDate(row.i);
                                if (d && d > latestDate) latestDate = d;
                                if (c && !isNaN(p) && p > 0 && !map[c]) {
                                    map[c] = { price: parseFloat(p.toFixed(2)), source: 'TWSE_MIS', date: d || '' };
                                }
                            });
                        });
                    }
                }

                if (Object.keys(map).length > 0) {
                    this.twseDailyCache = map;
                    this.twseTradeDate = latestDate;
                }
                return { pricesMap: map, tradeDate: latestDate };
            },

            async fetchPriceFromTwseOpenApi(code, timeoutMs = 4500) {
                if (code === 'TAIEX') {
                    if (!this.taiexCache) {
                        const controller = new AbortController();
                        const timer = setTimeout(() => controller.abort(), timeoutMs);
                        try {
                            const res = await fetch('https://openapi.twse.com.tw/v1/exchangeReport/FMTQIK', { signal: controller.signal });
                            clearTimeout(timer);
                            if (res.ok) {
                                const arr = await res.json();
                                if (Array.isArray(arr) && arr.length > 0) {
                                    for (let i = arr.length - 1; i >= 0; i--) {
                                        const val = parseFloat(String(arr[i].TAIEX || '').replace(/,/g, ''));
                                        if (!isNaN(val) && val > 0) {
                                            let prevVal = null;
                                            for (let j = i - 1; j >= 0; j--) {
                                                const pv = parseFloat(String(arr[j].TAIEX || '').replace(/,/g, ''));
                                                if (!isNaN(pv) && pv > 0) { prevVal = Math.round(pv); break; }
                                            }
                                            this.taiexCache = { price: Math.round(val), prevClose: prevVal, source: 'TWSE盤後' };
                                            break;
                                        }
                                    }
                                }
                            }
                        } catch (e) {
                            clearTimeout(timer);
                        }
                    }
                    return this.taiexCache;
                }

                if (!this.isTaiwanTicker(code)) return null;
                if (!this.twseDailyCache || Object.keys(this.twseDailyCache).length === 0) {
                    await this.fetchAllMarketClosePrices(timeoutMs);
                }
                return (this.twseDailyCache && this.twseDailyCache[code]) ? this.twseDailyCache[code] : null;
            },

            async fetchPriceFromYahooStaggered(code, timeoutMs = 4500) {
                if (code === 'TXF') return null; // 台指期夜盤由 GAS 直連期交所抓取
                const isIndex = code === 'TAIEX';
                const isGlobal = !isIndex && !this.isTaiwanTicker(code);
                const symbols = isIndex ? ['^TWII'] : (this.isTaiwanTicker(code) ? [`${code}.TW`, `${code}.TWO`] : [code]);
                const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
                const proxies = [
                    (u) => `https://corsproxy.io/?${encodeURIComponent(u)}`,
                    (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`
                ];

                for (const sym of symbols) {
                    for (let hIdx = 0; hIdx < hosts.length; hIdx++) {
                        const qStr = isGlobal ? 'interval=1m&range=1d&includePrePost=true' : 'interval=1d&range=5d';
                        const targetUrl = `https://${hosts[hIdx]}/v8/finance/chart/${encodeURIComponent(sym)}?${qStr}`;
                        const proxyFn = proxies[hIdx % proxies.length];
                        const controller = new AbortController();
                        const timer = setTimeout(() => controller.abort(), timeoutMs);
                        try {
                            const res = await fetch(proxyFn(targetUrl), { signal: controller.signal });
                            clearTimeout(timer);
                            if (!res.ok) continue;
                            const data = await res.json();
                            const result = data?.chart?.result?.[0];
                            const meta = result?.meta;
                            let rawP = meta ? (meta.regularMarketPrice || meta.chartPreviousClose) : null;
                            let srcLabel = meta && meta.regularMarketPrice ? 'Yahoo即時' : 'Yahoo前收';
                            if (isGlobal && result?.indicators?.quote?.[0]?.close) {
                                const closes = result.indicators.quote[0].close;
                                for (let j = closes.length - 1; j >= 0; j--) {
                                    if (typeof closes[j] === 'number' && closes[j] > 0) {
                                        if (!sym.includes('=F') && !sym.startsWith('^') && !sym.includes('-USD') && rawP && Math.abs(closes[j] - rawP) > 0.0001) {
                                            rawP = closes[j];
                                            srcLabel = 'Yahoo_23H';
                                        } else if (!(rawP > 0)) {
                                            rawP = closes[j];
                                        }
                                        break;
                                    }
                                }
                            }
                            const rawPrev = meta ? (meta.chartPreviousClose || meta.previousClose) : null;
                            if (rawP && rawP > 0) {
                                const dec = (sym === 'TWD=X') ? 3 : (isIndex ? 0 : (rawP >= 1000 ? 1 : 2));
                                return {
                                    price: dec === 0 ? Math.round(Number(rawP)) : parseFloat(Number(rawP).toFixed(dec)),
                                    prevClose: (rawPrev && rawPrev > 0) ? (dec === 0 ? Math.round(Number(rawPrev)) : parseFloat(Number(rawPrev).toFixed(dec))) : null,
                                    source: srcLabel
                                };
                            }
                        } catch (e) {
                            clearTimeout(timer);
                        }
                    }
                }
                return null;
            },

            async fetchBatch(codes, gasUrl = '', onProgress = null) {
                const uniqueCodes = [...new Set(codes.map(c => c === 'TAIEX' ? 'TAIEX' : this.extractStockCode(c)).filter(Boolean))];
                const priceMap = {};
                const prevCloseMap = {};
                const sourceMap = {};
                const failedCodes = [];

                if (uniqueCodes.length === 0) return { priceMap, prevCloseMap, sourceMap, failedCodes };

                this.twseDailyCache = null;
                this.taiexCache = null;

                const cleanGas = (gasUrl || '').trim();
                if (cleanGas && cleanGas.startsWith('http')) {
                    try {
                        if (onProgress) onProgress('連線 GAS 代理中...');
                        const gasRes = await this.fetchBatchFromCustomGas(cleanGas, uniqueCodes, 9500);
                        Object.assign(priceMap, gasRes.prices);
                        if (gasRes.prevCloses) Object.assign(prevCloseMap, gasRes.prevCloses);
                        Object.assign(sourceMap, gasRes.sources);
                    } catch (e) {
                        console.warn('[HubAutoQuoteEngine] GAS 代理呼叫失敗，降級至原生直連:', e);
                    }
                }

                let remaining = uniqueCodes.filter(c => !priceMap[c]);
                const remainingFm = remaining.filter(c => c === 'TAIEX' || this.isTaiwanTicker(c));
                if (remainingFm.length > 0) {
                    if (onProgress) onProgress(`直連 FinMind (${remainingFm.length} 檔)...`);
                    await Promise.all(
                        remainingFm.map(async (code, idx) => {
                            if (idx > 0) await new Promise(r => setTimeout(r, idx * 120));
                            const fm = await this.fetchPriceFromFinMind(code, 6500);
                            if (fm && fm.price > 0) {
                                priceMap[code] = fm.price;
                                if (fm.prevClose > 0) prevCloseMap[code] = fm.prevClose;
                                sourceMap[code] = fm.source;
                            }
                        })
                    );
                }

                remaining = uniqueCodes.filter(c => !priceMap[c]);
                const remainingTwOpen = remaining.filter(c => c === 'TAIEX' || this.isTaiwanTicker(c));
                if (remainingTwOpen.length > 0) {
                    if (onProgress) onProgress('查詢證交所/櫃買盤後...');
                    for (const code of remainingTwOpen) {
                        const twse = await this.fetchPriceFromTwseOpenApi(code, 4500);
                        if (twse && twse.price > 0) {
                            priceMap[code] = twse.price;
                            if (twse.prevClose > 0) prevCloseMap[code] = twse.prevClose;
                            sourceMap[code] = twse.source;
                        }
                    }
                }

                remaining = uniqueCodes.filter(c => !priceMap[c]);
                if (remaining.length > 0) {
                    for (let i = 0; i < remaining.length; i++) {
                        const code = remaining[i];
                        if (onProgress) onProgress(`備援查詢 (${i + 1}/${remaining.length})...`);
                        if (i > 0) await new Promise(r => setTimeout(r, 250));
                        const yh = await this.fetchPriceFromYahooStaggered(code, 4500);
                        if (yh && yh.price > 0) {
                            priceMap[code] = yh.price;
                            if (yh.prevClose > 0) prevCloseMap[code] = yh.prevClose;
                            sourceMap[code] = yh.source;
                        } else {
                            failedCodes.push(code);
                        }
                    }
                }

                return { priceMap, prevCloseMap, sourceMap, failedCodes };
            }
        };

        function formatQuoteSyncStamp(dateObj = new Date()) {
            const y = dateObj.getFullYear();
            const m = String(dateObj.getMonth() + 1).padStart(2, '0');
            const d = String(dateObj.getDate()).padStart(2, '0');
            const hh = String(dateObj.getHours()).padStart(2, '0');
            const mm = String(dateObj.getMinutes()).padStart(2, '0');
            return `${y}-${m}-${d} ${hh}:${mm}`;
        }

        function setHubQuoteSyncUIState(state, text, tooltip = '') {
            const badge = document.getElementById('hubQuoteSyncBadge');
            const gmbBtn = document.getElementById('gmbSyncQuotesBtn');
            const gmbText = document.getElementById('gmbSyncQuotesText');

            if (badge) {
                if (state === 'hidden') {
                    badge.style.display = 'none';
                } else {
                    badge.style.display = 'inline-flex';
                    badge.style.alignItems = 'center';
                    badge.style.gap = '4px';
                    if (tooltip) badge.title = tooltip;

                    if (state === 'loading') {
                        badge.style.background = '#faeedf';
                        badge.style.color = '#9c5017';
                        badge.style.borderColor = 'rgba(200,111,50,0.4)';
                        badge.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${text}`;
                    } else if (state === 'warn') {
                        badge.style.background = '#fdf3dc';
                        badge.style.color = '#9c5017';
                        badge.style.borderColor = 'rgba(200,111,50,0.38)';
                        badge.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> ${text}`;
                    } else {
                        badge.style.background = '#deeee3';
                        badge.style.color = '#21613e';
                        badge.style.borderColor = 'rgba(33,97,62,0.28)';
                        badge.innerHTML = `<i class="fa-solid fa-bolt"></i> ${text}`;
                    }
                }
            }

            if (gmbBtn) gmbBtn.disabled = (state === 'loading');
            if (gmbText) gmbText.innerText = (state === 'loading') ? '同步中...' : '同步收盤現價';
        }

        function refreshQuoteSyncBadgeFromModules(preloadedValues = null) {
            if (!isSessionVerifiedUnlocked()) {
                setHubQuoteSyncUIState('hidden', '');
                return;
            }
            if (hubQuoteSyncInFlight) return;

            const sys07 = preloadedValues ? preloadedValues.sys07 : null;
            const sys09 = preloadedValues ? preloadedValues.sys09 : null;
            const ts7 = (sys07 && sys07.lastPriceUpdate) ? String(sys07.lastPriceUpdate) : '';
            const ts9 = (sys09 && sys09.lastPriceUpdate) ? String(sys09.lastPriceUpdate) : '';
            const latestTs = ts7 >= ts9 ? ts7 : ts9;
            const latestSrc = ts7 >= ts9
                ? (sys07 && sys07.lastPriceSourceSummary ? sys07.lastPriceSourceSummary : '')
                : (sys09 && sys09.lastPriceSourceSummary ? sys09.lastPriceSourceSummary : '');

            if (latestTs) {
                const shortTime = latestTs.length >= 16 ? latestTs.slice(5, 16) : latestTs;
                setHubQuoteSyncUIState(
                    'success',
                    `同步收盤現價 ${shortTime}`,
                    `最近現價同步：${latestTs}${latestSrc ? ' · ' + latestSrc : ''}\n點擊可立即重新抓取 SYS_07 與 SYS_09 最新收盤現價`
                );
            } else {
                setHubQuoteSyncUIState('idle', '同步收盤現價', '點擊立即同步 SYS_07 與 SYS_09 全標的最新收盤現價');
            }
        }

        function scheduleHubAutoQuoteSync(delayMs = 380) {
            setTimeout(() => {
                triggerHubAutoQuoteSync(false);
            }, delayMs);
        }

        async function triggerHubAutoQuoteSync(force = false) {
            if (hubQuoteSyncInFlight) return;

            if (!isSessionVerifiedUnlocked()) {
                if (force) {
                    await showNotice('請先選取操作身分並完成密碼驗證後，再同步最新現價。', '尚未解鎖身分', 'info');
                    openProfileModal();
                }
                return;
            }

            if (isMandatoryBackupLocked) {
                if (force) await promptMandatoryBackupLockNotice();
                return;
            }

            const currentProfile = getActiveProfileObj();
            if (!currentProfile) return;

            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                setHubQuoteSyncUIState('warn', '離線無法同步', '目前處於離線狀態，連線後可點擊重新同步現價');
                if (force) await showNotice('目前裝置處於離線狀態，無法連線抓取最新現價。', '離線狀態', 'info');
                return;
            }

            const cooldownKey = 'SESSION_QUOTE_SYNC_TS_' + currentProfile.id;
            if (!force) {
                try {
                    const lastSyncMs = parseInt(sessionStorage.getItem(cooldownKey) || '0', 10);
                    if (lastSyncMs && (Date.now() - lastSyncMs) < QUOTE_SYNC_COOLDOWN_MS) {
                        return;
                    }
                } catch (e) {}
            }

            hubQuoteSyncInFlight = true;
            const profileIdAtStart = currentProfile.id;

            try {
                const [sys07, sys09] = await Promise.all([
                    readModuleDataFromStorage('sys07', MODULE_STORAGE_KEYS.sys07),
                    readModuleDataFromStorage('sys09', MODULE_STORAGE_KEYS.sys09)
                ]);

                const codeSet = new Set();
                if (sys07 && sys07.accounts && typeof sys07.accounts === 'object') {
                    Object.values(sys07.accounts).forEach(acc => {
                        if (acc && acc.symbols && typeof acc.symbols === 'object') {
                            Object.keys(acc.symbols).forEach(symKey => {
                                const code = HubAutoQuoteEngine.extractStockCode(symKey);
                                if (code) codeSet.add(code);
                            });
                        }
                    });
                }

                let needTaiex = false;
                if (sys09 && typeof sys09 === 'object') {
                    if (Array.isArray(sys09.pledges)) {
                        sys09.pledges.forEach(p => {
                            (p.items || []).forEach(it => {
                                const code = HubAutoQuoteEngine.extractStockCode(it && it.name);
                                if (code) codeSet.add(code);
                            });
                        });
                    }
                    if ((sys09.repayParams && sys09.repayParams.syncTaiexM4) || (sys09.scenarioParams && sys09.scenarioParams.syncTaiexScenario)) {
                        needTaiex = true;
                    }
                }

                const fetchList = Array.from(codeSet);
                if (needTaiex || (typeof themeSettings === 'object' && themeSettings.heroMarketTickerEnabled !== false)) { if (!fetchList.includes('TAIEX')) fetchList.push('TAIEX'); }

                let centralizedGasUrl = '';
                let globalLsGasUrl = '';
                try {
                    const rawSharedGas = await readModuleDataFromStorage('shared_gas_proxy_url', MODULE_STORAGE_KEYS.shared_gas_proxy_url);
                    if (typeof rawSharedGas === 'string') centralizedGasUrl = rawSharedGas.trim();
                    else if (rawSharedGas && typeof rawSharedGas.url === 'string') centralizedGasUrl = rawSharedGas.url.trim();
                } catch (e) {}
                try {
                    const rawLs = localStorage.getItem(MODULE_STORAGE_KEYS.shared_gas_proxy_url);
                    if (rawLs && rawLs.trim().startsWith('http')) globalLsGasUrl = rawLs.trim();
                } catch (e) {}
                const sharedGasUrl = (
                    centralizedGasUrl ||
                    globalLsGasUrl ||
                    (sys07 && typeof sys07.customQuoteProxyUrl === 'string' && sys07.customQuoteProxyUrl.trim()) ||
                    (sys09 && typeof sys09.customQuoteProxyUrl === 'string' && sys09.customQuoteProxyUrl.trim()) ||
                    DEFAULT_SHARED_GAS_PROXY_URL
                );

                // 優先透過您的專屬 GAS (?action=all_market_close) 一次抓齊全市場收盤價供 SYS_07 模組 4 即時連動
                const allMarketPromise = HubAutoQuoteEngine.fetchAllMarketClosePrices(15000, sharedGasUrl);

                if (fetchList.length === 0) {
                    setHubQuoteSyncUIState('loading', '同步全市場收盤價...');
                    const mktOnly = await allMarketPromise;
                    const mktCnt = Object.keys(mktOnly.pricesMap || {}).length;
                    if (mktCnt > 0) {
                        const todayKey = new Date().toISOString().slice(0, 10);
                        const stamp0 = formatQuoteSyncStamp(new Date());
                        const asOf0 = mktOnly.tradeDate || todayKey;
                        const src0 = sharedGasUrl ? 'GAS全市場盤後' : 'TWSE盤後 / TPEX盤後';
                        const payload0 = { asOf: asOf0, fetchedDay: todayKey, syncedAt: stamp0, sourceSummary: src0, prices: mktOnly.pricesMap };
                        safeLocalSet(MARKET_CLOSE_PRICES_KEY, JSON.stringify(payload0));
                        await raceTimeout(AppStorage.setItem(MARKET_CLOSE_PRICES_KEY, JSON.stringify(payload0)), 1200, null);
                        try { sessionStorage.setItem(cooldownKey, String(Date.now())); } catch (e) {}
                        broadcastDataUpdated('INDEX_AUTO_QUOTE');
                        setHubQuoteSyncUIState('success', `同步收盤現價 ${stamp0.slice(5, 16)}`, `已更新全市場 ${mktCnt} 檔收盤價（${asOf0} · ${src0}）`);
                        if (force) await showNotice(`✅ 已同步全市場 ${mktCnt} 檔最新收盤價（${asOf0} · ${src0}），模組 4 將即時套用。`, '現價同步完成', 'success');
                    } else {
                        setHubQuoteSyncUIState('idle', '同步收盤現價', 'SYS_07 與 SYS_09 目前尚未建立可同步之股票或 ETF 代號');
                        if (force) await showNotice('目前 SYS_07 與 SYS_09 尚無持股標的，請先於「報價代理設定」填入您的免費 GAS 網址即可抓取全市場收盤價。', '無可同步標的', 'info');
                    }
                    return;
                }

                setHubQuoteSyncUIState('loading', `同步收盤現價中...`);

                const [{ priceMap, prevCloseMap, sourceMap, failedCodes }, allMarketRes] = await Promise.all([
                    HubAutoQuoteEngine.fetchBatch(
                        fetchList,
                        sharedGasUrl,
                        (msg) => setHubQuoteSyncUIState('loading', msg)
                    ),
                    allMarketPromise
                ]);

                // 若抓取期間使用者已切換或鎖定身分，立即中止寫回以防跨帳號污染
                if (!isSessionVerifiedUnlocked() || profilesMeta.currentProfileId !== profileIdAtStart) {
                    return;
                }

                const stamp = formatQuoteSyncStamp(new Date());
                if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.ingestQuotes === 'function') {
                    window.HeroMarketTickerEngine.ingestQuotes(priceMap, prevCloseMap, stamp, sourceMap);
                }
                const uniqueSources = [...new Set(Object.values(sourceMap).filter(Boolean))];
                const sourceSummary = uniqueSources.slice(0, 3).join(' / ') || '自動報價';

                let sys07UpdatedItems = 0;
                const sys07UpdatedCodes = new Set();
                if (sys07 && sys07.accounts && typeof sys07.accounts === 'object') {
                    Object.values(sys07.accounts).forEach(acc => {
                        if (!acc || !acc.symbols || typeof acc.symbols !== 'object') return;
                        Object.entries(acc.symbols).forEach(([symKey, symObj]) => {
                            if (!symObj || typeof symObj !== 'object') return;
                            const code = HubAutoQuoteEngine.extractStockCode(symKey);
                            if (code && priceMap[code] > 0) {
                                symObj.currentPrice = priceMap[code];
                                sys07UpdatedItems++;
                                sys07UpdatedCodes.add(code);
                            }
                        });
                    });

                    if (sys07UpdatedItems > 0) {
                        sys07.lastPriceUpdate = stamp;
                        sys07.lastPriceSourceSummary = sourceSummary;
                        await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys07, JSON.stringify(sys07)), 1200, null);
                    }
                }

                let sys09UpdatedItems = 0;
                const sys09UpdatedCodes = new Set();
                let taiexUpdated = false;
                if (sys09 && typeof sys09 === 'object') {
                    if (Array.isArray(sys09.pledges)) {
                        sys09.pledges.forEach(p => {
                            (p.items || []).forEach(it => {
                                if (!it || typeof it !== 'object') return;
                                const code = HubAutoQuoteEngine.extractStockCode(it.name);
                                if (code && priceMap[code] > 0) {
                                    it.currentPrice = priceMap[code];
                                    sys09UpdatedItems++;
                                    sys09UpdatedCodes.add(code);
                                }
                            });
                        });
                    }
                    if (needTaiex && priceMap['TAIEX'] > 0) {
                        if (sys09.repayParams && sys09.repayParams.syncTaiexM4) {
                            sys09.repayParams.m4 = Math.round(priceMap['TAIEX']);
                            taiexUpdated = true;
                        }
                        if (sys09.scenarioParams && sys09.scenarioParams.syncTaiexScenario) {
                            sys09.scenarioParams.baseIndex = Math.round(priceMap['TAIEX']);
                            taiexUpdated = true;
                        }
                    }

                    if (sys09UpdatedItems > 0 || taiexUpdated) {
                        sys09.lastPriceUpdate = stamp;
                        sys09.lastPriceSourceSummary = sourceSummary;
                        await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys09, JSON.stringify(sys09)), 1200, null);
                    }
                }

                const totalSuccessCodes = Object.keys(priceMap).length;
                if (totalSuccessCodes > 0) {
                    try { sessionStorage.setItem(cooldownKey, String(Date.now())); } catch (e) {}
                    // 合併全市場 TWSE/TPEx 收盤價 ＋ 本次持股 FinMind/GAS 報價寫入共用快取，讓 SYS_07 模組 4 與首頁/SYS_09 來源完全統一
                    let fullMarketSavedCount = 0;
                    let fullMarketAsOf = '';
                    try {
                        const todayKey = new Date().toISOString().slice(0, 10);
                        const mergedMarket = { ...((allMarketRes && allMarketRes.pricesMap) || {}) };
                        let detectedAsOf = (allMarketRes && allMarketRes.tradeDate) ? allMarketRes.tradeDate : '';
                        Object.keys(priceMap).forEach(code => {
                            if (code === 'TAIEX' || !(priceMap[code] > 0)) return;
                            const srcStr = sourceMap[code] || '自動報價';
                            const dm = String(srcStr).match(/(\d{4}-\d{2}-\d{2})/);
                            const rowDt = dm ? dm[1] : detectedAsOf;
                            if (dm && dm[1] > detectedAsOf) detectedAsOf = dm[1];
                            mergedMarket[code] = { price: priceMap[code], source: srcStr, date: rowDt || '' };
                        });
                        fullMarketSavedCount = Object.keys(mergedMarket).length;
                        if (fullMarketSavedCount > 0) {
                            fullMarketAsOf = detectedAsOf || todayKey;
                            const marketPayload = {
                                asOf: fullMarketAsOf,
                                fetchedDay: todayKey,
                                syncedAt: stamp,
                                sourceSummary: sourceSummary + (Object.keys((allMarketRes && allMarketRes.pricesMap) || {}).length > 0 && !sourceSummary.includes('TWSE') ? ' / TWSE盤後' : ''),
                                prices: mergedMarket
                            };
                            const payloadStr = JSON.stringify(marketPayload);
                            safeLocalSet(MARKET_CLOSE_PRICES_KEY, payloadStr);
                            await raceTimeout(AppStorage.setItem(MARKET_CLOSE_PRICES_KEY, payloadStr), 1200, null);
                        }
                    } catch (e) {}

                    const refreshedAll = await saveCurrentProfileSnapshot(null, true);
                    await renderHealthQuickReport(refreshedAll);
                    broadcastDataUpdated('INDEX_AUTO_QUOTE');

                    const shortTime = stamp.slice(5, 16);
                    const warnSuffix = failedCodes.length > 0 ? ` (略過 ${failedCodes.length})` : '';
                    setHubQuoteSyncUIState(
                        failedCodes.length > 0 ? 'warn' : 'success',
                        `同步收盤現價 ${shortTime}${warnSuffix}`,
                        `同步時間：${stamp}\n來源：${sourceSummary}\nSYS_07 更新 ${sys07UpdatedCodes.size} 檔、SYS_09 更新 ${sys09UpdatedCodes.size} 檔${taiexUpdated ? ' + 加權指數 ' + priceMap['TAIEX'] : ''}\n全市場 ETF 排行快取（模組 4）：已備妥 ${fullMarketSavedCount} 檔（${fullMarketAsOf || '最新'}）${failedCodes.length > 0 ? '\n未取得：' + failedCodes.join(', ') : ''}`
                    );

                    if (force) {
                        const summaryLines = [
                            `✅ 已完成跨系統現價同步（${stamp}）`,
                            `• 資料來源：${sourceSummary}`,
                            `• SYS_07 ETF 投資組合：更新 ${sys07UpdatedCodes.size} 檔標的（${sys07UpdatedItems} 筆帳戶持倉）`,
                            `• SYS_09 股票質押系統：更新 ${sys09UpdatedCodes.size} 檔擔保品（${sys09UpdatedItems} 筆合約明細）${taiexUpdated ? `、加權指數 ${priceMap['TAIEX'].toLocaleString('zh-TW')}` : ''}`,
                            `• SYS_07 模組 4 全市場收盤價：已備妥 ${fullMarketSavedCount} 檔（基準日 ${fullMarketAsOf || '最新'}）`
                        ];
                        if (failedCodes.length > 0) {
                            summaryLines.push(`• ⚠️ 未取得報價：${failedCodes.join('、')}`);
                        }
                        await showNotice(summaryLines.join('\n'), '現價同步完成', 'success');
                    }
                } else {
                    setHubQuoteSyncUIState('warn', '現價同步失敗', '無法連線取得行情，點擊可重試');
                    if (force) {
                        await showNotice('本次無法從報價來源取得現價（可能為網路受限或代理逾時），請稍後再試或檢查專屬 GAS 代理網址。', '同步未成功', 'error');
                    }
                }
            } catch (err) {
                console.warn('[triggerHubAutoQuoteSync] 自動更新現價發生異常:', err);
                setHubQuoteSyncUIState('warn', '同步異常', '點擊可重新嘗試同步現價');
                if (force) {
                    await showNotice(`同步現價時發生異常：${err.message || err}`, '同步失敗', 'error');
                }
            } finally {
                hubQuoteSyncInFlight = false;
            }
        }

        let deferredInstallPrompt = null;
        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            deferredInstallPrompt = e;
            const installBtn = document.getElementById('btnInstallPwa');
            if (installBtn) installBtn.style.display = 'inline-flex';
        });

        async function triggerPwaInstall() {
            if (!deferredInstallPrompt) return;
            deferredInstallPrompt.prompt();
            const { outcome } = await deferredInstallPrompt.userChoice;
            if (outcome === 'accepted') {
                const installBtn = document.getElementById('btnInstallPwa');
                if (installBtn) installBtn.style.display = 'none';
            }
            deferredInstallPrompt = null;
        }

        function registerPwaServiceWorker() {
            if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
                navigator.serviceWorker.register('service-worker.js')
                    .then(() => {
                        const pwaBadge = document.getElementById('pwaStatusBadge');
                        if (pwaBadge) pwaBadge.style.display = 'inline-block';
                    })
                    .catch(() => {});
            }
        }

        function bufferToBase64(buffer) {
            const bytes = new Uint8Array(buffer);
            const CHUNK_SIZE = 0x8000;
            let binary = '';
            for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
                binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK_SIZE));
            }
            return btoa(binary);
        }

        function base64ToBuffer(base64) {
            const binary = atob(base64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            return bytes;
        }

        async function sha256(str) {
            const msgBuffer = new TextEncoder().encode(str);
            const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
            return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
        }

        async function deriveKeyFromPassword(password, saltUint8) {
            const enc = new TextEncoder();
            const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(password), { name: "PBKDF2" }, false, ["deriveKey"]);
            return await crypto.subtle.deriveKey(
                { name: "PBKDF2", salt: saltUint8, iterations: 100000, hash: "SHA-256" },
                keyMaterial,
                { name: "AES-GCM", length: 256 },
                false,
                ["encrypt", "decrypt"]
            );
        }

        async function encryptObjectWithPassword(plainObj, password) {
            const dataUint8 = new TextEncoder().encode(JSON.stringify(plainObj));
            const salt = crypto.getRandomValues(new Uint8Array(16));
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const key = await deriveKeyFromPassword(password, salt);
            const cipherBuffer = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, dataUint8);

            return {
                brand: "Personal LifeStyle",
                architectureVersion: "SYS_01-18_FullSuite",
                isEncrypted: true,
                algo: "AES-GCM-256",
                salt: bufferToBase64(salt),
                iv: bufferToBase64(iv),
                ciphertext: bufferToBase64(cipherBuffer)
            };
        }

        async function decryptObjectWithPassword(encryptedEnvelope, password) {
            try {
                const salt = base64ToBuffer(encryptedEnvelope.salt);
                const iv = base64ToBuffer(encryptedEnvelope.iv);
                const cipherData = base64ToBuffer(encryptedEnvelope.ciphertext);
                const key = await deriveKeyFromPassword(password, salt);
                const decryptedBuffer = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, key, cipherData);
                return JSON.parse(new TextDecoder().decode(decryptedBuffer));
            } catch (err) {
                throw new Error("密碼錯誤或檔案已損毀！");
            }
        }

        function isProfileUnlockedInSession(profileId) {
            if (!profileId) return false;
            try { return sessionStorage.getItem('SESSION_UNLOCKED_' + profileId) === 'true'; } catch (e) { return false; }
        }

        function isSessionVerifiedUnlocked() {
            const current = getActiveProfileObj();
            if (!current) return false;
            return isProfileUnlockedInSession(current.id);
        }

        function markProfileUnlockedInSession(profileId, plainPassword = null) {
            if (!profileId) return;
            try {
                sessionStorage.setItem('SESSION_UNLOCKED_' + profileId, 'true');
                if (plainPassword) sessionStorage.setItem('SESSION_PWD_' + profileId, plainPassword);
            } catch (e) {}
            if (window.FlowTodoSticky && typeof window.FlowTodoSticky.syncAuthVisibility === 'function') {
                window.FlowTodoSticky.syncAuthVisibility();
            }
        }

        function clearProfileUnlockedState(profileId) {
            if (!profileId) return;
            try {
                sessionStorage.removeItem('SESSION_UNLOCKED_' + profileId);
                sessionStorage.removeItem('SESSION_PWD_' + profileId);
                sessionStorage.removeItem('SESSION_TEMP_DEVICE_' + profileId);
            } catch (e) {}
            if (window.FlowTodoSticky && typeof window.FlowTodoSticky.syncAuthVisibility === 'function') {
                window.FlowTodoSticky.syncAuthVisibility();
            }
        }

        function setTempDeviceModeForProfile(profileId, enabled) {
            if (!profileId) return;
            try {
                if (enabled) sessionStorage.setItem('SESSION_TEMP_DEVICE_' + profileId, 'true');
                else sessionStorage.removeItem('SESSION_TEMP_DEVICE_' + profileId);
            } catch (e) {}
        }

        function isCurrentSessionTempDevice() {
            const current = getActiveProfileObj();
            if (!current || !isSessionVerifiedUnlocked()) return false;
            if (isTempImportedProfile(current)) return true;
            try { return sessionStorage.getItem('SESSION_TEMP_DEVICE_' + current.id) === 'true'; } catch (e) { return false; }
        }

        function getProfileSessionPassword(profileId) {
            try { return sessionStorage.getItem('SESSION_PWD_' + profileId); } catch (e) { return null; }
        }

        async function lockSystemSession() {
            if (profilesMeta.currentProfileId) {
                await saveCurrentProfileSnapshot();
                clearProfileUnlockedState(profilesMeta.currentProfileId);
            }
            hasShownMandatoryLockModalForProfileId = null;
            closeMandatoryBackupLockModal();
            await updateUIState();
            openProfileModal();
        }

        async function readModuleDataFromStorage(key, defaultStorageKey) {
            if (key === 'sys04') {
                const primaryRaw = await raceTimeout(AppStorage.getItem(MODULE_STORAGE_KEYS.sys04), 800, safeLocalGet(MODULE_STORAGE_KEYS.sys04));
                if (primaryRaw && primaryRaw !== '{}' && primaryRaw !== '[]' && primaryRaw !== 'null') {
                    try {
                        const parsed = (typeof primaryRaw === 'string') ? JSON.parse(primaryRaw) : primaryRaw;
                        if (parsed && typeof parsed === 'object' && (parsed.detailsData || parsed.startYear || parsed.categories || parsed.accounts)) return parsed;
                    } catch (e) {}
                }

                for (const alias of SYS04_ALIASES) {
                    if (alias === MODULE_STORAGE_KEYS.sys04) continue;
                    const raw = safeLocalGet(alias);
                    if (raw && raw !== '{}' && raw !== '[]' && raw !== 'null') {
                        try {
                            const parsed = JSON.parse(raw);
                            if (parsed && typeof parsed === 'object' && (parsed.detailsData || parsed.startYear || parsed.categories || parsed.accounts)) return parsed;
                        } catch (e) {}
                    }
                }
                return null;
            }

            const rawVal = await raceTimeout(AppStorage.getItem(defaultStorageKey), 800, safeLocalGet(defaultStorageKey));
            if (rawVal && rawVal !== '{}' && rawVal !== '[]' && rawVal !== 'null') {
                try { return (typeof rawVal === 'string') ? JSON.parse(rawVal) : rawVal; } catch (e) { return rawVal; }
            }
            return null;
        }

        /* 統一單次批次讀取所有模組資料，避免快照、狀態列、快報列重複讀取 2~3 輪 */
        async function readAllModulesSnapshotOnce() {
            const entries = Object.entries(MODULE_STORAGE_KEYS);
            const allValues = {};
            await Promise.all(
                entries.map(async ([k, sk]) => { allValues[k] = await readModuleDataFromStorage(k, sk); })
            );
            return allValues;
        }

        async function saveCurrentProfileSnapshot(preloadedValues = null, skipMutationCount = false) {
            if (isSavingSnapshot) return preloadedValues;
            if (!profilesMeta.currentProfileId || !isSessionVerifiedUnlocked()) return preloadedValues;
            const targetProfile = getActiveProfileObj();
            if (!targetProfile) return preloadedValues;

            isSavingSnapshot = true;
            try {
                const rawExist = await raceTimeout(AppStorage.getItem(PROFILE_STORE_PREFIX + targetProfile.id), 1000, safeLocalGet(PROFILE_STORE_PREFIX + targetProfile.id));
                const existSnapshot = rawExist ? (typeof rawExist === 'string' ? JSON.parse(rawExist) : rawExist) : {};
                const snapshot = { ...existSnapshot };
                let mutatedModulesCount = 0;

                const allValues = preloadedValues || await readAllModulesSnapshotOnce();

                for (const [key, freshVal] of Object.entries(allValues)) {
                    if (freshVal !== null && freshVal !== undefined) {
                        const prevStr = existSnapshot[key] !== undefined ? JSON.stringify(existSnapshot[key]) : null;
                        const currStr = JSON.stringify(freshVal);
                        if (prevStr !== currStr) mutatedModulesCount++;
                        snapshot[key] = freshVal;
                    }
                }

                let trackerCount = 0;
                if (window.AppStorage && typeof AppStorage.getBackupTracker === 'function') {
                    try {
                        const tracker = await raceTimeout(AppStorage.getBackupTracker(), 600, null);
                        trackerCount = tracker ? (tracker.changeCount || 0) : 0;
                        if (trackerCount > 0 && typeof AppStorage.resetBackupTracker === 'function') {
                            raceTimeout(AppStorage.resetBackupTracker(), 600, null).catch(() => {});
                        }
                    } catch (e) {}
                }

                const deltaMutations = Math.max(mutatedModulesCount, trackerCount);
                if (!skipMutationCount && deltaMutations > 0) targetProfile.unsavedChangesCount = (targetProfile.unsavedChangesCount || 0) + deltaMutations;

                await raceTimeout(AppStorage.setItem(PROFILE_STORE_PREFIX + targetProfile.id, JSON.stringify(snapshot)), 1200, null);
                targetProfile.updatedAt = new Date().toISOString();
                await persistProfilesMeta();
                return allValues;
            } catch (err) {
                console.warn('[saveCurrentProfileSnapshot] 快照同步異常:', err);
                return preloadedValues;
            } finally {
                isSavingSnapshot = false;
            }
        }

        async function loadProfileDataToStorage(profileId) {
            const raw = await raceTimeout(AppStorage.getItem(PROFILE_STORE_PREFIX + profileId), 1000, safeLocalGet(PROFILE_STORE_PREFIX + profileId));
            const snapshot = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {};

            const tasks = Object.entries(MODULE_STORAGE_KEYS).map(async ([key, storageKey]) => {
                const val = snapshot[key];
                if (val !== undefined && val !== null) {
                    const stringified = (typeof val === 'object') ? JSON.stringify(val) : String(val);
                    if (key === 'sys04') await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys04, stringified), 800, null);
                    else await raceTimeout(AppStorage.setItem(storageKey, stringified), 800, null);
                } else {
                    if (key === 'sys04') {
                        for (const alias of SYS04_ALIASES) await raceTimeout(AppStorage.removeItem(alias), 500, null);
                    } else await raceTimeout(AppStorage.removeItem(storageKey), 500, null);
                }
            });

            await Promise.allSettled(tasks);
            if (typeof clearWorkspaceKeepAliveCache === 'function') {
                try { clearWorkspaceKeepAliveCache(); } catch (e) {}
            }
            if (window.AppStorage && typeof AppStorage.resetBackupTracker === 'function') {
                raceTimeout(AppStorage.resetBackupTracker(), 500, null).catch(() => {});
            }
        }

        async function persistProfilesMeta() {
            const str = JSON.stringify(profilesMeta);
            safeLocalSet(PROFILES_META_KEY, str);
            if (window.AppStorage && typeof AppStorage.setItem === 'function') {
                await raceTimeout(AppStorage.setItem(PROFILES_META_KEY, str), 1000, null);
            }
        }

        async function openStorageDiagModal() {
            const modal = document.getElementById('storageDiagModal');
            if (!modal) return;
            modal.classList.add('show');
            if (window.AppStorage && typeof AppStorage.getStorageDiagnostics === 'function') {
                const diag = await raceTimeout(AppStorage.getStorageDiagnostics(), 1200, null);
                if (diag) {
                    document.getElementById('diagEngine').innerText = diag.engine || 'IndexedDB';
                    if (diag.quotaBytes) {
                        const usageMB = ((diag.usageBytes || 0) / (1024 * 1024)).toFixed(2);
                        const quotaGB = ((diag.quotaBytes || 0) / (1024 * 1024 * 1024)).toFixed(1);
                        document.getElementById('diagIdbUsage').innerText = `${usageMB} MB / ${quotaGB} GB`;
                    } else document.getElementById('diagIdbUsage').innerText = '瀏覽器未提供估算';
                    document.getElementById('diagLsUsage').innerText = `${diag.localStorageKB || '0.0'} KB / 5,120 KB`;
                    document.getElementById('diagTotalKeys').innerText = `${diag.totalKeys || 0} 組`;
                    const cb = document.getElementById('dualWriteToggleCheckbox');
                    if (cb) cb.checked = !!diag.dualWriteMode;
                }
            }
        }

        function closeStorageDiagModal() {
            const modal = document.getElementById('storageDiagModal');
            if (modal) modal.classList.remove('show');
        }

        async function handleToggleDualWrite(checked) {
            if (window.AppStorage && typeof AppStorage.setDualWriteMode === 'function') {
                AppStorage.setDualWriteMode(checked);
                await refreshHubStatus();
                await showNotice(
                    checked
                        ? '已開啟過渡期雙寫保護：資料將同步寫入 IndexedDB 與 localStorage。'
                        : '已關閉 localStorage 雙寫：後續寫入將完全由 IndexedDB 大容量引擎承載，不再受 5MB 限制。',
                    '儲存策略已更新',
                    'success'
                );
            }
        }

        /* -------------------------------------------------------------
           全域財務健康快報列即時計算引擎
           ------------------------------------------------------------- */
        function fmtShortMoney(num) {
            const n = Math.round(Number(num) || 0);
            const sign = n < 0 ? '-' : '';
            const abs = Math.abs(n);
            if (abs >= 100000000) return `${sign}$${(abs / 100000000).toFixed(2)} 億`;
            if (abs >= 1000000) return `${sign}$${(abs / 10000).toFixed(1)} 萬`;
            return `${sign}$${abs.toLocaleString('zh-TW')}`;
        }

        function fmtCompactDualMoney(num) {
            const n = Math.round(Number(num) || 0);
            const sign = n < 0 ? '-' : '';
            const abs = Math.abs(n);
            if (abs >= 100000000) return `${sign}${(abs / 100000000).toFixed(1)}億`;
            if (abs >= 10000) {
                const wan = abs / 10000;
                return `${sign}${wan >= 100 ? Math.round(wan) : wan.toFixed(1)}萬`;
            }
            return `${sign}$${abs.toLocaleString('zh-TW')}`;
        }

        function computeSys07Xirr(cashFlows) {
            if (!cashFlows || cashFlows.length < 2) return 0;
            const sorted = [...cashFlows].sort((a, b) => a.date - b.date);
            const fDate = sorted[0].date;
            function npv(r) {
                let n = 0, df = 0;
                for (let j = 0; j < sorted.length; j++) {
                    const yF = (sorted[j].date - fDate) / (1000 * 60 * 60 * 24 * 365.0);
                    const disc = Math.pow(1 + r, yF);
                    n += sorted[j].amount / disc;
                    df -= (yF * sorted[j].amount) / (disc * (1 + r));
                }
                return { n, df };
            }
            let r = 0.1;
            for (let i = 0; i < 50; i++) {
                const { n, df } = npv(r);
                if (Math.abs(df) < 1e-10) break;
                const nR = r - n / df;
                if (nR <= -0.99 || nR > 10.0) break;
                if (Math.abs(nR - r) < 1e-6) return nR;
                r = nR;
            }
            return r;
        }

        function computeSys07AllAccountsNetWorth(sys07, sys07Ui) {
            if (!sys07 || !sys07.accounts || typeof sys07.accounts !== 'object') return null;
            const accKeys = Object.keys(sys07.accounts);
            if (accKeys.length === 0) return null;

            const ui = (sys07Ui && typeof sys07Ui === 'object') ? sys07Ui : {};
            const exclTaxFees = (ui.tableExcludeTaxFees !== undefined) ? !!ui.tableExcludeTaxFees : (ui.deductSellFees === false);
            const exclDivs = (ui.tableExcludeDividends !== undefined) ? !!ui.tableExcludeDividends : (ui.deductDividends === false);
            const deductSellFees = !exclTaxFees;
            const sellDiscount = parseFloat(ui.sellFeeDiscount);
            const validDiscount = isNaN(sellDiscount) ? 2.8 : sellDiscount;
            const sellMinFee = parseFloat(ui.sellMinFee);
            const validMinFee = isNaN(sellMinFee) ? 1 : sellMinFee;
            const sellTaxRate = parseFloat(ui.sellTaxRate);
            const validTaxRate = isNaN(sellTaxRate) ? 0.1 : sellTaxRate;

            let totalStockVal = 0, totalCash = 0, totalEffCost = 0, totalUnGain = 0;
            const allCfs = [];

            accKeys.forEach(accId => {
                const acc = sys07.accounts[accId];
                if (!acc || typeof acc !== 'object') return;
                totalCash += (parseFloat(acc.availableCash) || 0);

                if (acc.symbols && typeof acc.symbols === 'object') {
                    Object.keys(acc.symbols).forEach(sym => {
                        const symObj = acc.symbols[sym];
                        if (!symObj || typeof symObj !== 'object') return;
                        const trades = [...(symObj.trades || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
                        let shares = 0, avgCost = 0, avgCostNoFees = 0;

                        trades.forEach(t => {
                            const price = parseFloat(t.price) || 0, s = parseFloat(t.shares) || 0;
                            const fee = parseFloat(t.fee) || 0, tax = parseFloat(t.tax) || 0;
                            const grossAmt = price * s;
                            const outF = grossAmt + fee + tax, inF = grossAmt - fee - tax;
                            const activeOut = exclTaxFees ? grossAmt : outF;
                            const activeIn = exclTaxFees ? grossAmt : inF;
                            const d = new Date(t.date);

                            if (t.type === 'BUY') {
                                if (activeOut > 0 && !isNaN(d.getTime())) allCfs.push({ date: d, amount: -activeOut });
                                const newS = shares + s;
                                if (newS > 0) {
                                    avgCost = ((shares * avgCost) + outF) / newS;
                                    avgCostNoFees = ((shares * avgCostNoFees) + grossAmt) / newS;
                                }
                                shares = newS;
                            } else {
                                if (activeIn > 0 && !isNaN(d.getTime())) allCfs.push({ date: d, amount: activeIn });
                                shares = Math.max(0, shares - s);
                                if (shares === 0) {
                                    avgCost = 0;
                                    avgCostNoFees = 0;
                                }
                            }
                        });

                        let divs = 0, grossDivs = 0, divsExclWire = 0;
                        (symObj.dividends || []).forEach(div => {
                            const gr = (parseFloat(div.amountPerShare) || 0) * (parseFloat(div.shares) || 0);
                            const wire = parseFloat(div.wireFee) || 0;
                            const nhid = parseFloat(div.nhidFee) || 0;
                            const net = gr - wire - nhid;
                            grossDivs += gr;
                            divsExclWire += (gr - nhid);
                            divs += net;
                            const payD = new Date(div.payDate);
                            if (net > 0 && !isNaN(payD.getTime())) allCfs.push({ date: payD, amount: net });
                        });

                        const symDivMode = symObj.divDeductionMode || 'FOLLOW_GLOBAL';
                        const effectiveDivMode = symDivMode === 'FOLLOW_GLOBAL'
                            ? (ui.excludeWireFeeInCost ? 'NO_WIRE' : 'NET_ACTUAL')
                            : symDivMode;
                        const costDeductibleDivs = effectiveDivMode === 'NO_WIRE'
                            ? divsExclWire
                            : (effectiveDivMode === 'GROSS_ALL' ? grossDivs : divs);

                        const curPrice = parseFloat(symObj.currentPrice) || 0;
                        const mktVal = shares * curPrice;

                        const estSellFee = (deductSellFees && mktVal > 0 && validDiscount > 0)
                            ? Math.max(validMinFee, Math.floor(mktVal * 0.001425 * (validDiscount / 10)))
                            : 0;
                        const estSellTax = (deductSellFees && mktVal > 0 && validTaxRate > 0)
                            ? Math.floor(mktVal * (validTaxRate / 100))
                            : 0;
                        const estSellCost = estSellFee + estSellTax;
                        const netMktVal = mktVal > 0 ? Math.max(0, mktVal - estSellCost) : 0;

                        if (mktVal > 0) allCfs.push({ date: new Date(), amount: netMktVal });

                        const activeRawCost = exclTaxFees ? (shares * avgCostNoFees) : (shares * avgCost);
                        const effCost = exclDivs ? activeRawCost : (activeRawCost - costDeductibleDivs);
                        const unGain = netMktVal - effCost;

                        totalStockVal += netMktVal;
                        totalEffCost += effCost;
                        totalUnGain += unGain;
                    });
                }
            });

            const totalRoiPct = totalEffCost !== 0 ? (totalUnGain / Math.abs(totalEffCost)) * 100 : 0;
            const rawXirr = computeSys07Xirr(allCfs) * 100;
            const xirrPct = isNaN(rawXirr) ? 0 : rawXirr;

            return { accountCount: accKeys.length, stockVal: totalStockVal, cashVal: totalCash, netWorth: totalStockVal + totalCash, totalRoiPct, xirrPct };
        }

        function resolveSys04SyncLedgersForHub(sys04) {
            if (!sys04 || typeof sys04 !== 'object') return [];
            const defBucket = {
                initialCash: Math.round(parseFloat(sys04.initialCash)) || 0,
                autoRollover: sys04.autoRollover !== false,
                autoWithhold: sys04.autoWithhold !== false,
                closedMonths: sys04.closedMonths || {},
                monthWithholdOverrides: sys04.monthWithholdOverrides || {},
                detailsData: sys04.detailsData || {}
            };
            const ml = sys04.multiLedger;
            if (!ml || !Array.isArray(ml.ledgers) || ml.ledgers.length === 0) {
                if (Object.keys(defBucket.detailsData).length === 0 && !sys04.initialCash) return [];
                return [{ id: 'default', name: '主帳本', icon: '🏠', color: '#2d6a4f', bucket: defBucket }];
            }
            const extraMap = ml.extraLedgersData || {};
            let synced = ml.ledgers.filter(l => l && l.syncToExternal !== false);
            if (synced.length === 0) {
                const defMeta = ml.ledgers.find(l => l && l.id === 'default') || ml.ledgers[0];
                synced = defMeta ? [defMeta] : [];
            }
            return synced.map(l => {
                if (l.id === 'default') {
                    return { id: 'default', name: l.name || '主帳本', icon: l.icon || '🏠', color: l.color || '#2d6a4f', bucket: defBucket };
                }
                const rawB = extraMap[l.id] || {};
                return {
                    id: l.id,
                    name: l.name || '副帳本',
                    icon: l.icon || '📒',
                    color: l.color || '#0284c7',
                    bucket: {
                        initialCash: Math.round(Number(rawB.initialCash) || 0),
                        autoRollover: rawB.autoRollover !== false,
                        autoWithhold: rawB.autoWithhold !== false,
                        closedMonths: rawB.closedMonths || {},
                        monthWithholdOverrides: rawB.monthWithholdOverrides || {},
                        detailsData: rawB.detailsData || {}
                    }
                };
            });
        }

        function computeSys04LatestNetWorth(sys04) {
            const syncedLedgers = resolveSys04SyncLedgersForHub(sys04);
            if (!syncedLedgers || syncedLedgers.length === 0) return null;
            const hasAnyData = syncedLedgers.some(item => Object.keys(item.bucket.detailsData || {}).length > 0 || item.bucket.initialCash !== 0);
            if (!hasAnyData) return null;

            const startYear = parseInt(sys04.startYear, 10) || 2026;
            const now = new Date();
            const curCalYear = now.getFullYear();
            const curCalMonth = now.getMonth();
            const targetY = Math.max(1, Math.min(99, curCalYear - startYear + 1));
            const targetM = (curCalYear >= startYear && curCalYear < startYear + 99) ? curCalMonth : 0;

            let sumRunningCash = 0, sumStockMarket = 0, sumStockPledge = 0, sumCreditLoan = 0;
            let sumDailyCredit = 0, sumDailyCash = 0, sumFixedCredit = 0, sumFixedCash = 0;
            let anyHasLimit = false, sumBudgetLimit = 0, sumDailyExpense = 0;
            let sumInvestTotal = 0, sumInvestStock = 0, sumInvestOther = 0;
            let sumTotalIncome = 0, sumTotalExpense = 0, sumAdjDiff = 0, sumNetFlow = 0;
            const annualNetByYear = {};

            syncedLedgers.forEach(({ bucket }) => {
                const initialCash = Math.round(Number(bucket.initialCash) || 0);
                const autoRollover = bucket.autoRollover !== false;
                const autoWithholdGlobal = bucket.autoWithhold !== false;
                const closedMap = bucket.closedMonths || {};
                const withholdOverrides = bucket.monthWithholdOverrides || {};
                const details = bucket.detailsData || {};

                const getSum = (key) => {
                    const list = details[key];
                    if (!Array.isArray(list) || list.length === 0) return 0;
                    return list.reduce((s, it) => s + Math.round(Number(it.amount) || 0), 0);
                };
                const hasKey = (key) => Array.isArray(details[key]) && details[key].length > 0;
                const isAutoWithholdMonth = (yIdx, mIdx) => {
                    if (!autoWithholdGlobal) return false;
                    if (closedMap[`Y${yIdx}_M${mIdx}`]) return false;
                    const ov = withholdOverrides[`Y${yIdx}_M${mIdx}`];
                    if (ov === 'auto') return true;
                    if (ov === 'manual') return false;
                    const yr = startYear + (yIdx - 1);
                    return (yr > curCalYear) || (yr === curCalYear && mIdx > curCalMonth);
                };

                let runningCash = initialCash;
                let prevStockMarket = 0, prevStockPledge = 0, prevCreditLoan = 0;

                for (let y = 1; y <= targetY; y++) {
                    const calYrKey = String(startYear + (y - 1));
                    if (annualNetByYear[calYrKey] === undefined) annualNetByYear[calYrKey] = 0;
                    for (let m = 0; m <= 11; m++) {
                        const isBeforeOrAtTarget = (y < targetY) || (m <= targetM);
                        const c = (idx) => getSum(`Y${y}_M${m}_Cat${idx}`);
                        const hasLimit = hasKey(`Y${y}_M${m}_BudgetLimit`);
                        const budgetLimit = hasLimit ? getSum(`Y${y}_M${m}_BudgetLimit`) : 0;

                        const otherDailyExp =
                            Math.abs(c(3)) + Math.abs(c(4)) + Math.abs(c(5)) + Math.abs(c(6)) +
                            Math.abs(c(7)) + Math.abs(c(8)) + Math.abs(c(10));

                        const isAutoWh = isAutoWithholdMonth(y, m);
                        const withholdExp = isAutoWh
                            ? (hasLimit ? Math.max(0, budgetLimit - otherDailyExp) : 0)
                            : Math.abs(c(9));

                        const dailyExpenseSum = otherDailyExp + withholdExp;
                        const totalIncome = c(0) + c(1) + c(2) + c(12) + c(16) + c(17);
                        const investStock = Math.abs(c(14));
                        const investOther = Math.abs(c(15));
                        const varExpense = investStock + investOther;
                        const totalExpense = dailyExpenseSum + Math.abs(c(11)) + Math.abs(c(13)) + varExpense;
                        const adjDiff = c(18);
                        const netFlow = totalIncome - totalExpense + adjDiff;
                        annualNetByYear[calYrKey] += netFlow;

                        if (!isBeforeOrAtTarget) continue;

                        runningCash += netFlow;

                        const mKey = `Y${y}_M${m}_AssetMarket`;
                        const pKey = `Y${y}_M${m}_AssetPledge`;
                        const lKey = `Y${y}_M${m}_AssetLoan`;

                        const stockMarket = hasKey(mKey) ? getSum(mKey) : (autoRollover ? prevStockMarket : 0);
                        if (hasKey(mKey) || !autoRollover) prevStockMarket = stockMarket;

                        const stockPledge = hasKey(pKey) ? Math.abs(getSum(pKey)) : (autoRollover ? prevStockPledge : 0);
                        if (hasKey(pKey) || !autoRollover) prevStockPledge = stockPledge;

                        const creditLoan = hasKey(lKey) ? Math.abs(getSum(lKey)) : (autoRollover ? prevCreditLoan : 0);
                        if (hasKey(lKey) || !autoRollover) prevCreditLoan = creditLoan;

                        if (y === targetY && m === targetM) {
                            let dailyCredit = 0, dailyCash = 0, fixedCredit = 0, fixedCash = 0;

                            [3, 4, 5, 6, 7, 8, 10].forEach(catIdx => {
                                const list = details[`Y${y}_M${m}_Cat${catIdx}`] || [];
                                list.forEach(item => {
                                    const amt = Math.abs(Math.round(Number(item.amount) || 0));
                                    if (amt === 0) return;
                                    const pm = (item.paymentMethod === 'credit' || item.paymentMethod === 'cash')
                                        ? item.paymentMethod
                                        : (catIdx === 6 ? 'credit' : 'cash');
                                    if (pm === 'credit') {
                                        dailyCredit += amt;
                                        if (catIdx === 3 || catIdx === 4 || catIdx === 5) fixedCredit += amt;
                                    } else {
                                        dailyCash += amt;
                                        if (catIdx === 3 || catIdx === 4 || catIdx === 5) fixedCash += amt;
                                    }
                                });
                            });

                            if (!isAutoWh) {
                                const list9 = details[`Y${y}_M${m}_Cat9`] || [];
                                list9.forEach(item => {
                                    const amt = Math.abs(Math.round(Number(item.amount) || 0));
                                    if (amt === 0) return;
                                    const pm = (item.paymentMethod === 'credit' || item.paymentMethod === 'cash') ? item.paymentMethod : 'cash';
                                    if (pm === 'credit') dailyCredit += amt;
                                    else dailyCash += amt;
                                });
                            }

                            sumDailyCredit += dailyCredit;
                            sumDailyCash += dailyCash;
                            sumFixedCredit += fixedCredit;
                            sumFixedCash += fixedCash;
                            if (hasLimit) {
                                anyHasLimit = true;
                                sumBudgetLimit += budgetLimit;
                            }
                            sumDailyExpense += dailyExpenseSum;
                            sumInvestTotal += varExpense;
                            sumInvestStock += investStock;
                            sumInvestOther += investOther;
                            sumTotalIncome += totalIncome;
                            sumTotalExpense += totalExpense;
                            sumAdjDiff += adjDiff;
                            sumNetFlow += netFlow;
                        }
                    }
                }

                sumRunningCash += runningCash;
                sumStockMarket += prevStockMarket;
                sumStockPledge += prevStockPledge;
                sumCreditLoan += prevCreditLoan;
            });

            const estimatedAssets = sumRunningCash + sumStockMarket;
            const totalDebt = sumStockPledge + sumCreditLoan;
            const realNetAsset = estimatedAssets - totalDebt;
            const dispYear = startYear + (targetY - 1);
            const ymLabel = `${dispYear}/${String(targetM + 1).padStart(2, '0')}`;
            const lc = syncedLedgers.length;

            window.__HUB_SYS04_ANNUAL_PNL = annualNetByYear;
            return {
                annualNetByYear,
                netAsset: realNetAsset,
                cash: sumRunningCash,
                totalDebt: totalDebt,
                label: lc > 1 ? `${ymLabel} 基準 · ${lc}本帳本` : `${ymLabel} 基準`,
                source: 'SYS_04',
                ledgerCount: lc,
                ledgerSummary: syncedLedgers.map(l => `${l.icon}${l.name}`).join('＋'),
                curMonth: {
                    ymLabel,
                    dailyCredit: sumDailyCredit,
                    dailyCash: sumDailyCash,
                    fixedCredit: sumFixedCredit,
                    fixedCash: sumFixedCash,
                    hasLimit: anyHasLimit,
                    budgetLimit: sumBudgetLimit,
                    budgetRemaining: anyHasLimit ? (sumBudgetLimit - sumDailyExpense) : 0,
                    dailyExpenseSum: sumDailyExpense,
                    investTotal: sumInvestTotal,
                    investStock: sumInvestStock,
                    investOther: sumInvestOther,
                    totalIncome: sumTotalIncome,
                    totalExpense: sumTotalExpense,
                    adjDiff: sumAdjDiff,
                    netFlow: sumNetFlow
                }
            };
        }
        function computeSys08DividendCoverage(sys08) {
            if (!sys08 || !Array.isArray(sys08.targets) || sys08.targets.length === 0) return null;

            const now = new Date();
            const targetYear = now.getFullYear();
            const currentMonth = now.getMonth() + 1;
            const mIdx = currentMonth - 1;
            const ymLabel = `${targetYear}/${String(currentMonth).padStart(2, '0')}`;

            const useFallback = sys08.dividendCalcMode
                ? (sys08.dividendCalcMode === 'est_fallback')
                : !!sys08.useEstFallback;
            const useMonthlyCov = sys08.coverageCalcBasis
                ? (sys08.coverageCalcBasis === 'monthly_actual')
                : (sys08.rateCalcBasis === 'monthly_cash');
            const includeInvest = sys08.includeInvestmentInExpense !== false;

            const taxRate = (sys08.healthTaxRate ?? 2.11) / 100;
            const threshold = sys08.healthTaxThreshold ?? 20000;
            const remittanceFee = Math.max(0, Number(sys08.remittanceFee ?? 10) || 0);

            let annualEffectiveDividend = 0;
            let currentMonthEffectiveDividend = 0;

            sys08.targets.forEach((t) => {
                const payMonths = (t.payMonths && t.payMonths.length > 0) ? t.payMonths.map(Number) : [1, 4, 7, 10];
                const periodsCount = payMonths.length;
                const years = t.years || [];
                const yIdx = years.findIndex(y => Number(y.year) === targetYear);
                if (yIdx === -1) return;

                const customCap = t.customCapGainRatio !== undefined ? t.customCapGainRatio : t.capGainRatioOverride;
                const capGainRatio = (customCap !== null && customCap !== undefined && customCap !== '')
                    ? (Number(customCap) || 0) / 100
                    : (sys08.capGainRatio ?? 20) / 100;

                const customTax = t.customTaxableRatio !== undefined ? t.customTaxableRatio : t.taxableRatioOverride;
                const taxableRatio = (customTax !== null && customTax !== undefined && customTax !== '')
                    ? (Number(customTax) || 0) / 100
                    : (sys08.dividendTaxableRatio ?? 30) / 100;

                const estimates = years.map(yData => ((yData.incomeSmoothing || 0) + ((yData.capitalGainSmoothing || 0) * capGainRatio)) / periodsCount);
                const yData = years[yIdx];
                const quarters = yData.quarters || [];
                const halfPeriod = Math.floor(quarters.length / 2);

                for (let m = 1; m <= 12; m++) {
                    const periodIdx = payMonths.indexOf(m);
                    if (periodIdx === -1) continue;
                    const q = quarters[periodIdx];
                    if (!q) continue;

                    const actualAmt = Number(q.actualAmount) || 0;
                    let rate = 0;
                    if (q.estPayoutExplicitZero === true && Number(q.estPayoutPerShare) === 0) {
                        rate = 0;
                    } else if (q.estPayoutPerShare !== '' && q.estPayoutPerShare !== null && q.estPayoutPerShare !== undefined && Number(q.estPayoutPerShare) > 0) {
                        rate = Number(q.estPayoutPerShare);
                    } else {
                        const fallback = periodIdx < halfPeriod ? (yIdx > 0 ? (estimates[yIdx - 1] || 0) : 0) : (estimates[yIdx] || 0);
                        rate = fallback > 0 ? fallback : (Number(q.perSharePayout) || 0);
                    }

                    let estNet = 0;
                    const gross = (Number(q.shares) || 0) * rate;
                    if (gross > 0) {
                        const taxableAmt = gross * taxableRatio;
                        const tax = taxableAmt >= threshold ? Math.round(taxableAmt * taxRate) : 0;
                        estNet = Math.max(0, Math.round(gross - tax - remittanceFee));
                    }

                    const effectiveAmt = useFallback ? (actualAmt > 0 ? actualAmt : estNet) : actualAmt;
                    annualEffectiveDividend += effectiveAmt;
                    if (m === currentMonth) {
                        currentMonthEffectiveDividend += effectiveAmt;
                    }
                }
            });

            const monthlyPassiveDividend = useMonthlyCov
                ? currentMonthEffectiveDividend
                : Math.round(annualEffectiveDividend / 12);

            const fmMap = sys08.financeMetricsByYear || {};
            const fm = fmMap[String(targetYear)];
            let monthlyOtherIncome = 0, monthlyTotalExpense = 0;

            if (fm) {
                monthlyOtherIncome =
                    (Number(fm.activeIncome?.[mIdx]) || 0) +
                    (Number(fm.laborAnnuity?.[mIdx]) || 0) +
                    (Number(fm.laborPension?.[mIdx]) || 0) +
                    (Number(fm.otherIncome?.[mIdx]) || 0);

                monthlyTotalExpense =
                    (Number(fm.monthlyExpense?.[mIdx]) || 0) +
                    (Number(fm.pledgeInterest?.[mIdx]) || 0) +
                    (Number(fm.loanPayment?.[mIdx]) || 0) +
                    (includeInvest ? (Number(fm.monthlyInvestment?.[mIdx]) || 0) : 0) +
                    (Number(fm.otherExpense?.[mIdx]) || 0);
            }

            const monthlyTotalIncome = monthlyPassiveDividend + monthlyOtherIncome;
            if (monthlyTotalIncome === 0 && monthlyTotalExpense === 0) return null;
            const coveragePct = monthlyTotalExpense > 0 ? (monthlyTotalIncome / monthlyTotalExpense) * 100 : null;
            return {
                targetYear,
                currentMonth,
                ymLabel,
                useFallback,
                useMonthlyCov,
                includeInvest,
                monthlyPassiveDividend,
                monthlyOtherIncome,
                monthlyTotalIncome,
                monthlyTotalExpense,
                coveragePct
            };
        }

        const HEALTH_KPI_TONE_CLASSES = ['kpi-green', 'kpi-rose', 'kpi-amber', 'kpi-teal', 'kpi-sky', 'kpi-indigo', 'kpi-violet'];
        function setHealthKpiCardTone(cardEl, toneClass) {
            if (!cardEl) return;
            cardEl.classList.remove(...HEALTH_KPI_TONE_CLASSES);
            if (toneClass) cardEl.classList.add(toneClass);
        }

        let _healthReportDataCache = null;
        let _healthReportCacheTs = 0;
        function invalidateHealthReportCache() {
            _healthReportDataCache = null;
            _healthReportCacheTs = 0;
        }

        async function renderHealthQuickReport(preloadedValues = null, forceFresh = false) {
            const isUnlocked = isSessionVerifiedUnlocked();

            if (!isUnlocked) {
                invalidateHealthReportCache();
                document.getElementById('kpiEtfNetWorthVal').innerText = '--';
                document.getElementById('kpiEtfNetWorthSub').innerText = '驗證身分後自動同步';
                document.getElementById('kpiNetWorthVal').innerText = '--';
                document.getElementById('kpiNetWorthSub').innerText = '驗證身分後自動同步';
                const pledgeLockEl = document.getElementById('kpiPledgeVal');
                if (pledgeLockEl) { pledgeLockEl.innerText = '--'; pledgeLockEl.style.color = ''; }
                document.getElementById('kpiPledgeLight').innerText = '已鎖定';
                document.getElementById('kpiPledgeLight').className = 'health-light-pill light-neutral';
                document.getElementById('kpiPledgeSub').innerText = '驗證身分後自動同步';
                const divCovLockEl = document.getElementById('kpiDivCovVal');
                if (divCovLockEl) { divCovLockEl.innerText = '--'; divCovLockEl.style.color = ''; }
                document.getElementById('kpiDivCovPill').innerText = '已鎖定';
                document.getElementById('kpiDivCovPill').className = 'health-light-pill light-neutral';
                document.getElementById('kpiDivCovSub').innerText = '驗證身分後自動同步';
                document.getElementById('kpiPaySplitVal').innerText = '--';
                document.getElementById('kpiPaySplitSub').innerText = '驗證身分後自動同步';
                const remLockEl = document.getElementById('kpiBudgetRemVal');
                if (remLockEl) { remLockEl.innerText = '--'; remLockEl.style.color = ''; }
                document.getElementById('kpiBudgetRemPill').innerText = '已鎖定';
                document.getElementById('kpiBudgetRemPill').className = 'health-light-pill light-neutral';
                document.getElementById('kpiBudgetRemSub').innerText = '驗證身分後自動同步';
                document.getElementById('kpiMonthlyInvestVal').innerText = '--';
                document.getElementById('kpiMonthlyInvestSub').innerText = '驗證身分後自動同步';
                const netLockEl = document.getElementById('kpiMonthlyNetFlowVal');
                if (netLockEl) { netLockEl.innerText = '--'; netLockEl.style.color = ''; }
                document.getElementById('kpiMonthlyNetFlowSub').innerText = '驗證身分後自動同步';
                const taxValEl = document.getElementById('kpiTaxEstVal');
                const taxPillEl = document.getElementById('kpiTaxEstPill');
                const taxSubEl = document.getElementById('kpiTaxEstSub');
                if (taxValEl) { taxValEl.innerText = '--'; taxValEl.style.color = ''; }
                if (taxPillEl) { taxPillEl.innerText = '已鎖定'; taxPillEl.className = 'health-light-pill light-neutral'; }
                if (taxSubEl) taxSubEl.innerText = '驗證身分後自動同步';
                const gValEl = document.getElementById('kpiGoalsVal');
                const gPillEl = document.getElementById('kpiGoalsPill');
                const gSubEl = document.getElementById('kpiGoalsSub');
                if (gValEl) { gValEl.innerText = '--'; gValEl.style.color = ''; }
                if (gPillEl) { gPillEl.innerText = '已鎖定'; gPillEl.className = 'health-light-pill light-neutral'; }
                if (gSubEl) gSubEl.innerText = '驗證身分後自動同步';
                const reValEl = document.getElementById('kpiRealEstateVal');
                const rePillEl = document.getElementById('kpiRealEstatePill');
                const reSubEl = document.getElementById('kpiRealEstateSub');
                if (reValEl) { reValEl.innerText = '--'; reValEl.style.color = ''; }
                if (rePillEl) { rePillEl.innerText = '已鎖定'; rePillEl.className = 'health-light-pill light-neutral'; }
                if (reSubEl) reSubEl.innerText = '驗證身分後自動同步';
                const insValEl = document.getElementById('kpiInsuranceVal');
                const insPillEl = document.getElementById('kpiInsurancePill');
                const insSubEl = document.getElementById('kpiInsuranceSub');
                if (insValEl) { insValEl.innerText = '--'; insValEl.style.color = ''; }
                if (insPillEl) { insPillEl.innerText = '已鎖定'; insPillEl.className = 'health-light-pill light-neutral'; }
                if (insSubEl) insSubEl.innerText = '驗證身分後自動同步';
                return;
            }

            let sys07, sys07Ui, sys04, sys10, sys09, sys08, sys05, sys13, sys14, sys15;
            const nowCacheTs = Date.now();
            if (preloadedValues) {
                sys07 = preloadedValues.sys07;
                sys07Ui = preloadedValues.sys07_ui;
                sys04 = preloadedValues.sys04;
                sys10 = preloadedValues.sys10;
                sys09 = preloadedValues.sys09;
                sys08 = preloadedValues.sys08;
                sys05 = preloadedValues.sys05;
                sys13 = preloadedValues.sys13_goals_tracker;
                sys14 = preloadedValues.sys14_real_estate;
                sys15 = preloadedValues.sys15_insurance;
                _healthReportDataCache = { sys07, sys07Ui, sys04, sys10, sys09, sys08, sys05, sys13, sys14, sys15 };
                _healthReportCacheTs = nowCacheTs;
            } else if (!forceFresh && _healthReportDataCache && (nowCacheTs - _healthReportCacheTs) < 1500) {
                ({ sys07, sys07Ui, sys04, sys10, sys09, sys08, sys05, sys13, sys14, sys15 } = _healthReportDataCache);
            } else {
                [sys07, sys07Ui, sys04, sys10, sys09, sys08, sys05, sys13, sys14, sys15] = await Promise.all([
                    readModuleDataFromStorage('sys07', MODULE_STORAGE_KEYS.sys07),
                    readModuleDataFromStorage('sys07_ui', MODULE_STORAGE_KEYS.sys07_ui),
                    readModuleDataFromStorage('sys04', MODULE_STORAGE_KEYS.sys04),
                    readModuleDataFromStorage('sys10', MODULE_STORAGE_KEYS.sys10),
                    readModuleDataFromStorage('sys09', MODULE_STORAGE_KEYS.sys09),
                    readModuleDataFromStorage('sys08', MODULE_STORAGE_KEYS.sys08),
                    readModuleDataFromStorage('sys05', MODULE_STORAGE_KEYS.sys05),
                    readModuleDataFromStorage('sys13_goals_tracker', MODULE_STORAGE_KEYS.sys13_goals_tracker),
                    readModuleDataFromStorage('sys14_real_estate', MODULE_STORAGE_KEYS.sys14_real_estate),
                    readModuleDataFromStorage('sys15_insurance', MODULE_STORAGE_KEYS.sys15_insurance)
                ]);
                _healthReportDataCache = { sys07, sys07Ui, sys04, sys10, sys09, sys08, sys05, sys13, sys14, sys15 };
                _healthReportCacheTs = nowCacheTs;
            }

            const setWlMidBar = (id, label, valHtml, pct, fillClass, toneClass = '') => {
                const el = document.getElementById(id);
                if (!el) return;
                const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
                const segHtml = clamped > 0 ? `<div class="wl-mid-fill ${fillClass}" style="width:${Math.max(4, clamped).toFixed(1)}%;"></div>` : '';
                el.innerHTML = `<div class="wl-mid-meta mono"><span class="wl-mid-k">${label}</span><span class="wl-mid-v ${toneClass}">${valHtml}</span></div><div class="wl-mid-bar">${segHtml}</div>`;
            };
            const setWlMidSplit = (id, label, valHtml, pctA, classA, classB, toneClass = '') => {
                const el = document.getElementById(id);
                if (!el) return;
                const a = Math.max(0, Math.min(100, Number(pctA) || 0));
                const b = Math.max(0, 100 - a);
                const segA = a > 0 ? `<div class="wl-mid-fill ${classA}" style="width:${Math.max(5, a).toFixed(1)}%;"></div>` : '';
                const segB = b > 0 ? `<div class="wl-mid-fill ${classB}" style="width:${Math.max(5, b).toFixed(1)}%;"></div>` : '';
                el.innerHTML = `<div class="wl-mid-meta mono"><span class="wl-mid-k">${label}</span><span class="wl-mid-v ${toneClass}">${valHtml}</span></div><div class="wl-mid-bar is-split">${segA}${segB}</div>`;
            };

            try {
                const etfNw = computeSys07AllAccountsNetWorth(sys07, sys07Ui);
                const valEl = document.getElementById('kpiEtfNetWorthVal');
                const subEl = document.getElementById('kpiEtfNetWorthSub');
                if (etfNw) {
                    valEl.innerText = fmtShortMoney(etfNw.netWorth);
                    const roiSign = etfNw.totalRoiPct > 0 ? '+' : '';
                    const xirrSign = etfNw.xirrPct > 0 ? '+' : '';
                    subEl.innerText = `含息總報酬 ${roiSign}${etfNw.totalRoiPct.toFixed(2)}% · XIRR ${xirrSign}${etfNw.xirrPct.toFixed(2)}%`;
                    const stockPct = etfNw.netWorth > 0 ? (etfNw.stockVal / etfNw.netWorth) * 100 : 0;
                    setWlMidSplit('kpiEtfNetWorthMid', `持股比 (${etfNw.accountCount}戶)`, `${stockPct.toFixed(0)}%`, stockPct, 'fill-sage', 'fill-amber', 'is-good');
                } else {
                    valEl.innerText = '$0';
                    subEl.innerText = '含息總報酬 -- · XIRR --';
                    setWlMidBar('kpiEtfNetWorthMid', '持股比', '--', 0, 'fill-muted');
                }
            } catch (e) {}

            try {
                window._lastSys08ForFillGap = (typeof sys08 !== 'undefined' ? sys08 : null);
                if (typeof window.computeHubZeroCostMap === 'function') {
                    window.__HUB_ZERO_COST_CACHE = window.computeHubZeroCostMap(sys07, sys08);
                }
                renderHealthEtfDivCalBoard(sys07);
            } catch (e) {}

            let sys04Computed = null;
            try {
                sys04Computed = computeSys04LatestNetWorth(sys04);
                let nw = sys04Computed;
                let cardHref = '4.個人現金流流水帳系統.html';

                if (!nw && Array.isArray(sys10) && sys10.length > 0) {
                    const curYr = new Date().getFullYear();
                    const row = sys10.find(r => Number(r.year) === curYr) || sys10[0];
                    if (row && (row.netAsset || row.totalAsset)) {
                        nw = {
                            netAsset: Number(row.netAsset) || 0,
                            cash: Number(row.cash) || 0,
                            totalDebt: Number(row.totalDebt) || 0,
                            label: `${row.year || '第1'}年 推估`,
                            source: 'SYS_10'
                        };
                        cardHref = '10.年度資產明細整合試算系統.html';
                    }
                }

                const nwCard = document.getElementById('kpiCardNetWorth');
                if (nw) {
                    nwCard.href = cardHref;
                    nwCard.setAttribute('data-win-name', nw.source === 'SYS_10' ? 'WIN_SYS_10' : 'WIN_SYS_04');
                    document.getElementById('kpiNetWorthSrc').innerText = nw.source;
                    document.getElementById('kpiNetWorthVal').innerText = fmtShortMoney(nw.netAsset);
                    document.getElementById('kpiNetWorthSub').innerText = `${nw.label} · 現金 ${fmtShortMoney(nw.cash)}`;
                    const cashPct = nw.netAsset > 0 ? (nw.cash / nw.netAsset) * 100 : 0;
                    setWlMidBar('kpiNetWorthMid', '現金水位', `${cashPct.toFixed(1)}%`, cashPct, 'fill-teal', cashPct >= 10 ? 'is-good' : '');
                } else {
                    nwCard.href = '4.個人現金流流水帳系統.html';
                    nwCard.setAttribute('data-win-name', 'WIN_SYS_04');
                    document.getElementById('kpiNetWorthSrc').innerText = 'SYS_04';
                    document.getElementById('kpiNetWorthVal').innerText = '$0';
                    document.getElementById('kpiNetWorthSub').innerText = '尚無流水帳或資產數據';
                    setWlMidBar('kpiNetWorthMid', '現金水位', '--', 0, 'fill-muted');
                }
            } catch (e) {}

            try {
                const cm = sys04Computed && sys04Computed.curMonth;
                const payValEl = document.getElementById('kpiPaySplitVal');
                const paySubEl = document.getElementById('kpiPaySplitSub');
                const payCardEl = document.getElementById('kpiCardPaySplit');

                const remValEl = document.getElementById('kpiBudgetRemVal');
                const remPillEl = document.getElementById('kpiBudgetRemPill');
                const remSubEl = document.getElementById('kpiBudgetRemSub');
                const remCardEl = document.getElementById('kpiCardBudgetRem');

                const invValEl = document.getElementById('kpiMonthlyInvestVal');
                const invSubEl = document.getElementById('kpiMonthlyInvestSub');
                const invCardEl = document.getElementById('kpiCardMonthlyInvest');

                const netValEl = document.getElementById('kpiMonthlyNetFlowVal');
                const netSubEl = document.getElementById('kpiMonthlyNetFlowSub');
                const netCardEl = document.getElementById('kpiCardMonthlyNetFlow');

                if (cm) {
                    payValEl.innerHTML = `<span style="color:#b45309;">💳${fmtCompactDualMoney(cm.dailyCredit)}</span><span style="color:var(--sage-muted); font-weight:400;">/</span><span style="color:#1e6b43;">💵${fmtCompactDualMoney(cm.dailyCash)}</span>`;
                    paySubEl.innerText = `固支 💳${fmtCompactDualMoney(cm.fixedCredit)}·💵${fmtCompactDualMoney(cm.fixedCash)}`;
                    payCardEl.title = `${cm.ymLabel} 日常/固定消費明細：\n• 信用卡消費：$${cm.dailyCredit.toLocaleString('zh-TW')}（其中固定支出 $${cm.fixedCredit.toLocaleString('zh-TW')}）\n• 現金/轉帳消費：$${cm.dailyCash.toLocaleString('zh-TW')}（其中固定支出 $${cm.fixedCash.toLocaleString('zh-TW')}）`;
                    const payTotal = (cm.dailyCredit || 0) + (cm.dailyCash || 0);
                    if (payTotal > 0) {
                        const creditPct = (cm.dailyCredit / payTotal) * 100;
                        const cashPayPct = 100 - creditPct;
                        setWlMidSplit('kpiPaySplitMid', `信${creditPct.toFixed(0)}%`, `現${cashPayPct.toFixed(0)}%`, creditPct, 'fill-amber', 'fill-sage');
                    } else {
                        setWlMidBar('kpiPaySplitMid', '支付佔比', '--', 0, 'fill-muted');
                    }

                    if (cm.hasLimit) {
                        const rem = cm.budgetRemaining;
                        const remSign = rem >= 0 ? '+$' : '-$';
                        remValEl.innerText = `${remSign}${Math.abs(rem).toLocaleString('zh-TW')}`;
                        remValEl.style.color = rem >= 0 ? '#21613e' : '#b8334a';
                        const usedPct = cm.budgetLimit > 0 ? (cm.dailyExpenseSum / cm.budgetLimit) * 100 : 0;
                        if (rem >= 0) {
                            remPillEl.innerText = '● 預算內';
                            remPillEl.className = 'health-light-pill light-green';
                            setHealthKpiCardTone(remCardEl, 'kpi-green');
                            setWlMidBar('kpiBudgetRemMid', '預算已用', `${usedPct.toFixed(0)}%`, usedPct, usedPct >= 85 ? 'fill-amber' : 'fill-sage', usedPct >= 85 ? 'is-warn' : 'is-good');
                        } else {
                            remPillEl.innerText = '● 已超支';
                            remPillEl.className = 'health-light-pill light-red';
                            setHealthKpiCardTone(remCardEl, 'kpi-rose');
                            setWlMidBar('kpiBudgetRemMid', '預算已用', `${usedPct.toFixed(0)}%`, 100, 'fill-rose', 'is-bad');
                        }
                        remSubEl.innerText = `支出上限 $${cm.budgetLimit.toLocaleString('zh-TW')}`;
                        remCardEl.title = `${cm.ymLabel} 預算執行：\n• 支出上限：$${cm.budgetLimit.toLocaleString('zh-TW')}\n• 已用日常/固定支出：$${cm.dailyExpenseSum.toLocaleString('zh-TW')}\n• 支出餘額：${remSign}${Math.abs(rem).toLocaleString('zh-TW')}`;
                    } else {
                        remValEl.innerText = '$0';
                        remValEl.style.color = '';
                        remPillEl.innerText = '未設上限';
                        remPillEl.className = 'health-light-pill light-neutral';
                        setHealthKpiCardTone(remCardEl, '');
                        remSubEl.innerText = '支出上限 未設定';
                        remCardEl.title = `${cm.ymLabel} 尚未設定「支出上限」`;
                        setWlMidBar('kpiBudgetRemMid', '預算已用', '未設', 0, 'fill-muted');
                    }

                    invValEl.innerText = fmtShortMoney(cm.investTotal);
                    invSubEl.innerText = `股基 ${fmtCompactDualMoney(cm.investStock)}·其他 ${fmtCompactDualMoney(cm.investOther)}`;
                    invCardEl.title = `${cm.ymLabel} 變動支出（投資）：\n• 當月投資合計：$${cm.investTotal.toLocaleString('zh-TW')}\n• 投資股票基金：$${cm.investStock.toLocaleString('zh-TW')}\n• 其他投資：$${cm.investOther.toLocaleString('zh-TW')}`;
                    const invShare = cm.totalExpense > 0 ? (cm.investTotal / cm.totalExpense) * 100 : 0;
                    setWlMidBar('kpiMonthlyInvestMid', '佔當月總支', `${invShare.toFixed(0)}%`, invShare, 'fill-indigo', invShare > 0 ? 'is-good' : '');

                    const nf = cm.netFlow;
                    const nfSign = nf > 0 ? '+' : (nf < 0 ? '-' : '');
                    netValEl.innerText = nf === 0 ? '$0' : `${nfSign}${fmtShortMoney(Math.abs(nf))}`;
                    netValEl.style.color = nf >= 0 ? '#21613e' : '#b8334a';
                    setHealthKpiCardTone(netCardEl, nf >= 0 ? 'kpi-teal' : 'kpi-rose');
                    netSubEl.innerText = `收 ${fmtCompactDualMoney(cm.totalIncome)} - 支 ${fmtCompactDualMoney(cm.totalExpense)}`;
                    const adjNote = cm.adjDiff !== 0 ? `\n• 帳差調整：${cm.adjDiff > 0 ? '+$' : '-$'}${Math.abs(cm.adjDiff).toLocaleString('zh-TW')}` : '';
                    netCardEl.title = `${cm.ymLabel} 收支總覽：\n• 當月總收入：$${cm.totalIncome.toLocaleString('zh-TW')}\n• 當月總支出：$${cm.totalExpense.toLocaleString('zh-TW')}${adjNote}\n• 當月收支淨額：${nf >= 0 ? '+$' : '-$'}${Math.abs(nf).toLocaleString('zh-TW')}`;
                    const flowSum = (cm.totalIncome || 0) + (cm.totalExpense || 0);
                    if (flowSum > 0) {
                        const incRatio = (cm.totalIncome / flowSum) * 100;
                        if (nf >= 0 && cm.totalIncome > 0) {
                            const saveRate = (nf / cm.totalIncome) * 100;
                            setWlMidSplit('kpiMonthlyNetFlowMid', '當月結餘率', `+${saveRate.toFixed(0)}%`, incRatio, 'fill-sage', 'fill-rose', 'is-good');
                        } else {
                            setWlMidSplit('kpiMonthlyNetFlowMid', '收入佔比', `${incRatio.toFixed(0)}%`, incRatio, 'fill-sage', 'fill-rose', 'is-bad');
                        }
                    } else {
                        setWlMidBar('kpiMonthlyNetFlowMid', '收支比', '--', 0, 'fill-muted');
                    }
                } else {
                    payValEl.innerText = '$0 / $0';
                    paySubEl.innerText = '固支 $0 · $0';
                    remValEl.innerText = '$0';
                    remValEl.style.color = '';
                    remPillEl.innerText = '尚無數據';
                    remPillEl.className = 'health-light-pill light-neutral';
                    remSubEl.innerText = '支出上限 $0';
                    invValEl.innerText = '$0';
                    invSubEl.innerText = '股基 $0 · 其他 $0';
                    netValEl.innerText = '$0';
                    netValEl.style.color = '';
                    netSubEl.innerText = '收 $0 - 支 $0';
                    setWlMidBar('kpiPaySplitMid', '支付佔比', '--', 0, 'fill-muted');
                    setWlMidBar('kpiBudgetRemMid', '預算已用', '--', 0, 'fill-muted');
                    setWlMidBar('kpiMonthlyInvestMid', '佔當月總支', '--', 0, 'fill-muted');
                    setWlMidBar('kpiMonthlyNetFlowMid', '收支比', '--', 0, 'fill-muted');
                }
            } catch (e) {}

            try {
                const dayBasis = (sys09 && Number(sys09.interestDayBasis) === 365) ? 365 : 360;
                const isManualMode = Boolean(sys09 && sys09.globalInterestMode === 'manual');
                const thresholds = {
                    danger: (sys09 && sys09.riskThresholds && Number(sys09.riskThresholds.danger)) || 135,
                    warning: (sys09 && sys09.riskThresholds && Number(sys09.riskThresholds.warning)) || 166,
                    safe: (sys09 && sys09.riskThresholds && Number(sys09.riskThresholds.safe)) || 200
                };
                const schedRule = {
                    dayMode: (sys09 && sys09.scheduleRule && sys09.scheduleRule.dayMode === 'exclusive') ? 'exclusive' : 'inclusive',
                    weekendRule: (sys09 && sys09.scheduleRule && ['prev_biz', 'next_biz', 'calendar'].includes(sys09.scheduleRule.weekendRule))
                        ? sys09.scheduleRule.weekendRule : 'prev_biz'
                };
                const calcNextPledgeDate = (baseDateStr) => {
                    if (!baseDateStr || !String(baseDateStr).trim()) return '';
                    const baseDt = new Date(String(baseDateStr).trim() + 'T00:00:00');
                    if (isNaN(baseDt.getTime())) return '';
                    const addDays = schedRule.dayMode === 'exclusive' ? 180 : 179;
                    const nextDt = new Date(baseDt.getTime() + addDays * 24 * 60 * 60 * 1000);
                    const dow = nextDt.getDay();
                    if (schedRule.weekendRule === 'prev_biz') {
                        if (dow === 6) nextDt.setDate(nextDt.getDate() - 1);
                        else if (dow === 0) nextDt.setDate(nextDt.getDate() - 2);
                    } else if (schedRule.weekendRule === 'next_biz') {
                        if (dow === 6) nextDt.setDate(nextDt.getDate() + 2);
                        else if (dow === 0) nextDt.setDate(nextDt.getDate() + 1);
                    }
                    return `${nextDt.getFullYear()}-${String(nextDt.getMonth() + 1).padStart(2, '0')}-${String(nextDt.getDate()).padStart(2, '0')}`;
                };

                const todayDt = new Date();
                todayDt.setHours(0, 0, 0, 0);

                let sumNetBorrow = 0, sumMarketVal = 0, sumRepayRecords = 0;
                let sumHistoryInterest = 0, sumAutoAccrued = 0, sumTotalDaily = 0;
                let hiddenSettledCount = 0;
                const activeContracts = [];

                if (sys09 && Array.isArray(sys09.pledges)) {
                    sys09.pledges.forEach(p => {
                        const netBorrow = (parseFloat(p.borrow) || 0) - (parseFloat(p.repay) || 0);
                        let cMarketVal = 0;
                        let cInitMarketVal = 0;
                        const cValidItems = [];
                        (p.items || []).forEach(it => {
                            const sh = parseFloat(it.shares) || 0;
                            const curP = parseFloat(it.currentPrice) || 0;
                            const initP = parseFloat(it.initPrice ?? it.buyPrice ?? it.basePrice ?? 0) || 0;
                            cMarketVal += curP * sh * 1000;
                            if (initP > 0 && sh > 0) cInitMarketVal += initP * sh * 1000;
                            if (sh > 0 && curP > 0) {
                                const rawNm = String((it && (it.code || it.symbol || it.name)) || '').trim();
                                const mCd = (typeof HubAutoQuoteEngine !== 'undefined' && HubAutoQuoteEngine.extractStockCode)
                                    ? (HubAutoQuoteEngine.extractStockCode(rawNm) || rawNm)
                                    : rawNm;
                                cValidItems.push({ label: mCd || '標的', sh, curP, initP });
                            }
                        });
                        let cRepay = 0;
                        (p.repayRecords || []).forEach(r => {
                            cRepay += (parseFloat(r.amount) || 0);
                        });
                        (p.schedule || []).forEach(sc => {
                            sumHistoryInterest += (parseFloat(sc.actualInterest) || 0);
                        });

                        sumNetBorrow += netBorrow;
                        sumMarketVal += cMarketVal;
                        sumRepayRecords += cRepay;

                        const actualDebt = Math.max(0, netBorrow - cRepay);
                        if (actualDebt <= 0) {
                            if (cMarketVal > 0 || (parseFloat(p.borrow) || 0) > 0) hiddenSettledCount++;
                            return;
                        }

                        const ratePct = parseFloat(p.rate) || 0;
                        const rate = ratePct / 100;
                        let startDateStr = '';
                        let nextDateStr = '';
                        let nextRowIdx = 0;
                        if (Array.isArray(p.schedule) && p.schedule.length > 0) {
                            let lastFilledIdx = -1;
                            for (let i = p.schedule.length - 1; i >= 0; i--) {
                                const ad = p.schedule[i] && p.schedule[i].actualDate ? String(p.schedule[i].actualDate).trim() : '';
                                if (ad) { lastFilledIdx = i; break; }
                            }
                            if (lastFilledIdx >= 0) {
                                startDateStr = String(p.schedule[lastFilledIdx].actualDate).trim();
                                nextDateStr = calcNextPledgeDate(startDateStr);
                                nextRowIdx = lastFilledIdx + 1;
                            } else if (p.schedule[0] && p.schedule[0].estDate) {
                                startDateStr = String(p.schedule[0].estDate).trim();
                                nextDateStr = startDateStr;
                                nextRowIdx = 0;
                            }
                        }

                        // 18 個月三期輪迴排程（與 SYS_09 / sys09-sys04-sync.js 100% 一致）
                        const sr = Math.max(1, parseInt(p.startRound, 10) || 1);
                        const sp = [1, 2, 3].includes(Number(p.startPhase)) ? Number(p.startPhase) : 1;
                        const cycOffset = (sr - 1) * 3 + (sp - 1) + Math.max(0, nextRowIdx);
                        const cycRound = Math.floor(cycOffset / 3) + 1;
                        const cycPhase = (cycOffset % 3) + 1;
                        const cycIsRenewal = (cycPhase === 3);
                        const cycleLabel = `${cycRound}-${cycPhase}期 ${cycIsRenewal ? '換約' : '展延'}`;

                        let elapsedDays = 0;
                        if (startDateStr) {
                            const sd = new Date(startDateStr + 'T00:00:00');
                            if (!isNaN(sd.getTime())) {
                                sd.setHours(0, 0, 0, 0);
                                elapsedDays = Math.max(0, Math.round((todayDt - sd) / (1000 * 60 * 60 * 24)));
                            }
                        }

                        let remainDays = null;
                        if (nextDateStr) {
                            const nd = new Date(nextDateStr + 'T00:00:00');
                            if (!isNaN(nd.getTime())) {
                                nd.setHours(0, 0, 0, 0);
                                remainDays = Math.round((nd - todayDt) / (1000 * 60 * 60 * 24));
                            }
                        }

                        const daily = actualDebt * rate / dayBasis;
                        const accrued = Math.round(daily * elapsedDays);
                        const estAnnual360 = Math.round(daily * 360);
                        const cRatio = actualDebt > 0 ? (cMarketVal / actualDebt) * 100 : 0;

                        sumTotalDaily += daily;
                        sumAutoAccrued += accrued;

                        const cItemCodes = [];
                        (p.items || []).forEach(it => {
                            const rawN = String((it && (it.code || it.symbol || it.name)) || '');
                            const mCode = (typeof HubAutoQuoteEngine !== 'undefined' && HubAutoQuoteEngine.extractStockCode)
                                ? HubAutoQuoteEngine.extractStockCode(rawN)
                                : ((rawN.match(/\b(\d{4,6}[A-Za-z]?)\b/) || [])[1] || '');
                            if (mCode && !cItemCodes.includes(mCode)) cItemCodes.push(mCode);
                        });
                        if (cItemCodes.length === 0 && p.title) {
                            const tMatches = String(p.title).match(/\b\d{4,6}[A-Za-z]?\b/g) || [];
                            tMatches.forEach(mc => { if (!cItemCodes.includes(mc)) cItemCodes.push(mc); });
                        }
                        const cBaseChgPct = (cInitMarketVal > 0 && cMarketVal > 0)
                            ? ((cMarketVal - cInitMarketVal) / cInitMarketVal) * 100 : null;
                        const cBaseGain = (cInitMarketVal > 0 && cMarketVal > 0)
                            ? (cMarketVal - cInitMarketVal) : 0;
                        const cDangerCollat = actualDebt * (thresholds.danger / 100);
                        const cBufferPct = (cMarketVal > 0 && actualDebt > 0)
                            ? ((cMarketVal - cDangerCollat) / cMarketVal) * 100 : null;
                        let singleInitPrice = 0, singleCurPrice = 0, singleDangerPrice = 0;
                        if (cValidItems.length === 1) {
                            singleInitPrice = cValidItems[0].initP;
                            singleCurPrice = cValidItems[0].curP;
                            if (cValidItems[0].sh > 0 && actualDebt > 0) {
                                singleDangerPrice = cDangerCollat / (cValidItems[0].sh * 1000);
                            }
                        }
                        activeContracts.push({
                            title: p.title || '未命名質押',
                            codes: cItemCodes,
                            cMarketVal,
                            cInitMarketVal,
                            cBaseChgPct,
                            cBaseGain,
                            cBufferPct,
                            itemsDetail: cValidItems,
                            singleInitPrice,
                            singleCurPrice,
                            singleDangerPrice,
                            ratePct,
                            actualDebt,
                            cRatio,
                            elapsedDays,
                            daily,
                            accrued,
                            estAnnual360,
                            nextDateStr,
                            remainDays,
                            cycleLabel,
                            cycIsRenewal
                        });
                    });
                }

                const realtimeDebt = Math.max(0, sumNetBorrow - sumRepayRecords);
                const activeAccruedTotal = isManualMode ? (parseFloat(sys09.globalCustomInterest) || 0) : sumAutoAccrued;

                const valEl = document.getElementById('kpiPledgeVal');
                const pillEl = document.getElementById('kpiPledgeLight');
                const subEl = document.getElementById('kpiPledgeSub');
                const cardEl = document.getElementById('kpiCardPledge');
                const basisPillEl = document.getElementById('kpiPledgeBasisPill');
                const settledPillEl = document.getElementById('kpiPledgeSettledPill');
                const mktEl = document.getElementById('kpiPledgeMktVal');
                const debtEl = document.getElementById('kpiPledgeDebtVal');
                const accruedEl = document.getElementById('kpiPledgeAccruedVal');
                const dailyEl = document.getElementById('kpiPledgeDailyVal');
                const histEl = document.getElementById('kpiPledgeHistIntVal');
                const stripEl = document.getElementById('kpiPledgeContractsStrip');

                if (basisPillEl) {
                    basisPillEl.innerText = `${dayBasis}天制 · ${isManualMode ? '手動模式' : '自動預估'}`;
                }
                if (settledPillEl) {
                    if (hiddenSettledCount > 0) {
                        settledPillEl.style.display = 'inline-flex';
                        settledPillEl.innerText = `已隱藏 ${hiddenSettledCount} 筆已結清`;
                    } else {
                        settledPillEl.style.display = 'none';
                    }
                }

                if (realtimeDebt > 0) {
                    const ratio = (sumMarketVal / realtimeDebt) * 100;
                    const ratioWithInt = (realtimeDebt + activeAccruedTotal) > 0
                        ? (sumMarketVal / (realtimeDebt + activeAccruedTotal)) * 100 : 0;
                    const dangerCollat = realtimeDebt * (thresholds.danger / 100);
                    const dropBufferPct = sumMarketVal > 0 ? ((sumMarketVal - dangerCollat) / sumMarketVal) * 100 : 0;
                    const bufferText = dropBufferPct <= 0
                        ? `已破紅線 (${dropBufferPct.toFixed(1)}%)`
                        : `緩衝 -${dropBufferPct.toFixed(1)}%`;

                    valEl.innerText = `${ratio.toFixed(2)}%`;
                    subEl.innerText = `含息實質 ${ratioWithInt.toFixed(2)}% · ${bufferText}`;

                    if (ratio >= thresholds.safe) {
                        valEl.style.color = '#21613e';
                        pillEl.innerText = '● 充裕安全';
                        pillEl.className = 'health-light-pill light-green';
                        setHealthKpiCardTone(cardEl, 'kpi-green');
                    } else if (ratio >= thresholds.warning) {
                        valEl.style.color = '#9c5017';
                        pillEl.innerText = '▲ 穩健留意';
                        pillEl.className = 'health-light-pill light-yellow';
                        setHealthKpiCardTone(cardEl, 'kpi-amber');
                    } else {
                        valEl.style.color = '#a33535';
                        pillEl.innerText = '● 警戒防禦';
                        pillEl.className = 'health-light-pill light-red';
                        setHealthKpiCardTone(cardEl, 'kpi-rose');
                    }

                    if (mktEl) mktEl.innerText = fmtShortMoney(sumMarketVal);
                    if (debtEl) debtEl.innerText = fmtShortMoney(realtimeDebt);
                    if (accruedEl) accruedEl.innerText = `$${Math.round(activeAccruedTotal).toLocaleString('zh-TW')}`;
                    if (dailyEl) dailyEl.innerText = `約 $${Math.round(sumTotalDaily).toLocaleString('zh-TW')} / 天`;
                    if (histEl) histEl.innerText = `$${Math.round(sumHistoryInterest).toLocaleString('zh-TW')}`;
                    const annualIntPillEl = document.getElementById('kpiPledgeAnnualIntPill');
                    if (annualIntPillEl) {
                        if (sumTotalDaily > 0) {
                            const annInt360 = Math.round(sumTotalDaily * 360);
                            annualIntPillEl.style.display = 'inline-flex';
                            annualIntPillEl.innerText = `質押年息(360天) 約 $${annInt360.toLocaleString('zh-TW')}`;
                            annualIntPillEl.title = `與 SYS_09 看板 G 連動：依目前 ${dayBasis}天制日息 × 360 天（兩期換約）估算`;
                        } else {
                            annualIntPillEl.style.display = 'none';
                        }
                    }
                    window.__HUB_PLEDGE_SNAPSHOT = {
                        realtimeDebt,
                        sumMarketVal,
                        sumTotalDaily,
                        activeAccruedTotal,
                        thresholds,
                        activeContracts: activeContracts.slice(),
                        pledges: Array.isArray(sys09.pledges) ? sys09.pledges : []
                    };

                    if (stripEl) {
                        if (activeContracts.length > 0) {
                            const escP = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                            stripEl.innerHTML = activeContracts.map(c => {
                                const ratioColor = c.cRatio >= thresholds.safe ? '#21613e' : (c.cRatio >= thresholds.warning ? '#9c5017' : '#b91c1c');
                                const fullDateText = c.nextDateStr ? c.nextDateStr.replace(/-/g, '/') : '未設定';
                                let cdClass = 'is-muted';
                                let cdText = '未設換約日';
                                let cdTitle = '';
                                if (c.remainDays !== null) {
                                    if (c.remainDays < 0) {
                                        cdClass = 'is-rose';
                                        cdText = `🔴 逾期 ${Math.abs(c.remainDays)} 天`;
                                        cdTitle = '已超過預估換約／繳息日，請儘速確認券商繳息或補填實際換約日';
                                    } else if (c.remainDays === 0) {
                                        cdClass = 'is-rose';
                                        cdText = '🔴 今日繳息';
                                        cdTitle = '今日為預估換約／繳息日，請確認帳戶餘額與續約作業';
                                    } else if (c.remainDays <= 15) {
                                        cdClass = 'is-notify';
                                        cdText = `🔔 券商通知期 · 剩 ${c.remainDays} 天`;
                                        cdTitle = `距繳息日僅剩 ${c.remainDays} 天，券商通常於到期前 10～15 天以簡訊／LINE／電話通知繳息或續約`;
                                    } else if (c.remainDays <= 30) {
                                        cdClass = 'is-amber';
                                        cdText = `⚠ 剩 ${c.remainDays} 天`;
                                        cdTitle = `距繳息日剩 ${c.remainDays} 天，可提前預留利息資金`;
                                    } else {
                                        cdClass = 'is-green';
                                        cdText = `剩 ${c.remainDays} 天`;
                                    }
                                }
                                const cyclePillHtml = c.cycleLabel
                                    ? `<span class="pledge-cycle-pill ${c.cycIsRenewal ? 'is-renewal' : 'is-extend'} mono" title="${c.cycIsRenewal ? '滿 18 個月換約期，請提前留意券商續簽作業' : '18 個月三期輪迴展延期'}">${escP(c.cycleLabel)}</span>`
                                    : '';
                                return `
                                    <div class="pledge-c-card">
                                        <div>
                                            <div class="pledge-c-head">
                                                <span class="pledge-c-title" title="${escP(c.title)}">${escP(c.title)}</span>
                                                <span class="pledge-c-rate mono">${c.ratePct.toFixed(2)}%</span>
                                            </div>
                                            <div class="pledge-hub-k" style="margin-top:6px;">當期預估累息</div>
                                            <div class="pledge-c-hero-int mono pledge-hub-money">$${c.accrued.toLocaleString('zh-TW')}</div>
                                            <div class="pledge-hub-subline mono">已計息 <strong>${c.elapsedDays} 天</strong> · 日息 <span class="pledge-hub-money">$${Math.round(c.daily).toLocaleString('zh-TW')}</span></div>
                                        </div>
                                        <div class="pledge-hub-kv-list">
                                            <div class="pledge-hub-kv"><span>單筆維持率</span><span class="mono" style="color:${ratioColor};">${c.cRatio.toFixed(1)}%</span></div>
                                            <div class="pledge-hub-kv"><span>實質淨借款</span><span class="mono pledge-hub-money">${fmtShortMoney(c.actualDebt)}</span></div>
                                            <div class="pledge-hub-kv"><span>預估年息(360天)</span><span class="mono pledge-hub-money" style="color:#b91c1c;">$${(c.estAnnual360 || 0).toLocaleString('zh-TW')}</span></div>
                                            <div class="pledge-hub-kv"><span>下次換約日</span><span class="mono">${fullDateText}</span></div>
                                            <div class="pledge-hub-kv"><span>繳息倒數</span><span class="pledge-hub-kv-cd-group"><span class="pledge-hub-pill ${cdClass} mono" style="padding:1px 7px;font-size:10.5px;" title="${escP(cdTitle)}">${cdText}</span>${cyclePillHtml}</span></div>
                                        </div>
                                        <div class="pledge-fill-mini-wrap" data-pledge-risk-pills="1">${(() => {
                                            const pills = [];
                                            const itemsArr = Array.isArray(c.itemsDetail) ? c.itemsDetail : [];
                                            const isMulti = itemsArr.length >= 2;
                                            if (c.cBaseChgPct !== null) {
                                                const bCls = c.cBaseChgPct >= 0 ? 'is-filled' : 'is-neg';
                                                const bSign = c.cBaseChgPct >= 0 ? '+' : '';
                                                const gainSign = c.cBaseGain >= 0 ? '+' : '-';
                                                if (!isMulti && c.singleInitPrice > 0) {
                                                    const tipBase = `買入/質押基準價 $${c.singleInitPrice.toFixed(2)} → 現價 $${c.singleCurPrice.toFixed(2)} · 帳面 ${gainSign}${fmtShortMoney(Math.abs(c.cBaseGain))}`;
                                                    pills.push(`<span class="pledge-fill-mini-pill mono ${bCls}" style="cursor:default;" title="${escP(tipBase)}">基準 $${c.singleInitPrice.toFixed(2)} (${bSign}${c.cBaseChgPct.toFixed(1)}%)</span>`);
                                                } else if (isMulti) {
                                                    const tipBase = `整筆 ${itemsArr.length} 檔市值加權漲跌：初始 ${fmtShortMoney(c.cInitMarketVal)} → 現值 ${fmtShortMoney(c.cMarketVal)}（點擊展開逐檔基準價）`;
                                                    pills.push(`<span class="pledge-fill-mini-pill mono ${bCls}" onclick="var b=this.closest('.pledge-c-card').querySelector('.pledge-multi-detail-box');if(b)b.classList.toggle('open');" title="${escP(tipBase)}">${itemsArr.length}檔基準 ${bSign}${c.cBaseChgPct.toFixed(1)}% ▾</span>`);
                                                } else {
                                                    const tipBase = `初始市值 ${fmtShortMoney(c.cInitMarketVal)} → 現值 ${fmtShortMoney(c.cMarketVal)} · 帳面 ${gainSign}${fmtShortMoney(Math.abs(c.cBaseGain))}`;
                                                    pills.push(`<span class="pledge-fill-mini-pill mono ${bCls}" style="cursor:default;" title="${escP(tipBase)}">基準價 ${bSign}${c.cBaseChgPct.toFixed(1)}%</span>`);
                                                }
                                            }
                                            if (c.cBufferPct !== null) {
                                                const bufCls = c.cBufferPct <= 0 ? 'is-neg' : (c.cBufferPct < 15 ? 'is-neg' : (c.cBufferPct < 28 ? 'is-filling' : 'is-info'));
                                                const bufTxt = c.cBufferPct <= 0 ? `破追繳 ${c.cBufferPct.toFixed(1)}%` : `距追繳 -${c.cBufferPct.toFixed(1)}%`;
                                                const tipBuf = c.singleDangerPrice > 0
                                                    ? `依 ${thresholds.danger}% 追繳線換算：單筆約跌至 $${c.singleDangerPrice.toFixed(2)} 觸發追繳`
                                                    : `依 ${thresholds.danger}% 追繳線換算之單筆擔保品下跌緩衝空間`;
                                                pills.push(`<span class="pledge-fill-mini-pill mono ${bufCls}" style="cursor:default;" title="${escP(tipBuf)}">${bufTxt}</span>`);
                                            }
                                            return pills.join('');
                                        })()}</div>
                                        ${(Array.isArray(c.itemsDetail) && c.itemsDetail.length >= 2) ? `<div class="pledge-multi-detail-box">${c.itemsDetail.map(it => {
                                            const pct = it.initP > 0 ? ((it.curP - it.initP) / it.initP) * 100 : null;
                                            const pCls = pct === null ? '' : (pct >= 0 ? 'color:#15803d;font-weight:800;' : 'color:#be123c;font-weight:800;');
                                            const pTxt = pct === null ? '--' : `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
                                            const baseTxt = it.initP > 0 ? `$${it.initP.toFixed(2)}` : '未設';
                                            return `<div class="pledge-multi-detail-row mono"><span style="font-weight:700;color:var(--sage-dark);">${escP(it.label)} (${it.sh}張)</span><span>基準 ${baseTxt} → $${it.curP.toFixed(2)} <span style="${pCls}">(${pTxt})</span></span></div>`;
                                        }).join('')}</div>` : ''}
                                    </div>
                                `;
                            }).join('');
                            if (window.EtfFillGapMonitor && typeof window.EtfFillGapMonitor.renderPledgeMiniPills === 'function') {
                                window.EtfFillGapMonitor.renderPledgeMiniPills();
                            }
                        } else {
                            stripEl.innerHTML = '<div class="pledge-c-empty">目前無計息中之質押合約</div>';
                        }
                    }
                } else if (sumMarketVal > 0 || hiddenSettledCount > 0) {
                    valEl.innerText = '無負債';
                    valEl.style.color = '#21613e';
                    pillEl.innerText = '● 已結清';
                    pillEl.className = 'health-light-pill light-green';
                    setHealthKpiCardTone(cardEl, 'kpi-green');
                    subEl.innerText = `擔保品市值 ${fmtShortMoney(sumMarketVal)}`;
                    if (mktEl) mktEl.innerText = fmtShortMoney(sumMarketVal);
                    if (debtEl) debtEl.innerText = '$0';
                    if (accruedEl) accruedEl.innerText = '$0';
                    if (dailyEl) dailyEl.innerText = '$0 / 天';
                    if (histEl) histEl.innerText = `$${Math.round(sumHistoryInterest).toLocaleString('zh-TW')}`;
                    if (stripEl) stripEl.innerHTML = '<div class="pledge-c-empty">所有質押合約皆已結清（淨借款 $0，已自動隱藏）</div>';
                } else {
                    valEl.innerText = '--';
                    valEl.style.color = '';
                    pillEl.innerText = '未啟用';
                    pillEl.className = 'health-light-pill light-neutral';
                    setHealthKpiCardTone(cardEl, '');
                    subEl.innerText = '尚無質押合約數據';
                    if (mktEl) mktEl.innerText = '--';
                    if (debtEl) debtEl.innerText = '--';
                    if (accruedEl) accruedEl.innerText = '--';
                    if (dailyEl) dailyEl.innerText = '--';
                    if (histEl) histEl.innerText = '--';
                    if (stripEl) stripEl.innerHTML = '<div class="pledge-c-empty">尚無質押合約數據，請前往 SYS_09 建立</div>';
                }
            } catch (e) {}

            try {
                const cov = computeSys08DividendCoverage(sys08);
                const valEl = document.getElementById('kpiDivCovVal');
                const pillEl = document.getElementById('kpiDivCovPill');
                const subEl = document.getElementById('kpiDivCovSub');
                const cardEl = document.getElementById('kpiCardDivCov');

                if (cov && cov.coveragePct !== null) {
                    valEl.innerText = `${cov.coveragePct.toFixed(1)}%`;
                    const covShortYm = String(cov.ymLabel || '').replace(/^\d{4}[/-]0?(\d+)$/, '$1月'); subEl.innerText = `${covShortYm || cov.ymLabel} · 得 ${fmtShortMoney(cov.monthlyTotalIncome)} / 支 ${fmtShortMoney(cov.monthlyTotalExpense)}`;
                    if (cardEl) {
                        const modeText = cov.useFallback ? '實際+預估補位' : '純實際';
                        const covBasisText = cov.useMonthlyCov ? '當月現金流' : '月均平滑';
                        const invText = cov.includeInvest ? '計入投資' : '不含投資';
                        cardEl.title = `${cov.ymLabel} 支出覆蓋率（同步 SYS_08 口徑：${modeText} · ${covBasisText} · ${invText}）：\n• 被動配息：$${Math.round(cov.monthlyPassiveDividend).toLocaleString('zh-TW')}\n• 其他/主動/退休收入：$${Math.round(cov.monthlyOtherIncome).toLocaleString('zh-TW')}\n• 當月總得：$${Math.round(cov.monthlyTotalIncome).toLocaleString('zh-TW')}\n• 當月總支出：$${Math.round(cov.monthlyTotalExpense).toLocaleString('zh-TW')}`;
                    }
                    const covDiff = Math.round((cov.monthlyTotalIncome || 0) - (cov.monthlyTotalExpense || 0));
                    if (cov.coveragePct >= 100) {
                        valEl.style.color = '#21613e';
                        pillEl.innerText = '● 達標覆蓋';
                        pillEl.className = 'health-light-pill light-green';
                        setWlMidBar('kpiDivCovMid', '目標 100%', `<span class="wl-money-mask">+${fmtShortMoney(Math.abs(covDiff))}</span>`, 100, 'fill-sage', 'is-good');
                    } else if (cov.coveragePct >= 60) {
                        valEl.style.color = '#9c5017';
                        pillEl.innerText = '▲ 穩步推進';
                        pillEl.className = 'health-light-pill light-yellow';
                        setWlMidBar('kpiDivCovMid', '距達標差', `<span class="wl-money-mask">${fmtShortMoney(Math.abs(covDiff))}</span>`, cov.coveragePct, 'fill-amber', 'is-warn');
                    } else {
                        valEl.style.color = '';
                        pillEl.innerText = '● 持續累積';
                        pillEl.className = 'health-light-pill light-neutral';
                        setWlMidBar('kpiDivCovMid', '距達標差', `<span class="wl-money-mask">${fmtShortMoney(Math.abs(covDiff))}</span>`, cov.coveragePct, 'fill-muted');
                    }
                } else if (cov && cov.monthlyTotalIncome > 0) {
                    valEl.innerText = fmtShortMoney(cov.monthlyTotalIncome);
                    valEl.style.color = '';
                    pillEl.innerText = '未填支出';
                    pillEl.className = 'health-light-pill light-neutral';
                    subEl.innerText = `${cov.ymLabel} 實質總得（請於 SYS_08 填寫當月支出）`;
                    if (cardEl) cardEl.title = `${cov.ymLabel} 已有實質收入 $${Math.round(cov.monthlyTotalIncome).toLocaleString('zh-TW')}，尚未填寫該月支出`;
                    setWlMidBar('kpiDivCovMid', '目標進度', '待補支出', 0, 'fill-muted');
                } else {
                    const now = new Date();
                    const curYm = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}`;
                    valEl.innerText = '--';
                    valEl.style.color = '';
                    pillEl.innerText = '待試算';
                    pillEl.className = 'health-light-pill light-neutral';
                    subEl.innerText = `${curYm} 尚無收支數據`;
                    if (cardEl) cardEl.title = `${curYm} 於 SYS_08 尚未建立當月收支或配息數據`;
                    setWlMidBar('kpiDivCovMid', '目標進度', '--', 0, 'fill-muted');
                }
            } catch (e) {}

            // 9. SYS_05 當年度綜所稅預估退/補稅
            try {
                const valEl = document.getElementById('kpiTaxEstVal');
                const pillEl = document.getElementById('kpiTaxEstPill');
                const subEl = document.getElementById('kpiTaxEstSub');
                const srcEl = document.getElementById('kpiTaxEstSrc');
                const cardEl = document.getElementById('kpiCardTaxEst');
                const taxInfo = computeSys05TaxQuickSummary(sys05);
                if (taxInfo && valEl && pillEl && subEl) {
                    if (srcEl) srcEl.innerText = `${taxInfo.year} · SYS_05`;
                    const absAmt = Math.abs(taxInfo.netDue);
                    const effVal = Number.isFinite(taxInfo.effectiveTaxRate) ? taxInfo.effectiveTaxRate : 0;
                    const effTxt = `${effVal.toFixed(1)}%`;
                    const subLine = `稅率 ${taxInfo.bracketRate}% · 股利抵 ${fmtShortMoney(taxInfo.divCredit)}`;
                    if (taxInfo.netDue < 0) {
                        valEl.innerText = `+${fmtShortMoney(absAmt)}`;
                        valEl.style.color = '#21613e';
                        pillEl.innerText = '預估退稅';
                        pillEl.className = 'health-light-pill light-green';
                        subEl.innerText = subLine;
                        setWlMidBar('kpiTaxEstMid', `有效 ${effTxt}`, '全覆蓋', 100, 'fill-sage', 'is-good');
                    } else if (taxInfo.netDue > 0) {
                        valEl.innerText = `-${fmtShortMoney(absAmt)}`;
                        valEl.style.color = '#b8334a';
                        pillEl.innerText = '預估補稅';
                        pillEl.className = 'health-light-pill light-red';
                        subEl.innerText = subLine;
                        const creditCov = taxInfo.estTax > 0 ? (taxInfo.credits / taxInfo.estTax) * 100 : 0;
                        setWlMidBar('kpiTaxEstMid', `有效 ${effTxt}`, `已抵 ${creditCov.toFixed(0)}%`, creditCov, 'fill-rose', 'is-bad');
                    } else {
                        valEl.innerText = '$0';
                        valEl.style.color = '';
                        pillEl.innerText = '免補退';
                        pillEl.className = 'health-light-pill light-neutral';
                        subEl.innerText = subLine;
                        setWlMidBar('kpiTaxEstMid', '有效稅率', '0.0%', 100, 'fill-sage', 'is-good');
                    }
                    if (cardEl) cardEl.title = `${taxInfo.year} 年度綜所稅速算概估（對齊 SYS_05 欄位）：\n• 申報所得總額：$${Math.round(taxInfo.grossIncome).toLocaleString('zh-TW')}\n• 適用級距稅率：${taxInfo.bracketRate}%（有效稅率 ${effTxt}）\n• 概估應納稅額：$${Math.round(taxInfo.estTax).toLocaleString('zh-TW')}\n• 薪資預扣稅額：$${Math.round(taxInfo.withheld).toLocaleString('zh-TW')}\n• 股利 8.5% 扣抵：$${Math.round(taxInfo.divCredit).toLocaleString('zh-TW')}`;
                } else if (valEl && pillEl && subEl) {
                    if (srcEl) srcEl.innerText = 'SYS_05';
                    valEl.innerText = '--';
                    valEl.style.color = '';
                    pillEl.innerText = '待試算';
                    pillEl.className = 'health-light-pill light-neutral';
                    subEl.innerText = '尚未建立綜所稅試算數據';
                    setWlMidBar('kpiTaxEstMid', '有效稅率', '--', 0, 'fill-muted');
                }
            } catch (e) {}

            // 10. SYS_13 當年度核心目標達成率
            try {
                const valEl = document.getElementById('kpiGoalsVal');
                const pillEl = document.getElementById('kpiGoalsPill');
                const subEl = document.getElementById('kpiGoalsSub');
                const cardEl = document.getElementById('kpiCardGoals');
                const goalInfo = computeSys13GoalsQuickSummary(sys13);
                if (goalInfo && valEl && pillEl && subEl) {
                    const rate = goalInfo.highCount > 0 ? goalInfo.highRate : goalInfo.avgRate;
                    valEl.innerText = `${rate}%`;
                    subEl.innerText = `${goalInfo.year}年 優佳 ${goalInfo.excellentCount}/${goalInfo.total} 項${goalInfo.highCount > 0 ? ` · 核心 ${goalInfo.highCount} 項` : ''}`;
                    if (rate >= 80) {
                        valEl.style.color = '#21613e';
                        pillEl.innerText = '● 進度領先';
                        pillEl.className = 'health-light-pill light-green';
                    } else if (rate >= 50) {
                        valEl.style.color = '#9c5017';
                        pillEl.innerText = '▲ 穩健推進';
                        pillEl.className = 'health-light-pill light-yellow';
                    } else {
                        valEl.style.color = '';
                        pillEl.innerText = '● 加速衝刺';
                        pillEl.className = 'health-light-pill light-neutral';
                    }
                    if (cardEl) cardEl.title = `${goalInfo.year} 年度目標總覽（SYS_13）：\n• 總目標數：${goalInfo.total} 項（優/佳 ${goalInfo.excellentCount} 項）\n• 核心（高優先）平均進度：${goalInfo.highRate}%\n• 全年度平均進度：${goalInfo.avgRate}%`;
                } else if (valEl && pillEl && subEl) {
                    valEl.innerText = '--';
                    valEl.style.color = '';
                    pillEl.innerText = '尚未規劃';
                    pillEl.className = 'health-light-pill light-neutral';
                    subEl.innerText = '尚無年度目標紀錄';
                }
            } catch (e) {}

            // 11. SYS_14 房貸／信貸與其他借貸總餘額（雙資料源當期攤還推算）
            try {
                const valEl = document.getElementById('kpiRealEstateVal');
                const pillEl = document.getElementById('kpiRealEstatePill');
                const subEl = document.getElementById('kpiRealEstateSub');
                const props = (sys14 && Array.isArray(sys14.properties)) ? sys14.properties : [];
                const rawLoans = (sys14 && Array.isArray(sys14.personalLoans)) ? sys14.personalLoans : [];
                const loanAgg = computeHubSys14PersonalLoansSummary(rawLoans);

                let totVal = 0, totMortgageBal = 0, totMortgagePay = 0;
                props.forEach(p => {
                    const P = Math.max(0, Number(p.loanAmount) || 0);
                    const yrs = Math.max(1, parseInt(p.loanYears, 10) || 30);
                    const gYrs = Math.max(0, Math.min(yrs - 1, parseInt(p.graceYears, 10) || 0));
                    const r = Math.max(0, Number(p.annualRate) || 0) / 100 / 12;
                    const N = yrs * 12, G = gYrs * 12, M = Math.max(1, N - G);
                    const curY = new Date().getFullYear();
                    const buyY = parseInt(p.buyYear, 10) || curY;
                    const elapsed = p.usage === 'presale' ? 0 : Math.min(N, Math.max(0, curY - buyY) * 12);
                    let bal = P, curPay = 0;
                    if (P > 0 && p.usage !== 'presale') {
                        const postPay = p.repayType === 'equal_principal'
                            ? (P / M) + (P * r)
                            : (r > 0 ? (P * r * Math.pow(1 + r, M)) / (Math.pow(1 + r, M) - 1) : (P / M));
                        if (elapsed < G) {
                            bal = P;
                            curPay = P * r;
                        } else if (elapsed >= N) {
                            bal = 0;
                            curPay = 0;
                        } else {
                            const k = elapsed - G;
                            if (p.repayType === 'equal_principal') {
                                bal = Math.max(0, P * (1 - k / M));
                                curPay = (P / M) + (bal * r);
                            } else {
                                bal = r > 0 ? Math.max(0, P * (Math.pow(1 + r, M) - Math.pow(1 + r, k)) / (Math.pow(1 + r, M) - 1)) : Math.max(0, P * (1 - k / M));
                                curPay = postPay;
                            }
                        }
                    }
                    totVal += Math.max(0, Number(p.estValue || p.currentValue || p.buyPrice) || 0);
                    totMortgageBal += bal;
                    totMortgagePay += curPay;
                });

                const hasMortgage = props.length > 0;
                const hasLoans = loanAgg.activeCount > 0;
                if (valEl && pillEl && subEl && (hasMortgage || hasLoans)) {
                    const grandBal = Math.round(totMortgageBal) + Math.round(loanAgg.totalRemainingBal);
                    const grandPay = Math.round(totMortgagePay) + Math.round(loanAgg.totalMonthlyPay);
                    const ltv = totVal > 0 ? (totMortgageBal / totVal) * 100 : 0;

                    valEl.innerText = `$${grandBal.toLocaleString()}`;
                    pillEl.innerText = `月付 $${grandPay.toLocaleString()}`;
                    if (hasMortgage) {
                        pillEl.className = 'health-light-pill ' + (ltv <= 60 ? 'light-green' : ltv <= 75 ? 'light-yellow' : 'light-red');
                    } else {
                        pillEl.className = 'health-light-pill light-yellow';
                    }

                    const parts = [];
                    if (hasMortgage && Math.round(totMortgageBal) > 0) {
                        parts.push(`房貸 $${Math.round(totMortgageBal).toLocaleString()}`);
                    } else if (hasMortgage && !hasLoans) {
                        parts.push(`房貸 $0 (${props.length} 筆)`);
                    }
                    if (hasLoans) {
                        parts.push(`信貸/其他 $${Math.round(loanAgg.totalRemainingBal).toLocaleString()} (${loanAgg.activeCount} 筆)`);
                    }
                    subEl.innerText = parts.join('・');
                } else if (valEl && pillEl && subEl) {
                    valEl.innerText = '--';
                    pillEl.innerText = '尚無資料';
                    pillEl.className = 'health-light-pill light-neutral';
                    subEl.innerText = '尚無房貸／信貸資料';
                }
            } catch (e) {}

            // 12. SYS_15 年度總保費（繳費中保單）
            try {
                const valEl = document.getElementById('kpiInsuranceVal');
                const pillEl = document.getElementById('kpiInsurancePill');
                const subEl = document.getElementById('kpiInsuranceSub');
                const policies = (sys15 && Array.isArray(sys15.policies)) ? sys15.policies : [];
                if (valEl && pillEl && subEl && policies.length > 0) {
                    const paying = policies.filter(p => p.status === 'paying');
                    const annualTotal = paying.reduce((s, p) => s + (Number(p.annualPremium) || 0), 0);
                    const monthlyAvg = Math.round(annualTotal / 12);
                    const income = Number(sys15.annualIncome) || 0;
                    const ratio = income > 0 ? (annualTotal / income) * 100 : null;
                    valEl.innerText = `$${Math.round(annualTotal).toLocaleString()}`;
                    if (ratio !== null) {
                        pillEl.innerText = `佔年收 ${ratio.toFixed(1)}%`;
                        pillEl.className = 'health-light-pill ' + (ratio <= 10 ? 'light-green' : ratio <= 15 ? 'light-yellow' : 'light-red');
                    } else {
                        pillEl.innerText = `${paying.length} 張繳費中`;
                        pillEl.className = 'health-light-pill light-neutral';
                    }
                    subEl.innerText = `繳費中 ${paying.length} 張 · 月均 $${monthlyAvg.toLocaleString()}`;
                } else if (valEl && pillEl && subEl) {
                    valEl.innerText = '--';
                    pillEl.innerText = '尚無保單';
                    pillEl.className = 'health-light-pill light-neutral';
                    subEl.innerText = '尚無保險保單紀錄';
                }
            } catch (e) {}

            try {
                const resolvedPreloaded = Object.assign({}, preloadedValues || {}, {
                    sys04, sys05, sys07, sys08, sys09, sys10, sys13, sys14, sys15,
                    ETF_PORTFOLIO_MULTI_ACCOUNT_DATA_V2: sys07,
                    ETF_DISTRIBUTION_CALCULATOR_DATA_V8: sys08
                });
                renderHubPlanAEnhancements(resolvedPreloaded);
            } catch (e) {
                console.warn('[HubPlanA] render error:', e);
            }

            applyHealthKpiVisibility();
        }

        // ===== SYS_14 個人信貸與其他借貸當期餘額／月付推算（與 sys14-loans.js 口徑 100% 一致） =====
        function computeHubSys14PersonalLoansSummary(personalLoans) {
            if (!Array.isArray(personalLoans) || personalLoans.length === 0) {
                return { activeCount: 0, totalRemainingBal: 0, totalMonthlyPay: 0 };
            }
            const now = new Date();
            const refYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            const isDateStr = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.trim());
            const addMonthsPayDay = (startIso, offset, payDay) => {
                const base = isDateStr(startIso) ? startIso.trim() : `${refYm}-01`;
                const [y0, m0, d0] = base.split('-').map(n => parseInt(n, 10));
                const totM = y0 * 12 + (m0 - 1) + offset;
                const y = Math.floor(totM / 12);
                const m = (totM % 12) + 1;
                const dd = Math.min(28, Math.max(1, parseInt(payDay, 10) || d0 || 15));
                return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
            };
            const calcPmt = (bal, r, rem) => {
                if (rem <= 0 || bal <= 0) return 0;
                if (r <= 0) return bal / rem;
                const f = Math.pow(1 + r, rem);
                return (bal * r * f) / (f - 1);
            };

            let activeCount = 0;
            let totalRemainingBal = 0;
            let totalMonthlyPay = 0;

            personalLoans.forEach(raw => {
                if (!raw || typeof raw !== 'object' || raw.status === 'settled') return;
                activeCount++;
                const P = Math.max(0, Math.round(Number(raw.principal) || 0));
                if (P <= 0) return;
                const N = Math.max(1, Math.min(480, parseInt(raw.termMonths, 10) || 60));
                const payDay = Math.min(28, Math.max(1, parseInt(raw.payDay, 10) || 15));
                const rateMode = raw.rateMode === 'two_tier' ? 'two_tier' : 'fixed';
                const t1m = Math.max(1, Math.min(N, parseInt(raw.tier1Months, 10) || 12));
                const rFix = Math.max(0, Number(raw.rateFixed) || 0);
                const rT1 = Math.max(0, Number(raw.rateTier1) || 0);
                const rT2 = Math.max(0, Number(raw.rateTier2) || 0);
                const method = ['equal_payment', 'equal_principal', 'interest_only'].includes(raw.repayMethod) ? raw.repayMethod : 'equal_payment';
                const getRate = (k) => (rateMode === 'two_tier' ? (k <= t1m ? rT1 : rT2) : rFix);

                const periodDates = [];
                for (let k = 1; k <= N; k++) periodDates.push(addMonthsPayDay(raw.startDate, k, payDay));

                const prepByPeriod = new Map();
                const preps = (Array.isArray(raw.prepayments) ? raw.prepayments : [])
                    .filter(pr => pr && Number(pr.amount) > 0 && isDateStr(pr.date))
                    .slice()
                    .sort((a, b) => a.date.localeCompare(b.date));
                preps.forEach(pr => {
                    let assigned = N;
                    for (let k = 1; k <= N; k++) {
                        if (pr.date <= periodDates[k - 1]) { assigned = k; break; }
                    }
                    if (!prepByPeriod.has(assigned)) prepByPeriod.set(assigned, []);
                    prepByPeriod.get(assigned).push(pr);
                });

                let bal = P;
                let fixedPmt = 0;
                let fixedPrinSlice = P / N;
                let prevRate = null;
                let lockedReduceTermPmt = null;
                let curBal = P;
                let curPay = 0;
                let foundCurrentOrFuture = false;

                for (let k = 1; k <= N; k++) {
                    if (bal <= 0) break;
                    const rem = N - k + 1;
                    const annRate = getRate(k);
                    const r = annRate / 100 / 12;
                    if (k === 1 || annRate !== prevRate) {
                        if (method === 'equal_payment') {
                            const freshPmt = calcPmt(bal, r, rem);
                            fixedPmt = lockedReduceTermPmt !== null ? Math.max(freshPmt, lockedReduceTermPmt) : freshPmt;
                        } else if (method === 'equal_principal' && k === 1) {
                            fixedPrinSlice = P / N;
                        }
                    }
                    const startBal = bal;
                    const interest = Math.round(startBal * r);
                    let prinPaid = 0;
                    if (method === 'equal_payment') {
                        prinPaid = (rem === 1) ? startBal : Math.min(startBal, Math.max(0, Math.round(fixedPmt) - interest));
                    } else if (method === 'equal_principal') {
                        prinPaid = (rem === 1) ? startBal : Math.min(startBal, Math.max(1, Math.round(fixedPrinSlice)));
                    } else {
                        prinPaid = (rem === 1) ? startBal : 0;
                    }
                    const monthlyPay = prinPaid + interest;
                    bal = Math.max(0, startBal - prinPaid);

                    const pList = prepByPeriod.get(k) || [];
                    let prepSum = 0;
                    let lastMode = null;
                    pList.forEach(pr => {
                        if (bal <= 0) return;
                        const app = Math.min(bal, Math.round(Number(pr.amount) || 0));
                        if (app > 0) {
                            bal = Math.max(0, bal - app);
                            prepSum += app;
                            lastMode = pr.mode;
                        }
                    });
                    if (prepSum > 0 && bal > 0) {
                        const nextRem = N - k;
                        const nextR = (k < N ? getRate(k + 1) : annRate) / 100 / 12;
                        if (lastMode === 'reduce_payment') {
                            lockedReduceTermPmt = null;
                            if (method === 'equal_payment' && nextRem > 0) fixedPmt = calcPmt(bal, nextR, nextRem);
                            else if (method === 'equal_principal' && nextRem > 0) fixedPrinSlice = bal / nextRem;
                        } else if (lastMode === 'reduce_term' && method === 'equal_payment') {
                            lockedReduceTermPmt = fixedPmt;
                        }
                    }

                    const ym = periodDates[k - 1].slice(0, 7);
                    if (ym < refYm) {
                        curBal = bal;
                    } else if (!foundCurrentOrFuture) {
                        foundCurrentOrFuture = true;
                        curPay = monthlyPay;
                    }
                    prevRate = annRate;
                    if (bal <= 0) break;
                }
                if (!foundCurrentOrFuture) {
                    curBal = bal;
                    curPay = 0;
                }
                totalRemainingBal += curBal;
                totalMonthlyPay += curPay;
            });

            return { activeCount, totalRemainingBal, totalMonthlyPay };
        }

        // ===== 全域財務即時看板 · 精簡強化引擎 =====
        let hubShowEmptyOptItems = false;

        function toggleHubEmptyOptItems() {
            hubShowEmptyOptItems = !hubShowEmptyOptItems;
            applyHubEmptyOptFolding();
        }

        function applyHubEmptyOptFolding() {
            const reCard = document.getElementById('kpiCardRealEstate');
            const insCard = document.getElementById('kpiCardInsurance');
            const badge = document.getElementById('kpiWealthOptHiddenBadge');
            const reEmpty = reCard && reCard.dataset.hubEmpty === '1';
            const insEmpty = insCard && insCard.dataset.hubEmpty === '1';
            const emptyNames = [];
            if (reEmpty) emptyNames.push('房貸／信貸');
            if (insEmpty) emptyNames.push('保費');

            if (reCard) reCard.classList.toggle('is-empty-folded', reEmpty && !hubShowEmptyOptItems);
            if (insCard) insCard.classList.toggle('is-empty-folded', insEmpty && !hubShowEmptyOptItems);

            if (badge) {
                if (emptyNames.length > 0) {
                    badge.style.display = 'inline-flex';
                    badge.textContent = hubShowEmptyOptItems
                        ? `收合空模組 (${emptyNames.join(' / ')}) ▴`
                        : `＋ ${emptyNames.join(' / ')}尚無資料（已收納）`;
                } else {
                    badge.style.display = 'none';
                }
            }
        }

        function renderHubPlanAEnhancements(preloadedValues) {
            const sys04 = preloadedValues.sys04 || null;
            const sys14 = preloadedValues.sys14 || null;
            const sys15 = preloadedValues.sys15 || null;

            // 1. 實際淨資產 6M 迷你趨勢折線
            renderHubNetWorthSparkline(sys04);

            // 2. 空模組（房貸／信貸 / 保費）自動收納 — 房貸或進行中個人借貸任一邊有資料即自動展開
            const reCard = document.getElementById('kpiCardRealEstate');
            const insCard = document.getElementById('kpiCardInsurance');
            const hasMortgage = !!(sys14 && Array.isArray(sys14.properties) && sys14.properties.length > 0);
            const hasPersonalLoans = !!(sys14 && Array.isArray(sys14.personalLoans) && sys14.personalLoans.some(l => l && l.status !== 'settled'));
            const hasRe = hasMortgage || hasPersonalLoans;
            const hasIns = !!(sys15 && Array.isArray(sys15.policies) && sys15.policies.some(p => p && p.status !== 'paid_up' && p.status !== 'expired' && Number(p.annualPremium) > 0));
            if (reCard) reCard.dataset.hubEmpty = hasRe ? '0' : '1';
            if (insCard) insCard.dataset.hubEmpty = hasIns ? '0' : '1';
            applyHubEmptyOptFolding();

            // 3. 股票質押安全線對照（緊湊不溢出）
            renderHubPledgeSafetyLines();

            // 3.5 整體投組零成本回本率（僅計配息標的，連動 SYS_08 口徑）＋ SYS_04 年度總損益
            const pv = preloadedValues || {};
            window.__HUB_LAST_PRELOADED_VALUES = pv;
            if (typeof renderHubZeroCostKpi === 'function') {
                renderHubZeroCostKpi(pv);
            }
            if (typeof renderHubAnnualPnlKpi === 'function') {
                renderHubAnnualPnlKpi(pv);
            }

            // 4. 同步刷新封面跑馬燈（零額外讀取）
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.refresh === 'function') {
                window.HeroTickerEngine.refresh(pv);
            }
            if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.refresh === 'function') {
                window.HeroMarketTickerEngine.refresh(pv);
            }
        }


        window.computeHubZeroCostMap = function(sys07, sys08) {
            const normCode = (raw) => {
                const s = String(raw || '').trim().toUpperCase();
                const m = s.match(/^\d{4,6}[A-Z]{0,2}|^[A-Z]{1,6}/);
                return m ? m[0] : s;
            };
            let divMode = 'recent1y', costMode = 'personal', taxMode = 'gross';
            try {
                divMode = localStorage.getItem('sys08_zc_div_mode') || 'recent1y';
                costMode = localStorage.getItem('sys08_zc_cost_mode') || 'personal';
                taxMode = localStorage.getItem('sys08_zc_tax_mode') || 'gross';
            } catch (e) {}
            const divModeLabel = divMode === 'latest' ? '最新期' : (divMode === 'all_avg' ? '全歷史' : '近1年');

            // 1. Read frequency hints & fallback dividendHistory from SYS_08
            const s8FreqMap = {};
            const s8HistMap = {};
            const nhiRate = (parseFloat(sys08 && sys08.nhiRate) || 2.11) / 100;
            const nhiThresh = parseFloat(sys08 && sys08.nhiThreshold) || 20000;
            const c54Ratio = (parseFloat(sys08 && sys08.dividendTaxableRatio) || 20) / 100;
            const wireFee = parseFloat(sys08 && sys08.wireFee) || 10;

            if (sys08 && Array.isArray(sys08.targets)) {
                sys08.targets.forEach(t => {
                    if (!t) return;
                    const c = normCode(t.code);
                    if (!c) return;
                    const f = String(t.frequency || '').toLowerCase();
                    const nPerYear = f === 'monthly' ? 12 : (f === 'quarterly' ? 4 : (f === 'semiannual' ? 2 : (f === 'annual' ? 1 : ((Array.isArray(t.exMonths) && t.exMonths.length) || 4))));
                    s8FreqMap[c] = nPerYear;
                    const entries = [];
                    const hist = (t.dividendHistory && typeof t.dividendHistory === 'object') ? t.dividendHistory : {};
                    Object.keys(hist).map(Number).filter(y => isFinite(y)).sort((a, b) => a - b).forEach(yr => {
                        const yObj = hist[yr];
                        if (!yObj || typeof yObj !== 'object') return;
                        Object.keys(yObj).map(Number).filter(m => m >= 1 && m <= 12).sort((a, b) => a - b).forEach(mo => {
                            const rec = yObj[mo];
                            const d = parseFloat(rec && (rec.payout ?? rec.div ?? rec.amount));
                            if (isFinite(d) && d > 0) entries.push(d);
                        });
                    });
                    if (entries.length > 0) s8HistMap[c] = entries;
                });
            }

            // 2. Read ALL currently held positions (shares > 0) & actual dividend records from SYS_07 (Single Source of Truth)
            const heldMap = {};
            if (sys07 && sys07.accounts && typeof sys07.accounts === 'object') {
                Object.values(sys07.accounts).forEach(acc => {
                    if (!acc || !acc.symbols || typeof acc.symbols !== 'object') return;
                    Object.entries(acc.symbols).forEach(([symKey, symObj]) => {
                        if (!symObj || typeof symObj !== 'object') return;
                        const c = normCode(symKey);
                        if (!c) return;
                        let sh = 0, cost = 0;
                        const trades = [...(symObj.trades || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
                        trades.forEach(t => {
                            const s = parseFloat(t.shares) || 0;
                            const pr = parseFloat(t.price) || 0;
                            const fee = parseFloat(t.fee) || 0;
                            if (t.type === 'BUY' && s > 0) { sh += s; cost += s * pr + fee; }
                            else if (t.type === 'SELL' && s > 0 && sh > 0) {
                                const avg = cost / sh;
                                const sold = Math.min(sh, s);
                                sh = Math.max(0, sh - sold);
                                cost = Math.max(0, cost - avg * sold);
                            }
                        });
                        // Only include currently held ETFs (sh > 0); sold-out ETFs are excluded!
                        if (sh <= 0) return;

                        let divTotalNet = 0, divTotalGross = 0;
                        const divRecords = [];
                        (symObj.dividends || []).forEach(d => {
                            const amt = parseFloat(d.amountPerShare) || 0;
                            const dSh = parseFloat(d.shares) || 0;
                            const gross = amt * dSh;
                            const fees = (parseFloat(d.wireFee) || 0) + (parseFloat(d.nhidFee) || 0);
                            const net = Math.max(0, gross - fees);
                            divTotalGross += gross;
                            divTotalNet += net;
                            if (amt > 0) {
                                const netPerShare = dSh > 0 ? (net / dSh) : amt;
                                divRecords.push({
                                    date: String(d.exDate || d.payDate || ''),
                                    grossPerShare: amt,
                                    netPerShare
                                });
                            }
                        });

                        if (!heldMap[c]) heldMap[c] = { shares: 0, grossCost: 0, divTotal: 0, divTotalGross: 0, divRecords: [] };
                        heldMap[c].shares += sh;
                        heldMap[c].grossCost += Math.max(0, cost);
                        heldMap[c].divTotal += divTotalNet;
                        heldMap[c].divTotalGross += divTotalGross;
                        heldMap[c].divRecords.push(...divRecords);
                    });
                });
            }

            const inferFreqFromDivRecords = (recs, code) => {
                if (s8FreqMap[code]) return s8FreqMap[code];
                if (!recs || recs.length < 2) {
                    // Single record: check known annual ETFs like 0052/0050 -> default 1 if only 1 record in >8 months, else 4
                    if (code === '0052') return 1;
                    return 4;
                }
                const dates = recs.map(r => new Date(r.date).getTime()).filter(t => isFinite(t)).sort((a, b) => a - b);
                if (dates.length < 2) return 4;
                const spanDays = (dates[dates.length - 1] - dates[0]) / 86400000;
                if (spanDays <= 0) return 4;
                const avgGap = spanDays / (dates.length - 1);
                if (avgGap <= 45) return 12;
                if (avgGap <= 75) return 6;
                if (avgGap <= 135) return 4;
                if (avgGap <= 240) return 2;
                return 1;
            };

            const byCode = {};
            const includedCodes = [];
            const excludedCodes = [];
            let totalGrossCost = 0, totalDivReceived = 0, totalDivGross = 0, totalRemaining = 0, totalEstAnnualDiv = 0;

            Object.entries(heldMap).forEach(([c, h]) => {
                if (!(h.shares > 0) || !(h.grossCost > 0)) return;
                const avgCost = h.grossCost / h.shares;
                const recPerShare = costMode === 'from_zero' ? 0 : (h.divTotal / h.shares);
                const remPerShare = Math.max(0, avgCost - recPerShare);
                const paybackPct = (recPerShare / avgCost) * 100;
                const isZeroCost = remPerShare <= 0.0001;

                // Deduplicate SYS_07 dividend records by exDate (in case multi-account holds same ETF) and sort chronologically
                const byDate = {};
                h.divRecords.forEach(r => {
                    const k = r.date || String(Math.random());
                    if (!byDate[k]) byDate[k] = r;
                });
                const s7Recs = Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
                const nPerYear = inferFreqFromDivRecords(s7Recs, c);

                // Priority: SYS_07 actual dividend history -> fallback to SYS_08 dividendHistory
                let estPeriodDiv = 0;
                let dataSource = 'SYS_07';
                if (s7Recs.length > 0) {
                    const vals = s7Recs.map(r => taxMode === 'net' ? r.netPerShare : r.grossPerShare).filter(v => v > 0);
                    if (vals.length > 0) {
                        if (divMode === 'latest') estPeriodDiv = vals[vals.length - 1];
                        else if (divMode === 'all_avg') estPeriodDiv = vals.reduce((a, b) => a + b, 0) / vals.length;
                        else {
                            const slice = vals.slice(-nPerYear);
                            estPeriodDiv = slice.reduce((a, b) => a + b, 0) / slice.length;
                        }
                    }
                } else if (s8HistMap[c] && s8HistMap[c].length > 0) {
                    dataSource = 'SYS_08';
                    const vals = s8HistMap[c];
                    if (divMode === 'latest') estPeriodDiv = vals[vals.length - 1];
                    else if (divMode === 'all_avg') estPeriodDiv = vals.reduce((a, b) => a + b, 0) / vals.length;
                    else {
                        const slice = vals.slice(-nPerYear);
                        estPeriodDiv = slice.reduce((a, b) => a + b, 0) / slice.length;
                    }
                    if (taxMode === 'net' && estPeriodDiv > 0) {
                        const grossP = estPeriodDiv * h.shares;
                        const nhi = (grossP * c54Ratio >= nhiThresh) ? Math.round(grossP * c54Ratio * nhiRate) : 0;
                        estPeriodDiv = Math.max(0, grossP - nhi - wireFee) / h.shares;
                    }
                }

                const estAnnualDiv = estPeriodDiv * nPerYear;
                const yocPct = (avgCost > 0 && estAnnualDiv > 0) ? (estAnnualDiv / avgCost) * 100 : 0;
                const yearsToZero = isZeroCost ? 0 : (estAnnualDiv > 0 ? remPerShare / estAnnualDiv : null);
                const periodsToZero = isZeroCost ? 0 : (estPeriodDiv > 0 ? Math.ceil(remPerShare / estPeriodDiv) : null);

                // 僅計入「既有配息標的」（SYS_07 有實領股息紀錄 OR SYS_08 有年配息 > 0）
                const isDividendEtf = (h.divTotal > 0) || (estAnnualDiv > 0);
                byCode[c] = {
                    shares: h.shares,
                    avgCost,
                    recPerShare,
                    remPerShare,
                    paybackPct,
                    isZeroCost,
                    estPeriodDiv,
                    estAnnualDiv,
                    nPerYear,
                    yocPct,
                    yearsToZero,
                    periodsToZero,
                    divModeLabel,
                    taxMode,
                    costMode,
                    dataSource,
                    isDividendEtf
                };

                if (isDividendEtf) {
                    includedCodes.push(c);
                    totalGrossCost += h.grossCost;
                    totalDivReceived += (costMode === 'from_zero' ? 0 : h.divTotal);
                    totalDivGross += (costMode === 'from_zero' ? 0 : h.divTotalGross);
                    totalRemaining += Math.max(0, h.grossCost - (costMode === 'from_zero' ? 0 : h.divTotal));
                    if (estAnnualDiv > 0) totalEstAnnualDiv += estAnnualDiv * h.shares;
                } else {
                    excludedCodes.push(c);
                }
            });

            const weightedPaybackPct = totalGrossCost > 0 ? (totalDivReceived / totalGrossCost) * 100 : 0;
            const weightedYearsToZero = totalRemaining <= 0.01 ? 0 : (totalEstAnnualDiv > 0 ? totalRemaining / totalEstAnnualDiv : null);
            return {
                byCode,
                includedCodes,
                excludedCodes,
                divModeLabel,
                taxMode,
                costMode,
                totalGrossCost,
                totalDivReceived,
                totalDivGross,
                totalRemaining,
                totalEstAnnualDiv,
                weightedPaybackPct,
                weightedYearsToZero
            };
        };

        function renderHubZeroCostKpi(preloadedValues) {
            const valEl = document.getElementById('kpiZeroCostVal');
            const subEl = document.getElementById('kpiZeroCostSub');
            const pillEl = document.getElementById('kpiZeroCostPill');
            const midEl = document.getElementById('kpiZeroCostMid');
            const rowEl = document.getElementById('kpiCardZeroCost');
            if (!valEl) return;
            const pv = preloadedValues || window.__HUB_LAST_PRELOADED_VALUES || {};
            const parseMaybe = (v) => {
                if (!v) return null;
                if (typeof v === 'string') { try { return JSON.parse(v); } catch (e) { return null; } }
                return v;
            };
            const sys07 = parseMaybe(pv.sys07 || pv.ETF_PORTFOLIO_MULTI_ACCOUNT_DATA_V2);
            const sys08 = parseMaybe(pv.sys08 || pv.ETF_DISTRIBUTION_CALCULATOR_DATA_V8);
            const res = window.computeHubZeroCostMap(sys07, sys08);
            window.__HUB_ZERO_COST_CACHE = res;

            if (!res || !(res.totalGrossCost > 0)) {
                valEl.textContent = '--';
                if (subEl) subEl.textContent = '尚無既有配息持股紀錄';
                if (pillEl) { pillEl.textContent = '無資料'; pillEl.className = 'health-light-pill light-neutral'; }
                if (midEl) midEl.innerHTML = '';
                return;
            }

            const pct = res.weightedPaybackPct;
            const isDone = pct >= 100;
            valEl.textContent = `${pct.toFixed(1)}%`;
            valEl.style.color = isDone ? '#b45309' : '#1f4d36';
            const divWan = (res.totalDivReceived / 10000).toFixed(1);
            const grossDivWan = (res.totalDivGross / 10000).toFixed(1);
            const costWan = (res.totalGrossCost / 10000).toFixed(1);
            const incCnt = (res.includedCodes || []).length;
            const excCnt = (res.excludedCodes || []).length;

            if (subEl) subEl.textContent = `實領 $${divWan}萬 / 成本 $${costWan}萬`;
            if (rowEl) {
                const detailLines = (res.includedCodes || []).map(c => {
                    const it = res.byCode[c];
                    return `• ${c}：回本 ${it.paybackPct.toFixed(1)}%（剩 $${it.remPerShare.toFixed(2)}）`;
                }).join('\n');
                const excTip = excCnt > 0 ? `\n已排除不配息 ${excCnt} 檔：${res.excludedCodes.join(', ')}` : '';
                rowEl.title = `僅計 SYS_07 既有配息持股 ${incCnt} 檔（未扣費配息 $${grossDivWan}萬，扣費實領 $${divWan}萬 ÷ 原始買入成本 $${costWan}萬）：\n${detailLines}${excTip}`;
            }
            if (pillEl) {
                pillEl.textContent = isDone ? '已歸零' : `配息${incCnt}檔`;
                pillEl.className = 'health-light-pill ' + (isDone ? 'light-good' : (pct >= 30 ? 'light-good' : 'light-neutral'));
            }
            if (midEl) {
                const etaLbl = isDone ? '已歸零' : (res.weightedYearsToZero !== null ? `約${res.weightedYearsToZero.toFixed(1)}年歸零` : `${pct.toFixed(1)}%`);
                if (typeof setWlMidBar === 'function') {
                    setWlMidBar('kpiZeroCostMid', '歸零', etaLbl, Math.min(100, pct), isDone ? 'fill-amber' : 'fill-sage', isDone ? 'is-good' : '');
                } else {
                    const barW = Math.min(100, Math.max(2, pct));
                    midEl.innerHTML = `<div style="font-size:10px;color:#5e7568;margin-bottom:2px;" class="mono">${etaLbl}</div><div class="hub-zc-mini-bar"><div class="hub-zc-mini-fill ${isDone ? 'is-done' : ''}" style="width:${barW.toFixed(1)}%;"></div></div>`;
                }
            }
        }

        function renderHubAnnualPnlKpi(preloadedValues) {
            const valEl = document.getElementById('kpiAnnualPnlVal');
            const subEl = document.getElementById('kpiAnnualPnlSub');
            const pillEl = document.getElementById('kpiAnnualPnlPill');
            const yrTagEl = document.getElementById('kpiAnnualPnlYrTag');
            const midEl = document.getElementById('kpiAnnualPnlMid');
            if (!valEl) return;
            const pv = preloadedValues || window.__HUB_LAST_PRELOADED_VALUES || {};
            const parseMaybe = (v) => {
                if (!v) return null;
                if (typeof v === 'string') { try { return JSON.parse(v); } catch (e) { return null; } }
                return v;
            };
            const sys04 = parseMaybe(pv.sys04 || pv.CASHFLOW_APP_DATA_V5 || pv.CASHFLOW_APP_DATA_V4);
            const curYr = new Date().getFullYear();
            if (yrTagEl) yrTagEl.textContent = `${curYr}年`;

            let yrMap = {};
            if (sys04 && sys04.annualPnlSummary && typeof sys04.annualPnlSummary === 'object') {
                Object.entries(sys04.annualPnlSummary).forEach(([y, obj]) => {
                    if (obj && typeof obj.net === 'number') yrMap[String(y)] = obj.net;
                });
            }
            // 即時備援：直接使用 index.html 內建 computeSys04LatestNetWorth 算出的年度總損益（零待同步）
            if (Object.keys(yrMap).length === 0) {
                if (window.__HUB_SYS04_ANNUAL_PNL && typeof window.__HUB_SYS04_ANNUAL_PNL === 'object') {
                    yrMap = { ...window.__HUB_SYS04_ANNUAL_PNL };
                } else if (sys04 && typeof computeSys04LatestNetWorth === 'function') {
                    const comp = computeSys04LatestNetWorth(sys04);
                    if (comp && comp.annualNetByYear) yrMap = { ...comp.annualNetByYear };
                }
            }

            const fmtWan = (v) => {
                if (v === undefined || v === null || !isFinite(v)) return '--';
                const sign = v >= 0 ? '+' : '-';
                const abs = Math.abs(v);
                if (abs >= 10000) return `${sign}$${(abs / 10000).toFixed(1)}萬`;
                return `${sign}$${Math.round(abs).toLocaleString()}`;
            };

            const cardEl = document.getElementById('kpiCardAnnualPnl');
            const fmtCompactSub = (v) => {
                if (v === undefined || v === null || !isFinite(v)) return '—';
                const sign = v >= 0 ? '+' : '-';
                const abs = Math.abs(v);
                if (abs >= 100000) return `${sign}${Math.round(abs / 10000)}萬`;
                if (abs >= 10000) return `${sign}${(abs / 10000).toFixed(1)}萬`;
                if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`;
                return `${sign}${Math.round(abs)}`;
            };

            const years5 = [curYr - 4, curYr - 3, curYr - 2, curYr - 1, curYr];
            const prev4 = [curYr - 1, curYr - 2, curYr - 3, curYr - 4];
            const vals5 = years5.map(y => yrMap[String(y)]);
            const hasAny = vals5.some(v => v !== undefined && v !== null && isFinite(v));

            const build5yBarsHtml = () => {
                const maxAbs = vals5.reduce((mx, v) => {
                    if (v === undefined || v === null || !isFinite(v)) return mx;
                    return Math.max(mx, Math.abs(v));
                }, 0);
                const colsHtml = years5.map((y, idx) => {
                    const v = vals5[idx];
                    const isCur = y === curYr;
                    const curCls = isCur ? ' is-cur' : '';
                    if (v === undefined || v === null || !isFinite(v) || Math.abs(v) < 1 || maxAbs <= 0) {
                        return `<div class="pnl-5y-col" title="${y}年：${v !== undefined && isFinite(v) ? fmtWan(v) : '無紀錄'}"><div class="pnl-5y-pos-half"></div><div class="pnl-5y-neg-half"></div><span class="pnl-5y-dot"></span></div>`;
                    }
                    const pct = Math.max(18, Math.min(100, Math.round((Math.abs(v) / maxAbs) * 100)));
                    const tip = `${y}年：${fmtWan(v)}`;
                    if (v >= 0) {
                        return `<div class="pnl-5y-col" title="${tip}"><div class="pnl-5y-pos-half"><div class="pnl-5y-bar is-pos${curCls}" style="height:${pct}%;"></div></div><div class="pnl-5y-neg-half"></div></div>`;
                    }
                    return `<div class="pnl-5y-col" title="${tip}"><div class="pnl-5y-pos-half"></div><div class="pnl-5y-neg-half"><div class="pnl-5y-bar is-neg${curCls}" style="height:${pct}%;"></div></div></div>`;
                }).join('');
                const labelsHtml = years5.map(y => {
                    const yy = String(y).slice(-2);
                    return `<span class="pnl-5y-yr${y === curYr ? ' is-cur' : ''}">${yy}</span>`;
                }).join('');
                return `<div class="pnl-5y-chart"><div class="pnl-5y-plot">${colsHtml}</div><div class="pnl-5y-labels">${labelsHtml}</div></div>`;
            };

            const subParts = prev4.map(y => `${String(y).slice(-2)} ${fmtCompactSub(yrMap[String(y)])}`);
            if (subEl) subEl.textContent = subParts.join(' · ');
            if (midEl) midEl.innerHTML = build5yBarsHtml();

            if (cardEl) {
                const detailLines = years5.slice().reverse().map(y => {
                    const v = yrMap[String(y)];
                    return `• ${y}年：${v !== undefined && isFinite(v) ? fmtWan(v) : '無紀錄'}`;
                }).join('\n');
                cardEl.title = `SYS_04 近五年年度總損益（點擊開啟流水帳）：\n${detailLines}`;
            }

            const vCur = yrMap[String(curYr)];
            const vPrev1 = yrMap[String(curYr - 1)];

            if (!hasAny) {
                valEl.textContent = '$0';
                valEl.style.color = '';
                if (pillEl) { pillEl.textContent = '尚無收支'; pillEl.className = 'health-light-pill light-neutral'; }
                return;
            }

            const showCur = vCur !== undefined ? vCur : 0;
            valEl.textContent = fmtWan(showCur);
            valEl.style.color = showCur >= 0 ? '#1f4d36' : '#b8334a';

            if (pillEl) {
                if (vPrev1 !== undefined && Math.abs(vPrev1) > 0) {
                    const diff = showCur - vPrev1;
                    const diffPct = (diff / Math.abs(vPrev1)) * 100;
                    pillEl.textContent = `YoY ${diff >= 0 ? '+' : ''}${diffPct.toFixed(0)}%`;
                    pillEl.className = 'health-light-pill ' + (diff >= 0 ? 'light-good' : 'light-warn');
                } else {
                    pillEl.textContent = showCur >= 0 ? '年度盈餘' : '年度赤字';
                    pillEl.className = 'health-light-pill ' + (showCur >= 0 ? 'light-good' : 'light-warn');
                }
            }
        }

        function renderHubNetWorthSparkline(sys04) {
            const midEl = document.getElementById('kpiNetWorthMid');
            if (!midEl || !sys04 || !sys04.monthlySnapshots || typeof sys04.monthlySnapshots !== 'object') return;
            const entries = Object.entries(sys04.monthlySnapshots)
                .map(([k, v]) => {
                    const nw = (v && typeof v === 'object')
                        ? Number(v.netWorth ?? v.actualNetWorth ?? v.totalNetWorth ?? NaN)
                        : Number(v);
                    return { month: k, val: nw };
                })
                .filter(e => !isNaN(e.val) && isFinite(e.val))
                .sort((a, b) => a.month.localeCompare(b.month))
                .slice(-6);

            if (entries.length < 2) return;

            const vals = entries.map(e => e.val);
            const minV = Math.min(...vals);
            const maxV = Math.max(...vals);
            const span = maxV - minV || 1;
            const W = 84, H = 20, pad = 2;
            const pts = vals.map((v, idx) => {
                const x = pad + (idx / (vals.length - 1)) * (W - pad * 2);
                const y = H - pad - ((v - minV) / span) * (H - pad * 2);
                return `${x.toFixed(1)},${y.toFixed(1)}`;
            }).join(' ');

            const first = vals[0], last = vals[vals.length - 1];
            const delta = last - first;
            const deltaPct = first > 0 ? (delta / first) * 100 : 0;
            const strokeColor = delta >= 0 ? '#b91c1c' : '#15803d';
            const sign = delta > 0 ? '+' : '';
            const lastPt = pts.split(' ').pop().split(',');

            midEl.innerHTML = `<div class="hub-nw-spark-wrap" title="近 ${entries.length} 個月實際淨資產走勢 (${entries[0].month} ~ ${entries[entries.length - 1].month})">
                <div class="hub-nw-spark-head mono">
                    <span>${entries.length}M 趨勢</span>
                    <span class="hub-nw-spark-delta ${delta >= 0 ? 'is-up' : 'is-down'}">${sign}${deltaPct.toFixed(1)}%</span>
                </div>
                <svg class="hub-nw-spark-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
                    <polyline fill="none" stroke="${strokeColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" points="${pts}"></polyline>
                    <circle cx="${lastPt[0]}" cy="${lastPt[1]}" r="2.3" fill="${strokeColor}"></circle>
                </svg>
            </div>`;
        }

        function renderHubPledgeSafetyLines() {
            const boxEl = document.getElementById('kpiPledgeSafeBox');
            const hintEl = document.getElementById('kpiPledgeSafeTickerHint');
            const warnLblEl = document.getElementById('kpiPledgeWarnLabel');
            const warnValEl = document.getElementById('kpiPledgeWarnVal');
            const dangerLblEl = document.getElementById('kpiPledgeDangerLabel');
            const dangerValEl = document.getElementById('kpiPledgeDangerVal');
            if (!boxEl) return;

            const snap = window.__HUB_PLEDGE_SNAPSHOT;
            if (!snap || !(snap.realtimeDebt > 0) || !(snap.sumMarketVal > 0)) {
                boxEl.style.display = 'none';
                const annEl = document.getElementById('kpiPledgeAnnualIntPill');
                if (annEl) annEl.style.display = 'none';
                return;
            }

            const curRatio = (snap.sumMarketVal / snap.realtimeDebt) * 100;
            const warnRatio = Number(snap.thresholds && snap.thresholds.warning) || 160;
            const dangerRatio = Number(snap.thresholds && snap.thresholds.danger) || 130;

            const dropToWarn = (1 - (warnRatio / curRatio)) * 100;
            const dropToDanger = (1 - (dangerRatio / curRatio)) * 100;

            // 檢查單一主力擔保標的（佔擔保品總市值 >= 60%）
            const tickerMap = {};
            let totalCollatVal = 0;
            (snap.pledges || []).forEach(p => {
                if (!p || p.isSettled) return;
                (p.items || []).forEach(it => {
                    if (!it) return;
                    const sh = Number(it.shares ?? it.qty ?? 0);
                    const px = Number(it.currentPrice || 0);
                    const mv = sh * px;
                    if (mv <= 0) return;
                    const code = HubAutoQuoteEngine.extractStockCode(it.name) || String(it.name || '').trim();
                    if (!tickerMap[code]) tickerMap[code] = { code, mv: 0, px };
                    tickerMap[code].mv += mv;
                    tickerMap[code].px = px;
                    totalCollatVal += mv;
                });
            });

            let dom = null;
            let sortedTickers = [];
            if (totalCollatVal > 0) {
                sortedTickers = Object.values(tickerMap).sort((a, b) => b.mv - a.mv);
                if (sortedTickers[0] && (sortedTickers[0].mv / totalCollatVal) >= 0.6 && sortedTickers[0].px > 0) {
                    dom = sortedTickers[0];
                }
            }

            if (warnLblEl) warnLblEl.textContent = `🟡 ${warnRatio}% 警戒`;
            if (dangerLblEl) dangerLblEl.textContent = `🔴 ${dangerRatio}% 追繳`;
            if (hintEl) hintEl.textContent = dom ? `${dom.code} $${dom.px.toFixed(2)}` : (sortedTickers.length > 1 ? '整戶等比 ⓘ' : '整戶等比');

            const fmtLine = (dropPct) => {
                if (dropPct <= 0) return '已觸及';
                const pctStr = `-${dropPct.toFixed(1)}%`;
                if (dom) {
                    const eqPx = dom.px * (1 - dropPct / 100);
                    return `${pctStr} · ≈$${eqPx.toFixed(2)}`;
                }
                return `尚可跌 ${pctStr}`;
            };

            if (warnValEl) warnValEl.textContent = fmtLine(dropToWarn);
            if (dangerValEl) dangerValEl.textContent = fmtLine(dropToDanger);

            // 多檔分散時（無單一主力 >= 60%），建立滑鼠懸停等比換算價氣泡
            let tipEl = boxEl.querySelector('.pledge-safe-tooltip');
            if (!dom && sortedTickers.length > 1 && totalCollatVal > 0) {
                if (!tipEl) {
                    tipEl = document.createElement('div');
                    tipEl.className = 'pledge-safe-tooltip';
                    boxEl.appendChild(tipEl);
                }
                const escT = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                const rowsHtml = sortedTickers.slice(0, 5).map(t => {
                    const wt = Math.round((t.mv / totalCollatVal) * 100);
                    const wPx = dropToWarn > 0 ? `$${(t.px * (1 - dropToWarn / 100)).toFixed(2)}` : '已觸及';
                    const dPx = dropToDanger > 0 ? `$${(t.px * (1 - dropToDanger / 100)).toFixed(2)}` : '已觸及';
                    return `<div class="pledge-safe-tt-row mono"><span>${escT(t.code)} (${wt}%) $${t.px.toFixed(2)}</span><span>${wPx} / ${dPx}</span></div>`;
                }).join('');
                tipEl.innerHTML = `<div class="pledge-safe-tt-head">📊 多檔等比下跌換算價（${warnRatio}%警戒 / ${dangerRatio}%追繳）</div>${rowsHtml}`;
                boxEl.classList.add('has-multi-tip');
            } else {
                boxEl.classList.remove('has-multi-tip');
                if (tipEl) tipEl.remove();
            }

            boxEl.style.display = 'flex';
        }

        // ===== 健康快報自訂顯示開關（記憶於 localStorage）=====
        const HEALTH_KPI_VIS_KEY = 'LIFESTYLE_HEALTH_KPI_VISIBILITY_V1';
        const HEALTH_KPI_ORDER_KEY = 'LIFESTYLE_HEALTH_KPI_ORDER_V1';
        const ETF_DIV_CAL_WIN_KEY = 'LIFESTYLE_ETF_DIV_CAL_WINDOW_DAYS_V1';
        const HEALTH_KPI_CATALOG = [
            { id: 'kpiCardWealthOverview', label: '個人財務總覽 (資產×現金流)', defaultOn: true },
            { id: 'kpiCardEtfDivCal', label: 'ETF 配息倒數 (SYS_07)', defaultOn: true },
            { id: 'kpiCardPledge', label: '股票質押即時監控 (SYS_09)', defaultOn: true },
            { id: 'kpiCardGoals', label: '↳ 選配：年度目標 (SYS_13)', defaultOn: true },
            { id: 'kpiCardRealEstate', label: '↳ 選配：房貸／信貸餘額 (SYS_14)', defaultOn: false },
            { id: 'kpiCardInsurance', label: '↳ 選配：年度保費 (SYS_15)', defaultOn: false }
        ];

        function loadHealthKpiVisibilityMap() {
            const defMap = {};
            HEALTH_KPI_CATALOG.forEach(item => { defMap[item.id] = item.defaultOn; });
            let userExplicit = null;
            try {
                const raw = localStorage.getItem(HEALTH_KPI_VIS_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && typeof parsed === 'object') {
                        userExplicit = parsed;
                    }
                }
            } catch (e) {}
            const merged = userExplicit ? { ...defMap, ...userExplicit } : { ...defMap };
            // 只要房貸或信貸／其他借貸任一邊有資料，且使用者未手動關閉，即自動展開顯示
            const reCard = document.getElementById('kpiCardRealEstate');
            const hasExplicitRePref = !!(userExplicit && Object.prototype.hasOwnProperty.call(userExplicit, 'kpiCardRealEstate'));
            if (!hasExplicitRePref && reCard && reCard.dataset.hubEmpty === '0') {
                merged.kpiCardRealEstate = true;
            }
            return merged;
        }

        function saveHealthKpiVisibilityMap(map) {
            try { localStorage.setItem(HEALTH_KPI_VIS_KEY, JSON.stringify(map)); } catch (e) {}
        }

        
        // ===== 健康快報一鍵隱私遮罩 =====
        const HEALTH_PRIVACY_MASK_KEY = 'LIFESTYLE_HEALTH_PRIVACY_MASK_V1';
        function applyHealthPrivacyMask(isMasked) {
            const bar = document.getElementById('healthQuickBar');
            const btn = document.getElementById('healthPrivacyToggleBtn');
            if (bar) bar.classList.toggle('is-privacy-masked', !!isMasked);
            if (btn) {
                btn.classList.toggle('is-masked', !!isMasked);
                btn.innerHTML = isMasked
                    ? '<i class="fa-regular fa-eye-slash"></i> 已遮罩金額'
                    : '<i class="fa-regular fa-eye"></i> 隱私遮罩';
            }
        }
        function toggleHealthPrivacyMask() {
            let cur = false;
            try { cur = localStorage.getItem(HEALTH_PRIVACY_MASK_KEY) === '1'; } catch (e) {}
            const next = !cur;
            try { localStorage.setItem(HEALTH_PRIVACY_MASK_KEY, next ? '1' : '0'); } catch (e) {}
            applyHealthPrivacyMask(next);
        }
        (function initHealthPrivacyMask() {
            let masked = false;
            try { masked = localStorage.getItem(HEALTH_PRIVACY_MASK_KEY) === '1'; } catch (e) {}
            applyHealthPrivacyMask(masked);
        })();

        // ===== 桌機全域快速鍵（N 快速記帳 / / 全域搜尋 / Esc 關閉上層視窗）=====
        document.addEventListener('keydown', (e) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
            const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);

            if (e.key === 'Escape') {
                const cfgPanel = document.getElementById('healthKpiConfigPanel');
                if (cfgPanel && cfgPanel.classList.contains('is-open')) {
                    cfgPanel.classList.remove('is-open');
                    return;
                }
                const closers = [
                    { id: 'hubEditTxModal', fn: () => window.HubCashflow && HubCashflow.closeEditTx && HubCashflow.closeEditTx() },
                    { id: 'hubGlobalSearchModal', fn: () => window.HubCashflow && HubCashflow.closeGlobalSearch && HubCashflow.closeGlobalSearch() },
                    { id: 'hubQuickAddModal', fn: () => window.HubCashflow && HubCashflow.closeQuickAdd && HubCashflow.closeQuickAdd() },
                    { id: 'sharedGasProxyModal', fn: () => typeof closeSharedGasProxyModal === 'function' && closeSharedGasProxyModal() },
                    { id: 'audioSettingsModal', fn: () => typeof closeAudioModal === 'function' && closeAudioModal() },
                    { id: 'heroTypoModal', fn: () => typeof closeHeroTypoModal === 'function' && closeHeroTypoModal() },
                    { id: 'themeSettingsModal', fn: () => typeof closeThemeModal === 'function' && closeThemeModal() }
                ];
                for (const c of closers) {
                    const el = document.getElementById(c.id);
                    if (el && (el.classList.contains('show') || el.classList.contains('is-open') || el.style.display === 'flex')) {
                        c.fn();
                        return;
                    }
                }
                return;
            }

            if (isTyping) return;
            if (!isSessionVerifiedUnlocked() || isMandatoryBackupLocked) return;

            if (e.key === 'n' || e.key === 'N') {
                if (window.HubCashflow && typeof HubCashflow.openQuickAdd === 'function') {
                    e.preventDefault();
                    HubCashflow.openQuickAdd();
                }
            } else if (e.key === '/') {
                if (window.HubCashflow && typeof HubCashflow.openGlobalSearch === 'function') {
                    e.preventDefault();
                    HubCashflow.openGlobalSearch();
                }
            }
        });

        function applyHealthKpiVisibility() {
            const vis = loadHealthKpiVisibilityMap();
            let visibleCount = 0;
            HEALTH_KPI_CATALOG.forEach(item => {
                const el = document.getElementById(item.id);
                const show = vis[item.id] !== false;
                if (el) el.classList.toggle('is-kpi-hidden', !show);
                if (show) visibleCount++;
            });
            const optFooter = document.getElementById('kpiWealthOptFooter');
            if (optFooter) {
                const anyOptVisible = ['kpiCardGoals', 'kpiCardRealEstate', 'kpiCardInsurance'].some(id => vis[id] !== false);
                optFooter.classList.toggle('is-empty', !anyOptVisible);
            }
            const btn = document.getElementById('healthKpiConfigBtn');
            if (btn) btn.innerHTML = `<i class="fa-solid fa-sliders"></i> 顯示項目設定 (${visibleCount}/${HEALTH_KPI_CATALOG.length})`;
        }

        function renderHealthKpiConfigGrid() {
            const grid = document.getElementById('healthKpiConfigGrid');
            if (!grid) return;
            const vis = loadHealthKpiVisibilityMap();
            grid.innerHTML = HEALTH_KPI_CATALOG.map(item => `
                <label class="health-kpi-toggle-item">
                    <input type="checkbox" ${vis[item.id] !== false ? 'checked' : ''} onchange="onToggleHealthKpiItem('${item.id}', this.checked)">
                    <span>${item.label}</span>
                </label>
            `).join('');
        }

        function toggleHealthKpiConfigPanel(forceState) {
            const panel = document.getElementById('healthKpiConfigPanel');
            if (!panel) return;
            const willOpen = typeof forceState === 'boolean' ? forceState : !panel.classList.contains('is-open');
            panel.classList.toggle('is-open', willOpen);
            if (willOpen) renderHealthKpiConfigGrid();
        }

        function onToggleHealthKpiItem(cardId, checked) {
            const vis = loadHealthKpiVisibilityMap();
            vis[cardId] = !!checked;
            saveHealthKpiVisibilityMap(vis);
            applyHealthKpiVisibility();
        }

        function setAllHealthKpiVisibility(state) {
            const vis = {};
            HEALTH_KPI_CATALOG.forEach(item => { vis[item.id] = !!state; });
            saveHealthKpiVisibilityMap(vis);
            applyHealthKpiVisibility();
            renderHealthKpiConfigGrid();
        }

        function resetHealthKpiVisibility() {
            try { localStorage.removeItem(HEALTH_KPI_VIS_KEY); } catch (e) {}
            try { localStorage.removeItem(HEALTH_KPI_ORDER_KEY); } catch (e) {}
            applyHealthKpiOrder();
            applyHealthKpiVisibility();
            renderHealthKpiConfigGrid();
        }

        // ===== 儀表板方塊自由排序（拖曳 + 方向鍵微調）=====
        let _healthKpiSortMode = false;
        let _draggedKpiCardId = null;

        function getDefaultHealthKpiOrder() {
            return HEALTH_KPI_CATALOG.map(item => item.id);
        }

        function loadHealthKpiOrder() {
            const def = getDefaultHealthKpiOrder();
            try {
                const raw = localStorage.getItem(HEALTH_KPI_ORDER_KEY);
                if (raw) {
                    const arr = JSON.parse(raw);
                    if (Array.isArray(arr) && arr.length > 0) {
                        const valid = arr.filter(id => def.includes(id));
                        def.forEach(id => { if (!valid.includes(id)) valid.push(id); });
                        return valid;
                    }
                }
            } catch (e) {}
            return def;
        }

        function saveHealthKpiOrder(orderArr) {
            try { localStorage.setItem(HEALTH_KPI_ORDER_KEY, JSON.stringify(orderArr)); } catch (e) {}
        }

        function applyHealthKpiOrder() {
            const bar = document.getElementById('healthQuickBar');
            if (!bar) return;
            const order = loadHealthKpiOrder();
            order.forEach(id => {
                const el = document.getElementById(id);
                if (el && el.parentElement === bar) bar.appendChild(el);
            });
        }

        function ensureKpiSortControls() {
            const bar = document.getElementById('healthQuickBar');
            if (!bar) return;
            Array.from(bar.children).forEach(card => {
                if (!card.id || !card.classList.contains('health-kpi-card')) return;
                if (!card.querySelector('.kpi-sort-controls')) {
                    const ctrl = document.createElement('div');
                    ctrl.className = 'kpi-sort-controls';
                    ctrl.innerHTML = `
                        <span class="kpi-sort-mini-btn" title="拖曳此卡片移動">⠿</span>
                        <button type="button" class="kpi-sort-mini-btn" title="往前移" onclick="event.preventDefault();event.stopPropagation();moveHealthKpiCard('${card.id}', -1)">◀</button>
                        <button type="button" class="kpi-sort-mini-btn" title="往後移" onclick="event.preventDefault();event.stopPropagation();moveHealthKpiCard('${card.id}', 1)">▶</button>
                    `;
                    card.insertBefore(ctrl, card.firstChild);
                }
                if (!card.dataset.sortBound) {
                    card.dataset.sortBound = '1';
                    card.addEventListener('click', (e) => {
                        if (_healthKpiSortMode) {
                            e.preventDefault();
                        }
                    });
                    card.addEventListener('dragstart', (e) => {
                        if (!_healthKpiSortMode) { e.preventDefault(); return; }
                        _draggedKpiCardId = card.id;
                        card.classList.add('is-dragging');
                        if (e.dataTransfer) {
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', card.id);
                        }
                    });
                    card.addEventListener('dragend', () => {
                        _draggedKpiCardId = null;
                        card.classList.remove('is-dragging');
                        bar.querySelectorAll('.health-kpi-card').forEach(c => c.classList.remove('is-drag-over'));
                    });
                    card.addEventListener('dragover', (e) => {
                        if (!_healthKpiSortMode || !_draggedKpiCardId || _draggedKpiCardId === card.id) return;
                        e.preventDefault();
                        card.classList.add('is-drag-over');
                    });
                    card.addEventListener('dragleave', () => {
                        card.classList.remove('is-drag-over');
                    });
                    card.addEventListener('drop', (e) => {
                        if (!_healthKpiSortMode || !_draggedKpiCardId || _draggedKpiCardId === card.id) return;
                        e.preventDefault();
                        card.classList.remove('is-drag-over');
                        const draggedEl = document.getElementById(_draggedKpiCardId);
                        if (!draggedEl) return;
                        const children = Array.from(bar.children);
                        const fromIdx = children.indexOf(draggedEl);
                        const toIdx = children.indexOf(card);
                        if (fromIdx < toIdx) {
                            bar.insertBefore(draggedEl, card.nextSibling);
                        } else {
                            bar.insertBefore(draggedEl, card);
                        }
                        const newOrder = Array.from(bar.children).map(c => c.id).filter(Boolean);
                        saveHealthKpiOrder(newOrder);
                    });
                }
            });
        }

        function toggleHealthKpiSortMode(forceState) {
            const bar = document.getElementById('healthQuickBar');
            const btn = document.getElementById('healthKpiSortToggleBtn');
            if (!bar) return;
            ensureKpiSortControls();
            _healthKpiSortMode = typeof forceState === 'boolean' ? forceState : !_healthKpiSortMode;
            bar.classList.toggle('is-sort-mode', _healthKpiSortMode);
            Array.from(bar.children).forEach(card => {
                if (card.classList.contains('health-kpi-card')) {
                    card.setAttribute('draggable', _healthKpiSortMode ? 'true' : 'false');
                }
            });
            if (btn) {
                btn.classList.toggle('is-sort-active', _healthKpiSortMode);
                btn.innerHTML = _healthKpiSortMode
                    ? '<i class="fa-solid fa-check"></i> 完成排序'
                    : '<i class="fa-solid fa-up-down-left-right"></i> 調整排序';
            }
        }

        function moveHealthKpiCard(cardId, delta) {
            const bar = document.getElementById('healthQuickBar');
            if (!bar) return;
            const visibleCards = Array.from(bar.children).filter(c => c.id && !c.classList.contains('is-kpi-hidden'));
            const idx = visibleCards.findIndex(c => c.id === cardId);
            if (idx < 0) return;
            const targetIdx = idx + delta;
            if (targetIdx < 0 || targetIdx >= visibleCards.length) return;
            const card = visibleCards[idx];
            const target = visibleCards[targetIdx];
            if (delta < 0) {
                bar.insertBefore(card, target);
            } else {
                bar.insertBefore(card, target.nextSibling);
            }
            const newOrder = Array.from(bar.children).map(c => c.id).filter(Boolean);
            saveHealthKpiOrder(newOrder);
        }

        // ===== 既有持股 ETF 配息倒數整合看板（左 65% 持股 + 右 35% 全市場雷達，35/65 天）=====
        const ETF_DIV_CAL_WIRE_KEY = 'LIFESTYLE_ETF_DIV_CAL_DEDUCT_WIRE_V1';
        const ETF_DIV_CAL_NHI_KEY  = 'LIFESTYLE_ETF_DIV_CAL_DEDUCT_NHI_V1';
        const ETF_DIV_CAL_SRC_KEY  = 'LIFESTYLE_ETF_DIV_CAL_SRC_MODE_V1';
        let _etfDivCalStaticCache = null;
        let _etfScaleDbStaticCache = null;
        let _etfDivCalFetchPromise = null;
        let _lastSys07ForDivCal = null;
        let _etfRadarTab = 'lastbuy';   // 'lastbuy' | 'ex' | 'pay'
        let _etfRadarScope = 'auto';    // 'auto' | 'today' | 'week'

        function getEtfDivCalWindowDays() {
            try {
                const v = Number(localStorage.getItem(ETF_DIV_CAL_WIN_KEY));
                if (v === 65 || v === 60) return 65;
            } catch (e) {}
            return 35;
        }

        function getEtfDivCalFeeOptions() {
            let wire = true;
            let nhi = true;
            try {
                const w = localStorage.getItem(ETF_DIV_CAL_WIRE_KEY);
                if (w !== null) wire = w === '1';
                const n = localStorage.getItem(ETF_DIV_CAL_NHI_KEY);
                if (n !== null) nhi = n === '1';
            } catch (e) {}
            return { wire, nhi };
        }

        function getEtfDivCalSourceMode() {
            try {
                if (localStorage.getItem(ETF_DIV_CAL_SRC_KEY) === 'weave') return 'weave';
            } catch (e) {}
            return 'holdings';
        }

        function setEtfDivCalSourceMode(mode) {
            const m = (mode === 'weave') ? 'weave' : 'holdings';
            try { localStorage.setItem(ETF_DIV_CAL_SRC_KEY, m); } catch (e) {}
            syncEtfDivCalControlButtons();
            renderHealthEtfDivCalBoard(_lastSys07ForDivCal);
        }

        function syncEtfDivCalControlButtons() {
            const srcMode = getEtfDivCalSourceMode();
            const sHold = document.getElementById('etfDivCalSrcHoldBtn');
            const sWeave = document.getElementById('etfDivCalSrcWeaveBtn');
            if (sHold) sHold.classList.toggle('active', srcMode === 'holdings');
            if (sWeave) sWeave.classList.toggle('active', srcMode === 'weave');

            const winDays = getEtfDivCalWindowDays();
            const b35 = document.getElementById('etfDivCalWin35Btn');
            const b65 = document.getElementById('etfDivCalWin65Btn');
            if (b35) b35.classList.toggle('active', winDays === 35);
            if (b65) b65.classList.toggle('active', winDays === 65);

            const { wire, nhi } = getEtfDivCalFeeOptions();
            const wireBtn = document.getElementById('etfDivCalWireBtn');
            const nhiBtn = document.getElementById('etfDivCalNhiBtn');
            if (wireBtn) {
                wireBtn.classList.toggle('active', wire);
                wireBtn.textContent = '扣 $10 匯費';
            }
            if (nhiBtn) {
                nhiBtn.classList.toggle('active', nhi);
                nhiBtn.textContent = '扣 2.11% 健保 (≥2萬)';
            }
        }

        function toggleEtfDivCalFeeOption(type) {
            const cur = getEtfDivCalFeeOptions();
            try {
                if (type === 'wire') localStorage.setItem(ETF_DIV_CAL_WIRE_KEY, cur.wire ? '0' : '1');
                if (type === 'nhi') localStorage.setItem(ETF_DIV_CAL_NHI_KEY, cur.nhi ? '0' : '1');
            } catch (e) {}
            syncEtfDivCalControlButtons();
            renderHealthEtfDivCalBoard(_lastSys07ForDivCal);
        }

        function setEtfDivCalWindowDays(days) {
            const d = (Number(days) === 65) ? 65 : 35;
            try { localStorage.setItem(ETF_DIV_CAL_WIN_KEY, String(d)); } catch (e) {}
            syncEtfDivCalControlButtons();
            renderHealthEtfDivCalBoard(_lastSys07ForDivCal);
        }

        function setEtfRadarTab(tab) {
            _etfRadarTab = (tab === 'pay' || tab === 'ex' || tab === 'lastbuy') ? tab : 'lastbuy';
            renderHealthEtfDivCalBoard(_lastSys07ForDivCal);
        }

        function setEtfRadarScope(scope) {
            _etfRadarScope = (scope === 'today' || scope === 'week') ? scope : 'auto';
            renderHealthEtfDivCalBoard(_lastSys07ForDivCal);
        }

        function ensureEtfDivCalJsonLoaded() {
            if (_etfDivCalStaticCache !== null && _etfScaleDbStaticCache !== null) {
                return Promise.resolve();
            }
            if (_etfDivCalFetchPromise) return _etfDivCalFetchPromise;
            _etfDivCalFetchPromise = Promise.allSettled([
                fetch('./etf_div_calendar.json?_t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.json() : null),
                fetch('./etf_scale_db.json?_t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.json() : null)
            ]).then(([calRes, scaleRes]) => {
                _etfDivCalStaticCache = (calRes.status === 'fulfilled' && calRes.value) ? calRes.value : {};
                _etfScaleDbStaticCache = (scaleRes.status === 'fulfilled' && scaleRes.value) ? scaleRes.value : {};
            }).catch(() => {
                _etfDivCalStaticCache = _etfDivCalStaticCache || {};
                _etfScaleDbStaticCache = _etfScaleDbStaticCache || {};
            });
            return _etfDivCalFetchPromise;
        }

        function parseLocalDateOnly(isoStr) {
            if (!isoStr || typeof isoStr !== 'string') return null;
            const m = isoStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
            if (!m) return null;
            return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        }

        function resolveEtfChineseName(code, heldName, staticEntry, catalogEntry, latestMonthEntry, closeEntry) {
            const cands = [
                catalogEntry && catalogEntry.name,
                latestMonthEntry && latestMonthEntry.name,
                staticEntry && staticEntry.name,
                closeEntry && closeEntry.name,
                heldName
            ];
            for (const c of cands) {
                const s = String(c || '').trim();
                if (s && s.toUpperCase() !== code) return s;
            }
            return '';
        }

        function buildFreqBadgeInfo(uniqMonths, catInfo) {
            const distText = String((catInfo && (catInfo.distLabel || catInfo.dist)) || '');
            let periodsPerYear = 4;
            let freqLabel = '季配';
            if (uniqMonths.length >= 9 || /月配/.test(distText)) {
                periodsPerYear = 12; freqLabel = '月配';
            } else if (uniqMonths.length >= 5 || /雙月/.test(distText)) {
                periodsPerYear = 6; freqLabel = '雙月配';
            } else if (uniqMonths.length >= 3 || /季配/.test(distText)) {
                periodsPerYear = 4; freqLabel = '季配';
            } else if (uniqMonths.length === 2 || /半年/.test(distText)) {
                periodsPerYear = 2; freqLabel = '半年配';
            } else if (uniqMonths.length === 1 || /年配/.test(distText)) {
                periodsPerYear = 1; freqLabel = '年配';
            }
            let badgeText = freqLabel;
            if (freqLabel === '月配') {
                badgeText = '月配 · 每月';
            } else if (uniqMonths.length > 0) {
                badgeText = `${freqLabel} · ${uniqMonths.join('·')}月`;
            }
            return { periodsPerYear, freqLabel, badgeText };
        }

        function renderHealthEtfDivCalBoard(sys07) {
            if (sys07 !== undefined) _lastSys07ForDivCal = sys07;
            const body = document.getElementById('kpiEtfDivCalBody');
            if (!body) return;

            syncEtfDivCalControlButtons();
            try {
                if (window.EtfFillGapMonitor && typeof window.EtfFillGapMonitor.render === 'function') {
                    window.EtfFillGapMonitor.render(_lastSys07ForDivCal, window._lastSys08ForFillGap || null);
                }
                if (window.AnnualTradeReportEngine && typeof window.AnnualTradeReportEngine.update === 'function') {
                    window.AnnualTradeReportEngine.update(_lastSys07ForDivCal);
                }
            } catch (eFill) {}
            const winDays = getEtfDivCalWindowDays();
            const { wire: deductWire, nhi: deductNhi } = getEtfDivCalFeeOptions();

            if (_etfDivCalStaticCache === null || _etfScaleDbStaticCache === null) {
                ensureEtfDivCalJsonLoaded().then(() => renderHealthEtfDivCalBoard(_lastSys07ForDivCal));
            }

            const data = _lastSys07ForDivCal;
            if (!data || !data.accounts || typeof data.accounts !== 'object') {
                body.innerHTML = '<div class="etf-divcal-empty">尚無 SYS_07 持股資料，請先於 ETF 投資組合系統建立庫存。</div>';
                return;
            }

            // 1. 彙總全帳戶實際持股股數與模組一配息組成
            const heldMap = {};
            const ledgerCompMap = {};
            Object.values(data.accounts).forEach(acc => {
                if (!acc || !acc.symbols || typeof acc.symbols !== 'object') return;
                Object.keys(acc.symbols).forEach(rawCode => {
                    const code = String(rawCode).trim().toUpperCase();
                    const symObj = acc.symbols[rawCode];
                    if (!symObj || typeof symObj !== 'object') return;
                    const trades = [...(symObj.trades || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
                    let shares = 0;
                    trades.forEach(t => {
                        const s = parseFloat(t.shares) || 0;
                        if (t.type === 'BUY') shares += s;
                        else shares = Math.max(0, shares - s);
                    });
                    if (!heldMap[code]) {
                        heldMap[code] = {
                            code,
                            name: symObj.name || '',
                            shares: 0,
                            currentPrice: parseFloat(symObj.currentPrice) || 0
                        };
                    }
                    heldMap[code].shares += shares;
                    if ((!heldMap[code].name || heldMap[code].name.toUpperCase() === code) && symObj.name) {
                        heldMap[code].name = symObj.name;
                    }
                    if (parseFloat(symObj.currentPrice) > 0) heldMap[code].currentPrice = parseFloat(symObj.currentPrice);

                    (symObj.dividends || []).forEach(div => {
                        if (!div || !div.exDate) return;
                        const c54 = Number(div.c54Pct ?? div.c54 ?? 0);
                        const cap = Number(div.capPct ?? div.cap ?? 0);
                        const eq  = Number(div.eqPct  ?? div.eq  ?? 0);
                        const intV = Number(div.intPct ?? div.int ?? 0);
                        if (c54 + cap + eq + intV > 0 || Number(div.amountPerShare) > 0) {
                            if (!ledgerCompMap[code]) ledgerCompMap[code] = {};
                            ledgerCompMap[code][div.exDate] = {
                                ex: div.exDate,
                                pay: div.payDate || '',
                                div: Number(div.amountPerShare) || 0,
                                c54, cap, eq, int: intV
                            };
                        }
                    });
                });
            });

            const srcMode = getEtfDivCalSourceMode();
            let activePlanLabel = '';
            if (srcMode === 'weave') {
                try {
                    const weaveRaw = localStorage.getItem('etf_rank_div_weave_plans_v1');
                    if (weaveRaw) {
                        const weaveStore = JSON.parse(weaveRaw);
                        const plans = Array.isArray(weaveStore && weaveStore.plans) ? weaveStore.plans : [];
                        const activePlan = plans.find(p => p.id === weaveStore.activeId) || plans[0];
                        if (activePlan && Array.isArray(activePlan.items)) {
                            activePlanLabel = activePlan.name || '月配編織';
                            Object.keys(heldMap).forEach(k => delete heldMap[k]);
                            activePlan.items.forEach(it => {
                                const code = String(it && it.code || '').trim().toUpperCase();
                                const lots = parseFloat(it && it.shares) || 0;
                                if (!code || lots <= 0) return;
                                heldMap[code] = {
                                    code,
                                    name: '',
                                    shares: Math.round(lots * 1000),
                                    currentPrice: 0
                                };
                            });
                        }
                    }
                } catch (e) {}
            }

            const activeCodes = Object.keys(heldMap).filter(c => heldMap[c].shares > 0.0001);
            const activeCodeSet = new Set(activeCodes);

            // 2. 讀取靜態日曆、scaleDb（正確解析 catalog 與 months）、快取收盤價與組成覆寫
            let fmCache = {};
            let closeCache = {};
            let compOverrides = {};
            try { fmCache = JSON.parse(localStorage.getItem('etf_rank_div_cal_fm_cache_v1') || '{}') || {}; } catch (e) {}
            try {
                const rawClose = JSON.parse(localStorage.getItem('etf_rank_close_prices_v1') || '{}') || {};
                closeCache = (rawClose.prices && typeof rawClose.prices === 'object') ? rawClose.prices : rawClose;
            } catch (e) {}
            try { compOverrides = JSON.parse(localStorage.getItem('etf_rank_div_comp_overrides_v1') || '{}') || {}; } catch (e) {}

            const staticCalItems = (_etfDivCalStaticCache && (_etfDivCalStaticCache.items || _etfDivCalStaticCache)) || {};
            const scaleDb = _etfScaleDbStaticCache || {};
            const scaleCatalog = (scaleDb.catalog && typeof scaleDb.catalog === 'object') ? scaleDb.catalog : {};
            const scaleMonthsObj = (scaleDb.months && typeof scaleDb.months === 'object') ? scaleDb.months : {};
            const sortedScaleYms = Object.keys(scaleMonthsObj).filter(k => /^\d{4}-\d{2}$/.test(k)).sort();
            const latestScaleYm = sortedScaleYms.length > 0 ? sortedScaleYms[sortedScaleYms.length - 1] : '';
            const latestScaleItems = (latestScaleYm && scaleMonthsObj[latestScaleYm] && scaleMonthsObj[latestScaleYm].items)
                ? scaleMonthsObj[latestScaleYm].items
                : {};

            const now = new Date();
            const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            const endDt = new Date(today.getTime() + winDays * 86400000);
            const weekEndDt = new Date(today.getTime() + 7 * 86400000);
            const curMonth = today.getMonth() + 1;
            const nextMonth = curMonth === 12 ? 1 : curMonth + 1;

            const unifiedEvents = [];
            const pendingList = [];

            // Helper: 蒐集某標的近 12 個月在 scaleDb.months 的除息月份，補強頻率判斷
            const getScaleMonthsForCode = (code) => {
                const ms = [];
                sortedScaleYms.slice(-14).forEach(ym => {
                    const it = scaleMonthsObj[ym] && scaleMonthsObj[ym].items && scaleMonthsObj[ym].items[code];
                    const dv = it ? (Number(it.div ?? it.dividend) || 0) : 0;
                    if (dv > 0) {
                        const mm = Number(ym.slice(5, 7));
                        if (mm >= 1 && mm <= 12) ms.push(mm);
                    }
                });
                return ms;
            };

            // 3. 個人既有持股處理
            activeCodes.forEach(code => {
                const h = heldMap[code];
                const catInfo = scaleCatalog[code] || {};
                const latestItem = latestScaleItems[code] || {};
                const staticEntry = staticCalItems[code] || {};
                const fmEntry = fmCache[code] || {};
                const closeEntry = closeCache[code] || {};
                const name = resolveEtfChineseName(code, h.name, staticEntry, catInfo, latestItem, closeEntry);

                const closePx = Number(closeEntry.price) > 0 ? Number(closeEntry.price) : 0;
                const itemScale = Number(latestItem.scale) || 0;
                const itemShares = Number(latestItem.shares ?? latestItem.units) || 0;
                const scaleRawNav = (itemScale > 0 && itemShares > 0) ? (itemScale / itemShares) : 0;
                const price = closePx || Number(latestItem.price || latestItem.nav || 0) || scaleRawNav || h.currentPrice || 0;

                const evMap = new Map();
                (Array.isArray(staticEntry.events) ? staticEntry.events : []).forEach(e => { if (e && e.ex) evMap.set(e.ex, { ...e }); });
                (Array.isArray(fmEntry.events) ? fmEntry.events : []).forEach(e => {
                    if (!e || !e.ex) return;
                    const prev = evMap.get(e.ex) || {};
                    evMap.set(e.ex, { ...prev, ...e, c54: prev.c54 ?? e.c54, cap: prev.cap ?? e.cap, eq: prev.eq ?? e.eq, int: prev.int ?? e.int });
                });
                Object.values(ledgerCompMap[code] || {}).forEach(le => {
                    const prev = evMap.get(le.ex) || {};
                    evMap.set(le.ex, { ...prev, ex: le.ex, pay: le.pay || prev.pay, div: le.div || prev.div, c54: le.c54 || prev.c54, cap: le.cap || prev.cap, eq: le.eq || prev.eq, int: le.int || prev.int });
                });

                const exactEvents = Array.from(evMap.values()).sort((a, b) => String(b.ex).localeCompare(String(a.ex)));

                const histMonths = exactEvents.slice(0, 12).map(e => Number(String(e.ex).slice(5, 7))).filter(m => m >= 1 && m <= 12);
                const mergedMonths = histMonths.length >= 2 ? histMonths : histMonths.concat(getScaleMonthsForCode(code));
                const uniqMonths = Array.from(new Set(mergedMonths)).sort((a, b) => a - b);
                const freqInfo = buildFreqBadgeInfo(uniqMonths, catInfo);

                const ov = compOverrides[code];
                const eventsWithComp = exactEvents.filter(e => (Number(e.c54) || 0) + (Number(e.cap) || 0) + (Number(e.eq) || 0) + (Number(e.int) || 0) > 0);
                let comp = { hasData: false, c54: 0, cap: 0, eq: 0, int: 0 };
                if (ov && ov.hasData) {
                    comp = { hasData: true, c54: Number(ov.c54) || 0, cap: Number(ov.cap) || 0, eq: Number(ov.eq) || 0, int: Number(ov.int) || 0 };
                } else if (eventsWithComp.length > 0) {
                    const slice = eventsWithComp.slice(0, Math.max(1, freqInfo.periodsPerYear));
                    let wSum = 0, w54 = 0, wCap = 0, wEq = 0, wInt = 0;
                    slice.forEach(ev => {
                        const w = Number(ev.div) > 0 ? Number(ev.div) : 1;
                        wSum += w;
                        w54 += (Number(ev.c54) || 0) * w;
                        wCap += (Number(ev.cap) || 0) * w;
                        wEq += (Number(ev.eq) || 0) * w;
                        wInt += (Number(ev.int) || 0) * w;
                    });
                    if (wSum > 0) {
                        comp = {
                            hasData: true,
                            c54: Math.round((w54 / wSum) * 10) / 10,
                            cap: Math.round((wCap / wSum) * 10) / 10,
                            eq: Math.round((wEq / wSum) * 10) / 10,
                            int: Math.round((wInt / wSum) * 10) / 10
                        };
                    }
                }

                const latestPosEv = exactEvents.find(x => Number(x.div) > 0) || null;
                let refDiv = latestPosEv ? Number(latestPosEv.div) : 0;
                if (!(refDiv > 0)) {
                    for (let k = sortedScaleYms.length - 1; k >= 0; k--) {
                        const it = scaleMonthsObj[sortedScaleYms[k]] && scaleMonthsObj[sortedScaleYms[k]].items && scaleMonthsObj[sortedScaleYms[k]].items[code];
                        const dv = it ? (Number(it.div ?? it.dividend) || 0) : 0;
                        if (dv > 0) { refDiv = dv; break; }
                    }
                }
                const refAnnualYield = (price > 0 && refDiv > 0) ? (refDiv * freqInfo.periodsPerYear / price) * 100 : 0;

                let hasHit = false;
                exactEvents.forEach(ev => {
                    const exDt = parseLocalDateOnly(ev.ex);
                    const payDt = parseLocalDateOnly(ev.pay);
                    const exInWin = !!(exDt && exDt >= today && exDt <= endDt);
                    const payInWin = !!(payDt && payDt >= today && payDt <= endDt);
                    if (!exInWin && !payInWin) return;

                    hasHit = true;
                    const rawEvDiv = Number(ev.div) || 0;
                    const isEstDiv = !(rawEvDiv > 0) && (refDiv > 0);
                    const perDiv = rawEvDiv > 0 ? rawEvDiv : (isEstDiv ? refDiv : 0);
                    const grossAmt = Math.round(perDiv * h.shares);
                    const evCompSum = (Number(ev.c54) || 0) + (Number(ev.cap) || 0) + (Number(ev.eq) || 0) + (Number(ev.int) || 0);
                    const hasStage2Comp = evCompSum > 0;
                    const evComp = hasStage2Comp
                        ? { hasData: true, c54: Number(ev.c54) || 0, cap: Number(ev.cap) || 0, eq: Number(ev.eq) || 0, int: Number(ev.int) || 0 }
                        : comp;

                    let nhiFee = 0;
                    let nhiMode = 'none'; // 'stage2' | 'stage2_exempt' | 'conservative' | 'none'
                    let stage2C54Pct = 0;
                    let stage2C54Amt = 0;
                    if (deductNhi && grossAmt > 0) {
                        if (hasStage2Comp) {
                            stage2C54Pct = Math.round(((Number(ev.c54) || 0) / evCompSum) * 1000) / 10;
                            stage2C54Amt = Math.round(grossAmt * ((Number(ev.c54) || 0) / evCompSum));
                            if (stage2C54Amt >= 20000) {
                                nhiFee = Math.round(stage2C54Amt * 0.0211);
                                nhiMode = 'stage2';
                            } else {
                                nhiFee = 0;
                                nhiMode = 'stage2_exempt';
                            }
                        } else if (grossAmt >= 20000) {
                            nhiFee = Math.round(grossAmt * 0.0211);
                            nhiMode = 'conservative';
                        }
                    }

                    const wireFee = (deductWire && grossAmt > 0) ? 10 : 0;
                    const netAmt = Math.max(0, grossAmt - nhiFee - wireFee);

                    const periodYield = (price > 0 && perDiv > 0) ? (perDiv / price) * 100 : 0;
                    const evAnnualYield = (price > 0 && perDiv > 0) ? (perDiv * freqInfo.periodsPerYear / price) * 100 : refAnnualYield;

                    const primaryDt = exInWin ? exDt : payDt;
                    const primaryDiffDays = Math.round((primaryDt - today) / 86400000);

                    unifiedEvents.push({
                        code, name, freqBadge: freqInfo.badgeText, shares: h.shares,
                        exDateStr: ev.ex || '',
                        payDateStr: ev.pay || '',
                        primaryDiffDays,
                        perDiv, isEstDiv, grossAmt, nhiFee, wireFee, netAmt,
                        nhiMode, stage2C54Pct, stage2C54Amt,
                        periodYield, annualYield: evAnnualYield, comp: evComp
                    });
                });

                if (!hasHit && uniqMonths.length > 0) {
                    const hitCur = uniqMonths.includes(curMonth);
                    const hitNext = uniqMonths.includes(nextMonth);
                    if (hitCur || hitNext) {
                        pendingList.push({
                            code, name,
                            freqBadge: freqInfo.badgeText,
                            estMonth: hitCur ? curMonth : nextMonth,
                            refAnnualYield
                        });
                    }
                }
            });

            unifiedEvents.sort((a, b) => a.primaryDiffDays - b.primaryDiffDays || a.code.localeCompare(b.code));
            window.__HUB_DIV_EVENTS_SNAPSHOT = unifiedEvents.slice();
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.refresh === 'function') {
                window.HeroTickerEngine.refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
            }

            const totalNet = unifiedEvents.reduce((s, r) => s + r.netAmt, 0);
            const totalNhi = unifiedEvents.reduce((s, r) => s + r.nhiFee, 0);
            const totalWire = unifiedEvents.reduce((s, r) => s + r.wireFee, 0);

            // 更新標題列精簡總額膠囊
            const sumLblEl = document.getElementById('kpiDivCalSumLbl');
            const netTotEl = document.getElementById('kpiDivCalNetTotal');
            const inlineSumEl = document.getElementById('kpiDivCalInlineSum');
            if (sumLblEl) sumLblEl.textContent = `${activePlanLabel ? activePlanLabel + ' · ' : ''}未來 ${winDays} 天實領（${unifiedEvents.length} 筆）`;
            if (netTotEl) netTotEl.textContent = `$${totalNet.toLocaleString()}`;
            if (inlineSumEl) {
                const feeNotes = [];
                if (totalNhi > 0) feeNotes.push(`健保 -$${totalNhi.toLocaleString()}`);
                if (totalWire > 0) feeNotes.push(`匯費 -$${totalWire.toLocaleString()}`);
                inlineSumEl.title = feeNotes.length > 0 ? `已扣除：${feeNotes.join(' · ')}` : '未扣除匯費與二代健保';
            }

            const getLastBuyDate = (exDt) => {
                if (window.FlowTwseCalendar) return window.FlowTwseCalendar.getPrevTradingDay(exDt);
                const lb = new Date(exDt.getTime() - 86400000);
                if (lb.getDay() === 0) lb.setDate(lb.getDate() - 2);
                else if (lb.getDay() === 6) lb.setDate(lb.getDate() - 1);
                return lb;
            };
            const formatLocalYmd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

            // 4. 全市場今日／近 7 日最後買進 & 除息 & 領息雷達資料彙整
            const mktTodayLastBuy = [], mktWeekLastBuy = [], mktTodayEx = [], mktTodayPay = [], mktWeekEx = [], mktWeekPay = [];
            const allCalCodes = new Set([...Object.keys(staticCalItems), ...Object.keys(fmCache)]);
            allCalCodes.forEach(rawCode => {
                const code = String(rawCode || '').trim().toUpperCase();
                if (!/^00[0-9A-Z]{2,6}$/.test(code)) return;
                const staticEntry = staticCalItems[code] || {};
                const fmEntry = fmCache[code] || {};
                const catInfo = scaleCatalog[code] || {};
                const latestItem = latestScaleItems[code] || {};
                const closeEntry = closeCache[code] || {};
                const name = resolveEtfChineseName(code, '', staticEntry, catInfo, latestItem, closeEntry);
                const closePx = Number(closeEntry.price) > 0 ? Number(closeEntry.price) : 0;
                const rScale = Number(latestItem.scale) || 0;
                const rShares = Number(latestItem.shares ?? latestItem.units) || 0;
                const rRawNav = (rScale > 0 && rShares > 0) ? (rScale / rShares) : 0;
                const price = closePx || Number(latestItem.price || latestItem.nav || 0) || rRawNav || 0;

                const evMap = new Map();
                (Array.isArray(staticEntry.events) ? staticEntry.events : []).forEach(e => { if (e && e.ex) evMap.set(e.ex, { ...e }); });
                (Array.isArray(fmEntry.events) ? fmEntry.events : []).forEach(e => {
                    if (!e || !e.ex) return;
                    evMap.set(e.ex, { ...(evMap.get(e.ex) || {}), ...e });
                });
                const evs = Array.from(evMap.values());
                const uniqM = Array.from(new Set(evs.slice(0, 12).map(e => Number(String(e.ex).slice(5, 7))).filter(m => m >= 1 && m <= 12))).sort((a, b) => a - b);
                const freqInfo = buildFreqBadgeInfo(uniqM, catInfo);
                const isHeld = activeCodeSet.has(code);

                const radarSortedEvs = [...evs].sort((a, b) => String(b.ex || '').localeCompare(String(a.ex || '')));
                const radarLastPos = radarSortedEvs.find(x => Number(x.div) > 0);
                const radarRefDiv = radarLastPos ? Number(radarLastPos.div) : 0;
                evs.forEach(ev => {
                    const rawD = Number(ev.div) || 0;
                    const isEst = !(rawD > 0) && (radarRefDiv > 0);
                    const perDiv = rawD > 0 ? rawD : (isEst ? radarRefDiv : 0);
                    const annY = (price > 0 && perDiv > 0) ? (perDiv * freqInfo.periodsPerYear / price) * 100 : 0;
                    const exDt = parseLocalDateOnly(ev.ex);
                    const rawLbStr = ev.lastBuy || ev.last_buy || '';
                    const parsedRawLb = rawLbStr ? parseLocalDateOnly(rawLbStr) : null;
                    const lbDt = parsedRawLb
                        ? (window.FlowTwseCalendar ? window.FlowTwseCalendar.adjustToPrevTradingDay(parsedRawLb) : parsedRawLb)
                        : (exDt ? getLastBuyDate(exDt) : null);
                    if (lbDt && lbDt >= today && lbDt <= weekEndDt) {
                        const diff = Math.round((lbDt - today) / 86400000);
                        const lbDateStr = formatLocalYmd(lbDt);
                        const item = { code, name, freqLabel: freqInfo.freqLabel, dateStr: lbDateStr, exDateStr: ev.ex || '', diff, perDiv, isEst, annY, isHeld };
                        if (diff === 0) mktTodayLastBuy.push(item);
                        mktWeekLastBuy.push(item);
                    }
                    if (exDt && exDt >= today && exDt <= weekEndDt) {
                        const diff = Math.round((exDt - today) / 86400000);
                        const item = { code, name, freqLabel: freqInfo.freqLabel, dateStr: ev.ex, diff, perDiv, isEst, annY, isHeld };
                        if (diff === 0) mktTodayEx.push(item);
                        mktWeekEx.push(item);
                    }
                    const payDt = parseLocalDateOnly(ev.pay);
                    if (payDt && payDt >= today && payDt <= weekEndDt) {
                        const diff = Math.round((payDt - today) / 86400000);
                        const item = { code, name, freqLabel: freqInfo.freqLabel, dateStr: ev.pay, diff, perDiv, isEst, annY, isHeld };
                        if (diff === 0) mktTodayPay.push(item);
                        mktWeekPay.push(item);
                    }
                });
            });

            const sortRadar = (arr) => arr.sort((a, b) => (b.isHeld - a.isHeld) || (a.diff - b.diff) || (b.annY - a.annY) || a.code.localeCompare(b.code));
            sortRadar(mktTodayLastBuy); sortRadar(mktWeekLastBuy);
            sortRadar(mktTodayEx); sortRadar(mktTodayPay); sortRadar(mktWeekEx); sortRadar(mktWeekPay);

            const hasAnyToday = (mktTodayLastBuy.length + mktTodayEx.length + mktTodayPay.length) > 0;
            const effectiveScope = (_etfRadarScope === 'auto') ? (hasAnyToday ? 'today' : 'week') : _etfRadarScope;
            const autoFallbackNote = (_etfRadarScope === 'auto' && !hasAnyToday) ? '今日全市場無最後買進／除息／領息，自動顯示未來 7 天' : '';

            const lastBuyRadarList = effectiveScope === 'today' ? mktTodayLastBuy : mktWeekLastBuy;
            const exRadarList = effectiveScope === 'today' ? mktTodayEx : mktWeekEx;
            const payRadarList = effectiveScope === 'today' ? mktTodayPay : mktWeekPay;
            const activeRadarList = _etfRadarTab === 'lastbuy' ? lastBuyRadarList : (_etfRadarTab === 'pay' ? payRadarList : exRadarList);
            const scopePrefix = effectiveScope === 'today' ? '今日' : '近7日';

            const buildCdBox = (stageLabel, dateStr, mode) => {
                const dt = parseLocalDateOnly(dateStr);
                if (!dt) {
                    return `
                        <div class="etf-divcal-cd-box cd-done">
                            <span class="etf-divcal-cd-stage">${stageLabel}</span>
                            <span class="etf-divcal-cd-num">待公告</span>
                            <span class="etf-divcal-cd-date mono">--/--</span>
                        </div>
                    `;
                }
                const diff = Math.round((dt - today) / 86400000);
                const md = dateStr.slice(5).replace('-', '/');
                let cls = mode === 'ex' ? 'cd-ex' : 'cd-pay';
                let lbl = stageLabel;
                let numTxt = `D-${diff}`;
                let dateTxt = md;

                if (diff < 0) {
                    cls = 'cd-done';
                    numTxt = mode === 'ex' ? '已除息' : '已入帳';
                } else if (diff === 0) {
                    cls = 'cd-today';
                    numTxt = '今日';
                } else if (mode === 'ex') {
                    const lbDt = getLastBuyDate(dt);
                    const tdToEx = window.FlowTwseCalendar
                        ? window.FlowTwseCalendar.countTradingDaysBetween(today, dt)
                        : (() => {
                            let c = 0;
                            for (let cur = new Date(today.getTime() + 86400000); cur <= dt; cur.setDate(cur.getDate() + 1)) {
                                const dw = cur.getDay();
                                if (dw !== 0 && dw !== 6) c++;
                            }
                            return c;
                        })();
                    if (lbDt && today.getTime() === lbDt.getTime()) {
                        cls = 'cd-lastbuy';
                        lbl = '今日末買';
                        numTxt = `D-${diff}`;
                        const wkNames = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
                        dateTxt = (diff === 1 ? '明 ' : `${wkNames[dt.getDay()]} `) + md;
                    } else if (lbDt && today.getTime() > lbDt.getTime()) {
                        cls = 'cd-soon';
                        lbl = '休市待除息';
                        numTxt = `D-${diff}`;
                        const wkNames = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
                        dateTxt = `${wkNames[dt.getDay()]} ${md}`;
                    } else if (tdToEx >= 2 && tdToEx <= 5) {
                        cls = 'cd-lastbuy-soon';
                        lbl = '最後買進';
                        numTxt = `D-${diff}`;
                        dateTxt = md;
                    } else if (diff <= 7) {
                        cls = 'cd-soon';
                    }
                } else if (diff <= 7) {
                    cls = 'cd-soon';
                }
                return `
                    <div class="etf-divcal-cd-box ${cls}">
                        <span class="etf-divcal-cd-stage">${lbl}</span>
                        <span class="etf-divcal-cd-num mono">${numTxt}</span>
                        <span class="etf-divcal-cd-date mono">${dateTxt}</span>
                    </div>
                `;
            };

            const renderCard = (r, idx) => {
                const exBoxHtml = buildCdBox('除息倒數', r.exDateStr, 'ex');
                const payDtObj = parseLocalDateOnly(r.payDateStr);
                const payDiffDays = payDtObj ? Math.round((payDtObj.getTime() - today.getTime()) / 86400000) : null;
                const isPayToday = (payDiffDays === 0);
                const isPayFuture = (payDiffDays !== null && payDiffDays > 0);
                const cardFwId = `fw_${String(r.code || idx).replace(/[^A-Za-z0-9_]/g, '')}_${idx}`;

                let payBoxHtml = '';
                if (isPayToday) {
                    const mdPay = r.payDateStr ? r.payDateStr.slice(5).replace('-', '/') : '';
                    payBoxHtml = `
                        <div class="etf-divcal-cd-box cd-pay-today">
                            <span class="etf-divcal-cd-stage">領息日</span>
                            <span class="etf-divcal-cd-num">🎉 今日領息</span>
                            <span class="etf-divcal-cd-date mono">${mdPay}</span>
                        </div>
                    `;
                } else {
                    payBoxHtml = buildCdBox('領息倒數', r.payDateStr, 'pay');
                }

                let liveCdHtml = '';
                if (isPayToday) {
                    liveCdHtml = `
                        <div class="etf-divcal-live-cd is-pay-today">
                            <span>✨ 股息入帳日快樂！</span>
                            <button type="button" class="etf-fw-toggle-btn" data-fw-toggle="${cardFwId}" title="暫停煙火" aria-label="暫停或重播煙火">⏸</button>
                        </div>
                    `;
                } else if (isPayFuture && r.payDateStr) {
                    liveCdHtml = `<div class="etf-divcal-live-cd mono" data-pay-target="${r.payDateStr}">⏱ 計算中...</div>`;
                }

                const payColHtml = `
                    <div class="etf-divcal-pay-col">
                        ${payBoxHtml}
                        ${liveCdHtml}
                    </div>
                `;

                const deductParts = [];
                if (r.nhiMode === 'stage2') {
                    deductParts.push(`二階54C ${r.stage2C54Pct}% 健保 -$${r.nhiFee.toLocaleString()}`);
                } else if (r.nhiMode === 'stage2_exempt') {
                    deductParts.push(`二階54C ${r.stage2C54Pct}% 免扣健保`);
                } else if (r.nhiMode === 'conservative' && r.nhiFee > 0) {
                    deductParts.push(`保守全額健保 -$${r.nhiFee.toLocaleString()}`);
                }
                if (r.wireFee > 0) deductParts.push(`匯費 -$${r.wireFee}`);

                const deductHtml = deductParts.length > 0
                    ? `<span class="etf-divcal-deduct-note mono">原 $${r.grossAmt.toLocaleString()}（${deductParts.join(' · ')}）</span>`
                    : (r.grossAmt === 0 ? '<span class="etf-divcal-deduct-note">單期金額待公告</span>' : '');

                const yieldHtml = r.annualYield > 0
                    ? `<span class="etf-divcal-yield-txt mono">年化 ${r.annualYield.toFixed(2)}%${r.periodYield > 0 ? ' · 當期 ' + r.periodYield.toFixed(2) + '%' : ''}</span>`
                    : '';

                let zcStripHtml = '';
                try {
                    let zcCache = window.__HUB_ZERO_COST_CACHE;
                    if (!zcCache && window.__HUB_LAST_PRELOADED_VALUES && typeof window.computeHubZeroCostMap === 'function') {
                        const pv = window.__HUB_LAST_PRELOADED_VALUES;
                        const p07 = typeof pv.sys07 === 'string' ? JSON.parse(pv.sys07) : pv.sys07;
                        const p08 = typeof pv.sys08 === 'string' ? JSON.parse(pv.sys08) : pv.sys08;
                        zcCache = window.__HUB_ZERO_COST_CACHE = window.computeHubZeroCostMap(p07, p08);
                    }
                    const zcCode = String(r.code || '').trim().toUpperCase();
                    const zc = zcCache && zcCache.byCode ? zcCache.byCode[zcCode] : null;
                    if (zc && zc.avgCost > 0) {
                        const fb = String(r.freqBadge || '');
                        const freqMult = fb.includes('雙月配') ? 6 : (fb.includes('月配') ? 12 : (fb.includes('季配') ? 4 : (fb.includes('半年配') ? 2 : (fb.includes('年配') ? 1 : 4))));
                        const estAnn = zc.estAnnualDiv > 0 ? zc.estAnnualDiv : (r.perDiv > 0 ? r.perDiv * freqMult : 0);
                        const estPer = zc.estPeriodDiv > 0 ? zc.estPeriodDiv : (estAnn > 0 ? estAnn / freqMult : 0);
                        const yoc = (zc.avgCost > 0 && estAnn > 0) ? (estAnn / zc.avgCost * 100) : 0;
                        const yrs = zc.isZeroCost ? 0 : (estAnn > 0 ? zc.remPerShare / estAnn : null);
                        const pds = zc.isZeroCost ? 0 : (estPer > 0 ? Math.ceil(zc.remPerShare / estPer) : null);
                        const modeLbl = zc.estAnnualDiv > 0 ? (zc.divModeLabel || '近1年') : '當期年化';
                        const barW = Math.min(100, Math.max(0, zc.paybackPct));
                        const divInfoPart = estAnn > 0
                            ? `<span class="mono" style="color:#21613e;">${modeLbl}息 $${estAnn.toFixed(2)} (殖利率 ${yoc.toFixed(1)}%)</span>`
                            : '';
                        const etaPart = zc.isZeroCost
                            ? '<span class="etf-divcal-zc-eta">🏆 已達成零成本</span>'
                            : (yrs !== null ? `<span class="etf-divcal-zc-eta mono">剩 $${zc.remPerShare.toFixed(2)} · 預估 ${yrs.toFixed(1)} 年${pds ? ' (' + pds + '期)' : ''} 歸零</span>` : `<span class="mono">剩餘成本 $${zc.remPerShare.toFixed(2)}</span>`);
                        zcStripHtml = `
                            <div class="etf-divcal-zc-strip" title="原始均價 $${zc.avgCost.toFixed(2)} · 累計已領 $${zc.recPerShare.toFixed(2)}/股 · 連動 SYS_08 口徑：${modeLbl}${zc.taxMode === 'net' ? '(稅後)' : '(稅前)'}">
                                <div class="etf-divcal-zc-bar"><div class="etf-divcal-zc-bar-fill ${zc.isZeroCost ? 'is-done' : ''}" style="width:${barW.toFixed(1)}%;"></div></div>
                                <div class="etf-divcal-zc-txt">
                                    <span>零成本 <strong class="etf-divcal-zc-pct ${zc.isZeroCost ? 'is-done' : ''} mono">${zc.paybackPct.toFixed(1)}%</strong></span>
                                    ${divInfoPart}
                                    ${etaPart}
                                </div>
                            </div>`;
                    }
                } catch (e) {}

                return `
                    <div class="etf-divcal-card ${isPayToday ? 'is-pay-today-card' : ''}" ${isPayToday ? `data-fw-card-id="${cardFwId}"` : ''} style="animation-delay:${Math.min(idx * 35, 220)}ms;">
                        ${isPayToday ? `<canvas class="etf-divcal-fw-canvas" data-fw-canvas="${cardFwId}" aria-hidden="true"></canvas>` : ''}
                        <div class="etf-divcal-card-main">
                            ${exBoxHtml}
                            <div class="etf-divcal-mid">
                                <div class="etf-divcal-info">
                                    <div class="etf-divcal-row-top">
                                        <span class="etf-divcal-code mono">${r.code}</span>
                                        ${r.name ? `<span class="etf-divcal-name">${r.name}</span>` : ''}
                                        <span class="etf-divcal-freq-pill">${r.freqBadge}</span>
                                        ${r.isEstDiv ? '<span class="etf-divcal-est-pill" title="當期官方金額尚未入庫，暫依上一期配息預估">依上期預估</span>' : ''}
                                    </div>
                                    <div class="etf-divcal-row-bot">
                                        <span class="etf-divcal-shares mono">${Math.round(r.shares).toLocaleString()} 股</span>${(() => {
                                            if (window.FlowHubTdccPr) {
                                                window.FlowHubTdccPr.ensureLoaded(() => { if (typeof renderEtfDivCalendar === 'function') renderEtfDivCalendar(); });
                                                const pi = window.FlowHubTdccPr.computePr(r.code, r.shares);
                                                if (pi && pi.pr !== null) {
                                                    const lots = (r.shares / 1000).toFixed(1).replace(/\.0$/, '');
                                                    return `<span class="mono" style="display:inline-flex;align-items:center;padding:1px 6px;border-radius:999px;background:rgba(251,191,36,0.22);border:1px solid rgba(217,119,6,0.45);color:#92400e;font-size:10.5px;font-weight:800;line-height:1.35;" title="集保 TDCC 持股位階（${pi.tdccDate || '最新'}）：持有 ${lots} 張落在 ${pi.tierShort}，贏過 ${pi.pr.toFixed(2)}% 受益人">PR ${pi.pr.toFixed(1)}</span>`;
                                                }
                                            }
                                            return '';
                                        })()}
                                        <span class="etf-divcal-per-share mono">單股 ${(() => { const n = Math.abs(Number(r.perDiv)); const s4 = n.toFixed(4); return (Number(r.perDiv) < 0 ? '-$' : '$') + (s4.endsWith('0') ? n.toFixed(3) : s4); })()}</span>
                                        ${deductHtml}
                                    </div>
                                </div>
                                <div class="etf-divcal-amt-box">
                                    <span class="etf-divcal-amt-lbl">預估實領</span>
                                    <span class="etf-divcal-amt mono">$${r.netAmt.toLocaleString()}</span>
                                    ${yieldHtml}
                                </div>
                            </div>
                            ${payColHtml}
                        </div>
                        ${zcStripHtml}
                    </div>
                `;
            };

            // 計算所有即將配息標的之「總額加權」單一總合血條
            let aggW = 0, aggC54 = 0, aggCap = 0, aggEq = 0, aggInt = 0;
            unifiedEvents.forEach(r => {
                if (r.comp && r.comp.hasData) {
                    const s = r.comp.c54 + r.comp.cap + r.comp.eq + r.comp.int;
                    if (s > 0) {
                        const w = r.grossAmt > 0 ? r.grossAmt : 1;
                        aggW += w;
                        aggC54 += w * (r.comp.c54 / s);
                        aggCap += w * (r.comp.cap / s);
                        aggEq  += w * (r.comp.eq / s);
                        aggInt += w * (r.comp.int / s);
                    }
                }
            });

            let totalCompBarHtml = '';
            if (unifiedEvents.length > 0) {
                let leftCompHtml = '<span>總配息組成待補齊</span>';
                let segsHtml = '';
                let barTip = '總配息組成待補齊';
                if (aggW > 0) {
                    const p54 = Math.round((aggC54 / aggW) * 100);
                    const pCap = Math.round((aggCap / aggW) * 100);
                    const pEq = Math.round((aggEq / aggW) * 100);
                    const pInt = Math.max(0, 100 - p54 - pCap - pEq);
                    const spans = [];
                    const tips = [];
                    if (p54 > 0) { spans.push(`<span class="etf-divcal-c-c54">股利 ${p54}%</span>`); tips.push(`股利 ${p54}%`); }
                    if (pCap > 0) { spans.push(`<span class="etf-divcal-c-cap">資本 ${pCap}%</span>`); tips.push(`資本 ${pCap}%`); }
                    if (pEq > 0) { spans.push(`<span class="etf-divcal-c-eq">平準 ${pEq}%</span>`); tips.push(`平準 ${pEq}%`); }
                    if (pInt > 0) { spans.push(`<span class="etf-divcal-c-int">債息 ${pInt}%</span>`); tips.push(`債息 ${pInt}%`); }
                    leftCompHtml = `<span class="etf-divcal-comp-nums"><span>總額配息組成：</span>${spans.join('')}</span>`;
                    barTip = tips.join(' · ');
                    segsHtml = `
                        ${p54 > 0 ? `<div class="etf-divcal-comp-seg-c54" style="width:${p54}%"></div>` : ''}
                        ${pCap > 0 ? `<div class="etf-divcal-comp-seg-cap" style="width:${pCap}%"></div>` : ''}
                        ${pEq > 0 ? `<div class="etf-divcal-comp-seg-eq" style="width:${pEq}%"></div>` : ''}
                        ${pInt > 0 ? `<div class="etf-divcal-comp-seg-int" style="width:${pInt}%"></div>` : ''}
                    `;
                }
                totalCompBarHtml = `
                    <div class="etf-divcal-total-bar-box">
                        <div class="etf-divcal-bar-labels">
                            ${leftCompHtml}
                            <span class="mono" style="color:#21613e;">合計 ${unifiedEvents.length} 筆 · 預估實領 <span class="etf-divcal-amt" style="font-size:12.5px;">$${totalNet.toLocaleString()}</span></span>
                        </div>
                        <div class="etf-divcal-comp-bar" title="${barTip}">
                            <div class="etf-divcal-comp-bar-inner">${segsHtml}</div>
                        </div>
                    </div>
                `;
            }

            const pendingHtml = pendingList.length > 0
                ? `<div class="etf-divcal-pending">
                    <span><i class="fa-regular fa-clock"></i> 本月／下月預計配息（待公告）：</span>
                    ${pendingList.map(p => `<span class="etf-divcal-pending-pill">${p.code}${p.name ? ' ' + p.name : ''}（${p.freqBadge} · 預計 ${p.estMonth} 月${p.refAnnualYield > 0 ? ' · 參考年化 ' + p.refAnnualYield.toFixed(1) + '%' : ''}）</span>`).join('')}
                </div>`
                : '';

            const radarHtml = `
                <div class="etf-divcal-radar">
                    <div class="etf-divcal-radar-head">
                        <div class="etf-divcal-radar-tabs">
                            <button type="button" class="etf-divcal-radar-tab tab-lastbuy ${_etfRadarTab === 'lastbuy' ? 'active' : ''}" onclick="setEtfRadarTab('lastbuy')">最後買進 (${lastBuyRadarList.length})</button>
                            <button type="button" class="etf-divcal-radar-tab ${_etfRadarTab === 'ex' ? 'active' : ''}" onclick="setEtfRadarTab('ex')">除息 (${exRadarList.length})</button>
                            <button type="button" class="etf-divcal-radar-tab ${_etfRadarTab === 'pay' ? 'active' : ''}" onclick="setEtfRadarTab('pay')">領息 (${payRadarList.length})</button>
                        </div>
                        <div class="etf-divcal-radar-scope" role="group" aria-label="全市場雷達區間">
                            <button type="button" class="etf-divcal-radar-scope-btn ${effectiveScope === 'today' ? 'active' : ''}" onclick="setEtfRadarScope('today')">今日</button>
                            <button type="button" class="etf-divcal-radar-scope-btn ${effectiveScope === 'week' ? 'active' : ''}" onclick="setEtfRadarScope('week')">近7天</button>
                        </div>
                    </div>
                    ${autoFallbackNote ? `<div class="etf-divcal-radar-hint"><i class="fa-solid fa-circle-info"></i> ${autoFallbackNote}</div>` : ''}
                    <div class="etf-divcal-radar-list">
                        ${activeRadarList.length > 0 ? activeRadarList.map(m => {
                            const md = m.dateStr ? m.dateStr.slice(5).replace('-', '/') : '--/--';
                            const exMd = m.exDateStr ? m.exDateStr.slice(5).replace('-', '/') : '';
                            const isLbToday = _etfRadarTab === 'lastbuy' && m.diff === 0;
                            const dtLabel = _etfRadarTab === 'lastbuy'
                                ? (m.diff === 0 ? `今日末買${exMd ? ' · ' + exMd + '除' : ''}` : `D-${m.diff} · ${md}買${exMd ? '（' + exMd + '除）' : ''}`)
                                : `${m.diff === 0 ? '今日' : 'D-' + m.diff} · ${md}`;
                            return `
                            <div class="etf-divcal-radar-item ${m.isHeld ? 'is-held' : ''}">
                                <div class="etf-divcal-radar-left">
                                    <div class="etf-divcal-radar-title">
                                        <span class="mono">${m.code}</span>
                                        <span>${m.name || ''}</span>
                                        ${m.isHeld ? '<span class="etf-divcal-held-tag">持股</span>' : ''}
                                    </div>
                                    <div class="etf-divcal-radar-sub">${m.freqLabel}${m.annY > 0 ? ' · 年化 ' + m.annY.toFixed(1) + '%' : ''}</div>
                                </div>
                                <div class="etf-divcal-radar-right">
                                    <span class="etf-divcal-radar-div mono">${m.perDiv > 0 ? (m.isEst ? '預 $' : '$') + (m.perDiv.toFixed(4).endsWith('0') ? m.perDiv.toFixed(3) : m.perDiv.toFixed(4)) : '--'}</span>
                                    <span class="etf-divcal-radar-dt mono ${isLbToday ? 'is-lastbuy-today' : ''}">${dtLabel}</span>
                                </div>
                            </div>
                        `;
                        }).join('') : `<div class="etf-divcal-empty">${scopePrefix}全市場無${_etfRadarTab === 'lastbuy' ? '最後買進' : (_etfRadarTab === 'pay' ? '領息' : '除息')} ETF</div>`}
                    </div>
                </div>
            `;

            body.innerHTML = `
                <div class="etf-divcal-split">
                    <div class="etf-divcal-left">
                        <div class="etf-divcal-list">
                            ${unifiedEvents.length > 0 ? unifiedEvents.map((r, i) => renderCard(r, i)).join('') : `<div class="etf-divcal-empty">未來 ${winDays} 天內暫無已公告之持股除息或領息事件</div>`}
                        </div>
                        ${totalCompBarHtml}
                        ${pendingHtml}
                    </div>
                    ${radarHtml}
                </div>
            `;

            if (window.HubEtfDivCountdownEngine && typeof window.HubEtfDivCountdownEngine.refresh === 'function') {
                window.HubEtfDivCountdownEngine.refresh();
            }
            if (window.HubEtfDivFireworksEngine && typeof window.HubEtfDivFireworksEngine.mountAll === 'function') {
                window.HubEtfDivFireworksEngine.mountAll();
            }
        }

        // ===== 全站單一秒數倒數引擎（ETF 領息倒數，背景分頁自動暫停） =====
        window.HubEtfDivCountdownEngine = (function () {
            let timerId = null;

            function parseTargetLocalMidnight(iso) {
                const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
                if (!m) return null;
                return new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), 0, 0, 0, 0);
            }

            function tick() {
                const nodes = document.querySelectorAll('#kpiEtfDivCalBody [data-pay-target]');
                if (!nodes || nodes.length === 0) {
                    stop();
                    return;
                }
                const nowMs = Date.now();
                nodes.forEach(el => {
                    const targetDt = parseTargetLocalMidnight(el.getAttribute('data-pay-target'));
                    if (!targetDt) return;
                    const diffMs = targetDt.getTime() - nowMs;
                    if (diffMs <= 0) {
                        el.textContent = '🎉 今日領息';
                        return;
                    }
                    const totalSec = Math.floor(diffMs / 1000);
                    const days = Math.floor(totalSec / 86400);
                    const hrs = String(Math.floor((totalSec % 86400) / 3600)).padStart(2, '0');
                    const mins = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
                    const secs = String(totalSec % 60).padStart(2, '0');
                    el.textContent = days >= 1
                        ? `⏱ ${days}天 ${hrs}:${mins}:${secs}`
                        : `⏱ ${hrs}:${mins}:${secs}`;
                });
            }

            function start() {
                if (document.visibilityState === 'hidden') return;
                tick();
                const nodes = document.querySelectorAll('#kpiEtfDivCalBody [data-pay-target]');
                if (!nodes || nodes.length === 0) return;
                if (!timerId) {
                    timerId = setInterval(tick, 1000);
                }
            }

            function stop() {
                if (timerId) {
                    clearInterval(timerId);
                    timerId = null;
                }
            }

            function refresh() {
                stop();
                start();
            }

            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') stop();
                else start();
            });

            return { refresh, tick, start, stop };
        })();

        // ===== 領息當日 (D-0) 卡片內莫蘭迪／香檳金小煙火引擎 =====
        window.HubEtfDivFireworksEngine = (function () {
            const PALETTE = ['#d4a84f', '#e5c478', '#c88b7a', '#8aa897', '#d8a4ae', '#b99d7a'];
            const controllers = new Map();
            let visBound = false;

            function prefersReducedMotion() {
                try {
                    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
                } catch (e) {
                    return false;
                }
            }

            function destroyAll() {
                controllers.forEach(ctrl => ctrl.destroy());
                controllers.clear();
            }

            function createCardController(cardEl, canvasEl, toggleBtn) {
                const ctx = canvasEl.getContext('2d');
                let particles = [];
                let rafId = null;
                let burstTimer = null;
                let userPaused = prefersReducedMotion();
                let framesDrawn = 0;
                let destroyed = false;

                function syncCanvasSize() {
                    const w = Math.max(120, cardEl.clientWidth || 320);
                    const h = Math.max(60, cardEl.clientHeight || 88);
                    const dpr = Math.min(window.devicePixelRatio || 1, 2);
                    if (canvasEl.width !== Math.round(w * dpr) || canvasEl.height !== Math.round(h * dpr)) {
                        canvasEl.width = Math.round(w * dpr);
                        canvasEl.height = Math.round(h * dpr);
                    }
                    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                    return { w, h };
                }

                function spawnBurst(cxRatio, cyRatio) {
                    const { w, h } = syncCanvasSize();
                    const cx = w * (cxRatio !== undefined ? cxRatio : (0.16 + Math.random() * 0.68));
                    const cy = h * (cyRatio !== undefined ? cyRatio : (0.22 + Math.random() * 0.46));
                    const baseColor = PALETTE[Math.floor(Math.random() * PALETTE.length)];
                    const altColor = PALETTE[Math.floor(Math.random() * PALETTE.length)];
                    const count = 16 + Math.floor(Math.random() * 7);
                    for (let i = 0; i < count; i++) {
                        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
                        const speed = 0.65 + Math.random() * 1.45;
                        particles.push({
                            x: cx,
                            y: cy,
                            vx: Math.cos(angle) * speed,
                            vy: Math.sin(angle) * speed - 0.25,
                            radius: 1.3 + Math.random() * 1.3,
                            alpha: 0.88,
                            decay: 0.015 + Math.random() * 0.012,
                            color: (i % 3 === 0) ? altColor : baseColor
                        });
                    }
                }

                function scheduleNextBurst() {
                    if (burstTimer) clearTimeout(burstTimer);
                    if (destroyed || userPaused || document.visibilityState === 'hidden') return;
                    const delay = 3500 + Math.round(Math.random() * 1000);
                    burstTimer = setTimeout(() => {
                        if (destroyed || userPaused || document.visibilityState === 'hidden') return;
                        spawnBurst();
                        if (Math.random() > 0.45) {
                            setTimeout(() => {
                                if (!destroyed && !userPaused && document.visibilityState !== 'hidden') spawnBurst();
                            }, 280);
                        }
                        scheduleNextBurst();
                    }, delay);
                }

                function renderFrame() {
                    if (destroyed || userPaused || document.visibilityState === 'hidden') {
                        rafId = null;
                        return;
                    }
                    const { w, h } = syncCanvasSize();
                    ctx.clearRect(0, 0, w, h);
                    for (let i = particles.length - 1; i >= 0; i--) {
                        const pt = particles[i];
                        pt.x += pt.vx;
                        pt.y += pt.vy;
                        pt.vx *= 0.985;
                        pt.vy = pt.vy * 0.985 + 0.028;
                        pt.alpha -= pt.decay;
                        if (pt.alpha <= 0.02) {
                            particles.splice(i, 1);
                            continue;
                        }
                        ctx.globalAlpha = Math.max(0, Math.min(1, pt.alpha));
                        ctx.fillStyle = pt.color;
                        ctx.beginPath();
                        ctx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2);
                        ctx.fill();
                    }
                    ctx.globalAlpha = 1;
                    framesDrawn++;
                    canvasEl.dataset.fwFrames = String(framesDrawn);
                    canvasEl.dataset.fwParticles = String(particles.length);
                    rafId = requestAnimationFrame(renderFrame);
                }

                function updateBtnUi() {
                    canvasEl.dataset.fwState = userPaused ? 'paused' : 'running';
                    if (!toggleBtn) return;
                    toggleBtn.textContent = userPaused ? '▶' : '⏸';
                    toggleBtn.title = userPaused ? '重播煙火' : '暫停煙火';
                    toggleBtn.setAttribute('aria-pressed', userPaused ? 'true' : 'false');
                }

                function startLoop(withIntroWave) {
                    if (destroyed || userPaused || document.visibilityState === 'hidden') return;
                    if (withIntroWave) {
                        spawnBurst(0.28, 0.38);
                        spawnBurst(0.72, 0.35);
                    }
                    if (!rafId) rafId = requestAnimationFrame(renderFrame);
                    scheduleNextBurst();
                }

                function pauseLoop(clearCanvas) {
                    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
                    if (burstTimer) { clearTimeout(burstTimer); burstTimer = null; }
                    if (clearCanvas) {
                        particles = [];
                        const { w, h } = syncCanvasSize();
                        ctx.clearRect(0, 0, w, h);
                    }
                }

                function toggle() {
                    userPaused = !userPaused;
                    updateBtnUi();
                    if (userPaused) {
                        pauseLoop(true);
                    } else {
                        startLoop(true);
                    }
                }

                function onVisibility() {
                    if (destroyed || userPaused) return;
                    if (document.visibilityState === 'hidden') pauseLoop(false);
                    else startLoop(false);
                }

                function destroy() {
                    destroyed = true;
                    pauseLoop(true);
                }

                if (toggleBtn) {
                    toggleBtn.addEventListener('click', (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        toggle();
                    });
                }

                updateBtnUi();
                if (!userPaused) startLoop(true);
                return { toggle, onVisibility, destroy };
            }

            function mountAll() {
                destroyAll();
                if (!visBound) {
                    visBound = true;
                    document.addEventListener('visibilitychange', () => {
                        controllers.forEach(c => c.onVisibility());
                    });
                }
                const cards = document.querySelectorAll('#kpiEtfDivCalBody .etf-divcal-card[data-fw-card-id]');
                cards.forEach(cardEl => {
                    const id = cardEl.getAttribute('data-fw-card-id');
                    const canvasEl = cardEl.querySelector(`canvas[data-fw-canvas="${id}"]`);
                    const toggleBtn = cardEl.querySelector(`button[data-fw-toggle="${id}"]`);
                    if (canvasEl) {
                        controllers.set(id, createCardController(cardEl, canvasEl, toggleBtn));
                    }
                });
            }

            return { mountAll, destroyAll };
        })();

        document.addEventListener('DOMContentLoaded', () => {
            try {
                applyHealthKpiOrder();
                applyHealthKpiVisibility();
                ensureKpiSortControls();
            } catch (e) {}
        });

        function computeSys05TaxQuickSummary(sys05) {
            if (!sys05 || typeof sys05 !== 'object') return null;
            const store = (sys05.store && typeof sys05.store === 'object')
                ? sys05.store
                : ((sys05.taxDataStore && typeof sys05.taxDataStore === 'object') ? sys05.taxDataStore : sys05);
            const curYr = String(new Date().getFullYear());
            const yearKeys = Object.keys(store).filter(k => /^\d{4}$/.test(k) && store[k] && typeof store[k] === 'object').sort();
            if (yearKeys.length === 0) return null;

            const n = (v) => parseFloat(v) || 0;
            const hasYearActivity = (row) => {
                if (!row || typeof row !== 'object') return false;
                let customSum = 0;
                if (row.customIncomes && typeof row.customIncomes === 'object') {
                    Object.values(row.customIncomes).forEach(v => { customSum += n(v); });
                }
                return (n(row.salary) + n(row.spouse_salary) + n(row.dividend) + n(row.spouse_dividend) + n(row.interest) + n(row.spouse_interest) + customSum + n(row.withheld) + n(row.spouse_withheld)) > 0;
            };

            let targetYr = null;
            if (store[curYr] && hasYearActivity(store[curYr])) {
                targetYr = curYr;
            } else if (sys05.activeDiagYear && store[String(sys05.activeDiagYear)] && hasYearActivity(store[String(sys05.activeDiagYear)])) {
                targetYr = String(sys05.activeDiagYear);
            } else {
                const activeKeys = yearKeys.filter(k => hasYearActivity(store[k]));
                if (activeKeys.length === 0) return null;
                targetYr = activeKeys.includes(curYr) ? curYr : activeKeys[activeKeys.length - 1];
            }

            const d = store[targetYr];
            if (!d || typeof d !== 'object') return null;
            const yrNum = parseInt(targetYr, 10);
            const baseStartYr = parseInt(sys05.baseStartYear, 10) || yrNum;
            const isMarried = sys05.maritalStatus === 'married' || d.filingStatus === 'married' || d.isMarried === true;

            // 還原該年度稅制參數（含通膨校準，完全對齊 SYS_05）
            const p = Object.assign({
                baseYear: baseStartYr,
                basicLiving: 216000,
                exemption: 101000,
                stdSingle: 136000,
                stdMarried: 272000,
                salCap: 227000,
                amtThreshold: 7500000,
                b1: 610000,
                b2: 1380000,
                b3: 2770000,
                b4: 5190000
            }, d.taxParams || {});

            if (sys05.inflationMode === 'on') {
                const anchorYr = p.baseYear !== undefined ? p.baseYear : baseStartYr;
                const yDiff = Math.max(0, yrNum - anchorYr);
                const cpi = parseFloat(sys05.customCpi) || 1.5;
                if (yDiff > 0) {
                    const f = Math.pow(1 + cpi / 100, yDiff);
                    p.basicLiving = Math.round((p.basicLiving * f) / 1000) * 1000;
                    p.exemption = Math.round((p.exemption * f) / 1000) * 1000;
                    p.stdSingle = Math.round((p.stdSingle * f) / 1000) * 1000;
                    p.stdMarried = Math.round((p.stdMarried * f) / 1000) * 1000;
                    p.salCap = Math.round((p.salCap * f) / 1000) * 1000;
                    p.amtThreshold = Math.round((p.amtThreshold * f) / 10000) * 10000;
                    p.b1 = Math.round((p.b1 * f) / 10000) * 10000;
                    p.b2 = Math.round((p.b2 * f) / 10000) * 10000;
                    p.b3 = Math.round((p.b3 * f) / 10000) * 10000;
                    p.b4 = Math.round((p.b4 * f) / 10000) * 10000;
                }
            }

            const startAge = parseInt(sys05.startAge, 10) || 30;
            const spouseAgeDiff = parseInt(sys05.spouseAgeDiff, 10) || 0;
            const primaryAge = startAge + (yrNum - baseStartYr);
            const spouseAge = primaryAge + spouseAgeDiff;
            const seniorEx = Math.round(p.exemption * 1.5);
            const depsGen = Math.max(0, parseInt(d.dependents, 10) || 0);
            const depsSen = Math.max(0, parseInt(d.dependentsSenior, 10) || 0);
            const totalPeople = (isMarried ? 2 : 1) + depsGen + depsSen;

            const exemptionTotal = (primaryAge >= 70 ? seniorEx : p.exemption)
                + (isMarried ? (spouseAge >= 70 ? seniorEx : p.exemption) : 0)
                + (depsGen * p.exemption) + (depsSen * seniorEx);

            const pSal = Math.round(n(d.salary));
            const sSal = isMarried ? Math.round(n(d.spouse_salary)) : 0;
            const salDed = Math.round(Math.min(pSal, p.salCap)) + (isMarried ? Math.round(Math.min(sSal, p.salCap)) : 0);
            const totInterest = Math.round(n(d.interest)) + (isMarried ? Math.round(n(d.spouse_interest)) : 0);
            let domCustom = 0, divCustom = 0, overseasTotal = 0;
            const dynCols = Array.isArray(sys05.dynamicIncomeCols) ? sys05.dynamicIncomeCols : [];
            if (d.customIncomes && typeof d.customIncomes === 'object') {
                Object.entries(d.customIncomes).forEach(([cid, val]) => {
                    const colDef = dynCols.find(c => c && c.id === cid);
                    if (colDef && !isMarried && colDef.owner === 'spouse') return;
                    if (colDef && colDef.taxType === 'overseas') overseasTotal += Math.round(n(val));
                    else if (colDef && colDef.taxType === 'dividend') divCustom += Math.round(n(val));
                    else domCustom += Math.round(n(val));
                });
            }

            const totDividend = Math.round(n(d.dividend)) + (isMarried ? Math.round(n(d.spouse_dividend)) : 0) + divCustom;
            const grossIncome = pSal + sSal + totInterest + totDividend + domCustom;
            const stdDed = isMarried ? p.stdMarried : p.stdSingle;
            const generalDed = Math.max(stdDed, Math.round(n(d.itemizedDeduction)));
            const savingsDed = Math.min(totInterest, 270000);
            const otherDed = Math.round(n(d.otherDeduction) || n(d.specialDeduction));
            const basicLivingDiff = Math.max(0, (p.basicLiving * totalPeople) - (exemptionTotal + generalDed + savingsDed + otherDed));

            const calcProg = (netInc) => {
                if (netInc <= 0) return 0;
                const d2 = Math.round(p.b1 * 0.07);
                const d3 = Math.round(d2 + p.b2 * 0.08);
                const d4 = Math.round(d3 + p.b3 * 0.10);
                const d5 = Math.round(d4 + p.b4 * 0.10);
                if (netInc <= p.b1) return Math.round(netInc * 0.05);
                if (netInc <= p.b2) return Math.round(netInc * 0.12 - d2);
                if (netInc <= p.b3) return Math.round(netInc * 0.20 - d3);
                if (netInc <= p.b4) return Math.round(netInc * 0.30 - d4);
                return Math.round(netInc * 0.40 - d5);
            };

            const netWithDiv = Math.max(0, (grossIncome - salDed) - exemptionTotal - generalDed - savingsDed - basicLivingDiff - otherDed);
            const netNoDiv = Math.max(0, (grossIncome - totDividend - salDed) - exemptionTotal - generalDed - savingsDed - basicLivingDiff - otherDed);
            const countableOverseas = overseasTotal >= 1000000 ? overseasTotal : 0;

            // 軌道 A：股利合併 8.5% 抵減（上限 8 萬）
            const regTaxA = calcProg(netWithDiv);
            const divCreditA = Math.round(Math.min(totDividend * 0.085, 80000));
            const basicIncA = netWithDiv + countableOverseas;
            const amtDiffA = Math.max(0, (basicIncA > p.amtThreshold ? Math.round((basicIncA - p.amtThreshold) * 0.20) : 0) - Math.max(0, regTaxA - divCreditA));
            const realTaxA = (regTaxA - divCreditA) + amtDiffA;

            const calcBracketRate = (netInc) => {
                if (netInc <= 0) return 0;
                if (netInc <= p.b1) return 5;
                if (netInc <= p.b2) return 12;
                if (netInc <= p.b3) return 20;
                if (netInc <= p.b4) return 30;
                return 40;
            };

            const withheld = Math.round(n(d.withheld) + n(d.spouse_withheld));
            let estTax = regTaxA + amtDiffA;
            let divCredit = divCreditA;
            let credits = divCreditA + withheld;
            let realTax = realTaxA;
            let netDue = realTaxA - withheld; // 負數代表退稅、正數代表補稅
            let bracketRate = calcBracketRate(netWithDiv);

            // 軌道 B：股利 28% 分開計稅擇優
            if (totDividend > 0) {
                const regTaxB = calcProg(netNoDiv) + Math.round(totDividend * 0.28);
                const basicIncB = netNoDiv + totDividend + countableOverseas;
                const amtDiffB = Math.max(0, (basicIncB > p.amtThreshold ? Math.round((basicIncB - p.amtThreshold) * 0.20) : 0) - regTaxB);
                const realTaxB = regTaxB + amtDiffB;
                if (realTaxB < realTaxA) {
                    estTax = realTaxB;
                    divCredit = 0;
                    credits = withheld;
                    realTax = realTaxB;
                    netDue = realTaxB - withheld;
                    bracketRate = calcBracketRate(netNoDiv);
                }
            }

            const effectiveTaxRate = grossIncome > 0 ? (realTax / grossIncome) * 100 : 0;
            return {
                year: targetYr,
                grossIncome,
                estTax: Math.round(estTax),
                withheld: Math.round(withheld),
                divCredit: Math.round(divCredit),
                credits: Math.round(credits),
                netDue: Math.round(netDue),
                bracketRate,
                effectiveTaxRate
            };
        }

        function computeSys13GoalsQuickSummary(sys13) {
            if (!sys13 || !sys13.years || typeof sys13.years !== 'object') return null;
            const curYr = String(new Date().getFullYear());
            const yKeys = Object.keys(sys13.years).filter(y => sys13.years[y] && Array.isArray(sys13.years[y].items) && sys13.years[y].items.length > 0).sort();
            if (yKeys.length === 0) return null;
            const targetYr = (sys13.years[curYr] && Array.isArray(sys13.years[curYr].items) && sys13.years[curYr].items.length > 0) ? curYr : yKeys[yKeys.length - 1];
            const items = sys13.years[targetYr].items;
            let total = 0, excellentCount = 0, highCount = 0, highSum = 0, totalSum = 0;
            items.forEach(item => {
                if (!item || item.status === '暫停') return;
                total++;
                const prog = Math.max(0, Math.min(100, Number(item.progress) || 0));
                totalSum += prog;
                if (item.status === '優' || item.status === '佳') excellentCount++;
                if (item.priority === '高') {
                    highCount++;
                    highSum += prog;
                }
            });
            if (total === 0) return null;
            return {
                year: targetYr,
                total,
                excellentCount,
                highCount,
                highRate: highCount > 0 ? Math.round(highSum / highCount) : 0,
                avgRate: Math.round(totalSum / total)
            };
        }

        async function openSharedGasModal() {
            if (!isSessionVerifiedUnlocked()) {
                await showNotice('請先驗證身分並解鎖系統，再設定共享 GAS 報價代理網址。', '尚未解鎖', 'info');
                return;
            }
            const modal = document.getElementById('sharedGasProxyModal');
            const inp = document.getElementById('sharedGasUrlInput');
            if (!modal || !inp) return;
            let currentUrl = '';
            try {
                const rawShared = await readModuleDataFromStorage('shared_gas_proxy_url', MODULE_STORAGE_KEYS.shared_gas_proxy_url);
                if (typeof rawShared === 'string') currentUrl = rawShared.trim();
                else if (rawShared && typeof rawShared.url === 'string') currentUrl = rawShared.url.trim();
                if (!currentUrl) {
                    const rawLs = localStorage.getItem(MODULE_STORAGE_KEYS.shared_gas_proxy_url);
                    if (rawLs && rawLs.trim().startsWith('http')) currentUrl = rawLs.trim();
                }
                if (!currentUrl) {
                    const sys07 = await readModuleDataFromStorage('sys07', MODULE_STORAGE_KEYS.sys07);
                    const sys09 = await readModuleDataFromStorage('sys09', MODULE_STORAGE_KEYS.sys09);
                    currentUrl = (sys07 && sys07.customQuoteProxyUrl) || (sys09 && sys09.customQuoteProxyUrl) || '';
                }
                if (!currentUrl) currentUrl = DEFAULT_SHARED_GAS_PROXY_URL;
            } catch (e) { currentUrl = currentUrl || DEFAULT_SHARED_GAS_PROXY_URL; }
            inp.value = currentUrl;
            modal.classList.add('show');
        }

        function closeSharedGasModal() {
            const modal = document.getElementById('sharedGasProxyModal');
            if (modal) modal.classList.remove('show');
        }

        async function saveSharedGasUrlFromModal() {
            const inp = document.getElementById('sharedGasUrlInput');
            if (!inp) return;
            const url = inp.value.trim();
            if (url && !/^https?:\/\//i.test(url)) {
                await showNotice('請輸入有效的 http:// 或 https:// 網址（或留空改回原生直連模式）。', '網址格式不符', 'error');
                return;
            }
            try {
                try {
                    if (url) localStorage.setItem(MODULE_STORAGE_KEYS.shared_gas_proxy_url, url);
                    else localStorage.removeItem(MODULE_STORAGE_KEYS.shared_gas_proxy_url);
                } catch (e) {}
                await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.shared_gas_proxy_url, url), 800, null);
                const sys07 = await readModuleDataFromStorage('sys07', MODULE_STORAGE_KEYS.sys07);
                if (sys07 && typeof sys07 === 'object') {
                    sys07.customQuoteProxyUrl = url;
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys07, JSON.stringify(sys07)), 800, null);
                }
                const sys09 = await readModuleDataFromStorage('sys09', MODULE_STORAGE_KEYS.sys09);
                if (sys09 && typeof sys09 === 'object') {
                    sys09.customQuoteProxyUrl = url;
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys09, JSON.stringify(sys09)), 800, null);
                }
                await saveCurrentProfileSnapshot();
                broadcastDataUpdated('SHARED_GAS_URL');
                closeSharedGasModal();
                await showNotice(
                    url ? '✅ 已儲存共享 GAS 報價代理網址（同機所有使用者共用），並同步套用至中樞、SYS_07 與 SYS_09！' : '✅ 已清除自訂覆寫，將自動恢復使用系統內建預設 GAS 報價代理。',
                    '設定已同步',
                    'success'
                );
            } catch (e) {
                await showNotice('儲存共享 GAS 代理網址失敗：' + (e.message || e), '儲存失敗', 'error');
            }
        }

        function applyLockGuardUI() {
            const gridContainer = document.getElementById('systemGridContainer');
            const lockOverlay = document.getElementById('lockGuardOverlay');
            const lockBox = document.getElementById('lockGuardBox');
            const lockIcon = document.getElementById('lockGuardIcon');
            const lockTitle = document.getElementById('lockGuardTitle');
            const lockDesc = document.getElementById('lockGuardDesc');
            const primaryBtn = document.getElementById('lockGuardPrimaryBtn');
            const secondaryBtn = document.getElementById('lockGuardSecondaryBtn');
            const badgeTag = document.getElementById('profileBadgeTag');
            const gmbStatusEl = document.getElementById('gmbProfileStatus');
            if (!gridContainer || !lockOverlay) return;

            const isUnlocked = isSessionVerifiedUnlocked();

            if (!isUnlocked) {
                gridContainer.classList.add('system-grid-locked');
                lockOverlay.classList.add('active');
                if (lockBox) lockBox.classList.remove('is-backup-overdue');
                if (lockIcon) lockIcon.className = 'fa-solid fa-shield-halved lock-guard-icon';
                if (lockTitle) lockTitle.textContent = '進入系統前請先驗證身分與密碼';
                if (lockDesc) lockDesc.textContent = '為確保多帳號財務數據之安全與隱私隔離，進入系統前須先點選操作身分並完成密碼驗證，方可解鎖 18 大模組。';
                if (primaryBtn) {
                    primaryBtn.innerHTML = '<i class="fa-solid fa-user-check"></i> 立即選取身分並驗證進入';
                    primaryBtn.onclick = () => openProfileModal();
                }
                if (secondaryBtn) secondaryBtn.style.display = 'none';
            } else if (isMandatoryBackupLocked) {
                gridContainer.classList.add('system-grid-locked');
                lockOverlay.classList.add('active');
                if (lockBox) lockBox.classList.add('is-backup-overdue');
                if (lockIcon) lockIcon.className = 'fa-solid fa-file-shield lock-guard-icon';
                if (lockTitle) lockTitle.textContent = `已連續 ${mandatoryBackupLockDays} 天未備份，系統已強制鎖定`;
                if (lockDesc) lockDesc.textContent = `此帳號已有模組數據且距上次加密備份達 ${mandatoryBackupLockDays} 天（未備份異動 ${mandatoryBackupMutationCount} 次）。請先完成一次 AES-GCM 256-bit 加密備份，完成後系統將立即開放使用功能。`;
                if (primaryBtn) {
                    primaryBtn.innerHTML = '<i class="fa-solid fa-file-export"></i> 立即執行加密備份以解鎖系統';
                    primaryBtn.onclick = () => promptExportSingleProfile();
                }
                if (secondaryBtn) secondaryBtn.style.display = 'inline-flex';
                if (badgeTag) {
                    badgeTag.innerText = '需強制備份解鎖';
                    badgeTag.style.background = '#fde8e8';
                    badgeTag.style.color = '#a33535';
                }
                if (gmbStatusEl) {
                    gmbStatusEl.innerText = '需強制備份';
                    gmbStatusEl.style.background = '#fde8e8';
                    gmbStatusEl.style.color = '#a33535';
                }
            } else {
                gridContainer.classList.remove('system-grid-locked');
                lockOverlay.classList.remove('active');
                if (lockBox) lockBox.classList.remove('is-backup-overdue');
                if (badgeTag) {
                    badgeTag.innerText = '已驗證進入';
                    badgeTag.style.background = '#deeee3';
                    badgeTag.style.color = '#21613e';
                }
                if (gmbStatusEl) {
                    gmbStatusEl.innerText = '已驗證';
                    gmbStatusEl.style.background = '#deeee3';
                    gmbStatusEl.style.color = '#21613e';
                }
            }
        }

        function openMandatoryBackupLockModal(currentProfile, daysSinceExport, mutationCount) {
            const modal = document.getElementById('mandatoryBackupLockModal');
            if (!modal) return;
            const titleEl = document.getElementById('mandatoryLockModalTitle');
            const nameEl = document.getElementById('mandatoryLockProfileName');
            const lastEl = document.getElementById('mandatoryLockLastExport');
            const daysEl = document.getElementById('mandatoryLockDaysVal');
            const mutEl = document.getElementById('mandatoryLockMutationsVal');

            if (titleEl) titleEl.textContent = `已連續 ${daysSinceExport} 天未備份，系統已強制鎖定`;
            if (nameEl) {
                nameEl.textContent = currentProfile ? currentProfile.name : '--';
                nameEl.classList.toggle('is-temp-imported-name', isTempImportedProfile(currentProfile));
            }
            if (lastEl) {
                if (currentProfile && currentProfile.lastExportAt) {
                    const d = new Date(currentProfile.lastExportAt);
                    lastEl.textContent = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                } else {
                    lastEl.textContent = '尚未建立任何備份檔';
                }
            }
            if (daysEl) daysEl.textContent = `${daysSinceExport} 天（門檻 14 天）`;
            if (mutEl) mutEl.textContent = `${mutationCount} 次`;

            modal.classList.add('show');
        }

        function closeMandatoryBackupLockModal() {
            const modal = document.getElementById('mandatoryBackupLockModal');
            if (modal) modal.classList.remove('show');
        }

        async function handleMandatoryLockModalBackup() {
            closeMandatoryBackupLockModal();
            const ok = await promptExportSingleProfile();
            if (!ok && isMandatoryBackupLocked) {
                const current = getActiveProfileObj();
                openMandatoryBackupLockModal(current, mandatoryBackupLockDays, mandatoryBackupMutationCount);
            }
        }

        function evaluateSmartBackupReminder(currentProfile, activeModulesCount) {
            const subEl = document.getElementById('hubLastBackupSub');
            const earlyBanner = document.getElementById('backupEarlyWarningBanner');
            const earlyText = document.getElementById('backupEarlyWarningText');
            if (!subEl) return;

            subEl.classList.remove('backup-level-0', 'backup-level-1', 'backup-level-2', 'backup-level-3', 'backup-level-4');
            subEl.style.color = '';
            subEl.style.fontWeight = '';

            if (!currentProfile || activeModulesCount === 0) {
                isMandatoryBackupLocked = false;
                mandatoryBackupLockDays = 0;
                mandatoryBackupMutationCount = 0;
                hasShownMandatoryLockModalForProfileId = null;
                if (earlyBanner) earlyBanner.classList.remove('active');
                closeMandatoryBackupLockModal();
                subEl.innerText = '備份輸出強制採用「AES-GCM 256-bit」高強度加密，獨立防護零外洩風險';
                applyLockGuardUI();
                return;
            }

            const refDateStr = currentProfile.lastExportAt || currentProfile.createdAt;
            let daysSinceExport = 0;
            if (refDateStr) {
                daysSinceExport = Math.max(0, Math.floor((Date.now() - new Date(refDateStr).getTime()) / (1000 * 60 * 60 * 24)));
            }
            const mutationCount = Math.max(0, parseInt(currentProfile.unsavedChangesCount, 10) || 0);

            if (currentProfile.lastExportAt) {
                const d = new Date(currentProfile.lastExportAt);
                const dateFormatted = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                subEl.innerText = `上次加密備份：${dateFormatted}（距今 ${daysSinceExport} 天，未備份異動 ${mutationCount} 次）`;
            } else {
                subEl.innerText = `尚未建立加密備份檔（已建立 ${daysSinceExport} 天，累計未備份異動 ${mutationCount} 次）｜採用 AES-GCM 256-bit 加密`;
            }

            let levelClass = 'backup-level-0';
            if (mutationCount >= 200) levelClass = 'backup-level-4';
            else if (mutationCount >= 150) levelClass = 'backup-level-3';
            else if (mutationCount >= 100) levelClass = 'backup-level-2';
            else if (mutationCount >= 50) levelClass = 'backup-level-1';
            else levelClass = 'backup-level-0';
            subEl.classList.add(levelClass);

            const unlockedNow = isSessionVerifiedUnlocked();

            // 第 11～13 天提前預警橫幅
            if (unlockedNow && activeModulesCount > 0 && daysSinceExport >= 11 && daysSinceExport < 14) {
                const remainDays = 14 - daysSinceExport;
                if (earlyBanner && earlyText) {
                    earlyText.innerHTML = `<strong>備份倒數預警：</strong>您已連續 <strong>${daysSinceExport} 天</strong>未執行加密備份，距離 14 天強制鎖定僅剩 <strong>${remainDays} 天</strong>（未備份異動 ${mutationCount} 次），建議盡快備份以免影響操作。`;
                    earlyBanner.classList.add('active');
                }
            } else if (earlyBanner) {
                earlyBanner.classList.remove('active');
            }

            isMandatoryBackupLocked = unlockedNow && activeModulesCount > 0 && daysSinceExport >= 14;
            mandatoryBackupLockDays = daysSinceExport;
            mandatoryBackupMutationCount = mutationCount;
            applyLockGuardUI();

            // 達 14 天鎖定門檻時主動彈出居中提醒視窗（同一身分單次登入不重複干擾）
            if (isMandatoryBackupLocked) {
                if (hasShownMandatoryLockModalForProfileId !== currentProfile.id) {
                    hasShownMandatoryLockModalForProfileId = currentProfile.id;
                    setTimeout(() => {
                        if (isMandatoryBackupLocked && isSessionVerifiedUnlocked()) {
                            openMandatoryBackupLockModal(currentProfile, daysSinceExport, mutationCount);
                        }
                    }, 160);
                }
            } else {
                hasShownMandatoryLockModalForProfileId = null;
                closeMandatoryBackupLockModal();
            }
        }

        async function checkAndMigrateLegacyData() {
            let savedMeta = safeLocalGet(PROFILES_META_KEY);
            if (!savedMeta && window.AppStorage) {
                savedMeta = await raceTimeout(AppStorage.getItem(PROFILES_META_KEY), 1000, null);
            }
            if (savedMeta) {
                try { profilesMeta = (typeof savedMeta === 'string') ? JSON.parse(savedMeta) : savedMeta; }
                catch (e) { profilesMeta = { currentProfileId: null, adminProfileId: null, profiles: [] }; }
            }

            if (!profilesMeta.profiles || profilesMeta.profiles.length === 0) {
                const allValues = await readAllModulesSnapshotOnce();
                const hasLegacy = Object.values(allValues).some(val => val !== null && val !== undefined);

                if (hasLegacy) {
                    let detectedName = "既有帳戶 (預設)";
                    if (allValues.sys01_meta && allValues.sys01_meta.clientName && allValues.sys01_meta.clientName.trim()) {
                        detectedName = allValues.sys01_meta.clientName.trim();
                    }

                    const legacyProfileId = "user_" + Date.now();
                    profilesMeta.profiles = [{
                        id: legacyProfileId, name: detectedName, passwordHash: null,
                        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
                        lastExportAt: null, unsavedChangesCount: 0, pinnedModules: []
                    }];
                    profilesMeta.currentProfileId = legacyProfileId;

                    const snapshot = {};
                    Object.entries(allValues).forEach(([k, v]) => {
                        if (v !== null && v !== undefined) snapshot[k] = v;
                    });
                    await raceTimeout(AppStorage.setItem(PROFILE_STORE_PREFIX + legacyProfileId, JSON.stringify(snapshot)), 1200, null);
                    await persistProfilesMeta();
                }
            }
        }

        function renderAvatarVisual(containerEl, name, avatarDataUrl, accentColor, includeHoverOverlay = false, frameKey = 'classic') {
            if (!containerEl) return;
            const color = accentColor || DEFAULT_ACCENT_COLOR;
            const resolvedFrame = resolveEffectiveAvatarFrame(frameKey);

            AVATAR_FRAME_DEFS.forEach(def => containerEl.classList.remove(`avf-${def.id}`));
            containerEl.classList.add(`avf-${resolvedFrame}`);

            containerEl.style.borderColor = color;
            containerEl.style.background = avatarDataUrl ? '#faf8f5' : color;
            containerEl.innerHTML = '';

            const innerClip = document.createElement('div');
            innerClip.className = 'avatar-inner-clip';
            innerClip.style.background = avatarDataUrl ? '#faf8f5' : color;

            if (avatarDataUrl) {
                const img = document.createElement('img');
                img.src = avatarDataUrl;
                img.alt = (name || '頭像');
                innerClip.appendChild(img);
            } else {
                const span = document.createElement('span');
                span.textContent = (name && name.trim()) ? name.trim().charAt(0).toUpperCase() : '?';
                innerClip.appendChild(span);
            }

            if (includeHoverOverlay) {
                const overlay = document.createElement('div');
                overlay.className = 'avatar-hover-overlay';
                overlay.innerHTML = '<i class="fa-solid fa-camera"></i>';
                innerClip.appendChild(overlay);
            }

            containerEl.appendChild(innerClip);

            const svgOverlay = getAvatarFrameSvgOverlay(resolvedFrame, color);
            if (svgOverlay) {
                containerEl.insertAdjacentHTML('beforeend', svgOverlay);
            }
        }

        async function updateUIState(preloadedValues = null) {
            const current = getActiveProfileObj();
            const isUnlocked = isSessionVerifiedUnlocked();

            const gridContainer = document.getElementById('systemGridContainer');
            const lockOverlay = document.getElementById('lockGuardOverlay');
            const avatarCircle = document.getElementById('profileAvatarCircle');
            const nameEl = document.getElementById('profileDisplayName');
            const lockIcon = document.getElementById('profileLockIcon');
            const badgeTag = document.getElementById('profileBadgeTag');
            const subText = document.getElementById('profileSubText');
            const btnEdit = document.getElementById('btnEditProfile');
            const btnSecurity = document.getElementById('btnSecurityProfile');
            const btnLock = document.getElementById('btnLockSession');
            const mottoBar = document.getElementById('profileMottoBar');
            const mottoText = document.getElementById('profileMottoText');
            const bioToggleBtn = document.getElementById('profileBioToggleBtn');
            const bioDrawer = document.getElementById('profileBioDrawer');
            const heroPoemEl = document.getElementById('heroPoemDisplay');
            const gmbAvatarEl = document.getElementById('gmbAvatarCircle');
            const gmbNameEl = document.getElementById('gmbProfileName');
            const gmbStatusEl = document.getElementById('gmbProfileStatus');
            const modalCloseBtn = document.getElementById('profileModalCloseBtn');
            const wmTextEl = document.getElementById('l2WatermarkText');

            if (modalCloseBtn) modalCloseBtn.style.display = isUnlocked ? 'inline-block' : 'none';

            if (current && isUnlocked) {
                const accent = current.accentColor || DEFAULT_ACCENT_COLOR;
                applyProfileAccentVars(accent);
                gridContainer.classList.remove('system-grid-locked');
                lockOverlay.classList.remove('active');

                const avFrame = current.avatarFrame || 'classic';
                avatarCircle.classList.add('profile-avatar-clickable');
                avatarCircle.title = '點擊編輯個人頭像與檔案設定';
                renderAvatarVisual(avatarCircle, current.name, current.avatarDataUrl || null, accent, true, avFrame);
                renderAvatarVisual(gmbAvatarEl, current.name, current.avatarDataUrl || null, accent, false, avFrame);

                const isTempProf = isTempImportedProfile(current);
                nameEl.innerText = current.name;
                nameEl.classList.toggle('is-temp-imported-name', isTempProf);
                if (gmbNameEl) {
                    gmbNameEl.innerText = current.name;
                    gmbNameEl.classList.toggle('is-temp-imported-name', isTempProf);
                }
                if (gmbStatusEl) {
                    gmbStatusEl.innerText = isTempProf ? "臨時匯入" : "已驗證";
                    gmbStatusEl.style.background = isTempProf ? "#fde8e8" : "#deeee3";
                    gmbStatusEl.style.color = isTempProf ? "#a33535" : "#21613e";
                }
                lockIcon.style.display = current.passwordHash ? 'inline-block' : 'none';

                badgeTag.innerText = isTempProf ? "臨時匯入中" : "已驗證進入";
                badgeTag.style.background = isTempProf ? "#fde8e8" : "#deeee3";
                badgeTag.style.color = isTempProf ? "#a33535" : "#21613e";
                subText.innerText = (current.subtitle && current.subtitle.trim())
                    ? current.subtitle.trim()
                    : (isTempProf
                        ? "此為臨時匯入身分，用畢請點「安全離席」；直接關閉視窗亦會自動刪除本機資料"
                        : "已載入此身分專屬空間，所有試算均自動安全隔離");
                btnEdit.style.display = "inline-flex";
                btnSecurity.style.display = "inline-flex";
                if (btnLock) btnLock.style.display = "inline-flex";
                const isAdminNow = isProfileAdmin(current);
                const adminBadgeOn = document.getElementById('profileAdminBadge');
                const btnTransferOn = document.getElementById('btnTransferAdmin');
                if (adminBadgeOn) adminBadgeOn.style.display = isAdminNow ? "inline-flex" : "none";
                if (btnTransferOn) btnTransferOn.style.display = isAdminNow ? "inline-flex" : "none";
                const btnSafeExitOn = document.getElementById('btnSafeExit');
                const gmbSafeExitOn = document.getElementById('gmbSafeExitBtn');
                const edgeSafeExitOn = document.getElementById('edgeDockSafeExitBtn');
                const tempBannerOn = document.getElementById('tempDeviceBanner');
                if (btnSafeExitOn) btnSafeExitOn.style.display = isTempProf ? "inline-flex" : "none";
                if (gmbSafeExitOn) gmbSafeExitOn.style.display = isTempProf ? "inline-flex" : "none";
                if (edgeSafeExitOn) edgeSafeExitOn.style.display = isTempProf ? "inline-flex" : "none";
                if (tempBannerOn) tempBannerOn.classList.toggle('active', isTempProf);

                const greetWrap = document.getElementById('l2PersonalGreeting');
                const greetMain = document.getElementById('l2GreetingMain');
                const greetSub = document.getElementById('l2GreetingSub');
                if (greetWrap && greetMain) {
                    const hr = new Date().getHours();
                    const period = hr < 11 ? '早安' : (hr < 18 ? '午安' : '晚安');
                    const safeDispName = current.name.replace(/</g, '&lt;').replace(/>/g, '&gt;');
                    greetMain.innerHTML = isTempProf
                        ? `${period}，<span class="is-temp-imported-name">${safeDispName}</span> 的專屬財務中樞`
                        : `${period}，${safeDispName} 的專屬財務中樞`;
                    if (greetSub) greetSub.textContent = (current.subtitle && current.subtitle.trim()) ? `｜${current.subtitle.trim()}` : '';
                    greetWrap.classList.add('has-user');
                }

                refreshWatermarkVisuals();

                if (current.motto && current.motto.trim()) {
                    mottoText.textContent = current.motto.trim();
                    mottoBar.style.borderLeftColor = accent;
                    mottoBar.classList.add('active');
                } else {
                    mottoText.textContent = '';
                    mottoBar.classList.remove('active');
                }

                if (current.bio && current.bio.trim()) {
                    bioDrawer.textContent = current.bio.trim();
                    bioToggleBtn.classList.add('active');
                    bioToggleBtn.style.borderColor = accent;
                    bioToggleBtn.style.color = accent;
                    const shouldOpen = !bioUserCollapsedMap[current.id];
                    bioDrawer.classList.toggle('open', shouldOpen);
                    document.getElementById('profileBioToggleLabel').innerText = shouldOpen ? '收合自述' : '個人自述';
                } else {
                    bioDrawer.textContent = '';
                    bioDrawer.classList.remove('open');
                    bioToggleBtn.classList.remove('active');
                    document.getElementById('profileBioToggleLabel').innerText = '個人自述';
                }

                if (heroPoemEl) {
                    heroPoemEl.textContent = (current.heroPoem && current.heroPoem.trim())
                        ? current.heroPoem.trim()
                        : DEFAULT_HERO_POEM;
                }

                applyHeroCustomStyle(current.heroCustomStyle || null);
            } else {
                const fallbackAccent = (current && current.accentColor) ? current.accentColor : DEFAULT_ACCENT_COLOR;
                applyProfileAccentVars(fallbackAccent);
                gridContainer.classList.add('system-grid-locked');
                lockOverlay.classList.add('active');

                avatarCircle.classList.remove('profile-avatar-clickable');
                avatarCircle.title = '請先選定並驗證身分';
                const lockedFrame = (current && current.avatarFrame) ? current.avatarFrame : 'classic';
                renderAvatarVisual(avatarCircle, current ? current.name : '?', current ? (current.avatarDataUrl || null) : null, fallbackAccent, false, lockedFrame);
                renderAvatarVisual(gmbAvatarEl, current ? current.name : '?', current ? (current.avatarDataUrl || null) : null, fallbackAccent, false, lockedFrame);
                const greetWrapLocked = document.getElementById('l2PersonalGreeting');
                if (greetWrapLocked) greetWrapLocked.classList.remove('has-user');

                const isLockedTemp = isTempImportedProfile(current);
                nameEl.innerText = current ? `${current.name} (待驗證)` : "尚未選定身分";
                nameEl.classList.toggle('is-temp-imported-name', isLockedTemp);
                if (gmbNameEl) {
                    gmbNameEl.innerText = current ? current.name : "未選定身分";
                    gmbNameEl.classList.toggle('is-temp-imported-name', isLockedTemp);
                }
                if (gmbStatusEl) {
                    gmbStatusEl.innerText = "待驗證";
                    gmbStatusEl.style.background = "#faeedf";
                    gmbStatusEl.style.color = "#9c5017";
                }
                lockIcon.style.display = (current && current.passwordHash) ? 'inline-block' : 'none';

                badgeTag.innerText = "強制驗證中";
                badgeTag.style.background = "#faeedf";
                badgeTag.style.color = "#9c5017";
                subText.innerText = "進入系統前請先選取操作身分並輸入密碼以解鎖 18 大模組";
                btnEdit.style.display = "none";
                btnSecurity.style.display = "none";
                if (btnLock) btnLock.style.display = "none";
                const adminBadgeOff = document.getElementById('profileAdminBadge');
                const btnTransferOff = document.getElementById('btnTransferAdmin');
                if (adminBadgeOff) adminBadgeOff.style.display = "none";
                if (btnTransferOff) btnTransferOff.style.display = "none";
                const btnSafeExitOff = document.getElementById('btnSafeExit');
                const gmbSafeExitOff = document.getElementById('gmbSafeExitBtn');
                const edgeSafeExitOff = document.getElementById('edgeDockSafeExitBtn');
                const tempBannerOff = document.getElementById('tempDeviceBanner');
                if (btnSafeExitOff) btnSafeExitOff.style.display = "none";
                if (gmbSafeExitOff) gmbSafeExitOff.style.display = "none";
                if (edgeSafeExitOff) edgeSafeExitOff.style.display = "none";
                if (tempBannerOff) tempBannerOff.classList.remove('active');

                if (wmTextEl) wmTextEl.textContent = 'OWNER // LIFESTYLE ARCHITECTURE';

                mottoBar.classList.remove('active');
                bioToggleBtn.classList.remove('active');
                bioDrawer.classList.remove('open');
                if (heroPoemEl) heroPoemEl.textContent = DEFAULT_HERO_POEM;

                applyHeroCustomStyle(current ? (current.heroCustomStyle || null) : previewHeroStyleWhenLocked);
            }

            syncHeroStyleEditorUI();

            const sharedValues = isUnlocked ? (preloadedValues || await readAllModulesSnapshotOnce()) : null;
            await Promise.allSettled([
                refreshHubStatus(sharedValues),
                renderHealthQuickReport(sharedValues)
            ]);
            refreshQuoteSyncBadgeFromModules(sharedValues);
            restoreSavedModuleCategory(isUnlocked ? current : null);
            renderModuleCardsGrid(false);
            refreshWatermarkVisuals();
        }

        async function refreshHubStatus(preloadedValues = null) {
            if (isRefreshingHub) return;
            isRefreshingHub = true;

            const badge = document.getElementById('hubStatusBadge');
            const gmbModBadge = document.getElementById('gmbModulesBadge');
            const engineBadge = document.getElementById('storageEngineBadge');

            const fallbackTimer = setTimeout(() => {
                if (badge && badge.innerText.includes('待解鎖')) badge.innerText = "待驗證身分";
            }, 1500);

            try {
                if (engineBadge && window.AppStorage) {
                    const isDual = typeof AppStorage.getDualWriteMode === 'function' ? AppStorage.getDualWriteMode() : true;
                    const modeLabel = isDual ? '雙寫' : '純IDB';
                    const est = await raceTimeout(AppStorage.getStorageEstimate(), 800, null);
                    if (est && est.quotaBytes > 0) {
                        engineBadge.innerHTML = `<i class="fa-solid fa-sliders"></i> IndexedDB [${modeLabel}] (${est.usageMB} MB / ${est.quotaGB} GB)`;
                    } else {
                        engineBadge.innerHTML = `<i class="fa-solid fa-sliders"></i> IndexedDB [${modeLabel}]`;
                    }
                }

                const current = getActiveProfileObj();
                const isUnlocked = isSessionVerifiedUnlocked();

                if (!isUnlocked) {
                    latestModuleReadyMap = {};
                    latestModuleMetaMap = {};
                    if (badge) {
                        badge.innerText = "待選取身分並驗證";
                        badge.style.background = '#e3e8ee';
                        badge.style.color = '#5e7568';
                    }
                    if (gmbModBadge) gmbModBadge.innerText = "待驗證";
                    evaluateSmartBackupReminder(null, 0);
                    return;
                }

                const allValues = preloadedValues || await readAllModulesSnapshotOnce();

                latestModuleReadyMap = {
                    sys01: !!(allValues.sys01_data || allValues.sys01_map || allValues.sys01_catalog || allValues.sys01_catalog_ext || allValues.sys01_goals),
                    sys02: !!allValues.sys02,
                    sys03: !!allValues.sys03,
                    sys04: !!allValues.sys04,
                    sys05: !!allValues.sys05,
                    sys06: !!(allValues.sys06 || allValues.sys06_compound || allValues.sys06_amort),
                    sys07: !!(allValues.sys07 || allValues.sys07_flow_list || allValues.sys07_scale_data),
                    sys08: !!allValues.sys08,
                    sys09: !!allValues.sys09,
                    sys10: !!(allValues.sys10 || allValues.sys10_cfg),
                    sys11: !!(allValues.sys11_gantt_data || allValues.sys11_gantt_cfg),
                    sys12: !!allValues.sys12_asset_alloc,
                    sys13: !!(allValues.sys13_goals_tracker && allValues.sys13_goals_tracker.years && Object.keys(allValues.sys13_goals_tracker.years).length > 0),
                    sys14: !!(allValues.sys14_real_estate && Array.isArray(allValues.sys14_real_estate.properties) && allValues.sys14_real_estate.properties.length > 0),
                    sys15: !!(allValues.sys15_insurance && Array.isArray(allValues.sys15_insurance.policies) && allValues.sys15_insurance.policies.length > 0),
                    sys18: !!(allValues.sys18_utility_99yr && ((Array.isArray(allValues.sys18_utility_99yr.records) && allValues.sys18_utility_99yr.records.length > 0) || (Array.isArray(allValues.sys18_utility_99yr.capexItems) && allValues.sys18_utility_99yr.capexItems.length > 0)))
                };

                try {
                    const meta = {};
                    if (allValues.sys04 && typeof allValues.sys04 === 'object') {
                        const ymKeys = Object.keys(allValues.sys04).filter(k => /^\d{4}-\d{1,2}$/.test(k)).sort();
                        let txCnt = 0;
                        ymKeys.forEach(k => {
                            const m = allValues.sys04[k];
                            if (m && Array.isArray(m.transactions)) txCnt += m.transactions.length;
                        });
                        if (ymKeys.length > 0) {
                            const lastK = ymKeys[ymKeys.length - 1];
                            const [ly, lm] = lastK.split('-');
                            meta.sys04 = `已記錄 ${ymKeys.length} 個月 · 共 ${txCnt.toLocaleString('zh-TW')} 筆（最新 ${ly}/${String(Number(lm) + 1).padStart(2, '0')}）`;
                        }
                    }
                    if (allValues.sys07 && typeof allValues.sys07 === 'object') {
                        const accs = Array.isArray(allValues.sys07.accounts) ? allValues.sys07.accounts : [];
                        const etfSet = new Set();
                        accs.forEach(a => (a.holdings || []).forEach(h => { if (h && h.code) etfSet.add(h.code); }));
                        if (etfSet.size > 0) meta.sys07 = `${accs.length} 個帳戶 · ${etfSet.size} 檔持有標的`;
                    }
                    if (allValues.sys09 && Array.isArray(allValues.sys09.pledges) && allValues.sys09.pledges.length > 0) {
                        meta.sys09 = `已建立 ${allValues.sys09.pledges.length} 筆質押合約`;
                    }
                    if (allValues.sys13_goals_tracker && allValues.sys13_goals_tracker.years) {
                        const yrs = Object.keys(allValues.sys13_goals_tracker.years).sort();
                        if (yrs.length > 0) meta.sys13 = `涵蓋 ${yrs.length} 個年度（最新 ${yrs[yrs.length - 1]} 年）`;
                    }
                    if (allValues.sys14_real_estate && Array.isArray(allValues.sys14_real_estate.properties) && allValues.sys14_real_estate.properties.length > 0) {
                        meta.sys14 = `已建立 ${allValues.sys14_real_estate.properties.length} 筆不動產物件`;
                    }
                    if (allValues.sys15_insurance && Array.isArray(allValues.sys15_insurance.policies) && allValues.sys15_insurance.policies.length > 0) {
                        meta.sys15 = `已建立 ${allValues.sys15_insurance.policies.length} 張保單紀錄`;
                    }
                    if (allValues.sys18_utility_99yr && Array.isArray(allValues.sys18_utility_99yr.records) && allValues.sys18_utility_99yr.records.length > 0) {
                        meta.sys18 = `已登錄 ${allValues.sys18_utility_99yr.records.length} 筆水電瓦斯帳單`;
                    }
                    latestModuleMetaMap = meta;
                } catch (e) { latestModuleMetaMap = {}; }

                const totalDataModules = Object.keys(latestModuleReadyMap).length;
                const activeCount = Object.values(latestModuleReadyMap).filter(Boolean).length;

                if (badge) {
                    badge.innerText = `已就緒 ${activeCount} / ${totalDataModules} 模組數據`;
                    if (activeCount === totalDataModules) {
                        badge.style.background = '#deeee3';
                        badge.style.color = '#21613e';
                    } else if (activeCount > 0) {
                        badge.style.background = '#faeedf';
                        badge.style.color = '#9c5017';
                    } else {
                        badge.style.background = '#e3e8ee';
                        badge.style.color = '#5e7568';
                    }
                }
                if (gmbModBadge) gmbModBadge.innerText = `就緒 ${activeCount} / ${totalDataModules}`;

                evaluateSmartBackupReminder(current, activeCount);
            } catch (err) {
                console.warn('[refreshHubStatus] 檢查狀態時發生異常:', err);
            } finally {
                clearTimeout(fallbackTimer);
                isRefreshingHub = false;
            }
        }

        function openProfileModal() {
            const tempCb = document.getElementById('modalTempDeviceCheckbox');
            if (tempCb) tempCb.checked = hasEstablishedDeviceOwner();
            updateBackupLoginButtonState();
            renderProfileList();
            const modalCloseBtn = document.getElementById('profileModalCloseBtn');
            if (modalCloseBtn) modalCloseBtn.style.display = isSessionVerifiedUnlocked() ? 'inline-block' : 'none';
            document.getElementById('profileModalBackdrop').classList.add('show');
        }

        async function closeProfileModal() {
            if (!isSessionVerifiedUnlocked()) {
                await showNotice("進入系統前必須先選取操作身分並完成密碼驗證！", "強制身分驗證", "info");
                return;
            }
            document.getElementById('profileModalBackdrop').classList.remove('show');
        }

        function renderProfileList() {
            const container = document.getElementById('profileListContainer');
            const guideBox = document.getElementById('adminSetupGuideBox');
            const regularList = getRegularProfiles();
            const currentAdmin = getAdminProfileObj();
            if (guideBox) {
                guideBox.classList.toggle('active', !currentAdmin && regularList.length >= 2);
            }
            const canAdminDelete = isCurrentUserAdmin();
            container.innerHTML = '';

            if (profilesMeta.profiles.length === 0) {
                container.innerHTML = `<div style="text-align:center; padding:15px; color:var(--sage-muted); font-size:13px;">目前尚無身分，請在下方輸入名稱與密碼以建立第一個帳戶。</div>`;
                return;
            }

            profilesMeta.profiles.forEach(p => {
                const isActive = (p.id === profilesMeta.currentProfileId) && isProfileUnlockedInSession(p.id);
                const row = document.createElement('div');
                row.className = `profile-item-row ${isActive ? 'active' : ''}`;

                const leftDiv = document.createElement('div');
                leftDiv.className = 'profile-item-left';
                leftDiv.onclick = () => requestSelectProfile(p.id);

                const avatar = document.createElement('div');
                avatar.className = 'profile-avatar-circle';
                avatar.style.width = '34px'; avatar.style.height = '34px'; avatar.style.fontSize = '13px'; avatar.style.borderWidth = '2px';
                renderAvatarVisual(avatar, p.name, p.avatarDataUrl || null, p.accentColor || DEFAULT_ACCENT_COLOR, false, p.avatarFrame || 'classic');

                const nameWrap = document.createElement('div');
                const titleLine = document.createElement('div');
                titleLine.style.cssText = 'font-size:14px; font-weight:700; color:var(--text-title); display:flex; align-items:center; flex-wrap:wrap; gap:4px;';
                const nameSpan = document.createElement('span');
                nameSpan.textContent = p.name;
                if (isTempImportedProfile(p)) nameSpan.classList.add('is-temp-imported-name');
                titleLine.appendChild(nameSpan);

                if (isProfileAdmin(p)) {
                    const crownSpan = document.createElement('span');
                    crownSpan.className = 'admin-crown-badge';
                    crownSpan.innerHTML = '<i class="fa-solid fa-crown"></i> 管理人';
                    crownSpan.title = '本機唯一管理人';
                    titleLine.appendChild(crownSpan);
                }

                if (p.passwordHash) {
                    const lockI = document.createElement('i');
                    lockI.className = 'fa-solid fa-lock';
                    lockI.style.cssText = 'color:var(--coffee-accent); margin-left:2px; font-size:11px;';
                    lockI.title = '需輸入密碼進入';
                    titleLine.appendChild(lockI);
                } else {
                    const noPwdTag = document.createElement('span');
                    noPwdTag.style.cssText = 'font-size:10.5px; color:var(--sage-muted); background:rgba(0,0,0,0.05); padding:1px 6px; border-radius:4px;';
                    noPwdTag.textContent = '無密碼';
                    titleLine.appendChild(noPwdTag);
                }
                if (isActive) {
                    const activeSpan = document.createElement('span');
                    activeSpan.style.cssText = 'color:#21613e; font-size:11px; margin-left:4px;';
                    activeSpan.textContent = '(目前操作中)';
                    titleLine.appendChild(activeSpan);
                }

                const subLine = document.createElement('div');
                subLine.style.cssText = 'font-size:11px; color:var(--sage-muted); margin-top:2px;';
                subLine.textContent = (p.subtitle && p.subtitle.trim())
                    ? p.subtitle.trim()
                    : `點擊選取此身分進入系統 · 建立於 ${p.createdAt ? p.createdAt.slice(0, 10) : '未知'}`;

                nameWrap.appendChild(titleLine);
                nameWrap.appendChild(subLine);

                leftDiv.appendChild(avatar);
                leftDiv.appendChild(nameWrap);

                const actionsDiv = document.createElement('div');
                actionsDiv.className = 'profile-item-actions';

                const editBtn = document.createElement('button');
                editBtn.className = 'icon-btn';
                editBtn.title = '重新命名';
                editBtn.innerHTML = '<i class="fa-solid fa-pen-to-square"></i>';
                editBtn.onclick = (e) => { e.stopPropagation(); renameSpecificProfile(p.id); };

                actionsDiv.appendChild(editBtn);

                if (canAdminDelete) {
                    const delBtn = document.createElement('button');
                    delBtn.className = 'icon-btn';
                    delBtn.title = isProfileAdmin(p) && regularList.length > 1
                        ? '管理人請先移交管理權後再刪除自己'
                        : '管理人權限：刪除此身分';
                    delBtn.style.color = '#a33535';
                    delBtn.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
                    delBtn.onclick = (e) => { e.stopPropagation(); deleteSpecificProfile(p.id); };
                    actionsDiv.appendChild(delBtn);
                }

                row.appendChild(leftDiv);
                row.appendChild(actionsDiv);
                container.appendChild(row);
            });
        }

        // ================= 本機生物辨識解鎖 (WebAuthn: 手機/平板自動跳出，桌機維持一般密碼) =================
        const FLOWSYSTEM_WEBAUTHN_STORE_KEY = 'FLOWSYSTEM_WEBAUTHN_CREDS_V1';

        function getBiometricDeviceLabel() {
            try {
                const ua = navigator.userAgent || '';
                if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1)) {
                    return 'Face ID／指紋';
                }
                if (/Macintosh|Mac OS X/i.test(ua) || navigator.platform === 'MacIntel') {
                    return 'Touch ID 指紋';
                }
                if (/Windows/i.test(ua)) {
                    return 'Windows Hello 指紋';
                }
                if (/Android/i.test(ua)) {
                    return '指紋／臉部辨識';
                }
            } catch (e) {}
            return '本機指紋／生物辨識';
        }

        function isMobileOrTabletForBiometric() {
            try {
                const ua = navigator.userAgent || '';
                if (/Android|iPhone|iPad|iPod|Mobile|Tablet|PlayBook|Silk/i.test(ua)) return true;
                // iPadOS 13+ 桌面版 Safari 模式偵測
                if (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1) return true;
            } catch (e) {}
            return false;
        }

        function _bioBufToB64Url(buf) {
            const bytes = new Uint8Array(buf);
            let bin = '';
            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
        }

        function _bioB64UrlToBuf(b64url) {
            const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
            const b64 = (b64url + pad).replace(/-/g, '+').replace(/_/g, '/');
            const bin = atob(b64);
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
        }

        function getBiometricCredMap() {
            try {
                const raw = localStorage.getItem(FLOWSYSTEM_WEBAUTHN_STORE_KEY);
                const parsed = raw ? JSON.parse(raw) : {};
                return (parsed && typeof parsed === 'object') ? parsed : {};
            } catch (e) {
                return {};
            }
        }

        function saveBiometricCredMap(map) {
            try { localStorage.setItem(FLOWSYSTEM_WEBAUTHN_STORE_KEY, JSON.stringify(map || {})); } catch (e) {}
        }

        function getProfileBiometricCred(profileId) {
            if (!profileId) return null;
            const map = getBiometricCredMap();
            const item = map[profileId];
            return (item && item.credIdB64) ? item : null;
        }

        function removeProfileBiometricCred(profileId) {
            if (!profileId) return;
            const map = getBiometricCredMap();
            if (map[profileId]) {
                delete map[profileId];
                saveBiometricCredMap(map);
            }
        }

        async function isPlatformBiometricSupported() {
            try {
                if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials || typeof navigator.credentials.create !== 'function') {
                    return false;
                }
                if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
                    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
                }
                return true;
            } catch (e) {
                return false;
            }
        }

        async function refreshBiometricSetupUI() {
            const badge = document.getElementById('biometricStatusBadge');
            const desc = document.getElementById('biometricSetupDesc');
            const actions = document.getElementById('biometricSetupActions');
            if (!badge || !actions) return;

            const current = getActiveProfileObj();
            if (!current || !current.passwordHash) {
                badge.textContent = '請先設定密碼';
                badge.style.background = '#f4f1ea';
                badge.style.color = '#7c8c82';
                actions.innerHTML = `<span style="font-size:11.5px; color:var(--sage-muted);">請先在上方設定保護密碼並儲存，即可綁定此裝置的 Face ID／指紋。</span>`;
                return;
            }

            if (!window.isSecureContext) {
                badge.textContent = '需 HTTPS 網址';
                badge.style.background = '#fef3c7';
                badge.style.color = '#92400e';
                actions.innerHTML = `<span style="font-size:11.5px; color:#92400e;">請透過 HTTPS 正式網址（如 GitHub Pages）開啟本系統以啟用生物辨識。</span>`;
                return;
            }

            const supported = await isPlatformBiometricSupported();
            if (!supported) {
                badge.textContent = '裝置不支援';
                badge.style.background = '#f4f1ea';
                badge.style.color = '#7c8c82';
                actions.innerHTML = `<span style="font-size:11.5px; color:var(--sage-muted);">此瀏覽器或裝置目前未偵測到可用的本機生物辨識模組。</span>`;
                return;
            }

            const existing = getProfileBiometricCred(current.id);
            const bioLabel = getBiometricDeviceLabel();
            if (existing) {
                badge.textContent = `✅ 已啟用 ${bioLabel}`;
                badge.style.background = '#e1efe7';
                badge.style.color = '#1f5a38';
                if (desc) {
                    desc.textContent = `此裝置已完成 ${bioLabel} 綁定：下次點選身分將自動跳出驗證解鎖，若取消仍可改輸入原密碼。`;
                }
                actions.innerHTML = `
                    <button type="button" onclick="registerProfileBiometric()" class="btn-profile-action" style="font-size:12px;"><i class="fa-solid fa-rotate"></i> 重新綁定</button>
                    <button type="button" onclick="unbindProfileBiometric()" class="btn-profile-action" style="font-size:12px; color:#a33535; border-color:#e8c4c4;"><i class="fa-solid fa-link-slash"></i> 解除此裝置綁定</button>`;
            } else {
                badge.textContent = '尚未綁定';
                badge.style.background = '#eef2ef';
                badge.style.color = 'var(--sage-muted)';
                actions.innerHTML = `
                    <button type="button" onclick="registerProfileBiometric()" class="btn-confirm" style="font-size:12.5px; padding:7px 14px;">
                        <i class="fa-solid fa-fingerprint"></i> 綁定本機 Face ID / 指紋解鎖
                    </button>`;
            }
        }

        async function registerProfileBiometric() {
            const current = getActiveProfileObj();
            if (!current || !current.passwordHash) {
                await showNotice('請先設定並儲存帳戶保護密碼，再綁定生物辨識。', '尚未設定密碼', 'info');
                return;
            }
            const supported = await isPlatformBiometricSupported();
            if (!supported) {
                await showNotice('此裝置或瀏覽器目前不支援本機生物辨識（請確認使用 HTTPS 網址並已開啟手機 Face ID／指紋）。', '無法啟用', 'error');
                return;
            }
            try {
                const challenge = new Uint8Array(32);
                crypto.getRandomValues(challenge);
                const userIdBytes = new TextEncoder().encode(String(current.id).slice(0, 64));
                const rpId = window.location.hostname;
                const cred = await navigator.credentials.create({
                    publicKey: {
                        challenge,
                        rp: { name: 'FlowSystem 財務邏輯規劃系統', id: rpId },
                        user: {
                            id: userIdBytes,
                            name: current.name || current.id,
                            displayName: current.name || current.id
                        },
                        pubKeyCredParams: [
                            { type: 'public-key', alg: -7 },
                            { type: 'public-key', alg: -257 }
                        ],
                        authenticatorSelection: {
                            authenticatorAttachment: 'platform',
                            userVerification: 'required',
                            residentKey: 'preferred'
                        },
                        timeout: 60000,
                        attestation: 'none'
                    }
                });
                if (!cred || !cred.rawId) throw new Error('未取得裝置憑證');
                const map = getBiometricCredMap();
                map[current.id] = {
                    credIdB64: _bioBufToB64Url(cred.rawId),
                    boundAt: new Date().toISOString(),
                    rpId
                };
                saveBiometricCredMap(map);
                await refreshBiometricSetupUI();
                const bioLabel = getBiometricDeviceLabel();
                await showNotice(
                    `✅ 本機 ${bioLabel} 綁定成功！下次在此裝置點選身分將自動跳出驗證，取消仍可隨時改輸入原密碼。`,
                    '綁定完成',
                    'success'
                );
            } catch (err) {
                if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
                    return;
                }
                await showNotice(`無法完成生物辨識綁定：${(err && err.message) ? err.message : '請確認裝置已設定螢幕鎖與生物辨識'}`, '綁定失敗', 'error');
            }
        }

        async function maybePromptBiometricQuickBind(profileObj) {
            try {
                if (!profileObj || !profileObj.passwordHash) return;
                if (getProfileBiometricCred(profileObj.id)) return;
                if (localStorage.getItem('FLOWSYSTEM_BIO_PROMPT_DISMISSED_' + profileObj.id) === '1') return;
                const supported = await isPlatformBiometricSupported();
                if (!supported) return;
                const bioLabel = getBiometricDeviceLabel();
                const sub = document.getElementById('biometricQuickBindSub');
                if (sub) {
                    sub.textContent = `偵測到此裝置支援 ${bioLabel}！綁定後，下次點選【${profileObj.name}】將自動跳出指紋／生物辨識直接進入，免再手動打密碼。`;
                }
                const modal = document.getElementById('biometricQuickBindModal');
                if (modal) modal.classList.add('show');
            } catch (e) {}
        }

        function closeBiometricQuickBindModal(neverAskAgain = false) {
            const modal = document.getElementById('biometricQuickBindModal');
            if (modal) modal.classList.remove('show');
            if (neverAskAgain) {
                const cur = getActiveProfileObj();
                if (cur) {
                    try { localStorage.setItem('FLOWSYSTEM_BIO_PROMPT_DISMISSED_' + cur.id, '1'); } catch (e) {}
                }
            }
        }

        async function handleQuickBindBiometricConfirm() {
            const modal = document.getElementById('biometricQuickBindModal');
            if (modal) modal.classList.remove('show');
            await registerProfileBiometric();
        }

        async function unbindProfileBiometric() {
            const current = getActiveProfileObj();
            if (!current) return;
            removeProfileBiometricCred(current.id);
            await refreshBiometricSetupUI();
            await showNotice('已解除此裝置的生物辨識綁定，之後將恢復使用原密碼驗證。', '已解除綁定', 'info');
        }

        let _biometricUnlockBusy = false;
        async function triggerBiometricUnlock(profileIdOverride = null, isAutoTrigger = false) {
            if (_biometricUnlockBusy) return;
            const pid = profileIdOverride || pendingProfileIdToUnlock;
            const target = profilesMeta.profiles.find(p => p.id === pid);
            if (!target) return;
            const credRec = getProfileBiometricCred(target.id);
            if (!credRec || !window.isSecureContext || !window.PublicKeyCredential) return;

            const hintEl = document.getElementById('verifyBiometricHint');
            const btnEl = document.getElementById('btnVerifyBiometric');
            _biometricUnlockBusy = true;
            if (btnEl) btnEl.disabled = true;
            if (hintEl) hintEl.textContent = '正在等待 Face ID / 指紋驗證...';

            if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.primeOnGesture === 'function') {
                window.HubRetroAudioEngine.primeOnGesture();
            }

            try {
                const challenge = new Uint8Array(32);
                crypto.getRandomValues(challenge);
                const assertion = await navigator.credentials.get({
                    publicKey: {
                        challenge,
                        rpId: credRec.rpId || window.location.hostname,
                        allowCredentials: [{
                            type: 'public-key',
                            id: _bioB64UrlToBuf(credRec.credIdB64),
                            transports: ['internal']
                        }],
                        userVerification: 'required',
                        timeout: 60000
                    }
                });
                if (assertion && assertion.rawId) {
                    markProfileUnlockedInSession(target.id, null);
                    closeVerifyPasswordModal();
                    await completeSelectProfile(target.id);
                    return;
                }
            } catch (err) {
                if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.cancelPrime === 'function') {
                    window.HubRetroAudioEngine.cancelPrime();
                }
                if (hintEl) {
                    hintEl.textContent = (err && (err.name === 'NotAllowedError' || err.name === 'AbortError'))
                        ? '已取消生物辨識，可再點上方按鈕重試，或於下方輸入原密碼'
                        : '本機生物辨識驗證未完成，請改用下方原密碼登入';
                }
                if (!isAutoTrigger && err && err.name !== 'NotAllowedError' && err.name !== 'AbortError') {
                    console.warn('WebAuthn verify error:', err);
                }
            } finally {
                _biometricUnlockBusy = false;
                if (btnEl) btnEl.disabled = false;
            }
        }

        async function requestSelectProfile(profileId) {
            const target = profilesMeta.profiles.find(p => p.id === profileId);
            if (!target) return;

            if (target.passwordHash) {
                pendingProfileIdToUnlock = profileId;
                document.getElementById('verifyModalSubTitle').innerText = `請輸入【${target.name}】的保護密碼以進入系統`;
                document.getElementById('verifyPasswordInput').value = '';

                const bioBox = document.getElementById('verifyBiometricBox');
                const bioHint = document.getElementById('verifyBiometricHint');
                const bioBtnTxt = document.getElementById('btnVerifyBiometricText');
                const bioLabel = getBiometricDeviceLabel();
                const hasBio = !!(getProfileBiometricCred(profileId) && window.isSecureContext && window.PublicKeyCredential);

                if (bioBox) {
                    bioBox.style.display = hasBio ? 'block' : 'none';
                    if (bioBtnTxt) bioBtnTxt.textContent = `使用 ${bioLabel} 解鎖`;
                    if (bioHint) bioHint.textContent = '點上方按鈕快速驗證，或於下方直接輸入原密碼';
                }
                const unboundHint = document.getElementById('verifyBioUnboundHint');
                if (unboundHint) {
                    unboundHint.style.display = 'none';
                    if (!hasBio && window.isSecureContext && window.PublicKeyCredential) {
                        isPlatformBiometricSupported().then(ok => {
                            if (ok) {
                                unboundHint.textContent = `💡 登入後可一鍵綁定此裝置的 ${bioLabel}，下次免打密碼直接解鎖`;
                                unboundHint.style.display = 'block';
                            }
                        });
                    }
                }

                document.getElementById('verifyPasswordModal').classList.add('show');

                // 任何支援本機生物辨識的裝置（手機、MacBook Touch ID、Windows Hello 筆電）已綁定即自動喚起驗證
                if (hasBio) {
                    triggerBiometricUnlock(profileId, true);
                } else {
                    setTimeout(() => document.getElementById('verifyPasswordInput').focus(), 120);
                }
                return;
            }

            if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.primeOnGesture === 'function') {
                window.HubRetroAudioEngine.primeOnGesture();
            }
            markProfileUnlockedInSession(target.id, null);
            await completeSelectProfile(profileId);
        }

        async function completeSelectProfile(profileId) {
            const isSameProfileReunlock = (profilesMeta.currentProfileId === profileId);
            if (profilesMeta.currentProfileId && !isSameProfileReunlock && isSessionVerifiedUnlocked()) {
                await saveCurrentProfileSnapshot();
            }

            profilesMeta.currentProfileId = profileId;
            // 既有單一使用者機器平滑升級：若尚未設定管理人且本機僅有 1 位正式身分，自動升級為本機唯一管理人
            const selectedProf = profilesMeta.profiles.find(p => p.id === profileId);
            if (!getAdminProfileObj() && selectedProf && !isTempImportedProfile(selectedProf) && getRegularProfiles().length === 1) {
                profilesMeta.adminProfileId = profileId;
            }
            // 同身分重開/解鎖時：若本機活體儲存區已有資料，先同步回身分快照，絕不以舊快照覆蓋剛記下的新帳
            if (isSameProfileReunlock) {
                const liveNow = await readAllModulesSnapshotOnce();
                const hasLiveData = !!(liveNow && (liveNow.sys04 || liveNow.sys07 || liveNow.sys10 || liveNow.sys18_utility_99yr));
                if (hasLiveData) {
                    await saveCurrentProfileSnapshot(liveNow, true);
                } else {
                    await loadProfileDataToStorage(profileId);
                }
            } else {
                await loadProfileDataToStorage(profileId);
            }
            await persistProfilesMeta();
            await loadAccountThemeAndAssets(profileId);

            broadcastProfileChanged(profileId);
            try {
                await updateUIState();
            } catch (uiErr) {
                console.warn('[completeSelectProfile] updateUIState 發生異常，仍確保關閉門禁彈窗:', uiErr);
            } finally {
                const gateEl = document.getElementById('profileModalBackdrop');
                if (gateEl) gateEl.classList.remove('show');
            }
            switchToHeroView(null, true);
            if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.triggerAutoPlayOnLogin === 'function') {
                window.HubRetroAudioEngine.triggerAutoPlayOnLogin();
            }
            scheduleHubAutoQuoteSync(350);
        }

        async function handleVerifyPasswordSubmit(e) {
            e.preventDefault();
            const pwd = document.getElementById('verifyPasswordInput').value;
            const target = profilesMeta.profiles.find(p => p.id === pendingProfileIdToUnlock);
            if (!target) return;

            // 在非同步 sha256 之前先同步預解鎖瀏覽器音訊手勢權限（確保 iOS Safari 與桌機皆能通過自動播放限制）
            if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.primeOnGesture === 'function') {
                window.HubRetroAudioEngine.primeOnGesture();
            }

            const inputHash = await sha256(pwd);
            if (inputHash === target.passwordHash) {
                markProfileUnlockedInSession(target.id, pwd);
                closeVerifyPasswordModal();
                await completeSelectProfile(target.id);
                maybePromptBiometricQuickBind(target);
            } else {
                if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.cancelPrime === 'function') {
                    window.HubRetroAudioEngine.cancelPrime();
                }
                await showNotice("❌ 密碼錯誤，請重新輸入！", "驗證失敗", "error");
                document.getElementById('verifyPasswordInput').value = '';
                document.getElementById('verifyPasswordInput').focus();
            }
        }

        function closeVerifyPasswordModal() {
            document.getElementById('verifyPasswordModal').classList.remove('show');
            pendingProfileIdToUnlock = null;
        }

        async function handleCreateNewProfile() {
            const nameInput = document.getElementById('newProfileNameInput');
            const pwdInput = document.getElementById('newProfilePwdInput');
            const name = nameInput.value.trim();
            const pwd = pwdInput.value;

            if (!name) {
                await showNotice("請輸入身分名稱（可包含中、英文、數字或符號）！", "欄位未填寫", "error");
                return;
            }

            if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.primeOnGesture === 'function') {
                window.HubRetroAudioEngine.primeOnGesture();
            }
            if (profilesMeta.currentProfileId && isSessionVerifiedUnlocked()) await saveCurrentProfileSnapshot();

            const newId = "user_" + Date.now();
            const pwdHash = pwd ? await sha256(pwd) : null;

            const willBecomeAdmin = !getAdminProfileObj() && getRegularProfiles().length === 0;
            profilesMeta.profiles.push({
                id: newId, name: name, passwordHash: pwdHash,
                createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
                lastExportAt: null, unsavedChangesCount: 0, pinnedModules: []
            });
            if (willBecomeAdmin) profilesMeta.adminProfileId = newId;
            profilesMeta.currentProfileId = newId;
            markProfileUnlockedInSession(newId, pwd || null);

            const newProfObj = profilesMeta.profiles.find(p => p.id === newId);
            if (newProfObj) {
                newProfObj.themeSettings = { ...DEFAULT_THEME_SETTINGS };
                delete newProfObj.themeSettings.customBgImage;
                newProfObj.avatarFrame = 'classic';
                newProfObj.recentModules = [];
                newProfObj.moduleNotes = {};
            }
            await raceTimeout(AppStorage.setItem(PROFILE_STORE_PREFIX + newId, JSON.stringify({})), 1000, null);
            await loadProfileDataToStorage(newId);
            await persistProfilesMeta();
            await loadAccountThemeAndAssets(newId);

            nameInput.value = '';
            pwdInput.value = '';

            broadcastProfileChanged(newId);
            try {
                await updateUIState();
            } catch (uiErr) {
                console.warn('[handleCreateNewProfile] updateUIState 發生異常，仍確保關閉門禁彈窗:', uiErr);
            } finally {
                const gateEl = document.getElementById('profileModalBackdrop');
                if (gateEl) gateEl.classList.remove('show');
            }
            switchToHeroView(null, true);
            if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.triggerAutoPlayOnLogin === 'function') {
                window.HubRetroAudioEngine.triggerAutoPlayOnLogin();
            }
            const adminNote = willBecomeAdmin
                ? (pwdHash ? '\n👑 您為本機第一位正式使用者，已自動指定為「本機唯一管理人」。' : '\n👑 您已自動指定為「本機唯一管理人」，建議前往「密碼設定」建立管理密碼以啟用帳號刪除與移交權限。')
                : '';
            await showNotice(`🎉 已成功建立身分【${name}】並進入系統！${adminNote}`, "建立成功", "success");
        }

        function handleAvatarCircleClick() {
            if (!isSessionVerifiedUnlocked()) return;
            if (window.FlowSystemAvatarLive && typeof window.FlowSystemAvatarLive.openSettings === 'function') {
                window.FlowSystemAvatarLive.openSettings();
            } else {
                openEditProfileModal();
            }
        }

        function toggleProfileBioDrawer() {
            const drawer = document.getElementById('profileBioDrawer');
            const label = document.getElementById('profileBioToggleLabel');
            if (!drawer) return;
            const willOpen = !drawer.classList.contains('open');
            drawer.classList.toggle('open', willOpen);
            if (label) label.innerText = willOpen ? '收合自述' : '個人自述';
            const current = getActiveProfileObj();
            if (current) bioUserCollapsedMap[current.id] = !willOpen;
        }

        function renderAccentSwatches() {
            const group = document.getElementById('profileAccentSwatchGroup');
            if (!group) return;
            group.innerHTML = '';
            PROFILE_ACCENT_SWATCHES.forEach(sw => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'color-swatch-btn' + (editProfileDraftColor === sw.color ? ' selected' : '');
                btn.style.backgroundColor = sw.color;
                btn.title = sw.name;
                btn.innerHTML = editProfileDraftColor === sw.color ? '<i class="fa-solid fa-check"></i>' : '';
                btn.onclick = () => selectProfileAccentColor(sw.color);
                group.appendChild(btn);
            });
        }

        function renderAvatarFramePicker() {
            const grid = document.getElementById('avatarFramePickerGrid');
            if (!grid) return;
            grid.innerHTML = '';
            AVATAR_FRAME_DEFS.forEach(def => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'avatar-frame-opt' + (editProfileDraftFrame === def.id ? ' selected' : '');
                btn.innerHTML = `<span>${def.icon}</span><span>${def.label}</span>`;
                btn.onclick = () => selectProfileAvatarFrame(def.id);
                grid.appendChild(btn);
            });
        }

        function selectProfileAvatarFrame(frameId) {
            editProfileDraftFrame = frameId || 'classic';
            renderAvatarFramePicker();
            const previewEl = document.getElementById('editAvatarPreview');
            const nameVal = document.getElementById('editProfileNameInput').value;
            renderAvatarVisual(previewEl, nameVal, editProfileDraftAvatar, editProfileDraftColor, false, editProfileDraftFrame);
        }

        function selectProfileAccentColor(color) {
            editProfileDraftColor = color || DEFAULT_ACCENT_COLOR;
            renderAccentSwatches();
            const previewEl = document.getElementById('editAvatarPreview');
            const nameVal = document.getElementById('editProfileNameInput').value;
            renderAvatarVisual(previewEl, nameVal, editProfileDraftAvatar, editProfileDraftColor, false, editProfileDraftFrame);
        }

        function compressAvatarImageFile(file) {
            return new Promise((resolve, reject) => {
                if (!file || !file.type.startsWith('image/')) { reject(new Error('請選擇有效的圖片檔案（JPG / PNG / WebP）。')); return; }
                const reader = new FileReader();
                reader.onerror = () => reject(new Error('讀取圖片檔案失敗。'));
                reader.onload = (evt) => {
                    const img = new Image();
                    img.onerror = () => reject(new Error('無法解析此圖片檔案。'));
                    img.onload = () => {
                        const size = 256;
                        const canvas = document.createElement('canvas');
                        canvas.width = size; canvas.height = size;
                        const ctx = canvas.getContext('2d');
                        const minSide = Math.min(img.width, img.height);
                        const sx = (img.width - minSide) / 2, sy = (img.height - minSide) / 2;
                        ctx.fillStyle = '#faf8f5';
                        ctx.fillRect(0, 0, size, size);
                        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
                        resolve(canvas.toDataURL('image/jpeg', 0.82));
                    };
                    img.src = evt.target.result;
                };
                reader.readAsDataURL(file);
            });
        }

        async function handleAvatarFileSelect(event) {
            const file = event.target.files && event.target.files[0];
            if (!file) return;
            try {
                editProfileDraftAvatar = await compressAvatarImageFile(file);
                const previewEl = document.getElementById('editAvatarPreview');
                const nameVal = document.getElementById('editProfileNameInput').value;
                renderAvatarVisual(previewEl, nameVal, editProfileDraftAvatar, editProfileDraftColor, false, editProfileDraftFrame);
            } catch (err) {
                await showNotice(`❌ ${err.message}`, '圖片處理失敗', 'error');
            } finally { event.target.value = ''; }
        }

        function resetAvatarPreview() {
            editProfileDraftAvatar = null;
            const previewEl = document.getElementById('editAvatarPreview');
            const nameVal = document.getElementById('editProfileNameInput').value;
            renderAvatarVisual(previewEl, nameVal, null, editProfileDraftColor, false, editProfileDraftFrame);
        }

        function openEditProfileModal() {
            const current = getActiveProfileObj();
            if (!current || !isSessionVerifiedUnlocked()) return;

            document.getElementById('editProfileNameInput').value = current.name || '';
            document.getElementById('editProfileSubtitleInput').value = current.subtitle || '';
            document.getElementById('editProfileMottoInput').value = current.motto || '';
            document.getElementById('editProfileBioInput').value = current.bio || '';
            document.getElementById('editProfileHeroPoemInput').value = current.heroPoem || '';

            document.getElementById('editProfileModal').classList.add('show');
        }

        function closeEditProfileModal() {
            document.getElementById('editProfileModal').classList.remove('show');
        }

        async function handleSaveEditProfile(e) {
            e.preventDefault();
            const current = getActiveProfileObj();
            if (!current) return;

            const newName = document.getElementById('editProfileNameInput').value.trim();
            if (!newName) { await showNotice('身分名稱不得為空！', '欄位未填寫', 'error'); return; }

            const newBio = document.getElementById('editProfileBioInput').value.trim();
            current.name = newName;
            current.subtitle = document.getElementById('editProfileSubtitleInput').value.trim();
            current.motto = document.getElementById('editProfileMottoInput').value.trim();
            current.bio = newBio;
            current.heroPoem = document.getElementById('editProfileHeroPoemInput').value.trim();
            current.updatedAt = new Date().toISOString();
            if (newBio) bioUserCollapsedMap[current.id] = false;

            const shared = await saveCurrentProfileSnapshot();
            await persistProfilesMeta();
            await updateUIState(shared);
            renderProfileList();
            document.getElementById('editProfileModal').classList.remove('show');
            await showNotice('✅ 個人檔案設定已儲存並即時生效！', '儲存成功', 'success');
        }

        window.FlowSystemProfileAvatarBridge = {
            getSwatches: () => (typeof PROFILE_ACCENT_SWATCHES !== 'undefined' ? PROFILE_ACCENT_SWATCHES : []),
            getFrames: () => (typeof AVATAR_FRAME_DEFS !== 'undefined' ? AVATAR_FRAME_DEFS : []),
            getCurrent: () => {
                const cur = (typeof getActiveProfileObj === 'function') ? getActiveProfileObj() : null;
                if (!cur) return null;
                return {
                    id: cur.id,
                    name: cur.name || '',
                    avatarDataUrl: cur.avatarDataUrl || null,
                    accentColor: cur.accentColor || DEFAULT_ACCENT_COLOR,
                    avatarFrame: cur.avatarFrame || 'classic'
                };
            },
            renderPreview: (el, opts = {}) => {
                if (!el || typeof renderAvatarVisual !== 'function') return;
                const cur = (typeof getActiveProfileObj === 'function') ? getActiveProfileObj() : null;
                const name = opts.name !== undefined ? opts.name : (cur ? cur.name : '');
                const avatarUrl = opts.avatarDataUrl !== undefined ? opts.avatarDataUrl : (cur ? (cur.avatarDataUrl || null) : null);
                const accent = opts.accentColor || (cur ? (cur.accentColor || DEFAULT_ACCENT_COLOR) : DEFAULT_ACCENT_COLOR);
                const frame = opts.avatarFrame || (cur ? (cur.avatarFrame || 'classic') : 'classic');
                renderAvatarVisual(el, name, avatarUrl, accent, false, frame);
            },
            compressStaticFile: (file) => (typeof compressAvatarImageFile === 'function' ? compressAvatarImageFile(file) : Promise.resolve(null)),
            updateAppearance: async (patch = {}) => {
                const cur = (typeof getActiveProfileObj === 'function') ? getActiveProfileObj() : null;
                if (!cur) return false;
                if (patch.accentColor) cur.accentColor = patch.accentColor;
                if (patch.avatarFrame) cur.avatarFrame = patch.avatarFrame;
                if (patch.clearStaticAvatar) cur.avatarDataUrl = null;
                else if (typeof patch.avatarDataUrl === 'string') cur.avatarDataUrl = patch.avatarDataUrl;
                cur.updatedAt = new Date().toISOString();
                const shared = await saveCurrentProfileSnapshot();
                await persistProfilesMeta();
                await updateUIState(shared);
                if (typeof renderProfileList === 'function') renderProfileList();
                return true;
            },
            openProfileTextModal: () => {
                if (typeof openEditProfileModal === 'function') openEditProfileModal();
            }
        };

        async function renameSpecificProfile(profileId) {
            const target = profilesMeta.profiles.find(p => p.id === profileId);
            if (!target) return;

            const newName = await showPrompt(`請輸入【${target.name}】的新名稱：`, target.name, false, "重新命名身分");
            if (newName && newName.trim() && newName.trim() !== target.name) {
                target.name = newName.trim();
                await persistProfilesMeta();
                await updateUIState();
                renderProfileList();
            }
        }

        async function deleteSpecificProfile(profileId) {
            if (!isCurrentUserAdmin()) {
                await showNotice("僅限「本機唯一管理人」登入時可刪除本機使用者及臨時匯入帳號。", "權限不足", "error");
                return;
            }
            const adminProf = getAdminProfileObj();
            const target = profilesMeta.profiles.find(p => p.id === profileId);
            if (!target || !adminProf) return;

            if (isProfileAdmin(target) && getRegularProfiles().length > 1) {
                const wantTransfer = await showConfirm(
                    `【${target.name}】目前為本機唯一管理人，且本機仍有其他正式身分，不可直接刪除管理人本身。\n\n是否立即前往「移交管理人」？移交完成後即可由新管理人進行刪除。`,
                    "管理人防誤刪保護",
                    "前往移交管理人",
                    "取消"
                );
                if (wantTransfer) openTransferAdminModal();
                return;
            }

            if (!adminProf.passwordHash) {
                await showNotice("為保護管理人刪除權限，請先為管理人設定一組保護密碼後再執行刪除操作！", "請先設定管理人密碼", "info");
                document.getElementById('profileModalBackdrop').classList.remove('show');
                openPasswordSetupModal();
                return;
            }

            pendingProfileIdToDelete = profileId;
            const deletePwdRow = document.getElementById('deletePasswordRow');
            const deletePwdLabel = deletePwdRow ? deletePwdRow.querySelector('label') : null;
            const deleteSubTitle = document.getElementById('deleteModalSubTitle');
            const deleteNameLabel = document.getElementById('deleteNameConfirmLabel');

            deleteSubTitle.innerText = `管理人授權刪除：即將永久抹除【${target.name}】及其全部 ${MODULES_CATALOG.length} 大系統紀錄，此動作無法復原！`;

            deletePwdRow.style.display = 'block';
            if (deletePwdLabel) deletePwdLabel.innerText = `1. 請輸入管理人【${adminProf.name}】之保護密碼：`;
            document.getElementById('deleteProfilePwdInput').value = '';
            document.getElementById('deleteProfilePwdInput').placeholder = `輸入管理人【${adminProf.name}】密碼`;
            document.getElementById('deleteProfilePwdInput').required = true;
            deleteNameLabel.innerText = `2. 請輸入欲刪除的身分名稱【${target.name}】確認刪除：`;

            document.getElementById('deleteProfileNameConfirmInput').value = '';
            document.getElementById('deleteProfileModal').classList.add('show');
            setTimeout(() => document.getElementById('deleteProfilePwdInput').focus(), 150);
        }

        async function handleDeleteProfileSubmit(e) {
            e.preventDefault();
            if (!isCurrentUserAdmin()) {
                closeDeleteProfileModal();
                return;
            }
            const adminProf = getAdminProfileObj();
            const target = profilesMeta.profiles.find(p => p.id === pendingProfileIdToDelete);
            if (!target || !adminProf) return;

            if (adminProf.passwordHash) {
                const inputPwd = document.getElementById('deleteProfilePwdInput').value;
                if ((await sha256(inputPwd)) !== adminProf.passwordHash) {
                    await showNotice("❌ 管理人密碼驗證錯誤，無法刪除身分！", "驗證失敗", "error");
                    document.getElementById('deleteProfilePwdInput').value = '';
                    document.getElementById('deleteProfilePwdInput').focus();
                    return;
                }
            }

            const inputNameConfirm = document.getElementById('deleteProfileNameConfirmInput').value.trim();
            if (inputNameConfirm !== target.name) {
                await showNotice(`❌ 輸入的身分名稱不符，正確名稱應為【${target.name}】！`, "名稱確認錯誤", "error");
                document.getElementById('deleteProfileNameConfirmInput').focus();
                return;
            }

            const deletedProfileId = target.id;
            const deletedProfileName = target.name;

            await raceTimeout(AppStorage.removeItem(PROFILE_STORE_PREFIX + deletedProfileId), 800, null);
            await deleteFromDedicatedStickerIDB(getScopedStickerKey(deletedProfileId));
            await deleteFromDedicatedStickerIDB(getScopedBgKey(deletedProfileId));
            safeLocalRemove(`${CUSTOM_STICKERS_CACHE_KEY}_${deletedProfileId}`);
            clearProfileUnlockedState(deletedProfileId);

            profilesMeta.profiles = profilesMeta.profiles.filter(p => p.id !== deletedProfileId);
            if (profilesMeta.adminProfileId === deletedProfileId) {
                profilesMeta.adminProfileId = null;
            }

            if (profilesMeta.currentProfileId === deletedProfileId) {
                profilesMeta.currentProfileId = profilesMeta.profiles.length > 0 ? profilesMeta.profiles[0].id : null;
                for (const [key, storageKey] of Object.entries(MODULE_STORAGE_KEYS)) {
                    if (key === 'sys04') {
                        for (const alias of SYS04_ALIASES) await raceTimeout(AppStorage.removeItem(alias), 500, null);
                    } else await raceTimeout(AppStorage.removeItem(storageKey), 500, null);
                }
            }

            await persistProfilesMeta();
            broadcastProfileChanged(profilesMeta.currentProfileId);
            closeDeleteProfileModal();
            await updateUIState();
            renderProfileList();
            await showNotice(`🗑️ 身分【${deletedProfileName}】已由管理人授權永久刪除！`, "刪除完成", "success");
        }

        /* -------------------------------------------------------------
           管理人一次性指定（既有資料機器升級）與權限移交功能
           ------------------------------------------------------------- */
        function openAssignAdminModal() {
            const regularList = getRegularProfiles();
            if (regularList.length === 0) return;
            const sel = document.getElementById('assignAdminSelect');
            if (!sel) return;
            sel.innerHTML = '';
            regularList.forEach(p => {
                const opt = document.createElement('option');
                opt.value = p.id;
                opt.textContent = p.name + (p.passwordHash ? '（已有密碼）' : '（尚無密碼）');
                sel.appendChild(opt);
            });
            document.getElementById('assignAdminVerifyPwdInput').value = '';
            document.getElementById('assignAdminNewPwdInput').value = '';
            document.getElementById('assignAdminConfirmPwdInput').value = '';
            updateAssignAdminPwdFields();
            document.getElementById('assignAdminModal').classList.add('show');
        }

        function closeAssignAdminModal() {
            const modal = document.getElementById('assignAdminModal');
            if (modal) modal.classList.remove('show');
        }

        function updateAssignAdminPwdFields() {
            const sel = document.getElementById('assignAdminSelect');
            const verifyRow = document.getElementById('assignAdminVerifyPwdRow');
            const createRow = document.getElementById('assignAdminCreatePwdRow');
            const verifyInput = document.getElementById('assignAdminVerifyPwdInput');
            const newPwdInput = document.getElementById('assignAdminNewPwdInput');
            const confirmPwdInput = document.getElementById('assignAdminConfirmPwdInput');
            if (!sel) return;
            const target = profilesMeta.profiles.find(p => p.id === sel.value);
            const hasPwd = !!(target && target.passwordHash);
            if (verifyRow) verifyRow.style.display = hasPwd ? 'block' : 'none';
            if (createRow) createRow.style.display = hasPwd ? 'none' : 'flex';
            if (verifyInput) verifyInput.required = hasPwd;
            if (newPwdInput) newPwdInput.required = !hasPwd;
            if (confirmPwdInput) confirmPwdInput.required = !hasPwd;
        }

        async function handleAssignAdminSubmit(e) {
            e.preventDefault();
            const sel = document.getElementById('assignAdminSelect');
            if (!sel || !sel.value) return;
            const target = profilesMeta.profiles.find(p => p.id === sel.value && !isTempImportedProfile(p));
            if (!target) return;

            if (target.passwordHash) {
                const inputPwd = document.getElementById('assignAdminVerifyPwdInput').value;
                if ((await sha256(inputPwd)) !== target.passwordHash) {
                    await showNotice("❌ 密碼驗證錯誤，無法指定管理人！", "驗證失敗", "error");
                    document.getElementById('assignAdminVerifyPwdInput').value = '';
                    document.getElementById('assignAdminVerifyPwdInput').focus();
                    return;
                }
            } else {
                const newPwd = document.getElementById('assignAdminNewPwdInput').value;
                const confirmPwd = document.getElementById('assignAdminConfirmPwdInput').value;
                if (!newPwd || newPwd.length < 4) {
                    await showNotice("⚠️ 管理人密碼長度不得少於 4 碼！", "密碼長度不足", "error");
                    return;
                }
                if (newPwd !== confirmPwd) {
                    await showNotice("❌ 兩次輸入的密碼不一致！", "密碼不一致", "error");
                    return;
                }
                target.passwordHash = await sha256(newPwd);
            }

            profilesMeta.adminProfileId = target.id;
            await persistProfilesMeta();
            closeAssignAdminModal();
            renderProfileList();
            await updateUIState();
            await showNotice(`👑 已成功指定【${target.name}】為本機唯一管理人！\n日後僅管理人登入時可刪除本機使用者及臨時匯入帳號。`, "管理人設定完成", "success");
        }

        async function openTransferAdminModal() {
            if (!isCurrentUserAdmin()) {
                await showNotice("僅限現任管理人可移交管理權限。", "權限不足", "error");
                return;
            }
            const adminProf = getAdminProfileObj();
            const candidates = getRegularProfiles().filter(p => p.id !== adminProf.id);
            if (candidates.length === 0) {
                await showNotice("目前本機尚無其他正式身分可供移交（臨時匯入身分不可擔任管理人）。\n若要移交管理權，請先於「切換／選擇身分」建立另一位本機正式身分。", "尚無可移交對象", "info");
                return;
            }
            if (!adminProf.passwordHash) {
                await showNotice("移交管理人前，請先為現任管理人設定保護密碼以完成身分授權！", "請先設定管理人密碼", "info");
                openPasswordSetupModal();
                return;
            }

            const sel = document.getElementById('transferAdminTargetSelect');
            const pwdLabel = document.getElementById('transferAdminPwdLabel');
            const pwdInput = document.getElementById('transferAdminPwdInput');
            sel.innerHTML = '';
            candidates.forEach(p => {
                const opt = document.createElement('option');
                opt.value = p.id;
                opt.textContent = p.name + (p.passwordHash ? '' : '（建議接任後設定密碼）');
                sel.appendChild(opt);
            });
            if (pwdLabel) pwdLabel.innerText = `2. 請輸入現任管理人【${adminProf.name}】的保護密碼以授權移交：`;
            if (pwdInput) pwdInput.value = '';
            document.getElementById('transferAdminModal').classList.add('show');
            setTimeout(() => pwdInput && pwdInput.focus(), 120);
        }

        function closeTransferAdminModal() {
            const modal = document.getElementById('transferAdminModal');
            if (modal) modal.classList.remove('show');
        }

        async function handleTransferAdminSubmit(e) {
            e.preventDefault();
            if (!isCurrentUserAdmin()) {
                closeTransferAdminModal();
                return;
            }
            const adminProf = getAdminProfileObj();
            const targetId = document.getElementById('transferAdminTargetSelect').value;
            const nextAdmin = profilesMeta.profiles.find(p => p.id === targetId && !isTempImportedProfile(p) && p.id !== adminProf.id);
            if (!nextAdmin) return;

            const inputPwd = document.getElementById('transferAdminPwdInput').value;
            if ((await sha256(inputPwd)) !== adminProf.passwordHash) {
                await showNotice("❌ 現任管理人密碼驗證錯誤，移交已取消！", "驗證失敗", "error");
                document.getElementById('transferAdminPwdInput').value = '';
                document.getElementById('transferAdminPwdInput').focus();
                return;
            }

            profilesMeta.adminProfileId = nextAdmin.id;
            await persistProfilesMeta();
            closeTransferAdminModal();
            await updateUIState();
            renderProfileList();
            await showNotice(`👑 已成功將本機唯一管理人權限移交給【${nextAdmin.name}】！\n您目前身分已轉為一般本機使用者。`, "管理權移交完成", "success");
        }

        function closeDeleteProfileModal() {
            document.getElementById('deleteProfileModal').classList.remove('show');
            pendingProfileIdToDelete = null;
        }

        function openPasswordSetupModal() {
            const current = getActiveProfileObj();
            if (!current || !isSessionVerifiedUnlocked()) return;

            document.getElementById('oldPwdRow').style.display = current.passwordHash ? 'block' : 'none';
            document.getElementById('oldPwdInput').value = '';
            document.getElementById('newSetupPwdInput').value = '';
            document.getElementById('confirmSetupPwdInput').value = '';
            document.getElementById('setupPasswordModal').classList.add('show');
            if (typeof refreshBiometricSetupUI === 'function') refreshBiometricSetupUI();
        }

        function closePasswordSetupModal() { document.getElementById('setupPasswordModal').classList.remove('show'); }

        async function handleSavePasswordSetup(e) {
            e.preventDefault();
            const current = getActiveProfileObj();
            if (!current) return;

            const oldPwd = document.getElementById('oldPwdInput').value;
            const newPwd = document.getElementById('newSetupPwdInput').value;
            const confirmPwd = document.getElementById('confirmSetupPwdInput').value;

            if (current.passwordHash && (await sha256(oldPwd)) !== current.passwordHash) {
                await showNotice("❌ 原密碼驗證錯誤，無法修改！", "驗證失敗", "error");
                return;
            }
            if (newPwd !== confirmPwd) {
                await showNotice("❌ 兩次輸入的新密碼不一致！", "密碼不一致", "error");
                return;
            }

            if (!newPwd) {
                current.passwordHash = null;
                if (typeof removeProfileBiometricCred === 'function') removeProfileBiometricCred(current.id);
                try { sessionStorage.removeItem('SESSION_PWD_' + current.id); } catch (err) {}
                await showNotice("✅ 已解除密碼保護，此身分恢復為無密碼狀態。", "設定更新", "success");
            } else {
                current.passwordHash = await sha256(newPwd);
                markProfileUnlockedInSession(current.id, newPwd);
                await showNotice("🔒 密碼設定成功！下次進入系統時必須輸入此密碼驗證。", "設定更新", "success");
            }

            await persistProfilesMeta();
            await updateUIState();
            closePasswordSetupModal();
        }

        window.__FlowSystemCloudBridge = {
            buildEncryptedBackup: async function() {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分才能進行雲端加密推送！", "尚未解鎖身分", "info");
                    openProfileModal();
                    return null;
                }
                const freshModules = await saveCurrentProfileSnapshot();
                const current = getActiveProfileObj();
                const clientName = current ? current.name.replace(/_臨時匯入$/, '').trim() || current.name : "Personal";
                const rawSnapshot = await raceTimeout(AppStorage.getItem(PROFILE_STORE_PREFIX + current.id), 1000, safeLocalGet(PROFILE_STORE_PREFIX + current.id));
                const snapshotData = rawSnapshot ? (typeof rawSnapshot === 'string' ? JSON.parse(rawSnapshot) : rawSnapshot) : {};
                const exportThemeCopy = { ...themeSettings };
                const singlePayload = {
                    brand: "Personal LifeStyle",
                    architectureVersion: "SYS_01-18_FullSuite",
                    exportDate: new Date().toISOString(),
                    clientName: clientName,
                    profileSettings: {
                        avatarDataUrl: (current && current.avatarDataUrl) ? current.avatarDataUrl : null,
                        avatarFrame: (current && current.avatarFrame) ? current.avatarFrame : 'classic',
                        accentColor: (current && current.accentColor) ? current.accentColor : DEFAULT_ACCENT_COLOR,
                        subtitle: (current && current.subtitle) ? current.subtitle : '',
                        motto: (current && current.motto) ? current.motto : '',
                        bio: (current && current.bio) ? current.bio : '',
                        heroPoem: (current && current.heroPoem) ? current.heroPoem : '',
                        heroCustomStyle: (current && current.heroCustomStyle) ? current.heroCustomStyle : null,
                        pinnedModules: (current && Array.isArray(current.pinnedModules)) ? current.pinnedModules : [],
                        lastModuleCategory: (current && VALID_MODULE_CATEGORIES.includes(current.lastModuleCategory)) ? current.lastModuleCategory : 'all',
                        recentModules: (current && Array.isArray(current.recentModules)) ? current.recentModules : [],
                        moduleNotes: (current && current.moduleNotes && typeof current.moduleNotes === 'object') ? current.moduleNotes : {},
                        healthKpiVisibility: (typeof loadHealthKpiVisibilityMap === 'function') ? loadHealthKpiVisibilityMap() : null,
                        smartImportMerchantMem: (() => { try { const r = localStorage.getItem('SYS04_SMART_IMPORT_MERCHANT_MEM_V1'); return r ? JSON.parse(r) : null; } catch(e) { return null; } })(),
                        smartImportBankTpl: (() => { try { const r = localStorage.getItem('SYS04_SMART_IMPORT_BANK_TPL_V1'); return r ? JSON.parse(r) : null; } catch(e) { return null; } })()
                    },
                    themeSettings: exportThemeCopy,
                    customStickers: Array.isArray(customStickersList) ? customStickersList.slice(0, MAX_CUSTOM_STICKERS) : [],
                    modules: {}
                };
                const fallbackRead = freshModules || await readAllModulesSnapshotOnce();
                Object.keys(MODULE_STORAGE_KEYS).forEach((key) => {
                    const snapshotVal = snapshotData[key];
                    const storageVal = fallbackRead[key];
                    singlePayload.modules[key] = (snapshotVal !== undefined && snapshotVal !== null) ? snapshotVal : storageVal;
                });
                let targetPassword = null;
                if (current && current.passwordHash) {
                    targetPassword = getProfileSessionPassword(current.id);
                    if (!targetPassword) {
                        targetPassword = await showPrompt(`【${clientName}】受密碼保護，請確認帳戶密碼以進行 AES-GCM 雲端加密推送：`, "", true, "雲端加密推送密碼確認");
                        if (!targetPassword) return null;
                        if ((await sha256(targetPassword)) !== current.passwordHash) {
                            await showNotice("❌ 密碼不正確，取消雲端推送！", "驗證失敗", "error");
                            return null;
                        }
                    }
                } else {
                    targetPassword = await showPrompt(`【身分安全防護機制】\n此身分【${clientName}】未設定密碼，請設定一組雲端加密保護密碼（至少 4 碼）：`, "", true, "設定雲端備份保護密碼");
                    if (!targetPassword || targetPassword.length < 4) {
                        await showNotice("⚠️ 密碼長度不得少於 4 碼，已取消推送！", "密碼長度不足", "error");
                        return null;
                    }
                }
                const encryptedPayload = await encryptObjectWithPassword(singlePayload, targetPassword);
                return { clientName, encryptedPayload, fallbackRead };
            },
            markBackupCompleted: async function(fallbackRead) {
                const current = getActiveProfileObj();
                if (!current) return;
                current.lastExportAt = new Date().toISOString();
                current.unsavedChangesCount = 0;
                hasShownMandatoryLockModalForProfileId = null;
                closeMandatoryBackupLockModal();
                await persistProfilesMeta();
                if (window.AppStorage && typeof AppStorage.resetBackupTracker === 'function') {
                    raceTimeout(AppStorage.resetBackupTracker(), 500, null).catch(() => {});
                }
                await refreshHubStatus(fallbackRead);
            }
        };

        async function promptExportSingleProfile(silentSuccessNotice = false) {
            if (!isSessionVerifiedUnlocked()) {
                await showNotice("請先選定並解鎖操作身分才能進行匯出！", "尚未解鎖身分", "info");
                openProfileModal();
                return false;
            }

            const freshModules = await saveCurrentProfileSnapshot();
            const current = getActiveProfileObj();
            const clientName = current ? current.name.replace(/_臨時匯入$/, '').trim() || current.name : "Personal";

            const rawSnapshot = await raceTimeout(AppStorage.getItem(PROFILE_STORE_PREFIX + current.id), 1000, safeLocalGet(PROFILE_STORE_PREFIX + current.id));
            const snapshotData = rawSnapshot ? (typeof rawSnapshot === 'string' ? JSON.parse(rawSnapshot) : rawSnapshot) : {};

            const exportThemeCopy = { ...themeSettings };
            const singlePayload = {
                brand: "Personal LifeStyle",
                architectureVersion: "SYS_01-18_FullSuite",
                exportDate: new Date().toISOString(),
                clientName: clientName,
                profileSettings: {
                    avatarDataUrl: (current && current.avatarDataUrl) ? current.avatarDataUrl : null,
                    avatarFrame: (current && current.avatarFrame) ? current.avatarFrame : 'classic',
                    accentColor: (current && current.accentColor) ? current.accentColor : DEFAULT_ACCENT_COLOR,
                    subtitle: (current && current.subtitle) ? current.subtitle : '',
                    motto: (current && current.motto) ? current.motto : '',
                    bio: (current && current.bio) ? current.bio : '',
                    heroPoem: (current && current.heroPoem) ? current.heroPoem : '',
                    heroCustomStyle: (current && current.heroCustomStyle) ? current.heroCustomStyle : null,
                    pinnedModules: (current && Array.isArray(current.pinnedModules)) ? current.pinnedModules : [],
                    lastModuleCategory: (current && VALID_MODULE_CATEGORIES.includes(current.lastModuleCategory)) ? current.lastModuleCategory : 'all',
                    recentModules: (current && Array.isArray(current.recentModules)) ? current.recentModules : [],
                    moduleNotes: (current && current.moduleNotes && typeof current.moduleNotes === 'object') ? current.moduleNotes : {},
                    healthKpiVisibility: (typeof loadHealthKpiVisibilityMap === 'function') ? loadHealthKpiVisibilityMap() : null,
                    smartImportMerchantMem: (() => { try { const r = localStorage.getItem('SYS04_SMART_IMPORT_MERCHANT_MEM_V1'); return r ? JSON.parse(r) : null; } catch(e) { return null; } })(),
                    smartImportBankTpl: (() => { try { const r = localStorage.getItem('SYS04_SMART_IMPORT_BANK_TPL_V1'); return r ? JSON.parse(r) : null; } catch(e) { return null; } })()
                },
                themeSettings: exportThemeCopy,
                customStickers: Array.isArray(customStickersList) ? customStickersList.slice(0, MAX_CUSTOM_STICKERS) : [],
                modules: {}
            };

            const fallbackRead = freshModules || await readAllModulesSnapshotOnce();
            Object.keys(MODULE_STORAGE_KEYS).forEach((key) => {
                const snapshotVal = snapshotData[key];
                const storageVal = fallbackRead[key];
                singlePayload.modules[key] = (snapshotVal !== undefined && snapshotVal !== null) ? snapshotVal : storageVal;
            });

            const now = new Date();
            const dateStamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
            let targetPassword = null;

            if (current && current.passwordHash) {
                targetPassword = getProfileSessionPassword(current.id);
                if (!targetPassword) {
                    targetPassword = await showPrompt(`【${clientName}】受密碼保護，請確認帳戶密碼以進行 AES-GCM 加密匯出：`, "", true, "加密匯出密碼確認");
                    if (!targetPassword) return false;
                    if ((await sha256(targetPassword)) !== current.passwordHash) {
                        await showNotice("❌ 密碼不正確，取消匯出！", "驗證失敗", "error");
                        return false;
                    }
                }
            } else {
                targetPassword = await showPrompt(`【身分安全防護機制】\n此身分【${clientName}】未設定密碼，為確保資產隱私，請設定一組專屬備份保護密碼（至少 4 碼）：`, "", true, "設定備份保護密碼");
                if (!targetPassword || targetPassword.length < 4) {
                    await showNotice("⚠️ 密碼長度不得少於 4 碼，匯出已取消！", "密碼長度不足", "error");
                    return false;
                }
            }

            try {
                const encryptedPayload = await encryptObjectWithPassword(singlePayload, targetPassword);
                const filename = `Personal_LifeStyle_[${clientName}]_${dateStamp}_Encrypted.json`;
                triggerDownload(encryptedPayload, filename);

                if (current) {
                    current.lastExportAt = new Date().toISOString();
                    current.unsavedChangesCount = 0;
                    hasShownMandatoryLockModalForProfileId = null;
                    closeMandatoryBackupLockModal();
                    await persistProfilesMeta();
                    if (window.AppStorage && typeof AppStorage.resetBackupTracker === 'function') {
                        raceTimeout(AppStorage.resetBackupTracker(), 500, null).catch(() => {});
                    }
                    await refreshHubStatus(fallbackRead);
                    await updateUIState(fallbackRead);
                }

                if (!silentSuccessNotice) {
                    await showNotice(`🔒 已成功為【${clientName}】以 AES-GCM 256-bit 高強度加密匯出專屬備份檔（含 ${MODULES_CATALOG.length} 大系統資料、個人檔案、全部主題特效與貼圖設定）！`, "匯出成功", "success");
                }
                return true;
            } catch (err) {
                await showNotice("❌ 加密打包失敗：" + err.message, "匯出失敗", "error");
                return false;
            }
        }

        /* 改用 Blob + ObjectURL 下載，避免大容量資料觸發 Data URL 長度限制 */
        function triggerDownload(dataObj, filename) {
            const jsonStr = JSON.stringify(dataObj, null, 2);
            const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const dlAnchor = document.createElement('a');
            dlAnchor.href = url;
            dlAnchor.download = filename;
            document.body.appendChild(dlAnchor);
            dlAnchor.click();
            dlAnchor.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
        }

        function importBackupAsLogin(event) {
            const tempCb = document.getElementById('modalTempDeviceCheckbox');
            isBackupLoginFlow = true;
            pendingTempModeOnBackupLogin = !!(tempCb && tempCb.checked);
            importAnyBackup(event);
        }

        function resetBackupLoginFlowFlags() {
            isBackupLoginFlow = false;
            pendingTempModeOnBackupLogin = false;
            lastDecryptedFilePassword = null;
        }

        function importAnyBackup(event) {
            const file = event.target.files[0];
            if (!file) {
                resetBackupLoginFlowFlags();
                return;
            }

            const reader = new FileReader();
            reader.onload = async function(e) {
                try {
                    const parsed = JSON.parse(e.target.result);
                    if (parsed && parsed.isEncrypted && parsed.ciphertext && parsed.salt && parsed.iv) {
                        pendingEncryptedFilePayload = parsed;
                        document.getElementById('fileDecryptPasswordInput').value = '';
                        document.getElementById('fileDecryptModal').classList.add('show');
                        setTimeout(() => document.getElementById('fileDecryptPasswordInput').focus(), 150);
                        event.target.value = '';
                        return;
                    }
                    lastDecryptedFilePassword = null;
                    await processDecryptedPayload(parsed);
                    event.target.value = '';
                } catch (err) {
                    resetBackupLoginFlowFlags();
                    await showNotice("❌ 檔案解析失敗，請確認檔案格式是否正確。", "解析失敗", "error");
                    event.target.value = '';
                }
            };
            reader.readAsText(file);
        }

        async function handleFileDecryptSubmit(e) {
            e.preventDefault();
            const pwd = document.getElementById('fileDecryptPasswordInput').value;
            if (!pwd || !pendingEncryptedFilePayload) return;

            if (isBackupLoginFlow && window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.primeOnGesture === 'function') {
                window.HubRetroAudioEngine.primeOnGesture();
            }
            try {
                const decryptedObj = await decryptObjectWithPassword(pendingEncryptedFilePayload, pwd);
                lastDecryptedFilePassword = pwd;
                document.getElementById('fileDecryptModal').classList.remove('show');
                pendingEncryptedFilePayload = null;
                if (!isBackupLoginFlow) {
                    await showNotice("🔓 密碼正確，檔案解密成功！", "解密成功", "success");
                }
                await processDecryptedPayload(decryptedObj);
            } catch (err) {
                if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.cancelPrime === 'function') {
                    window.HubRetroAudioEngine.cancelPrime();
                }
                await showNotice("❌ 解密失敗！密碼不符或檔案內容損毀。", "解密失敗", "error");
                document.getElementById('fileDecryptPasswordInput').value = '';
                document.getElementById('fileDecryptPasswordInput').focus();
            }
        }

        function closeFileDecryptModal() {
            document.getElementById('fileDecryptModal').classList.remove('show');
            pendingEncryptedFilePayload = null;
            resetBackupLoginFlowFlags();
        }

        async function processDecryptedPayload(parsed) {
            if (typeof clearWorkspaceKeepAliveCache === 'function') {
                try { clearWorkspaceKeepAliveCache(); } catch (e) {}
            }
            if (parsed && parsed.packageType === "LIFESTYLE_ALL_PROFILES_PACKAGE" && parsed.profilesMeta) {
                const count = (parsed.profilesMeta.profiles || []).length;
                if (await showConfirm(`偵測到舊版【多帳號封存備份檔】（內含 ${count} 位使用者紀錄）。\n\n🛡️ 安全保護啟動：\n為防止覆蓋您本機現有的任何資料，系統將採取「安全附掛」方式，將其建立為全新獨立身分。\n\n是否確認以獨立身分安全新增匯入？`, "偵測到多帳號備份檔", "確認安全新增", "取消")) {
                    for (const p of parsed.profilesMeta.profiles) {
                        const newId = "user_" + Date.now() + "_" + Math.random().toString(36).substr(2, 4);
                        profilesMeta.profiles.push({
                            id: newId, name: p.name + "_匯入", passwordHash: p.passwordHash || null,
                            createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
                            lastExportAt: new Date().toISOString(), unsavedChangesCount: 0, pinnedModules: []
                        });
                        const profileData = (parsed.profilesData && parsed.profilesData[p.id]) ? parsed.profilesData[p.id] : {};
                        await raceTimeout(AppStorage.setItem(PROFILE_STORE_PREFIX + newId, JSON.stringify(profileData)), 1000, null);
                    }
                    await persistProfilesMeta();
                    await updateUIState();
                    renderProfileList();
                    await showNotice(`🎉 已安全將 ${count} 位身分獨立新增至身分清單中，本機原有資料毫髮無傷！`, "匯入完成", "success");
                }
                return;
            }

            if (parsed && parsed.modules && typeof parsed.modules === 'object') {
                const targetName = parsed.clientName || "匯入帳戶";
                const ps = (parsed.profileSettings && typeof parsed.profileSettings === 'object') ? parsed.profileSettings : {};
                const viaBackupLogin = isBackupLoginFlow;
                const useTempMode = viaBackupLogin && pendingTempModeOnBackupLogin;
                const filePlainPwd = lastDecryptedFilePassword;

                let choice = true;
                if (!viaBackupLogin) {
                    choice = await showConfirm(`偵測到【${targetName}】的專屬全套備份檔！\n\n點擊【建立全新獨立身分】（推薦，完全不影響現有帳號）。\n點擊【覆蓋至當前身分】則更新至目前操作的帳戶。`, "全套備份匯入方式", "建立全新獨立身分", "覆蓋至當前身分");
                }

                const importedThemeRaw = (parsed.themeSettings && typeof parsed.themeSettings === 'object') ? parsed.themeSettings : null;
                const importedStickers = Array.isArray(parsed.customStickers) ? parsed.customStickers.slice(0, MAX_CUSTOM_STICKERS) : null;

                async function restoreImportedThemeAssetsForProfile(targetProfObj) {
                    if (!targetProfObj) return;
                    if (importedThemeRaw) {
                        const normalized = normalizeThemeSettingsObj(importedThemeRaw);
                        const bgData = normalized.customBgImage || null;
                        const slim = { ...normalized };
                        delete slim.customBgImage;
                        delete slim.customStickerDataUrl;
                        targetProfObj.themeSettings = slim;
                        if (bgData) {
                            await raceTimeout(writeToDedicatedStickerIDB(bgData, getScopedBgKey(targetProfObj.id)), 4500, false).catch(() => {});
                        } else {
                            await deleteFromDedicatedStickerIDB(getScopedBgKey(targetProfObj.id)).catch(() => {});
                        }
                    }
                    if (importedStickers) {
                        customStickersList = importedStickers;
                        await saveCustomStickersToStorage(targetProfObj.id);
                    }
                }

                if (choice) {
                    if (profilesMeta.currentProfileId && isSessionVerifiedUnlocked()) {
                        await saveCurrentProfileSnapshot();
                    }
                    const newId = "user_" + Date.now();
                    const cleanBaseName = targetName.replace(/(_臨時匯入|_匯入)+$/, '').trim() || targetName;
                    const resolvedName = useTempMode
                        ? `${cleanBaseName}_臨時匯入`
                        : (viaBackupLogin ? cleanBaseName : `${cleanBaseName}_匯入`);
                    const resolvedPwdHash = (viaBackupLogin && filePlainPwd) ? await sha256(filePlainPwd) : null;

                    const newProfile = {
                        id: newId, name: resolvedName, passwordHash: resolvedPwdHash,
                        isTempImported: !!useTempMode,
                        avatarDataUrl: ps.avatarDataUrl || null,
                        avatarFrame: ps.avatarFrame || 'classic',
                        accentColor: ps.accentColor || DEFAULT_ACCENT_COLOR,
                        subtitle: ps.subtitle || '', motto: ps.motto || '', bio: ps.bio || '',
                        heroPoem: ps.heroPoem || '', heroCustomStyle: ps.heroCustomStyle || null,
                        pinnedModules: Array.isArray(ps.pinnedModules) ? ps.pinnedModules : [],
                        lastModuleCategory: VALID_MODULE_CATEGORIES.includes(ps.lastModuleCategory) ? ps.lastModuleCategory : 'all',
                        recentModules: Array.isArray(ps.recentModules) ? ps.recentModules : [],
                        moduleNotes: (ps.moduleNotes && typeof ps.moduleNotes === 'object') ? ps.moduleNotes : {},
                        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
                        lastExportAt: parsed.exportDate || new Date().toISOString(), unsavedChangesCount: 0
                    };
                    // 若為全新裝置換機還原（非臨時模式且原本僅有空的預設帳戶），自動升級為本機管理人
                    if (viaBackupLogin && !useTempMode && !hasEstablishedDeviceOwner()) {
                        profilesMeta.adminProfileId = newId;
                    }
                    profilesMeta.profiles.push(newProfile);
                    profilesMeta.currentProfileId = newId;
                    markProfileUnlockedInSession(newId, (viaBackupLogin && filePlainPwd) ? filePlainPwd : null);
                    if (useTempMode) setTempDeviceModeForProfile(newId, true);

                    await restoreImportedThemeAssetsForProfile(newProfile);
                    if (ps.healthKpiVisibility && typeof ps.healthKpiVisibility === 'object' && typeof saveHealthKpiVisibilityMap === 'function') {
                        saveHealthKpiVisibilityMap(ps.healthKpiVisibility);
                        if (typeof applyHealthKpiVisibility === 'function') applyHealthKpiVisibility();
                    }
                    try {
                        if (ps.smartImportMerchantMem && typeof ps.smartImportMerchantMem === 'object') {
                            localStorage.setItem('SYS04_SMART_IMPORT_MERCHANT_MEM_V1', JSON.stringify(ps.smartImportMerchantMem));
                        }
                        if (ps.smartImportBankTpl && typeof ps.smartImportBankTpl === 'object') {
                            localStorage.setItem('SYS04_SMART_IMPORT_BANK_TPL_V1', JSON.stringify(ps.smartImportBankTpl));
                        }
                    } catch (e) {}
                    await raceTimeout(AppStorage.setItem(PROFILE_STORE_PREFIX + newId, JSON.stringify(parsed.modules)), 1000, null);
                    await loadProfileDataToStorage(newId);
                    await persistProfilesMeta();
                    await loadAccountThemeAndAssets(newId);
                    broadcastProfileChanged(newId);
                    hasShownMandatoryLockModalForProfileId = null;
                    resetBackupLoginFlowFlags();
                    try {
                        await updateUIState();
                    } catch (uiErr) {
                        console.warn('[processDecryptedPayload] updateUIState 異常:', uiErr);
                    } finally {
                        const gateEl = document.getElementById('profileModalBackdrop');
                        if (gateEl) gateEl.classList.remove('show');
                    }
                    if (viaBackupLogin) {
                        switchToHeroView(null, true);
                        if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.triggerAutoPlayOnLogin === 'function') {
                            window.HubRetroAudioEngine.triggerAutoPlayOnLogin();
                        }
                    }

                    scheduleHubAutoQuoteSync(450);
                    if (viaBackupLogin && useTempMode) {
                        const pwdNote = resolvedPwdHash ? '（已沿用原備份密碼）' : '';
                        await showNotice(`🔓 歡迎回來【${newProfile.name}】！已於公用電腦臨時模式完成還原登入並載入 ${MODULES_CATALOG.length} 大系統與主題特效${pwdNote}。\n\n🛡️ 使用完畢請點擊「安全離席」以備份並清空本機；若直接關閉視窗，系統將不儲存變更並自動刪除此臨時匯入資料。`, "臨時模式登入成功", "success");
                    } else if (viaBackupLogin) {
                        const pwdNote = resolvedPwdHash ? '（已沿用原備份密碼）' : '';
                        await showNotice(`🎉 歡迎回來【${newProfile.name}】！已完成換機還原並登入 ${MODULES_CATALOG.length} 大系統、個人檔案與主題特效${pwdNote}，此身分已長期保留於本機。`, "快速還原登入成功", "success");
                    } else {
                        await showNotice(`🎉 已建立並安全切換至新身分【${newProfile.name}】（含主題特效與個人檔案完整還原）！`, "匯入成功", "success");
                    }
                } else {
                    if (!isSessionVerifiedUnlocked()) {
                        await showNotice("尚未選定並驗證身分，請先選擇並解鎖要覆蓋的身分！", "未解鎖身分", "error");
                        return;
                    }
                    const current = getActiveProfileObj();
                    if (current) {
                        if (parsed.profileSettings && typeof parsed.profileSettings === 'object') {
                            current.avatarDataUrl = ps.avatarDataUrl ? ps.avatarDataUrl : (current.avatarDataUrl || null);
                            current.avatarFrame = ps.avatarFrame || current.avatarFrame || 'classic';
                            current.accentColor = ps.accentColor || current.accentColor || DEFAULT_ACCENT_COLOR;
                            current.subtitle = ps.subtitle !== undefined ? ps.subtitle : (current.subtitle || '');
                            current.motto = ps.motto !== undefined ? ps.motto : (current.motto || '');
                            current.bio = ps.bio !== undefined ? ps.bio : (current.bio || '');
                            current.heroPoem = ps.heroPoem !== undefined ? ps.heroPoem : (current.heroPoem || '');
                            if (ps.heroCustomStyle !== undefined) current.heroCustomStyle = ps.heroCustomStyle;
                            if (Array.isArray(ps.pinnedModules)) current.pinnedModules = ps.pinnedModules;
                            if (VALID_MODULE_CATEGORIES.includes(ps.lastModuleCategory)) current.lastModuleCategory = ps.lastModuleCategory;
                            if (Array.isArray(ps.recentModules)) current.recentModules = ps.recentModules;
                            if (ps.moduleNotes && typeof ps.moduleNotes === 'object') current.moduleNotes = ps.moduleNotes;
                        }
                        await restoreImportedThemeAssetsForProfile(current);
                    if (ps.healthKpiVisibility && typeof ps.healthKpiVisibility === 'object' && typeof saveHealthKpiVisibilityMap === 'function') {
                        saveHealthKpiVisibilityMap(ps.healthKpiVisibility);
                        if (typeof applyHealthKpiVisibility === 'function') applyHealthKpiVisibility();
                    }
                    try {
                        if (ps.smartImportMerchantMem && typeof ps.smartImportMerchantMem === 'object') {
                            localStorage.setItem('SYS04_SMART_IMPORT_MERCHANT_MEM_V1', JSON.stringify(ps.smartImportMerchantMem));
                        }
                        if (ps.smartImportBankTpl && typeof ps.smartImportBankTpl === 'object') {
                            localStorage.setItem('SYS04_SMART_IMPORT_BANK_TPL_V1', JSON.stringify(ps.smartImportBankTpl));
                        }
                    } catch (e) {}
                        current.lastExportAt = parsed.exportDate || new Date().toISOString();
                        current.unsavedChangesCount = 0;
                    }
                    await raceTimeout(AppStorage.setItem(PROFILE_STORE_PREFIX + profilesMeta.currentProfileId, JSON.stringify(parsed.modules)), 1000, null);
                    await loadProfileDataToStorage(profilesMeta.currentProfileId);
                    await persistProfilesMeta();
                    await loadAccountThemeAndAssets(profilesMeta.currentProfileId);
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    resetBackupLoginFlowFlags();
                    try {
                        await updateUIState();
                    } catch (uiErr) {
                        console.warn('[processDecryptedPayload] updateUIState 異常:', uiErr);
                    } finally {
                        const gateEl = document.getElementById('profileModalBackdrop');
                        if (gateEl) gateEl.classList.remove('show');
                    }
                    await showNotice("✅ 已成功將備份（含主題特效與個人設定）更新至當前操作身分中！", "覆蓋更新成功", "success");
                }
                return;
            }

            if (Array.isArray(parsed) && parsed[0] && parsed[0].hasOwnProperty('divEtfVal') && parsed[0].hasOwnProperty('capEtfVal')) {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入年度資產整合試算表！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_10 年度資產明細整合試算表」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys10, JSON.stringify(parsed)), 800, null);
                    const y1 = parsed[0] || {};
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys10_cfg, JSON.stringify({
                        startYear: y1.year || 0, startAge: y1.age || 0, years: parsed.length,
                        divPriceReturn: ((y1.divPriceReturn || 0) * 100), divYield: ((y1.divYield || 0) * 100),
                        capPriceReturn: ((y1.capPriceReturn || 0) * 100), inflation: ((y1.inflation || 0) * 100),
                        marginRate: ((y1.marginRate || 0) * 100), annualInvest: y1.investExpense || 0,
                        allocDiv: ((y1.allocDivRatio || 0) * 100), allocCap: ((y1.allocCapRatio || 0) * 100)
                    })), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原年度資產整合試算表與推演參數資料！", "復原完成", "success");
                }
                return;
            }

            const isSys04Payload = parsed && (
                parsed.detailsData !== undefined || parsed.schemaVersion !== undefined ||
                (parsed.version && (parsed.version.startsWith("4.") || parsed.version === "4.0-FullSystem" || parsed.version === "3.6-PlanB"))
            );

            if (isSys04Payload) {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入流水帳備份！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_04 個人現金流流水帳」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys04, JSON.stringify(parsed)), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原流水帳資料！可點擊 SYS_04 進入檢視。", "復原完成", "success");
                }
                return;
            }

            if (parsed && (parsed.config && parsed.data && Array.isArray(parsed.data))) {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入年度財務規劃甘特圖！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_11 年度財務規劃甘特圖」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys11_gantt_cfg, JSON.stringify(parsed.config)), 800, null);
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys11_gantt_data, JSON.stringify(parsed.data)), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原年度財務規劃甘特圖數據與排程設定！", "復原完成", "success");
                }
                return;
            }

            if (parsed && ((parsed.currentAssets && Array.isArray(parsed.currentAssets)) || (parsed.assets && Array.isArray(parsed.assets))) && parsed.hasOwnProperty('rebalanceMode')) {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入資產配置試算資料！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_12 資產配置比例調整與年化報酬試算」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys12_asset_alloc, JSON.stringify(parsed)), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原資產配置比例調整與年化報酬試算資料！", "復原完成", "success");
                }
                return;
            }

            if (parsed && parsed.categories && Array.isArray(parsed.categories) && parsed.years && typeof parsed.years === 'object') {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入年度目標紀錄資料！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_13 年度目標記錄規劃系統」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys13_goals_tracker, JSON.stringify(parsed)), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原年度目標紀錄規劃數據！可點擊 SYS_13 進入檢視。", "復原完成", "success");
                }
                return;
            }

            // 單模組匯入：SYS_14 房貸與信貸現金流管理系統
            if (parsed && Array.isArray(parsed.properties) && !parsed.modules) {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入房貸與信貸資料！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_14 房貸與信貸現金流管理系統」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys14_real_estate, JSON.stringify(parsed)), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原房貸與信貸現金流數據！可點擊 SYS_14 進入檢視。", "復原完成", "success");
                }
                return;
            }

            // 單模組匯入：SYS_15 保險保障缺口與保費現金流系統
            if (parsed && Array.isArray(parsed.policies) && !parsed.modules) {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入保險保障與保單資料！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_15 保險保障缺口與保費現金流系統」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys15_insurance, JSON.stringify(parsed)), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原保險保障缺口與保單數據！可點擊 SYS_15 進入檢視。", "復原完成", "success");
                }
                return;
            }

            // 單模組匯入：SYS_07 ETF 投資組合與單筆明細
            if (parsed && parsed.accounts && typeof parsed.accounts === 'object' && !parsed.modules) {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入 SYS_07 投資組合備份！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_07 ETF 投資組合與單筆明細」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys07, JSON.stringify(parsed)), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原 SYS_07 ETF 投資組合資料！", "復原完成", "success");
                }
                return;
            }

            // 單模組匯入：SYS_08 ETF 未來配息與收益試算
            if (parsed && Array.isArray(parsed.targets)) {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入 SYS_08 未來配息試算備份！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_08 ETF 未來配息與收益試算」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys08, JSON.stringify(parsed)), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原 SYS_08 ETF 未來配息與收益資料！", "復原完成", "success");
                }
                return;
            }

            // 單模組匯入：SYS_09 股票質押試算與動態管理
            if (parsed && Array.isArray(parsed.pledges)) {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入 SYS_09 股票質押備份！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_09 股票質押試算與動態管理」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys09, JSON.stringify(parsed)), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原 SYS_09 股票質押管理資料！", "復原完成", "success");
                }
                return;
            }

            // 單模組匯入：SYS_10 年度資產明細整合試算
            if (Array.isArray(parsed) && parsed.length > 0 && parsed[0] && (parsed[0].hasOwnProperty('netAsset') || parsed[0].hasOwnProperty('totalAsset'))) {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入 SYS_10 年度資產明細備份！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_10 年度資產明細整合試算」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys10, JSON.stringify(parsed)), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原 SYS_10 年度資產明細試算資料！", "復原完成", "success");
                }
                return;
            }

            // 單模組匯入：SYS_05 綜合所得稅預估與試算
            if (parsed && typeof parsed === 'object' && ((parsed.store && typeof parsed.store === 'object' && parsed.baseStartYear) || parsed.taxDataStore || Object.keys(parsed).some(k => /^\d{4}$/.test(k) && parsed[k] && (parsed[k].hasOwnProperty('salary') || parsed[k].hasOwnProperty('dividend'))))) {
                if (!isSessionVerifiedUnlocked()) {
                    await showNotice("請先選定並解鎖操作身分，再匯入 SYS_05 綜合所得稅備份！", "尚未解鎖身分", "error");
                    return;
                }
                if (await showConfirm(`是否將此「SYS_05 綜合所得稅預估與試算」單獨復原至當前身分【${document.getElementById('profileDisplayName').innerText}】？`, "單模組資料復原")) {
                    await raceTimeout(AppStorage.setItem(MODULE_STORAGE_KEYS.sys05, JSON.stringify(parsed)), 800, null);
                    const shared = await saveCurrentProfileSnapshot();
                    broadcastProfileChanged(profilesMeta.currentProfileId);
                    await updateUIState(shared);
                    await showNotice("✅ 已成功復原 SYS_05 綜合所得稅試算資料！", "復原完成", "success");
                }
                return;
            }

            resetBackupLoginFlowFlags();
            await showNotice("⚠️ 檔案格式不符合！無法辨識此備份檔格式。", "格式不符", "error");
        }

        function handleBackdropClickClose(event, modalId) {
            if (event && event.target && event.target.id === modalId) {
                const el = document.getElementById(modalId);
                if (el) el.classList.remove('show');
            }
        }

        function openSafeExitModal() {
            if (!isSessionVerifiedUnlocked()) {
                openProfileModal();
                return;
            }
            const current = getActiveProfileObj();
            if (!isTempImportedProfile(current)) {
                showNotice("「安全離席」僅供「_臨時匯入」身分使用；本機已建立的正式身分請使用「鎖定系統」。", "僅限臨時匯入身分", "info");
                return;
            }
            const subEl = document.getElementById('safeExitSubTitle');
            if (subEl && current) {
                subEl.innerHTML = `準備自本機徹底抹除身分 <strong>【${current.name.replace(/</g, '&lt;').replace(/>/g, '&gt;')}】</strong> 的所有敏感財務資料，請選擇離席方式：`;
            }
            const modal = document.getElementById('safeExitModal');
            if (modal) modal.classList.add('show');
        }

        function closeSafeExitModal() {
            const modal = document.getElementById('safeExitModal');
            if (modal) modal.classList.remove('show');
        }

        async function executeSafeExit(backupFirst) {
            const current = getActiveProfileObj();
            if (!current || !isSessionVerifiedUnlocked()) {
                closeSafeExitModal();
                return;
            }

            if (backupFirst) {
                closeSafeExitModal();
                const exported = await promptExportSingleProfile(true);
                if (!exported) {
                    await showNotice("尚未完成加密備份，已取消清空本機資料以保護您的紀錄。", "已取消離席清空", "info");
                    return;
                }
            } else {
                const confirmed = await showConfirm(
                    `確定不重新匯出備份，直接自本機徹底抹除【${current.name}】的所有財務資料與設定嗎？\n\n（若本次僅為查閱且您手邊已有最新備份檔，可放心執行清除。）`,
                    "確認直接清空本機資料",
                    "確認徹底清空",
                    "取消"
                );
                if (!confirmed) return;
                closeSafeExitModal();
            }

            const targetId = current.id;
            const targetName = current.name;

            // 1. 清除該身分快照、貼圖與背景圖庫
            await raceTimeout(AppStorage.removeItem(PROFILE_STORE_PREFIX + targetId), 800, null);
            safeLocalRemove(PROFILE_STORE_PREFIX + targetId);
            await deleteFromDedicatedStickerIDB(getScopedStickerKey(targetId));
            await deleteFromDedicatedStickerIDB(getScopedBgKey(targetId));
            safeLocalRemove(`${CUSTOM_STICKERS_CACHE_KEY}_${targetId}`);

            // 2. 清除目前工作區 15 大模組所有鍵值（含 IndexedDB 與 localStorage）
            for (const [key, storageKey] of Object.entries(MODULE_STORAGE_KEYS)) {
                if (key === 'sys04') {
                    for (const alias of SYS04_ALIASES) {
                        await raceTimeout(AppStorage.removeItem(alias), 500, null);
                        safeLocalRemove(alias);
                    }
                } else {
                    await raceTimeout(AppStorage.removeItem(storageKey), 500, null);
                    safeLocalRemove(storageKey);
                }
            }
            if (window.AppStorage && typeof AppStorage.resetBackupTracker === 'function') {
                raceTimeout(AppStorage.resetBackupTracker(), 500, null).catch(() => {});
            }

            // 3. 清除登入憑證、雲端分頁授權權杖與臨時模式旗標
            clearProfileUnlockedState(targetId);
            if (window.FlowGDriveSync && typeof window.FlowGDriveSync.clearSessionAuth === 'function') {
                window.FlowGDriveSync.clearSessionAuth();
            }
            hasShownMandatoryLockModalForProfileId = null;
            closeMandatoryBackupLockModal();

            // 4. 自本機身分清單移除該身分，保留此電腦其他原有帳號
            profilesMeta.profiles = profilesMeta.profiles.filter(p => p.id !== targetId);
            profilesMeta.currentProfileId = profilesMeta.profiles.length > 0 ? profilesMeta.profiles[0].id : null;

            if (profilesMeta.profiles.length === 0) {
                safeLocalRemove(PROFILES_META_KEY);
                safeLocalRemove(THEME_SETTINGS_KEY);
                safeLocalRemove(CUSTOM_STICKERS_CACHE_KEY);
                await raceTimeout(AppStorage.removeItem(PROFILES_META_KEY), 600, null);
                themeSettings = { ...DEFAULT_THEME_SETTINGS };
                customStickersList = [];
                applyActiveTheme();
                applyEdgeDockSettings();
            } else {
                await persistProfilesMeta();
            }

            broadcastProfileChanged(profilesMeta.currentProfileId);
            await updateUIState();
            renderProfileList();
            openProfileModal();

            const prefixMsg = backupFirst ? "🔒 最新加密備份檔已下載完成，且" : "🧹 ";
            await showNotice(`${prefixMsg}已自本機瀏覽器徹底抹除【${targetName}】的所有財務資料、個人檔案與主題設定，本機不留任何殘留紀錄！`, "安全離席完成", "success");
        }

        function recordPendingTempWipeId(profileId) {
            if (!profileId) return;
            try {
                const raw = safeLocalGet(PENDING_TEMP_WIPE_IDS_KEY);
                const list = raw ? JSON.parse(raw) : [];
                if (Array.isArray(list) && !list.includes(profileId)) {
                    list.push(profileId);
                    safeLocalSet(PENDING_TEMP_WIPE_IDS_KEY, JSON.stringify(list));
                }
            } catch (e) {}
        }

        /* 第一道保險：直接按 X 關閉視窗時（非站內跳轉），立刻同步清掉 localStorage 並排程清 IndexedDB */
        function wipeTempProfileSyncOnClose(profileId) {
            if (!profileId) return;
            recordPendingTempWipeId(profileId);

            safeLocalRemove(PROFILE_STORE_PREFIX + profileId);
            safeLocalRemove(`${CUSTOM_STICKERS_CACHE_KEY}_${profileId}`);

            Object.entries(MODULE_STORAGE_KEYS).forEach(([key, storageKey]) => {
                if (key === 'sys04') {
                    SYS04_ALIASES.forEach(alias => safeLocalRemove(alias));
                } else {
                    safeLocalRemove(storageKey);
                }
            });

            clearProfileUnlockedState(profileId);

            profilesMeta.profiles = profilesMeta.profiles.filter(p => p.id !== profileId);
            profilesMeta.currentProfileId = profilesMeta.profiles.length > 0 ? profilesMeta.profiles[0].id : null;

            if (profilesMeta.profiles.length === 0) {
                safeLocalRemove(PROFILES_META_KEY);
                safeLocalRemove(THEME_SETTINGS_KEY);
                safeLocalRemove(CUSTOM_STICKERS_CACHE_KEY);
            } else {
                safeLocalSet(PROFILES_META_KEY, JSON.stringify(profilesMeta));
            }

            // 盡力非同步送出 IndexedDB 刪除指令（若分頁關閉過快被中斷，將由下次啟動第二道保險徹底補清）
            try {
                if (window.AppStorage && typeof AppStorage.removeItem === 'function') {
                    AppStorage.removeItem(PROFILE_STORE_PREFIX + profileId).catch(() => {});
                    Object.entries(MODULE_STORAGE_KEYS).forEach(([key, storageKey]) => {
                        if (key === 'sys04') {
                            SYS04_ALIASES.forEach(alias => AppStorage.removeItem(alias).catch(() => {}));
                        } else {
                            AppStorage.removeItem(storageKey).catch(() => {});
                        }
                    });
                    if (profilesMeta.profiles.length === 0) {
                        AppStorage.removeItem(PROFILES_META_KEY).catch(() => {});
                    } else {
                        AppStorage.setItem(PROFILES_META_KEY, JSON.stringify(profilesMeta)).catch(() => {});
                    }
                }
                deleteFromDedicatedStickerIDB(getScopedStickerKey(profileId)).catch(() => {});
                deleteFromDedicatedStickerIDB(getScopedBgKey(profileId)).catch(() => {});
            } catch (e) {}
        }


        const SIM_SANDBOX_BRIDGE_KEY = 'FLOWSYSTEM_SIM_SANDBOX_BRIDGE_V1';

        async function checkAndEnterSimSandboxBridge() {
            let params;
            try { params = new URLSearchParams(window.location.search); } catch (e) { return false; }
            if (params.get('simSandbox') !== '1') return false;

            try {
                window.history.replaceState(null, '', window.location.pathname);
            } catch (e) {}

            let rawPayload = null;
            try {
                if (window.AppStorage && typeof window.AppStorage.getItem === 'function') {
                    rawPayload = await raceTimeout(window.AppStorage.getItem(SIM_SANDBOX_BRIDGE_KEY), 1500, null);
                    await raceTimeout(window.AppStorage.removeItem(SIM_SANDBOX_BRIDGE_KEY), 1000, null);
                }
            } catch (e) {}
            if (!rawPayload) {
                try {
                    rawPayload = localStorage.getItem(SIM_SANDBOX_BRIDGE_KEY);
                    localStorage.removeItem(SIM_SANDBOX_BRIDGE_KEY);
                } catch (e) {}
            }
            if (!rawPayload) return false;

            let bridge;
            try {
                bridge = typeof rawPayload === 'string' ? JSON.parse(rawPayload) : rawPayload;
            } catch (e) {
                console.error('[SimSandbox] Invalid bridge payload:', e);
                return false;
            }
            const parsed = bridge && bridge.snapshot;
            if (!parsed || !parsed.modules || typeof parsed.modules !== 'object') return false;

            // 先安全保存原本已解鎖的真實身分快照，確保真實資料 100% 不受影響
            if (profilesMeta.currentProfileId && isSessionVerifiedUnlocked()) {
                const prevProf = getActiveProfileObj();
                if (prevProf && !isTempImportedProfile(prevProf)) {
                    await saveCurrentProfileSnapshot();
                }
            }

            const ps = (parsed.profileSettings && typeof parsed.profileSettings === 'object') ? parsed.profileSettings : {};
            const baseClientName = (parsed.clientName || '模擬使用者').replace(/(_臨時匯入|_匯入|_\d{4}模擬)+$/g, '').trim() || '模擬使用者';
            const endYear = bridge.endYear || '';
            const endAge = bridge.endAge ? `${bridge.endAge}歲` : '';
            const scenarioName = bridge.scenarioName || '時光機模擬';
            const newId = 'sim_' + Date.now();
            const resolvedName = `${baseClientName}_${endYear || '未來'}模擬_臨時匯入`;

            const newProfile = {
                id: newId,
                name: resolvedName,
                passwordHash: null,
                isTempImported: true,
                isSimSandbox: true,
                avatarDataUrl: ps.avatarDataUrl || null,
                avatarFrame: ps.avatarFrame || 'classic',
                accentColor: ps.accentColor || DEFAULT_ACCENT_COLOR,
                subtitle: `時光機沙盒預覽（${scenarioName}${endYear ? '｜推演至 ' + endYear + ' 年' : ''}${endAge ? ' ' + endAge : ''}）`,
                motto: ps.motto || '',
                bio: ps.bio || '',
                heroPoem: ps.heroPoem || '',
                heroCustomStyle: ps.heroCustomStyle || null,
                pinnedModules: Array.isArray(ps.pinnedModules) ? ps.pinnedModules : [],
                lastModuleCategory: 'all',
                recentModules: [],
                moduleNotes: (ps.moduleNotes && typeof ps.moduleNotes === 'object') ? ps.moduleNotes : {},
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                lastExportAt: parsed.exportDate || new Date().toISOString(),
                unsavedChangesCount: 0
            };

            profilesMeta.profiles.push(newProfile);
            profilesMeta.currentProfileId = newId;
            markProfileUnlockedInSession(newId, null);
            setTempDeviceModeForProfile(newId, true);

            await raceTimeout(AppStorage.setItem(PROFILE_STORE_PREFIX + newId, JSON.stringify(parsed.modules)), 1500, null);
            await loadProfileDataToStorage(newId);
            await persistProfilesMeta();
            await loadAccountThemeAndAssets(newId);
            broadcastProfileChanged(newId);
            hasShownMandatoryLockModalForProfileId = null;

            const shared = await readAllModulesSnapshotOnce();
            await updateUIState(shared);
            const modalEl = document.getElementById('profileModalBackdrop');
            if (modalEl) modalEl.classList.remove('show');
            switchToModulesView(null, true);

            await showNotice(
                `🚀 已啟動時光機全系統沙盒【${resolvedName}】！\n\n情境：${scenarioName}${endYear ? '（推演至 ' + endYear + ' 年' + (endAge ? ' ' + endAge : '') + '）' : ''}\n\n現在可以直接點開下方任一系統（如 SYS_04 現金流、SYS_07 ETF、SYS_09 質押、SYS_10 資產明細）檢視推演後的完整畫面。\n\n🛡️ 您的真實身分資料已完整隔離保護；預覽完畢請點擊上方紅色「安全離席」或直接關閉分頁，系統將自動清空本次沙盒資料。`,
                '時光機沙盒模式已就緒',
                'success'
            );
            return true;
        }

        /* 第二道保險：下次開啟首頁初始化時，自動徹底抹除所有已斷線或待清理的 _臨時匯入 身分資料 */
        async function purgeAbandonedTempProfilesOnStartup() {
            const idsToPurge = new Set();

            try {
                const rawPending = safeLocalGet(PENDING_TEMP_WIPE_IDS_KEY);
                if (rawPending) {
                    const parsed = JSON.parse(rawPending);
                    if (Array.isArray(parsed)) parsed.forEach(id => { if (id) idsToPurge.add(id); });
                }
            } catch (e) {}

            (profilesMeta.profiles || []).forEach(p => {
                if (isTempImportedProfile(p) && !isProfileUnlockedInSession(p.id)) {
                    idsToPurge.add(p.id);
                }
            });

            if (idsToPurge.size === 0) return;

            for (const pid of idsToPurge) {
                await raceTimeout(AppStorage.removeItem(PROFILE_STORE_PREFIX + pid), 800, null);
                safeLocalRemove(PROFILE_STORE_PREFIX + pid);
                await deleteFromDedicatedStickerIDB(getScopedStickerKey(pid));
                await deleteFromDedicatedStickerIDB(getScopedBgKey(pid));
                safeLocalRemove(`${CUSTOM_STICKERS_CACHE_KEY}_${pid}`);
                clearProfileUnlockedState(pid);
            }

            const hadCurrentPurged = !!(profilesMeta.currentProfileId && idsToPurge.has(profilesMeta.currentProfileId));
            profilesMeta.profiles = (profilesMeta.profiles || []).filter(p => !idsToPurge.has(p.id));
            if (hadCurrentPurged || !profilesMeta.profiles.some(p => p.id === profilesMeta.currentProfileId)) {
                profilesMeta.currentProfileId = profilesMeta.profiles.length > 0 ? profilesMeta.profiles[0].id : null;
            }

            // 清除工作區殘留的臨時模組鍵值（只有在目前無其他已解鎖正式帳號使用時）
            if (!isSessionVerifiedUnlocked()) {
                for (const [key, storageKey] of Object.entries(MODULE_STORAGE_KEYS)) {
                    if (key === 'sys04') {
                        for (const alias of SYS04_ALIASES) {
                            await raceTimeout(AppStorage.removeItem(alias), 500, null);
                            safeLocalRemove(alias);
                        }
                    } else {
                        await raceTimeout(AppStorage.removeItem(storageKey), 500, null);
                        safeLocalRemove(storageKey);
                    }
                }
            }

            if (profilesMeta.profiles.length === 0) {
                safeLocalRemove(PROFILES_META_KEY);
                safeLocalRemove(THEME_SETTINGS_KEY);
                safeLocalRemove(CUSTOM_STICKERS_CACHE_KEY);
                await raceTimeout(AppStorage.removeItem(PROFILES_META_KEY), 600, null);
                themeSettings = { ...DEFAULT_THEME_SETTINGS };
                customStickersList = [];
            } else {
                await persistProfilesMeta();
            }

            safeLocalRemove(PENDING_TEMP_WIPE_IDS_KEY);
        }

        window.addEventListener('beforeunload', (e) => {
            if (!isNavigatingToInternalModule && isCurrentSessionTempDevice()) {
                e.preventDefault();
                e.returnValue = '此為臨時匯入身分，系統不會儲存變更；若直接離開將自動清除本臨時匯入資料。';
                return e.returnValue;
            }
        });

        window.addEventListener('pagehide', () => {
            if (!isNavigatingToInternalModule && isCurrentSessionTempDevice()) {
                const current = getActiveProfileObj();
                if (current && isTempImportedProfile(current)) {
                    wipeTempProfileSyncOnClose(current.id);
                }
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const closableIds = ['audioSettingsModal', 'heroTypoModal', 'themeSettingsModal', 'storageDiagModal', 'editProfileModal', 'setupPasswordModal', 'deleteProfileModal', 'fileDecryptModal', 'mandatoryBackupLockModal', 'safeExitModal', 'assignAdminModal', 'transferAdminModal'];
            for (const id of closableIds) {
                const el = document.getElementById(id);
                if (el && el.classList.contains('show')) {
                    el.classList.remove('show');
                    return;
                }
            }
            const profileModal = document.getElementById('profileModalBackdrop');
            if (profileModal && profileModal.classList.contains('show') && isSessionVerifiedUnlocked()) {
                profileModal.classList.remove('show');
            }
        });

        let __lastIdleSnapshotTs = 0;
        function scheduleIdleProfileSnapshot(preloadedValues, minCooldownMs = 0) {
            if (!isSessionVerifiedUnlocked()) return;
            const now = Date.now();
            if (minCooldownMs > 0 && (now - __lastIdleSnapshotTs) < minCooldownMs) return;
            __lastIdleSnapshotTs = now;
            const run = () => {
                saveCurrentProfileSnapshot(preloadedValues || null).catch(() => {});
            };
            if (typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(run, { timeout: 1800 });
            } else {
                setTimeout(run, 600);
            }
        }

        async function syncOnReturnToHub(reconnectIdb = false) {
            try {
                const wasUnlocked = isSessionVerifiedUnlocked();
                const prevProfileId = profilesMeta.currentProfileId;
                if (reconnectIdb && window.AppStorage && typeof AppStorage.reconnect === 'function') {
                    await raceTimeout(AppStorage.reconnect(), 1000, false);
                }
                await checkAndMigrateLegacyData();
                // 防呆：若本分頁工作階段原本已通過身分驗證（如剛切出完成 Google Drive OAuth 返回），
                // 且該身分仍存在於本機清單中，保留原本已驗證身分，避免因短暫重讀抖動誤彈門禁
                if (wasUnlocked && prevProfileId && !isSessionVerifiedUnlocked()) {
                    if (profilesMeta.profiles && profilesMeta.profiles.some(p => p.id === prevProfileId)) {
                        profilesMeta.currentProfileId = prevProfileId;
                    }
                }
                let shared = null;
                if (isSessionVerifiedUnlocked()) {
                    shared = await readAllModulesSnapshotOnce();
                }
                await updateUIState(shared);
                if (isSessionVerifiedUnlocked()) {
                    scheduleIdleProfileSnapshot(shared, 15000);
                } else {
                    openProfileModal();
                }
            } catch (err) {
                console.warn('[syncOnReturnToHub] 返回同步異常:', err);
            }
        }

        function scheduleSyncOnReturn(reconnectIdb = true) {
            if (syncReturnDebounceTimer) clearTimeout(syncReturnDebounceTimer);
            syncReturnDebounceTimer = setTimeout(() => {
                syncReturnDebounceTimer = null;
                syncOnReturnToHub(reconnectIdb);
            }, 180);
        }

        window.addEventListener('DOMContentLoaded', async () => {
            updateCachedViewport();
            populateQuickLaunchSelect();
            restoreSavedModuleCategory();
            renderModuleCardsGrid(false);

            if (window.AppStorage) {
                if (typeof AppStorage.init === 'function') await raceTimeout(AppStorage.init(), 1000, null);
                if (typeof AppStorage.syncAllLegacyToIndexedDB === 'function') raceTimeout(AppStorage.syncAllLegacyToIndexedDB(), 1500, null).catch(() => {});
            }

            initShinchanSvgChipIcons();
            loadThemeSettings();
            applyActiveTheme();
            applyEdgeDockSettings();

            registerPwaServiceWorker();
            initGlobalMinimizedState();
            initMultiWindowMode();
            bindMultiWindowInterceptors();
            initSyncChannel();

            await checkAndMigrateLegacyData();
            await purgeAbandonedTempProfilesOnStartup();
            const enteredSimSandbox = await checkAndEnterSimSandboxBridge();
            if (enteredSimSandbox) return;

            const isUnlocked = isSessionVerifiedUnlocked();
            await loadAccountThemeAndAssets(isUnlocked ? profilesMeta.currentProfileId : null);

            let shared = null;
            if (isUnlocked) shared = await readAllModulesSnapshotOnce();

            await updateUIState(shared);
            if (isUnlocked) scheduleIdleProfileSnapshot(shared, 0);

            if (!isUnlocked) {
                switchToHeroView(null, true);
                setTimeout(() => {
                    if (!isSessionVerifiedUnlocked()) openProfileModal();
                }, 180);
            } else {
                if (window.location.hash === '#modules-overview') {
                    switchToModulesView(null, true);
                }
                if (window.HubRetroAudioEngine && typeof window.HubRetroAudioEngine.armFirstGestureFallback === 'function') {
                    window.HubRetroAudioEngine.armFirstGestureFallback();
                }
                scheduleHubAutoQuoteSync(450);
            }
        });

        window.addEventListener('hashchange', () => {
            if (window.location.hash === '#modules-overview') switchToModulesView();
            else if (window.location.hash === '#hero-cover') switchToHeroView();
        });

        window.addEventListener('pageshow', (event) => {
            applyDeviceModeClass();
            if (event.persisted) scheduleSyncOnReturn(true);
        });

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                stopAmbienceLoop();
            } else if (document.visibilityState === 'visible') {
                resumeAmbienceLoopIfNeeded();
                scheduleSyncOnReturn(true);
            }
        });

        window.addEventListener('resize', applyDeviceModeClass);

        // ==================== 站長專屬資料健康診斷儀表板 v3.2（預設 100% 隱藏，每次開啟強制驗證暗號，關閉即上鎖） ====================
        (function () {
            if (window.FlowDevHealthMonitor) return;

            const LEGACY_STORAGE_KEY = 'flow_dev_health_monitor';
            const PASS_SALT = 'flowsystem::dev_health_monitor::v1::';
            const PASS_HASH = 'f829364bcea098f7683fea9a37cc047c2be9a9bb3560a3ee66725f1ab9de8f70';
            const HEALTH_URL = './data_health_status.json';
            const GH_ACTIONS_URL = 'https://github.com/lifelogic-arch/flowsystem/actions';
            const TAP_COUNT_REQUIRED = 5;
            const TAP_WINDOW_MS = 2500;
            const DEFAULT_FLAG_LEGEND = [
                { key: 'scale',        label: '規模', fullName: '規模庫（全市場 ETF 規模）',            file: 'etf_scale_db.json' },
                { key: 'holdings',     label: '成分', fullName: '成分庫（ETF 成分股穿透）',             file: 'etf_holdings_db.json' },
                { key: 'nav_history',  label: '淨值', fullName: '淨值庫（逐日淨值與折溢價）',            file: 'etf_nav_history.json' },
                { key: 'div_comp',     label: '息組', fullName: '息組庫（歷次配息組成 54C/76W）',       file: 'etf_div_composition_db.json' },
                { key: 'div_calendar', label: '日曆', fullName: '日曆庫（全市場除息與發放日曆）',        file: 'etf_div_calendar.json' },
                { key: 'nav_comp',     label: '平準', fullName: '平準庫（每日平準金 B/C · 23 家投信）', file: 'etf_nav_comp_db.json' },
                { key: 'reservoir',    label: '財報', fullName: '財報庫（半年報資本利得水庫）',          file: 'etf_financial_reservoir_db.json' }
            ];
            const DB_REPAIR_META = {
                scale:           { label: '規模', file: 'etf_scale_db.json',               script: 'scripts/update_etf_scale.ps1' },
                holdings:        { label: '成分', file: 'etf_holdings_db.json',            script: 'scripts/update_etf_holdings.ps1' },
                nav_history:     { label: '淨值', file: 'etf_nav_history.json',            script: 'scripts/update_etf_holdings.ps1' },
                div_comp:        { label: '息組', file: 'etf_div_composition_db.json',     script: 'scripts/update_etf_div_composition.ps1' },
                div_composition: { label: '息組', file: 'etf_div_composition_db.json',     script: 'scripts/update_etf_div_composition.ps1' },
                div_calendar:    { label: '日曆', file: 'etf_div_calendar.json',           script: 'scripts/update_etf_div_calendar.py' },
                nav_comp:        { label: '平準', file: 'etf_nav_comp_db.json',            script: 'scripts/update_etf_nav_comp.py' },
                reservoir:       { label: '財報', file: 'etf_financial_reservoir_db.json', script: 'scripts/update_etf_financial_reservoir.py' }
            };

            let tapTimestamps = [];
            let sessionUnlocked = false;
            let lastReport = null;
            let isFetching = false;
            let countdownTimerId = null;
            let expandedProviderIds = new Set();
            let providerFilterModes = {};
            let selectedRedCodes = new Set();
            let etfSearchQuery = '';
            let showDelistedEtfs = false;
            let activeDashTab = 'overview';
            let statutoryDbs = { tax: null, laborInsurance: null, laborPension: null };

            function purgeLegacyPersistence() {
                try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch (e) {}
                try { sessionStorage.removeItem(LEGACY_STORAGE_KEY); } catch (e) {}
            }

            function escHtml(s) {
                return String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
            }

            function fmtNum(n) {
                if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
                return n.toLocaleString('zh-TW');
            }

            async function computeSaltedSha256Hex(rawInput) {
                const payload = PASS_SALT + String(rawInput || '').trim();
                const bytes = new TextEncoder().encode(payload);
                const digest = await crypto.subtle.digest('SHA-256', bytes);
                return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
            }

            function formatCountdown(targetIso) {
                if (!targetIso) return { text: '排程待計算', overdue: false };
                const targetMs = Date.parse(targetIso);
                if (!Number.isFinite(targetMs)) return { text: '排程待計算', overdue: false };
                const diffSec = Math.floor((targetMs - Date.now()) / 1000);
                if (diffSec <= 0) {
                    return { text: '待排程執行／已逾預期', overdue: true };
                }
                const days = Math.floor(diffSec / 86400);
                const hrs = Math.floor((diffSec % 86400) / 3600);
                const mins = Math.floor((diffSec % 3600) / 60);
                const secs = diffSec % 60;
                const hh = String(hrs).padStart(2, '0');
                const mm = String(mins).padStart(2, '0');
                const ss = String(secs).padStart(2, '0');
                return {
                    text: days > 0 ? `倒數 ${days} 天 ${hh}:${mm}:${ss}` : `倒數 ${hh}:${mm}:${ss}`,
                    overdue: false
                };
            }

            function updateCountdownNodes() {
                const modal = document.getElementById('fdhmDashboardModal');
                if (!modal || !sessionUnlocked) {
                    stopCountdownTimer();
                    return;
                }
                modal.querySelectorAll('.fdhm-countdown[data-target-iso]').forEach(el => {
                    const info = formatCountdown(el.getAttribute('data-target-iso'));
                    el.textContent = info.text;
                    el.classList.toggle('is-overdue', info.overdue);
                });
            }

            function stopCountdownTimer() {
                if (countdownTimerId !== null) {
                    clearInterval(countdownTimerId);
                    countdownTimerId = null;
                }
            }

            function startCountdownTimer() {
                stopCountdownTimer();
                updateCountdownNodes();
                if (sessionUnlocked && document.getElementById('fdhmDashboardModal')) {
                    countdownTimerId = setInterval(updateCountdownNodes, 1000);
                }
            }

            function ensureStyles() {
                if (document.getElementById('fdhmStyles')) return;
                const style = document.createElement('style');
                style.id = 'fdhmStyles';
                style.textContent = `
                    #fdhmDashboardModal {
                        position: fixed; inset: 0; z-index: 99995;
                        background: rgba(15, 23, 20, 0.58);
                        display: flex; align-items: center; justify-content: center;
                        padding: 16px; box-sizing: border-box;
                    }
                    .fdhm-modal-card {
                        width: 100%; max-width: 860px; max-height: 85vh;
                        display: flex; flex-direction: column; overflow: hidden;
                        background: #faf8f5;
                        border: 1px solid rgba(203, 195, 181, 0.95);
                        border-radius: 18px;
                        box-shadow: 0 24px 64px rgba(15, 23, 20, 0.34);
                        color: #222e27; font-family: inherit;
                    }
                    .fdhm-modal-head {
                        padding: 16px 20px 14px;
                        border-bottom: 1px solid #e4dfd4;
                        background: rgba(255, 255, 255, 0.72);
                        flex-shrink: 0;
                    }
                    .fdhm-head-top {
                        display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
                    }
                    .fdhm-head-meta {
                        display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px;
                    }
                    .fdhm-meta-chip {
                        display: inline-flex; align-items: center; gap: 5px;
                        padding: 4px 10px; border-radius: 999px;
                        font-size: 11.5px; font-weight: 700;
                        border: 1px solid #dcd6ca; background: #fff; color: #334155;
                    }
                    .fdhm-meta-chip.is-ok { background: #eef7f1; color: #166534; border-color: rgba(22, 163, 74, 0.34); }
                    .fdhm-meta-chip.is-warn { background: #fffbeb; color: #92400e; border-color: rgba(217, 119, 6, 0.44); }
                    .fdhm-meta-chip.is-crit { background: #fef2f2; color: #991b1b; border-color: rgba(220, 38, 38, 0.42); }
                    .fdhm-db-short-badge {
                        display: inline-flex; align-items: center; justify-content: center;
                        padding: 1px 7px; border-radius: 999px; margin-right: 5px;
                        font-size: 10.5px; font-weight: 800; line-height: 1.3;
                        background: #dcfce7; color: #166534; border: 1px solid rgba(22, 163, 74, 0.42);
                        vertical-align: middle;
                    }
                    .fdhm-search-bar {
                        display: flex; align-items: center; gap: 8px;
                        background: #fff; border: 1.5px solid #d5cfc3; border-radius: 10px;
                        padding: 6px 10px; margin-bottom: 10px;
                        transition: border-color 0.15s ease, box-shadow 0.15s ease;
                    }
                    .fdhm-search-bar:focus-within {
                        border-color: #3b5245; box-shadow: 0 0 0 3px rgba(59, 82, 69, 0.14);
                    }
                    .fdhm-search-input {
                        flex: 1; min-width: 0; border: none; outline: none; background: transparent;
                        font-size: 12.5px; color: #1e2923; font-family: inherit;
                    }
                    .fdhm-search-clear {
                        border: 1px solid #d5cfc3; background: #f8f6f2; color: #475569;
                        border-radius: 999px; padding: 2px 9px; font-size: 11px; font-weight: 700; cursor: pointer;
                    }
                    .fdhm-search-clear:hover { background: #ece7de; }
                    .fdhm-delisted-toggle {
                        display: inline-flex; align-items: center; gap: 6px;
                        padding: 4px 10px; border-radius: 999px;
                        font-size: 11px; font-weight: 700; color: #475569;
                        background: #f8f6f2; border: 1px solid #d5cfc3;
                        cursor: pointer; user-select: none; white-space: nowrap;
                    }
                    .fdhm-delisted-toggle:hover { background: #ece7de; color: #1e2923; }
                    .fdhm-delisted-toggle input { accent-color: #64748b; cursor: pointer; margin: 0; }
                    .fdhm-etf-row.is-delisted {
                        opacity: 0.68; background: #f8fafc; border-style: dashed; border-color: #cbd5e1;
                    }
                    .fdhm-etf-row.is-delisted .fdhm-etf-code-txt,
                    .fdhm-etf-row.is-delisted .fdhm-etf-name-txt {
                        text-decoration: line-through; color: #64748b !important;
                    }
                    .fdhm-delisted-badge {
                        display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px;
                        font-size: 10px; font-weight: 800; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
                        background: #f1f5f9; color: #64748b; border: 1px solid #cbd5e1; flex-shrink: 0;
                    }
                    .fdhm-search-results {
                        background: #fdfcf9; border: 1.5px solid #8aa395; border-radius: 12px;
                        padding: 11px 13px; display: flex; flex-direction: column; gap: 8px;
                    }
                    .fdhm-prov-chip {
                        font-size: 10px; font-weight: 800; padding: 2px 7px; border-radius: 999px;
                        background: #eef7f1; color: #166534; border: 1px solid rgba(22, 163, 74, 0.34);
                        flex-shrink: 0;
                    }
                    .fdhm-quick-btn {
                        padding: 8px 12px; border-radius: 9px; font-size: 12px; font-weight: 700;
                        cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 4px;
                        border: 1px solid #cbd5e1; background: #f8fafc; color: #1e293b;
                    }
                    .fdhm-quick-btn:hover { background: #e2e8f0; }
                    .fdhm-quick-btn.is-amber {
                        border-color: rgba(217, 119, 6, 0.42); background: #fffbeb; color: #92400e;
                    }
                    .fdhm-quick-btn.is-amber:hover { background: #fef3c7; }
                    .fdhm-tabs-bar {
                        display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
                        padding: 9px 20px; background: #f3efe7;
                        border-bottom: 1px solid #e4dfd4; flex-shrink: 0;
                    }
                    .fdhm-tab-btn {
                        display: inline-flex; align-items: center; gap: 6px;
                        padding: 6px 12px; border-radius: 999px;
                        border: 1px solid #d5cfc3; background: #ffffff; color: #334155;
                        font-size: 12px; font-weight: 800; cursor: pointer;
                        transition: all 0.15s ease;
                    }
                    .fdhm-tab-btn:hover { background: #ece7de; color: #1b2620; }
                    .fdhm-tab-btn.is-active {
                        background: #2f4c3d; border-color: #2f4c3d; color: #ffffff;
                    }
                    .fdhm-tab-badge {
                        display: inline-flex; align-items: center; justify-content: center;
                        min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px;
                        font-size: 10.5px; font-weight: 800;
                        background: #e2e8f0; color: #334155;
                    }
                    .fdhm-tab-btn.is-active .fdhm-tab-badge { background: rgba(255,255,255,0.22); color: #ffffff; }
                    .fdhm-tab-badge.is-warn { background: #fef3c7 !important; color: #92400e !important; }
                    .fdhm-tab-badge.is-crit { background: #fee2e2 !important; color: #991b1b !important; }
                    .fdhm-tab-panel { display: none; flex-direction: column; gap: 16px; }
                    .fdhm-tab-panel.is-active { display: flex; }
                    .fdhm-overview-list {
                        display: flex; flex-direction: column; gap: 6px;
                    }
                    .fdhm-ov-row {
                        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
                        padding: 8px 12px; border-radius: 10px;
                        background: #ffffff; border: 1px solid #e4dfd4;
                        font-size: 12px; cursor: pointer;
                    }
                    .fdhm-ov-row:hover { border-color: #8aa395; background: #fbfaf7; }
                    .fdhm-ov-row.is-warn { border-color: rgba(217,119,6,0.5); background: #fffdf5; }
                    .fdhm-ov-row.is-crit { border-color: rgba(220,38,38,0.5); background: #fff8f8; }
                    .fdhm-modal-body {
                        padding: 16px 20px 20px;
                        overflow-y: auto; flex: 1;
                        display: flex; flex-direction: column; gap: 16px;
                    }
                    .fdhm-sec-title {
                        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
                        font-size: 13px; font-weight: 800; color: #222e27;
                        margin-bottom: 10px; letter-spacing: 0.02em;
                    }
                    .fdhm-db-grid {
                        display: grid;
                        grid-template-columns: repeat(2, minmax(0, 1fr));
                        gap: 10px;
                    }
                    .fdhm-db-card {
                        background: #fff;
                        border: 1px solid #e4dfd4;
                        border-radius: 12px;
                        padding: 12px 13px;
                        display: flex; flex-direction: column; gap: 7px;
                    }
                    .fdhm-db-card.is-warn { border-color: rgba(217, 119, 6, 0.5); background: #fffdf5; }
                    .fdhm-db-card.is-critical { border-color: rgba(220, 38, 38, 0.52); background: #fff8f8; }
                    .fdhm-last-upd-box {
                        background: #fff5f2;
                        border: 1px solid #fed7c8;
                        border-radius: 8px;
                        padding: 6px 9px;
                        display: flex; flex-direction: column; gap: 3px;
                        font-size: 11.5px;
                    }
                    .fdhm-sched-box {
                        background: #eff6ff;
                        border: 1px solid #bfdbfe;
                        border-radius: 8px;
                        padding: 6px 9px;
                        display: flex; flex-direction: column; gap: 4px;
                        font-size: 11px;
                    }
                    .fdhm-sched-row {
                        display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;
                    }
                    .fdhm-freq-tag {
                        display: inline-flex; align-items: center;
                        padding: 1px 7px; border-radius: 999px;
                        font-size: 10px; font-weight: 800;
                        background: #dbeafe; color: #1e40af; border: 1px solid #93c5fd;
                    }
                    .fdhm-countdown {
                        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
                        font-size: 11px; font-weight: 800;
                        padding: 1px 7px; border-radius: 6px;
                        background: #1e3a8a; color: #eff6ff;
                        letter-spacing: 0.02em;
                    }
                    .fdhm-countdown.is-overdue {
                        background: #fef3c7; color: #92400e; border: 1px solid rgba(217, 119, 6, 0.45);
                    }
                    .fdhm-red-zero-bar {
                        display: flex; align-items: center; justify-content: space-between; gap: 8px;
                        padding: 9px 13px; border-radius: 10px;
                        background: #eef7f1; border: 1px solid rgba(22, 163, 74, 0.32);
                        color: #166534; font-size: 12px; font-weight: 700;
                    }
                    .fdhm-red-box {
                        background: #fff8f8;
                        border: 1.5px solid rgba(220, 38, 38, 0.36);
                        border-radius: 13px;
                        padding: 12px 14px;
                        display: flex; flex-direction: column; gap: 10px;
                    }
                    .fdhm-red-list {
                        display: flex; flex-direction: column; gap: 7px;
                        max-height: 340px; overflow-y: auto; padding-right: 2px;
                    }
                    .fdhm-red-row {
                        background: #fff;
                        border: 1px solid rgba(220, 38, 38, 0.28);
                        border-radius: 10px;
                        padding: 8px 11px;
                        display: flex; flex-direction: column; gap: 6px;
                        font-size: 11.5px;
                    }
                    .fdhm-red-row-top {
                        display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
                    }
                    .fdhm-red-row-left {
                        display: flex; align-items: center; gap: 7px; flex-wrap: wrap; min-width: 0; flex: 1;
                    }
                    .fdhm-red-prov-badge {
                        font-size: 10px; font-weight: 800; padding: 2px 7px; border-radius: 999px;
                        background: #fef2f2; color: #991b1b; border: 1px solid rgba(220, 38, 38, 0.35);
                    }
                    .fdhm-red-reason {
                        font-size: 11px; color: #991b1b; background: #fef2f2;
                        border-left: 3px solid #dc2626; border-radius: 5px;
                        padding: 4px 8px; line-height: 1.45;
                    }
                    .fdhm-copy-single-btn {
                        flex-shrink: 0; padding: 4px 9px; border-radius: 7px;
                        border: 1px solid rgba(185, 28, 28, 0.38);
                        background: #fff5f5; color: #991b1b;
                        font-size: 11px; font-weight: 700; cursor: pointer;
                        transition: background 0.15s ease;
                    }
                    .fdhm-copy-single-btn:hover { background: #fee2e2; }
                    .fdhm-copy-batch-btn {
                        padding: 5px 11px; border-radius: 8px; border: none;
                        background: #b91c1c; color: #fff;
                        font-size: 11.5px; font-weight: 700; cursor: pointer;
                    }
                    .fdhm-copy-batch-btn:disabled { opacity: 0.45; cursor: not-allowed; }
                    .fdhm-prov-alerts {
                        display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px;
                    }
                    .fdhm-prov-alert-row {
                        border-radius: 11px; padding: 10px 13px;
                        display: flex; flex-direction: column; gap: 4px;
                        cursor: pointer; transition: box-shadow 0.15s ease, transform 0.12s ease;
                    }
                    .fdhm-prov-alert-row:hover { box-shadow: 0 4px 14px rgba(15, 23, 20, 0.09); }
                    .fdhm-prov-alert-row.is-failed {
                        background: #fef2f2; border: 1px solid rgba(220, 38, 38, 0.42); color: #7f1d1d;
                    }
                    .fdhm-prov-alert-row.is-skipped {
                        background: #faf6ee; border: 1px solid rgba(180, 130, 50, 0.42); color: #6b4f1d;
                    }
                    .fdhm-prov-alert-row.is-expanded {
                        box-shadow: 0 0 0 2px rgba(59, 82, 69, 0.45);
                    }
                    .fdhm-prov-grid {
                        display: grid;
                        grid-template-columns: repeat(3, minmax(0, 1fr));
                        gap: 8px;
                    }
                    .fdhm-prov-item {
                        background: #fff; border: 1px solid #e6e1d7; border-radius: 10px;
                        padding: 8px 10px; display: flex; flex-direction: column; gap: 4px;
                        font-size: 11.5px; cursor: pointer;
                        transition: border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
                    }
                    .fdhm-prov-item:hover {
                        border-color: #8aa395;
                        box-shadow: 0 4px 12px rgba(15, 23, 20, 0.07);
                    }
                    .fdhm-prov-item.is-expanded {
                        border-color: #3b5245;
                        background: #f5faf7;
                        box-shadow: 0 0 0 2px rgba(59, 82, 69, 0.28);
                    }
                    .fdhm-prov-expand-panel {
                        grid-column: 1 / -1;
                        background: #fdfcf9;
                        border: 1.5px solid #8aa395;
                        border-radius: 12px;
                        padding: 12px 14px;
                        display: flex; flex-direction: column; gap: 10px;
                        box-shadow: 0 8px 22px rgba(15, 23, 20, 0.08);
                    }
                    .fdhm-expand-head {
                        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
                        padding-bottom: 8px; border-bottom: 1px solid #e6e1d7;
                    }
                    .fdhm-filter-bar {
                        display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;
                    }
                    .fdhm-filter-btn {
                        padding: 4px 10px; border-radius: 999px;
                        font-size: 11px; font-weight: 700; cursor: pointer;
                        border: 1px solid #d5cfc3; background: #fff; color: #475569;
                    }
                    .fdhm-filter-btn:hover { background: #f4f1ea; }
                    .fdhm-filter-btn.is-active {
                        background: #3b5245; color: #fff; border-color: #3b5245;
                    }
                    .fdhm-etf-list {
                        display: flex; flex-direction: column; gap: 6px;
                        max-height: 310px; overflow-y: auto; padding-right: 2px;
                    }
                    .fdhm-etf-row {
                        display: flex; flex-direction: column; gap: 4px;
                        background: #fff; border: 1px solid #ece7de; border-radius: 9px;
                        padding: 6px 10px; font-size: 11.5px;
                    }
                    .fdhm-etf-row-main {
                        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
                    }
                    .fdhm-etf-row.has-anomaly {
                        border-color: rgba(220, 38, 38, 0.45); background: #fff8f8;
                    }
                    .fdhm-etf-id-col {
                        display: flex; align-items: center; gap: 7px; min-width: 0; flex: 1 1 220px;
                    }
                    .fdhm-etf-score {
                        flex-shrink: 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
                        font-size: 10.5px; font-weight: 800; padding: 1px 7px; border-radius: 999px;
                    }
                    .fdhm-etf-score.is-full { background: #dcfce7; color: #166534; border: 1px solid rgba(22, 163, 74, 0.4); }
                    .fdhm-etf-score.is-part { background: #f3f0e8; color: #57534e; border: 1px solid #d6d0c4; }
                    .fdhm-etf-score.is-red { background: #fee2e2; color: #b91c1c; border: 1px solid rgba(220, 38, 38, 0.45); }
                    .fdhm-pill-group {
                        display: flex; align-items: center; gap: 4px; flex-wrap: wrap;
                    }
                    .fdhm-pill {
                        display: inline-flex; align-items: center; justify-content: center;
                        padding: 2px 6px; border-radius: 999px;
                        font-size: 10.5px; font-weight: 700; line-height: 1.25;
                        border: 1px solid transparent; user-select: none;
                    }
                    .fdhm-pill.is-g { background: #dcfce7; color: #166534; border-color: rgba(22, 163, 74, 0.42); }
                    .fdhm-pill.is-m { background: #f1f5f9; color: #94a3b8; border-color: #e2e8f0; }
                    .fdhm-pill.is-r { background: #dc2626; color: #fff; border-color: #991b1b; font-weight: 800; box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.22); }
                    .fdhm-modal-foot {
                        padding: 12px 20px;
                        border-top: 1px solid #e4dfd4;
                        background: rgba(255, 255, 255, 0.78);
                        display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;
                        flex-shrink: 0;
                    }
                    @media (max-width: 760px) {
                        .fdhm-db-grid { grid-template-columns: 1fr; }
                        .fdhm-prov-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
                        .fdhm-modal-head, .fdhm-modal-body, .fdhm-modal-foot { padding-left: 14px; padding-right: 14px; }
                    }
                    @media (max-width: 480px) {
                        .fdhm-prov-grid { grid-template-columns: 1fr; }
                    }
                `;
                document.head.appendChild(style);
            }

            function removeStylesIfIdle() {
                if (document.getElementById('fdhmAuthModal') || document.getElementById('fdhmDashboardModal')) return;
                const st = document.getElementById('fdhmStyles');
                if (st && st.parentNode) st.parentNode.removeChild(st);
            }

            function removeDashboardDom() {
                stopCountdownTimer();
                ['fdhmDashboardModal', 'fdhmStatusPill', 'fdhmAlertBanner', 'fdhmDrawerPanel', 'fdhmHeroPill'].forEach(id => {
                    const el = document.getElementById(id);
                    if (el && el.parentNode) el.parentNode.removeChild(el);
                });
                removeStylesIfIdle();
            }

            function closeAuthModal() {
                const el = document.getElementById('fdhmAuthModal');
                if (el && el.parentNode) el.parentNode.removeChild(el);
                removeStylesIfIdle();
            }

            function lockAndClose() {
                stopCountdownTimer();
                sessionUnlocked = false;
                lastReport = null;
                isFetching = false;
                expandedProviderIds = new Set();
                providerFilterModes = {};
                selectedRedCodes = new Set();
                etfSearchQuery = '';
                showDelistedEtfs = false;
                purgeLegacyPersistence();
                closeAuthModal();
                removeDashboardDom();
            }

            function openAuthModal() {
                if (sessionUnlocked && document.getElementById('fdhmDashboardModal')) return;
                // 每次開啟一律要求重新驗證暗號（純記憶體單次工作階段）
                sessionUnlocked = false;
                lastReport = null;
                expandedProviderIds = new Set();
                providerFilterModes = {};
                selectedRedCodes = new Set();
                etfSearchQuery = '';
                showDelistedEtfs = false;
                removeDashboardDom();
                closeAuthModal();

                const wrap = document.createElement('div');
                wrap.id = 'fdhmAuthModal';
                wrap.style.cssText = 'position:fixed;inset:0;z-index:99998;background:rgba(15,23,20,0.56);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px;';
                wrap.innerHTML = `
                    <div style="width:100%;max-width:350px;background:rgba(250,248,245,0.98);border:1px solid #d3ccc0;border-radius:16px;padding:20px 22px;box-shadow:0 20px 46px rgba(0,0,0,0.26);font-family:inherit;color:#222e27;">
                        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                            <span style="font-size:14px;font-weight:800;letter-spacing:0.03em;">🔧 站長診斷儀表板驗證</span>
                            <button type="button" id="fdhmAuthClose" aria-label="關閉" style="border:none;background:transparent;font-size:20px;line-height:1;cursor:pointer;color:#5e7568;">&times;</button>
                        </div>
                        <div style="font-size:11.5px;color:#5e7568;margin-bottom:12px;line-height:1.45;">
                            每次開啟均須重新驗證暗號；關閉儀表板或重新整理網頁即自動上鎖。
                        </div>
                        <form id="fdhmAuthForm" autocomplete="off" style="display:flex;flex-direction:column;gap:10px;">
                            <input type="password" id="fdhmAuthInput" inputmode="numeric" autocomplete="off" placeholder="請輸入站長暗號" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #c9c2b5;border-radius:9px;font-size:14px;text-align:center;letter-spacing:0.18em;background:#fff;color:#222e27;">
                            <div id="fdhmAuthErr" style="display:none;font-size:11.5px;color:#b91c1c;text-align:center;font-weight:700;"></div>
                            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
                                <button type="button" id="fdhmAuthCancel" style="padding:8px 14px;border-radius:9px;border:1px solid #d3ccc0;background:#fff;color:#475569;font-size:12.5px;font-weight:700;cursor:pointer;">取消</button>
                                <button type="submit" style="padding:8px 18px;border-radius:9px;border:none;background:#3b5245;color:#fff;font-size:12.5px;font-weight:700;cursor:pointer;">驗證開啟</button>
                            </div>
                        </form>
                    </div>
                `;
                wrap.addEventListener('click', (e) => { if (e.target === wrap) closeAuthModal(); });
                document.body.appendChild(wrap);

                const inputEl = document.getElementById('fdhmAuthInput');
                const errEl = document.getElementById('fdhmAuthErr');
                document.getElementById('fdhmAuthClose').addEventListener('click', closeAuthModal);
                document.getElementById('fdhmAuthCancel').addEventListener('click', closeAuthModal);
                document.getElementById('fdhmAuthForm').addEventListener('submit', async (ev) => {
                    ev.preventDefault();
                    const val = (inputEl.value || '').trim();
                    if (!val) return;
                    try {
                        const hex = await computeSaltedSha256Hex(val);
                        if (hex === PASS_HASH) {
                            sessionUnlocked = true;
                            closeAuthModal();
                            renderDashboardModal();
                            await fetchAndRender(true);
                        } else {
                            errEl.textContent = '暗號驗證失敗，請重新輸入。';
                            errEl.style.display = 'block';
                            inputEl.value = '';
                            inputEl.focus();
                        }
                    } catch (err) {
                        errEl.textContent = '瀏覽器不支援加密驗證（需 HTTPS 或 localhost）。';
                        errEl.style.display = 'block';
                    }
                });
                setTimeout(() => { try { inputEl.focus(); } catch (e) {} }, 40);
            }

            async function copyTextWithFeedback(text, btnEl, successLabel) {
                let copied = false;
                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(text);
                        copied = true;
                    }
                } catch (e) {}
                if (!copied) {
                    try {
                        const ta = document.createElement('textarea');
                        ta.value = text;
                        ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;';
                        document.body.appendChild(ta);
                        ta.select();
                        copied = document.execCommand('copy');
                        document.body.removeChild(ta);
                    } catch (e) {}
                }
                if (btnEl) {
                    const orig = btnEl.dataset.origLabel || btnEl.textContent;
                    btnEl.dataset.origLabel = orig;
                    btnEl.textContent = copied ? (successLabel || '✅ 已複製') : '❌ 複製失敗';
                    setTimeout(() => { btnEl.textContent = orig; }, 2200);
                }
                return copied;
            }

            async function copyRepairPrompt(btnEl) {
                const text = (lastReport && lastReport.repairPrompt) ? String(lastReport.repairPrompt) : '尚無體檢報告資料。';
                await copyTextWithFeedback(text, btnEl, '✅ 已複製維修指令');
            }

            function formatRedReasonsText(redReasons) {
                if (!redReasons || typeof redReasons !== 'object') return '';
                return Object.keys(redReasons).map(k => {
                    const meta = DB_REPAIR_META[k] || { label: k };
                    return `【${meta.label}】${redReasons[k]}`;
                }).join('；');
            }

            function buildSingleRedRepairPrompt(alert) {
                const keys = Array.isArray(alert.redKeys) && alert.redKeys.length
                    ? alert.redKeys
                    : Object.keys(alert.redReasons || {});
                const dbLines = keys.map(k => {
                    const meta = DB_REPAIR_META[k] || { label: k, file: k, script: '對應爬蟲腳本' };
                    const reason = (alert.redReasons && alert.redReasons[k]) ? alert.redReasons[k] : '資料未通過防呆驗證';
                    return `- 異常資料庫：${meta.label}（${meta.file}）｜對應腳本：${meta.script}\n  異常原因：${reason}`;
                }).join('\n');

                return [
                    `請協助針對 flowsystem 專案中的單一亮紅燈異常 ETF 進行精準排查與修復：`,
                    ``,
                    `【目標標的】`,
                    `- 投信：${alert.providerName}（${alert.providerId}）`,
                    `- ETF：${alert.code} ${alert.name}（目前亮燈 ${alert.okCount}/7，狀態碼 ${alert.flags}）`,
                    dbLines,
                    ``,
                    `【安全與驗收紅線】`,
                    `1. 僅針對指定標的（${alert.code}）排查根因與補齊解析規則，採無損增量合併，絕不得破壞或覆蓋其他正常標的既有資料。`,
                    `2. 修復後請於本機實跑對應爬蟲腳本驗證，再執行 python scripts/check_data_health.py 確認 ${alert.code} 紅燈歸零且全庫 JSON 合法。`
                ].join('\n');
            }

            function buildBatchRedRepairPrompt(alerts) {
                const scriptSet = new Set();
                const fileSet = new Set();
                const itemLines = alerts.map((a, idx) => {
                    const keys = Array.isArray(a.redKeys) && a.redKeys.length ? a.redKeys : Object.keys(a.redReasons || {});
                    const dbTags = keys.map(k => {
                        const meta = DB_REPAIR_META[k] || { label: k, file: k, script: '' };
                        if (meta.script) scriptSet.add(meta.script);
                        if (meta.file) fileSet.add(meta.file);
                        return `${meta.label}(${meta.file})`;
                    }).join('、');
                    const reasonTxt = formatRedReasonsText(a.redReasons);
                    return `${idx + 1}. [${a.providerName} / ${a.providerId}] ${a.code} ${a.name}（${a.okCount}/7）— 異常庫：${dbTags}｜原因：${reasonTxt}`;
                });

                return [
                    `請協助針對 flowsystem 專案中以下 ${alerts.length} 檔已勾選之亮紅燈異常 ETF 進行精準批次排查與修復：`,
                    ``,
                    `【涉及資料庫】${Array.from(fileSet).join('、') || '—'}`,
                    `【涉及爬蟲腳本】${Array.from(scriptSet).join('、') || '—'}`,
                    ``,
                    `【待修復紅燈清單（共 ${alerts.length} 檔）】`,
                    ...itemLines,
                    ``,
                    `【安全與驗收紅線】`,
                    `1. 僅針對上述指定標的排查與修復解析／停更根因，嚴格採無損增量合併，絕不得破壞或覆蓋其他正常標的既有資料。`,
                    `2. 修復後請於本機實跑對應爬蟲腳本驗證，並執行 python scripts/check_data_health.py 確認上述標的紅燈歸零、全庫維持健康合法。`
                ].join('\n');
            }

            function buildSevenPillsHtml(flagsStr, legend, redReasons) {
                const padded = String(flagsStr || '_______').padEnd(7, '_');
                return legend.map((item, idx) => {
                    const ch = padded.charAt(idx) || '_';
                    const cls = ch === 'G' ? 'fdhm-pill is-g' : (ch === 'R' ? 'fdhm-pill is-r' : 'fdhm-pill is-m');
                    const fallbackDef = DEFAULT_FLAG_LEGEND[idx] || {};
                    const fullName = item.fullName || fallbackDef.fullName || item.label;
                    const fileName = item.file || fallbackDef.file || '';
                    let stateText = ch === 'G' ? '已收錄正常' : (ch === 'R' ? '資料異常待修' : '未收錄或不適用');
                    if (ch === 'R' && redReasons && redReasons[item.key]) {
                        stateText = `紅燈異常：${redReasons[item.key]}`;
                    }
                    const tip = `${fullName}${fileName ? ` [${fileName}]` : ''} — ${stateText}`;
                    return `<span class="${cls}" title="${escHtml(tip)}">${escHtml(item.label)}</span>`;
                }).join('');
            }

            async function updatePwaVersionBadge() {
                const el = document.getElementById('fdhmPwaVerBadge');
                if (!el || !sessionUnlocked) return;
                const expected = (lastReport && lastReport.expectedSwVersion) ? String(lastReport.expectedSwVersion) : '';
                if (!expected) {
                    el.textContent = '📦 PWA 版本：未設定';
                    return;
                }
                try {
                    if (typeof caches !== 'undefined' && caches.keys) {
                        const keys = await caches.keys();
                        const flowCaches = keys.filter(k => k.indexOf('lifestyle-financial-pwa-') === 0).sort();
                        if (flowCaches.length === 0) {
                            el.className = 'fdhm-meta-chip';
                            el.textContent = `📦 目標 PWA：${expected}（本機尚無快取）`;
                            return;
                        }
                        const current = flowCaches[flowCaches.length - 1];
                        if (flowCaches.indexOf(expected) !== -1) {
                            el.className = 'fdhm-meta-chip is-ok';
                            el.textContent = `✅ PWA ${expected}（已是最新）`;
                        } else {
                            el.className = 'fdhm-meta-chip is-warn';
                            el.textContent = `⚠ PWA ${current}（最新 ${expected}，請清快取重載）`;
                        }
                    } else {
                        el.className = 'fdhm-meta-chip';
                        el.textContent = `📦 目標 PWA：${expected}`;
                    }
                } catch (e) {
                    el.className = 'fdhm-meta-chip';
                    el.textContent = `📦 目標 PWA：${expected}`;
                }
            }

            async function forceClearCacheAndReload(btnEl) {
                if (btnEl) {
                    btnEl.disabled = true;
                    btnEl.textContent = '⏳ 清除快取中...';
                }
                stopCountdownTimer();
                try {
                    if (typeof caches !== 'undefined' && caches.keys) {
                        const keys = await caches.keys();
                        await Promise.all(keys.map(k => caches.delete(k)));
                    }
                } catch (e) {}
                try {
                    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
                        const regs = await navigator.serviceWorker.getRegistrations();
                        await Promise.all(regs.map(async reg => {
                            try { await reg.update(); } catch (e) {}
                            try { if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch (e) {}
                        }));
                    }
                } catch (e) {}
                window.location.reload();
            }

            function buildRedAlertsSectionInnerHtml() {
                const redAlerts = (lastReport && Array.isArray(lastReport.redAlerts)) ? lastReport.redAlerts : [];
                const legend = (lastReport && Array.isArray(lastReport.etfFlagLegend) && lastReport.etfFlagLegend.length === 7)
                    ? lastReport.etfFlagLegend
                    : DEFAULT_FLAG_LEGEND;

                if (redAlerts.length === 0) {
                    return `
                        <div class="fdhm-red-zero-bar">
                            <span>✅ 目前 0 檔亮紅燈異常標的</span>
                            <span style="font-size:11px;opacity:0.85;">7 大核心資料庫收錄標的均通過單檔防呆檢核</span>
                        </div>
                    `;
                }

                const validCodes = new Set(redAlerts.map(a => a.code));
                const checkedCount = Array.from(selectedRedCodes).filter(c => validCodes.has(c)).length;
                const allSelected = checkedCount === redAlerts.length;

                const rowsHtml = redAlerts.map(a => {
                    const isChecked = selectedRedCodes.has(a.code);
                    const pillsHtml = buildSevenPillsHtml(a.flags, legend, a.redReasons);
                    const reasonTxt = formatRedReasonsText(a.redReasons) || '資料未通過防呆檢核';
                    return `
                        <div class="fdhm-red-row" data-red-alert-code="${escHtml(a.code)}">
                            <div class="fdhm-red-row-top">
                                <div class="fdhm-red-row-left">
                                    <input type="checkbox" class="fdhm-red-chk" data-red-code="${escHtml(a.code)}" aria-label="勾選 ${escHtml(a.code)}" ${isChecked ? 'checked' : ''} style="width:15px;height:15px;accent-color:#b91c1c;cursor:pointer;">
                                    <span class="fdhm-red-prov-badge">${escHtml(a.providerName)}</span>
                                    <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-weight:800;color:#1b2620;">${escHtml(a.code)}</span>
                                    <span style="font-weight:700;color:#334155;">${escHtml(a.name)}</span>
                                    <span class="fdhm-etf-score is-red">${a.okCount}/7</span>
                                </div>
                                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                    <div class="fdhm-pill-group">${pillsHtml}</div>
                                    <button type="button" class="fdhm-copy-single-btn" data-copy-single-red="${escHtml(a.code)}">📋 複製單檔修復指令</button>
                                </div>
                            </div>
                            <div class="fdhm-red-reason">${escHtml(reasonTxt)}</div>
                        </div>
                    `;
                }).join('');

                return `
                    <div class="fdhm-red-box">
                        <div class="fdhm-sec-title" style="margin-bottom:0;">
                            <span style="color:#991b1b;">🚨 亮紅燈異常標的集中追蹤區（共 ${fmtNum(redAlerts.length)} 檔）</span>
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                <button type="button" class="fdhm-filter-btn" id="fdhmRedToggleAllBtn">${allSelected ? '取消全選' : '全選'}</button>
                                <button type="button" class="fdhm-copy-batch-btn" id="fdhmCopySelectedRedBtn" ${checkedCount === 0 ? 'disabled' : ''}>📋 複製已勾選紅燈修復指令（${fmtNum(checkedCount)} 檔）</button>
                            </div>
                        </div>
                        <div class="fdhm-red-list">${rowsHtml}</div>
                    </div>
                `;
            }

            function bindRedAlertsSectionEvents() {
                const sec = document.getElementById('fdhmRedAlertsSection');
                if (!sec) return;
                const redAlerts = (lastReport && Array.isArray(lastReport.redAlerts)) ? lastReport.redAlerts : [];
                const alertByCode = {};
                redAlerts.forEach(a => { alertByCode[a.code] = a; });

                sec.querySelectorAll('.fdhm-red-chk[data-red-code]').forEach(chk => {
                    chk.addEventListener('change', () => {
                        const code = chk.getAttribute('data-red-code');
                        if (!code) return;
                        if (chk.checked) selectedRedCodes.add(code);
                        else selectedRedCodes.delete(code);
                        rerenderRedAlertsSection();
                    });
                });

                const toggleAllBtn = document.getElementById('fdhmRedToggleAllBtn');
                if (toggleAllBtn) {
                    toggleAllBtn.addEventListener('click', () => {
                        const allSelected = redAlerts.length > 0 && redAlerts.every(a => selectedRedCodes.has(a.code));
                        if (allSelected) selectedRedCodes.clear();
                        else redAlerts.forEach(a => selectedRedCodes.add(a.code));
                        rerenderRedAlertsSection();
                    });
                }

                const batchBtn = document.getElementById('fdhmCopySelectedRedBtn');
                if (batchBtn) {
                    batchBtn.addEventListener('click', async () => {
                        const picked = redAlerts.filter(a => selectedRedCodes.has(a.code));
                        if (!picked.length) return;
                        const prompt = buildBatchRedRepairPrompt(picked);
                        await copyTextWithFeedback(prompt, batchBtn, `✅ 已複製（${picked.length} 檔）`);
                    });
                }

                sec.querySelectorAll('[data-copy-single-red]').forEach(btn => {
                    btn.addEventListener('click', async () => {
                        const code = btn.getAttribute('data-copy-single-red');
                        const alertObj = alertByCode[code];
                        if (!alertObj) return;
                        const prompt = buildSingleRedRepairPrompt(alertObj);
                        await copyTextWithFeedback(prompt, btn, '✅ 已複製');
                    });
                });
            }

            function rerenderRedAlertsSection() {
                const sec = document.getElementById('fdhmRedAlertsSection');
                if (!sec || !sessionUnlocked) return;
                sec.innerHTML = buildRedAlertsSectionInnerHtml();
                bindRedAlertsSectionEvents();
            }

            function buildExpandedProviderPanelHtml(provider, legend) {
                const rawRows = Array.isArray(provider.etfRows) ? provider.etfRows : [];
                const activeRows = rawRows.filter(r => !r.delisted);
                const delistedRows = rawRows.filter(r => !!r.delisted);
                const allRows = showDelistedEtfs ? rawRows : activeRows;
                const totalCatalog = typeof provider.totalCatalogCount === 'number' ? provider.totalCatalogCount : activeRows.length;
                const full7 = typeof provider.full7Count === 'number'
                    ? provider.full7Count
                    : activeRows.filter(r => r.okCount === 7 && String(r.flags || '').indexOf('R') === -1).length;
                const incompleteCount = Math.max(0, totalCatalog - full7);
                const anomalyCount = typeof provider.anomalyCount === 'number'
                    ? provider.anomalyCount
                    : activeRows.filter(r => String(r.flags || '').indexOf('R') !== -1).length;

                const filterMode = providerFilterModes[provider.id] || 'all';
                const visibleRows = filterMode === 'incomplete'
                    ? allRows.filter(r => r.delisted || r.okCount < 7 || String(r.flags || '').indexOf('R') !== -1)
                    : allRows;

                const rowsHtml = visibleRows.map(r => {
                    const isDl = !!r.delisted;
                    const flagsStr = String(r.flags || '_______').padEnd(7, '_');
                    const hasRed = !isDl && flagsStr.indexOf('R') !== -1;
                    const okCount = typeof r.okCount === 'number' ? r.okCount : (flagsStr.match(/G/g) || []).length;
                    const scoreCls = hasRed ? 'fdhm-etf-score is-red' : (okCount >= 7 ? 'fdhm-etf-score is-full' : 'fdhm-etf-score is-part');
                    const pillsHtml = buildSevenPillsHtml(flagsStr, legend, isDl ? null : r.redReasons);
                    const redReasonHtml = hasRed && r.redReasons
                        ? `<div style="font-size:10.5px;color:#991b1b;padding-left:2px;">⚠ ${escHtml(formatRedReasonsText(r.redReasons))}</div>`
                        : '';
                    const dlBadge = isDl
                        ? `<span class="fdhm-delisted-badge">已下櫃${r.delistedDate ? ' ' + escHtml(r.delistedDate) : ''}</span>`
                        : `<span class="${scoreCls}">${okCount}/7</span>`;

                    return `
                        <div class="fdhm-etf-row${hasRed ? ' has-anomaly' : ''}${isDl ? ' is-delisted' : ''}" data-etf-code="${escHtml(r.code)}"${isDl ? ' data-delisted="true"' : ''}>
                            <div class="fdhm-etf-row-main">
                                <div class="fdhm-etf-id-col">
                                    <span class="fdhm-etf-code-txt" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-weight:800;color:#1b2620;min-width:56px;">${escHtml(r.code)}</span>
                                    <span class="fdhm-etf-name-txt" style="color:#334155;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escHtml(r.name)}">${escHtml(r.name)}</span>
                                    ${dlBadge}
                                </div>
                                <div class="fdhm-pill-group">${pillsHtml}</div>
                            </div>
                            ${redReasonHtml}
                        </div>
                    `;
                }).join('');

                const emptyMsg = filterMode === 'incomplete'
                    ? '🎉 此投信所有 ETF 均已達成 7/7 滿燈，無缺漏標的！'
                    : '尚無可對應之 ETF 覆蓋資料。';

                return `
                    <div class="fdhm-prov-expand-panel" data-expanded-provider="${escHtml(provider.id)}">
                        <div class="fdhm-expand-head">
                            <div>
                                <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                                    <strong style="font-size:13px;color:#1b2620;">🔎 ${escHtml(provider.name)} — 7 大資料庫覆蓋明細</strong>
                                    <span style="font-family:monospace;font-size:11px;color:#64748b;">(${escHtml(provider.id)})</span>
                                </div>
                                <div style="font-size:11px;color:#475569;margin-top:3px;">
                                    全庫共 <strong>${fmtNum(totalCatalog)}</strong> 檔（平準金 ${fmtNum(provider.etfCount || 0)} 檔）・滿 7 燈 <strong style="color:#15803d;">${fmtNum(full7)}</strong> 檔・未滿 7 燈 <strong>${fmtNum(incompleteCount)}</strong> 檔${anomalyCount > 0 ? `・<strong style="color:#b91c1c;">紅燈異常 ${fmtNum(anomalyCount)} 檔</strong>` : ''}${delistedRows.length > 0 ? `・<span style="color:#64748b;">已下市 ${fmtNum(delistedRows.length)} 檔${showDelistedEtfs ? '（已展開）' : '（已隱藏）'}</span>` : ''}
                                </div>
                            </div>
                            <div class="fdhm-filter-bar">
                                <button type="button" class="fdhm-filter-btn${filterMode === 'all' ? ' is-active' : ''}" data-fdhm-filter="all" data-filter-provider="${escHtml(provider.id)}">全部 (${fmtNum(allRows.length)})</button>
                                <button type="button" class="fdhm-filter-btn${filterMode === 'incomplete' ? ' is-active' : ''}" data-fdhm-filter="incomplete" data-filter-provider="${escHtml(provider.id)}">未滿 7 燈 (${fmtNum(incompleteCount)})</button>
                                <button type="button" class="fdhm-filter-btn" data-fdhm-collapse-prov="${escHtml(provider.id)}" title="收合明細">收合 ▴</button>
                            </div>
                        </div>
                        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:10.5px;color:#64748b;">
                            <span>燈號說明：</span>
                            <span><span class="fdhm-pill is-g">亮綠</span> 已收錄正常</span>
                            <span><span class="fdhm-pill is-m">灰暗</span> 未收錄／不適用</span>
                            <span><span class="fdhm-pill is-r">亮紅</span> 異常待修</span>
                        </div>
                        <div class="fdhm-etf-list">
                            ${rowsHtml || `<div style="padding:14px;text-align:center;color:#5e7568;background:#fff;border:1px dashed #d5cfc3;border-radius:9px;font-size:12px;">${emptyMsg}</div>`}
                        </div>
                    </div>
                `;
            }

            function buildEtfSearchResultsHtml(query, sortedProviders, legend) {
                const q = query.trim().toLowerCase();
                const matches = [];
                sortedProviders.forEach(p => {
                    const provMatch = (String(p.name || '').toLowerCase().indexOf(q) !== -1) ||
                                      (String(p.id || '').toLowerCase().indexOf(q) !== -1);
                    const rows = Array.isArray(p.etfRows) ? p.etfRows : [];
                    rows.forEach(r => {
                        if (r.delisted && !showDelistedEtfs) return;
                        if (provMatch ||
                            String(r.code || '').toLowerCase().indexOf(q) !== -1 ||
                            String(r.name || '').toLowerCase().indexOf(q) !== -1) {
                            matches.push({ provider: p, row: r });
                        }
                    });
                });

                const rowsHtml = matches.map(({ provider, row }) => {
                    const isDl = !!row.delisted;
                    const flagsStr = String(row.flags || '_______').padEnd(7, '_');
                    const hasRed = !isDl && flagsStr.indexOf('R') !== -1;
                    const okCount = typeof row.okCount === 'number' ? row.okCount : (flagsStr.match(/G/g) || []).length;
                    const scoreCls = hasRed ? 'fdhm-etf-score is-red' : (okCount >= 7 ? 'fdhm-etf-score is-full' : 'fdhm-etf-score is-part');
                    const pillsHtml = buildSevenPillsHtml(flagsStr, legend, isDl ? null : row.redReasons);
                    const redReasonHtml = hasRed && row.redReasons
                        ? `<div class="fdhm-red-reason">${escHtml(formatRedReasonsText(row.redReasons))}</div>`
                        : '';
                    const singleCopyBtn = hasRed
                        ? `<button type="button" class="fdhm-copy-single-btn" data-search-copy-red="${escHtml(row.code)}" data-search-prov-id="${escHtml(provider.id)}">📋 複製單檔修復指令</button>`
                        : '';
                    const badgeHtml = isDl
                        ? `<span class="fdhm-delisted-badge">已下櫃${row.delistedDate ? ' ' + escHtml(row.delistedDate) : ''}</span>`
                        : `<span class="${scoreCls}">${okCount}/7</span>`;

                    return `
                        <div class="fdhm-etf-row${hasRed ? ' has-anomaly' : ''}${isDl ? ' is-delisted' : ''}" data-search-etf-code="${escHtml(row.code)}"${isDl ? ' data-delisted="true"' : ''}>
                            <div class="fdhm-etf-row-main">
                                <div class="fdhm-etf-id-col">
                                    <span class="fdhm-prov-chip">${escHtml(provider.name)}</span>
                                    <span class="fdhm-etf-code-txt" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-weight:800;color:#1b2620;min-width:56px;">${escHtml(row.code)}</span>
                                    <span class="fdhm-etf-name-txt" style="color:#334155;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escHtml(row.name)}">${escHtml(row.name)}</span>
                                    ${badgeHtml}
                                </div>
                                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                    <div class="fdhm-pill-group">${pillsHtml}</div>
                                    ${singleCopyBtn}
                                </div>
                            </div>
                            ${redReasonHtml}
                        </div>
                    `;
                }).join('');

                return `
                    <div class="fdhm-search-results" id="fdhmEtfSearchResults">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;">
                            <strong style="color:#1b2620;">🔎 全站秒搜「${escHtml(query.trim())}」：找到 ${fmtNum(matches.length)} 檔 ETF</strong>
                            <span style="font-size:10.5px;color:#64748b;">清空搜尋框即恢復 23 家投信卡片視圖</span>
                        </div>
                        <div class="fdhm-etf-list">
                            ${rowsHtml || `<div style="padding:14px;text-align:center;color:#5e7568;background:#fff;border:1px dashed #d5cfc3;border-radius:9px;font-size:12px;">找不到符合「${escHtml(query.trim())}」的 ETF 或投信。</div>`}
                        </div>
                    </div>
                `;
            }

            function buildProvidersBodyHtml() {
                const providersDetailRaw = (lastReport && Array.isArray(lastReport.providersDetail)) ? lastReport.providersDetail : [];
                const legend = (lastReport && Array.isArray(lastReport.etfFlagLegend) && lastReport.etfFlagLegend.length === 7)
                    ? lastReport.etfFlagLegend
                    : DEFAULT_FLAG_LEGEND;

                const provOrder = { failed: 0, skipped_geo: 1, ok: 2 };
                const sortedProviders = providersDetailRaw.slice().sort((a, b) => {
                    const ra = provOrder[a.status] ?? 3;
                    const rb = provOrder[b.status] ?? 3;
                    if (ra !== rb) return ra - rb;
                    return (b.etfCount || 0) - (a.etfCount || 0);
                });

                if (etfSearchQuery && etfSearchQuery.trim()) {
                    return buildEtfSearchResultsHtml(etfSearchQuery, sortedProviders, legend);
                }

                const attentionProviders = sortedProviders.filter(p => p.status !== 'ok');
                const okProviders = sortedProviders.filter(p => p.status === 'ok');

                const attentionHtml = attentionProviders.map(p => {
                    const isFailed = p.status === 'failed';
                    const isExp = expandedProviderIds.has(p.id);
                    const cls = (isFailed ? 'fdhm-prov-alert-row is-failed' : 'fdhm-prov-alert-row is-skipped') + (isExp ? ' is-expanded' : '');
                    const badgeStyle = isFailed ? 'background:#dc2626;color:#fff;' : 'background:#b48232;color:#fff;';
                    const badgeText = isFailed ? '🚨 異常失敗' : '⚠ 海外 IP 阻擋略過';
                    const totalCat = typeof p.totalCatalogCount === 'number' ? p.totalCatalogCount : (p.etfCount || 0);
                    return `
                        <div class="${cls}" data-provider-id="${escHtml(p.id)}" role="button" tabindex="0" aria-expanded="${isExp ? 'true' : 'false'}">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                                <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                                    <span style="font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:999px;${badgeStyle}">${badgeText}</span>
                                    <strong style="font-size:13px;">${escHtml(p.name)}</strong>
                                    <span style="font-family:monospace;font-size:11px;opacity:0.8;">(${escHtml(p.id)})</span>
                                </div>
                                <div style="display:flex;align-items:center;gap:8px;font-size:11.5px;font-weight:700;">
                                    <span>平準 ${fmtNum(p.etfCount || 0)} 檔（全庫 ${fmtNum(totalCat)} 檔）・更新：${escHtml(p.lastUpdated || '未知')}</span>
                                    <span style="font-size:11px;opacity:0.85;">${isExp ? '▴ 收合' : '▾ 展開'}</span>
                                </div>
                            </div>
                            <div style="font-size:11.5px;line-height:1.45;opacity:0.95;">${escHtml(p.note || '')}</div>
                        </div>
                        ${isExp ? buildExpandedProviderPanelHtml(p, legend) : ''}
                    `;
                }).join('');

                const okProvHtml = okProviders.map(p => {
                    const isExp = expandedProviderIds.has(p.id);
                    const totalCat = typeof p.totalCatalogCount === 'number' ? p.totalCatalogCount : (p.etfCount || 0);
                    const full7 = typeof p.full7Count === 'number' ? p.full7Count : 0;
                    const anom = typeof p.anomalyCount === 'number' ? p.anomalyCount : 0;
                    const cardHtml = `
                        <div class="fdhm-prov-item${isExp ? ' is-expanded' : ''}" data-provider-id="${escHtml(p.id)}" role="button" tabindex="0" aria-expanded="${isExp ? 'true' : 'false'}" title="點擊展開 ${escHtml(p.name)} 每檔 ETF 7 大資料庫亮燈狀態">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                                <strong style="font-size:12px;color:#1e2923;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escHtml(p.name)}">${escHtml(p.name)}</strong>
                                <div style="display:inline-flex;align-items:center;gap:4px;flex-shrink:0;">
                                    ${anom > 0 ? `<span style="font-size:10px;font-weight:800;color:#b91c1c;background:#fee2e2;border:1px solid rgba(220,38,38,0.4);padding:1px 6px;border-radius:999px;">紅 ${anom}</span>` : ''}
                                    <span style="font-size:10px;font-weight:800;color:#15803d;background:#eef7f1;border:1px solid rgba(22,163,74,0.3);padding:1px 6px;border-radius:999px;">正常</span>
                                </div>
                            </div>
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:#64748b;">
                                <span style="font-family:monospace;">${escHtml(p.id)}</span>
                                <span style="font-weight:700;color:#334155;">平準 ${fmtNum(p.etfCount || 0)} 檔</span>
                            </div>
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:10.5px;color:#5e7568;">
                                <span>全庫 ${fmtNum(totalCat)} 檔（滿燈 ${fmtNum(full7)}）</span>
                                <span style="font-weight:700;color:#3b5245;">${isExp ? '▴ 收合' : '▾ 展開'}</span>
                            </div>
                            <div style="font-size:10px;color:#64748b;">更新：${escHtml(p.lastUpdated || '—')}</div>
                        </div>
                    `;
                    return isExp ? (cardHtml + buildExpandedProviderPanelHtml(p, legend)) : cardHtml;
                }).join('');

                return `
                    ${attentionHtml ? `<div class="fdhm-prov-alerts">${attentionHtml}</div>` : ''}
                    <div class="fdhm-prov-grid">
                        ${okProvHtml || (attentionHtml ? '' : '<div style="grid-column:1/-1;padding:14px;text-align:center;color:#64748b;background:#fff;border:1px solid #e4dfd4;border-radius:10px;">尚無投信明細資料</div>')}
                    </div>
                `;
            }

            function buildProvidersSectionInnerHtml() {
                const providersSummary = (lastReport && lastReport.providersSummary) ? lastReport.providersSummary : null;
                const providersDetailRaw = (lastReport && Array.isArray(lastReport.providersDetail)) ? lastReport.providersDetail : [];
                const provCountBadge = providersSummary
                    ? `共 ${providersSummary.total} 家（正常 ${providersSummary.ok}・海外略過 ${providersSummary.skippedGeo}・失敗 ${providersSummary.failed}）`
                    : (providersDetailRaw.length ? `共 ${providersDetailRaw.length} 家` : '');
                const delistedCount = (lastReport && typeof lastReport.delistedCount === 'number')
                    ? lastReport.delistedCount
                    : providersDetailRaw.reduce((acc, p) => acc + ((Array.isArray(p.etfRows) ? p.etfRows.filter(r => r.delisted).length : 0)), 0);

                return `
                    <div class="fdhm-sec-title">
                        <div>
                            <span>🏦 23 家投信平準庫爬蟲狀態明細</span>
                            <span style="font-size:11px;font-weight:600;color:#5e7568;margin-left:6px;">${escHtml(provCountBadge)}</span>
                        </div>
                        <div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;">
                            <label class="fdhm-delisted-toggle" title="預設隱藏已下市／下櫃清算標的，不影響正常檔數與綠燈判斷">
                                <input type="checkbox" id="fdhmShowDelistedToggle"${showDelistedEtfs ? ' checked' : ''}>
                                <span>顯示已下市／清算標的（${fmtNum(delistedCount)} 檔）</span>
                            </label>
                            <button type="button" class="fdhm-filter-btn" id="fdhmExpandAllProvBtn">📂 全部展開</button>
                            <button type="button" class="fdhm-filter-btn" id="fdhmCollapseAllProvBtn">📁 全部收合</button>
                        </div>
                    </div>
                    <div class="fdhm-search-bar">
                        <span style="font-size:13px;opacity:0.75;">🔍</span>
                        <input type="text" id="fdhmEtfSearchInput" class="fdhm-search-input" value="${escHtml(etfSearchQuery)}" placeholder="全站 ETF 單檔秒搜（輸入代號如 00881 / 00919、簡稱或投信名稱，即時直查 7 燈）" autocomplete="off">
                        <button type="button" id="fdhmEtfSearchClearBtn" class="fdhm-search-clear" style="display:${etfSearchQuery ? 'inline-block' : 'none'};">✕ 清除</button>
                    </div>
                    <div id="fdhmProvidersBody">
                        ${buildProvidersBodyHtml()}
                    </div>
                `;
            }

            function bindProvidersBodyEvents() {
                const body = document.getElementById('fdhmProvidersBody');
                if (!body) return;

                body.querySelectorAll('[data-provider-id]').forEach(card => {
                    const toggle = () => {
                        const pid = card.getAttribute('data-provider-id');
                        if (!pid) return;
                        if (expandedProviderIds.has(pid)) {
                            expandedProviderIds.delete(pid);
                            rerenderProvidersBody(null);
                        } else {
                            expandedProviderIds.add(pid);
                            if (!providerFilterModes[pid]) providerFilterModes[pid] = 'all';
                            rerenderProvidersBody(pid);
                        }
                    };
                    card.addEventListener('click', toggle);
                    card.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggle();
                        }
                    });
                });

                body.querySelectorAll('[data-fdhm-filter]').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const mode = btn.getAttribute('data-fdhm-filter');
                        const pid = btn.getAttribute('data-filter-provider');
                        if (pid && (mode === 'all' || mode === 'incomplete')) {
                            providerFilterModes[pid] = mode;
                            rerenderProvidersBody(null);
                        }
                    });
                });

                body.querySelectorAll('[data-fdhm-collapse-prov]').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const pid = btn.getAttribute('data-fdhm-collapse-prov');
                        if (pid) {
                            expandedProviderIds.delete(pid);
                            rerenderProvidersBody(null);
                        }
                    });
                });

                body.querySelectorAll('[data-search-copy-red]').forEach(btn => {
                    btn.addEventListener('click', async (e) => {
                        e.stopPropagation();
                        const code = btn.getAttribute('data-search-copy-red');
                        const pid = btn.getAttribute('data-search-prov-id');
                        const redAlerts = (lastReport && Array.isArray(lastReport.redAlerts)) ? lastReport.redAlerts : [];
                        let alertObj = redAlerts.find(a => a.code === code);
                        if (!alertObj && lastReport && Array.isArray(lastReport.providersDetail)) {
                            const prov = lastReport.providersDetail.find(p => p.id === pid);
                            const row = prov && Array.isArray(prov.etfRows) ? prov.etfRows.find(r => r.code === code) : null;
                            if (prov && row) {
                                alertObj = {
                                    providerId: prov.id,
                                    providerName: prov.name,
                                    code: row.code,
                                    name: row.name,
                                    okCount: row.okCount,
                                    flags: row.flags,
                                    redKeys: Object.keys(row.redReasons || {}),
                                    redReasons: row.redReasons || {}
                                };
                            }
                        }
                        if (alertObj) {
                            await copyTextWithFeedback(buildSingleRedRepairPrompt(alertObj), btn, '✅ 已複製');
                        }
                    });
                });
            }

            function bindProvidersSectionEvents() {
                const sec = document.getElementById('fdhmProvidersSection');
                if (!sec) return;

                const expandAllBtn = document.getElementById('fdhmExpandAllProvBtn');
                if (expandAllBtn) {
                    expandAllBtn.addEventListener('click', () => {
                        etfSearchQuery = '';
                        const inp = document.getElementById('fdhmEtfSearchInput');
                        const clr = document.getElementById('fdhmEtfSearchClearBtn');
                        if (inp) inp.value = '';
                        if (clr) clr.style.display = 'none';
                        const allProvs = (lastReport && Array.isArray(lastReport.providersDetail)) ? lastReport.providersDetail : [];
                        expandedProviderIds = new Set(allProvs.map(p => p.id));
                        rerenderProvidersBody(null);
                    });
                }

                const collapseAllBtn = document.getElementById('fdhmCollapseAllProvBtn');
                if (collapseAllBtn) {
                    collapseAllBtn.addEventListener('click', () => {
                        expandedProviderIds.clear();
                        rerenderProvidersBody(null);
                    });
                }

                const showDelistedToggle = document.getElementById('fdhmShowDelistedToggle');
                if (showDelistedToggle) {
                    showDelistedToggle.addEventListener('change', () => {
                        showDelistedEtfs = !!showDelistedToggle.checked;
                        rerenderProvidersBody(null);
                    });
                }

                const searchInput = document.getElementById('fdhmEtfSearchInput');
                const clearBtn = document.getElementById('fdhmEtfSearchClearBtn');
                if (searchInput) {
                    searchInput.addEventListener('input', () => {
                        etfSearchQuery = searchInput.value || '';
                        if (clearBtn) clearBtn.style.display = etfSearchQuery ? 'inline-block' : 'none';
                        rerenderProvidersBody(null);
                    });
                }
                if (clearBtn) {
                    clearBtn.addEventListener('click', () => {
                        etfSearchQuery = '';
                        if (searchInput) {
                            searchInput.value = '';
                            searchInput.focus();
                        }
                        clearBtn.style.display = 'none';
                        rerenderProvidersBody(null);
                    });
                }

                bindProvidersBodyEvents();
            }

            function rerenderProvidersBody(scrollTargetPid) {
                const body = document.getElementById('fdhmProvidersBody');
                if (!body || !sessionUnlocked) return;
                body.innerHTML = buildProvidersBodyHtml();
                bindProvidersBodyEvents();
                if (scrollTargetPid) {
                    const panel = body.querySelector(`.fdhm-prov-expand-panel[data-expanded-provider="${scrollTargetPid}"]`);
                    if (panel && typeof panel.scrollIntoView === 'function') {
                        try { panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {}
                    }
                }
            }

            function computeNextMonthlyTwIso(dayOfMonth, hourTw = 9, minTw = 30) {
                const nowMs = Date.now();
                const twNow = new Date(nowMs + 8 * 3600 * 1000);
                let y = twNow.getUTCFullYear();
                let m = twNow.getUTCMonth() + 1;
                const makeIso = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}-${String(dayOfMonth).padStart(2, '0')}T${String(hourTw).padStart(2, '0')}:${String(minTw).padStart(2, '0')}:00+08:00`;
                let iso = makeIso(y, m);
                if (Date.parse(iso) <= nowMs) {
                    m += 1;
                    if (m > 12) { m = 1; y += 1; }
                    iso = makeIso(y, m);
                }
                const hhLabel = hourTw < 12 ? `上午${String(hourTw).padStart(2, '0')}:${String(minTw).padStart(2, '0')}` : `下午${String(hourTw === 12 ? 12 : hourTw - 12).padStart(2, '0')}:${String(minTw).padStart(2, '0')}`;
                return { iso, formatted: `${y}年${m}月${dayOfMonth}日 ${hhLabel}` };
            }

            function fmtTwUpdatedAt(isoStr) {
                if (!isoStr) return { formatted: '尚未初始化', ageDays: null, ageText: '—' };
                const ms = Date.parse(isoStr);
                if (!Number.isFinite(ms)) return { formatted: String(isoStr), ageDays: null, ageText: '—' };
                const diffH = Math.max(0, Math.floor((Date.now() - ms) / 3600000));
                const ageDays = Math.floor(diffH / 24);
                const remH = diffH % 24;
                const tw = new Date(ms + 8 * 3600 * 1000);
                const formatted = `${tw.getUTCFullYear()}年${tw.getUTCMonth() + 1}月${tw.getUTCDate()}日 ${String(tw.getUTCHours()).padStart(2, '0')}:${String(tw.getUTCMinutes()).padStart(2, '0')}`;
                const ageText = ageDays > 0 ? `${ageDays} 天 ${remH} 小時前` : `${diffH} 小時前`;
                return { formatted, ageDays, ageText };
            }

            function buildStatutoryCardObjects() {
                const cards = [];
                const sched3 = computeNextMonthlyTwIso(3, 9, 30);
                const sched5 = computeNextMonthlyTwIso(5, 9, 30);

                // 1. 綜所稅 (SYS_05)
                const tax = statutoryDbs.tax;
                if (tax && tax.meta) {
                    const yKey = String(tax.meta.activeYear || 2027);
                    const yr = (tax.years && (tax.years[yKey] || tax.years['2027'] || tax.years['2026'])) || {};
                    const alertObj = (tax.changeAlerts && tax.changeAlerts.mofTaxAnnouncement) || {};
                    const hasRev = alertObj.status === 'review_needed';
                    const upd = fmtTwUpdatedAt(tax.meta.updatedAt);
                    const isStale = upd.ageDays !== null && upd.ageDays > 45;
                    cards.push({
                        id: 'tax_rules',
                        shortLabel: '綜所稅',
                        moduleTag: 'SYS_05 / SYS_03',
                        name: '綜合所得稅法定參數庫',
                        file: 'tax_rules_db.json',
                        status: isStale ? 'critical' : (hasRev ? 'warn' : 'ok'),
                        hasReviewNeeded: hasRev,
                        formattedUpdatedAt: upd.formatted,
                        ageText: upd.ageText,
                        thresholdText: '斷更警報紅線：45 天',
                        scheduleType: '每月 5 日 09:30 自動',
                        nextExpectedAt: sched5.iso,
                        nextExpectedFormatted: sched5.formatted,
                        metrics: [
                            { k: '生效年度', v: `民國 ${tax.meta.activeRocYear || 116} 年（${yKey}）` },
                            { k: '免稅額（一般／70歲）', v: `$${fmtNum(yr.exemptionGeneral)} / $${fmtNum(yr.exemptionSenior70)}` },
                            { k: '標扣（單身／已婚）', v: `$${fmtNum(yr.stdDedSingle)} / $${fmtNum(yr.stdDedMarried)}` },
                            { k: '基本生活費／退職免稅', v: `$${fmtNum(yr.basicLivingExpense)} / $${fmtNum(yr.retirementLumpLow)}×年資` }
                        ],
                        message: alertObj.detail || '財政部綜所稅免稅額、級距與退職免稅額正常',
                        reviewPrompt: `請協助檢查 FlowSystem 的 tax_rules_db.json（來源：財政部賦稅署），偵測到公告異動：${alertObj.detail || ''}。請核對最新年度免稅額、標扣、級距與退職所得免稅額並更新。`
                    });
                } else {
                    cards.push({
                        id: 'tax_rules', shortLabel: '綜所稅', moduleTag: 'SYS_05 / SYS_03',
                        name: '綜合所得稅法定參數庫', file: 'tax_rules_db.json',
                        status: 'warn', hasReviewNeeded: false, formattedUpdatedAt: '尚未部署 JSON', ageText: '待上傳',
                        thresholdText: '斷更警報紅線：45 天', scheduleType: '每月 5 日 09:30 自動',
                        nextExpectedAt: sched5.iso, nextExpectedFormatted: sched5.formatted,
                        metrics: [{ k: '狀態', v: '請確認 tax_rules_db.json 已推送至根目錄' }],
                        message: '尚未讀取到 tax_rules_db.json'
                    });
                }

                // 2. 勞保老年給付 (SYS_02)
                const li = statutoryDbs.laborInsurance;
                if (li && li.meta && li.current) {
                    const cur = li.current;
                    const alertObj = (li.changeAlerts && li.changeAlerts.bliSalaryTable) || {};
                    const hasRev = alertObj.status === 'review_needed';
                    const upd = fmtTwUpdatedAt(li.meta.updatedAt);
                    const isStale = upd.ageDays !== null && upd.ageDays > 45;
                    cards.push({
                        id: 'labor_insurance',
                        shortLabel: '勞保給付',
                        moduleTag: 'SYS_02',
                        name: '勞保老年給付費率與級距庫',
                        file: 'labor_insurance_db.json',
                        status: isStale ? 'critical' : (hasRev ? 'warn' : 'ok'),
                        hasReviewNeeded: hasRev,
                        formattedUpdatedAt: upd.formatted,
                        ageText: upd.ageText,
                        thresholdText: '斷更警報紅線：45 天',
                        scheduleType: '每月 5 日 09:30 自動',
                        nextExpectedAt: sched5.iso,
                        nextExpectedFormatted: sched5.formatted,
                        metrics: [
                            { k: '生效日', v: `${cur.effectiveFrom || '—'}（民國 ${cur.rocYear || 116} 年）` },
                            { k: '普通事故／總費率', v: `${((cur.ordinaryAccidentRate || 0) * 100).toFixed(1)}% / ${((cur.totalLaborRate || 0) * 100).toFixed(1)}%` },
                            { k: '投保薪資上下限', v: `$${fmtNum(cur.minInsuredSalary)} ～ $${fmtNum(cur.maxInsuredSalary)}` },
                            { k: '法定請領年齡', v: `${cur.statutoryRetirementAge || 65} 歲（展延/減給 ±4%/年）` }
                        ],
                        message: alertObj.detail || '勞保局投保薪資分級表與費率正常',
                        reviewPrompt: `請協助檢查 FlowSystem 的 labor_insurance_db.json（來源：勞動部勞工保險局），偵測到分級表異動：${alertObj.detail || ''}。請核對最新投保薪資上下限與費率並更新。`
                    });
                } else {
                    cards.push({
                        id: 'labor_insurance', shortLabel: '勞保給付', moduleTag: 'SYS_02',
                        name: '勞保老年給付費率與級距庫', file: 'labor_insurance_db.json',
                        status: 'warn', hasReviewNeeded: false, formattedUpdatedAt: '尚未部署 JSON', ageText: '待上傳',
                        thresholdText: '斷更警報紅線：45 天', scheduleType: '每月 5 日 09:30 自動',
                        nextExpectedAt: sched5.iso, nextExpectedFormatted: sched5.formatted,
                        metrics: [{ k: '狀態', v: '請確認 labor_insurance_db.json 已推送至根目錄' }],
                        message: '尚未讀取到 labor_insurance_db.json'
                    });
                }

                // 3. 勞工退休金專戶 (SYS_03)
                const lp = statutoryDbs.laborPension;
                if (lp && lp.meta && lp.current) {
                    const cur = lp.current;
                    const my = cur.latestMonthlyYield || {};
                    const gy = cur.latestGuaranteedYield || {};
                    const annYrs = lp.annualConfirmedYields ? Object.keys(lp.annualConfirmedYields).sort() : [];
                    const lastAnnYr = annYrs.length ? annYrs[annYrs.length - 1] : '—';
                    const lastAnnVal = annYrs.length ? lp.annualConfirmedYields[lastAnnYr] : null;
                    const alertObj = (lp.changeAlerts && lp.changeAlerts.blfMonthlyYield) || {};
                    const hasRev = alertObj.status === 'review_needed';
                    const upd = fmtTwUpdatedAt(lp.meta.updatedAt);
                    const isStale = upd.ageDays !== null && upd.ageDays > 45;
                    cards.push({
                        id: 'labor_pension',
                        shortLabel: '勞退專戶',
                        moduleTag: 'SYS_03',
                        name: '新制勞工退休基金收益率與參數庫',
                        file: 'labor_pension_db.json',
                        status: isStale ? 'critical' : (hasRev ? 'warn' : 'ok'),
                        hasReviewNeeded: hasRev,
                        formattedUpdatedAt: upd.formatted,
                        ageText: upd.ageText,
                        thresholdText: '斷更警報紅線：45 天',
                        scheduleType: '每月 3 日 09:30 自動',
                        nextExpectedAt: sched3.iso,
                        nextExpectedFormatted: sched3.formatted,
                        metrics: [
                            { k: '最新累計收益率', v: `${my.rocYearMonth || '—'}：${typeof my.yieldPct === 'number' ? my.yieldPct.toFixed(4) + '%' : '—'}` },
                            { k: '最近全年確定率', v: `${lastAnnYr} 年：${typeof lastAnnVal === 'number' ? lastAnnVal.toFixed(4) + '%' : '—'}` },
                            { k: '最低保證收益率', v: `${gy.rocYearMonth || '—'}：${typeof gy.ratePct === 'number' ? gy.ratePct.toFixed(4) + '%' : '—'}` },
                            { k: '月領預定利率／提繳上限', v: `${((cur.annuityPredeterminedRate || 0) * 100).toFixed(4)}% / $${fmtNum(cur.maxContributionSalary)}` }
                        ],
                        message: alertObj.detail || '勞動基金運用局新制勞退收益率正常',
                        reviewPrompt: `請協助檢查 FlowSystem 的 labor_pension_db.json（來源：勞動基金運用局），偵測到網頁結構異動：${alertObj.detail || ''}。請確認解析規則並更新。`
                    });
                } else {
                    cards.push({
                        id: 'labor_pension', shortLabel: '勞退專戶', moduleTag: 'SYS_03',
                        name: '新制勞工退休基金收益率與參數庫', file: 'labor_pension_db.json',
                        status: 'warn', hasReviewNeeded: false, formattedUpdatedAt: '尚未部署 JSON', ageText: '待上傳',
                        thresholdText: '斷更警報紅線：45 天', scheduleType: '每月 3 日 09:30 自動',
                        nextExpectedAt: sched3.iso, nextExpectedFormatted: sched3.formatted,
                        metrics: [{ k: '狀態', v: '請確認 labor_pension_db.json 已推送至根目錄' }],
                        message: '尚未讀取到 labor_pension_db.json'
                    });
                }
                return cards;
            }

            function renderStatutoryCardHtml(sc) {
                const sColor = sc.status === 'critical' ? '#dc2626' : ((sc.status === 'warn' || sc.hasReviewNeeded) ? '#d97706' : '#16a34a');
                const sTag = sc.status === 'critical' ? '紅燈' : (sc.hasReviewNeeded ? '⚠ 官方異動待核對' : (sc.status === 'warn' ? '黃燈提醒' : '綠燈正常'));
                const sCls = sc.status === 'critical' ? 'fdhm-db-card is-critical' : ((sc.status === 'warn' || sc.hasReviewNeeded) ? 'fdhm-db-card is-warn' : 'fdhm-db-card');
                const cd = formatCountdown(sc.nextExpectedAt);
                const revBox = sc.hasReviewNeeded ? `
                    <div style="background:#fffbeb;border:1.5px solid rgba(217,119,6,0.55);border-radius:10px;padding:9px 11px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                        <span style="font-size:11.5px;font-weight:700;color:#92400e;">⚠ ${escHtml(sc.message)}</span>
                        <button type="button" class="fdhm-copy-stat-rev-btn" data-stat-id="${escHtml(sc.id)}" style="padding:4px 10px;border-radius:8px;border:1px solid rgba(217,119,6,0.55);background:#f59e0b;color:#fff;font-size:11px;font-weight:800;cursor:pointer;">📋 複製核對指令</button>
                    </div>` : '';
                return `
                    <div class="${sCls}" data-db-id="${escHtml(sc.id)}">
                        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                            <div style="min-width:0;flex:1;">
                                <div style="font-size:13.5px;font-weight:800;color:#1e2923;line-height:1.35;">
                                    <span class="fdhm-db-short-badge">${escHtml(sc.shortLabel)}</span>${escHtml(sc.name)}
                                    <span style="font-size:10.5px;font-weight:700;color:#475569;margin-left:4px;">(${escHtml(sc.moduleTag)})</span>
                                </div>
                                <div style="font-family:monospace;font-size:10.5px;color:#64748b;margin-top:2px;">${escHtml(sc.file)}</div>
                            </div>
                            <span style="flex-shrink:0;font-size:10.5px;font-weight:800;color:${sColor};border:1px solid ${sColor}44;background:${sColor}14;padding:2px 9px;border-radius:999px;">${escHtml(sTag)}</span>
                        </div>
                        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:6px;font-size:11px;">
                            ${sc.metrics.map(m => `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:6px 9px;"><span style="color:#64748b;">${escHtml(m.k)}：</span><strong style="color:#1e293b;">${escHtml(m.v)}</strong></div>`).join('')}
                        </div>
                        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px;">
                            <div class="fdhm-last-upd-box">
                                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                                    <span style="font-weight:800;color:#431407;">🕒 上次檢查：${escHtml(sc.formattedUpdatedAt)}</span>
                                    <span style="font-size:10px;padding:1px 6px;border-radius:999px;background:#ffedd5;color:#9a3412;border:1px solid #fdba74;font-weight:700;">官方同步</span>
                                </div>
                                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:#9a3412;">
                                    <span style="font-weight:700;">${escHtml(sc.ageText)}</span>
                                    <span style="color:#7c2d12;font-weight:600;">${escHtml(sc.thresholdText)}</span>
                                </div>
                            </div>
                            <div class="fdhm-sched-box">
                                <div class="fdhm-sched-row">
                                    <span class="fdhm-freq-tag">⏱ ${escHtml(sc.scheduleType)}</span>
                                    <span class="fdhm-countdown${cd.overdue ? ' is-overdue' : ''}" data-target-iso="${escHtml(sc.nextExpectedAt)}">${escHtml(cd.text)}</span>
                                </div>
                                <div class="fdhm-sched-row" style="color:#1e3a8a;font-weight:700;">
                                    <span>📅 下次預計：${escHtml(sc.nextExpectedFormatted)}</span>
                                </div>
                            </div>
                        </div>
                        ${revBox}
                        <div style="font-size:11.5px;color:#475569;line-height:1.45;">${escHtml(sc.message)}</div>
                    </div>
                `;
            }

            function renderDashboardModal() {
                if (!sessionUnlocked) {
                    removeDashboardDom();
                    return;
                }
                removeDashboardDom();
                ensureStyles();

                const status = (lastReport && lastReport.overallStatus) ? String(lastReport.overallStatus) : 'loading';
                const formattedCheckedAt = (lastReport && (lastReport.formattedCheckedAt || lastReport.checkedAt))
                    ? String(lastReport.formattedCheckedAt || lastReport.checkedAt)
                    : (isFetching ? '讀取中...' : '—');
                const summary = (lastReport && lastReport.summary)
                    ? String(lastReport.summary)
                    : (isFetching ? '正在從伺服器讀取最新資料健康報告...' : '尚未取得健康報告');
                const checks = (lastReport && Array.isArray(lastReport.checks)) ? lastReport.checks : [];
                const stats = (lastReport && lastReport.stats) ? lastReport.stats : {};
                const providersSummary = (lastReport && lastReport.providersSummary) ? lastReport.providersSummary : null;
                const providersDetailRaw = (lastReport && Array.isArray(lastReport.providersDetail)) ? lastReport.providersDetail : [];
                const redAlertsCount = (lastReport && Array.isArray(lastReport.redAlerts)) ? lastReport.redAlerts.length : 0;
                const storageSummary = (lastReport && lastReport.storageSummary) ? lastReport.storageSummary : null;
                const smokeTest = (lastReport && lastReport.smokeTest) ? lastReport.smokeTest : null;
                const utilityRates = (lastReport && lastReport.utilityRates) ? lastReport.utilityRates : null;
                const expectedSw = (lastReport && lastReport.expectedSwVersion) ? String(lastReport.expectedSwVersion) : '';

                const storageChipCls = storageSummary ? (storageSummary.status === 'warn' ? 'fdhm-meta-chip is-warn' : 'fdhm-meta-chip is-ok') : 'fdhm-meta-chip';
                const storageChipText = storageSummary
                    ? `💾 總庫 ${storageSummary.totalFormatted}（最大：${storageSummary.largestFile} ${storageSummary.largestFileFormatted}）`
                    : '💾 總庫體積：載入中';

                let smokeChipCls = 'fdhm-meta-chip';
                let smokeChipText = '🧪 模組巡檢：尚無紀錄';
                if (smokeTest) {
                    const stPass = String(smokeTest.status || '').toLowerCase() === 'pass';
                    smokeChipCls = stPass ? 'fdhm-meta-chip is-ok' : 'fdhm-meta-chip is-crit';
                    const stTime = smokeTest.checkedAtFormatted || smokeTest.checkedAt || '';
                    smokeChipText = stPass
                        ? `🧪 模組巡檢 ${smokeTest.passedPages}/${smokeTest.totalPages} PASS${stTime ? ` · ${stTime}` : ''}`
                        : `🧪 模組巡檢 ${smokeTest.passedPages}/${smokeTest.totalPages} FAIL（404:${smokeTest.local404Count || 0} / err:${smokeTest.pageErrorCount || 0}）`;
                }

                const palette = {
                    ok:       { dot: '#16a34a', bg: '#eef7f1', border: 'rgba(22,163,74,0.34)', text: '#166534', label: '全系統健康綠燈' },
                    warn:     { dot: '#d97706', bg: '#fffbeb', border: 'rgba(217,119,6,0.44)', text: '#92400e', label: '⚠ 資料源提醒（黃燈）' },
                    critical: { dot: '#dc2626', bg: '#fef2f2', border: 'rgba(220,38,38,0.48)', text: '#991b1b', label: '🚨 資料源需進廠維修（紅燈）' },
                    loading:  { dot: '#64748b', bg: '#f1f5f9', border: 'rgba(100,116,139,0.35)', text: '#334155', label: '體檢報告載入中...' }
                }[status] || { dot: '#64748b', bg: '#f1f5f9', border: 'rgba(100,116,139,0.35)', text: '#334155', label: '資料體檢' };

                const statutoryCards = buildStatutoryCardObjects();
                const allUtilAndStat = [...statutoryCards, ...(utilityRates ? [{
                    id: 'utility_rates', shortLabel: '水電瓦斯', moduleTag: 'SYS_18',
                    name: utilityRates.name || '民生公用事業費率庫', file: utilityRates.file || 'utility_rates_db.json',
                    status: (utilityRates.status === 'critical') ? 'critical' : ((utilityRates.status === 'warn' || utilityRates.hasReviewNeeded) ? 'warn' : 'ok'),
                    formattedUpdatedAt: utilityRates.formattedUpdatedAt || utilityRates.updatedAt || '—',
                    nextExpectedAt: utilityRates.nextExpectedAt || '',
                    scheduleType: utilityRates.scheduleType || '每月 3 日 09:30 自動'
                }] : [])];
                const etfOk = typeof stats.ok === 'number' ? stats.ok : checks.filter(c => c.status === 'ok').length;
                const etfTotal = typeof stats.totalChecks === 'number' ? stats.totalChecks : checks.length;
                const etfWarn = typeof stats.warn === 'number' ? stats.warn : checks.filter(c => c.status === 'warn').length;
                const etfCrit = typeof stats.critical === 'number' ? stats.critical : checks.filter(c => c.status === 'critical').length;
                const statOk = allUtilAndStat.filter(x => x.status === 'ok').length;
                const statWarn = allUtilAndStat.filter(x => x.status === 'warn').length;
                const statCrit = allUtilAndStat.filter(x => x.status === 'critical').length;
                const dbOkCount = etfOk + statOk;
                const dbTotalCount = etfTotal + allUtilAndStat.length;
                const dbWarnCount = etfWarn + statWarn;
                const dbCritCount = etfCrit + statCrit;
                const dbSummaryChip = dbTotalCount > 0
                    ? `全站資料庫：綠 ${dbOkCount} / ${dbTotalCount}` + (dbWarnCount ? `・黃 ${dbWarnCount}` : '') + (dbCritCount ? `・紅 ${dbCritCount}` : '')
                    : '資料庫：載入中';
                const failedProvCount = providersDetailRaw.filter(p => p.status === 'error' || p.status === 'failed' || p.status === 'critical').length;
                const totalIssueCount = dbWarnCount + dbCritCount + redAlertsCount + failedProvCount;

                const provSummaryText = providersSummary && providersSummary.text
                    ? providersSummary.text
                    : (providersDetailRaw.length ? `收錄 ${providersDetailRaw.length} 家投信` : '投信狀態載入中');

                // 7 大核心資料庫卡片（淡橘紅「上次更新」方塊 ＋ 淺藍「下次預計／倒數」方塊對比呈現）
                const dbCardsHtml = checks.map(c => {
                    const cSt = c.status || 'ok';
                    const cColor = cSt === 'critical' ? '#dc2626' : (cSt === 'warn' ? '#d97706' : '#16a34a');
                    const cTag = cSt === 'critical' ? '紅燈' : (cSt === 'warn' ? '黃燈' : '綠燈');
                    const cardCls = cSt === 'critical' ? 'fdhm-db-card is-critical' : (cSt === 'warn' ? 'fdhm-db-card is-warn' : 'fdhm-db-card');
                    const formattedTime = c.formattedUpdatedAt || c.updatedAt || '未知';
                    const timeSrc = c.timeSource ? `<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:#ffedd5;color:#9a3412;border:1px solid #fdba74;font-weight:700;">${escHtml(c.timeSource)}</span>` : '';
                    const sizePill = c.fileSizeText ? `<span style="font-family:monospace;font-size:10.5px;color:#64748b;background:#f6f4ef;padding:1px 6px;border-radius:6px;border:1px solid #e6e1d7;">${escHtml(c.fileSizeText)}</span>` : '';
                    const countBits = [];
                    if (typeof c.count === 'number') countBits.push(`${fmtNum(c.count)} 檔`);
                    if (typeof c.records === 'number') countBits.push(`${fmtNum(c.records)} 筆`);
                    const guardrailLine = c.guardrailSummary || '';
                    const ageStr = c.ageText || (typeof c.ageDays === 'number' ? `${c.ageDays} 天前` : '');
                    const threshStr = c.thresholdText || (typeof c.staleThresholdDays === 'number' ? `斷更警報紅線：${c.staleThresholdDays} 天` : '');
                    const schedType = c.scheduleType || '';
                    const schedDetail = c.scheduleDetail || '';
                    const nextFmt = c.nextExpectedFormatted || '—';
                    const nextIso = c.nextExpectedAt || '';
                    const cdInit = formatCountdown(nextIso);
                    const shortLbl = c.shortLabel || (DB_REPAIR_META[c.id] ? DB_REPAIR_META[c.id].label : '');

                    return `
                        <div class="${cardCls}" data-db-id="${escHtml(c.id)}">
                            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
                                <div style="min-width:0;flex:1;">
                                    <div style="font-size:13px;font-weight:800;color:#1e2923;line-height:1.35;">${shortLbl ? `<span class="fdhm-db-short-badge">${escHtml(shortLbl)}</span>` : ''}${escHtml(c.name)}</div>
                                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:3px;">
                                        <span style="font-family:monospace;font-size:10.5px;color:#64748b;">${escHtml(c.file)}</span>
                                        ${sizePill}
                                    </div>
                                </div>
                                <span style="flex-shrink:0;font-size:10.5px;font-weight:800;color:${cColor};border:1px solid ${cColor}44;background:${cColor}14;padding:2px 8px;border-radius:999px;">${cTag}</span>
                            </div>
                            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:11.5px;color:#334155;">
                                ${countBits.length ? `<span style="font-weight:700;color:#1e3a2f;">${escHtml(countBits.join(' ／ '))}</span>` : ''}
                                ${guardrailLine ? `<span style="font-size:11px;color:#475569;background:#f4f7f5;border:1px solid #dce5df;padding:1px 7px;border-radius:6px;">🛡 ${escHtml(guardrailLine)}</span>` : ''}
                            </div>
                            <div class="fdhm-last-upd-box">
                                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                                    <span style="font-weight:800;color:#431407;">🕒 上次更新：${escHtml(formattedTime)}</span>
                                    ${timeSrc}
                                </div>
                                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:11px;color:#9a3412;">
                                    <span style="font-weight:700;">${escHtml(ageStr || '—')}</span>
                                    ${threshStr ? `<span style="color:#7c2d12;font-weight:600;">${escHtml(threshStr)}</span>` : ''}
                                </div>
                            </div>
                            <div class="fdhm-sched-box">
                                <div class="fdhm-sched-row">
                                    ${schedType ? `<span class="fdhm-freq-tag">⏱ ${escHtml(schedType)}</span>` : ''}
                                    <span class="fdhm-countdown${cdInit.overdue ? ' is-overdue' : ''}" data-target-iso="${escHtml(nextIso)}">${escHtml(cdInit.text)}</span>
                                </div>
                                <div class="fdhm-sched-row" style="color:#1e3a8a;font-weight:700;">
                                    <span>📅 下次預計：${escHtml(nextFmt)}</span>
                                </div>
                                ${schedDetail ? `<div style="font-size:10.5px;color:#3b5278;line-height:1.4;">${escHtml(schedDetail)}</div>` : ''}
                            </div>
                            <div style="font-size:11.5px;color:#475569;line-height:1.45;">${escHtml(c.message)}</div>
                        </div>
                    `;
                }).join('');

                const utilityRatesSectionHtml = (() => {
                    if (!utilityRates) return '';
                    const uSt = utilityRates.status || 'ok';
                    const hasRev = !!utilityRates.hasReviewNeeded;
                    const uColor = uSt === 'critical' ? '#dc2626' : ((uSt === 'warn' || hasRev) ? '#d97706' : '#16a34a');
                    const uTag = uSt === 'critical' ? '紅燈' : (hasRev ? '⚠ 官方改版待核對' : (uSt === 'warn' ? '黃燈提醒' : '綠燈正常'));
                    const uCardCls = uSt === 'critical' ? 'fdhm-db-card is-critical' : ((uSt === 'warn' || hasRev) ? 'fdhm-db-card is-warn' : 'fdhm-db-card');
                    const av = utilityRates.activeVersions || {};
                    const uNextIso = utilityRates.nextExpectedAt || '';
                    const uCd = formatCountdown(uNextIso);
                    const uTimeSrc = utilityRates.timeSource ? `<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:#ffedd5;color:#9a3412;border:1px solid #fdba74;font-weight:700;">${escHtml(utilityRates.timeSource)}</span>` : '';
                    const revItems = Array.isArray(utilityRates.reviewNeededItems) ? utilityRates.reviewNeededItems : [];
                    const revAlertBox = hasRev ? `
                        <div style="background:#fffbeb;border:1.5px solid rgba(217,119,6,0.55);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:7px;">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                                <strong style="font-size:12px;color:#92400e;">⚠ 偵測到官方費率改版（review_needed）：請核對後追加新版費率</strong>
                                <button type="button" id="fdhmCopyUtilityReviewBtn" style="padding:5px 11px;border-radius:8px;border:1px solid rgba(217,119,6,0.55);background:#f59e0b;color:#fff;font-size:11px;font-weight:800;cursor:pointer;">📋 一鍵複製 Antigravity 費率核對更新指令</button>
                            </div>
                            ${revItems.map(it => `<div style="font-size:11px;color:#78350f;line-height:1.45;">• <strong>${escHtml(it.label)}</strong>：${escHtml(it.detail)}</div>`).join('')}
                        </div>` : '';
                    return `
                        <section id="fdhmUtilityRatesSection">
                            <div class="fdhm-sec-title">
                                <span>⚡💧🔥 民生公用事業費率庫（水／電／瓦斯 · SYS_18）</span>
                                <span style="font-size:11px;font-weight:600;color:#64748b;">每月 3 日 09:30 UTC+8 自動更新牌價與官網改版指紋偵測</span>
                            </div>
                            <div class="${uCardCls}" data-db-id="utility_rates">
                                <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                                    <div style="min-width:0;flex:1;">
                                        <div style="font-size:13.5px;font-weight:800;color:#1e2923;line-height:1.35;"><span class="fdhm-db-short-badge">水電瓦斯</span>${escHtml(utilityRates.name || '民生公用事業費率庫（水／電／瓦斯）')}</div>
                                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:3px;">
                                            <span style="font-family:monospace;font-size:10.5px;color:#64748b;">${escHtml(utilityRates.file || 'utility_rates_db.json')}</span>
                                            ${utilityRates.fileSizeText ? `<span style="font-family:monospace;font-size:10.5px;color:#64748b;background:#f6f4ef;padding:1px 6px;border-radius:6px;border:1px solid #e6e1d7;">${escHtml(utilityRates.fileSizeText)}</span>` : ''}
                                        </div>
                                    </div>
                                    <span style="flex-shrink:0;font-size:10.5px;font-weight:800;color:${uColor};border:1px solid ${uColor}44;background:${uColor}14;padding:2px 9px;border-radius:999px;">${escHtml(uTag)}</span>
                                </div>
                                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:6px;font-size:11px;">
                                    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:6px 9px;"><span style="color:#64748b;">⚡ 台電版本：</span><strong style="color:#1e293b;">${escHtml(av.electricity || '—')}</strong></div>
                                    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:6px 9px;"><span style="color:#64748b;">💧 台水 / 北水：</span><strong style="color:#1e293b;">${escHtml((av.waterTwc || '—').split(' ')[0])} / ${escHtml((av.waterTwd || '—').split(' ')[0])}</strong></div>
                                    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:6px 9px;"><span style="color:#64748b;">🔥 中油天然氣：</span><strong style="color:#1e293b;">${escHtml(av.gasNatural || '—')}</strong></div>
                                    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:6px 9px;"><span style="color:#64748b;">🛢 桶裝瓦斯 20kg：</span><strong style="color:#1e293b;">${escHtml(av.lpgDataMonth || '—')}（${fmtNum(utilityRates.lpgCountyCount || 0)}/${fmtNum(utilityRates.lpgCountyTotal || 22)} 縣市 · 均 $${fmtNum(utilityRates.lpgNationwideAvg)}）</strong></div>
                                </div>
                                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:8px;">
                                    <div class="fdhm-last-upd-box">
                                        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                                            <span style="font-weight:800;color:#431407;">🕒 上次更新：${escHtml(utilityRates.formattedUpdatedAt || utilityRates.updatedAt || '未知')}</span>
                                            ${uTimeSrc}
                                        </div>
                                        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:11px;color:#9a3412;">
                                            <span style="font-weight:700;">${escHtml(utilityRates.ageText || '—')}</span>
                                            <span style="color:#7c2d12;font-weight:600;">${escHtml(utilityRates.thresholdText || '斷更警報紅線：45 天')}</span>
                                        </div>
                                    </div>
                                    <div class="fdhm-sched-box">
                                        <div class="fdhm-sched-row">
                                            <span class="fdhm-freq-tag">⏱ ${escHtml(utilityRates.scheduleType || '每月 3 日 09:30 自動')}</span>
                                            <span class="fdhm-countdown${uCd.overdue ? ' is-overdue' : ''}" data-target-iso="${escHtml(uNextIso)}">${escHtml(uCd.text)}</span>
                                        </div>
                                        <div class="fdhm-sched-row" style="color:#1e3a8a;font-weight:700;">
                                            <span>📅 下次預計：${escHtml(utilityRates.nextExpectedFormatted || '—')}</span>
                                        </div>
                                    </div>
                                </div>
                                ${revAlertBox}
                                <div style="font-size:11.5px;color:#475569;line-height:1.45;">${escHtml(utilityRates.message || '')}</div>
                            </div>
                        </section>
                    `;
                })();

                const overlay = document.createElement('div');
                overlay.id = 'fdhmDashboardModal';
                overlay.setAttribute('role', 'dialog');
                overlay.setAttribute('aria-modal', 'true');
                overlay.setAttribute('aria-label', '站長資料健康診斷儀表板');
                overlay.innerHTML = `
                    <div class="fdhm-modal-card">
                        <div class="fdhm-modal-head">
                            <div class="fdhm-head-top">
                                <div style="min-width:0;flex:1;">
                                    <div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap;">
                                        <span style="width:11px;height:11px;border-radius:50%;background:${palette.dot};display:inline-block;box-shadow:0 0 0 4px ${palette.border};"></span>
                                        <strong style="font-size:16px;color:#1b2620;letter-spacing:0.02em;">站長資料健康診斷儀表板</strong>
                                        <span style="font-size:11px;font-weight:800;padding:2px 9px;border-radius:999px;background:${palette.bg};color:${palette.text};border:1px solid ${palette.border};">${escHtml(palette.label)}</span>
                                    </div>
                                    <div style="font-size:12.5px;color:#475569;margin-top:6px;line-height:1.45;">${escHtml(summary)}</div>
                                </div>
                                <button type="button" id="fdhmDashCloseX" aria-label="立即上鎖並關閉" title="立即上鎖並關閉" style="border:1px solid #dcd6ca;background:#fff;border-radius:9px;width:32px;height:32px;font-size:20px;line-height:1;cursor:pointer;color:#475569;flex-shrink:0;">&times;</button>
                            </div>
                            <div class="fdhm-head-meta">
                                <span class="fdhm-meta-chip">🕒 體檢時間：${escHtml(formattedCheckedAt)}</span>
                                <span class="fdhm-meta-chip">📦 ${escHtml(dbSummaryChip)}</span>
                                <span class="fdhm-meta-chip">🏦 ${escHtml(provSummaryText)}</span>
                                <span id="fdhmStorageBadge" class="${storageChipCls}">${escHtml(storageChipText)}</span>
                                <span id="fdhmPwaVerBadge" class="fdhm-meta-chip">${expectedSw ? `🔄 PWA 版本檢查中（目標 ${escHtml(expectedSw)}）` : '📦 PWA 版本：載入中'}</span>
                                <span id="fdhmSmokeBadge" class="${smokeChipCls}">${escHtml(smokeChipText)}</span>
                                ${redAlertsCount > 0 ? `<span class="fdhm-meta-chip is-crit">🚨 單檔紅燈：${fmtNum(redAlertsCount)} 檔</span>` : ''}
                                <span class="fdhm-meta-chip" style="background:#f4f7f5;color:#2f4c3d;border-color:#cfe0d6;">🔒 單次解鎖（關閉即上鎖）</span>
                            </div>
                        </div>
                        <div class="fdhm-tabs-bar" id="fdhmTabsBar" role="tablist">
                            <button type="button" class="fdhm-tab-btn${activeDashTab === 'overview' ? ' is-active' : ''}" data-fdhm-tab="overview">
                                🧭 總覽與異常
                                ${totalIssueCount > 0 ? `<span class="fdhm-tab-badge ${dbCritCount + redAlertsCount + failedProvCount > 0 ? 'is-crit' : 'is-warn'}">${fmtNum(totalIssueCount)}</span>` : `<span class="fdhm-tab-badge">正常</span>`}
                            </button>
                            <button type="button" class="fdhm-tab-btn${activeDashTab === 'etf' ? ' is-active' : ''}" data-fdhm-tab="etf">
                                📈 ETF 市場庫
                                <span class="fdhm-tab-badge${etfCrit > 0 ? ' is-crit' : (etfWarn > 0 ? ' is-warn' : '')}">${fmtNum(etfTotal || 7)}</span>
                            </button>
                            <button type="button" class="fdhm-tab-btn${activeDashTab === 'statutory' ? ' is-active' : ''}" data-fdhm-tab="statutory">
                                🏛️ 財稅・退休・民生
                                <span class="fdhm-tab-badge${statCrit > 0 ? ' is-crit' : (statWarn > 0 ? ' is-warn' : '')}">${fmtNum(allUtilAndStat.length)}</span>
                            </button>
                            <button type="button" class="fdhm-tab-btn${activeDashTab === 'providers' ? ' is-active' : ''}" data-fdhm-tab="providers">
                                🔍 投信爬蟲與秒搜
                                <span class="fdhm-tab-badge${failedProvCount > 0 ? ' is-crit' : ''}">${fmtNum(providersDetailRaw.length || 23)}</span>
                            </button>
                        </div>
                        <div class="fdhm-modal-body">
                            <div class="fdhm-tab-panel${activeDashTab === 'overview' ? ' is-active' : ''}" data-fdhm-panel="overview">
                                <section id="fdhmRedAlertsSection">
                                    ${buildRedAlertsSectionInnerHtml()}
                                </section>
                                <section>
                                    <div class="fdhm-sec-title">
                                        <span>📋 全站 ${fmtNum(dbTotalCount)} 大核心資料庫快速總覽（點擊任一列跳轉詳情）</span>
                                        <span style="font-size:11px;font-weight:600;color:#64748b;">台灣時間 (UTC+8)</span>
                                    </div>
                                    <div class="fdhm-overview-list">
                                        ${[
                                            ...checks.map(c => ({
                                                tab: 'etf', shortLabel: c.shortLabel || (DB_REPAIR_META[c.id] ? DB_REPAIR_META[c.id].label : 'ETF'),
                                                name: c.name, file: c.file, status: c.status || 'ok',
                                                updated: c.formattedUpdatedAt || c.updatedAt || '—', nextIso: c.nextExpectedAt || ''
                                            })),
                                            ...allUtilAndStat.map(s => ({
                                                tab: 'statutory', shortLabel: s.shortLabel,
                                                name: `${s.name} (${s.moduleTag})`, file: s.file, status: s.status || 'ok',
                                                updated: s.formattedUpdatedAt || '—', nextIso: s.nextExpectedAt || ''
                                            }))
                                        ].map(row => {
                                            const rColor = row.status === 'critical' ? '#dc2626' : (row.status === 'warn' ? '#d97706' : '#16a34a');
                                            const rTag = row.status === 'critical' ? '紅燈' : (row.status === 'warn' ? '黃燈' : '綠燈');
                                            const rCls = row.status === 'critical' ? 'fdhm-ov-row is-crit' : (row.status === 'warn' ? 'fdhm-ov-row is-warn' : 'fdhm-ov-row');
                                            const rCd = formatCountdown(row.nextIso);
                                            return `
                                                <div class="${rCls}" data-jump-tab="${escHtml(row.tab)}">
                                                    <div style="display:flex;align-items:center;gap:7px;min-width:0;flex:1;">
                                                        <span class="fdhm-db-short-badge">${escHtml(row.shortLabel)}</span>
                                                        <strong style="color:#1e2923;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(row.name)}</strong>
                                                    </div>
                                                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                                        <span style="font-size:11px;color:#64748b;">更新：${escHtml(row.updated)}</span>
                                                        ${row.nextIso ? `<span class="fdhm-countdown${rCd.overdue ? ' is-overdue' : ''}" data-target-iso="${escHtml(row.nextIso)}" style="font-size:10px;">${escHtml(rCd.text)}</span>` : ''}
                                                        <span style="font-size:10.5px;font-weight:800;color:${rColor};border:1px solid ${rColor}44;background:${rColor}14;padding:1px 8px;border-radius:999px;">${rTag}</span>
                                                    </div>
                                                </div>
                                            `;
                                        }).join('')}
                                    </div>
                                </section>
                            </div>

                            <div class="fdhm-tab-panel${activeDashTab === 'etf' ? ' is-active' : ''}" data-fdhm-panel="etf">
                                <section>
                                    <div class="fdhm-sec-title">
                                        <span>📊 7 大核心 ETF 資料庫體檢明細</span>
                                        <span style="font-size:11px;font-weight:600;color:#64748b;">時間皆為台灣時間 (UTC+8)｜倒數每秒即時更新</span>
                                    </div>
                                    <div class="fdhm-db-grid">
                                        ${dbCardsHtml || '<div style="grid-column:1/-1;padding:18px;text-align:center;color:#64748b;background:#fff;border:1px solid #e4dfd4;border-radius:12px;">正在載入資料庫體檢明細...</div>'}
                                    </div>
                                </section>
                            </div>

                            <div class="fdhm-tab-panel${activeDashTab === 'statutory' ? ' is-active' : ''}" data-fdhm-panel="statutory">
                                <section>
                                    <div class="fdhm-sec-title">
                                        <span>🏛️ 台灣法定財稅與退休制度資料庫（綜所稅・勞保・勞退）</span>
                                        <span style="font-size:11px;font-weight:600;color:#64748b;">每月 3 日／5 日 09:30 UTC+8 自動更新與指紋巡檢</span>
                                    </div>
                                    <div style="display:flex;flex-direction:column;gap:12px;">
                                        ${statutoryCards.map(renderStatutoryCardHtml).join('')}
                                    </div>
                                </section>
                                ${utilityRatesSectionHtml}
                            </div>

                            <div class="fdhm-tab-panel${activeDashTab === 'providers' ? ' is-active' : ''}" data-fdhm-panel="providers">
                                <section id="fdhmProvidersSection">
                                    ${buildProvidersSectionInnerHtml()}
                                </section>
                            </div>
                        </div>
                        <div class="fdhm-modal-foot">
                            <div style="display:flex;flex-wrap:wrap;gap:7px;align-items:center;">
                                <button type="button" id="fdhmCopyPromptBtn" style="padding:8px 13px;border-radius:9px;border:none;background:#3b5245;color:#fff;font-size:12px;font-weight:700;cursor:pointer;">📋 一鍵複製 Antigravity 維修指令</button>
                                <button type="button" id="fdhmRefreshBtn" style="padding:8px 12px;border-radius:9px;border:1px solid #d3ccc0;background:#fff;color:#334155;font-size:12px;font-weight:700;cursor:pointer;">${isFetching ? '⏳ 檢查中...' : '🔄 重新檢查'}</button>
                                <button type="button" id="fdhmForceReloadBtn" class="fdhm-quick-btn is-amber" title="清除瀏覽器所有快取並觸發 Service Worker 更新重載">🧹 強制清快取重載</button>
                                <a id="fdhmOpenActionsBtn" class="fdhm-quick-btn" href="${GH_ACTIONS_URL}" target="_blank" rel="noopener noreferrer" title="新分頁開啟 GitHub Actions 排程紀錄">⚙ 開啟 GitHub Actions</a>
                            </div>
                            <button type="button" id="fdhmLockCloseBtn" style="padding:8px 14px;border-radius:9px;border:1px solid rgba(185,28,28,0.34);background:#fef2f2;color:#991b1b;font-size:12.5px;font-weight:800;cursor:pointer;">🔒 立即上鎖並關閉</button>
                        </div>
                    </div>
                `;

                overlay.addEventListener('click', (e) => {
                    if (e.target === overlay) lockAndClose();
                });
                document.body.appendChild(overlay);

                document.getElementById('fdhmDashCloseX').addEventListener('click', lockAndClose);
                document.getElementById('fdhmLockCloseBtn').addEventListener('click', lockAndClose);
                document.getElementById('fdhmCopyPromptBtn').addEventListener('click', (e) => copyRepairPrompt(e.currentTarget));
                const utilRevBtn = document.getElementById('fdhmCopyUtilityReviewBtn');
                if (utilRevBtn && utilityRates && utilityRates.reviewPrompt) {
                    utilRevBtn.addEventListener('click', () => copyTextWithFeedback(utilityRates.reviewPrompt, utilRevBtn, '✅ 已複製費率核對更新指令'));
                }
                const switchDashTab = (tabId) => {
                    activeDashTab = tabId || 'overview';
                    overlay.querySelectorAll('.fdhm-tab-btn').forEach(b => b.classList.toggle('is-active', b.getAttribute('data-fdhm-tab') === activeDashTab));
                    overlay.querySelectorAll('.fdhm-tab-panel').forEach(p => p.classList.toggle('is-active', p.getAttribute('data-fdhm-panel') === activeDashTab));
                };
                overlay.querySelectorAll('.fdhm-tab-btn').forEach(btn => {
                    btn.addEventListener('click', () => switchDashTab(btn.getAttribute('data-fdhm-tab')));
                });
                overlay.querySelectorAll('.fdhm-ov-row[data-jump-tab]').forEach(row => {
                    row.addEventListener('click', () => switchDashTab(row.getAttribute('data-jump-tab')));
                });
                overlay.querySelectorAll('.fdhm-copy-stat-rev-btn').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const sid = btn.getAttribute('data-stat-id');
                        const found = statutoryCards.find(x => x.id === sid);
                        if (found && found.reviewPrompt) copyTextWithFeedback(found.reviewPrompt, btn, '✅ 已複製');
                    });
                });
                document.getElementById('fdhmRefreshBtn').addEventListener('click', () => fetchAndRender(true));
                document.getElementById('fdhmForceReloadBtn').addEventListener('click', (e) => forceClearCacheAndReload(e.currentTarget));
                bindRedAlertsSectionEvents();
                bindProvidersSectionEvents();
                startCountdownTimer();
                updatePwaVersionBadge();
            }

            async function fetchAndRender(force = false) {
                if (!sessionUnlocked) {
                    removeDashboardDom();
                    return null;
                }
                if (isFetching && !force) return lastReport;
                isFetching = true;
                try {
                    const ts = Date.now();
                    const fetchJsonOpt = (u) => fetch(`${u}?_t=${ts}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
                    const [healthResp, taxJson, liJson, lpJson] = await Promise.all([
                        fetch(`${HEALTH_URL}?_t=${ts}`, { cache: 'no-store' }),
                        fetchJsonOpt('./tax_rules_db.json'),
                        fetchJsonOpt('./labor_insurance_db.json'),
                        fetchJsonOpt('./labor_pension_db.json')
                    ]);
                    statutoryDbs = { tax: taxJson, laborInsurance: liJson, laborPension: lpJson };
                    if (!healthResp.ok) throw new Error(`HTTP ${healthResp.status}`);
                    const data = await healthResp.json();
                    if (!sessionUnlocked) return null;
                    lastReport = data;
                    // 每次載入最新報告時，亮紅燈集中區預設全選所有紅燈標的
                    selectedRedCodes = new Set(Array.isArray(data.redAlerts) ? data.redAlerts.map(a => a.code) : []);
                } catch (err) {
                    if (!sessionUnlocked) return null;
                    lastReport = {
                        checkedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
                        formattedCheckedAt: '讀取失敗',
                        overallStatus: 'warn',
                        summary: `無法讀取 ${HEALTH_URL}（${err && err.message ? err.message : '網路異常'}）`,
                        checks: [],
                        redAlerts: [],
                        providersDetail: [],
                        repairPrompt: `無法讀取 FlowSystem 的 data_health_status.json，請協助確認 GitHub Actions 與 check_data_health.py 執行狀況。`
                    };
                    selectedRedCodes = new Set();
                } finally {
                    isFetching = false;
                    if (sessionUnlocked) renderDashboardModal();
                }
                return lastReport;
            }

            function recordEasterEggTap() {
                const now = Date.now();
                tapTimestamps = tapTimestamps.filter(ts => (now - ts) <= TAP_WINDOW_MS);
                tapTimestamps.push(now);
                if (tapTimestamps.length >= TAP_COUNT_REQUIRED) {
                    tapTimestamps = [];
                    openAuthModal();
                }
            }

            function bindTriggers() {
                ['.cockpit-brand', '.footer-info', '.sys-badge', '.gmb-brand-pill'].forEach(sel => {
                    const el = document.querySelector(sel);
                    if (el && !el.dataset.fdhmBound) {
                        el.dataset.fdhmBound = '1';
                        el.addEventListener('click', recordEasterEggTap);
                    }
                });
                window.addEventListener('keydown', (e) => {
                    if (e.ctrlKey && e.shiftKey && e.altKey && (e.key === 'H' || e.key === 'h' || e.code === 'KeyH')) {
                        e.preventDefault();
                        openAuthModal();
                        return;
                    }
                    if (e.key === 'Escape') {
                        if (document.getElementById('fdhmDashboardModal')) {
                            e.preventDefault();
                            lockAndClose();
                        } else if (document.getElementById('fdhmAuthModal')) {
                            e.preventDefault();
                            closeAuthModal();
                        }
                    }
                });
            }

            window.FlowDevHealthMonitor = {
                isUnlocked: () => sessionUnlocked,
                openAuthModal,
                lockAndClose
            };

            const boot = () => {
                // 啟動時清除舊版殘留之永久記憶鍵，確保預設 100% 隱藏且絕不自動發送體檢請求
                purgeLegacyPersistence();
                bindTriggers();
            };
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', boot);
            } else {
                boot();
            }
        })();