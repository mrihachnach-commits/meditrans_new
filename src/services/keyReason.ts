/** v14: vì sao không còn key nào để dịch — báo đúng nguyên nhân thay cho câu chung "Không có API Key khả dụng" */
export interface KeyInfo { value?: string; disabled?: boolean; levelLocked?: boolean; isProxy: boolean; isSystem?: boolean }

export function whyNoKey(keys: KeyInfo[], level: number, folder: 'all' | 'gemini' | 'shopaikey', loadError = ''): string {
  if (loadError) return /quota|exhausted/i.test(loadError)
    ? 'Không đọc được key của bạn vì Firestore đã hết hạn mức đọc trong ngày. Key vẫn còn, thử lại sau hoặc nâng gói Firebase.'
    : `Không đọc được key của bạn từ Firestore (${loadError.slice(0, 60)}). Key vẫn còn; tải lại trang hoặc kiểm tra quy tắc Firestore.`;
  const own = keys.filter(k => !k.isSystem && (k.value || '').trim());
  if (!own.length) return keys.some(k => k.isSystem && k.disabled)
    ? 'Bạn đang tắt Key hệ thống. Bật lại trong Quản lý API Key.'
    : 'Tài khoản chưa có key nào. Thêm key Google Gemini trong Quản lý API Key.';
  if (own.every(k => k.disabled)) return 'Các key trong Quản lý API Key đều đang tắt. Bật lại ít nhất một key.';
  if (level < 4 && own.every(k => k.isProxy || k.disabled))
    return 'Key đang có là key Proxy (không phải Google Gemini), chỉ dùng được từ Level 4. Level hiện tại cần key Google Gemini.';
  if (level <= 2 && own.every(k => k.levelLocked || k.disabled || k.isProxy))
    return 'Level 1–2 chỉ dùng 1 key Google Gemini (key thêm sớm nhất); key đó đang tắt hoặc không dùng được.';
  if (level >= 4 && folder !== 'all')
    return `Thư mục key đang chọn (${folder === 'gemini' ? 'Google Gemini' : 'Proxy'}) không có key dùng được. Chọn Tất cả hoặc thêm key.`;
  return 'Không có key nào dùng được lúc này. Mở Quản lý API Key để kiểm tra.';
}
