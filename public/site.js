/* MedTran — tương tác nhỏ cho trang tĩnh: sao chép liên kết, bình luận, biểu mẫu liên hệ. Không thư viện ngoài. */
(function () {
  "use strict";
  var opened = Date.now();

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-copy]");
    if (!b) return;
    var url = b.getAttribute("data-copy");
    if (!url) return;
    if (!b.getAttribute("data-orig-text")) b.setAttribute("data-orig-text", b.textContent);
    var done = function () {
      b.textContent = "Đã sao chép";
      clearTimeout(b._copyTimer);
      b._copyTimer = setTimeout(function () {
        b.textContent = b.getAttribute("data-orig-text") || "Sao chép";
      }, 1800);
    };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, function () { window.prompt("Sao chép:", url); });
    else window.prompt("Sao chép:", url);
  });

  function initials(name) {
    return String(name).trim().split(/\s+/).slice(-2).map(function (w) { return w.charAt(0); }).join("").toUpperCase();
  }
  function fmt(iso) { var d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString("vi-VN"); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function para(text) { var p = el("p"); String(text).split("\n").forEach(function (line, i) { if (i) p.appendChild(document.createElement("br")); p.appendChild(document.createTextNode(line)); }); return p; }

  // v12.6: Trang Nâng cấp — chỉ cập nhật bảng giá / khuyến mãi / chạy thử từ /api/site?config=1; chuyển khoản làm trong ứng dụng
  var upg = document.querySelector("[data-upgrade-cta]");
  if (upg) {
    var vnd = function (n) { return Math.max(0, Math.round(Number(n) || 0)).toLocaleString("vi-VN") + "đ"; };
    var dmy = function (d) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ""); return m ? m[3] + "/" + m[2] + "/" + m[1] : ""; };
    var escH = function (t) { return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
    fetch("/api/site?config=1").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.pricing) return;
      var pr = j.pricing;
      ["level2", "level3", "level4", "storage"].forEach(function (k) {
        var p = pr[k]; if (!p) return;
        var a = upg.querySelector('[data-plan-price="' + k + '"]'); if (a) a.innerHTML = "<b>" + vnd(p.m1) + "</b> / tháng dùng thử";
        var b = upg.querySelector('[data-plan-alt="' + k + '"]'); if (b) b.textContent = "3 tháng " + vnd(p.m3) + " · 6 tháng " + vnd(p.m6 || p.m3 * 2) + " · 12 tháng " + vnd(p.y1);
      });
      var four = function (t) { return vnd(t.m1) + " / " + vnd(t.m3) + " / " + vnd(t.m6 || t.m3 * 2) + " / " + vnd(t.y1); }; // v16: 1T thử / 3T / 6T / 12T
      var art = upg.closest && upg.closest("article");
      if (art && pr.level2 && pr.level3 && pr.storage) {
        var rows = art.querySelectorAll(".prose tbody tr");
        if (rows[0] && rows[0].cells && rows[0].cells.length >= 4 && /Giá/i.test(rows[0].cells[0].textContent || "")) {
          rows[0].cells[2].textContent = four(pr.level2);
          rows[0].cells[3].textContent = four(pr.level3);
          if (rows[0].cells[4] && pr.level4) rows[0].cells[4].textContent = four(pr.level4);
        }
        Array.prototype.forEach.call(art.querySelectorAll(".prose li"), function (li) {
          if (/1 tháng( dùng thử)?:/.test(li.textContent || "") && /3 tháng:/.test(li.textContent || "")) li.textContent = "1 tháng dùng thử: " + vnd(pr.storage.m1) + " · 3 tháng: " + vnd(pr.storage.m3) + " · 6 tháng: " + vnd(pr.storage.m6 || pr.storage.m3 * 2) + " · 12 tháng: " + vnd(pr.storage.y1);
        });
      }
      var L = j.launch || {}, head = upg.querySelector(".upg-head");
      var note = function (cls, html) { var d = el("div", "launch-note" + (cls ? " " + cls : "")); d.innerHTML = html; head.appendChild(d); };
      if (L.promo && L.promo.active) note("promo", "<strong>" + escH(L.promo.label || "Ưu đãi ra mắt") + ": giảm " + Number(L.promo.percent) + "% mọi gói</strong>" + (L.promo.endsAt ? " đến hết " + dmy(L.promo.endsAt) : "") + ". Giá trên đã trừ ưu đãi.");
      if (L.demo && L.demo.active) note("", "<strong>MedTran đang chạy thử" + (L.demo.endsAt ? " đến hết " + dmy(L.demo.endsAt) : "") + ".</strong> Chưa cần chuyển khoản: đăng nhập và bấm <b>Gửi yêu cầu nâng cấp</b> trong ứng dụng." +
        (L.demo.giftDays > 0 ? " Mỗi tài khoản đăng nhập trong thời gian này được tặng Level " + Number(L.demo.giftLevel) + " trong " + Number(L.demo.giftDays) + " ngày." : ""));
    }).catch(function () { /* giữ giá in sẵn */ });
  }

  // Bình luận: tải danh sách mới nhất (bản in sẵn trong trang có thể cũ hơn)
  var box = document.querySelector(".comments[data-slug]");
  if (box) {
    var slug = box.getAttribute("data-slug");
    fetch("/api/site?comments=" + encodeURIComponent(slug)).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !Array.isArray(j.comments)) return;
      var list = box.querySelector(".cmt-list");
      list.textContent = "";
      j.comments.forEach(function (c) {
        var li = el("li", "cmt"); li.id = "bl-" + c.id;
        var h = el("div", "cmt-head");
        var av = el("span", "avatar", initials(c.name)); av.setAttribute("aria-hidden", "true");
        h.appendChild(av); h.appendChild(el("b", null, c.name));
        if (c.createdAt) { var t = el("time", null, fmt(c.createdAt)); t.setAttribute("datetime", c.createdAt); h.appendChild(t); }
        li.appendChild(h); li.appendChild(para(c.content));
        if (c.reply) { var r = el("div", "cmt-reply"); r.appendChild(el("b", null, "MedTran trả lời")); r.appendChild(para(c.reply)); li.appendChild(r); }
        list.appendChild(li);
      });
      var count = box.querySelector(".count"); if (count) count.textContent = "(" + j.comments.length + ")";
      var empty = box.querySelector(".cmt-empty"); if (empty) empty.hidden = j.comments.length > 0;
    }).catch(function () {});
  }

  // Gửi biểu mẫu (bình luận / liên hệ)
  Array.prototype.forEach.call(document.querySelectorAll("form[data-form]"), function (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var msg = form.querySelector(".form-msg");
      var btn = form.querySelector("button[type=submit]");
      var data = { type: form.getAttribute("data-form"), t: opened };
      Array.prototype.forEach.call(form.elements, function (f) { if (f.name) data[f.name] = f.value; });
      if (data.type === "comment") data.slug = box ? box.getAttribute("data-slug") : "";
      msg.className = "form-msg"; msg.textContent = "Đang gửi…"; btn.disabled = true;
      fetch("/api/site", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error(res.j.error || "Gửi không thành công.");
          form.reset();
          msg.className = "form-msg ok";
          msg.textContent = data.type === "comment" ? "Đã gửi. Bình luận sẽ hiện sau khi được duyệt." : "Đã gửi. MedTran sẽ phản hồi qua email của bạn.";
        })
        .catch(function (err) { msg.className = "form-msg err"; msg.textContent = err.message || "Gửi không thành công."; })
        .then(function () { btn.disabled = false; });
    });
  });
})();

// v13: menu điện thoại đóng khi chạm ra ngoài / bấm Esc / bấm mục
(function(){
  var m=document.querySelector('details.mnav'); if(!m) return;
  document.addEventListener('click',function(e){ if(m.open && !m.contains(e.target)) m.open=false; });
  document.addEventListener('keydown',function(e){ if(e.key==='Escape' && m.open){ m.open=false; var s=m.querySelector('summary'); if(s) s.focus(); } });
  m.addEventListener('click',function(e){ var a=e.target.closest&&e.target.closest('a'); if(a) m.open=false; });
  m.addEventListener('toggle',function(){ var s=m.querySelector('summary'); if(s) s.setAttribute('aria-label', m.open?'Đóng menu':'Mở menu'); });
})();
