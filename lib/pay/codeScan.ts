/**
 * v19.2: tách khỏi bankCore.ts để chương trình trạm ở nhà (tram-mb) dùng chung mà không kéo theo firebase-admin.
 * MT… gói Level/Lưu trữ, MK… gói Hỗ trợ lấy key (v13).
 */
export const CODE_SCAN = /M[TK][A-HJ-NP-Z2-9]{6}/g;

/** Lấy các mã MT… có thể có trong giao dịch (ưu tiên trường code nguồn đã tách sẵn) */
export function extractCodes(code: unknown, content: unknown): string[] {
  const out = new Set<string>();
  const add = (s: unknown) => {
    const up = String(s || "").toUpperCase();
    for (const m of up.match(CODE_SCAN) || []) out.add(m);
    // một số ngân hàng chèn dấu cách / dấu chấm vào giữa: "MT K7Q2 XP"
    const squashed = up.replace(/[^A-Z0-9]/g, "");
    for (const m of squashed.match(CODE_SCAN) || []) out.add(m);
  };
  add(code); add(content);
  return [...out].slice(0, 5);
}
