import express from "express";
import path from "path";
import fs from "fs";
import { firebaseConfig } from "./lib/firebaseAdmin.js";

// Import handlers for local mapping
import pingHandler from "./api/ping";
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
import indexHandler from "./api/index";

const PORT = Number(process.env.PORT) || 3000;

async function start() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  // Ảnh trang (base64) có thể nặng vài MB — giới hạn mặc định 100KB của express.json() quá nhỏ.
  // Vercel tự giới hạn ~4.5MB cho serverless function nên giá trị này chủ yếu dành cho AI Studio / chạy local.
  app.use(express.json({ limit: "12mb" }));

  // Header bảo mật (production): dùng cùng bộ header với vercel.json để tự host cũng được bảo vệ như trên Vercel.
  if (process.env.NODE_ENV === "production") {
    try {
      const vercelCfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "vercel.json"), "utf8"));
      const headers: Array<{ key: string; value: string }> = (vercelCfg?.headers || []).filter((g: any) => g.source === "/(.*)").flatMap((g: any) => g.headers || []);
      app.use((_req, res, next) => {
        for (const h of headers) res.setHeader(h.key, h.value);
        next();
      });
    } catch (e: any) {
      console.warn("[Server] Không nạp được header bảo mật từ vercel.json:", e?.message);
    }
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
    app.get("/app", (req, res) => res.redirect(301, "/app/" + (req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "")));
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    // v11.10: "/" là trang giới thiệu tĩnh; mọi đường dẫn /app/* là ứng dụng; còn lại 404
    app.get(["/app", "/app/*"], (_req, res) => {
      res.sendFile(path.join(distPath, "app", "index.html"));
    });
    app.use((_req, res) => {
      res.status(404).sendFile(path.join(distPath, "404.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Local Dev] Server running on http://localhost:${PORT}`);
    if (firebaseConfig.error) {
      console.warn("[Warning] Firebase Config Error:", firebaseConfig.error);
    }
  });
}

start();
