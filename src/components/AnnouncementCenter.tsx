/**
 * v11.21: cửa sổ thông báo trong ứng dụng.
 * Nội dung do Quản trị soạn trong "Quản trị → Ra mắt & thông báo" (appConfig/settings.announcements),
 * cùng trạng thái chạy thử / khuyến mãi hiện tại. Đánh dấu "đã đọc" lưu trên máy (localStorage);
 * sửa nội dung một thông báo thì nó hiện lại như thông báo mới.
 */
import React from 'react';
import { Bell, X, Megaphone, Tag, AlertTriangle, CheckCircle2, Info, Pin, FlaskConical, Mail, Clock, XCircle, PartyPopper, Share2 } from 'lucide-react';
import { collection, query, orderBy, limit, onSnapshot, writeBatch, doc } from 'firebase/firestore';
import { db } from '../firebase';
import {
  type Announcement,
  type AppSettingsConfig,
  activeAnnouncements,
  announcementSeenKey,
  formatDateVN,
  isDemoActive,
  isPromoActive,
} from '../services/appSettings';

const SEEN_KEY = 'medtran_announcements_seen_v1';

/** v12.5.2: thông báo riêng của tài khoản (users/{uid}/notifications) — do máy chủ tạo khi gửi / duyệt / từ chối yêu cầu nâng cấp */
export interface PersonalNotice { id: string; kind: string; status: string; title: string; body: string; read: boolean; createdAt?: any }
export function usePersonalNotices(uid: string | null | undefined) {
  const [list, setList] = React.useState<PersonalNotice[]>([]);
  React.useEffect(() => {
    if (!uid) { setList([]); return; }
    const q = query(collection(db, 'users', uid, 'notifications'), orderBy('createdAt', 'desc'), limit(20));
    return onSnapshot(q, snap => setList(snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }))), () => setList([]));
  }, [uid]);
  const unread = React.useMemo(() => list.filter(n => !n.read), [list]);
  const markAllRead = React.useCallback(async () => {
    if (!uid || !unread.length) return;
    try {
      const b = writeBatch(db);
      unread.forEach(n => b.update(doc(db, 'users', uid, 'notifications', n.id), { read: true }));
      await b.commit();
    } catch { /* chưa đăng quy tắc v12.5.2 */ }
  }, [uid, unread]);
  return { list, unread, unreadCount: unread.length, markAllRead };
}
const NOTICE_STYLE: Record<string, { icon: React.ElementType; cls: string; border: string }> = {
  pending: { icon: Clock, cls: 'bg-amber-50 text-amber-600', border: 'border-amber-200' },
  approved: { icon: PartyPopper, cls: 'bg-emerald-50 text-emerald-600', border: 'border-emerald-300 bg-emerald-50/40' },
  rejected: { icon: XCircle, cls: 'bg-slate-100 text-slate-600', border: 'border-slate-200' },
  up: { icon: PartyPopper, cls: 'bg-emerald-50 text-emerald-600', border: 'border-emerald-300 bg-emerald-50/40' },
  down: { icon: AlertTriangle, cls: 'bg-amber-50 text-amber-600', border: 'border-amber-200' },
  changed: { icon: Info, cls: 'bg-indigo-50 text-indigo-600', border: 'border-indigo-200' },
  expiring: { icon: Clock, cls: 'bg-orange-50 text-orange-600', border: 'border-orange-200 bg-orange-50/40' },
  expired: { icon: AlertTriangle, cls: 'bg-rose-50 text-rose-600', border: 'border-rose-200' },
};

function readSeen(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
    return new Set(Array.isArray(raw) ? raw.filter((x: unknown) => typeof x === 'string') : []);
  } catch { return new Set(); }
}
function writeSeen(keys: Set<string>) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(Array.from(keys).slice(-200))); } catch { /* */ }
}

export function useAnnouncements(settings: AppSettingsConfig) {
  const [seen, setSeen] = React.useState<Set<string>>(() => readSeen());
  const list = React.useMemo(() => activeAnnouncements(settings), [settings]);
  const unread = React.useMemo(() => list.filter(a => !seen.has(announcementSeenKey(a))), [list, seen]);
  const markAllSeen = React.useCallback(() => {
    setSeen(prev => {
      const next = new Set(prev);
      list.forEach(a => next.add(announcementSeenKey(a)));
      writeSeen(next);
      return next;
    });
  }, [list]);
  return { list, unread, unreadCount: unread.length, markAllSeen };
}

const KIND: Record<Announcement['kind'], { icon: React.ElementType; cls: string; label: string }> = {
  info: { icon: Info, cls: 'bg-indigo-50 text-indigo-600', label: 'Thông tin' },
  promo: { icon: Tag, cls: 'bg-orange-50 text-orange-600', label: 'Khuyến mãi' },
  warning: { icon: AlertTriangle, cls: 'bg-amber-50 text-amber-600', label: 'Lưu ý' },
  success: { icon: CheckCircle2, cls: 'bg-emerald-50 text-emerald-600', label: 'Cập nhật' },
};

export const AnnouncementBell: React.FC<{ count: number; onClick: () => void; className?: string }> = ({ count, onClick, className = '' }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={count > 0 ? `Thông báo, ${count} chưa đọc` : 'Thông báo'}
    title="Thông báo"
    className={`relative p-2 rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors shrink-0 ${className}`}
  >
    <Bell className="w-[18px] h-[18px]" />
    {count > 0 && (
      <span className="absolute top-0.5 right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-semibold leading-4 text-center tabular-nums">
        {count > 9 ? '9+' : count}
      </span>
    )}
  </button>
);

/** đoạn văn bản thường: xuống dòng giữ nguyên, liên kết http(s) bấm được */
const RichText: React.FC<{ text: string }> = ({ text }) => {
  const parts = text.split(/(https?:\/\/[^\s<>"')]+)/g);
  return (
    <p className="text-[13px] leading-relaxed text-slate-700 whitespace-pre-line break-words">
      {parts.map((p, i) => /^https?:\/\//.test(p)
        ? <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="text-indigo-700 underline underline-offset-2">{p}</a>
        : <React.Fragment key={i}>{p}</React.Fragment>)}
    </p>
  );
};

export const AnnouncementModal: React.FC<{
  settings: AppSettingsConfig;
  list: Announcement[];
  unreadKeys: Set<string>;
  onClose: () => void;
  personal?: PersonalNotice[];
  onUpgrade?: () => void;
}> = ({ settings, list, unreadKeys, onClose, personal = [], onUpgrade }) => {
  const demo = isDemoActive(settings);
  const promo = isPromoActive(settings);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[160] flex items-end sm:items-center justify-center sm:p-4 bg-slate-900/50 backdrop-blur-[2px]"
      role="presentation" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="ann-title"
        className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 flex flex-col max-h-[88dvh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <h2 id="ann-title" className="text-base font-semibold text-slate-900 inline-flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-indigo-600" />Thông báo
          </h2>
          <button type="button" onClick={onClose} aria-label="Đóng"
            className="p-2 -m-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {personal.length > 0 && (
            <section className="space-y-2" aria-label="Thông báo của bạn">
              <h3 className="text-[11px] font-semibold text-slate-500">Của bạn</h3>
              {personal.slice(0, 5).map(n => {
                const st = NOTICE_STYLE[n.status] || NOTICE_STYLE.pending;
                const Icon = n.kind === 'share' ? Share2 : st.icon;
                const t = n.createdAt?.toDate ? n.createdAt.toDate() : null;
                return (
                  <article key={n.id} className={`rounded-xl border p-4 ${st.border}`}>
                    <div className="flex items-start gap-3">
                      <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${st.cls}`}><Icon className="w-4 h-4" /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-sm font-semibold text-slate-900">{n.title}</h4>
                          {!n.read && <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-600 text-[10px] font-semibold">Mới</span>}
                        </div>
                        {t && <div className="mt-0.5 text-[11px] text-slate-400">{t.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })}</div>}
                        <p className="mt-2 text-[13px] leading-relaxed text-slate-700">{n.body}</p>
                        {onUpgrade && (n.status === 'expiring' || n.status === 'expired') && (
                          <button type="button" onClick={onUpgrade}
                            className="mt-2.5 h-9 px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors">Gia hạn ngay</button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
              {(list.length > 0 || demo || promo) && <h3 className="pt-2 text-[11px] font-semibold text-slate-500">Từ MedTran</h3>}
            </section>
          )}
          {(demo || promo) && (
            <div className="space-y-2">
              {demo && (
                <div className="flex items-start gap-2.5 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-slate-700">
                  <FlaskConical className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-slate-900">Đang chạy thử{settings.launch.demo.endsAt ? ` đến hết ${formatDateVN(settings.launch.demo.endsAt)}` : ''}.</strong>{' '}
                    Chưa nhận chuyển khoản; cần nâng cấp, mở <b>Nâng cấp & Lưu trữ</b> và bấm <b>Gửi yêu cầu nâng cấp</b>
                    {settings.launch.demo.contactEmail ? <>, hoặc gửi email tới <a href={`mailto:${settings.launch.demo.contactEmail}`} className="text-indigo-700 font-semibold inline-flex items-center gap-0.5"><Mail className="w-3 h-3" />{settings.launch.demo.contactEmail}</a></> : ''}.
                    {settings.launch.demo.giftDays > 0 && ` Tài khoản đăng nhập trong thời gian này được tặng Level ${settings.launch.demo.giftLevel} trong ${settings.launch.demo.giftDays} ngày.`}
                  </span>
                </div>
              )}
              {promo && (
                <div className="flex items-start gap-2.5 rounded-xl border border-orange-200 bg-orange-50 px-3.5 py-2.5 text-xs text-orange-900">
                  <Tag className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                  <span><strong>{settings.launch.promo.label}: giảm {settings.launch.promo.percent}% mọi gói</strong>{settings.launch.promo.endsAt ? ` đến hết ${formatDateVN(settings.launch.promo.endsAt)}` : ''}.</span>
                </div>
              )}
            </div>
          )}

          {list.length === 0 && !demo && !promo && personal.length === 0 && (
            <div className="py-10 text-center text-sm text-slate-500">Chưa có thông báo nào.</div>
          )}

          {list.map(a => {
            const k = KIND[a.kind] || KIND.info;
            const Icon = k.icon;
            const isNew = unreadKeys.has(announcementSeenKey(a));
            return (
              <article key={a.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex items-start gap-3">
                  <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${k.cls}`}><Icon className="w-4 h-4" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-semibold text-slate-900">{a.title}</h3>
                      {a.pinned && <Pin className="w-3.5 h-3.5 text-slate-400" aria-label="Ghim" />}
                      {isNew && <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-600 text-[10px] font-semibold">Mới</span>}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {k.label} · {new Date(a.updatedAt || a.createdAt).toLocaleDateString('vi-VN')}
                      {a.expiresAt && ` · đến ${formatDateVN(a.expiresAt)}`}
                    </div>
                    {a.body && <div className="mt-2"><RichText text={a.body} /></div>}
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 flex justify-end">
          <button type="button" onClick={onClose}
            className="h-10 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors">
            Đã hiểu
          </button>
        </div>
      </div>
    </div>
  );
};
