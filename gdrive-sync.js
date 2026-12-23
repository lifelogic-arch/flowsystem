/* FlowSystem Personal Google Drive E2EE Cloud Sync Module (v7.4)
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

    let gisLoaded = false;
    let gisLoadingPromise = null;
    let tokenClient = null;
    let accessToken = null;
    let tokenExpiresAt = 0;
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
        accessToken = null;
        tokenExpiresAt = 0;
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
        if (accessToken && Date.now() < tokenExpiresAt - 60000) {
            return accessToken;
        }
        const clientId = getClientId();
        if (!clientId) {
            throw new Error('尚未設定 Google OAuth Client ID，請先展開下方「⚙️ OAuth Client ID 設定」填入。');
        }
        await loadGisScript();
        return new Promise((resolve, reject) => {
            try {
                tokenClient = window.google.accounts.oauth2.initTokenClient({
                    client_id: clientId,
                    scope: DRIVE_SCOPE,
                    callback: (resp) => {
                        if (resp && resp.access_token) {
                            accessToken = resp.access_token;
                            tokenExpiresAt = Date.now() + ((Number(resp.expires_in) || 3500) * 1000);
                            resolve(accessToken);
                        } else {
                            reject(new Error((resp && resp.error_description) || (resp && resp.error) || 'Google 授權未完成'));
                        }
                    },
                    error_callback: (err) => {
                        reject(new Error((err && err.message) || 'Google 登入視窗已取消或被瀏覽器封鎖'));
                    }
                });
                tokenClient.requestAccessToken({ prompt: interactive ? '' : 'none' });
            } catch (e) {
                reject(e);
            }
        });
    }

    async function driveFetch(url, options = {}) {
        const token = await ensureAccessToken(true);
        const headers = Object.assign({ Authorization: 'Bearer ' + token }, options.headers || {});
        const res = await fetch(url, Object.assign({}, options, { headers }));
        if (res.status === 401) {
            accessToken = null;
            tokenExpiresAt = 0;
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
        const q = encodeURIComponent(`'${folderId}' in parents and trashed=false and mimeType='application/json'`);
        const res = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&fields=files(id,name,size,modifiedTime)&pageSize=20`);
        const data = await res.json();
        cachedFileList = (data && Array.isArray(data.files)) ? data.files : [];
        return cachedFileList;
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
            await ensureAccessToken(true);
            const cloudName = `Personal_LifeStyle_[${pack.clientName}]_CloudSync_Encrypted.json`;
            const jsonText = JSON.stringify(pack.encryptedPayload, null, 2);
            await uploadEncryptedFile(cloudName, jsonText);
            if (typeof window.__FlowSystemCloudBridge.markBackupCompleted === 'function') {
                await window.__FlowSystemCloudBridge.markBackupCompleted(pack.fallbackRead);
            }
            setLastSyncInfo('推送上傳', cloudName);
            await listCloudBackups();
            isBusy = false;
            setStatus(`✅ 已完成端對端加密推送！檔案「${cloudName}」已安全存入你的 Google Drive／${BACKUP_FOLDER_NAME}。`, 'ok');
        } catch (err) {
            isBusy = false;
            setStatus('❌ 推送失敗：' + (err.message || err), 'err');
        }
    }

    async function handlePullAndRestore(fileId, fileName) {
        if (isBusy) return;
        if (typeof window.importAnyBackup !== 'function') {
            setStatus('❌ 找不到系統還原函式，請重新整理頁面後再試。', 'err');
            return;
        }
        isBusy = true;
        setStatus(`正在從你的 Google Drive 下載加密檔「${fileName}」…`, 'info');
        try {
            const jsonText = await downloadFileText(fileId);
            const blobFile = new File([jsonText], fileName, { type: 'application/json' });
            setLastSyncInfo('拉取還原', fileName);
            isBusy = false;
            closeModal();
            // 交回系統原生解密匯入流程（輸入你的備份密碼即解密還原）
            await window.importAnyBackup({ target: { files: [blobFile], value: '' } });
        } catch (err) {
            isBusy = false;
            setStatus('❌ 下載失敗：' + (err.message || err), 'err');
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

    window.FlowGDriveSync = { openModal, closeModal };
    window.openGDriveSyncModal = openModal;
})();