import { randomBytes } from "node:crypto";
import { verifyUserToken, isPrimaryAdminToken, requireAdminDb, sendApiError } from "../../api/_utils.js";
import { APP_URL } from "../notify/telegram.js";
import { analyse, extractCodes, recentBankEvents, OUTCOME_LABEL, type Outcome } from "./bankCore.js";
import { loadSepayConfig } from "./sepay.js";
import { forget } from "../cache/memo.js";
import { mbAdminState, saveMbConfig, clearMbBlock, runMbPoll, loadMbConfig } from "./mbbank/poll.js";
import { getMbCreds, saveMbCreds, deleteMbCreds } from "./mbbank/cred.js";
import { stationAdminState, newStationKey, revokeStation, renameStation, setStationPaused, makeStationActive, requestStationCheck, loadStation, stationOnline, stationCount, STATION_MAX } from "./mbbank/station.js";

/**
 * v18: Quản trị → Ngân hàng tự động (SePay + MB Bank). Chỉ Quản trị viên chính.
 *  GET  /api/admin/payments                 → trạng thái hai nguồn + giao dịch gần đây (không trả mật khẩu, khoá hay số tài khoản đầy đủ)
 *  POST { op: "sepaySave", enabled, autoApprove, accountNumber }
 *  POST { op: "genKey" }                    → khoá SePay mới, trả về MỘT LẦN để chép sang SePay (không hiện lại)
 *  POST { op: "mbSave", enabled, autoApprove }
 *  POST { op: "mbCred", mbUser, mbPass, mbAccount } → v19: lưu tài khoản MB (mã hoá bằng BANK_SECRET); mật khẩu trống = giữ mật khẩu cũ
 *  POST { op: "mbCredDelete" }               → xoá tài khoản MB đã lưu (MB Bank tự tắt)
 *  POST { op: "mbCheck" }                   → đọc MB ngay (kể cả khi không có đơn chờ)
 *  POST { op: "mbUnblock" }                 → bỏ tạm dừng sau khi MB từ chối đăng nhập
 *  POST { op: "simulate", content, amount } → thử khớp mã, không duyệt, không ghi
 *  v19.2 (trạm ở nhà, xem mbbank/station.ts):
 *  POST { op: "mbMode", mode: "vercel" | "station" } → ai đăng nhập MB: máy chủ, hay máy ở nhà
 *  POST { op: "stationKey", name? }         → thêm một máy trạm, trả mã của máy đó MỘT LẦN (v19.3: các máy khác giữ nguyên)
 *  POST { op: "stationRevoke", id? }        → thu hồi một máy (id), không có id = thu hồi tất cả
 *  POST { op: "stationRename", id, name }   → đổi tên máy trạm (v19.3)
 *  POST { op: "stationPause", id, paused }  → tạm dừng / chạy lại một máy (v19.3)
 *  POST { op: "stationActivate", id }       → giao máy này đọc MB ngay (v19.3)
 *  mbCheck khi đang dùng trạm: báo trạm đọc MB ở lần hỏi kế tiếp (≤ 60 giây), không đọc tại máy chủ
 */
export default async function bankAdminHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    if (!isPrimaryAdminToken(decoded)) return res.status(403).json({ error: "Chỉ Quản trị viên chính cấu hình được ngân hàng tự động." });
    const db = requireAdminDb();
    const by = String(decoded.email || "");

    const state = async () => {
      const s = await loadSepayConfig(db);
      const [mb, events] = await Promise.all([mbAdminState(db), recentBankEvents(db, 40)]);
      return {
        sepay: {
          enabled: s.enabled, autoApprove: s.autoApprove, accountNumber: s.accountNumber, hasKey: !!s.apiKey, keySource: s.keySource,
          webhookUrl: `${APP_URL}/api/site?pay=sepay`, updatedAt: s.updatedAt, updatedBy: s.updatedBy,
        },
        mbbank: { ...mb, station: await stationAdminState(db) },
        events,
      };
    };

    if (req.method === "GET") return res.status(200).json(await state());
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = req.body || {};
    const op = String(b.op || "");

    if (op === "sepaySave" || op === "save") {
      const cur = await loadSepayConfig(db);
      const enabled = b.enabled === true, autoApprove = b.autoApprove !== false;
      if (enabled && !cur.apiKey) return res.status(400).json({ error: "Đặt SEPAY_API_KEY trên Vercel (hoặc tạo khoá) trước khi bật SePay." });
      const accountNumber = String(b.accountNumber || "").replace(/\D/g, "").slice(0, 30);
      await db.collection("payConfig").doc("sepay").set({ enabled, autoApprove, accountNumber, updatedAt: new Date().toISOString(), updatedBy: by }, { merge: true }); forget("pay:"); forget("mb:");
      req.auditSummary = `Ngân hàng tự động · SePay: ${enabled ? "BẬT" : "tắt"}, ${autoApprove ? "tự duyệt" : "chỉ báo"}${accountNumber ? `, tài khoản …${accountNumber.slice(-4)}` : ""}`;
      return res.status(200).json(await state());
    }
    if (op === "genKey") {
      const key = `mt_${randomBytes(24).toString("base64url")}`;
      await db.collection("payConfig").doc("sepay").set({ apiKey: key, updatedAt: new Date().toISOString(), updatedBy: by }, { merge: true }); forget("pay:"); forget("mb:");
      req.auditSummary = "Ngân hàng tự động · tạo khoá API SePay mới (khoá cũ hết hiệu lực)";
      return res.status(200).json({ ...(await state()), newKey: key });
    }
    if (op === "mbSave") {
      const enabled = b.enabled === true, autoApprove = b.autoApprove !== false;
      if (enabled && !(await getMbCreds(db)).hasCreds) return res.status(400).json({ error: "Lưu tài khoản MB (tên đăng nhập, mật khẩu) ở thẻ MB Bank trước khi bật." });
      await saveMbConfig(db, { enabled, autoApprove }, by);
      req.auditSummary = `Ngân hàng tự động · MB Bank: ${enabled ? "BẬT" : "tắt"}, ${autoApprove ? "tự duyệt" : "chỉ báo"}`;
      return res.status(200).json(await state());
    }
    if (op === "mbCred") {
      const err = await saveMbCreds(db, { username: b.mbUser, password: b.mbPass, accountNo: b.mbAccount }, by);
      if (err) return res.status(400).json({ error: err });
      const tail = String(b.mbUser || "").trim().slice(-2);
      req.auditSummary = `Ngân hàng tự động · lưu tài khoản MB (tên đăng nhập …${tail})${b.mbPass ? ", đổi mật khẩu" : ""}`;
      return res.status(200).json(await state());
    }
    if (op === "mbCredDelete") {
      await deleteMbCreds(db);
      const after = await getMbCreds(db);
      if (!after.hasCreds) await saveMbConfig(db, { enabled: false, autoApprove: (await loadMbConfig(db)).autoApprove }, by);
      req.auditSummary = "Ngân hàng tự động · xoá tài khoản MB đã lưu";
      return res.status(200).json(await state());
    }
    if (op === "mbUnblock") {
      await clearMbBlock(db, by);
      req.auditSummary = "Ngân hàng tự động · MB Bank: bỏ tạm dừng đăng nhập";
      return res.status(200).json(await state());
    }
    if (op === "mbMode") {
      const mode = b.mode === "station" ? "station" : "vercel";
      await db.collection("payConfig").doc("mbbank").set({ mode, updatedAt: new Date().toISOString(), updatedBy: by }, { merge: true }); forget("pay:"); forget("mb:");
      req.auditSummary = `Ngân hàng tự động · MB Bank: đọc bằng ${mode === "station" ? "trạm ở nhà" : "máy chủ"}`;
      return res.status(200).json(await state());
    }
    if (op === "stationKey") {
      const name = String(b.name || "").slice(0, 40);
      if (stationCount(await loadStation(db)) >= STATION_MAX) return res.status(400).json({ error: `Tối đa ${STATION_MAX} máy trạm. Thu hồi bớt một máy rồi thêm.` });
      const { key, id } = await newStationKey(db, by, name);
      req.auditSummary = `Ngân hàng tự động · thêm máy trạm MB ở nhà${name ? ` "${name}"` : ""}`;
      return res.status(200).json({ ...(await state()), stationKey: key, stationId: id });
    }
    if (op === "stationRevoke") {
      const id = String(b.id || "");
      await revokeStation(db, id || undefined);
      req.auditSummary = id ? "Ngân hàng tự động · thu hồi một máy trạm MB ở nhà" : "Ngân hàng tự động · thu hồi tất cả máy trạm MB ở nhà";
      return res.status(200).json(await state());
    }
    if (op === "stationPause") {
      const paused = b.paused === true;
      const err = await setStationPaused(db, String(b.id || ""), paused);
      if (err) return res.status(400).json({ error: err });
      req.auditSummary = `Ngân hàng tự động · ${paused ? "tạm dừng" : "chạy lại"} một máy trạm MB ở nhà`;
      return res.status(200).json(await state());
    }
    if (op === "stationActivate") {
      const err = await makeStationActive(db, String(b.id || ""));
      if (err) return res.status(400).json({ error: err });
      req.auditSummary = "Ngân hàng tự động · giao một máy trạm đọc MB";
      return res.status(200).json(await state());
    }
    if (op === "stationRename") {
      await renameStation(db, String(b.id || ""), String(b.name || ""));
      req.auditSummary = "Ngân hàng tự động · đổi tên máy trạm MB ở nhà";
      return res.status(200).json(await state());
    }
    if (op === "mbCheck" && (await loadMbConfig(db)).mode === "station") {
      const st = await loadStation(db);
      if (!stationCount(st)) return res.status(200).json({ ...(await state()), check: { ran: false, why: "station", message: "Chưa có trạm ở nhà: tạo mã trạm và cài chương trình trạm (xem bước 3)." } });
      await requestStationCheck(db);
      const msg = stationOnline(st)
        ? "Đã báo máy trạm đang giữ lượt đọc MB ngay. Kết quả hiện ở dòng \"Đọc lần cuối\" trong khoảng 1 phút (trang tự tải lại)."
        : "Đã ghi yêu cầu, nhưng không máy trạm nào đang liên lạc: kiểm tra máy ở nhà còn bật và có mạng.";
      return res.status(200).json({ ...(await state()), check: { ran: false, why: "station", message: msg } });
    }
    if (op === "mbCheck") {
      const r = await runMbPoll(db, "admin");
      return res.status(200).json({ ...(await state()), check: r });
    }
    if (op === "simulate") {
      // Chỉ phân tích, KHÔNG duyệt, KHÔNG ghi gì
      const a: any = await analyse(db, { enabled: true, autoApprove: true, accountNumber: "" }, {
        code: extractCodes("", b.content), amount: Math.round(Number(b.amount) || 0), transferType: "in", accountNumber: "",
      });
      return res.status(200).json({ outcome: a.outcome, label: OUTCOME_LABEL[a.outcome as Outcome], note: a.note || "", email: a.email || "", due: a.due || 0, code: a.code || "" });
    }
    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) { return sendApiError(res, err); }
}
