((request) => {
  const key = "__fridayBrowserSnapshot";
  const text = (value, limit = 180) => String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
  const visible = (element) => element.isConnected && element.getClientRects().length > 0
    && element.ownerDocument.defaultView.getComputedStyle(element).visibility !== "hidden" && !element.closest('[inert],[aria-hidden="true"]');
  const labelText = (element) => {
    const labelledBy = (element.getAttribute("aria-labelledby") || "").split(/\s+/).map(id => element.ownerDocument.getElementById(id)?.textContent || "").join(" ").trim();
    const label = element.labels?.[0]?.cloneNode(true);
    label?.querySelectorAll("input,textarea,select,button").forEach(control => control.remove());
    return element.getAttribute("aria-label") || labelledBy || label?.textContent || element.getAttribute("placeholder") || element.innerText || element.getAttribute("title") || element.getAttribute("name") || element.tagName.toLowerCase();
  };
  const describe = (element, node) => {
    const tag = element.tagName.toLowerCase();
    const type = (element.getAttribute("type") || "").toLowerCase();
    const label = text(labelText(element));
    const kind = type === "file" ? "upload" : tag === "select" ? "select" : ["input", "textarea"].includes(tag) && !["button", "submit", "reset", "checkbox", "radio"].includes(type) ? "fill" : "click";
    const rawValue = "value" in element ? String(element.value) : "";
    const value = rawValue.slice(0, 500);
    const disabled = Boolean(element.matches(":disabled") || element.readOnly || element.getAttribute("aria-disabled") === "true");
    const href = tag === "a" ? element.href : "";
    const options = tag === "select" ? Array.from(element.options).slice(0, 80).map(option => ({ value: option.value, label: text(option.label), disabled: option.matches(":disabled") })) : [];
    const files = type === "file" ? Array.from(element.files || []).map(file => ({ name: file.name, size: file.size, type: file.type, lastModified: file.lastModified })) : [];
    return { node, label, role: element.getAttribute("role") || tag, kind, value, disabled, options,
      ...(type === "file" ? { accept: text(element.accept, 500), multiple: element.multiple, files } : {}),
      signature: JSON.stringify([tag, type, label, rawValue, disabled, href, element.checked, options, files, element.accept, element.multiple]) };
  };
  if (request.operation === "delivery-audit") {
    if (location.href !== request.expectedUrl) throw new Error("The browser moved to another page. Select its current URL before checking it.");
    const bounded = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let next;
    while ((next = walker.nextNode()) && bounded.length < 10000) bounded.push(next);
    const truncated = Boolean(next);
    const images = bounded.filter(element => element.tagName === "IMG" && visible(element));
    const inputs = bounded.filter(element => element.matches("input,textarea,select") && visible(element) && !element.matches('[type="hidden"],[type="submit"],[type="button"],[type="reset"],[type="image"]'));
    const named = element => Boolean(text(element.getAttribute("aria-label")) || text((element.getAttribute("aria-labelledby") || "").split(/\s+/).map(id => document.getElementById(id)?.textContent || "").join(" ")) || Array.from(element.labels || []).some(label => {
      const copy = label.cloneNode(true);
      copy.querySelectorAll("input,textarea,select,button").forEach(control => control.remove());
      return text(copy.textContent);
    }) || text(element.getAttribute("title")));
    const anchors = bounded.filter(element => element.matches('a[href^="#"]') && visible(element));
    const broken = anchors.filter(element => { try { const id = decodeURIComponent(element.hash.slice(1)); return id && !document.getElementById(id) && !document.getElementsByName(id).length; } catch { return true; } });
    const missingAlt = images.filter(element => !element.hasAttribute("alt") && element.getAttribute("role") !== "presentation");
    const missingLabels = inputs.filter(element => !named(element));
    const overflow = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0) > innerWidth + 1;
    const result = (title, pass, evidence) => ({ title, status: pass ? "pass" : "fail", evidence });
    return { url: location.href, title: text(document.title, 240), width: innerWidth, height: innerHeight, scanned: bounded.length, truncated, checks: [
      result("Horizontal page overflow", !overflow, `Viewport ${innerWidth} × ${innerHeight}; document width ${document.documentElement.scrollWidth}px.`),
      result("Page title", Boolean(text(document.title)), text(document.title, 240) || "No page title."),
      result("Document language", Boolean(text(document.documentElement.lang)), text(document.documentElement.lang) || "No document lang attribute."),
      result("Viewport metadata", Boolean(document.querySelector('meta[name="viewport"]')?.content), text(document.querySelector('meta[name="viewport"]')?.content) || "No viewport metadata."),
      result("Visible image alt attributes", !missingAlt.length, `${missingAlt.length} of ${images.length} visible images have no alt attribute. Empty alt is allowed; its suitability needs human review.`),
      result("Visible form control labels", !missingLabels.length, `${missingLabels.length} of ${inputs.length} visible fields have no detected label. ${missingLabels.slice(0, 8).map(element => text(element.name || element.id || element.tagName)).join(", ")}`),
      result("In-page anchor targets", !broken.length, `${broken.length} of ${anchors.length} visible in-page links have missing targets. ${broken.slice(0, 8).map(element => text(element.hash, 80)).join(", ")}`),
    ], limits: "Read-only DOM inspection. Navigation, keyboard operation, form validation/submission, contrast, Arabic typography and hidden or framed content require manual tests. Dynamic content may change after this snapshot." };
  }
  if (request.operation === "read") {
    const elements = [], actions = [], owners = [], frames = [], texts = [];
    let scanned = 0, truncated = false;
    const scan = (doc, ancestry, path) => {
      texts.push((doc.body?.innerText || "").slice(0, 16000));
      const walker = doc.createTreeWalker(doc.body || doc.documentElement, 1);
      let element;
      while ((element = walker.nextNode())) {
        if (++scanned > 10000) { truncated = true; break; }
        if (!visible(element)) continue;
        if (element.matches('a[href],button,input,textarea,select,[role="button"]') && !["password", "hidden"].includes((element.getAttribute("type") || "").toLowerCase())) {
          if (elements.length >= 160) { truncated = true; continue; }
          const node = elements.length + 1;
          elements.push(element); owners.push({ doc, url: doc.location.href, ancestry });
          actions.push({ ...describe(element, node), frame: path || "main", frameUrl: doc.location.href });
        }
        if (element.matches("iframe,frame")) {
          if (frames.length >= 24) { truncated = true; continue; }
          const frame = { id: `frame-${frames.length + 1}`, label: text(element.title || element.name || "Embedded frame"), url: text(element.src, 4000), status: "unavailable" };
          frames.push(frame);
          try {
            const child = element.contentDocument;
            if (!child?.documentElement) { frame.status = "cross-origin"; continue; }
            if (ancestry.length >= 4) { frame.status = "depth-limit"; truncated = true; continue; }
            frame.url = child.location.href; frame.status = "readable";
            scan(child, [...ancestry, { element, doc: child, url: child.location.href }], path ? `${path}/${frame.id}` : frame.id);
          } catch { frame.status = "cross-origin"; }
        }
      }
    };
    scan(document, [], "");
    window[key] = { id: request.snapshotId, url: location.href, elements, actions, owners };
    return { url: location.href, title: text(document.title, 240), text: texts.join("\n\n").slice(0, 16000), frames, truncated,
      actions: actions.map(({ signature, ...control }) => control) };
  }
  const saved = window[key];
  if (!saved || saved.id !== request.snapshotId || saved.url !== location.href) {
    throw new Error("The page changed. Read it again and review a fresh action.");
  }
  const element = saved.elements[request.node - 1];
  const expected = saved.actions[request.node - 1];
  const owner = saved.owners[request.node - 1];
  window[key] = null; // Each reviewed snapshot permits at most one action.
  let owned = false;
  try { owned = Boolean(owner && element?.ownerDocument === owner.doc && owner.doc.location?.href === owner.url && owner.ancestry.every(frame => visible(frame.element) && frame.element.contentDocument === frame.doc && frame.doc.location?.href === frame.url)); } catch { /* A cross-origin navigation revokes access. */ }
  if (!owned) {
    throw new Error("The embedded frame changed. Read the page again before acting.");
  }
  if (!element || !expected || !visible(element) || expected.signature !== describe(element, request.node).signature) {
    throw new Error("The selected control changed. Read the page again before acting.");
  }
  if (expected.disabled || expected.kind !== request.action) throw new Error("This control does not support the reviewed action.");
  element.scrollIntoView({ block: "center", behavior: "instant" });
  let value;
  if (request.action === "upload") {
    if (!Array.isArray(request.files) || !request.files.length || request.files.length > 8 || (!element.multiple && request.files.length !== 1)) throw new Error("Select files supported by this upload field.");
    const view = owner.doc.defaultView, transfer = new view.DataTransfer();
    let total = 0;
    const assigned = request.files.map(file => {
      const raw = atob(file.base64), bytes = Uint8Array.from(raw, character => character.charCodeAt(0));
      total += bytes.length;
      if (total > 4 * 1024 * 1024 || bytes.length !== file.size || !file.name || file.name.length > 255) throw new Error("The reviewed upload exceeds its supported size.");
      const selected = new view.File([bytes], file.name, { type: file.type || "application/octet-stream", lastModified: file.lastModified });
      transfer.items.add(selected); return selected;
    });
    const setter = Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, "files")?.set;
    if (!setter) throw new Error("This browser does not support reviewed file assignment.");
    setter.call(element, transfer.files);
    element.dispatchEvent(new view.Event("input", { bubbles: true }));
    element.dispatchEvent(new view.Event("change", { bubbles: true }));
    if (element.files.length !== assigned.length || assigned.some((file, index) => element.files[index] !== file)) throw new Error("The page did not retain the reviewed files. Inspect it before retrying.");
    return { success: true, action: "upload", node: request.node, label: expected.label, files: request.files.map(({ base64, ...file }) => file),
      message: `Assigned and verified ${assigned.length} file(s) in ${expected.label}. Form submission has not been verified.` };
  } else if (request.action === "click") {
    element.click();
  } else {
    value = String(request.value ?? "");
    if (value.length > 10000) throw new Error("Input exceeds 10,000 characters.");
    if (request.action === "select" && !expected.options.some(option => option.value === value && !option.disabled)) {
      throw new Error("Choose an available option from the current page.");
    }
    const view = owner.doc.defaultView;
    const prototype = element.tagName === "TEXTAREA" ? view.HTMLTextAreaElement.prototype : element.tagName === "SELECT" ? view.HTMLSelectElement.prototype : view.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (!setter) throw new Error("This field does not support native input.");
    element.focus();
    setter.call(element, value);
    element.dispatchEvent(new view.Event("input", { bubbles: true }));
    element.dispatchEvent(new view.Event("change", { bubbles: true }));
    if (element.value !== value) throw new Error("The page did not retain the requested input. Read it again to inspect the result.");
  }
  return { success: true, action: request.action, node: request.node, label: expected.label, value,
    message: request.action === "click" ? `Click dispatched to ${expected.label}. Read the page to check its result.` : `Updated ${expected.label} and checked the field value.` };
})
