/* FlowSystem Personal Google Drive E2EE Cloud Sync Module (v8.3)
 * 架構：Google Identity Services (GIS OAuth 2.0) + Drive REST API v3 (drive.file 最低權限)
 * 原則：每位使用者登入自己的 Google 帳號，AES-GCM-256 密文直接存入「使用者自己的 Google Drive」，
 *       開發者端零伺服器、零經手、完全看不到任何使用者的檔案或財務資料。
 */
(function () {
    'use strict';
    if (window.FlowGDriveSync) return;

    // ★ 若要讓全部使用者免填設定、直接一鍵登入，請將 Google Cloud Console 申請的 Web OAuth Client ID 貼在下方引號內：
    const DEFAULT_GOOGLE_CLIENT_ID = '753165014587-trr17arhphjcro10bu334i4h5i33s7ck.apps.googleusercontent.com';

    const CLIENT_ID_KEY = 'FLOWSYSTEM_GDRIVE_CLIENT_ID_V1';
    const LAST_SYNC_KEY = 'FLOWSYSTEM_GDRIVE_LAST_SYNC_V1';
    const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
    const BACKUP_FOLDER_NAME = 'FlowSystem_Backup';
    const MEDIA_CFG_FILE = 'FlowSystem_MediaConfig.json';
    const MEDIA_AVATAR_FILE = 'FlowSystem_Avatar.bin';
    const MEDIA_STANDEE_FILE = 'FlowSystem_Standee.bin';
    const MEDIA_WARDROBE_MANIFEST = 'FlowSystem_WardrobeManifest.json';
    const MEDIA_WARDROBE_PREFIX = 'FlowSystem_WardrobeAsset_';
    const AUTO_MEDIA_KEY = 'flowsystem_gdrive_auto_media_v1';
    const AUTO_PULL_LOGIN_KEY = 'flowsystem_gdrive_auto_pull_login_v1';
    const LAST_MEDIA_SYNC_KEY = 'flowsystem_gdrive_last_media_sync_v1';
    const SESSION_TOKEN_KEY = 'FLOWSYSTEM_GDRIVE_SESSION_TOKEN_V1';
    const HINT_EMAIL_KEY = 'FLOWSYSTEM_GDRIVE_HINT_EMAIL_V1';
    let cachedMediaFiles = {}; // { cfgFile, avatarFile, standeeFile, wardrobeManifest, wardrobeAssets, wardrobeAssetList }
    let _bootSyncTriggered = false;
    let tokenRequestInFlight = null;

    function isAutoMediaEnabled() {
        try { return localStorage.getItem(AUTO_MEDIA_KEY) !== '0'; } catch (e) { return true; }
    }
    function setAutoMediaEnabled(val) {
        try { localStorage.setItem(AUTO_MEDIA_KEY, val ? '1' : '0'); } catch (e) {}
    }
    function isAutoPullOnLoginEnabled() {
        try { return localStorage.getItem(AUTO_PULL_LOGIN_KEY) === '1'; } catch (e) { return false; }
    }
    function setAutoPullOnLoginEnabled(val) {
        try { localStorage.setItem(AUTO_PULL_LOGIN_KEY, val ? '1' : '0'); } catch (e) {}
    }
    function getLastMediaSyncIso() {
        try { return localStorage.getItem(LAST_MEDIA_SYNC_KEY) || ''; } catch (e) { return ''; }
    }
    function setLastMediaSyncIso(isoStr) {
        try { localStorage.setItem(LAST_MEDIA_SYNC_KEY, isoStr || new Date().toISOString()); } catch (e) {}
    }

    let gisLoaded = false;
    let gisLoadingPromise = null;
    let tokenClient = null;
    let accessToken = null;
    let tokenExpiresAt = 0;

    function loadSessionToken() {
        try {
            const raw = sessionStorage.getItem(SESSION_TOKEN_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (parsed && parsed.token && Number(parsed.expiresAt) > Date.now() + 60000) {
                accessToken = String(parsed.token);
                tokenExpiresAt = Number(parsed.expiresAt);
            } else {
                sessionStorage.removeItem(SESSION_TOKEN_KEY);
            }
        } catch (_) {}
    }
    function saveSessionToken(tok, expMs) {
        try {
            sessionStorage.setItem(SESSION_TOKEN_KEY, JSON.stringify({ token: tok, expiresAt: expMs }));
        } catch (_) {}
    }
    function clearSessionToken() {
        accessToken = null;
        tokenExpiresAt = 0;
        try { sessionStorage.removeItem(SESSION_TOKEN_KEY); } catch (_) {}
    }
    function getSavedHintEmail() {
        try { return (localStorage.getItem(HINT_EMAIL_KEY) || '').trim(); } catch (_) { return ''; }
    }
    function saveHintEmail(email) {
        try {
            const clean = String(email || '').trim();
            if (clean && clean.includes('@')) localStorage.setItem(HINT_EMAIL_KEY, clean);
        } catch (_) {}
    }
    function fetchAndSaveHintEmail(tok) {
        if (!tok) return;
        try {
            fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
                headers: { Authorization: 'Bearer ' + tok }
            })
            .then(r => r.ok ? r.json() : null)
            .then(d => {
                if (d && d.user && d.user.emailAddress) saveHintEmail(d.user.emailAddress);
            })
            .catch(() => {});
        } catch (_) {}
    }
    loadSessionToken();
    let cachedFolderId = null;
    let cachedFileList = [];
    let uiStatusMsg = '';
    let uiStatusType = 'info'; // 'info' | 'ok' | 'err'
    let isBusy = false;

    function esc(s) {
        return String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
    }

    function getClientId() {
        try {
            const localId = (localStorage.getItem(CLIENT_ID_KEY) || '').trim();
            if (localId) return localId;
        } catch (_) {}
        return DEFAULT_GOOGLE_CLIENT_ID.trim();
    }

    function saveClientId(idStr) {
        try {
            const clean = String(idStr || '').trim();
            if (clean) localStorage.setItem(CLIENT_ID_KEY, clean);
            else localStorage.removeItem(CLIENT_ID_KEY);
        } catch (_) {}
        tokenClient = null;
        clearSessionToken();
        cachedFolderId = null;
    }

    function getLastSyncInfo() {
        try {
            const raw = localStorage.getItem(LAST_SYNC_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch (_) { return null; }
    }

    function setLastSyncInfo(action, filename) {
        try {
            localStorage.setItem(LAST_SYNC_KEY, JSON.stringify({
                at: new Date().toISOString(),
                action,
                filename
            }));
        } catch (_) {}
    }

    function formatSize(bytes) {
        const b = Number(bytes) || 0;
        if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + ' MB';
        if (b >= 1024) return (b / 1024).toFixed(1) + ' KB';
        return b + ' B';
    }

    function formatTime(iso) {
        if (!iso) return '—';
        try {
            const d = new Date(iso);
            return d.toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        } catch (_) { return String(iso).slice(0, 16); }
    }

    function loadGisScript() {
        if (gisLoaded && window.google && window.google.accounts && window.google.accounts.oauth2) {
            return Promise.resolve();
        }
        if (gisLoadingPromise) return gisLoadingPromise;
        gisLoadingPromise = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://accounts.google.com/gsi/client';
            s.async = true;
            s.defer = true;
            s.onload = () => { gisLoaded = true; resolve(); };
            s.onerror = () => { gisLoadingPromise = null; reject(new Error('無法載入 Google 登入元件，請確認網路連線正常。')); };
            document.head.appendChild(s);
        });
        return gisLoadingPromise;
    }

    async function ensureAccessToken(interactive = true) {
        if (!accessToken || Date.now() >= tokenExpiresAt - 60000) {
            loadSessionToken();
        }
        if (accessToken && Date.now() < tokenExpiresAt - 60000) {
            return accessToken;
        }
        if (tokenRequestInFlight) {
            return tokenRequestInFlight;
        }
        const clientId = getClientId();
        if (!clientId) {
            throw new Error('尚未設定 Google OAuth Client ID，請先展開下方「⚙️ OAuth Client ID 設定」填入。');
        }
        await loadGisScript();
        tokenRequestInFlight = new Promise((resolve, reject) => {
            try {
                const hintEmail = getSavedHintEmail();
                const cfg = {
                    client_id: clientId,
                    scope: DRIVE_SCOPE,
                    callback: (resp) => {
                        tokenRequestInFlight = null;
                        if (resp && resp.access_token) {
                            accessToken = resp.access_token;
                            tokenExpiresAt = Date.now() + ((Number(resp.expires_in) || 3500) * 1000);
                            saveSessionToken(accessToken, tokenExpiresAt);
                            fetchAndSaveHintEmail(accessToken);
                            resolve(accessToken);
                        } else {
                            reject(new Error((resp && resp.error_description) || (resp && resp.error) || 'Google 授權未完成'));
                        }
                    },
                    error_callback: (err) => {
                        tokenRequestInFlight = null;
                        reject(new Error((err && err.message) || 'Google 登入視窗已取消或被瀏覽器封鎖'));
                    }
                };
                if (hintEmail) cfg.hint = hintEmail;
                tokenClient = window.google.accounts.oauth2.initTokenClient(cfg);
                tokenClient.requestAccessToken({ prompt: interactive ? '' : 'none' });
            } catch (e) {
                tokenRequestInFlight = null;
                reject(e);
            }
        });
        return tokenRequestInFlight;
    }

    async function driveFetch(url, options = {}) {
        const token = await ensureAccessToken(true);
        const headers = Object.assign({ Authorization: 'Bearer ' + token }, options.headers || {});
        const res = await fetch(url, Object.assign({}, options, { headers }));
        if (res.status === 401) {
            clearSessionToken();
            throw new Error('Google 登入授權已過期，請重新點擊「連線我的 Google Drive」。');
        }
        if (!res.ok) {
            const txt = await res.text().catch(() => '');
            throw new Error(`Google Drive API 錯誤 (${res.status})：${txt.slice(0, 140)}`);
        }
        return res;
    }

    async function findOrCreateBackupFolder() {
        if (cachedFolderId) return cachedFolderId;
        const q = encodeURIComponent(`mimeType='application/vnd.google-apps.folder' and name='${BACKUP_FOLDER_NAME}' and trashed=false`);
        const res = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=5`);
        const data = await res.json();
        if (data && Array.isArray(data.files) && data.files.length > 0) {
            cachedFolderId = data.files[0].id;
            return cachedFolderId;
        }
        const createRes = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: BACKUP_FOLDER_NAME,
                mimeType: 'application/vnd.google-apps.folder'
            })
        });
        const created = await createRes.json();
        cachedFolderId = created.id;
        return cachedFolderId;
    }

    async function listCloudBackups() {
        const folderId = await findOrCreateBackupFolder();
        const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
        const res = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&fields=files(id,name,size,modifiedTime,mimeType)&pageSize=100`);
        const data = await res.json();
        const allFiles = (data && Array.isArray(data.files)) ? data.files : [];
        const wardrobeAssets = {};
        const wardrobeAssetList = [];
        allFiles.forEach(f => {
            if (f && typeof f.name === 'string' && f.name.startsWith(MEDIA_WARDROBE_PREFIX)) {
                wardrobeAssetList.push(f);
                if (!wardrobeAssets[f.name]) wardrobeAssets[f.name] = f;
            }
        });
        cachedMediaFiles = {
            cfgFile: allFiles.find(f => f.name === MEDIA_CFG_FILE) || null,
            avatarFile: allFiles.find(f => f.name === MEDIA_AVATAR_FILE) || null,
            standeeFile: allFiles.find(f => f.name === MEDIA_STANDEE_FILE) || null,
            wardrobeManifest: allFiles.find(f => f.name === MEDIA_WARDROBE_MANIFEST) || null,
            wardrobeAssets,
            wardrobeAssetList
        };
        const mediaNames = new Set([MEDIA_CFG_FILE, MEDIA_AVATAR_FILE, MEDIA_STANDEE_FILE, MEDIA_WARDROBE_MANIFEST]);
        cachedFileList = allFiles.filter(f => !mediaNames.has(f.name) && !String(f.name || '').startsWith(MEDIA_WARDROBE_PREFIX) && (f.mimeType === 'application/json' || String(f.name || '').endsWith('.json')));
        return cachedFileList;
    }

    async function deleteCloudFile(fileId) {
        if (!fileId) return false;
        const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
            method: 'DELETE'
        });
        return !!(res && (res.ok || res.status === 204 || res.status === 404));
    }

    async function uploadBinaryFile(filename, blob, mimeType) {
        const folderId = await findOrCreateBackupFolder();
        const q = encodeURIComponent(`'${folderId}' in parents and name='${filename.replace(/'/g, "\'")}' and trashed=false`);
        const listRes = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=1`);
        const listData = await listRes.json();
        const existingId = (listData && listData.files && listData.files[0]) ? listData.files[0].id : null;

        const safeMime = mimeType || blob.type || 'application/octet-stream';
        const boundary = '-------FlowSystemBinBoundary' + Date.now();
        const metadata = existingId
            ? { name: filename, mimeType: safeMime }
            : { name: filename, mimeType: safeMime, parents: [folderId] };

        const part1 = `--${boundary}
Content-Type: application/json; charset=UTF-8

${JSON.stringify(metadata)}
`;
        const part2 = `--${boundary}
Content-Type: ${safeMime}

`;
        const part3 = `
--${boundary}--`;
        const multipartBlob = new Blob([part1, part2, blob, part3], { type: `multipart/related; boundary=${boundary}` });

        const uploadUrl = existingId
            ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingId)}?uploadType=multipart&fields=id,name,size,modifiedTime`
            : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,modifiedTime`;

        const res = await driveFetch(uploadUrl, {
            method: existingId ? 'PATCH' : 'POST',
            headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
            body: multipartBlob
        });
        return await res.json();
    }

    async function downloadFileBlob(fileId) {
        const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
        return await res.blob();
    }

    async function uploadEncryptedFile(filename, jsonString) {
        const folderId = await findOrCreateBackupFolder();
        // 檢查是否已有同名檔案（覆蓋更新以維持雲端整潔，並保留 Google Drive 內建版本紀錄）
        const q = encodeURIComponent(`'${folderId}' in parents and name='${filename.replace(/'/g, "\\'")}' and trashed=false`);
        const listRes = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=1`);
        const listData = await listRes.json();
        const existingId = (listData && listData.files && listData.files[0]) ? listData.files[0].id : null;

        const boundary = '-------FlowSystemBoundary' + Date.now();
        const metadata = existingId
            ? { name: filename, mimeType: 'application/json' }
            : { name: filename, mimeType: 'application/json', parents: [folderId] };

        const multipartBody =
            `--${boundary}\r\n` +
            `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
            `${JSON.stringify(metadata)}\r\n` +
            `--${boundary}\r\n` +
            `Content-Type: application/json\r\n\r\n` +
            `${jsonString}\r\n` +
            `--${boundary}--`;

        const uploadUrl = existingId
            ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingId)}?uploadType=multipart&fields=id,name,size,modifiedTime`
            : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,modifiedTime`;

        const res = await driveFetch(uploadUrl, {
            method: existingId ? 'PATCH' : 'POST',
            headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
            body: multipartBody
        });
        return await res.json();
    }

    async function downloadFileText(fileId) {
        const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
        return await res.text();
    }

    function setStatus(msg, type = 'info') {
        uiStatusMsg = msg;
        uiStatusType = type;
        renderModal();
    }

    async function handleConnectAndList() {
        if (isBusy) return;
        isBusy = true;
        setStatus('正在連線你的個人 Google Drive…', 'info');
        try {
            await ensureAccessToken(true);
            await listCloudBackups();
            isBusy = false;
            setStatus(`✅ 已連線至你的個人 Google Drive（${BACKUP_FOLDER_NAME} 資料夾，共 ${cachedFileList.length} 份加密備份）`, 'ok');
        } catch (err) {
            isBusy = false;
            setStatus('❌ ' + (err.message || '連線失敗'), 'err');
        }
    }

    async function handlePushToCloud() {
        if (isBusy) return;
        if (!window.__FlowSystemCloudBridge || typeof window.__FlowSystemCloudBridge.buildEncryptedBackup !== 'function') {
            setStatus('❌ 系統加密橋接介面未就緒，請重新整理頁面後再試。', 'err');
            return;
        }
        isBusy = true;
        setStatus('正在驗證身分並進行 AES-GCM-256 本機加密…', 'info');
        try {
            const pack = await window.__FlowSystemCloudBridge.buildEncryptedBackup();
            if (!pack || !pack.encryptedPayload) {
                isBusy = false;
                setStatus('已取消雲端加密推送。', 'info');
                return;
            }
            setStatus('正在將密文推送至你的個人 Google Drive…', 'info');
            SyncHud.open({
                title: '正在推送加密備份至 Google Drive',
                lock: true,
                warn: '⚠️ 正在上傳資料與外觀媒體，完成前請勿關閉分頁或修改資料',
                pct: 12,
                detail: '正在連線 Google Drive 並上傳財務密文…',
                pills: {
                    fin: ['active', '上傳中'],
                    avatar: isAutoMediaEnabled() ? ['idle', '待同步'] : ['skip', '已關閉'],
                    wardrobe: isAutoMediaEnabled() ? ['idle', '待同步'] : ['skip', '已關閉']
                }
            });
            await ensureAccessToken(true);
            const cloudName = `Personal_LifeStyle_[${pack.clientName}]_CloudSync_Encrypted.json`;
            const jsonText = JSON.stringify(pack.encryptedPayload, null, 2);
            await uploadEncryptedFile(cloudName, jsonText);
            if (typeof window.__FlowSystemCloudBridge.markBackupCompleted === 'function') {
                await window.__FlowSystemCloudBridge.markBackupCompleted(pack.fallbackRead);
            }
            setLastSyncInfo('推送上傳', cloudName);
            SyncHud.update({ pct: 35, detail: '財務密文上傳完成，檢查外觀與立繪衣櫃…', pills: { fin: ['done', '已上傳'] } });
            let mediaNote = '';
            if (isAutoMediaEnabled() && window.FlowSystemAvatarLive && typeof window.FlowSystemAvatarLive.exportMediaSyncBundle === 'function') {
                try {
                    const mRes = await syncPushMediaCore_({ basePct: 35, endPct: 95 });
                    if (mRes && mRes.summary) mediaNote = ` ｜ 外觀媒體：${mRes.summary}`;
                } catch (mErr) {
                    mediaNote = ` ｜ 外觀媒體同步略過（${mErr.message || mErr}）`;
                    SyncHud.update({ pills: { wardrobe: ['err', '略過'] } });
                }
            }
            await listCloudBackups();
            isBusy = false;
            setStatus(`✅ 已完成端對端加密推送！檔案「${cloudName}」已存入 ${BACKUP_FOLDER_NAME}${mediaNote}`, 'ok');
            SyncHud.finish(true, `已完成加密推送至 ${BACKUP_FOLDER_NAME}`, 2600);
        } catch (err) {
            isBusy = false;
            setStatus('❌ 推送失敗：' + (err.message || err), 'err');
            SyncHud.finish(false, '推送失敗：' + (err.message || err), 3800);
        }
    }

    async function handlePullAndRestore(fileId, fileName, opts = {}) {
        if (isBusy) return;
        if (typeof window.importAnyBackup !== 'function') {
            setStatus('❌ 找不到系統還原函式，請重新整理頁面後再試。', 'err');
            return;
        }
        // 判斷外觀／衣櫃是否剛剛已同步完成或本機已是最新，避免重複下載第二次
        const localMediaMs = parseIsoMs(getLastMediaSyncIso());
        const cloudWardrobeMs = parseIsoMs(cachedMediaFiles.wardrobeManifest && cachedMediaFiles.wardrobeManifest.modifiedTime);
        const cloudCfgMs = parseIsoMs(cachedMediaFiles.cfgFile && cachedMediaFiles.cfgFile.modifiedTime);
        const cloudMediaLatestMs = Math.max(cloudWardrobeMs, cloudCfgMs);
        const mediaAlreadyLatest = !!opts.skipMedia || (cloudMediaLatestMs > 0 && localMediaMs > 0 && cloudMediaLatestMs <= localMediaMs + 4000);
        const shouldPullMedia = !mediaAlreadyLatest && isAutoMediaEnabled() &&
            !!(window.FlowSystemAvatarLive && typeof window.FlowSystemAvatarLive.importMediaSyncBundle === 'function');

        isBusy = true;
        closeModal();
        setStatus(`正在從你的 Google Drive 下載加密檔「${fileName}」…`, 'info');
        SyncHud.open({
            title: '正在從 Google Drive 下載雲端備份',
            lock: true,
            warn: shouldPullMedia
                ? '⚠️ 正在下載財務與外觀增量更新，已暫時鎖定畫面避免誤觸，請稍候'
                : '⚠️ 正在下載財務加密備份（外觀已是最新將自動略過），請稍候',
            pct: 15,
            detail: `正在下載財務加密檔「${fileName}」…`,
            pills: {
                fin: ['active', '下載中'],
                avatar: shouldPullMedia ? ['idle', '待比對'] : (mediaAlreadyLatest ? ['done', '已是最新'] : ['skip', '已關閉']),
                wardrobe: shouldPullMedia ? ['idle', '待比對'] : (mediaAlreadyLatest ? ['done', '已是最新'] : ['skip', '已關閉'])
            }
        });
        try {
            const jsonText = await downloadFileText(fileId);
            SyncHud.update({
                pct: shouldPullMedia ? 35 : 92,
                detail: shouldPullMedia ? '財務加密檔下載完成，正在增量比對頭像與立繪衣櫃…' : '財務加密檔下載完成，準備開啟解密確認…',
                pills: { fin: ['done', '已下載'] }
            });
            if (shouldPullMedia) {
                try {
                    await syncPullMediaCore_(true, { basePct: 35, endPct: 95 });
                } catch (_) {}
            }
            const blobFile = new File([jsonText], fileName, { type: 'application/json' });
            setLastSyncInfo('拉取還原', fileName);
            isBusy = false;
            setStatus(`✅ 已完成雲端下載「${fileName}」並交付解密還原（外觀與衣櫃已同步至最新）`, 'ok');
            SyncHud.finish(true, '✅ 下載完成，即將開啟解密還原確認…', 0);
            await new Promise((r) => setTimeout(r, 600));
            SyncHud.close();
            // 交回系統原生解密匯入流程（輸入你的備份密碼即解密還原）
            await window.importAnyBackup({ target: { files: [blobFile], value: '' } });
        } catch (err) {
            isBusy = false;
            setStatus('❌ 下載失敗：' + (err.message || err), 'err');
            SyncHud.finish(false, '下載失敗：' + (err.message || err), 3800);
        }
    }

    async function syncPushMediaCore_(hudOpts = null) {
        const basePct = (hudOpts && hudOpts.basePct) || 10;
        const endPct = (hudOpts && hudOpts.endPct) || 95;
        const span = Math.max(10, endPct - basePct);
        const bundle = (window.FlowSystemAvatarLive && typeof window.FlowSystemAvatarLive.exportMediaSyncBundle === 'function')
            ? await window.FlowSystemAvatarLive.exportMediaSyncBundle()
            : { avatar: null, standee: null, avatarCfg: null, standeeCfg: null };
        let hasLocalWardrobe = false;
        if (window.FlowSystemWardrobe && typeof window.FlowSystemWardrobe.exportWardrobeSyncBundle === 'function') {
            try {
                const _wbCheck = await window.FlowSystemWardrobe.exportWardrobeSyncBundle();
                hasLocalWardrobe = !!(_wbCheck && (_wbCheck.assets.length > 0 || (_wbCheck.cfg && _wbCheck.cfg.enabled)));
            } catch (_) {}
        }
        await ensureAccessToken(true);
        await listCloudBackups();
        const hasCloudWardrobeAny = !!(cachedMediaFiles.wardrobeManifest || (Array.isArray(cachedMediaFiles.wardrobeAssetList) && cachedMediaFiles.wardrobeAssetList.length > 0));
        if (!bundle.avatar && !bundle.standee && !hasLocalWardrobe && !hasCloudWardrobeAny) {
            return { empty: true, summary: '本機尚無頭像、立繪或衣櫃素材' };
        }

        let prevCfg = null;
        if (cachedMediaFiles.cfgFile) {
            try {
                prevCfg = JSON.parse(await downloadFileText(cachedMediaFiles.cfgFile.id));
            } catch (_) {}
        }

        const skipped = [];
        const uploaded = [];

        if (bundle.avatar) {
            const sameAvatar = !!(prevCfg && prevCfg.avatarMeta && prevCfg.avatarMeta.sig === bundle.avatar.sig && cachedMediaFiles.avatarFile);
            if (sameAvatar) {
                skipped.push(`頭像(${formatSize(bundle.avatar.size)})未變更略過`);
                SyncHud.update({ pct: basePct + span * 0.15, pills: { avatar: ['done', '未變更'] } });
            } else {
                setStatus(`正在上傳動態頭像原檔（${formatSize(bundle.avatar.size)}）…`, 'info');
                SyncHud.update({ pct: basePct + span * 0.12, detail: `正在上傳動態頭像（${formatSize(bundle.avatar.size)}）…`, pills: { avatar: ['active', '上傳中'] } });
                await uploadBinaryFile(MEDIA_AVATAR_FILE, bundle.avatar.blob, bundle.avatar.mime);
                uploaded.push(`頭像(${formatSize(bundle.avatar.size)})`);
                SyncHud.update({ pct: basePct + span * 0.22, pills: { avatar: ['done', '已上傳'] } });
            }
        }

        if (bundle.standee) {
            const sameStandee = !!(prevCfg && prevCfg.standeeMeta && prevCfg.standeeMeta.sig === bundle.standee.sig && cachedMediaFiles.standeeFile);
            if (sameStandee) {
                skipped.push(`全身立繪(${formatSize(bundle.standee.size)})未變更略過`);
            } else {
                setStatus(`正在上傳封面全身立繪原檔（${formatSize(bundle.standee.size)}）…`, 'info');
                await uploadBinaryFile(MEDIA_STANDEE_FILE, bundle.standee.blob, bundle.standee.mime);
                uploaded.push(`全身立繪(${formatSize(bundle.standee.size)})`);
            }
        }

        setStatus('正在更新媒體參數設定檔（位置、尺寸、去背門檻）…', 'info');
        const manifest = {
            version: 1,
            updatedAt: new Date().toISOString(),
            avatarCfg: bundle.avatarCfg,
            standeeCfg: bundle.standeeCfg,
            avatarMeta: bundle.avatar ? { name: bundle.avatar.name, mime: bundle.avatar.mime, size: bundle.avatar.size, sig: bundle.avatar.sig } : null,
            standeeMeta: bundle.standee ? { name: bundle.standee.name, mime: bundle.standee.mime, size: bundle.standee.size, sig: bundle.standee.sig } : null
        };
        await uploadEncryptedFile(MEDIA_CFG_FILE, JSON.stringify(manifest, null, 2));

        // 增量同步「立繪衣櫃外掛 (Route A+B)」素材與設定（含雲端孤兒舊素材自動清理）
        const deletedList = [];
        if (window.FlowSystemWardrobe && typeof window.FlowSystemWardrobe.exportWardrobeSyncBundle === 'function') {
            try {
                const wBundle = await window.FlowSystemWardrobe.exportWardrobeSyncBundle();
                const cloudAssetList = Array.isArray(cachedMediaFiles.wardrobeAssetList) ? cachedMediaFiles.wardrobeAssetList : [];
                const hasCloudWardrobe = !!(cachedMediaFiles.wardrobeManifest || cloudAssetList.length > 0);
                if (wBundle && (wBundle.assets.length > 0 || (wBundle.cfg && wBundle.cfg.enabled) || hasCloudWardrobe)) {
                    let prevWManifest = null;
                    if (cachedMediaFiles.wardrobeManifest) {
                        try { prevWManifest = JSON.parse(await downloadFileText(cachedMediaFiles.wardrobeManifest.id)); } catch (_) {}
                    }
                    const prevSigMap = (prevWManifest && prevWManifest.assetMeta) ? prevWManifest.assetMeta : {};
                    const nextMeta = {};
                    const activeFileNames = new Set();
                    let wUp = 0, wSkip = 0, wDel = 0;

                    const totalW = Math.max(1, wBundle.assets.length);
                    let wIdx = 0;
                    for (const a of wBundle.assets) {
                        wIdx++;
                        const fname = `${MEDIA_WARDROBE_PREFIX}${a.id}.bin`;
                        activeFileNames.add(fname);
                        nextMeta[a.id] = { id: a.id, name: a.name, mime: a.mime, size: a.size, sig: a.sig, fileName: fname };
                        const same = !!(prevSigMap[a.id] && prevSigMap[a.id].sig === a.sig && cachedMediaFiles.wardrobeAssets && cachedMediaFiles.wardrobeAssets[fname]);
                        if (same) {
                            wSkip++;
                            SyncHud.update({
                                pct: basePct + span * (0.35 + 0.45 * (wIdx / totalW)),
                                detail: `衣櫃素材 ${wIdx}/${totalW} 未變更略過…`,
                                pills: { wardrobe: ['active', `比對 ${wIdx}/${totalW}`] }
                            });
                        } else {
                            setStatus(`正在增量上傳衣櫃素材 ${a.name}（${formatSize(a.size)}）…`, 'info');
                            SyncHud.update({
                                pct: basePct + span * (0.35 + 0.45 * (wIdx / totalW)),
                                detail: `正在上傳衣櫃素材 ${wIdx}/${totalW}：${a.name}（${formatSize(a.size)}）…`,
                                pills: { wardrobe: ['active', `上傳 ${wIdx}/${totalW}`] }
                            });
                            await uploadBinaryFile(fname, a.blob, a.mime);
                            wUp++;
                        }
                    }

                    // 先寫入最新清單檔，確認雲端清單安全更新後，再刪除不再使用的舊素材檔
                    const wManifest = {
                        version: 1,
                        updatedAt: new Date().toISOString(),
                        cfg: wBundle.cfg,
                        assetMeta: nextMeta
                    };
                    await uploadEncryptedFile(MEDIA_WARDROBE_MANIFEST, JSON.stringify(wManifest, null, 2));

                    // 自動清理雲端已刪除或重複的孤兒衣櫃素材（FlowSystem_WardrobeAsset_*.bin）
                    const keptIds = new Set();
                    for (const fname of activeFileNames) {
                        const kept = cachedMediaFiles.wardrobeAssets && cachedMediaFiles.wardrobeAssets[fname];
                        if (kept && kept.id) keptIds.add(kept.id);
                    }
                    for (const cf of cloudAssetList) {
                        if (!cf || !cf.id) continue;
                        const isOrphan = !activeFileNames.has(cf.name);
                        const isDuplicate = activeFileNames.has(cf.name) && keptIds.size > 0 && !keptIds.has(cf.id);
                        if (isOrphan || isDuplicate) {
                            try {
                                setStatus(`正在清理雲端已移除衣櫃素材（${formatSize(cf.size)}）…`, 'info');
                                SyncHud.update({
                                    pct: basePct + span * 0.9,
                                    detail: `正在清理雲端已移除衣櫃素材（${formatSize(cf.size)}）…`,
                                    pills: { wardrobe: ['active', '清理舊檔'] }
                                });
                                const ok = await deleteCloudFile(cf.id);
                                if (ok) wDel++;
                            } catch (delErr) {
                                console.warn('[GDriveSync] Delete orphan wardrobe asset failed:', cf.name, delErr);
                            }
                        }
                    }

                    if (wUp > 0) uploaded.push(`衣櫃素材(${wUp}件)`);
                    if (wSkip > 0) skipped.push(`衣櫃(${wSkip}件未變更略過)`);
                    if (wDel > 0) deletedList.push(`已清理雲端舊素材(${wDel}件)`);
                    SyncHud.update({ pct: endPct, pills: { wardrobe: ['done', wDel > 0 ? `已同步・清${wDel}舊檔` : '已同步'] } });
                }
            } catch (wErr) {
                console.warn('[GDriveSync] Wardrobe push warning:', wErr);
            }
        }

        const summary = [
            uploaded.length ? `已上傳 ${uploaded.join('、')}` : '',
            deletedList.length ? deletedList.join('、') : '',
            skipped.length ? skipped.join('、') : ''
        ].filter(Boolean).join('；') || '已更新參數設定';
        setLastMediaSyncIso(new Date().toISOString());
        return { empty: false, summary };
    }

    async function syncPullMediaCore_(silentIfMissing, hudOpts = null) {
        const basePct = (hudOpts && hudOpts.basePct) || 10;
        const endPct = (hudOpts && hudOpts.endPct) || 95;
        const span = Math.max(10, endPct - basePct);
        await ensureAccessToken(true);
        await listCloudBackups();
        if (!cachedMediaFiles.cfgFile && !cachedMediaFiles.avatarFile && !cachedMediaFiles.standeeFile && !cachedMediaFiles.wardrobeManifest) {
            if (silentIfMissing) return { missing: true };
            return { missing: true };
        }

        // 先讀取本機既有頭像、立繪與衣櫃指紋，實現真正的「雙向增量下載」（相同檔案直接略過）
        let localMediaBundle = null;
        if (window.FlowSystemAvatarLive && typeof window.FlowSystemAvatarLive.exportMediaSyncBundle === 'function') {
            try { localMediaBundle = await window.FlowSystemAvatarLive.exportMediaSyncBundle(); } catch (_) {}
        }
        const localWardrobeMap = new Map();
        if (window.FlowSystemWardrobe && typeof window.FlowSystemWardrobe.exportWardrobeSyncBundle === 'function') {
            try {
                const lw = await window.FlowSystemWardrobe.exportWardrobeSyncBundle();
                if (lw && Array.isArray(lw.assets)) {
                    lw.assets.forEach((a) => {
                        if (a && a.id) localWardrobeMap.set(a.id, { sig: a.sig || '', size: Number(a.size) || 0 });
                    });
                }
            } catch (_) {}
        }

        let manifest = {};
        if (cachedMediaFiles.cfgFile) {
            try {
                manifest = JSON.parse(await downloadFileText(cachedMediaFiles.cfgFile.id)) || {};
            } catch (_) {}
        }

        let avatarObj = null;
        let avatarSkipped = false;
        if (cachedMediaFiles.avatarFile) {
            const meta = manifest.avatarMeta || {};
            const localAv = localMediaBundle && localMediaBundle.avatar;
            const sameAv = !!(localAv && (
                (meta.sig && localAv.sig === meta.sig) ||
                (!meta.sig && localAv.size > 0 && localAv.size === Number(cachedMediaFiles.avatarFile.size))
            ));
            if (sameAv) {
                avatarSkipped = true;
                SyncHud.update({
                    pct: basePct + span * 0.14,
                    detail: '動態頭像與雲端相同，已自動略過下載',
                    pills: { avatar: ['done', '未變更略過'] }
                });
            } else {
                setStatus(`正在同步下載動態頭像（${formatSize(cachedMediaFiles.avatarFile.size)}）…`, 'info');
                SyncHud.update({
                    pct: basePct + span * 0.1,
                    detail: `正在下載動態頭像（${formatSize(cachedMediaFiles.avatarFile.size)}）…`,
                    pills: { avatar: ['active', '下載中'] }
                });
                const blob = await downloadFileBlob(cachedMediaFiles.avatarFile.id);
                avatarObj = {
                    blob,
                    mime: meta.mime || blob.type || 'application/octet-stream',
                    name: meta.name || 'avatar',
                    size: meta.size || blob.size
                };
            }
        }

        let standeeObj = null;
        let standeeSkipped = false;
        if (cachedMediaFiles.standeeFile) {
            const meta = manifest.standeeMeta || {};
            const localSt = localMediaBundle && localMediaBundle.standee;
            const sameSt = !!(localSt && (
                (meta.sig && localSt.sig === meta.sig) ||
                (!meta.sig && localSt.size > 0 && localSt.size === Number(cachedMediaFiles.standeeFile.size))
            ));
            if (sameSt) {
                standeeSkipped = true;
            } else {
                setStatus(`正在同步下載封面全身立繪（${formatSize(cachedMediaFiles.standeeFile.size)}）…`, 'info');
                SyncHud.update({
                    pct: basePct + span * 0.22,
                    detail: `正在下載封面全身立繪（${formatSize(cachedMediaFiles.standeeFile.size)}）…`,
                    pills: { avatar: ['active', '下載立繪'] }
                });
                const blob = await downloadFileBlob(cachedMediaFiles.standeeFile.id);
                standeeObj = {
                    blob,
                    mime: meta.mime || blob.type || 'application/octet-stream',
                    name: meta.name || 'standee',
                    size: meta.size || blob.size
                };
            }
        }

        setStatus('正在寫入本機媒體庫並套用畫面…', 'info');
        SyncHud.update({
            pct: basePct + span * 0.3,
            detail: (avatarObj || standeeObj) ? '正在套用動態頭像與外觀設定…' : '頭像／立繪無變更，套用最新參數設定…',
            pills: { avatar: ['done', (avatarObj || standeeObj) ? '已更新' : ((avatarSkipped || standeeSkipped) ? '未變更略過' : '無變更')] }
        });
        const res = await window.FlowSystemAvatarLive.importMediaSyncBundle({
            avatarCfg: manifest.avatarCfg || null,
            standeeCfg: manifest.standeeCfg || null,
            avatar: avatarObj,
            standee: standeeObj
        });

        let wardrobeRestored = 0;
        let wardrobeSkipped = 0;
        if (cachedMediaFiles.wardrobeManifest && window.FlowSystemWardrobe && typeof window.FlowSystemWardrobe.importWardrobeSyncBundle === 'function') {
            try {
                const wManifest = JSON.parse(await downloadFileText(cachedMediaFiles.wardrobeManifest.id)) || {};
                const assetMeta = wManifest.assetMeta || {};
                const downloadedAssets = [];
                const wKeys = Object.keys(assetMeta).filter((id) => {
                    const m = assetMeta[id];
                    return !!(m && cachedMediaFiles.wardrobeAssets && cachedMediaFiles.wardrobeAssets[m.fileName]);
                });

                const needDownloadKeys = [];
                for (const id of wKeys) {
                    const m = assetMeta[id];
                    const fObj = cachedMediaFiles.wardrobeAssets[m.fileName];
                    const localItem = localWardrobeMap.get(id);
                    const sameItem = !!(localItem && (
                        (m.sig && localItem.sig === m.sig) ||
                        (localItem.size > 0 && localItem.size === Number(m.size || fObj.size))
                    ));
                    if (sameItem) {
                        wardrobeSkipped++;
                    } else {
                        needDownloadKeys.push(id);
                    }
                }

                const totalNeed = needDownloadKeys.length;
                if (totalNeed === 0) {
                    SyncHud.update({
                        pct: basePct + span * 0.85,
                        detail: `衣櫃 ${wardrobeSkipped} 件素材皆與本機相同，僅更新清單與清理過期項…`,
                        pills: { wardrobe: ['active', `略過 ${wardrobeSkipped}件`] }
                    });
                } else {
                    let wIdx = 0;
                    for (const id of needDownloadKeys) {
                        wIdx++;
                        const m = assetMeta[id];
                        const fObj = cachedMediaFiles.wardrobeAssets[m.fileName];
                        const skipNote = wardrobeSkipped > 0 ? `（已略過 ${wardrobeSkipped} 件相同）` : '';
                        setStatus(`正在增量下載衣櫃素材 ${wIdx}/${totalNeed}：${m.name || id}（${formatSize(fObj.size)}）…`, 'info');
                        SyncHud.update({
                            pct: basePct + span * (0.35 + 0.55 * (wIdx / totalNeed)),
                            detail: `增量下載衣櫃 ${wIdx}/${totalNeed}${skipNote}：${m.name || id}（${formatSize(fObj.size)}）`,
                            pills: { wardrobe: ['active', `增量 ${wIdx}/${totalNeed}`] }
                        });
                        const blob = await downloadFileBlob(fObj.id);
                        downloadedAssets.push({ id, blob, mime: m.mime || blob.type, name: m.name || id });
                    }
                }
                SyncHud.update({
                    pct: basePct + span * 0.94,
                    detail: '正在更新本機衣櫃清單並清理已移除素材…',
                    pills: { wardrobe: ['active', '寫入中'] }
                });
                const wRes = await window.FlowSystemWardrobe.importWardrobeSyncBundle({
                    cfg: wManifest.cfg || null,
                    assets: downloadedAssets
                });
                wardrobeRestored = wRes.restoredAssets || (wRes.cfgUpdated ? 1 : 0);
                const pillDoneText = totalNeed > 0
                    ? `增量+${totalNeed}` + (wardrobeSkipped > 0 ? `・略過${wardrobeSkipped}` : '')
                    : `皆最新(${wardrobeSkipped}件)`;
                SyncHud.update({
                    pct: endPct,
                    pills: { wardrobe: ['done', pillDoneText] }
                });
            } catch (wErr) {
                console.warn('[GDriveSync] Wardrobe pull warning:', wErr);
            }
        }
        setLastMediaSyncIso(new Date().toISOString());
        return { missing: false, ...res, wardrobeRestored, wardrobeSkipped };
    }

    async function handlePushMediaToCloud() {
        if (isBusy) return;
        if (!window.FlowSystemAvatarLive || typeof window.FlowSystemAvatarLive.exportMediaSyncBundle !== 'function') {
            setStatus('❌ 動態頭像／全身立繪模組尚未就緒，請重新整理頁面後再試。', 'err');
            return;
        }
        isBusy = true;
        closeModal();
        setStatus('正在讀取本機動態頭像與全身立繪…', 'info');
        SyncHud.open({
            title: '正在推送頭像與立繪衣櫃至雲端',
            lock: true,
            warn: '⚠️ 正在增量上傳並清理雲端舊素材，完成前請勿關閉分頁',
            pct: 8,
            detail: '正在掃描本機動態頭像與衣櫃素材…',
            pills: { fin: ['skip', '本次略過'], avatar: ['active', '準備中'], wardrobe: ['idle', '待同步'] }
        });
        try {
            const res = await syncPushMediaCore_({ basePct: 12, endPct: 96 });
            if (res.empty) {
                isBusy = false;
                setStatus('ℹ️ 本機尚未上傳任何動態頭像或全身立繪，無需推送。', 'info');
                SyncHud.finish(true, '本機尚無可推送的外觀素材', 2200);
                return;
            }
            await listCloudBackups();
            isBusy = false;
            setStatus(`✅ 外觀媒體同步完成！（${res.summary}）`, 'ok');
            SyncHud.finish(true, `外觀媒體同步完成（${res.summary}）`, 2600);
        } catch (err) {
            isBusy = false;
            setStatus('❌ 媒體推送失敗：' + (err.message || err), 'err');
            SyncHud.finish(false, '媒體推送失敗：' + (err.message || err), 3800);
        }
    }

    async function handlePullMediaFromCloud() {
        if (isBusy) return;
        if (!window.FlowSystemAvatarLive || typeof window.FlowSystemAvatarLive.importMediaSyncBundle !== 'function') {
            setStatus('❌ 動態頭像／全身立繪模組尚未就緒，請重新整理頁面後再試。', 'err');
            return;
        }
        isBusy = true;
        closeModal();
        setStatus('正在檢查雲端外觀媒體包…', 'info');
        SyncHud.open({
            title: '正在從雲端拉取頭像與立繪衣櫃',
            lock: true,
            warn: '⚠️ 正在下載外觀媒體並套用畫面，已暫時鎖定操作，請稍候',
            pct: 8,
            detail: '正在檢查雲端外觀與立繪清單…',
            pills: { fin: ['skip', '本次略過'], avatar: ['active', '檢查中'], wardrobe: ['idle', '待同步'] }
        });
        try {
            const res = await syncPullMediaCore_(false, { basePct: 12, endPct: 96 });
            if (res.missing) {
                isBusy = false;
                setStatus('ℹ️ 雲端資料夾尚無外觀媒體包，請先在有設定好頭像／立繪的裝置點擊「推送頭像與立繪到雲端」。', 'info');
                SyncHud.finish(true, '雲端資料夾尚無外觀媒體包', 2400);
                return;
            }
            isBusy = false;
            const restoredList = [];
            if (res.avatarRestored) restoredList.push('動態頭像');
            if (res.standeeRestored) restoredList.push('封面全身立繪');
            if (res.wardrobeRestored) restoredList.push(`立繪衣櫃(${res.wardrobeRestored}項)`);
            const msg = `已還原：${restoredList.join(' ＋ ') || '外觀參數'}`;
            setStatus(`✅ 已成功從雲端${msg}（已即時套用，無需重整頁面）！`, 'ok');
            SyncHud.finish(true, msg, 2600);
        } catch (err) {
            isBusy = false;
            setStatus('❌ 媒體拉取失敗：' + (err.message || err), 'err');
            SyncHud.finish(false, '媒體拉取失敗：' + (err.message || err), 3800);
        }
    }

    function injectStylesAndDom() {
        if (document.getElementById('fsGDriveOverlay')) return;
        const style = document.createElement('style');
        style.id = 'fs-gdrive-style';
        style.textContent = `
#fsGDriveOverlay {
    position: fixed; inset: 0; z-index: 12100;
    background: rgba(15, 23, 20, 0.56);
    display: none; align-items: center; justify-content: center; padding: 16px;
}
#fsGDriveOverlay.is-open { display: flex; }
.fsg-modal {
    width: 100%; max-width: 720px; max-height: 90vh;
    background: #fcfaf5; color: #1f2b24; border-radius: 16px;
    border: 1.5px solid rgba(91, 124, 168, 0.58);
    box-shadow: 0 18px 46px rgba(0,0,0,0.34);
    display: flex; flex-direction: column; overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif;
}
.fsg-head {
    padding: 13px 18px; background: #f2f5f9;
    border-bottom: 1px solid rgba(31, 43, 36, 0.14);
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
}
.fsg-head h3 { margin: 0; font-size: 16px; font-weight: 900; color: #1f2b24; }
.fsg-body {
    padding: 15px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; font-size: 13px; line-height: 1.55;
}
.fsg-box {
    border: 1px solid rgba(31, 43, 36, 0.16); border-radius: 11px; padding: 11px 13px; background: #fff;
}
.fsg-status {
    padding: 9px 12px; border-radius: 9px; font-size: 12.5px; font-weight: 700;
    border: 1px solid rgba(91,124,168,0.45); background: rgba(91,124,168,0.1); color: #2c4c76;
}
.fsg-status.is-ok { border-color: #5e9476; background: rgba(94,148,118,0.13); color: #2c5e43; }
.fsg-status.is-err { border-color: #ba6662; background: rgba(186,102,98,0.13); color: #8c3c38; }
.fsg-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.fsg-btn {
    border: 1px solid #5b7ca8; background: rgba(91, 124, 168, 0.13); color: #2c4c76;
    border-radius: 9px; padding: 8px 14px; font-size: 12.5px; font-weight: 800; cursor: pointer;
}
.fsg-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.fsg-btn.is-primary { background: #2c5e43; border-color: #2c5e43; color: #fff; }
.fsg-btn.is-blue { background: #2c4c76; border-color: #2c4c76; color: #fff; }
.fsg-tbl { width: 100%; border-collapse: collapse; font-size: 12px; }
.fsg-tbl th, .fsg-tbl td { padding: 6px 8px; border-bottom: 1px solid rgba(31,43,36,0.1); text-align: left; }
.fsg-tbl th { background: #f4f6f9; font-weight: 800; color: #4a5d52; }
.fsg-inp {
    width: 100%; padding: 7px 10px; border-radius: 8px; border: 1px solid rgba(31,43,36,0.24);
    font-size: 12.5px; font-family: monospace; color: #1f2b24; background: #fff;
}
details.fsg-cfg summary { cursor: pointer; font-weight: 800; color: #2c4c76; font-size: 12.5px; }
#fsGDriveBootBar {
    position: fixed; top: 14px; left: 50%; transform: translateX(-50%);
    z-index: 2147483050; max-width: calc(100vw - 24px);
    background: rgba(255, 255, 255, 0.96); color: #1f2b24;
    border: 1px solid rgba(44, 94, 67, 0.35); border-radius: 999px;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.22);
    padding: 7px 12px 7px 15px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    font-size: 12.5px; font-weight: 700; backdrop-filter: blur(10px);
}
#fsGDriveBootBar .fsg-boot-btn {
    border: none; border-radius: 999px; padding: 5px 12px; font-size: 12px; font-weight: 800;
    cursor: pointer; background: #2c5e43; color: #fff; white-space: nowrap;
}
#fsGDriveBootBar .fsg-boot-btn.is-blue { background: #2c4c76; }
#fsGDriveBootBar .fsg-boot-close {
    border: none; background: rgba(31,43,36,0.08); color: #475569;
    border-radius: 50%; width: 22px; height: 22px; line-height: 22px; text-align: center;
    cursor: pointer; font-size: 12px; padding: 0;
}
@keyframes fsgHourglassSpin {
    0% { transform: rotate(0deg) scale(1); }
    45% { transform: rotate(180deg) scale(1.06); }
    55% { transform: rotate(180deg) scale(1.06); }
    100% { transform: rotate(360deg) scale(1); }
}
@keyframes fsgPillPulse {
    0%, 100% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.38); }
    50% { box-shadow: 0 0 0 5px rgba(56, 189, 248, 0); }
}
#fsGDriveSyncBackdrop {
    position: fixed; inset: 0; z-index: 2147483100;
    background: rgba(15, 23, 42, 0.36);
    backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px);
    opacity: 0; pointer-events: none; transition: opacity 0.22s ease;
}
#fsGDriveSyncBackdrop.is-active {
    opacity: 1; pointer-events: auto;
}
#fsGDriveSyncHud {
    position: fixed;
    top: max(18px, calc(env(safe-area-inset-top, 0px) + 14px));
    left: 50%; transform: translateX(-50%) translateY(-10px);
    z-index: 2147483120;
    width: min(468px, calc(100vw - 24px));
    background: rgba(15, 23, 42, 0.94);
    color: #f8fafc;
    border: 1px solid rgba(148, 163, 184, 0.35);
    border-radius: 18px;
    box-shadow: 0 22px 52px rgba(15, 23, 42, 0.5);
    padding: 14px 16px;
    backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
    opacity: 0; pointer-events: none;
    transition: opacity 0.22s ease, transform 0.22s ease;
    font-family: system-ui, -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif;
}
#fsGDriveSyncHud.is-open {
    opacity: 1; pointer-events: auto;
    transform: translateX(-50%) translateY(0);
}
#fsGDriveSyncHud .fsg-hud-top {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
}
#fsGDriveSyncHud .fsg-hud-title-wrap {
    display: flex; align-items: center; gap: 9px; min-width: 0;
}
#fsGDriveSyncHud .fsg-hud-icon {
    font-size: 20px; line-height: 1; flex-shrink: 0; display: inline-block;
    animation: fsgHourglassSpin 2.2s ease-in-out infinite;
}
#fsGDriveSyncHud.is-done .fsg-hud-icon,
#fsGDriveSyncHud.is-err .fsg-hud-icon {
    animation: none;
}
#fsGDriveSyncHud .fsg-hud-title {
    font-size: 14px; font-weight: 800; color: #f8fafc; letter-spacing: 0.01em;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
#fsGDriveSyncHud .fsg-hud-right {
    display: flex; align-items: center; gap: 6px; flex-shrink: 0;
}
#fsGDriveSyncHud .fsg-hud-timer {
    font-size: 11.5px; font-weight: 700; color: #cbd5e1;
    background: rgba(255, 255, 255, 0.1);
    padding: 3px 8px; border-radius: 999px; font-variant-numeric: tabular-nums;
}
#fsGDriveSyncHud .fsg-hud-bg-btn {
    border: 1px solid rgba(148, 163, 184, 0.4);
    background: rgba(255, 255, 255, 0.08); color: #e2e8f0;
    border-radius: 999px; padding: 3px 9px; font-size: 11px; font-weight: 700;
    cursor: pointer; white-space: nowrap;
}
#fsGDriveSyncHud .fsg-hud-bg-btn:hover { background: rgba(255, 255, 255, 0.18); }
#fsGDriveSyncHud .fsg-hud-warn {
    margin-top: 7px; font-size: 11.5px; font-weight: 600; color: #fcd34d;
    display: flex; align-items: center; gap: 5px; line-height: 1.4;
}
#fsGDriveSyncHud.is-done .fsg-hud-warn { color: #6ee7b7; }
#fsGDriveSyncHud.is-err .fsg-hud-warn { color: #fda4af; }
#fsGDriveSyncHud .fsg-hud-pills {
    display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px;
}
#fsGDriveSyncHud .fsg-hud-pill {
    font-size: 11.5px; font-weight: 700; padding: 4px 9px; border-radius: 999px;
    border: 1px solid rgba(148, 163, 184, 0.28);
    background: rgba(255, 255, 255, 0.07); color: #cbd5e1;
    transition: background 0.2s, border-color 0.2s, color 0.2s;
}
#fsGDriveSyncHud .fsg-hud-pill.is-active {
    background: rgba(56, 189, 248, 0.22); border-color: rgba(56, 189, 248, 0.72);
    color: #e0f2fe; animation: fsgPillPulse 1.6s infinite;
}
#fsGDriveSyncHud .fsg-hud-pill.is-done {
    background: rgba(16, 185, 129, 0.22); border-color: rgba(52, 211, 153, 0.65);
    color: #d1fae5;
}
#fsGDriveSyncHud .fsg-hud-pill.is-skip {
    background: rgba(148, 163, 184, 0.12); border-color: rgba(148, 163, 184, 0.22);
    color: #94a3b8;
}
#fsGDriveSyncHud .fsg-hud-pill.is-err {
    background: rgba(244, 63, 94, 0.22); border-color: rgba(251, 113, 133, 0.65);
    color: #ffe4e6;
}
#fsGDriveSyncHud .fsg-hud-bar-track {
    margin-top: 11px; height: 8px; border-radius: 999px;
    background: rgba(255, 255, 255, 0.14); overflow: hidden;
}
#fsGDriveSyncHud .fsg-hud-bar-fill {
    height: 100%; width: 6%; border-radius: 999px;
    background: linear-gradient(90deg, #38bdf8, #34d399);
    transition: width 0.28s ease;
}
#fsGDriveSyncHud.is-done .fsg-hud-bar-fill {
    background: #10b981;
}
#fsGDriveSyncHud.is-err .fsg-hud-bar-fill {
    background: #f43f5e;
}
#fsGDriveSyncHud .fsg-hud-foot {
    margin-top: 7px; display: flex; align-items: center; justify-content: space-between; gap: 10px;
    font-size: 12px; color: #e2e8f0;
}
#fsGDriveSyncHud .fsg-hud-detail {
    min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#fsGDriveSyncHud .fsg-hud-pct {
    font-weight: 800; color: #7dd3fc; flex-shrink: 0; font-variant-numeric: tabular-nums;
}
#fsGDriveSyncHud.is-done .fsg-hud-pct { color: #6ee7b7; }
#fsGDriveSyncHud.is-err .fsg-hud-pct { color: #fda4af; }
`;
        document.head.appendChild(style);

        const overlay = document.createElement('div');
        overlay.id = 'fsGDriveOverlay';
        overlay.innerHTML = `<div class="fsg-modal" role="dialog" aria-modal="true" aria-label="個人 Google Drive 端對端加密同步">
            <div class="fsg-head">
                <div>
                    <h3>☁️ 個人專屬 Google Drive 加密雲端同步（E2EE）</h3>
                    <div style="font-size:11.5px;color:#52655a;margin-top:2px;">純前端直連「你自己的 Google Drive」・僅存 AES-GCM-256 密文・開發者完全不可見</div>
                </div>
                <button type="button" class="fsg-btn" id="fsGDriveCloseBtn">✕ 關閉</button>
            </div>
            <div class="fsg-body" id="fsGDriveBody"></div>
        </div>`;
        overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
        document.body.appendChild(overlay);
        document.getElementById('fsGDriveCloseBtn')?.addEventListener('click', closeModal);
    }

    function renderModal() {
        const body = document.getElementById('fsGDriveBody');
        if (!body) return;
        const cid = getClientId();
        const isConnected = !!(accessToken && Date.now() < tokenExpiresAt - 60000);
        const lastSync = getLastSyncInfo();

        body.innerHTML = `
            ${uiStatusMsg ? `<div class="fsg-status ${uiStatusType === 'ok' ? 'is-ok' : (uiStatusType === 'err' ? 'is-err' : '')}">${esc(uiStatusMsg)}</div>` : ''}

            <div class="fsg-box">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
                    <strong>連線狀態：${isConnected ? '<span style="color:#2c5e43;">● 已授權連線你的 Google Drive</span>' : '<span style="color:#875d16;">○ 尚未登入授權</span>'}</strong>
                    <span style="font-size:11.5px;color:#52655a;">${lastSync ? `上次${esc(lastSync.action)}：${esc(formatTime(lastSync.at))}` : '尚無雲端同步紀錄'}</span>
                </div>
                <div class="fsg-actions">
                    <button type="button" class="fsg-btn is-blue" id="fsgBtnConnect" ${isBusy ? 'disabled' : ''}>🔗 ${isConnected ? '重新整理雲端清單' : '連線我的 Google Drive'}</button>
                    <button type="button" class="fsg-btn is-primary" id="fsgBtnPush" ${isBusy ? 'disabled' : ''}>⬆️ 一鍵加密推送備份到我的雲端</button>
                </div>
                <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px;">
                    <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;color:#2c5e43;cursor:pointer;">
                        <input type="checkbox" id="fsgAutoMediaChk" ${isAutoMediaEnabled() ? 'checked' : ''} />
                        <span>🎨 推送與拉取備份時，一併自動同步動態頭像與立繪衣櫃（未變更略過＋自動清理雲端舊檔）</span>
                    </label>
                    <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;color:#2c4c76;cursor:pointer;">
                        <input type="checkbox" id="fsgAutoPullLoginChk" ${isAutoPullOnLoginEnabled() ? 'checked' : ''} />
                        <span>⚡ 進入／解鎖系統時，自動檢查並同步雲端最新資料（僅雲端較新時更新，避免舊裝置誤蓋）</span>
                    </label>
                </div>
                <div style="font-size:11.5px;color:#52655a;margin-top:8px;">
                    🔒 權限僅要求 <code>drive.file</code>（最低權限），本系統只能存取自己在 <strong>${BACKUP_FOLDER_NAME}</strong> 資料夾建立的加密備份檔，無法讀取你雲端硬碟裡的其他檔案。
                </div>
            </div>

            <div class="fsg-box">
                <div style="font-weight:900;margin-bottom:6px;color:#1f2b24;">📂 我雲端硬碟內的加密備份檔（${BACKUP_FOLDER_NAME}）</div>
                ${cachedFileList.length > 0 ? `<table class="fsg-tbl">
                    <thead><tr><th>備份檔名</th><th>大小</th><th>最後更新時間</th><th>操作</th></tr></thead>
                    <tbody>
                        ${cachedFileList.map(f => `<tr>
                            <td><strong>${esc(f.name)}</strong></td>
                            <td>${esc(formatSize(f.size))}</td>
                            <td>${esc(formatTime(f.modifiedTime))}</td>
                            <td><button type="button" class="fsg-btn" style="padding:4px 10px;font-size:11.5px;" data-pull-id="${esc(f.id)}" data-pull-name="${esc(f.name)}" ${isBusy ? 'disabled' : ''}>⬇️ 拉取並解密還原</button></td>
                        </tr>`).join('')}
                    </tbody>
                </table>` : `<div style="font-size:12px;color:#64748b;padding:6px 0;">${isConnected ? '目前資料夾內尚無加密備份檔，請先點擊上方「一鍵加密推送」。' : '點擊「連線我的 Google Drive」後，即可看到你在其他裝置上傳的加密備份並一鍵還原。'}</div>`}
            </div>

            <div class="fsg-box" style="border-color:rgba(94,148,118,0.45);background:linear-gradient(180deg,#ffffff 0%,#f7fbf8 100%);">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
                    <strong style="color:#1f2b24;">🎨 外觀媒體獨立同步（動態頭像 ＋ 封面全身立繪）</strong>
                    <span style="font-size:11px;color:#52655a;">${cachedMediaFiles.cfgFile ? `雲端更新：${esc(formatTime(cachedMediaFiles.cfgFile.modifiedTime))}` : (isConnected ? '雲端尚未上傳媒體包' : '連線後可查看雲端狀態')}</span>
                </div>
                <div style="font-size:11.5px;color:#4a5d52;margin-bottom:8px;">
                    與財務備份分軌傳輸，直接上傳原始二進位檔（不膨脹體積、沒換圖自動略過），並連同去背門檻、寬高尺寸、位置參數一起跨裝置還原。
                    ${(cachedMediaFiles.avatarFile || cachedMediaFiles.standeeFile) ? `<div style="margin-top:4px;font-weight:700;color:#2c5e43;">☁️ 雲端已存：${cachedMediaFiles.avatarFile ? `頭像 ${esc(formatSize(cachedMediaFiles.avatarFile.size))}` : ''}${cachedMediaFiles.avatarFile && cachedMediaFiles.standeeFile ? ' ｜ ' : ''}${cachedMediaFiles.standeeFile ? `全身立繪 ${esc(formatSize(cachedMediaFiles.standeeFile.size))}` : ''}</div>` : ''}
                </div>
                <div class="fsg-actions">
                    <button type="button" class="fsg-btn is-primary" id="fsgBtnPushMedia" ${isBusy ? 'disabled' : ''}>⬆️ 推送頭像與立繪到雲端</button>
                    <button type="button" class="fsg-btn is-blue" id="fsgBtnPullMedia" ${isBusy ? 'disabled' : ''}>⬇️ 拉取並還原頭像與立繪</button>
                </div>
            </div>

            <details class="fsg-box fsg-cfg" ${!cid ? 'open' : ''}>
                <summary>⚙️ Google OAuth Client ID 設定與 3 分鐘申請教學 ${cid ? '（✅ 已設定）' : '（⚠️ 首次啟用必填）'}</summary>
                <div style="margin-top:10px;display:flex;flex-direction:column;gap:8px;font-size:12px;color:#3b4d43;">
                    <div style="display:flex;gap:6px;">
                        <input type="text" class="fsg-inp" id="fsgClientIdInp" value="${esc(cid)}" placeholder="貼上 xxxx.apps.googleusercontent.com" />
                        <button type="button" class="fsg-btn is-primary" id="fsgSaveCidBtn" style="white-space:nowrap;">💾 儲存</button>
                    </div>
                    <ol style="margin:2px 0 0 18px;padding:0;display:flex;flex-direction:column;gap:4px;">
                        <li>前往 <strong>Google Cloud Console</strong> 建立免費專案，在「API 和服務 → 程式庫」啟用 <strong>Google Drive API</strong>。</li>
                        <li>在「OAuth 同意畫面」選 <strong>外部（External）</strong>，範圍加入 <code>.../auth/drive.file</code>（測試階段免費支援最多 100 位測試帳號）。</li>
                        <li>在「憑證 → 建立憑證 → OAuth 用戶端 ID」選 <strong>網頁應用程式</strong>，已授權的 JavaScript 來源填入 <code>${esc(window.location.origin)}</code>。</li>
                        <li>複製產生的 <code>Client ID</code> 貼到上方欄位儲存（或直接寫進 <code>gdrive-sync.js</code> 第一行的 <code>DEFAULT_GOOGLE_CLIENT_ID</code>，讓所有使用者免填直接用）。</li>
                    </ol>
                </div>
            </details>`;

        document.getElementById('fsgBtnConnect')?.addEventListener('click', handleConnectAndList);
        document.getElementById('fsgBtnPush')?.addEventListener('click', handlePushToCloud);
        document.getElementById('fsgAutoMediaChk')?.addEventListener('change', (e) => {
            setAutoMediaEnabled(!!e.target.checked);
        });
        document.getElementById('fsgAutoPullLoginChk')?.addEventListener('change', (e) => {
            const on = !!e.target.checked;
            setAutoPullOnLoginEnabled(on);
            setStatus(on
                ? '✅ 已開啟「進入系統自動檢查雲端同步」：下次開啟或解鎖系統時將優先與雲端比對並拉取最新資料。'
                : 'ℹ️ 已關閉「進入系統自動檢查雲端同步」。', 'info');
        });
        document.getElementById('fsgBtnPushMedia')?.addEventListener('click', handlePushMediaToCloud);
        document.getElementById('fsgBtnPullMedia')?.addEventListener('click', handlePullMediaFromCloud);
        document.getElementById('fsgSaveCidBtn')?.addEventListener('click', () => {
            const val = document.getElementById('fsgClientIdInp')?.value || '';
            saveClientId(val);
            setStatus(val.trim() ? '✅ 已儲存 Google OAuth Client ID，現在可以點擊「連線我的 Google Drive」。' : '已清除本機 Client ID。', 'ok');
        });
        body.querySelectorAll('[data-pull-id]').forEach(btn => {
            btn.addEventListener('click', () => handlePullAndRestore(btn.dataset.pullId, btn.dataset.pullName));
        });
    }

    function openModal() {
        injectStylesAndDom();
        const ov = document.getElementById('fsGDriveOverlay');
        if (ov) ov.classList.add('is-open');
        renderModal();
    }

    function closeModal() {
        document.getElementById('fsGDriveOverlay')?.classList.remove('is-open');
    }

    // ==================== 全站中上置頂同步進度看板（方案 A：柔和防誤觸半透明遮罩） ====================
    const SyncHud = (() => {
        let timerId = null;
        let hideTimeoutId = null;
        let startTs = 0;
        let backdropEl = null;
        let hudEl = null;

        function ensureDom() {
            injectStylesAndDom();
            if (!backdropEl || !document.body.contains(backdropEl)) {
                backdropEl = document.getElementById('fsGDriveSyncBackdrop');
                if (!backdropEl) {
                    backdropEl = document.createElement('div');
                    backdropEl.id = 'fsGDriveSyncBackdrop';
                    document.body.appendChild(backdropEl);
                }
            }
            if (!hudEl || !document.body.contains(hudEl)) {
                hudEl = document.getElementById('fsGDriveSyncHud');
                if (!hudEl) {
                    hudEl = document.createElement('div');
                    hudEl.id = 'fsGDriveSyncHud';
                    hudEl.setAttribute('role', 'status');
                    hudEl.setAttribute('aria-live', 'polite');
                    hudEl.innerHTML = `
                        <div class="fsg-hud-top">
                            <div class="fsg-hud-title-wrap">
                                <span class="fsg-hud-icon" id="fsgHudIcon">⏳</span>
                                <span class="fsg-hud-title" id="fsgHudTitle">雲端同步進行中</span>
                            </div>
                            <div class="fsg-hud-right">
                                <span class="fsg-hud-timer" id="fsgHudTimer">0 秒</span>
                                <button type="button" class="fsg-hud-bg-btn" id="fsgHudBgBtn">切到背景</button>
                            </div>
                        </div>
                        <div class="fsg-hud-warn" id="fsgHudWarn">⚠️ 同步進行中已暫時鎖定畫面操作，完成前請勿關閉分頁</div>
                        <div class="fsg-hud-pills">
                            <span class="fsg-hud-pill" id="fsgHudPillFin">📊 財務資料：待同步</span>
                            <span class="fsg-hud-pill" id="fsgHudPillAvatar">🎭 頭像／立繪：待同步</span>
                            <span class="fsg-hud-pill" id="fsgHudPillWardrobe">👗 立繪衣櫃：待同步</span>
                        </div>
                        <div class="fsg-hud-bar-track"><div class="fsg-hud-bar-fill" id="fsgHudFill"></div></div>
                        <div class="fsg-hud-foot">
                            <span class="fsg-hud-detail" id="fsgHudDetail">正在準備同步…</span>
                            <span class="fsg-hud-pct" id="fsgHudPct">5%</span>
                        </div>`;
                    document.body.appendChild(hudEl);
                    hudEl.querySelector('#fsgHudBgBtn')?.addEventListener('click', () => {
                        if (backdropEl) backdropEl.classList.remove('is-active');
                        const w = hudEl.querySelector('#fsgHudWarn');
                        if (w && !hudEl.classList.contains('is-done') && !hudEl.classList.contains('is-err')) {
                            w.textContent = 'ℹ️ 已切換為背景同步，完成前建議先不要修改資料';
                        }
                        const btn = hudEl.querySelector('#fsgHudBgBtn');
                        if (btn) btn.style.display = 'none';
                    });
                }
            }
        }

        function setPill(elId, prefix, spec) {
            if (!spec || !hudEl) return;
            const el = hudEl.querySelector('#' + elId);
            if (!el) return;
            const [stateCls, label] = spec;
            el.className = 'fsg-hud-pill' + (stateCls && stateCls !== 'idle' ? ' is-' + stateCls : '');
            el.textContent = `${prefix}：${label}`;
        }

        function updateTimer() {
            if (!hudEl) return;
            const sec = Math.max(0, Math.floor((Date.now() - startTs) / 1000));
            const tEl = hudEl.querySelector('#fsgHudTimer');
            if (tEl) tEl.textContent = `已進行 ${sec} 秒`;
        }

        function open(opts = {}) {
            ensureDom();
            if (hideTimeoutId) { clearTimeout(hideTimeoutId); hideTimeoutId = null; }
            if (timerId) { clearInterval(timerId); timerId = null; }
            startTs = Date.now();
            hudEl.classList.remove('is-done', 'is-err');
            hudEl.classList.add('is-open');
            const icon = hudEl.querySelector('#fsgHudIcon');
            if (icon) icon.textContent = '⏳';
            const bgBtn = hudEl.querySelector('#fsgHudBgBtn');
            if (opts.lock) {
                backdropEl.classList.add('is-active');
                if (bgBtn) bgBtn.style.display = '';
            } else {
                backdropEl.classList.remove('is-active');
                if (bgBtn) bgBtn.style.display = 'none';
            }
            update(opts);
            updateTimer();
            timerId = setInterval(updateTimer, 500);
        }

        function update(opts = {}) {
            if (!hudEl || !hudEl.classList.contains('is-open')) return;
            if (opts.title !== undefined) {
                const el = hudEl.querySelector('#fsgHudTitle');
                if (el) el.textContent = opts.title;
            }
            if (opts.warn !== undefined) {
                const el = hudEl.querySelector('#fsgHudWarn');
                if (el) el.textContent = opts.warn;
            }
            if (opts.detail !== undefined) {
                const el = hudEl.querySelector('#fsgHudDetail');
                if (el) el.textContent = opts.detail;
            }
            if (typeof opts.pct === 'number' && isFinite(opts.pct)) {
                const clamped = Math.max(2, Math.min(100, Math.round(opts.pct)));
                const fill = hudEl.querySelector('#fsgHudFill');
                const pct = hudEl.querySelector('#fsgHudPct');
                if (fill) fill.style.width = clamped + '%';
                if (pct) pct.textContent = clamped + '%';
            }
            if (opts.pills) {
                if (opts.pills.fin) setPill('fsgHudPillFin', '📊 財務資料', opts.pills.fin);
                if (opts.pills.avatar) setPill('fsgHudPillAvatar', '🎭 頭像／立繪', opts.pills.avatar);
                if (opts.pills.wardrobe) setPill('fsgHudPillWardrobe', '👗 立繪衣櫃', opts.pills.wardrobe);
            }
        }

        function finish(ok, detailMsg, autoHideMs = 2400) {
            if (!hudEl) return;
            if (timerId) { clearInterval(timerId); timerId = null; }
            updateTimer();
            if (backdropEl) backdropEl.classList.remove('is-active');
            const bgBtn = hudEl.querySelector('#fsgHudBgBtn');
            if (bgBtn) bgBtn.style.display = 'none';
            hudEl.classList.remove('is-done', 'is-err');
            hudEl.classList.add(ok ? 'is-done' : 'is-err');
            const icon = hudEl.querySelector('#fsgHudIcon');
            if (icon) icon.textContent = ok ? '✅' : '❌';
            update({
                pct: ok ? 100 : undefined,
                warn: ok ? '✅ 同步作業已完成，畫面已解除鎖定' : '❌ 同步過程中發生錯誤，畫面已解除鎖定',
                detail: detailMsg || (ok ? '已完成同步' : '同步失敗')
            });
            if (autoHideMs > 0) {
                hideTimeoutId = setTimeout(() => close(), autoHideMs);
            }
        }

        function close() {
            if (timerId) { clearInterval(timerId); timerId = null; }
            if (hideTimeoutId) { clearTimeout(hideTimeoutId); hideTimeoutId = null; }
            if (backdropEl) backdropEl.classList.remove('is-active');
            if (hudEl) hudEl.classList.remove('is-open', 'is-done', 'is-err');
        }

        return { open, update, finish, close };
    })();

    function removeBootBar() {
        document.getElementById('fsGDriveBootBar')?.remove();
    }

    function showBootBar(msg, btnText, btnCls, onAction, autoHideMs = 0) {
        injectStylesAndDom();
        removeBootBar();
        const bar = document.createElement('div');
        bar.id = 'fsGDriveBootBar';
        bar.innerHTML = `<span>${esc(msg)}</span>` +
            (btnText ? `<button type="button" class="fsg-boot-btn ${btnCls || ''}" id="fsgBootActBtn">${esc(btnText)}</button>` : '') +
            `<button type="button" class="fsg-boot-close" id="fsgBootCloseBtn" aria-label="關閉">✕</button>`;
        document.body.appendChild(bar);
        document.getElementById('fsgBootCloseBtn')?.addEventListener('click', removeBootBar);
        if (btnText && typeof onAction === 'function') {
            document.getElementById('fsgBootActBtn')?.addEventListener('click', () => {
                onAction();
            });
        }
        if (autoHideMs > 0) {
            setTimeout(() => {
                if (document.getElementById('fsGDriveBootBar') === bar) removeBootBar();
            }, autoHideMs);
        }
    }

    function parseIsoMs(iso) {
        const t = Date.parse(iso || '');
        return isFinite(t) ? t : 0;
    }

    async function runBootAutoPullCheck(interactive = false) {
        if (isBusy) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        if (!getClientId()) return;

        // 檢查本分頁 session 是否已有尚未過期的 Google Token
        if (!accessToken || Date.now() >= tokenExpiresAt - 60000) {
            loadSessionToken();
        }
        const hasValidSessionToken = !!(accessToken && Date.now() < tokenExpiresAt - 60000);

        // ★ 關鍵修正：Google GIS 的 prompt:'none' 在桌面 Chrome 仍會強制彈出一個空白視窗，
        //   且多帳號環境必失敗再要求二次登入；因此無有效 Token 時不發送背景靜默彈窗，
        //   直接顯示頂部一鍵提示列，讓使用者點一下就「只彈一次」完成登入與檢查！
        if (!interactive && !hasValidSessionToken) {
            showBootBar(
                '☁️ 已啟用啟動同步・點一下連線 Google Drive 檢查最新資料',
                '⚡ 立即同步檢查',
                '',
                () => runBootAutoPullCheck(true),
                0
            );
            return;
        }

        isBusy = true;
        try {
            if (interactive) {
                showBootBar('☁️ 正在連線 Google Drive 檢查最新雲端資料…', '', '', null, 0);
            }
            await ensureAccessToken(interactive);
            await listCloudBackups();

            // 先同時比對「外觀／立繪衣櫃」與「財務加密備份」兩邊時間戳，合併成單一流程與單一進度看板
            const localMediaMs = parseIsoMs(getLastMediaSyncIso());
            const cloudWardrobeMs = parseIsoMs(cachedMediaFiles.wardrobeManifest && cachedMediaFiles.wardrobeManifest.modifiedTime);
            const cloudCfgMs = parseIsoMs(cachedMediaFiles.cfgFile && cachedMediaFiles.cfgFile.modifiedTime);
            const cloudMediaLatestMs = Math.max(cloudWardrobeMs, cloudCfgMs);
            const hasNewerMedia = !!(isAutoMediaEnabled() && cloudMediaLatestMs > localMediaMs + 4000);

            const latestBackup = cachedFileList && cachedFileList[0] ? cachedFileList[0] : null;
            const lastSync = getLastSyncInfo();
            const localFinMs = parseIsoMs(lastSync && lastSync.at);
            const cloudFinMs = parseIsoMs(latestBackup && latestBackup.modifiedTime);
            const hasNewerFin = !!(latestBackup && cloudFinMs > localFinMs + 5000);

            // 情況 1：雲端有較新的財務備份（不論外觀是否也更新）→ 只按一次、只開一次合併進度看板
            if (hasNewerFin) {
                isBusy = false;
                const barMsg = hasNewerMedia
                    ? `☁️ 雲端有較新的財務備份與外觀更新（${formatTime(latestBackup.modifiedTime)}）`
                    : `☁️ 雲端有較新的加密備份（${formatTime(latestBackup.modifiedTime)}）`;
                const btnLabel = hasNewerMedia ? '⬇️ 一鍵同步全部並解密' : '⬇️ 立即拉取並解密還原';
                showBootBar(
                    barMsg,
                    btnLabel,
                    'is-blue',
                    () => {
                        removeBootBar();
                        handlePullAndRestore(latestBackup.id, latestBackup.name, { skipMedia: !hasNewerMedia });
                    },
                    0
                );
                return;
            }

            // 情況 2：財務已是最新，僅外觀／衣櫃有更新 → 直接跑單一次進度看板完成增量同步（免密碼）
            if (hasNewerMedia) {
                removeBootBar();
                SyncHud.open({
                    title: '偵測到雲端外觀更新，正在自動同步',
                    lock: true,
                    warn: '⚠️ 正在增量同步頭像與立繪衣櫃，已暫時鎖定畫面避免誤觸',
                    pct: 10,
                    detail: '正在讀取雲端外觀與立繪衣櫃清單…',
                    pills: { fin: ['done', '已是最新'], avatar: ['active', '比對中'], wardrobe: ['idle', '待比對'] }
                });
                let mediaUpdated = false;
                try {
                    const mRes = await syncPullMediaCore_(true, { basePct: 12, endPct: 95 });
                    if (mRes && !mRes.missing) mediaUpdated = true;
                    setStatus('✅ 已自動完成雲端立繪衣櫃與外觀增量同步', 'ok');
                    SyncHud.finish(true, '立繪衣櫃與外觀已同步至最新', 1800);
                } catch (mErr) {
                    console.warn('[GDriveSync] Boot media auto-pull skipped:', mErr);
                    SyncHud.finish(false, '外觀自動同步略過', 2200);
                }
                isBusy = false;
                if (mediaUpdated) {
                    showBootBar('✅ 已自動從雲端同步最新立繪衣櫃與外觀設定', '', '', null, 3400);
                }
                return;
            }

            // 情況 3：財務與外觀皆已是最新
            isBusy = false;
            if (interactive) {
                showBootBar('✅ 雲端同步檢查完成：本機資料與立繪衣櫃皆已是最新狀態', '', '', null, 3200);
            }
        } catch (err) {
            isBusy = false;
            if (!interactive) {
                // Token 過期或平板瀏覽器限制靜默彈窗：顯示輕量一鍵同步列（點擊即滿足手勢授權）
                showBootBar(
                    '☁️ 已啟用啟動同步・點一下連線 Google Drive 檢查最新資料',
                    '⚡ 立即同步檢查',
                    '',
                    () => runBootAutoPullCheck(true),
                    0
                );
            } else {
                showBootBar('❌ 雲端同步檢查失敗：' + (err && err.message ? err.message : '請稍後重試'), '開啟同步視窗', 'is-blue', () => {
                    removeBootBar();
                    openModal();
                }, 7000);
            }
        }
    }

    function scheduleBootAutoPullCheck() {
        if (_bootSyncTriggered) return;
        if (!isAutoPullOnLoginEnabled()) return;
        if (!getClientId()) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

        let attempts = 0;
        const timer = setInterval(() => {
            attempts++;
            const unlocked = (typeof window.isSessionVerifiedUnlocked === 'function')
                ? window.isSessionVerifiedUnlocked()
                : true;
            if (unlocked) {
                clearInterval(timer);
                if (_bootSyncTriggered) return;
                _bootSyncTriggered = true;
                setTimeout(() => runBootAutoPullCheck(false), 900);
            } else if (attempts >= 120) {
                clearInterval(timer);
            }
        }, 500);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', scheduleBootAutoPullCheck);
    } else {
        setTimeout(scheduleBootAutoPullCheck, 300);
    }

    function clearSessionAuth() {
        clearSessionToken();
        cachedFolderId = null;
        cachedFileList = [];
        cachedMediaFiles = {};
    }

    async function quickRestoreLogin(opts = {}) {
        if (isBusy) return;
        if (typeof window.startBackupLoginWithFile !== 'function') {
            alert('系統還原介面尚未就緒，請重新整理頁面後再試。');
            return;
        }
        const tempMode = !!opts.tempMode;
        isBusy = true;
        try {
            // 臨時模式下強制讓訪客選擇自己的 Google 帳號，不沿用機主的 sessionToken 或 hint
            if (tempMode) {
                clearSessionAuth();
            }
            SyncHud.open({
                title: tempMode ? '正在連線您的 Google Drive（臨時模式）' : '正在連線 Google Drive 還原最新備份',
                lock: true,
                warn: tempMode
                    ? '🛡️ 臨時模式僅下載財務加密檔，不覆蓋此電腦原本的立繪與外觀設定'
                    : '☁️ 正在讀取雲端最新加密備份與外觀設定，完成前請勿關閉視窗',
                pct: 12,
                detail: '正在開啟 Google 帳號授權視窗…',
                pills: {
                    fin: ['active', '連線中'],
                    avatar: tempMode ? ['skip', '臨時略過'] : ['idle', '待同步'],
                    wardrobe: tempMode ? ['skip', '臨時略過'] : ['idle', '待同步']
                }
            });

            if (tempMode) {
                // 臨時訪客強制帶 prompt:'select_account'，避免誤用到機主在瀏覽器裡的帳號
                const clientId = getClientId();
                if (!clientId) throw new Error('尚未設定 Google OAuth Client ID');
                await loadGisScript();
                await new Promise((resolve, reject) => {
                    try {
                        const tc = window.google.accounts.oauth2.initTokenClient({
                            client_id: clientId,
                            scope: DRIVE_SCOPE,
                            callback: (resp) => {
                                if (resp && resp.access_token) {
                                    accessToken = resp.access_token;
                                    tokenExpiresAt = Date.now() + ((Number(resp.expires_in) || 3500) * 1000);
                                    saveSessionToken(accessToken, tokenExpiresAt);
                                    resolve(accessToken);
                                } else {
                                    reject(new Error((resp && resp.error_description) || (resp && resp.error) || 'Google 授權未完成'));
                                }
                            },
                            error_callback: (err) => {
                                reject(new Error((err && err.message) || 'Google 登入視窗已取消或被瀏覽器封鎖'));
                            }
                        });
                        tc.requestAccessToken({ prompt: 'select_account' });
                    } catch (e) {
                        reject(e);
                    }
                });
            } else {
                await ensureAccessToken(true);
            }

            SyncHud.update({ pct: 26, detail: `正在搜尋雲端「${BACKUP_FOLDER_NAME}」資料夾的最新加密備份…` });
            await listCloudBackups();

            const latest = cachedFileList && cachedFileList[0] ? cachedFileList[0] : null;
            if (!latest) {
                isBusy = false;
                SyncHud.finish(false, `找不到雲端備份檔（${BACKUP_FOLDER_NAME} 為空）`, 3200);
                if (typeof window.showNotice === 'function') {
                    await window.showNotice(
                        `在您的 Google Drive「${BACKUP_FOLDER_NAME}」資料夾中尚未找到任何加密備份檔。\n\n請先在原裝置進入系統 → 開啟「雲端同步」→ 執行一次「推送最新加密備份至雲端」，之後即可於任意裝置一鍵還原登入。`,
                        '尚無雲端備份檔',
                        'info'
                    );
                }
                return;
            }

            SyncHud.update({ pct: 45, detail: `正在下載最新加密備份「${latest.name}」…` });
            const jsonText = await downloadFileText(latest.id);

            const shouldPullMedia = !tempMode && isAutoMediaEnabled() &&
                !!(window.FlowSystemAvatarLive && typeof window.FlowSystemAvatarLive.importMediaSyncBundle === 'function');
            SyncHud.update({
                pct: shouldPullMedia ? 58 : 92,
                detail: shouldPullMedia ? '財務密文下載完成，正在同步頭像與立繪衣櫃…' : '財務密文下載完成，即將開啟密碼解密…',
                pills: { fin: ['done', '已下載'] }
            });
            if (shouldPullMedia) {
                try {
                    await syncPullMediaCore_(true, { basePct: 58, endPct: 95 });
                } catch (_) {}
            }

            const blobFile = new File([jsonText], latest.name, { type: 'application/json' });
            if (!tempMode) {
                setLastSyncInfo('雲端換機登入', latest.name);
            }
            isBusy = false;
            SyncHud.finish(true, '✅ 下載完成，請輸入原備份密碼解密登入…', 0);
            await new Promise((r) => setTimeout(r, 500));
            SyncHud.close();
            window.startBackupLoginWithFile(blobFile, tempMode);
        } catch (err) {
            isBusy = false;
            SyncHud.finish(false, '雲端登入取消或失敗：' + (err && err.message ? err.message : err), 3200);
        }
    }

    async function readBackupFolderJson(filename) {
        const cleanName = String(filename || '').trim();
        if (!cleanName) throw new Error('請指定要讀取的雲端檔名');
        await ensureAccessToken(true);
        const folderId = await findOrCreateBackupFolder();
        const escaped = cleanName.replace(/'/g, "\\'");
        const q = encodeURIComponent(`'${folderId}' in parents and name='${escaped}' and trashed=false`);
        const res = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&fields=files(id,name,size,modifiedTime)&pageSize=5`);
        const data = await res.json();
        const file = (data && Array.isArray(data.files) && data.files[0]) ? data.files[0] : null;
        if (!file) {
            return { found: false, folderName: BACKUP_FOLDER_NAME, filename: cleanName, data: null };
        }
        const text = await downloadFileText(file.id);
        let parsed = null;
        try {
            parsed = JSON.parse(text);
        } catch (e) {
            throw new Error(`檔案 ${cleanName} 不是合法的 JSON 格式`);
        }
        return { found: true, file, data: parsed };
    }

    window.FlowGDriveSync = { openModal, closeModal, runBootAutoPullCheck, quickRestoreLogin, clearSessionAuth, readBackupFolderJson };
    window.openGDriveSyncModal = openModal;
})();