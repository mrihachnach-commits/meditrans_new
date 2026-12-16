/**
 * v12.20: key hệ thống mà một tài khoản được dùng.
 *  - mine: key chia sẻ riêng cho tài khoản này (mọi Level) — dùng trước
 *  - pool: key "toàn hệ thống" cho tài khoản từ Level minLevel trở lên (key cũ không có scope = toàn hệ thống từ Level 4)
 * Key "chưa chia sẻ" (scope none) và key đã tắt không ai dùng.
 */
export interface SysKeyDoc { id: string; value?: string; scope?: string; minLevel?: number; assignees?: string[]; isActive?: boolean; [k: string]: any }

export function accessibleKeys(docs: SysKeyDoc[], uid: string, level: number) {
  const mine: SysKeyDoc[] = [], pool: SysKeyDoc[] = [];
  for (const d of docs) {
    if (d.isActive !== true || !String(d.value || "").trim()) continue;
    const scope = d.scope === "none" || d.scope === "users" ? d.scope : "all";
    if (scope === "users") { if (Array.isArray(d.assignees) && d.assignees.includes(uid)) mine.push(d); }
    else if (scope === "all") {
      const n = Math.floor(Number(d.minLevel));
      if (level >= (n >= 1 && n <= 6 ? n : 4)) pool.push(d);
    }
  }
  return { mine, pool };
}

/** Xoay vòng trong từng nhóm để chia tải, giữ key riêng lên trước */
export function orderKeys<T>(mine: T[], pool: T[], counter: number): T[] {
  const rot = (a: T[]) => (a.length ? [...a.slice(counter % a.length), ...a.slice(0, counter % a.length)] : a);
  return [...rot(mine), ...rot(pool)];
}
