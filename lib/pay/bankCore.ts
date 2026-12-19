import { FieldValue } from "firebase-admin/firestore";
import { decideUpgrade, decisionButtons, upgradeMessageHtml, rememberRequestMessages, PKG_LABEL, periodLabel, type Pkg, type Period } from "../notify/events.js";
import { notify, notifyEx, tgEsc, vnd, vnTime, APP_URL } from "../notify/telegram.js";

/**
 * v18: phần đối soát DÙNG CHUNG cho mọi nguồn báo tiền về (SePay webhook, MB Bank đọc lịch sử giao dịch).
 * Trước v18 nằm trong lib/pay/sepay.ts; tách ra để MB Bank đi đúng đường duyệt đơn đã có, không viết lại.
 *
 * Quy tắc khớp (giữ nguyên từ v12.7):
 *   - nội dung có mã MT/MK + 6 ký tự của một đơn đang chờ, tổng tiền đã nhận ≥ số tiền phải trả → tự duyệt (nếu nguồn đang bật "Tự duyệt")
 *   - thiếu tiền → ghi nhận, cộng dồn với lần chuyển bù sau; không khớp mã / đơn đã xử lý → không duyệt, báo Telegram
 * Chống trùng: payEvents/<nguồn>_<mã giao dịch> tạo một lần; mỗi giao dịch chỉ cộng tiền vào đơn một lần (payTxIds).
 * Việc nâng Level / Lưu trữ / cấp key đều qua decideUpgrade (lib/notify/events.ts), giống bấm Duyệt tay.
 */

export type BankProvider = "sepay" | "mbbank";
export const PROVIDER_LABEL: Record<BankProvider, string> = { sepay: "SePay", mbbank: "MB Bank" };
export interface BankMode { enabled: boolean; autoApprove: boolean; accountNumber: string }
export interface BankTx {
  txId: string; amount: number; content: string; codeHint?: string; transferType: string; accountNumber: string;
  gateway: string; referenceCode: string; transactionDate: string;
}

import { extractCodes } from "./codeScan.js";
export { extractCodes };

export type Outcome = "approved" | "paid_waiting" | "underpaid" | "unmatched" | "already" | "ignored" | "disabled" | "error";
export const OUTCOME_LABEL: Record<Outcome, string> = {
  approved: "Đã tự duyệt", paid_waiting: "Đã nhận tiền, chờ duyệt tay", underpaid: "Thiếu tiền, chờ xem tay",
  unmatched: "Không khớp mã", already: "Yêu cầu đã xử lý trước đó", ignored: "Bỏ qua", disabled: "Đang tắt, chờ duyệt tay", error: "Lỗi xử lý",
};

/** Tìm yêu cầu khớp mã. Trả về yêu cầu đang chờ (nếu có) hoặc trạng thái đã xử lý. */
async function findRequest(db: any, codes: string[]) {
  for (const c of codes) {
    const q = await db.collection("upgradeRequests").where("code", "==", c).limit(5).get();
    if (q.empty) continue;
    // v16: đơn "đã đóng" (đóng tự động vì chưa báo chuyển khoản) vẫn nhận tiền theo mã → mở lại
    const open = q.docs.find((d: any) => ["awaiting", "pending", "closed"].includes(String(d.data()?.status)));
    if (open) return { code: c, doc: open, open: true };
    return { code: c, doc: q.docs[0], open: false };
  }
  return null;
}

/** Phân tích một giao dịch → kết quả dự kiến (dùng cho cả thật và "thử khớp") */
export async function analyse(db: any, cfg: BankMode, t: { code: string[]; amount: number; transferType: string; accountNumber: string }) {
  if (t.transferType !== "in") return { outcome: "ignored" as Outcome, note: "Giao dịch tiền ra" };
  if (cfg.accountNumber && t.accountNumber && t.accountNumber.replace(/\D/g, "") !== cfg.accountNumber)
    return { outcome: "ignored" as Outcome, note: "Không phải tài khoản nhận tiền nâng cấp" };
  if (!t.code.length) return { outcome: "unmatched" as Outcome, note: "Nội dung không có mã MT…" };
  const found = await findRequest(db, t.code);
  if (!found) return { outcome: "unmatched" as Outcome, note: `Không có yêu cầu nào mang mã ${t.code.join(", ")}` };
  const r = found.doc.data() || {};
  const base = { requestId: found.doc.id, code: found.code, email: String(r.email || ""), pkg: r.pkg as Pkg, period: r.period as Period, due: Number(r.amount || 0) };
  if (!found.open) return { outcome: "already" as Outcome, note: `Yêu cầu ${found.code} đang ở trạng thái ${r.status}`, ...base };
  const before = Math.max(0, Number(r.paidAmount) || 0); // chuyển bù phần thiếu ở giao dịch sau vẫn được cộng dồn
  if (before + t.amount < base.due) return { outcome: "underpaid" as Outcome, note: `Đã nhận ${vnd(before + t.amount)}, cần ${vnd(base.due)}`, ...base };
  if (!cfg.enabled) return { outcome: "disabled" as Outcome, note: "Tự động đang tắt", ...base };
  if (!cfg.autoApprove) return { outcome: "paid_waiting" as Outcome, note: "Chế độ chỉ báo, không tự duyệt", ...base };
  return { outcome: "approved" as Outcome, note: "", ...base };
}

export interface ProcessResult { outcome: Outcome | "duplicate"; note?: string; requestId?: string }

/**
 * Xử lý một giao dịch tiền vào từ một nguồn. Ném lỗi khi lỗi giữa chừng (dấu đã nhận được xoá để lần sau xử lý lại).
 * Giao dịch đã xử lý trước đó (cùng nguồn, cùng mã giao dịch) → { outcome: "duplicate" }, không làm gì.
 */
export async function processBankTx(db: any, provider: BankProvider, cfg: BankMode, tx: BankTx): Promise<ProcessResult> {
  const txId = String(tx.txId || "").replace(/[^\w-]/g, "").slice(0, 60);
  if (!txId) throw new Error("Thiếu mã giao dịch");
  const t = { code: extractCodes(tx.codeHint, tx.content), amount: Math.round(Number(tx.amount) || 0), transferType: tx.transferType, accountNumber: tx.accountNumber };
  const evRef = db.collection("payEvents").doc(`${provider}_${txId}`);
  const rawInfo = {
    provider, txId, gateway: String(tx.gateway || "").slice(0, 40), amount: t.amount, transferType: t.transferType,
    accountTail: String(t.accountNumber || "").replace(/\D/g, "").slice(-4), content: String(tx.content || "").slice(0, 200),
    referenceCode: String(tx.referenceCode || "").slice(0, 60), transactionDate: String(tx.transactionDate || "").slice(0, 30),
    codes: t.code,
  };
  try {
    await evRef.create({ ...rawInfo, outcome: "processing", receivedAt: FieldValue.serverTimestamp() });
  } catch (e: any) {
    if (e?.code === 6 || /already exists/i.test(String(e?.message || ""))) return { outcome: "duplicate" };
    throw e;
  }

  try {
    const a: any = await analyse(db, cfg, t);
    if (a.outcome === "ignored") { await evRef.update({ outcome: a.outcome, note: a.note }); return { outcome: "ignored", note: a.note }; }

    const reqRef = a.requestId ? db.collection("upgradeRequests").doc(a.requestId) : null;
    if (reqRef && ["approved", "paid_waiting", "underpaid", "disabled"].includes(a.outcome)) {
      // ghi nhận tiền vào yêu cầu; người dùng chưa bấm "Tôi đã chuyển khoản" thì coi như đã báo
      // v12.22.2: mỗi mã giao dịch chỉ cộng tiền MỘT lần (payTxIds); số tiền đã nhận đọc trong transaction
      const payKey = `${provider === "sepay" ? "" : `${provider}:`}${txId}`; // SePay giữ dạng cũ để không cộng trùng giao dịch trước v18
      const paid: number = await db.runTransaction(async (trx: any) => {
        const s = await trx.get(reqRef); const r = s.data() || {};
        const before = Math.max(0, Number(r.paidAmount) || 0);
        const seen: string[] = Array.isArray(r.payTxIds) ? r.payTxIds.map(String) : [];
        if (seen.includes(payKey)) return before;
        const patch: any = { paidAmount: FieldValue.increment(t.amount), payTxIds: FieldValue.arrayUnion(payKey), paySource: provider, payRef: txId, paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
        if (r.status === "awaiting" || r.status === "closed") { patch.status = "pending"; patch.reportedAt = FieldValue.serverTimestamp(); }
        trx.update(reqRef, patch);
        return before + t.amount;
      });
      if (paid < a.due) {
        a.outcome = "underpaid"; a.note = `Đã nhận ${vnd(paid)}, cần ${vnd(a.due)}`;
      } else if (a.outcome === "underpaid") {
        a.outcome = !cfg.enabled ? "disabled" : !cfg.autoApprove ? "paid_waiting" : "approved";
        a.note = a.outcome === "disabled" ? "Tự động đang tắt" : a.outcome === "paid_waiting" ? "Chế độ chỉ báo, không tự duyệt" : "";
      }
    }

    // v19.4: báo "Tiền về" cho MỌI giao dịch tiền vào đã tới bước đối soát (kể cả không khớp đơn), ở bot "MeT Tiền về".
    // Tiền về và kết quả duyệt cùng đi một bot (chưa tách bot) → gộp thành một tin, không báo trùng.
    const { routeKey } = await import("../notify/bots.js");
    const sameRoute = (await routeKey(db, "payment")) === (await routeKey(db, "decision"));
    const via = rawInfo.gateway && rawInfo.gateway !== PROVIDER_LABEL[provider] ? rawInfo.gateway : PROVIDER_LABEL[provider];
    const moneyLines = (extra = "") =>
      `💰 <b>Tiền về ${vnd(t.amount)}</b>\n` +
      `Nguồn: ${tgEsc(via)}${provider === "sepay" && rawInfo.gateway ? " (qua SePay)" : ""}\n` +
      `Nội dung: <code>${tgEsc(rawInfo.content.slice(0, 120) || "(trống)")}</code>\n` +
      `Lúc: ${tgEsc(rawInfo.transactionDate || vnTime())}` + extra;

    let summary = "";
    if (a.outcome === "approved") {
      try {
        // decideUpgrade tự báo Telegram "Đã duyệt … Người xử lý: <nguồn> (tự động)"; cùng bot → kèm luôn dòng tiền về vào tin đó
        const out = await decideUpgrade(db, a.requestId, "approve", "", { uid: provider, email: `${PROVIDER_LABEL[provider]} (tự động)` },
          sameRoute ? { extraHtml: `💰 Tiền về ${vnd(t.amount)} · ${tgEsc(via)} · <code>${tgEsc(rawInfo.content.slice(0, 80))}</code>` } : {});
        summary = out.outcome;
      } catch (e: any) {
        // v13: kho key hỗ trợ hết key trống → tiền đã nhận, chờ quản trị thêm key rồi duyệt tay
        a.outcome = e?.code === "nokey" ? "paid_waiting" : e?.status === 409 ? "already" : "error";
        a.note = String(e?.error || e?.message || "Không duyệt được").slice(0, 200);
      }
    }
    await evRef.update({ outcome: a.outcome, note: a.note || summary, requestId: a.requestId || "", email: a.email || "", processedAt: FieldValue.serverTimestamp() });

    const order = a.code ? `\nĐơn: <code>${tgEsc(a.code)}</code>${a.email ? ` · ${tgEsc(a.email)}` : ""}${a.pkg ? ` · ${tgEsc(PKG_LABEL[a.pkg as Pkg] || a.pkg)}, ${tgEsc(periodLabel(a.pkg, a.period))}` : ""}` : "";
    const manual = !!a.requestId && ["paid_waiting", "underpaid", "disabled", "error"].includes(a.outcome);
    const result =
      a.outcome === "approved" ? `✅ Đã tự duyệt · ${tgEsc(summary)}`
      : a.outcome === "paid_waiting" ? `⏳ Chờ duyệt tay: ${tgEsc(a.note || "đã nhận đủ tiền")}`
      : a.outcome === "underpaid" ? `⏳ Chờ duyệt tay: thiếu tiền (${tgEsc(a.note)})`
      : a.outcome === "disabled" ? `⏳ Chờ duyệt tay: tự duyệt đang tắt`
      : a.outcome === "unmatched" ? `❓ Không khớp đơn nào${a.note ? ` (${tgEsc(a.note)})` : ""}`
      : a.outcome === "already" ? `ℹ️ ${tgEsc(OUTCOME_LABEL.already)}${a.note ? ` (${tgEsc(a.note)})` : ""}`
      : `⚠️ ${tgEsc(OUTCOME_LABEL[a.outcome as Outcome] || a.outcome)}${a.note ? `: ${tgEsc(a.note)}` : ""}`;
    const moneyHtml = moneyLines(`${order}\nKết quả: <b>${result}</b>`);
    const openAdmin = [{ text: "Mở Quản trị", url: `${APP_URL}/app/?admin=upgrade` }];
    if (a.outcome === "approved") {
      if (!sameRoute) await notify(db, "payment", moneyHtml, openAdmin);
    } else if (manual && sameRoute) {
      // một tin có cả tiền về và nút Duyệt / Từ chối (như trước v19.4)
      const sent = await notifyEx(db, "payment", moneyHtml, openAdmin, undefined, decisionButtons(a.requestId));
      await rememberRequestMessages(db, a.requestId, sent);
    } else {
      await notify(db, "payment", moneyHtml, openAdmin);
      if (manual) {
        // bot "MeT Duyệt đơn": đơn cần duyệt tay, có nút Duyệt / Từ chối
        const rs = await db.collection("upgradeRequests").doc(a.requestId).get().catch(() => null);
        const r = rs?.data?.() || null;
        if (r && (r.status === "pending" || r.status === "awaiting")) {
          const sent = await notifyEx(db, r.pkg === "keysupport" ? "keyorder" : "upgrade",
            `${upgradeMessageHtml(r)}\n\n💰 Đã nhận ${vnd(Number(r.paidAmount) || t.amount)} qua ${tgEsc(via)} · <b>${result}</b>`,
            [{ text: "Mở trang quản trị", url: `${APP_URL}/app/?admin=${r.pkg === "keysupport" ? "keyorders" : "upgrade"}` }], undefined, decisionButtons(a.requestId));
          await rememberRequestMessages(db, a.requestId, sent);
        }
      }
    }
    return { outcome: a.outcome, note: a.note || summary, requestId: a.requestId || "" };
  } catch (err) {
    await evRef.delete().catch(() => {}); // cho lần sau xử lý lại
    throw err;
  }
}

/** Danh sách giao dịch gần đây cho trang Quản trị (mọi nguồn hoặc một nguồn) */
export async function recentBankEvents(db: any, limit = 40) {
  const ev = await db.collection("payEvents").orderBy("receivedAt", "desc").limit(limit).get().catch(() => ({ docs: [] }));
  return ev.docs.map((d: any) => {
    const x = d.data() || {};
    const at = x.receivedAt?.toDate ? x.receivedAt.toDate().toISOString() : null;
    const provider = (x.provider === "mbbank" ? "mbbank" : "sepay") as BankProvider;
    return {
      id: d.id, at, provider, providerLabel: PROVIDER_LABEL[provider], amount: x.amount || 0, gateway: x.gateway || "", content: x.content || "",
      outcome: x.outcome || "", outcomeLabel: OUTCOME_LABEL[x.outcome as Outcome] || x.outcome || "", note: x.note || "", email: x.email || "", codes: x.codes || [],
    };
  });
}
