import { FieldValue } from "firebase-admin/firestore";
import { checkStaff, requireAdminDb, sendApiError, verifyUserToken } from "../../api/_utils.js";

/**
 * v12.15: Thống kê dịch.
 *
 * Trình duyệt gom số trang dịch rồi gửi theo đợt (POST /api/site { type: 'stats', ... }); máy chủ cộng dồn vào
 * Firestore `translationStats/{YYYY-MM}_{uid}` (mỗi người một tài liệu mỗi tháng → 1 lượt ghi mỗi đợt, đọc rẻ).
 * Client không ghi thẳng Firestore (rules chặn), chỉ máy chủ ghi bằng Admin SDK sau khi kiểm tra đăng nhập.
 *
 * Cấu trúc tài liệu:
 *   uid, email, month, updatedAt, lastDay
 *   t:   { normal|advanced|layout|summary: { ok, fail, ms, redo } }   tổng tháng
 *   d:   { "01".."31": { normal|...: { ok, fail, ms, redo }, docs } }    theo ngày
 *   err: { quota|key|network|blocked|other: n }                           lý do lỗi
 *   dev: { phone|tablet|pc: số trang }                                   thiết bị
 *   docs: số tài liệu khác nhau có dịch (đếm theo ngày)
 *
 * GET /api/admin/stats?from=YYYY-MM-DD&to=YYYY-MM-DD (Level 5) → { stats: [...], users: [...] }
 */
export const KINDS = ["normal", "advanced", "layout", "summary"] as const;
export const ERRS = ["quota", "key", "network", "blocked", "other"] as const;
export const DEVS = ["phone", "tablet", "pc"] as const;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PAGES = 2000; // một đợt không thể dịch quá số này → chặn số ảo
const MAX_MS = 3_600_000 * 4;

const int = (v: unknown, max: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0; };
const vnDay = (offsetDays = 0) => new Date(Date.now() + 7 * 3600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);

export async function statsRecordHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw { status: 400, error: "Tài khoản không hợp lệ." };
    const b = req.body || {};
    const day = String(b.day || "");
    // ngày theo máy người dùng; chấp nhận lệch ±1 ngày so với giờ Việt Nam (múi giờ khác, gửi bù lúc qua đêm)
    if (!DAY_RE.test(day) || ![vnDay(-1), vnDay(0), vnDay(1)].includes(day)) return res.status(200).json({ ok: true, skipped: true });
    const month = day.slice(0, 7), dd = day.slice(8, 10);

    // set(..., { merge: true }) với object lồng nhau: Firestore gộp sâu từng trường → 1 lượt ghi mỗi đợt
    const inc: Record<string, any> = {};
    const put = (path: string, v: number) => {
      const ks = path.split("."); let o = inc;
      for (const k of ks.slice(0, -1)) o = (o[k] ||= {});
      o[ks[ks.length - 1]] = FieldValue.increment(v);
    };
    let pages = 0;
    const c = b.c && typeof b.c === "object" ? b.c : {};
    for (const k of KINDS) {
      const e = c[k] && typeof c[k] === "object" ? c[k] : null;
      if (!e) continue;
      const ok = int(e.ok, MAX_PAGES), fail = int(e.fail, MAX_PAGES), ms = int(e.ms, MAX_MS), redo = int(e.redo, MAX_PAGES);
      pages += ok;
      for (const [f, v] of [["ok", ok], ["fail", fail], ["ms", ms], ["redo", redo]] as const) {
        if (!v) continue;
        put(`t.${k}.${f}`, v);
        put(`d.${dd}.${k}.${f}`, v);
      }
    }
    const err = b.err && typeof b.err === "object" ? b.err : {};
    for (const k of ERRS) { const v = int(err[k], MAX_PAGES); if (v) put(`err.${k}`, v); }
    const dev = (DEVS as readonly string[]).includes(String(b.dev)) ? String(b.dev) : "pc";
    if (pages) put(`dev.${dev}`, pages);
    const docs = int(b.docs, 200);
    if (docs) { put("docs", docs); put(`d.${dd}.docs`, docs); }
    if (!Object.keys(inc).length) return res.status(200).json({ ok: true, skipped: true });

    const db = requireAdminDb();
    await db.collection("translationStats").doc(`${month}_${uid}`).set({
      ...inc, uid, month, email: String(decoded?.email || "").slice(0, 200), lastDay: day,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return res.status(200).json({ ok: true });
  } catch (err: any) { return sendApiError(res, err); }
}

export async function statsAdminHandler(req: any, res: any) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  try {
    const who: any = await checkStaff(req);
    if ((who?.level || 0) < 5) throw { status: 403, error: "Chỉ quản trị viên (Level 5) xem được thống kê dịch." };
    const from = String(req.query?.from || ""), to = String(req.query?.to || "");
    if (!DAY_RE.test(from) || !DAY_RE.test(to) || from > to) throw { status: 400, error: "Khoảng ngày không hợp lệ." };
    const m0 = from.slice(0, 7), m1 = to.slice(0, 7);
    const span = (Number(m1.slice(0, 4)) - Number(m0.slice(0, 4))) * 12 + Number(m1.slice(5)) - Number(m0.slice(5));
    if (span > 24) throw { status: 400, error: "Chọn tối đa 24 tháng." };
    const db = requireAdminDb();
    const snap = await db.collection("translationStats").where("month", ">=", m0).where("month", "<=", m1).get();
    const stats = snap.docs.map((d: any) => {
      const x = d.data() || {};
      return { uid: x.uid, email: x.email || "", month: x.month, d: x.d || {}, err: x.err || {}, dev: x.dev || {}, lastDay: x.lastDay || "" };
    });
    let users: any[] = [];
    if (String(req.query?.users || "1") !== "0") {
      const us = await db.collection("users").select("email", "displayName", "level", "role", "levelExpiresAt", "isBlocked").get();
      users = us.docs.map((d: any) => {
        const u = d.data() || {};
        const exp = u.levelExpiresAt?.toMillis ? u.levelExpiresAt.toMillis() : null;
        return { uid: d.id, email: u.email || "", name: u.displayName || "", level: Number(u.level) || 1, role: u.role || "user", levelExpiresAt: exp, isBlocked: !!u.isBlocked };
      });
    }
    return res.status(200).json({ ok: true, from, to, stats, users });
  } catch (err: any) { return sendApiError(res, err); }
}
