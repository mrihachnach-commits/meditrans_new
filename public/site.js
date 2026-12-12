/* MedTran — tương tác nhỏ cho trang tĩnh: sao chép liên kết, bình luận, biểu mẫu liên hệ. Không thư viện ngoài. */
(function () {
  "use strict";
  var opened = Date.now();

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-copy]");
    if (!b) return;
    var url = b.getAttribute("data-copy");
    var done = function () { var t = b.textContent; b.textContent = "Đã sao chép"; setTimeout(function () { b.textContent = t; }, 1800); };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, function () { window.prompt("Sao chép liên kết:", url); });
    else window.prompt("Sao chép liên kết:", url);
  });

  function initials(name) {
    return String(name).trim().split(/\s+/).slice(-2).map(function (w) { return w.charAt(0); }).join("").toUpperCase();
  }
  function fmt(iso) { var d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString("vi-VN"); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function para(text) { var p = el("p"); String(text).split("\n").forEach(function (line, i) { if (i) p.appendChild(document.createElement("br")); p.appendChild(document.createTextNode(line)); }); return p; }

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
