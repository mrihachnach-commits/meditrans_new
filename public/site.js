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

  // Trang Nâng cấp: nạp thông tin chuyển khoản QR + bảng giá mới nhất từ /api/site?config=1 (dự phòng localStorage khi chạy preview)
  var qrBox = document.querySelector("[data-nang-cap-qr]");
  if (qrBox) {
    var cfgState = {
      pricing: {
        level2: { m1: 29000, m3: 79000, y1: 269000 },
        level3: { m1: 59000, m3: 159000, y1: 529000 },
        level4: { m1: 118000, m3: 318000, y1: 1058000 },
        storage: { m1: 49000, m3: 129000, y1: 449000 },
      },
      bankTransfer: {
        bankId: "MB",
        bankName: "MB Bank (Ngân hàng Quân đội)",
        accountNumber: "",
        accountName: "",
        transferNote: "MEDTRAN [Email tài khoản]",
        qrImageUrl: "",
      },
      pkg: "level2",
      period: "m1",
      listPricing: null,
      launch: null,
    };
    var fmtDate = function (d) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ""); return m ? m[3] + "/" + m[2] + "/" + m[1] : ""; };
    // v11.21: chạy thử (chưa nhận chuyển khoản) và khuyến mãi ra mắt — do Quản trị bật trong ứng dụng
    var renderLaunch = function () {
      var L = cfgState.launch || {};
      var host = qrBox.parentNode;
      Array.prototype.forEach.call(document.querySelectorAll(".launch-note"), function (n) { n.remove(); });
      var add = function (cls, html) { var d = el("div", "launch-note" + (cls ? " " + cls : "")); d.innerHTML = html; host.insertBefore(d, qrBox); };
      var esc = function (t) { return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
      if (L.promo && L.promo.active) {
        add("promo", "<strong>" + esc(L.promo.label || "Ưu đãi ra mắt") + ": giảm " + Number(L.promo.percent) + "% mọi gói</strong>" +
          (L.promo.endsAt ? " đến hết " + fmtDate(L.promo.endsAt) : "") + ". Giá bên dưới đã trừ ưu đãi.");
      }
      if (L.demo && L.demo.active) {
        var mail = L.demo.contactEmail ? '<a href="mailto:' + esc(L.demo.contactEmail) + '?subject=' + encodeURIComponent("Nâng cấp tài khoản MedTran") + '">' + esc(L.demo.contactEmail) + "</a>" : '<a href="/lien-he/">trang Liên hệ</a>';
        add("", "<strong>MedTran đang chạy thử" + (L.demo.endsAt ? " đến hết " + fmtDate(L.demo.endsAt) : "") + ".</strong> Trong thời gian này chưa nhận chuyển khoản; cần nâng cấp vui lòng gửi email tới " + mail + "." +
          (L.demo.giftDays > 0 ? " Mỗi tài khoản đăng nhập trong thời gian chạy thử được tặng Level " + Number(L.demo.giftLevel) + " trong " + Number(L.demo.giftDays) + " ngày." : ""));
        qrBox.hidden = true;
      } else {
        qrBox.hidden = false;
      }
    };
    var fmtVnd = function (n) { return Math.max(0, Math.round(Number(n) || 0)).toLocaleString("vi-VN") + "đ"; };
    var buildQrUrl = function (bt, amount, memo) {
      var custom = String(bt.qrImageUrl || "").trim();
      if (/^(https:\/\/|data:image\/)/i.test(custom)) return custom;
      var bid = String(bt.bankId || "").replace(/[^A-Za-z0-9_-]/g, "");
      var stk = String(bt.accountNumber || "").replace(/\s+/g, "");
      if (!bid || !stk) return "";
      var qs = new URLSearchParams();
      if (amount > 0) qs.set("amount", String(Math.round(amount)));
      if (memo) qs.set("addInfo", memo);
      if (bt.accountName) qs.set("accountName", bt.accountName);
      return "https://img.vietqr.io/image/" + encodeURIComponent(bid) + "-" + encodeURIComponent(stk) + "-compact2.png?" + qs.toString();
    };
    var renderQrBox = function () {
      var bt = cfgState.bankTransfer || {};
      var pr = cfgState.pricing || {};
      // v11.20: cấu hình cũ chưa có giá Level 4 → tạm tính ≈ 2 × Level 3
      if (!pr.level4 && pr.level3) pr.level4 = { m1: pr.level3.m1 * 2, m3: pr.level3.m3 * 2, y1: pr.level3.y1 * 2 };
      var pkgPrices = pr[cfgState.pkg] || { m1: 0, m3: 0, y1: 0 };
      var amount = Number(pkgPrices[cfgState.period] || 0);
      var pkgCode = cfgState.pkg === "level2" ? "L2" : cfgState.pkg === "level3" ? "L3" : cfgState.pkg === "level4" ? "L4" : "LUUTRU";
      var perCode = cfgState.period === "m1" ? "1T" : cfgState.period === "m3" ? "3T" : "1N";
      var memo = String(bt.transferNote || "MEDTRAN [Email tài khoản]").trim() + " " + pkgCode + " " + perCode;
      var qrUrl = buildQrUrl(bt, amount, memo);

      var bankEl = qrBox.querySelector("[data-qr-bank]");
      var amtEl = qrBox.querySelector("[data-qr-amount]");
      var stkEl = qrBox.querySelector("[data-qr-stk]");
      var copyStkBtn = qrBox.querySelector("[data-qr-copy-stk]");
      var ownerEl = qrBox.querySelector("[data-qr-owner]");
      var memoEl = qrBox.querySelector("[data-qr-memo]");
      var copyMemoBtn = qrBox.querySelector("[data-qr-copy-memo]");
      var imgEl = qrBox.querySelector("[data-qr-img]");
      var emptyEl = qrBox.querySelector("[data-qr-empty]");
      var capEl = qrBox.querySelector("[data-qr-caption]");

      if (bankEl) bankEl.textContent = bt.bankName || bt.bankId || "—";
      if (amtEl) {
        var lp = cfgState.listPricing && cfgState.listPricing[cfgState.pkg];
        var orig = lp ? Number(lp[cfgState.period] || 0) : 0;
        amtEl.innerHTML = "";
        if (orig > amount) amtEl.appendChild(el("s", null, fmtVnd(orig)));
        amtEl.appendChild(document.createTextNode(fmtVnd(amount)));
      }
      if (stkEl) stkEl.textContent = bt.accountNumber || "Đang cập nhật";
      if (copyStkBtn) {
        copyStkBtn.hidden = !bt.accountNumber;
        copyStkBtn.setAttribute("data-copy", bt.accountNumber || "");
      }
      if (ownerEl) ownerEl.textContent = bt.accountName || "—";
      if (memoEl) memoEl.textContent = memo;
      if (copyMemoBtn) copyMemoBtn.setAttribute("data-copy", memo);
      if (imgEl && emptyEl && capEl) {
        if (qrUrl) {
          imgEl.src = qrUrl;
          imgEl.hidden = false;
          emptyEl.hidden = true;
          capEl.textContent = "Quét QR · " + fmtVnd(amount);
          capEl.hidden = false;
        } else {
          imgEl.hidden = true;
          emptyEl.hidden = false;
          capEl.hidden = true;
        }
      }
      Array.prototype.forEach.call(qrBox.querySelectorAll("[data-qr-pkg]"), function (btn) {
        btn.setAttribute("aria-pressed", btn.getAttribute("data-qr-pkg") === cfgState.pkg ? "true" : "false");
      });
      Array.prototype.forEach.call(qrBox.querySelectorAll("[data-qr-period]"), function (btn) {
        btn.setAttribute("aria-pressed", btn.getAttribute("data-qr-period") === cfgState.period ? "true" : "false");
      });
      // Cập nhật luôn bảng giá trên trang /nang-cap/ nếu Quản trị viên đã tuỳ chỉnh
      var art = qrBox.closest && qrBox.closest("article");
      if (art && pr.level2 && pr.level3 && pr.storage) {
        var rows = art.querySelectorAll(".prose tbody tr");
        if (rows[0] && rows[0].cells && rows[0].cells.length >= 4 && /Giá/i.test(rows[0].cells[0].textContent || "")) {
          rows[0].cells[2].textContent = fmtVnd(pr.level2.m1) + " / " + fmtVnd(pr.level2.m3) + " / " + fmtVnd(pr.level2.y1);
          rows[0].cells[3].textContent = fmtVnd(pr.level3.m1) + " / " + fmtVnd(pr.level3.m3) + " / " + fmtVnd(pr.level3.y1);
          if (rows[0].cells[4] && pr.level4) rows[0].cells[4].textContent = fmtVnd(pr.level4.m1) + " / " + fmtVnd(pr.level4.m3) + " / " + fmtVnd(pr.level4.y1);
        }
        Array.prototype.forEach.call(art.querySelectorAll(".prose li"), function (li) {
          if (/1 tháng:/.test(li.textContent || "") && /3 tháng:/.test(li.textContent || "")) {
            li.textContent = "1 tháng: " + fmtVnd(pr.storage.m1) + " · 3 tháng: " + fmtVnd(pr.storage.m3) + " · 1 năm: " + fmtVnd(pr.storage.y1);
          }
        });
      }
    };

    qrBox.addEventListener("click", function (e) {
      var pBtn = e.target.closest && e.target.closest("[data-qr-pkg]");
      if (pBtn) { cfgState.pkg = pBtn.getAttribute("data-qr-pkg") || "level2"; renderQrBox(); return; }
      var tBtn = e.target.closest && e.target.closest("[data-qr-period]");
      if (tBtn) { cfgState.period = tBtn.getAttribute("data-qr-period") || "m1"; renderQrBox(); return; }
    });

    fetch("/api/site?config=1").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      var applied = false;
      if (j && j.source === "firestore") {
        if (j.pricing) cfgState.pricing = j.pricing;
        if (j.bankTransfer) cfgState.bankTransfer = j.bankTransfer;
        cfgState.listPricing = j.listPricing || null;
        cfgState.launch = j.launch || null;
        applied = true;
      } else {
        try {
          var cached = localStorage.getItem("medtran_app_settings_v1");
          if (cached) {
            var parsed = JSON.parse(cached);
            if (parsed && parsed.pricing) cfgState.pricing = parsed.pricing;
            if (parsed && parsed.bankTransfer) cfgState.bankTransfer = parsed.bankTransfer;
            applied = true;
          }
        } catch (err) {}
        if (!applied && j) {
          if (j.pricing) cfgState.pricing = j.pricing;
          if (j.bankTransfer) cfgState.bankTransfer = j.bankTransfer;
        }
      }
      renderQrBox();
      renderLaunch();
    }).catch(function () {
      try {
        var cached = localStorage.getItem("medtran_app_settings_v1");
        if (cached) {
          var parsed = JSON.parse(cached);
          if (parsed && parsed.pricing) cfgState.pricing = parsed.pricing;
          if (parsed && parsed.bankTransfer) cfgState.bankTransfer = parsed.bankTransfer;
        }
      } catch (err) {}
      renderQrBox();
    });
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
