import { initializeApp, onLog } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider, getToken as getAppCheckToken, type AppCheck } from 'firebase/app-check';
import { 
  getAuth, 
  signOut, 
  onAuthStateChanged, 
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  GoogleAuthProvider,
  signInWithPopup
} from 'firebase/auth';
import type { User } from 'firebase/auth';
import { 
  getFirestore, 
  arrayUnion,
  arrayRemove,
  collection, 
  addDoc, 
  doc, 
  setDoc, 
  getDoc, 
  getDocs, 
  query, 
  where, 
  orderBy, 
  onSnapshot, 
  deleteDoc, 
  updateDoc, 
  serverTimestamp, 
  Timestamp, 
  getDocFromServer,
  or,
  collectionGroup,
  setLogLevel as setFirestoreLogLevel
} from 'firebase/firestore';
import { noteFirestoreError, onFirestoreQuota } from './services/firestoreQuota';

// Import the Firebase configuration
import firebaseConfig from '../firebase-applet-config.json';

// Initialize Firebase SDK
// v11.9: cho phép đổi authDomain sang tên miền riêng (www.medtran.top) bằng biến môi trường khi build,
// để màn hình đăng nhập Google và xác minh ứng dụng không dính tên miền *.firebaseapp.com.
// Cần đi kèm rewrite /__/auth/* trong vercel.json và redirect URI https://<tên miền>/__/auth/handler trong OAuth client.
const authDomainOverride = String((import.meta as any).env?.VITE_FIREBASE_AUTH_DOMAIN || '').trim();
const app = initializeApp(authDomainOverride ? { ...firebaseConfig, authDomain: authDomainOverride } : firebaseConfig);
// v11.18: Firebase App Check (tuỳ chọn) — chỉ yêu cầu đến từ đúng web MedTran mới được dùng Firestore/Auth khi đã bật
// "Thực thi" (Enforce) trên Firebase Console → chặn script gọi thẳng Firestore bằng cấu hình công khai để phá hạn mức.
// Bật bằng biến VITE_APPCHECK_RECAPTCHA_KEY (khoá site reCAPTCHA Enterprise). Không đặt biến → bỏ qua, web chạy như cũ.
const appCheckKey = String((import.meta as any).env?.VITE_APPCHECK_RECAPTCHA_KEY || '').trim();
let appCheck: AppCheck | null = null;
if (appCheckKey && typeof window !== 'undefined') {
  try {
    appCheck = initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(appCheckKey), isTokenAutoRefreshEnabled: true });
  } catch (e) {
    console.warn('[AppCheck] Không khởi tạo được:', e);
  }
}
/** Mã App Check hiện tại (để API hosting chuyển tiếp khi đọc Firestore). Chưa bật App Check → null. */
export async function getAppCheckTokenSafe(): Promise<string | null> {
  if (!appCheck) return null;
  try { return (await getAppCheckToken(appCheck, false)).token; } catch { return null; }
}
const firestoreDbId = (firebaseConfig as any).firestoreDatabaseId || 'ai-studio-274cca7a-128b-4f84-92a2-6b79856d515b';
export const db = firestoreDbId && firestoreDbId !== '(default)'
  ? getFirestore(app, firestoreDbId)
  : getFirestore(app);

// v9.9: khi Firestore hết hạn mức ghi miễn phí, SDK tự thử ghi lại mãi (lỗi resource-exhausted không làm promise
// thất bại) và in lỗi đỏ liên tục "Quota limit exceeded… Using maximum backoff delay". Bắt lỗi này từ log của SDK →
// đánh dấu hết hạn mức (ngừng mọi lượt ghi mới tới khi hạn mức đặt lại), báo MỘT lần, rồi tắt log lỗi lặp của SDK.
try {
  onLog(({ message, type }) => {
    if (type && !/firestore/i.test(type)) return;
    if (/resource-exhausted|quota (limit )?exceeded/i.test(message || '')) noteFirestoreError({ code: 'resource-exhausted', message });
  }, { level: 'error' });
  onFirestoreQuota(() => { try { setFirestoreLogLevel('silent'); } catch { /* */ } });
} catch { /* môi trường không hỗ trợ */ }
export const auth = getAuth();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  };
  console.error('[Firestore Error]:', errInfo);
  // v11.16: báo về "Kiểm tra hệ thống" (xem services/errorReport.ts)
  try {
    const msg = errInfo.error || '';
    const code = String((error as any)?.code || '');
    const kind = /resource-exhausted|quota/i.test(`${code} ${msg}`) ? 'quota' : /permission-denied|insufficient permissions/i.test(`${code} ${msg}`) ? 'permission' : 'firestore';
    window.dispatchEvent(new CustomEvent('meditran:client-error', { detail: { kind, code, message: msg.slice(0, 300), path: `${operationType} ${path || ''}` } }));
  } catch { /* */ }
  return errInfo;
}

export { 
  firebaseConfig,
  signOut, 
  onAuthStateChanged, 
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  GoogleAuthProvider,
  signInWithPopup,
  collection, 
  addDoc,
  doc, 
  setDoc, 
  getDoc, 
  getDocs, 
  query, 
  where, 
  orderBy,
  onSnapshot, 
  deleteDoc, 
  updateDoc, 
  serverTimestamp,
  Timestamp,
  getDocFromServer,
  or,
  collectionGroup,
  arrayUnion,
  arrayRemove
};
export type { User };
