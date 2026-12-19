/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { logDocAction, errText } from './services/docActivity';
import { dlog } from './utils/dlog';
import React, { useState, useRef, useEffect, useCallback, useMemo, memo } from 'react';
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.js?url';
import { GeminiService, getProxyMaxConcurrent, setProxyMaxConcurrent, setKeyEndpoints, AUTO_MODELS, setTempKeyEndpoint } from './services/geminiService';
import { Logo, LogoWithText } from './components/Logo';
import { AnnouncementBell, AnnouncementModal, useAnnouncements, usePersonalNotices } from './components/AnnouncementCenter';
import { isDemoActive, announcementSeenKey, effectivePricing } from './services/appSettings';
import { FileExplorer, FileData } from './components/FileExplorer';
import { UploadStatus, UploadTask } from './components/UploadStatus';
import { GoogleDrivePickerModal } from './components/GoogleDrivePickerModal';
import { uploadFileToDrive, downloadDriveFileAsArrayBuffer, clearGoogleOAuthToken, connectGoogleDrive, clearCachedMedTranFolderId, DriveFileMetadata, hasDriveAccess } from './services/googleDriveService';
import { KeyGuideModal } from './components/KeyGuideModal';
import { TrialIntroModal, TrialEndedModal, TrialRequestModal, type TrialRequestState } from './components/TrialModals';
import { setActiveDocKey } from './services/aiTelemetry';
import { blockRefusal } from './services/adminPerms';
import { whyNoKey } from './services/keyReason';
import { DriveConsentModal, type DriveConsentReason } from './components/DriveConsentModal';
import { saveActiveDocSession, getActiveDocSession, clearActiveDocSession, saveTranslationsCache, getTranslationsCache, clearAllLocalDocumentData } from './services/storageService';
import { guardedWrite, FIRESTORE_QUOTA_EVENT } from './services/firestoreQuota';
import { logAdminAction } from './services/adminLog';
import { isMysqlStore, loadDocTranslations, savePageRemote, saveSummaryRemote, getCloudSlots, deleteDocRemote, clearUserPermissionCache } from './services/translationStore';
import * as docStore from './services/docStore';
import { startErrorReporting } from './services/errorReport';
import { startOutboxAutoRetry, listOutbox, retryOutbox } from './services/syncOutbox';
import { setActiveGlossaryDoc, getDocGlossaryText, setDocGlossaryText, docGlossarySize, extractTermCandidates, noteAbbreviations, finalizeVietnamesePage, getViToneStyle, setViToneStyle, ViToneStyle } from './services/medicalGlossary';
import { checkNumeric, describeNumericIssue } from './services/numericQa';
import { AI_PROVIDERS, detectProvider } from './services/providers';
import { deleteApiKeyReliably, getPendingKeyDeletes, retryPendingKeyDeletes, PENDING_DELETES_EVENT } from './services/keyDeletion';
// Trang quản trị & hộp nâng cấp tải lười
/** v14: tài khoản bị xoá mềm (khoá đăng nhập) — thông báo khi đăng nhập */
const DELETED_ACCOUNT_MSG = 'Tài khoản này đã bị quản trị viên xoá. Dữ liệu vẫn được giữ và quản trị viên có thể khôi phục. Nếu cần, bạn liên hệ qua trang Liên hệ.';
const AdminPanelModal = React.lazy(() => import('./components/AdminPanelModal').then(m => ({ default: m.AdminPanelModal })));
const PdfBookmarksPanel = React.lazy(() => import('./components/PdfBookmarks').then(m => ({ default: m.PdfBookmarksPanel })));
const UpgradeModal = React.lazy(() => import('./components/UpgradeModal').then(m => ({ default: m.UpgradeModal })));
// v11.18: tải lười — chỉ tải khi cần (giảm JavaScript ở màn đăng nhập / lần mở đầu)
const LayoutTranslatePanel = React.lazy(() => import('./components/LayoutTranslatePanel').then(m => ({ default: m.LayoutTranslatePanel })));
const MarkdownView = React.lazy(() => import('./components/MarkdownView'));
// v19.3: Tổng quan kinh doanh — trang riêng /app/tong-quan (chỉ quản trị viên, máy chủ kiểm tra quyền)
const BusinessOverview = React.lazy(() => import('./components/admin/BusinessOverview').then(m => ({ default: m.BusinessOverview })));
const IS_OVERVIEW_ROUTE = typeof window !== 'undefined' && /^\/app\/tong-quan\/?$/.test(window.location.pathname);
/** Markdown tải lười: trong lúc chờ thư viện, hiện chữ thô (không nhảy bố cục, không mất nội dung) */
const LazyMarkdown = ({ children }: { children: string }) => (
  <React.Suspense fallback={<div className="whitespace-pre-wrap">{children}</div>}>
    <MarkdownView>{children}</MarkdownView>
  </React.Suspense>
);
import { usePinchZoom, PINCH_TOUCH_CLASS } from './hooks/usePinchZoom';
import { buildPageMarkdown } from './services/layoutTranslationService';
import { splitMarkdownForParallel, fixUntranslatedLines, splitReferenceSegments } from './utils/translateBoost';
import { maskKey, capsFor, levelName, detectProviderFromKey, cloudPageKey } from './services/levels';
import { setStaffAccess } from './services/staffAccess';
import { subscribeAppSettings, useAppSettings } from './services/appSettingsSync';
import { UserProfile, ApiKeyItem, SystemShopAiKey, getEffectiveUserLevel, hasCloudStorageAccess, formatLevelExpiration, shiftExpiration, ProxyEngineConfig, DEFAULT_PROXY_ENGINE_CONFIG } from './types';

const PDFJS_VERSION = '3.11.174';
const PDFJS_CMAP_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/cmaps/`;

// Serve PDF.js worker from same-origin ('self') Vite asset to satisfy Vercel CSP (script-src 'self' / worker-src 'self' blob:)
pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const loadPdfSafe = async (docParams: any) => {
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
  const task = pdfjs.getDocument(docParams);
  return await task.promise;
};

// v10.3: tuỳ chọn chung cho MỌI pdfjs.getDocument — tắt eval (CVE-2024-4367 của pdf.js 3.11.174: PDF độc có thể chạy mã qua font)
const PDFJS_SAFE_OPTIONS = { isEvalSupported: false } as const;

// v10.3: admin chính — UID cố định, hoặc email chính NHƯNG chỉ khi email đã xác minh
// (đăng ký email/mật khẩu bằng email của người khác không còn được coi là admin)
const PRIMARY_ADMIN_UID = "4cFbfQhPMpgStJXZ9EpAVcd90i33";
const PRIMARY_ADMIN_EMAILS = ["hoanghiep1296@gmail.com", "mrihachnach@gmail.com"];
const isPrimaryAdminUser = (u: { uid?: string; email?: string | null; emailVerified?: boolean } | null | undefined): boolean => {
  if (!u) return false;
  if (u.uid === PRIMARY_ADMIN_UID) return true;
  return !!u.emailVerified && PRIMARY_ADMIN_EMAILS.includes((u.email || '').toLowerCase());
};

// v10.3: chỉ cho phép tải PDF qua URL https của Google Drive / Firebase Storage (downloadUrl lưu trong Firestore)
const isSafeDownloadUrl = (url: string): boolean => {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    return ['drive.google.com', 'docs.google.com', 'firebasestorage.googleapis.com', 'storage.googleapis.com'].includes(u.hostname);
  } catch {
    return false;
  }
};

import { 
  FileText, 
  ChevronLeft, 
  ChevronRight, 
  Settings, 
  Loader2, 
  Download, 
  Languages,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Maximize2,
  Minimize2,
  HardDrive,
  Search,
  Hand,
  Trash2,
  RefreshCcw,
  KeyRound,
  Layout,
  ArrowLeft,
  ZoomIn,
  ZoomOut,
  Type,
  ALargeSmall,
  Type as FontIcon,
  LogIn,
  LogOut,
  Shield,
  MessageCircleQuestion,
  MessageSquarePlus,
  Bell,
  Plus,
  Minus,
  Key,
  Activity,
  Zap,
  Cpu,
  ShieldCheck,
  ShieldAlert,
  User as UserIcon,
  UserPlus,
  Users,
  Globe,
  Share2,
  Pencil,
  X,
  Square,
  Check,
  Copy,
  Folder,
  Home,
  Cloud,
  ExternalLink,
  Mail,
  Eye,
  EyeOff,
  Save,
  ScrollText,
  FileSearch,
  BookOpen,
  Sparkles,
  Play,
  LayoutTemplate,
  Gauge,
  Info,
  Laptop,
  CloudUpload,
  Repeat,
  SlidersHorizontal,
  MoveHorizontal,
  Flag,
  Clock,
  PlusCircle,
  Bookmark,
  BookmarkCheck,
} from 'lucide-react';
import {
  canTranslatePages,
  recordDailyUsage,
  useDailyUsage,
  type TranslationUsageType,
} from './services/usageTracker';
import { trackTranslation, isAbortError } from './services/translationStats';
import { PageReportDialog, type PageReportCapture } from './components/PageReportDialog';
import { motion, AnimatePresence } from 'motion/react';
// v10.3: gửi email xác minh sau khi đăng ký
import { sendEmailVerification } from 'firebase/auth';
// v10.3: làm sạch HTML sau rehype-raw (chặn script/iframe/on*/javascript:)
import { saveAs } from 'file-saver';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { TranslationEngine, TranslationService } from './services/translationService';
import { prepareMedicalContent, cleanLatex } from './utils/textFormatting';
import { 
  auth, 
  firebaseConfig,
  signOut, 
  onAuthStateChanged, 
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  GoogleAuthProvider,
  signInWithPopup,
  db, 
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
  User,
  Timestamp,
  getDocFromServer,
  OperationType,
  handleFirestoreError,
  or,
  collectionGroup,
  arrayUnion,
  arrayRemove
} from './firebase';
import { sendPasswordResetEmail } from 'firebase/auth';
import { askConfirm, ConfirmHost } from './components/ConfirmDialog';
import { GlossaryEditor } from './components/GlossaryEditor';

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean, error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("ErrorBoundary caught an error", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      let errorMessage = "Đã có lỗi xảy ra. Vui lòng tải lại trang.";
      try {
        if (this.state.error?.message.startsWith('{')) {
          const info = JSON.parse(this.state.error.message);
          errorMessage = `Lỗi hệ thống (${info.operationType}): ${info.error}`;
        }
      } catch (e) {}

      return (
        <div className="h-dvh flex flex-col items-center justify-center bg-slate-50 p-8 text-center">
          <div className="bg-white p-8 rounded-2xl shadow-xl border border-slate-100 max-w-md">
            <AlertCircle className="w-16 h-16 text-rose-500 mx-auto mb-6" />
            <h2 className="text-2xl font-display font-semibold text-slate-800 mb-4">Đã xảy ra lỗi</h2>
            <p className="text-slate-500 mb-8">{errorMessage}</p>
            <button 
              onClick={() => window.location.reload()}
              className="w-full py-4 bg-indigo-600 text-white rounded-full font-semibold shadow-lg hover:bg-indigo-700 transition active:scale-[0.98]"
            >
              Tải lại trang
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

// v12.16.3: tên key cũ tự đặt kèm tên model ("Gemini Free (3.1 Flash-Lite)") → chỉ hiện "Gemini Free"
const keyDisplayName = (n: unknown) => String(n || '').replace(/\s*\((?:Gemini\s*)?\d+(?:\.\d+)?\s*Flash[- ]?Lite\)\s*$/i, '').trim() || 'Gemini Free';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function formatErrorMessage(error: any): string {
  if (!error) return 'Lỗi không xác định';
  if (typeof error === 'string') {
    try {
      const parsed = JSON.parse(error);
      if (parsed.error && parsed.error.message) {
        return formatErrorMessage(parsed.error.message);
      }
    } catch (e) {
      return error;
    }
  }
  
  const message = error.message || String(error);

  // v12.22: hết lượt dịch thử / dịch thử chỉ dùng cho trang tài liệu — giữ nguyên lời nhắn của máy chủ
  if (/dịch thử/i.test(message)) {
    const m = message.match(/(Bạn đã dùng hết[^"}]*|Chức năng dịch thử[^"}]*|Dịch thử chỉ dùng[^"}]*)/);
    return m ? m[1].trim() : 'Bạn đã dùng hết lượt dịch thử. Hãy thêm key Gemini miễn phí của bạn để dịch tiếp.';
  }

  if (message.includes('403') || message.toLowerCase().includes('permission_denied') || message.toLowerCase().includes('denied access')) {
    return 'Lỗi 403: API Key bị nhà cung cấp AI từ chối (key sai, bị khoá hoặc hết hạn). Vui lòng kiểm tra lại Key trong Kho API Key.';
  }
  
  if (message.includes('429') || message.toLowerCase().includes('quota') || message.toLowerCase().includes('resource_exhausted')) {
    return 'Lỗi 429: Hết hạn mức (Quota). Vui lòng thử lại sau hoặc đổi API Key khác.';
  }

  if (message.includes('503') || message.toLowerCase().includes('unavailable')) {
    return 'Lỗi 503: Dịch vụ đang quá tải. Vui lòng thử lại sau vài giây.';
  }

  if (message.includes('code: 0') || message.includes('status code: 0') || message.toLowerCase().includes('fetch failed')) {
    return 'Lỗi kết nối (Network Error): Không thể kết nối tới máy chủ AI hoặc bị chặn bởi trình duyệt/CORS. Vui lòng kiểm tra lại mạng hoặc tắt VPN/Extension chặn quảng cáo.';
  }
  
  try {
    const parsed = JSON.parse(message);
    if (parsed.error && parsed.error.message) {
      return formatErrorMessage(parsed.error.message);
    }
  } catch (e) {}

  return message;
}

interface TranslationState {
  [page: number]: {
    content: string;
    status: 'idle' | 'loading' | 'success' | 'error';
  };
}

// --- UTILITIES ---
const OPTIMIZED_IMAGE_DIM = 1150;
const OPTIMIZED_IMAGE_QUALITY = 0.70;

const optimizeCanvasImage = (canvas: HTMLCanvasElement): string => {
  const { width, height } = canvas;
  const ratio = Math.min(OPTIMIZED_IMAGE_DIM / width, OPTIMIZED_IMAGE_DIM / height, 1);
  
  const temp = document.createElement('canvas');
  temp.width = width * ratio;
  temp.height = height * ratio;
  const ctx = temp.getContext('2d', { alpha: false });
  if (!ctx) return canvas.toDataURL('image/jpeg', OPTIMIZED_IMAGE_QUALITY);
  
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, temp.width, temp.height);
  ctx.drawImage(canvas, 0, 0, temp.width, temp.height);
  return temp.toDataURL('image/jpeg', OPTIMIZED_IMAGE_QUALITY);
};

/** Trang gần như trắng hoàn toàn (trang trống, trang ngăn) → không cần gọi AI. */
const isCanvasNearlyBlank = (canvas: HTMLCanvasElement): boolean => {
  try {
    const W = 96, H = 128;
    const t = document.createElement('canvas');
    t.width = W; t.height = H;
    const c = t.getContext('2d', { willReadFrequently: true });
    if (!c) return false;
    c.fillStyle = '#FFFFFF';
    c.fillRect(0, 0, W, H);
    c.drawImage(canvas, 0, 0, W, H);
    const d = c.getImageData(0, 0, W, H).data;
    let ink = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) ink++;
    }
    return ink / (W * H) < 0.002;
  } catch {
    return false;
  }
};

// --- COMPONENTS ---
const TranslationMarkdown = memo(({ content, page, isStreaming, onCancel, fontSize, fontFamily }: { 
  content: string; 
  page: number; 
  isStreaming: boolean;
  onCancel: () => void;
  fontSize?: number;
  fontFamily?: string;
}) => {
  const processedContent = useMemo(() => {
    if (!content) return '';
    return prepareMedicalContent(content);
  }, [content]);

  const fontStyle = useMemo(() => {
    const styleObj: React.CSSProperties = {};
    if (fontSize) {
      styleObj.fontSize = `${fontSize}px`;
    }
    if (fontFamily) {
      styleObj.fontFamily = fontFamily === 'Inter' ? 'var(--font-sans)' : 
                             fontFamily === 'JetBrains Mono' ? 'var(--font-mono)' : 
                             fontFamily === 'Playfair Display' ? 'var(--font-display)' :
                             fontFamily === 'Cormorant Garamond' ? 'var(--font-serif)' :
                             fontFamily;
    }
    return styleObj;
  }, [fontSize, fontFamily]);

  return (
    <div 
      className="markdown-body select-text pb-60 md:pb-0"
      style={fontStyle}
    >
      <LazyMarkdown>{processedContent}</LazyMarkdown>

      {isStreaming && (
        <div className="mt-6 p-4 bg-indigo-50/50 rounded-2xl border border-indigo-100/50 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-indigo-600 font-semibold text-xs animate-pulse">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Đang dịch nội dung y khoa...</span>
          </div>
          <button 
            onClick={onCancel}
            className="w-fit px-4 py-2 bg-white text-slate-600 rounded-xl text-[10px] font-semibold hover:bg-rose-50 hover:text-rose-600 transition border border-slate-200 shadow-sm flex items-center gap-2"
          >
            <Square className="w-3 h-3 fill-current" />
            Dừng dịch
          </button>
        </div>
      )}
    </div>
  );
});

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [currentFileName, setCurrentFileName] = useState<string>('');
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [currentJob, setCurrentJob] = useState(1);
  const PAGES_PER_JOB = 100;
  const totalJobs = Math.ceil(numPages / PAGES_PER_JOB);

  const [fileId, setFileId] = useState<string | null>(null);
  const [fileOwnerId, setFileOwnerId] = useState<string | null>(null);
  const [isLocalOnly, setIsLocalOnly] = useState(false);
  const [showExplorer, setShowExplorer] = useState(true);
  const [showDrivePickerModal, setShowDrivePickerModal] = useState(false);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [translations, setTranslations] = useState<TranslationState>({});
  const translationsRef = useRef<TranslationState>({});
  const currentPageRef = useRef<number>(1);
  const [activeTranslation, setActiveTranslation] = useState<{page: number, content: string, status: string} | null>(null);
  const translatingPagesRef = useRef<Set<number>>(new Set());
  // v10.3: trang dịch lỗi trong chế độ tự dịch/dịch trước → không tự thử lại liên tục (bấm Dịch thủ công để thử lại)
  const autoFailedPagesRef = useRef<Set<number>>(new Set());
  const abortControllerRef = useRef<AbortController | null>(null);
  const bulkAbortControllerRef = useRef<AbortController | null>(null);
  const fileIdRef = useRef<number>(1);
  const preTranslateControllersRef = useRef<Map<number, AbortController>>(new Map());
  const activeFileDataRef = useRef<FileData | null>(null);
  const activeDriveFileRef = useRef<DriveFileMetadata | null>(null);
  const activeFileBufferRef = useRef<ArrayBuffer | null>(null);

  // Lưu bản dịch 1 trang lên Firestore: bỏ qua khi nội dung y hệt lần trước, im lặng khi hết hạn mức ghi miễn phí
  // (bản dịch vẫn nằm trong đệm IndexedDB trên máy)
  // v10.3: chỉ chủ tài liệu (hoặc admin) mới ghi được — người xem tài liệu được chia sẻ trước đây bị permission-denied mỗi trang
  const userRoleRef = useRef<'admin' | 'deputy' | 'user' | null>(null);
  // Cấp hiệu lực & quyền Lưu trữ bản dịch online (cập nhật ở dưới)
  const effectiveLevelRef = useRef<number>(1);
  const hasCloudStorageRef = useRef<boolean>(false);
  const cloudLimitNoticeRef = useRef<string>('');
  // Danh sách trang đã dùng suất lưu online dùng thử (mặc định tối đa 5 trang cho cả tài khoản khi chưa bật gói Lưu trữ)
  const [cloudKeys, setCloudKeys] = useState<string[] | null>(null);
  const cloudKeysRef = useRef<string[] | null>(null);
  useEffect(() => { cloudKeysRef.current = cloudKeys; }, [cloudKeys]);
  const reserveCloudSlot = useCallback(async (docId: string, page: number): Promise<boolean> => {
    if (hasCloudStorageRef.current) return true;
    const limit = capsFor(1).cloudSavePages;
    if (!Number.isFinite(limit)) return true;
    const uid = auth.currentUser?.uid;
    if (!uid) return false;
    const key = cloudPageKey(docId, page);
    let keys = cloudKeysRef.current;
    if (!keys) {
      try {
        const snap = await getDoc(doc(db, 'users', uid, 'cloudQuota', 'pages'));
        keys = snap.exists() && Array.isArray(snap.data().pages) ? (snap.data().pages as string[]) : [];
      } catch { keys = []; }
      cloudKeysRef.current = keys; setCloudKeys(keys);
    }
    if (keys.includes(key)) return true;
    if (keys.length >= limit) {
      // Trang vẫn dịch và lưu đệm trên máy này, chỉ không lưu lên tài khoản
      if (cloudLimitNoticeRef.current !== docId) {
        cloudLimitNoticeRef.current = docId;
        window.dispatchEvent(new CustomEvent('meditran:cloud-limit', { detail: { limit } }));
      }
      return false;
    }
    const next = [...keys, key];
    cloudKeysRef.current = next; setCloudKeys(next);
    try {
      await setDoc(doc(db, 'users', uid, 'cloudQuota', 'pages'), { pages: arrayUnion(key), updatedAt: serverTimestamp() }, { merge: true });
      return true;
    } catch (e) {
      console.warn('[CloudQuota] Không ghi được suất lưu online:', e);
      cloudKeysRef.current = keys; setCloudKeys(keys);
      return false;
    }
  }, []);
  const isPageCloudSaved = (docId: string | null, page: number) =>
    !docId || hasCloudStorageRef.current || !!cloudKeys?.includes(cloudPageKey(docId, page));
  const cloudSaveErrorNoticeRef = useRef<string>('');
  const savePageToCloud = useCallback(async (ownerId: string, docId: string, page: number, content: string) => {
    if (auth.currentUser?.uid !== ownerId && userRoleRef.current !== 'admin' && userRoleRef.current !== 'deputy') return;
    if (isMysqlStore()) {
      // v11.13: MySQL — máy chủ tự kiểm tra suất lưu online khi chưa bật gói Lưu trữ
      try {
        const r = await savePageRemote(ownerId, docId, page, content);
        const limit = hasCloudStorageRef.current ? Infinity : capsFor(1).cloudSavePages;
        if (r === 'limit') {
          if (cloudLimitNoticeRef.current !== docId) {
            cloudLimitNoticeRef.current = docId;
            window.dispatchEvent(new CustomEvent('meditran:cloud-limit', { detail: { limit: capsFor(1).cloudSavePages } }));
          }
        } else if (Number.isFinite(limit)) {
          const key = cloudPageKey(docId, page);
          const cur = cloudKeysRef.current || [];
          if (!cur.includes(key)) { const next = [...cur, key]; cloudKeysRef.current = next; setCloudKeys(next); }
        }
      } catch (e: any) {
        console.warn('[MySQL] Không lưu được trang', page, e);
        // v11.18: hết dung lượng (413) / lưu quá dày (429): báo một lần cho tài liệu này; 409 xử lý bằng sự kiện xung đột
        const st = Number(e?.status) || 0;
        if ((st === 413 || st === 429) && cloudSaveErrorNoticeRef.current !== `${docId}/${st}`) {
          cloudSaveErrorNoticeRef.current = `${docId}/${st}`;
          showToast(String(e?.message || 'Không lưu được bản dịch lên tài khoản.'), 'error');
        }
      }
      return;
    }
    if (!(await reserveCloudSlot(docId, page))) return;
    guardedWrite(
      () => setDoc(doc(db, 'users', ownerId, 'documents', docId, 'pages', page.toString()), {
        content, status: 'success', updatedAt: serverTimestamp()
      }, { merge: true }),
      `page/${ownerId}/${docId}/${page}`, content,
    ).catch(console.error);
  }, [reserveCloudSlot]);

  // v11.16: báo lỗi về "Kiểm tra hệ thống" + tự gửi lại bản dịch chưa tải lên được (chỉ khi dùng MySQL)
  useEffect(() => {
    if (!user || !isMysqlStore()) return;
    startErrorReporting();
    startOutboxAutoRetry();
  }, [user]);

  useEffect(() => {
    const onQuota = () => showToast('Firebase đã hết hạn mức ghi miễn phí hôm nay. Bản dịch vẫn được lưu trên máy này; đồng bộ lên tài khoản sẽ tự chạy lại sau khi hạn mức được đặt lại (khoảng 15:00 giờ Việt Nam).', 'info');
    window.addEventListener(FIRESTORE_QUOTA_EVENT, onQuota);
    return () => window.removeEventListener(FIRESTORE_QUOTA_EVENT, onQuota);
  }, []);

  useEffect(() => {
    translationsRef.current = translations;
    const docKey = fileId || currentFileName;
    if (docKey && Object.keys(translations).length > 0) {
      saveTranslationsCache(docKey, translations);
    }
  }, [translations, fileId, currentFileName]);

  useEffect(() => {
    if (pdfDoc && (fileId || currentFileName)) {
      saveActiveDocSession({
        fileData: activeFileDataRef.current || undefined,
        driveFile: activeDriveFileRef.current || undefined,
        fileId,
        fileOwnerId,
        fileName: currentFileName,
        currentPage,
        isLocalOnly,
        fileBuffer: activeFileBufferRef.current || undefined
      });
    }
  }, [currentPage, pdfDoc, fileId, currentFileName, fileOwnerId, isLocalOnly]);

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  // Sync currentJob with currentPage (Virtual Job)
  useEffect(() => {
    if (numPages > 0) {
      const newJob = Math.ceil(currentPage / PAGES_PER_JOB);
      if (newJob !== currentJob) {
        setCurrentJob(newJob);
      }
    }
  }, [currentPage, numPages, currentJob]);

  const [isTranslating, setIsTranslating] = useState(false);
  const isTranslatingRef = useRef(false);
  useEffect(() => {
    isTranslatingRef.current = isTranslating;
  }, [isTranslating]);
  const [selectedEngine, setSelectedEngine] = useState<TranslationEngine>(() => {
    const saved = (localStorage.getItem('mediTrans_selectedEngine') || '').trim();
    // v8.0: chỉ còn 2 chế độ. Tên engine cũ lưu trong máy (vd. "gemini-flash-lite-latest", "gemini-3-flash-preview")
    // trước đây được giữ nguyên → log/nhận diện model sai. Chuẩn hoá về Cơ bản / Chuyên sâu.
    if (saved === 'gemini-2.5-flash-lite' || saved === 'gemini-3.6-flash') return saved;
    if (/pro|3-flash-preview|3\.[5-9]-flash(?!-lite)|deep/i.test(saved)) return 'gemini-3.6-flash';
    return 'gemini-2.5-flash-lite';
  });

  const [proxyConfig, setProxyConfig] = useState<ProxyEngineConfig>(DEFAULT_PROXY_ENGINE_CONFIG);
  const proxyConfigRef = useRef<ProxyEngineConfig>(DEFAULT_PROXY_ENGINE_CONFIG);
  useEffect(() => { proxyConfigRef.current = proxyConfig; }, [proxyConfig]);

  const [customBaseUrl, setCustomBaseUrl] = useState<string>(DEFAULT_PROXY_ENGINE_CONFIG.baseUrl);
  const [customOpenAIModelNormal, setCustomOpenAIModelNormal] = useState<string>(DEFAULT_PROXY_ENGINE_CONFIG.modelNormal);
  const [customOpenAIModelDeep, setCustomOpenAIModelDeep] = useState<string>(DEFAULT_PROXY_ENGINE_CONFIG.modelDeep);

  const [engineKeys, setEngineKeys] = useState<Record<TranslationEngine, string>>(() => {
    const saved = localStorage.getItem('mediTrans_engineKeys');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return { 
          'gemini-3.6-flash': parsed['gemini-3.6-flash'] || parsed['gemini-3-flash-preview'] || '',
          'gemini-3-flash-preview': parsed['gemini-3-flash-preview'] || '',
          'gemini-2.5-flash-lite': parsed['gemini-2.5-flash-lite'] || parsed['gemini-flash-lite-latest'] || parsed['gemini-3.1-flash-lite-preview'] || parsed['gemini-flash'] || parsed['gemini-1.5-flash'] || '',
        };
      } catch (e) {
        console.error("Failed to parse engine keys:", e);
      }
    }
    
    return {
      'gemini-3.6-flash': '',
      'gemini-3-flash-preview': '',
      'gemini-2.5-flash-lite': '',
    };
  });
  const [showSettings, setShowSettings] = useState(false);
  const [showApiSettings, setShowApiSettings] = useState(false);
  const [showKeyGuide, setShowKeyGuide] = useState(false);
  // v12.21.4: người dùng tự tắt / bật key hệ thống được chia sẻ (lưu trên máy này)
  const [sysKeyUserOff, setSysKeyUserOff] = useState<boolean>(() => { try { return localStorage.getItem('mt_sys_key_off') === '1'; } catch { return false; } });
  const [togglingKeyId, setTogglingKeyId] = useState<string | null>(null);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  // v12.6: đến từ trang Nâng cấp (/app/?upgrade=level3&period=m3) → đăng nhập xong tự mở cửa sổ Nâng cấp đúng gói
  const [upgradeInit, setUpgradeInit] = useState<{ pkg?: string; period?: string } | null>(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const u = sp.get('upgrade');
      if (u) {
        const v = { pkg: u === '1' ? undefined : u, period: sp.get('period') || undefined };
        sessionStorage.setItem('medtran_pending_upgrade', JSON.stringify(v));
        sp.delete('upgrade'); sp.delete('period');
        const qs = sp.toString();
        window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
        return v;
      }
      const saved = sessionStorage.getItem('medtran_pending_upgrade');
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });
  const [showToolbarBulkMenu, setShowToolbarBulkMenu] = useState(false);
  const [bulkKeysText, setBulkKeysText] = useState('');
  const [isBulkAdding, setIsBulkAdding] = useState(false);
  const [showProxyModal, setShowProxyModal] = useState(false);
  const [showUserDropdown, setShowUserDropdown] = useState(false);
  // v13: phím Esc đóng menu tài khoản
  useEffect(() => {
    if (!showUserDropdown) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowUserDropdown(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showUserDropdown]);
  const [proxyMaxConcurrentInput, setProxyMaxConcurrentInput] = useState<string>(String(DEFAULT_PROXY_ENGINE_CONFIG.maxConcurrent));
  useEffect(() => {
    if (showProxyModal) {
      setProxyMaxConcurrentInput(String(proxyConfig.maxConcurrent || getProxyMaxConcurrent()));
    }
  }, [showProxyModal, proxyConfig.maxConcurrent]);
  const [activeKeyFolder, setActiveKeyFolder] = useState<'all' | 'gemini' | 'shopaikey'>(() => {
    const saved = localStorage.getItem('mediTrans_activeKeyFolder');
    return saved === 'gemini' || saved === 'shopaikey' || saved === 'all' ? saved : 'all';
  });

  useEffect(() => {
    localStorage.setItem('mediTrans_activeKeyFolder', activeKeyFolder);
  }, [activeKeyFolder]);

  const isKnownGeminiPrefix = (v: string) => {
    const s = (v || '').trim();
    return s.startsWith('AIza') || s.startsWith('AQ.');
  };

  const isKeyShopAIKey = (k: { value?: string; engine?: string; isSystem?: boolean }) => {
    if (!k) return false;
    if (k.isSystem) return true;
    if ((k.engine || '').toLowerCase() === 'gemini') return false;
    const val = (k.value || '').trim();
    return !!val && !isKnownGeminiPrefix(val);
  };

  // v12.20: Level 1–3 được dùng key hệ thống khi quản trị chia sẻ (riêng hoặc toàn hệ thống từ Level thấp hơn)
  const sharedSystemPoolRef = useRef(false);
  const isKeyAllowedForLevel = (k: { id?: string; value?: string; engine?: string; isSystem?: boolean; disabled?: boolean; levelLocked?: boolean }, level: number) => {
    if (!k || k.disabled || k.levelLocked) return false;
    if (level < 4 && k.id === 'system_proxy') return sharedSystemPoolRef.current;
    // Level 4+: key của mọi hệ thống + key hệ thống (qua máy chủ).
    if (level >= 4) return k.id === 'system_proxy' || !!(k.value || '').trim();
    // Level 2 & 3: chỉ dùng key Google Gemini miễn phí (Level 2: tối đa 1 key; Level 3: nhiều key tự đảo).
    if (k.isSystem || k.id === 'system_proxy') return false;
    return !!(k.value || '').trim() && !isKeyShopAIKey(k);
  };

  const matchesKeyFolder = (k: { id?: string; value?: string; engine?: string; isSystem?: boolean; disabled?: boolean }, folder: 'all' | 'gemini' | 'shopaikey', level = 4) => {
    if (!isKeyAllowedForLevel(k, level)) return false;
    if (level < 4) return true;
    if (folder === 'all') return true;
    const isShop = isKeyShopAIKey(k);
    if (folder === 'shopaikey') return isShop;
    if (folder === 'gemini') return !isShop;
    return true;
  };

  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [keyTestResults, setKeyTestResults] = useState<Record<string, { success: boolean; resultText?: string; error?: string; latencyMs?: number }>>({});
  const [keyLastTestAt, setKeyLastTestAt] = useState<Record<string, number>>({});
  const [newKeyTestResult, setNewKeyTestResult] = useState<{ success?: boolean; resultText?: string; error?: string; latencyMs?: number; loading?: boolean } | null>(null);

  const handleTestKey = async (keyId: string, keyValue: string) => {
    setTestingKeyId(keyId);
    try {
      const isSys = keyId === 'system_proxy' || keyId.startsWith('system_');
      const trimmedVal = (keyValue || '').trim();
      const targetKey = userKeys.find(k => k.id === keyId);
      const isGoogleFree = !isSys && (
        effectiveUserLevel < 4
          ? !isKeyShopAIKey(targetKey || { value: trimmedVal })
          : (targetKey ? !isKeyShopAIKey(targetKey) : isKnownGeminiPrefix(trimmedVal))
      );
      if (!isGoogleFree && !isSys && effectiveUserLevel < 4) {
        setKeyTestResults(prev => ({
          ...prev,
          [keyId]: { success: false, error: "Key Proxy / hệ thống AI khác chỉ dành cho Gói Chuyên gia (Level 4) trở lên." }
        }));
        return;
      }
      const res = await translationService.current.testSingleKeyTranslation(
        isSys ? 'system_proxy' : trimmedVal,
        "Hello world! Testing translation AI.",
        isGoogleFree ? 'google' : 'proxy'
      );
      setKeyLastTestAt(prev => ({ ...prev, [keyId]: Date.now() }));
      setKeyTestResults(prev => ({
        ...prev,
        [keyId]: res
      }));
      // Thành công / chỉ tạm hết lượt → "active"; key sai hoặc bị nhà cung cấp từ chối hẳn → "error" (đưa xuống cuối hàng xoay key)
      const keyBroken = !res.success && res.errorKind === 'key';
      if ((res.success || keyBroken || res.errorKind === 'quota') && user) {
        if (targetKey && !targetKey.isSystem && targetKey.id !== 'system_proxy' && !keyId.startsWith('system_') && (targetKey.ownerId === user.uid || userRole === 'admin')) {
          try {
            const st = keyBroken ? 'error' : 'active';
            if (targetKey.status !== st) await guardedWrite(() => updateDoc(doc(db, 'apiKeys', keyId), { status: st, lastUsed: serverTimestamp() }), `key/${keyId}`, st);
          } catch (e) {
            console.warn("[handleTestKey] Could not update key status in Firestore", e);
          }
        }
      }
    } catch (err: any) {
      setKeyTestResults(prev => ({
        ...prev,
        [keyId]: { success: false, error: err.message || "Lỗi khi chạy thử" }
      }));
    } finally {
      setTestingKeyId(null);
    }
  };

  const [isResettingKeys, setIsResettingKeys] = useState(false);
  const handleResetAllKeysToActive = async () => {
    if (!user || userKeys.length === 0) return;
    setIsResettingKeys(true);
    try {
      const keysToReset = userKeys.filter(k => 
        !k.isSystem && 
        k.id !== 'system_proxy' &&
        !k.id.startsWith('system_') && 
        (k.ownerId === user.uid || userRole === 'admin')
      );
      if (keysToReset.length === 0) {
        showToast("Không tìm thấy Key nào thuộc quyền của bạn để khôi phục.", "info");
        return;
      }
      let count = 0;
      await Promise.all(keysToReset.map(async (k) => {
        try {
          if (k.status !== 'active') await guardedWrite(() => updateDoc(doc(db, 'apiKeys', k.id), { status: 'active', lastUsed: serverTimestamp() }), `key/${k.id}`, 'active');
          count++;
        } catch (err) {
          console.warn(`Error resetting key ${k.id}`, err);
        }
      }));
      showToast(`Đã khôi phục trạng thái hoạt động cho ${count} API Key`, 'success');
    } catch (e: any) {
      showToast("Lỗi khi khôi phục trạng thái key: " + (e?.message || ""), 'error');
    } finally {
      setIsResettingKeys(false);
    }
  };

  // Hiển thị key đang được dùng (key ưu tiên + key vừa dịch thành công gần nhất)
  const [lastOkKey, setLastOkKey] = useState<string | null>(null);
  useEffect(() => {
    if (!showSettings && !showApiSettings) return;
    const tick = () => setLastOkKey(GeminiService.getLastSuccessfulKey());
    tick();
    const t = setInterval(tick, 2000);
    return () => clearInterval(t);
  }, [showSettings, showApiSettings]);

  const keyLabel = (k: any) => k.id === 'system_proxy' ? k.name : `${keyDisplayName(k.name)} (${maskKey(k.value)})`;

  const renderActiveKeyInfo = () => {
    const usable = userKeys.filter(k => isKeyAllowedForLevel(k, effectiveUserLevel) && !k.disabled && (k.id === 'system_proxy' || k.value?.trim()))
      // v13: key trùng giá trị chỉ đếm một lần
      .filter((k, i, arr) => k.id === 'system_proxy' || arr.findIndex(x => x.id !== 'system_proxy' && (x.value || '').trim() === (k.value || '').trim()) === i);
    const sysOff = userKeys.find(k => k.id === 'system_proxy' && k.disabled);
    const lockedProxyCount = effectiveUserLevel < 4 ? userKeys.filter(k => !k.isSystem && k.value?.trim() && isKeyShopAIKey(k)).length : 0;
    const errors = usable.filter(k => k.status === 'error').length;
    const primary = usable.find(k => k.id === selectedKeyId) || usable.find(k => k.status !== 'error') || usable[0];
    const lastRec = lastOkKey ? usable.find(k => (k.id === 'system_proxy' ? 'system_proxy' : (k.value || '').trim()) === lastOkKey) : undefined;
    return (
      <div className="space-y-1 pt-1 text-[10.5px] text-slate-600">
        <p>
          <span className="font-semibold text-slate-700">Key ưu tiên:</span>{' '}
          {primary ? <span className="font-mono text-indigo-700">{keyLabel(primary)}</span> : <span className="italic text-slate-400">chưa có</span>}
          {primary?.status === 'error' && <span className="ml-1 text-rose-600 font-semibold">(đang lỗi)</span>}
        </p>
        <p>
          <span className="font-semibold text-slate-700">Vừa dịch thành công bằng:</span>{' '}
          {lastRec ? (
            <span className="inline-flex items-center gap-1 font-mono text-emerald-700">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>{keyLabel(lastRec)}
            </span>
          ) : <span className="italic text-slate-400">chưa có lượt dịch nào trong phiên này</span>}
        </p>
        <p className="text-slate-500">
          {effectiveUserLevel <= 2
            ? `${usable.length} key Google Gemini miễn phí khả dụng${errors ? `, ${errors} key đang lỗi` : ''}.`
            : effectiveUserLevel === 3
            ? `${usable.length} key Google Gemini miễn phí khả dụng${errors ? `, ${errors} key đang lỗi` : ''}. Tự đảo key khi hết lượt (phụ thuộc token free do Google cấp).`
            : `${usable.length} API Key khả dụng${errors ? `, ${errors} key đang lỗi (được dùng sau cùng)` : ''}. Web tự luân phiên các key khi một key hết lượt.`}
        </p>
        {sysOff && (
          <p className="text-slate-500">Bạn đang tắt key hệ thống — MedTran chỉ dùng key của bạn.</p>
        )}
        {lockedProxyCount > 0 && (
          <p className="text-amber-700">
            {lockedProxyCount} key hệ thống AI khác cần Gói Chuyên gia (Level 4+) để kích hoạt.
          </p>
        )}
      </div>
    );
  };

  const handleSelectKeyFolder = (folder: 'all' | 'gemini' | 'shopaikey') => {
    setActiveKeyFolder(folder);
    const folderKeys = userKeys.filter(k => matchesKeyFolder(k, folder, effectiveUserLevel) && k.value?.trim());
    if (folderKeys.length > 0 && (!selectedKeyId || !folderKeys.some(k => k.id === selectedKeyId))) {
      setSelectedKeyId(folderKeys[0].id);
    }
  };

  const handleTestNewKey = async () => {
    const trimmed = newKey.value.trim();
    if (!trimmed) return;
    const isGoogleFree = effectiveUserLevel < 4 || newKey.provider === 'gemini';
    if (!isGoogleFree) setTempKeyEndpoint(trimmed, newKey.provider, newKey.baseUrl); // v12.21: thử đúng nhà cung cấp đã chọn
    setNewKeyTestResult({ loading: true });
    try {
      const res = await translationService.current.testSingleKeyTranslation(
        trimmed,
        "Hello world! Testing translation AI.",
        isGoogleFree ? 'google' : 'proxy'
      );
      setNewKeyTestResult({ ...res, loading: false });
    } catch (err: any) {
      setNewKeyTestResult({ success: false, error: err.message || "Lỗi khi chạy thử", loading: false });
    }
  };

  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [selectedPagesToDownload, setSelectedPagesToDownload] = useState<number[]>([]);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [showFolderSelectModal, setShowFolderSelectModal] = useState(false);
  const [driveFileToSave, setDriveFileToSave] = useState<any | null>(null);
  const [showDriveFolderModal, setShowDriveFolderModal] = useState<boolean>(false);
  const [allFolders, setAllFolders] = useState<{id: string, name: string, parentId?: string | null}[]>([]);
  const [isFirebaseConnected, setIsFirebaseConnected] = useState<boolean | null>(null);
  const [toast, setToast] = useState<{message: string, type: 'success' | 'error' | 'info'} | null>(null);
  
  // Sharing State
  
  // Renaming State
  const [showRenameKeyModal, setShowRenameKeyModal] = useState<any | null>(null);
  const [renameKeyName, setRenameKeyName] = useState('');
  const [isUpdatingKeyName, setIsUpdatingKeyName] = useState(false);
  
  // Summarization State
  const [translationPanelMode, setTranslationPanelMode] = useState<'translation' | 'summary' | 'layout'>('translation');
  // Tab "Giữ định dạng" được giữ mounted sau lần mở đầu để việc dịch nhiều trang không bị huỷ khi chuyển tab
  const [layoutPanelMounted, setLayoutPanelMounted] = useState(false);
  const [layoutToolbarEl, setLayoutToolbarEl] = useState<HTMLDivElement | null>(null);
  // v10.3: khoá tài liệu của bảng "Giữ định dạng" (dùng chung cho key, docKey và yêu cầu dịch toàn bộ)
  const layoutDocKey = `${fileId || `${currentFileName || 'local'}::${String((pdfDoc as any)?.fingerprints?.[0] || '').slice(0, 16)}`}::${numPages}`;
  // v10.3: yêu cầu kèm docKey → bảng bỏ qua yêu cầu của tài liệu khác (trước đây yêu cầu cũ tự chạy trên PDF mở sau)
  // v12.16: điện thoại — hàng cỡ chữ / phông chỉ hiện khi bấm "Aa" (tiết kiệm chỗ cho bản dịch)
  const [showMobileFont, setShowMobileFont] = useState(false);
  // v12.18: Báo lỗi trang (ảnh trang gốc + bản dịch → quản trị)
  const [reportPageOpen, setReportPageOpen] = useState(false);
  // v12.16.2: "Dịch toàn bộ" là mục thứ 4 trên hàng chế độ (trước Tóm tắt) — bấm mở menu chọn cách dịch toàn bộ
  const openBulkMenu = () => {
    setShowTranslationPanel(true);
    if (mobileViewMode === 'pdf') setMobileViewMode('split');
    setShowToolbarBulkMenu(v => !v);
  };
  // v12.16: điện thoại — mặc định thanh công cụ khung dịch chỉ 1 hàng (3 chế độ); bấm nút Công cụ mới hiện các nút của chế độ
  const [showMobileTools, setShowMobileTools] = useState<boolean>(() => { try { return localStorage.getItem('mt_mobile_tools') === '1'; } catch { return false; } });
  const toggleMobileTools = () => setShowMobileTools(v => { const n = !v; try { localStorage.setItem('mt_mobile_tools', n ? '1' : '0'); } catch { /* */ } return n; });
  const [layoutBulkRequest, setLayoutBulkRequest] = useState<{ id: number; pages: number[]; docKey?: string; force?: boolean } | null>(null);
  const [layoutBulkState, setLayoutBulkState] = useState<{ running: boolean; done: number; total: number }>({ running: false, done: 0, total: 0 });
  // Dịch thường ưu tiên lớp chữ (không gửi ảnh) khi trang có chữ thật và không có bảng
  const [textFirst, setTextFirst] = useState<boolean>(() => localStorage.getItem('mediTrans_textFirst') !== 'false');
  const textFirstRef = useRef(textFirst);
  useEffect(() => {
    textFirstRef.current = textFirst;
    localStorage.setItem('mediTrans_textFirst', String(textFirst));
  }, [textFirst]);
  const [leftPageBox, setLeftPageBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    if (translationPanelMode === 'layout') setLayoutPanelMounted(true);
  }, [translationPanelMode]);
  const [summaryText, setSummaryText] = useState<string>('');
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [isSavingSummary, setIsSavingSummary] = useState(false);
  const [summaryRange, setSummaryRange] = useState<{from: number, to: number}>({from: 1, to: 1});
  const summarySignalRef = useRef<AbortController | null>(null);

  // Initialize summary range when numPages changes
  useEffect(() => {
    if (numPages > 0) {
      // v10.3: kẹp from ≤ to ≤ numPages sau khi đổi tài liệu (tài liệu mới ngắn hơn tài liệu cũ)
      setSummaryRange(prev => {
        const from = Math.min(Math.max(1, prev.from), numPages);
        return { from, to: Math.min(numPages, from + 4) };
      });
    }
  }, [numPages]);

  // v10.3: showToast ổn định (useCallback) + giữ timeout trong ref, xoá timeout cũ trước khi hiện toast mới
  // (trước đây toast mới bị toast cũ tắt sớm); toast dài hiện lâu hơn
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, type });
    const duration = Math.min(9000, Math.max(3000, message.length * 45));
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, duration);
  }, []);

  // ── v11.4: bảng thuật ngữ riêng của tài liệu (khoá = vân tay PDF: giống nhau trên mọi máy, mọi tên file) ──
  const glossaryDocKey = String((pdfDoc as any)?.fingerprints?.[0] || currentFileName || '');
  const [docGlossaryText, setDocGlossaryTextState] = useState('');
  const [docGlossaryBusy, setDocGlossaryBusy] = useState<string | null>(null);
  const [docGlossaryPending, setDocGlossaryPending] = useState('');
  const [autoDocGlossary, setAutoDocGlossary] = useState<boolean>(() => localStorage.getItem('mediTrans_autoDocGlossary') !== 'false');
  const [viToneStyle, setViToneStyleState] = useState<ViToneStyle>(() => getViToneStyle());
  useEffect(() => {
    setActiveGlossaryDoc(glossaryDocKey);
    setDocGlossaryTextState(getDocGlossaryText(glossaryDocKey));
    setDocGlossaryPending(glossaryDocKey ? (localStorage.getItem('mediTrans_docGlossaryPending_' + glossaryDocKey) || '') : '');
  }, [glossaryDocKey]);
  const docGlossaryRunRef = useRef<Promise<void> | null>(null);
  /**
   * Đọc lớp chữ cả tài liệu (trên máy), lấy các cụm lặp lại, nhờ AI chọn cụm là thuật ngữ và cho cách dịch chuẩn (1 lượt gọi).
   * force=false: bỏ qua nếu tài liệu đã có bảng. Lỗi không chặn việc dịch.
   */
  const buildDocGlossary = useCallback(async (force: boolean): Promise<void> => {
    if (!pdfDoc || !glossaryDocKey || !translationService.current) return;
    if (!force && docGlossarySize(glossaryDocKey) > 0) return;
    if (docGlossaryRunRef.current) return docGlossaryRunRef.current;
    const run = (async () => {
      try {
        const totalPages = pdfDoc.numPages;
        // Chạy nền (force=false): lấy mẫu tối đa 60 trang phân bố đều thay vì quét tuần tự cả sách hàng trăm trang.
        const pageNums: number[] = [];
        if (force || totalPages <= 60) {
          for (let p = 1; p <= totalPages; p++) pageNums.push(p);
        } else {
          const step = (totalPages - 1) / 59;
          const picked = new Set<number>();
          for (let i = 0; i < 60; i++) picked.add(Math.min(totalPages, Math.max(1, Math.round(1 + i * step))));
          pageNums.push(...picked);
        }
        const pages: string[] = [];
        let chars = 0;
        const BATCH = 8;
        for (let i = 0; i < pageNums.length; i += BATCH) {
          const chunk = pageNums.slice(i, i + BATCH);
          if (i === 0 || i % 32 === 0) setDocGlossaryBusy(`Đọc lớp chữ ${Math.min(i + chunk.length, pageNums.length)}/${pageNums.length} trang…`);
          const chunkTexts = await Promise.all(chunk.map(async (p) => {
            try {
              const page = await pdfDoc.getPage(p);
              try {
                const tc = await page.getTextContent();
                return (tc.items as any[]).map(it => (it.str || '') + (it.hasEOL ? '\n' : ' ')).join('');
              } finally {
                page.cleanup();
              }
            } catch {
              return '';
            }
          }));
          for (const t of chunkTexts) {
            pages.push(t);
            chars += t.length;
          }
          // Tài liệu scan chạy nền → thoát sớm sau 16 trang mẫu không có chữ
          if (!force && i + BATCH >= 16 && chars < 250) return;
          await new Promise(r => setTimeout(r, 0));
        }
        noteAbbreviations(pages.join('\n'), glossaryDocKey); // v14.1: chữ viết tắt cả sách (trên máy, không gửi AI)
        if (chars < 3000) {
          if (force) showToast('Tài liệu gần như không có lớp chữ (sách scan) nên chưa lập được bảng thuật ngữ tự động. Bạn có thể nhập tay.', 'info');
          return;
        }
        const cands = extractTermCandidates(pages, 350);
        if (!cands.length) { if (force) showToast('Không tìm thấy cụm thuật ngữ lặp lại mới.', 'info'); return; }
        setDocGlossaryBusy(`AI đang chuẩn hoá ${cands.length} cụm thuật ngữ…`);
        const context = `${currentFileName} — ${pages.slice(0, 3).join(' ').replace(/\s+/g, ' ').slice(0, 300)}`;
        const res = await (translationService.current as any).buildDocumentGlossary(cands, context, selectedEngine);
        if (!res?.length) { if (force) showToast('AI không trả về thuật ngữ nào.', 'info'); return; }
        // giữ các dòng người dùng đã tự sửa (không bị ghi đè)
        const prev = getDocGlossaryText(glossaryDocKey);
        const have = new Set(prev.split('\n').filter(l => !l.trim().startsWith('#')).map(l => l.split(/[=~]/)[0].trim().toLowerCase()).filter(Boolean)); // v13: tính cả dòng "~"
        const lines = res.filter((r: any) => !have.has(r.en.toLowerCase())).map((r: any) => `${r.en} = ${r.vi}`);
        const head = prev.trim() ? prev.trim() : `# Thuật ngữ riêng của "${currentFileName || 'tài liệu'}" — AI lập ${new Date().toLocaleDateString('vi-VN')} từ ${cands.length} cụm lặp lại. Sửa / xoá dòng sai rồi bấm Lưu. Bảng chung luôn được ưu tiên.`;
        const text = lines.length ? `${head}\n${lines.join('\n')}` : head;
        if (force) {
          // Người dùng bấm nút lập trong Cài đặt -> áp dụng ngay (đã chủ động)
          setDocGlossaryText(glossaryDocKey, text);
          setDocGlossaryTextState(text);
          setDocGlossaryPending('');
          try { localStorage.removeItem('mediTrans_docGlossaryPending_' + glossaryDocKey); } catch { /* ignore */ }
          showToast(`Đã lập bảng thuật ngữ cho tài liệu: ${lines.length} thuật ngữ. Xem / sửa trong Cài đặt → Bảng thuật ngữ.`, 'success');
        } else {
          // Tự lập khi dịch toàn bộ -> chỉ lưu dự thảo, chờ người dùng duyệt trong Cài đặt trước khi áp dụng
          try { localStorage.setItem('mediTrans_docGlossaryPending_' + glossaryDocKey, text); } catch { /* ignore */ }
          setDocGlossaryPending(text);
          showToast(`Đã lập dự thảo bảng thuật ngữ (${lines.length} thuật ngữ). Mở Cài đặt \u2192 Bảng thuật ngữ để xem và bấm Duyệt trước khi dùng cho bản dịch.`, 'info');
        }
      } catch (e: any) {
        console.warn('[MedTran] Lập bảng thuật ngữ tài liệu thất bại:', e);
        if (force) showToast(`Chưa lập được bảng thuật ngữ: ${e?.message || e}`, 'error');
      } finally {
        setDocGlossaryBusy(null);
        docGlossaryRunRef.current = null;
      }
    })();
    docGlossaryRunRef.current = run;
    return run;
  }, [pdfDoc, glossaryDocKey, currentFileName, selectedEngine, showToast]);
  /** Khởi chạy lập bảng thuật ngữ tài liệu ở chế độ nền (không chặn khởi động dịch toàn bộ). */
  const ensureDocGlossary = useCallback(() => {
    if (!autoDocGlossary || docGlossarySize(glossaryDocKey) > 0 || docGlossaryPending.trim()) return;
    void buildDocGlossary(false);
  }, [autoDocGlossary, buildDocGlossary, glossaryDocKey, docGlossaryPending]);
  useEffect(() => () => { if (toastTimerRef.current) clearTimeout(toastTimerRef.current); }, []);

  // Test Firebase connection
  useEffect(() => {
    setIsFirebaseConnected(true);
  }, []);

  // Sync folders for late upload selection
  useEffect(() => {
    if (!user) {
      setAllFolders([]);
      return;
    }

    if (isMysqlStore()) {
      // v11.15: thư mục lưu trên MySQL — tải lại khi có thay đổi
      let alive = true;
      const load = () => docStore.listAllFolders()
        .then(list => { if (alive) setAllFolders(list.map(f => ({ id: f.id, name: f.name, parentId: f.parentId }))); })
        .catch(e => console.warn('[docStore] Không tải được thư mục:', e));
      load();
      const off = docStore.onDocsChanged(load);
      return () => { alive = false; off(); };
    }

    const q = query(collection(db, `users/${user.uid}/folders`), orderBy('name'));
    return onSnapshot(q, (snapshot) => {
      const folderList = snapshot.docs.map(doc => ({
        id: doc.id,
        name: doc.data().name,
        parentId: doc.data().parentId
      }));
      setAllFolders(folderList);
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, `users/${user.uid}/folders`);
    });
  }, [user]);

  // Helper to get full folder path
  const getFolderPath = (folderId: string | null): string => {
    if (!folderId) return 'Của tôi';
    const folder = allFolders.find(f => f.id === folderId);
    if (!folder) return 'Không rõ';
    
    const path = [folder.name];
    let currentParentId = folder.parentId;
    
    // Guard against circular refs or too deep structure
    let depth = 0;
    while (currentParentId && depth < 20) {
      const parent = allFolders.find(f => f.id === currentParentId);
      if (parent) {
        path.unshift(parent.name);
        currentParentId = parent.parentId;
      } else {
        break;
      }
      depth++;
    }
    
    return path.join(' / ');
  };

  /**
   * v10.3: dọn dẹp chung MỌI lần đổi tài liệu (mở file cục bộ / từ Explorer / từ Drive / đóng file):
   *  - tăng thế hệ tài liệu (fileIdRef) để kết quả dịch muộn của tài liệu cũ bị bỏ qua,
   *  - huỷ dịch trang hiện tại, dịch trước VÀ dịch toàn bộ (trước đây dịch toàn bộ vẫn chạy và ghi vào tài liệu mới),
   *  - xoá yêu cầu dịch giữ định dạng toàn bộ đang chờ (trước đây tự chạy trên PDF mở sau),
   *  - xoá bản dịch đang hiển thị NGAY (cùng lượt render với đổi fileId → không lưu nhầm bản dịch cũ vào khoá mới).
   * Trả về số thế hệ mới để các bước bất đồng bộ phía sau kiểm tra.
   */
  const beginFileSwitch = (): number => {
    fileIdRef.current += 1;
    const gen = fileIdRef.current;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    preTranslateControllersRef.current.forEach(controller => controller.abort());
    preTranslateControllersRef.current.clear();
    if (bulkAbortControllerRef.current) {
      bulkAbortControllerRef.current.abort();
      bulkAbortControllerRef.current = null;
    }
    setIsBulkTranslating(false);
    setBulkTranslateStatus('idle');
    setBulkTranslateProgress(0);
    translatingPagesRef.current.clear();
    autoFailedPagesRef.current.clear();
    pageCacheRef.current.clear();
    setLayoutBulkRequest(null);
    setLayoutBulkState({ running: false, done: 0, total: 0 });
    translationsRef.current = {};
    setTranslations({});
    setActiveTranslation(null);
    setIsTranslating(false);
    setCurrentPage(1);
    setCurrentJob(1);
    setAutoTranslate(false);
    return gen;
  };

  /** v10.3: nạp bản dịch đã đệm trên máy SAU khi đã xoá, chỉ áp dụng nếu vẫn đang mở đúng tài liệu đó. */
  const loadCachedTranslationsFor = (keys: Array<string | null | undefined>, gen: number) => {
    void (async () => {
      for (const key of keys) {
        if (!key) continue;
        const cached = await getTranslationsCache(key);
        if (fileIdRef.current !== gen) return;
        if (cached && Object.keys(cached).length > 0) {
          // Bản dịch mới hơn (vừa dịch / từ đám mây) đã có trong state được ưu tiên
          setTranslations(prev => ({ ...cached, ...prev }));
          return;
        }
      }
    })();
  };

  const handleLocalFileOpen = async (localFile: File) => {
    // v10.3: dọn tài liệu cũ trước (huỷ dịch toàn bộ, xoá bản dịch, …)
    const gen = beginFileSwitch();
    setIsPdfLoading(true);
    setPdfError(null);
    setShowExplorer(false);
    setIsLocalOnly(true);
    setCurrentFileName(localFile.name);
    void logDocAction('view', { docName: localFile.name, detail: 'Tệp trên máy (chưa lưu)' });
    
    // On mobile, switch to split view automatically when opening a file
    if (window.innerWidth < 768) {
      setMobileViewMode('split');
    } else {
      // v12.12: máy tính bảng / máy tính → mở sẵn khung dịch bên cạnh (trước đây máy tính bảng dọc chỉ thấy PDF, không biết dịch ở đâu)
      setShowTranslationPanel(true);
    }
    
    // Generate a temporary docId for local file
    const docId = `local_${localFile.name.replace(/[^a-zA-Z0-9]/g, '_')}_${localFile.size}`;
    setFileId(docId);
    setFileOwnerId(user?.uid || null);
    // v10.3: phiên đang mở là file cục bộ này (trước đây còn giữ fileData/Drive của tài liệu cũ)
    activeFileDataRef.current = null;
    activeDriveFileRef.current = null;
    activeFileBufferRef.current = null;
    localFile.arrayBuffer().then(buf => {
      if (fileIdRef.current === gen) activeFileBufferRef.current = buf;
    }).catch(() => { /* chỉ để lưu phiên */ });

    setFile(localFile);
    // v10.3: nạp bản dịch đã đệm (trước đây file cục bộ không bao giờ nạp lại bản dịch đệm)
    loadCachedTranslationsFor([docId], gen);

    try {
      if (fileUrl) URL.revokeObjectURL(fileUrl);
      const url = URL.createObjectURL(localFile);
      setFileUrl(url);
      
      dlog(`[MedTran] Loading local PDF: ${localFile.name}`);

      const pdf = await loadPdfSafe({ ...PDFJS_SAFE_OPTIONS, // v10.3: tắt eval (CVE-2024-4367)
        url,
        cMapUrl: PDFJS_CMAP_URL,
        cMapPacked: true,
        disableAutoFetch: false,
        disableStream: false,
      });
      // v10.3: người dùng đã mở tài liệu khác trong lúc tải → bỏ bản này
      if (fileIdRef.current !== gen) { pdf.destroy().catch(() => {}); return; }
      setPdfDoc(pdf);
      setNumPages(pdf.numPages);
    } catch (error: any) {
      console.error("Error loading local PDF:", error);
      setPdfError(`Không thể tải file PDF cục bộ: ${error.message || "Lỗi không xác định"}`);
    } finally {
      setIsPdfLoading(false);
    }
  };

  const startUpload = async (fileToUpload: File | null, folderId: string | null) => {
    // Immediately close folder select modal
    setShowFolderSelectModal(false);
    // v17: không có tệp (trước đây báo lỗi ngầm, người dùng thấy "bấm không được gì")
    if (!fileToUpload) {
      showToast('Không còn dữ liệu tệp này trong bộ nhớ. Mở lại tệp PDF rồi bấm Lưu lên Drive.', 'error');
      return;
    }

    const user = auth.currentUser;
    if (!user) {
      showToast("Vui lòng đăng nhập để lưu tệp lên Google Drive.", "info");
      return;
    }
    // v12.10: chỉ lúc này mới hỏi quyền Google Drive
    if (!(await ensureDriveAccess('save'))) {
      showToast("Chưa lưu lên Drive. Bạn vẫn có thể mở PDF trên máy để dịch ngay.", "info");
      return;
    }

    const taskId = Math.random().toString(36).substring(7);
    const newTask: UploadTask = {
      id: taskId,
      fileName: fileToUpload.name,
      status: 'uploading',
      progress: 0
    };

    setUploadTasks(prev => [newTask, ...prev]);

    try {
      // Upload directly to user's Google Drive
      const uploadedDriveFile = await uploadFileToDrive(fileToUpload);

      try {
        if (isMysqlStore()) {
          await docStore.createDoc({
            name: fileToUpload.name, folderId, driveFileId: uploadedDriveFile.id,
            downloadUrl: uploadedDriveFile.webViewLink || '', size: fileToUpload.size, type: fileToUpload.type || 'application/pdf',
          });
        } else await addDoc(collection(db, `users/${user.uid}/documents`), {
          name: fileToUpload.name,
          folderId: folderId,
          ownerId: user.uid,
          sharedWith: [],
          driveFileId: uploadedDriveFile.id,
          downloadUrl: uploadedDriveFile.webViewLink || '',
          size: fileToUpload.size,
          type: fileToUpload.type,
          createdAt: serverTimestamp()
        });
      } catch (error: any) {
        console.warn("Could not save document record to Firestore:", error);
      }
      void logDocAction('save_drive', { docName: fileToUpload.name, docId: uploadedDriveFile.id });

      setIsLocalOnly(false);

      setUploadTasks(prev => prev.map(t => 
        t.id === taskId ? { ...t, status: 'success' } : t
      ));

      // Auto dismiss success toast quickly after 1.5s
      setTimeout(() => {
        setUploadTasks(prev => prev.filter(t => t.id !== taskId));
      }, 1500);
    } catch (error: any) {
      console.error("Error uploading to Google Drive:", error);
      void logDocAction('save_drive', { docName: fileToUpload.name, ok: false, detail: errText(error) });
      setUploadTasks(prev => prev.map(t => 
        t.id === taskId ? { ...t, status: 'error' } : t
      ));
      showToast(`Lỗi tải lên Google Drive: ${error.message || 'Lỗi không xác định'}`, 'error');
    }
  };

  /**
   * v17: tệp để "Lưu lên Drive" khi ĐANG ĐỌC một PDF mở từ máy.
   * Trước đây dùng thẳng biến file: sau khi trang tải lại (khôi phục phiên đọc, hay gặp trên điện thoại khi chuyển qua
   * cửa sổ Google rồi quay lại) biến này rỗng nên bấm lưu không có tác dụng; trên điện thoại tệp gốc cũng có thể
   * không đọc lại được nữa. Nay ưu tiên bản PDF đã nạp sẵn trong bộ nhớ, giống cách lưu từ trang chủ (tệp vừa chọn).
   */
  const getOpenLocalFileForUpload = (): File | null => {
    const buf = activeFileBufferRef.current;
    const name = currentFileName || file?.name || 'tai-lieu.pdf';
    if (buf && buf.byteLength > 0) return new File([buf], name, { type: 'application/pdf' });
    return file;
  };

  const dismissUploadTask = (id: string) => {
    setUploadTasks(prev => prev.filter(t => t.id !== id));
  };

  useEffect(() => {
    const checkKey = async () => {
      if (translationService.current) {
        const hasKey = await translationService.current.hasApiKey();
      }
    };
    checkKey();
  }, [selectedEngine, engineKeys]);

  const [serviceStatus, setServiceStatus] = useState<{model: string, totalKeys: number, activeKeys: number, lastUsedSuffix: string} | null>(null);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const isFullScreenRef = useRef(false);

  // Periodic status update
  useEffect(() => {
    const updateStatus = () => {
      if (translationService.current instanceof GeminiService) {
        const next = (translationService.current as GeminiService).getStatusInfo();
        // v10.3: chỉ cập nhật state khi có trường thay đổi (trước đây App render lại mỗi 2 giây)
        setServiceStatus(prev => (prev && next &&
          prev.model === next.model && prev.totalKeys === next.totalKeys &&
          prev.activeKeys === next.activeKeys && prev.lastUsedSuffix === next.lastUsedSuffix) ? prev : next);
      }
    };
    const interval = setInterval(updateStatus, 2000);
    return () => clearInterval(interval);
  }, []);

  const toggleFullScreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        }
      }
    } catch (err) {
      console.error(`Error attempting to enable full-screen mode: ${err}`);
      // Fallback to internal state if native fails (e.g. in some iframe environments)
      setIsFullScreen(!isFullScreen);
    }
  };

  useEffect(() => {
    const handleFullScreenChange = () => {
      const isNativeFull = !!document.fullscreenElement;
      setIsFullScreen(isNativeFull);
      isFullScreenRef.current = isNativeFull;
      if (isNativeFull) {}
    };

    document.addEventListener('fullscreenchange', handleFullScreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullScreenChange);
  }, []);
  const [showTranslationPanel, setShowTranslationPanel] = useState(false);
  const [mobileViewMode, setMobileViewMode] = useState<'pdf' | 'translation' | 'split'>('pdf');
  // v11.4.1: chế độ xem khi TOÀN MÀN HÌNH (máy tính bảng / máy tính): chỉ PDF · đôi · chỉ bản dịch — riêng với chế độ điện thoại
  // v11.5.2: mỗi lần VÀO toàn màn hình luôn bắt đầu ở chế độ ĐÔI (PDF + bản dịch), không nhớ lựa chọn cũ
  const [fsViewMode, setFsViewMode] = useState<'pdf' | 'translation' | 'split'>('split');
  useEffect(() => {
    if (isFullScreen) setFsViewMode('split');
    try { localStorage.removeItem('mediTrans_fsViewMode'); } catch { /* ignore */ }
  }, [isFullScreen]);
  const viewMode = isFullScreen ? fsViewMode : mobileViewMode;
  const fsViewModeRef = useRef(fsViewMode);
  fsViewModeRef.current = fsViewMode;
  const setViewMode = (m: 'pdf' | 'translation' | 'split') => (isFullScreen ? setFsViewMode(m) : setMobileViewMode(m));
  const [isBulkTranslating, setIsBulkTranslating] = useState(false);
  const [showBulkConfirm, setShowBulkConfirm] = useState(false);
  const [bulkTranslateProgress, setBulkTranslateProgress] = useState(0);
  const [bulkTranslateStatus, setBulkTranslateStatus] = useState<'translating' | 'completed' | 'failed' | 'idle'>('idle');
  const shouldAutoBulkRef = useRef(false);
  
  const [autoTranslate, setAutoTranslate] = useState(false);
  const [autoTranslateLookAhead, setAutoTranslateLookAhead] = useState(3); // Reduced for quota efficiency
  const [zoom, setZoom] = useState(0.82); // Default to 82% as requested
  const [isAutoFit, setIsAutoFit] = useState(true);
  
  const [isPanning, setIsPanning] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0, scrollLeft: 0, scrollTop: 0 });

  const [isPdfLoading, setIsPdfLoading] = useState(false);
  const [isRendering, setIsRendering] = useState(false);
  const isRenderingRef = useRef(false);
  const renderRequestIdRef = useRef(0);
  const [pdfError, setPdfError] = useState<string | null>(null);
  // v10.0: mở tài liệu Google Drive khi chưa cấp quyền → tự mở cửa sổ xin quyền; trình duyệt chặn cửa sổ bật lên thì
  // hiện nút "Cấp quyền Google Drive" ngay trong hộp lỗi. Cấp xong tự tải lại đúng tài liệu đó.
  const [driveReauth, setDriveReauth] = useState<{ retry: () => void; busy: boolean } | null>(null);
  // v12.10: hỏi quyền Google Drive đúng lúc (lưu / mở tài liệu đã lưu / chia sẻ) bằng hộp giải thích của MedTran
  const [driveConsent, setDriveConsent] = useState<{ reason: DriveConsentReason; resolve: (ok: boolean) => void } | null>(null);
  const ensureDriveAccess = async (reason: DriveConsentReason): Promise<boolean> => {
    if (await hasDriveAccess()) return true;
    return new Promise<boolean>(resolve => setDriveConsent({ reason, resolve }));
  };
  const requestDriveAccess = async (retry: () => void, auto: boolean) => {
    setDriveReauth({ retry, busy: true });
    try {
      await connectGoogleDrive();
      setDriveReauth(null);
      setPdfError(null);
      retry();
    } catch (e: any) {
      setDriveReauth({ retry, busy: false });
      if (!auto) showToast(e?.message || 'Chưa cấp được quyền Google Drive.', 'error');
    }
  };
  
  const [fontSize, setFontSize] = useState<number>(() => {
    return Number(localStorage.getItem('mediTrans_fontSize')) || 15;
  });
  
  useEffect(() => {
    localStorage.setItem('mediTrans_fontSize', fontSize.toString());
  }, [fontSize]);

  const [fontFamily, setFontFamily] = useState<string>(() => {
    return localStorage.getItem('mediTrans_fontFamily') || 'Inter';
  });
  
  useEffect(() => {
    localStorage.setItem('mediTrans_fontFamily', fontFamily);
  }, [fontFamily]);
  
  // PDF Rendering Cache to prevent re-loading same pages during navigation
  const pageCacheRef = useRef<Map<number, { canvas: HTMLCanvasElement, zoom: number, textContent: any }>>(new Map());
  const CACHE_SIZE_LIMIT = 8; // Keep last 8 pages in memory for instant switching

  const [isAuthReady, setIsAuthReady] = useState(false);
  const [userRole, setUserRole] = useState<'admin' | 'deputy' | 'user' | null>(null);
  useEffect(() => { userRoleRef.current = userRole; }, [userRole]);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [allUsers, setAllUsers] = useState<any[]>([]);
  type UsersFetchMode = 'open' | 'soft' | 'force';
  const [currentUserProfile, setCurrentUserProfile] = useState<UserProfile | null>(null);
  const [isUserProfileLoaded, setIsUserProfileLoaded] = useState(false);
  const [systemShopAiKeys, setSystemShopAiKeys] = useState<SystemShopAiKey[]>([]);
  const [userKeysMap, setUserKeysMap] = useState<Record<string, { freeCount: number; shopAiCount: number; supportCount?: number }>>({});

  // Level 6 = Quản trị viên chính, Level 5 = Quản trị, Level 1–4 = Thành viên / Gói dịch vụ (xem services/levels.ts)
  const effectiveUserLevel = useMemo(() => {
    if (isPrimaryAdminUser(user)) return 6;
    if (userRole === 'admin' || userRole === 'deputy') return 5;
    return getEffectiveUserLevel(currentUserProfile, false);
  }, [user, userRole, currentUserProfile]);
  const isStaff = effectiveUserLevel >= 5;
  // v12.20: quyền theo nhóm quản trị (máy chủ quyết định; chưa tải xong thì coi như đủ quyền để không khoá nhầm)
  const [staffPerms, setStaffPerms] = useState<{ primary: boolean; perms: string[]; roleName: string } | null>(null);
  useEffect(() => {
    if (!user || !isStaff) { setStaffPerms(null); setStaffAccess(null); return; }
    let alive = true;
    (async () => {
      try {
        const token = await user.getIdToken();
        const r = await fetch('/api/admin/admin-roles?me=1', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (!r.ok) return;
        const j = await r.json();
        if (alive) {
          const v = { primary: j.primary === true, perms: Array.isArray(j.perms) ? j.perms : [], roleName: String(j.roleName || '') };
          setStaffPerms(v);
          setStaffAccess({ primary: v.primary, perms: v.perms });
        }
      } catch { /* giữ mặc định */ }
    })();
    return () => { alive = false; };
  }, [user, isStaff]);
  const staffCan = useCallback((p: string) => isStaff && (effectiveUserLevel >= 6 || !staffPerms || staffPerms.primary || staffPerms.perms.includes(p)), [isStaff, effectiveUserLevel, staffPerms]);
  useEffect(() => {
    if (!upgradeInit || !user || !isUserProfileLoaded) return;
    try { sessionStorage.removeItem('medtran_pending_upgrade'); } catch { /* */ }
    setShowUpgradeModal(true);
  }, [upgradeInit, user, isUserProfileLoaded]);
  // v12.5.3: trình duyệt gắn trong Telegram / Zalo / Facebook… — Google chặn đăng nhập ở đây
  const inAppBrowser = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const ua = navigator.userAgent || '';
    if ((window as any).TelegramWebviewProxy || /Telegram/i.test(ua)) return 'Telegram';
    if (/Zalo/i.test(ua)) return 'Zalo';
    if (/FBAN|FBAV|FB_IAB|Messenger/i.test(ua)) return 'Facebook';
    if (/Instagram/i.test(ua)) return 'Instagram';
    if (/\bLine\//i.test(ua)) return 'LINE';
    return '';
  }, []);
  const [linkCopied, setLinkCopied] = useState(false);
  const isFullAdmin = effectiveUserLevel >= 5;
  const appSettings = useAppSettings();
  useEffect(() => {
    if (!user?.uid) return;
    return subscribeAppSettings();
  }, [user?.uid]);

  // v11.21: thông báo của Quản trị — chuông có số chưa đọc; thông báo mới (bật "tự hiện") mở cửa sổ một lần mỗi phiên
  // v12.2: trợ lý MedTran (public/medtran-assistant.js) — nút nổi ở màn hình tài liệu; khi đang đọc tài liệu thì ẩn nút nổi,
  // mở bằng nút trên thanh menu (máy tính) hoặc bảng Tài khoản (điện thoại)
  const [assistantOn, setAssistantOn] = useState(false);
  const [feedbackOn, setFeedbackOn] = useState(false);
  useEffect(() => {
    const w = window as any;
    const onReady = (e: any) => { setAssistantOn(!!e?.detail?.enabled); setFeedbackOn(!!e?.detail?.feedback); };
    window.addEventListener('medtran-assistant-ready', onReady);
    if (!document.getElementById('medtran-assistant-js')) {
      const sc = document.createElement('script');
      sc.id = 'medtran-assistant-js';
      sc.src = '/medtran-assistant.js?v=12.8.0';
      sc.defer = true;
      sc.dataset.where = 'app';
      sc.dataset.launcher = '0';
      document.body.appendChild(sc);
    } else {
      if (w.MedTranAssistant?.isEnabled?.()) setAssistantOn(true);
      if (w.MedTranAssistant?.isFeedbackEnabled?.()) setFeedbackOn(true);
    }
    return () => window.removeEventListener('medtran-assistant-ready', onReady);
  }, []);
  useEffect(() => {
    const w = window as any;
    w.MedTranAssistant?.setTokenProvider?.(async () => auth.currentUser ? auth.currentUser.getIdToken() : null);
    w.MedTranAssistant?.setLauncherVisible?.(false); // v12.5.5: trong ứng dụng chỉ mở từ nút trên thanh trên cùng
  }, [assistantOn, file, user?.uid]);

  const announcements = useAnnouncements(appSettings, user?.uid); // v16.1: đã đọc tính theo từng tài khoản
  const personalNotices = usePersonalNotices(user?.uid);
  const bellCount = announcements.unreadCount + personalNotices.unreadCount;
  const [showAnnouncements, setShowAnnouncements] = useState(false);
  // v12.5.2: có kết quả duyệt nâng cấp chưa đọc → tự mở chuông thông báo (một lần mỗi thông báo)
  const noticeShownRef = useRef<Set<string>>(new Set());
  const noticeToastRef = useRef(false);
  useEffect(() => {
    const fresh = personalNotices.unread.filter(n => n.status !== 'pending' && !noticeShownRef.current.has(n.id));
    if (!fresh.length) return;
    // v13: đang mở tài liệu → không bật hộp lớn giữa chừng, chỉ báo nhỏ; hộp lớn mở khi về trang chủ
    if (pdfDoc) {
      if (!noticeToastRef.current) { noticeToastRef.current = true; showToast('Bạn có thông báo mới. Bấm chuông để xem.', 'info'); }
      return;
    }
    fresh.forEach(n => noticeShownRef.current.add(n.id));
    setShowAnnouncements(true);
  }, [personalNotices.unread, pdfDoc]);
  // v13: có kết quả xin thêm trang dịch thử, vừa được cấp hay bị thu hồi key hỗ trợ / nâng cấp → hỏi lại máy chủ (một lần mỗi thông báo)
  const trialNoticeRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const fresh = personalNotices.unread.filter(n => ((n as any).kind === 'trial' || (n as any).kind === 'keysupport' || ((n as any).kind === 'upgrade' && n.status === 'approved')) && n.status !== 'pending' && !trialNoticeRef.current.has(n.id));
    if (!fresh.length) return;
    fresh.forEach(n => trialNoticeRef.current.add(n.id));
    window.dispatchEvent(new Event('meditrans:system-pool-changed'));
  }, [personalNotices.unread]);
  const annAutoShownRef = useRef<string | null>(null);
  useEffect(() => {
    if (!user?.uid || !isUserProfileLoaded || annAutoShownRef.current === user.uid || pdfDoc) return;
    if (announcements.unread.some(a => a.popup)) {
      annAutoShownRef.current = user.uid;
      setShowAnnouncements(true);
    }
  }, [user?.uid, isUserProfileLoaded, announcements.unread, pdfDoc]);
  const unreadAnnouncementKeys = useMemo(() => new Set(announcements.unread.map(announcementSeenKey)), [announcements.unread]);
  const closeAnnouncements = () => { announcements.markAllSeen(); void personalNotices.markAllRead(); setShowAnnouncements(false); };

  // v11.21: đang chạy thử → máy chủ tặng Level ưu đãi (một lần mỗi tài khoản); người dùng không phải làm gì
  const launchGiftTriedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!user?.uid || !isUserProfileLoaded || !currentUserProfile || isStaff) return;
    if (!isDemoActive(appSettings) || appSettings.launch.demo.giftDays <= 0) return;
    if (currentUserProfile.launchGiftAt || launchGiftTriedRef.current === user.uid) return;
    launchGiftTriedRef.current = user.uid;
    (async () => {
      try {
        const token = await user.getIdToken();
        const r = await fetch('/api/site', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ type: 'launchGift' }),
        });
        const j = await r.json().catch(() => null);
        if (j?.granted) {
          showToast(`Chào mừng bạn dùng thử MedTran: tài khoản được tặng Level ${j.level} trong ${j.days} ngày (đến ${new Date(j.until).toLocaleDateString('vi-VN')}).`, 'success');
        } else if (j?.reason === 'noprofile') {
          launchGiftTriedRef.current = null; // hồ sơ vừa tạo, thử lại ở lần cập nhật sau
        }
      } catch (e) {
        console.warn('[launchGift] Không nhận được ưu đãi chạy thử:', e);
      }
    })();
  }, [user, isUserProfileLoaded, currentUserProfile, isStaff, appSettings]);
  const hasCloudStorage = useMemo(
    () => hasCloudStorageAccess(currentUserProfile, effectiveUserLevel),
    [currentUserProfile, effectiveUserLevel]
  );
  useEffect(() => { effectiveLevelRef.current = effectiveUserLevel; }, [effectiveUserLevel]);
  useEffect(() => { hasCloudStorageRef.current = hasCloudStorage; }, [hasCloudStorage]);
  // Nạp số trang đã lưu online dùng thử cho tài khoản chưa kích hoạt gói Lưu trữ bản dịch
  useEffect(() => {
    cloudKeysRef.current = null; setCloudKeys(null);
    if (!user || hasCloudStorage) return;
    if (isMysqlStore()) {
      getCloudSlots().then(k => { cloudKeysRef.current = k; setCloudKeys(k); }).catch(() => { /* lần lưu đầu sẽ cập nhật */ });
      return;
    }
    getDoc(doc(db, 'users', user.uid, 'cloudQuota', 'pages'))
      .then(snap => { const k = snap.exists() && Array.isArray(snap.data().pages) ? (snap.data().pages as string[]) : []; cloudKeysRef.current = k; setCloudKeys(k); })
      .catch(() => { /* chưa đọc được: lần lưu đầu sẽ thử lại */ });
  }, [user?.uid, hasCloudStorage]);
  useEffect(() => {
    const onLimit = (e: Event) => {
      const limit = (e as CustomEvent).detail?.limit ?? capsFor(1).cloudSavePages;
      // v13: chỉ báo 1 lần mỗi phiên (trước đây hiện lại mỗi lần đổi chế độ / dịch xong)
      try { if (sessionStorage.getItem('mt_cloud_cap_told')) return; sessionStorage.setItem('mt_cloud_cap_told', '1'); } catch { /* */ }
      showToast(`Tài khoản chưa kích hoạt gói Lưu trữ bản dịch và đã dùng hết ${limit} trang lưu online dùng thử. Trang mới vẫn dịch bình thường nhưng chỉ lưu trên máy này. Hãy nâng cấp gói Lưu trữ bản dịch để đồng bộ không giới hạn.`, 'info');
    };
    window.addEventListener('meditran:cloud-limit', onLimit);
    return () => window.removeEventListener('meditran:cloud-limit', onLimit);
  }, []);
  // v11.20: chưa cấu hình máy chủ lưu trữ (bản xem trước / thiếu VITE_TRANSLATION_API_URL) → báo một lần mỗi phiên
  useEffect(() => {
    if (!user || isMysqlStore()) return;
    try { if (sessionStorage.getItem('mt_nostore_notice')) return; sessionStorage.setItem('mt_nostore_notice', '1'); } catch { /* */ }
    showToast('Bản này chưa kết nối máy chủ lưu trữ (thiếu VITE_TRANSLATION_API_URL): tài liệu và bản dịch chỉ lưu trên máy này, không lưu lên tài khoản.', 'info');
  }, [user?.uid]);
  // v11.18: trang đã được lưu từ máy khác → không ghi đè, báo người dùng tải lại (mỗi tài liệu báo một lần)
  const conflictNoticeRef = useRef<string>('');
  useEffect(() => {
    const onConflict = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (conflictNoticeRef.current === `${d.ownerId}/${d.docId}`) return;
      conflictNoticeRef.current = `${d.ownerId}/${d.docId}`;
      showToast(String(d.message || 'Có trang đã được lưu từ máy khác. Tải lại tài liệu để xem bản mới nhất.'), 'info');
    };
    window.addEventListener('meditran:page-conflict', onConflict);
    return () => window.removeEventListener('meditran:page-conflict', onConflict);
  }, []);
  const levelCaps = capsFor(effectiveUserLevel);
  // v11.20: màn hình hẹp (< 768px) theo dõi khi xoay máy / đổi cỡ cửa sổ (trước đây đọc window.innerWidth lúc render)
  const [isNarrow, setIsNarrow] = useState<boolean>(() => typeof window !== 'undefined' && window.innerWidth < 768);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const on = () => setIsNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  // v11.20: cài đặt chia nhóm + số luồng dịch do người dùng chọn (0 = tự động; luôn ≤ trần của Level)
  const [settingsTabRaw, setSettingsTab] = useState<'translate' | 'glossary' | 'display' | 'document' | 'account'>('translate');
  const settingsTab = settingsTabRaw === 'document' && !pdfDoc ? 'translate' : settingsTabRaw;
  const [userThreads, setUserThreads] = useState<number>(() => {
    try { const n = parseInt(localStorage.getItem('mediTrans_threads') || '0', 10); return Number.isFinite(n) && n > 0 ? n : 0; } catch { return 0; }
  });
  const changeUserThreads = (n: number) => {
    setUserThreads(n);
    try { localStorage.setItem('mediTrans_threads', String(n)); } catch { /* */ }
  };
  const threadChoices = useMemo(() => {
    const max = levelCaps.maxThreads;
    const list = [0, ...Array.from({ length: Math.min(max, 8) }, (_, i) => i + 1)];
    for (const n of [12, 16, 24, 32, 48, 64]) if (n > 8 && n <= max) list.push(n);
    return list;
  }, [levelCaps.maxThreads]);
  /** Số luồng thực dùng: người dùng chọn (trong trần Level) hoặc giá trị tự động */
  const pickThreads = (auto: number) => userThreads > 0 ? Math.max(1, Math.min(userThreads, levelCaps.maxThreads)) : auto;
  // v11.20: menu tài khoản trên điện thoại khi đang mở PDF (thanh đầu trang bị ẩn)
  const [showMobileAccount, setShowMobileAccount] = useState(false);
  // Số luồng không vượt mức của cấp (Level 1–2: 3 luồng; Level 3: 6 luồng; Level 4+: tuỳ chỉnh tới trần của cấp)
  useEffect(() => {
    if (getProxyMaxConcurrent() > levelCaps.maxThreads) setProxyMaxConcurrent(levelCaps.maxThreads);
  }, [levelCaps.maxThreads]);

  const dailyQuota = useDailyUsage(user?.uid, effectiveUserLevel);

  useEffect(() => {
    localStorage.setItem('mediTrans_selectedEngine', selectedEngine);
  }, [selectedEngine]);

  const clearLocalProxyStorage = useCallback(() => {
    try {
      localStorage.removeItem('mediTrans_providerId');
      localStorage.removeItem('mediTrans_customBaseUrl');
      localStorage.removeItem('mediTrans_customOpenAIModelNormal');
      localStorage.removeItem('mediTrans_customOpenAIModel');
      localStorage.removeItem('mediTrans_customOpenAIModelDeep');
      localStorage.removeItem('mediTrans_proxyModelLayout');
      localStorage.removeItem('mediTrans_proxyModelOcr');
      localStorage.removeItem('mediTrans_proxyModelReview');
      localStorage.removeItem('mediTrans_proxyMaxConcurrent');
    } catch { /* ignore */ }
    setProxyMaxConcurrent(DEFAULT_PROXY_ENGINE_CONFIG.maxConcurrent);
    try { localStorage.removeItem('mediTrans_proxyMaxConcurrent'); } catch { /* ignore */ }
  }, []);

  const applyProxyConfigToLocalStorage = useCallback((cfg: ProxyEngineConfig) => {
    try {
      localStorage.setItem('mediTrans_providerId', cfg.provider || 'shopaikey');
      localStorage.setItem('mediTrans_customBaseUrl', cfg.baseUrl || DEFAULT_PROXY_ENGINE_CONFIG.baseUrl);
      localStorage.setItem('mediTrans_customOpenAIModelNormal', cfg.modelNormal || '');
      localStorage.setItem('mediTrans_customOpenAIModel', cfg.modelNormal || '');
      localStorage.setItem('mediTrans_customOpenAIModelDeep', cfg.modelDeep || '');
      if (cfg.modelLayout) localStorage.setItem('mediTrans_proxyModelLayout', cfg.modelLayout);
      else localStorage.removeItem('mediTrans_proxyModelLayout');
      if (cfg.modelOcr) localStorage.setItem('mediTrans_proxyModelOcr', cfg.modelOcr);
      else localStorage.removeItem('mediTrans_proxyModelOcr');
      if (cfg.modelReview) localStorage.setItem('mediTrans_proxyModelReview', cfg.modelReview);
      else localStorage.removeItem('mediTrans_proxyModelReview');
    } catch { /* ignore */ }
    setProxyMaxConcurrent(cfg.maxConcurrent || DEFAULT_PROXY_ENGINE_CONFIG.maxConcurrent);
  }, []);

  useEffect(() => {
    if (!isAuthReady) return;
    if (!user) {
      setProxyConfig(DEFAULT_PROXY_ENGINE_CONFIG);
      setCustomBaseUrl(DEFAULT_PROXY_ENGINE_CONFIG.baseUrl);
      setCustomOpenAIModelNormal(DEFAULT_PROXY_ENGINE_CONFIG.modelNormal);
      setCustomOpenAIModelDeep(DEFAULT_PROXY_ENGINE_CONFIG.modelDeep);
      setProxyMaxConcurrentInput(String(DEFAULT_PROXY_ENGINE_CONFIG.maxConcurrent));
      setShowProxyModal(false);
      clearLocalProxyStorage();
      return;
    }
    if (!isUserProfileLoaded) return;

    if (effectiveUserLevel < 4) {
      setProxyConfig(DEFAULT_PROXY_ENGINE_CONFIG);
      setCustomBaseUrl(DEFAULT_PROXY_ENGINE_CONFIG.baseUrl);
      setCustomOpenAIModelNormal(DEFAULT_PROXY_ENGINE_CONFIG.modelNormal);
      setCustomOpenAIModelDeep(DEFAULT_PROXY_ENGINE_CONFIG.modelDeep);
      setProxyMaxConcurrentInput(String(DEFAULT_PROXY_ENGINE_CONFIG.maxConcurrent));
      setShowProxyModal(false);
      clearLocalProxyStorage();
      return;
    }

    const applyRemote = (exists: boolean, d: Partial<ProxyEngineConfig>) => {
      if (exists) {
        const maxConc = Number.isFinite(Number(d.maxConcurrent))
          ? Math.max(1, Math.min(capsFor(effectiveUserLevel).maxThreads, Math.round(Number(d.maxConcurrent))))
          : DEFAULT_PROXY_ENGINE_CONFIG.maxConcurrent;
        const cfg: ProxyEngineConfig = {
          provider: String(d.provider || DEFAULT_PROXY_ENGINE_CONFIG.provider),
          baseUrl: String(d.baseUrl ?? DEFAULT_PROXY_ENGINE_CONFIG.baseUrl),
          modelNormal: String(d.modelNormal || ''),
          modelDeep: String(d.modelDeep || ''),
          modelLayout: String(d.modelLayout || ''),
          modelOcr: String(d.modelOcr || ''),
          modelReview: String(d.modelReview || ''),
          maxConcurrent: maxConc,
        };
        setProxyConfig(cfg);
        setCustomBaseUrl(cfg.baseUrl || DEFAULT_PROXY_ENGINE_CONFIG.baseUrl);
        setCustomOpenAIModelNormal(cfg.modelNormal);
        setCustomOpenAIModelDeep(cfg.modelDeep);
        setProxyMaxConcurrentInput(String(cfg.maxConcurrent));
        applyProxyConfigToLocalStorage(cfg);
      } else {
        setProxyConfig(DEFAULT_PROXY_ENGINE_CONFIG);
        setCustomBaseUrl(DEFAULT_PROXY_ENGINE_CONFIG.baseUrl);
        setCustomOpenAIModelNormal(DEFAULT_PROXY_ENGINE_CONFIG.modelNormal);
        setCustomOpenAIModelDeep(DEFAULT_PROXY_ENGINE_CONFIG.modelDeep);
        setProxyMaxConcurrentInput(String(DEFAULT_PROXY_ENGINE_CONFIG.maxConcurrent));
        applyProxyConfigToLocalStorage(DEFAULT_PROXY_ENGINE_CONFIG);
      }
    };

    if (isMysqlStore()) {
      // v11.15: cấu hình lưu trên MySQL — tải khi mở web và khi quay lại tab
      let alive = true;
      const load = () => docStore.getSetting<Partial<ProxyEngineConfig>>('proxyEngine')
        .then(d => { if (alive) applyRemote(!!d, d || {}); })
        .catch(err => console.warn('[ProxyConfig] Không tải được cấu hình:', err));
      load();
      const vis = () => { if (document.visibilityState === 'visible') load(); };
      document.addEventListener('visibilitychange', vis);
      return () => { alive = false; document.removeEventListener('visibilitychange', vis); };
    }

    const proxyDocRef = doc(db, 'users', user.uid, 'settings', 'proxyEngine');
    const unsub = onSnapshot(proxyDocRef, (snap) => {
      applyRemote(snap.exists(), (snap.exists() ? snap.data() : {}) as Partial<ProxyEngineConfig>);
    }, (err) => {
      console.warn('[ProxyConfig] Listener error:', err);
    });

    return () => unsub();
  }, [user, isAuthReady, isUserProfileLoaded, effectiveUserLevel, clearLocalProxyStorage, applyProxyConfigToLocalStorage]);

  const saveProxyEngineConfig = useCallback(async (patch: Partial<ProxyEngineConfig>) => {
    if (!user || effectiveUserLevel < 4) return;
    const merged: ProxyEngineConfig = {
      ...proxyConfigRef.current,
      ...patch,
    };
    const rawBase = (merged.baseUrl ?? '').trim();
    const validBaseUrl = rawBase === '' || /^https?:\/\/.+/i.test(rawBase)
      ? rawBase
      : DEFAULT_PROXY_ENGINE_CONFIG.baseUrl;
    const inferredProvider = (patch.provider || '').trim() || (validBaseUrl ? detectProvider(validBaseUrl).id : 'shopaikey') || 'custom';
    const maxConc = Number.isFinite(Number(merged.maxConcurrent))
      ? Math.max(1, Math.min(capsFor(effectiveUserLevel).maxThreads, Math.round(Number(merged.maxConcurrent))))
      : DEFAULT_PROXY_ENGINE_CONFIG.maxConcurrent;
    const normalized: ProxyEngineConfig = {
      provider: inferredProvider.slice(0, 64),
      baseUrl: validBaseUrl.slice(0, 512),
      modelNormal: (merged.modelNormal || '').trim().slice(0, 128),
      modelDeep: (merged.modelDeep || '').trim().slice(0, 128),
      modelLayout: (merged.modelLayout || '').trim().slice(0, 128),
      modelOcr: (merged.modelOcr || '').trim().slice(0, 128),
      modelReview: (merged.modelReview || '').trim().slice(0, 128),
      maxConcurrent: maxConc,
    };
    proxyConfigRef.current = normalized;
    setProxyConfig(normalized);
    setCustomBaseUrl(normalized.baseUrl || DEFAULT_PROXY_ENGINE_CONFIG.baseUrl);
    setCustomOpenAIModelNormal(normalized.modelNormal);
    setCustomOpenAIModelDeep(normalized.modelDeep);
    setProxyMaxConcurrentInput(String(normalized.maxConcurrent));
    applyProxyConfigToLocalStorage(normalized);

    try {
      if (isMysqlStore()) await docStore.setSetting('proxyEngine', normalized);
      else await setDoc(doc(db, 'users', user.uid, 'settings', 'proxyEngine'), {
        ...normalized,
        updatedAt: serverTimestamp(),
      });
    } catch (err: any) {
      console.error('[ProxyConfig] Failed to save per-account config:', err);
      if (isMysqlStore()) { showToast(err?.message || 'Không lưu được cấu hình máy dịch.', 'error'); return; }
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/settings/proxyEngine`);
    }
  }, [user, effectiveUserLevel, applyProxyConfigToLocalStorage]);
  const [authSyncError, setAuthSyncError] = useState<string | null>(null);
  const [apiActivationLink, setApiActivationLink] = useState<string | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeDatabaseId, setActiveDatabaseId] = useState<string | null>(null);
  const [isFetchingUsers, setIsFetchingUsers] = useState(false);
  const [adminUserSearch, setAdminUserSearch] = useState('');
  const [adminRoleFilter, setAdminRoleFilter] = useState<'all' | 'user' | 'admin' | 'blocked'>('all');
  const [adminNewUserEmail, setAdminNewUserEmail] = useState('');
  const [adminNewUserPassword, setAdminNewUserPassword] = useState('');
  const [adminNewUserDisplayName, setAdminNewUserDisplayName] = useState('');
  const [adminNewUserRole, setAdminNewUserRole] = useState<'user' | 'admin'>('user');
  const [pendingDeleteUid, setPendingDeleteUid] = useState<string | null>(null);
  const [pendingPasswordUid, setPendingPasswordUid] = useState<string | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [isCreatingUser, setIsCreatingUser] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [newPasswordValue, setNewPasswordValue] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authDisplayName, setAuthDisplayName] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showAdminNewUserPassword, setShowAdminNewUserPassword] = useState(false);
  const [showApiKeys, setShowApiKeys] = useState(false);
  
  const [ownedKeys, setOwnedKeys] = useState<any[]>([]);
  // Level 4+: key của từng hệ thống gọi đúng điểm gọi của hệ thống đó
  // v12.21: bỏ "API Base URL" chung → key cũ chưa ghi nhà cung cấp được gắn đúng nhà cung cấp nó đang gọi (một lần), để không đổi hành vi
  const providerMigratedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const legacyBase = (() => { try { return localStorage.getItem('mediTrans_customBaseUrl') || ''; } catch { return ''; } })();
    const legacyProvider = legacyBase ? (detectProvider(legacyBase).id || 'shopaikey') : 'shopaikey';
    const list = ownedKeys.map(k => {
      const isGem = k.engine === 'gemini' || k.provider === 'gemini' || isKnownGeminiPrefix(String(k.value || ''));
      if (isGem || (k.provider && k.provider !== '')) return k;
      const det = detectProviderFromKey(String(k.value || '')).provider;
      const provider = det !== 'shopaikey' ? det : legacyProvider;
      const patch: any = { provider };
      if (provider === 'custom' && legacyBase) patch.baseUrl = legacyBase.replace(/\/+$/, '');
      if (effectiveUserLevel >= 4 && k.id && !providerMigratedRef.current.has(k.id) && (provider !== 'custom' || patch.baseUrl)) {
        providerMigratedRef.current.add(k.id);
        updateDoc(doc(db, 'apiKeys', k.id), { ...patch, updatedAt: serverTimestamp() }).catch(() => { /* thử lại lần sau */ providerMigratedRef.current.delete(k.id); });
      }
      return { ...k, ...patch };
    });
    setKeyEndpoints(effectiveUserLevel >= 4 ? list : []);
  }, [ownedKeys, effectiveUserLevel]);
  const [sharedKeys, setSharedKeys] = useState<any[]>([]);
  const [isOwnedKeysLoaded, setIsOwnedKeysLoaded] = useState(false);
  const [keysLoadError, setKeysLoadError] = useState(''); // v14: đọc key lỗi (quyền / hết hạn mức) → báo rõ
  const [isSharedKeysLoaded, setIsSharedKeysLoaded] = useState(false);
  
  const isKeysLoading = user ? (!isOwnedKeysLoaded || !isSharedKeysLoaded) : false;

  // Trạng thái kho key hệ thống (ShopAIKey Pool): hỏi máy chủ vì người dùng thường không đọc được danh sách key hệ thống.
  // 'unknown' (chưa hỏi được / máy chủ lỗi) → vẫn cho dùng như cũ để không chặn nhầm.
  const [pendingKeyDeletes, setPendingKeyDeletes] = useState<Set<string>>(() => getPendingKeyDeletes());
  useEffect(() => {
    const sync = () => setPendingKeyDeletes(getPendingKeyDeletes());
    window.addEventListener(PENDING_DELETES_EVENT, sync);
    return () => window.removeEventListener(PENDING_DELETES_EVENT, sync);
  }, []);
  const [systemPool, setSystemPool] = useState<{ state: 'unknown' | 'on' | 'off'; activeCount?: number; support?: boolean; trial?: { left: number; total: number; request?: TrialRequestState } }>({ state: 'unknown' });
  useEffect(() => {
    if (!user) {
      setSystemPool({ state: 'unknown' });
      return;
    }
    let alive = true;
    const check = async () => {
      try {
        const token = await auth.currentUser?.getIdToken();
        if (!token) return;
        const r = await fetch('/api/ai/status', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (!r.ok) return;
        const j = await r.json();
        if (alive && typeof j?.available === 'boolean') setSystemPool({
          state: j.available ? 'on' : 'off', activeCount: Number(j.activeCount) || 0, support: j.support === true,
          ...(j?.trial && Number(j.trial.total) > 0 ? { trial: {
            left: Math.max(0, Number(j.trial.left) || 0), total: Number(j.trial.total),
            // v13: trạng thái yêu cầu xin thêm trang dịch thử gần nhất
            ...(j.trial.request && ['pending', 'approved', 'rejected'].includes(j.trial.request.status) ? { request: { status: j.trial.request.status, pages: Number(j.trial.request.pages) || undefined } } : {}),
          } } : {}),
        });
      } catch { /* mạng lỗi → giữ trạng thái cũ */ }
    };
    check();
    // v19.7: hỏi lại mỗi 10 phút (trước 5); quay lại thẻ thì chỉ hỏi khi lần trước đã quá 2 phút — mỗi lần hỏi tốn lượt đọc Firestore
    let lastAt = Date.now();
    const run = () => { lastAt = Date.now(); void check(); };
    const t = setInterval(run, 10 * 60 * 1000);
    const onFocus = () => { if (Date.now() - lastAt > 2 * 60 * 1000) run(); };
    const onPool = () => run();
    window.addEventListener('focus', onFocus);
    window.addEventListener('meditrans:system-pool-changed', onPool);
    return () => { alive = false; clearInterval(t); window.removeEventListener('focus', onFocus); window.removeEventListener('meditrans:system-pool-changed', onPool); };
  }, [user, effectiveUserLevel]);

  // v12.22: dịch thử miễn phí — chưa có key riêng, chưa được chia sẻ key hệ thống, còn trang dịch thử
  const hasOwnKeyValue = ownedKeys.some(k => !pendingKeyDeletes.has(k.id) && (k.value || '').trim());
  const trialActive = systemPool.state === 'off' && !!systemPool.trial && systemPool.trial.left > 0 && !hasOwnKeyValue;
  const trialEligible = systemPool.state === 'off' && !!systemPool.trial && !hasOwnKeyValue;
  const [trialIntro, setTrialIntro] = useState(false);
  const [trialEnded, setTrialEnded] = useState(false);
  // v13: xin thêm trang dịch thử cho riêng tài khoản này (quản trị duyệt ở Quản trị → Yêu cầu → Thêm trang dịch thử)
  const [showTrialRequest, setShowTrialRequest] = useState(false);
  const submitTrialRequest = useCallback(async (reason: string, note: string) => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error('Bạn đăng nhập lại rồi thử nhé.');
    const r = await fetch('/api/site', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ type: 'trialRequest', reason, note }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error || 'Chưa gửi được yêu cầu. Bạn thử lại sau ít phút.');
    setSystemPool(p => (p.trial ? { ...p, trial: { ...p.trial, request: { status: 'pending' } } } : p));
    setShowTrialRequest(false);
    showToast('Đã gửi yêu cầu thêm trang dịch thử. Kết quả sẽ hiện ở chuông thông báo.', 'success');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const openAddKeyForm = useCallback(() => { setShowApiSettings(true); setIsAddingKey(true); }, []);
  // v13: màn hình mua riêng gói Hỗ trợ lấy key (tách khỏi bảng giá các gói Level)
  const openKeySupport = useCallback(() => { setUpgradeInit({ pkg: 'keysupport' }); setShowUpgradeModal(true); }, []);
  useEffect(() => {
    const onLeft = (e: Event) => {
      const left = Number((e as CustomEvent).detail);
      if (Number.isFinite(left)) setSystemPool(p => (p.trial ? { ...p, trial: { ...p.trial, left: Math.max(0, left) } } : p));
    };
    const onUsed = () => {
      setSystemPool(p => (p.trial ? { ...p, trial: { ...p.trial, left: 0 } } : p));
      setTrialEnded(true);
    };
    window.addEventListener('mt-trial-left', onLeft);
    window.addEventListener('mt-trial-used', onUsed);
    return () => { window.removeEventListener('mt-trial-left', onLeft); window.removeEventListener('mt-trial-used', onUsed); };
  }, []);
  useEffect(() => {
    if (!user?.uid || !trialActive) return;
    const k = `mt_trial_intro_${user.uid}`;
    try { if (localStorage.getItem(k)) return; localStorage.setItem(k, '1'); } catch { /* */ }
    setTrialIntro(true);
  }, [user?.uid, trialActive]);
  useEffect(() => { setActiveDocKey((pdfDoc as any)?.fingerprints?.[0] || (pdfDoc as any)?.fingerprint || ''); }, [pdfDoc]);
  // v13: máy tính bảng / máy tính — tài liệu được mở lại sau khi tải lại trang cũng mở sẵn khung dịch (trước đây chỉ khi chọn tệp)
  useEffect(() => { if (pdfDoc && typeof window !== 'undefined' && window.innerWidth >= 768) setShowTranslationPanel(true); }, [pdfDoc]);

  const userKeys = useMemo(() => {
    // v12.21.4: kho chỉ hiện key CỦA MÌNH; key hệ thống chỉ hiện khi đang được chia sẻ / dùng được
    const combined = ownedKeys.filter(k => !pendingKeyDeletes.has(k.id));

    sharedSystemPoolRef.current = (systemPool.state === 'on' || trialActive) && !sysKeyUserOff;
    if (trialActive && systemPool.trial && !combined.find(k => k.id === 'system_proxy')) {
      combined.push({
        id: 'system_proxy',
        name: `Dịch thử miễn phí (còn ${systemPool.trial.left}/${systemPool.trial.total} trang)`,
        value: 'system_proxy',
        engine: 'shopaikey',
        ownerId: 'system',
        status: 'active',
        isSystem: true,
        trial: true,
        disabled: sysKeyUserOff,
      });
    }
    if (systemPool.state === 'on' && !combined.find(k => k.id === 'system_proxy')) {
      combined.push({
        id: 'system_proxy',
        name: systemPool.support ? 'Key hỗ trợ (đã mua)' : '[Hệ thống] Key Hệ Thống', // v13: gói Hỗ trợ lấy key
        value: 'system_proxy',
        engine: 'shopaikey',
        ownerId: 'system',
        status: 'active',
        isSystem: true,
        disabled: sysKeyUserOff, // người dùng tự tắt (lưu trên máy)
        poolActive: systemPool.activeCount
      });
    }

    // Level 1 & Level 2 chỉ được dùng tối đa 1 key Gemini miễn phí (key cũ nhất); các key thừa bị khoá
    if (effectiveUserLevel <= 2) {
      const ms = (k: any) => (typeof k?.createdAt?.toMillis === 'function' ? k.createdAt.toMillis() : Date.parse(String(k?.createdAt || '')) || 0);
      const own = combined.filter(k => !k.isSystem && k.id !== 'system_proxy' && !isKeyShopAIKey(k) && (k.value || '').trim()).sort((a, b) => ms(a) - ms(b));
      const keepId = own[0]?.id;
      return combined.map(k => (!k.isSystem && k.id !== 'system_proxy' && k.id !== keepId ? { ...k, levelLocked: true } : k));
    }

    return combined;
  }, [ownedKeys, effectiveUserLevel, systemPool, pendingKeyDeletes, sysKeyUserOff, trialActive]);

  // Ghi nhận loại từng key (Google Gemini Free / Proxy Engine) theo kho key
  useEffect(() => {
    const list = userKeys
      .filter(k => isKeyAllowedForLevel(k, effectiveUserLevel) && k.value?.trim())
      .map(k => ({ value: k.value, isProxy: isKeyShopAIKey(k) }));
    if (effectiveUserLevel >= 4) {
      const manualShop = engineKeys['shopaikey'] || (typeof window !== 'undefined' ? localStorage.getItem('mediTrans_shopAiKey') : '');
      if (manualShop && manualShop.trim()) list.push({ value: manualShop, isProxy: true });
    }
    GeminiService.registerKeyTypes(list);
  }, [userKeys, engineKeys, effectiveUserLevel]);

  const hasValidKeysForFolder = useCallback((folder: 'all' | 'gemini' | 'shopaikey') => {
    const folderVaultKeys = userKeys.filter(k => matchesKeyFolder(k, folder, effectiveUserLevel) && (k.id === 'system_proxy' || k.value?.trim()));
    if (folderVaultKeys.length > 0) return true;

    if (effectiveUserLevel >= 4 && (folder === 'shopaikey' || folder === 'all')) {
      const proxyManual = engineKeys['shopaikey'] || (typeof window !== 'undefined' ? localStorage.getItem('mediTrans_shopAiKey') : '');
      if (proxyManual && proxyManual.trim()) return true;
      return systemPool.state !== 'off';
    }

    return false;
  }, [userKeys, engineKeys, effectiveUserLevel, systemPool.state]);

  // v14: lý do cụ thể khi không có key dùng được (hiện ở khung dịch và trong lỗi dịch)
  const noKeyReason = useMemo(() => whyNoKey(
    userKeys.map(k => ({ value: k.value, disabled: k.disabled, levelLocked: (k as any).levelLocked, isProxy: isKeyShopAIKey(k), isSystem: !!k.isSystem || k.id === 'system_proxy' })),
    effectiveUserLevel, activeKeyFolder, keysLoadError,
  ), [userKeys, effectiveUserLevel, activeKeyFolder, keysLoadError]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { GeminiService.noKeyHint = noKeyReason; }, [noKeyReason]);

  const toggleAutoTranslate = useCallback(() => {
    if (!autoTranslate) {
      if (!hasValidKeysForFolder(activeKeyFolder)) {
        showToast(
          effectiveUserLevel < 4
            ? 'Chưa có Key Google Gemini miễn phí khả dụng. Vui lòng thêm key trong Kho API Key.'
            : 'Chưa có API Key khả dụng. Vui lòng thêm key trong Kho API Key hoặc liên hệ Quản trị viên.',
          'error'
        );
        setShowApiSettings(true);
        return;
      }
      showToast(
        'Đã bật Tự Động Dịch',
        'success'
      );
    }
    setAutoTranslate(prev => !prev);
  }, [autoTranslate, activeKeyFolder, hasValidKeysForFolder, effectiveUserLevel]);

  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(() => {
    return localStorage.getItem('selected_key_id');
  });

  // Auto-select key logic
  useEffect(() => {
    if (userKeys.length > 0) {
      const usableKeys = userKeys.filter(k => isKeyAllowedForLevel(k, effectiveUserLevel));
      const exists = usableKeys.some(k => k.id === selectedKeyId);
      if ((!selectedKeyId || !exists) && usableKeys.length > 0) {
        dlog(`[MedTran] Auto-selecting first available key: ${usableKeys[0].name}`);
        setSelectedKeyId(usableKeys[0].id);
      } else if (usableKeys.length === 0 && selectedKeyId) {
        setSelectedKeyId(null);
      }
    } else if (selectedKeyId && !isKeysLoading) {
      setSelectedKeyId(null);
    }
  }, [userKeys, selectedKeyId, isKeysLoading, effectiveUserLevel]);

  // Persist selected key id
  useEffect(() => {
    if (selectedKeyId) {
      localStorage.setItem('selected_key_id', selectedKeyId);
    } else {
      localStorage.removeItem('selected_key_id');
    }
  }, [selectedKeyId]);
  const [isAddingKey, setIsAddingKey] = useState(false);
  // v12.21: provider = nhà cung cấp của key (gemini | shopaikey | openrouter | coarena | openai | deepseek | groq | together | custom)
  const [newKey, setNewKey] = useState({ name: '', value: '', engine: 'shopaikey', provider: 'shopaikey', baseUrl: '' });
  const [keyToDelete, setKeyToDelete] = useState<any | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [keyCheckResults, setKeyCheckResults] = useState<{ 
    envKey: boolean; 
    manualKey: boolean; 
    envKeyName?: string;
    isVaultKey?: boolean;
    vaultKeyName?: string;
    totalActive?: number;
    totalChecked?: number;
  } | null>(null);
  const [isCheckingKeys, setIsCheckingKeys] = useState(false);

  const [hasDoneInitialCheck, setHasDoneInitialCheck] = useState(false);

  const performKeyCheck = async (silent: boolean = false) => {
    if (!silent) setIsCheckingKeys(true);
    try {
      // 1. Check Vault Keys 
      let activeVaultCount = 0;
      let checkedVaultCount = 0;
      let currentVaultKeyResults = null;

      if (user && userKeys.length > 0) {
        const vaultKeysToCheck = userKeys.filter(k => {
          if (k.id === 'system_proxy' || k.isSystem || k.id.startsWith('system_')) return false;
          return isKeyAllowedForLevel(k, effectiveUserLevel) && !!k.value?.trim();
        });
        checkedVaultCount = vaultKeysToCheck.length;
        
        // Run checks in parallel
        const checkPromises = vaultKeysToCheck.map(async (vKey) => {
          const canUpdateFirestore = !vKey.isSystem && vKey.id && !vKey.id.startsWith('system_') && (vKey.ownerId === user.uid || userRole === 'admin');
          const vService = new GeminiService(vKey.value, selectedEngine);
          const vRes = await vService.checkAvailableKeys();
          const isActive = vRes.manualKey;
          
          if (isActive) activeVaultCount++;
          
          // Update Firestore for each key if user has permission
          if (canUpdateFirestore) {
            try {
              const st = isActive ? 'active' : 'error';
              if ((vKey as any).status !== st) await guardedWrite(() => updateDoc(doc(db, 'apiKeys', vKey.id), { lastUsed: serverTimestamp(), status: st }), `key/${vKey.id}`, st);
            } catch (e: any) {
              console.warn(`[performKeyCheck] Could not update key status for ${vKey.id}:`, e);
            }
          }
          
          // If this is the currently selected key, store its result for the notification
          if (vKey.id === selectedKeyId) {
            currentVaultKeyResults = {
              isActive,
              name: vKey.name
            };
          }
          
          return { id: vKey.id, isActive };
        });

        await Promise.all(checkPromises);
      }

      // 3. Set results for UI only if not silent
      if (!silent) {
        setKeyCheckResults({
          envKey: false,
          manualKey: currentVaultKeyResults ? currentVaultKeyResults.isActive : false,
          envKeyName: "",
          isVaultKey: !!currentVaultKeyResults,
          vaultKeyName: currentVaultKeyResults?.name || '',
          totalActive: activeVaultCount,
          // v10.3: mẫu số = số key đã kiểm tra (trước đây lọc theo engine 'gemini' → ShopAIKey luôn hiện "x/0")
          totalChecked: checkedVaultCount
        });
        
        // Auto-hide after 10 seconds
        setTimeout(() => setKeyCheckResults(null), 10000);
      }
      
      setHasDoneInitialCheck(true);
    } catch (e) {
      console.error("Key check failed:", e);
    } finally {
      if (!silent) setIsCheckingKeys(false);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setIsAuthReady(true);
      clearCachedMedTranFolderId();
      
      if (currentUser) {
        // Ensure user profile exists in Firestore
        const path = `users/${currentUser.uid}`;
        try {
          const userRef = doc(db, 'users', currentUser.uid);
          let userSnap = null;
          try {
            userSnap = await getDoc(userRef);
          } catch (getErr: any) {
            console.warn('[Auth] Could not fetch user doc:', getErr?.message);
          }
          
          // CRITICAL: Always check if this specific email or UID should be admin
          // v10.3: email admin chỉ được tin khi đã xác minh
          const isAdminUser = isPrimaryAdminUser(currentUser);
          
          dlog(`[Auth] User logged in: ${currentUser.email} (UID: ${currentUser.uid}). Admin check: ${isAdminUser}`);
          
          // Danh sách đen: email từng bị quản trị viên xóa không được tự đăng ký lại (admin tạo lại sẽ gỡ khỏi danh sách)
          // v11.20: kiểm tra mọi lần đăng nhập (trước đây chỉ khi chưa có hồ sơ → bỏ lọt nếu hồ sơ vừa được tạo song song)
          if (!isAdminUser && currentUser.email) {
            const blacklisted = await isEmailBlacklisted(currentUser.email);
            if (blacklisted) {
              showToast("Tài khoản này đã bị quản trị viên xoá vĩnh viễn nên không đăng ký lại được bằng email này. Nếu cần dùng lại, bạn liên hệ quản trị viên qua trang Liên hệ.", 'error');
              await signOut(auth);
              setUser(null);
              setIsAuthReady(true);
              return;
            }
          }

          if (!userSnap || !userSnap.exists()) {
            dlog(`[Auth] Creating new user profile for ${currentUser.email}`);
            try {
              await setDoc(userRef, {
                uid: currentUser.uid,
                email: currentUser.email,
                displayName: currentUser.displayName,
                photoURL: currentUser.photoURL,
                createdAt: serverTimestamp(),
                role: isAdminUser ? 'admin' : 'user',
                isBlocked: false
              }, { merge: true });
              pingSignup(); // v12.6: trước đây đường tạo hồ sơ này không báo Telegram
            } catch (writeError: any) {
              console.error(`[Auth] Failed to create user profile:`, writeError);
              // We'll still set the local role for UI purposes
            }
            setUserRole(isAdminUser ? 'admin' : 'user');
          } else {
            const data = userSnap.data();
            dlog(`[Auth] Existing user profile found. DB Role: ${data?.role}`);
            
            // v14: tài khoản đã bị quản trị viên xoá (xoá mềm) → báo rõ, không kẹt
            if (data?.deletedAt && !isAdminUser) {
              showToast(DELETED_ACCOUNT_MSG, 'error');
              await signOut(auth);
              setUser(null);
              setIsAuthReady(true);
              return;
            }
            // Check if user is blocked
            if (data?.isBlocked && !isAdminUser) {
              console.warn("User is blocked, logging out...");
              showToast("Tài khoản của bạn đã bị khóa bởi quản trị viên.", 'error');
              await signOut(auth);
              setUser(null);
              setIsAuthReady(true);
              return;
            }

            let currentRole = data?.role || 'user';
            // If it's an admin user but role is not admin in DB, update it
            if (isAdminUser && currentRole !== 'admin') {
              dlog(`[Auth] Upgrading user ${currentUser.email} to admin role in DB`);
              try {
                await updateDoc(userRef, { role: 'admin' });
              } catch (updateError: any) {
                console.error(`[Auth] Failed to update role to admin:`, updateError);
              }
              setUserRole('admin');
            } else {
              setUserRole(isAdminUser ? 'admin' : currentRole);
            }
          }
        } catch (error: any) {
          console.error("Error fetching user data from Firestore:", error);
          
          // Fallback if Firestore is completely blocked
          // v10.3: email admin chỉ được tin khi đã xác minh
          const isAdminUser = isPrimaryAdminUser(currentUser);
          
          dlog(`[Auth] Firestore fallback triggered. Forcing admin: ${isAdminUser}`);
          if (isAdminUser) {
            setUserRole('admin');
          } else {
            setUserRole('user');
          }
          
          // Only show error if it's not a common permission issue during setup
          if (!error.message?.includes('permission-denied') && !error.message?.includes('insufficient permissions')) {
            handleFirestoreError(error, OperationType.WRITE, path);
          }
        }
      } else {
        setUserRole(null);
        setCurrentUserProfile(null);
        setIsUserProfileLoaded(false);
        setShowAdminPanel(false);
        clearGoogleOAuthToken();
      }
    });
    return () => unsubscribe();
  }, []);

  // Auto-restore active document session on page reload
  useEffect(() => {
    if (!isAuthReady) return;

    let isSubscribed = true;
    const restoreSession = async () => {
      try {
        const activeSession = await getActiveDocSession();
        if (!activeSession || !isSubscribed) return;

        const docKey = activeSession.fileId || activeSession.fileName;
        if (docKey) {
          const cachedTrans = await getTranslationsCache(docKey);
          if (cachedTrans && Object.keys(cachedTrans).length > 0 && isSubscribed) {
            setTranslations(cachedTrans);
          }
        }

        if (activeSession.fileData) {
          activeFileDataRef.current = activeSession.fileData;
          await handleFileSelectFromExplorer(activeSession.fileData, true);
          if (activeSession.currentPage > 1 && isSubscribed) {
            setCurrentPage(activeSession.currentPage);
          }
        } else if (activeSession.driveFile) {
          activeDriveFileRef.current = activeSession.driveFile;
          await handleOpenDriveFile(activeSession.driveFile, true);
          if (activeSession.currentPage > 1 && isSubscribed) {
            setCurrentPage(activeSession.currentPage);
          }
        } else if (activeSession.fileBuffer) {
          activeFileBufferRef.current = activeSession.fileBuffer;
          setShowExplorer(false);
          setIsPdfLoading(true);
          setCurrentFileName(activeSession.fileName);
          setFileId(activeSession.fileId || null);
          // v10.3: file cục bộ luôn thuộc người đang đăng nhập (trước đây fileOwnerId không được khôi phục)
          setFileOwnerId(auth.currentUser?.uid || null);
          setIsLocalOnly(true);
          try {
            const pdf = await loadPdfSafe({ ...PDFJS_SAFE_OPTIONS, // v10.3: tắt eval (CVE-2024-4367)
              data: activeSession.fileBuffer.slice(0), // pdf.js chuyển (detach) buffer sang worker → đưa bản sao, giữ bản gốc để lưu phiên
              cMapUrl: PDFJS_CMAP_URL,
              cMapPacked: true,
            });
            if (isSubscribed) {
              setPdfDoc(pdf);
              setNumPages(pdf.numPages);
              if (activeSession.currentPage > 1) {
                setCurrentPage(activeSession.currentPage);
              }
            }
          } catch (e) {
            console.error("Error restoring PDF from buffer:", e);
          } finally {
            if (isSubscribed) setIsPdfLoading(false);
          }
        }
      } catch (err) {
        console.warn("Failed to restore previous session:", err);
      }
    };

    restoreSession();
    return () => {
      isSubscribed = false;
    };
  }, [isAuthReady]);

  // Real-time security listener: Force logout if blocked
  useEffect(() => {
    if (!user) return;

    // Listen to user's own document
    const userDocRef = doc(db, 'users', user.uid);
    const unsubscribeUser = onSnapshot(userDocRef, async (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setCurrentUserProfile({ uid: snap.id, ...data } as UserProfile);
        
        // CRITICAL: Admins are immune to blocking to prevent accidental lockout
        // v10.3: email admin chỉ được tin khi đã xác minh
        const isAdminUser = isPrimaryAdminUser(user);

        if (data?.isBlocked && !isAdminUser) {
          console.warn("User has been blocked remotely. Logging out...");
          showToast("Tài khoản của bạn đã bị khóa bởi quản trị viên.", 'error');
          await signOut(auth);
          return;
        }

        const effectiveRole = (isAdminUser || data?.role === 'admin') ? 'admin' : (data?.role || 'user');
        // v10.3: cập nhật dạng hàm → không cần userRole trong deps (trước đây đổi role là huỷ/đăng ký lại listener)
        setUserRole(prev => (prev === effectiveRole ? prev : effectiveRole));
      } else {
        setCurrentUserProfile(null);
      }
      setIsUserProfileLoaded(true);
    }, (error) => {
      console.warn("User profile snapshot listener failed:", error);
      setIsUserProfileLoaded(true);
      // Suppressing JSON toast for this specific background listener to avoid irritation
    });

    return () => {
      unsubscribeUser();
    };
  }, [user]);

  // Số key của từng thành viên (Level 4–5) — lấy từ máy chủ, KHÔNG đọc giá trị key của ai
  const fetchUserKeysMap = useCallback(async () => {
    if (!user || !isStaff || !staffCan('userkeys')) { setUserKeysMap({}); return; }
    try {
      const token = await user.getIdToken();
      const r = await fetch('/api/admin/user-keys?summary=1', { headers: { Authorization: `Bearer ${token}` } });
      if (r.ok) setUserKeysMap((await r.json())?.map || {});
    } catch (err) {
      console.warn("User keys map fetch error:", err);
    }
  }, [user, isStaff, staffCan]);
  useEffect(() => { fetchUserKeysMap(); }, [fetchUserKeysMap]);

  /** v11.20: ghi nhật ký thay đổi tài khoản (users/{uid}/history) — lỗi ghi không chặn thao tác chính */
  const logUserHistory = async (targetUid: string, entry: { type: 'create' | 'level' | 'storage' | 'block' | 'role' | 'password'; summary: string; from?: any; to?: any; expiresAt?: any; days?: number | null }) => {
    if (!user) return;
    try {
      const clean: Record<string, any> = { type: entry.type, summary: entry.summary.slice(0, 300), by: user.uid, byEmail: user.email || '', at: serverTimestamp() };
      if (entry.from !== undefined) clean.from = entry.from;
      if (entry.to !== undefined) clean.to = entry.to;
      if (entry.expiresAt !== undefined) clean.expiresAt = entry.expiresAt;
      if (entry.days !== undefined) clean.days = entry.days;
      await addDoc(collection(db, 'users', targetUid, 'history'), clean);
    } catch (e: any) {
      console.warn('[history] Không ghi được nhật ký:', e?.code || e?.message);
    }
    // v12.5: Nhật ký quản trị (tạo tài khoản & đổi mật khẩu do máy chủ ghi qua /api/admin/*)
    if (entry.type !== 'create' && entry.type !== 'password') {
      const t = allUsers.find(u => u.uid === targetUid);
      logAdminAction(`user-${entry.type}`, `${t?.email || targetUid}: ${entry.summary}`, { uid: targetUid, email: t?.email || undefined });
    }
  };

  /** v12.5.6: thông báo riêng tới tài khoản bị quản trị đổi Level / ngày / gói Lưu trữ / vai trò (hiện ở chuông của họ) */
  const notifyUserAccount = async (targetUid: string, n: { status: 'up' | 'down' | 'changed'; title: string; body: string }) => {
    try {
      await addDoc(collection(db, 'users', targetUid, 'notifications'), {
        kind: 'account', status: n.status, title: n.title.slice(0, 120), body: n.body.slice(0, 600), read: false, createdAt: serverTimestamp(),
      });
    } catch (e: any) { console.warn('[notice] Không gửi được thông báo tới tài khoản:', e?.code || e?.message); }
  };
  const fmtVN = (d: any) => { const x = d?.toDate ? d.toDate() : d instanceof Date ? d : null; return x ? x.toLocaleDateString('vi-VN') : ''; };

  /**
   * v11.20: durationDays > 0 cộng dồn vào hạn hiện có, < 0 bớt ngày khỏi hạn hiện có, null = vĩnh viễn,
   * undefined = giữ nguyên hạn (nút tăng/giảm Level trước đây vô tình đặt lại thành vĩnh viễn).
   */
  const updateUserLevelAndDuration = async (targetUid: string, level: number, durationDays?: number | null) => {
    if (!isStaff || !user) return;
    // Level 1–4 cho thành viên; Level 5 (Quản trị) đặt qua vai trò bởi Quản trị viên chính (Level 6)
    level = Math.min(4, Math.max(1, Math.floor(level) || 1));
    const target = allUsers.find(u => u.uid === targetUid);
    try {
      // v11.8: lưu dạng Firestore Timestamp (rules chỉ chấp nhận timestamp để so với request.time)
      const patch: Record<string, any> = { level, updatedAt: serverTimestamp() };
      let note = '';
      if (durationDays === null) {
        patch.levelExpiresAt = null;
        note = 'vĩnh viễn';
      } else if (typeof durationDays === 'number' && durationDays !== 0) {
        const next = shiftExpiration(target?.levelExpiresAt, durationDays);
        if (!next) { showToast('Tài khoản đang dùng vĩnh viễn (không có hạn) nên không bớt ngày được. Chọn cộng thêm ngày để đặt thời hạn.', 'info'); return; }
        patch.levelExpiresAt = Timestamp.fromDate(next);
        note = `${durationDays > 0 ? 'cộng' : 'bớt'} ${Math.abs(durationDays)} ngày → hết hạn ${next.toLocaleDateString('vi-VN')}`;
      }
      const userRef = doc(db, 'users', targetUid);
      await updateDoc(userRef, patch);

      const { updatedAt: _ts, ...local } = patch;
      setAllUsers(prev => prev.map(u => u.uid === targetUid ? { ...u, ...local } as UserProfile : u));
      void clearUserPermissionCache(targetUid); // v11.18: API hosting áp dụng Level mới ngay
      const prevLevel = target ? Math.min(4, Math.max(1, Math.floor(Number(target.level ?? 1)) || 1)) : null;
      void logUserHistory(targetUid, {
        type: 'level',
        summary: `${prevLevel !== null && prevLevel !== level ? `Level ${prevLevel} → ${level}` : `Level ${level}`}${note ? ` · ${note}` : ''}`,
        from: prevLevel, to: level,
        ...(patch.levelExpiresAt !== undefined ? { expiresAt: patch.levelExpiresAt } : {}),
        ...(durationDays !== undefined ? { days: durationDays } : {}),
      });
      {
        const prevEff = target ? getEffectiveUserLevel(target) : 1;
        const expText = patch.levelExpiresAt === null ? 'không thời hạn' : patch.levelExpiresAt ? `đến hết ngày ${fmtVN(patch.levelExpiresAt)}` : (target?.levelExpiresAt ? `đến hết ngày ${fmtVN(target.levelExpiresAt)}` : '');
        const name = `Level ${level} · ${levelName(level)}`;
        let n: { status: 'up' | 'down' | 'changed'; title: string; body: string };
        if (level > prevEff) n = { status: 'up', title: 'Tài khoản đã được nâng cấp', body: `Tài khoản của bạn đã được nâng lên ${name}${expText && level > 1 ? ` ${expText}` : ''}. Level mới áp dụng ngay.` };
        else if (level < prevEff) n = { status: 'down', title: 'Tài khoản đã được chuyển cấp', body: `Tài khoản của bạn đã được chuyển về ${name}${expText && level > 1 ? ` ${expText}` : ''}. Cần hỗ trợ, gửi tin qua trang Liên hệ hoặc Góp ý.` };
        else if (typeof durationDays === 'number' && durationDays > 0) n = { status: 'up', title: `Được cộng thêm ${durationDays} ngày`, body: `${name} của bạn được cộng thêm ${durationDays} ngày, ${expText}.` };
        else if (typeof durationDays === 'number' && durationDays < 0) n = { status: 'down', title: `Thời hạn bị giảm ${Math.abs(durationDays)} ngày`, body: `Thời hạn ${name} của bạn giảm ${Math.abs(durationDays)} ngày, ${expText}. Cần hỗ trợ, gửi tin qua trang Liên hệ hoặc Góp ý.` };
        else if (durationDays === null) n = { status: 'up', title: 'Tài khoản dùng không thời hạn', body: `${name} của bạn giờ không có thời hạn.` };
        else n = { status: 'changed', title: 'Tài khoản đã được cập nhật', body: `Tài khoản của bạn hiện là ${name}${expText && level > 1 ? ` ${expText}` : ''}.` };
        void notifyUserAccount(targetUid, n);
      }
      showToast(`Đã cập nhật Level ${level}${note ? ` (${note})` : ''}`, 'success');
    } catch (error: any) {
      console.error("Error updating user level:", error);
      handleFirestoreError(error, OperationType.UPDATE, `users/${targetUid}`);
    }
  };

  /** v11.20: cùng quy tắc cộng dồn / bớt ngày như Level; enabled = false tắt gói */
  const updateUserCloudStorage = async (targetUid: string, enabled: boolean, durationDays?: number | null) => {
    if (!isStaff || !user) return;
    const target = allUsers.find(u => u.uid === targetUid);
    try {
      const patch: Record<string, any> = { cloudStorageEnabled: enabled, updatedAt: serverTimestamp() };
      let note = '';
      if (!enabled) {
        patch.cloudStorageExpiresAt = null;
      } else if (durationDays === null) {
        patch.cloudStorageExpiresAt = null;
        note = 'vĩnh viễn';
      } else if (typeof durationDays === 'number' && durationDays !== 0) {
        // Gói đang tắt: cộng tính từ hôm nay
        const base = target?.cloudStorageEnabled ? target?.cloudStorageExpiresAt : null;
        const next = shiftExpiration(base, durationDays);
        if (!next) { showToast('Gói Lưu trữ đang vĩnh viễn hoặc chưa bật nên không bớt ngày được.', 'info'); return; }
        patch.cloudStorageExpiresAt = Timestamp.fromDate(next);
        note = `${durationDays > 0 ? 'cộng' : 'bớt'} ${Math.abs(durationDays)} ngày → hết hạn ${next.toLocaleDateString('vi-VN')}`;
      }
      const userRef = doc(db, 'users', targetUid);
      await updateDoc(userRef, patch);

      const { updatedAt: _ts, ...local } = patch;
      setAllUsers(prev => prev.map(u => u.uid === targetUid ? { ...u, ...local } as UserProfile : u));
      void clearUserPermissionCache(targetUid);
      void logUserHistory(targetUid, {
        type: 'storage',
        summary: enabled ? `Gói Lưu trữ${note ? ` · ${note}` : ' · bật'}` : 'Tắt gói Lưu trữ',
        to: enabled, expiresAt: patch.cloudStorageExpiresAt ?? null,
        ...(durationDays !== undefined ? { days: durationDays } : {}),
      });
      {
        const exp = patch.cloudStorageExpiresAt === null ? 'không thời hạn' : patch.cloudStorageExpiresAt ? `đến hết ngày ${fmtVN(patch.cloudStorageExpiresAt)}` : (target?.cloudStorageExpiresAt ? `đến hết ngày ${fmtVN(target.cloudStorageExpiresAt)}` : '');
        let n: { status: 'up' | 'down' | 'changed'; title: string; body: string };
        if (!enabled) n = { status: 'down', title: 'Gói Lưu trữ đã tắt', body: 'Gói Lưu trữ bản dịch online của bạn đã tắt. Bản dịch đã lưu vẫn còn; bản dịch mới lưu trên máy (dùng thử 5 trang online).' };
        else if (!target?.cloudStorageEnabled) n = { status: 'up', title: 'Gói Lưu trữ đã bật', body: `Gói Lưu trữ bản dịch online đã bật ${exp}. Bản dịch được lưu lên tài khoản, mở lại được trên mọi máy.` };
        else if (typeof durationDays === 'number' && durationDays > 0) n = { status: 'up', title: `Gói Lưu trữ được cộng ${durationDays} ngày`, body: `Gói Lưu trữ bản dịch được cộng thêm ${durationDays} ngày, ${exp}.` };
        else if (typeof durationDays === 'number' && durationDays < 0) n = { status: 'down', title: `Gói Lưu trữ bị giảm ${Math.abs(durationDays)} ngày`, body: `Thời hạn gói Lưu trữ giảm ${Math.abs(durationDays)} ngày, ${exp}.` };
        else n = { status: 'changed', title: 'Gói Lưu trữ đã được cập nhật', body: `Gói Lưu trữ bản dịch: ${exp || 'đang bật'}.` };
        void notifyUserAccount(targetUid, n);
      }
      showToast(enabled ? `Đã cập nhật gói Lưu trữ bản dịch${note ? ` (${note})` : ''}` : 'Đã tắt gói Lưu trữ bản dịch cho tài khoản này', 'success');
    } catch (error: any) {
      console.error('Error updating cloud storage:', error);
      handleFirestoreError(error, OperationType.UPDATE, `users/${targetUid}`);
    }
  };

  // Perform key check when user logs in and keys are loaded
  useEffect(() => {
    if (user && isAuthReady && !hasDoneInitialCheck) {
      // Automatic key check disabled to save quota as requested by user
      setHasDoneInitialCheck(true);
    }
  }, [user, isAuthReady, hasDoneInitialCheck]);

  // Keys are now handled at the top of the component

  useEffect(() => {
    if (!user) {
      setOwnedKeys([]);
      setIsOwnedKeysLoaded(true);
      return;
    }
    const q = query(collection(db, 'apiKeys'), where('ownerId', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setOwnedKeys(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      setKeysLoadError('');
      setIsOwnedKeysLoaded(true);
    }, (error) => {
      setKeysLoadError(String((error as any)?.code || error?.message || 'lỗi'));
      handleFirestoreError(error, OperationType.GET, 'apiKeys');
      setIsOwnedKeysLoaded(true);
    });
    return () => unsubscribe();
    // v10.3: bỏ phụ thuộc isLocalOnly (mở file cục bộ không được làm mất key)
  }, [user]);

  // Chia sẻ key giữa các tài khoản đã tắt hẳn để bảo mật (key chỉ chủ sở hữu đọc được) — v11.20: gỡ phần code không còn dùng
  useEffect(() => {
    setSharedKeys([]);
    setIsSharedKeysLoaded(true);
  }, [user]);

  // Keys are now handled by useMemo and direct effects

  /** v11.20: email bị quản trị viên xoá (danh sách đen) → không cho đăng nhập / tạo hồ sơ. Đọc lỗi → cho qua (không khoá nhầm). */
  const isEmailBlacklisted = async (email: string | null | undefined): Promise<boolean> => {
    const e = String(email || '').trim().toLowerCase();
    if (!e) return false;
    try { return (await getDoc(doc(db, 'blacklist', e))).exists(); }
    catch (err: any) { console.warn('[Auth] Không đọc được blacklist:', err?.message); return false; }
  };
  /** v12.6: báo quản trị (Telegram) có tài khoản mới — gọi sau khi hồ sơ vừa được tạo, ở MỌI nơi tạo hồ sơ. Máy chủ chống gửi trùng. */
  const pingSignup = () => {
    void (async () => {
      try {
        const t = await auth.currentUser?.getIdToken();
        if (t) await fetch('/api/site', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ type: 'signup' }) });
      } catch { /* không bắt buộc */ }
    })();
  };
  /** v11.20: chỉ TẠO hồ sơ khi chưa có (trước đây setDoc merge mỗi lần đăng nhập → ghi đè createdAt/role, bị rules từ chối) */
  const createProfileIfMissing = async (u: { uid: string; email: string | null; displayName: string | null; photoURL: string | null }, isAdminUser: boolean, displayName?: string) => {
    const ref = doc(db, 'users', u.uid);
    const snap = await getDoc(ref).catch(() => null);
    if (snap?.exists()) return;
    await setDoc(ref, {
      uid: u.uid, email: u.email,
      displayName: displayName || u.displayName || u.email?.split('@')[0] || null,
      photoURL: u.photoURL || null, createdAt: serverTimestamp(),
      role: isAdminUser ? 'admin' : 'user', isBlocked: false,
    });
    pingSignup();
  };

  const handleGoogleAuth = async () => {
    if (isLoggingIn) return;
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const provider = new GoogleAuthProvider();
      // v12.10: đăng nhập CHỈ lấy tên + email. Quyền Google Drive chỉ hỏi khi người dùng chọn lưu tài liệu
      // (DriveConsentModal) — khách chỉ muốn dịch thử không phải cấp quyền gì thêm.
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      const user = result.user;

      // v10.3: email admin chỉ được tin khi đã xác minh (Google luôn xác minh)
      const isAdminUser = isPrimaryAdminUser(user);
      // v11.20: kiểm tra danh sách đen TRƯỚC khi tạo hồ sơ
      if (!isAdminUser && await isEmailBlacklisted(user.email)) {
        await signOut(auth);
        setAuthError('Tài khoản này đã bị quản trị viên xoá vĩnh viễn nên không đăng nhập lại được bằng email này. Nếu cần dùng lại, bạn liên hệ quản trị viên qua trang Liên hệ.');
        return;
      }
      try {
        await createProfileIfMissing(user, isAdminUser);
      } catch (fsErr) {
        console.error("Firestore user creation error:", fsErr);
      }

      setShowAuthModal(false);
      showToast("Đã đăng nhập bằng Google", "success");
    } catch (error: any) {
      console.error("Google auth failed:", error);
      if (error?.code === 'auth/user-disabled') {
        setAuthError(DELETED_ACCOUNT_MSG); // v14
      } else if (error.code === 'auth/unauthorized-domain') {
        const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'tên miền hiện tại';
        setAuthError(`Tên miền "${currentHost}" chưa được ủy quyền trên Firebase Console (Authentication → Settings → Authorized domains).`);
      } else if (inAppBrowser && /popup|cancelled|disallowed|web-storage|operation-not-supported/i.test(String(error?.code || error?.message || ''))) {
        setAuthError('Trình duyệt bên trong ứng dụng này không cho đăng nhập Google. Mở MedTran bằng Safari hoặc Chrome (xem hướng dẫn bên dưới).');
      } else if (error?.code === 'auth/popup-closed-by-user' || error?.code === 'auth/cancelled-popup-request') {
        setAuthError('Bạn đã đóng cửa sổ đăng nhập Google. Bấm lại nút để thử lần nữa.');
      } else {
        setAuthError(`Đăng nhập Google thất bại: ${error.message || 'Lỗi không xác định'}`);
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoggingIn) return;
    setIsLoggingIn(true);
    setAuthError(null);

    const cleanEmail = authEmail.trim();
    if (!cleanEmail) {
      setAuthError("Vui lòng nhập địa chỉ Email.");
      setIsLoggingIn(false);
      return;
    }

    try {
      if (authMode === 'register') {
        if (!authDisplayName.trim()) {
          setAuthError("Vui lòng nhập tên hiển thị.");
          setIsLoggingIn(false);
          return;
        }
        
        // 1. Create auth user
        const userCredential = await createUserWithEmailAndPassword(auth, cleanEmail, authPassword);
        const newUser = userCredential.user;
        
        // 2. Update profile with display name
        await updateProfile(newUser, {
          displayName: authDisplayName.trim()
        });
        
        // 3. Tạo hồ sơ Firestore (v11.20: kiểm tra danh sách đen trước; chỉ tạo khi chưa có)
        // v10.3: tài khoản email/mật khẩu mới chưa xác minh email → KHÔNG bao giờ ghi role 'admin' chỉ dựa vào email
        const isAdminUser = isPrimaryAdminUser(newUser);
        if (!isAdminUser && await isEmailBlacklisted(newUser.email)) {
          await signOut(auth);
          setAuthError('Email này đã bị quản trị viên xoá và không thể đăng ký lại.');
          return;
        }
        try {
          await createProfileIfMissing(newUser, isAdminUser, authDisplayName.trim());
          dlog(`[Signup] Firestore document created for ${newUser.email}`);
        } catch (fsError) {
          console.error("[Signup] Firestore profile creation failed:", fsError);
          // If this fails, onAuthStateChanged fallback will try it again
        }

        // v10.3: gửi email xác minh — tài liệu/key được chia sẻ theo email chỉ dùng được sau khi xác minh
        try {
          await sendEmailVerification(newUser);
          showToast(`Đăng ký thành công! Đã gửi email xác minh tới ${newUser.email}. Vui lòng mở email và bấm liên kết xác minh, sau đó đăng nhập lại.`, 'success');
        } catch (verifyErr) {
          console.warn("[Signup] sendEmailVerification failed:", verifyErr);
          showToast("Đăng ký thành công! Chưa gửi được email xác minh — vui lòng thử lại sau.", 'info');
        }
      } else {
        await signInWithEmailAndPassword(auth, cleanEmail, authPassword);
      }
      setShowAuthModal(false);
      setAuthEmail('');
      setAuthPassword('');
      setAuthDisplayName('');
    } catch (error: any) {
      console.error("Email auth failed:", error);
      if (error.code === 'auth/user-disabled') {
        setAuthError(DELETED_ACCOUNT_MSG); // v14: tài khoản bị xoá (khoá đăng nhập), khôi phục được
      } else if (error.code === 'auth/email-already-in-use') {
        setAuthError("Email này đã được sử dụng. Vui lòng chọn Đăng nhập.");
      } else if (
        error.code === 'auth/invalid-credential' ||
        error.code === 'auth/user-not-found' ||
        error.code === 'auth/wrong-password'
      ) {
        setAuthError("Email hoặc mật khẩu không chính xác. Nếu chưa có tài khoản, hãy chọn tab Đăng ký.");
      } else if (error.code === 'auth/invalid-email') {
        setAuthError("Định dạng Email không hợp lệ.");
      } else if (error.code === 'auth/weak-password') {
        setAuthError("Mật khẩu quá yếu (tối thiểu 6 ký tự).");
      } else {
        setAuthError(`Xác thực thất bại (${error.code || 'Lỗi không xác định'}). Vui lòng kiểm tra lại thông tin.`);
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  /**
   * v11.20: đăng xuất chắc chắn chạy xong trên điện thoại.
   * Trước đây chờ xoá IndexedDB / đọc hàng đợi — Safari iOS có lúc không bao giờ trả lời → bấm Đăng xuất "không ăn".
   * Nay mỗi bước đều có giới hạn thời gian; signOut luôn được gọi; xong thì tải lại trang để đóng mọi kết nối cũ.
   */
  const loggingOutRef = useRef(false);
  const handleLogout = async () => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    const within = <T,>(p: Promise<T>, ms: number): Promise<T | undefined> =>
      Promise.race([p.catch(() => undefined), new Promise<undefined>(r => setTimeout(() => r(undefined), ms))]);
    showToast('Đang đăng xuất…', 'info');
    try {
      // còn bản dịch chưa tải lên → thử gửi nốt (tối đa ~8 giây), cần đăng nhập nên làm TRƯỚC signOut
      if (isMysqlStore()) {
        const pending = await within(listOutbox(), 2000);
        if (pending?.some(i => !i.permanent)) await within(retryOutbox(false), 8000);
      }
    } catch { /* */ }
    try {
      await within(signOut(auth), 5000);
    } catch (error) {
      console.error("Logout failed:", error);
    }
    try {
      localStorage.removeItem('mediTrans_selectedKeyId');
      clearGoogleOAuthToken();
      clearCachedMedTranFolderId();
      clearActiveDocSession();
    } catch { /* */ }
    // theo yêu cầu: KHÔNG hỏi — luôn xoá bản dịch, PDF, tóm tắt, hàng đợi lưu tạm trên máy này
    await within(clearAllLocalDocumentData(), 3000);
    try { setSelectedKeyId(null); clearFile(); setPdfError(null); } catch { /* */ }
    // tải lại để đóng kết nối IndexedDB còn mở và xoá trạng thái cũ trong bộ nhớ
    window.location.replace('/app/');
  };

  const handleAddKey = async () => {
    if (!user) {
      showToast("Vui lòng đăng nhập để lưu Key vào Vault", "error");
      return;
    }
    const trimmedVal = newKey.value.trim();
    if (!trimmedVal) {
      showToast("Vui lòng nhập API Key", "error");
      return;
    }

    if (/\s/.test(trimmedVal) || trimmedVal.length < 16) {
      showToast("API Key không hợp lệ (quá ngắn hoặc có khoảng trắng).", "error");
      return;
    }

    const isGoogleFreeKey = effectiveUserLevel < 4 || newKey.provider === 'gemini';
    if (!isGoogleFreeKey && newKey.provider === 'custom' && !/^https:\/\/[^\s]+$/i.test(newKey.baseUrl.trim())) {
      showToast("Nhà cung cấp Tuỳ chỉnh cần Base URL bắt đầu bằng https://", "error");
      return;
    }

    if (userKeys.some(k => k.ownerId === user.uid && (k.value || '').trim() === trimmedVal)) {
      showToast("Key này đã có trong Kho của bạn.", "info");
      return;
    }
    // Level 1 & Level 2: chỉ 1 key Gemini miễn phí
    const ownCount = userKeys.filter(k => k.ownerId === user.uid && !k.isSystem && k.id !== 'system_proxy' && (k.value || '').trim()).length;
    if (ownCount >= levelCaps.maxFreeKeys) {
      showToast(`Tài khoản Level ${effectiveUserLevel} chỉ dùng được ${levelCaps.maxFreeKeys} key Gemini miễn phí. Xóa key cũ để thay key mới, hoặc nâng cấp lên Level 3 (Nhiều Key Gemini) / Level 4 (Chuyên gia).`, "error");
      return;
    }
    // Level 1–3: chỉ dùng key Gemini miễn phí (key hệ thống AI khác từ Gói Chuyên gia Level 4+)
    if (effectiveUserLevel < 4 && (!isKnownGeminiPrefix(trimmedVal) && trimmedVal.startsWith('sk-'))) {
      showToast("Key của các hệ thống AI khác (ShopAIKey, OpenRouter, Coarena, OpenAI…) dành cho Gói Chuyên gia (Level 4) trở lên. Level 2 & 3 dùng key Google Gemini miễn phí.", "error");
      return;
    }
    try {
      const keyData = {
        ownerId: user.uid,
        ownerEmail: user.email,
        name: newKey.name.trim() || (isGoogleFreeKey ? 'Gemini Free' : 'Proxy Key'),
        engine: isGoogleFreeKey ? 'gemini' : 'shopaikey',
        // v12.21: luôn ghi nhà cung cấp đã chọn → key gọi đúng điểm gọi, không phụ thuộc cấu hình chung
        provider: isGoogleFreeKey ? 'gemini' : newKey.provider,
        ...(!isGoogleFreeKey && newKey.provider === 'custom' ? { baseUrl: newKey.baseUrl.trim().replace(/\/+$/, '') } : {}),
        value: trimmedVal,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };

      await addDoc(collection(db, 'apiKeys'), keyData);
      showToast(
        isGoogleFreeKey
          ? "Đã thêm Key Google Gemini miễn phí!"
          : "Đã thêm API Key",
        "success"
      );
      setIsAddingKey(false);
      setNewKey({ name: '', value: '', engine: effectiveUserLevel < 4 ? 'gemini' : 'shopaikey', provider: effectiveUserLevel < 4 ? 'gemini' : 'shopaikey', baseUrl: '' });
      setNewKeyTestResult(null);
    } catch (error: any) {
      console.error("Failed to add key:", error);
      handleFirestoreError(error, OperationType.CREATE, 'apiKeys');
    }
  };

  /**
   * Level 3+: thêm nhiều key một lần (Level 3: chỉ Gemini Free; Level 4+: đa hệ thống tự nhận diện).
   * Mỗi dòng: "key" hoặc "Tên | key" hoặc "nhà-cung-cấp | key" (vd. "openrouter | sk-or-...").
   */
  const handleBulkAddKeys = async () => {
    if (!user || effectiveUserLevel < 3) return;
    const known = new Set(['gemini', 'shopaikey', 'openrouter', 'coarena', 'openai', 'deepseek', 'groq', 'together']);
    const existing = new Set(userKeys.map(k => (k.value || '').trim()));
    const rows = bulkKeysText.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 100);
    const items: Array<{ name: string; value: string; provider: string; engine: 'gemini' | 'shopaikey' }> = [];
    let skipped = 0;
    let skippedNonGemini = 0;
    for (const row of rows) {
      const parts = row.split('|').map(x => x.trim());
      const value = parts[parts.length - 1];
      const label = parts.length > 1 ? parts[0] : '';
      if (!value || /\s/.test(value) || value.length < 16 || existing.has(value)) { skipped++; continue; }
      const det = detectProviderFromKey(value);
      const forced = label && known.has(label.toLowerCase()) ? label.toLowerCase() : '';
      const provider = effectiveUserLevel < 4 ? 'gemini' : (forced || det.provider);
      if (effectiveUserLevel < 4 && (det.provider !== 'gemini' || (forced && forced !== 'gemini'))) {
        skippedNonGemini++;
        continue;
      }
      existing.add(value);
      const engine: 'gemini' | 'shopaikey' = provider === 'gemini' ? 'gemini' : 'shopaikey';
      const name = (label && !forced ? label : `${provider === 'gemini' ? 'Gemini Free' : provider} #${items.length + 1}`).slice(0, 128);
      items.push({ name, value, provider, engine });
    }
    if (items.length === 0) {
      if (skippedNonGemini > 0) {
        showToast(`Level 3 chỉ hỗ trợ thêm nhiều key Google Gemini miễn phí (${skippedNonGemini} key hệ thống AI khác cần Level 4).`, 'error');
      } else {
        showToast(skipped ? `Không có key mới hợp lệ (${skipped} dòng trùng hoặc sai định dạng).` : 'Hãy dán ít nhất một key, mỗi key một dòng.', 'info');
      }
      return;
    }
    setIsBulkAdding(true);
    let ok = 0;
    for (const it of items) {
      try {
        await addDoc(collection(db, 'apiKeys'), {
          ownerId: user.uid,
          ownerEmail: user.email,
          name: it.name,
          engine: it.engine,
          ...(it.engine === 'gemini' || it.provider === 'shopaikey' ? {} : { provider: it.provider }),
          value: it.value,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        ok++;
      } catch (e) {
        console.warn('[BulkAddKeys] Không thêm được một key:', (e as any)?.code || e);
      }
    }
    setIsBulkAdding(false);
    setBulkKeysText('');
    const byProv = items.reduce((m, it) => ({ ...m, [it.provider]: (m[it.provider] || 0) + 1 }), {} as Record<string, number>);
    showToast(`Đã thêm ${ok}/${items.length} key (${Object.entries(byProv).map(([p, n]) => `${p}: ${n}`).join(', ')})${skipped ? `, bỏ qua ${skipped} dòng trùng/sai` : ''}${skippedNonGemini ? `, bỏ qua ${skippedNonGemini} key cần Level 4` : ''}.`, ok ? 'success' : 'error');
  };

  const handleDeleteKey = async (keyId: string) => {
    const path = `apiKeys/${keyId}`;
    if (selectedKeyId === keyId) setSelectedKeyId(null);
    const r = await deleteApiKeyReliably(keyId);
    if (r.outcome === 'deleted') {
      showToast('Đã xoá Key (máy chủ đã xác nhận).', 'success');
    } else if (r.outcome === 'pending') {
      showToast('Firebase đang hết hạn mức ghi hôm nay nên chưa xoá được Key trên máy chủ. Key đã được ẩn và không dùng để dịch trên máy này; web sẽ tự xoá lại khi hạn mức được đặt lại (khoảng 15:00).', 'info');
    } else {
      handleFirestoreError(r.error, OperationType.DELETE, path);
    }
  };

  // Key đã xoá trên máy nhưng máy chủ chưa xác nhận → ẩn, và thử xoá lại khi đăng nhập / mỗi 10 phút
  useEffect(() => {
    if (!user) return;
    retryPendingKeyDeletes();
    const t = setInterval(retryPendingKeyDeletes, 10 * 60 * 1000);
    return () => clearInterval(t);
  }, [user]);

  const handleUpdateKeyName = async () => {
    if (!user || !showRenameKeyModal || !renameKeyName.trim()) return;
    setIsUpdatingKeyName(true);
    try {
      const docRef = doc(db, 'apiKeys', showRenameKeyModal.id);
      await updateDoc(docRef, {
        name: renameKeyName.trim()
      });
      showToast(`Đã đổi tên Key thành "${renameKeyName.trim()}"`, 'success');
      setShowRenameKeyModal(null);
      setRenameKeyName('');
    } catch (error: any) {
      handleFirestoreError(error, OperationType.UPDATE, `apiKeys/${showRenameKeyModal.id}`);
    } finally {
      setIsUpdatingKeyName(false);
    }
  };

  const [isDiagnosticModalOpen, setIsDiagnosticModalOpen] = useState(false);
  const [diagnosticResults, setDiagnosticResults] = useState<any>(null);
  const [isRunningDiagnostics, setIsRunningDiagnostics] = useState(false);

  const runDiagnostics = async () => {
    setIsRunningDiagnostics(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/admin/diagnostics", {
        headers: {
          'Authorization': `Bearer ${idToken}`
        }
      });
      const data = await handleApiResponse(response);
      setDiagnosticResults(data);
      setIsDiagnosticModalOpen(true);
    } catch (error: any) {
      console.error("Diagnostics failed:", error);
      showToast("Không thể chạy chẩn đoán: " + error.message, 'error');
    } finally {
      setIsRunningDiagnostics(false);
    }
  };

  const handleApiResponse = async (response: Response) => {
    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      console.error("Non-JSON API response:", text);
      throw new Error(`Lỗi phản hồi từ máy chủ (${response.status}): ${text.substring(0, 100)}`);
    }
  };

  // v12.5: liên kết từ Telegram (/app/?admin=upgrade|users|inbox|notify) mở thẳng mục quản trị
  const [adminInitialGroup, setAdminInitialGroup] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!isAuthReady || !user || !isStaff) return;
    const sp = new URLSearchParams(window.location.search);
    const g = sp.get('admin');
    if (!g) return;
    sp.delete('admin');
    const qs = sp.toString();
    window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    setAdminInitialGroup(g);
    setShowAdminPanel(true);
    void fetchAllUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthReady, user, isStaff]);

  // v19.3: hàm ổn định cho trang Quản trị. Trước đây truyền hàm viết tại chỗ → mỗi lần App vẽ lại là các mục quản trị
  // tải lại dữ liệu; một lần tải lỗi hiện thông báo → App vẽ lại → tải lại → lỗi… thành vòng lặp làm web nhấp nháy liên tục.
  const adminGetIdToken = useCallback(() => (auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve('')), []);
  const fetchAllUsersRef = useRef<(mode?: UsersFetchMode) => Promise<void>>(async () => {});
  // v19.7: nút "Làm mới" (truyền sự kiện bấm) → tải lại ngay; các chỗ khác (duyệt đơn, khôi phục tài khoản) → tải lại tối đa 1 lần/phút
  const adminRefreshUsers = useCallback((arg?: unknown) => fetchAllUsersRef.current(arg ? 'force' : 'soft'), []);
  // v19.7: danh sách tài khoản đọc MỌI hồ sơ (1 lượt đọc Firestore / tài khoản). Mở lại Quản trị trong 5 phút → dùng lại danh sách cũ;
  // sau khi khoá / đổi vai trò / xoá / tạo một tài khoản chỉ đọc lại đúng tài khoản đó (refreshOneUser).
  const usersFetchedAtRef = useRef(0);
  const usersSoftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshOneUser = async (uid: string) => {
    if (!uid) return;
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      const d: any = snap.exists() ? { ...snap.data(), uid } : null;
      setAllUsers(prev => {
        const rest = prev.filter(u => u.uid !== uid);
        if (!d || d.deletedAt) return rest;
        return prev.some(u => u.uid === uid) ? prev.map(u => (u.uid === uid ? d : u)) : [d, ...rest];
      });
    } catch { void fetchAllUsersRef.current('force'); }
  };
  const fetchAllUsers = async (mode: UsersFetchMode = 'open') => {
    if (!isStaff || !user || !staffCan('users')) return;
    const age = Date.now() - usersFetchedAtRef.current;
    if (mode === 'open' && age < 5 * 60_000 && allUsers.length) return;
    if (mode === 'soft' && age < 60_000) {
      if (!usersSoftTimerRef.current) usersSoftTimerRef.current = setTimeout(() => { usersSoftTimerRef.current = null; void fetchAllUsersRef.current('force'); }, 60_000 - age);
      return;
    }
    if (usersSoftTimerRef.current) { clearTimeout(usersSoftTimerRef.current); usersSoftTimerRef.current = null; }
    usersFetchedAtRef.current = Date.now();
    fetchUserKeysMap();
    setIsFetchingUsers(true);
    
    let fetchedUsers: any[] = [];
    let firestoreError: any = null;

    // 1. First, try to fetch directly from Firestore (Client SDK)
    try {
      const querySnapshot = await getDocs(collection(db, 'users'));
      fetchedUsers = querySnapshot.docs.map(doc => ({
        ...doc.data(),
        uid: doc.id
      }));
      
      // Sort by createdAt (newest first)
      fetchedUsers.sort((a: any, b: any) => {
        const getTime = (val: any) => {
          if (!val) return 0;
          if (typeof val.toDate === 'function') return val.toDate().getTime();
          if (val._seconds) return val._seconds * 1000;
          const date = new Date(val);
          return isNaN(date.getTime()) ? 0 : date.getTime();
        };
        return getTime(b.createdAt) - getTime(a.createdAt);
      });
      
      setAllUsers(fetchedUsers.filter((u: any) => !u.deletedAt)); // v14: tài khoản đã xoá nằm ở mục riêng
      dlog(`[MedTran] Directly fetched ${fetchedUsers.length} users from Firestore.`);

      // v11.8: chuyển hạn Level dạng chuỗi ISO (bản cũ) sang Timestamp để rules kiểm tra được hạn dùng.
      // Chạy nền, bỏ qua lỗi (vd. Quản trị phụ không sửa được tài khoản quản trị).
      const legacy = fetchedUsers.filter((u: any) => typeof u.levelExpiresAt === 'string' && u.levelExpiresAt);
      if (legacy.length) {
        Promise.allSettled(legacy.map(async (u: any) => {
          const d = new Date(u.levelExpiresAt);
          const next = isNaN(d.getTime()) ? Timestamp.fromDate(new Date(0)) : Timestamp.fromDate(d);
          await updateDoc(doc(db, 'users', u.uid), { levelExpiresAt: next, updatedAt: serverTimestamp() });
          return { uid: u.uid, next };
        })).then(results => {
          const done = results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
          if (done.length) {
            dlog(`[MedTran] Migrated levelExpiresAt → Timestamp for ${done.length} user(s).`);
            setAllUsers(prev => prev.map(u => {
              const m = done.find(x => x.uid === u.uid);
              return m ? { ...u, levelExpiresAt: m.next } : u;
            }));
          }
        });
      }
      
      // Stop here if successful to avoid redundant REST calls that might 403
      setIsFetchingUsers(false);
      return;
    } catch (e: any) {
      console.warn("Direct Firestore fetch failed, will try backend fallback:", e.message);
      firestoreError = e;
    }

    // 2. Try to enrich or fallback with Auth data from Admin API
    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/admin/list-users', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (response.ok) {
        const data = await handleApiResponse(response);
        if (data.success && data.users) {
          setAuthSyncError(data.authSyncError || null);
          setApiActivationLink(data.apiLink || null);
          
          if (fetchedUsers.length > 0) {
            // Case A: Enrich existing Firestore list
            setAllUsers(prev => prev.map(u => {
              const authUser = data.users.find((au: any) => au.uid === u.uid);
              return authUser ? { ...u, ...authUser } : u;
            }));
          } else {
            // Case B: Fallback - use data from Backend if Firestore fetch failed
            dlog(`[MedTran] Using backend list-users as fallback.`);
            const backendUsers = data.users.map((u: any) => ({
              ...u,
              uid: u.uid || u.localId,
              role: u.role || 'user'
              // Note: missing fields like createdAt will be merged if they exist in Auth but Backend might not return all Firestore fields
            }));
            setAllUsers(backendUsers.filter((u: any) => !u.deletedAt));
          }
        }
      } else if (firestoreError) {
        // Only error if BOTH failed
        handleFirestoreError(firestoreError, OperationType.LIST, 'users');
      }
    } catch (adminError) {
      console.warn("Admin API enrichment/fallback failed:", adminError);
      if (firestoreError) {
        handleFirestoreError(firestoreError, OperationType.LIST, 'users');
      }
    } finally {
      setIsFetchingUsers(false);
    }
  };

  // Đổi mật khẩu trực tiếp (chỉ Level 5, máy chủ kiểm tra lại quyền)
  const adminChangeUserPassword = async (uid: string, email: string, newPassword: string) => {
    if (!isFullAdmin || !user) { showToast('Chỉ Quản trị viên (Level 5) mới được đổi mật khẩu.', 'error'); return; }
    try {
      const token = await user.getIdToken();
      const r = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ uid, email, newPassword }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error || `Lỗi ${r.status}`);
      showToast(`Đã đổi mật khẩu cho ${email}.`, 'success');
    } catch (e: any) {
      showToast('Không đổi được mật khẩu: ' + (e?.message || ''), 'error');
    }
  };
  const sendAdminPasswordResetEmail = async (email: string) => {
    if (!isStaff || !email) return;
    try {
      await sendPasswordResetEmail(auth, email);
      logAdminAction('password-reset-email', `Gửi email đặt lại mật khẩu tới ${email}`, { email });
      showToast(`Đã gửi email đặt lại mật khẩu tới ${email}.`, 'success');
    } catch (e: any) {
      showToast('Không gửi được email đặt lại mật khẩu: ' + (e?.code || e?.message || ''), 'error');
    }
  };

  const createNewUser = async (userData: any) => {
    if (!isStaff || !user) {
      throw new Error("Bạn không có quyền thực hiện hành động này");
    }
    
    // Basic validation
    if (!userData.email || !userData.email.includes('@')) {
      throw new Error("Email không hợp lệ");
    }
    if (!userData.password || userData.password.length < 6) {
      throw new Error("Mật khẩu phải có ít nhất 6 ký tự");
    }

    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/admin/create-user', {
        method: 'POST',
        headers: { 
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(userData)
      });
      
      const data = await handleApiResponse(response);
      
      if (response.ok && data.success) {
        // If server-side DB write failed, try from client (Admin has permission)
        if (!data.dbSuccess && data.userData) {
          dlog("Server-side DB write failed, retrying from client...");
          try {
            const uid = data.uid;
            const email = data.userData.email;
            
            await setDoc(doc(db, 'users', uid), {
              ...data.userData,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            });
            
            dlog("Client-side DB write successful");
          } catch (clientDbError: any) {
            handleFirestoreError(clientDbError, OperationType.CREATE, `users/${data.uid}`);
          }
        }
        if (data.uid) void logUserHistory(data.uid, { type: 'create', summary: `${data.reopened ? 'Quản trị mở lại tài khoản bị chặn' : 'Quản trị tạo tài khoản'} (${userData?.email || ''}, Level ${userData?.level ?? 1}${userData?.cloudStorageEnabled ? ', bật gói Lưu trữ' : ''})` });
        if (data.uid) await refreshOneUser(data.uid); else await fetchAllUsers('force');
        return { reopened: !!data.reopened };
      } else {
        if (data.apiLink) setApiActivationLink(data.apiLink);
        throw new Error(data.details || data.error || "Không thể tạo người dùng");
      }
    } catch (error: any) {
      console.error("Error creating user:", error);
      throw error;
    }
  };

  const toggleBlockUser = async (uid: string, email: string, currentBlocked: boolean) => {
    if (!isStaff || !user) return;
    
    // v14: chỉ chặn không được khi đang là Quản trị hoặc Quản trị viên chính (xét vai trò hiện tại)
    const why = blockRefusal(allUsers.find(u => u.uid === uid), uid === PRIMARY_ADMIN_UID || PRIMARY_ADMIN_EMAILS.includes((email || '').toLowerCase()));
    if (why && !currentBlocked) { showToast(why, 'error'); return; }

    try {
      await updateDoc(doc(db, 'users', uid), {
        isBlocked: !currentBlocked,
        updatedAt: serverTimestamp()
      });
      
      void clearUserPermissionCache(uid); // v11.18: chặn/mở có hiệu lực ngay trên API hosting
      void logUserHistory(uid, { type: 'block', summary: currentBlocked ? 'Mở khoá tài khoản' : 'Khoá tài khoản', to: !currentBlocked });
      showToast(currentBlocked ? `Đã khôi phục tài khoản ${email}` : `Đã chặn tài khoản ${email}`, 'success');
      await refreshOneUser(uid);
    } catch (error: any) {
      console.error("Error toggling block status:", error);
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
    }
  };



  const updateUserRole = async (uid: string, email: string, newRole: 'user' | 'deputy' | 'admin') => {
    if (!isPrimaryAdminUser(user) || !user) { showToast('Chỉ Quản trị viên chính (Level 6) mới được cấp hoặc thu hồi vai trò Quản trị (Level 5).', 'error'); return; }
    if (uid === user.uid) { showToast('Không thể tự đổi vai trò của chính mình.', 'error'); return; }
    
    try {
      let groupName = '';
      if (newRole === 'user') {
        await setDoc(doc(db, 'users', uid), { role: newRole, updatedAt: serverTimestamp() }, { merge: true });
      } else {
        // v13: lên Quản trị qua máy chủ để vào nhóm mặc định "Tài khoản & dịch thuật" (không còn Toàn quyền)
        const r = await fetch('/api/admin/admin-roles', { method: 'POST', headers: { 'Authorization': `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'promote', uid }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { showToast(j?.error || 'Không cấp được quyền Quản trị.', 'error'); return; }
        groupName = j?.roleName || '';
      }
      
      void clearUserPermissionCache(uid);
      void logUserHistory(uid, { type: 'role', summary: newRole === 'user' ? 'Vai trò: Thành viên (thu hồi Quản trị)' : 'Vai trò: Quản trị (Level 5)', to: newRole });
      void notifyUserAccount(uid, newRole === 'user'
        ? { status: 'down', title: 'Vai trò đã thay đổi', body: 'Tài khoản của bạn không còn quyền Quản trị; quay về Level theo gói đang dùng.' }
        : { status: 'up', title: 'Bạn được cấp quyền Quản trị', body: 'Tài khoản của bạn được cấp quyền Quản trị (Level 5). Mở menu tài khoản → Quản trị để bắt đầu.' });
      showToast(`Đã cập nhật vai trò thành ${newRole === 'admin' || newRole === 'deputy' ? `Quản trị (Level 5)${groupName ? `, nhóm ${groupName}` : ''}` : 'Thành viên'}`, 'success');
      await refreshOneUser(uid);
    } catch (error: any) {
      console.error("Error updating role:", error);
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
    }
  };



  const deleteUserAccount = async (uid: string, email: string, reason = '') => {
    if (!isFullAdmin || !user) {
      showToast('Chỉ Quản trị viên (Level 5) mới được xóa tài khoản.', 'error');
      console.warn("[Admin] Permission denied for delete operation");
      return;
    }

    // Debug log
    dlog(`[Admin] Attempting to delete user: ${email} (${uid})`);

    // Protection for root admin
    const isRootAdmin = email?.toLowerCase() === "hoanghiep1296@gmail.com" || 
                        email?.toLowerCase() === "mrihachnach@gmail.com";
    if (isRootAdmin) {
      showToast("Không thể xóa tài khoản Quản trị viên hệ thống.", 'error');
      return;
    }

    showToast(`Đang thực hiện xóa tài khoản ${email}...`, 'info');

    try {
      dlog("[Admin] Fetching idToken...");
      const token = await user.getIdToken();
      
      dlog("[Admin] Sending request to server...");
      showToast("Đang gửi yêu cầu xóa đến máy chủ...", 'info');
      
      const response = await fetch('/api/admin/delete-user', {
        method: 'POST',
        headers: { 
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ uid, email, reason })
      });
      
      dlog("[Admin] Server response status:", response.status);
      
        if (!response.ok) {
          const errorText = await response.text();
          console.error("[Admin] Server returned error:", errorText);
          let errorMessage = "Lỗi khi xóa người dùng";
          let details = "";
          try {
            const errorJson = JSON.parse(errorText);
            errorMessage = errorJson.error || errorMessage;
            details = errorJson.details || "";
          } catch (e) {}
          
          showToast(errorMessage + (details ? `. ${details}` : ""), 'error');
          return;
        }

      const data = await response.json();
      dlog("[Admin] Server response data:", data);

      if (data.success) {
        showToast(`Đã xoá ${email}. Tài khoản nằm ở mục Tài khoản đã xoá và khôi phục được.`, 'success');
        setPendingDeleteUid(null);
        await refreshOneUser(uid);
      } else {
        showToast(data.error || "Không thể xóa người dùng", 'error');
      }
    } catch (error: any) {
      console.error("[Admin] Error deleting user:", error);
      showToast("Lỗi khi xóa người dùng: " + error.message, 'error');
    }
  };




  fetchAllUsersRef.current = fetchAllUsers;
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  // v19: Dấu trang PDF
  const [showBookmarks, setShowBookmarks] = useState(false);
  const [bookmarkPages, setBookmarkPages] = useState<number[]>([]);
  /** Lấy bytes gốc của tệp PDF đang mở (tệp vừa chọn / bộ đệm / Google Drive / đường dẫn). */
  const getOriginalPdfBytes = useCallback(async (): Promise<ArrayBuffer | null> => {
    if (file) return file.arrayBuffer();
    if (activeFileBufferRef.current && activeFileBufferRef.current.byteLength > 0) return activeFileBufferRef.current.slice(0);
    const driveId = activeDriveFileRef.current?.id || activeFileDataRef.current?.driveFileId;
    if (driveId) {
      const buf = await downloadDriveFileAsArrayBuffer(driveId, { interactive: false });
      activeFileBufferRef.current = buf;
      return buf.slice(0);
    }
    if (fileUrl) { const res = await fetch(fileUrl); if (res.ok) return res.arrayBuffer(); }
    return null;
  }, [file, fileUrl]);
  const handleDownloadOriginalPdf = async () => {
    if (file) {
      saveAs(file, file.name);
      showToast(`Đã tải xuống file: ${file.name}`, 'success');
      return;
    }

    if (activeFileBufferRef.current && activeFileBufferRef.current.byteLength > 0) {
      const blob = new Blob([activeFileBufferRef.current], { type: 'application/pdf' });
      saveAs(blob, currentFileName || 'document.pdf');
      showToast(`Đã tải xuống file: ${currentFileName || 'document.pdf'}`, 'success');
      return;
    }

    const driveId = activeDriveFileRef.current?.id || activeFileDataRef.current?.driveFileId;
    if (driveId) {
      setIsDownloadingPdf(true);
      try {
        const buf = await downloadDriveFileAsArrayBuffer(driveId, { interactive: false });
        activeFileBufferRef.current = buf;
        const blob = new Blob([buf], { type: 'application/pdf' });
        saveAs(blob, currentFileName || 'document.pdf');
        showToast(`Đã tải xuống file: ${currentFileName || 'document.pdf'}`, 'success');
      } catch (err: any) {
        showToast(`Không thể tải tệp từ Google Drive: ${err.message}`, 'error');
      } finally {
        setIsDownloadingPdf(false);
      }
      return;
    }

    if (fileUrl) {
      try {
        const res = await fetch(fileUrl);
        const blob = await res.blob();
        saveAs(blob, currentFileName || 'document.pdf');
        showToast(`Đã tải xuống file: ${currentFileName || 'document.pdf'}`, 'success');
      } catch (e: any) {
        saveAs(fileUrl, currentFileName || 'document.pdf');
      }
      return;
    }

    showToast("Không tìm thấy dữ liệu tệp PDF để tải về.", "error");
  };

  const handleDownload = async (pagesToDownload?: number[]) => {
    const pages = pagesToDownload || [currentPage];
    const availablePages = pages.filter(p => translations[p]?.status === 'success');
    
    if (availablePages.length === 0) {
      showToast("Chưa có trang nào được dịch để tải về.", "info");
      return;
    }

    try {
      showToast("Đang chuẩn bị tệp Word chuyên nghiệp...", "info");
      const { exportTranslationsToWord } = await import('./utils/wordExporter');
      await exportTranslationsToWord({
        currentFileName,
        availablePages,
        translations
      });
      showToast("Đã tải tệp Word (.docx)", "success");
      void logDocAction('export', { docId: fileId || undefined, docName: currentFileName, detail: `Word, ${availablePages.length} trang` });
    } catch (error: any) {
      console.error("Error generating docx:", error);
      // Fallback to markdown if docx fails
      const firstPageContent = translations[availablePages[0]]?.content || "";
      const blob = new Blob([firstPageContent], { type: 'text/markdown' });
      saveAs(blob, `MedTran_Trang_${availablePages[0]}.md`);
      showToast("Tải bản Word thất bại, đã tải bản Markdown dự phòng.", "info");
    }
  };

  const clearFile = () => {
    if (fileUrl && fileUrl.startsWith('blob:')) URL.revokeObjectURL(fileUrl);
    
    // v10.3: dọn chung (tăng thế hệ, huỷ dịch trang/dịch trước/dịch toàn bộ, xoá yêu cầu dịch giữ định dạng…)
    beginFileSwitch();
    activeFileDataRef.current = null;
    activeDriveFileRef.current = null;
    activeFileBufferRef.current = null;
    
    setFile(null);
    setCurrentFileName('');
    setFileUrl(null);
    setFileId(null);
    setFileOwnerId(null);
    setIsLocalOnly(false);
    setPdfDoc(null);
    lastRenderedImageRef.current = null;
    setNumPages(0);
    setCurrentPage(1);
    setCurrentJob(1);
    setTranslations({});
    setPdfError(null);
    isRenderingRef.current = false;
    translatingPagesRef.current.clear();
    
    // Reset Summary State
    setTranslationPanelMode('translation');
    setSummaryText('');
    setIsSummarizing(false);
    if (summarySignalRef.current) {
      summarySignalRef.current.abort();
    }
    
    if (renderTaskRef.current) {
      renderTaskRef.current.cancel();
    }

    clearActiveDocSession();
    setShowExplorer(true);
  };

  const handleGoHome = () => {
    setPdfError(null);
    setShowAdminPanel(false);
    clearFile();
  };

  const handleDeleteCurrentFile = async () => {
    if (!fileId || isLocalOnly) {
      clearFile();
      return;
    }

    if (await askConfirm({ title: 'Xoá tài liệu', message: `Xoá vĩnh viễn tệp "${currentFileName}" khỏi hệ thống? Hành động này không thể hoàn tác.`, okText: 'Xoá', danger: true })) {
      const uId = auth.currentUser?.uid;
      try {
        if (!uId) {
          showToast("Vui lòng đăng nhập để thực hiện thao tác này", 'error');
          return;
        }
        
        if (isMysqlStore()) {
          // v11.15: xoá hồ sơ tài liệu + bản dịch + chia sẻ trên MySQL
          await deleteDocRemote(uId, fileId);
          docStore.notifyDocsChanged();
        } else {
          await deleteDoc(doc(db, `users/${uId}/documents`, fileId));
        }
        showToast("Đã xóa tài liệu thành công", 'success');
        clearFile();
      } catch (error: any) {
        console.error("Lỗi khi xóa tài liệu:", error);
        if (isMysqlStore()) { showToast(error?.message || 'Không xoá được tài liệu.', 'error'); return; }
        handleFirestoreError(error, OperationType.DELETE, `users/${uId}/documents/${fileId}`);
      }
    }
  };

  const handleSummarize = async (type: 'page' | 'document' | 'chapter') => {
    // v13: dịch thử chỉ dùng cho dịch trang → chỉ đường thêm key thay vì báo lỗi đỏ
    if (trialEligible) {
      showToast('Tóm tắt cần key Gemini riêng của bạn. Dịch thử chỉ dùng cho dịch trang.', 'info');
      openAddKeyForm();
      return;
    }
    if (!translationService.current) return;
    
    let contentToSummarize = "";
    
    if (type === 'page') {
      contentToSummarize = translations[currentPage]?.content || "";
      if (!contentToSummarize) {
        showToast("Vui lòng dịch trang này trước khi tóm tắt.", 'info');
        return;
      }
    } else if (type === 'chapter') {
      const startPage = Math.max(1, summaryRange.from);
      const endPage = Math.min(numPages, summaryRange.to);
      
      if (startPage > endPage) {
        showToast("Khoảng trang không hợp lệ.", 'error');
        return;
      }

      const pages = Object.keys(translations)
        .map(Number)
        .filter(p => p >= startPage && p <= endPage)
        .sort((a, b) => a - b);
        
      if (pages.length === 0) {
        showToast(`Không tìm thấy trang nào được dịch trong khoảng từ ${startPage} đến ${endPage}.`, 'info');
        return;
      }
      
      contentToSummarize = pages
        .map(p => `--- Trang ${p} ---\n${translations[p].content}`)
        .join("\n\n");

      if (pages.length < (endPage - startPage + 1)) {
        showToast(`Đang tóm tắt dựa trên ${pages.length} trang đã dịch trong khoảng từ ${startPage} đến ${endPage}.`, 'info');
      }
    } else if (type === 'document') {
      // Collect all translated pages
      const pages = Object.keys(translations).map(Number).sort((a, b) => a - b);
      if (pages.length === 0) {
        showToast("Chưa có nội dung nào được dịch để tóm tắt.", 'info');
        return;
      }
      
      contentToSummarize = pages
        .map(p => `--- Trang ${p} ---\n${translations[p].content}`)
        .join("\n\n");
        
      if (type === 'document' && pages.length < numPages) {
        if (!await askConfirm(`Bạn mới chỉ dịch ${pages.length}/${numPages} trang. Bạn có muốn tóm tắt dựa trên những trang đã dịch không?`)) {
          return;
        }
      }
    }

    // Level 1: hạn mức tóm tắt 20 trang/ngày (đếm theo số trang được tóm tắt)
    const summaryPages = type === 'page' ? 1 : (contentToSummarize.match(/^--- Trang \d+ ---$/gm) || []).length || 1;
    if (effectiveUserLevel < 2) {
      const q = canTranslatePages('summary', summaryPages, user?.uid, effectiveUserLevel);
      if (!q.allowed || q.maxAllowed < summaryPages) {
        showToast(q.message || `Hạn mức tóm tắt hôm nay không đủ cho ${summaryPages} trang.`, 'error');
        setShowUpgradeModal(true); // v13: mở bảng giá để thấy lựa chọn (không tự mua)
        return;
      }
    }

    setTranslationPanelMode('summary');
    setSummaryText('');
    setIsSummarizing(true);
    
    if (summarySignalRef.current) {
      summarySignalRef.current.abort();
    }
    summarySignalRef.current = new AbortController();
    const summaryT0 = performance.now();
    
    try {
      const g = (translationService.current as any).summarizeContent(
        contentToSummarize, 
        type, 
        summarySignalRef.current.signal
      );
      
      let fullSummary = "";
      for await (const chunk of g) {
        fullSummary += chunk;
        setSummaryText(fullSummary);
      }
      if (effectiveUserLevel < 2 && fullSummary.trim()) recordDailyUsage('summary', summaryPages, user?.uid);
      if (fullSummary.trim()) trackTranslation('summary', { ok: true, pages: summaryPages, ms: performance.now() - summaryT0, doc: fileId || currentFileName });
    } catch (error: any) {
      if (error.message !== "Summarization aborted" && error.message !== "Aborted") {
        trackTranslation('summary', { ok: false, error, page: currentPage, level: effectiveUserLevel });
        console.error("Summarization error:", error);
        showToast(`Lỗi tóm tắt: ${formatErrorMessage(error)}`, 'error');
      }
    } finally {
      setIsSummarizing(false);
      summarySignalRef.current = null;
    }
  };

  const handleSaveSummary = async () => {
    if (!summaryText || isSummarizing) return;
    if (!hasCloudStorageRef.current) {
      showToast("Lưu tóm tắt online là tính năng thuộc gói Lưu trữ bản dịch. Hãy nâng cấp để lưu lên đám mây.", 'info');
      setShowUpgradeModal(true);
      return;
    }
    if (!fileId || isLocalOnly) {
      showToast("Vui lòng tải tệp lên đám mây để lưu tóm tắt.", 'info');
      return;
    }

    const userId = fileOwnerId || auth.currentUser?.uid;
    if (!userId) {
      showToast("Vui lòng đăng nhập để lưu tóm tắt.", 'error');
      return;
    }
    // v11.10: tài liệu người khác chia sẻ chỉ được xem — không ghi được vào tài liệu của họ
    if (auth.currentUser && userId !== auth.currentUser.uid) {
      showToast("Đây là tài liệu được chia sẻ (chỉ xem). Hãy lưu bản sao vào \"Của tôi\" rồi lưu tóm tắt trên bản sao.", 'info');
      return;
    }

    setIsSavingSummary(true);
    try {
      const summaryId = `summary_${Date.now()}`;
      if (isMysqlStore()) {
        await saveSummaryRemote(userId, fileId, summaryText, summaryRange.from === summaryRange.to ? 'page' : 'chapter', `${summaryRange.from}-${summaryRange.to}`);
        showToast("Đã lưu tóm tắt thành công", 'success');
        return;
      }
      await setDoc(doc(db, `users/${userId}/documents/${fileId}/summaries`, summaryId), {
        content: summaryText,
        type: summaryRange.from === summaryRange.to ? 'page' : 'chapter', // approximation
        range: `${summaryRange.from}-${summaryRange.to}`,
        createdAt: serverTimestamp()
      });
      showToast("Đã lưu tóm tắt thành công", 'success');
    } catch (error: any) {
      console.error("Lỗi khi lưu tóm tắt:", error);
      handleFirestoreError(error, OperationType.CREATE, `users/${userId}/documents/${fileId}/summaries`);
    } finally {
      setIsSavingSummary(false);
    }
  };

  const handleDownloadSummary = async () => {
    if (!summaryText) return;
    
    try {
      showToast("Đang chuẩn bị tệp Word tóm tắt...", 'info');
      const rangeText = summaryRange.from === summaryRange.to
        ? `Trang ${summaryRange.from}`
        : `Từ trang ${summaryRange.from} đến trang ${summaryRange.to}`;

      const { exportSummaryToWord } = await import('./utils/wordExporter');
      await exportSummaryToWord({
        currentFileName,
        summaryText,
        summaryRangeText: rangeText
      });
      showToast("Đã tải bản tóm tắt (.docx)", 'success');
    } catch (error) {
      console.error("Lỗi khi tải xuống tóm tắt Word:", error);
      showToast("Không thể tải xuống tóm tắt dạng Word", 'error');
    }
  };

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [pdfScrollEl, setPdfScrollEl] = useState<HTMLDivElement | null>(null);
  const setPdfContainerEl = useCallback((el: HTMLDivElement | null) => {
    (containerRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    setPdfScrollEl(el);
  }, []);

  // v11.3: zoom bằng hai ngón tay (điện thoại / máy tính bảng) cho PDF gốc, bản dịch giữ định dạng và bản dịch chữ
  const PDF_ZOOM_MIN = 0.5, PDF_ZOOM_MAX = 3; // cùng giới hạn với nút +/− và Ctrl + lăn chuột
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const commitPinchZoom = useCallback((next: number) => {
    const v = Number(Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, next)).toFixed(2));
    if (Math.abs(v - zoomRef.current) < 0.005) return false;
    setIsAutoFit(false);
    setZoom(v);
    return true;
  }, []);
  const pdfZoomControl = useMemo(() => ({
    getValue: () => zoomRef.current,
    commit: commitPinchZoom,
    min: PDF_ZOOM_MIN,
    max: PDF_ZOOM_MAX,
  }), [commitPinchZoom]);
  usePinchZoom(pdfScrollEl, {
    ...pdfZoomControl,
    enabled: !!pdfDoc,
    getTarget: () => canvasRef.current,
  });
  const [textScrollEl, setTextScrollEl] = useState<HTMLDivElement | null>(null);
  // v13: lật trang thì bản dịch cuộn về đầu
  useEffect(() => { if (textScrollEl && translationPanelMode !== 'layout') textScrollEl.scrollTop = 0; }, [currentPage]); // eslint-disable-line react-hooks/exhaustive-deps
  usePinchZoom(textScrollEl, {
    enabled: translationPanelMode !== 'layout',
    getValue: () => fontSizeRef.current,
    commit: (next: number) => {
      const v = Math.round(Math.min(30, Math.max(12, next)));
      if (v === fontSizeRef.current) return false;
      setFontSize(v);
      return true;
    },
    min: 12,
    max: 30,
    getContent: el => el.querySelector<HTMLElement>('.markdown-body'),
    wheelStep: 1,
  });

  // Kích thước hiển thị của trang PDF bên trái → tab "Giữ định dạng" hiển thị cùng cỡ (phóng to/thu nhỏ đồng bộ)
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const update = () => {
      let r: { width: number; height: number } = el.getBoundingClientRect();
      // v11.3: khung bản gốc đang ẩn (điện thoại, chế độ chỉ xem bản dịch) → lấy cỡ CSS đã đặt khi vẽ,
      // để zoom bằng hai ngón trên bản dịch giữ định dạng vẫn đổi cỡ khung trang
      if (r.width < 2 || r.height < 2) r = { width: parseFloat(el.style.width) || 0, height: parseFloat(el.style.height) || 0 };
      if (r.width < 2 || r.height < 2) return;
      setLeftPageBox(prev => (prev && Math.abs(prev.w - r.width) < 0.5 && Math.abs(prev.h - r.height) < 0.5) ? prev : { w: r.width, h: r.height });
    };
    update();
    const t = setTimeout(update, 350); // sau hiệu ứng chuyển cảnh
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => { clearTimeout(t); ro.disconnect(); };
  }, [pdfDoc, currentPage, zoom, isFullScreen, isRendering]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const renderTaskRef = useRef<any>(null);
  const lastRenderedImageRef = useRef<{ page: number, zoom: number, buffer: string } | null>(null);
  const translationService = useRef<TranslationService | null>(null);

  // Pre-load PDF worker
  useEffect(() => {
    dlog(`[MedTran] Pre-loading PDF worker v${pdfjs.version}...`);
  }, []);

  const handleFileSelectFromExplorer = async (fileData: FileData, isAutoRestore = false) => {
    // v10.3: dọn tài liệu cũ TRƯỚC (cùng lượt render với đổi fileId), rồi mới nạp bản dịch đệm của tài liệu mới
    const gen = beginFileSwitch();
    activeFileDataRef.current = fileData;
    activeDriveFileRef.current = null;
    activeFileBufferRef.current = null;

    setIsPdfLoading(true);
    setPdfError(null);
    setFileId(fileData.id);
    setFileOwnerId(fileData.ownerId || user?.uid || null);
    setCurrentFileName(fileData.name);
    if (!isAutoRestore) void logDocAction('view', { docId: fileData.id, docName: fileData.name, ownerId: fileData.ownerId || undefined });
    setShowExplorer(false);
    setIsLocalOnly(false);

    // Pre-load cached translations if available (v10.3: cùng khoá với lúc lưu = fileId || tên file)
    loadCachedTranslationsFor([fileData.id || fileData.name], gen);

    // On mobile, switch to split view automatically when opening a file
    if (window.innerWidth < 768) {
      setMobileViewMode('split');
    } else {
      // v12.12: máy tính bảng / máy tính → mở sẵn khung dịch bên cạnh (trước đây máy tính bảng dọc chỉ thấy PDF, không biết dịch ở đâu)
      setShowTranslationPanel(true);
    }

    setFile(null); // We don't have a local File object

    try {
      dlog(`[MedTran] Loading PDF document: ${fileData.name}`);
      setCurrentFileName(fileData.name);
      let pdf;
      if (fileData.driveFileId) {
        // Fetch ArrayBuffer directly from Google Drive API
        const arrayBuffer = await downloadDriveFileAsArrayBuffer(fileData.driveFileId, { name: fileData.name });
        activeFileBufferRef.current = arrayBuffer;
        activeFileDataRef.current = fileData;
        pdf = await loadPdfSafe({ ...PDFJS_SAFE_OPTIONS, // v10.3: tắt eval (CVE-2024-4367)
          data: arrayBuffer.slice(0), // bản sao: pdf.js detach buffer → lưu phiên lỗi DataCloneError
          cMapUrl: PDFJS_CMAP_URL,
          cMapPacked: true,
          disableAutoFetch: false,
          disableStream: false,
        });
      } else if (fileData.downloadUrl) {
        // v10.3: chỉ tải từ URL https Google Drive / Firebase Storage (downloadUrl đến từ Firestore, có thể bị sửa)
        if (!isSafeDownloadUrl(fileData.downloadUrl)) {
          throw new Error("Liên kết tải tệp không hợp lệ (chỉ chấp nhận Google Drive / Firebase Storage).");
        }
        setFileUrl(fileData.downloadUrl);
        pdf = await loadPdfSafe({ ...PDFJS_SAFE_OPTIONS, // v10.3: tắt eval (CVE-2024-4367)
          url: fileData.downloadUrl,
          cMapUrl: PDFJS_CMAP_URL,
          cMapPacked: true,
          disableAutoFetch: false,
          disableStream: false,
        });
      } else {
        throw new Error("Không tìm thấy thông tin tệp trên Google Drive.");
      }
      // v10.3: đã mở tài liệu khác trong lúc tải → bỏ bản này
      if (fileIdRef.current !== gen) { pdf.destroy().catch(() => {}); return; }
      setPdfDoc(pdf);
      setNumPages(pdf.numPages);
    } catch (error: any) {
      if (fileIdRef.current !== gen) return; // v10.3: lỗi của tài liệu cũ — bỏ qua
      console.error("Error loading PDF from Google Drive:", error);
      clearActiveDocSession();
      if (isAutoRestore && error?.message !== 'CHUA_KET_NOI_DRIVE') {
        setPdfDoc(null);
        setFile(null);
        setShowExplorer(true);
        setPdfError(null);
        showToast("Tài liệu phiên trước không thể tải từ Google Drive (Mã lỗi 404). Đã về trang chủ.", "info");
      } else {
        if (error.message === 'CHUA_KET_NOI_DRIVE') {
          setPdfError('Tài liệu này lưu trên Google Drive của bạn. Kết nối Google Drive để mở lại (bấm "Cấp quyền Google Drive" bên dưới nếu bạn đã đóng hộp hỏi quyền).');
          ensureDriveAccess('open').then(ok => { if (ok) { setDriveReauth(null); setPdfError(null); handleFileSelectFromExplorer(fileData, false); } else setDriveReauth({ retry: () => handleFileSelectFromExplorer(fileData, false), busy: false }); });
        } else if (error.message?.includes('404')) {
          setPdfError('Tệp PDF này không còn tồn tại trên Google Drive (Mã lỗi 404). Vui lòng chọn tài liệu khác.');
        } else {
          setPdfError(`Không thể tải tệp PDF từ Google Drive: ${error.message || "Lỗi không xác định"}`);
        }
      }
    } finally {
      setIsPdfLoading(false);
    }
  };

  const handleOpenDriveFile = async (driveFile: DriveFileMetadata, isAutoRestore = false) => {
    activeFileDataRef.current = null;
    activeDriveFileRef.current = driveFile;
    activeFileBufferRef.current = null;

    setShowDrivePickerModal(false);

    const currentUser = auth.currentUser;
    if (!currentUser) {
      showToast("Vui lòng đăng nhập để mở tài liệu.", "info");
      return;
    }
    if (!isAutoRestore) void logDocAction('open_drive', { docId: driveFile.id, docName: driveFile.name });

    // v10.3: dọn tài liệu cũ NGAY (trước đây không tăng thế hệ, không huỷ dịch toàn bộ, bản dịch đệm bị xoá sau khi tải)
    const gen = beginFileSwitch();
    setShowExplorer(false);
    setIsPdfLoading(true);
    setPdfError(null);
    setCurrentFileName(driveFile.name);
    setFile(null);
    setFileId(null);
    setFileOwnerId(currentUser.uid);
    setIsLocalOnly(false);
    // v11.20: tệp Drive này đã có trong "Tài liệu của tôi" → dùng mã tài liệu đó để tải/lưu bản dịch trên tài khoản
    if (isMysqlStore()) {
      docStore.findDocByDrive(driveFile.id)
        .then(d => { if (d && fileIdRef.current === gen) setFileId(d.id); })
        .catch(e => console.warn('[docStore] Không tìm được tài liệu gắn với tệp Drive:', e));
    }

    // v10.3: khoá đệm phải TRÙNG khoá lúc lưu (fileId || tên file → file Drive không có fileId nên là tên file);
    // thử thêm khoá cũ driveFile.id để không mất bản đệm cũ
    loadCachedTranslationsFor([driveFile.name, driveFile.id], gen);

    try {
      dlog(`[MedTran] Opening Google Drive File (No Auto-Save): ${driveFile.name} (${driveFile.id})`);
      const arrayBuffer = await downloadDriveFileAsArrayBuffer(driveFile.id, { name: driveFile.name });
      activeFileBufferRef.current = arrayBuffer;
      activeDriveFileRef.current = driveFile;
      
      const pdf = await loadPdfSafe({ ...PDFJS_SAFE_OPTIONS, // v10.3: tắt eval (CVE-2024-4367)
        data: arrayBuffer.slice(0), // bản sao: pdf.js detach buffer → lưu phiên lỗi DataCloneError
        cMapUrl: PDFJS_CMAP_URL,
        cMapPacked: true,
        disableAutoFetch: false,
        disableStream: false,
      });
      // v10.3: đã mở tài liệu khác trong lúc tải → bỏ bản này
      if (fileIdRef.current !== gen) { pdf.destroy().catch(() => {}); return; }
      setPdfDoc(pdf);
      setNumPages(pdf.numPages);

      saveActiveDocSession({
        fileName: driveFile.name,
        currentPage: 1,
        driveFile
      });
    } catch (error: any) {
      if (fileIdRef.current !== gen) return; // v10.3: lỗi của tài liệu cũ — bỏ qua
      console.error("Error opening PDF from Google Drive:", error);
      clearActiveDocSession();
      if (isAutoRestore && error?.message !== 'CHUA_KET_NOI_DRIVE') {
        setPdfDoc(null);
        setFile(null);
        setShowExplorer(true);
        setPdfError(null);
        showToast("Tài liệu phiên trước không thể tải từ Google Drive (Mã lỗi 404). Đã về trang chủ.", "info");
      } else {
        if (error.message === 'CHUA_KET_NOI_DRIVE') {
          setPdfError('Tài liệu này lưu trên Google Drive của bạn. Kết nối Google Drive để mở lại (bấm "Cấp quyền Google Drive" bên dưới nếu bạn đã đóng hộp hỏi quyền).');
          ensureDriveAccess('open').then(ok => { if (ok) { setDriveReauth(null); setPdfError(null); handleOpenDriveFile(driveFile, false); } else setDriveReauth({ retry: () => handleOpenDriveFile(driveFile, false), busy: false }); });
        } else if (error.message?.includes('404')) {
          setPdfError('Tệp PDF này không còn tồn tại trên Google Drive (Mã lỗi 404). Vui lòng chọn tài liệu khác.');
        } else {
          setPdfError(`Không thể tải tệp PDF từ Google Drive: ${error.message || "Lỗi không xác định"}`);
        }
      }
    } finally {
      setIsPdfLoading(false);
    }
  };

  const handleSaveDriveFile = (driveFile: DriveFileMetadata) => {
    setDriveFileToSave(driveFile);
    setShowDriveFolderModal(true);
  };

  const confirmSaveDriveFileToFolder = async (folderId: string | null) => {
    setShowDriveFolderModal(false);
    const currentUser = auth.currentUser;
    if (!currentUser || !driveFileToSave) return;

    try {
      if (isMysqlStore()) {
        await docStore.createDoc({
          name: driveFileToSave.name, folderId, driveFileId: driveFileToSave.id, token: driveFileToSave.id,
          downloadUrl: driveFileToSave.webViewLink || '', size: Number(driveFileToSave.size) || 0, type: driveFileToSave.mimeType || 'application/pdf',
        });
      } else await addDoc(collection(db, `users/${currentUser.uid}/documents`), {
        name: driveFileToSave.name,
        folderId: folderId,
        ownerId: currentUser.uid,
        sharedWith: [],
        driveFileId: driveFileToSave.id,
        token: driveFileToSave.id,
        downloadUrl: driveFileToSave.webViewLink || '',
        size: driveFileToSave.size || 0,
        type: driveFileToSave.mimeType || 'application/pdf',
        createdAt: serverTimestamp()
      });

      showToast(`Đã lưu "${driveFileToSave.name}" vào quản lý tài liệu thành công.`, 'success');
      setDriveFileToSave(null);
    } catch (error: any) {
      console.error("Error saving drive file:", error);
      showToast("Lỗi khi lưu tài liệu: " + error.message, 'error');
    }
  };

  const handleBulkTranslateFromExplorer = (fileData: FileData) => {
    shouldAutoBulkRef.current = true;
    setShowTranslationPanel(true);
    handleFileSelectFromExplorer(fileData);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    // Reset input value so the same file can be selected again
    e.target.value = '';
    
    if (!selectedFile) return;

    // Check file size (200MB limit)
    if (selectedFile.size > 200 * 1024 * 1024) {
      setUploadError("File quá lớn. Vui lòng chọn file dưới 200MB.");
      setTimeout(() => setUploadError(null), 5000);
      return;
    }

    const isPdf = selectedFile.type === 'application/pdf' || 
                  selectedFile.type === 'application/x-pdf' ||
                  selectedFile.name.toLowerCase().endsWith('.pdf');
    
    if (isPdf) {
      // v10.3: dọn tài liệu cũ TRƯỚC khi đổi fileId (trước đây bản dịch đệm vừa nạp bị xoá sau 100 ms,
      // và fileOwnerId/isLocalOnly của tài liệu trước vẫn giữ → ghi nhầm vào tài liệu của người khác)
      const gen = beginFileSwitch();
      setIsPdfLoading(true);
      setPdfError(null);
      
      // Generate a document ID based on filename and size
      const docId = `${selectedFile.name.replace(/[^a-zA-Z0-9]/g, '_')}_${selectedFile.size}`;
      setFileId(docId);
      setFileOwnerId(user?.uid || null);
      setIsLocalOnly(true);
      setCurrentFileName(selectedFile.name);
      setShowExplorer(false);
      activeFileDataRef.current = null;
      activeDriveFileRef.current = null;
      activeFileBufferRef.current = null;

      try {
        const arrayBuffer = await selectedFile.arrayBuffer();
        if (fileIdRef.current === gen) activeFileBufferRef.current = arrayBuffer;
      } catch (e) {
        console.warn("Could not cache file buffer:", e);
      }
      if (fileIdRef.current !== gen) return;

      loadCachedTranslationsFor([docId], gen);

      // On mobile, switch to split view automatically when opening a file
      if (window.innerWidth < 768) {
        setMobileViewMode('split');
      } else {
        // v12.12: máy tính bảng / máy tính → mở sẵn khung dịch bên cạnh (trước đây máy tính bảng dọc chỉ thấy PDF, không biết dịch ở đâu)
        setShowTranslationPanel(true);
      }

      // Small delay to allow UI to update and browser to settle after file picker
      await new Promise(resolve => setTimeout(resolve, 100));

      if (fileIdRef.current !== gen) return;

      // Clear previous
      // v10.3: PDF cũ được huỷ tự động SAU khi state đã chuyển sang tài liệu mới (xem effect pdfDoc bên dưới)
      if (fileUrl && fileUrl.startsWith('blob:')) URL.revokeObjectURL(fileUrl);

      setFile(selectedFile);
      
      try {
        // For iOS Chrome/Safari stability, we'll try loading via ArrayBuffer if Blob URL fails
        // but first try the efficient Blob URL method
        const url = URL.createObjectURL(selectedFile);
        setFileUrl(url);
        
        dlog(`[MedTran] Loading PDF: ${selectedFile.name} (${Math.round(selectedFile.size / 1024)} KB)`);

        const pdf = await loadPdfSafe({ ...PDFJS_SAFE_OPTIONS, // v10.3: tắt eval (CVE-2024-4367)
          url,
          // Use cdnjs for cmaps as well for high performance
          cMapUrl: PDFJS_CMAP_URL,
          cMapPacked: true,
          disableAutoFetch: false,
          disableStream: false,
        });
        if (fileIdRef.current !== gen) { pdf.destroy().catch(() => {}); return; } // v10.3
        setPdfDoc(pdf);
        setNumPages(pdf.numPages);
      } catch (error: any) {
        if (fileIdRef.current !== gen) return; // v10.3
        console.error("Error loading PDF with Blob URL, trying ArrayBuffer fallback:", error);
        
        try {
          // Fallback: Read as ArrayBuffer (more stable on some mobile browsers)
          const arrayBuffer = await selectedFile.arrayBuffer();
          const pdf = await loadPdfSafe({ ...PDFJS_SAFE_OPTIONS, // v10.3: tắt eval (CVE-2024-4367)
            data: arrayBuffer,
            cMapUrl: PDFJS_CMAP_URL,
            cMapPacked: true,
          });
          if (fileIdRef.current !== gen) { pdf.destroy().catch(() => {}); return; } // v10.3
          setPdfDoc(pdf);
          setNumPages(pdf.numPages);
        } catch (fallbackError: any) {
          console.error("Final PDF loading error:", fallbackError);
          setPdfError(`Không thể tải file PDF: ${fallbackError.message || "Lỗi không xác định"}`);
        }
      } finally {
        setIsPdfLoading(false);
      }
    } else {
      setUploadError("Vui lòng chọn file định dạng PDF.");
      setTimeout(() => setUploadError(null), 5000);
    }
  };

  const renderPage = useCallback(async (pageNum: number) => {
    if (!pdfDoc || !canvasRef.current || !textLayerRef.current) return;

    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

    // Bounds check to prevent "Invalid page request"
    if (pageNum < 1 || pageNum > pdfDoc.numPages) {
      console.warn(`[MedTran] Invalid page request: ${pageNum}. Document has ${pdfDoc.numPages} pages.`);
      return;
    }

    const requestId = ++renderRequestIdRef.current;

    // 1. Instant Cache Check - If we have this page rendered at this zoom, show it immediately!
    const cached = pageCacheRef.current.get(pageNum);
    if (cached && Math.abs(cached.zoom - zoom) < 0.01) {
      dlog(`[MedTran] Instant Cache Hit for page ${pageNum}`);
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d', { alpha: false });
      if (context) {
        canvas.width = cached.canvas.width;
        canvas.height = cached.canvas.height;
        canvas.style.width = cached.canvas.style.width;
        canvas.style.height = cached.canvas.style.height;
        context.drawImage(cached.canvas, 0, 0);
        
        // Restore text layer if available
        if (cached.textContent && textLayerRef.current) {
          const textLayerDiv = textLayerRef.current;
          textLayerDiv.innerHTML = '';
          const page = await pdfDoc.getPage(pageNum);
          const textViewport = page.getViewport({ scale: zoom });
          textLayerDiv.style.width = `${textViewport.width}px`;
          textLayerDiv.style.height = `${textViewport.height}px`;
          textLayerDiv.style.setProperty('--scale-factor', textViewport.scale.toString());
          
          await (pdfjs as any).renderTextLayer({
            textContentSource: cached.textContent,
            container: textLayerDiv,
            viewport: textViewport,
            textDivs: []
          }).promise;
          page.cleanup();
        }
        
        setIsRendering(false);
        isRenderingRef.current = false;
        return;
      }
    }

    setIsRendering(true);
    isRenderingRef.current = true;

    // Ensure previous render task is cancelled
    if (renderTaskRef.current) {
      renderTaskRef.current.cancel();
      renderTaskRef.current = null;
    }

    // Give a tiny gap for the main thread to breathe during rapid navigation
    if (isMobile) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }

    // Check if a newer request has come in while we were waiting
    if (requestId !== renderRequestIdRef.current) {
      return;
    }

    try {
      const page = await pdfDoc.getPage(pageNum);
      // v10.2.1: trong lúc chờ getPage, lần vẽ khác có thể đã bắt đầu trên cùng canvas → bỏ nếu đã có yêu cầu mới hơn,
      // và huỷ lần vẽ đang chạy ngay trước khi vẽ (hết lỗi "Cannot use the same canvas during multiple render()")
      if (requestId !== renderRequestIdRef.current) return;
      if (renderTaskRef.current) { try { renderTaskRef.current.cancel(); } catch { /* ignore */ } renderTaskRef.current = null; }
      
      // iOS Canvas Limit Check: Ensure canvas doesn't exceed 4096px which is safe for most mobile browsers
      const MAX_CANVAS_DIMENSION = 4096;
      let renderScale = zoom * 2;
      const baseViewport = page.getViewport({ scale: 1 });
      
      if (baseViewport.width * renderScale > MAX_CANVAS_DIMENSION || baseViewport.height * renderScale > MAX_CANVAS_DIMENSION) {
        renderScale = Math.min(MAX_CANVAS_DIMENSION / baseViewport.width, MAX_CANVAS_DIMENSION / baseViewport.height);
        dlog(`[MedTran] Đã giới hạn tỉ lệ render cho mobile: ${renderScale}`);
      }
      
      const viewport = page.getViewport({ scale: renderScale });
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d', { alpha: false }); // Optimization: disable alpha if not needed

      if (context) {
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        canvas.style.width = `${viewport.width / (renderScale / zoom)}px`;
        canvas.style.height = `${viewport.height / (renderScale / zoom)}px`;
        
        const renderTask = page.render({
          canvasContext: context,
          viewport: viewport,
        } as any);
        renderTaskRef.current = renderTask;
        await renderTask.promise;
        
        // Small delay for mobile browsers to ensure canvas buffer is flushed before capture
        if (isMobile) {
          await new Promise(resolve => setTimeout(resolve, 150));
        }

        // Only update state if this is still the current request
        if (requestId === renderRequestIdRef.current) {
          // Signal that visual rendering is done so translation can start immediately
          setIsRendering(false);
          isRenderingRef.current = false;
          renderTaskRef.current = null;
          
          // LAZY OPERATIONS: Capture image and Text layer slightly after visual render
          // This prevents the UI from "freezing" between page turns
          setTimeout(async () => {
             if (requestId !== renderRequestIdRef.current) return;

             try {
               // 1. Capture for Translation
               const MAX_DIMENSION = 1024;
               let captureCanvas = canvas;
               
               if (canvas.width > MAX_DIMENSION || canvas.height > MAX_DIMENSION) {
                 const tempCanvas = document.createElement('canvas');
                 const ratio = Math.min(MAX_DIMENSION / canvas.width, MAX_DIMENSION / canvas.height);
                 tempCanvas.width = canvas.width * ratio;
                 tempCanvas.height = canvas.height * ratio;
                 const tempCtx = tempCanvas.getContext('2d');
                 if (tempCtx) {
                   tempCtx.drawImage(canvas, 0, 0, tempCanvas.width, tempCanvas.height);
                   captureCanvas = tempCanvas;
                 }
               }
               
               const buffer = captureCanvas.toDataURL('image/jpeg', 0.65);
               if (buffer.length > 1000) {
                 lastRenderedImageRef.current = { page: pageNum, zoom, buffer };
               }

               // 2. Render Text Layer
               const textContent = await page.getTextContent();
               
               // Cache this result for next time
               if (requestId === renderRequestIdRef.current) {
                 const cacheCanvas = document.createElement('canvas');
                 cacheCanvas.width = canvas.width;
                 cacheCanvas.height = canvas.height;
                 cacheCanvas.style.width = canvas.style.width;
                 cacheCanvas.style.height = canvas.style.height;
                 const cacheCtx = cacheCanvas.getContext('2d');
                 if (cacheCtx) cacheCtx.drawImage(canvas, 0, 0);
                 
                 pageCacheRef.current.set(pageNum, { 
                   canvas: cacheCanvas, 
                   zoom, 
                   textContent 
                 });

                 // LRU: Evict oldest if limit reached
                 if (pageCacheRef.current.size > CACHE_SIZE_LIMIT) {
                   const oldestKey = pageCacheRef.current.keys().next().value;
                   if (oldestKey !== undefined) {
                     const old = pageCacheRef.current.get(oldestKey);
                     if (old?.canvas) {
                       old.canvas.width = 0;
                       old.canvas.height = 0;
                     }
                     pageCacheRef.current.delete(oldestKey);
                   }
                 }
               }

               const textLayerDiv = textLayerRef.current;
               if (textLayerDiv && requestId === renderRequestIdRef.current) {
                 textLayerDiv.innerHTML = '';
                 const textViewport = page.getViewport({ scale: zoom });
                 textLayerDiv.style.width = `${textViewport.width}px`;
                 textLayerDiv.style.height = `${textViewport.height}px`;
                 textLayerDiv.style.left = '0';
                 textLayerDiv.style.top = '0';
                 textLayerDiv.style.setProperty('--scale-factor', textViewport.scale.toString());
                 
                 await (pdfjs as any).renderTextLayer({
                   textContentSource: textContent,
                   container: textLayerDiv,
                   viewport: textViewport,
                   textDivs: []
                 }).promise;
               }
             } catch (err) {
               console.warn("[MedTran] Lazy post-render failed:", err);
             } finally {
               // Crucial for memory: cleanup page resources
               page.cleanup();
             }
          }, 150);
        }
      }
    } catch (error: any) {
      if (error.name !== 'RenderingCancelledException' && !/same canvas during multiple render/i.test(String(error?.message))) {
        console.error("Error rendering page:", error);
      }
      
      if (requestId === renderRequestIdRef.current) {
        setIsRendering(false);
        isRenderingRef.current = false;
        renderTaskRef.current = null;
      }
    }
  }, [pdfDoc, zoom]);

  const fitToWidth = async () => {
    if (!pdfDoc || !containerRef.current) return;
    
    // Use the current page from the doc to be safe
    const pageToFit = currentPage;
    if (pageToFit < 1 || pageToFit > pdfDoc.numPages) return;

    requestAnimationFrame(async () => {
      if (!pdfDoc || !containerRef.current) return;
      try {
        const page = await pdfDoc.getPage(pageToFit);
        const viewport = page.getViewport({ scale: 1 });
        const rect = containerRef.current.getBoundingClientRect();
        // v11.4.1: khung PDF đang ẩn (toàn màn hình, chỉ xem bản dịch) → vừa theo bề ngang màn hình để bản dịch giữ định dạng
        // hiện to hết khung; khung ẩn ở chế độ khác → giữ zoom cũ (trước đây ra zoom âm)
        const w = rect.width >= 50 ? rect.width : (isFullScreenRef.current && fsViewModeRef.current === 'translation' ? window.innerWidth : 0);
        if (w < 50) { page.cleanup(); return; }
        const containerWidth = w - 64;
        const newZoom = containerWidth / viewport.width;
        setZoom(Number(newZoom.toFixed(2)));
        page.cleanup();
      } catch (error) {
        console.error("Error fitting to width:", error);
      }
    });
  };

  useEffect(() => {
    if (pdfDoc && isAutoFit) {
      fitToWidth();
    }
  }, [mobileViewMode, fsViewMode, isFullScreen, pdfDoc, isAutoFit]);

  const fitToWidthAction = () => {
    setIsAutoFit(true);
    fitToWidth();
  };

  const cancelTranslation = useCallback(() => {
    const currentFileId = fileIdRef.current;
    
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsTranslating(false);
    setActiveTranslation(null);
    
    // Update status of the page being translated to error or idle
    const targetPage = currentPage;
    if (translatingPagesRef.current.has(targetPage)) {
      if (fileIdRef.current === currentFileId) {
        setTranslations(prev => ({
          ...prev,
          [targetPage]: { ...prev[targetPage], status: 'error', content: 'Đã dừng dịch thuật.' }
        }));
      }
      translatingPagesRef.current.delete(targetPage);
    }
  }, [currentPage]);

  const performTranslationRaw = useCallback(async (
    targetPage: number, 
    signal: AbortSignal, 
    engine?: TranslationEngine,
    onProgress?: (content: string) => void
  ) => {
    const currentFileId = fileIdRef.current;
    if (!translationService.current || !pdfDoc) return null;

    // 0. Ưu tiên lớp chữ: dựng Markdown chuẩn cấu trúc từ PDF rồi chỉ dịch chữ (nhanh, ít token, không lỗi đọc ảnh)
    const svc: any = translationService.current;
    // Ngữ cảnh nối câu: đoạn cuối trang trước (lớp chữ đã trích trên máy, không tốn token mới)
    const prevPageText: any = (pageCacheRef.current.get(targetPage - 1) as any)?.textContent;
    const prevTail: string = prevPageText?.items ? (prevPageText.items as any[]).map((it: any) => it.str || '').filter(Boolean).join(' ').slice(-700) : '';
    if (textFirstRef.current && typeof svc.translateMarkdownPageStream === 'function') {
      let started = false;
      try {
        const md = await buildPageMarkdown(pdfDoc, targetPage);
        if (signal.aborted) return null;
        if (md.eligible) {
          // Trang dài → 2–3 phần dịch SONG SONG (thời gian chờ ≈ phần dài nhất). Phần đầu hiện dần như cũ;
          // phần sau hiện ngay khi các phần trước nó xong, giữ đúng thứ tự.
          // Tài liệu tham khảo (≥ 2 mục liền nhau) giữ nguyên, không gửi AI → trang tham khảo gần như 0 token
          const segs = splitReferenceSegments(md.markdown);
          const pp = svc.parallelPlan?.(engine || selectedEngine) || { minChars: 5000, maxParts: 2, targetChars: 3500 };
          const plan: { text: string; pass: boolean }[] = [];
          for (const sg of segs) {
            if (sg.passthrough) plan.push({ text: sg.text, pass: true });
            else for (const p of splitMarkdownForParallel(sg.text, pp.minChars, pp.maxParts, pp.targetChars)) plan.push({ text: p, pass: false });
          }
          const parts = plan.map(p => p.text);
          const results = plan.map(p => (p.pass ? p.text : ''));
          const done = plan.map(p => p.pass);
          let lastUpdate = 0;
          const visible = () => {
            let out = '';
            for (let i = 0; i < parts.length; i++) {
              if (!results[i]) break;
              out += (i ? '\n\n' : '') + results[i];
              if (!done[i]) break;
            }
            return out;
          };
          const emit = (force = false) => {
            const now = Date.now();
            if (onProgress && (force || now - lastUpdate > 120)) { onProgress(visible()); lastUpdate = now; }
          };
          await Promise.all(parts.map(async (part, i) => {
            if (plan[i].pass) return;
            for await (const chunk of svc.translateMarkdownPageStream(part, targetPage, signal, engine || selectedEngine, prevTail)) {
              if (signal.aborted) break;
              started = true;
              results[i] += chunk;
              emit();
            }
            done[i] = true;
            emit(true);
          }));
          if (signal.aborted) return null;
          let fullContent = results.map(r => r.trim()).filter(Boolean).join('\n\n');
          if (fullContent.trim()) {
            // Bảo đảm 100% tiếng Việt: dòng AI bỏ sót tiếng Anh → dịch bù riêng các dòng đó
            fullContent = await fixUntranslatedLines(fullContent, svc, signal);
            if (signal.aborted) return null;
            const finalized = finalizeVietnamesePage(md.markdown, fullContent); // v11.4: thuật ngữ tiếng Anh còn sót + thống nhất dấu thanh
            const numIssue = checkNumeric(md.markdown, finalized);
            if (numIssue) showToast(`\u26a0\ufe0f Trang ${targetPage}: đối chiếu số liệu phát hiện ${describeNumericIssue(numIssue)}. Hãy soát lại trang này trước khi dùng.`, 'error');
            return finalized;
          }
        } else {
          dlog(`[MedTran] Trang ${targetPage}: dùng ảnh (${md.reason}).`);
        }
      } catch (e: any) {
        if (signal.aborted || e?.name === 'AbortError' || e?.message === 'Translation aborted') return null;
        if (started) throw e;
        console.warn(`[MedTran] Dịch theo lớp chữ thất bại ở trang ${targetPage}, chuyển sang đọc ảnh:`, e);
      }
    }

    try {
      // 1. Image preparation
      let imageBuffer = "";
      let sourceCanvas: HTMLCanvasElement | null = null;
      const cached = pageCacheRef.current.get(targetPage);
      
      // Use live canvas if it's the current page, otherwise use cache
      if (targetPage === currentPageRef.current && canvasRef.current && canvasRef.current.width > 0) {
        sourceCanvas = canvasRef.current;
        imageBuffer = optimizeCanvasImage(canvasRef.current);
      } else if (cached?.canvas && cached.canvas.width > 0) {
        sourceCanvas = cached.canvas;
        imageBuffer = optimizeCanvasImage(cached.canvas);
      }
      
      // Fallback: If no image buffer from live/cached canvas, render via pdfDoc
      if (!imageBuffer) {
        const pdfPage = await pdfDoc.getPage(targetPage);
        const viewport = pdfPage.getViewport({ scale: 1.5 });
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = viewport.width;
        tempCanvas.height = viewport.height;
        const ctx = tempCanvas.getContext('2d');
        if (ctx) {
          await pdfPage.render({ canvasContext: ctx, viewport }).promise;
          sourceCanvas = tempCanvas;
          imageBuffer = optimizeCanvasImage(tempCanvas);
        }
        pdfPage.cleanup();
      }

      if (!imageBuffer || signal.aborted) return null;

      // Tiết kiệm token: trang trắng không gửi lên AI
      if (sourceCanvas && isCanvasNearlyBlank(sourceCanvas)) {
        return '*(Trang trống – không có nội dung cần dịch)*';
      }

      // Extract digital text for cross-referencing acronyms, numbers, and dosages
      let textContentStr = "";
      if (cached?.textContent?.items) {
        textContentStr = cached.textContent.items
          .map((item: any) => item.str || "")
          .filter(Boolean)
          .join(" ");
      }

      // 2. Start Stream
      const stream = translationService.current.translateMedicalPageStream({ 
        imageBuffer, 
        textContent: textContentStr,
        contextTail: prevTail,
        pageNumber: targetPage, 
        signal,
        model: engine || selectedEngine
      });

      let fullContent = "";
      let lastUpdate = Date.now();

      for await (const chunk of stream) {
        if (signal.aborted) break;
        fullContent += chunk;
        
        const now = Date.now();
        if (onProgress && now - lastUpdate > 120) {
          onProgress(fullContent);
          lastUpdate = now;
        }
      }

      if (signal.aborted) return null;
      if (fullContent.trim()) {
        fullContent = await fixUntranslatedLines(fullContent, svc, signal); // dòng sót tiếng Anh → dịch bù
        if (signal.aborted) return null;
        const finalizedImg = finalizeVietnamesePage(textContentStr, fullContent); // v11.4
        const numIssueImg = checkNumeric(textContentStr, finalizedImg);
        if (numIssueImg) showToast(`\u26a0\ufe0f Trang ${targetPage}: đối chiếu số liệu phát hiện ${describeNumericIssue(numIssueImg)}. Hãy soát lại trang này trước khi dùng.`, 'error');
        fullContent = finalizedImg;
      }
      return fullContent;

    } catch (error) {
      if (error instanceof Error && (error.name === 'AbortError' || error.message === 'Translation aborted')) {
        return null;
      }
      throw error;
    }
  }, [pdfDoc, selectedEngine]);

  // v12.15: thống kê dịch (mọi Level) — đếm trang thành công / lỗi, thời gian, dịch lại
  const performTranslation = useCallback(async (
    targetPage: number,
    signal: AbortSignal,
    engine?: TranslationEngine,
    onProgress?: (content: string) => void
  ) => {
    const kind = (engine || selectedEngine) === 'gemini-3.6-flash' ? 'advanced' : 'normal';
    const redo = translationsRef.current[targetPage]?.status === 'success';
    const t0 = performance.now();
    try {
      const r = await performTranslationRaw(targetPage, signal, engine, onProgress);
      if (r !== null && !signal.aborted) trackTranslation(kind, { ok: true, ms: performance.now() - t0, doc: fileId || currentFileName, redo });
      return r;
    } catch (e) {
      if (!signal.aborted && !isAbortError(e)) trackTranslation(kind, { ok: false, error: e, page: targetPage, engine: String(engine || selectedEngine), level: effectiveUserLevel });
      throw e;
    }
  }, [performTranslationRaw, selectedEngine, fileId, currentFileName, effectiveUserLevel]);

  // v12.18: chụp trang gốc (vẽ lại từ PDF) + bản dịch (ảnh giữ định dạng / chụp khung dịch thường) để gửi báo lỗi
  const collectPageReport = useCallback(async (): Promise<PageReportCapture> => {
    const page = currentPage;
    const MAX = 650_000; // độ dài chuỗi base64 tối đa mỗi ảnh (~480 KB) — vừa 1 tài liệu Firestore
    const toJpeg = (c: HTMLCanvasElement) => {
      let q = 0.75, url = c.toDataURL('image/jpeg', q);
      let cur = c;
      while (url.length > MAX && q > 0.35) { q -= 0.1; url = cur.toDataURL('image/jpeg', q); }
      while (url.length > MAX && cur.width > 500) {
        const n = document.createElement('canvas'); n.width = Math.round(cur.width * 0.8); n.height = Math.round(cur.height * 0.8);
        n.getContext('2d')!.drawImage(cur, 0, 0, n.width, n.height); cur = n; url = cur.toDataURL('image/jpeg', 0.6);
      }
      return url.length > MAX ? undefined : url;
    };
    const out: PageReportCapture = { origText: '', transText: '' };
    if (pdfDoc) {
      try {
        const pg = await pdfDoc.getPage(page);
        const vp0 = pg.getViewport({ scale: 1 });
        const vp = pg.getViewport({ scale: Math.min(2, 1100 / vp0.width) });
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        await pg.render({ canvasContext: ctx, viewport: vp }).promise;
        out.orig = toJpeg(c);
        const tc: any = await pg.getTextContent();
        out.origText = (tc.items || []).map((x: any) => x.str).join(' ').replace(/\s+/g, ' ').slice(0, 8000);
      } catch (e) { console.warn('[report] trang gốc', e); }
    }
    try {
      if (translationPanelMode === 'layout') {
        const img = document.querySelector(`img[alt="Bản dịch giữ định dạng trang ${page}"]`) as HTMLImageElement | null;
        if (img && img.naturalWidth) {
          const k = Math.min(1, 1100 / img.naturalWidth);
          const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
          const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
          out.trans = toJpeg(c);
        }
      } else {
        const el = document.querySelector('[data-report-target="translation"]') as HTMLElement | null;
        if (el) {
          const { toCanvas } = await import('html-to-image');
          const c = await toCanvas(el, { backgroundColor: '#ffffff', pixelRatio: Math.min(1.5, 900 / Math.max(1, el.offsetWidth)) * (window.devicePixelRatio > 1 ? 1 : 1), cacheBust: false, skipFonts: true,
            filter: (n: any) => !(n?.dataset && n.dataset.reportSkip === '1') });
          out.trans = toJpeg(c);
        }
        out.transText = (translationPanelMode === 'summary' ? summaryText : translations[page]?.content || '').slice(0, 12000);
      }
    } catch (e) { console.warn('[report] bản dịch', e); }
    return out;
  }, [currentPage, pdfDoc, translationPanelMode, translations, summaryText]);

  const translateCurrentPage = useCallback(async (pageNumber?: number, force = false, engine?: TranslationEngine) => {
    const targetPage = pageNumber ?? currentPage;
    const currentFileId = fileIdRef.current;
    
    if (!translationService.current) return;

    // Fast return if already done
    const currentStatus = translationsRef.current[targetPage]?.status;
    if (!force && (currentStatus === 'loading' || currentStatus === 'success')) {
      if (translatingPagesRef.current.has(targetPage)) return;
    }
    // v10.3: trang đang được dịch trước / dịch toàn bộ → không gửi thêm yêu cầu AI trùng (tiến trình vẫn hiện qua onProgress)
    if (!force && translatingPagesRef.current.has(targetPage)) return;
    // v10.3: bấm Dịch thủ công (force) → cho phép tự dịch thử lại trang từng lỗi
    if (force) autoFailedPagesRef.current.delete(targetPage);

    // Abort previous FOREGROUND request only
    if (abortControllerRef.current) abortControllerRef.current.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    
    translatingPagesRef.current.add(targetPage);
    setIsTranslating(true);
    setActiveTranslation({ page: targetPage, content: '', status: 'loading' });

    try {
      if (!hasValidKeysForFolder(activeKeyFolder)) {
        showToast(
          effectiveUserLevel < 4
            ? "Chưa có Key Google Gemini miễn phí khả dụng. Vui lòng thêm key trong Kho API Key."
            : "Chưa có API Key khả dụng. Vui lòng thêm key trong Kho API Key.",
          "error"
        );
        setShowApiSettings(true);
        setIsTranslating(false);
        setActiveTranslation(null);
        translatingPagesRef.current.delete(targetPage);
        return;
      }

      const hasKey = await translationService.current.hasApiKey();
      if (!hasKey) {
        showToast("Vui lòng cấu hình API Key trong Cài đặt.", "error");
        setIsTranslating(false);
        setActiveTranslation(null);
        translatingPagesRef.current.delete(targetPage);
        return;
      }

      const activeEngine = engine || selectedEngine;
      const usageType: TranslationUsageType = activeEngine === 'gemini-3.6-flash' ? 'advanced' : 'normal';
      if (effectiveUserLevel < 2) {
        const quotaCheck = canTranslatePages(usageType, 1, user?.uid, effectiveUserLevel);
        if (!quotaCheck.allowed) {
          showToast(quotaCheck.message || 'Tài khoản Level 1 đã đạt giới hạn dịch trong ngày. Hạn mức sẽ được làm mới vào 0h ngày mai.', 'error');
          setShowUpgradeModal(true); // v13
          setIsTranslating(false);
          setActiveTranslation(null);
          translatingPagesRef.current.delete(targetPage);
          return;
        }
      }

      const content = await performTranslation(
        targetPage, 
        controller.signal, 
        activeEngine,
        (text) => {
          if (currentPageRef.current === targetPage) {
            setActiveTranslation({ page: targetPage, content: text, status: 'loading' });
          }
        }
      );

      if (content !== null) {
        if (effectiveUserLevel < 2) {
          recordDailyUsage(usageType, 1, user?.uid);
        }
        const finalResult = { content, status: 'success' as const };
        if (fileIdRef.current === currentFileId) {
          autoFailedPagesRef.current.delete(targetPage);
          setTranslations(prev => ({ ...prev, [targetPage]: finalResult }));
          setActiveTranslation({ page: targetPage, content, status: 'success' });
          
          if (user && fileId && fileOwnerId) {
            savePageToCloud(fileOwnerId, fileId, targetPage, content);
          }
        }
        
        setTimeout(() => {
          if (currentPageRef.current === targetPage) setActiveTranslation(null);
        }, 500);
      }
    } catch (error: any) {
      console.error(`Translation error for page ${targetPage}:`, error);
      // v10.3: lỗi của tài liệu cũ (đã đổi tài liệu) → không ghi vào tài liệu mới
      if (fileIdRef.current === currentFileId) {
        // v10.3: đánh dấu để chế độ tự dịch không thử lại vô hạn (bấm Dịch để thử lại)
        autoFailedPagesRef.current.add(targetPage);
        setTranslations(prev => ({ ...prev, [targetPage]: { content: formatErrorMessage(error), status: 'error' } }));
        setActiveTranslation(null);
      }
    } finally {
      // v10.3: chỉ gỡ cờ "đang dịch" nếu vẫn cùng tài liệu (đổi tài liệu đã xoá toàn bộ tập này)
      if (fileIdRef.current === currentFileId) translatingPagesRef.current.delete(targetPage);
      if (abortControllerRef.current === controller) {
        setIsTranslating(false);
      }
    }
  }, [currentPage, user, fileId, fileOwnerId, pdfDoc, performTranslation, activeKeyFolder, hasValidKeysForFolder, effectiveUserLevel, selectedEngine]); // v10.3: thêm fileOwnerId (tránh ghi vào chủ cũ)

  const preTranslatePage = useCallback(async (pageNum: number, signal: AbortSignal, engine?: TranslationEngine) => {
    if (!pdfDoc || pageNum > numPages || translatingPagesRef.current.has(pageNum)) return;
    if (!hasValidKeysForFolder(activeKeyFolder)) return;
    const activeEngine = engine || selectedEngine;
    const usageType: TranslationUsageType = activeEngine === 'gemini-3.6-flash' ? 'advanced' : 'normal';
    if (effectiveUserLevel < 2) {
      const quotaCheck = canTranslatePages(usageType, 1, user?.uid, effectiveUserLevel);
      if (!quotaCheck.allowed) return;
    }
    // v10.3: ghi nhớ tài liệu lúc bắt đầu — kết quả về muộn sau khi đổi tài liệu bị bỏ
    const startFileGen = fileIdRef.current;
    
    try {
      translatingPagesRef.current.add(pageNum);
      
      const content = await performTranslation(
        pageNum, 
        signal, 
        engine,
        (text) => {
          // Only show progress if user moves to this page while it is being pre-translated
          if (pageNum === currentPageRef.current) {
            setActiveTranslation({ page: pageNum, content: text, status: 'loading' });
            setIsTranslating(true);
          }
        }
      );

      if (content !== null && fileIdRef.current === startFileGen) {
        if (effectiveUserLevel < 2) {
          recordDailyUsage(usageType, 1, user?.uid);
        }
        const finalResult = { content, status: 'success' as const };
        autoFailedPagesRef.current.delete(pageNum);
        setTranslations(prev => ({ ...prev, [pageNum]: finalResult }));

        if (pageNum === currentPageRef.current) {
          setActiveTranslation({ page: pageNum, content, status: 'success' });
          setTimeout(() => {
            if (currentPageRef.current === pageNum) setActiveTranslation(null);
          }, 500);
        }
        
        if (user && fileId && fileOwnerId) {
          savePageToCloud(fileOwnerId, fileId, pageNum, content);
        }
      }
    } catch (error: any) {
      // Quiet fail for pre-translation
      // v10.3: ghi nhớ trang lỗi để vòng dịch trước không gửi lại liên tục
      if (!signal.aborted && fileIdRef.current === startFileGen) autoFailedPagesRef.current.add(pageNum);
    } finally {
      if (fileIdRef.current === startFileGen) translatingPagesRef.current.delete(pageNum);
    }
  }, [pdfDoc, numPages, user, fileId, fileOwnerId, performTranslation, effectiveUserLevel, selectedEngine]);

  useEffect(() => {
    if (pdfDoc && autoTranslate) {
      if (!hasValidKeysForFolder(activeKeyFolder)) return;

      // Find all pages in the look-ahead window that need translation
      // We only look at a strict window of 'autoTranslateLookAhead' pages from the current page.
      const pagesToBuffer: number[] = [];
      
      // Strict window: Current page + autoTranslateLookAhead
      for (let i = 1; i <= Math.min(numPages - currentPage, autoTranslateLookAhead); i++) {
        const pageNum = currentPage + i;
        const state = translationsRef.current[pageNum];
        const isDone = state?.status === 'success';
        const isTranslating = translatingPagesRef.current.has(pageNum);
        // v10.3: bỏ qua trang lỗi (thử lại bằng nút Dịch) — tránh vòng lặp gửi lại vô hạn
        const isFailed = state?.status === 'error' || autoFailedPagesRef.current.has(pageNum);

        if (!isDone && !isTranslating && !isFailed) {
          pagesToBuffer.push(pageNum);
        }
      }

      if (pagesToBuffer.length === 0) return;

      // Limit concurrent translations to avoid browser/network congestion.
      // We allow space for the current page + the lookahead pool.
      // Proxy Engine / key hệ thống: điều tiết qua ProxyGate
      const svcKeys: number = ((translationService.current as any)?.apiKeys || []).length || 1;
      const MAX_CONCURRENT_PRE_TRANSLATION = effectiveUserLevel < 2
        ? pickThreads(levelCaps.maxThreads)
        : (effectiveUserLevel >= 4 && (translationService.current as any)?.usesProxy?.())
        ? Math.min(8, Math.max(2, getProxyMaxConcurrent()))
        : pickThreads(Math.min(levelCaps.maxThreads, Math.max(2, svcKeys)));
      const currentConcurrency = translatingPagesRef.current.size;
      const spaceLeft = MAX_CONCURRENT_PRE_TRANSLATION - currentConcurrency;

      if (spaceLeft <= 0) return;

      const pagesToStart = pagesToBuffer.slice(0, spaceLeft);

      pagesToStart.forEach((pageNum, index) => {
        const controller = new AbortController();
        preTranslateControllersRef.current.set(pageNum, controller);
        
        // Stagger starts slightly (200ms) to avoid simultaneous browser capture CPU peaks
        setTimeout(() => {
          preTranslatePage(pageNum, controller.signal).finally(() => {
            preTranslateControllersRef.current.delete(pageNum);
          });
        }, index * 200);
      });
    }
  }, [currentPage, pdfDoc, autoTranslate, numPages, preTranslatePage, autoTranslateLookAhead, activeKeyFolder, hasValidKeysForFolder]);

  const startBulkTranslation = async (engine?: TranslationEngine) => {
    if (!pdfDoc || numPages <= 0) return;

    if (!hasValidKeysForFolder(activeKeyFolder)) {
      showToast(
        effectiveUserLevel < 4
          ? 'Chưa có Key Google Gemini miễn phí khả dụng. Vui lòng thêm key trước khi dịch toàn bộ.'
          : 'Chưa có API Key khả dụng. Vui lòng thêm Key trước khi dịch toàn bộ.',
        'error'
      );
      setShowApiSettings(true);
      return;
    }
    
    // If already translating, clicking toggles cancellation
    if (isBulkTranslating) {
      if (bulkAbortControllerRef.current) bulkAbortControllerRef.current.abort();
      setIsBulkTranslating(false);
      setBulkTranslateStatus('idle');
      return;
    }

    const controller = new AbortController();
    bulkAbortControllerRef.current = controller;
    const { signal } = controller;

    setIsBulkTranslating(true);
    setBulkTranslateStatus('translating');
    setBulkTranslateProgress(0);

    const pagesToTranslate: number[] = [];
    for (let i = 1; i <= numPages; i++) {
      if (translationsRef.current[i]?.status !== 'success') {
        pagesToTranslate.push(i);
      }
    }

    if (pagesToTranslate.length === 0) {
      setIsBulkTranslating(false);
      setBulkTranslateStatus('completed');
      setBulkTranslateProgress(100);
      showToast("Tất cả các trang đã được dịch thành công.", 'success');
      return;
    }

    const activeBulkEngine = engine || selectedEngine;
    const bulkUsageType: TranslationUsageType = activeBulkEngine === 'gemini-3.6-flash' ? 'advanced' : 'normal';
    if (effectiveUserLevel < 2) {
      const quotaCheck = canTranslatePages(bulkUsageType, pagesToTranslate.length, user?.uid, effectiveUserLevel);
      if (!quotaCheck.allowed) {
        if (bulkAbortControllerRef.current === controller) {
          bulkAbortControllerRef.current = null;
        }
        setIsBulkTranslating(false);
        setBulkTranslateStatus('idle');
        showToast(quotaCheck.message || 'Tài khoản Level 1 đã đạt giới hạn dịch trong ngày. Hạn mức sẽ được làm mới vào 0h ngày mai.', 'error');
        setShowUpgradeModal(true); // v13
        return;
      }
      if (quotaCheck.maxAllowed < pagesToTranslate.length) {
        if (quotaCheck.message) showToast(quotaCheck.message, 'info');
        pagesToTranslate.splice(quotaCheck.maxAllowed);
      }
    }

    const totalToTranslate = pagesToTranslate.length;
    let newlyCompletedCount = 0;
    
    const usesProxyService = effectiveUserLevel >= 4 && Boolean((translationService.current as any)?.usesProxy?.());
    let concurrentLimit = 4;
    if (effectiveUserLevel < 2) {
      concurrentLimit = pickThreads(levelCaps.maxThreads);
    } else if (usesProxyService) {
      // Proxy Engine / Key hệ thống: đi qua ProxyGate; bám đúng số yêu cầu đồng thời tối đa người dùng đã cấu hình.
      concurrentLimit = Math.max(1, getProxyMaxConcurrent());
    } else {
      // Google Gemini Free: tối đa theo trần cấp (Level 2: 3, Level 3: 6) và không quá 2 trang/key để tránh 429
      const googleKeys = userKeys.filter(k => !isKeyShopAIKey(k) && k.status !== 'error' && k.value?.trim()).length || 1;
      concurrentLimit = pickThreads(Math.max(1, Math.min(levelCaps.maxThreads, Math.max(2, googleKeys * 2))));
    }
    dlog(`[MedTran] Starting Bulk Translation for ${totalToTranslate} pages with concurrency ${concurrentLimit} (Level: ${effectiveUserLevel}, Folder: ${activeKeyFolder})...`);

    // Hàng đợi liên tục (trang nào xong thì lấy trang tiếp) thay vì chạy theo mẻ phải chờ trang chậm nhất
    const bulkQueue = [...pagesToTranslate];
    let launchIdx = 0;
    // v10.3: ghi nhớ tài liệu lúc bắt đầu dịch toàn bộ — đổi tài liệu thì kết quả muộn không được ghi vào tài liệu mới
    const bulkFileGen = fileIdRef.current;
    const bulkFileId = fileId;
    const bulkOwnerId = fileOwnerId;
    // v12.20.1: key hết hạn mức (429) → trả trang về hàng đợi, chờ rồi dịch tiếp; hết hạn mức ngày / 5 lượt liền → dừng hẳn
    let quotaStreak = 0;
    let pauseUntil = 0;
    let quotaStop: '' | 'daily' | 'streak' = '';
    const QUOTA_WAITS = [15, 30, 60, 60, 60];
    const isQuotaErr = (e: any) => /429|quota|resource_exhausted|hết hạn mức|rate.?limit|too many requests/i.test(String(e?.message || e || ''));
    const waitMs = (ms: number) => new Promise<void>(res => { const t = setTimeout(res, ms); signal.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });
    const processPage = async (pageNum: number, batchIdx: number): Promise<'quota' | void> => {
        if (signal.aborted) return;
        
        // Giãn nhẹ khi khởi chạy đồng loạt; ProxyGate đảm nhiệm phân nhịp gửi yêu cầu thực tế
        if (batchIdx > 0) {
          await new Promise(r => setTimeout(r, Math.min(batchIdx * 20, 400)));
        }
        if (signal.aborted) return;

        try {
          translatingPagesRef.current.add(pageNum);
          let content = await performTranslation(
            pageNum, 
            signal, 
            activeBulkEngine,
            (text) => {
              if (currentPageRef.current === pageNum) {
                setActiveTranslation({ page: pageNum, content: text, status: 'loading' });
                setIsTranslating(true);
              }
            }
          );

          // Auto-retry once with backoff if a page failed during bulk run
          if (content === null && !signal.aborted) {
            await new Promise(r => setTimeout(r, 1500));
            if (!signal.aborted) {
              dlog(`[MedTran] Auto-retrying page ${pageNum} in bulk mode...`);
              content = await performTranslation(pageNum, signal, activeBulkEngine);
            }
          }

          if (content !== null && !signal.aborted && fileIdRef.current === bulkFileGen) {
            if (effectiveUserLevel < 2) {
              recordDailyUsage(bulkUsageType, 1, user?.uid);
            }
            const finalResult = { content, status: 'success' as const };
            setTranslations(prev => ({ ...prev, [pageNum]: finalResult }));
            newlyCompletedCount++;
            setBulkTranslateProgress(Math.floor((newlyCompletedCount / totalToTranslate) * 100));

            // Sync with current page UI
            if (pageNum === currentPageRef.current) {
              setActiveTranslation({ page: pageNum, content, status: 'success' });
              setTimeout(() => {
                if (currentPageRef.current === pageNum) setActiveTranslation(null);
              }, 500);
            }

            // Save to Firestore
            if (user && bulkFileId && bulkOwnerId) {
              savePageToCloud(bulkOwnerId, bulkFileId, pageNum, content);
            }
          }
          if (content !== null) quotaStreak = 0;
        } catch (e) {
          if (!signal.aborted && isQuotaErr(e)) {
            if (/per.?day|perday|daily|limit: ?0\b/i.test(String((e as any)?.message || e))) quotaStop = 'daily';
            return 'quota';
          }
          console.error(`Bulk translation failed for page ${pageNum}:`, e);
          // v10.3: chỉ ghi lỗi vào đúng tài liệu đang dịch
          if (fileIdRef.current === bulkFileGen && !signal.aborted) {
            setTranslations(prev => ({ ...prev, [pageNum]: { content: 'Lỗi dịch thuật.', status: 'error' } }));
          }
        } finally {
          if (fileIdRef.current === bulkFileGen) translatingPagesRef.current.delete(pageNum);
        }
    };
    let bulkReserved = 0; // v11.20: số trang Level 1 đã nhận nhưng chưa ghi vào hạn mức ngày
    await Promise.all(Array.from({ length: Math.min(concurrentLimit, bulkQueue.length) }, async () => {
      while (bulkQueue.length && !signal.aborted && !quotaStop) {
        if (Date.now() < pauseUntil) { await waitMs(pauseUntil - Date.now()); continue; }
        if (effectiveUserLevel < 2) {
          // v11.20: tính cả các trang đang dịch dở ở luồng khác (chưa ghi vào hạn mức) — tránh vượt hạn mức khi chạy song song
          const checkNext = canTranslatePages(bulkUsageType, bulkReserved + 1, user?.uid, effectiveUserLevel);
          if (!checkNext.allowed || checkNext.maxAllowed < bulkReserved + 1) {
            if (bulkReserved > 0) break; // luồng khác còn đang dịch: dừng luồng này, chờ kết quả
            bulkQueue.length = 0;
            showToast(checkNext.message || 'Tài khoản Level 1 đã đạt giới hạn dịch trong ngày.', 'error');
            break;
          }
          bulkReserved++;
        }
        const pageNum = bulkQueue.shift()!;
        try {
          const r = await processPage(pageNum, launchIdx < concurrentLimit ? launchIdx++ : 0);
          if (r === 'quota') {
            bulkQueue.unshift(pageNum); // chưa dịch được → dịch lại sau, không bỏ qua
            if (!quotaStop && Date.now() >= pauseUntil) {
              if (quotaStreak >= QUOTA_WAITS.length) quotaStop = 'streak';
              else {
                const w = QUOTA_WAITS[quotaStreak++];
                pauseUntil = Date.now() + w * 1000;
                showToast(`Key đang hết hạn mức (429). Tạm dừng ${w} giây rồi dịch tiếp từ trang ${pageNum}.`, 'info');
              }
            }
          }
        } finally {
          if (effectiveUserLevel < 2) bulkReserved--;
        }
      }
    }));

    if (bulkAbortControllerRef.current === controller) {
      bulkAbortControllerRef.current = null;
      setIsBulkTranslating(false);
      if (quotaStop) {
        setBulkTranslateStatus('idle');
        showToast(quotaStop === 'daily'
          ? `Đã dừng: key hết hạn mức trong ngày. Đã dịch ${newlyCompletedCount} trang, ${bulkQueue.length} trang còn lại. Thêm key khác hoặc chờ sang ngày rồi bấm "Dịch toàn bộ" để dịch tiếp.`
          : `Đã dừng: key vẫn hết hạn mức sau ${QUOTA_WAITS.length} lần chờ. Đã dịch ${newlyCompletedCount} trang, ${bulkQueue.length} trang còn lại. Bấm "Dịch toàn bộ" sau ít phút để dịch tiếp.`, 'error');
      } else if (!signal.aborted) {
        setBulkTranslateStatus('completed');
        showToast(`Đã hoàn thành dịch ${newlyCompletedCount} trang.`, 'success');
      }
    }
  };

  useEffect(() => {
    if (pdfDoc && shouldAutoBulkRef.current && numPages > 0) {
      shouldAutoBulkRef.current = false;
      startBulkTranslation();
    }
  }, [pdfDoc, numPages]);

  useEffect(() => {
    if (user && fileId && fileOwnerId && isMysqlStore()) {
      // v11.13: MySQL — tải một lần (1 truy vấn) thay cho lắng nghe từng trang trên Firestore
      let cancelled = false;
      loadDocTranslations(fileOwnerId, fileId, true).then(({ pages }) => {
        if (cancelled) return;
        setTranslations(prev => {
          const newState = { ...prev };
          for (const [k, v] of Object.entries(pages)) {
            const pageNum = Number(k);
            if (!newState[pageNum] || (newState[pageNum].status !== 'success' && !translatingPagesRef.current.has(pageNum))) {
              newState[pageNum] = { content: v.content, status: v.status as any };
            }
          }
          return newState;
        });
      }).catch(err => {
        console.warn('[MySQL] Không tải được bản dịch:', err);
        if (err?.status === 403) showToast('Bạn không có quyền xem bản dịch của tài liệu này.', 'error');
        else showToast('Chưa tải được bản dịch đã lưu (máy chủ lưu bản dịch không phản hồi). Bản dịch trên máy này vẫn dùng được.', 'info');
      });
      return () => { cancelled = true; };
    }
    if (user && fileId && fileOwnerId) {
      dlog(`[MedTran] Listening for translations for document: ${fileId} owned by: ${fileOwnerId}`);
      const q = query(collection(db, 'users', fileOwnerId, 'documents', fileId, 'pages'));
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const remoteTranslations: TranslationState = {};
        snapshot.docs.forEach(doc => {
          if (!/^\d+$/.test(doc.id)) return; // "layout-N" = bản dịch giữ định dạng, không phải bản dịch chữ
          const data = doc.data();
          remoteTranslations[parseInt(doc.id)] = {
            content: data.content,
            status: data.status as any
          };
        });
        
        setTranslations(prev => {
          const newState = { ...prev };
          Object.keys(remoteTranslations).forEach(page => {
            const pageNum = parseInt(page);
            // Only update if we don't have it locally or if it's currently loading/error
            // AND the page is not currently being translated locally
            if (!newState[pageNum] || (newState[pageNum].status !== 'success' && !translatingPagesRef.current.has(pageNum))) {
              newState[pageNum] = remoteTranslations[pageNum];
            }
          });
          return newState;
        });
      }, (error) => {
        const path = `users/${user.uid}/documents/${fileId}/pages`;
        handleFirestoreError(error, OperationType.GET, path);
      });
      return () => unsubscribe();
    }
  }, [user, fileId, fileOwnerId]); // v11.20: thêm fileOwnerId (đổi chủ tài liệu mà cùng mã → tải lại)

  const currentEngineRef = useRef<string | null>(null);
  const currentKeyRef = useRef<string | null>(null);
  const [rotatingKeyCount, setRotatingKeyCount] = useState(0);
  const [, setServiceVer] = useState(0);

  useEffect(() => {
    // Wait for keys to load if we have a user
    if (user && isKeysLoading) {
      dlog(`[MedTran] Postponing key sync - waiting for Vault keys to load...`);
      return;
    }

    const currentEngineType = selectedEngine.startsWith('gemini') ? 'gemini' : selectedEngine;
    
    // Enhanced logging for diagnostics
    dlog(`[MedTran] Syncing keys for engine: ${selectedEngine}. UserKeys count: ${userKeys.length}`);
    
    // Enhanced logging for chuyển đổi key
    if (userKeys.length > 0) {
      dlog(`[MedTran] Processing Vault Keys:`, userKeys.map(k => ({ id: k.id, name: k.name, engine: k.engine })));
    }
    
    // 1. Build list of keys from vault filtered by activeKeyFolder
    let allKeys: string[] = [];
    let selectedVaultKeyName = "";
    let primaryKey = "";

    const isGeminiEngine = (engine: string) => {
      const e = (engine || 'gemini').toLowerCase();
      return e === 'gemini' || e.includes('gemini') || e.includes('flash') || e.includes('pro') || e.includes('shopaikey') || e.includes('openai') || e.includes('sk');
    };

    // Filter userKeys by active folder & user level
    const folderKeys = userKeys.filter(k => matchesKeyFolder(k, activeKeyFolder, effectiveUserLevel));

    // Prioritize selected key from vault (if it belongs to active folder)
    if (selectedKeyId) {
      const vaultKey = folderKeys.find(k => k.id === selectedKeyId);
      if (vaultKey && vaultKey.value?.trim()) {
        primaryKey = vaultKey.value.trim();
        selectedVaultKeyName = vaultKey.name;
        allKeys.push(primaryKey);
        dlog(`[MedTran] Selected primary key from vault (${activeKeyFolder}): ${vaultKey.name}`);
      }
    }

    // If no primary key selected or selectedKeyId didn't match active folder, pick the first valid key in folder
    if (!primaryKey && folderKeys.length > 0) {
      const firstValid = folderKeys.find(k => k.status !== 'error' && k.value?.trim()) || folderKeys.find(k => k.value?.trim());
      if (firstValid && firstValid.value?.trim()) {
        primaryKey = firstValid.value.trim();
        selectedVaultKeyName = firstValid.name;
        allKeys.push(primaryKey);
      }
    }

    // Add other compatible keys from active folder in vault for rotation / multi-threading
    if (folderKeys.length > 0) {
      const otherActiveKeys = folderKeys
        .filter(k => k.status !== 'error' && k.value?.trim() && k.value.trim() !== primaryKey)
        .map(k => k.value.trim());
      
      const otherFallbackKeys = folderKeys
        .filter(k => k.status === 'error' && k.value?.trim() && k.value.trim() !== primaryKey)
        .map(k => k.value.trim());

      const otherVaultKeys = [...otherActiveKeys, ...otherFallbackKeys];
      if (otherVaultKeys.length > 0) {
        dlog(`[MedTran] Found ${otherVaultKeys.length} additional compatible keys in folder '${activeKeyFolder}'`);
      }
      allKeys = [...allKeys, ...otherVaultKeys];
    }

    // 2. Fallback to manual proxy key for Level 4+ (Gói Chuyên gia) if allKeys is still empty
    if (allKeys.length === 0) {
      if (effectiveUserLevel >= 4 && (activeKeyFolder === 'shopaikey' || activeKeyFolder === 'all')) {
        const proxyManual = engineKeys['shopaikey'] || (typeof window !== 'undefined' ? localStorage.getItem('mediTrans_shopAiKey') : '');
        if (proxyManual && proxyManual.trim()) {
          allKeys.push(proxyManual.trim());
          primaryKey = proxyManual.trim();
          selectedVaultKeyName = "Manual Proxy Key";
        }
      }
      
    }

    // Deduplicate and filter
    allKeys = Array.from(new Set(allKeys.filter(k => k && k.trim() !== "")));
    const keyString = allKeys.join(',');

    // Avoid unnecessary re-initialization
    if (currentEngineRef.current === selectedEngine && currentKeyRef.current === keyString) {
      return;
    }

    currentEngineRef.current = selectedEngine;
    currentKeyRef.current = keyString;
    setRotatingKeyCount(allKeys.length); // v11.20: số key luân phiên cho giao diện (không đọc ref khi render)
    setServiceVer(v => v + 1); // v14: luôn vẽ lại để khung dịch nhận bộ dịch mới (trước đây cùng số key thì giữ bộ cũ)

    // Use selected vault key as primary if available
    const serviceKey = primaryKey || (allKeys.length > 0 ? allKeys[0] : "");

    translationService.current = new GeminiService(allKeys, selectedEngine);

    // Enhanced logging for diagnostics
    const vaultKeyCount = allKeys.filter(k => userKeys.some(vk => vk.value === k)).length;
    if (allKeys.length > 0) {
      dlog(`[MedTran] Engine: ${selectedEngine} (Level: ${effectiveUserLevel}, Folder: ${activeKeyFolder}) | Keys: ${allKeys.length} (${vaultKeyCount} from Vault) | Active: ${selectedVaultKeyName || "Primary"}`);
    } else {
      console.warn(`[MedTran] Engine: ${selectedEngine} - NO API KEYS AVAILABLE FOR LEVEL ${effectiveUserLevel}`);
    }
  }, [selectedEngine, engineKeys, user, selectedKeyId, userKeys, isKeysLoading, activeKeyFolder, effectiveUserLevel]);

  // Handle Focus Mode (FullScreen) transitions
  useEffect(() => {
    if (file) {
      // Set auto-fit to true when toggling focus mode to ensure it fills the space
      setIsAutoFit(true);
      
      // Small delay to allow layout transitions to complete before measuring
      const timer = setTimeout(() => {
        fitToWidth();
      }, 350);
      return () => clearTimeout(timer);
    }
  }, [isFullScreen, file]);

  // Handle PDF document load
  useEffect(() => {
    if (pdfDoc) {
      fitToWidth();
    }
  }, [pdfDoc]);

  // v10.3: huỷ (destroy) PDF cũ sau khi state đã chuyển sang tài liệu khác — trước đây clearFile / mở từ Explorer /
  // mở từ Drive không bao giờ huỷ → rò worker + bộ nhớ. Chờ vài giây để bảng "Giữ định dạng" và lượt vẽ trang
  // đang chạy kịp nhận tín hiệu huỷ (đổi tài liệu) trước khi tài liệu bị đóng.
  const prevPdfDocRef = useRef<PDFDocumentProxy | null>(null);
  useEffect(() => {
    const prev = prevPdfDocRef.current;
    prevPdfDocRef.current = pdfDoc;
    if (prev && prev !== pdfDoc) {
      // Không huỷ hẹn giờ khi effect chạy lại: tài liệu cũ vẫn phải được đóng
      setTimeout(() => {
        try {
          prev.destroy().catch((e: any) => console.warn("Error destroying previous PDF:", e));
        } catch (e) {
          console.warn("Error destroying previous PDF:", e);
        }
      }, 5000);
    }
  }, [pdfDoc]);
  useEffect(() => () => {
    try { prevPdfDocRef.current?.destroy().catch(() => {}); } catch { /* */ }
  }, []);

  // Handle container resize to maintain fit-to-width if enabled
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !pdfDoc || !isAutoFit) return;

    const observer = new ResizeObserver(() => {
      fitToWidth();
    });
    
    observer.observe(container);
    return () => observer.disconnect();
  }, [pdfDoc, isAutoFit, currentPage]);

  useEffect(() => {
    if (!pdfDoc || !autoTranslate) return;

    if (!hasValidKeysForFolder(activeKeyFolder)) {
      setAutoTranslate(false);
      showToast(
        effectiveUserLevel < 2
          ? 'Tự động dịch đã tạm dừng: Chưa có Key Google Gemini miễn phí khả dụng.'
          : 'Tự động dịch đã tạm dừng: Chưa có API Key khả dụng.',
        'info'
      );
      setShowApiSettings(true);
      return;
    }

    // Debounce auto-translation slightly to prevent hammering the API when scrolling super fast
    const timer = setTimeout(() => {
      const translation = translationsRef.current[currentPage];
      const isDone = translation?.status === 'success';
      const isForegroundActive = isTranslatingRef.current && activeTranslation?.page === currentPage;
      // v10.3: trang vừa lỗi không tự dịch lại (trước đây effect chạy lại mỗi lần translations đổi → thử lại vô hạn)
      const isFailed = translation?.status === 'error' || autoFailedPagesRef.current.has(currentPage);
      
      if (!isDone && !isForegroundActive && !isFailed) {
        translateCurrentPage(currentPage);
      }
    }, 150); // Faster initiation (150ms)

    return () => clearTimeout(timer);
  }, [currentPage, pdfDoc, autoTranslate, isRendering, isTranslating, translateCurrentPage, activeTranslation?.page, translations, activeKeyFolder, hasValidKeysForFolder]);

  useEffect(() => {
    if (pdfDoc) {
      renderPage(currentPage);
      
      // Predictive Background Rendering - Render next page in advance
      const nextP = currentPage + 1;
      if (nextP <= numPages && !pageCacheRef.current.has(nextP)) {
        const timer = setTimeout(async () => {
          try {
            const page = await pdfDoc.getPage(nextP);
            const renderScale = zoom * 2;
            const viewport = page.getViewport({ scale: renderScale });
            
            const cacheCanvas = document.createElement('canvas');
            cacheCanvas.width = viewport.width;
            cacheCanvas.height = viewport.height;
            cacheCanvas.style.width = `${viewport.width / (renderScale / zoom)}px`;
            cacheCanvas.style.height = `${viewport.height / (renderScale / zoom)}px`;
            
            const ctx = cacheCanvas.getContext('2d', { alpha: false });
            if (ctx) {
              await page.render({ canvasContext: ctx, viewport }).promise;
              const textContent = await page.getTextContent();
              
              pageCacheRef.current.set(nextP, { 
                canvas: cacheCanvas, 
                zoom, 
                textContent 
              });
              
              dlog(`[MedTran] Prefetched page ${nextP}`);
              
              if (pageCacheRef.current.size > CACHE_SIZE_LIMIT) {
                const oldestKey = pageCacheRef.current.keys().next().value;
                if (oldestKey !== undefined) {
                  const old = pageCacheRef.current.get(oldestKey);
                  if (old?.canvas) {
                    old.canvas.width = 0;
                    old.canvas.height = 0;
                  }
                  pageCacheRef.current.delete(oldestKey);
                }
              }
            }
            page.cleanup();
          } catch (e) {
            console.warn("Predictive render failed:", e);
          }
        }, 3000); // Wait 3s after current page render to do background work
        return () => clearTimeout(timer);
      }
    }
  }, [pdfDoc, currentPage, renderPage, numPages, zoom]);

  const handleKeyDownRef = useRef<(e: KeyboardEvent) => void>(null);
  
  useEffect(() => {
    handleKeyDownRef.current = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullScreenRef.current) {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => setIsFullScreen(false));
        } else {
          setIsFullScreen(false);
        }
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          setIsAutoFit(false);
          setZoom(z => Math.min(3, Number((z + 0.1).toFixed(1))));
        } else if (e.key === '-') {
          e.preventDefault();
          setIsAutoFit(false);
          setZoom(z => Math.max(0.5, Number((z - 0.1).toFixed(1))));
        } else if (e.key === '0') {
          e.preventDefault();
          fitToWidthAction();
        }
      } else {
        // Arrow keys for navigation (only if not typing in an input)
        const activeElement = document.activeElement;
        const isTyping = activeElement?.tagName === 'INPUT' || activeElement?.tagName === 'TEXTAREA' || (activeElement as HTMLElement)?.isContentEditable;
        
        if (!isTyping) {
          if (e.key === 'ArrowLeft') {
            setCurrentPage(p => Math.max(1, p - 1));
          } else if (e.key === 'ArrowRight') {
            setCurrentPage(p => Math.min(numPages, p + 1));
          }
        }
      }
    };
  }, [numPages, fitToWidthAction]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (handleKeyDownRef.current) {
        handleKeyDownRef.current(e);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !pdfDoc) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setIsAutoFit(false);
        const delta = e.deltaY > 0 ? -0.1 : 0.1;
        setZoom(prev => {
          const next = Math.min(3, Math.max(0.5, prev + delta));
          return Number(next.toFixed(1));
        });
      }
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [pdfDoc]);

  useEffect(() => {
    const handleGlobalMouseMove = (e: MouseEvent) => {
      if (!isDragging || !containerRef.current) return;
      e.preventDefault();
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      containerRef.current.scrollLeft = dragStart.scrollLeft - dx;
      containerRef.current.scrollTop = dragStart.scrollTop - dy;
    };

    const handleGlobalTouchMove = (e: TouchEvent) => {
      if (!isDragging || !containerRef.current || e.touches.length !== 1) return;
      // Prevent default to stop browser scrolling when panning
      e.preventDefault();
      const touch = e.touches[0];
      const dx = touch.clientX - dragStart.x;
      const dy = touch.clientY - dragStart.y;
      containerRef.current.scrollLeft = dragStart.scrollLeft - dx;
      containerRef.current.scrollTop = dragStart.scrollTop - dy;
    };

    const handleGlobalMouseUp = () => {
      if (isDragging) {
        setIsDragging(false);
        document.body.style.cursor = 'auto';
        if (containerRef.current) {
          containerRef.current.style.cursor = isPanning ? 'grab' : 'auto';
        }
      }
    };

    if (isDragging) {
      document.body.style.cursor = 'grabbing';
      window.addEventListener('mousemove', handleGlobalMouseMove);
      window.addEventListener('mouseup', handleGlobalMouseUp);
      window.addEventListener('touchmove', handleGlobalTouchMove, { passive: false });
      window.addEventListener('touchend', handleGlobalMouseUp);
    }

    return () => {
      window.removeEventListener('mousemove', handleGlobalMouseMove);
      window.removeEventListener('mouseup', handleGlobalMouseUp);
      window.removeEventListener('touchmove', handleGlobalTouchMove);
      window.removeEventListener('touchend', handleGlobalMouseUp);
    };
  }, [isDragging, isPanning, dragStart]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!isPanning || !containerRef.current) return;
    
    // Only handle left click
    if (e.button !== 0) return;

    setIsDragging(true);
    setDragStart({
      x: e.clientX,
      y: e.clientY,
      scrollLeft: containerRef.current.scrollLeft,
      scrollTop: containerRef.current.scrollTop
    });
    containerRef.current.style.cursor = 'grabbing';
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (!isPanning || !containerRef.current || e.touches.length !== 1) return;

    const touch = e.touches[0];
    setIsDragging(true);
    setDragStart({
      x: touch.clientX,
      y: touch.clientY,
      scrollLeft: containerRef.current.scrollLeft,
      scrollTop: containerRef.current.scrollTop
    });
    containerRef.current.style.cursor = 'grabbing';
  };


  const saveSettings = () => {
    // Basic settings are now primarily driven by selectedKeyId which is state-synced
    setShowSettings(false);
    showToast("Đã lưu cấu hình", 'success');
  };

  const [copiedPage, setCopiedPage] = useState<number | null>(null);

  const handleCopyTranslation = (content: string, pageNum: number) => {
    navigator.clipboard.writeText(content);
    setCopiedPage(pageNum);
    setTimeout(() => setCopiedPage(null), 2000);
  };

  const clearAllTranslations = () => {
    setTranslations({});
    translationsRef.current = {};
    setActiveTranslation(null);
    setIsTranslating(false);
  };

  const [tempKeys, setTempKeys] = useState<Record<TranslationEngine, string>>(engineKeys);
  const [testStatus, setTestStatus] = useState<{ type: 'success' | 'error' | 'loading' | null, message: string }>({ type: null, message: '' });

  useEffect(() => {
    if (showSettings) {
      let currentKey = engineKeys[selectedEngine];
      if (user && selectedKeyId) {
        const vaultKey = userKeys.find(k => k.id === selectedKeyId);
        const currentEngineType = selectedEngine.startsWith('gemini') ? 'gemini' : selectedEngine;
        if (vaultKey && vaultKey.engine === currentEngineType) {
          currentKey = vaultKey.value;
        }
      }
      setTempKeys({ ...engineKeys, [selectedEngine]: currentKey });
    }
  }, [showSettings, engineKeys, user, selectedKeyId, userKeys, selectedEngine]);

  if (!isAuthReady) {
    return (
      <div className="h-dvh flex items-center justify-center bg-slate-50">
        <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <main className="h-dvh flex flex-col items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden p-10">
          <div className="flex flex-col items-center mb-10">
            <div className="w-20 h-20 bg-white border border-indigo-100 rounded-2xl flex items-center justify-center shadow-xl mb-6">
              <Logo size={56} />
            </div>
            <h1 className="text-3xl font-display font-semibold tracking-tight text-center"><span className="text-[#172033]">Med</span><span className="text-[#2642a8]">Tran</span></h1>
            <p className="text-slate-500 text-sm mt-2 text-center">Dịch tài liệu y khoa Anh – Việt, giữ nguyên bố cục trang</p>
            <div className="flex flex-wrap items-center justify-center gap-1.5 mt-5 text-[12px]">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium bg-fn-translate-soft text-fn-translate"><span className="w-1.5 h-1.5 rounded-full bg-fn-translate" />Dịch thường</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium bg-fn-layout-soft text-fn-layout"><span className="w-1.5 h-1.5 rounded-full bg-fn-layout" />Giữ định dạng</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium bg-fn-summary-soft text-fn-summary"><span className="w-1.5 h-1.5 rounded-full bg-fn-summary" />Tóm tắt</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium bg-fn-term-soft text-fn-term"><span className="w-1.5 h-1.5 rounded-full bg-fn-term" />Thuật ngữ</span>
            </div>
          </div>

          <div className="space-y-4">
            <button 
              onClick={handleGoogleAuth}
              disabled={isLoggingIn}
              className="w-full py-4 px-5 bg-indigo-600 text-white rounded-2xl font-semibold shadow-lg hover:bg-indigo-700 transition active:scale-[0.98] flex items-center justify-center gap-3 disabled:opacity-50"
            >
              {isLoggingIn ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <svg className="w-5 h-5" viewBox="0 0 24 24">
                  <path fill="#ffffff" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
                  <path fill="#ffffff" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#ffffff" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#ffffff" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                </svg>
              )}
              <span>Đăng nhập với Google (Gmail)</span>
            </button>
            {authError && (
              <div className="p-3 bg-rose-50 text-rose-600 rounded-xl text-xs font-semibold text-center">
                {authError}
              </div>
            )}
            {upgradeInit && (
              <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-900 text-xs leading-relaxed text-center" role="note">
                Đăng nhập bằng Google để tiếp tục <b>nâng cấp tài khoản</b>. Chưa có tài khoản thì lần đăng nhập đầu tiên sẽ tạo tài khoản Level 1 miễn phí.
              </div>
            )}
            {inAppBrowser && (
              <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs leading-relaxed text-left" role="note">
                <p className="font-semibold">Bạn đang mở MedTran trong trình duyệt của {inAppBrowser}</p>
                <p className="mt-1">Google không cho đăng nhập ở đây. Bấm nút <b>⋯</b> (góc trên bên phải) → <b>Mở bằng Safari</b> / <b>Mở trong trình duyệt</b>, hoặc chép link rồi dán vào Safari, Chrome.</p>
                <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(window.location.origin + '/app/'); setLinkCopied(true); setTimeout(() => setLinkCopied(false), 2000); } catch { /* */ } }}
                  className="mt-2 h-9 px-3 rounded-lg bg-white border border-amber-300 font-semibold text-amber-900">{linkCopied ? 'Đã chép link' : 'Chép link MedTran'}</button>
              </div>
            )}
          </div>

          <div className="mt-10 pt-8 border-t border-slate-50 text-center">
            <p className="text-[11px] text-slate-600 leading-snug mb-3">Bản dịch do AI tạo ra (Google Gemini hoặc hệ thống AI bạn cấu hình), chỉ để tham khảo và không thay thế tư vấn chuyên môn. Bạn tự chịu trách nhiệm về quyền đối với tài liệu mình tải lên. Bản dịch (kể cả bản giữ nguyên định dạng) chỉ dùng cho học tập, nghiên cứu cá nhân; nghiêm cấm kinh doanh, bán hoặc phát hành bản dịch khi chưa có bản quyền.</p>
            <p className="text-[11px] mb-3"><a href="/" className="text-indigo-700 hover:underline font-semibold">Trang chủ</a><span aria-hidden="true" className="text-slate-500 mx-1.5">·</span><a href="/terms.html" target="_blank" rel="noopener noreferrer" className="text-indigo-700 hover:underline font-semibold">Điều khoản sử dụng</a><span aria-hidden="true" className="text-slate-500 mx-1.5">·</span><a href="/privacy.html" target="_blank" rel="noopener noreferrer" className="text-indigo-700 hover:underline font-semibold">Chính sách riêng tư</a></p>
            <p className="text-[11px] text-slate-600 font-semibold">
              © {new Date().getFullYear()} MedTran
            </p>
          </div>
        </div>
      </main>
    );
  }

  // v19.3: /app/tong-quan → chỉ vẽ trang Tổng quan kinh doanh (không vẽ phần còn lại của ứng dụng)
  if (IS_OVERVIEW_ROUTE) {
    const canOverview = isStaff && staffCan('revenue') && staffCan('stats') && staffCan('users');
    return (
      <React.Suspense fallback={<div className="h-dvh flex items-center justify-center bg-[#0c1430]"><Loader2 className="w-8 h-8 text-white animate-spin" /></div>}>
        <BusinessOverview getIdToken={adminGetIdToken} allowed={canOverview} />
      </React.Suspense>
    );
  }

  return (
    <ErrorBoundary>
      <div className={cn(
        "h-dvh flex flex-col bg-slate-50 overflow-hidden", 
        (isFullScreen || (pdfDoc && isNarrow)) && "fixed inset-0 z-50"
      )}>
      <ConfirmHost />
      {/* v11.20: menu tài khoản cho điện thoại (khi đang mở PDF, thanh đầu trang bị ẩn) */}
      {showMobileAccount && user && (
        <div className="fixed inset-0 z-[200] bg-slate-900/40 flex items-end" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setShowMobileAccount(false); }}>
          <div role="dialog" aria-modal="true" aria-label="Tài khoản" className="w-full bg-white rounded-t-2xl p-4 pb-6 shadow-2xl max-h-[85dvh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-800 truncate">{user.displayName || 'Người dùng'}</p>
                <p className="text-xs text-slate-500 truncate">{user.email}</p>
                <p className="mt-1 text-xs text-indigo-700 font-medium">{`Level ${effectiveUserLevel} · ${levelName(effectiveUserLevel)}`}</p>
              </div>
              <button type="button" aria-label="Đóng" onClick={() => setShowMobileAccount(false)} className="p-2 -m-1 text-slate-400"><X className="w-4 h-4" /></button>
            </div>
            {effectiveUserLevel < 2 && (
              <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="rounded-xl bg-slate-50 p-2"><div className="text-slate-500">Dịch thường</div><div className="font-semibold text-slate-800 tabular-nums">{dailyQuota.normalRemaining}/{dailyQuota.normalLimit}</div></div>
                <div className="rounded-xl bg-slate-50 p-2"><div className="text-slate-500">Giữ định dạng</div><div className="font-semibold text-slate-800 tabular-nums">{dailyQuota.layoutRemaining}/{dailyQuota.layoutLimit}</div></div>
                <div className="rounded-xl bg-slate-50 p-2"><div className="text-slate-500">Tóm tắt</div><div className="font-semibold text-slate-800 tabular-nums">{dailyQuota.summaryRemaining}/{dailyQuota.summaryLimit}</div></div>
              </div>
            )}
            {/* v13: nút Nâng cấp ở đầu, menu chia nhóm Công cụ / Hỗ trợ / Quản trị, Đăng xuất tách cuối */}
            {effectiveUserLevel < 5 && (
              <button type="button" onClick={() => { setShowMobileAccount(false); setShowUpgradeModal(true); }}
                className="mt-3 w-full h-11 rounded-xl bg-indigo-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm">
                <Sparkles className="w-4 h-4" />Nâng cấp &amp; Lưu trữ
              </button>
            )}
            {(() => {
              const row = "min-h-[44px] w-full flex items-center gap-3 px-2 text-sm text-slate-700 rounded-lg active:bg-slate-50";
              const head = "px-2 pt-3 pb-1 text-[11px] font-medium text-slate-400";
              const go = (fn: () => void) => () => { setShowMobileAccount(false); fn(); };
              return (
                <div className="mt-1 flex flex-col">
                  <p className={head}>Công cụ</p>
                  <button type="button" onClick={go(() => setShowApiSettings(true))} className={row}><Key className="w-4 h-4 text-slate-400" />API Key</button>
                  {trialEligible && systemPool.trial && <button type="button" onClick={go(() => setShowTrialRequest(true))} className={row}><PlusCircle className="w-4 h-4 text-slate-400" />Xin thêm trang dịch thử{systemPool.trial.request?.status === 'pending' && <span className="ml-auto text-[11px] text-amber-700">chờ duyệt</span>}</button>}
                  <button type="button" onClick={go(() => setShowDrivePickerModal(true))} className={row}><HardDrive className="w-4 h-4 text-slate-400" />Google Drive</button>
                  <button type="button" onClick={go(() => setShowSettings(true))} className={row}><Settings className="w-4 h-4 text-slate-400" />Cài đặt</button>
                  <p className={head}>Hỗ trợ</p>
                  <button type="button" onClick={go(() => setShowAnnouncements(true))} className={row}><Bell className="w-4 h-4 text-slate-400" />Thông báo{bellCount > 0 && <span className="ml-auto min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white text-[11px] font-semibold leading-5 text-center">{bellCount}</span>}</button>
                  {assistantOn && <button type="button" onClick={go(() => (window as any).MedTranAssistant?.open())} className={row}><MessageCircleQuestion className="w-4 h-4 text-slate-400" />Hỏi MedTran</button>}
                  <a href="/huong-dan/" target="_blank" rel="noopener" onClick={() => setShowMobileAccount(false)} className={row}><BookOpen className="w-4 h-4 text-slate-400" />Hướng dẫn sử dụng</a>
                  {feedbackOn && <button type="button" onClick={go(() => (window as any).MedTranAssistant?.openFeedback())} className={row}><MessageSquarePlus className="w-4 h-4 text-slate-400" />Góp ý</button>}
                  {isStaff && <>
                    <p className={head}>Quản trị</p>
                    <button type="button" onClick={go(() => { setShowAdminPanel(true); fetchAllUsers(); })} className={cn(row, "text-amber-700")}><ShieldCheck className="w-4 h-4" />Quản trị</button>
                  </>}
                  <button type="button" onClick={go(handleLogout)} className={cn(row, "mt-2 border-t border-slate-100 font-medium text-rose-600")}><LogOut className="w-4 h-4" />Đăng xuất</button>
                </div>
              );
            })()}
          </div>
        </div>
      )}
      {showAnnouncements && user && (
        <AnnouncementModal settings={appSettings} list={announcements.list} unreadKeys={unreadAnnouncementKeys} onClose={closeAnnouncements} personal={personalNotices.list} onUpgrade={() => { closeAnnouncements(); setShowUpgradeModal(true); }} />
      )}
      {/* Key Check Notification */}
      <AnimatePresence>
        {keyCheckResults && (
          <motion.div 
            initial={{ opacity: 0, y: -50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -50 }}
            className="fixed top-20 left-1/2 -translate-x-1/2 z-[1000] w-full max-w-md px-4"
          >
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-100 p-6 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="bg-indigo-100 p-2 rounded-xl">
                    <Key className="w-5 h-5 text-indigo-600" />
                  </div>
                  <div>
                    <h4 className="font-display font-semibold text-slate-800">Kiểm tra kết nối API</h4>
                    {keyCheckResults.totalActive !== undefined && (
                      <p className="text-[10px] font-semibold text-emerald-600">
                        Hoạt động: {keyCheckResults.totalActive}/{keyCheckResults.totalChecked}
                      </p>
                    )}
                  </div>
                </div>
                <button aria-label="Đóng" onClick={() => setKeyCheckResults(null)} className="p-1 hover:bg-slate-50 rounded-full">
                  <ChevronLeft className="w-5 h-5 text-slate-400 rotate-180" />
                </button>
              </div>

              <div className="space-y-3">
                {(keyCheckResults.manualKey || keyCheckResults.isVaultKey) ? (
                  <div className="flex items-center justify-between p-3 bg-slate-50 rounded-2xl border border-slate-100">
                    <div className="flex items-center gap-3">
                      <Key className={cn("w-4 h-4", (keyCheckResults.manualKey) ? "text-emerald-500" : "text-slate-300")} />
                      <span className="text-xs font-semibold text-slate-700">
                        {keyCheckResults.isVaultKey ? `Key từ Vault (${keyCheckResults.vaultKeyName})` : 'Key Thủ công (Manual)'}
                      </span>
                    </div>
                    {keyCheckResults.manualKey ? (
                      <span className="px-2 py-1 bg-emerald-100 text-emerald-600 text-[10px] font-semibold rounded-lg">Kết nối thành công</span>
                    ) : (
                      <span className="px-2 py-1 bg-rose-100 text-rose-600 text-[10px] font-semibold rounded-lg">Lỗi kết nối</span>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-center p-8 bg-slate-50 rounded-2xl border border-slate-100 border-dashed">
                    <p className="text-xs text-slate-400 italic">Không tìm thấy Key nào đang được kích hoạt</p>
                  </div>
                )}
              </div>

              {!keyCheckResults.envKey && !keyCheckResults.manualKey && (
                <div className="p-3 bg-rose-50 border border-rose-100 rounded-2xl flex items-center gap-3 text-rose-600 text-[10px] font-semibold">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  Không có API Key nào hoạt động. Vui lòng cấu hình trong Cài đặt.
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Header */}
      {(!isFullScreen && !(pdfDoc && isNarrow)) && (
        <header className="h-14 border-b border-slate-200 bg-white flex items-center justify-between gap-2 px-2 sm:px-4 shrink-0 shadow-sm z-30">
          {file || pdfDoc ? (
            <button aria-label="Quay lại quản lý file" 
              onClick={clearFile}
              className="p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-500 mr-0 sm:mr-2 shrink-0"
              title="Quay lại quản lý file"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          ) : null}
          <LogoWithText onClick={handleGoHome} />

        <div className="flex items-center gap-1 sm:gap-2 min-w-0 shrink-0">
          {pdfDoc && (
            <div className="hidden lg:flex items-center bg-slate-50 rounded-full px-3 py-1 gap-2 border border-slate-100 max-w-[220px] xl:max-w-[300px] min-w-0">
              <FileText className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-xs font-medium text-slate-600 truncate">{currentFileName}</span>
            </div>
          )}
          
          <div className="h-6 w-px bg-slate-200 mx-1 hidden lg:block" />
          
          {pdfDoc && (
            <button 
              onClick={clearFile}
              className="shrink-0 flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 hover:bg-slate-100 text-slate-500 hover:text-indigo-600 rounded-full transition text-[10px] font-semibold"
              title="Đóng tài liệu hiện tại"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden xl:inline whitespace-nowrap">Đóng file</span>
            </button>
          )}

          {isStaff && (
            <button 
              onClick={() => {
                setShowAdminPanel(true);
                fetchAllUsers();
              }}
              className="shrink-0 hidden sm:flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 bg-amber-500 text-white rounded-full transition text-[10px] font-semibold shadow-sm hover:bg-amber-600"
              title="Quản trị hệ thống"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span className="hidden xl:inline whitespace-nowrap">Quản trị</span>
            </button>
          )}

          <button 
            onClick={() => setShowDrivePickerModal(true)}
            className="shrink-0 hidden sm:flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 bg-indigo-50 border border-indigo-100 text-indigo-600 hover:bg-indigo-100 rounded-full transition text-[10px] font-semibold shadow-sm"
            title="Mở hoặc chọn tài liệu từ Google Drive"
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span className="hidden xl:inline whitespace-nowrap">Google Drive</span>
          </button>

          <button aria-label="Cài đặt hệ thống" 
            onClick={() => setShowSettings(true)}
            className="hidden sm:inline-flex p-2 shrink-0 hover:bg-slate-100 rounded-full transition-colors text-slate-500"
            title="Cài đặt hệ thống"
          >
            <Settings className="w-4 h-4" />
          </button>

          <button aria-label="Quản lý API Keys" 
            onClick={() => setShowApiSettings(true)}
            className="hidden sm:inline-flex p-2 shrink-0 hover:bg-slate-100 rounded-full transition-colors text-slate-500"
            title="Quản lý API Keys"
          >
            <Key className="w-4 h-4" />
          </button>

          <button aria-label={showTranslationPanel ? "Đóng Tra cứu & Dịch thuật" : "Mở Tra cứu & Dịch thuật"} 
            onClick={() => {
              const nextState = !showTranslationPanel;
              setShowTranslationPanel(nextState);
              if (!nextState) {}
              
              // On mobile, also update mobileViewMode for better sync
              if (window.innerWidth < 768) {
                setMobileViewMode(nextState ? 'split' : 'pdf');
              }
            }}
            className={cn(
              "p-2 rounded-full transition shrink-0",
              showTranslationPanel ? "bg-indigo-50 text-indigo-600" : "hover:bg-slate-100 text-slate-500"
            )}
            title={showTranslationPanel ? "Đóng Tra cứu & Dịch thuật" : "Mở Tra cứu & Dịch thuật"}
          >
            <Languages className="w-4 h-4" />
          </button>
          
          <button aria-label={isFullScreen ? "Thoát toàn màn hình" : "Toàn màn hình (F11)"} 
            onClick={toggleFullScreen}
            className={cn(
              "hidden sm:inline-flex p-2 rounded-full transition shrink-0",
              isFullScreen ? "bg-indigo-600 text-white" : "hover:bg-slate-100 text-slate-500"
            )}
            title={isFullScreen ? "Thoát toàn màn hình" : "Toàn màn hình (F11)"}
          >
            {isFullScreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <div className="h-6 w-px bg-slate-200 mx-1 hidden sm:block" />

          {isAuthReady && (
            user ? (
              <div className="flex items-center gap-2 pl-1 shrink-0 relative">
                {/* v12.5.5: trợ lý mở từ thanh trên cùng (không còn nút nổi che nội dung); điện thoại khi đang đọc: trong bảng Tài khoản */}
                {assistantOn && (
                  <button type="button" aria-label="Hỏi MedTran: trợ lý hướng dẫn sử dụng" title="Hỏi MedTran (trợ lý hướng dẫn sử dụng)"
                    onClick={() => (window as any).MedTranAssistant?.open()}
                    className={`${file ? 'hidden sm:inline-flex' : 'inline-flex'} p-2 rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors shrink-0`}>
                    <MessageCircleQuestion className="w-[18px] h-[18px]" />
                  </button>
                )}
                <AnnouncementBell count={bellCount} onClick={() => setShowAnnouncements(true)} />
                <div className="hidden xl:flex flex-col items-end mr-1 max-w-[160px] min-w-0">
                  <span className="text-[10px] font-semibold text-slate-700 leading-none truncate max-w-full">{user.displayName || 'Người dùng'}</span>
                  <span className="text-[10px] text-slate-400 font-medium truncate max-w-full">{user.email}</span>
                </div>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowUserDropdown(prev => !prev)}
                    className="flex items-center rounded-full focus:outline-none ring-2 ring-transparent active:ring-indigo-400 hover:ring-indigo-200 transition cursor-pointer p-0.5"
                    aria-label="Tài khoản và đăng xuất"
                    title={user.displayName || user.email || 'Tài khoản'}
                  >
                    {user.photoURL ? (
                      <img 
                        src={user.photoURL} 
                        alt={user.displayName || "Ảnh đại diện"} 
                        className="w-8 h-8 rounded-full border-2 border-white shadow-sm object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 text-[13px] font-medium flex items-center justify-center">{(user.displayName || user.email || 'M').trim().charAt(0).toUpperCase()}</span>
                    )}
                  </button>

                  {/* Backdrop để đóng menu khi chạm ngoài màn hình trên điện thoại */}
                  {showUserDropdown && (
                    <div 
                      className="fixed inset-0 z-40 bg-transparent" 
                      onClick={() => setShowUserDropdown(false)} 
                    />
                  )}

                  <div className={cn(
                    "absolute right-0 top-full mt-2 w-56 bg-white rounded-2xl shadow-2xl border border-slate-100 z-50 p-2.5 transition duration-150 origin-top-right",
                    showUserDropdown 
                      ? "opacity-100 visible scale-100" 
                      : "opacity-0 invisible scale-95 pointer-events-none"
                  )}>
                    <div className="px-3 py-2 border-b border-slate-100 mb-1.5">
                      <p className="text-xs font-semibold text-slate-800 truncate">{user.displayName || 'Người dùng'}</p>
                      <p className="text-[10px] text-slate-400 truncate">{user.email}</p>
                      <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                        <span className={cn(
                          "px-2 py-0.5 rounded-full text-[10px] font-semibold",
                          isStaff 
                            ? "bg-amber-100 text-amber-700" 
                            : (effectiveUserLevel >= 4
                                ? "bg-sky-100 text-sky-700"
                                : effectiveUserLevel >= 2
                                  ? "bg-purple-100 text-purple-700"
                                  : "bg-emerald-100 text-emerald-700")
                        )}>
                          {`Level ${effectiveUserLevel} · ${levelName(effectiveUserLevel)}`}
                        </span>
                        {effectiveUserLevel < 5 && (
                          <span className={cn(
                            "px-2 py-0.5 rounded-full text-[10px] font-semibold",
                            hasCloudStorage ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-slate-100 text-slate-600"
                          )}>
                            {hasCloudStorage ? 'Lưu trữ: Đang bật' : `Lưu thử ${cloudKeys?.length ?? 0}/${capsFor(1).cloudSavePages} tr`}
                          </span>
                        )}
                      </div>
                      {effectiveUserLevel < 2 && (
                        <div className="mt-2 bg-slate-50 border border-slate-100 rounded-xl p-2 space-y-1 text-[10px]">
                          <div className="flex items-center justify-between text-slate-600">
                            <span>Dịch thường:</span>
                            <span className="font-medium text-indigo-700 tabular-nums">{dailyQuota.normalRemaining}/{dailyQuota.normalLimit} tr</span>
                          </div>
                          <div className="flex items-center justify-between text-slate-600">
                            <span>Giữ định dạng:</span>
                            <span className="font-medium text-teal-700 tabular-nums">{dailyQuota.layoutRemaining}/{dailyQuota.layoutLimit} tr</span>
                          </div>
                          <div className="flex items-center justify-between text-slate-600">
                            <span>Tóm tắt:</span>
                            <span className="font-medium text-amber-700 tabular-nums">{dailyQuota.summaryRemaining}/{dailyQuota.summaryLimit} tr</span>
                          </div>
                          <div className="text-[10px] text-slate-400 text-right">Đặt lại lúc 0:00</div>
                        </div>
                      )}
                      {effectiveUserLevel < 5 && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowUserDropdown(false);
                            setShowUpgradeModal(true);
                          }}
                          className="mt-2 w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[10.5px] font-semibold transition cursor-pointer shadow-sm"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Nâng cấp &amp; Lưu trữ</span>
                        </button>
                      )}
                    </div>

                    <a
                      href="/huong-dan/"
                      target="_blank"
                      rel="noopener"
                      onClick={() => setShowUserDropdown(false)}
                      className="w-full flex items-center gap-2 px-3 py-2 text-slate-600 hover:bg-slate-50 hover:text-indigo-600 rounded-xl transition-colors text-xs font-semibold"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-slate-400" />
                      Hướng dẫn sử dụng
                    </a>
                    {feedbackOn && (
                      <button
                        type="button"
                        onClick={() => { setShowUserDropdown(false); (window as any).MedTranAssistant?.openFeedback(); }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-slate-600 hover:bg-slate-50 hover:text-indigo-600 rounded-xl transition-colors text-xs font-semibold"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5 text-slate-400" />
                        Góp ý cho MedTran
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setShowUserDropdown(false);
                        setShowSettings(true);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-slate-600 hover:bg-slate-50 hover:text-indigo-600 rounded-xl transition-colors text-xs font-semibold cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5 text-slate-400" />
                      Cài đặt hệ thống
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowUserDropdown(false);
                        setShowApiSettings(true);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-slate-600 hover:bg-slate-50 hover:text-sky-700 rounded-xl transition-colors text-xs font-semibold cursor-pointer"
                    >
                      <Key className="w-3.5 h-3.5 text-sky-500" />
                      Quản lý API Key
                    </button>

                    {trialEligible && systemPool.trial && (
                      // v13: xin thêm trang dịch thử (tài khoản chưa có key riêng)
                      <button
                        type="button"
                        onClick={() => { setShowUserDropdown(false); setShowTrialRequest(true); }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-slate-600 hover:bg-slate-50 hover:text-indigo-600 rounded-xl transition-colors text-xs font-semibold cursor-pointer"
                      >
                        <PlusCircle className="w-3.5 h-3.5 text-indigo-500" />
                        <span className="flex-1 text-left">Xin thêm trang dịch thử</span>
                        {systemPool.trial.request?.status === 'pending' && <span className="text-[10px] font-medium text-amber-700">chờ duyệt</span>}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setShowUserDropdown(false);
                        setShowDrivePickerModal(true);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-slate-600 hover:bg-slate-50 hover:text-indigo-600 rounded-xl transition-colors text-xs font-semibold cursor-pointer"
                    >
                      <HardDrive className="w-3.5 h-3.5 text-indigo-500" />
                      Google Drive
                    </button>

                    {isStaff && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowUserDropdown(false);
                          setShowAdminPanel(true);
                          fetchAllUsers();
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-amber-700 hover:bg-amber-50 rounded-xl transition-colors text-xs font-semibold cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-amber-500" />
                        Quản trị
                      </button>
                    )}

                    <div className="h-px bg-slate-100 my-1" />

                    <button 
                      type="button"
                      onClick={() => {
                        setShowUserDropdown(false);
                        handleLogout();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-rose-600 hover:bg-rose-50 rounded-xl transition-colors text-xs font-semibold cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Đăng xuất
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <button 
                onClick={() => setShowAuthModal(true)}
                className="flex items-center gap-2 bg-indigo-600 text-white px-4 py-1.5 rounded-full text-xs font-semibold hover:bg-indigo-700 transition shadow-lg active:scale-[0.98]"
              >
                <LogIn className="w-3.5 h-3.5" />
                Đăng nhập
              </button>
            )
          )}
        </div>
      </header>
      )}

      {/* Main Content */}
      <main className="flex-1 flex overflow-hidden relative bg-slate-50">
        <UploadStatus tasks={uploadTasks} onDismiss={dismissUploadTask} />
        {showExplorer ? (
          <div className="flex-1 p-2 sm:p-8 overflow-hidden">
            <FileExplorer 
              onFileSelect={handleFileSelectFromExplorer} 
              onUploadStart={startUpload} 
              onLocalFileOpen={handleLocalFileOpen}
              onBulkTranslate={handleBulkTranslateFromExplorer}
              onOpenGoogleDrive={() => setShowDrivePickerModal(true)}
              showToast={showToast}
              ensureDriveAccess={ensureDriveAccess}
            />
          </div>
        ) : (
          <div className="flex-1 flex flex-col md:flex-row divide-y md:divide-y-0 md:divide-x divide-slate-200 min-h-0 w-full overflow-hidden relative">
            {/* Left Side: Original PDF */}
            <div className={cn(
              "flex flex-col bg-slate-100 overflow-hidden border-r border-slate-200 transition duration-300 ease-in-out relative min-w-0",
              isFullScreen
                ? (fsViewMode === 'pdf' ? "flex w-full h-full" : fsViewMode === 'translation' ? "hidden" : "flex w-full h-[45%] shrink-0 md:w-1/2 md:h-full")
                : cn(showTranslationPanel || mobileViewMode !== 'pdf' ? "w-full md:w-1/2" : "w-full",
                  mobileViewMode === 'pdf' ? "flex h-full" : (mobileViewMode === 'split' ? "flex h-[45%] shrink-0 md:h-full" : "hidden md:flex"))
            )}>
              <div className={cn("tbar h-11 bg-white border-b border-slate-200 flex items-center justify-between px-3 shrink-0 z-20 shadow-sm overflow-x-auto no-scrollbar", isFullScreen && "max-md:hidden")}>
                <div className="flex items-center gap-3 min-w-max">
                  <div className="flex items-center gap-1.5">
                    {isLocalOnly && (
                      <button 
                        onClick={() => setShowFolderSelectModal(true)}
                        aria-label="Lưu lên Drive"
                        className="flex items-center gap-1.5 px-2 min-[440px]:max-md:pl-2 min-[440px]:max-md:pr-3 xl:pl-2 xl:pr-3 py-1 bg-white border border-slate-200 text-slate-700 text-[11px] font-medium rounded-full hover:border-indigo-300 hover:text-indigo-700 transition md:ml-2"
                        title="Tệp đang mở trên máy này, chưa lưu ở đâu. Bấm để lưu lên Google Drive và mở lại trên máy khác."
                      >
                        <span className="hidden xl:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10px]"><Laptop className="w-3 h-3" />Chưa lưu</span>
                        <CloudUpload className="w-3.5 h-3.5 text-indigo-600" />
                        <span className="hidden min-[440px]:max-md:inline xl:inline">Lưu lên Drive</span>
                      </button>
                    )}

                    {isFullScreen && (
                      <button 
                        onClick={toggleFullScreen}
                        aria-label="Thoát toàn màn hình" title="Thoát toàn màn hình"
                        className="flex items-center gap-1 px-2 py-0.5 border border-slate-200 bg-white text-slate-600 text-[10px] font-medium rounded-full hover:bg-slate-50 transition ml-2"
                      >
                        <Minimize2 className="w-3 h-3" />
                        <span>Thoát</span>
                      </button>
                    )}

                    {fileUrl && !isLocalOnly && (
                      <a 
                        href={fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 px-3 py-1 bg-emerald-500 text-white text-[10px] font-semibold rounded-full hover:bg-emerald-600 transition shadow-sm ml-2"
                        title="Tải tệp PDF gốc về máy"
                      >
                        <Download className="w-3 h-3" />
                        <span>TẢI PDF GỐC</span>
                      </a>
                    )}

                    {/* Mobile Actions - Settings & Close */}
                    <div className="flex md:hidden items-center gap-0 mr-1">
                      <button aria-label="Tài khoản" type="button"
                        onClick={() => setShowMobileAccount(true)}
                        className="p-2.5 text-slate-500 active:text-indigo-600 transition-colors"
                        title="Tài khoản, hạn mức, đăng xuất"
                      >
                        <UserIcon className="w-4 h-4" />
                      </button>
                      <button aria-label="Cài đặt hệ thống" 
                        onClick={() => setShowSettings(true)}
                        className="p-2.5 text-slate-500 active:text-indigo-600 transition-colors"
                        title="Cài đặt hệ thống"
                      >
                        <Settings className="w-4 h-4" />
                      </button>
                      <button aria-label="Quản lý API Keys" 
                        onClick={() => setShowApiSettings(true)}
                        className="p-2.5 text-slate-500 active:text-indigo-600 transition-colors"
                        title="Quản lý API Keys"
                      >
                        <Key className="w-4 h-4" />
                      </button>
                      <button aria-label="Đóng PDF" 
                        onClick={clearFile}
                        className="p-2.5 text-slate-500 active:text-indigo-600 transition-colors"
                        title="Đóng PDF"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                  </div>

                  <div className="h-4 w-px bg-slate-200 hidden xs:block" />

                  <div className="hidden md:flex items-center gap-0.5">
                    <button aria-label="Trang trước" 
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      disabled={currentPage === 1}
                      className="p-1 hover:bg-slate-100 rounded-md disabled:opacity-20 transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5 md:w-4 md:h-4 text-slate-600" />
                    </button>
                    <div className="flex items-center gap-1 px-1">
                      <input 
                        type="number" 
                        min={1} 
                        max={numPages}
                        value={currentPage}
                        onChange={(e) => {
                          const val = parseInt(e.target.value);
                          if (!isNaN(val) && val >= 1 && val <= numPages) {
                            setCurrentPage(val);
                          }
                        }}
                        className="w-8 md:w-9 h-5 md:h-6 text-center text-[10px] md:text-[11px] font-semibold border border-slate-200 rounded bg-slate-50 focus:bg-white focus:ring-1 focus:ring-indigo-500 transition px-0"
                      />
                      <span className="text-[10px] md:text-[10px] font-semibold text-slate-400">/ {numPages}</span>
                    </div>
                    <button aria-label="Trang sau" 
                      onClick={() => setCurrentPage(p => Math.min(numPages, p + 1))}
                      disabled={currentPage === numPages}
                      className="p-1 hover:bg-slate-100 rounded-md disabled:opacity-20 transition-colors"
                    >
                      <ChevronRight className="w-3.5 h-3.5 md:w-4 md:h-4 text-slate-600" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3 min-w-max ml-1 md:ml-4">
                  <div className="flex items-center gap-0.5 bg-slate-50 rounded-lg p-0.5 border border-slate-100">
                    <button aria-label={isPanning ? "Tắt Hand Tool" : "Bật Hand Tool (Di chuyển)"} 
                      onClick={() => setIsPanning(!isPanning)}
                      className={cn(
                        "p-1.5 rounded transition",
                        isPanning ? "bg-indigo-600 text-white shadow-md" : "hover:bg-white text-slate-500"
                      )}
                      title={isPanning ? "Tắt Hand Tool" : "Bật Hand Tool (Di chuyển)"}
                    >
                      <Hand className="w-3.5 h-3.5" />
                    </button>
                    <div className="w-px h-3 bg-slate-200 mx-0.5" />
                    {/* Nút tải PDF gốc đặt bên trái cạnh nút phóng to thu nhỏ xem PDF */}
                    <button 
                      onClick={handleDownloadOriginalPdf}
                      disabled={isDownloadingPdf}
                      className="p-1.5 hover:bg-emerald-50 text-emerald-600 hover:text-emerald-700 rounded transition flex items-center gap-1 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
                      title="Tải PDF gốc"
                    >
                      {isDownloadingPdf ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                      ) : (
                        <Download className="w-3.5 h-3.5 text-emerald-600" />
                      )}
                      <span className="text-[10px] font-semibold hidden xl:inline">Tải PDF</span>
                    </button>
                    <div className="w-px h-3 bg-slate-200 mx-0.5" />
                    {/* v19: Dấu trang PDF */}
                    <button
                      type="button"
                      onClick={() => setShowBookmarks(v => !v)}
                      aria-label="Dấu trang"
                      aria-pressed={showBookmarks}
                      className={cn(
                        "p-1.5 rounded transition flex items-center gap-1 cursor-pointer",
                        showBookmarks ? "bg-indigo-600 text-white shadow-md" : "hover:bg-white text-indigo-600"
                      )}
                      title={bookmarkPages.includes(currentPage) ? `Dấu trang (trang ${currentPage} đã được đánh dấu)` : "Dấu trang"}
                    >
                      {bookmarkPages.includes(currentPage) ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
                      <span className="text-[10px] font-semibold hidden xl:inline">Dấu trang</span>
                    </button>
                    <div className="w-px h-3 bg-slate-200 mx-0.5" />
                    <button aria-label="Thu nhỏ PDF" 
                      onClick={() => {
                        setIsAutoFit(false);
                        setZoom(z => Math.max(0.5, z - 0.1));
                      }} 
                      className="hidden sm:inline-flex p-1.5 hover:bg-white hover:shadow-sm rounded transition text-slate-500"
                      title="Thu nhỏ PDF"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="hidden sm:inline text-[10px] font-semibold font-mono text-slate-600 w-8 xl:w-9 text-center">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button aria-label="Phóng to" 
                      onClick={() => {
                        setIsAutoFit(false);
                        setZoom(z => Math.min(3, z + 0.1));
                      }} 
                      className="hidden sm:inline-flex p-1.5 hover:bg-white hover:shadow-sm rounded transition text-slate-500"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    {/* v12.16.3: điện thoại — nút Toàn màn hình thật (trước đây chỉ có "Vừa khít chiều rộng" trông giống nút toàn màn hình) */}
                    <button type="button" aria-label={isFullScreen ? "Thoát toàn màn hình" : "Toàn màn hình"} title={isFullScreen ? "Thoát toàn màn hình" : "Toàn màn hình"}
                      onClick={toggleFullScreen}
                      className="sm:hidden p-1.5 rounded transition text-slate-500 hover:bg-white">
                      {isFullScreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                    </button>
                    <button aria-label="Vừa khít chiều rộng" 
                      onClick={fitToWidthAction} 
                      className={cn(
                        "hidden sm:inline-flex p-1.5 rounded transition ml-0.5",
                        isAutoFit ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200" : "hover:bg-white text-slate-500"
                      )}
                      title="Vừa khít chiều rộng"
                    >
                      <MoveHorizontal className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
              <div 
                className={cn(
                  "flex-1 overflow-auto pdf-container relative bg-slate-100 pb-52 md:pb-8",
                  isFullScreen ? "p-0" : "p-4 md:p-8",
                  isPanning ? "cursor-grab select-none touch-none" : cn("cursor-auto", PINCH_TOUCH_CLASS)
                )} 
                ref={setPdfContainerEl}
                onMouseDown={handleMouseDown}
                onTouchStart={handleTouchStart}
              >
                <div className="inline-block min-w-full text-center align-top">
                  {!pdfDoc && isPdfLoading ? (
                    <div className="flex flex-col items-center justify-center py-20 gap-4">
                      <div className="relative">
                        <div className="w-16 h-16 border-4 border-indigo-100 border-t-indigo-600 rounded-full animate-spin" />
                        <FileText className="absolute inset-0 m-auto w-6 h-6 text-indigo-600" />
                      </div>
                      <div className="text-center">
                        <p className="text-sm font-semibold text-slate-700">Đang tải tài liệu...</p>
                        <p className="text-xs text-slate-400">Vui lòng đợi trong giây lát</p>
                      </div>
                    </div>
                  ) : (
                    <div className={cn(
                      "inline-block text-left relative shadow-2xl bg-white overflow-hidden shrink-0 transition duration-300",
                      isFullScreen ? "my-0 rounded-none border-none" : "my-8 rounded-lg border border-slate-200",
                      // v13: chưa có trang PDF mà có lỗi (từ chối / tắt cửa sổ quyền Drive) → khung đủ chỗ cho thông báo và nút
                      !pdfDoc && pdfError && "w-full max-w-md min-h-[24rem]"
                    )}>
                      {(isPdfLoading || isRendering) && (
                        <div className="absolute inset-0 flex items-center justify-center bg-slate-200/30 z-20">
                          <div className="flex flex-col items-center gap-2">
                            <Loader2 className="w-10 h-10 text-indigo-600 animate-spin" />
                          </div>
                        </div>
                      )}
                      {pdfError && (
                        <div className="absolute inset-0 flex items-center justify-center bg-white/95 z-30 p-4 text-center overflow-auto">
                          <div className="max-w-md bg-white p-6 rounded-2xl border border-rose-100 shadow-2xl flex flex-col items-center">
                            <AlertCircle className="w-12 h-12 text-rose-500 mb-3" />
                            <p className="text-sm font-semibold text-slate-800 mb-5 leading-relaxed">{pdfError}</p>
                            {driveReauth && (
                              <button
                                onClick={() => requestDriveAccess(driveReauth.retry, false)}
                                disabled={driveReauth.busy}
                                className="mb-3 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-semibold transition shadow-md active:scale-[0.98] flex items-center gap-2 cursor-pointer"
                              >
                                {driveReauth.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Cloud className="w-4 h-4" />}
                                <span>{driveReauth.busy ? 'Đang chờ cấp quyền…' : 'Cấp quyền Google Drive'}</span>
                              </button>
                            )}
                            <button 
                              onClick={() => { setDriveReauth(null); handleGoHome(); }}
                              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold transition shadow-md active:scale-[0.98] flex items-center gap-2 cursor-pointer"
                            >
                              <Home className="w-4 h-4" />
                              <span>Quay về trang chủ</span>
                            </button>
                          </div>
                        </div>
                      )}
                      <canvas 
                        ref={canvasRef} 
                        className={cn(
                          "transition-opacity duration-200 relative z-0 block", 
                          (isPdfLoading || isRendering) ? "opacity-50" : "opacity-100"
                        )} 
                      />
                      <div 
                        ref={textLayerRef}
                        className="absolute inset-0 textLayer pointer-events-auto z-10"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right Side: Translation */}
            <motion.div 
              initial={{ x: 300, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 300, opacity: 0 }}
              className={cn(
                // v10.6: luôn chia đôi trên màn hình rộng + min-w-0 — trước đây chế độ xem điện thoại ("translation"/"split")
                // còn lưu lại khi mở trên máy tính thì khung dịch không có bề rộng cố định, thanh công cụ (min-w-max) đẩy
                // khung bản gốc bên trái bị bóp gần hết ("tràn viền", tuỳ thiết bị)
                "flex flex-col bg-white overflow-hidden transition duration-300 min-w-0",
                isFullScreen
                  ? (fsViewMode === 'translation' ? "flex w-full h-full" : fsViewMode === 'pdf' ? "hidden" : "flex w-full h-[55%] border-t-2 border-slate-200 md:h-full md:border-t-0 md:w-1/2")
                  : (mobileViewMode === 'translation' ? "flex h-full md:w-1/2" : (mobileViewMode === 'split' ? "flex h-[55%] border-t-2 border-slate-200 md:h-full md:border-t-0 md:w-1/2" : (showTranslationPanel ? "hidden md:flex w-1/2" : "hidden")))
              )}
            >
              {/* v10.7: thanh công cụ khung dịch cuộn ngang được (thanh cuộn mảnh, kéo / lăn chuột) — trước đây ẩn thanh cuộn
                  nên nút cuối (PDF) bị khuất mà không kéo ra được */}
              <div className={cn("tbar min-h-11 md:h-auto py-1 border-b border-slate-200 flex items-center justify-between max-xl:justify-start gap-x-1.5 gap-y-1 px-2 md:px-3 shrink-0 z-20 shadow-sm overflow-x-auto overflow-y-hidden [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full", "max-xl:flex-wrap", showMobileFont && translationPanelMode !== 'layout' ? "xl:flex-wrap" : "xl:flex-nowrap", !showMobileTools && "mt-collapsed", isFullScreen && "max-md:!hidden")}
                onWheel={e => { const el = e.currentTarget; if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) el.scrollLeft += e.deltaY; }}>
                <div className="max-xl:contents flex items-center gap-3 xl:min-w-max">
                  <div className="max-xl:contents flex items-center gap-2">
                    <div className={cn("md:hidden items-center gap-0.5 mr-1", mobileViewMode === 'translation' ? "flex" : "hidden")}>
                      <button aria-label="Tài khoản" type="button"
                        onClick={() => setShowMobileAccount(true)}
                        className="p-2.5 text-slate-500 active:text-indigo-600 transition-colors"
                        title="Tài khoản, hạn mức, đăng xuất"
                      >
                        <UserIcon className="w-4 h-4" />
                      </button>
                      <button aria-label="Cài đặt hệ thống" 
                        onClick={() => setShowSettings(true)}
                        className="p-2.5 text-slate-500 active:text-indigo-600 transition-colors"
                        title="Cài đặt hệ thống"
                      >
                        <Settings className="w-4 h-4" />
                      </button>
                      <button aria-label="Quản lý API Keys" 
                        onClick={() => setShowApiSettings(true)}
                        className="p-2.5 text-slate-500 active:text-indigo-600 transition-colors"
                        title="Quản lý API Keys"
                      >
                        <Key className="w-4 h-4" />
                      </button>
                      <button aria-label="Đóng tài liệu" 
                        onClick={clearFile}
                        className="p-2.5 text-slate-500 active:text-indigo-600 transition-colors"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    {/* v12.16: điện thoại — 3 chế độ luôn hiện rõ trên 1 hàng mỏng, đủ rộng để đọc tên */}
                    <div className="mt-keep xl:hidden max-xl:order-[-2] w-[calc(100%-46px)] grid grid-cols-4 gap-0.5 p-0.5 bg-slate-100 rounded-xl border border-slate-200/70" role="tablist" aria-label="Chế độ">
                      {([
                        ['translation', 'Dịch thường', 'text-fn-translate'],
                        ['layout', 'Giữ định dạng', 'text-fn-layout'],
                        ['bulk', 'Dịch toàn bộ', ''],
                        ['summary', 'Tóm tắt', 'text-fn-summary'],
                      ] as const).map(([id, label, color]) => id === 'bulk' ? (
                        <button key={id} type="button" onClick={openBulkMenu} aria-haspopup="dialog" aria-expanded={showToolbarBulkMenu}
                          title="Dịch toàn bộ tài liệu (Cơ bản / Chuyên sâu / Giữ định dạng)"
                          className={cn("!min-h-0 h-8 inline-flex items-center justify-center gap-1 rounded-lg text-[10.5px] font-semibold whitespace-nowrap transition",
                            (isBulkTranslating || layoutBulkState.running) ? "bg-amber-50 text-amber-800"
                              : showToolbarBulkMenu ? "bg-indigo-600 text-white" : "text-indigo-700")}>
                          {(isBulkTranslating || layoutBulkState.running) ? <Loader2 className="w-3 h-3 animate-spin shrink-0" /> : null}
                          {isBulkTranslating ? `${bulkTranslateProgress}%` : layoutBulkState.running ? `${layoutBulkState.done}/${layoutBulkState.total}` : label}
                        </button>
                      ) : (
                        <button key={id} type="button" role="tab" aria-selected={translationPanelMode === id}
                          onClick={() => { setTranslationPanelMode(id); setShowMobileFont(false); }}
                          className={cn("!min-h-0 h-8 inline-flex items-center justify-center gap-1 rounded-lg text-[10.5px] font-semibold whitespace-nowrap transition",
                            translationPanelMode === id ? cn("bg-white shadow-sm", color) : "text-slate-500")}>
                          {label}
                        </button>
                      ))}
                    </div>
                    <button type="button" onClick={toggleMobileTools} aria-expanded={showMobileTools}
                      aria-label={showMobileTools ? 'Ẩn công cụ' : 'Hiện công cụ của chế độ này'} title={showMobileTools ? 'Ẩn công cụ' : 'Công cụ: dịch thường / chuyên sâu, tải Word, cỡ chữ…'}
                      className={cn("mt-keep xl:hidden max-xl:order-[-1] !min-h-0 h-9 w-10 inline-flex items-center justify-center rounded-xl border transition",
                        showMobileTools ? "bg-indigo-600 border-indigo-600 text-white" : "bg-white border-slate-200 text-slate-600")}>
                      <SlidersHorizontal className="w-4 h-4" />
                    </button>
                    <div className="hidden xl:flex items-center gap-1 p-1 bg-slate-100/50 rounded-lg border border-slate-200/50">
                      <button 
                        onClick={() => setTranslationPanelMode('translation')}
                        className={cn(
                          "flex items-center gap-1.5 px-2 py-1 rounded-md transition text-[10px] font-semibold  tracking-tight",
                          translationPanelMode === 'translation' ? "bg-white shadow-sm text-fn-translate" : "text-slate-500 hover:text-slate-700"
                        )}
                      >
                        <Languages className="w-3 h-3 hidden 2xl:block" />
                        <span>Dịch thường</span>
                      </button>
                      <button 
                        onClick={() => setTranslationPanelMode('layout')}
                        className={cn(
                          "flex items-center gap-1.5 px-2 py-1 rounded-md transition text-[10px] font-semibold  tracking-tight",
                          translationPanelMode === 'layout' ? "bg-white shadow-sm text-fn-layout" : "text-slate-500 hover:text-slate-700"
                        )}
                        title="Dịch giữ nguyên bố cục trang gốc, xuất PDF dạng ảnh"
                      >
                        <LayoutTemplate className="w-3 h-3 hidden 2xl:block" />
                        <span>Giữ định dạng</span>
                      </button>
                      <button type="button" onClick={openBulkMenu} aria-haspopup="dialog" aria-expanded={showToolbarBulkMenu}
                        className={cn(
                          "flex items-center gap-1.5 px-2 py-1 rounded-md transition text-[10px] font-semibold tracking-tight",
                          (isBulkTranslating || layoutBulkState.running) ? "bg-amber-50 text-amber-800"
                            : showToolbarBulkMenu ? "bg-indigo-600 text-white shadow-sm" : "text-indigo-700 hover:bg-white"
                        )}
                        title="Dịch toàn bộ tài liệu (Cơ bản / Chuyên sâu / Giữ định dạng)"
                      >
                        {(isBulkTranslating || layoutBulkState.running) ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3 hidden 2xl:block" />}
                        <span>{isBulkTranslating ? `Đang dịch ${bulkTranslateProgress}%` : layoutBulkState.running ? `Giữ ĐD ${layoutBulkState.done}/${layoutBulkState.total}` : 'Dịch toàn bộ'}</span>
                      </button>
                      <button 
                        onClick={() => setTranslationPanelMode('summary')}
                        className={cn(
                          "flex items-center gap-1.5 px-2 py-1 rounded-md transition text-[10px] font-semibold  tracking-tight",
                          translationPanelMode === 'summary' ? "bg-white shadow-sm text-fn-summary" : "text-slate-500 hover:text-slate-700"
                        )}
                      >
                        <ScrollText className="w-3 h-3 hidden 2xl:block" />
                        <span>Tóm tắt</span>
                      </button>
                    </div>
                  </div>
                  
                  <div className={cn("h-4 w-px bg-slate-200 hidden", translationPanelMode !== 'summary' && "xl:block")} />
                  
                  {isTranslating && (
                    <button 
                      onClick={cancelTranslation}
                      className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-50 border border-rose-100 text-rose-600 hover:bg-rose-100 transition"
                      title="Dừng dịch thuật"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                      <span className="text-[10px] font-semibold tracking-tight">Dừng</span>
                    </button>
                  )}

                  {isTranslating && <div className={cn("h-4 w-px bg-slate-200 hidden", translationPanelMode !== 'summary' && "xl:block")} />}


                  {translationPanelMode !== 'layout' && (<>
                  <button 
                    onClick={toggleAutoTranslate}
                    className={cn(
                      "flex items-center gap-1.5 px-2 py-0.5 max-xl:p-2 max-xl:rounded-xl rounded-full transition border", translationPanelMode === 'summary' && "!hidden",
                      autoTranslate 
                        ? "bg-emerald-50 border-emerald-100 text-emerald-600" 
                        : "bg-slate-50 border-slate-100 text-slate-400 hover:text-slate-500"
                    )}
                    title={autoTranslate ? "Đang bật: tự dịch khi chuyển trang" : "Tự động dịch khi chuyển trang (đang tắt)"}
                    aria-label="Tự động dịch khi chuyển trang"
                  >
                    <div className={cn(
                      "w-1.5 h-1.5 rounded-full hidden 2xl:block",
                      autoTranslate ? "bg-emerald-500 animate-pulse" : "bg-slate-300"
                    )} />
                    <span className="text-[10px] font-semibold tracking-tight hidden 2xl:inline">Auto</span>
                    <Repeat className="w-3.5 h-3.5 2xl:hidden" />
                  </button>

                  <div className={cn("h-4 w-px bg-slate-200 hidden", translationPanelMode !== 'summary' && "xl:block")} />
                  </>)}
                </div>
                
                {translationPanelMode === 'layout' && (
                  <div ref={setLayoutToolbarEl} className="flex items-center gap-1 shrink-0 xl:flex-1 xl:min-w-max justify-start xl:justify-end xl:ml-2" />
                )}
                <div className={translationPanelMode === 'layout' ? "hidden" : "max-xl:contents flex items-center gap-3 xl:min-w-max xl:ml-4"}>
                  {/* Tải tập tin Word đã dịch */}
                  <button 
                    onClick={() => {
                      if (translations[currentPage]?.status === 'success') {
                        setSelectedPagesToDownload([currentPage]);
                      } else {
                        setSelectedPagesToDownload([]);
                      }
                      setShowDownloadModal(true);
                    }}
                    className={cn("flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition border border-indigo-100 shadow-sm active:scale-[0.98] text-xs font-semibold cursor-pointer", translationPanelMode === 'summary' && "!hidden")}
                    title="Tải tài liệu bản dịch Word (.docx)"
                  >
                    <FileText className="w-3.5 h-3.5 text-indigo-600" />
                    <span className="hidden 2xl:inline">Tải Word</span>
                  </button>

                  <div className={cn("h-4 w-px bg-slate-200 hidden", translationPanelMode !== 'summary' && "xl:block")} />

                  {translationPanelMode === 'layout' ? null : translationPanelMode === 'translation' ? (
                    <div className="flex items-center gap-1.5 md:gap-2">
                      <button 
                        onClick={() => translateCurrentPage(currentPage, true, selectedEngine)}
                        disabled={isTranslating}
                        className={cn(
                          "p-2 rounded-xl transition flex items-center justify-center border shadow-sm",
                          isTranslating
                            ? "bg-slate-50 text-slate-300 border-slate-100 cursor-not-allowed" 
                            : "bg-indigo-50 text-indigo-600 border-indigo-100 hover:bg-indigo-100 hover:shadow  active:scale-[0.98]"
                        )}
                        title={isTranslating ? 'Đang dịch thường...' : (translations[currentPage] ? 'Dịch lại (Thường)' : 'Dịch thường')}
                      >
                        {isTranslating ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Zap className="w-4 h-4" />
                        )}
                      </button>

                      <button 
                        onClick={() => translateCurrentPage(currentPage, true, 'gemini-3.6-flash')}
                        disabled={isTranslating}
                        className={cn(
                          "p-2 rounded-xl transition flex items-center justify-center shadow-lg",
                          isTranslating
                            ? "bg-slate-100 text-slate-400 cursor-not-allowed shadow-none" 
                            : "bg-indigo-600 text-white hover:bg-indigo-700 active:scale-[0.98]"
                        )}
                        title={isTranslating ? 'Đang dịch chuyên sâu...' : (translations[currentPage] ? `Dịch lại (Chuyên sâu)` : 'Dịch chuyên sâu')}
                      >
                        {isTranslating ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Sparkles className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 bg-slate-100/50 p-1 rounded-2xl border border-slate-200/50">
                      <button 
                        onClick={() => handleSummarize('page')}
                        disabled={isSummarizing}
                        className={cn(
                          "px-2 md:px-3 py-1.5 rounded-xl text-[10px] md:text-[10px] font-semibold   transition flex items-center gap-1.5 md:gap-2",
                          isSummarizing 
                            ? "text-slate-400 opacity-50" 
                            : "bg-white text-indigo-600 shadow-sm hover:bg-indigo-50"
                        )}
                        title="Tóm tắt trang hiện tại"
                      >
                        {isSummarizing ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <FileSearch className="w-3.5 h-3.5" />
                        )}
                        <span className="hidden 2xl:inline">Trang</span>
                      </button>

                      <div className="flex items-center gap-1 px-1 bg-white/60 rounded-lg border border-slate-200 shadow-inner group transition focus-within:ring-2 focus-within:ring-indigo-100">
                        <input 
                          type="number" 
                          min={1} 
                          max={numPages} 
                          value={summaryRange.from} 
                          onChange={(e) => setSummaryRange(prev => ({ ...prev, from: parseInt(e.target.value) || 1 }))}
                          className="w-7 md:w-8 text-[10px] font-semibold bg-transparent border-none p-0 text-center text-slate-600 focus:ring-0"
                          title="Trang bắt đầu"
                        />
                        <span className="text-[10px] font-semibold text-slate-400">→</span>
                        <input 
                          type="number" 
                          min={1} 
                          max={numPages} 
                          value={summaryRange.to} 
                          onChange={(e) => setSummaryRange(prev => ({ ...prev, to: parseInt(e.target.value) || 1 }))}
                          className="w-7 md:w-8 text-[10px] font-semibold bg-transparent border-none p-0 text-center text-slate-600 focus:ring-0"
                          title="Trang kết thúc"
                        />
                        <button aria-label="Tóm tắt khoảng tùy chọn" 
                          onClick={() => handleSummarize('chapter')}
                          disabled={isSummarizing}
                          className={cn(
                            "ml-1 p-1.5 rounded-lg transition",
                            isSummarizing 
                              ? "text-slate-300" 
                              : "text-indigo-600 hover:bg-indigo-50 active:scale-[0.98]"
                          )}
                          title="Tóm tắt khoảng tùy chọn"
                        >
                          <Layout className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      
                      <button 
                        onClick={() => handleSummarize('document')}
                        disabled={isSummarizing}
                        className={cn(
                          "px-2 md:px-3 py-1.5 rounded-xl text-[10px] md:text-[10px] font-semibold   transition flex items-center gap-1.5 md:gap-2",
                          isSummarizing 
                            ? "text-slate-400 opacity-50" 
                            : "bg-white text-indigo-600 shadow-sm hover:bg-indigo-50"
                        )}
                        title="Tóm tắt toàn bộ tài liệu"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span className="hidden 2xl:inline">Tài liệu</span>
                      </button>
                    </div>
                  )}

                  <div className="h-4 w-px bg-slate-200 hidden xs:block" />

                  {!hasCloudStorage && translationPanelMode === 'translation' && translations[currentPage]?.content && !isPageCloudSaved(fileId, currentPage) && (
                    <button
                      type="button"
                      onClick={() => setShowUpgradeModal(true)}
                      className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[10.5px] font-medium hover:bg-amber-100 transition-colors cursor-pointer"
                      title={`Trang này chỉ lưu trên máy đang dùng vì chưa bật gói Lưu trữ bản dịch (đã hết ${capsFor(1).cloudSavePages} trang dùng thử). Bấm để nâng cấp.`}
                    >
                      <Info className="w-3 h-3" />
                      <span>Chưa lưu online · Bật Lưu trữ</span>
                    </button>
                  )}

                  <AnimatePresence>
                    {translationPanelMode === 'translation' && serviceStatus && (
                      <motion.div 
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        className="hidden xs:flex items-center gap-2 px-2.5 py-1.5 bg-indigo-50 border border-indigo-100/50 rounded-xl"
                      >
                        <Zap className={cn("w-3 h-3", serviceStatus.activeKeys > 0 ? "text-amber-500" : "text-slate-400")} />
                        <div className="flex flex-col">
                          <span className="text-[10px] leading-none font-semibold tracking-tight text-indigo-700 mb-0.5">
                            Gemini
                          </span>
                          <div className="flex items-center gap-1">
                            <span className="text-[10px] font-semibold text-indigo-400 leading-none">
                              {serviceStatus.activeKeys}/{serviceStatus.totalKeys} Keys
                            </span>
                            {serviceStatus.lastUsedSuffix !== '...' && (
                              <span className="text-[10px] px-1 bg-white rounded-sm text-indigo-600 font-mono leading-none border border-indigo-100">
                                *{serviceStatus.lastUsedSuffix}
                              </span>
                            )}
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {translationPanelMode !== 'layout' && (translationPanelMode === 'translation' ? translations[currentPage]?.content : summaryText) && (
                    <div className="flex items-center gap-1.5 ml-auto">
                      <button 
                        onClick={() => handleCopyTranslation(translationPanelMode === 'translation' ? translations[currentPage].content : summaryText, currentPage)}
                        className={cn(
                          "p-2 border rounded-xl transition flex items-center gap-1.5 shadow-sm",
                          copiedPage === currentPage 
                            ? "bg-emerald-50 border-emerald-200 text-emerald-600" 
                            : "bg-white border-slate-200 text-slate-400 hover:text-indigo-600 hover:border-indigo-100 hover:bg-indigo-50/30"
                        )}
                        title="Sao chép"
                      >
                        {copiedPage === currentPage ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span className="hidden xs:inline text-[10px] font-semibold">Đã chép</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span className="hidden xs:inline text-[10px] font-semibold text-slate-400">Chép</span>
                          </>
                        )}
                      </button>

                      {translationPanelMode === 'summary' && summaryText && (
                        <>
                          <button 
                            onClick={handleSaveSummary}
                            disabled={isSavingSummary || isSummarizing}
                            className="p-2 border border-slate-200 rounded-xl bg-white text-slate-400 hover:text-indigo-600 hover:border-indigo-100 hover:bg-indigo-50/30 transition flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                            title="Lưu tóm tắt vào đám mây"
                          >
                            {isSavingSummary ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                            <span className="hidden xs:inline text-[10px] font-semibold">Lưu</span>
                          </button>
                          <button 
                            onClick={handleDownloadSummary}
                            className="p-2 border border-slate-200 rounded-xl bg-white text-slate-400 hover:text-indigo-600 hover:border-indigo-100 hover:bg-indigo-50/30 transition flex items-center gap-1.5 shadow-sm"
                            title="Tải xuống tóm tắt"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span className="hidden xs:inline text-[10px] font-semibold text-slate-400">Tải</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  <div className={cn("h-4 w-px bg-slate-200 hidden", translationPanelMode !== 'summary' && "xl:block")} />
                  
                  {/* v12.16: điện thoại — nút "Aa" mở/đóng hàng phông & cỡ chữ */}
                  <button type="button" onClick={() => setShowMobileFont(v => !v)} aria-label="Phông và cỡ chữ" title="Phông và cỡ chữ"
                    className={cn("p-2 rounded-xl border transition", showMobileFont ? "bg-indigo-50 border-indigo-200 text-indigo-700" : "bg-white border-slate-200 text-slate-500")}>
                    <ALargeSmall className="w-4 h-4" />
                  </button>
                  {/* Font Controls at the end */}
                  <div className={cn("items-center gap-1.5 bg-slate-50 rounded-xl p-1 border border-slate-200/80 shadow-sm order-last w-full xl:w-auto", showMobileFont ? "flex" : "hidden")}>
                    {/* Font Family Selector */}
                    <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-lg hover:bg-slate-100 transition-colors">
                      <FontIcon className="w-3.5 h-3.5 text-indigo-500" />
                      <select 
                        value={fontFamily}
                        onChange={(e) => setFontFamily(e.target.value)}
                        className="text-[11px] font-semibold bg-transparent border-none focus:ring-0 cursor-pointer text-slate-700 p-0 outline-none select-none"
                        title="Kiểu phông chữ"
                      >
                        <option value="Inter">Không chân (Inter)</option>
                        <option value="Cormorant Garamond">Dễ đọc (Cormorant)</option>
                        <option value="Playfair Display">Nghệ thuật (Playfair)</option>
                        <option value="JetBrains Mono">Đơn cách (Mono)</option>
                      </select>
                    </div>
                    
                    <div className="w-px h-4 bg-slate-200" />
                    
                    {/* Font Size Selector & Quick Controls */}
                    <div className="flex items-center gap-1">
                      <button aria-label="Giảm cỡ chữ"
                        onClick={() => setFontSize(prev => Math.max(12, prev - 1))}
                        disabled={fontSize <= 12}
                        className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent text-slate-500 hover:text-indigo-600 transition active:scale-[0.98]"
                        title="Giảm cỡ chữ"
                      >
                        <Minus className="w-3 h-3" />
                      </button>

                      <div className="flex items-center gap-0.5 px-1 rounded-lg hover:bg-slate-100 transition-colors">
                        <ALargeSmall className="w-3.5 h-3.5 text-indigo-500" />
                        <select 
                          value={fontSize}
                          onChange={(e) => setFontSize(Number(e.target.value))}
                          className="text-[11px] font-semibold bg-transparent border-none focus:ring-0 cursor-pointer text-slate-700 p-0 outline-none w-10 text-center"
                          title="Cỡ chữ"
                        >
                          {[12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 26, 28, 30].map(size => (
                            <option key={size} value={size}>{size}px</option>
                          ))}
                        </select>
                      </div>

                      <button aria-label="Tăng cỡ chữ"
                        onClick={() => setFontSize(prev => Math.min(30, prev + 1))}
                        disabled={fontSize >= 30}
                        className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent text-slate-500 hover:text-indigo-600 transition active:scale-[0.98]"
                        title="Tăng cỡ chữ"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {showToolbarBulkMenu && pdfDoc && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setShowToolbarBulkMenu(false)} />
                  <div className="relative z-30">
                    <div className="absolute left-3 right-3 sm:left-4 sm:right-auto sm:w-[min(390px,calc(100%-2rem))] top-2 bg-white rounded-2xl shadow-2xl border border-slate-200 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-semibold text-slate-900">Dịch toàn bộ tài liệu · {numPages} trang</h4>
                          <p className="text-[10px] text-slate-500">Chọn chế độ dịch hàng loạt cho toàn bộ tệp PDF đang mở</p>
                        </div>
                        <button
                          type="button"
                          aria-label="Đóng bảng dịch toàn bộ"
                          onClick={() => setShowToolbarBulkMenu(false)}
                          className="p-1.5 rounded-full hover:bg-slate-100 text-slate-400"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {effectiveUserLevel < 2 && (
                        <div className="px-2.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[10.5px] text-emerald-900 flex items-center justify-between gap-2">
                          <span>Hạn mức Level 1 hôm nay:</span>
                          <span className="font-semibold tabular-nums">Thường {dailyQuota.normalRemaining}/{dailyQuota.normalLimit} · Giữ ĐD {dailyQuota.layoutRemaining}/{dailyQuota.layoutLimit}</span>
                        </div>
                      )}

                      {isBulkTranslating ? (
                        <div className="space-y-2.5">
                          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5">
                            <div className="flex items-center justify-between text-xs font-semibold text-amber-900">
                              <span>Đang dịch toàn bộ tài liệu...</span>
                              <span className="tabular-nums">{bulkTranslateProgress}%</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-amber-100 overflow-hidden">
                              <div className="h-full bg-amber-500 transition-all duration-300" style={{ width: `${bulkTranslateProgress}%` }} />
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              startBulkTranslation();
                              setShowToolbarBulkMenu(false);
                            }}
                            className="w-full py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
                          >
                            <Square className="w-3.5 h-3.5 fill-current" />
                            Dừng dịch toàn bộ
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <button
                            type="button"
                            onClick={() => {
                              setShowToolbarBulkMenu(false);
                              startBulkTranslation(selectedEngine);
                              ensureDocGlossary();
                            }}
                            className="w-full py-2.5 px-3 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-semibold flex items-center justify-between transition cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <Zap className="w-4 h-4 text-indigo-600" />
                              Dịch toàn bộ (Cơ bản)
                            </span>
                            <span className="text-[10px] font-normal text-indigo-500">Nhanh · Tiết kiệm</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setShowToolbarBulkMenu(false);
                              startBulkTranslation('gemini-3.6-flash');
                              ensureDocGlossary();
                            }}
                            className="w-full py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold flex items-center justify-between shadow-sm transition cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <Sparkles className="w-4 h-4" />
                              Dịch chuyên sâu
                            </span>
                            <span className="text-[10px] font-normal text-indigo-100">Chất lượng cao</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (effectiveUserLevel < 2) {
                                const q = canTranslatePages('layout', 1, user?.uid, effectiveUserLevel);
                                if (!q.allowed) {
                                  showToast(q.message || `Tài khoản Level 1 đã đạt giới hạn dịch giữ định dạng (${capsFor(1).dailyLayoutPages} trang/ngày). Hạn mức sẽ được làm mới vào 0h ngày mai.`, 'error');
                                  return;
                                }
                              }
                              setShowToolbarBulkMenu(false);
                              setTranslationPanelMode('layout');
                              setShowTranslationPanel(true);
                              if (mobileViewMode === 'pdf') setMobileViewMode('split');
                              setLayoutBulkRequest({ id: Date.now(), docKey: layoutDocKey, pages: Array.from({ length: numPages }, (_, i) => i + 1) });
                              ensureDocGlossary();
                            }}
                            className="w-full py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center justify-between shadow-sm transition cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <LayoutTemplate className="w-4 h-4" />
                              Dịch toàn bộ giữ định dạng
                            </span>
                            <span className="text-[10px] font-normal text-emerald-100">Xuất PDF/Word chuẩn bố cục</span>
                          </button>
                        </div>
                      )}

                      <label className="flex items-center gap-2 pt-1 border-t border-slate-100 text-[10.5px] text-slate-600 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={autoDocGlossary}
                          onChange={e => {
                            setAutoDocGlossary(e.target.checked);
                            localStorage.setItem('mediTrans_autoDocGlossary', String(e.target.checked));
                          }}
                          className="accent-indigo-600"
                        />
                        <span>Tự lập bảng thuật ngữ riêng cho tài liệu nếu chưa có</span>
                      </label>
                    </div>
                  </div>
                </>
              )}

              <div ref={setTextScrollEl} className={cn("flex-1 bg-white", translationPanelMode === 'layout' ? "p-0 overflow-hidden flex flex-col min-h-0" : cn("overflow-auto p-6 md:p-12", PINCH_TOUCH_CLASS))}>
                {layoutPanelMounted && pdfDoc && (
                  <div className={translationPanelMode === 'layout' ? "flex-1 min-h-0 flex flex-col" : "hidden"}>
                    <React.Suspense fallback={<div className="flex-1 flex items-center justify-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải khung dịch giữ định dạng…</div>}>
                    <LayoutTranslatePanel
                      onReportPage={user ? () => setReportPageOpen(true) : undefined}
                      key={layoutDocKey}
                      pdfDoc={pdfDoc}
                      numPages={numPages}
                      currentPage={currentPage}
                      docKey={layoutDocKey}
                      bookmarkKey={fileId || currentFileName || undefined}
                      fileName={currentFileName || 'tai-lieu.pdf'}
                      translator={(translationService.current as any)?.translateLayoutBlocks ? (translationService.current as any) : null}
                      showToast={showToast}
                      toolbarTarget={translationPanelMode === 'layout' ? layoutToolbarEl : null}
                      pageBox={leftPageBox}
                      syncScrollEl={pdfScrollEl}
                      fullScreen={isFullScreen}
                      bulkRequest={layoutBulkRequest}
                      onBulkStateChange={setLayoutBulkState}
                      zoomControl={pdfZoomControl}
                      canConfigureProxy={effectiveUserLevel >= 4}
                      isPrimaryAdmin={isPrimaryAdminUser(user)}
                      effectiveUserLevel={effectiveUserLevel}
                      userId={user?.uid}
                      proxyReviewModel={proxyConfig.modelReview}
                      onProxyReviewModelChange={(m) => { void saveProxyEngineConfig({ modelReview: m }); }}
                      cloud={user && fileId && fileOwnerId
                        ? { ownerId: fileOwnerId, fileId, canWrite: user.uid === fileOwnerId || isFullAdmin, ...(!hasCloudStorage ? { reserve: (pg: number) => reserveCloudSlot(fileId, pg) } : {}) }
                        : null}
                    />
                    </React.Suspense>
                  </div>
                )}
                {translationPanelMode !== 'layout' && (
                <AnimatePresence mode="wait">
                  {translationPanelMode === 'summary' ? (
                    <motion.div 
                      key="summary-view"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="h-full flex flex-col"
                    >
                      {!summaryText && !isSummarizing ? (
                        <div className="h-full flex flex-col items-center justify-center max-md:justify-start max-md:pt-6 text-slate-400 text-center">
                          <ScrollText className="w-12 h-12 mb-4 opacity-20" />
                          <p className="text-sm font-medium">Chưa có tóm tắt.</p>
                          <p className="text-xs hidden xl:block">Chọn chế độ tóm tắt để bắt đầu.</p>
                          <div className="xl:hidden mt-3 flex flex-col items-center gap-2 text-xs">
                            <button type="button" onClick={() => handleSummarize('page')} disabled={isSummarizing}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-fn-summary text-white font-semibold disabled:opacity-50">
                              <FileSearch className="w-3.5 h-3.5" />Tóm tắt trang {currentPage}
                            </button>
                            <button type="button" onClick={() => setShowMobileTools(true)} className="text-slate-500 underline underline-offset-2">Tóm tắt nhiều trang hoặc cả tài liệu</button>
                          </div>
                        </div>
                      ) : (
                        <div 
                          className="markdown-body select-text pb-60 md:pb-0"
                          style={{ 
                            fontSize: `${fontSize}px`,
                            fontFamily: fontFamily === 'Inter' ? 'var(--font-sans)' : 
                                       fontFamily === 'JetBrains Mono' ? 'var(--font-mono)' : 
                                       fontFamily === 'Playfair Display' ? 'var(--font-display)' :
                                       fontFamily === 'Cormorant Garamond' ? 'var(--font-serif)' :
                                       fontFamily
                          }}
                        >
                          {isSummarizing && !summaryText && (
                            <div className="flex flex-col items-center justify-center py-20 gap-4">
                              <Loader2 className="w-10 h-10 text-indigo-600 animate-spin" />
                              <p className="text-xs font-semibold text-slate-500 animate-pulse">Đang khởi tạo tóm tắt...</p>
                            </div>
                          )}
                          <LazyMarkdown>{prepareMedicalContent(summaryText)}</LazyMarkdown>
                          {isSummarizing && summaryText && (
                            <div className="mt-4 flex items-center gap-2 text-indigo-600 font-semibold text-xs animate-pulse">
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Đang tóm tắt nội dung...</span>
                            </div>
                          )}
                        </div>
                      )}
                    </motion.div>
                  ) : (
                    // Translation Mode Content
                    (!translations[currentPage] && (!activeTranslation || activeTranslation.page !== currentPage)) ? (
                      (isRendering || isPdfLoading) ? (
                      <motion.div 
                        key="rendering"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="h-full flex flex-col items-center justify-center text-slate-400 text-center"
                      >
                        <Loader2 className="w-12 h-12 mb-4 text-indigo-400 animate-spin" />
                        <p className="text-sm font-medium">Đang chuẩn bị trang...</p>
                        <p className="text-xs">Vui lòng đợi trong giây lát</p>
                      </motion.div>
                    ) : (
                      <motion.div 
                        key="empty"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="h-full flex flex-col items-center justify-center max-md:justify-start max-md:pt-6 text-slate-400 text-center"
                      >
                        <Search className="w-12 h-12 mb-4 opacity-20 max-md:w-8 max-md:h-8 max-md:mb-2" />
                        <p className="text-sm font-medium">Chưa có bản dịch cho trang {currentPage}.</p>
                        {hasValidKeysForFolder(activeKeyFolder) ? (
                          <>
                            <button type="button" onClick={() => translateCurrentPage(currentPage, true)}
                              className="mt-4 h-11 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center gap-2 shadow-sm">
                              <Languages className="w-4 h-4" />Dịch trang này
                            </button>
                            <p className="mt-2 text-xs text-slate-400 max-w-[260px]">Hoặc bấm <span className="md:hidden"><b>Toàn bộ</b> ở thanh dưới cùng</span><span className="hidden md:inline"><b>Dịch toàn bộ</b> trên thanh công cụ</span> để dịch cả tài liệu.</p>
                          </>
                        ) : (
                          <div className="mt-4 max-w-[300px] text-slate-600">
                            {keysLoadError || ownedKeys.length > 0
                              ? <p className="text-xs leading-relaxed text-amber-700">{noKeyReason}</p>
                              : <p className="text-xs leading-relaxed">Để dịch, MedTran cần 1 key Google Gemini <b>miễn phí</b> của bạn. Lấy key mất khoảng 2 phút.</p>}
                            <button type="button" onClick={() => setShowApiSettings(true)}
                              className="mt-3 h-11 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center gap-2 shadow-sm">
                              <Key className="w-4 h-4" />Thêm key miễn phí
                            </button>
                            <a href="/bai-viet/lay-api-key-google-gemini-mien-phi/" target="_blank" rel="noopener noreferrer" className="mt-1 inline-block py-2 text-xs text-indigo-600 underline">Cách lấy key Google Gemini</a>
                          </div>
                        )}
                      </motion.div>
                    )
                  ) : (translations[currentPage]?.status === 'loading' && !translations[currentPage].content && (!activeTranslation || activeTranslation.page !== currentPage)) ? (
                    <motion.div 
                      key="loading"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="h-full flex flex-col items-center justify-center gap-4"
                    >
                      <div className="relative">
                        <div className="w-12 h-12 border-4 border-indigo-100 border-t-indigo-600 rounded-full animate-spin" />
                        <Languages className="absolute inset-0 m-auto w-5 h-5 text-indigo-600" />
                      </div>
                      <div className="text-center">
                        <p className="text-sm font-semibold text-slate-700">Đang phân tích y khoa...</p>
                        <p className="text-xs text-slate-400 mb-4">Gemini đang xử lý hình ảnh và văn bản</p>
                        <button 
                          onClick={cancelTranslation}
                          className="px-4 py-2 bg-slate-100 text-slate-600 rounded-xl text-xs font-semibold hover:bg-rose-50 hover:text-rose-600 transition border border-slate-200"
                        >
                          Dừng dịch
                        </button>
                      </div>
                    </motion.div>
                  ) : translations[currentPage]?.status === 'error' ? (
                    <motion.div 
                      key="error"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="h-full flex flex-col items-center justify-center gap-4 text-rose-500 bg-rose-50 rounded-2xl p-8"
                    >
                      <AlertCircle className="w-12 h-12" />
                      <p className="text-sm font-semibold text-center leading-relaxed">
                        {translations[currentPage].content}
                      </p>
                      
                      {translations[currentPage].content?.includes('hết hạn mức') && (
                        <div className="bg-white/50 p-3 rounded-xl border border-rose-200 mt-2 text-center">
                          <p className="text-[11px] font-medium mb-2">Hệ thống gợi ý:</p>
                          <p className="text-[10px] italic">Thêm nhiều Key trong Cài đặt để tự động luân phiên tránh lỗi này.</p>
                        </div>
                      )}

                      <div className="flex flex-wrap justify-center gap-3">
                        <button 
                          onClick={() => setShowApiSettings(true)}
                          className="px-5 py-2.5 bg-rose-600 text-white rounded-2xl text-xs font-semibold hover:bg-rose-700 transition shadow-lg flex items-center gap-2"
                        >
                          <Key className="w-3.5 h-3.5" />
                          Quản lý API Key
                        </button>
                        <button 
                          onClick={() => translateCurrentPage(currentPage, true)}
                          className="px-5 py-2.5 bg-white border border-rose-200 text-rose-600 rounded-2xl text-xs font-semibold hover:bg-rose-100 transition"
                        >
                          Thử lại
                        </button>
                      </div>
                      
                    </motion.div>
                  ) : (
                    <motion.div 
                      key="content"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="markdown-body select-text pb-60 md:pb-0"
                      data-report-target="translation"
                      style={{ 
                        fontSize: `${fontSize}px`,
                        fontFamily: fontFamily === 'Inter' ? 'var(--font-sans)' : 
                                   fontFamily === 'JetBrains Mono' ? 'var(--font-mono)' : 
                                   fontFamily === 'Playfair Display' ? 'var(--font-display)' :
                                   fontFamily === 'Cormorant Garamond' ? 'var(--font-serif)' :
                                   fontFamily
                      }}
                    >
                        <TranslationMarkdown 
                          content={activeTranslation && activeTranslation.page === currentPage 
                            ? activeTranslation.content 
                            : translations[currentPage]?.content || ''}
                          page={currentPage}
                          isStreaming={!!(activeTranslation && activeTranslation.page === currentPage && activeTranslation.status === 'loading')}
                          onCancel={cancelTranslation}
                          fontSize={fontSize}
                          fontFamily={fontFamily}
                        />
                      {/* v12.18: báo lỗi trang — cuối bản dịch, không lẫn vào ảnh chụp */}
                      {user && translations[currentPage]?.status === 'success' && !(activeTranslation && activeTranslation.page === currentPage) && (
                        <div data-report-skip="1" className="not-prose mt-6 flex justify-end" style={{ fontSize: 11, lineHeight: 1 }}>
                          <button type="button" onClick={() => setReportPageOpen(true)} title={`Bản dịch trang ${currentPage} chưa ổn? Gửi ảnh trang cho quản trị để sửa`}
                            className="!min-h-0 inline-flex items-center gap-1 h-7 px-1.5 -mr-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition">
                            <Flag className="w-3 h-3" />Báo lỗi trang này
                          </button>
                        </div>
                      )}

                      {/* Mobile Navigation Buttons - Removed as redundant with floating bar */}
                    </motion.div>
                  ))}
                </AnimatePresence>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </main>

      {/* Tablet Navigation Buttons */}
      {pdfDoc && !showSettings && !showAuthModal && (
        <div className={cn("fixed bottom-6 md:bottom-8 left-0 right-0 pointer-events-none z-40 hidden md:flex justify-between px-4 md:px-8", showTranslationPanel && !isFullScreen && "md:right-1/2")}>
          <button aria-label="Trang trước" 
            onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
            disabled={currentPage === 1 || isPdfLoading || isRendering}
            className={cn(
              "pointer-events-auto w-12 h-12 rounded-full flex items-center justify-center shadow-lg transition active:scale-[0.98] border backdrop-blur-sm",
              (currentPage === 1 || isPdfLoading || isRendering)
                ? "bg-slate-50/80 text-slate-200 border-slate-100 cursor-not-allowed" 
                : "bg-white/90 text-indigo-600 hover:bg-indigo-50 border-indigo-100 "
            )}
            title="Trang trước"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
          
          <button aria-label="Trang tiếp theo" 
            onClick={() => setCurrentPage(p => Math.min(numPages, p + 1))}
            disabled={currentPage === numPages || isPdfLoading || isRendering}
            className={cn(
              "pointer-events-auto w-12 h-12 rounded-full flex items-center justify-center shadow-lg transition active:scale-[0.98] border backdrop-blur-sm",
              (currentPage === numPages || isPdfLoading || isRendering)
                ? "bg-slate-50/80 text-slate-200 border-slate-100 cursor-not-allowed" 
                : "bg-white/90 text-indigo-600 hover:bg-indigo-50 border-indigo-100 "
            )}
            title="Trang tiếp theo"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        </div>
      )}

      <PageReportDialog
        open={reportPageOpen}
        page={currentPage}
        totalPages={numPages}
        mode={translationPanelMode as any}
        docName={currentFileName || 'Tài liệu'}
        engine={translationPanelMode === 'layout' ? 'layout' : String(selectedEngine)}
        level={effectiveUserLevel}
        collect={collectPageReport}
        onClose={() => setReportPageOpen(false)}
        showToast={showToast as any}
      />

      {/* Auth Modal */}
      <AnimatePresence>
        {showAuthModal && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowAuthModal(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]"
            >
              <div className="p-8">
                <div className="text-center mb-6">
                  <div className="bg-indigo-600 w-12 h-12 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg">
                    <UserIcon className="text-white w-6 h-6" />
                  </div>
                  <h3 className="text-2xl font-display font-semibold text-slate-800">
                    Đăng nhập tài khoản
                  </h3>
                  <p className="text-slate-500 text-sm mt-1">
                    Sử dụng tài khoản Google để tiếp tục
                  </p>
                </div>

                <div className="mb-4">
                  <button
                    type="button"
                    onClick={handleGoogleAuth}
                    disabled={isLoggingIn}
                    className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold shadow-lg transition active:scale-[0.98] flex items-center justify-center gap-3 text-sm disabled:opacity-50"
                  >
                    {isLoggingIn ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <svg className="w-5 h-5" viewBox="0 0 24 24">
                        <path fill="#ffffff" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
                        <path fill="#ffffff" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                        <path fill="#ffffff" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                        <path fill="#ffffff" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                      </svg>
                    )}
                    <span>Đăng nhập với Google (Gmail)</span>
                  </button>
                  {authError && (
                    <div className="mt-3 p-3 bg-rose-50 text-rose-600 rounded-xl text-xs font-semibold text-center">
                      {authError}
                    </div>
                  )}
                </div>

                <div className="mt-6 text-center">
                  <button 
                    onClick={() => setShowAuthModal(false)}
                    className="text-xs font-semibold text-slate-400 hover:text-slate-600 transition-colors"
                  >
                    Hủy bỏ
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Key Confirmation Modal */}
      <AnimatePresence>
        {keyToDelete && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setKeyToDelete(null)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-sm rounded-2xl shadow-2xl overflow-hidden p-8 text-center"
            >
              <div className="bg-rose-100 w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-6 shadow-lg">
                <Trash2 className="text-rose-600 w-8 h-8" />
              </div>
              <h3 className="text-xl font-display font-semibold text-slate-800 mb-2">Xác nhận xóa Key?</h3>
              <p className="text-slate-500 text-sm mb-4">
                Bạn có chắc chắn muốn xóa key <span className="font-semibold text-slate-700">"{keyToDelete.name}"</span>? 
                Hành động này không thể hoàn tác.
              </p>

              <div className="bg-amber-50 border border-amber-100 rounded-2xl p-4 mb-8 text-left">
                <div className="flex items-center gap-2 mb-2">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                  <span className="text-[10px] font-semibold text-amber-600">Thông tin hạn mức (Free Tier)</span>
                </div>
                <ul className="space-y-1.5">
                  <li className="text-[11px] text-amber-700 leading-relaxed">• Key Gemini miễn phí có giới hạn số yêu cầu mỗi phút và mỗi ngày do Google đặt.</li>
                </ul>
                <p className="mt-2 pt-2 border-t border-amber-200 text-[10px] text-amber-600 italic leading-tight">
                  * Google hiện không cung cấp API để kiểm tra số lượng yêu cầu còn lại chính xác trong ngày.
                </p>
              </div>
              
              <div className="flex gap-3">
                <button 
                  onClick={() => setKeyToDelete(null)}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold text-slate-500 hover:bg-slate-100 transition-colors"
                >
                  Hủy
                </button>
                <button 
                  onClick={() => {
                    handleDeleteKey(keyToDelete.id);
                    setKeyToDelete(null);
                  }}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold bg-rose-500 text-white hover:bg-rose-600 transition-colors shadow-lg"
                >
                  Xác nhận xóa
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Mobile View Toggle & Navigation Floating Bar */}
      {pdfDoc && (
        <div className={cn("fixed bottom-3 left-1/2 -translate-x-1/2 z-[60] flex flex-col items-center gap-3 w-[95%] max-w-[420px]",
          // v11.4.1: toàn màn hình → thanh chuyển chế độ hiện cả trên máy tính bảng / máy tính (to hơn cho dễ chạm)
          isFullScreen ? "md:max-w-[560px] md:bottom-4" : "md:hidden")}>
          {/* Main Action Bar */}
          <div className="w-full flex items-center bg-white/95 backdrop-blur-xl rounded-full shadow-[0_12px_32px_rgba(0,0,0,0.25)] border border-slate-200 p-0.5 gap-0.5 ring-1 ring-slate-900/5 animate-in fade-in slide-in-from-bottom-4 duration-300 [&_button]:!min-h-0">
            {/* View Toggle */}
            <div className="flex bg-slate-100/80 rounded-full p-0.5 gap-0.5 shrink-0 ml-1">
              <button 
                onClick={() => setViewMode('pdf')}
                className={cn(
                  "flex items-center gap-1 px-2.5 max-[400px]:px-2 h-7 rounded-full text-[11px] font-semibold transition duration-300",
                  isFullScreen && "md:px-3 md:py-1.5 md:text-[11px] md:gap-1",
                  viewMode === 'pdf' 
                    ? "bg-white text-indigo-600 shadow-sm" 
                    : "text-slate-500"
                )}
              >
                <FileText className="w-3.5 h-3.5 hidden min-[420px]:block" />
                PDF
              </button>
              <button 
                onClick={() => setViewMode('split')}
                className={cn(
                  "flex items-center gap-1 px-2.5 max-[400px]:px-2 h-7 rounded-full text-[11px] font-semibold transition duration-300",
                  isFullScreen && "md:px-3 md:py-1.5 md:text-[11px] md:gap-1",
                  viewMode === 'split' 
                    ? "bg-white text-indigo-600 shadow-sm" 
                    : "text-slate-500"
                )}
              >
                <Layout className="w-3.5 h-3.5 hidden min-[420px]:block" />
                Đôi
              </button>
              <button 
                onClick={() => setViewMode('translation')}
                className={cn(
                  "flex items-center gap-1 px-2.5 max-[400px]:px-2 h-7 rounded-full text-[11px] font-semibold transition duration-300",
                  isFullScreen && "md:px-3 md:py-1.5 md:text-[11px] md:gap-1",
                  viewMode === 'translation' 
                    ? "bg-white text-indigo-600 shadow-sm" 
                    : "text-slate-500"
                )}
              >
                <Languages className="w-3.5 h-3.5 hidden min-[420px]:block" />
                Dịch
              </button>
            </div>
            
            <div className="w-px h-6 bg-slate-200 mx-0.5 shrink-0" />
            
            {/* Navigation */}
            <div className="flex-1 min-w-0 flex items-center justify-center gap-0">
              <button aria-label="Trang trước" 
                onClick={() => {
                  setCurrentPage(p => Math.max(1, p - 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                disabled={currentPage === 1}
                className="p-1.5 max-[400px]:p-1 text-slate-600 disabled:opacity-20 active:scale-75 transition"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              
              <span className="text-xs font-semibold text-slate-800 min-w-[34px] text-center tabular-nums">{currentPage}/{numPages}</span>
              
              <button aria-label="Trang sau" 
                onClick={() => {
                  setCurrentPage(p => Math.min(numPages, p + 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                disabled={currentPage === numPages}
                className="p-1.5 max-[400px]:p-1 text-slate-600 disabled:opacity-20 active:scale-75 transition"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="w-px h-6 bg-slate-200 mx-0.5 shrink-0" />

            {/* Right Actions */}
            <div className="flex items-center gap-0.5 pr-1 shrink-0">
              {isFullScreen && (
                <button aria-label="Thoát toàn màn hình" title="Thoát toàn màn hình"
                  onClick={toggleFullScreen}
                  className="p-1.5 rounded-full text-slate-600 active:bg-slate-100 transition"
                >
                  <Minimize2 className="w-4 h-4" />
                </button>
              )}
              <button aria-label="Dịch toàn bộ tài liệu" title="Dịch toàn bộ tài liệu"
                onClick={() => {
                  setShowTranslationPanel(true);
                  if (mobileViewMode === 'pdf') setMobileViewMode('split');
                  setShowToolbarBulkMenu(v => !v);
                }}
                className={cn(
                  "min-w-[46px] h-9 px-1 rounded-xl inline-flex flex-col items-center justify-center gap-0.5 transition",
                  (isBulkTranslating || layoutBulkState.running)
                    ? "text-amber-600 bg-amber-50"
                    : showToolbarBulkMenu
                      ? "bg-indigo-600 text-white"
                      : "text-indigo-600 active:bg-indigo-50"
                )}
              >
                {(isBulkTranslating || layoutBulkState.running) ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span className="text-[9.5px] font-semibold leading-none whitespace-nowrap">{isBulkTranslating ? `${bulkTranslateProgress}%` : layoutBulkState.running ? `${layoutBulkState.done}/${layoutBulkState.total}` : 'Toàn bộ'}</span>
              </button>
              {/* v12.15: nút dịch trang này theo ĐÚNG chế độ đang mở — đang ở "Giữ định dạng" thì dịch giữ định dạng
                  (trước đây luôn gọi dịch thường) */}
              {translationPanelMode === 'summary' ? (
                <button aria-label={`Tóm tắt trang ${currentPage}`} title={`Tóm tắt trang ${currentPage}`}
                  onClick={() => {
                    setShowTranslationPanel(true);
                    if (mobileViewMode === 'pdf') setMobileViewMode('split');
                    handleSummarize('page');
                  }}
                  disabled={isSummarizing}
                  className={cn("min-w-[46px] h-9 px-1 rounded-xl inline-flex flex-col items-center justify-center gap-0.5 transition", isSummarizing ? "text-slate-300" : "text-fn-summary active:bg-amber-50")}
                >
                  <RefreshCcw className={cn("w-4 h-4", isSummarizing && "animate-spin")} />
                  <span className="text-[9.5px] font-semibold leading-none whitespace-nowrap">Tóm tắt</span>
                </button>
              ) : translationPanelMode === 'layout' ? (
                <button aria-label={`Dịch giữ định dạng trang ${currentPage}`} title={`Dịch giữ định dạng trang ${currentPage}`}
                  onClick={() => {
                    setShowTranslationPanel(true);
                    if (mobileViewMode === 'pdf') setMobileViewMode('split');
                    setLayoutBulkRequest({ id: Date.now(), docKey: layoutDocKey, pages: [currentPage], force: true });
                  }}
                  disabled={layoutBulkState.running}
                  className={cn("min-w-[46px] h-9 px-1 rounded-xl inline-flex flex-col items-center justify-center gap-0.5 transition", layoutBulkState.running ? "text-slate-300" : "text-fn-layout active:bg-emerald-50")}
                >
                  <RefreshCcw className={cn("w-4 h-4", layoutBulkState.running && "animate-spin")} />
                  <span className="text-[9.5px] font-semibold leading-none whitespace-nowrap">Trang này</span>
                </button>
              ) : (
                <button aria-label="Dịch lại trang này" title="Dịch lại trang này"
                  onClick={() => translateCurrentPage(currentPage, true)}
                  disabled={isTranslating}
                  className={cn(
                    "min-w-[46px] h-9 px-1 rounded-xl inline-flex flex-col items-center justify-center gap-0.5 transition",
                    isTranslating
                      ? "text-slate-300"
                      : "text-indigo-600 active:bg-indigo-50"
                  )}
                >
                  <RefreshCcw className={cn("w-4 h-4", isTranslating && "animate-spin")} />
                  <span className="text-[9.5px] font-semibold leading-none whitespace-nowrap">Trang này</span>
                </button>
              )}

            </div>
          </div>
        </div>
      )}

      {/* Folder Selection Modal for Late Upload */}
      <AnimatePresence>
        {showFolderSelectModal && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowFolderSelectModal(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[80dvh]"
            >
              <div className="p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="bg-amber-100 p-2 rounded-xl">
                    <Folder className="text-amber-600 w-5 h-5" />
                  </div>
                  <h3 className="text-xl font-display font-semibold text-slate-800">Lưu lên Google Drive: chọn thư mục</h3>
                </div>
                <button aria-label="Đóng" 
                  onClick={() => setShowFolderSelectModal(false)}
                  className="p-2 hover:bg-slate-100 rounded-full transition-colors"
                >
                  <X className="w-5 h-5 text-slate-400" />
                </button>
              </div>
              
              <div className="flex-1 overflow-y-auto p-4 space-y-2 no-scrollbar">
                <p className="text-xs font-medium text-slate-400 px-2 mb-2">Thư mục hiện có</p>
                
                <button 
                  onClick={() => startUpload(getOpenLocalFileForUpload(), null)}
                  className="w-full flex items-center gap-3 p-3 hover:bg-slate-50 rounded-2xl transition text-left group border border-transparent hover:border-slate-100"
                >
                  <div className="bg-slate-100 p-2 rounded-xl group-hover:bg-indigo-100 transition-colors">
                    <Home className="w-5 h-5 text-slate-500 group-hover:text-indigo-600" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-700">Root (Thư mục gốc)</p>
                    <p className="text-[10px] text-slate-400">Tải trực tiếp lên thư mục chính</p>
                  </div>
                </button>

                {allFolders.map(folder => (
                  <button 
                    key={folder.id}
                    onClick={() => startUpload(getOpenLocalFileForUpload(), folder.id)}
                    className="w-full flex items-center gap-3 p-3 hover:bg-slate-50 rounded-2xl transition text-left group border border-transparent hover:border-slate-100"
                  >
                    <div className="bg-amber-50 p-2 rounded-xl group-hover:bg-amber-100 transition-colors">
                      <Folder className="w-5 h-5 text-amber-600" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-700">{folder.name}</p>
                      <p className="text-[10px] text-slate-400">{getFolderPath(folder.id)}</p>
                    </div>
                  </button>
                ))}

                {allFolders.length === 0 && (
                  <div className="py-8 text-center">
                    <p className="text-sm text-slate-400">Chưa có thư mục nào. Bạn có thể tải lên Root.</p>
                  </div>
                )}
              </div>

              <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end">
                <button 
                  onClick={() => setShowFolderSelectModal(false)}
                  className="px-6 py-2 text-slate-500 text-sm font-semibold hover:bg-slate-100 rounded-xl transition-colors"
                >
                  Hủy bỏ
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Settings Modal */}
      <AnimatePresence>
        {showSettings && (
          <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center sm:p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowSettings(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 16 }}
              role="dialog" aria-modal="true" aria-labelledby="settings-title"
              className="relative bg-white w-full sm:max-w-3xl rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col h-[92dvh] sm:h-[min(88vh,720px)]"
            >
              {/* v11.20: cài đặt chia theo nhóm (trước là một cột dài) */}
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <Settings className="text-indigo-600 w-5 h-5" />
                  <h3 id="settings-title" className="text-base font-semibold text-slate-900">Cài đặt</h3>
                </div>
                <button aria-label="Đóng" onClick={() => setShowSettings(false)} className="p-2 -m-1 hover:bg-slate-100 rounded-full transition-colors">
                  <X className="w-5 h-5 text-slate-400" />
                </button>
              </div>
              <div className="flex-1 min-h-0 flex flex-col md:flex-row">
                <nav role="tablist" aria-label="Nhóm cài đặt" className="shrink-0 md:w-52 bg-slate-50 border-b md:border-b-0 md:border-r border-slate-200 p-1.5 md:p-2 grid grid-flow-col auto-cols-fr md:flex md:flex-col gap-1">
                  {([
                    { id: 'translate', label: 'Dịch', icon: Languages },
                    { id: 'glossary', label: 'Thuật ngữ', icon: BookOpen },
                    { id: 'display', label: 'Hiển thị', icon: ALargeSmall },
                    ...(pdfDoc ? [{ id: 'document', label: 'Tài liệu đang mở', short: 'Tài liệu', icon: FileText }] : []),
                    { id: 'account', label: 'Tài khoản', icon: UserIcon },
                  ] as const).map(t => (
                    <button key={t.id} type="button" role="tab" aria-selected={settingsTab === t.id}
                      onClick={() => setSettingsTab(t.id as typeof settingsTabRaw)}
                      className={cn("min-w-0 flex flex-col md:flex-row items-center gap-0.5 md:gap-2 h-14 md:h-10 px-1 md:px-3 rounded-xl font-medium transition-colors md:text-left",
                        settingsTab === t.id ? "bg-white text-indigo-700 shadow-sm border border-slate-200" : "text-slate-600 hover:bg-white/70 hover:text-slate-900 border border-transparent")}>
                      <t.icon className="w-5 h-5 md:w-4 md:h-4 shrink-0" />
                      <span className="text-[11px] leading-tight truncate max-w-full md:hidden">{('short' in t && t.short) || t.label}</span>
                      <span className="hidden md:inline text-[13px] whitespace-nowrap">{t.label}</span>
                    </button>
                  ))}
                </nav>
                <div role="tabpanel" className="flex-1 min-w-0 overflow-y-auto p-5 sm:p-6 space-y-6">
                {settingsTab === 'translate' && (<>
                <section className="space-y-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">Cách dịch</h4>
                    <p className="text-xs text-slate-500 mt-0.5">Áp dụng cho các trang dịch mới</p>
                  </div>
<div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><Cpu className="w-4 h-4" /></span>
                      <label className="text-[13px] font-medium text-slate-800">
                        Chế độ dịch mặc định
                      </label>
                    </div>
                    <select 
                      value={selectedEngine}
                      onChange={(e) => setSelectedEngine(e.target.value as TranslationEngine)}
                      className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-[10px] font-semibold text-slate-700 focus:ring-2 focus:ring-indigo-500 outline-none"
                    >
                      <option value="gemini-2.5-flash-lite">Cơ bản</option>
                      <option value="gemini-3.6-flash">Chuyên sâu</option>
                    </select>
                  </div>
                </div>

                
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0"><Zap className="w-4 h-4" /></span>
                      <label className="text-[13px] font-medium text-slate-800">
                        Tự động dịch các trang kế tiếp
                      </label>
                    </div>
                    <button 
                      type="button"
                      role="switch" aria-checked={autoTranslate} aria-label="Tự động dịch các trang kế tiếp"
                      onClick={toggleAutoTranslate}
                      className={cn(
                        "relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none cursor-pointer",
                        autoTranslate ? "bg-emerald-500" : "bg-slate-200"
                      )}
                    >
                      <span className={cn(
                        "inline-block h-4 w-4 transform rounded-full bg-white transition-transform",
                        autoTranslate ? "translate-x-6" : "translate-x-1"
                      )} />
                    </button>
                  </div>

                  {autoTranslate && (
                    <div className="space-y-3 animate-in fade-in slide-in-from-top-2">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-semibold text-slate-500">
                          Số trang dịch trước (Buffer)
                        </label>
                        <span className="text-xs font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md">
                          {autoTranslateLookAhead} trang
                        </span>
                      </div>
                      <input 
                        type="range"
                        min="0"
                        max="20"
                        step="1"
                        value={autoTranslateLookAhead}
                        onChange={(e) => setAutoTranslateLookAhead(parseInt(e.target.value))}
                        className="w-full h-1.5 bg-slate-100 rounded-lg appearance-none cursor-pointer accent-indigo-600"
                      />
                      <p className="text-[10px] text-slate-400 italic">
                        * Tự động dịch trước các trang tiếp theo để trải nghiệm đọc mượt mà hơn.
                      </p>
                    </div>
                  )}
                    {/* v11.20: số luồng dịch cùng lúc (Level 1 trong giới hạn Quản trị đặt) */}
                    {(
                      <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-medium text-slate-800">Số luồng dịch cùng lúc</span>
                          <span className="text-[11px] text-slate-500 tabular-nums">tối đa {levelCaps.maxThreads}</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Số luồng dịch">
                          {threadChoices.map(n => (
                            <button key={n} type="button" role="radio" aria-checked={userThreads === n}
                              onClick={() => changeUserThreads(n)}
                              className={cn("h-8 min-w-[40px] px-2.5 rounded-lg text-xs font-medium border transition-colors tabular-nums",
                                userThreads === n ? "bg-indigo-600 border-indigo-600 text-white" : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50")}>
                              {n === 0 ? 'Tự động' : n}
                            </button>
                          ))}
                        </div>
                        <p className="text-[11px] text-slate-500 leading-snug">Nhiều luồng dịch nhanh hơn nhưng key miễn phí dễ báo hết lượt. "Tự động" chọn theo số key đang có.{effectiveUserLevel >= 4 ? ' Khi dùng Proxy Engine / key hệ thống, số luồng theo cấu hình Proxy Engine.' : ''}</p>
                      </div>
                    )}
<label className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/60 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={textFirst}
                      onChange={(e) => setTextFirst(e.target.checked)}
                      className="mt-0.5 accent-indigo-600"
                    />
                    <span className="text-[11px] leading-snug text-slate-600">
                      <span className="font-semibold text-slate-800 block">Dịch thường: ưu tiên lớp chữ (nhanh, ít token)</span>
                      Trang PDF có chữ thật được dựng sẵn cấu trúc (tiêu đề, danh sách nhiều cấp, thứ tự cột) rồi chỉ gửi chữ cho AI dịch, không gửi ảnh. Trang scan, trang có bảng hoặc nhiều nhãn hình tự động dùng cách đọc ảnh.
                    </span>
                  </label>

                  
                </section>
                <section className="space-y-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">API key dùng để dịch</h4>
                  </div>
{/* Key Group Selector for Auto-Translate */}
                  <div className="space-y-2 bg-slate-50 p-3 rounded-2xl border border-slate-100">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5">
                        <Folder className="w-3.5 h-3.5 text-indigo-500" />
                        API Key dùng để dịch:
                      </span>
                      {hasValidKeysForFolder(activeKeyFolder) ? (
                        <span className="text-[10px] font-semibold text-emerald-600 bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 rounded-full flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                          Key sẵn sàng
                        </span>
                      ) : (
                        <span className="text-[10px] font-semibold text-amber-600 bg-amber-50 border border-amber-200/60 px-2 py-0.5 rounded-full flex items-center gap-1">
                          <AlertCircle className="w-3 h-3" />
                          Chưa có Key
                        </span>
                      )}
                    </div>

                    {renderActiveKeyInfo()}

                    {!hasValidKeysForFolder(activeKeyFolder) && (
                      <p className="text-[10px] text-amber-600 font-medium pt-1 flex items-center gap-1">
                        {effectiveUserLevel < 4
                          ? 'Chưa có Key Google Gemini miễn phí. Mở Kho API Key để thêm key.'
                          : 'Chưa có API Key khả dụng. Mở Kho API Key để thêm key hoặc kiểm tra Key hệ thống.'}
                      </p>
                    )}
                  </div>

                  
                </section>
                </>)}
                {settingsTab === 'glossary' && (<>
                <section className="space-y-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">Bảng thuật ngữ</h4>
                    <p className="text-xs text-slate-500 mt-0.5">Dùng cho mọi tài liệu</p>
                  </div>
                  <GlossaryEditor showToast={showToast} />

                </section>
                <section className="space-y-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">Thuật ngữ của tài liệu đang mở</h4>
                  </div>
{/* v11.4: bảng thuật ngữ riêng của tài liệu đang mở */}
                    <div>
                      <div className="text-[11px] font-semibold text-slate-800">Thuật ngữ riêng của tài liệu này</div>
                      <p className="text-[10px] text-slate-500 leading-snug mt-1">
                        AI đọc lớp chữ cả sách (trên máy), lấy các cụm lặp lại và cho cách dịch chuẩn một lần (khoảng 1 lượt gọi AI). Mọi trang sau dùng đúng các cách dịch này, cả dịch thường lẫn giữ định dạng. Bảng chung ở trên luôn được ưu tiên. Lưu trên máy này.
                      </p>
                      {!pdfDoc ? (
                        <p className="text-[10px] text-slate-400 mt-2">Mở một tài liệu PDF để xem / lập bảng.</p>
                      ) : (
                        <>
                          <textarea
                            key={glossaryDocKey}
                            id="meditrans-doc-glossary"
                            value={docGlossaryText}
                            onChange={e => setDocGlossaryTextState(e.target.value)}
                            rows={8}
                            spellCheck={false}
                            placeholder="Chưa có. Bấm 'Lập tự động bằng AI' hoặc nhập: thuật ngữ tiếng Anh = tiếng Việt"
                            className="mt-2 w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-[11px] font-mono leading-snug outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                          <div className="flex flex-wrap gap-2 mt-2 items-center">
                            <button
                              type="button"
                              disabled={!!docGlossaryBusy}
                              onClick={() => { buildDocGlossary(true); }}
                              className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-[10px] font-semibold hover:bg-emerald-700 disabled:opacity-50"
                            >{docGlossaryBusy ? 'Đang lập…' : (docGlossaryText.trim() ? 'Bổ sung tự động bằng AI' : 'Lập tự động bằng AI')}</button>
                            <button
                              type="button"
                              onClick={() => { setDocGlossaryText(glossaryDocKey, docGlossaryText); showToast('Đã lưu thuật ngữ của tài liệu.', 'success'); }}
                              className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-[10px] font-semibold hover:bg-indigo-700"
                            >Lưu</button>
                            <button
                              type="button"
                              onClick={() => { setDocGlossaryText(glossaryDocKey, ''); setDocGlossaryTextState(''); showToast('Đã xoá thuật ngữ riêng của tài liệu.', 'info'); }}
                              className="px-3 py-1.5 bg-white border border-slate-200 text-slate-600 rounded-lg text-[10px] font-semibold hover:bg-slate-100"
                            >Xoá</button>
                            {docGlossaryBusy && <span className="text-[10px] text-emerald-700">{docGlossaryBusy}</span>}
                          </div>
                          {docGlossaryPending.trim() && (
                            <div className="mt-2 p-2.5 bg-amber-50 border border-amber-200 rounded-lg">
                              <div className="text-[10px] font-semibold text-amber-800">Bảng thuật ngữ AI đề xuất đang chờ duyệt — chưa áp dụng cho bản dịch:</div>
                              <textarea value={docGlossaryPending} onChange={e => setDocGlossaryPending(e.target.value)} rows={6} spellCheck={false} className="mt-1.5 w-full px-2 py-1.5 bg-white border border-amber-200 rounded-lg text-[11px] font-mono leading-snug outline-none focus:ring-2 focus:ring-amber-400" />
                              <div className="flex gap-2 mt-1.5">
                                <button type="button" onClick={() => {
                                  const prevT = (getDocGlossaryText(glossaryDocKey) || '').trim();
                                  const merged = prevT ? `${prevT}\n${docGlossaryPending.trim()}` : docGlossaryPending.trim();
                                  setDocGlossaryText(glossaryDocKey, merged);
                                  setDocGlossaryTextState(merged);
                                  setDocGlossaryPending('');
                                  try { localStorage.removeItem('mediTrans_docGlossaryPending_' + glossaryDocKey); } catch { /* ignore */ }
                                  showToast('Đã duyệt và áp dụng bảng thuật ngữ của tài liệu.', 'success');
                                }} className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-[10px] font-semibold hover:bg-amber-700">Duyệt & dùng</button>
                                <button type="button" onClick={() => { setDocGlossaryPending(''); try { localStorage.removeItem('mediTrans_docGlossaryPending_' + glossaryDocKey); } catch { /* ignore */ } showToast('Đã bỏ dự thảo thuật ngữ.', 'info'); }} className="px-3 py-1.5 bg-white border border-amber-200 text-amber-700 rounded-lg text-[10px] font-semibold hover:bg-amber-50">Bỏ qua</button>
                              </div>
                            </div>
                          )}
                          <label className="flex items-center gap-2 mt-2 text-[10px] text-slate-600 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={autoDocGlossary}
                              onChange={e => { setAutoDocGlossary(e.target.checked); localStorage.setItem('mediTrans_autoDocGlossary', String(e.target.checked)); }}
                            />
                            Tự lập khi bấm "Dịch toàn bộ" (nếu tài liệu chưa có bảng)
                          </label>
                        </>
                      )}
                    </div>

                    
                </section>
                </>)}
                {settingsTab === 'display' && (<>
                <section className="space-y-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">Hiển thị bản dịch</h4>
                  </div>
<div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0"><ALargeSmall className="w-4 h-4" /></span>
                      <label className="text-[13px] font-medium text-slate-800">
                        Cỡ chữ bản dịch
                      </label>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-[10px] font-semibold text-slate-400">{fontSize}px</span>
                      <input 
                        type="range" 
                        min="10" 
                        max="24" 
                        step="1"
                        value={fontSize}
                        onChange={(e) => setFontSize(Number(e.target.value))}
                        className="w-24 h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-indigo-600"
                      />
                    </div>
                  </div>
                </div>

                {/* v11.4: kiểu đặt dấu thanh */}
                    <div>
                      <div className="text-[11px] font-semibold text-slate-800">Kiểu đặt dấu thanh</div>
                      <select
                        value={viToneStyle}
                        onChange={e => { const v = e.target.value as ViToneStyle; setViToneStyle(v); setViToneStyleState(v); }}
                        className="mt-2 w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] outline-none focus:ring-2 focus:ring-indigo-500"
                      >
                        <option value="new">Kiểu mới: hóa, thùy, khỏe, thủy (mặc định)</option>
                        <option value="old">Kiểu cũ: hoá, thuỳ, khoẻ, thuỷ</option>
                        <option value="off">Giữ nguyên như AI trả về</option>
                      </select>
                      <p className="text-[10px] text-slate-500 leading-snug mt-1">Áp dụng cho bản dịch mới và khi dựng lại trang giữ định dạng đã lưu (không tốn token).</p>
                    </div>
                  
                </section>
                </>)}
                {settingsTab === 'document' && pdfDoc && (<>
                <section className="space-y-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">Dịch toàn bộ tài liệu</h4>
                    <p className="text-xs text-slate-500 mt-0.5">{numPages} trang</p>
                  </div>
{/* Bulk Translation Button with Confirmation */}
                {pdfDoc && (
                  <div>
                    {layoutBulkState.running && (
                      <div className="mb-3 p-3 rounded-xl bg-emerald-50 border border-emerald-100 text-[10px] text-emerald-800 font-semibold flex items-center gap-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Đang dịch giữ định dạng: {layoutBulkState.done}/{layoutBulkState.total} trang (xem ở tab "Giữ định dạng")
                      </div>
                    )}
                    {showBulkConfirm && !isBulkTranslating ? (
                      <div className="space-y-3 animate-in zoom-in-95 duration-200">
                        <div className="bg-amber-50 border border-amber-100 p-3 rounded-xl">
                          <p className="text-[10px] font-semibold text-amber-900 leading-relaxed">
                            Xác nhận dịch toàn bộ {numPages} trang? 
                            <span className="block font-normal mt-1 text-amber-700">Hành động này sẽ tiêu tốn hạn mức API của bạn.</span>
                          </p>
                        </div>
                        <div className="flex flex-col gap-2">
                          <button
                            onClick={() => {
                              setShowBulkConfirm(false);
                              startBulkTranslation(selectedEngine);
                              ensureDocGlossary(); // chạy nền, không chặn khởi động dịch
                            }}
                            className="w-full py-2.5 bg-indigo-50 text-indigo-600 rounded-xl text-[10px] font-semibold hover:bg-indigo-100 border border-indigo-100 shadow-sm transition active:scale-[0.98] flex items-center justify-center gap-2"
                          >
                            <Zap className="w-3.5 h-3.5" />
                            Dịch toàn bộ (Cơ bản)
                          </button>
                          <button
                            onClick={() => {
                              setShowBulkConfirm(false);
                              startBulkTranslation('gemini-3.6-flash');
                              ensureDocGlossary(); // chạy nền, không chặn khởi động dịch
                            }}
                            className="w-full py-3 bg-indigo-600 text-white rounded-xl text-xs font-semibold hover:bg-indigo-700 shadow-lg transition active:scale-[0.98] flex items-center justify-center gap-2"
                          >
                            <Sparkles className="w-4 h-4" />
                            Dịch chuyên sâu
                          </button>
                          <button
                            onClick={() => {
                              if (effectiveUserLevel < 2) {
                                const q = canTranslatePages('layout', 1, user?.uid, effectiveUserLevel);
                                if (!q.allowed) {
                                  showToast(q.message || `Tài khoản Level 1 đã đạt giới hạn dịch giữ định dạng (${capsFor(1).dailyLayoutPages} trang/ngày). Hạn mức sẽ được làm mới vào 0h ngày mai.`, 'error');
                                  return;
                                }
                              }
                              setShowBulkConfirm(false);
                              setShowSettings(false);
                              setTranslationPanelMode('layout');
                              setShowTranslationPanel(true);
                              if (mobileViewMode === 'pdf') setMobileViewMode('split');
                              setLayoutBulkRequest({ id: Date.now(), docKey: layoutDocKey, pages: Array.from({ length: numPages }, (_, i) => i + 1) });
                              ensureDocGlossary(); // chạy nền, không chặn khởi động dịch
                            }}
                            className="w-full py-3 bg-emerald-600 text-white rounded-xl text-xs font-semibold hover:bg-emerald-700 shadow-lg transition active:scale-[0.98] flex items-center justify-center gap-2"
                            title="Dịch toàn bộ tài liệu, giữ nguyên bố cục trang gốc (xuất PDF dạng ảnh)"
                          >
                            <LayoutTemplate className="w-4 h-4" />
                            Dịch toàn bộ giữ định dạng
                          </button>
                          <p className="text-[10px] text-slate-400 leading-snug px-1">
                            Giữ định dạng: trang đã dịch trước đó (kể cả trên máy khác) được dựng lại, không tốn token; trang scan được nhận dạng chữ (OCR) rồi dịch. Theo dõi tiến độ và xuất PDF ở tab "Giữ định dạng".
                          </p>
                          <button
                            onClick={() => setShowBulkConfirm(false)}
                            className="w-full py-2.5 bg-slate-100 text-slate-500 rounded-xl text-[10px] font-semibold hover:bg-slate-200 transition"
                          >
                            Hủy
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        onClick={() => {
                          if (isBulkTranslating) {
                            startBulkTranslation(); // This handles stopping
                          } else {
                            setShowBulkConfirm(true);
                          }
                        }}
                        disabled={!pdfDoc}
                        className={cn(
                          "w-full py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition font-semibold text-xs  ",
                          bulkTranslateStatus === 'translating' 
                            ? "bg-amber-100 text-amber-700 border border-amber-200" 
                            : bulkTranslateStatus === 'completed'
                            ? "bg-emerald-100 text-emerald-700 border border-emerald-200"
                            : bulkTranslateStatus === 'failed'
                            ? "bg-rose-100 text-rose-700 border border-rose-200"
                            : "bg-indigo-600 text-white shadow-lg  hover:bg-indigo-700 hover:-translate-y-0.5 active:translate-y-0"
                        )}
                      >
                        {bulkTranslateStatus === 'translating' ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            Dừng dịch (Stop)
                          </>
                        ) : bulkTranslateStatus === 'completed' ? (
                          <>
                            <CheckCircle2 className="w-4 h-4" />
                            Đã dịch xong
                          </>
                        ) : bulkTranslateStatus === 'failed' ? (
                          <>
                            <AlertTriangle className="w-4 h-4" />
                            Lỗi/Hết Key
                          </>
                        ) : (
                          <>
                            <Zap className="w-4 h-4" />
                            Dịch toàn bộ tài liệu
                          </>
                        )}
                      </button>
                    )}
                    
                    {bulkTranslateStatus !== 'idle' && (
                      <div className="mt-3 space-y-1.5 px-1 animate-in fade-in slide-in-from-top-2">
                        <div className="flex justify-between items-center text-[10px] font-semibold text-slate-500">
                          <span>
                            {bulkTranslateStatus === 'translating' ? 'Tiến độ dịch thuật' : 
                             bulkTranslateStatus === 'completed' ? 'Hoàn tất dịch thuật' : 'Hết hạn mức API'}
                          </span>
                          <span className={cn(
                            bulkTranslateStatus === 'completed' ? 'text-emerald-600' :
                            bulkTranslateStatus === 'failed' ? 'text-rose-600' :
                            'text-indigo-600'
                          )}>{bulkTranslateProgress}%</span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div 
                            className={cn(
                              "h-full transition duration-300 rounded-full",
                              bulkTranslateStatus === 'completed' ? 'bg-emerald-500' :
                              bulkTranslateStatus === 'failed' ? 'bg-rose-500' :
                              'bg-indigo-600'
                            )}
                            style={{ width: `${bulkTranslateProgress}%` }}
                          />
                        </div>
                        <p className="text-[10px] text-slate-400 text-center italic">
                          {bulkTranslateStatus === 'translating' 
                            ? `Đang sử dụng pool keys (${userKeys.length} keys) để dịch song song...`
                            : bulkTranslateStatus === 'completed'
                            ? "Tất cả các trang đã được dịch thành công."
                            : "Đã dừng dịch do hết API Key khả dụng."}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                
                </section>
                </>)}
                {settingsTab === 'account' && (<>
                <section className="space-y-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">Tài khoản</h4>
                  </div>

                {/* v19.4: tên / Level co lại (truncate), nút không xuống dòng; điện thoại hẹp thì nút chỉ còn biểu tượng */}
                <div className="flex items-center justify-between gap-3 p-3 sm:p-4 bg-slate-50 rounded-2xl border border-slate-100">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-10 h-10 shrink-0 bg-indigo-100 rounded-xl flex items-center justify-center overflow-hidden">
                      {user ? (
                        user.photoURL ? (
                          <img 
                            src={user.photoURL} 
                            alt="Ảnh đại diện" 
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <span className="text-indigo-700 text-sm font-medium">{(user.displayName || user.email || 'M').trim().charAt(0).toUpperCase()}</span>
                        )
                      ) : (
                        <UserIcon className="w-5 h-5 text-indigo-600" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-800 truncate" title={user?.email || ''}>{user ? (user.displayName || user.email) : 'Khách'}</p>
                      <p className="text-xs text-slate-500 truncate">{user ? `Level ${effectiveUserLevel} · ${levelName(effectiveUserLevel)}` : 'Đăng nhập để lưu Key'}</p>
                    </div>
                  </div>
                  {user ? (
                    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                      {isStaff && (
                        <button 
                          onClick={() => {
                            setShowSettings(false);
                            setShowAdminPanel(true);
                            fetchAllUsers();
                          }}
                          aria-label="Mở trang Quản trị" title="Quản trị"
                          className="h-9 px-3 inline-flex items-center gap-1.5 whitespace-nowrap bg-amber-100 text-amber-800 rounded-xl text-xs font-semibold hover:bg-amber-200 transition cursor-pointer"
                        >
                          <Shield className="w-3.5 h-3.5" /><span>Quản trị</span>
                        </button>
                      )}
                      <button aria-label="Đăng xuất" 
                        onClick={handleLogout}
                        className="h-9 w-9 min-[400px]:w-auto min-[400px]:px-3 justify-center whitespace-nowrap text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200/60 rounded-xl transition text-xs font-semibold flex items-center gap-1.5 active:scale-[0.98] cursor-pointer"
                        title="Đăng xuất"
                      >
                        <LogOut className="w-4 h-4 min-[400px]:w-3.5 min-[400px]:h-3.5" />
                        <span className="hidden min-[400px]:inline">Đăng xuất</span>
                      </button>
                    </div>
                  ) : (
                    <button 
                      onClick={() => {
                        setShowSettings(false);
                        setShowAuthModal(true);
                      }}
                      className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-semibold hover:bg-indigo-700 transition shadow-md"
                    >
                      Đăng nhập
                    </button>
                  )}
                </div>

                
                </section>
{effectiveUserLevel < 2 && (
                  <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0"><Gauge className="w-4 h-4" /></span>
                        <span className="text-[13px] font-medium text-slate-800 whitespace-nowrap">Hạn mức hôm nay (Level 1)</span>
                      </div>
                      <span className="text-[11px] text-slate-500 whitespace-nowrap">Trang · đặt lại lúc 0:00</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {([
                        { label: 'Dịch thường', left: dailyQuota.normalRemaining, total: dailyQuota.normalLimit, bar: 'bg-indigo-600', text: 'text-indigo-700' },
                        { label: 'Giữ định dạng', left: dailyQuota.layoutRemaining, total: dailyQuota.layoutLimit, bar: 'bg-teal-600', text: 'text-teal-700' },
                        { label: 'Tóm tắt', left: dailyQuota.summaryRemaining, total: dailyQuota.summaryLimit, bar: 'bg-amber-500', text: 'text-amber-700' },
                      ]).map(q => (
                        <div key={q.label} className="rounded-xl border border-slate-200 p-2.5 space-y-2">
                          <div className="text-[11px] text-slate-500 truncate">{q.label}</div>
                          <div className={`text-[15px] font-medium tabular-nums ${q.text}`}>{q.left}<span className="text-slate-400 text-[11px] font-normal"> / {q.total}</span></div>
                          <div className="h-1 rounded-full bg-slate-100 overflow-hidden">
                            <div className={`h-full rounded-full ${q.bar}`} style={{ width: `${Math.max(0, Math.min(100, q.total > 0 ? (Number(q.left) / q.total) * 100 : 0))}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {user && effectiveUserLevel < 5 && (
                  <div className={cn(
                    "rounded-2xl border p-4 space-y-2.5",
                    hasCloudStorage ? "border-emerald-200 bg-emerald-50/50" : "border-sky-200 bg-sky-50/60"
                  )}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-semibold text-slate-800 flex items-center gap-1.5">
                        <Cloud className={cn("w-4 h-4", hasCloudStorage ? "text-emerald-600" : "text-sky-600")} />
                        Lưu trữ bản dịch online
                      </span>
                      {hasCloudStorage ? (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                          Đang bật · {formatLevelExpiration(currentUserProfile?.cloudStorageExpiresAt).text}
                        </span>
                      ) : (
                        <span className="text-[12px] tabular-nums font-semibold text-sky-800">
                          {cloudKeys?.length ?? 0} / {capsFor(1).cloudSavePages} trang dùng thử
                        </span>
                      )}
                    </div>
                    {!hasCloudStorage && (
                      <div className="h-1.5 rounded-full bg-sky-100 overflow-hidden">
                        <div className="h-full rounded-full bg-sky-600" style={{ width: `${Math.min(100, capsFor(1).cloudSavePages > 0 ? ((cloudKeys?.length ?? 0) / capsFor(1).cloudSavePages) * 100 : 100)}%` }} />
                      </div>
                    )}
                    <p className="text-[11px] text-slate-600 leading-snug">
                      {hasCloudStorage
                        ? 'Tài khoản đã kích hoạt gói Lưu trữ bản dịch. Toàn bộ bản dịch, trang giữ định dạng và tóm tắt được đồng bộ vào tài khoản để mở lại trên mọi thiết bị.'
                        : `Lưu trữ bản dịch là chức năng thu phí riêng (1 tháng dùng thử ${effectivePricing(appSettings).storage.m1.toLocaleString('vi-VN')}đ, sau đó từ ${effectivePricing(appSettings).storage.m3.toLocaleString('vi-VN')}đ cho 3 tháng). Khi chưa bật, tài khoản dùng thử tối đa ${capsFor(1).cloudSavePages} trang online; các trang khác chỉ lưu trên máy đang dùng.`}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setShowSettings(false);
                        setShowUpgradeModal(true);
                      }}
                      className="w-full py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition cursor-pointer shadow-sm"
                    >
                      {hasCloudStorage ? 'Xem bảng giá & Gia hạn lưu trữ' : 'Nâng cấp / Bật Lưu trữ bản dịch'}
                    </button>
                  </div>
                )}

                                </>)}
                </div>
              </div>
              <div className="px-5 py-3 border-t border-slate-200 bg-white flex justify-end shrink-0">
                <button onClick={() => setShowSettings(false)} className="h-10 px-6 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors">
                  Xong
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      {/* API Keys Modal */}
      <AnimatePresence>
        {showApiSettings && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowApiSettings(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]"
            >
              <div className="p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="bg-indigo-100 p-2 rounded-xl">
                    <Key className="text-indigo-600 w-5 h-5" />
                  </div>
                  <h3 className="text-xl font-display font-semibold text-slate-800">Quản lý API Keys</h3>
                </div>
                <button aria-label="Đóng" 
                  onClick={() => setShowApiSettings(false)}
                  className="p-2 hover:bg-slate-100 rounded-full transition-colors"
                >
                  <X className="w-5 h-5 text-slate-400" />
                </button>
              </div>
              
              <div className="flex-1 overflow-y-auto overscroll-contain p-6 space-y-6 no-scrollbar">
                {/* Button to open dedicated Proxy Engine Modal (Level 4+ Chuyên gia & Admin) */}
                {user && effectiveUserLevel >= 4 && (
                  <div className="bg-sky-50 border border-sky-100 rounded-2xl p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="bg-white text-sky-600 border border-sky-100 p-2.5 rounded-xl shrink-0">
                        <Globe className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="text-xs font-semibold text-slate-800">Cấu hình Proxy Engine</h4>
                        <p className="text-[11px] text-slate-500 leading-tight">Model theo chức năng, số luồng (Level 4+)</p>
                      </div>
                    </div>
                    <button 
                      type="button"
                      onClick={() => setShowProxyModal(true)}
                      className="px-3 py-2 bg-white hover:bg-sky-50 text-sky-700 border border-sky-200 rounded-xl text-xs font-semibold shadow-sm flex items-center gap-1.5 transition shrink-0 active:scale-[0.98] cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5" /> Mở cửa sổ cấu hình
                    </button>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="block text-xs font-semibold text-slate-400">
                      {effectiveUserLevel < 4
                        ? 'Key Google Gemini miễn phí'
                        : 'API Keys (Gemini Free & Đa Hệ Thống AI)'}
                    </label>
                    {rotatingKeyCount > 1 && (
                      <div className="flex items-center gap-1.5 px-2 py-0.5 bg-emerald-50 text-emerald-600 rounded-full border border-emerald-100">
                        <RefreshCcw className="w-2.5 h-2.5" />
                        <span className="text-[10px] font-semibold">Luân phiên: BẬT ({rotatingKeyCount})</span>
                      </div>
                    )}
                  </div>
                </div>
                
                {/* Key Vault Section */}
                <div className="pt-2">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><ShieldCheck className="w-4 h-4" /></span>
                      <label className="text-[13px] font-medium text-slate-800">
                        Kho lưu trữ Key (Vault)
                      </label>
                    </div>
                    {user && (
                      <div className="flex items-center gap-2">
                        <button aria-label="Kiểm tra tất cả Key" 
                          onClick={() => performKeyCheck(false)}
                          disabled={isCheckingKeys}
                          className="p-1.5 hover:bg-indigo-50 text-indigo-600 rounded-lg transition active:scale-[0.98] disabled:opacity-50"
                          title="Kiểm tra tất cả Key"
                        >
                          {isCheckingKeys ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCcw className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowKeyGuide(true)}
                          className="text-[10px] font-semibold text-emerald-700 hover:text-emerald-800 flex items-center gap-1 bg-emerald-50 px-2 py-1 rounded-md"
                          title="Hướng dẫn lấy key Gemini miễn phí"
                        >
                          <Info className="w-3 h-3" /> Hướng dẫn thêm key
                        </button>
                        <button 
                          onClick={() => setIsAddingKey(!isAddingKey)}
                          className="text-[10px] font-semibold text-indigo-600 hover:text-indigo-700 flex items-center gap-1 bg-indigo-50 px-2 py-1 rounded-md"
                        >
                          <Plus className="w-3 h-3" /> Thêm Key mới
                        </button>
                      </div>
                    )}
                  </div>
                  {user && (
                    // v13: giới thiệu gói Hỗ trợ lấy key ngay trong Quản lý API Keys
                    <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[12px] text-amber-900 leading-relaxed flex-1 min-w-[200px]"><b>Thấy tự lấy key khó quá?</b> Dùng gói Hỗ trợ lấy key: MedTran cấp sẵn 1 key, dùng ngay ở mọi Level, thanh toán riêng.</p>
                      <button type="button" onClick={openKeySupport} className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"><Key className="w-3.5 h-3.5" />Hỗ trợ lấy key</button>
                    </div>
                  )}

                  {!user ? (
                    <div className="bg-slate-50 rounded-2xl p-6 text-center border border-dashed border-slate-200">
                      <ShieldCheck className="w-8 h-8 text-slate-300 mx-auto mb-3" />
                      <p className="text-xs font-semibold text-slate-500 mb-4">Đăng nhập để lưu trữ nhiều API Key và tự động chuyển đổi khi hết hạn mức.</p>
                      <button 
                        onClick={() => setShowAuthModal(true)}
                        className="bg-indigo-600 text-white px-6 py-2 rounded-full text-xs font-semibold hover:bg-indigo-700 transition shadow-lg"
                      >
                        Đăng nhập ngay
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {/* Level / Key Scope Banner */}
                      <div className="bg-sky-50/80 border border-sky-200/80 rounded-xl p-2.5 flex items-center justify-between text-[11px] text-sky-900 shadow-sm flex-wrap gap-2">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-sky-600 shrink-0" />
                          <span>
                            {effectiveUserLevel < 2 ? (
                              <>
                                <strong>Level 1 · Thành viên:</strong> dùng <strong>1 key Google Gemini miễn phí</strong> (<span className="font-mono">AIza…</span>), cố định <strong>{levelCaps.maxThreads} luồng</strong> dịch, lưu online dùng thử tối đa <strong>{capsFor(1).cloudSavePages} trang</strong>.{' '}
                                <span className="font-semibold text-sky-950">
                                  Hôm nay còn {dailyQuota.normalRemaining}/{dailyQuota.normalLimit} trang dịch thường · {dailyQuota.layoutRemaining}/{dailyQuota.layoutLimit} trang giữ định dạng · {dailyQuota.summaryRemaining}/{dailyQuota.summaryLimit} trang tóm tắt (đặt lại lúc 00:00).
                                </span>
                              </>
                            ) : effectiveUserLevel === 2 ? (
                              <>
                                <strong>Level 2 · Gói Cơ bản (1 Key):</strong> thêm tối đa <strong>1 key Google Gemini miễn phí</strong> (giống Level 1), <strong>không giới hạn lượt dịch mỗi ngày từ MedTran</strong> ({levelCaps.maxThreads} luồng). <span className="font-semibold text-amber-800">Lưu ý: sản lượng và tốc độ thực tế phụ thuộc vào hạn mức token miễn phí do Google cấp cho key Gemini đó.</span>
                              </>
                            ) : effectiveUserLevel === 3 ? (
                              <>
                                <strong>Level 3 · Gói Nâng cao (Nhiều Key Gemini):</strong> thêm <strong>nhiều key Google Gemini miễn phí</strong> &amp; thêm hàng loạt ({levelCaps.maxThreads} luồng), tự đảo key khi hết lượt, không giới hạn lượt từ MedTran. <span className="font-semibold text-amber-800">Lưu ý: tốc độ vẫn phụ thuộc hạn mức token miễn phí do Google cấp.</span>
                              </>
                            ) : (
                              <><strong>Level {effectiveUserLevel} · {levelName(effectiveUserLevel)}:</strong> dùng key của <strong>nhiều hệ thống AI</strong> (Gemini, ShopAIKey, OpenRouter, Coarena, OpenAI, DeepSeek, Groq, Together…), thêm hàng loạt, tự đảo key, Proxy Engine &amp; key hệ thống MedTran. Bấm vào một key để đặt làm key ưu tiên.</>
                            )}
                          </span>
                        </div>
                      </div>

                      {isAddingKey && effectiveUserLevel >= 3 && (
                        <div className="bg-violet-50/60 rounded-2xl p-4 border border-violet-100 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-violet-900">
                              {effectiveUserLevel === 3
                                ? 'Thêm nhiều key Google Gemini cùng lúc'
                                : 'Thêm nhiều key cùng lúc (tự nhận diện hệ thống)'}
                            </span>
                            <span className="text-[10px] text-violet-500">Tối đa 100 dòng</span>
                          </div>
                          <textarea
                            value={bulkKeysText}
                            onChange={(e) => setBulkKeysText(e.target.value)}
                            rows={4}
                            spellCheck={false}
                            autoComplete="off"
                            placeholder={effectiveUserLevel === 3
                              ? "Mỗi dòng một key Google Gemini, ví dụ:\nAIzaSy...\nKey phụ 2 | AIzaSy..."
                              : "Mỗi dòng một key, ví dụ:\nAIza...            (Gemini)\nsk-or-...          (OpenRouter)\ncoarena | sk-...   (chỉ rõ hệ thống)\nKey công ty | sk-... (đặt tên)"}
                            className="w-full px-3 py-2 bg-white border border-violet-100 rounded-xl text-[11px] font-mono outline-none focus:ring-2 focus:ring-violet-400 [-webkit-text-security:disc]"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[9.5px] text-violet-700">
                              {effectiveUserLevel === 3
                                ? 'Level 3 chỉ nhận key Google Gemini miễn phí; key được che và chỉ lưu trong kho của bạn.'
                                : 'Key được che khi nhập và chỉ lưu trong kho của bạn; không ai khác (kể cả quản trị) xem được.'}
                            </span>
                            <button
                              type="button"
                              onClick={handleBulkAddKeys}
                              disabled={isBulkAdding || !bulkKeysText.trim()}
                              className="shrink-0 px-3 py-1.5 bg-violet-600 text-white rounded-lg text-[10px] font-semibold hover:bg-violet-700 disabled:opacity-50 flex items-center gap-1"
                            >
                              {isBulkAdding ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />} Thêm hàng loạt
                            </button>
                          </div>
                        </div>
                      )}

                      {isAddingKey && (
                        <motion.div 
                          initial={{ opacity: 0, y: -10 }}
                          animate={{ opacity: 1, y: 0 }}
                          className="bg-indigo-50/50 rounded-2xl p-4 border border-indigo-100 mb-4"
                        >
                          <div className="mb-3">
                            <input 
                              type="text"
                              placeholder={effectiveUserLevel < 4 ? "Tên gợi nhớ (VD: Gemini Free 1)" : "Tên gợi nhớ (VD: OpenRouter 1 hoặc Gemini Free)"}
                              value={newKey.name}
                              onChange={(e) => setNewKey(prev => ({ ...prev, name: e.target.value }))}
                              className="w-full px-3 py-2 bg-white border border-indigo-100 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                            />
                          </div>
                          <div className="relative">
                            <input 
                              type={showApiKeys ? "text" : "password"}
                              placeholder={effectiveUserLevel < 4 ? "Dán API Key Google Gemini (hỗ trợ mọi tiền tố)" : "Dán API Key (Gemini, OpenRouter, Coarena, OpenAI…)"}
                              value={newKey.value}
                              onChange={(e) => {
                                const val = e.target.value;
                                // v12.21: gợi ý nhà cung cấp theo tiền tố key; người dùng vẫn đổi được ở ô "Nhà cung cấp"
                                const det = detectProviderFromKey(val);
                                const isGem = effectiveUserLevel < 4 || isKnownGeminiPrefix(val);
                                const guessed = isGem ? 'gemini' : (det.provider !== 'shopaikey' ? det.provider : '');
                                setNewKey(prev => {
                                  const provider = guessed || (prev.provider === 'gemini' && val.trim().startsWith('sk-') ? 'shopaikey' : prev.provider);
                                  return { ...prev, value: val, provider, engine: provider === 'gemini' ? 'gemini' : 'shopaikey' };
                                });
                              }}
                              className="w-full pl-3 pr-10 py-2 bg-white border border-indigo-100 rounded-xl text-xs mb-2 focus:ring-2 focus:ring-indigo-500 outline-none font-mono"
                            />
                            <button aria-label="Hiện/ẩn API key"
                              type="button"
                              onClick={() => setShowApiKeys(!showApiKeys)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-indigo-600 transition-colors mb-2"
                            >
                              {showApiKeys ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                          {effectiveUserLevel >= 4 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                              <label className="block">
                                <span className="text-[10px] font-semibold text-slate-500">Nhà cung cấp</span>
                                <select
                                  value={newKey.provider}
                                  onChange={(e) => { const provider = e.target.value; setNewKey(prev => ({ ...prev, provider, engine: provider === 'gemini' ? 'gemini' : 'shopaikey' })); setNewKeyTestResult(null); }}
                                  className="mt-1 w-full px-3 py-2 bg-white border border-indigo-100 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                                >
                                  <option value="gemini">Google Gemini (miễn phí)</option>
                                  {AI_PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.id === 'custom' ? 'Tuỳ chỉnh (nhập Base URL)' : p.name}</option>)}
                                </select>
                              </label>
                              {newKey.provider === 'custom' ? (
                                <label className="block">
                                  <span className="text-[10px] font-semibold text-slate-500">Base URL (tương thích OpenAI)</span>
                                  <input type="text" value={newKey.baseUrl} onChange={(e) => setNewKey(prev => ({ ...prev, baseUrl: e.target.value }))} placeholder="https://…/v1"
                                    className="mt-1 w-full px-3 py-2 bg-white border border-indigo-100 rounded-xl text-xs font-mono focus:ring-2 focus:ring-indigo-500 outline-none" />
                                </label>
                              ) : (
                                <p className="text-[10px] text-slate-500 self-end pb-1.5 leading-snug">
                                  {newKey.provider === 'gemini' ? <>Key Google AI Studio (AIza…). MedTran tự chọn model Gemini phù hợp.</> : <>Gọi tới <span className="font-mono">{AI_PROVIDERS.find(p => p.id === newKey.provider)?.baseUrl}</span>. Model Tự động: <span className="font-mono">{AUTO_MODELS[newKey.provider]?.normal || '—'}</span>.</>}
                                </p>
                              )}
                            </div>
                          )}
                          <div className="flex justify-between items-center gap-2">
                            <button
                              type="button"
                              onClick={handleTestNewKey}
                              disabled={!newKey.value.trim() || newKeyTestResult?.loading}
                              className="px-3 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded-lg text-[10px] font-semibold flex items-center gap-1.5 transition disabled:opacity-50"
                            >
                              {newKeyTestResult?.loading ? (
                                <>
                                  <Loader2 className="w-3 h-3 animate-spin" /> Đang dịch thử...
                                </>
                              ) : (
                                <>
                                  <Play className="w-3 h-3 text-sky-600" /> Dịch thử 1 đoạn
                                </>
                              )}
                            </button>
                            <div className="flex gap-2">
                              <button 
                                onClick={() => {
                                  setIsAddingKey(false);
                                  setNewKeyTestResult(null);
                                }}
                                className="px-3 py-1.5 text-[10px] font-semibold text-slate-500 hover:bg-slate-100 rounded-lg transition-colors"
                              >
                                Hủy
                              </button>
                              <button 
                                onClick={handleAddKey}
                                className="px-4 py-1.5 bg-indigo-600 text-white rounded-lg text-[10px] font-semibold hover:bg-indigo-700 transition shadow-md"
                              >
                                Lưu vào Vault
                              </button>
                            </div>
                          </div>
                          {newKeyTestResult && !newKeyTestResult.loading && (
                            <div className={cn(
                              "mt-3 p-2.5 rounded-xl text-[11px] leading-relaxed border font-sans",
                              newKeyTestResult.success ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-rose-50 border-rose-200 text-rose-800"
                            )}>
                              {newKeyTestResult.success ? (
                                <p className="flex items-start gap-1.5">
                                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                                  <span>
                                    <strong>Dịch thử thành công ({((newKeyTestResult.latencyMs || 0)/1000).toFixed(2)}s):</strong> "{newKeyTestResult.resultText}"
                                  </span>
                                </p>
                              ) : (
                                <p className="flex items-start gap-1.5">
                                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                                  <span>
                                    <strong>Lỗi:</strong> {newKeyTestResult.error}
                                  </span>
                                </p>
                              )}
                            </div>
                          )}
                        </motion.div>
                      )}

                      {trialEligible && systemPool.trial && systemPool.trial.left > 0 && !isAddingKey && (
                        // v12.22: đang dùng / đã dùng hết lượt dịch thử
                        <div className="mb-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2">
                          <p className="text-sm font-semibold text-emerald-900">
                            {systemPool.trial.left > 0
                              ? <>Bạn đang dịch thử miễn phí: còn <span className="tabular-nums">{systemPool.trial.left}/{systemPool.trial.total}</span> trang</>
                              : <>Bạn đã dùng hết {systemPool.trial.total} trang dịch thử</>}
                          </p>
                          <p className="text-[12px] text-emerald-900/90 leading-relaxed">
                            Thêm key Gemini miễn phí của bạn để dịch mỗi ngày {appSettings.level1Limits.dailyNormalPages} trang thường, {appSettings.level1Limits.dailyLayoutPages} trang giữ định dạng, {appSettings.level1Limits.dailySummaryPages} trang tóm tắt.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <button type="button" onClick={() => setShowKeyGuide(true)} className="h-9 px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5"><Info className="w-3.5 h-3.5" />Xem hướng dẫn có ảnh</button>
                            <button type="button" onClick={() => setIsAddingKey(true)} className="h-9 px-3 rounded-xl border border-emerald-300 bg-white text-emerald-800 text-xs font-semibold hover:bg-emerald-50">Tôi đã có key</button>
                          </div>
                        </div>
                      )}
                      <div className="space-y-2">
                        {userKeys.length === 0 ? (
                          effectiveUserLevel < 4 ? (
                            // v12.21.4: Level 1–3 chưa có key → chỉ dẫn rõ ràng thay vì một dòng chữ mờ
                            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
                              <p className="text-sm font-semibold text-emerald-900">{trialEligible && systemPool.trial && systemPool.trial.left <= 0 ? `Bạn đã dùng hết ${systemPool.trial.total} trang dịch thử` : 'Bạn chưa có key để dịch'}</p>
                              <ol className="text-[12px] text-emerald-900/90 space-y-1 list-decimal pl-4 leading-relaxed">
                                <li>Mở <b>aistudio.google.com/apikey</b>, đăng nhập Gmail.</li>
                                <li>Bấm <b>Create API key</b> rồi <b>Copy</b> key (bắt đầu bằng AIza…).</li>
                                <li>Quay lại đây, bấm <b>Thêm Key mới</b>, dán key, <b>Dịch thử</b> rồi <b>Lưu</b>.</li>
                              </ol>
                              <div className="flex flex-wrap gap-2">
                                <button type="button" onClick={() => setShowKeyGuide(true)} className="h-9 px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5"><Info className="w-3.5 h-3.5" />Xem hướng dẫn có ảnh</button>
                                <button type="button" onClick={() => setIsAddingKey(true)} className="h-9 px-3 rounded-xl border border-emerald-300 bg-white text-emerald-800 text-xs font-semibold hover:bg-emerald-50">Tôi đã có key</button>
                                {trialEligible && systemPool.trial && systemPool.trial.left <= 0 && (
                                  // v13: hết trang dịch thử → xin thêm trang cho riêng tài khoản này
                                  systemPool.trial.request?.status === 'pending'
                                    ? <span className="h-9 px-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium inline-flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" />Đã xin thêm trang, đang chờ duyệt</span>
                                    : <button type="button" onClick={() => setShowTrialRequest(true)} className="h-9 px-3 rounded-xl border border-indigo-200 bg-white text-indigo-700 text-xs font-semibold hover:bg-indigo-50">Xin thêm trang dịch thử</button>
                                )}
                              </div>
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-400 text-center py-6 italic border border-dashed border-slate-200 rounded-2xl bg-slate-50/50">Chưa có API Key nào trong kho.</p>
                          )
                        ) : (
                          [...userKeys].sort((a, b) => Number(!isKeyAllowedForLevel(a, effectiveUserLevel)) - Number(!isKeyAllowedForLevel(b, effectiveUserLevel))).map((key) => {
                            const allowed = isKeyAllowedForLevel(key, effectiveUserLevel);
                            const isProxy = isKeyShopAIKey(key);
                            return (
                            <div 
                              key={key.id}
                              className={cn(
                                "p-3 rounded-xl border transition group space-y-2",
                                !allowed && "opacity-60",
                                selectedKeyId === key.id 
                                  ? "bg-indigo-50/70 border-indigo-200 ring-1 ring-indigo-200" 
                                  : "bg-white border-slate-100 hover:border-slate-200"
                              )}
                            >
                              <div className="flex items-center justify-between">
                                <div 
                                  className={cn("flex-1", allowed ? "cursor-pointer" : "cursor-default")}
                                  onClick={() => { if (allowed) setSelectedKeyId(key.id); }}
                                >
                                  <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                                    <span className="text-xs font-semibold text-slate-700">{keyDisplayName(key.name)}</span>
                                    {isProxy && !key.isSystem && key.ownerId === user.uid && effectiveUserLevel >= 4 && key.provider !== 'custom' ? (
                                      // v12.21: đổi nhà cung cấp ngay trên key (thay cho "API Base URL" chung đã bỏ)
                                      <label className="text-[10px] bg-sky-100 text-sky-700 font-semibold pl-1.5 pr-0.5 py-0.5 rounded-md flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                        <Globe className="w-2.5 h-2.5" />
                                        <select
                                          aria-label={`Nhà cung cấp của ${keyDisplayName(key.name)}`}
                                          value={key.provider && key.provider !== 'gemini' ? key.provider : ''}
                                          onChange={async (e) => {
                                            const provider = e.target.value || 'shopaikey';
                                            try { await updateDoc(doc(db, 'apiKeys', key.id), { provider, updatedAt: serverTimestamp() }); showToast(`Key "${keyDisplayName(key.name)}" sẽ gọi ${AI_PROVIDERS.find(p => p.id === provider)?.name || provider}.`, 'success'); }
                                            catch (err: any) { handleFirestoreError(err, OperationType.UPDATE, 'apiKeys'); }
                                          }}
                                          className="bg-transparent text-[10px] font-semibold text-sky-700 outline-none cursor-pointer"
                                        >
                                          {!(key.provider && key.provider !== 'gemini') && <option value="">Chưa chọn (ShopAIKey)</option>}
                                          {AI_PROVIDERS.filter(p => p.id !== 'custom').map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                        </select>
                                      </label>
                                    ) : isProxy ? (
                                      <span className="text-[10px] bg-sky-100 text-sky-700 font-semibold px-1.5 py-0.5 rounded-md flex items-center gap-1">
                                        <Globe className="w-2.5 h-2.5" /> {key.isSystem ? 'Hệ thống' : (AI_PROVIDERS.find(p => p.id === key.provider)?.name || 'Proxy Key')}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] bg-emerald-100 text-emerald-700 font-semibold px-1.5 py-0.5 rounded-md flex items-center gap-1" title="Key Google Gemini miễn phí">
                                        <Cpu className="w-2.5 h-2.5" /> Gemini Free
                                      </span>
                                    )}
                                    {!allowed && !key.disabled && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold bg-amber-100 text-amber-700">
                                        {isProxy ? 'Cần Level 4+'
                                          : userKeys.some(k => k.id !== key.id && (k.value || '').trim() && (k.value || '').trim() === (key.value || '').trim()) ? 'Trùng key'
                                          : effectiveUserLevel <= 2 ? `Level ${effectiveUserLevel} chỉ dùng 1 key` : 'Cần Level 3+'}
                                      </span>
                                    )}
                                    {allowed || key.disabled ? (
                                      key.disabled ? (
                                        <span className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold bg-slate-200 text-slate-600" title="Bạn đã tắt key này — MedTran không dùng cho tới khi bật lại">
                                          Đã tắt
                                        </span>
                                      ) : keyTestResults[key.id] ? (
                                        <span className={cn(
                                          "text-[10px] px-1.5 py-0.5 rounded-full font-semibold  ",
                                          keyTestResults[key.id].success ? "bg-emerald-100 text-emerald-600"
                                            : (keyTestResults[key.id] as any).errorKind === 'quota' ? "bg-amber-100 text-amber-700" : "bg-rose-100 text-rose-600"
                                        )} title={keyLastTestAt[key.id] ? `Dịch thử lúc ${new Date(keyLastTestAt[key.id]).toLocaleTimeString('vi-VN')}` : undefined}>
                                          {keyTestResults[key.id].success ? 'Đã thử: hoạt động' : (keyTestResults[key.id] as any).errorKind === 'quota' ? 'Đã thử: tạm bận' : 'Đã thử: lỗi'}
                                        </span>
                                      ) : key.status ? (
                                        <span className={cn(
                                          "text-[10px] px-1.5 py-0.5 rounded-full font-semibold  ",
                                          key.status === 'active' ? "bg-emerald-100 text-emerald-600" : "bg-rose-100 text-rose-600"
                                        )}>
                                          {key.status === 'active' ? 'Hoạt động' : 'Lỗi'}
                                        </span>
                                      ) : null
                                    ) : null}
                                    {allowed && !key.disabled && lastOkKey && (key.id === 'system_proxy' ? 'system_proxy' : (key.value || '').trim()) === lastOkKey && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold bg-emerald-500 text-white flex items-center gap-1" title="Key vừa dịch thành công gần nhất">
                                        <span className="w-1.5 h-1.5 rounded-full bg-white"></span>Đang dùng
                                      </span>
                                    )}
                                    {selectedKeyId === key.id && allowed && !key.disabled && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold bg-indigo-600 text-white">Ưu tiên</span>
                                    )}
                                    {key.ownerId !== user.uid && !key.isSystem && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold bg-indigo-100 text-indigo-600 flex items-center gap-1">
                                        <Users className="w-2 h-2" />
                                        Được chia sẻ
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[10px] text-slate-400 font-mono truncate max-w-[200px]">
                                    {(key as any).trial ? 'Dùng key của MedTran, chỉ để dịch trang tài liệu' : key.isSystem ? 'Key do quản trị viên quản lý trên máy chủ (không hiển thị)' : maskKey(key.value)}
                                  </p>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  {(key.ownerId === user.uid || key.id === 'system_proxy') && (
                                    // v12.21.4: tự tắt / bật key — key tắt không được dùng để dịch, không bị xoá
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={allowed && !key.disabled}
                                      aria-label={key.disabled ? `Bật ${keyDisplayName(key.name)}` : `Tắt ${keyDisplayName(key.name)}`}
                                      disabled={togglingKeyId === key.id}
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        const turnOn = !!key.disabled;
                                        if (key.id === 'system_proxy') {
                                          setSysKeyUserOff(!turnOn);
                                          try { localStorage.setItem('mt_sys_key_off', turnOn ? '0' : '1'); } catch { /* */ }
                                          showToast(turnOn ? 'Đã bật key hệ thống.' : 'Đã tắt key hệ thống. MedTran chỉ dùng key của bạn.', 'info');
                                          return;
                                        }
                                        setTogglingKeyId(key.id);
                                        try {
                                          await updateDoc(doc(db, 'apiKeys', key.id), { disabled: !turnOn, updatedAt: serverTimestamp() });
                                          showToast(turnOn ? `Đã bật key "${keyDisplayName(key.name)}".` : `Đã tắt key "${keyDisplayName(key.name)}". Key vẫn được giữ trong kho.`, 'info');
                                        } catch (err: any) { handleFirestoreError(err, OperationType.UPDATE, 'apiKeys'); }
                                        finally { setTogglingKeyId(null); }
                                      }}
                                      title={key.disabled ? 'Đang tắt — bấm để bật' : 'Đang bật — bấm để tắt'}
                                      className={cn('relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50', !(allowed && !key.disabled) ? 'bg-slate-300' : 'bg-emerald-500')}
                                    >
                                      <span className={cn('inline-block h-4 w-4 rounded-full bg-white shadow transition-transform', !(allowed && !key.disabled) ? 'translate-x-0.5' : 'translate-x-[18px]')} />
                                    </button>
                                  )}
                                  {!(key as any).trial && <button
                                    type="button"
                                    onClick={() => handleTestKey(key.id, key.value)}
                                    disabled={testingKeyId === key.id}
                                    className="px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded-lg text-[10px] font-semibold flex items-center gap-1 transition disabled:opacity-50"
                                    title="Chạy thử dịch 1 đoạn văn mẫu"
                                  >
                                    {testingKeyId === key.id ? (
                                      <Loader2 className="w-3 h-3 animate-spin text-sky-600" />
                                    ) : (
                                      <Play className="w-3 h-3 text-sky-600" />
                                    )}
                                    <span>Dịch thử</span>
                                  </button>}

                                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                    {key.ownerId === user.uid && (
                                      <>
                                        <button aria-label="Đổi tên Key" 
                                          onClick={() => {
                                            setShowRenameKeyModal(key);
                                            setRenameKeyName(key.name);
                                          }}
                                          className="p-1.5 hover:bg-slate-50 text-slate-400 hover:text-slate-600 rounded-lg transition-colors"
                                          title="Đổi tên Key"
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                      </>
                                    )}
                                    {!key.isSystem && (key.ownerId === user.uid || userRole === 'admin') && (
                                      <button aria-label="Xoá Key" 
                                        onClick={() => setKeyToDelete(key)}
                                        className="p-1.5 hover:bg-rose-50 text-rose-400 hover:text-rose-500 rounded-lg transition-colors"
                                        title="Xoá Key"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    {selectedKeyId === key.id && allowed && (
                                      <div className="bg-emerald-500 p-1 rounded-full">
                                        <CheckCircle2 className="w-3 h-3 text-white" />
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {keyTestResults[key.id] && (
                                <div className={cn(
                                  "p-2 rounded-lg text-[10px] leading-relaxed border font-sans",
                                  keyTestResults[key.id].success ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-rose-50 border-rose-200 text-rose-800"
                                )}>
                                  {keyTestResults[key.id].success ? (
                                    <p className="flex items-start gap-1">
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                      <span>
                                        <strong>OK ({((keyTestResults[key.id].latencyMs || 0)/1000).toFixed(2)}s):</strong> "{keyTestResults[key.id].resultText}"
                                      </span>
                                    </p>
                                  ) : (
                                    <p className="flex items-start gap-1">
                                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                                      <span>
                                        <strong>Lỗi:</strong> {keyTestResults[key.id].error}
                                      </span>
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="p-6 border-t border-slate-100 bg-slate-50 flex gap-3 shrink-0">
                <button 
                  onClick={() => setShowApiSettings(false)}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors shadow-lg"
                >
                  Hoàn tất
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Proxy Engine Dedicated Modal (Level 4+ Chuyên gia & Admin only) */}
      <AnimatePresence>
        {showProxyModal && user && effectiveUserLevel >= 4 && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowProxyModal(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="relative bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh] z-10"
            >
              <div className="p-5 border-b border-slate-100 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="bg-sky-500 text-white p-2.5 rounded-2xl shadow-md">
                    <Globe className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-slate-800">Cấu hình Proxy Engine</h3>
                    <p className="text-[10px] text-slate-400">Lưu theo từng tài khoản · Gói Chuyên gia (Level 4+)</p>
                  </div>
                </div>
                <button aria-label="Đóng" 
                  onClick={() => setShowProxyModal(false)}
                  className="p-2 hover:bg-slate-100 rounded-full transition-colors"
                >
                  <X className="w-4 h-4 text-slate-400" />
                </button>
              </div>

              <div className="p-6 space-y-5 overflow-y-auto no-scrollbar">
                {/* v12.21: bỏ "API Base URL" chung — mỗi key chạy theo nhà cung cấp chọn khi thêm key (Kho API Key) */}
                <div className="rounded-xl bg-sky-50 border border-sky-100 px-3.5 py-3 text-[11px] text-sky-900 leading-relaxed">
                  Mỗi key tự gọi đúng nhà cung cấp đã chọn khi thêm key (Kho API Key → Thêm key → Nhà cung cấp), kể cả key <b>Google Gemini</b> (AIza…). Để model ở <b>Tự động</b>, MedTran chọn model hợp với nhà cung cấp của từng key; chọn model cụ thể thì tên model được đổi cho đúng nhà cung cấp (VD key OpenAI không có Gemini → dùng GPT; key Google Gemini chỉ chạy model Gemini, chọn GPT thì key Gemini dùng Tự động).
                  <details className="mt-1.5">
                    <summary className="cursor-pointer font-semibold">Model Tự động theo nhà cung cấp</summary>
                    <ul className="mt-2 space-y-1.5">
                      {Object.entries(AUTO_MODELS).map(([id, m]) => (
                        <li key={id} className="leading-snug">
                          <b>{id === 'gemini' ? 'Google Gemini (key AIza…)' : (AI_PROVIDERS.find(p => p.id === id)?.name || id)}:</b>{' '}
                          <span className="font-mono text-[10px] break-all">thường {m.normal} · chuyên sâu {m.deep} · giữ định dạng {m.layout} · OCR {m.ocr}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>

                {/* 2. Model Proxy - Dịch Thường (Cơ bản) */}
                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-amber-500" />
                      1. Model Proxy cho Dịch Thường (Cơ bản):
                    </label>
                    <span className="text-[10px] font-semibold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">Flash / Basic</span>
                  </div>
                  <div className="flex gap-2">
                    <input 
                      type="text"
                      value={customOpenAIModelNormal}
                      onChange={(e) => {
                        setCustomOpenAIModelNormal(e.target.value);
                      }}
                      onBlur={(e) => {
                        void saveProxyEngineConfig({ modelNormal: e.target.value.trim() });
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                      placeholder="Tự động theo nhà cung cấp"
                      className="flex-1 min-w-0 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono focus:ring-2 focus:ring-sky-500 outline-none text-slate-800"
                    />
                    <select
                      value={customOpenAIModelNormal}
                      onChange={(e) => {
                        void saveProxyEngineConfig({ modelNormal: e.target.value });
                      }}
                      className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 font-semibold outline-none cursor-pointer max-w-[48%]"
                    >
                      <option value="">Tự động (theo nhà cung cấp)</option>
                      <option value="gpt-4.1-mini">gpt-4.1-mini (khuyên dùng)</option>
                      <option value="gpt-6-luna">gpt-6-luna (tắt suy nghĩ, chậm hơn)</option>
                      <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                      <option value="gemini-3-flash-preview">gemini-3-flash-preview</option>
                      <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
                      <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                      <option value="gpt-4o-mini">gpt-4o-mini</option>
                      <option value="qwen/qwen3.5-9b">qwen/qwen3.5-9b</option>
                    </select>
                  </div>
                  <p className="text-[10px] text-slate-400 leading-tight">
                    Dành cho chế độ dịch Cơ bản / tự động dịch. Tự động: Google Gemini gemini-3.1-flash-lite, ShopAIKey & OpenAI gpt-4.1-mini, OpenRouter openai/gpt-4.1-mini, Coarena gemini-3-8-flash. Key Gemini miễn phí: model "preview" / 2.5-flash có hạn mức miễn phí thấp hơn, dễ gặp 429.
                  </p>
                </div>

                {/* 3. Model Proxy - Dịch Chuyên Sâu */}
                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                      2. Model Proxy cho Dịch Chuyên Sâu:
                    </label>
                    <span className="text-[10px] font-semibold text-purple-600 bg-purple-50 px-2 py-0.5 rounded-full">Deep / Pro</span>
                  </div>
                  <div className="flex gap-2">
                    <input 
                      type="text"
                      value={customOpenAIModelDeep}
                      onChange={(e) => {
                        setCustomOpenAIModelDeep(e.target.value);
                      }}
                      onBlur={(e) => {
                        void saveProxyEngineConfig({ modelDeep: e.target.value.trim() });
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                      placeholder="Tự động theo nhà cung cấp"
                      className="flex-1 min-w-0 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono focus:ring-2 focus:ring-purple-500 outline-none text-slate-800"
                    />
                    <select
                      value={customOpenAIModelDeep}
                      onChange={(e) => {
                        void saveProxyEngineConfig({ modelDeep: e.target.value });
                      }}
                      className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 font-semibold outline-none cursor-pointer max-w-[48%]"
                    >
                      <option value="">Tự động (theo nhà cung cấp)</option>
                      <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (khuyên dùng)</option>
                      <option value="gpt-6-luna">gpt-6-luna (tắt suy nghĩ)</option>
                      <option value="gemini-3-flash-preview">gemini-3-flash-preview</option>
                      <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                      <option value="gpt-4.1-mini">gpt-4.1-mini</option>
                      <option value="gpt-4.1">gpt-4.1</option>
                      <option value="qwen/qwen3.5-9b">qwen/qwen3.5-9b</option>
                    </select>
                  </div>
                  <p className="text-[10px] text-slate-400 leading-tight">
                    Dành riêng cho nút &quot;Dịch Chuyên Sâu&quot;. Tự động: Google Gemini &amp; ShopAIKey gemini-3.1-flash-lite, OpenAI gpt-4.1 (OpenAI không có Gemini).
                  </p>
                </div>

                {/* 3. Model Proxy cho Dịch giữ định dạng — v12.21: ô nhập + ô chọn như mục 1, 2; trống = Tự động */}
                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                    3. Model Proxy cho Dịch giữ định dạng:
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={proxyConfig.modelLayout}
                      onChange={(e) => { const val = e.target.value; setProxyConfig(prev => ({ ...prev, modelLayout: val })); }}
                      placeholder="Tự động theo nhà cung cấp"
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v && !/^[\w.\-:/]{2,80}$/.test(v)) { showToast('Tên model không hợp lệ (chỉ chữ, số, dấu . - _ : /).', 'error'); return; }
                        void saveProxyEngineConfig({ modelLayout: v });
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                      className="flex-1 min-w-0 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono focus:ring-2 focus:ring-emerald-500 outline-none text-slate-800"
                    />
                    <select
                      value={proxyConfig.modelLayout}
                      onChange={(e) => { const v = e.target.value; setProxyConfig(prev => ({ ...prev, modelLayout: v })); void saveProxyEngineConfig({ modelLayout: v }); }}
                      className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 font-semibold outline-none cursor-pointer max-w-[48%]"
                    >
                      <option value="">Tự động (theo nhà cung cấp)</option>
                      <option value="gpt-4.1-nano">gpt-4.1-nano (khuyên dùng)</option>
                      <option value="gpt-4.1-mini">gpt-4.1-mini</option>
                      <option value="gpt-4o-mini">gpt-4o-mini</option>
                      <option value="gpt-4.1">gpt-4.1</option>
                      <option value="gpt-6-luna">gpt-6-luna</option>
                      <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                      <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
                      <option value="gemini-3-flash-preview">gemini-3-flash-preview</option>
                      <option value="qwen/qwen3.5-9b">qwen/qwen3.5-9b</option>
                    </select>
                  </div>
                  <p className="text-[10px] text-slate-400 leading-tight">Dịch các khối chữ của trang PDF có lớp chữ (tab &quot;Giữ định dạng&quot;). Tự động: Google Gemini gemini-3.1-flash-lite, ShopAIKey &amp; OpenAI gpt-4.1-nano, OpenRouter openai/gpt-4.1-nano, Coarena gemini-3-8-flash. Với key hệ thống, model ngoài danh sách cho phép sẽ tự về model mặc định của máy chủ.</p>
                </div>
                {/* 4. Model Proxy cho OCR giữ định dạng — v12.21: ô nhập + ô chọn như mục 1, 2; trống = Tự động */}
                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                    4. Model Proxy cho OCR giữ định dạng:
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={proxyConfig.modelOcr}
                      onChange={(e) => { const val = e.target.value; setProxyConfig(prev => ({ ...prev, modelOcr: val })); }}
                      placeholder="Tự động theo nhà cung cấp"
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v && !/^[\w.\-:/]{2,80}$/.test(v)) { showToast('Tên model không hợp lệ (chỉ chữ, số, dấu . - _ : /).', 'error'); return; }
                        void saveProxyEngineConfig({ modelOcr: v });
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                      className="flex-1 min-w-0 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono focus:ring-2 focus:ring-emerald-500 outline-none text-slate-800"
                    />
                    <select
                      value={proxyConfig.modelOcr}
                      onChange={(e) => { const v = e.target.value; setProxyConfig(prev => ({ ...prev, modelOcr: v })); void saveProxyEngineConfig({ modelOcr: v }); }}
                      className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 font-semibold outline-none cursor-pointer max-w-[48%]"
                    >
                      <option value="">Tự động (theo nhà cung cấp)</option>
                      <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (khuyên dùng)</option>
                      <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
                      <option value="gemini-3-flash-preview">gemini-3-flash-preview</option>
                      <option value="gpt-4.1-mini">gpt-4.1-mini</option>
                      <option value="gpt-4.1-nano">gpt-4.1-nano</option>
                      <option value="gpt-4o-mini">gpt-4o-mini</option>
                      <option value="gpt-4.1">gpt-4.1</option>
                      <option value="gpt-6-luna">gpt-6-luna</option>
                    </select>
                  </div>
                  <p className="text-[10px] text-slate-400 leading-tight">Đọc trang scan / chữ trong hình kèm toạ độ khung chữ. Tự động: Google Gemini &amp; ShopAIKey gemini-3.1-flash-lite (toạ độ chính xác nhất), OpenAI gpt-4.1-mini (OpenAI không có Gemini), OpenRouter google/gemini-2.5-flash-lite. DeepSeek không đọc được ảnh. Model có suy nghĩ được tự tắt suy nghĩ.</p>
                </div>

                {/* 4. Số luồng đồng thời (Proxy Engine / key hệ thống) */}
                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="proxy-max-concurrent-input" className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-amber-500" />
                      5. Số yêu cầu đồng thời tối đa:
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="proxy-max-concurrent-input"
                        type="number"
                        min={1}
                        max={200}
                        step={1}
                        value={proxyMaxConcurrentInput}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setProxyMaxConcurrentInput(raw);
                          const n = parseInt(raw, 10);
                          if (Number.isFinite(n) && n >= 1) {
                            setProxyMaxConcurrent(n);
                          }
                        }}
                        onBlur={() => {
                          const n = parseInt(proxyMaxConcurrentInput, 10);
                          const next = Number.isFinite(n) && n >= 1 ? Math.min(levelCaps.maxThreads, n) : getProxyMaxConcurrent();
                          setProxyMaxConcurrent(next);
                          const effective = getProxyMaxConcurrent();
                          setProxyMaxConcurrentInput(String(effective));
                          void saveProxyEngineConfig({ maxConcurrent: effective });
                          showToast(`Đã đặt tối đa ${effective} yêu cầu đồng thời.`, 'success');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                        }}
                        className="w-24 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-center text-slate-800 font-semibold focus:ring-2 focus:ring-sky-500 outline-none"
                      />
                      <span className="text-[11px] font-semibold text-slate-400">luồng</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[6, 12, 20, 32, 50].map(n => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => {
                          setProxyMaxConcurrent(n);
                          const effective = getProxyMaxConcurrent();
                          setProxyMaxConcurrentInput(String(effective));
                          void saveProxyEngineConfig({ maxConcurrent: effective });
                          showToast(`Đã đặt tối đa ${effective} yêu cầu đồng thời.`, 'success');
                        }}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border transition-colors ${Number(proxyMaxConcurrentInput) === n ? 'bg-sky-600 text-white border-sky-600' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'}`}
                      >
                        {n}{n === 6 ? ' (mặc định)' : ''}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-slate-400 leading-tight">
                    Nhập tay từ 1–200 yêu cầu gửi Proxy cùng lúc (dịch nhiều đoạn/nhiều trang song song). Chạy ngay theo mức đã đặt; nếu gặp 429 thì tự giảm còn khoảng 70% rồi phục hồi dần.
                  </p>
                </div>
              </div>

              <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end shrink-0">
                <button 
                  type="button"
                  onClick={async () => {
                    const n = parseInt(proxyMaxConcurrentInput, 10);
                    const nextMaxConc = Number.isFinite(n) && n >= 1 ? Math.min(levelCaps.maxThreads, n) : proxyConfig.maxConcurrent;
                    const trimmedBase = customBaseUrl.trim();
                    const trimmedLayout = proxyConfig.modelLayout.trim();
                    const trimmedOcr = proxyConfig.modelOcr.trim();
                    await saveProxyEngineConfig({
                      baseUrl: /^https?:\/\/.+/i.test(trimmedBase) || trimmedBase === '' ? trimmedBase : proxyConfigRef.current.baseUrl,
                      modelNormal: customOpenAIModelNormal.trim(),
                      modelDeep: customOpenAIModelDeep.trim(),
                      modelLayout: /^[\w.\-:/]{2,80}$/.test(trimmedLayout) ? trimmedLayout : '',
                      modelOcr: /^[\w.\-:/]{2,80}$/.test(trimmedOcr) ? trimmedOcr : '',
                      maxConcurrent: nextMaxConc,
                    });
                    setShowProxyModal(false);
                  }}
                  className="px-6 py-2.5 bg-sky-600 text-white font-semibold text-xs rounded-xl hover:bg-sky-700 transition shadow-md"
                >
                  Lưu & Đóng cửa sổ
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Download Modal */}
      <AnimatePresence>
        {showDownloadModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowDownloadModal(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]"
            >
              <div className="p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="bg-indigo-100 p-2 rounded-xl">
                    <Download className="text-indigo-600 w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-xl font-display font-semibold text-slate-800">Tải xuống bản dịch</h3>
                    <p className="text-[10px] text-slate-400 font-medium">Chọn các trang bạn muốn xuất ra file Word (.docx)</p>
                  </div>
                </div>
                <button aria-label="Đóng" 
                  onClick={() => setShowDownloadModal(false)}
                  className="p-2 hover:bg-slate-100 rounded-full transition-colors"
                >
                  <X className="w-5 h-5 text-slate-400" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-6 no-scrollbar">
                <div className="mb-4 flex items-center justify-between bg-slate-50 p-3 rounded-2xl border border-slate-100">
                  <div className="flex items-center gap-4">
                    <button 
                      onClick={() => {
                        const allTranslated = Object.keys(translations)
                          .filter(p => translations[Number(p)]?.status === 'success')
                          .map(Number);
                        setSelectedPagesToDownload(allTranslated);
                      }}
                      className="text-[10px] font-semibold text-indigo-600 hover:text-indigo-700"
                    >
                      Chọn tất cả đã dịch
                    </button>
                    <button 
                      onClick={() => setSelectedPagesToDownload([])}
                      className="text-[10px] font-semibold text-slate-400 hover:text-slate-500"
                    >
                      Bỏ chọn tất cả
                    </button>
                  </div>
                  <div className="text-[10px] font-semibold text-slate-500">
                    Đã chọn: <span className="text-indigo-600">{selectedPagesToDownload.length}</span> trang
                  </div>
                </div>

                <div className="grid grid-cols-5 sm:grid-cols-8 gap-2 p-1">
                  {Array.from({ length: numPages }, (_, i) => i + 1).map(pageNum => {
                    const isTranslated = translations[pageNum]?.status === 'success';
                    const isSelected = selectedPagesToDownload.includes(pageNum);
                    
                    return (
                      <button
                        key={pageNum}
                        disabled={!isTranslated}
                        onClick={() => {
                          if (isSelected) {
                            setSelectedPagesToDownload(prev => prev.filter(p => p !== pageNum));
                          } else {
                            setSelectedPagesToDownload(prev => [...prev, pageNum].sort((a, b) => a - b));
                          }
                        }}
                        className={cn(
                          "aspect-square rounded-xl border flex flex-col items-center justify-center transition relative group",
                          isSelected 
                            ? "bg-indigo-600 border-indigo-600 text-white shadow-lg  scale-105 z-10" 
                            : isTranslated
                              ? "bg-white border-indigo-100 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/30"
                              : "bg-slate-50 border-slate-100 text-slate-300 cursor-not-allowed opacity-60"
                        )}
                      >
                        <span className="text-xs font-semibold">{pageNum}</span>
                        {isTranslated && !isSelected && (
                          <div className="absolute top-1 right-1 w-1.5 h-1.5 bg-emerald-500 rounded-full" />
                        )}
                        {isSelected && (
                          <CheckCircle2 className="w-3 h-3 absolute -top-1 -right-1 bg-white text-indigo-600 rounded-full" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-6 border-t border-slate-100 bg-slate-50 flex gap-3 shrink-0">
                <button 
                  onClick={() => setShowDownloadModal(false)}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold text-slate-500 hover:bg-slate-100 transition-colors"
                >
                  Hủy
                </button>
                <button 
                  disabled={selectedPagesToDownload.length === 0}
                  onClick={() => {
                    handleDownload(selectedPagesToDownload);
                    setShowDownloadModal(false);
                  }}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors shadow-lg disabled:opacity-50 disabled:shadow-none flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  Tải file Word ({selectedPagesToDownload.length} trang)
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Diagnostic Modal */}
      <AnimatePresence>
        {isDiagnosticModalOpen && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden border border-slate-100"
            >
              <div className="p-6 border-b border-slate-50 flex items-center justify-between bg-slate-50/50">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-indigo-50 flex items-center justify-center">
                    <Activity className="w-5 h-5 text-indigo-600" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">Chẩn đoán hệ thống</h3>
                    <p className="text-xs text-slate-500">Kiểm tra trạng thái kết nối Firebase</p>
                  </div>
                </div>
                <button aria-label="Đóng" 
                  onClick={() => setIsDiagnosticModalOpen(false)}
                  className="p-2 hover:bg-white rounded-xl transition-colors text-slate-400 hover:text-slate-600 shadow-sm"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="p-6 space-y-4 max-h-[60dvh] overflow-y-auto">
                {diagnosticResults && (
                  <>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100">
                        <p className="text-[10px] font-semibold text-slate-400 mb-1">Dự án</p>
                        <p className="text-xs font-mono text-slate-700 break-all">{diagnosticResults.projectId}</p>
                      </div>
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100">
                        <p className="text-[10px] font-semibold text-slate-400 mb-1">Database ID</p>
                        <p className="text-xs font-mono text-slate-700 break-all">{diagnosticResults.databaseId || '(default)'}</p>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <div className={cn(
                        "p-4 rounded-2xl border flex items-start gap-3",
                        diagnosticResults.auth.status === 'ok' ? "bg-emerald-50 border-emerald-100" : "bg-rose-50 border-rose-100"
                      )}>
                        {diagnosticResults.auth.status === 'ok' ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
                        ) : (
                          <AlertCircle className="w-5 h-5 text-rose-500 shrink-0" />
                        )}
                        <div>
                          <p className={cn("text-xs font-semibold", diagnosticResults.auth.status === 'ok' ? "text-emerald-800" : "text-rose-800")}>
                            Firebase Authentication API
                          </p>
                          <p className={cn("text-[10px] mt-0.5", diagnosticResults.auth.status === 'ok' ? "text-emerald-600" : "text-rose-600")}>
                            {diagnosticResults.auth.status === 'ok' ? "Hoạt động bình thường" : `Lỗi: ${diagnosticResults.auth.message}`}
                          </p>
                          {diagnosticResults.auth.status !== 'ok' && (
                            <div className="mt-2 space-y-1">
                              {diagnosticResults.auth.advice && (
                                <p className="text-[10px] text-rose-700 font-medium">{diagnosticResults.auth.advice}</p>
                              )}
                              <a 
                                href={diagnosticResults.auth.link || `https://console.developers.google.com/apis/api/identitytoolkit.googleapis.com/overview?project=${diagnosticResults.projectId}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700 hover:underline"
                              >
                                {diagnosticResults.auth.link ? "Mở Console ngay" : "Kích hoạt Identity Toolkit"} <ExternalLink className="w-3 h-3" />
                              </a>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className={cn(
                        "p-4 rounded-2xl border flex items-start gap-3",
                        diagnosticResults.firestore.status === 'ok' ? "bg-emerald-50 border-emerald-100" : "bg-rose-50 border-rose-100"
                      )}>
                        {diagnosticResults.firestore.status === 'ok' ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
                        ) : (
                          <AlertCircle className="w-5 h-5 text-rose-500 shrink-0" />
                        )}
                        <div>
                          <p className={cn("text-xs font-semibold", diagnosticResults.firestore.status === 'ok' ? "text-emerald-800" : "text-rose-800")}>
                            Cloud Firestore API
                          </p>
                          <p className={cn("text-[10px] mt-0.5", diagnosticResults.firestore.status === 'ok' ? "text-emerald-600" : "text-rose-600")}>
                            {diagnosticResults.firestore.status === 'ok' ? "Hoạt động bình thường" : `Lỗi: ${diagnosticResults.firestore.message}`}
                          </p>
                          {diagnosticResults.firestore.status !== 'ok' && (
                            <div className="mt-2 space-y-2">
                              {diagnosticResults.firestore.advice && (
                                <p className="text-[10px] text-rose-700 font-medium">{diagnosticResults.firestore.advice}</p>
                              )}
                              <a 
                                href={diagnosticResults.firestore.link || `https://console.cloud.google.com/apis/library/firestore.googleapis.com?project=${diagnosticResults.projectId}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700 hover:underline"
                              >
                                {diagnosticResults.firestore.link ? "Mở Console ngay" : "Kích hoạt Firestore API"} <ExternalLink className="w-3 h-3" />
                              </a>
                              {!diagnosticResults.firestore.advice && (
                                <p className="text-[10px] text-rose-500 italic">
                                  Gợi ý: Nếu API đã bật, hãy đảm bảo bạn đã "Tạo Database" trong Firebase Console.
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {diagnosticResults.firestore.fallbackStatus === 'ok_with_default_db' && (
                        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-100 flex items-start gap-3">
                          <AlertCircle className="w-5 h-5 text-amber-500 shrink-0" />
                          <div>
                            <p className="text-xs font-semibold text-amber-800">Lưu ý: Đang sử dụng Database mặc định</p>
                            <p className="text-[10px] text-amber-600 mt-0.5">
                              Database định danh thất bại, nhưng Database mặc định (default) hoạt động. Ứng dụng sẽ tự động chuyển vùng dữ liệu.
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
              
              <div className="p-6 bg-slate-50 border-t border-slate-100 flex justify-end">
                <button 
                  onClick={() => setIsDiagnosticModalOpen(false)}
                  className="px-6 py-2.5 bg-white border border-slate-200 text-slate-600 rounded-2xl text-sm font-semibold hover:bg-slate-50 transition shadow-sm"
                >
                  Đóng
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Admin Panel Modal */}
      {showKeyGuide && (
        <KeyGuideModal level={effectiveUserLevel} onClose={() => setShowKeyGuide(false)} onAddKey={openAddKeyForm} />
      )}
      {trialIntro && systemPool.trial && !showAnnouncements && (
        <TrialIntroModal total={systemPool.trial.total} left={systemPool.trial.left}
          limits={{ normal: appSettings.level1Limits.dailyNormalPages, layout: appSettings.level1Limits.dailyLayoutPages, summary: appSettings.level1Limits.dailySummaryPages }}
          onTry={() => { if (!pdfDoc) fileInputRef.current?.click(); setTrialIntro(false); }} onGuide={() => { setTrialIntro(false); setShowKeyGuide(true); }} />
      )}
      {trialEnded && !hasOwnKeyValue && (
        <TrialEndedModal total={systemPool.trial?.total || 5}
          limits={{ normal: appSettings.level1Limits.dailyNormalPages, layout: appSettings.level1Limits.dailyLayoutPages, summary: appSettings.level1Limits.dailySummaryPages }}
          onClose={() => setTrialEnded(false)} onGuide={() => { setTrialEnded(false); setShowKeyGuide(true); }} onAddKey={() => { setTrialEnded(false); openAddKeyForm(); }}
          request={systemPool.trial?.request} onRequestMore={systemPool.trial ? () => { setTrialEnded(false); setShowTrialRequest(true); } : undefined} />
      )}
      {showTrialRequest && systemPool.trial && !hasOwnKeyValue && (
        <TrialRequestModal used={systemPool.trial.total - systemPool.trial.left} total={systemPool.trial.total} request={systemPool.trial.request}
          onClose={() => setShowTrialRequest(false)} onSubmit={submitTrialRequest} onGuide={() => { setShowTrialRequest(false); setShowKeyGuide(true); }} />
      )}

      {showAdminPanel && (
        <React.Suspense fallback={<div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-900/40"><Loader2 className="w-8 h-8 animate-spin text-white" /></div>}>
        <AdminPanelModal
          allUsers={allUsers}
          userKeysMap={userKeysMap}
          onClose={() => { setShowAdminPanel(false); setAdminInitialGroup(undefined); }}
          onUpdateLevel={updateUserLevelAndDuration}
          onUpdateCloudStorage={updateUserCloudStorage}
          onToggleBlock={toggleBlockUser}
          onUpdateRole={updateUserRole}
          onDeleteUser={deleteUserAccount}
          staffLevel={effectiveUserLevel}
          staffPerms={staffPerms}
          isPrimaryAdmin={isPrimaryAdminUser(user)}
          appSettings={appSettings}
          currentUserEmail={user?.email || ''}
          getIdToken={adminGetIdToken}
          initialGroup={adminInitialGroup}
          onChangePasswordDirect={async (uid, email, newPass) => {
            await adminChangeUserPassword(uid, email, newPass);
            void logUserHistory(uid, { type: 'password', summary: 'Quản trị đặt mật khẩu mới' });
          }}
          onSendResetEmail={async (email) => {
            await sendAdminPasswordResetEmail(email);
          }}
          onCreateNewUser={(data) => createNewUser(data)}
          onRefresh={adminRefreshUsers}
          showToast={showToast}
        />
        </React.Suspense>
      )}

      {pdfDoc && (fileId || currentFileName) && (
        <React.Suspense fallback={null}>
          <PdfBookmarksPanel
            open={showBookmarks}
            onClose={() => setShowBookmarks(false)}
            pdfDoc={pdfDoc}
            docKey={fileId || currentFileName}
            fileName={currentFileName}
            currentPage={currentPage}
            numPages={numPages}
            onGo={(p) => { if (p >= 1 && p <= numPages) setCurrentPage(p); }}
            getPdfBytes={getOriginalPdfBytes}
            onDownload={(bytes, name) => saveAs(new Blob([bytes], { type: 'application/pdf' }), name)}
            showToast={showToast}
            onCountChange={setBookmarkPages}
          />
        </React.Suspense>
      )}

      {showUpgradeModal && (
        <React.Suspense fallback={null}>
          <UpgradeModal
            userProfile={currentUserProfile}
            isPrimaryAdmin={isPrimaryAdminUser(user)}
            onClose={() => { setShowUpgradeModal(false); setUpgradeInit(null); }}
            initialPkg={upgradeInit?.pkg}
            initialPeriod={upgradeInit?.period}
          />
        </React.Suspense>
      )}

      {/* Footer Info */}
      {!pdfDoc && (
        <footer className="h-12 border-t border-slate-200 bg-white flex items-center justify-center px-6 shrink-0">
          <p className="text-[10px] text-slate-400 font-medium">
            © {new Date().getFullYear()} MedTran · Dịch tài liệu y khoa Anh – Việt
          </p>
        </footer>
      )}
    </div>
    
    {/* Rename API Key Modal */}
    <AnimatePresence>
      {showRenameKeyModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowRenameKeyModal(null)}
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
          />
          <motion.div 
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 20 }}
            className="relative bg-white w-full max-w-sm rounded-2xl shadow-2xl overflow-hidden p-8"
          >
            <div className="bg-slate-50 w-16 h-16 rounded-2xl flex items-center justify-center mb-6 mx-auto">
              <Pencil className="w-8 h-8 text-slate-500" />
            </div>
            <h3 className="text-xl font-display font-semibold text-slate-800 mb-2 text-center">Đổi tên API Key</h3>
            <p className="text-slate-500 text-sm text-center mb-6">
              Vui lòng nhập tên mới cho Key này.
            </p>
            
            <div className="space-y-4 mb-8">
              <div>
                <label className="block text-[10px] font-semibold text-slate-400 mb-1.5 ml-1">Tên Key mới</label>
                <input 
                  type="text" 
                  placeholder="Ví dụ: Gemini key mới" 
                  value={renameKeyName}
                  onChange={(e) => setRenameKeyName(e.target.value)}
                  autoFocus
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition text-sm font-medium"
                />
              </div>
            </div>

            <div className="flex gap-3">
              <button 
                onClick={() => setShowRenameKeyModal(null)}
                className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold text-slate-500 hover:bg-slate-100 transition-colors"
              >
                Hủy
              </button>
              <button 
                onClick={handleUpdateKeyName}
                disabled={isUpdatingKeyName || !renameKeyName.trim() || renameKeyName.trim() === showRenameKeyModal.name}
                className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {isUpdatingKeyName && <Loader2 className="w-4 h-4 animate-spin" />}
                Lưu thay đổi
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>

    {driveConsent && (
      <DriveConsentModal reason={driveConsent.reason} onDone={ok => { driveConsent.resolve(ok); setDriveConsent(null); }} />
    )}
    {/* Google Drive Picker Modal */}
    <GoogleDrivePickerModal 
      isOpen={showDrivePickerModal}
      onClose={() => setShowDrivePickerModal(false)}
      onOpenDriveFile={handleOpenDriveFile}
      onSaveDriveFile={handleSaveDriveFile}
    />

    {/* Drive Folder Selection Modal for Saving */}
    <AnimatePresence>
      {showDriveFolderModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowDriveFolderModal(false)}
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
          />
          <motion.div 
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 20 }}
            className="relative bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[80dvh]"
          >
            <div className="p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="bg-indigo-100 p-2 rounded-xl">
                  <Folder className="text-indigo-600 w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-xl font-display font-semibold text-slate-800">Chọn thư mục lưu trữ</h3>
                  <p className="text-xs text-slate-400 truncate max-w-[240px]">{driveFileToSave?.name}</p>
                </div>
              </div>
              <button aria-label="Đóng" 
                onClick={() => setShowDriveFolderModal(false)}
                className="p-2 hover:bg-slate-100 rounded-full transition-colors"
              >
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            
            <div className="flex-1 overflow-y-auto p-4 space-y-2 no-scrollbar">
              <p className="text-xs font-medium text-slate-400 px-2 mb-2">Thư mục hiện có</p>
              
              <button 
                onClick={() => confirmSaveDriveFileToFolder(null)}
                className="w-full flex items-center gap-3 p-3 hover:bg-slate-50 rounded-2xl transition text-left group border border-transparent hover:border-slate-100"
              >
                <div className="bg-slate-100 p-2 rounded-xl group-hover:bg-indigo-100 transition-colors">
                  <Home className="w-5 h-5 text-slate-500 group-hover:text-indigo-600" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-700">Root (Thư mục gốc)</p>
                  <p className="text-[10px] text-slate-400">Lưu trực tiếp vào thư mục chính</p>
                </div>
              </button>

              {allFolders.map(folder => (
                <button 
                  key={folder.id}
                  onClick={() => confirmSaveDriveFileToFolder(folder.id)}
                  className="w-full flex items-center gap-3 p-3 hover:bg-slate-50 rounded-2xl transition text-left group border border-transparent hover:border-slate-100"
                >
                  <div className="bg-amber-50 p-2 rounded-xl group-hover:bg-amber-100 transition-colors">
                    <Folder className="w-5 h-5 text-amber-600" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-700">{folder.name}</p>
                    <p className="text-[10px] text-slate-400">{getFolderPath(folder.id)}</p>
                  </div>
                </button>
              ))}

              {allFolders.length === 0 && (
                <div className="py-8 text-center">
                  <p className="text-sm text-slate-400">Chưa có thư mục nào. Bạn có thể lưu vào Root.</p>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end">
              <button 
                onClick={() => setShowDriveFolderModal(false)}
                className="px-6 py-2 text-slate-500 text-sm font-semibold hover:bg-slate-100 rounded-xl transition-colors"
              >
                Hủy bỏ
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>

    {/* Toast Notification */}
    <AnimatePresence>
      {toast && (
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.95 }}
          className={cn(
            "fixed bottom-24 md:bottom-8 left-1/2 -translate-x-1/2 z-[9999] px-6 py-3 rounded-2xl shadow-2xl flex items-center gap-3 border backdrop-blur-md",
            toast.type === 'success' ? "bg-emerald-50/90 border-emerald-100 text-emerald-800" : 
            toast.type === 'error' ? "bg-rose-50/90 border-rose-100 text-rose-800" : 
            "bg-slate-800/90 border-slate-700 text-white"
          )}
        >
          {toast.type === 'success' && <Check className="w-4 h-4" />}
          {toast.type === 'error' && <AlertCircle className="w-4 h-4" />}
          {toast.type === 'info' && <Activity className="w-4 h-4" />}
          <span className="text-xs font-semibold">{toast.message}</span>
        </motion.div>
      )}
    </AnimatePresence>

    </ErrorBoundary>
  );
}
