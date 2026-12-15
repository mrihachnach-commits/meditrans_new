import sanitizeHtml from "sanitize-html";
import { toSanitizeHtmlOptions } from "@hnanh90/smooth-editor/policy";

/**
 * v12.9: nội dung soạn bằng SmoothEditor — lưu trong `body` với dòng đánh dấu ở đầu (giống src/lib/richContent.ts).
 * Máy chủ lọc HTML theo danh sách cho phép của SmoothEditor (chế độ class: bỏ mọi `style`, chỉ giữ class se-*)
 * trước khi lưu, nên dù ai gửi thẳng API cũng không chèn được script hay thuộc tính lạ.
 */
export const RICH_MARKER = "<!--smooth-editor-->";
export const isRich = (body: unknown): boolean => typeof body === "string" && body.trimStart().startsWith(RICH_MARKER);
export const stripRich = (body: string) => (isRich(body) ? String(body).trimStart().slice(RICH_MARKER.length).replace(/^\s*\n/, "") : body);

export function sanitizeRich(html: string): string {
  return sanitizeHtml(String(html || ""), toSanitizeHtmlOptions({ outputMode: "classes" }) as any).trim();
}

/** Chuẩn hoá trường body trước khi lưu: HTML trực quan → lọc lại và giữ dấu; Markdown → giữ nguyên. */
export function normalizeBody(body: string): string {
  if (!isRich(body)) return body;
  return `${RICH_MARKER}\n${sanitizeRich(stripRich(body))}`;
}

/** Độ dài chữ thật (bỏ thẻ) — để kiểm tra "nội dung quá ngắn" đúng với cả HTML */
export const textLength = (body: string) => (isRich(body) ? stripRich(body).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length : body.trim().length);
