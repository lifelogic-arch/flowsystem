/**
 * sys18-core.js — FlowSystem SYS_18《99年家庭水電瓦斯追蹤、損益與長期規劃系統 (2025–2124)》
 * 功能模組：
 *   1. 三軌計費與週期對齊引擎（台電夏月/非夏月累進、台水/北水口徑與代徵＋漏水 >40% 異常偵測、管線天然氣／桶裝瓦斯雙模式）
 *   2. 實付現金流制 vs 月均攤提制（雙月帳單 ÷2 自動對齊）
 *   3. 頁籤 1：總覽與圖表儀表板（4 張 KPI＋3 組 Chart.js 圖表）
 *   4. 頁籤 2：年度損益表（2025–2124 單年／99年總表＋節能 CapEx 回本追蹤＋一鍵拋轉 SYS_04 防重複）
 *   5. 頁籤 3：99 年壓力測試與長期規劃（實測物理用量基準 × 3 條獨立年漲幅滑桿 × 10/20/30/50/99 年推估）
 *   6. 頁籤 4：4 層彈性帳單匯入中心（手動試算、APP/CSV 貼上、拍照截圖 BYOK Gemini Vision / 離線 AI JSON、個人 GAS Gmail→Drive 橋接）
 * 安全紅線：
 *   - 業務資料存於 AppStorage 鍵名 `sys18_utility_99yr_v1`（自動納入加密備份與 Drive E2EE）
 *   - BYOK Gemini API Key 僅存於本機 localStorage `sys18_local_gemini_api_key_v1`，嚴禁寫入備份、匯出或 console log
 */
(function (global) {
    'use strict';

    const STORAGE_KEY = 'sys18_utility_99yr_v1';
    const SYS04_STORAGE_KEY = 'cashflow_system_v4_2_catstats';
    const LOCAL_GEMINI_KEY = 'sys18_local_gemini_api_key_v1';
    const RATES_DB_URL = './utility_rates_db.json';
    const START_YEAR = 2025;
    const END_YEAR = 2124;
    const SPAN_YEARS = 99; // 2025..2124 (100 calendar years / 99-year planning horizon)
    const LEAK_SURGE_RATIO = 0.40; // >40% YoY/baseline usage jump triggers leak alert

    const DEFAULT_RATES_FALLBACK = {
        meta: {
            schemaVersion: '1.0',
            updatedAt: '2026-12-31T11:45:00+08:00',
            scheduleDesc: '每月 3 日 09:30 UTC+8'
        },
        electricity: [
            {
                versionId: 'TPC-2025-10',
                label: '台電表燈非營業用（2025/10/01 生效）',
                effectiveFrom: '2025-10-01',
                effectiveTo: null,
                summerMonths: [6, 7, 8, 9],
                minChargeMonthly: 35.6,
                minDegMonthly: 20,
                tiersMonthly: [
                    { from: 0, to: 120, summer: 1.78, nonSummer: 1.78 },
                    { from: 120, to: 330, summer: 2.55, nonSummer: 2.26 },
                    { from: 330, to: 500, summer: 3.80, nonSummer: 3.13 },
                    { from: 500, to: 700, summer: 5.14, nonSummer: 4.24 },
                    { from: 700, to: 1000, summer: 6.44, nonSummer: 5.27 },
                    { from: 1000, to: null, summer: 8.86, nonSummer: 7.03 }
                ]
            }
        ],
        water: {
            twc: [
                {
                    versionId: 'TWC-1994-07',
                    label: '台灣自來水公司（台水）',
                    effectiveFrom: '1994-07-01',
                    effectiveTo: null,
                    basicFeeMonthlyByMm: { '13': 17.85, '20': 35.7, '25': 66.15, '40': 196.35, '50': 357.0 },
                    tiersMonthly: [
                        { from: 0, to: 10, rate: 7.35 },
                        { from: 10, to: 30, rate: 9.45 },
                        { from: 30, to: 50, rate: 11.55 },
                        { from: 50, to: null, rate: 12.075 }
                    ],
                    surcharges: { garbageFeePerDeg: 3.7, sewerageFeePerDeg: 5.0, waterConservationPct: 0.05 }
                }
            ],
            twd: [
                {
                    versionId: 'TWD-2016-03',
                    label: '臺北自來水事業處（北水處）',
                    effectiveFrom: '2016-03-01',
                    effectiveTo: null,
                    basicFeeMonthlyByMm: { '13': 17.0, '20': 68.0, '25': 126.0, '40': 374.0, '50': 680.0 },
                    tiersMonthly: [
                        { from: 0, to: 20, rate: 5.0 },
                        { from: 20, to: 60, rate: 6.7 },
                        { from: 60, to: 200, rate: 8.5 },
                        { from: 200, to: 1000, rate: 14.0 },
                        { from: 1000, to: null, rate: 20.0 }
                    ],
                    surcharges: { garbageFeePerDeg: 0.0, sewerageFeePerDeg: 5.0, waterConservationPct: 0.05 }
                }
            ]
        },
        gas: {
            natural: {
                versionId: 'CPC-NG-2026-12',
                effectiveFrom: '2026-12-01',
                referencePerDeg: 9.15,
                ng1PerDeg: 8.40,
                ng2PerDeg: 9.15,
                cpcDirectHomePerDeg: 16.32,
                basicFeeMonthly: { microcomputer: 100, mechanical: 60 }
            },
            lpg: {
                dataMonth: '2026-12',
                standardKg: 20,
                kgConversion: { '10': 0.5, '16': 0.8, '20': 1.0 },
                nationwideAvg: 780,
                counties: { '臺北市': 851, '新北市': 797, '臺中市': 765, '臺南市': 808, '高雄市': 788 }
            }
        },
        changeAlerts: {}
    };

    const AI_BILL_PROMPT = `請辨識這張台灣公用事業帳單（台電電費、台水／北水水費、管線天然氣或桶裝瓦斯收據），並只輸出標準 JSON 陣列（不要附加多餘文字）：

欄位規則：
- type: "electricity"（電費）| "water"（水費）| "gas"（瓦斯費）
- gasSubType: 若 type 為 "gas"，填 "natural"（天然氣）或 "lpg"（桶裝瓦斯）；其餘填 ""
- periodStart: 計費起日 "YYYY-MM-DD"（若為民國年請自行 +1911 換算）
- periodEnd: 計費迄日 "YYYY-MM-DD"
- payDate: 繳費日或扣款日 "YYYY-MM-DD"（若無則填 periodEnd）
- billingMonths: 計費月數（雙月帳單填 2，單月或桶裝填 1）
- units: 本期度數（桶裝瓦斯填桶數，預設 1）
- lpgKg: 桶裝瓦斯每桶公斤數（如 16 或 20；非桶裝填 0）
- amount: 實付總金額（新台幣整數）
- basicFee: 基本費（若帳單未單獨列出填 0）
- note: 簡短備註（例如電號末四碼、夏月／非夏月或瓦斯行名稱）

輸出範例：
\`\`\`json
[
  {
    "type": "electricity",
    "gasSubType": "",
    "periodStart": "2026-07-01",
    "periodEnd": "2026-08-31",
    "payDate": "2026-09-12",
    "billingMonths": 2,
    "units": 720,
    "lpgKg": 0,
    "amount": 2180,
    "basicFee": 0,
    "note": "夏月雙月電費"
  }
]
\`\`\``;

    const GAS_BRIDGE_TEMPLATE = `/**
 * FlowSystem SYS_18 — 個人 Gmail 電子帳單 → Google Drive 橋接腳本 (Code.gs)
 * 隱私原則：完全運行於您自己的 Google 帳號下，僅篩選台電／台水／北水／天然氣電子帳單信件，
 *           解析金額與度數摘要後寫入您自己 Google Drive 的 FlowSystem_Backup/utility_inbox_pending.json。
 */
const FOLDER_NAME = 'FlowSystem_Backup';
const OUTPUT_FILE = 'utility_inbox_pending.json';
const LOOKBACK_DAYS = 90;

function syncUtilityBillsToDrive() {
  const query = '(from:taipower.com.tw OR from:water.gov.tw OR from:water.gov.taipei OR subject:(電費電子帳單 OR 水費電子帳單 OR 天然氣電子帳單 OR 瓦斯電子帳單)) newer_than:' + LOOKBACK_DAYS + 'd';
  const threads = GmailApp.search(query, 0, 40);
  const parsed = [];
  const seen = {};

  threads.forEach(function (th) {
    th.getMessages().forEach(function (msg) {
      const msgId = msg.getId();
      if (seen[msgId]) return;
      seen[msgId] = true;

      const subj = msg.getSubject() || '';
      const body = (msg.getPlainBody() || '').replace(/\\r/g, '');
      const full = subj + '\\n' + body;
      const dt = Utilities.formatDate(msg.getDate(), 'Asia/Taipei', 'yyyy-MM-dd');

      let type = '';
      if (/台電|電費|用電/.test(full)) type = 'electricity';
      else if (/自來水|水費|用水/.test(full)) type = 'water';
      else if (/天然氣|瓦斯|用氣/.test(full)) type = 'gas';
      if (!type) return;

      const mAmt = full.match(/(?:應繳總金額|應繳金額|本期金額|總金額|實付金額|繳費金額)[^0-9]{0,12}([0-9,]+)\\s*元?/);
      const mUnits = full.match(/(?:本期用電度數|用電度數|本期用水度數|用水度數|用氣度數|度數)[^0-9]{0,12}([0-9,]+(?:\\.[0-9]+)?)/);
      const amount = mAmt ? Math.round(Number(mAmt[1].replace(/,/g, ''))) : 0;
      const units = mUnits ? Number(mUnits[1].replace(/,/g, '')) : 0;
      if (!(amount > 0)) return;

      parsed.push({
        gmailMsgId: msgId,
        type: type,
        gasSubType: type === 'gas' ? 'natural' : '',
        periodStart: dt,
        periodEnd: dt,
        payDate: dt,
        billingMonths: type === 'gas' ? 1 : 2,
        units: units,
        lpgKg: 0,
        amount: amount,
        basicFee: 0,
        note: 'Gmail自動擷取：' + subj.slice(0, 40)
      });
    });
  });

  const payload = {
    generatedAt: Utilities.formatDate(new Date(), 'Asia/Taipei', "yyyy-MM-dd'T'HH:mm:ss'+08:00'"),
    source: 'personal_gas_gmail_bridge',
    count: parsed.length,
    records: parsed
  };

  const folders = DriveApp.getFoldersByName(FOLDER_NAME);
  const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(FOLDER_NAME);
  const files = folder.getFilesByName(OUTPUT_FILE);
  const jsonStr = JSON.stringify(payload, null, 2);
  if (files.hasNext()) {
    files.next().setContent(jsonStr);
  } else {
    folder.createFile(OUTPUT_FILE, jsonStr, MimeType.PLAIN_TEXT);
  }
  Logger.log('已寫入 ' + parsed.length + ' 筆待核對帳單至 ' + FOLDER_NAME + '/' + OUTPUT_FILE);
}`;

    function createDefaultState() {
        const curY = Math.min(END_YEAR, Math.max(START_YEAR, new Date().getFullYear()));
        return {
            version: '1.0',
            startYear: START_YEAR,
            endYear: END_YEAR,
            accountingMode: 'accrual', // 'cash' | 'accrual'
            activeTab: 'dashboard',    // 'dashboard' | 'pnl' | 'stress' | 'import'
            selectedYear: curY,
            pnlScope: 'year',          // 'year' | '99yr'
            pnlPage: 1,
            baselineYear: START_YEAR,
            annualBudget: 36000,
            userRates: {
                county: '臺北市',
                waterProvider: 'twc',
                waterMeterMm: '20',
                includeGarbageFee: true,
                includeSewerageFee: true,
                gasMode: 'natural',
                ngRatePerDeg: null,
                ngMeterType: 'microcomputer',
                ngBasicFeeMonthly: null,
                lpgStandardKg: 20,
                lpgCustomPrice: null
            },
            stress: {
                elecRatePct: 2.5,
                waterRatePct: 1.5,
                gasRatePct: 2.0,
                overrideElecDegMonthly: null,
                overrideWaterDegMonthly: null,
                overrideGasUnitsMonthly: null
            },
            records: [],
            capexItems: []
        };
    }

    let state = createDefaultState();
    let ratesDb = JSON.parse(JSON.stringify(DEFAULT_RATES_FALLBACK));
    let ratesLoadedFromServer = false;
    let pendingPreviewRows = [];
    let editingRecordId = null;
    let editingCapexId = null;
    let filterState = { type: 'all', year: 'all', query: '' };
    let visionImageBase64 = null;
    let visionImageMime = 'image/jpeg';
    let charts = { monthly: null, yearly: null, longTerm: null, stress: null };

    // ==================== 基礎工具函式 ====================

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function num(v, fb = 0) {
        const n = Number(v);
        return Number.isFinite(n) ? n : fb;
    }

    function fmtMoney(v) {
        const n = Math.round(num(v, 0));
        return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('zh-TW');
    }

    function fmtSignedMoney(v) {
        const n = Math.round(num(v, 0));
        return (n > 0 ? '+$' : (n < 0 ? '-$' : '$')) + Math.abs(n).toLocaleString('zh-TW');
    }

    function fmtUnitPrice(v) {
        const n = num(v, NaN);
        if (!Number.isFinite(n) || n <= 0) return '--';
        return '$' + n.toFixed(2);
    }

    function genId(prefix) {
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    }

    function todayIso() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function parseIsoDate(s) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
        if (!m) return null;
        return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
    }

    function showToast(msg, tone = 'info') {
        const el = document.getElementById('sys18Toast');
        if (!el) return;
        const accents = {
            ok: '#15803d',
            success: '#15803d',
            warn: '#d97706',
            warning: '#d97706',
            err: '#dc2626',
            error: '#dc2626',
            info: '#2f6f55'
        };
        const accent = accents[tone] || accents.info;
        el.className = 'fs-toast-card';
        el.setAttribute('data-toast-type', tone);
        el.style.cssText = `position:fixed;bottom:22px;right:22px;z-index:9999;padding:10px 16px;border-radius:10px;font-size:12.5px;font-weight:700;background:#fffdf9;color:#1f2937;border:1px solid #d6cfc2;border-left:4px solid ${accent};box-shadow:0 10px 28px rgba(15,23,42,0.16);transition:opacity 0.2s;`;
        el.textContent = msg;
        el.classList.remove('hidden');
        clearTimeout(showToast._tid);
        showToast._tid = setTimeout(() => { el.classList.add('hidden'); }, 3400);
    }

    // ==================== 儲存層（AppStorage 優先，BYOK Key 嚴格隔離 localStorage） ====================

    async function loadState() {
        try {
            let raw = null;
            if (global.AppStorage && typeof global.AppStorage.getItem === 'function') {
                raw = await global.AppStorage.getItem(STORAGE_KEY);
            } else {
                raw = localStorage.getItem(STORAGE_KEY);
            }
            if (raw) {
                const parsed = (typeof raw === 'string') ? JSON.parse(raw) : raw;
                if (parsed && typeof parsed === 'object') {
                    const def = createDefaultState();
                    state = Object.assign({}, def, parsed, {
                        userRates: Object.assign({}, def.userRates, parsed.userRates || {}),
                        stress: Object.assign({}, def.stress, parsed.stress || {}),
                        records: Array.isArray(parsed.records) ? parsed.records : [],
                        capexItems: Array.isArray(parsed.capexItems) ? parsed.capexItems : []
                    });
                }
            }
        } catch (err) {
            console.warn('[SYS_18] 讀取資料失敗，使用預設狀態:', err);
        }
    }

    if (!global.__SYS18_UNLOAD_FLUSH_BOUND__) {
        global.__SYS18_UNLOAD_FLUSH_BOUND__ = true;
        const _flushSys18 = () => { try { saveState(); } catch (_) {} };
        global.addEventListener('pagehide', _flushSys18);
        global.addEventListener('beforeunload', _flushSys18);
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') _flushSys18(); });
    }

    async function saveState() {
        // 確保絕對不會將 BYOK Gemini API Key 寫入業務資料
        const cleanCopy = JSON.parse(JSON.stringify(state));
        delete cleanCopy.geminiApiKey;
        const serialized = JSON.stringify(cleanCopy);
        try {
            if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
                await global.AppStorage.setItem(STORAGE_KEY, serialized);
            } else {
                localStorage.setItem(STORAGE_KEY, serialized);
            }
        } catch (err) {
            try { localStorage.setItem(STORAGE_KEY, serialized); } catch (_) {}
        }
    }

    function getLocalGeminiKey() {
        try { return (localStorage.getItem(LOCAL_GEMINI_KEY) || '').trim(); } catch (_) { return ''; }
    }

    function setLocalGeminiKey(val) {
        try {
            const clean = String(val || '').trim();
            if (clean) localStorage.setItem(LOCAL_GEMINI_KEY, clean);
            else localStorage.removeItem(LOCAL_GEMINI_KEY);
        } catch (_) {}
    }

    // ==================== 費率資料庫讀取與歷史版本挑選 ====================

    async function fetchRatesDb(force = false) {
        const url = force ? `${RATES_DB_URL}?t=${Date.now()}` : RATES_DB_URL;
        try {
            const res = await fetch(url, { cache: force ? 'no-store' : 'no-cache' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const json = await res.json();
            if (!json || !Array.isArray(json.electricity) || !json.water || !json.gas) {
                throw new Error('utility_rates_db.json 結構不完整');
            }
            const prevUpdated = (ratesDb && ratesDb.meta && ratesDb.meta.updatedAt) || '';
            ratesDb = json;
            ratesLoadedFromServer = true;
            if (force) {
                const newUpdated = (json.meta && json.meta.updatedAt) || '';
                const hasAlert = Object.values(json.changeAlerts || {}).some(a => a && a.status === 'review_needed');
                if (hasAlert) {
                    showToast('⚠️ 官方費率頁偵測到改版待核對，請留意費率版本更新通知！', 'warn');
                } else if (prevUpdated && newUpdated && prevUpdated !== newUpdated) {
                    showToast(`✅ 已同步最新費率資料庫（${newUpdated.slice(0, 16).replace('T', ' ')}）`, 'ok');
                } else {
                    showToast(`✅ 目前已是最新費率版本（${newUpdated.slice(0, 16).replace('T', ' ')}）`, 'ok');
                }
            }
            return true;
        } catch (err) {
            if (force) showToast('⚠️ 無法連線抓取最新 utility_rates_db.json，持續使用本機備援費率', 'warn');
            return false;
        }
    }

    function pickRateVersion(versionList, refDateIso) {
        if (!Array.isArray(versionList) || versionList.length === 0) return null;
        const sorted = versionList.slice().sort((a, b) => String(a.effectiveFrom || '').localeCompare(String(b.effectiveFrom || '')));
        if (!refDateIso) return sorted[sorted.length - 1];
        let matched = sorted[0];
        for (const v of sorted) {
            if (String(v.effectiveFrom || '') <= refDateIso) {
                matched = v;
            }
        }
        return matched;
    }

    function getLatestElectricityRate() {
        const list = (ratesDb && ratesDb.electricity) || DEFAULT_RATES_FALLBACK.electricity;
        return pickRateVersion(list, '9999-12-31');
    }

    function getLatestWaterRate(providerKey) {
        const pk = providerKey === 'twd' ? 'twd' : 'twc';
        const list = (ratesDb && ratesDb.water && ratesDb.water[pk]) || DEFAULT_RATES_FALLBACK.water[pk];
        return pickRateVersion(list, '9999-12-31');
    }

    function getEffectiveNaturalGasRate() {
        const ng = (ratesDb && ratesDb.gas && ratesDb.gas.natural) || DEFAULT_RATES_FALLBACK.gas.natural;
        const ur = state.userRates || {};
        const perDeg = (ur.ngRatePerDeg !== null && ur.ngRatePerDeg !== '' && Number(ur.ngRatePerDeg) > 0)
            ? Number(ur.ngRatePerDeg)
            : num(ng.referencePerDeg, 9.15);
        const defaultBasic = ur.ngMeterType === 'mechanical'
            ? num(ng.basicFeeMonthly && ng.basicFeeMonthly.mechanical, 60)
            : num(ng.basicFeeMonthly && ng.basicFeeMonthly.microcomputer, 100);
        const basicMonthly = (ur.ngBasicFeeMonthly !== null && ur.ngBasicFeeMonthly !== '' && Number(ur.ngBasicFeeMonthly) >= 0)
            ? Number(ur.ngBasicFeeMonthly)
            : defaultBasic;
        return { perDeg, basicMonthly, isCustom: ur.ngRatePerDeg !== null && ur.ngRatePerDeg !== '' };
    }

    function getEffectiveLpgTankPrice(kg) {
        const lpg = (ratesDb && ratesDb.gas && ratesDb.gas.lpg) || DEFAULT_RATES_FALLBACK.gas.lpg;
        const ur = state.userRates || {};
        const targetKg = num(kg, num(ur.lpgStandardKg, 20)) || 20;
        if (ur.lpgCustomPrice !== null && ur.lpgCustomPrice !== '' && Number(ur.lpgCustomPrice) > 0) {
            const baseKg = num(ur.lpgStandardKg, 20) || 20;
            return {
                price: Math.round(Number(ur.lpgCustomPrice) * (targetKg / baseKg)),
                official20kg: (lpg.counties && lpg.counties[ur.county]) || num(lpg.nationwideAvg, 780),
                isCustom: true
            };
        }
        const official20kg = (lpg.counties && lpg.counties[ur.county]) || num(lpg.nationwideAvg, 780);
        const ratio = (lpg.kgConversion && lpg.kgConversion[String(targetKg)]) || (targetKg / 20);
        return {
            price: Math.round(official20kg * ratio),
            official20kg,
            isCustom: false
        };
    }

    // ==================== 三軌計費試算引擎 ====================

    function getCoveredMonths(rec) {
        const months = Math.max(1, Math.min(2, Math.round(num(rec.billingMonths, rec.type === 'gas' ? 1 : 2))));
        const endObj = parseIsoDate(rec.periodEnd) || parseIsoDate(rec.payDate) || parseIsoDate(todayIso());
        if (!endObj) return [{ y: state.selectedYear, m: 1 }];
        if (months === 1) return [{ y: endObj.y, m: endObj.m }];
        // 雙月帳單：依結束月份回推前一個月
        let prevY = endObj.y;
        let prevM = endObj.m - 1;
        if (prevM < 1) { prevM = 12; prevY -= 1; }
        return [{ y: prevY, m: prevM }, { y: endObj.y, m: endObj.m }];
    }

    function calcElectricityEstimate(units, periodStart, periodEnd, billingMonths = 2) {
        const deg = Math.max(0, num(units, 0));
        const bm = Math.max(1, Math.min(2, Math.round(num(billingMonths, 2))));
        const refDate = periodEnd || periodStart || todayIso();
        const ver = pickRateVersion((ratesDb && ratesDb.electricity) || DEFAULT_RATES_FALLBACK.electricity, refDate);
        if (!ver) return { total: 0, versionId: '—', summerRatio: 0, avgUnit: 0 };

        const covered = getCoveredMonths({ type: 'electricity', periodEnd: refDate, billingMonths: bm });
        const summerSet = new Set(ver.summerMonths || [6, 7, 8, 9]);
        const summerCnt = covered.filter(cm => summerSet.has(cm.m)).length;
        const summerRatio = summerCnt / covered.length;

        const tiers = ver.tiersMonthly || [];
        let energyCost = 0;
        for (const t of tiers) {
            const lo = num(t.from, 0) * bm;
            const hi = (t.to === null || t.to === undefined) ? Infinity : num(t.to, 0) * bm;
            if (deg <= lo) break;
            const slice = Math.min(deg, hi) - lo;
            if (slice > 0) {
                const blendedRate = num(t.summer, 0) * summerRatio + num(t.nonSummer, 0) * (1 - summerRatio);
                energyCost += slice * blendedRate;
            }
        }
        const minCharge = num(ver.minChargeMonthly, 35.6) * bm;
        const total = Math.round(Math.max(minCharge, energyCost));
        return {
            total,
            versionId: ver.versionId,
            summerRatio,
            avgUnit: deg > 0 ? total / deg : 0,
            isSummer: summerRatio >= 0.5
        };
    }

    function calcWaterEstimate(units, periodEnd, billingMonths = 2, opts = null) {
        const deg = Math.max(0, num(units, 0));
        const bm = Math.max(1, Math.min(2, Math.round(num(billingMonths, 2))));
        const ur = Object.assign({}, state.userRates || {}, opts || {});
        const pk = ur.waterProvider === 'twd' ? 'twd' : 'twc';
        const ver = pickRateVersion((ratesDb && ratesDb.water && ratesDb.water[pk]) || DEFAULT_RATES_FALLBACK.water[pk], periodEnd || todayIso());
        if (!ver) return { total: 0, basicFee: 0, usageFee: 0, surchargeFee: 0, versionId: '—', avgUnit: 0 };

        const mmKey = String(ur.waterMeterMm || '20');
        const basicMonthly = num(ver.basicFeeMonthlyByMm && ver.basicFeeMonthlyByMm[mmKey], pk === 'twd' ? 68 : 35.7);
        const basicFee = basicMonthly * bm;

        let usageFee = 0;
        for (const t of (ver.tiersMonthly || [])) {
            const lo = num(t.from, 0) * bm;
            const hi = (t.to === null || t.to === undefined) ? Infinity : num(t.to, 0) * bm;
            if (deg <= lo) break;
            const slice = Math.min(deg, hi) - lo;
            if (slice > 0) usageFee += slice * num(t.rate, 0);
        }

        const sc = ver.surcharges || {};
        const consFee = usageFee * num(sc.waterConservationPct, 0.05);
        const garbageFee = ur.includeGarbageFee ? (deg * num(sc.garbageFeePerDeg, 0)) : 0;
        const sewerageFee = ur.includeSewerageFee ? (deg * num(sc.sewerageFeePerDeg, 0)) : 0;
        const surchargeFee = consFee + garbageFee + sewerageFee;
        const total = Math.round(basicFee + usageFee + surchargeFee);
        return {
            total,
            basicFee: Math.round(basicFee),
            usageFee: Math.round(usageFee),
            surchargeFee: Math.round(surchargeFee),
            versionId: ver.versionId,
            avgUnit: deg > 0 ? total / deg : 0
        };
    }

    function calcGasEstimate(units, gasSubType, billingMonths = 1, lpgKg = 20) {
        const sub = gasSubType === 'lpg' ? 'lpg' : 'natural';
        const u = Math.max(0, num(units, 0));
        if (sub === 'lpg') {
            const info = getEffectiveLpgTankPrice(lpgKg);
            const tanks = u > 0 ? u : 1;
            const total = Math.round(info.price * tanks);
            return { total, basicFee: 0, versionId: `LPG-${(ratesDb.gas && ratesDb.gas.lpg && ratesDb.gas.lpg.dataMonth) || 'latest'}`, avgUnit: info.price };
        }
        const bm = Math.max(1, Math.min(2, Math.round(num(billingMonths, 1))));
        const ng = getEffectiveNaturalGasRate();
        const basicFee = Math.round(ng.basicMonthly * bm);
        const total = Math.round(basicFee + u * ng.perDeg);
        return {
            total,
            basicFee,
            versionId: (ratesDb.gas && ratesDb.gas.natural && ratesDb.gas.natural.versionId) || 'CPC-NG',
            avgUnit: u > 0 ? total / u : ng.perDeg
        };
    }

    // ==================== 漏水異常偵測與桶裝瓦斯撐幾天引擎 ====================

    function analyzeRecordsIntelligence(records) {
        const list = Array.isArray(records) ? records : [];
        const leakMap = {}; // id -> { isLeak: bool, surgePct: number, refMonthlyDeg: number }
        const lpgStatsMap = {}; // id -> { daysLasted, dailyCost, equivMonthlyCost }

        // 1. 水費漏水偵測（對比去年同期月均度數，若無去年同期則對比歷史中位數；暴增 > 40% 即亮紅燈）
        const waterRecs = list.filter(r => r && r.type === 'water' && num(r.units, 0) > 0);
        const waterMonthlyDegs = waterRecs.map(r => num(r.units, 0) / Math.max(1, num(r.billingMonths, 2))).sort((a, b) => a - b);
        const medianWaterDeg = waterMonthlyDegs.length >= 3 ? waterMonthlyDegs[Math.floor(waterMonthlyDegs.length / 2)] : null;

        waterRecs.forEach(r => {
            const bm = Math.max(1, num(r.billingMonths, 2));
            const curMonthly = num(r.units, 0) / bm;
            const dObj = parseIsoDate(r.periodEnd || r.payDate);
            let refMonthly = null;
            let refLabel = '';
            if (dObj) {
                const priorSame = waterRecs.find(other => {
                    if (other.id === r.id) return false;
                    const oObj = parseIsoDate(other.periodEnd || other.payDate);
                    return oObj && oObj.y === (dObj.y - 1) && Math.abs(oObj.m - dObj.m) <= 1;
                });
                if (priorSame) {
                    refMonthly = num(priorSame.units, 0) / Math.max(1, num(priorSame.billingMonths, 2));
                    refLabel = '去年同期';
                }
            }
            if (refMonthly === null && medianWaterDeg !== null && waterRecs.length >= 3) {
                refMonthly = medianWaterDeg;
                refLabel = '歷史中位數';
            }
            if (refMonthly !== null && refMonthly > 0) {
                const surge = (curMonthly - refMonthly) / refMonthly;
                if (surge > LEAK_SURGE_RATIO) {
                    leakMap[r.id] = {
                        isLeak: true,
                        surgePct: Math.round(surge * 100),
                        refMonthlyDeg: Number(refMonthly.toFixed(1)),
                        curMonthlyDeg: Number(curMonthly.toFixed(1)),
                        refLabel
                    };
                }
            }
        });

        // 2. 桶裝瓦斯週期分析（兩次叫桶日期間隔 → 每桶撐幾天、日均成本、等值月費）
        const lpgRecs = list
            .filter(r => r && r.type === 'gas' && r.gasSubType === 'lpg')
            .slice()
            .sort((a, b) => String(a.payDate || a.periodEnd || '').localeCompare(String(b.payDate || b.periodEnd || '')));

        const intervals = [];
        for (let i = 0; i < lpgRecs.length; i++) {
            const cur = lpgRecs[i];
            const prev = i > 0 ? lpgRecs[i - 1] : null;
            let daysLasted = null;
            if (prev) {
                const t1 = Date.parse(prev.payDate || prev.periodEnd || '');
                const t2 = Date.parse(cur.payDate || cur.periodEnd || '');
                if (Number.isFinite(t1) && Number.isFinite(t2) && t2 > t1) {
                    daysLasted = Math.max(1, Math.round((t2 - t1) / 86400000));
                    intervals.push({ days: daysLasted, amount: num(cur.amount, 0), tanks: Math.max(1, num(cur.units, 1)) });
                }
            }
            if (daysLasted !== null) {
                const dailyCost = num(cur.amount, 0) / daysLasted;
                lpgStatsMap[cur.id] = {
                    daysLasted,
                    daysPerTank: Number((daysLasted / Math.max(1, num(cur.units, 1))).toFixed(1)),
                    dailyCost: Number(dailyCost.toFixed(1)),
                    equivMonthlyCost: Math.round(dailyCost * 30.4375)
                };
            }
        }
        const avgLpgDaysPerTank = intervals.length > 0
            ? Number((intervals.reduce((a, x) => a + (x.days / x.tanks), 0) / intervals.length).toFixed(1))
            : null;
        const avgLpgDailyCost = intervals.length > 0
            ? Number((intervals.reduce((a, x) => a + (x.amount / x.days), 0) / intervals.length).toFixed(1))
            : null;
        const avgLpgEquivMonthly = avgLpgDailyCost !== null ? Math.round(avgLpgDailyCost * 30.4375) : null;

        return { leakMap, lpgStatsMap, avgLpgDaysPerTank, avgLpgDailyCost, avgLpgEquivMonthly };
    }

    // ==================== 週期對齊與年度／月份彙總引擎 ====================

    function buildMonthlyLedger(records, mode) {
        // Returns map[year][1..12] = { elecAmt, elecUnits, waterAmt, waterUnits, waterLeakCount, gasAmt, gasUnits, gasLpgTanks, total, recordIds }
        const ledger = {};
        const intel = analyzeRecordsIntelligence(records);

        const ensureCell = (y, m) => {
            if (!ledger[y]) ledger[y] = {};
            if (!ledger[y][m]) {
                ledger[y][m] = {
                    elecAmt: 0, elecUnits: 0,
                    waterAmt: 0, waterUnits: 0, waterLeakCount: 0,
                    gasAmt: 0, gasUnits: 0, gasLpgTanks: 0, gasNaturalUnits: 0,
                    total: 0, records: []
                };
            }
            return ledger[y][m];
        };

        (records || []).forEach(r => {
            if (!r) return;
            const amt = num(r.amount, 0);
            const units = num(r.units, 0);
            const bm = Math.max(1, Math.min(2, Math.round(num(r.billingMonths, r.type === 'gas' ? 1 : 2))));
            const isLeak = !!(intel.leakMap[r.id] && intel.leakMap[r.id].isLeak);

            let slots = [];
            if (mode === 'accrual' && bm === 2 && !(r.type === 'gas' && r.gasSubType === 'lpg')) {
                slots = getCoveredMonths(r);
            } else {
                const pObj = parseIsoDate(r.payDate) || parseIsoDate(r.periodEnd) || parseIsoDate(r.periodStart);
                if (!pObj) return;
                slots = [{ y: pObj.y, m: pObj.m }];
            }

            const divN = slots.length;
            slots.forEach(s => {
                if (s.y < START_YEAR || s.y > END_YEAR) return;
                const cell = ensureCell(s.y, s.m);
                const partAmt = amt / divN;
                const partUnits = units / divN;
                if (r.type === 'electricity') {
                    cell.elecAmt += partAmt;
                    cell.elecUnits += partUnits;
                } else if (r.type === 'water') {
                    cell.waterAmt += partAmt;
                    cell.waterUnits += partUnits;
                    if (isLeak) cell.waterLeakCount += 1;
                } else if (r.type === 'gas') {
                    cell.gasAmt += partAmt;
                    cell.gasUnits += partUnits;
                    if (r.gasSubType === 'lpg') cell.gasLpgTanks += partUnits;
                    else cell.gasNaturalUnits += partUnits;
                }
                cell.total += partAmt;
                if (!cell.records.includes(r)) cell.records.push(r);
            });
        });

        return { ledger, intel };
    }

    function summarizeYear(ledger, year) {
        const yMap = ledger[year] || {};
        const out = {
            year, elecAmt: 0, elecUnits: 0,
            waterAmt: 0, waterUnits: 0, waterLeakCount: 0,
            gasAmt: 0, gasUnits: 0, gasLpgTanks: 0, gasNaturalUnits: 0,
            total: 0, activeMonths: 0
        };
        for (let m = 1; m <= 12; m++) {
            const c = yMap[m];
            if (!c) continue;
            if (c.total > 0 || c.elecUnits > 0 || c.waterUnits > 0 || c.gasUnits > 0) out.activeMonths += 1;
            out.elecAmt += c.elecAmt;
            out.elecUnits += c.elecUnits;
            out.waterAmt += c.waterAmt;
            out.waterUnits += c.waterUnits;
            out.waterLeakCount += c.waterLeakCount;
            out.gasAmt += c.gasAmt;
            out.gasUnits += c.gasUnits;
            out.gasLpgTanks += c.gasLpgTanks;
            out.gasNaturalUnits += c.gasNaturalUnits;
            out.total += c.total;
        }
        return out;
    }

    // ==================== 99 年壓力測試引擎（實測物理用量 × 最新費率 × 三條年漲幅） ====================

    function computeBaselinePhysicalUsage() {
        const { ledger } = buildMonthlyLedger(state.records, 'accrual');
        const activeYears = Object.keys(ledger).map(Number).filter(y => y >= START_YEAR && y <= END_YEAR).sort((a, b) => b - a);
        const targetYears = activeYears.slice(0, 2); // 取最近 1~2 年實測資料

        let elecSum = 0, elecM = 0;
        let waterSum = 0, waterM = 0;
        let gasNgSum = 0, gasNgM = 0;
        let gasLpgSum = 0, gasLpgM = 0;

        targetYears.forEach(y => {
            const ym = ledger[y] || {};
            for (let m = 1; m <= 12; m++) {
                const c = ym[m];
                if (!c) continue;
                if (c.elecUnits > 0) { elecSum += c.elecUnits; elecM++; }
                if (c.waterUnits > 0) { waterSum += c.waterUnits; waterM++; }
                if (c.gasNaturalUnits > 0) { gasNgSum += c.gasNaturalUnits; gasNgM++; }
                if (c.gasLpgTanks > 0) { gasLpgSum += c.gasLpgTanks; gasLpgM++; }
            }
        });

        const autoElecDeg = elecM > 0 ? Math.round(elecSum / elecM) : 360;
        const autoWaterDeg = waterM > 0 ? Number((waterSum / waterM).toFixed(1)) : 18;
        const isLpgMode = (state.userRates && state.userRates.gasMode === 'lpg');
        const autoGasUnits = isLpgMode
            ? (gasLpgM > 0 ? Number((gasLpgSum / Math.max(gasLpgM, targetYears.length * 12)).toFixed(2)) : 0.75)
            : (gasNgM > 0 ? Number((gasNgSum / gasNgM).toFixed(1)) : 22);

        const st = state.stress || {};
        return {
            hasRealData: (elecM + waterM + gasNgM + gasLpgM) > 0,
            sampleYears: targetYears,
            autoElecDeg,
            autoWaterDeg,
            autoGasUnits,
            isLpgMode,
            elecDegMonthly: (st.overrideElecDegMonthly !== null && st.overrideElecDegMonthly !== '' && Number(st.overrideElecDegMonthly) >= 0) ? Number(st.overrideElecDegMonthly) : autoElecDeg,
            waterDegMonthly: (st.overrideWaterDegMonthly !== null && st.overrideWaterDegMonthly !== '' && Number(st.overrideWaterDegMonthly) >= 0) ? Number(st.overrideWaterDegMonthly) : autoWaterDeg,
            gasUnitsMonthly: (st.overrideGasUnitsMonthly !== null && st.overrideGasUnitsMonthly !== '' && Number(st.overrideGasUnitsMonthly) >= 0) ? Number(st.overrideGasUnitsMonthly) : autoGasUnits
        };
    }

    function compute99YearProjection() {
        const base = computeBaselinePhysicalUsage();
        const st = state.stress || {};
        const rElec = num(st.elecRatePct, 2.5) / 100;
        const rWater = num(st.waterRatePct, 1.5) / 100;
        const rGas = num(st.gasRatePct, 2.0) / 100;

        // 以最新官方（或個人覆寫）費率計算第 1 年年度基準支出（電費區分 4 個夏月＋8 個非夏月）
        const elecSummer4 = calcElectricityEstimate(base.elecDegMonthly * 2, '2099-07-01', '2099-08-31', 2).total * 2;
        const elecNonSummer8 = calcElectricityEstimate(base.elecDegMonthly * 2, '2099-01-01', '2099-02-28', 2).total * 4;
        const baseAnnualElec = elecSummer4 + elecNonSummer8;
        const baseAnnualWater = calcWaterEstimate(base.waterDegMonthly * 2, '2099-12-31', 2).total * 6;
        const baseAnnualGas = base.isLpgMode
            ? Math.round(getEffectiveLpgTankPrice(state.userRates.lpgStandardKg || 20).price * base.gasUnitsMonthly * 12)
            : calcGasEstimate(base.gasUnitsMonthly, 'natural', 1).total * 12;

        const years = [];
        let cumElec = 0, cumWater = 0, cumGas = 0, cumTotal = 0;
        const milestones = {};
        const milestoneList = [10, 20, 30, 50, 99];

        for (let idx = 0; idx < SPAN_YEARS; idx++) {
            const yr = START_YEAR + idx;
            const e = baseAnnualElec * Math.pow(1 + rElec, idx);
            const w = baseAnnualWater * Math.pow(1 + rWater, idx);
            const g = baseAnnualGas * Math.pow(1 + rGas, idx);
            const tot = e + w + g;
            cumElec += e;
            cumWater += w;
            cumGas += g;
            cumTotal += tot;
            const row = {
                index: idx + 1,
                year: yr,
                elec: Math.round(e),
                water: Math.round(w),
                gas: Math.round(g),
                total: Math.round(tot),
                cumElec: Math.round(cumElec),
                cumWater: Math.round(cumWater),
                cumGas: Math.round(cumGas),
                cumTotal: Math.round(cumTotal),
                avgMonthly: Math.round(cumTotal / ((idx + 1) * 12))
            };
            years.push(row);
            if (milestoneList.includes(idx + 1)) {
                milestones[idx + 1] = row;
            }
        }
        return { base, baseAnnualElec, baseAnnualWater, baseAnnualGas, years, milestones };
    }

    // ==================== 一鍵拋轉至 SYS_04 流水帳（防重複 sourceRef） ====================

    async function pushRecordsToSys04(recordIds) {
        const targets = state.records.filter(r => recordIds.includes(r.id));
        if (targets.length === 0) {
            showToast('沒有可拋轉的帳單紀錄', 'warn');
            return;
        }
        try {
            let raw = null;
            if (global.AppStorage && typeof global.AppStorage.getItem === 'function') {
                raw = await global.AppStorage.getItem(SYS04_STORAGE_KEY);
            } else {
                raw = localStorage.getItem(SYS04_STORAGE_KEY);
            }
            let sys04 = raw ? ((typeof raw === 'string') ? JSON.parse(raw) : raw) : null;
            if (!sys04 || typeof sys04 !== 'object') {
                sys04 = {
                    startYear: START_YEAR,
                    initialCash: 100000,
                    autoRollover: true,
                    autoWithhold: true,
                    detailsData: {},
                    dailyNotes: {},
                    closedMonths: {}
                };
            }
            const s04StartYear = Number(sys04.startYear) || START_YEAR;
            if (!sys04.detailsData || typeof sys04.detailsData !== 'object') sys04.detailsData = {};
            const activeLid = sys04.activeLedgerId || 'default';
            const hasMultiLedger = !!(sys04.ledgerStore && sys04.ledgerStore[activeLid]);
            const targetBucket = hasMultiLedger ? sys04.ledgerStore[activeLid] : null;
            if (targetBucket && !targetBucket.detailsData) targetBucket.detailsData = {};

            // 建立既有 sourceRef 集合防重複
            const existingRefs = new Set();
            const collectRefs = (dMap) => {
                if (!dMap || typeof dMap !== 'object') return;
                Object.values(dMap).forEach(arr => {
                    if (!Array.isArray(arr)) return;
                    arr.forEach(it => { if (it && it.sourceRef) existingRefs.add(String(it.sourceRef)); });
                });
            };
            collectRefs(sys04.detailsData);
            if (sys04.ledgerStore && typeof sys04.ledgerStore === 'object') {
                Object.values(sys04.ledgerStore).forEach(b => b && collectRefs(b.detailsData));
            }

            let written = 0;
            let skipped = 0;
            const nowStr = todayIso();

            targets.forEach(rec => {
                const refTag = `SYS_18:${rec.id}`;
                if (existingRefs.has(refTag)) {
                    rec.pushedToSys04At = rec.pushedToSys04At || nowStr;
                    skipped++;
                    return;
                }
                const dtStr = rec.payDate || rec.periodEnd || todayIso();
                const dObj = parseIsoDate(dtStr);
                if (!dObj) { skipped++; return; }
                const yIdx = dObj.y - s04StartYear + 1;
                if (yIdx < 1 || yIdx > 99) { skipped++; return; }
                const mIdx = dObj.m - 1;
                const key = `Y${yIdx}_M${mIdx}_Cat3`; // Cat3 = exp_fixed_monthly（固定支出月費）

                const typeName = rec.type === 'electricity' ? '電費' : (rec.type === 'water' ? '水費' : (rec.gasSubType === 'lpg' ? '桶裝瓦斯' : '天然氣瓦斯'));
                const unitTxt = rec.type === 'gas' && rec.gasSubType === 'lpg'
                    ? `${num(rec.units, 1)}桶(${num(rec.lpgKg, 20)}kg)`
                    : (num(rec.units, 0) > 0 ? `${num(rec.units, 0)}度` : '');
                const itemLabel = `[水電瓦斯] ${typeName}${unitTxt ? ' ' + unitTxt : ''}${rec.note ? ' · ' + rec.note.slice(0, 18) : ''}`;
                const entry = {
                    date: dtStr,
                    billingMonth: dtStr.slice(0, 7),
                    category: '居住水電',
                    item: itemLabel,
                    amount: Math.round(num(rec.amount, 0)),
                    sourceRef: refTag
                };

                if (targetBucket) {
                    if (!targetBucket.detailsData[key]) targetBucket.detailsData[key] = [];
                    targetBucket.detailsData[key].push(entry);
                    if (activeLid === 'default') {
                        if (!sys04.detailsData[key]) sys04.detailsData[key] = [];
                        sys04.detailsData[key].push(Object.assign({}, entry));
                    }
                } else {
                    if (!sys04.detailsData[key]) sys04.detailsData[key] = [];
                    sys04.detailsData[key].push(entry);
                }
                existingRefs.add(refTag);
                rec.pushedToSys04At = nowStr;
                written++;
            });

            if (written > 0) {
                const syncAt = Date.now();
                sys04._lastExternalSyncAt = syncAt;
                sys04._lastExternalSyncSource = 'SYS_18_SYNC';
                const payload = JSON.stringify(sys04);
                if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
                    await global.AppStorage.setItem(SYS04_STORAGE_KEY, payload);
                }
                try { localStorage.setItem(SYS04_STORAGE_KEY, payload); } catch (e) {}
                try {
                    if (typeof BroadcastChannel !== 'undefined') {
                        const ch = new BroadcastChannel('LIFESTYLE_SYNC_CHANNEL_V1');
                        ch.postMessage({ type: 'DATA_UPDATED', source: 'SYS_18_SYNC', syncAt, timestamp: syncAt });
                        ch.close();
                    }
                } catch (e) {}
            }
            await saveState();
            renderAll();
            if (written > 0) {
                showToast(`✅ 已成功拋轉 ${written} 筆至 SYS_04 流水帳${skipped > 0 ? `（略過重複 ${skipped} 筆）` : ''}`, 'ok');
            } else {
                showToast(`ℹ️ 所選 ${skipped} 筆皆已拋轉過 SYS_04，未重複寫入`, 'info');
            }
        } catch (err) {
            showToast(`❌ 拋轉 SYS_04 失敗：${err && err.message ? err.message : err}`, 'err');
        }
    }

    // ==================== 4 層彈性帳單解析引擎（APP文字/CSV/JSON/Gemini Vision） ====================

    function normalizeParsedBill(raw) {
        if (!raw || typeof raw !== 'object') return null;
        let t = String(raw.type || '').trim().toLowerCase();
        if (/elec|電/.test(t)) t = 'electricity';
        else if (/water|水/.test(t)) t = 'water';
        else if (/gas|lpg|瓦斯|天然氣/.test(t)) t = 'gas';
        if (!['electricity', 'water', 'gas'].includes(t)) return null;

        let gasSub = '';
        if (t === 'gas') {
            const gs = String(raw.gasSubType || raw.note || '').toLowerCase();
            gasSub = /lpg|桶/.test(gs) ? 'lpg' : 'natural';
        }
        const fixDate = (d) => {
            const s = String(d || '').trim().replace(/[\/\.年]/g, '-').replace(/月/g, '-').replace(/日/g, '');
            const m = /^(\d{2,4})-(\d{1,2})-(\d{1,2})/.exec(s);
            if (!m) return '';
            let yr = Number(m[1]);
            if (yr < 1911) yr += 1911;
            return `${yr}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`;
        };
        const pEnd = fixDate(raw.periodEnd) || fixDate(raw.payDate) || todayIso();
        const pStart = fixDate(raw.periodStart) || pEnd;
        const payDate = fixDate(raw.payDate) || pEnd;
        const bm = Math.max(1, Math.min(2, Math.round(num(raw.billingMonths, t === 'gas' ? 1 : 2))));
        const units = Math.max(0, num(raw.units, gasSub === 'lpg' ? 1 : 0));
        const lpgKg = gasSub === 'lpg' ? Math.max(1, num(raw.lpgKg, state.userRates.lpgStandardKg || 20)) : 0;
        const amount = Math.max(0, Math.round(num(raw.amount, 0)));
        if (amount <= 0 && units <= 0) return null;

        return {
            _previewId: genId('pre'),
            selected: true,
            type: t,
            gasSubType: gasSub,
            periodStart: pStart,
            periodEnd: pEnd,
            payDate,
            billingMonths: bm,
            units,
            lpgKg,
            amount,
            basicFee: Math.max(0, Math.round(num(raw.basicFee, 0))),
            note: String(raw.note || '').trim().slice(0, 80)
        };
    }

    function parsePastedTextOrCsv(text) {
        const clean = String(text || '').trim();
        if (!clean) return [];

        // 1. 優先嘗試 JSON 解析（含剝離 Markdown ```json 區塊）
        const stripped = clean.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        if (stripped.startsWith('[') || stripped.startsWith('{')) {
            try {
                const parsed = JSON.parse(stripped);
                const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.records) ? parsed.records : [parsed]);
                const rows = arr.map(normalizeParsedBill).filter(Boolean);
                if (rows.length > 0) return rows;
            } catch (_) {}
        }

        // 2. 嘗試 CSV（格式：類別,起日,迄日,繳費日,月數,度數,金額,備註）
        const lines = clean.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        const csvRows = [];
        for (const ln of lines) {
            if (!ln.includes(',') && !ln.includes('\t')) continue;
            const cols = ln.split(/[,\t]/).map(c => c.trim().replace(/^["']|["']$/g, ''));
            if (cols.length < 4) continue;
            if (/^(?:type|類別|項目)/i.test(cols[0])) continue;
            const obj = normalizeParsedBill({
                type: cols[0],
                periodStart: cols[1],
                periodEnd: cols[2] || cols[1],
                payDate: cols[3] || cols[2] || cols[1],
                billingMonths: cols[4] || 2,
                units: cols[5] || 0,
                amount: cols[6] || cols[4] || 0,
                note: cols[7] || ''
            });
            if (obj) csvRows.push(obj);
        }
        if (csvRows.length > 0) return csvRows;

        // 3. 台灣 APP 電子帳單自由文字解析（台電 / 台水 / 北水 / 天然氣）
        const blocks = clean.split(/\n{2,}|---+/).map(b => b.trim()).filter(Boolean);
        const textRows = [];
        for (const blk of blocks) {
            let type = '';
            if (/台電|電費|用電|kWh/i.test(blk)) type = 'electricity';
            else if (/自來水|台水|北水|水費|用水/.test(blk)) type = 'water';
            else if (/天然氣|瓦斯|桶裝|用氣/.test(blk)) type = 'gas';
            if (!type) continue;

            const mAmt = blk.match(/(?:應繳總金額|應繳金額|實付金額|總金額|本期金額|金額)\s*[:：]?\s*(?:NT\$|\$|新臺幣)?\s*([0-9,]+)\s*元?/);
            const mUnits = blk.match(/(?:本期用電度數|用電度數|本期用水度數|用水度數|用氣度數|計費度數|度數)\s*[:：]?\s*([0-9,]+(?:\.[0-9]+)?)/);
            const mRange = blk.match(/(\d{2,4}[\/\-年]\d{1,2}[\/\-月]\d{1,2}日?)\s*[~～至\-]\s*(\d{2,4}[\/\-年]\d{1,2}[\/\-月]\d{1,2}日?)/);
            const mPay = blk.match(/(?:繳費日期|扣款日|繳費期限|入帳日)\s*[:：]?\s*(\d{2,4}[\/\-年]\d{1,2}[\/\-月]\d{1,2}日?)/);
            const mKg = blk.match(/(\d{2})\s*(?:kg|公斤)/i);
            const amount = mAmt ? Number(mAmt[1].replace(/,/g, '')) : 0;
            const units = mUnits ? Number(mUnits[1].replace(/,/g, '')) : 0;
            if (amount <= 0 && units <= 0) continue;

            const obj = normalizeParsedBill({
                type,
                gasSubType: type === 'gas' ? (/桶裝|kg|公斤/i.test(blk) ? 'lpg' : 'natural') : '',
                periodStart: mRange ? mRange[1] : (mPay ? mPay[1] : todayIso()),
                periodEnd: mRange ? mRange[2] : (mPay ? mPay[1] : todayIso()),
                payDate: mPay ? mPay[1] : (mRange ? mRange[2] : todayIso()),
                billingMonths: type === 'gas' ? 1 : 2,
                units: units || (/桶裝/.test(blk) ? 1 : 0),
                lpgKg: mKg ? Number(mKg[1]) : 20,
                amount,
                note: 'APP文字解析'
            });
            if (obj) textRows.push(obj);
        }
        return textRows;
    }

    async function runGeminiVisionOcr() {
        const apiKey = getLocalGeminiKey();
        if (!apiKey) {
            showToast('請先填入您自己的 Gemini API Key（僅存本機瀏覽器）', 'warn');
            return;
        }
        if (!visionImageBase64) {
            showToast('請先上傳、拍照或貼上（Ctrl+V）帳單圖片', 'warn');
            return;
        }
        const btn = document.getElementById('sys18RunVisionBtn');
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Gemini 辨識中...'; }
        try {
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
            const res = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{
                        parts: [
                            { text: AI_BILL_PROMPT },
                            { inline_data: { mime_type: visionImageMime, data: visionImageBase64 } }
                        ]
                    }]
                })
            });
            if (!res.ok) {
                throw new Error(`Gemini API 回傳錯誤 (HTTP ${res.status})`);
            }
            const data = await res.json();
            const txt = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts
                ? data.candidates[0].content.parts.map(p => p.text || '').join('\n')
                : '';
            const rows = parsePastedTextOrCsv(txt);
            if (rows.length === 0) {
                throw new Error('未能從辨識結果解析出有效帳單 JSON，請檢查圖片清晰度或改用手動核對');
            }
            pendingPreviewRows = pendingPreviewRows.concat(rows);
            renderPendingPreviewTable();
            showToast(`✅ Gemini 辨識完成 ${rows.length} 筆，請於下方預覽表核對後再寫入！`, 'ok');
        } catch (err) {
            showToast(`❌ 辨識失敗：${err && err.message ? err.message : '網路或 API Key 錯誤'}`, 'err');
        } finally {
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> 呼叫 Gemini Flash 辨識帳單'; }
        }
    }

    async function loadPendingBillsFromGDrive() {
        if (!global.FlowGDriveSync || typeof global.FlowGDriveSync.readBackupFolderJson !== 'function') {
            showToast('找不到 Google Drive 同步模組（gdrive-sync.js）', 'err');
            return;
        }
        const btn = document.getElementById('sys18LoadGDriveInboxBtn');
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 讀取雲端待核對帳單...'; }
        try {
            const res = await global.FlowGDriveSync.readBackupFolderJson('utility_inbox_pending.json');
            if (!res.found) {
                showToast(`Google Drive「${res.folderName}」尚未找到 utility_inbox_pending.json，請先執行您的 GAS 腳本`, 'warn');
                return;
            }
            const rawArr = Array.isArray(res.data) ? res.data : (Array.isArray(res.data && res.data.records) ? res.data.records : []);
            const rows = rawArr.map(normalizeParsedBill).filter(Boolean);
            if (rows.length === 0) {
                showToast('雲端待核對檔中沒有可匯入的有效帳單紀錄', 'info');
                return;
            }
            pendingPreviewRows = pendingPreviewRows.concat(rows);
            renderPendingPreviewTable();
            showToast(`✅ 已從 Google Drive 載入 ${rows.length} 筆待核對帳單，請確認無誤後點寫入！`, 'ok');
        } catch (err) {
            showToast(`❌ 讀取雲端帳單失敗：${err && err.message ? err.message : err}`, 'err');
        } finally {
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-brands fa-google-drive"></i> 從 Google Drive 載入待核對帳單'; }
        }
    }

    // ==================== 範例資料載入（便於快速體驗與展示） ====================

    async function loadSampleData() {
        if (state.records.length > 0 && !confirm('目前已有帳單紀錄，要以 2025–2026 兩年完整示範帳單（含夏月用電、漏水範例與節能冷氣 CapEx）覆蓋嗎？')) {
            return;
        }
        state.baselineYear = 2025;
        state.selectedYear = 2026;
        state.annualBudget = 36000;
        state.records = [
            // 2025 基準年（未換變頻冷氣前）
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2025-01-01', periodEnd: '2025-02-28', payDate: '2025-03-10', billingMonths: 2, units: 680, lpgKg: 0, amount: 1580, basicFee: 0, rateVersionId: 'TPC-2024-04', note: '冬季非夏月' },
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2025-03-01', periodEnd: '2025-04-30', payDate: '2025-05-10', billingMonths: 2, units: 710, lpgKg: 0, amount: 1675, basicFee: 0, rateVersionId: 'TPC-2024-04', note: '春季非夏月' },
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2025-05-01', periodEnd: '2025-06-30', payDate: '2025-07-10', billingMonths: 2, units: 960, lpgKg: 0, amount: 2810, basicFee: 0, rateVersionId: 'TPC-2024-04', note: '跨夏月電費' },
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2025-07-01', periodEnd: '2025-08-31', payDate: '2025-09-10', billingMonths: 2, units: 1320, lpgKg: 0, amount: 4860, basicFee: 0, rateVersionId: 'TPC-2024-04', note: '盛夏尖峰（舊定頻冷氣）' },
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2025-09-01', periodEnd: '2025-10-31', payDate: '2025-11-10', billingMonths: 2, units: 920, lpgKg: 0, amount: 2740, basicFee: 0, rateVersionId: 'TPC-2025-10', note: '秋初跨夏月' },
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2025-11-01', periodEnd: '2025-12-31', payDate: '2025-12-28', billingMonths: 2, units: 670, lpgKg: 0, amount: 1615, basicFee: 0, rateVersionId: 'TPC-2025-10', note: '年末非夏月' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2025-01-01', periodEnd: '2025-02-28', payDate: '2025-03-15', billingMonths: 2, units: 36, lpgKg: 0, amount: 695, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '雙月水費' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2025-03-01', periodEnd: '2025-04-30', payDate: '2025-05-15', billingMonths: 2, units: 38, lpgKg: 0, amount: 730, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '雙月水費' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2025-05-01', periodEnd: '2025-06-30', payDate: '2025-07-15', billingMonths: 2, units: 40, lpgKg: 0, amount: 765, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '雙月水費' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2025-07-01', periodEnd: '2025-08-31', payDate: '2025-09-15', billingMonths: 2, units: 42, lpgKg: 0, amount: 805, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '夏季雙月水費' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2025-09-01', periodEnd: '2025-10-31', payDate: '2025-11-15', billingMonths: 2, units: 38, lpgKg: 0, amount: 730, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '雙月水費' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2025-11-01', periodEnd: '2025-12-31', payDate: '2025-12-26', billingMonths: 2, units: 36, lpgKg: 0, amount: 695, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '雙月水費' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2025-01-01', periodEnd: '2025-02-28', payDate: '2025-03-08', billingMonths: 2, units: 58, lpgKg: 0, amount: 730, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '冬季洗澡天然氣' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2025-03-01', periodEnd: '2025-04-30', payDate: '2025-05-08', billingMonths: 2, units: 44, lpgKg: 0, amount: 605, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '春季天然氣' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2025-05-01', periodEnd: '2025-06-30', payDate: '2025-07-08', billingMonths: 2, units: 34, lpgKg: 0, amount: 510, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '初夏天然氣' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2025-07-01', periodEnd: '2025-08-31', payDate: '2025-09-08', billingMonths: 2, units: 30, lpgKg: 0, amount: 475, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '盛夏天然氣' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2025-09-01', periodEnd: '2025-10-31', payDate: '2025-11-08', billingMonths: 2, units: 42, lpgKg: 0, amount: 585, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '秋季天然氣' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2025-11-01', periodEnd: '2025-12-31', payDate: '2025-12-27', billingMonths: 2, units: 56, lpgKg: 0, amount: 715, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '年末天然氣' },
            // 2026 年（更換一級變頻冷氣後明顯省電，且 7-8 月示範一筆漏水暴增偵測）
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2026-01-01', periodEnd: '2026-02-28', payDate: '2026-03-10', billingMonths: 2, units: 620, lpgKg: 0, amount: 1485, basicFee: 0, rateVersionId: 'TPC-2025-10', note: '冬季非夏月' },
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2026-03-01', periodEnd: '2026-04-30', payDate: '2026-05-10', billingMonths: 2, units: 640, lpgKg: 0, amount: 1530, basicFee: 0, rateVersionId: 'TPC-2025-10', note: '春季非夏月' },
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2026-05-01', periodEnd: '2026-06-30', payDate: '2026-07-10', billingMonths: 2, units: 760, lpgKg: 0, amount: 2090, basicFee: 0, rateVersionId: 'TPC-2025-10', note: '更換變頻冷氣後首夏' },
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2026-07-01', periodEnd: '2026-08-31', payDate: '2026-09-10', billingMonths: 2, units: 940, lpgKg: 0, amount: 3040, basicFee: 0, rateVersionId: 'TPC-2025-10', note: '盛夏（較去年省下 380 度）' },
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2026-09-01', periodEnd: '2026-10-31', payDate: '2026-11-10', billingMonths: 2, units: 740, lpgKg: 0, amount: 1990, basicFee: 0, rateVersionId: 'TPC-2025-10', note: '秋季跨夏月' },
            { id: genId('u'), type: 'electricity', gasSubType: '', periodStart: '2026-11-01', periodEnd: '2026-12-31', payDate: '2026-12-29', billingMonths: 2, units: 610, lpgKg: 0, amount: 1460, basicFee: 0, rateVersionId: 'TPC-2025-10', note: '年末非夏月' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2026-01-01', periodEnd: '2026-02-28', payDate: '2026-03-15', billingMonths: 2, units: 34, lpgKg: 0, amount: 660, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '雙月水費' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2026-03-01', periodEnd: '2026-04-30', payDate: '2026-05-15', billingMonths: 2, units: 36, lpgKg: 0, amount: 695, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '雙月水費' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2026-05-01', periodEnd: '2026-06-30', payDate: '2026-07-15', billingMonths: 2, units: 38, lpgKg: 0, amount: 730, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '雙月水費' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2026-07-01', periodEnd: '2026-08-31', payDate: '2026-09-15', billingMonths: 2, units: 66, lpgKg: 0, amount: 1315, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '馬桶水箱滲漏異常（已修復）' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2026-09-01', periodEnd: '2026-10-31', payDate: '2026-11-15', billingMonths: 2, units: 36, lpgKg: 0, amount: 695, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '修復後恢復正常' },
            { id: genId('u'), type: 'water', gasSubType: '', periodStart: '2026-11-01', periodEnd: '2026-12-31', payDate: '2026-12-26', billingMonths: 2, units: 34, lpgKg: 0, amount: 660, basicFee: 71, rateVersionId: 'TWC-1994-07', note: '雙月水費' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2026-01-01', periodEnd: '2026-02-28', payDate: '2026-03-08', billingMonths: 2, units: 52, lpgKg: 0, amount: 675, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '冬季天然氣' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2026-03-01', periodEnd: '2026-04-30', payDate: '2026-05-08', billingMonths: 2, units: 40, lpgKg: 0, amount: 565, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '春季天然氣' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2026-05-01', periodEnd: '2026-06-30', payDate: '2026-07-08', billingMonths: 2, units: 32, lpgKg: 0, amount: 495, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '初夏天然氣' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2026-07-01', periodEnd: '2026-08-31', payDate: '2026-09-08', billingMonths: 2, units: 28, lpgKg: 0, amount: 455, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '盛夏天然氣' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2026-09-01', periodEnd: '2026-10-31', payDate: '2026-11-08', billingMonths: 2, units: 38, lpgKg: 0, amount: 550, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '秋季天然氣' },
            { id: genId('u'), type: 'gas', gasSubType: 'natural', periodStart: '2026-11-01', periodEnd: '2026-12-31', payDate: '2026-12-27', billingMonths: 2, units: 50, lpgKg: 0, amount: 660, basicFee: 200, rateVersionId: 'CPC-NG-2026-12', note: '年末天然氣' }
        ];
        state.capexItems = [
            { id: genId('cx'), name: '客廳一級能效變頻冷暖氣（扣節能補助後）', category: 'electricity', cost: 32000, startDate: '2026-05-01', estAnnualSaving: 3600, note: '汰換舊定頻冷氣，夏季省電約 28%' },
            { id: genId('cx'), name: '二段式省水馬桶＋水箱止水閥', category: 'water', cost: 8500, startDate: '2026-09-01', estAnnualSaving: 900, note: '杜絕水箱滲漏並降低每次沖水量' }
        ];
        await saveState();
        renderAll();
        showToast('✅ 已載入 2025–2026 兩年水電瓦斯示範帳單與節能設備資料', 'ok');
    }

    // ==================== 畫面渲染：頂部費率狀態列 & 控制列 ====================

    function renderRateStatusBar() {
        const el = document.getElementById('sys18RateStatusBar');
        if (!el) return;
        const elec = getLatestElectricityRate();
        const ur = state.userRates || {};
        const water = getLatestWaterRate(ur.waterProvider);
        const ng = getEffectiveNaturalGasRate();
        const lpg = getEffectiveLpgTankPrice(ur.lpgStandardKg || 20);
        const updRaw = (ratesDb && ratesDb.meta && ratesDb.meta.updatedAt) || '—';
        const updShort = updRaw.slice(0, 16).replace('T', ' ');
        const hasReviewAlert = Object.values((ratesDb && ratesDb.changeAlerts) || {}).some(a => a && a.status === 'review_needed');

        el.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="inline-flex items-center gap-1.5 font-bold text-[#222e27]">
                        <i class="fa-solid fa-database text-[#3b5245]"></i>
                        <span>費率庫版本：</span>
                        <span class="font-mono text-[#3b5245]">${esc(updShort)}</span>
                    </span>
                    <span class="px-2 py-0.5 rounded-full bg-[#eef2ef] border border-[#c8d4cc] text-[#222e27] font-mono text-[11px]">⚡ ${esc(elec ? elec.versionId : '—')}</span>
                    <span class="px-2 py-0.5 rounded-full bg-[#eff6ff] border border-[#bfdbfe] text-[#1d4ed8] font-mono text-[11px]">💧 ${ur.waterProvider === 'twd' ? '北水' : '台水'} ${esc(ur.waterMeterMm || '20')}mm (${esc(water ? water.versionId : '—')})</span>
                    <span class="px-2 py-0.5 rounded-full bg-[#fff7ed] border border-[#fed7aa] text-[#c2410c] font-mono text-[11px]">🔥 ${ur.gasMode === 'lpg' ? `桶裝 ${esc(ur.lpgStandardKg || 20)}kg $${lpg.price}（${esc(ur.county || '全國')}）` : `天然氣 $${ng.perDeg.toFixed(2)}/度${ng.isCustom ? '(自訂)' : ''}`}</span>
                    ${hasReviewAlert ? '<span class="px-2 py-0.5 rounded-full bg-[#fef3c7] border border-[#f59e0b] text-[#92400e] font-bold text-[11px]">⚠️ 官網費率偵測異動</span>' : ''}
                </div>
                <div class="flex flex-wrap items-center gap-1.5">
                    <button type="button" onclick="AppUtility99.checkLatestRates()" class="px-2.5 py-1 rounded-lg bg-white hover:bg-[#eef2ef] border border-[#d3ccc0] text-[#222e27] font-bold text-[11.5px] transition">
                        <i class="fa-solid fa-rotate text-[#3b5245]"></i> 檢查最新費率
                    </button>
                    <button type="button" onclick="AppUtility99.openRatesModal()" class="px-2.5 py-1 rounded-lg bg-[#3b5245] hover:bg-[#2d4035] text-white font-bold text-[11.5px] transition">
                        <i class="fa-solid fa-sliders"></i> 個人費率自訂覆寫
                    </button>
                </div>
            </div>
        `;
    }

    function syncControlBar() {
        const ySel = document.getElementById('sys18YearSelect');
        if (ySel && ySel.options.length === 0) {
            const opts = [];
            for (let y = START_YEAR; y <= END_YEAR; y++) {
                opts.push(`<option value="${y}">${y} 年</option>`);
            }
            ySel.innerHTML = opts.join('');
        }
        if (ySel) ySel.value = String(state.selectedYear);

        const baseSel = document.getElementById('sys18BaseYearSelect');
        if (baseSel && baseSel.options.length === 0) {
            const opts = [];
            for (let y = START_YEAR; y <= START_YEAR + 15; y++) {
                opts.push(`<option value="${y}">${y} 基準年</option>`);
            }
            baseSel.innerHTML = opts.join('');
        }
        if (baseSel) baseSel.value = String(state.baselineYear);

        const budIn = document.getElementById('sys18AnnualBudgetInput');
        if (budIn && document.activeElement !== budIn) budIn.value = String(state.annualBudget || 36000);

        document.querySelectorAll('[data-sys18-mode]').forEach(btn => {
            const active = btn.getAttribute('data-sys18-mode') === state.accountingMode;
            btn.className = active
                ? 'px-3 py-1 rounded-md text-xs font-bold bg-[#3b5245] text-white shadow-sm transition'
                : 'px-3 py-1 rounded-md text-xs font-bold text-[#5e7568] hover:text-[#222e27] transition';
        });

        document.querySelectorAll('[data-sys18-tab]').forEach(btn => {
            const active = btn.getAttribute('data-sys18-tab') === state.activeTab;
            btn.className = active
                ? 'px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold bg-[#222e27] text-white shadow-sm transition flex items-center gap-1.5'
                : 'px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold bg-white/80 text-[#3c4b42] border border-[#d3ccc0] hover:bg-[#eef2ef] transition flex items-center gap-1.5';
        });

        ['dashboard', 'pnl', 'stress', 'import'].forEach(t => {
            const pane = document.getElementById(`sys18Pane_${t}`);
            if (pane) pane.classList.toggle('hidden', state.activeTab !== t);
        });
    }

    // ==================== 頁籤 1：總覽與圖表儀表板 ====================

    function destroyChart(key) {
        if (charts[key]) {
            try { charts[key].destroy(); } catch (_) {}
            charts[key] = null;
        }
    }

    function renderDashboardTab() {
        const { ledger, intel } = buildMonthlyLedger(state.records, state.accountingMode);
        const curSum = summarizeYear(ledger, state.selectedYear);
        const prevSum = summarizeYear(ledger, state.selectedYear - 1);
        const yoyDiff = prevSum.total > 0 ? (curSum.total - prevSum.total) : null;
        const yoyPct = prevSum.total > 0 ? ((yoyDiff / prevSum.total) * 100) : null;

        const elecAvg = curSum.elecUnits > 0 ? (curSum.elecAmt / curSum.elecUnits) : 0;
        const waterAvg = curSum.waterUnits > 0 ? (curSum.waterAmt / curSum.waterUnits) : 0;
        const gasAvg = curSum.gasUnits > 0 ? (curSum.gasAmt / curSum.gasUnits) : 0;
        const isLpgPref = state.userRates.gasMode === 'lpg' || (curSum.gasLpgTanks > 0 && curSum.gasNaturalUnits === 0);

        const kpiEl = document.getElementById('sys18DashboardKpis');
        if (kpiEl) {
            const yoyBadge = yoyPct !== null
                ? `<span class="px-1.5 py-0.5 rounded-full text-[10.5px] font-bold font-mono ${yoyDiff <= 0 ? 'bg-[#dcfce7] text-[#166534]' : 'bg-[#ffe4e6] text-[#b8334a]'}">YoY ${yoyDiff > 0 ? '+' : ''}${yoyPct.toFixed(1)}% (${fmtSignedMoney(yoyDiff)})</span>`
                : '<span class="text-[10.5px] text-[#64748b]">尚無去年同期資料</span>';
            const leakBadge = curSum.waterLeakCount > 0
                ? `<span class="px-2 py-0.5 rounded-full bg-[#ffe4e6] border border-[#fda4af] text-[#b8334a] text-[10.5px] font-extrabold">🚨 偵測 ${curSum.waterLeakCount} 期疑似漏水（>40%）</span>`
                : '<span class="px-2 py-0.5 rounded-full bg-[#dcfce7] border border-[#86efac] text-[#166534] text-[10.5px] font-bold">✓ 用水量正常無漏水警訊</span>';
            const gasSub = isLpgPref
                ? (intel.avgLpgEquivMonthly !== null
                    ? `平均每桶撐 <strong>${intel.avgLpgDaysPerTank} 天</strong> · 日均 $${intel.avgLpgDailyCost} · 等值月費 <strong>$${intel.avgLpgEquivMonthly}</strong>`
                    : `本年叫桶 ${curSum.gasLpgTanks.toFixed(1)} 桶（登錄 2 次以上自動算撐幾天）`)
                : `總用氣 ${Math.round(curSum.gasUnits).toLocaleString()} 度 · 均價 <strong>${fmtUnitPrice(gasAvg)}/度</strong>`;

            kpiEl.innerHTML = `
                <div class="bg-[#faf8f5] rounded-xl border border-[#d3ccc0] p-4 shadow-sm space-y-1.5">
                    <div class="flex items-center justify-between text-xs font-bold text-[#5e7568]">
                        <span>📊 ${state.selectedYear} 年度三項總支出</span>
                        <span class="font-mono text-[10.5px]">${state.accountingMode === 'accrual' ? '月均攤提制' : '實付現金流制'}</span>
                    </div>
                    <div class="text-2xl font-black font-mono text-[#222e27] tabular-nums">${fmtMoney(curSum.total)}</div>
                    <div class="flex flex-wrap items-center gap-1.5">${yoyBadge}</div>
                    <div class="text-[11px] text-[#5e7568]">年度預算 ${fmtMoney(state.annualBudget)} ｜ 結餘 <strong class="font-mono ${(state.annualBudget - curSum.total) >= 0 ? 'text-[#166534]' : 'text-[#b8334a]'}">${fmtSignedMoney(state.annualBudget - curSum.total)}</strong></div>
                </div>
                <div class="bg-[#faf8f5] rounded-xl border border-[#fcd34d] p-4 shadow-sm space-y-1.5">
                    <div class="flex items-center justify-between text-xs font-bold text-[#92400e]">
                        <span>⚡ 電費小計與均價</span>
                        <span class="font-mono text-[10.5px]">${Math.round(curSum.elecUnits).toLocaleString()} 度</span>
                    </div>
                    <div class="text-2xl font-black font-mono text-[#b45309] tabular-nums">${fmtMoney(curSum.elecAmt)}</div>
                    <div class="text-[11px] text-[#78350f]">平均每度電價 <strong class="font-mono">${fmtUnitPrice(elecAvg)}</strong>（含夏月 6–9 月）</div>
                    <div class="text-[10.5px] text-[#64748b]">佔年度公用事業支出 ${curSum.total > 0 ? ((curSum.elecAmt / curSum.total) * 100).toFixed(1) : '0.0'}%</div>
                </div>
                <div class="bg-[#faf8f5] rounded-xl border ${curSum.waterLeakCount > 0 ? 'border-[#f43f5e]' : 'border-[#93c5fd]'} p-4 shadow-sm space-y-1.5">
                    <div class="flex items-center justify-between text-xs font-bold text-[#1d4ed8]">
                        <span>💧 水費小計與漏水偵測</span>
                        <span class="font-mono text-[10.5px]">${Math.round(curSum.waterUnits).toLocaleString()} 度</span>
                    </div>
                    <div class="text-2xl font-black font-mono text-[#1d4ed8] tabular-nums">${fmtMoney(curSum.waterAmt)}</div>
                    <div>${leakBadge}</div>
                    <div class="text-[10.5px] text-[#64748b]">均價 ${fmtUnitPrice(waterAvg)}/度（含基本費與代徵）</div>
                </div>
                <div class="bg-[#faf8f5] rounded-xl border border-[#fdba74] p-4 shadow-sm space-y-1.5">
                    <div class="flex items-center justify-between text-xs font-bold text-[#c2410c]">
                        <span>🔥 瓦斯費小計與單位成本</span>
                        <span class="font-mono text-[10.5px]">${isLpgPref ? '桶裝瓦斯' : '管線天然氣'}</span>
                    </div>
                    <div class="text-2xl font-black font-mono text-[#c2410c] tabular-nums">${fmtMoney(curSum.gasAmt)}</div>
                    <div class="text-[11px] text-[#7c2d12]">${gasSub}</div>
                    <div class="text-[10.5px] text-[#64748b]">佔年度公用事業支出 ${curSum.total > 0 ? ((curSum.gasAmt / curSum.total) * 100).toFixed(1) : '0.0'}%</div>
                </div>
            `;
        }

        if (typeof global.Chart !== 'function') return;

        // Chart 1: 單年 1–12 月三項堆疊柱狀＋電費度數折線圖（背景標記 6–9 月夏月區間）
        const c1 = document.getElementById('sys18MonthlyChart');
        if (c1) {
            destroyChart('monthly');
            const yMap = ledger[state.selectedYear] || {};
            const labels = [];
            const dElec = [], dWater = [], dGas = [], dElecDeg = [];
            for (let m = 1; m <= 12; m++) {
                labels.push(m >= 6 && m <= 9 ? `${m}月☀` : `${m}月`);
                const cell = yMap[m];
                dElec.push(cell ? Math.round(cell.elecAmt) : 0);
                dWater.push(cell ? Math.round(cell.waterAmt) : 0);
                dGas.push(cell ? Math.round(cell.gasAmt) : 0);
                dElecDeg.push(cell ? Math.round(cell.elecUnits) : 0);
            }
            const summerBandPlugin = {
                id: 'summerBand',
                beforeDraw(chart) {
                    const { ctx, chartArea, scales } = chart;
                    if (!chartArea || !scales.x) return;
                    const xStart = scales.x.getPixelForValue(4.5);
                    const xEnd = scales.x.getPixelForValue(8.5);
                    ctx.save();
                    ctx.fillStyle = 'rgba(251, 191, 36, 0.13)';
                    ctx.fillRect(xStart, chartArea.top, xEnd - xStart, chartArea.bottom - chartArea.top);
                    ctx.fillStyle = '#b45309';
                    ctx.font = 'bold 10px sans-serif';
                    ctx.fillText('☀ 6–9月夏月電價區間', xStart + 6, chartArea.top + 14);
                    ctx.restore();
                }
            };
            charts.monthly = new global.Chart(c1, {
                type: 'bar',
                data: {
                    labels,
                    datasets: [
                        { label: '電費 ($)', data: dElec, backgroundColor: 'rgba(217, 119, 6, 0.78)', stack: 'cost', yAxisID: 'y' },
                        { label: '水費 ($)', data: dWater, backgroundColor: 'rgba(37, 99, 235, 0.72)', stack: 'cost', yAxisID: 'y' },
                        { label: '瓦斯費 ($)', data: dGas, backgroundColor: 'rgba(234, 88, 12, 0.65)', stack: 'cost', yAxisID: 'y' },
                        { label: '用電度數 (度)', data: dElecDeg, type: 'line', borderColor: '#222e27', backgroundColor: '#222e27', tension: 0.25, borderWidth: 2, pointRadius: 3, yAxisID: 'y1' }
                    ]
                },
                options: {
                    responsive: true, maintainAspectRatio: false,
                    plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } },
                    scales: {
                        x: { stacked: true },
                        y: { stacked: true, beginAtZero: true, title: { display: true, text: '金額 (元)' } },
                        y1: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, title: { display: true, text: '用電度數 (度)' } }
                    }
                },
                plugins: [summerBandPlugin]
            });
        }

        // Chart 2: 跨年度三項支出比較圖
        const c2 = document.getElementById('sys18YearlyChart');
        if (c2) {
            destroyChart('yearly');
            const activeYears = Object.keys(ledger).map(Number).filter(y => y >= START_YEAR && y <= END_YEAR).sort((a, b) => a - b);
            const showYears = activeYears.length > 0 ? activeYears : [state.selectedYear - 1, state.selectedYear].filter(y => y >= START_YEAR);
            const ySums = showYears.map(y => summarizeYear(ledger, y));
            charts.yearly = new global.Chart(c2, {
                type: 'bar',
                data: {
                    labels: showYears.map(y => `${y}年`),
                    datasets: [
                        { label: '電費', data: ySums.map(x => Math.round(x.elecAmt)), backgroundColor: 'rgba(217, 119, 6, 0.80)', stack: 'y' },
                        { label: '水費', data: ySums.map(x => Math.round(x.waterAmt)), backgroundColor: 'rgba(37, 99, 235, 0.74)', stack: 'y' },
                        { label: '瓦斯費', data: ySums.map(x => Math.round(x.gasAmt)), backgroundColor: 'rgba(234, 88, 12, 0.68)', stack: 'y' }
                    ]
                },
                options: {
                    responsive: true, maintainAspectRatio: false,
                    plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } },
                    scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } }
                }
            });
        }

        // Chart 3: 99 年長期複利與節能投資回本曲線圖
        const c3 = document.getElementById('sys18LongTermChart');
        if (c3) {
            destroyChart('longTerm');
            const proj = compute99YearProjection();
            const sampled = proj.years.filter((_, idx) => idx === 0 || (idx + 1) % 5 === 0 || idx === proj.years.length - 1);
            const totalCapex = state.capexItems.reduce((a, x) => a + num(x.cost, 0), 0);
            const annualCapexSav = state.capexItems.reduce((a, x) => a + num(x.estAnnualSaving, 0), 0);
            charts.longTerm = new global.Chart(c3, {
                type: 'line',
                data: {
                    labels: sampled.map(r => `${r.year}年`),
                    datasets: [
                        { label: '99年累積公用事業支出（萬元）', data: sampled.map(r => Number((r.cumTotal / 10000).toFixed(1))), borderColor: '#c86f32', backgroundColor: 'rgba(200,111,50,0.12)', fill: true, tension: 0.25, borderWidth: 2.2 },
                        { label: '節能 CapEx 預估累計省費（萬元）', data: sampled.map(r => Number(((annualCapexSav * r.index) / 10000).toFixed(2))), borderColor: '#16a34a', backgroundColor: 'rgba(22,163,74,0.10)', fill: false, tension: 0.2, borderWidth: 2, borderDash: [5, 3] },
                        ...(totalCapex > 0 ? [{ label: `節能設備總投入 (${(totalCapex / 10000).toFixed(1)}萬)`, data: sampled.map(() => Number((totalCapex / 10000).toFixed(2))), borderColor: '#64748b', borderWidth: 1.5, borderDash: [3, 3], pointRadius: 0 }] : [])
                    ]
                },
                options: {
                    responsive: true, maintainAspectRatio: false,
                    plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } },
                    scales: { y: { beginAtZero: true, title: { display: true, text: '萬元' } } }
                }
            });
        }
    }

    // ==================== 頁籤 2：年度損益表（2025–2124）＋ CapEx 回本追蹤 ====================

    function renderPnlTab() {
        const { ledger } = buildMonthlyLedger(state.records, state.accountingMode);
        const baseSum = summarizeYear(ledger, state.baselineYear);
        const proj = compute99YearProjection();
        const projByYear = {};
        proj.years.forEach(p => { projByYear[p.year] = p; });

        document.querySelectorAll('[data-sys18-pnl-scope]').forEach(btn => {
            const act = btn.getAttribute('data-sys18-pnl-scope') === state.pnlScope;
            btn.className = act
                ? 'px-3 py-1 rounded-md text-xs font-bold bg-[#3b5245] text-white'
                : 'px-3 py-1 rounded-md text-xs font-bold bg-white text-[#5e7568] border border-[#d3ccc0] hover:bg-[#eef2ef]';
        });

        const tbody = document.getElementById('sys18PnlTbody');
        const pagerEl = document.getElementById('sys18PnlPager');
        if (tbody) {
            if (state.pnlScope === 'year') {
                if (pagerEl) pagerEl.innerHTML = '';
                const yMap = ledger[state.selectedYear] || {};
                const prevYMap = ledger[state.selectedYear - 1] || {};
                const baseYMap = ledger[state.baselineYear] || {};
                const monthlyBudget = Math.round((state.annualBudget || 36000) / 12);
                let cumSaveVsBase = 0;
                const rowsHtml = [];
                for (let m = 1; m <= 12; m++) {
                    const c = yMap[m] || { elecAmt: 0, elecUnits: 0, waterAmt: 0, waterUnits: 0, waterLeakCount: 0, gasAmt: 0, gasUnits: 0, gasLpgTanks: 0, total: 0, records: [] };
                    const p = prevYMap[m] || { total: 0 };
                    const b = baseYMap[m] || { total: 0 };
                    const budgetDiff = monthlyBudget - c.total;
                    const yoyDiff = p.total > 0 ? (c.total - p.total) : null;
                    if (b.total > 0 && c.total > 0) cumSaveVsBase += (b.total - c.total);

                    const recIds = c.records.map(r => r.id);
                    const allPushed = recIds.length > 0 && c.records.every(r => !!r.pushedToSys04At);
                    const pushCell = recIds.length === 0
                        ? '<span class="text-[10.5px] text-[#94a3b8]">—</span>'
                        : (allPushed
                            ? '<span class="px-2 py-0.5 rounded-full bg-[#dcfce7] text-[#166534] text-[10px] font-bold">✓ 已拋轉</span>'
                            : `<button type="button" onclick="AppUtility99.pushMonthToSys04(${state.selectedYear},${m})" class="px-2 py-0.5 rounded bg-[#e0f2fe] hover:bg-[#bae6fd] text-[#0369a1] border border-[#7dd3fc] text-[10.5px] font-bold">↗ 拋轉 SYS_04</button>`);

                    rowsHtml.push(`
                        <tr class="hover:bg-[#f5f3ee] ${m >= 6 && m <= 9 ? 'bg-[#fffbeb]/45' : ''}">
                            <td class="py-2 px-2.5 font-mono font-bold whitespace-nowrap">${state.selectedYear}-${String(m).padStart(2, '0')} ${m >= 6 && m <= 9 ? '<span class="text-[10px] text-[#b45309]">☀</span>' : ''}</td>
                            <td class="py-2 px-2 text-right font-mono leading-tight">
                                <div class="font-bold text-[#b45309]">${fmtMoney(c.elecAmt)}</div>
                                <div class="text-[10px] text-[#64748b]">${c.elecUnits > 0 ? `${Math.round(c.elecUnits)}度 · ${fmtUnitPrice(c.elecAmt / c.elecUnits)}` : '--'}</div>
                            </td>
                            <td class="py-2 px-2 text-right font-mono leading-tight">
                                <div class="font-bold text-[#1d4ed8]">${fmtMoney(c.waterAmt)}${c.waterLeakCount > 0 ? ' <span title="疑似漏水(>40%)">🚨</span>' : ''}</div>
                                <div class="text-[10px] text-[#64748b]">${c.waterUnits > 0 ? `${c.waterUnits.toFixed(1)}度 · ${fmtUnitPrice(c.waterAmt / c.waterUnits)}` : '--'}</div>
                            </td>
                            <td class="py-2 px-2 text-right font-mono leading-tight">
                                <div class="font-bold text-[#c2410c]">${fmtMoney(c.gasAmt)}</div>
                                <div class="text-[10px] text-[#64748b]">${c.gasUnits > 0 ? `${c.gasLpgTanks > 0 ? c.gasLpgTanks.toFixed(1) + '桶' : c.gasUnits.toFixed(1) + '度'} · ${fmtUnitPrice(c.gasAmt / c.gasUnits)}` : '--'}</div>
                            </td>
                            <td class="py-2 px-2 text-right font-mono font-black text-[#222e27]">${fmtMoney(c.total)}</td>
                            <td class="py-2 px-2 text-right font-mono text-[#5e7568]">${fmtMoney(monthlyBudget)}</td>
                            <td class="py-2 px-2 text-right font-mono font-bold ${budgetDiff >= 0 ? 'text-[#166534]' : 'text-[#b8334a]'}">${c.total > 0 ? fmtSignedMoney(budgetDiff) : '--'}</td>
                            <td class="py-2 px-2 text-right font-mono ${yoyDiff === null ? 'text-[#94a3b8]' : (yoyDiff <= 0 ? 'text-[#166534] font-bold' : 'text-[#b8334a] font-bold')}">${yoyDiff !== null ? fmtSignedMoney(yoyDiff) : '--'}</td>
                            <td class="py-2 px-2 text-right font-mono font-bold ${cumSaveVsBase >= 0 ? 'text-[#166534]' : 'text-[#b8334a]'}">${baseSum.total > 0 ? fmtSignedMoney(cumSaveVsBase) : '--'}</td>
                            <td class="py-2 px-2 text-center whitespace-nowrap">${pushCell}</td>
                        </tr>
                    `);
                }
                const yTot = summarizeYear(ledger, state.selectedYear);
                const yBudDiff = (state.annualBudget || 36000) - yTot.total;
                rowsHtml.push(`
                    <tr class="bg-[#eef2ef] font-bold border-t-2 border-[#3b5245]">
                        <td class="py-2 px-2.5 font-sans text-[#222e27]">${state.selectedYear} 年度合計</td>
                        <td class="py-2 px-2 text-right font-mono text-[#b45309]">${fmtMoney(yTot.elecAmt)}<div class="text-[10px] font-normal">${Math.round(yTot.elecUnits)}度</div></td>
                        <td class="py-2 px-2 text-right font-mono text-[#1d4ed8]">${fmtMoney(yTot.waterAmt)}<div class="text-[10px] font-normal">${yTot.waterUnits.toFixed(1)}度</div></td>
                        <td class="py-2 px-2 text-right font-mono text-[#c2410c]">${fmtMoney(yTot.gasAmt)}<div class="text-[10px] font-normal">${yTot.gasUnits.toFixed(1)}${yTot.gasLpgTanks > 0 ? '桶' : '度'}</div></td>
                        <td class="py-2 px-2 text-right font-mono text-[#222e27]">${fmtMoney(yTot.total)}</td>
                        <td class="py-2 px-2 text-right font-mono text-[#5e7568]">${fmtMoney(state.annualBudget)}</td>
                        <td class="py-2 px-2 text-right font-mono ${yBudDiff >= 0 ? 'text-[#166534]' : 'text-[#b8334a]'}">${fmtSignedMoney(yBudDiff)}</td>
                        <td class="py-2 px-2 text-right font-mono">${baseSum.total > 0 && state.selectedYear !== state.baselineYear ? fmtSignedMoney(yTot.total - baseSum.total) : '--'}</td>
                        <td class="py-2 px-2 text-right font-mono ${cumSaveVsBase >= 0 ? 'text-[#166534]' : 'text-[#b8334a]'}">${baseSum.total > 0 ? fmtSignedMoney(cumSaveVsBase) : '--'}</td>
                        <td class="py-2 px-2 text-center"><button type="button" onclick="AppUtility99.pushYearToSys04(${state.selectedYear})" class="px-2 py-0.5 rounded bg-[#3b5245] text-white text-[10px] font-bold hover:opacity-90">整年拋轉</button></td>
                    </tr>
                `);
                tbody.innerHTML = rowsHtml.join('');
            } else {
                // 99 年跨年度總表（2025–2124，每頁 20 年，共 5 頁；有實績採實績、未來年度自動以壓力測試推估對照）
                const pageSize = 20;
                const totalPages = Math.ceil((END_YEAR - START_YEAR + 1) / pageSize);
                state.pnlPage = Math.max(1, Math.min(totalPages, state.pnlPage || 1));
                const startY = START_YEAR + (state.pnlPage - 1) * pageSize;
                const endY = Math.min(END_YEAR, startY + pageSize - 1);

                let cumSave = 0;
                for (let y = START_YEAR; y < startY; y++) {
                    const ys = summarizeYear(ledger, y);
                    if (ys.total > 0 && baseSum.total > 0) cumSave += (baseSum.total - ys.total);
                }
                const rowsHtml = [];
                for (let y = startY; y <= endY; y++) {
                    const real = summarizeYear(ledger, y);
                    const isReal = real.total > 0;
                    const p = projByYear[y];
                    const eAmt = isReal ? real.elecAmt : (p ? p.elec : 0);
                    const wAmt = isReal ? real.waterAmt : (p ? p.water : 0);
                    const gAmt = isReal ? real.gasAmt : (p ? p.gas : 0);
                    const tot = isReal ? real.total : (p ? p.total : 0);
                    const prevReal = summarizeYear(ledger, y - 1);
                    const prevTot = prevReal.total > 0 ? prevReal.total : (projByYear[y - 1] ? projByYear[y - 1].total : 0);
                    const yoy = prevTot > 0 ? (tot - prevTot) : null;
                    if (isReal && baseSum.total > 0) cumSave += (baseSum.total - tot);
                    const budDiff = (state.annualBudget || 36000) - tot;
                    rowsHtml.push(`
                        <tr class="hover:bg-[#f5f3ee] ${isReal ? 'bg-white' : 'bg-[#faf8f5]/75 text-[#64748b]'}">
                            <td class="py-1.5 px-2.5 font-mono font-bold whitespace-nowrap">
                                <button type="button" onclick="AppUtility99.jumpToYearPnl(${y})" class="underline hover:text-[#c86f32]">${y}年</button>
                                <span class="ml-1 px-1.5 py-0.2 rounded text-[9.5px] ${isReal ? 'bg-[#dcfce7] text-[#166534]' : 'bg-[#f1f5f9] text-[#64748b]'}">${isReal ? '實績' : '推估'}</span>
                            </td>
                            <td class="py-1.5 px-2 text-right font-mono">${fmtMoney(eAmt)}${isReal ? `<div class="text-[9.5px] text-[#64748b]">${Math.round(real.elecUnits)}度</div>` : ''}</td>
                            <td class="py-1.5 px-2 text-right font-mono">${fmtMoney(wAmt)}${real.waterLeakCount > 0 ? ' 🚨' : ''}</td>
                            <td class="py-1.5 px-2 text-right font-mono">${fmtMoney(gAmt)}</td>
                            <td class="py-1.5 px-2 text-right font-mono font-bold text-[#222e27]">${fmtMoney(tot)}</td>
                            <td class="py-1.5 px-2 text-right font-mono">${fmtMoney(state.annualBudget)}</td>
                            <td class="py-1.5 px-2 text-right font-mono font-bold ${budDiff >= 0 ? 'text-[#166534]' : 'text-[#b8334a]'}">${fmtSignedMoney(budDiff)}</td>
                            <td class="py-1.5 px-2 text-right font-mono ${yoy === null ? '' : (yoy <= 0 ? 'text-[#166534]' : 'text-[#b8334a]')}">${yoy !== null ? fmtSignedMoney(yoy) : '--'}</td>
                            <td class="py-1.5 px-2 text-right font-mono font-bold ${cumSave >= 0 ? 'text-[#166534]' : 'text-[#b8334a]'}">${isReal && baseSum.total > 0 ? fmtSignedMoney(cumSave) : '—'}</td>
                            <td class="py-1.5 px-2 text-center">${isReal ? `<button type="button" onclick="AppUtility99.pushYearToSys04(${y})" class="px-2 py-0.5 rounded bg-[#e0f2fe] text-[#0369a1] text-[10px] font-bold">拋轉</button>` : '<span class="text-[10px] text-[#94a3b8]">推估</span>'}</td>
                        </tr>
                    `);
                }
                tbody.innerHTML = rowsHtml.join('');
                if (pagerEl) {
                    const btns = [];
                    for (let pg = 1; pg <= totalPages; pg++) {
                        const yA = START_YEAR + (pg - 1) * pageSize;
                        const yB = Math.min(END_YEAR, yA + pageSize - 1);
                        btns.push(`<button type="button" onclick="AppUtility99.setPnlPage(${pg})" class="px-2.5 py-1 rounded text-xs font-mono font-bold ${pg === state.pnlPage ? 'bg-[#3b5245] text-white' : 'bg-white border border-[#d3ccc0] text-[#5e7568] hover:bg-[#eef2ef]'}">${yA}–${yB}</button>`);
                    }
                    pagerEl.innerHTML = `<div class="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5e7568]"><span>共 100 年度（2025–2124，含實績與未來推估）</span><div class="flex flex-wrap gap-1">${btns.join('')}</div></div>`;
                }
            }
        }

        // 節能設備 CapEx 回本追蹤表
        renderCapexTable(ledger);
    }

    function renderCapexTable(ledger) {
        const tbody = document.getElementById('sys18CapexTbody');
        if (!tbody) return;
        const baseSum = summarizeYear(ledger, state.baselineYear);
        const curY = new Date().getFullYear();

        if (!state.capexItems || state.capexItems.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" class="py-4 text-center text-xs text-[#64748b]">尚未登錄節能設備 CapEx（例如變頻冷氣、節能熱水器、省水馬桶），點右上方新增即可自動追蹤回本進度。</td></tr>';
            return;
        }

        tbody.innerHTML = state.capexItems.map(item => {
            const startObj = parseIsoDate(item.startDate) || { y: curY, m: 1, d: 1 };
            // 計算自啟用年度以來對比基準年之實際累計節省（若尚未有實績差異則回退以預估年省費按年換算）
            let realSaved = 0;
            let realYears = 0;
            for (let y = Math.max(START_YEAR, startObj.y); y <= END_YEAR; y++) {
                const ys = summarizeYear(ledger, y);
                if (ys.total <= 0) continue;
                const baseCat = item.category === 'electricity' ? baseSum.elecAmt : (item.category === 'water' ? baseSum.waterAmt : (item.category === 'gas' ? baseSum.gasAmt : baseSum.total));
                const curCat = item.category === 'electricity' ? ys.elecAmt : (item.category === 'water' ? ys.waterAmt : (item.category === 'gas' ? ys.gasAmt : ys.total));
                if (baseCat > 0 && curCat > 0 && y > state.baselineYear) {
                    realSaved += Math.max(0, baseCat - curCat);
                    realYears++;
                }
            }
            const estAnnual = Math.max(0, num(item.estAnnualSaving, 0));
            const elapsedYrs = Math.max(0, (Date.now() - Date.parse(item.startDate || todayIso())) / (365.25 * 86400000));
            const displaySaved = realYears > 0 ? realSaved : Math.round(estAnnual * elapsedYrs);
            const annualRate = realYears > 0 ? (realSaved / realYears) : estAnnual;
            const cost = Math.max(1, num(item.cost, 0));
            const pct = Math.min(100, (displaySaved / cost) * 100);
            const rem = Math.max(0, cost - displaySaved);
            const etaYrs = annualRate > 0 ? (rem / annualRate) : null;
            const etaYearTxt = rem <= 0 ? '🏆 已完全回本' : (etaYrs !== null ? `約 ${Math.min(END_YEAR, Math.ceil(curY + etaYrs))} 年（剩 ${etaYrs.toFixed(1)} 年）` : '待填預估年省');
            const catLbl = { electricity: '⚡電費', water: '💧水費', gas: '🔥瓦斯', all: '🏠綜合' }[item.category] || '🏠綜合';
            return `
                <tr class="hover:bg-[#f5f3ee]">
                    <td class="py-2 px-2.5"><div class="font-bold text-[#222e27]">${esc(item.name)}</div><div class="text-[10.5px] text-[#64748b]">${esc(item.note || '')}</div></td>
                    <td class="py-2 px-2 text-center whitespace-nowrap"><span class="px-2 py-0.5 rounded-full bg-[#eef2ef] text-[10.5px] font-bold">${catLbl}</span></td>
                    <td class="py-2 px-2 font-mono text-center whitespace-nowrap">${esc(item.startDate || '--')}</td>
                    <td class="py-2 px-2 text-right font-mono font-bold text-[#222e27]">${fmtMoney(item.cost)}</td>
                    <td class="py-2 px-2 text-right font-mono text-[#166534] font-bold">${fmtMoney(displaySaved)}<div class="text-[10px] font-normal text-[#64748b]">${realYears > 0 ? `實績 ${realYears} 年` : `預估年省 ${fmtMoney(estAnnual)}`}</div></td>
                    <td class="py-2 px-2">
                        <div class="flex items-center justify-between text-[10.5px] font-mono mb-0.5"><span class="font-bold text-[#166534]">${pct.toFixed(1)}%</span><span class="text-[#5e7568]">${etaYearTxt}</span></div>
                        <div class="w-full h-2 rounded-full bg-[#e6e0d6] overflow-hidden"><div class="h-full rounded-full ${pct >= 100 ? 'bg-[#16a34a]' : 'bg-[#c86f32]'}" style="width:${pct.toFixed(1)}%;"></div></div>
                    </td>
                    <td class="py-2 px-2 text-center whitespace-nowrap">
                        <button type="button" onclick="AppUtility99.deleteCapex('${esc(item.id)}')" class="px-2 py-0.5 rounded bg-[#ffe4e6] text-[#b8334a] text-[10.5px] font-bold hover:opacity-85">刪除</button>
                    </td>
                </tr>
            `;
        }).join('');
    }

    // ==================== 頁籤 3：99 年壓力測試與長期規劃 ====================

    function renderStressTab() {
        const proj = compute99YearProjection();
        const st = state.stress || {};

        const syncVal = (id, v) => {
            const el = document.getElementById(id);
            if (el && document.activeElement !== el) el.value = v;
        };
        syncVal('sys18SliderElec', num(st.elecRatePct, 2.5));
        syncVal('sys18SliderWater', num(st.waterRatePct, 1.5));
        syncVal('sys18SliderGas', num(st.gasRatePct, 2.0));
        const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
        setTxt('sys18ValElec', `+${num(st.elecRatePct, 2.5).toFixed(1)}% / 年`);
        setTxt('sys18ValWater', `+${num(st.waterRatePct, 1.5).toFixed(1)}% / 年`);
        setTxt('sys18ValGas', `+${num(st.gasRatePct, 2.0).toFixed(1)}% / 年`);

        const baseInfo = document.getElementById('sys18StressBaselineInfo');
        if (baseInfo) {
            baseInfo.innerHTML = `
                <div class="flex flex-wrap items-center gap-3 text-xs">
                    <span class="font-bold text-[#222e27]">📐 物理用量基準（${proj.base.hasRealData ? `自動採近 ${proj.base.sampleYears.join('、')} 年實測月均` : '尚未登錄帳單，採標準家庭預設值'}）：</span>
                    <label class="inline-flex items-center gap-1 bg-white px-2.5 py-1 rounded-lg border border-[#d3ccc0]">
                        <span>⚡月均電</span>
                        <input type="number" step="10" min="0" value="${proj.base.elecDegMonthly}" onchange="AppUtility99.setStressOverride('overrideElecDegMonthly', this.value)" class="w-16 text-right font-mono font-bold text-[#b45309] outline-none">
                        <span>度</span>
                    </label>
                    <label class="inline-flex items-center gap-1 bg-white px-2.5 py-1 rounded-lg border border-[#d3ccc0]">
                        <span>💧月均水</span>
                        <input type="number" step="1" min="0" value="${proj.base.waterDegMonthly}" onchange="AppUtility99.setStressOverride('overrideWaterDegMonthly', this.value)" class="w-14 text-right font-mono font-bold text-[#1d4ed8] outline-none">
                        <span>度</span>
                    </label>
                    <label class="inline-flex items-center gap-1 bg-white px-2.5 py-1 rounded-lg border border-[#d3ccc0]">
                        <span>🔥月均瓦斯</span>
                        <input type="number" step="${proj.base.isLpgMode ? '0.1' : '1'}" min="0" value="${proj.base.gasUnitsMonthly}" onchange="AppUtility99.setStressOverride('overrideGasUnitsMonthly', this.value)" class="w-14 text-right font-mono font-bold text-[#c2410c] outline-none">
                        <span>${proj.base.isLpgMode ? '桶' : '度'}</span>
                    </label>
                    <button type="button" onclick="AppUtility99.resetStressOverrides()" class="px-2 py-1 rounded bg-[#eef2ef] hover:bg-[#dfe5e1] text-[#3b5245] font-bold text-[11px]">還原實測基準</button>
                </div>
            `;
        }

        const cardsEl = document.getElementById('sys18StressMilestones');
        if (cardsEl) {
            cardsEl.innerHTML = [10, 20, 30, 50, 99].map(horizon => {
                const m = proj.milestones[horizon];
                if (!m) return '';
                const ePct = m.cumTotal > 0 ? ((m.cumElec / m.cumTotal) * 100).toFixed(0) : 0;
                const wPct = m.cumTotal > 0 ? ((m.cumWater / m.cumTotal) * 100).toFixed(0) : 0;
                const gPct = m.cumTotal > 0 ? ((m.cumGas / m.cumTotal) * 100).toFixed(0) : 0;
                return `
                    <div class="bg-[#faf8f5] rounded-xl border ${horizon === 99 ? 'border-[#c86f32] bg-[#fcf3eb]/70' : 'border-[#d3ccc0]'} p-3.5 shadow-sm space-y-1">
                        <div class="flex items-center justify-between text-xs font-bold text-[#5e7568]">
                            <span>未來 ${horizon} 年</span>
                            <span class="font-mono text-[10.5px]">至 ${m.year} 年</span>
                        </div>
                        <div class="text-xl font-black font-mono text-[#222e27] tabular-nums">${(m.cumTotal / 10000).toFixed(1)} <span class="text-xs font-normal">萬元</span></div>
                        <div class="text-[11px] font-mono text-[#c86f32] font-bold">均月負擔 ${fmtMoney(m.avgMonthly)} / 月</div>
                        <div class="text-[10px] text-[#64748b] font-mono">電 ${ePct}% · 水 ${wPct}% · 瓦 ${gPct}%</div>
                    </div>
                `;
            }).join('');
        }

        if (typeof global.Chart === 'function') {
            const c = document.getElementById('sys18StressChart');
            if (c) {
                destroyChart('stress');
                const sampled = proj.years.filter((_, idx) => idx === 0 || (idx + 1) % 5 === 0 || idx === proj.years.length - 1);
                charts.stress = new global.Chart(c, {
                    type: 'bar',
                    data: {
                        labels: sampled.map(r => `${r.year}年`),
                        datasets: [
                            { label: '年度電費 ($)', data: sampled.map(r => r.elec), backgroundColor: 'rgba(217,119,6,0.8)', stack: 's' },
                            { label: '年度水費 ($)', data: sampled.map(r => r.water), backgroundColor: 'rgba(37,99,235,0.72)', stack: 's' },
                            { label: '年度瓦斯費 ($)', data: sampled.map(r => r.gas), backgroundColor: 'rgba(234,88,12,0.68)', stack: 's' }
                        ]
                    },
                    options: {
                        responsive: true, maintainAspectRatio: false,
                        plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } },
                        scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, title: { display: true, text: '當年支出 (元)' } } }
                    }
                });
            }
        }
    }

    // ==================== 頁籤 4：全階段帳單匯入與管理中心 ====================

    function updateManualLivePreview() {
        const type = document.getElementById('sys18FormType')?.value || 'electricity';
        const gasSub = document.getElementById('sys18FormGasSub')?.value || 'natural';
        const pStart = document.getElementById('sys18FormStart')?.value || todayIso();
        const pEnd = document.getElementById('sys18FormEnd')?.value || todayIso();
        const bm = Number(document.getElementById('sys18FormMonths')?.value || 2);
        const units = Number(document.getElementById('sys18FormUnits')?.value || 0);
        const lpgKg = Number(document.getElementById('sys18FormLpgKg')?.value || 20);

        const gasSubWrap = document.getElementById('sys18FormGasSubWrap');
        const lpgKgWrap = document.getElementById('sys18FormLpgKgWrap');
        if (gasSubWrap) gasSubWrap.classList.toggle('hidden', type !== 'gas');
        if (lpgKgWrap) lpgKgWrap.classList.toggle('hidden', !(type === 'gas' && gasSub === 'lpg'));

        const box = document.getElementById('sys18ManualEstimateBox');
        if (!box) return;
        let est = null;
        if (type === 'electricity') {
            est = calcElectricityEstimate(units, pStart, pEnd, bm);
            box.innerHTML = `⚡ 依當時費率 <strong>${esc(est.versionId)}</strong>（${est.summerRatio > 0 ? `夏月佔 ${(est.summerRatio * 100).toFixed(0)}%` : '非夏月'}）試算：約 <strong class="font-mono text-[#b45309]">${fmtMoney(est.total)}</strong>（均價 ${fmtUnitPrice(est.avgUnit)}/度） <button type="button" onclick="AppUtility99.fillManualAmount(${est.total}, 0)" class="ml-2 px-2 py-0.5 rounded bg-[#ffedd5] text-[#c2410c] font-bold text-[11px]">套用試算金額</button>`;
        } else if (type === 'water') {
            est = calcWaterEstimate(units, pEnd, bm);
            box.innerHTML = `💧 依 <strong>${esc(est.versionId)}</strong>（基本費 $${est.basicFee}＋用水費 $${est.usageFee}＋代徵 $${est.surchargeFee}）試算：約 <strong class="font-mono text-[#1d4ed8]">${fmtMoney(est.total)}</strong> <button type="button" onclick="AppUtility99.fillManualAmount(${est.total}, ${est.basicFee})" class="ml-2 px-2 py-0.5 rounded bg-[#dbeafe] text-[#1d4ed8] font-bold text-[11px]">套用試算金額</button>`;
        } else {
            est = calcGasEstimate(units, gasSub, bm, lpgKg);
            box.innerHTML = `🔥 依 <strong>${esc(est.versionId)}</strong> 試算：約 <strong class="font-mono text-[#c2410c]">${fmtMoney(est.total)}</strong>${est.basicFee > 0 ? `（含基本費 $${est.basicFee}）` : ''} <button type="button" onclick="AppUtility99.fillManualAmount(${est.total}, ${est.basicFee})" class="ml-2 px-2 py-0.5 rounded bg-[#ffedd5] text-[#c2410c] font-bold text-[11px]">套用試算金額</button>`;
        }
    }

    function renderPendingPreviewTable() {
        const wrap = document.getElementById('sys18PendingPreviewWrap');
        const tbody = document.getElementById('sys18PendingPreviewTbody');
        const cntEl = document.getElementById('sys18PendingCount');
        if (!wrap || !tbody) return;
        if (pendingPreviewRows.length === 0) {
            wrap.classList.add('hidden');
            return;
        }
        wrap.classList.remove('hidden');
        if (cntEl) cntEl.textContent = String(pendingPreviewRows.length);

        tbody.innerHTML = pendingPreviewRows.map((r, idx) => `
            <tr class="hover:bg-[#fffbeb]/60">
                <td class="py-1.5 px-2 text-center"><input type="checkbox" ${r.selected ? 'checked' : ''} onchange="AppUtility99.togglePreviewRow(${idx}, this.checked)"></td>
                <td class="py-1.5 px-2 font-bold">${r.type === 'electricity' ? '⚡電費' : (r.type === 'water' ? '💧水費' : (r.gasSubType === 'lpg' ? '🛢桶裝瓦斯' : '🔥天然氣'))}</td>
                <td class="py-1.5 px-2 font-mono text-[11px]">${esc(r.periodStart)} ～ ${esc(r.periodEnd)}</td>
                <td class="py-1.5 px-2 font-mono text-[11px]">${esc(r.payDate)}</td>
                <td class="py-1.5 px-2 text-right font-mono">${r.units}${r.gasSubType === 'lpg' ? `桶(${r.lpgKg}kg)` : '度'}</td>
                <td class="py-1.5 px-2 text-right font-mono font-bold text-[#c2410c]">${fmtMoney(r.amount)}</td>
                <td class="py-1.5 px-2 text-xs text-[#5e7568]">${esc(r.note || '')}</td>
                <td class="py-1.5 px-2 text-center"><button type="button" onclick="AppUtility99.removePreviewRow(${idx})" class="text-[#b8334a] font-bold text-xs">✕</button></td>
            </tr>
        `).join('');
    }

    function renderRecordsManagementTable() {
        const tbody = document.getElementById('sys18RecordsTbody');
        if (!tbody) return;
        const intel = analyzeRecordsIntelligence(state.records);
        const q = String(filterState.query || '').trim().toLowerCase();
        const filtered = state.records.filter(r => {
            if (filterState.type !== 'all' && r.type !== filterState.type) return false;
            if (filterState.year !== 'all' && !String(r.payDate || r.periodEnd || '').startsWith(filterState.year)) return false;
            if (q && !`${r.type} ${r.periodStart} ${r.periodEnd} ${r.payDate} ${r.note || ''}`.toLowerCase().includes(q)) return false;
            return true;
        }).sort((a, b) => String(b.payDate || b.periodEnd || '').localeCompare(String(a.payDate || a.periodEnd || '')));

        const cntBadge = document.getElementById('sys18RecordsTotalBadge');
        if (cntBadge) cntBadge.textContent = `顯示 ${filtered.length} / 共 ${state.records.length} 筆`;

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" class="py-6 text-center text-xs text-[#64748b]">尚無符合條件之水電瓦斯帳單紀錄；可於上方手動登錄、貼上文字／CSV，或點頂部「載入示範帳單」體驗。</td></tr>';
            return;
        }

        tbody.innerHTML = filtered.map(r => {
            const leak = intel.leakMap[r.id];
            const lpgSt = intel.lpgStatsMap[r.id];
            const typeBadge = r.type === 'electricity'
                ? '<span class="px-2 py-0.5 rounded-full bg-[#fef3c7] text-[#92400e] text-[10.5px] font-bold">⚡ 電費</span>'
                : (r.type === 'water'
                    ? '<span class="px-2 py-0.5 rounded-full bg-[#dbeafe] text-[#1d4ed8] text-[10.5px] font-bold">💧 水費</span>'
                    : (r.gasSubType === 'lpg'
                        ? '<span class="px-2 py-0.5 rounded-full bg-[#ffedd5] text-[#c2410c] text-[10.5px] font-bold">🛢 桶裝</span>'
                        : '<span class="px-2 py-0.5 rounded-full bg-[#ffedd5] text-[#c2410c] text-[10.5px] font-bold">🔥 天然氣</span>'));
            const unitStr = r.type === 'gas' && r.gasSubType === 'lpg'
                ? `${num(r.units, 1)} 桶 (${num(r.lpgKg, 20)}kg)${lpgSt ? `<div class="text-[10px] text-[#c2410c]">撐 ${lpgSt.daysLasted} 天 · 月均 $${lpgSt.equivMonthlyCost}</div>` : ''}`
                : `${num(r.units, 0)} 度${num(r.units, 0) > 0 ? `<div class="text-[10px] text-[#64748b]">${fmtUnitPrice(num(r.amount, 0) / num(r.units, 1))}/度</div>` : ''}`;
            const alertHtml = leak
                ? `<div class="text-[10px] font-bold text-[#b8334a]">🚨 較${esc(leak.refLabel)}暴增 +${leak.surgePct}%</div>`
                : '';
            const sys04Cell = r.pushedToSys04At
                ? `<span class="px-1.5 py-0.5 rounded bg-[#dcfce7] text-[#166534] text-[10px] font-bold">✓ 已拋轉</span>`
                : `<button type="button" onclick="AppUtility99.pushSingleToSys04('${esc(r.id)}')" class="px-1.5 py-0.5 rounded bg-[#e0f2fe] hover:bg-[#bae6fd] text-[#0369a1] text-[10px] font-bold">↗ 拋轉</button>`;
            return `
                <tr class="hover:bg-[#f5f3ee] ${leak ? 'bg-[#fff1f2]/65' : ''}">
                    <td class="py-1.5 px-2 whitespace-nowrap">${typeBadge}</td>
                    <td class="py-1.5 px-2 font-mono text-[11px] whitespace-nowrap">${esc(r.periodStart || '--')} ～ ${esc(r.periodEnd || '--')}</td>
                    <td class="py-1.5 px-2 font-mono text-[11px] whitespace-nowrap">${esc(r.payDate || '--')}</td>
                    <td class="py-1.5 px-2 text-center font-mono text-[11px]">${num(r.billingMonths, 2)} 個月</td>
                    <td class="py-1.5 px-2 text-right font-mono">${unitStr}${alertHtml}</td>
                    <td class="py-1.5 px-2 text-right font-mono font-bold text-[#222e27]">${fmtMoney(r.amount)}</td>
                    <td class="py-1.5 px-2 text-xs text-[#5e7568] max-w-[180px] truncate" title="${esc(r.note || '')}">${esc(r.note || '—')}</td>
                    <td class="py-1.5 px-2 text-center whitespace-nowrap">${sys04Cell}</td>
                    <td class="py-1.5 px-2 text-center whitespace-nowrap space-x-1">
                        <button type="button" onclick="AppUtility99.editRecord('${esc(r.id)}')" class="px-1.5 py-0.5 rounded bg-[#eef2ef] hover:bg-[#dfe5e1] text-[#3b5245] text-[10.5px] font-bold">編輯</button>
                        <button type="button" onclick="AppUtility99.deleteRecord('${esc(r.id)}')" class="px-1.5 py-0.5 rounded bg-[#ffe4e6] hover:bg-[#fecdd3] text-[#b8334a] text-[10.5px] font-bold">刪</button>
                    </td>
                </tr>
            `;
        }).join('');
    }

    function renderImportTab() {
        const keyInput = document.getElementById('sys18GeminiKeyInput');
        if (keyInput && document.activeElement !== keyInput) {
            keyInput.value = getLocalGeminiKey();
        }
        const keyBadge = document.getElementById('sys18GeminiKeyStatus');
        if (keyBadge) {
            keyBadge.textContent = getLocalGeminiKey() ? '✓ 已儲存本機 Key（僅限此瀏覽器，絕不匯出）' : '尚未設定（純本機 BYOK，不經由任何伺服器）';
        }
        const gasBox = document.getElementById('sys18GasCodePreview');
        if (gasBox && !gasBox.value) gasBox.value = GAS_BRIDGE_TEMPLATE;
        updateManualLivePreview();
        renderPendingPreviewTable();
        renderRecordsManagementTable();
    }

    function renderAll() {
        renderRateStatusBar();
        syncControlBar();
        if (state.activeTab === 'dashboard') renderDashboardTab();
        else if (state.activeTab === 'pnl') renderPnlTab();
        else if (state.activeTab === 'stress') renderStressTab();
        else if (state.activeTab === 'import') renderImportTab();
    }

    // ==================== 個人費率自訂覆寫 Modal（無 backdrop-filter blur） ====================

    function openRatesModal() {
        const modal = document.getElementById('sys18RatesModal');
        if (!modal) return;
        const ur = state.userRates || {};
        const counties = Object.keys((ratesDb.gas && ratesDb.gas.lpg && ratesDb.gas.lpg.counties) || DEFAULT_RATES_FALLBACK.gas.lpg.counties);
        const cSel = document.getElementById('sys18RateCounty');
        if (cSel) {
            cSel.innerHTML = counties.map(c => `<option value="${esc(c)}" ${ur.county === c ? 'selected' : ''}>${esc(c)}（20kg 均價 $${ratesDb.gas.lpg.counties[c]}）</option>`).join('');
        }
        document.getElementById('sys18RateWaterProv').value = ur.waterProvider || 'twc';
        document.getElementById('sys18RateWaterMm').value = String(ur.waterMeterMm || '20');
        document.getElementById('sys18RateWaterGarbage').checked = ur.includeGarbageFee !== false;
        document.getElementById('sys18RateWaterSewerage').checked = ur.includeSewerageFee !== false;
        document.getElementById('sys18RateGasMode').value = ur.gasMode || 'natural';
        document.getElementById('sys18RateNgPerDeg').value = ur.ngRatePerDeg !== null && ur.ngRatePerDeg !== '' ? ur.ngRatePerDeg : '';
        document.getElementById('sys18RateNgMeter').value = ur.ngMeterType || 'microcomputer';
        document.getElementById('sys18RateNgBasic').value = ur.ngBasicFeeMonthly !== null && ur.ngBasicFeeMonthly !== '' ? ur.ngBasicFeeMonthly : '';
        document.getElementById('sys18RateLpgKg').value = String(ur.lpgStandardKg || 20);
        document.getElementById('sys18RateLpgCustom').value = ur.lpgCustomPrice !== null && ur.lpgCustomPrice !== '' ? ur.lpgCustomPrice : '';
        modal.classList.remove('hidden');
    }

    function closeRatesModal() {
        const modal = document.getElementById('sys18RatesModal');
        if (modal) modal.classList.add('hidden');
    }

    async function saveRatesModal() {
        const optNum = (id) => {
            const v = (document.getElementById(id)?.value || '').trim();
            return v === '' ? null : Number(v);
        };
        state.userRates = {
            county: document.getElementById('sys18RateCounty')?.value || '臺北市',
            waterProvider: document.getElementById('sys18RateWaterProv')?.value || 'twc',
            waterMeterMm: document.getElementById('sys18RateWaterMm')?.value || '20',
            includeGarbageFee: !!document.getElementById('sys18RateWaterGarbage')?.checked,
            includeSewerageFee: !!document.getElementById('sys18RateWaterSewerage')?.checked,
            gasMode: document.getElementById('sys18RateGasMode')?.value || 'natural',
            ngRatePerDeg: optNum('sys18RateNgPerDeg'),
            ngMeterType: document.getElementById('sys18RateNgMeter')?.value || 'microcomputer',
            ngBasicFeeMonthly: optNum('sys18RateNgBasic'),
            lpgStandardKg: Number(document.getElementById('sys18RateLpgKg')?.value || 20),
            lpgCustomPrice: optNum('sys18RateLpgCustom')
        };
        await saveState();
        closeRatesModal();
        renderAll();
        showToast('✅ 已儲存個人費率覆寫設定（永不被全站費率更新蓋掉）', 'ok');
    }

    // ==================== 互動事件與 API ====================

    function bindImageDropAndPaste() {
        const dropZone = document.getElementById('sys18ImageDropZone');
        const fileIn = document.getElementById('sys18BillImageInput');
        const handleFile = (file) => {
            if (!file || !file.type.startsWith('image/')) return;
            visionImageMime = file.type || 'image/jpeg';
            const reader = new FileReader();
            reader.onload = () => {
                const dataUrl = String(reader.result || '');
                const commaIdx = dataUrl.indexOf(',');
                visionImageBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
                const prevImg = document.getElementById('sys18VisionPreviewImg');
                const prevWrap = document.getElementById('sys18VisionPreviewWrap');
                if (prevImg) prevImg.src = dataUrl;
                if (prevWrap) prevWrap.classList.remove('hidden');
                showToast(`已載入帳單圖片（${file.name || '剪貼簿圖片'}），可按 Gemini 辨識`, 'info');
            };
            reader.readAsDataURL(file);
        };
        if (fileIn) fileIn.addEventListener('change', (e) => handleFile(e.target.files && e.target.files[0]));
        if (dropZone) {
            dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('border-[#c86f32]'); });
            dropZone.addEventListener('dragleave', () => dropZone.classList.remove('border-[#c86f32]'));
            dropZone.addEventListener('drop', (e) => {
                e.preventDefault();
                dropZone.classList.remove('border-[#c86f32]');
                handleFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
            });
        }
        document.addEventListener('paste', (e) => {
            if (state.activeTab !== 'import') return;
            const items = (e.clipboardData && e.clipboardData.items) || [];
            for (const it of items) {
                if (it.type && it.type.startsWith('image/')) {
                    handleFile(it.getAsFile());
                    break;
                }
            }
        });
    }

    const AppUtility99 = {
        async init() {
            await loadState();
            await fetchRatesDb(false);
            bindImageDropAndPaste();
            // 初始化手動表單預設日期
            const td = todayIso();
            const fEnd = document.getElementById('sys18FormEnd');
            const fPay = document.getElementById('sys18FormPay');
            const fStart = document.getElementById('sys18FormStart');
            if (fEnd && !fEnd.value) fEnd.value = td;
            if (fPay && !fPay.value) fPay.value = td;
            if (fStart && !fStart.value) fStart.value = td.slice(0, 7) + '-01';
            renderAll();
        },
        async checkLatestRates() {
            await fetchRatesDb(true);
            renderAll();
        },
        openRatesModal,
        closeRatesModal,
        saveRatesModal,
        loadSampleData,
        setTab(tab) {
            if (!['dashboard', 'pnl', 'stress', 'import'].includes(tab)) return;
            state.activeTab = tab;
            saveState();
            renderAll();
        },
        setAccountingMode(mode) {
            state.accountingMode = mode === 'cash' ? 'cash' : 'accrual';
            saveState();
            renderAll();
        },
        setSelectedYear(y) {
            const yr = Math.min(END_YEAR, Math.max(START_YEAR, Number(y) || START_YEAR));
            state.selectedYear = yr;
            saveState();
            renderAll();
        },
        setBaselineYear(y) {
            state.baselineYear = Math.min(END_YEAR, Math.max(START_YEAR, Number(y) || START_YEAR));
            saveState();
            renderAll();
        },
        setAnnualBudget(v) {
            state.annualBudget = Math.max(0, Math.round(num(v, 36000)));
            saveState();
            renderAll();
        },
        setPnlScope(scope) {
            state.pnlScope = scope === '99yr' ? '99yr' : 'year';
            saveState();
            renderPnlTab();
        },
        setPnlPage(pg) {
            state.pnlPage = Math.max(1, Number(pg) || 1);
            renderPnlTab();
        },
        jumpToYearPnl(y) {
            state.selectedYear = y;
            state.pnlScope = 'year';
            saveState();
            renderAll();
        },
        setStressRate(field, val) {
            state.stress[field] = Number(val);
            saveState();
            renderStressTab();
        },
        setStressOverride(field, val) {
            state.stress[field] = String(val).trim() === '' ? null : Number(val);
            saveState();
            renderStressTab();
        },
        resetStressOverrides() {
            state.stress.overrideElecDegMonthly = null;
            state.stress.overrideWaterDegMonthly = null;
            state.stress.overrideGasUnitsMonthly = null;
            saveState();
            renderStressTab();
            showToast('已還原為實測物理用量基準', 'info');
        },
        updateManualLivePreview,
        fillManualAmount(amt, basic) {
            const aEl = document.getElementById('sys18FormAmount');
            const bEl = document.getElementById('sys18FormBasic');
            if (aEl) aEl.value = String(Math.round(amt));
            if (bEl) bEl.value = String(Math.round(basic || 0));
        },
        async submitManualBill(ev) {
            if (ev) ev.preventDefault();
            const type = document.getElementById('sys18FormType').value;
            const gasSubType = type === 'gas' ? document.getElementById('sys18FormGasSub').value : '';
            const periodStart = document.getElementById('sys18FormStart').value || todayIso();
            const periodEnd = document.getElementById('sys18FormEnd').value || periodStart;
            const payDate = document.getElementById('sys18FormPay').value || periodEnd;
            const billingMonths = Math.max(1, Math.min(2, Number(document.getElementById('sys18FormMonths').value || 2)));
            const units = Math.max(0, Number(document.getElementById('sys18FormUnits').value || 0));
            const lpgKg = gasSubType === 'lpg' ? Math.max(1, Number(document.getElementById('sys18FormLpgKg').value || 20)) : 0;
            const amount = Math.max(0, Math.round(Number(document.getElementById('sys18FormAmount').value || 0)));
            const basicFee = Math.max(0, Math.round(Number(document.getElementById('sys18FormBasic').value || 0)));
            const note = (document.getElementById('sys18FormNote').value || '').trim();

            if (amount <= 0) {
                showToast('請輸入大於 0 的實付金額', 'warn');
                return;
            }
            const verId = type === 'electricity'
                ? (pickRateVersion(ratesDb.electricity, periodEnd)?.versionId || 'TPC')
                : (type === 'water'
                    ? (pickRateVersion(ratesDb.water[state.userRates.waterProvider || 'twc'], periodEnd)?.versionId || 'TWC')
                    : (gasSubType === 'lpg' ? `LPG-${ratesDb.gas.lpg.dataMonth}` : (ratesDb.gas.natural.versionId || 'CPC-NG')));

            if (editingRecordId) {
                const idx = state.records.findIndex(r => r.id === editingRecordId);
                if (idx >= 0) {
                    state.records[idx] = Object.assign({}, state.records[idx], {
                        type, gasSubType, periodStart, periodEnd, payDate, billingMonths, units, lpgKg, amount, basicFee, rateVersionId: verId, note
                    });
                }
                editingRecordId = null;
                const sb = document.getElementById('sys18FormSubmitBtn');
                if (sb) sb.textContent = '💾 新增此筆帳單';
                showToast('✅ 已更新帳單紀錄', 'ok');
            } else {
                state.records.push({
                    id: genId('u'), type, gasSubType, periodStart, periodEnd, payDate, billingMonths,
                    units, lpgKg, amount, basicFee, rateVersionId: verId, note, pushedToSys04At: null
                });
                showToast('✅ 已新增帳單紀錄', 'ok');
            }
            document.getElementById('sys18FormAmount').value = '';
            document.getElementById('sys18FormNote').value = '';
            await saveState();
            renderAll();
        },
        editRecord(id) {
            const r = state.records.find(x => x.id === id);
            if (!r) return;
            editingRecordId = id;
            state.activeTab = 'import';
            renderAll();
            document.getElementById('sys18FormType').value = r.type;
            if (r.type === 'gas') document.getElementById('sys18FormGasSub').value = r.gasSubType || 'natural';
            document.getElementById('sys18FormStart').value = r.periodStart || '';
            document.getElementById('sys18FormEnd').value = r.periodEnd || '';
            document.getElementById('sys18FormPay').value = r.payDate || '';
            document.getElementById('sys18FormMonths').value = String(r.billingMonths || 2);
            document.getElementById('sys18FormUnits').value = String(r.units || 0);
            document.getElementById('sys18FormLpgKg').value = String(r.lpgKg || 20);
            document.getElementById('sys18FormAmount').value = String(r.amount || 0);
            document.getElementById('sys18FormBasic').value = String(r.basicFee || 0);
            document.getElementById('sys18FormNote').value = r.note || '';
            const sb = document.getElementById('sys18FormSubmitBtn');
            if (sb) sb.textContent = '✅ 儲存修改';
            updateManualLivePreview();
            document.getElementById('sys18ManualFormCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        },
        async deleteRecord(id) {
            if (!confirm('確定刪除此筆水電瓦斯帳單？')) return;
            state.records = state.records.filter(r => r.id !== id);
            await saveState();
            renderAll();
            showToast('已刪除該筆帳單', 'info');
        },
        parseBatchText() {
            const txt = document.getElementById('sys18BatchTextInput')?.value || '';
            const rows = parsePastedTextOrCsv(txt);
            if (rows.length === 0) {
                showToast('未能從貼上內容解析出有效帳單（請確認含金額／度數或標準 JSON/CSV）', 'warn');
                return;
            }
            pendingPreviewRows = pendingPreviewRows.concat(rows);
            renderPendingPreviewTable();
            showToast(`✅ 解析成功 ${rows.length} 筆，請於預覽表核對後再點寫入！`, 'ok');
        },
        togglePreviewRow(idx, checked) {
            if (pendingPreviewRows[idx]) pendingPreviewRows[idx].selected = !!checked;
        },
        removePreviewRow(idx) {
            pendingPreviewRows.splice(idx, 1);
            renderPendingPreviewTable();
        },
        clearPreviewRows() {
            pendingPreviewRows = [];
            renderPendingPreviewTable();
        },
        async commitPreviewRows() {
            const picked = pendingPreviewRows.filter(r => r.selected);
            if (picked.length === 0) {
                showToast('請至少勾選 1 筆待核對帳單', 'warn');
                return;
            }
            picked.forEach(r => {
                const verId = r.type === 'electricity'
                    ? (pickRateVersion(ratesDb.electricity, r.periodEnd)?.versionId || 'TPC')
                    : (r.type === 'water'
                        ? (pickRateVersion(ratesDb.water[state.userRates.waterProvider || 'twc'], r.periodEnd)?.versionId || 'TWC')
                        : (r.gasSubType === 'lpg' ? `LPG-${ratesDb.gas.lpg.dataMonth}` : (ratesDb.gas.natural.versionId || 'CPC-NG')));
                state.records.push({
                    id: genId('u'),
                    type: r.type, gasSubType: r.gasSubType, periodStart: r.periodStart, periodEnd: r.periodEnd,
                    payDate: r.payDate, billingMonths: r.billingMonths, units: r.units, lpgKg: r.lpgKg,
                    amount: r.amount, basicFee: r.basicFee, rateVersionId: verId, note: r.note, pushedToSys04At: null
                });
            });
            pendingPreviewRows = [];
            await saveState();
            renderAll();
            showToast(`✅ 已核對寫入 ${picked.length} 筆帳單！`, 'ok');
        },
        saveLocalGeminiKey() {
            const val = document.getElementById('sys18GeminiKeyInput')?.value || '';
            setLocalGeminiKey(val);
            renderImportTab();
            showToast(val.trim() ? '✅ 已於本機瀏覽器儲存 Gemini API Key（不寫入雲端與匯出檔）' : '已清除本機 Gemini API Key', 'ok');
        },
        clearLocalGeminiKey() {
            setLocalGeminiKey('');
            const el = document.getElementById('sys18GeminiKeyInput');
            if (el) el.value = '';
            renderImportTab();
            showToast('已清除本機 Gemini API Key', 'info');
        },
        runGeminiVisionOcr,
        async copyAiBillPrompt() {
            try {
                await navigator.clipboard.writeText(AI_BILL_PROMPT);
                showToast('✅ 已複製帳單轉 JSON 提示詞，可貼給任意 AI 辨識後再貼回匯入', 'ok');
            } catch (_) {
                showToast('複製失敗，請手動選取複製', 'warn');
            }
        },
        async copyGasTemplate() {
            try {
                await navigator.clipboard.writeText(GAS_BRIDGE_TEMPLATE);
                showToast('✅ 已複製個人 Gmail→Drive Google Apps Script (Code.gs) 範本', 'ok');
            } catch (_) {
                showToast('複製失敗，請手動選取複製', 'warn');
            }
        },
        loadPendingBillsFromGDrive,
        async addCapex(ev) {
            if (ev) ev.preventDefault();
            const name = (document.getElementById('sys18CapexName')?.value || '').trim();
            const category = document.getElementById('sys18CapexCat')?.value || 'electricity';
            const cost = Math.max(0, Math.round(Number(document.getElementById('sys18CapexCost')?.value || 0)));
            const startDate = document.getElementById('sys18CapexDate')?.value || todayIso();
            const estAnnualSaving = Math.max(0, Math.round(Number(document.getElementById('sys18CapexSave')?.value || 0)));
            const note = (document.getElementById('sys18CapexNote')?.value || '').trim();
            if (!name || cost <= 0) {
                showToast('請填寫設備名稱與投入金額', 'warn');
                return;
            }
            state.capexItems.push({ id: genId('cx'), name, category, cost, startDate, estAnnualSaving, note });
            ['sys18CapexName', 'sys18CapexCost', 'sys18CapexSave', 'sys18CapexNote'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = '';
            });
            await saveState();
            renderAll();
            showToast('✅ 已新增節能設備 CapEx 追蹤項目', 'ok');
        },
        async deleteCapex(id) {
            state.capexItems = state.capexItems.filter(x => x.id !== id);
            await saveState();
            renderAll();
        },
        setFilter(field, val) {
            filterState[field] = val;
            renderRecordsManagementTable();
        },
        pushSingleToSys04(id) {
            pushRecordsToSys04([id]);
        },
        pushMonthToSys04(year, month) {
            const { ledger } = buildMonthlyLedger(state.records, state.accountingMode);
            const cell = ledger[year] && ledger[year][month];
            if (!cell || !cell.records.length) {
                showToast('該月份沒有帳單可拋轉', 'warn');
                return;
            }
            pushRecordsToSys04(cell.records.map(r => r.id));
        },
        pushYearToSys04(year) {
            const ids = state.records
                .filter(r => String(r.payDate || r.periodEnd || '').startsWith(String(year)))
                .map(r => r.id);
            pushRecordsToSys04(ids);
        },
        exportJson() {
            // 嚴格隔離：絕不包含本機 BYOK Gemini API Key
            const cleanExport = JSON.parse(JSON.stringify(state));
            delete cleanExport.geminiApiKey;
            cleanExport.exportedAt = new Date().toISOString();
            const blob = new Blob([JSON.stringify(cleanExport, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `FlowSystem_SYS18_Utility99yr_${todayIso()}.json`;
            a.click();
            URL.revokeObjectURL(url);
            showToast('✅ 已匯出 SYS_18 備份 JSON（不含本機 API Key）', 'ok');
        },
        importJson(ev) {
            const file = ev.target && ev.target.files && ev.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = async () => {
                try {
                    const parsed = JSON.parse(String(reader.result || '{}'));
                    if (!parsed || !Array.isArray(parsed.records)) throw new Error('JSON 缺少 records 陣列');
                    delete parsed.geminiApiKey;
                    const def = createDefaultState();
                    state = Object.assign({}, def, parsed, {
                        userRates: Object.assign({}, def.userRates, parsed.userRates || {}),
                        stress: Object.assign({}, def.stress, parsed.stress || {})
                    });
                    await saveState();
                    renderAll();
                    showToast(`✅ 已匯入 ${state.records.length} 筆水電瓦斯紀錄`, 'ok');
                } catch (err) {
                    showToast(`❌ 匯入失敗：${err && err.message ? err.message : err}`, 'err');
                } finally {
                    ev.target.value = '';
                }
            };
            reader.readAsText(file, 'utf-8');
        },
        // 供測試或外部整合讀取狀態摘要
        getSummaryForDiagnostics() {
            return {
                recordCount: state.records.length,
                capexCount: state.capexItems.length,
                ratesLoaded: ratesLoadedFromServer,
                ratesUpdatedAt: (ratesDb && ratesDb.meta && ratesDb.meta.updatedAt) || '',
                accountingMode: state.accountingMode,
                activeTab: state.activeTab
            };
        }
    };

    global.AppUtility99 = AppUtility99;
    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', () => {
            AppUtility99.init();
        });
    }
})(typeof window !== 'undefined' ? window : globalThis);
