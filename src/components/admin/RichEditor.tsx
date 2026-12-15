/**
 * v12.9: SmoothEditor (https://github.com/hnanh90/smooth-editor, Apache-2.0) — soạn thảo dạng block:
 * tiêu đề, danh sách, liên kết, trích dẫn, hộp ghi chú (callout), các bước (steps), lưới ảnh, slider, ảnh + chữ, bảng, nhãn.
 * Tải riêng (lazy) để không làm nặng ứng dụng dịch; chỉ quản trị viên mở trình soạn mới tải.
 */
import React from 'react';
import { SmoothEditor } from '@hnanh90/smooth-editor-react';
import '@hnanh90/smooth-editor/styles/smooth-content.css';
import '@hnanh90/smooth-editor/styles/smooth-editor.css';

// màu theo nhận diện MedTran v3.1
const THEME = {
  text: '#172033', muted: '#4d5970', border: '#dde3ec', surface: '#ffffff', surfaceAlt: '#f5f8fc', accent: '#2340a8', radius: '12px',
} as const;

type Props = { value: string; onChange: (html: string) => void; placeholder?: string; minHeight?: number; readOnly?: boolean };

export default function RichEditor({ value, onChange, placeholder, minHeight = 420, readOnly }: Props) {
  const [host, setHost] = React.useState<HTMLDivElement | null>(null);
  return (
    <div ref={setHost} className="medtran-rich relative">
      {host && (
        <SmoothEditor
          value={value}
          onChange={onChange}
          labels="vi"
          outputMode="classes"
          placeholder={placeholder || 'Viết nội dung… Dùng thanh công cụ để chèn hộp ghi chú, các bước, bảng, lưới ảnh.'}
          minHeight={minHeight}
          readOnly={readOnly}
          theme={THEME}
          requireAltText
          dialogContainer={host}
        />
      )}
    </div>
  );
}
