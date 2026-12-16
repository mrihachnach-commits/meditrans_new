import { redactKeys } from "../../src/utils/redactKeys.js";
import { getAuth } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import { firebaseConfig, getAdminApp, CustomRequest } from "../firebaseAdmin.js";
import { checkAdmin, sendApiError, requireAdminDb, isFirebaseQuotaError, reportServerError, isPrimaryAdminToken } from "../../api/_utils.js";
import { callTranslationServer, purgeTranslationStore } from "../../api/_translationApi.js";

/**
 * Kiểm tra hệ thống — chỉ Quản trị viên (Level 5).
 *
 * GET                → thông tin cơ bản (như trước)
 * GET ?full=1        → Firebase (Admin SDK, Firestore: lỗi / hết hạn mức, Auth), MySQL (kết nối, khoá bí mật, bảng, dữ liệu lệch,
 *                      nhật ký lỗi), đối chiếu chủ dữ liệu MySQL với tài khoản Firebase (dữ liệu "mồ côi" chưa xoá)
 * POST { action: 'fix', what }          → sửa dữ liệu lệch an toàn trên MySQL (xem hosting-api/lib/health.php)
 * POST { action: 'purgeOrphan', uid }   → xoá dữ liệu MySQL của tài khoản KHÔNG còn trên Firebase
 */
const FIX_WHATS = ["docsMissingFolder", "foldersMissingParent", "sharesWithoutDoc", "translationsWithoutDoc", "invalidLayout", "clearErrors", "clearCaches"];
const UID_RE = /^[A-Za-z0-9_-]{1,128}$/;

type Probe = { ok: boolean; ms: number; kind?: string; error?: string };
const classify = (e: any): string => {
  if (isFirebaseQuotaError(e)) return "quota";
  const code = e?.code ?? e?.errorInfo?.code;
  if (code === 7 || code === "permission-denied") return "permission";
  if (code === 14 || code === "unavailable" || code === 4 || code === "deadline-exceeded") return "unavailable";
  if (code === 16 || code === "unauthenticated") return "auth";
  return "error";
};
const KIND_TEXT: Record<string, string> = {
  quota: "Firestore đã HẾT HẠN MỨC miễn phí hôm nay (đặt lại khoảng 14–15 giờ chiều giờ Việt Nam)",
  permission: "Firestore từ chối quyền (kiểm tra Service Account / rules)",
  unavailable: "Firestore tạm thời không phản hồi",
  auth: "Service Account không hợp lệ (FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY)",
  error: "Lỗi không xác định",
};
async function probe(fn: () => Promise<unknown>): Promise<Probe> {
  const t0 = Date.now();
  try { await fn(); return { ok: true, ms: Date.now() - t0 }; }
  catch (e: any) {
    const kind = classify(e);
    return { ok: false, ms: Date.now() - t0, kind, error: `${KIND_TEXT[kind]}${kind === "error" ? `: ${String(e?.message || e).slice(0, 200)}` : ""}` };
  }
}

function mysqlProblem(r: { status: number; data: any; error?: string }): string {
  if (r.status === 0) return `Không kết nối được hosting (${r.error || "hết thời gian chờ"}). Kiểm tra tên miền api, SSL, hosting còn hoạt động.`;
  if (r.status === 403 && r.data?.error) return `Hosting báo "${r.data.error}": khoá TRANSLATION_API_SERVER_SECRET (hoặc TRANSLATION_API_PURGE_SECRET nếu chưa tách khoá) trên Vercel KHÔNG TRÙNG server_secret/purge_secret trong cấu hình hosting.`;
  if (r.status === 403 || r.status === 406 || r.status === 429) return `Bị chặn (HTTP ${r.status}) trước khi tới API: tường lửa hosting / OneShield đang chặn máy chủ Vercel.`;
  if (r.status === 400 && /Thao tác không hợp lệ/.test(String(r.data?.error || ""))) return "API trên hosting là bản cũ: tải lên index.php và lib/health.php bản mới.";
  if (r.status >= 500) return `API trên hosting lỗi ${r.status}: ${r.data?.error || ""}. Xem tệp error_log trên hosting (thường do sai mật khẩu database hoặc chưa nhập schema.sql).`;
  return `HTTP ${r.status}: ${r.data?.error || r.data?.nonJson || ""}`;
}

export default async function handler(req: CustomRequest, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  try {
    const caller: any = await checkAdmin(req);

    if (req.method === "POST") {
      const body = (req.body && typeof req.body === "object") ? req.body : {};
      if (body.action === "fix") {
        if (!FIX_WHATS.includes(String(body.what))) return res.status(400).json({ error: "Mục sửa không hợp lệ." });
        const r = await callTranslationServer("site.fix", { what: body.what });
        if (!r.ok) return res.status(502).json({ error: mysqlProblem(r) });
        return res.status(200).json({ fixed: r.data?.fixed ?? 0 });
      }
      // v12.20: xoá toàn bộ nhật ký (có thể chứa key do nhà cung cấp AI trả về) — chỉ quản trị viên chính
      if (body.action === "purgeLogs") {
        if (!isPrimaryAdminToken(caller)) return res.status(403).json({ error: "Chỉ quản trị viên chính xoá được toàn bộ nhật ký." });
        const allowed = ["errors", "adminLogs", "translationErrors", "docActivity"];
        const targets: string[] = Array.isArray(body.targets) ? body.targets.filter((t: any) => allowed.includes(t)) : allowed;
        const db = requireAdminDb();
        const out: Record<string, number | string> = {};
        const wipe = async (col: string) => {
          let n = 0;
          for (let guard = 0; guard < 200; guard++) {
            const snap = await db.collection(col).limit(400).get();
            if (snap.empty) break;
            const b = db.batch();
            snap.docs.forEach((d: any) => b.delete(d.ref));
            await b.commit();
            n += snap.size;
            if (snap.size < 400) break;
          }
          return n;
        };
        for (const t of targets) {
          try {
            if (t === "errors") {
              const r = await callTranslationServer("site.fix", { what: "clearErrors" });
              out[t] = r.ok ? Number(r.data?.fixed ?? 0) : mysqlProblem(r);
            } else out[t] = await wipe(t);
          } catch (e: any) { out[t] = "lỗi: " + redactKeys(e?.message || e).slice(0, 120); }
        }
        (req as any).auditSummary = `Xoá toàn bộ nhật ký: ${Object.entries(out).map(([k, v]) => `${k} ${v}`).join(", ")}`;
        return res.status(200).json({ success: true, result: out });
      }
      if (body.action === "purgeOrphan") {
        const uid = String(body.uid || "");
        if (!UID_RE.test(uid)) return res.status(400).json({ error: "Mã tài khoản không hợp lệ." });
        const app = getAdminApp();
        if (!app) return res.status(503).json({ error: "Máy chủ chưa cấu hình Firebase Admin (FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY)." });
        try {
          await getAuth(app).getUser(uid);
          return res.status(409).json({ error: "Tài khoản này vẫn còn trên Firebase — không xoá dữ liệu." });
        } catch (e: any) {
          if (e?.code !== "auth/user-not-found") return res.status(502).json({ error: "Không kiểm tra được tài khoản trên Firebase, thử lại sau." });
        }
        const out = await purgeTranslationStore({ action: "purgeUser", uid });
        if (out !== "ok") return res.status(502).json({ error: "Không xoá được dữ liệu trên MySQL." });
        try { await requireAdminDb().collection("adminLogs").add({ action: "purge-orphan-mysql", targetUid: uid, by: caller?.uid || "", at: FieldValue.serverTimestamp() }); } catch { /* hết hạn mức: bỏ qua */ }
        return res.status(200).json({ success: true });
      }
      return res.status(400).json({ error: "Thao tác không hợp lệ." });
    }

    if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

    const results: any = {
      projectId: firebaseConfig.projectId,
      databaseId: firebaseConfig.firestoreDatabaseId,
      configLoaded: !firebaseConfig.error,
      adminSdk: { status: "unknown" },
      env: {
        VERCEL: process.env.VERCEL || "0",
        HAS_ADMIN_KEYS: !!(process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY),
        HAS_MYSQL_URL: /^https:\/\//.test(String(process.env.TRANSLATION_API_URL || process.env.VITE_TRANSLATION_API_URL || "")),
        MYSQL_SECRET_OK: String(process.env.TRANSLATION_API_PURGE_SECRET || "").trim().length >= 32,
        MYSQL_SERVER_SECRET_SPLIT: String(process.env.TRANSLATION_API_SERVER_SECRET || "").trim().length >= 32,
        HAS_DEPLOY_HOOK: /^https:\/\/api\.vercel\.com\//.test(String(process.env.VERCEL_DEPLOY_HOOK_URL || "")),
      },
    };
    let adminApp: any = null;
    try {
      adminApp = getAdminApp();
      results.adminSdk.status = adminApp ? "ok" : "error";
    } catch (e: any) {
      results.adminSdk.status = "error";
      console.error("[diagnostics] Admin SDK error:", e?.message);
    }
    if (String(req.query?.full || "") !== "1") return res.status(200).json(results);

    // ---- Firebase ----
    const fb: any = {};
    if (adminApp && results.env.HAS_ADMIN_KEYS) {
      const db = requireAdminDb();
      // Đọc thử 1 tài liệu (tốn 1 lượt đọc) — phát hiện hết hạn mức / lỗi quyền
      fb.firestoreRead = await probe(() => db.collection("users").select().limit(1).get());
      fb.auth = await probe(() => getAuth(adminApp).listUsers(1));
      if (fb.firestoreRead.kind === "quota") void reportServerError({ kind: "quota", code: "8", message: "Kiểm tra hệ thống: Firestore hết hạn mức", path: "diagnostics" });
    } else {
      fb.firestoreRead = { ok: false, ms: 0, kind: "auth", error: "Chưa cấu hình Service Account (FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY) trên Vercel" };
      fb.auth = fb.firestoreRead;
    }
    results.firebase = fb;

    // ---- MySQL ----
    const r = await callTranslationServer("site.diag");
    const my: any = { configured: r.configured, ok: r.ok, ms: r.ms };
    if (!r.configured) my.error = "Chưa bật MySQL: thiếu VITE_TRANSLATION_API_URL hoặc TRANSLATION_API_PURGE_SECRET (≥ 32 ký tự) trên Vercel.";
    else if (!r.ok) my.error = mysqlProblem(r);
    else {
      my.diag = r.data;
      // v12.20: nhật ký lỗi cũ có thể chứa key do nhà cung cấp AI trả về → luôn che trước khi gửi về trình duyệt
      if (Array.isArray(my.diag?.recentErrors)) my.diag.recentErrors = my.diag.recentErrors.map((e: any) => ({ ...e, message: redactKeys(e?.message), path: redactKeys(e?.path) }));
    }
    results.mysql = my;

    // ---- Đồng bộ: dữ liệu MySQL của tài khoản đã bị xoá trên Firebase ----
    const sync: any = { checked: 0, orphans: [] as Array<{ uid: string; rows: number }> };
    const owners: Array<{ uid: string; rows: number }> = Array.isArray(my.diag?.owners) ? my.diag.owners : [];
    sync.total = owners.length;
    if (owners.length && adminApp && results.env.HAS_ADMIN_KEYS) {
      try {
        const auth = getAuth(adminApp);
        for (let i = 0; i < owners.length && i < 20000; i += 100) { // v11.20: tới 20.000 tài khoản (trước 2.000)
          const chunk = owners.slice(i, i + 100).filter((o) => UID_RE.test(o.uid));
          const got = await auth.getUsers(chunk.map((o) => ({ uid: o.uid })));
          const missing = new Set(got.notFound.map((x: any) => x.uid));
          for (const o of chunk) if (missing.has(o.uid)) sync.orphans.push(o);
          sync.checked += chunk.length;
        }
      } catch (e: any) {
        sync.error = "Không đối chiếu được với Firebase Auth: " + String(e?.message || e).slice(0, 200);
      }
    }
    results.sync = sync;
    return res.status(200).json(results);
  } catch (err: any) {
    return sendApiError(res, err, "Diagnostics failed");
  }
}
