/**
 * v12.11: kiểm tra SEO ngay khi soạn bài (theo bộ kỹ năng SEO: on-page, E-E-A-T/YMYL, liên kết nội bộ).
 * Chỉ là gợi ý, không chặn lưu. Bản kiểm tra đầy đủ sau khi dựng trang: Quản trị → SEO.
 */
import React, { useMemo } from 'react';
import { CheckCircle2, AlertTriangle, Circle } from 'lucide-react';
import { isRich, stripRich } from '../../lib/richContent';

const fold = (s: string) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase();
export const SUFFIX = ' | MedTran';
export const seoTitleOf = (title: string, seoTitle?: string) => {
  const t = (seoTitle || title || '').trim();
  return /MedTran/.test(t) || `${t}${SUFFIX}`.length > 60 ? t : `${t}${SUFFIX}`;
};

type Post = { slug: string; title: string; description: string; body: string; seoTitle?: string; keyword?: string; reviewer?: string };
type Check = { ok: boolean | null; label: string; hint?: string };

export function seoChecks(p: Post): Check[] {
  const rich = isRich(p.body);
  const raw = rich ? stripRich(p.body) : p.body || '';
  const plain = rich ? raw.replace(/<[^>]+>/g, ' ') : raw.replace(/[#>*_`|[\]()!-]/g, ' ');
  const words = plain.split(/\s+/).filter(Boolean).length;
  const h2 = rich ? [...raw.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map(m => m[1].replace(/<[^>]+>/g, '')) : [...raw.matchAll(/^##\s+(.+)$/gm)].map(m => m[1]);
  const firstPara = rich ? ((/<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(raw) || [])[1] || '').replace(/<[^>]+>/g, '') : (raw.split(/\n\s*\n/).find(b => b.trim() && !/^(#|!|\||-|\d+\.|>)/.test(b.trim())) || '');
  const links = rich ? [...raw.matchAll(/href="([^"]+)"/g)].map(m => m[1]) : [...raw.matchAll(/\]\(([^)\s]+)/g)].map(m => m[1]);
  const postLinks = new Set(links.filter(h => /^(\/|https:\/\/www\.medtran\.top\/)bai-viet\/[a-z0-9-]+\//.test(h)).map(h => h.replace('https://www.medtran.top', '')));
  postLinks.delete(`/bai-viet/${p.slug}/`);
  const external = links.filter(h => /^https?:\/\//.test(h) && !h.startsWith('https://www.medtran.top')).length;
  const imgsNoAlt = rich ? [...raw.matchAll(/<img\b[^>]*>/gi)].filter(m => !/\balt="[^"]+"/.test(m[0])).length : [...raw.matchAll(/!\[\s*\]\(/g)].length;
  const title = seoTitleOf(p.title, p.seoTitle);
  const kw = fold(p.keyword || '').trim();
  const has = (s: string) => !!kw && fold(s).includes(kw);
  const genericAnchor = rich
    ? [...raw.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].some(m => /^(xem them|tai day|bam vao day|click)$/i.test(fold(m[1].replace(/<[^>]+>/g, '')).trim()))
    : [...raw.matchAll(/\[([^\]]+)\]\(/g)].some(m => /^(xem them|tai day|bam vao day|click)$/i.test(fold(m[1]).trim()));
  return [
    { ok: title.length >= 30 && title.length <= 62, label: `Tiêu đề trên Google ${title.length} ký tự`, hint: 'Nên 50–60 ký tự, từ khoá chính ở gần đầu.' },
    { ok: (p.description || '').length >= 110 && (p.description || '').length <= 160, label: `Mô tả ${(p.description || '').length} ký tự`, hint: 'Nên 120–155 ký tự, nói lợi ích và mời đọc.' },
    { ok: kw ? true : null, label: kw ? `Từ khoá chính: "${p.keyword}"` : 'Chưa đặt từ khoá chính', hint: 'Cụm người đọc hay gõ trên Google, ví dụ "thuật ngữ siêu âm tuyến giáp".' },
    ...(kw ? [
      { ok: has(title), label: 'Từ khoá có trong tiêu đề' },
      { ok: has(p.description), label: 'Từ khoá có trong mô tả' },
      { ok: has(firstPara.slice(0, 600)), label: 'Từ khoá có ở đoạn mở đầu', hint: 'Trả lời thẳng câu hỏi chính trong 1–2 đoạn đầu.' },
      { ok: h2.some(has), label: 'Từ khoá (hoặc biến thể) có trong một tiêu đề H2', hint: 'Không bắt buộc; dùng tự nhiên, không nhồi.' },
    ] : []),
    { ok: /^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug || '') && (p.slug || '').length <= 70, label: 'Đường dẫn ngắn, không dấu, có gạch nối' },
    { ok: words >= 600, label: `${words} từ`, hint: 'Không có số chuẩn; bài hướng dẫn/thuật ngữ thường từ 600 từ trở lên để đủ hữu ích.' },
    { ok: h2.length >= 2, label: `${h2.length} tiêu đề H2`, hint: 'Chia bài thành các mục H2, nhiều mục viết dạng câu hỏi người đọc hay hỏi.' },
    { ok: postLinks.size >= 2, label: `${postLinks.size} liên kết sang bài viết khác`, hint: 'Nên 2–5 liên kết trong thân bài, anchor mô tả đúng bài đích.' },
    { ok: !genericAnchor, label: genericAnchor ? 'Có anchor chung chung ("xem thêm", "tại đây")' : 'Anchor liên kết cụ thể' },
    { ok: external > 0 || /tài liệu tham khảo/i.test(plain) ? true : null, label: external > 0 ? `${external} nguồn tham khảo bên ngoài` : 'Chưa có nguồn tham khảo bên ngoài', hint: 'Bài có số liệu y khoa nên trích hướng dẫn chuyên ngành, PubMed, DOI.' },
    { ok: imgsNoAlt === 0, label: imgsNoAlt ? `${imgsNoAlt} ảnh thiếu mô tả (alt)` : 'Ảnh đều có mô tả (alt)' },
    { ok: p.reviewer ? true : null, label: p.reviewer ? 'Có người thẩm định chuyên môn' : 'Chưa có người thẩm định chuyên môn', hint: 'Nội dung sức khoẻ (YMYL): ghi người thẩm định giúp tăng độ tin cậy.' },
  ];
}

export const SeoChecklist: React.FC<{ post: Post }> = ({ post }) => {
  const checks = useMemo(() => seoChecks(post), [post]);
  const okCount = checks.filter(c => c.ok === true).length;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold text-slate-700">Kiểm tra SEO</span>
        <span className="text-[11px] text-slate-500 tabular-nums">{okCount}/{checks.length} đạt</span>
      </div>
      <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-1.5">
        {checks.map((c, i) => (
          <li key={i} className="flex gap-1.5 text-[12px] leading-snug" title={c.hint}>
            {c.ok === true ? <CheckCircle2 className="w-3.5 h-3.5 mt-px text-emerald-600 shrink-0" /> : c.ok === false ? <AlertTriangle className="w-3.5 h-3.5 mt-px text-amber-500 shrink-0" /> : <Circle className="w-3.5 h-3.5 mt-px text-slate-300 shrink-0" />}
            <span className={c.ok === false ? 'text-slate-800' : 'text-slate-600'}>{c.label}{c.ok === false && c.hint ? <span className="block text-slate-400">{c.hint}</span> : null}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};
