import { redactKeys } from "../../src/utils/redactKeys.js";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { verifyUserToken, isPrimaryAdminToken } from "../_utils.js";
import { firebaseConfig, getAdminApp, getAdminFirestore } from "../../lib/firebaseAdmin.js";
import { serverQuotaEnabled, bucketOfKind, cleanPageId, isLevel1, level1Limits, claimLevel1Page, refundLevel1Page } from "../../lib/quota/level1Pages.js";

const GEMINI_MODEL = "gemini-3.1-flash-lite";
// v12.21.1: người dùng chọn được model Gemini (Cấu hình Proxy Engine); máy chủ chỉ nhận các model trong danh sách
// (giữ đồng bộ với GEMINI_KEY_MODELS trong src/services/geminiService.ts)
const GEMINI_ALLOWED = new Set(["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-flash-latest", "gemini-flash-lite-latest"]);
const MAX_TEXT_CHARS = 1_000_000;
const MAX_IMAGE_CHARS = 8 * 1024 * 1024;

const THINKING_LEVEL_MAP: Record<string, ThinkingLevel> = {
  LOW: ThinkingLevel.LOW,
  MEDIUM: ThinkingLevel.MEDIUM,
  HIGH: ThinkingLevel.HIGH,
  XHIGH: ThinkingLevel.XHIGH,
};

const safeGeminiError = (msg: unknown): string =>
  redactKeys(String(msg || "Lỗi khi gọi Gemini."))
    .replace(/AIza[A-Za-z0-9_\-]{8,}/g, "AIza***")
    .replace(/AQ\.[A-Za-z0-9_\-.]{8,}/g, "AQ.***")
    .replace(/(sk|key|Bearer)[-_ ]?[A-Za-z0-9_\-]{8,}/gi, "$1-***")
    .slice(0, 350);

const parseErrorStatus = (err: any): number => {
  const raw = Number(err?.status ?? err?.statusCode ?? err?.code ?? err?.error?.code);
  if (Number.isInteger(raw) && raw >= 400 && raw < 600) return raw;
  const msg = String(err?.message || "").toUpperCase();
  if (msg.includes("RESOURCE_EXHAUSTED") || msg.includes("429")) return 429;
  if (msg.includes("API_KEY_INVALID") || msg.includes("INVALID_ARGUMENT")) return 400;
  if (msg.includes("PERMISSION_DENIED") || msg.includes("403")) return 403;
  if (msg.includes("NOT_FOUND") || msg.includes("404")) return 404;
  return 502;
};

// Giới hạn tần suất thô cho đường chuyển tiếp Gemini (key riêng của người dùng): chống dùng máy chủ làm proxy hàng loạt.
// Theo từng instance serverless; hạn mức thật do Google áp lên key của người dùng.
const GEMINI_RATE_PER_MIN = Number(process.env.GEMINI_PROXY_RATE_PER_MIN || 120);
const geminiHits = new Map<string, { start: number; n: number }>();
const geminiRateOk = (uid: string): boolean => {
  const now = Date.now();
  if (geminiHits.size > 5000) for (const [k, v] of geminiHits) if (now - v.start > 60_000) geminiHits.delete(k);
  const h = geminiHits.get(uid);
  if (!h || now - h.start > 60_000) { geminiHits.set(uid, { start: now, n: 1 }); return true; }
  h.n++;
  return h.n <= GEMINI_RATE_PER_MIN;
};

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  let decodedToken: any;
  try {
    decodedToken = await verifyUserToken(req);
  } catch (authErr: any) {
    return res.status(Number(authErr?.status) || 401).json({
      error: authErr?.error || "Token xác thực không hợp lệ hoặc đã hết hạn.",
    });
  }

  const uid = decodedToken?.uid || decodedToken?.localId;
  const isPrimaryAdmin = isPrimaryAdminToken(decodedToken);
  if (uid && !isPrimaryAdmin && !geminiRateOk(String(uid))) {
    res.setHeader?.("Retry-After", "10");
    return res.status(429).json({ error: "Bạn gửi quá nhiều yêu cầu trong một phút. Vui lòng thử lại sau ít giây.", reason: "rate" });
  }

  // Kiểm tra tài khoản có bị khóa hay không (nếu có Admin SDK)
  let adminDb: any = null;
  let userDoc: any = null;
  try {
    const adminApp = getAdminApp();
    if (adminApp && uid && !isPrimaryAdmin && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
      const dbId = firebaseConfig.firestoreDatabaseId || "ai-studio-274cca7a-128b-4f84-92a2-6b79856d515b";
      adminDb = getAdminFirestore(adminApp, dbId);
      const snap = await adminDb.collection("users").doc(uid).get();
      userDoc = snap.exists ? snap.data() || {} : null;
      if (userDoc?.isBlocked) {
        return res.status(403).json({ error: "Tài khoản của bạn đã bị khóa." });
      }
    }
  } catch {
    // Bỏ qua nếu chưa có Admin SDK cục bộ
  }

  // Lấy Google Gemini API key miễn phí từ header (do Level 1/2/3 tự thêm trong Kho Key)
  const rawKeyHeader = req.headers["x-gemini-api-key"];
  const apiKey = (Array.isArray(rawKeyHeader) ? rawKeyHeader[0] : String(rawKeyHeader || "")).trim();
  if (!apiKey || apiKey.length < 16 || /\s/.test(apiKey)) {
    return res.status(400).json({
      error: "Thiếu hoặc sai định dạng Google Gemini API Key (tối thiểu 16 ký tự, không chứa khoảng trắng).",
    });
  }

  const bodyString = typeof req.body === "string" ? req.body : JSON.stringify(req.body || {});
  if (Buffer.byteLength(bodyString, "utf8") > 12 * 1024 * 1024) {
    return res.status(413).json({ error: "Kích thước yêu cầu vượt quá giới hạn cho phép (12MB)." });
  }

  let body: any;
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  } catch {
    return res.status(400).json({ error: "Dữ liệu yêu cầu không phải JSON hợp lệ." });
  }

  const prompt = typeof body?.prompt === "string" ? body.prompt : "";
  const systemInstruction = typeof body?.systemInstruction === "string" ? body.systemInstruction : undefined;
  const imageBase64 = typeof body?.imageBase64 === "string" ? body.imageBase64 : undefined;
  const isStream = Boolean(body?.stream);
  const responseMimeType =
    body?.responseMimeType === "application/json" || body?.responseMimeType === "text/plain"
      ? body.responseMimeType
      : undefined;
  const responseSchema =
    body?.responseSchema && typeof body.responseSchema === "object" ? body.responseSchema : undefined;
  // v12.22.2: Level 1 — đếm trang ở máy chủ theo ngày giờ Việt Nam (xem lib/quota/level1Pages.ts)
  let pageClaim: { bucket: any; pageId: string; day: string } | null = null;
  if (adminDb && serverQuotaEnabled() && isLevel1(userDoc)) {
    const bucket = bucketOfKind(body?.kind);
    const rawPage = req.headers["x-mt-page"];
    const pageId = cleanPageId(Array.isArray(rawPage) ? rawPage[0] : rawPage);
    if (bucket && pageId) {
      const ticket = await claimLevel1Page(adminDb, String(uid), bucket, pageId, await level1Limits(adminDb));
      if (ticket.ok === false) {
        const deny = ticket as { status: number; error: string; reason: string };
        // 409 (không phải 429): trình duyệt không xoay key / thử lại khi hết hạn mức ngày
        return res.status(deny.status).json({ error: deny.error, reason: deny.reason });
      }
      const okTicket = ticket as { newPage: boolean; day: string };
      if (okTicket.newPage) pageClaim = { bucket, pageId, day: okTicket.day };
    }
  }

  const thinkingLevelKey = String(body?.thinkingLevel || "LOW").toUpperCase();
  const resolvedThinkingLevel = THINKING_LEVEL_MAP[thinkingLevelKey] ?? ThinkingLevel.LOW;

  if (!prompt && !imageBase64) {
    return res.status(400).json({ error: "Thiếu nội dung đầu vào (prompt hoặc imageBase64)." });
  }
  if (prompt.length > MAX_TEXT_CHARS || (systemInstruction && systemInstruction.length > MAX_TEXT_CHARS)) {
    return res.status(413).json({ error: "Nội dung văn bản vượt quá giới hạn cho phép." });
  }
  if (imageBase64 && imageBase64.length > MAX_IMAGE_CHARS) {
    return res.status(413).json({ error: "Kích thước ảnh vượt quá giới hạn cho phép." });
  }

  let contents: any = prompt;
  if (imageBase64) {
    let mimeType = "image/jpeg";
    let cleanBase64 = imageBase64.trim();
    const dataUrlMatch = cleanBase64.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (dataUrlMatch) {
      mimeType = dataUrlMatch[1];
      cleanBase64 = dataUrlMatch[2];
    }
    contents = {
      parts: [
        { inlineData: { mimeType, data: cleanBase64 } },
        { text: prompt || "" },
      ],
    };
  }

  const abortController = new AbortController();
  res.on?.("close", () => {
    if (!res.writableEnded) abortController.abort();
  });

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const askedModel = typeof body?.model === "string" ? body.model.trim() : "";
  const requestedModel = GEMINI_ALLOWED.has(askedModel) ? askedModel : GEMINI_MODEL;
  const isThinkingSupported = (
    requestedModel.includes("hydrogen") ||
    requestedModel.includes("neon") ||
    requestedModel.includes("carbon") ||
    requestedModel.includes("argon") ||
    requestedModel.startsWith("gemini-3") ||
    requestedModel.startsWith("gemini-2.5")
  ) && !requestedModel.includes("flash-latest");

  const config: Record<string, any> = {
    abortSignal: abortController.signal,
  };
  if (isThinkingSupported) {
    config.thinkingConfig = { thinkingLevel: resolvedThinkingLevel };
  }
  if (systemInstruction) config.systemInstruction = systemInstruction;
  if (responseMimeType) config.responseMimeType = responseMimeType;
  if (responseSchema) config.responseSchema = responseSchema;

  try {
    if (isStream) {
      let responseStream;
      try {
        responseStream = await ai.models.generateContentStream({
          model: requestedModel,
          contents,
          config,
        });
      } catch (streamInitErr: any) {
        if (config.thinkingConfig && /thinking/i.test(String(streamInitErr?.message || ''))) {
          delete config.thinkingConfig;
          responseStream = await ai.models.generateContentStream({
            model: requestedModel,
            contents,
            config,
          });
        } else {
          throw streamInitErr;
        }
      }

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      for await (const chunk of responseStream) {
        if (abortController.signal.aborted) break;
        const text = chunk?.text || "";
        const finishReason = chunk?.candidates?.[0]?.finishReason;
        if (text || finishReason) {
          res.write(`data: ${JSON.stringify({ text, finishReason })}\n\n`);
        }
      }
      if (!res.writableEnded) {
        res.write("data: [DONE]\n\n");
        res.end();
      }
      return;
    }

    let response;
    try {
      response = await ai.models.generateContent({
        model: requestedModel,
        contents,
        config,
      });
    } catch (genErr: any) {
      if (config.thinkingConfig && /thinking/i.test(String(genErr?.message || ''))) {
        delete config.thinkingConfig;
        response = await ai.models.generateContent({
          model: requestedModel,
          contents,
          config,
        });
      } else {
        throw genErr;
      }
    }
    const text = response?.text ?? "";
    const finishReason = response?.candidates?.[0]?.finishReason || null;
    return res.status(200).json({ text, finishReason });
  } catch (err: any) {
    // Trang mới mà lượt gọi lỗi / bị huỷ → trả lại trang (trình duyệt cũng không tính trang này)
    if (pageClaim && adminDb) await refundLevel1Page(adminDb, String(uid), pageClaim.bucket, pageClaim.pageId, pageClaim.day);
    if (err?.name === "AbortError" || abortController.signal.aborted) {
      if (!res.headersSent) return res.status(499).end();
      if (!res.writableEnded) return res.end();
      return;
    }
    const status = parseErrorStatus(err);
    const safeMsg = safeGeminiError(err?.message || err?.error?.message || err);
    console.warn(`[api/ai/gemini] ${requestedModel} error (${status}): ${safeMsg}`);
    // Tránh trả 403 nguyên bản để client không hiểu nhầm là lỗi phân quyền Level của tài khoản
    const httpStatus = status === 403 ? 502 : status;
    if (!res.headersSent) {
      return res.status(httpStatus).json({
        error: safeMsg,
        upstreamStatus: status,
      });
    }
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify({ error: safeMsg, upstreamStatus: status })}\n\n`);
      res.end();
    }
  }
}
