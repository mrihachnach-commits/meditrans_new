/**
 * v16: Quản trị → Thông báo & khuyến mại → Mã khuyến mại.
 *  - Mã giảm %: người dùng nhập ở cửa sổ Nâng cấp, giá giảm theo % trên các gói được chọn (không cộng dồn với khuyến mãi
 *    ra mắt: lấy mức giảm cao hơn). Lượt dùng tính khi đơn được duyệt.
 *  - Mã cấp quà: nhập là nhận ngay (Level trong N ngày, Lưu trữ N ngày, hoặc 1 key hỗ trợ từ Kho key cấp).
 *  - Mỗi mã có số lượt (0 = không giới hạn), ngày kết thúc, bật/tạm dừng. Mỗi tài khoản dùng một mã một lần.
 * Dữ liệu nằm ở máy chủ (/api/admin/promo-codes), quyền "Cài đặt"; xoá cần quyền Xoá và chỉ xoá được mã chưa ai dùng.
 */
import React from 'react';
import { Ticket, Plus, Pencil, Trash2, Loader2, Users, X, RefreshCw } from 'lucide-react';
import { askConfirm } from '../ConfirmDialog';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
type Promo = {
  code: string; kind: 'percent' | 'grant'; label: string; enabled: boolean; endsAt: string; maxUses: number; usedCount: number;
  percent: number; pkgs: string[]; grantType: 'level' | 'storage' | 'keysupport'; grantLevel: number; grantDays: number;
  block: string; text: string; createdBy: string;
};
type Use = { uid: string; email: string; at: number; summary: string };

const PKGS: Array<[string, string]> = [['level2', 'Level 2'], ['level3', 'Level 3'], ['level4', 'Level 4'], ['storage', 'Lưu trữ'], ['keysupport', 'Hỗ trợ lấy key']];
const blank = () => ({ code: '', kind: 'percent' as 'percent' | 'grant', label: '', enabled: true, endsAt: '', maxUses: 100, percent: 10, pkgs: ['level2', 'level3', 'level4', 'storage'], grantType: 'level' as 'level' | 'storage' | 'keysupport', grantLevel: 2, grantDays: 30 });
type Draft = ReturnType<typeof blank>;
const input = 'h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400';
const label = 'block text-xs font-medium text-slate-600 mb-1.5';
const dmy = (d: string) => d ? d.split('-').reverse().join('/') : '';

export const PromoCodesManager: React.FC<{ getIdToken: () => Promise<string>; showToast: Toast }> = ({ getIdToken, showToast }) => {
  const [items, setItems] = React.useState<Promo[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [busy, setBusy] = React.useState('');
  const [uses, setUses] = React.useState<{ code: string; list: Use[] } | null>(null);

  const call = React.useCallback(async (body?: any) => {
    const token = await getIdToken();
    const r = await fetch('/api/admin/promo-codes', body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }
      : { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error || 'Không xử lý được.');
    return j;
  }, [getIdToken]);
  const load = React.useCallback(async () => {
    setLoading(true);
    try { const j = await call(); setItems(j.items || []); }
    catch (e: any) { showToast(e?.message || 'Không đọc được danh sách mã.', 'error'); }
    finally { setLoading(false); }
  }, [call, showToast]);
  React.useEffect(() => { load(); }, [load]);

  const set = (p: Partial<Draft>) => setDraft(d => (d ? { ...d, ...p } : d));
  const save = async () => {
    if (!draft) return;
    setBusy('save');
    try {
      await call({ action: editing ? 'update' : 'create', ...draft, code: draft.code.trim().toUpperCase() });
      showToast(editing ? `Đã lưu mã ${draft.code.toUpperCase()}.` : `Đã tạo mã ${draft.code.toUpperCase()}.`, 'success');
      setDraft(null); setEditing(false); await load();
    } catch (e: any) { showToast(e?.message || 'Chưa lưu được mã.', 'error'); }
    finally { setBusy(''); }
  };
  const toggle = async (p: Promo) => {
    setBusy(p.code);
    try { await call({ action: 'toggle', code: p.code, enabled: !p.enabled }); await load(); }
    catch (e: any) { showToast(e?.message || 'Không xử lý được.', 'error'); }
    finally { setBusy(''); }
  };
  const remove = async (p: Promo) => {
    if (!(await askConfirm({ title: `Xoá mã ${p.code}?`, message: 'Mã chưa ai dùng nên xoá không ảnh hưởng người dùng.', okText: 'Xoá mã' }))) return;
    setBusy(p.code);
    try { await call({ action: 'delete', code: p.code }); showToast(`Đã xoá mã ${p.code}.`, 'success'); await load(); }
    catch (e: any) { showToast(e?.message || 'Không xoá được.', 'error'); }
    finally { setBusy(''); }
  };
  const showUses = async (p: Promo) => {
    setBusy(p.code);
    try { const j = await call({ action: 'uses', code: p.code }); setUses({ code: p.code, list: j.uses || [] }); }
    catch (e: any) { showToast(e?.message || 'Không đọc được lượt dùng.', 'error'); }
    finally { setBusy(''); }
  };
  const edit = (p: Promo) => {
    setEditing(true); setUses(null);
    setDraft({ code: p.code, kind: p.kind, label: p.label, enabled: p.enabled, endsAt: p.endsAt, maxUses: p.maxUses, percent: p.percent, pkgs: p.pkgs, grantType: p.grantType, grantLevel: p.grantLevel, grantDays: p.grantDays });
  };
  const codeOk = !!draft && /^[A-Z0-9_-]{3,24}$/.test(draft.code.trim().toUpperCase());
  const formOk = !!draft && codeOk && (draft.kind === 'grant' || (draft.percent >= 1 && draft.percent <= 90 && draft.pkgs.length > 0))
    && (draft.kind === 'percent' || draft.grantType === 'keysupport' || (draft.grantDays >= 1 && draft.grantDays <= 3650));

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 basis-full sm:basis-auto">
          <span className="w-9 h-9 rounded-xl bg-fuchsia-50 text-fuchsia-600 flex items-center justify-center shrink-0"><Ticket className="w-4 h-4" /></span>
          <div className="min-w-0">
            <h4 className="text-sm font-semibold text-slate-900">Mã khuyến mại</h4>
            <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">Người dùng nhập mã ở cửa sổ Nâng cấp. Mã giảm % tính khi đơn được duyệt; mã cấp quà (Level, Lưu trữ, key) nhận ngay. Mỗi tài khoản dùng mỗi mã một lần. Không cộng dồn với khuyến mãi ra mắt: lấy mức giảm cao hơn.</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 ml-12 sm:ml-0">
          <button type="button" onClick={load} aria-label="Tải lại" className="h-9 w-9 inline-flex items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"><RefreshCw className="w-3.5 h-3.5" /></button>
          {!draft && <button type="button" onClick={() => { setEditing(false); setDraft(blank()); setUses(null); }}
            className="h-9 px-3 inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-700 text-white text-xs font-semibold"><Plus className="w-3.5 h-3.5" />Thêm mã</button>}
        </div>
      </div>

      {draft && (
        <form className="mt-4 rounded-xl border border-fuchsia-100 bg-fuchsia-50/40 p-4 space-y-3" onSubmit={e => { e.preventDefault(); if (formOk) save(); }}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={label} htmlFor="pc-code">Mã</label>
              <input id="pc-code" disabled={editing} value={draft.code} onChange={e => set({ code: e.target.value.toUpperCase().replace(/\s+/g, '') })} maxLength={24} placeholder="VD: RAMAT20" className={`${input} font-mono uppercase disabled:bg-slate-100`} />
              <p className="mt-1 text-[11px] text-slate-400">3–24 ký tự: chữ không dấu, số, - hoặc _.</p>
            </div>
            <div>
              <label className={label} htmlFor="pc-label">Tên hiển thị (không bắt buộc)</label>
              <input id="pc-label" value={draft.label} onChange={e => set({ label: e.target.value })} maxLength={60} placeholder="VD: Mừng ra mắt" className={input} />
            </div>
          </div>
          <div className="inline-flex bg-white border border-slate-200 rounded-xl p-0.5" role="radiogroup" aria-label="Loại mã">
            {([['percent', 'Giảm %'], ['grant', 'Cấp quà']] as const).map(([id, name]) => (
              <button key={id} type="button" role="radio" aria-checked={draft.kind === id} disabled={editing && draft.kind !== id} onClick={() => set({ kind: id })}
                className={`px-3 h-8 rounded-lg text-xs font-medium disabled:opacity-40 ${draft.kind === id ? 'bg-fuchsia-600 text-white' : 'text-slate-600'}`}>{name}</button>
            ))}
          </div>
          {draft.kind === 'percent' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={label} htmlFor="pc-pct">Mức giảm (%)</label>
                <input id="pc-pct" type="number" min={1} max={90} value={draft.percent} onChange={e => set({ percent: Math.max(0, Math.min(90, Math.floor(Number(e.target.value) || 0))) })} className={`${input} tabular-nums`} />
              </div>
              <fieldset className="sm:col-span-2">
                <legend className={label}>Áp dụng cho gói</legend>
                <div className="flex flex-wrap gap-1.5">
                  {PKGS.map(([id, name]) => {
                    const on = draft.pkgs.includes(id);
                    return <button key={id} type="button" aria-pressed={on} onClick={() => set({ pkgs: on ? draft.pkgs.filter(x => x !== id) : [...draft.pkgs, id] })}
                      className={`h-8 px-3 rounded-lg border text-xs font-medium ${on ? 'border-fuchsia-300 bg-fuchsia-100 text-fuchsia-800' : 'border-slate-200 bg-white text-slate-600'}`}>{name}</button>;
                  })}
                </div>
              </fieldset>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={label} htmlFor="pc-gt">Quà</label>
                <select id="pc-gt" value={draft.grantType} onChange={e => set({ grantType: e.target.value as Draft['grantType'] })} className={input}>
                  <option value="level">Cấp Level</option>
                  <option value="storage">Gói Lưu trữ</option>
                  <option value="keysupport">1 key hỗ trợ (từ Kho key cấp)</option>
                </select>
              </div>
              {draft.grantType === 'level' && (
                <div>
                  <label className={label} htmlFor="pc-lv">Level</label>
                  <select id="pc-lv" value={draft.grantLevel} onChange={e => set({ grantLevel: Number(e.target.value) })} className={input}>
                    <option value={2}>Level 2 · Cơ bản</option><option value={3}>Level 3 · Nâng cao</option><option value={4}>Level 4 · Chuyên gia</option>
                  </select>
                </div>
              )}
              {draft.grantType !== 'keysupport' ? (
                <div>
                  <label className={label} htmlFor="pc-days">Số ngày</label>
                  <input id="pc-days" type="number" min={1} max={3650} value={draft.grantDays} onChange={e => set({ grantDays: Math.max(0, Math.min(3650, Math.floor(Number(e.target.value) || 0))) })} className={`${input} tabular-nums`} />
                </div>
              ) : <p className="sm:col-span-2 self-end text-[11px] text-slate-500">Mỗi lượt lấy một key còn trống trong Kho key cấp, gắn vĩnh viễn. Kho hết key thì người nhập mã được báo thử lại sau.</p>}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={label} htmlFor="pc-uses">Số lượt dùng</label>
              <input id="pc-uses" type="number" min={0} value={draft.maxUses} onChange={e => set({ maxUses: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} className={`${input} tabular-nums`} />
              <p className="mt-1 text-[11px] text-slate-400">0 = không giới hạn.</p>
            </div>
            <div>
              <label className={label} htmlFor="pc-end">Ngày kết thúc</label>
              <input id="pc-end" type="date" value={draft.endsAt} onChange={e => set({ endsAt: e.target.value })} className={input} />
              <p className="mt-1 text-[11px] text-slate-400">Hết ngày này mã ngừng nhận. Để trống: không hết hạn.</p>
            </div>
            <label className="flex items-center gap-2 self-center text-sm text-slate-700">
              <input type="checkbox" checked={draft.enabled} onChange={e => set({ enabled: e.target.checked })} className="w-4 h-4 accent-fuchsia-600" />Đang bật
            </label>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="submit" disabled={!formOk || busy === 'save'} className="h-10 px-4 inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-700 disabled:opacity-50 text-white text-sm font-semibold">
              {busy === 'save' && <Loader2 className="w-4 h-4 animate-spin" />}{editing ? 'Lưu mã' : 'Tạo mã'}</button>
            <button type="button" onClick={() => { setDraft(null); setEditing(false); }} className="h-10 px-3 text-sm text-slate-600 hover:text-slate-900">Huỷ</button>
          </div>
        </form>
      )}

      {uses && (
        <div className="mt-4 rounded-xl border border-slate-200 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-800">Lượt dùng mã {uses.code} ({uses.list.length})</p>
            <button type="button" onClick={() => setUses(null)} aria-label="Đóng" className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><X className="w-3.5 h-3.5" /></button>
          </div>
          {uses.list.length === 0 ? <p className="mt-2 text-xs text-slate-500">Chưa ai dùng.</p> : (
            <ul className="mt-2 max-h-56 overflow-auto divide-y divide-slate-100 text-xs">
              {uses.list.map(u => <li key={u.uid} className="py-1.5 flex flex-wrap justify-between gap-x-3"><span className="text-slate-800 break-all">{u.email || u.uid}</span><span className="text-slate-500">{u.summary ? `${u.summary} · ` : ''}{u.at ? new Date(u.at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : ''}</span></li>)}
            </ul>
          )}
        </div>
      )}

      <div className="mt-4">
        {loading ? <div className="py-6 flex justify-center text-slate-400"><Loader2 className="w-5 h-5 animate-spin" /></div>
          : items.length === 0 ? <p className="py-4 text-center text-xs text-slate-500">Chưa có mã nào.</p> : (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {items.map(p => (
                <li key={p.code} className="px-3 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="text-slate-900"><span className="font-mono font-semibold">{p.code}</span>
                      <span className={`ml-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium ${p.kind === 'percent' ? 'bg-orange-50 text-orange-700' : 'bg-emerald-50 text-emerald-700'}`}>{p.kind === 'percent' ? 'Giảm %' : 'Cấp quà'}</span>
                      {p.label && <span className="ml-1.5 text-slate-500">{p.label}</span>}</p>
                    <p className="mt-0.5 text-slate-600">{p.text}</p>
                    <p className="mt-0.5 text-slate-500">
                      Đã dùng <b className="text-slate-800 tabular-nums">{p.usedCount}</b>{p.maxUses ? `/${p.maxUses}` : ' (không giới hạn)'}
                      {p.endsAt ? ` · đến hết ${dmy(p.endsAt)}` : ' · không hết hạn'}
                      {p.block ? <span className="ml-1 text-rose-700">· {p.block.replace(/\.$/, '')}</span> : <span className="ml-1 text-emerald-700">· đang dùng được</span>}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => showUses(p)} disabled={busy === p.code} aria-label={`Lượt dùng mã ${p.code}`} className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"><Users className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => edit(p)} aria-label={`Sửa mã ${p.code}`} className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"><Pencil className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => toggle(p)} disabled={busy === p.code} className="h-8 px-3 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 font-medium">{p.enabled ? 'Tạm dừng' : 'Bật'}</button>
                    {p.usedCount === 0 && <button type="button" onClick={() => remove(p)} disabled={busy === p.code} aria-label={`Xoá mã ${p.code}`} className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 text-rose-600 hover:bg-rose-50"><Trash2 className="w-3.5 h-3.5" /></button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
      </div>
    </section>
  );
};
