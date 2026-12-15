import { appRoot } from "./lib/loadEnv"; // v11.20: đọc .env trước mọi thứ khác (tự host)
import express from "express";
import path from "path";
import fs from "fs";
import { firebaseConfig } from "./lib/firebaseAdmin.js";

// Import handlers for local mapping
import pingHandler from "./api/ping";
import storeHandler from "./api/store"; // v12.0.5: cầu nối tới API lưu bản dịch
import assistantHandler from "./api/assistant"; // v12.2: trợ lý MedTran
import diagnosticsHandler from "./lib/admin/diagnostics";
import createUserHandler from "./lib/admin/create-user";
import listUsersHandler from "./lib/admin/list-users";
import deleteUserHandler from "./lib/admin/delete-user";
import changePasswordHandler from "./lib/admin/change-password";
import driveDownloadHandler from "./api/drive/download";
import aiChatHandler from "./api/ai/chat";
import aiGeminiHandler from "./api/ai/gemini";
import aiStatusHandler from "./api/ai/status";
import systemKeysHandler from "./lib/admin/system-keys";
import userKeysHandler from "./lib/admin/user-keys";
import factoryResetHandler from "./lib/admin/factory-reset";
import postsHandler from "./lib/admin/posts";
import siteHandler from "./api/site";
import adminActionHandler from "./api/admin/[action]";
import indexHandler from "./api/index";

const PORT = Number(process.env.PORT) || 3000;

async function start() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  // Ảnh trang (base64) có thể nặng vài MB — giới hạn mặc định 100KB của express.json() quá nhỏ.
  // Vercel tự giới hạn ~4.5MB cho serverless function nên giá trị này chủ yếu dành cho AI Studio / chạy local.
  app.use(express.json({ limit: "12mb" }));

  // v11.20: tự host (cPanel / máy riêng) làm đúng như vercel.json: chuyển hướng tên miền, HTTPS, header bảo mật,
  // proxy đăng nhập Firebase (/__/auth, /__/firebase). Trên Vercel các quy tắc này do Vercel áp dụng.
  if (process.env.NODE_ENV === "production") {
    applyVercelConfig(app);
  }

  // Giới hạn tần suất thô theo IP cho /api (chống dò/quét; hạn mức AI chi tiết nằm trong api/_aiQuota.ts)
  const hits = new Map<string, { start: number; n: number }>();
  app.use("/api", (req, res, next) => {
    const now = Date.now();
    const ip = String(req.ip || req.socket.remoteAddress || "?");
    if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start > 60_000) hits.delete(k);
    const h = hits.get(ip);
    if (!h || now - h.start > 60_000) { hits.set(ip, { start: now, n: 1 }); return next(); }
    if (++h.n > 600) return res.status(429).json({ error: "Quá nhiều yêu cầu. Vui lòng thử lại sau." });
    next();
  });

  // Manually map routes for local development
  app.get("/api/ping", pingHandler);
  app.post("/api/store", storeHandler);
  app.get("/api/assistant", assistantHandler);
  app.post("/api/assistant", assistantHandler);
  app.get("/api/admin/diagnostics", diagnosticsHandler);
  app.post("/api/admin/diagnostics", diagnosticsHandler);
  app.post("/api/admin/create-user", createUserHandler);
  app.get("/api/admin/list-users", listUsersHandler);
  app.post("/api/admin/delete-user", deleteUserHandler);
  app.post("/api/admin/change-password", changePasswordHandler);
  app.get("/api/drive/download", driveDownloadHandler);
  app.post("/api/ai/chat", aiChatHandler);
  app.post("/api/ai/gemini", aiGeminiHandler);
  app.get("/api/ai/status", aiStatusHandler);
  app.get("/api/admin/system-keys", systemKeysHandler);
  app.post("/api/admin/system-keys", systemKeysHandler);
  app.get("/api/admin/user-keys", userKeysHandler);
  app.post("/api/admin/user-keys", userKeysHandler);
  app.post("/api/admin/factory-reset", factoryResetHandler);
  app.get("/api/admin/posts", postsHandler);
  app.post("/api/admin/posts", postsHandler);
  // v12.7: các route quản trị còn lại (nâng hạng, Telegram, thanh toán tự động) dùng chung bộ định tuyến như trên Vercel
  app.all("/api/admin/:action", adminActionHandler); // bộ định tuyến tự đọc tên route từ URL
  app.get("/api/site", siteHandler);
  app.post("/api/site", siteHandler);
  app.get("/api", indexHandler);
  app.get("/api/index", indexHandler);

  // Lỗi đọc JSON (body hỏng / quá lớn) → trả JSON gọn thay vì trang HTML lỗi của Express
  app.use("/api", (err: any, _req: any, res: any, next: any) => {
    if (!err) return next();
    const status = err.status === 413 || err.type === "entity.too.large" ? 413 : 400;
    return res.status(status).json({ error: status === 413 ? "Nội dung yêu cầu quá lớn." : "Dữ liệu yêu cầu không hợp lệ." });
  });

  // SPA Middleware for local development
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    // v11.12.1: phục vụ trang tĩnh trong public/ (bài viết, Nâng cấp, Liên hệ, tác giả…) kể cả đường dẫn thư mục
    // "/bai-viet/" → public/bai-viet/index.html. Không có bước này Vite dev trả trang chủ cho mọi thư mục.
    app.use(express.static(path.join(process.cwd(), "public"), { index: "index.html", redirect: true }));
    // v11.20: "/app" (không có / cuối) → "/app/" như bản production, tránh trả nhầm trang giới thiệu
    // v12.0.1: so khớp CHÍNH XÁC "/app" — app.get("/app") của Express khớp cả "/app/" nên trước đây chuyển hướng vòng lặp
    // (bản xem trước AI Studio báo "chuyển hướng quá nhiều lần")
    app.use((req, res, next) => {
      const q = req.originalUrl.indexOf("?");
      const p = q >= 0 ? req.originalUrl.slice(0, q) : req.originalUrl;
      if (p !== "/app") return next();
      res.redirect(301, "/app/" + (q >= 0 ? req.originalUrl.slice(q) : ""));
    });
    const vite = await createViteServer({
      // v12.0.1: bản xem trước AI Studio chạy dưới tên miền *.run.app — cho phép mọi tên miền (chỉ ở chế độ phát triển)
      server: { middlewareMode: true, allowedHosts: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(appRoot(), "dist");
    app.use(express.static(distPath, {
      // tệp có mã băm (assets/) lưu lâu; HTML luôn kiểm tra lại để thấy bản mới ngay sau khi cập nhật
      setHeaders: (res, file) => {
        if (/[\\/]assets[\\/]/.test(file)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        else if (file.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
      },
    }));
    // v11.10: "/" là trang giới thiệu tĩnh; mọi đường dẫn /app/* là ứng dụng; còn lại 404
    app.get(["/app", "/app/*"], (_req, res) => {
      res.sendFile(path.join(distPath, "app", "index.html"));
    });
    app.use((_req, res) => {
      res.status(404).sendFile(path.join(distPath, "404.html"));
    });
  }

  app.listen(PORT, () => {
    console.log(`[MedTran] Máy chủ chạy ở cổng ${PORT} (${process.env.NODE_ENV || "development"}), thư mục ${appRoot()}`);
    if (firebaseConfig.error) {
      console.warn("[Warning] Firebase Config Error:", firebaseConfig.error);
    }
  });
}

start();

/* ------------------------------------------------------------------ */
/* v11.20: áp dụng vercel.json khi tự host                              */
/* ------------------------------------------------------------------ */
function vercelSourceToRegex(src: string): RegExp {
  // "/:path*" → "/(.*)"; còn lại vercel.json của MedTran dùng biểu thức chính quy trực tiếp ("/(.*)", "/((?!__/).*)")
  const re = src.replace(/:([A-Za-z_]+)\*/g, "(.*)").replace(/:([A-Za-z_]+)/g, "([^/]+)");
  return new RegExp("^" + re + "$");
}

function applyVercelConfig(app: any) {
  let cfg: any = {};
  try {
    cfg = JSON.parse(fs.readFileSync(path.join(appRoot(), "vercel.json"), "utf8"));
  } catch (e: any) {
    console.warn("[Server] Không đọc được vercel.json — chạy không có header bảo mật:", e?.message);
    return;
  }
  const canonicalHost = String(process.env.CANONICAL_HOST || "www.medtran.top").toLowerCase();

  // 1) HTTPS + tên miền chính (medtran.top, meditran.click… → www.medtran.top)
  const hostRedirects = (cfg.redirects || []).filter((r: any) => Array.isArray(r.has) && r.has.some((h: any) => h.type === "host"));
  app.use((req: any, res: any, next: any) => {
    const host = String(req.headers.host || "").toLowerCase().replace(/:\d+$/, "");
    if (!host || host === "localhost" || host === "127.0.0.1" || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return next();
    if (hostRedirects.some((r: any) => r.has.some((h: any) => h.type === "host" && String(h.value).toLowerCase() === host))) {
      return res.redirect(308, `https://${canonicalHost}${req.originalUrl}`);
    }
    // Mặc định để cPanel lo chuyển http → https (Domains → Force HTTPS Redirect); FORCE_HTTPS=1 nếu muốn máy chủ tự làm
    if (process.env.FORCE_HTTPS === "1" && req.protocol !== "https" && req.headers["x-forwarded-proto"] !== "https") {
      return res.redirect(308, `https://${host}${req.originalUrl}`);
    }
    next();
  });

  // 2) Chuyển hướng đường dẫn (vd /gioi-thieu → /gioi-thieu.html)
  for (const r of (cfg.redirects || []).filter((r: any) => !r.has)) {
    const re = vercelSourceToRegex(r.source);
    app.use((req: any, res: any, next: any) => (re.test(req.path) ? res.redirect(r.permanent ? 308 : 307, r.destination) : next()));
  }

  // 3) Header theo từng nhóm đường dẫn (đúng thứ tự trong vercel.json; nhóm sau ghi đè nhóm trước)
  const groups = (cfg.headers || []).map((g: any) => ({ re: vercelSourceToRegex(g.source), headers: g.headers || [] }));
  app.use((req: any, res: any, next: any) => {
    for (const g of groups) if (g.re.test(req.path)) for (const h of g.headers) res.setHeader(h.key, h.value);
    next();
  });

  // 4) Proxy đăng nhập Firebase: /__/auth/* và /__/firebase/* → <dự án>.firebaseapp.com (giữ tên miền riêng khi đăng nhập Google)
  for (const r of (cfg.rewrites || []).filter((r: any) => /^https:\/\//.test(r.destination))) {
    const prefix = String(r.source).replace(/:path\*$/, "");
    const target = String(r.destination).replace(/:path\*$/, "");
    app.use(prefix, async (req: any, res: any) => {
      try {
        const url = target + req.url.replace(/^\//, "");
        const headers: Record<string, string> = {};
        for (const k of ["accept", "accept-language", "content-type", "cookie", "user-agent"]) if (req.headers[k]) headers[k] = String(req.headers[k]);
        const hasBody = !["GET", "HEAD"].includes(req.method);
        const up = await fetch(url, {
          method: req.method, headers, redirect: "manual",
          body: hasBody ? (typeof req.body === "object" ? JSON.stringify(req.body) : req.body) : undefined,
          signal: AbortSignal.timeout(20_000),
        });
        res.status(up.status);
        up.headers.forEach((v, k) => {
          if (["content-encoding", "content-length", "transfer-encoding", "connection"].includes(k)) return;
          res.setHeader(k, v);
        });
        res.send(Buffer.from(await up.arrayBuffer()));
      } catch (e: any) {
        res.status(502).send("Không kết nối được máy chủ đăng nhập Firebase.");
      }
    });
  }
}
