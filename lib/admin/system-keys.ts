import { FieldValue } from "firebase-admin/firestore";
import { isSafeBaseUrlResolved } from "../../api/_safeUrl.js";
import { CustomRequest } from "../firebaseAdmin.js";
import { checkAdmin, maskKeyServer, requireAdminDb, sendApiError } from "../../api/_utils.js";
import { resolveSystemKeyBaseUrl, SERVER_PROVIDER_PRESETS } from "../../api/_providers.js";

/**
 * Kho key hệ thống — CHỈ Quản trị viên (Level 5).
 * Trình duyệt không còn đọc/ghi collection systemShopAiKeys trực tiếp (rules chặn hoàn toàn);
 * mọi thao tác đi qua API này và máy chủ KHÔNG BAO GIỜ trả giá trị key đầy đủ (chỉ 4 ký tự cuối).
 *
 * GET  → { keys: [{ id, name, engine, provider, baseUrl, isActive, status, latencyMs, masked, createdAt }] }
 * POST { action: 'add', name, value, provider, baseUrl, isActive }
 * POST { action: 'update', id, name?, value? (để trống = giữ key cũ), provider?, baseUrl?, isActive? }
 * POST { action: 'toggle', id } | { action: 'delete', id } | { action: 'test', id }
 * POST { action: 'reveal', id } → { value } — chỉ Level 5, mỗi lần xem/sao chép đều ghi dấu (lastRevealedAt/By)
 */
const PROVIDERS = new Set([...Object.keys(SERVER_PROVIDER_PRESETS), "custom"]);
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const TEST_MODEL: Record<string, string> = {
  openrouter: "openai/gpt-4.1-mini",
  coarena: "gemini-3-8-flash",
  groq: "llama-3.1-8b-instant",
  deepseek: "deepseek-chat",
  together: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
};

const cleanStr = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// v11.8: chống SSRF — https công khai, không trỏ vào localhost / IP nội bộ / metadata (kể cả sau khi tra DNS)
const validBaseUrl = (raw: string): Promise<boolean> => isSafeBaseUrlResolved(raw);

const toPublic = (id: string, d: any) => ({
  id,
  name: String(d?.name || "Key hệ thống"),
  engine: String(d?.engine || "shopaikey"),
  provider: String(d?.provider || ""),
  baseUrl: String(d?.baseUrl || ""),
  isActive: d?.isActive === true,
  status: d?.status === "error" ? "error" : "active",
  latencyMs: typeof d?.latencyMs === "number" ? d.latencyMs : null,
  masked: maskKeyServer(d?.value),
  createdAt: d?.createdAt?.toDate ? d.createdAt.toDate().toISOString() : (typeof d?.createdAt === "string" ? d.createdAt : null),
});

export default async function handler(req: CustomRequest, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  try {
    const caller: any = await checkAdmin(req);
    const db = requireAdminDb();
    const col = db.collection("systemShopAiKeys");

    if (req.method === "GET") {
      const snap = await col.get();
      const keys = snap.docs.map((d: any) => toPublic(d.id, d.data()));
      keys.sort((a: any, b: any) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
      return res.status(200).json({ keys });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const action = String(body.action || "");

    if (action === "add") {
      const value = cleanStr(body.value, 4096);
      if (!value || /\s/.test(value)) return res.status(400).json({ error: "Giá trị key không hợp lệ." });
      const provider = PROVIDERS.has(String(body.provider)) ? String(body.provider) : "shopaikey";
      const baseUrl = cleanStr(body.baseUrl, 512).replace(/\/+$/, "");
      if (!(await validBaseUrl(baseUrl))) return res.status(400).json({ error: "Base URL phải là địa chỉ https công khai hợp lệ (không dùng localhost, IP nội bộ hay cổng lạ)." });
      if (provider === "custom" && !baseUrl) return res.status(400).json({ error: "Nhà cung cấp tuỳ chỉnh cần Base URL." });
      const dup = await col.where("value", "==", value).limit(1).get();
      if (!dup.empty) return res.status(409).json({ error: "Key này đã có trong kho hệ thống." });
      const ref = await col.add({
        name: cleanStr(body.name, 128) || "Key hệ thống",
        value,
        engine: "shopaikey",
        provider,
        baseUrl,
        isActive: body.isActive !== false,
        status: "active",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return res.status(200).json({ success: true, id: ref.id });
    }

    const id = String(body.id || "");
    if (!ID_RE.test(id)) return res.status(400).json({ error: "Thiếu mã key." });
    const ref = col.doc(id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Không tìm thấy key." });
    const cur = snap.data() || {};

    if (action === "reveal") {
      // Quản trị viên (Level 5) xem/sao chép key: chỉ trả khi được yêu cầu rõ, không lưu đệm, có ghi dấu
      await ref.update({ lastRevealedAt: FieldValue.serverTimestamp(), lastRevealedBy: String(caller?.uid || "") });
      console.info(`[system-keys] Key ${id} được xem bởi ${caller?.uid || "?"}`);
      return res.status(200).json({ value: String(cur.value || "") });
    }

    if (action === "toggle") {
      await ref.update({ isActive: cur.isActive !== true, updatedAt: FieldValue.serverTimestamp() });
      return res.status(200).json({ success: true, isActive: cur.isActive !== true });
    }

    if (action === "delete") {
      await ref.delete();
      return res.status(200).json({ success: true });
    }

    if (action === "update") {
      const patch: any = { updatedAt: FieldValue.serverTimestamp() };
      if (typeof body.name === "string") patch.name = cleanStr(body.name, 128) || "Key hệ thống";
      const value = cleanStr(body.value, 4096);
      if (value) {
        if (/\s/.test(value)) return res.status(400).json({ error: "Giá trị key không hợp lệ." });
        patch.value = value;
        patch.status = "active";
      }
      if (typeof body.provider === "string") patch.provider = PROVIDERS.has(body.provider) ? body.provider : "shopaikey";
      if (typeof body.baseUrl === "string") {
        const b = cleanStr(body.baseUrl, 512).replace(/\/+$/, "");
        if (!(await validBaseUrl(b))) return res.status(400).json({ error: "Base URL phải là địa chỉ https công khai hợp lệ (không dùng localhost, IP nội bộ hay cổng lạ)." });
        patch.baseUrl = b;
      }
      if (typeof body.isActive === "boolean") patch.isActive = body.isActive;
      await ref.update(patch);
      return res.status(200).json({ success: true });
    }

    if (action === "test") {
      // v11.20: không còn cổng cứng; thiếu nhà cung cấp/Base URL → báo rõ
      const base = resolveSystemKeyBaseUrl(cur) || String(process.env.SYSTEM_AI_BASE_URL || "").trim().replace(/\/+$/, "");
      if (!base) return res.status(400).json({ error: "Key này chưa chọn nhà cung cấp hoặc chưa có Base URL." });
      const provider = String(cur.provider || "").toLowerCase();
      const model = TEST_MODEL[provider] || String(process.env.SYSTEM_AI_DEFAULT_MODEL || "gpt-4.1-mini");
      const started = Date.now();
      let ok = false;
      let message = "";
      try {
        const r = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${String(cur.value || "").trim()}` },
          body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply with: OK" }], max_tokens: 5 }),
          signal: AbortSignal.timeout(20_000),
          redirect: "error",
        });
        if (r.ok) { ok = true; message = "Hoạt động tốt"; }
        else if (r.status === 401 || r.status === 403) message = `Key bị từ chối (${r.status})`;
        else if (r.status === 402) message = "Hết số dư (402)";
        else if (r.status === 429) { ok = true; message = "Key hợp lệ nhưng đang hết lượt tạm thời (429)"; }
        else if (r.status === 400 || r.status === 404) { ok = true; message = `Key hợp lệ; model thử "${model}" không có ở nhà cung cấp này (${r.status})`; }
        else message = `Nhà cung cấp lỗi (${r.status})`;
      } catch (e: any) {
        message = e?.name === "TimeoutError" ? "Quá thời gian chờ (20 giây)" : "Không kết nối được nhà cung cấp";
      }
      const latencyMs = Date.now() - started;
      await ref.update({ status: ok ? "active" : "error", lastTestedAt: FieldValue.serverTimestamp(), latencyMs });
      return res.status(200).json({ success: ok, latencyMs, message });
    }

    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) {
    return sendApiError(res, err);
  }
}
