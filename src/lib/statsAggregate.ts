/**
 * v12.15: gộp dữ liệu Thống kê dịch (translationStats) theo khoảng ngày — chạy trên trình duyệt quản trị.
 */
export const STAT_KINDS = ['normal', 'advanced', 'layout', 'summary'] as const;
export type StatKindKey = typeof STAT_KINDS[number];
export const KIND_LABEL: Record<StatKindKey, string> = { normal: 'Dịch thường', advanced: 'Dịch chuyên sâu', layout: 'Giữ định dạng', summary: 'Tóm tắt' };
export const ERR_LABEL: Record<string, string> = { quota: 'Hết lượt / quá tải key', key: 'Key sai hoặc thiếu', network: 'Mạng / máy chủ AI bận', blocked: 'AI từ chối nội dung', other: 'Lỗi khác' };
export const DEV_LABEL: Record<string, string> = { phone: 'Điện thoại', tablet: 'Máy tính bảng', pc: 'Máy tính' };

export interface Cell { ok: number; fail: number; ms: number; redo: number }
export interface StatDoc { uid: string; email: string; month: string; d: Record<string, any>; err: Record<string, number>; dev: Record<string, number>; lastDay: string }
export interface StatUser { uid: string; email: string; name: string; level: number; role: string; levelExpiresAt: number | null; isBlocked: boolean }

export interface UserRow {
  uid: string; email: string; name: string; level: number;
  kinds: Record<StatKindKey, number>; total: number; fail: number; redo: number; ms: number;
  docs: number; activeDays: number; lastDay: string; limitDays: number;
}
export interface Agg {
  days: string[];
  perDay: Record<string, Record<StatKindKey, number>>;
  kinds: Record<StatKindKey, Cell>;
  total: number; fail: number; redo: number; docs: number;
  activeUsers: number;
  users: UserRow[];
  err: Record<string, number>; dev: Record<string, number>;
}

const emptyCell = (): Cell => ({ ok: 0, fail: 0, ms: 0, redo: 0 });
const n = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const effLevel = (u?: StatUser) => {
  if (!u) return 1;
  if (u.role === 'admin' || u.role === 'deputy') return Math.max(5, u.level || 1);
  if ((u.level || 1) > 1 && u.levelExpiresAt && u.levelExpiresAt < Date.now()) return 1;
  return u.level || 1;
};

export function dayList(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length < 800) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}

export function aggregate(stats: StatDoc[], users: StatUser[], from: string, to: string, limits?: { normal: number; layout: number; summary: number }): Agg {
  const days = dayList(from, to);
  const inRange = new Set(days);
  const perDay: Agg['perDay'] = {};
  for (const d of days) perDay[d] = { normal: 0, advanced: 0, layout: 0, summary: 0 };
  const kinds = { normal: emptyCell(), advanced: emptyCell(), layout: emptyCell(), summary: emptyCell() } as Record<StatKindKey, Cell>;
  const byUser = new Map<string, UserRow>();
  const uMap = new Map(users.map(u => [u.uid, u]));
  const err: Record<string, number> = {}, dev: Record<string, number> = {};
  let docs = 0;

  for (const s of stats) {
    const u = uMap.get(s.uid);
    const lvl = effLevel(u);
    let row = byUser.get(s.uid);
    if (!row) {
      row = { uid: s.uid, email: u?.email || s.email || s.uid, name: u?.name || '', level: lvl,
        kinds: { normal: 0, advanced: 0, layout: 0, summary: 0 }, total: 0, fail: 0, redo: 0, ms: 0, docs: 0, activeDays: 0, lastDay: '', limitDays: 0 };
      byUser.set(s.uid, row);
    }
    let touched = false;
    for (const [dd, cellMap] of Object.entries(s.d || {})) {
      const day = `${s.month}-${dd}`;
      if (!inRange.has(day) || !cellMap) continue;
      let dayPages = 0;
      for (const k of STAT_KINDS) {
        const c = cellMap[k]; if (!c) continue;
        const ok = n(c.ok), fail = n(c.fail), ms = n(c.ms), redo = n(c.redo);
        kinds[k].ok += ok; kinds[k].fail += fail; kinds[k].ms += ms; kinds[k].redo += redo;
        perDay[day][k] += ok;
        row.kinds[k] += ok; row.total += ok; row.fail += fail; row.redo += redo; row.ms += ms;
        dayPages += ok + fail;
      }
      const dc = n(cellMap.docs); row.docs += dc; docs += dc;
      if (dayPages > 0) { row.activeDays += 1; if (day > row.lastDay) row.lastDay = day; touched = true; }
      if (limits && lvl === 1) {
        const normal = n(cellMap.normal?.ok) + n(cellMap.advanced?.ok);
        if ((limits.normal && normal >= limits.normal) || (limits.layout && n(cellMap.layout?.ok) >= limits.layout) || (limits.summary && n(cellMap.summary?.ok) >= limits.summary)) row.limitDays += 1;
      }
    }
    if (touched) {
      for (const [k, v] of Object.entries(s.err || {})) err[k] = (err[k] || 0) + n(v);
      for (const [k, v] of Object.entries(s.dev || {})) dev[k] = (dev[k] || 0) + n(v);
    }
  }
  const rows = [...byUser.values()].filter(r => r.total > 0 || r.fail > 0).sort((a, b) => b.total - a.total);
  const total = STAT_KINDS.reduce((a, k) => a + kinds[k].ok, 0);
  const fail = STAT_KINDS.reduce((a, k) => a + kinds[k].fail, 0);
  const redo = STAT_KINDS.reduce((a, k) => a + kinds[k].redo, 0);
  return { days, perDay, kinds, total, fail, redo, docs, activeUsers: rows.length, users: rows, err, dev };
}

/** Khoảng ngày liền trước, cùng độ dài */
export function previousRange(from: string, to: string): { from: string; to: string } {
  const len = dayList(from, to).length;
  const f = new Date(`${from}T00:00:00Z`);
  const pt = new Date(f); pt.setUTCDate(pt.getUTCDate() - 1);
  const pf = new Date(f); pf.setUTCDate(pf.getUTCDate() - len);
  return { from: pf.toISOString().slice(0, 10), to: pt.toISOString().slice(0, 10) };
}

export function toCsv(rows: UserRow[]): string {
  const head = ['Email', 'Tên', 'Level', 'Tổng trang', ...STAT_KINDS.map(k => KIND_LABEL[k]), 'Lỗi', 'Dịch lại', 'Tài liệu', 'Ngày hoạt động', 'Ngày chạm hạn mức L1', 'Giây/trang', 'Lần cuối'];
  const q = (v: any) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = rows.map(r => [r.email, r.name, r.level, r.total, ...STAT_KINDS.map(k => r.kinds[k]), r.fail, r.redo, r.docs, r.activeDays, r.limitDays, r.total ? (r.ms / r.total / 1000).toFixed(1) : '', r.lastDay].map(q).join(','));
  return '﻿' + [head.map(q).join(','), ...lines].join('\n');
}
