/**
 * v12.2: Quản trị → Trợ lý MedTran (chỉ Quản trị viên chính).
 * Cấu hình lưu ở Firestore assistantConfig/main; máy chủ (/api/assistant) đọc bằng Admin SDK.
 * Key dùng để trả lời: các key Google Gemini trong tài khoản hoanghiep1296@gmail.com — chỉ máy chủ đọc giá trị key.
 */
import React from 'react';
import { doc, getDoc, setDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { Bot, Save, Loader2, MessageCircleQuestion, KeyRound, BarChart3, ShieldCheck, Plus, X } from 'lucide-react';
import { db, auth } from '../../firebase';
import { logAdminAction } from '../../services/adminLog';
import { normalizeAssistant, DEFAULT_ASSISTANT, ASSISTANT_MODELS, type AssistantConfig } from '../../../lib/assistant/config';

const KEY_OWNER = 'hoanghiep1296@gmail.com';
const input = 'h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400';
const label = 'block text-xs font-medium text-slate-600 mb-1.5';
const card = 'rounded-2xl border border-slate-200 bg-white p-5';
const vnDay = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

const Toggle: React.FC<{ on: boolean; onChange: (v: boolean) => void; label: string }> = ({ on, onChange, label: l }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={l} onClick={() => onChange(!on)}
    className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${on ? 'bg-indigo-600' : 'bg-slate-300'}`}>
    <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
  </button>
);

export const AssistantManager: React.FC<{ currentUserEmail?: string; showToast: (m: string, t: 'success' | 'error' | 'info') => void }> = ({ currentUserEmail, showToast }) => {
  const [cfg, setCfg] = React.useState<AssistantConfig>(DEFAULT_ASSISTANT);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [keys, setKeys] = React.useState<{ id: string; name: string; last4: string; status: string }[] | null>(null);
  const [usage, setUsage] = React.useState<{ n: number; landing: number; app: number } | null>(null);
  const [newSug, setNewSug] = React.useState('');
  const isOwner = (currentUserEmail || '').toLowerCase() === KEY_OWNER;

  React.useEffect(() => {
    (async () => {
      try {
        const snap = await getDoc(doc(db, 'assistantConfig', 'main'));
        setCfg(normalizeAssistant(snap.exists() ? snap.data() : null));
      } catch { showToast('Không đọc được cấu hình trợ lý (cần đăng quy tắc Firestore v12.2).', 'error'); }
      try {
        const u = await getDoc(doc(db, 'assistantUsage', `${vnDay()}_all`));
        const d: any = u.exists() ? u.data() : {};
        setUsage({ n: Number(d.n || 0), landing: Number(d.landing || 0), app: Number(d.app || 0) });
      } catch { /* */ }
      if (isOwner && auth.currentUser) {
        try {
          const ks = await getDocs(query(collection(db, 'apiKeys'), where('ownerId', '==', auth.currentUser.uid)));
          setKeys(ks.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
            .filter((k: any) => k.engine === 'gemini')
            .map((k: any) => ({ id: k.id, name: k.name || 'Key Gemini', last4: String(k.value || '').slice(-4), status: k.status || 'active' })));
        } catch { setKeys([]); }
      }
      setLoading(false);
    })();
  }, [isOwner, showToast]);

  const set = (p: Partial<AssistantConfig>) => { setCfg(c => ({ ...c, ...p })); setDirty(true); };

  const save = async () => {
    setSaving(true);
    try {
      const n = normalizeAssistant(cfg);
      await setDoc(doc(db, 'assistantConfig', 'main'), { ...n, updatedAt: new Date().toISOString(), updatedBy: currentUserEmail || '' });
      setCfg(n); setDirty(false);
      logAdminAction('assistant-config', `Lưu cấu hình trợ lý MedTran (${n.enabled ? 'bật' : 'tắt'}; web ${n.landing ? 'bật' : 'tắt'}, ứng dụng ${n.app ? 'bật' : 'tắt'}; model ${n.model}; ${n.keyIds.length ? `${n.keyIds.length} key chọn riêng` : 'mọi key Gemini'}; lưu hội thoại ${n.logChats ? 'bật' : 'tắt'}; góp ý ${n.feedback ? 'bật' : 'tắt'})`);
      showToast('Đã lưu cấu hình trợ lý MedTran. Máy chủ áp dụng trong khoảng 1 phút.', 'success');
    } catch {
      showToast('Không lưu được. Cần đăng quy tắc Firestore v12.2 và đăng nhập bằng Quản trị viên chính.', 'error');
    } finally { setSaving(false); }
  };

  if (loading) return <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải cấu hình…</div>;

  const toggleKey = (id: string) => set({ keyIds: cfg.keyIds.includes(id) ? cfg.keyIds.filter(x => x !== id) : [...cfg.keyIds, id] });

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h3 className="text-base font-semibold text-slate-900">Trợ lý MedTran</h3>
        <p className="mt-1 text-xs text-slate-500">AI trả lời câu hỏi về cách dùng MedTran trên trang web và trong ứng dụng. Kiến thức nền nằm trên máy chủ; ở đây bạn bật/tắt, chọn key, đặt giới hạn và bổ sung ghi chú.</p>
      </div>

      <section className={card}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><Bot className="w-4 h-4" /></span>
            <div>
              <h4 className="text-sm font-semibold text-slate-900">Bật trợ lý</h4>
              <p className="mt-0.5 text-xs text-slate-500">Tắt ở đây thì nút "Hỏi MedTran" biến mất ở mọi nơi.</p>
            </div>
          </div>
          <Toggle on={cfg.enabled} onChange={v => set({ enabled: v })} label="Bật trợ lý" />
        </div>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2.5"><span>Trên trang web (khách)</span><Toggle on={cfg.landing} onChange={v => set({ landing: v })} label="Trên trang web" /></label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2.5"><span>Trong ứng dụng</span><Toggle on={cfg.app} onChange={v => set({ app: v })} label="Trong ứng dụng" /></label>
        </div>
        <div className="mt-3">
          <button type="button" onClick={() => (window as any).MedTranAssistant?.open()} className="h-9 px-3 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50">
            <MessageCircleQuestion className="w-4 h-4 text-slate-500" />Mở trợ lý để hỏi thử
          </button>
        </div>
      </section>

      <section className={card}>
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0"><KeyRound className="w-4 h-4" /></span>
          <div className="min-w-0 flex-1">
            <h4 className="text-sm font-semibold text-slate-900">Key và model</h4>
            <p className="mt-0.5 text-xs text-slate-500">Trợ lý dùng key Google Gemini trong tài khoản <b>{KEY_OWNER}</b>. Giá trị key chỉ máy chủ đọc, không bao giờ gửi về trình duyệt người dùng.</p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={label} htmlFor="as-model">Model</label>
            <select id="as-model" className={input} value={cfg.model} onChange={e => set({ model: e.target.value })}>
              {ASSISTANT_MODELS.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="as-out">Độ dài trả lời tối đa (token)</label>
            <input id="as-out" type="number" min={200} max={2048} className={`${input} tabular-nums`} value={cfg.maxOutputTokens} onChange={e => set({ maxOutputTokens: Number(e.target.value) || 0 })} />
          </div>
        </div>
        <div className="mt-4">
          <span className={label}>Key được dùng</span>
          {!isOwner ? (
            <p className="text-xs text-slate-500">Đăng nhập bằng {KEY_OWNER} để chọn key cụ thể. Hiện: {cfg.keyIds.length ? `${cfg.keyIds.length} key đã chọn` : 'mọi key Gemini đang hoạt động'}.</p>
          ) : !keys?.length ? (
            <p className="text-xs text-amber-700">Tài khoản này chưa có key Google Gemini. Thêm key trong Quản lý API Keys, trợ lý sẽ tự dùng.</p>
          ) : (
            <div className="space-y-1.5">
              <p className="text-[11px] text-slate-500">Không chọn key nào = dùng mọi key Gemini đang hoạt động (tự đổi key khi một key hết lượt).</p>
              {keys.map(k => (
                <label key={k.id} className="flex items-center gap-2.5 rounded-xl border border-slate-200 px-3 py-2 text-sm">
                  <input type="checkbox" className="w-4 h-4 accent-indigo-600" checked={cfg.keyIds.includes(k.id)} onChange={() => toggleKey(k.id)} />
                  <span className="flex-1 truncate">{k.name}</span>
                  <span className="font-mono text-xs text-slate-500">••••{k.last4}</span>
                  {k.status !== 'active' && <span className="text-[11px] text-amber-700">{k.status}</span>}
                </label>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className={card}>
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0"><ShieldCheck className="w-4 h-4" /></span>
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Chống lạm dụng</h4>
            <p className="mt-0.5 text-xs text-slate-500">Trợ lý chỉ trả lời về cách dùng MedTran và từ chối mọi câu hỏi khác. Thêm vào đó là các giới hạn dưới đây (tính theo ngày giờ Việt Nam). Mỗi người tối đa 6 tin/phút.</p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-3">
          {([
            ['guestDailyLimit', 'Khách chưa đăng nhập (tin/ngày)'],
            ['userDailyLimit', 'Tài khoản đã đăng nhập (tin/ngày)'],
            ['globalDailyLimit', 'Tổng toàn hệ thống (tin/ngày)'],
            ['maxInputChars', 'Độ dài câu hỏi tối đa (ký tự)'],
            ['maxTurns', 'Số lượt hỏi–đáp gần nhất gửi kèm'],
          ] as const).map(([k, l]) => (
            <div key={k}>
              <label className={label} htmlFor={`as-${k}`}>{l}</label>
              <input id={`as-${k}`} type="number" min={0} className={`${input} tabular-nums`} value={(cfg as any)[k]} onChange={e => set({ [k]: Number(e.target.value) || 0 } as any)} />
            </div>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2.5"><span>Lưu hội thoại cho quản trị xem</span><Toggle on={cfg.logChats} onChange={v => set({ logChats: v })} label="Lưu hội thoại" /></label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2.5"><span>Cho phép góp ý & chấm câu trả lời</span><Toggle on={cfg.feedback} onChange={v => set({ feedback: v })} label="Góp ý" /></label>
          <div>
            <label className={label} htmlFor="as-fb">Góp ý tối đa mỗi người (lần/ngày)</label>
            <input id="as-fb" type="number" min={0} max={100} className={`${input} tabular-nums`} value={cfg.feedbackDailyLimit} onChange={e => set({ feedbackDailyLimit: Number(e.target.value) || 0 })} />
          </div>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">Xem hội thoại và góp ý ở mục <b>Hội thoại & góp ý</b>. Chuỗi giống key được ẩn trước khi lưu; người dùng được báo rằng cuộc trò chuyện được lưu.</p>
        {usage && (
          <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-slate-600"><BarChart3 className="w-3.5 h-3.5 text-slate-400" />Hôm nay: <b className="tabular-nums">{usage.n}</b> tin (trang web {usage.landing}, ứng dụng {usage.app})</p>
        )}
      </section>

      <section className={card}>
        <h4 className="text-sm font-semibold text-slate-900">Lời chào, câu hỏi gợi ý, ghi chú kiến thức</h4>
        <div className="mt-3 space-y-3">
          <div>
            <label className={label} htmlFor="as-welcome">Lời chào</label>
            <textarea id="as-welcome" rows={2} maxLength={400} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" value={cfg.welcome} onChange={e => set({ welcome: e.target.value })} />
          </div>
          <div>
            <span className={label}>Câu hỏi gợi ý (tối đa 6)</span>
            <div className="flex flex-wrap gap-1.5">
              {cfg.suggestions.map((s, i) => (
                <span key={i} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 pl-3 pr-1 py-1 text-xs">
                  {s}<button type="button" aria-label="Bỏ gợi ý" onClick={() => set({ suggestions: cfg.suggestions.filter((_, j) => j !== i) })} className="p-0.5 text-slate-400 hover:text-rose-600"><X className="w-3 h-3" /></button>
                </span>
              ))}
            </div>
            {cfg.suggestions.length < 6 && (
              <div className="mt-2 flex gap-2">
                <input className={input} maxLength={80} placeholder="Thêm câu hỏi gợi ý" value={newSug} onChange={e => setNewSug(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && newSug.trim()) { e.preventDefault(); set({ suggestions: [...cfg.suggestions, newSug.trim()] }); setNewSug(''); } }} />
                <button type="button" disabled={!newSug.trim()} onClick={() => { set({ suggestions: [...cfg.suggestions, newSug.trim()] }); setNewSug(''); }} className="h-10 px-3 rounded-xl border border-slate-200 text-sm disabled:opacity-40"><Plus className="w-4 h-4" /></button>
              </div>
            )}
          </div>
          <div>
            <label className={label} htmlFor="as-notes">Ghi chú bổ sung kiến thức cho trợ lý</label>
            <textarea id="as-notes" rows={6} maxLength={6000} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-mono"
              placeholder={'Ví dụ:\n- Hỗ trợ qua Zalo giờ hành chính.\n- Tháng 1/2027 có lớp hướng dẫn trực tuyến miễn phí.'}
              value={cfg.adminNotes} onChange={e => set({ adminNotes: e.target.value })} />
            <p className="mt-1 text-[11px] text-slate-500">Trợ lý đã biết sẵn toàn bộ tính năng, bảng giá, hạn mức, chạy thử, khuyến mãi và thông báo đang bật. Ghi chú chỉ để thêm thông tin; không mở rộng được phạm vi trả lời và không làm lộ key. <span className="tabular-nums">{cfg.adminNotes.length}/6000</span></p>
          </div>
        </div>
      </section>

      <div className="flex items-center gap-2">
        <button type="button" onClick={save} disabled={!dirty || saving}
          className="h-10 px-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Lưu cấu hình trợ lý
        </button>
        {cfg.updatedAt && <span className="text-[11px] text-slate-400">Lưu lần cuối {new Date(cfg.updatedAt).toLocaleString('vi-VN')}{cfg.updatedBy ? ` · ${cfg.updatedBy}` : ''}</span>}
      </div>
    </div>
  );
};
