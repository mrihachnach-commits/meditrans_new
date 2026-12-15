import { Timestamp } from "firebase-admin/firestore";
import { requireAdminDb } from "./_utils.js";
import { fetchRetry, errCode } from "./_retryFetch.js";

/**
 * v11.14: nơi lưu dữ liệu trang web — bài viết, trang Nâng cấp/Liên hệ, tác giả, bình luận, tin liên hệ, giới hạn gửi.
 *
 * - Đã cấu hình API MySQL (VITE_TRANSLATION_API_URL / TRANSLATION_API_URL + TRANSLATION_API_PURGE_SECRET) → MySQL trên hosting.
 * - Chưa cấu hình → Firestore như trước (sitePosts, sitePages, siteMeta, postComments, contactMessages, rateLimits).
 *
 * Mọi mốc thời gian trao đổi dạng chuỗi ISO. Chỉ máy chủ Vercel gọi MySQL (bằng khoá bí mật); quyền quản trị kiểm tra trước khi gọi.
 */
export type SiteCol = "posts" | "pages" | "meta";
export type SiteDoc = Record<string, any>;
export type Comment = { id: string; slug: string; name: string; content: string; status: string; reply: string; createdAt: string | null };
export type Message = { id: string; name: string; email: string; phone: string; topic: string; message: string; read: boolean; createdAt: string | null };

export interface SiteStore {
  kind: "mysql" | "firestore";
  exportAll(withComments: boolean): Promise<{ posts: SiteDoc[]; pages: SiteDoc[]; meta: Record<string, SiteDoc>; comments?: Comment[] }>;
  getDoc(col: SiteCol, id: string): Promise<SiteDoc | null>;
  setDoc(col: SiteCol, id: string, data: SiteDoc, merge?: boolean): Promise<void>;
  listComments(o: { slug?: string; status?: string; limit: number }): Promise<Comment[]>;
  addComment(c: { slug: string; name: string; content: string }): Promise<void>;
  /** false nếu không có bình luận này */
  updateComment(id: string, patch: { status: string; reply?: string; moderatedBy: string }): Promise<boolean>;
  deleteComment(id: string): Promise<boolean>;
  listMessages(limit: number): Promise<Message[]>;
  addMessage(m: { name: string; email: string; phone: string; topic: string; message: string }): Promise<void>;
  markMessageRead(id: string): Promise<boolean>;
  deleteMessage(id: string): Promise<boolean>;
  /** Đếm 1 lần gửi cho khoá (đã băm, theo giờ); true nếu còn trong giới hạn */
  rateHit(key: string, max: number): Promise<boolean>;
}

export class SiteStoreError extends Error {
  constructor() { super("site store unavailable"); }
  status = 503;
  error = "Máy chủ dữ liệu trang web (hosting) đang không phản hồi. Vui lòng thử lại sau ít phút.";
}

export function mysqlSiteConfig(): { url: string; secret: string } | null {
  const url = String(process.env.TRANSLATION_API_URL || process.env.VITE_TRANSLATION_API_URL || "").trim();
  const secret = String(process.env.TRANSLATION_API_SERVER_SECRET || process.env.TRANSLATION_API_PURGE_SECRET || "").trim();
  return /^https:\/\//.test(url) && secret.length >= 32 ? { url, secret } : null;
}

// ---------------- MySQL (hosting PHP) ----------------
function mysqlStore(cfg: { url: string; secret: string }): SiteStore {
  const call = async (action: string, body: Record<string, any> = {}): Promise<any> => {
    let r: Response;
    try {
      // v12.15: thao tác đọc (export, list, get…) được thử lại 1 lần với mọi lỗi mạng; thao tác ghi chỉ thử lại khi chưa kết nối được
      const safe = /^site\.(export|list|get|count|comments|messages|stats|health|diag)/i.test(action) || /(List|Get|Export)$/.test(action);
      r = await fetchRetry(cfg.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Purge-Secret": cfg.secret },
        body: JSON.stringify({ action, ...body }),
        redirect: "error",
        timeoutMs: 15_000,
      }, { safe, label: `siteStore ${action}` });
    } catch (e: any) {
      console.error(`[siteStore] ${action}: ${e?.message || e}${errCode(e) ? ` (${errCode(e)})` : ""}`);
      throw new SiteStoreError();
    }
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error(`[siteStore] ${action} lỗi ${r.status}: ${j?.error || ""}`);
      if (r.status === 400 || r.status === 413) { const e: any = new Error(j?.error || "Dữ liệu không hợp lệ."); e.status = r.status; e.error = e.message; throw e; }
      throw new SiteStoreError();
    }
    return j;
  };
  return {
    kind: "mysql",
    exportAll: async (withComments) => {
      const j = await call("site.export", { comments: withComments });
      return { posts: j.posts || [], pages: j.pages || [], meta: j.meta || {}, ...(withComments ? { comments: j.comments || [] } : {}) };
    },
    getDoc: async (col, id) => (await call("site.docGet", { col, id })).doc ?? null,
    setDoc: async (col, id, data, merge) => { await call("site.docSet", { col, id, data, merge: Boolean(merge) }); },
    listComments: async (o) => (await call("site.commentsList", o)).comments || [],
    addComment: async (c) => { await call("site.commentAdd", c); },
    updateComment: async (id, p) => Boolean((await call("site.commentUpdate", { id, ...p })).ok),
    deleteComment: async (id) => Boolean((await call("site.commentDelete", { id })).ok),
    listMessages: async (limit) => (await call("site.messagesList", { limit })).messages || [],
    addMessage: async (m) => { await call("site.messageAdd", m); },
    markMessageRead: async (id) => Boolean((await call("site.messageUpdate", { id, read: true })).ok),
    deleteMessage: async (id) => Boolean((await call("site.messageDelete", { id })).ok),
    rateHit: async (key, max) => Boolean((await call("site.rateHit", { key, max })).ok),
  };
}

// ---------------- Firestore (như trước) ----------------
const COL_NAME: Record<SiteCol, string> = { posts: "sitePosts", pages: "sitePages", meta: "siteMeta" };
const TIME_KEYS = new Set(["createdAt", "updatedAt", "moderatedAt", "lastChangeAt", "lastPublishAt"]);

export const toIso = (v: any): string | null =>
  v?.toDate ? v.toDate().toISOString() : typeof v === "string" ? v : v instanceof Date ? v.toISOString() : null;
/** Firestore → đối tượng thường (Timestamp → ISO) */
export function plain(data: any): SiteDoc {
  const out: SiteDoc = {};
  for (const [k, v] of Object.entries(data || {})) out[k] = (v as any)?.toDate ? toIso(v) : v;
  return out;
}
/** ISO ở các trường thời gian → Timestamp (giữ kiểu dữ liệu cũ trong Firestore) */
function toFs(data: SiteDoc): SiteDoc {
  const out: SiteDoc = {};
  for (const [k, v] of Object.entries(data)) {
    out[k] = TIME_KEYS.has(k) && typeof v === "string" && !Number.isNaN(Date.parse(v)) ? Timestamp.fromDate(new Date(v)) : v;
  }
  return out;
}
const fsComment = (d: any): Comment => {
  const x = d.data() || {};
  return { id: d.id, slug: x.slug, name: x.name, content: x.content, status: x.status, reply: x.reply || "", createdAt: toIso(x.createdAt) };
};

function firestoreStore(): SiteStore {
  const db = requireAdminDb();
  const now = () => Timestamp.now();
  return {
    kind: "firestore",
    exportAll: async (withComments) => {
      const [p, g, m] = await Promise.all([db.collection("sitePosts").get(), db.collection("sitePages").get(), db.collection("siteMeta").get()]);
      const meta: Record<string, SiteDoc> = {};
      m.docs.forEach((d: any) => { meta[d.id] = plain(d.data()); });
      const out: any = {
        posts: p.docs.map((d: any) => ({ id: d.id, ...plain(d.data()) })),
        pages: g.docs.map((d: any) => ({ id: d.id, ...plain(d.data()) })),
        meta,
      };
      if (withComments) {
        const c = await db.collection("postComments").where("status", "==", "approved").limit(5000).get();
        out.comments = c.docs.map(fsComment);
      }
      return out;
    },
    getDoc: async (col, id) => { const s = await db.collection(COL_NAME[col]).doc(id).get(); return s.exists ? plain(s.data()) : null; },
    setDoc: async (col, id, data, merge) => { await db.collection(COL_NAME[col]).doc(id).set(toFs(data), { merge: Boolean(merge) }); },
    listComments: async (o) => {
      if (o.slug) {
        const s = await db.collection("postComments").where("slug", "==", o.slug).limit(500).get();
        return s.docs.map(fsComment).filter((c: Comment) => !o.status || c.status === o.status)
          .sort((a: Comment, b: Comment) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, o.limit);
      }
      const s = await db.collection("postComments").orderBy("createdAt", "desc").limit(o.limit).get();
      return s.docs.map(fsComment).filter((c: Comment) => !o.status || c.status === o.status);
    },
    addComment: async (c) => { await db.collection("postComments").add({ ...c, status: "pending", createdAt: now() }); },
    updateComment: async (id, p) => {
      const ref = db.collection("postComments").doc(id);
      if (!(await ref.get()).exists) return false;
      const patch: any = { status: p.status, moderatedAt: now(), moderatedBy: p.moderatedBy };
      if (typeof p.reply === "string") patch.reply = p.reply;
      await ref.update(patch);
      return true;
    },
    deleteComment: async (id) => { await db.collection("postComments").doc(id).delete(); return true; },
    listMessages: async (limit) => {
      const s = await db.collection("contactMessages").orderBy("createdAt", "desc").limit(limit).get();
      return s.docs.map((d: any) => {
        const x = d.data() || {};
        return { id: d.id, name: x.name, email: x.email, phone: x.phone || "", topic: x.topic || "", message: x.message, read: x.read === true, createdAt: toIso(x.createdAt) };
      });
    },
    addMessage: async (m) => { await db.collection("contactMessages").add({ ...m, read: false, createdAt: now() }); },
    markMessageRead: async (id) => {
      const ref = db.collection("contactMessages").doc(id);
      if (!(await ref.get()).exists) return false;
      await ref.update({ read: true });
      return true;
    },
    deleteMessage: async (id) => { await db.collection("contactMessages").doc(id).delete(); return true; },
    rateHit: async (key, max) => {
      const ref = db.collection("rateLimits").doc(key);
      return db.runTransaction(async (tx: any) => {
        const snap = await tx.get(ref);
        const n = snap.exists ? Number(snap.data()?.n || 0) : 0;
        if (n >= max) return false;
        tx.set(ref, { n: n + 1, expireAt: new Date(Date.now() + 2 * 3600_000) }, { merge: true });
        return true;
      });
    },
  };
}

export function getSiteStore(): SiteStore {
  const cfg = mysqlSiteConfig();
  return cfg ? mysqlStore(cfg) : firestoreStore();
}

/** Đọc toàn bộ dữ liệu trang web cũ trên Firestore để chép sang MySQL (không xoá bản gốc). */
export async function readFirestoreSiteData(): Promise<{ docs: any[]; comments: any[]; messages: any[] }> {
  const db = requireAdminDb();
  const [p, g, m, c, msg] = await Promise.all([
    db.collection("sitePosts").get(), db.collection("sitePages").get(), db.collection("siteMeta").get(),
    db.collection("postComments").limit(20000).get(), db.collection("contactMessages").limit(20000).get(),
  ]);
  const docs = [
    ...p.docs.map((d: any) => ({ col: "posts", id: d.id, data: plain(d.data()) })),
    ...g.docs.map((d: any) => ({ col: "pages", id: d.id, data: plain(d.data()) })),
    ...m.docs.map((d: any) => ({ col: "meta", id: d.id, data: plain(d.data()) })),
  ];
  const comments = c.docs.map((d: any) => { const x = plain(d.data()); return { srcId: d.id, slug: x.slug, name: x.name, content: x.content, status: x.status, reply: x.reply || "", createdAt: x.createdAt, moderatedAt: x.moderatedAt, moderatedBy: x.moderatedBy || "" }; });
  const messages = msg.docs.map((d: any) => { const x = plain(d.data()); return { srcId: d.id, name: x.name, email: x.email, phone: x.phone || "", topic: x.topic || "", message: x.message, read: x.read === true, createdAt: x.createdAt }; });
  return { docs, comments, messages };
}

/** Gửi dữ liệu cũ sang MySQL (INSERT IGNORE: không ghi đè dữ liệu đã có trên MySQL; chạy lại nhiều lần vẫn an toàn). */
export async function importToMysql(payload: { docs: any[]; comments: any[]; messages: any[] }): Promise<{ docs: number; comments: number; messages: number }> {
  const cfg = mysqlSiteConfig();
  if (!cfg) throw Object.assign(new Error("no mysql"), { status: 400, error: "Chưa cấu hình máy chủ MySQL." });
  const r = await fetch(cfg.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Purge-Secret": cfg.secret },
    body: JSON.stringify({ action: "site.import", ...payload }),
    redirect: "error",
    signal: AbortSignal.timeout(50_000),
  }).catch(() => null);
  if (!r || !r.ok) throw new SiteStoreError();
  return r.json();
}
