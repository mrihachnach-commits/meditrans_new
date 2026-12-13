import React, { useCallback, useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Loader2, Save, Plus, Trash2, Check, EyeOff, Mail, RefreshCcw, ExternalLink } from 'lucide-react';
import { PostsManager, loadAuthors, AuthorRow } from './PostsManager';
import { askConfirm } from '../ConfirmDialog';

/**
 * Nội dung trang web công khai: Bài viết · Trang (Nâng cấp, Liên hệ) · Tác giả · Bình luận · Tin nhắn liên hệ.
 * Mọi thay đổi lưu ở Firestore qua /api/admin/posts; bấm "Cập nhật lên web" (tab Bài viết) để dựng lại trang tĩnh.
 * Bình luận được duyệt hiện ngay trên web (không cần cập nhật).
 */
interface Props {
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  getIdToken: () => Promise<string>;
  staffLevel: number;
}

type Tab = 'posts' | 'pages' | 'authors' | 'inbox';
const PAGE_NAMES: Record<string, string> = { 'nang-cap': 'Nâng cấp', 'lien-he': 'Liên hệ' };
const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '');
const input = 'w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200';
const btnPrimary = 'h-10 px-4 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 flex items-center gap-2 disabled:opacity-50';
const btnQuiet = 'h-9 px-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50';

function useApi(getIdToken: () => Promise<string>) {
  return useCallback(async (method: 'GET' | 'POST', body?: any, query = '') => {
    const token = await getIdToken();
    const r = await fetch(`/api/admin/posts${query}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error || `Lỗi ${r.status}`);
    return j;
  }, [getIdToken]);
}

export const SiteContentManager: React.FC<Props> = (props) => {
  const [tab, setTab] = useState<Tab>('posts');
  // v11.20: Bình luận + Tin nhắn gộp thành "Hộp thư" (việc cần xử lý hằng ngày)
  const tabs: Array<[Tab, string]> = [['posts', 'Bài viết'], ['pages', 'Trang Nâng cấp / Liên hệ'], ['authors', 'Tác giả'], ['inbox', 'Hộp thư']];
  return (
    <div className="space-y-4">
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map(([id, name]) => (
          <button key={id} onClick={() => setTab(id)} className={`px-3 py-2 text-sm whitespace-nowrap -mb-px border-b-2 ${tab === id ? 'border-teal-600 text-teal-700 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{name}</button>
        ))}
      </div>
      {tab === 'posts' && <PostsManager {...props} />}
      {tab === 'pages' && <PagesEditor {...props} />}
      {tab === 'authors' && <AuthorsEditor {...props} />}
      {tab === 'inbox' && (
        <div className="space-y-8">
          <section className="space-y-3"><h4 className="text-sm font-semibold text-slate-900">Bình luận</h4><CommentsModeration {...props} /></section>
          <section className="space-y-3 pt-6 border-t border-slate-200"><h4 className="text-sm font-semibold text-slate-900">Tin nhắn liên hệ</h4><MessagesInbox {...props} /></section>
        </div>
      )}
    </div>
  );
};

/* ---------- Trang Nâng cấp / Liên hệ ---------- */
const PagesEditor: React.FC<Props> = ({ showToast, getIdToken, staffLevel }) => {
  const api = useApi(getIdToken);
  const [pages, setPages] = useState<Record<string, { title: string; description: string; body: string; updatedAt?: string | null }>>({});
  const [cur, setCur] = useState('nang-cap');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const canEdit = staffLevel >= 5;

  useEffect(() => {
    (async () => {
      try {
        const [res, base] = await Promise.all([api('GET'), fetch('/bai-viet/_trang.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : {})).catch(() => ({}))]);
        const merged: any = { ...base };
        for (const p of res.pages || []) merged[p.id] = p;
        setPages(merged);
      } catch (e: any) { showToast(e?.message || 'Không tải được trang.', 'error'); }
      finally { setLoading(false); }
    })();
  }, [api, showToast]);

  const p = pages[cur] || { title: '', description: '', body: '' };
  const set = (patch: any) => setPages(prev => ({ ...prev, [cur]: { ...p, ...patch } }));
  const save = async () => {
    setSaving(true);
    try {
      await api('POST', { action: 'savePage', id: cur, title: p.title, description: p.description, body: p.body });
      showToast('Đã lưu. Bấm "Cập nhật lên web" ở tab Bài viết để đăng.', 'success');
    } catch (e: any) { showToast(e?.message || 'Không lưu được.', 'error'); }
    finally { setSaving(false); }
  };

  if (loading) return <div className="p-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        {Object.keys(PAGE_NAMES).map(id => (
          <button key={id} onClick={() => { setCur(id); setPreview(false); }} className={`h-9 px-3 rounded-lg text-sm border ${cur === id ? 'border-indigo-300 bg-indigo-50 text-indigo-700 font-medium' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>Trang {PAGE_NAMES[id]}</button>
        ))}
        <a href={`/${cur}/`} target="_blank" rel="noopener noreferrer" className={`${btnQuiet} ml-auto`}><ExternalLink className="w-4 h-4" />Xem trên web</a>
      </div>
      {!canEdit && <p className="text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-2">Chỉ Quản trị viên (Level 5) mới sửa được trang này.</p>}
      <label className="block"><span className="block text-xs font-medium text-slate-600 mb-1">Tiêu đề</span><input className={input} value={p.title} onChange={e => set({ title: e.target.value })} disabled={!canEdit} /></label>
      <label className="block"><span className="flex justify-between text-xs font-medium text-slate-600 mb-1">Mô tả (Google) <span>{p.description.length}/160</span></span>
        <textarea className={`${input} h-auto py-2`} rows={2} value={p.description} onChange={e => set({ description: e.target.value })} disabled={!canEdit} /></label>
      <div className="flex gap-1 border-b border-slate-200">
        <button onClick={() => setPreview(false)} className={`px-3 py-2 text-sm -mb-px border-b-2 ${!preview ? 'border-indigo-600 text-indigo-700 font-medium' : 'border-transparent text-slate-500'}`}>Soạn (Markdown)</button>
        <button onClick={() => setPreview(true)} className={`px-3 py-2 text-sm -mb-px border-b-2 ${preview ? 'border-indigo-600 text-indigo-700 font-medium' : 'border-transparent text-slate-500'}`}>Xem trước</button>
      </div>
      {preview
        ? <div className="prose prose-slate max-w-none text-sm rounded-lg border border-slate-100 p-4 [&_table]:w-full [&_td]:border-b [&_td]:border-slate-100 [&_td]:p-2 [&_th]:p-2 [&_th]:text-left [&_th]:bg-slate-50"><ReactMarkdown remarkPlugins={[remarkGfm]}>{p.body}</ReactMarkdown></div>
        : <textarea className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono leading-relaxed" rows={20} value={p.body} onChange={e => set({ body: e.target.value })} disabled={!canEdit} spellCheck={false} />}
      {cur === 'lien-he' && <p className="text-xs text-slate-500">Biểu mẫu gửi tin nhắn luôn nằm dưới nội dung trang Liên hệ; tin nhắn xem ở tab "Tin nhắn liên hệ".</p>}
      {canEdit && <button onClick={save} disabled={saving} className={btnPrimary}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Lưu trang</button>}
    </div>
  );
};

/* ---------- Tác giả ---------- */
const AuthorsEditor: React.FC<Props> = ({ showToast, getIdToken, staffLevel }) => {
  const api = useApi(getIdToken);
  const [list, setList] = useState<AuthorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const canEdit = staffLevel >= 5;

  useEffect(() => {
    (async () => {
      try { const res = await api('GET'); setList(await loadAuthors(res.authors)); }
      catch (e: any) { showToast(e?.message || 'Không tải được tác giả.', 'error'); }
      finally { setLoading(false); }
    })();
  }, [api, showToast]);

  const upd = (i: number, patch: Partial<AuthorRow>) => setList(l => l.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const save = async () => {
    setSaving(true);
    try {
      const res = await api('POST', { action: 'saveAuthors', list });
      setList(res.list || list);
      showToast('Đã lưu tác giả. Bấm "Cập nhật lên web" để cập nhật trang tác giả.', 'success');
    } catch (e: any) { showToast(e?.message || 'Không lưu được.', 'error'); }
    finally { setSaving(false); }
  };

  if (loading) return <div className="p-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">Tác giả và người thẩm định hiện trên bài viết, có trang riêng <code>/tac-gia/&lt;mã&gt;/</code>. Ghi rõ chức danh chuyên môn giúp Google đánh giá nội dung y khoa đáng tin cậy hơn.</p>
      {list.map((a, i) => (
        <div key={i} className="rounded-xl border border-slate-200 p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block"><span className="block text-xs font-medium text-slate-600 mb-1">Tên hiển thị</span><input className={input} value={a.name} onChange={e => upd(i, { name: e.target.value })} disabled={!canEdit} placeholder="BS. Nguyễn Văn A" /></label>
          <label className="block"><span className="block text-xs font-medium text-slate-600 mb-1">Mã (đường dẫn)</span><input className={`${input} font-mono`} value={a.id} onChange={e => upd(i, { id: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} disabled={!canEdit || a.id === 'medtran'} placeholder="bs-nguyen-van-a" /></label>
          <label className="block"><span className="block text-xs font-medium text-slate-600 mb-1">Chức danh</span><input className={input} value={a.jobTitle || ''} onChange={e => upd(i, { jobTitle: e.target.value })} disabled={!canEdit} placeholder="Bác sĩ chẩn đoán hình ảnh" /></label>
          <label className="block"><span className="block text-xs font-medium text-slate-600 mb-1">Loại</span>
            <select className={`${input} bg-white`} value={a.type || 'Person'} onChange={e => upd(i, { type: e.target.value as any })} disabled={!canEdit}><option value="Person">Cá nhân</option><option value="Organization">Tổ chức / nhóm</option></select></label>
          <label className="block md:col-span-2"><span className="block text-xs font-medium text-slate-600 mb-1">Giới thiệu ngắn</span><textarea className={`${input} h-auto py-2`} rows={3} value={a.bio || ''} onChange={e => upd(i, { bio: e.target.value })} disabled={!canEdit} /></label>
          <label className="block md:col-span-2"><span className="block text-xs font-medium text-slate-600 mb-1">Trang cá nhân (https, tuỳ chọn)</span><input className={input} value={a.url || ''} onChange={e => upd(i, { url: e.target.value })} disabled={!canEdit} /></label>
          {canEdit && a.id !== 'medtran' && <button onClick={() => setList(l => l.filter((_, j) => j !== i))} className={`${btnQuiet} text-rose-700 border-rose-200 w-fit`}><Trash2 className="w-4 h-4" />Xoá tác giả</button>}
        </div>
      ))}
      {canEdit && (
        <div className="flex gap-2">
          <button onClick={() => setList(l => [...l, { id: '', name: '', jobTitle: '', bio: '', type: 'Person', url: '' }])} className={btnQuiet}><Plus className="w-4 h-4" />Thêm tác giả</button>
          <button onClick={save} disabled={saving} className={btnPrimary}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Lưu tác giả</button>
        </div>
      )}
    </div>
  );
};

/* ---------- Bình luận ---------- */
interface CommentRow { id: string; slug: string; name: string; content: string; status: string; reply: string; createdAt: string | null }
const CommentsModeration: React.FC<Props> = ({ showToast, getIdToken, staffLevel }) => {
  const api = useApi(getIdToken);
  const [rows, setRows] = useState<CommentRow[]>([]);
  const [filter, setFilter] = useState<'pending' | 'approved' | 'hidden' | 'all'>('pending');
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try { const j = await api('GET', undefined, '?comments=1'); setRows(j.comments || []); }
    catch (e: any) { showToast(e?.message || 'Không tải được bình luận.', 'error'); }
    finally { setLoading(false); }
  }, [api, showToast]);
  useEffect(() => { load(); }, [load]);

  const act = async (c: CommentRow, action: 'approveComment' | 'hideComment' | 'deleteComment') => {
    if (action === 'deleteComment' && !await askConfirm('Xoá hẳn bình luận này?')) return;
    setBusy(c.id);
    try {
      await api('POST', { action, id: c.id, reply: replies[c.id] ?? c.reply });
      showToast(action === 'approveComment' ? 'Đã duyệt — bình luận hiện trên web.' : action === 'hideComment' ? 'Đã ẩn bình luận.' : 'Đã xoá.', 'success');
      await load();
    } catch (e: any) { showToast(e?.message || 'Thao tác thất bại.', 'error'); }
    finally { setBusy(''); }
  };

  const shown = rows.filter(c => filter === 'all' || c.status === filter);
  const counts = (s: string) => rows.filter(c => c.status === s).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {([['pending', 'Chờ duyệt'], ['approved', 'Đã duyệt'], ['hidden', 'Đã ẩn'], ['all', 'Tất cả']] as const).map(([id, name]) => (
          <button key={id} onClick={() => setFilter(id)} className={`h-8 px-3 rounded-lg text-sm border ${filter === id ? 'border-indigo-300 bg-indigo-50 text-indigo-700 font-medium' : 'border-slate-200 text-slate-600'}`}>
            {name}{id !== 'all' && <span className="ml-1 text-slate-400">{counts(id)}</span>}
          </button>
        ))}
        <button onClick={load} className={`${btnQuiet} ml-auto`}><RefreshCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />Tải lại</button>
      </div>
      {loading ? <div className="p-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
        : shown.length === 0 ? <p className="text-sm text-slate-500 p-4">Không có bình luận.</p>
        : shown.map(c => (
          <div key={c.id} className="rounded-xl border border-slate-200 p-4 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <b className="text-slate-800">{c.name}</b>
              <span className="text-slate-400 text-xs">{fmt(c.createdAt)}</span>
              <a href={`/bai-viet/${c.slug}/#binh-luan`} target="_blank" rel="noopener noreferrer" className="text-xs text-indigo-600 hover:underline font-mono">/bai-viet/{c.slug}/</a>
              <span className={`ml-auto text-[11px] px-1.5 py-0.5 rounded ${c.status === 'approved' ? 'bg-emerald-50 text-emerald-700' : c.status === 'hidden' ? 'bg-slate-100 text-slate-500' : 'bg-amber-50 text-amber-700'}`}>
                {c.status === 'approved' ? 'Đã duyệt' : c.status === 'hidden' ? 'Đã ẩn' : 'Chờ duyệt'}
              </span>
            </div>
            <p className="text-sm text-slate-700 whitespace-pre-wrap">{c.content}</p>
            <textarea className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" rows={2} placeholder="Trả lời công khai (tuỳ chọn) — hiện dưới bình luận khi duyệt" value={replies[c.id] ?? c.reply} onChange={e => setReplies(r => ({ ...r, [c.id]: e.target.value }))} />
            <div className="flex flex-wrap gap-2">
              <button disabled={busy === c.id} onClick={() => act(c, 'approveComment')} className={btnPrimary.replace('h-10', 'h-9')}><Check className="w-4 h-4" />{c.status === 'approved' ? 'Lưu trả lời' : 'Duyệt'}</button>
              {c.status !== 'hidden' && <button disabled={busy === c.id} onClick={() => act(c, 'hideComment')} className={btnQuiet}><EyeOff className="w-4 h-4" />Ẩn</button>}
              {staffLevel >= 5 && <button disabled={busy === c.id} onClick={() => act(c, 'deleteComment')} className={`${btnQuiet} text-rose-700 border-rose-200`}><Trash2 className="w-4 h-4" />Xoá</button>}
            </div>
          </div>
        ))}
    </div>
  );
};

/* ---------- Tin nhắn liên hệ ---------- */
interface MessageRow { id: string; name: string; email: string; phone: string; topic: string; message: string; read: boolean; createdAt: string | null }
const MessagesInbox: React.FC<Props> = ({ showToast, getIdToken }) => {
  const api = useApi(getIdToken);
  const [rows, setRows] = useState<MessageRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { const j = await api('GET', undefined, '?messages=1'); setRows(j.messages || []); }
    catch (e: any) { showToast(e?.message || 'Không tải được tin nhắn.', 'error'); }
    finally { setLoading(false); }
  }, [api, showToast]);
  useEffect(() => { load(); }, [load]);

  const act = async (m: MessageRow, action: 'readMessage' | 'deleteMessage') => {
    if (action === 'deleteMessage' && !await askConfirm('Xoá tin nhắn này?')) return;
    try { await api('POST', { action, id: m.id }); await load(); }
    catch (e: any) { showToast(e?.message || 'Thao tác thất bại.', 'error'); }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center">
        <span className="text-sm text-slate-600">{rows.filter(r => !r.read).length} tin chưa đọc</span>
        <button onClick={load} className={`${btnQuiet} ml-auto`}><RefreshCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />Tải lại</button>
      </div>
      {loading ? <div className="p-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
        : rows.length === 0 ? <p className="text-sm text-slate-500 p-4">Chưa có tin nhắn.</p>
        : rows.map(m => (
          <div key={m.id} className={`rounded-xl border p-4 space-y-2 ${m.read ? 'border-slate-200' : 'border-indigo-200 bg-indigo-50/40'}`}>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <b className="text-slate-800">{m.name}</b>
              <a href={`mailto:${m.email}`} className="text-indigo-600 hover:underline">{m.email}</a>
              {m.phone && <span className="text-slate-500">{m.phone}</span>}
              {m.topic && <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{m.topic}</span>}
              <span className="ml-auto text-xs text-slate-400">{fmt(m.createdAt)}</span>
            </div>
            <p className="text-sm text-slate-700 whitespace-pre-wrap">{m.message}</p>
            <div className="flex gap-2">
              <a href={`mailto:${m.email}?subject=${encodeURIComponent('Re: ' + (m.topic || 'Liên hệ MedTran'))}`} className={btnQuiet}><Mail className="w-4 h-4" />Trả lời qua email</a>
              {!m.read && <button onClick={() => act(m, 'readMessage')} className={btnQuiet}><Check className="w-4 h-4" />Đánh dấu đã đọc</button>}
              <button onClick={() => act(m, 'deleteMessage')} className={`${btnQuiet} text-rose-700 border-rose-200`}><Trash2 className="w-4 h-4" />Xoá</button>
            </div>
          </div>
        ))}
    </div>
  );
};
