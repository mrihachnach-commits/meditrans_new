import React, { useState } from 'react';
import { GoogleAuthProvider, EmailAuthProvider, reauthenticateWithPopup, reauthenticateWithCredential } from 'firebase/auth';
import { AlertTriangle, Loader2, Trash2, ShieldAlert, Check } from 'lucide-react';
import { auth } from '../../firebase';
import { trashMedTranDriveFolders } from '../../services/googleDriveService';
import { askConfirm } from '../ConfirmDialog';

const CONFIRM_PHRASE = 'XÓA TOÀN BỘ';

interface Props {
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
}

/**
 * Vùng nguy hiểm — chỉ quản trị viên chính thấy được (máy chủ kiểm tra lại quyền).
 * Đặt lại toàn bộ Firebase: xoá mọi dữ liệu và tài khoản, chỉ giữ tài khoản quản trị viên chính
 * và dữ liệu trang web công khai (bài viết, trang, tác giả, bình luận, tin nhắn liên hệ — xem KEEP_COLLECTIONS).
 */
export const FactoryResetPanel: React.FC<Props> = ({ showToast }) => {
  const [phrase, setPhrase] = useState('');
  const [keepSystemKeys, setKeepSystemKeys] = useState(false);
  const [trashDrive, setTrashDrive] = useState(true);
  const [password, setPassword] = useState('');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string[]>([]);

  const user = auth.currentUser;
  const usesGoogle = !!user?.providerData.some(p => p.providerId === 'google.com');
  const usesPassword = !usesGoogle && !!user?.providerData.some(p => p.providerId === 'password');
  const ready = phrase.trim() === CONFIRM_PHRASE && (!usesPassword || password.length >= 6) && !running;

  const log = (line: string) => setProgress(prev => [...prev, line]);

  const run = async () => {
    if (!user || !ready) return;
    if (!await askConfirm('Lần xác nhận cuối: toàn bộ dữ liệu của mọi người dùng sẽ bị xoá vĩnh viễn và không thể khôi phục. Tiếp tục?')) return;
    setRunning(true);
    setProgress([]);
    try {
      // 1. Đăng nhập lại để chứng minh đúng là quản trị viên đang ngồi trước máy
      log('Xác nhận đăng nhập lại…');
      if (usesGoogle) {
        await reauthenticateWithPopup(user, new GoogleAuthProvider());
      } else if (usesPassword && user.email) {
        await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
      }
      const token = await user.getIdToken(true);

      // 2. Xoá trên máy chủ theo từng đợt
      let total = { docs: 0, accounts: 0 };
      for (let round = 1; round <= 200; round++) {
        log(`Đang xoá dữ liệu trên máy chủ (đợt ${round})…`);
        const r = await fetch('/api/admin/factory-reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ confirm: CONFIRM_PHRASE, keepSystemKeys }),
        });
        const data = await r.json().catch(() => ({}));
        if (r.status === 429 || data?.code === 'QUOTA_EXCEEDED') {
          // Hết hạn mức Firebase trong ngày: dừng hẳn, không gọi lại (mỗi lần gọi lại lại tốn thêm lượt đọc)
          log(`Đã xoá ${total.docs} mục dữ liệu, ${total.accounts} tài khoản trước khi hết hạn mức.`);
          throw new Error(data?.error || 'Firebase đã hết hạn mức trong ngày. Thử lại sau 15:00 (giờ Việt Nam).');
        }
        if (!r.ok) throw new Error(data?.error || `Lỗi máy chủ ${r.status}`);
        total = { docs: total.docs + (data?.deleted?.docs || 0), accounts: total.accounts + (data?.deleted?.accounts || 0) };
        if (data?.done) {
          if (data?.mysql === 'ok') log('Đã xoá toàn bộ bản dịch trên máy chủ MySQL.');
          else if (data?.mysql === 'error') log('Chưa xoá được bản dịch trên máy chủ MySQL (hosting không phản hồi). Kiểm tra TRANSLATION_API_PURGE_SECRET rồi bấm lại.');
          break;
        }
        if (round === 200) throw new Error('Quá nhiều đợt xoá. Hãy bấm lại để tiếp tục phần còn lại.');
      }
      log(`Đã xoá ${total.docs} mục dữ liệu và ${total.accounts} tài khoản đăng nhập.`);

      // 3. Thư mục MedTran trên Google Drive của chính quản trị viên → thùng rác
      if (trashDrive) {
        try {
          const n = await trashMedTranDriveFolders();
          log(n ? `Đã chuyển ${n} thư mục MedTran trên Google Drive của bạn vào thùng rác.` : 'Không tìm thấy thư mục MedTran trên Google Drive của bạn.');
        } catch (e: any) {
          log(`Chưa xoá được thư mục Google Drive: ${e?.message || 'chưa kết nối Drive'}. Bạn có thể xoá tay thư mục "MedTran".`);
        }
      }

      // 4. Bộ đệm trên trình duyệt này
      try {
        Object.keys(localStorage).filter(k => /^(mediTrans_|meditrans)/i.test(k)).forEach(k => localStorage.removeItem(k));
        indexedDB.deleteDatabase('MediTransCacheDB');
      } catch { /* bỏ qua */ }
      log('Đã xoá bộ đệm bản dịch trên trình duyệt này. Trang sẽ tải lại sau vài giây.');
      showToast('Đã đặt lại toàn bộ hệ thống.', 'success');
      setTimeout(() => window.location.reload(), 4000);
    } catch (e: any) {
      const msg = e?.code === 'auth/popup-closed-by-user' ? 'Bạn đã đóng cửa sổ đăng nhập lại — chưa xoá gì.'
        : e?.code === 'auth/wrong-password' || e?.code === 'auth/invalid-credential' ? 'Mật khẩu không đúng — chưa xoá gì.'
        : (e?.message || 'Lỗi không xác định');
      log(`Dừng lại: ${msg}`);
      showToast('Đặt lại thất bại: ' + msg, 'error');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-5 max-w-3xl">
      <div className="border border-rose-200 bg-rose-50/60 rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <span className="w-8 h-8 rounded-lg bg-rose-100 text-rose-600 flex items-center justify-center"><ShieldAlert className="w-4 h-4" /></span>
          <h3 className="text-base font-semibold text-rose-900">Đặt lại toàn bộ hệ thống</h3>
        </div>
        <p className="text-[13px] text-rose-900/80">Thao tác này không thể hoàn tác. Chỉ quản trị viên chính thấy và dùng được mục này.</p>
        <div className="grid sm:grid-cols-2 gap-3 text-[13px]">
          <div className="bg-white border border-rose-100 rounded-xl p-3 space-y-1.5">
            <p className="font-medium text-slate-800">Sẽ bị xoá</p>
            <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
              <li>Mọi tài khoản đăng nhập khác (kể cả Level 4–5 khác)</li>
              <li>Mọi tài liệu, bản dịch, bản dịch giữ định dạng, tóm tắt, thư mục — của tất cả mọi người, kể cả của bạn</li>
              <li>Mọi API key cá nhân, lượt dùng, hạn mức, danh sách đen</li>
              <li>Kho key hệ thống (trừ khi chọn giữ lại bên dưới)</li>
            </ul>
          </div>
          <div className="bg-white border border-rose-100 rounded-xl p-3 space-y-1.5">
            <p className="font-medium text-slate-800">Được giữ</p>
            <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
              <li>Tài khoản quản trị viên chính (đăng nhập + quyền Level 5)</li>
              <li>Nhật ký thao tác quản trị</li>
              <li>Trang web công khai: landing page, bài viết, trang Nâng cấp / Liên hệ, tác giả, bình luận, tin nhắn liên hệ</li>
            </ul>
            <p className="font-medium text-slate-800 pt-1">Không xoá được từ web</p>
            <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
              <li>Tệp PDF trong Google Drive của từng người dùng khác (nằm trong Drive riêng của họ)</li>
            </ul>
          </div>
        </div>

        <label className="flex items-center gap-2 text-[13px] text-slate-700">
          <input type="checkbox" checked={trashDrive} onChange={e => setTrashDrive(e.target.checked)} disabled={running} className="w-4 h-4 accent-rose-600" />
          Chuyển thư mục "MedTran" trên Google Drive của tôi vào thùng rác (khôi phục được trong 30 ngày)
        </label>
        <label className="flex items-center gap-2 text-[13px] text-slate-700">
          <input type="checkbox" checked={keepSystemKeys} onChange={e => setKeepSystemKeys(e.target.checked)} disabled={running} className="w-4 h-4 accent-rose-600" />
          Giữ lại kho key hệ thống
        </label>

        {usesPassword && (
          <div>
            <label className="text-[12px] text-slate-600">Mật khẩu tài khoản quản trị (để xác nhận)</label>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} disabled={running} autoComplete="current-password"
              className="mt-1 w-full sm:w-72 px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-rose-400" />
          </div>
        )}

        <div>
          <label className="text-[12px] text-slate-600">Gõ <span className="font-mono font-medium text-rose-700">{CONFIRM_PHRASE}</span> để xác nhận</label>
          <input value={phrase} onChange={e => setPhrase(e.target.value)} disabled={running} spellCheck={false} autoComplete="off"
            className="mt-1 w-full sm:w-72 px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm font-mono outline-none focus:ring-2 focus:ring-rose-400" />
        </div>

        <button onClick={run} disabled={!ready}
          className="inline-flex items-center gap-2 h-10 px-4 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
          {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
          Đặt lại toàn bộ hệ thống
        </button>
      </div>

      {progress.length > 0 && (
        <div className="border border-slate-200 bg-white rounded-2xl p-4 space-y-1.5">
          {progress.map((p, i) => (
            <p key={i} className="text-[13px] text-slate-700 flex items-start gap-2">
              {p.startsWith('Dừng lại') ? <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" /> : <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
              <span>{p}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
};
