/** v12.2: cấu hình trợ lý MedTran — Firestore assistantConfig/main (chỉ Quản trị viên chính đọc/ghi; máy chủ đọc bằng Admin SDK) */
export interface AssistantConfig {
  enabled: boolean;
  landing: boolean;          // hiện trên trang web giới thiệu (khách chưa đăng nhập)
  app: boolean;              // hiện trong ứng dụng
  model: string;
  keyIds: string[];          // id các key Gemini của tài khoản quản trị viên chính dùng cho trợ lý; trống = mọi key Gemini đang hoạt động
  guestDailyLimit: number;   // số tin nhắn / ngày / khách (theo địa chỉ mạng, đã băm)
  userDailyLimit: number;    // số tin nhắn / ngày / tài khoản đã đăng nhập
  globalDailyLimit: number;  // tổng tin nhắn / ngày cho toàn hệ thống (bảo vệ key)
  maxInputChars: number;
  maxTurns: number;          // số lượt hỏi–đáp gần nhất gửi kèm
  maxOutputTokens: number;
  welcome: string;
  suggestions: string[];
  adminNotes: string;        // ghi chú bổ sung kiến thức (không thay được quy tắc an toàn)
  logChats: boolean;         // v12.3: lưu hội thoại cho quản trị xem (assistantChats)
  feedback: boolean;         // v12.3: cho phép góp ý / chấm câu trả lời (collection feedback)
  feedbackDailyLimit: number;// số góp ý / ngày / người
  updatedAt?: string;
  updatedBy?: string;
}

export const ASSISTANT_MODELS = ["gemini-3.1-flash-lite", "gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-flash-lite-latest", "gemini-flash-latest"];

export const DEFAULT_ASSISTANT: AssistantConfig = {
  enabled: true,
  landing: true,
  app: true,
  model: "gemini-3.1-flash-lite",
  keyIds: [],
  guestDailyLimit: 15,
  userDailyLimit: 40,
  globalDailyLimit: 1500,
  maxInputChars: 600,
  maxTurns: 6,
  maxOutputTokens: 900,
  welcome: "Xin chào, mình là MedTran. Bạn cần hướng dẫn gì về cách dùng MedTran: thêm key, dịch tài liệu, giữ định dạng, nâng cấp tài khoản…?",
  suggestions: ["Bắt đầu dùng MedTran thế nào?", "Lấy key Gemini miễn phí ở đâu?", "Dịch giữ định dạng khác gì dịch thường?", "Level 1 và Level 2 khác nhau ra sao?"],
  adminNotes: "",
  logChats: true,
  feedback: true,
  feedbackDailyLimit: 10,
};

const int = (v: any, lo: number, hi: number, d: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const str = (v: any, max: number, d = "") => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max) : d);

export function normalizeAssistant(raw: any): AssistantConfig {
  const d = DEFAULT_ASSISTANT;
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    enabled: r.enabled !== false,
    landing: r.landing !== false,
    app: r.app !== false,
    model: ASSISTANT_MODELS.includes(r.model) ? r.model : d.model,
    keyIds: Array.isArray(r.keyIds) ? r.keyIds.filter((x: any) => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x)).slice(0, 50) : [],
    guestDailyLimit: int(r.guestDailyLimit, 0, 500, d.guestDailyLimit),
    userDailyLimit: int(r.userDailyLimit, 0, 2000, d.userDailyLimit),
    globalDailyLimit: int(r.globalDailyLimit, 0, 100000, d.globalDailyLimit),
    maxInputChars: int(r.maxInputChars, 100, 2000, d.maxInputChars),
    maxTurns: int(r.maxTurns, 1, 12, d.maxTurns),
    maxOutputTokens: int(r.maxOutputTokens, 200, 2048, d.maxOutputTokens),
    welcome: str(r.welcome, 400, d.welcome) || d.welcome,
    suggestions: Array.isArray(r.suggestions) ? r.suggestions.map((x: any) => str(x, 80)).filter(Boolean).slice(0, 6) : d.suggestions,
    adminNotes: str(r.adminNotes, 6000),
    logChats: r.logChats !== false,
    feedback: r.feedback !== false,
    feedbackDailyLimit: int(r.feedbackDailyLimit, 0, 100, d.feedbackDailyLimit),
    ...(typeof r.updatedAt === "string" ? { updatedAt: r.updatedAt } : {}),
    ...(typeof r.updatedBy === "string" ? { updatedBy: r.updatedBy } : {}),
  };
}
