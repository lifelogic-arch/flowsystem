/* ============================================================================
   FlowSystem 3D Pop-Out Animated Avatar Plugin (avatar-live.js v2.5)
   Clean 2-column profile split + Enlarged Pastel Medallion + 3D Pop-Out GIF
   With 4-corner BFS flood-fill white-background removal for animated GIFs
   ============================================================================ */
(function () {
    'use strict';

    const CFG_KEY = 'flowsystem_avatar_popout_cfg_v2';
    const IDB_NAME = 'FlowSystemAvatarLiveDB';
    const IDB_STORE = 'media_slots';
    const SLOT_KEY = 'main_avatar';
    const MAX_FILE_BYTES = 15 * 1024 * 1024;
    const WARN_FILE_BYTES = 6 * 1024 * 1024;

    const BACKDROP_PRESETS = [
        {
            key: 'warm_apricot',
            label: '柔霧暖杏',
            dot: '#f0d5c4',
            css: 'radial-gradient(circle at 32% 28%, #fff4ec 0%, #f4dfd2 68%, #e8cbb9 100%)'
        },
        {
            key: 'misty_blush',
            label: '柔霧櫻粉',
            dot: '#f1cfd6',
            css: 'radial-gradient(circle at 32% 28%, #fff3f5 0%, #f5dce0 68%, #e9c2ca 100%)'
        },
        {
            key: 'misty_sage',
            label: '晨霧鼠尾草',
            dot: '#cde0d4',
            css: 'radial-gradient(circle at 32% 28%, #f2f7f4 0%, #dbe8e0 68%, #c3d8cb 100%)'
        },
        {
            key: 'misty_blue',
            label: '柔霧晴藍',
            dot: '#cbdced',
            css: 'radial-gradient(circle at 32% 28%, #f1f6fc 0%, #d8e5f3 68%, #c0d4ea 100%)'
        },
        {
            key: 'warm_champagne',
            label: '暖沙香檳',
            dot: '#e6d7b9',
            css: 'radial-gradient(circle at 32% 28%, #fbf6ea 0%, #eee2c9 68%, #dfd0b0 100%)'
        }
    ];

    const DEFAULT_CFG = {
        popoutEnabled: true,
        showMedallion: true,
        bottomFade: true,
        autoRemoveWhite: true,
        whiteThreshold: 234, // 200..252 (higher = stricter white removal)
        backdropKey: 'warm_apricot',
        avatarSize: 110, // desktop px (84..128)
        scale: 1.18,     // 0.85..2.40
        offsetX: 0,      // -40..40 px
        offsetY: -8      // -70..30 px (negative = pop higher out of top rim)
    };

    const state = {
        cfg: loadCfg(),
        media: null, // { dataUrl, mime, name, size }
        decodedFrames: null, // [{ canvas, delayMs }] when GIF white-keyed via ImageDecoder
        decodedKey: '',
        frameIdx: 0,
        animTimer: null,
        videoEl: null,
        videoWorkCanvas: null,
        videoRafId: null,
        lastVideoDrawTs: 0,
        dom: {
            mainCanvas: null,
            previewCanvas: null,
            modal: null
        }
    };

    function loadCfg() {
        try {
            const raw = localStorage.getItem(CFG_KEY);
            return raw ? { ...DEFAULT_CFG, ...JSON.parse(raw) } : { ...DEFAULT_CFG };
        } catch (e) {
            return { ...DEFAULT_CFG };
        }
    }

    function saveCfg() {
        try {
            localStorage.setItem(CFG_KEY, JSON.stringify(state.cfg));
        } catch (e) {}
    }

    function getBackdropCss(key) {
        const found = BACKDROP_PRESETS.find((b) => b.key === key) || BACKDROP_PRESETS[0];
        return found.css;
    }

    // ------------------------------------------------------------------------
    // 1. IndexedDB Persistence (Never bloats localStorage)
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

    async function loadSavedMedia() {
        try {
            const db = await openMediaDB();
            return await new Promise((resolve) => {
                const tx = db.transaction(IDB_STORE, 'readonly');
                const store = tx.objectStore(IDB_STORE);
                const req = store.get(SLOT_KEY);
                req.onsuccess = () => {
                    if (req.result && req.result.dataUrl) {
                        state.media = req.result;
                        return resolve();
                    }
                    // Migrate from v1 'normal' slot if user already uploaded one
                    const legacyReq = store.get('normal');
                    legacyReq.onsuccess = () => {
                        if (legacyReq.result && legacyReq.result.dataUrl) {
                            state.media = legacyReq.result;
                        }
                        resolve();
                    };
                    legacyReq.onerror = () => resolve();
                };
                req.onerror = () => resolve();
            });
        } catch (e) {
            return;
        }
    }

    async function saveMedia(payload) {
        const db = await openMediaDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            const store = tx.objectStore(IDB_STORE);
            if (payload) {
                store.put({ slot: SLOT_KEY, ...payload });
            } else {
                store.delete(SLOT_KEY);
                store.delete('normal');
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    // ------------------------------------------------------------------------
    // 2. Inject Reusable SVG Pop-Out Arch ClipPath (Bottom Semicircle + Open Top)
    // ------------------------------------------------------------------------
    function ensureClipPathSvg() {
        if (document.getElementById('avlPopoutClipSvg')) return;
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('id', 'avlPopoutClipSvg');
        svg.setAttribute('width', '0');
        svg.setAttribute('height', '0');
        svg.setAttribute('aria-hidden', 'true');
        svg.style.position = 'absolute';
        svg.style.pointerEvents = 'none';

        const defs = document.createElementNS(svgNS, 'defs');
        const cp = document.createElementNS(svgNS, 'clipPath');
        cp.setAttribute('id', 'avlPopoutArchClip');
        cp.setAttribute('clipPathUnits', 'objectBoundingBox');

        // Matches .avl-popout-stage (132% width, 136% height, left -16%, bottom 0):
        // Top 0..0.63235 is 100% open; bottom 0.63235..1.0 clips precisely to inner medallion circle
        const path = document.createElementNS(svgNS, 'path');
        path.setAttribute('d', 'M 0,0 L 1,0 L 1,0.772727 L 0.727273,0.772727 A 0.227273,0.227273 0 0,1 0.272727,0.772727 L 0,0.772727 Z');

        cp.appendChild(path);
        defs.appendChild(cp);
        svg.appendChild(defs);
        document.body.appendChild(svg);
    }

    // ------------------------------------------------------------------------
    // 3. Smart 4-Corner BFS Flood-Fill White Background Remover
    //    Removes ONLY connected outer white pixels -> preserves white shirts/eyes!
    // ------------------------------------------------------------------------
    function removeOuterWhitePixels(imageData, threshold) {
        const w = imageData.width;
        const h = imageData.height;
        const d = imageData.data;

        // 1. Auto-detect Chroma-Key Green background from corners (removes 100% of hair-strand gaps!)
        const corners = [0, (w - 1) * 4, ((h - 1) * w) * 4, (h * w - 1) * 4];
        let greenHits = 0;
        for (let i = 0; i < corners.length; i++) {
            const o = corners[i];
            if (d[o + 3] > 20 && d[o + 1] >= 150 && d[o + 1] - Math.max(d[o], d[o + 2]) >= 45) {
                greenHits++;
            }
        }

        if (greenHits >= 2) {
            // Smoothstep anti-aliased chroma-key green removal + spill suppression
            const highCut = Math.max(24, Math.round((255 - threshold) * 1.7));
            const lowCut = Math.max(8, Math.round(highCut * 0.36));
            const span = Math.max(1, highCut - lowCut);
            for (let idx = 0; idx < w * h; idx++) {
                const o = idx * 4;
                if (d[o + 3] < 10) continue;
                const r = d[o], g = d[o + 1], b = d[o + 2];
                const rbMax = r > b ? r : b;
                const gDom = g - rbMax;
                if (g >= 92 && gDom >= highCut) {
                    d[o + 3] = 0;
                } else if (g >= 76 && gDom > lowCut) {
                    const t = Math.max(0, Math.min(1, (highCut - gDom) / span));
                    const smooth = t * t * (3 - 2 * t);
                    d[o + 3] = Math.round(d[o + 3] * smooth);
                    // Suppress green reflection spill along delicate anime hair edges
                    const neutralG = Math.round((r + b) * 0.52 + 6);
                    d[o + 1] = Math.min(g, Math.max(rbMax, neutralG));
                }
            }
            // Fast 1px edge alpha smoothing to eliminate stair-stepping on scaled GIFs/MP4s
            const alphaCopy = new Uint8Array(w * h);
            for (let i = 0; i < w * h; i++) alphaCopy[i] = d[i * 4 + 3];
            for (let y = 1; y < h - 1; y++) {
                const row = y * w;
                for (let x = 1; x < w - 1; x++) {
                    const idx = row + x;
                    const a = alphaCopy[idx];
                    if (a > 0 && a < 250) {
                        const avg = (
                            alphaCopy[idx - 1] + alphaCopy[idx + 1] +
                            alphaCopy[idx - w] + alphaCopy[idx + w] + a * 2
                        ) / 6;
                        d[idx * 4 + 3] = Math.round(avg);
                    }
                }
            }
            return;
        }

        // 2. White-background mode: 4-corner BFS flood-fill + enclosed hair-gap pure-white cleanup
        const visited = new Uint8Array(w * h);
        const queue = new Int32Array(w * h);
        let qHead = 0, qTail = 0;

        const isBgWhite = (idx) => {
            const o = idx * 4;
            if (d[o + 3] < 20) return true;
            const r = d[o], g = d[o + 1], b = d[o + 2];
            const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
            const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
            return minC >= threshold && (maxC - minC) <= 24;
        };

        const enqueueIfWhite = (x, y) => {
            const idx = y * w + x;
            if (visited[idx]) return;
            if (isBgWhite(idx)) {
                visited[idx] = 1;
                queue[qTail++] = idx;
            }
        };

        for (let x = 0; x < w; x++) {
            enqueueIfWhite(x, 0);
            enqueueIfWhite(x, h - 1);
        }
        for (let y = 1; y < h - 1; y++) {
            enqueueIfWhite(0, y);
            enqueueIfWhite(w - 1, y);
        }

        while (qHead < qTail) {
            const idx = queue[qHead++];
            d[idx * 4 + 3] = 0;
            const x = idx % w;
            const y = (idx - x) / w;
            if (x > 0) enqueueIfWhite(x - 1, y);
            if (x < w - 1) enqueueIfWhite(x + 1, y);
            if (y > 0) enqueueIfWhite(x, y - 1);
            if (y < h - 1) enqueueIfWhite(x, y + 1);
        }

        // Secondary pass: clear enclosed pure-white hair gaps outside central face/chest core
        const pureWhiteMin = Math.min(252, threshold + 8);
        for (let y = 2; y < h - 2; y++) {
            const ry = y / h;
            for (let x = 2; x < w - 2; x++) {
                const idx = y * w + x;
                if (visited[idx]) continue;
                const rx = x / w;
                // Protect central eyes/face & center shirt area
                const inFaceProtect = rx > 0.36 && rx < 0.64 && ry > 0.22 && ry < 0.54;
                if (inFaceProtect) continue;
                const o = idx * 4;
                const r = d[o], g = d[o + 1], b = d[o + 2];
                const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
                const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
                if (minC >= pureWhiteMin && (maxC - minC) <= 10) {
                    visited[idx] = 1;
                    d[o + 3] = 0;
                }
            }
        }

        // Soft 1px edge anti-aliasing feather against remaining near-white fringe
        const featherMin = Math.max(185, threshold - 26);
        for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
                const idx = y * w + x;
                if (visited[idx]) continue;
                if (visited[idx - 1] || visited[idx + 1] || visited[idx - w] || visited[idx + w]) {
                    const o = idx * 4;
                    const r = d[o], g = d[o + 1], b = d[o + 2];
                    const lum = (r + g + b) / 3;
                    if (lum >= featherMin) {
                        const alphaRatio = Math.max(0, Math.min(1, (255 - lum) / Math.max(1, 255 - featherMin)));
                        d[o + 3] = Math.round(d[o + 3] * alphaRatio);
                    }
                }
            }
        }
    }

    async function dataUrlToArrayBuffer(dataUrl) {
        const res = await fetch(dataUrl);
        return await res.arrayBuffer();
    }

    async function decodeAnimatedFramesIfNeeded(media, threshold) {
        if (!media || !media.dataUrl || !state.cfg.autoRemoveWhite) {
            state.decodedFrames = null;
            state.decodedKey = '';
            return null;
        }
        const mime = (media.mime || '').toLowerCase();
        const key = `${media.size || media.dataUrl.length}_${threshold}_${mime}`;
        if (state.decodedKey === key && state.decodedFrames) {
            return state.decodedFrames;
        }

        // Path A: Native ImageDecoder for animated GIF / WebP
        if (typeof window.ImageDecoder === 'function' && (mime.includes('gif') || mime.includes('webp') || media.dataUrl.startsWith('data:image/gif'))) {
            try {
                const type = mime.includes('webp') ? 'image/webp' : 'image/gif';
                const supported = await window.ImageDecoder.isTypeSupported(type);
                if (supported) {
                    const buf = await dataUrlToArrayBuffer(media.dataUrl);
                    const decoder = new window.ImageDecoder({ data: buf, type });
                    await decoder.tracks.ready;
                    const track = decoder.tracks.selectedTrack;
                    const frameCount = Math.min(track ? track.frameCount : 1, 90);
                    const frames = [];

                    for (let i = 0; i < frameCount; i++) {
                        const { image } = await decoder.decode({ frameIndex: i });
                        const maxDim = 640;
                        const scale = Math.min(1, maxDim / Math.max(image.displayWidth, image.displayHeight));
                        const cw = Math.max(1, Math.round(image.displayWidth * scale));
                        const ch = Math.max(1, Math.round(image.displayHeight * scale));
                        const c = document.createElement('canvas');
                        c.width = cw;
                        c.height = ch;
                        const ctx = c.getContext('2d', { willReadFrequently: true });
                        ctx.drawImage(image, 0, 0, cw, ch);
                        const imgData = ctx.getImageData(0, 0, cw, ch);
                        removeOuterWhitePixels(imgData, threshold);
                        ctx.putImageData(imgData, 0, 0);
                        const delayMs = Math.max(35, Math.min(400, Math.round((image.duration || 80000) / 1000)));
                        image.close();
                        frames.push({ canvas: c, delayMs });
                    }
                    decoder.close();
                    if (frames.length > 0) {
                        state.decodedFrames = frames;
                        state.decodedKey = key;
                        return frames;
                    }
                }
            } catch (err) {
                console.warn('[avatar-live] ImageDecoder fallback:', err);
            }
        }

        // Path B: Static image (PNG / JPEG) single-frame flood-fill
        if (!mime.includes('gif') && !mime.includes('video')) {
            try {
                const img = await new Promise((resolve, reject) => {
                    const el = new Image();
                    el.onload = () => resolve(el);
                    el.onerror = reject;
                    el.src = media.dataUrl;
                });
                const maxDim = 640;
                const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
                const cw = Math.max(1, Math.round((img.naturalWidth || 200) * scale));
                const ch = Math.max(1, Math.round((img.naturalHeight || 200) * scale));
                const c = document.createElement('canvas');
                c.width = cw;
                c.height = ch;
                const ctx = c.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(img, 0, 0, cw, ch);
                const imgData = ctx.getImageData(0, 0, cw, ch);
                removeOuterWhitePixels(imgData, threshold);
                ctx.putImageData(imgData, 0, 0);
                state.decodedFrames = [{ canvas: c, delayMs: 1000 }];
                state.decodedKey = key;
                return state.decodedFrames;
            } catch (err) {}
        }

        state.decodedFrames = null;
        state.decodedKey = '';
        return null;
    }

    function isVideoMedia(media) {
        return !!(media && media.dataUrl && ((media.mime || '').startsWith('video/') || media.dataUrl.startsWith('data:video/')));
    }

    function stopCanvasPlayback() {
        if (state.animTimer) {
            clearTimeout(state.animTimer);
            state.animTimer = null;
        }
        if (state.videoRafId) {
            cancelAnimationFrame(state.videoRafId);
            state.videoRafId = null;
        }
        if (state.videoEl) {
            try { state.videoEl.pause(); } catch (e) {}
            state.videoEl.src = '';
            state.videoEl = null;
        }
    }

    function startVideoChromaLoop(media) {
        stopCanvasPlayback();
        if (!isVideoMedia(media)) return;

        const vid = document.createElement('video');
        vid.src = media.dataUrl;
        vid.autoplay = true;
        vid.loop = true;
        vid.muted = true;
        vid.playsInline = true;
        vid.setAttribute('playsinline', '');
        vid.setAttribute('muted', '');
        state.videoEl = vid;

        const work = document.createElement('canvas');
        state.videoWorkCanvas = work;
        const workCtx = work.getContext('2d', { willReadFrequently: true });

        const tick = (ts) => {
            if (state.videoEl !== vid) return;
            state.videoRafId = requestAnimationFrame(tick);
            if (document.hidden || vid.readyState < 2 || !vid.videoWidth) return;
            if (ts - state.lastVideoDrawTs < 32) return; // Smooth ~30fps cap
            state.lastVideoDrawTs = ts;

            const maxDim = 560;
            const scale = Math.min(1, maxDim / Math.max(vid.videoWidth, vid.videoHeight));
            const cw = Math.max(1, Math.round(vid.videoWidth * scale));
            const ch = Math.max(1, Math.round(vid.videoHeight * scale));
            if (work.width !== cw || work.height !== ch) {
                work.width = cw;
                work.height = ch;
            }
            workCtx.imageSmoothingEnabled = true;
            workCtx.imageSmoothingQuality = 'high';
            workCtx.drawImage(vid, 0, 0, cw, ch);
            const imgData = workCtx.getImageData(0, 0, cw, ch);
            removeOuterWhitePixels(imgData, state.cfg.whiteThreshold);
            workCtx.putImageData(imgData, 0, 0);

            [state.dom.mainCanvas, state.dom.previewCanvas].forEach((target) => {
                if (!target || !target.isConnected) return;
                if (target.width !== cw || target.height !== ch) {
                    target.width = cw;
                    target.height = ch;
                }
                const ctx = target.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.clearRect(0, 0, cw, ch);
                ctx.drawImage(work, 0, 0);
            });
        };

        vid.play().catch(() => {});
        state.videoRafId = requestAnimationFrame(tick);
    }

    function startCanvasPlayback() {
        stopCanvasPlayback();
        const frames = state.decodedFrames;
        if (!frames || frames.length === 0) return;

        const drawFrame = () => {
            if (document.hidden) {
                state.animTimer = setTimeout(drawFrame, 300);
                return;
            }
            const f = frames[state.frameIdx % frames.length];
            [state.dom.mainCanvas, state.dom.previewCanvas].forEach((target) => {
                if (!target || !target.isConnected) return;
                if (target.width !== f.canvas.width || target.height !== f.canvas.height) {
                    target.width = f.canvas.width;
                    target.height = f.canvas.height;
                }
                const ctx = target.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.clearRect(0, 0, target.width, target.height);
                ctx.drawImage(f.canvas, 0, 0);
            });

            if (frames.length > 1) {
                state.frameIdx = (state.frameIdx + 1) % frames.length;
                state.animTimer = setTimeout(drawFrame, f.delayMs || 80);
            }
        };
        drawFrame();
    }

    // ------------------------------------------------------------------------
    // 4. Clean 2-Column Split Layout for .profile-bar
    // ------------------------------------------------------------------------
    function applyProfileSplitLayout() {
        const bar = document.querySelector('.profile-bar');
        const avatarCircle = document.getElementById('profileAvatarCircle');
        const barMain = bar ? bar.querySelector('.profile-bar-main') : null;
        const mottoBar = document.getElementById('profileMottoBar');
        const bioDrawer = document.getElementById('profileBioDrawer');
        if (!bar || !avatarCircle || !barMain) return;

        if (!bar.classList.contains('avl-split-layout')) {
            const leftCol = document.createElement('div');
            leftCol.className = 'avl-avatar-col';
            leftCol.appendChild(avatarCircle);

            const rightCol = document.createElement('div');
            rightCol.className = 'avl-right-col';
            rightCol.appendChild(barMain);
            if (mottoBar) rightCol.appendChild(mottoBar);
            if (bioDrawer) rightCol.appendChild(bioDrawer);

            bar.innerHTML = '';
            bar.appendChild(leftCol);
            bar.appendChild(rightCol);
            bar.classList.add('avl-split-layout');
        }

        // Inject one tidy button inside .profile-btn-group
        const btnGroup = bar.querySelector('.profile-btn-group');
        if (btnGroup && !document.getElementById('btnAvatarLiveStudio')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'btnAvatarLiveStudio';
            btn.className = 'btn-profile-action btn-avl-studio';
            btn.title = '設定動態 GIF 與立體破框頭像';
            btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> 動態頭像';
            btn.addEventListener('click', openStudioModal);
            const secBtn = document.getElementById('btnSecurityProfile');
            if (secBtn && secBtn.parentNode === btnGroup) {
                secBtn.insertAdjacentElement('afterend', btn);
            } else {
                btnGroup.appendChild(btn);
            }
        }
    }

    // ------------------------------------------------------------------------
    // 5. Render Enlarged Pastel Medallion + 3D Pop-Out Media
    // ------------------------------------------------------------------------
    function applyCssVars(el) {
        if (!el) return;
        const sz = Math.max(82, Math.min(136, parseInt(state.cfg.avatarSize, 10) || 110));
        const mobileSz = Math.round(sz * 0.78);
        el.style.setProperty('--avl-avatar-size', `${sz}px`);
        el.style.setProperty('--avl-avatar-size-mobile', `${mobileSz}px`);
        el.style.setProperty('--avl-backdrop', getBackdropCss(state.cfg.backdropKey));
        el.style.setProperty('--avl-scale', String(state.cfg.scale || 1.08));
        el.style.setProperty('--avl-ox', `${state.cfg.offsetX || 0}px`);
        el.style.setProperty('--avl-oy', `${state.cfg.offsetY || -4}px`);
    }

    function getFallbackProfileImgSrc() {
        const img = document.querySelector('#profileAvatarCircle .avatar-inner-clip img');
        return img && img.src ? img.src : null;
    }

    function mountPopoutStage(containerEl, isPreview = false) {
        const oldStage = containerEl.querySelector('.avl-popout-stage');
        if (oldStage) oldStage.remove();

        const media = state.media;
        const fallbackSrc = !media ? getFallbackProfileImgSrc() : null;
        const hasAnyMedia = !!(media && media.dataUrl) || !!fallbackSrc;

        if (!isPreview) {
            containerEl.classList.add('avl-enlarged');
            containerEl.classList.toggle('avl-popout-on', !!(state.cfg.popoutEnabled && hasAnyMedia));
        }
        containerEl.classList.toggle('avl-no-medallion', !!(state.cfg.popoutEnabled && hasAnyMedia && state.cfg.showMedallion === false));
        applyCssVars(containerEl);

        if (!hasAnyMedia) {
            if (isPreview) state.dom.previewCanvas = null;
            else state.dom.mainCanvas = null;
            return;
        }

        // If Pop-Out is OFF, still show uploaded GIF inside the circle cleanly
        if (!state.cfg.popoutEnabled && !isPreview) {
            const clip = containerEl.querySelector('.avatar-inner-clip');
            if (clip && media && media.dataUrl) {
                const overlay = clip.querySelector('.avatar-hover-overlay');
                const old = clip.querySelector('img, video');
                if (!old || old.src !== media.dataUrl) {
                    if (old) old.remove();
                    const span = clip.querySelector('span');
                    if (span) span.remove();
                    const img = document.createElement('img');
                    img.src = media.dataUrl;
                    img.alt = '動態頭像';
                    clip.insertBefore(img, overlay || null);
                }
            }
            state.dom.mainCanvas = null;
            return;
        }

        const stage = document.createElement('div');
        stage.className = 'avl-popout-stage';

        if ((media && state.decodedFrames && state.decodedFrames.length > 0) || (isVideoMedia(media) && state.cfg.autoRemoveWhite)) {
            const canvas = document.createElement('canvas');
            canvas.className = 'avl-popout-media' + (state.cfg.bottomFade !== false ? ' avl-bottom-fade' : '');
            stage.appendChild(canvas);
            if (isPreview) state.dom.previewCanvas = canvas;
            else state.dom.mainCanvas = canvas;
        } else if (isVideoMedia(media)) {
            const vid = document.createElement('video');
            vid.className = 'avl-popout-media' + (state.cfg.bottomFade !== false ? ' avl-bottom-fade' : '');
            vid.src = media.dataUrl;
            vid.autoplay = true;
            vid.loop = true;
            vid.muted = true;
            vid.playsInline = true;
            stage.appendChild(vid);
            if (isPreview) state.dom.previewCanvas = null;
            else state.dom.mainCanvas = null;
        } else {
            const img = document.createElement('img');
            img.className = 'avl-popout-media' + (state.cfg.bottomFade !== false ? ' avl-bottom-fade' : '') + (media && state.cfg.autoRemoveWhite ? ' avl-blend-multiply' : '');
            img.src = media ? media.dataUrl : fallbackSrc;
            img.alt = '立體動態頭像';
            stage.appendChild(img);
            if (isPreview) state.dom.previewCanvas = null;
            else state.dom.mainCanvas = null;
        }

        containerEl.appendChild(stage);
    }

    function syncMiniNavbarAvatar() {
        const mini = document.getElementById('gmbAvatarCircle');
        if (!mini || !state.media || !state.media.dataUrl) return;
        mini.classList.add('avl-live-mini');
        const clip = mini.querySelector('.avatar-inner-clip');
        if (!clip) return;
        const existing = clip.querySelector('img');
        if (!existing || existing.src !== state.media.dataUrl) {
            clip.innerHTML = '';
            const img = document.createElement('img');
            img.src = state.media.dataUrl;
            img.alt = '動態頭像';
            clip.appendChild(img);
        }
    }

    async function renderAll() {
        ensureClipPathSvg();
        applyProfileSplitLayout();
        await decodeAnimatedFramesIfNeeded(state.media, state.cfg.whiteThreshold);

        const mainCircle = document.getElementById('profileAvatarCircle');
        if (mainCircle) mountPopoutStage(mainCircle, false);

        if (state.dom.modal && state.dom.modal.classList.contains('is-open')) {
            const prevMed = state.dom.modal.querySelector('#avlPreviewMedallion');
            if (prevMed) mountPopoutStage(prevMed, true);
        }

        syncMiniNavbarAvatar();
        if (isVideoMedia(state.media) && state.cfg.autoRemoveWhite && state.cfg.popoutEnabled) {
            startVideoChromaLoop(state.media);
        } else if (state.decodedFrames && state.decodedFrames.length > 0) {
            startCanvasPlayback();
        } else {
            stopCanvasPlayback();
        }
    }

    // ------------------------------------------------------------------------
    // 6. Clean Settings Modal (Upload GIF + Backdrop + Pop-Out Sliders)
    // ------------------------------------------------------------------------
    function ensureModalDOM() {
        if (state.dom.modal) return;
        const backdrop = document.createElement('div');
        backdrop.className = 'avl-modal-backdrop';
        backdrop.id = 'avlStudioBackdrop';

        const swatchHtml = BACKDROP_PRESETS.map((p) => `
            <button type="button" class="avl-swatch-btn" data-backdrop="${p.key}">
                <span class="avl-swatch-dot" style="background:${p.dot};"></span>${p.label}
            </button>
        `).join('');

        backdrop.innerHTML = `
            <div class="avl-modal-card" role="dialog" aria-label="立體動態頭像設定">
                <div class="avl-modal-head">
                    <div class="avl-modal-title">✨ 立體破框動態頭像設定</div>
                    <button type="button" class="avl-modal-close" id="avlCloseBtn" aria-label="關閉">&times;</button>
                </div>

                <div class="avl-preview-stage">
                    <div class="avl-preview-medallion" id="avlPreviewMedallion"></div>
                    <div class="avl-preview-actions">
                        <label class="avl-btn is-primary">
                            <i class="fa-solid fa-upload"></i> 上傳高清 MP4 / GIF / 圖片
                            <input type="file" id="avlFileInput" accept="image/gif,image/webp,image/png,image/jpeg,video/mp4,video/webm" style="display:none;">
                        </label>
                        <button type="button" class="avl-btn is-danger" id="avlClearBtn">恢復原頭像</button>
                    </div>
                </div>

                <div class="avl-section-label">🎨 圓框柔霧底色（避免純白突兀）</div>
                <div class="avl-swatch-row" id="avlSwatchRow">${swatchHtml}</div>

                <div class="avl-toggle-list">
                    <label class="avl-toggle-row">
                        <span>啟用自由立繪模式（不裁切人物輪廓、零切線）</span>
                        <input type="checkbox" id="avlPopoutChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>顯示背後柔霧圓盤與外框（關閉即為純立繪無框懸浮）</span>
                        <input type="checkbox" id="avlMedallionChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>底部腰線柔和羽化淡出（自然融入卡片）</span>
                        <input type="checkbox" id="avlBottomFadeChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>自動去背（支援綠幕零白洞＋純白底去髮絲縫隙）</span>
                        <input type="checkbox" id="avlRemoveWhiteChk">
                    </label>
                </div>

                <div class="avl-sliders-box">
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>圓框尺寸</span><span id="avlValSize">110px</span></span>
                        <input type="range" id="avlRangeSize" min="84" max="136" step="2">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>角色縮放（超大破框）</span><span id="avlValScale">118%</span></span>
                        <input type="range" id="avlRangeScale" min="0.85" max="2.40" step="0.02">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>上下破框位移</span><span id="avlValY">-8px</span></span>
                        <input type="range" id="avlRangeY" min="-70" max="30" step="1">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>左右重心微調</span><span id="avlValX">0px</span></span>
                        <input type="range" id="avlRangeX" min="-40" max="40" step="1">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>去白靈敏度</span><span id="avlValThresh">234</span></span>
                        <input type="range" id="avlRangeThresh" min="200" max="250" step="2">
                    </label>
                    <div class="avl-slider-item" style="justify-content:flex-end;">
                        <button type="button" class="avl-btn" id="avlResetPosBtn" style="justify-content:center;">↺ 重設縮放與位移</button>
                    </div>
                </div>

                <div class="avl-hint">
                    提示：動態頭像儲存在瀏覽器獨立 IndexedDB，不佔 localStorage 配額。上傳純白底動漫 GIF 時開啟「自動去除純白背景」，再微調「角色縮放」與「上下破框位移」，就能讓手勢與頭頂自然伸出圓框！
                </div>
            </div>
        `;

        document.body.appendChild(backdrop);
        state.dom.modal = backdrop;

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) closeStudioModal();
        });
        backdrop.querySelector('#avlCloseBtn').addEventListener('click', closeStudioModal);

        backdrop.querySelector('#avlFileInput').addEventListener('change', (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            if (file.size > MAX_FILE_BYTES) {
                alert('檔案超過 15MB 上限，請壓縮後再上傳以維持最佳流暢度。');
                return;
            }
            if (file.size > WARN_FILE_BYTES) {
                alert('提醒：此檔案超過 6MB，建議控制在 5MB 內在手機與平板上最流暢。');
            }
            const reader = new FileReader();
            reader.onload = async () => {
                state.media = {
                    dataUrl: reader.result,
                    mime: file.type || 'image/gif',
                    name: file.name || 'avatar.gif',
                    size: file.size || 0
                };
                state.decodedKey = '';
                await saveMedia(state.media);
                await renderAll();
            };
            reader.readAsDataURL(file);
            e.target.value = '';
        });

        backdrop.querySelector('#avlClearBtn').addEventListener('click', async () => {
            state.media = null;
            state.decodedFrames = null;
            state.decodedKey = '';
            await saveMedia(null);
            await renderAll();
        });

        backdrop.querySelector('#avlSwatchRow').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-backdrop]');
            if (!btn) return;
            state.cfg.backdropKey = btn.getAttribute('data-backdrop');
            saveCfg();
            syncModalControls();
            renderAll();
        });

        backdrop.querySelector('#avlPopoutChk').addEventListener('change', (e) => {
            state.cfg.popoutEnabled = e.target.checked;
            saveCfg();
            renderAll();
        });
        backdrop.querySelector('#avlMedallionChk').addEventListener('change', (e) => {
            state.cfg.showMedallion = e.target.checked;
            saveCfg();
            renderAll();
        });
        backdrop.querySelector('#avlBottomFadeChk').addEventListener('change', (e) => {
            state.cfg.bottomFade = e.target.checked;
            saveCfg();
            renderAll();
        });

        backdrop.querySelector('#avlRemoveWhiteChk').addEventListener('change', (e) => {
            state.cfg.autoRemoveWhite = e.target.checked;
            state.decodedKey = '';
            saveCfg();
            renderAll();
        });

        const bindSlider = (id, key, labelId, fmt, needsRedecode = false) => {
            const el = backdrop.querySelector(id);
            let t = null;
            el.addEventListener('input', (e) => {
                const v = key === 'scale' ? parseFloat(e.target.value) : parseInt(e.target.value, 10);
                state.cfg[key] = v;
                backdrop.querySelector(labelId).textContent = fmt(v);
                saveCfg();
                if (needsRedecode) {
                    clearTimeout(t);
                    t = setTimeout(() => {
                        state.decodedKey = '';
                        renderAll();
                    }, 180);
                } else {
                    const mainC = document.getElementById('profileAvatarCircle');
                    const prevC = backdrop.querySelector('#avlPreviewMedallion');
                    applyCssVars(mainC);
                    applyCssVars(prevC);
                }
            });
        };

        bindSlider('#avlRangeSize', 'avatarSize', '#avlValSize', (v) => `${v}px`, false);
        bindSlider('#avlRangeScale', 'scale', '#avlValScale', (v) => `${Math.round(v * 100)}%`, false);
        bindSlider('#avlRangeY', 'offsetY', '#avlValY', (v) => `${v}px`, false);
        bindSlider('#avlRangeX', 'offsetX', '#avlValX', (v) => `${v}px`, false);
        bindSlider('#avlRangeThresh', 'whiteThreshold', '#avlValThresh', (v) => String(v), true);

        backdrop.querySelector('#avlResetPosBtn').addEventListener('click', () => {
            state.cfg.avatarSize = DEFAULT_CFG.avatarSize;
            state.cfg.scale = DEFAULT_CFG.scale;
            state.cfg.offsetX = DEFAULT_CFG.offsetX;
            state.cfg.offsetY = DEFAULT_CFG.offsetY;
            saveCfg();
            syncModalControls();
            const mainC = document.getElementById('profileAvatarCircle');
            const prevC = backdrop.querySelector('#avlPreviewMedallion');
            applyCssVars(mainC);
            applyCssVars(prevC);
        });
    }

    function syncModalControls() {
        const m = state.dom.modal;
        if (!m) return;
        m.querySelector('#avlPopoutChk').checked = !!state.cfg.popoutEnabled;
        m.querySelector('#avlMedallionChk').checked = state.cfg.showMedallion !== false;
        m.querySelector('#avlBottomFadeChk').checked = state.cfg.bottomFade !== false;
        m.querySelector('#avlRemoveWhiteChk').checked = !!state.cfg.autoRemoveWhite;
        m.querySelector('#avlRangeSize').value = String(state.cfg.avatarSize);
        m.querySelector('#avlValSize').textContent = `${state.cfg.avatarSize}px`;
        m.querySelector('#avlRangeScale').value = String(state.cfg.scale);
        m.querySelector('#avlValScale').textContent = `${Math.round(state.cfg.scale * 100)}%`;
        m.querySelector('#avlRangeY').value = String(state.cfg.offsetY);
        m.querySelector('#avlValY').textContent = `${state.cfg.offsetY}px`;
        m.querySelector('#avlRangeX').value = String(state.cfg.offsetX || 0);
        m.querySelector('#avlValX').textContent = `${state.cfg.offsetX || 0}px`;
        m.querySelector('#avlRangeThresh').value = String(state.cfg.whiteThreshold);
        m.querySelector('#avlValThresh').textContent = String(state.cfg.whiteThreshold);

        m.querySelectorAll('[data-backdrop]').forEach((btn) => {
            btn.classList.toggle('is-active', btn.getAttribute('data-backdrop') === state.cfg.backdropKey);
        });
    }

    function openStudioModal() {
        ensureModalDOM();
        syncModalControls();
        state.dom.modal.classList.add('is-open');
        renderAll();
    }

    function closeStudioModal() {
        if (state.dom.modal) state.dom.modal.classList.remove('is-open');
        state.dom.previewCanvas = null;
    }

    // ------------------------------------------------------------------------
    // 7. Bootstrap & Profile Re-render Observer
    // ------------------------------------------------------------------------
    function observeProfileAvatar() {
        const circle = document.getElementById('profileAvatarCircle');
        if (!circle || !window.MutationObserver) return;
        let t = null;
        const obs = new MutationObserver((muts) => {
            const touchedOurStage = muts.every((m) =>
                Array.from(m.addedNodes).every((n) => n.classList && n.classList.contains('avl-popout-stage')) &&
                Array.from(m.removedNodes).every((n) => n.classList && n.classList.contains('avl-popout-stage'))
            );
            if (touchedOurStage) return;
            clearTimeout(t);
            t = setTimeout(() => renderAll(), 100);
        });
        obs.observe(circle, { childList: true });
    }

    async function init() {
        await loadSavedMedia();
        await renderAll();
        observeProfileAvatar();
        window.FlowSystemAvatarLive = {
            openSettings: openStudioModal,
            refresh: renderAll
        };
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        setTimeout(init, 100);
    }
})();