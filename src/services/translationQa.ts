/**
 * v14.1: rút từ rà soát bản dịch "Manual of Musculoskeletal Ultrasound" (965 dòng lỗi).
 * - Chữ viết tắt định nghĩa trong sách ("humeral head (HH)") → gửi kèm, không để AI đoán ("US" thành "Hoa Kỳ").
 * - Từ đa nghĩa có nghĩa y khoa bắt buộc → chỉ gửi gợi ý khi trang có từ đó.
 * - Hậu kiểm: cặp đối nghĩa, từ chỉ mức, mất chủ ngữ → gắn cờ trong bảng sửa (không tốn token).
 */

/** "cụm đầy đủ (VIẾT TẮT)" → [viết tắt, cụm đầy đủ]; chỉ nhận khi chữ cái viết tắt khớp chữ đầu các từ (Schwartz–Hearst). */
export function findAbbreviations(text: string): [string, string][] {
  const out: [string, string][] = [];
  const re = /((?:[A-Za-z][\w'’-]*[ \t]+){1,8})\(([A-Z][A-Za-z0-9]{0,7}[A-Z0-9]s?)\)/g;
  for (const m of (text || '').replace(/\s+/g, ' ').matchAll(re)) {
    const abbr = m[2];
    const core = abbr.replace(/(?<=[A-Z]{2})s$/, '').toLowerCase();
    const words = m[1].trim().split(/\s+/).slice(-Math.min(core.length + 4, core.length * 2));
    const long = words.join(' ');
    const lw = long.toLowerCase();
    let si = core.length - 1, li = lw.length - 1;
    for (; si >= 0; si--) {
      const c = core[si];
      if (!/[a-z0-9]/.test(c)) continue;
      while (li >= 0 && (lw[li] !== c || (si === 0 && li > 0 && /[a-z0-9]/.test(lw[li - 1])))) li--;
      if (li < 0) break;
      li--;
    }
    if (si >= 0) continue;
    const full = long.slice(lw.lastIndexOf(' ', li + 1) + 1).replace(/^(?:the|a|an|of|and|or|in)\s+/i, '');
    if (full.length > abbr.length && full.split(' ').length <= core.length + 3) out.push([abbr, full]);
  }
  return out;
}

/** Từ đa nghĩa: [mẫu nhận diện trong câu gốc, gợi ý gửi AI]. */
const POLYSEMY: [RegExp, string][] = [
  [/\bradi(?:al|us)\b/i, 'radial / radius in limb anatomy (hand, wrist, forearm, elbow) = phía quay / xương quay (radial artery = động mạch quay); "theo hướng nan hoa" only for breast scan planes; never "bán kính" for the bone'],
  [/\bdigital\s+(?:nerves?|arter(?:y|ies)|vessels?|branch(?:es)?)\b/i, 'digital nerve / artery = thần kinh / động mạch ngón (tay, chân), never "kỹ thuật số"'],
  [/\b(?:ultrasound|sonographic|imaging|US|MRI|CT|Doppler)\s+(?:study|studies|examination)\b|\b(?:this|the|each|every|a|follow-up)\s+stud(?:y|ies)\s+(?:of|is|was|should|must)\b/i, 'an imaging "study" = lần khảo sát / khảo sát; "nghiên cứu" only for a research study'],
  [/\b(?:dorsal|volar|palmar|plantar|medial|lateral|anterior|posterior|superior|inferior|ulnar|radial|deep|superficial)\s+aspects?\b/i, 'anatomical "aspect" = mặt / phía (dorsal aspect = mặt mu), never "khía cạnh"'],
  [/\brecurrent\s+(?:\w+\s+)?(?:nerves?|arter(?:y|ies)|branch(?:es)?)\b/i, 'recurrent nerve / artery / branch = (thần kinh, động mạch, nhánh) quặt ngược, never "tái phát"'],
  [/\btrigger\s+(?:finger|thumb|digit)s?\b/i, 'trigger finger / thumb = ngón tay lò xo / ngón cái lò xo, never "cò súng"'],
  [/\bsynovitis\b/i, 'synovitis = viêm màng hoạt dịch, never "viêm bao hoạt dịch"'],
  [/\bcapitellum\b/i, 'capitellum = chỏm con (xương cánh tay), never "lồi cầu"'],
  [/\b(?:CMC|carpometacarpal)\b/i, 'carpometacarpal (CMC) joint = khớp cổ–bàn tay (first CMC = khớp cổ–bàn tay thứ nhất), never "khớp bàn ngón tay"'],
  [/\bankles?\b/i, 'ankle (joint, region) = cổ chân; "mắt cá (trong / ngoài)" only for the malleolus'],
  [/\b(?:spondyloarthr\w*|SpA)\b/, 'spondyloarthritis / spondyloarthropathy (SpA) = bệnh lý viêm cột sống, never "viêm cột sống dính khớp" (that is ankylosing spondylitis)'],
  [/\b(?:subacromial|subcoracoid|internal|posterosuperior|anterosuperior|femoroacetabular|shoulder|hip|ankle)\s+impingement\b/i, 'joint impingement (subacromial, subcoracoid, internal, femoroacetabular…) = (hội chứng) chạm; "chèn ép" only for compression of a nerve or vessel'],
  [/\bsnapping\b/i, 'snapping (hip, tendon, triceps, nerve) = bật (háng bật, bật gân), never "trật"'],
  [/\b(?:TAX|LAX)\b|\b(?:transverse|longitudinal)\s+slide\b/, 'TAX / LAX slide = trượt ngang / trượt dọc (moving the probe), keep "TAX" / "LAX" as written'],
];

/** Gợi ý từ đa nghĩa cho đoạn chữ (rỗng nếu không có từ nào). */
export function polysemyPrompt(text: string): string {
  const t = (text || '').replace(/<\/?\d+>/g, ' ');
  const hits = POLYSEMY.filter(([re]) => re.test(t)).map(([, h]) => h);
  return hits.length ? `\nMedical meaning of ambiguous words on this page (use it unless the context is clearly not anatomical / clinical): ${hits.join('; ')}.` : '';
}

/** Lời dặn chung cho bản dịch giữ định dạng (A5). */
export const LAYOUT_DOC_RULES = `
Readers are physicians. Headings: ALL-CAPS stays ALL-CAPS; a Title Case heading becomes Vietnamese sentence case (capital first letter, proper names and abbreviations only: "Rotator Cuff Atrophy" → "Teo cơ chóp xoay"), never capitalize every word. Mnemonics and memory aids built on English letters or words (e.g. SITS) stay in English, followed by a short Vietnamese explanation in parentheses; never translate them literally. A short standalone line (label, list item, caption fragment) is still medical text: translate it with its medical meaning. Abbreviations: keep them exactly as written; never expand or guess an abbreviation the text does not define, and never read "US" as a country in a medical text (US = ultrasound = siêu âm).`;

// ───────────── hậu kiểm ─────────────
const L = '(?<![\\p{L}])', R = '(?![\\p{L}])';
const vi = (s: string) => new RegExp(L + s + R, 'iu');
const SIDE = '(?:mặt|phía|bờ|ngăn|lồi cầu|mắt cá|sụn chêm|cột|dải)', END = '(?:đầu|phía|đoạn|phần|bờ|đốt|cực|1/3)';
/** Mỗi vế: [mẫu trong gốc, mẫu trong bản dịch, tên gốc, nghĩa đúng]. Gốc chỉ có vế A mà bản dịch chỉ có nghĩa vế B → gắn cờ. */
type Side = [RegExp, RegExp, string, string];
const OPPOSITE: [Side, Side][] = [
  [[/\bhyperecho(?:ic|genic)\b/i, vi('tăng âm'), 'hyperechoic', 'tăng âm'], [/\bhypoecho(?:ic|genic)\b/i, vi('giảm âm'), 'hypoechoic', 'giảm âm']],
  [[/\bpassive(?:ly)?\b/i, vi('thụ động'), 'passive', 'thụ động'], [/\bactive(?:ly)?\b/i, vi('chủ động'), 'active', 'chủ động']],
  [[/\bvalgus\b/i, vi('(?:vẹo|lệch) (?:ra )?ngoài|valgus'), 'valgus', 'vẹo ngoài'], [/\bvarus\b/i, vi('(?:vẹo|lệch) (?:vào )?trong|varus'), 'varus', 'vẹo trong']],
  [[/\bmedial(?:ly)?\b/i, vi(SIDE + ' trong'), 'medial', 'phía trong'], [/\blateral(?:ly)?\b/i, vi(SIDE + ' ngoài'), 'lateral', 'phía ngoài']],
  [[/\bproximal(?:ly)?\b/i, vi(END + ' gần'), 'proximal', 'đầu gần'], [/\bdistal(?:ly)?\b/i, vi(END + ' xa'), 'distal', 'đầu xa']],
];
/** [từ chỉ mức trong gốc, bản dịch phải có, tên] */
const QUALIFIER: [RegExp, RegExp, string, string][] = [
  [/\bup to\s+[~≈]?\d/i, vi('(?:tới|đến|lên tới|tối đa|nhiều nhất)'), 'up to', 'tới / đến'],
  [/\bat least\s+\d/i, vi('(?:ít nhất|tối thiểu|không dưới|từ)'), 'at least', 'ít nhất'],
  [/\b(?:approximately|approx\.)\s*\d/i, /(?<![\p{L}])(?:khoảng|xấp xỉ|chừng|gần|ước)(?![\p{L}])|[~≈]/iu, 'approximately', 'khoảng'],
];

/** Các điểm nghi sai nghĩa của một khối (rỗng nếu ổn). */
export function qaIssues(src: string, dst: string): string[] {
  const s = (src || '').replace(/<\/?\d+>/g, '').replace(/\s+/g, ' ').trim();
  const d = (dst || '').replace(/<\/?\d+>/g, '').replace(/\s+/g, ' ').trim();
  if (!s || !d || s === d) return [];
  const out: string[] = [];
  for (const pair of OPPOSITE) for (const [a, b] of [pair, [pair[1], pair[0]]]) {
    if (a[0].test(s) && !b[0].test(s) && b[1].test(d) && !a[1].test(d)) out.push(`Gốc có "${a[2]}" (${a[3]}) nhưng bản dịch là "${b[3]}"`);
  }
  for (const [q, ok, name, want] of QUALIFIER) {
    if (q.test(s) && !ok.test(d)) out.push(`Gốc có "${name}" mà bản dịch thiếu "${want}"`);
  }
  if (/^\p{Lu}/u.test(s) && /^(?:[.,;:]|\p{Ll})/u.test(d)) {
    const w = d.match(/^[\p{L}\p{N}-]+/u)?.[0] || '';
    if (!w || !s.includes(w)) out.push('Câu dịch mở đầu bằng chữ thường hoặc dấu câu: có thể mất chủ ngữ, nên dịch lại cùng câu trước');
  }
  return out;
}

/** Tiêu đề Title Case mà bản dịch viết hoa MỌI chữ ("Teo Cơ Chóp Xoay") → kiểu câu; giữ tên riêng / viết tắt có trong gốc. */
export function sentenceCaseHeading(src: string, dst: string): string {
  const s = (src || '').replace(/<\/?\d+>/g, '').trim();
  if (!s || s.length > 90 || /[.!?:]$/.test(s) || s === s.toUpperCase()) return dst;
  const sw = s.split(/\s+/).filter(w => /\p{L}/u.test(w));
  if (sw.length < 2 || sw.filter(w => /^\p{Lu}/u.test(w)).length < Math.ceil(sw.length * 0.6)) return dst;
  const keep = new Set(s.split(/[^\p{L}\p{N}'’-]+/u).filter(Boolean));
  const parts = dst.split(/(\s+)/);
  const words = parts.filter((p, i) => i % 2 === 0 && /\p{L}/u.test(p) && !/[<>]/.test(p));
  if (words.length < 3 || !words.every(w => /^\p{Lu}/u.test(w))) return dst;
  let first = true;
  return parts.map((p, i) => {
    if (i % 2 || !/\p{L}/u.test(p) || /[<>]/.test(p)) return p;
    const core = p.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'’-]+$/gu, '');
    const isFirst = first; first = false;
    if (isFirst || keep.has(core) || /\p{Lu}.*\p{Lu}/u.test(core)) return p;
    return p.replace(core, core.charAt(0).toLocaleLowerCase('vi') + core.slice(1));
  }).join('');
}
