import { FieldValue } from "firebase-admin/firestore";
import { verifyUserToken, requireAdminDb, checkStaff, sendApiError } from "../../api/_utils.js";
import { notifyPhotos, notify, tgEsc, APP_URL } from "../notify/telegram.js";

/**
 * v12.18: Báo lỗi trang.
 *  POST /api/site { type: 'pagereport', ... } (người dùng đã đăng nhập) → lưu pageReports/{id} + pageReportImages/{id}_orig|_trans
 *     và gửi Telegram (album 2 ảnh) cho quản trị. Giới hạn 30 báo lỗi / người / ngày.
 *  GET  /api/admin/page-reports            (Level 5+) → danh sách (không kèm ảnh)
 *  GET  /api/admin/page-reports?img=<id>_orig|_trans → { data: "data:image/jpeg;base64,..." }
 *  POST /api/admin/page-reports { op: 'status', ids, status } | { op: 'delete', ids }
 */
const MAX_IMG = 700_000;
const DAILY_LIMIT = 30;
const ISSUE_LABEL: Record<string, string> = {
  meaning: "Dịch sai nghĩa", missing: "Thiếu / sót chữ", layout: "Vỡ bố cục", term: "Sai thuật ngữ", table: "Bảng / hình lỗi", other: "Khác",
};
const MODE_LABEL: Record<string, string> = { translation: "Dịch thường", layout: "Giữ định dạng", summary: "Tóm tắt" };
const str = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, max);
const vnDay = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const okImg = (v: unknown) => typeof v === "string" && v.startsWith("data:image/jpeg;base64,") && v.length <= MAX_IMG && /^[A-Za-z0-9+/=]+$/.test(v.slice(23));

export async function pageReportSubmitHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    if (!uid) throw { status: 401, error: "Hãy đăng nhập để gửi báo lỗi." };
    const b = req.body || {};
    const page = Math.floor(Number(b.page));
    if (!(page >= 1 && page <= 100000)) throw { status: 400, error: "Số trang không hợp lệ." };
    const mode = MODE_LABEL[String(b.mode)] ? String(b.mode) : "translation";
    const issues = (Array.isArray(b.issues) ? b.issues : []).map(String).filter((x: string) => ISSUE_LABEL[x]).slice(0, 6);
    const note = str(b.note, 1000).trim();
    if (!issues.length && !note) throw { status: 400, error: "Hãy chọn loại lỗi hoặc mô tả ngắn." };
    const orig = okImg(b.orig) ? String(b.orig) : "";
    const trans = okImg(b.trans) ? String(b.trans) : "";
    if (!orig && !trans) throw { status: 400, error: "Không có ảnh trang (ảnh quá lớn hoặc không chụp được)." };

    const db = requireAdminDb();
    // giới hạn mỗi người mỗi ngày (chống gửi tràn)
    const qRef = db.collection("pageReportQuota").doc(`${uid}_${vnDay()}`);
    await db.runTransaction(async (tx: any) => {
      const q = await tx.get(qRef);
      const n = q.exists ? Number(q.data()?.n) || 0 : 0;
      if (n >= DAILY_LIMIT) throw { status: 429, error: `Mỗi ngày gửi tối đa ${DAILY_LIMIT} báo lỗi trang. Cảm ơn bạn!` };
      tx.set(qRef, { n: n + 1, uid, day: vnDay() }, { merge: true });
    });

    const ref = db.collection("pageReports").doc();
    const meta = {
      uid, email: str(decoded?.email, 200), name: str(decoded?.name, 120),
      page, totalPages: Math.max(0, Math.floor(Number(b.totalPages) || 0)), mode, issues, note,
      docName: str(b.docName, 200), engine: str(b.engine, 60), level: Math.max(0, Math.min(9, Math.floor(Number(b.level) || 0))),
      origText: str(b.origText, 8000), transText: str(b.transText, 12000),
      hasOrig: !!orig, hasTrans: !!trans,
      ver: str(b.ver, 20), dev: ["phone", "tablet", "pc"].includes(String(b.dev)) ? String(b.dev) : "pc", ua: str(b.ua, 200),
      status: "new", createdAt: FieldValue.serverTimestamp(),
    };
    const batch = db.batch();
    batch.set(ref, meta);
    if (orig) batch.set(db.collection("pageReportImages").doc(`${ref.id}_orig`), { data: orig, reportId: ref.id });
    if (trans) batch.set(db.collection("pageReportImages").doc(`${ref.id}_trans`), { data: trans, reportId: ref.id });
    await batch.commit();

    // Telegram: album ảnh gốc + bản dịch
    const caption = [
      `🚩 <b>Báo lỗi trang ${page}</b> · ${tgEsc(MODE_LABEL[mode])}`,
      `📄 ${tgEsc(meta.docName || "Tài liệu")}`,
      `👤 ${tgEsc(meta.name || meta.email)} (L${meta.level || "?"})`,
      issues.length ? `⚠️ ${issues.map(i => tgEsc(ISSUE_LABEL[i])).join(", ")}` : "",
      note ? `📝 ${tgEsc(note.slice(0, 300))}` : "",
    ].filter(Boolean).join("\n");
    const photos = [orig, trans].filter(Boolean).map(d => Buffer.from(d.slice(23), "base64"));
    const sent = await notifyPhotos(db, "pagereport", photos, caption);
    if (!sent) await notify(db, "pagereport", caption, [{ text: "Mở Quản trị", url: `${APP_URL}/app/` }]);
    return res.status(200).json({ ok: true, id: ref.id });
  } catch (err: any) { return sendApiError(res, err); }
}

export default async function pageReportsAdminHandler(req: any, res: any) {
  try {
    const who: any = await checkStaff(req);
    if ((who?.level || 0) < 5) throw { status: 403, error: "Chỉ quản trị viên (Level 5) xem được báo lỗi trang." };
    const db = requireAdminDb();
    if (req.method === "GET") {
      const img = String(req.query?.img || "");
      if (img) {
        if (!/^[A-Za-z0-9]{10,40}_(orig|trans)$/.test(img)) throw { status: 400, error: "Mã ảnh không hợp lệ." };
        const d = await db.collection("pageReportImages").doc(img).get();
        return res.status(200).json({ ok: true, data: d.exists ? d.data()?.data || "" : "" });
      }
      const snap = await db.collection("pageReports").orderBy("createdAt", "desc").limit(300).get();
      const reports = snap.docs.map((d: any) => {
        const x = d.data() || {};
        return { id: d.id, ...x, createdAt: x.createdAt?.toMillis ? x.createdAt.toMillis() : null };
      });
      return res.status(200).json({ ok: true, reports });
    }
    if (req.method === "POST") {
      const b = req.body || {};
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((x: string) => /^[A-Za-z0-9]{10,40}$/.test(x)).slice(0, 300);
      if (!ids.length) throw { status: 400, error: "Chưa chọn báo lỗi nào." };
      if (b.op === "status") {
        const status = ["new", "seen", "fixed"].includes(String(b.status)) ? String(b.status) : "seen";
        const batch = db.batch();
        ids.forEach((id: string) => batch.set(db.collection("pageReports").doc(id), { status, updatedAt: FieldValue.serverTimestamp() }, { merge: true }));
        await batch.commit();
        return res.status(200).json({ ok: true, updated: ids.length });
      }
      if (b.op === "delete") {
        const batch = db.batch();
        ids.forEach((id: string) => {
          batch.delete(db.collection("pageReports").doc(id));
          batch.delete(db.collection("pageReportImages").doc(`${id}_orig`));
          batch.delete(db.collection("pageReportImages").doc(`${id}_trans`));
        });
        await batch.commit();
        return res.status(200).json({ ok: true, deleted: ids.length });
      }
      throw { status: 400, error: "Thao tác không hợp lệ." };
    }
    return res.status(405).json({ error: "Method not allowed" });
  } catch (err: any) { return sendApiError(res, err); }
}
