/** v12.20: Nhóm quản trị — quản trị viên chính tạo nhóm, giao quyền theo nhiệm vụ, gán quản trị vào nhóm, rà soát quyền */
import React from 'react';
import { KeyRound, Loader2, Plus, Edit2, Trash2, X, Check, ShieldCheck, RefreshCw, Lock } from 'lucide-react';
import { readApiJson } from '../../lib/apiError';
import { askConfirm } from '../ConfirmDialog';
import { PERMS, PRIMARY_ONLY, FULL_ROLE_NAME, type PermDef } from '../../services/adminPerms';

interface Role { id: string; name: string; desc: string; perms: string[]; members: number }
interface AdminAcc { uid: string; email: string; name: string; role: string; adminRole: string; isBlocked: boolean }
interface Props { showToast: (m: string, t: 'success' | 'error' | 'info') => void; getIdToken: () => Promise<string> }

const TEMPLATES: Array<{ name: string; desc: string; perms: string[] }> = [
  { name: 'Hỗ trợ người dùng', desc: 'Trả lời người dùng, duyệt nâng hạng, xem tài khoản và nhật ký tài liệu', perms: ['users', 'upgrade', 'inbox', 'docs'] },
  { name: 'Biên tập nội dung', desc: 'Bài viết, trang, SEO, báo lỗi trang', perms: ['site', 'seo', 'reports'] },
  { name: 'Kỹ thuật', desc: 'Kiểm tra hệ thống, key hệ thống, thống kê và nhật ký', perms: ['system', 'syskeys', 'stats', 'logs', 'reports'] },
  { name: 'Kế toán', desc: 'Duyệt chuyển khoản, bảng giá và khuyến mãi', perms: ['upgrade', 'settings'] },
];
const AREAS = [...new Set(PERMS.map(p => p.area))];

export const AdminRolesManager: React.FC<Props> = ({ showToast, getIdToken }) => {
  const [roles, setRoles] = React.useState<Role[]>([]);
  const [admins, setAdmins] = React.useState<AdminAcc[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [editing, setEditing] = React.useState<Partial<Role> | null>(null);
  const [busy, setBusy] = React.useState('');

  const api = React.useCallback(async (method: 'GET' | 'POST', body?: any) => {
    const token = await getIdToken();
    const r = await fetch('/api/admin/admin-roles', { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return readApiJson(r);
  }, [getIdToken]);
  const load = React.useCallback(async () => {
    setLoading(true);
    try { const j = await api('GET'); setRoles(j.roles || []); setAdmins(j.admins || []); }
    catch (e: any) { showToast(e?.message || 'Không tải được nhóm quản trị.', 'error'); }
    finally { setLoading(false); }
  }, [api, showToast]);
  React.useEffect(() => { void load(); }, [load]);

  const permsOf = (a: AdminAcc): string[] | null => {
    if (!a.adminRole) return PERMS.map(p => p.id);
    return roles.find(r => r.id === a.adminRole)?.perms || null;
  };
  const roleName = (id: string) => (id ? roles.find(r => r.id === id)?.name || '(nhóm đã xoá)' : FULL_ROLE_NAME);

  const save = async () => {
    if (!editing) return;
    if (!String(editing.name || '').trim()) { showToast('Hãy đặt tên nhóm.', 'error'); return; }
    setBusy('save');
    try {
      await api('POST', { action: 'save', id: editing.id, name: editing.name, desc: editing.desc || '', perms: editing.perms || [] });
      showToast(editing.id ? 'Đã lưu nhóm.' : 'Đã tạo nhóm.', 'success');
      setEditing(null); await load();
    } catch (e: any) { showToast(e?.message || 'Không lưu được.', 'error'); }
    finally { setBusy(''); }
  };
  const del = async (r: Role) => {
    if (!await askConfirm(`Xoá nhóm "${r.name}"?`)) return;
    try { await api('POST', { action: 'delete', id: r.id }); showToast('Đã xoá nhóm.', 'success'); await load(); }
    catch (e: any) { showToast(e?.message || 'Không xoá được.', 'error'); }
  };
  const assign = async (a: AdminAcc, roleId: string) => {
    setBusy(a.uid);
    try { await api('POST', { action: 'assign', uid: a.uid, roleId }); showToast(`Đã chuyển ${a.email} vào nhóm "${roleName(roleId)}". Có hiệu lực ở lần mở Quản trị tiếp theo.`, 'success'); await load(); }
    catch (e: any) { showToast(e?.message || 'Không gán được.', 'error'); }
    finally { setBusy(''); }
  };

  if (loading) return <div className="py-16 flex justify-center text-slate-400"><Loader2 className="w-6 h-6 animate-spin" /></div>;

  return (
    <div className="space-y-6 @container">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2"><KeyRound className="w-4 h-4 text-indigo-600" />Nhóm quản trị</h3>
          <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">Mỗi nhóm là một bộ quyền cho một nhiệm vụ. Quản trị (Level 5) chưa gán nhóm có <b>{FULL_ROLE_NAME}</b> như trước. Máy chủ và quy tắc Firestore kiểm tra quyền ở mọi thao tác, không chỉ ẩn trên giao diện.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="h-9 px-3 rounded-lg border border-slate-200 text-sm text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50"><RefreshCw className="w-4 h-4" />Tải lại</button>
          <button onClick={() => setEditing({ name: '', desc: '', perms: [] })} className="h-9 px-3 rounded-lg bg-indigo-600 text-white text-sm inline-flex items-center gap-1.5 hover:bg-indigo-700"><Plus className="w-4 h-4" />Tạo nhóm</button>
        </div>
      </div>

      {/* Danh sách nhóm */}
      <div className="grid grid-cols-1 @2xl:grid-cols-2 gap-3">
        <div className="border border-slate-200 rounded-2xl p-4 bg-slate-50/60">
          <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold text-slate-900 inline-flex items-center gap-1.5"><ShieldCheck className="w-4 h-4 text-amber-600" />{FULL_ROLE_NAME}</p><span className="text-[11px] text-slate-500">mặc định · {admins.filter(a => !a.adminRole).length} người</span></div>
          <p className="text-xs text-slate-500 mt-1">Mọi quyền trong danh mục ({PERMS.length}). Không sửa, không xoá.</p>
        </div>
        {roles.map(r => (
          <div key={r.id} className="border border-slate-200 rounded-2xl p-4 bg-white">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><p className="text-sm font-semibold text-slate-900 truncate">{r.name}</p>{r.desc && <p className="text-xs text-slate-500">{r.desc}</p>}</div>
              <div className="flex gap-1 shrink-0">
                <button onClick={() => setEditing({ ...r })} className="p-2 rounded-lg hover:bg-indigo-50 text-indigo-600" aria-label={`Sửa nhóm ${r.name}`}><Edit2 className="w-3.5 h-3.5" /></button>
                <button onClick={() => del(r)} disabled={r.members > 0} title={r.members ? 'Nhóm còn thành viên' : 'Xoá nhóm'} className="p-2 rounded-lg hover:bg-rose-50 text-rose-600 disabled:opacity-30" aria-label={`Xoá nhóm ${r.name}`}><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1 mt-2">
              {r.perms.length === 0 && <span className="text-[11px] text-rose-600">Chưa có quyền nào</span>}
              {PERMS.filter(p => r.perms.includes(p.id)).map(p => <span key={p.id} className="text-[11px] px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700">{p.label}</span>)}
            </div>
            <p className="text-[11px] text-slate-500 mt-2">{r.members} người trong nhóm</p>
          </div>
        ))}
      </div>

      {/* Gán quản trị vào nhóm */}
      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-slate-900">Quản trị viên (Level 5) và nhóm</h4>
        {admins.length === 0 ? <p className="text-xs text-slate-500">Chưa có tài khoản Quản trị nào. Cấp quyền Quản trị trong mục Tài khoản.</p> : (
          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
            {admins.map(a => (
              <div key={a.uid} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1"><p className="text-sm text-slate-800 truncate">{a.email}</p>{a.name && <p className="text-xs text-slate-500 truncate">{a.name}{a.isBlocked ? ' · đang bị khoá' : ''}</p>}</div>
                <select value={a.adminRole} disabled={busy === a.uid} onChange={e => assign(a, e.target.value)} className="h-9 px-2 rounded-lg border border-slate-200 text-sm bg-white min-w-[180px]" aria-label={`Nhóm của ${a.email}`}>
                  <option value="">{FULL_ROLE_NAME}</option>
                  {roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                  {a.adminRole && !roles.find(r => r.id === a.adminRole) && <option value={a.adminRole}>(nhóm đã xoá)</option>}
                </select>
                {busy === a.uid && <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Rà soát quyền */}
      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-slate-900">Rà soát quyền</h4>
        <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
          <table className="text-xs min-w-full">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-3 py-2 sticky left-0 bg-slate-50 min-w-[170px]">Quyền</th>
                {admins.map(a => <th key={a.uid} className="font-medium px-3 py-2 text-center align-bottom min-w-[110px]"><span className="block text-slate-700 truncate max-w-[150px] mx-auto" title={a.email}>{a.email.split('@')[0]}</span><span className="block text-[11px] font-normal text-slate-500 truncate max-w-[150px] mx-auto">{roleName(a.adminRole)}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {PERMS.map(p => (
                <tr key={p.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 sticky left-0 bg-white" title={p.hint}><span className="text-slate-800">{p.label}</span><span className="block text-[11px] text-slate-400">{p.area}</span></td>
                  {admins.map(a => <td key={a.uid} className="text-center px-3 py-2">{permsOf(a)?.includes(p.id) ? <Check className="w-4 h-4 text-emerald-600 inline" aria-label="có" /> : <span className="text-slate-300" aria-label="không">—</span>}</td>)}
                </tr>
              ))}
              {admins.length === 0 && <tr><td colSpan={2} className="px-3 py-6 text-center text-slate-400">Chưa có quản trị nào để rà soát.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
          <p className="font-medium text-slate-800 inline-flex items-center gap-1.5 mb-1"><Lock className="w-3.5 h-3.5" />Chỉ quản trị viên chính (Level 6), không giao cho nhóm:</p>
          <p>{PRIMARY_ONLY.join(' · ')}</p>
        </div>
      </section>

      {editing && <RoleEditor value={editing} onChange={setEditing} onClose={() => setEditing(null)} onSave={save} busy={busy === 'save'} />}
    </div>
  );
};

function RoleEditor({ value, onChange, onClose, onSave, busy }: { value: Partial<Role>; onChange: (v: Partial<Role>) => void; onClose: () => void; onSave: () => void; busy: boolean }) {
  const perms = new Set(value.perms || []);
  const toggle = (id: string, on: boolean) => { const s = new Set(perms); on ? s.add(id) : s.delete(id); onChange({ ...value, perms: PERMS.map(p => p.id).filter(p => s.has(p)) }); };
  return (
    <div className="fixed inset-0 z-[170] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label={value.id ? 'Sửa nhóm quản trị' : 'Tạo nhóm quản trị'}>
      <div className="absolute inset-0 bg-slate-900/50" onClick={onClose} />
      <div className="relative bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92dvh]">
        <div className="p-5 pb-3 flex items-center justify-between border-b border-slate-100">
          <h3 className="text-base font-semibold text-slate-900">{value.id ? 'Sửa nhóm quản trị' : 'Tạo nhóm quản trị'}</h3>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Đóng"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 space-y-4 overflow-y-auto">
          {!value.id && (
            <div className="flex flex-wrap gap-1.5 items-center"><span className="text-xs text-slate-500 mr-1">Mẫu nhanh:</span>
              {TEMPLATES.map(t => <button key={t.name} type="button" onClick={() => onChange({ ...value, name: t.name, desc: t.desc, perms: t.perms })} className="h-7 px-2.5 rounded-full border border-slate-200 text-xs text-slate-700 hover:bg-slate-50">{t.name}</button>)}
            </div>
          )}
          <label className="block"><span className="text-xs text-slate-500">Tên nhóm</span>
            <input value={value.name || ''} onChange={e => onChange({ ...value, name: e.target.value })} maxLength={60} placeholder="VD: Hỗ trợ người dùng" className="mt-1 w-full h-9 px-3 rounded-lg border border-slate-200 text-sm" /></label>
          <label className="block"><span className="text-xs text-slate-500">Mô tả nhiệm vụ</span>
            <input value={value.desc || ''} onChange={e => onChange({ ...value, desc: e.target.value })} maxLength={300} placeholder="Nhóm này làm gì" className="mt-1 w-full h-9 px-3 rounded-lg border border-slate-200 text-sm" /></label>
          {AREAS.map(area => (
            <fieldset key={area} className="space-y-1.5">
              <legend className="text-xs font-semibold text-slate-700 mb-1">{area}</legend>
              {PERMS.filter((p: PermDef) => p.area === area).map(p => (
                <label key={p.id} className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50">
                  <input type="checkbox" className="mt-0.5" checked={perms.has(p.id)} onChange={e => toggle(p.id, e.target.checked)} />
                  <span><span className="text-sm text-slate-800">{p.label}</span><span className="block text-xs text-slate-500">{p.hint}</span></span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        <div className="p-4 border-t border-slate-100 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500 tabular-nums">{perms.size} / {PERMS.length} quyền</span>
          <div className="flex gap-2">
            <button onClick={onClose} className="h-9 px-4 rounded-lg text-sm text-slate-600 hover:bg-slate-100">Huỷ</button>
            <button onClick={onSave} disabled={busy} className="h-9 px-4 rounded-lg bg-indigo-600 text-white text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}Lưu nhóm</button>
          </div>
        </div>
      </div>
    </div>
  );
}
