/**
 * v16: Mã khuyến mại (Quản trị → Thông báo & khuyến mại → Mã khuyến mại).
 *
 *  promoCodes/{CODE}: { code, kind: "percent" | "grant", label, enabled, endsAt ("YYYY-MM-DD" | ""), maxUses (0 = không giới hạn), usedCount,
 *                       percent, pkgs[]                       ← kind "percent": giảm % giá gói khi nâng hạng / mua gói
 *                       grantType "level" | "storage" | "keysupport", grantLevel, grantDays ← kind "grant": nhập mã là được cấp ngay
 *                       createdBy, createdAt, updatedBy, updatedAt }
 *  promoCodes/{CODE}/redemptions/{uid}: mỗi tài khoản dùng một mã MỘT lần.
 *  Chỉ máy chủ đọc/ghi (Admin SDK). Trình duyệt không đọc trực tiếp.
 *
 *  POST /api/site { type:'promoApply', code, pkg?, period? } + Bearer
 *     - mã giảm %: chỉ kiểm tra, trả mức giảm (lượt dùng được tính khi đơn nâng hạng được duyệt)
 *     - mã cấp quyền: cấp ngay (Level / gói Lưu trữ / key từ Kho key cấp), tính một lượt
 *  GET/POST /api/admin/promo-codes (quyền "Gói, bảng giá, khuyến mãi"; xoá cần quyền Xoá)
 *
 *  Giảm % không cộng dồn với khuyến mãi ra mắt: lấy mức giảm cao hơn.
 */
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { verifyUserToken, requireAdminDb, sendApiError } from "../../api/_utils.js";
import { isPromoActive, discounted, endOfDayVN } from "../../src/services/appSettings.js";
import { notify, tgEsc, APP_URL } from "../notify/telegram.js";
import { pickFreeSupportKey, notifySupportStock, SUPPORT_KEYS } from "../supportKeys/supportKeys.js";

export const PROMO_COL = "promoCodes";
export type PromoKind = "percent" | "grant";
export type GrantType = "level" | "storage" | "keysupport";
export const PROMO_PKGS = ["level2", "level3", "level4", "storage", "keysupport"] as const;
const PKG_NAME: Record<string, string> = { level2: "Level 2", level3: "Level 3", level4: "Level 4", storage: "gói Lưu trữ", keysupport: "gói Hỗ trợ lấy key" };

export const normCode = (raw: unknown) => String(raw ?? "").toUpperCase().replace(/\s+/g, "").slice(0, 30);
export const CODE_OK = /^[A-Z0-9_-]{3,24}$/;
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, max) : "");
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const int = (v: unknown, lo: number, hi: number, def: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
const toMillis = (v: any): number | null => {
  if (v == null) return null;
  if (typeof v?.toMillis === "function") return v.toMillis();
  if (typeof v === "string") { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  if (typeof v?._seconds === "number") return v._seconds * 1000;
  return null;
};
const effLevel = (u: any, now = Date.now()) => {
  const lv = Math.min(4, Math.max(1, Math.floor(Number(u?.level ?? 1)) || 1));
  if (lv <= 1) return 1;
  if (u?.levelExpiresAt) { const exp = toMillis(u.levelExpiresAt); if (exp === null || exp < now) return 1; }
  return lv;
};
const dateVN = (ms: number) => new Date(ms).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

export function normalizePromo(id: string, x: any) {
  const kind: PromoKind = x?.kind === "grant" ? "grant" : "percent";
  const grantType: GrantType = x?.grantType === "storage" ? "storage" : x?.grantType === "keysupport" ? "keysupport" : "level";
  const pkgs = Array.isArray(x?.pkgs) ? x.pkgs.map(String).filter((p: string) => (PROMO_PKGS as readonly string[]).includes(p)) : [];
  return {
    code: id, kind, label: String(x?.label || ""), enabled: x?.enabled !== false,
    endsAt: DATE_RE.test(String(x?.endsAt || "")) ? String(x.endsAt) : "",
    maxUses: int(x?.maxUses, 0, 1_000_000, 0), usedCount: int(x?.usedCount, 0, 1_000_000_000, 0),
    percent: int(x?.percent, 1, 90, 10), pkgs: pkgs.length ? pkgs : ["level2", "level3", "level4", "storage"],
    grantType, grantLevel: int(x?.grantLevel, 2, 4, 2), grantDays: int(x?.grantDays, 1, 3650, 30),
    createdBy: String(x?.createdBy || ""), createdAt: toMillis(x?.createdAt) || 0, updatedAt: toMillis(x?.updatedAt) || 0,
  };
}
export type Promo = ReturnType<typeof normalizePromo>;

/** "" = dùng được; còn lại là lý do không dùng được (người dùng đọc được) */
export function promoBlock(p: Promo, now = Date.now()): string {
  if (!p.enabled) return "Mã khuyến mại này đang tạm dừng.";
  if (p.endsAt && now > endOfDayVN(p.endsAt)) return `Mã khuyến mại đã hết hạn ngày ${p.endsAt.split("-").reverse().join("/")}.`;
  if (p.maxUses > 0 && p.usedCount >= p.maxUses) return "Mã khuyến mại đã hết lượt dùng.";
  return "";
}

/** Mô tả ngắn của một mã (quản trị, Telegram, người dùng) */
export function promoText(p: Promo) {
  if (p.kind === "percent") return `giảm ${p.percent}% (${p.pkgs.map(k => PKG_NAME[k] || k).join(", ")})`;
  if (p.grantType === "keysupport") return "cấp 1 key hỗ trợ";
  if (p.grantType === "storage") return `gói Lưu trữ ${p.grantDays} ngày`;
  return `Level ${p.grantLevel} trong ${p.grantDays} ngày`;
}

/** Mức khuyến mãi ra mắt đang áp dụng cho gói (gói Hỗ trợ lấy key không có khuyến mãi ra mắt) */
export const launchPercentFor = (cfg: any, pkg: string, now = Date.now()) => (pkg !== "keysupport" && isPromoActive(cfg, now) ? Number(cfg.launch.promo.percent) || 0 : 0);

/** Giá phải trả: giá gốc trừ mức giảm cao hơn giữa khuyến mãi ra mắt và mã khuyến mại (không cộng dồn) */
export function priceWithPromo(listAmount: number, launchPct: number, codePct: number) {
  const best = Math.max(launchPct || 0, codePct || 0);
  return { amount: discounted(listAmount, best), promo: best, codeUsed: codePct > 0 && codePct >= (launchPct || 0) };
}

/**
 * Kiểm tra mã giảm % cho một tài khoản và gói. Ném { status, error } nếu không dùng được.
 * Không tính lượt: lượt được tính khi đơn được duyệt (decideUpgrade).
 */
export async function checkPercentPromo(db: any, uid: string, raw: unknown, pkg: string): Promise<Promo> {
  const code = normCode(raw);
  if (!CODE_OK.test(code)) throw { status: 400, error: "Mã khuyến mại không đúng." };
  const ref = db.collection(PROMO_COL).doc(code);
  const [s, used] = await Promise.all([ref.get(), ref.collection("redemptions").doc(uid).get()]);
  if (!s.exists) throw { status: 404, error: "Không tìm thấy mã khuyến mại này." };
  const p = normalizePromo(code, s.data());
  if (p.kind !== "percent") throw { status: 400, error: "Mã này là mã nhận quà, bấm Áp dụng để nhận." };
  const why = promoBlock(p);
  if (why) throw { status: 409, error: why };
  if (used.exists) throw { status: 409, error: "Tài khoản của bạn đã dùng mã này." };
  if (pkg && !p.pkgs.includes(pkg)) throw { status: 400, error: `Mã chỉ áp dụng cho ${p.pkgs.map(k => PKG_NAME[k] || k).join(", ")}.` };
  return p;
}

/**
 * Trong transaction duyệt đơn: đọc mã (gọi trước mọi lệnh ghi), trả hàm ghi lượt dùng.
 * Đơn đã được giữ giá theo mã từ lúc tạo, nên vẫn tính lượt dù mã vừa hết hạn / hết lượt (người dùng đã chuyển đúng số tiền).
 */
export async function readPromoForApproval(tx: any, db: any, code: string, uid: string) {
  if (!code || !CODE_OK.test(code)) return null;
  const ref = db.collection(PROMO_COL).doc(code);
  const s = await tx.get(ref);
  if (!s.exists) return null;
  const redRef = ref.collection("redemptions").doc(uid);
  const red = await tx.get(redRef);
  return {
    write: (extra: Record<string, unknown>) => {
      if (red.exists) return; // cùng tài khoản đã được tính lượt cho mã này
      tx.update(ref, { usedCount: FieldValue.increment(1), lastUsedAt: FieldValue.serverTimestamp() });
      tx.set(redRef, { uid, at: FieldValue.serverTimestamp(), ...extra });
    },
  };
}

/* ------------------------------ Người dùng nhập mã ------------------------------ */
export async function promoApplyHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    const code = normCode(req.body?.code);
    const pkg = String(req.body?.pkg || "");
    if (!CODE_OK.test(code)) return res.status(400).json({ error: "Mã khuyến mại không đúng." });
    const db = requireAdminDb();
    const ref = db.collection(PROMO_COL).doc(code);
    const first = await ref.get();
    if (!first.exists) return res.status(404).json({ error: "Không tìm thấy mã khuyến mại này." });
    const p0 = normalizePromo(code, first.data());

    if (p0.kind === "percent") {
      const p = await checkPercentPromo(db, uid, code, PROMO_PKGS.includes(pkg as any) ? pkg : "");
      return res.status(200).json({ kind: "percent", code, percent: p.percent, pkgs: p.pkgs, label: p.label, endsAt: p.endsAt });
    }

    // Mã cấp quyền: cấp ngay, tính lượt trong cùng transaction (không vượt số lượt)
    const userRef = db.collection("users").doc(uid);
    const redRef = ref.collection("redemptions").doc(uid);
    const out = await db.runTransaction(async (tx: any) => {
      const [ps, us, rs] = await Promise.all([tx.get(ref), tx.get(userRef), tx.get(redRef)]);
      if (!ps.exists) throw { status: 404, error: "Không tìm thấy mã khuyến mại này." };
      const p = normalizePromo(code, ps.data());
      const why = promoBlock(p);
      if (why) throw { status: 409, error: why };
      if (rs.exists) throw { status: 409, error: "Tài khoản của bạn đã dùng mã này." };
      if (!us.exists) throw { status: 400, error: "Chưa có hồ sơ tài khoản. Tải lại trang rồi thử lại." };
      const u = us.data() || {};
      if (u.isBlocked === true) throw { status: 403, error: "Tài khoản đang bị khoá." };
      if (u.role === "admin" || u.role === "deputy") throw { status: 400, error: "Tài khoản quản trị đã có đủ quyền, không cần dùng mã." };
      const now = Date.now();
      let patch: any = null, hist: any, summary = "", title = "", body = "";
      let keyDoc: any = null;
      if (p.grantType === "keysupport") {
        const mine = await tx.get(db.collection(SUPPORT_KEYS).where("assignedUid", "==", uid));
        if (mine.docs.some((d: any) => d.data()?.status === "assigned")) throw { status: 409, error: "Tài khoản của bạn đã có key hỗ trợ." };
        keyDoc = await pickFreeSupportKey(tx, db);
        if (!keyDoc) throw { status: 409, code: "nokey", error: "Hiện chưa còn key để cấp. Bạn thử lại sau hoặc liên hệ quản trị viên." };
        summary = `Cấp 1 key hỗ trợ (mã khuyến mại ${code})`;
        hist = { type: "keysupport", supportKeyId: keyDoc.id };
        title = "Đã cấp key hỗ trợ";
        body = "Mã khuyến mại đã được áp dụng: key hỗ trợ có trong Kho API Key với tên Key hỗ trợ, bạn không cần dán key. Nếu chưa thấy, tải lại trang.";
      } else if (p.grantType === "storage") {
        if (u.cloudStorageEnabled && !u.cloudStorageExpiresAt) throw { status: 409, error: "Tài khoản đang có gói Lưu trữ vĩnh viễn." };
        const exp = u.cloudStorageEnabled ? toMillis(u.cloudStorageExpiresAt) : null;
        const until = Timestamp.fromMillis((exp && exp > now ? exp : now) + p.grantDays * 86_400_000);
        patch = { cloudStorageEnabled: true, cloudStorageExpiresAt: until, updatedAt: FieldValue.serverTimestamp() };
        summary = `Gói Lưu trữ · cộng ${p.grantDays} ngày → hết hạn ${dateVN(until.toMillis())} (mã khuyến mại ${code})`;
        hist = { type: "storage", to: true, expiresAt: until, days: p.grantDays };
        title = "Mã khuyến mại đã áp dụng";
        body = `Gói Lưu trữ bản dịch online đã được kích hoạt đến hết ngày ${dateVN(until.toMillis())}.`;
      } else {
        const target = p.grantLevel;
        const cur = effLevel(u, now);
        if (cur > target) throw { status: 409, error: `Tài khoản đang dùng Level ${cur}, cao hơn Level ${target} của mã này.` };
        if (cur === target && !u.levelExpiresAt) throw { status: 409, error: `Tài khoản đang dùng Level ${target} vĩnh viễn.` };
        const exp = toMillis(u.levelExpiresAt);
        const until = Timestamp.fromMillis((cur === target && exp && exp > now ? exp : now) + p.grantDays * 86_400_000);
        patch = { level: target, levelExpiresAt: until, updatedAt: FieldValue.serverTimestamp() };
        summary = `${cur !== target ? `Level ${cur} → ${target}` : `Level ${target}`} · cộng ${p.grantDays} ngày → hết hạn ${dateVN(until.toMillis())} (mã khuyến mại ${code})`;
        hist = { type: "level", from: cur, to: target, expiresAt: until, days: p.grantDays };
        title = "Mã khuyến mại đã áp dụng";
        body = `Tài khoản của bạn được nâng lên Level ${target} đến hết ngày ${dateVN(until.toMillis())}. Level mới áp dụng ngay; nếu chưa thấy, tải lại trang.`;
      }
      if (patch) tx.update(userRef, patch);
      if (keyDoc) tx.update(keyDoc.ref, { status: "assigned", assignedUid: uid, assignedEmail: String(u.email || decoded.email || ""), assignedAt: FieldValue.serverTimestamp(), assignedVia: `promo:${code}` });
      tx.create(userRef.collection("history").doc(), { ...hist, summary, by: "promo", byEmail: `Mã khuyến mại ${code}`, at: FieldValue.serverTimestamp() });
      tx.create(userRef.collection("notifications").doc(), { kind: "upgrade", status: "approved", title, body: body.slice(0, 600), read: false, createdAt: FieldValue.serverTimestamp() });
      tx.update(ref, { usedCount: FieldValue.increment(1), lastUsedAt: FieldValue.serverTimestamp() });
      tx.set(redRef, { uid, email: String(u.email || decoded.email || "").toLowerCase(), at: FieldValue.serverTimestamp(), summary });
      return { summary, email: String(u.email || decoded.email || ""), p, title, body };
    }).catch(async (e: any) => { if (e?.code === "nokey") await notifySupportStock(db); throw e; });

    if (out.p.grantType === "keysupport") await notifySupportStock(db);
    const left = out.p.maxUses > 0 ? ` · còn ${Math.max(0, out.p.maxUses - out.p.usedCount - 1)}/${out.p.maxUses} lượt` : "";
    await notify(db, "promo", `🎟️ <b>Dùng mã khuyến mại ${tgEsc(code)}</b>\n${tgEsc(out.email)}\n${tgEsc(out.summary)}${left}`,
      [{ text: "Mở Mã khuyến mại", url: `${APP_URL}/app/?admin=launch` }]);
    return res.status(200).json({ kind: "grant", code, granted: true, title: out.title, message: out.body });
  } catch (err: any) { return sendApiError(res, err); }
}

/* ------------------------------ Quản trị ------------------------------ */
export default async function promoCodesAdminHandler(req: any, res: any) {
  try {
    const db = requireAdminDb();
    const col = db.collection(PROMO_COL);
    const by = String(req.staff?.user?.email || "");
    if (String(req.method || "GET").toUpperCase() === "GET") {
      const snap = await col.get();
      const items = snap.docs.map((d: any) => normalizePromo(d.id, d.data())).sort((a: Promo, b: Promo) => b.createdAt - a.createdAt);
      return res.status(200).json({ items: items.map((p: Promo) => ({ ...p, block: promoBlock(p), text: promoText(p) })) });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = req.body || {};
    const action = String(b.action || "");
    const code = normCode(b.code);
    if (!CODE_OK.test(code)) return res.status(400).json({ error: "Mã gồm 3–24 ký tự: chữ không dấu, số, gạch ngang hoặc gạch dưới." });
    const ref = col.doc(code);

    const readFields = (cur?: Promo) => {
      const kind: PromoKind = (cur?.kind || (b.kind === "grant" ? "grant" : "percent")) as PromoKind;
      const endsAt = String(b.endsAt ?? cur?.endsAt ?? "");
      if (endsAt && !DATE_RE.test(endsAt)) throw { status: 400, error: "Ngày kết thúc không hợp lệ." };
      const f: any = {
        kind, label: clean(b.label ?? cur?.label ?? "", 60), enabled: b.enabled === undefined ? (cur ? cur.enabled : true) : b.enabled === true,
        endsAt, maxUses: int(b.maxUses ?? cur?.maxUses, 0, 1_000_000, 0),
      };
      if (kind === "percent") {
        const pct = Math.floor(Number(b.percent ?? cur?.percent));
        if (!(pct >= 1 && pct <= 90)) throw { status: 400, error: "Mức giảm từ 1% đến 90%." };
        const pkgs = Array.isArray(b.pkgs) ? b.pkgs.map(String).filter((p: string) => (PROMO_PKGS as readonly string[]).includes(p)) : cur?.pkgs || [];
        if (!pkgs.length) throw { status: 400, error: "Chọn ít nhất một gói được giảm." };
        f.percent = pct; f.pkgs = [...new Set(pkgs)];
      } else {
        const gt = String(b.grantType ?? cur?.grantType ?? "level");
        f.grantType = gt === "storage" ? "storage" : gt === "keysupport" ? "keysupport" : "level";
        if (f.grantType === "level") f.grantLevel = int(b.grantLevel ?? cur?.grantLevel, 2, 4, 2);
        if (f.grantType !== "keysupport") {
          const days = Math.floor(Number(b.grantDays ?? cur?.grantDays));
          if (!(days >= 1 && days <= 3650)) throw { status: 400, error: "Số ngày được cấp từ 1 đến 3650." };
          f.grantDays = days;
        }
      }
      return f;
    };

    if (action === "create") {
      const s = await ref.get();
      if (s.exists) return res.status(409).json({ error: "Mã này đã có. Đặt mã khác hoặc sửa mã cũ." });
      const f = readFields();
      await ref.create({ ...f, code, usedCount: 0, createdBy: by, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      const p = normalizePromo(code, f);
      req.auditSummary = `Tạo mã khuyến mại ${code}: ${promoText(p)}${p.maxUses ? `, ${p.maxUses} lượt` : ", không giới hạn lượt"}${p.endsAt ? `, đến ${p.endsAt}` : ""}`;
      return res.status(200).json({ ok: true });
    }
    const s = await ref.get();
    if (!s.exists) return res.status(404).json({ error: "Mã không còn tồn tại." });
    const cur = normalizePromo(code, s.data());
    if (action === "update") {
      const f = readFields(cur);
      await ref.update({ ...f, updatedBy: by, updatedAt: FieldValue.serverTimestamp() });
      req.auditSummary = `Sửa mã khuyến mại ${code}: ${promoText(normalizePromo(code, { ...s.data(), ...f }))}${f.enabled ? "" : " (tạm dừng)"}`;
      return res.status(200).json({ ok: true });
    }
    if (action === "toggle") {
      const on = b.enabled === true;
      await ref.update({ enabled: on, updatedBy: by, updatedAt: FieldValue.serverTimestamp() });
      req.auditSummary = `${on ? "Bật" : "Tạm dừng"} mã khuyến mại ${code}`;
      return res.status(200).json({ ok: true });
    }
    if (action === "uses") {
      const r = await ref.collection("redemptions").orderBy("at", "desc").limit(100).get().catch(() => ref.collection("redemptions").limit(100).get());
      return res.status(200).json({ uses: r.docs.map((d: any) => { const x = d.data() || {}; return { uid: d.id, email: String(x.email || ""), at: toMillis(x.at) || 0, summary: String(x.summary || ""), requestId: String(x.requestId || "") }; }) });
    }
    if (action === "delete") {
      if (cur.usedCount > 0) return res.status(409).json({ error: "Mã đã có người dùng nên chỉ tạm dừng được, không xoá để giữ lịch sử." });
      await ref.delete();
      req.auditSummary = `Xoá mã khuyến mại ${code} (chưa ai dùng)`;
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) { return sendApiError(res, err); }
}
