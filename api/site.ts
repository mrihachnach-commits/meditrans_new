import { createHash } from "node:crypto";
import { getSiteStore, type SiteStore } from "./_siteStore.js";
import { getAdminApp, getAdminFirestore, firebaseConfig } from "../lib/firebaseAdmin.js";
import { DEFAULT_APP_SETTINGS, normalizeAppSettings, buildBankQrUrl, effectivePricing, isDemoActive, isPromoActive, activeAnnouncements } from "../src/services/appSettings.js";
import { launchGiftHandler } from "../lib/launchGift.js";
import { signupNotifyHandler, upgradeRequestHandler, dailySummaryHandler, telegramWebhookHandler, expiryReminderHandler, upgradeIntentHandler } from "../lib/notify/events.js";
import { notify, tgEsc, vnTime } from "../lib/notify/telegram.js";
import { requireAdminDb } from "./_utils.js";

/**
 * API công khai của trang web (không cần đăng nhập):
 *   GET  /api/site?config=1                 → cấu hình công khai (giới hạn Level 1, bảng giá L2/L3/Lưu trữ, thông tin chuyển khoản QR; KHÔNG trả giá Level 4)
 *   GET  /api/site?comments=<slug>          → { comments: [{ id, name, content, reply, createdAt }] } (chỉ bình luận đã duyệt)
 *   POST /api/site { type: 'comment', slug, name, content, website, t }   → bình luận mới ở trạng thái CHỜ DUYỆT
 *   POST /api/site { type: 'launchGift' } (+ Bearer token) → v11.21: nhận ưu đãi chạy thử (lib/launchGift.ts)
 *   POST /api/site { type: 'contact', name, email, phone?, topic?, message, website, t } → tin nhắn liên hệ (v12.5: báo Telegram)
 *   POST /api/site { type: 'signup' } / { type: 'upgradeRequest', ... } (+ Bearer) → v12.5: lib/notify/events.ts
 *   POST /api/site { type: 'promoApply', code, pkg?, period? } (+ Bearer) → v16: mã khuyến mại (lib/promo/promoCodes.ts)
 *   POST /api/site { type: 'stats', day, c, err, dev, docs } (+ Bearer) → v12.15: cộng dồn thống kê dịch (lib/stats)
 *   POST /api/site?pay=sepay                → v12.7: SePay báo giao dịch → tự duyệt nâng cấp (mặc định tắt)
 *   GET  /api/site?qr=1&amount=&memo=MT… → v19.4: ảnh QR chuyển khoản (cùng tên miền, để nút Lưu ảnh QR)
 *   GET  /api/site?daily=1 (Vercel Cron)    → v12.5: tổng kết cuối ngày gửi Telegram
 *
 * Chống spam: ô bẫy `website` phải trống; biểu mẫu phải mở ≥ 3 giây (`t` = thời điểm mở); tối đa 2 liên kết;
 * Lưu ở MySQL trên hosting khi đã cấu hình, nếu chưa thì Firestore (api/_siteStore.ts).
 * giới hạn theo IP (lưu dạng băm, không lưu IP gốc): 5 bình luận và 3 tin liên hệ mỗi giờ. Mọi bình luận chờ duyệt.
 */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max) : "";
const linkCount = (s: string) => (s.match(/https?:\/\/|www\./gi) || []).length;

function clientIp(req: any): string {
  const xf = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  return xf || String(req.headers?.["x-real-ip"] || req.socket?.remoteAddress || "unknown");
}

async function rateOk(store: SiteStore, req: any, kind: string, max: number): Promise<boolean> {
  const salt = process.env.RATE_LIMIT_SALT || "medtran";
  const hour = new Date().toISOString().slice(0, 13);
  const id = createHash("sha256").update(`${salt}|${kind}|${clientIp(req)}|${hour}`).digest("hex").slice(0, 40);
  return store.rateHit(id, max);
}

async function readPublicSiteConfig() {
  let raw: any = null;
  let source: "firestore" | "default" = "default";
  try {
    const adminApp = getAdminApp();
    if (adminApp && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
      const dbId = firebaseConfig.firestoreDatabaseId || "ai-studio-274cca7a-128b-4f84-92a2-6b79856d515b";
      const snap = await getAdminFirestore(adminApp, dbId).collection("appConfig").doc("settings").get();
      if (snap.exists) {
        raw = snap.data();
        source = "firestore";
      }
    }
  } catch (e: any) {
    console.warn("[api/site?config=1] Firestore fallback to default:", e?.message || e);
  }
  const cfg = normalizeAppSettings(raw || DEFAULT_APP_SETTINGS);
  // v11.21: `pricing` là giá đang áp dụng (đã trừ khuyến mãi nếu có); `listPricing` là giá gốc để gạch ngang
  const demo = isDemoActive(cfg);
  const promo = isPromoActive(cfg);
  return {
    source,
    level1Limits: cfg.level1Limits,
    pricing: effectivePricing(cfg),
    listPricing: cfg.pricing,
    launch: {
      demo: demo ? { active: true, endsAt: cfg.launch.demo.endsAt, contactEmail: cfg.launch.demo.contactEmail, giftLevel: cfg.launch.demo.giftLevel, giftDays: cfg.launch.demo.giftDays } : { active: false },
      promo: promo ? { active: true, percent: cfg.launch.promo.percent, endsAt: cfg.launch.promo.endsAt, label: cfg.launch.promo.label } : { active: false },
    },
    announcements: activeAnnouncements(cfg).slice(0, 5).map(a => ({ id: a.id, title: a.title, body: a.body, kind: a.kind, updatedAt: a.updatedAt })),
    // chạy thử: chưa nhận chuyển khoản → không công bố số tài khoản / QR
    bankTransfer: demo ? null : {
      ...cfg.bankTransfer,
      computedQrUrl: buildBankQrUrl(cfg.bankTransfer),
    },
  };
}

export default async function handler(req: any, res: any) {
  res.setHeader?.("X-Content-Type-Options", "nosniff");

  if (req.method === "GET" && String(req.query?.config || "") === "1") {
    const data = await readPublicSiteConfig();
    res.setHeader?.("Cache-Control", "public, max-age=15, s-maxage=30, stale-while-revalidate=60");
    return res.status(200).json(data);
  }

  // v19.4: ảnh QR chuyển khoản cùng tên miền → nút "Lưu ảnh QR" tải được trên iPhone (ảnh img.vietqr.io không cho đọc chéo tên miền).
  // Chỉ dựng từ số tài khoản đã lưu trong Cài đặt (không nhận địa chỉ tuỳ ý), số tiền và mã đơn được kiểm tra chặt.
  if (req.method === "GET" && String(req.query?.qr || "") === "1") {
    const amount = Math.round(Number(req.query?.amount));
    const memo = String(req.query?.memo || "").toUpperCase();
    if (!Number.isFinite(amount) || amount < 1000 || amount > 100_000_000 || !/^M[TK][A-HJ-NP-Z2-9]{6}$/.test(memo)) {
      return res.status(400).json({ error: "Thiếu hoặc sai số tiền / mã chuyển khoản" });
    }
    try {
      const cfg = await readPublicSiteConfig();
      const url = cfg.bankTransfer ? buildBankQrUrl(cfg.bankTransfer as any, { amount, addInfo: memo }) : "";
      if (!url || !url.startsWith("https://img.vietqr.io/")) return res.status(404).json({ error: "Chưa có số tài khoản nhận tiền" });
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(url, { signal: ctl.signal }).finally(() => clearTimeout(tm));
      const type = String(r.headers.get("content-type") || "");
      if (!r.ok || !/^image\/(png|jpeg)/.test(type)) return res.status(502).json({ error: "Không lấy được ảnh QR" });
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 2_000_000) return res.status(502).json({ error: "Ảnh QR quá lớn" });
      res.setHeader?.("Content-Type", type.split(";")[0]);
      res.setHeader?.("Cache-Control", "private, max-age=600");
      res.setHeader?.("Content-Disposition", `inline; filename="MedTran-QR-${memo}.png"`);
      return res.status(200).send(buf);
    } catch {
      return res.status(502).json({ error: "Không lấy được ảnh QR" });
    }
  }

  if (req.method === "POST" && req.body && typeof req.body === "object" && req.body.type === "launchGift") {
    return launchGiftHandler(req, res);
  }
  if (req.method === "POST" && req.body && typeof req.body === "object" && req.body.type === "signup") {
    return signupNotifyHandler(req, res);
  }
  if (req.method === "POST" && req.body && typeof req.body === "object" && req.body.type === "upgradeIntent") {
    return upgradeIntentHandler(req, res);
  }
  if (req.method === "POST" && req.body && typeof req.body === "object" && req.body.type === "upgradeRequest") {
    return upgradeRequestHandler(req, res);
  }
  if (req.method === "POST" && req.body && typeof req.body === "object" && req.body.type === "promoApply") {
    const { promoApplyHandler } = await import("../lib/promo/promoCodes.js"); // v16: mã khuyến mại
    return promoApplyHandler(req, res);
  }
  if (req.method === "POST" && req.body && typeof req.body === "object" && req.body.type === "trialRequest") {
    const { trialRequestSubmitHandler } = await import("../lib/trial/trialRequests.js"); // v13: xin thêm trang dịch thử
    return trialRequestSubmitHandler(req, res);
  }
  if (req.method === "POST" && req.body && typeof req.body === "object" && req.body.type === "docact") {
    const { docActivityHandler } = await import("../lib/docs/docActivity.js"); // v12.19: nhật ký tài liệu + thông báo chia sẻ
    return docActivityHandler(req, res);
  }
  if (req.method === "POST" && req.body && typeof req.body === "object" && req.body.type === "shareinbox") {
    const { shareInboxHandler } = await import("../lib/share/shareInbox.js"); // v12.19: nhận / từ chối tài liệu được chia sẻ
    return shareInboxHandler(req, res);
  }
  if (req.method === "POST" && req.body && typeof req.body === "object" && req.body.type === "pagereport") {
    const { pageReportSubmitHandler } = await import("../lib/reports/pageReports.js"); // v12.18: báo lỗi trang
    return pageReportSubmitHandler(req, res);
  }
  if (req.method === "POST" && req.body && typeof req.body === "object" && req.body.type === "stats") {
    const { statsRecordHandler } = await import("../lib/stats/translationStats.js"); // v12.15: thống kê dịch
    return statsRecordHandler(req, res);
  }
  if (String(req.query?.pay || "") === "sepay") {
    const { sepayWebhookHandler } = await import("../lib/pay/sepay.js"); // v12.13: nạp khi cần
    return sepayWebhookHandler(req, res); // v12.7: SePay báo tiền về (mặc định tắt)
  }
  if (String(req.query?.tg || "") === "webhook") {
    return telegramWebhookHandler(req, res);
  }
  if (req.method === "GET" && String(req.query?.daily || "") === "reminders") {
    return expiryReminderHandler(req, res);
  }
  if (req.method === "GET" && String(req.query?.daily || "") === "1") {
    return dailySummaryHandler(req, res);
  }

  let store: SiteStore;
  try { store = getSiteStore(); } catch { return res.status(503).json({ error: "Tính năng tạm thời chưa sẵn sàng." }); }

  try {
    if (req.method === "GET") {
      const slug = String(req.query?.comments || "");
      if (!SLUG_RE.test(slug)) return res.status(400).json({ error: "Thiếu bài viết." });
      const list = await store.listComments({ slug, status: "approved", limit: 500 });
      const comments = list
        .map((c) => ({ id: c.id, name: c.name, content: c.content, reply: c.reply || "", createdAt: c.createdAt }))
        .sort((a: any, b: any) => String(a.createdAt).localeCompare(String(b.createdAt)));
      res.setHeader?.("Cache-Control", "public, max-age=0, s-maxage=60, stale-while-revalidate=300");
      return res.status(200).json({ comments });
    }

    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = (req.body && typeof req.body === "object") ? req.body : {};
    // Bẫy máy: ô ẩn phải trống, biểu mẫu mở ít nhất 3 giây và không quá 1 ngày
    const t = Number(b.t || 0);
    if (clean(b.website, 200) || !t || Date.now() - t < 3000 || Date.now() - t > 86_400_000) {
      return res.status(200).json({ success: true, pending: true }); // trả như thành công để máy spam không dò được
    }

    if (b.type === "comment") {
      const slug = clean(b.slug, 80);
      const name = clean(b.name, 60);
      const content = clean(b.content, 2000);
      if (!SLUG_RE.test(slug)) return res.status(400).json({ error: "Bài viết không hợp lệ." });
      if (name.length < 2) return res.status(400).json({ error: "Vui lòng nhập tên (ít nhất 2 ký tự)." });
      if (content.length < 5) return res.status(400).json({ error: "Bình luận quá ngắn." });
      if (linkCount(content) > 2) return res.status(400).json({ error: "Bình luận chứa quá nhiều liên kết." });
      if (!(await rateOk(store, req, "comment", 5))) return res.status(429).json({ error: "Bạn gửi quá nhiều bình luận. Vui lòng thử lại sau." });
      await store.addComment({ slug, name, content });
      return res.status(200).json({ success: true, pending: true });
    }

    if (b.type === "contact") {
      const name = clean(b.name, 80);
      const email = clean(b.email, 254).toLowerCase();
      const phone = clean(b.phone, 30);
      const topic = clean(b.topic, 60);
      const message = clean(b.message, 4000);
      if (name.length < 2) return res.status(400).json({ error: "Vui lòng nhập họ tên." });
      if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Email không hợp lệ." });
      if (phone && !/^[0-9+().\s-]{6,30}$/.test(phone)) return res.status(400).json({ error: "Số điện thoại không hợp lệ." });
      if (message.length < 10) return res.status(400).json({ error: "Nội dung quá ngắn." });
      if (linkCount(message) > 3) return res.status(400).json({ error: "Nội dung chứa quá nhiều liên kết." });
      if (!(await rateOk(store, req, "contact", 3))) return res.status(429).json({ error: "Bạn gửi quá nhiều tin nhắn. Vui lòng thử lại sau." });
      await store.addMessage({ name, email, phone, topic, message });
      try {
        await notify(requireAdminDb(), "contact",
          `✉️ <b>Liên hệ mới</b>${topic ? ` · ${tgEsc(topic)}` : ""}\n${tgEsc(name)} · ${tgEsc(email)}${phone ? ` · ${tgEsc(phone)}` : ""}\n\n${tgEsc(message.slice(0, 1200))}${message.length > 1200 ? "…" : ""}\n\n${vnTime()}`);
      } catch { /* Telegram không bắt buộc */ }
      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: "Yêu cầu không hợp lệ." });
  } catch (e: any) {
    console.error("[api/site]", e?.message || e);
    if (e?.status === 503) return res.status(503).json({ error: e.error });
    return res.status(500).json({ error: "Lỗi hệ thống, vui lòng thử lại sau." });
  }
}
