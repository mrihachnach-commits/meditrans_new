/** v12.20 (v13: nằm trong mục Tài khoản; mọi nhóm hiện cùng lúc; rà soát quyền theo nhóm, bấm ô để sửa nhanh): Nhóm quản trị */
import React from 'react';
import { KeyRound, Loader2, Plus, Edit2, Trash2, X, Check, ShieldCheck, RefreshCw, Lock } from 'lucide-react';
import { readApiJson } from '../../lib/apiError';
import { askConfirm } from '../ConfirmDialog';
import { PERMS, PRIMARY_ONLY, FULL_ROLE_NAME, ROLE_PRESETS, type PermDef } from '../../services/adminPerms';

interface Role { id: string; name: string; desc: string; perms: string[]; members: number }
interface AdminAcc { uid: string; email: string; name: string; role: string; adminRole: string; isBlocked: boolean }
interface Props { showToast: (m: string, t: 'success' | 'error' | 'info') => void; getIdToken: () => Promise<string> }

const TEMPLATES = ROLE_PRESETS;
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

  // v13: bật/tắt nhanh một quyền của nhóm ngay trong bảng rà soát
  const togglePerm = async (r: Role, pid: string) => {
    const on = !r.perms.includes(pid);
    const perms = PERMS.map(p => p.id).filter(id => id === pid ? on : r.perms.includes(id));
    setBusy(`${r.id}:${pid}`);
    setRoles(rs => rs.map(x => x.id === r.id ? { ...x, perms } : x));
    try { await api('POST', { action: 'save', id: r.id, name: r.name, desc: r.desc || '', perms }); showToast(`${on ? 'Đã thêm' : 'Đã bỏ'} quyền "${PERMS.find(p => p.id === pid)?.label}" ${on ? 'cho' : 'khỏi'} nhóm "${r.name}".`, 'success'); }
    catch (e: any) { showToast(e?.message || 'Không lưu được.', 'error'); await load(); }
    finally { setBusy(''); }
  };

  if (loading) return <div className="py-16 flex justify-center text-slate-400"><Loader2 className="w-6 h-6 animate-spin" /></div>;

  const fullMembers = admins.filter(a => !a.adminRole);
  const membersOf = (id: string) => admins.filter(a => a.adminRole === id);
  const cols: Array<{ id: string; name: string; perms: string[]; members: number; role?: Role }> = [
    { id: '', name: FULL_ROLE_NAME, perms: PERMS.map(p => p.id), members: fullMembers.length },
    ...roles.map(r => ({ id: r.id, name: r.name, perms: r.perms, members: membersOf(r.id).length, role: r })),
  ];

  return (
    <div className="space-y-6 @container">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2"><KeyRound className="w-4 h-4 text-indigo-600" />Nhóm quản trị</h3>
          <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">Mỗi nhóm là một bộ quyền cho một nhiệm vụ. Người mới được cấp Quản trị (Level 5) tự vào nhóm <b>{ROLE_PRESETS[0].name}</b>; muốn <b>{FULL_ROLE_NAME}</b> thì chọn ở phần Quản trị viên bên dưới.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="h-9 px-3 rounded-lg border border-slate-200 text-sm text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50"><RefreshCw className="w-4 h-4" />Tải lại</button>
          <button onClick={() => setEditing({ name: '', desc: '', perms: [] })} className="h-9 px-3 rounded-lg bg-indigo-600 text-white text-sm inline-flex items-center gap-1.5 hover:bg-indigo-700"><Plus className="w-4 h-4" />Tạo nhóm</button>
        </div>
      </div>

      {/* 1. Tất cả các nhóm */}
      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-slate-900">Các nhóm ({cols.length})</h4>
        <div className="grid grid-cols-1 @xl:grid-cols-2 @4xl:grid-cols-3 gap-3">
          {cols.map(c => (
            <div key={c.id || 'full'} className={`border rounded-2xl p-3.5 flex flex-col gap-2 ${c.role ? 'border-slate-200 bg-white' : 'border-amber-200 bg-amber-50/50'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate inline-flex items-center gap-1.5">{!c.role && <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />}{c.name}</p>
                  <p className="text-[11px] text-slate-500">{c.members} thành viên · {c.perms.length}/{PERMS.length} quyền{!c.role ? ' · không sửa, không xoá' : ''}</p>
                </div>
                {c.role && (
                  <div className="flex gap-0.5 shrink-0">
                    <button onClick={() => setEditing({ ...c.role! })} className="p-2 rounded-lg hover:bg-indigo-50 text-indigo-600" aria-label={`Sửa nhóm ${c.name}`}><Edit2 className="w-3.5 h-3.5" /></button>
                    <button onClick={() => del(c.role!)} disabled={c.members > 0} title={c.members ? 'Nhóm còn thành viên' : 'Xoá nhóm'} className="p-2 rounded-lg hover:bg-rose-50 text-rose-600 disabled:opacity-30" aria-label={`Xoá nhóm ${c.name}`}><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                )}
              </div>
              {c.role?.desc && <p className="text-xs text-slate-500 line-clamp-2">{c.role.desc}</p>}
              <div className="flex flex-wrap gap-1">
                {!c.role ? <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800">Mọi quyền</span>
                  : c.perms.length === 0 ? <span className="text-[11px] text-rose-600">Chưa có quyền nào</span>
                  : PERMS.filter(p => c.perms.includes(p.id)).map(p => <span key={p.id} className="text-[11px] px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700">{p.label}</span>)}
              </div>
              {c.members > 0 && <p className="text-[11px] text-slate-500 truncate" title={(c.id ? membersOf(c.id) : fullMembers).map(a => a.email).join(', ')}>{(c.id ? membersOf(c.id) : fullMembers).map(a => a.email.split('@')[0]).join(', ')}</p>}
            </div>
          ))}
        </div>
      </section>

      {/* 2. Rà soát quyền của nhóm: quyền theo hàng, nhóm theo cột, bấm ô để bật/tắt */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h4 className="text-sm font-semibold text-slate-900">Rà soát quyền của nhóm</h4>
          <p className="text-[11px] text-slate-500">Bấm vào ô để thêm hoặc bỏ quyền, lưu ngay.</p>
        </div>
        <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
          <table className="text-xs min-w-full">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-3 py-2 sticky left-0 z-10 bg-slate-50 min-w-[150px]">Quyền</th>
                {cols.map(c => <th key={c.id || 'full'} className="font-medium px-2 py-2 text-center align-bottom min-w-[96px]"><span className="block text-slate-700 truncate max-w-[130px] mx-auto" title={c.name}>{c.name}</span><span className="block text-[11px] font-normal text-slate-500">{c.members} người</span></th>)}
              </tr>
            </thead>
            <tbody>
              {AREAS.map(area => (
                <React.Fragment key={area}>
                  <tr className="bg-slate-50/70 border-t border-slate-100"><td colSpan={cols.length + 1} className="px-3 py-1 text-[11px] font-semibold text-slate-500 sticky left-0">{area}</td></tr>
                  {PERMS.filter(p => p.area === area).map(p => (
                    <tr key={p.id} className="border-t border-slate-100">
                      <td className="px-3 py-1.5 sticky left-0 z-10 bg-white text-slate-800" title={p.hint}>{p.label}</td>
                      {cols.map(c => {
                        const has = c.perms.includes(p.id);
                        if (!c.role) return <td key="full" className="text-center px-2 py-1.5"><Check className="w-4 h-4 text-amber-600 inline" aria-label="có" /></td>;
                        const k = `${c.id}:${p.id}`;
                        return (
                          <td key={c.id} className="text-center px-1 py-1">
                            <button type="button" onClick={() => togglePerm(c.role!, p.id)} disabled={!!busy} aria-pressed={has} aria-label={`${has ? 'Bỏ' : 'Thêm'} quyền ${p.label} ${has ? 'khỏi' : 'cho'} nhóm ${c.name}`}
                              className={`w-8 h-8 rounded-lg inline-flex items-center justify-center transition-colors disabled:cursor-wait ${has ? 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100' : 'text-slate-300 hover:bg-slate-100 hover:text-slate-500'}`}>
                              {busy === k ? <Loader2 className="w-4 h-4 animate-spin" /> : has ? <Check className="w-4 h-4" /> : <span aria-hidden>—</span>}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
          <p className="font-medium text-slate-800 inline-flex items-center gap-1.5 mb-1"><Lock className="w-3.5 h-3.5" />Chỉ quản trị viên chính (Level 6), không giao cho nhóm:</p>
          <p>{PRIMARY_ONLY.join(' · ')}</p>
        </div>
      </section>

      {/* 3. Gán quản trị vào nhóm */}
      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-slate-900">Quản trị viên (Level 5) và nhóm</h4>
        {admins.length === 0 ? <p className="text-xs text-slate-500">Chưa có tài khoản Quản trị nào. Cấp quyền Quản trị trong danh sách Tài khoản.</p> : (
          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
            {admins.map(a => (
              <div key={a.uid} className="flex flex-wrap items-center gap-2 sm:gap-3 px-3 sm:px-4 py-2.5">
                <div className="min-w-0 flex-1 basis-48"><p className="text-sm text-slate-800 truncate">{a.email}</p>{(a.name || a.isBlocked) && <p className="text-xs text-slate-500 truncate">{a.name}{a.isBlocked ? ' · đang bị khoá' : ''}</p>}</div>
                <select value={a.adminRole} disabled={busy === a.uid} onChange={e => assign(a, e.target.value)} className="h-9 px-2 rounded-lg border border-slate-200 text-sm bg-white w-full sm:w-auto sm:min-w-[200px]" aria-label={`Nhóm của ${a.email}`}>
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
              {TEMPLATES.map(t => <button key={t.name} type="button" onClick={() => onChange({ ...value, name: t.name, desc: t.desc, perms: [...t.perms] })} className="h-7 px-2.5 rounded-full border border-slate-200 text-xs text-slate-700 hover:bg-slate-50">{t.name}</button>)}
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
