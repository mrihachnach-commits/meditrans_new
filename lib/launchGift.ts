import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { verifyUserToken, requireAdminDb, isPrimaryAdminToken, sendApiError } from "../api/_utils.js";
import { normalizeAppSettings, isDemoActive } from "../src/services/appSettings.js";

/**
 * v11.21: ưu đãi giai đoạn chạy thử (demo).
 * POST /api/site { type: 'launchGift' } + Authorization: Bearer <Firebase ID token>
 *
 * Khi Quản trị bật "Chạy thử", mỗi tài khoản thường (không bị khoá) đăng nhập trong thời gian này
 * được cấp Level giftLevel trong giftDays ngày — MỘT LẦN (đánh dấu launchGiftAt).
 * Tắt chạy thử thì không cấp thêm, nhưng tài khoản đã nhận vẫn giữ ưu đãi tới hết hạn.
 * Tài khoản đang có Level bằng/cao hơn mức tặng (còn hạn) thì chỉ đánh dấu, không đổi gì.
 * Ghi bằng Admin SDK (người dùng không tự sửa được Level của mình theo quy tắc Firestore).
 */
const toMillis = (v: any): number | null => {
  if (v == null) return null;
  if (typeof v?.toMillis === "function") return v.toMillis();
  if (typeof v === "string") { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  if (typeof v?._seconds === "number") return v._seconds * 1000;
  if (typeof v?.seconds === "number") return v.seconds * 1000;
  return null;
};

export async function launchGiftHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    if (!uid) return res.status(401).json({ error: "Chưa đăng nhập." });
    if (isPrimaryAdminToken(decoded)) return res.status(200).json({ granted: false, reason: "staff" });

    const db = requireAdminDb();
    const cfgSnap = await db.collection("appConfig").doc("settings").get();
    const cfg = normalizeAppSettings(cfgSnap.exists ? cfgSnap.data() : null);
    const { giftLevel, giftDays } = cfg.launch.demo;
    if (!isDemoActive(cfg) || giftDays <= 0) return res.status(200).json({ granted: false, reason: "inactive" });

    const userRef = db.collection("users").doc(uid);
    const result = await db.runTransaction(async (tx: any) => {
      const snap = await tx.get(userRef);
      if (!snap.exists) return { granted: false, reason: "noprofile" };
      const u = snap.data() || {};
      if (u.launchGiftAt) return { granted: false, reason: "claimed" };
      if (u.role === "admin" || u.role === "deputy") return { granted: false, reason: "staff" };
      if (u.isBlocked === true) return { granted: false, reason: "blocked" };

      const now = Date.now();
      const rawLevel = Math.min(4, Math.max(1, Math.floor(Number(u.level ?? 1)) || 1));
      const exp = toMillis(u.levelExpiresAt);
      const effective = rawLevel > 1 && exp !== null && exp < now ? 1 : rawLevel;

      if (effective >= giftLevel) {
        tx.update(userRef, { launchGiftAt: FieldValue.serverTimestamp(), launchGiftLevel: 0 });
        return { granted: false, reason: "already" };
      }

      const until = new Date(now + giftDays * 86_400_000);
      const untilTs = Timestamp.fromDate(until);
      tx.update(userRef, {
        level: giftLevel,
        levelExpiresAt: untilTs,
        launchGiftAt: FieldValue.serverTimestamp(),
        launchGiftLevel: giftLevel,
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.create(userRef.collection("history").doc(), {
        type: "launch",
        summary: `Ưu đãi chạy thử: Level ${effective} → ${giftLevel} trong ${giftDays} ngày (đến ${until.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })})`,
        by: "system",
        byEmail: "Hệ thống (chạy thử)",
        at: FieldValue.serverTimestamp(),
        from: effective,
        to: giftLevel,
        expiresAt: untilTs,
        days: giftDays,
      });
      tx.create(userRef.collection("notifications").doc(), {
        kind: "account", status: "up", title: `Bạn được tặng Level ${giftLevel} trong ${giftDays} ngày`,
        body: `Cảm ơn bạn dùng thử MedTran. Tài khoản được tặng Level ${giftLevel} đến hết ngày ${until.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}. MedTran sẽ nhắc bạn trước khi hết hạn.`,
        read: false, createdAt: FieldValue.serverTimestamp(),
      });
      return { granted: true, level: giftLevel, days: giftDays, until: until.toISOString() };
    });
    return res.status(200).json(result);
  } catch (err: any) {
    return sendApiError(res, err);
  }
}
