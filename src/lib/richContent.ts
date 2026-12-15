/**
 * v12.9: nội dung soạn bằng SmoothEditor (trình soạn thảo dạng block).
 * Bài viết / trang vẫn lưu trong trường `body` như cũ; nội dung HTML có dòng đánh dấu ở đầu để máy chủ và
 * bước dựng trang biết đó là HTML (đã lọc theo danh sách cho phép của SmoothEditor), không phải Markdown.
 */
export const RICH_MARKER = '<!--smooth-editor-->';
export const isRich = (body: string | null | undefined) => typeof body === 'string' && body.trimStart().startsWith(RICH_MARKER);
export const stripRich = (body: string) => (isRich(body) ? body.trimStart().slice(RICH_MARKER.length).replace(/^\s*\n/, '') : body);
export const wrapRich = (html: string) => `${RICH_MARKER}\n${html || ''}`;
/** Đếm từ của nội dung HTML (bỏ thẻ) */
export const richWords = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').split(/\s+/).filter(Boolean).length;
