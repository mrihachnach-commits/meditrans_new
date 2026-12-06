/**
 * v11.5.2: Bản dịch "tràn" sang khối sau — model nhỏ dịch luôn phần câu của khối kế tiếp vào khối trước (câu bị tách
 * giữa chừng thành 2 khối: Atlas siêu âm vú tr.69 "…are not seen on" | "mammography, but they could…"). Khối sau vẫn có
 * bản dịch riêng nên đoạn đó xuất hiện HAI LẦN: khối trước dài gấp rưỡi, bộ máy phải thu chữ / tràn chồng lên khối dưới.
 * dropSpilledTail chỉ bắt khi đuôi trùng TỪNG CHỮ; ở đây so khớp gần đúng (cặp từ liền nhau) với bản dịch của khối sau,
 * và chỉ cắt khi khối trước dài hơn mức bình thường của trang khoảng bằng độ dài phần trùng.
 */
interface Blk { id: string; plain: string; text: string; translatable: boolean; x0: number; x1: number; top: number; bottom: number; size: number }

const plainLen = (t: string) => t.replace(/<\/?\d+>/g, '').replace(/\s+/g, ' ').trim().length;
const norm = (tok: string) => tok.replace(/<\/?\d+>/g, '').toLowerCase().replace(/[“”"'‘’().,;:!?\[\]{}…–—-]/g, '');

function bigrams(toks: string[]): string[] {
  const w = toks.filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i + 1 < w.length; i++) out.push(w[i] + ' ' + w[i + 1]);
  return out;
}

export function dropFuzzySpill(blocks: Blk[], out: Record<string, string>): string[] {
  const fixed: string[] = [];
  const tr = blocks.filter(b => b.translatable && out[b.id] && b.plain.trim().length > 0);
  const ratios = tr.filter(b => b.plain.length >= 40).map(b => plainLen(out[b.id]) / b.plain.replace(/\s+/g, ' ').trim().length).sort((a, c) => a - c);
  const r = ratios.length ? Math.min(1.6, Math.max(0.9, ratios[Math.floor(ratios.length / 2)])) : 1.25;
  const sameCol = (a: Blk, b: Blk) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.3 * Math.min(a.x1 - a.x0, b.x1 - b.x0);
  for (let i = 0; i < tr.length; i++) {
    const A = tr[i];
    // khối kế tiếp: khối dịch được gần nhất phía dưới cùng cột, hoặc khối liền sau trong thứ tự đọc
    const below = tr.filter(o => o !== A && sameCol(A, o) && o.top >= A.bottom - 0.5 * A.size && o.top - A.bottom < 3 * A.size)
      .sort((a, c) => a.top - c.top)[0];
    const cands = [below, tr[i + 1]].filter((x, k, arr): x is Blk => !!x && arr.indexOf(x) === k);
    for (const B of cands) {
      const va = out[A.id], vb = out[B.id];
      if (!va || !vb) continue;
      const lenA = plainLen(va), lenB = plainLen(vb);
      const srcA = A.plain.replace(/\s+/g, ' ').trim().length;
      if (lenB < 25 || srcA < 15) continue;
      const expected = r * srcA;
      if (lenA < expected + 0.45 * lenB) continue; // khối trước không dài bất thường → không tràn
      const toks = va.split(/\s+/);
      const nt = toks.map(norm);
      const bB = new Set(bigrams(vb.split(/\s+/).map(norm)));
      if (bB.size < 4) continue;
      let best = { f: 0, k: -1 };
      for (let k = Math.max(2, Math.floor(toks.length * 0.25)); k <= toks.length - 3; k++) {
        const tail = bigrams(nt.slice(k));
        if (tail.length < 3) continue;
        const hit = tail.filter(g => bB.has(g)).length;
        const p = hit / tail.length, rc = hit / bB.size;
        const f = p + rc > 0 ? (2 * p * rc) / (p + rc) : 0;
        if (f > best.f + 1e-9) best = { f, k };
      }
      if (best.k < 0 || best.f < 0.55) continue;
      const head = toks.slice(0, best.k).join(' ').replace(/[\s,;:–-]+$/, '').trim();
      if (plainLen(head) < 0.55 * expected) continue; // cắt quá nhiều → có thể là lặp thật
      // bỏ thẻ <n> mở/đóng lẻ sau khi cắt
      out[A.id] = head.replace(/<(\d+)>[\s\S]*?<\/\1>|<\/?\d+>/g, (w, k) => (k ? w : '')).trim();
      fixed.push(A.id);
      break;
    }
  }
  return fixed;
}
