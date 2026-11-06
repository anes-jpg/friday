((request) => {
  const key = "__fridayBrowserSnapshot";
  const text = (value, limit = 180) => String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
  const visible = (element) => element.isConnected && element.getClientRects().length > 0
    && getComputedStyle(element).visibility !== "hidden" && !element.closest('[inert],[aria-hidden="true"]');
  const labelText = (element) => {
    const labelledBy = (element.getAttribute("aria-labelledby") || "").split(/\s+/).map(id => document.getElementById(id)?.textContent || "").join(" ").trim();
    const label = element.labels?.[0]?.cloneNode(true);
    label?.querySelectorAll("input,textarea,select,button").forEach(control => control.remove());
    return element.getAttribute("aria-label") || labelledBy || label?.textContent || element.getAttribute("placeholder") || element.innerText || element.getAttribute("title") || element.getAttribute("name") || element.tagName.toLowerCase();
  };
  const describe = (element, node) => {
    const tag = element.tagName.toLowerCase();
    const type = (element.getAttribute("type") || "").toLowerCase();
    const label = text(labelText(element));
    const kind = tag === "select" ? "select" : ["input", "textarea"].includes(tag) && !["button", "submit", "reset", "checkbox", "radio"].includes(type) ? "fill" : "click";
    const rawValue = "value" in element ? String(element.value) : "";
    const value = rawValue.slice(0, 500);
    const disabled = Boolean(element.matches(":disabled") || element.readOnly || element.getAttribute("aria-disabled") === "true");
    const href = tag === "a" ? element.href : "";
    const options = tag === "select" ? Array.from(element.options).slice(0, 80).map(option => ({ value: option.value, label: text(option.label), disabled: option.matches(":disabled") })) : [];
    return { node, label, role: element.getAttribute("role") || tag, kind, value, disabled, options,
      signature: JSON.stringify([tag, type, label, rawValue, disabled, href, element.checked, options]) };
  };
  if (request.operation === "read") {
    const elements = Array.from(document.querySelectorAll('a[href],button,input,textarea,select,[role="button"]'))
      .filter(element => visible(element) && !["password", "hidden", "file"].includes((element.getAttribute("type") || "").toLowerCase()))
      .slice(0, 160);
    const actions = elements.map((element, index) => describe(element, index + 1));
    window[key] = { id: request.snapshotId, url: location.href, elements, actions };
    return { url: location.href, title: text(document.title, 240), text: (document.body?.innerText || "").slice(0, 16000),
      actions: actions.map(({ signature, ...control }) => control) };
  }
  const saved = window[key];
  if (!saved || saved.id !== request.snapshotId || saved.url !== location.href) {
    throw new Error("The page changed. Read it again and review a fresh action.");
  }
  const element = saved.elements[request.node - 1];
  const expected = saved.actions[request.node - 1];
  window[key] = null; // Each reviewed snapshot permits at most one action.
  if (!element || !expected || !visible(element) || expected.signature !== describe(element, request.node).signature) {
    throw new Error("The selected control changed. Read the page again before acting.");
  }
  if (expected.disabled || expected.kind !== request.action) throw new Error("This control does not support the reviewed action.");
  element.scrollIntoView({ block: "center", behavior: "instant" });
  let value;
  if (request.action === "click") {
    element.click();
  } else {
    value = String(request.value ?? "");
    if (value.length > 10000) throw new Error("Input exceeds 10,000 characters.");
    if (request.action === "select" && !expected.options.some(option => option.value === value && !option.disabled)) {
      throw new Error("Choose an available option from the current page.");
    }
    const prototype = element.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : element.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (!setter) throw new Error("This field does not support native input.");
    element.focus();
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    if (element.value !== value) throw new Error("The page did not retain the requested input. Read it again to inspect the result.");
  }
  return { success: true, action: request.action, node: request.node, label: expected.label, value,
    message: request.action === "click" ? `Click dispatched to ${expected.label}. Read the page to check its result.` : `Updated ${expected.label} and checked the field value.` };
})
