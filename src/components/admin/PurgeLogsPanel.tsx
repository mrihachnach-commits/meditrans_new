/** v12.20: Xoá toàn bộ nhật ký (chỉ quản trị viên chính) — nhật ký cũ có thể chứa key do nhà cung cấp AI trả về trong thông báo lỗi */
import React from 'react';
import { Eraser, Loader2 } from 'lucide-react';
import { readApiJson } from '../../lib/apiError';
import { askConfirm } from '../ConfirmDialog';

const TARGETS: Array<{ id: string; label: string; hint: string }> = [
  { id: 'errors', label: 'Nhật ký lỗi máy chủ', hint: 'Kiểm tra hệ thống → lỗi gần đây (MySQL)' },
  { id: 'translationErrors', label: 'Nhật ký lỗi dịch', hint: 'Thống kê dịch → lỗi dịch' },
  { id: 'adminLogs', label: 'Nhật ký quản trị', hint: 'Ai đã làm gì, lúc nào' },
  { id: 'docActivity', label: 'Nhật ký tài liệu', hint: 'Xem, lưu, chia sẻ tài liệu' },
];
const LABEL: Record<string, string> = Object.fromEntries(TARGETS.map(t => [t.id, t.label]));

export const PurgeLogsPanel: React.FC<{ showToast: (m: string, t: 'success' | 'error' | 'info') => void; getIdToken: () => Promise<string> }> = ({ showToast, getIdToken }) => {
  const [sel, setSel] = React.useState<Set<string>>(new Set(TARGETS.map(t => t.id)));
  const [busy, setBusy] = React.useState(false);
  const run = async () => {
    if (!sel.size) return;
    if (!await askConfirm(`Xoá vĩnh viễn: ${[...sel].map(t => LABEL[t]).join(', ')}? Không khôi phục được.`)) return;
    setBusy(true);
    try {
      const token = await getIdToken();
      const r = await fetch('/api/admin/diagnostics', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'purgeLogs', targets: [...sel] }) });
      const j = await readApiJson(r);
      showToast(`Đã xoá: ${Object.entries(j.result || {}).map(([k, v]) => `${LABEL[k] || k} ${typeof v === 'number' ? `${v} mục` : v}`).join(' · ')}`, 'success');
    } catch (e: any) { showToast(e?.message || 'Không xoá được nhật ký.', 'error'); }
    finally { setBusy(false); }
  };
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 mb-6">
      <div>
        <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2"><Eraser className="w-4 h-4 text-rose-600" />Xoá toàn bộ nhật ký</h3>
        <p className="text-xs text-slate-500 mt-1">Từ v12.20, mọi chuỗi giống key / token đều được che trước khi ghi và khi hiển thị. Nhật ký ghi trước đó có thể còn chứa key do nhà cung cấp AI trả về trong thông báo lỗi: xoá để chắc chắn. Không ảnh hưởng tài khoản, tài liệu, bản dịch hay key.</p>
      </div>
      <div className="grid sm:grid-cols-2 gap-2">
        {TARGETS.map(t => (
          <label key={t.id} className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50">
            <input type="checkbox" className="mt-0.5" checked={sel.has(t.id)} onChange={e => setSel(s => { const n = new Set(s); e.target.checked ? n.add(t.id) : n.delete(t.id); return n; })} />
            <span><span className="text-sm text-slate-800 block">{t.label}</span><span className="text-xs text-slate-500">{t.hint}</span></span>
          </label>
        ))}
      </div>
      <button type="button" onClick={run} disabled={busy || !sel.size} className="h-9 px-4 rounded-lg bg-rose-600 text-white text-sm font-medium inline-flex items-center gap-2 hover:bg-rose-700 disabled:opacity-50">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eraser className="w-4 h-4" />}Xoá nhật ký đã chọn
      </button>
    </section>
  );
};
