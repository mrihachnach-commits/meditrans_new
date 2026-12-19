import { getAuth } from "firebase-admin/auth";
import { firebaseConfig, getAdminApp, getAdminFirestore } from "../../lib/firebaseAdmin.js";
import { accessibleKeys } from "../../lib/systemKeys/access.js";
import { mySupportKeys } from "../../lib/supportKeys/supportKeys.js";
import { getEffectiveUserLevel } from "../../src/types.js";
import { isPrimaryAdminToken } from "../_utils.js";
import { memo } from "../../lib/cache/memo.js";
import { activeSystemKeys } from "../../lib/systemKeys/activeKeys.js";
import { trialConfigFrom, trialKeys, hasOwnKey, readTrialUsage } from "../../lib/trial/trial.js";

/**
 * Trạng thái kho key hệ thống (Đa nhà cung cấp: ShopAIKey, OpenRouter, Coarena...) cho người dùng đã đăng nhập.
 * Người dùng thường không đọc được collection systemShopAiKeys (chỉ admin) → hỏi máy chủ.
 * Chỉ trả về SỐ key đang bật, không bao giờ trả về mã key.
 */
export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  res.setHeader?.("Cache-Control", "no-store");
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return res.status(401).json({ error: "Unauthorized" });
  const adminApp = getAdminApp();
  if (!adminApp || !process.env.FIREBASE_CLIENT_EMAIL || !process.env.FIREBASE_PRIVATE_KEY) {
    return res.status(500).json({ error: "Chưa cấu hình Firebase Admin SDK.", available: false, activeCount: 0 });
  }
  let decoded: any;
  try {
    decoded = await getAuth(adminApp).verifyIdToken(authHeader.split("Bearer ")[1].trim());
  } catch {
    return res.status(401).json({ error: "Token xác thực không hợp lệ hoặc đã hết hạn." });
  }
  try {
    const dbId = firebaseConfig.firestoreDatabaseId || 'ai-studio-274cca7a-128b-4f84-92a2-6b79856d515b';
    const db = getAdminFirestore(adminApp, dbId);
    // v19.7: key hệ thống đọc qua bộ nhớ đệm 60 giây (trước đây mỗi lần hỏi đọc lại mọi key)
    const [keys, us] = await Promise.all([activeSystemKeys(db), db.collection("users").doc(decoded.uid).get()]);
    const primary = isPrimaryAdminToken(decoded);
    const profile: any = us.exists ? us.data() : null;
    if (profile?.isBlocked && !primary) return res.status(200).json({ available: false });
    const level = getEffectiveUserLevel(profile, primary);
    const docs = keys.map((k: any) => ({ ...k }));
    const { mine, pool } = accessibleKeys(docs, decoded.uid, level);
    // v13: key hỗ trợ đã mua — chỉ báo "có", không trả key về trình duyệt
    const support = (await mySupportKeys(db, decoded.uid).catch(() => [])).length > 0;
    if (support) mine.push({ id: "support" });
    // v12.20: chỉ báo "có / không" — người dùng không biết mình được chia sẻ bao nhiêu key
    const available = mine.length + pool.length > 0;
    // v12.22: dịch thử — chỉ báo số trang còn lại, không báo số key
    let trial: { left: number; total: number; request?: any } | undefined;
    if (!available) {
      // v19.7: cấu hình dịch thử dùng chung cho mọi người → đệm 60 giây
      const cfgData = await memo("cfg:settings", 60_000, async () => (await db.collection("appConfig").doc("settings").get()).data?.() ?? null).catch(() => null);
      const cfg = trialConfigFrom(cfgData ?? undefined);
      if (cfg.enabled && trialKeys(docs).length && !(await hasOwnKey(db, decoded.uid))) {
        const u = await readTrialUsage(db, decoded.uid);
        const total = cfg.pages + u.bonus; // v13: trang chung + trang được duyệt thêm riêng cho tài khoản này
        if (total > 0) {
          // v13: yêu cầu xin thêm trang gần nhất (chỉ trạng thái, không trả ghi chú của quản trị)
          const rq = await db.collection("trialRequests").doc(decoded.uid).get().catch(() => null);
          const r: any = rq?.exists ? rq.data() : null;
          const request = r && ["pending", "approved", "rejected"].includes(r.status)
            ? { status: r.status, ...(r.status === "approved" ? { pages: Number(r.grantedPages) || 0 } : {}) } : undefined;
          trial = { left: Math.max(0, total - u.pages.length), total, ...(request ? { request } : {}) };
        }
      }
    }
    return res.status(200).json({ available, ...(support ? { support: true } : {}), ...(trial ? { trial } : {}), ...(level >= 5 ? { activeCount: mine.length + pool.length } : {}) });
  } catch (e: any) {
    console.error("[api/ai/status] Error:", e?.message);
    return res.status(500).json({ error: "Không đọc được kho key hệ thống." });
  }
}
