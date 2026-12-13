/**
 * Kiểm thử chốt chặn hạn mức key hệ thống (api/_aiQuota.ts) — chạy: npm test
 * Firestore giả lập trong bộ nhớ; không cần mạng, không cần Firebase thật.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { acquireQuota, releaseQuota, isDenied, usageOnAbort, estimateTokens } from "../../api/_aiQuota.ts";

type Doc = Record<string, any>;
/** Firestore giả: hỗ trợ runTransaction/get/set(merge) và FieldValue.increment (đối tượng có operand) */
function fakeDb(opts: { failWith?: any; abortedTimes?: number } = {}) {
  const data = new Map<string, Doc>();
  let aborted = opts.abortedTimes || 0;
  const apply = (prev: Doc, upd: Doc) => {
    const out = { ...prev };
    for (const [k, v] of Object.entries(upd)) {
      const inc = (v as any)?.operand ?? (v as any)?._operand ?? (v as any)?.incrementBy;
      if (v && typeof v === "object" && typeof inc === "number") out[k] = (Number(prev[k]) || 0) + inc;
      else if (v && typeof v === "object" && v.constructor?.name?.includes("ServerTimestamp")) out[k] = Date.now();
      else out[k] = v;
    }
    return out;
  };
  const ref = (id: string) => ({
    id,
    get: async () => ({ exists: data.has(id), data: () => data.get(id) }),
    set: async (upd: Doc) => { if (opts.failWith) throw opts.failWith; data.set(id, apply(data.get(id) || {}, upd)); },
  });
  return {
    data,
    collection: () => ({ doc: (id: string) => ref(id) }),
    runTransaction: async (fn: (tx: any) => Promise<any>) => {
      if (opts.failWith) throw opts.failWith;
      if (aborted > 0) { aborted--; const e: any = new Error("10 ABORTED: Too much contention"); e.code = 10; throw e; }
      const writes: Array<[any, Doc]> = [];
      const tx = { get: (r: any) => r.get(), set: (r: any, upd: Doc) => writes.push([r, upd]) };
      const result = await fn(tx);
      for (const [r, upd] of writes) data.set(r.id, apply(data.get(r.id) || {}, upd));
      return result;
    },
  };
}

test("isDenied: 429 và 503 đều là từ chối, vé hợp lệ thì không", () => {
  assert.equal(isDenied({ status: 429, retryAfter: 1, error: "x", reason: "rate" } as any), true);
  assert.equal(isDenied({ status: 503, retryAfter: 30, error: "x", reason: "unavailable" } as any), true);
  assert.equal(isDenied({ uid: "u", reserved: 10, mode: "firestore" } as any), false);
});

test("Firestore lỗi (vd. hết lượt ghi) → từ chối 503, KHÔNG cho gọi AI", async () => {
  const quotaErr: any = new Error("8 RESOURCE_EXHAUSTED: Quota exceeded.");
  quotaErr.code = 8;
  const t = await acquireQuota(fakeDb({ failWith: quotaErr }), "u1", 1000);
  assert.equal(isDenied(t), true);
  assert.equal((t as any).status, 503);
});

test("Tranh chấp kéo dài → từ chối 429 busy; tranh chấp ngắn → thử lại rồi cấp", async () => {
  const busy = await acquireQuota(fakeDb({ abortedTimes: 50 }), "u1", 1000);
  assert.equal(isDenied(busy), true);
  assert.equal((busy as any).reason, "busy");
  const ok = await acquireQuota(fakeDb({ abortedTimes: 2 }), "u1", 1000);
  assert.equal(isDenied(ok), false);
});

test("Vượt số yêu cầu đồng thời → 429; trả slot thì cấp lại được", async () => {
  const db = fakeDb();
  const a = await acquireQuota(db, "u1", 100, { maxConcurrent: 1 });
  assert.equal(isDenied(a), false);
  const b = await acquireQuota(db, "u1", 100, { maxConcurrent: 1 });
  assert.equal(isDenied(b), true);
  assert.equal((b as any).reason, "concurrency");
  await releaseQuota(db, a as any, { input: 50, output: 50 }, 50);
  const c = await acquireQuota(db, "u1", 100, { maxConcurrent: 1 });
  assert.equal(isDenied(c), false);
});

test("Hạn mức tháng: vượt → từ chối 429 monthly", async () => {
  const db = fakeDb();
  const a = await acquireQuota(db, "u1", 900, { monthlyLimit: 1000 });
  assert.equal(isDenied(a), false);
  await releaseQuota(db, a as any, { input: 400, output: 500 }, 400);
  const b = await acquireQuota(db, "u1", 200, { monthlyLimit: 1000 });
  assert.equal(isDenied(b), true);
  assert.equal((b as any).reason, "monthly");
});

test("Huỷ giữa chừng: tính đủ phần đã đặt chỗ, không ít hơn phần đã đếm", () => {
  const est = { input: 1000, total: 5000 };
  assert.deepEqual(usageOnAbort(est, null), { input: 1000, output: 4000 });
  assert.deepEqual(usageOnAbort(est, { input: 1200, output: 6000 }), { input: 1200, output: 6000 });
  assert.deepEqual(usageOnAbort(est, { input: 900, output: 100 }), { input: 1000, output: 4000 });
});

test("estimateTokens: có trần đầu ra và tổng ≥ đầu vào", () => {
  const e = estimateTokens([{ role: "user", content: "x".repeat(3000) }], 2000);
  assert.ok(e.input > 0 && e.total >= e.input + 2000 - 1);
});

/* ---------- v11.18: bộ đếm trên MySQL (hosting) ---------- */
function withMysql(handler: (body: any) => { status: number; json?: any } | "throw") {
  const calls: any[] = [];
  const realFetch = globalThis.fetch;
  process.env.TRANSLATION_API_URL = "https://api.test/index.php";
  process.env.TRANSLATION_API_SERVER_SECRET = "k".repeat(40);
  globalThis.fetch = (async (_u: any, init: any) => {
    const body = JSON.parse(String(init?.body || "{}"));
    calls.push({ body, secret: init?.headers?.["X-Purge-Secret"] });
    const r = handler(body);
    if (r === "throw") throw new Error("ECONNREFUSED");
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status });
  }) as any;
  return {
    calls,
    restore: () => { globalThis.fetch = realFetch; delete process.env.TRANSLATION_API_URL; delete process.env.TRANSLATION_API_SERVER_SECRET; },
  };
}

test("MySQL: cấp vé mysql, gửi đúng tham số + khoá máy chủ; trả slot gọi site.aiRelease", async () => {
  const m = withMysql((b) => ({ status: 200, json: b.action === "site.aiAcquire" ? { ok: true } : { ok: true } }));
  try {
    const db = fakeDb({ failWith: new Error("không được đụng Firestore") });
    const t = await acquireQuota(db, "u1", 5000, { maxConcurrent: 4, ratePerMin: 50, monthlyLimit: 9000 });
    assert.equal(isDenied(t), false);
    assert.equal((t as any).mode, "mysql");
    const a = m.calls[0];
    assert.equal(a.body.action, "site.aiAcquire");
    assert.equal(a.body.est, 5000);
    assert.equal(a.body.maxConcurrent, 4);
    assert.equal(a.body.monthlyLimit, 9000);
    assert.equal(a.secret, "k".repeat(40));
    await releaseQuota(db, t as any, { input: 100, output: 200 }, 100);
    const r = m.calls[1].body;
    assert.deepEqual([r.action, r.reserved, r.used, r.input, r.output], ["site.aiRelease", 5000, 300, 100, 200]);
  } finally { m.restore(); }
});

test("MySQL: từ chối theo hạn mức → 429 kèm lời nhắn tiếng Việt", async () => {
  const m = withMysql(() => ({ status: 200, json: { deny: "daily", retryAfter: 3600, used: 4_900_000, limit: 5_000_000 } }));
  try {
    const t = await acquireQuota(fakeDb(), "u1", 200_000);
    assert.equal(isDenied(t), true);
    assert.equal((t as any).status, 429);
    assert.equal((t as any).reason, "daily");
    assert.match((t as any).error, /4900k\/5000k token/);
  } finally { m.restore(); }
});

test("MySQL lỗi → dùng Firestore; cả hai lỗi → 503 (không gọi AI)", async () => {
  const m = withMysql(() => ({ status: 500, json: { error: "db down" } }));
  try {
    const ok = await acquireQuota(fakeDb(), "u1", 100);
    assert.equal(isDenied(ok), false);
    assert.equal((ok as any).mode, "firestore");
    const err: any = new Error("8 RESOURCE_EXHAUSTED"); err.code = 8;
    const no = await acquireQuota(fakeDb({ failWith: err }), "u1", 100);
    assert.equal(isDenied(no), true);
    assert.equal((no as any).status, 503);
  } finally { m.restore(); }
});

test("MySQL không kết nối được → cũng chuyển sang Firestore", async () => {
  const m = withMysql(() => "throw");
  try {
    const t = await acquireQuota(fakeDb(), "u1", 100);
    assert.equal((t as any).mode, "firestore");
  } finally { m.restore(); }
});
