import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * v19.3: Tổng quan kinh doanh — trang riêng /app/tong-quan, kiểu màn hình treo tường.
 *  - Vừa đúng một màn hình, không cuộn; tự co giãn cho máy tính, máy tính bảng (ngang/dọc) và điện thoại.
 *  - Tự làm mới 60 giây một lần; tạm dừng khi thẻ trình duyệt bị ẩn, tải ngay khi quay lại.
 *  - Làm mới chỉ thay số, không hiện vòng tải lại → không nhấp nháy. Mất mạng thì giữ số cũ và báo nhỏ ở góc.
 *  - Quyền xem do máy chủ kiểm tra (/api/admin/overview).
 */
export interface OverviewData {
  at: number; today: string; slowAt: number;
  members: { today: number; d7: number; d30: number; total: number; paidActive: number; series: { day: string; n: number }[] };
  revenue: { today: number; d7: number; d30: number; orders: { today: number; d7: number; d30: number }; payers: { today: number; d7: number; d30: number }; series: { day: string; revenue: number; orders: number }[] };
  translate: {
    ok: { today: number; d7: number; d30: number }; fail: { today: number; d7: number; d30: number }; docs: { today: number; d7: number; d30: number };
    activeToday: number; series: { day: string; ok: number; fail: number; docs: number }[]; kinds: Record<string, number>; errMonth: Record<string, number>;
  };
  orders: { pending: number; awaiting: number; recent: { status: string; at: number; amount: number; pkg: string; who: string }[] };
  station: null | { total: number; online: number; lastReportAt: string | null; list: { name: string; state: string }[] };
}

const REFRESH_MS = 60_000; // v19.7: 60 giây (trước 30) — đỡ một nửa lượt đọc khi để trang mở cả ngày
const nf = new Intl.NumberFormat('vi-VN');
const n = (v: number) => nf.format(Math.round(v || 0));
/** tiền: dưới 1 triệu ghi đủ; từ 1 triệu ghi gọn "1,25 tr" */
export function money(v: number, short = false): string {
  const x = Math.round(v || 0);
  if (short && x >= 1_000_000) return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: x >= 100_000_000 ? 0 : 2 }).format(x / 1_000_000)} tr`;
  return `${nf.format(x)}đ`;
}
const dm = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
const hm = (t: number) => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const ago = (t: number, now: number) => {
  const m = Math.max(0, Math.round((now - t) / 60000));
  if (m < 1) return 'vừa xong';
  if (m < 60) return `${m} phút trước`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} giờ trước` : `${Math.round(h / 24)} ngày trước`;
};
const pct = (a: number, b: number) => (b > 0 ? `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format((a / b) * 100)}%` : '0%');

const KIND_LABEL: Record<string, string> = { normal: 'Dịch thường', advanced: 'Dịch nâng cao', layout: 'Giữ định dạng', summary: 'Tóm tắt' };
const ERR_LABEL: Record<string, string> = { quota: 'Hết lượt (quota)', key: 'Key lỗi', network: 'Mạng', blocked: 'Bị chặn', other: 'Khác' };
const ST_LABEL: Record<string, string> = { active: 'Đang đọc MB', standby: 'Chờ sẵn', paused: 'Tạm dừng', offline: 'Mất kết nối', never: 'Chưa kết nối' };

const CSS = `
.bo{position:fixed;inset:0;z-index:300;height:100dvh;width:100vw;overflow:hidden;box-sizing:border-box;
  background:#0c1430;color:#eaf0fb;display:grid;gap:clamp(6px,1.1vmin,14px);padding:clamp(8px,1.5vmin,20px);
  grid-template-columns:repeat(12,minmax(0,1fr));
  grid-template-rows:auto minmax(0,1fr) minmax(0,1.75fr) minmax(0,1.35fr);
  font-size:clamp(10px,calc(.5vw + .8vh),17px);line-height:1.25;
  --s1:#338ced;--bad:#eb6263;--warn:#f2b84b;--good:#3fcf8e;--t2:#a8b6d6;--t3:#7f8db0;--card:#152049;--line:rgba(255,255,255,.08)}
.bo *{box-sizing:border-box}
.bo-card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:.75em .95em;min-width:0;min-height:0;overflow:hidden;display:flex;flex-direction:column}
.bo-h{grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;gap:1em;min-width:0}
.bo-h h1{margin:0;font-size:1.35em;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bo-h h1 b{color:#6cc4ee;font-weight:650}
.bo-meta{display:flex;align-items:center;gap:.8em;color:var(--t2);font-size:.9em;white-space:nowrap}
.bo-dot{display:inline-block;width:.6em;height:.6em;border-radius:50%;background:var(--good);margin-right:.35em;vertical-align:middle}
.bo-dot.off{background:var(--warn)}
.bo-btn{background:transparent;border:1px solid var(--line);color:#eaf0fb;border-radius:8px;padding:.3em .7em;font:inherit;cursor:pointer;text-decoration:none}
.bo-btn:hover{background:rgba(255,255,255,.07)}
.bo-k{grid-column:span 2;justify-content:space-between}
.bo-c{grid-column:span 6}
.bo-p{grid-column:span 4}
.bo-lab{color:var(--t2);font-size:.92em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bo-big{font-size:clamp(18px,calc(1.2vw + 2.3vh),54px);font-weight:700;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.bo-sub{color:var(--t2);font-size:.9em;display:flex;gap:.9em;flex-wrap:wrap;row-gap:.15em;font-variant-numeric:tabular-nums}
.bo-sub b{color:#eaf0fb;font-weight:600}
.bo-ct{display:flex;justify-content:space-between;align-items:baseline;gap:.8em;margin-bottom:.4em;min-width:0}
.bo-ct h2{margin:0;font-size:1.02em;font-weight:600;white-space:nowrap}
.bo-cap{color:var(--t2);font-size:.9em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.bo-leg{display:inline-flex;align-items:center;gap:.3em;margin-left:.7em}
.bo-sw{display:inline-block;width:.7em;height:.7em;border-radius:2px}
.bo-plot{flex:1;min-height:0;display:flex;flex-direction:column}
.bo-area{flex:1;min-height:0;position:relative;border-top:1px dashed var(--line);border-bottom:1px solid rgba(255,255,255,.18)}
.bo-max{position:absolute;top:-.1em;left:0;transform:translateY(-100%);font-size:.8em;color:var(--t3)}
.bo-bars{position:absolute;inset:0;display:flex;align-items:flex-end;gap:2px}
.bo-col{flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;gap:2px;cursor:default;min-width:0}
.bo-col:hover .bo-seg{filter:brightness(1.25)}
.bo-seg{width:100%;border-radius:4px 4px 0 0;min-height:0}
.bo-seg+.bo-seg{border-radius:4px 4px 0 0}
.bo-col.today .bo-seg{outline:1px solid rgba(255,255,255,.55);outline-offset:1px}
.bo-x{display:flex;justify-content:space-between;color:var(--t3);font-size:.8em;margin-top:.25em}
.bo-row{display:flex;align-items:center;justify-content:space-between;gap:.6em;padding:.22em 0;border-bottom:1px solid var(--line);min-width:0;font-variant-numeric:tabular-nums}
.bo-row:last-child{border-bottom:0}
.bo-row span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bo-num2{display:flex;gap:1.2em;margin-bottom:.35em}
.bo-num2 div{min-width:0}
.bo-num2 strong{display:block;font-size:1.7em;font-weight:700;font-variant-numeric:tabular-nums}
.bo-warn{color:var(--warn)}
.bo-hb{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:.25em .6em;font-variant-numeric:tabular-nums}
.bo-hb i{display:block;height:.55em;border-radius:0 4px 4px 0;background:var(--s1);min-width:2px}
.bo-hb i.bad{background:var(--bad)}
.bo-two{display:grid;grid-template-columns:1fr 1fr;gap:1.2em;flex:1;min-height:0}
.bo-two>div{min-width:0;min-height:0;overflow:hidden}
.bo-mini{font-size:.85em;color:var(--t2);margin-bottom:.3em}
.bo-empty{color:var(--t3);font-size:.95em}
.bo-err{position:absolute;right:1em;bottom:.6em;font-size:.8em;color:var(--warn);background:rgba(0,0,0,.35);padding:.2em .6em;border-radius:6px}
.bo-gate{position:fixed;inset:0;z-index:300;display:flex;align-items:center;justify-content:center;background:#0c1430;color:#eaf0fb;padding:24px;text-align:center}
@media (max-aspect-ratio:1/1) and (min-width:600px){
  .bo{grid-template-columns:repeat(6,minmax(0,1fr));grid-template-rows:auto repeat(2,minmax(0,1fr)) repeat(2,minmax(0,1.5fr)) minmax(0,1.45fr);
    font-size:clamp(11px,calc(1vw + .55vh),18px)}
  .bo-k{grid-column:span 2}.bo-c{grid-column:1/-1}.bo-p{grid-column:span 2}
  .bo-two{grid-template-columns:1fr}.bo-two>div+div{display:none}
}
@media (max-width:599px){
  .bo{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:auto repeat(3,minmax(0,1fr)) repeat(2,minmax(0,1.25fr)) minmax(0,1.1fr);
    font-size:clamp(9px,1.55vh,13px);gap:6px;padding:8px}
  .bo-k{grid-column:span 1}.bo-c{grid-column:1/-1}.bo-p{grid-column:span 1}.bo-p3{display:none}
  .bo-hide-sm{display:none !important}
  .bo-big{font-size:clamp(16px,3.4vh,30px)}
}
@media (max-height:520px) and (min-width:600px){
  .bo{font-size:clamp(9px,calc(.4vw + .9vh),13px);gap:6px;padding:8px}
  .bo-big{font-size:clamp(15px,calc(.8vw + 2.4vh),30px)}
  .bo-hide-short{display:none !important}
}
`;

function BarChart({ cols, series, fmt, today, empty, label }: {
  cols: { day: string; v: number[] }[]; series: { name: string; color: string }[]; fmt: (c: { day: string; v: number[] }) => string; today: string; empty: string; label: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...cols.map(c => c.v.reduce((s, x) => s + x, 0)));
  const total = cols.reduce((s, c) => s + c.v.reduce((a, x) => a + x, 0), 0);
  const cap = hover != null && cols[hover] ? `${dm(cols[hover].day)}: ${fmt(cols[hover])}` : label;
  return (
    <>
      <div className="bo-cap" aria-live="off">{cap}</div>
      <div className="bo-plot">
        {total === 0 ? <div className="bo-empty" style={{ margin: 'auto' }}>{empty}</div> : (
          <>
            <div className="bo-area" style={{ marginTop: '1.1em' }}>
              <span className="bo-max">{fmt({ day: '', v: [max] }).replace(/^.*?: /, '')}</span>
              <div className="bo-bars" role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
                {cols.map((c, i) => {
                  const sum = c.v.reduce((s, x) => s + x, 0);
                  return (
                    <div key={c.day} className={`bo-col${c.day === today ? ' today' : ''}`} onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)}
                      title={`${dm(c.day)}: ${fmt(c)}`} style={{ paddingTop: 0 }}>
                      <div style={{ height: `${max ? (sum / max) * 100 : 0}%`, display: 'flex', flexDirection: 'column-reverse', gap: sum ? 2 : 0 }}>
                        {c.v.map((x, j) => x > 0 ? <div key={j} className="bo-seg" style={{ flex: `${x} 0 0`, background: series[j].color }} /> : null)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="bo-x"><span>{dm(cols[0].day)}</span><span>{dm(cols[Math.floor(cols.length / 2)].day)}</span><span>Hôm nay</span></div>
          </>
        )}
      </div>
    </>
  );
}

function HBars({ rows, bad }: { rows: [string, number][]; bad?: boolean }) {
  const max = Math.max(0, ...rows.map(r => r[1]));
  if (!max) return <div className="bo-empty">Chưa có số liệu.</div>;
  return (
    <div className="bo-hb">
      {rows.map(([k, v]) => (
        <React.Fragment key={k}>
          <span style={{ whiteSpace: 'nowrap' }}>{k}</span>
          <i className={bad ? 'bad' : ''} style={{ width: `${(v / max) * 100}%` }} />
          <span>{n(v)}</span>
        </React.Fragment>
      ))}
    </div>
  );
}

function Dashboard({ d, err, onFull }: { d: OverviewData; err: string; onFull: () => void }) {
  const r = d.revenue, m = d.members, t = d.translate, o = d.orders, st = d.station;
  const fail7 = pct(t.fail.d7, t.ok.d7 + t.fail.d7), fail30 = pct(t.fail.d30, t.ok.d30 + t.fail.d30);
  const revCols = r.series.map(x => ({ day: x.day, v: [x.revenue], orders: x.orders }));
  const ordersBy: Record<string, number> = Object.fromEntries(r.series.map(x => [x.day, x.orders]));
  const trCols = t.series.map(x => ({ day: x.day, v: [x.ok, x.fail] }));
  return (
    <div className="bo" role="main" aria-label="Tổng quan kinh doanh MedTran">
      <header className="bo-h">
        <h1><b>MedTran</b> · Tổng quan kinh doanh</h1>
        <div className="bo-meta">
          <span><span className={`bo-dot${err ? ' off' : ''}`} />{err ? 'Đang thử kết nối lại' : `Cập nhật ${hm(d.at)}`}</span>
          <span className="bo-hide-sm">Tự làm mới 60 giây</span>
          <button type="button" className="bo-btn bo-hide-sm" onClick={onFull}>Toàn màn hình</button>
          <a className="bo-btn" href="/app/">Về ứng dụng</a>
        </div>
      </header>

      <section className="bo-card bo-k" aria-label="Doanh thu">
        <div className="bo-lab">Doanh thu hôm nay</div>
        <div className="bo-big">{money(r.today, r.today >= 10_000_000)}</div>
        <div className="bo-sub"><span>7 ngày <b>{money(r.d7, true)}</b></span><span>30 ngày <b>{money(r.d30, true)}</b></span></div>
      </section>
      <section className="bo-card bo-k" aria-label="Người trả tiền">
        <div className="bo-lab">Người trả tiền hôm nay</div>
        <div className="bo-big">{n(r.payers.today)}</div>
        <div className="bo-sub"><span>7 ngày <b>{n(r.payers.d7)}</b></span><span>30 ngày <b>{n(r.payers.d30)}</b></span><span className="bo-hide-sm">Đơn hôm nay <b>{n(r.orders.today)}</b></span></div>
      </section>
      <section className="bo-card bo-k" aria-label="Thành viên mới">
        <div className="bo-lab">Thành viên mới hôm nay</div>
        <div className="bo-big">{n(m.today)}</div>
        <div className="bo-sub"><span>7 ngày <b>{n(m.d7)}</b></span><span>30 ngày <b>{n(m.d30)}</b></span><span className="bo-hide-short bo-hide-sm">Tổng <b>{n(m.total)}</b> · còn hạn trả phí <b>{n(m.paidActive)}</b></span></div>
      </section>
      <section className="bo-card bo-k" aria-label="Trang dịch thành công">
        <div className="bo-lab">Trang dịch thành công hôm nay</div>
        <div className="bo-big">{n(t.ok.today)}</div>
        <div className="bo-sub"><span>7 ngày <b>{n(t.ok.d7)}</b></span><span>30 ngày <b>{n(t.ok.d30)}</b></span></div>
      </section>
      <section className="bo-card bo-k" aria-label="Trang dịch lỗi">
        <div className="bo-lab">Trang dịch lỗi hôm nay</div>
        <div className={`bo-big${t.fail.today ? ' bo-warn' : ''}`}>{n(t.fail.today)}</div>
        <div className="bo-sub"><span>Tỉ lệ lỗi 7 ngày <b>{fail7}</b></span><span>30 ngày <b>{fail30}</b></span></div>
      </section>
      <section className="bo-card bo-k" aria-label="Người dịch hôm nay">
        <div className="bo-lab">Người dịch hôm nay</div>
        <div className="bo-big">{n(t.activeToday)}</div>
        <div className="bo-sub"><span>Tài liệu hôm nay <b>{n(t.docs.today)}</b></span><span>7 ngày <b>{n(t.docs.d7)}</b></span></div>
      </section>

      <section className="bo-card bo-c" aria-label="Doanh thu 30 ngày">
        <div className="bo-ct"><h2>Doanh thu 30 ngày</h2></div>
        <BarChart cols={revCols} series={[{ name: 'Doanh thu', color: 'var(--s1)' }]} today={d.today} empty="Chưa có doanh thu trong 30 ngày."
          label={`Tổng ${money(r.d30)} · ${n(r.orders.d30)} đơn`} fmt={c => `${money(c.v[0])}${c.day ? ` · ${n(ordersBy[c.day] || 0)} đơn` : ''}`} />
      </section>
      <section className="bo-card bo-c" aria-label="Trang dịch 30 ngày">
        <div className="bo-ct"><h2>Trang dịch 30 ngày</h2>
          <span className="bo-cap"><span className="bo-leg"><i className="bo-sw" style={{ background: 'var(--s1)' }} />Thành công</span><span className="bo-leg"><i className="bo-sw" style={{ background: 'var(--bad)' }} />Lỗi</span></span>
        </div>
        <BarChart cols={trCols} series={[{ name: 'Thành công', color: 'var(--s1)' }, { name: 'Lỗi', color: 'var(--bad)' }]} today={d.today} empty="Chưa có trang dịch trong 30 ngày."
          label={`Tổng ${n(t.ok.d30)} trang thành công · ${n(t.fail.d30)} lỗi`} fmt={c => c.v.length > 1 ? `${n(c.v[0])} thành công · ${n(c.v[1])} lỗi` : n(c.v[0])} />
      </section>

      <section className="bo-card bo-p" aria-label="Đơn hàng đang chờ">
        <div className="bo-ct"><h2>Đơn hàng đang chờ</h2></div>
        <div className="bo-num2">
          <div><span className="bo-lab">Chờ duyệt tay</span><strong className={o.pending ? 'bo-warn' : ''}>{n(o.pending)}</strong></div>
          <div><span className="bo-lab">Chờ tiền về (24 giờ)</span><strong>{n(o.awaiting)}</strong></div>
        </div>
        <div className="bo-hide-sm" style={{ minHeight: 0, overflow: 'hidden' }}>
          {o.recent.length === 0 ? <div className="bo-empty">Không có đơn nào đang chờ.</div> : o.recent.map((x, i) => (
            <div className="bo-row" key={i}>
              <span>{x.pkg} · {money(x.amount)}</span>
              <span style={{ color: 'var(--t2)' }}>{x.who}</span>
              <span className={x.status === 'pending' ? 'bo-warn' : ''} style={{ color: x.status === 'pending' ? undefined : 'var(--t2)' }}>{x.status === 'pending' ? 'Chờ duyệt' : 'Chờ tiền'} · {ago(x.at, d.at)}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="bo-card bo-p" aria-label="Máy trạm MB">
        <div className="bo-ct"><h2>Máy trạm MB</h2>{st && st.total > 0 && st.lastReportAt ? <span className="bo-cap">Đọc MB lần cuối {ago(Date.parse(st.lastReportAt), d.at)}</span> : null}</div>
        {!st || st.total === 0 ? <div className="bo-empty">Chưa dùng máy trạm.</div> : (
          <>
            <div className="bo-num2"><div><span className="bo-lab">Đang liên lạc</span><strong className={st.online === 0 ? 'bo-warn' : ''}>{st.online}/{st.total}</strong></div></div>
            <div style={{ minHeight: 0, overflow: 'hidden' }}>
              {st.list.map((s, i) => (
                <div className="bo-row" key={i}>
                  <span>{s.name}</span>
                  <span style={{ color: s.state === 'offline' ? 'var(--warn)' : 'var(--t2)' }}>
                    <span className="bo-dot" style={{ background: s.state === 'active' ? 'var(--good)' : s.state === 'standby' ? 'var(--s1)' : s.state === 'offline' ? 'var(--warn)' : 'var(--t3)' }} />
                    {ST_LABEL[s.state] || s.state}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
      <section className="bo-card bo-p bo-p3" aria-label="Dịch theo loại và lỗi theo lý do">
        <div className="bo-two">
          <div><div className="bo-ct"><h2>Trang dịch 30 ngày theo loại</h2></div>
            <HBars rows={Object.keys(KIND_LABEL).map(k => [KIND_LABEL[k], t.kinds[k] || 0] as [string, number])} /></div>
          <div><div className="bo-ct"><h2>Lỗi tháng này theo lý do</h2></div>
            <HBars bad rows={Object.keys(ERR_LABEL).map(k => [ERR_LABEL[k], t.errMonth[k] || 0] as [string, number])} /></div>
        </div>
      </section>
      {err ? <div className="bo-err" role="status">{err}</div> : null}
    </div>
  );
}

export const BusinessOverview = React.memo(function BusinessOverview({ getIdToken, allowed }: { getIdToken: () => Promise<string>; allowed: boolean }) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [err, setErr] = useState('');
  const busy = useRef(false);

  useEffect(() => {
    const prev = document.title;
    document.title = 'Tổng quan kinh doanh · MedTran';
    return () => { document.title = prev; };
  }, []);

  useEffect(() => {
    if (!allowed) return;
    let alive = true;
    const load = async () => {
      if (busy.current || (typeof document !== 'undefined' && document.hidden)) return;
      busy.current = true;
      try {
        const token = await getIdToken();
        const r = await fetch('/api/admin/overview', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j?.error || `Máy chủ trả lỗi ${r.status}`);
        if (!j?.revenue?.series || !j?.members?.series || !j?.translate?.series || !j?.orders) throw new Error('Máy chủ trả số liệu không đúng dạng (có thể máy chủ chưa cập nhật v19.3).');
        if (alive) { setData(j as OverviewData); setErr(''); }
      } catch (e: any) {
        if (alive) setErr(String(e?.message || e).slice(0, 160));
      } finally { busy.current = false; }
    };
    void load();
    const timer = setInterval(load, REFRESH_MS);
    const onVis = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVis); };
  }, [getIdToken, allowed]);

  const onFull = useCallback(() => {
    const el: any = document.documentElement;
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void (el.requestFullscreen?.() || el.webkitRequestFullscreen?.());
  }, []);

  if (!allowed) {
    return (
      <div className="bo-gate"><style>{CSS}</style>
        <div><h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Trang này chỉ dành cho quản trị viên</h1>
          <p style={{ color: '#a8b6d6', margin: '0 0 16px' }}>Hãy đăng nhập bằng tài khoản quản trị có quyền Doanh thu, Thống kê dịch và Tài khoản.</p>
          <a className="bo-btn" href="/app/">Về ứng dụng</a></div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="bo-gate"><style>{CSS}</style>
        <div>{err ? <><p style={{ margin: '0 0 12px' }}>Chưa tải được số liệu: {err}</p><p style={{ color: '#a8b6d6', margin: 0 }}>Trang sẽ tự thử lại sau 60 giây.</p></> : <p style={{ margin: 0, color: '#a8b6d6' }}>Đang tải số liệu…</p>}</div>
      </div>
    );
  }
  return <><style>{CSS}</style><Dashboard d={data} err={err} onFull={onFull} /></>;
});

export default BusinessOverview;
