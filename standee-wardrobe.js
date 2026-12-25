/* standee-wardrobe.js — FlowSystem 立繪衣櫃外掛 (v2.7 — 主角自由拖曳修正＋側邊透視即時調校＋5隻同場編排)
 * 路線 A（5~10秒動態影片 / 半身與全身混搭套裝）
 * ＋ 共通光環特效 / 頭側動態表情貼紙 / 情境自動觸發 / Google Drive 增量同步 / 路線 C Live2D 插槽
 */
(function () {
    'use strict';
    if (window.FlowSystemWardrobe) return;

    const CFG_KEY = 'flowsystem_wardrobe_cfg_v1';
    const IDB_NAME = 'FlowSystemWardrobeDB';
    const IDB_VER = 1;
    const IDB_STORE = 'assets';
    const MAX_SIMULTANEOUS_CAST = 5;
    const MOTION_MODES = [
        { id: 'free_stand', label: '🧍 自由站立擺放（不動＋可拖曳）', short: '🧍 站立' },
        { id: 'docked', label: '📍 停駐便利貼上方', short: '📍 停駐' },
        { id: 'fly', label: '🕊️ 空中盤旋飛行', short: '🕊️ 飛行' },
        { id: 'hover_glide', label: '🪽 優雅懸停換位（天使降臨）', short: '🪽 懸停' },
        { id: 'diagonal_depth', label: '🌠 景深斜飛巡航', short: '🌠 斜飛' },
        { id: 'depth_roam', label: '🫧 遠近呼吸漫遊', short: '🫧 景深' },
        { id: 'corner_guard', label: '🌙 邊角溫柔守護', short: '🌙 守護' },
        { id: 'run', label: '🏃 畫面底部奔跑', short: '🏃 奔跑' },
        { id: 'bounce', label: '🦘 活潑彈跳漫步', short: '🦘 彈跳' },
        { id: 'float', label: '🎈 輕柔漂浮漫遊', short: '🎈 漂浮' }
    ];
    const EDGE_MODES = [
        { id: 'soft_bounce', label: '🌊 柔和折返（自然減速彎回）' },
        { id: 'wrap', label: '🌀 穿牆環繞（左出右進）' },
        { id: 'fade_warp', label: '✨ 淡出降臨（柔霧換位）' }
    ];
    const VALID_MOTION_IDS = MOTION_MODES.map((m) => m.id);
    const VALID_EDGE_IDS = EDGE_MODES.map((e) => e.id);
    const SEAMLESS_STYLES = [
        { id: 'glow', label: '✨ 聖光柔輝（發亮不變暗）' },
        { id: 'sparkle', label: '💫 星芒閃耀（柔光＋魔法星芒）' },
        { id: 'pure', label: '🫧 純粹不變暗融合' },
        { id: 'off', label: '🚫 關閉（原生循環）' }
    ];
    const VALID_SEAMLESS_IDS = SEAMLESS_STYLES.map((s) => s.id);
    const MOTION_SPEED_MULT = { slow: 0.62, normal: 1.0, fast: 1.52 };

    const AURAS = [
        { id: 'none', label: '無光環', particles: [] },
        { id: 'sakura', label: '🌸 柔霧櫻花', particles: ['🌸', '✿', '🌸', '✨'] },
        { id: 'gold', label: '✨ 配息金星', particles: ['✨', '⭐', '💫', '✨'] },
        { id: 'magic', label: '🔮 魔力法陣', particles: ['✦', '✧', '✦', '✨'] },
        { id: 'snow', label: '❄️ 冬日飄雪', particles: ['❄️', '❅', '❄️', '✨'] }
    ];

    const STICKERS = [
        { id: 'none', label: '無貼紙', icon: '' },
        { id: 'heart', label: '💕 冒愛心', icon: '💕' },
        { id: 'sparkle', label: '✨ 閃亮開心', icon: '✨' },
        { id: 'sweat', label: '💧 貼息流汗', icon: '💧' },
        { id: 'angry', label: '💢 生氣井字', icon: '💢' },
        { id: 'question', label: '❓ 問號困惑', icon: '❓' },
        { id: 'music', label: '🎵 好心情', icon: '🎵' },
        { id: 'zzz', label: '💤 夜盤打盹', icon: '💤' }
    ];

    const DEFAULT_CFG = {
        enabled: false,          // 啟用後接管便利貼上方立繪舞台（不影響原 avatar-live.js 資料）
        mode: 'video',           // 'video' (路線A 動態套裝) | 'live2d' (路線C 預留)
        activeOutfitId: '',
        companionIds: [],        // 同場登場的額外套裝 ID（加上主立繪最多同時 5 隻）
        allHidden: false,        // 一鍵隱藏全部立繪（保留所有編排與隊形設定）
        arrangeMode: false,      // 自由拖曳排隊模式（開啟時可全螢幕拖曳所有 free_stand 角色）
        multiScreenRelay: false, // 跨螢幕多視窗接力飛行（BroadcastChannel 同步座標）
        motionMigratedV21: true,
        aura: 'sakura',
        sticker: 'none',
        tapInteract: true,
        hideOnMobile: false,
        expandedMode: 'auto_fit', // 'auto_fit' | 'keep' | 'hide'
        pillPlatform: true,
        autoTriggers: {
            enabled: false,
            nightStartHour: 21,
            nightEndHour: 6,
            nightOutfitId: '',
            happyOutfitId: '',
            alertOutfitId: ''
        },
        outfits: []
        // outfit: { id, name, bodyType:\'half\'|\'full\', assetId, mime, size, sig, height, width, offsetX, offsetY, flipX, chromaMode:\'none\'|\'green\'|\'white\', threshold:42 }
    };

    const state = {
        cfg: loadCfg(),
        db: null,
        objectUrls: new Map(),
        thumbCache: new Map(),      // cacheKey -> PNG dataURL
        thumbRenderToken: 0,
        processedCanvases: new Map(), // key -> HTMLCanvasElement
        dom: {
            stage: null,
            modal: null,
            stageVideo: null,
            stageVideoB: null,
            previewVideo: null,
            stageCanvas: null,
            previewCanvas: null
        },
        activeTab: 'cast',          // 'cast' | 'video' | 'effects' | 'live2d'
        sideDockMode: false,        // 側邊透視調校模式（不遮擋主畫面，可邊看實景邊調）
        videoRafId: 0,
        posRafId: 0,
        lastVideoDrawTs: 0,
        lastTransformKey: '',
        bubbleTimer: null,
        tempStickerTimer: null,
        tempSticker: '',
        customRenderers: {},        // Route C plug-in adapters: { live2d: adapter }
        primaryPhysics: null,
        roamLayer: null,
        companions: new Map(),      // outfitId -> { el, wrap, media, video, workCanvas, workCtx, canvas, outfit, physics, lastDrawTs }
        roamVideoRafId: 0,
        roamRoundRobinIdx: 0,
        lastPosTickTs: 0
    };

    function clone(obj) {
        return JSON.parse(JSON.stringify(obj));
    }

    function deepMergeCfg(raw) {
        const base = clone(DEFAULT_CFG);
        if (!raw || typeof raw !== 'object') return base;
        Object.assign(base, raw);
        base.autoTriggers = Object.assign(clone(DEFAULT_CFG.autoTriggers), raw.autoTriggers || {});
        const needV21FlipReset = !raw.motionMigratedV21;
        base.outfits = Array.isArray(raw.outfits) ? raw.outfits.map((o) => {
            if (!o || typeof o !== 'object') return o;
            if (!VALID_MOTION_IDS.includes(o.motionMode)) o.motionMode = 'docked';
            if (!VALID_EDGE_IDS.includes(o.edgeMode)) o.edgeMode = 'soft_bounce';
            if (!['slow', 'normal', 'fast'].includes(o.motionSpeed)) o.motionSpeed = 'normal';
            if (needV21FlipReset || typeof o.autoFaceDir !== 'boolean') o.autoFaceDir = false;
            if (o.seamlessLoop === 'auto' || !VALID_SEAMLESS_IDS.includes(o.seamlessLoop)) o.seamlessLoop = 'glow';
            if (typeof o.standX !== 'number' || Number.isNaN(o.standX)) o.standX = 50;
            if (typeof o.standY !== 'number' || Number.isNaN(o.standY)) o.standY = 70;
            if (typeof o.standScale !== 'number' || Number.isNaN(o.standScale)) o.standScale = 1.0;
            if (typeof o.standZ !== 'number' || Number.isNaN(o.standZ)) o.standZ = 10;
            return o;
        }).filter(Boolean) : [];
        base.motionMigratedV21 = true;
        const validIds = new Set(base.outfits.map((o) => o.id));
        base.companionIds = Array.isArray(raw.companionIds)
            ? Array.from(new Set(raw.companionIds.filter((id) => validIds.has(id) && id !== base.activeOutfitId))).slice(0, MAX_SIMULTANEOUS_CAST - 1)
            : [];
        if (base.mode === 'doll') base.mode = 'video';
        if ('doll' in base) delete base.doll;
        return base;
    }

    function loadCfg() {
        try {
            const raw = localStorage.getItem(CFG_KEY);
            return raw ? deepMergeCfg(JSON.parse(raw)) : clone(DEFAULT_CFG);
        } catch (_) {
            return clone(DEFAULT_CFG);
        }
    }

    function saveCfg() {
        try {
            localStorage.setItem(CFG_KEY, JSON.stringify(state.cfg));
        } catch (e) {
            console.warn('[Wardrobe] saveCfg failed:', e);
        }
    }

    function uid(prefix) {
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    }

    function formatSize(bytes) {
        const b = Number(bytes) || 0;
        if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + ' MB';
        if (b >= 1024) return (b / 1024).toFixed(1) + ' KB';
        return b + ' B';
    }

    function esc(s) {
        return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
    }

    // ==================== IndexedDB 二進位資產庫 ====================
    function openDB() {
        if (state.db) return Promise.resolve(state.db);
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) return reject(new Error('IndexedDB 不可用'));
            const req = window.indexedDB.open(IDB_NAME, IDB_VER);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(IDB_STORE)) {
                    db.createObjectStore(IDB_STORE, { keyPath: 'id' });
                }
            };
            req.onsuccess = () => { state.db = req.result; resolve(state.db); };
            req.onerror = () => reject(req.error || new Error('開啟衣櫃資料庫失敗'));
        });
    }

    async function putAssetBlob(id, blob, meta = {}) {
        const db = await openDB();
        const prevUrl = state.objectUrls.get(id);
        if (prevUrl) {
            try { URL.revokeObjectURL(prevUrl); } catch (_) {}
            state.objectUrls.delete(id);
        }
        if (state.thumbCache) state.thumbCache.delete(id);
        deletePersistedThumb(id);
        return new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).put({
                id,
                blob,
                mime: meta.mime || blob.type || 'application/octet-stream',
                name: meta.name || id,
                size: blob.size || 0,
                updatedAt: Date.now()
            });
            tx.oncomplete = () => resolve(id);
            tx.onerror = () => reject(tx.error);
        });
    }

    async function getAssetRecord(id) {
        if (!id) return null;
        const db = await openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readonly');
            const req = tx.objectStore(IDB_STORE).get(id);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
        });
    }

    async function listAllAssetIds() {
        const db = await openDB();
        return new Promise((resolve) => {
            const tx = db.transaction(IDB_STORE, 'readonly');
            const store = tx.objectStore(IDB_STORE);
            if (typeof store.getAllKeys === 'function') {
                const req = store.getAllKeys();
                req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
                req.onerror = () => resolve([]);
            } else {
                const keys = [];
                const req = store.openCursor();
                req.onsuccess = (ev) => {
                    const cursor = ev.target.result;
                    if (cursor) { keys.push(cursor.key); cursor.continue(); }
                    else resolve(keys);
                };
                req.onerror = () => resolve(keys);
            }
        });
    }

    async function deleteAssetBlob(id) {
        if (!id) return;
        const prevUrl = state.objectUrls.get(id);
        if (prevUrl) {
            try { URL.revokeObjectURL(prevUrl); } catch (_) {}
            state.objectUrls.delete(id);
        }
        if (state.thumbCache) state.thumbCache.delete(id);
        deletePersistedThumb(id);
        const db = await openDB();
        return new Promise((resolve) => {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).delete(id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        });
    }

    async function getAssetUrl(id) {
        if (!id) return '';
        if (state.objectUrls.has(id)) return state.objectUrls.get(id);
        const rec = await getAssetRecord(id);
        if (!rec || !rec.blob) return '';
        const url = URL.createObjectURL(rec.blob);
        state.objectUrls.set(id, url);
        return url;
    }

    // ==================== 無縫綠幕去背（同便利貼立繪 Smoothstep 抗鋸齒）＋ 白底 BFS 去背 ====================
    const THUMB_STORE_KEY = 'flowsystem_wardrobe_thumbs_v1';
    let persistedThumbsCache = null;

    function loadPersistedThumbs() {
        if (persistedThumbsCache) return persistedThumbsCache;
        try {
            const raw = localStorage.getItem(THUMB_STORE_KEY);
            const parsed = raw ? JSON.parse(raw) : {};
            persistedThumbsCache = (parsed && typeof parsed === 'object') ? parsed : {};
        } catch (_) {
            persistedThumbsCache = {};
        }
        return persistedThumbsCache;
    }

    function getPersistedThumb(assetId) {
        if (!assetId) return '';
        const map = loadPersistedThumbs();
        return typeof map[assetId] === 'string' ? map[assetId] : '';
    }

    function savePersistedThumb(assetId, dataUrl) {
        if (!assetId || !dataUrl) return;
        const map = loadPersistedThumbs();
        map[assetId] = dataUrl;
        // 清理已刪除套裝的舊縮圖，節省 localStorage 空間
        try {
            const validIds = new Set((state.cfg.outfits || []).map((o) => o && o.assetId).filter(Boolean));
            Object.keys(map).forEach((k) => { if (!validIds.has(k)) delete map[k]; });
            localStorage.setItem(THUMB_STORE_KEY, JSON.stringify(map));
        } catch (_) {}
    }

    function deletePersistedThumb(assetId) {
        if (!assetId) return;
        const map = loadPersistedThumbs();
        if (assetId in map) {
            delete map[assetId];
            try { localStorage.setItem(THUMB_STORE_KEY, JSON.stringify(map)); } catch (_) {}
        }
    }

    function canvasToSafeThumbUrl(srcCanvas, maxSide = 180) {
        const sw = srcCanvas.width || 0;
        const sh = srcCanvas.height || 0;
        if (sw <= 0 || sh <= 0) return '';
        const scale = Math.min(1, maxSide / Math.max(sw, sh));
        const cw = Math.max(16, Math.round(sw * scale));
        const ch = Math.max(16, Math.round(sh * scale));
        const c = document.createElement('canvas');
        c.width = cw;
        c.height = ch;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(srcCanvas, 0, 0, cw, ch);
        const d = ctx.getImageData(0, 0, cw, ch).data;
        let opaqueCount = 0;
        const totalSamples = Math.max(1, Math.floor(d.length / 16));
        for (let i = 3; i < d.length; i += 16) {
            if (d[i] > 30) opaqueCount++;
        }
        // 去背後至少須保留 0.8% 不透明像素，絕不快取全透明空白圖
        if (opaqueCount / totalSamples < 0.008) return '';
        return c.toDataURL('image/png');
    }

    function applyLiveThumbToDom(assetId, dataUrl) {
        if (!assetId || !dataUrl || !state.dom.modal) return;
        state.dom.modal.querySelectorAll(`[data-thumb-asset="${CSS.escape(assetId)}"]`).forEach((el) => {
            el.innerHTML = `<img src="${dataUrl}" alt="">`;
        });
    }

    function applyEdgeChromaKey(imgData, mode, threshold) {
        if (mode !== 'green' && mode !== 'white') return;
        const { data, width, height } = imgData;
        const total = width * height;
        const thr = Math.max(12, Math.min(115, Number(threshold) || 42));

        // 1. 綠幕模式：採用與 avatar-live.js 同級的全域 Smoothstep 去綠幕＋去綠邊溢色＋1px 邊緣平滑
        //    可 100% 清除法杖內圈、雙馬尾與手臂間的封閉綠幕空洞，同時保留自然瞳孔與髮絲細節
        if (mode === 'green') {
            const highCut = Math.max(20, Math.round((115 - thr) * 0.65));
            const lowCut = Math.max(8, Math.round(highCut * 0.36));
            const span = Math.max(1, highCut - lowCut);
            for (let idx = 0; idx < total; idx++) {
                const o = idx * 4;
                if (data[o + 3] < 10) continue;
                const r = data[o], g = data[o + 1], b = data[o + 2];
                const rbMax = r > b ? r : b;
                const gDom = g - rbMax;
                if (g >= 92 && gDom >= highCut) {
                    data[o + 3] = 0;
                } else if (g >= 76 && gDom > lowCut) {
                    const t = Math.max(0, Math.min(1, (highCut - gDom) / span));
                    const smooth = t * t * (3 - 2 * t);
                    data[o + 3] = Math.round(data[o + 3] * smooth);
                    const neutralG = Math.round((r + b) * 0.52 + 6);
                    data[o + 1] = Math.min(g, Math.max(rbMax, neutralG));
                }
            }
            // 1px 邊緣柔化消除鋸齒
            const alphaCopy = new Uint8Array(total);
            for (let i = 0; i < total; i++) alphaCopy[i] = data[i * 4 + 3];
            for (let y = 1; y < height - 1; y++) {
                const row = y * width;
                for (let x = 1; x < width - 1; x++) {
                    const idx = row + x;
                    const a = alphaCopy[idx];
                    if (a > 0 && a < 250) {
                        const avg = (
                            alphaCopy[idx - 1] + alphaCopy[idx + 1] +
                            alphaCopy[idx - width] + alphaCopy[idx + width] + a * 2
                        ) / 6;
                        data[idx * 4 + 3] = Math.round(avg);
                    }
                }
            }
            return;
        }

        // 2. 白底模式：四邊連通 BFS 去背
        const visited = new Uint8Array(total);
        const queue = new Int32Array(total);
        let head = 0, tail = 0;
        const isBgWhite = (idx4) => {
            const r = data[idx4], g = data[idx4 + 1], b = data[idx4 + 2], a = data[idx4 + 3];
            if (a < 15) return true;
            const minC = Math.min(r, g, b);
            const maxC = Math.max(r, g, b);
            return minC >= (255 - thr) && (maxC - minC) <= Math.max(22, thr * 0.65);
        };
        const enqueue = (x, y) => {
            const p = y * width + x;
            if (visited[p]) return;
            if (isBgWhite(p * 4)) {
                visited[p] = 1;
                queue[tail++] = p;
            }
        };
        for (let x = 0; x < width; x++) { enqueue(x, 0); enqueue(x, height - 1); }
        for (let y = 1; y < height - 1; y++) { enqueue(0, y); enqueue(width - 1, y); }
        while (head < tail) {
            const p = queue[head++];
            data[p * 4 + 3] = 0;
            const x = p % width;
            const y = (p - x) / width;
            if (x > 0) enqueue(x - 1, y);
            if (x + 1 < width) enqueue(x + 1, y);
            if (y > 0) enqueue(x, y - 1);
            if (y + 1 < height) enqueue(x, y + 1);
        }
    }

    async function processImageBlobToTransparentWebP(fileBlob, chromaMode, threshold) {
        if (chromaMode === 'none') return { blob: fileBlob, mime: fileBlob.type || 'image/png' };
        const imgUrl = URL.createObjectURL(fileBlob);
        try {
            const img = await new Promise((resolve, reject) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = reject;
                el.src = imgUrl;
            });
            const maxDim = 960;
            let w = img.naturalWidth || 512;
            let h = img.naturalHeight || 512;
            if (w > maxDim || h > maxDim) {
                const r = Math.min(maxDim / w, maxDim / h);
                w = Math.round(w * r);
                h = Math.round(h * r);
            }
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, w, h);
            const imgData = ctx.getImageData(0, 0, w, h);
            applyEdgeChromaKey(imgData, chromaMode, threshold);
            ctx.putImageData(imgData, 0, 0);
            const outBlob = await new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/webp', 0.92));
            return { blob: outBlob || fileBlob, mime: outBlob ? 'image/webp' : (fileBlob.type || 'image/png') };
        } finally {
            URL.revokeObjectURL(imgUrl);
        }
    }

    // ==================== 懸浮舞台 DOM 與渲染引擎 ====================
    function getActiveOutfit() {
        if (!state.cfg.outfits.length) return null;
        return state.cfg.outfits.find((o) => o.id === state.cfg.activeOutfitId) || state.cfg.outfits[0];
    }

    function ensureStageDOM() {
        if (state.dom.stage) return state.dom.stage;
        const stage = document.createElement('div');
        stage.id = 'fswWardrobeStage';
        stage.innerHTML = `
            <div class="fsw-stage-inner" id="fswStageInner">
                <div class="fsw-aura-layer" id="fswAuraLayer" data-aura="none"></div>
                <div class="fsw-media-wrap" id="fswMediaWrap"></div>
                <div class="fsw-sticker-badge is-hidden" id="fswStickerBadge"></div>
                <div class="fsw-speech-bubble" id="fswSpeechBubble"></div>
            </div>
        `;
        document.body.appendChild(stage);
        state.dom.stage = stage;

        const mediaWrap = stage.querySelector('#fswMediaWrap');
        mediaWrap.addEventListener('click', (e) => {
            if (!state.cfg.tapInteract) return;
            e.stopPropagation();
            triggerTapReaction();
        });
        return stage;
    }

    function renderAuraAndSticker(container) {
        if (!container) return;
        const auraEl = container.querySelector('.fsw-aura-layer');
        const stickerEl = container.querySelector('.fsw-sticker-badge');
        const auraObj = AURAS.find((a) => a.id === state.cfg.aura) || AURAS[0];
        if (auraEl) {
            auraEl.dataset.aura = auraObj.id;
            auraEl.innerHTML = auraObj.particles.map((p) => `<span class="fsw-aura-particle">${p}</span>`).join('');
        }
        const activeStickerId = state.tempSticker || state.cfg.sticker;
        const stickerObj = STICKERS.find((s) => s.id === activeStickerId) || STICKERS[0];
        if (stickerEl) {
            if (stickerObj.id === 'none' || !stickerObj.icon) {
                stickerEl.classList.add('is-hidden');
                stickerEl.textContent = '';
            } else {
                stickerEl.classList.remove('is-hidden');
                stickerEl.textContent = stickerObj.icon;
            }
        }
    }

    function showSpeechBubble(text, ms = 2600) {
        const bubble = state.dom.stage && state.dom.stage.querySelector('#fswSpeechBubble');
        if (!bubble) return;
        bubble.textContent = text;
        bubble.classList.add('is-shown');
        if (state.bubbleTimer) clearTimeout(state.bubbleTimer);
        state.bubbleTimer = setTimeout(() => {
            bubble.classList.remove('is-shown');
        }, ms);
    }

    function triggerTapReaction() {
        const lines = [
            '今天的財務進度也要穩穩推進喔 ✨',
            '喵～要記得檢查一下配息日曆嗎？',
            '需要換一套衣服轉換心情嗎？ 👗',
            '我在這裡陪你顧著資產看板喔 💕'
        ];
        const msg = lines[Math.floor(Math.random() * lines.length)];
        const wraps = [
            state.dom.stage && state.dom.stage.querySelector('#fswMediaWrap'),
            state.dom.modal && state.dom.modal.querySelector('#fswPreviewMediaWrap')
        ].filter(Boolean);
        wraps.forEach((w) => {
            w.classList.remove('fsw-tap-bounce');
            void w.offsetWidth;
            w.classList.add('fsw-tap-bounce');
        });
        state.tempSticker = 'heart';
        renderAuraAndSticker(state.dom.stage);
        if (state.dom.modal) renderAuraAndSticker(state.dom.modal.querySelector('#fswPreviewStage'));
        if (state.tempStickerTimer) clearTimeout(state.tempStickerTimer);
        state.tempStickerTimer = setTimeout(() => {
            state.tempSticker = '';
            renderAuraAndSticker(state.dom.stage);
            if (state.dom.modal) renderAuraAndSticker(state.dom.modal.querySelector('#fswPreviewStage'));
        }, 2200);
        showSpeechBubble(msg, 2400);
    }

    function stopVideoLoop(clearCanvasRefs = true) {
        if (state.videoRafId) {
            cancelAnimationFrame(state.videoRafId);
            state.videoRafId = 0;
        }
        [state.dom.stageVideo, state.dom.stageVideoB].forEach((v) => {
            if (!v) return;
            try { v.pause(); v.removeAttribute('src'); v.load(); } catch (_) {}
        });
        state.dom.stageVideo = null;
        state.dom.stageVideoB = null;
        if (clearCanvasRefs) {
            state.dom.stageCanvas = null;
            state.dom.previewCanvas = null;
        }
    }

    function createSilentInlineVideo(url, loopFlag) {
        const v = document.createElement('video');
        v.src = url;
        v.muted = true;
        v.defaultMuted = true;
        v.loop = !!loopFlag;
        v.playsInline = true;
        v.autoplay = false;
        v.preload = 'auto';
        v.setAttribute('playsinline', '');
        v.setAttribute('webkit-playsinline', '');
        v.setAttribute('muted', '');
        return v;
    }

    // ==================== WebGL 1.0 GPU 硬體加速去背引擎（零 CPU getImageData 回讀） ====================
    let sharedWebGLKeyer = null;
    let webglKeyerFailed = false;

    function getSharedWebGLKeyer() {
        if (webglKeyerFailed) return null;
        if (sharedWebGLKeyer && !sharedWebGLKeyer.lost) return sharedWebGLKeyer;
        try {
            const glCanvas = document.createElement('canvas');
            const gl = glCanvas.getContext('webgl', {
                alpha: true,
                premultipliedAlpha: false,
                antialias: false,
                depth: false,
                stencil: false,
                preserveDrawingBuffer: true,
                powerPreference: 'high-performance'
            }) || glCanvas.getContext('experimental-webgl', {
                alpha: true,
                premultipliedAlpha: false,
                preserveDrawingBuffer: true
            });
            if (!gl) {
                webglKeyerFailed = true;
                return null;
            }

            const vsSrc = `
                attribute vec2 aPos;
                varying vec2 vUv;
                void main() {
                    vUv = vec2((aPos.x + 1.0) * 0.5, 1.0 - (aPos.y + 1.0) * 0.5);
                    gl_Position = vec4(aPos, 0.0, 1.0);
                }
            `;
            const fsSrc = `
                precision mediump float;
                uniform sampler2D uTex;
                uniform int uMode;
                uniform float uThr;
                varying vec2 vUv;
                void main() {
                    vec4 c = texture2D(uTex, vUv);
                    vec3 rgb = c.rgb;
                    float alpha = c.a;

                    if (uMode == 1) {
                        // 綠幕去背：保留暗部翠綠瞳孔，平滑羽化邊緣並去除白羽／髮絲綠溢色 (despill)
                        float maxRB = max(rgb.r, rgb.b);
                        float gExcess = rgb.g - maxRB;
                        if (rgb.g > 0.22 && gExcess > 0.02) {
                            float lo = max(0.03, uThr * 0.55);
                            float hi = max(lo + 0.06, uThr * 1.30);
                            float keyAmt = smoothstep(lo, hi, gExcess);
                            // 強烈純綠背景加強判定
                            if (rgb.g > 0.42 && gExcess > uThr * 0.85) {
                                keyAmt = max(keyAmt, smoothstep(uThr * 0.72, uThr * 1.12, gExcess));
                            }
                            alpha *= (1.0 - keyAmt);
                            // 邊緣去綠溢色（讓白色翅膀、銀髮邊緣純淨無綠邊）
                            float spill = smoothstep(lo * 0.55, hi, gExcess);
                            if (spill > 0.01) {
                                float neutral = (rgb.r + rgb.b) * 0.5;
                                rgb.g = mix(rgb.g, min(rgb.g, max(maxRB, neutral)), spill * 0.92);
                            }
                        }
                    } else if (uMode == 2) {
                        // 白底去背
                        float minC = min(rgb.r, min(rgb.g, rgb.b));
                        float maxC = max(rgb.r, max(rgb.g, rgb.b));
                        float chroma = maxC - minC;
                        float whiteCut = clamp(1.0 - uThr * 1.25, 0.55, 0.96);
                        if (minC > whiteCut && chroma < 0.16) {
                            float wAmt = smoothstep(whiteCut, min(0.99, whiteCut + 0.09), minC) * (1.0 - smoothstep(0.06, 0.16, chroma));
                            alpha *= (1.0 - wAmt);
                        }
                    }

                    gl_FragColor = vec4(rgb, alpha);
                }
            `;

            const compile = (type, src) => {
                const sh = gl.createShader(type);
                gl.shaderSource(sh, src);
                gl.compileShader(sh);
                if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
                    gl.deleteShader(sh);
                    return null;
                }
                return sh;
            };
            const vs = compile(gl.VERTEX_SHADER, vsSrc);
            const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
            if (!vs || !fs) {
                webglKeyerFailed = true;
                return null;
            }
            const prog = gl.createProgram();
            gl.attachShader(prog, vs);
            gl.attachShader(prog, fs);
            gl.linkProgram(prog);
            if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
                webglKeyerFailed = true;
                return null;
            }

            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            const locPos = gl.getAttribLocation(prog, 'aPos');
            gl.enableVertexAttribArray(locPos);
            gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, 0, 0);

            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

            const uModeLoc = gl.getUniformLocation(prog, 'uMode');
            const uThrLoc = gl.getUniformLocation(prog, 'uThr');

            const instance = {
                canvas: glCanvas,
                gl,
                lost: false,
                render(videoEl, chromaMode, threshold, tw, th) {
                    if (this.lost || !videoEl || videoEl.readyState < 2) return false;
                    if (glCanvas.width !== tw || glCanvas.height !== th) {
                        glCanvas.width = tw;
                        glCanvas.height = th;
                        gl.viewport(0, 0, tw, th);
                    }
                    gl.useProgram(prog);
                    gl.bindTexture(gl.TEXTURE_2D, tex);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoEl);
                    const modeInt = chromaMode === 'green' ? 1 : chromaMode === 'white' ? 2 : 0;
                    const thrNorm = Math.max(0.05, Math.min(0.48, (Number(threshold) || 42) / 255));
                    gl.uniform1i(uModeLoc, modeInt);
                    gl.uniform1f(uThrLoc, thrNorm);
                    gl.clearColor(0, 0, 0, 0);
                    gl.clear(gl.COLOR_BUFFER_BIT);
                    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                    return true;
                }
            };

            glCanvas.addEventListener('webglcontextlost', (e) => {
                e.preventDefault();
                instance.lost = true;
            }, false);

            sharedWebGLKeyer = instance;
            return instance;
        } catch (_) {
            webglKeyerFailed = true;
            return null;
        }
    }

    function keyVideoFrameGpuOrCpu(videoEl, targetCanvas, targetCtx, chromaMode, threshold, tw, th) {
        if (targetCanvas.width !== tw || targetCanvas.height !== th) {
            targetCanvas.width = tw;
            targetCanvas.height = th;
        }
        const keyer = getSharedWebGLKeyer();
        if (keyer && keyer.render(videoEl, chromaMode, threshold, tw, th)) {
            targetCtx.clearRect(0, 0, tw, th);
            targetCtx.drawImage(keyer.canvas, 0, 0, tw, th);
            return true;
        }
        // Fallback: 原 CPU Canvas 2D 去背（僅在裝置不支援 WebGL 時觸發）
        targetCtx.drawImage(videoEl, 0, 0, tw, th);
        const imgData = targetCtx.getImageData(0, 0, tw, th);
        applyEdgeChromaKey(imgData, chromaMode, threshold);
        targetCtx.putImageData(imgData, 0, 0);
        return false;
    }

    function drawFourPointStar(ctx, cx, cy, r, alpha, color) {
        if (alpha <= 0.01 || r <= 0.5) return;
        ctx.save();
        ctx.globalAlpha = Math.min(1, alpha);
        ctx.translate(cx, cy);
        ctx.fillStyle = color;
        ctx.beginPath();
        const inner = r * 0.24;
        for (let i = 0; i < 8; i++) {
            const ang = (i * Math.PI) / 4;
            const rad = (i % 2 === 0) ? r : inner;
            const px = Math.cos(ang) * rad;
            const py = Math.sin(ang) * rad;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
    }

    function compositeSeamlessFrames(outCtx, canvasA, canvasB, tw, th, rawP, style) {
        const p = Math.max(0, Math.min(1, rawP));
        const blend = p * p * (3 - 2 * p); // smoothstep
        const pulse = Math.sin(blend * Math.PI); // 0 -> 1 -> 0 at midpoint

        // 1. 等亮度基礎融合（sqrt 補償曲線，解決雙半透明疊加在透明底上變薄變暗的問題）
        const alphaA = Math.min(1, Math.sqrt(Math.max(0, 1 - blend)) * 1.06);
        const alphaB = Math.min(1, Math.sqrt(Math.max(0, blend)) * 1.06);
        outCtx.globalCompositeOperation = 'source-over';
        outCtx.globalAlpha = alphaA;
        outCtx.drawImage(canvasA, 0, 0, tw, th);
        outCtx.globalAlpha = alphaB;
        outCtx.drawImage(canvasB, 0, 0, tw, th);

        // 2. 聖光柔輝 / 星芒閃耀：沿角色輪廓做原生 lighter 加亮（零方框痕、完全不變暗）
        if (style === 'glow' || style === 'sparkle') {
            const glowStrength = (style === 'sparkle' ? 0.34 : 0.28) * pulse;
            if (glowStrength > 0.01) {
                outCtx.globalCompositeOperation = 'lighter';
                outCtx.globalAlpha = glowStrength;
                outCtx.drawImage(canvasA, 0, 0, tw, th);
                outCtx.drawImage(canvasB, 0, 0, tw, th);
                outCtx.globalCompositeOperation = 'source-over';
            }
        }

        // 3. 星芒閃耀：在角色羽翼與身周綻放柔和星芒粒子
        if (style === 'sparkle' && pulse > 0.04) {
            outCtx.globalCompositeOperation = 'lighter';
            const minSide = Math.min(tw, th);
            const stars = [
                { fx: 0.50, fy: 0.22, dx: 0.00, dy: -0.05, sz: 0.048, col: '#fffbeb' },
                { fx: 0.28, fy: 0.36, dx: -0.06, dy: -0.03, sz: 0.042, col: '#ffffff' },
                { fx: 0.72, fy: 0.34, dx: 0.06, dy: -0.03, sz: 0.044, col: '#fef3c7' },
                { fx: 0.36, fy: 0.56, dx: -0.05, dy: 0.03, sz: 0.036, col: '#ffffff' },
                { fx: 0.65, fy: 0.58, dx: 0.05, dy: 0.03, sz: 0.038, col: '#fef08a' },
                { fx: 0.44, fy: 0.42, dx: -0.03, dy: -0.04, sz: 0.030, col: '#ffffff' },
                { fx: 0.58, fy: 0.45, dx: 0.03, dy: -0.04, sz: 0.032, col: '#fffbeb' }
            ];
            for (let i = 0; i < stars.length; i++) {
                const st = stars[i];
                const sx = (st.fx + st.dx * blend) * tw;
                const sy = (st.fy + st.dy * blend) * th;
                const r = minSide * st.sz * (0.45 + 0.75 * pulse);
                drawFourPointStar(outCtx, sx, sy, r, pulse * 0.9, st.col);
            }
            outCtx.globalCompositeOperation = 'source-over';
        }
        outCtx.globalAlpha = 1;
    }

    function startChromaVideoLoop(url, chromaMode, threshold, assetId, seamlessMode = 'glow') {
        stopVideoLoop(false);
        const enableSeamless = seamlessMode !== 'off';
        const vidA = createSilentInlineVideo(url, true);
        const vidB = enableSeamless ? createSilentInlineVideo(url, true) : null;
        state.dom.stageVideo = vidA;
        state.dom.stageVideoB = vidB;

        let activeVid = vidA;
        let standbyVid = vidB;
        let isCrossfading = false;
        let thumbSaved = false;

        const workA = document.createElement('canvas');
        const wCtxA = workA.getContext('2d');
        const workB = document.createElement('canvas');
        const wCtxB = workB.getContext('2d');
        const outCanvas = document.createElement('canvas');
        const outCtx = outCanvas.getContext('2d');
        const headSnap = document.createElement('canvas');
        const headSnapCtx = headSnap.getContext('2d');
        let hasHeadSnap = false;

        const keyVideoToCanvas = (videoEl, cnv, ctx, tw, th) => {
            keyVideoFrameGpuOrCpu(videoEl, cnv, ctx, chromaMode, threshold, tw, th);
        };

        const tick = (ts) => {
            if (state.dom.stageVideo !== vidA) return;
            state.videoRafId = requestAnimationFrame(tick);
            if (document.hidden || isWorkspaceSleeping()) return;
            const stageVisible = !!(state.dom.stage && state.dom.stage.classList.contains('is-visible'));
            const modalOpen = !!(state.dom.modal && state.dom.modal.classList.contains('is-open'));
            if (!stageVisible && !modalOpen) return;
            if (activeVid.readyState < 2 || !activeVid.videoWidth || !activeVid.videoHeight) return;

            const totalChroma = getActiveChromaVideoCount();
            const isMobile = window.innerWidth <= 640;
            const minInterval = isMobile
                ? (totalChroma >= 4 ? 68 : totalChroma >= 3 ? 52 : 38)
                : (totalChroma >= 4 ? 44 : 33);
            if (ts - state.lastVideoDrawTs < minInterval) return;
            state.lastVideoDrawTs = ts;

            const maxH = isMobile
                ? (totalChroma >= 4 ? 240 : totalChroma >= 3 ? 300 : 400)
                : (totalChroma >= 4 ? 340 : 460);
            const scale = Math.min(1, maxH / activeVid.videoHeight);
            const tw = Math.max(2, Math.round(activeVid.videoWidth * scale));
            const th = Math.max(2, Math.round(activeVid.videoHeight * scale));

            keyVideoToCanvas(activeVid, workA, wCtxA, tw, th);

            // 擷取開頭去背快取影格，供縮圖與多立繪省電單軌尾端淡融使用
            if (!hasHeadSnap && activeVid.currentTime < 0.8) {
                headSnap.width = tw;
                headSnap.height = th;
                headSnapCtx.clearRect(0, 0, tw, th);
                headSnapCtx.drawImage(workA, 0, 0);
                hasHeadSnap = true;
            }
            if (assetId && !thumbSaved) {
                try {
                    const liveThumb = canvasToSafeThumbUrl(workA, 180);
                    if (liveThumb) {
                        thumbSaved = true;
                        savePersistedThumb(assetId, liveThumb);
                        applyLiveThumbToDom(assetId, liveThumb);
                    }
                } catch (_) {}
            }

            if (outCanvas.width !== tw || outCanvas.height !== th) {
                outCanvas.width = tw;
                outCanvas.height = th;
            }
            outCtx.clearRect(0, 0, tw, th);

            const dur = Number(activeVid.duration) || 0;
            const cur = Number(activeVid.currentTime) || 0;
            const remain = dur > 0 ? (dur - cur) : 99;
            const fadeDur = dur >= 2.2 ? Math.min(0.85, Math.max(0.4, dur * 0.11)) : 0;
            // 僅在同場 <= 2 隻影片時啟用雙軌 A/B 接力（避免手機多隻同時佔滿解碼器）
            const useDualDeck = !!(enableSeamless && standbyVid && fadeDur > 0 && totalChroma <= 2);

            if (useDualDeck && remain <= fadeDur) {
                if (!isCrossfading) {
                    isCrossfading = true;
                    try { standbyVid.currentTime = 0; } catch (_) {}
                    standbyVid.play().catch(() => {});
                }
                const rawP = Math.max(0, Math.min(1, 1 - (remain / fadeDur)));
                const effStyle = (seamlessMode === 'auto' || !VALID_SEAMLESS_IDS.includes(seamlessMode)) ? 'glow' : seamlessMode;

                if (standbyVid.readyState >= 2 && standbyVid.videoWidth > 0) {
                    keyVideoToCanvas(standbyVid, workB, wCtxB, tw, th);
                    compositeSeamlessFrames(outCtx, workA, workB, tw, th, rawP, effStyle);
                } else {
                    outCtx.drawImage(workA, 0, 0);
                }

                // 提前於最後 0.08 秒完成無縫交棒，完全避開 Safari seek(0) 硬體停頓
                if (remain <= 0.08 && standbyVid.readyState >= 2) {
                    const prev = activeVid;
                    activeVid = standbyVid;
                    standbyVid = prev;
                    isCrossfading = false;
                    try { standbyVid.pause(); standbyVid.currentTime = 0; } catch (_) {}
                }
            } else if (enableSeamless && fadeDur > 0 && hasHeadSnap && remain <= Math.min(0.55, fadeDur)) {
                // 多隻同場省電模式：零額外影片解碼，用開頭去背快取做平滑尾端淡融
                const tailWindow = Math.min(0.55, fadeDur);
                const rawP = Math.max(0, Math.min(1, 1 - (remain / tailWindow)));
                const effStyle = (seamlessMode === 'auto' || !VALID_SEAMLESS_IDS.includes(seamlessMode)) ? 'glow' : seamlessMode;
                compositeSeamlessFrames(outCtx, workA, headSnap, tw, th, rawP, effStyle);
            } else {
                if (isCrossfading && standbyVid) {
                    isCrossfading = false;
                    try { standbyVid.pause(); standbyVid.currentTime = 0; } catch (_) {}
                }
                outCtx.drawImage(workA, 0, 0);
            }

            [state.dom.stageCanvas, state.dom.previewCanvas].forEach((target) => {
                if (!target || !target.isConnected) return;
                if (target.width !== tw || target.height !== th) {
                    target.width = tw;
                    target.height = th;
                }
                const tCtx = target.getContext('2d');
                tCtx.clearRect(0, 0, tw, th);
                tCtx.drawImage(outCanvas, 0, 0);
            });
        };
        vidA.play().catch(() => {});
        state.videoRafId = requestAnimationFrame(tick);
    }

    async function mountContentIntoWrap(wrapEl, isPreview) {
        if (!wrapEl) return;
        wrapEl.innerHTML = '';
        wrapEl.classList.toggle('is-interactive', !!state.cfg.tapInteract && !isPreview);

        const mode = state.cfg.mode;
        if (mode === 'live2d') {
            const adapter = state.customRenderers.live2d;
            if (adapter && typeof adapter.mount === 'function') {
                adapter.mount(wrapEl, { isPreview, cfg: state.cfg });
            } else {
                wrapEl.innerHTML = `<div style="font-size:12px;color:#64748b;background:rgba(255,255,255,0.88);padding:8px 12px;border-radius:12px;text-align:center;">🔮 路線 C Live2D 插槽已就緒<br>待掛載模型外掛</div>`;
            }
            return;
        }

        // Mode A: 動態套裝 (video / image)
        const outfit = getActiveOutfit();
        if (!outfit) {
            wrapEl.innerHTML = `<div style="font-size:12px;color:#64748b;background:rgba(255,255,255,0.88);padding:8px 12px;border-radius:12px;text-align:center;">👗 衣櫃尚無套裝<br>可一鍵匯入原便利貼立繪</div>`;
            return;
        }
        const url = await getAssetUrl(outfit.assetId);
        if (!url) return;

        const isVideo = String(outfit.mime || '').startsWith('video/');
        const needChroma = outfit.chromaMode === 'green' || outfit.chromaMode === 'white';

        if (isVideo) {
            if (needChroma) {
                const c = document.createElement('canvas');
                c.className = 'fsw-outfit-media';
                wrapEl.appendChild(c);
                if (isPreview) state.dom.previewCanvas = c;
                else state.dom.stageCanvas = c;
            } else {
                const v = document.createElement('video');
                v.className = 'fsw-outfit-media';
                v.src = url;
                v.muted = true;
                v.loop = true;
                v.playsInline = true;
                v.autoplay = true;
                v.play().catch(() => {});
                wrapEl.appendChild(v);
            }
        } else {
            const img = document.createElement('img');
            img.className = 'fsw-outfit-media';
            img.src = url;
            img.alt = outfit.name || '立繪套裝';
            wrapEl.appendChild(img);
        }
    }

    async function renderStageAll() {
        ensureStageDOM();
        document.body.classList.toggle('fsw-wardrobe-active', !!state.cfg.enabled);

        const stageInner = state.dom.stage.querySelector('#fswStageInner');
        const activeGeom = getActiveGeometry();
        stageInner.classList.toggle('is-flipped', !!activeGeom.flipX);

        stopVideoLoop();
        await mountContentIntoWrap(state.dom.stage.querySelector('#fswMediaWrap'), false);
        renderAuraAndSticker(state.dom.stage);

        if (state.dom.modal && state.dom.modal.classList.contains('is-open')) {
            const pStage = state.dom.modal.querySelector('#fswPreviewStage');
            const pInner = state.dom.modal.querySelector('#fswPreviewInner');
            if (pInner) pInner.classList.toggle('is-flipped', !!activeGeom.flipX);
            await mountContentIntoWrap(state.dom.modal.querySelector('#fswPreviewMediaWrap'), true);
            renderAuraAndSticker(pStage);
            syncPreviewGeometry();
            updatePreviewMeta();
        }

        // 若為需要即時去背的影片，啟動單一共享去背迴圈（主舞台＋預覽同步繪製）
        if (state.cfg.mode === 'video') {
            const outfit = getActiveOutfit();
            if (outfit && String(outfit.mime || '').startsWith('video/') && (outfit.chromaMode === 'green' || outfit.chromaMode === 'white')) {
                const url = await getAssetUrl(outfit.assetId);
                if (url) startChromaVideoLoop(url, outfit.chromaMode, outfit.threshold, outfit.assetId, outfit.seamlessLoop || 'glow');
            }
        }

        state.lastTransformKey = '';
        await syncCompanionActors();
        syncPositionLoop();
    }

    function getActiveGeometry() {
        const o = getActiveOutfit();
        if (o) {
            return {
                height: o.height || (o.bodyType === 'full' ? 340 : 250),
                width: o.width || (o.bodyType === 'full' ? 240 : 280),
                offsetX: o.offsetX || 0,
                offsetY: o.offsetY != null ? o.offsetY : 18,
                flipX: !!o.flipX
            };
        }
        return { height: 260, width: 260, offsetX: 0, offsetY: 18, flipX: false };
    }

    function syncPreviewGeometry() {
        if (!state.dom.modal) return;
        const pStage = state.dom.modal.querySelector('#fswPreviewStage');
        const pHud = state.dom.modal.querySelector('#fswPreviewHud');
        const g = getActiveGeometry();
        // 預覽框高 320px，採 0.56 比例縮放，完整對應高度(120~540px)、寬度與相對「今日待辦」的 X/Y 位移
        const scale = window.innerWidth <= 760 ? 0.44 : 0.56;
        const pw = Math.max(60, Math.round((parseInt(g.width, 10) || 240) * scale));
        const ph = Math.max(60, Math.round((parseInt(g.height, 10) || 260) * scale));
        const px = Math.round((parseInt(g.offsetX, 10) || 0) * scale);
        const py = Math.round((parseInt(g.offsetY, 10) || 0) * scale);
        if (pStage) {
            pStage.style.width = `${pw}px`;
            pStage.style.height = `${ph}px`;
            pStage.style.transform = `translate(calc(-50% + ${px}px), ${py}px)`;
        }
        if (pHud) {
            pHud.textContent = `高 ${g.height} × 寬 ${g.width} ｜ X:${g.offsetX} Y:${g.offsetY}`;
        }
    }

    function hasRenderableContent() {
        if (state.cfg.mode === 'video') return state.cfg.outfits.length > 0;
        return !!state.customRenderers.live2d;
    }

    // ==================== 多立繪同場引擎與 5 種行動物理 ====================
    function getActiveChromaVideoCount() {
        let count = state.dom.stageVideo ? 1 : 0;
        state.companions.forEach((c) => { if (c && c.video) count++; });
        return count;
    }

    function getCastOutfitIds() {
        const ids = [];
        const primary = getActiveOutfit();
        if (primary) ids.push(primary.id);
        (state.cfg.companionIds || []).forEach((id) => {
            if (id && !ids.includes(id) && state.cfg.outfits.some((o) => o.id === id) && ids.length < MAX_SIMULTANEOUS_CAST) {
                ids.push(id);
            }
        });
        return ids;
    }

    function pickPeripheralSpot(vw, vh, w, h, seedIdx = 0) {
        const spots = [
            { x: vw * 0.14 - w * 0.5, y: vh * 0.24 - h * 0.5 },
            { x: vw * 0.86 - w * 0.5, y: vh * 0.24 - h * 0.5 },
            { x: vw * 0.84 - w * 0.5, y: vh * 0.62 - h * 0.5 },
            { x: vw * 0.16 - w * 0.5, y: vh * 0.62 - h * 0.5 },
            { x: vw * 0.50 - w * 0.5, y: vh * 0.20 - h * 0.5 }
        ];
        const s = spots[Math.abs(seedIdx) % spots.length];
        return {
            x: Math.max(-w * 0.12, Math.min(vw - w * 0.88, s.x + (Math.random() - 0.5) * 32)),
            y: Math.max(10, Math.min(vh - h * 0.9, s.y + (Math.random() - 0.5) * 28))
        };
    }

    function createActorPhysics(mode, vw, vh, w, h, seedIdx = 0) {
        const phase = (seedIdx * 1.7 + Math.random() * 6.28) % 6.28;
        const dir = (seedIdx % 2 === 0 ? 1 : -1);
        const padX = Math.max(40, vw - w);
        const padY = Math.max(40, vh - h);
        let x = ((seedIdx * 0.23 + 0.18 + Math.random() * 0.25) % 0.72) * padX;
        let y = 28 + ((seedIdx * 0.19 + 0.12 + Math.random() * 0.22) % 0.55) * padY;
        let vx = dir * (mode === 'run' ? 86 : mode === 'fly' ? 56 : mode === 'diagonal_depth' ? 58 : 24);
        let vy = mode === 'float' ? (dir * 16) : mode === 'diagonal_depth' ? 24 : 0;

        if (mode === 'run') {
            y = Math.max(14, vh - h - 14);
        } else if (mode === 'fly') {
            y = Math.max(18, Math.min(vh * 0.58 - h * 0.5, 36 + (seedIdx % 3) * (padY * 0.2)));
        } else if (mode === 'hover_glide') {
            const sp = pickPeripheralSpot(vw, vh, w, h, seedIdx);
            x = sp.x; y = sp.y; vx = 0; vy = 0;
        } else if (mode === 'diagonal_depth') {
            x = dir > 0 ? -w * 0.35 : vw - w * 0.65;
            y = Math.max(12, vh * 0.14);
            vx = dir * 64;
            vy = 26;
        } else if (mode === 'depth_roam') {
            x = vw * 0.5 - w * 0.5;
            y = vh * 0.42 - h * 0.5;
        } else if (mode === 'corner_guard') {
            const corners = [
                { x: vw - w * 0.92 - 8, y: vh - h - 22 },
                { x: -w * 0.08 + 8, y: vh - h - 22 },
                { x: vw - w * 0.92 - 8, y: 24 },
                { x: -w * 0.08 + 8, y: 24 }
            ];
            const c = corners[Math.abs(seedIdx) % corners.length];
            x = c.x; y = c.y;
        }

        return {
            mode,
            seedIdx,
            x, y, vx, vy,
            targetVx: vx,
            targetVy: vy,
            facing: dir,
            phase,
            freq: 0.85 + (seedIdx % 4) * 0.16,
            tilt: 0,
            scaleX: 1,
            scaleY: 1,
            alpha: 1,
            wrapPause: 0,
            // Fade warp state
            fadeState: 'visible', // 'visible' | 'out' | 'in'
            fadeT: 1,
            // Hover glide state
            hoverState: 'stay',   // 'stay' | 'glide'
            hoverTimer: 3.5 + (seedIdx % 3) * 1.4,
            hoverStartX: x,
            hoverStartY: y,
            hoverTargetX: x,
            hoverTargetY: y,
            hoverDur: 2.6,
            hoverSpotIdx: seedIdx,
            // Bounce state
            hopState: 'rest',
            hopTimer: 0.25 + (seedIdx % 3) * 0.3,
            hopDuration: 0.78,
            hopHeight: 50 + (seedIdx % 3) * 16,
            hopStartX: x,
            hopStartY: y,
            hopDx: dir * 100,
            hopDy: 0,
            squishTimer: 0
        };
    }

    function applyBoundaryBehavior(ph, edgeMode, sdt, vw, vh, w, h, allowVerticalWrap = false) {
        // 允許翅膀／衣角自然超出螢幕邊緣約 16%，消除「窄框」壓迫感
        const bleedX = w * 0.16;
        const softMinX = -bleedX;
        const softMaxX = vw - w + bleedX;
        const softMinY = -h * 0.08;
        const softMaxY = vh - h + h * 0.08;

        if (edgeMode === 'wrap') {
            if (ph.wrapPause > 0) {
                ph.wrapPause = Math.max(0, ph.wrapPause - sdt);
                ph.alpha = 0;
                return true;
            }
            const outRight = ph.vx > 0 && ph.x > vw + w * 0.08;
            const outLeft = ph.vx < 0 && ph.x < -w * 1.08;
            const outBottom = allowVerticalWrap && ph.vy > 0 && ph.y > vh + h * 0.06;
            const outTop = allowVerticalWrap && ph.vy < 0 && ph.y < -h * 1.06;
            if (outRight || outLeft || outBottom || outTop) {
                ph.wrapPause = 0.45;
                ph.alpha = 0;
                ph._requestLoopReset = true;
                if (outRight) ph.x = -w * 0.96;
                else if (outLeft) ph.x = vw - w * 0.04;
                if (allowVerticalWrap) {
                    if (outBottom) ph.y = -h * 0.45;
                    else if (outTop) ph.y = vh - h * 0.55;
                } else if (ph.mode === 'fly' || ph.mode === 'float') {
                    const bandH = Math.max(60, vh * 0.62 - h);
                    ph.y = Math.max(16, 20 + Math.random() * bandH);
                }
                return true;
            }
            ph.alpha = Math.min(1, ph.alpha + sdt * 3.2);
            return false;
        }

        if (edgeMode === 'fade_warp') {
            const nearEdge = ph.x < -w * 0.22 || ph.x > vw - w * 0.78 || (allowVerticalWrap && (ph.y > vh - h * 0.7 || ph.y < -h * 0.25));
            if (ph.fadeState === 'visible' && nearEdge) {
                ph.fadeState = 'out';
            }
            if (ph.fadeState === 'out') {
                ph.fadeT = Math.max(0, ph.fadeT - sdt * 1.6);
                ph.alpha = ph.fadeT;
                if (ph.fadeT <= 0.01) {
                    ph._requestLoopReset = true;
                    // 從另一側優雅重新降臨
                    if (ph.vx >= 0) ph.x = -w * 0.12 + 12;
                    else ph.x = vw - w * 0.88 - 12;
                    if (ph.mode !== 'run') {
                        const bandH = Math.max(60, vh * 0.62 - h);
                        ph.y = Math.max(16, 20 + Math.random() * bandH);
                    }
                    ph.fadeState = 'in';
                }
            } else if (ph.fadeState === 'in') {
                ph.fadeT = Math.min(1, ph.fadeT + sdt * 1.4);
                ph.alpha = ph.fadeT;
                if (ph.fadeT >= 0.99) {
                    ph.fadeState = 'visible';
                    ph.alpha = 1;
                }
            } else {
                ph.alpha = 1;
            }
            return false;
        }

        // soft_bounce (預設)：柔和減速轉彎，平滑回彈不硬撞
        ph.alpha = 1;
        const speedMag = Math.max(24, Math.abs(ph.targetVx || ph.vx || 56));
        const turnZone = Math.max(28, Math.min(72, vw * 0.12));
        if (ph.x < softMinX + turnZone && ph.targetVx < 0) {
            ph.targetVx = speedMag;
        } else if (ph.x > softMaxX - turnZone && ph.targetVx > 0) {
            ph.targetVx = -speedMag;
        }
        // 平滑慣性轉向（避免瞬間從 +60 變 -60）
        ph.vx += (ph.targetVx - ph.vx) * Math.min(1, sdt * 2.8);
        if (ph.x < softMinX) { ph.x = softMinX; ph.vx = Math.abs(ph.vx); ph.targetVx = speedMag; }
        if (ph.x > softMaxX) { ph.x = softMaxX; ph.vx = -Math.abs(ph.vx); ph.targetVx = -speedMag; }

        if (allowVerticalWrap) {
            const vMag = Math.max(16, Math.abs(ph.targetVy || ph.vy || 22));
            if (ph.y < softMinY + 24 && ph.targetVy < 0) ph.targetVy = vMag;
            else if (ph.y > softMaxY - 24 && ph.targetVy > 0) ph.targetVy = -vMag;
            ph.vy += (ph.targetVy - ph.vy) * Math.min(1, sdt * 2.5);
            if (ph.y < softMinY) { ph.y = softMinY; ph.vy = Math.abs(ph.vy); ph.targetVy = vMag; }
            if (ph.y > softMaxY) { ph.y = softMaxY; ph.vy = -Math.abs(ph.vy); ph.targetVy = -vMag; }
        }
        return false;
    }

    function stepActorPhysics(ph, mode, edgeMode, speedKey, dt, vw, vh, w, h, outfitOffsetX = 0, outfitOffsetY = 0) {
        const mult = MOTION_SPEED_MULT[speedKey] || 1.0;
        const sdt = Math.min(0.06, Math.max(0.004, dt)) * mult;
        ph.phase += sdt * ph.freq;
        ph.scaleX = 1;
        ph.scaleY = 1;
        ph.tilt = 0;
        ph.alpha = 1;

        const minX = -w * 0.14;
        const maxX = Math.max(minX + 10, vw - w * 0.86);
        const minY = 10;
        const maxY = Math.max(minY + 10, vh - h - 10);

        if (mode === 'fly') {
            // 空中盤旋飛行：平滑水平巡航＋拍翅輕緩起伏（不亂歪斜）
            if (!ph.targetVx) ph.targetVx = ph.vx || 56;
            const paused = applyBoundaryBehavior(ph, edgeMode, sdt, vw, vh, w, h, false);
            if (!paused) {
                ph.x += ph.vx * sdt;
                const flyMaxY = Math.max(minY + 24, Math.min(maxY, vh * 0.66 - h * 0.5));
                const targetBand = (minY + flyMaxY) * 0.5 + Math.sin(ph.phase * 0.45) * ((flyMaxY - minY) * 0.34);
                const wingBob = Math.sin(ph.phase * 2.1) * 11;
                ph.y += ((targetBand + wingBob) - ph.y) * Math.min(1, sdt * 2.8);
                ph.y = Math.max(-h * 0.06, Math.min(maxY, ph.y));
                if (Math.abs(ph.vx) > 6) ph.facing = ph.vx >= 0 ? 1 : -1;
            }
        } else if (mode === 'hover_glide') {
            // 🪽 優雅懸停換位：在留白處靜靜拍翅懸停，每隔幾秒平滑滑翔到新位置
            if (ph.hoverState === 'stay') {
                ph.hoverTimer -= sdt;
                ph.y = ph.hoverStartY + Math.sin(ph.phase * 2.0) * 7;
                ph.x = ph.hoverStartX + Math.cos(ph.phase * 0.9) * 4;
                if (ph.hoverTimer <= 0) {
                    ph.hoverSpotIdx = (ph.hoverSpotIdx + 1) % 5;
                    const nextSpot = pickPeripheralSpot(vw, vh, w, h, ph.hoverSpotIdx);
                    ph.hoverStartX = ph.x;
                    ph.hoverStartY = ph.y;
                    ph.hoverTargetX = nextSpot.x;
                    ph.hoverTargetY = nextSpot.y;
                    ph.hoverDur = 2.6 + Math.random() * 1.1;
                    ph.hoverTimer = 0;
                    ph.hoverState = 'glide';
                    if (Math.abs(nextSpot.x - ph.x) > 10) ph.facing = (nextSpot.x >= ph.x) ? 1 : -1;
                }
            } else {
                ph.hoverTimer += sdt;
                const t = Math.min(1, ph.hoverTimer / Math.max(0.5, ph.hoverDur));
                const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
                ph.x = ph.hoverStartX + (ph.hoverTargetX - ph.hoverStartX) * ease;
                ph.y = ph.hoverStartY + (ph.hoverTargetY - ph.hoverStartY) * ease - Math.sin(t * Math.PI) * 18;
                if (t >= 1) {
                    ph.hoverStartX = ph.hoverTargetX;
                    ph.hoverStartY = ph.hoverTargetY;
                    ph.hoverState = 'stay';
                    ph.hoverTimer = 4.2 + Math.random() * 2.8;
                }
            }
        } else if (mode === 'diagonal_depth') {
            // 🌠 景深斜飛巡航：對角線緩慢斜飛＋自然遠近縮放景深
            if (!ph.targetVx) ph.targetVx = ph.vx || 60;
            if (!ph.targetVy) ph.targetVy = ph.vy || 24;
            const effEdge = edgeMode === 'soft_bounce' ? 'wrap' : edgeMode;
            const paused = applyBoundaryBehavior(ph, effEdge, sdt, vw, vh, w, h, true);
            if (!paused) {
                ph.x += ph.vx * sdt;
                ph.y += ph.vy * sdt + Math.sin(ph.phase * 2.0) * 6 * sdt;
                const depthWave = 0.86 + 0.22 * ((Math.sin(ph.phase * 0.55) + 1) * 0.5);
                ph.scaleX = depthWave;
                ph.scaleY = depthWave;
                if (Math.abs(ph.vx) > 6) ph.facing = ph.vx >= 0 ? 1 : -1;
            }
        } else if (mode === 'depth_roam') {
            // 🫧 遠近呼吸漫遊：平順 8 字軌道＋遠近立體景深（零撞牆、零翻轉）
            const rx = Math.max(24, (vw - w * 0.72) * 0.42);
            const ry = Math.max(24, (vh * 0.68 - h * 0.7) * 0.38);
            const cx = vw * 0.5 - w * 0.5;
            const cy = vh * 0.42 - h * 0.5;
            const prevX = ph.x;
            ph.x = cx + Math.sin(ph.phase * 0.42) * rx;
            ph.y = cy + Math.sin(ph.phase * 0.84) * ry * 0.78;
            const depth = 0.82 + 0.28 * ((Math.cos(ph.phase * 0.42) + 1) * 0.5);
            ph.scaleX = depth;
            ph.scaleY = depth;
            ph.alpha = 0.78 + 0.22 * ((Math.cos(ph.phase * 0.42) + 1) * 0.5);
            if (Math.abs(ph.x - prevX) > 0.2) ph.facing = (ph.x >= prevX) ? 1 : -1;
        } else if (mode === 'corner_guard') {
            // 🌙 邊角溫柔守護：優雅停靠在角落輕微呼吸懸浮，完全不擋中間操作區
            const corners = [
                { x: vw - w * 0.92 - 8, y: vh - h - 22 },
                { x: -w * 0.08 + 8, y: vh - h - 22 },
                { x: vw - w * 0.92 - 8, y: 24 },
                { x: -w * 0.08 + 8, y: 24 }
            ];
            const c = corners[Math.abs(ph.seedIdx || 0) % corners.length];
            const targetX = c.x + (Number(outfitOffsetX) || 0) * 0.5;
            const targetY = c.y + (Number(outfitOffsetY) || 0) * 0.5;
            ph.x = targetX + Math.cos(ph.phase * 0.7) * 3;
            ph.y = targetY + Math.sin(ph.phase * 1.6) * 6;
        } else if (mode === 'run') {
            // 🏃 畫面底部奔跑
            if (!ph.targetVx) ph.targetVx = ph.vx || 88;
            const paused = applyBoundaryBehavior(ph, edgeMode, sdt, vw, vh, w, h, false);
            if (!paused) {
                ph.x += ph.vx * sdt;
                const groundY = Math.max(minY, vh - h - 14);
                const strideBob = Math.abs(Math.sin(ph.phase * 4.8)) * 7;
                ph.y = groundY - strideBob;
                if (Math.abs(ph.vx) > 6) ph.facing = ph.vx >= 0 ? 1 : -1;
            }
        } else if (mode === 'bounce') {
            // 🦘 活潑彈跳漫步：拋物線跳躍（保留自然姿態，不過度壓扁或亂歪頭）
            const floorMaxY = Math.max(minY + 40, vh - h - 16);
            if (ph.hopState === 'rest') {
                ph.hopTimer -= sdt;
                if (ph.squishTimer > 0) {
                    ph.squishTimer = Math.max(0, ph.squishTimer - sdt);
                    const u = 1 - (ph.squishTimer / 0.28);
                    const sq = Math.exp(-4.5 * u) * Math.sin(u * Math.PI * 1.8);
                    ph.scaleX = 1 + 0.07 * sq;
                    ph.scaleY = 1 - 0.07 * sq;
                }
                if (ph.hopTimer <= 0) {
                    ph.hopState = 'air';
                    ph.hopTimer = 0;
                    ph.hopDuration = 0.68 + Math.random() * 0.28;
                    ph.hopHeight = 42 + Math.random() * 40;
                    ph.hopStartX = Math.max(minX, Math.min(maxX, ph.x));
                    ph.hopStartY = Math.max(minY + 30, Math.min(floorMaxY, ph.y));
                    let dx = (Math.random() < 0.5 ? -1 : 1) * (68 + Math.random() * 75);
                    if (ph.hopStartX + dx < minX + 12) dx = Math.abs(dx);
                    if (ph.hopStartX + dx > maxX - 12) dx = -Math.abs(dx);
                    let dy = (Math.random() - 0.5) * 52;
                    if (ph.hopStartY + dy < minY + 36) dy = Math.abs(dy);
                    if (ph.hopStartY + dy > floorMaxY) dy = -Math.abs(dy);
                    ph.hopDx = dx;
                    ph.hopDy = dy;
                    ph.facing = dx >= 0 ? 1 : -1;
                }
            } else {
                ph.hopTimer += sdt;
                const t = Math.min(1, ph.hopTimer / ph.hopDuration);
                const arc = 4 * t * (1 - t);
                ph.x = ph.hopStartX + ph.hopDx * t;
                ph.y = ph.hopStartY + ph.hopDy * t - ph.hopHeight * arc;
                ph.scaleX = 1 - 0.03 * arc;
                ph.scaleY = 1 + 0.04 * arc;
                if (t >= 1) {
                    ph.x = Math.max(minX, Math.min(maxX, ph.hopStartX + ph.hopDx));
                    ph.y = Math.max(minY, Math.min(floorMaxY, ph.hopStartY + ph.hopDy));
                    ph.hopState = 'rest';
                    ph.hopTimer = 0.3 + Math.random() * 0.65;
                    ph.squishTimer = 0.28;
                }
            }
        } else {
            // 🎈 輕柔漂浮漫遊：柔和轉向，完全不抽動翻面
            if (!ph.targetVx) ph.targetVx = ph.vx || 24;
            if (!ph.targetVy) ph.targetVy = ph.vy || 16;
            const paused = applyBoundaryBehavior(ph, edgeMode, sdt, vw, vh, w, h, true);
            if (!paused) {
                ph.x += (ph.vx + Math.sin(ph.phase) * 10) * sdt;
                ph.y += (ph.vy + Math.cos(ph.phase * 0.85) * 9) * sdt;
                if (Math.abs(ph.vx) > 6) ph.facing = ph.vx >= 0 ? 1 : -1;
            }
        }
    }

    function ensureRoamLayer() {
        if (state.roamLayer && state.roamLayer.isConnected) return state.roamLayer;
        const layer = document.createElement('div');
        layer.id = 'fswRoamLayer';
        layer.className = 'fsw-roam-layer';
        document.body.appendChild(layer);
        state.roamLayer = layer;
        return layer;
    }

    function stopCompanionVideoScheduler() {
        if (state.roamVideoRafId) {
            cancelAnimationFrame(state.roamVideoRafId);
            state.roamVideoRafId = 0;
        }
    }

    function disposeCompanionActor(actor) {
        if (!actor) return;
        if (actor.video) {
            try { actor.video.pause(); actor.video.removeAttribute('src'); actor.video.load(); } catch (_) {}
            actor.video = null;
        }
        if (actor.el && actor.el.parentNode) {
            actor.el.parentNode.removeChild(actor.el);
        }
    }

    function clearAllCompanions() {
        stopCompanionVideoScheduler();
        state.companions.forEach((actor) => disposeCompanionActor(actor));
        state.companions.clear();
    }

    function startCompanionVideoScheduler() {
        if (state.roamVideoRafId) return;
        const tick = (ts) => {
            if (state.companions.size === 0) {
                state.roamVideoRafId = 0;
                return;
            }
            state.roamVideoRafId = requestAnimationFrame(tick);
            if (document.hidden || !state.cfg.enabled || isWorkspaceSleeping()) return;

            const chromaActors = [];
            state.companions.forEach((a) => {
                if (a && a.video && a.canvas && a.workCtx && a.el && a.el.classList.contains('is-visible')) {
                    chromaActors.push(a);
                }
            });
            if (chromaActors.length === 0) return;

            const totalChroma = getActiveChromaVideoCount();
            const isMobile = window.innerWidth <= 640;
            const minInterval = isMobile
                ? (totalChroma >= 4 ? 68 : totalChroma >= 3 ? 52 : 38)
                : (totalChroma >= 4 ? 44 : 33);
            const maxH = isMobile
                ? (totalChroma >= 4 ? 240 : totalChroma >= 3 ? 300 : 380)
                : (totalChroma >= 4 ? 320 : 420);

            // 每次 rAF 錯開處理最多 2 隻綠幕影片，避免多隻同時 getImageData 造成卡頓
            const maxPerTick = isMobile ? 2 : 4;
            let processed = 0;
            for (let step = 0; step < chromaActors.length && processed < maxPerTick; step++) {
                const idx = (state.roamRoundRobinIdx + step) % chromaActors.length;
                const a = chromaActors[idx];
                if (ts - (a.lastDrawTs || 0) < minInterval) continue;
                const vid = a.video;
                if (vid.readyState < 2 || !vid.videoWidth || !vid.videoHeight) continue;
                a.lastDrawTs = ts;
                processed++;

                const scale = Math.min(1, maxH / vid.videoHeight);
                const tw = Math.max(2, Math.round(vid.videoWidth * scale));
                const th = Math.max(2, Math.round(vid.videoHeight * scale));
                keyVideoFrameGpuOrCpu(vid, a.workCanvas, a.workCtx, a.outfit.chromaMode, a.outfit.threshold, tw, th);

                if (!a.headSnap && vid.currentTime < 0.8) {
                    a.headSnap = document.createElement('canvas');
                    a.headSnap.width = tw;
                    a.headSnap.height = th;
                    a.headSnap.getContext('2d').drawImage(a.workCanvas, 0, 0);
                }
                if (a.canvas.width !== tw || a.canvas.height !== th) {
                    a.canvas.width = tw;
                    a.canvas.height = th;
                }
                const tCtx = a.canvas.getContext('2d');
                tCtx.clearRect(0, 0, tw, th);
                const cDur = Number(vid.duration) || 0;
                const cRem = cDur > 0 ? (cDur - (Number(vid.currentTime) || 0)) : 99;
                if (a.outfit.seamlessLoop !== 'off' && a.headSnap && cDur >= 2.2 && cRem <= 0.55) {
                    const p = Math.max(0, Math.min(1, 1 - (cRem / 0.55)));
                    const cStyle = (a.outfit.seamlessLoop === 'auto' || !VALID_SEAMLESS_IDS.includes(a.outfit.seamlessLoop)) ? 'glow' : a.outfit.seamlessLoop;
                    compositeSeamlessFrames(tCtx, a.workCanvas, a.headSnap, tw, th, p, cStyle);
                } else {
                    tCtx.drawImage(a.workCanvas, 0, 0);
                }
            }
            state.roamRoundRobinIdx = (state.roamRoundRobinIdx + 1) % Math.max(1, chromaActors.length);
        };
        state.roamVideoRafId = requestAnimationFrame(tick);
    }

    // =========================================================================
    // v2.6: 自由站立擺放拖曳、整齊排隊、浮動鎖定條與一鍵隱藏全部立繪
    // =========================================================================
    function applySideDockClass() {
        if (!state.dom.modal) return;
        state.dom.modal.classList.toggle('is-side-dock', !!state.sideDockMode);
        const btn = state.dom.modal.querySelector('#fswSideDockBtn');
        if (btn) {
            btn.textContent = state.sideDockMode ? '⬜ 恢復大視窗' : '🪟 透視邊調邊看';
            btn.classList.toggle('fsw-btn-primary', !!state.sideDockMode);
        }
        syncArrangeHudAndBodyClass();
    }

    function syncArrangeHudAndBodyClass() {
        const isArranging = !!(state.cfg.enabled && !state.cfg.allHidden && state.cfg.arrangeMode && !isWorkspaceSleeping());
        document.body.classList.toggle('fsw-arrange-active', isArranging);
        let hud = document.getElementById('fswArrangeHud');
        const modalOpen = !!(state.dom.modal && state.dom.modal.classList.contains('is-open'));
        const modalBlocking = modalOpen && !state.sideDockMode;
        if (isArranging && !modalBlocking) {
            if (!hud) {
                hud = document.createElement('div');
                hud.id = 'fswArrangeHud';
                hud.className = 'fsw-arrange-hud';
                hud.innerHTML = `
                    <span class="fsw-arrange-hud-text">🔓 自由排隊中（含主角 5 隻皆可直接拖曳）</span>
                    <button type="button" class="fsw-btn fsw-btn-sm" id="fswHudSideBtn">🪟 側邊微調</button>
                    <button type="button" class="fsw-btn fsw-btn-sm" id="fswHudLineupBtn">📐 一字排開</button>
                    <button type="button" class="fsw-btn fsw-btn-sm fsw-btn-primary" id="fswHudLockBtn">🔒 完成並鎖定</button>
                `;
                document.body.appendChild(hud);
                hud.querySelector('#fswHudSideBtn').addEventListener('click', () => {
                    state.sideDockMode = true;
                    openModal();
                    applySideDockClass();
                });
                hud.querySelector('#fswHudLineupBtn').addEventListener('click', () => {
                    autoLineUpFreeStandCast();
                });
                hud.querySelector('#fswHudLockBtn').addEventListener('click', () => {
                    state.cfg.arrangeMode = false;
                    saveCfg();
                    syncArrangeHudAndBodyClass();
                    if (state.dom.modal && state.dom.modal.classList.contains('is-open')) renderModalPanel();
                });
            }
            hud.classList.add('is-visible');
        } else if (hud) {
            hud.classList.remove('is-visible');
        }
        // 同步右下角半透明「隱藏／顯示立繪」小圓鈕狀態（滑鼠移上才顯示提示文字）
        const cornerEye = document.getElementById('fswCornerEyeBtn');
        if (cornerEye) {
            const hidden = !!state.cfg.allHidden;
            const tip = hidden ? '顯示立繪' : '隱藏立繪';
            cornerEye.dataset.tip = tip;
            cornerEye.title = tip;
            cornerEye.classList.toggle('is-hidden-state', hidden);
            const iconHtml = hidden ? '<i class="fa-regular fa-eye-slash"></i>' : '<i class="fa-regular fa-eye"></i>';
            if (cornerEye.innerHTML.trim() !== iconHtml) cornerEye.innerHTML = iconHtml;
        }
    }

    function autoLineUpFreeStandCast() {
        const castIds = getCastOutfitIds();
        const standOutfits = castIds
            .map((id) => state.cfg.outfits.find((o) => o.id === id))
            .filter((o) => o && o.motionMode === 'free_stand');
        if (!standOutfits.length) return;
        const n = standOutfits.length;
        standOutfits.forEach((o, idx) => {
            o.standX = n === 1 ? 50 : Math.round(10 + (80 * idx) / (n - 1));
            o.standY = 72;
            o.standZ = 10 + idx;
        });
        saveCfg();
    }

    function setAllCastToFreeStand() {
        const castIds = getCastOutfitIds();
        if (!castIds.length) return;
        const n = castIds.length;
        castIds.forEach((id, idx) => {
            const o = state.cfg.outfits.find((x) => x.id === id);
            if (!o) return;
            o.motionMode = 'free_stand';
            if (typeof o.standX !== 'number' || o.standX === 50) {
                o.standX = n === 1 ? 50 : Math.round(10 + (80 * idx) / (n - 1));
            }
            if (typeof o.standY !== 'number') o.standY = 72;
            o.standZ = 10 + idx;
        });
        saveCfg();
        renderStageAll();
        if (state.dom.modal && state.dom.modal.classList.contains('is-open')) renderModalPanel();
    }

    function toggleHideAllStandees(forceHidden) {
        state.cfg.allHidden = (typeof forceHidden === 'boolean') ? forceHidden : !state.cfg.allHidden;
        if (state.cfg.allHidden) state.cfg.arrangeMode = false;
        saveCfg();
        syncArrangeHudAndBodyClass();
        if (state.cfg.allHidden) {
            pauseAllWardrobeVideos();
            if (state.dom.stage) {
                state.dom.stage.classList.remove('is-visible');
                state.dom.stage.style.opacity = '';
            }
            if (state.roamLayer) {
                state.roamLayer.style.display = 'none';
            }
            state.companions.forEach((a) => {
                if (a && a.el) {
                    a.el.classList.remove('is-visible');
                    a.el.style.opacity = '';
                }
            });
        } else {
            if (state.roamLayer) {
                state.roamLayer.style.display = '';
            }
            resumeAllWardrobeVideos();
            renderStageAll();
        }
        if (state.dom.modal && state.dom.modal.classList.contains('is-open')) renderModalPanel();
    }

    function attachFreeStandDrag(el, getOutfitFn) {
        if (!el || el.dataset.fswDragBound === '1') return;
        el.dataset.fswDragBound = '1';
        let dragging = false;
        let pointerId = null;
        let startClientX = 0;
        let startClientY = 0;
        let startPx = 0;
        let startPy = 0;
        let maxW = 1;
        let maxH = 1;
        let activeOutfit = null;

        el.addEventListener('pointerdown', (e) => {
            if (!state.cfg.arrangeMode || state.cfg.allHidden) return;
            const o = getOutfitFn();
            if (!o || o.motionMode !== 'free_stand') return;
            e.preventDefault();
            e.stopPropagation();
            dragging = true;
            pointerId = e.pointerId;
            activeOutfit = o;
            const vw = window.innerWidth || 1280;
            const vh = window.innerHeight || 800;
            const rect = el.getBoundingClientRect();
            maxW = Math.max(1, vw - rect.width);
            maxH = Math.max(1, vh - rect.height);
            startPx = ((typeof o.standX === 'number' ? o.standX : 50) / 100) * maxW;
            startPy = ((typeof o.standY === 'number' ? o.standY : 70) / 100) * maxH;
            startClientX = e.clientX;
            startClientY = e.clientY;
            el.classList.add('is-dragging');
            try { el.setPointerCapture(pointerId); } catch (_) {}
        });

        el.addEventListener('pointermove', (e) => {
            if (!dragging || !activeOutfit) return;
            e.preventDefault();
            const nx = Math.max(0, Math.min(maxW, startPx + (e.clientX - startClientX)));
            const ny = Math.max(0, Math.min(maxH, startPy + (e.clientY - startClientY)));
            activeOutfit.standX = Math.round((nx / maxW) * 1000) / 10;
            activeOutfit.standY = Math.round((ny / maxH) * 1000) / 10;
        });

        const endDrag = () => {
            if (!dragging) return;
            dragging = false;
            el.classList.remove('is-dragging');
            try { if (pointerId !== null) el.releasePointerCapture(pointerId); } catch (_) {}
            pointerId = null;
            activeOutfit = null;
            saveCfg();
        };
        el.addEventListener('pointerup', endDrag);
        el.addEventListener('pointercancel', endDrag);
    }

    function ensureDragLabel(el, name) {
        if (!el) return;
        let lbl = el.querySelector('.fsw-drag-label');
        if (!lbl) {
            lbl = document.createElement('div');
            lbl.className = 'fsw-drag-label';
            el.appendChild(lbl);
        }
        const safeName = name || '立繪';
        if (lbl.textContent !== safeName) lbl.textContent = safeName;
    }

    async function syncCompanionActors() {
        const layer = ensureRoamLayer();
        const isMobile = window.innerWidth <= 640;
        const shouldShow = !!(state.cfg.enabled && state.cfg.mode === 'video' && !(isMobile && state.cfg.hideOnMobile));
        if (!shouldShow) {
            clearAllCompanions();
            return;
        }

        const primary = getActiveOutfit();
        const primaryId = primary ? primary.id : '';
        const desiredIds = (state.cfg.companionIds || [])
            .filter((id) => id && id !== primaryId && state.cfg.outfits.some((o) => o.id === id))
            .slice(0, MAX_SIMULTANEOUS_CAST - 1);
        const desiredSet = new Set(desiredIds);

        // 移除已不在名單中的同場角色
        for (const [id, actor] of Array.from(state.companions.entries())) {
            if (!desiredSet.has(id)) {
                disposeCompanionActor(actor);
                state.companions.delete(id);
            }
        }

        // 建立或更新同場角色
        for (let i = 0; i < desiredIds.length; i++) {
            const id = desiredIds[i];
            const outfit = state.cfg.outfits.find((o) => o.id === id);
            if (!outfit) continue;
            const effectiveMode = (outfit.motionMode && outfit.motionMode !== 'docked') ? outfit.motionMode : 'fly';
            const sigKey = `${outfit.assetId}|${outfit.chromaMode}|${outfit.threshold}`;
            const existing = state.companions.get(id);
            if (existing && existing.sigKey === sigKey) {
                existing.outfit = outfit;
                if (existing.physics && existing.physics.mode !== effectiveMode) {
                    existing.physics.mode = effectiveMode;
                }
                continue;
            }
            if (existing) {
                disposeCompanionActor(existing);
                state.companions.delete(id);
            }

            const url = await getAssetUrl(outfit.assetId);
            if (!url) continue;

            const actorEl = document.createElement('div');
            actorEl.className = 'fsw-roam-actor';
            actorEl.dataset.outfitId = id;
            const wrap = document.createElement('div');
            wrap.className = 'fsw-roam-media-wrap';
            actorEl.appendChild(wrap);
            attachFreeStandDrag(actorEl, () => {
                const a = state.companions.get(id);
                return a ? a.outfit : null;
            });
            layer.appendChild(actorEl);

            const isVideo = String(outfit.mime || '').startsWith('video/');
            const needChroma = outfit.chromaMode === 'green' || outfit.chromaMode === 'white';
            let vid = null;
            let workCanvas = null;
            let workCtx = null;
            let canvas = null;

            if (isVideo && needChroma) {
                canvas = document.createElement('canvas');
                canvas.className = 'fsw-outfit-media';
                wrap.appendChild(canvas);
                vid = document.createElement('video');
                vid.src = url;
                vid.muted = true;
                vid.defaultMuted = true;
                vid.loop = true;
                vid.playsInline = true;
                vid.autoplay = true;
                vid.setAttribute('playsinline', '');
                vid.setAttribute('webkit-playsinline', '');
                vid.setAttribute('muted', '');
                vid.play().catch(() => {});
                workCanvas = document.createElement('canvas');
                workCtx = workCanvas.getContext('2d');
            } else if (isVideo) {
                vid = document.createElement('video');
                vid.className = 'fsw-outfit-media';
                vid.src = url;
                vid.muted = true;
                vid.defaultMuted = true;
                vid.loop = true;
                vid.playsInline = true;
                vid.autoplay = true;
                vid.setAttribute('playsinline', '');
                vid.setAttribute('webkit-playsinline', '');
                vid.setAttribute('muted', '');
                vid.play().catch(() => {});
                wrap.appendChild(vid);
            } else {
                const img = document.createElement('img');
                img.className = 'fsw-outfit-media';
                img.alt = outfit.name || '';
                if (needChroma) {
                    const processed = await getChromaProcessedImageUrl(outfit.assetId, url, outfit.chromaMode, outfit.threshold);
                    img.src = processed || url;
                } else {
                    img.src = url;
                }
                wrap.appendChild(img);
            }

            const vw = window.innerWidth || 1280;
            const vh = window.innerHeight || 800;
            const mobileFactor = isMobile ? 0.56 : 0.92;
            const w = Math.round(Math.max(100, Math.min(540, parseInt(outfit.width, 10) || 240)) * mobileFactor);
            const h = Math.round(Math.max(100, Math.min(540, parseInt(outfit.height, 10) || 300)) * mobileFactor);
            const physics = createActorPhysics(effectiveMode, vw, vh, w, h, i + 1);

            state.companions.set(id, {
                id,
                sigKey,
                outfit,
                el: actorEl,
                wrap,
                video: vid,
                workCanvas,
                workCtx,
                canvas,
                physics,
                lastDrawTs: 0
            });
        }

        if (state.companions.size > 0) startCompanionVideoScheduler();
        else stopCompanionVideoScheduler();
    }

    function isWorkspaceSleeping() {
        if (document.body.classList.contains('is-module-workspace-open')) return true;
        const wsOverlay = document.getElementById('hubModuleWorkspaceOverlay');
        return !!(wsOverlay && wsOverlay.classList.contains('is-open'));
    }

    function pauseAllWardrobeVideos() {
        [state.dom.stageVideo, state.dom.stageVideoB].forEach((v) => { if (v) try { v.pause(); } catch (_) {} });
        state.companions.forEach((a) => { if (a && a.video) try { a.video.pause(); } catch (_) {} });
    }

    function resumeAllWardrobeVideos() {
        if (!state.cfg.enabled || state.cfg.allHidden || document.hidden || isWorkspaceSleeping()) return;
        if (state.dom.stageVideo) state.dom.stageVideo.play().catch(() => {});
        state.companions.forEach((a) => { if (a && a.video) a.video.play().catch(() => {}); });
    }

    window.addEventListener('flowsystem:workspace-state', (ev) => {
        const isOpen = !!(ev && ev.detail && ev.detail.open);
        if (isOpen) pauseAllWardrobeVideos();
        else resumeAllWardrobeVideos();
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            [state.dom.stageVideo, state.dom.stageVideoB].forEach((v) => { if (v) try { v.pause(); } catch (_) {} });
            state.companions.forEach((a) => { if (a && a.video) try { a.video.pause(); } catch (_) {} });
        } else if (state.cfg.enabled && !state.cfg.allHidden && !isWorkspaceSleeping()) {
            if (state.dom.stageVideo) state.dom.stageVideo.play().catch(() => {});
            state.companions.forEach((a) => { if (a && a.video) a.video.play().catch(() => {}); });
        }
    });

    // ==================== v2.10 多視窗跨螢幕接力飛行引擎 (BroadcastChannel) ====================
    const RELAY_WIN_ID = 'win_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const relayState = {
        channel: null,
        peers: new Map(), // winId -> { winId, x, y, w, h, ts }
        remoteActors: null, // { ts, map: { outfitId -> { gx, gy, w, h, alpha, sx, sy, rot } } }
        lastHelloTs: 0,
        lastBroadcastTs: 0
    };

    function getOwnScreenRect() {
        return {
            winId: RELAY_WIN_ID,
            x: typeof window.screenX === 'number' ? window.screenX : 0,
            y: typeof window.screenY === 'number' ? window.screenY : 0,
            w: window.innerWidth || 1280,
            h: window.innerHeight || 800,
            ts: Date.now()
        };
    }

    function ensureRelayChannel() {
        if (relayState.channel || typeof BroadcastChannel === 'undefined') return relayState.channel;
        try {
            const ch = new BroadcastChannel('flowsystem_standee_multiscreen_v1');
            ch.onmessage = (ev) => {
                const msg = ev && ev.data;
                if (!msg || !msg.winId || msg.winId === RELAY_WIN_ID) return;
                if (msg.type === 'hello') {
                    relayState.peers.set(msg.winId, {
                        winId: msg.winId,
                        x: Number(msg.x) || 0,
                        y: Number(msg.y) || 0,
                        w: Math.max(100, Number(msg.w) || 800),
                        h: Math.max(100, Number(msg.h) || 600),
                        ts: Date.now()
                    });
                } else if (msg.type === 'bye') {
                    relayState.peers.delete(msg.winId);
                } else if (msg.type === 'actors_frame' && msg.actors) {
                    relayState.remoteActors = { ts: Date.now(), map: msg.actors };
                } else if (msg.type === 'relay_toggle' && typeof msg.enabled === 'boolean') {
                    if (state.cfg.multiScreenRelay !== msg.enabled) {
                        state.cfg.multiScreenRelay = msg.enabled;
                        saveCfg();
                        if (state.dom.modal && state.dom.modal.classList.contains('is-open')) renderModalPanel();
                    }
                }
            };
            relayState.channel = ch;
            window.addEventListener('beforeunload', () => {
                try { ch.postMessage({ type: 'bye', winId: RELAY_WIN_ID }); } catch (_) {}
            });
        } catch (_) {}
        return relayState.channel;
    }

    function tickRelayHeartbeat(nowMs) {
        if (!state.cfg.multiScreenRelay) return { active: false, isLeader: true, peerCount: 1, bounds: null };
        const ch = ensureRelayChannel();
        const own = getOwnScreenRect();
        relayState.peers.set(RELAY_WIN_ID, own);

        if (ch && nowMs - relayState.lastHelloTs > 350) {
            relayState.lastHelloTs = nowMs;
            try { ch.postMessage(Object.assign({ type: 'hello' }, own)); } catch (_) {}
        }

        // 清理逾時視窗 (> 1.8 秒沒回應)
        relayState.peers.forEach((p, id) => {
            if (id !== RELAY_WIN_ID && nowMs - p.ts > 1800) relayState.peers.delete(id);
        });

        const peerIds = Array.from(relayState.peers.keys()).sort();
        const peerCount = peerIds.length;
        if (peerCount < 2) {
            return { active: false, isLeader: true, peerCount, bounds: null };
        }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        relayState.peers.forEach((p) => {
            if (p.x < minX) minX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.x + p.w > maxX) maxX = p.x + p.w;
            if (p.y + p.h > maxY) maxY = p.y + p.h;
        });
        const bounds = {
            minX,
            minY,
            w: Math.max(300, maxX - minX),
            h: Math.max(300, maxY - minY),
            own
        };
        return { active: true, isLeader: peerIds[0] === RELAY_WIN_ID, peerCount, bounds };
    }

    function applyLocalViewportProjection(el, wrap, gx, gy, w, h, alpha, sx, sy, rot, own) {
        const lx = gx - own.x;
        const ly = gy - own.y;
        const visibleInThisWin = (lx + w > -40 && lx < own.w + 40 && ly + h > -40 && ly < own.h + 40);
        if (!visibleInThisWin) {
            el.style.opacity = '0';
            return;
        }
        el.style.width = `${w}px`;
        el.style.height = `${h}px`;
        el.style.opacity = String(alpha);
        el.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`;
        if (wrap) wrap.style.transform = `scale(${sx}, ${sy})${rot}`;
        if (!el.classList.contains('is-visible')) el.classList.add('is-visible');
    }

    function syncPositionLoop() {
        if (state.posRafId) return;
        const tick = (nowTs) => {
            state.posRafId = requestAnimationFrame(tick);
            const stage = state.dom.stage;
            if (!stage) return;

            const rawDt = state.lastPosTickTs ? (nowTs - state.lastPosTickTs) / 1000 : 0.016;
            state.lastPosTickTs = nowTs;
            const dt = Math.min(0.06, Math.max(0.004, rawDt));

            const pill = document.getElementById('fsTodoPill');
            const dock = document.getElementById('fsTodoDock');
            const card = document.getElementById('fsTodoCard');
            const isMobile = window.innerWidth <= 640;
            const vw = window.innerWidth || 1280;
            const vh = window.innerHeight || 800;
            const nowMs = Date.now();
            const relayCtx = tickRelayHeartbeat(nowMs);
            const effWCanvas = (relayCtx.active && relayCtx.bounds) ? relayCtx.bounds.w : vw;
            const effHCanvas = (relayCtx.active && relayCtx.bounds) ? relayCtx.bounds.h : vh;
            const relayFrameOut = (relayCtx.active && relayCtx.isLeader) ? {} : null;

            const active = !!(state.cfg.enabled && !state.cfg.allHidden && !isWorkspaceSleeping() && hasRenderableContent() && !(isMobile && state.cfg.hideOnMobile));
            syncArrangeHudAndBodyClass();
            attachFreeStandDrag(stage, () => getActiveOutfit());
            const primaryOutfit = getActiveOutfit();
            const primaryMotion = (state.cfg.mode === 'video' && primaryOutfit && primaryOutfit.motionMode) ? primaryOutfit.motionMode : 'docked';
            const isPrimaryRoaming = primaryMotion !== 'docked';

            if (pill && state.cfg.enabled) {
                pill.classList.toggle('avl-pill-stage-mode', !!(active && !isPrimaryRoaming && state.cfg.pillPlatform));
            }
            if (!active) {
                if (stage.classList.contains('is-visible')) stage.classList.remove('is-visible');
                if (stage.style.opacity) stage.style.opacity = '';
                if (state.roamLayer && state.roamLayer.style.display !== 'none') {
                    state.roamLayer.style.display = 'none';
                }
                state.companions.forEach((a) => {
                    if (a && a.el) {
                        a.el.classList.remove('is-visible');
                        if (a.el.style.opacity) a.el.style.opacity = '';
                    }
                });
                return;
            }
            if (state.roamLayer && state.roamLayer.style.display === 'none') {
                state.roamLayer.style.display = '';
            }

            // 1. 更新主立繪（停駐便利貼上方 或 全畫面自由行動）
            const g = getActiveGeometry();
            const baseH = Math.max(120, Math.min(580, parseInt(g.height, 10) || 260));
            const baseW = Math.max(120, Math.min(580, parseInt(g.width, 10) || 260));
            const mobileFactor = isMobile ? 0.62 : 1;

            if (primaryMotion === 'free_stand' && primaryOutfit) {
                const pScale = Math.max(0.5, Math.min(1.6, Number(primaryOutfit.standScale) || 1.0));
                const wRound = Math.round(baseW * mobileFactor * pScale);
                const hRound = Math.round(baseH * mobileFactor * pScale);
                const maxW = Math.max(0, vw - wRound);
                const maxH = Math.max(0, vh - hRound);
                const px = ((typeof primaryOutfit.standX === 'number' ? primaryOutfit.standX : 50) / 100) * maxW;
                const py = ((typeof primaryOutfit.standY === 'number' ? primaryOutfit.standY : 70) / 100) * maxH;
                stage.classList.add('is-roaming', 'is-free-stand');
                stage.classList.toggle('is-arrange-drag', !!state.cfg.arrangeMode);
                stage.style.width = `${wRound}px`;
                stage.style.height = `${hRound}px`;
                stage.style.opacity = '1';
                stage.style.zIndex = String(1000 + (parseInt(primaryOutfit.standZ, 10) || 10));
                stage.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;
                const wrap = stage.querySelector('#fswMediaWrap');
                if (wrap) {
                    wrap.classList.remove('is-interactive');
                    wrap.style.transform = `scale(${primaryOutfit.flipX ? -1 : 1}, 1)`;
                }
                ensureDragLabel(stage, primaryOutfit.name);
                if (!stage.classList.contains('is-visible')) stage.classList.add('is-visible');
            } else if (isPrimaryRoaming && primaryOutfit) {
                stage.classList.remove('is-free-stand', 'is-arrange-drag');
                if (stage.style.zIndex) stage.style.zIndex = '';
                const wRound = Math.round(baseW * mobileFactor);
                const hRound = Math.round(baseH * mobileFactor);
                stage.classList.add('is-roaming');
                const wrap = stage.querySelector('#fswMediaWrap');
                if (wrap) wrap.classList.remove('is-interactive');
                if (relayCtx.active && !relayCtx.isLeader && relayState.remoteActors && nowMs - relayState.remoteActors.ts < 1200 && relayState.remoteActors.map[primaryOutfit.id]) {
                    const ra = relayState.remoteActors.map[primaryOutfit.id];
                    applyLocalViewportProjection(stage, wrap, ra.gx, ra.gy, ra.w, ra.h, ra.alpha, ra.sx, ra.sy, ra.rot, relayCtx.bounds.own);
                } else {
                    if (!state.primaryPhysics || state.primaryPhysics.mode !== primaryMotion) {
                        state.primaryPhysics = createActorPhysics(primaryMotion, effWCanvas, effHCanvas, wRound, hRound, 0);
                    }
                    if (!document.hidden) {
                        stepActorPhysics(
                            state.primaryPhysics,
                            primaryMotion,
                            primaryOutfit.edgeMode || 'soft_bounce',
                            primaryOutfit.motionSpeed || 'normal',
                            dt, effWCanvas, effHCanvas, wRound, hRound,
                            primaryOutfit.offsetX || 0,
                            primaryOutfit.offsetY || 0
                        );
                    }
                    const ph = state.primaryPhysics;
                    if (ph._requestLoopReset) {
                        ph._requestLoopReset = false;
                        if (state.dom.stageVideo && state.dom.stageVideo.currentTime > 1.5) {
                            try { state.dom.stageVideo.currentTime = 0; } catch (_) {}
                        }
                    }
                    const alphaStr = String(typeof ph.alpha === 'number' ? ph.alpha.toFixed(3) : '1');
                    const baseFlip = primaryOutfit.flipX ? -1 : 1;
                    const dirFlip = (primaryOutfit.autoFaceDir === true) ? (ph.facing < 0 ? -1 : 1) : 1;
                    const sx = (ph.scaleX * baseFlip * dirFlip).toFixed(3);
                    const sy = ph.scaleY.toFixed(3);
                    const rot = Math.abs(ph.tilt) > 0.05 ? ` rotate(${ph.tilt.toFixed(1)}deg)` : '';
                    if (relayCtx.active && relayCtx.bounds) {
                        const gx = relayCtx.bounds.minX + ph.x;
                        const gy = relayCtx.bounds.minY + ph.y;
                        if (relayFrameOut) relayFrameOut[primaryOutfit.id] = { gx, gy, w: wRound, h: hRound, alpha: alphaStr, sx, sy, rot };
                        applyLocalViewportProjection(stage, wrap, gx, gy, wRound, hRound, alphaStr, sx, sy, rot, relayCtx.bounds.own);
                    } else {
                        stage.style.width = `${wRound}px`;
                        stage.style.height = `${hRound}px`;
                        stage.style.opacity = alphaStr;
                        stage.style.transform = `translate3d(${ph.x.toFixed(1)}px, ${ph.y.toFixed(1)}px, 0)`;
                        if (wrap) wrap.style.transform = `scale(${sx}, ${sy})${rot}`;
                        if (!stage.classList.contains('is-visible')) stage.classList.add('is-visible');
                    }
                }
            } else {
                stage.classList.remove('is-roaming', 'is-free-stand', 'is-arrange-drag');
                if (stage.style.zIndex) stage.style.zIndex = '';
                if (stage.style.opacity) stage.style.opacity = '';
                const wrap = stage.querySelector('#fswMediaWrap');
                if (wrap) {
                    wrap.classList.toggle('is-interactive', !!state.cfg.tapInteract);
                    if (wrap.style.transform) wrap.style.transform = '';
                }
                let targetRect = null;
                let isExpanded = false;
                if (pill && !pill.classList.contains('is-hidden')) {
                    const r = pill.getBoundingClientRect();
                    if (r.width > 10 && r.height > 10) targetRect = r;
                } else if (dock && !dock.classList.contains('is-hidden')) {
                    if (dock.classList.contains('is-mobile-full-wing') || state.cfg.expandedMode === 'hide') {
                        stage.classList.remove('is-visible');
                        targetRect = null;
                    } else {
                        isExpanded = true;
                        const anchorEl = (card && card.offsetWidth > 20) ? card : dock;
                        const r = anchorEl.getBoundingClientRect();
                        if (r.width > 20 && r.height > 20) targetRect = r;
                    }
                }
                if (!targetRect) {
                    stage.classList.remove('is-visible');
                } else {
                    let effH = baseH * mobileFactor;
                    let effW = baseW * mobileFactor;
                    if (isExpanded && state.cfg.expandedMode === 'auto_fit') {
                        const headroom = Math.max(72, targetRect.top - 6);
                        if (effH > headroom) {
                            const ratio = headroom / effH;
                            effH = headroom;
                            effW = effW * ratio;
                        }
                    }
                    const wRound = Math.round(effW);
                    const hRound = Math.round(effH);
                    const ox = (parseInt(g.offsetX, 10) || 0) * mobileFactor;
                    const oy = (parseInt(g.offsetY, 10) || 0) * mobileFactor;
                    const left = Math.round(targetRect.left + targetRect.width / 2 - wRound / 2 + ox);
                    const top = Math.round(targetRect.top - hRound + oy);
                    const key = `${left}_${top}_${wRound}_${hRound}`;
                    if (state.lastTransformKey !== key) {
                        state.lastTransformKey = key;
                        stage.style.width = `${wRound}px`;
                        stage.style.height = `${hRound}px`;
                        stage.style.transform = `translate3d(${left}px, ${top}px, 0)`;
                    }
                    if (!stage.classList.contains('is-visible')) stage.classList.add('is-visible');
                }
            }

            // 2. 更新所有同場小夥伴（最多 4 位，合計同場最多 5 隻）
            if (state.companions.size > 0 && !document.hidden) {
                const compFactor = isMobile ? 0.56 : 0.92;
                state.companions.forEach((a) => {
                    if (!a || !a.el || !a.outfit || !a.physics) return;
                    const o = a.outfit;
                    const mMode = (o.motionMode && o.motionMode !== 'docked') ? o.motionMode : 'fly';
                    if (mMode === 'free_stand') {
                        const cScale = Math.max(0.5, Math.min(1.6, Number(o.standScale) || 1.0));
                        const cw = Math.round(Math.max(100, Math.min(540, parseInt(o.width, 10) || 240)) * compFactor * cScale);
                        const ch = Math.round(Math.max(100, Math.min(540, parseInt(o.height, 10) || 300)) * compFactor * cScale);
                        const maxW = Math.max(0, vw - cw);
                        const maxH = Math.max(0, vh - ch);
                        const cx = ((typeof o.standX === 'number' ? o.standX : 50) / 100) * maxW;
                        const cy = ((typeof o.standY === 'number' ? o.standY : 70) / 100) * maxH;
                        a.el.classList.add('is-free-stand');
                        a.el.classList.toggle('is-arrange-drag', !!state.cfg.arrangeMode);
                        a.el.style.width = `${cw}px`;
                        a.el.style.height = `${ch}px`;
                        a.el.style.opacity = '1';
                        a.el.style.zIndex = String(1000 + (parseInt(o.standZ, 10) || 10));
                        a.el.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
                        if (a.wrap) a.wrap.style.transform = `scale(${o.flipX ? -1 : 1}, 1)`;
                        ensureDragLabel(a.el, o.name);
                        if (!a.el.classList.contains('is-visible')) a.el.classList.add('is-visible');
                        return;
                    }
                    a.el.classList.remove('is-free-stand', 'is-arrange-drag');
                    if (a.el.style.zIndex) a.el.style.zIndex = '';
                    const cw = Math.round(Math.max(100, Math.min(540, parseInt(o.width, 10) || 240)) * compFactor);
                    const ch = Math.round(Math.max(100, Math.min(540, parseInt(o.height, 10) || 300)) * compFactor);
                    if (a.physics.mode !== mMode) {
                        a.physics.mode = mMode;
                    }
                    if (relayCtx.active && !relayCtx.isLeader && relayState.remoteActors && nowMs - relayState.remoteActors.ts < 1200 && relayState.remoteActors.map[o.id]) {
                        const ra = relayState.remoteActors.map[o.id];
                        applyLocalViewportProjection(a.el, a.wrap, ra.gx, ra.gy, ra.w, ra.h, ra.alpha, ra.sx, ra.sy, ra.rot, relayCtx.bounds.own);
                        return;
                    }
                    stepActorPhysics(
                        a.physics,
                        mMode,
                        o.edgeMode || 'soft_bounce',
                        o.motionSpeed || 'normal',
                        dt, effWCanvas, effHCanvas, cw, ch,
                        o.offsetX || 0,
                        o.offsetY || 0
                    );
                    const ph = a.physics;
                    if (ph._requestLoopReset) {
                        ph._requestLoopReset = false;
                        if (a.video && a.video.currentTime > 1.5) {
                            try { a.video.currentTime = 0; } catch (_) {}
                        }
                    }
                    const alphaStr = String(typeof ph.alpha === 'number' ? ph.alpha.toFixed(3) : '1');
                    const baseFlip = o.flipX ? -1 : 1;
                    const dirFlip = (o.autoFaceDir === true) ? (ph.facing < 0 ? -1 : 1) : 1;
                    const sx = (ph.scaleX * baseFlip * dirFlip).toFixed(3);
                    const sy = ph.scaleY.toFixed(3);
                    const rot = Math.abs(ph.tilt) > 0.05 ? ` rotate(${ph.tilt.toFixed(1)}deg)` : '';
                    if (relayCtx.active && relayCtx.bounds) {
                        const gx = relayCtx.bounds.minX + ph.x;
                        const gy = relayCtx.bounds.minY + ph.y;
                        if (relayFrameOut) relayFrameOut[o.id] = { gx, gy, w: cw, h: ch, alpha: alphaStr, sx, sy, rot };
                        applyLocalViewportProjection(a.el, a.wrap, gx, gy, cw, ch, alphaStr, sx, sy, rot, relayCtx.bounds.own);
                    } else {
                        a.el.style.width = `${cw}px`;
                        a.el.style.height = `${ch}px`;
                        a.el.style.opacity = alphaStr;
                        a.el.style.transform = `translate3d(${ph.x.toFixed(1)}px, ${ph.y.toFixed(1)}px, 0)`;
                        if (a.wrap) a.wrap.style.transform = `scale(${sx}, ${sy})${rot}`;
                        if (!a.el.classList.contains('is-visible')) a.el.classList.add('is-visible');
                    }
                });
            }
            if (relayFrameOut && relayState.channel && nowMs - relayState.lastBroadcastTs >= 28) {
                relayState.lastBroadcastTs = nowMs;
                try {
                    relayState.channel.postMessage({ type: 'actors_frame', winId: RELAY_WIN_ID, actors: relayFrameOut });
                } catch (_) {}
            }
        };
        state.posRafId = requestAnimationFrame(tick);
    }

    // ==================== 一鍵匯入原便利貼立繪 ====================
    async function importFromExistingAvatarLive() {
        if (!window.FlowSystemAvatarLive || typeof window.FlowSystemAvatarLive.exportMediaSyncBundle !== 'function') {
            alert('尚未偵測到原本的便利貼立繪模組，請確認頁面已載入完成。');
            return;
        }
        const bundle = await window.FlowSystemAvatarLive.exportMediaSyncBundle();
        if (!bundle || !bundle.standee || !bundle.standee.blob) {
            alert('原本的「便利貼立繪」尚未上傳檔案，請直接在此上傳你的芙莉蓮 MP4／WebM／圖片即可！');
            return;
        }
        const s = bundle.standee;
        const scfg = bundle.standeeCfg || {};
        const assetId = uid('asset');
        await putAssetBlob(assetId, s.blob, { mime: s.mime, name: s.name });
        const outfit = {
            id: uid('outfit'),
            name: (s.name || '原版立繪').replace(/\.[^.]+$/, '').slice(0, 22),
            bodyType: 'half',
            assetId,
            mime: s.mime || s.blob.type || 'video/mp4',
            size: s.size || s.blob.size,
            sig: s.sig || `${s.blob.size}|${s.mime}|${s.name}`,
            height: parseInt(scfg.height, 10) || 260,
            width: parseInt(scfg.width, 10) || 280,
            offsetX: parseInt(scfg.offsetX, 10) || 0,
            offsetY: parseInt(scfg.offsetY, 10) || 18,
            flipX: false,
            chromaMode: scfg.autoRemoveBg ? 'white' : 'none',
            threshold: parseInt(scfg.threshold, 10) || 42
        };
        state.cfg.outfits.push(outfit);
        state.cfg.activeOutfitId = outfit.id;
        state.cfg.mode = 'video';
        state.cfg.enabled = true;
        saveCfg();
        await renderStageAll();
        renderModalPanel();
    }

    // ==================== 情境自動觸發引擎 ====================
    function triggerScenario(type) {
        if (type === 'happy') {
            state.cfg.aura = 'gold';
            state.cfg.sticker = 'sparkle';
            if (state.cfg.autoTriggers.happyOutfitId) {
                state.cfg.mode = 'video';
                state.cfg.activeOutfitId = state.cfg.autoTriggers.happyOutfitId;
            }
            saveCfg();
            renderStageAll();
            showSpeechBubble('太棒了！配息／填息目標達標 ✨', 3200);
        } else if (type === 'alert') {
            state.cfg.aura = 'none';
            state.cfg.sticker = 'sweat';
            if (state.cfg.autoTriggers.alertOutfitId) {
                state.cfg.mode = 'video';
                state.cfg.activeOutfitId = state.cfg.autoTriggers.alertOutfitId;
            }
            saveCfg();
            renderStageAll();
            showSpeechBubble('大盤震盪中，深呼吸穩住現金流 💧', 3200);
        } else if (type === 'night') {
            state.cfg.aura = 'magic';
            state.cfg.sticker = 'zzz';
            if (state.cfg.autoTriggers.nightOutfitId) {
                state.cfg.mode = 'video';
                state.cfg.activeOutfitId = state.cfg.autoTriggers.nightOutfitId;
            }
            saveCfg();
            renderStageAll();
            showSpeechBubble('夜深了，切換夜盤待機模式 🌙', 3200);
        }
        renderModalPanel();
    }

    function evaluateAutoTriggersOnBoot() {
        if (!state.cfg.enabled || !state.cfg.autoTriggers.enabled) return;
        const h = new Date().getHours();
        const ns = parseInt(state.cfg.autoTriggers.nightStartHour, 10) || 21;
        const ne = parseInt(state.cfg.autoTriggers.nightEndHour, 10) || 6;
        const isNight = ns > ne ? (h >= ns || h < ne) : (h >= ns && h < ne);
        if (isNight && state.cfg.autoTriggers.nightOutfitId) {
            const exists = state.cfg.outfits.some((o) => o.id === state.cfg.autoTriggers.nightOutfitId);
            if (exists) {
                state.cfg.mode = 'video';
                state.cfg.activeOutfitId = state.cfg.autoTriggers.nightOutfitId;
                state.cfg.aura = 'magic';
                saveCfg();
            }
        }
    }

    // ==================== Google Drive 增量同步介面 ====================
    async function exportWardrobeSyncBundle() {
        const assetIds = new Set();
        state.cfg.outfits.forEach((o) => { if (o.assetId) assetIds.add(o.assetId); });

        const assets = [];
        for (const id of assetIds) {
            const rec = await getAssetRecord(id);
            if (rec && rec.blob && rec.blob.size > 0) {
                const sig = `${rec.blob.size}|${rec.mime}|${rec.name}`;
                assets.push({
                    id,
                    blob: rec.blob,
                    mime: rec.mime || rec.blob.type || 'application/octet-stream',
                    name: rec.name || id,
                    size: rec.blob.size,
                    sig
                });
            }
        }
        return {
            version: 1,
            cfg: clone(state.cfg),
            assets
        };
    }

    async function importWardrobeSyncBundle(bundle) {
        if (!bundle || typeof bundle !== 'object') return { restoredAssets: 0, cfgUpdated: false };
        let restoredAssets = 0;
        if (Array.isArray(bundle.assets)) {
            for (const item of bundle.assets) {
                if (item && item.id && item.blob) {
                    await putAssetBlob(item.id, item.blob, { mime: item.mime, name: item.name });
                    restoredAssets++;
                }
            }
        }
        let cfgUpdated = false;
        if (bundle.cfg && typeof bundle.cfg === 'object') {
            state.cfg = deepMergeCfg(bundle.cfg);
            saveCfg();
            cfgUpdated = true;
            // 同步清理本機 IndexedDB 中已不在最新雲端清單內的孤兒素材
            try {
                const keepIds = new Set();
                (state.cfg.outfits || []).forEach((o) => { if (o && o.assetId) keepIds.add(o.assetId); });
                const allLocalIds = await listAllAssetIds();
                for (const localId of allLocalIds) {
                    if (!keepIds.has(localId)) {
                        await deleteAssetBlob(localId);
                    }
                }
            } catch (_) {}
        }
        await renderStageAll();
        if (state.dom.modal && state.dom.modal.classList.contains('is-open')) {
            renderModalPanel();
        }
        return { restoredAssets, cfgUpdated };
    }

    // ==================== 衣櫃管理彈窗 UI ====================
    function ensureModalDOM() {
        if (state.dom.modal) return state.dom.modal;
        const backdrop = document.createElement('div');
        backdrop.id = 'fswModalBackdrop';
        backdrop.innerHTML = `
            <div class="fsw-modal" role="dialog" aria-label="立繪衣櫃外掛">
                <div class="fsw-modal-header">
                    <div class="fsw-modal-title">
                        <span>👗 立繪專屬衣櫃</span>
                        <span class="fsw-badge">同場編排 · v2.8 GPU</span>
                    </div>
                    <div class="fsw-header-actions">
                        <button type="button" class="fsw-btn fsw-btn-sm" id="fswSideDockBtn" title="收合至右側並取消黑底遮罩，邊看真實畫面邊調整立繪大小、方向與特效">🪟 透視邊調邊看</button>
                        <button type="button" class="fsw-btn fsw-btn-sm" id="fswHeaderHideAllBtn" title="一鍵隱藏或顯示畫面上所有立繪（保留所有隊形與設定）">👁️ 隱藏全部立繪</button>
                        <label class="fsw-switch-label" title="開啟後由衣櫃接管便利貼上方立繪">
                            <input type="checkbox" id="fswMasterToggle">
                            <span>啟用衣櫃立繪</span>
                        </label>
                        <button type="button" class="fsw-close-btn" id="fswCloseBtn" aria-label="關閉">✕</button>
                    </div>
                </div>
                <div class="fsw-modal-body">
                    <div class="fsw-preview-col">
                        <div class="fsw-preview-box">
                            <div class="fsw-preview-hud" id="fswPreviewHud">即時預覽</div>
                            <div class="fsw-preview-stage" id="fswPreviewStage">
                                <div class="fsw-stage-inner" id="fswPreviewInner">
                                    <div class="fsw-aura-layer" data-aura="none"></div>
                                    <div class="fsw-media-wrap" id="fswPreviewMediaWrap"></div>
                                    <div class="fsw-sticker-badge is-hidden"></div>
                                </div>
                            </div>
                            <div class="fsw-preview-pill">📝 今日待辦 0</div>
                        </div>
                        <div class="fsw-preview-meta" id="fswPreviewMeta"></div>
                        <div class="fsw-card" style="margin-bottom:0;">
                            <div class="fsw-section-title" style="margin-bottom:6px;">
                                <span>舞台顯示模式</span>
                            </div>
                            <div class="fsw-btn-row">
                                <button type="button" class="fsw-btn fsw-btn-sm" data-switch-mode="video">🎬 動態套裝 (A)</button>
                                <button type="button" class="fsw-btn fsw-btn-sm" data-switch-mode="live2d">🔮 骨骼 (C)</button>
                            </div>
                        </div>
                    </div>
                    <div class="fsw-control-col">
                        <div class="fsw-tabs" id="fswTabs">
                            <button type="button" class="fsw-tab-btn is-active" data-tab="cast">🎭 同場編排 (5隻)</button>
                            <button type="button" class="fsw-tab-btn" data-tab="video">🎬 素材與細調</button>
                            <button type="button" class="fsw-tab-btn" data-tab="effects">✨ 特效／情境</button>
                            <button type="button" class="fsw-tab-btn" data-tab="live2d">🔮 骨骼 (C)</button>
                        </div>
                        <div class="fsw-panel-scroll" id="fswPanelScroll"></div>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(backdrop);
        state.dom.modal = backdrop;

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop && !state.sideDockMode) closeModal();
        });
        backdrop.querySelector('#fswCloseBtn').addEventListener('click', closeModal);
        backdrop.querySelector('#fswSideDockBtn').addEventListener('click', () => {
            state.sideDockMode = !state.sideDockMode;
            applySideDockClass();
        });
        backdrop.querySelector('#fswHeaderHideAllBtn').addEventListener('click', () => {
            toggleHideAllStandees();
        });
        backdrop.querySelector('#fswMasterToggle').addEventListener('change', (e) => {
            state.cfg.enabled = !!e.target.checked;
            saveCfg();
            renderStageAll();
            updatePreviewMeta();
        });
        backdrop.querySelectorAll('[data-switch-mode]').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.cfg.mode = btn.dataset.switchMode;
                state.activeTab = state.cfg.mode;
                saveCfg();
                renderStageAll();
                renderModalPanel();
            });
        });
        backdrop.querySelectorAll('.fsw-tab-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.activeTab = btn.dataset.tab;
                renderModalPanel();
            });
        });
        return backdrop;
    }

    function updatePreviewMeta() {
        if (!state.dom.modal) return;
        const meta = state.dom.modal.querySelector('#fswPreviewMeta');
        const toggle = state.dom.modal.querySelector('#fswMasterToggle');
        if (toggle) toggle.checked = !!state.cfg.enabled;
        applySideDockClass();
        const hideBtn = state.dom.modal.querySelector('#fswHeaderHideAllBtn');
        if (hideBtn) {
            hideBtn.textContent = state.cfg.allHidden ? '👁️ 恢復顯示立繪' : '🙈 隱藏全部立繪';
            hideBtn.classList.toggle('fsw-btn-danger', !!state.cfg.allHidden);
        }
        state.dom.modal.querySelectorAll('[data-switch-mode]').forEach((b) => {
            b.classList.toggle('fsw-btn-primary', b.dataset.switchMode === state.cfg.mode);
        });
        if (!meta) return;

        const modeName = state.cfg.mode === 'live2d' ? '路線 C：Live2D 插槽' : '路線 A：動態套裝';
        const o = getActiveOutfit();
        const totalBytes = state.cfg.outfits.reduce((s, x) => s + (Number(x.size) || 0), 0);
        const castIds = getCastOutfitIds();
        const castVideoCount = castIds.reduce((acc, cid) => {
            const item = state.cfg.outfits.find((x) => x.id === cid);
            return acc + (item && String(item.mime || '').startsWith('video/') ? 1 : 0);
        }, 0);
        const perfHint = (window.innerWidth <= 640 && castVideoCount >= 4)
            ? '<span style="color:#d97706;font-weight:700;">（手機自動啟用省電降幀）</span>'
            : '';
        meta.innerHTML = `
            <div><strong>目前模式：</strong>${esc(modeName)}</div>
            <div><strong>編輯中主套裝：</strong>${state.cfg.mode === 'video' ? esc(o ? `${o.name} (${o.bodyType === 'full' ? '全身' : '半身'})` : '尚未新增') : '待掛載骨骼模型'}</div>
            <div><strong>同場登場：</strong>${castIds.length} / ${MAX_SIMULTANEOUS_CAST} 隻${perfHint}</div>
            <div><strong>衣櫃總容量：</strong>${formatSize(totalBytes)}（支援 Google Drive 增量同步）</div>
        `;
    }

    function renderModalPanel() {
        if (!state.dom.modal) return;
        state.dom.modal.querySelectorAll('.fsw-tab-btn').forEach((b) => {
            b.classList.toggle('is-active', b.dataset.tab === state.activeTab);
        });
        updatePreviewMeta();

        const panel = state.dom.modal.querySelector('#fswPanelScroll');
        if (state.activeTab === 'cast') renderTabCast(panel);
        else if (state.activeTab === 'video') renderTabVideo(panel);
        else if (state.activeTab === 'effects') renderTabEffects(panel);
        else renderTabLive2D(panel);
    }

    function renderTabCast(panel) {
        const castIds = getCastOutfitIds();
        const castSet = new Set(castIds);
        const availableToAdd = state.cfg.outfits.filter((o) => !castSet.has(o.id));

        const rowsHtml = castIds.map((id, idx) => {
            const o = state.cfg.outfits.find((x) => x.id === id);
            if (!o) return '';
            const thumb = getPersistedThumb(o.assetId);
            const curMode = o.motionMode || 'docked';
            const curScale = Math.round((Number(o.standScale) || 1.0) * 100);
            const isStand = curMode === 'free_stand';
            return `
            <div class="fsw-cast-row ${isStand ? 'is-stand' : ''}" data-cast-id="${esc(o.id)}">
                <div class="fsw-cast-head">
                    <div class="fsw-cast-thumb">
                        ${thumb ? `<img src="${thumb}" alt="">` : `<span>${String(o.mime || '').startsWith('video/') ? '🎬' : '🖼️'}</span>`}
                    </div>
                    <div class="fsw-cast-info">
                        <div class="fsw-cast-name">
                            <span class="fsw-cast-slot">#${idx + 1}</span>
                            <span>${esc(o.name)}</span>
                        </div>
                        <div class="fsw-cast-sub">${isStand ? `位置 X:${Math.round(o.standX ?? 50)}% · Y:${Math.round(o.standY ?? 70)}% · 圖層:${parseInt(o.standZ, 10) || 10}` : '動態巡航／停駐中'}</div>
                    </div>
                    <button type="button" class="fsw-btn fsw-btn-sm fsw-cast-remove" data-remove-id="${esc(o.id)}" title="將此角色移出舞台">✕ 下場</button>
                </div>
                <div class="fsw-cast-controls">
                    <select class="fsw-select fsw-cast-mode-sel" data-mode-id="${esc(o.id)}" title="獨立切換此角色的動作與呈現模式">
                        ${MOTION_MODES.map((m) => `<option value="${m.id}" ${curMode === m.id ? 'selected' : ''}>${m.label}</option>`).join('')}
                    </select>
                    <button type="button" class="fsw-btn fsw-btn-sm fsw-cast-flip ${o.flipX ? 'fsw-btn-primary' : ''}" data-flip-id="${esc(o.id)}" title="水平左右轉向">⇄ ${o.flipX ? '朝左' : '朝右'}</button>
                    <button type="button" class="fsw-btn fsw-btn-sm fsw-cast-zup" data-zup-id="${esc(o.id)}" title="往前一層（蓋過後方角色）">↑ 前</button>
                    <button type="button" class="fsw-btn fsw-btn-sm fsw-cast-zdown" data-zdown-id="${esc(o.id)}" title="往後一層">↓ 後</button>
                </div>
                <div class="fsw-cast-scale-row">
                    <span>大小</span>
                    <input type="range" min="50" max="150" step="5" value="${curScale}" class="fsw-cast-scale-slider" data-scale-id="${esc(o.id)}">
                    <span class="fsw-cast-scale-val">${curScale}%</span>
                </div>
            </div>`;
        }).join('');

        panel.innerHTML = `
            <div class="fsw-card">
                <div class="fsw-section-title">
                    <span>🎭 同場舞台總控台（${castIds.length} / ${MAX_SIMULTANEOUS_CAST} 隻）</span>
                    <span class="fsw-hint">一頁直接調全部角色，免切換主角</span>
                </div>
                <div class="fsw-btn-row" style="margin-bottom:10px;">
                    <button type="button" class="fsw-btn fsw-btn-sm ${state.cfg.arrangeMode ? 'fsw-btn-primary' : ''}" id="fswBtnToggleArrange">
                        ${state.cfg.arrangeMode ? '🔒 鎖定所有位置' : '🔓 開始全螢幕拖曳排隊形'}
                    </button>
                    <button type="button" class="fsw-btn fsw-btn-sm" id="fswBtnAllStand">🧍 全部改自由站立</button>
                    <button type="button" class="fsw-btn fsw-btn-sm" id="fswBtnAutoLineup">📐 一鍵整齊排隊</button>
                    <button type="button" class="fsw-btn fsw-btn-sm ${state.cfg.allHidden ? 'fsw-btn-danger' : ''}" id="fswBtnCastHideAll">
                        ${state.cfg.allHidden ? '👁️ 恢復顯示立繪' : '🙈 隱藏全部立繪'}
                    </button>
                    <button type="button" class="fsw-btn fsw-btn-sm ${state.cfg.multiScreenRelay ? 'fsw-btn-primary' : ''}" id="fswBtnMultiScreenRelay" title="在多螢幕開啟多個 FlowSystem 視窗時，讓漫遊立繪自動跨螢幕接力穿越">
                        ${state.cfg.multiScreenRelay ? `🖥️ 跨螢幕接力：開（${Math.max(1, relayState.peers.size)}視窗）` : '🖥️ 跨螢幕多視窗接力'}
                    </button>
                </div>
                <div class="fsw-cast-list">
                    ${rowsHtml || '<div class="fsw-hint" style="padding:14px 4px;">目前尚未有角色上場，請先到「🎬 素材與細調」上傳套裝或從下方加入角色。</div>'}
                </div>
                ${(castIds.length < MAX_SIMULTANEOUS_CAST && availableToAdd.length > 0) ? `
                <div class="fsw-cast-add-bar">
                    <select class="fsw-select" id="fswCastAddSelect" style="flex:1;">
                        ${availableToAdd.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}
                    </select>
                    <button type="button" class="fsw-btn fsw-btn-sm fsw-btn-primary" id="fswCastAddBtn">＋ 加入上場</button>
                </div>` : ''}
            </div>
        `;

        panel.querySelector('#fswBtnToggleArrange')?.addEventListener('click', () => {
            state.cfg.allHidden = false;
            state.cfg.arrangeMode = !state.cfg.arrangeMode;
            if (state.cfg.arrangeMode) {
                // 進入排隊模式時，若主角或任一角色仍為停駐(docked)，自動轉為 free_stand 讓全部角色（含主角）皆可直接拖曳
                const n = Math.max(1, castIds.length);
                castIds.forEach((id, idx) => {
                    const o = state.cfg.outfits.find((x) => x.id === id);
                    if (!o) return;
                    if (!o.motionMode || o.motionMode === 'docked') {
                        o.motionMode = 'free_stand';
                        if (typeof o.standX !== 'number' || o.standX === 50) {
                            o.standX = n === 1 ? 50 : Math.round(10 + (80 * idx) / (n - 1));
                        }
                        if (typeof o.standY !== 'number') o.standY = 72;
                    }
                });
                saveCfg();
                renderStageAll();
                state.sideDockMode = true; // 自動切到右側透視面板，左邊全螢幕直接拖曳、右邊即時微調！
                applySideDockClass();
                renderModalPanel();
            } else {
                saveCfg();
                syncArrangeHudAndBodyClass();
                renderModalPanel();
            }
        });

        panel.querySelector('#fswBtnAllStand')?.addEventListener('click', () => {
            state.cfg.allHidden = false;
            setAllCastToFreeStand();
        });

        panel.querySelector('#fswBtnAutoLineup')?.addEventListener('click', () => {
            state.cfg.allHidden = false;
            autoLineUpFreeStandCast();
            renderModalPanel();
        });

        panel.querySelector('#fswBtnCastHideAll')?.addEventListener('click', () => {
            toggleHideAllStandees();
        });

        panel.querySelector('#fswBtnMultiScreenRelay')?.addEventListener('click', () => {
            state.cfg.multiScreenRelay = !state.cfg.multiScreenRelay;
            saveCfg();
            const ch = ensureRelayChannel();
            if (ch) {
                try { ch.postMessage({ type: 'relay_toggle', winId: RELAY_WIN_ID, enabled: !!state.cfg.multiScreenRelay }); } catch (_) {}
            }
            renderModalPanel();
        });

        panel.querySelectorAll('.fsw-cast-mode-sel').forEach((sel) => {
            sel.addEventListener('change', () => {
                const o = state.cfg.outfits.find((x) => x.id === sel.dataset.modeId);
                if (!o) return;
                o.motionMode = sel.value;
                if (o.motionMode === 'free_stand' && typeof o.standX !== 'number') {
                    o.standX = 50;
                    o.standY = 72;
                }
                saveCfg();
                renderStageAll();
                renderModalPanel();
            });
        });

        panel.querySelectorAll('.fsw-cast-flip').forEach((btn) => {
            btn.addEventListener('click', () => {
                const o = state.cfg.outfits.find((x) => x.id === btn.dataset.flipId);
                if (!o) return;
                o.flipX = !o.flipX;
                saveCfg();
                renderModalPanel();
            });
        });

        panel.querySelectorAll('.fsw-cast-zup').forEach((btn) => {
            btn.addEventListener('click', () => {
                const o = state.cfg.outfits.find((x) => x.id === btn.dataset.zupId);
                if (!o) return;
                o.standZ = Math.min(99, (parseInt(o.standZ, 10) || 10) + 2);
                saveCfg();
                renderModalPanel();
            });
        });

        panel.querySelectorAll('.fsw-cast-zdown').forEach((btn) => {
            btn.addEventListener('click', () => {
                const o = state.cfg.outfits.find((x) => x.id === btn.dataset.zdownId);
                if (!o) return;
                o.standZ = Math.max(1, (parseInt(o.standZ, 10) || 10) - 2);
                saveCfg();
                renderModalPanel();
            });
        });

        panel.querySelectorAll('.fsw-cast-scale-slider').forEach((slider) => {
            slider.addEventListener('input', () => {
                const o = state.cfg.outfits.find((x) => x.id === slider.dataset.scaleId);
                if (!o) return;
                const pct = parseInt(slider.value, 10) || 100;
                o.standScale = pct / 100;
                const valEl = slider.parentElement.querySelector('.fsw-cast-scale-val');
                if (valEl) valEl.textContent = `${pct}%`;
                saveCfg();
            });
        });

        panel.querySelectorAll('.fsw-cast-remove').forEach((btn) => {
            btn.addEventListener('click', () => {
                const rid = btn.dataset.removeId;
                if (state.cfg.activeOutfitId === rid) {
                    const nextComp = (state.cfg.companionIds || [])[0];
                    if (nextComp) {
                        state.cfg.activeOutfitId = nextComp;
                        state.cfg.companionIds = state.cfg.companionIds.filter((c) => c !== nextComp);
                    } else {
                        state.cfg.activeOutfitId = '';
                    }
                } else {
                    state.cfg.companionIds = (state.cfg.companionIds || []).filter((c) => c !== rid);
                }
                saveCfg();
                renderStageAll();
                renderModalPanel();
            });
        });

        panel.querySelector('#fswCastAddBtn')?.addEventListener('click', () => {
            const sel = panel.querySelector('#fswCastAddSelect');
            const addId = sel ? sel.value : '';
            if (!addId) return;
            const target = state.cfg.outfits.find((o) => o.id === addId);
            if (!state.cfg.activeOutfitId) {
                state.cfg.activeOutfitId = addId;
            } else {
                const list = Array.isArray(state.cfg.companionIds) ? state.cfg.companionIds.slice() : [];
                if (!list.includes(addId) && list.length < MAX_SIMULTANEOUS_CAST - 1) {
                    list.push(addId);
                    state.cfg.companionIds = list;
                }
            }
            if (target && (!target.motionMode || target.motionMode === 'docked')) {
                target.motionMode = 'free_stand';
                target.standX = Math.min(88, 16 + getCastOutfitIds().length * 16);
                target.standY = 72;
            }
            saveCfg();
            renderStageAll();
            renderModalPanel();
        });
    }

    function renderTabVideo(panel) {
        const active = getActiveOutfit();
        const compSet = new Set(state.cfg.companionIds || []);
        const cardsHtml = state.cfg.outfits.map((o) => {
            const isPrimary = !!(active && active.id === o.id);
            const isComp = !isPrimary && compSet.has(o.id);
            const mObj = MOTION_MODES.find((m) => m.id === (o.motionMode || 'docked')) || MOTION_MODES[0];
            return `
            <div class="fsw-outfit-card ${isPrimary ? 'is-active' : ''} ${isComp ? 'is-companion' : ''}" data-outfit-id="${esc(o.id)}">
                <div class="fsw-outfit-thumb" data-thumb-asset="${esc(o.assetId)}" data-thumb-mime="${esc(o.mime)}">
                    <span class="fsw-motion-pill">${mObj.short}</span>
                    ${getPersistedThumb(o.assetId)
                        ? `<img src="${getPersistedThumb(o.assetId)}" alt="">`
                        : `<span>${String(o.mime || '').startsWith('video/') ? '🎬' : '🖼️'}</span>`}
                </div>
                <div class="fsw-outfit-name">${esc(o.name)}</div>
                <div class="fsw-outfit-tags">
                    <span>${o.bodyType === 'full' ? '全身' : '半身'} · ${formatSize(o.size)}</span>
                    <div style="display:flex;align-items:center;gap:4px;">
                        ${isPrimary
                            ? '<span class="fsw-cast-tag is-primary">👑 主角</span>'
                            : `<button type="button" class="fsw-cast-btn ${isComp ? 'is-on' : ''}" data-toggle-comp="${esc(o.id)}" title="加入或移出同場登場（最多 5 隻）">${isComp ? '✓ 同場' : '＋同場'}</button>`}
                        <button type="button" class="fsw-btn fsw-btn-sm fsw-btn-danger" data-del-outfit="${esc(o.id)}" title="刪除">✕</button>
                    </div>
                </div>
            </div>`;
        }).join('');

        panel.innerHTML = `
            <div class="fsw-card">
                <div class="fsw-section-title">
                    <span>新增 5～10 秒動態套裝（半身／全身皆可共存）</span>
                </div>
                <div class="fsw-btn-row">
                    <label class="fsw-btn fsw-btn-primary">
                        ＋ 上傳動態影片／立繪 (MP4/WebM/WebP/PNG)
                        <input type="file" id="fswUploadOutfitInput" accept="video/mp4,video/webm,image/webp,image/png,image/gif,image/jpeg" style="display:none;">
                    </label>
                    <button type="button" class="fsw-btn" id="fswImportLegacyBtn">📥 一鍵匯入原便利貼立繪</button>
                </div>
                <div class="fsw-hint" style="margin-top:8px;">
                    點擊卡片設為主編輯套裝，點「＋同場」可同時派出最多 5 隻角色在畫面飛舞、奔跑或彈跳（手機建議 2～3 隻 MP4 最省電）。
                </div>
                <div class="fsw-outfit-grid">${cardsHtml || '<div class="fsw-hint" style="grid-column:1/-1;padding:12px 0;">尚無套裝，請點擊上方按鈕匯入原版立繪或上傳新造型。</div>'}</div>
            </div>
            ${active ? `
            <div class="fsw-card">
                <div class="fsw-section-title">
                    <span>目前套裝微調（獨立記憶，切換不跑位）</span>
                </div>
                <div class="fsw-form-grid">
                    <div class="fsw-field">
                        <label>套裝名稱</label>
                        <input type="text" id="fswOutfitName" value="${esc(active.name)}">
                    </div>
                    <div class="fsw-field">
                        <label>構圖比例</label>
                        <select id="fswOutfitBodyType">
                            <option value="half" ${active.bodyType === 'half' ? 'selected' : ''}>半身立繪（較貼近便利貼）</option>
                            <option value="full" ${active.bodyType === 'full' ? 'selected' : ''}>全身立繪（較高挑）</option>
                        </select>
                    </div>
                    <div class="fsw-field">
                        <label><span>顯示高度</span><span id="fswValH">${active.height}px</span></label>
                        <input type="range" id="fswRangeH" min="120" max="540" step="4" value="${active.height}">
                    </div>
                    <div class="fsw-field">
                        <label><span>容器寬度</span><span id="fswValW">${active.width}px</span></label>
                        <input type="range" id="fswRangeW" min="120" max="540" step="4" value="${active.width}">
                    </div>
                    <div class="fsw-field">
                        <label><span>左右微調 (X)</span><span id="fswValX">${active.offsetX}px</span></label>
                        <input type="range" id="fswRangeX" min="-150" max="150" step="2" value="${active.offsetX}">
                    </div>
                    <div class="fsw-field">
                        <label><span>上下微調 (Y)</span><span id="fswValY">${active.offsetY}px</span></label>
                        <input type="range" id="fswRangeY" min="-80" max="120" step="2" value="${active.offsetY}">
                    </div>
                    <div class="fsw-field">
                        <label>即時去背模式</label>
                        <select id="fswChromaMode">
                            <option value="none" ${active.chromaMode === 'none' ? 'selected' : ''}>不去背（已透明 WebM/PNG）</option>
                            <option value="green" ${active.chromaMode === 'green' ? 'selected' : ''}>綠幕去背（保留翠綠瞳孔）</option>
                            <option value="white" ${active.chromaMode === 'white' ? 'selected' : ''}>白底去背（邊緣連通）</option>
                        </select>
                    </div>
                    <div class="fsw-field">
                        <label><span>去背容許度</span><span id="fswValThr">${active.threshold}</span></label>
                        <input type="range" id="fswRangeThr" min="15" max="110" step="1" value="${active.threshold}">
                    </div>
                    <div class="fsw-field">
                        <label>呈現與行動模式（每套獨立）</label>
                        <select id="fswMotionMode">
                            ${MOTION_MODES.map((m) => `<option value="${m.id}" ${(active.motionMode || 'docked') === m.id ? 'selected' : ''}>${m.label}</option>`).join('')}
                        </select>
                    </div>
                    <div class="fsw-field">
                        <label>螢幕邊界處理</label>
                        <select id="fswEdgeMode">
                            ${EDGE_MODES.map((em) => `<option value="${em.id}" ${(active.edgeMode || 'soft_bounce') === em.id ? 'selected' : ''}>${em.label}</option>`).join('')}
                        </select>
                    </div>
                    <div class="fsw-field">
                        <label>移動速度</label>
                        <select id="fswMotionSpeed">
                            <option value="slow" ${active.motionSpeed === 'slow' ? 'selected' : ''}>🐢 慢速優雅</option>
                            <option value="normal" ${(active.motionSpeed || 'normal') === 'normal' ? 'selected' : ''}>✨ 標準流暢</option>
                            <option value="fast" ${active.motionSpeed === 'fast' ? 'selected' : ''}>⚡ 活潑快速</option>
                        </select>
                    </div>
                    <div class="fsw-field">
                        <label>循環無縫過場風格</label>
                        <select id="fswSeamlessLoop">
                            ${SEAMLESS_STYLES.map((st) => `<option value="${st.id}" ${(active.seamlessLoop === 'auto' ? 'glow' : (active.seamlessLoop || 'glow')) === st.id ? 'selected' : ''}>${st.label}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:14px;align-items:center;">
                    <label class="fsw-switch-label">
                        <input type="checkbox" id="fswOutfitFlipX" ${active.flipX ? 'checked' : ''}>
                        <span>固定水平鏡像</span>
                    </label>
                    <label class="fsw-switch-label" title="僅建議純側身奔跑角色勾選；正面立繪請保持關閉以維持自然姿態">
                        <input type="checkbox" id="fswAutoFaceDir" ${active.autoFaceDir === true ? 'checked' : ''}>
                        <span>側身專用：折返自動翻轉</span>
                    </label>
                </div>
            </div>` : ''}
        `;

        // 載入縮圖（iOS/iPadOS v1.6：比照主舞台模式，DOM 掛載 + 單執行緒排隊解碼 + 像素非空檢查 + 邊緣去背，確保手機縮圖 100% 顯示）
        function renderVideoFrameToThumbUrl(videoEl, chromaMode, threshold) {
            const vw = videoEl.videoWidth || 0;
            const vh = videoEl.videoHeight || 0;
            if (vw <= 0 || vh <= 0) return '';
            const maxSide = 220;
            const scale = Math.min(1, maxSide / Math.max(vw, vh));
            const cw = Math.max(16, Math.round(vw * scale));
            const ch = Math.max(16, Math.round(vh * scale));
            const c = document.createElement('canvas');
            c.width = cw;
            c.height = ch;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(videoEl, 0, 0, cw, ch);
            const imgData = ctx.getImageData(0, 0, cw, ch);
            const d = imgData.data;
            // 檢查畫面是否真的已解碼出像素（避免 iOS 抓到全黑或全透明未就緒影格）
            let hasPixel = false;
            const step = Math.max(4, Math.floor(d.length / 600) * 4);
            for (let i = 0; i < d.length; i += step) {
                if (d[i + 3] > 10 && (d[i] + d[i + 1] + d[i + 2]) > 15) {
                    hasPixel = true;
                    break;
                }
            }
            if (!hasPixel) return '';
            if (chromaMode && chromaMode !== 'none') {
                applyEdgeChromaKey(imgData, chromaMode, threshold);
                ctx.putImageData(imgData, 0, 0);
            }
            return canvasToSafeThumbUrl(c, 180);
        }

        async function captureVideoThumbDataUrl(assetId, url, chromaMode, threshold, token) {
            const mode = chromaMode || 'green';
            const thr = Number(threshold) || 52;
            const cacheKey = `${assetId}|${mode}|${thr}`;
            if (state.thumbCache && state.thumbCache.has(cacheKey)) {
                return state.thumbCache.get(cacheKey);
            }
            // 若正好是目前主舞台播放中的套裝，直接從 stageVideo 零延遲擷取
            const curOutfit = getActiveOutfit();
            if (curOutfit && curOutfit.assetId === assetId && state.dom.stageVideo &&
                state.dom.stageVideo.readyState >= 2 && state.dom.stageVideo.videoWidth > 0) {
                try {
                    const quickUrl = renderVideoFrameToThumbUrl(state.dom.stageVideo, mode, thr);
                    if (quickUrl) {
                        state.thumbCache.set(cacheKey, quickUrl);
                        return quickUrl;
                    }
                } catch (_) {}
            }
            return new Promise((resolve) => {
                let settled = false;
                let rafId = 0;
                const v = document.createElement('video');
                v.muted = true;
                v.defaultMuted = true;
                v.loop = true;
                v.playsInline = true;
                v.autoplay = true;
                v.setAttribute('muted', '');
                v.setAttribute('playsinline', '');
                v.setAttribute('webkit-playsinline', '');
                v.preload = 'auto';
                // 掛載到文件內（2px 透明），避免 iOS Safari 拒絕解碼未掛載 DOM 的 <video>
                v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;';
                document.body.appendChild(v);

                const finish = (dataUrl) => {
                    if (settled) return;
                    settled = true;
                    if (rafId) cancelAnimationFrame(rafId);
                    clearTimeout(timer);
                    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (_) {}
                    try { v.remove(); } catch (_) {}
                    if (dataUrl && state.thumbCache) state.thumbCache.set(cacheKey, dataUrl);
                    resolve(dataUrl || '');
                };

                const timer = setTimeout(() => finish(''), 4500);
                v.addEventListener('error', () => finish(''), { once: true });

                let frameChecks = 0;
                const pollFrame = () => {
                    if (settled) return;
                    if (token !== state.thumbRenderToken) {
                        finish('');
                        return;
                    }
                    if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
                        frameChecks++;
                        try {
                            const dataUrl = renderVideoFrameToThumbUrl(v, mode, thr);
                            if (dataUrl) {
                                finish(dataUrl);
                                return;
                            }
                        } catch (_) {}
                        if (frameChecks > 40) {
                            finish('');
                            return;
                        }
                    }
                    rafId = requestAnimationFrame(pollFrame);
                };

                v.src = url;
                try { v.load(); } catch (_) {}
                try {
                    const p = v.play();
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                } catch (_) {}
                rafId = requestAnimationFrame(pollFrame);
            });
        }

        const outfitMapByAsset = {};
        state.cfg.outfits.forEach((o) => { if (o && o.assetId) outfitMapByAsset[o.assetId] = o; });
        const myThumbToken = ++state.thumbRenderToken;
        const thumbEls = Array.from(panel.querySelectorAll('[data-thumb-asset]'));

        // 單執行緒依序解碼（一次只開 1 個影片解碼器，徹底避開 iOS Safari 硬體解碼上限）
        (async () => {
            for (const el of thumbEls) {
                if (myThumbToken !== state.thumbRenderToken || !document.body.contains(el)) break;
                const aid = el.dataset.thumbAsset;
                const url = await getAssetUrl(aid);
                if (!url || myThumbToken !== state.thumbRenderToken || !document.body.contains(el)) continue;
                if (String(el.dataset.thumbMime || '').startsWith('video/')) {
                    const persisted = getPersistedThumb(aid);
                    if (persisted) {
                        el.innerHTML = `<img src="${persisted}" alt="">`;
                        continue;
                    }
                    const oCfg = outfitMapByAsset[aid] || {};
                    const thumbUrl = await captureVideoThumbDataUrl(
                        aid,
                        url,
                        oCfg.chromaMode || 'green',
                        oCfg.threshold || 52,
                        myThumbToken
                    );
                    if (myThumbToken !== state.thumbRenderToken || !document.body.contains(el)) break;
                    if (thumbUrl) {
                        savePersistedThumb(aid, thumbUrl);
                        el.innerHTML = `<img src="${thumbUrl}" alt="">`;
                    }
                } else {
                    el.innerHTML = `<img src="${url}" alt="">`;
                }
            }
        })();

        panel.querySelector('#fswImportLegacyBtn').addEventListener('click', importFromExistingAvatarLive);
        panel.querySelector('#fswUploadOutfitInput').addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            const assetId = uid('asset');
            await putAssetBlob(assetId, file, { mime: file.type, name: file.name });
            const isVideo = String(file.type || '').startsWith('video/');
            const outfit = {
                id: uid('outfit'),
                name: file.name.replace(/\.[^.]+$/, '').slice(0, 22) || '新套裝',
                bodyType: 'full',
                assetId,
                mime: file.type || 'application/octet-stream',
                size: file.size,
                sig: `${file.size}|${file.type}|${file.name}`,
                height: 320,
                width: 240,
                offsetX: 0,
                offsetY: 16,
                flipX: false,
                chromaMode: isVideo ? 'green' : 'none',
                threshold: 42,
                motionMode: 'docked',
                edgeMode: 'soft_bounce',
                motionSpeed: 'normal',
                autoFaceDir: false,
                seamlessLoop: 'glow'
            };
            state.cfg.outfits.push(outfit);
            state.cfg.activeOutfitId = outfit.id;
            state.cfg.mode = 'video';
            state.cfg.enabled = true;
            saveCfg();
            await renderStageAll();
            renderModalPanel();
        });

        panel.querySelectorAll('.fsw-outfit-card').forEach((card) => {
            card.addEventListener('click', (e) => {
                if (e.target.closest('[data-del-outfit]') || e.target.closest('[data-toggle-comp]')) return;
                const nextId = card.dataset.outfitId;
                state.cfg.activeOutfitId = nextId;
                // 若原本在同場清單中，升格為主角時自動移出 companionIds 避免重複
                state.cfg.companionIds = (state.cfg.companionIds || []).filter((cid) => cid !== nextId);
                state.cfg.mode = 'video';
                state.primaryPhysics = null;
                saveCfg();
                renderStageAll();
                renderModalPanel();
            });
        });

        panel.querySelectorAll('[data-toggle-comp]').forEach((btn) => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const cid = btn.dataset.toggleComp;
                const list = Array.isArray(state.cfg.companionIds) ? state.cfg.companionIds.slice() : [];
                const idx = list.indexOf(cid);
                if (idx >= 0) {
                    list.splice(idx, 1);
                } else {
                    if (list.length >= MAX_SIMULTANEOUS_CAST - 1) {
                        alert(`同場最多可同時顯示 ${MAX_SIMULTANEOUS_CAST} 隻立繪（1 隻主角＋${MAX_SIMULTANEOUS_CAST - 1} 隻小夥伴），請先取消其中 1 隻再加入。`);
                        return;
                    }
                    // 若該套裝原本是停駐模式，加入同場時自動切為飛舞／奔跑／彈跳／漂浮避免重疊
                    const targetOutfit = state.cfg.outfits.find((o) => o.id === cid);
                    if (targetOutfit && (!targetOutfit.motionMode || targetOutfit.motionMode === 'docked')) {
                        const autoCycle = ['hover_glide', 'fly', 'depth_roam', 'corner_guard'];
                        targetOutfit.motionMode = autoCycle[list.length % autoCycle.length];
                    }
                    list.push(cid);
                }
                state.cfg.companionIds = list;
                state.cfg.enabled = true;
                saveCfg();
                await syncCompanionActors();
                renderModalPanel();
            });
        });

        panel.querySelectorAll('[data-del-outfit]').forEach((btn) => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const id = btn.dataset.delOutfit;
                const idx = state.cfg.outfits.findIndex((o) => o.id === id);
                if (idx === -1) return;
                const [removed] = state.cfg.outfits.splice(idx, 1);
                await deleteAssetBlob(removed.assetId);
                state.cfg.companionIds = (state.cfg.companionIds || []).filter((cid) => cid !== id);
                if (state.cfg.activeOutfitId === id) {
                    state.cfg.activeOutfitId = state.cfg.outfits[0] ? state.cfg.outfits[0].id : '';
                    state.cfg.companionIds = state.cfg.companionIds.filter((cid) => cid !== state.cfg.activeOutfitId);
                }
                saveCfg();
                await renderStageAll();
                renderModalPanel();
            });
        });

        if (active) {
            const bind = (sel, evt, fn) => {
                const el = panel.querySelector(sel);
                if (el) el.addEventListener(evt, fn);
            };
            bind('#fswOutfitName', 'change', (e) => { active.name = e.target.value.trim() || '未命名套裝'; saveCfg(); renderModalPanel(); });
            bind('#fswOutfitBodyType', 'change', (e) => {
                active.bodyType = e.target.value;
                if (active.bodyType === 'full' && active.height < 280) { active.height = 330; active.width = 240; }
                saveCfg(); renderStageAll(); renderModalPanel();
            });
            bind('#fswRangeH', 'input', (e) => { active.height = parseInt(e.target.value, 10); panel.querySelector('#fswValH').textContent = `${active.height}px`; saveCfg(); state.lastTransformKey = ''; syncPreviewGeometry(); });
            bind('#fswRangeW', 'input', (e) => { active.width = parseInt(e.target.value, 10); panel.querySelector('#fswValW').textContent = `${active.width}px`; saveCfg(); state.lastTransformKey = ''; syncPreviewGeometry(); });
            bind('#fswRangeX', 'input', (e) => { active.offsetX = parseInt(e.target.value, 10); panel.querySelector('#fswValX').textContent = `${active.offsetX}px`; saveCfg(); state.lastTransformKey = ''; syncPreviewGeometry(); });
            bind('#fswRangeY', 'input', (e) => { active.offsetY = parseInt(e.target.value, 10); panel.querySelector('#fswValY').textContent = `${active.offsetY}px`; saveCfg(); state.lastTransformKey = ''; syncPreviewGeometry(); });
            bind('#fswChromaMode', 'change', (e) => { active.chromaMode = e.target.value; saveCfg(); renderStageAll(); });
            bind('#fswRangeThr', 'input', (e) => { active.threshold = parseInt(e.target.value, 10); panel.querySelector('#fswValThr').textContent = `${active.threshold}`; saveCfg(); renderStageAll(); });
            bind('#fswOutfitFlipX', 'change', (e) => { active.flipX = !!e.target.checked; saveCfg(); renderStageAll(); });
            bind('#fswMotionMode', 'change', (e) => { active.motionMode = e.target.value; state.primaryPhysics = null; saveCfg(); renderStageAll(); renderModalPanel(); });
            bind('#fswEdgeMode', 'change', (e) => { active.edgeMode = e.target.value; state.primaryPhysics = null; saveCfg(); renderStageAll(); });
            bind('#fswMotionSpeed', 'change', (e) => { active.motionSpeed = e.target.value; saveCfg(); });
            bind('#fswAutoFaceDir', 'change', (e) => { active.autoFaceDir = !!e.target.checked; saveCfg(); });
            bind('#fswSeamlessLoop', 'change', (e) => { active.seamlessLoop = e.target.value; saveCfg(); renderStageAll(); });
        }
    }

    function renderTabEffects(panel) {
        const auraChips = AURAS.map((a) => `<button type="button" class="fsw-chip ${state.cfg.aura === a.id ? 'is-active' : ''}" data-aura-pick="${a.id}">${a.label}</button>`).join('');
        const stickerChips = STICKERS.map((s) => `<button type="button" class="fsw-chip ${state.cfg.sticker === s.id ? 'is-active' : ''}" data-sticker-pick="${s.id}">${s.label}</button>`).join('');
        const outfitOpts = `<option value="">（不自動切換套裝）</option>` + state.cfg.outfits.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('');

        panel.innerHTML = `
            <div class="fsw-card">
                <div class="fsw-section-title"><span>✨ 零裁切光環特效</span></div>
                <div class="fsw-chip-group">${auraChips}</div>
            </div>
            <div class="fsw-card">
                <div class="fsw-section-title"><span>💬 頭側動態表情貼紙包</span></div>
                <div class="fsw-chip-group">${stickerChips}</div>
            </div>
            <div class="fsw-card">
                <div class="fsw-section-title">
                    <span>⚡ 情境自動觸發與互動測試</span>
                    <label class="fsw-switch-label"><input type="checkbox" id="fswAutoTrigToggle" ${state.cfg.autoTriggers.enabled ? 'checked' : ''}><span>啟用夜間自動切換</span></label>
                </div>
                <div class="fsw-form-grid" style="margin-bottom:10px;">
                    <div class="fsw-field">
                        <label>領息／填息開心套裝</label>
                        <select id="fswTrigHappy">${outfitOpts}</select>
                    </div>
                    <div class="fsw-field">
                        <label>大盤震盪／貼息套裝</label>
                        <select id="fswTrigAlert">${outfitOpts}</select>
                    </div>
                    <div class="fsw-field">
                        <label>夜間 21:00–06:00 待機套裝</label>
                        <select id="fswTrigNight">${outfitOpts}</select>
                    </div>
                    <div class="fsw-field">
                        <label>便利貼展開時立繪處理</label>
                        <select id="fswExpandedMode">
                            <option value="auto_fit" ${state.cfg.expandedMode === 'auto_fit' ? 'selected' : ''}>智慧縮放（保留在上方）</option>
                            <option value="keep" ${state.cfg.expandedMode === 'keep' ? 'selected' : ''}>維持原尺寸</option>
                            <option value="hide" ${state.cfg.expandedMode === 'hide' ? 'selected' : ''}>展開時暫時隱藏</option>
                        </select>
                    </div>
                </div>
                <div class="fsw-btn-row" style="margin-bottom:10px;">
                    <button type="button" class="fsw-btn fsw-btn-sm" data-test-scen="happy">✨ 試播：配息達標</button>
                    <button type="button" class="fsw-btn fsw-btn-sm" data-test-scen="alert">💧 試播：震盪提醒</button>
                    <button type="button" class="fsw-btn fsw-btn-sm" data-test-scen="night">🌙 試播：夜盤待機</button>
                    <button type="button" class="fsw-btn fsw-btn-sm" id="fswTestTapBtn">💕 試播：點擊摸頭互動</button>
                </div>
                <div class="fsw-btn-row">
                    <label class="fsw-switch-label"><input type="checkbox" id="fswTapToggle" ${state.cfg.tapInteract ? 'checked' : ''}><span>允許點擊立繪觸發互動反應</span></label>
                    <label class="fsw-switch-label"><input type="checkbox" id="fswHideMobileToggle" ${state.cfg.hideOnMobile ? 'checked' : ''}><span>手機窄螢幕自動隱藏</span></label>
                </div>
            </div>
        `;

        panel.querySelector('#fswTrigHappy').value = state.cfg.autoTriggers.happyOutfitId || '';
        panel.querySelector('#fswTrigAlert').value = state.cfg.autoTriggers.alertOutfitId || '';
        panel.querySelector('#fswTrigNight').value = state.cfg.autoTriggers.nightOutfitId || '';

        panel.querySelectorAll('[data-aura-pick]').forEach((b) => {
            b.addEventListener('click', () => { state.cfg.aura = b.dataset.auraPick; saveCfg(); renderStageAll(); renderModalPanel(); });
        });
        panel.querySelectorAll('[data-sticker-pick]').forEach((b) => {
            b.addEventListener('click', () => { state.cfg.sticker = b.dataset.stickerPick; saveCfg(); renderStageAll(); renderModalPanel(); });
        });
        panel.querySelectorAll('[data-test-scen]').forEach((b) => {
            b.addEventListener('click', () => triggerScenario(b.dataset.testScen));
        });
        panel.querySelector('#fswTestTapBtn').addEventListener('click', triggerTapReaction);
        panel.querySelector('#fswAutoTrigToggle').addEventListener('change', (e) => { state.cfg.autoTriggers.enabled = !!e.target.checked; saveCfg(); });
        panel.querySelector('#fswTrigHappy').addEventListener('change', (e) => { state.cfg.autoTriggers.happyOutfitId = e.target.value; saveCfg(); });
        panel.querySelector('#fswTrigAlert').addEventListener('change', (e) => { state.cfg.autoTriggers.alertOutfitId = e.target.value; saveCfg(); });
        panel.querySelector('#fswTrigNight').addEventListener('change', (e) => { state.cfg.autoTriggers.nightOutfitId = e.target.value; saveCfg(); });
        panel.querySelector('#fswExpandedMode').addEventListener('change', (e) => { state.cfg.expandedMode = e.target.value; saveCfg(); state.lastTransformKey = ''; });
        panel.querySelector('#fswTapToggle').addEventListener('change', (e) => { state.cfg.tapInteract = !!e.target.checked; saveCfg(); renderStageAll(); });
        panel.querySelector('#fswHideMobileToggle').addEventListener('change', (e) => { state.cfg.hideOnMobile = !!e.target.checked; saveCfg(); state.lastTransformKey = ''; });
    }

    function renderTabLive2D(panel) {
        const hasAdapter = !!state.customRenderers.live2d;
        panel.innerHTML = `
            <div class="fsw-card">
                <div class="fsw-section-title">
                    <span>🔮 路線 C：Live2D / Spine 2D 骨骼渲染插槽</span>
                    <span class="fsw-badge" style="background:${hasAdapter ? '#10b981' : '#64748b'};">${hasAdapter ? '已掛載外掛' : '待擴充預留'}</span>
                </div>
                <p class="fsw-hint" style="margin:0 0 10px;">
                    本衣櫃外掛已在底層預留標準渲染器介面 <code>window.FlowSystemWardrobe.registerRenderer('live2d', adapter)</code>。
                    未來若你取得或委外製作完成芙莉蓮的 Live2D (<code>.moc3</code>) 或 Spine (<code>.skel</code>) 模型檔，
                    只需掛載對應 WebGL 轉接外掛，即可直接沿用現有的便利貼定位、光環特效、頭側貼紙、情境觸發與 Google Drive 雲端同步，完全不需要重寫衣櫃介面。
                </p>
                <div class="fsw-hint">
                    目前建議先使用 <strong>「🎬 動態套裝 (路線 A)」</strong> 立即體驗半身／全身動態與自由換裝。
                </div>
            </div>
        `;
    }

    function openModal() {
        ensureModalDOM();
        state.dom.modal.classList.add('is-open');
        state.activeTab = state.cfg.mode === 'live2d' ? 'live2d' : 'video';
        renderModalPanel();
        renderStageAll();
    }

    function closeModal() {
        if (state.dom.modal) state.dom.modal.classList.remove('is-open');
        state.dom.previewCanvas = null;
    }

    // ==================== 注入快捷列按鈕 ====================
    function injectEdgeDockWardrobeButton() {
        const grid = document.querySelector('#edgeDockPanel .edge-dock-btn-grid');
        if (!grid || document.getElementById('edgeDockWardrobeBtn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'edgeDockWardrobeBtn';
        btn.className = 'edge-dock-btn';
        btn.title = '開啟立繪專屬衣櫃（動態套裝）';
        btn.innerHTML = '<i class="fa-solid fa-shirt"></i> 立繪衣櫃';
        btn.addEventListener('click', () => {
            if (typeof window.closeEdgeDockPanel === 'function') window.closeEdgeDockPanel();
            openModal();
        });
        const themeBtn = grid.querySelector('[onclick*="openThemeModal"]');
        if (themeBtn) themeBtn.insertAdjacentElement('afterend', btn);
        else grid.appendChild(btn);
    }

    // ==================== 初始化與公開 API ====================
    async function init() {
        try { await openDB(); } catch (e) { console.warn('[Wardrobe] IDB init:', e); }
        evaluateAutoTriggersOnBoot();
        injectEdgeDockWardrobeButton();
        // 若 avatar-live.js 晚一點注入 #edgeDockStandeeBtn，補觀察一次
        setTimeout(injectEdgeDockWardrobeButton, 600);
        await renderStageAll();

        window.FlowSystemWardrobe = {
            version: '2.8.0',
            toggleHideAll: toggleHideAllStandees,
            openModal,
            closeModal,
            setMode: (mode) => {
                if (['video', 'live2d'].includes(mode)) {
                    state.cfg.mode = mode;
                    saveCfg();
                    renderStageAll();
                }
            },
            switchOutfit: (outfitId) => {
                if (state.cfg.outfits.some((o) => o.id === outfitId)) {
                    state.cfg.mode = 'video';
                    state.cfg.activeOutfitId = outfitId;
                    saveCfg();
                    renderStageAll();
                }
            },
            setAura: (auraId) => { state.cfg.aura = auraId; saveCfg(); renderStageAll(); },
            setSticker: (stickerId) => { state.cfg.sticker = stickerId; saveCfg(); renderStageAll(); },
            triggerScenario,
            triggerTapReaction,
            exportWardrobeSyncBundle,
            importWardrobeSyncBundle,
            registerRenderer: (type, adapter) => {
                state.customRenderers[type] = adapter;
                if (state.cfg.mode === type) renderStageAll();
            }
        };
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        setTimeout(init, 140);
    }
})();