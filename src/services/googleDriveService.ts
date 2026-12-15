// v10.3: log chẩn đoán chỉ in khi bật meditrans_debug
import { dlog } from '../utils/dlog';
/**
 * Google Drive Service
 * Manages Google Drive OAuth tokens, uploading files to Drive, 
 * listing Drive files (Picker API/custom browser), and fetching file content for PDF rendering.
 */

import { initializeApp, getApps } from 'firebase/app';
import {
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  initializeAuth,
  getAuth,
  inMemoryPersistence,
  browserPopupRedirectResolver,
  type Auth,
} from 'firebase/auth';
import { auth, firebaseConfig } from '../firebase';
import { getFileBufferCache, saveFileBufferCache } from './storageService';

const DRIVE_TOKEN_STORAGE_KEY = 'google_drive_oauth_token';
const DRIVE_TOKEN_EXP_STORAGE_KEY = 'google_drive_oauth_token_exp';
const DRIVE_HELPER_APP_NAME = 'drive-oauth-helper';

// Cache token in memory
let cachedToken: string | null = null;
let tokenExpiresAt: number = 0;

// Cache MedTran folder ID in RAM and localStorage
let cachedMedTranFolderId: string | null = null;

function getDriveHelperAuth(): Auth {
  const existingApp = getApps().find((a) => a.name === DRIVE_HELPER_APP_NAME);
  const helperApp = existingApp || initializeApp(firebaseConfig, DRIVE_HELPER_APP_NAME);
  try {
    return initializeAuth(helperApp, {
      persistence: inMemoryPersistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(helperApp);
  }
}

export function clearGoogleOAuthToken() {
  cachedToken = null;
  tokenExpiresAt = 0;
  try {
    sessionStorage.removeItem(DRIVE_TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(DRIVE_TOKEN_EXP_STORAGE_KEY);
  } catch {}
}

export function getUserFolderStorageKey(): string {
  const user = auth.currentUser;
  return user ? `meditrans_folder_id_${user.uid}` : 'meditrans_folder_id';
}

export function clearCachedMedTranFolderId() {
  cachedMedTranFolderId = null;
  try {
    localStorage.removeItem('meditrans_folder_id');
    const user = auth.currentUser;
    if (user) {
      localStorage.removeItem(`meditrans_folder_id_${user.uid}`);
    }
  } catch {}
}

function formatDriveAuthError(error: any): string {
  const code = String(error?.code || '');
  const hostname = typeof window !== 'undefined' ? window.location.hostname : 'tên miền hiện tại';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Cửa sổ đăng nhập Google đã bị đóng trước khi hoàn tất. Vui lòng thử lại.';
    case 'auth/popup-blocked':
      return 'Trình duyệt đang chặn cửa sổ bật lên (popup). Vui lòng cho phép popup cho trang web này rồi thử lại.';
    case 'auth/unauthorized-domain':
      return `Tên miền "${hostname}" chưa được thêm vào Authorized domains trên Firebase Console (Authentication → Settings → Authorized domains).`;
    case 'auth/user-cancelled':
      return 'Bạn chưa cấp quyền truy cập Google Drive cho ứng dụng.';
    case 'auth/operation-not-allowed':
      return 'Phương thức đăng nhập Google chưa được bật trong Firebase Authentication.';
    case 'auth/network-request-failed':
    case 'auth/internal-error':
      return 'Không thể mở khung xác thực Google (vui lòng kiểm tra mạng, trình chặn quảng cáo hoặc thử tải lại trang).';
    default:
      return error?.message || 'Không thể lấy mã truy cập Google Drive.';
  }
}

/**
 * Connect to Google Drive via Firebase GoogleAuthProvider popup.
 * When an active Firebase user session already exists, uses an isolated in-memory
 * secondary Auth instance so any Google Drive account can be authorized without
 * triggering provider-already-linked, credential-already-in-use, or user-mismatch,
 * and without altering the signed-in user's UID or Firestore session.
 */
const DRIVE_CONNECTED_FLAG = 'medtran_drive_connected';
export async function connectGoogleDrive(): Promise<string> {
  const provider = new GoogleAuthProvider();
  // Chỉ xin quyền drive.file (không nhạy cảm): web chỉ thấy tệp do chính nó tạo
  // hoặc tệp người dùng tự chọn qua Google Picker. KHÔNG xin drive.readonly (quyền "restricted").
  provider.addScope('https://www.googleapis.com/auth/drive.file');
  // v11.12.5: KHÔNG dùng include_granted_scopes — tham số này gộp cả các quyền đã cấp trước đây
  // (vd. drive.readonly của bản cũ) vào yêu cầu, khiến Google hiện màn hình "chưa xác minh ứng dụng".
  // v12.10: lần đầu hiện màn hình đồng ý của Google; đã từng kết nối trên máy này thì chỉ chọn tài khoản (nhanh hơn)
  let connectedBefore = false;
  try { connectedBefore = localStorage.getItem(DRIVE_CONNECTED_FLAG) === '1'; } catch {}
  provider.setCustomParameters(connectedBefore ? {} : { prompt: 'consent' });

  const activeUser = auth.currentUser;

  try {
    let token: string | undefined;

    if (activeUser) {
      dlog(`[GoogleDriveService] Obtaining Drive access token for active user: ${activeUser.email} (UID: ${activeUser.uid})`);
      const helperAuth = getDriveHelperAuth();
      const result = await signInWithPopup(helperAuth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      token = credential?.accessToken;
      await signOut(helperAuth).catch(() => {});
    } else {
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      token = credential?.accessToken;
    }

    if (!token) {
      throw new Error('Google chưa trả về mã truy cập Drive. Vui lòng tích chọn đầy đủ quyền Google Drive trong cửa sổ xác nhận rồi thử lại.');
    }

    setGoogleOAuthToken(token);
    try { localStorage.setItem(DRIVE_CONNECTED_FLAG, '1'); } catch {}
    return token;
  } catch (error: any) {
    console.error('[GoogleDriveService] OAuth Popup error:', error?.code || '', error);
    const credToken = GoogleAuthProvider.credentialFromError(error)?.accessToken;
    if (credToken) {
      setGoogleOAuthToken(credToken);
      return credToken;
    }
    throw new Error(formatDriveAuthError(error));
  }
}

/** v12.10: đã có quyền Drive còn hạn trong phiên này chưa (không mở cửa sổ Google) */
export async function hasDriveAccess(): Promise<boolean> {
  try { return !!(await getGoogleOAuthToken(false)); } catch { return false; }
}

/**
 * Obtain Google OAuth Access Token
 */
export async function getGoogleOAuthToken(forceInteractive = false): Promise<string> {
  if (forceInteractive) {
    return await connectGoogleDrive();
  }

  // Return cached token if valid
  if (cachedToken && Date.now() < tokenExpiresAt - 60000) {
    return cachedToken;
  }

  // Check sessionStorage with saved expiry
  try {
    const savedToken = sessionStorage.getItem(DRIVE_TOKEN_STORAGE_KEY);
    const savedExpRaw = sessionStorage.getItem(DRIVE_TOKEN_EXP_STORAGE_KEY);
    const savedExp = savedExpRaw ? Number(savedExpRaw) : 0;
    if (savedToken && (!savedExp || Date.now() < savedExp - 60000)) {
      cachedToken = savedToken;
      tokenExpiresAt = savedExp || (Date.now() + 55 * 60 * 1000);
      return savedToken;
    }
    if (savedToken && savedExp && Date.now() >= savedExp - 60000) {
      clearGoogleOAuthToken();
    }
  } catch {}

  // Check AI Studio Platform helper if available
  if (typeof window !== 'undefined' && (window as any).aistudio?.getOAuthToken) {
    try {
      const result = await (window as any).aistudio.getOAuthToken('google');
      if (result) {
        const token = typeof result === 'string' ? result : result.token || result.access_token;
        if (token) {
          setGoogleOAuthToken(token);
          return token;
        }
      }
    } catch (e) {
      console.warn('[GoogleDriveService] AI Studio getOAuthToken error:', e);
    }
  }

  // Fallback: Prompt user to connect
  throw new Error("CHUA_KET_NOI_DRIVE");
}

export function setGoogleOAuthToken(token: string) {
  cachedToken = token;
  tokenExpiresAt = Date.now() + 55 * 60 * 1000;
  try {
    sessionStorage.setItem(DRIVE_TOKEN_STORAGE_KEY, token);
    sessionStorage.setItem(DRIVE_TOKEN_EXP_STORAGE_KEY, String(tokenExpiresAt));
  } catch {}
}

export interface DriveFileMetadata {
  id: string;
  name: string;
  mimeType: string;
  size?: number;
  webViewLink?: string;
  createdTime?: string;
  iconLink?: string;
}

/**
 * Get or create the "MedTran" folder on Google Drive.
 * Caches folder ID in RAM and user-scoped localStorage to eliminate unnecessary search queries,
 * and validates folder accessibility against Google Drive API.
 */
/** Tên thư mục trên Google Drive của người dùng */
export const DRIVE_FOLDER_NAME = 'MedTran';
// Các tên cũ trước khi đổi thương hiệu: tự nhận ra và đổi tên thành DRIVE_FOLDER_NAME
const LEGACY_DRIVE_FOLDER_NAMES = ['MediTran', 'MediTrans' + ' AI'];
const DRIVE_FOLDER_NAMES_QUERY = [DRIVE_FOLDER_NAME, ...LEGACY_DRIVE_FOLDER_NAMES].map(n => `name='${n}'`).join(' or ');

export async function getOrCreateMedTranFolder(token?: string): Promise<string> {
  const authToken = token || await getGoogleOAuthToken();
  const folderKey = getUserFolderStorageKey();

  // Helper to verify if a folder ID is valid, accessible, and not in trash
  const verifyFolder = async (folderId: string): Promise<boolean> => {
    try {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,trashed`, {
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        return data && !data.trashed;
      }
    } catch (e) {
      console.warn('[GoogleDriveService] Verify folder check failed:', e);
    }
    return false;
  };

  // 1. Check RAM memory cache
  if (cachedMedTranFolderId) {
    const isValid = await verifyFolder(cachedMedTranFolderId);
    if (isValid) {
      return cachedMedTranFolderId;
    }
    cachedMedTranFolderId = null;
  }

  // 2. Check localStorage with user-scoped key
  try {
    const savedFolderId = localStorage.getItem(folderKey) || localStorage.getItem('meditrans_folder_id');
    if (savedFolderId) {
      const isValid = await verifyFolder(savedFolderId);
      if (isValid) {
        cachedMedTranFolderId = savedFolderId;
        try { localStorage.setItem(folderKey, savedFolderId); } catch {}
        return savedFolderId;
      } else {
        clearCachedMedTranFolderId();
      }
    }
  } catch {}

  const folderName = DRIVE_FOLDER_NAME;

  // 3. Tìm thư mục "MedTran" (hoặc thư mục cũ "MedTran"/"MedTran AI" từ trước khi đổi tên → tự đổi tên cho đồng bộ)
  const q = `mimeType='application/vnd.google-apps.folder' and (${DRIVE_FOLDER_NAMES_QUERY}) and trashed=false`;
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`;

  try {
    const searchRes = await fetch(searchUrl, {
      headers: { 'Authorization': `Bearer ${authToken}` }
    });

    if (searchRes.ok) {
      const data = await searchRes.json();
      if (data.files && data.files.length > 0) {
        const hit = data.files.find((f: any) => f.name === DRIVE_FOLDER_NAME) || data.files[0];
        const folderId = hit.id;
        if (hit.name !== DRIVE_FOLDER_NAME) {
          // Thư mục cũ do web tạo → đổi tên thành "MedTran" (lỗi thì bỏ qua, vẫn dùng được)
          fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${authToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: DRIVE_FOLDER_NAME, description: 'Thư mục chứa tài liệu dịch thuật của MedTran' })
          }).catch(() => {});
        }
        cachedMedTranFolderId = folderId;
        try {
          localStorage.setItem(folderKey, folderId);
        } catch {}
        return folderId;
      }
    } else if (searchRes.status === 401) {
      clearGoogleOAuthToken();
      throw new Error("Phiên kết nối Google Drive đã hết hạn. Vui lòng kết nối lại.");
    } else if (searchRes.status === 403) {
      clearGoogleOAuthToken();
      throw new Error("Tài khoản chưa được cấp quyền truy cập Google Drive. Vui lòng bấm 'Cấp quyền lại' và tích chọn các quyền Google Drive.");
    }
  } catch (err: any) {
    if (err.message?.includes("Phiên kết nối") || err.message?.includes("chưa được cấp quyền")) throw err;
    console.warn('[GoogleDriveService] Error searching folder:', err);
  }

  // 4. Folder does not exist, create it
  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${authToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      description: 'Thư mục chứa tài liệu dịch thuật của MedTran'
    })
  });

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    console.error('[GoogleDriveService] Failed to create folder:', createRes.status, errText);
    if (createRes.status === 401) {
      clearGoogleOAuthToken();
      throw new Error("Phiên kết nối Google Drive đã hết hạn. Vui lòng kết nối lại.");
    }
    if (createRes.status === 403) {
      clearGoogleOAuthToken();
      throw new Error("Tài khoản chưa được cấp quyền tạo thư mục trên Google Drive. Vui lòng bấm 'Cấp quyền lại' và tích chọn quyền Google Drive.");
    }
    throw new Error('Không thể tạo thư mục "MedTran" trên Google Drive');
  }

  const folderData = await createRes.json();
  const newFolderId = folderData.id;
  cachedMedTranFolderId = newFolderId;
  try {
    localStorage.setItem(folderKey, newFolderId);
  } catch (e) {}
  return newFolderId;
}

/**
 * Upload a file to Google Drive using multipart upload into "MedTran" folder.
 * Automatically handles token prompts and folder ID invalidation & retries.
 */
export async function uploadFileToDrive(
  file: File,
  folderName = DRIVE_FOLDER_NAME
): Promise<DriveFileMetadata> {
  let token: string;
  try {
    token = await getGoogleOAuthToken();
  } catch (err: any) {
    if (err.message === "CHUA_KET_NOI_DRIVE") {
      token = await getGoogleOAuthToken(true);
    } else {
      throw err;
    }
  }

  const performUpload = async (authToken: string, retryCount = 0): Promise<DriveFileMetadata> => {
    // Get or create MedTran folder ID on Drive
    const folderId = await getOrCreateMedTranFolder(authToken);

    // Create boundary for multipart upload
    const boundary = 'foo_bar_baz_' + Math.random().toString(36).substring(2);
    const delimiter = "\r\n--" + boundary + "\r\n";
    const close_delim = "\r\n--" + boundary + "--";

    const metadata = {
      name: file.name,
      mimeType: file.type || 'application/pdf',
      description: 'Uploaded via MedTran Medical Translator',
      parents: [folderId]
    };

    const fileBuffer = await file.arrayBuffer();

    const headerBytes = new TextEncoder().encode(
      delimiter +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(metadata) +
      delimiter +
      'Content-Type: ' + (file.type || 'application/pdf') + '\r\n\r\n'
    );
    const fileBytes = new Uint8Array(fileBuffer);
    const footerBytes = new TextEncoder().encode(close_delim);

    const totalLength = headerBytes.length + fileBytes.length + footerBytes.length;
    const multipartResponseBody = new Uint8Array(totalLength);
    multipartResponseBody.set(headerBytes, 0);
    multipartResponseBody.set(fileBytes, headerBytes.length);
    multipartResponseBody.set(footerBytes, headerBytes.length + fileBytes.length);

    const response = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink',
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${authToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`
        },
        body: multipartResponseBody
      }
    );

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      console.error('[GoogleDriveService] Upload failed:', response.status, errorText);

      // Token expired (401)
      if (response.status === 401) {
        clearGoogleOAuthToken();
        if (retryCount === 0) {
          dlog('[GoogleDriveService] Token expired, requesting interactive auth...');
          const newToken = await getGoogleOAuthToken(true);
          return performUpload(newToken, 1);
        }
        throw new Error("Phiên đăng nhập Google hết hạn. Vui lòng kết nối lại Google Drive.");
      }

      // Folder invalid/forbidden (404/403)
      if ((response.status === 404 || response.status === 403) && retryCount === 0) {
        console.warn('[GoogleDriveService] Parent folder invalid/forbidden, resetting folder ID and retrying...');
        clearCachedMedTranFolderId();
        return performUpload(authToken, 1);
      }

      throw new Error(`Tải lên Google Drive thất bại (${response.status})`);
    }

    const result = await response.json();
    return {
      id: result.id,
      name: result.name || file.name,
      mimeType: result.mimeType || file.type,
      size: result.size ? parseInt(result.size) : file.size,
      webViewLink: result.webViewLink
    };
  };

  return performUpload(token);
}

/**
 * Download file binary from Google Drive as ArrayBuffer for PDF.js.
 * Features:
 * 1. Multi-Layer Smart Cache (RAM Memory Cache + IndexedDB): Instantaneous re-opening (0 - 10ms).
 * 2. Dual-Channel Racing (Google CDN Direct vs Server Streaming Proxy /api/drive/download):
 *    Fires both streams simultaneously, picks the fastest channel, and aborts the loser stream.
 */
async function downloadDriveFileRaw(fileId: string): Promise<ArrayBuffer> {
  // Step 1: Check Multi-Layer Smart Cache (RAM + IndexedDB)
  const cachedBuffer = await getFileBufferCache(fileId);
  if (cachedBuffer && cachedBuffer.byteLength > 0) {
    dlog(`[MedTran] Instantaneous load from Multi-Layer Cache for file ${fileId} (<10ms)`);
    return cachedBuffer;
  }

  // Step 2: Dual-Channel Racing (Google CDN Direct vs Server Streaming Proxy)
  const token = await getGoogleOAuthToken();
  const controllerA = new AbortController();
  const controllerB = new AbortController();

  const directFetch = async (): Promise<ArrayBuffer> => {
    const directUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
    const res = await fetch(directUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controllerA.signal
    });
    if (!res.ok) {
      if (res.status === 401) clearGoogleOAuthToken();
      throw new Error(`Google CDN direct fetch failed with status ${res.status}`);
    }
    const buf = await res.arrayBuffer();
    if (!buf || buf.byteLength === 0) throw new Error("Google CDN direct fetch returned empty body");
    return buf;
  };

  const proxyFetch = async (): Promise<ArrayBuffer> => {
    // v10.3: proxy yêu cầu Firebase ID token (Authorization) + OAuth token Google ở header riêng (X-Google-Token)
    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!idToken) throw new Error('Server streaming proxy: chưa đăng nhập Firebase');
    const proxyUrl = `/api/drive/download?fileId=${encodeURIComponent(fileId)}`;
    const res = await fetch(proxyUrl, {
      headers: { Authorization: `Bearer ${idToken}`, 'X-Google-Token': token },
      signal: controllerB.signal
    });
    if (!res.ok) {
      // v10.3: chỉ xoá token Google khi máy chủ báo lỗi token Google (không phải lỗi token Firebase)
      if (res.status === 401) {
        const body = await res.json().catch(() => null);
        if (body?.code === 'AUTH_GOOGLE') clearGoogleOAuthToken();
      }
      throw new Error(`Server streaming proxy fetch failed with status ${res.status}`);
    }
    const buf = await res.arrayBuffer();
    if (!buf || buf.byteLength === 0) throw new Error("Server streaming proxy fetch returned empty body");
    return buf;
  };

  const startTime = Date.now();

  try {
    const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      let settledCount = 0;
      let errors: any[] = [];
      let isDone = false;

      // Channel A: Google CDN Direct
      directFetch().then(
        (buf) => {
          if (!isDone) {
            isDone = true;
            controllerB.abort(); // Cancel loser channel
            const elapsed = Date.now() - startTime;
            dlog(`[Dual-Channel Racing] Channel A (Google CDN Direct) WON in ${elapsed}ms for file ${fileId}`);
            resolve(buf);
          }
        },
        (err) => {
          if (err.name !== 'AbortError') {
            console.warn('[Dual-Channel Racing] Channel A error:', err.message || err);
          }
          settledCount++;
          errors.push(err);
          if (settledCount === 2 && !isDone) {
            reject(new Error(`Tải tệp từ Google Drive thất bại ở cả 2 đường truyền: ${errors.map(e => e.message).join('; ')}`));
          }
        }
      );

      // Channel B: Server Streaming Proxy
      proxyFetch().then(
        (buf) => {
          if (!isDone) {
            isDone = true;
            controllerA.abort(); // Cancel loser channel
            const elapsed = Date.now() - startTime;
            dlog(`[Dual-Channel Racing] Channel B (Server Streaming Proxy) WON in ${elapsed}ms for file ${fileId}`);
            resolve(buf);
          }
        },
        (err) => {
          if (err.name !== 'AbortError') {
            console.warn('[Dual-Channel Racing] Channel B error:', err.message || err);
          }
          settledCount++;
          errors.push(err);
          if (settledCount === 2 && !isDone) {
            reject(new Error(`Tải tệp từ Google Drive thất bại ở cả 2 đường truyền: ${errors.map(e => e.message).join('; ')}`));
          }
        }
      );
    });

    // Step 3: Save arrayBuffer to Multi-Layer Smart Cache
    saveFileBufferCache(fileId, arrayBuffer);

    return arrayBuffer;
  } catch (error: any) {
    console.error(`[MedTran] Error in Dual-Channel Racing for file ${fileId}:`, error);
    throw error;
  }
}

/**
 * List PDF files strictly inside the user's "MedTran" Google Drive folder
 */
export async function listUserDriveFiles(searchQuery = ''): Promise<DriveFileMetadata[]> {
  const token = await getGoogleOAuthToken();

  // 1. Get or create the MedTran folder
  const folderId = await getOrCreateMedTranFolder(token);

  // 2. Query files strictly inside this parent folder
  let q = `'${folderId}' in parents and mimeType='application/pdf' and trashed=false`;
  if (searchQuery.trim()) {
    q += ` and name contains '${searchQuery.replace(/'/g, "\\'")}'`;
  }

  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size,webViewLink,createdTime,iconLink)&pageSize=50&orderBy=recency%20desc`;

  const response = await fetch(url, {
    headers: {
      'Authorization': `Bearer ${token}`
    }
  });

  if (!response.ok) {
    if (response.status === 401) {
      clearGoogleOAuthToken();
      throw new Error("Phiên kết nối Google Drive đã hết hạn. Vui lòng kết nối lại.");
    }
    if (response.status === 403) {
      clearGoogleOAuthToken();
      throw new Error("Tài khoản chưa được cấp đủ quyền Google Drive. Vui lòng bấm 'Cấp quyền lại' và tích chọn các quyền Google Drive.");
    }
    throw new Error(`Không thể lấy danh sách tệp Google Drive (${response.status})`);
  }

  const data = await response.json();
  return (data.files || []).map((f: any) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    size: f.size ? parseInt(f.size) : 0,
    webViewLink: f.webViewLink,
    createdTime: f.createdTime,
    iconLink: f.iconLink
  }));
}

/**
 * Cấp quyền XEM tệp Drive cho một email (dùng khi chia sẻ tài liệu trong MedTran).
 * Không gửi email thông báo của Google. Tệp do web tải lên nên quyền drive.file đủ để cấp.
 */
export async function shareDriveFileWithEmail(fileId: string, email: string): Promise<void> {
  let token: string;
  try {
    token = await getGoogleOAuthToken();
  } catch (err: any) {
    if (err?.message === "CHUA_KET_NOI_DRIVE") token = await getGoogleOAuthToken(true);
    else throw err;
  }
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=false&supportsAllDrives=true`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'reader', type: 'user', emailAddress: email }),
    }
  );
  if (!res.ok) {
    if (res.status === 401) clearGoogleOAuthToken();
    throw new Error(`Google Drive từ chối cấp quyền (mã ${res.status})`);
  }
}

/**
 * Chuyển thư mục MedTran (và các thư mục cũ "MedTran", "MedTran AI") trên Google Drive của CHÍNH người đang đăng nhập vào thùng rác.
 * Dùng khi quản trị viên đặt lại toàn bộ hệ thống. Thùng rác Google Drive giữ 30 ngày nên vẫn khôi phục được nếu bấm nhầm.
 * Trả số thư mục đã chuyển vào thùng rác.
 */
export async function trashMedTranDriveFolders(): Promise<number> {
  const token = await getGoogleOAuthToken();
  const q = `mimeType='application/vnd.google-apps.folder' and (${DRIVE_FOLDER_NAMES_QUERY}) and trashed=false`;
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=20`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Google Drive từ chối (mã ${res.status})`);
  const data = await res.json();
  let n = 0;
  for (const f of data.files || []) {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    });
    if (r.ok) n++;
  }
  clearCachedMedTranFolderId();
  return n;
}


/* ======================================================================================
 * GOOGLE PICKER — thay cho quyền drive.readonly
 * Với drive.file, web chỉ đọc được tệp nó tạo ra. Tệp người khác chia sẻ, hoặc tệp người dùng
 * tự đưa vào Drive, cần được NGƯỜI DÙNG CHỌN qua Google Picker: chọn xong, Google cấp cho web
 * quyền với đúng tệp đó (theo setAppId = số hiệu dự án).
 * ==================================================================================== */

export interface PickedDriveFile { id: string; name: string; mimeType: string; sizeBytes?: number }

let pickerApiPromise: Promise<void> | null = null;
function loadPickerApi(): Promise<void> {
  if (pickerApiPromise) return pickerApiPromise;
  pickerApiPromise = new Promise<void>((resolve, reject) => {
    const w = window as any;
    const ready = () => w.gapi.load('picker', { callback: () => resolve(), onerror: () => reject(new Error('Không tải được Google Picker')) });
    if (w.gapi?.load) { ready(); return; }
    const sc = document.createElement('script');
    sc.src = 'https://apis.google.com/js/api.js';
    sc.async = true;
    sc.onload = ready;
    sc.onerror = () => { pickerApiPromise = null; reject(new Error('Không tải được Google Picker (kiểm tra kết nối mạng)')); };
    document.head.appendChild(sc);
  });
  return pickerApiPromise;
}

/**
 * Mở Google Picker cho người dùng chọn tệp PDF trong Google Drive.
 * - fileIds: chỉ hiện đúng các tệp này (dùng khi cần xin quyền mở một tài liệu được chia sẻ).
 * Trả danh sách tệp đã chọn (rỗng nếu người dùng đóng Picker).
 */
export async function pickDriveFiles(opts: { fileIds?: string[]; title?: string; multiselect?: boolean } = {}): Promise<PickedDriveFile[]> {
  let token: string;
  try {
    token = await getGoogleOAuthToken();
  } catch (err: any) {
    if (err?.message === "CHUA_KET_NOI_DRIVE") token = await getGoogleOAuthToken(true);
    else throw err;
  }
  await loadPickerApi();
  const g = (window as any).google;
  const cfg: any = firebaseConfig;
  return new Promise<PickedDriveFile[]>((resolve) => {
    const pdfView = new g.picker.DocsView(g.picker.ViewId.DOCS)
      .setMimeTypes('application/pdf')
      .setIncludeFolders(true)
      .setSelectFolderEnabled(false);
    if (opts.fileIds?.length && typeof pdfView.setFileIds === 'function') pdfView.setFileIds(opts.fileIds.join(','));
    const sharedView = new g.picker.DocsView(g.picker.ViewId.DOCS)
      .setMimeTypes('application/pdf')
      .setOwnedByMe(false);
    const builder = new g.picker.PickerBuilder()
      .setOAuthToken(token)
      .setDeveloperKey(cfg.apiKey)
      .setAppId(String(cfg.messagingSenderId || ''))
      .setLocale('vi')
      .setTitle(opts.title || 'Chọn tệp PDF trong Google Drive')
      .addView(pdfView)
      .setCallback((data: any) => {
        const action = data?.[g.picker.Response.ACTION];
        if (action === g.picker.Action.PICKED) {
          const docs = (data[g.picker.Response.DOCUMENTS] || []).map((d: any) => ({
            id: d[g.picker.Document.ID],
            name: d[g.picker.Document.NAME],
            mimeType: d[g.picker.Document.MIME_TYPE],
            sizeBytes: Number(d.sizeBytes) || undefined,
          }));
          resolve(docs);
        } else if (action === g.picker.Action.CANCEL) {
          resolve([]);
        }
      });
    if (!opts.fileIds?.length) builder.addView(sharedView);
    if (opts.multiselect) builder.enableFeature(g.picker.Feature.MULTISELECT_ENABLED);
    builder.build().setVisible(true);
  });
}

/** Lỗi do web chưa có quyền với tệp (drive.file chỉ thấy tệp web tạo hoặc người dùng đã chọn qua Picker) */
const isNoAccessError = (e: any) => /status (403|404)\b/.test(String(e?.message || ''));

/**
 * Tải tệp PDF từ Google Drive.
 * Nếu web chưa có quyền với tệp (ví dụ tài liệu người khác chia sẻ), mở Google Picker để người dùng chọn đúng tệp
 * → Google cấp quyền cho tệp đó → tải lại. Đặt interactive=false để không mở Picker (tải nền).
 */
export async function downloadDriveFileAsArrayBuffer(fileId: string, opts: { name?: string; interactive?: boolean } = {}): Promise<ArrayBuffer> {
  try {
    return await downloadDriveFileRaw(fileId);
  } catch (e: any) {
    if (opts.interactive === false || !isNoAccessError(e)) throw e;
    const picked = await pickDriveFiles({
      fileIds: [fileId],
      title: opts.name ? `Bấm chọn "${opts.name}" để cho phép MedTran mở tệp này` : 'Bấm chọn tệp để cho phép MedTran mở',
    });
    if (!picked.some(p => p.id === fileId)) {
      throw new Error('Chưa cấp quyền mở tệp: hãy chọn đúng tệp trong cửa sổ Google Drive. Nếu không thấy tệp, nhờ người chia sẻ bấm Chia sẻ lại cho email của bạn.');
    }
    return await downloadDriveFileRaw(fileId);
  }
}
