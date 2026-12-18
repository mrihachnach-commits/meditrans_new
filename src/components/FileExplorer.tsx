import React, { useState, useEffect, useCallback } from 'react';
import { isMysqlStore, copyDocRemote, deleteDocRemote } from '../services/translationStore';
import * as docStore from '../services/docStore';
import { onAuthStateChanged, User } from 'firebase/auth';
import { 
  Folder, 
  FileText, 
  Plus, 
  FolderPlus, 
  ChevronRight, 
  Home, 
  MoreVertical, 
  Trash2, 
  Move, 
  Download, 
  Edit,
  Loader2,
  Search,
  ArrowLeft,
  X,
  ArrowUpDown,
  SortAsc,
  SortDesc,
  Clock,
  Type,
  Share2,
  Users,
  Zap,
  HardDrive,
  Bot,
  BookOpen,
  FileUp,
  CloudUpload,
} from 'lucide-react';
import { 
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
  auth,
  OperationType,
  handleFirestoreError,
  collectionGroup
} from '../firebase';
import { cn } from '../../lib/utils.js';
import { motion, AnimatePresence } from 'motion/react';
import { saveAs } from 'file-saver';
import { downloadDriveFileAsArrayBuffer, uploadFileToDrive, shareDriveFileWithEmail } from '../services/googleDriveService';
import { getShareInbox, ackShare, shareKey, type ShareAck } from '../services/shareInbox';
import { logDocAction, errText } from '../services/docActivity';
import { showAlert } from './ConfirmDialog';

interface FolderData {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: any;
}

export interface FileData {
  id: string;
  name: string;
  folderId: string | null;
  ownerId?: string;
  sharedWith?: string[];
  driveFileId?: string;
  token?: string;
  downloadUrl?: string;
  size: number;
  type: string;
  createdAt: any;
}

interface FileExplorerProps {
  onFileSelect: (file: FileData) => void;
  onUploadStart: (file: File, folderId: string | null) => void;
  onLocalFileOpen: (file: File) => void;
  onBulkTranslate?: (file: FileData) => void;
  onOpenGoogleDrive?: () => void;
  onAddToNotebook?: (file: FileData) => void;
  /** v10.3: thông báo (chia sẻ thành công / lỗi) */
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
  /** v12.19: hỏi quyền Google Drive trước khi nhận tài liệu được chia sẻ */
  ensureDriveAccess?: (reason: 'receive') => Promise<boolean>;
}

// v10.3: kiểm tra email đơn giản trước khi chia sẻ
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// v10.3: chỉ tải trực tiếp từ URL https Google Drive / Firebase Storage
const isSafeDownloadUrl = (url: string): boolean => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ['drive.google.com', 'docs.google.com', 'firebasestorage.googleapis.com', 'storage.googleapis.com'].includes(u.hostname);
  } catch {
    return false;
  }
};

export const FileExplorer: React.FC<FileExplorerProps> = ({ onFileSelect, onUploadStart, onLocalFileOpen, onBulkTranslate, onOpenGoogleDrive, onAddToNotebook, showToast, ensureDriveAccess }) => {
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'my' | 'shared'>('my');
  const [myFolders, setMyFolders] = useState<FolderData[]>([]);
  const [folders, setFolders] = useState<FolderData[]>([]);
  const [files, setFiles] = useState<FileData[]>([]);
  const [loading, setLoading] = useState(true);
  const [path, setPath] = useState<{id: string | null, name: string}[]>([{id: null, name: 'Của tôi'}]);
  
  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  
  const [showRenameModal, setShowRenameModal] = useState<{id: string, name: string, type: 'file' | 'folder'} | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [showDeleteConfirm, setShowDeleteConfirm] = useState<{id: string, type: 'file' | 'folder', name: string} | null>(null);
  const [showShareModal, setShowShareModal] = useState<{id: string, type: 'file', name: string} | null>(null);
  const [shareEmail, setShareEmail] = useState('');
  const [isSharing, setIsSharing] = useState(false);
  
  const [showMoveModal, setShowMoveModal] = useState<{id: string, type: 'file' | 'folder'} | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'date' | 'size'>('date');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const [openingFileId, setOpeningFileId] = useState<string | null>(null);
  const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);

  const [user, setUser] = useState<User | null>(() => auth.currentUser);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        setLoading(false);
      }
    });
    return () => unsubscribe();
  }, []);

  // Fetch my folders always for the move modal
  useEffect(() => {
    if (!user) {
      setMyFolders([]);
      return;
    }
    if (isMysqlStore()) {
      // v11.15: MySQL — tải lại khi có thay đổi
      let alive = true;
      const load = () => docStore.listAllFolders().then(list => { if (alive) setMyFolders(list as any); }).catch(e => console.error('Error fetching my folders:', e));
      load();
      const off = docStore.onDocsChanged(load);
      return () => { alive = false; off(); };
    }
    const q = query(collection(db, `users/${user.uid}/folders`), orderBy('name'));
    return onSnapshot(q, (snapshot) => {
      const folderList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as FolderData));
      setMyFolders(folderList);
    }, (error) => {
      console.error("Error fetching my folders:", error);
    });
  }, [user]);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    // v10.3: đổi thư mục / chế độ xem → xoá danh sách cũ ngay (trước đây thoáng hiện tệp của thư mục trước)
    setFiles([]);
    setFolders([]);

    if (isMysqlStore()) {
      // v11.15: MySQL — danh sách tải bằng 1 yêu cầu, tải lại sau mỗi thao tác / khi quay lại tab
      let alive = true;
      if (viewMode === 'shared') {
        const myEmail = (user.email || '').trim().toLowerCase();
        if (!myEmail || !user.emailVerified) {
          setLoading(false);
          if (myEmail && !user.emailVerified) showToast?.('Hãy xác minh email (mở liên kết trong hộp thư) để xem tài liệu được chia sẻ.', 'info');
          return;
        }
      }
      const load = async () => {
        try {
          if (viewMode === 'my') {
            const r = await docStore.listDocs(currentFolderId);
            if (!alive) return;
            setFolders(r.folders as any);
            setFiles(r.documents as any);
          } else {
            const list = await docStore.listSharedDocs();
            if (!alive) return;
            setFolders([]);
            setFiles(list as any);
          }
        } catch (e: any) {
          console.error('[docStore] Không tải được danh sách:', e);
          if (alive) showToast?.(e?.message || 'Không tải được danh sách tài liệu.', 'error');
        } finally {
          if (alive) setLoading(false);
        }
      };
      load();
      const off = docStore.onDocsChanged(load);
      return () => { alive = false; off(); };
    }

    if (viewMode === 'my') {
      // v10.3: chỉ tắt trạng thái tải khi CẢ hai danh sách (thư mục + tệp) đã về
      let foldersReady = false;
      let filesReady = false;
      const markReady = () => { if (foldersReady && filesReady) setLoading(false); };
      const foldersQuery = query(
        collection(db, `users/${user.uid}/folders`),
        where('parentId', '==', currentFolderId)
      );

      const filesQuery = query(
        collection(db, `users/${user.uid}/documents`),
        where('folderId', '==', currentFolderId)
      );

      const unsubscribeFolders = onSnapshot(foldersQuery, (snapshot) => {
        const folderList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as FolderData));
        setFolders(folderList);
        foldersReady = true;
        markReady();
      }, (error) => {
        setLoading(false);
        handleFirestoreError(error, OperationType.GET, `users/${user.uid}/folders`);
      });

      const unsubscribeFiles = onSnapshot(filesQuery, (snapshot) => {
        const fileList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as FileData));
        setFiles(fileList);
        filesReady = true;
        markReady();
      }, (error) => {
        setLoading(false);
        handleFirestoreError(error, OperationType.GET, `users/${user.uid}/documents`);
      });

      return () => {
        unsubscribeFolders();
        unsubscribeFiles();
      };
    } else {
      // Shared mode - use collectionGroup to find files shared with this user's email
      setFolders([]); // We don't support sharing folders yet for simplicity
      // v10.3: email luôn lưu/truy vấn dạng chữ thường; rules chỉ chấp nhận email ĐÃ XÁC MINH
      const myEmail = (user.email || '').trim().toLowerCase();
      if (!myEmail || !user.emailVerified) {
        setLoading(false);
        if (myEmail && !user.emailVerified) showToast?.('Hãy xác minh email (mở liên kết trong hộp thư) để xem tài liệu được chia sẻ.', 'info');
        return;
      }
      const q = query(
        collectionGroup(db, 'documents'),
        where('sharedWith', 'array-contains', myEmail)
      );

      const unsubscribe = onSnapshot(q, (snapshot) => {
        const fileList = snapshot.docs.map(doc => {
          const data = doc.data();
          return { id: doc.id, ...data } as FileData;
        });
        setFiles(fileList);
        setLoading(false);
      }, (error) => {
        console.error("Error fetching shared files:", error);
        setLoading(false);
      });

      return unsubscribe;
    }
  }, [user, currentFolderId, viewMode]);

  // Reset opening state if folders change (e.g. navigation)
  useEffect(() => {
    setOpeningFileId(null);
  }, [currentFolderId]);

  const handleCreateFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    
    setIsCreatingFolder(true);
    try {
      if (user && isMysqlStore()) {
        await docStore.createFolder(trimmed, currentFolderId);
      } else if (user) {
        await addDoc(collection(db, `users/${user.uid}/folders`), {
          name: trimmed,
          parentId: currentFolderId,
          createdAt: serverTimestamp()
        });
      } else {
        const newFolder: FolderData = {
          id: 'local_' + Date.now(),
          name: trimmed,
          parentId: currentFolderId,
          createdAt: new Date()
        };
        setMyFolders(prev => [newFolder, ...prev]);
        setFolders(prev => [newFolder, ...prev]);
      }
      if (user) void logDocAction('folder_create', { docName: trimmed });
    } catch (error) {
      console.error("Error creating folder:", error);
      if (user) void logDocAction('folder_create', { docName: trimmed, ok: false, detail: errText(error) });
    } finally {
      setNewFolderName('');
      setShowNewFolderModal(false);
      setIsCreatingFolder(false);
    }
  };

  const handleLocalOpen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onLocalFileOpen(file);
    e.target.value = '';
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    onUploadStart(file, currentFolderId);
    // Reset input
    e.target.value = '';
  };

  const itemName = (type: 'file' | 'folder', id: string) =>
    type === 'file' ? (files.find(f => f.id === id)?.name || '') : (folders.find(f => f.id === id)?.name || '');
  const handleDeleteItem = async () => {
    if (!user || !showDeleteConfirm) return;
    const delAct = showDeleteConfirm.type === 'file' ? 'delete' : 'folder_delete';
    const delInfo = { docId: showDeleteConfirm.id, docName: itemName(showDeleteConfirm.type, showDeleteConfirm.id) };

    try {
      if (isMysqlStore()) {
        // v11.15: xoá tài liệu = xoá hồ sơ + bản dịch + chia sẻ trên MySQL; xoá thư mục: nội dung chuyển lên thư mục cha
        if (showDeleteConfirm.type === 'file') { await deleteDocRemote(user.uid, showDeleteConfirm.id); docStore.notifyDocsChanged(); }
        else await docStore.deleteFolder(showDeleteConfirm.id);
        void logDocAction(delAct, delInfo);
        return;
      }
      const collectionName = showDeleteConfirm.type === 'file' ? 'documents' : 'folders';
      const path = `users/${user.uid}/${collectionName}/${showDeleteConfirm.id}`;
      await deleteDoc(doc(db, `users/${user.uid}/${collectionName}`, showDeleteConfirm.id));
      void logDocAction(delAct, delInfo);
      if (collectionName === 'documents' && isMysqlStore()) {
        await deleteDocRemote(user.uid, showDeleteConfirm.id).catch(e => console.warn('[MySQL] Chưa xoá được bản dịch:', e));
      }
    } catch (error: any) {
      void logDocAction(delAct, { ...delInfo, ok: false, detail: errText(error) });
      if (isMysqlStore()) { showToast?.(error?.message || 'Không xoá được.', 'error'); return; }
      const collectionName = showDeleteConfirm.type === 'file' ? 'documents' : 'folders';
      handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}/${collectionName}/${showDeleteConfirm.id}`);
    } finally {
      setShowDeleteConfirm(null);
    }
  };

  const handleRename = async () => {
    if (!user || !showRenameModal || !renameValue.trim()) return;
    const rnAct = showRenameModal.type === 'file' ? 'rename' : 'folder_rename';
    const rnInfo = { docId: showRenameModal.id, docName: `${itemName(showRenameModal.type, showRenameModal.id)} → ${renameValue.trim()}` };

    try {
      if (isMysqlStore()) {
        if (showRenameModal.type === 'file') await docStore.updateDoc2(showRenameModal.id, { name: renameValue.trim() });
        else await docStore.updateFolder(showRenameModal.id, { name: renameValue.trim() });
      } else {
        const collectionName = showRenameModal.type === 'file' ? 'documents' : 'folders';
        await updateDoc(doc(db, `users/${user.uid}/${collectionName}`, showRenameModal.id), {
          name: renameValue.trim()
        });
      }
      void logDocAction(rnAct, rnInfo);
      setShowRenameModal(null);
      setRenameValue('');
    } catch (error: any) {
      void logDocAction(rnAct, { ...rnInfo, ok: false, detail: errText(error) });
      if (isMysqlStore()) { showToast?.(error?.message || 'Không đổi tên được.', 'error'); return; }
      const collectionName = showRenameModal.type === 'file' ? 'documents' : 'folders';
      handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}/${collectionName}/${showRenameModal.id}`);
    }
  };

  /**
   * Tài liệu được chia sẻ → "Di chuyển tới" = lưu BẢN SAO vào "Của tôi" (tài liệu gốc vẫn thuộc người chia sẻ).
   * - Tệp PDF: chép sang Google Drive của mình (để vẫn mở được kể cả khi người chia sẻ thu hồi/xoá);
   *   không chép được thì dùng tạm tệp gốc (cần người chia sẻ đã cấp quyền Drive).
   * - Chép kèm bản dịch thường, bản dịch giữ định dạng và tóm tắt.
   * Trước đây lỗi vì gửi trường undefined (token) nên Firestore từ chối, không có gì xảy ra.
   */
  const lastCloneErr = React.useRef('');
  const handleCloneSharedFile = async (file: FileData, targetFolderId: string | null, opts: { strict?: boolean; stay?: boolean } = {}): Promise<string | null> => {
    if (!user) return null;
    if (!opts.stay) setLoading(true);
    showToast?.(`Đang lưu bản sao "${file.name}" vào Của tôi...`, 'info');
    try {
      // 1. Tệp PDF: thử tạo bản sao trên Google Drive của mình
      let driveFileId: string | undefined = file.driveFileId;
      let downloadUrl: string = file.downloadUrl || '';
      let copiedToMyDrive = false;
      if (file.driveFileId) {
        try {
          const buf = await downloadDriveFileAsArrayBuffer(file.driveFileId, { name: file.name });
          const uploaded = await uploadFileToDrive(new File([buf], file.name, { type: file.type || 'application/pdf' }));
          driveFileId = uploaded.id;
          downloadUrl = (uploaded as any).webViewLink || '';
          copiedToMyDrive = true;
        } catch (e) {
          console.warn('[Clone] Không chép được tệp sang Drive của bạn, dùng tệp gốc:', e);
          // v12.19: "Nhận" phải có bản sao thật trên Drive của người nhận → dừng, giữ ở danh sách chờ
          if (opts.strict) throw e;
        }
      }

      // 2. Hồ sơ tài liệu — chỉ gửi trường có giá trị (Firestore từ chối undefined)
      const meta: Record<string, any> = {
        name: file.name,
        folderId: targetFolderId,
        ownerId: user.uid,
        sharedWith: [],
        downloadUrl,
        size: Number(file.size) || 0,
        type: file.type || 'application/pdf',
        createdAt: serverTimestamp(),
        clonedFrom: file.id,
      };
      if (driveFileId) meta.driveFileId = driveFileId;
      if (file.token) meta.token = file.token;
      let newDocRef: { id: string };
      if (isMysqlStore()) {
        newDocRef = await docStore.createDoc({
          name: file.name, folderId: targetFolderId, driveFileId, token: file.token, downloadUrl,
          size: Number(file.size) || 0, type: file.type || 'application/pdf', clonedFrom: file.id,
        });
      } else {
        newDocRef = await addDoc(collection(db, `users/${user.uid}/documents`), meta);
      }

      // 3. Chép bản dịch / bản dịch giữ định dạng / tóm tắt (lỗi từng phần không chặn cả quá trình)
      let copied = 0;
      if (file.ownerId && isMysqlStore()) {
        // v11.13: MySQL — chép toàn bộ bản dịch, bản dịch giữ định dạng, tóm tắt trong 1 yêu cầu
        try { copied = await copyDocRemote(file.ownerId, file.id, newDocRef.id); } catch (e) { console.warn('[Clone] MySQL:', e); }
      } else if (file.ownerId) {
        const src = `users/${file.ownerId}/documents/${file.id}`;
        const dst = `users/${user.uid}/documents/${newDocRef.id}`;
        for (const sub of ['pages', 'layoutPages'] as const) {
          try {
            const snap = await getDocs(collection(db, `${src}/${sub}`));
            for (const d of snap.docs) {
              try { await setDoc(doc(db, `${dst}/${sub}`, d.id), d.data()); copied++; } catch (e) { console.warn(`[Clone] ${sub}/${d.id}:`, e); }
            }
          } catch (e) { console.warn(`[Clone] Không đọc được ${sub}:`, e); }
        }
        try {
          const sums = await getDocs(collection(db, `${src}/summaries`));
          for (const d of sums.docs) {
            try { await setDoc(doc(db, `${dst}/summaries`, d.id), d.data()); } catch (e) { console.warn('[Clone] summary:', e); }
          }
        } catch (e) { console.warn('[Clone] Không đọc được tóm tắt:', e); }
      }

      setShowMoveModal(null);
      if (opts.stay) {
        showToast?.(`Đã nhận "${file.name}": bản sao đã lưu vào thư mục MedTran trên Drive và mục Của tôi (${copied} trang bản dịch).`, 'success');
        return newDocRef.id;
      }
      setViewMode('my');
      setCurrentFolderId(targetFolderId);
      setPath(targetFolderId ? [{ id: null, name: 'Của tôi' }, { id: targetFolderId, name: myFolders.find(f => f.id === targetFolderId)?.name || 'Thư mục' }] : [{ id: null, name: 'Của tôi' }]);
      showToast?.(
        `Đã lưu bản sao "${file.name}" vào Của tôi (${copied} trang bản dịch)` +
          (file.driveFileId && !copiedToMyDrive ? '. Chưa chép được tệp PDF sang Drive của bạn: bản sao vẫn dùng tệp của người chia sẻ.' : '.'),
        'success'
      );
      return newDocRef.id;
    } catch (error: any) {
      console.error("Error cloning shared file:", error);
      lastCloneErr.current = errText(error);
      showToast?.('Không lưu được bản sao: ' + (error?.message || 'lỗi không xác định'), 'error');
      if (!isMysqlStore() && !opts.strict) handleFirestoreError(error, OperationType.CREATE, `users/${user.uid}/documents`);
      return null;
    } finally {
      if (!opts.stay) setLoading(false);
    }
  };

  // ---------- v12.19: hộp nhận tài liệu được chia sẻ ----------
  const [shareAcks, setShareAcks] = useState<Record<string, ShareAck>>({});
  const [shareOwners, setShareOwners] = useState<Record<string, { name: string; email: string }>>({});
  const [sharedAll, setSharedAll] = useState<FileData[]>([]);
  const [acksLoaded, setAcksLoaded] = useState(false);
  const [receivingId, setReceivingId] = useState<string | null>(null);
  const [showInboxPrompt, setShowInboxPrompt] = useState(false);
  const pendingShared = sharedAll.filter(f => !shareAcks[shareKey(f.ownerId, f.id)]);

  const loadShareInbox = useCallback(async () => {
    if (!user?.email || !user.emailVerified) return;
    try {
      let list: FileData[] = [];
      if (isMysqlStore()) list = (await docStore.listSharedDocs()) as any;
      else {
        const snap = await getDocs(query(collectionGroup(db, 'documents'), where('sharedWith', 'array-contains', user.email.trim().toLowerCase())));
        list = snap.docs.map(d => ({ id: d.id, ...d.data() } as FileData));
      }
      const owners = [...new Set(list.map(f => f.ownerId).filter(Boolean))] as string[];
      const inbox = await getShareInbox(owners);
      setShareAcks(inbox.acks);
      setShareOwners(inbox.owners);
      setSharedAll(list);
      setAcksLoaded(true);
      const pend = list.filter(f => !inbox.acks[shareKey(f.ownerId, f.id)]);
      // hỏi 1 lần mỗi phiên cho mỗi nhóm tài liệu mới
      const sig = pend.map(f => f.id).sort().join(',');
      if (pend.length && sessionStorage.getItem('medtran_share_prompt') !== sig) {
        sessionStorage.setItem('medtran_share_prompt', sig);
        setShowInboxPrompt(true);
      }
    } catch (e) { console.warn('[ShareInbox]', e); }
  }, [user]);
  useEffect(() => {
    void loadShareInbox();
    if (!isMysqlStore()) return;
    return docStore.onDocsChanged(() => { void loadShareInbox(); });
  }, [loadShareInbox]);

  const senderLabel = (f: FileData) => {
    const o = f.ownerId ? shareOwners[f.ownerId] : undefined;
    return o?.name || o?.email || 'Đồng nghiệp';
  };

  const receiveShared = async (file: FileData) => {
    if (receivingId) return;
    if (ensureDriveAccess && !(await ensureDriveAccess('receive'))) return;
    setReceivingId(file.id);
    lastCloneErr.current = '';
    try {
      const copyId = await handleCloneSharedFile(file, null, { strict: true, stay: true });
      const actInfo = { docId: file.id, docName: file.name, ownerId: file.ownerId };
      if (!copyId) { // chưa chọn tệp trong cửa sổ Google / lỗi → giữ trong danh sách chờ
        void logDocAction('accept', { ...actInfo, ok: false, detail: lastCloneErr.current || 'Chưa chọn tệp trong cửa sổ Google' });
        return;
      }
      void logDocAction('accept', { ...actInfo, detail: undefined });
      const key = shareKey(file.ownerId, file.id);
      setShareAcks(a => ({ ...a, [key]: { s: 'accepted', at: Date.now(), copyId } }));
      try { await ackShare(key, 'accepted', copyId); } catch (e) { console.warn('[ShareInbox] ack', e); }
      docStore.notifyDocsChanged?.();
    } finally { setReceivingId(null); }
  };
  const declineShared = async (file: FileData) => {
    const key = shareKey(file.ownerId, file.id);
    setShareAcks(a => ({ ...a, [key]: { s: 'declined', at: Date.now() } }));
    void logDocAction('decline', { docId: file.id, docName: file.name, ownerId: file.ownerId });
    try { await ackShare(key, 'declined'); showToast?.(`Đã từ chối "${file.name}".`, 'info'); }
    catch (e: any) { showToast?.(e?.message || 'Không lưu được lựa chọn.', 'error'); }
  };

  const handleMoveItem = async (targetFolderId: string | null) => {
    if (!user || !showMoveModal) return;

    if (viewMode === 'shared' && showMoveModal.type === 'file') {
      const fileToClone = files.find(f => f.id === showMoveModal.id);
      if (fileToClone) {
        await handleCloneSharedFile(fileToClone, targetFolderId);
      }
      return;
    }

    const mvAct = showMoveModal.type === 'file' ? 'move' : 'folder_move';
    const mvInfo = { docId: showMoveModal.id, docName: itemName(showMoveModal.type, showMoveModal.id), target: targetFolderId ? (myFolders.find(f => f.id === targetFolderId)?.name || targetFolderId) : 'Của tôi' };
    try {
      if (isMysqlStore()) {
        if (showMoveModal.type === 'file') await docStore.updateDoc2(showMoveModal.id, { folderId: targetFolderId });
        else await docStore.updateFolder(showMoveModal.id, { parentId: targetFolderId });
        void logDocAction(mvAct, mvInfo);
        setShowMoveModal(null);
        return;
      }
      const collectionName = showMoveModal.type === 'file' ? 'documents' : 'folders';
      await updateDoc(doc(db, `users/${user.uid}/${collectionName}`, showMoveModal.id), {
        folderId: targetFolderId, // for files
        parentId: targetFolderId  // for folders
      });
      void logDocAction(mvAct, mvInfo);
      setShowMoveModal(null);
    } catch (error: any) {
      void logDocAction(mvAct, { ...mvInfo, ok: false, detail: errText(error) });
      if (isMysqlStore()) { showToast?.(error?.message || 'Không di chuyển được.', 'error'); return; }
      const collectionName = showMoveModal.type === 'file' ? 'documents' : 'folders';
      handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}/${collectionName}/${showMoveModal.id}`);
    }
  };

  const handleShare = async () => {
    if (!user || !showShareModal || !shareEmail.trim()) return;
    // v10.3: chuẩn hoá chữ thường + kiểm tra định dạng (trước đây "A@Gmail.com" không bao giờ khớp người nhận)
    const targetEmail = shareEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(targetEmail)) {
      showToast?.('Email không hợp lệ.', 'error');
      return;
    }
    if (targetEmail === (user.email || '').toLowerCase()) {
      showToast?.('Không cần chia sẻ tài liệu cho chính mình.', 'info');
      return;
    }
    setIsSharing(true);
    const shInfo = { docId: showShareModal.id, docName: showShareModal.name, target: targetEmail };
    const DRIVE_WARN = 'chưa cấp được quyền xem tệp trên Google Drive của người chia sẻ';
    if (isMysqlStore()) {
      try {
        const r = await docStore.shareDoc(showShareModal.id, targetEmail);
        if (r.status === 'limit') { void logDocAction('share', { ...shInfo, ok: false, detail: 'Tài liệu đã chia sẻ đủ 50 email' }); showToast?.('Mỗi tài liệu chỉ chia sẻ tối đa 50 email.', 'error'); return; }
        // Cấp quyền xem tệp PDF trên Google Drive cho người nhận (không có thì người nhận không mở được tệp)
        let driveOk = true;
        if (r.document.driveFileId) {
          try { await shareDriveFileWithEmail(String(r.document.driveFileId), targetEmail); }
          catch (e) { driveOk = false; console.warn('[Share] Không cấp được quyền Drive:', e); }
        }
        if (r.status === 'exists') {
          showToast?.(driveOk && r.document.driveFileId
            ? `Tài liệu đã được chia sẻ cho ${targetEmail}; đã cấp lại quyền xem tệp trên Google Drive.`
            : `Tài liệu đã được chia sẻ cho ${targetEmail}.`, 'info');
        } else {
          showToast?.(
            driveOk
              ? `Đã chia sẻ "${showShareModal.name}" cho ${targetEmail}. Người nhận đăng nhập bằng email này để mở hoặc lưu bản sao.`
              : `Đã chia sẻ "${showShareModal.name}" cho ${targetEmail}, nhưng chưa cấp được quyền xem tệp trên Google Drive. Hãy kết nối lại Google Drive rồi chia sẻ lại.`,
            driveOk ? 'success' : 'info'
          );
        }
        void logDocAction('share', { ...shInfo, detail: driveOk || !r.document.driveFileId ? undefined : DRIVE_WARN });
        docStore.notifyDocsChanged();
        setShareEmail('');
        setShowShareModal(null);
      } catch (e: any) {
        void logDocAction('share', { ...shInfo, ok: false, detail: errText(e) });
        showToast?.(e?.message || 'Không chia sẻ được.', 'error');
      } finally {
        setIsSharing(false);
      }
      return;
    }
    try {
      const docRef = doc(db, `users/${user.uid}/documents`, showShareModal.id);
      
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        const data = snap.data();
        const currentSharedWith: string[] = (data.sharedWith || []).map((e: string) => String(e).toLowerCase());
        if (currentSharedWith.includes(targetEmail)) {
          // Đã chia sẻ trước đây (có thể khi chưa cấp quyền Drive) → cấp lại quyền xem tệp trên Drive
          let regranted = false;
          if (data.driveFileId) {
            try { await shareDriveFileWithEmail(String(data.driveFileId), targetEmail); regranted = true; }
            catch (e) { console.warn('[Share] Không cấp lại được quyền Drive:', e); }
          }
          void logDocAction('share', { ...shInfo, detail: !data.driveFileId || regranted ? undefined : DRIVE_WARN });
          showToast?.(regranted
            ? `Tài liệu đã được chia sẻ cho ${targetEmail}; đã cấp lại quyền xem tệp trên Google Drive.`
            : `Tài liệu đã được chia sẻ cho ${targetEmail}.`, 'info');
        } else if (currentSharedWith.length >= 50) {
          void logDocAction('share', { ...shInfo, ok: false, detail: 'Tài liệu đã chia sẻ đủ 50 email' });
          showToast?.('Mỗi tài liệu chỉ chia sẻ tối đa 50 email.', 'error');
          return;
        } else {
          await updateDoc(docRef, {
            sharedWith: [...currentSharedWith, targetEmail]
          });
          // Cấp quyền xem tệp PDF trên Google Drive cho người nhận (không có thì người nhận không mở được tệp)
          let driveOk = true;
          if (data.driveFileId) {
            try { await shareDriveFileWithEmail(String(data.driveFileId), targetEmail); }
            catch (e) { driveOk = false; console.warn('[Share] Không cấp được quyền Drive:', e); }
          }
          void logDocAction('share', { ...shInfo, detail: driveOk ? undefined : DRIVE_WARN });
          showToast?.(
            driveOk
              ? `Đã chia sẻ "${showShareModal.name}" cho ${targetEmail}. Người nhận đăng nhập bằng email này để mở hoặc lưu bản sao.`
              : `Đã chia sẻ "${showShareModal.name}" cho ${targetEmail}, nhưng chưa cấp được quyền xem tệp trên Google Drive. Hãy kết nối lại Google Drive rồi chia sẻ lại.`,
            driveOk ? 'success' : 'info'
          );
        }
      }
      setShareEmail('');
      setShowShareModal(null);
    } catch (error: any) {
      void logDocAction('share', { ...shInfo, ok: false, detail: errText(error) });
      handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}/documents/${showShareModal.id}`);
    } finally {
      setIsSharing(false);
    }
  };

  const navigateToFolder = async (folderId: string | null, folderName: string) => {
    if (folderId === null) {
      setPath([{id: null, name: 'Của tôi'}]);
    } else {
      // Build path
      const newPath = [...path];
      const index = newPath.findIndex(p => p.id === folderId);
      if (index !== -1) {
        setPath(newPath.slice(0, index + 1));
      } else {
        setPath([...newPath, {id: folderId, name: folderName}]);
      }
    }
    setCurrentFolderId(folderId);
  };

  const sortedFolders = [...folders]
    .filter(f => f.name.toLowerCase().includes(searchQuery.toLowerCase()))
    .sort((a, b) => {
      if (sortBy === 'name') {
        return sortOrder === 'asc' 
          ? a.name.localeCompare(b.name)
          : b.name.localeCompare(a.name);
      } else {
        // Default to date for folders if size is selected
        const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt);
        const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt);
        return sortOrder === 'asc' ? dateA - dateB : dateB - dateA;
      }
    });

  const sortedFiles = [...files]
    .filter(f => f.name.toLowerCase().includes(searchQuery.toLowerCase()))
    .sort((a, b) => {
      if (sortBy === 'name') {
        return sortOrder === 'asc' 
          ? a.name.localeCompare(b.name)
          : b.name.localeCompare(a.name);
      } else if (sortBy === 'size') {
        return sortOrder === 'asc' ? a.size - b.size : b.size - a.size;
      } else {
        const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt);
        const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt);
        return sortOrder === 'asc' ? dateA - dateB : dateB - dateA;
      }
    });

  const toggleSort = (type: 'name' | 'date' | 'size') => {
    if (sortBy === type) {
      setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(type);
      setSortOrder(type === 'name' ? 'asc' : 'desc');
    }
  };

  return (
    <div className="flex flex-col h-full bg-white rounded-2xl shadow-xl overflow-hidden border border-slate-100">
      {/* Header */}
      {/* v10.6: điện thoại — tiêu đề + tab ở trên, thanh tìm/sắp xếp xuống hàng dưới (trước đây bóp tab, tràn thanh sắp xếp) */}
      <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 bg-white sticky top-0 z-10">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0 shrink-0">
          <div className="bg-indigo-600 p-2 sm:p-2.5 rounded-2xl shadow-lg shrink-0 self-start">
            <Folder className="text-white w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-display font-semibold text-slate-800 leading-tight whitespace-nowrap">Quản lý tài liệu</h2>
            <div className="inline-flex bg-slate-50 p-1 rounded-xl border border-slate-100 mt-2">
              <button 
                onClick={() => { setViewMode('my'); setCurrentFolderId(null); setPath([{id: null, name: 'Của tôi'}]); }}
                className={cn(
                  "px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 sm:gap-2 whitespace-nowrap",
                  viewMode === 'my' ? "bg-white shadow-sm text-indigo-600" : "text-slate-400 hover:text-slate-600"
                )}
              >
                <Home className="w-3.5 h-3.5" />
                Của tôi
              </button>
              <button 
                onClick={() => { setViewMode('shared'); setCurrentFolderId(null); setPath([{id: 'shared', name: 'Được chia sẻ'}]); }}
                className={cn(
                  "px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 sm:gap-2 whitespace-nowrap",
                  viewMode === 'shared' ? "bg-white shadow-sm text-indigo-600" : "text-slate-400 hover:text-slate-600"
                )}
              >
                <Users className="w-3.5 h-3.5" />
                Được chia sẻ
                {pendingShared.length > 0 && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold inline-flex items-center justify-center">{pendingShared.length}</span>}
              </button>
            </div>
            {viewMode === 'my' && path.length > 1 && (
              <div className="flex items-center gap-1 mt-2 flex-wrap">
                {path.map((p, i) => (
                  <React.Fragment key={p.id || 'root'}>
                    <button 
                      onClick={() => navigateToFolder(p.id, p.name)}
                      className="text-[10px] font-semibold text-slate-400 hover:text-indigo-600 transition-colors"
                    >
                      {p.name}
                    </button>
                    {i < path.length - 1 && <ChevronRight className="w-3 h-3 text-slate-300" />}
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap lg:flex-nowrap lg:justify-end">
          <div className="relative w-full sm:w-auto">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input 
              type="text" 
              placeholder="Tìm kiếm..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10 pr-4 py-2 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none transition w-40"
            />
          </div>

          <div className="flex bg-slate-50 p-1 rounded-xl border border-slate-100">
            <button 
              onClick={() => toggleSort('name')}
              className={cn(
                "p-1.5 rounded-lg transition flex items-center gap-1",
                sortBy === 'name' ? "bg-white shadow-sm text-indigo-600" : "text-slate-400 hover:text-slate-600"
              )}
              title="Sắp xếp theo tên"
            >
              <Type className="w-4 h-4" />
              {sortBy === 'name' && (sortOrder === 'asc' ? <SortAsc className="w-3 h-3" /> : <SortDesc className="w-3 h-3" />)}
            </button>
            <button 
              onClick={() => toggleSort('date')}
              className={cn(
                "p-1.5 rounded-lg transition flex items-center gap-1",
                sortBy === 'date' ? "bg-white shadow-sm text-indigo-600" : "text-slate-400 hover:text-slate-600"
              )}
              title="Sắp xếp theo thời gian"
            >
              <Clock className="w-4 h-4" />
              {sortBy === 'date' && (sortOrder === 'asc' ? <SortAsc className="w-3 h-3" /> : <SortDesc className="w-3 h-3" />)}
            </button>
            <button 
              onClick={() => toggleSort('size')}
              className={cn(
                "p-1.5 rounded-lg transition flex items-center gap-1",
                sortBy === 'size' ? "bg-white shadow-sm text-indigo-600" : "text-slate-400 hover:text-slate-600"
              )}
              title="Sắp xếp theo dung lượng"
            >
              <ArrowUpDown className="w-4 h-4" />
              {sortBy === 'size' && (sortOrder === 'asc' ? <SortAsc className="w-3 h-3" /> : <SortDesc className="w-3 h-3" />)}
            </button>
          </div>

          <button 
            onClick={() => setShowNewFolderModal(true)}
            className="p-2.5 bg-white border border-slate-200 text-slate-600 rounded-xl hover:bg-slate-50 transition shadow-sm"
            title="Tạo thư mục mới"
            aria-label="Tạo thư mục mới"
          >
            <FolderPlus className="w-5 h-5" />
          </button>

          {/* v12.10: nhóm Google Drive (lưu / mở tài liệu đã lưu) tách khỏi nút dịch ngay để không nhầm */}
          <div className="flex items-center rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden" role="group" aria-label="Google Drive">
            <label className="h-10 px-3 flex items-center gap-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer text-xs font-medium whitespace-nowrap" title="Lưu PDF vào thư mục MedTran trên Google Drive của bạn để mở lại trên máy khác, chia sẻ cho đồng nghiệp. Lần đầu sẽ hỏi quyền Drive.">
              <CloudUpload className="w-4 h-4 text-indigo-600" />
              <span>Lưu lên Drive</span>
              <input type="file" className="hidden" accept=".pdf" onChange={handleUploadFile} />
            </label>
            {onOpenGoogleDrive && (
              <button
                onClick={onOpenGoogleDrive}
                className="h-10 px-3 flex items-center gap-1.5 border-l border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium whitespace-nowrap"
                title="Mở tài liệu đã có trên Google Drive"
              >
                <HardDrive className="w-4 h-4 text-slate-500" />
                <span className="hidden sm:inline">Mở từ Drive</span>
              </button>
            )}
          </div>

          <label className="order-first lg:order-none w-full sm:w-auto justify-center h-11 sm:h-10 px-4 whitespace-nowrap bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 transition shadow-lg cursor-pointer flex items-center gap-2 text-sm font-medium" title="Mở tệp PDF trên máy để dịch ngay. Không tải lên web hay Google Drive.">
            <FileUp className="w-4 h-4" />
            <span>Mở PDF để dịch</span>
            <input type="file" className="hidden" accept=".pdf" onChange={handleLocalOpen} />
          </label>
        </div>
      </div>

      {/* Content */}
      {showInboxPrompt && pendingShared.length > 0 && (
        <div className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="Tài liệu được chia sẻ cho bạn">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setShowInboxPrompt(false)} />
          <div className="relative bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl p-5 space-y-4 max-h-[85dvh] overflow-y-auto">
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><Users className="w-5 h-5" /></span>
              <div>
                <h3 className="text-base font-semibold text-slate-900">Có {pendingShared.length} tài liệu được chia sẻ cho bạn</h3>
                <p className="text-xs text-slate-500 mt-0.5">Nhận để lưu bản sao (kèm bản dịch) vào thư mục MedTran trên Google Drive của bạn.</p>
              </div>
            </div>
            <ul className="space-y-2">
              {pendingShared.slice(0, 5).map(file => (
                <li key={file.id} className="border border-slate-200 rounded-xl p-3">
                  <p className="text-sm font-medium text-slate-800 truncate">{file.name}</p>
                  <p className="text-xs text-slate-500 truncate">Từ {senderLabel(file)}</p>
                  <div className="mt-2 flex justify-end gap-2">
                    <button type="button" onClick={() => declineShared(file)} disabled={receivingId === file.id} className="h-8 px-3 rounded-lg text-xs border border-slate-200 text-slate-600 disabled:opacity-40">Từ chối</button>
                    <button type="button" onClick={() => receiveShared(file)} disabled={!!receivingId} className="h-8 px-4 rounded-lg text-xs font-semibold bg-indigo-600 text-white disabled:opacity-50 inline-flex items-center gap-1.5">
                      {receivingId === file.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{receivingId === file.id ? 'Đang nhận…' : 'Nhận'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex justify-between items-center gap-2">
              {pendingShared.length > 5 ? <button type="button" onClick={() => { setShowInboxPrompt(false); setViewMode('shared'); setCurrentFolderId(null); setPath([{ id: 'shared', name: 'Được chia sẻ' }]); }} className="text-xs text-indigo-600 font-medium">Xem tất cả ({pendingShared.length})</button> : <span />}
              <button type="button" onClick={() => setShowInboxPrompt(false)} className="h-9 px-4 rounded-xl text-sm text-slate-600 hover:bg-slate-100">Để sau</button>
            </div>
          </div>
        </div>
      )}
      <div className="flex-1 overflow-y-auto p-3 sm:p-6 no-scrollbar">
        {viewMode === 'shared' ? (
          /* v12.19: chỉ hiện tài liệu được chia sẻ CHƯA xác nhận; nhận xong (đã có bản sao) hoặc từ chối thì ẩn */
          !acksLoaded ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-4">
              <Loader2 className="w-10 h-10 animate-spin text-indigo-500" />
              <p className="text-sm font-medium">Đang tải tài liệu được chia sẻ...</p>
            </div>
          ) : pendingShared.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 gap-2 py-10">
              <Users className="w-10 h-10 opacity-30" />
              <p className="text-sm font-medium text-slate-600">Không có tài liệu nào đang chờ nhận</p>
              <p className="text-xs max-w-xs">Tài liệu bạn đã nhận nằm trong mục <b>Của tôi</b> (thư mục MedTran trên Google Drive).</p>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-3">
              <p className="text-xs text-slate-500">Đồng nghiệp chia sẻ cho bạn. Bấm <b>Nhận</b> để lưu bản sao (kèm bản dịch) vào thư mục MedTran trên Google Drive của bạn. Google sẽ hỏi bạn bấm <b>“Chọn”</b> tệp một lần để cho phép MedTran mở tệp của người gửi.</p>
              {pendingShared.map(file => (
                <div key={file.id} className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="p-2.5 rounded-xl bg-indigo-50 shrink-0"><FileText className="w-6 h-6 text-indigo-600" /></div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-800 truncate">{file.name}</p>
                      <p className="text-xs text-slate-500 truncate">Từ <b className="font-medium text-slate-700">{senderLabel(file)}</b>{file.size ? ` · ${(file.size / 1024 / 1024).toFixed(1)} MB` : ''}</p>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2 shrink-0">
                    <button type="button" onClick={() => onFileSelect(file)} className="h-9 px-3 rounded-xl text-xs text-slate-600 hover:bg-slate-100">Xem trước</button>
                    <button type="button" onClick={() => declineShared(file)} disabled={receivingId === file.id} className="h-9 px-3 rounded-xl text-xs border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40">Từ chối</button>
                    <button type="button" onClick={() => receiveShared(file)} disabled={!!receivingId} className="h-9 px-4 rounded-xl text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 inline-flex items-center gap-1.5">
                      {receivingId === file.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                      {receivingId === file.id ? 'Đang nhận…' : 'Nhận'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : loading ? (
          <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-4">
            <Loader2 className="w-10 h-10 animate-spin text-indigo-500" />
            <p className="text-sm font-medium">Đang tải tài liệu...</p>
          </div>
        ) : (folders.length === 0 && files.length === 0) ? (
          <div className="min-h-full flex flex-col items-center justify-center gap-5 sm:gap-6 py-4 sm:py-6">
            {/* Minh hoạ: một trang tạp chí tiếng Anh và bản dịch tiếng Việt giữ nguyên bố cục, các dòng đánh dấu theo màu chức năng */}
            <div className="flex items-end gap-3 sm:gap-4" aria-hidden="true">
              {(['en', 'vi'] as const).map(side => (
                <div key={side} className={`w-20 sm:w-36 aspect-[3/4] bg-white rounded-lg border border-slate-200 shadow-[0_8px_24px_rgba(29,26,22,0.06)] p-3 sm:p-4 flex flex-col gap-1.5 ${side === 'en' ? '-rotate-2' : 'rotate-1'}`}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-mono text-[10px] text-slate-400">{side === 'en' ? 'EN' : 'VI'}</span>
                    <span className="font-mono text-[10px] text-slate-400">tr. 12</span>
                  </div>
                  <div className={`h-2 rounded-sm w-4/5 ${side === 'en' ? 'bg-slate-300' : 'bg-slate-800/80'}`} />
                  <div className="h-1.5 rounded-sm bg-slate-200 w-full mt-1" />
                  <div className={`h-1.5 rounded-sm w-11/12 ${side === 'vi' ? 'bg-indigo-300' : 'bg-slate-200'}`} />
                  <div className="h-1.5 rounded-sm bg-slate-200 w-full" />
                  <div className="flex gap-1.5 mt-1.5">
                    <div className={`flex-1 h-10 rounded ${side === 'vi' ? 'bg-teal-100 border border-teal-300' : 'bg-slate-100'}`} />
                    <div className="flex-1 flex flex-col gap-1">
                      <div className="h-1.5 rounded-sm bg-slate-200" />
                      <div className={`h-1.5 rounded-sm ${side === 'vi' ? 'bg-fuchsia-300' : 'bg-slate-200'}`} />
                      <div className="h-1.5 rounded-sm bg-slate-200 w-3/4" />
                    </div>
                  </div>
                  <div className="h-1.5 rounded-sm bg-slate-200 w-full mt-1" />
                  <div className={`h-1.5 rounded-sm w-2/3 ${side === 'vi' ? 'bg-amber-300' : 'bg-slate-200'}`} />
                </div>
              ))}
            </div>
            <div className="text-center space-y-1.5 max-w-sm">
              <p className="text-base font-medium text-slate-800">Bắt đầu với một tệp PDF</p>
              <p className="text-sm text-slate-500">Dịch song song Anh – Việt, giữ nguyên bố cục trang. Muốn thử thì mở PDF trên máy, không cần lưu.</p>
            </div>
            {viewMode === 'my' && (
              <div className="grid sm:grid-cols-2 gap-3 w-full max-w-xl">
                <label className="group text-left rounded-2xl border-2 border-indigo-600 bg-indigo-600 text-white p-4 cursor-pointer hover:bg-indigo-700 transition-colors">
                  <span className="flex items-center gap-2 font-semibold"><FileUp className="w-5 h-5" />Mở PDF để dịch ngay</span>
                  <span className="block mt-1.5 text-[13px] leading-relaxed text-indigo-100">Tệp chỉ mở trên trình duyệt này. Không tải lên, không cần quyền Google Drive.</span>
                  <input type="file" className="hidden" accept=".pdf" onChange={handleLocalOpen} />
                </label>
                <label className="group text-left rounded-2xl border border-slate-200 bg-white p-4 cursor-pointer hover:border-indigo-300 transition-colors">
                  <span className="flex items-center gap-2 font-semibold text-slate-800"><CloudUpload className="w-5 h-5 text-indigo-600" />Lưu lên Google Drive</span>
                  <span className="block mt-1.5 text-[13px] leading-relaxed text-slate-500">Mở lại trên máy khác, chia sẻ cho đồng nghiệp. Lần đầu MedTran sẽ hỏi quyền Drive.</span>
                  <input type="file" className="hidden" accept=".pdf" onChange={handleUploadFile} />
                </label>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-center gap-2 text-[12px]">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700"><span className="w-1.5 h-1.5 rounded-full bg-indigo-600" />Dịch thường</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-teal-50 text-teal-700"><span className="w-1.5 h-1.5 rounded-full bg-teal-600" />Giữ định dạng</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-700"><span className="w-1.5 h-1.5 rounded-full bg-amber-500" />Tóm tắt</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-fuchsia-50 text-fuchsia-700"><span className="w-1.5 h-1.5 rounded-full bg-fuchsia-600" />Thuật ngữ</span>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {/* Folders */}
            {sortedFolders.map(folder => (
              <motion.div 
                key={folder.id}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                className="group relative bg-white border border-slate-100 rounded-2xl p-4 hover:border-indigo-200 hover:shadow-xl transition cursor-pointer"
                onClick={() => navigateToFolder(folder.id, folder.name)}
              >
                <div className="flex flex-col items-center gap-3">
                  <div className="bg-amber-100 p-3 rounded-xl group-hover:bg-amber-200 transition-colors">
                    <Folder className="text-amber-600 w-8 h-8" />
                  </div>
                  <span className="text-xs font-semibold text-slate-700 text-center truncate w-full">
                    {folder.name}
                  </span>
                </div>
                <div className="absolute top-2 right-2 flex flex-col gap-1 z-10">
                  <button 
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenuId(activeMenuId === folder.id ? null : folder.id);
                    }}
                    aria-label="Tuỳ chọn thư mục"
                    className="p-1.5 bg-white rounded-lg text-slate-400 hover:text-indigo-500 shadow-sm border border-slate-100 flex items-center justify-center sm:opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <MoreVertical className="w-3.5 h-3.5" />
                  </button>
                  
                  <div className={cn(
                    "absolute right-0 top-full mt-2 w-44 bg-white rounded-2xl shadow-xl border border-slate-100 py-1.5 z-50 flex flex-col gap-0.5 transition origin-top-right",
                    activeMenuId === folder.id ? "opacity-100 scale-100" : "opacity-0 scale-95 pointer-events-none"
                  )}>
                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowMoveModal({ id: folder.id, type: 'folder' });
                        setActiveMenuId(null);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-indigo-600 flex items-center gap-2.5 transition-colors"
                    >
                      <Move className="w-4 h-4 text-slate-400" />
                      <span>Di chuyển</span>
                    </button>
                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenameValue(folder.name);
                        setShowRenameModal({ id: folder.id, name: folder.name, type: 'folder' });
                        setActiveMenuId(null);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-indigo-600 flex items-center gap-2.5 transition-colors"
                    >
                      <Edit className="w-4 h-4 text-slate-400" />
                      <span>Đổi tên</span>
                    </button>
                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowDeleteConfirm({ id: folder.id, type: 'folder', name: folder.name });
                        setActiveMenuId(null);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-semibold text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 transition-colors"
                    >
                      <Trash2 className="w-4 h-4 text-rose-500" />
                      <span>Xóa</span>
                    </button>
                  </div>
                </div>
              </motion.div>
            ))}

            {/* Files */}
            {sortedFiles.map(file => (
              <motion.div 
                key={file.id}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                className={cn(
                  "group relative bg-white border border-slate-100 rounded-2xl p-4 hover:border-indigo-200 hover:shadow-xl  transition cursor-pointer",
                  openingFileId === file.id && "border-indigo-500  bg-indigo-50/30"
                )}
                onClick={() => {
                  if (openingFileId) return;
                  setOpeningFileId(file.id);
                  onFileSelect(file);
                }}
              >
                <div className="flex flex-col items-center gap-3">
                  <div className={cn(
                    "p-3 rounded-xl transition-colors",
                    openingFileId === file.id ? "bg-indigo-600" : "bg-indigo-50 group-hover:bg-indigo-100"
                  )}>
                    {openingFileId === file.id ? (
                      <Loader2 className="w-8 h-8 animate-spin text-white" />
                    ) : (
                      <FileText className="text-indigo-600 w-8 h-8" />
                    )}
                  </div>
                  <span className={cn(
                    "text-xs font-semibold text-center truncate w-full",
                    openingFileId === file.id ? "text-indigo-700" : "text-slate-700"
                  )}>
                    {file.name}
                  </span>
                  <span className="text-[10px] text-slate-400 font-medium">
                    {(file.size / 1024 / 1024).toFixed(2)} MB
                  </span>
                </div>
                <div className="absolute top-2 right-2 flex flex-col gap-1 z-10">
                  <button 
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenuId(activeMenuId === file.id ? null : file.id);
                    }}
                    aria-label="Tuỳ chọn tệp"
                    className="p-1.5 bg-white rounded-lg text-slate-400 hover:text-indigo-500 shadow-sm border border-slate-100 flex items-center justify-center sm:opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <MoreVertical className="w-3.5 h-3.5" />
                  </button>

                  <div className={cn(
                    "absolute right-0 top-full mt-2 w-48 bg-white rounded-2xl shadow-xl border border-slate-100 py-1.5 z-50 flex flex-col gap-0.5 transition origin-top-right",
                    activeMenuId === file.id ? "opacity-100 scale-100" : "opacity-0 scale-95 pointer-events-none"
                  )}>
                    {(file.driveFileId || file.downloadUrl) && (
                      <button 
                        onClick={async (e) => {
                          e.stopPropagation();
                          setDownloadingFileId(file.id);
                          try {
                            if (file.driveFileId) {
                              const buf = await downloadDriveFileAsArrayBuffer(file.driveFileId, { name: file.name });
                              const blob = new Blob([buf], { type: 'application/pdf' });
                              saveAs(blob, file.name);
                              void logDocAction('download', { docId: file.id, docName: file.name });
                            } else if (file.downloadUrl) {
                              // v10.3: không fetch URL tuỳ ý lấy từ Firestore
                              if (!isSafeDownloadUrl(file.downloadUrl)) throw new Error('Liên kết tải tệp không hợp lệ');
                              const res = await fetch(file.downloadUrl);
                              const blob = await res.blob();
                              saveAs(blob, file.name);
                              void logDocAction('download', { docId: file.id, docName: file.name });
                            }
                          } catch (err: any) {
                            console.error("Lỗi khi tải file:", err);
                            void logDocAction('download', { docId: file.id, docName: file.name, ok: false, detail: errText(err) });
                            void showAlert("Không thể tải file: " + (err.message || "Lỗi mạng"));
                          } finally {
                            setDownloadingFileId(null);
                            setActiveMenuId(null);
                          }
                        }}
                        disabled={downloadingFileId === file.id}
                        className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-emerald-600 flex items-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50"
                        title="Tải trực tiếp file PDF về máy tính"
                      >
                        {downloadingFileId === file.id ? (
                          <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                        ) : (
                          <Download className="w-4 h-4 text-emerald-600" />
                        )}
                        <span>{downloadingFileId === file.id ? "Đang tải về..." : "Tải về (PDF gốc)"}</span>
                      </button>
                    )}
                    {onBulkTranslate && viewMode === 'my' && (
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          onBulkTranslate(file);
                          setActiveMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-indigo-600 flex items-center gap-2.5 transition-colors"
                      >
                        <Zap className="w-4 h-4 text-amber-500" />
                        <span>Dịch toàn bộ</span>
                      </button>
                    )}
                    {onAddToNotebook && (
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddToNotebook(file);
                          setActiveMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-600 hover:bg-indigo-50 hover:text-indigo-600 flex items-center gap-2.5 transition-colors cursor-pointer"
                        title="Thêm tài liệu này vào Notebook AI Workspace"
                      >
                        <Bot className="w-4 h-4 text-indigo-600" />
                        <span>Thêm vào Notebook AI</span>
                      </button>
                    )}
                    {viewMode === 'my' && (
                      <>
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowShareModal({ id: file.id, type: 'file', name: file.name });
                            setActiveMenuId(null);
                          }}
                          className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-indigo-600 flex items-center gap-2.5 transition-colors"
                        >
                          <Share2 className="w-4 h-4 text-slate-400" />
                          <span>Chia sẻ</span>
                        </button>
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowMoveModal({ id: file.id, type: 'file' });
                            setActiveMenuId(null);
                          }}
                          className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-indigo-600 flex items-center gap-2.5 transition-colors"
                        >
                          <Move className="w-4 h-4 text-slate-400" />
                          <span>Di chuyển</span>
                        </button>
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenameValue(file.name);
                            setShowRenameModal({ id: file.id, name: file.name, type: 'file' });
                            setActiveMenuId(null);
                          }}
                          className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-indigo-600 flex items-center gap-2.5 transition-colors"
                        >
                          <Edit className="w-4 h-4 text-slate-400" />
                          <span>Đổi tên</span>
                        </button>
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowDeleteConfirm({ id: file.id, type: 'file', name: file.name });
                            setActiveMenuId(null);
                          }}
                          className="w-full px-3.5 py-2 text-left text-xs font-semibold text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 transition-colors"
                        >
                          <Trash2 className="w-4 h-4 text-rose-500" />
                          <span>Xóa</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {/* Move Modal */}
      <AnimatePresence>
        {showMoveModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowMoveModal(null)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[80dvh]"
            >
              <div className="p-6 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-xl font-display font-semibold text-slate-800">{viewMode === 'shared' ? 'Lưu bản sao vào...' : 'Di chuyển tới...'}</h3>
                <button onClick={() => setShowMoveModal(null)} className="p-2 hover:bg-slate-50 rounded-full transition-colors">
                  <X className="w-5 h-5 text-slate-400" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-2">
                <button 
                  onClick={() => handleMoveItem(null)}
                  className="w-full flex items-center gap-3 p-3 hover:bg-slate-50 rounded-2xl transition text-left group"
                >
                  <div className="bg-slate-100 p-2 rounded-xl group-hover:bg-indigo-100 transition-colors">
                    <Home className="w-5 h-5 text-slate-500 group-hover:text-indigo-600" />
                  </div>
                  <span className="text-sm font-semibold text-slate-700">Của tôi (thư mục gốc)</span>
                </button>
                {myFolders.filter(f => f.id !== showMoveModal.id).map(folder => (
                  <button 
                    key={folder.id}
                    onClick={() => handleMoveItem(folder.id)}
                    className="w-full flex items-center gap-3 p-3 hover:bg-slate-50 rounded-2xl transition text-left group"
                  >
                    <div className="bg-amber-50 p-2 rounded-xl group-hover:bg-amber-100 transition-colors">
                      <Folder className="w-5 h-5 text-amber-600" />
                    </div>
                    <span className="text-sm font-semibold text-slate-700">{folder.name}</span>
                  </button>
                ))}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Rename Modal */}
      <AnimatePresence>
        {showRenameModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowRenameModal(null)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-sm rounded-2xl shadow-2xl overflow-hidden p-8"
            >
              <h3 className="text-xl font-display font-semibold text-slate-800 mb-6">Đổi tên {showRenameModal.type === 'file' ? 'tệp' : 'thư mục'}</h3>
              <input 
                type="text" 
                placeholder="Tên mới" 
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                autoFocus
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition text-sm mb-6"
              />
              <div className="flex gap-3">
                <button 
                  onClick={() => setShowRenameModal(null)}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold text-slate-500 hover:bg-slate-100 transition-colors"
                >
                  Hủy
                </button>
                <button 
                  onClick={handleRename}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition shadow-lg"
                >
                  Lưu
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {showDeleteConfirm && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowDeleteConfirm(null)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-sm rounded-2xl shadow-2xl overflow-hidden p-8"
            >
              <div className="bg-rose-50 w-16 h-16 rounded-2xl flex items-center justify-center mb-6 mx-auto">
                <Trash2 className="w-8 h-8 text-rose-500" />
              </div>
              <h3 className="text-xl font-display font-semibold text-slate-800 mb-2 text-center">Xác nhận xóa?</h3>
              <p className="text-slate-500 text-sm text-center mb-8">
                Bạn có chắc chắn muốn xóa {showDeleteConfirm.type === 'file' ? 'tệp' : 'thư mục'} <span className="font-semibold text-slate-700">"{showDeleteConfirm.name}"</span>? Hành động này không thể hoàn tác.
              </p>
              <div className="flex gap-3">
                <button 
                  onClick={() => setShowDeleteConfirm(null)}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold text-slate-500 hover:bg-slate-100 transition-colors"
                >
                  Hủy
                </button>
                <button 
                  onClick={handleDeleteItem}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold bg-rose-500 text-white hover:bg-rose-600 transition shadow-lg"
                >
                  Xóa ngay
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Share Modal */}
      <AnimatePresence>
        {showShareModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowShareModal(null)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden p-8"
            >
              <div className="bg-indigo-50 w-16 h-16 rounded-2xl flex items-center justify-center mb-6 mx-auto">
                <Share2 className="w-8 h-8 text-indigo-500" />
              </div>
              <h3 className="text-xl font-display font-semibold text-slate-800 mb-2 text-center">Chia sẻ tài liệu</h3>
              <p className="text-slate-500 text-sm text-center mb-6">
                Chia sẻ <span className="font-semibold text-slate-700">"{showShareModal.name}"</span> với người dùng khác qua email.
              </p>
              
              <div className="space-y-4 mb-8">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-400 mb-1.5 ml-1">Email người nhận</label>
                  <input 
                    type="email" 
                    placeholder="example@gmail.com" 
                    value={shareEmail}
                    onChange={(e) => setShareEmail(e.target.value)}
                    autoFocus
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition text-sm"
                  />
                </div>
              </div>

              <div className="flex gap-3">
                <button 
                  onClick={() => setShowShareModal(null)}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold text-slate-500 hover:bg-slate-100 transition-colors"
                >
                  Hủy
                </button>
                <button 
                  onClick={handleShare}
                  disabled={isSharing || !shareEmail.trim()}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {isSharing && <Loader2 className="w-4 h-4 animate-spin" />}
                  Chia sẻ ngay
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* New Folder Modal */}
      <AnimatePresence>
        {showNewFolderModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setShowNewFolderModal(false);
                setNewFolderName('');
              }}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.form 
              onSubmit={(e) => {
                e.preventDefault();
                handleCreateFolder();
              }}
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-sm rounded-2xl shadow-2xl overflow-hidden p-8"
            >
              <h3 className="text-xl font-display font-semibold text-slate-800 mb-6">Tạo thư mục mới</h3>
              <input 
                type="text" 
                placeholder="Tên thư mục" 
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                autoFocus
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition text-sm mb-6"
              />
              <div className="flex gap-3">
                <button 
                  type="button"
                  onClick={() => {
                    setShowNewFolderModal(false);
                    setNewFolderName('');
                  }}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold text-slate-500 hover:bg-slate-100 transition-colors"
                >
                  Hủy
                </button>
                <button 
                  type="submit"
                  disabled={isCreatingFolder || !newFolderName.trim()}
                  className="flex-1 px-6 py-3 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition shadow-lg disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {isCreatingFolder ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    'Tạo mới'
                  )}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
