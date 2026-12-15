/* SmoothEditor content script — Apache-2.0, github.com/hnanh90/smooth-editor */
// locales/content/en.json
var en_default = {
  sliderRole: "carousel",
  slidePrevious: "Previous slide",
  slideNext: "Next slide",
  slideNumber: "Slide {0}"
};

// locales/content/vi.json
var vi_default = {
  sliderRole: "tr\xECnh chi\u1EBFu \u1EA3nh",
  slidePrevious: "\u1EA2nh tr\u01B0\u1EDBc",
  slideNext: "\u1EA2nh ti\u1EBFp theo",
  slideNumber: "\u1EA2nh {0}"
};

// src/format.js
function formatLabel(label, arg) {
  const text = String(label ?? "");
  const value = String(arg ?? "");
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") {
      if (text[i + 1] === "{") {
        out += "{";
        i++;
      } else if (text.startsWith("{0}", i)) {
        out += value;
        i += 2;
      } else {
        return text;
      }
    } else if (c === "}") {
      if (text[i + 1] !== "}") return text;
      out += "}";
      i++;
    } else {
      out += c;
    }
  }
  return out;
}

// src/content.js
var contentLocales = Object.freeze({ en: Object.freeze({ ...en_default }), vi: Object.freeze({ ...vi_default }) });
function resolveContentLabels(value) {
  if (value && typeof value === "object") {
    const out = { ...contentLocales.en };
    for (const key of Object.keys(out)) {
      if (Object.prototype.hasOwnProperty.call(value, key) && typeof value[key] === "string") out[key] = value[key];
    }
    return out;
  }
  return value === "vi" ? contentLocales.vi : contentLocales.en;
}
function labelsFor(el) {
  const lang = el.closest("[lang]")?.getAttribute("lang") ?? "";
  return /^vi(?:-|$)/i.test(lang.trim()) ? contentLocales.vi : contentLocales.en;
}
var READY = "seReady";
var reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
function enhance(slider, labels) {
  if (slider.dataset[READY]) return;
  const track = slider.querySelector(".se-slider__track");
  const slides = track ? [...track.querySelectorAll(".se-slide")] : [];
  if (slides.length < 2) return;
  const L = labels ?? labelsFor(slider);
  slider.dataset[READY] = "1";
  slider.setAttribute("role", "region");
  slider.setAttribute("aria-roledescription", L.sliderRole);
  const index = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
  const go = (i) => {
    const n = (i + slides.length) % slides.length;
    track.scrollTo({ left: n * track.clientWidth, behavior: reduceMotion() ? "auto" : "smooth" });
  };
  const mkButton = (cls, label, text, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.setAttribute("aria-label", label);
    b.textContent = text;
    b.addEventListener("click", onClick);
    return b;
  };
  const prev = mkButton("se-slider__nav se-slider__nav--prev", L.slidePrevious, "\u2039", () => go(index() - 1));
  const next = mkButton("se-slider__nav se-slider__nav--next", L.slideNext, "\u203A", () => go(index() + 1));
  const dots = document.createElement("div");
  dots.className = "se-slider__dots";
  const dotButtons = slides.map((_, i) => {
    const d = mkButton("se-slider__dot", formatLabel(L.slideNumber, i + 1), "", () => go(i));
    dots.appendChild(d);
    return d;
  });
  const mark = () => dotButtons.forEach((d, i) => d.setAttribute("aria-current", i === index() ? "true" : "false"));
  track.addEventListener("scroll", () => requestAnimationFrame(mark), { passive: true });
  mark();
  slider.append(prev, next, dots);
  const delay = Number.parseInt(slider.dataset.autoplay ?? "0", 10);
  if (delay >= 1e3 && !reduceMotion()) {
    let timer = 0;
    const start = () => {
      stop();
      timer = setInterval(() => go(index() + 1), delay);
    };
    const stop = () => clearInterval(timer);
    slider.addEventListener("mouseenter", stop);
    slider.addEventListener("mouseleave", start);
    slider.addEventListener("focusin", stop);
    slider.addEventListener("focusout", start);
    document.addEventListener("visibilitychange", () => document.hidden ? stop() : start());
    start();
  }
}
function enhanceSliders(root = document, { labels } = {}) {
  const fixed = labels === void 0 ? null : resolveContentLabels(labels);
  const sliders = [...root.querySelectorAll?.(".se-slider") ?? []];
  if (root.matches?.(".se-slider")) sliders.unshift(root);
  for (const s of sliders) if (!s.closest(".se-editor")) enhance(s, fixed);
}
export {
  contentLocales,
  enhanceSliders
};

enhanceSliders(document, { labels: "vi" });
