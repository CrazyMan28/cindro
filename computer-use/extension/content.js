// Content script: page snapshot with stable refs + click/type/select/scroll.
// Refs (e1, e2, ...) belong to a snapshot generation; they go stale when a new
// snapshot is taken or the page navigates.

(() => {
  if (window.__cuContentLoaded) return;
  window.__cuContentLoaded = true;

  let gen = 0;
  let nativeRefs = new Map();
  let refs = new Map(); // "e3" -> WeakRef<Element>
  const documentId = crypto.getRandomValues(new Uint32Array(4)).join("-");
  const targetIds = new WeakMap();
  let nextTargetId = 0;

  const INTERACTIVE = [
    "a[href]", "button", "input", "select", "textarea", "summary",
    "[role=button]", "[role=link]", "[role=tab]", "[role=checkbox]",
    "[role=radio]", "[role=menuitem]", "[role=combobox]", "[role=switch]",
    "[role=option]", "[role=searchbox]", "[role=textbox]",
    "[onclick]", "[contenteditable=true]", "[contenteditable='']",
  ].join(",");

  function isRendered(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const st = getComputedStyle(el);
    return st.visibility !== "hidden" && st.display !== "none";
  }

  function sensitiveField(el) {
    return el.tagName === "INPUT" && (el.type === "password" ||
      /(?:username|current-password|new-password|one-time-code|cc-number|cc-csc)/i.test(el.autocomplete || "") ||
      /(?:username|pass(?:word|wd)?|secret|token|otp|mfa|verification.?code|security.?code)/i.test(`${el.name || ""} ${el.id || ""}`));
  }

  function labelFor(el, includeFormValue = true) {
    const aria = el.getAttribute("aria-label");
    if (aria) return aria;
    if (el.labels && el.labels.length) return el.labels[0].textContent.trim();
    const ph = el.getAttribute("placeholder");
    if (ph) return ph;
    const title = el.getAttribute("title");
    if (title) return title;
    let text = (el.innerText || (includeFormValue && !sensitiveField(el) ? el.value : "") || "").trim().replace(/\s+/g, " ");
    if (!text && el.tagName === "INPUT") text = el.name || "";
    return text.slice(0, 80);
  }

  function roleFor(el) {
    const role = el.getAttribute("role");
    if (role) return role;
    const tag = el.tagName.toLowerCase();
    if (tag === "input") return `input:${(el.type || "text").toLowerCase()}`;
    if (tag === "a") return "link";
    if (el.isContentEditable) return "editable";
    return tag;
  }

  function snapshot(maxNodes, structured) {
    const els = [...document.querySelectorAll(INTERACTIVE)].filter(isRendered);
    if (structured) {
      // A native ref is only valid in the document that issued it. A user can
      // switch tabs or navigate between receiving a snapshot and clicking it.
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const snapshotId = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
      nativeRefs = new Map();
      return { nodes: els.slice(0, maxNodes).map((el, i) => {
        const ref = `n${snapshotId}.${i + 1}`;
        nativeRefs.set(ref, new WeakRef(el));
        return { ref, role: roleFor(el), name: labelFor(el, false) };
      }) };
    }
    gen += 1;
    refs = new Map();
    const lines = [];
    let truncated = false;
    for (let i = 0; i < els.length; i++) {
      if (lines.length >= maxNodes) { truncated = true; break; }
      const el = els[i];
      const ref = `e${i + 1}`;
      refs.set(ref, new WeakRef(el));
      const rect = el.getBoundingClientRect();
      const bits = [`${ref} [${roleFor(el)}]`];
      const label = labelFor(el);
      if (label) bits.push(JSON.stringify(label));
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
        if (el.type === "checkbox" || el.type === "radio") bits.push(`checked=${el.checked}`);
        else if (sensitiveField(el)) bits.push("value=[REDACTED]");
        else if (el.value) bits.push(`value=${JSON.stringify(String(el.value).slice(0, 40))}`);
      }
      if (el.tagName === "SELECT") {
        const sel = el.selectedOptions[0];
        bits.push(`selected=${JSON.stringify(sel ? sel.textContent.trim().slice(0, 40) : "")}`);
        bits.push(`options=${el.options.length}`);
      }
      if (el.disabled) bits.push("(disabled)");
      if (el.tagName === "A") {
        const href = el.getAttribute("href");
        if (href && href !== "#") bits.push(`href=${href.slice(0, 80)}`);
      }
      const inView = rect.bottom > 0 && rect.top < innerHeight;
      if (!inView) bits.push(rect.top >= innerHeight ? "(below fold)" : "(above fold)");
      lines.push("  " + bits.join(" "));
    }
    const doc = document.documentElement;
    const header = [
      `PAGE: ${document.title}`,
      `URL: ${location.href}`,
      `VIEWPORT: ${innerWidth}x${innerHeight} scrollY=${Math.round(scrollY)}/${Math.max(0, doc.scrollHeight - innerHeight)}`,
      `INTERACTIVE (${lines.length}${truncated ? `, truncated of ${els.length}` : ""}):`,
    ];
    // A little visible page text helps the agent orient without a screenshot.
    const bodyText = (document.body ? document.body.innerText : "")
      .replace(/\s+/g, " ").trim().slice(0, 1500);
    return {
      gen,
      text: header.join("\n") + "\n" + lines.join("\n") +
            (bodyText ? `\nTEXT: ${bodyText}` : ""),
    };
  }

  function resolve(ref, selector) {
    if (ref) {
      const wr = ref.startsWith("n") ? nativeRefs.get(ref) : refs.get(ref);
      const el = wr && wr.deref();
      if (!el || !el.isConnected) {
        throw new Error(`ref ${ref} is stale (page changed?) — call browser_snapshot again`);
      }
      return el;
    }
    if (selector) {
      const el = document.querySelector(selector);
      if (!el) throw new Error(`no element matches selector ${selector}`);
      return el;
    }
    throw new Error("need ref or selector");
  }

  function safeActionUrl(value) {
    try {
      const url = new URL(value, location.href);
      url.username = ""; url.password = ""; url.search = ""; url.hash = "";
      return url.href;
    } catch (_) { return ""; }
  }

  function targetContext(p) {
    let element;
    if (p.selection === "document") element = document.documentElement;
    else if (p.ref || p.selector) element = resolve(p.ref, p.selector);
    else if (p.point) {
      let x = p.point.x, y = p.point.y;
      if (p.point.desktop) {
        // Wayland screenX/Y and outerHeight include synthetic decoration
        // offsets, and can disagree with the visible desktop by a title bar.
        // Anchor to the actual compositor client surface instead. Desktop
        // zoom changes CSS pixels; output scaling changes compositor pixels.
        const rect = p.native_window?.client_rect;
        const scale = Number(window.devicePixelRatio || 1) / Number(p.native_window?.output_scale || 1);
        if (!rect || !(scale > 0) || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) ||
            Math.abs(rect.w - innerWidth * scale) > 4 || rect.h < innerHeight * scale) {
          // Side panels/devtools or unknown geometry cannot safely identify a
          // desktop click as an innocuous page control.
          x = -1; y = -1;
        } else {
          x = (x - rect.x) / scale;
          y = (y - rect.y - (rect.h - innerHeight * scale)) / scale;
        }
      }
      element = document.elementFromPoint(x, y);
      if (element?.closest) element = element.closest(INTERACTIVE) || element;
    } else element = document.activeElement;
    if (p.selection !== "document" && element?.closest) element = element.closest(INTERACTIVE) || element;
    const unknown = !element || element === document.body || element === document.documentElement && p.selection !== "document" ||
      ["IFRAME", "CANVAS", "OBJECT", "EMBED"].includes(element?.tagName);
    if (element && !targetIds.has(element)) targetIds.set(element, ++nextTargetId);
    const tag = element?.tagName?.toLowerCase() || "";
    const type = tag === "input" || tag === "button" ? String(element.type || "").toLowerCase() : "";
    const form = element?.form || element?.closest?.("form");
    const role = element?.getAttribute?.("role") || roleFor(element || { tagName: "UNKNOWN", getAttribute: () => null });
    return { kind: p.selection === "document" ? "document" : "element", tag, type, role,
      label: unknown || p.selection === "document" ? "" : labelFor(element, false).slice(0, 160),
      editable: !!element?.isContentEditable || ["input", "textarea", "select"].includes(tag),
      disabled: !!element?.disabled,
      href: tag === "a" ? safeActionUrl(element.href) : "",
      form_method: form ? String(form.method || "get").toUpperCase() : "",
      form_action: form ? safeActionUrl(element?.getAttribute?.("formaction") || form.action || location.href) : "",
      download: tag === "a" && element.hasAttribute("download"),
      sensitive: Boolean(element && sensitiveField(element)),
      submit_control: !!form && (tag === "button" && type === "submit" || tag === "input" && ["submit", "image"].includes(type)),
      script_handler: !!element && (element.hasAttribute?.("onclick") || typeof element.onclick === "function"),
      unknown, document_id: documentId, target_id: element ? String(targetIds.get(element)) : "",
      coordinate_source: p.point?.desktop ? "compositor_client" : p.point ? "viewport" : p.ref || p.selector ? "selector" : "focus" };
  }

  function setNativeValue(el, value) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function pressEnter(el) {
    for (const type of ["keydown", "keypress", "keyup"]) {
      el.dispatchEvent(new KeyboardEvent(type, {
        key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true,
      }));
    }
    if (el.form && typeof el.form.requestSubmit === "function") {
      // If the page handled Enter itself this is a no-op risk; most search
      // boxes either submit a form or listen for keydown — try the form last.
      try { el.form.requestSubmit(); } catch (e) {}
    }
  }

  // ---- Jarvis "using this tab" overlay: a glowing cyan cursor + chip drawn IN
  //  the page, so when the agent drives Chrome you SEE where it's acting (mirrors
  //  the desktop take-over overlay). Pure visual, pointer-events:none — never
  //  interferes with the page or the agent's own clicks. Auto-hides when idle.
  const jarvisGlow = (() => {
    let root, chip, cursor, ring, hideTimer;
    function ensure() {
      if (root && document.documentElement.contains(root)) return;
      root = document.createElement("div");
      root.id = "__jarvis_glow_root";
      root.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
      const st = document.createElement("style");
      st.textContent =
        "@keyframes __jvpulse{0%{transform:scale(.8);opacity:.35}50%{transform:scale(1.2);opacity:.6}100%{transform:scale(.8);opacity:.35}}"
        + "@keyframes __jvripple{0%{transform:scale(.5);opacity:.9}100%{transform:scale(3.6);opacity:0}}"
        + "#__jv_chip{position:fixed;top:14px;left:50%;transform:translateX(-50%);background:rgba(10,14,22,.92);"
        + "border:1px solid #19E3D6;color:#DCF8F6;font:600 13px/1 system-ui,sans-serif;padding:9px 16px;border-radius:999px;"
        + "box-shadow:0 0 18px rgba(25,227,214,.5);display:flex;gap:8px;align-items:center;opacity:0;transition:opacity .2s}"
        + "#__jv_cur{position:fixed;left:0;top:0;width:64px;height:64px;transition:transform .11s cubic-bezier(.22,.61,.36,1)}"
        + "#__jv_halo{position:absolute;left:14px;top:14px;width:36px;height:36px;border-radius:50%;background:#19E3D6;filter:blur(8px);opacity:.45;animation:__jvpulse 1.8s infinite}"
        + "#__jv_ring{position:absolute;left:20px;top:20px;width:24px;height:24px;border-radius:50%;border:2px solid #7CFCEF;opacity:0}";
      root.appendChild(st);
      chip = document.createElement("div");
      chip.id = "__jv_chip";
      chip.innerHTML = '<span style="color:#7CFCEF">⚡</span><span>Cindro is using this tab</span>';
      cursor = document.createElement("div");
      cursor.id = "__jv_cur";
      cursor.innerHTML =
        '<div id="__jv_halo"></div>'
        + '<svg width="26" height="30" viewBox="0 0 26 30" style="position:absolute;left:24px;top:22px">'
        + '<path d="M0 0 L0 20 L5.5 15 L9 23 L13 21 L9.5 13.5 L17 13 Z" fill="#19E3D6" stroke="#7CFCEF" stroke-width="1.4" stroke-linejoin="round"/></svg>'
        + '<div id="__jv_ring"></div>';
      root.appendChild(chip);
      root.appendChild(cursor);
      (document.documentElement || document.body).appendChild(root);
      ring = cursor.querySelector("#__jv_ring");
    }
    function show() {
      ensure();
      chip.style.opacity = "1";
      cursor.style.opacity = "1";
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        if (chip) chip.style.opacity = "0";
        if (cursor) cursor.style.opacity = "0";
      }, 8000);
    }
    function at(x, y, action) {
      show();
      // place the arrow tip (~ +24,+22 within the 64px cursor) at (x,y)
      cursor.style.transform = "translate(" + (x - 24) + "px," + (y - 22) + "px)";
      if (action === "click" || action === "type") {
        ring.style.animation = "none";
        void ring.offsetWidth;            // reflow so the ripple restarts
        ring.style.animation = "__jvripple .45s ease-out";
      }
    }
    function elAt(el, action) {
      try {
        const r = el.getBoundingClientRect();
        at(r.left + r.width / 2, r.top + r.height / 2, action);
      } catch (e) { /* non-fatal */ }
    }
    return { at, elAt, show };
  })();

  const ACTIONS = {
    sensitiveSurface: () => {
      const roots = [document];
      for (const root of roots) {
        for (const element of root.querySelectorAll("*")) {
          if (element.tagName === "INPUT" && sensitiveField(element) && isRendered(element))
            return { sensitive: true };
          if (element.shadowRoot) roots.push(element.shadowRoot);
          if (roots.length > 100) return { sensitive: true };
        }
      }
      return { sensitive: false };
    },
    context: p => targetContext(p),
    snapshot: (p) => snapshot(p.maxNodes || 600, p.structured === true),
    readExpression: (p) => {
      const values = {
        "document.title": () => document.title.slice(0, 1024),
        "document.readyState": () => document.readyState,
        "document.documentElement.lang": () => document.documentElement.lang,
        "window.innerWidth": () => innerWidth,
        "window.innerHeight": () => innerHeight,
      };
      if (Object.hasOwn(values, p.expression))
        return { value: values[p.expression](), method: "document-read" };
      const count = /^document\.querySelectorAll\(("(?:[^"\\]|\\.)*")\)\.length$/.exec(p.expression);
      if (count && count[1].length <= 512)
        return { value: document.querySelectorAll(JSON.parse(count[1])).length, method: "document-read" };
      throw new Error("Only the supported read-only document expressions are available");
    },

    clickPoint: (p) => {
      const el = resolve(p.ref, p.selector);
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const r = el.getBoundingClientRect();
      jarvisGlow.at(r.left + r.width / 2, r.top + r.height / 2, "click");
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    },

    verifyPoint: (p) => {
      const el = resolve(p.ref, p.selector);
      const receiver = document.elementFromPoint(p.x, p.y);
      if (!receiver || (receiver !== el && !el.contains(receiver)))
        throw new Error("The target moved or is covered; inspect the page again before clicking");
      return { ok: true };
    },

    click: (p) => {
      const el = resolve(p.ref, p.selector);
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      jarvisGlow.elAt(el, "click");
      if (typeof el.focus === "function") el.focus();
      el.click();
      return { clicked: true, label: labelFor(el).slice(0, 60) };
    },

    type: (p) => {
      const el = resolve(p.ref, p.selector);
      el.scrollIntoView({ block: "center", behavior: "instant" });
      jarvisGlow.elAt(el, "type");
      if (typeof el.focus === "function") el.focus();
      if (el.isContentEditable) {
        if (p.clear) {
          const sel = getSelection();
          sel.selectAllChildren(el);
          document.execCommand("delete");
        }
        document.execCommand("insertText", false, p.text);
      } else if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
        setNativeValue(el, p.clear ? p.text : (el.value || "") + p.text);
      } else {
        throw new Error(`element ${p.ref || p.selector} is not typeable (${el.tagName})`);
      }
      if (p.submit) pressEnter(el);
      return { typed: p.text.length, submitted: !!p.submit };
    },

    select: (p) => {
      const el = resolve(p.ref, p.selector);
      if (el.tagName !== "SELECT") throw new Error("element is not a <select>");
      const want = String(p.value);
      let opt = [...el.options].find((o) => o.value === want)
             || [...el.options].find((o) => o.textContent.trim() === want)
             || [...el.options].find((o) => o.textContent.trim().toLowerCase().includes(want.toLowerCase()));
      if (!opt) throw new Error(`no option matching ${want} (options: ${[...el.options].map((o) => o.textContent.trim()).slice(0, 20).join(" | ")})`);
      el.value = opt.value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { selected: opt.textContent.trim() };
    },

    upload: (p) => {
      const input = resolve(null, p.selector);
      if (location.origin !== p.origin || input.tagName !== "INPUT" || input.type !== "file" ||
          input.disabled || input.hasAttribute("webkitdirectory") || sensitiveField(input) ||
          (input.form && new URL(input.form.action, location.href).origin !== p.origin))
        throw new Error("Choose an eligible file input on the approved origin");
      if (p.files.length > 1 && !input.multiple) throw new Error("The file input accepts one file");
      const transfer = new DataTransfer();
      for (const item of p.files) {
        const bytes = Uint8Array.from(atob(item.base64), char => char.charCodeAt(0));
        transfer.items.add(new File([bytes], item.name, { type: item.type || "application/octet-stream" }));
      }
      input.files = transfer.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return { selected: p.files.length, submission: "site-controlled" };
    },

    scroll: (p) => {
      if (p.ref) {
        const el = resolve(p.ref, null);
        el.scrollIntoView({ block: "center", behavior: "instant" });
      } else {
        const amount = p.amount || 600;
        window.scrollBy(0, p.direction === "up" ? -amount : amount);
      }
      const doc = document.documentElement;
      return { scrollY: Math.round(scrollY), max: Math.max(0, doc.scrollHeight - innerHeight) };
    },
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !ACTIONS[msg.type]) return false;
    try {
      if (msg.expectedTarget && JSON.stringify(targetContext(msg)) !== JSON.stringify(msg.expectedTarget))
        throw new Error("The target control changed after Core authorized it; request a fresh action decision");
      sendResponse(ACTIONS[msg.type](msg));
    } catch (e) {
      sendResponse({ error: String(e && e.message || e) });
    }
    return false;
  });
})();
