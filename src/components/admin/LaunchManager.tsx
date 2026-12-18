/**
 * v11.21: Quản trị → "Ra mắt & thông báo".
 *  - Chạy thử (demo): ẩn chuyển khoản, người cần nâng cấp liên hệ qua email; mỗi tài khoản đăng nhập trong thời gian này
 *    được tặng Level (mặc định 2) trong N ngày (mặc định 7), nhận một lần. Tắt chạy thử → trở lại bình thường,
 *    tài khoản đã nhận vẫn giữ ưu đãi tới hết hạn.
 *  - Khuyến mãi ra mắt: giảm X% mọi gói (Level 2–4, Lưu trữ) trên ứng dụng và trang /nang-cap/.
 *  - Thông báo: soạn, sửa, bật/tắt, ghim, tự hiện; người dùng xem trong cửa sổ Thông báo (chuông) của ứng dụng.
 * Cả ba có ngày kết thúc (tự hết hiệu lực sau ngày đó, theo giờ Việt Nam).
 * v16: thêm Mã khuyến mại (giảm % hoặc cấp quà, có số lượt và ngày kết thúc), xem PromoCodesManager.
 */
import React from 'react';
import { FlaskConical, Tag, Megaphone, Plus, Pencil, Trash2, Pin, Eye, EyeOff, Save, Loader2, ArrowUp, ArrowDown, X } from 'lucide-react';
import {
  type AppSettingsConfig,
  type Announcement,
  type AnnouncementKind,
  type LaunchConfig,
  MAX_ANNOUNCEMENTS,
  discounted,
  formatDateVN,
  isDemoActive,
  isPromoActive,
} from '../../services/appSettings';
import { saveLaunchSettings } from '../../services/appSettingsSync';
import { askConfirm } from '../ConfirmDialog';
import { PromoCodesManager } from './PromoCodesManager';

interface Props {
  settings: AppSettingsConfig;
  currentUserEmail?: string;
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  /** v16: gọi API quản trị Mã khuyến mại */
  getIdToken?: () => Promise<string>;
}

const KINDS: Array<{ id: AnnouncementKind; label: string; cls: string }> = [
  { id: 'info', label: 'Thông tin', cls: 'bg-indigo-50 text-indigo-700' },
  { id: 'promo', label: 'Khuyến mãi', cls: 'bg-orange-50 text-orange-700' },
  { id: 'warning', label: 'Lưu ý', cls: 'bg-amber-50 text-amber-700' },
  { id: 'success', label: 'Cập nhật', cls: 'bg-emerald-50 text-emerald-700' },
];

const input = 'h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400';
const label = 'block text-xs font-medium text-slate-600 mb-1.5';

const Toggle: React.FC<{ on: boolean; onChange: (v: boolean) => void; label: string }> = ({ on, onChange, label: l }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={l} onClick={() => onChange(!on)}
    className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${on ? 'bg-indigo-600' : 'bg-slate-300'}`}>
    <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
  </button>
);

const newId = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const blankDraft = (): Announcement => {
  const now = new Date().toISOString();
  return { id: newId(), title: '', body: '', kind: 'info', active: true, pinned: false, popup: true, expiresAt: '', createdAt: now, updatedAt: now };
};

export const LaunchManager: React.FC<Props> = ({ settings, currentUserEmail, showToast, getIdToken }) => {
  const [launch, setLaunch] = React.useState<LaunchConfig>(settings.launch);
  const [dirty, setDirty] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [draft, setDraft] = React.useState<Announcement | null>(null);
  const [busyAnn, setBusyAnn] = React.useState(false);

  // đồng bộ khi máy khác lưu (chỉ khi mình chưa sửa dở)
  React.useEffect(() => { if (!dirty) setLaunch(settings.launch); }, [settings.launch, dirty]);

  const setDemo = (patch: Partial<LaunchConfig['demo']>) => { setLaunch(l => ({ ...l, demo: { ...l.demo, ...patch } })); setDirty(true); };
  const setPromo = (patch: Partial<LaunchConfig['promo']>) => { setLaunch(l => ({ ...l, promo: { ...l.promo, ...patch } })); setDirty(true); };

  const preview: AppSettingsConfig = { ...settings, launch };
  const demoLive = isDemoActive(preview);
  const promoLive = isPromoActive(preview);
  const demoExpired = launch.demo.enabled && !demoLive;
  const promoExpired = launch.promo.enabled && launch.promo.percent > 0 && !promoLive;

  const saveLaunch = async () => {
    if (launch.demo.enabled && launch.demo.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(launch.demo.contactEmail.trim())) {
      showToast('Email liên hệ chưa đúng định dạng.', 'error');
      return;
    }
    setSaving(true);
    try {
      await saveLaunchSettings({ launch }, currentUserEmail);
      setDirty(false);
      showToast('Đã lưu giai đoạn ra mắt. Ứng dụng và trang Nâng cấp cập nhật ngay.', 'success');
    } catch {
      showToast('Không lưu được. Kiểm tra quyền Quản trị và quy tắc Firestore (v11.21).', 'error');
    } finally { setSaving(false); }
  };

  const writeAnnouncements = async (next: Announcement[], ok: string) => {
    setBusyAnn(true);
    try {
      await saveLaunchSettings({ announcements: next }, currentUserEmail);
      showToast(ok, 'success');
      return true;
    } catch {
      showToast('Không lưu được thông báo. Kiểm tra quyền Quản trị và quy tắc Firestore (v11.21).', 'error');
      return false;
    } finally { setBusyAnn(false); }
  };

  const list = settings.announcements;

  const saveDraft = async () => {
    if (!draft) return;
    const title = draft.title.trim();
    if (!title) { showToast('Nhập tiêu đề thông báo.', 'error'); return; }
    const exists = list.some(a => a.id === draft.id);
    if (!exists && list.length >= MAX_ANNOUNCEMENTS) { showToast(`Tối đa ${MAX_ANNOUNCEMENTS} thông báo. Xoá bớt thông báo cũ trước.`, 'error'); return; }
    const item: Announcement = { ...draft, title, body: draft.body.trim(), updatedAt: new Date().toISOString() };
    const next = exists ? list.map(a => (a.id === item.id ? item : a)) : [item, ...list];
    if (await writeAnnouncements(next, exists ? 'Đã cập nhật thông báo.' : 'Đã đăng thông báo.')) setDraft(null);
  };

  // bật/tắt, ghim: không đổi updatedAt để người đã đọc không bị báo lại
  const patchAnn = (id: string, patch: Partial<Announcement>, ok: string) =>
    writeAnnouncements(list.map(a => (a.id === id ? { ...a, ...patch } : a)), ok);

  const move = (id: string, dir: -1 | 1) => {
    const i = list.findIndex(a => a.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    const next = list.slice();
    [next[i], next[j]] = [next[j], next[i]];
    // thứ tự hiển thị theo ghim rồi ngày tạo → đổi chỗ bằng cách hoán đổi ngày tạo
    const ci = next[i].createdAt; next[i] = { ...next[i], createdAt: next[j].createdAt }; next[j] = { ...next[j], createdAt: ci };
    void writeAnnouncements(next, 'Đã đổi thứ tự.');
  };

  const remove = async (a: Announcement) => {
    if (!(await askConfirm({ title: 'Xoá thông báo?', message: `“${a.title}” sẽ không còn hiển thị với người dùng.`, okText: 'Xoá', danger: true }))) return;
    void writeAnnouncements(list.filter(x => x.id !== a.id), 'Đã xoá thông báo.');
  };

  const draftFromLaunch = () => {
    const d = blankDraft();
    const parts: string[] = [];
    if (launch.demo.enabled) {
      parts.push(`MedTran đang chạy thử${launch.demo.endsAt ? ` đến hết ngày ${formatDateVN(launch.demo.endsAt)}` : ''}. Trong thời gian này chưa nhận chuyển khoản; cần nâng cấp vui lòng gửi email${launch.demo.contactEmail ? ` tới ${launch.demo.contactEmail}` : ''}.`);
      if (launch.demo.giftDays > 0) parts.push(`Mỗi tài khoản đăng nhập trong thời gian chạy thử được tặng Level ${launch.demo.giftLevel} trong ${launch.demo.giftDays} ngày.`);
    }
    if (launch.promo.enabled && launch.promo.percent > 0) {
      parts.push(`${launch.promo.label}: giảm ${launch.promo.percent}% mọi gói${launch.promo.endsAt ? ` đến hết ngày ${formatDateVN(launch.promo.endsAt)}` : ''}.`);
    }
    d.title = launch.demo.enabled ? 'MedTran đang chạy thử' : `${launch.promo.label} ${launch.promo.percent}%`;
    d.kind = launch.demo.enabled ? 'info' : 'promo';
    d.pinned = true;
    d.body = parts.join('\n\n');
    d.expiresAt = (launch.demo.enabled ? launch.demo.endsAt : launch.promo.endsAt) || '';
    setDraft(d);
  };

  const card = 'rounded-2xl border border-slate-200 bg-white p-5';
  const sample = settings.pricing.level2.m1;

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h3 className="text-base font-semibold text-slate-900">Ra mắt & thông báo</h3>
        <p className="mt-1 text-xs text-slate-500">Bật giai đoạn chạy thử hoặc khuyến mãi, và soạn thông báo hiện trong ứng dụng. Mỗi mục tự hết hiệu lực sau ngày kết thúc.</p>
      </div>

      {/* Chạy thử */}
      <section className={card}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><FlaskConical className="w-4 h-4" /></span>
            <div className="min-w-0">
              <h4 className="text-sm font-semibold text-slate-900">Chạy thử (web demo)</h4>
              <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">Ẩn chuyển khoản ngân hàng; người cần nâng cấp gửi email. Mỗi tài khoản đăng nhập trong thời gian này được tặng Level ưu đãi một lần. Tắt đi thì trở lại bình thường, tài khoản đã nhận vẫn giữ ưu đãi tới hết hạn.</p>
              <p className={`mt-1.5 text-[11px] font-medium ${demoLive ? 'text-emerald-700' : demoExpired ? 'text-amber-700' : 'text-slate-400'}`}>
                {demoLive ? `Đang chạy${launch.demo.endsAt ? ` · đến hết ${formatDateVN(launch.demo.endsAt)}` : ''}` : demoExpired ? 'Đã qua ngày kết thúc: đang hoạt động như bình thường' : 'Đang tắt'}
              </p>
            </div>
          </div>
          <Toggle on={launch.demo.enabled} onChange={v => setDemo({ enabled: v })} label="Bật chạy thử" />
        </div>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={label} htmlFor="demo-end">Ngày kết thúc</label>
            <input id="demo-end" type="date" className={input} value={launch.demo.endsAt} onChange={e => setDemo({ endsAt: e.target.value })} />
            <p className="mt-1 text-[11px] text-slate-400">Để trống: chạy đến khi tắt.</p>
          </div>
          <div>
            <label className={label} htmlFor="demo-mail">Email nhận yêu cầu nâng cấp</label>
            <input id="demo-mail" type="email" inputMode="email" placeholder="lienhe@medtran.top" className={input} value={launch.demo.contactEmail} onChange={e => setDemo({ contactEmail: e.target.value.trim() })} />
            <p className="mt-1 text-[11px] text-slate-400">Để trống: dẫn tới trang Liên hệ.</p>
          </div>
          <div>
            <label className={label} htmlFor="demo-level">Ưu đãi tặng</label>
            <select id="demo-level" className={input} value={launch.demo.giftLevel} onChange={e => setDemo({ giftLevel: Number(e.target.value) })}>
              <option value={2}>Level 2 · Cơ bản</option>
              <option value={3}>Level 3 · Nâng cao</option>
              <option value={4}>Level 4 · Chuyên gia</option>
            </select>
          </div>
          <div>
            <label className={label} htmlFor="demo-days">Số ngày ưu đãi</label>
            <input id="demo-days" type="number" min={0} max={365} className={`${input} tabular-nums`} value={launch.demo.giftDays}
              onChange={e => setDemo({ giftDays: Math.max(0, Math.min(365, Math.floor(Number(e.target.value) || 0))) })} />
            <p className="mt-1 text-[11px] text-slate-400">0 = không tặng.</p>
          </div>
        </div>
      </section>

      {/* Khuyến mãi */}
      <section className={card}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0"><Tag className="w-4 h-4" /></span>
            <div className="min-w-0">
              <h4 className="text-sm font-semibold text-slate-900">Khuyến mãi ra mắt</h4>
              <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">Giảm giá mọi gói (Level 2–4 và Lưu trữ) trên ứng dụng và trang Nâng cấp, giá gốc hiện gạch ngang. Tắt đi thì về giá gốc.</p>
              <p className={`mt-1.5 text-[11px] font-medium ${promoLive ? 'text-emerald-700' : promoExpired ? 'text-amber-700' : 'text-slate-400'}`}>
                {promoLive ? `Đang áp dụng${launch.promo.endsAt ? ` · đến hết ${formatDateVN(launch.promo.endsAt)}` : ''}` : promoExpired ? 'Đã qua ngày kết thúc: đang dùng giá gốc' : 'Đang tắt'}
              </p>
            </div>
          </div>
          <Toggle on={launch.promo.enabled} onChange={v => setPromo({ enabled: v })} label="Bật khuyến mãi" />
        </div>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={label} htmlFor="promo-pct">Mức giảm (%)</label>
            <input id="promo-pct" type="number" min={1} max={90} className={`${input} tabular-nums`} value={launch.promo.percent}
              onChange={e => setPromo({ percent: Math.max(0, Math.min(90, Math.floor(Number(e.target.value) || 0))) })} />
          </div>
          <div>
            <label className={label} htmlFor="promo-end">Ngày kết thúc</label>
            <input id="promo-end" type="date" className={input} value={launch.promo.endsAt} onChange={e => setPromo({ endsAt: e.target.value })} />
          </div>
          <div>
            <label className={label} htmlFor="promo-label">Tên chương trình</label>
            <input id="promo-label" maxLength={60} className={input} value={launch.promo.label} onChange={e => setPromo({ label: e.target.value })} />
          </div>
        </div>
        {launch.promo.percent > 0 && (
          <p className="mt-3 text-[11px] text-slate-500">
            Ví dụ Level 2 · 1 tháng: <span className="line-through">{sample.toLocaleString('vi-VN')}đ</span> → <strong className="text-orange-700 tabular-nums">{discounted(sample, launch.promo.percent).toLocaleString('vi-VN')}đ</strong> (làm tròn tới 1.000đ)
          </p>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={saveLaunch} disabled={!dirty || saving}
          className="h-10 px-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:hover:bg-indigo-600 text-white text-sm font-semibold transition-colors">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Lưu chạy thử & khuyến mãi
        </button>
        {dirty && <button type="button" onClick={() => { setLaunch(settings.launch); setDirty(false); }} className="h-10 px-3 text-sm text-slate-600 hover:text-slate-900">Huỷ thay đổi</button>}
        {(launch.demo.enabled || launch.promo.enabled) && (
          <button type="button" onClick={draftFromLaunch} className="h-10 px-3 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 transition-colors">
            <Megaphone className="w-4 h-4 text-slate-500" />Soạn thông báo từ mục này
          </button>
        )}
      </div>

      {/* v16: Mã khuyến mại */}
      {getIdToken && <PromoCodesManager getIdToken={getIdToken} showToast={showToast} />}

      {/* Thông báo */}
      <section className={card}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0"><Megaphone className="w-4 h-4" /></span>
            <div className="min-w-0">
              <h4 className="text-sm font-semibold text-slate-900">Thông báo trong ứng dụng</h4>
              <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">Người dùng xem ở nút chuông. Bật “Tự hiện” thì cửa sổ thông báo tự mở khi họ chưa đọc. Sửa nội dung thì thông báo hiện lại như mới.</p>
            </div>
          </div>
          <button type="button" onClick={() => setDraft(blankDraft())} disabled={!!draft}
            className="shrink-0 h-9 px-3 inline-flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold transition-colors">
            <Plus className="w-4 h-4" />Thông báo mới
          </button>
        </div>

        {draft && (
          <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-indigo-800">{list.some(a => a.id === draft.id) ? 'Sửa thông báo' : 'Thông báo mới'}</span>
              <button type="button" aria-label="Đóng" onClick={() => setDraft(null)} className="p-1 text-slate-400 hover:text-slate-700"><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label className={label} htmlFor="ann-title-in">Tiêu đề</label>
              <input id="ann-title-in" maxLength={120} className={input} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder="Ví dụ: Web chạy thử đến 31/01/2027" />
            </div>
            <div>
              <label className={label} htmlFor="ann-body-in">Nội dung</label>
              <textarea id="ann-body-in" maxLength={2000} rows={5} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
                value={draft.body} onChange={e => setDraft({ ...draft, body: e.target.value })} placeholder="Xuống dòng được giữ nguyên; liên kết https://… bấm được." />
              <p className="mt-1 text-[11px] text-slate-400 text-right tabular-nums">{draft.body.length}/2000</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <span className={label}>Loại</span>
                <div className="flex flex-wrap gap-1.5">
                  {KINDS.map(k => (
                    <button key={k.id} type="button" onClick={() => setDraft({ ...draft, kind: k.id })}
                      className={`h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors ${draft.kind === k.id ? `${k.cls} border-current` : 'border-slate-200 text-slate-600 bg-white hover:bg-slate-50'}`}>
                      {k.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className={label} htmlFor="ann-exp">Hiển thị đến hết ngày</label>
                <input id="ann-exp" type="date" className={input} value={draft.expiresAt} onChange={e => setDraft({ ...draft, expiresAt: e.target.value })} />
              </div>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2"><input type="checkbox" className="w-4 h-4 accent-indigo-600" checked={draft.active} onChange={e => setDraft({ ...draft, active: e.target.checked })} />Đang hiển thị</label>
              <label className="inline-flex items-center gap-2"><input type="checkbox" className="w-4 h-4 accent-indigo-600" checked={draft.popup} onChange={e => setDraft({ ...draft, popup: e.target.checked })} />Tự hiện khi chưa đọc</label>
              <label className="inline-flex items-center gap-2"><input type="checkbox" className="w-4 h-4 accent-indigo-600" checked={draft.pinned} onChange={e => setDraft({ ...draft, pinned: e.target.checked })} />Ghim lên đầu</label>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={saveDraft} disabled={busyAnn}
                className="h-10 px-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors">
                {busyAnn ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}{list.some(a => a.id === draft.id) ? 'Lưu thay đổi' : 'Đăng thông báo'}
              </button>
              <button type="button" onClick={() => setDraft(null)} className="h-10 px-3 text-sm text-slate-600 hover:text-slate-900">Huỷ</button>
            </div>
          </div>
        )}

        <div className="mt-4 divide-y divide-slate-100">
          {list.length === 0 && !draft && <p className="py-6 text-center text-xs text-slate-400">Chưa có thông báo.</p>}
          {list.map((a, i) => {
            const k = KINDS.find(x => x.id === a.kind) || KINDS[0];
            const expired = !!a.expiresAt && Date.now() > Date.parse(`${a.expiresAt}T23:59:59+07:00`);
            return (
              <div key={a.id} className="py-3 flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${k.cls}`}>{k.label}</span>
                    <span className={`text-sm font-medium ${a.active && !expired ? 'text-slate-900' : 'text-slate-400 line-through'}`}>{a.title}</span>
                    {a.pinned && <Pin className="w-3.5 h-3.5 text-slate-400" aria-label="Ghim" />}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {a.active ? (expired ? 'Hết hạn' : 'Đang hiển thị') : 'Đang ẩn'}
                    {a.popup ? ' · tự hiện' : ''}
                    {a.expiresAt ? ` · đến ${formatDateVN(a.expiresAt)}` : ''}
                    {` · sửa ${new Date(a.updatedAt).toLocaleDateString('vi-VN')}`}
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <IconBtn label="Lên" onClick={() => move(a.id, -1)} disabled={busyAnn || i === 0}><ArrowUp className="w-4 h-4" /></IconBtn>
                  <IconBtn label="Xuống" onClick={() => move(a.id, 1)} disabled={busyAnn || i === list.length - 1}><ArrowDown className="w-4 h-4" /></IconBtn>
                  <IconBtn label={a.pinned ? 'Bỏ ghim' : 'Ghim'} onClick={() => patchAnn(a.id, { pinned: !a.pinned }, a.pinned ? 'Đã bỏ ghim.' : 'Đã ghim.')} disabled={busyAnn}><Pin className={`w-4 h-4 ${a.pinned ? 'text-indigo-600' : ''}`} /></IconBtn>
                  <IconBtn label={a.active ? 'Ẩn' : 'Hiện'} onClick={() => patchAnn(a.id, { active: !a.active }, a.active ? 'Đã ẩn thông báo.' : 'Đã hiện thông báo.')} disabled={busyAnn}>{a.active ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}</IconBtn>
                  <IconBtn label="Sửa" onClick={() => setDraft({ ...a })} disabled={busyAnn || !!draft}><Pencil className="w-4 h-4" /></IconBtn>
                  <IconBtn label="Xoá" onClick={() => remove(a)} disabled={busyAnn} danger><Trash2 className="w-4 h-4" /></IconBtn>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

const IconBtn: React.FC<{ label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }> = ({ label: l, onClick, disabled, danger, children }) => (
  <button type="button" aria-label={l} title={l} onClick={onClick} disabled={disabled}
    className={`p-2 rounded-lg transition-colors disabled:opacity-30 ${danger ? 'text-slate-400 hover:text-rose-600 hover:bg-rose-50' : 'text-slate-400 hover:text-slate-800 hover:bg-slate-100'}`}>
    {children}
  </button>
);
