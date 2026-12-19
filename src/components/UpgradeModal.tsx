import React, { useState } from 'react';
import {
  X,
  Check,
  HardDrive,
  Key,
  Sparkles,
  Building2,
  ExternalLink,
  ShieldCheck,
  QrCode,
  Copy,
  Info,
  Mail,
  Gift,
  Tag,
  Loader2,
  Clock,
  CheckCircle2,
  XCircle,
  Ticket,
  Download,
} from 'lucide-react';
import { UserProfile, getEffectiveUserLevel, hasCloudStorageAccess, formatLevelExpiration } from '../types';
import { levelName } from '../services/levels';
import { buildBankQrUrl, effectivePricing, isDemoActive, isPromoActive, formatDateVN, discounted } from '../services/appSettings';
import { useAppSettings } from '../services/appSettingsSync';
import { collection, query, where, getDocs, doc, onSnapshot } from 'firebase/firestore';
import { db, auth } from '../firebase';

/** v19.4: ghép ảnh QR + số tiền + mã chuyển khoản thành một ảnh để lưu (ảnh từ cùng tên miền nên canvas không bị khoá). */
async function composeQrImage(qr: Blob, lines: string[]): Promise<Blob> {
  const url = URL.createObjectURL(qr);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const W = 720, pad = 40, qrW = W - pad * 2;
    const qrH = Math.round(qrW * (img.naturalHeight / Math.max(1, img.naturalWidth)));
    const H = pad + 56 + qrH + 24 + lines.length * 46 + pad;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'); if (!g) throw new Error('canvas');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#4338ca'; g.font = '600 30px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'; g.textAlign = 'center';
    g.fillText('MedTran · Chuyển khoản', W / 2, pad + 34);
    g.drawImage(img, pad, pad + 56, qrW, qrH);
    let y = pad + 56 + qrH + 24 + 32;
    lines.forEach((t, i) => {
      g.fillStyle = i === 0 ? '#0f172a' : '#334155';
      g.font = `${i === 0 ? '700 36px' : '500 26px'} system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      g.fillText(t, W / 2, y, W - pad * 2); y += 46;
    });
    return await new Promise<Blob>((ok, bad) => c.toBlob(b => b ? ok(b) : bad(new Error('blob')), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

interface UpgradeModalProps {
  userProfile: UserProfile | null;
  isPrimaryAdmin: boolean;
  onClose: () => void;
  /** v12.6: gói / thời hạn chọn sẵn (từ trang Nâng cấp: /app/?upgrade=level3&period=m3) */
  initialPkg?: string;
  initialPeriod?: string;
}

type Period = 'm1' | 'm3' | 'm6' | 'y1';
type Pkg = 'level2' | 'level3' | 'level4' | 'storage' | 'keysupport';

const formatVnd = (n: number): string =>
  `${Math.max(0, Math.round(Number(n) || 0)).toLocaleString('vi-VN')}đ`;

const PERIODS: { id: Period; label: string; months: number }[] = [
  { id: 'm1', label: '1 tháng', months: 1 }, // v16: gói dùng thử, mỗi tài khoản mua một lần đầu
  { id: 'm3', label: '3 tháng', months: 3 },
  { id: 'm6', label: '6 tháng', months: 6 },
  { id: 'y1', label: '12 tháng', months: 12 },
];

/** Mỗi gói một màu nhận diện (giao diện nhiều màu), cùng độ đậm nhạt để không gói nào lấn át */
const PKGS: {
  id: Pkg; level: string; title: string; icon: React.ElementType; features: string[]; note?: string;
  ring: string; chip: string; dot: string; price: string;
}[] = [
  {
    id: 'level2', level: 'Level 2', title: 'Gói Cơ bản · 1 key', icon: Key,
    features: ['Không giới hạn lượt dịch và tóm tắt mỗi ngày', '1 key Google Gemini miễn phí, 3 luồng', 'Bản dịch giữ định dạng có dấu bản quyền MedTran'],
    note: 'Sản lượng thực tế phụ thuộc hạn mức token miễn phí Google cấp cho key.',
    ring: 'border-violet-500 ring-2 ring-violet-500/20', chip: 'bg-violet-100 text-violet-700', dot: 'bg-violet-500', price: 'text-violet-700',
  },
  {
    id: 'level3', level: 'Level 3', title: 'Gói Nâng cao · nhiều key', icon: Sparkles,
    features: ['Không giới hạn lượt dịch, thêm nhiều key Gemini cùng lúc', 'Tự đổi key khi hết lượt, tới 6 luồng song song', 'Bản dịch giữ định dạng có dấu bản quyền MedTran'],
    note: 'Chỉ dùng key Google Gemini miễn phí.',
    ring: 'border-sky-500 ring-2 ring-sky-500/20', chip: 'bg-sky-100 text-sky-700', dot: 'bg-sky-500', price: 'text-sky-700',
  },
  {
    id: 'level4', level: 'Level 4', title: 'Gói Chuyên gia', icon: Building2,
    features: ['Bản dịch giữ định dạng KHÔNG có dấu bản quyền', 'Nhiều hệ thống AI (OpenRouter, OpenAI, DeepSeek…), Proxy Engine, key hệ thống MedTran, tới 64 luồng'],
    ring: 'border-orange-500 ring-2 ring-orange-500/20', chip: 'bg-orange-100 text-orange-700', dot: 'bg-orange-500', price: 'text-orange-700',
  },
  {
    id: 'storage', level: 'Gói riêng', title: 'Lưu trữ bản dịch online', icon: HardDrive,
    features: ['Lưu toàn bộ bản dịch, trang giữ định dạng và tóm tắt lên tài khoản', 'Mở lại trên mọi máy; dùng kèm Level 1–4'],
    note: 'Chưa mua gói: mọi Level 1–4 đều được lưu thử 5 trang online.',
    ring: 'border-emerald-500 ring-2 ring-emerald-500/20', chip: 'bg-emerald-100 text-emerald-700', dot: 'bg-emerald-500', price: 'text-emerald-700',
  },
  {
    // v13: gói Hỗ trợ lấy key — mua một lần, được cấp 1 key từ kho key hỗ trợ (không phải key Google)
    id: 'keysupport', level: 'Mua một lần', title: 'Hỗ trợ lấy key', icon: Key,
    features: ['Được cấp 1 key AI dùng ngay, không cần tự tạo key Gemini', 'Key chạy qua máy chủ MedTran, dùng được ở mọi Level', 'Mua lại để được thêm key'],
    note: 'Key do MedTran cấp từ nhà cung cấp AI khác Google. Lượt dùng của key do nhà cung cấp đó quy định.',
    ring: 'border-amber-500 ring-2 ring-amber-500/20', chip: 'bg-amber-100 text-amber-800', dot: 'bg-amber-500', price: 'text-amber-700',
  },
];

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  userProfile,
  isPrimaryAdmin,
  onClose,
  initialPkg,
  initialPeriod,
}) => {
  const settings = useAppSettings();
  const [period, setPeriod] = useState<Period>(() => (['m1', 'm3', 'm6', 'y1'].includes(String(initialPeriod)) ? initialPeriod : 'm1') as Period);
  // v16: kỳ 1 tháng là gói dùng thử — chỉ cho lần mua đầu tiên (đã có đơn Level / Lưu trữ được duyệt thì chỉ từ 3 tháng)
  const [trialUsed, setTrialUsed] = useState(false);
  // v13: chọn sẵn gói cao hơn gói đang dùng (trước đây luôn chọn Level 2, kể cả khi đang dùng Level 2)
  // v13: gói Hỗ trợ lấy key có màn hình mua riêng, tách khỏi các gói Level (mở từ Quản lý API Keys)
  const keyMode = initialPkg === 'keysupport';
  const [pkg, setPkg] = useState<Pkg>(() => {
    if (['level2', 'level3', 'level4', 'storage', 'keysupport'].includes(String(initialPkg))) return initialPkg as Pkg;
    const lv = getEffectiveUserLevel(userProfile, isPrimaryAdmin);
    return (lv >= 4 ? 'storage' : lv === 3 ? 'level4' : lv === 2 ? 'level3' : 'level2') as Pkg;
  });
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const transferRef = React.useRef<HTMLDivElement>(null);
  // v12.5: "Báo đã chuyển khoản" gửi yêu cầu ngay trong ứng dụng (máy chủ báo Telegram cho quản trị)
  const [noteOpen, setNoteOpen] = useState(false);
  const [justSent, setJustSent] = useState(false);
  React.useEffect(() => { setJustSent(false); }, [pkg, period]);
  const [reportNote, setReportNote] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportErr, setReportErr] = useState('');
  const [lastReq, setLastReq] = useState<any | null>(null);
  const loadLastReq = React.useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    try {
      const snap = await getDocs(query(collection(db, 'upgradeRequests'), where('uid', '==', uid)));
      const all = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
      setTrialUsed(all.some(x => x.status === 'approved' && x.pkg !== 'keysupport'));
      const list = all
        .filter(x => (x.pkg === 'keysupport') === keyMode)
        // v16: bỏ mã chuyển khoản tạo sẵn (chưa báo) và đơn đã đóng, chỉ hiện đơn đang chờ / đã xử lý
        .filter(x => ['pending', 'approved', 'rejected'].includes(String(x.status)))
        .sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
      setLastReq(list[0] || null);
    } catch { /* chưa đăng quy tắc v12.5 */ }
  }, [keyMode]);
  React.useEffect(() => { void loadLastReq(); }, [loadLastReq]);
  React.useEffect(() => { if (trialUsed && period === 'm1') setPeriod('m3'); }, [trialUsed, period]);

  const effLevel = getEffectiveUserLevel(userProfile, isPrimaryAdmin);
  const storageActive = hasCloudStorageAccess(userProfile, effLevel);
  const levelExp = formatLevelExpiration(userProfile?.levelExpiresAt);
  const storageExp = formatLevelExpiration(userProfile?.cloudStorageExpiresAt);

  const periodInfo = PERIODS.find(p => p.id === period)!;
  const pkgInfo = PKGS.find(p => p.id === pkg)!;
  // v13: gói Hỗ trợ lấy key mua một lần → luôn gửi thời hạn "m1"
  const isKey = pkg === 'keysupport';
  const reqPeriod: Period = isKey ? 'm1' : period;
  const periodText = isKey ? 'một lần' : periodInfo.label;
  const cardPeriod = (p: Pkg): Period => (p === 'keysupport' ? 'm1' : period);
  // v11.21: giá đang áp dụng (đã trừ khuyến mãi ra mắt nếu Quản trị bật); giá gốc để gạch ngang
  const demo = isDemoActive(settings);
  const promo = isPromoActive(settings);
  const prices = effectivePricing(settings);
  const listPrice = (p: Pkg) => settings.pricing[p][cardPeriod(p)];
  // v16: mã khuyến mại giảm % (không cộng dồn với khuyến mãi ra mắt: lấy mức giảm cao hơn, giống máy chủ)
  const [promoInput, setPromoInput] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoMsg, setPromoMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [applied, setApplied] = useState<{ code: string; percent: number; pkgs: string[]; label: string; endsAt: string } | null>(null);
  const launchPct = (p: Pkg) => (promo && p !== 'keysupport' ? Number(settings.launch.promo.percent) || 0 : 0);
  const codePct = (p: Pkg) => (applied && applied.pkgs.includes(p) ? applied.percent : 0);
  const priceOf = (p: Pkg, per: Period) => (codePct(p) > launchPct(p) ? discounted(settings.pricing[p][per], codePct(p)) : prices[p][per]);
  const codeUsed = codePct(pkg) > launchPct(pkg) ? applied!.code : '';
  const amount = priceOf(pkg, reqPeriod);
  const applyPromo = async () => {
    const c = promoInput.trim().toUpperCase().replace(/\s+/g, '');
    if (!c) return;
    setPromoBusy(true); setPromoMsg(null);
    try {
      const t = await auth.currentUser?.getIdToken();
      if (!t) throw new Error('Bạn cần đăng nhập lại.');
      const r = await fetch('/api/site', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ type: 'promoApply', code: c }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error || 'Chưa áp dụng được mã, bạn thử lại sau ít phút.');
      if (j.kind === 'percent') {
        const pk = (Array.isArray(j.pkgs) ? j.pkgs : []).map(String);
        setApplied({ code: String(j.code), percent: Number(j.percent) || 0, pkgs: pk, label: String(j.label || ''), endsAt: String(j.endsAt || '') });
        const names = pk.map((k: string) => PKG_NAME[k] || k).join(', ');
        const lower = PKGS.filter(x => pk.includes(x.id) && (Number(j.percent) || 0) <= launchPct(x.id)).length > 0;
        setPromoMsg({ ok: true, text: `Mã ${j.code}: giảm ${j.percent}% cho ${names}${j.endsAt ? `, dùng đến hết ${formatDateVN(j.endsAt)}` : ''}.${lower ? ' Gói nào đang có khuyến mãi cao hơn thì giữ mức cao hơn.' : ''}` });
        if (!pk.includes(pkg)) { const first = PKGS.find(x => pk.includes(x.id) && (x.id === 'keysupport') === keyMode); if (first) setPkg(first.id); }
      } else {
        setApplied(null);
        setPromoMsg({ ok: true, text: String(j.message || 'Đã nhận quà từ mã khuyến mại.') });
      }
      setPromoInput('');
    } catch (e: any) { setPromoMsg({ ok: false, text: e?.message || 'Chưa áp dụng được mã.' }); }
    finally { setPromoBusy(false); }
  };
  const monthly = (p: Pkg) => settings.pricing[p].m1;
  const saving = (p: Pkg) => {
    const full = monthly(p) * periodInfo.months;
    const price = settings.pricing[p][period];
    return p !== 'keysupport' && period !== 'm1' && full > price ? Math.round((1 - price / full) * 100) : 0;
  };

  // v12.6: mã chuyển khoản ngắn do máy chủ cấp cho đúng gói + thời hạn (ví dụ MTK7Q2XP) — không có @, dễ gõ, dùng để đối chiếu / tự động duyệt
  const hasBank = !!(settings.bankTransfer.accountNumber || settings.bankTransfer.qrImageUrl);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [codeErr, setCodeErr] = useState('');
  const [intentIds, setIntentIds] = useState<Record<string, string>>({}); // v19: id đơn ứng với mã chuyển khoản (để tự kiểm tra tiền về)
  const codeKey = `${pkg}_${reqPeriod}_${codeUsed}`;
  const code = codes[codeKey] || '';
  React.useEffect(() => {
    if (demo || !hasBank || codes[codeKey]) return;
    let alive = true; setCodeErr('');
    (async () => {
      try {
        const t = await auth.currentUser?.getIdToken();
        if (!t) return;
        const r = await fetch('/api/site', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ type: 'upgradeIntent', pkg, period: reqPeriod, ...(codeUsed ? { promoCode: codeUsed } : {}) }) });
        const j = await r.json().catch(() => ({}));
        if (!alive) return;
        if (r.ok && j.code) { setCodes(c => ({ ...c, [codeKey]: String(j.code) })); if (j.id) setIntentIds(m => ({ ...m, [codeKey]: String(j.id) })); }
        else setCodeErr(j?.error || 'Chưa lấy được mã chuyển khoản, bạn thử lại sau ít phút.');
      } catch { if (alive) setCodeErr('Chưa lấy được mã chuyển khoản, kiểm tra kết nối mạng.'); }
    })();
    return () => { alive = false; };
  }, [codeKey, demo, hasBank]); // eslint-disable-line react-hooks/exhaustive-deps
  const memo = code;
  const qrUrl = code ? buildBankQrUrl(settings.bankTransfer, { amount, addInfo: code }) : '';

  // v19.4: "Lưu ảnh QR" — tải sẵn ảnh (qua /api/site cùng tên miền) rồi ghép thêm số tiền + mã chuyển khoản.
  // iPhone Safari chỉ mở bảng Chia sẻ ngay trong lúc bấm, nên ảnh phải có sẵn trước khi bấm.
  const [qrFile, setQrFile] = useState<File | null>(null);
  const [qrSaveMsg, setQrSaveMsg] = useState('');
  React.useEffect(() => {
    setQrFile(null); setQrSaveMsg('');
    if (!code || !qrUrl) return;
    let alive = true;
    (async () => {
      const get = async (u: string, init?: RequestInit) => {
        const r = await fetch(u, init);
        const b = await r.blob();
        if (!r.ok || !/^image\//.test(b.type)) throw new Error('qr');
        return b;
      };
      let blob: Blob | null = null;
      try { blob = await get(`/api/site?qr=1&amount=${Math.round(amount)}&memo=${encodeURIComponent(code)}`); }
      catch { try { blob = await get(qrUrl, { mode: 'cors' }); } catch { blob = null; } }
      if (!alive || !blob) return;
      const name = `MedTran-QR-${code}.png`;
      let out: Blob = blob;
      try { out = await composeQrImage(blob, [formatVnd(amount), `Nội dung: ${code}`, `${pkgInfo.title} · ${periodText}`]); } catch { /* giữ ảnh QR gốc */ }
      if (alive) setQrFile(new File([out], name, { type: out.type || 'image/png' }));
    })();
    return () => { alive = false; };
  }, [code, qrUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveQr = () => {
    setQrSaveMsg('');
    const f = qrFile;
    const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
    if (f && touch && typeof navigator.share === 'function' && navigator.canShare?.({ files: [f] })) {
      navigator.share({ files: [f], title: 'Mã QR chuyển khoản MedTran' })
        .then(() => setQrSaveMsg('Chọn “Lưu hình ảnh” để lưu vào Ảnh, rồi mở ứng dụng ngân hàng và quét ảnh từ thư viện.'))
        .catch((e: any) => { if (e?.name !== 'AbortError') setQrSaveMsg('Chưa mở được bảng chia sẻ. Bạn nhấn giữ ảnh QR rồi chọn “Lưu vào Ảnh”.'); });
      return;
    }
    if (f) {
      const u = URL.createObjectURL(f);
      const a = document.createElement('a'); a.href = u; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 30_000);
      setQrSaveMsg(touch ? 'Ảnh đã tải về. Mở ứng dụng ngân hàng, chọn quét mã QR từ ảnh trong thư viện.' : 'Đã tải ảnh QR về máy.');
      return;
    }
    // chưa tải được ảnh: mở ảnh ở thẻ mới để nhấn giữ / chuột phải lưu
    window.open(`/api/site?qr=1&amount=${Math.round(amount)}&memo=${encodeURIComponent(code)}`, '_blank', 'noopener');
    setQrSaveMsg('Ảnh QR mở ở thẻ mới: nhấn giữ ảnh (điện thoại) hoặc chuột phải (máy tính) để lưu.');
  };

  // v19: Ngân hàng tự động — có mã chuyển khoản là màn này tự kiểm tra tiền về (tối đa 30 phút), khách không cần bấm
  // "Tôi đã chuyển khoản". Ngân hàng tự động đang tắt / MB tạm dừng → active=false: giữ nút "Tôi đã chuyển khoản" như cũ.
  // v19.3 nhanh hơn: (1) nghe trực tiếp đơn trên Firestore → đơn được duyệt là cửa sổ báo ngay (dưới 1 giây);
  // (2) vẫn hỏi máy chủ theo nhịp máy chủ gợi ý (pollMs: 20 giây khi dùng trạm ở nhà / SePay, 60 giây khi máy chủ tự đọc MB) —
  // vừa dự phòng nếu không nghe được, vừa báo máy chủ "khách đang ở màn chuyển khoản" để trạm đọc MB dày hơn.
  const intentId = intentIds[codeKey] || '';
  const [bankAuto, setBankAuto] = useState<null | boolean>(null); // null = đang hỏi máy chủ
  const [autoBank, setAutoBank] = useState<'idle' | 'checking' | 'approved' | 'timeout'>('idle');
  const [autoRound, setAutoRound] = useState(0); // bấm "Kiểm tra lại" sau khi dừng → chạy lại
  const [autoTries, setAutoTries] = useState(0);
  const [nextAt, setNextAt] = useState(0);
  const [nowTick, setNowTick] = useState(Date.now());
  const [live, setLive] = useState(false); // đang nghe trực tiếp đơn
  const AUTO_EVERY = 60_000, AUTO_FOR = 30 * 60_000;
  const askBank = async (op: 'status' | 'check', id: string) => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) return null;
    const r = await fetch('/api/bank', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ op, id }) });
    const j = await r.json().catch(() => ({}));
    return r.ok ? j : null;
  };
  // hỏi một lần: ngân hàng tự động có đang bật không
  React.useEffect(() => {
    if (demo || !hasBank || !intentId || bankAuto !== null) return;
    let alive = true;
    askBank('status', intentId).then(j => {
      if (!alive) return;
      setBankAuto(!!j?.active);
      if (j?.status === 'approved') { setAutoBank('approved'); void loadLastReq(); }
    }).catch(() => { if (alive) setBankAuto(false); });
    return () => { alive = false; };
  }, [intentId, demo, hasBank, bankAuto]); // eslint-disable-line react-hooks/exhaustive-deps
  // trạng thái đơn đổi (từ nghe trực tiếp hoặc hỏi máy chủ) → cập nhật màn hình; trả true khi đã có kết quả cuối
  const onOrderStatus = React.useCallback((status: string) => {
    if (status === 'approved') { setAutoBank('approved'); void loadLastReq(); return true; }
    if (status && !['pending', 'awaiting'].includes(status)) { setAutoBank('idle'); void loadLastReq(); return true; }
    return false;
  }, [loadLastReq]); // eslint-disable-line react-hooks/exhaustive-deps
  // (1) nghe trực tiếp đơn
  React.useEffect(() => {
    if (!bankAuto || !intentId || demo || !hasBank) return;
    let done = false;
    const off = onSnapshot(doc(db, 'upgradeRequests', intentId), snap => {
      setLive(true);
      if (!done && snap.exists() && onOrderStatus(String(snap.data()?.status || ''))) done = true;
    }, () => setLive(false)); // không nghe được (quy tắc / mạng) → chỉ còn hỏi máy chủ
    return () => { off(); setLive(false); };
  }, [bankAuto, intentId, autoRound, demo, hasBank, onOrderStatus]);
  // (2) hỏi máy chủ theo nhịp máy chủ gợi ý
  React.useEffect(() => {
    if (!bankAuto || !intentId || demo || !hasBank) return;
    let alive = true, tries = 0, timer: any = null, every = AUTO_EVERY;
    const until = Date.now() + AUTO_FOR;
    setAutoBank(a => (a === 'approved' ? a : 'checking')); setAutoTries(0);
    const schedule = (ms: number) => { setNextAt(Date.now() + ms); timer = setTimeout(tick, ms); };
    const tick = async () => {
      if (!alive) return;
      tries++; setAutoTries(tries);
      try {
        const j = await askBank('check', intentId);
        if (!alive) return;
        if (j && Number(j.pollMs) >= 5_000) every = Math.min(120_000, Number(j.pollMs));
        if (j && onOrderStatus(String(j.status || ''))) return;
        if (j && !j.active) { setBankAuto(false); setAutoBank('idle'); return; } // vừa bị tắt / tạm dừng → về cách báo tay
      } catch { /* mạng chập chờn: thử lại lượt sau */ }
      if (!alive) return;
      if (Date.now() < until) schedule(every); else setAutoBank(a => (a === 'approved' ? a : 'timeout'));
    };
    tick(); // hỏi ngay một lần (báo máy chủ khách đang ở màn chuyển khoản), rồi theo nhịp
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [bankAuto, intentId, autoRound, demo, hasBank]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (autoBank !== 'checking') return;
    const iv = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [autoBank]);
  const secsLeft = Math.max(0, Math.ceil((nextAt - nowTick) / 1000));
  const autoOn = !demo && hasBank && bankAuto === true;

  const sendReport = async () => {
    setReportBusy(true); setReportErr('');
    try {
      const t = await auth.currentUser?.getIdToken();
      if (!t) throw new Error('Bạn cần đăng nhập lại.');
      const r = await fetch('/api/site', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ type: 'upgradeRequest', pkg, period: reqPeriod, code: demo || !hasBank ? '' : code, memo: demo || !hasBank ? '' : code, note: reportNote.trim(), ...(codeUsed ? { promoCode: codeUsed } : {}) }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error || 'Chưa gửi được, bạn thử lại sau ít phút.');
      setReportNote(''); setNoteOpen(false); setJustSent(true);
      await loadLastReq();
    } catch (e: any) { setReportErr(e?.message || 'Chưa gửi được.'); }
    finally { setReportBusy(false); }
  };
  const PKG_NAME: Record<string, string> = { level2: 'Level 2', level3: 'Level 3', level4: 'Level 4', storage: 'Gói Lưu trữ', keysupport: 'Gói Hỗ trợ lấy key' };
  const PERIOD_NAME: Record<string, string> = { m1: '1 tháng', m3: '3 tháng', m6: '6 tháng', y1: '12 tháng' };
  // v12.5.2: một nút là gửi — trạng thái + ghi chú (tuỳ chọn, thu gọn) + nút chính, dùng chung cho chuyển khoản / chạy thử
  // v13: chọn đúng gói đang dùng → là gia hạn, không phải nâng cấp
  const renewing = (pkg === 'level2' && effLevel === 2) || (pkg === 'level3' && effLevel === 3) || (pkg === 'level4' && effLevel === 4) || (pkg === 'storage' && storageActive && effLevel < 5);
  const requestWord = isKey ? 'Gửi yêu cầu mua gói' : renewing ? 'Gửi yêu cầu gia hạn' : 'Gửi yêu cầu nâng cấp';
  const actionLabel = demo || !hasBank ? requestWord : 'Tôi đã chuyển khoản';
  const requestStatusAndForm = (
    <div className="space-y-2">
      {autoBank === 'approved' && lastReq?.status === 'approved' ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-900" role="status">
          <div className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span><b>Đã nhận tiền và kích hoạt tự động.</b> {lastReq.pkg === 'keysupport' ? <>Key hiện trong Kho API Key với tên <b>Key hỗ trợ</b>.</> : <><b>{PKG_NAME[lastReq.pkg]}, {PERIOD_NAME[lastReq.period]}</b> áp dụng ngay; nếu chưa thấy, tải lại trang.</>}</span></div>
        </div>
      ) : justSent ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-900" role="status">
          <div className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span><b>Đã gửi.</b> Quản trị viên nhận thông báo ngay và kích hoạt, thường trong ngày. Khi xong, MedTran báo cho bạn ở biểu tượng chuông và Level mới tự áp dụng.{autoOn && autoBank === 'checking' ? ' MedTran vẫn tiếp tục tự kiểm tra tiền về.' : ''}</span></div>
        </div>
      ) : autoOn && autoBank === 'checking' ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-xs leading-relaxed text-indigo-900" role="status" aria-live="polite">
          <div className="flex items-start gap-2"><Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin" />
            <span><b>MedTran đang tự kiểm tra tiền về.</b> Chuyển khoản xong bạn không cần bấm gì: tiền về là tài khoản được nâng cấp ngay và cửa sổ này báo cho bạn{live ? ' (thường trong khoảng nửa phút)' : ''}.{!live && nextAt > 0 && <> Lần kiểm tra tiếp theo sau <b className="tabular-nums">{secsLeft} giây</b>.</>}</span></div>
        </div>
      ) : autoOn && autoBank === 'timeout' ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900" role="status">
          <div className="flex items-start gap-2"><Clock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Đã dừng tự kiểm tra sau 30 phút. Nếu bạn đã chuyển khoản, MedTran vẫn ghi nhận khi tiền về và quản trị viên sẽ kích hoạt trong ngày.{' '}
              <button type="button" onClick={() => setAutoRound(n => n + 1)} className="font-semibold underline">Kiểm tra lại</button></span></div>
        </div>
      ) : lastReq && (lastReq.status === 'pending' || (lastReq.updatedAt?.toMillis?.() || 0) > Date.now() - 14 * 86400_000) && (
        <div className={`rounded-xl border p-3 text-xs leading-relaxed ${lastReq.status === 'pending' ? 'border-amber-200 bg-amber-50 text-amber-900' : lastReq.status === 'approved' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-slate-200 bg-white text-slate-700'}`} role="status">
          <div className="flex items-start gap-2">
            {lastReq.status === 'pending' ? <Clock className="w-4 h-4 shrink-0 mt-0.5" /> : lastReq.status === 'approved' ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <XCircle className="w-4 h-4 shrink-0 mt-0.5" />}
            <span>
              {lastReq.status === 'pending' && <>Đang chờ kích hoạt: <b>{PKG_NAME[lastReq.pkg]}, {lastReq.pkg === 'keysupport' ? 'một lần' : PERIOD_NAME[lastReq.period]}</b>. Bạn sẽ nhận thông báo trong MedTran khi xong. Gửi lại sẽ cập nhật yêu cầu này.</>}
              {lastReq.status === 'approved' && (lastReq.pkg === 'keysupport' ? <>Đã cấp key hỗ trợ. Key hiện trong Kho API Key với tên <b>Key hỗ trợ</b>.</> : <>Đã kích hoạt <b>{PKG_NAME[lastReq.pkg]}, {PERIOD_NAME[lastReq.period]}</b>.</>)}
              {lastReq.status === 'rejected' && <>Yêu cầu <b>{PKG_NAME[lastReq.pkg]}</b> chưa được duyệt{lastReq.reason ? <>: {lastReq.reason}</> : ''}. Cần hỗ trợ, gửi tin qua <a href="/lien-he/" className="underline">trang Liên hệ</a>.</>}
            </span>
          </div>
        </div>
      )}
      {!justSent && autoOn && autoBank !== 'approved' && (autoTries >= 2 || autoBank === 'timeout') && (
        <p className="text-[11px] text-slate-600">
          Đã chuyển mà chưa thấy kích hoạt?{' '}
          <button type="button" onClick={sendReport} disabled={reportBusy} className="font-semibold text-indigo-700 hover:underline disabled:opacity-60">{reportBusy ? 'Đang gửi…' : 'Báo quản trị viên duyệt'}</button>
          {reportErr && <span className="block text-rose-700" role="alert">{reportErr}</span>}
        </p>
      )}
      {!justSent && !autoOn && !(hasBank && !demo && intentId && bankAuto === null) && (
        <>
          {noteOpen ? (
            <textarea aria-label="Ghi chú cho quản trị" rows={2} maxLength={500} value={reportNote} onChange={e => setReportNote(e.target.value)}
              placeholder={demo || !hasBank ? 'Ghi chú (không bắt buộc): bạn cần nâng cấp để làm gì' : 'Ghi chú (không bắt buộc): giờ chuyển, tên người chuyển nếu khác tên tài khoản'}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30" />
          ) : (
            <button type="button" onClick={() => setNoteOpen(true)} className="text-[11px] font-medium text-indigo-700 hover:underline">+ Thêm ghi chú cho quản trị</button>
          )}
          <button type="button" onClick={sendReport} disabled={reportBusy || (!demo && hasBank && !code)}
            className="h-12 w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors">
            {reportBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : demo || !hasBank ? <Sparkles className="w-4 h-4" /> : <Check className="w-4 h-4" />}
            {lastReq?.status === 'pending' ? `${actionLabel} (cập nhật)` : actionLabel}
          </button>
          {reportErr && <p className="text-xs text-rose-700" role="alert">{reportErr}</p>}
        </>
      )}
    </div>
  );

  const copy = async (text: string, field: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1600);
    } catch { /* trình duyệt chặn clipboard */ }
  };

  const CopyBtn: React.FC<{ text: string; field: string; label: string }> = ({ text, field, label }) => (
    <button
      type="button"
      onClick={() => copy(text, field)}
      aria-label={`Chép ${label}`}
      className="shrink-0 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors inline-flex items-center gap-1"
    >
      {copiedField === field ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
      {copiedField === field ? 'Đã chép' : 'Chép'}
    </button>
  );

  const Row: React.FC<{ label: string; value: React.ReactNode; copyText?: string; field?: string; mono?: boolean }> = ({ label, value, copyText, field, mono }) => (
    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-slate-100 last:border-0">
      <div className="min-w-0">
        <div className="text-[11px] text-slate-500">{label}</div>
        <div className={`text-[13px] font-semibold text-slate-900 break-all ${mono ? 'font-mono' : ''}`}>{value}</div>
      </div>
      {copyText && field && <CopyBtn text={copyText} field={field} label={label.toLowerCase()} />}
    </div>
  );

  return (
    <div className="fixed inset-0 z-[150] flex items-end sm:items-center justify-center sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200"
      role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="upgrade-title"
        className="bg-white w-full max-w-5xl rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[94dvh] sm:max-h-[90dvh]">
        {/* Đầu */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="upgrade-title" className="text-base sm:text-lg font-semibold text-slate-900">{keyMode ? 'Mua gói Hỗ trợ lấy key' : 'Nâng cấp tài khoản'}</h2>
            {keyMode ? <p className="mt-1 text-xs text-slate-600">Thấy tự lấy key khó quá thì dùng gói này: MedTran cấp sẵn 1 key, dùng được ngay ở mọi Level. Thanh toán riêng, không đổi gói Level đang dùng.</p> : (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                Level {effLevel} · {levelName(effLevel)}
                {effLevel > 1 && effLevel < 5 && <span className="text-slate-500">({levelExp.text})</span>}
              </span>
              <span className={`inline-flex items-center gap-1.5 ${storageActive ? 'text-emerald-700' : 'text-slate-600'}`}>
                <HardDrive className="w-3.5 h-3.5" />
                Lưu trữ: {effLevel >= 5 ? 'có sẵn (Quản trị)' : storageActive ? `đang bật (${storageExp.text})` : `dùng thử ${settings.level1Limits.cloudSavePages} trang`}
              </span>
            </div>)}
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng"
            className="p-2 -m-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px]">
            {/* Bước 1: chọn gói */}
            <div className="p-5 sm:p-6 space-y-4">
              {promo && !keyMode && (
                <div className="flex items-start gap-2.5 rounded-xl border border-orange-200 bg-orange-50 px-3.5 py-2.5 text-xs text-orange-900">
                  <Tag className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                  <span><strong>{settings.launch.promo.label}: giảm {settings.launch.promo.percent}% mọi gói</strong>
                    {settings.launch.promo.endsAt ? ` đến hết ${formatDateVN(settings.launch.promo.endsAt)}` : ''}. Giá bên dưới đã trừ ưu đãi.</span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-slate-900">{keyMode ? '1. Gói Hỗ trợ lấy key' : '1. Chọn gói và thời hạn'}</h3>
                {!keyMode && <div className="inline-flex bg-slate-100 rounded-xl p-1" role="radiogroup" aria-label="Thời hạn">
                  {PERIODS.map(p => (
                    <button key={p.id} type="button" role="radio" aria-checked={period === p.id} onClick={() => setPeriod(p.id)}
                      disabled={p.id === 'm1' && trialUsed} title={p.id === 'm1' ? (trialUsed ? 'Bạn đã dùng lượt mua 1 tháng (chỉ cho lần đầu)' : 'Gói dùng thử, chỉ cho lần mua đầu tiên') : undefined}
                      className={`px-2.5 sm:px-3 h-8 rounded-lg text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-40 disabled:line-through ${period === p.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
                      {p.label}
                    </button>
                  ))}
                </div>}
              </div>
              {!keyMode && (period === 'm1' || trialUsed) && (
                <p className="-mt-2 text-[11px] text-slate-500">{trialUsed
                  ? 'Kỳ 1 tháng là gói dùng thử cho lần mua đầu tiên. Tài khoản của bạn đã mua gói trước đó, nên chọn 3 tháng trở lên.'
                  : 'Kỳ 1 tháng là gói dùng thử: mỗi tài khoản mua một lần, cho lần đầu. Từ lần sau, mọi gói từ 3 tháng trở lên.'}</p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Gói">
                {PKGS.filter(p => (p.id === 'keysupport') === keyMode).map(p => {
                  const on = pkg === p.id;
                  const Icon = p.icon;
                  const current = (p.id === 'level2' && effLevel === 2) || (p.id === 'level3' && effLevel === 3) || (p.id === 'level4' && effLevel === 4) || (p.id === 'storage' && storageActive && effLevel < 5);
                  const off = saving(p.id);
                  return (
                    <button key={p.id} type="button" role="radio" aria-checked={on} onClick={() => setPkg(p.id)}
                      className={`text-left rounded-2xl border bg-white p-4 flex flex-col gap-3 transition-[border-color,box-shadow] ${on ? p.ring : 'border-slate-200 hover:border-slate-300'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${p.chip}`}>{p.level}</span>
                        {current ? (
                          <span className="text-[11px] font-medium text-emerald-700">Đang dùng</span>
                        ) : (
                          <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${on ? 'border-transparent ' + p.dot : 'border-slate-300'}`} aria-hidden="true">
                            {on && <Check className="w-2.5 h-2.5 text-white" strokeWidth={3} />}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Icon className="w-4 h-4 text-slate-500 shrink-0" />
                        <span className="text-sm font-semibold text-slate-900">{p.title}</span>
                      </div>
                      <div>
                        {listPrice(p.id) > priceOf(p.id, cardPeriod(p.id)) && (
                          <span className="mr-1.5 text-xs text-slate-400 line-through tabular-nums">{formatVnd(listPrice(p.id))}</span>
                        )}
                        <span className={`text-xl font-semibold tabular-nums ${p.price}`}>{formatVnd(priceOf(p.id, cardPeriod(p.id)))}</span>
                        {codePct(p.id) > launchPct(p.id) && <span className="ml-1.5 text-[11px] font-medium text-fuchsia-700">mã {applied?.code}</span>}
                        <span className="text-xs text-slate-500"> / {p.id === 'keysupport' ? 'một lần' : periodInfo.label}</span>
                        {off > 0 && <span className="ml-1.5 text-[11px] font-medium text-emerald-700">tiết kiệm {off}%</span>}
                      </div>
                      <ul className="space-y-1.5 pt-3 border-t border-slate-100">
                        {p.features.map(f => (
                          <li key={f} className="flex items-start gap-2 text-xs text-slate-700">
                            <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                      {p.note && <p className="text-[11px] leading-relaxed text-slate-500">{p.note}</p>}
                    </button>
                  );
                })}
              </div>

              {!keyMode && <p className="text-[11px] text-slate-500">
                Miễn phí (Level 1): {settings.level1Limits.dailyNormalPages} trang dịch thường, {settings.level1Limits.dailyLayoutPages} trang giữ định dạng, {settings.level1Limits.dailySummaryPages} trang tóm tắt mỗi ngày, {settings.level1Limits.maxThreads} luồng; đặt lại lúc 0 giờ. Level 1–3: bản dịch giữ định dạng có dấu bản quyền MedTran để bảo vệ bản quyền; Level 4 Chuyên gia không có dấu bản quyền.
              </p>}

              {/* v16: nhập mã khuyến mại (giảm % hoặc nhận quà) */}
              <div className="rounded-2xl border border-fuchsia-200 bg-fuchsia-50/60 p-3.5">
                <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); void applyPromo(); }}>
                  <label htmlFor="promo-code" className="w-full sm:w-auto inline-flex items-center gap-1.5 text-xs font-semibold text-fuchsia-900"><Ticket className="w-4 h-4 text-fuchsia-600" />Mã khuyến mại</label>
                  <input id="promo-code" value={promoInput} onChange={e => setPromoInput(e.target.value.toUpperCase())} maxLength={24} autoComplete="off" autoCapitalize="characters" placeholder="Nhập mã"
                    className="h-9 flex-1 min-w-0 rounded-lg border border-fuchsia-200 bg-white px-3 text-sm font-mono uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-fuchsia-500/30" />
                  <button type="submit" disabled={promoBusy || !promoInput.trim()} className="h-9 px-3.5 shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-700 disabled:opacity-50 text-white text-xs font-semibold">
                    {promoBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Áp dụng</button>
                </form>
                {promoMsg && <p className={`mt-2 text-xs ${promoMsg.ok ? 'text-fuchsia-900' : 'text-rose-700'}`} role="status">{promoMsg.text}</p>}
                {applied && <button type="button" onClick={() => { setApplied(null); setPromoMsg(null); }} className="mt-1 text-[11px] text-fuchsia-700 underline">Bỏ mã {applied.code}</button>}
              </div>
            </div>

            {/* Bước 2: chuyển khoản */}
            {demo ? (
            <div ref={transferRef} className="border-t lg:border-t-0 lg:border-l border-slate-200 bg-slate-50 p-5 sm:p-6 space-y-4 scroll-mt-2">
              <h3 className="text-sm font-semibold text-slate-900">2. Gửi yêu cầu nâng cấp</h3>
              <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
                <p className="text-[13px] leading-relaxed text-slate-700">
                  <strong className="text-slate-900">MedTran đang chạy thử{settings.launch.demo.endsAt ? ` đến hết ${formatDateVN(settings.launch.demo.endsAt)}` : ''}.</strong>{' '}
                  Trong thời gian này chưa nhận chuyển khoản. Bạn vẫn gửi được yêu cầu nâng cấp ngay tại đây; quản trị viên nhận thông báo và kích hoạt cho bạn.
                </p>
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span className={`w-2 h-2 rounded-full ${pkgInfo.dot}`} aria-hidden="true" />
                  {pkgInfo.level} · {pkgInfo.title} · {periodText} · <span className="tabular-nums whitespace-nowrap">{formatVnd(amount)}</span>
                </div>
              </div>
              {requestStatusAndForm}
              <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
                <p className="text-[11px] text-slate-500">Hoặc liên hệ trực tiếp:</p>
                {settings.launch.demo.contactEmail ? (
                  <>
                    <Row label="Email nhận yêu cầu" value={settings.launch.demo.contactEmail} copyText={settings.launch.demo.contactEmail} field="mail" />
                    <a href={`mailto:${settings.launch.demo.contactEmail}?subject=${encodeURIComponent(`${isKey ? 'Mua gói Hỗ trợ lấy key MedTran' : `Nâng cấp MedTran ${pkgInfo.level} ${periodInfo.label}`}`)}&body=${encodeURIComponent(`Email tài khoản: ${userProfile?.email || ''}\nGói: ${pkgInfo.level} · ${pkgInfo.title}\nThời hạn: ${periodText}\n`)}`}
                      className="h-10 px-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold transition-colors">
                      <Mail className="w-4 h-4" />Gửi email yêu cầu nâng cấp
                    </a>
                  </>
                ) : (
                  <a href="/lien-he/" className="h-10 px-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold transition-colors">
                    <Mail className="w-4 h-4" />Gửi yêu cầu qua trang Liên hệ
                  </a>
                )}
              </div>
              {settings.launch.demo.giftDays > 0 && (
                <div className="flex items-start gap-2 text-[11px] leading-relaxed text-slate-600">
                  <Gift className="w-3.5 h-3.5 text-orange-500 shrink-0 mt-0.5" />
                  <span>Mỗi tài khoản đăng nhập trong thời gian chạy thử được tặng Level {settings.launch.demo.giftLevel} trong {settings.launch.demo.giftDays} ngày (nhận một lần). Ưu đãi đã nhận vẫn giữ tới hết hạn khi chạy thử kết thúc.</span>
                </div>
              )}
              <a href="/nang-cap/" className="h-10 px-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold transition-colors">
                So sánh chi tiết các gói <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            ) : (
            <div ref={transferRef} className="border-t lg:border-t-0 lg:border-l border-slate-200 bg-slate-50 p-5 sm:p-6 space-y-4 scroll-mt-2">
              <h3 className="text-sm font-semibold text-slate-900">{autoOn ? '2. Chuyển khoản, MedTran tự nhận tiền' : '2. Chuyển khoản rồi bấm “Tôi đã chuyển khoản”'}</h3>

              <div className="rounded-2xl bg-white border border-slate-200 p-4">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span className={`w-2 h-2 rounded-full ${pkgInfo.dot}`} aria-hidden="true" />
                  {pkgInfo.level} · {pkgInfo.title} · {periodText}
                </div>
                <div className="mt-1 flex items-end justify-between gap-2">
                  <span className="text-2xl font-semibold text-slate-900 tabular-nums">{formatVnd(amount)}</span>
                  <CopyBtn text={String(Math.round(amount))} field="amount" label="số tiền" />
                </div>

                {hasBank ? (
                  <>
                    <div className="mt-4 flex justify-center">
                      {qrUrl ? (
                        <div className="p-2 rounded-xl border border-slate-200 bg-white">
                          <img src={qrUrl} alt={`Mã QR chuyển ${formatVnd(amount)} cho ${pkgInfo.title}`} className="w-48 h-48 object-contain" width={192} height={192} />
                        </div>
                      ) : (
                        <div className="w-48 h-48 rounded-xl border border-dashed border-slate-300 flex flex-col items-center justify-center text-[11px] text-slate-400 gap-1">
                          <QrCode className="w-8 h-8 text-slate-300" />Chưa có mã QR
                        </div>
                      )}
                    </div>
                    {qrUrl && <p className="mt-2 text-center text-[11px] text-slate-500">{settings.bankTransfer.accountNumber ? 'Quét mã bằng ứng dụng ngân hàng: số tiền và mã chuyển khoản đã điền sẵn' : 'Quét mã rồi nhập đúng số tiền và mã chuyển khoản bên dưới'}</p>}
                    {qrUrl && (
                      <div className="mt-2 flex flex-col items-center gap-1">
                        <button type="button" onClick={saveQr}
                          className="h-10 px-4 inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-sm font-semibold transition-colors">
                          <Download className="w-4 h-4" />Lưu ảnh QR
                        </button>
                        <span className="text-[11px] text-slate-500 text-center">Chuyển khoản trên chính điện thoại này: lưu ảnh rồi quét ảnh từ thư viện trong ứng dụng ngân hàng.</span>
                        {qrSaveMsg && <span className="text-[11px] text-indigo-700 text-center" role="status">{qrSaveMsg}</span>}
                      </div>
                    )}
                    {!code && !codeErr && <p className="mt-2 text-center text-[11px] text-slate-500 inline-flex w-full items-center justify-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />Đang tạo mã chuyển khoản…</p>}
                    {codeErr && <p className="mt-2 text-center text-[11px] text-rose-700" role="alert">{codeErr}</p>}
                    <div className="mt-3">
                      <Row label="Ngân hàng" value={settings.bankTransfer.bankName || '—'} />
                      <Row label="Số tài khoản" value={settings.bankTransfer.accountNumber || '—'} mono
                        copyText={settings.bankTransfer.accountNumber || undefined} field="stk" />
                      <Row label="Chủ tài khoản" value={settings.bankTransfer.accountName || '—'} />
                      <Row label="Nội dung chuyển khoản (mã của bạn)" value={memo || '…'} mono copyText={memo || undefined} field="memo" />
                    </div>
                  </>
                ) : (
                  <p className="mt-3 text-xs text-slate-600 leading-relaxed">
                    Quản trị viên chưa cập nhật số tài khoản. Vui lòng <a href="/lien-he/" className="text-indigo-700 font-semibold underline">gửi yêu cầu qua trang Liên hệ</a> để được hướng dẫn kích hoạt.
                  </p>
                )}
              </div>

              <div className="flex items-start gap-2 text-[11px] leading-relaxed text-slate-600">
                <Info className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" />
                <span>Nội dung chuyển khoản chỉ cần <b className="font-mono">{memo || 'mã của bạn'}</b> (đã điền sẵn khi quét QR). Mã này gắn với đúng gói bạn chọn và tài khoản <strong className="text-slate-800 break-all">{userProfile?.email || ''}</strong>. {autoOn ? 'Chuyển xong không cần bấm gì: MedTran tự nhận tiền và kích hoạt, bạn cũng nhận thông báo ở biểu tượng chuông.' : <>Chuyển xong, bấm <b>Tôi đã chuyển khoản</b>; bạn sẽ nhận thông báo khi tài khoản được kích hoạt.</>}</span>
              </div>

              {requestStatusAndForm}

              <div className="flex flex-col sm:flex-row lg:flex-col gap-2">
                <a href="/nang-cap/" className="h-10 px-4 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold transition-colors">
                  So sánh chi tiết các gói <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
            )}
          </div>
        </div>
        {/* Điện thoại: phần chuyển khoản nằm dưới các gói → nút ghim để đi tới */}
        <div className="lg:hidden border-t border-slate-200 bg-white px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0 text-xs text-slate-600 truncate">{pkgInfo.title} · {periodText}</div>
          <button type="button" onClick={() => transferRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="shrink-0 h-11 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold tabular-nums transition-colors">
            {demo ? requestWord : `Chuyển khoản ${formatVnd(amount)}`}
          </button>
        </div>
      </div>
    </div>
  );
};
