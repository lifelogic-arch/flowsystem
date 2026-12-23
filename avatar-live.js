/* ============================================================================
   FlowSystem 2D Anime Live Avatar & Roaming Companion (avatar-live.js v1.0)
   Plan C: Live Circular Avatar + Full Card Roaming/Perching + Financial Moods
           + 14-Day Pre-Festival Taiwan Calendar & 4-Season SVG Accessories
   ============================================================================ */
(function () {
    'use strict';

    const CFG_KEY = 'flowsystem_avatar_live_cfg_v1';
    const VISIT_KEY = 'flowsystem_avatar_live_visit_v1';
    const IDB_NAME = 'FlowSystemAvatarLiveDB';
    const IDB_STORE = 'media_slots';
    const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB hard cap
    const WARN_FILE_BYTES = 3 * 1024 * 1024; // 3 MB smooth-performance advisory

    const DEFAULT_CFG = {
        enabled: true,
        roamMode: 'roam', // 'roam' (C), 'peek' (B), 'frame' (A)
        bubbleEnabled: true,
        festivalAccessory: true,
        roamIntervalSec: 16,
        petSize: 'md', // 'sm' | 'md' | 'lg'
        charName: '小夥伴',
        tucked: false
    };

    const SIZE_MAP = {
        sm: { desktop: 62, mobile: 50 },
        md: { desktop: 76, mobile: 58 },
        lg: { desktop: 92, mobile: 68 }
    };

    const SLOT_DEFS = [
        { key: 'normal', name: '平常／漫遊（主圖）', desc: '支援動漫 GIF / WebP / PNG / 短 MP4' },
        { key: 'happy', name: '開心／勤奮記帳', desc: '選填；未設時共用主圖＋愛心星芒' },
        { key: 'sad', name: '委屈／久未記帳', desc: '選填；未設時共用主圖＋烏雲雨滴' },
        { key: 'festival', name: '節慶限定裝扮', desc: '選填；節慶前 14 天起自動切換' }
    ];

    // ------------------------------------------------------------------------
    // 1. Inline Lightweight Anime SVG Accessories (4 Seasons + Taiwan Festivals)
    // ------------------------------------------------------------------------
    const ACCESSORY_SVGS = {
        fest_christmas: `<svg viewBox="0 0 64 42" width="100%" height="100%" aria-hidden="true">
            <path d="M12 34 C16 12, 34 4, 49 14 C44 18, 46 28, 52 34 Z" fill="#d94b4b" stroke="#2c2420" stroke-width="2.5" stroke-linejoin="round"/>
            <rect x="8" y="30" width="46" height="9" rx="4.5" fill="#fffdf8" stroke="#2c2420" stroke-width="2.5"/>
            <circle cx="52" cy="14" r="5.5" fill="#fffdf8" stroke="#2c2420" stroke-width="2.5"/>
        </svg>`,
        fest_cny: `<svg viewBox="0 0 64 42" width="100%" height="100%" aria-hidden="true">
            <line x1="32" y1="3" x2="32" y2="10" stroke="#c68618" stroke-width="2.5"/>
            <ellipse cx="32" cy="22" rx="15" ry="12" fill="#d9443e" stroke="#2c2420" stroke-width="2.4"/>
            <path d="M25 11 Q32 22 25 33 M39 11 Q32 22 39 33" fill="none" stroke="#f7cf68" stroke-width="1.8"/>
            <rect x="26" y="8" width="12" height="4" rx="1.5" fill="#f7cf68" stroke="#2c2420" stroke-width="1.8"/>
            <rect x="26" y="32" width="12" height="4" rx="1.5" fill="#f7cf68" stroke="#2c2420" stroke-width="1.8"/>
            <line x1="32" y1="36" x2="32" y2="41" stroke="#d9443e" stroke-width="2.5" stroke-linecap="round"/>
        </svg>`,
        fest_dragon: `<svg viewBox="0 0 64 42" width="100%" height="100%" aria-hidden="true">
            <path d="M32 6 L50 35 L14 35 Z" fill="#5e9476" stroke="#2c2420" stroke-width="2.5" stroke-linejoin="round"/>
            <path d="M22 22 L42 22 M27 14 L38 35" stroke="#d9c698" stroke-width="2.2" stroke-linecap="round"/>
            <circle cx="32" cy="22" r="3" fill="#e86e66" stroke="#2c2420" stroke-width="1.5"/>
        </svg>`,
        fest_midautumn: `<svg viewBox="0 0 64 42" width="100%" height="100%" aria-hidden="true">
            <path d="M12 34 C12 16, 22 9, 32 9 C42 9, 52 16, 52 34 Z" fill="#b7cc74" stroke="#2c2420" stroke-width="2.5" stroke-linejoin="round"/>
            <path d="M32 9 C32 4, 37 3, 41 6 C38 9, 35 10, 32 9 Z" fill="#5e9476" stroke="#2c2420" stroke-width="2"/>
            <circle cx="44" cy="22" r="4" fill="#ffe17d" stroke="#2c2420" stroke-width="1.5"/>
        </svg>`,
        fest_national: `<svg viewBox="0 0 64 42" width="100%" height="100%" aria-hidden="true">
            <circle cx="32" cy="22" r="12" fill="#e35656" stroke="#2c2420" stroke-width="2.4"/>
            <path d="M32 13 L34.5 19.5 L41 19.5 L35.8 23.5 L37.8 30 L32 26 L26.2 30 L28.2 23.5 L23 19.5 L29.5 19.5 Z" fill="#fffdf8" stroke="#2c2420" stroke-width="1.4"/>
            <path d="M12 14 L18 18 M52 14 L46 18 M15 30 L20 27 M49 30 L44 27" stroke="#f0b63a" stroke-width="2.6" stroke-linecap="round"/>
        </svg>`,
        spring: `<svg viewBox="0 0 64 42" width="100%" height="100%" aria-hidden="true">
            <g transform="translate(32,22)">
                <circle cx="0" cy="-9" r="6" fill="#f9c6cf" stroke="#2c2420" stroke-width="1.8"/>
                <circle cx="8.5" cy="-3" r="6" fill="#f9c6cf" stroke="#2c2420" stroke-width="1.8"/>
                <circle cx="5.2" cy="7.5" r="6" fill="#f9c6cf" stroke="#2c2420" stroke-width="1.8"/>
                <circle cx="-5.2" cy="7.5" r="6" fill="#f9c6cf" stroke="#2c2420" stroke-width="1.8"/>
                <circle cx="-8.5" cy="-3" r="6" fill="#f9c6cf" stroke="#2c2420" stroke-width="1.8"/>
                <circle cx="0" cy="0" r="4" fill="#ffe07d" stroke="#2c2420" stroke-width="1.5"/>
            </g>
        </svg>`,
        summer: `<svg viewBox="0 0 64 42" width="100%" height="100%" aria-hidden="true">
            <circle cx="32" cy="22" r="10" fill="#ffd966" stroke="#2c2420" stroke-width="2.2"/>
            <path d="M32 5 V9 M32 35 V39 M15 22 H19 M45 22 H49 M20 10 L23 13 M41 31 L44 34 M44 10 L41 13 M23 31 L20 34" stroke="#e89a2c" stroke-width="2.4" stroke-linecap="round"/>
        </svg>`,
        autumn: `<svg viewBox="0 0 64 42" width="100%" height="100%" aria-hidden="true">
            <path d="M32 6 L37 16 L48 14 L41 23 L48 31 L36 30 L32 38 L28 30 L16 31 L23 23 L16 14 L27 16 Z" fill="#d97543" stroke="#2c2420" stroke-width="2.2" stroke-linejoin="round"/>
        </svg>`,
        winter: `<svg viewBox="0 0 64 42" width="100%" height="100%" aria-hidden="true">
            <g stroke="#6fa4d8" stroke-width="2.8" stroke-linecap="round">
                <line x1="32" y1="6" x2="32" y2="36"/>
                <line x1="17" y1="21" x2="47" y2="21"/>
                <line x1="21" y1="10" x2="43" y2="32"/>
                <line x1="43" y1="10" x2="21" y2="32"/>
            </g>
            <circle cx="32" cy="21" r="4.5" fill="#fffdf8" stroke="#2c2420" stroke-width="1.8"/>
        </svg>`
    };

    // ------------------------------------------------------------------------
    // 2. State
    // ------------------------------------------------------------------------
    const state = {
        cfg: loadCfg(),
        media: { normal: null, happy: null, sad: null, festival: null },
        mood: 'normal', // 'happy' | 'normal' | 'remind' | 'sad'
        moodOverride: null,
        festivalOverride: null,
        financialCtx: {
            daysSinceVisit: 0,
            daysSinceBookkeeping: 0,
            streak: 1,
            daysSinceBackup: 0
        },
        festivalCtx: null,
        pos: { x: 0, y: 0 },
        facingLeft: false,
        actionState: 'perch', // 'perch' | 'walk' | 'hop'
        currentCardEl: null,
        roamTimer: null,
        bubbleTimer: null,
        isDragging: false,
        dragOffset: { x: 0, y: 0 },
        dragMoved: false,
        dom: {}
    };

    function loadCfg() {
        try {
            const raw = localStorage.getItem(CFG_KEY);
            if (!raw) return { ...DEFAULT_CFG };
            return { ...DEFAULT_CFG, ...JSON.parse(raw) };
        } catch (e) {
            return { ...DEFAULT_CFG };
        }
    }

    function saveCfg() {
        try {
            localStorage.setItem(CFG_KEY, JSON.stringify(state.cfg));
        } catch (e) {}
    }

    // ------------------------------------------------------------------------
    // 3. Lightweight IndexedDB for Multi-Slot Media (GIF / WebP / PNG / MP4)
    // ------------------------------------------------------------------------
    function openMediaDB() {
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) return reject(new Error('IndexedDB unavailable'));
            const req = indexedDB.open(IDB_NAME, 1);
            req.onupgradeneeded = (ev) => {
                const db = ev.target.result;
                if (!db.objectStoreNames.contains(IDB_STORE)) {
                    db.createObjectStore(IDB_STORE, { keyPath: 'slot' });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    async function loadAllMediaSlots() {
        try {
            const db = await openMediaDB();
            return await new Promise((resolve) => {
                const tx = db.transaction(IDB_STORE, 'readonly');
                const store = tx.objectStore(IDB_STORE);
                const req = store.getAll();
                req.onsuccess = () => {
                    const rows = req.result || [];
                    rows.forEach((r) => {
                        if (r && r.slot && r.dataUrl) {
                            state.media[r.slot] = {
                                dataUrl: r.dataUrl,
                                mime: r.mime || 'image/gif',
                                name: r.name || r.slot,
                                size: r.size || 0
                            };
                        }
                    });
                    resolve();
                };
                req.onerror = () => resolve();
            });
        } catch (e) {
            return;
        }
    }

    async function saveMediaSlot(slotKey, payload) {
        const db = await openMediaDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            const store = tx.objectStore(IDB_STORE);
            if (payload) {
                store.put({ slot: slotKey, ...payload });
            } else {
                store.delete(slotKey);
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    // ------------------------------------------------------------------------
    // 4. 14-Day Pre-Festival Taiwan Calendar & 4-Season Engine
    // ------------------------------------------------------------------------
    function getChineseLunarParts(dateObj) {
        try {
            const fmt = new Intl.DateTimeFormat('zh-TW-u-ca-chinese', { month: 'numeric', day: 'numeric' });
            const parts = fmt.formatToParts(dateObj);
            let mStr = '', day = 0;
            parts.forEach((p) => {
                if (p.type === 'month') mStr = p.value;
                if (p.type === 'day') day = parseInt(p.value, 10) || 0;
            });
            const isLeap = mStr.includes('閏');
            const clean = String(mStr).replace(/閏/g, '').trim();
            const num = parseInt(clean.replace(/[^0-9]/g, ''), 10);
            const map = { '正月': 1, '一月': 1, '二月': 2, '三月': 3, '四月': 4, '五月': 5, '六月': 6, '七月': 7, '八月': 8, '九月': 9, '十月': 10, '十一月': 11, '冬月': 11, '十二月': 12, '臘月': 12 };
            const month = (!isNaN(num) && num >= 1 && num <= 12) ? num : (map[clean] || 0);
            return { month, day, isLeap };
        } catch (e) {
            return { month: 0, day: 0, isLeap: false };
        }
    }

    function detectFestivalWithCountdown(now = new Date()) {
        // Respect Studio manual preview first
        if (state.festivalOverride && state.festivalOverride !== 'auto') {
            const meta = getFestivalMeta(state.festivalOverride);
            return { key: state.festivalOverride, isFestival: state.festivalOverride.startsWith('fest_'), daysUntil: 3, inProgress: false, ...meta };
        }

        // Respect index.html Theme Modal preview if active
        try {
            if (typeof window.themeSettings === 'object' && window.themeSettings && window.themeSettings.previewKey && window.themeSettings.previewKey !== 'today') {
                const pk = window.themeSettings.previewKey;
                if (pk.startsWith('fest_')) {
                    return { key: pk, isFestival: true, daysUntil: 3, inProgress: false, ...getFestivalMeta(pk) };
                }
            }
        } catch (e) {}

        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const gM = today.getMonth() + 1;
        const gD = today.getDate();
        const lunarToday = getChineseLunarParts(today);

        // A. Active / During-festival checks (including post-day holiday tail)
        if (!lunarToday.isLeap && lunarToday.month === 1 && lunarToday.day >= 1 && lunarToday.day <= 15) {
            return { key: 'fest_cny', isFestival: true, daysUntil: 0, inProgress: true, ...getFestivalMeta('fest_cny') };
        }
        if (!lunarToday.isLeap && lunarToday.month === 5 && lunarToday.day >= 5 && lunarToday.day <= 7) {
            return { key: 'fest_dragon', isFestival: true, daysUntil: 0, inProgress: true, ...getFestivalMeta('fest_dragon') };
        }
        if (!lunarToday.isLeap && lunarToday.month === 8 && lunarToday.day >= 15 && lunarToday.day <= 18) {
            return { key: 'fest_midautumn', isFestival: true, daysUntil: 0, inProgress: true, ...getFestivalMeta('fest_midautumn') };
        }
        if (gM === 10 && gD >= 10 && gD <= 12) {
            return { key: 'fest_national', isFestival: true, daysUntil: 0, inProgress: true, ...getFestivalMeta('fest_national') };
        }
        if ((gM === 12 && gD >= 25) || (gM === 1 && gD <= 3)) {
            return { key: 'fest_christmas', isFestival: true, daysUntil: 0, inProgress: true, ...getFestivalMeta('fest_christmas') };
        }

        // B. 14-Day Pre-Festival Anticipation Scan (D-1 to D-14)
        for (let offset = 1; offset <= 14; offset++) {
            const probe = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
            const pm = probe.getMonth() + 1;
            const pd = probe.getDate();
            const lp = getChineseLunarParts(probe);

            if (!lp.isLeap && lp.month === 1 && lp.day === 1) {
                return { key: 'fest_cny', isFestival: true, daysUntil: offset, inProgress: false, ...getFestivalMeta('fest_cny') };
            }
            if (!lp.isLeap && lp.month === 5 && lp.day === 5) {
                return { key: 'fest_dragon', isFestival: true, daysUntil: offset, inProgress: false, ...getFestivalMeta('fest_dragon') };
            }
            if (!lp.isLeap && lp.month === 8 && lp.day === 15) {
                return { key: 'fest_midautumn', isFestival: true, daysUntil: offset, inProgress: false, ...getFestivalMeta('fest_midautumn') };
            }
            if (pm === 10 && pd === 10) {
                return { key: 'fest_national', isFestival: true, daysUntil: offset, inProgress: false, ...getFestivalMeta('fest_national') };
            }
            if (pm === 12 && pd === 25) {
                return { key: 'fest_christmas', isFestival: true, daysUntil: offset, inProgress: false, ...getFestivalMeta('fest_christmas') };
            }
        }

        // C. Fallback to 4 Seasons
        let seasonKey = 'winter';
        if (gM >= 3 && gM <= 5) seasonKey = 'spring';
        else if (gM >= 6 && gM <= 8) seasonKey = 'summer';
        else if (gM >= 9 && gM <= 11) seasonKey = 'autumn';
        return { key: seasonKey, isFestival: false, daysUntil: null, inProgress: false, ...getFestivalMeta(seasonKey) };
    }

    function getFestivalMeta(key) {
        const dict = {
            fest_christmas: { icon: '🎄', label: '聖誕跨年季' },
            fest_cny: { icon: '🏮', label: '農曆春節・迎春' },
            fest_dragon: { icon: '🐉', label: '農曆端午節' },
            fest_midautumn: { icon: '🌕', label: '農曆中秋節' },
            fest_national: { icon: '🎆', label: '雙十國慶連假' },
            spring: { icon: '🌸', label: '春櫻季' },
            summer: { icon: '☀️', label: '仲夏螢火' },
            autumn: { icon: '🍁', label: '金秋楓紅' },
            winter: { icon: '❄️', label: '暖冬微雪' }
        };
        return dict[key] || { icon: '✨', label: '日常時光' };
    }

    // ------------------------------------------------------------------------
    // 5. Financial Context & Mood State Machine (Read-Only)
    // ------------------------------------------------------------------------
    function toDayKey(d) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function diffDays(dateA, dateB) {
        const a = new Date(dateA.getFullYear(), dateA.getMonth(), dateA.getDate()).getTime();
        const b = new Date(dateB.getFullYear(), dateB.getMonth(), dateB.getDate()).getTime();
        return Math.max(0, Math.round((b - a) / 86400000));
    }

    async function evaluateFinancialMood() {
        const now = new Date();
        const todayStr = toDayKey(now);
        let visitRec = { lastDate: todayStr, streak: 1, prevGap: 0 };

        try {
            const raw = localStorage.getItem(VISIT_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed.lastDate === todayStr) {
                    visitRec = parsed;
                } else if (parsed.lastDate) {
                    const prevD = new Date(parsed.lastDate + 'T00:00:00');
                    const gap = isNaN(prevD.getTime()) ? 0 : diffDays(prevD, now);
                    visitRec = {
                        lastDate: todayStr,
                        streak: gap === 1 ? (parsed.streak || 1) + 1 : 1,
                        prevGap: gap
                    };
                    localStorage.setItem(VISIT_KEY, JSON.stringify(visitRec));
                }
            } else {
                localStorage.setItem(VISIT_KEY, JSON.stringify(visitRec));
            }
        } catch (e) {}

        // Inspect SYS_04 latest bookkeeping date (non-invasive read-only)
        let daysSinceBookkeeping = visitRec.prevGap || 0;
        try {
            let sys04Raw = null;
            if (window.AppStorage && typeof window.AppStorage.getItem === 'function') {
                sys04Raw = await window.AppStorage.getItem('cashflow_system_v4_2_catstats');
            }
            if (!sys04Raw) {
                sys04Raw = localStorage.getItem('cashflow_system_v4_2_catstats');
            }
            if (sys04Raw) {
                const parsed = typeof sys04Raw === 'string' ? JSON.parse(sys04Raw) : sys04Raw;
                const txList = Array.isArray(parsed?.transactions) ? parsed.transactions
                    : (Array.isArray(parsed?.records) ? parsed.records : []);
                let latestTime = 0;
                for (let i = 0; i < txList.length; i++) {
                    const dStr = txList[i]?.date || txList[i]?.txDate;
                    if (!dStr) continue;
                    const t = new Date(dStr).getTime();
                    if (!isNaN(t) && t > latestTime) latestTime = t;
                }
                if (latestTime > 0) {
                    daysSinceBookkeeping = diffDays(new Date(latestTime), now);
                }
            }
        } catch (e) {}

        state.financialCtx = {
            daysSinceVisit: visitRec.prevGap || 0,
            daysSinceBookkeeping,
            streak: visitRec.streak || 1
        };

        if (state.moodOverride) {
            state.mood = state.moodOverride;
        } else if (daysSinceBookkeeping >= 5 || visitRec.prevGap >= 5) {
            state.mood = 'sad';
        } else if (daysSinceBookkeeping >= 2) {
            state.mood = 'remind';
        } else if (visitRec.streak >= 3 || daysSinceBookkeeping === 0) {
            state.mood = 'happy';
        } else {
            state.mood = 'normal';
        }

        state.festivalCtx = detectFestivalWithCountdown(now);
    }

    function pickLine(arr) {
        return arr[Math.floor(Math.random() * arr.length)];
    }

    function buildDialogue(trigger = 'idle') {
        const f = state.festivalCtx || detectFestivalWithCountdown();
        const c = state.financialCtx;
        const mood = state.mood;

        if (trigger === 'drag') {
            return { tag: '互動', tagClass: '', text: pickLine(['呀～抓到我了！要把我放到哪張看板上？', '哇！輕一點嘛，頭要暈了啦～', '飛高高！放到總覽卡片上我幫你顧帳本！']) };
        }

        // Priority 1: Strong mood alerts (Sad >= 5d, Remind 2-4d)
        if (mood === 'sad') {
            const d = Math.max(c.daysSinceBookkeeping, c.daysSinceVisit, 5);
            return {
                tag: `🌧️ ${d} 天未記帳`,
                tagClass: 'tag-sad',
                text: pickLine([
                    `都 ${d} 天沒來找我做帳了…帳本都快長蜘蛛網啦！`,
                    `嗚嗚…你已經 ${d} 天沒記帳了，快回來補一筆嘛！`,
                    `我在看板上等你好久了（第 ${d} 天）…今天順手記一筆好不好？`
                ])
            };
        }

        if (mood === 'remind') {
            const d = Math.max(c.daysSinceBookkeeping, 2);
            return {
                tag: `💦 ${d} 天沒記帳`,
                tagClass: 'tag-sad',
                text: pickLine([
                    `已經 ${d} 天沒看到你記帳囉，發票是不是快堆成小山了？`,
                    `嘿！偷偷提醒你 ${d} 天沒記帳了，花 30 秒點「閃電記帳」就搞定！`
                ])
            };
        }

        // Priority 2: 14-Day Pre-Festival Anticipation or During Festival!
        if (f && f.isFestival && (trigger === 'init' || trigger === 'festival' || Math.random() < 0.55)) {
            const isCountdown = f.daysUntil > 0;
            const dTag = isCountdown ? `${f.icon} 距${f.label} D-${f.daysUntil}` : `${f.icon} ${f.label}快樂`;
            const linesByFest = {
                fest_christmas: isCountdown
                    ? [`距離聖誕節還有 ${f.daysUntil} 天！交換禮物跟大餐預算準備好了嗎？`, `再 ${f.daysUntil} 天就聖誕節囉！我先把聖誕帽戴起來期待一下～`]
                    : ['聖誕快樂＆迎接跨年！今年財務成績單很棒喔，犒賞自己一下吧！'],
                fest_cny: isCountdown
                    ? [`再過 ${f.daysUntil} 天就要過年啦！紅包預算跟年終配置都算好了嗎？`, `距春節只剩 ${f.daysUntil} 天！快到系統裡把年度總結整理得漂漂亮亮～`]
                    : ['新年快樂！恭喜發財，今年股息領滿滿、資產穩穩長大！'],
                fest_dragon: isCountdown
                    ? [`距離端午節還有 ${f.daysUntil} 天！今年想吃南部粽還是北部粽？`, `再 ${f.daysUntil} 天就端午連假了，出遊預算先在系統裡預留好囉！`]
                    : ['端午節快樂！吃粽子配財報，今天也要開心平衡生活～'],
                fest_midautumn: isCountdown
                    ? [`距離中秋節還有 ${f.daysUntil} 天！烤肉和月餅禮盒的預算抓好了嗎？`, `再 ${f.daysUntil} 天就中秋節囉，我戴上小柚子帽陪你倒數！`]
                    : ['中秋節快樂！月圓人團圓，配息也跟著圓圓滿滿～'],
                fest_national: isCountdown
                    ? [`距離雙十國慶還有 ${f.daysUntil} 天！連假旅遊計畫排好了嗎？`, `再 ${f.daysUntil} 天就國慶連假囉，開心放假也要記得順手記帳！`]
                    : ['雙十國慶快樂！享受輕鬆連假，帳本交給我幫你看著～']
            };
            return {
                tag: dTag,
                tagClass: 'tag-fest',
                text: pickLine(linesByFest[f.key] || [`${f.label}快到了，一起期待吧！`])
            };
        }

        // Priority 3: Happy Streak / Active Bookkeeping
        if (mood === 'happy') {
            return {
                tag: c.streak >= 2 ? `✨ 連續報到 ${c.streak} 天` : '✨ 狀態超棒',
                tagClass: 'tag-happy',
                text: pickLine([
                    `連續報到第 ${c.streak} 天！今天收支維持得超穩，離財務自由又近一步～`,
                    '太勤奮了吧！都有乖乖記帳，給你滿滿的愛心跟星芒！',
                    '資產看板亮晶晶的，繼續保持這個節奏就對了！'
                ])
            };
        }

        // Priority 4: Seasonal & Time-of-Day Companionship
        const hr = new Date().getHours();
        const timeGreet = hr < 11 ? '早安！今天也一起把現金流打理得順順的吧～'
            : hr < 17 ? '午安！工作辛苦了，喝口水順便瞄一眼今天的盤中股息吧！'
            : hr < 23 ? '晚安！今天的花費記完了嗎？早點整理完就能放鬆囉～'
            : '夜深了還在看財報呀？顧好資產也要顧好睡眠喔！';
        return {
            tag: `${f.icon} ${f.label}`,
            tagClass: '',
            text: pickLine([
                timeGreet,
                '點我一下會跳起來喔！也可以把我拖到任何一張財務看板上趴著～',
                '偶爾檢查一下雲端加密同步，資產紀錄更安心！'
            ])
        };
    }

    // ------------------------------------------------------------------------
    // 6. Media Resolution Helper (Multi-Slot -> Fallback to Profile Avatar)
    // ------------------------------------------------------------------------
    function getActiveMediaItem() {
        const f = state.festivalCtx;
        if (state.mood === 'sad' && state.media.sad) return state.media.sad;
        if (state.mood === 'happy' && state.media.happy) return state.media.happy;
        if (f && f.isFestival && state.media.festival) return state.media.festival;
        if (state.media.normal) return state.media.normal;
        return null;
    }

    function getFallbackProfileAvatarUrl() {
        try {
            const img = document.querySelector('#profileAvatarCircle .avatar-inner-clip img');
            if (img && img.src) return img.src;
        } catch (e) {}
        return null;
    }

    function renderMediaInto(container, mediaItem, isStaticFallback = false) {
        if (!container) return;
        container.innerHTML = '';
        if (mediaItem && mediaItem.dataUrl) {
            const isVideo = (mediaItem.mime || '').startsWith('video/') || mediaItem.dataUrl.startsWith('data:video/');
            if (isVideo) {
                const vid = document.createElement('video');
                vid.src = mediaItem.dataUrl;
                vid.autoplay = true;
                vid.loop = true;
                vid.muted = true;
                vid.playsInline = true;
                container.appendChild(vid);
            } else {
                const img = document.createElement('img');
                img.src = mediaItem.dataUrl;
                img.alt = state.cfg.charName || '看板娘';
                if (isStaticFallback) img.className = 'avl-static-breathe';
                container.appendChild(img);
            }
            return;
        }

        const fallbackUrl = getFallbackProfileAvatarUrl();
        if (fallbackUrl) {
            const img = document.createElement('img');
            img.src = fallbackUrl;
            img.alt = state.cfg.charName || '看板娘';
            img.className = 'avl-static-breathe';
            container.appendChild(img);
        } else {
            const div = document.createElement('div');
            div.className = 'avl-mascot-fallback avl-static-breathe';
            div.textContent = (state.cfg.charName || '✨').charAt(0);
            container.appendChild(div);
        }
    }

    // ------------------------------------------------------------------------
    // 7. Enhance Circular Profile Avatar Frames (#profileAvatarCircle & #gmbAvatarCircle)
    // ------------------------------------------------------------------------
    function syncCircularAvatarFrames() {
        const targets = [
            document.getElementById('profileAvatarCircle'),
            document.getElementById('gmbAvatarCircle')
        ].filter(Boolean);

        const activeMedia = state.cfg.enabled ? getActiveMediaItem() : null;
        const f = state.festivalCtx || detectFestivalWithCountdown();

        targets.forEach((circle) => {
            const oldBadge = circle.querySelector('.avl-frame-badge');
            if (oldBadge) oldBadge.remove();

            if (!state.cfg.enabled) {
                circle.classList.remove('avl-live-active');
                return;
            }

            circle.classList.add('avl-live-active');
            const clip = circle.querySelector('.avatar-inner-clip');
            if (clip) {
                if (activeMedia) {
                    // Replace media inside inner-clip while preserving hover overlay
                    const overlay = clip.querySelector('.avatar-hover-overlay');
                    const isVideo = (activeMedia.mime || '').startsWith('video/') || activeMedia.dataUrl.startsWith('data:video/');
                    let existingMedia = clip.querySelector('img, video');
                    if (isVideo) {
                        if (!existingMedia || existingMedia.tagName !== 'VIDEO' || existingMedia.src !== activeMedia.dataUrl) {
                            if (existingMedia) existingMedia.remove();
                            const span = clip.querySelector('span');
                            if (span) span.remove();
                            const vid = document.createElement('video');
                            vid.src = activeMedia.dataUrl;
                            vid.autoplay = true;
                            vid.loop = true;
                            vid.muted = true;
                            vid.playsInline = true;
                            clip.insertBefore(vid, overlay || null);
                        }
                    } else {
                        if (!existingMedia || existingMedia.tagName !== 'IMG' || existingMedia.src !== activeMedia.dataUrl) {
                            if (existingMedia) existingMedia.remove();
                            const span = clip.querySelector('span');
                            if (span) span.remove();
                            const img = document.createElement('img');
                            img.src = activeMedia.dataUrl;
                            img.alt = state.cfg.charName || '動態頭像';
                            clip.insertBefore(img, overlay || null);
                        }
                    }
                } else {
                    const img = clip.querySelector('img');
                    if (img) img.classList.add('avl-static-breathe');
                }
            }

            // Festival / mood corner badge on main profile avatar
            if (circle.id === 'profileAvatarCircle' && state.cfg.festivalAccessory) {
                const badge = document.createElement('span');
                badge.className = 'avl-frame-badge';
                badge.textContent = state.mood === 'sad' ? '🌧️' : (f ? f.icon : '✨');
                circle.appendChild(badge);
            }
        });
    }

    // ------------------------------------------------------------------------
    // 8. Roaming Mascot Stage, Card-Hopping Physics & Interactions (Plan C)
    // ------------------------------------------------------------------------
    function ensureStageDOM() {
        if (state.dom.stage) return;

        const stage = document.createElement('div');
        stage.id = 'fsAvatarLiveStage';

        const actor = document.createElement('div');
        actor.id = 'fsMascotActor';
        actor.className = 'avl-mascot-actor avl-state-perch';
        actor.innerHTML = `
            <div class="avl-manga-bubble" id="avlMangaBubble">
                <span class="avl-bubble-tag" id="avlBubbleTag"></span>
                <span class="avl-bubble-text" id="avlBubbleText"></span>
            </div>
            <div class="avl-mini-ctrl">
                <button type="button" class="avl-mini-btn" id="avlMiniSettingBtn" title="看板娘設定">⚙</button>
                <button type="button" class="avl-mini-btn" id="avlMiniTuckBtn" title="收進右下角休息">−</button>
            </div>
            <div class="avl-mascot-body-wrap" id="avlBodyWrap">
                <div class="avl-accessory-slot" id="avlAccessorySlot"></div>
                <div class="avl-fx-layer" id="avlFxLayer"></div>
                <div class="avl-mascot-media-wrap" id="avlMediaWrap"></div>
                <div class="avl-perch-paws"><span></span><span></span></div>
            </div>
        `;

        const restPill = document.createElement('button');
        restPill.type = 'button';
        restPill.className = 'avl-rest-pill';
        restPill.id = 'avlRestPill';
        restPill.innerHTML = `<span>✨</span><span id="avlRestLabel">叫醒看板娘</span>`;
        restPill.addEventListener('click', () => {
            state.cfg.tucked = false;
            saveCfg();
            applyMascotVisibility();
            triggerJumpAndSpeak('init');
        });

        stage.appendChild(actor);
        stage.appendChild(restPill);
        document.body.appendChild(stage);

        state.dom = {
            stage,
            actor,
            restPill,
            bubble: actor.querySelector('#avlMangaBubble'),
            bubbleTag: actor.querySelector('#avlBubbleTag'),
            bubbleText: actor.querySelector('#avlBubbleText'),
            accessorySlot: actor.querySelector('#avlAccessorySlot'),
            fxLayer: actor.querySelector('#avlFxLayer'),
            mediaWrap: actor.querySelector('#avlMediaWrap'),
            miniSettingBtn: actor.querySelector('#avlMiniSettingBtn'),
            miniTuckBtn: actor.querySelector('#avlMiniTuckBtn')
        };

        state.dom.miniSettingBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openStudioModal();
        });
        state.dom.miniTuckBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            state.cfg.tucked = true;
            saveCfg();
            applyMascotVisibility();
        });
        state.dom.bubble.addEventListener('click', (e) => {
            e.stopPropagation();
            hideBubble();
        });

        bindActorPointerEvents(actor);
    }

    function bindActorPointerEvents(actor) {
        let downX = 0, downY = 0;

        const onPointerDown = (e) => {
            if (e.target.closest('.avl-mini-ctrl') || e.target.closest('.avl-manga-bubble')) return;
            state.isDragging = true;
            state.dragMoved = false;
            downX = e.clientX;
            downY = e.clientY;
            state.dragOffset.x = e.clientX - state.pos.x;
            state.dragOffset.y = e.clientY - state.pos.y;
            actor.classList.add('avl-dragging');
            actor.classList.remove('avl-walking', 'avl-hopping');
            if (actor.setPointerCapture && e.pointerId != null) {
                try { actor.setPointerCapture(e.pointerId); } catch (err) {}
            }
        };

        const onPointerMove = (e) => {
            if (!state.isDragging) return;
            const dx = e.clientX - downX;
            const dy = e.clientY - downY;
            if (!state.dragMoved && Math.hypot(dx, dy) > 6) {
                state.dragMoved = true;
                showSpeechBubble(buildDialogue('drag'), 3200);
            }
            if (state.dragMoved) {
                const sz = getCurrentSizePx();
                const nx = clamp(e.clientX - state.dragOffset.x, 8, window.innerWidth - sz - 8);
                const ny = clamp(e.clientY - state.dragOffset.y, 26, window.innerHeight - sz - 8);
                setActorPosition(nx, ny);
            }
        };

        const onPointerUp = (e) => {
            if (!state.isDragging) return;
            state.isDragging = false;
            actor.classList.remove('avl-dragging');
            if (actor.releasePointerCapture && e.pointerId != null) {
                try { actor.releasePointerCapture(e.pointerId); } catch (err) {}
            }
            if (!state.dragMoved) {
                actor.classList.toggle('avl-show-ctrl');
                triggerJumpAndSpeak('click');
            } else {
                // Snap softly to perch state after user drops her
                setActionState('perch');
                updateBubblePlacement();
            }
        };

        actor.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('pointermove', onPointerMove, { passive: true });
        window.addEventListener('pointerup', onPointerUp);
    }

    function clamp(val, min, max) {
        return Math.max(min, Math.min(max, val));
    }

    function getCurrentSizePx() {
        const entry = SIZE_MAP[state.cfg.petSize] || SIZE_MAP.md;
        return window.innerWidth <= 720 ? entry.mobile : entry.desktop;
    }

    function setActorPosition(x, y) {
        state.pos.x = Math.round(x);
        state.pos.y = Math.round(y);
        if (state.dom.actor) {
            state.dom.actor.style.transform = `translate3d(${state.pos.x}px, ${state.pos.y}px, 0)`;
        }
        updateBubblePlacement();
    }

    function setActionState(mode) {
        state.actionState = mode;
        if (!state.dom.actor) return;
        state.dom.actor.classList.remove('avl-state-perch', 'avl-state-walk', 'avl-state-jump');
        state.dom.actor.classList.add(`avl-state-${mode}`);
    }

    function updateBubblePlacement() {
        if (!state.dom.bubble) return;
        const vw = window.innerWidth;
        const sz = getCurrentSizePx();
        const isLeftHalf = state.pos.x + sz / 2 < vw * 0.48;
        const isNearTop = state.pos.y < 140;
        state.dom.bubble.classList.toggle('avl-bubble-right', isLeftHalf);
        state.dom.bubble.classList.toggle('avl-bubble-below', isNearTop);
    }

    function showSpeechBubble(payload, durationMs = 6800) {
        if (!state.cfg.bubbleEnabled || !state.dom.bubble || !payload) return;
        state.dom.bubbleTag.textContent = payload.tag || '';
        state.dom.bubbleTag.className = 'avl-bubble-tag ' + (payload.tagClass || '');
        state.dom.bubbleTag.style.display = payload.tag ? 'inline-flex' : 'none';
        state.dom.bubbleText.textContent = payload.text || '';
        updateBubblePlacement();
        state.dom.bubble.classList.add('is-visible');
        clearTimeout(state.bubbleTimer);
        state.bubbleTimer = setTimeout(hideBubble, durationMs);
    }

    function hideBubble() {
        if (state.dom.bubble) state.dom.bubble.classList.remove('is-visible');
    }

    function spawnFxBurst(symbols = ['✨', '💖']) {
        if (!state.dom.fxLayer) return;
        symbols.forEach((sym, i) => {
            const el = document.createElement('span');
            el.className = 'avl-fx-pop';
            el.textContent = sym;
            el.style.left = `${14 + Math.random() * 52}%`;
            el.style.top = `${10 + i * 14}%`;
            state.dom.fxLayer.appendChild(el);
            setTimeout(() => el.remove(), 1350);
        });
    }

    function triggerJumpAndSpeak(trigger = 'click') {
        if (!state.dom.actor) return;
        setActionState('jump');
        if (state.mood === 'sad') spawnFxBurst(['🌧️', '💧']);
        else if (state.festivalCtx && state.festivalCtx.isFestival) spawnFxBurst([state.festivalCtx.icon, '✨']);
        else spawnFxBurst(['✨', '💖']);

        showSpeechBubble(buildDialogue(trigger), 6500);
        setTimeout(() => {
            if (state.actionState === 'jump') setActionState('perch');
        }, 600);
    }

    function renderMascotVisuals() {
        if (!state.dom.actor) return;
        const sizeObj = SIZE_MAP[state.cfg.petSize] || SIZE_MAP.md;
        state.dom.actor.style.setProperty('--avl-size', `${sizeObj.desktop}px`);
        state.dom.actor.style.setProperty('--avl-size-mobile', `${sizeObj.mobile}px`);

        // Media
        const activeMedia = getActiveMediaItem();
        renderMediaInto(state.dom.mediaWrap, activeMedia, !activeMedia);

        // Mood classes & persistent mood VFX
        state.dom.actor.classList.toggle('avl-mood-sad', state.mood === 'sad');
        state.dom.fxLayer.innerHTML = '';
        if (state.mood === 'sad') {
            state.dom.fxLayer.innerHTML = `<span class="avl-fx-sad-cloud">🌧️</span>`;
        } else if (state.mood === 'remind') {
            state.dom.fxLayer.innerHTML = `<span class="avl-fx-sweat">💦</span>`;
        }

        // Seasonal / Taiwan Festival SVG Accessory
        const f = state.festivalCtx || detectFestivalWithCountdown();
        if (state.cfg.festivalAccessory && f && ACCESSORY_SVGS[f.key]) {
            state.dom.accessorySlot.innerHTML = ACCESSORY_SVGS[f.key];
            state.dom.accessorySlot.style.display = 'block';
        } else {
            state.dom.accessorySlot.innerHTML = '';
            state.dom.accessorySlot.style.display = 'none';
        }
    }

    // ------------------------------------------------------------------------
    // 9. Smart Visible Dashboard Card Discovery & Roaming Loop (Plan C)
    // ------------------------------------------------------------------------
    function getVisibleDashboardCards() {
        const selectors = [
            '#kpiCardWealthOverview',
            '.health-kpi-card',
            '.profile-bar',
            '.module-card',
            '.sys-card'
        ];
        const found = [];
        const vh = window.innerHeight;
        const vw = window.innerWidth;

        selectors.forEach((sel) => {
            document.querySelectorAll(sel).forEach((el) => {
                const r = el.getBoundingClientRect();
                if (r.width >= 160 && r.height >= 60 && r.top >= 54 && r.top <= vh - 90 && r.left < vw - 40 && r.right > 40) {
                    found.push({ el, rect: r });
                }
            });
        });
        return found;
    }

    function isAnyBlockingModalOpen() {
        return !!document.querySelector('.avl-modal-backdrop.is-open, .modal-overlay.active, .profile-modal.active, #themeModal.active');
    }

    function placeOnInitialAnchor() {
        const sz = getCurrentSizePx();
        const cards = getVisibleDashboardCards();
        if (cards.length > 0) {
            const first = cards[0];
            state.currentCardEl = first.el;
            const x = clamp(first.rect.right - sz - 24, 12, window.innerWidth - sz - 12);
            const y = clamp(first.rect.top - sz * 0.72, 28, window.innerHeight - sz - 16);
            setActorPosition(x, y);
        } else {
            setActorPosition(window.innerWidth - sz - 24, window.innerHeight - sz - 84);
        }
        setActionState('perch');
    }

    function performRoamStep() {
        if (!state.cfg.enabled || state.cfg.tucked || state.cfg.roamMode === 'frame') return;
        if (document.hidden || state.isDragging || isAnyBlockingModalOpen()) return;

        const sz = getCurrentSizePx();
        const cards = getVisibleDashboardCards();

        // Peek-only mode (B): gently hop between top-right corners of visible cards
        if (state.cfg.roamMode === 'peek' || window.innerWidth <= 720) {
            if (cards.length > 0) {
                const pick = cards[Math.floor(Math.random() * cards.length)];
                state.currentCardEl = pick.el;
                const tx = clamp(pick.rect.right - sz - 18, 12, window.innerWidth - sz - 12);
                const ty = clamp(pick.rect.top - sz * 0.72, 28, window.innerHeight - sz - 16);
                state.dom.actor.classList.remove('avl-walking');
                state.dom.actor.classList.add('avl-hopping');
                state.dom.actor.classList.toggle('avl-face-left', tx < state.pos.x);
                setActionState('perch');
                setActorPosition(tx, ty);
            }
            if (Math.random() < 0.35) showSpeechBubble(buildDialogue('idle'), 5600);
            return;
        }

        // Full Roaming mode (Plan C): alternate walking along a card edge and hopping across cards
        if (cards.length === 0) return;

        const shouldWalkSameCard = state.currentCardEl && Math.random() < 0.55;
        let targetCard = shouldWalkSameCard ? cards.find((c) => c.el === state.currentCardEl) : null;

        if (targetCard) {
            // Walk smoothly along the top edge of the current dashboard card
            const minX = clamp(targetCard.rect.left + 16, 12, window.innerWidth - sz - 12);
            const maxX = clamp(targetCard.rect.right - sz - 16, minX, window.innerWidth - sz - 12);
            const tx = minX + Math.random() * Math.max(0, maxX - minX);
            const ty = clamp(targetCard.rect.top - sz * 0.74, 28, window.innerHeight - sz - 16);

            state.dom.actor.classList.remove('avl-hopping');
            state.dom.actor.classList.add('avl-walking');
            state.dom.actor.classList.toggle('avl-face-left', tx < state.pos.x);
            setActionState('walk');
            setActorPosition(tx, ty);

            setTimeout(() => {
                if (!state.isDragging && state.actionState === 'walk') {
                    state.dom.actor.classList.remove('avl-walking');
                    setActionState('perch');
                }
            }, 1850);
        } else {
            // Hop to another visible financial dashboard card
            const pick = cards[Math.floor(Math.random() * cards.length)];
            state.currentCardEl = pick.el;
            const tx = clamp(pick.rect.left + 20 + Math.random() * Math.max(0, pick.rect.width - sz - 40), 12, window.innerWidth - sz - 12);
            const ty = clamp(pick.rect.top - sz * 0.74, 28, window.innerHeight - sz - 16);

            state.dom.actor.classList.remove('avl-walking');
            state.dom.actor.classList.add('avl-hopping');
            state.dom.actor.classList.toggle('avl-face-left', tx < state.pos.x);
            setActionState('jump');
            setActorPosition(tx, ty);

            setTimeout(() => {
                if (!state.isDragging) setActionState('perch');
            }, 620);
        }

        // Occasional spontaneous manga speech bubble
        if (Math.random() < 0.32) {
            setTimeout(() => showSpeechBubble(buildDialogue('idle'), 5800), 750);
        }
    }

    function restartRoamTimer() {
        clearInterval(state.roamTimer);
        const sec = Math.max(6, Math.min(60, parseInt(state.cfg.roamIntervalSec, 10) || 16));
        state.roamTimer = setInterval(performRoamStep, sec * 1000);
    }

    function applyMascotVisibility() {
        if (!state.dom.stage) return;
        const showStage = state.cfg.enabled && state.cfg.roamMode !== 'frame';
        state.dom.stage.classList.toggle('avl-hidden', !showStage);
        if (!showStage) return;

        state.dom.actor.style.display = state.cfg.tucked ? 'none' : 'block';
        state.dom.restPill.classList.toggle('is-visible', !!state.cfg.tucked);
    }

    // ------------------------------------------------------------------------
    // 10. Profile Bar Entry Button & Settings Studio Modal
    // ------------------------------------------------------------------------
    function injectProfileBarButton() {
        const group = document.querySelector('.profile-btn-group');
        if (!group || document.getElementById('btnAvatarLiveStudio')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'btnAvatarLiveStudio';
        btn.className = 'btn-profile-action btn-avl-studio';
        btn.title = '設定 2D 動漫動態頭像、看板漫遊與節慶模式';
        btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> 看板娘';
        btn.addEventListener('click', openStudioModal);

        const secBtn = document.getElementById('btnSecurityProfile');
        if (secBtn && secBtn.parentNode === group) {
            secBtn.insertAdjacentElement('afterend', btn);
        } else {
            group.appendChild(btn);
        }
    }

    function ensureStudioModalDOM() {
        if (state.dom.modal) return;
        const backdrop = document.createElement('div');
        backdrop.className = 'avl-modal-backdrop';
        backdrop.id = 'avlStudioBackdrop';
        backdrop.innerHTML = `
            <div class="avl-modal-card" role="dialog" aria-label="2D 動漫看板娘設定">
                <div class="avl-modal-head">
                    <div class="avl-modal-title">✨ 2D 動漫看板娘與動態頭像設定</div>
                    <button type="button" class="avl-modal-close" id="avlModalCloseBtn" aria-label="關閉">&times;</button>
                </div>

                <div class="avl-status-banner" id="avlStatusBanner"></div>

                <div class="avl-sec-title">🎞️ 動態頭像與多情緒卡槽（存於獨立 IndexedDB，不佔 localStorage）</div>
                <div class="avl-slots-grid" id="avlSlotsGrid"></div>

                <div class="avl-sec-title">🎮 漫遊與互動行為（方案 C 全漫遊支援）</div>
                <div class="avl-controls-grid">
                    <label class="avl-ctrl-row">
                        <span>互動模式</span>
                        <select id="avlModeSelect">
                            <option value="roam">方案 C：全漫遊＋趴財務看板（推薦）</option>
                            <option value="peek">方案 B：卡片邊緣探頭趴著</option>
                            <option value="frame">方案 A：僅圓形頭像框動態</option>
                        </select>
                    </label>
                    <label class="avl-ctrl-row">
                        <span>看板娘大小</span>
                        <select id="avlSizeSelect">
                            <option value="sm">小巧（桌機 62px / 手機 50px）</option>
                            <option value="md">標準（桌機 76px / 手機 58px）</option>
                            <option value="lg">大隻（桌機 92px / 手機 68px）</option>
                        </select>
                    </label>
                    <label class="avl-ctrl-row">
                        <span>漫遊換位頻率</span>
                        <select id="avlIntervalSelect">
                            <option value="10">活潑（每 10 秒）</option>
                            <option value="16">自然（每 16 秒）</option>
                            <option value="28">安靜（每 28 秒）</option>
                        </select>
                    </label>
                    <label class="avl-ctrl-row">
                        <span>角色暱稱</span>
                        <input type="text" id="avlNameInput" maxlength="12" placeholder="小夥伴">
                    </label>
                    <label class="avl-toggle-row">
                        <span>啟用動態頭像與看板娘</span>
                        <input type="checkbox" id="avlEnabledChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>顯示漫畫對話框提醒</span>
                        <input type="checkbox" id="avlBubbleChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>四季＋節慶前 14 天自動換裝</span>
                        <input type="checkbox" id="avlFestChk">
                    </label>
                </div>

                <div class="avl-sec-title">🧪 即時情境與節慶預覽（不影響真實帳務）</div>
                <div class="avl-preview-bar" id="avlPreviewBar">
                    <button type="button" class="avl-btn-sm" data-mood-preview="">🔄 回復真實狀態</button>
                    <button type="button" class="avl-btn-sm" data-mood-preview="happy">✨ 預覽開心</button>
                    <button type="button" class="avl-btn-sm" data-mood-preview="remind">💦 預覽 3 天催帳</button>
                    <button type="button" class="avl-btn-sm" data-mood-preview="sad">🌧️ 預覽 5 天委屈</button>
                    <button type="button" class="avl-btn-sm" data-fest-preview="fest_christmas">🎄 聖誕</button>
                    <button type="button" class="avl-btn-sm" data-fest-preview="fest_cny">🏮 春節</button>
                    <button type="button" class="avl-btn-sm" data-fest-preview="fest_dragon">🐉 端午</button>
                    <button type="button" class="avl-btn-sm" data-fest-preview="fest_midautumn">🌕 中秋</button>
                    <button type="button" class="avl-btn-sm" data-fest-preview="fest_national">🎆 國慶</button>
                    <button type="button" class="avl-btn-sm" data-fest-preview="auto">📅 依今日自動</button>
                </div>
            </div>
        `;

        document.body.appendChild(backdrop);
        state.dom.modal = backdrop;

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) closeStudioModal();
        });
        backdrop.querySelector('#avlModalCloseBtn').addEventListener('click', closeStudioModal);

        // Bind control changes
        backdrop.querySelector('#avlModeSelect').addEventListener('change', (e) => {
            state.cfg.roamMode = e.target.value;
            state.cfg.tucked = false;
            saveCfg();
            applyMascotVisibility();
            if (state.cfg.roamMode !== 'frame') placeOnInitialAnchor();
        });
        backdrop.querySelector('#avlSizeSelect').addEventListener('change', (e) => {
            state.cfg.petSize = e.target.value;
            saveCfg();
            renderMascotVisuals();
        });
        backdrop.querySelector('#avlIntervalSelect').addEventListener('change', (e) => {
            state.cfg.roamIntervalSec = parseInt(e.target.value, 10) || 16;
            saveCfg();
            restartRoamTimer();
        });
        backdrop.querySelector('#avlNameInput').addEventListener('input', (e) => {
            state.cfg.charName = e.target.value.trim() || '小夥伴';
            saveCfg();
        });
        backdrop.querySelector('#avlEnabledChk').addEventListener('change', (e) => {
            state.cfg.enabled = e.target.checked;
            saveCfg();
            applyMascotVisibility();
            syncCircularAvatarFrames();
        });
        backdrop.querySelector('#avlBubbleChk').addEventListener('change', (e) => {
            state.cfg.bubbleEnabled = e.target.checked;
            saveCfg();
            if (!e.target.checked) hideBubble();
        });
        backdrop.querySelector('#avlFestChk').addEventListener('change', (e) => {
            state.cfg.festivalAccessory = e.target.checked;
            saveCfg();
            renderMascotVisuals();
            syncCircularAvatarFrames();
        });

        // Preview buttons
        backdrop.querySelector('#avlPreviewBar').addEventListener('click', (e) => {
            const btn = e.target.closest('button');
            if (!btn) return;
            if (btn.hasAttribute('data-mood-preview')) {
                const m = btn.getAttribute('data-mood-preview');
                state.moodOverride = m || null;
                evaluateFinancialMood().then(() => {
                    renderMascotVisuals();
                    syncCircularAvatarFrames();
                    renderStudioStatusBanner();
                    triggerJumpAndSpeak('click');
                });
            } else if (btn.hasAttribute('data-fest-preview')) {
                const fk = btn.getAttribute('data-fest-preview');
                state.festivalOverride = fk === 'auto' ? null : fk;
                state.festivalCtx = detectFestivalWithCountdown();
                renderMascotVisuals();
                syncCircularAvatarFrames();
                renderStudioStatusBanner();
                triggerJumpAndSpeak('festival');
            }
        });
    }

    function renderStudioStatusBanner() {
        if (!state.dom.modal) return;
        const banner = state.dom.modal.querySelector('#avlStatusBanner');
        const f = state.festivalCtx || detectFestivalWithCountdown();
        const c = state.financialCtx;
        const festText = f.isFestival
            ? (f.daysUntil > 0 ? `${f.icon} ${f.label}倒數 <strong>D-${f.daysUntil}</strong>（提前 14 天期待模式啟動中）` : `${f.icon} ${f.label}慶祝中`)
            : `${f.icon} 目前季節：${f.label}`;
        const moodMap = { happy: '✨ 開心勤奮', normal: '😊 日常陪伴', remind: '💦 催帳提醒', sad: '🌧️ 久未記帳委屈' };
        banner.innerHTML = `
            <div><strong>目前狀態：</strong>${moodMap[state.mood] || '😊 日常'}（連續報到 ${c.streak} 天｜距上次記帳 ${c.daysSinceBookkeeping} 天）</div>
            <div>${festText}</div>
        `;
    }

    function renderStudioSlots() {
        if (!state.dom.modal) return;
        const grid = state.dom.modal.querySelector('#avlSlotsGrid');
        grid.innerHTML = '';

        SLOT_DEFS.forEach((def) => {
            const item = state.media[def.key];
            const card = document.createElement('div');
            card.className = 'avl-slot-card';

            const thumb = document.createElement('div');
            thumb.className = 'avl-slot-thumb';
            if (item && item.dataUrl) {
                renderMediaInto(thumb, item, false);
            } else {
                thumb.textContent = def.key === 'normal' ? '✨' : def.key === 'happy' ? '💖' : def.key === 'sad' ? '🌧️' : '🎄';
            }

            const meta = document.createElement('div');
            meta.className = 'avl-slot-meta';
            const sizeKb = item && item.size ? `（${(item.size / 1024).toFixed(0)} KB）` : '';
            meta.innerHTML = `
                <div class="avl-slot-name">${def.name} ${sizeKb}</div>
                <div class="avl-slot-desc">${def.desc}</div>
                <div class="avl-slot-actions">
                    <label class="avl-btn-sm is-primary">
                        上傳圖／GIF
                        <input type="file" accept="image/gif,image/webp,image/png,image/jpeg,video/mp4" style="display:none;" data-slot-upload="${def.key}">
                    </label>
                    ${item ? `<button type="button" class="avl-btn-sm is-danger" data-slot-clear="${def.key}">清除</button>` : ''}
                </div>
            `;

            const fileInput = meta.querySelector('input[type="file"]');
            fileInput.addEventListener('change', (e) => handleSlotFileUpload(def.key, e.target.files?.[0]));

            const clearBtn = meta.querySelector('[data-slot-clear]');
            if (clearBtn) {
                clearBtn.addEventListener('click', async () => {
                    state.media[def.key] = null;
                    await saveMediaSlot(def.key, null);
                    renderStudioSlots();
                    renderMascotVisuals();
                    syncCircularAvatarFrames();
                });
            }

            card.appendChild(thumb);
            card.appendChild(meta);
            grid.appendChild(card);
        });
    }

    function handleSlotFileUpload(slotKey, file) {
        if (!file) return;
        if (file.size > MAX_FILE_BYTES) {
            alert('檔案超過 8MB 上限，為了保持手機與平板流暢不卡頓，請壓縮至 3MB 以內再上傳喔！');
            return;
        }
        if (file.size > WARN_FILE_BYTES) {
            alert('提醒：此檔案超過 3MB，仍可正常使用，但建議控制在 2MB 以內在手機上會最省電流暢。');
        }
        const reader = new FileReader();
        reader.onload = async () => {
            const payload = {
                dataUrl: reader.result,
                mime: file.type || 'image/gif',
                name: file.name || slotKey,
                size: file.size || 0
            };
            state.media[slotKey] = payload;
            try {
                await saveMediaSlot(slotKey, payload);
            } catch (err) {
                console.warn('[avatar-live] IndexedDB save error:', err);
            }
            renderStudioSlots();
            renderMascotVisuals();
            syncCircularAvatarFrames();
            triggerJumpAndSpeak('click');
        };
        reader.readAsDataURL(file);
    }

    function openStudioModal() {
        ensureStudioModalDOM();
        const m = state.dom.modal;
        m.querySelector('#avlModeSelect').value = state.cfg.roamMode;
        m.querySelector('#avlSizeSelect').value = state.cfg.petSize;
        m.querySelector('#avlIntervalSelect').value = String(state.cfg.roamIntervalSec);
        m.querySelector('#avlNameInput').value = state.cfg.charName || '小夥伴';
        m.querySelector('#avlEnabledChk').checked = !!state.cfg.enabled;
        m.querySelector('#avlBubbleChk').checked = !!state.cfg.bubbleEnabled;
        m.querySelector('#avlFestChk').checked = !!state.cfg.festivalAccessory;
        renderStudioStatusBanner();
        renderStudioSlots();
        m.classList.add('is-open');
    }

    function closeStudioModal() {
        if (state.dom.modal) state.dom.modal.classList.remove('is-open');
    }

    // ------------------------------------------------------------------------
    // 11. Bootstrap & Observers
    // ------------------------------------------------------------------------
    function observeAvatarAndTheme() {
        const avatarEl = document.getElementById('profileAvatarCircle');
        if (avatarEl && window.MutationObserver) {
            let debounceT = null;
            const obs = new MutationObserver(() => {
                clearTimeout(debounceT);
                debounceT = setTimeout(() => {
                    syncCircularAvatarFrames();
                    renderMascotVisuals();
                }, 120);
            });
            obs.observe(avatarEl, { childList: true });
        }

        const previewSel = document.getElementById('seasonPreviewSelect');
        if (previewSel) {
            previewSel.addEventListener('change', () => {
                setTimeout(() => {
                    state.festivalCtx = detectFestivalWithCountdown();
                    renderMascotVisuals();
                    syncCircularAvatarFrames();
                    if (state.cfg.enabled && !state.cfg.tucked) {
                        showSpeechBubble(buildDialogue('festival'), 5600);
                    }
                }, 120);
            });
        }

        document.addEventListener('visibilitychange', () => {
            if (!state.dom.actor) return;
            state.dom.actor.classList.toggle('avl-paused', document.hidden);
        });

        let resizeT = null;
        const onViewportChange = () => {
            clearTimeout(resizeT);
            resizeT = setTimeout(() => {
                if (!state.dom.actor) return;
                const sz = getCurrentSizePx();
                setActorPosition(
                    clamp(state.pos.x, 8, window.innerWidth - sz - 8),
                    clamp(state.pos.y, 26, window.innerHeight - sz - 8)
                );
            }, 180);
        };
        window.addEventListener('resize', onViewportChange);
        window.addEventListener('orientationchange', onViewportChange);
    }

    async function init() {
        await loadAllMediaSlots();
        await evaluateFinancialMood();
        injectProfileBarButton();
        ensureStageDOM();
        renderMascotVisuals();
        syncCircularAvatarFrames();
        applyMascotVisibility();
        placeOnInitialAnchor();
        restartRoamTimer();
        observeAvatarAndTheme();

        // Friendly arrival greeting after initial dashboard settles
        if (state.cfg.enabled && !state.cfg.tucked && state.cfg.roamMode !== 'frame') {
            setTimeout(() => {
                if (!isAnyBlockingModalOpen()) {
                    showSpeechBubble(buildDialogue('init'), 6800);
                }
            }, 1400);
        }

        // Expose lightweight debug / external API
        window.FlowSystemAvatarLive = {
            openSettings: openStudioModal,
            getFestivalState: () => detectFestivalWithCountdown(),
            getMoodState: () => ({ mood: state.mood, ...state.financialCtx }),
            speakNow: () => triggerJumpAndSpeak('click')
        };
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        setTimeout(init, 120);
    }
})();