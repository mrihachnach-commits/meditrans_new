import { redactKeys } from "../../src/utils/redactKeys.js";
import { accessibleKeys, orderKeys } from "../../lib/systemKeys/access.js";
import { mySupportKeys } from "../../lib/supportKeys/supportKeys.js";
import { activeSystemKeys } from "../../lib/systemKeys/activeKeys.js";
import { memo, forget } from "../../lib/cache/memo.js";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";
import { firebaseConfig, getAdminApp, getAdminFirestore } from "../../lib/firebaseAdmin.js";
import { getEffectiveUserLevel } from "../../src/types.js";
import { monthlyTokenLimitFor } from "../../src/services/pricing.js";
import { capsFor } from "../../src/services/levels.js";
import { resolveSystemKeyBaseUrl, providerOfKey, modelForProvider, isOpenAIReasoningModel } from "../_providers.js";
import { isPrimaryAdminToken } from "../_utils.js";
import { isSafeBaseUrl } from "../_safeUrl.js";
import { trialConfigFrom, trialKeys, cleanPageId, hasOwnKey, claimTrial, refundTrialPage, TRIAL_MODEL } from "../../lib/trial/trial.js";
import { acquireQuota, releaseQuota, estimateTokens, isDenied, usageFromJson, usageOnAbort, AI_MAX_CONCURRENT } from "../_aiQuota.js";

let roundRobinCounter = 0;

// v10.3: chỉ cho phép các model rẻ mà ứng dụng thực sự dùng (geminiService.mapModelForOpenAI + ô chọn trong Cài đặt).
// Model đắt (gpt-4.1, claude-sonnet/opus, grok, o3, *-pro…) phải được thêm có chủ đích qua biến môi trường SYSTEM_AI_ALLOWED_MODELS.
const ALLOWED_MODELS = new Set([
  "gpt-6-luna", // v10.4
  "gpt-4.1-nano", // v10.8: mặc định dịch giữ định dạng
  "gpt-4.1-mini",
  "gpt-4o-mini",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
  "claude-haiku-5-5", // Coarena
  "qwen/qwen3.5-9b", // v12.21.2: OpenRouter (dịch)
  "gemini-3-8-flash", "deepseek-v4-1-flash-1017", "kimi-k2-5", "qwen3-8-2-4t-a95b", "glm-5-3-flash", // Coarena
  ...String(process.env.SYSTEM_AI_ALLOWED_MODELS || "")
    .split(",")
    .map(m => m.trim())
    .filter(Boolean)
]);

// v10.3: giới hạn đầu ra / số tin nhắn / kích thước từng phần
const MAX_OUTPUT_TOKENS = 16384;
const DEFAULT_OUTPUT_TOKENS = 4096;
const MAX_MESSAGES = 40;
const MAX_TEXT_CHARS = 1_000_000;
const MAX_IMAGE_URL_CHARS = 4 * 1024 * 1024;

// v10.4: giới hạn tần suất / đồng thời / token theo ngày chuyển sang api/_aiQuota.ts (Firestore, dùng chung mọi instance)

// v10.3: kiểm tra & làm sạch cấu trúc messages (chỉ chuyển tiếp các trường hợp lệ)
const sanitizeMessages = (messages: any): any[] | null => {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) return null;
  const out: any[] = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') return null;
    if (!['system', 'user', 'assistant'].includes(m.role)) return null;
    if (typeof m.content === 'string') {
      if (m.content.length > MAX_TEXT_CHARS) return null;
      out.push({ role: m.role, content: m.content });
      continue;
    }
    if (!Array.isArray(m.content) || m.content.length === 0 || m.content.length > 20) return null;
    const parts: any[] = [];
    for (const p of m.content) {
      if (p?.type === 'text' && typeof p.text === 'string' && p.text.length <= MAX_TEXT_CHARS) {
        parts.push({ type: 'text', text: p.text });
      } else if (p?.type === 'image_url' && typeof p.image_url?.url === 'string'
        && p.image_url.url.length <= MAX_IMAGE_URL_CHARS
        && /^(data:image\/(png|jpe?g|webp|gif);base64,|https:\/\/)/i.test(p.image_url.url)) {
        const detail = ['low', 'high', 'auto'].includes(p.image_url.detail) ? p.image_url.detail : undefined;
        parts.push({ type: 'image_url', image_url: detail ? { url: p.image_url.url, detail } : { url: p.image_url.url } });
      } else {
        return null;
      }
    }
    out.push({ role: m.role, content: parts });
  }
  return out;
};

// v10.3: lỗi từ AI Provider — chỉ trả đoạn ngắn đã che chuỗi giống key (client cần thông tin này để đổi reasoning_effort/response_format)
const safeUpstreamText = (t: string): string =>
  redactKeys(String(t || '')).substring(0, 200);

// v8.0: mặc định gpt-4.1-mini (đổi bằng biến môi trường SYSTEM_AI_DEFAULT_MODEL)
const DEFAULT_MODEL = (process.env.SYSTEM_AI_DEFAULT_MODEL || "gpt-4.1-mini").trim();


export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // 1. Validate Header Authorization
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Unauthorized: Thiếu token xác thực Firebase." });
  }

  const idToken = authHeader.split("Bearer ")[1].trim();

  // Validate Admin SDK Service Account presence
  const adminApp = getAdminApp();
  const hasServiceAccount = Boolean(
    adminApp && 
    process.env.FIREBASE_CLIENT_EMAIL && 
    process.env.FIREBASE_PRIVATE_KEY
  );

  if (!hasServiceAccount) {
    return res.status(500).json({ 
      error: "Chưa cấu hình Firebase Admin SDK Service Account. Không thể xác thực token phía máy chủ." 
    });
  }

  let decodedToken: DecodedIdToken;
  try {
    decodedToken = await getAuth(adminApp!).verifyIdToken(idToken);
  } catch (err: any) {
    return res.status(401).json({ error: "Token xác thực không hợp lệ hoặc đã hết hạn." });
  }

  const uid = decodedToken.uid;
  // v10.3: dùng chung hàm kiểm tra admin chính (email phải đã xác minh)
  const isPrimaryAdmin = isPrimaryAdminToken(decodedToken);

  // 2. Fetch user profile from Admin Firestore
  const dbId = firebaseConfig.firestoreDatabaseId || 'ai-studio-274cca7a-128b-4f84-92a2-6b79856d515b';
  const adminDb = getAdminFirestore(adminApp!, dbId);

  let userProfile: any = null;
  try {
    // v19.7: hồ sơ giữ 60 giây trong bộ nhớ máy chủ (dịch một tài liệu gọi hàng chục trang liền nhau).
    // Hồ sơ không cho dùng key hệ thống (bị khoá / thiếu Level) thì đọc lại bản mới ngay, để vừa được duyệt là dùng được.
    userProfile = await memo(`u:${uid}`, 60_000, async () => { const s = await adminDb.collection("users").doc(uid).get(); return s.exists ? s.data() : null; });
  } catch (e: any) {
    console.error("[api/ai/chat] Error reading user doc:", e.message);
    // v11.20: không đọc được hồ sơ (mạng, hết hạn mức Firestore) → 503, không trả nhầm "chưa đủ Level 2"
    if (!isPrimaryAdmin) {
      return res.status(503).json({ error: "Tạm thời không kiểm tra được cấp tài khoản (Firebase không phản hồi). Vui lòng thử lại sau ít phút." });
    }
  }

  if (isPrimaryAdmin) {
    userProfile = { ...userProfile, role: 'admin' };
  }

  if (userProfile?.isBlocked && !isPrimaryAdmin) {
    return res.status(403).json({ error: "Tài khoản của bạn đã bị khóa." });
  }

  let effectiveLevel = getEffectiveUserLevel(userProfile, isPrimaryAdmin);

  // v12.20: key hệ thống được chia sẻ riêng (mọi Level) hoặc toàn hệ thống (từ Level quản trị đặt, mặc định 4)
  let allSysKeys: any[] = [];
  try {
    allSysKeys = (await activeSystemKeys(adminDb)).map(k => ({ ...k })); // v19.7: bộ nhớ đệm 60 giây
  } catch (e: any) {
    console.error("[api/ai/chat] Error fetching systemShopAiKeys:", redactKeys(e.message));
  }
  const access = accessibleKeys(allSysKeys, uid, effectiveLevel);
  // v13: key hỗ trợ đã mua (kho riêng supportKeys) chạy như key chia sẻ riêng → mọi Level, dùng trước key toàn hệ thống
  try { access.mine.unshift(...(await memo(`sk:${uid}`, 60_000, () => mySupportKeys(adminDb, uid)))); }
  catch (e: any) { console.error("[api/ai/chat] Error fetching supportKeys:", redactKeys(e.message)); }
  // v19.7: bản giữ trong bộ nhớ cho thấy chưa được dùng key nào → đọc lại hồ sơ và key hỗ trợ bản mới (vừa được duyệt / vừa mua)
  if (!access.mine.length && !access.pool.length && !isPrimaryAdmin) {
    forget(`u:${uid}`); forget(`sk:${uid}`);
    try {
      const fresh = await adminDb.collection("users").doc(uid).get();
      userProfile = fresh.exists ? fresh.data() : null;
      if (userProfile?.isBlocked) return res.status(403).json({ error: "Tài khoản của bạn đã bị khóa." });
      effectiveLevel = getEffectiveUserLevel(userProfile, false);
      const again = accessibleKeys(allSysKeys, uid, effectiveLevel);
      access.mine.splice(0, access.mine.length, ...again.mine);
      access.pool.splice(0, access.pool.length, ...again.pool);
      access.mine.unshift(...(await mySupportKeys(adminDb, uid)));
    } catch (e: any) { console.error("[api/ai/chat] Error re-reading profile:", redactKeys(e.message)); }
  }
  // v12.22: dịch thử — tài khoản chưa có key riêng, chưa được chia sẻ key hệ thống → dùng key Gemini của hệ thống, N trang/tài khoản
  let trialPageId = "";
  let trialMode = false;
  let trialCfg = trialConfigFrom(null);
  if (!access.mine.length && !access.pool.length) {
    const tKeys = trialKeys(allSysKeys);
    const pageHeader = cleanPageId(req.headers?.["x-mt-page"]);
    try { trialCfg = trialConfigFrom((await adminDb.collection("appConfig").doc("settings").get()).data()); } catch { /* mặc định */ }
    if (tKeys.length && trialCfg.enabled && !(await hasOwnKey(adminDb, uid))) {
      trialMode = true;
      trialPageId = pageHeader;
      access.pool.push(...tKeys);
    } else {
      if (allSysKeys.length === 0) return res.status(503).json({ error: "Hệ thống hiện chưa có API Key khả dụng." });
      return res.status(403).json({ error: "Bạn chưa được chia sẻ key hệ thống. Liên hệ quản trị viên, hoặc dùng key của bạn trong Kho API Key." });
    }
  }

  // 3. Body size limit check (~4MB)
  const bodyString = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (Buffer.byteLength(bodyString, 'utf8') > 4 * 1024 * 1024) {
    return res.status(413).json({ error: "Kích thước yêu cầu vượt quá giới hạn cho phép (4MB)." });
  }

  // v10.3: JSON.parse an toàn
  let bodyData: any;
  try {
    bodyData = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  } catch {
    return res.status(400).json({ error: "Dữ liệu yêu cầu không phải JSON hợp lệ." });
  }
  const { model, messages: rawMessages, stream, temperature, reasoning_effort, response_format } = bodyData || {};
  const max_tokens = bodyData?.max_tokens ?? bodyData?.max_completion_tokens; // v10.4

  // v10.3: kiểm tra cấu trúc / số lượng / kích thước messages
  const messages = sanitizeMessages(rawMessages);
  if (!messages) {
    return res.status(400).json({ error: "Danh sách tin nhắn (messages) không hợp lệ." });
  }

  // v10.3: giới hạn max_tokens (mặc định 4096, tối đa 16384)
  const requestedTokens = typeof max_tokens === 'number' && Number.isFinite(max_tokens) && max_tokens > 0 ? Math.floor(max_tokens) : DEFAULT_OUTPUT_TOKENS;
  const cappedMaxTokens = Math.min(requestedTokens, MAX_OUTPUT_TOKENS);
  const safeTemperature = typeof temperature === 'number' && Number.isFinite(temperature) ? Math.min(Math.max(temperature, 0), 2) : 0.2;

  // Chấp nhận cả model dạng vendor/model của OpenRouter (vd. openai/gpt-4.1-mini): so khớp phần cuối sau dấu '/'
  const modelAllowed = typeof model === 'string' && (ALLOWED_MODELS.has(model) || ALLOWED_MODELS.has(model.split('/').pop() || ''));
  const selectedModel = trialMode ? TRIAL_MODEL : modelAllowed ? model : DEFAULT_MODEL;
  if (model && !modelAllowed) {
    console.warn(`[api/ai/chat] Model "${model}" không nằm trong danh sách cho phép, dùng ${DEFAULT_MODEL}.`);
  }

  // 4. Key được dùng: key chia sẻ riêng trước, rồi key toàn hệ thống (xoay vòng trong từng nhóm)
  const systemKeys: Array<{ id: string; value: string; name?: string }> = orderKeys(access.mine, access.pool, roundRobinCounter++) as any;

  // v10.4: model OpenAI có suy nghĩ (gpt-5.x / gpt-6.x / o-series) không nhận temperature và max_tokens
  const isOpenAIReasoning = /^(gpt-5|gpt-6|o\d)/i.test(String(selectedModel).split('/').pop() || '');
  const requestPayload = {
    model: selectedModel,
    messages,
    stream: Boolean(stream),
    ...(isOpenAIReasoning ? { max_completion_tokens: cappedMaxTokens } : { temperature: safeTemperature, max_tokens: cappedMaxTokens }),
    // Giảm "suy nghĩ" của model để tiết kiệm token/thời gian (chỉ nhận giá trị hợp lệ)
    ...(['none', 'minimal', 'low', 'medium', 'high'].includes(reasoning_effort) ? { reasoning_effort } : {}),
    // Chỉ chuyển tiếp chế độ JSON đơn giản (dịch giữ định dạng)
    ...(response_format?.type === 'json_object' ? { response_format: { type: 'json_object' } } : {})
  };

  // v12.22: dịch thử luôn chạy Gemini Flash-Lite, "suy nghĩ" thấp nhất
  if (trialMode) (requestPayload as any).reasoning_effort = 'minimal';

  // v10.4: xin hạn mức (nguyên tử qua Firestore): tần suất / số yêu cầu đồng thời / token trong ngày
  const est = estimateTokens(messages, cappedMaxTokens);
  let trialNewPage = false;
  if (trialMode) {
    const t = await claimTrial(adminDb, uid, trialPageId, est.total, trialCfg);
    if (t.ok === false) return res.status(t.status).json({ error: t.error, reason: t.reason });
    trialNewPage = t.newPage;
    res.setHeader?.("X-MT-Trial-Left", String(t.left));
  }
  // Level 5–6 (Quản trị): không giới hạn tháng, nới tần suất. Số luồng theo cấp (levels.ts).
  const isAdmin = isPrimaryAdmin || effectiveLevel >= 5;
  const effectiveMaxConcurrent = Math.max(AI_MAX_CONCURRENT, capsFor(effectiveLevel).maxThreads);
  const effectiveRatePerMin = isAdmin ? 1200 : undefined;
  // v10.6: báo giới hạn đồng thời cho trình duyệt (bộ điều tiết phía máy đặt trần theo số này)
  res.setHeader?.("X-AI-Concurrency-Limit", String(effectiveMaxConcurrent));
  const ticket = await acquireQuota(adminDb, uid, est.total, {
    unlimitedDaily: isPrimaryAdmin,
    maxConcurrent: effectiveMaxConcurrent,
    ratePerMin: effectiveRatePerMin,
    // Hạn mức tháng theo gói/ghi đè của admin (0 = không giới hạn). Admin không bị giới hạn.
    monthlyLimit: isAdmin ? 0
      // v12.20: Level 1–3 dùng key toàn hệ thống (không có key riêng) → theo hạn mức gói khởi điểm
      : (effectiveLevel < 4 && !access.mine.length && typeof userProfile?.monthlyTokenLimit !== "number")
        ? monthlyTokenLimitFor({ level: 4 }, 4)
        : monthlyTokenLimitFor(userProfile, effectiveLevel),
  });
  if (isDenied(ticket)) {
    if (trialMode && trialNewPage) await refundTrialPage(adminDb, uid, trialPageId);
    res.setHeader?.("Retry-After", String(ticket.retryAfter));
    return res.status(ticket.status).json({ error: ticket.error, reason: ticket.reason });
  }
  let usage: { input: number; output: number } | null = null;
  // v10.6: trả slot "đang chạy" NGAY TRƯỚC khi gửi kết quả về trình duyệt. Trước đây trả slot sau khi đã gửi →
  // trình duyệt nhận kết quả, gửi yêu cầu kế tiếp trong lúc server chưa trừ inflight → bị 429 "quá nhiều yêu cầu"
  // dù thực tế chưa tới 6 yêu cầu.
  let released = false;
  const releaseOnce = async () => {
    if (released) return;
    released = true;
    await releaseQuota(adminDb, ticket, usage, est.input);
  };
  try {
    const out = await forwardUpstream();
    // v12.22: trang dịch thử mới mà mọi key đều lỗi → trả lại lượt trang đó
    if (trialMode && trialNewPage && (res.statusCode === 429 || res.statusCode >= 500)) await refundTrialPage(adminDb, uid, trialPageId);
    return out;
  } finally {
    await releaseOnce();
  }

  async function forwardUpstream() {
  // Chưa gọi được nhà cung cấp → không tính token; luồng bắt đầu → coi như đã tốn phần vào cho tới khi biết số thật
  usage = { input: 0, output: 0 };
  // 5. Execute Upstream Request with Key Rotation
  // v11.20: không còn cổng cứng — chỉ dùng SYSTEM_AI_BASE_URL nếu quản trị viên đặt (đúng mô tả .env.example)
  const envBase = String(process.env.SYSTEM_AI_BASE_URL || "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  const defaultBaseUrl = envBase && isSafeBaseUrl(envBase) ? envBase : "";
  // Mỗi key hệ thống có thể thuộc nhà cung cấp khác nhau (ShopAIKey/OpenRouter/Coarena/OpenAI/custom):
  // trường tuỳ chọn `baseUrl` trên tài liệu key quyết định điểm gọi; để trống thì dùng mặc định của máy chủ.
  const resolveKeyBaseUrl = (keyObj: any): string => {
    // Ưu tiên Base URL của key → preset theo nhà cung cấp của key → biến môi trường/mặc định
    const viaProvider = resolveSystemKeyBaseUrl(keyObj);
    if (viaProvider) return viaProvider;
    const raw = String(keyObj?.baseUrl || "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
    if (!raw) return defaultBaseUrl;
    try {
      const u = new URL(raw);
      if (!isSafeBaseUrl(raw)) return defaultBaseUrl; // v11.8: chống SSRF
      return u.toString().replace(/\/+$/, "");
    } catch { return defaultBaseUrl; }
  };
  // v12.20.2: mỗi key một nhà cung cấp → đổi tên model (và tham số của model OpenAI có suy nghĩ) cho đúng key đó
  const payloadFor = (keyObj: any, base: string) => {
    const prov = providerOfKey(keyObj, base);
    const m = modelForProvider(prov, selectedModel);
    if (m === selectedModel) return requestPayload;
    const reasoning = isOpenAIReasoningModel(m);
    const { temperature: _t, max_tokens: _mt, max_completion_tokens: _mct, reasoning_effort: _re, ...rest } = requestPayload as any;
    return {
      ...rest, model: m,
      ...(reasoning ? { max_completion_tokens: cappedMaxTokens } : { temperature: safeTemperature, max_tokens: cappedMaxTokens }),
      ...(reasoning && (requestPayload as any).reasoning_effort ? { reasoning_effort: (requestPayload as any).reasoning_effort } : {}),
      // v12.21.2: key Google Gemini — giữ "suy nghĩ" ở mức thấp nhất cho nhanh như dịch bằng key Gemini thường
      ...(prov === 'gemini' && /^gemini-3/.test(m) ? { reasoning_effort: 'minimal' } : prov === 'gemini' && /^gemini-2\.5-flash(?!-lite)/.test(m) ? { reasoning_effort: 'none' } : {}),
    };
  };
  const providerHeadersFor = (base: string): Record<string, string> => {
    let host = '';
    try { host = new URL(base).hostname.toLowerCase(); } catch { /* ignore */ }
    if (host === 'openrouter.ai') {
      return { 'HTTP-Referer': process.env.SYSTEM_AI_HTTP_REFERER || String((req as any).headers?.origin || 'https://www.medtran.top'), 'X-Title': 'MedTran' };
    }
    return {};
  };
  const isStream = Boolean(stream);

  let lastErrorMsg = "";
  const abortController = new AbortController();
  res.on?.('close', () => {
    if (!res.writableEnded) abortController.abort();
  });
  const failStatuses: number[] = [];
  const startIndex = 0; // v12.20: đã xếp thứ tự (key riêng trước) ở orderKeys

  for (let attempt = 0; attempt < systemKeys.length; attempt++) {
    const keyObj = systemKeys[(startIndex + attempt) % systemKeys.length];
    const apiKey = (keyObj.value || "").trim();
    if (!apiKey) continue;

    const maskedKey = `#${(startIndex + attempt) % systemKeys.length + 1}`; // v12.20: không ghi ký tự nào của key vào nhật ký

    const keyBaseUrl = resolveKeyBaseUrl(keyObj);
    if (!keyBaseUrl) { console.warn(`[api/ai/chat] Key ${maskedKey} chưa có nhà cung cấp / Base URL — bỏ qua`); continue; }
    const targetUrl = `${keyBaseUrl}/chat/completions`;
    try {
      const upstreamRes = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
          ...providerHeadersFor(keyBaseUrl)
        },
        body: JSON.stringify(payloadFor(keyObj, keyBaseUrl)),
        signal: abortController.signal,
        redirect: 'error' // v11.10: không theo chuyển hướng (chống SSRF qua redirect)
      });

      if (!upstreamRes.ok) {
        const errText = await upstreamRes.text().catch(() => "");
        console.warn(`[api/ai/chat] Key ${maskedKey} returned status ${upstreamRes.status}: ${redactKeys(errText.substring(0, 150))}`);
        
        // Key hệ thống hỏng (401/403), hết số dư (402), hết lượt (429), máy chủ lỗi (5xx) → thử key hệ thống kế tiếp
        if ([401, 402, 403, 429].includes(upstreamRes.status) || upstreamRes.status >= 500) {
          lastErrorMsg = `Upstream status ${upstreamRes.status}: ${redactKeys(errText.substring(0, 100))}`;
          failStatuses.push(upstreamRes.status);
          continue;
        }

        // Lỗi do yêu cầu (400/404/413…) → trả về nguyên mã; KHÔNG trả 403 để trình duyệt không hiểu nhầm là "chưa đủ Level"
        return res.status(upstreamRes.status === 403 ? 502 : upstreamRes.status).json({
          error: `Lỗi từ AI Provider (${upstreamRes.status}): ${safeUpstreamText(errText)}`
        });
      }

      if (isStream) {
        usage = null;
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders?.();

        // v10.4: đếm token ra của luồng (usage nếu nhà cung cấp gửi kèm, không thì ước tính theo số ký tự nội dung)
        let outChars = 0;
        let streamUsage: { input: number; output: number } | null = null;
        let pending = "";
        const decoder = new TextDecoder();
        const scan = (chunk: string) => {
          pending += chunk;
          const lines = pending.split("\n");
          pending = lines.pop() || "";
          for (const line of lines) {
            const t = line.trim();
            if (!t.startsWith("data:")) continue;
            const payload = t.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;
            try {
              const j = JSON.parse(payload);
              const u = usageFromJson(j);
              if (u) streamUsage = u;
              const delta = j?.choices?.[0]?.delta;
              if (typeof delta?.content === "string") outChars += delta.content.length;
              if (typeof delta?.reasoning_content === "string") outChars += delta.reasoning_content.length;
            } catch { /* dòng không phải JSON */ }
          }
        };
        if (upstreamRes.body) {
          const reader = upstreamRes.body.getReader();
          while (true) {
            if (abortController.signal.aborted) {
              await reader.cancel().catch(() => {});
              // v11.17: người dùng ngắt giữa chừng → tính đủ phần đã đặt chỗ (nhà cung cấp vẫn tính tiền phần đã sinh)
              usage = usageOnAbort(est, streamUsage);
              await releaseOnce();
              if (!res.writableEnded) res.end();
              return;
            }
            const { done, value } = await reader.read();
            if (done) break;
            res.write(value);
            try { scan(decoder.decode(value, { stream: true })); } catch { /* */ }
          }
        }
        usage = streamUsage || { input: est.input, output: Math.ceil(outChars / 3) };
        await releaseOnce();
        res.end();
        return;
      } else {
        // v10.3: JSON.parse an toàn
        const json = await upstreamRes.json().catch(() => null);
        if (!json) return res.status(502).json({ error: "AI Provider trả về dữ liệu không hợp lệ." });
        usage = usageFromJson(json) || { input: est.input, output: Math.ceil(String(json?.choices?.[0]?.message?.content || "").length / 3) };
        await releaseOnce();
        return res.status(200).json(json);
      }
    } catch (fetchErr: any) {
      if (fetchErr.name === 'AbortError' || abortController.signal.aborted) {
        console.log('[api/ai/chat] Client closed request.');
        // v11.17: yêu cầu đã gửi tới nhà cung cấp → vẫn tính vào hạn mức (trước đây usage = null → chỉ trừ phần đầu vào)
        usage = usageOnAbort(est, usage);
        if (!res.headersSent) res.status(499).end();
        else if (!res.writableEnded) res.end();
        return;
      }
      console.warn(`[api/ai/chat] Network error with key ${maskedKey}:`, redactKeys(fetchErr.message));
      lastErrorMsg = fetchErr.message;
      // Luồng đã bắt đầu gửi cho trình duyệt → không thể thử key khác; báo lỗi trong luồng rồi kết thúc.
      if (res.headersSent) {
        if (!res.writableEnded) {
          try { res.write(`data: ${JSON.stringify({ error: { message: "Luồng dữ liệu từ AI Provider bị gián đoạn." } })}\n\n`); } catch { /* */ }
          res.end();
        }
        return;
      }
      continue;
    }
  }

  // Mọi key chỉ đang hết lượt tạm thời → trả 429 + Retry-After để trình duyệt tự giãn nhịp gửi (trước đây trả 502)
  if (failStatuses.length > 0 && failStatuses.every(st => st === 429)) {
    res.setHeader?.("Retry-After", "5");
    return res.status(429).json({
      reason: "upstream",
      error: "Các API Key hệ thống đang hết lượt tạm thời (429). Vui lòng thử lại sau ít giây."
    });
  }
  const allRejected = failStatuses.length > 0 && failStatuses.every(st => st === 401 || st === 403 || st === 402);
  if (lastErrorMsg) console.warn(`[api/ai/chat] All system keys failed: ${lastErrorMsg}`);
  return res.status(502).json({
    error: allRejected
      ? "Tất cả API Key hệ thống bị nhà cung cấp AI (AI Provider) từ chối (sai key / hết số dư). Quản trị viên cần kiểm tra kho key hệ thống."
      : "Tất cả các API Key hệ thống hiện đang bận hoặc quá tải. Vui lòng thử lại sau."
    // v10.3: không trả chi tiết lỗi upstream (lastErrorMsg chỉ ghi log)
  });
  }
}
