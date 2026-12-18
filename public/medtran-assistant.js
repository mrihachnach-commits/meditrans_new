/*! MedTran — trợ lý hướng dẫn sử dụng (v12.3: lưu hội thoại cho quản trị, chấm câu trả lời, góp ý). Dùng chung cho trang web và ứng dụng.
 * Trang web: <script src="/medtran-assistant.js" defer data-where="landing"></script>
 * Ứng dụng: nạp với data-where="app" data-launcher="0"; gọi window.MedTranAssistant.open() từ nút trên menu,
 *           .setLauncherVisible(true|false), .setTokenProvider(async () => idToken), .openFeedback().
 * Nút trong trang: [data-medtran-ask="câu hỏi"] mở trợ lý (và hỏi luôn nếu có câu hỏi); [data-medtran-feedback] mở khung góp ý.
 * Không chứa key hay lời nhắc hệ thống: mọi thứ đó nằm trên máy chủ (/api/assistant).
 */
(function () {
  "use strict";
  if (window.MedTranAssistant) return;
  var script = document.currentScript || document.querySelector('script[src*="medtran-assistant.js"]');
  var WHERE = (script && script.getAttribute("data-where")) === "app" ? "app" : "landing";
  var LAUNCHER = !script || script.getAttribute("data-launcher") !== "0";
  var API = "/api/assistant";
  var STORE = "medtran_assistant_v1_" + WHERE;
  var tokenProvider = null;
  var cfg = null, root = null, shadow = null, els = {}, busy = false, opened = false, launcherWanted = LAUNCHER;
  var cid = "", turnNo = 0;
  var history = load();

  function newCid() {
    var a = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", out = "", r = new Uint8Array(20);
    try { crypto.getRandomValues(r); } catch (e) { for (var i = 0; i < 20; i++) r[i] = Math.floor(Math.random() * 256); }
    for (var j = 0; j < 20; j++) out += a[r[j] % a.length];
    return out;
  }
  function load() {
    try {
      var o = JSON.parse(localStorage.getItem(STORE) || "null");
      if (o && Date.now() - o.at < 24 * 3600e3 && Array.isArray(o.m)) {
        cid = /^[A-Za-z0-9]{8,40}$/.test(o.cid || "") ? o.cid : newCid();
        turnNo = Number(o.tn) || 0;
        return o.m.slice(-30);
      }
    } catch (e) { /* */ }
    cid = newCid(); turnNo = 0;
    return [];
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify({ at: Date.now(), m: history.slice(-30), cid: cid, tn: turnNo })); } catch (e) { /* */ } }
  function reset() { history = []; cid = newCid(); turnNo = 0; save(); }

  // ---------- định dạng câu trả lời (an toàn: thoát HTML trước, chỉ cho liên kết medtran.top / đường dẫn nội bộ / aistudio) ----------
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function safeHref(u) {
    u = u.trim();
    if (/^\/(?!\/)[^\s]*$/.test(u)) return u;
    if (/^https:\/\/(www\.)?medtran\.top(\/[^\s]*)?$/i.test(u)) return u;
    if (/^https:\/\/aistudio\.google\.com(\/[^\s]*)?$/i.test(u)) return u;
    if (/^(www\.)?medtran\.top(\/[^\s]*)?$/i.test(u)) return "https://" + u;
    return null;
  }
  function inline(t) {
    t = esc(t);
    t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
    t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, a, h) {
      var href = safeHref(h.replace(/&amp;/g, "&"));
      return href ? '<a href="' + esc(href) + '"' + (/^https?:/.test(href) && !/medtran\.top/i.test(href) ? ' target="_blank" rel="noopener"' : "") + ">" + a + "</a>" : a;
    });
    t = t.replace(/(^|[\s(])((?:https:\/\/)?(?:www\.)?medtran\.top(?:\/[^\s<)]*)?|\/(?:huong-dan|nang-cap|lien-he|app|bai-viet|privacy\.html|terms\.html)[^\s<)]*)/g, function (m, pre, u) {
      var clean = u.replace(/[.,;:!?]+$/, ""), tail = u.slice(clean.length);
      var href = safeHref(clean);
      return href ? pre + '<a href="' + esc(href) + '">' + clean + "</a>" + tail : m;
    });
    return t;
  }
  function render(md) {
    // v13: hỗ trợ danh sách lồng nhau (theo số dấu cách đầu dòng)
    var lines = String(md || "").replace(/\r/g, "").split("\n"), out = [], stack = [];
    function popOne() { var t = stack.pop(); out.push("</li></" + t.type + ">"); }
    function close() { while (stack.length) popOne(); }
    function item(type, indent, html) {
      while (stack.length && stack[stack.length - 1].indent > indent) popOne();
      var top = stack[stack.length - 1];
      if (top && top.indent === indent && top.type !== type) { popOne(); top = stack[stack.length - 1]; }
      if (top && top.indent === indent) out.push("</li>");
      else { out.push("<" + type + ">"); stack.push({ type: type, indent: indent }); }
      out.push("<li>" + html);
    }
    lines.forEach(function (l) {
      var m;
      if ((m = l.match(/^(\s*)(\d+)[.)]\s+(.*)$/))) item("ol", m[1].length, inline(m[3]));
      else if ((m = l.match(/^(\s*)[-*•]\s+(.*)$/))) item("ul", m[1].length, inline(m[2]));
      else if ((m = l.match(/^\s*#{1,6}\s+(.*)$/))) { close(); out.push("<p><strong>" + inline(m[1]) + "</strong></p>"); }
      else if (!l.trim()) { close(); }
      else { close(); out.push("<p>" + inline(l) + "</p>"); }
    });
    close();
    return out.join("");
  }

  // ---------- giao diện ----------
  var CSS = [
    ":host{all:initial}",
    "[hidden]{display:none!important}",
    "*{box-sizing:border-box}",
    ".wrap{font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#172033;font-size:14px;line-height:1.5}",
    ".launch{position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;align-items:center;gap:8px;height:52px;padding:0 18px 0 14px;border:0;border-radius:26px;background:#2642a8;color:#fff;font:600 14px/1 Inter,system-ui,sans-serif;cursor:pointer;box-shadow:0 12px 32px -8px rgba(23,32,51,.45);transition:background-color .15s,transform .15s}",
    ".launch:hover{background:#1d3590}.launch:active{transform:scale(.97)}.launch:focus-visible{outline:3px solid #6cc4ee;outline-offset:2px}",
    ".launch svg{width:22px;height:22px;flex:none}",
    ".panel{position:fixed;right:20px;bottom:20px;z-index:2147483001;width:380px;height:min(600px,calc(100vh - 40px));height:min(600px,calc(100dvh - 40px));display:flex;flex-direction:column;background:#fff;border:1px solid #dde5ef;border-radius:20px;box-shadow:0 24px 60px -20px rgba(23,32,51,.35);overflow:hidden;opacity:0;transform:translateY(8px);transition:opacity .16s,transform .16s;pointer-events:none}",
    ".panel.on{opacity:1;transform:none;pointer-events:auto}",
    ".head{display:flex;align-items:center;gap:10px;padding:14px 14px 12px 16px;border-bottom:1px solid #e8edf4;background:#f5f8fc}",
    ".head img{width:30px;height:30px;flex:none}",
    ".head .t{flex:1;min-width:0}.head b{display:block;font-size:15px}.head span{display:block;font-size:12px;color:#66738a}",
    ".icon{width:36px;height:36px;border:0;border-radius:10px;background:transparent;color:#66738a;cursor:pointer;display:flex;align-items:center;justify-content:center}",
    ".icon:hover{background:#e8edf4;color:#172033}.icon svg{width:18px;height:18px}",
    ".log{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px;overscroll-behavior:contain}",
    ".msg{max-width:88%;padding:10px 12px;border-radius:14px;word-wrap:break-word;overflow-wrap:anywhere}",
    ".bot{align-self:flex-start;background:#f2f5fa;border-top-left-radius:4px}",
    ".me{align-self:flex-end;background:#2642a8;color:#fff;border-top-right-radius:4px;white-space:pre-wrap}",
    ".bot p{margin:0 0 6px}.bot p:last-child{margin:0}.bot ol,.bot ul{margin:4px 0 6px;padding-left:20px}.bot li{margin:2px 0}",
    ".bot a{color:#2642a8;font-weight:500}.bot code{font-family:'JetBrains Mono',monospace;font-size:12px;background:#e8edf4;padding:1px 4px;border-radius:4px}",
    ".err{align-self:stretch;background:#fdecea;color:#b42318;border-radius:12px;padding:10px 12px;font-size:13px}",
    ".err a{color:#b42318}",
    ".chips{display:flex;flex-wrap:wrap;gap:8px}",
    ".chip{border:1px solid #c9d4ea;background:#fff;color:#2642a8;border-radius:16px;padding:6px 12px;font:500 13px/1.3 Inter,system-ui,sans-serif;cursor:pointer;text-align:left}",
    ".chip:hover{background:#eef2fb}",
    ".dots{display:inline-flex;gap:4px;padding:4px 0}.dots i{width:6px;height:6px;border-radius:50%;background:#93a0b4;animation:b 1s infinite ease-in-out}",
    ".dots i:nth-child(2){animation-delay:.15s}.dots i:nth-child(3){animation-delay:.3s}",
    "@keyframes b{0%,80%,100%{opacity:.3}40%{opacity:1}}",
    ".foot{border-top:1px solid #e8edf4;padding:10px 12px 12px}",
    ".row{display:flex;gap:8px;align-items:flex-end}",
    "textarea{flex:1;resize:none;min-height:42px;max-height:120px;padding:10px 12px;border:1px solid #c5d0de;border-radius:12px;font:16px/1.45 Inter,system-ui,sans-serif;color:#172033;outline:none}",
    "textarea:focus{border-color:#2642a8;box-shadow:0 0 0 3px rgba(38,66,168,.15)}",
    ".send{width:42px;height:42px;flex:none;border:0;border-radius:12px;background:#2642a8;color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center}",
    ".send:disabled{background:#93a0b4;cursor:default}.send svg{width:18px;height:18px}",
    ".note{margin-top:8px;font-size:11px;color:#66738a;line-height:1.4}",
    ".rate{display:flex;align-items:center;gap:4px;margin-top:-6px;align-self:flex-start;font-size:12px;color:#66738a}",
    ".rate button{height:28px;min-width:28px;padding:0 8px;border:1px solid transparent;border-radius:8px;background:transparent;color:#66738a;cursor:pointer;display:inline-flex;align-items:center;gap:4px;font:500 12px/1 Inter,system-ui,sans-serif}",
    ".rate button:hover{background:#eef2f8;color:#172033}.rate button svg{width:15px;height:15px}",
    ".rate .on{color:#2642a8;border-color:#c9d4ea;background:#eef2fb}",
    ".fb{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px}",
    ".fb h3{margin:0;font-size:15px}.fb p{margin:0;color:#4d5970;font-size:13px}",
    ".fb label{display:block;font-size:12px;font-weight:500;color:#4d5970;margin-bottom:4px}",
    ".fb textarea{width:100%;min-height:120px;max-height:240px;resize:vertical}",
    ".fb input{width:100%;height:40px;padding:0 12px;border:1px solid #c5d0de;border-radius:10px;font:16px Inter,system-ui,sans-serif;color:#172033;outline:none}",
    ".fb input:focus{border-color:#2642a8;box-shadow:0 0 0 3px rgba(38,66,168,.15)}",
    ".fb .acts{display:flex;gap:8px;justify-content:flex-end}",
    ".btn{height:40px;padding:0 16px;border-radius:10px;border:1px solid #c5d0de;background:#fff;color:#172033;font:600 14px/1 Inter,system-ui,sans-serif;cursor:pointer}",
    ".btn.pri{background:#2642a8;border-color:#2642a8;color:#fff}.btn:disabled{opacity:.5;cursor:default}",
    ".ok{background:#e4f3f0;color:#0b4f4a;border-radius:12px;padding:12px;font-size:13px}",
    "@media (max-width:640px){.panel{right:0;bottom:0;left:0;top:0;width:auto;height:100dvh;max-height:none;border-radius:0;border:0}}","@media (max-width:860px){.launch{right:16px;bottom:14px;width:52px;padding:0;justify-content:center}.launch .lbl{display:none}}",
    "@media (prefers-reduced-motion:reduce){.panel,.launch{transition:none}.dots i{animation:none}}"
  ].join("");
  var I = {
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.8-.9 1.4v.3"/><path d="M12 16.5h.01"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v11H4V10h3Zm0 0 4-7a2 2 0 0 1 2.9 2.2L13 10h5.6a2 2 0 0 1 2 2.4l-1.4 7A2 2 0 0 1 17.2 21H7"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 14V3h3v11h-3Zm0 0-4 7a2 2 0 0 1-2.9-2.2L11 14H5.4a2 2 0 0 1-2-2.4l1.4-7A2 2 0 0 1 6.8 3H17"/></svg>',
    idea: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/><path d="M12 7v6M9 10h6"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>'
  };

  function build() {
    if (root) return;
    root = document.createElement("div");
    root.id = "medtran-assistant";
    shadow = root.attachShadow ? root.attachShadow({ mode: "open" }) : root;
    shadow.innerHTML = '<style>' + CSS + '</style><div class="wrap">' +
      '<button class="launch" type="button" aria-haspopup="dialog" aria-label="Hỏi MedTran: trợ lý hướng dẫn sử dụng" hidden>' + I.chat + '<span class="lbl">Hỏi MedTran</span></button>' +
      '<section class="panel" role="dialog" aria-modal="false" aria-label="Trợ lý MedTran" hidden>' +
        '<div class="head"><img src="/logo-mark.svg" alt="" width="30" height="30"><div class="t"><b>MedTran</b><span>Trợ lý hướng dẫn sử dụng</span></div>' +
        '<button class="icon fbbtn" type="button" aria-label="Góp ý cho MedTran" title="Góp ý cho MedTran">' + I.idea + '</button>' +
        '<button class="icon clear" type="button" aria-label="Xoá cuộc trò chuyện" title="Xoá cuộc trò chuyện">' + I.trash + '</button>' +
        '<button class="icon close" type="button" aria-label="Đóng" title="Đóng">' + I.x + '</button></div>' +
        '<div class="log" aria-live="polite"></div>' +
        '<div class="fb" hidden><h3>Góp ý cho MedTran</h3><p>Bạn gặp lỗi, muốn thêm tính năng hay thấy chỗ nào khó dùng? Góp ý được gửi thẳng tới quản trị viên.</p>' +
        '<div><label for="mt-fb-text">Nội dung góp ý</label><textarea id="mt-fb-text" maxlength="2000" placeholder="Ví dụ: nút xuất PDF khó tìm trên điện thoại…"></textarea></div>' +
        '<div><label for="mt-fb-contact">Email hoặc số điện thoại để phản hồi (không bắt buộc)</label><input id="mt-fb-contact" maxlength="120" autocomplete="email"></div>' +
        '<div class="fbmsg"></div><div class="acts"><button type="button" class="btn back">Quay lại</button><button type="button" class="btn pri fbsend">Gửi góp ý</button></div></div>' +
        '<form class="foot"><div class="row"><textarea rows="1" placeholder="Hỏi về cách dùng MedTran…" aria-label="Câu hỏi"></textarea>' +
        '<button class="send" type="submit" aria-label="Gửi">' + I.send + '</button></div>' +
        '<div class="note">MedTran chỉ trả lời về cách dùng ứng dụng. Đừng gửi key, mật khẩu hay thông tin người bệnh.<span class="lognote"> Cuộc trò chuyện được lưu để cải thiện hướng dẫn.</span></div></form>' +
      '</section></div>';
    document.body.appendChild(root);
    var q = function (s) { return shadow.querySelector(s); };
    els = { launch: q(".launch"), panel: q(".panel"), log: q(".log"), form: q("form"), input: q("form textarea"), send: q(".send"),
      fb: q(".fb"), fbText: q("#mt-fb-text"), fbContact: q("#mt-fb-contact"), fbSend: q(".fbsend"), fbMsg: q(".fbmsg"), fbBtn: q(".fbbtn"), back: q(".back"), clear: q(".clear"), logNote: q(".lognote") };
    els.fbBtn.addEventListener("click", function () { showFeedback(true); });
    els.back.addEventListener("click", function () { if (cfg && cfg.enabled) showFeedback(false); else close(); });
    els.fbSend.addEventListener("click", sendIdea);
    els.launch.addEventListener("click", open);
    window.addEventListener("resize", syncLauncher);
    q(".close").addEventListener("click", close);
    q(".clear").addEventListener("click", function () { reset(); paint(); els.input.focus(); });
    els.form.addEventListener("submit", function (e) { e.preventDefault(); ask(els.input.value); });
    els.input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(els.input.value); }
    });
    els.input.addEventListener("input", function () { els.input.style.height = "auto"; els.input.style.height = Math.min(120, els.input.scrollHeight) + "px"; });
    shadow.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });
    var bottom = script && script.getAttribute("data-bottom");
    if (bottom) els.launch.style.bottom = bottom;
    syncLauncher();
  }

  function syncLauncher() {
    if (!els.launch) return;
    // v12.5.4: ẩn nút tròn khi trang đang mở một cửa sổ (role=dialog, aria-modal) để không che nút trong cửa sổ
    var modalOpen = !!document.querySelector('[aria-modal="true"], .fixed.inset-0[class*="bg-slate-900/"], .fixed.inset-0.flex.justify-center');
    els.launch.hidden = !(launcherWanted && cfg && cfg.enabled && !opened && !modalOpen);
    // v12.5.5: báo cho trang biết nút tròn đang hiện → trang chừa chỗ (chân trang, thanh "Mở ứng dụng" thu ngắn bên trái nút)
    document.documentElement.classList.toggle("mt-launcher-on", !els.launch.hidden && !!(launcherWanted && cfg && cfg.enabled));
  }

  function bubble(cls, html) { var d = document.createElement("div"); d.className = "msg " + cls; d.innerHTML = html; els.log.appendChild(d); return d; }
  function paint() {
    els.log.innerHTML = "";
    bubble("bot", render((cfg && cfg.welcome) || "Xin chào, mình là MedTran. Bạn cần hướng dẫn gì?"));
    if (!history.length && cfg && cfg.suggestions && cfg.suggestions.length) {
      var c = document.createElement("div"); c.className = "chips";
      cfg.suggestions.forEach(function (s) {
        var b = document.createElement("button"); b.type = "button"; b.className = "chip"; b.textContent = s;
        b.addEventListener("click", function () { ask(s); }); c.appendChild(b);
      });
      els.log.appendChild(c);
    }
    history.forEach(function (m) {
      if (m.role === "user") bubble("me", "").textContent = m.text;
      else { bubble("bot", render(m.text)); rateRow(m); }
    });
    els.log.scrollTop = els.log.scrollHeight;
  }

  // ---------- chấm câu trả lời & góp ý ----------
  async function post(payload) {
    var headers = { "Content-Type": "application/json" };
    if (tokenProvider) { try { var t = await tokenProvider(); if (t) headers.Authorization = "Bearer " + t; } catch (e) { /* khách */ } }
    var r = await fetch(API, { method: "POST", headers: headers, body: JSON.stringify(payload) });
    var j = null; try { j = await r.json(); } catch (e) { /* */ }
    if (!r.ok) throw new Error((j && j.error) || "Chưa gửi được, bạn thử lại sau.");
    return j;
  }
  function rateRow(m) {
    if (!cfg || !cfg.feedback || typeof m.turn !== "number") return;
    var row = document.createElement("div"); row.className = "rate";
    row.innerHTML = '<span>Câu trả lời có giúp được bạn?</span><button type="button" class="u" aria-label="Hữu ích" title="Hữu ích">' + I.up + '</button><button type="button" class="d" aria-label="Chưa đúng" title="Chưa đúng">' + I.down + '</button>';
    var u = row.querySelector(".u"), d = row.querySelector(".d"), lbl = row.querySelector("span");
    function mark() {
      u.classList.toggle("on", m.rated === "up"); d.classList.toggle("on", m.rated === "down");
      if (m.rated) { lbl.textContent = m.rated === "up" ? "Cảm ơn bạn" : "Cảm ơn, MedTran sẽ cải thiện"; u.disabled = d.disabled = true; }
      if (m.rated === "down" && !row.querySelector(".more")) {
        var more = document.createElement("button"); more.type = "button"; more.className = "more"; more.textContent = "Góp ý thêm";
        more.addEventListener("click", function () { showFeedback(true); }); row.appendChild(more);
      }
    }
    function rate(v) {
      if (m.rated) return;
      m.rated = v; save(); mark();
      post({ type: "feedback", kind: "rate", rating: v, cid: cid, turn: m.turn, q: m.q || "", where: WHERE, page: location.pathname }).catch(function () { /* không làm phiền người dùng */ });
    }
    u.addEventListener("click", function () { rate("up"); });
    d.addEventListener("click", function () { rate("down"); });
    mark();
    els.log.appendChild(row);
  }
  function showFeedback(on) {
    els.fb.hidden = !on; els.log.hidden = on; els.form.hidden = on;
    els.fbBtn.hidden = on || !(cfg && cfg.feedback); els.clear.hidden = on || !(cfg && cfg.enabled);
    els.back.textContent = cfg && cfg.enabled ? "Quay lại" : "Đóng";
    if (on) { els.fbMsg.innerHTML = ""; els.fbText.disabled = els.fbContact.disabled = els.fbSend.disabled = false; setTimeout(function () { els.fbText.focus(); }, 60); }
  }
  async function sendIdea() {
    var text = els.fbText.value.trim();
    if (text.length < 5) { els.fbMsg.innerHTML = '<div class="err">Bạn viết góp ý dài hơn một chút nhé.</div>'; return; }
    els.fbSend.disabled = true;
    try {
      await post({ type: "feedback", kind: "idea", text: text, contact: els.fbContact.value.trim(), cid: history.length ? cid : "", where: WHERE, page: location.pathname });
      els.fbText.value = ""; els.fbContact.value = "";
      els.fbText.disabled = els.fbContact.disabled = true;
      els.fbMsg.innerHTML = '<div class="ok">Đã gửi góp ý tới quản trị viên MedTran. Cảm ơn bạn.</div>';
    } catch (e) {
      els.fbSend.disabled = false;
      els.fbMsg.innerHTML = '<div class="err">' + esc(String((e && e.message) || e)) + "</div>";
    }
  }
  function openFeedback() {
    build();
    if (!cfg || !cfg.feedback) return;
    opened = true; syncLauncher();
    els.panel.hidden = false;
    requestAnimationFrame(function () { els.panel.classList.add("on"); });
    if (cfg.enabled) paint();
    showFeedback(true);
  }

  function open() {
    build();
    if (!cfg || !cfg.enabled) return;
    showFeedback(false);
    opened = true; syncLauncher();
    els.panel.hidden = false;
    requestAnimationFrame(function () { els.panel.classList.add("on"); });
    paint();
    if (!isSmall()) setTimeout(function () { els.input.focus(); }, 60);
    fitViewport();
  }
  function isSmall() { return window.matchMedia && window.matchMedia("(max-width: 640px)").matches; }
  /** Điện thoại: khung trợ lý khớp đúng phần màn hình còn thấy (trừ thanh địa chỉ Safari và bàn phím) */
  function fitViewport() {
    if (!els.panel) return;
    var vv = window.visualViewport;
    if (opened && isSmall() && vv) {
      els.panel.style.top = vv.offsetTop + "px";
      els.panel.style.height = vv.height + "px";
      els.panel.style.bottom = "auto";
    } else {
      els.panel.style.top = ""; els.panel.style.height = ""; els.panel.style.bottom = "";
    }
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", function () { fitViewport(); });
    window.visualViewport.addEventListener("scroll", function () { fitViewport(); });
  }
  function close() {
    if (!els.panel) return;
    els.panel.classList.remove("on");
    opened = false;
    setTimeout(function () { if (!opened) { els.panel.hidden = true; fitViewport(); } syncLauncher(); }, 170);
  }

  async function ask(text) {
    text = String(text || "").trim();
    if (!text || busy) return;
    var max = (cfg && cfg.maxInputChars) || 600;
    if (text.length > max) { bubble("err", "Câu hỏi dài quá " + max + " ký tự. Bạn hỏi ngắn gọn hơn nhé."); return; }
    busy = true; els.send.disabled = true; els.input.value = ""; els.input.style.height = "auto";
    if (isSmall()) els.input.blur();
    var chips = els.log.querySelector(".chips"); if (chips) chips.remove();
    history.push({ role: "user", text: text }); save();
    var meEl = bubble("me", ""); meEl.textContent = text;
    var follow = function () { els.log.scrollTop = Math.min(els.log.scrollHeight, Math.max(0, meEl.offsetTop - 12)); };
    var out = bubble("bot", '<span class="dots" aria-label="MedTran đang trả lời"><i></i><i></i><i></i></span>');
    els.log.scrollTop = els.log.scrollHeight;
    var answer = "";
    try {
      var headers = { "Content-Type": "application/json" };
      if (tokenProvider) { try { var t = await tokenProvider(); if (t) headers.Authorization = "Bearer " + t; } catch (e) { /* khách */ } }
      var r = await fetch(API, { method: "POST", headers: headers, body: JSON.stringify({ where: WHERE, cid: cid, page: location.pathname, messages: history.slice(-13).map(function (m) { return { role: m.role, text: m.text }; }) }) });
      if (!r.ok || !r.body) {
        var j = null; try { j = await r.json(); } catch (e) { /* */ }
        throw new Error((j && j.error) || "MedTran chưa trả lời được (lỗi " + r.status + "). Bạn thử lại sau ít phút.");
      }
      var reader = r.body.getReader(), dec = new TextDecoder(), buf = "";
      for (;;) {
        var c = await reader.read(); if (c.done) break;
        buf += dec.decode(c.value, { stream: true });
        var parts = buf.split("\n\n"); buf = parts.pop();
        parts.forEach(function (p) {
          var line = p.replace(/^data:\s?/, "").trim();
          if (!line || line === "[DONE]") return;
          try { var o = JSON.parse(line); if (o.text) answer += o.text; if (o.error) answer += (answer ? "\n\n" : "") + o.error; } catch (e) { /* */ }
        });
        out.innerHTML = render(answer) || out.innerHTML;
        follow();
      }
      if (!answer) throw new Error("MedTran chưa trả lời được. Bạn thử lại sau ít phút.");
      var mm = { role: "model", text: answer, turn: turnNo++, q: text.slice(0, 300) };
      history.push(mm); save();
      rateRow(mm); follow();
    } catch (e) {
      out.remove();
      history.pop(); save();
      bubble("err", render(String((e && e.message) || e)));
    } finally {
      busy = false; els.send.disabled = false;
    }
  }

  window.MedTranAssistant = {
    open: function () { if (cfg) open(); else ready.then(open); },
    close: close,
    toggle: function () { opened ? close() : window.MedTranAssistant.open(); },
    setLauncherVisible: function (v) { launcherWanted = !!v; syncLauncher(); },
    setTokenProvider: function (fn) { tokenProvider = typeof fn === "function" ? fn : null; },
    openFeedback: function () { if (cfg) openFeedback(); else ready.then(openFeedback); },
    isEnabled: function () { return !!(cfg && cfg.enabled); },
    isFeedbackEnabled: function () { return !!(cfg && cfg.feedback); }
  };

  // Theo dõi cửa sổ mở / đóng trong trang để ẩn / hiện nút tròn
  var modalTick = 0;
  try {
    new MutationObserver(function () {
      if (modalTick) return;
      modalTick = requestAnimationFrame(function () { modalTick = 0; syncLauncher(); });
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });
  } catch (e) { /* */ }

  document.addEventListener("click", function (e) {
    var f = e.target && e.target.closest ? e.target.closest("[data-medtran-feedback]") : null;
    if (f && cfg && cfg.feedback) { e.preventDefault(); openFeedback(); return; }
    var t = e.target && e.target.closest ? e.target.closest("[data-medtran-ask]") : null;
    if (!t || !cfg || !cfg.enabled) return;
    e.preventDefault();
    window.MedTranAssistant.open();
    var q = t.getAttribute("data-medtran-ask");
    if (q) setTimeout(function () { ask(q); }, 80);
  });

  var ready = fetch(API, { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    cfg = j || { enabled: false };
    cfg.enabled = !!(j && (WHERE === "app" ? j.app : j.landing));
    cfg.feedback = !!(j && j.feedback);
    build(); syncLauncher();
    if (els.logNote) els.logNote.hidden = !cfg.logChats;
    var fbs = document.querySelectorAll("[data-medtran-feedback]");
    for (var k = 0; k < fbs.length; k++) fbs[k].hidden = !cfg.feedback;
    // Nút "Hỏi MedTran" đặt trong trang (data-medtran-ask): chỉ hiện khi trợ lý đang bật.
    var asks = document.querySelectorAll("[data-medtran-ask]");
    for (var i = 0; i < asks.length; i++) asks[i].hidden = !cfg.enabled;
    try { window.dispatchEvent(new CustomEvent("medtran-assistant-ready", { detail: { enabled: !!cfg.enabled, feedback: !!cfg.feedback } })); } catch (e) { /* */ }
  }).catch(function () { cfg = { enabled: false }; });
})();

/* v12.7: ẩn thanh "Dùng thử" cố định (trang web) khi một nút dùng thử khác đang hiện, tránh hai nút chồng nhau */
(function () {
  try {
    var sticky = document.querySelector(".sticky-app");
    if (!sticky || !("IntersectionObserver" in window)) return;
    var seen = new Set();
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) seen.add(e.target); else seen.delete(e.target); });
      sticky.classList.toggle("is-hidden", seen.size > 0);
    });
    var run = function () {
      Array.prototype.forEach.call(document.querySelectorAll(".hero .cta, .journey-cta, .try-box, .upg-head .cta, .final .cta, footer"), function (el) { io.observe(el); });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run); else run();
  } catch (e) { /* bỏ qua */ }
})();
