import { redactKeys } from '../../utils/redactKeys';
import { readApiJson } from '../../lib/apiError';
import React, { useCallback, useEffect, useState } from 'react';
import { Activity, CheckCircle2, AlertTriangle, XCircle, Loader2, RefreshCcw, Database, Flame, UploadCloud, Trash2, Wrench, ExternalLink, Globe } from 'lucide-react';
import { listOutbox, retryOutbox, clearPermanent, removeOutbox, OUTBOX_EVENT, OutboxItem } from '../../services/syncOutbox';
import { isMysqlStore, browserConnectionTest, type ConnStep } from '../../services/translationStore';
import { askConfirm } from '../ConfirmDialog';
import { staffCan } from '../../services/staffAccess';

/**
 * v11.16: Kiểm tra hệ thống (Quản trị viên Level 5)
 * - Firebase: đọc thử Firestore (phát hiện hết hạn mức / lỗi quyền), Auth, lỗi 500 / hết hạn mức gần đây
 * - MySQL: kết nối, khoá bí mật, bảng còn thiếu, dữ liệu lệch (sửa được), nhật ký lỗi
 * - Đồng bộ: dữ liệu MySQL của tài khoản đã bị xoá trên Firebase; bản dịch "chưa tải lên" trên trình duyệt này
 */
type Level = 'ok' | 'warn' | 'error' | 'off';

const INTEGRITY: Record<string, { label: string; hint: string; fix?: string; danger?: boolean }> = {
  docsMissingFolder: { label: 'Tài liệu nằm trong thư mục không còn tồn tại', hint: 'Người dùng không thấy các tài liệu này.', fix: 'Chuyển về thư mục gốc' },
  foldersMissingParent: { label: 'Thư mục có thư mục cha không còn tồn tại', hint: 'Thư mục bị ẩn khỏi cây thư mục.', fix: 'Chuyển về thư mục gốc' },
  sharesWithoutDoc: { label: 'Lượt chia sẻ trỏ tới tài liệu đã xoá', hint: 'Dữ liệu thừa, không ảnh hưởng người dùng.', fix: 'Xoá lượt chia sẻ thừa' },
  translationsWithoutDoc: { label: 'Bản dịch không có hồ sơ tài liệu trên MySQL', hint: 'Thường là bản dịch của tài liệu cũ trên Firebase hoặc tài liệu đã xoá chưa sạch.', fix: 'Xoá bản dịch mồ côi', danger: true },
  invalidLayout: { label: 'Trang dịch giữ định dạng bị hỏng (JSON lỗi)', hint: 'Trang này sẽ không hiện; người dùng cần dịch lại.', fix: 'Xoá trang hỏng', danger: true },
  level1OverLimit: { label: 'Tài khoản chưa bật Lưu trữ vượt suất dùng thử', hint: 'Chỉ thống kê; máy chủ đã chặn lưu thêm.' },
  pendingComments: { label: 'Bình luận chờ duyệt', hint: 'Duyệt trong mục Trang web & Bài viết.' },
  unreadMessages: { label: 'Tin nhắn liên hệ chưa đọc', hint: 'Xem trong mục Trang web & Bài viết.' },
};
const KIND_LABEL: Record<string, string> = {
  quota: 'Hết hạn mức Firebase', firestore: 'Lỗi Firestore', permission: 'Từ chối quyền', http500: 'Lỗi máy chủ 500',
  mysql: 'Lỗi MySQL / hosting', sync: 'Chưa tải lên', auth: 'Lỗi xác thực', other: 'Khác',
};
const SOURCE_LABEL: Record<string, string> = { client: 'Trình duyệt', server: 'Máy chủ Node', mysql: 'Hosting' };

const Badge: React.FC<{ level: Level; children: React.ReactNode }> = ({ level, children }) => {
  const cls = level === 'ok' ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
    : level === 'warn' ? 'bg-amber-50 text-amber-800 border-amber-200'
    : level === 'error' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-slate-50 text-slate-500 border-slate-200';
  const Icon = level === 'ok' ? CheckCircle2 : level === 'warn' ? AlertTriangle : level === 'error' ? XCircle : Activity;
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${cls}`}><Icon className="w-3.5 h-3.5" />{children}</span>;
};
const Card: React.FC<{ title: string; icon: React.ReactNode; right?: React.ReactNode; children: React.ReactNode }> = ({ title, icon, right, children }) => (
  <section className="rounded-xl border border-slate-200 bg-white">
    <header className="flex items-center gap-2 px-4 py-3 border-b border-slate-100">
      <span className="text-slate-500">{icon}</span>
      <h3 className="font-semibold text-sm text-slate-800 flex-1">{title}</h3>
      {right}
    </header>
    <div className="p-4 text-sm text-slate-700 space-y-3">{children}</div>
  </section>
);
const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('vi-VN') : '—');

export const SystemHealthPanel: React.FC<{
  showToast: (m: string, t?: 'success' | 'error' | 'info') => void;
  getIdToken: () => Promise<string | undefined>;
}> = ({ showToast, getIdToken }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  // v12.0.4: dò kết nối từ CHÍNH trình duyệt này tới máy chủ lưu bản dịch
  const [conn, setConn] = useState<{ origin: string; url: string; steps: ConnStep[] } | null>(null);
  const [connBusy, setConnBusy] = useState(false);
  const runConnTest = async () => {
    setConnBusy(true);
    try { setConn(await browserConnectionTest()); } finally { setConnBusy(false); }
  };

  const api = useCallback(async (method: 'GET' | 'POST', body?: any) => {
    const token = await getIdToken();
    const r = await fetch(`/api/admin/diagnostics${method === 'GET' ? '?full=1' : ''}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await readApiJson(r);
    return j;
  }, [getIdToken]);

  const loadOutbox = useCallback(async () => setOutbox(await listOutbox()), []);
  const run = useCallback(async () => {
    setLoading(true);
    try { setData(await api('GET')); setCheckedAt(new Date()); }
    catch (e: any) { showToast(e?.message || 'Không chạy được kiểm tra.', 'error'); }
    finally { setLoading(false); }
    loadOutbox();
  }, [api, showToast, loadOutbox]);

  useEffect(() => { run(); }, [run]);
  useEffect(() => {
    const h = () => { loadOutbox(); };
    window.addEventListener(OUTBOX_EVENT, h);
    return () => window.removeEventListener(OUTBOX_EVENT, h);
  }, [loadOutbox]);

  const fix = async (what: string, confirmText?: string) => {
    if (confirmText && !await askConfirm(confirmText)) return;
    setBusy(what);
    try { const r = await api('POST', { action: 'fix', what }); showToast(`Đã xử lý ${r.fixed} mục.`, 'success'); await run(); }
    catch (e: any) { showToast(e?.message || 'Không sửa được.', 'error'); }
    finally { setBusy(''); }
  };
  const purgeOrphan = async (uid: string) => {
    if (!await askConfirm(`Xoá toàn bộ dữ liệu trên MySQL của tài khoản ${uid}? Tài khoản này không còn trên Firebase.`)) return;
    setBusy(uid);
    try { await api('POST', { action: 'purgeOrphan', uid }); showToast('Đã xoá dữ liệu mồ côi.', 'success'); await run(); }
    catch (e: any) { showToast(e?.message || 'Không xoá được.', 'error'); }
    finally { setBusy(''); }
  };
  const retry = async () => {
    setBusy('retry');
    try {
      const r = await retryOutbox(true);
      showToast(`Đã tải lên ${r.sent} mục${r.limit ? `, ${r.limit} mục vượt giới hạn Level 1 (bỏ qua)` : ''}. Còn ${r.left} mục.`, r.left ? 'info' : 'success');
    } finally { setBusy(''); loadOutbox(); }
  };

  const fb = data?.firebase || {};
  const my = data?.mysql || {};
  const diag = my.diag || {};
  const sync = data?.sync || {};
  const errors24h: Array<{ source: string; kind: string; n: number }> = diag.errors24h || [];
  const count24 = (kinds: string[]) => errors24h.filter((e) => kinds.includes(e.kind)).reduce((a, e) => a + e.n, 0);
  const quota24 = count24(['quota']);
  const fb24 = count24(['firestore', 'permission', 'http500']);
  const integ: Record<string, number> = diag.integrity || {};
  const integIssues = ['docsMissingFolder', 'foldersMissingParent', 'sharesWithoutDoc', 'translationsWithoutDoc', 'invalidLayout'].reduce((a, k) => a + (integ[k] || 0), 0);
  const pending = outbox.filter((o) => !o.permanent).length;
  const failed = outbox.filter((o) => o.permanent).length;

  const fsLevel: Level = !data ? 'off' : fb.firestoreRead?.ok ? (quota24 ? 'warn' : 'ok') : 'error';
  const myLevel: Level = !data ? 'off' : !my.configured ? 'off' : my.ok ? ((diag.missingTables?.length || diag.configWarnings?.length) ? 'warn' : 'ok') : 'error';
  const syncLevel: Level = !data ? 'off' : (sync.orphans?.length || integIssues || sync.error) ? 'warn' : 'ok';
  const localLevel: Level = failed ? 'error' : pending ? 'warn' : 'ok';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge level={fsLevel}>Firebase {fsLevel === 'ok' ? 'ổn' : fsLevel === 'warn' ? 'có cảnh báo' : fsLevel === 'error' ? 'lỗi' : '…'}</Badge>
        <Badge level={myLevel}>MySQL {myLevel === 'ok' ? 'ổn' : myLevel === 'warn' ? 'có cảnh báo' : myLevel === 'error' ? 'lỗi' : my.configured === false ? 'chưa bật' : '…'}</Badge>
        <Badge level={syncLevel}>Dữ liệu {syncLevel === 'ok' ? 'khớp' : syncLevel === 'warn' ? 'có mục lệch' : '…'}</Badge>
        <Badge level={localLevel}>Trình duyệt này {pending + failed ? `${pending + failed} mục chưa tải lên` : 'đã tải lên hết'}</Badge>
        <div className="flex-1" />
        <span className="text-xs text-slate-500">{checkedAt ? `Kiểm tra lúc ${checkedAt.toLocaleTimeString('vi-VN')}` : ''}</span>
        <button onClick={run} disabled={loading} className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50">
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCcw className="w-4 h-4" />}Kiểm tra lại
        </button>
      </div>

      {!data && loading && <div className="text-sm text-slate-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Đang kiểm tra Firebase và MySQL…</div>}

      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card title="Firebase" icon={<Flame className="w-4 h-4" />}
            right={<a className="text-xs text-indigo-600 hover:underline inline-flex items-center gap-1" target="_blank" rel="noopener noreferrer"
              href={`https://console.firebase.google.com/project/${data.projectId}/firestore/databases/${data.databaseId || '-default-'}/usage`}>Xem lượt dùng<ExternalLink className="w-3 h-3" /></a>}>
            <Row label="Đọc thử Firestore" p={fb.firestoreRead} />
            <Row label="Firebase Auth" p={fb.auth} />
            <div className="flex justify-between"><span>Service Account trên máy chủ</span><span>{data.env?.HAS_ADMIN_KEYS ? 'Có' : <b className="text-rose-700">Thiếu</b>}</span></div>
            <div className="flex justify-between"><span>Hết hạn mức trong 24 giờ</span><span className={quota24 ? 'text-amber-700 font-medium' : ''}>{quota24} lần</span></div>
            <div className="flex justify-between"><span>Lỗi Firestore / 500 trong 24 giờ</span><span className={fb24 ? 'text-amber-700 font-medium' : ''}>{fb24} lần</span></div>
            <p className="text-xs text-slate-500">Số lượt đọc/ghi chính xác trong ngày chỉ xem được trên Firebase Console (nút "Xem lượt dùng"). Gói miễn phí: 50.000 đọc, 20.000 ghi, 20.000 xoá mỗi ngày.</p>
          </Card>

          <Card title="MySQL (hosting)" icon={<Database className="w-4 h-4" />}>
            {!my.configured ? <p className="text-slate-600">{my.error}</p>
              : !my.ok ? <p className="text-rose-700">{my.error}</p>
              : <>
                <div className="flex justify-between"><span>Kết nối, khoá bí mật</span><span className="text-emerald-700">Ổn ({my.ms} ms)</span></div>
                <div className="flex justify-between"><span>PHP / MySQL</span><span>{diag.php} / {diag.mysql}</span></div>
                <div className="flex justify-between"><span>Dung lượng database</span><span>{diag.sizeMB} MB</span></div>
                <div className="flex justify-between"><span>Kết nối tới Google (kiểm tra đăng nhập)</span><span>{diag.googleCerts?.ok ? `Ổn (${diag.googleCerts.ms} ms)` : <b className="text-rose-700">{diag.googleCerts?.error || 'Lỗi'}</b>}</span></div>
                <div className="flex justify-between"><span>Thư mục cache ghi được</span><span>{diag.cacheWritable ? 'Có' : <b className="text-rose-700">Không (đặt quyền 755)</b>}</span></div>
                {diag.missingTables?.length > 0 && <p className="text-rose-700">Thiếu bảng: {diag.missingTables.join(', ')} — nhập lại schema.sql trong phpMyAdmin.</p>}
                {(diag.configWarnings || []).map((w: string) => <p key={w} className="text-amber-800">⚠ {w}</p>)}
                <details className="text-xs text-slate-600">
                  <summary className="cursor-pointer">Số dòng từng bảng</summary>
                  <div className="grid grid-cols-2 gap-x-4 mt-2 font-mono">
                    {Object.entries(diag.rows || {}).map(([t, n]) => <div key={t} className="flex justify-between"><span>{t}</span><span>{String(n)}</span></div>)}
                  </div>
                </details>
              </>}
          </Card>

          <Card title="Dữ liệu lệch / chưa đồng bộ" icon={<Wrench className="w-4 h-4" />}>
            {!my.ok ? <p className="text-slate-500">Cần kết nối MySQL để kiểm tra.</p> : <>
              {Object.entries(INTEGRITY).map(([k, m]) => (
                <div key={k} className="flex items-start gap-3">
                  <div className="flex-1">
                    <div className={integ[k] ? 'font-medium text-slate-800' : 'text-slate-600'}>{m.label}: <span className="font-mono">{integ[k] ?? 0}</span></div>
                    {integ[k] > 0 && <div className="text-xs text-slate-500">{m.hint}</div>}
                  </div>
                  {m.fix && integ[k] > 0 && (
                    <button onClick={() => fix(k, m.danger ? `${m.fix}? Thao tác không hoàn tác được.` : undefined)} disabled={busy !== ''}
                      className={`h-8 px-3 rounded-lg text-xs font-medium border disabled:opacity-50 ${m.danger ? 'border-rose-200 text-rose-700 hover:bg-rose-50' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                      {busy === k ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : m.fix}
                    </button>
                  )}
                </div>
              ))}
              <div className="border-t border-slate-100 pt-3">
                <div className="font-medium text-slate-800">Dữ liệu của tài khoản đã bị xoá trên Firebase: {sync.orphans?.length || 0}</div>
                <div className="text-xs text-slate-500">Đã đối chiếu {sync.checked || 0} tài khoản có dữ liệu trên MySQL với Firebase Auth.{sync.error ? ` ${sync.error}` : ''}</div>
                {(sync.orphans || []).map((o: any) => (
                  <div key={o.uid} className="flex items-center gap-2 mt-2 text-xs">
                    <span className="font-mono flex-1 truncate">{o.uid}</span><span>{o.rows} dòng</span>
                    {staffCan('delete') && <button onClick={() => purgeOrphan(o.uid)} disabled={busy !== ''} className="h-7 px-2 rounded-md border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-50">
                      {busy === o.uid ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Xoá dữ liệu'}
                    </button>}
                  </div>
                ))}
              </div>
            </>}
          </Card>

          <Card title="Kết nối từ trình duyệt này tới máy chủ lưu bản dịch" icon={<Globe className="w-4 h-4" />}
            right={<button type="button" onClick={runConnTest} disabled={connBusy}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50">
              {connBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}Thử kết nối</button>}>
            {!conn ? (
              <p className="text-xs text-slate-500">Kiểm tra phía trên chạy từ máy chủ Vercel. Nút này thử từ chính trình duyệt đang mở, từng bước, để biết bước nào bị chặn khi trình duyệt báo "Không kết nối được máy chủ lưu bản dịch".</p>
            ) : (
              <div className="space-y-2">
                <div className="text-xs text-slate-500 break-all">Trang: <span className="font-mono text-slate-700">{conn.origin}</span> → Máy chủ: <span className="font-mono text-slate-700">{conn.url || '(trống)'}</span></div>
                {conn.steps.map(st => (
                  <div key={st.label} className="flex items-start gap-2 text-xs">
                    {st.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> : <XCircle className="w-4 h-4 text-rose-600 shrink-0" />}
                    <div className="min-w-0"><div className="font-medium text-slate-800">{st.label}</div><div className="text-slate-500 break-all">{st.detail}</div></div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Chưa tải lên (trình duyệt này)" icon={<UploadCloud className="w-4 h-4" />}
            right={outbox.length > 0 ? <div className="flex gap-2">
              <button onClick={retry} disabled={busy !== ''} className="h-8 px-3 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50">
                {busy === 'retry' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Tải lên lại'}
              </button>
              {failed > 0 && <button onClick={async () => { if (await askConfirm('Bỏ các mục lỗi? Bản dịch vẫn còn trên máy này nhưng sẽ không được tải lên.')) { await clearPermanent(); loadOutbox(); } }}
                className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50">Bỏ mục lỗi</button>}
            </div> : undefined}>
            {!isMysqlStore() ? <p className="text-slate-500">Chỉ áp dụng khi lưu bản dịch trên MySQL.</p>
              : outbox.length === 0 ? <p className="text-emerald-700">Không có bản dịch nào đang chờ tải lên.</p>
              : <>
                <p className="text-xs text-slate-500">Mục "đang chờ" tự gửi lại mỗi 2 phút và khi có mạng. Mục "lỗi" (không có quyền, dữ liệu quá lớn) không tự gửi lại. Danh sách chỉ của trình duyệt này; máy khác xem trên máy đó.</p>
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {outbox.map((o) => (
                    <div key={o.key} className="py-2 flex items-start gap-2 text-xs">
                      <span className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 ${o.permanent ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-800'}`}>{o.permanent ? 'lỗi' : 'đang chờ'}</span>
                      <div className="flex-1 min-w-0">
                        <div className="truncate">{o.kind === 'page' ? 'Bản dịch' : o.kind === 'layout' ? 'Bản giữ định dạng' : 'Tóm tắt'} · tài liệu <span className="font-mono">{o.docId}</span>{o.page ? ` · trang ${o.page}` : ''}</div>
                        <div className="text-slate-500 truncate">{o.lastError} · {o.tries} lần · {new Date(o.at).toLocaleString('vi-VN')}</div>
                      </div>
                      <button title="Bỏ mục này" onClick={() => removeOutbox(o.key)} className="p-1 text-slate-400 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                  ))}
                </div>
              </>}
          </Card>
        </div>
      )}

      {data && my.ok && (
        <Card title="Nhật ký lỗi (30 ngày gần nhất)" icon={<Activity className="w-4 h-4" />}
          right={<div className="flex gap-2">
            <button onClick={() => fix('clearCaches')} disabled={busy !== ''} title="Xoá bộ đệm Level / quyền (áp dụng ngay khi vừa đổi Level)" className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50">Xoá bộ đệm quyền</button>
            {(diag.recentErrors || []).length > 0 && <button onClick={() => fix('clearErrors', 'Xoá toàn bộ nhật ký lỗi?')} disabled={busy !== ''} className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50">Xoá nhật ký</button>}
          </div>}>
          {(diag.recentErrors || []).length === 0 ? <p className="text-emerald-700">Chưa ghi nhận lỗi nào.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-500 border-b border-slate-100">
                  <th className="py-2 pr-3 font-medium">Lần cuối</th><th className="py-2 pr-3 font-medium">Loại</th><th className="py-2 pr-3 font-medium">Nguồn</th>
                  <th className="py-2 pr-3 font-medium">Nội dung</th><th className="py-2 pr-3 font-medium text-right">Số lần</th>
                </tr></thead>
                <tbody>
                  {diag.recentErrors.map((e: any, i: number) => (
                    <tr key={i} className="border-b border-slate-50 align-top">
                      <td className="py-2 pr-3 whitespace-nowrap">{fmt(e.lastAt)}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">{KIND_LABEL[e.kind] || e.kind}{e.code ? <span className="text-slate-400"> ({e.code})</span> : null}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">{SOURCE_LABEL[e.source] || e.source}</td>
                      <td className="py-2 pr-3"><div className="max-w-[420px] break-words">{redactKeys(e.message)}</div>{e.path && <div className="text-slate-400 font-mono truncate max-w-[420px]">{redactKeys(e.path)}</div>}</td>
                      <td className="py-2 pr-3 text-right font-mono">{e.n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
};

const Row: React.FC<{ label: string; p?: { ok: boolean; ms: number; error?: string } }> = ({ label, p }) => (
  <div className="flex justify-between gap-3">
    <span>{label}</span>
    {!p ? <span>—</span> : p.ok ? <span className="text-emerald-700">Ổn ({p.ms} ms)</span> : <b className="text-rose-700 text-right">{p.error}</b>}
  </div>
);
