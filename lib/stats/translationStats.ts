import { redactKeys } from "../../src/utils/redactKeys.js";
import { memo } from "../cache/memo.js";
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

// v12.17: làm sạch lần nữa ở máy chủ (phòng client cũ / bị sửa): bỏ key, token, email
const cleanText = (t: unknown, max: number) => String(t ?? "")
  .replace(/AIza[0-9A-Za-z_\-]{20,}/g, "[key]")
  .replace(/\b(sk|pk|rk|gsk|xai)-[A-Za-z0-9_\-]{8,}/g, "[key]")
  .replace(/([?&](?:key|api_key|apikey|token|access_token|auth)=)[^&\s"']+/gi, "$1[ẩn]")
  .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [ẩn]")
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
  .replace(/[A-Za-z0-9_\-]{40,}/g, "[…]")
  .replace(/\s+/g, " ").trim().slice(0, max);
// nội dung lỗi chuẩn hoá để gom nhóm: bỏ số (thời gian chờ, số trang…), chữ thường
const normMsg = (m: string) => m.toLowerCase().replace(/\d+(\.\d+)?/g, "#").replace(/\s+/g, " ").slice(0, 140);
const hashStr = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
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
    // v12.17: nhật ký lỗi chi tiết — gom theo (ngày, loại dịch, lý do, mã lỗi, nội dung đã chuẩn hoá) → 1 tài liệu / nhóm
    const errs = Array.isArray(b.errs) ? b.errs.slice(0, 40) : [];
    if (errs.length) {
      const groups = new Map<string, any>();
      for (const e of errs) {
        if (!e || typeof e !== "object") continue;
        const kind = (KINDS as readonly string[]).includes(String(e.k)) ? String(e.k) : "normal";
        const reason = (ERRS as readonly string[]).includes(String(e.r)) ? String(e.r) : "other";
        const st = int(e.st, 599) || 0;
        const msg = cleanText(e.msg, 300) || "(không có nội dung lỗi)";
        const sig = hashStr(`${kind}|${reason}|${st}|${normMsg(msg)}`);
        const g = groups.get(sig) || { kind, reason, st, msg, name: cleanText(e.name, 40), stack: cleanText(e.stack, 240), n: 0, pages: [] as number[], eng: {} as Record<string, number>, lv: {} as Record<string, number>, at: 0 };
        g.n += 1;
        const pg = int(e.pg, 100000); if (pg && g.pages.length < 10 && !g.pages.includes(pg)) g.pages.push(pg);
        const eng = cleanText(e.eng, 40).replace(/[.\/#$[\]]/g, "_"); if (eng) g.eng[eng] = (g.eng[eng] || 0) + 1;
        const lv = int(e.lv, 9); if (lv) g.lv[`L${lv}`] = (g.lv[`L${lv}`] || 0) + 1;
        g.at = Math.max(g.at, Number(e.at) || 0);
        groups.set(sig, g);
      }
      const batch = db.batch();
      const ver = cleanText(b.v, 20).replace(/[.\/#$[\]]/g, "_");
      for (const [sig, g] of groups) {
        const data: any = {
          day, month, sig, kind: g.kind, reason: g.reason, status: g.st, msg: redactKeys(g.msg),
          count: FieldValue.increment(g.n),
          uids: FieldValue.arrayUnion(uid),
          lastUid: uid, lastEmail: String(decoded?.email || "").slice(0, 200),
          lastPages: g.pages, lastAt: FieldValue.serverTimestamp(),
          dev: { [dev]: FieldValue.increment(g.n) },
        };
        if (g.name) data.name = g.name;
        if (g.stack) data.stack = g.stack;
        if (ver) data.ver = { [ver]: FieldValue.increment(g.n) };
        if (Object.keys(g.eng).length) data.eng = Object.fromEntries(Object.entries(g.eng).map(([k, v]) => [k, FieldValue.increment(v as number)]));
        if (Object.keys(g.lv).length) data.lv = Object.fromEntries(Object.entries(g.lv).map(([k, v]) => [k, FieldValue.increment(v as number)]));
        batch.set(db.collection("translationErrors").doc(`${day}_${sig}`), data, { merge: true });
      }
      await batch.commit().catch((e: any) => console.warn("[stats] ghi nhật ký lỗi thất bại:", e?.message || e));
    }
    // v19.3: ghi cùng lúc (một lô) vào tài liệu cộng dồn toàn trang translationTotals/{YYYY-MM} cho trang Tổng quan kinh doanh
    // → trang đó đọc 1–2 tài liệu thay vì mọi tài liệu của từng người.
    const out = db.batch();
    out.set(db.collection("translationStats").doc(`${month}_${uid}`), {
      ...inc, uid, month, email: String(decoded?.email || "").slice(0, 200), lastDay: day,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    out.set(db.collection("translationTotals").doc(month), { ...inc, month, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await out.commit();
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
    if (String(req.query?.errors || "") === "1") {
      const es = await db.collection("translationErrors").where("day", ">=", from).where("day", "<=", to).get();
      const errors = es.docs.map((d: any) => {
        const x = d.data() || {};
        return {
          id: d.id, day: x.day, kind: x.kind, reason: x.reason, status: x.status || 0, msg: redactKeys(x.msg || ""), name: redactKeys(x.name || ""), stack: redactKeys(x.stack || ""),
          count: Number(x.count) || 0, users: Array.isArray(x.uids) ? x.uids.length : 0, lastEmail: x.lastEmail || "",
          lastPages: x.lastPages || [], lastAt: x.lastAt?.toMillis ? x.lastAt.toMillis() : null,
          dev: x.dev || {}, eng: x.eng || {}, lv: x.lv || {}, ver: x.ver || {},
        };
      }).sort((a: any, b: any) => b.count - a.count).slice(0, 500);
      return res.status(200).json({ ok: true, from, to, errors });
    }
    const snap = await db.collection("translationStats").where("month", ">=", m0).where("month", "<=", m1).get();
    const stats = snap.docs.map((d: any) => {
      const x = d.data() || {};
      return { uid: x.uid, email: x.email || "", month: x.month, d: x.d || {}, err: x.err || {}, dev: x.dev || {}, lastDay: x.lastDay || "" };
    });
    let users: any[] = [];
    if (String(req.query?.users || "1") !== "0") {
      const us: any = await memo("users:ts", 120_000, () => db.collection("users").select("email", "displayName", "level", "role", "levelExpiresAt", "isBlocked").get()); // v19.7: đệm 2 phút
      users = us.docs.map((d: any) => {
        const u = d.data() || {};
        const exp = u.levelExpiresAt?.toMillis ? u.levelExpiresAt.toMillis() : null;
        return { uid: d.id, email: u.email || "", name: u.displayName || "", level: Number(u.level) || 1, role: u.role || "user", levelExpiresAt: exp, isBlocked: !!u.isBlocked };
      });
    }
    return res.status(200).json({ ok: true, from, to, stats, users });
  } catch (err: any) { return sendApiError(res, err); }
}
