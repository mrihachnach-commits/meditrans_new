/**
 * v11.18: hiển thị Markdown (bản dịch, tóm tắt) — tách riêng để thư viện react-markdown/remark/rehype (~340 KB) chỉ tải khi
 * có nội dung cần hiển thị, không tải ở màn đăng nhập. HTML trong Markdown được lọc theo danh sách cho phép (rehypeSafeHtml).
 */
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSafeHtml from '../utils/rehypeSafeHtml';

export default function MarkdownView({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, rehypeSafeHtml]}>
      {children}
    </ReactMarkdown>
  );
}
