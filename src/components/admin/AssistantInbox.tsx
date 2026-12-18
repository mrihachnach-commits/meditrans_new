/**
 * v12.3: Quản trị → Hội thoại & góp ý (Quản trị Level 5+).
 *  - Hội thoại: mọi cuộc trò chuyện với trợ lý MedTran (assistantChats) — xem câu hỏi/câu trả lời, câu bị chấm "Chưa đúng",
 *    đánh dấu đã xem, ghi chú, xoá; xoá hàng loạt hội thoại cũ.
 *  - Góp ý: góp ý người dùng gửi và các lượt chấm câu trả lời (feedback) — đổi trạng thái, ghi chú, xoá.
 * Chỉ máy chủ ghi dữ liệu này; quy tắc Firestore chỉ cho Quản trị sửa vài trường quản lý.
 */
import React from 'react';
import {
  collection, query, orderBy, limit, startAfter, getDocs, getDoc, doc, updateDoc, deleteDoc, where, writeBatch, Timestamp,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { MessagesSquare, MessageSquarePlus, ThumbsUp, ThumbsDown, Trash2, Loader2, CheckCircle2, Circle, ChevronDown, ChevronRight, RefreshCw, Globe, AppWindow } from 'lucide-react';
import { db, auth } from '../../firebase';
import { logAdminAction } from '../../services/adminLog';
import { staffCan } from '../../services/staffAccess';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
const PAGE = 30;

const toDate = (v: any): Date | null => (v?.toDate ? v.toDate() : typeof v === 'number' ? new Date(v) : null);
const fmt = (v: any) => { const d = toDate(v); return d ? d.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'; };
const card = 'rounded-2xl border border-slate-200 bg-white';
const pill = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium';

const WhereTag: React.FC<{ where?: string }> = ({ where }) => where === 'app'
  ? <span className={`${pill} bg-indigo-50 text-indigo-700`}><AppWindow className="w-3 h-3" />Ứng dụng</span>
  : <span className={`${pill} bg-teal-50 text-teal-700`}><Globe className="w-3 h-3" />Trang web</span>;

/* ------------------------------ Hội thoại ------------------------------ */
const Chats: React.FC<{ showToast: Toast; focusId: string | null; onFocused: () => void }> = ({ showToast, focusId, onFocused }) => {
  const [rows, setRows] = React.useState<QueryDocumentSnapshot<DocumentData>[]>([]);
  const [cursor, setCursor] = React.useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [more, setMore] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [open, setOpen] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState<'all' | 'down' | 'new' | 'landing' | 'app'>('all');
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  const [purging, setPurging] = React.useState(false);

  const load = React.useCallback(async (reset: boolean) => {
    setLoading(true);
    try {
      const base = collection(db, 'assistantChats');
      const q = reset || !cursor ? query(base, orderBy('updatedAt', 'desc'), limit(PAGE)) : query(base, orderBy('updatedAt', 'desc'), startAfter(cursor), limit(PAGE));
      const snap = await getDocs(q);
      setRows(r => (reset ? snap.docs : [...r, ...snap.docs]));
      setCursor(snap.docs[snap.docs.length - 1] || null);
      setMore(snap.docs.length === PAGE);
    } catch {
      showToast('Không đọc được hội thoại (cần đăng quy tắc Firestore v12.3).', 'error');
    } finally { setLoading(false); }
  }, [cursor, showToast]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(() => { load(true); }, []);
  React.useEffect(() => {
    if (!focusId || loading) return;
    if (rows.some(r => r.id === focusId)) { setOpen(focusId); setFilter('all'); onFocused(); return; }
    getDoc(doc(db, 'assistantChats', focusId)).then(d => {
      if (d.exists()) { setRows(rs => [d as any, ...rs]); setOpen(focusId); setFilter('all'); }
      else showToast('Hội thoại này đã bị xoá.', 'info');
      onFocused();
    }).catch(() => onFocused());
  }, [focusId, rows, loading, onFocused, showToast]);

  const data = (r: QueryDocumentSnapshot<DocumentData>) => r.data() as any;
  const downs = (d: any) => Object.values(d.ratings || {}).filter(v => v === 'down').length;
  const ups = (d: any) => Object.values(d.ratings || {}).filter(v => v === 'up').length;
  const shown = rows.filter(r => {
    const d = data(r);
    if (filter === 'down') return downs(d) > 0;
    if (filter === 'new') return !d.reviewed;
    if (filter === 'landing' || filter === 'app') return d.where === filter;
    return true;
  });

  const patch = async (id: string, p: any) => {
    try {
      await updateDoc(doc(db, 'assistantChats', id), p);
      logAdminAction('assistant-chat', 'reviewed' in p ? `Đánh dấu hội thoại ${id} ${p.reviewed ? 'đã xem' : 'chưa xem'}` : `Ghi chú hội thoại ${id}`);
      setRows(rs => rs.map(r => (r.id === id ? ({ ...r, data: () => ({ ...r.data(), ...p }) } as any) : r)));
    } catch { showToast('Không lưu được.', 'error'); }
  };
  const remove = async (id: string) => {
    if (!window.confirm('Xoá hội thoại này?')) return;
    try { await deleteDoc(doc(db, 'assistantChats', id)); logAdminAction('assistant-chat', `Xoá hội thoại ${id}`); setRows(rs => rs.filter(r => r.id !== id)); showToast('Đã xoá hội thoại.', 'success'); }
    catch { showToast('Không xoá được.', 'error'); }
  };
  const purgeOld = async () => {
    if (!window.confirm('Xoá mọi hội thoại không có tin mới trong 90 ngày qua?')) return;
    setPurging(true);
    try {
      const cutoff = Timestamp.fromMillis(Date.now() - 90 * 86400_000);
      let total = 0;
      for (let round = 0; round < 20; round++) {
        const snap = await getDocs(query(collection(db, 'assistantChats'), where('updatedAt', '<', cutoff), limit(200)));
        if (snap.empty) break;
        const b = writeBatch(db); snap.docs.forEach(d => b.delete(d.ref)); await b.commit();
        total += snap.size;
      }
      if (total) logAdminAction('assistant-chat', `Xoá ${total} hội thoại cũ hơn 90 ngày`);
      showToast(total ? `Đã xoá ${total} hội thoại cũ.` : 'Không có hội thoại nào cũ hơn 90 ngày.', 'success');
      load(true);
    } catch { showToast('Không xoá được hội thoại cũ.', 'error'); }
    finally { setPurging(false); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {([['all', 'Tất cả'], ['new', 'Chưa xem'], ['down', 'Có câu bị chấm "Chưa đúng"'], ['landing', 'Trang web'], ['app', 'Ứng dụng']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors ${filter === k ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>{l}</button>
        ))}
        <span className="flex-1" />
        <button type="button" onClick={() => load(true)} className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"><RefreshCw className="w-3.5 h-3.5" />Tải lại</button>
        {staffCan('delete') && <button type="button" onClick={purgeOld} disabled={purging} className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 text-xs text-rose-700 hover:bg-rose-50 disabled:opacity-50">{purging ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}Xoá hội thoại cũ hơn 90 ngày</button>}
      </div>
      <p className="text-[11px] text-slate-500">Bộ lọc áp dụng trên các hội thoại đã tải. Mỗi hội thoại lưu tối đa 80 lượt hỏi–đáp; chuỗi giống key được ẩn trước khi lưu.</p>

      {!rows.length && !loading && <div className={`${card} p-8 text-center text-sm text-slate-500`}>Chưa có hội thoại nào.</div>}

      <ul className="space-y-2">
        {shown.map(r => {
          const d = data(r); const isOpen = open === r.id; const nd = downs(d), nu = ups(d);
          return (
            <li key={r.id} className={`${card} overflow-hidden ${nd ? 'border-l-4 border-l-rose-400' : ''}`}>
              <button type="button" onClick={() => setOpen(isOpen ? null : r.id)} className="w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-slate-50">
                {isOpen ? <ChevronDown className="w-4 h-4 mt-0.5 text-slate-400 shrink-0" /> : <ChevronRight className="w-4 h-4 mt-0.5 text-slate-400 shrink-0" />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900 truncate">{d.firstQ || '(không có câu hỏi)'}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    <WhereTag where={d.where} />
                    <span>{d.email || 'Khách chưa đăng nhập'}</span>
                    <span className="tabular-nums">{d.n || 0} câu hỏi</span>
                    <span className="tabular-nums">{fmt(d.updatedAt)}</span>
                    {nu > 0 && <span className={`${pill} bg-emerald-50 text-emerald-700`}><ThumbsUp className="w-3 h-3" />{nu}</span>}
                    {nd > 0 && <span className={`${pill} bg-rose-50 text-rose-700`}><ThumbsDown className="w-3 h-3" />{nd}</span>}
                    {d.reviewed ? <span className={`${pill} bg-slate-100 text-slate-600`}><CheckCircle2 className="w-3 h-3" />Đã xem</span> : <span className={`${pill} bg-amber-50 text-amber-700`}>Mới</span>}
                  </div>
                </div>
              </button>
              {isOpen && (
                <div className="border-t border-slate-100 px-4 py-4 space-y-4 bg-slate-50/60">
                  <ol className="space-y-3">
                    {(d.turns || []).map((t: any, i: number) => {
                      const rt = d.ratings?.[i];
                      return (
                        <li key={i} className={`rounded-xl border bg-white p-3 ${rt === 'down' ? 'border-rose-200' : 'border-slate-200'}`}>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 mb-2">
                            <span className="font-mono">#{i + 1}</span><span className="tabular-nums">{fmt(t.at)}</span>{t.page && <span className="font-mono">{t.page}</span>}
                            {rt === 'up' && <span className={`${pill} bg-emerald-50 text-emerald-700`}><ThumbsUp className="w-3 h-3" />Hữu ích</span>}
                            {rt === 'down' && <span className={`${pill} bg-rose-50 text-rose-700`}><ThumbsDown className="w-3 h-3" />Chưa đúng</span>}
                            {t.flag === 'key' && <span className={`${pill} bg-amber-50 text-amber-700`}>Người dùng dán key</span>}
                          </div>
                          <p className="text-sm text-slate-900 whitespace-pre-wrap"><b className="text-indigo-700">Hỏi:</b> {t.q}</p>
                          <p className="mt-2 text-sm text-slate-700 whitespace-pre-wrap"><b className="text-teal-700">MedTran:</b> {t.a}</p>
                        </li>
                      );
                    })}
                  </ol>
                  {(d.n || 0) > (d.turns || []).length && <p className="text-[11px] text-slate-500">Còn {(d.n || 0) - (d.turns || []).length} câu hỏi sau không được lưu chi tiết (vượt 80 lượt).</p>}
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5" htmlFor={`note-${r.id}`}>Ghi chú của quản trị (ví dụ: cần bổ sung kiến thức gì)</label>
                    <textarea id={`note-${r.id}`} rows={2} maxLength={2000} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                      value={notes[r.id] ?? d.adminNote ?? ''} onChange={e => setNotes(n => ({ ...n, [r.id]: e.target.value }))} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => patch(r.id, { adminNote: (notes[r.id] ?? d.adminNote ?? '').slice(0, 2000) }).then(() => showToast('Đã lưu ghi chú.', 'success'))} className="h-9 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">Lưu ghi chú</button>
                    <button type="button" onClick={() => patch(r.id, { reviewed: !d.reviewed })} className="h-9 px-3 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50">
                      {d.reviewed ? <Circle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}{d.reviewed ? 'Đánh dấu chưa xem' : 'Đánh dấu đã xem'}
                    </button>
                    <span className="flex-1" />
                    {staffCan('delete') && <button type="button" onClick={() => remove(r.id)} className="h-9 px-3 inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white text-xs text-rose-700 hover:bg-rose-50"><Trash2 className="w-3.5 h-3.5" />Xoá</button>}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {loading && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải…</div>}
      {more && !loading && <button type="button" onClick={() => load(false)} className="h-9 px-4 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50">Tải thêm</button>}
    </div>
  );
};

/* ------------------------------ Góp ý ------------------------------ */
const Feedback: React.FC<{ showToast: Toast; onOpenChat: (id: string) => void }> = ({ showToast, onOpenChat }) => {
  const [rows, setRows] = React.useState<any[]>([]);
  const [cursor, setCursor] = React.useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [more, setMore] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [filter, setFilter] = React.useState<'open' | 'idea' | 'down' | 'all'>('open');
  const [notes, setNotes] = React.useState<Record<string, string>>({});

  const load = React.useCallback(async (reset: boolean) => {
    setLoading(true);
    try {
      const base = collection(db, 'feedback');
      const q = reset || !cursor ? query(base, orderBy('createdAt', 'desc'), limit(50)) : query(base, orderBy('createdAt', 'desc'), startAfter(cursor), limit(50));
      const snap = await getDocs(q);
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setRows(r => (reset ? list : [...r, ...list]));
      setCursor(snap.docs[snap.docs.length - 1] || null);
      setMore(snap.docs.length === 50);
    } catch { showToast('Không đọc được góp ý (cần đăng quy tắc Firestore v12.3).', 'error'); }
    finally { setLoading(false); }
  }, [cursor, showToast]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(() => { load(true); }, []);

  const patch = async (id: string, p: any) => {
    try {
      await updateDoc(doc(db, 'feedback', id), { ...p, handledBy: auth.currentUser?.email || '', handledAt: new Date().toISOString() });
      logAdminAction('feedback', p.status ? `Góp ý ${id}: trạng thái → ${({ new: 'mới', seen: 'đã xem', done: 'đã xử lý' } as any)[p.status] || p.status}` : `Ghi chú góp ý ${id}`);
      setRows(rs => rs.map(r => (r.id === id ? { ...r, ...p } : r)));
    } catch { showToast('Không lưu được.', 'error'); }
  };
  const remove = async (id: string) => {
    if (!window.confirm('Xoá góp ý này?')) return;
    try { await deleteDoc(doc(db, 'feedback', id)); logAdminAction('feedback', `Xoá góp ý ${id}`); setRows(rs => rs.filter(r => r.id !== id)); } catch { showToast('Không xoá được.', 'error'); }
  };

  const shown = rows.filter(r => filter === 'all' ? true : filter === 'open' ? r.status !== 'done' : filter === 'idea' ? r.kind === 'idea' : r.rating === 'down');
  const counts = { open: rows.filter(r => r.status !== 'done').length, idea: rows.filter(r => r.kind === 'idea').length, down: rows.filter(r => r.rating === 'down').length };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {([['open', `Chưa xử lý (${counts.open})`], ['idea', `Góp ý viết tay (${counts.idea})`], ['down', `Câu trả lời bị chấm "Chưa đúng" (${counts.down})`], ['all', 'Tất cả']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors ${filter === k ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>{l}</button>
        ))}
        <span className="flex-1" />
        <button type="button" onClick={() => load(true)} className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"><RefreshCw className="w-3.5 h-3.5" />Tải lại</button>
      </div>

      {!shown.length && !loading && <div className={`${card} p-8 text-center text-sm text-slate-500`}>Không có góp ý nào ở mục này.</div>}

      <ul className="space-y-2">
        {shown.map(r => (
          <li key={r.id} className={`${card} p-4 ${r.status === 'done' ? 'opacity-70' : ''}`}>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              {r.kind === 'idea'
                ? <span className={`${pill} bg-indigo-50 text-indigo-700`}><MessageSquarePlus className="w-3 h-3" />Góp ý</span>
                : r.rating === 'down'
                  ? <span className={`${pill} bg-rose-50 text-rose-700`}><ThumbsDown className="w-3 h-3" />Chưa đúng</span>
                  : <span className={`${pill} bg-emerald-50 text-emerald-700`}><ThumbsUp className="w-3 h-3" />Hữu ích</span>}
              <WhereTag where={r.where} />
              <span>{r.email || 'Khách'}</span>
              {r.page && <span className="font-mono">{r.page}</span>}
              <span className="tabular-nums">{fmt(r.createdAt)}</span>
            </div>
            {r.text && <p className="mt-2 text-sm text-slate-900 whitespace-pre-wrap">{r.text}</p>}
            {r.contact && <p className="mt-1 text-xs text-slate-600">Liên hệ lại: <span className="font-medium select-all">{r.contact}</span></p>}
            {(r.q || r.a) && (
              <div className="mt-2 rounded-xl bg-slate-50 border border-slate-100 p-3 text-xs text-slate-700 space-y-1">
                {r.q && <p className="whitespace-pre-wrap"><b className="text-indigo-700">Hỏi:</b> {r.q}</p>}
                {r.a && <p className="whitespace-pre-wrap line-clamp-6"><b className="text-teal-700">MedTran:</b> {r.a}</p>}
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <select aria-label="Trạng thái" value={r.status || 'new'} onChange={e => patch(r.id, { status: e.target.value })} className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs">
                <option value="new">Mới</option><option value="seen">Đã xem</option><option value="done">Đã xử lý</option>
              </select>
              <input aria-label="Ghi chú" maxLength={2000} placeholder="Ghi chú xử lý" className="h-8 flex-1 min-w-[160px] rounded-lg border border-slate-200 px-2 text-xs"
                value={notes[r.id] ?? r.adminNote ?? ''} onChange={e => setNotes(n => ({ ...n, [r.id]: e.target.value }))}
                onBlur={() => { const v = (notes[r.id] ?? '').trim(); if (notes[r.id] !== undefined && v !== (r.adminNote || '')) patch(r.id, { adminNote: v }); }} />
              {r.chatId && <button type="button" onClick={() => onOpenChat(r.chatId)} className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-indigo-700 hover:bg-indigo-50">Xem hội thoại</button>}
              {staffCan('delete') && <button type="button" onClick={() => remove(r.id)} aria-label="Xoá góp ý" className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 text-rose-600 hover:bg-rose-50"><Trash2 className="w-3.5 h-3.5" /></button>}
            </div>
          </li>
        ))}
      </ul>
      {loading && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải…</div>}
      {more && !loading && <button type="button" onClick={() => load(false)} className="h-9 px-4 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50">Tải thêm</button>}
    </div>
  );
};

export const AssistantInbox: React.FC<{ showToast: Toast }> = ({ showToast }) => {
  const [tab, setTab] = React.useState<'chats' | 'feedback'>('feedback');
  const [focus, setFocus] = React.useState<string | null>(null);
  const clearFocus = React.useCallback(() => setFocus(null), []);
  return (
    <div className="space-y-4 max-w-4xl">
      <div>
        <h3 className="text-base font-semibold text-slate-900">Hội thoại & góp ý</h3>
        <p className="mt-1 text-xs text-slate-500">Xem người dùng hỏi trợ lý MedTran những gì, câu trả lời nào chưa tốt và góp ý họ gửi, để bổ sung ghi chú kiến thức cho trợ lý và cải thiện ứng dụng.</p>
      </div>
      <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'feedback'} onClick={() => setTab('feedback')} className={`h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium ${tab === 'feedback' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-600'}`}><MessageSquarePlus className="w-3.5 h-3.5" />Góp ý</button>
        <button type="button" role="tab" aria-selected={tab === 'chats'} onClick={() => setTab('chats')} className={`h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium ${tab === 'chats' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-600'}`}><MessagesSquare className="w-3.5 h-3.5" />Hội thoại</button>
      </div>
      {tab === 'feedback'
        ? <Feedback showToast={showToast} onOpenChat={id => { setFocus(id); setTab('chats'); }} />
        : <Chats showToast={showToast} focusId={focus} onFocused={clearFocus} />}
    </div>
  );
};
