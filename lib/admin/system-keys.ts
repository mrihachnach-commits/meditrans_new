import { FieldValue } from "firebase-admin/firestore";
import { memo } from "../cache/memo.js";
import { forgetSystemKeys, bumpSystemKeysVersion } from "../systemKeys/activeKeys.js";
import { isSafeBaseUrlResolved } from "../../api/_safeUrl.js";
import { CustomRequest } from "../firebaseAdmin.js";
import { checkAdmin, maskKeyServer, requireAdminDb, sendApiError } from "../../api/_utils.js";
import { resolveSystemKeyBaseUrl, SERVER_PROVIDER_PRESETS, providerOfKey, modelForProvider, isOpenAIReasoningModel, isGoogleKeyValue } from "../../api/_providers.js";
import { redactKeys } from "../../src/utils/redactKeys.js";
import { getEffectiveUserLevel } from "../../src/types.js";
import { assertPerm } from "./perms.js";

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
 * v12.20: POST { action: 'share', id, scope: 'none'|'all'|'users', minLevel?, assignees?: uid[] }
 *   none  = chưa chia sẻ (cất kho, không ai dùng)
 *   all   = toàn hệ thống: mọi tài khoản từ Level `minLevel` (mặc định 4) trở lên
 *   users = từng người cụ thể (mọi Level) — người nhận chỉ được báo "được chia sẻ key hệ thống", không biết số key hay giá trị
 *   Key cũ chưa có `scope` = 'all' từ Level 4 (giữ nguyên hành vi trước v12.20).
 */
/** v12.22.1: nhóm dịch thử — chỉ key Google Gemini (dịch thử chạy Gemini Flash-Lite) */
export const isGeminiKeyDoc = (d: any) => isGoogleKeyValue(d?.value) || String(d?.provider || "") === "gemini";
export const keyTrial = (d: any) => d?.trial === true && isGeminiKeyDoc(d);
export const keyScope = (d: any): "none" | "all" | "users" => (d?.scope === "none" || d?.scope === "users" ? d.scope : "all");
export const keyMinLevel = (d: any): number => { const n = Math.floor(Number(d?.minLevel)); return n >= 1 && n <= 6 ? n : 4; };
export const keyAssignees = (d: any): string[] => (Array.isArray(d?.assignees) ? d.assignees.map(String) : []);
const MAX_ASSIGNEES = 200;

function shareNotice(gained: boolean) {
  return gained
    ? { kind: "account", status: "up", title: "Bạn được chia sẻ key hệ thống",
        body: "Quản trị viên đã chia sẻ key hệ thống của MedTran cho bạn. Mở Kho API Key, chọn \"[Hệ thống] Key Hệ Thống\" để dịch như key bình thường. Key được giữ bí mật trên máy chủ.",
        read: false, createdAt: FieldValue.serverTimestamp() }
    : { kind: "account", status: "changed", title: "Key hệ thống không còn được chia sẻ",
        body: "Quản trị viên đã ngừng chia sẻ key hệ thống cho bạn. Hãy dùng key của bạn trong Kho API Key, hoặc liên hệ quản trị viên.",
        read: false, createdAt: FieldValue.serverTimestamp() };
}
/** Báo cho người mới có / vừa mất quyền dùng key hệ thống được chia sẻ riêng (không nói số key) */
async function notifyShareChanges(db: any, before: Map<string, number>, after: Map<string, number>) {
  const batch = db.batch();
  let n = 0;
  for (const uid of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(uid) || 0, a = after.get(uid) || 0;
    if (!!b === !!a) continue;
    batch.set(db.collection("users").doc(uid).collection("notifications").doc(), shareNotice(a > 0));
    if (++n >= 400) break;
  }
  if (n) await batch.commit().catch((e: any) => console.warn("[system-keys] notify", e?.message));
}
/** v12.21.3: tên mặc định "Key DDMMYY-NN" (giờ Việt Nam), NN tăng dần, không trùng tên đã có */
function makeNamer(existingNames: string[]) {
  const d = new Date(Date.now() + 7 * 3600e3);
  const tag = `${String(d.getUTCDate()).padStart(2, "0")}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCFullYear()).slice(-2)}`;
  const taken = new Set(existingNames.map(n => n.trim().toLowerCase()));
  let n = 0;
  const re = new RegExp(`^key ${tag}-(\\d+)$`, "i");
  for (const name of existingNames) { const m = name.trim().match(re); if (m) n = Math.max(n, Number(m[1])); }
  return () => {
    let name = "";
    do { n++; name = `Key ${tag}-${String(n).padStart(2, "0")}`; } while (taken.has(name.toLowerCase()));
    taken.add(name.toLowerCase());
    return name;
  };
}

/** Nhận diện nhà cung cấp theo tiền tố; null = mơ hồ (sk-…) → cần dò */
export function providerByPrefix(v: string): string | null {
  const k = v.trim();
  if (/^(AIza|AQ\.)/.test(k)) return "gemini";
  if (/^sk-or-/i.test(k)) return "openrouter";
  if (/^sk-proj-|^sk-svcacct-|^sk-admin-/i.test(k)) return "openai";
  if (/^gsk_/i.test(k)) return "groq";
  if (/^xai-/i.test(k)) return "custom-xai";
  return null;
}
/** Key mơ hồ: thử /models lần lượt các nhà cung cấp, nhà nào trả 200 là của nhà đó */
async function probeProvider(value: string): Promise<string | null> {
  const order = ["shopaikey", "coarena", "openai", "deepseek", "together", "openrouter", "groq"];
  const results = await Promise.all(order.map(async id => {
    const base = SERVER_PROVIDER_PRESETS[id];
    if (!base) return false;
    try { const r = await fetch(`${base}/models`, { headers: { Authorization: `Bearer ${value}` }, signal: AbortSignal.timeout(8_000), redirect: "error" }); return r.ok; }
    catch { return false; }
  }));
  const i = results.findIndex(Boolean);
  return i >= 0 ? order[i] : null;
}

const countAssigned = (docs: Array<{ id: string; d: any }>) => {
  const m = new Map<string, number>();
  for (const { d } of docs) if (keyScope(d) === "users") for (const u of keyAssignees(d)) m.set(u, (m.get(u) || 0) + 1);
  return m;
};
const PROVIDERS = new Set([...Object.keys(SERVER_PROVIDER_PRESETS), "custom"]);
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const TEST_MODEL: Record<string, string> = {
  gemini: "gemini-3.1-flash-lite",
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
  // v12.21.2: key Google (AIza…) luôn là Google Gemini (key cũ lỡ lưu OpenAI cũng hiện đúng và chạy đúng)
  provider: isGoogleKeyValue(d?.value) ? "gemini" : String(d?.provider || ""),
  baseUrl: isGoogleKeyValue(d?.value) ? "" : String(d?.baseUrl || ""),
  isActive: d?.isActive === true,
  status: d?.status === "error" ? "error" : "active",
  latencyMs: typeof d?.latencyMs === "number" ? d.latencyMs : null,
  masked: maskKeyServer(d?.value),
  lastTestMessage: String(d?.lastTestMessage || ""),
  scope: keyScope(d),
  trial: keyTrial(d),
  minLevel: keyMinLevel(d),
  assignees: keyAssignees(d).map((uid: string) => ({ uid, email: String(d?.assigneeInfo?.[uid]?.e || ""), name: String(d?.assigneeInfo?.[uid]?.n || "") })),
  sharedAt: d?.sharedAt?.toDate ? d.sharedAt.toDate().toISOString() : null,
  createdAt: d?.createdAt?.toDate ? d.createdAt.toDate().toISOString() : (typeof d?.createdAt === "string" ? d.createdAt : null),
});

export default async function handler(req: CustomRequest, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  try {
    const caller: any = await checkAdmin(req);
    const db = requireAdminDb();
    const col = db.collection("systemShopAiKeys");

    if (req.method !== "GET") forgetSystemKeys(); // v19.7: sửa key → máy chủ này đọc lại danh sách key đang bật ngay
    if (req.method === "GET") {
      const [snap, us] = await Promise.all([col.get(), memo<any>("users:sk", 120_000, () => db.collection("users").select("email", "displayName", "level", "levelExpiresAt", "role", "isBlocked").get())]); // v19.7: đệm 2 phút
      const keys = snap.docs.map((d: any) => toPublic(d.id, d.data()));
      keys.sort((a: any, b: any) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
      // danh sách để chọn người nhận (không cần quyền "Tài khoản")
      const users = us.docs.map((d: any) => {
        const x = d.data() || {};
        return { uid: d.id, email: String(x.email || ""), name: String(x.displayName || ""), level: getEffectiveUserLevel(x as any, false), blocked: x.isBlocked === true };
      }).filter((u: any) => u.email);
      const staff = (req as any).staff;
      return res.status(200).json({ keys, users, canReveal: !staff || staff.primary || staff.perms?.includes("syskeys_reveal") });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const action = String(body.action || "");

    if (action === "bulkAdd") {
      // v12.21.3: thêm nhiều key một lúc. Mỗi dòng: "key" hoặc "nhà-cung-cấp | key" hoặc "tên | key".
      const lines: string[] = Array.isArray(body.lines) ? body.lines.map((x: any) => String(x || "")).slice(0, 60) : [];
      const fallback = PROVIDERS.has(String(body.fallbackProvider)) && body.fallbackProvider !== "custom" ? String(body.fallbackProvider) : "shopaikey";
      const scope = body.scope === "all" ? "all" : "none";
      const all = (await col.get()).docs.map((d: any) => d.data() || {});
      const have = new Set(all.map((x: any) => String(x.value || "").trim()));
      const nextName = makeNamer(all.map((x: any) => String(x.name || "")));
      const parsed: Array<{ value: string; provider: string | null; name: string; line: number }> = [];
      const out: any[] = [];
      lines.forEach((raw, i) => {
        const line = raw.trim();
        if (!line || line.startsWith("#")) return;
        const parts = line.split("|").map(p => p.trim()).filter(Boolean);
        const value = parts[parts.length - 1] || "";
        const head = parts.length > 1 ? parts[0] : "";
        const headProv = head && PROVIDERS.has(head.toLowerCase()) && head.toLowerCase() !== "custom" ? head.toLowerCase() : null;
        if (!value || /\s/.test(value) || value.length < 12 || value.length > 4096) { out.push({ line: i + 1, ok: false, reason: "Không phải key hợp lệ" }); return; }
        if (have.has(value) || parsed.some(p => p.value === value)) { out.push({ line: i + 1, ok: false, reason: "Trùng key đã có" }); return; }
        parsed.push({ value, provider: headProv, name: headProv ? "" : head.slice(0, 128), line: i + 1 });
      });
      // nhận diện: chỉ định ở đầu dòng → tiền tố key → dò /models (5 key một lượt) → nhà cung cấp mặc định đã chọn
      const how: Record<number, string> = {};
      for (const p of parsed) {
        if (p.provider) { how[p.line] = "ghi ở đầu dòng"; continue; }
        const pre = providerByPrefix(p.value);
        if (pre && pre !== "custom-xai") { p.provider = pre; how[p.line] = "theo tiền tố key"; }
      }
      const ambiguous = parsed.filter(p => !p.provider);
      for (let i = 0; i < ambiguous.length; i += 5) {
        await Promise.all(ambiguous.slice(i, i + 5).map(async p => {
          const found = await probeProvider(p.value);
          p.provider = found || fallback;
          how[p.line] = found ? "dò thấy key dùng được" : "không dò được → mặc định";
        }));
      }
      for (const p of parsed) {
        const name = p.name || nextName();
        const ref = await col.add({
          name, value: p.value, engine: "shopaikey", provider: p.provider, baseUrl: "",
          isActive: body.isActive !== false, scope, minLevel: 4, assignees: [], status: "active",
          trial: body.trial === true && (p.provider === "gemini" || isGoogleKeyValue(p.value)),
          createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        });
        have.add(p.value);
        out.push({ line: p.line, ok: true, id: ref.id, name, provider: p.provider, how: how[p.line], masked: maskKeyServer(p.value), trial: body.trial === true && (p.provider === "gemini" || isGoogleKeyValue(p.value)) });
      }
      out.sort((a, b) => a.line - b.line);
      const added = out.filter(o => o.ok).length;
      (req as any).auditSummary = `Thêm hàng loạt ${added} key hệ thống (${out.length - added} dòng bỏ qua)`;
      return res.status(200).json({ success: true, added, results: out });
    }

    if (action === "bulk") {
      // v12.21.3: thao tác cho nhiều key đã chọn: enable | disable | delete | scope (none / all)
      const ids: string[] = Array.isArray(body.ids) ? [...new Set<string>(body.ids.map(String).filter((x: string) => ID_RE.test(x)))].slice(0, 500) : [];
      const op = String(body.op || "");
      if (!ids.length) return res.status(400).json({ error: "Chưa chọn key nào." });
      if (!["enable", "disable", "delete", "scope", "trial"].includes(op)) return res.status(400).json({ error: "Thao tác không hợp lệ." });
      const all = (await col.get()).docs.map((d: any) => ({ id: d.id, d: d.data() || {} }));
      const target = all.filter(k => ids.includes(k.id));
      const before = countAssigned(all);
      const scope = body.scope === "all" ? "all" : "none";
      const minLevel = Math.min(6, Math.max(1, Math.floor(Number(body.minLevel)) || 4));
      if (op === "trial") {
        // v12.22.1: thêm / bỏ khỏi nhóm dịch thử — độc lập với chia sẻ; chỉ key Gemini vào được nhóm
        const on = body.trial === true;
        const ok = on ? target.filter(k => isGeminiKeyDoc(k.d)) : target;
        for (let i = 0; i < ok.length; i += 400) {
          const b = db.batch();
          for (const k of ok.slice(i, i + 400)) b.update(col.doc(k.id), { trial: on, updatedAt: FieldValue.serverTimestamp() });
          await b.commit();
        }
        (req as any).auditSummary = `${on ? "Thêm" : "Bỏ"} ${ok.length} key ${on ? "vào" : "khỏi"} nhóm dịch thử`;
        return res.status(200).json({ success: true, count: ok.length, skipped: target.length - ok.length });
      }
      for (let i = 0; i < target.length; i += 400) {
        const b = db.batch();
        for (const k of target.slice(i, i + 400)) {
          const ref = col.doc(k.id);
          if (op === "delete") b.delete(ref);
          else if (op === "enable" || op === "disable") b.update(ref, { isActive: op === "enable", updatedAt: FieldValue.serverTimestamp() });
          else b.update(ref, { scope, minLevel, assignees: [], assigneeInfo: {}, sharedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
        }
        await b.commit();
      }
      if (op === "delete" || op === "scope") {
        const after = countAssigned(op === "delete" ? all.filter(k => !ids.includes(k.id)) : all.map(k => (ids.includes(k.id) ? { id: k.id, d: { ...k.d, scope, assignees: [] } } : k)));
        await notifyShareChanges(db, before, after);
      }
      const label = op === "enable" ? "Bật" : op === "disable" ? "Tắt" : op === "delete" ? "Xoá" : scope === "all" ? `Chia sẻ toàn hệ thống từ Level ${minLevel}` : "Cất kho (thu hồi chia sẻ)";
      (req as any).auditSummary = `${label} ${target.length} key hệ thống`;
      return res.status(200).json({ success: true, count: target.length });
    }

    if (action === "add") {
      const value = cleanStr(body.value, 4096);
      if (!value || /\s/.test(value)) return res.status(400).json({ error: "Giá trị key không hợp lệ." });
      const provider = isGoogleKeyValue(body.value) ? "gemini" : PROVIDERS.has(String(body.provider)) ? String(body.provider) : "shopaikey";
      const baseUrl = cleanStr(body.baseUrl, 512).replace(/\/+$/, "");
      if (!(await validBaseUrl(baseUrl))) return res.status(400).json({ error: "Base URL phải là địa chỉ https công khai hợp lệ (không dùng localhost, IP nội bộ hay cổng lạ)." });
      if (provider === "custom" && !baseUrl) return res.status(400).json({ error: "Nhà cung cấp tuỳ chỉnh cần Base URL." });
      const dup = await col.where("value", "==", value).limit(1).get();
      if (!dup.empty) return res.status(409).json({ error: "Key này đã có trong kho hệ thống." });
      const autoName = cleanStr(body.name, 128) || makeNamer((await col.select("name").get()).docs.map((d: any) => String(d.data()?.name || "")))();
      const ref = await col.add({
        name: autoName,
        value,
        engine: "shopaikey",
        provider,
        baseUrl,
        isActive: body.isActive !== false,
        // v12.20: key mới mặc định "chưa chia sẻ" để quản trị chia cho từng người, tránh nhiều người dùng chung một key
        scope: body.scope === "all" ? "all" : "none",
        trial: body.trial === true && provider === "gemini",
        minLevel: Math.min(6, Math.max(1, Math.floor(Number(body.minLevel)) || 4)),
        assignees: [],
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

    if (action === "share") {
      const scope = body.scope === "users" || body.scope === "all" ? body.scope : "none";
      const minLevel = Math.min(6, Math.max(1, Math.floor(Number(body.minLevel)) || 4));
      const wanted: string[] = scope === "users" && Array.isArray(body.assignees) ? [...new Set<string>(body.assignees.map(String).filter((u: string) => ID_RE.test(u)))] : [];
      if (wanted.length > MAX_ASSIGNEES) return res.status(400).json({ error: `Mỗi key chia sẻ tối đa ${MAX_ASSIGNEES} người.` });
      if (scope === "users" && !wanted.length) return res.status(400).json({ error: "Chọn ít nhất một người nhận." });
      const info: Record<string, { e: string; n: string }> = {};
      if (wanted.length) {
        const docs = await db.getAll(...wanted.map(u => db.collection("users").doc(u)));
        for (const d of docs) if (d.exists) { const x = d.data() || {}; info[d.id] = { e: String(x.email || "").slice(0, 120), n: String(x.displayName || "").slice(0, 80) }; }
      }
      const assignees = wanted.filter(u => info[u]);
      if (scope === "users" && !assignees.length) return res.status(400).json({ error: "Không tìm thấy tài khoản người nhận." });
      const all = (await col.get()).docs.map((d: any) => ({ id: d.id, d: d.data() }));
      const before = countAssigned(all);
      const patch = { scope, minLevel, assignees, assigneeInfo: info, sharedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
      await ref.update(patch); // update thay nguyên các trường (assignees, assigneeInfo), không gộp người cũ
      const after = countAssigned(all.map(k => (k.id === id ? { id, d: { ...k.d, scope, assignees } } : k)));
      await notifyShareChanges(db, before, after);
      const label = scope === "none" ? "chưa chia sẻ" : scope === "all" ? `toàn hệ thống từ Level ${minLevel}` : `${assignees.length} người: ${assignees.map(u => info[u].e).slice(0, 5).join(", ")}${assignees.length > 5 ? "…" : ""}`;
      (req as any).auditSummary = `Chia sẻ key hệ thống "${String(cur.name || id)}" → ${label}`;
      return res.status(200).json({ success: true });
    }

    if (action === "reveal") {
      if ((req as any).staff) assertPerm((req as any).staff, "syskeys_reveal");
      // Quản trị viên (Level 5) xem/sao chép key: chỉ trả khi được yêu cầu rõ, không lưu đệm, có ghi dấu
      await ref.update({ lastRevealedAt: FieldValue.serverTimestamp(), lastRevealedBy: String(caller?.uid || "") });
      console.info(`[system-keys] Key ${id} được xem bởi ${caller?.uid || "?"}`);
      return res.status(200).json({ value: String(cur.value || "") });
    }

    if (action === "trial") {
      const on = body.trial === true;
      if (on && !isGeminiKeyDoc(cur)) return res.status(400).json({ error: "Chỉ key Google Gemini mới vào được nhóm dịch thử." });
      await ref.update({ trial: on, updatedAt: FieldValue.serverTimestamp() });
      (req as any).auditSummary = `${on ? "Thêm" : "Bỏ"} key "${String(cur.name || id)}" ${on ? "vào" : "khỏi"} nhóm dịch thử`;
      return res.status(200).json({ success: true, trial: on });
    }

    if (action === "toggle") {
      await ref.update({ isActive: cur.isActive !== true, updatedAt: FieldValue.serverTimestamp() });
      return res.status(200).json({ success: true, isActive: cur.isActive !== true });
    }

    if (action === "delete") {
      const all = (await col.get()).docs.map((d: any) => ({ id: d.id, d: d.data() }));
      await ref.delete();
      await notifyShareChanges(db, countAssigned(all), countAssigned(all.filter(k => k.id !== id)));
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
      // v12.20.2: thử như khi dịch thật: kiểm tra key (/models), chọn model mà key có, đọc lỗi của nhà cung cấp,
      // key bị từ chối → dò xem key thuộc nhà cung cấp nào để gợi ý sửa.
      const base = resolveSystemKeyBaseUrl(cur) || String(process.env.SYSTEM_AI_BASE_URL || "").trim().replace(/\/+$/, "");
      if (!base) return res.status(400).json({ error: "Key này chưa chọn nhà cung cấp hoặc chưa có Base URL." });
      const keyVal = String(cur.value || "").trim();
      const prov = providerOfKey(cur, base);
      const started = Date.now();
      const auth = { Authorization: `Bearer ${keyVal}` };
      const readErr = async (r: Response) => {
        try { const j: any = await r.json(); const e = j?.error || j; return { code: String(e?.code || e?.type || ""), msg: redactKeys(String(e?.message || "")).slice(0, 180) }; }
        catch { return { code: "", msg: "" }; }
      };
      // 1) key có hợp lệ không (không tốn token)
      let modelsStatus = 0; let modelIds: string[] = [];
      try {
        const r = await fetch(`${base}/models`, { headers: auth, signal: AbortSignal.timeout(10_000), redirect: "error" });
        modelsStatus = r.status;
        if (r.ok) { const j: any = await r.json().catch(() => null); modelIds = Array.isArray(j?.data) ? j.data.map((m: any) => String(m?.id || "")).filter(Boolean).slice(0, 2000) : []; }
      } catch { modelsStatus = -1; }
      // 2) chọn model: model dịch thật của nhà cung cấp này; OpenAI ưu tiên model có trong danh sách của key
      let model = modelForProvider(prov, TEST_MODEL[prov] || String(process.env.SYSTEM_AI_DEFAULT_MODEL || "gpt-4.1-mini"));
      if (prov === "openai" && modelIds.length && !modelIds.includes(model)) {
        model = ["gpt-4.1-mini", "gpt-4o-mini", "gpt-4.1-nano", "gpt-5-mini", "gpt-5-nano", "gpt-4.1", "gpt-4o"].find(m => modelIds.includes(m)) || model;
      }
      const reasoning = isOpenAIReasoningModel(model);
      let ok = false; let message = ""; let suggestProvider = "";
      try {
        const r = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...auth },
          body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply with: OK" }], ...(reasoning ? { max_completion_tokens: 32 } : { max_tokens: 16 }) }),
          signal: AbortSignal.timeout(25_000),
          redirect: "error",
        });
        if (r.ok) { ok = true; message = `Hoạt động tốt (model ${model})`; }
        else {
          const e = await readErr(r);
          const detail = [e.code, e.msg].filter(Boolean).join(": ");
          if (r.status === 429 && /insufficient_quota|billing|credit|balance/i.test(detail)) message = `Tài khoản nhà cung cấp hết số dư / hạn mức (429)${detail ? " — " + detail : ""}`;
          else if (r.status === 429) { ok = true; message = `Key hợp lệ, đang hết lượt tạm thời (429)${detail ? " — " + detail : ""}`; }
          else if (r.status === 402) message = `Hết số dư (402)${detail ? " — " + detail : ""}`;
          else if ((r.status === 400 || r.status === 404) && modelsStatus === 200) { ok = true; message = `Key hợp lệ; model thử "${model}" chưa dùng được (${r.status})${detail ? " — " + detail : ""}`; }
          else if (r.status === 401 || r.status === 403) message = `Key bị từ chối (${r.status})${detail ? " — " + detail : ""}`;
          else message = `Nhà cung cấp lỗi (${r.status})${detail ? " — " + detail : ""}`;
          if ((r.status === 401 || r.status === 403) && modelsStatus !== 200) {
            // 3) có thể chọn nhầm nhà cung cấp → dò nhanh các nhà cung cấp khác
            const probes = await Promise.all(Object.entries(SERVER_PROVIDER_PRESETS).filter(([id]) => id !== prov).map(async ([id, url]) => {
              try { const pr = await fetch(`${url}/models`, { headers: auth, signal: AbortSignal.timeout(8_000), redirect: "error" }); return pr.ok ? id : ""; }
              catch { return ""; }
            }));
            suggestProvider = probes.find(Boolean) || "";
            if (suggestProvider) message += `. Key này dùng được ở ${suggestProvider} — có thể đã chọn nhầm nhà cung cấp.`;
          }
        }
      } catch (e: any) {
        message = e?.name === "TimeoutError" ? "Quá thời gian chờ (25 giây)" : "Không kết nối được nhà cung cấp";
      }
      const latencyMs = Date.now() - started;
      await ref.update({ status: ok ? "active" : "error", lastTestedAt: FieldValue.serverTimestamp(), latencyMs, lastTestMessage: message.slice(0, 300) });
      return res.status(200).json({ success: ok, latencyMs, message, suggestProvider });
    }

    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) {
    return sendApiError(res, err);
  } finally {
    // v19.7: báo mọi máy chủ đọc lại danh sách key (mỗi máy hỏi số phiên bản tối đa 1 lần/phút)
    if (req.method !== "GET") { try { await bumpSystemKeysVersion(requireAdminDb()); } catch { forgetSystemKeys(); } }
  }
}
